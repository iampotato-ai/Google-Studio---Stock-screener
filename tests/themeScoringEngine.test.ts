import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  empiricalBayesShrink,
  computeCrossSectionalHeatScores,
  classifyLifecycleRegime,
  computeCappedSqrtAdtvWeights,
  computeWinsorizedResidualCorrelation,
  evaluateSympathyCandidate,
  classifyEntryWindow,
  computePivotAndAtrStop,
  HEAT_WEIGHTS,
  type SympathyCandidateInput,
} from '../src/services/themeScoringEngine.js';

function makeBaseCandidate(overrides: Partial<SympathyCandidateInput> = {}): SympathyCandidateInput {
  return {
    symbol: 'TESTCO',
    close: 102,
    sma200: 90,
    sma200SlopePct: 1.5,
    high52w: 112,
    extFrom20DmaPct: 2.0,
    atr10OverAtr50: 0.65,
    range10dPct: 6.5,
    avgVol5dOver50d: 0.62,
    rsRank: 74,
    adtv20dCr: 12,
    ltAsmStage: null,
    stAsmStage: null,
    esmStage: null,
    gsmStage: null,
    isHighEncumbrance: false,
    promoterPledgePct: 0,
    surveillanceChecked: true,
    qRevenueYoyPct: 22,
    qPatYoyPct: 31,
    qEpsYoyPct: 28,
    qTurnaroundPositive: false,
    ttmRevenueYoyPct: 18,
    ttmNetIncomeYoyPct: 24,
    leaderResidualCorr60d: 0.48,
    hasProfileOrCatalystMatch: false,
    catalystBonusPct: 0,
    ...overrides,
  };
}

describe('Empirical Bayes shrinkage', () => {
  it('pulls small-N (4-stock) extremes toward market mean far more than 30-stock industries', () => {
    const marketMean = 0.35;
    const small4 = empiricalBayesShrink(4, 4, marketMean, 6);
    const large30 = empiricalBayesShrink(30, 30, marketMean, 6);

    assert.ok(small4 < 0.65, `Expected 4/4 shrunk < 0.65, got ${small4}`);
    assert.ok(small4 > marketMean, `Expected 4/4 shrunk > market mean`);
    assert.ok(large30 > 0.85, `Expected 30/30 shrunk > 0.85, got ${large30}`);
    assert.ok(Math.abs(1 - small4) > Math.abs(1 - large30) * 2.5);
  });
});

describe('Heat Score monotonicity & fixed weights', () => {
  it('never drops when catalystVelocity moves from 0 to positive (no dynamic re-weighting)', () => {
    const base = [
      { id: 'a', shrunkBreadth50Pct: 80, deltaBreadth20_10d: 18, medianExcessRet20d: 12, medianRupeeVolRatio: 1.8, shrunkTriggerDensity: 0.4, catalystVelocity: 0 },
      { id: 'b', shrunkBreadth50Pct: 55, deltaBreadth20_10d: 6, medianExcessRet20d: 4, medianRupeeVolRatio: 1.2, shrunkTriggerDensity: 0.2, catalystVelocity: 0 },
      { id: 'c', shrunkBreadth50Pct: 25, deltaBreadth20_10d: -10, medianExcessRet20d: -6, medianRupeeVolRatio: 0.8, shrunkTriggerDensity: 0.0, catalystVelocity: 0 },
    ];
    const withCatalyst = base.map((x, idx) => idx === 0 ? { ...x, catalystVelocity: 60 } : x);

    const out0 = computeCrossSectionalHeatScores(base);
    const out1 = computeCrossSectionalHeatScores(withCatalyst);

    const a0 = out0.find(x => x.id === 'a')!;
    const a1 = out1.find(x => x.id === 'a')!;
    assert.equal(a0.catalystPillar, 0);
    assert.equal(a1.catalystPillar, 60);
    assert.ok(a1.heatScore > a0.heatScore, `Expected heat to rise strictly (${a0.heatScore} -> ${a1.heatScore})`);
    assert.equal(a1.heatScore - a0.heatScore, 9); // 0.15 * 60 = 9
    assert.equal(HEAT_WEIGHTS.breadth, 0.45);
    assert.equal(HEAT_WEIGHTS.momentumVol, 0.30);
    assert.equal(HEAT_WEIGHTS.catalyst, 0.15);
    assert.equal(HEAT_WEIGHTS.triggers, 0.10);
  });

  it('computes 10D pivot and 2.2xATR14 stop clamped cleanly between -5% and -12%', () => {
    const tight = computePivotAndAtrStop(100, 98, 1); // raw stop = 97.8 -> clamped to -5% = 95
    assert.equal(tight.pivotPrice, 100);
    assert.equal(tight.atrStopPrice, 95);
    assert.equal(tight.riskPct, 5);

    const wide = computePivotAndAtrStop(100, 98, 10); // raw stop = 78 -> clamped to -12% = 88
    assert.equal(wide.atrStopPrice, 88);
    assert.equal(wide.riskPct, 12);

    const mid = computePivotAndAtrStop(200, 195, 8); // raw stop = 182.4 (-8.8%)
    assert.equal(mid.atrStopPrice, 182.4);
    assert.equal(mid.riskPct, 8.8);
  });
});

