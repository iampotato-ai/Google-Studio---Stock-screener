/**
 * India-TCS Multi-Horizon Ranks, Weinstein Stage Analysis & New Highs/Lows Engine (Sprint 1)
 *
 * Computes all 3 Deepvue-style views across `theme | industry | sector` directly from the
 * single shared `ThemeCorpusMatrix` (545 calendar days / ~375 trading days):
 *   A. Rank Matrix: equal-weight & trimmed-mean 1D / 1W / 1M / 3M / 6M / 12M returns,
 *      ranks 1..N, and rank-change superscript deltas vs 20 trading days ago.
 *   B. Weinstein Stage Analysis: deterministic S1/S2/S3/S4 per stock + Market Overview
 *      + 120-trading-day daily `% S2` vs `% S4` time-series + per-group Health badge.
 *   C. New Highs / Lows: 52W highs/lows, within 5% of high, net H/L %, % above 50/200 DMA.
 *   D. Group Constituents Drill-Down (`% Advancing`, Primary/Secondary, Filing Evidence PDF URL).
 *   E. Compact `/api/v1/tcs/map` cache for Sprint 2 Screener & Charts Pro overlays.
 *
 * Persisted in RAM + `data/tcs_analytics_v1.json` + Postgres `PersistentJsonCache` (`tcs_analytics_v1`)
 * with stale-while-revalidate so endpoints respond in <30ms.
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';
import { loadThemeCorpusMatrix, type ThemeCorpusMatrix, type SymbolCorpusSeries } from './themeCorpusLoader.js';
import {
  loadAllTcsMappings,
  getActiveTcsThemes,
  applyIndustryFallbacks,
  type StockThemeMappingRow,
} from './tcsClassificationService.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';

export type TcsLevel = 'theme' | 'industry' | 'sector';
export type TcsStage = 'S1' | 'S2' | 'S3' | 'S4';
export type TcsHealth = 'Strong' | 'Neutral' | 'Weak';

export const TCS_ANALYTICS_SCHEMA_VERSION = 1;
const TCS_ANALYTICS_TTL_MS = 45 * 60 * 1000;
const PG_CACHE_ID = 'tcs_analytics_v1' as const;
const CACHE_FILE = path.join(process.cwd(), 'data', 'tcs_analytics_v1.json');

export interface TcsStockRow {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  close: number;
  ret1d: number | null;
  ret1w: number | null;
  ret1m: number | null;
  ret3m: number | null;
  ret6m: number | null;
  ret12m: number | null;
  rsRating: number;
  stage: TcsStage;
  isPrimary: boolean;
  allThemes: Array<{ slug: string; name: string; isPrimary: boolean; rankOrder: number }>;
  source: string;
  filingCount: number;
  evidenceSummary: string | null;
  evidenceUrl: string | null;
  is52wHigh: boolean;
  is52wLow: boolean;
  within5PctHigh: boolean;
  above50Dma: boolean;
  above200Dma: boolean;
  adtv20dCr: number | null;
}

export interface TcsRankGroupRow {
  slug: string;
  name: string;
  category: string;
  level: TcsLevel;
  stockCount: number;
  primaryStockCount: number;
  ret1d: number | null;
  ret1w: number | null;
  ret1m: number | null;
  ret3m: number | null;
  ret6m: number | null;
  ret12m: number | null;
  trimmedRet1m: number | null;
  rank1d: number | null;
  rank1w: number | null;
  rank1m: number | null;
  rank3m: number | null;
  rank6m: number | null;
  rank12m: number | null;
  rankDelta1m: number | null;
  rankDelta3m: number | null;
  rankDelta6m: number | null;
  topLeaders: Array<{ symbol: string; ret1m: number | null; stage: TcsStage }>;
}

export interface TcsStageGroupRow {
  slug: string;
  name: string;
  category: string;
  level: TcsLevel;
  stockCount: number;
  s1Count: number;
  s2Count: number;
  s3Count: number;
  s4Count: number;
  s1Pct: number;
  s2Pct: number;
  s3Pct: number;
  s4Pct: number;
  s1PlusS2Pct: number;
  health: TcsHealth;
}

export interface TcsHighLowGroupRow {
  slug: string;
  name: string;
  category: string;
  level: TcsLevel;
  stockCount: number;
  new52wHighCount: number;
  new52wLowCount: number;
  within5PctOfHighCount: number;
  netHighLowPct: number;
  pctAbove50Dma: number;
  pctAbove200Dma: number;
}

export interface TcsStageHistoryPoint {
  date: string;
  s1Pct: number;
  s2Pct: number;
  s3Pct: number;
  s4Pct: number;
  total: number;
}

export interface TcsMarketStageOverview {
  total: number;
  s1Count: number;
  s2Count: number;
  s3Count: number;
  s4Count: number;
  s1Pct: number;
  s2Pct: number;
  s3Pct: number;
  s4Pct: number;
  history120d: TcsStageHistoryPoint[];
}

export interface TcsLevelBundle {
  ranks: TcsRankGroupRow[];
  stages: TcsStageGroupRow[];
  highsLows: TcsHighLowGroupRow[];
}

export interface TcsMarketHighLowOverview {
  total: number;
  new52wHighCount: number;
  new52wLowCount: number;
  within5PctOfHighCount: number;
  netHighLow: number;
  netHighLowPct: number;
  pctAbove50Dma: number;
  pctAbove200Dma: number;
}

export interface TcsThemeMapMeta {
  name: string;
  category: string;
  rank1m: number | null;
  rank3m: number | null;
  rankDelta1m: number | null;
  health: TcsHealth | null;
  s2Pct: number | null;
}

export interface TcsStockMapCompact {
  primary: string;
  themes: string[];
  sources: string[];
}

export interface TcsAnalyticsSnapshot {
  schema_version: number;
  generatedAt: string;
  asOfDate: string;
  universeCount: number;
  mappedCount: number;
  fallbackCount: number;
  marketStageOverview: TcsMarketStageOverview;
  marketHighLowOverview?: TcsMarketHighLowOverview;
  levels: Record<TcsLevel, TcsLevelBundle>;
  symbolMap: Record<string, { primary: string; primarySlug: string; sources?: string[]; themes: Array<{ slug: string; name: string; isPrimary: boolean; rankOrder: number }> }>;
  groupMembers: Record<TcsLevel, Record<string, TcsStockRow[]>>;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function slugifyGroupName(raw: string): string {
  return String(raw || 'other')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'other';
}

function smaAtIdx(arr: Float64Array, endIdx: number, period: number): number | null {
  if (endIdx < period - 1) return null;
  let sum = 0;
  let cnt = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) {
    const v = arr[i];
    if (v > 0 && Number.isFinite(v)) {
      sum += v;
      cnt++;
    }
  }
  return cnt >= Math.floor(period * 0.8) ? sum / cnt : null;
}

/**
 * Pure deterministic Weinstein Stage classifier (S1/S2/S3/S4) using:
 *  - Close vs 150 DMA & 200 DMA
 *  - 200 DMA 20-day slope
 *  - 50 DMA vs 150 DMA alignment
 */
