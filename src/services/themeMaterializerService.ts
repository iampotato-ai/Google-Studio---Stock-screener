/**
 * Sequential Theme Radar Materializer (Phase P0.4)
 *
 * Runs strictly one stage at a time to protect the 12-connection Prisma pool (peak 1-2 connections):
 *   Corpus -> Overview -> RRG -> Clusters -> Phrase Spikes -> Confluence -> ThemeHeatSnapshot -> Alert Evaluation
 *
 * Writes pre-computed schema_version: 2 snapshots to:
 *   - In-memory RAM cache (sub-5ms route latency)
 *   - data/theme_radar_materialized_v2.json (atomic write)
 *   - PostgreSQL PersistentJsonCache ("theme_radar_materialized_v2")
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  loadThemeCorpusMatrix,
  invalidateThemeCorpusCache,
} from './themeCorpusLoader.js';
import {
  getThemeRadarOverview,
  invalidateThemeRadarOverviewCache,
  type ThemeRadarOverviewResult,
} from './themeRadarService.js';
import {
  getSubThemeRrgAndFlips,
  invalidateSubThemeRrgCache,
  type SubThemeRrgResult,
} from './subThemeRrgService.js';
import {
  getPriceCorrelationClusters,
  invalidatePriceClusterCache,
  type PriceClusterResult,
} from './priceClusterService.js';
import {
  getThemePhraseSpikes,
  getNarrativeSignalsBySymbol,
  invalidatePhraseSpikeCache,
} from './phraseSpikeService.js';
import {
  getThemeConfluence,
  invalidateThemeConfluenceCache,
  type ThemeConfluenceResult,
} from './themeConfluenceService.js';
import {
  saveLiveThemeHeatSnapshot,
  getThemeHeatHistoryStore,
  computeThemeHeatMomentum,
  computeExCatalystScaledHeat,
  getIstDateStr,
} from './themeHeatSnapshotService.js';
import { evaluateThemeAlerts } from './themeAlertService.js';
import {
  buildTcsAnalyticsSnapshot,
  invalidateTcsAnalyticsCache,
} from './tcsAnalyticsService.js';
import { nseSurveillanceService } from './nseSurveillanceService.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';
import { prisma } from '../db/prisma.js';

export const THEME_MATERIALIZER_SCHEMA_VERSION = 3;
export const THEME_MATERIALIZER_TTL_MS = 45 * 60 * 1000; // 45 min
const PG_CACHE_ID = 'theme_radar_materialized_v3' as const;
const CACHE_FILE = path.join(process.cwd(), 'data', 'theme_radar_materialized_v3.json');

export interface MaterializedThemeRadarPayload {
  schema_version: number;
  generatedAt: string;
  durationMs: number;
  stageTimingsMs: Record<string, number>;
  overview: ThemeRadarOverviewResult;
  rrg: SubThemeRrgResult;
  clusters: PriceClusterResult;
  spikes: any;
  confluence: ThemeConfluenceResult;
  snapshotSaved: { tradeDate: string; count: number } | null;
  alertsTriggered: number;
}

let ramSnapshot: { ts: number; data: MaterializedThemeRadarPayload } | null = null;
let inFlightRun: Promise<MaterializedThemeRadarPayload> | null = null;

function writeLocalAtomic(payload: { materialized: { ts: number; data: MaterializedThemeRadarPayload } }): void {
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${CACHE_FILE}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, CACHE_FILE);
  } catch (err: any) {
    console.warn('[ThemeMaterializer] local write notice:', err?.message || err);
  }
}

export function reloadMaterializedThemeCacheFromDisk(): boolean {
  try {
    if (!fs.existsSync(CACHE_FILE)) return false;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    const entry = raw?.materialized;
    const data = entry?.data;
    const ts = Number(entry?.ts || 0);
    if (
      data &&
      typeof data === 'object' &&
      Number(data.schema_version) >= THEME_MATERIALIZER_SCHEMA_VERSION &&
      ts > 0
    ) {
      ramSnapshot = { ts, data };
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function hydrateMaterializedThemeCacheFromPg(): Promise<boolean> {
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ payload: any }>>(
      `SELECT payload FROM "PersistentJsonCache" WHERE id = $1`,
      PG_CACHE_ID
    );
    const entry = rows?.[0]?.payload?.materialized;
    const data = entry?.data;
    const ts = Number(entry?.ts || 0);
    if (
      data &&
      typeof data === 'object' &&
      Number(data.schema_version) >= THEME_MATERIALIZER_SCHEMA_VERSION &&
      ts > 0
    ) {
      ramSnapshot = { ts, data };
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getFreshMaterializedThemeRadar(): MaterializedThemeRadarPayload | null {
  if (!ramSnapshot) return null;
  if (Number(ramSnapshot.data?.schema_version) < THEME_MATERIALIZER_SCHEMA_VERSION) return null;
  if (Date.now() - ramSnapshot.ts >= THEME_MATERIALIZER_TTL_MS) return null;
  return ramSnapshot.data;
}

/**
 * Stale-while-revalidate reader for Cloud Run & cold restarts:
 * returns existing schema_version >= 3 snapshot even if TTL elapsed, paired with `isStale`.
 */