describe('Regime-adaptive lifecycle invariance', () => {
  it('classifies identical excess-return breadth profiles identically across bull and bear markets', () => {
    const bullMarketRet20d = 12;
    const bearMarketRet20d = -10;
    const subThemeBull = 18; // +6 excess
    const subThemeBear = -4; // +6 excess

    const bullClass = classifyLifecycleRegime({
      shrunkBreadth50Pct: 68,
      excessRet20d: subThemeBull - bullMarketRet20d,
      deltaBreadth20_10d: 8,
      medianExtFrom50Dma: 7,
      triggeredCount: 2,
      catalystScore: 20,
    });
    const bearClass = classifyLifecycleRegime({
      shrunkBreadth50Pct: 68,
      excessRet20d: subThemeBear - bearMarketRet20d,
      deltaBreadth20_10d: 8,
      medianExtFrom50Dma: 7,
      triggeredCount: 2,
      catalystScore: 20,
    });

    assert.equal(bullClass, 'Accelerating');
    assert.equal(bearClass, 'Accelerating');

    assert.equal(
      classifyLifecycleRegime({
        shrunkBreadth50Pct: 82,
        excessRet20d: 14,
        deltaBreadth20_10d: 10,
        medianExtFrom50Dma: 17,
        triggeredCount: 3,
        catalystScore: 50,
      }),
      'Crowded'
    );

    assert.equal(
      classifyLifecycleRegime({
        shrunkBreadth50Pct: 42,
        excessRet20d: 2,
        deltaBreadth20_10d: 15,
        medianExtFrom50Dma: 4,
        triggeredCount: 1,
        catalystScore: 10,
      }),
      'Emerging'
    );
  });
});

describe('sqrt(ADTV_20d) RRG weight cap', () => {
  it('caps any single stock at <= 15% when >= 7 eligible stocks exist and sums to 1', () => {
    const adtvs = [500, 120, 40, 25, 18, 12, 9, 7, 6, 5]; // extreme giant leader + 9 smaller liquid names
    const res = computeCappedSqrtAdtvWeights(adtvs);
    assert.equal(res.lowLiquidity, false);
    assert.equal(res.capRelaxed, false);
    assert.equal(res.eligibleIndices.length, 10);

    const sum = res.weights.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `Weights sum=${sum}`);
    for (const w of res.weights) {
      assert.ok(w <= 0.15 + 1e-9, `Weight exceeded 15% cap: ${w}`);
    }
    assert.ok(Math.abs(res.weights[0] - 0.15) < 1e-9, `Top leader should be pinned at 15%, got ${res.weights[0]}`);
  });

  it('falls back to INR 1 Cr floor with lowLiquidity flag when < minGroupSize pass INR 5 Cr', () => {
    const res = computeCappedSqrtAdtvWeights([6, 2.5, 1.8, 0.4], { minGroupSize: 3 });
    assert.equal(res.lowLiquidity, true);
    assert.equal(res.capRelaxed, true); // only 3 eligible (< 7)
    assert.deepEqual(res.eligibleIndices, [0, 1, 2]);
    assert.equal(res.weights[3], 0);
  });
});