export function classifyTcsWeinsteinStage(params: {
  close: number;
  sma50: number | null;
  sma150: number | null;
  sma200: number | null;
  sma200Prev20: number | null;
}): TcsStage {
  const { close, sma50, sma150, sma200, sma200Prev20 } = params;
  if (!(close > 0)) return 'S1';

  const longMa = sma200 ?? sma150;
  if (longMa === null || !(longMa > 0)) {
    if (sma50 && close > sma50 * 1.03) return 'S2';
    if (sma50 && close < sma50 * 0.97) return 'S4';
    return 'S1';
  }

  const distLongPct = ((close - longMa) / longMa) * 100;
  const slopePct =
    sma200 !== null && sma200Prev20 !== null && sma200Prev20 > 0
      ? ((sma200 - sma200Prev20) / sma200Prev20) * 100
      : 0;
  const fastAboveMid = sma50 !== null && sma150 !== null ? sma50 >= sma150 * 0.99 : distLongPct >= 0;

  // S2: Advancing Uptrend (above long MA, non-declining long slope, constructive alignment)
  if (close > longMa && distLongPct >= 1.5 && slopePct >= -0.4 && (fastAboveMid || distLongPct >= 6)) {
    return 'S2';
  }
  // S4: Declining Downtrend (below long MA, non-rising slope or deep breakdown)
  if (close < longMa && distLongPct <= -1.5 && (slopePct <= 0.4 || (!fastAboveMid && distLongPct <= -6))) {
    return 'S4';
  }
  // S3: Topping / Distribution (near/rolling long MA after an upward slope)
  if (slopePct > 0.3 && Math.abs(distLongPct) <= 6.5 && !fastAboveMid) {
    return 'S3';
  }
  if (slopePct > 0.6 && close <= (sma50 ?? close) * 0.98 && distLongPct <= 8 && distLongPct >= -4) {
    return 'S3';
  }
  // S1: Basing / Accumulation
  return 'S1';
}

export function classifyGroupStageHealth(s2Pct: number, s4Pct: number): TcsHealth {
  if (s2Pct >= 50 && s2Pct > s4Pct) return 'Strong';
  if (s4Pct >= 45) return 'Weak';
  return 'Neutral';
}

function retAtOffset(close: Float64Array, endIdx: number, lookback: number): number | null {
  const prevIdx = endIdx - lookback;
  if (prevIdx < 0 || endIdx < 0) return null;
  const c0 = close[prevIdx];
  const c1 = close[endIdx];
  if (!(c0 > 0) || !(c1 > 0)) return null;
  const r = ((c1 - c0) / c0) * 100;
  return Number.isFinite(r) && Math.abs(r) < 1200 ? round1(r) : null;
}

function trimmedMean(vals: number[], trimFrac = 0.1): number | null {
  if (!vals.length) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const k = sorted.length >= 10 ? Math.floor(sorted.length * trimFrac) : 0;
  const slice = sorted.slice(k, sorted.length - k);
  if (!slice.length) return null;
  const sum = slice.reduce((a, b) => a + b, 0);
  return round1(sum / slice.length);
}

