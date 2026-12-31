export type WeinsteinStageNum = 1 | 2 | 3 | 4;
export type WeinsteinSubStage = '1A' | '1B' | '1->2' | '2A' | '2B' | '3A' | '4';

export interface StageAnalysisStock {
  s: string;            // Symbol
  n: string;            // Company name
  sec: string;          // Sector
  ind: string;          // Industry
  p: number;            // Close price
  d1: number | null;    // 1D %
  w1: number | null;    // 1W %
  m1: number | null;    // 1M %
  m3: number | null;    // 3M %
  mc: number;           // Market Cap (Cr)
  tv: number;           // Turnover (Cr)
  rv: number | null;    // RVOL
  st: WeinsteinStageNum;// Core Weinstein Stage (1, 2, 3, 4)
  sub: WeinsteinSubStage;// Granular sub-stage ('1A','1B','1->2','2A','2B','3A','4')
  bo: boolean;          // Fresh Stage 1 -> 2 breakout flag
  bSc: number;          // Breakout / Stage conviction score (0-100)
  v200: number | null;  // % vs 200-DMA
  v50: number | null;   // % vs 50-DMA
  f52h: number | null;  // % from 52W High (<= 0)
  slp: number | null;   // Long-term MA slope proxy (EMA200 vs SMA200 %)
  mcs: number | null;   // MCS Score
  bs: boolean;          // Bull Snort active
  myb: boolean;         // MYB breakout active
  ep: boolean;          // EP setup active
  wl: boolean;          // Watchlist member
  cc: number;           // Confluence engine count (BS + MYB + MCS>=65 + EP)
  n50: boolean;         // Nifty 50 constituent
  n500: boolean;        // Nifty 500 constituent
}

export interface StageClassificationInput {
  close: number;
  sma50: number | null;
  sma200: number | null;
  ema200: number | null;
  hi52: number | null;
  lo52: number | null;
  d1: number | null;
  w1: number | null;
  m1: number | null;
  m3: number | null;
  m6: number | null;
  y1: number | null;
  rvol: number | null;
  mcs: number | null;
  isBullSnort: boolean;
  isMyb: boolean;
  isEp: boolean;
  // Optional short-history / IPO refinements (used when sma200 or sma50 is unavailable)
  sma10?: number | null;
  sma20?: number | null;
  sma50SlopePct?: number | null;
  retSinceListing?: number | null;
}

export interface StageClassificationResult {
  stage: WeinsteinStageNum;
  subStage: WeinsteinSubStage;
  isFreshBreakout: boolean;
  breakoutScore: number;
  pctVs200: number | null;
  pctVs50: number | null;
  pctFrom52wHigh: number | null;
  slopeProxyPct: number | null;
}

function roundNum(v: number | null, digits = 2): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

