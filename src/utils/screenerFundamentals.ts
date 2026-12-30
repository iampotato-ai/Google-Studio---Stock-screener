/**
 * Screener.in Fundamental Data Utility (Pure TypeScript / Node)
 * Extracts company ratios, quarterly results, shareholding patterns, balance sheet data,
 * and pros/cons directly from Screener.in for Indian equities (NSE/BSE) with in-memory TTL caching.
 */

import fs from 'fs';
import path from 'path';

export interface CompanyRatios {
  market_cap_cr?: number | null;
  current_price?: number | null;
  high_52w?: number | null;
  low_52w?: number | null;
  pe?: number | null;
  stock_pe?: number | null;
  debt_to_equity?: number | null;
  book_value?: number | null;
  dividend_yield_pct?: number | null;
  roce_pct?: number | null;
  roe_pct?: number | null;
  face_value?: number | null;
}

export interface QuarterlyResult {
  quarter: string;
  quarter_name: string;
  sales_cr: number | null;
  expenses_cr: number | null;
  operating_profit_cr: number | null;
  opm_pct: number | null;
  other_income_cr: number | null;
  interest_cr: number | null;
  depreciation_cr: number | null;
  pbt_cr: number | null;
  net_profit_cr: number | null;
  eps: number | null;
  profit_growth_yoy_pct: number | null;
  sales_growth_yoy_pct: number | null;
  profit_growth_qoq_pct: number | null;
  margin_expansion_yoy: number | null;
}

export interface ShareholdingQuarter {
  quarter: string;
  promoters_pct: number | null;
  fiis_pct: number | null;
  fii_pct?: number | null;
  diis_pct: number | null;
  dii_pct?: number | null;
  government_pct: number | null;
  public_pct: number | null;
  others_pct: number | null;
  pledged_pct: number | null;
  institutional_total_pct: number | null;
  institutional_change_qoq: number | null;
  fii_change_qoq: number | null;
  dii_change_qoq: number | null;
}

export interface BalanceSheetData {
  as_of?: string | null;
  equity_capital_cr?: number | null;
  reserves_cr?: number | null;
  borrowings_cr?: number | null;
  fixed_assets_cr?: number | null;
  total_assets_cr?: number | null;
  debt_to_equity?: number | null;
}

export interface DerivedMetrics {
  latest_net_profit_yoy_pct?: number | null;
  latest_sales_yoy_pct?: number | null;
  latest_opm_pct?: number | null;
  margin_expansion_yoy?: number | null;
  consecutive_profit_growth_quarters?: number;
  fii_dii_total_pct?: number | null;
  fii_dii_net_change_qoq?: number | null;
  debt_to_equity?: number | null;
  fundamental_health_score?: number;
}

export interface FullFundamentals {
  symbol: string;
  company_name: string;
  entity_basis?: 'Consolidated' | 'Standalone';
  ratios: CompanyRatios;
  quarters: QuarterlyResult[];
  shareholding: ShareholdingQuarter[];
  balance_sheet: BalanceSheetData;
  pros_cons: { pros: string[]; cons: string[] };
  derived_metrics: DerivedMetrics;
  updated_at?: string;
  success?: boolean;
  error?: string;
}

export interface FundamentalSummary {
  symbol: string;
  company_name?: string;
  sales_yoy_pct: number | null;
  pat_yoy_pct: number | null;
  roe_pct: number | null;
  roce_pct: number | null;
  pe_ratio: number | null;
  debt_to_equity: number | null;
  institutional_pct: number | null;
  health_score: number | null;
  updated_at?: string;
  fundamentals_loaded: boolean;
}

interface CacheEntry {
  data: FullFundamentals;
  timestamp: number;
}

interface SummaryCacheEntry {
  summary: FundamentalSummary;
  timestamp: number;
}

const fundamentalCache = new Map<string, CacheEntry>();
const rawHtmlCache = new Map<string, { html: string; entityBasis: 'Consolidated' | 'Standalone'; timestamp: number }>();
const fundamentalInFlight = new Map<string, Promise<{ data: FullFundamentals; html: string | null; entityBasis?: 'Consolidated' | 'Standalone' }>>();
const summaryCache = new Map<string, SummaryCacheEntry>();
let summaryCacheLoadedFromDisk = false;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour in memory
const RAW_HTML_TTL_MS = 30 * 60 * 1000; // 30 minutes in memory for shared extras parsing
const SUMMARY_DISK_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours on disk

