import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isIntradayPartialSession } from '../src/services/themeCorpusLoader.js';
import {
  isExchangeListingContext,
  stripScreenerChrome,
  dedupeEmergentSpikesPostLlm,
} from '../src/services/phraseSpikeService.js';
import { computeThemeHeatMomentum, computeExCatalystScaledHeat } from '../src/services/themeHeatSnapshotService.js';
import {
  computeEwmSpearmanCorrelation,
  computeHybridRrfScores,
  computeLedoitWolfCorrelation,
  computeMonroeBurstZ,
  computeTwoFactorResiduals,
  detectLouvainClusters,
} from '../src/services/themeScoringEngine.js';

describe('P1.0 intraday partial-bar exclusion', () => {
  it('excludes today bar at 11:30 IST and includes it at 16:00 IST on matching trading day', () => {
    // 2026-12-30 11:30 IST = 2026-12-30T06:00:00Z (Wednesday)
    const midday = new Date('2026-12-30T06:00:00Z');
    // 2026-12-30 16:00 IST = 2026-12-30T10:30:00Z (Wednesday)
    const postClose = new Date('2026-12-30T10:30:00Z');
    // Weekend Saturday
    const saturday = new Date('2026-12-26T06:00:00Z');

    assert.equal(isIntradayPartialSession('2026-12-30', midday), true);
    assert.equal(isIntradayPartialSession('2026-12-30', postClose), false);
    assert.equal(isIntradayPartialSession('2026-12-29', midday), false);
    assert.equal(isIntradayPartialSession('2026-12-26', saturday), false);
  });
});

describe('P1.2 2-factor residuals, Ledoit-Wolf, EWM Spearman & Louvain clustering', () => {
  it('separates 2 planted thematic clusters and resists a +20% single-day outlier spike', () => {
    const T = 60;
    // Deterministic pseudo-random helper
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff - 0.5) * 2;
    };

    const f1 = new Float64Array(T);
    const f2 = new Float64Array(T);
    const themeA = new Float64Array(T);
    const themeB = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      f1[t] = rand() * 0.012;
      f2[t] = rand() * 0.008;
      themeA[t] = rand() * 0.025;
      themeB[t] = rand() * 0.025;
    }

    // 4 stocks in Theme A (0..3), 4 stocks in Theme B (4..7), 2 noisy unrelated (8..9)
    const series: Float64Array[] = [];
    for (let i = 0; i < 4; i++) {
      const a = new Float64Array(T);
      for (let t = 0; t < T; t++) {
        a[t] = 1.0 * f1[t] + 0.5 * f2[t] + themeA[t] + rand() * 0.006;
      }
      // Single +20% spike on stock 0 should be clipped by +/-8% winsorization
      if (i === 0) a[15] = 0.2;
      series.push(a);
    }
    for (let i = 0; i < 4; i++) {
      const b = new Float64Array(T);
      for (let t = 0; t < T; t++) {
        b[t] = 0.8 * f1[t] - 0.3 * f2[t] + themeB[t] + rand() * 0.006;
      }
      // Single +20% spike on unrelated stock 4 on same day should NOT merge Theme A & Theme B
      if (i === 0) b[15] = 0.2;
      series.push(b);
    }
    for (let i = 0; i < 2; i++) {
      const u = new Float64Array(T);
      for (let t = 0; t < T; t++) u[t] = 1.1 * f1[t] + rand() * 0.02;
      series.push(u);
    }

    const resid = computeTwoFactorResiduals(series, f1, f2, 0.08, 20);
    const lw = computeLedoitWolfCorrelation(resid, 20);
    const spear = computeEwmSpearmanCorrelation(resid, { window: 20, lambda: 0.94, minOverlap: 12 });

    const blended = resid.map((_, i) => {
      const row = new Float64Array(resid.length);
      for (let j = 0; j < resid.length; j++) {
        row[j] = i === j ? 1 : 0.6 * lw.matrix[i][j] + 0.4 * spear[i][j];
      }
      return row;
    });

    const res = detectLouvainClusters(blended, {
      minEdgeCorr: 0.28,
      knnK: 8,
      gamma: 1.3,
      minSize: 3,
      maxSize: 10,
    });

    assert.equal(res.communities.length, 2, `Expected 2 distinct planted clusters, got ${res.communities.length}`);
    const sets = res.communities.map(c => c.members.sort((x, y) => x - y).join(','));
    assert.ok(sets.includes('0,1,2,3'), `Expected cluster [0,1,2,3], got ${JSON.stringify(sets)}`);
    assert.ok(sets.includes('4,5,6,7'), `Expected cluster [4,5,6,7], got ${JSON.stringify(sets)}`);
    assert.ok(res.communities[0].coherenceScore >= 0.4, `Expected high coherence, got ${res.communities[0].coherenceScore}`);
    assert.ok(lw.shrinkage >= 0 && lw.shrinkage <= 1);
  });
});

describe('P1.3 Monroe log-odds burst score', () => {
  it('assigns high z_burst when distinct company count surges vs baseline', () => {
    const zHigh = computeMonroeBurstZ(12, 300, 4, 900, 1.5);
    const zFlat = computeMonroeBurstZ(3, 300, 9, 900, 1.5);
    assert.ok(zHigh >= 2.0, `Expected z_burst >= 2.0, got ${zHigh}`);
    assert.ok(zFlat < 1.0, `Expected flat term z_burst < 1.0, got ${zFlat}`);
  });
});

