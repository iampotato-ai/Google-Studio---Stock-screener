import fs from 'fs';
import path from 'path';
import yahooFinanceModule from 'yahoo-finance2';
import { RRG_SECTOR_CONSTITUENTS, normalizeRrgSectorName } from '../utils/rrgEngine';
import {
  isNonEquityTrustOrReit,
  resolveStockTaxonomy,
  seedTaxonomyCacheFromRows
} from './stockTaxonomyService';

const YahooFinanceCtor = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooClient = new YahooFinanceCtor({ suppressNotices: ['yahooSurvey'] });

const TV_SCAN_URL = 'https://scanner.tradingview.com/india/scan';
const CACHE_DIR = path.resolve(process.cwd(), 'cache');
const SNAPSHOT_CACHE_PATH = path.join(CACHE_DIR, 'rrg_sector_revenue.json');
const SNAPSHOT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DETAIL_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const BAYESIAN_PRIOR_N = 20;
const MIN_PRIOR_PROFIT_CR = 10;
const INR_PER_CR = 1e7;

const CANONICAL_SECTORS = Object.keys(RRG_SECTOR_CONSTITUENTS);

export type SectorHealth = 'Strong' | 'Steady' | 'Weak';

export interface SectorMover {
  symbol: string;
  name: string;
  profitCr: number;
  priorProfitCr: number;
  yoyPct: number | null;
  multiple: number | null;
  isLoss: boolean;
}

export interface RawConstituent {
  symbol: string;
  name: string;
  tvSector: string;
  tvIndustry: string;
  rrgSector: string;
  marketCapCr: number | null;
  close: number | null;
  salesCr: number | null;
  salesYoy: number | null;
  salesQoq: number | null;
  profitCr: number | null;
  profitYoy: number | null;
  salesTtmCr: number | null;
  profitTtmCr: number | null;
  earningsEpoch: number | null;
  fiscalEndEpoch: number | null;
  perf1m: number | null;
  perf3m: number | null;
  rsi: number | null;
  rsScore: number | null;
  priorProfitCr: number | null;
  turnLabel: 'Turned profitable' | 'Turned to loss' | 'Loss' | null;
  quarters: Record<string, QuarterMetricEntry>;
}

export interface SectorRevenueCard {
  id: string;
  name: string;
  health: SectorHealth;
  narrative: string;
  salesTotalCr: number | null;
  salesMedianYoy: number | null;
  salesSmoothedYoy: number | null;
  profitTotalCr: number | null;
  profitMedianYoy: number | null;
  profitSmoothedYoy: number | null;
  totalCount: number;
  reportedCount: number;
  comparedCount: number;
  salesComparedCount: number;
  profitUpCount: number;
  profitUpPct: number;
  bestMovers: SectorMover[];
  weakMovers: SectorMover[];
  quadrant: string | null;
  rsRatio: number | null;
  rsMomentum: number | null;
  rrgScore: number | null;
  isSweetSpot: boolean;
  weeksInQuadrant: number | null;
}

export interface SectorRevenueSnapshot {
  generatedAt: string;
  source: 'tradingview-live' | 'cache';
  stale: boolean;
  quarterLabel: string;
  quarterKey: string;
  universeCount: number;
  reportedTotal: number;
  comparedTotal: number;
  marketBaseline: {
    salesYoy: number;
    profitYoy: number;
    upPct: number;
  };
  summary: {
    bestSector: { name: string; profitYoy: number | null; smoothedYoy: number | null } | null;
    weakestSector: { name: string; profitYoy: number | null; smoothedYoy: number | null } | null;
    mostReported: { name: string; reported: number; total: number } | null;
  };
  sectors: SectorRevenueCard[];
}

export interface QuarterMetricEntry {
  endDate: string;
  label: string;
  salesCr: number | null;
  priorSalesCr: number | null;
  salesYoy: number | null;
  profitCr: number | null;
  priorProfitCr: number | null;
  profitYoy: number | null;
  turnLabel: 'Turned profitable' | 'Turned to loss' | 'Loss' | null;
}

export interface SectorDetailPayload {
  sector: string;
  generatedAt: string;
  quarterLabel: string;
  enrichedFromYahoo: boolean;
  enrichedCount: number;
  availableQuarters: Array<{ key: string; label: string; isLatestTv: boolean }>;
  totalCount: number;
  reportedCount: number;
  comparedCount: number;
  constituents: Array<{
    symbol: string;
    name: string;
    marketCapCr: number | null;
    close: number | null;
    salesCr: number | null;
    salesYoy: number | null;
    salesQoq: number | null;
    profitCr: number | null;
    profitYoy: number | null;
    turnLabel: 'Turned profitable' | 'Turned to loss' | 'Loss' | null;
    perf1m: number | null;
    perf3m: number | null;
    rsScore: number | null;
    earningsDate: string | null;
    rrgSector: string;
    tvSector: string;
    tvIndustry: string;
    quarters: Record<string, QuarterMetricEntry>;
  }>;
}