function getSummaryCachePath(): string {
  return path.join(process.cwd(), 'data', 'screener_fundamentals_cache.json');
}

function ensureSummaryCacheLoaded(): void {
  if (summaryCacheLoadedFromDisk) return;
  summaryCacheLoadedFromDisk = true;
  try {
    const p = getSummaryCachePath();
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (raw && typeof raw === 'object') {
        const now = Date.now();
        for (const [k, entry] of Object.entries(raw as Record<string, SummaryCacheEntry>)) {
          if (entry && entry.summary && entry.timestamp && now - entry.timestamp < SUMMARY_DISK_TTL_MS) {
            summaryCache.set(k.toUpperCase(), entry);
          }
        }
      }
    }
  } catch {
    // ignore disk cache read errors
  }
}

let flushSummaryTimer: NodeJS.Timeout | null = null;
function scheduleSummaryCacheFlush(): void {
  if (flushSummaryTimer) return;
  flushSummaryTimer = setTimeout(() => {
    flushSummaryTimer = null;
    try {
      const dir = path.join(process.cwd(), 'data');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const obj: Record<string, SummaryCacheEntry> = {};
      for (const [k, v] of summaryCache.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(getSummaryCachePath(), JSON.stringify(obj), 'utf8');
    } catch {
      // ignore disk write errors
    }
  }, 600);
}

export function extractFundamentalSummary(full: FullFundamentals): FundamentalSummary {
  const dm = full.derived_metrics || {};
  const ratios = full.ratios || {};
  return {
    symbol: full.symbol,
    company_name: full.company_name || full.symbol,
    sales_yoy_pct: dm.latest_sales_yoy_pct ?? null,
    pat_yoy_pct: dm.latest_net_profit_yoy_pct ?? null,
    roe_pct: ratios.roe_pct ?? null,
    roce_pct: ratios.roce_pct ?? null,
    pe_ratio: ratios.pe ?? ratios.stock_pe ?? null,
    debt_to_equity: dm.debt_to_equity ?? ratios.debt_to_equity ?? null,
    institutional_pct: dm.fii_dii_total_pct ?? null,
    health_score: dm.fundamental_health_score ?? null,
    updated_at: full.updated_at,
    fundamentals_loaded: Boolean(full.success),
  };
}

export function getCachedFundamentalSummary(symbol: string): FundamentalSummary | null {
  ensureSummaryCacheLoaded();
  const cleanSym = normalizeScreenerSymbol(symbol);
  if (!cleanSym) return null;

  const fullEntry = fundamentalCache.get(`full_${cleanSym}`);
  if (fullEntry && fullEntry.data?.success) {
    return extractFundamentalSummary(fullEntry.data);
  }

  const sumEntry = summaryCache.get(cleanSym) || summaryCache.get(symbol.trim().toUpperCase());
  if (sumEntry && Date.now() - sumEntry.timestamp < SUMMARY_DISK_TTL_MS) {
    return sumEntry.summary;
  }
  return null;
}

const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://www.screener.in/',
};

export function normalizeScreenerSymbol(symbol: string): string {
  if (!symbol) return '';
  const clean = symbol.replace('NSE:', '').replace('BSE:', '').replace('.NS', '').replace('.BO', '').trim().toUpperCase();
  const mapping: Record<string, string> = {
    'M_M': 'M&M',
    'L_T': 'LT',
    'M_M_FIN': 'M&MFIN',
    'L_TFH': 'L&TFH',
    'BAJAJ_AUTO': 'BAJAJ-AUTO',
    'TATA_MOTOR': 'TMPV',
    'TATA_MOTORS': 'TMPV',
    'TATAMOTORS': 'TMPV',
    'TATAMTR': 'TMPV',
    'TATA_STEEL': 'TATASTEEL',
    'JSW_STEEL': 'JSWSTEEL',
  };
  return mapping[clean] || clean;
}

