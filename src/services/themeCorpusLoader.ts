/**
 * Shared Bounded Multi-Month DailyBar Matrix Loader for Theme Radar (Phase P0.4)
 *
 * Replaces 4 separate DailyBar queries (themeRadarService, subThemeRrgService,
 * priceClusterService, themeConfluenceService) with a single bounded NSE query:
 *   - Lookback: 205 calendar days (~135-140 NSE trading days) so subThemeRrgService
 *     always has full SMA50 + 30D breadth-flip + 12-week JdK trail warmup without
 *     ever issuing a second query.
 *   - Never uses findMany({ distinct: ['tradeDate'] }).
 *   - Stores compact Float64Array series per symbol + precomputed VCP/ADTV/tightness
 *     stats + Tier-1 quarterly fundamentals (Postgres Fundamental + ChartPro cache)
 *     + v2 CTLS/GUID catalyst flags.
 *   - Single-flight promise deduplicated, 15-minute TTL, explicit invalidation hook.
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';
import {
  clamp,
  computeWinsorizedResidualCorrelation,
  medianNumber,
  round1,
  round2,
} from './themeScoringEngine.js';
import { getAllDbCorporateActionEventsMap } from './corporateActionsService.js';
import { adjustCandlesForSplits, type OhlcvBar } from '../utils/splitAdjuster.js';

export const CORPUS_CALENDAR_LOOKBACK_DAYS = 545; // ~375 trading days (12M returns + 200 DMA warmup + 120D Stage S2/S4 history)
export const CORPUS_TTL_MS = 15 * 60 * 1000;
const MAX_GLITCH_DAILY_RET = 0.35;

export interface SymbolCorpusSeries {
  symbol: string;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
  dailyRet: Float64Array;     // NaN if missing or glitch > 35%
  rawBarCount: number;
  lastIdx: number;
  // Precomputed scalars
  adtv20dCr: number | null;
  avgVol5d: number | null;
  avgVol50d: number | null;
  avgVol5dOver50d: number | null;
  rupeeVolRatio5v50: number | null;
  upDownVolRatio20d: number | null;
  atr10: number | null;
  atr14: number | null;
  atr50: number | null;
  atr10OverAtr50: number | null;
  pivot10dHigh: number | null;
  range10dPct: number | null;
  range20dPct: number | null;
  contractionRatio: number | null;
  tightnessScore: number | null;
  isTightBase: boolean;
  ret20d: number | null;
  ret60d: number | null;
  above20Now: boolean | null;
  above20_10dAgo: boolean | null;
  above50Now: boolean | null;
  above50_20dAgo: boolean | null;
}

export interface FundamentalTier1Snapshot {
  symbol: string;
  quarter: string | null;
  revenueYoyPct: number | null;
  patYoyPct: number | null;
  epsYoyPct: number | null;
  turnaroundPositive: boolean;
  promoterPledgePct: number | null;
  source: 'db' | 'chart_pro' | 'merged';
}

export interface ThemeCorpusMatrix {
  dates: string[];
  numDates: number;
  asOfDate: string;
  volAsOfDate: string;
  partialBarExcluded: boolean;
  bySymbol: Map<string, SymbolCorpusSeries>;
  marketDailyRetEw: Float64Array;
  marketRet20dMedian: number;     // Primary benchmark (user-selected default)
  nifty500Ret20d: number | null;  // Reference metadata from MONIFTY500 if available
  fundamentalsBySymbol: Map<string, FundamentalTier1Snapshot>;
  v2CatalystSymbols: Set<string>;
  loadedAt: number;
  rowsScanned: number;
  symbolsLoaded: number;
  loadDurationMs: number;
}

/**
 * Returns true when current IST wall-clock time is inside the active NSE regular
 * session window (Mon-Fri 09:15..15:35 IST) and matches `latestTradeDate`,
 * indicating the newest bar's volume is incomplete and must be excluded from volume ratios.
 */
