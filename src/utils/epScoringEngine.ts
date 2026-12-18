/**
 * Unified NSE Episodic Pivot (EP) Scoring Engine v5
 *
 * Shared across both Live Scans (/api/ep/refresh) and Historical Backfill (epBackfill.ts)
 * so rankings, sub-scores, and confidence grades remain 100% consistent.
 *
 * 4-Pillar Institutional Formula:
 *   18% Neglect   - Tight sideways consolidation sweet-spot (-12%..+12%), low prior HV,
 *                   penalizing both Stage-4 falling knives and already-extended runners.
 *   32% Catalyst  - Verified corporate filings + Quarterly Sales/PAT YoY acceleration & turnarounds.
 *   35% Repricing - Stronger Gap >= 4% emphasis, RVOL, Close Location, and NSE Delivery %.
 *   15% Context   - 50/200 DMA overhead-supply filter, 3M/6M base breakout, and liquidity/mcap guard.
 */

export interface EpScoringBar {
  tradeDate?: string;
  high: number;
  low: number;
  close: number;
  volume?: number;
  deliveryPct?: number | null;
}

export interface EpScoringEvent {
  eventDate?: string;
  headline: string;
  catalystScore?: number | null;
  nlpCategory?: string | null;
}

export interface EpScoringFundamental {
  quarter?: string | null;
  resultDate?: string | null;
  revenue?: number | null;
  revenueYoyPct?: number | null;
  netProfit?: number | null;
  netProfitYoyPct?: number | null;
  eps?: number | null;
  epsYoyPct?: number | null;
}

export interface EpScoreV5Input {
  epType: string;
  close: number;
  gapPct: number;
  chgPct: number;
  closeLoc: number;
  rvol: number;
  intradayRangePct: number;
  deliveryPct?: number | null;
  marketCapCr?: number | null;
  avgTurnoverCr?: number | null;
  mlScore?: number | null;
  /** Daily bars strictly PRIOR to the trigger date, ordered chronologically ascending */
  priorBars: EpScoringBar[];
  /** Corporate events within ~14 days up to the trigger date */
  recentEvents?: EpScoringEvent[];
  /** Quarterly fundamentals ordered newest-first (resultDate <= triggerDate) */
  fundamentals?: EpScoringFundamental[];
}

export interface EpScoreV5Result {
  neglectScore: number;
  catalystScore: number;
  repriceScore: number;
  contextScore: number;
  epScore: number;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  contextStatus: 'PASS' | 'WARN' | 'FAIL';
  contextReasons: string[];
  participationStatus: 'PASS' | 'WARN' | 'FAIL';
  participationReasons: string[];
  priceAcceptanceStatus: 'PASS' | 'WARN' | 'FAIL';
  priceAcceptanceReasons: string[];
  scoreVersion: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function computeDailyLogStdDev(closes: number[], window: number): number | null {
  if (closes.length < Math.min(window + 1, 10)) return null;
  const slice = closes.slice(-(window + 1));
  const logRets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    if (slice[i - 1] > 0 && slice[i] > 0) {
      logRets.push(Math.log(slice[i] / slice[i - 1]));
    }
  }
  if (logRets.length < 6) return null;
  const mean = logRets.reduce((s, x) => s + x, 0) / logRets.length;
  const variance = logRets.reduce((s, x) => s + (x - mean) * (x - mean), 0) / logRets.length;
  return Math.sqrt(variance);
}

/**
 * Bell-curve neglect score for prior 3M/6M performance:
 * - Rewards tight sideways bases (-12% to +12% => 1.0)
 * - Penalizes BOTH deep Stage-4 downtrends (falling knives with overhead supply)
 *   AND already-extended parabolic runners.
 */