function cleanNumber(valStr?: string | null): number | null {
  if (!valStr) return null;
  const m = String(valStr).match(/[-+]?\d+(?:,\d+)*(?:\.\d+)?/);
  if (m) {
    const num = parseFloat(m[0].replace(/,/g, ''));
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function cleanText(htmlFragment?: string | null): string {
  if (!htmlFragment) return '';
  return htmlFragment
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTopRatios(html: string): CompanyRatios {
  const ratios: CompanyRatios = {};
  const topRatiosMatch = html.match(/<ul id="top-ratios"[^>]*>([\s\S]*?)<\/ul>/i);
  if (!topRatiosMatch) return ratios;

  const items = topRatiosMatch[1].match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || [];
  for (const it of items) {
    const nameM = it.match(/<span class="name"[^>]*>([\s\S]*?)<\/span>/i);
    const valM = it.match(/<span class="nowrap value"[^>]*>([\s\S]*?)<\/span>/i) ||
                 it.match(/<span class="value"[^>]*>([\s\S]*?)<\/span>/i);
    if (nameM && valM) {
      const nameRaw = cleanText(nameM[1]).toLowerCase();
      const valRaw = cleanText(valM[1]);

      if (nameRaw.includes('market cap')) {
        ratios.market_cap_cr = cleanNumber(valRaw);
      } else if (nameRaw.includes('current price')) {
        ratios.current_price = cleanNumber(valRaw);
      } else if (nameRaw.includes('high / low') || nameRaw.includes('high')) {
        const parts = valRaw.split('/').map(p => p.trim());
        if (parts.length === 2) {
          ratios.high_52w = cleanNumber(parts[0]);
          ratios.low_52w = cleanNumber(parts[1]);
        } else if (parts.length === 1) {
          ratios.high_52w = cleanNumber(parts[0]);
        }
      } else if (nameRaw.includes('stock p/e') || nameRaw.includes('p/e')) {
        const val = cleanNumber(valRaw);
        ratios.pe = val;
        ratios.stock_pe = val;
      } else if (nameRaw.includes('debt to equity')) {
        ratios.debt_to_equity = cleanNumber(valRaw);
      } else if (nameRaw.includes('book value')) {
        ratios.book_value = cleanNumber(valRaw);
      } else if (nameRaw.includes('dividend yield')) {
        ratios.dividend_yield_pct = cleanNumber(valRaw);
      } else if (nameRaw.includes('roce')) {
        ratios.roce_pct = cleanNumber(valRaw);
      } else if (nameRaw.includes('roe')) {
        ratios.roe_pct = cleanNumber(valRaw);
      } else if (nameRaw.includes('face value')) {
        ratios.face_value = cleanNumber(valRaw);
      }
    }
  }
  return ratios;
}

function parseProsCons(html: string): { pros: string[]; cons: string[] } {
  const pros: string[] = [];
  const cons: string[] = [];

  const prosMatch = html.match(/<div class="pros"[^>]*>([\s\S]*?)<\/div>/i);
  if (prosMatch) {
    const lis = prosMatch[1].match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || [];
    for (const li of lis) {
      const text = cleanText(li);
      if (text) pros.push(text);
    }
  }

  const consMatch = html.match(/<div class="cons"[^>]*>([\s\S]*?)<\/div>/i);
  if (consMatch) {
    const lis = consMatch[1].match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || [];
    for (const li of lis) {
      const text = cleanText(li);
      if (text) cons.push(text);
    }
  }

  return { pros, cons };
}

function extractTableData(sectionHtml: string): { headers: string[]; rows: Record<string, string[]> } {
  let headers: string[] = [];
  const rows: Record<string, string[]> = {};

  const thead = sectionHtml.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  if (thead) {
    const ths = thead[1].match(/<th[^>]*>([\s\S]*?)<\/th>/gi) || [];
    headers = ths.map(th => cleanText(th));
    if (headers.length > 0 && headers[0] === '') {
      headers = headers.slice(1);
    }
  }

  const tbody = sectionHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (tbody) {
    const trs = tbody[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || [];
    for (const tr of trs) {
      const tds = tr.match(/<td[^>]*>([\s\S]*?)<\/td>/gi) || [];
      const cells = tds.map(td => cleanText(td));
      if (cells.length > 0) {
        const rowName = cells[0].replace(/\+/g, '').trim();
        rows[rowName] = cells.slice(1);
      }
    }
  }

  return { headers, rows };
}

function parseQuartersTable(html: string): QuarterlyResult[] {
  const sec = html.match(/<section id="quarters"[^>]*>([\s\S]*?)<\/section>/i);
  if (!sec) return [];

  const { headers, rows } = extractTableData(sec[1]);
  const rowArrays = Object.values(rows);
  if (!headers.length || !rowArrays.length) return [];

  const maxRowLen = Math.max(...rowArrays.map(r => r.length), 0);
  const numCols = Math.min(headers.length, maxRowLen);

  const getRowVal = (nameSubstr: string, idx: number): number | null => {
    const target = nameSubstr.toLowerCase();
    const excludeGrowth = target === 'sales' || target === 'revenue';
    for (const [k, v] of Object.entries(rows)) {
      const kl = k.toLowerCase();
      if (excludeGrowth && (kl.includes('growth') || kl.includes('%') || kl.includes('yoy') || kl.includes('qoq'))) {
        continue;
      }
      if (kl.includes(target)) {
        if (idx < v.length) return cleanNumber(v[idx]);
      }
    }
    return null;
  };

  const quarters: QuarterlyResult[] = [];
  for (let i = 0; i < numCols; i++) {
    const qName = headers[i];
    quarters.push({
      quarter: qName,
      quarter_name: qName,
      sales_cr: getRowVal('Sales', i) ?? getRowVal('Revenue', i),
      expenses_cr: getRowVal('Expenses', i),
      operating_profit_cr: getRowVal('Operating Profit', i) ?? getRowVal('Financing Profit', i),
      opm_pct: getRowVal('OPM', i) ?? getRowVal('Financing Margin', i),
      other_income_cr: getRowVal('Other Income', i),
      interest_cr: getRowVal('Interest', i),
      depreciation_cr: getRowVal('Depreciation', i),
      pbt_cr: getRowVal('Profit before tax', i),
      net_profit_cr: getRowVal('Net Profit', i),
      eps: getRowVal('EPS', i),
      profit_growth_yoy_pct: null,
      sales_growth_yoy_pct: null,
      profit_growth_qoq_pct: null,
      margin_expansion_yoy: null,
    });
  }

  for (let i = 0; i < quarters.length; i++) {
    const curr = quarters[i];
    if (i >= 4) {
      const prevYoy = quarters[i - 4];
      if (curr.net_profit_cr !== null && prevYoy.net_profit_cr !== null && prevYoy.net_profit_cr !== 0) {
        curr.profit_growth_yoy_pct = Math.round(((curr.net_profit_cr - prevYoy.net_profit_cr) / Math.abs(prevYoy.net_profit_cr)) * 10000) / 100;
      }
      if (curr.sales_cr !== null && prevYoy.sales_cr !== null && prevYoy.sales_cr !== 0) {
        curr.sales_growth_yoy_pct = Math.round(((curr.sales_cr - prevYoy.sales_cr) / Math.abs(prevYoy.sales_cr)) * 10000) / 100;
      }
      if (curr.opm_pct !== null && prevYoy.opm_pct !== null) {
        curr.margin_expansion_yoy = Math.round((curr.opm_pct - prevYoy.opm_pct) * 100) / 100;
      }
    }
    if (i >= 1) {
      const prevQoq = quarters[i - 1];
      if (curr.net_profit_cr !== null && prevQoq.net_profit_cr !== null && prevQoq.net_profit_cr !== 0) {
        curr.profit_growth_qoq_pct = Math.round(((curr.net_profit_cr - prevQoq.net_profit_cr) / Math.abs(prevQoq.net_profit_cr)) * 10000) / 100;
      }
    }
  }

  return quarters;
}

function parseShareholdingTable(html: string): ShareholdingQuarter[] {
  const sec = html.match(/<section id="shareholding"[^>]*>([\s\S]*?)<\/section>/i);
  if (!sec) return [];

  const { headers, rows } = extractTableData(sec[1]);
  const rowArrays = Object.values(rows);
  if (!headers.length || !rowArrays.length) return [];

  const maxRowLen = Math.max(...rowArrays.map(r => r.length), 0);
  const numCols = Math.min(headers.length, maxRowLen);

  const getRowVal = (nameSubstr: string, idx: number): number | null => {
    const target = nameSubstr.toLowerCase();
    const excludeGrowth = target === 'sales' || target === 'revenue';
    for (const [k, v] of Object.entries(rows)) {
      const kl = k.toLowerCase();
      if (excludeGrowth && (kl.includes('growth') || kl.includes('%') || kl.includes('yoy') || kl.includes('qoq'))) {
        continue;
      }
      if (kl.includes(target)) {
        if (idx < v.length) return cleanNumber(v[idx]);
      }
    }
    return null;
  };

  const history: ShareholdingQuarter[] = [];
  for (let i = 0; i < numCols; i++) {
    const qName = headers[i];
    const promoters = getRowVal('Promoters', i);
    const fiis = getRowVal('FII', i);
    const diis = getRowVal('DII', i);
    const govt = getRowVal('Government', i);
    const pub = getRowVal('Public', i);
    const others = getRowVal('Others', i);
    const pledged = getRowVal('Pledged', i);

    let instTotal: number | null = null;
    if (fiis !== null || diis !== null) {
      instTotal = Math.round(((fiis || 0) + (diis || 0)) * 100) / 100;
    }

    history.push({
      quarter: qName,
      promoters_pct: promoters,
      fiis_pct: fiis,
      fii_pct: fiis,
      diis_pct: diis,
      dii_pct: diis,
      government_pct: govt,
      public_pct: pub,
      others_pct: others,
      pledged_pct: pledged,
      institutional_total_pct: instTotal,
      institutional_change_qoq: null,
      fii_change_qoq: null,
      dii_change_qoq: null,
    });
  }

  for (let i = 1; i < history.length; i++) {
    const curr = history[i];
    const prev = history[i - 1];
    if (curr.institutional_total_pct !== null && prev.institutional_total_pct !== null) {
      curr.institutional_change_qoq = Math.round((curr.institutional_total_pct - prev.institutional_total_pct) * 100) / 100;
    }
    if (curr.fiis_pct !== null && prev.fiis_pct !== null) {
      curr.fii_change_qoq = Math.round((curr.fiis_pct - prev.fiis_pct) * 100) / 100;
    }
    if (curr.diis_pct !== null && prev.diis_pct !== null) {
      curr.dii_change_qoq = Math.round((curr.diis_pct - prev.diis_pct) * 100) / 100;
    }
  }

  return history;
}

function parseBalanceSheet(html: string): BalanceSheetData {
  const sec = html.match(/<section id="balance-sheet"[^>]*>([\s\S]*?)<\/section>/i);
  if (!sec) return {};

  const { headers, rows } = extractTableData(sec[1]);
  if (!headers.length || !Object.keys(rows).length) return {};

  const latestIdx = headers.length - 1;
  const getLatestRowVal = (nameSubstr: string): number | null => {
    const target = nameSubstr.toLowerCase();
    for (const [k, v] of Object.entries(rows)) {
      if (k.toLowerCase().includes(target)) {
        if (latestIdx < v.length) return cleanNumber(v[latestIdx]);
      }
    }
    return null;
  };

  const equity = getLatestRowVal('Equity Capital');
  const reserves = getLatestRowVal('Reserves');
  const borrowings = getLatestRowVal('Borrowings');
  const fixedAssets = getLatestRowVal('Fixed Assets');
  const totalAssets = getLatestRowVal('Total Assets');

  let debtToEquity: number | null = null;
  if (borrowings !== null && equity !== null && reserves !== null) {
    const netWorth = equity + reserves;
    if (netWorth > 0) {
      debtToEquity = Math.round((borrowings / netWorth) * 100) / 100;
    }
  }

  return {
    as_of: latestIdx >= 0 ? headers[latestIdx] : null,
    equity_capital_cr: equity,
    reserves_cr: reserves,
    borrowings_cr: borrowings,
    fixed_assets_cr: fixedAssets,
    total_assets_cr: totalAssets,
    debt_to_equity: debtToEquity,
  };
}

function parseScreenerHtml(html: string, symbol: string): FullFundamentals {
  const titleMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const companyName = titleMatch ? cleanText(titleMatch[1]) : symbol;

  const ratios = parseTopRatios(html);
  const prosCons = parseProsCons(html);
  const quarters = parseQuartersTable(html);
  const shareholding = parseShareholdingTable(html);
  const balanceSheet = parseBalanceSheet(html);

  const latestQ = quarters.length > 0 ? quarters[quarters.length - 1] : null;
  const latestSh = shareholding.length > 0 ? shareholding[shareholding.length - 1] : null;

  let consecProfitGrowth = 0;
  for (let i = quarters.length - 1; i >= 0; i--) {
    const q = quarters[i];
    const growth = q.profit_growth_yoy_pct ?? q.profit_growth_qoq_pct;
    if (growth !== null && growth !== undefined && growth > 0) {
      consecProfitGrowth++;
    } else {
      break;
    }
  }

  let healthScore = 50;
  if (ratios.roe_pct && ratios.roe_pct > 15) healthScore += 10;
  if (ratios.roce_pct && ratios.roce_pct > 15) healthScore += 10;
  if (latestQ?.profit_growth_yoy_pct && latestQ.profit_growth_yoy_pct > 20) healthScore += 15;
  if (latestQ?.sales_growth_yoy_pct && latestQ.sales_growth_yoy_pct > 15) healthScore += 10;
  if (latestSh?.institutional_change_qoq && latestSh.institutional_change_qoq > 0) healthScore += 10;
  if (balanceSheet.debt_to_equity !== null && balanceSheet.debt_to_equity !== undefined && balanceSheet.debt_to_equity > 1.5) {
    healthScore -= 15;
  }
  healthScore = Math.max(0, Math.min(100, healthScore));

  return {
    symbol,
    company_name: companyName,
    ratios,
    quarters,
    shareholding,
    balance_sheet: balanceSheet,
    pros_cons: prosCons,
    derived_metrics: {
      latest_net_profit_yoy_pct: latestQ?.profit_growth_yoy_pct ?? null,
      latest_sales_yoy_pct: latestQ?.sales_growth_yoy_pct ?? null,
      latest_opm_pct: latestQ?.opm_pct ?? null,
      margin_expansion_yoy: latestQ?.margin_expansion_yoy ?? null,
      consecutive_profit_growth_quarters: consecProfitGrowth,
      fii_dii_total_pct: latestSh?.institutional_total_pct ?? null,
      fii_dii_net_change_qoq: latestSh?.institutional_change_qoq ?? null,
      debt_to_equity: balanceSheet.debt_to_equity ?? ratios.debt_to_equity ?? null,
      fundamental_health_score: healthScore,
    },
    updated_at: new Date().toISOString(),
    success: true,
  };
}

const QUARTER_MONTH_INDEX: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

export function assessScreenerQuarters(html: string): { count: number; latestMonths: number } {
  if (!html) return { count: 0, latestMonths: 0 };
  const qSec = html.match(/<section[^>]*id="quarters"[^>]*>([\s\S]*?)<\/section>/i)?.[1] || '';
  if (!qSec) return { count: 0, latestMonths: 0 };
  let count = 0;
  let latestMonths = 0;
  const thRegex = /<th[^>]*>([\s\S]*?)<\/th>/gi;
  let m: RegExpExecArray | null;
  while ((m = thRegex.exec(qSec)) !== null) {
    const txt = m[1].replace(/<[^>]+>/g, '').trim();
    const qm = txt.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})$/i);
    if (qm) {
      count += 1;
      const ym = parseInt(qm[2], 10) * 12 + (QUARTER_MONTH_INDEX[qm[1].toLowerCase()] ?? 0);
      if (ym > latestMonths) latestMonths = ym;
    }
  }
  return { count, latestMonths };
}

export function isFreshScreenerQuarters(stats: { count: number; latestMonths: number }): boolean {
  const now = new Date();
  const cutoffMonths = now.getFullYear() * 12 + now.getMonth() - 15;
  return stats.count >= 4 && stats.latestMonths >= cutoffMonths;
}

async function fetchScreenerHtml(symbol: string): Promise<{ html: string; entityBasis: 'Consolidated' | 'Standalone' } | null> {
  const cleanSym = normalizeScreenerSymbol(symbol);
  if (!cleanSym) return null;

  const consolidatedUrl = `https://www.screener.in/company/${encodeURIComponent(cleanSym)}/consolidated/`;
  const standaloneUrl = `https://www.screener.in/company/${encodeURIComponent(cleanSym)}/`;

  let consolidatedHtml: string | null = null;
  let consolidatedStats = { count: 0, latestMonths: 0 };

  try {
    const resp = await fetch(consolidatedUrl, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(3800),
    });
    if (resp.ok) {
      const html = await resp.text();
      if (html.includes('top-ratios')) {
        consolidatedHtml = html;
        consolidatedStats = assessScreenerQuarters(html);
        // Fast path: active consolidated reporter with >=4 quarters and recent filings
        if (isFreshScreenerQuarters(consolidatedStats)) {
          return { html: consolidatedHtml, entityBasis: 'Consolidated' };
        }
      }
    }
  } catch {
    // fall through to standalone
  }

  // Fallback / comparison: many NSE small/midcaps report standalone only, while Screener's
  // /consolidated/ URL still returns HTTP 200 with 0–1 stale historical quarters (e.g. Dec 2021)
  try {
    const resp = await fetch(standaloneUrl, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(3800),
    });
    if (resp.ok) {
      const standaloneHtml = await resp.text();
      if (standaloneHtml.includes('top-ratios')) {
        if (!consolidatedHtml) return { html: standaloneHtml, entityBasis: 'Standalone' };
        const standaloneStats = assessScreenerQuarters(standaloneHtml);
        if (
          standaloneStats.latestMonths > consolidatedStats.latestMonths ||
          (standaloneStats.latestMonths === consolidatedStats.latestMonths && standaloneStats.count > consolidatedStats.count)
        ) {
          return { html: standaloneHtml, entityBasis: 'Standalone' };
        }
        return { html: consolidatedHtml, entityBasis: 'Consolidated' };
      }
    }
  } catch {
    // fall through
  }

  if (consolidatedHtml) return { html: consolidatedHtml, entityBasis: 'Consolidated' };

  try {
    const searchUrl = `https://www.screener.in/api/company/search/?q=${encodeURIComponent(cleanSym)}`;
    const sResp = await fetch(searchUrl, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(3200),
    });
    if (sResp.ok) {
      const results = await sResp.json();
      if (Array.isArray(results)) {
        for (const res of results.slice(0, 2)) {
          const relUrl = res?.url;
          if (relUrl) {
            const targetUrl = relUrl.startsWith('/') ? `https://www.screener.in${relUrl}` : relUrl;
            let parsedTarget: URL;
            try {
              parsedTarget = new URL(targetUrl);
            } catch {
              continue;
            }
            if (parsedTarget.protocol !== 'https:' || (parsedTarget.hostname !== 'www.screener.in' && parsedTarget.hostname !== 'screener.in')) {
              continue;
            }
            const tResp = await fetch(parsedTarget.toString(), {
              headers: DEFAULT_HEADERS,
              signal: AbortSignal.timeout(3800),
            });
            if (tResp.ok) {
              const html = await tResp.text();
              if (html.includes('top-ratios')) {
                const entityBasis: 'Consolidated' | 'Standalone' = /\/consolidated\/?/i.test(parsedTarget.pathname)
                  || /<link[^>]+rel=["']canonical["'][^>]+consolidated/i.test(html)
                  ? 'Consolidated'
                  : 'Standalone';
                return { html, entityBasis };
              }
            }
          }
        }
      }
    }
  } catch {
    // ignore search fallback errors
  }

  return null;
}

