import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPriceSpineFromDailyBars,
  computeEventDayReturnPct,
  enforceUniqueMilestoneMonths,
  enforceUniqueQuarterLabels,
  inferAnnouncementMonthKey,
  parseIndianFiscalQuarter,
  isRealCallOrEarningsSource,
  ensureBreakoutInflection,
  detectUnitScaleAnomalies,
  clampSentence,
  stripExitJargon,
  clampStr,
  type DailyBarLite,
  type StorylineMilestone,
} from '../src/services/stockStorylineService.js';
import { repairCurrencyString } from '../src/services/researchReportsService.js';
import {
  packStorylineCallouts,
  computeStemSegments,
  segmentIntersectsRect,
  rectsOverlap,
  PLOT_L,
  PLOT_T,
  PLOT_W,
  PLOT_H,
  type Rect,
} from '../src/services/stockStorylineSvgService.js';

function genDailyBars(values: number[], startIso = '2025-01-01'): DailyBarLite[] {
  const out: DailyBarLite[] = [];
  let dt = new Date(`${startIso}T00:00:00Z`);
  let i = 0;
  while (i < values.length) {
    const dow = dt.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      const c = values[i];
      out.push({
        tradeDate: dt.toISOString().slice(0, 10),
        open: c * 0.995,
        high: c * 1.015,
        low: c * 0.985,
        close: c,
        volume: 100000 + i * 500,
      });
      i++;
    }
    dt = new Date(dt.getTime() + 86_400_000);
  }
  return out;
}

function makeMilestones(monthKeys: string[], closes: number[]): StorylineMilestone[] {
  return monthKeys.map((mk, idx) => ({
    index: idx + 1,
    pinCode: String(idx + 1).padStart(2, '0'),
    monthKey: mk,
    displayMonth: mk,
    closePrice: closes[idx] ?? 1000,
    quarterOrEventLabel: `Q${(idx % 4) + 1} FY26`,
    phaseTitle: `Phase Milestone ${idx + 1}`,
    bullets: [
      'Revenue accelerated +24.5% YoY led by strong CDMO mix shift.',
      'EBITDA margin expanded +320 bps YoY to 38.4% on operating leverage.',
    ],
    isInflection: idx === 5,
    sourceRef: `Q${(idx % 4) + 1} FY26 Tx p.${idx + 3}`,
    eventDate: `${mk}-15`,
    callDayRetPct: idx % 2 === 0 ? 4.2 : -1.4,
  }));
}

