/**
 * Pure Theme Radar Scoring Engine (Phase P0)
 *
 * ZERO I/O, ZERO Prisma, ZERO fs dependencies — cleanly unit-testable.
 * Implements:
 *  1. Empirical Bayes shrinkage for small-N sub-theme breadth & trigger density (m = 6)
 *  2. Fixed-weight 4-pillar cross-sectional Heat Score (35 / 30 / 20 / 15) — never re-weights when narrative = 0
 *  3. Regime-adaptive Lifecycle Classifier using excess 20D return & shrunk breadth
 *  4. sqrt(ADTV_20d)-weighted RRG basket weights with 15% single-stock cap (relaxed only if < 7 eligible)
 *  5. 60D winsorized (+/-8%) market-demeaned residual correlation
 *  6. 3-Gate Sympathy Laggard Qualification Filter (2-tier fundamental waterfall + surveillance guard)
 *  7. Sympathy Readiness Score (0-100) and separate entryWindow ('FRESH' | 'PLAYABLE' | 'EXTENDED')
 */

export const EB_PRIOR_PSEUDOCOUNT = 6;
export const RRG_PRIMARY_ADTV_FLOOR_CR = 5;
export const RRG_FALLBACK_ADTV_FLOOR_CR = 1;
export const RRG_MAX_STOCK_WEIGHT = 0.15;
export const RRG_MIN_STOCKS_FOR_CAP = 7;

export const SYMPATHY_MIN_ADTV_CR = 3;
export const SYMPATHY_MAX_PLEDGE_PCT = 15;
export const SYMPATHY_MIN_RS_RANK = 55;
export const SYMPATHY_MIN_RESIDUAL_CORR = 0.25;
export const RESIDUAL_WINSOR_CAP = 0.08;

export type ScoredLifecycle = 'Emerging' | 'Accelerating' | 'Crowded' | 'Cooling';
export type EntryWindow = 'FRESH' | 'PLAYABLE' | 'EXTENDED';
export type FundamentalsSource = 'quarterly' | 'ttm_fallback' | 'none';

export function clamp(val: number, lo: number, hi: number): number {
  if (!Number.isFinite(val)) return lo;
  return Math.max(lo, Math.min(hi, val));
}

export function round1(val: number | null): number | null {
  if (val === null || !Number.isFinite(val)) return null;
  return Math.round(val * 10) / 10;
}

export function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

