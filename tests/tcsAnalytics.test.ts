import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  INDIA_TCS_TAXONOMY,
  TCS_THEME_BY_SLUG,
  VALID_TCS_SLUGS,
  mapIndustryToDefaultTcsSlug,
} from '../src/services/tcsTaxonomy.js';
import {
  filterHighSignalFilings,
  retrieveTopCandidateThemes,
} from '../src/services/tcsClassificationService.js';
import {
  classifyTcsWeinsteinStage,
  classifyGroupStageHealth,
  assignDescendingRanks,
  computeRankDelta,
  slugifyGroupName,
  buildTcsMapPayload,
  getMarketHighLowOverview,
  type TcsAnalyticsSnapshot,
} from '../src/services/tcsAnalyticsService.js';
import { isMaterialFilingForStaleness } from '../src/services/themeProfileSearchService.js';
import { computeLocalSemanticVector } from '../src/services/embeddingClient.js';

describe('India-TCS Taxonomy (100 curated themes)', () => {
  it('contains exactly 100 unique valid theme slugs across 8 categories', () => {
    assert.equal(INDIA_TCS_TAXONOMY.length, 100);
    assert.equal(VALID_TCS_SLUGS.size, 100);
    assert.equal(TCS_THEME_BY_SLUG.size, 100);
    const categories = new Set(INDIA_TCS_TAXONOMY.map(t => t.category));
    assert.equal(categories.size, 8);
    for (const t of INDIA_TCS_TAXONOMY) {
      assert.match(t.slug, /^[a-z0-9-]+$/);
      assert.ok(t.name.length >= 4, `Theme name too short: ${t.slug}`);
      assert.ok(t.description.length >= 20, `Description too short: ${t.slug}`);
      assert.ok(t.keywords.length >= 3, `Too few keywords: ${t.slug}`);
    }
  });

  it('includes all 5 Sprint 1 additions, 3 renames, and merged targets while dropping old duplicates', () => {
    const requiredPresent = [
      'hotels-hospitality-aviation',
      'roads-highways-civil-infra',
      'textiles-home-furnishings',
      'mining-coal-bulk-metals',
      'media-entertainment-gaming',
      'upstream-oil-gas-services',
      'agrochemicals-fertilizers',
      'real-estate-urban-developers',
      'solar-manufacturing-epc',
      'power-cables-wires',
      'power-generation-utilities',
      'cdmo-peptides-cro',
      'animal-health-nutraceuticals',
      'capital-market-infrastructure',
    ];
    for (const slug of requiredPresent) {
      assert.ok(VALID_TCS_SLUGS.has(slug), `Missing expected slug: ${slug}`);
    }

    const removedSlugs = [
      'solar-glass-wafer',
      'cables-conduits-wiring',
      'power-trading-exchanges',
      'contract-research-cro',
      'wellness-nutraceuticals',
      'oilfield-services-equipment',
      'specialty-agrochemicals',
      'real-estate-residential-luxury',
    ];
    for (const slug of removedSlugs) {
      assert.ok(!VALID_TCS_SLUGS.has(slug), `Legacy removed slug still present: ${slug}`);
    }
  });

  it('maps major NSE industries deterministically via mapIndustryToDefaultTcsSlug', () => {
    const cases: Array<[string, string | null, string]> = [
      ['Public Sector Bank', 'Financial Services', 'psu-banks'],
      ['Small Finance Bank', 'Financial Services', 'small-finance-banks'],
      ['Aerospace & Defense', 'Industrials', 'aerospace-defense-primes'],
      ['Power Transmission', 'Utilities', 'power-td-hvdc'],
      ['Heavy Electrical Equipment', 'Capital Goods', 'transformers-switchgear'],
      ['Hotels & Resorts', 'Consumer Discretionary', 'hotels-hospitality-aviation'],
      ['Airlines', 'Services', 'hotels-hospitality-aviation'],
      ['Cotton Textiles & Yarn', 'Textiles', 'textiles-home-furnishings'],
      ['Coal Mining', 'Energy', 'mining-coal-bulk-metals'],
      ['Media & Entertainment', 'Media', 'media-entertainment-gaming'],
      ['Pharmaceuticals', 'Healthcare', 'domestic-branded-formulations'],
      ['Specialty Chemicals', 'Chemicals', 'crams-custom-synthesis-chem'],
      ['Residential Real Estate', 'Realty', 'real-estate-urban-developers'],
      // Substring trap regressions (tile in Textile, api in Capital, car in Healthcare, engine in Engineering, road in Broadband)
      ['Industrial Engineering', 'Capital Goods', 'epc-heavy-engineering'],
      ['Broadband Services', 'Telecom', 'telecom-operators'],
      ['Environmental Services', 'Industrials', 'water-waste-management'],
      ['Wireless Telecom', 'Telecom', 'telecom-operators'],
      ['Capital Goods Machinery', 'Capital Goods', 'epc-heavy-engineering'],
      ['Business Services', 'Commercial Services', 'epc-heavy-engineering'],
      ['Sporting Goods', 'Consumer Cyclical', 'epc-heavy-engineering'],
    ];
    for (const [ind, sec, expected] of cases) {
      const got = mapIndustryToDefaultTcsSlug(ind, sec);
      assert.equal(got, expected, `${ind} => expected ${expected}, got ${got}`);
      assert.ok(VALID_TCS_SLUGS.has(got));
    }
  });
});