export function getStaleOrFreshMaterializedThemeRadar(): {
  data: MaterializedThemeRadarPayload;
  isStale: boolean;
} | null {
  if (!ramSnapshot) return null;
  if (Number(ramSnapshot.data?.schema_version) < THEME_MATERIALIZER_SCHEMA_VERSION) return null;
  return {
    data: ramSnapshot.data,
    isStale: Date.now() - ramSnapshot.ts >= THEME_MATERIALIZER_TTL_MS,
  };
}

export function invalidateAllThemeRadarCaches(clearEmergentDisk = false): void {
  ramSnapshot = null;
  invalidateThemeCorpusCache();
  invalidateThemeRadarOverviewCache();
  invalidateSubThemeRrgCache();
  invalidatePriceClusterCache();
  invalidatePhraseSpikeCache(clearEmergentDisk);
  invalidateThemeConfluenceCache();
  invalidateTcsAnalyticsCache();
}

function enrichOverviewWithHeatHistory(
  overview: ThemeRadarOverviewResult,
  store: { days: string[]; byTheme: Map<string, any[]> } | null
): ThemeRadarOverviewResult {
  let breadthThrustCount = 0;
  let heatSurgeCount = 0;
  let crowdedAlertCount = 0;
  const snapshotDays = store?.days.length ?? 0;
  const todayDate = getIstDateStr();

  const enrichedThemes = overview.themes.map(t => {
    const exCatHeat = computeExCatalystScaledHeat(t.heatBreakdown);
    const mom = store
      ? computeThemeHeatMomentum(t.heatScore, t.breadth50Pct, todayDate, store.byTheme.get(t.id) || [], 3, exCatHeat)
      : null;

    let crowdingRisk = t.crowdingRisk;
    if (mom) {
      if (mom.breadthThrust) breadthThrustCount++;
      if (mom.heatDelta7d !== null && mom.heatDelta7d >= 15 && (mom.b50Delta7d ?? -999) >= 10) heatSurgeCount++;
      if (mom.heatDelta7d !== null && mom.heatDelta7d <= -10 && t.breadth50Pct < 55 && crowdingRisk) {
        const flags = crowdingRisk.flags.includes(`Heat Rolling Over (${mom.heatDelta7d} 7D)`)
          ? crowdingRisk.flags
          : [...crowdingRisk.flags, `Heat Rolling Over (${mom.heatDelta7d} 7D)`];
        const score = Math.min(100, (crowdingRisk.score || 0) + 25);
        crowdingRisk = {
          ...crowdingRisk,
          flags,
          score,
          exitCaution: true,
          level: score >= 50 || flags.length >= 2 ? 'high' : 'elevated',
        };
      }
    }
    if (crowdingRisk && crowdingRisk.level !== 'none') crowdedAlertCount++;

    let lifecycle = t.lifecycle;
    if (mom) {
      const revHeat = mom.heatDelta7d ?? 0;
      const ret1wNow = t.medianRet1w ?? 0;
      if (lifecycle === 'Cooling' && (mom.breadthThrust || (revHeat >= 10 && ret1wNow > 0 && t.breadth50Pct >= 50))) {
        lifecycle = t.breadth50Pct >= 62 && (t.medianRet1m ?? 0) >= 4 && revHeat >= 5
          ? 'Accelerating'
          : 'Emerging';
      }
    }

    return mom
      ? {
          ...t,
          lifecycle,
          heatDelta7d: mom.heatDelta7d,
          heatDelta14d: mom.heatDelta14d,
          heat7dAgo: mom.heat7dAgo,
          heat14dAgo: mom.heat14dAgo,
          b50Delta7d: mom.b50Delta7d,
          b50Delta14d: mom.b50Delta14d,
          b50Min14d: mom.b50Min14d,
          b50Min14dDate: mom.b50Min14dDate,
          heatHistory: mom.history,
          breadthThrust: mom.breadthThrust,
          crowdingRisk,
        }
      : t;
  });

  const emergingThemesCount = enrichedThemes.filter(t => t.lifecycle === 'Emerging').length;
  return {
    ...overview,
    schema_version: THEME_MATERIALIZER_SCHEMA_VERSION,
    kpis: {
      ...overview.kpis,
      emergingThemes: emergingThemesCount,
      breadthThrustCount,
      heatSurgeCount,
      crowdedAlertCount,
      snapshotDays,
    },
    themes: enrichedThemes,
  };
}

