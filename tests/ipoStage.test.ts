import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyWeinsteinStage,
  formatWeinsteinStageLabel,
  type StageClassificationInput
} from '../src/services/stageAnalysisService.js';

function baseInput(overrides: Partial<StageClassificationInput> = {}): StageClassificationInput {
  return {
    close: 100,
    sma50: null,
    sma200: null,
    ema200: null,
    hi52: 105,
    lo52: 90,
    d1: 1,
    w1: 2,
    m1: null,
    m3: null,
    m6: null,
    y1: null,
    rvol: 1.0,
    mcs: null,
    isBullSnort: false,
    isMyb: false,
    isEp: false,
    ...overrides
  };
}

describe('IPO & short-history Weinstein stage classification', () => {
  it('< 15 bar surging IPO (FIBE profile) classifies as Stage 2 (IPO Breakout), never Stage 4', () => {
    const res = classifyWeinsteinStage(
      baseInput({
        close: 220.86,
        hi52: 227.83,
        lo52: 178,
        d1: 5.42,
        w1: 8.1,
        m1: null,
        retSinceListing: 14.4,
        sma10: 205.25,
        sma20: null,
        sma50: null,
        sma200: null
      })
    );
    assert.equal(res.stage, 2);
    assert.equal(res.pctVs50, null);
    assert.equal(res.pctVs200, null);
    assert.equal(formatWeinsteinStageLabel(res, false, false), 'Stage 2 (IPO Breakout)');
  });

  it('< 15 bar flat/consolidating IPO classifies as Stage 1 (IPO Base)', () => {
    const res = classifyWeinsteinStage(
      baseInput({
        close: 196,
        hi52: 204,
        lo52: 189,
        retSinceListing: 2.1,
        sma10: 195,
        sma20: null,
        sma50: null,
        sma200: null
      })
    );
    assert.equal(res.stage, 1);
    assert.equal(formatWeinsteinStageLabel(res, false, false), 'Stage 1 (IPO Base)');
  });

  it('40–49 bar surging IPO (TONBO profile) classifies as Stage 2 (IPO Breakout)', () => {
    const res = classifyWeinsteinStage(
      baseInput({
        close: 1756.5,
        hi52: 1775,
        lo52: 1120,
        m1: 11.2,
        retSinceListing: 52.0,
        sma10: 1680,
        sma20: 1620,
        sma50: null,
        sma200: null
      })
    );
    assert.equal(res.stage, 2);
    assert.equal(formatWeinsteinStageLabel(res, false, false), 'Stage 2 (IPO Breakout)');
  });

  it('40–49 bar sideways IPO classifies as Stage 1 (IPO Base)', () => {
    const res = classifyWeinsteinStage(
      baseInput({
        close: 510,
        hi52: 545,
        lo52: 480,
        m1: -2.0,
        retSinceListing: 1.5,
        sma10: 512,
        sma20: 515,
        sma50: null,
        sma200: null
      })
    );
    assert.equal(res.stage, 1);
    assert.equal(formatWeinsteinStageLabel(res, false, false), 'Stage 1 (IPO Base)');
  });

  it('genuinely declining IPO (<= -12% below short MAs) classifies as Stage 4 (IPO Decline)', () => {
    const res = classifyWeinsteinStage(
      baseInput({
        close: 86,
        hi52: 108,
        lo52: 85,
        m1: -14.0,
        retSinceListing: -14.0,
        sma10: 91,
        sma20: 94,
        sma50: null,
        sma200: null
      })
    );
    assert.equal(res.stage, 4);
    assert.equal(formatWeinsteinStageLabel(res, false, false), 'Stage 4 (IPO Decline)');
  });

  it('50–199 bar IPO with real sma50 handles breakout, shallow pullback, topping, and breakdown cleanly', () => {
    // At/above rising 50 DMA -> Stage 2
    const rising = classifyWeinsteinStage(
      baseInput({
        close: 320,
        sma50: 300,
        sma50SlopePct: 1.4,
        m1: 6.5,
        hi52: 330
      })
    );
    assert.equal(rising.stage, 2);
    assert.equal(formatWeinsteinStageLabel(rising, true, false), 'Stage 2 (Advancing)');

    // Slight pullback (-2%) onto flat/rising 50 DMA -> Stage 1 (not Stage 4!)
    const pullback = classifyWeinsteinStage(
      baseInput({
        close: 294,
        sma50: 300,
        sma50SlopePct: 0.2,
        m1: -5.5,
        m3: 2.0,
        hi52: 320
      })
    );
    assert.equal(pullback.stage, 1);
    assert.equal(formatWeinsteinStageLabel(pullback, true, false), 'Stage 1 (Basing)');

    // Equality close === sma50 on rising 50 DMA -> Stage 2 (not Stage 4!)
    const exact50 = classifyWeinsteinStage(
      baseInput({
        close: 300,
        sma50: 300,
        sma50SlopePct: 0.8,
        m1: 0,
        hi52: 310
      })
    );
    assert.equal(exact50.stage, 2);

    // Topping after strong 3M run -> Stage 3
    const topping = classifyWeinsteinStage(
      baseInput({
        close: 292,
        sma50: 300,
        sma50SlopePct: -0.2,
        m1: -6,
        m3: 14,
        hi52: 340
      })
    );
    assert.equal(topping.stage, 3);
    assert.equal(formatWeinsteinStageLabel(topping, true, false), 'Stage 3 (Distribution)');

    // Deep breakdown below falling 50 DMA -> Stage 4
    const broken = classifyWeinsteinStage(
      baseInput({
        close: 260,
        sma50: 300,
        sma50SlopePct: -2.0,
        m1: -15,
        m3: -18,
        hi52: 340
      })
    );
    assert.equal(broken.stage, 4);
    assert.equal(formatWeinsteinStageLabel(broken, true, false), 'Stage 4 (Declining)');
  });

  it('zero sma50/sma200 produce null ratios instead of NaN or Infinity', () => {
    const res = classifyWeinsteinStage(
      baseInput({
        close: 150,
        sma50: 0,
        sma200: 0,
        ema200: 0,
        hi52: 155,
        retSinceListing: 10
      })
    );
    assert.equal(res.pctVs50, null);
    assert.equal(res.pctVs200, null);
    assert.equal(res.slopeProxyPct, null);
    assert.equal(Number.isFinite(res.breakoutScore), true);
  });
});
