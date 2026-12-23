import yahooFinanceModule from 'yahoo-finance2';
const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance();
import { prisma } from '../db/prisma.js';
import { calculateEMA, calculateRSI, calculateADX, calculateSupertrend } from './indicators.js';
import { getCompanyFundamentals } from './screenerFundamentals.js';

export interface CheckListItem {
  label: string;
  passed: boolean;
  value?: string;
  pointsAwarded: number;
  maxPoints: number;
}

export interface BenchmarkSeries {
  byDate: Map<string, number>;
  dates: string[];
  closes: number[];
  perf1y: number;
  perf6m: number;
  perf3m: number;
  perf1m: number;
  fetchedAt: number;
}

let cachedBenchmark: BenchmarkSeries | null = null;
const BENCHMARK_TTL_MS = 30 * 60 * 1000; // 30 minutes

export async function getBenchmarkSeries(): Promise<BenchmarkSeries> {
  if (cachedBenchmark && (Date.now() - cachedBenchmark.fetchedAt < BENCHMARK_TTL_MS) && cachedBenchmark.closes.length > 50) {
    return cachedBenchmark;
  }

  const byDate = new Map<string, number>();
  const dates: string[] = [];
  const closes: number[] = [];

  try {
    const endDate = new Date();
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - 16);
    // Use ^CRSLDX (Nifty 500) / ^NSMIDCP (Nifty Midcap) as institutional broad market benchmark
    const chartData = await yahooFinance.chart('^CRSLDX', { period1: startDate, period2: endDate, interval: '1d' });
    if (chartData && Array.isArray(chartData.quotes)) {
      for (const q of chartData.quotes) {
        if (q && q.date && typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0) {
          const dStr = new Date(q.date).toISOString().split('T')[0];
          byDate.set(dStr, q.close);
        }
      }
    }
  } catch {
    // Fallback to ^NSEI if ^CRSLDX fails
    try {
      const endDate = new Date();
      const startDate = new Date();
      startDate.setMonth(startDate.getMonth() - 16);
      const chartData = await yahooFinance.chart('^NSEI', { period1: startDate, period2: endDate, interval: '1d' });
      if (chartData && Array.isArray(chartData.quotes)) {
        for (const q of chartData.quotes) {
          if (q && q.date && typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0) {
            const dStr = new Date(q.date).toISOString().split('T')[0];
            byDate.set(dStr, q.close);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const sortedEntries = Array.from(byDate.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  for (const [d, c] of sortedEntries) {
    dates.push(d);
    closes.push(c);
  }

  const n = closes.length;
  const last = n > 0 ? closes[n - 1] : 1;
  const c1m = n > 21 ? closes[n - 21] : (n > 0 ? closes[0] : 1);
  const c3m = n > 63 ? closes[n - 63] : (n > 0 ? closes[0] : 1);
  const c6m = n > 126 ? closes[n - 126] : (n > 0 ? closes[0] : 1);
  const c1y = n > 250 ? closes[n - 250] : (n > 0 ? closes[0] : 1);

  const series: BenchmarkSeries = {
    byDate,
    dates,
    closes,
    perf1m: c1m > 0 ? ((last - c1m) / c1m) * 100 : 0,
    perf3m: c3m > 0 ? ((last - c3m) / c3m) * 100 : 0,
    perf6m: c6m > 0 ? ((last - c6m) / c6m) * 100 : 0,
    perf1y: c1y > 0 ? ((last - c1y) / c1y) * 100 : 0,
    fetchedAt: Date.now(),
  };

  cachedBenchmark = series;
  return series;
}

/**
 * Compute real Mansfield Relative Strength (252-day zero-lag Dorsey/Mansfield RS vs benchmark)
 * and whether the stock is hitting a 52-week RS ratio high (RS Blue Dot).
 */
export function computeRealMansfieldRsFromBars(
  bars: Array<{ date?: string; tradeDate?: string; close: number; high?: number; low?: number }>,
  bench: BenchmarkSeries
): { mansfieldRs: number | null; rsBlueDot: boolean } {
  if (!bars || bars.length < 30 || !bench || bench.closes.length < 30) {
    return { mansfieldRs: null, rsBlueDot: false };
  }

  const rpSeries: number[] = [];
  let lastBench = bench.closes[bench.closes.length - 1];

  // Build aligned relative price ratio series: RP(t) = (StockClose(t) / BenchmarkClose(t)) * 100
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const dStr = b.tradeDate || b.date || '';
    let bClose = dStr ? bench.byDate.get(dStr) : undefined;
    if (!bClose) {
      // Find nearest benchmark bar by relative index from the end
      const offsetFromEnd = bars.length - 1 - i;
      const benchIdx = Math.max(0, bench.closes.length - 1 - offsetFromEnd);
      bClose = bench.closes[benchIdx] || lastBench;
    }
    if (bClose && bClose > 0 && b.close > 0) {
      rpSeries.push((b.close / bClose) * 100);
    }
  }

  if (rpSeries.length < 25) {
    return { mansfieldRs: null, rsBlueDot: false };
  }

  const lookback = Math.min(252, rpSeries.length);
  const windowRp = rpSeries.slice(-lookback);
  const smaRp = windowRp.reduce((acc, v) => acc + v, 0) / windowRp.length;
  const currentRp = rpSeries[rpSeries.length - 1];

  if (!smaRp || smaRp <= 0) {
    return { mansfieldRs: null, rsBlueDot: false };
  }

  const mansfieldRs = parseFloat((((currentRp / smaRp) - 1) * 100).toFixed(1));

  // RS Blue Dot: RP ratio is within 1.5% of its 52-week (or available window) high AND Mansfield RS > 0
  const maxRp52w = Math.max(...windowRp);
  const lastBar = bars[bars.length - 1];
  const closeLoc = (lastBar.high && lastBar.low && lastBar.high > lastBar.low)
    ? (lastBar.close - lastBar.low) / (lastBar.high - lastBar.low)
    : 0.7;

  const rsBlueDot = Boolean(
    mansfieldRs > 0 &&
    maxRp52w > 0 &&
    currentRp >= maxRp52w * 0.985 &&
    closeLoc >= 0.60
  );

  return { mansfieldRs, rsBlueDot };
}

/**
 * Compute real Mansfield RS from TradingView multi-period return fields when full bars aren't loaded in memory
 */
export function computeRealMansfieldRsFromPerf(
  stock: { perf_y?: number; perf_6m?: number; perf_3m?: number; perf_m?: number; close?: number; price_52_week_high?: number; close_loc?: number },
  bench: BenchmarkSeries
): { mansfieldRs: number | null; rsBlueDot: boolean } {
  const py = typeof stock.perf_y === 'number' && Number.isFinite(stock.perf_y) ? stock.perf_y : null;
  const p6m = typeof stock.perf_6m === 'number' && Number.isFinite(stock.perf_6m) ? stock.perf_6m : null;
  const p3m = typeof stock.perf_3m === 'number' && Number.isFinite(stock.perf_3m) ? stock.perf_3m : null;
  const p1m = typeof stock.perf_m === 'number' && Number.isFinite(stock.perf_m) ? stock.perf_m : null;

  if (py === null && p6m === null && p3m === null && p1m === null) {
    return { mansfieldRs: null, rsBlueDot: false };
  }

  // Ratio of (1 + stock_return) / (1 + bench_return) across horizons vs 52-week average ratio
  const rCurr = 1.0;
  const r1m = p1m !== null ? (1 + p1m / 100) / Math.max(0.1, 1 + bench.perf1m / 100) : 1.0;
  const r3m = p3m !== null ? (1 + p3m / 100) / Math.max(0.1, 1 + bench.perf3m / 100) : r1m;
  const r6m = p6m !== null ? (1 + p6m / 100) / Math.max(0.1, 1 + bench.perf6m / 100) : r3m;
  const r1y = py !== null ? (1 + py / 100) / Math.max(0.1, 1 + bench.perf1y / 100) : r6m;

  // Express historical RP points relative to current RP = 1.0 (i.e. RP(t-k) = 1 / r_k)
  const rpNow = 1.0;
  const rp1mAgo = 1 / Math.max(0.1, r1m);
  const rp3mAgo = 1 / Math.max(0.1, r3m);
  const rp6mAgo = 1 / Math.max(0.1, r6m);
  const rp1yAgo = 1 / Math.max(0.1, r1y);

  const avgRp = (rpNow * 0.25) + (rp1mAgo * 0.20) + (rp3mAgo * 0.20) + (rp6mAgo * 0.20) + (rp1yAgo * 0.15);
  const mansfieldRs = parseFloat((((rpNow / avgRp) - 1) * 100).toFixed(1));

  const hi52 = Number(stock.price_52_week_high) || 0;
  const close = Number(stock.close) || 0;
  const nearHigh = hi52 > 0 && close > 0 ? ((hi52 - close) / hi52) <= 0.05 : false;
  const closeLoc = stock.close_loc ?? 0.7;
  const maxHistoricalRp = Math.max(rpNow, rp1mAgo, rp3mAgo, rp6mAgo, rp1yAgo);

  const rsBlueDot = Boolean(
    mansfieldRs >= 2.0 &&
    rpNow >= maxHistoricalRp * 0.99 &&
    (nearHigh || (p1m !== null && p1m > bench.perf1m + 5)) &&
    closeLoc >= 0.60
  );

  return { mansfieldRs, rsBlueDot };
}

/**
 * Pure helper to compute Technical (30), Momentum (20), and Risk (10) scores on a slice of bars.
 * Used both for current bar evaluation, 5-day velocity (delta_5d), and 30-day real trajectory history.
 */
export function evaluateBarSlicePillarScores(
  bars: Array<{ close: number; high: number; low: number; volume: number; deliveryPct?: number | null }>,
  beta: number | null = null,
  fiftyTwoWeekHighOverride?: number | null
) {
  const closes = bars.map(b => b.close);
  const highs = bars.map(b => b.high);
  const lows = bars.map(b => b.low);
  const volumes = bars.map(b => b.volume || 0);

  const latestClose = closes.length > 0 ? closes[closes.length - 1] : 0;
  const latestHigh = highs.length > 0 ? highs[highs.length - 1] : latestClose;
  const latestLow = lows.length > 0 ? lows[lows.length - 1] : latestClose;
  const latestVol = volumes.length > 0 ? volumes[volumes.length - 1] : 0;
  const closeLocation = latestHigh > latestLow ? (latestClose - latestLow) / (latestHigh - latestLow) : 0.5;

  const technicalChecks: CheckListItem[] = [];
  let technicalScore = 0;

  const ema200 = closes.length >= 200 ? calculateEMA(closes, 200) : [];
  const ema50 = closes.length >= 50 ? calculateEMA(closes, 50) : [];
  const ema20 = closes.length >= 20 ? calculateEMA(closes, 20) : [];
  const currEma200 = ema200.length > 0 ? ema200[ema200.length - 1] : 0;
  const currEma50 = ema50.length > 0 ? ema50[ema50.length - 1] : 0;
  const currEma20 = ema20.length > 0 ? ema20[ema20.length - 1] : 0;

  if (currEma200 > 0 && latestClose > currEma200) {
    technicalChecks.push({ label: `Price above 200 EMA (₹${currEma200.toFixed(1)})`, passed: true, pointsAwarded: 5, maxPoints: 5 });
    technicalScore += 5;
  } else {
    technicalChecks.push({ label: `Price above 200 EMA`, passed: false, pointsAwarded: 0, maxPoints: 5 });
  }

  if (currEma50 > 0 && latestClose > currEma50) {
    technicalChecks.push({ label: `Price above 50 EMA (₹${currEma50.toFixed(1)})`, passed: true, pointsAwarded: 5, maxPoints: 5 });
    technicalScore += 5;
  } else {
    technicalChecks.push({ label: `Price above 50 EMA`, passed: false, pointsAwarded: 0, maxPoints: 5 });
  }

  if (currEma50 > 0 && currEma200 > 0 && currEma50 > currEma200) {
    technicalChecks.push({ label: 'Golden Cross (50 EMA > 200 EMA)', passed: true, pointsAwarded: 4, maxPoints: 4 });
    technicalScore += 4;
  } else {
    technicalChecks.push({ label: 'Golden Cross (50 EMA > 200 EMA)', passed: false, pointsAwarded: 0, maxPoints: 4 });
  }

  let high52 = fiftyTwoWeekHighOverride && fiftyTwoWeekHighOverride > 0 ? fiftyTwoWeekHighOverride : 0;
  if (highs.length > 0) {
    const barHigh52 = Math.max(...highs.slice(-252));
    if (barHigh52 > high52) high52 = barHigh52;
  }
  const distToHigh = (high52 > 0 && latestClose > 0) ? Math.max(0, (high52 - latestClose) / high52) : 1;
  if (distToHigh <= 0.10) {
    technicalChecks.push({ label: `Near 52-Week High (${(distToHigh * 100).toFixed(1)}% away)`, passed: true, pointsAwarded: 4, maxPoints: 4 });
    technicalScore += 4;
  } else {
    technicalChecks.push({ label: `Near 52-Week High (Currently ${(distToHigh * 100).toFixed(1)}% away)`, passed: false, pointsAwarded: 0, maxPoints: 4 });
  }

  if (closes.length > 20) {
    const recentAvg = closes.slice(-5).reduce((a, b) => a + b, 0) / 5;
    const prevAvg = closes.slice(-15, -10).reduce((a, b) => a + b, 0) / 5;
    if (recentAvg > prevAvg && latestClose > closes[closes.length - 10]) {
      technicalChecks.push({ label: 'Higher Highs & Higher Lows Structure', passed: true, pointsAwarded: 3, maxPoints: 3 });
      technicalScore += 3;
    } else {
      technicalChecks.push({ label: 'Higher Highs & Higher Lows Structure', passed: false, pointsAwarded: 0, maxPoints: 3 });
    }
  } else {
    technicalChecks.push({ label: 'Higher Highs & Higher Lows Structure', passed: false, pointsAwarded: 0, maxPoints: 3 });
  }

  let currRsi = 50;
  if (closes.length > 14) {
    const rsiArr = calculateRSI(closes, 14);
    currRsi = rsiArr[rsiArr.length - 1];
    if (currRsi >= 45 && currRsi <= 75) {
      technicalChecks.push({ label: `Healthy Momentum RSI (${currRsi.toFixed(1)})`, passed: true, pointsAwarded: 2, maxPoints: 2 });
      technicalScore += 2;
    } else {
      technicalChecks.push({ label: `Healthy Momentum RSI (RSI: ${currRsi.toFixed(1)})`, passed: false, pointsAwarded: 0, maxPoints: 2 });
    }
  } else {
    technicalChecks.push({ label: 'Healthy Momentum RSI', passed: false, pointsAwarded: 0, maxPoints: 2 });
  }

  let currAdx = 0;
  if (highs.length > 28) {
    const { adx } = calculateADX(highs, lows, closes, 14);
    currAdx = adx[adx.length - 1];
    if (currAdx >= 25) {
      technicalChecks.push({ label: `Strong Trend Strength (ADX: ${currAdx.toFixed(1)})`, passed: true, pointsAwarded: 3, maxPoints: 3 });
      technicalScore += 3;
    } else {
      technicalChecks.push({ label: `Strong Trend Strength (ADX: ${currAdx.toFixed(1)})`, passed: false, pointsAwarded: 0, maxPoints: 3 });
    }
  } else {
    technicalChecks.push({ label: 'Strong Trend Strength (ADX >= 25)', passed: false, pointsAwarded: 0, maxPoints: 3 });
  }

  if (currEma20 > 0 && latestClose > currEma20) {
    technicalChecks.push({ label: `Price Above 20 EMA (₹${currEma20.toFixed(1)})`, passed: true, pointsAwarded: 2, maxPoints: 2 });
    technicalScore += 2;
  } else {
    technicalChecks.push({ label: 'Price Above 20 EMA (Short-Term Trend)', passed: false, pointsAwarded: 0, maxPoints: 2 });
  }

  if (highs.length > 10) {
    const st = calculateSupertrend(highs, lows, closes, 10, 3);
    const currTrend = st.trend[st.trend.length - 1];
    if (currTrend === 1) {
      technicalChecks.push({ label: 'Supertrend Bullish Signal', passed: true, pointsAwarded: 2, maxPoints: 2 });
      technicalScore += 2;
    } else {
      technicalChecks.push({ label: 'Supertrend Bullish Signal', passed: false, pointsAwarded: 0, maxPoints: 2 });
    }
  } else {
    technicalChecks.push({ label: 'Supertrend Bullish Signal', passed: false, pointsAwarded: 0, maxPoints: 2 });
  }

  // === Momentum (Max 20) ===
  const momentumChecks: CheckListItem[] = [];
  let momentumScore = 0;

  const ret1m = closes.length > 20 && closes[closes.length - 21] > 0
    ? (latestClose - closes[closes.length - 21]) / closes[closes.length - 21]
    : 0;
  const ret3m = closes.length > 60 && closes[closes.length - 61] > 0
    ? (latestClose - closes[closes.length - 61]) / closes[closes.length - 61]
    : 0;

  if (ret1m >= 0.10 || ret3m >= 0.20) {
    momentumChecks.push({ label: `Strong Price Velocity (1M: ${(ret1m * 100).toFixed(1)}%, 3M: ${(ret3m * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 4, maxPoints: 4 });
    momentumScore += 4;
  } else if (ret1m >= 0.04 || ret3m >= 0.08) {
    momentumChecks.push({ label: `Moderate Price Velocity (1M: ${(ret1m * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 2, maxPoints: 4 });
    momentumScore += 2;
  } else {
    momentumChecks.push({ label: `Subdued Price Velocity (1M: ${(ret1m * 100).toFixed(1)}%)`, passed: false, pointsAwarded: 0, maxPoints: 4 });
  }

  const volSlice = volumes.slice(-20);
  const avgVol = volSlice.length > 0 ? volSlice.reduce((a, b) => a + b, 0) / volSlice.length : 0;
  const volRatio = avgVol > 0 ? latestVol / avgVol : 0;

  if (volRatio >= 2.5) {
    momentumChecks.push({ label: `Exceptional Volume Expansion (${volRatio.toFixed(1)}x 20D avg)`, passed: true, pointsAwarded: 4, maxPoints: 4 });
    momentumScore += 4;
  } else if (volRatio >= 1.5) {
    momentumChecks.push({ label: `Moderate Volume Expansion (${volRatio.toFixed(1)}x 20D avg)`, passed: true, pointsAwarded: 2, maxPoints: 4 });
    momentumScore += 2;
  } else {
    momentumChecks.push({ label: `Normal Volume Participation (${volRatio.toFixed(1)}x avg)`, passed: false, pointsAwarded: 0, maxPoints: 4 });
  }

  if (distToHigh <= 0.05) {
    momentumChecks.push({ label: `Within 5% of 52-Week High (${((1 - distToHigh) * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 4, maxPoints: 4 });
    momentumScore += 4;
  } else if (distToHigh <= 0.15) {
    momentumChecks.push({ label: `Within 15% of 52-Week High (${((1 - distToHigh) * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 2, maxPoints: 4 });
    momentumScore += 2;
  } else {
    momentumChecks.push({ label: `Below 52-Week High Zone (>15% off high)`, passed: false, pointsAwarded: 0, maxPoints: 4 });
  }

  if (ret1m > (ret3m / 3) && ret1m > 0.05) {
    momentumChecks.push({ label: `Momentum Acceleration (1M: +${(ret1m * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 4, maxPoints: 4 });
    momentumScore += 4;
  } else {
    momentumChecks.push({ label: 'Momentum Acceleration', passed: false, pointsAwarded: 0, maxPoints: 4 });
  }

  if (closes.length > 20 && latestClose >= Math.max(...closes.slice(-20, -1))) {
    momentumChecks.push({ label: 'Fresh 20-Day High Breakout', passed: true, pointsAwarded: 2, maxPoints: 2 });
    momentumScore += 2;
  } else {
    momentumChecks.push({ label: 'Fresh 20-Day High Breakout', passed: false, pointsAwarded: 0, maxPoints: 2 });
  }

  let tightBasePassed = false;
  if (highs.length >= 10 && lows.length >= 10) {
    const high10 = Math.max(...highs.slice(-10));
    const low10 = Math.min(...lows.slice(-10));
    const range10 = low10 > 0 ? (high10 - low10) / low10 : 1;
    if (range10 <= 0.10) tightBasePassed = true;
  }
  if (tightBasePassed) {
    momentumChecks.push({ label: 'Tight Volatility Consolidation Base (<10% Range)', passed: true, pointsAwarded: 2, maxPoints: 2 });
    momentumScore += 2;
  } else {
    momentumChecks.push({ label: 'Tight Volatility Consolidation Base', passed: false, pointsAwarded: 0, maxPoints: 2 });
  }

  // === Risk & Liquidity (Max 10) ===
  const riskChecks: CheckListItem[] = [];
  let riskScore = 0;

  const dailyTurnoverCr = (latestClose * avgVol) / 10000000;
  if (dailyTurnoverCr >= 10.0) {
    riskChecks.push({ label: `High Rupee Liquidity (₹${dailyTurnoverCr.toFixed(1)} Cr/day)`, passed: true, pointsAwarded: 3, maxPoints: 3 });
    riskScore += 3;
  } else if (dailyTurnoverCr >= 2.0) {
    riskChecks.push({ label: `Moderate Rupee Liquidity (₹${dailyTurnoverCr.toFixed(1)} Cr/day)`, passed: true, pointsAwarded: 2, maxPoints: 3 });
    riskScore += 2;
  } else {
    riskChecks.push({ label: `Low Rupee Liquidity (₹${dailyTurnoverCr.toFixed(2)} Cr/day)`, passed: false, pointsAwarded: 0, maxPoints: 3 });
  }

  if (volRatio >= 1.5) {
    riskChecks.push({ label: `Strong Volume Participation (${volRatio.toFixed(1)}x avg)`, passed: true, pointsAwarded: 3, maxPoints: 3 });
    riskScore += 3;
  } else {
    riskChecks.push({ label: `Volume Participation (${volRatio.toFixed(1)}x avg)`, passed: false, pointsAwarded: 0, maxPoints: 3 });
  }

  let atrPct = 5.0;
  if (closes.length > 14) {
    const recentRanges = highs.slice(-14).map((h, idx) => {
      const c = closes[closes.length - 14 + idx];
      return c > 0 ? (h - lows[lows.length - 14 + idx]) / c : 0.05;
    });
    atrPct = (recentRanges.reduce((a, b) => a + b, 0) / 14) * 100;
  }

  if (atrPct <= 4.5) {
    riskChecks.push({ label: `Controlled Daily Volatility (Avg Range: ${atrPct.toFixed(1)}%)`, passed: true, pointsAwarded: 2, maxPoints: 2 });
    riskScore += 2;
  } else {
    riskChecks.push({ label: `Elevated Daily Volatility (Avg Range: ${atrPct.toFixed(1)}%)`, passed: false, pointsAwarded: 0, maxPoints: 2 });
  }

  if (beta !== null && beta !== undefined && Number.isFinite(beta)) {
    if (beta <= 1.2) {
      riskChecks.push({ label: `Low Market Beta Risk (${beta.toFixed(2)})`, passed: true, pointsAwarded: 2, maxPoints: 2 });
      riskScore += 2;
    } else if (beta <= 1.5) {
      riskChecks.push({ label: `Moderate Market Beta Risk (${beta.toFixed(2)})`, passed: true, pointsAwarded: 1, maxPoints: 2 });
      riskScore += 1;
    } else {
      riskChecks.push({ label: `High Market Beta Risk (${beta.toFixed(2)})`, passed: false, pointsAwarded: 0, maxPoints: 2 });
    }
  } else {
    // When beta is unreported by Yahoo Finance, evaluate 20-day return standard deviation
    if (atrPct <= 3.5) {
      riskChecks.push({ label: `Low Historical Return Volatility (${atrPct.toFixed(1)}% spread)`, passed: true, pointsAwarded: 2, maxPoints: 2 });
      riskScore += 2;
    } else if (atrPct <= 5.0) {
      riskChecks.push({ label: `Moderate Historical Return Volatility (${atrPct.toFixed(1)}% spread)`, passed: true, pointsAwarded: 1, maxPoints: 2 });
      riskScore += 1;
    } else {
      riskChecks.push({ label: `High Historical Return Volatility (${atrPct.toFixed(1)}% spread)`, passed: false, pointsAwarded: 0, maxPoints: 2 });
    }
  }

  technicalScore = Math.min(30, technicalScore);
  momentumScore = Math.min(20, momentumScore);
  riskScore = Math.min(10, riskScore);

  const swingScore = Math.min(100, Math.round(technicalScore * (45 / 30) + momentumScore * (45 / 20) + riskScore * (10 / 10)));

  return {
    technicalScore,
    momentumScore,
    riskScore,
    swingScore,
    technicalChecks,
    momentumChecks,
    riskChecks,
    latestClose,
    latestHigh,
    latestLow,
    latestVol,
    closeLocation: parseFloat(closeLocation.toFixed(2)),
    volRatio,
    avgVol,
    currRsi,
    currAdx,
  };
}

function toIstYmd(d: Date): string {
  return new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().split('T')[0];
}

export async function calculateMcsEngine(
  symbol: string,
  exchange: string,
  mapSymbolForYf: (sym: string) => string,
  targetTradeDate?: string
) {
  const normSym = symbol.replace('NSE:', '').replace('BSE:', '').replace('.NS', '').replace('.BO', '').trim().toUpperCase();
  const ticker = exchange === 'NSE' ? mapSymbolForYf(normSym) : `${normSym}.BO`;

  let quote: any = {};
  let summary: any = {};
  let screenerData: any = null;

  // 1. Load local DailyBar history first (most recent 300 sessions with real exchange deliveryPct)
  const dbBarsPromise = prisma.dailyBar.findMany({
    where: { symbol: normSym },
    orderBy: { tradeDate: 'desc' },
    take: 300,
  }).catch(() => []);

  const [dbBars, qRes, sRes, fRes, bench] = await Promise.all([
    dbBarsPromise,
    yahooFinance.quote(ticker, {}, { validateResult: false }).catch(() => null),
    yahooFinance.quoteSummary(ticker, { modules: ['defaultKeyStatistics', 'financialData', 'summaryDetail', 'price'] }, { validateResult: false }).catch(() => null),
    getCompanyFundamentals(normSym).catch(() => null),
    getBenchmarkSeries(),
  ]);

  if (qRes) quote = qRes;
  if (sRes) summary = sRes;
  if (fRes && !fRes.error) screenerData = fRes;

  // Merge DB bars with latest Yahoo quote & chart bars when DB has fewer than 200 bars or is missing recent sessions
  const barsByDate = new Map<string, { tradeDate: string; open: number; high: number; low: number; close: number; volume: number; deliveryPct: number | null }>();
  let latestDbDate = '';
  for (const b of dbBars) {
    if (b && b.close > 0 && b.high > 0 && b.low > 0) {
      barsByDate.set(b.tradeDate, {
        tradeDate: b.tradeDate,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume || 0,
        deliveryPct: b.deliveryPct ?? null,
      });
      if (b.tradeDate > latestDbDate) latestDbDate = b.tradeDate;
    }
  }

  const targetDate = targetTradeDate || toIstYmd(new Date());

  // Fast path: merge today's/latest session candle from the already-fetched Yahoo Finance quote (no extra network call)
  if (
    quote &&
    quote.regularMarketTime &&
    typeof quote.regularMarketPrice === 'number' &&
    Number.isFinite(quote.regularMarketPrice) &&
    quote.regularMarketPrice > 0
  ) {
    const qTime = new Date(quote.regularMarketTime);
    if (!Number.isNaN(qTime.getTime())) {
      const qDate = toIstYmd(qTime);
      const qClose = quote.regularMarketPrice;
      const qOpen = (typeof quote.regularMarketOpen === 'number' && quote.regularMarketOpen > 0) ? quote.regularMarketOpen : qClose;
      const qHigh = Math.max(qClose, qOpen, (typeof quote.regularMarketDayHigh === 'number' && quote.regularMarketDayHigh > 0) ? quote.regularMarketDayHigh : qClose);
      const qLow = Math.min(qClose, qOpen, (typeof quote.regularMarketDayLow === 'number' && quote.regularMarketDayLow > 0) ? quote.regularMarketDayLow : qClose);
      const qVol = (typeof quote.regularMarketVolume === 'number' && Number.isFinite(quote.regularMarketVolume) && quote.regularMarketVolume >= 0) ? quote.regularMarketVolume : 0;
      if (qDate <= targetDate && qVol > 0 && qHigh > 0 && qLow > 0 && !barsByDate.has(qDate)) {
        barsByDate.set(qDate, {
          tradeDate: qDate,
          open: qOpen,
          high: qHigh,
          low: qLow,
          close: qClose,
          volume: qVol,
          deliveryPct: null,
        });
      }
    }
  }

  const needsFullHistory = barsByDate.size < 200;
  const dbGapDays = latestDbDate
    ? Math.round((new Date(`${targetDate}T00:00:00Z`).getTime() - new Date(`${latestDbDate}T00:00:00Z`).getTime()) / 86400000)
    : 999;
  const needsRecentChart = !needsFullHistory && (
    !barsByDate.has(targetDate) && latestDbDate < targetDate || dbGapDays > 4
  );

  if (needsFullHistory || needsRecentChart) {
    try {
      const endDate = new Date();
      const startDate = new Date();
      if (needsFullHistory) {
        startDate.setMonth(startDate.getMonth() - 14);
      } else {
        startDate.setDate(startDate.getDate() - Math.min(35, Math.max(14, dbGapDays + 5)));
      }
      const chartData = await yahooFinance.chart(ticker, { period1: startDate, period2: endDate, interval: '1d' });
      if (chartData && Array.isArray(chartData.quotes)) {
        for (const q of chartData.quotes) {
          if (q && q.date && q.close != null && q.high != null && q.low != null && q.close > 0) {
            const dStr = toIstYmd(new Date(q.date));
            if (dStr <= targetDate && !barsByDate.has(dStr)) {
              barsByDate.set(dStr, {
                tradeDate: dStr,
                open: q.open ?? q.close,
                high: q.high,
                low: q.low,
                close: q.close,
                volume: q.volume || 0,
                deliveryPct: null,
              });
            }
          }
        }
      }
    } catch {
      // Fallback to dbBars/quote already in barsByDate
    }
  }

  const history = Array.from(barsByDate.values()).sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));

  const fin = summary?.financialData || {};
  const stats = summary?.defaultKeyStatistics || {};
  const rawBeta = typeof stats?.beta === 'number' && Number.isFinite(stats.beta) ? stats.beta : null;

  const evalCurr = evaluateBarSlicePillarScores(
    history,
    rawBeta,
    quote?.fiftyTwoWeekHigh ?? screenerData?.ratios?.high_52w ?? null
  );

  const {
    technicalScore,
    momentumScore,
    riskScore,
    swingScore,
    technicalChecks,
    momentumChecks,
    riskChecks,
    latestClose,
    latestHigh,
    latestLow,
    latestVol,
    closeLocation,
    volRatio,
    currRsi,
    currAdx,
  } = evalCurr;

  // === 2. Fundamental (Max 25) ===
  const fundamentalChecks: CheckListItem[] = [];
  let fundamentalScore = 0;

  let pe: number | null = summary?.summaryDetail?.trailingPE ?? null;
  let roe: number | null = typeof fin?.returnOnEquity === 'number' ? fin.returnOnEquity : null;
  let roce: number | null = null;
  let deRatio: number | null = typeof fin?.debtToEquity === 'number' ? fin.debtToEquity / 100 : null;
  let promHolding: number | null = typeof stats?.heldPercentInsiders === 'number' ? stats.heldPercentInsiders : null;
  let instPct: number | null = typeof stats?.heldPercentInstitutions === 'number' ? stats.heldPercentInstitutions : null;
  let fiiDiiDelta: number | null = null;
  let latestSh: any = null;

  if (screenerData && (screenerData.ratios || (screenerData.quarters && screenerData.quarters.length > 0))) {
    const ratios = screenerData.ratios || {};
    const derived = screenerData.derived_metrics || {};
    const latestQtr = (screenerData.quarters && screenerData.quarters.length > 0)
      ? screenerData.quarters[screenerData.quarters.length - 1]
      : null;
    latestSh = (screenerData.shareholding && screenerData.shareholding.length > 0)
      ? screenerData.shareholding[screenerData.shareholding.length - 1]
      : null;
    const balanceSheet = screenerData.balance_sheet || {};

    const profitGrowthYoY = derived.latest_net_profit_yoy_pct ?? latestQtr?.profit_growth_yoy_pct ?? null;
    const salesGrowthYoY = derived.latest_sales_yoy_pct ?? latestQtr?.sales_growth_yoy_pct ?? null;
    if (derived.debt_to_equity !== undefined && derived.debt_to_equity !== null) {
      deRatio = derived.debt_to_equity;
    } else if (balanceSheet.debt_to_equity !== undefined && balanceSheet.debt_to_equity !== null) {
      deRatio = balanceSheet.debt_to_equity;
    } else if (ratios.debt_to_equity !== undefined && ratios.debt_to_equity !== null) {
      deRatio = ratios.debt_to_equity;
    }

    if (ratios.stock_pe !== undefined && ratios.stock_pe !== null) pe = ratios.stock_pe;
    else if (ratios.pe !== undefined && ratios.pe !== null) pe = ratios.pe;

    if (ratios.roe_pct !== undefined && ratios.roe_pct !== null) roe = ratios.roe_pct / 100;
    if (ratios.roce_pct !== undefined && ratios.roce_pct !== null) roce = ratios.roce_pct;

    const opm = derived.latest_opm_pct ?? latestQtr?.opm_pct ?? null;
    const marginExp = derived.margin_expansion_yoy ?? latestQtr?.margin_expansion_yoy ?? null;
    const consecutiveQtrs = derived.consecutive_profit_growth_quarters || 0;

    // 1. Profit Growth YoY (Max 5 pts)
    if (profitGrowthYoY !== null && profitGrowthYoY >= 25) {
      fundamentalChecks.push({ label: `Exceptional Profit Growth (+${profitGrowthYoY.toFixed(1)}% YoY)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (profitGrowthYoY !== null && profitGrowthYoY >= 15) {
      fundamentalChecks.push({ label: `Strong Profit Growth (+${profitGrowthYoY.toFixed(1)}% YoY)`, passed: true, pointsAwarded: 4, maxPoints: 5 });
      fundamentalScore += 4;
    } else if (profitGrowthYoY !== null && profitGrowthYoY > 0) {
      fundamentalChecks.push({ label: `Moderate Profit Growth (+${profitGrowthYoY.toFixed(1)}% YoY)`, passed: true, pointsAwarded: 2, maxPoints: 5 });
      fundamentalScore += 2;
    } else {
      fundamentalChecks.push({ label: `Profit Growth Flat/Negative (${profitGrowthYoY !== null ? profitGrowthYoY.toFixed(1) + '%' : 'Unreported'})`, passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    // 2. Revenue / Sales Growth YoY (Max 5 pts)
    if (salesGrowthYoY !== null && salesGrowthYoY >= 20) {
      fundamentalChecks.push({ label: `Strong Revenue Expansion (+${salesGrowthYoY.toFixed(1)}% YoY)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (salesGrowthYoY !== null && salesGrowthYoY >= 10) {
      fundamentalChecks.push({ label: `Moderate Revenue Growth (+${salesGrowthYoY.toFixed(1)}% YoY)`, passed: true, pointsAwarded: 3, maxPoints: 5 });
      fundamentalScore += 3;
    } else if (salesGrowthYoY !== null && salesGrowthYoY > 0) {
      fundamentalChecks.push({ label: `Positive Sales Growth (+${salesGrowthYoY.toFixed(1)}% YoY)`, passed: true, pointsAwarded: 1, maxPoints: 5 });
      fundamentalScore += 1;
    } else {
      fundamentalChecks.push({ label: `Revenue Growth Flat/Negative (${salesGrowthYoY !== null ? salesGrowthYoY.toFixed(1) + '%' : 'Unreported'})`, passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    // 3. Capital Efficiency - ROCE & ROE (Max 5 pts)
    const roceVal = ratios.roce_pct ?? roce;
    const roeVal = ratios.roe_pct ?? (roe !== null ? Math.round(roe * 1000) / 10 : null);
    if ((roceVal !== null && roceVal >= 20) || (roeVal !== null && roeVal >= 20)) {
      fundamentalChecks.push({ label: `High Capital Return (ROCE: ${roceVal ?? '—'}%, ROE: ${roeVal ?? '—'}%)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if ((roceVal !== null && roceVal >= 12) || (roeVal !== null && roeVal >= 12)) {
      fundamentalChecks.push({ label: `Healthy Return on Capital (ROCE: ${roceVal ?? '—'}%, ROE: ${roeVal ?? '—'}%)`, passed: true, pointsAwarded: 3, maxPoints: 5 });
      fundamentalScore += 3;
    } else {
      fundamentalChecks.push({ label: `Subdued Capital Return (ROCE: ${roceVal ?? '—'}%, ROE: ${roeVal ?? '—'}%)`, passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    // 4. Debt-to-Equity & Balance Sheet Strength (Max 5 pts)
    if (deRatio !== null && deRatio <= 0.3) {
      fundamentalChecks.push({ label: `Clean Balance Sheet (D/E: ${deRatio.toFixed(2)})`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (deRatio !== null && deRatio <= 0.8) {
      fundamentalChecks.push({ label: `Moderate Leverage (D/E: ${deRatio.toFixed(2)})`, passed: true, pointsAwarded: 3, maxPoints: 5 });
      fundamentalScore += 3;
    } else {
      fundamentalChecks.push({ label: `Elevated or Unreported Leverage (D/E: ${deRatio !== null ? deRatio.toFixed(2) : '—'})`, passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    // 5. Margin Expansion or Consecutive Earnings Acceleration (Max 5 pts)
    if (marginExp !== null && marginExp > 0) {
      fundamentalChecks.push({ label: `Expanding Operating Margins (+${marginExp}% YoY to ${opm ?? '—'}% OPM)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (consecutiveQtrs >= 3) {
      fundamentalChecks.push({ label: `Consecutive Earnings Acceleration (${consecutiveQtrs} Quarters)`, passed: true, pointsAwarded: 4, maxPoints: 5 });
      fundamentalScore += 4;
    } else if (opm !== null && opm >= 15) {
      fundamentalChecks.push({ label: `Healthy Operating Margins (${opm}% OPM)`, passed: true, pointsAwarded: 3, maxPoints: 5 });
      fundamentalScore += 3;
    } else {
      fundamentalChecks.push({ label: `Operating Margins (${opm !== null ? opm + '%' : '—'})`, passed: false, pointsAwarded: 0, maxPoints: 5 });
    }
  } else {
    // Yahoo Finance fundamental summary when Screener.in is unreachable
    const revGrowth = typeof fin?.revenueGrowth === 'number' ? fin.revenueGrowth : null;
    const profitGrowth = typeof fin?.earningsGrowth === 'number' ? fin.earningsGrowth : null;
    const yfDeRatio = typeof fin?.debtToEquity === 'number' ? fin.debtToEquity : null;
    const opCashflow = typeof fin?.operatingCashflow === 'number' ? fin.operatingCashflow : null;

    if (revGrowth !== null && revGrowth >= 0.15) {
      fundamentalChecks.push({ label: `Strong Revenue Growth (${(revGrowth * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (revGrowth !== null && revGrowth > 0) {
      fundamentalChecks.push({ label: `Moderate Revenue Growth (${(revGrowth * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 3, maxPoints: 5 });
      fundamentalScore += 3;
    } else {
      fundamentalChecks.push({ label: 'Revenue Growth Flat/Unreported', passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    if (profitGrowth !== null && profitGrowth >= 0.15) {
      fundamentalChecks.push({ label: `Strong Profit Growth (${(profitGrowth * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (profitGrowth !== null && profitGrowth > 0) {
      fundamentalChecks.push({ label: `Moderate Profit Growth (${(profitGrowth * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 2, maxPoints: 5 });
      fundamentalScore += 2;
    } else {
      fundamentalChecks.push({ label: 'Profit Growth Flat/Unreported', passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    if (yfDeRatio !== null && yfDeRatio < 50) {
      fundamentalChecks.push({ label: `Low Debt (D/E: ${(yfDeRatio / 100).toFixed(2)})`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (yfDeRatio !== null && yfDeRatio < 100) {
      fundamentalChecks.push({ label: `Moderate Debt (D/E: ${(yfDeRatio / 100).toFixed(2)})`, passed: true, pointsAwarded: 3, maxPoints: 5 });
      fundamentalScore += 3;
    } else {
      fundamentalChecks.push({ label: 'Elevated Debt or Unreported', passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    if (opCashflow !== null && opCashflow > 0) {
      fundamentalChecks.push({ label: 'Positive Operating Cash Flow', passed: true, pointsAwarded: 3, maxPoints: 3 });
      fundamentalScore += 3;
    } else {
      fundamentalChecks.push({ label: 'Positive Operating Cash Flow', passed: false, pointsAwarded: 0, maxPoints: 3 });
    }

    if (promHolding !== null && promHolding >= 0.50) {
      fundamentalChecks.push({ label: `High Promoter Holding (${(promHolding * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
      fundamentalScore += 5;
    } else if (promHolding !== null && promHolding >= 0.35) {
      fundamentalChecks.push({ label: `Moderate Promoter Holding (${(promHolding * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 3, maxPoints: 5 });
      fundamentalScore += 3;
    } else {
      fundamentalChecks.push({ label: 'Low/Unreported Promoter Holding', passed: false, pointsAwarded: 0, maxPoints: 5 });
    }

    if (roe !== null && roe >= 0.15) {
      fundamentalChecks.push({ label: `High ROE (${(roe * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 2, maxPoints: 2 });
      fundamentalScore += 2;
    } else if (roe !== null && roe >= 0.10) {
      fundamentalChecks.push({ label: `Moderate ROE (${(roe * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 1, maxPoints: 2 });
      fundamentalScore += 1;
    } else {
      fundamentalChecks.push({ label: 'Low/Unreported ROE (<10%)', passed: false, pointsAwarded: 0, maxPoints: 2 });
    }
  }

  // === 4. Institutional (Max 15) ===
  const institutionalChecks: CheckListItem[] = [];
  let institutionalScore = 0;

  if (screenerData && screenerData.shareholding && screenerData.shareholding.length > 0) {
    latestSh = screenerData.shareholding[screenerData.shareholding.length - 1];
    if (latestSh.promoters_pct !== null && latestSh.promoters_pct !== undefined) {
      promHolding = latestSh.promoters_pct / 100;
    }
    if (latestSh.institutional_total_pct !== null && latestSh.institutional_total_pct !== undefined) {
      instPct = latestSh.institutional_total_pct / 100;
    }
    fiiDiiDelta = latestSh.institutional_change_qoq ?? null;
  }

  // 1. Institutional Ownership & Accumulation (Max 5 pts)
  if (fiiDiiDelta !== null && fiiDiiDelta >= 0.3) {
    institutionalChecks.push({ label: `Institutional Accumulation Surge (+${fiiDiiDelta.toFixed(2)}% QoQ to ${instPct !== null ? (instPct * 100).toFixed(1) + '%' : '—'})`, passed: true, pointsAwarded: 5, maxPoints: 5 });
    institutionalScore += 5;
  } else if (instPct !== null && instPct >= 0.20) {
    institutionalChecks.push({ label: `Strong Institutional Backing (${(instPct * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
    institutionalScore += 5;
  } else if (instPct !== null && instPct >= 0.10) {
    institutionalChecks.push({ label: `Moderate Institutional Presence (${(instPct * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 3, maxPoints: 5 });
    institutionalScore += 3;
  } else {
    institutionalChecks.push({ label: `Institutional Holding (${instPct !== null ? (instPct * 100).toFixed(1) + '%' : 'Unreported'})`, passed: false, pointsAwarded: 0, maxPoints: 5 });
  }

  // 2. Promoter Skin In The Game (Max 5 pts)
  if (promHolding !== null && promHolding >= 0.50) {
    institutionalChecks.push({ label: `High Promoter Equity Control (${(promHolding * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 5, maxPoints: 5 });
    institutionalScore += 5;
  } else if (promHolding !== null && promHolding >= 0.35) {
    institutionalChecks.push({ label: `Moderate Promoter Equity Control (${(promHolding * 100).toFixed(1)}%)`, passed: true, pointsAwarded: 3, maxPoints: 5 });
    institutionalScore += 3;
  } else {
    institutionalChecks.push({ label: `Promoter Equity Control (${promHolding !== null ? (promHolding * 100).toFixed(1) + '%' : 'Unreported'})`, passed: false, pointsAwarded: 0, maxPoints: 5 });
  }

  // 3. Institutional Delivery & Volume Accumulation Signal (Max 3 pts)
  const latestDeliveryPct = history.length > 0 ? history[history.length - 1].deliveryPct : null;
  const recentDeliveryBars = history.slice(-5).filter(b => b.deliveryPct !== null && b.deliveryPct !== undefined && b.deliveryPct > 0);
  const avgDeliveryPct = recentDeliveryBars.length > 0
    ? recentDeliveryBars.reduce((acc, b) => acc + (b.deliveryPct || 0), 0) / recentDeliveryBars.length
    : null;

  if ((volRatio >= 1.5 && history.length >= 2 && latestClose > history[history.length - 2].close) || (avgDeliveryPct !== null && avgDeliveryPct >= 55)) {
    const delivNote = latestDeliveryPct !== null ? ` (Deliv: ${latestDeliveryPct.toFixed(1)}%)` : '';
    institutionalChecks.push({ label: `Institutional Accumulation Volume/Delivery Signal${delivNote}`, passed: true, pointsAwarded: 3, maxPoints: 3 });
    institutionalScore += 3;
  } else {
    const delivNote = latestDeliveryPct !== null ? ` (Deliv: ${latestDeliveryPct.toFixed(1)}%)` : '';
    institutionalChecks.push({ label: `Institutional Accumulation Volume Signal${delivNote}`, passed: false, pointsAwarded: 0, maxPoints: 3 });
  }

  // 4. Significant Daily Turnover (> ₹15 Cr) (Max 2 pts)
  const dailyTurnoverRs = latestClose * latestVol;
  if (dailyTurnoverRs >= 150000000) {
    institutionalChecks.push({ label: `Significant Daily Turnover (₹${(dailyTurnoverRs / 10000000).toFixed(1)} Cr)`, passed: true, pointsAwarded: 2, maxPoints: 2 });
    institutionalScore += 2;
  } else {
    institutionalChecks.push({ label: `Daily Turnover (₹${(dailyTurnoverRs / 10000000).toFixed(2)} Cr < ₹15 Cr)`, passed: false, pointsAwarded: 0, maxPoints: 2 });
  }

  fundamentalScore = Math.min(25, fundamentalScore);
  institutionalScore = Math.min(15, institutionalScore);

  const totalScore = technicalScore + fundamentalScore + momentumScore + institutionalScore + riskScore;

  // Compute real 5-day score velocity (delta_5d) by comparing current score vs 5 trading sessions ago on real bars
  let delta5d = 0;
  if (history.length >= 26) {
    const prevSlice = history.slice(0, history.length - 5);
    const evalPrev5d = evaluateBarSlicePillarScores(prevSlice, rawBeta, null);
    const prevTotal = evalPrev5d.technicalScore + fundamentalScore + evalPrev5d.momentumScore + institutionalScore + evalPrev5d.riskScore;
    delta5d = totalScore - prevTotal;
  }

  // Compute real Mansfield RS & RS Blue Dot from daily bars vs Benchmark
  const { mansfieldRs, rsBlueDot } = computeRealMansfieldRsFromBars(history, bench);

  let confidence = 'LOW';
  if (totalScore >= 72) confidence = 'HIGH';
  else if (totalScore >= 55) confidence = 'MEDIUM';

  const badges: string[] = [];
  if (rsBlueDot) badges.push('🔵 RS Leader');
  if (totalScore >= 85) badges.push('🏆 Elite Momentum');
  if (totalScore >= 80 && institutionalScore >= 12) badges.push('👑 Market Leader');
  if (fundamentalScore >= 20 && riskScore >= 8) badges.push('💎 High Quality');
  if (momentumScore >= 15) badges.push('🔥 High Relative Strength');
  if (institutionalScore >= 12) badges.push('💰 Smart Money');
  if (fundamentalScore >= 18) badges.push('📈 Earnings Winner');
  if (technicalScore >= 24) badges.push('📈 Trend Aligned');
  if (momentumScore >= 16) badges.push('🚀 Fresh Breakout');
  if (closeLocation >= 0.85) badges.push('⚡ High Close');

  if (badges.length === 0) {
    if (confidence === 'HIGH') badges.push('🔥 High Momentum');
    else if (confidence === 'MEDIUM') badges.push('⚡ Active Trend');
    else badges.push('Neutral');
  }

  const latestTradeDate = history.length > 0 ? history[history.length - 1].tradeDate : new Date().toISOString().split('T')[0];

  const checklistDataObj = {
    Technical: { score: technicalScore, max: 30, checks: technicalChecks },
    Fundamental: { score: fundamentalScore, max: 25, checks: fundamentalChecks },
    Momentum: { score: momentumScore, max: 20, checks: momentumChecks },
    Institutional: { score: institutionalScore, max: 15, checks: institutionalChecks },
    RiskLiquidity: { score: riskScore, max: 10, checks: riskChecks },
  };

  return {
    symbol: normSym,
    exchange,
    date: latestTradeDate,
    total_score: totalScore,
    technical_score: technicalScore,
    fundamental_score: fundamentalScore,
    momentum_score: momentumScore,
    institutional_score: institutionalScore,
    risk_liquidity_score: riskScore,
    swing_score: swingScore,
    delta_5d: delta5d,
    mansfield_rs: mansfieldRs,
    rs_blue_dot: rsBlueDot,
    confidence,
    badges,
    close_loc: closeLocation,
    day_range_pct: Math.round(closeLocation * 100),
    high: latestHigh,
    low: latestLow,
    close: latestClose,
    volume: latestVol,
    checklistData: JSON.stringify(checklistDataObj),
    checklistObj: checklistDataObj,
    technical_details: {
      rsi: typeof currRsi === 'number' && Number.isFinite(currRsi) ? Math.round(currRsi * 10) / 10 : null,
      adx: typeof currAdx === 'number' && Number.isFinite(currAdx) ? Math.round(currAdx * 10) / 10 : null,
    },
    fundamental_details: {
      pe: typeof pe === 'number' && Number.isFinite(pe) ? Math.round(pe * 100) / 100 : null,
      roe: screenerData?.ratios?.roe_pct ?? (typeof roe === 'number' && Number.isFinite(roe) ? Math.round(roe * 1000) / 10 : null),
      roce: screenerData?.ratios?.roce_pct ?? roce ?? null,
      de: deRatio !== undefined && deRatio !== null && Number.isFinite(deRatio) ? Math.round(deRatio * 100) / 100 : null,
      market_cap_cr: screenerData?.ratios?.market_cap_cr ?? null,
      sales_growth_yoy: screenerData?.derived_metrics?.latest_sales_yoy_pct ?? null,
      profit_growth_yoy: screenerData?.derived_metrics?.latest_net_profit_yoy_pct ?? null,
      opm: screenerData?.derived_metrics?.latest_opm_pct ?? null,
      margin_expansion_yoy: screenerData?.derived_metrics?.margin_expansion_yoy ?? null,
      consecutive_quarters: screenerData?.derived_metrics?.consecutive_profit_growth_quarters ?? 0,
    },
    momentum_details: { trend: currAdx >= 25 ? 'Up' : 'Neutral' },
    institutional_details: {
      instPct: typeof instPct === 'number' && Number.isFinite(instPct) ? Math.round(instPct * 1000) / 10 : null,
      promoterPct: promHolding !== undefined && promHolding !== null && Number.isFinite(promHolding) ? Math.round(promHolding * 1000) / 10 : null,
      fiiPct: latestSh?.fiis_pct ?? latestSh?.fii_pct ?? null,
      diiPct: latestSh?.diis_pct ?? latestSh?.dii_pct ?? null,
      fiiDiiDelta: fiiDiiDelta !== null && Number.isFinite(fiiDiiDelta) ? Math.round(fiiDiiDelta * 100) / 100 : null,
    },
    risk_details: { beta: rawBeta !== null ? Math.round(rawBeta * 100) / 100 : null },
    fundamentals_data: screenerData,
  };
}