export function classifyWeinsteinStage(inp: StageClassificationInput): StageClassificationResult {
  const close = inp.close;
  const sma50 = inp.sma50 && inp.sma50 > 0 ? inp.sma50 : null;
  const sma200 = inp.sma200 && inp.sma200 > 0 ? inp.sma200 : null;
  const ema200 = inp.ema200 && inp.ema200 > 0 ? inp.ema200 : null;
  const hi52 = inp.hi52 && inp.hi52 > 0 ? inp.hi52 : null;
  const lo52 = inp.lo52 && inp.lo52 > 0 ? inp.lo52 : null;

  const pctVs200 = sma200 ? ((close - sma200) / sma200) * 100 : null;
  const pctVs50 = sma50 ? ((close - sma50) / sma50) * 100 : null;
  const pctFrom52wHigh = hi52 ? ((close - hi52) / hi52) * 100 : null;
  const pctFrom52wLow = lo52 ? ((close - lo52) / lo52) * 100 : null;
  const sma50Vs200 = sma50 && sma200 ? ((sma50 - sma200) / sma200) * 100 : null;
  // EMA200 reacts faster than SMA200: positive spread => upward 200-day slope; negative => declining slope
  const slopeProxyPct = ema200 && sma200 ? ((ema200 - sma200) / sma200) * 100 : null;

  const w1 = inp.w1 ?? 0;
  const m1 = inp.m1 ?? 0;
  const m3 = inp.m3 ?? 0;
  const m6 = inp.m6 ?? 0;
  const y1 = inp.y1 ?? 0;
  const rvol = inp.rvol ?? 1.0;

  let stage: WeinsteinStageNum = 1;
  let subStage: WeinsteinSubStage = '1A';
  let isFreshBreakout = false;

  if (sma200 !== null && pctVs200 !== null) {
    const above200 = close >= sma200;
    const above50 = sma50 !== null ? close >= sma50 : above200;
    const slope = slopeProxyPct ?? (m6 >= 4 ? 1.0 : m6 <= -6 ? -1.5 : 0);

    // 1. Check Fresh Stage 1 -> 2 Transition Breakout first
    // Price freshly emerging above 200-DMA (0%..+15%) from a flat/inflecting base with momentum or engine trigger
    const inBreakoutZone = pctVs200 >= 0 && pctVs200 <= 15.0;
    const baseInflection =
      (sma50Vs200 === null || (sma50Vs200 >= -7.5 && sma50Vs200 <= 7.5)) &&
      slope >= -3.5 &&
      slope <= 4.5;
    const momentumTrigger =
      (above50 && (w1 >= 2.5 || m1 >= 4.0) && rvol >= 1.1) ||
      (above50 && w1 >= 4.0) ||
      (above50 && m1 >= 7.0) ||
      (inp.isBullSnort && pctVs200 >= -1.5 && pctVs200 <= 16.0) ||
      (inp.isMyb && pctVs200 >= 0 && pctVs200 <= 18.0) ||
      (inp.isEp && above50 && pctVs200 >= 0 && pctVs200 <= 16.0);

    if (inBreakoutZone && (baseInflection || inp.isBullSnort) && momentumTrigger) {
      stage = 2;
      subStage = '1->2';
      isFreshBreakout = true;
    } else if (above200) {
      // Above 200-DMA: distinguish Stage 2 Advancing vs Stage 3 Topping vs Stage 1B Late Base
      const rollingOver =
        !above50 &&
        (pctVs50 !== null && pctVs50 <= -2.0) &&
        ((sma50Vs200 !== null && sma50Vs200 > 1.5) || m6 >= 10 || y1 >= 18 || (pctFrom52wHigh !== null && pctFrom52wHigh <= -14));

      const extendedDistribution =
        !above50 &&
        m1 <= -3.0 &&
        (pctFrom52wHigh !== null && pctFrom52wHigh <= -12);

      const flatBaseAbove =
        pctVs200 <= 4.0 &&
        Math.abs(slope) <= 1.2 &&
        (sma50Vs200 !== null && Math.abs(sma50Vs200) <= 3.0) &&
        m1 < 3.5 &&
        w1 < 2.5;

      if (rollingOver || extendedDistribution) {
        stage = 3;
        subStage = '3A';
      } else if (flatBaseAbove && !inp.isBullSnort && !inp.isMyb) {
        stage = 1;
        subStage = '1B';
      } else if (slope < -2.2 && !above50) {
        // Temporary poke above a steeply falling 200-DMA
        stage = 4;
        subStage = '4';
      } else {
        stage = 2;
        subStage = pctVs200 <= 18.0 ? '2A' : '2B';
      }
    } else {
      // Below 200-DMA: distinguish Stage 3 early breakdown vs Stage 1 Basing vs Stage 4 Downtrend
      const earlyStage3Break =
        pctVs200 >= -4.0 &&
        sma50Vs200 !== null &&
        sma50Vs200 >= 3.0 &&
        (m6 >= 12 || y1 >= 20);

      const lateBaseCoil =
        pctVs200 >= -6.0 &&
        above50 &&
        slope >= -3.5 &&
        m1 >= 1.0;

      const baseBuilding =
        pctVs200 >= -10.5 &&
        slope >= -3.5 &&
        (sma50Vs200 === null || sma50Vs200 >= -9.0) &&
        m3 >= -12.0 &&
        (pctFrom52wLow === null || pctFrom52wLow >= 12.0);

      if (earlyStage3Break) {
        stage = 3;
        subStage = '3A';
      } else if (lateBaseCoil) {
        stage = 1;
        subStage = '1B';
      } else if (baseBuilding) {
        stage = 1;
        subStage = pctVs200 >= -4.5 ? '1B' : '1A';
      } else {
        stage = 4;
        subStage = '4';
      }
    }
  } else if (sma50 !== null && pctVs50 !== null) {
    // Newer listing (50–199 bars) without 200-DMA yet: use 50-DMA, 50-DMA slope & momentum
    const slope50 = inp.sma50SlopePct ?? null;
    const rising50 = slope50 !== null && slope50 > 0.3;
    const flatOrRising50 = slope50 === null || slope50 >= -0.5;
    if (pctVs50 >= 0 && pctVs50 <= 12 && (w1 >= 3 || m1 >= 5 || (rising50 && m1 >= 3) || inp.isEp || inp.isMyb)) {
      stage = 2;
      subStage = '1->2';
      isFreshBreakout = true;
    } else if (pctVs50 >= 0 && (m1 >= 0 || rising50)) {
      stage = 2;
      subStage = '2A';
    } else if (pctVs50 >= -5 && m3 >= 8) {
      stage = 3;
      subStage = '3A';
    } else if (pctVs50 >= -7 && (m1 >= -4 || (slope50 !== null && flatOrRising50))) {
      stage = 1;
      subStage = '1A';
    } else {
      stage = 4;
      subStage = '4';
    }
  } else {
    // Very recent IPO (< 50 bars, no real 50-DMA): use SMA10/SMA20 + move vs listing/high
    const refRet = inp.m1 ?? inp.retSinceListing ?? 0;
    const sinceListRet = inp.retSinceListing ?? refRet;
    const sma10 = inp.sma10 && inp.sma10 > 0 ? inp.sma10 : null;
    const sma20 = inp.sma20 && inp.sma20 > 0 ? inp.sma20 : null;
    const hasShortMas = sma10 !== null || sma20 !== null;
    const aboveShort =
      (sma20 !== null ? close >= sma20 : true) &&
      (sma10 !== null ? close >= sma10 : true);
    const belowShort =
      (sma20 !== null && close < sma20) ||
      (sma20 === null && sma10 !== null && close < sma10);
    const nearHigh = pctFrom52wHigh === null || pctFrom52wHigh >= -10;
    const deepOffHigh = pctFrom52wHigh !== null && pctFrom52wHigh <= -12;

    const strongIpoUptrend =
      (refRet >= 6 || sinceListRet >= 8 || inp.isEp || inp.isBullSnort) &&
      aboveShort &&
      nearHigh;
    const genuineIpoBreakdown =
      ((refRet <= -8 && sinceListRet <= -8) || sinceListRet <= -10 || (refRet <= -8 && deepOffHigh)) &&
      (belowShort || !hasShortMas);

    if (strongIpoUptrend) {
      stage = 2;
      subStage = '2A';
    } else if (genuineIpoBreakdown) {
      stage = 4;
      subStage = '4';
    } else {
      stage = 1;
      subStage = '1A';
    }
  }

  // Compute 0-100 Stage Breakout / Conviction Score (for ranking Spotlight & Stage leaders)
  let score = 40;
  if (isFreshBreakout) {
    score = 52;
    // Sweet spot right above 200-DMA (1%..8%) gets highest breakout proximity points
    if (pctVs200 !== null) {
      if (pctVs200 >= 0.5 && pctVs200 <= 8.0) score += 16;
      else if (pctVs200 <= 13.0) score += 10;
      else score += 4;
    }
    // Volume expansion bonus
    if (rvol >= 3.0) score += 14;
    else if (rvol >= 2.0) score += 10;
    else if (rvol >= 1.4) score += 6;
    else if (rvol >= 1.1) score += 3;
    // Momentum confirmation
    if (w1 >= 5) score += 6;
    else if (w1 >= 2) score += 3;
    if (m1 >= 8) score += 5;
  } else if (stage === 2) {
    score = 50;
    if (inp.mcs !== null) score = Math.round(inp.mcs * 0.65 + 25);
    if (pctFrom52wHigh !== null && pctFrom52wHigh >= -8) score += 8;
    if (rvol >= 1.5) score += 5;
  } else if (stage === 1) {
    score = subStage === '1B' ? 58 : 42;
    if (pctVs200 !== null && pctVs200 >= -3) score += 8;
    if (rvol >= 1.5) score += 6;
  } else if (stage === 3) {
    score = 35;
  } else {
    score = 20;
  }

  // Cross-engine confluence bonuses (ties Bull Snort, MYB, EP, MCS directly into Stage ranking)
  if (inp.isBullSnort) score += 12;
  if (inp.isMyb) score += 9;
  if (inp.isEp) score += 8;
  if (inp.mcs !== null && inp.mcs >= 70) score += 6;
  else if (inp.mcs !== null && inp.mcs >= 60) score += 3;

  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    stage,
    subStage,
    isFreshBreakout,
    breakoutScore: score,
    pctVs200: roundNum(pctVs200, 1),
    pctVs50: roundNum(pctVs50, 1),
    pctFrom52wHigh: roundNum(pctFrom52wHigh, 1),
    slopeProxyPct: roundNum(slopeProxyPct, 2)
  };
}

export function formatWeinsteinStageLabel(
  res: Pick<StageClassificationResult, 'stage'>,
  hasSma50: boolean,
  hasSma200: boolean
): string {
  if (!hasSma200 && !hasSma50) {
    if (res.stage === 2) return 'Stage 2 (IPO Breakout)';
    if (res.stage === 4) return 'Stage 4 (IPO Decline)';
    return 'Stage 1 (IPO Base)';
  }
  if (res.stage === 2) return 'Stage 2 (Advancing)';
  if (res.stage === 3) return 'Stage 3 (Distribution)';
  if (res.stage === 4) return 'Stage 4 (Declining)';
  return 'Stage 1 (Basing)';
}