/**
 * Runs the full sequential materialization pipeline (single-flight locked).
 * Safe to invoke from cron (08:30 / 16:15 IST) or lazily from cold API requests.
 */
export async function runThemeMaterializer(
  universe: any[],
  options?: { force?: boolean; forceRefresh?: boolean; reason?: string }
): Promise<MaterializedThemeRadarPayload> {
  const force = Boolean(options?.force || options?.forceRefresh);
  if (!force) {
    const fresh = getFreshMaterializedThemeRadar();
    if (fresh) return fresh;
  }
  if (inFlightRun && !force) {
    return inFlightRun;
  }

  const run = (async (): Promise<MaterializedThemeRadarPayload> => {
    const tAll = Date.now();
    const stageTimingsMs: Record<string, number> = {};
    const reason = options?.reason || (force ? 'force' : 'lazy');
    console.log(`[ThemeMaterializer] Starting sequential run (reason=${reason}, universe=${universe.length})`);

    // When force is requested, explicitly clear all module-level RAM sub-caches and emergent disk cache
    if (force) {
      invalidateSubThemeRrgCache();
      invalidatePriceClusterCache();
      invalidatePhraseSpikeCache(true);
      invalidateThemeConfluenceCache();
    }

    // 0. Load shared bounded 205-day NSE DailyBar matrix (1 DB query for the entire pipeline)
    let ts = Date.now();
    const corpus = await loadThemeCorpusMatrix({ force });
    stageTimingsMs.corpus = Date.now() - ts;

    // 1. Phrase Spikes FIRST (runs exactly once so Overview reuses cached narrative signals)
    ts = Date.now();
    const spikes = await getThemePhraseSpikes(universe, { windowDays: 30, force }).catch(err => {
      console.info('[ThemeMaterializer] Phrase spikes notice:', err?.message || err);
      return null;
    });
    stageTimingsMs.phraseSpikes = Date.now() - ts;

    // 2. Overview (uses shared corpus + just-built phraseSpikes cache + surveillance)
    ts = Date.now();
    let narrativeMap: Map<string, any> | undefined;
    try {
      narrativeMap = await getNarrativeSignalsBySymbol(universe, 30, false);
    } catch { /* optional */ }
    let surveillanceMap: Record<string, any> | undefined;
    try {
      const snap = await Promise.race([
        nseSurveillanceService.getSnapshot(false).catch(() => null),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 900)),
      ]);
      surveillanceMap = snap?.items;
    } catch { /* optional */ }
    const rawOverview = getThemeRadarOverview(universe, {
      capTier: 'all',
      minGroupSize: 3,
      windowDays: 30,
      force,
      narrativeMap,
      surveillanceMap,
      corpus,
    });
    const histStore = await getThemeHeatHistoryStore(false).catch(() => null);
    const overview = enrichOverviewWithHeatHistory(rawOverview, histStore);
    stageTimingsMs.overview = Date.now() - ts;

    // 3. Sub-Theme RRG & Breadth Flips (sequential, reuses corpus)
    ts = Date.now();
    const rrg = await getSubThemeRrgAndFlips(universe, {
      benchmark: 'market',
      minGroupSize: 3,
      tailWeeks: 8,
      lookbackDays: 20,
      force,
    });
    stageTimingsMs.rrg = Date.now() - ts;

    // 4. Price Correlation Clusters (sequential, reuses corpus)
    ts = Date.now();
    const clusters = await getPriceCorrelationClusters(universe, {
      windowMode: 'blend',
      poolSize: 450,
      force,
    });
    stageTimingsMs.clusters = Date.now() - ts;

    // 5. Cross-Tab Confluence (sequential, reuses precomputed stages!)
    ts = Date.now();
    const confluence = await getThemeConfluence(universe, {
      force,
      precomputed: { overview, rrg, clusters, spikes, corpus },
    });
    stageTimingsMs.confluence = Date.now() - ts;

    // 6. Persist daily ThemeHeatSnapshot (sequential)
    ts = Date.now();
    let snapshotSaved: { tradeDate: string; count: number } | null = null;
    try {
      const saved = await saveLiveThemeHeatSnapshot(overview.themes, force);
      snapshotSaved = { tradeDate: saved.tradeDate, count: saved.count };
    } catch (err: any) {
      console.info('[ThemeMaterializer] Snapshot save notice:', err?.message || err);
    }
    stageTimingsMs.snapshot = Date.now() - ts;

    // 7. Evaluate Theme Alerts (sequential)
    ts = Date.now();
    let alertsTriggered = 0;
    try {
      const earlyFlipIds = new Set<string>(
        (rrg.items || []).filter(x => x.flipStatus === 'Early Flip').map(x => x.id)
      );
      const ev = await evaluateThemeAlerts({
        userIdHash: null,
        themes: overview.themes.map(t => ({
          id: t.id,
          name: t.name,
          heatScore: t.heatScore,
          breadth50Pct: t.breadth50Pct,
          breadthThrust: t.breadthThrust,
        })),
        earlyFlipIds,
      });
      alertsTriggered = ev.triggered.length;
    } catch (err: any) {
      console.info('[ThemeMaterializer] Alert eval notice:', err?.message || err);
    }
    stageTimingsMs.alerts = Date.now() - ts;

    // 8. Refresh India-TCS Multi-Horizon Ranks + Stage Analysis + Highs/Lows (sequential, reuses corpus)
    ts = Date.now();
    try {
      await buildTcsAnalyticsSnapshot(universe, { corpus, ensureFallbacks: true });
    } catch (err: any) {
      console.info('[ThemeMaterializer] TCS analytics notice:', err?.message || err);
    }
    stageTimingsMs.tcs = Date.now() - ts;

    const payload: MaterializedThemeRadarPayload = {
      schema_version: THEME_MATERIALIZER_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      durationMs: Date.now() - tAll,
      stageTimingsMs,
      overview,
      rrg,
      clusters,
      spikes,
      confluence,
      snapshotSaved,
      alertsTriggered,
    };

    const envelope = { materialized: { ts: Date.now(), data: payload } };
    ramSnapshot = envelope.materialized;
    writeLocalAtomic(envelope);
    schedulePgCachePersist(PG_CACHE_ID, envelope, 100);

    console.log(
      `[ThemeMaterializer] Completed in ${payload.durationMs}ms | themes=${overview.themes.length} | rrg=${rrg.items.length} | clusters=${clusters.clusters.length} | confluence=${confluence.entries.length} | stages=${JSON.stringify(stageTimingsMs)}`
    );
    return payload;
  })();

  inFlightRun = run;
  try {
    return await run;
  } finally {
    if (inFlightRun === run) inFlightRun = null;
  }
}

// Postgres-first hydration (non-blocking), falling back to local disk for offline dev
if (!reloadMaterializedThemeCacheFromDisk()) {
  void hydrateMaterializedThemeCacheFromPg();
}