function assertCleanPacking(label: string, monthlyCloses: number[]) {
  const monthKeys: string[] = [];
  for (let m = 0; m < monthlyCloses.length; m++) {
    const yr = 2025 + Math.floor(m / 12);
    const mo = String((m % 12) + 1).padStart(2, '0');
    monthKeys.push(`${yr}-${mo}`);
  }
  const n = monthlyCloses.length;
  const minC = Math.min(...monthlyCloses) * 0.88;
  const maxC = Math.max(...monthlyCloses) * 1.15;
  const xOf = (i: number) => PLOT_L + 36 + (i / (n - 1)) * (PLOT_W - 72);
  const yOf = (v: number) => PLOT_T + 14 + ((maxC - v) / (maxC - minC)) * (PLOT_H - 52);

  const curvePts = monthlyCloses.map((c, i) => ({ x: xOf(i), y: yOf(c) }));
  const pinIdxs = [0, 3, 6, 9, 12, 15, 19, 23].filter(i => i < n);
  const milestones = makeMilestones(
    pinIdxs.map(i => monthKeys[i]),
    pinIdxs.map(i => monthlyCloses[i])
  );
  const pinCoords = pinIdxs.map(i => curvePts[i]);
  const bounds: Rect = { x: PLOT_L + 6, y: PLOT_T + 8, w: PLOT_W - 12, h: PLOT_H - 36 };

  const packed = packStorylineCallouts({
    milestones,
    pinCoords,
    curvePts,
    labelObstacles: pinCoords.map(pt => ({ x: pt.x - 18, y: pt.y - 18, w: 36, h: 36 })),
    bounds,
  });

  assert.equal(packed.length, milestones.length, `${label}: all milestones placed`);

  // 1. Zero out-of-bounds cards
  for (const c of packed) {
    assert.ok(c.box.x >= bounds.x - 0.1, `${label}: card ${c.milestone.pinCode} left out of bounds (${c.box.x})`);
    assert.ok(c.box.y >= bounds.y - 0.1, `${label}: card ${c.milestone.pinCode} top out of bounds (${c.box.y})`);
    assert.ok(c.box.x + c.box.w <= bounds.x + bounds.w + 0.1, `${label}: card ${c.milestone.pinCode} right out of bounds`);
    assert.ok(c.box.y + c.box.h <= bounds.y + bounds.h + 0.1, `${label}: card ${c.milestone.pinCode} bottom out of bounds`);
  }

  // 2. Zero card-to-card overlaps
  for (let i = 0; i < packed.length; i++) {
    for (let j = i + 1; j < packed.length; j++) {
      assert.equal(
        rectsOverlap(packed[i].box, packed[j].box, 0),
        false,
        `${label}: cards ${packed[i].milestone.pinCode} and ${packed[j].milestone.pinCode} overlap`
      );
    }
  }

  // 3. Zero card overlaps with the sampled curve polyline
  for (const c of packed) {
    for (let i = 0; i < curvePts.length - 1; i++) {
      const a = curvePts[i];
      const b = curvePts[i + 1];
      for (let s = 0; s <= 10; s++) {
        const t = s / 10;
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        const ptRect: Rect = { x: px - 2, y: py - 2, w: 4, h: 4 };
        assert.equal(
          rectsOverlap(c.box, ptRect, 0),
          false,
          `${label}: card ${c.milestone.pinCode} overlaps curve at (${px.toFixed(1)}, ${py.toFixed(1)})`
        );
      }
    }
  }

  // 4. Zero crossed lower-band or upper-band stems (monotonic left-to-right anchor ordering)
  for (const band of ['lower', 'upper'] as const) {
    const bandCards = packed.filter(c => c.band === band).sort((a, b) => a.pinX - b.pinX);
    for (let i = 0; i < bandCards.length; i++) {
      const a = bandCards[i];
      const aAnchor = Math.max(a.box.x + 18, Math.min(a.box.x + a.box.w - 18, a.pinX));
      for (let j = i + 1; j < bandCards.length; j++) {
        const b = bandCards[j];
        const bAnchor = Math.max(b.box.x + 18, Math.min(b.box.x + b.box.w - 18, b.pinX));
        assert.ok(
          aAnchor <= bAnchor + 0.5,
          `${label}: ${band} stems cross between pin ${a.milestone.pinCode} (${aAnchor.toFixed(1)}) and ${b.milestone.pinCode} (${bAnchor.toFixed(1)})`
        );
      }
    }
  }

  // 5. Zero stem-through-card intersections (no leader stem passes through/behind ANY other card)
  for (let i = 0; i < packed.length; i++) {
    const stems = computeStemSegments(packed[i]);
    for (let j = 0; j < packed.length; j++) {
      if (i === j) continue;
      for (const seg of stems) {
        assert.equal(
          segmentIntersectsRect(seg, packed[j].box, 0),
          false,
          `${label}: stem of pin ${packed[i].milestone.pinCode} passes through card ${packed[j].milestone.pinCode}`
        );
      }
    }
  }
}

test('buildPriceSpineFromDailyBars resamples monthly closes, trough, 52W High, and Stage 2', () => {
  const vals: number[] = [];
  for (let i = 0; i < 500; i++) {
    vals.push(i < 250 ? 5000 + Math.sin(i / 15) * 200 : 5000 + (i - 250) * 20);
  }
  const bars = genDailyBars(vals, '2025-01-01');
  const spine = buildPriceSpineFromDailyBars('TESTCO', bars, 10200, '2026-12-30');

  assert.ok(spine.monthlyPoints.length >= 20 && spine.monthlyPoints.length <= 24);
  assert.equal(spine.latestClose, 10200);
  assert.ok(spine.high52w.price >= 10200);
  assert.ok(spine.trough.close < 5100);
  assert.equal(spine.stageLabel, 'Stage 2 Uptrend');
  assert.ok(spine.totalReturnPct > 80);
});