interface InternalCachedSnapshot {
  fetchedAt: number;
  snapshot: SectorRevenueSnapshot;
  bySector: Record<string, RawConstituent[]>;
}

interface YahooEnrichCacheEntry {
  fetchedAt: number;
  quarters: Array<{ key: string; label: string }>;
  bySymbol: Record<string, Record<string, QuarterMetricEntry>>;
  enrichedCount: number;
}

let snapshotCache: InternalCachedSnapshot | null = null;
let snapshotInFlight: Promise<InternalCachedSnapshot> | null = null;
const yahooDetailCache = new Map<string, YahooEnrichCacheEntry>();
const yahooInFlight = new Map<string, Promise<YahooEnrichCacheEntry>>();

function finiteOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round1(v: number | null): number | null {
  return v === null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;
}

function round2(v: number | null): number | null {
  return v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100;
}

function median(values: number[]): number | null {
  const nums = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = nums.length >> 1;
  return nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function clampPct(v: number | null): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  // Cap extreme tiny-base outliers only for ranking stability while preserving real sign
  if (v > 9999) return 9999;
  if (v < -999) return -999;
  return Math.round(v * 10) / 10;
}

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function readDiskSnapshot(): InternalCachedSnapshot | null {
  try {
    if (!fs.existsSync(SNAPSHOT_CACHE_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(SNAPSHOT_CACHE_PATH, 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.snapshot || !raw.bySector || !raw.fetchedAt) return null;
    return raw as InternalCachedSnapshot;
  } catch {
    return null;
  }
}

function writeDiskSnapshot(data: InternalCachedSnapshot): void {
  try {
    ensureCacheDir();
    const tmp = `${SNAPSHOT_CACHE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, SNAPSHOT_CACHE_PATH);
  } catch (err: any) {
    console.warn('[RRG Revenue] Could not persist snapshot cache:', err?.message || err);
  }
}

function inferIndianFiscalQuarterLabelFromEpoch(epochSec: number | null): string {
  const d = epochSec && epochSec > 0 ? new Date(epochSec * 1000) : new Date();
  const month = d.getUTCMonth() + 1; // 1..12 (filing month)
  const year = d.getUTCFullYear();
  // Filings occur ~1 month after quarter end:
  // Oct–Dec filings -> Sep quarter (Q2 FY(year+1))
  // Jan–Mar filings -> Dec quarter (Q3 FY(year))
  // Apr–Jun filings -> Mar quarter (Q4 FY(year))
  // Jul–Sep filings -> Jun quarter (Q1 FY(year+1))
  if (month >= 10) return `Q2 FY${String(year + 1).slice(-2)}`;
  if (month >= 7) return `Q1 FY${String(year + 1).slice(-2)}`;
  if (month >= 4) return `Q4 FY${String(year).slice(-2)}`;
  return `Q3 FY${String(year).slice(-2)}`;
}

function quarterEndToIndianLabel(isoDate: string): { key: string; label: string } | null {
  const m = /^(\d{4})-(\d{2})/.exec(String(isoDate || ''));
  if (!m) return null;
  const yyyy = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  // Map quarter-end month to Indian FY quarter
  if (mm >= 5 && mm <= 7) {
    return { key: `${yyyy}-06`, label: `Q1 FY${String(yyyy + 1).slice(-2)}` };
  }
  if (mm >= 8 && mm <= 10) {
    return { key: `${yyyy}-09`, label: `Q2 FY${String(yyyy + 1).slice(-2)}` };
  }
  if (mm >= 11) {
    return { key: `${yyyy}-12`, label: `Q3 FY${String(yyyy + 1).slice(-2)}` };
  }
  if (mm === 1) {
    return { key: `${yyyy - 1}-12`, label: `Q3 FY${String(yyyy).slice(-2)}` };
  }
  return { key: `${yyyy}-03`, label: `Q4 FY${String(yyyy).slice(-2)}` };
}

function computeNarrative(salesYoy: number | null, profitYoy: number | null): string {
  if (salesYoy === null || profitYoy === null) return 'Last year is too small to compare';
  if (salesYoy >= 0 && profitYoy < 0) return 'Sales rose, profit slipped';
  if (salesYoy < 0 && profitYoy < 0) return 'Sales and profit both fell';
  if (salesYoy < 0 && profitYoy >= 0) return 'Profit rose on lower sales';
  if (profitYoy > salesYoy + 5) return 'Profit grew faster than sales';
  if (salesYoy > profitYoy + 5) return 'Sales grew faster than profit';
  return 'Sales and profit grew in step';
}

function computeHealth(profitYoy: number | null, profitUpPct: number): SectorHealth {
  if (profitYoy === null || profitYoy < 0 || profitUpPct < 50) return 'Weak';
  if (profitYoy >= 15 && profitUpPct >= 60) return 'Strong';
  return 'Steady';
}

function computeTurnLabel(
  profitCr: number | null,
  priorProfitCr: number | null,
  profitYoy: number | null
): 'Turned profitable' | 'Turned to loss' | 'Loss' | null {
  if (profitCr === null) return null;
  if (priorProfitCr !== null && Number.isFinite(priorProfitCr)) {
    if (priorProfitCr <= 0 && profitCr > 0) return 'Turned profitable';
    if (priorProfitCr > 0 && profitCr <= 0) return 'Turned to loss';
  }
  if (profitCr <= 0) return 'Loss';
  if (profitYoy !== null && profitYoy < -100) return 'Turned to loss';
  return null;
}

function buildMovers(rows: RawConstituent[], mode: 'best' | 'weak'): SectorMover[] {
  const eligible = rows
    .filter((r) => {
      if (r.profitCr === null || r.profitYoy === null) return false;
      if (r.priorProfitCr === null || r.priorProfitCr < MIN_PRIOR_PROFIT_CR) return false;
      return mode === 'best' ? r.profitYoy > 0 : r.profitYoy < 0;
    })
    .map((r) => {
      const prior = r.priorProfitCr!;
      const now = r.profitCr!;
      const ratio = prior > 0 && now > 0 ? now / prior : null;
      return {
        symbol: r.symbol,
        name: r.name,
        profitCr: round1(now) ?? 0,
        priorProfitCr: round1(prior) ?? 0,
        yoyPct: round1(r.profitYoy),
        multiple: ratio !== null && ratio > 6 ? Math.round(ratio * 10) / 10 : null,
        isLoss: now <= 0
      };
    });

  eligible.sort((a, b) =>
    mode === 'best' ? (b.yoyPct ?? -1e9) - (a.yoyPct ?? -1e9) : (a.yoyPct ?? 1e9) - (b.yoyPct ?? 1e9)
  );

  return eligible.slice(0, 3);
}

function stepQuarterBack(baseDateUtc: Date, quartersBack: number): { key: string; label: string; endDate: string } {
  const y = baseDateUtc.getUTCFullYear();
  const m = baseDateUtc.getUTCMonth(); // 0..11
  const totalMonths = y * 12 + m - quartersBack * 3;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIdx = ((totalMonths % 12) + 12) % 12; // 0..11
  const endDay = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
  const mm = String(targetMonthIdx + 1).padStart(2, '0');
  const iso = `${targetYear}-${mm}-${String(endDay).padStart(2, '0')}`;
  const info = quarterEndToIndianLabel(iso) || { key: `${targetYear}-${mm}`, label: `${targetYear}-${mm}` };
  return { key: info.key, label: info.label, endDate: iso };
}

function buildTvQuarterHistoryMap(
  fiscalEndEpoch: number | null,
  revHistory: unknown,
  niHistory: unknown,
  maxQuarters = 6
): Record<string, QuarterMetricEntry> {
  const out: Record<string, QuarterMetricEntry> = {};
  if (!fiscalEndEpoch || fiscalEndEpoch < 1_500_000_000) return out;
  const revArr = Array.isArray(revHistory) ? revHistory : [];
  const niArr = Array.isArray(niHistory) ? niHistory : [];
  const len = Math.min(maxQuarters, Math.max(revArr.length, niArr.length));
  if (len === 0) return out;

  const baseDate = new Date(fiscalEndEpoch * 1000);
  for (let i = 0; i < len; i++) {
    const qInfo = stepQuarterBack(baseDate, i);
    const curRev = finiteOrNull(revArr[i]);
    const priorRev = finiteOrNull(revArr[i + 4]);
    const curNi = finiteOrNull(niArr[i]);
    const priorNi = finiteOrNull(niArr[i + 4]);
    if (curRev === null && curNi === null) continue;

    const salesCr = curRev !== null ? round2(curRev / INR_PER_CR) : null;
    const priorSalesCr = priorRev !== null ? round2(priorRev / INR_PER_CR) : null;
    const profitCr = curNi !== null ? round2(curNi / INR_PER_CR) : null;
    const priorProfitCr = priorNi !== null ? round2(priorNi / INR_PER_CR) : null;

    const salesYoy =
      salesCr !== null && priorSalesCr !== null && priorSalesCr > 0
        ? clampPct(((salesCr / priorSalesCr) - 1) * 100)
        : null;
    const profitYoy =
      profitCr !== null && priorProfitCr !== null && priorProfitCr > 0
        ? clampPct(((profitCr / priorProfitCr) - 1) * 100)
        : null;

    out[qInfo.key] = {
      endDate: qInfo.endDate,
      label: qInfo.label,
      salesCr,
      priorSalesCr,
      salesYoy,
      profitCr,
      priorProfitCr,
      profitYoy,
      turnLabel: computeTurnLabel(profitCr, priorProfitCr, profitYoy)
    };
  }
  return out;
}

async function fetchTradingViewUniverse(): Promise<InternalCachedSnapshot> {
  const columns = [
    'name',
    'description',
    'sector',
    'industry',
    'market_cap_basic',
    'close',
    'currency',
    'total_revenue_fq',
    'total_revenue_yoy_growth_fq',
    'total_revenue_qoq_growth_fq',
    'net_income_fq',
    'net_income_yoy_growth_fq',
    'total_revenue_ttm',
    'net_income_ttm',
    'earnings_release_date',
    'fiscal_period_end_fq',
    'total_revenue_fq_h',
    'net_income_fq_h',
    'Perf.1M',
    'Perf.3M',
    'RSI'
  ];

  const payload = {
    filter: [
      { left: 'type', operation: 'equal', right: 'stock' },
      { left: 'exchange', operation: 'equal', right: 'NSE' },
      { left: 'subtype', operation: 'in_range', right: ['common'] }
    ],
    options: { lang: 'en' },
    sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
    range: [0, 3200],
    columns
  };

  const res = await fetch(TV_SCAN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      'Origin': 'https://www.tradingview.com',
      'Referer': 'https://www.tradingview.com/'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });

  if (!res.ok) {
    throw new Error(`TradingView scanner HTTP ${res.status}`);
  }

  const json: any = await res.json();
  const rawRows: any[] = Array.isArray(json?.data) ? json.data : [];

  const bySector: Record<string, RawConstituent[]> = {};
  for (const sec of CANONICAL_SECTORS) {
    bySector[sec] = [];
  }

  const filingEpochs: number[] = [];
  const quarterKeyCounts = new Map<string, { label: string; count: number }>();
  const allPerf3m: Array<{ row: RawConstituent; perf: number }> = [];

  const taxonomySeedRows: Array<{
    symbol: string;
    tvSector: string;
    tvIndustry: string;
    rrgSector: string;
    isOverride: boolean;
    overrideReason: string | null;
  }> = [];

  for (const item of rawRows) {
    const d = Array.isArray(item?.d) ? item.d : null;
    if (!d) continue;
    const symbol = String(d[0] || '').trim().toUpperCase();
    if (!symbol) continue;
    const currency = String(d[6] || 'INR').trim().toUpperCase();
    if (currency && currency !== 'INR') continue; // Exclude USD-listed issuers cleanly

    const companyName = String(d[1] || symbol).trim();
    const tvSector = String(d[2] || '').trim();
    const tvIndustry = String(d[3] || '').trim();
    if (isNonEquityTrustOrReit(symbol, tvIndustry, companyName)) continue;

    const tax = resolveStockTaxonomy(tvSector, tvIndustry, symbol, companyName);
    const rrgSector = tax.rrgSector;
    if (!rrgSector) continue;
    taxonomySeedRows.push({
      symbol,
      tvSector: tax.tvSector,
      tvIndustry: tax.tvIndustry,
      rrgSector,
      isOverride: tax.isOverride,
      overrideReason: tax.overrideReason
    });

    const rawRev = finiteOrNull(d[7]);
    const rawRevYoy = clampPct(finiteOrNull(d[8]));
    const rawRevQoq = clampPct(finiteOrNull(d[9]));
    const rawNi = finiteOrNull(d[10]);
    const rawNiYoy = clampPct(finiteOrNull(d[11]));
    const rawRevTtm = finiteOrNull(d[12]);
    const rawNiTtm = finiteOrNull(d[13]);
    const rawEpoch = finiteOrNull(d[14]);
    const fiscalEndEpoch = finiteOrNull(d[15]);
    const revHistory = d[16];
    const niHistory = d[17];
    const perf1m = round2(finiteOrNull(d[18]));
    const perf3m = round2(finiteOrNull(d[19]));
    const rsi = round1(finiteOrNull(d[20]));

    const quarters = buildTvQuarterHistoryMap(fiscalEndEpoch, revHistory, niHistory, 6);
    for (const [qk, qv] of Object.entries(quarters)) {
      const existing = quarterKeyCounts.get(qk);
      if (existing) existing.count++;
      else quarterKeyCounts.set(qk, { label: qv.label, count: 1 });
    }

    const salesCr = rawRev !== null ? round2(rawRev / INR_PER_CR) : null;
    const profitCr = rawNi !== null ? round2(rawNi / INR_PER_CR) : null;
    const salesTtmCr = rawRevTtm !== null ? round2(rawRevTtm / INR_PER_CR) : null;
    const profitTtmCr = rawNiTtm !== null ? round2(rawNiTtm / INR_PER_CR) : null;
    const marketCapCr = finiteOrNull(d[4]) !== null ? round1(Number(d[4]) / INR_PER_CR) : null;

    // Prefer exact reported prior-year profit from fq_h[4] over ratio back-calculation
    const exactPriorNi = Array.isArray(niHistory) ? finiteOrNull(niHistory[4]) : null;
    let priorProfitCr: number | null = exactPriorNi !== null ? round2(exactPriorNi / INR_PER_CR) : null;
    if (priorProfitCr === null && profitCr !== null && rawNiYoy !== null && rawNiYoy > -99.5) {
      const denom = 1 + rawNiYoy / 100;
      if (Math.abs(denom) > 0.01) {
        const inferred = profitCr / denom;
        if (Number.isFinite(inferred)) priorProfitCr = round2(inferred);
      }
    }

    if (rawEpoch && rawEpoch > 1_600_000_000) {
      filingEpochs.push(rawEpoch);
    }

    const row: RawConstituent = {
      symbol,
      name: companyName,
      tvSector,
      tvIndustry,
      rrgSector,
      marketCapCr,
      close: round2(finiteOrNull(d[5])),
      salesCr,
      salesYoy: rawRevYoy,
      salesQoq: rawRevQoq,
      profitCr,
      profitYoy: rawNiYoy,
      salesTtmCr,
      profitTtmCr,
      earningsEpoch: rawEpoch,
      fiscalEndEpoch,
      perf1m,
      perf3m,
      rsi,
      rsScore: null,
      priorProfitCr,
      turnLabel: computeTurnLabel(profitCr, priorProfitCr, rawNiYoy),
      quarters
    };

    bySector[rrgSector].push(row);
    if (perf3m !== null) {
      allPerf3m.push({ row, perf: perf3m });
    }
  }

  // Compute percentile RS score (1-99) from live 3M performance across the NSE universe
  allPerf3m.sort((a, b) => a.perf - b.perf);
  const perfCount = allPerf3m.length;
  if (perfCount > 0) {
    allPerf3m.forEach((entry, idx) => {
      entry.row.rsScore = Math.max(1, Math.min(99, Math.round(((idx + 1) / perfCount) * 99)));
    });
  }

  // Determine dominant latest fiscal quarter key & label from TradingView fiscal_period_end_fq
  const topQEntry = Array.from(quarterKeyCounts.entries())
    .filter(([, meta]) => meta.count >= 50)
    .sort((a, b) => b[0].localeCompare(a[0]))[0];
  let quarterKey = topQEntry ? topQEntry[0] : '';
  let quarterLabel = topQEntry ? topQEntry[1].label : inferIndianFiscalQuarterLabelFromEpoch(null);
  if (!topQEntry && filingEpochs.length > 0) {
    filingEpochs.sort((a, b) => b - a);
    const p25Epoch = filingEpochs[Math.min(filingEpochs.length - 1, Math.floor(filingEpochs.length * 0.25))];
    quarterLabel = inferIndianFiscalQuarterLabelFromEpoch(p25Epoch);
  }

  // First pass: raw sector stats
  const prelim = CANONICAL_SECTORS.map((sec) => {
    const rows = bySector[sec] || [];
    const totalCount = rows.length;
    const reportedRows = rows.filter((r) => r.salesCr !== null || r.profitCr !== null);
    const salesYoys = rows.map((r) => r.salesYoy).filter((v): v is number => v !== null);
    const profitYoys = rows.map((r) => r.profitYoy).filter((v): v is number => v !== null);
    const profitUpCount = profitYoys.filter((v) => v > 0).length;
    const salesSum = rows.reduce((acc, r) => acc + (r.salesCr ?? 0), 0);
    const profitSum = rows.reduce((acc, r) => acc + (r.profitCr ?? 0), 0);
    const hasSalesTotal = rows.some((r) => r.salesCr !== null);
    const hasProfitTotal = rows.some((r) => r.profitCr !== null);

    return {
      sec,
      rows,
      totalCount,
      reportedCount: reportedRows.length,
      comparedCount: profitYoys.length,
      salesComparedCount: salesYoys.length,
      profitUpCount,
      salesMedianYoy: round1(median(salesYoys)),
      profitMedianYoy: round1(median(profitYoys)),
      salesTotalCr: hasSalesTotal ? round1(salesSum) : null,
      profitTotalCr: hasProfitTotal ? round1(profitSum) : null
    };
  }).filter((p) => p.totalCount > 0);

  // Market baseline weighted by compared company count
  const totalSalesN = prelim.reduce((a, p) => a + (p.salesMedianYoy !== null ? p.salesComparedCount : 0), 0);
  const totalProfitN = prelim.reduce((a, p) => a + (p.profitMedianYoy !== null ? p.comparedCount : 0), 0);
  const totalUpSum = prelim.reduce((a, p) => a + p.profitUpCount, 0);

  const marketSalesYoy = totalSalesN
    ? prelim.reduce((a, p) => a + (p.salesMedianYoy !== null ? p.salesMedianYoy * p.salesComparedCount : 0), 0) / totalSalesN
    : 0;
  const marketProfitYoy = totalProfitN
    ? prelim.reduce((a, p) => a + (p.profitMedianYoy !== null ? p.profitMedianYoy * p.comparedCount : 0), 0) / totalProfitN
    : 0;
  const marketUpPct = totalProfitN ? (totalUpSum / totalProfitN) * 100 : 50;

  const sectors: SectorRevenueCard[] = prelim.map((p) => {
    const upPct = p.comparedCount > 0 ? Math.round((p.profitUpCount / p.comparedCount) * 1000) / 10 : 0;
    const salesSmoothed =
      p.salesMedianYoy !== null
        ? round1((p.salesComparedCount * p.salesMedianYoy + BAYESIAN_PRIOR_N * marketSalesYoy) / (p.salesComparedCount + BAYESIAN_PRIOR_N))
        : null;
    const profitSmoothed =
      p.profitMedianYoy !== null
        ? round1((p.comparedCount * p.profitMedianYoy + BAYESIAN_PRIOR_N * marketProfitYoy) / (p.comparedCount + BAYESIAN_PRIOR_N))
        : null;

    return {
      id: p.sec,
      name: p.sec,
      health: computeHealth(p.profitMedianYoy, upPct),
      narrative: computeNarrative(p.salesMedianYoy, p.profitMedianYoy),
      salesTotalCr: p.salesTotalCr,
      salesMedianYoy: p.salesMedianYoy,
      salesSmoothedYoy: salesSmoothed,
      profitTotalCr: p.profitTotalCr,
      profitMedianYoy: p.profitMedianYoy,
      profitSmoothedYoy: profitSmoothed,
      totalCount: p.totalCount,
      reportedCount: p.reportedCount,
      comparedCount: p.comparedCount,
      salesComparedCount: p.salesComparedCount,
      profitUpCount: p.profitUpCount,
      profitUpPct: upPct,
      bestMovers: buildMovers(p.rows, 'best'),
      weakMovers: buildMovers(p.rows, 'weak'),
      quadrant: null,
      rsRatio: null,
      rsMomentum: null,
      rrgScore: null,
      isSweetSpot: false,
      weeksInQuadrant: null
    };
  });

  // Sort default by Bayesian-smoothed profit YoY descending
  sectors.sort((a, b) => (b.profitSmoothedYoy ?? -1e9) - (a.profitSmoothedYoy ?? -1e9));

  const rankedByProfit = sectors.filter((s) => s.profitSmoothedYoy !== null);
  const mostReported = [...sectors].sort((a, b) => b.reportedCount / Math.max(1, b.totalCount) - a.reportedCount / Math.max(1, a.totalCount))[0] || null;

  const universeCount = sectors.reduce((a, s) => a + s.totalCount, 0);
  const reportedTotal = sectors.reduce((a, s) => a + s.reportedCount, 0);
  const comparedTotal = sectors.reduce((a, s) => a + s.comparedCount, 0);

  const snapshot: SectorRevenueSnapshot = {
    generatedAt: new Date().toISOString(),
    source: 'tradingview-live',
    stale: false,
    quarterLabel,
    quarterKey,
    universeCount,
    reportedTotal,
    comparedTotal,
    marketBaseline: {
      salesYoy: Math.round(marketSalesYoy * 10) / 10,
      profitYoy: Math.round(marketProfitYoy * 10) / 10,
      upPct: Math.round(marketUpPct * 10) / 10
    },
    summary: {
      bestSector: rankedByProfit[0]
        ? {
            name: rankedByProfit[0].name,
            profitYoy: rankedByProfit[0].profitMedianYoy,
            smoothedYoy: rankedByProfit[0].profitSmoothedYoy
          }
        : null,
      weakestSector: rankedByProfit.length > 1
        ? {
            name: rankedByProfit[rankedByProfit.length - 1].name,
            profitYoy: rankedByProfit[rankedByProfit.length - 1].profitMedianYoy,
            smoothedYoy: rankedByProfit[rankedByProfit.length - 1].profitSmoothedYoy
          }
        : null,
      mostReported: mostReported
        ? { name: mostReported.name, reported: mostReported.reportedCount, total: mostReported.totalCount }
        : null
    },
    sectors
  };

  // Keep shared /api/taxonomy cache in sync with zero extra TradingView scan requests
  seedTaxonomyCacheFromRows(taxonomySeedRows);

  return { fetchedAt: Date.now(), snapshot, bySector };
}

async function ensureSnapshotLoaded(force = false): Promise<InternalCachedSnapshot> {
  if (!force && snapshotCache && Date.now() - snapshotCache.fetchedAt < SNAPSHOT_TTL_MS) {
    return snapshotCache;
  }

  if (!force && !snapshotCache) {
    const disk = readDiskSnapshot();
    if (disk) {
      snapshotCache = disk;
      if (Date.now() - disk.fetchedAt < SNAPSHOT_TTL_MS) {
        return {
          ...disk,
          snapshot: { ...disk.snapshot, source: 'cache' as const, stale: false }
        };
      }
    }
  }

  if (snapshotInFlight) return snapshotInFlight;

  snapshotInFlight = fetchTradingViewUniverse()
    .then((fresh) => {
      snapshotCache = fresh;
      writeDiskSnapshot(fresh);
      return fresh;
    })
    .catch((err) => {
      if (snapshotCache) {
        console.warn('[RRG Revenue] Live fetch failed, serving cached snapshot:', err?.message || err);
        return {
          ...snapshotCache,
          snapshot: { ...snapshotCache.snapshot, source: 'cache' as const, stale: true }
        };
      }
      const disk = readDiskSnapshot();
      if (disk) {
        snapshotCache = disk;
        return {
          ...disk,
          snapshot: { ...disk.snapshot, source: 'cache' as const, stale: true }
        };
      }
      throw err;
    })
    .finally(() => {
      snapshotInFlight = null;
    });

  return snapshotInFlight;
}

export interface RrgSectorOverlayDatum {
  quadrant?: string;
  jdk_rs?: number;
  jdk_rs_momentum?: number;
  score?: number;
  isSweetSpot?: boolean;
  weeksInQuadrant?: number;
}

export async function getSectorRevenueSnapshot(options: {
  force?: boolean;
  rrgSectorMap?: Record<string, RrgSectorOverlayDatum>;
} = {}): Promise<SectorRevenueSnapshot> {
  const internal = await ensureSnapshotLoaded(Boolean(options.force));
  const map = options.rrgSectorMap || {};

  const enrichedSectors = internal.snapshot.sectors.map((sec) => {
    const rrg = map[sec.name];
    if (!rrg) return sec;
    return {
      ...sec,
      quadrant: rrg.quadrant || sec.quadrant,
      rsRatio: typeof rrg.jdk_rs === 'number' ? round2(rrg.jdk_rs) : sec.rsRatio,
      rsMomentum: typeof rrg.jdk_rs_momentum === 'number' ? round2(rrg.jdk_rs_momentum) : sec.rsMomentum,
      rrgScore: typeof rrg.score === 'number' ? Math.round(rrg.score) : sec.rrgScore,
      isSweetSpot: Boolean(rrg.isSweetSpot),
      weeksInQuadrant: typeof rrg.weeksInQuadrant === 'number' ? rrg.weeksInQuadrant : sec.weeksInQuadrant
    };
  });

  return {
    ...internal.snapshot,
    sectors: enrichedSectors
  };
}

async function fetchYahooQuarterlyHistoryForSector(
  sector: string,
  constituents: RawConstituent[]
): Promise<YahooEnrichCacheEntry> {
  const topTargets = [...constituents]
    .filter((r) => r.marketCapCr !== null && r.marketCapCr > 0)
    .sort((a, b) => (b.marketCapCr ?? 0) - (a.marketCapCr ?? 0))
    .slice(0, 20);

  const bySymbol: Record<string, Record<string, QuarterMetricEntry>> = {};
  const quarterMeta = new Map<string, string>();
  let enrichedCount = 0;
  let idx = 0;
  const concurrency = 4;

  const worker = async () => {
    while (idx < topTargets.length) {
      const target = topTargets[idx++];
      const yfSym = `${target.symbol}.NS`;
      try {
        const res = await Promise.race([
          yahooClient.fundamentalsTimeSeries(yfSym, {
            period1: '2024-04-01',
            type: 'quarterly',
            module: 'all'
          }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 8500))
        ]);

        const rows = Array.isArray(res) ? res : [];
        if (rows.length === 0) continue;

        const qList: Array<{ key: string; label: string; endDate: string; salesCr: number | null; profitCr: number | null }> = [];
        for (const q of rows) {
          const dVal = q?.date ? new Date(q.date) : null;
          if (!dVal || Number.isNaN(dVal.getTime())) continue;
          const iso = dVal.toISOString().slice(0, 10);
          const qInfo = quarterEndToIndianLabel(iso);
          if (!qInfo) continue;

          const rawSales = finiteOrNull(q?.operatingRevenue) ?? finiteOrNull(q?.totalRevenue);
          const rawProfit = finiteOrNull(q?.netIncome) ?? finiteOrNull(q?.netIncomeCommonStockholders);
          if (rawSales === null && rawProfit === null) continue;

          qList.push({
            key: qInfo.key,
            label: qInfo.label,
            endDate: iso,
            salesCr: rawSales !== null ? round2(rawSales / INR_PER_CR) : null,
            profitCr: rawProfit !== null ? round2(rawProfit / INR_PER_CR) : null
          });
        }

        if (qList.length === 0) continue;
        const qByKey = new Map(qList.map((q) => [q.key, q]));
        const symMap: Record<string, QuarterMetricEntry> = {};

        for (const q of qList) {
          const [yyyyStr, mmStr] = q.key.split('-');
          const priorKey = `${parseInt(yyyyStr, 10) - 1}-${mmStr}`;
          const prior = qByKey.get(priorKey);
          const salesYoy =
            q.salesCr !== null && prior?.salesCr && prior.salesCr > 0
              ? clampPct(((q.salesCr / prior.salesCr) - 1) * 100)
              : null;
          const profitYoy =
            q.profitCr !== null && prior?.profitCr && prior.profitCr > 0
              ? clampPct(((q.profitCr / prior.profitCr) - 1) * 100)
              : null;

          symMap[q.key] = {
            endDate: q.endDate,
            label: q.label,
            salesCr: q.salesCr,
            priorSalesCr: prior?.salesCr ?? null,
            salesYoy,
            profitCr: q.profitCr,
            priorProfitCr: prior?.profitCr ?? null,
            profitYoy,
            turnLabel: computeTurnLabel(q.profitCr, prior?.profitCr ?? null, profitYoy)
          };
          quarterMeta.set(q.key, q.label);
        }

        bySymbol[target.symbol] = symMap;
        enrichedCount++;
      } catch {
        // Silently skip individual Yahoo timeout/404; TradingView row stays intact
      }
      await new Promise((r) => setTimeout(r, 90));
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));

  const quarters = Array.from(quarterMeta.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 6)
    .map(([key, label]) => ({ key, label }));

  const entry: YahooEnrichCacheEntry = {
    fetchedAt: Date.now(),
    quarters,
    bySymbol,
    enrichedCount
  };

  yahooDetailCache.set(sector, entry);
  return entry;
}

export async function getSectorRevenueDetail(
  rawSector: string,
  options: { enrichYahoo?: boolean; force?: boolean } = {}
): Promise<SectorDetailPayload> {
  const internal = await ensureSnapshotLoaded(Boolean(options.force));
  const normalized = normalizeRrgSectorName(rawSector);
  const sectorKey = internal.bySector[normalized]
    ? normalized
    : Object.keys(internal.bySector).find((k) => k.toLowerCase() === String(rawSector).trim().toLowerCase()) || '';

  if (!sectorKey || !internal.bySector[sectorKey]) {
    throw new Error(`Unknown RRG sector: ${rawSector}`);
  }

  const rows = internal.bySector[sectorKey];
  const quarterCounts = new Map<string, { label: string; count: number }>();

  for (const r of rows) {
    if (!r.quarters) continue;
    for (const [qk, qv] of Object.entries(r.quarters)) {
      const existing = quarterCounts.get(qk);
      if (existing) existing.count++;
      else quarterCounts.set(qk, { label: qv.label, count: 1 });
    }
  }

  // Build deduplicated ordered list of quarters with strong real coverage (latest 6 quarters)
  const availableQuarters = Array.from(quarterCounts.entries())
    .filter(([, meta]) => meta.count >= Math.min(5, Math.max(1, Math.floor(rows.length * 0.1))))
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 6)
    .map(([key, meta], idx) => ({
      key,
      label: meta.label,
      isLatestTv: idx === 0
    }));

  // Fallback if fiscal_period_end_fq was absent on cached legacy file
  if (availableQuarters.length === 0) {
    availableQuarters.push({
      key: internal.snapshot.quarterKey || 'latest_tv',
      label: internal.snapshot.quarterLabel,
      isLatestTv: true
    });
  }

  const latestQKey = availableQuarters[0].key;

  const constituents = [...rows]
    .sort((a, b) => (b.marketCapCr ?? 0) - (a.marketCapCr ?? 0))
    .map((r) => ({
      symbol: r.symbol,
      name: r.name,
      marketCapCr: r.marketCapCr,
      close: r.close,
      salesCr: r.salesCr,
      salesYoy: r.salesYoy,
      salesQoq: r.salesQoq,
      profitCr: r.profitCr,
      profitYoy: r.profitYoy,
      turnLabel: r.turnLabel,
      perf1m: r.perf1m,
      perf3m: r.perf3m,
      rsScore: r.rsScore,
      earningsDate: r.earningsEpoch ? new Date(r.earningsEpoch * 1000).toISOString().slice(0, 10) : null,
      rrgSector: r.rrgSector,
      tvSector: r.tvSector,
      tvIndustry: r.tvIndustry,
      quarters: r.quarters || {}
    }));

  const reportedCount = constituents.filter((c) => Boolean(c.quarters[latestQKey]) || c.salesCr !== null || c.profitCr !== null).length;
  const comparedCount = constituents.filter((c) => c.quarters[latestQKey]?.profitYoy !== null && c.quarters[latestQKey]?.profitYoy !== undefined || c.profitYoy !== null).length;

  return {
    sector: sectorKey,
    generatedAt: internal.snapshot.generatedAt,
    quarterLabel: availableQuarters[0].label,
    enrichedFromYahoo: false,
    enrichedCount: constituents.filter((c) => Object.keys(c.quarters).length > 0).length,
    availableQuarters,
    totalCount: constituents.length,
    reportedCount,
    comparedCount,
    constituents
  };
}
