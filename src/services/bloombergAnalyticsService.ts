import { getCompanyFundamentals } from '../utils/screenerFundamentals.js';
import { cleanEquitySymbol } from './peerCompsService.js';

export interface SeasonalityMonthStat {
  month: number; // 0..11
  label: string;
  avgPct: number | null;
  medianPct: number | null;
  winRatePct: number | null;
  count: number;
  bestPct: number | null;
  worstPct: number | null;
}

export interface SeasonalityData {
  years: number[];
  monthLabels: string[];
  matrix: Array<{ year: number; months: Array<number | null>; ytdPct: number | null }>;
  stats: SeasonalityMonthStat[];
  bestMonth: SeasonalityMonthStat | null;
  worstMonth: SeasonalityMonthStat | null;
  currentMonthIndex: number;
}

export interface MacroSensitivityItem {
  key: string;
  label: string;
  symbol: string;
  beta: number | null;
  corr: number | null;
  r2: number | null;
  sampleDays: number;
  asset1MChangePct: number | null;
}

export interface BetaAnalyticsData {
  benchmark: string;
  windowDays: number;
  beta1Y: number | null;
  beta6M: number | null;
  alphaAnnPct: number | null;
  corrNifty: number | null;
  r2Nifty: number | null;
  upsideCapturePct: number | null;
  downsideCapturePct: number | null;
  upDaysCount: number;
  downDaysCount: number;
  scatterPoints: Array<{ mktPct: number; stkPct: number; date: string }>;
  macro: MacroSensitivityItem[];
}

export interface ValuationBandPoint {
  date: string;
  price: number;
  ttmEps: number;
  pe: number;
}

export interface ValuationBandData {
  source: 'screener-ttm' | 'current-pe-only' | 'unavailable';
  quartersUsed: number;
  currentPrice: number | null;
  currentTtmEps: number | null;
  currentPe: number | null;
  pePercentile: number | null;
  zoneLabel: string;
  minPe: number | null;
  p25Pe: number | null;
  medianPe: number | null;
  p75Pe: number | null;
  maxPe: number | null;
  impliedPriceP25: number | null;
  impliedPriceMedian: number | null;
  impliedPriceP75: number | null;
  series: ValuationBandPoint[];
}

export interface HvolExpectedMove {
  horizonLabel: string;
  days: number;
  sigmaPct: number;
  lowPrice: number;
  highPrice: number;
}

export interface HvolAnalyticsData {
  currentPrice: number | null;
  hv20Pct: number | null;
  hv60Pct: number | null;
  hv252Pct: number | null;
  hvMin1Y: number | null;
  hvMax1Y: number | null;
  hvPercentile: number | null;
  hvRank: number | null;
  compressionRatio: number | null; // hv20 / hv60 (<0.75 = tight squeeze)
  regime: 'SQUEEZE' | 'LOW' | 'NORMAL' | 'ELEVATED' | 'EXTREME';
  atrPct: number | null;
  expectedMoves: HvolExpectedMove[];
  series: Array<{ date: string; hv20: number; hv60: number | null }>;
}