test('computeEventDayReturnPct computes exact weekday & weekend rollover returns', () => {
  const bars: DailyBarLite[] = [
    { tradeDate: '2026-11-06', open: 100, high: 102, low: 99, close: 100, volume: 1000 }, // Fri
    { tradeDate: '2026-11-09', open: 105, high: 109, low: 104, close: 107.5, volume: 2000 }, // Mon
    { tradeDate: '2026-11-10', open: 107, high: 108, low: 105, close: 105.35, volume: 1500 }, // Tue
  ];
  const wknd = computeEventDayReturnPct(bars, '2026-11-07'); // Saturday -> rolls to Mon 2026-11-09
  assert.ok(wknd);
  assert.equal(wknd.matchedDate, '2026-11-09');
  assert.equal(wknd.retPct, 7.5);

  const wday = computeEventDayReturnPct(bars, '2026-11-10');
  assert.ok(wday);
  assert.equal(wday.matchedDate, '2026-11-10');
  assert.equal(wday.retPct, -2);
});

test('repairCurrencyString, clampStr, and enforceUniqueMilestoneMonths enforce integrity', () => {
  assert.equal(repairCurrencyString('Capex of $70 Cr and USD 50 crore'), 'Capex of INR 70 Cr and INR 50 crore');
  assert.ok(clampStr('**Bold** $50 Cr very long text that keeps going onward', 24).length <= 24);
  assert.ok(clampStr('**Bold** $50 Cr', 40).includes('₹50 Cr'));
  assert.ok(!clampStr('**Bold** $50 Cr', 40).includes('**'));

  const validMonths = ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06'];
  const out = enforceUniqueMilestoneMonths(
    [
      { monthKey: '2025-03' },
      { monthKey: '2025-03' },
      { monthKey: '2025-03' },
      { monthKey: '2025-01' },
    ],
    validMonths
  );
  assert.equal(new Set(out.map(x => x.monthKey)).size, out.length);
  assert.deepEqual(
    out.map(x => x.monthKey),
    [...out.map(x => x.monthKey)].sort()
  );
});

test('4-shape AABB callout packer stress test (zero overlap, inside bounds, clears curve)', () => {
  // 1. Flat-then-rally (Divi's style)
  assertCleanPacking('flat-then-rally', [
    5578, 5500, 5600, 6612, 6810, 6700, 6132, 5690, 6300, 6738, 6477, 6409,
    6200, 5947, 6300, 6667, 6579, 8056, 9467, 9292, 9780, 10800, 12159, 13253,
  ]);

  // 2. Early-rally-then-flat
  assertCleanPacking('early-rally-then-flat', [
    1000, 1400, 1900, 2300, 2600, 2750, 2700, 2650, 2720, 2680, 2690, 2740,
    2710, 2660, 2700, 2680, 2730, 2690, 2670, 2710, 2700, 2720, 2690, 2715,
  ]);

  // 3. V-shape recovery
  assertCleanPacking('v-shape-recovery', [
    2400, 2250, 2050, 1850, 1650, 1480, 1320, 1200, 1120, 1080, 1050, 1120,
    1240, 1390, 1520, 1680, 1840, 1980, 2120, 2250, 2380, 2490, 2610, 2740,
  ]);

  // 4. Steady downtrend
  assertCleanPacking('steady-downtrend', [
    3200, 3100, 2980, 2900, 2780, 2710, 2640, 2550, 2490, 2410, 2360, 2290,
    2200, 2150, 2060, 1990, 1910, 1860, 1790, 1730, 1680, 1610, 1540, 1490,
  ]);
});