export function isIntradayPartialSession(latestTradeDate: string, now: Date = new Date()): boolean {
  if (!latestTradeDate) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (t: string) => parts.find(p => p.type === t)?.value || '';
  const wd = get('weekday');
  if (wd === 'Sat' || wd === 'Sun') return false;

  const istDate = `${get('year')}-${get('month')}-${get('day')}`;
  if (istDate !== String(latestTradeDate).slice(0, 10)) return false;

  const hour = Number(get('hour'));
  const minute = Number(get('minute'));
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false;
  const hhmm = hour * 60 + minute;
  return hhmm >= 9 * 60 + 15 && hhmm <= 15 * 60 + 35;
}

let cachedCorpus: ThemeCorpusMatrix | null = null;
let inFlightCorpus: Promise<ThemeCorpusMatrix> | null = null;

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/-EQ$/i, '');
}

function finiteOrNull(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function smaAt(arr: Float64Array, idx: number, period: number): number | null {
  if (idx < period - 1) return null;
  let sum = 0;
  let cnt = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    const v = arr[i];
    if (v > 0 && Number.isFinite(v)) {
      sum += v;
      cnt++;
    }
  }
  return cnt >= Math.floor(period * 0.8) ? sum / cnt : null;
}

function avgWindow(arr: Float64Array, endIdx: number, count: number): number | null {
  if (endIdx < 0) return null;
  const start = Math.max(0, endIdx - count + 1);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i <= endIdx; i++) {
    const v = arr[i];
    if (Number.isFinite(v) && v >= 0) {
      sum += v;
      cnt++;
    }
  }
  return cnt > 0 ? sum / cnt : null;
}

function avgTrueRangeAt(
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  endIdx: number,
  period: number
): number | null {
  if (endIdx < 1) return null;
  const start = Math.max(1, endIdx - period + 1);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i <= endIdx; i++) {
    const h = high[i];
    const l = low[i];
    const pc = close[i - 1];
    if (!(h > 0 && l > 0 && pc > 0)) continue;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    if (Number.isFinite(tr) && tr >= 0) {
      sum += tr;
      cnt++;
    }
  }
  return cnt >= Math.max(3, Math.floor(period * 0.6)) ? sum / cnt : null;
}

function loadV2CatalystSymbols(): Set<string> {
  const out = new Set<string>();
  for (const file of ['growth_catalysts_cache.json', 'guidance_tracker_cache.json']) {
    try {
      const fp = path.join(process.cwd(), 'data', file);
      if (!fs.existsSync(fp)) continue;
      const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!raw || typeof raw !== 'object') continue;
      for (const [k, entry] of Object.entries<any>(raw)) {
        const ver = Number(entry?.data?.schema_version ?? entry?.schema_version ?? 0);
        if (ver >= 2) out.add(normSym(k));
      }
    } catch {
      // non-fatal optional enrichment
    }
  }
  return out;
}