function scoreSidewaysBasePerf(perfPct: number, idealBand: number, failDrop: number, failRun: number): number {
  if (perfPct >= -idealBand && perfPct <= idealBand) {
    return 1.0;
  }
  if (perfPct < -idealBand) {
    const excessDrop = Math.abs(perfPct) - idealBand;
    const span = Math.max(5, Math.abs(failDrop) - idealBand);
    return clamp(1.0 - (excessDrop / span) * 0.85, 0.15, 1.0);
  }
  const excessRun = perfPct - idealBand;
  const span = Math.max(5, failRun - idealBand);
  return clamp(1.0 - (excessRun / span) * 0.90, 0.10, 1.0);
}

function computeFundamentalCatalystModifier(fundamentals: EpScoringFundamental[]): {
  delta: number;
  hasStrongEarnings: boolean;
  isTurnaround: boolean;
} {
  if (!fundamentals || fundamentals.length === 0) {
    return { delta: 0, hasStrongEarnings: false, isTurnaround: false };
  }

  const latest = fundamentals[0];
  let revYoy = latest.revenueYoyPct ?? null;
  let patYoy = latest.netProfitYoyPct ?? null;

  // Fallback YoY calculation from 4 quarters prior if stored YoY is null
  if ((revYoy === null || patYoy === null) && fundamentals.length >= 5) {
    const prevYr = fundamentals[4];
    if (revYoy === null && latest.revenue != null && prevYr.revenue != null && prevYr.revenue > 0) {
      revYoy = ((latest.revenue - prevYr.revenue) / prevYr.revenue) * 100;
    }
    if (patYoy === null && latest.netProfit != null && prevYr.netProfit != null && Math.abs(prevYr.netProfit) > 1e-6) {
      patYoy = ((latest.netProfit - prevYr.netProfit) / Math.abs(prevYr.netProfit)) * 100;
    }
  }

  // Check loss-to-profit turnaround (QoQ or YoY)
  const prevQ = fundamentals[1];
  const prevYr = fundamentals[4];
  const isTurnaround = Boolean(
    latest.netProfit != null &&
    latest.netProfit > 0 &&
    ((prevQ?.netProfit != null && prevQ.netProfit < 0) || (prevYr?.netProfit != null && prevYr.netProfit < 0))
  );

  let delta = 0;
  let hasStrongEarnings = false;

  if (isTurnaround) {
    delta += 14;
    hasStrongEarnings = true;
  } else if (revYoy !== null && patYoy !== null) {
    if (revYoy >= 25 && patYoy >= 50) {
      delta += 16;
      hasStrongEarnings = true;
    } else if (revYoy >= 20 && patYoy >= 25) {
      delta += 11;
      hasStrongEarnings = true;
    } else if (revYoy >= 15 && patYoy >= 15) {
      delta += 6;
    } else if (revYoy >= 20 && patYoy <= -15) {
      // Strong sales offset by sharp PAT contraction (divergence watchpoint)
      delta -= 6;
    } else if (patYoy <= -20 && revYoy < 10) {
      delta -= 10;
    } else if (revYoy < 0 && patYoy < 0) {
      delta -= 9;
    }
  } else if (patYoy !== null) {
    if (patYoy >= 40) {
      delta += 10;
      hasStrongEarnings = true;
    } else if (patYoy <= -25) {
      delta -= 7;
    }
  } else if (revYoy !== null) {
    if (revYoy >= 30) delta += 7;
    else if (revYoy <= -15) delta -= 6;
  }

  // Bonus for consecutive QoQ/YoY sales acceleration
  if (fundamentals.length >= 2 && revYoy !== null && prevQ?.revenueYoyPct != null) {
    if (revYoy >= 20 && revYoy > prevQ.revenueYoyPct + 5 && (patYoy === null || patYoy > 0)) {
      delta += 4;
    }
  }

  return { delta: clamp(delta, -12, 18), hasStrongEarnings, isTurnaround };
}