export interface BloombergAnalyticsPayload {
  symbol: string;
  fetchedAt: number;
  seas: SeasonalityData;
  beta: BetaAnalyticsData;
  valuation: ValuationBandData;
  hvol: HvolAnalyticsData;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ANALYTICS_TTL_MS = 10 * 60 * 1000;
const MACRO_TTL_MS = 15 * 60 * 1000;

const MACRO_ASSETS = [
  { key: 'usdinr', label: 'USD / INR', symbol: 'USDINR=X' },
  { key: 'brent', label: 'Brent Crude', symbol: 'BZ=F' },
  { key: 'us10y', label: 'US 10Y Yield', symbol: '^TNX' },
  { key: 'gold', label: 'Gold Futures', symbol: 'GC=F' },
];

const analyticsCache = new Map<string, BloombergAnalyticsPayload>();
let macroCache: { ts: number; map: Map<string, { dates: string[]; closeByDate: Map<string, number>; retByDate: Map<string, number>; chg1M: number | null }> } | null = null;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function mean(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(arr: number[]): number | null {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function stdDevSample(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const v = arr.reduce((acc, x) => acc + (x - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(Math.max(0, v));
}

function computeRegression(xs: number[], ys: number[]): { beta: number | null; alphaDaily: number | null; corr: number | null; r2: number | null } {
  const n = Math.min(xs.length, ys.length);
  if (n < 15) return { beta: null, alphaDaily: null, corr: null, r2: null };
  const mx = mean(xs);
  const my = mean(ys);
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  if (varX <= 1e-12) return { beta: null, alphaDaily: null, corr: null, r2: null };
  const beta = cov / varX;
  const alphaDaily = my - beta * mx;
  const corr = varY > 1e-12 ? cov / Math.sqrt(varX * varY) : 0;
  const r2 = corr * corr;
  return {
    beta: round2(beta),
    alphaDaily,
    corr: round2(corr),
    r2: round2(r2),
  };
}

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
}

function parseQuarterPeriodToDate(rawPeriod: string): Date | null {
  // Formats like "Sep 2026", "Jun-2026", "Mar 25", "Dec 2024"
  const s = String(rawPeriod || '').replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{2,4})$/i);
  if (!m) return null;
  const monMap: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  };
  const mo = monMap[m[1].slice(0, 3).toLowerCase()];
  let yr = parseInt(m[2], 10);
  if (yr < 100) yr += 2000;
  // Quarter-end date (last day of month)
  return new Date(Date.UTC(yr, mo + 1, 0));
}

async function fetchYahooDailyMap(symbol: string, daysBack: number, yahooFinance: any): Promise<Array<{ date: string; close: number; high: number; low: number }>> {
  const period2 = new Date();
  const period1 = new Date();
  period1.setDate(period1.getDate() - daysBack);
  try {
    const res = await yahooFinance.chart(symbol, { period1, period2, interval: '1d' });
    const quotes: any[] = Array.isArray(res?.quotes) ? res.quotes : [];
    const seen = new Set<string>();
    const out: Array<{ date: string; close: number; high: number; low: number }> = [];
    for (const q of quotes) {
      const close = Number(q?.close);
      if (!q?.date || !Number.isFinite(close) || close <= 0) continue;
      const dt = q.date instanceof Date ? q.date : new Date(q.date);
      if (isNaN(dt.getTime())) continue;
      const ymd = dt.toISOString().slice(0, 10);
      if (seen.has(ymd)) continue;
      seen.add(ymd);
      const high = Number(q.high) > 0 ? Number(q.high) : close;
      const low = Number(q.low) > 0 ? Number(q.low) : close;
      out.push({ date: ymd, close, high, low });
    }
    out.sort((a, b) => a.date.localeCompare(b.date));
    return out;
  } catch {
    return [];
  }
}

async function fetchStockDailyWithFallback(cleanSym: string, daysBack: number, yahooFinance: any) {
  let bars = await fetchYahooDailyMap(`${cleanSym}.NS`, daysBack, yahooFinance);
  if (bars.length < 20) {
    const boBars = await fetchYahooDailyMap(`${cleanSym}.BO`, daysBack, yahooFinance);
    if (boBars.length > bars.length) bars = boBars;
  }
  return bars;
}

async function getMacroSeriesMap(yahooFinance: any) {
  if (macroCache && Date.now() - macroCache.ts < MACRO_TTL_MS) {
    return macroCache.map;
  }
  const map = new Map<string, { dates: string[]; closeByDate: Map<string, number>; retByDate: Map<string, number>; chg1M: number | null }>();
  const targets = [{ key: 'nifty', label: 'NIFTY 50', symbol: '^NSEI' }, ...MACRO_ASSETS];
  await Promise.all(
    targets.map(async (t) => {
      const bars = await fetchYahooDailyMap(t.symbol, 420, yahooFinance);
      const closeByDate = new Map<string, number>();
      const retByDate = new Map<string, number>();
      for (let i = 0; i < bars.length; i++) {
        closeByDate.set(bars[i].date, bars[i].close);
        if (i > 0 && bars[i - 1].close > 0) {
          retByDate.set(bars[i].date, (bars[i].close - bars[i - 1].close) / bars[i - 1].close);
        }
      }
      let chg1M: number | null = null;
      if (bars.length >= 22) {
        const last = bars[bars.length - 1].close;
        const prev = bars[bars.length - 22].close;
        if (prev > 0) chg1M = round2(((last - prev) / prev) * 100);
      }
      map.set(t.key, { dates: bars.map((b) => b.date), closeByDate, retByDate, chg1M });
    })
  );
  macroCache = { ts: Date.now(), map };
  return map;
}

function buildSeasonality(dailyBars: Array<{ date: string; close: number }>): SeasonalityData {
  // Collapse daily bars to last trading close per YYYY-MM
  const monthCloseMap = new Map<string, number>();
  for (const b of dailyBars) {
    monthCloseMap.set(b.date.slice(0, 7), b.close);
  }
  const keys = Array.from(monthCloseMap.keys()).sort();
  const byYear = new Map<number, Array<number | null>>();
  const bucket: number[][] = Array.from({ length: 12 }, () => []);

  for (let i = 1; i < keys.length; i++) {
    const prevK = keys[i - 1];
    const curK = keys[i];
    const prevC = monthCloseMap.get(prevK)!;
    const curC = monthCloseMap.get(curK)!;
    if (!(prevC > 0) || !(curC > 0)) continue;
    const yr = parseInt(curK.slice(0, 4), 10);
    const mo = parseInt(curK.slice(5, 7), 10) - 1;
    if (mo < 0 || mo > 11) continue;
    const ret = round2(((curC - prevC) / prevC) * 100);
    if (!byYear.has(yr)) byYear.set(yr, Array(12).fill(null));
    byYear.get(yr)![mo] = ret;
    bucket[mo].push(ret);
  }

  const allYears = Array.from(byYear.keys()).sort((a, b) => b - a).slice(0, 8);
  const displayedYearSet = new Set(allYears);
  const displayedBucket: number[][] = Array.from({ length: 12 }, () => []);
  for (const yr of allYears) {
    const months = byYear.get(yr) || [];
    for (let mo = 0; mo < 12; mo++) {
      const v = months[mo];
      if (v !== null && Number.isFinite(v)) displayedBucket[mo].push(v);
    }
  }

  const matrix = allYears.map((year) => {
    const months = byYear.get(year) || Array(12).fill(null);
    let comp = 1;
    let hasAny = false;
    for (const v of months) {
      if (v !== null && Number.isFinite(v)) {
        comp *= 1 + v / 100;
        hasAny = true;
      }
    }
    return {
      year,
      months,
      ytdPct: hasAny ? round2((comp - 1) * 100) : null,
    };
  });

  const stats: SeasonalityMonthStat[] = displayedBucket.map((vals, month) => {
    if (!vals.length && displayedYearSet.size === 0) {
      return { month, label: MONTH_LABELS[month], avgPct: null, medianPct: null, winRatePct: null, count: 0, bestPct: null, worstPct: null };
    }
    if (!vals.length) {
      return { month, label: MONTH_LABELS[month], avgPct: null, medianPct: null, winRatePct: null, count: 0, bestPct: null, worstPct: null };
    }
    const wins = vals.filter((v) => v > 0).length;
    const med = median(vals);
    return {
      month,
      label: MONTH_LABELS[month],
      avgPct: round2(mean(vals)),
      medianPct: med !== null ? round2(med) : null,
      winRatePct: Math.round((wins / vals.length) * 100),
      count: vals.length,
      bestPct: round2(Math.max(...vals)),
      worstPct: round2(Math.min(...vals)),
    };
  });

  const populated = stats.filter((s) => s.avgPct !== null && s.count >= 2);
  const bestMonth = populated.length ? populated.reduce((a, b) => (b.avgPct! > a.avgPct! ? b : a)) : null;
  const worstMonth = populated.length ? populated.reduce((a, b) => (b.avgPct! < a.avgPct! ? b : a)) : null;

  return {
    years: allYears,
    monthLabels: MONTH_LABELS,
    matrix,
    stats,
    bestMonth,
    worstMonth,
    currentMonthIndex: new Date().getMonth(),
  };
}

function buildBetaAnalytics(
  dailyBars: Array<{ date: string; close: number }>,
  macroMap: Map<string, { dates: string[]; closeByDate: Map<string, number>; retByDate: Map<string, number>; chg1M: number | null }>
): BetaAnalyticsData {
  const stkRetMap = new Map<string, number>();
  for (let i = 1; i < dailyBars.length; i++) {
    const prev = dailyBars[i - 1].close;
    const cur = dailyBars[i].close;
    if (prev > 0 && cur > 0) {
      stkRetMap.set(dailyBars[i].date, (cur - prev) / prev);
    }
  }

  const nifty = macroMap.get('nifty');
  const aligned: Array<{ date: string; mkt: number; stk: number }> = [];
  if (nifty) {
    for (const [date, mkt] of nifty.retByDate.entries()) {
      const stk = stkRetMap.get(date);
      if (stk !== undefined && Number.isFinite(stk) && Math.abs(stk) < 0.35 && Math.abs(mkt) < 0.15) {
        aligned.push({ date, mkt, stk });
      }
    }
  }
  aligned.sort((a, b) => a.date.localeCompare(b.date));

  const window1Y = aligned.slice(-252);
  const window6M = aligned.slice(-126);

  const reg1Y = computeRegression(window1Y.map((p) => p.mkt), window1Y.map((p) => p.stk));
  const reg6M = computeRegression(window6M.map((p) => p.mkt), window6M.map((p) => p.stk));

  const upDays = window1Y.filter((p) => p.mkt > 0);
  const downDays = window1Y.filter((p) => p.mkt < 0);
  const upsideCapturePct = upDays.length >= 10
    ? round2((mean(upDays.map((p) => p.stk)) / mean(upDays.map((p) => p.mkt))) * 100)
    : null;
  const downsideCapturePct = downDays.length >= 10
    ? round2((mean(downDays.map((p) => p.stk)) / mean(downDays.map((p) => p.mkt))) * 100)
    : null;

  const macro: MacroSensitivityItem[] = MACRO_ASSETS.map((a) => {
    const asset = macroMap.get(a.key);
    if (!asset) {
      return { key: a.key, label: a.label, symbol: a.symbol, beta: null, corr: null, r2: null, sampleDays: 0, asset1MChangePct: null };
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [date, stk] of stkRetMap.entries()) {
      const mv = asset.retByDate.get(date);
      if (mv !== undefined && Number.isFinite(mv) && Math.abs(mv) < 0.25 && Math.abs(stk) < 0.35) {
        xs.push(mv);
        ys.push(stk);
      }
    }
    const reg = computeRegression(xs.slice(-252), ys.slice(-252));
    return {
      key: a.key,
      label: a.label,
      symbol: a.symbol,
      beta: reg.beta,
      corr: reg.corr,
      r2: reg.r2,
      sampleDays: Math.min(252, xs.length),
      asset1MChangePct: asset.chg1M,
    };
  });

  // Downsample scatter slightly if > 200 for super crisp canvas plotting
  const scatterPoints = window1Y.slice(-180).map((p) => ({
    date: p.date,
    mktPct: round2(p.mkt * 100),
    stkPct: round2(p.stk * 100),
  }));

  return {
    benchmark: 'NIFTY 50',
    windowDays: window1Y.length,
    beta1Y: reg1Y.beta,
    beta6M: reg6M.beta,
    alphaAnnPct: reg1Y.alphaDaily !== null ? round2(reg1Y.alphaDaily * 252 * 100) : null,
    corrNifty: reg1Y.corr,
    r2Nifty: reg1Y.r2,
    upsideCapturePct,
    downsideCapturePct,
    upDaysCount: upDays.length,
    downDaysCount: downDays.length,
    scatterPoints,
    macro,
  };
}

function buildHvolAnalytics(dailyBars: Array<{ date: string; close: number; high: number; low: number }>): HvolAnalyticsData {
  const recent = dailyBars.slice(-340);
  const currentPrice = recent.length ? round2(recent[recent.length - 1].close) : null;

  const logRets: Array<{ date: string; r: number }> = [];
  for (let i = 1; i < recent.length; i++) {
    if (recent[i - 1].close > 0 && recent[i].close > 0) {
      logRets.push({ date: recent[i].date, r: Math.log(recent[i].close / recent[i - 1].close) });
    }
  }

  const series: Array<{ date: string; hv20: number; hv60: number | null }> = [];
  const hv20All: number[] = [];
  for (let i = 19; i < logRets.length; i++) {
    const slice20 = logRets.slice(i - 19, i + 1).map((x) => x.r);
    const hv20 = round2(stdDevSample(slice20) * Math.sqrt(252) * 100);
    let hv60: number | null = null;
    if (i >= 59) {
      const slice60 = logRets.slice(i - 59, i + 1).map((x) => x.r);
      hv60 = round2(stdDevSample(slice60) * Math.sqrt(252) * 100);
    }
    hv20All.push(hv20);
    series.push({ date: logRets[i].date, hv20, hv60 });
  }

  const hv20Window = hv20All.slice(-252);
  const hv20Pct = hv20Window.length ? hv20Window[hv20Window.length - 1] : null;
  const hv60Pct = series.length ? series[series.length - 1].hv60 : null;
  const hv252Pct = logRets.length >= 200
    ? round2(stdDevSample(logRets.slice(-252).map((x) => x.r)) * Math.sqrt(252) * 100)
    : null;

  const hvMin1Y = hv20Window.length ? round2(Math.min(...hv20Window)) : null;
  const hvMax1Y = hv20Window.length ? round2(Math.max(...hv20Window)) : null;
  const hvPercentile = hv20Pct !== null && hv20Window.length >= 10
    ? Math.round((hv20Window.filter((v) => v <= hv20Pct).length / hv20Window.length) * 100)
    : null;
  const hvRank = hv20Pct !== null && hvMin1Y !== null && hvMax1Y !== null && hvMax1Y > hvMin1Y
    ? Math.round(((hv20Pct - hvMin1Y) / (hvMax1Y - hvMin1Y)) * 100)
    : null;
  const compressionRatio = hv20Pct !== null && hv60Pct !== null && hv60Pct > 0
    ? round2(hv20Pct / hv60Pct)
    : null;

  let regime: HvolAnalyticsData['regime'] = 'NORMAL';
  if (hvPercentile !== null) {
    if (hvPercentile <= 15 || (compressionRatio !== null && compressionRatio <= 0.72)) regime = 'SQUEEZE';
    else if (hvPercentile <= 30) regime = 'LOW';
    else if (hvPercentile >= 85) regime = 'EXTREME';
    else if (hvPercentile >= 65) regime = 'ELEVATED';
  }

  // ATR(14) %
  let atrPct: number | null = null;
  if (recent.length >= 15 && currentPrice && currentPrice > 0) {
    const trs: number[] = [];
    for (let i = recent.length - 14; i < recent.length; i++) {
      const h = recent[i].high;
      const l = recent[i].low;
      const pc = recent[i - 1].close;
      trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    }
    atrPct = round2((mean(trs) / currentPrice) * 100);
  }

  // 1-sigma expected move bands based on active blended vol (hv20 weighted with hv60)
  const effVolPct = hv20Pct !== null && hv60Pct !== null ? hv20Pct * 0.6 + hv60Pct * 0.4 : (hv20Pct ?? hv60Pct ?? 0);
  const horizons = [
    { horizonLabel: '1W (5D)', days: 5 },
    { horizonLabel: '1M (21D)', days: 21 },
    { horizonLabel: '3M (63D)', days: 63 },
  ];
  const expectedMoves: HvolExpectedMove[] = currentPrice && effVolPct > 0
    ? horizons.map((hz) => {
        const sigmaPct = round2((effVolPct / 100) * Math.sqrt(hz.days / 252) * 100);
        return {
          ...hz,
          sigmaPct,
          lowPrice: round2(currentPrice * (1 - sigmaPct / 100)),
          highPrice: round2(currentPrice * (1 + sigmaPct / 100)),
        };
      })
    : [];

  return {
    currentPrice,
    hv20Pct,
    hv60Pct,
    hv252Pct,
    hvMin1Y,
    hvMax1Y,
    hvPercentile,
    hvRank,
    compressionRatio,
    regime,
    atrPct,
    expectedMoves,
    series: series.slice(-180),
  };
}

function buildValuationBand(
  dailyBars: Array<{ date: string; close: number }>,
  fundamentals: any | null,
  fallbackPe: number | null
): ValuationBandData {
  const currentPrice = dailyBars.length ? round2(dailyBars[dailyBars.length - 1].close) : null;
  const rawQuarters: any[] = Array.isArray(fundamentals?.quarters) ? fundamentals.quarters : [];
  const parsedQ = rawQuarters
    .map((q) => {
      const dt = parseQuarterPeriodToDate(String(q?.quarter || q?.quarter_name || q?.period || q?.date || ''));
      const eps = Number(q?.eps);
      return dt && Number.isFinite(eps) ? { dt, ymd: dt.toISOString().slice(0, 10), eps } : null;
    })
    .filter((x): x is { dt: Date; ymd: string; eps: number } => x !== null)
    .sort((a, b) => a.dt.getTime() - b.dt.getTime());

  // Build rolling 4Q TTM EPS timeline
  const ttmTimeline: Array<{ ymd: string; ttmEps: number }> = [];
  for (let i = 3; i < parsedQ.length; i++) {
    const ttm = parsedQ[i - 3].eps + parsedQ[i - 2].eps + parsedQ[i - 1].eps + parsedQ[i].eps;
    if (Number.isFinite(ttm) && ttm > 0) {
      ttmTimeline.push({ ymd: parsedQ[i].ymd, ttmEps: round2(ttm) });
    }
  }

  const latestTtmEps = ttmTimeline.length ? ttmTimeline[ttmTimeline.length - 1].ttmEps : null;
  const rawScrPe = Number(fundamentals?.pe_ratio ?? fundamentals?.ratios?.stock_pe ?? fundamentals?.ratios?.pe_ratio ?? fundamentals?.ratios?.pe ?? 0);
  const scrPe = Number.isFinite(rawScrPe) && rawScrPe > 0 ? rawScrPe : null;
  const livePe = scrPe ?? (fallbackPe && fallbackPe > 0 ? fallbackPe : null);

  if (ttmTimeline.length >= 4 && dailyBars.length >= 40) {
    const startYmd = ttmTimeline[0].ymd;
    // Sample weekly (every 5th trading day) for crisp, fast chart
    const candidates = dailyBars.filter((b) => b.date >= startYmd);
    const sampled = candidates.filter((_, idx) => idx % 5 === 0 || idx === candidates.length - 1);

    const points: ValuationBandPoint[] = [];
    let qIdx = 0;
    for (const bar of sampled) {
      while (qIdx + 1 < ttmTimeline.length && ttmTimeline[qIdx + 1].ymd <= bar.date) {
        qIdx++;
      }
      const eps = ttmTimeline[qIdx].ttmEps;
      if (eps <= 0) continue;
      const pe = bar.close / eps;
      if (!Number.isFinite(pe) || pe <= 0 || pe > 400) continue;
      points.push({ date: bar.date, price: round2(bar.close), ttmEps: eps, pe: round2(pe) });
    }

    if (points.length >= 12) {
      const sortedPes = points.map((p) => p.pe).sort((a, b) => a - b);
      const curPe = currentPrice && latestTtmEps && latestTtmEps > 0 ? round2(currentPrice / latestTtmEps) : (livePe ? round2(livePe) : points[points.length - 1].pe);
      const pePctile = Math.round((sortedPes.filter((v) => v <= curPe).length / sortedPes.length) * 100);
      const p25 = percentile(sortedPes, 25);
      const med = percentile(sortedPes, 50);
      const p75 = percentile(sortedPes, 75);
      const zoneLabel = pePctile <= 25 ? 'Deep Value Zone' : pePctile <= 45 ? 'Below Median' : pePctile <= 65 ? 'Fair / Mid-Range' : pePctile <= 85 ? 'Rich Multiple' : 'Peak Valuation';

      return {
        source: 'screener-ttm',
        quartersUsed: parsedQ.length,
        currentPrice,
        currentTtmEps: latestTtmEps,
        currentPe: curPe,
        pePercentile: pePctile,
        zoneLabel,
        minPe: round2(sortedPes[0]),
        p25Pe: p25 !== null ? round2(p25) : null,
        medianPe: med !== null ? round2(med) : null,
        p75Pe: p75 !== null ? round2(p75) : null,
        maxPe: round2(sortedPes[sortedPes.length - 1]),
        impliedPriceP25: p25 !== null && latestTtmEps ? round2(p25 * latestTtmEps) : null,
        impliedPriceMedian: med !== null && latestTtmEps ? round2(med * latestTtmEps) : null,
        impliedPriceP75: p75 !== null && latestTtmEps ? round2(p75 * latestTtmEps) : null,
        series: points,
      };
    }
  }

  // Fallback when Screener has fewer than 4+3 quarters (e.g. recent IPOs)
  return {
    source: livePe ? 'current-pe-only' : 'unavailable',
    quartersUsed: parsedQ.length,
    currentPrice,
    currentTtmEps: latestTtmEps ?? (currentPrice && livePe ? round2(currentPrice / livePe) : null),
    currentPe: livePe ? round2(livePe) : null,
    pePercentile: null,
    zoneLabel: livePe ? 'Limited EPS History' : 'No P/E Available',
    minPe: null,
    p25Pe: null,
    medianPe: null,
    p75Pe: null,
    maxPe: null,
    impliedPriceP25: null,
    impliedPriceMedian: null,
    impliedPriceP75: null,
    series: [],
  };
}

export async function getBloombergStockAnalytics(
  rawTicker: string,
  yahooFinance: any,
  stockHint?: any
): Promise<BloombergAnalyticsPayload> {
  const sym = cleanEquitySymbol(rawTicker);
  const cached = analyticsCache.get(sym);
  if (cached && Date.now() - cached.fetchedAt < ANALYTICS_TTL_MS) {
    return cached;
  }

  const [dailyBars, macroMap, fundamentals] = await Promise.all([
    fetchStockDailyWithFallback(sym, 365 * 8 + 30, yahooFinance), // ~8Y daily gives exact SEAS + 1Y BETA + 1Y HVOL + 3Y GF!
    getMacroSeriesMap(yahooFinance),
    getCompanyFundamentals(sym).catch(() => null),
  ]);

  const fallbackPe = stockHint?.pe_ratio && Number(stockHint.pe_ratio) > 0 ? Number(stockHint.pe_ratio) : null;

  const payload: BloombergAnalyticsPayload = {
    symbol: sym,
    fetchedAt: Date.now(),
    seas: buildSeasonality(dailyBars),
    beta: buildBetaAnalytics(dailyBars, macroMap),
    valuation: buildValuationBand(dailyBars, fundamentals, fallbackPe),
    hvol: buildHvolAnalytics(dailyBars),
  };

  if (dailyBars.length >= 20) {
    if (analyticsCache.size >= 80) {
      const oldest = analyticsCache.keys().next().value;
      if (oldest) analyticsCache.delete(oldest);
    }
    analyticsCache.set(sym, payload);
  }
  return payload;
}