function eqMean(vals: number[]): number | null {
  if (!vals.length) return null;
  return round1(vals.reduce((a, b) => a + b, 0) / vals.length);
}

/**
 * Pure rank assigner (1 = highest return) returning map slug -> rank.
 */
export function assignDescendingRanks(items: Array<{ slug: string; val: number | null }>): Map<string, number> {
  const valid = items
    .filter((x): x is { slug: string; val: number } => x.val !== null && Number.isFinite(x.val))
    .sort((a, b) => b.val - a.val);
  const out = new Map<string, number>();
  valid.forEach((it, idx) => out.set(it.slug, idx + 1));
  return out;
}

/**
 * Computes rank improvement superscript delta (positive = jumped UP in rank, e.g. 79 -> 1 = +78).
 */
export function computeRankDelta(rankNow: number | null, rank20dAgo: number | null): number | null {
  if (rankNow === null || rank20dAgo === null) return null;
  return rank20dAgo - rankNow;
}

function computeSeriesStageAt(s: SymbolCorpusSeries, idx: number): TcsStage {
  const close = s.close[idx];
  const sma50 = smaAtIdx(s.close, idx, 50);
  const sma150 = smaAtIdx(s.close, idx, 150);
  const sma200 = smaAtIdx(s.close, idx, 200);
  const sma200Prev20 = idx >= 20 ? smaAtIdx(s.close, idx - 20, 200) : null;
  return classifyTcsWeinsteinStage({ close, sma50, sma150, sma200, sma200Prev20 });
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

let ramSnapshot: { ts: number; data: TcsAnalyticsSnapshot } | null = null;
let inFlightBuild: Promise<TcsAnalyticsSnapshot> | null = null;

function writeLocalAtomic(payload: { snap: { ts: number; data: TcsAnalyticsSnapshot } }): void {
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${CACHE_FILE}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, CACHE_FILE);
  } catch (err: any) {
    console.warn('[TCS Analytics] local write notice:', err?.message || err);
  }
}