export function medianNumber(values: number[]): number | null {
  const clean = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

/**
 * Empirical Bayes shrinkage of a sub-theme proportion toward the live market mean.
 * p_hat = (n * p + m * p_mkt) / (n + m)
 */
export function empiricalBayesShrink(
  successCount: number,
  sampleSize: number,
  marketMeanRate: number,
  priorPseudocount: number = EB_PRIOR_PSEUDOCOUNT
): number {
  const n = Math.max(0, Number(sampleSize) || 0);
  const k = Math.max(0, Math.min(n, Number(successCount) || 0));
  const pMkt = clamp(Number(marketMeanRate) || 0, 0, 1);
  const m = Math.max(0, Number(priorPseudocount) || 0);
  if (n + m <= 0) return pMkt;
  return (k + m * pMkt) / (n + m);
}

/**
 * Cross-sectional mid-rank percentile rank scaled to [0, 100].
 * Ties receive identical average percentile ranks.
 */
export function computePercentileRanks(values: number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  if (n === 1) return [50];

  const indexed = values.map((v, i) => ({
    i,
    v: Number.isFinite(v) ? v : -Infinity,
  }));
  indexed.sort((a, b) => a.v - b.v);

  const out = new Array<number>(n).fill(50);
  let start = 0;
  while (start < n) {
    let end = start;
    while (end + 1 < n && indexed[end + 1].v === indexed[start].v) {
      end++;
    }
    const avgRank = (start + end) / 2;
    const pct = (avgRank / (n - 1)) * 100;
    for (let j = start; j <= end; j++) {
      out[indexed[j].i] = pct;
    }
    start = end + 1;
  }
  return out;
}

export interface HeatScoreInput {
  id: string;
  shrunkBreadth50Pct: number;       // 0-100
  deltaBreadth20_10d: number;       // percentage points vs 10 sessions ago
  medianExcessRet20d: number;       // subThemeMedianRet20d - benchmarkRet20d (pct)
  medianRupeeVolRatio: number;      // 5D avg rupee vol / 50D avg rupee vol
  shrunkTriggerDensity: number;     // 0-1 (capped 1 trigger/stock, shrunk via EB)
  catalystVelocity: number;         // 0-100 winsorized narrative + phrase-spike + v2 CTLS/GUID density
}

export interface HeatScoreOutput {
  id: string;
  heatScore: number;
  breadthPillar: number;
  momentumVolPillar: number;
  triggerPillar: number;
  catalystPillar: number;
}

/**
 * Fixed-weight 4-pillar Heat Score (45 / 30 / 15 / 10 — recalibrated from 508-day walk-forward backtest).
 *   45% Shrunk Breadth & Velocity (empirical 60D IC +0.093)
 *   30% Excess Momentum & Rupee-Vol Expansion (empirical 60D IC +0.086)
 *   15% Grounded Catalyst Velocity (CTLS/GUID/Spikes) — 0 when absent, NEVER re-weights
 *   10% Event / Breakout Trigger Density (catalyst-backed / HV pivots only)
 * Zero laggardScore component (hot extended themes are NOT penalized).
 *
 * Monotonicity guarantee: holding all other themes constant, raising a theme's
 * catalystVelocity from 0 to >0 strictly increases its heatScore.
 */
export const HEAT_WEIGHTS = {
  breadth: 0.45,
  momentumVol: 0.30,
  catalyst: 0.15,
  triggers: 0.10,
} as const;

export function computeCrossSectionalHeatScores(inputs: HeatScoreInput[]): HeatScoreOutput[] {
  if (!inputs.length) return [];

  const pBreadth = computePercentileRanks(inputs.map(x => x.shrunkBreadth50Pct));
  const pDeltaB20 = computePercentileRanks(inputs.map(x => x.deltaBreadth20_10d));
  const pExcess = computePercentileRanks(inputs.map(x => x.medianExcessRet20d));
  const pRupeeVol = computePercentileRanks(inputs.map(x => x.medianRupeeVolRatio));
  const pTrigger = computePercentileRanks(inputs.map(x => x.shrunkTriggerDensity));
  const anyPositiveTrigger = inputs.some(x => x.shrunkTriggerDensity > 0);

  return inputs.map((item, i) => {
    const breadthPillar = clamp(0.6 * pBreadth[i] + 0.4 * pDeltaB20[i], 0, 100);
    const momentumVolPillar = clamp(0.6 * pExcess[i] + 0.4 * pRupeeVol[i], 0, 100);
    const triggerPillar = anyPositiveTrigger && item.shrunkTriggerDensity > 0
      ? clamp(pTrigger[i], 0, 100)
      : 0;
    const catalystPillar = clamp(Number(item.catalystVelocity) || 0, 0, 100);

    const rawHeat =
      HEAT_WEIGHTS.breadth * breadthPillar +
      HEAT_WEIGHTS.momentumVol * momentumVolPillar +
      HEAT_WEIGHTS.catalyst * catalystPillar +
      HEAT_WEIGHTS.triggers * triggerPillar;

    return {
      id: item.id,
      heatScore: Math.round(clamp(rawHeat, 0, 100)),
      breadthPillar: Math.round(breadthPillar),
      momentumVolPillar: Math.round(momentumVolPillar),
      triggerPillar: Math.round(triggerPillar),
      catalystPillar: Math.round(catalystPillar),
    };
  });
}

/**
 * Computes actionable 10D High breakout pivot and 2.2×ATR14 volatility-adjusted stop,
 * clamped between -5% and -12% below pivotPrice so live drawer risk matches the backtest model.
 */
export function computePivotAndAtrStop(
  pivot10d: number | null | undefined,
  close: number,
  atr14: number | null | undefined
): { pivotPrice: number; atrStopPrice: number; riskPct: number } {
  const refPivot = pivot10d !== null && pivot10d !== undefined && Number.isFinite(pivot10d) && pivot10d > 0
    ? pivot10d
    : Math.max(0.01, close);
  const pivotPrice = round2(refPivot);
  const rawStop = atr14 !== null && atr14 !== undefined && Number.isFinite(atr14) && atr14 > 0
    ? pivotPrice - 2.2 * atr14
    : pivotPrice * 0.93;
  const clampedStop = clamp(rawStop, pivotPrice * 0.88, pivotPrice * 0.95);
  const atrStopPrice = round2(Math.max(0.01, clampedStop));
  const riskPct = round1(((pivotPrice - atrStopPrice) / pivotPrice) * 100) ?? 0;
  return { pivotPrice, atrStopPrice, riskPct };
}

export interface LifecycleInput {
  shrunkBreadth50Pct: number;
  excessRet20d: number;
  deltaBreadth20_10d: number;
  medianExtFrom50Dma: number;
  triggeredCount: number;
  catalystScore: number;
}

/**
 * Regime-adaptive Lifecycle Classifier anchored on excess 20D return and shrunk breadth.
 */
export function classifyLifecycleRegime(input: LifecycleInput): ScoredLifecycle {
  const b50 = input.shrunkBreadth50Pct;
  const ex = input.excessRet20d;
  const dB20 = input.deltaBreadth20_10d;
  const ext50 = input.medianExtFrom50Dma;

  if (b50 >= 78 && ex >= 10 && ext50 >= 15) {
    return 'Crowded';
  }
  if (b50 >= 55 && ex >= 3 && dB20 >= 0) {
    return 'Accelerating';
  }
  if (
    b50 >= 30 &&
    b50 < 65 &&
    dB20 >= 12 &&
    (input.triggeredCount >= 1 || input.catalystScore >= 35)
  ) {
    return 'Emerging';
  }
  if (b50 < 50 || (dB20 <= -15 && ex < 0)) {
    return 'Cooling';
  }
  return 'Cooling';
}

export interface CappedWeightResult {
  weights: number[];          // parallel to input adtvValuesCr; 0 for excluded members
  eligibleIndices: number[];
  lowLiquidity: boolean;
  capRelaxed: boolean;
  floorUsedCr: number;
}

/**
 * Computes sqrt(ADTV_20d) weights with a 15% single-stock cap and proportional redistribution.
 * Only relaxes the 15% cap when eligible constituent count < 7 (where 15% * n < 100%).
 * Enforces INR 5 Cr floor with fallback to INR 1 Cr (+ lowLiquidity: true) if < minGroupSize pass.
 */
export function computeCappedSqrtAdtvWeights(
  adtvValuesCr: number[],
  options?: {
    minAdtvCr?: number;
    fallbackMinAdtvCr?: number;
    maxWeight?: number;
    minGroupSize?: number;
  }
): CappedWeightResult {
  const minAdtvCr = options?.minAdtvCr ?? RRG_PRIMARY_ADTV_FLOOR_CR;
  const fallbackMinAdtvCr = options?.fallbackMinAdtvCr ?? RRG_FALLBACK_ADTV_FLOOR_CR;
  const maxWeight = options?.maxWeight ?? RRG_MAX_STOCK_WEIGHT;
  const minGroupSize = Math.max(1, options?.minGroupSize ?? 3);

  const weights = new Array<number>(adtvValuesCr.length).fill(0);
  const pick = (floor: number) =>
    adtvValuesCr
      .map((val, idx) => ({ idx, val: Number(val) }))
      .filter(x => Number.isFinite(x.val) && x.val >= floor);

  let eligible = pick(minAdtvCr);
  let lowLiquidity = false;
  let floorUsedCr = minAdtvCr;

  if (eligible.length < minGroupSize) {
    const fb = pick(fallbackMinAdtvCr);
    if (fb.length > eligible.length) {
      eligible = fb;
      lowLiquidity = true;
      floorUsedCr = fallbackMinAdtvCr;
    }
  }

  if (eligible.length === 0) {
    return { weights, eligibleIndices: [], lowLiquidity: true, capRelaxed: false, floorUsedCr };
  }

  const raw = eligible.map(x => Math.sqrt(Math.max(0.01, x.val)));
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const capFeasible = eligible.length * maxWeight >= 1 - 1e-9;
  const capRelaxed = !capFeasible;

  if (capRelaxed) {
    for (let i = 0; i < eligible.length; i++) {
      weights[eligible[i].idx] = raw[i] / rawSum;
    }
    return {
      weights,
      eligibleIndices: eligible.map(x => x.idx),
      lowLiquidity,
      capRelaxed: true,
      floorUsedCr,
    };
  }

  // Iterative water-filling redistribution so every weight <= maxWeight and sum === 1
  const localWeights = new Array<number>(eligible.length).fill(0);
  const capped = new Array<boolean>(eligible.length).fill(false);
  let remaining = 1;

  for (let iter = 0; iter < eligible.length + 2; iter++) {
    let uncappedRawSum = 0;
    for (let i = 0; i < eligible.length; i++) {
      if (!capped[i]) uncappedRawSum += raw[i];
    }
    if (uncappedRawSum <= 0) break;

    let newlyCapped = false;
    for (let i = 0; i < eligible.length; i++) {
      if (capped[i]) continue;
      const candidate = (raw[i] / uncappedRawSum) * remaining;
      if (candidate > maxWeight + 1e-12) {
        localWeights[i] = maxWeight;
        capped[i] = true;
        remaining -= maxWeight;
        newlyCapped = true;
      } else {
        localWeights[i] = candidate;
      }
    }
    if (!newlyCapped) break;
  }

  for (let i = 0; i < eligible.length; i++) {
    weights[eligible[i].idx] = localWeights[i];
  }

  return {
    weights,
    eligibleIndices: eligible.map(x => x.idx),
    lowLiquidity,
    capRelaxed: false,
    floorUsedCr,
  };
}

/**
 * Winsorized (+/-8%), market-demeaned Pearson residual correlation over aligned daily returns.
 * Returns null if fewer than minOverlap valid overlapping observations exist.
 */
export function computeWinsorizedResidualCorrelation(
  targetRets: Array<number | null | undefined>,
  leaderRets: Array<number | null | undefined>,
  marketRets: Array<number | null | undefined>,
  options?: { winsorCap?: number; minOverlap?: number }
): number | null {
  const cap = options?.winsorCap ?? RESIDUAL_WINSOR_CAP;
  const minOverlap = options?.minOverlap ?? 25;
  const n = Math.min(targetRets.length, leaderRets.length, marketRets.length);

  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = targetRets[i];
    const l = leaderRets[i];
    const m = marketRets[i];
    if (
      t === null || t === undefined || !Number.isFinite(t) ||
      l === null || l === undefined || !Number.isFinite(l) ||
      m === null || m === undefined || !Number.isFinite(m)
    ) {
      continue;
    }
    const rt = clamp(t - m, -cap, cap);
    const rl = clamp(l - m, -cap, cap);
    xs.push(rt);
    ys.push(rl);
  }

  if (xs.length < minOverlap) return null;
  const len = xs.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < len; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= len;
  my /= len;

  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < len; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (vx <= 1e-12 || vy <= 1e-12) return null;
  return cov / Math.sqrt(vx * vy);
}