export function scoreEpisodicPivotV5(input: EpScoreV5Input): EpScoreV5Result {
  const {
    epType,
    close,
    gapPct,
    chgPct,
    closeLoc,
    rvol,
    intradayRangePct,
    deliveryPct = null,
    marketCapCr = null,
    avgTurnoverCr = null,
    mlScore = null,
    priorBars,
    recentEvents = [],
    fundamentals = [],
  } = input;

  const validBars = priorBars.filter((b) => b.close > 0 && b.high > 0 && b.low > 0);
  const closes = validBars.map((b) => b.close);

  // =========================================================================
  // 1. NEGLECT SCORE (0-100, 18% weight) — Tight Base Sweet-Spot
  // =========================================================================
  let nPerf3m = 0.55;
  let nPerf6m = 0.55;
  let nRange = 0.55;
  let nHv20 = 0.55;
  let nHv50 = 0.55;
  let extensionPenalty = 0;

  if (validBars.length >= 10) {
    const lastPriorClose = closes[closes.length - 1];

    // 3M prior performance (60 trading bars)
    if (validBars.length >= 20) {
      const base3m = closes[Math.max(0, closes.length - 60)];
      if (base3m > 0) {
        const perf3m = ((lastPriorClose - base3m) / base3m) * 100;
        nPerf3m = scoreSidewaysBasePerf(perf3m, 12, -45, 45);
      }
    }

    // 6M prior performance (120 trading bars)
    if (validBars.length >= 40) {
      const base6m = closes[Math.max(0, closes.length - 120)];
      if (base6m > 0) {
        const perf6m = ((lastPriorClose - base6m) / base6m) * 100;
        nPerf6m = scoreSidewaysBasePerf(perf6m, 15, -55, 65);
      }
    } else {
      nPerf6m = nPerf3m;
    }

    // Short-term prior extension guard (10D / 20D run-up before trigger day)
    if (validBars.length >= 10) {
      const base10d = closes[Math.max(0, closes.length - 10)];
      if (base10d > 0) {
        const run10d = ((lastPriorClose - base10d) / base10d) * 100;
        if (run10d > 15) {
          extensionPenalty = Math.min(25, Math.round((run10d - 15) * 1.1));
        }
      }
    }

    // Tight 60-day range compression
    const recent60 = validBars.slice(-60);
    let maxHigh60 = -Infinity;
    let minLow60 = Infinity;
    let sumClose60 = 0;
    for (const b of recent60) {
      if (b.high > maxHigh60) maxHigh60 = b.high;
      if (b.low < minLow60) minLow60 = b.low;
      sumClose60 += b.close;
    }
    const avgClose60 = sumClose60 / recent60.length;
    if (avgClose60 > 0 && maxHigh60 >= minLow60) {
      const range60Pct = ((maxHigh60 - minLow60) / avgClose60) * 100;
      // <= 18% range is ultra-tight (1.0); >= 60% range is wide/sloppy (0.0)
      nRange = clamp(1.0 - Math.max(0, range60Pct - 18.0) / 42.0, 0.0, 1.0);
    }

    // Low prior volatility (daily log-return std dev: <=1.5% quiet, >=5.5% noisy)
    const hv20 = computeDailyLogStdDev(closes, 20);
    const hv50 = computeDailyLogStdDev(closes, 50);
    if (hv20 !== null) nHv20 = clamp(1.0 - Math.max(0, hv20 - 0.015) / 0.04, 0.0, 1.0);
    if (hv50 !== null) nHv50 = clamp(1.0 - Math.max(0, hv50 - 0.015) / 0.04, 0.0, 1.0);
    else if (hv20 !== null) nHv50 = nHv20;
  }

  const rawNeglect = (0.30 * nPerf3m + 0.15 * nPerf6m + 0.30 * nRange + 0.15 * nHv20 + 0.10 * nHv50) * 100;
  const neglectScore = Math.round(clamp(rawNeglect - extensionPenalty, 15, 98));

  // =========================================================================
  // 2. CATALYST SCORE (0-100, 32% weight) — Verified Filings + Earnings Acceleration
  // =========================================================================
  let bestFilingScore: number | null = null;
  for (const ev of recentEvents) {
    const h = String(ev.headline || '').trim();
    if (!h || /^general\s+updates$/i.test(h) || /^credit\s+rating$/i.test(h)) continue;
    const rawSc = ev.catalystScore;
    if (rawSc !== null && rawSc !== undefined && !Number.isNaN(Number(rawSc))) {
      const norm = Number(rawSc) <= 1.0 ? Math.round(Number(rawSc) * 100) : Math.round(Number(rawSc));
      if (bestFilingScore === null || norm > bestFilingScore) {
        bestFilingScore = norm;
      }
    }
  }

  const fundMod = computeFundamentalCatalystModifier(fundamentals);
  let catalystScore: number;

  if (bestFilingScore !== null && bestFilingScore >= 55) {
    let typeBoost = 0;
    if (bestFilingScore >= 70) {
      if (epType === 'Story EP') typeBoost = 8;
      else if (epType === 'Turnaround EP') typeBoost = 8;
      else if (epType === 'Volume EP') typeBoost = 5;
      else typeBoost = 4;
    }
    catalystScore = Math.round(clamp(bestFilingScore + typeBoost + fundMod.delta, 40, 98));
  } else {
    // No material corporate filing in DB: realistic type baseline + fundamental modifier + modest tape surprise
    let baseCat = 54;
    if (epType === 'Story EP') baseCat = 68;
    else if (epType === 'Turnaround EP') baseCat = 70;
    else if (epType === 'Delayed EP') baseCat = 60;
    else if (epType === 'Growth EP') baseCat = 58;
    else if (epType === 'Volume EP') baseCat = 52;

    const impliedMoveBoost = clamp((chgPct - 4.0) * 0.65, 0, 9);
    const impliedVolBoost = rvol >= 15 ? 6 : rvol >= 8 ? 4 : rvol >= 4 ? 2 : 0;
    // Cap unconfirmed (no filing + no strong earnings) setups below verified catalysts
    const cap = fundMod.hasStrongEarnings ? 90 : 76;
    catalystScore = Math.round(clamp(baseCat + impliedMoveBoost + impliedVolBoost + fundMod.delta, 35, cap));
  }

  // =========================================================================
  // 3. REPRICING SCORE (0-100, 35% weight) — Stronger Gap >= 4% + RVOL + NSE Delivery %
  // =========================================================================
  let nGap = 0.0;
  if (gapPct >= 15.0) {
    nGap = 1.0;
  } else if (gapPct >= 4.0) {
    // Verified 1Y NSE sweet spot: Gap >= 4% had 57.0% >=15% hit rate (+33.9% avg max)
    nGap = 0.65 + ((gapPct - 4.0) / 11.0) * 0.35;
  } else if (gapPct >= 1.0) {
    nGap = 0.25 + ((gapPct - 1.0) / 3.0) * 0.40;
  } else if (gapPct > 0) {
    nGap = gapPct * 0.20;
  } else {
    nGap = 0.0;
  }

  let nVol = 0.0;
  if (rvol >= 10.0) nVol = 1.0;
  else if (rvol >= 3.0) nVol = 0.55 + ((rvol - 3.0) / 7.0) * 0.45;
  else nVol = clamp(rvol / 5.5, 0.0, 0.55);

  let nClose = 0.0;
  if (closeLoc >= 0.75) nClose = 1.0;
  else if (closeLoc >= 0.50) nClose = 0.50 + ((closeLoc - 0.50) / 0.25) * 0.50;
  else nClose = 0.0;

  const nStrength = clamp((chgPct * 0.7 + intradayRangePct * 0.3) / 15.0, 0.0, 1.0);

  const hasValidDelivery = deliveryPct !== null && deliveryPct !== undefined && !Number.isNaN(Number(deliveryPct)) && Number(deliveryPct) > 0;
  const delivVal = hasValidDelivery ? Number(deliveryPct) : null;

  let repriceRaw: number;
  if (delivVal !== null) {
    let nDeliv = 0.0;
    if (delivVal >= 55) nDeliv = 1.0;
    else if (delivVal >= 35) nDeliv = 0.60 + ((delivVal - 35) / 20) * 0.40;
    else if (delivVal >= 20) nDeliv = 0.25 + ((delivVal - 20) / 15) * 0.35;
    else nDeliv = clamp(delivVal / 80, 0.0, 0.25);

    repriceRaw = (0.42 * nGap + 0.28 * nVol + 0.15 * nClose + 0.10 * nDeliv + 0.05 * nStrength) * 100;
  } else {
    repriceRaw = (0.44 * nGap + 0.31 * nVol + 0.18 * nClose + 0.07 * nStrength) * 100;
  }

  let repriceScore = Math.round(repriceRaw);

  // Strict Qullamaggie / NSE institutional repricing guards
  if (closeLoc < 0.50) {
    repriceScore = Math.min(repriceScore, 30);
  }
  if (rvol < 2.5) {
    repriceScore = Math.min(repriceScore, 45);
  }
  if (gapPct < 0.5) {
    // Intraday pop without a true opening gap: cap below clean physical gap-ups
    repriceScore = Math.min(repriceScore, 68);
  }
  if (delivVal !== null && delivVal < 18 && rvol >= 5.0) {
    // High-volume intraday/operator churn with very low delivery absorption
    repriceScore -= 8;
  }
  repriceScore = clamp(repriceScore, 10, 100);

  // =========================================================================
  // 4. CONTEXT SCORE (0-100, 15% weight) — 50/200 DMA, Base Breakout, Liquidity
  // =========================================================================
  let contextScore = 62;
  const contextReasons: string[] = [];

  if (validBars.length >= 20 && close > 0) {
    const sma50Slice = closes.slice(-50);
    const sma50 = sma50Slice.reduce((s, c) => s + c, 0) / sma50Slice.length;

    const sma200Slice = closes.slice(-200);
    const has200 = validBars.length >= 90;
    const sma200 = sma200Slice.reduce((s, c) => s + c, 0) / sma200Slice.length;

    if (has200 && sma200 > 0) {
      const dist200Pct = ((close - sma200) / sma200) * 100;
      if (close > sma200 && close > sma50) {
        contextScore = 80;
        contextReasons.push('ABOVE_50_AND_200_DMA');
      } else if (close > sma200) {
        contextScore = 72;
        contextReasons.push('ABOVE_200_DMA');
      } else if (close > sma50 && dist200Pct >= -10) {
        contextScore = 64;
        contextReasons.push('RECLAIMING_50_DMA_NEAR_200');
      } else if (dist200Pct >= -15) {
        contextScore = 48;
        contextReasons.push('BELOW_200_DMA_MODERATE_SUPPLY');
      } else {
        contextScore = 28;
        contextReasons.push('DEEP_BELOW_200_DMA_OVERHEAD_SUPPLY');
      }
    } else if (sma50 > 0) {
      if (close > sma50) {
        contextScore = 72;
        contextReasons.push('ABOVE_50_DMA');
      } else {
        contextScore = 46;
        contextReasons.push('BELOW_50_DMA');
      }
    }

    // Multi-month base breakout confirmation
    const high60 = Math.max(...validBars.slice(-60).map((b) => b.high));
    if (close >= high60 * 0.995) {
      contextScore += 12;
      contextReasons.push('BREAKOUT_3M_HIGH');
    }
    if (validBars.length >= 100) {
      const high120 = Math.max(...validBars.slice(-120).map((b) => b.high));
      if (close >= high120 * 0.995) {
        contextScore += 8;
        contextReasons.push('BREAKOUT_6M_HIGH');
      }
    }
  }

  // Micro-cap & liquidity mean-reversion guard
  if (marketCapCr !== null && marketCapCr > 0) {
    if (marketCapCr < 200) {
      contextScore -= 12;
      contextReasons.push('MICROCAP_MEAN_REVERSION_RISK');
    } else if (marketCapCr >= 500 && (avgTurnoverCr === null || avgTurnoverCr >= 10)) {
      contextScore += 6;
      contextReasons.push('INSTITUTIONAL_LIQUIDITY');
    }
  }
  if (avgTurnoverCr !== null && avgTurnoverCr > 0 && avgTurnoverCr < 5) {
    contextScore -= 10;
    contextReasons.push('THIN_TURNOVER');
  }

  contextScore = Math.round(clamp(contextScore, 15, 100));

  // =========================================================================
  // 5. FINAL WEIGHTED EP SCORE & CONFIDENCE
  // =========================================================================
  const heuristicScore =
    0.18 * (neglectScore / 100) +
    0.32 * (catalystScore / 100) +
    0.35 * (repriceScore / 100) +
    0.15 * (contextScore / 100);

  let epScore = heuristicScore;
  if (mlScore !== null && mlScore !== undefined && !Number.isNaN(Number(mlScore))) {
    epScore = 0.50 * clamp(Number(mlScore), 0, 1) + 0.50 * heuristicScore;
  }
  epScore = Number(clamp(epScore, 0.0, 0.99).toFixed(3));

  let confidence: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';
  if (
    (epScore >= 0.72 && repriceScore >= 58 && contextScore >= 55 && rvol >= 2.5) ||
    (epScore >= 0.78 && rvol >= 3.0)
  ) {
    confidence = 'HIGH';
  } else if (
    epScore >= 0.55 ||
    (catalystScore >= 72 && repriceScore >= 50 && contextScore >= 50)
  ) {
    confidence = 'MEDIUM';
  }

  const contextStatus: 'PASS' | 'WARN' | 'FAIL' =
    contextScore >= 60 ? 'PASS' : contextScore >= 42 ? 'WARN' : 'FAIL';

  const priceAcceptanceStatus: 'PASS' | 'WARN' | 'FAIL' =
    closeLoc >= 0.65 ? 'PASS' : closeLoc >= 0.50 ? 'WARN' : 'FAIL';
  const priceAcceptanceReasons: string[] = [
    closeLoc >= 0.75
      ? 'TOP_QUARTILE_CLOSE'
      : closeLoc >= 0.50
      ? 'UPPER_HALF_CLOSE'
      : 'LOWER_HALF_CLOSE',
  ];
  if (gapPct >= 4.0) priceAcceptanceReasons.push('CLEAN_PHYSICAL_GAP_4PCT_PLUS');
  else if (gapPct < 0.5) priceAcceptanceReasons.push('NO_OPENING_GAP');

  const participationReasons: string[] = [
    rvol >= 5.0
      ? 'EXPLOSIVE_VOLUME_5X_PLUS'
      : rvol >= 2.5
      ? 'HIGH_VOLUME_PARTICIPATION'
      : 'MODERATE_VOLUME',
  ];
  if (delivVal !== null) {
    if (delivVal >= 45) participationReasons.push(`HIGH_DELIVERY_${Math.round(delivVal)}PCT`);
    else if (delivVal < 20) participationReasons.push(`LOW_DELIVERY_CHURN_${Math.round(delivVal)}PCT`);
  }
  const participationStatus: 'PASS' | 'WARN' | 'FAIL' =
    rvol >= 2.5 && (delivVal === null || delivVal >= 20)
      ? 'PASS'
      : rvol >= 1.5
      ? 'WARN'
      : 'FAIL';

  return {
    neglectScore,
    catalystScore,
    repriceScore,
    contextScore,
    epScore,
    confidence,
    contextStatus,
    contextReasons,
    participationStatus,
    participationReasons,
    priceAcceptanceStatus,
    priceAcceptanceReasons,
    scoreVersion: 'rules-v5-institutional',
  };
}