export function reloadTcsAnalyticsFromDisk(): boolean {
  try {
    if (!fs.existsSync(CACHE_FILE)) return false;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    const entry = raw?.snap;
    if (entry?.data && Number(entry.data.schema_version) >= TCS_ANALYTICS_SCHEMA_VERSION && Number(entry.ts) > 0) {
      ramSnapshot = { ts: Number(entry.ts), data: entry.data };
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function hydrateTcsAnalyticsFromPg(): Promise<boolean> {
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ payload: any }>>(
      `SELECT payload FROM "PersistentJsonCache" WHERE id = $1 LIMIT 1`,
      PG_CACHE_ID
    );
    const entry = rows?.[0]?.payload?.snap;
    if (entry?.data && Number(entry.data.schema_version) >= TCS_ANALYTICS_SCHEMA_VERSION && Number(entry.ts) > 0) {
      ramSnapshot = { ts: Number(entry.ts), data: entry.data };
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getStaleOrFreshTcsAnalytics(): { data: TcsAnalyticsSnapshot; isStale: boolean } | null {
  if (!ramSnapshot) reloadTcsAnalyticsFromDisk();
  if (!ramSnapshot) return null;
  if (Number(ramSnapshot.data?.schema_version) < TCS_ANALYTICS_SCHEMA_VERSION) return null;
  return {
    data: ramSnapshot.data,
    isStale: Date.now() - ramSnapshot.ts >= TCS_ANALYTICS_TTL_MS,
  };
}

export function invalidateTcsAnalyticsCache(): void {
  ramSnapshot = null;
}

/**
 * Full TCS Analytics Builder: computes all 3 levels (theme | industry | sector),
 * 120-trading-day Stage S2/S4 history, New Highs/Lows, Constituents, and `/map`.
 */
export async function buildTcsAnalyticsSnapshot(
  universe: any[],
  opts?: { corpus?: ThemeCorpusMatrix; ensureFallbacks?: boolean }
): Promise<TcsAnalyticsSnapshot> {
  const t0 = Date.now();
  const corpus = opts?.corpus || (await loadThemeCorpusMatrix({ force: false, calendarLookbackDays: 545 }));

  // Index universe metadata (same clean_ticker/ticker/symbol fallback pattern as Theme Radar)
  const uMap = new Map<string, { name: string; sector: string; industry: string }>();
  for (const u of universe || []) {
    const sym = normSym(u?.clean_ticker || u?.ticker || u?.symbol);
    if (!sym) continue;
    const entry = {
      name: String(u?.name || u?.company_name || sym).trim(),
      sector: String(u?.sector || 'Unknown').trim() || 'Unknown',
      industry: String(u?.industry || 'Unknown').trim() || 'Unknown',
    };
    uMap.set(sym, entry);
    uMap.set(sym.replace(/-/g, '_'), entry);
    uMap.set(sym.replace(/_/g, '-'), entry);
  }

  // Ensure every liquid NSE symbol in DailyBar has at least an industry_fallback mapping
  if (opts?.ensureFallbacks !== false) {
    const fallbackCands: Array<{ symbol: string; industry?: string | null; sector?: string | null }> = [];
    for (const [sym, ser] of corpus.bySymbol.entries()) {
      if ((ser.adtv20dCr ?? 0) < 0.1 && ser.rawBarCount < 30) continue;
      const u = uMap.get(sym);
      fallbackCands.push({ symbol: sym, industry: u?.industry, sector: u?.sector });
    }
    await applyIndustryFallbacks(fallbackCands).catch(() => {});
  }

  const [mappingsBySym, activeThemes] = await Promise.all([
    loadAllTcsMappings(),
    getActiveTcsThemes(),
  ]);
  const themeMetaMap = new Map(activeThemes.map(t => [t.slug, t]));

  const nowIdx = corpus.numDates - 1;
  const idx20Ago = Math.max(0, nowIdx - 20);

  // Build per-stock metrics + weighted RS percentile across active NSE universe
  const stockRaw: Array<TcsStockRow & { rsScoreRaw: number }> = [];
  let s1Tot = 0, s2Tot = 0, s3Tot = 0, s4Tot = 0;
  let fallbackCount = 0;

  for (const [sym, ser] of corpus.bySymbol.entries()) {
    const u = uMap.get(sym);
    if (!u && ser.rawBarCount < 50) continue;
    const maps = mappingsBySym.get(sym) || [];
    const primary = maps.find(m => m.isPrimary) || maps[0] || null;
    if (primary?.source === 'industry_fallback') fallbackCount++;

    const close = ser.close[nowIdx];
    if (!(close > 0)) continue;
    const ret1d = retAtOffset(ser.close, nowIdx, 1);
    const ret1w = retAtOffset(ser.close, nowIdx, 5);
    const ret1m = retAtOffset(ser.close, nowIdx, 21);
    const ret3m = retAtOffset(ser.close, nowIdx, 63);
    const ret6m = retAtOffset(ser.close, nowIdx, 126);
    const ret12m = retAtOffset(ser.close, nowIdx, 252);

    const s50 = smaAtIdx(ser.close, nowIdx, 50);
    const s150 = smaAtIdx(ser.close, nowIdx, 150);
    const s200 = smaAtIdx(ser.close, nowIdx, 200);
    const s200Prev = nowIdx >= 20 ? smaAtIdx(ser.close, nowIdx - 20, 200) : null;
    const stage = classifyTcsWeinsteinStage({ close, sma50: s50, sma150: s150, sma200: s200, sma200Prev20: s200Prev });
    if (stage === 'S1') s1Tot++;
    else if (stage === 'S2') s2Tot++;
    else if (stage === 'S3') s3Tot++;
    else s4Tot++;

    // Exact 52W High / Low from daily bars (trailing 252 trading days)
    const start52 = Math.max(0, nowIdx - 251);
    let hi52 = 0, lo52 = Infinity;
    for (let d = start52; d <= nowIdx; d++) {
      if (ser.high[d] > hi52) hi52 = ser.high[d];
      if (ser.low[d] > 0 && ser.low[d] < lo52) lo52 = ser.low[d];
    }
    const is52wHigh = hi52 > 0 && ser.high[nowIdx] >= hi52 * 0.995;
    const is52wLow = lo52 < Infinity && ser.low[nowIdx] <= lo52 * 1.005;
    const within5PctHigh = hi52 > 0 && close >= hi52 * 0.95;

    // Classic weighted RS composite (40% 3M + 20% 6M + 20% 9M proxy + 20% 12M)
    const rsScoreRaw =
      (ret3m ?? 0) * 0.4 +
      (ret6m ?? 0) * 0.3 +
      (ret12m ?? ret6m ?? 0) * 0.3;

    stockRaw.push({
      symbol: sym,
      name: u?.name || sym,
      sector: u?.sector || 'Unknown',
      industry: u?.industry || 'Unknown',
      close: round2(close),
      ret1d,
      ret1w,
      ret1m,
      ret3m,
      ret6m,
      ret12m,
      rsRating: 50,
      stage,
      isPrimary: Boolean(primary?.isPrimary),
      allThemes: maps.map(m => ({
        slug: m.themeSlug,
        name: m.themeName,
        isPrimary: m.isPrimary,
        rankOrder: m.rankOrder,
      })),
      source: primary?.source || 'industry_fallback',
      filingCount: maps.reduce((sum, m) => sum + (m.filingCount || 0), 0),
      evidenceSummary: primary?.evidenceSummary || null,
      evidenceUrl: primary?.evidenceUrl || null,
      is52wHigh,
      is52wLow,
      within5PctHigh,
      above50Dma: s50 !== null ? close > s50 : false,
      above200Dma: s200 !== null ? close > s200 : false,
      adtv20dCr: ser.adtv20dCr,
      rsScoreRaw,
    });
  }

  // Assign 1..99 RS percentile ratings
  const sortedRs = [...stockRaw].sort((a, b) => a.rsScoreRaw - b.rsScoreRaw);
  const denom = Math.max(1, sortedRs.length - 1);
  sortedRs.forEach((row, i) => {
    row.rsRating = Math.max(1, Math.min(99, Math.round((i / denom) * 98) + 1));
  });

  const stockBySym = new Map<string, TcsStockRow>(stockRaw.map(({ rsScoreRaw: _r, ...rest }) => [rest.symbol, rest]));

  // Build 120-trading-day historical `% S2` vs `% S4` regime breadth series directly from DailyBar
  const histDays = Math.min(120, Math.max(1, nowIdx - 199));
  const history120d: TcsStageHistoryPoint[] = [];
  const startHistIdx = Math.max(200, nowIdx - histDays + 1);
  const allSeriesArr = Array.from(corpus.bySymbol.values()).filter(s => s.rawBarCount >= 210);
  if (nowIdx >= 200) {
    for (let d = startHistIdx; d <= nowIdx; d++) {
      let c1 = 0, c2 = 0, c3 = 0, c4 = 0;
      for (const s of allSeriesArr) {
        if (!(s.close[d] > 0)) continue;
        const st = computeSeriesStageAt(s, d);
        if (st === 'S1') c1++;
        else if (st === 'S2') c2++;
        else if (st === 'S3') c3++;
        else c4++;
      }
      const tot = c1 + c2 + c3 + c4;
      if (tot > 0) {
        history120d.push({
          date: corpus.dates[d],
          s1Pct: round1((c1 / tot) * 100),
          s2Pct: round1((c2 / tot) * 100),
          s3Pct: round1((c3 / tot) * 100),
          s4Pct: round1((c4 / tot) * 100),
          total: tot,
        });
      }
    }
  }

  const mTot = Math.max(1, s1Tot + s2Tot + s3Tot + s4Tot);
  const marketStageOverview: TcsMarketStageOverview = {
    total: s1Tot + s2Tot + s3Tot + s4Tot,
    s1Count: s1Tot,
    s2Count: s2Tot,
    s3Count: s3Tot,
    s4Count: s4Tot,
    s1Pct: round1((s1Tot / mTot) * 100),
    s2Pct: round1((s2Tot / mTot) * 100),
    s3Pct: round1((s3Tot / mTot) * 100),
    s4Pct: round1((s4Tot / mTot) * 100),
    history120d,
  };

  // Helper building Ranks + Stages + Highs/Lows + Members for a grouping level
  const buildLevel = (level: TcsLevel): { bundle: TcsLevelBundle; members: Record<string, TcsStockRow[]> } => {
    const groups = new Map<string, { name: string; category: string; rows: Array<{ stock: TcsStockRow; isPrimary: boolean; source: string; evidenceSummary: string | null; evidenceUrl: string | null; filingCount: number }> }>();

    for (const st of stockBySym.values()) {
      if (level === 'theme') {
        const maps = mappingsBySym.get(st.symbol) || [];
        for (const m of maps) {
          let g = groups.get(m.themeSlug);
          if (!g) {
            const meta = themeMetaMap.get(m.themeSlug);
            g = { name: meta?.name || m.themeName, category: meta?.category || m.category, rows: [] };
            groups.set(m.themeSlug, g);
          }
          g.rows.push({
            stock: st,
            isPrimary: m.isPrimary,
            source: m.source,
            evidenceSummary: m.evidenceSummary,
            evidenceUrl: m.evidenceUrl,
            filingCount: m.filingCount,
          });
        }
      } else if (level === 'industry') {
        if (!st.industry || st.industry === 'Unknown') continue;
        const sl = slugifyGroupName(st.industry);
        let g = groups.get(sl);
        if (!g) {
          g = { name: st.industry, category: st.sector || 'Unknown', rows: [] };
          groups.set(sl, g);
        }
        g.rows.push({ stock: st, isPrimary: true, source: st.source, evidenceSummary: st.evidenceSummary, evidenceUrl: st.evidenceUrl, filingCount: st.filingCount });
      } else {
        if (!st.sector || st.sector === 'Unknown') continue;
        const sl = slugifyGroupName(st.sector);
        let g = groups.get(sl);
        if (!g) {
          g = { name: st.sector, category: 'NSE Sector', rows: [] };
          groups.set(sl, g);
        }
        g.rows.push({ stock: st, isPrimary: true, source: st.source, evidenceSummary: st.evidenceSummary, evidenceUrl: st.evidenceUrl, filingCount: st.filingCount });
      }
    }

    const minLiquidForRanks = level === 'theme' ? 2 : 3;
    const rankDrafts: Array<TcsRankGroupRow & { prev1m: number | null; prev3m: number | null; prev6m: number | null }> = [];
    const stageRows: TcsStageGroupRow[] = [];
    const hlRows: TcsHighLowGroupRow[] = [];
    const members: Record<string, TcsStockRow[]> = {};

    for (const [slug, g] of groups.entries()) {
      // Deduplicate symbols inside group
      const seen = new Set<string>();
      const uniq = g.rows.filter(r => {
        if (seen.has(r.stock.symbol)) return false;
        seen.add(r.stock.symbol);
        return true;
      });
      if (uniq.length === 0) continue;

      members[slug] = uniq
        .map(r => ({
          ...r.stock,
          isPrimary: r.isPrimary,
          source: r.source,
          evidenceSummary: r.evidenceSummary,
          evidenceUrl: r.evidenceUrl,
          filingCount: r.filingCount,
        }))
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || (b.ret1m ?? -999) - (a.ret1m ?? -999));

      // Stage Analysis
      let s1 = 0, s2 = 0, s3 = 0, s4 = 0;
      let hiCnt = 0, loCnt = 0, nearHiCnt = 0, abv50 = 0, abv200 = 0;
      for (const r of uniq) {
        if (r.stock.stage === 'S1') s1++;
        else if (r.stock.stage === 'S2') s2++;
        else if (r.stock.stage === 'S3') s3++;
        else s4++;
        if (r.stock.is52wHigh) hiCnt++;
        if (r.stock.is52wLow) loCnt++;
        if (r.stock.within5PctHigh) nearHiCnt++;
        if (r.stock.above50Dma) abv50++;
        if (r.stock.above200Dma) abv200++;
      }
      const n = uniq.length;
      const s1Pct = round1((s1 / n) * 100);
      const s2Pct = round1((s2 / n) * 100);
      const s3Pct = round1((s3 / n) * 100);
      const s4Pct = round1((s4 / n) * 100);

      stageRows.push({
        slug,
        name: g.name,
        category: g.category,
        level,
        stockCount: n,
        s1Count: s1,
        s2Count: s2,
        s3Count: s3,
        s4Count: s4,
        s1Pct,
        s2Pct,
        s3Pct,
        s4Pct,
        s1PlusS2Pct: round1(s1Pct + s2Pct),
        health: classifyGroupStageHealth(s2Pct, s4Pct),
      });

      hlRows.push({
        slug,
        name: g.name,
        category: g.category,
        level,
        stockCount: n,
        new52wHighCount: hiCnt,
        new52wLowCount: loCnt,
        within5PctOfHighCount: nearHiCnt,
        netHighLowPct: round1(((hiCnt - loCnt) / n) * 100),
        pctAbove50Dma: round1((abv50 / n) * 100),
        pctAbove200Dma: round1((abv200 / n) * 100),
      });

      if (n < minLiquidForRanks) continue;
      const liquidPool = uniq.filter(r => (r.stock.adtv20dCr ?? 0) >= 0.25);
      const usePool = liquidPool.length >= minLiquidForRanks ? liquidPool : uniq;

      const pickVals = (fn: (s: TcsStockRow) => number | null) =>
        usePool.map(r => fn(r.stock)).filter((v): v is number => v !== null && Number.isFinite(v));
      const pickPrevVals = (lb: number) =>
        usePool
          .map(r => {
            const ser = corpus.bySymbol.get(r.stock.symbol);
            return ser ? retAtOffset(ser.close, idx20Ago, lb) : null;
          })
          .filter((v): v is number => v !== null && Number.isFinite(v));

      const topLeaders = [...usePool]
        .sort((a, b) => (b.stock.ret1m ?? -999) - (a.stock.ret1m ?? -999))
        .slice(0, 3)
        .map(r => ({ symbol: r.stock.symbol, ret1m: r.stock.ret1m, stage: r.stock.stage }));

      rankDrafts.push({
        slug,
        name: g.name,
        category: g.category,
        level,
        stockCount: n,
        primaryStockCount: uniq.filter(r => r.isPrimary).length,
        ret1d: eqMean(pickVals(s => s.ret1d)),
        ret1w: eqMean(pickVals(s => s.ret1w)),
        ret1m: eqMean(pickVals(s => s.ret1m)),
        ret3m: eqMean(pickVals(s => s.ret3m)),
        ret6m: eqMean(pickVals(s => s.ret6m)),
        ret12m: eqMean(pickVals(s => s.ret12m)),
        trimmedRet1m: trimmedMean(pickVals(s => s.ret1m)),
        rank1d: null,
        rank1w: null,
        rank1m: null,
        rank3m: null,
        rank6m: null,
        rank12m: null,
        rankDelta1m: null,
        rankDelta3m: null,
        rankDelta6m: null,
        topLeaders,
        prev1m: eqMean(pickPrevVals(21)),
        prev3m: eqMean(pickPrevVals(63)),
        prev6m: eqMean(pickPrevVals(126)),
      });
    }

    const r1d = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.ret1d })));
    const r1w = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.ret1w })));
    const r1m = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.ret1m })));
    const r3m = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.ret3m })));
    const r6m = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.ret6m })));
    const r12m = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.ret12m })));

    const pr1m = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.prev1m })));
    const pr3m = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.prev3m })));
    const pr6m = assignDescendingRanks(rankDrafts.map(d => ({ slug: d.slug, val: d.prev6m })));

    const ranks: TcsRankGroupRow[] = rankDrafts
      .map(({ prev1m: _p1, prev3m: _p3, prev6m: _p6, ...d }) => ({
        ...d,
        rank1d: r1d.get(d.slug) ?? null,
        rank1w: r1w.get(d.slug) ?? null,
        rank1m: r1m.get(d.slug) ?? null,
        rank3m: r3m.get(d.slug) ?? null,
        rank6m: r6m.get(d.slug) ?? null,
        rank12m: r12m.get(d.slug) ?? null,
        rankDelta1m: computeRankDelta(r1m.get(d.slug) ?? null, pr1m.get(d.slug) ?? null),
        rankDelta3m: computeRankDelta(r3m.get(d.slug) ?? null, pr3m.get(d.slug) ?? null),
        rankDelta6m: computeRankDelta(r6m.get(d.slug) ?? null, pr6m.get(d.slug) ?? null),
      }))
      .sort((a, b) => (a.rank1m ?? 9999) - (b.rank1m ?? 9999));

    stageRows.sort((a, b) => b.s2Pct - a.s2Pct || b.stockCount - a.stockCount);
    hlRows.sort((a, b) => b.netHighLowPct - a.netHighLowPct || b.new52wHighCount - a.new52wHighCount);

    return { bundle: { ranks, stages: stageRows, highsLows: hlRows }, members };
  };

  const th = buildLevel('theme');
  const ind = buildLevel('industry');
  const sec = buildLevel('sector');

  // Market-wide unique-stock High/Low & DMA summary (no multi-theme double counting)
  let mHi = 0, mLo = 0, mNearHi = 0, mAbv50 = 0, mAbv200 = 0;
  for (const st of stockBySym.values()) {
    if (st.is52wHigh) mHi++;
    if (st.is52wLow) mLo++;
    if (st.within5PctHigh) mNearHi++;
    if (st.above50Dma) mAbv50++;
    if (st.above200Dma) mAbv200++;
  }
  const hlDenom = Math.max(1, stockBySym.size);
  const marketHighLowOverview: TcsMarketHighLowOverview = {
    total: stockBySym.size,
    new52wHighCount: mHi,
    new52wLowCount: mLo,
    within5PctOfHighCount: mNearHi,
    netHighLow: mHi - mLo,
    netHighLowPct: round1(((mHi - mLo) / hlDenom) * 100),
    pctAbove50Dma: round1((mAbv50 / hlDenom) * 100),
    pctAbove200Dma: round1((mAbv200 / hlDenom) * 100),
  };

  const symbolMap: TcsAnalyticsSnapshot['symbolMap'] = {};
  for (const [sym, maps] of mappingsBySym.entries()) {
    const prim = maps.find(m => m.isPrimary) || maps[0];
    if (!prim) continue;
    symbolMap[sym] = {
      primary: prim.themeName,
      primarySlug: prim.themeSlug,
      sources: maps.map(m => m.source),
      themes: maps.map(m => ({ slug: m.themeSlug, name: m.themeName, isPrimary: m.isPrimary, rankOrder: m.rankOrder })),
    };
  }

  const snap: TcsAnalyticsSnapshot = {
    schema_version: TCS_ANALYTICS_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    asOfDate: corpus.asOfDate,
    universeCount: stockBySym.size,
    mappedCount: Object.keys(symbolMap).length,
    fallbackCount,
    marketStageOverview,
    marketHighLowOverview,
    levels: { theme: th.bundle, industry: ind.bundle, sector: sec.bundle },
    symbolMap,
    groupMembers: { theme: th.members, industry: ind.members, sector: sec.members },
  };

  const entry = { ts: Date.now(), data: snap };
  ramSnapshot = entry;
  writeLocalAtomic({ snap: entry });
  schedulePgCachePersist(PG_CACHE_ID, { snap: entry }, 500);
  console.log(
    `[TCS Analytics] Built in ${Date.now() - t0}ms | themes=${th.bundle.ranks.length} ind=${ind.bundle.ranks.length} sec=${sec.bundle.ranks.length} | stocks=${snap.universeCount} mapped=${snap.mappedCount} (fallback=${fallbackCount}) | S2=${marketStageOverview.s2Pct}% S4=${marketStageOverview.s4Pct}% | hist=${history120d.length}d`
  );
  return snap;
}