function mergeChartProDossierFundamentals(map: Map<string, FundamentalTier1Snapshot>): void {
  try {
    const fp = path.join(process.cwd(), 'data', 'chart_pro_dossier_cache.json');
    if (!fs.existsSync(fp)) return;
    const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    for (const [k, entry] of Object.entries<any>(raw)) {
      const d = entry?.data;
      if (!d || typeof d !== 'object') continue;
      const sym = normSym(d.symbol || k);
      if (!sym) continue;
      const pledge = finiteOrNull(d.promoterPledgePct);
      const quarters = Array.isArray(d.quarters) ? d.quarters : Array.isArray(d.quarters8) ? d.quarters8 : [];
      const latestQ = quarters[0] || null;
      const prevYearQ = quarters.length >= 5 ? quarters[4] : null;
      const qRevYoy = finiteOrNull(latestQ?.salesYoy ?? latestQ?.revenueYoyPct);
      const qEpsYoy = finiteOrNull(latestQ?.epsYoy ?? latestQ?.epsYoyPct);
      const qPatYoy = finiteOrNull(latestQ?.patYoy ?? latestQ?.netProfitYoyPct);
      const currPat = finiteOrNull(latestQ?.pat ?? latestQ?.netProfit ?? latestQ?.eps);
      const prevPat = finiteOrNull(prevYearQ?.pat ?? prevYearQ?.netProfit ?? prevYearQ?.eps);
      const turnaround = currPat !== null && prevPat !== null && prevPat < 0 && currPat > 0;

      const existing = map.get(sym);
      if (!existing) {
        if (pledge !== null || qRevYoy !== null || qEpsYoy !== null || qPatYoy !== null || turnaround) {
          map.set(sym, {
            symbol: sym,
            quarter: typeof latestQ?.quarter === 'string' ? latestQ.quarter : typeof latestQ?.label === 'string' ? latestQ.label : null,
            revenueYoyPct: qRevYoy,
            patYoyPct: qPatYoy,
            epsYoyPct: qEpsYoy,
            turnaroundPositive: turnaround,
            promoterPledgePct: pledge,
            source: 'chart_pro',
          });
        }
      } else {
        map.set(sym, {
          ...existing,
          revenueYoyPct: existing.revenueYoyPct ?? qRevYoy,
          patYoyPct: existing.patYoyPct ?? qPatYoy,
          epsYoyPct: existing.epsYoyPct ?? qEpsYoy,
          turnaroundPositive: existing.turnaroundPositive || turnaround,
          promoterPledgePct: pledge ?? existing.promoterPledgePct,
          source: pledge !== null || existing.revenueYoyPct === null ? 'merged' : existing.source,
        });
      }
    }
  } catch {
    // non-fatal optional enrichment
  }
}

async function loadFundamentalsMap(): Promise<Map<string, FundamentalTier1Snapshot>> {
  const map = new Map<string, FundamentalTier1Snapshot>();
  try {
    // Bounded small table (~758 rows)
    const rows = await prisma.fundamental.findMany({
      where: { exchange: 'NSE' },
      select: {
        symbol: true,
        quarter: true,
        revenueYoyPct: true,
        netProfitYoyPct: true,
        epsYoyPct: true,
        netProfit: true,
      },
      orderBy: [{ symbol: 'asc' }, { quarter: 'desc' }],
    });
    const bySym = new Map<string, typeof rows>();
    for (const r of rows) {
      const sym = normSym(r.symbol);
      if (!sym) continue;
      let list = bySym.get(sym);
      if (!list) { list = []; bySym.set(sym, list); }
      list.push(r);
    }
    const quarterOrderVal = (q: string): number => {
      const m = String(q || '').match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})/i);
      if (!m) return 0;
      const mmap: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
      return Number(m[2]) * 100 + (mmap[m[1].toLowerCase()] || 0);
    };
    for (const [sym, list] of bySym.entries()) {
      list.sort((a, b) => quarterOrderVal(b.quarter) - quarterOrderVal(a.quarter));
      const latest = list[0];
      const prior4 = list.length >= 5 ? list[4] : null;
      const turnaround =
        latest?.netProfit !== null &&
        prior4?.netProfit !== null &&
        Number(prior4?.netProfit) < 0 &&
        Number(latest?.netProfit) > 0;
      map.set(sym, {
        symbol: sym,
        quarter: latest?.quarter || null,
        revenueYoyPct: finiteOrNull(latest?.revenueYoyPct),
        patYoyPct: finiteOrNull(latest?.netProfitYoyPct),
        epsYoyPct: finiteOrNull(latest?.epsYoyPct),
        turnaroundPositive: Boolean(turnaround),
        promoterPledgePct: null,
        source: 'db',
      });
    }
  } catch (err: any) {
    console.info('[ThemeCorpusLoader] Fundamental load notice:', err?.message || err);
  }
  mergeChartProDossierFundamentals(map);
  return map;
}

export function invalidateThemeCorpusCache(): void {
  cachedCorpus = null;
}

export function getCachedThemeCorpus(): ThemeCorpusMatrix | null {
  if (cachedCorpus && Date.now() - cachedCorpus.loadedAt < CORPUS_TTL_MS) {
    return cachedCorpus;
  }
  return null;
}