test('FLUOROCHEM-style chronology: announcement offset, no duplicate quarters, subtitle & jargon hygiene', () => {
  // SEBI default +2M filing offsets (Mar->May, Jun->Aug, Sep->Nov, Dec->Feb)
  assert.equal(inferAnnouncementMonthKey('Mar 2026')?.announcedMonthKey, '2026-05');
  assert.equal(inferAnnouncementMonthKey('Jun 2026')?.announcedMonthKey, '2026-08');
  assert.equal(inferAnnouncementMonthKey('Sep 2026')?.announcedMonthKey, '2026-11');
  assert.equal(inferAnnouncementMonthKey('Dec 2025')?.announcedMonthKey, '2026-02');
  assert.equal(parseIndianFiscalQuarter('Sep-26')?.label, 'Q2 FY27');

  // Matching transcript overrides default offset
  assert.equal(
    inferAnnouncementMonthKey('Mar 2026', [], [{ quarter: 'Q4 FY26', date: '2026-05-14' }])?.announcedMonthKey,
    '2026-05'
  );

  // Deduplicates repeated Q4 FY26 (keeps transcript-backed card) & strips unreported future Q3 FY27
  const cleaned = enforceUniqueQuarterLabels(
    [
      { monthKey: '2025-05', quarterOrEventLabel: 'Q4 FY25', phaseTitle: 'Steady Year', bullets: ['Rev steady'], sourceRef: '8Q Financials' },
      { monthKey: '2025-11', quarterOrEventLabel: 'Q2 FY26', phaseTitle: 'Margin Shift', bullets: ['OPM up'], sourceRef: '8Q Financials' },
      { monthKey: '2026-03', quarterOrEventLabel: 'Q4 FY26', phaseTitle: 'Stock Trough', bullets: ['Price low'], sourceRef: 'Monthly NSE Closes' },
      { monthKey: '2026-05', quarterOrEventLabel: 'Q4 FY26', phaseTitle: 'FY26 Earnings Call', bullets: ['Beat est', 'Capex raised'], sourceRef: 'Q4 FY26 Transcript', eventDate: '2026-05-20', isInflection: true },
      { monthKey: '2026-08', quarterOrEventLabel: 'Q1 FY27', phaseTitle: 'EV Ramp', bullets: ['Battery chem'], sourceRef: 'Q1 FY27 Transcript', eventDate: '2026-08-06' },
      { monthKey: '2026-11', quarterOrEventLabel: 'Q2 FY27', phaseTitle: 'Earnings Beat', bullets: ['PAT +45%'], sourceRef: 'Q2 FY27 Transcript', eventDate: '2026-11-12' },
      { monthKey: '2026-12', quarterOrEventLabel: 'Q3 FY27', phaseTitle: 'Jolva Plant Visit & Exit', bullets: ['Plant tour'], sourceRef: 'NSE Filing' },
    ],
    'Q2 FY27'
  );
  const qLabels = cleaned.map(m => parseIndianFiscalQuarter(m.quarterOrEventLabel)?.label).filter(Boolean);
  assert.equal(new Set(qLabels).size, qLabels.length, 'must have zero duplicate fiscal quarter labels');
  assert.ok(!qLabels.includes('Q3 FY27'), 'must strip unreported future quarter Q3 FY27');
  assert.ok(cleaned.some(m => m.monthKey === '2026-05' && m.quarterOrEventLabel === 'Q4 FY26'), 'keeps transcript-backed Q4 FY26');
  assert.ok(!cleaned.some(m => /exit/i.test(m.phaseTitle) || /exit/i.test(m.quarterOrEventLabel)), 'strips Exit jargon');

  // Subtitle sentence clamping (never ends with "and..." or dangling "while ... neared")
  const sub = clampSentence('Fluoro surged on strong PTFE margins, battery capex of ₹1,760 Cr and accelerating EV demand in H2 FY27', 74);
  assert.ok(!sub.endsWith('...'));
  assert.ok(!/\b(and|with|to|of|in|while|neared)$/i.test(sub), `dangling word in "${sub}"`);
  assert.ok(sub.length <= 74);

  const sub2 = clampSentence("GFL's core chemicals delivered 45% YoY revenue growth in Q2 FY27 while battery materials neared commercialization", 98);
  assert.equal(sub2, "GFL's core chemicals delivered 45% YoY revenue growth in Q2 FY27");

  // Jargon stripper & trailing "Results" removal
  assert.equal(stripExitJargon('Jolva Plant Visit & Exit'), 'Jolva Plant Visit');
  assert.equal(stripExitJargon('FY26 Exit'), 'FY26 Close');
  assert.equal(stripExitJargon('Q2 FY27 Results'), 'Q2 FY27');

  // Real call/earnings gate for 1D tags
  assert.equal(isRealCallOrEarningsSource('Q2 FY27 Transcript', 'Q2 FY27', 'Earnings Beat'), true);
  assert.equal(isRealCallOrEarningsSource('NSE Filing', 'Rating Update', 'ICRA Rating Reaffirmed'), false);
  assert.equal(isRealCallOrEarningsSource('NSE DailyBar', 'Dec 2026 Peak', '52-Week High'), false);
});