/**
 * Compact app-wide TCS dictionary for `/api/v1/tcs/map`:
 *  - `themesMeta`: 100-item map of name, category, 1M/3M ranks, 1M rank delta, health & S2 %
 *  - `stocks`: `{ [symbol]: { primary, themes, sources } }` (Primary slug strictly first)
 */
export function buildTcsMapPayload(snap: TcsAnalyticsSnapshot): {
  themesMeta: Record<string, TcsThemeMapMeta>;
  stocks: Record<string, TcsStockMapCompact>;
} {
  const rankBySlug = new Map((snap.levels?.theme?.ranks || []).map(r => [r.slug, r]));
  const stageBySlug = new Map((snap.levels?.theme?.stages || []).map(s => [s.slug, s]));
  const themesMeta: Record<string, TcsThemeMapMeta> = {};

  for (const [slug, r] of rankBySlug.entries()) {
    const st = stageBySlug.get(slug);
    themesMeta[slug] = {
      name: r.name,
      category: r.category,
      rank1m: r.rank1m ?? null,
      rank3m: r.rank3m ?? null,
      rankDelta1m: r.rankDelta1m ?? null,
      health: st?.health ?? null,
      s2Pct: st?.s2Pct ?? null,
    };
  }
  for (const [slug, st] of stageBySlug.entries()) {
    if (!themesMeta[slug]) {
      themesMeta[slug] = {
        name: st.name,
        category: st.category,
        rank1m: null,
        rank3m: null,
        rankDelta1m: null,
        health: st.health ?? null,
        s2Pct: st.s2Pct ?? null,
      };
    }
  }

  const stocks: Record<string, TcsStockMapCompact> = {};
  for (const [sym, entry] of Object.entries(snap.symbolMap || {})) {
    const ordered = [...(entry.themes || [])].sort(
      (a, b) => Number(b.isPrimary) - Number(a.isPrimary) || (a.rankOrder ?? 99) - (b.rankOrder ?? 99)
    );
    const themeSlugs = ordered.map(t => t.slug).filter(Boolean);
    const primary = entry.primarySlug || themeSlugs[0] || '';
    if (!primary) continue;
    const deduped = [primary, ...themeSlugs.filter(sl => sl !== primary)];
    const srcArr = Array.isArray(entry.sources) && entry.sources.length === ordered.length
      ? entry.sources
      : undefined;
    stocks[sym] = {
      primary,
      themes: deduped,
      sources: srcArr || [],
    };
  }
  return { themesMeta, stocks };
}

