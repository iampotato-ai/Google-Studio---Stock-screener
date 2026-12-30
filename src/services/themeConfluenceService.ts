/**
 * Cross-Tab Confluence Engine for Theme Radar
 *
 * Identifies the highest-conviction setups appearing simultaneously across
 * 2+ independent Theme Radar engines:
 *   1. early_flip  - Inside an RRG Early Flip (or strong Broad Surge) sub-theme
 *   2. cluster     - Inside a Tape Correlation Cluster (extra weight if Cross-Sector)
 *   3. spike       - Mentioned in a Confirmed Theme or Early Watch Phrase Spike
 *   4. tight       - Coiled 10D/20D price base (range <= 9.5% & contraction <= 0.85)
 *   5. trigger     - Active EP / MYB / Bull Snort trigger in a warming theme (Heat >= 45 or Thrust)
 */

import { loadThemeCorpusMatrix, getTightnessMapFromCorpus } from './themeCorpusLoader.js';
import { getThemeRadarOverview } from './themeRadarService.js';
import { getSubThemeRrgAndFlips } from './subThemeRrgService.js';
import { getPriceCorrelationClusters } from './priceClusterService.js';
import { getThemePhraseSpikes } from './phraseSpikeService.js';
import { getThemeHeatHistoryStore, computeThemeHeatMomentum, getIstDateStr } from './themeHeatSnapshotService.js';

export type ConfluenceSignalKey = 'early_flip' | 'cluster' | 'spike' | 'tight' | 'trigger';

export interface ConfluenceSignalTag {
  key: ConfluenceSignalKey;
  label: string;
  detail: string;
  isStrong?: boolean;
}

export interface ConfluenceStockEntry {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  close: number;
  ret1m: number | null;
  ret3m: number | null;
  rvol: number | null;
  above50: boolean | null;
  tightnessScore: number | null;
  range10Pct: number | null;
  contractionRatio: number | null;
  isTightBase: boolean;
  engineCount: number;
  convictionScore: number;
  signals: ConfluenceSignalTag[];
  triggers: string[];
  themeId: string | null;
  themeName: string | null;
  themeHeat: number | null;
  rrgStatus: string | null;
  clusterId: string | null;
  clusterLabel: string | null;
  isCrossSectorCluster: boolean;
  phraseId: string | null;
  phraseLabel: string | null;
  phraseVerdict: string | null;
}

export interface ConfluenceCompactBadge {
  c: number;
  s: number;
  t: ConfluenceSignalKey[];
  tip: string;
}

export interface ThemeConfluenceResult {
  kpis: {
    totalMultiEngine: number;
    triplePlusCount: number;
    quadPlusCount: number;
    tightConfluenceCount: number;
    earlyFlipConfluenceCount: number;
    crossSectorConfluenceCount: number;
    enginesEvaluated: string[];
  };
  entries: ConfluenceStockEntry[];
  bySymbol: Record<string, ConfluenceCompactBadge>;
  computedAt: string;
  cacheHit: boolean;
}

interface TightnessInfo {
  tightnessScore: number;
  range10Pct: number;
  range20Pct: number;
  contractionRatio: number;
  isTightBase: boolean;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
let cachedResult: { ts: number; data: ThemeConfluenceResult } | null = null;
let inFlight: Promise<ThemeConfluenceResult> | null = null;

export function invalidateThemeConfluenceCache(): void {
  cachedResult = null;
}

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/-EQ$/i, '');
}

async function computeTightnessMapForSymbols(symbols: string[]): Promise<Map<string, TightnessInfo>> {
  const uniq = Array.from(new Set(symbols.map(normSym).filter(Boolean))).slice(0, 320);
  if (!uniq.length) return new Map();

  try {
    const corpus = await loadThemeCorpusMatrix({ force: false });
    return getTightnessMapFromCorpus(corpus, uniq);
  } catch (err: any) {
    console.info('[Theme Confluence Tightness] Skipped:', err?.message || err);
    return new Map();
  }
}

