/**
 * RV/COMP Fundamentals Snapshot Service
 *
 * Combines live NSE universe metrics (market cap rank, percentile staircase,
 * industry median comparisons) with Screener.in financials (TTM sales, profit,
 * EPS, book value, dividend yield, shareholding pattern + QoQ deltas).
 */

import {
  getCompanyFundamentals,
  normalizeScreenerSymbol,
} from '../utils/screenerFundamentals.js';
import { cleanEquitySymbol } from './peerCompsService.js';

export interface BenchmarkMetric {
  value: number | null;
  industryMedian: number | null;
  comparison: 'above' | 'below' | 'inline' | 'na';
  label: string;
}

export interface ShareholdingBucket {
  key: 'promoters' | 'dii' | 'fii' | 'public' | 'others';
  label: string;
  pct: number;
  deltaPts: number | null;
  color: string;
}

export interface RvFundamentalsSnapshot {
  symbol: string;
  companyName: string;
  sector: string;
  industry: string;
  close: number | null;
  changePct: number | null;
  mcapCr: number | null;
  mcapRank: number | null;
  universeCount: number;
  mcapPercentile: number | null; // 0..100 (100 = largest)
  capBucket: 'Small' | 'Mid' | 'Large';
  staircaseBin: number; // 0..29 (29 = largest bar)
  staircaseHeights: number[]; // 30 normalized heights 0..1
  salesTtmCr: number | null;
  profitTtmCr: number | null;
  epsTtm: number | null;
  pe: number | null;
  peIndustryMedian: number | null;
  peComparison: 'above' | 'below' | 'inline' | 'na';
  industryPeerCount: number;
  peerScope: 'industry' | 'sector';
  pb: BenchmarkMetric;
  dividendYield: BenchmarkMetric;
  netMarginPct: number | null; // rupees kept per INR 100 of sales
  operatingMargin: BenchmarkMetric;
  roe: BenchmarkMetric;
  roce: BenchmarkMetric;
  debtToEquity: BenchmarkMetric;
  shareholdingQuarter: string | null;
  shareholdingPrevQuarter: string | null;
  shareholding: ShareholdingBucket[];
  generatedAt: string;
}

const SNAPSHOT_TTL_MS = 10 * 60 * 1000;
const snapshotCache = new Map<string, { ts: number; data: RvFundamentalsSnapshot }>();

function numOrNull(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round2(v: number | null): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  return Math.round(v * 100) / 100;
}

function median(vals: number[]): number | null {
  const clean = vals.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  const res = clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
  return Math.round(res * 100) / 100;
}

function compareMetric(
  value: number | null,
  indMed: number | null,
  tolerancePct = 3,
): { comparison: 'above' | 'below' | 'inline' | 'na'; label: string } {
  if (value === null || indMed === null) {
    return { comparison: 'na', label: 'Industry data unavailable' };
  }
  const base = Math.max(Math.abs(indMed), 0.05);
  const diffPct = ((value - indMed) / base) * 100;
  if (Math.abs(diffPct) <= tolerancePct) {
    return { comparison: 'inline', label: 'In line with industry' };
  }
  if (value > indMed) {
    return { comparison: 'above', label: 'Above its industry' };
  }
  return { comparison: 'below', label: 'Below its industry' };
}

function buildBenchmark(
  value: number | null,
  indMed: number | null,
  suffix: string,
): BenchmarkMetric {
  const rv = round2(value);
  const rm = round2(indMed);
  const { comparison, label } = compareMetric(rv, rm);
  const medFormatted = rm !== null ? `${rm.toFixed(2)}${suffix}` : null;
  return {
    value: rv,
    industryMedian: rm,
    comparison,
    label: medFormatted ? `${label}, ${medFormatted}` : label,
  };
}

function getStockMcapCr(s: any): number | null {
  const direct = numOrNull(s?.mkt_cap_cr);
  if (direct !== null && direct > 0) return direct;
  const basic = numOrNull(s?.market_cap_basic);
  if (basic !== null && basic > 0) return basic / 1e7;
  return null;
}

function getStockTicker(s: any): string {
  return cleanEquitySymbol(String(s?.clean_ticker || s?.ticker || s?.symbol || ''));
}

