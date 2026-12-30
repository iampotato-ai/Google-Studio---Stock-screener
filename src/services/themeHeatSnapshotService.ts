/**
 * Historical Theme Heat Snapshot Service
 *
 * Persists one daily row per sub-theme in PostgreSQL ("ThemeHeatSnapshot")
 * and computes Heat Momentum (Δ Heat 7D / 14D), sparklines, and Breadth Thrust alerts
 * (e.g. >50 DMA flipping from <30% to >=65%).
 *
 * Supports immediate bounded backfill from PostgreSQL "DailyBar" so Δ Heat 7D / 14D,
 * sparklines, and Breadth Thrust alerts work right away without waiting weeks.
 */

import { prisma } from '../db/prisma.js';
import {
  empiricalBayesShrink,
  computeCrossSectionalHeatScores,
  classifyLifecycleRegime,
} from './themeScoringEngine.js';

export const CURRENT_HEAT_SCORE_VERSION = 3;

export interface ThemeHeatPoint {
  date: string;
  heat: number;
  b50: number;
}

export interface ThemeBreadthThrust {
  kind: 'thrust' | 'surge';
  fromDate: string;
  fromPct: number;
  toPct: number;
  jumpPp: number;
}

export interface ThemeHeatMomentum {
  heatDelta7d: number | null;
  heatDelta14d: number | null;
  heat7dAgo: number | null;
  heat14dAgo: number | null;
  b50Delta7d: number | null;
  b50Delta14d: number | null;
  b50Min14d: number | null;
  b50Min14dDate: string | null;
  history: ThemeHeatPoint[];
  breadthThrust: ThemeBreadthThrust | null;
  snapshotCount: number;
}

export interface ThemeSnapshotRowInput {
  id: string;
  name: string;
  parentSector: string;
  stockCount: number;
  heatScore: number;
  breadth20Pct: number;
  breadth50Pct: number;
  breadth200Pct: number;
  medianRet1w: number | null;
  medianRet1m: number | null;
  highVolPct: number;
  lifecycle: string;
}

interface StoredSnapshotRow {
  tradeDate: string;
  themeId: string;
  themeName: string;
  parentSector: string;
  stockCount: number;
  heatScore: number;
  breadth20Pct: number;
  breadth50Pct: number;
  breadth200Pct: number;
  medianRet1w: number | null;
  medianRet1m: number | null;
  highVolPct: number;
  lifecycle: string;
  source: string;
  scoreVersion?: number;
}

const TABLE_NAME = 'ThemeHeatSnapshot';
const HISTORY_CACHE_TTL_MS = 3 * 60 * 1000;
const LIVE_SAVE_COOLDOWN_MS = 5 * 60 * 1000;

let tableEnsured = false;
let ensurePromise: Promise<boolean> | null = null;
let historyCache: { ts: number; days: string[]; byTheme: Map<string, StoredSnapshotRow[]> } | null = null;
let historyInFlight: Promise<{ days: string[]; byTheme: Map<string, StoredSnapshotRow[]> }> | null = null;
let lastLiveSaveKey = '';
let lastLiveSaveTs = 0;
let backfillInFlight: Promise<{
  datesWritten: number;
  rowsWritten: number;
  minDate: string | null;
  maxDate: string | null;
}> | null = null;

export function getIstDateStr(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find(p => p.type === 'year')?.value || '2026';
  const m = parts.find(p => p.type === 'month')?.value || '01';
  const d = parts.find(p => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function slugGroupId(name: string): string {
  return String(name || 'other')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'other';
}

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '');
}

function median(arr: number[]): number | null {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function round1(v: number | null): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  return Math.round(v * 10) / 10;
}