function buildCompactBadge(e: ConfluenceStockEntry): ConfluenceCompactBadge {
  const parts = e.signals.map(sig => `${sig.label}: ${sig.detail}`);
  return {
    c: e.engineCount,
    s: e.convictionScore,
    t: e.signals.map(sig => sig.key),
    tip: `${e.engineCount}x Confluence (${e.convictionScore}/100)\n${parts.join('\n')}`,
  };
}

export async function getThemeConfluence(
  universe: any[],
  options: {
    force?: boolean;
    precomputed?: {
      overview?: any;
      rrg?: any;
      clusters?: any;
      spikes?: any;
      corpus?: any;
    };
  } = {},
): Promise<ThemeConfluenceResult> {
  const force = Boolean(options.force);
  if (!force && !options.precomputed && cachedResult && Date.now() - cachedResult.ts < CACHE_TTL_MS) {
    return { ...cachedResult.data, cacheHit: true };
  }
  if (!force && !options.precomputed && inFlight) {
    return inFlight;
  }

  const run = (async (): Promise<ThemeConfluenceResult> => {
    const enginesEvaluated: string[] = [];

    // 1. Sub-Theme Overview (reuse precomputed sequential run when supplied)
    const corpus = options.precomputed?.corpus || await loadThemeCorpusMatrix({ force: false }).catch(() => null);
    const overview = options.precomputed?.overview || getThemeRadarOverview(universe, {
      capTier: 'all',
      minGroupSize: 3,
      windowDays: 30,
      force: false,
      corpus: corpus || undefined,
    });
    enginesEvaluated.push('Sub-Theme Heat & Triggers');

    // Enrich thrust flags if snapshot history exists
    const thrustThemeIds = new Set<string>();
    try {
      const store = await getThemeHeatHistoryStore(false);
      const today = getIstDateStr();
      for (const t of overview.themes) {
        const mom = computeThemeHeatMomentum(t.heatScore, t.breadth50Pct, today, store.byTheme.get(t.id) || []);
        if (mom.breadthThrust) thrustThemeIds.add(t.id);
      }
    } catch { /* optional */ }

    // 2. Reuse precomputed sequential stages when supplied, else fetch lazily
    let rrg = options.precomputed?.rrg ?? null;
    let cl = options.precomputed?.clusters ?? null;
    let sp = options.precomputed?.spikes ?? null;
    if (!rrg || !cl || !sp) {
      const [rrgSettled, clSettled, spSettled] = await Promise.allSettled([
        rrg ? Promise.resolve(rrg) : getSubThemeRrgAndFlips(universe, { benchmark: 'market', minGroupSize: 3, tailWeeks: 8, lookbackDays: 20, force: false }),
        cl ? Promise.resolve(cl) : getPriceCorrelationClusters(universe, { windowMode: 'blend', poolSize: 120, force: false }),
        sp ? Promise.resolve(sp) : getThemePhraseSpikes(universe, { windowDays: 30, force: false }),
      ]);
      rrg = rrgSettled.status === 'fulfilled' ? rrgSettled.value : null;
      cl = clSettled.status === 'fulfilled' ? clSettled.value : null;
      sp = spSettled.status === 'fulfilled' ? spSettled.value : null;
    }

    if (rrg) enginesEvaluated.push('RRG & Early Flips');
    if (cl) enginesEvaluated.push('Tape Clusters');
    if (sp) enginesEvaluated.push('Phrase Spikes');

    // Universe lookup map — mirror themeRadarService normSym(u.clean_ticker || u.ticker || u.symbol)
    // plus hyphen/underscore variants (e.g. BAJAJ-AUTO <-> BAJAJ_AUTO)
    const uMap = new Map<string, any>();
    for (const u of universe) {
      const sym = normSym(u?.clean_ticker || u?.ticker || u?.symbol);
      if (!sym) continue;
      if (!uMap.has(sym)) uMap.set(sym, u);
      const hy = sym.replace(/_/g, '-');
      const un = sym.replace(/-/g, '_');
      if (hy !== sym && !uMap.has(hy)) uMap.set(hy, u);
      if (un !== sym && !uMap.has(un)) uMap.set(un, u);
    }

    // Mutable candidate accumulator
    interface Acc {
      symbol: string;
      name: string;
      sector: string;
      industry: string;
      close: number;
      ret1m: number | null;
      ret3m: number | null;
      rvol: number | null;
      above50: boolean | null;
      triggers: Set<string>;
      signals: Map<ConfluenceSignalKey, ConfluenceSignalTag>;
      themeId: string | null;
      themeName: string | null;
      themeHeat: number | null;
      rrgStatus: string | null;
      clusterId: string | null;
      clusterLabel: string | null;
      isCrossSectorCluster: boolean;
      phraseId: string | null;
      phraseLabel: string | null;
      phraseVerdict: string | null;
    }

    const accMap = new Map<string, Acc>();
    const ensure = (rawSym: string, fallback?: Partial<Acc>): Acc => {
      const sym = normSym(rawSym);
      let a = accMap.get(sym);
      if (!a) {
        const u = uMap.get(sym) || uMap.get(sym.replace(/-/g, '_')) || uMap.get(sym.replace(/_/g, '-'));
        const close = Number(u?.close ?? fallback?.close ?? 0);
        a = {
          symbol: sym,
          name: String(u?.name || fallback?.name || sym),
          sector: String(u?.sector || fallback?.sector || 'General'),
          industry: String(u?.industry || fallback?.industry || 'Other'),
          close: Number.isFinite(close) ? close : 0,
          ret1m: u?.ret1m != null ? Number(u.ret1m) : (fallback?.ret1m ?? null),
          ret3m: u?.ret3m != null ? Number(u.ret3m) : (fallback?.ret3m ?? null),
          rvol: u?.rvol != null ? Number(u.rvol) : (fallback?.rvol ?? null),
          above50: (() => {
            if (typeof u?.above50 === 'boolean') return u.above50;
            const s50 = Number(u?.SMA50 ?? u?.sma50 ?? 0);
            return Number.isFinite(close) && close > 0 && Number.isFinite(s50) && s50 > 0 ? close > s50 : null;
          })(),
          triggers: new Set<string>(),
          signals: new Map(),
          themeId: null,
          themeName: null,
          themeHeat: null,
          rrgStatus: null,
          clusterId: null,
          clusterLabel: null,
          isCrossSectorCluster: false,
          phraseId: null,
          phraseLabel: null,
          phraseVerdict: null,
        };
        accMap.set(sym, a);
      }
      return a;
    };

    // Index stock -> theme overview metadata + TRIGGER signal
    const themeBySym = new Map<string, { id: string; name: string; heat: number; isThrust: boolean }>();
    for (const grp of overview.themes) {
      const isThrust = thrustThemeIds.has(grp.id);
      for (const s of grp.stocks || []) {
        const sym = normSym(s.symbol);
        if (!sym) continue;
        themeBySym.set(sym, { id: grp.id, name: grp.name, heat: grp.heatScore, isThrust });

        const trigs: string[] = [];
        if (s.triggers?.ep) trigs.push('EP');
        if (s.triggers?.myb) trigs.push('MYB');
        if (s.triggers?.bs) trigs.push('BS');

        if (trigs.length > 0 && (grp.heatScore >= 45 || isThrust)) {
          const a = ensure(sym, {
            name: s.name,
            ret1m: s.ret1m,
            ret3m: s.ret3m,
            rvol: s.rvol,
            above50: s.above50,
          });
          trigs.forEach(t => a.triggers.add(t));
          a.themeId = grp.id;
          a.themeName = grp.name;
          a.themeHeat = grp.heatScore;
          a.signals.set('trigger', {
            key: 'trigger',
            label: trigs.join('/'),
            detail: `${grp.name} (Heat ${grp.heatScore}${isThrust ? ', Thrust' : ''})`,
            isStrong: trigs.length >= 2 || isThrust || grp.heatScore >= 60,
          });
        }
      }
    }

    // Engine: RRG & Early Flip
    if (rrg) {
      for (const it of rrg.items) {
        const isEarly = it.flipStatus === 'Early Flip';
        const isStrongSurge = it.flipStatus === 'Broad Surge' && it.flipSpreadVsParent >= 12;
        const isFreshUp = it.isFreshCrossing && (it.quadrant === 'Improving' || it.quadrant === 'Leading');
        if (!isEarly && !isStrongSurge && !isFreshUp) continue;

        const lbl = isEarly ? 'Early Flip' : (isStrongSurge ? 'Broad Surge' : 'RRG Cross');
        for (const l of it.leaders || []) {
          const a = ensure(l.symbol, { ret1m: l.ret1m, above50: l.above50Now });
          a.rrgStatus = lbl;
          if (!a.themeId) {
            const tm = themeBySym.get(a.symbol);
            a.themeId = tm?.id || it.id;
            a.themeName = tm?.name || it.name;
            a.themeHeat = tm?.heat ?? null;
          }
          const existing = a.signals.get('early_flip');
          if (!existing || (isEarly && !existing.isStrong)) {
            a.signals.set('early_flip', {
              key: 'early_flip',
              label: lbl,
              detail: `${it.name} (>50D ${it.breadth50Prev}%->${it.breadth50Now}%)`,
              isStrong: isEarly || l.flippedAbove50,
            });
          }
        }
      }
    }

    // Engine: Tape Correlation Clusters
    if (cl) {
      for (const c of cl.clusters || []) {
        const clLabel = c.aiCluster?.theme_label || `Cluster #${c.id.replace('cluster-', '')}`;
        for (const m of c.members || []) {
          const a = ensure(m.symbol, {
            name: m.name,
            sector: m.sector,
            industry: m.industry,
            close: m.close,
            ret1m: m.ret1m,
            ret3m: m.ret3m,
            rvol: m.rvol,
          });
          (m.triggers || []).forEach(t => a.triggers.add(String(t).toUpperCase()));
          const existing = a.signals.get('cluster');
          if (!existing || (c.isCrossSector && !existing.isStrong)) {
            a.clusterId = c.id;
            a.clusterLabel = clLabel;
            a.isCrossSectorCluster = c.isCrossSector;
            a.signals.set('cluster', {
              key: 'cluster',
              label: c.isCrossSector ? 'X-Cluster' : 'Cluster',
              detail: `${clLabel} (r=${c.avgCorr.toFixed(2)})`,
              isStrong: c.isCrossSector,
            });
          }
        }
      }
    }

    // Engine: Phrase Spikes (Confirmed Theme or Early Watch)
    if (sp) {
      for (const spike of sp.spikes || []) {
        if (spike.verdict !== 'Confirmed Theme' && spike.verdict !== 'Early Watch') continue;
        const isConfirmed = spike.verdict === 'Confirmed Theme';
        for (const st of spike.topStocks || []) {
          const a = ensure(st.symbol, {
            name: st.name,
            sector: st.sector,
            industry: st.industry,
            close: st.close ?? undefined,
            ret1m: st.ret1m,
            ret3m: st.ret3m,
            rvol: st.rvol,
            above50: st.above50Dma,
          });
          const existing = a.signals.get('spike');
          if (!existing || (isConfirmed && !existing.isStrong)) {
            a.phraseId = spike.id;
            a.phraseLabel = spike.label;
            a.phraseVerdict = spike.verdict;
            a.signals.set('spike', {
              key: 'spike',
              label: isConfirmed ? 'Spike ✓' : 'Early Spike',
              detail: `${spike.label} (${spike.verdict})`,
              isStrong: isConfirmed,
            });
          }
        }
      }
    }

    // Engine: 10D/20D Base Tightness (bounded indexed DailyBar query on candidate pool)
    const candidateSyms = Array.from(accMap.keys());
    const tightnessMap = await computeTightnessMapForSymbols(candidateSyms);
    if (tightnessMap.size > 0) enginesEvaluated.push('Base Tightness (10D/20D)');

    // Assemble final entries (>= 2 engines)
    const entries: ConfluenceStockEntry[] = [];
    const bySymbol: Record<string, ConfluenceCompactBadge> = {};

    for (const a of accMap.values()) {
      const ti = tightnessMap.get(a.symbol);
      if (ti?.isTightBase) {
        a.signals.set('tight', {
          key: 'tight',
          label: 'TIGHT',
          detail: `10D range ${ti.range10Pct}% · contr ${ti.contractionRatio}x`,
          isStrong: ti.tightnessScore >= 75,
        });
      }

      const sigList = Array.from(a.signals.values());
      const engineCount = sigList.length;
      if (engineCount < 2) continue;

      if (!a.themeId) {
        const tm = themeBySym.get(a.symbol);
        if (tm) {
          a.themeId = tm.id;
          a.themeName = tm.name;
          a.themeHeat = tm.heat;
        }
      }

      // Weighted conviction score (0-100)
      let pts = engineCount * 18; // 2->36, 3->54, 4->72, 5->90
      if (a.signals.get('early_flip')?.isStrong) pts += 8;
      if (a.isCrossSectorCluster) pts += 8;
      if (a.phraseVerdict === 'Confirmed Theme') pts += 8;
      if (ti?.isTightBase) pts += Math.round((ti.tightnessScore / 100) * 10);
      if (a.triggers.size >= 2) pts += 6;
      else if (a.triggers.size === 1) pts += 3;
      if (a.above50 === true) pts += 4;
      const convictionScore = Math.max(0, Math.min(100, pts));

      const entry: ConfluenceStockEntry = {
        symbol: a.symbol,
        name: a.name,
        sector: a.sector,
        industry: a.industry,
        close: a.close,
        ret1m: a.ret1m,
        ret3m: a.ret3m,
        rvol: a.rvol,
        above50: a.above50,
        tightnessScore: ti?.tightnessScore ?? null,
        range10Pct: ti?.range10Pct ?? null,
        contractionRatio: ti?.contractionRatio ?? null,
        isTightBase: Boolean(ti?.isTightBase),
        engineCount,
        convictionScore,
        signals: sigList,
        triggers: Array.from(a.triggers),
        themeId: a.themeId,
        themeName: a.themeName,
        themeHeat: a.themeHeat,
        rrgStatus: a.rrgStatus,
        clusterId: a.clusterId,
        clusterLabel: a.clusterLabel,
        isCrossSectorCluster: a.isCrossSectorCluster,
        phraseId: a.phraseId,
        phraseLabel: a.phraseLabel,
        phraseVerdict: a.phraseVerdict,
      };
      entries.push(entry);
      bySymbol[a.symbol] = buildCompactBadge(entry);
    }

    entries.sort((x, y) =>
      y.engineCount - x.engineCount ||
      y.convictionScore - x.convictionScore ||
      ((y.rvol ?? 0) - (x.rvol ?? 0))
    );

    const data: ThemeConfluenceResult = {
      kpis: {
        totalMultiEngine: entries.length,
        triplePlusCount: entries.filter(e => e.engineCount >= 3).length,
        quadPlusCount: entries.filter(e => e.engineCount >= 4).length,
        tightConfluenceCount: entries.filter(e => e.isTightBase).length,
        earlyFlipConfluenceCount: entries.filter(e => e.signals.some(s => s.key === 'early_flip')).length,
        crossSectorConfluenceCount: entries.filter(e => e.isCrossSectorCluster).length,
        enginesEvaluated,
      },
      entries,
      bySymbol,
      computedAt: new Date().toISOString(),
      cacheHit: false,
    };

    cachedResult = { ts: Date.now(), data };
    return data;
  })();

  inFlight = run;
  try {
    return await run;
  } finally {
    if (inFlight === run) inFlight = null;
  }
}