export async function loadThemeCorpusMatrix(
  options?: { force?: boolean; calendarLookbackDays?: number }
): Promise<ThemeCorpusMatrix> {
  const force = Boolean(options?.force);
  if (!force && cachedCorpus && Date.now() - cachedCorpus.loadedAt < CORPUS_TTL_MS) {
    return cachedCorpus;
  }
  if (!force && inFlightCorpus) {
    return inFlightCorpus;
  }

  const run = (async (): Promise<ThemeCorpusMatrix> => {
    const t0 = Date.now();
    const lookback = Math.max(CORPUS_CALENDAR_LOOKBACK_DAYS, options?.calendarLookbackDays || 0);
    const cutoffIso = new Date(Date.now() - lookback * 86400_000).toISOString().slice(0, 10);

    // Single bounded raw SQL NSE query (~5-8x faster than Prisma object materialization)
    const [barRows, fundamentalsBySymbol, corpActionsBySym] = await Promise.all([
      prisma.$queryRaw<Array<{
        symbol: string;
        tradeDate: string;
        open: number | null;
        high: number | null;
        low: number | null;
        close: number;
        volume: number | null;
      }>>`
        SELECT symbol, "tradeDate", open, high, low, close, volume
        FROM "DailyBar"
        WHERE exchange = 'NSE'
          AND "tradeDate" >= ${cutoffIso}
          AND close > 0
        ORDER BY symbol ASC, "tradeDate" ASC
      `,
      loadFundamentalsMap(),
      getAllDbCorporateActionEventsMap().catch(() => new Map()),
    ]);

    const dateSet = new Set<string>();
    const rawBySym = new Map<string, Map<string, { o: number; h: number; l: number; c: number; v: number }>>();
    for (const row of barRows) {
      const c = Number(row.close);
      if (!Number.isFinite(c) || c <= 0) continue;
      const sym = normSym(row.symbol);
      if (!sym) continue;
      const dt = String(row.tradeDate).slice(0, 10);
      const o = Number(row.open) > 0 ? Number(row.open) : c;
      const h = Number(row.high) > 0 ? Number(row.high) : c;
      const l = Number(row.low) > 0 ? Number(row.low) : c;
      const v = Number(row.volume) >= 0 ? Number(row.volume) : 0;
      dateSet.add(dt);
      let dm = rawBySym.get(sym);
      if (!dm) { dm = new Map(); rawBySym.set(sym, dm); }
      dm.set(dt, { o, h, l, c, v });
    }

    const dates = Array.from(dateSet).sort();
    const numDates = dates.length;
    const nowIdx = numDates - 1;
    const asOfDate = dates[nowIdx] || '';
    const partialBarExcluded = numDates >= 2 && isIntradayPartialSession(asOfDate);
    const volEndIdx = partialBarExcluded ? nowIdx - 1 : nowIdx;
    const volAsOfDate = dates[volEndIdx] || asOfDate;

    const bySymbol = new Map<string, SymbolCorpusSeries>();
    const dayReturnsBuckets: number[][] = Array.from({ length: numDates }, () => []);
    const ret20dAll: number[] = [];

    for (const [sym, dm] of rawBySym.entries()) {
      if (dm.size < 10) continue;

      // Read-time adjustment for confirmed splits/bonuses (OHLC ÷ f, Vol × f) & demergers (OHLC ÷ f, Vol unchanged)
      const symActionEvents = corpActionsBySym.get(sym);
      if (symActionEvents && symActionEvents.length > 0) {
        const sortedDts = Array.from(dm.keys()).sort();
        const rawBars: OhlcvBar[] = sortedDts.map(dt => {
          const b = dm.get(dt)!;
          return { time: dt, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v };
        });
        const adjRes = adjustCandlesForSplits(rawBars, symActionEvents, {
          interval: '1d',
          allowInferred: false,
        });
        if (adjRes.adjustments.length > 0) {
          for (const ab of adjRes.candles) {
            dm.set(String(ab.time), { o: ab.open, h: ab.high, l: ab.low, c: ab.close, v: ab.volume });
          }
        }
      }

      const open = new Float64Array(numDates);
      const high = new Float64Array(numDates);
      const low = new Float64Array(numDates);
      const close = new Float64Array(numDates);
      const volume = new Float64Array(numDates);
      const dailyRet = new Float64Array(numDates).fill(Number.NaN);

      let lastC = 0;
      for (let d = 0; d < numDates; d++) {
        const bar = dm.get(dates[d]);
        if (bar) {
          open[d] = bar.o;
          high[d] = bar.h;
          low[d] = bar.l;
          close[d] = bar.c;
          volume[d] = bar.v;
          lastC = bar.c;
        } else if (lastC > 0) {
          // Forward-fill close for index alignment; keep volume = 0 so dry-up/ADTV stays honest
          open[d] = lastC;
          high[d] = lastC;
          low[d] = lastC;
          close[d] = lastC;
          volume[d] = 0;
        }
      }

      if (close[nowIdx] <= 0) continue;

      for (let d = 1; d < numDates; d++) {
        const c0 = close[d - 1];
        const c1 = close[d];
        if (c0 > 0 && c1 > 0 && dm.has(dates[d])) {
          const r = (c1 - c0) / c0;
          if (Number.isFinite(r) && Math.abs(r) <= MAX_GLITCH_DAILY_RET) {
            dailyRet[d] = r;
            // Collect liquid names for market-EW demeaning
            if (close[d] * volume[d] >= 1e7) {
              dayReturnsBuckets[d].push(r);
            }
          }
        }
      }

      // ADTV_20d (INR Cr), rupee volume ratio (5D vs 50D), & 20D Up/Down vol ratio
      // Strictly use completed EOD bars (<= volEndIdx) during intraday sessions!
      let rv5Sum = 0, rv5Cnt = 0;
      let rv20Sum = 0, rv20Cnt = 0;
      let rv50Sum = 0, rv50Cnt = 0;
      let upVol20 = 0, downVol20 = 0;
      for (let d = Math.max(0, volEndIdx - 49); d <= volEndIdx; d++) {
        if (!dm.has(dates[d]) || close[d] <= 0) continue;
        const rvCr = (close[d] * volume[d]) / 1e7;
        rv50Sum += rvCr;
        rv50Cnt++;
        if (d >= volEndIdx - 19) {
          rv20Sum += rvCr;
          rv20Cnt++;
          if (d >= 1 && close[d - 1] > 0) {
            if (close[d] >= close[d - 1]) upVol20 += volume[d];
            else downVol20 += volume[d];
          }
        }
        if (d >= volEndIdx - 4) { rv5Sum += rvCr; rv5Cnt++; }
      }
      const adtv20dCr = rv20Cnt > 0 ? round2(rv20Sum / rv20Cnt) : null;
      const rv5Avg = rv5Cnt > 0 ? rv5Sum / rv5Cnt : null;
      const rv50Avg = rv50Cnt > 0 ? rv50Sum / rv50Cnt : null;
      const rupeeVolRatio5v50 = rv5Avg !== null && rv50Avg !== null && rv50Avg > 0
        ? round2(rv5Avg / rv50Avg)
        : null;
      const upDownVolRatio20d = downVol20 > 0
        ? round2(upVol20 / downVol20)
        : upVol20 > 0 ? 3.0 : null;

      const avgVol5d = avgWindow(volume, volEndIdx, 5);
      const avgVol50d = avgWindow(volume, volEndIdx, 50);
      const avgVol5dOver50d = avgVol5d !== null && avgVol50d !== null && avgVol50d > 0
        ? round2(avgVol5d / avgVol50d)
        : null;

      const atr10 = avgTrueRangeAt(high, low, close, nowIdx, 10);
      const atr14 = avgTrueRangeAt(high, low, close, nowIdx, 14);
      const atr50 = avgTrueRangeAt(high, low, close, nowIdx, 50);
      const atr10OverAtr50 = atr10 !== null && atr50 !== null && atr50 > 0
        ? round2(atr10 / atr50)
        : null;

      const lastCVal = close[nowIdx];
      let hi10 = 0, lo10 = Infinity, hi20 = 0, lo20 = Infinity;
      for (let d = Math.max(0, nowIdx - 19); d <= nowIdx; d++) {
        if (high[d] > hi20) hi20 = high[d];
        if (low[d] > 0 && low[d] < lo20) lo20 = low[d];
        if (d >= nowIdx - 9) {
          if (high[d] > hi10) hi10 = high[d];
          if (low[d] > 0 && low[d] < lo10) lo10 = low[d];
        }
      }
      const range10dPct = lo10 < Infinity && lastCVal > 0 ? round1(((hi10 - lo10) / lastCVal) * 100) : null;
      const range20dPct = lo20 < Infinity && lastCVal > 0 ? round1(((hi20 - lo20) / lastCVal) * 100) : null;
      const contractionRatio =
        range10dPct !== null && range20dPct !== null && range20dPct > 0
          ? round2(range10dPct / range20dPct)
          : null;

      let tightnessScore: number | null = null;
      let isTightBase = false;
      if (range10dPct !== null && contractionRatio !== null && hi20 > 0) {
        const rangePts = clamp((1 - Math.min(range10dPct, 24) / 24) * 60, 0, 60);
        const contrPts = clamp(((1.15 - Math.min(contractionRatio, 1.15)) / 0.65) * 25, 0, 25);
        const nearHiPct = ((hi20 - lastCVal) / hi20) * 100;
        const nearHiPts = clamp((1 - Math.min(nearHiPct, 18) / 18) * 15, 0, 15);
        tightnessScore = Math.round(clamp(rangePts + contrPts + nearHiPts, 0, 100));
        isTightBase = range10dPct <= 9.5 && contractionRatio <= 0.85;
      }

      const ret20d = nowIdx >= 20 && close[nowIdx - 20] > 0
        ? round1(((close[nowIdx] - close[nowIdx - 20]) / close[nowIdx - 20]) * 100)
        : null;
      const ret60d = nowIdx >= 60 && close[nowIdx - 60] > 0
        ? round1(((close[nowIdx] - close[nowIdx - 60]) / close[nowIdx - 60]) * 100)
        : null;
      if (ret20d !== null && dm.size >= 25 && (adtv20dCr ?? 0) >= 1) {
        ret20dAll.push(ret20d);
      }

      const s20Now = smaAt(close, nowIdx, 20);
      const s20Prev10 = nowIdx >= 10 ? smaAt(close, nowIdx - 10, 20) : null;
      const s50Now = smaAt(close, nowIdx, 50);
      const s50Prev20 = nowIdx >= 20 ? smaAt(close, nowIdx - 20, 50) : null;

      bySymbol.set(sym, {
        symbol: sym,
        open,
        high,
        low,
        close,
        volume,
        dailyRet,
        rawBarCount: dm.size,
        lastIdx: nowIdx,
        adtv20dCr,
        avgVol5d,
        avgVol50d,
        avgVol5dOver50d,
        rupeeVolRatio5v50,
        upDownVolRatio20d,
        atr10,
        atr14: atr14 !== null ? round2(atr14) : null,
        atr50,
        atr10OverAtr50,
        pivot10dHigh: hi10 > 0 ? round2(hi10) : null,
        range10dPct,
        range20dPct,
        contractionRatio,
        tightnessScore,
        isTightBase,
        ret20d,
        ret60d,
        above20Now: s20Now !== null ? close[nowIdx] > s20Now : null,
        above20_10dAgo: s20Prev10 !== null ? close[nowIdx - 10] > s20Prev10 : null,
        above50Now: s50Now !== null ? close[nowIdx] > s50Now : null,
        above50_20dAgo: s50Prev20 !== null ? close[nowIdx - 20] > s50Prev20 : null,
      });
    }

    const marketDailyRetEw = new Float64Array(numDates).fill(0);
    for (let d = 1; d < numDates; d++) {
      const med = medianNumber(dayReturnsBuckets[d]);
      marketDailyRetEw[d] = med !== null ? med : 0;
    }

    const marketRet20dMedian = round1(medianNumber(ret20dAll)) ?? 0;
    const niftySeries = bySymbol.get('MONIFTY500');
    const nifty500Ret20d = niftySeries?.ret20d ?? null;

    const matrix: ThemeCorpusMatrix = {
      dates,
      numDates,
      asOfDate,
      volAsOfDate,
      partialBarExcluded,
      bySymbol,
      marketDailyRetEw,
      marketRet20dMedian,
      nifty500Ret20d,
      fundamentalsBySymbol,
      v2CatalystSymbols: loadV2CatalystSymbols(),
      loadedAt: Date.now(),
      rowsScanned: barRows.length,
      symbolsLoaded: bySymbol.size,
      loadDurationMs: Date.now() - t0,
    };

    cachedCorpus = matrix;
    console.log(
      `[ThemeCorpusLoader] RawSQL loaded ${matrix.symbolsLoaded} NSE symbols × ${matrix.numDates} days (${matrix.rowsScanned} rows) in ${matrix.loadDurationMs}ms | partialVolExcl=${partialBarExcluded} (volAsOf=${volAsOfDate}) | mktEqWt20d=${matrix.marketRet20dMedian}% | monifty500=${matrix.nifty500Ret20d ?? 'n/a'}%`
    );
    return matrix;
  })();

  inFlightCorpus = run;
  try {
    return await run;
  } finally {
    if (inFlightCorpus === run) inFlightCorpus = null;
  }
}