test('FLUOROCHEM right-clustered lower-band pins stay anchored near pin.x with zero crossed stems', () => {
  const closes = [
    3600, 3550, 3450, 3700, 3850, 3600, 3400, 3250, 3300, 3150, 3050, 2950,
    2800, 2900, 2700, 3200, 3450, 3700, 3950, 4200, 4400, 4650, 4922, 4780,
  ];
  const monthKeys = closes.map((_, m) => `${2025 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`);
  const n = closes.length;
  const xOf = (i: number) => PLOT_L + 36 + (i / (n - 1)) * (PLOT_W - 108);
  const yOf = (v: number) => PLOT_T + 14 + ((5600 - v) / (5600 - 2000)) * (PLOT_H - 52);
  const curvePts = closes.map((c, i) => ({ x: xOf(i), y: yOf(c) }));
  // Pins heavily clustered on the right (May 2026, Aug 2026, Nov 2026, Dec 2026)
  const pinIdxs = [2, 6, 10, 14, 16, 19, 22, 23];
  const milestones = makeMilestones(pinIdxs.map(i => monthKeys[i]), pinIdxs.map(i => closes[i]));
  const pinCoords = pinIdxs.map(i => curvePts[i]);
  const bounds: Rect = { x: PLOT_L + 6, y: PLOT_T + 6, w: PLOT_W - 12, h: PLOT_H - 36 };
  const packed = packStorylineCallouts({
    milestones,
    pinCoords,
    curvePts,
    labelObstacles: pinCoords.map(pt => ({ x: pt.x - 18, y: pt.y - 18, w: 36, h: 36 })),
    bounds,
  });

  // Assert lower-band right-side pin (Aug 2026 = index 19) is NOT pulled to left half of chart
  const aug = packed.find(c => c.milestone.monthKey === '2026-08');
  assert.ok(aug, 'Aug 2026 placed');
  assert.ok(aug!.box.x + aug!.box.w / 2 > PLOT_L + PLOT_W * 0.45, `Aug 2026 pulled too far left (center=${(aug!.box.x + aug!.box.w / 2).toFixed(1)})`);

  // Assert zero crossed stems AND zero stem-through-card intersections
  for (const band of ['lower', 'upper'] as const) {
    const bandCards = packed.filter(c => c.band === band).sort((a, b) => a.pinX - b.pinX);
    for (let i = 0; i < bandCards.length - 1; i++) {
      const a = bandCards[i];
      const b = bandCards[i + 1];
      const aAnchor = Math.max(a.box.x + 18, Math.min(a.box.x + a.box.w - 18, a.pinX));
      const bAnchor = Math.max(b.box.x + 18, Math.min(b.box.x + b.box.w - 18, b.pinX));
      assert.ok(aAnchor <= bAnchor + 0.5, `${band} stems crossed between ${a.milestone.pinCode} and ${b.milestone.pinCode}`);
    }
  }
  for (let i = 0; i < packed.length; i++) {
    const stems = computeStemSegments(packed[i]);
    for (let j = 0; j < packed.length; j++) {
      if (i === j) continue;
      for (const seg of stems) {
        assert.equal(
          segmentIntersectsRect(seg, packed[j].box, 0),
          false,
          `stem of pin ${packed[i].milestone.pinCode} passes through card ${packed[j].milestone.pinCode}`
        );
      }
    }
  }
});

test('ensureBreakoutInflection moves flag off negative-PAT trough onto breakout quarter', () => {
  const ms = [
    { monthKey: '2026-05', phaseTitle: 'Turnaround Begins', bullets: ['Rev ₹1,369 Cr (+12% YoY); PAT ₹100 Cr (-48% YoY); OPM 22%'], isInflection: true, sourceRef: 'Q4 FY26 Transcript' },
    { monthKey: '2026-08', phaseTitle: 'Margin Inflection', bullets: ['Rev ₹1,588 Cr (+24% YoY); PAT ₹219 Cr (+20% YoY); OPM 27%'], isInflection: false, sourceRef: 'Q1 FY27 Transcript' },
    { monthKey: '2026-11', phaseTitle: 'Growth Breakout', bullets: ['Rev ₹1,760 Cr (+45% YoY); PAT ₹240 Cr (+42% YoY); OPM 27%'], isInflection: false, sourceRef: 'Q2 FY27 Transcript' },
  ];
  ensureBreakoutInflection(ms, '2026-08');
  assert.equal(ms[0].isInflection, false, 'negative-PAT quarter must not stay highlighted');
  assert.equal(ms[2].isInflection, true, 'positive breakout quarter becomes inflection');

  const sub = clampSentence('GFL delivered 45% YoY revenue growth in Q2 FY27 while battery materials neared full commercial scale', 90);
  assert.ok(!/\b(neared|while|and|as|with)$/i.test(sub), `dangling fragment: "${sub}"`);
});