export interface SympathyCandidateInput {
  symbol: string;
  close: number;
  sma200: number | null;
  sma200SlopePct: number | null;      // ~20D slope %; null treated as flat (0)
  high52w: number | null;
  extFrom20DmaPct: number | null;
  atr10OverAtr50: number | null;
  range10dPct: number | null;
  avgVol5dOver50d: number | null;
  rsRank: number;
  adtv20dCr: number | null;
  // Surveillance & pledge
  ltAsmStage: number | null;
  stAsmStage: number | null;
  esmStage: number | null;
  gsmStage: number | null;
  isHighEncumbrance: boolean;
  promoterPledgePct: number | null;
  surveillanceChecked: boolean;
  // Tier 1: Quarterly YoY (Fundamental table or ChartPro cache)
  qRevenueYoyPct: number | null;
  qPatYoyPct: number | null;
  qEpsYoyPct: number | null;
  qTurnaroundPositive?: boolean;
  // Tier 2: Universe TTM YoY fallback
  ttmRevenueYoyPct: number | null;
  ttmNetIncomeYoyPct: number | null;
  // Gate 3: Purity link
  leaderResidualCorr60d: number | null;
  hasProfileOrCatalystMatch: boolean;
  catalystBonusPct?: number;          // 0-100 optional bonus from v2 CTLS/GUID/enriched profile
}

export interface SympathyEvaluationResult {
  qualified: boolean;
  readinessScore: number;
  failedGates: string[];
  fundamentalsSource: FundamentalsSource;
  fundamentalsUnverified: boolean;
  surveillanceChecked: boolean;
  pledgeExactChecked: boolean;
  vcpTightnessScore: number;
  corrScore: number;
  earningsCatalystScore: number;
  pivotProximityScore: number;
  penaltyPts: number;
}

/**
 * Evaluates a single non-leader constituent through the 3-Gate Sympathy Laggard Qualification Filter.
 * Uses the Two-Tier Fundamental Waterfall:
 *  - Tier 1 ('quarterly', 0 penalty): FQ YoY Sales >= 10% OR PAT/EPS >= 15% OR turnaround
 *  - Tier 2 ('ttm_fallback', -5 penalty): TTM Sales >= 10% OR Net Income >= 15%
 *  - Tier 3 ('none', -15 penalty, fundamentalsUnverified: true): neither available
 */