const MONTH_IDX: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseQuarterTs(raw?: string | null): number {
  const s = String(raw || '').trim();
  const m = s.match(/([A-Za-z]{3})[a-z]*[\s\-']*(\d{2,4})/);
  if (!m) return 0;
  const mon = MONTH_IDX[m[1].toLowerCase()];
  if (mon === undefined) return 0;
  let yr = parseInt(m[2], 10);
  if (yr < 100) yr += 2000;
  return Date.UTC(yr, mon, 1);
}

function sortNewestFirst(items: any[]): any[] {
  return [...items].sort((a, b) => {
    const ta = parseQuarterTs(a?.quarter || a?.quarter_name);
    const tb = parseQuarterTs(b?.quarter || b?.quarter_name);
    return tb - ta;
  });
}

function sumLatest4(vals: Array<number | null | undefined>): number | null {
  const valid = vals.slice(0, 4).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length < 2) return null;
  const sum = valid.reduce((a, b) => a + b, 0);
  // Annualize proportionally only if 2-3 quarters exist
  const scaled = valid.length === 4 ? sum : (sum / valid.length) * 4;
  return Math.round(scaled * 100) / 100;
}

function normalizeShareholding(
  latest: any,
  prev: any,
): ShareholdingBucket[] {
  if (!latest) return [];
  const p = numOrNull(latest.promoters_pct) ?? 0;
  const d = numOrNull(latest.diis_pct ?? latest.dii_pct) ?? 0;
  const f = numOrNull(latest.fiis_pct ?? latest.fii_pct) ?? 0;
  const g = numOrNull(latest.government_pct) ?? 0;
  const pub = numOrNull(latest.public_pct) ?? 0;
  const explicitOthers = numOrNull(latest.others_pct) ?? 0;
  const othersBase = explicitOthers + g;
  const rawSum = p + d + f + pub + othersBase;
  if (rawSum <= 0) return [];
  const residual = Math.max(0, Math.round((100 - (p + d + f + pub + othersBase)) * 100) / 100);
  const others = Math.round((othersBase + (rawSum < 100 ? residual : 0)) * 100) / 100;

  const delta = (currVal: number, prevRaw: any): number | null => {
    if (!prev) return null;
    const pv = numOrNull(prevRaw);
    if (pv === null) return null;
    const diff = Math.round((currVal - pv) * 100) / 100;
    return Math.abs(diff) < 0.005 ? 0 : diff;
  };

  const prevOthersRaw = prev
    ? (numOrNull(prev.others_pct) ?? 0) + (numOrNull(prev.government_pct) ?? 0)
    : null;

  return [
    {
      key: 'promoters',
      label: 'Promoters',
      pct: Math.round(p * 100) / 100,
      deltaPts: delta(p, prev?.promoters_pct),
      color: '#1D6CF2',
    },
    {
      key: 'dii',
      label: 'Indian institutions',
      pct: Math.round(d * 100) / 100,
      deltaPts: delta(d, prev?.diis_pct ?? prev?.dii_pct),
      color: '#0D858E',
    },
    {
      key: 'fii',
      label: 'Foreign institutions',
      pct: Math.round(f * 100) / 100,
      deltaPts: delta(f, prev?.fiis_pct ?? prev?.fii_pct),
      color: '#D9680C',
    },
    {
      key: 'public',
      label: 'Public',
      pct: Math.round(pub * 100) / 100,
      deltaPts: delta(pub, prev?.public_pct),
      color: '#B82D65',
    },
    {
      key: 'others',
      label: 'Others',
      pct: others,
      deltaPts: prev ? delta(others, prevOthersRaw) : null,
      color: '#DCE1E7',
    },
  ];
}

export async function buildRvFundamentalsSnapshot(
  rawTicker: string,
  universe: any[],
): Promise<RvFundamentalsSnapshot | null> {
  const symbol = cleanEquitySymbol(rawTicker);
  if (!symbol || symbol.startsWith('^')) return null;

  const cached = snapshotCache.get(symbol);
  if (cached && Date.now() - cached.ts < SNAPSHOT_TTL_MS) {
    return cached.data;
  }

  const subject = universe.find((s) => getStockTicker(s) === symbol) || null;
  const screenerSym = normalizeScreenerSymbol(symbol);
  const screenerData = await getCompanyFundamentals(screenerSym).catch(() => null);

  if (!subject && !screenerData) return null;

  const sector = String(subject?.sector || '').trim() || 'NSE Equity';
  const industry = String(subject?.industry || subject?.sector || '').trim() || 'Diversified';
  const companyName = String(
    subject?.description || subject?.company_name || subject?.name || screenerData?.company_name || symbol,
  ).trim();

  // Compute NSE Market Cap Rank & 30-bin ascending staircase
  const mcapList = universe
    .map((s) => ({ sym: getStockTicker(s), mcap: getStockMcapCr(s) }))
    .filter((x): x is { sym: string; mcap: number } => x.mcap !== null && x.mcap > 0)
    .sort((a, b) => b.mcap - a.mcap);

  const universeCount = Math.max(mcapList.length, 1);
  const subjectMcap =
    getStockMcapCr(subject) ??
    numOrNull(screenerData?.ratios?.market_cap_cr) ??
    null;

  let mcapRank: number | null = null;
  if (subjectMcap !== null && mcapList.length > 0) {
    const idx = mcapList.findIndex((x) => x.sym === symbol);
    if (idx >= 0) {
      mcapRank = idx + 1;
    } else {
      mcapRank = mcapList.filter((x) => x.mcap > subjectMcap).length + 1;
    }
  }

  const mcapPercentile =
    mcapRank !== null && universeCount > 1
      ? Math.round(((universeCount - mcapRank) / (universeCount - 1)) * 1000) / 10
      : mcapRank === 1
        ? 100
        : null;

  const capBucket: 'Small' | 'Mid' | 'Large' =
    mcapRank !== null
      ? mcapRank <= 100
        ? 'Large'
        : mcapRank <= 250
          ? 'Mid'
          : 'Small'
      : (subjectMcap ?? 0) >= 50000
        ? 'Large'
        : (subjectMcap ?? 0) >= 15000
          ? 'Mid'
          : 'Small';

  // Smooth ascending staircase bars matching the infographic visual curve (30 bars)
  const BINS = 30;
  const staircaseHeights: number[] = [];
  for (let i = 0; i < BINS; i++) {
    const t = i / (BINS - 1);
    staircaseHeights.push(Math.round((0.12 + 0.88 * Math.pow(t, 2.2)) * 1000) / 1000);
  }
  const staircaseBin =
    mcapPercentile !== null
      ? Math.max(0, Math.min(BINS - 1, Math.round((mcapPercentile / 100) * (BINS - 1))))
      : 15;

  // Build industry peer cohort (fallback to sector if industry has < 2 peers)
  const sameIndustry = universe.filter(
    (s) => getStockTicker(s) !== symbol && String(s?.industry || '').trim().toLowerCase() === industry.toLowerCase(),
  );
  const sameSector = universe.filter(
    (s) => getStockTicker(s) !== symbol && String(s?.sector || '').trim().toLowerCase() === sector.toLowerCase(),
  );
  const peerScope: 'industry' | 'sector' = sameIndustry.length >= 2 ? 'industry' : 'sector';
  const cohort = peerScope === 'industry' ? sameIndustry : sameSector;

  const pickVals = (arr: any[], fn: (s: any) => number | null) =>
    arr.map(fn).filter((v): v is number => v !== null && Number.isFinite(v));

  const peMed = median(pickVals(cohort, (s) => {
    const v = numOrNull(s.pe_ratio ?? s.price_earnings_ttm);
    return v !== null && v > 0 && v < 250 ? v : null;
  }));
  const pbMed = median(pickVals(cohort, (s) => {
    const v = numOrNull(s.pb_ratio ?? s.price_book_fq ?? s.price_book_ratio);
    return v !== null && v > 0 && v < 100 ? v : null;
  }));
  const divMed = median(pickVals(cohort, (s) => {
    const v = numOrNull(s.div_yield ?? s.dividends_yield);
    return v !== null && v >= 0 && v < 30 ? v : null;
  }));
  const opmMed = median(pickVals(cohort, (s) => {
    const v = numOrNull(s.operating_margin_ttm ?? s.opm ?? s.operating_margin_fy);
    return v !== null && v > -100 && v < 100 ? v : null;
  }));
  const roeMed = median(pickVals(cohort, (s) => {
    const v = numOrNull(s.roe ?? s.return_on_equity_fq ?? s.return_on_equity_fy);
    return v !== null && v > -100 && v < 150 ? v : null;
  }));
  const roceMed = median(pickVals(cohort, (s) => {
    const v = numOrNull(
      s.roce ?? s.return_on_capital_employed_fq ?? s.return_on_capital_employed_fy ?? s.return_on_invested_capital_fq,
    );
    return v !== null && v > -100 && v < 150 ? v : null;
  }));
  const deMed = median(pickVals(cohort, (s) => {
    const v = numOrNull(s.debt_to_equity_fq ?? s.debt_to_equity ?? s.debt_to_equity_fy);
    return v !== null && v >= 0 && v < 20 ? v : null;
  }));

  // Subject ratios (TradingView live + Screener fallback)
  const close = round2(numOrNull(subject?.close ?? subject?.ltp ?? screenerData?.ratios?.current_price));
  const changePct = round2(numOrNull(subject?.change ?? subject?.change_pct));
  const pe = round2(
    numOrNull(subject?.pe_ratio ?? subject?.price_earnings_ttm ?? screenerData?.ratios?.stock_pe ?? screenerData?.ratios?.pe),
  );
  const bookVal = numOrNull(screenerData?.ratios?.book_value);
  const pbRaw =
    numOrNull(subject?.pb_ratio ?? subject?.price_book_fq ?? subject?.price_book_ratio) ??
    (close !== null && bookVal !== null && bookVal > 0 ? close / bookVal : null);
  const divRaw = numOrNull(subject?.div_yield ?? subject?.dividends_yield ?? screenerData?.ratios?.dividend_yield_pct);
  const opmRaw = numOrNull(
    subject?.operating_margin_ttm ?? subject?.opm ?? subject?.operating_margin_fy ?? screenerData?.derived_metrics?.latest_opm_pct,
  );
  const roeRaw = numOrNull(subject?.roe ?? subject?.return_on_equity_fq ?? subject?.return_on_equity_fy ?? screenerData?.ratios?.roe_pct);
  const roceRaw = numOrNull(
    screenerData?.ratios?.roce_pct ??
      subject?.roce ??
      subject?.return_on_capital_employed_fq ??
      subject?.return_on_capital_employed_fy ??
      subject?.return_on_invested_capital_fq,
  );
  const deRaw = numOrNull(
    subject?.debt_to_equity_fq ??
      subject?.debt_to_equity ??
      subject?.debt_to_equity_fy ??
      screenerData?.ratios?.debt_to_equity ??
      screenerData?.balance_sheet?.debt_to_equity,
  );

  // TTM Sales, Profit & EPS (strictly latest 4 quarters)
  const qs = Array.isArray(screenerData?.quarters) ? sortNewestFirst(screenerData!.quarters) : [];
  const salesTtmCr = sumLatest4(qs.map((q) => q.sales_cr));
  const tvNetIncCr = (() => {
    const raw = numOrNull(subject?.net_income_ttm);
    if (raw === null) return null;
    // TradingView returns raw INR; convert to Cr when magnitude > 1e6
    return Math.abs(raw) > 1e6 ? Math.round((raw / 1e7) * 100) / 100 : raw;
  })();
  const profitTtmCr = sumLatest4(qs.map((q) => q.net_profit_cr)) ?? tvNetIncCr;
  const epsFromQs = sumLatest4(qs.map((q) => q.eps));
  const epsTtm = round2(epsFromQs ?? (close !== null && pe !== null && pe > 0 ? close / pe : null));

  const netMarginFromTtm =
    salesTtmCr !== null && salesTtmCr > 0 && profitTtmCr !== null
      ? (profitTtmCr / salesTtmCr) * 100
      : null;
  const netMarginPct = round2(numOrNull(subject?.net_margin_ttm ?? subject?.net_margin_fy) ?? netMarginFromTtm);

  const peCmp = compareMetric(pe !== null && pe > 0 ? pe : null, peMed);

  // Shareholding pattern (strictly latest vs previous quarter)
  const shList = Array.isArray(screenerData?.shareholding) ? sortNewestFirst(screenerData!.shareholding) : [];
  const shLatest = shList[0] || null;
  const shPrev = shList[1] || null;
  const shareholding = normalizeShareholding(shLatest, shPrev);

  const snapshot: RvFundamentalsSnapshot = {
    symbol,
    companyName,
    sector,
    industry,
    close,
    changePct,
    mcapCr: round2(subjectMcap),
    mcapRank,
    universeCount,
    mcapPercentile,
    capBucket,
    staircaseBin,
    staircaseHeights,
    salesTtmCr,
    profitTtmCr,
    epsTtm,
    pe: pe !== null && pe > 0 ? pe : null,
    peIndustryMedian: peMed,
    peComparison: peCmp.comparison,
    industryPeerCount: cohort.length,
    peerScope,
    pb: buildBenchmark(pbRaw, pbMed, 'x'),
    dividendYield: buildBenchmark(divRaw, divMed, '%'),
    netMarginPct,
    operatingMargin: buildBenchmark(opmRaw, opmMed, '%'),
    roe: buildBenchmark(roeRaw, roeMed, '%'),
    roce: buildBenchmark(roceRaw, roceMed, '%'),
    debtToEquity: buildBenchmark(deRaw, deMed, 'x'),
    shareholdingQuarter: shLatest?.quarter || null,
    shareholdingPrevQuarter: shPrev?.quarter || null,
    shareholding,
    generatedAt: new Date().toISOString(),
  };

  snapshotCache.set(symbol, { ts: Date.now(), data: snapshot });
  return snapshot;
}