/**
 * Computes max 60D winsorized (+/-8%) market-demeaned residual correlation of `targetSym`
 * against up to 2 leader symbols.
 */
export function computeLeaderResidualCorr60d(
  corpus: ThemeCorpusMatrix,
  targetSym: string,
  leaderSyms: string[]
): number | null {
  const tSeries = corpus.bySymbol.get(normSym(targetSym));
  if (!tSeries || corpus.numDates < 30) return null;

  const end = corpus.numDates;
  const start = Math.max(1, end - 60);
  const tSlice = Array.from(tSeries.dailyRet.subarray(start, end));
  const mSlice = Array.from(corpus.marketDailyRetEw.subarray(start, end));

  let best: number | null = null;
  for (const ls of leaderSyms.slice(0, 2)) {
    const lSym = normSym(ls);
    if (!lSym || lSym === normSym(targetSym)) continue;
    const lSeries = corpus.bySymbol.get(lSym);
    if (!lSeries) continue;
    const lSlice = Array.from(lSeries.dailyRet.subarray(start, end));
    const c = computeWinsorizedResidualCorrelation(tSlice, lSlice, mSlice);
    if (c !== null && (best === null || c > best)) best = c;
  }
  return best !== null ? Math.round(best * 100) / 100 : null;
}

/**
 * Extracts compact 10D/20D tightness stats from the already-loaded shared matrix.
 */
export function getTightnessMapFromCorpus(
  corpus: ThemeCorpusMatrix,
  symbols: string[]
): Map<string, {
  tightnessScore: number;
  range10Pct: number;
  range20Pct: number;
  contractionRatio: number;
  isTightBase: boolean;
}> {
  const map = new Map<string, {
    tightnessScore: number;
    range10Pct: number;
    range20Pct: number;
    contractionRatio: number;
    isTightBase: boolean;
  }>();
  for (const rawSym of symbols) {
    const sym = normSym(rawSym);
    const s = corpus.bySymbol.get(sym);
    if (
      s &&
      s.tightnessScore !== null &&
      s.range10dPct !== null &&
      s.range20dPct !== null &&
      s.contractionRatio !== null
    ) {
      map.set(sym, {
        tightnessScore: s.tightnessScore,
        range10Pct: s.range10dPct,
        range20Pct: s.range20dPct,
        contractionRatio: s.contractionRatio,
        isTightBase: s.isTightBase,
      });
    }
  }
  return map;
}