describe('3-Gate Sympathy Laggard Qualification Filter', () => {
  it('passes a coiled, liquid, clean, correlated stock with quarterly YoY growth (0 penalty)', () => {
    const res = evaluateSympathyCandidate(makeBaseCandidate());
    assert.equal(res.qualified, true);
    assert.deepEqual(res.failedGates, []);
    assert.equal(res.fundamentalsSource, 'quarterly');
    assert.equal(res.penaltyPts, 0);
    assert.ok(res.readinessScore >= 60);
  });

  it('rejects broken (<200 DMA), extended (>+6%), low-liquidity, ASM Stage 2+, and high-pledge stocks', () => {
    assert.ok(evaluateSympathyCandidate(makeBaseCandidate({ close: 80, sma200: 95 })).failedGates.includes('below_200dma'));
    assert.ok(evaluateSympathyCandidate(makeBaseCandidate({ extFrom20DmaPct: 7.5 })).failedGates.includes('ext20_out_of_band'));
    assert.ok(evaluateSympathyCandidate(makeBaseCandidate({ adtv20dCr: 1.5 })).failedGates.includes('adtv_below_3cr'));
    assert.ok(evaluateSympathyCandidate(makeBaseCandidate({ ltAsmStage: 2 })).failedGates.includes('surveillance_restricted'));
    assert.ok(evaluateSympathyCandidate(makeBaseCandidate({ promoterPledgePct: 19 })).failedGates.includes('high_pledge'));
    assert.ok(evaluateSympathyCandidate(makeBaseCandidate({ isHighEncumbrance: true })).failedGates.includes('high_pledge'));
  });

  it('applies the two-tier fundamental waterfall (-5 for TTM fallback, -15 for unverified)', () => {
    const q = evaluateSympathyCandidate(makeBaseCandidate());
    const ttm = evaluateSympathyCandidate(
      makeBaseCandidate({
        qRevenueYoyPct: null,
        qPatYoyPct: null,
        qEpsYoyPct: null,
        ttmRevenueYoyPct: 16,
        ttmNetIncomeYoyPct: 18,
      })
    );
    const none = evaluateSympathyCandidate(
      makeBaseCandidate({
        qRevenueYoyPct: null,
        qPatYoyPct: null,
        qEpsYoyPct: null,
        ttmRevenueYoyPct: null,
        ttmNetIncomeYoyPct: null,
      })
    );
    const ttmFail = evaluateSympathyCandidate(
      makeBaseCandidate({
        qRevenueYoyPct: null,
        qPatYoyPct: null,
        qEpsYoyPct: null,
        ttmRevenueYoyPct: 4,
        ttmNetIncomeYoyPct: 5,
      })
    );

    assert.equal(ttm.qualified, true);
    assert.equal(ttm.fundamentalsSource, 'ttm_fallback');
    assert.equal(ttm.penaltyPts, 5);
    assert.equal(ttm.fundamentalsUnverified, false);

    assert.equal(none.qualified, true);
    assert.equal(none.fundamentalsSource, 'none');
    assert.equal(none.penaltyPts, 15);
    assert.equal(none.fundamentalsUnverified, true);
    assert.ok(q.readinessScore > ttm.readinessScore);
    assert.ok(ttm.readinessScore > none.readinessScore);

    assert.equal(ttmFail.qualified, false);
    assert.ok(ttmFail.failedGates.includes('ttm_growth_weak'));
  });

  it('winsorizes outliers at +/-8% and computes residual correlation properly', () => {
    const market = Array.from({ length: 40 }, (_, i) => Math.sin(i * 0.5) * 0.01);
    const leader = market.map((m, i) => m + (i === 5 ? 0.25 : Math.cos(i * 0.4) * 0.02));
    const target = market.map((m, i) => m + Math.cos(i * 0.4) * 0.02);
    const corrWinsor = computeWinsorizedResidualCorrelation(target, leader, market);
    const corrRaw = computeWinsorizedResidualCorrelation(target, leader, market, { winsorCap: 1.0 });
    assert.ok(corrWinsor !== null && corrRaw !== null);
    assert.ok(corrWinsor > 0.65, `Expected high winsorized residual corr, got ${corrWinsor}`);
    assert.ok(corrWinsor > corrRaw + 0.35, `Expected winsorization to protect against spike (${corrWinsor} vs raw ${corrRaw})`);
  });

  it('classifies entryWindow independently of Heat Score', () => {
    assert.equal(classifyEntryWindow(3, 60), 'FRESH');
    assert.equal(classifyEntryWindow(1, 30), 'PLAYABLE');
    assert.equal(classifyEntryWindow(0, 15), 'EXTENDED');
  });
});