/**
 * Get full company fundamental details along with raw Screener HTML for single-pass downstream parsing.
 */
export async function getCompanyFundamentalsWithHtml(
  symbol: string,
  forceRefresh: boolean = false
): Promise<{ data: FullFundamentals; html: string | null; entityBasis?: 'Consolidated' | 'Standalone' }> {
  const cleanSym = normalizeScreenerSymbol(symbol);
  const cacheKey = `full_${cleanSym}`;
  const now = Date.now();

  if (!forceRefresh) {
    const cached = fundamentalCache.get(cacheKey);
    const cachedHtml = rawHtmlCache.get(cleanSym);
    if (cached && (now - cached.timestamp < CACHE_TTL_MS)) {
      return {
        data: cached.data,
        html: cachedHtml && (now - cachedHtml.timestamp < RAW_HTML_TTL_MS) ? cachedHtml.html : null,
        entityBasis: cached.data.entity_basis || cachedHtml?.entityBasis,
      };
    }
    const existingFlight = fundamentalInFlight.get(cleanSym);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const task = (async (): Promise<{ data: FullFundamentals; html: string | null; entityBasis?: 'Consolidated' | 'Standalone' }> => {
    const fetched = await fetchScreenerHtml(cleanSym);
    if (!fetched) {
      const stale = fundamentalCache.get(cacheKey);
      if (stale) {
        const staleHtml = rawHtmlCache.get(cleanSym);
        return {
          data: stale.data,
          html: staleHtml?.html || null,
          entityBasis: stale.data.entity_basis || staleHtml?.entityBasis,
        };
      }
      return {
        data: {
          symbol: cleanSym,
          company_name: cleanSym,
          ratios: {},
          quarters: [],
          shareholding: [],
          balance_sheet: {},
          pros_cons: { pros: [], cons: [] },
          derived_metrics: {},
          error: `Could not fetch fundamentals for ${cleanSym}`,
        },
        html: null,
      };
    }

    const { html, entityBasis } = fetched;
    const parsed = parseScreenerHtml(html, cleanSym);
    parsed.entity_basis = entityBasis;
    const ts = Date.now();
    fundamentalCache.set(cacheKey, { data: parsed, timestamp: ts });
    rawHtmlCache.set(cleanSym, { html, entityBasis, timestamp: ts });
    ensureSummaryCacheLoaded();
    summaryCache.set(cleanSym, { summary: extractFundamentalSummary(parsed), timestamp: ts });
    scheduleSummaryCacheFlush();
    return { data: parsed, html, entityBasis };
  })();

  if (!forceRefresh) {
    fundamentalInFlight.set(cleanSym, task);
  }
  try {
    return await task;
  } finally {
    if (!forceRefresh && fundamentalInFlight.get(cleanSym) === task) {
      fundamentalInFlight.delete(cleanSym);
    }
  }
}

/**
 * Get full company fundamental details
 */
export async function getCompanyFundamentals(symbol: string, forceRefresh: boolean = false): Promise<FullFundamentals> {
  const res = await getCompanyFundamentalsWithHtml(symbol, forceRefresh);
  return res.data;
}

export async function fetchFundamentalsBatch(
  symbols: string[],
  concurrency: number = 3
): Promise<Record<string, FundamentalSummary>> {
  ensureSummaryCacheLoaded();
  const unique = Array.from(
    new Set((symbols || []).map(s => String(s || '').trim().toUpperCase()).filter(Boolean))
  ).slice(0, 30);

  const out: Record<string, FundamentalSummary> = {};
  const toFetch: string[] = [];

  for (const sym of unique) {
    const cached = getCachedFundamentalSummary(sym);
    if (cached && cached.fundamentals_loaded) {
      out[sym] = cached;
    } else {
      toFetch.push(sym);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, 4));
  let idx = 0;

  async function worker(): Promise<void> {
    while (idx < toFetch.length) {
      const currentIdx = idx++;
      const sym = toFetch[currentIdx];
      try {
        const full = await getCompanyFundamentals(sym, false);
        const summary = extractFundamentalSummary(full);
        out[sym] = summary;
      } catch {
        out[sym] = {
          symbol: sym,
          sales_yoy_pct: null,
          pat_yoy_pct: null,
          roe_pct: null,
          roce_pct: null,
          pe_ratio: null,
          debt_to_equity: null,
          institutional_pct: null,
          health_score: null,
          fundamentals_loaded: false,
        };
      }
      if (idx < toFetch.length) {
        await new Promise(resolve => setTimeout(resolve, 180));
      }
    }
  }

  if (toFetch.length > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  return out;
}

export async function getCompanyRatios(symbol: string, forceRefresh: boolean = false): Promise<CompanyRatios> {
  const full = await getCompanyFundamentals(symbol, forceRefresh);
  return full.ratios || {};
}

export async function getQuarterlyResults(symbol: string, forceRefresh: boolean = false): Promise<QuarterlyResult[]> {
  const full = await getCompanyFundamentals(symbol, forceRefresh);
  return full.quarters || [];
}

export async function getShareholdingPattern(symbol: string, forceRefresh: boolean = false): Promise<ShareholdingQuarter[]> {
  const full = await getCompanyFundamentals(symbol, forceRefresh);
  return full.shareholding || [];
}

export async function getCompanyProsCons(symbol: string, forceRefresh: boolean = false): Promise<{ pros: string[]; cons: string[] }> {
  const full = await getCompanyFundamentals(symbol, forceRefresh);
  return full.pros_cons || { pros: [], cons: [] };
}