export function evaluateSympathyCandidate(input: SympathyCandidateInput): SympathyEvaluationResult {
  const failedGates: string[] = [];

  // ----- GATE 1: Technical Structure (Coiled, Not Broken) -----
  const hasSma200 = input.sma200 !== null && input.sma200 > 0;
  const slope = input.sma200SlopePct ?? 0;
  const nearFlatOrRising200 = hasSma200
    ? input.close > input.sma200! || (input.close >= input.sma200! * 0.97 && slope >= -0.5)
    : false;
  if (!nearFlatOrRising200) failedGates.push('below_200dma');

  if (!(input.high52w !== null && input.high52w > 0 && input.close >= input.high52w * 0.75)) {
    failedGates.push('below_75pct_52wh');
  }

  if (
    input.extFrom20DmaPct === null ||
    input.extFrom20DmaPct < -3 ||
    input.extFrom20DmaPct > 6
  ) {
    failedGates.push('ext20_out_of_band');
  }

  if (input.atr10OverAtr50 === null || input.atr10OverAtr50 > 0.8) {
    failedGates.push('atr_not_contracted');
  }
  if (input.range10dPct === null || input.range10dPct > 10) {
    failedGates.push('range10_too_wide');
  }
  if (input.avgVol5dOver50d === null || input.avgVol5dOver50d >= 0.85) {
    failedGates.push('volume_not_dry');
  }
  if (input.rsRank < SYMPATHY_MIN_RS_RANK) {
    failedGates.push('rs_below_55');
  }

  // ----- GATE 2: Fundamental & Surveillance Guard -----
  if (input.adtv20dCr === null || input.adtv20dCr < SYMPATHY_MIN_ADTV_CR) {
    failedGates.push('adtv_below_3cr');
  }

  const asmRestricted =
    (input.ltAsmStage !== null && input.ltAsmStage >= 2) ||
    (input.stAsmStage !== null && input.stAsmStage >= 2);
  const esmRestricted = input.esmStage !== null && input.esmStage > 0;
  const gsmRestricted = input.gsmStage !== null && input.gsmStage > 0;
  if (asmRestricted || esmRestricted || gsmRestricted) {
    failedGates.push('surveillance_restricted');
  }

  const pledgeExactChecked = input.promoterPledgePct !== null && Number.isFinite(input.promoterPledgePct);
  if (input.isHighEncumbrance || (pledgeExactChecked && input.promoterPledgePct! >= SYMPATHY_MAX_PLEDGE_PCT)) {
    failedGates.push('high_pledge');
  }

  // Two-Tier Fundamental Waterfall
  const hasQuarterly =
    input.qRevenueYoyPct !== null ||
    input.qPatYoyPct !== null ||
    input.qEpsYoyPct !== null ||
    Boolean(input.qTurnaroundPositive);

  const hasTtm =
    input.ttmRevenueYoyPct !== null ||
    input.ttmNetIncomeYoyPct !== null;

  let fundamentalsSource: FundamentalsSource = 'none';
  let fundamentalsUnverified = false;
  let penaltyPts = 0;
  let bestGrowthMetric = 0;

  if (hasQuarterly) {
    fundamentalsSource = 'quarterly';
    const passSales = input.qRevenueYoyPct !== null && input.qRevenueYoyPct >= 10;
    const passPat = input.qPatYoyPct !== null && input.qPatYoyPct >= 15;
    const passEps = input.qEpsYoyPct !== null && input.qEpsYoyPct >= 15;
    const passTurn = Boolean(input.qTurnaroundPositive);
    if (!passSales && !passPat && !passEps && !passTurn) {
      failedGates.push('quarterly_growth_weak');
    }
    bestGrowthMetric = Math.max(
      input.qRevenueYoyPct ?? 0,
      input.qPatYoyPct ?? 0,
      input.qEpsYoyPct ?? 0,
      passTurn ? 25 : 0
    );
  } else if (hasTtm) {
    fundamentalsSource = 'ttm_fallback';
    penaltyPts = 5;
    const passSales = input.ttmRevenueYoyPct !== null && input.ttmRevenueYoyPct >= 10;
    const passNi = input.ttmNetIncomeYoyPct !== null && input.ttmNetIncomeYoyPct >= 15;
    if (!passSales && !passNi) {
      failedGates.push('ttm_growth_weak');
    }
    bestGrowthMetric = Math.max(
      input.ttmRevenueYoyPct ?? 0,
      input.ttmNetIncomeYoyPct ?? 0
    );
  } else {
    fundamentalsSource = 'none';
    fundamentalsUnverified = true;
    penaltyPts = 15;
  }

  // ----- GATE 3: Thematic Purity Link -----
  const hasCorrPass =
    input.leaderResidualCorr60d !== null &&
    input.leaderResidualCorr60d >= SYMPATHY_MIN_RESIDUAL_CORR;
  if (!hasCorrPass && !input.hasProfileOrCatalystMatch) {
    failedGates.push('purity_link_missing');
  }

  // ----- Sympathy Readiness Score (0-100): 35% VCP + 25% Corr + 25% Earnings/Catalyst + 15% Pivot -----
  const atrScore = input.atr10OverAtr50 !== null
    ? clamp((0.9 - input.atr10OverAtr50) / 0.45, 0, 1) * 100
    : 0;
  const rngScore = input.range10dPct !== null
    ? clamp((12 - input.range10dPct) / 9, 0, 1) * 100
    : 0;
  const volScore = input.avgVol5dOver50d !== null
    ? clamp((0.95 - input.avgVol5dOver50d) / 0.5, 0, 1) * 100
    : 0;
  const vcpTightnessScore = Math.round(0.4 * atrScore + 0.35 * rngScore + 0.25 * volScore);

  const corrScore = input.leaderResidualCorr60d !== null && input.leaderResidualCorr60d >= SYMPATHY_MIN_RESIDUAL_CORR
    ? Math.round(clamp((input.leaderResidualCorr60d - 0.15) / 0.65, 0, 1) * 100)
    : input.hasProfileOrCatalystMatch
    ? 45
    : 0;

  const earnScore = fundamentalsSource === 'none'
    ? 30
    : clamp((bestGrowthMetric / 45) * 100, 0, 100);
  const catBoost = clamp(input.catalystBonusPct ?? 0, 0, 100);
  const earningsCatalystScore = Math.round(
    catBoost > 0 ? Math.min(100, 0.7 * earnScore + 0.3 * catBoost) : earnScore
  );

  const near52w = input.high52w && input.high52w > 0
    ? clamp(1 - (input.high52w - input.close) / (input.high52w * 0.25), 0, 1) * 100
    : 0;
  const sweetExt20 = input.extFrom20DmaPct !== null
    ? clamp(1 - Math.abs(input.extFrom20DmaPct - 1.5) / 5.5, 0, 1) * 100
    : 0;
  const pivotProximityScore = Math.round(0.55 * near52w + 0.45 * sweetExt20);

  const rawReadiness =
    0.35 * vcpTightnessScore +
    0.25 * corrScore +
    0.25 * earningsCatalystScore +
    0.15 * pivotProximityScore -
    penaltyPts;

  const readinessScore = Math.round(clamp(rawReadiness, 0, 100));

  return {
    qualified: failedGates.length === 0,
    readinessScore,
    failedGates,
    fundamentalsSource,
    fundamentalsUnverified,
    surveillanceChecked: input.surveillanceChecked,
    pledgeExactChecked,
    vcpTightnessScore,
    corrScore,
    earningsCatalystScore,
    pivotProximityScore,
    penaltyPts,
  };
}

