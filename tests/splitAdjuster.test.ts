import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustCandlesForSplits,
  clusterSplitAndBonusEvents,
  extractCorporateActionEventsFromDbRows,
  KNOWN_DEMERGERS,
  type OhlcvBar
} from '../src/utils/splitAdjuster.js';

function makeSeries(rows: Array<[string, number, number, number, number, number]>): OhlcvBar[] {
  return rows.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));
}

describe('Corporate action read-time adjustment (splits, bonuses, demergers, crash safety)', () => {
  it('seeds all 16 verified 2025–2026 NSE demergers plus HEGAM alias', () => {
    const required = [
      ['VEDL', '2026-04-30'],
      ['BHAGYANGR', '2026-10-08'],
      ['VERANDA', '2026-10-06'],
      ['HEG', '2026-09-07'],
      ['HEGAM', '2026-09-07'],
      ['INDIAGLYCO', '2026-09-02'],
      ['TRIVENI', '2026-07-22'],
      ['DCMSRIND', '2025-12-26'],
      ['ALLCARGO', '2025-11-12'],
      ['SKFINDIA', '2025-10-15'],
      ['TMPV', '2025-10-14'],
      ['SHANKARA', '2025-09-24'],
      ['ABFRL', '2025-05-22'],
      ['RAYMOND', '2025-05-14'],
      ['CHEMBOND', '2025-05-09'],
      ['QUESS', '2025-04-15'],
      ['KESORAMIND', '2025-03-03']
    ];
    for (const [sym, dt] of required) {
      assert.ok(KNOWN_DEMERGERS[sym]?.includes(dt), `Missing ${sym} (${dt})`);
    }
  });

  it('split adjusts pre-ex-date OHLC ÷ f AND Volume × f strictly for date < exDate', () => {
    const bars = makeSeries([
      ['2026-12-21', 54000, 55000, 53500, 54500, 10000],
      ['2026-12-22', 54500, 55200, 54200, 54735, 12000],
      ['2026-12-23', 2815, 3300, 2750, 3270, 200000],
      ['2026-12-24', 3270, 3320, 3200, 3250, 180000],
      ['2026-12-28', 3250, 3310, 3220, 3290, 160000]
    ]);
    // Yahoo recorded only 5:1 on BOSCHLTD; event_refined upgrades to 20:1 from observed 19.444x cliff
    const res = adjustCandlesForSplits(bars, [
      { date: '2026-12-23', numerator: 5, denominator: 1, kind: 'SPLIT', source: 'YAHOO' }
    ], { allowInferred: false });

    assert.equal(res.adjustments.length, 1);
    assert.equal(res.adjustments[0].factor, 20);
    assert.equal(res.adjustments[0].effectiveDate, '2026-12-23');
    assert.equal(res.adjustments[0].volumeScaled, true);

    assert.equal(res.candles[1].close, 2736.75);
    assert.equal(res.candles[1].volume, 240000); // 12,000 * 20
    assert.equal(res.candles[2].open, 2815);     // ex-date bar untouched
    assert.equal(res.candles[2].volume, 200000); // ex-date volume untouched
  });

  it('parses Indian 2:1 bonus as 3:1 price factor (SBCL) and "becomes 20" as 20:1 (BOSCHLTD)', () => {
    const sbclEvents = extractCorporateActionEventsFromDbRows('SBCL', [
      {
        eventDate: '2026-12-28',
        eventType: 'ANNOUNCEMENT',
        headline: 'Board approves 2:1 bonus share allotment'
      }
    ]);
    const bonusEv = sbclEvents.find(e => e.kind === 'BONUS');
    assert.ok(bonusEv);
    assert.equal(bonusEv.numerator, 3);
    assert.equal(bonusEv.denominator, 1);

    const boschEvents = extractCorporateActionEventsFromDbRows('BOSCHLTD', [
      {
        eventDate: '2026-12-23',
        eventType: 'NEWS',
        headline: 'Bosch Shares Today: How One ₹54,735 Share Becomes 20 After Split and Bonus'
      }
    ]);
    const splitEv = boschEvents.find(e => e.kind === 'SPLIT');
    assert.ok(splitEv);
    assert.equal(splitEv.numerator, 20);
    assert.equal(splitEv.denominator, 1);
  });

  it('demerger rebases OHLC ÷ (prevClose / exOpen) and leaves Volume UNSCALED (VEDL)', () => {
    const bars = makeSeries([
      ['2026-04-28', 747, 757.95, 728.7, 739.3, 37978285],
      ['2026-04-29', 745, 780, 732.2, 773.6, 54738724],
      ['2026-04-30', 289.5, 292, 268.7, 271.55, 73870853],
      ['2026-05-04', 277, 296, 274.95, 294.65, 86297119],
      ['2026-05-05', 296.95, 305.9, 292, 303.9, 69612545],
      ['2026-05-06', 310, 318, 308.6, 316.4, 75050951]
    ]);
    const events = extractCorporateActionEventsFromDbRows('VEDL', [], []);
    const res = adjustCandlesForSplits(bars, events, { allowInferred: false });

    assert.equal(res.adjustments.length, 1);
    assert.equal(res.adjustments[0].kind, 'DEMERGER');
    assert.equal(res.adjustments[0].volumeScaled, false);
    assert.equal(res.adjustments[0].effectiveDate, '2026-04-30');
    assert.equal(res.adjustments[0].observedRatio, 2.672);

    // Pre-demerger close aligns seamlessly to ex-date open (289.50)
    assert.equal(res.candles[1].close, 289.5);
    // Pre-demerger volume MUST stay untouched!
    assert.equal(res.candles[0].volume, 37978285);
    assert.equal(res.candles[1].volume, 54738724);
    assert.equal(res.candles[2].open, 289.5);
  });

  it('chains a demerger and a later split newest-to-oldest cumulatively without double-rounding drift', () => {
    const bars = makeSeries([
      ['2026-04-29', 600, 620, 590, 600, 1000],
      ['2026-04-30', 300, 310, 290, 300, 2000], // demerger 2.0x (OHLC / 2, vol unchanged)
      ['2026-05-04', 298, 305, 295, 302, 1800],
      ['2026-05-05', 300, 308, 296, 304, 1700],
      ['2026-06-01', 150, 156, 148, 152, 5000], // split 2:1 (OHLC / 2, vol * 2)
      ['2026-06-02', 152, 158, 150, 155, 4800],
      ['2026-06-03', 155, 160, 153, 158, 4600]
    ]);
    const res = adjustCandlesForSplits(bars, [
      { date: '2026-04-30', numerator: 1, denominator: 1, kind: 'DEMERGER', fromRegistry: true },
      { date: '2026-06-01', numerator: 2, denominator: 1, kind: 'SPLIT', source: 'YAHOO' }
    ], { allowInferred: false });

    assert.equal(res.adjustments.length, 2);
    // Bar before both actions: price / (2 * 2) = 150; volume * 2 (only split scales volume!) = 2000
    assert.equal(res.candles[0].close, 150);
    assert.equal(res.candles[0].volume, 2000);
    // Bar between demerger and split: price / 2 = 150; volume * 2 = 4000
    assert.equal(res.candles[1].close, 150);
    assert.equal(res.candles[1].volume, 4000);
    // Bar on/after split untouched
    assert.equal(res.candles[4].open, 150);
    assert.equal(res.candles[4].volume, 5000);
  });

  it('never auto-rebases an unflagged -55% crash when allowInferred is false', () => {
    const bars = makeSeries([
      ['2026-08-01', 100, 102, 98, 100, 50000],
      ['2026-08-04', 45, 48, 42, 44, 250000],
      ['2026-08-05', 44, 46, 40, 42, 220000],
      ['2026-08-06', 42, 45, 39, 41, 190000],
      ['2026-08-07', 41, 44, 38, 40, 175000]
    ]);
    const res = adjustCandlesForSplits(bars, [], { allowInferred: false });
    assert.equal(res.adjustments.length, 0);
    assert.equal(res.candles[0].close, 100);
    assert.equal(res.candles[1].open, 45);
  });

  it('ignores single-day round-trip bad ticks like CYBERTECH (2025-01-10) even with an event nearby', () => {
    const bars = makeSeries([
      ['2025-01-08', 210, 215, 208, 213, 100000],
      ['2025-01-09', 213, 218, 211, 215.59, 110000],
      ['2025-01-10', 21899, 22000, 20400, 20505, 120000],
      ['2025-01-13', 204.59, 208, 194, 194.79, 95000],
      ['2025-01-14', 195, 202, 193, 200, 88000],
      ['2025-01-15', 200, 206, 198, 204, 84000]
    ]);
    const res = adjustCandlesForSplits(bars, [
      { date: '2025-01-13', numerator: 1, denominator: 1, kind: 'DEMERGER', fromRegistry: true }
    ], { allowInferred: false });
    assert.equal(res.adjustments.length, 0);
    assert.equal(res.candles[1].close, 215.59);
    assert.equal(res.candles[3].open, 204.59);
  });

  it('clusters split + bonus rows within ±10 calendar days into a single combined badge (BOSCHLTD 20:1)', () => {
    const clustered = clusterSplitAndBonusEvents(
      [
        { date: '2026-12-15', ratio: 'Split', numerator: 1, denominator: 1, kind: 'SPLIT', source: 'CORP_EVENT' },
        { date: '2026-12-18', ratio: '4:1', numerator: 4, denominator: 1, kind: 'BONUS', source: 'CORP_EVENT' },
        { date: '2026-12-23', ratio: '5:1', numerator: 5, denominator: 1, kind: 'SPLIT', source: 'YAHOO' },
        { date: '2022-10-12', ratio: '3:2', numerator: 3, denominator: 2, kind: 'SPLIT', source: 'YAHOO' }
      ],
      [
        { effectiveDate: '2026-12-23', factor: 20, ratio: '20:1', kind: 'SPLIT' }
      ],
      10
    );
    assert.equal(clustered.length, 2);
    assert.equal(clustered[0].date, '2022-10-12');
    assert.equal(clustered[0].ratio, '3:2');
    assert.equal(clustered[1].date, '2026-12-23');
    assert.equal(clustered[1].numerator, 20);
    assert.equal(clustered[1].denominator, 1);
    assert.equal(clustered[1].ratio, '20:1 Split + Bonus');
    assert.equal(clustered[1].kind, 'SPLIT');

    // Without observed adjustment, still combines 5:1 split * 4:1 bonus -> 20:1 Split + Bonus anchored to Yahoo ex-date
    const noObs = clusterSplitAndBonusEvents([
      { date: '2026-12-18', ratio: '4:1', numerator: 4, denominator: 1, kind: 'BONUS', source: 'CORP_EVENT' },
      { date: '2026-12-23', ratio: '5:1', numerator: 5, denominator: 1, kind: 'SPLIT', source: 'YAHOO' }
    ]);
    assert.equal(noObs.length, 1);
    assert.equal(noObs[0].date, '2026-12-23');
    assert.equal(noObs[0].ratio, '20:1 Split + Bonus');
  });
});