describe('India-TCS Filing Pre-Filter & Diversity Picker', () => {
  it('filters future-dated rows, compliance noise, and Screener chrome while keeping high-signal pivots', () => {
    const rows = [
      // Future row (TEXT date beyond today) -> must be dropped
      {
        symbol: 'TEST',
        eventDate: '2026-12-31',
        nlpCategory: 'Order Win',
        headline: 'Future dated Rs 500 Cr HVDC order win',
        rawUrl: 'https://example.com/future.pdf',
      },
      // Too old (> 24 months) -> must be dropped
      {
        symbol: 'TEST',
        eventDate: '2023-05-01',
        nlpCategory: 'Expansion',
        headline: 'Old greenfield capex plant commissioned',
        rawUrl: 'https://example.com/old.pdf',
      },
      // Compliance / LODR noise -> must be dropped
      {
        symbol: 'TEST',
        eventDate: '2026-12-10',
        nlpCategory: 'Announcement',
        headline: 'Closure of Trading Window under SEBI PIT Transcript AI Summary PPT',
        rawUrl: 'https://example.com/noise1.pdf',
      },
      {
        symbol: 'TEST',
        eventDate: '2026-12-09',
        nlpCategory: 'Announcement',
        headline: 'Postal Ballot Voting Results and Scrutinizer Report',
        rawUrl: 'https://example.com/noise2.pdf',
      },
      {
        symbol: 'TEST',
        eventDate: '2026-12-08',
        nlpCategory: 'Announcement',
        headline: 'Board Meeting Intimation pursuant to Reg 30',
        rawUrl: 'https://example.com/noise3.pdf',
      },
      {
        symbol: 'TEST',
        eventDate: '2026-12-07',
        nlpCategory: 'Credit Rating',
        headline: 'CRISIL reaffirms AA+ rating for bank facilities',
        rawUrl: 'https://example.com/noise4.pdf',
      },
      {
        symbol: 'TEST',
        eventDate: '2026-12-06',
        nlpCategory: 'Announcement',
        headline: 'SAST Regulation disclosure of shareholding',
        rawUrl: 'https://example.com/noise5.pdf',
      },
      // Valid high-signal filings across months
      {
        symbol: 'TEST',
        eventDate: '2026-11-15',
        nlpCategory: 'Order Win',
        headline: 'Company bags Rs 850 Cr HVDC transformer order Transcript AI Summary PPT',
        rawUrl: 'https://example.com/order1.pdf',
      },
      {
        symbol: 'TEST',
        eventDate: '2026-06-12',
        nlpCategory: 'Expansion',
        headline: 'Greenfield BESS manufacturing facility capex Rs 400 Cr approved',
        rawUrl: 'https://example.com/capex1.pdf',
      },
      {
        symbol: 'TEST',
        eventDate: '2025-09-20',
        nlpCategory: 'Acquisition',
        headline: 'Joint venture MOU signed for semiconductor OSAT packaging',
        rawUrl: 'https://example.com/jv1.pdf',
      },
    ];

    const out = filterHighSignalFilings(rows, { todayIso: '2026-12-30', monthsBack: 24, maxCount: 12 });
    assert.equal(out.length, 3);
    assert.deepEqual(
      out.map(f => f.date),
      ['2026-11-15', '2026-06-12', '2025-09-20']
    );
    assert.ok(!/transcript|ai summary|ppt/i.test(out[0].text), `Screener chrome leaked: ${out[0].text}`);
    assert.equal(out[0].rawUrl, 'https://example.com/order1.pdf');
  });

  it('enforces trailing 24M month diversity (max 2 per calendar month first)', () => {
    const rows = [
      // 4 high-signal filings in Dec 2026
      ...Array.from({ length: 4 }, (_, i) => ({
        symbol: 'BURST',
        eventDate: `2026-12-0${i + 1}`,
        nlpCategory: 'Order Win',
        headline: `Major railway Kavach contract award batch ${i + 1} worth Rs ${100 + i} Cr`,
        rawUrl: `https://example.com/dec${i}.pdf`,
      })),
      // 2 earlier filings in 2025/mid-2026
      {
        symbol: 'BURST',
        eventDate: '2026-04-10',
        nlpCategory: 'Expansion',
        headline: 'New defense electronics plant commissioned with Rs 250 Cr capex',
        rawUrl: 'https://example.com/apr.pdf',
      },
      {
        symbol: 'BURST',
        eventDate: '2025-08-18',
        nlpCategory: 'Acquisition',
        headline: 'Acquires precision aerospace forging subsidiary for export growth',
        rawUrl: 'https://example.com/aug.pdf',
      },
    ];

    const out = filterHighSignalFilings(rows, { todayIso: '2026-12-30', monthsBack: 24, maxCount: 4 });
    assert.equal(out.length, 4);
    const months = out.map(f => f.date.slice(0, 7));
    assert.equal(months.filter(m => m === '2026-12').length, 2);
    assert.ok(months.includes('2026-04'));
    assert.ok(months.includes('2025-08'));
  });

  it('retrieves relevant top candidate themes in uniform local vector space', () => {
    const themeVecs = new Map<string, Float32Array>();
    for (const t of INDIA_TCS_TAXONOMY) {
      themeVecs.set(t.slug, computeLocalSemanticVector(`${t.name} ${t.description} ${t.keywords.join(' ')}`));
    }
    const text = 'Manufacturer of refrigerant gases R-32, R-134a, PTFE fluoropolymers and fluoro-intermediates for export.';
    const cands = retrieveTopCandidateThemes(computeLocalSemanticVector(text), text.toLowerCase(), themeVecs, 5);
    assert.equal(cands.length, 5);
    assert.equal(cands[0].slug, 'fluorochemicals-refrigerants');
  });
});