/**
 * Classifies theme entry timing separately from Heat Score.
 */
export function classifyEntryWindow(
  qualifiedLaggardCount: number,
  pctWithin6PctOf20Dma: number
): EntryWindow {
  if (qualifiedLaggardCount >= 2 || (qualifiedLaggardCount >= 1 && pctWithin6PctOf20Dma >= 50)) {
    return 'FRESH';
  }
  if (qualifiedLaggardCount >= 1 || pctWithin6PctOf20Dma >= 35) {
    return 'PLAYABLE';
  }
  return 'EXTENDED';
}

// =============================================================================
// Phase P1 Pure Mathematical Engines (Zero I/O, Zero DB)
// =============================================================================

export const CLUSTER_DEFAULT_MIN_EDGE_CORR = 0.28; // Calibrated for 2-factor residuals
export const CLUSTER_DEFAULT_KNN_K = 8;
export const CLUSTER_DEFAULT_LOUVAIN_GAMMA = 1.3;
export const CLUSTER_DEFAULT_HIDDEN_COHERENCE = 0.28; // Calibrated for 2-factor residuals
export const CLUSTER_EWM_LAMBDA = 0.94;
export const RRF_DEFAULT_K = 60;
export const MONROE_DEFAULT_ALPHA = 1.5;

/**
 * Fits 2-factor OLS regression per stock on winsorized (+/-8%) daily log-returns:
 *   r_{i,t} = alpha_i + beta1_i * F1_t (Market) + beta2_i * F2_t (Size/SMB) + eps_{i,t}
 * Returns aligned residual arrays (NaN where stock bar missing).
 */
export function computeTwoFactorResiduals(
  logReturnsByStock: Array<Float64Array | number[]>,
  factor1Market: Float64Array | number[],
  factor2Smb: Float64Array | number[],
  winsorCap = 0.08,
  minObs = 20
): Float64Array[] {
  const T = Math.min(factor1Market.length, factor2Smb.length);
  const out: Float64Array[] = [];

  for (const rawSeries of logReturnsByStock) {
    const eps = new Float64Array(T).fill(Number.NaN);
    let n = 0;
    let sf1 = 0, sf2 = 0, sy = 0;
    let sf11 = 0, sf22 = 0, sf12 = 0, sf1y = 0, sf2y = 0;

    for (let t = 0; t < T; t++) {
      const ry = rawSeries[t];
      const f1 = factor1Market[t];
      const f2 = factor2Smb[t];
      if (!Number.isFinite(ry) || !Number.isFinite(f1) || !Number.isFinite(f2)) continue;
      const y = clamp(ry, -winsorCap, winsorCap);
      const x1 = clamp(f1, -winsorCap, winsorCap);
      const x2 = clamp(f2, -winsorCap, winsorCap);
      n++;
      sf1 += x1;
      sf2 += x2;
      sy += y;
      sf11 += x1 * x1;
      sf22 += x2 * x2;
      sf12 += x1 * x2;
      sf1y += x1 * y;
      sf2y += x2 * y;
    }

    if (n < minObs) {
      out.push(eps);
      continue;
    }

    const mf1 = sf1 / n;
    const mf2 = sf2 / n;
    const my = sy / n;
    // Centered 2x2 normal matrix
    const a11 = sf11 - n * mf1 * mf1;
    const a22 = sf22 - n * mf2 * mf2;
    const a12 = sf12 - n * mf1 * mf2;
    const b1 = sf1y - n * mf1 * my;
    const b2 = sf2y - n * mf2 * my;
    const det = a11 * a22 - a12 * a12;

    let beta1 = 0;
    let beta2 = 0;
    if (Math.abs(det) > 1e-14) {
      beta1 = (a22 * b1 - a12 * b2) / det;
      beta2 = (a11 * b2 - a12 * b1) / det;
    } else if (a11 > 1e-12) {
      beta1 = b1 / a11;
    }
    const alpha = my - beta1 * mf1 - beta2 * mf2;

    for (let t = 0; t < T; t++) {
      const ry = rawSeries[t];
      const f1 = factor1Market[t];
      const f2 = factor2Smb[t];
      if (!Number.isFinite(ry) || !Number.isFinite(f1) || !Number.isFinite(f2)) continue;
      const y = clamp(ry, -winsorCap, winsorCap);
      const x1 = clamp(f1, -winsorCap, winsorCap);
      const x2 = clamp(f2, -winsorCap, winsorCap);
      eps[t] = y - (alpha + beta1 * x1 + beta2 * x2);
    }
    out.push(eps);
  }
  return out;
}

/**
 * Computes Ledoit-Wolf constant-correlation shrunk correlation matrix over residual series.
 * Shrinks noisy off-diagonal correlations toward average off-diagonal correlation rhoBar.
 */
