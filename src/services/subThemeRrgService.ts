/**
 * Sub-Theme RRG & Breadth-Flip Tracker Service
 *
 * Computes granular industry-level rotation using DailyBar history:
 *   1. Equal-weight industry index (up to 10 liquid stocks per industry with >= minGroupSize).
 *   2. Exact EMA-smoothed JdK RS-Ratio (centered at 100) & RS-Momentum (centered at 0)
 *      matching src/utils/rrgEngine.ts against either Market Equal-Weight or Parent Sector.
 *   3. Exact historical 20D/50D Breadth-Flip deltas (today vs N trading days ago) compared
 *      against the parent sector to catch niche breakouts before the broad sector moves.
 */

import { isThemeRadarNonEquity } from './themeRadarService.js';
import { loadThemeCorpusMatrix } from './themeCorpusLoader.js';
import { computeCappedSqrtAdtvWeights } from './themeScoringEngine.js';

export type SubThemeBenchMode = 'market' | 'parent_sector';
export type SubThemeQuad = 'Leading' | 'Improving' | 'Weakening' | 'Lagging';
export type BreadthFlipStatus = 'Early Flip' | 'Broad Surge' | 'Breakdown' | 'Steady';

export interface SubThemeTailPoint {
  week: string;
  date: string;
  rsRatio: number;
  rsMomentum: number;
  quadrant: SubThemeQuad;
}

export interface SubThemeRrgItem {
  id: string;
  name: string;
  parentSector: string;
  basketSize: number;
  totalUniverseCount: number;
  quadrant: SubThemeQuad;
  prevQuadrant: SubThemeQuad | null;
  isFreshCrossing: boolean;
  isClockwise: boolean;
  rsRatio: number;
  rsMomentum: number;
  velocity: number;
  heading: number;
  ret1m: number | null;
  parentRet1m: number | null;
  alphaVsParent1m: number | null;
  breadth50Now: number;
  breadth50Prev: number;
  breadth50Delta: number;
  breadth20Now: number;
  breadth20Prev: number;
  breadth20Delta: number;
  parentBreadth50Now: number;
  parentBreadth50Delta: number;
  flipSpreadVsParent: number;
  flipStatus: BreadthFlipStatus;
  flipScore: number;
  lowLiquidity?: boolean;
  capRelaxed?: boolean;
  adtvFloorCr?: number;
  deltaBreadth20_10d?: number;
  tail: SubThemeTailPoint[];
  leaders: Array<{
    symbol: string;
    ret1m: number | null;
    above50Now: boolean;
    above50Prev: boolean | null;
    flippedAbove50: boolean;
  }>;
}

export interface SubThemeRrgResult {
  benchmark: SubThemeBenchMode;
  minGroupSize: number;
  tailWeeks: number;
  lookbackDays: number;
  kpis: {
    industriesTracked: number;
    symbolsAnalyzed: number;
    tradingDatesLoaded: number;
    earlyFlips: number;
    broadSurges: number;
    leadingCount: number;
    improvingCount: number;
    freshCrossings: number;
  };
  asOfDate: string;
  compareDate: string;
  items: SubThemeRrgItem[];
  computedAt: string;
  cacheHit: boolean;
}

const CACHE_TTL_MS = 20 * 60 * 1000; // 20 min
const MAX_BASKET_PER_INDUSTRY = 10;
const MAX_GLITCH_DAILY_RET = 0.35; // filter split/bonus glitches

const resultCache = new Map<string, { ts: number; data: SubThemeRrgResult }>();
const inFlight = new Map<string, Promise<SubThemeRrgResult>>();