/**
 * Computes market-wide H/L & DMA overview from snapshot (or deduplicated member fallback
 * for pre-Sprint-2 cached snapshots that lack `marketHighLowOverview`).
 */
export function getMarketHighLowOverview(snap: TcsAnalyticsSnapshot): TcsMarketHighLowOverview {
  if (snap.marketHighLowOverview && snap.marketHighLowOverview.total > 0) {
    return snap.marketHighLowOverview;
  }
  const seen = new Map<string, TcsStockRow>();
  for (const list of Object.values(snap.groupMembers?.theme || {})) {
    for (const s of list) {
      if (!seen.has(s.symbol)) seen.set(s.symbol, s);
    }
  }
  let hi = 0, lo = 0, nearHi = 0, a50 = 0, a200 = 0;
  for (const s of seen.values()) {
    if (s.is52wHigh) hi++;
    if (s.is52wLow) lo++;
    if (s.within5PctHigh) nearHi++;
    if (s.above50Dma) a50++;
    if (s.above200Dma) a200++;
  }
  const denom = Math.max(1, seen.size);
  return {
    total: seen.size,
    new52wHighCount: hi,
    new52wLowCount: lo,
    within5PctOfHighCount: nearHi,
    netHighLow: hi - lo,
    netHighLowPct: round1(((hi - lo) / denom) * 100),
    pctAbove50Dma: round1((a50 / denom) * 100),
    pctAbove200Dma: round1((a200 / denom) * 100),
  };
}