export function computeLedoitWolfCorrelation(
  residuals: Float64Array[],
  minOverlap = 20
): { matrix: Float64Array[]; shrinkage: number; avgOffDiag: number } {
  const N = residuals.length;
  const matrix = Array.from({ length: N }, (_, i) => {
    const row = new Float64Array(N);
    row[i] = 1;
    return row;
  });
  if (N <= 1) return { matrix, shrinkage: 0, avgOffDiag: 0 };

  const T = residuals[0]?.length || 0;
  // Standardize each series (replace missing with 0 post-standardization so pairwise sums are fast)
  const Z: Float64Array[] = [];
  const validMask: Uint8Array[] = [];
  for (let i = 0; i < N; i++) {
    const r = residuals[i];
    const m = new Uint8Array(T);
    let cnt = 0;
    let sum = 0;
    for (let t = 0; t < T; t++) {
      if (Number.isFinite(r[t])) { sum += r[t]; cnt++; }
    }
    const z = new Float64Array(T);
    if (cnt >= minOverlap) {
      const mean = sum / cnt;
      let vSum = 0;
      for (let t = 0; t < T; t++) {
        if (Number.isFinite(r[t])) {
          const d = r[t] - mean;
          vSum += d * d;
        }
      }
      const sd = Math.sqrt(vSum / cnt);
      if (sd > 1e-12) {
        for (let t = 0; t < T; t++) {
          if (Number.isFinite(r[t])) {
            z[t] = (r[t] - mean) / sd;
            m[t] = 1;
          }
        }
      }
    }
    Z.push(z);
    validMask.push(m);
  }

  let offDiagSum = 0;
  let offDiagCount = 0;
  let piSum = 0;
  const sampleR: Float64Array[] = Array.from({ length: N }, (_, i) => {
    const row = new Float64Array(N);
    row[i] = 1;
    return row;
  });

  for (let i = 0; i < N; i++) {
    const zi = Z[i];
    const mi = validMask[i];
    for (let j = i + 1; j < N; j++) {
      const zj = Z[j];
      const mj = validMask[j];
      let dot = 0;
      let cnt = 0;
      for (let t = 0; t < T; t++) {
        if (mi[t] && mj[t]) { dot += zi[t] * zj[t]; cnt++; }
      }
      if (cnt < minOverlap) {
        sampleR[i][j] = sampleR[j][i] = 0;
        continue;
      }
      const rij = clamp(dot / cnt, -1, 1);
      sampleR[i][j] = sampleR[j][i] = rij;
      offDiagSum += rij;
      offDiagCount++;

      // Ledoit-Wolf variance proxy pi_ij (symmetric * 2)
      let p = 0;
      for (let t = 0; t < T; t++) {
        if (mi[t] && mj[t]) {
          const d = zi[t] * zj[t] - rij;
          p += d * d;
        }
      }
      piSum += (p / cnt) / cnt;
    }
  }

  const avgOffDiag = offDiagCount > 0 ? offDiagSum / offDiagCount : 0;
  let gammaSum = 0;
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const d = sampleR[i][j] - avgOffDiag;
      gammaSum += d * d;
    }
  }

  const shrinkage = gammaSum > 1e-12 ? clamp(piSum / gammaSum, 0, 1) : 1;
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const shrunk = (1 - shrinkage) * sampleR[i][j] + shrinkage * avgOffDiag;
      matrix[i][j] = matrix[j][i] = clamp(shrunk, -1, 1);
    }
  }

  return { matrix, shrinkage: round2(shrinkage), avgOffDiag: round2(avgOffDiag) };
}

function fractionalRanks(vals: number[]): number[] {
  const n = vals.length;
  const idx = vals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(n).fill(0);
  let s = 0;
  while (s < n) {
    let e = s;
    while (e + 1 < n && idx[e + 1].v === idx[s].v) e++;
    const avg = (s + e) / 2 + 1;
    for (let k = s; k <= e; k++) ranks[idx[k].i] = avg;
    s = e + 1;
  }
  return ranks;
}

/**
 * Computes 20D exponentially weighted Spearman rank correlation (lambda = 0.94)
 * across the tail `window` bars of residual series.
 */
export function computeEwmSpearmanCorrelation(
  residuals: Float64Array[],
  options?: { window?: number; lambda?: number; minOverlap?: number }
): Float64Array[] {
  const N = residuals.length;
  const window = options?.window ?? 20;
  const lambda = options?.lambda ?? CLUSTER_EWM_LAMBDA;
  const minOverlap = options?.minOverlap ?? 12;
  const T = residuals[0]?.length || 0;
  const start = Math.max(0, T - window);
  const len = T - start;

  const matrix = Array.from({ length: N }, (_, i) => {
    const row = new Float64Array(N);
    row[i] = 1;
    return row;
  });
  if (len < minOverlap || N <= 1) return matrix;

  // Exponential decay weights (newest bar gets largest weight)
  const wArr = new Float64Array(len);
  for (let k = 0; k < len; k++) {
    wArr[k] = Math.pow(lambda, len - 1 - k);
  }

  // Precompute fractional rank arrays for each series on its finite tail entries
  const rankSeries: Float64Array[] = [];
  const validMask: Uint8Array[] = [];
  for (let i = 0; i < N; i++) {
    const r = residuals[i];
    const finiteVals: number[] = [];
    const finitePos: number[] = [];
    const m = new Uint8Array(len);
    for (let k = 0; k < len; k++) {
      const v = r[start + k];
      if (Number.isFinite(v)) {
        finiteVals.push(v);
        finitePos.push(k);
        m[k] = 1;
      }
    }
    const rs = new Float64Array(len);
    if (finiteVals.length >= minOverlap) {
      const rk = fractionalRanks(finiteVals);
      for (let p = 0; p < rk.length; p++) rs[finitePos[p]] = rk[p];
    }
    rankSeries.push(rs);
    validMask.push(m);
  }

  for (let i = 0; i < N; i++) {
    const ri = rankSeries[i];
    const mi = validMask[i];
    for (let j = i + 1; j < N; j++) {
      const rj = rankSeries[j];
      const mj = validMask[j];
      let wSum = 0;
      let cnt = 0;
      let sx = 0, sy = 0;
      for (let k = 0; k < len; k++) {
        if (mi[k] && mj[k]) {
          const w = wArr[k];
          wSum += w;
          sx += w * ri[k];
          sy += w * rj[k];
          cnt++;
        }
      }
      if (cnt < minOverlap || wSum <= 0) continue;
      const mx = sx / wSum;
      const my = sy / wSum;
      let cov = 0, vx = 0, vy = 0;
      for (let k = 0; k < len; k++) {
        if (mi[k] && mj[k]) {
          const w = wArr[k];
          const dx = ri[k] - mx;
          const dy = rj[k] - my;
          cov += w * dx * dy;
          vx += w * dx * dx;
          vy += w * dy * dy;
        }
      }
      if (vx > 1e-12 && vy > 1e-12) {
        const rho = clamp(cov / Math.sqrt(vx * vy), -1, 1);
        matrix[i][j] = matrix[j][i] = rho;
      }
    }
  }
  return matrix;
}