describe('India-TCS Weinstein Stages, Health & Multi-Horizon Ranking', () => {
  it('classifies Weinstein S1, S2, S3, and S4 deterministically', () => {
    assert.equal(
      classifyTcsWeinsteinStage({ close: 130, sma50: 120, sma150: 108, sma200: 100, sma200Prev20: 96 }),
      'S2'
    );
    assert.equal(
      classifyTcsWeinsteinStage({ close: 78, sma50: 84, sma150: 95, sma200: 102, sma200Prev20: 106 }),
      'S4'
    );
    assert.equal(
      classifyTcsWeinsteinStage({ close: 101, sma50: 99, sma150: 100, sma200: 100, sma200Prev20: 100 }),
      'S1'
    );
    assert.equal(
      classifyTcsWeinsteinStage({ close: 103, sma50: 102, sma150: 105, sma200: 100, sma200Prev20: 98.5 }),
      'S3'
    );
  });

  it('classifies group health badges cleanly', () => {
    assert.equal(classifyGroupStageHealth(58, 12), 'Strong');
    assert.equal(classifyGroupStageHealth(48, 42), 'Neutral');
    assert.equal(classifyGroupStageHealth(15, 48), 'Weak');
    assert.equal(classifyGroupStageHealth(40, 45), 'Weak');
    assert.equal(classifyGroupStageHealth(35, 30), 'Neutral');
  });

  it('assigns descending ranks and computes superscript rank deltas accurately', () => {
    const ranks = assignDescendingRanks([
      { slug: 'a', val: 12.4 },
      { slug: 'b', val: null },
      { slug: 'c', val: 25.1 },
      { slug: 'd', val: -3.2 },
    ]);
    assert.equal(ranks.get('c'), 1);
    assert.equal(ranks.get('a'), 2);
    assert.equal(ranks.get('d'), 3);
    assert.equal(ranks.has('b'), false);

    assert.equal(computeRankDelta(1, 79), 78);
    assert.equal(computeRankDelta(40, 12), -28);
    assert.equal(computeRankDelta(null, 12), null);
    assert.equal(slugifyGroupName('Oil, Gas & Consumable Fuels'), 'oil-gas-consumable-fuels');
  });
});