describe('P1.1 Hybrid RRF fusion ordering', () => {
  it('boosts documents strong in both modalities and honors 0.55 vector / 0.45 lexical weights', () => {
    const fused = computeHybridRrfScores(
      ['SEM_A', 'BOTH_WIN', 'SEM_B'],
      ['LEX_ACRO', 'BOTH_WIN', 'LEX_B'],
      { k: 60, vecWeight: 0.55, lexWeight: 0.45 }
    );
    assert.equal(fused[0].id, 'BOTH_WIN');
    assert.equal(fused[1].id, 'SEM_A'); // 0.55/61 > 0.55/63 > 0.45/61 > 0.45/63
    assert.equal(fused[2].id, 'SEM_B');
    assert.equal(fused[3].id, 'LEX_ACRO');
  });
});

describe('P2 audit fixes — phrase hygiene, BSE/NSE guard, post-LLM dedupe & scoreVersion gating', () => {
  it('strips Screener.in UI chrome and leading date prefixes before n-gram extraction', () => {
    const cleaned = stripScreenerChrome('12 Dec Transcript AI Summary Summary PPT PPT REC Audio Concall HVDC Transformer order');
    assert.ok(!/\b(transcript|summary|ppt|rec|audio|concall|dec)\b/i.test(cleaned), `Chrome leaked: ${cleaned}`);
    assert.ok(/HVDC Transformer order/i.test(cleaned));
  });

  it('excludes BSE/NSE when mentioned strictly inside exchange-listing context', () => {
    assert.equal(isExchangeListingContext('BSE', 'Company shares to list on BSE, NSE next week'), true);
    assert.equal(isExchangeListingContext('NSE', 'Disclosure filed with the NSE pursuant to Reg 30'), true);
    assert.equal(isExchangeListingContext('BSE', 'BSE reports 42% YoY surge in options turnover on BSE'), false);
    assert.equal(isExchangeListingContext('SCHAEFFLER', 'Listed on BSE, NSE'), false);
  });

  it('deduplicates post-LLM emergent spikes by normalized label or >=0.70 symbol Jaccard overlap', () => {
    const res = dedupeEmergentSpikesPostLlm([
      { id: 'emergent-a', label: 'HVDC Grid', zBurst: 5.2, matchedSymbols: ['POWERINDIA', 'GVT&D', 'ABB', 'SIEMENS'] },
      { id: 'emergent-b', label: 'HVDC  Grid!', zBurst: 3.1, matchedSymbols: ['BHEL'] },
      { id: 'emergent-c', label: 'Grid Transformers', zBurst: 4.0, matchedSymbols: ['POWERINDIA', 'GVT&D', 'ABB', 'SIEMENS'] },
      { id: 'emergent-d', label: 'GLP-1 CDMO', zBurst: 4.5, matchedSymbols: ['DIVISLAB', 'SYNGENE', 'NEULANDLAB'] },
    ]);
    assert.equal(res.length, 2);
    assert.deepEqual(res.map(r => r.id), ['emergent-a', 'emergent-d']);
  });

  it('gates heatDelta7d / heatDelta14d strictly to matching scoreVersion (never diffs v1/v2 vs v3)', () => {
    const momMixed = computeThemeHeatMomentum(
      50,
      45,
      '2026-12-30',
      [
        {
          tradeDate: '2026-12-23',
          themeId: 'auto',
          themeName: 'Auto',
          parentSector: 'Auto',
          stockCount: 20,
          heatScore: 22,
          breadth20Pct: 30,
          breadth50Pct: 35,
          breadth200Pct: 50,
          medianRet1w: 1,
          medianRet1m: 2,
          highVolPct: 10,
          lifecycle: 'Cooling',
          source: 'live',
          scoreVersion: 2,
        },
        {
          tradeDate: '2026-12-16',
          themeId: 'auto',
          themeName: 'Auto',
          parentSector: 'Auto',
          stockCount: 20,
          heatScore: 44,
          breadth20Pct: 32,
          breadth50Pct: 38,
          breadth200Pct: 50,
          medianRet1w: 1,
          medianRet1m: 2,
          highVolPct: 10,
          lifecycle: 'Cooling',
          source: 'backfill',
          scoreVersion: 3,
        },
      ],
      3
    );
    assert.equal(momMixed.heatDelta7d, null); // v2 row excluded!
    assert.equal(momMixed.heatDelta14d, 6);   // 50 - 44 from v3 row!
  });

  it('compares ex-catalyst live heat against backfill baselines and full 4-pillar heat against live baselines', () => {
    const exCat = computeExCatalystScaledHeat({ breadth: 50, momentumVol: 50, triggers: 50 });
    assert.equal(exCat, 50);
    const mom = computeThemeHeatMomentum(
      62, // full 4-pillar live heat (boosted by catalyst pillar)
      45,
      '2026-12-30',
      [
        {
          tradeDate: '2026-12-23',
          themeId: 'elec',
          themeName: 'Electronic Components',
          parentSector: 'IT',
          stockCount: 10,
          heatScore: 50,
          breadth20Pct: 40,
          breadth50Pct: 40,
          breadth200Pct: 50,
          medianRet1w: 1,
          medianRet1m: 2,
          highVolPct: 10,
          lifecycle: 'Cooling',
          source: 'backfill',
          scoreVersion: 3,
        },
        {
          tradeDate: '2026-12-16',
          themeId: 'elec',
          themeName: 'Electronic Components',
          parentSector: 'IT',
          stockCount: 10,
          heatScore: 50,
          breadth20Pct: 40,
          breadth50Pct: 40,
          breadth200Pct: 50,
          medianRet1w: 1,
          medianRet1m: 2,
          highVolPct: 10,
          lifecycle: 'Cooling',
          source: 'live',
          scoreVersion: 3,
        },
      ],
      3,
      exCat
    );
    assert.equal(mom.heatDelta7d, 0);   // backfill uses exCat (50 - 50)
    assert.equal(mom.heatDelta14d, 12); // live uses full 4-pillar (62 - 50)
  });
});