export interface LouvainCommunityResult {
  communities: Array<{
    members: number[];
    meanIntraCorr: number;
    meanInterCorr: number;
    coherenceScore: number;
  }>;
  edgeCount: number;
}

function splitOversizedCommunity(
  nodes: number[],
  corr: Float64Array[],
  maxSize: number,
  minSize: number
): number[][] {
  if (nodes.length <= maxSize) return [nodes];
  // Greedy seed-and-grow partitioning so tightly knit cliques stay together
  const remaining = new Set(nodes);
  const out: number[][] = [];

  while (remaining.size > 0) {
    if (remaining.size <= maxSize) {
      out.push(Array.from(remaining));
      break;
    }
    const arr = Array.from(remaining);
    let seedA = arr[0];
    let seedB = arr[1];
    let bestSeedCorr = -Infinity;
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const c = corr[arr[i]][arr[j]];
        if (c > bestSeedCorr) {
          bestSeedCorr = c;
          seedA = arr[i];
          seedB = arr[j];
        }
      }
    }
    const group = [seedA, seedB];
    remaining.delete(seedA);
    remaining.delete(seedB);

    while (group.length < maxSize && remaining.size > 0) {
      let bestNode = -1;
      let bestAvg = -Infinity;
      for (const cand of remaining) {
        let sum = 0;
        for (const g of group) sum += corr[cand][g];
        const avg = sum / group.length;
        if (avg > bestAvg) {
          bestAvg = avg;
          bestNode = cand;
        }
      }
      if (bestNode < 0) break;
      group.push(bestNode);
      remaining.delete(bestNode);
    }
    if (group.length >= minSize) out.push(group);
  }
  return out;
}

/**
 * Mutual top-k sparsified graph + pure-TS Louvain modularity optimization (resolution gamma).
 * Caps/splits oversized communities cleanly to [minSize, maxSize] and computes coherenceScore.
 */
export function detectLouvainClusters(
  corrMatrix: Float64Array[],
  options?: {
    minEdgeCorr?: number;
    knnK?: number;
    gamma?: number;
    minSize?: number;
    maxSize?: number;
  }
): LouvainCommunityResult {
  const N = corrMatrix.length;
  const minEdgeCorr = options?.minEdgeCorr ?? CLUSTER_DEFAULT_MIN_EDGE_CORR;
  const knnK = options?.knnK ?? CLUSTER_DEFAULT_KNN_K;
  const gamma = options?.gamma ?? CLUSTER_DEFAULT_LOUVAIN_GAMMA;
  const minSize = options?.minSize ?? 3;
  const maxSize = options?.maxSize ?? 10;

  if (N < minSize) return { communities: [], edgeCount: 0 };

  // 1. Identify top-k neighbors per node
  const topK: Set<number>[] = Array.from({ length: N }, () => new Set<number>());
  for (let i = 0; i < N; i++) {
    const nbrs: Array<{ j: number; w: number }> = [];
    for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const w = corrMatrix[i][j];
      if (Number.isFinite(w) && w >= minEdgeCorr) nbrs.push({ j, w });
    }
    nbrs.sort((a, b) => b.w - a.w || a.j - b.j);
    for (const item of nbrs.slice(0, knnK)) topK[i].add(item.j);
  }

  // 2. Build symmetric mutual-kNN adjacency list
  const adj: Array<Array<{ to: number; w: number }>> = Array.from({ length: N }, () => []);
  const degree = new Float64Array(N);
  let totalEdgeWeight2 = 0;
  let edgeCount = 0;

  for (let i = 0; i < N; i++) {
    for (const j of topK[i]) {
      if (j <= i) continue;
      if (!topK[j].has(i)) continue;
      const w = Math.max(0, corrMatrix[i][j]);
      if (w < minEdgeCorr) continue;
      adj[i].push({ to: j, w });
      adj[j].push({ to: i, w });
      degree[i] += w;
      degree[j] += w;
      totalEdgeWeight2 += 2 * w;
      edgeCount++;
    }
  }

  if (edgeCount === 0 || totalEdgeWeight2 <= 1e-12) {
    return { communities: [], edgeCount: 0 };
  }

  // 3. Deterministic Louvain local modularity move phase (resolution gamma)
  const comm = new Int32Array(N);
  const commTot = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    comm[i] = i;
    commTot[i] = degree[i];
  }

  const inv2m = 1 / totalEdgeWeight2;
  for (let pass = 0; pass < 16; pass++) {
    let moved = false;
    for (let i = 0; i < N; i++) {
      if (!adj[i].length) continue;
      const ki = degree[i];
      const curC = comm[i];
      const wToComm = new Map<number, number>();
      for (const e of adj[i]) {
        const c = comm[e.to];
        wToComm.set(c, (wToComm.get(c) || 0) + e.w);
      }

      // Remove node i from its current community
      commTot[curC] -= ki;
      const kInCur = wToComm.get(curC) || 0;
      let bestC = curC;
      let bestGain = 0;

      // Baseline modularity delta for keeping in curC
      const curGain = kInCur - gamma * ki * commTot[curC] * inv2m;
      for (const [candC, kInCand] of wToComm.entries()) {
        if (candC === curC) continue;
        const gain = kInCand - gamma * ki * commTot[candC] * inv2m;
        const delta = gain - curGain;
        if (delta > bestGain + 1e-9 || (Math.abs(delta - bestGain) <= 1e-9 && delta > 1e-9 && candC < bestC)) {
          bestGain = delta;
          bestC = candC;
        }
      }

      comm[i] = bestC;
      commTot[bestC] += ki;
      if (bestC !== curC) moved = true;
    }
    if (!moved) break;
  }

  // 4. Group & split/cap communities to [minSize, maxSize]
  const rawGroups = new Map<number, number[]>();
  for (let i = 0; i < N; i++) {
    if (!adj[i].length) continue;
    let list = rawGroups.get(comm[i]);
    if (!list) { list = []; rawGroups.set(comm[i], list); }
    list.push(i);
  }

  const boundedGroups: number[][] = [];
  for (const grp of rawGroups.values()) {
    if (grp.length < minSize) continue;
    if (grp.length <= maxSize) {
      boundedGroups.push(grp);
    } else {
      boundedGroups.push(...splitOversizedCommunity(grp, corrMatrix, maxSize, minSize));
    }
  }

  // 5. Compute cluster coherence = meanIntraResidualCorr - meanInterResidualCorr
  const communities = boundedGroups.map(members => {
    const memberSet = new Set(members);
    let intraSum = 0, intraCnt = 0;
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        intraSum += corrMatrix[members[i]][members[j]];
        intraCnt++;
      }
    }
    const meanIntra = intraCnt > 0 ? intraSum / intraCnt : 0;

    let interSum = 0, interCnt = 0;
    for (const u of members) {
      for (let v = 0; v < N; v++) {
        if (memberSet.has(v)) continue;
        interSum += corrMatrix[u][v];
        interCnt++;
      }
    }
    const meanInter = interCnt > 0 ? interSum / interCnt : 0;
    const coherenceScore = round2(meanIntra - meanInter);

    return {
      members,
      meanIntraCorr: round2(meanIntra),
      meanInterCorr: round2(meanInter),
      coherenceScore,
    };
  });

  communities.sort((a, b) => b.coherenceScore - a.coherenceScore || b.meanIntraCorr - a.meanIntraCorr);
  return { communities, edgeCount };
}