describe('India-TCS Sprint 2 Map Payload, H/L Summary & Honest Staleness', () => {
  it('builds compact themesMeta + stocks map with primary slug first', () => {
    const snap = {
      schema_version: 1,
      generatedAt: '2026-12-30T00:00:00Z',
      asOfDate: '2026-12-30',
      universeCount: 2,
      mappedCount: 1,
      fallbackCount: 0,
      marketStageOverview: { total: 2, s1Count: 0, s2Count: 2, s3Count: 0, s4Count: 0, s1Pct: 0, s2Pct: 100, s3Pct: 0, s4Pct: 0, history120d: [] },
      levels: {
        theme: {
          ranks: [{ slug: 'fluorochemicals-refrigerants', name: 'Fluorochemicals & Refrigerants', category: 'Chemicals & Materials', level: 'theme', stockCount: 7, primaryStockCount: 4, ret1d: 1, ret1w: 2, ret1m: 9, ret3m: 15, ret6m: 20, ret12m: 30, trimmedRet1m: 8, rank1d: 1, rank1w: 1, rank1m: 2, rank3m: 1, rank6m: 1, rank12m: 20, rankDelta1m: 9, rankDelta3m: 1, rankDelta6m: 5, topLeaders: [] }],
          stages: [{ slug: 'fluorochemicals-refrigerants', name: 'Fluorochemicals & Refrigerants', category: 'Chemicals & Materials', level: 'theme', stockCount: 7, s1Count: 1, s2Count: 4, s3Count: 0, s4Count: 2, s1Pct: 14.3, s2Pct: 57.1, s3Pct: 0, s4Pct: 28.6, s1PlusS2Pct: 71.4, health: 'Strong' }],
          highsLows: [],
        },
        industry: { ranks: [], stages: [], highsLows: [] },
        sector: { ranks: [], stages: [], highsLows: [] },
      },
      symbolMap: {
        FLUOROCHEM: {
          primary: 'Fluorochemicals & Refrigerants',
          primarySlug: 'fluorochemicals-refrigerants',
          sources: ['profile', 'filing_pivot'],
          themes: [
            { slug: 'ev-battery-materials-cells', name: 'EV Battery Materials & Cells', isPrimary: false, rankOrder: 2 },
            { slug: 'fluorochemicals-refrigerants', name: 'Fluorochemicals & Refrigerants', isPrimary: true, rankOrder: 1 },
          ],
        },
      },
      groupMembers: { theme: {}, industry: {}, sector: {} },
    } as unknown as TcsAnalyticsSnapshot;

    const payload = buildTcsMapPayload(snap);
    assert.equal(payload.themesMeta['fluorochemicals-refrigerants'].rank1m, 2);
    assert.equal(payload.themesMeta['fluorochemicals-refrigerants'].health, 'Strong');
    assert.equal(payload.stocks['FLUOROCHEM'].primary, 'fluorochemicals-refrigerants');
    assert.deepEqual(payload.stocks['FLUOROCHEM'].themes, [
      'fluorochemicals-refrigerants',
      'ev-battery-materials-cells',
    ]);
  });

  it('deduplicates unique NSE stocks when computing fallback market High/Low overview', () => {
    const sharedStock = { symbol: 'AAA', is52wHigh: true, is52wLow: false, within5PctHigh: true, above50Dma: true, above200Dma: true };
    const secondStock = { symbol: 'BBB', is52wHigh: false, is52wLow: true, within5PctHigh: false, above50Dma: false, above200Dma: false };
    const snap = {
      groupMembers: {
        theme: {
          t1: [sharedStock],
          t2: [sharedStock, secondStock],
        },
      },
    } as unknown as TcsAnalyticsSnapshot;
    const hl = getMarketHighLowOverview(snap);
    assert.equal(hl.total, 2);
    assert.equal(hl.new52wHighCount, 1);
    assert.equal(hl.new52wLowCount, 1);
    assert.equal(hl.netHighLow, 0);
    assert.equal(hl.pctAbove50Dma, 50);
  });

  it('excludes routine compliance/LODR/rating noise while keeping material business pivots for staleness', () => {
    assert.equal(isMaterialFilingForStaleness('Closure of Trading Window', '', 'Announcement'), false);
    assert.equal(isMaterialFilingForStaleness('Postal Ballot Voting Results', '', 'Announcement'), false);
    assert.equal(isMaterialFilingForStaleness('Intimation under Reg 30 - Board Meeting Outcome', '', 'Announcement'), false);
    assert.equal(isMaterialFilingForStaleness('CRISIL reaffirms AA+ rating', '', 'Credit Rating'), false);
    assert.equal(isMaterialFilingForStaleness('Announcement under Reg 30 - Analyst / Investor Meet', '', 'Announcement'), false);
    assert.equal(isMaterialFilingForStaleness('Bags Rs 850 Cr HVDC order win', '', 'Order Win'), true);
    assert.equal(isMaterialFilingForStaleness('Reg 30: Commissioned new greenfield BESS plant', '', 'Announcement'), true);
    assert.equal(isMaterialFilingForStaleness('Acquisition of European CDMO subsidiary', '', 'Acquisition'), true);
  });
});