test('detectUnitScaleAnomalies catches 10x INR Million->Cr segment errors and ₹10K revenue shorthand', () => {
  const quarters = [
    { rawPeriod: 'Jun-26', salesCr: 1021 },
    { rawPeriod: 'Sep-26', salesCr: 1091 },
  ];
  // Buggy SANSERA-like payload (INR Mn mislabeled as ₹ Cr + ambiguous ₹10K Revenue)
  const badHits = detectUnitScaleAnomalies(
    {
      pillars: [{ title: 'ADS Scale', body: 'ADS revenue reached ₹1,643 Cr in Q2 FY27.' }],
      milestones: [
        {
          quarterOrEventLabel: 'Q1 FY27',
          phaseTitle: '₹10K Revenue Milestone',
          bullets: ['Rev ₹1,021 Cr (+22%); ADS revenue hit ₹1,454 Cr in Q1.'],
        },
        {
          quarterOrEventLabel: 'Q2 FY27',
          phaseTitle: 'Strong Growth',
          bullets: ['Order book backlog stands at ₹5,700 Cr across FY27-FY30.'], // valid multi-year backlog — must NOT flag
        },
      ],
    },
    quarters
  );
  assert.ok(badHits.some(h => h.includes('1,643') && h.includes('164.3')), `missing pillar 10x catch: ${JSON.stringify(badHits)}`);
  assert.ok(badHits.some(h => h.includes('1,454') && h.includes('145.4')), `missing milestone 10x catch: ${JSON.stringify(badHits)}`);
  assert.ok(badHits.some(h => h.includes('10K')), `missing ₹10K catch: ${JSON.stringify(badHits)}`);
  assert.ok(!badHits.some(h => h.includes('5,700')), `multi-year backlog falsely flagged: ${JSON.stringify(badHits)}`);

  // Corrected payload (₹164.3 Cr / ₹145.4 Cr / ₹1,000 Cr) must produce zero anomalies
  const cleanHits = detectUnitScaleAnomalies(
    {
      pillars: [{ title: 'ADS Scale', body: 'ADS revenue reached ₹164.3 Cr in Q2 FY27.' }],
      milestones: [
        {
          quarterOrEventLabel: 'Q1 FY27',
          phaseTitle: '₹1,000 Cr Milestone',
          bullets: ['Rev ₹1,021 Cr (+22%); ADS revenue hit ₹145.4 Cr in Q1.'],
        },
      ],
    },
    quarters
  );
  assert.equal(cleanHits.length, 0, `expected 0 anomalies on corrected payload, got ${JSON.stringify(cleanHits)}`);

  // Mixed ₹ Bn and 10x under-scaled backlog (₹5,869.7 Cr vs ₹586.97 Cr / ₹444 Cr) must be caught
  const blHits = detectUnitScaleAnomalies(
    {
      pillars: [{ title: 'Backlog ₹5,869.7 Cr', body: 'Cumulative ADS order backlog ₹586.97 Bn over 5 years.' }],
      milestones: [
        { quarterOrEventLabel: 'Q3 FY26', phaseTitle: 'Backlog Build', bullets: ['Order backlog ₹444 Cr as of Q3.'] },
        { quarterOrEventLabel: 'Q2 FY27', phaseTitle: 'Record Quarter', bullets: ['Order backlog ₹5,869.7 Cr across 5 years.'] },
      ],
    },
    quarters
  );
  assert.ok(blHits.some(h => h.includes('Bn')), `missing ₹ Bn catch: ${JSON.stringify(blHits)}`);
  assert.ok(blHits.some(h => h.includes('444') && h.includes('10')), `missing 10x backlog divide-by-100 catch: ${JSON.stringify(blHits)}`);
});