/**
 * Patches RAM cache immediately after a manual override (`PUT /api/v1/tcs/stock/:symbol`)
 * and marks the snapshot stale so Theme Radar refreshes stay synchronized.
 */
export function patchTcsSnapshotOverride(
  symbol: string,
  mappings: StockThemeMappingRow[]
): void {
  if (!ramSnapshot?.data) return;
  const sym = symbol.toUpperCase();
  const prim = mappings.find(m => m.isPrimary) || mappings[0];
  if (prim) {
    ramSnapshot.data.symbolMap[sym] = {
      primary: prim.themeName,
      primarySlug: prim.themeSlug,
      sources: mappings.map(m => m.source),
      themes: mappings.map(m => ({
        slug: m.themeSlug,
        name: m.themeName,
        isPrimary: m.isPrimary,
        rankOrder: m.rankOrder,
      })),
    };
  }
  // Force SWR refresh on next Theme Radar read while keeping live instant map patched
  ramSnapshot.ts = 0;
}

export async function getOrBuildTcsAnalytics(
  universeProvider: () => Promise<any[]>,
  opts?: { force?: boolean; corpus?: ThemeCorpusMatrix }
): Promise<TcsAnalyticsSnapshot> {
  const force = Boolean(opts?.force);
  if (!force) {
    const swr = getStaleOrFreshTcsAnalytics();
    if (swr?.data) {
      if (swr.isStale) {
        void universeProvider()
          .then(u => buildTcsAnalyticsSnapshot(u))
          .catch(() => {});
      }
      return swr.data;
    }
    const pgOk = await hydrateTcsAnalyticsFromPg();
    if (pgOk && ramSnapshot) {
      return ramSnapshot.data;
    }
  }

  if (inFlightBuild && !force) return inFlightBuild;
  const run = (async () => {
    const universe = await universeProvider();
    return buildTcsAnalyticsSnapshot(universe, { corpus: opts?.corpus });
  })();
  inFlightBuild = run;
  try {
    return await run;
  } finally {
    if (inFlightBuild === run) inFlightBuild = null;
  }
}