/**
 * Empirical Bayes Log-Odds ("Fightin' Words" / Monroe et al.) burst z-score
 * comparing distinct companies in recent 30D window vs prior 180D baseline.
 */
export function computeMonroeBurstZ(
  cRec: number,
  nRec: number,
  cBase: number,
  nBase: number,
  alpha: number = MONROE_DEFAULT_ALPHA
): number {
  const cr = Math.max(0, cRec);
  const nr = Math.max(cr + 1, nRec);
  const cb = Math.max(0, cBase);
  const nb = Math.max(cb + 1, nBase);

  const num =
    Math.log((cr + alpha) / (nr - cr + alpha)) -
    Math.log((cb + alpha) / (nb - cb + alpha));
  const denom = Math.sqrt(1 / (cr + alpha) + 1 / (cb + alpha));
  if (!(denom > 0) || !Number.isFinite(num)) return 0;
  return round2(num / denom);
}

/**
 * Hybrid Reciprocal Rank Fusion (RRF):
 *   RRF(s) = vecWeight / (k + rank_vec(s)) + lexWeight / (k + rank_lex(s))
 * Ranks are 1-indexed. Unlisted symbols contribute 0 from that modality.
 */
export function computeHybridRrfScores(
  vecRankedIds: string[],
  lexRankedIds: string[],
  options?: { k?: number; vecWeight?: number; lexWeight?: number }
): Array<{ id: string; score: number; vecRank: number | null; lexRank: number | null }> {
  const k = options?.k ?? RRF_DEFAULT_K;
  const vw = options?.vecWeight ?? 0.55;
  const lw = options?.lexWeight ?? 0.45;

  const map = new Map<string, { score: number; vecRank: number | null; lexRank: number | null }>();
  vecRankedIds.forEach((id, idx) => {
    const rank = idx + 1;
    const prev = map.get(id) || { score: 0, vecRank: null, lexRank: null };
    prev.score += vw / (k + rank);
    prev.vecRank = rank;
    map.set(id, prev);
  });
  lexRankedIds.forEach((id, idx) => {
    const rank = idx + 1;
    const prev = map.get(id) || { score: 0, vecRank: null, lexRank: null };
    prev.score += lw / (k + rank);
    prev.lexRank = rank;
    map.set(id, prev);
  });

  return Array.from(map.entries())
    .map(([id, v]) => ({ id, score: v.score, vecRank: v.vecRank, lexRank: v.lexRank }))
    .sort((a, b) => b.score - a.score || (a.lexRank ?? 999999) - (b.lexRank ?? 999999));
}

/**
 * Exact Spearman Rank Information Coefficient (IC) between two equal-length numeric series.
 */
export function computeSpearmanRankIc(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  const fx: number[] = [];
  const fy: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) {
      fx.push(xs[i]);
      fy.push(ys[i]);
    }
  }
  if (fx.length < 5) return null;
  const rx = fractionalRanks(fx);
  const ry = fractionalRanks(fy);
  const len = rx.length;
  let mx = 0, my = 0;
  for (let i = 0; i < len; i++) { mx += rx[i]; my += ry[i]; }
  mx /= len;
  my /= len;
  let cov = 0, vx = 0, vy = 0;
  for (let i = 0; i < len; i++) {
    const dx = rx[i] - mx;
    const dy = ry[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (vx <= 1e-12 || vy <= 1e-12) return null;
  return Math.round((cov / Math.sqrt(vx * vy)) * 1000) / 1000;
}