export async function ensureThemeHeatTable(): Promise<boolean> {
  if (tableEnsured) return true;
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "${TABLE_NAME}" (
          "tradeDate" TEXT NOT NULL,
          "themeId" TEXT NOT NULL,
          "themeName" TEXT NOT NULL,
          "parentSector" TEXT NOT NULL,
          "stockCount" INT NOT NULL,
          "heatScore" INT NOT NULL,
          "breadth20Pct" INT NOT NULL,
          "breadth50Pct" INT NOT NULL,
          "breadth200Pct" INT NOT NULL,
          "medianRet1w" DOUBLE PRECISION,
          "medianRet1m" DOUBLE PRECISION,
          "highVolPct" INT NOT NULL,
          "lifecycle" TEXT NOT NULL,
          "source" TEXT NOT NULL DEFAULT 'live',
          "scoreVersion" INT NOT NULL DEFAULT 1,
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY ("tradeDate", "themeId")
        )
      `);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "${TABLE_NAME}" ADD COLUMN IF NOT EXISTS "scoreVersion" INT NOT NULL DEFAULT 1`
      );
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "idx_theme_heat_snapshot_theme_date"
        ON "${TABLE_NAME}" ("themeId", "tradeDate" DESC)
      `);
      tableEnsured = true;
      return true;
    } catch (err: any) {
      console.warn('[ThemeHeatSnapshot] ensureTable notice:', err?.message || err);
      return false;
    }
  })().finally(() => {
    ensurePromise = null;
  });
  return ensurePromise;
}

async function upsertSnapshotBatch(
  tradeDate: string,
  rows: ThemeSnapshotRowInput[],
  source: 'live' | 'backfill',
  opts?: { scoreVersion?: number; forceOverwritePreV3?: boolean }
): Promise<number> {
  if (!rows.length) return 0;
  const ok = await ensureThemeHeatTable();
  if (!ok) return 0;
  const scoreVersion = opts?.scoreVersion ?? CURRENT_HEAT_SCORE_VERSION;
  const forceOverwritePreV3 = Boolean(opts?.forceOverwritePreV3);

  let written = 0;
  const BATCH_SIZE = 50;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const valuesSql: string[] = [];
    const params: any[] = [];
    let p = 1;
    for (const r of chunk) {
      valuesSql.push(
        `($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, NOW())`
      );
      params.push(
        tradeDate,
        r.id,
        String(r.name || '').slice(0, 120),
        String(r.parentSector || 'General').slice(0, 80),
        Math.round(Number(r.stockCount) || 0),
        Math.max(0, Math.min(100, Math.round(Number(r.heatScore) || 0))),
        Math.max(0, Math.min(100, Math.round(Number(r.breadth20Pct) || 0))),
        Math.max(0, Math.min(100, Math.round(Number(r.breadth50Pct) || 0))),
        Math.max(0, Math.min(100, Math.round(Number(r.breadth200Pct) || 0))),
        r.medianRet1w !== null && Number.isFinite(Number(r.medianRet1w)) ? round1(Number(r.medianRet1w)) : null,
        r.medianRet1m !== null && Number.isFinite(Number(r.medianRet1m)) ? round1(Number(r.medianRet1m)) : null,
        Math.max(0, Math.min(100, Math.round(Number(r.highVolPct) || 0))),
        String(r.lifecycle || 'Cooling').slice(0, 32),
        source,
        scoreVersion
      );
    }

    // Never overwrite a verified same-version 'live' snapshot with a 'backfill' estimate,
    // UNLESS forceOverwritePreV3 is set and the existing row is pre-v3 (< 3).
    const conflictClause =
      source === 'backfill'
        ? `ON CONFLICT ("tradeDate", "themeId") DO UPDATE SET
            "themeName" = EXCLUDED."themeName",
            "parentSector" = EXCLUDED."parentSector",
            "stockCount" = EXCLUDED."stockCount",
            "heatScore" = EXCLUDED."heatScore",
            "breadth20Pct" = EXCLUDED."breadth20Pct",
            "breadth50Pct" = EXCLUDED."breadth50Pct",
            "breadth200Pct" = EXCLUDED."breadth200Pct",
            "medianRet1w" = EXCLUDED."medianRet1w",
            "medianRet1m" = EXCLUDED."medianRet1m",
            "highVolPct" = EXCLUDED."highVolPct",
            "lifecycle" = EXCLUDED."lifecycle",
            "source" = EXCLUDED."source",
            "scoreVersion" = EXCLUDED."scoreVersion",
            "updatedAt" = NOW()
           WHERE ${forceOverwritePreV3 ? `("${TABLE_NAME}"."source" <> 'live' OR COALESCE("${TABLE_NAME}"."scoreVersion", 1) < ${CURRENT_HEAT_SCORE_VERSION})` : `"${TABLE_NAME}"."source" <> 'live'`}`
        : `ON CONFLICT ("tradeDate", "themeId") DO UPDATE SET
            "themeName" = EXCLUDED."themeName",
            "parentSector" = EXCLUDED."parentSector",
            "stockCount" = EXCLUDED."stockCount",
            "heatScore" = EXCLUDED."heatScore",
            "breadth20Pct" = EXCLUDED."breadth20Pct",
            "breadth50Pct" = EXCLUDED."breadth50Pct",
            "breadth200Pct" = EXCLUDED."breadth200Pct",
            "medianRet1w" = EXCLUDED."medianRet1w",
            "medianRet1m" = EXCLUDED."medianRet1m",
            "highVolPct" = EXCLUDED."highVolPct",
            "lifecycle" = EXCLUDED."lifecycle",
            "source" = 'live',
            "scoreVersion" = EXCLUDED."scoreVersion",
            "updatedAt" = NOW()`;

    await prisma.$executeRawUnsafe(
      `INSERT INTO "${TABLE_NAME}" (
        "tradeDate", "themeId", "themeName", "parentSector", "stockCount",
        "heatScore", "breadth20Pct", "breadth50Pct", "breadth200Pct",
        "medianRet1w", "medianRet1m", "highVolPct", "lifecycle", "source", "scoreVersion", "updatedAt"
      ) VALUES ${valuesSql.join(', ')} ${conflictClause}`,
      ...params
    );
    written += chunk.length;
  }
  return written;
}

/**
 * Saves today's live full-universe Theme Heat snapshot (throttled to avoid churning writes).
 */
export async function saveLiveThemeHeatSnapshot(
  themes: ThemeSnapshotRowInput[],
  force = false
): Promise<{ saved: boolean; tradeDate: string; count: number }> {
  const tradeDate = getIstDateStr();
  if (!themes?.length) return { saved: false, tradeDate, count: 0 };

  const key = `${tradeDate}_${themes.length}`;
  if (!force && lastLiveSaveKey === key && Date.now() - lastLiveSaveTs < LIVE_SAVE_COOLDOWN_MS) {
    return { saved: false, tradeDate, count: 0 };
  }

  try {
    const written = await upsertSnapshotBatch(tradeDate, themes, 'live', {
      scoreVersion: CURRENT_HEAT_SCORE_VERSION,
    });
    lastLiveSaveKey = key;
    lastLiveSaveTs = Date.now();
    historyCache = null;
    return { saved: true, tradeDate, count: written };
  } catch (err: any) {
    console.warn('[ThemeHeatSnapshot] live save notice:', err?.message || err);
    return { saved: false, tradeDate, count: 0 };
  }
}

export async function getThemeHeatHistoryStore(
  force = false
): Promise<{ days: string[]; byTheme: Map<string, StoredSnapshotRow[]> }> {
  if (!force && historyCache && Date.now() - historyCache.ts < HISTORY_CACHE_TTL_MS) {
    return { days: historyCache.days, byTheme: historyCache.byTheme };
  }
  if (historyInFlight && !force) return historyInFlight;

  const task = (async () => {
    const byTheme = new Map<string, StoredSnapshotRow[]>();
    const daySet = new Set<string>();
    try {
      const ok = await ensureThemeHeatTable();
      if (!ok) return { days: [], byTheme };

      const cutoff = new Date(Date.now() - 45 * 86400_000).toISOString().slice(0, 10);
      const rows: any[] = await prisma.$queryRawUnsafe(
        `SELECT "tradeDate", "themeId", "themeName", "parentSector", "stockCount",
                "heatScore", "breadth20Pct", "breadth50Pct", "breadth200Pct",
                "medianRet1w", "medianRet1m", "highVolPct", "lifecycle", "source",
                COALESCE("scoreVersion", 1)::int AS "scoreVersion"
         FROM "${TABLE_NAME}"
         WHERE "tradeDate" >= $1
         ORDER BY "tradeDate" ASC`,
        cutoff
      );

      for (const r of rows) {
        const dt = String(r.tradeDate || '');
        const tid = String(r.themeId || '');
        if (!dt || !tid) continue;
        daySet.add(dt);
        let list = byTheme.get(tid);
        if (!list) {
          list = [];
          byTheme.set(tid, list);
        }
        list.push({
          tradeDate: dt,
          themeId: tid,
          themeName: String(r.themeName || ''),
          parentSector: String(r.parentSector || 'General'),
          stockCount: Number(r.stockCount) || 0,
          heatScore: Number(r.heatScore) || 0,
          breadth20Pct: Number(r.breadth20Pct) || 0,
          breadth50Pct: Number(r.breadth50Pct) || 0,
          breadth200Pct: Number(r.breadth200Pct) || 0,
          medianRet1w: r.medianRet1w !== null && r.medianRet1w !== undefined ? Number(r.medianRet1w) : null,
          medianRet1m: r.medianRet1m !== null && r.medianRet1m !== undefined ? Number(r.medianRet1m) : null,
          highVolPct: Number(r.highVolPct) || 0,
          lifecycle: String(r.lifecycle || 'Cooling'),
          source: String(r.source || 'live'),
          scoreVersion: Number(r.scoreVersion) || 1,
        });
      }
    } catch (err: any) {
      console.warn('[ThemeHeatSnapshot] history read notice:', err?.message || err);
    }

    const days = Array.from(daySet).sort();
    historyCache = { ts: Date.now(), days, byTheme };
    return { days, byTheme };
  })();

  historyInFlight = task;
  try {
    return await task;
  } finally {
    historyInFlight = null;
  }
}

export async function getThemeHistoryById(themeId: string): Promise<StoredSnapshotRow[]> {
  const cleanId = slugGroupId(themeId);
  const store = await getThemeHeatHistoryStore(false);
  return store.byTheme.get(cleanId) || [];
}

function daysBetweenIso(a: string, b: string): number {
  const tA = Date.parse(a);
  const tB = Date.parse(b);
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) return 0;
  return Math.round((tB - tA) / 86400_000);
}

function pickClosestSnapshot(
  rows: StoredSnapshotRow[],
  refDate: string,
  targetDaysAgo: number,
  minDaysAgo: number,
  maxDaysAgo: number
): StoredSnapshotRow | null {
  let best: StoredSnapshotRow | null = null;
  let bestDiff = Infinity;
  for (const r of rows) {
    const gap = daysBetweenIso(r.tradeDate, refDate);
    if (gap < minDaysAgo || gap > maxDaysAgo) continue;
    const diff = Math.abs(gap - targetDaysAgo);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = r;
    }
  }
  return best;
}

/**
 * Computes ex-catalyst (3 price-only pillars rescaled / 0.85 onto [0..100]) heat so
 * live themes compare apples-to-apples against strictly causal backfilled snapshots.
 */
export function computeExCatalystScaledHeat(heatBreakdown: {
  breadth?: number | null;
  momentumVol?: number | null;
  rsVol?: number | null;
  triggers?: number | null;
} | null | undefined): number | null {
  if (!heatBreakdown) return null;
  const b = Number(heatBreakdown.breadth ?? 0);
  const mv = Number(heatBreakdown.momentumVol ?? heatBreakdown.rsVol ?? 0);
  const tr = Number(heatBreakdown.triggers ?? 0);
  if (!Number.isFinite(b) || !Number.isFinite(mv) || !Number.isFinite(tr)) return null;
  return Math.round(Math.max(0, Math.min(100, (0.45 * b + 0.30 * mv + 0.10 * tr) / 0.85)));
}

export function computeThemeHeatMomentum(
  currentHeat: number,
  currentB50: number,
  todayDate: string,
  rows: StoredSnapshotRow[],
  targetScoreVersion: number = CURRENT_HEAT_SCORE_VERSION,
  priceOnlyHeat?: number | null
): ThemeHeatMomentum {
  // Never diff snapshots computed on different scoring scales (e.g. v1/v2 avg ~24 vs v3 pct avg ~46)
  const cleanRows = (rows || []).filter(
    r => r.tradeDate <= todayDate && (r.scoreVersion ?? 1) === targetScoreVersion
  );
  const prevRows = cleanRows.filter(r => r.tradeDate < todayDate);

  // Target ~7 calendar days (~5 trading sessions) and ~14 calendar days (~10 trading sessions)
  const snap7 = pickClosestSnapshot(prevRows, todayDate, 7, 4, 11);
  const snap14 = pickClosestSnapshot(prevRows, todayDate, 14, 11, 22);

  // When comparing against a causal 'backfill' baseline (no catalyst pillar), compare ex-catalyst live heat
  const hasExCat = priceOnlyHeat !== null && priceOnlyHeat !== undefined && Number.isFinite(Number(priceOnlyHeat));
  const liveFor7 = snap7?.source === 'backfill' && hasExCat ? Number(priceOnlyHeat) : currentHeat;
  const liveFor14 = snap14?.source === 'backfill' && hasExCat ? Number(priceOnlyHeat) : currentHeat;

  const heatDelta7d = snap7 ? Math.round(liveFor7 - snap7.heatScore) : null;
  const heatDelta14d = snap14 ? Math.round(liveFor14 - snap14.heatScore) : null;
  const b50Delta7d = snap7 ? Math.round(currentB50 - snap7.breadth50Pct) : null;
  const b50Delta14d = snap14 ? Math.round(currentB50 - snap14.breadth50Pct) : null;

  // Breadth thrust window: look back up to 21 calendar days (~15 trading sessions)
  let b50Min14d: number | null = null;
  let b50Min14dDate: string | null = null;
  for (const r of prevRows) {
    const gap = daysBetweenIso(r.tradeDate, todayDate);
    if (gap < 1 || gap > 21) continue;
    if (b50Min14d === null || r.breadth50Pct < b50Min14d) {
      b50Min14d = r.breadth50Pct;
      b50Min14dDate = r.tradeDate;
    }
  }

  let breadthThrust: ThemeBreadthThrust | null = null;
  if (b50Min14d !== null && b50Min14dDate) {
    const jumpPp = Math.round(currentB50 - b50Min14d);
    if (currentB50 >= 65 && b50Min14d < 30) {
      breadthThrust = { kind: 'thrust', fromDate: b50Min14dDate, fromPct: b50Min14d, toPct: currentB50, jumpPp };
    } else if (currentB50 >= 55 && b50Min14d < 45 && jumpPp >= 25) {
      breadthThrust = { kind: 'surge', fromDate: b50Min14dDate, fromPct: b50Min14d, toPct: currentB50, jumpPp };
    }
  }

  // Build chronological sparkline points ending with live today
  const tail = prevRows.slice(-19).map(r => ({
    date: r.tradeDate,
    heat: r.heatScore,
    b50: r.breadth50Pct,
  }));
  tail.push({ date: todayDate, heat: Math.round(currentHeat), b50: Math.round(currentB50) });

  return {
    heatDelta7d,
    heatDelta14d,
    heat7dAgo: snap7 ? snap7.heatScore : null,
    heat14dAgo: snap14 ? snap14.heatScore : null,
    b50Delta7d,
    b50Delta14d,
    b50Min14d,
    b50Min14dDate,
    history: tail,
    breadthThrust,
    snapshotCount: tail.length,
  };
}

/**
 * Backfills up to `tradingDays` full historical NSE trading sessions from PostgreSQL "DailyBar"
 * using a single bounded SQL window query (never uses findMany({ distinct })).
 */
export async function backfillThemeHeatSnapshotsFromDailyBar(
  universe: any[],
  tradingDays = 30,
  options?: { forceOverwritePreV3?: boolean }
): Promise<{ datesWritten: number; rowsWritten: number; minDate: string | null; maxDate: string | null }> {
  if (backfillInFlight) return backfillInFlight;
  const forceOverwritePreV3 = Boolean(options?.forceOverwritePreV3);

  const task = (async () => {
    const ok = await ensureThemeHeatTable();
    if (!ok) return { datesWritten: 0, rowsWritten: 0, minDate: null, maxDate: null };

    const targetSessions = Math.max(5, Math.min(40, Math.round(tradingDays) || 30));
    // 1. Identify full trading dates (>= 1000 stocks) via bounded GROUP BY
    const recentCut = new Date(Date.now() - 80 * 86400_000).toISOString().slice(0, 10);
    const fullDatesRows: Array<{ tradeDate: string; cnt: number }> = await prisma.$queryRawUnsafe(
      `SELECT "tradeDate", COUNT(*)::int AS cnt
       FROM "DailyBar"
       WHERE "tradeDate" >= $1
       GROUP BY "tradeDate"
       HAVING COUNT(*) >= 1000
       ORDER BY "tradeDate" DESC
       LIMIT $2`,
      recentCut,
      targetSessions
    );
    const targetDates = fullDatesRows.map(r => String(r.tradeDate)).sort();
    if (!targetDates.length) {
      return { datesWritten: 0, rowsWritten: 0, minDate: null, maxDate: null };
    }
    const firstTargetDate = targetDates[0];
    const lastTargetDate = targetDates[targetDates.length - 1];

    // 2. Build symbol -> industry/sector map from active universe
    const symMeta = new Map<string, { id: string; name: string; sector: string }>();
    for (const s of universe || []) {
      const sym = normSym(s?.clean_ticker || s?.ticker || s?.symbol);
      if (!sym || sym.includes('.')) continue;
      const industry = String(s?.industry || '').trim();
      const sector = String(s?.sector || '').trim() || 'General';
      if (!industry || industry === 'Other' || industry === 'Miscellaneous') continue;
      symMeta.set(sym, { id: slugGroupId(industry), name: industry, sector });
    }
    if (!symMeta.size) {
      return { datesWritten: 0, rowsWritten: 0, minDate: null, maxDate: null };
    }

    // 3. Single bounded SQL window query covering ~330 calendar days so SMA200 is accurate
    const historyCut = new Date(Date.parse(firstTargetDate) - 320 * 86400_000).toISOString().slice(0, 10);
    const symArray = Array.from(symMeta.keys());
    const metricRows: Array<{
      symbol: string;
      tradeDate: string;
      close: number;
      sma20: number | null;
      sma50: number | null;
      sma200: number | null;
      prev5: number | null;
      prev21: number | null;
      prev63: number | null;
      avgVol10: number | null;
      volume: number;
    }> = await prisma.$queryRawUnsafe(
      `WITH win AS (
         SELECT
           "symbol",
           "tradeDate",
           "close"::double precision AS close,
           COALESCE("volume", 0)::double precision AS volume,
           AVG("close") OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 19 PRECEDING AND CURRENT ROW)::double precision AS sma20,
           AVG("close") OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 49 PRECEDING AND CURRENT ROW)::double precision AS sma50,
           CASE WHEN COUNT(*) OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 199 PRECEDING AND CURRENT ROW) >= 150
                THEN AVG("close") OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 199 PRECEDING AND CURRENT ROW)::double precision
                ELSE NULL END AS sma200,
           LAG("close", 5) OVER (PARTITION BY "symbol" ORDER BY "tradeDate")::double precision AS prev5,
           LAG("close", 21) OVER (PARTITION BY "symbol" ORDER BY "tradeDate")::double precision AS prev21,
           LAG("close", 63) OVER (PARTITION BY "symbol" ORDER BY "tradeDate")::double precision AS prev63,
           AVG(COALESCE("volume", 0)) OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 10 PRECEDING AND 1 PRECEDING)::double precision AS avgVol10
         FROM "DailyBar"
         WHERE "tradeDate" >= $1 AND "tradeDate" <= $2
           AND "symbol" = ANY($3::text[])
       )
       SELECT "symbol", "tradeDate", close, sma20, sma50, sma200, prev5, prev21, prev63, avgVol10, volume
       FROM win
       WHERE "tradeDate" = ANY($4::text[]) AND close > 0`,
      historyCut,
      lastTargetDate,
      symArray,
      targetDates
    );

    // 4. Bucket by tradeDate -> themeId
    interface DayAgg {
      id: string;
      name: string;
      sectorFreq: Map<string, number>;
      n: number;
      a20: number;
      a50: number;
      a200: number;
      a200Denom: number;
      hv: number;
      breakouts: number;
      unext: number;
      r1w: number[];
      r1m: number[];
      r3m: number[];
    }
    const byDate = new Map<string, Map<string, DayAgg>>();
    for (const row of metricRows) {
      const meta = symMeta.get(row.symbol);
      if (!meta) continue;
      let dayMap = byDate.get(row.tradeDate);
      if (!dayMap) {
        dayMap = new Map();
        byDate.set(row.tradeDate, dayMap);
      }
      let agg = dayMap.get(meta.id);
      if (!agg) {
        agg = {
          id: meta.id,
          name: meta.name,
          sectorFreq: new Map(),
          n: 0,
          a20: 0,
          a50: 0,
          a200: 0,
          a200Denom: 0,
          hv: 0,
          breakouts: 0,
          unext: 0,
          r1w: [],
          r1m: [],
          r3m: [],
        };
        dayMap.set(meta.id, agg);
      }

      agg.n++;
      agg.sectorFreq.set(meta.sector, (agg.sectorFreq.get(meta.sector) || 0) + 1);
      if (row.sma20 && row.close > row.sma20) agg.a20++;
      if (row.sma50 && row.close > row.sma50) agg.a50++;
      if (row.sma200) {
        agg.a200Denom++;
        if (row.close > row.sma200) agg.a200++;
      }
      const rvol = row.avgVol10 && row.avgVol10 > 0 ? row.volume / row.avgVol10 : 1;
      if (rvol >= 1.5) agg.hv++;
      const ret1w = row.prev5 && row.prev5 > 0 ? ((row.close - row.prev5) / row.prev5) * 100 : null;
      const ret1m = row.prev21 && row.prev21 > 0 ? ((row.close - row.prev21) / row.prev21) * 100 : null;
      const ret3m = row.prev63 && row.prev63 > 0 ? ((row.close - row.prev63) / row.prev63) * 100 : null;
      if (ret1w !== null && Number.isFinite(ret1w)) agg.r1w.push(ret1w);
      if (ret1m !== null && Number.isFinite(ret1m)) agg.r1m.push(ret1m);
      if (ret3m !== null && Number.isFinite(ret3m)) agg.r3m.push(ret3m);
      // Proxy breakout/trigger density (aligned with EP/BS/MYB scale)
      if ((ret1m !== null && ret1m >= 12 && rvol >= 1.3) || (ret1w !== null && ret1w >= 8 && rvol >= 2.0)) {
        agg.breakouts++;
      }
      if ((ret1m === null || (ret1m >= -10 && ret1m <= 12)) && (!row.sma50 || row.close >= row.sma50 * 0.94)) {
        agg.unext++;
      }
    }

      const prevDayB20 = new Map<string, number>();
      // Compute v3 45/30/15/10 cross-sectional percentile Heat scores per day
      let datesWritten = 0;
      let rowsWritten = 0;
      const b20ByDate = new Map<string, Map<string, number>>();
      for (const dt of targetDates) {
        const dm = byDate.get(dt);
        if (!dm) continue;
        const m = new Map<string, number>();
        for (const [id, agg] of dm.entries()) {
          if (agg.n >= 3) m.set(id, (agg.a20 / agg.n) * 100);
        }
        b20ByDate.set(dt, m);
      }

      for (let dIdx = 0; dIdx < targetDates.length; dIdx++) {
        const dt = targetDates[dIdx];
        const dayMap = byDate.get(dt);
        if (!dayMap || !dayMap.size) continue;
        const refDt = targetDates[Math.max(0, dIdx - 10)];
        const refB20Map = b20ByDate.get(refDt) || prevDayB20;

        const rawList = Array.from(dayMap.values())
          .filter(a => a.n >= 3)
          .map(a => {
            const med1w = median(a.r1w);
            const med1m = median(a.r1m);
            const parentSector = Array.from(a.sectorFreq.entries()).sort((x, y) => y[1] - x[1])[0]?.[0] || 'General';
            return {
              ...a,
              parentSector,
              breadth20Pct: Math.round((a.a20 / a.n) * 100),
              breadth50Pct: Math.round((a.a50 / a.n) * 100),
              breadth200Pct: a.a200Denom > 0 ? Math.round((a.a200 / a.a200Denom) * 100) : 0,
              highVolPct: Math.round((a.hv / a.n) * 100),
              medianRet1w: round1(med1w),
              medianRet1m: round1(med1m),
            };
          });

        if (!rawList.length) continue;
        const totalStocks = rawList.reduce((s, x) => s + x.n, 0) || 1;
        const mktB50Rate = rawList.reduce((s, x) => s + x.a50, 0) / totalStocks;
        const mktTrigRate = rawList.reduce((s, x) => s + x.breakouts, 0) / totalStocks;
        const benchRet20d = median(rawList.map(x => x.medianRet1m ?? 0)) ?? 0;

        const heatInputs = rawList.map(g => {
          const shrunkB50 = empiricalBayesShrink(g.a50, g.n, mktB50Rate) * 100;
          const prevB20 = refB20Map.get(g.id) ?? g.breadth20Pct;
          const deltaB20 = g.breadth20Pct - prevB20;
          const excessRet20d = (g.medianRet1m ?? 0) - benchRet20d;
          const rupeeVolRatio = 0.8 + (g.highVolPct / 100) * 1.1;
          const shrunkTrig = empiricalBayesShrink(g.breakouts, g.n, mktTrigRate);
          return {
            id: g.id,
            shrunkBreadth50Pct: shrunkB50,
            deltaBreadth20_10d: deltaB20,
            medianExcessRet20d: excessRet20d,
            medianRupeeVolRatio: rupeeVolRatio,
            shrunkTriggerDensity: shrunkTrig,
            catalystVelocity: 0, // strictly causal from DailyBar (no future text leakage)
          };
        });

        const heatOutputs = computeCrossSectionalHeatScores(heatInputs);
        const heatById = new Map(heatOutputs.map(h => [h.id, h]));

        // Rescale the 3 price-only pillars (0.45 + 0.30 + 0.10 = 0.85) onto the full [0..100] v3 scale
        // so backfilled snapshots share the exact same ~48-pt mean as live 4-pillar v3 snapshots
        // (preventing a systematic +11pt fake upward jump when catalystVelocity=0 historically).
        const snaps: ThemeSnapshotRowInput[] = rawList.map(g => {
          const ho = heatById.get(g.id);
          const inp = heatInputs.find(x => x.id === g.id)!;
          const scaledHeat = ho ? Math.round(Math.max(0, Math.min(100, ho.heatScore / 0.85))) : 0;
          const lifecycle = classifyLifecycleRegime({
            shrunkBreadth50Pct: inp.shrunkBreadth50Pct,
            excessRet20d: inp.medianExcessRet20d,
            deltaBreadth20_10d: inp.deltaBreadth20_10d,
            medianExtFrom50Dma: g.medianRet1m ?? 0,
            triggeredCount: g.breakouts,
            catalystScore: 0,
          });
          return {
            id: g.id,
            name: g.name,
            parentSector: g.parentSector,
            stockCount: g.n,
            heatScore: scaledHeat,
            breadth20Pct: g.breadth20Pct,
            breadth50Pct: g.breadth50Pct,
            breadth200Pct: g.breadth200Pct,
            medianRet1w: g.medianRet1w,
            medianRet1m: g.medianRet1m,
            highVolPct: g.highVolPct,
            lifecycle,
          };
        });

        const cnt = await upsertSnapshotBatch(dt, snaps, 'backfill', {
          scoreVersion: CURRENT_HEAT_SCORE_VERSION,
          forceOverwritePreV3,
        });
        datesWritten++;
        rowsWritten += cnt;
      }

      historyCache = null;
      console.log(
        `[ThemeHeatSnapshot] Backfilled ${datesWritten} v${CURRENT_HEAT_SCORE_VERSION} trading days (${rowsWritten} rows, ${firstTargetDate}..${lastTargetDate}, forceOverwritePreV3=${forceOverwritePreV3}).`
      );
      return { datesWritten, rowsWritten, minDate: firstTargetDate, maxDate: lastTargetDate };
    })();

  backfillInFlight = task;
  try {
    return await task;
  } finally {
    backfillInFlight = null;
  }
}