export function invalidateSubThemeRrgCache(): void {
  resultCache.clear();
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

function slugId(name: string): string {
  return String(name || 'other')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'other';
}

function round1(n: number | null): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function classifyQuad(rs: number, mom: number): SubThemeQuad {
  if (rs >= 100 && mom >= 0) return 'Leading';
  if (rs >= 100 && mom < 0) return 'Weakening';
  if (rs < 100 && mom < 0) return 'Lagging';
  return 'Improving';
}

function isoWeekKey(dateStr: string): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  const target = new Date(dt.valueOf());
  const dayNr = (dt.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = target.valueOf();
  target.setUTCMonth(0, 1);
  if (target.getUTCDay() !== 4) {
    target.setUTCMonth(0, 1 + ((4 - target.getUTCDay()) + 7) % 7);
  }
  const weekNum = 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
  return `${target.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

function buildWeeklyIndex(dates: string[], indexCloses: number[]): Array<{ week: string; date: string; close: number }> {
  const map = new Map<string, { week: string; date: string; close: number }>();
  for (let i = 0; i < dates.length; i++) {
    const c = indexCloses[i];
    if (!Number.isFinite(c) || c <= 0) continue;
    const wk = isoWeekKey(dates[i]);
    map.set(wk, { week: wk, date: dates[i], close: c });
  }
  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function computeJdkTail(
  indWeekly: Array<{ week: string; date: string; close: number }>,
  benchWeekly: Array<{ week: string; date: string; close: number }>,
  tailWeeks: number
): SubThemeTailPoint[] {
  const benchMap = new Map<string, number>();
  for (const b of benchWeekly) benchMap.set(b.week, b.close);

  const aligned: Array<{ week: string; date: string; rs: number }> = [];
  for (const p of indWeekly) {
    const bc = benchMap.get(p.week);
    if (!bc || bc <= 0) continue;
    aligned.push({ week: p.week, date: p.date, rs: (p.close / bc) * 100 });
  }

  const N = Math.min(10, Math.max(4, Math.floor(aligned.length / 2) - 1));
  if (aligned.length < N + 3) return [];

  const alphaRatio = 0.35;
  const alphaMom = 0.4;
  let emaRs = 100;
  let emaMom = 0;
  let initRs = false;
  let initMom = false;
  const smoothRs: number[] = new Array(aligned.length).fill(100);
  const smoothMom: number[] = new Array(aligned.length).fill(0);

  for (let t = N; t < aligned.length; t++) {
    let sum = 0;
    for (let k = t - N; k <= t; k++) sum += aligned[k].rs;
    const mean = sum / (N + 1);
    let varSum = 0;
    for (let k = t - N; k <= t; k++) {
      const d = aligned[k].rs - mean;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / (N + 1)) || 1.0;
    const rawRatio = 100 + ((aligned[t].rs - mean) / sd) * 1.5;

    if (!initRs) { emaRs = rawRatio; initRs = true; }
    else emaRs = emaRs * (1 - alphaRatio) + rawRatio * alphaRatio;
    smoothRs[t] = emaRs;

    if (t > N) {
      const rawMom = (smoothRs[t] - smoothRs[t - 1]) * 2.2;
      if (!initMom) { emaMom = rawMom; initMom = true; }
      else emaMom = emaMom * (1 - alphaMom) + rawMom * alphaMom;
      smoothMom[t] = emaMom;
    }
  }

  const startIdx = Math.max(N + 1, aligned.length - tailWeeks);
  const out: SubThemeTailPoint[] = [];
  for (let t = startIdx; t < aligned.length; t++) {
    const rsRatio = round2(smoothRs[t]);
    const rsMomentum = round2(smoothMom[t]);
    out.push({
      week: aligned[t].week,
      date: aligned[t].date,
      rsRatio,
      rsMomentum,
      quadrant: classifyQuad(rsRatio, rsMomentum),
    });
  }
  return out;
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

function computeWeightedIndex(
  symbols: string[],
  weights: number[],
  closeArrays: Map<string, Float64Array>,
  numDates: number
): number[] {
  const idx = new Array<number>(numDates).fill(100);
  for (let d = 1; d < numDates; d++) {
    let wSumRet = 0;
    let wActive = 0;
    for (let i = 0; i < symbols.length; i++) {
      const w = weights[i];
      if (!(w > 0)) continue;
      const arr = closeArrays.get(symbols[i]);
      if (!arr) continue;
      const c0 = arr[d - 1];
      const c1 = arr[d];
      if (c0 > 0 && c1 > 0) {
        const r = (c1 - c0) / c0;
        if (Math.abs(r) <= MAX_GLITCH_DAILY_RET) {
          wSumRet += w * r;
          wActive += w;
        }
      }
    }
    const avg = wActive > 0 ? wSumRet / wActive : 0;
    idx[d] = idx[d - 1] * (1 + avg);
  }
  return idx;
}

function computeEwIndex(
  symbols: string[],
  closeArrays: Map<string, Float64Array>,
  numDates: number
): number[] {
  if (!symbols.length) return new Array<number>(numDates).fill(100);
  const w = 1 / symbols.length;
  return computeWeightedIndex(symbols, symbols.map(() => w), closeArrays, numDates);
}

export async function getSubThemeRrgAndFlips(
  universe: any[],
  options?: {
    benchmark?: SubThemeBenchMode;
    minGroupSize?: number;
    tailWeeks?: number;
    lookbackDays?: number;
    force?: boolean;
  }
): Promise<SubThemeRrgResult> {
  const benchmark: SubThemeBenchMode = options?.benchmark === 'parent_sector' ? 'parent_sector' : 'market';
  const minGroupSize = Math.max(3, Math.min(12, Number(options?.minGroupSize || 3) || 3));
  const tailWeeks = Math.max(4, Math.min(12, Number(options?.tailWeeks || 8) || 8));
  const lookbackDays = Math.max(10, Math.min(30, Number(options?.lookbackDays || 20) || 20));
  const cacheKey = `${benchmark}_${minGroupSize}_${tailWeeks}_${lookbackDays}`;

  if (!options?.force) {
    const cached = resultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return { ...cached.data, cacheHit: true };
    }
  }
  if (inFlight.has(cacheKey) && !options?.force) {
    return inFlight.get(cacheKey)!;
  }

  const task = (async (): Promise<SubThemeRrgResult> => {
    // 1. Group universe by granular industry and pick up to MAX_BASKET_PER_INDUSTRY liquid leaders per industry
    interface IndBucket {
      name: string;
      totalCount: number;
      parentSector: string;
      members: Array<{ symbol: string; mcap: number; ret1m: number | null; sector: string }>;
    }
    const rawBuckets = new Map<string, Array<{ symbol: string; mcap: number; ret1m: number | null; sector: string }>>();
    const seen = new Set<string>();

    for (const r of universe || []) {
      const sym = normSym(r?.ticker || r?.symbol);
      if (!sym || seen.has(sym)) continue;
      if (isThemeRadarNonEquity(r, sym)) continue;
      const ind = String(r?.industry || '').trim();
      if (!ind || ind === 'Other' || ind === 'Miscellaneous') continue;
      seen.add(sym);
      const sec = String(r?.sector || 'General').trim() || 'General';
      const mcap = Number(r?.mkt_cap_cr ?? r?.market_cap_cr ?? 0) || 0;
      const ret1m = r?.['Perf.1M'] != null && Number.isFinite(Number(r['Perf.1M'])) ? round1(Number(r['Perf.1M'])) : null;
      let list = rawBuckets.get(ind);
      if (!list) { list = []; rawBuckets.set(ind, list); }
      list.push({ symbol: sym, mcap, ret1m, sector: sec });
    }

    const buckets: IndBucket[] = [];
    const trackedSymbolsSet = new Set<string>();
    const sectorToSymbols = new Map<string, Set<string>>();

    for (const [name, list] of rawBuckets.entries()) {
      if (list.length < minGroupSize) continue;
      const secFreq = new Map<string, number>();
      for (const m of list) secFreq.set(m.sector, (secFreq.get(m.sector) || 0) + 1);
      const parentSector = Array.from(secFreq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || 'General';

      // Prefer higher market-cap liquid names for clean index & SMA signals
      const sorted = [...list].sort((a, b) => b.mcap - a.mcap);
      const basket = sorted.slice(0, MAX_BASKET_PER_INDUSTRY);
      buckets.push({ name, totalCount: list.length, parentSector, members: basket });
      for (const m of basket) {
        trackedSymbolsSet.add(m.symbol);
        let sSet = sectorToSymbols.get(parentSector);
        if (!sSet) { sSet = new Set(); sectorToSymbols.set(parentSector, sSet); }
        sSet.add(m.symbol);
      }
    }

    const allSymbols = Array.from(trackedSymbolsSet);

    // 2. Consume shared bounded NSE DailyBar matrix (zero extra DB query)
    const corpus = await loadThemeCorpusMatrix({ force: false });
    const dates = corpus.dates;
    const numDates = corpus.numDates;
    if (numDates < 55) {
      return {
        benchmark,
        minGroupSize,
        tailWeeks,
        lookbackDays,
        kpis: {
          industriesTracked: 0,
          symbolsAnalyzed: 0,
          tradingDatesLoaded: numDates,
          earlyFlips: 0,
          broadSurges: 0,
          leadingCount: 0,
          improvingCount: 0,
          freshCrossings: 0,
        },
        asOfDate: dates[dates.length - 1] || '',
        compareDate: '',
        items: [],
        computedAt: new Date().toISOString(),
        cacheHit: false,
      };
    }

    const nowIdx = numDates - 1;
    const prevIdx = Math.max(50, nowIdx - lookbackDays);

    // 3. Reuse dense forward-filled close arrays + exact SMA20/SMA50 snapshots from corpus
    const closeArrays = new Map<string, Float64Array>();
    const adtvMap = new Map<string, number>();
    const stockStats = new Map<string, {
      a50Now: boolean;
      a50Prev: boolean | null;
      a20Now: boolean;
      a20Prev: boolean | null;
      a20Prev10: boolean | null;
      ret1m: number | null;
    }>();

    for (const sym of allSymbols) {
      const ser = corpus.bySymbol.get(sym);
      if (!ser || ser.rawBarCount < Math.floor(numDates * 0.55)) continue;
      const arr = ser.close;
      if (arr[nowIdx] <= 0) continue;
      closeArrays.set(sym, arr);
      adtvMap.set(sym, ser.adtv20dCr ?? 0);

      const s50Now = smaAt(arr, nowIdx, 50);
      const s50Prev = smaAt(arr, prevIdx, 50);
      const s20Now = smaAt(arr, nowIdx, 20);
      const s20Prev = smaAt(arr, prevIdx, 20);
      const base21 = nowIdx >= 21 ? arr[nowIdx - 21] : 0;
      const ret1m = base21 > 0 ? round1(((arr[nowIdx] - base21) / base21) * 100) : null;

      if (s50Now !== null && s20Now !== null) {
        stockStats.set(sym, {
          a50Now: arr[nowIdx] > s50Now,
          a50Prev: s50Prev !== null ? arr[prevIdx] > s50Prev : null,
          a20Now: arr[nowIdx] > s20Now,
          a20Prev: s20Prev !== null ? arr[prevIdx] > s20Prev : null,
          a20Prev10: ser.above20_10dAgo,
          ret1m,
        });
      }
    }

    const validSymbols = Array.from(closeArrays.keys());

    // 4. Build Market & Parent Sector equal-weight daily & weekly indices + sector breadth flips
    const marketDaily = computeEwIndex(validSymbols, closeArrays, numDates);
    const marketWeekly = buildWeeklyIndex(dates, marketDaily);

    const sectorWeeklyMap = new Map<string, Array<{ week: string; date: string; close: number }>>();
    const sectorBreadthMap = new Map<string, { b50Now: number; b50Prev: number; b50Delta: number; ret1m: number | null }>();

    for (const [sec, sSet] of sectorToSymbols.entries()) {
      const syms = Array.from(sSet).filter(s => closeArrays.has(s));
      if (syms.length < 3) continue;
      const sDaily = computeEwIndex(syms, closeArrays, numDates);
      sectorWeeklyMap.set(sec, buildWeeklyIndex(dates, sDaily));

      let n50 = 0, p50 = 0, c50 = 0, cp50 = 0;
      for (const sym of syms) {
        const st = stockStats.get(sym);
        if (!st) continue;
        c50++;
        if (st.a50Now) n50++;
        if (st.a50Prev !== null) { cp50++; if (st.a50Prev) p50++; }
      }
      const b50Now = c50 ? Math.round((n50 / c50) * 100) : 0;
      const b50Prev = cp50 ? Math.round((p50 / cp50) * 100) : b50Now;
      const ret1mBase = nowIdx >= 21 ? sDaily[nowIdx - 21] : 0;
      const ret1m = ret1mBase > 0 ? round1(((sDaily[nowIdx] - ret1mBase) / ret1mBase) * 100) : null;
      sectorBreadthMap.set(sec, { b50Now, b50Prev, b50Delta: b50Now - b50Prev, ret1m });
    }

    // 5. Evaluate each industry's sqrt(ADTV)-weighted RRG tail & tightened Breadth-Flip metrics
    const items: SubThemeRrgItem[] = [];
    for (const b of buckets) {
      const rawSyms = b.members.map(m => m.symbol).filter(s => closeArrays.has(s));
      if (rawSyms.length < minGroupSize) continue;

      const adtvs = rawSyms.map(s => adtvMap.get(s) ?? 0);
      const wtRes = computeCappedSqrtAdtvWeights(adtvs, { minGroupSize });
      const syms = wtRes.eligibleIndices.length >= minGroupSize
        ? wtRes.eligibleIndices.map(i => rawSyms[i])
        : rawSyms;
      const weights = wtRes.eligibleIndices.length >= minGroupSize
        ? wtRes.eligibleIndices.map(i => wtRes.weights[i])
        : rawSyms.map(() => 1 / rawSyms.length);
      const lowLiquidity = wtRes.eligibleIndices.length >= minGroupSize ? wtRes.lowLiquidity : true;
      const capRelaxed = wtRes.eligibleIndices.length >= minGroupSize ? wtRes.capRelaxed : syms.length < 7;

      const indDaily = computeWeightedIndex(syms, weights, closeArrays, numDates);
      const indWeekly = buildWeeklyIndex(dates, indDaily);
      const benchWeekly =
        benchmark === 'parent_sector'
          ? (sectorWeeklyMap.get(b.parentSector) || marketWeekly)
          : marketWeekly;

      const tail = computeJdkTail(indWeekly, benchWeekly, tailWeeks);
      if (tail.length < 2) continue;

      const last = tail[tail.length - 1];
      const prev = tail[tail.length - 2];
      const dx = last.rsRatio - prev.rsRatio;
      const dy = last.rsMomentum - prev.rsMomentum;
      const velocity = round2(Math.sqrt(dx * dx + dy * dy));
      const heading = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360);
      const isClockwise = (heading >= 270 || heading <= 90); // moving rightward / up-right toward Leading
      const isFreshCrossing =
        last.quadrant !== prev.quadrant ||
        (tail.length >= 3 && tail[tail.length - 2].quadrant !== tail[tail.length - 3].quadrant);

      // Breadth-Flip counts from shared DailyBar corpus SMA20 & SMA50
      let c50 = 0, n50 = 0, cp50 = 0, p50 = 0;
      let c20 = 0, n20 = 0, cp20 = 0, p20 = 0, cp20_10 = 0, p20_10 = 0;
      const leaders: SubThemeRrgItem['leaders'] = [];

      for (const sym of syms) {
        const st = stockStats.get(sym);
        if (!st) continue;
        c50++; if (st.a50Now) n50++;
        if (st.a50Prev !== null) { cp50++; if (st.a50Prev) p50++; }
        c20++; if (st.a20Now) n20++;
        if (st.a20Prev !== null) { cp20++; if (st.a20Prev) p20++; }
        if (st.a20Prev10 !== null) { cp20_10++; if (st.a20Prev10) p20_10++; }
        leaders.push({
          symbol: sym,
          ret1m: st.ret1m,
          above50Now: st.a50Now,
          above50Prev: st.a50Prev,
          flippedAbove50: st.a50Now && st.a50Prev === false,
        });
      }

      if (c50 < minGroupSize) continue;
      leaders.sort((a, b2) => (Number(b2.flippedAbove50) - Number(a.flippedAbove50)) || ((b2.ret1m ?? -999) - (a.ret1m ?? -999)));

      const breadth50Now = Math.round((n50 / c50) * 100);
      const breadth50Prev = cp50 ? Math.round((p50 / cp50) * 100) : breadth50Now;
      const breadth50Delta = breadth50Now - breadth50Prev;

      const breadth20Now = c20 ? Math.round((n20 / c20) * 100) : 0;
      const breadth20Prev = cp20 ? Math.round((p20 / cp20) * 100) : breadth20Now;
      const breadth20Delta = breadth20Now - breadth20Prev;
      const breadth20Prev10 = cp20_10 ? Math.round((p20_10 / cp20_10) * 100) : breadth20Prev;
      const deltaBreadth20_10d = breadth20Now - breadth20Prev10;

      const parentB = sectorBreadthMap.get(b.parentSector) || { b50Now: 50, b50Prev: 50, b50Delta: 0, ret1m: null };
      const flipSpreadVsParent = breadth50Delta - parentB.b50Delta;

      const ret1mBase = nowIdx >= 21 ? indDaily[nowIdx - 21] : 0;
      const ret1m = ret1mBase > 0 ? round1(((indDaily[nowIdx] - ret1mBase) / ret1mBase) * 100) : null;
      const alphaVsParent1m =
        ret1m !== null && parentB.ret1m !== null ? round1(ret1m - parentB.ret1m) : null;

      // Tightened Confirmed Early Flip (Phase P0.2):
      // JdK RS-Momentum > 0, rising RS-Ratio over last 3 bars, AND deltaBreadth20_10d >= +15%
      const risingRsRatio3Bars =
        tail.length >= 3 &&
        tail[tail.length - 1].rsRatio > tail[tail.length - 2].rsRatio &&
        tail[tail.length - 2].rsRatio > tail[tail.length - 3].rsRatio;

      let flipStatus: BreadthFlipStatus = 'Steady';
      if (last.rsMomentum > 0 && risingRsRatio3Bars && deltaBreadth20_10d >= 15) {
        flipStatus = 'Early Flip';
      } else if (breadth50Delta >= 20 && breadth50Now >= 55) {
        flipStatus = 'Broad Surge';
      } else if (breadth50Delta <= -20) {
        flipStatus = 'Breakdown';
      }

      // Composite Flip Score (prioritizes early niche breadth flips + positive RS momentum)
      const flipScore = Math.round(
        Math.max(0, Math.min(100,
          (breadth50Delta + 25) * 0.85 +
          Math.max(0, flipSpreadVsParent) * 0.65 +
          (last.quadrant === 'Improving' ? 14 : last.quadrant === 'Leading' ? 18 : 0) +
          (isFreshCrossing ? 10 : 0)
        ))
      );

      items.push({
        id: slugId(b.name),
        name: b.name,
        parentSector: b.parentSector,
        basketSize: syms.length,
        totalUniverseCount: b.totalCount,
        quadrant: last.quadrant,
        prevQuadrant: prev.quadrant,
        isFreshCrossing,
        isClockwise,
        rsRatio: last.rsRatio,
        rsMomentum: last.rsMomentum,
        velocity,
        heading,
        ret1m,
        parentRet1m: parentB.ret1m,
        alphaVsParent1m,
        breadth50Now,
        breadth50Prev,
        breadth50Delta,
        breadth20Now,
        breadth20Prev,
        breadth20Delta,
        parentBreadth50Now: parentB.b50Now,
        parentBreadth50Delta: parentB.b50Delta,
        flipSpreadVsParent,
        flipStatus,
        flipScore,
        lowLiquidity,
        capRelaxed,
        adtvFloorCr: wtRes.eligibleIndices.length >= minGroupSize ? wtRes.floorUsedCr : 0,
        deltaBreadth20_10d,
        tail,
        leaders: leaders.slice(0, 8),
      });
    }

    // Sort: Early Flips -> Broad Surges -> Fresh Crossings -> flipScore desc
    const rankStatus: Record<BreadthFlipStatus, number> = {
      'Early Flip': 4,
      'Broad Surge': 3,
      Steady: 2,
      Breakdown: 1,
    };
    items.sort((a, b) => {
      if (rankStatus[b.flipStatus] !== rankStatus[a.flipStatus]) return rankStatus[b.flipStatus] - rankStatus[a.flipStatus];
      return b.flipScore - a.flipScore || b.breadth50Delta - a.breadth50Delta;
    });

    const out: SubThemeRrgResult = {
      benchmark,
      minGroupSize,
      tailWeeks,
      lookbackDays,
      kpis: {
        industriesTracked: items.length,
        symbolsAnalyzed: validSymbols.length,
        tradingDatesLoaded: numDates,
        earlyFlips: items.filter(i => i.flipStatus === 'Early Flip').length,
        broadSurges: items.filter(i => i.flipStatus === 'Broad Surge').length,
        leadingCount: items.filter(i => i.quadrant === 'Leading').length,
        improvingCount: items.filter(i => i.quadrant === 'Improving').length,
        freshCrossings: items.filter(i => i.isFreshCrossing).length,
      },
      asOfDate: dates[nowIdx],
      compareDate: dates[prevIdx],
      items,
      computedAt: new Date().toISOString(),
      cacheHit: false,
    };

    resultCache.set(cacheKey, { ts: Date.now(), data: out });
    return out;
  })();

  inFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlight.delete(cacheKey);
  }
}
