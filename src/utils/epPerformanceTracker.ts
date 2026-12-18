import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import yahooFinanceModule from 'yahoo-finance2';
import { computeMAStructure, getLowestVolMap } from './bullSnortTracker.js';
import { getCachedFundamentalSummary } from './screenerFundamentals.js';

export type EpHistoryScope = '4m' | '1y' | 'all';
export type McapTier = 'MICRO' | 'SMALL' | 'MID' | 'LARGE' | 'UNKNOWN';

const YahooFinanceClass = (yahooFinanceModule as any).default || yahooFinanceModule;
let fallbackYfInstance: any = null;

function getYfClient(provided?: any) {
  if (provided) return provided;
  if (!fallbackYfInstance) {
    try {
      fallbackYfInstance = new YahooFinanceClass({ suppressNotices: ['yahooSurvey'] });
    } catch {
      fallbackYfInstance = null;
    }
  }
  return fallbackYfInstance;
}

function mapSymbolForYf(sym: string): string {
  if (!sym) return '';
  const clean = sym.replace('.NS', '').trim().toUpperCase();
  const mapping: Record<string, string> = {
    'M_M': 'M&M',
    'L_T': 'LT',
    'M_M_FIN': 'M&MFIN',
    'L_TFH': 'L&TFH',
    'BAJAJ_AUTO': 'BAJAJ-AUTO',
    'TATA_MOTOR': 'TATAMOTORS',
    'TATA_MOTORS': 'TATAMOTORS',
    'TATA_STEEL': 'TATASTEEL',
    'JSW_STEEL': 'JSWSTEEL',
    'NHIT': 'NHIT-IV',
    'NAM_INDIA': 'NAM-INDIA'
  };
  if (mapping[clean]) return mapping[clean] + '.NS';
  return clean.replace(/_/g, '-').replace(/\^/, '') + '.NS';
}

let smeSymbolsSet: Set<string> = new Set();
function loadSmeSymbols(): Set<string> {
  if (smeSymbolsSet.size > 0) return smeSymbolsSet;
  try {
    const p = path.join(process.cwd(), 'sme_symbols.json');
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf8');
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        smeSymbolsSet = new Set(arr.map((s: string) => String(s).trim().toUpperCase()));
      }
    }
  } catch (err) {
    console.error("Error reading sme_symbols.json in epPerformanceTracker:", err);
  }
  return smeSymbolsSet;
}

export function isEpSme(symbol: string): boolean {
  if (!symbol) return false;
  const set = loadSmeSymbols();
  const clean = String(symbol).replace('.NS', '').replace('NSE:', '').replace('BSE:', '').trim().toUpperCase();
  return set.has(clean);
}

export function normalizeEpScore(raw: number | null | undefined): number {
  if (raw === null || raw === undefined || isNaN(Number(raw))) return 0;
  const val = Number(raw);
  if (val > 0 && val <= 1.01) {
    return Number((val * 100).toFixed(1));
  }
  return Number(Math.max(0, Math.min(100, val)).toFixed(1));
}

export function normalizeCloseLocPct(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined || isNaN(Number(raw))) return null;
  const val = Number(raw);
  if (val >= 0 && val <= 1.01) {
    return Number((val * 100).toFixed(1));
  }
  return Number(Math.max(0, Math.min(100, val)).toFixed(1));
}

export function classifyMcapTier(mcapCr: number | null | undefined): McapTier {
  if (mcapCr === null || mcapCr === undefined || isNaN(Number(mcapCr)) || Number(mcapCr) <= 0) return 'UNKNOWN';
  const v = Number(mcapCr);
  if (v >= 20000) return 'LARGE';
  if (v >= 5000) return 'MID';
  if (v >= 500) return 'SMALL';
  return 'MICRO';
}

export interface EpPerformancePick {
  id: string | number;
  symbol: string;
  company_name: string;
  exchange: string;
  sector: string;
  industry: string;
  ep_date: string;
  ep_month: string;
  ep_type: string;
  confidence: string;
  ep_score: number;
  neglect_score?: number | null;
  catalyst_score?: number | null;
  reprice_score?: number | null;
  trigger_gap_pct?: number | null;
  trigger_change_pct?: number | null;
  trigger_rvol?: number | null;
  close_loc_pct?: number | null;
  market_cap_cr?: number | null;
  avg_turnover_cr?: number | null;
  mcap_tier: McapTier;
  setup_state?: string | null;
  tradability_status?: string | null;
  catalyst_status?: string | null;
  price_acceptance_status?: string | null;
  participation_status?: string | null;
  context_status?: string | null;
  entry_price: number;
  current_price: number;
  peak_price: number;
  max_gain_pct: number;
  drawdown_from_peak_pct: number;
  current_return_pct: number;
  nifty_alpha_pct: number;
  ret_1w?: number | null;
  ret_1m?: number | null;
  is_win: boolean;
  is_active_leader: boolean;
  winner_score: number;
  volume: number;
  avg_volume?: number | null;
  avg_volume_50d?: number | null;
  vol_multiple?: number | null;
  rvol?: number | null;
  rvol_50?: number | null;
  is_blue_bar?: boolean;
  is_green_bar?: boolean;
  is_orange_bar?: boolean;
  lowest_vol_period?: 'M' | 'Q' | 'Y' | null;
  lowest_vol_desc?: string | null;
  high_1m?: number | null;
  dist_high_1m_pct?: number | null;
  is_1m_high?: boolean;
  is_near_1m_high?: boolean;
  ema_9?: number | null;
  ema_21?: number | null;
  sma_50?: number | null;
  dma_200?: number | null;
  ma_structure?: string;
  ma_structure_desc?: string | null;
  dist_ema9_pct?: number | null;
  dist_ema21_pct?: number | null;
  dist_sma50_pct?: number | null;
  dist_dma200_pct?: number | null;
  ema_10?: number | null;
  ema_20?: number | null;
  ema_50?: number | null;
  ema_200?: number | null;
  daily_range_pct: number;
  day_change_pct?: number;
  change_pct?: number;
  day_high?: number | null;
  day_low?: number | null;
  intraday_range_pct?: number | null;
  range_5d_pct?: number | null;
  pre_breakout_range_5d_pct?: number | null;
  is_post_ep_breakout?: boolean;
  days_tracked: number;
  status: 'ACTIVE' | 'CLOSED';
  is_sme?: boolean;
  benchmark_return_pct?: number;
  sales_yoy_pct?: number | null;
  pat_yoy_pct?: number | null;
  roe_pct?: number | null;
  roce_pct?: number | null;
  pe_ratio?: number | null;
  debt_to_equity?: number | null;
  institutional_pct?: number | null;
  fundamentals_loaded?: boolean;
}

export interface EpFactorEdgeRow {
  label: string;
  filter_key: string;
  filter_value: string;
  count: number;
  wins: number;
  big_wins: number;
  win_rate_pct: number;
  big_win_rate_pct: number;
  avg_max_gain_pct: number;
  avg_current_return_pct: number;
  avg_alpha_pct: number;
  active_leaders: number;
}

export interface EpFactorEdgeAnalytics {
  sample_size: number;
  by_catalyst: EpFactorEdgeRow[];
  by_ep_score: EpFactorEdgeRow[];
  by_gap: EpFactorEdgeRow[];
  by_closeloc: EpFactorEdgeRow[];
  by_trigger_rvol: EpFactorEdgeRow[];
  by_mcap_tier: EpFactorEdgeRow[];
  by_ma_structure: EpFactorEdgeRow[];
  by_sector: EpFactorEdgeRow[];
}

export interface EpPerformanceSummary {
  total_picks: number;
  win_rate_pct: number;
  big_winners_count: number;
  active_leaders_count: number;
  avg_winner_score: number;
  avg_max_gain_pct: number;
  avg_current_return_pct: number;
  avg_nifty_alpha_pct: number;
  avg_ret_1w_pct?: number;
  avg_ret_1m_pct?: number;
  available_months: string[];
  catalyst_types: string[];
  sectors: string[];
  scope: EpHistoryScope;
}

export interface EpPerformanceFilters {
  scope?: EpHistoryScope;
  preset?: string;
  month?: string;
  from_date?: string;
  to_date?: string;
  search?: string;
  catalyst?: string;
  confidence?: string;
  sector?: string;
  mcap_tier?: string;
  setup_state?: string;
  min_turnover?: string | number;
  min_ep_score?: string | number;
  min_neglect?: string | number;
  min_catalyst?: string | number;
  min_reprice?: string | number;
  min_gap?: string | number;
  min_closeloc?: string | number;
  min_trigger_rvol?: string | number;
  max_gain?: string;
  min_return?: string | number;
  max_drawdown?: string | number;
  min_ret_1w?: string | number;
  min_ret_1m?: string | number;
  min_sales_yoy?: string | number;
  min_pat_yoy?: string | number;
  min_roe?: string | number;
  price_high?: string;
  ma_structure?: string;
  volume_alerts?: string;
  daily_range?: string;
  day_range?: string;
  change_min?: string | number;
  change_max?: string | number;
  daily_change_min?: string | number;
  daily_change_max?: string | number;
  daily_range_min?: string | number;
  daily_range_max?: string | number;
  min_days?: string | number;
  max_days?: string | number;
  max_range_5d?: string | number;
  unique_symbols?: boolean | string;
  exclude_sme?: boolean | string;
  sort_by?: string;
  sort_order?: 'asc' | 'desc';
}

const cachedEpPicksByScope: Record<EpHistoryScope, { picks: EpPerformancePick[]; ts: number } | null> = {
  '4m': null,
  '1y': null,
  'all': null,
};
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const inFlightByScope: Record<EpHistoryScope, Promise<EpPerformancePick[]> | null> = {
  '4m': null,
  '1y': null,
  'all': null,
};

export function normalizeScope(raw?: string | null): EpHistoryScope {
  const s = String(raw || '').toLowerCase().trim();
  if (s === '1y' || s === 'year') return '1y';
  if (s === 'all' || s === 'max' || s === 'full') return 'all';
  return '4m';
}

const EP_PERF_SCOPES: EpHistoryScope[] = ['4m', '1y', 'all'];

export function invalidateEpPerformanceCache(): void {
  cachedEpPicksByScope['4m'] = null;
  cachedEpPicksByScope['1y'] = null;
  cachedEpPicksByScope['all'] = null;
  yfQuoteCache.clear();
  for (const sc of EP_PERF_SCOPES) {
    try {
      const diskPath = path.join(process.cwd(), 'data', `ep_performance_cache_v2_${sc}.json`);
      if (fs.existsSync(diskPath)) {
        fs.unlinkSync(diskPath);
      }
    } catch {
      // ignore disk cleanup error
    }
  }
}

let recentDbDatesMemo: { dates: string[]; ts: number } | null = null;
const RECENT_DB_DATES_TTL_MS = 60 * 1000; // 60 seconds

async function getRecentDbEpDatesCached(prisma: PrismaClient): Promise<string[]> {
  const now = Date.now();
  if (recentDbDatesMemo && (now - recentDbDatesMemo.ts) < RECENT_DB_DATES_TTL_MS) {
    return recentDbDatesMemo.dates;
  }
  const rows = await prisma.epFeature.groupBy({
    by: ['featureDate'],
    orderBy: { featureDate: 'desc' },
    take: 6,
  });
  const dates = (rows || []).map(r => r.featureDate).filter(Boolean) as string[];
  recentDbDatesMemo = { dates, ts: now };
  return dates;
}

async function isEpCacheFreshAgainstDb(prisma: PrismaClient, picks: EpPerformancePick[], scope: EpHistoryScope): Promise<boolean> {
  if (!Array.isArray(picks) || picks.length === 0) return false;
  try {
    const recentDbDates = await getRecentDbEpDatesCached(prisma);
    if (!recentDbDates || recentDbDates.length === 0) return true;

    const activeMonthsSet = scope === '4m' ? new Set(getActiveEpMonths(4)) : null;
    const cachedDateSet = new Set<string>();
    for (const p of picks) {
      if (p && p.ep_date) cachedDateSet.add(p.ep_date);
    }

    for (const d of recentDbDates) {
      if (!d) continue;
      if (activeMonthsSet && !activeMonthsSet.has(getMonthKey(d))) continue;
      if (!cachedDateSet.has(d)) {
        return false;
      }
    }
    return true;
  } catch {
    return true;
  }
}

export function computeCompositeWinnerScore(p: {
  ep_score?: number | null;
  catalyst_score?: number | null;
  close_loc_pct?: number | null;
  trigger_rvol?: number | null;
  max_gain_pct?: number | null;
  current_return_pct?: number | null;
  nifty_alpha_pct?: number | null;
  ma_structure?: string | null;
  current_price?: number | null;
  dma_200?: number | null;
  drawdown_from_peak_pct?: number | null;
  is_1m_high?: boolean;
  is_near_1m_high?: boolean;
  dist_high_1m_pct?: number | null;
  is_orange_bar?: boolean;
  lowest_vol_period?: string | null;
  is_blue_bar?: boolean;
  is_green_bar?: boolean;
  avg_turnover_cr?: number | null;
}): number {
  const epScore = p.ep_score != null ? Math.max(0, Math.min(100, Number(p.ep_score))) : 50;
  const catScore = p.catalyst_score != null ? Math.max(0, Math.min(100, Number(p.catalyst_score))) : 50;
  const closeLoc = p.close_loc_pct != null ? Math.max(0, Math.min(100, Number(p.close_loc_pct))) : 55;
  const trigRvol = p.trigger_rvol != null ? Math.max(0, Number(p.trigger_rvol)) : 1.5;

  // 1. Trigger Quality (35 pts)
  const triggerPts =
    (epScore / 100) * 14 +
    (catScore / 100) * 8 +
    (Math.max(0, closeLoc - 25) / 75) * 7 +
    (Math.min(trigRvol, 5.0) / 5.0) * 6;

  // 2. Post-EP Performance & Alpha (35 pts)
  const maxGain = Math.max(0, Math.min(50, Number(p.max_gain_pct || 0)));
  const curRet = Math.max(-10, Math.min(40, Number(p.current_return_pct || 0)));
  const alpha = Math.max(-10, Math.min(30, Number(p.nifty_alpha_pct || 0)));
  const perfPts =
    (maxGain / 50) * 14 +
    ((curRet + 10) / 50) * 11 +
    ((alpha + 10) / 40) * 10;

  // 3. Trend & Supply Survival (30 pts)
  const ma = (p.ma_structure || '').toUpperCase();
  const above200 = (p.current_price || 0) >= (p.dma_200 || 0);
  let maPts = 0;
  if (ma === 'ABOVE_9EMA') maPts = above200 ? 14 : 10;
  else if (ma === 'BETWEEN_9_21') maPts = above200 ? 13 : 9;
  else if (ma === 'BETWEEN_21_50') maPts = above200 ? 10 : 6;
  else if (ma === 'NEAR_50SMA') maPts = above200 ? 8 : 4;
  else if (ma === 'ABOVE_10' || ma === 'ABOVE_20' || ma === 'ABOVE_50') maPts = 10;
  else if (ma === 'BELOW_50SMA') maPts = above200 ? 3 : 0;

  const dd = Number(p.drawdown_from_peak_pct ?? 0); // negative or 0
  let ddPts = 0;
  if (dd >= -3) ddPts = 8;
  else if (dd >= -8) ddPts = 6.5;
  else if (dd >= -15) ddPts = 4.5;
  else if (dd >= -25) ddPts = 2;

  let ctxPts = 0;
  if (p.is_1m_high) ctxPts += 5;
  else if (p.is_near_1m_high) ctxPts += 4;
  else if ((p.dist_high_1m_pct ?? -99) >= -8) ctxPts += 2;

  if (p.is_orange_bar || p.lowest_vol_period) ctxPts += 3;
  else if (p.is_blue_bar || p.is_green_bar) ctxPts += 2;
  ctxPts = Math.min(8, ctxPts);

  let total = triggerPts + perfPts + maPts + ddPts + ctxPts;
  if (p.avg_turnover_cr !== null && p.avg_turnover_cr !== undefined && p.avg_turnover_cr < 0.5) {
    total -= 6;
  }

  return Math.max(0, Math.min(100, Math.round(total)));
}

export function isPickActiveLeader(p: {
  max_gain_pct?: number;
  drawdown_from_peak_pct?: number;
  current_price?: number;
  ema_21?: number | null;
  sma_50?: number | null;
  ma_structure?: string | null;
}): boolean {
  const maxGain = Number(p.max_gain_pct || 0);
  const dd = Number(p.drawdown_from_peak_pct ?? -100);
  const price = Number(p.current_price || 0);
  if (maxGain < 10 || dd < -15 || price <= 0) return false;
  const above21 = p.ema_21 != null && p.ema_21 > 0 && price >= p.ema_21;
  const above50 = p.sma_50 != null && p.sma_50 > 0 && price >= p.sma_50;
  const ma = (p.ma_structure || '').toUpperCase();
  const structureOk = ['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(ma);
  return above21 || above50 || structureOk;
}

const yfQuoteCache = new Map<string, { quote: any; ts: number }>();
const YF_QUOTE_TTL_MS = 10 * 60 * 1000; // 10 minutes

async function fetchYfQuotesBatch(symbols: string[], yfClient: any): Promise<Record<string, any>> {
  const result: Record<string, any> = {};
  if (!yfClient || symbols.length === 0) return result;

  const now = Date.now();
  const toFetch: string[] = [];

  for (const sym of symbols) {
    const cached = yfQuoteCache.get(sym);
    if (cached && now - cached.ts < YF_QUOTE_TTL_MS) {
      result[sym] = cached.quote;
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length === 0) return result;

  // Process all symbols in chunks of 50 to keep response latency snappy and avoid socket timeouts
  const candidates = toFetch;
  const CHUNK_SIZE = 50;
  const chunkPromises = [];

  for (let i = 0; i < candidates.length; i += CHUNK_SIZE) {
    const chunk = candidates.slice(i, i + CHUNK_SIZE);
    const p = (async () => {
      try {
        const tickers = chunk.map(mapSymbolForYf);
        const quotes = await Promise.race([
          yfClient.quote(tickers),
          new Promise<any[]>((_, reject) => setTimeout(() => reject(new Error('YF timeout')), 3500))
        ]);
        if (Array.isArray(quotes)) {
          for (const q of quotes) {
            if (!q || !q.symbol) continue;
            const cleanTicker = q.symbol.replace('.NS', '').toUpperCase();
            const underTicker = cleanTicker.replace(/-/g, '_');
            yfQuoteCache.set(cleanTicker, { quote: q, ts: now });
            yfQuoteCache.set(underTicker, { quote: q, ts: now });
            result[cleanTicker] = q;
            result[underTicker] = q;
          }
        }
      } catch (e: any) {
        console.warn(`[EP Performance] YF batch quote notice:`, e?.message || String(e));
      }
    })();
    chunkPromises.push(p);
  }

  await Promise.allSettled(chunkPromises);
  return result;
}

const EP_MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getMonthKey(dateStr: string): string {
  try {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || '').trim());
    if (match) {
      const mIdx = parseInt(match[2], 10) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        return `${EP_MONTH_ABBR[mIdx]} ${match[1]}`;
      }
    }
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr || '').slice(0, 7);
    return `${EP_MONTH_ABBR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  } catch {
    return String(dateStr || '').slice(0, 7);
  }
}

export function getActiveEpMonths(count: number = 4, referenceDate?: Date | string): string[] {
  let ref: Date;
  if (referenceDate) {
    ref = new Date(referenceDate);
  } else {
    ref = new Date();
  }
  if (isNaN(ref.getTime())) ref = new Date();

  const months: string[] = [];
  const current = new Date(ref.getFullYear(), ref.getMonth(), 1);
  for (let i = 0; i < count; i++) {
    const d = new Date(current.getFullYear(), current.getMonth() - i, 1);
    months.push(d.toLocaleString('en-US', { month: 'short', year: 'numeric' }));
  }
  return months;
}

export function getActiveEpCutoffDate(count: number = 4, referenceDate?: Date | string): string {
  let ref: Date;
  if (referenceDate) {
    ref = new Date(referenceDate);
  } else {
    ref = new Date();
  }
  if (isNaN(ref.getTime())) ref = new Date();

  const earliestMonth = new Date(ref.getFullYear(), ref.getMonth() - (count - 1), 1);
  const y = earliestMonth.getFullYear();
  const m = String(earliestMonth.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

function calculateSeriesEMA(prices: number[], period: number): number | null {
  if (!prices || prices.length < period) return null;
  const k = 2 / (period + 1);
  let ema = prices.slice(0, period).reduce((sum, p) => sum + p, 0) / period;
  for (let i = period; i < prices.length; i++) {
    ema = prices[i] * k + ema * (1 - k);
  }
  return Number(ema.toFixed(2));
}

function calculateSeriesSMA(prices: number[], period: number): number | null {
  if (!prices || prices.length < period) return null;
  const slice = prices.slice(-period);
  return Number((slice.reduce((a, b) => a + b, 0) / period).toFixed(2));
}

export function enrichPicksWithLiveQuotes(picks: EpPerformancePick[], liveMap?: Map<string, any>): EpPerformancePick[] {
  const lowestVolMap = getLowestVolMap();
  const nowMs = Date.now();

  for (const p of picks) {
    if (p.ep_date) {
      const tDate = new Date(p.ep_date);
      if (!isNaN(tDate.getTime())) {
        p.days_tracked = Math.max(1, Math.round((nowMs - tDate.getTime()) / (1000 * 60 * 60 * 24)));
      }
    }

    // Attach cached Screener fundamental summary if available
    const fund = getCachedFundamentalSummary(p.symbol);
    if (fund && fund.fundamentals_loaded) {
      p.sales_yoy_pct = fund.sales_yoy_pct;
      p.pat_yoy_pct = fund.pat_yoy_pct;
      p.roe_pct = fund.roe_pct;
      p.roce_pct = fund.roce_pct;
      p.pe_ratio = fund.pe_ratio;
      p.debt_to_equity = fund.debt_to_equity;
      p.institutional_pct = fund.institutional_pct;
      p.fundamentals_loaded = true;
    }

    if (!liveMap || liveMap.size === 0) continue;

    const symKey = p.symbol.toUpperCase();
    const live = liveMap.get(symKey) || liveMap.get(symKey.replace(/_/g, '-')) || liveMap.get(symKey.replace(/-/g, '_'));
    if (!live) continue;

    if ((!p.sector || p.sector === 'Diversified') && live.sector) {
      p.sector = String(live.sector).trim() || p.sector;
    }
    if ((!p.company_name || p.company_name === p.symbol) && live.description) {
      p.company_name = String(live.description).trim() || p.company_name;
    }

    const benchRet = p.benchmark_return_pct !== undefined
      ? p.benchmark_return_pct
      : Number(((p.current_return_pct || 0) - (p.nifty_alpha_pct || 0)).toFixed(2));

    const liveClose = live.close != null && !isNaN(Number(live.close)) && Number(live.close) > 0 ? Number(live.close) : null;
    if (liveClose != null) {
      p.current_price = Number(liveClose.toFixed(2));
    }

    const liveChange = live.change != null || live.day_change_pct != null || live.change_pct != null
      ? Number(live.change != null ? live.change : (live.day_change_pct != null ? live.day_change_pct : live.change_pct))
      : null;
    if (liveChange != null && !isNaN(liveChange)) {
      p.day_change_pct = Number(liveChange.toFixed(2));
      p.change_pct = Number(liveChange.toFixed(2));
    }

    const liveVol = live.volume != null && !isNaN(Number(live.volume)) && Number(live.volume) > 0 ? Number(live.volume) : null;
    if (liveVol != null) {
      p.volume = Math.round(liveVol);
    }

    const liveAvgVol = live.average_volume || live.avg_vol || live.average_volume_10d_calc || live.average_volume_30d_calc;
    if (liveAvgVol != null && !isNaN(Number(liveAvgVol)) && Number(liveAvgVol) > 0) {
      p.avg_volume_50d = Math.round(Number(liveAvgVol));
    }

    const liveRvol = live.relative_volume_10d_calc != null || live.rvol != null
      ? Number(live.relative_volume_10d_calc || live.rvol)
      : null;
    const rvolVal = (liveRvol != null && !isNaN(liveRvol) && liveRvol > 0)
      ? Number(liveRvol.toFixed(2))
      : (p.volume > 0 && (p.avg_volume_50d || 0) > 0 ? Number((p.volume / (p.avg_volume_50d || 1)).toFixed(2)) : (p.rvol_50 || 1.0));
    p.rvol_50 = rvolVal;
    p.rvol = rvolVal;
    p.vol_multiple = rvolVal;

    const liveHigh = live.high != null || live.high_price != null || live.d_high != null
      ? Number(live.high || live.high_price || live.d_high)
      : null;
    const liveLow = live.low != null || live.low_price != null || live.d_low != null
      ? Number(live.low || live.low_price || live.d_low)
      : null;

    if (liveHigh != null && !isNaN(liveHigh) && liveHigh > 0) {
      p.day_high = Number(liveHigh.toFixed(2));
      p.peak_price = Math.max(p.peak_price, p.entry_price, p.current_price, liveHigh);
      p.high_1m = Math.max(p.high_1m || 0, liveHigh);
    }
    if (liveLow != null && !isNaN(liveLow) && liveLow > 0) {
      p.day_low = Number(liveLow.toFixed(2));
    }

    if ((p.day_high || 0) > (p.day_low || 0)) {
      p.daily_range_pct = Number(Math.max(0, Math.min(100, ((p.current_price - (p.day_low || 0)) / ((p.day_high || 1) - (p.day_low || 0))) * 100)).toFixed(1));
      p.intraday_range_pct = (p.day_low || 0) > 0 ? Number(((((p.day_high || 0) - (p.day_low || 0)) / (p.day_low || 1)) * 100).toFixed(2)) : p.intraday_range_pct;
    }

    if (p.entry_price > 0) {
      p.peak_price = Math.max(p.peak_price, p.entry_price, p.current_price);
      p.current_return_pct = Number((((p.current_price - p.entry_price) / p.entry_price) * 100).toFixed(2));
      p.max_gain_pct = Math.max(0, Number((((p.peak_price - p.entry_price) / p.entry_price) * 100).toFixed(2)));
      p.drawdown_from_peak_pct = p.peak_price > 0 ? Number((((p.current_price - p.peak_price) / p.peak_price) * 100).toFixed(2)) : 0;
      p.nifty_alpha_pct = Number((p.current_return_pct - benchRet).toFixed(2));
      p.benchmark_return_pct = benchRet;
      p.is_win = p.max_gain_pct >= 10.0 || p.current_return_pct >= 10.0;
      p.status = p.current_return_pct >= -10 ? 'ACTIVE' : 'CLOSED';
    }

    if ((p.high_1m || 0) > 0) {
      p.dist_high_1m_pct = Number((((p.current_price - (p.high_1m || 1)) / (p.high_1m || 1)) * 100).toFixed(2));
      p.is_1m_high = p.dist_high_1m_pct >= -0.3;
      p.is_near_1m_high = p.dist_high_1m_pct >= -3.0;
    }

    if (live.EMA9 || live.SMA9 || live.SMA10) p.ema_9 = Number(Number(live.EMA9 || live.SMA9 || live.SMA10).toFixed(2));
    if (live.EMA21 || live.SMA21 || live.SMA20) p.ema_21 = Number(Number(live.EMA21 || live.SMA21 || live.SMA20).toFixed(2));
    if (live.SMA50) p.sma_50 = Number(Number(live.SMA50).toFixed(2));
    if (live.SMA200 || live.dma_200) p.dma_200 = Number(Number(live.SMA200 || live.dma_200).toFixed(2));

    const maData = computeMAStructure(p.current_price, p.ema_9 ?? null, p.ema_21 ?? null, p.sma_50 ?? null, p.dma_200 ?? null, p.current_return_pct);
    p.ma_structure = maData.ma_structure;
    p.ma_structure_desc = maData.ma_structure_desc;
    p.dist_ema9_pct = maData.dist_ema9_pct;
    p.dist_ema21_pct = maData.dist_ema21_pct;
    p.dist_sma50_pct = maData.dist_sma50_pct;
    p.dist_dma200_pct = maData.dist_dma200_pct;

    const lvFromMap = lowestVolMap.get(symKey) || lowestVolMap.get(symKey.replace(/_/g, '-'));
    if (live && live.lowest_vol_period && rvolVal <= 0.85) {
      p.lowest_vol_period = live.lowest_vol_period;
      p.lowest_vol_desc = live.lowest_vol_desc || p.lowest_vol_desc;
    } else if (lvFromMap && rvolVal <= 0.85 && !p.lowest_vol_period) {
      p.lowest_vol_period = lvFromMap.period;
      p.lowest_vol_desc = lvFromMap.desc;
    } else if (rvolVal > 0.85) {
      p.lowest_vol_period = null;
      p.lowest_vol_desc = null;
    }

    const dayChg = p.day_change_pct || 0;
    p.is_orange_bar = p.lowest_vol_period !== null || (rvolVal > 0 && rvolVal <= 0.60 && Math.abs(dayChg) < 3.0);
    p.is_green_bar = !p.is_orange_bar && rvolVal >= 2.0 && dayChg > 0;
    p.is_blue_bar = !p.is_orange_bar && !p.is_green_bar && rvolVal >= 1.5 && rvolVal < 2.0 && (dayChg >= 1.0 || (dayChg >= 0.5 && rvolVal >= 1.75));

    p.is_active_leader = isPickActiveLeader(p);
    p.winner_score = computeCompositeWinnerScore(p);
  }

  return picks;
}

const EP_NON_EQUITY_EXACT = new Set([
  'ITBEES', 'ITIETF', 'NIFTYBEES', 'BANKBEES', 'JUNIORBEES', 'GOLDBEES', 'SILVERBEES',
  'LIQUIDBEES', 'LIQUIDCASE', 'LIQUIDETF', 'LIQUIDIETF', 'CPSEETF', 'GOLDSHARE',
  'MON100', 'MAFANG', 'HNGSNGBEES', 'SETFNIF50', 'SETFNIFBK', 'SETFNN50', 'SETF10GILT',
  'PHARMABEES', 'AUTOBEES', 'CONSUMBEES', 'INFRABEES', 'PSUBNKBEES', 'PVTBANIETF',
  'BANKIETF', 'NIFTYIETF', 'MID150BEES', 'MOM100', 'ALPHAETF', 'LOWVOLIETF', 'NV20IETF',
  'FMCGIETF', 'SBIETFCON', 'EBBETF0433', 'SMALLIETF', 'EVIETF', 'SILVRETF', 'GOLDETF',
  'EMBASSY', 'MINDSPACE', 'BIRET', 'NEXUSSELECT', 'INDIGRID', 'PGINVIT', 'IRBINVIT'
]);

const EP_NON_EQUITY_REGEX = /(BEES|IETF|ETF\d*$|LIQUID|NIFTY|SENSEX|GILT|GOLDSHARE|SILVERIETF|SETFNIF|INVIT|REIT)$/i;

function isEpNonEquitySymbol(sym: string, companyName?: string, industry?: string): boolean {
  const clean = String(sym || '').replace('.NS', '').replace('NSE:', '').replace('BSE:', '').trim().toUpperCase();
  if (!clean) return true;
  if (EP_NON_EQUITY_EXACT.has(clean)) return true;
  if (EP_NON_EQUITY_REGEX.test(clean)) return true;
  const ind = String(industry || '').toLowerCase();
  if (ind.includes('mutual fund') || ind.includes('investment trust') || ind.includes('exchange traded')) return true;
  const name = String(companyName || '').toLowerCase();
  if (/\betf\b|\bindex fund\b|\bliquid fund\b|\bgold fund\b|\bsilver fund\b|\breit\b|\binvit\b/.test(name)) return true;
  return false;
}

function sanitizeEpPerformancePicks(picks: EpPerformancePick[]): EpPerformancePick[] {
  if (!Array.isArray(picks)) return [];
  return picks.filter(p => {
    if (!p || !p.symbol) return false;
    if (isEpNonEquitySymbol(p.symbol, p.company_name, p.industry)) return false;
    if (!Number.isFinite(Number(p.entry_price)) || Number(p.entry_price) <= 0) return false;
    if (!Number.isFinite(Number(p.current_price)) || Number(p.current_price) <= 0) return false;
    return true;
  });
}

export async function buildEpPerformancePicks(
  prisma: PrismaClient,
  yahooFinance?: any,
  liveMap?: Map<string, any>,
  forceRefresh = false,
  scopeInput?: string | EpHistoryScope
): Promise<EpPerformancePick[]> {
  const scope = normalizeScope(scopeInput);
  const now = Date.now();
  const diskFilename = `ep_performance_cache_v2_${scope}.json`;

  const triggerBuild = (): Promise<EpPerformancePick[]> => {
    if (inFlightByScope[scope]) return inFlightByScope[scope]!;
    const p = (async () => {
      try {
        const picks = await doBuildEpPerformancePicks(prisma, yahooFinance, liveMap, scope);
        if (picks && picks.length > 0) {
          cachedEpPicksByScope[scope] = { picks, ts: Date.now() };
          try {
            const dir = path.join(process.cwd(), 'data');
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            const diskPath = path.join(dir, diskFilename);
            const tmpPath = `${diskPath}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(picks), 'utf8');
            fs.renameSync(tmpPath, diskPath);
          } catch {
            // ignore disk write notice
          }
        }
        return picks;
      } catch (err: any) {
        console.warn(`Notice building EP performance picks (${scope}):`, err?.message || err);
        const fallback = cachedEpPicksByScope[scope]?.picks;
        if (fallback && fallback.length > 0) {
          return fallback;
        }
        return [];
      } finally {
        inFlightByScope[scope] = null;
      }
    })();
    inFlightByScope[scope] = p;
    return p;
  };

  const applyScopeAndLive = (rawPicks: EpPerformancePick[]): EpPerformancePick[] => {
    let base = sanitizeEpPerformancePicks(rawPicks);
    if (scope === '4m') {
      const activeMonthsSet = new Set(getActiveEpMonths(4));
      base = base.filter(p => p && p.ep_month && activeMonthsSet.has(p.ep_month));
    }
    if (liveMap && liveMap.size > 0) {
      return sanitizeEpPerformancePicks(enrichPicksWithLiveQuotes(base, liveMap));
    }
    return base;
  };

  // 1. Fast in-memory cache return (< 10ms) with non-blocking Stale-While-Revalidate
  const memEntry = cachedEpPicksByScope[scope];
  if (!forceRefresh && memEntry && memEntry.picks.length > 0) {
    const withinTtl = now - memEntry.ts < CACHE_TTL_MS;
    if (!withinTtl && !inFlightByScope[scope]) {
      // Check DB freshness in background without blocking user response
      isEpCacheFreshAgainstDb(prisma, memEntry.picks, scope)
        .then(fresh => {
          if (fresh) {
            if (cachedEpPicksByScope[scope]) cachedEpPicksByScope[scope]!.ts = Date.now();
          } else {
            console.log(`[EP Performance] Background SWR rebuild triggered for scope=${scope}`);
            triggerBuild().catch(() => {});
          }
        })
        .catch(() => {});
    }
    return applyScopeAndLive(memEntry.picks);
  }

  // 2. Fast disk cache load (< 40ms) with non-blocking Stale-While-Revalidate (never unlink & block)
  if (!forceRefresh && (!cachedEpPicksByScope[scope] || cachedEpPicksByScope[scope]!.picks.length === 0)) {
    try {
      const diskPath = path.join(process.cwd(), 'data', diskFilename);
      if (fs.existsSync(diskPath)) {
        const raw = fs.readFileSync(diskPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed[0].benchmark_return_pct !== undefined &&
          parsed[0].winner_score !== undefined &&
          parsed[0].drawdown_from_peak_pct !== undefined
        ) {
          let filteredDisk = sanitizeEpPerformancePicks(parsed);
          if (scope === '4m') {
            const activeMonthsSet = new Set(getActiveEpMonths(4));
            filteredDisk = filteredDisk.filter((p: any) => p && p.ep_month && activeMonthsSet.has(p.ep_month));
          }
          cachedEpPicksByScope[scope] = { picks: filteredDisk, ts: now };

          // Verify freshness asynchronously; if DB has newer EP dates, rebuild cleanly in background
          isEpCacheFreshAgainstDb(prisma, filteredDisk, scope)
            .then(diskFresh => {
              if (!diskFresh && !inFlightByScope[scope]) {
                console.log(`[EP Performance] Stale disk cache served via SWR for scope=${scope}; refreshing in background...`);
                triggerBuild().catch(() => {});
              }
            })
            .catch(() => {});

          return applyScopeAndLive(filteredDisk);
        }
      }
    } catch {
      // ignore disk load error
    }
  }

  // 3. Cold build (or explicit forceRefresh) — de-duplicated per scope
  const result = await triggerBuild();
  return applyScopeAndLive(result);
}

async function doBuildEpPerformancePicks(
  prisma: PrismaClient,
  yahooFinance?: any,
  liveMap?: Map<string, any>,
  scope: EpHistoryScope = '4m'
): Promise<EpPerformancePick[]> {
  const yf = getYfClient(yahooFinance);

  const activeMonthsList = getActiveEpMonths(4);
  const activeMonthsSet = new Set(activeMonthsList);
  const fourMonthCutoff = getActiveEpCutoffDate(4);
  const oneYearDate = new Date();
  oneYearDate.setDate(oneYearDate.getDate() - 365);
  const oneYearCutoff = oneYearDate.toISOString().split('T')[0];

  const featureWhere =
    scope === '4m'
      ? { featureDate: { gte: fourMonthCutoff } }
      : scope === '1y'
        ? { featureDate: { gte: oneYearCutoff } }
        : {};

  let epRecords: any[] = [];
  try {
    epRecords = await prisma.epFeature.findMany({
      where: featureWhere,
      orderBy: { featureDate: 'desc' },
      select: {
        id: true,
        symbol: true,
        exchange: true,
        featureDate: true,
        epType: true,
        confidence: true,
        epScore: true,
        neglectScore: true,
        catalystScore: true,
        repriceScore: true,
        priceChangePct: true,
        gapPct: true,
        relVolume: true,
        closeLoc: true,
        marketCapCr: true,
        avgTurnoverCr: true,
        setupState: true,
        tradabilityStatus: true,
        catalystStatus: true,
        priceAcceptanceStatus: true,
        participationStatus: true,
        contextStatus: true
      }
    });
  } catch (err: any) {
    console.warn("Notice querying epFeature for performance:", err?.message || err);
    return cachedEpPicksByScope[scope]?.picks || [];
  }

  // Load sector / name mapping cache (supports both flat string values and object values)
  let sectorCache: Record<string, any> = {};
  try {
    const p = path.join(process.cwd(), 'symbol_sector_cache.json');
    if (fs.existsSync(p)) {
      sectorCache = JSON.parse(fs.readFileSync(p, 'utf8'));
    }
  } catch {
    // ignore
  }

  // Load Bull Snort tracker cache for Nifty benchmark series & 1M High alignment
  const bullSnortMap: Record<string, any> = {};
  const benchmarkByDate: Array<{ date: string; close: number }> = [];
  let latestBenchmarkClose: number | null = null;
  try {
    const bspfPath = path.join(process.cwd(), 'data', 'bull_snort_tracker.json');
    if (fs.existsSync(bspfPath)) {
      const data = fs.readFileSync(bspfPath, 'utf8');
      const json = JSON.parse(data);
      const bsList = Array.isArray(json.picks) ? json.picks : Object.values(json.picks || {});
      for (const p of bsList as any[]) {
        if (p && p.symbol) {
          const symKey = String(p.symbol).toUpperCase();
          bullSnortMap[symKey] = p;
          bullSnortMap[symKey.replace(/-/g, '_')] = p;
          if (p.scan_date && p.benchmark_entry_close && Number(p.benchmark_entry_close) > 0) {
            benchmarkByDate.push({ date: String(p.scan_date).slice(0, 10), close: Number(p.benchmark_entry_close) });
          }
          if (p.benchmark_current_close && Number(p.benchmark_current_close) > 0) {
            latestBenchmarkClose = Number(p.benchmark_current_close);
          }
        }
      }
      if (json.snapshots && typeof json.snapshots === 'object') {
        for (const snap of Object.values(json.snapshots) as any[]) {
          if (snap && snap.scan_date && snap.benchmark_close && Number(snap.benchmark_close) > 0) {
            benchmarkByDate.push({ date: String(snap.scan_date).slice(0, 10), close: Number(snap.benchmark_close) });
          }
        }
      }
      benchmarkByDate.sort((a, b) => a.date.localeCompare(b.date));
      if (!latestBenchmarkClose && benchmarkByDate.length > 0) {
        latestBenchmarkClose = benchmarkByDate[benchmarkByDate.length - 1].close;
      }
    }
  } catch {
    // Bull snort cache is optional
  }

  const lowestVolMap = getLowestVolMap();

  // Pre-load official entry prices from EpWatchlist
  const epWatchlistMap = new Map<string, number>();
  try {
    const watchItems = await prisma.epWatchlist.findMany({
      where: { entryPrice: { gt: 0 } },
      select: { symbol: true, catalystDate: true, entryPrice: true }
    });
    for (const w of watchItems) {
      if (w.symbol && w.entryPrice) {
        const symKey = w.symbol.toUpperCase();
        if (w.catalystDate) {
          epWatchlistMap.set(`${symKey}_${w.catalystDate}`, Number(w.entryPrice));
        }
        if (!epWatchlistMap.has(symKey)) {
          epWatchlistMap.set(symKey, Number(w.entryPrice));
        }
      }
    }
  } catch (e) {
    console.warn("Could not pre-load EpWatchlist entries:", e);
  }

  const oneYearAgo = new Date();
  oneYearAgo.setDate(oneYearAgo.getDate() - 375);
  const oneYearCutoffDate = oneYearAgo.toISOString().split('T')[0];

  const uniqueSymbols = Array.from(new Set(epRecords.map(r => r.symbol)));

  // Skip blocking Yahoo Finance batch HTTP calls during rebuild: liveMap (~2,800 NSE stocks),
  // bullSnortMap, and DailyBar closes already cover active equities without 15-30s upstream stalls.
  const yfQuotes: Record<string, any> = {};

  // Group records by symbol and process in parallel-fetched bounded chunks so history builds fast
  const recordsBySymbol = new Map<string, any[]>();
  for (const ep of epRecords) {
    const arr = recordsBySymbol.get(ep.symbol) || [];
    arr.push(ep);
    recordsBySymbol.set(ep.symbol, arr);
  }

  const picks: EpPerformancePick[] = [];
  const today = new Date();
  const SYMBOL_CHUNK_SIZE = 250;
  const DB_CONCURRENCY = 4;

  const chunks: Array<{ symChunk: string[]; chunkMinDate: string }> = [];
  for (let cStart = 0; cStart < uniqueSymbols.length; cStart += SYMBOL_CHUNK_SIZE) {
    const symChunk = uniqueSymbols.slice(cStart, cStart + SYMBOL_CHUNK_SIZE);
    let chunkMinDate = oneYearCutoffDate;
    if (scope !== '4m') {
      for (const sym of symChunk) {
        for (const r of recordsBySymbol.get(sym) || []) {
          if (r.featureDate && r.featureDate < chunkMinDate) {
            chunkMinDate = r.featureDate;
          }
        }
      }
    }
    chunks.push({ symChunk, chunkMinDate });
  }

  for (let bStart = 0; bStart < chunks.length; bStart += DB_CONCURRENCY) {
    const batch = chunks.slice(bStart, bStart + DB_CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async ({ symChunk, chunkMinDate }) => {
        const barsBySymbol: Record<string, any[]> = {};
        try {
          const dbBars = await prisma.dailyBar.findMany({
            where: {
              symbol: { in: symChunk },
              tradeDate: { gte: chunkMinDate }
            },
            orderBy: { tradeDate: 'asc' },
            select: {
              symbol: true,
              tradeDate: true,
              open: true,
              high: true,
              low: true,
              close: true,
              volume: true
            }
          });
          for (const b of dbBars) {
            if (!barsBySymbol[b.symbol]) barsBySymbol[b.symbol] = [];
            barsBySymbol[b.symbol].push(b);
          }
        } catch (e) {
          console.warn("Could not pre-load daily bars chunk for EP performance:", e);
        }
        return { symChunk, barsBySymbol };
      })
    );

    for (const { symChunk, barsBySymbol } of batchResults) {
    for (const sym of symChunk) {
      const symRecords = recordsBySymbol.get(sym) || [];
      for (const ep of symRecords) {
        const triggerDateStr = ep.featureDate;
    const triggerDate = new Date(triggerDateStr);
    const diffDays = Math.max(1, Math.round((today.getTime() - triggerDate.getTime()) / (1000 * 60 * 60 * 24)));

    const symBars = barsBySymbol[ep.symbol] || [];
    const symKey = ep.symbol.toUpperCase();
    const live = liveMap ? (liveMap.get(symKey) || liveMap.get(symKey.replace(/_/g, '-')) || liveMap.get(symKey.replace(/-/g, '_'))) : null;
    const q = yfQuotes[ep.symbol] || yfQuotes[ep.symbol.replace(/_/g, '-')] || yfQuotes[symKey];
    const bsPick = bullSnortMap[symKey] || bullSnortMap[symKey.replace(/_/g, '-')];

    let entryPrice = 0;
    let currentPrice = 100;
    let peakPrice = 100;
    let volume = 0;
    let avgVol50d = 0;
    let high1m = 100;
    let lowestVolPeriod: 'M' | 'Q' | 'Y' | null = null;
    let isBlueBar = false;
    let isGreenBar = false;
    let isOrangeBar = false;
    let triggerIdx = -1;
    let subsequentBars: any[] = [];

    // 1. Current market price (Live TradingView Scanner Map -> Yahoo Finance live quote -> Bull Snort cache -> DB latest bar)
    const liveClose = live && live.close != null && !isNaN(Number(live.close)) && Number(live.close) > 0 ? Number(live.close) : null;
    if (liveClose != null) {
      currentPrice = Number(liveClose.toFixed(2));
    } else if (q && q.regularMarketPrice != null && Number(q.regularMarketPrice) > 0) {
      currentPrice = Number(q.regularMarketPrice);
    } else if (bsPick && bsPick.current_price != null && Number(bsPick.current_price) > 0) {
      currentPrice = Number(bsPick.current_price);
    } else if (symBars.length > 0 && symBars[symBars.length - 1].close) {
      currentPrice = Number(symBars[symBars.length - 1].close);
    } else {
      currentPrice = 0;
    }

    // 2. Entry Price resolution:
    // Priority A: EpWatchlist recorded entry price ONLY for the exact (symbol, catalystDate) match
    const wlEntry = epWatchlistMap.get(`${symKey}_${triggerDateStr}`);
    if (wlEntry && wlEntry > 0) {
      entryPrice = Number(wlEntry.toFixed(2));
    }

    // Priority B: Bar History
    if (entryPrice <= 0) {
      if (symBars.length > 0) {
        // Find bar closest to feature date
        triggerIdx = symBars.findIndex(b => b.tradeDate >= triggerDateStr);
        const entryBar = triggerIdx >= 0 ? symBars[triggerIdx] : null;
        const latestBar = symBars[symBars.length - 1];

        if (entryBar && entryBar.close && Number(entryBar.close) > 0) {
          entryPrice = Number(entryBar.close);
        } else if (latestBar && latestBar.close && Number(latestBar.close) > 0) {
          // If trigger date is more recent than latest DB bar, derive from currentPrice or latestBar
          const basePrice = (currentPrice > 0 && currentPrice !== 100) ? currentPrice : Number(latestBar.close);
          const priceChg = ep.priceChangePct || 0;
          const prevClose = priceChg !== 0 ? basePrice / (1 + priceChg / 100) : basePrice;
          const gap = ep.gapPct || 0;
          entryPrice = Number((prevClose * (1 + gap / 100)).toFixed(2));
          if (entryPrice <= 0) entryPrice = Number(latestBar.close);
        }
      }
    }

    // Priority C: Calculate from currentPrice if still unresolved
    if (entryPrice <= 0) {
      if (currentPrice > 0 && currentPrice !== 100) {
        const priceChg = ep.priceChangePct || 0;
        const prevClose = priceChg !== 0 ? currentPrice / (1 + priceChg / 100) : currentPrice;
        const gap = ep.gapPct || 0;
        entryPrice = Number((prevClose * (1 + gap / 100)).toFixed(2));
      }
      if (entryPrice <= 0) entryPrice = currentPrice;
    }

    // Always locate triggerIdx in symBars regardless of how entryPrice was resolved
    if (triggerIdx < 0 && symBars.length > 0) {
      triggerIdx = symBars.findIndex(b => b.tradeDate >= triggerDateStr);
    }

    // Strictly post-trigger bars for Peak Price and Forward Returns (never leak pre-EP 1M high into Peak Price)
    subsequentBars = triggerIdx >= 0 ? symBars.slice(triggerIdx) : [];
    peakPrice = subsequentBars.reduce((max, b) => Math.max(max, Number(b.high || b.close || 0)), entryPrice);
    if (currentPrice > peakPrice) {
      peakPrice = currentPrice;
    }

    // 1M High (last 21 trading bars - identical to Bull Snort 21-day rolling window)
    const recentBars21 = symBars.slice(-21);
    let maxH = 0;
    for (const b of recentBars21) {
      const h = Number(b.high || b.close || 0);
      if (h > maxH) maxH = h;
    }
    high1m = maxH > 0 ? maxH : currentPrice;

    // 50DMA Volume
    const volBars50 = symBars.slice(-50);
    if (volBars50.length > 0) {
      const totalV = volBars50.reduce((sum, b) => sum + Number(b.volume || 0), 0);
      avgVol50d = Math.round(totalV / volBars50.length);
    }

    // 3. Fallback / Alignment from Bull Snort & Intraday High
    if (bsPick && bsPick.high_1m != null && Number(bsPick.high_1m) > 0) {
      high1m = Math.max(high1m, Number(bsPick.high_1m));
    }
    const liveHigh = live && (live.high != null || live.high_price != null || live.d_high != null)
      ? Number(live.high || live.high_price || live.d_high)
      : null;
    if (liveHigh != null && !isNaN(liveHigh) && liveHigh > 0) {
      high1m = Math.max(high1m, liveHigh);
      peakPrice = Math.max(peakPrice, liveHigh);
    }
    if (q && q.regularMarketDayHigh != null && Number(q.regularMarketDayHigh) > 0) {
      high1m = Math.max(high1m, Number(q.regularMarketDayHigh));
      peakPrice = Math.max(peakPrice, Number(q.regularMarketDayHigh));
    }
    if (currentPrice > high1m) {
      high1m = currentPrice;
    }
    peakPrice = Math.max(peakPrice, entryPrice, currentPrice);

    // 4. Daily Volume resolution (Live TradingView scanner -> Live Yahoo Finance quote -> Bull Snort cache -> DB latest bar -> Implied turnover)
    const liveVol = live && live.volume != null && !isNaN(Number(live.volume)) && Number(live.volume) > 0 ? Number(live.volume) : null;
    if (liveVol != null) {
      volume = Math.round(liveVol);
    } else if (q && q.regularMarketVolume != null && Number(q.regularMarketVolume) > 0) {
      volume = Math.round(Number(q.regularMarketVolume));
    } else if (bsPick && bsPick.volume != null && Number(bsPick.volume) > 0) {
      volume = Math.round(Number(bsPick.volume));
    } else if (symBars.length > 0 && symBars[symBars.length - 1].volume) {
      volume = Number(symBars[symBars.length - 1].volume);
    } else if (ep.avgTurnoverCr && currentPrice > 0) {
      volume = Math.round((ep.avgTurnoverCr * 10000000) / currentPrice);
    } else {
      volume = 0;
    }

    // 5. 50DMA Average Volume resolution (Live TradingView average volume -> YF 3-Month Average -> Bull Snort cache -> 50-bar SMA -> Implied turnover)
    const liveAvgVol = live && (live.average_volume || live.avg_vol || live.average_volume_10d_calc || live.average_volume_30d_calc)
      ? Number(live.average_volume || live.avg_vol || live.average_volume_10d_calc || live.average_volume_30d_calc)
      : null;
    if (liveAvgVol != null && !isNaN(liveAvgVol) && liveAvgVol > 0) {
      avgVol50d = Math.round(liveAvgVol);
    } else if (q && q.averageDailyVolume3Month != null && Number(q.averageDailyVolume3Month) > 0) {
      avgVol50d = Math.round(Number(q.averageDailyVolume3Month));
    } else if (bsPick && bsPick.avg_volume != null && Number(bsPick.avg_volume) > 0) {
      avgVol50d = Math.round(Number(bsPick.avg_volume));
    } else if (avgVol50d <= 0 && ep.avgTurnoverCr && currentPrice > 0) {
      avgVol50d = Math.round((ep.avgTurnoverCr * 10000000) / currentPrice);
    } else if (avgVol50d <= 0 && volume > 0) {
      avgVol50d = volume;
    } else if (avgVol50d <= 0) {
      avgVol50d = 0;
    }

    // 6. RVOL & Volume Multiplier
    const liveRvol = live && (live.relative_volume_10d_calc != null || live.rvol != null)
      ? Number(live.relative_volume_10d_calc || live.rvol)
      : null;
    const rvolVal = liveRvol != null && !isNaN(liveRvol) && liveRvol > 0
      ? Number(liveRvol.toFixed(2))
      : Number((volume / (avgVol50d || 1)).toFixed(2));
    const volMultiple = rvolVal;

    // 7. Day Price Change Percentage (Live TradingView change -> Live Yahoo Finance quote -> Bull Snort cache -> DB change)
    const liveChange = live && (live.change != null || live.day_change_pct != null || live.change_pct != null)
      ? Number(live.change != null ? live.change : (live.day_change_pct != null ? live.day_change_pct : live.change_pct))
      : null;
    const dayChange = (liveChange != null && !isNaN(liveChange))
      ? Number(liveChange.toFixed(2))
      : ((q && q.regularMarketChangePercent != null)
        ? Number(Number(q.regularMarketChangePercent).toFixed(2))
        : (q && q.regularMarketPrice && q.regularMarketPreviousClose
            ? Number((((q.regularMarketPrice - q.regularMarketPreviousClose) / q.regularMarketPreviousClose) * 100).toFixed(2))
            : (bsPick && bsPick.day_change_pct != null
                ? Number(Number(bsPick.day_change_pct).toFixed(2))
                : (symBars.length >= 2
                    ? Number((((symBars[symBars.length - 1].close - symBars[symBars.length - 2].close) / symBars[symBars.length - 2].close) * 100).toFixed(2))
                    : 0))));

    // 8. Lowest Volume of Month (21 bars), Quarter (65 bars) and Year (252 bars) - matching Bull Snort
    if (symBars.length >= 18 && volume > 0) {
      const latestBarDate = symBars[symBars.length - 1]?.tradeDate || '';
      const todayIso = today.toISOString().split('T')[0];
      const prevBars = latestBarDate >= todayIso ? symBars.slice(0, symBars.length - 1) : symBars;
      const mBars = prevBars.slice(-21).map(b => Number(b.volume || 0)).filter(v => v > 0);
      const qBars = prevBars.slice(-65).map(b => Number(b.volume || 0)).filter(v => v > 0);
      const yBars = prevBars.slice(-252).map(b => Number(b.volume || 0)).filter(v => v > 0);
      const minM = mBars.length > 0 ? Math.min(...mBars) : volume;
      const minQ = qBars.length > 0 ? Math.min(...qBars) : volume;
      const minY = yBars.length > 0 ? Math.min(...yBars) : volume;

      if (yBars.length >= 180 && volume <= minY * 1.02) {
        lowestVolPeriod = 'Y';
      } else if (qBars.length >= 45 && volume <= minQ * 1.02) {
        lowestVolPeriod = 'Q';
      } else if (mBars.length >= 15 && volume <= minM * 1.02) {
        lowestVolPeriod = 'M';
      }
    }
    if (!lowestVolPeriod && rvolVal <= 0.85) {
      const lvFromMap = lowestVolMap.get(symKey) || lowestVolMap.get(symKey.replace(/_/g, '-'));
      if (live && live.lowest_vol_period) {
        lowestVolPeriod = live.lowest_vol_period;
      } else if (lvFromMap) {
        lowestVolPeriod = lvFromMap.period;
      } else if (bsPick && bsPick.lowest_vol_period) {
        lowestVolPeriod = bsPick.lowest_vol_period;
      }
    }
    const lowestVolDesc = lowestVolPeriod === 'Y'
      ? 'Volume is the lowest on the year'
      : (lowestVolPeriod === 'Q' 
          ? 'Volume is the lowest on the quarter' 
          : (lowestVolPeriod === 'M' ? 'Volume is the lowest on the month' : null));

    // 9. Mutually-exclusive Volume Alert flags (Dry Volume, Volume Surge, Pocket Pivot)
    isOrangeBar = lowestVolPeriod !== null || (rvolVal > 0 && rvolVal <= 0.60 && Math.abs(dayChange) < 3.0);
    isGreenBar = !isOrangeBar && rvolVal >= 2.0 && dayChange > 0;
    isBlueBar = !isOrangeBar && !isGreenBar && rvolVal >= 1.5 && rvolVal < 2.0 && (dayChange >= 1.0 || (dayChange >= 0.5 && rvolVal >= 1.75));

    const maxGainPct = entryPrice > 0 ? Math.max(0, Number((((peakPrice - entryPrice) / entryPrice) * 100).toFixed(2))) : 0;
    const currentReturnPct = entryPrice > 0 ? Number((((currentPrice - entryPrice) / entryPrice) * 100).toFixed(2)) : 0;

    // 1W & 1M Milestone Returns post-EP (only borrow from Bull Snort if scan_date matches triggerDateStr)
    let ret1w: number | null = null;
    let ret1m: number | null = null;

    const bsSameDate = !!(bsPick && bsPick.scan_date && String(bsPick.scan_date).slice(0, 10) === triggerDateStr);
    if (bsSameDate && diffDays >= 5 && bsPick.ret_1w != null) {
      ret1w = Number(Number(bsPick.ret_1w).toFixed(2));
    }
    if (bsSameDate && diffDays >= 20 && bsPick.ret_1m != null) {
      ret1m = Number(Number(bsPick.ret_1m).toFixed(2));
    }

    if (entryPrice > 0 && triggerDateStr) {
      const triggerDateObj = new Date(triggerDateStr);
      if (subsequentBars.length > 0) {
        for (let i = 0; i < subsequentBars.length; i++) {
          const bar = subsequentBars[i];
          const bDate = new Date(bar.tradeDate);
          const daysSince = Math.floor((bDate.getTime() - triggerDateObj.getTime()) / (1000 * 3600 * 24));
          const barClose = Number(bar.close || 0);

          if (barClose > 0) {
            const barRet = Number((((barClose - entryPrice) / entryPrice) * 100).toFixed(2));
            if (ret1w === null && ((daysSince >= 5 && daysSince <= 9) || (i === 5 && daysSince >= 4))) {
              ret1w = barRet;
            }
            if (ret1m === null && ((daysSince >= 25 && daysSince <= 35) || (i === 21 && daysSince >= 20))) {
              ret1m = barRet;
            }
          }
        }

        // Fallbacks for trading gaps:
        if (ret1w === null && diffDays >= 7) {
          let closestBar: any = null;
          let minDiff = 9999;
          for (const bar of subsequentBars) {
            const bDate = new Date(bar.tradeDate);
            const daysSince = Math.floor((bDate.getTime() - triggerDateObj.getTime()) / (1000 * 3600 * 24));
            if (daysSince >= 5) {
              const diff = Math.abs(daysSince - 7);
              if (diff < minDiff) {
                minDiff = diff;
                closestBar = bar;
              }
            }
          }
          if (closestBar && closestBar.close) {
            ret1w = Number((((Number(closestBar.close) - entryPrice) / entryPrice) * 100).toFixed(2));
          }
        }

        if (ret1m === null && diffDays >= 28) {
          let closestBar: any = null;
          let minDiff = 9999;
          for (const bar of subsequentBars) {
            const bDate = new Date(bar.tradeDate);
            const daysSince = Math.floor((bDate.getTime() - triggerDateObj.getTime()) / (1000 * 3600 * 24));
            if (daysSince >= 20) {
              const diff = Math.abs(daysSince - 30);
              if (diff < minDiff) {
                minDiff = diff;
                closestBar = bar;
              }
            }
          }
          if (closestBar && closestBar.close) {
            ret1m = Number((((Number(closestBar.close) - entryPrice) / entryPrice) * 100).toFixed(2));
          }
        }
      }

      // If no subsequent bars in DB, but pick has matured around 1W or 1M:
      if (ret1w === null && diffDays >= 7 && diffDays <= 14) {
        ret1w = currentReturnPct;
      }
      if (ret1m === null && diffDays >= 28 && diffDays <= 45) {
        ret1m = currentReturnPct;
      }
    }

    // Benchmark Alpha: compute excess return over Nifty benchmark from triggerDateStr to today
    let benchmarkReturnPct = 0;
    if (bsPick && bsPick.benchmark_return_pct !== undefined && bsPick.benchmark_return_pct !== null && bsPick.scan_date === triggerDateStr) {
      benchmarkReturnPct = Number(bsPick.benchmark_return_pct);
    } else if (latestBenchmarkClose && latestBenchmarkClose > 0 && benchmarkByDate.length > 0) {
      let entryBench: number | null = null;
      for (const b of benchmarkByDate) {
        if (b.date <= triggerDateStr) {
          entryBench = b.close;
        } else if (entryBench === null) {
          entryBench = b.close;
          break;
        }
      }
      if (entryBench && entryBench > 0) {
        benchmarkReturnPct = Number((((latestBenchmarkClose - entryBench) / entryBench) * 100).toFixed(2));
      }
    }
    const niftyAlphaPct = Number((currentReturnPct - benchmarkReturnPct).toFixed(2));

    // 10. 1M High Calculation - matching Bull Snort exactly
    const distHigh1mPct = high1m > 0 ? Number((((currentPrice - high1m) / high1m) * 100).toFixed(2)) : 0;
    const is1mHigh = distHigh1mPct >= -0.3;
    const isNear1mHigh = distHigh1mPct >= -3.0;

    // Real Moving Average calculations from daily bars, TradingView live map & official Yahoo Finance indicators
    const closes = symBars.map(b => Number(b.close)).filter(c => !isNaN(c) && c > 0);
    if (currentPrice > 0 && (symBars.length === 0 || symBars[symBars.length - 1].tradeDate < triggerDateStr)) {
      closes.push(currentPrice);
    }

    // 9 EMA (Short-term Momentum / Power Trend)
    let ema9 = (live && (live.EMA9 || live.SMA9 || live.SMA10))
      ? Number(Number(live.EMA9 || live.SMA9 || live.SMA10).toFixed(2))
      : calculateSeriesEMA(closes, 9);
    if (ema9 == null) {
      if (q && q.fiftyDayAverage && currentPrice > 0) {
        ema9 = Number((currentPrice * 0.70 + Number(q.fiftyDayAverage) * 0.30).toFixed(2));
      } else {
        ema9 = Number(currentPrice.toFixed(2));
      }
    }

    // 21 EMA (Intermediate Trend / Pullback Flag Support)
    let ema21 = (live && (live.EMA21 || live.SMA21 || live.SMA20))
      ? Number(Number(live.EMA21 || live.SMA21 || live.SMA20).toFixed(2))
      : calculateSeriesEMA(closes, 21);
    if (ema21 == null) {
      if (q && q.fiftyDayAverage && currentPrice > 0) {
        ema21 = Number((currentPrice * 0.45 + Number(q.fiftyDayAverage) * 0.55).toFixed(2));
      } else {
        ema21 = Number((ema9 * 0.99).toFixed(2));
      }
    }

    // 50 SMA (Institutional Base / Support)
    let sma50: number;
    if (live && live.SMA50 != null && !isNaN(Number(live.SMA50)) && Number(live.SMA50) > 0) {
      sma50 = Number(Number(live.SMA50).toFixed(2));
    } else if (q && q.fiftyDayAverage != null && Number(q.fiftyDayAverage) > 0) {
      sma50 = Number(Number(q.fiftyDayAverage).toFixed(2));
    } else {
      const sma = calculateSeriesSMA(closes, 50);
      sma50 = sma != null ? sma : (calculateSeriesEMA(closes, 50) || Number((currentPrice * 0.95).toFixed(2)));
    }

    // 200 DMA (Long-term Trend / Regime Line)
    let dma200: number;
    if (live && (live.SMA200 != null || live.dma_200 != null) && !isNaN(Number(live.SMA200 || live.dma_200)) && Number(live.SMA200 || live.dma_200) > 0) {
      dma200 = Number(Number(live.SMA200 || live.dma_200).toFixed(2));
    } else if (q && q.twoHundredDayAverage != null && Number(q.twoHundredDayAverage) > 0) {
      dma200 = Number(Number(q.twoHundredDayAverage).toFixed(2));
    } else {
      const sma = calculateSeriesSMA(closes, 200);
      dma200 = sma != null ? sma : (calculateSeriesEMA(closes, 200) || Number((currentPrice * 0.88).toFixed(2)));
    }

    // Compute MA Structure identical to Bull Snort
    const maData = computeMAStructure(
      currentPrice,
      ema9,
      ema21,
      sma50,
      dma200,
      currentReturnPct
    );

    // Daily Range & Intraday High/Low calculation
    let dayHigh = currentPrice;
    let dayLow = currentPrice;
    let dailyRangePct = 75.0;

    const liveLow = live && (live.low != null || live.low_price != null || live.d_low != null)
      ? Number(live.low || live.low_price || live.d_low)
      : null;

    if (liveHigh != null && liveLow != null && liveHigh > liveLow) {
      dayHigh = Number(liveHigh.toFixed(2));
      dayLow = Number(liveLow.toFixed(2));
      dailyRangePct = Number(Math.max(0, Math.min(100, ((currentPrice - dayLow) / (dayHigh - dayLow)) * 100)).toFixed(1));
    } else if (q && q.regularMarketDayHigh != null && q.regularMarketDayLow != null && Number(q.regularMarketDayHigh) > Number(q.regularMarketDayLow)) {
      dayHigh = Number(Number(q.regularMarketDayHigh).toFixed(2));
      dayLow = Number(Number(q.regularMarketDayLow).toFixed(2));
      dailyRangePct = Number(Math.max(0, Math.min(100, ((currentPrice - dayLow) / (dayHigh - dayLow)) * 100)).toFixed(1));
    } else if (bsPick && bsPick.day_high != null && bsPick.day_low != null && Number(bsPick.day_high) > Number(bsPick.day_low)) {
      dayHigh = Number(Number(bsPick.day_high).toFixed(2));
      dayLow = Number(Number(bsPick.day_low).toFixed(2));
      dailyRangePct = Number(Math.max(0, Math.min(100, ((currentPrice - dayLow) / (dayHigh - dayLow)) * 100)).toFixed(1));
    } else if (symBars.length > 0 && symBars[symBars.length - 1].high && symBars[symBars.length - 1].low && Number(symBars[symBars.length - 1].high) > Number(symBars[symBars.length - 1].low)) {
      const lb = symBars[symBars.length - 1];
      dayHigh = Number(Number(lb.high).toFixed(2));
      dayLow = Number(Number(lb.low).toFixed(2));
      dailyRangePct = Number(Math.max(0, Math.min(100, ((currentPrice - dayLow) / (dayHigh - dayLow)) * 100)).toFixed(1));
    } else if (ep.closeLoc != null && !isNaN(Number(ep.closeLoc))) {
      dailyRangePct = Number(Math.max(0, Math.min(100, Number(ep.closeLoc) * 100)).toFixed(1));
      const spreadRatio = 0.03;
      dayHigh = Number((currentPrice * (1 + (1 - Number(ep.closeLoc)) * spreadRatio)).toFixed(2));
      dayLow = Number((currentPrice * (1 - Number(ep.closeLoc) * spreadRatio)).toFixed(2));
    } else {
      dailyRangePct = 50.0;
      dayHigh = Number(currentPrice.toFixed(2));
      dayLow = Number(currentPrice.toFixed(2));
    }

    const intradayRangePct = dayLow > 0 ? Number((((dayHigh - dayLow) / dayLow) * 100).toFixed(2)) : 0;

    // 10b. Trailing 5-session consolidation range % (and 5 sessions prior to latest bar for pre-breakout tightness)
    let range5dPct: number | null = null;
    let preBreakoutRange5dPct: number | null = null;
    if (symBars.length >= 3 && currentPrice > 0) {
      const todayIso5 = today.toISOString().split('T')[0];
      const latestBarDate5 = symBars[symBars.length - 1]?.tradeDate || '';
      const hasTodayBar5 = latestBarDate5 >= todayIso5;
      const recentBars5 = hasTodayBar5 ? symBars.slice(-5) : symBars.slice(-4);
      const highs5 = recentBars5.map(b => Number(b.high || b.close || 0)).filter(v => v > 0);
      const lows5 = recentBars5.map(b => Number(b.low || b.close || 0)).filter(v => v > 0);
      if (!hasTodayBar5) {
        if (dayHigh > 0) highs5.push(dayHigh);
        if (dayLow > 0) lows5.push(dayLow);
      }
      if (highs5.length >= 3 && lows5.length >= 3) {
        const h5 = Math.max(...highs5);
        const l5 = Math.min(...lows5);
        if (l5 > 0 && h5 >= l5) {
          range5dPct = Number((((h5 - l5) / currentPrice) * 100).toFixed(2));
        }
      }
      const preBars5 = hasTodayBar5 ? symBars.slice(0, -1).slice(-5) : symBars.slice(-5);
      if (preBars5.length >= 3) {
        const preHighs = preBars5.map(b => Number(b.high || b.close || 0)).filter(v => v > 0);
        const preLows = preBars5.map(b => Number(b.low || b.close || 0)).filter(v => v > 0);
        const preClose = Number(preBars5[preBars5.length - 1]?.close || currentPrice);
        if (preHighs.length >= 3 && preLows.length >= 3 && preClose > 0) {
          const ph = Math.max(...preHighs);
          const pl = Math.min(...preLows);
          if (pl > 0 && ph >= pl) {
            preBreakoutRange5dPct = Number((((ph - pl) / preClose) * 100).toFixed(2));
          }
        }
      }
    }

    const rawSec = sectorCache[ep.symbol] ?? sectorCache[symKey] ?? sectorCache[symKey.replace(/_/g, '-')] ?? null;
    const cachedSecName = typeof rawSec === 'string' ? rawSec : (rawSec?.sector || '');
    const liveSecName = live?.sector ? String(live.sector).trim() : '';
    const resolvedSector = liveSecName || cachedSecName || 'Diversified';
    const resolvedCompany =
      (typeof rawSec === 'object' && rawSec?.companyName)
      || (live?.description ? String(live.description).trim() : '')
      || (bsPick?.company_name && bsPick.company_name !== ep.symbol ? String(bsPick.company_name) : '')
      || ep.symbol;
    const resolvedIndustry = (typeof rawSec === 'object' && rawSec?.industry) || resolvedSector || 'General';

    const epMonthKey = getMonthKey(triggerDateStr);
    if (scope === '4m' && !activeMonthsSet.has(epMonthKey)) {
      continue;
    }

    const drawdownFromPeakPct = peakPrice > 0 ? Number((((currentPrice - peakPrice) / peakPrice) * 100).toFixed(2)) : 0;
    const normalizedEpScore = normalizeEpScore(ep.epScore ?? 75);
    const normalizedCloseLoc = normalizeCloseLocPct(ep.closeLoc);
    const mcapCr = ep.marketCapCr != null && !isNaN(Number(ep.marketCapCr)) ? Number(Number(ep.marketCapCr).toFixed(1)) : null;
    const avgToCr = ep.avgTurnoverCr != null && !isNaN(Number(ep.avgTurnoverCr)) ? Number(Number(ep.avgTurnoverCr).toFixed(2)) : null;
    const mcapTier = classifyMcapTier(mcapCr);
    const trigGapPct = ep.gapPct != null && !isNaN(Number(ep.gapPct)) ? Number(Number(ep.gapPct).toFixed(2)) : null;
    const trigChangePct = ep.priceChangePct != null && !isNaN(Number(ep.priceChangePct)) ? Number(Number(ep.priceChangePct).toFixed(2)) : null;
    const trigRvol = ep.relVolume != null && !isNaN(Number(ep.relVolume)) ? Number(Number(ep.relVolume).toFixed(2)) : null;
    const neglectScore = ep.neglectScore != null && !isNaN(Number(ep.neglectScore)) ? Number(Number(ep.neglectScore).toFixed(1)) : null;
    const catalystScore = ep.catalystScore != null && !isNaN(Number(ep.catalystScore)) ? Number(Number(ep.catalystScore).toFixed(1)) : null;
    const repriceScore = ep.repriceScore != null && !isNaN(Number(ep.repriceScore)) ? Number(Number(ep.repriceScore).toFixed(1)) : null;

    const winnerScore = computeCompositeWinnerScore({
      ep_score: normalizedEpScore,
      catalyst_score: catalystScore,
      close_loc_pct: normalizedCloseLoc,
      trigger_rvol: trigRvol,
      max_gain_pct: maxGainPct,
      current_return_pct: currentReturnPct,
      nifty_alpha_pct: niftyAlphaPct,
      ma_structure: maData.ma_structure,
      current_price: currentPrice,
      dma_200: maData.dma_200,
      drawdown_from_peak_pct: drawdownFromPeakPct,
      is_1m_high: is1mHigh,
      is_near_1m_high: isNear1mHigh,
      dist_high_1m_pct: distHigh1mPct,
      is_orange_bar: isOrangeBar,
      lowest_vol_period: lowestVolPeriod,
      is_blue_bar: isBlueBar,
      is_green_bar: isGreenBar,
      avg_turnover_cr: avgToCr
    });

    const activeLeader = isPickActiveLeader({
      max_gain_pct: maxGainPct,
      drawdown_from_peak_pct: drawdownFromPeakPct,
      current_price: currentPrice,
      ema_21: maData.ema_21,
      sma_50: maData.sma_50,
      ma_structure: maData.ma_structure
    });

    const above200ForBo = !maData.dma_200 || currentPrice >= maData.dma_200;
    const above21ForBo = maData.ema_21
      ? currentPrice >= maData.ema_21
      : (maData.ma_structure === 'ABOVE_9EMA' || maData.ma_structure === 'BETWEEN_9_21');
    const isPostEpBreakout = (
      diffDays >= 4 &&
      diffDays <= 60 &&
      above200ForBo &&
      above21ForBo &&
      currentReturnPct >= 0 &&
      (drawdownFromPeakPct >= -6.0 || distHigh1mPct >= -3.0) &&
      dayChange >= 2.0 &&
      (isBlueBar || isGreenBar || rvolVal >= 1.2) &&
      (dailyRangePct == null || dailyRangePct >= 50)
    );

    if (isEpNonEquitySymbol(ep.symbol, resolvedCompany, resolvedIndustry) || entryPrice <= 0 || currentPrice <= 0) {
      continue;
    }

    const cachedFund = getCachedFundamentalSummary(ep.symbol);

    picks.push({
      id: ep.id,
      symbol: ep.symbol,
      is_sme: isEpSme(ep.symbol),
      company_name: resolvedCompany,
      exchange: ep.exchange || 'NSE',
      sector: resolvedSector,
      industry: resolvedIndustry,
      ep_date: triggerDateStr,
      ep_month: epMonthKey,
      ep_type: ep.epType || 'Growth EP',
      confidence: (ep.confidence || 'MEDIUM').toUpperCase(),
      ep_score: normalizedEpScore,
      neglect_score: neglectScore,
      catalyst_score: catalystScore,
      reprice_score: repriceScore,
      trigger_gap_pct: trigGapPct,
      trigger_change_pct: trigChangePct,
      trigger_rvol: trigRvol,
      close_loc_pct: normalizedCloseLoc,
      market_cap_cr: mcapCr,
      avg_turnover_cr: avgToCr,
      mcap_tier: mcapTier,
      setup_state: ep.setupState || null,
      tradability_status: ep.tradabilityStatus || null,
      catalyst_status: ep.catalystStatus || null,
      price_acceptance_status: ep.priceAcceptanceStatus || null,
      participation_status: ep.participationStatus || null,
      context_status: ep.contextStatus || null,
      entry_price: Number(entryPrice.toFixed(2)),
      current_price: Number(currentPrice.toFixed(2)),
      peak_price: Number(peakPrice.toFixed(2)),
      max_gain_pct: maxGainPct,
      drawdown_from_peak_pct: drawdownFromPeakPct,
      current_return_pct: currentReturnPct,
      nifty_alpha_pct: niftyAlphaPct,
      benchmark_return_pct: benchmarkReturnPct,
      ret_1w: ret1w,
      ret_1m: ret1m,
      is_win: maxGainPct >= 10.0 || currentReturnPct >= 10.0,
      is_active_leader: activeLeader,
      winner_score: winnerScore,
      volume: volume,
      avg_volume: avgVol50d,
      avg_volume_50d: avgVol50d,
      vol_multiple: volMultiple,
      rvol: rvolVal,
      rvol_50: rvolVal,
      is_blue_bar: isBlueBar,
      is_green_bar: isGreenBar,
      is_orange_bar: isOrangeBar,
      lowest_vol_period: lowestVolPeriod,
      lowest_vol_desc: lowestVolDesc,
      high_1m: Number(high1m.toFixed(2)),
      dist_high_1m_pct: distHigh1mPct,
      is_1m_high: is1mHigh,
      is_near_1m_high: isNear1mHigh,
      ema_9: maData.ema_9,
      ema_21: maData.ema_21,
      sma_50: maData.sma_50,
      dma_200: maData.dma_200,
      ma_structure: maData.ma_structure,
      ma_structure_desc: maData.ma_structure_desc,
      dist_ema9_pct: maData.dist_ema9_pct,
      dist_ema21_pct: maData.dist_ema21_pct,
      dist_sma50_pct: maData.dist_sma50_pct,
      dist_dma200_pct: maData.dist_dma200_pct,
      ema_10: maData.ema_9,
      ema_20: maData.ema_21,
      ema_50: maData.sma_50,
      ema_200: maData.dma_200,
      daily_range_pct: dailyRangePct,
      day_change_pct: dayChange,
      change_pct: dayChange,
      day_high: dayHigh,
      day_low: dayLow,
      intraday_range_pct: intradayRangePct,
      range_5d_pct: range5dPct,
      pre_breakout_range_5d_pct: preBreakoutRange5dPct,
      is_post_ep_breakout: isPostEpBreakout,
      days_tracked: diffDays,
      status: currentReturnPct >= -10 ? 'ACTIVE' : 'CLOSED',
      sales_yoy_pct: cachedFund?.sales_yoy_pct ?? null,
      pat_yoy_pct: cachedFund?.pat_yoy_pct ?? null,
      roe_pct: cachedFund?.roe_pct ?? null,
      roce_pct: cachedFund?.roce_pct ?? null,
      pe_ratio: cachedFund?.pe_ratio ?? null,
      debt_to_equity: cachedFund?.debt_to_equity ?? null,
      institutional_pct: cachedFund?.institutional_pct ?? null,
      fundamentals_loaded: cachedFund?.fundamentals_loaded ?? false
    });
      }
    }
    }
  }

  // Sort default chronologically newest first
  picks.sort((a, b) => (b.ep_date || '').localeCompare(a.ep_date || '') || b.winner_score - a.winner_score);

  cachedEpPicksByScope[scope] = { picks, ts: Date.now() };
  return picks;
}

export function filterEpPicks(picks: EpPerformancePick[], filters: EpPerformanceFilters): EpPerformancePick[] {
  let list = [...picks];

  // 0. Exclude SME Filter
  if (filters.exclude_sme === true || filters.exclude_sme === 'true' || filters.exclude_sme === '1') {
    list = list.filter(p => !p.is_sme);
  }

  // 1. Month Filter (supports single month, comma-separated multiple active months, NONE, or ALL)
  if (filters.month === 'NONE') {
    return [];
  } else if (filters.month && filters.month !== 'ALL' && filters.month.trim() !== '') {
    const selectedMonths = filters.month.split(',').map(m => m.trim()).filter(Boolean);
    if (selectedMonths.length > 0) {
      list = list.filter(p => selectedMonths.some(m => p.ep_month === m || p.ep_date.startsWith(m)));
    }
  }

  // 1b. Trigger Date Range Filter (from_date / to_date)
  if (filters.from_date && String(filters.from_date).trim() !== '') {
    const fromStr = String(filters.from_date).trim();
    list = list.filter(p => (p.ep_date || '') >= fromStr);
  }
  if (filters.to_date && String(filters.to_date).trim() !== '') {
    const toStr = String(filters.to_date).trim();
    list = list.filter(p => (p.ep_date || '') <= toStr);
  }

  // 1c. Search Filter (symbol, company_name, ep_type, sector)
  if (filters.search && String(filters.search).trim() !== '') {
    const q = String(filters.search).toLowerCase().trim();
    list = list.filter(p =>
      (p.symbol || '').toLowerCase().includes(q) ||
      (p.company_name || '').toLowerCase().includes(q) ||
      (p.ep_type || '').toLowerCase().includes(q) ||
      (p.sector || '').toLowerCase().includes(q)
    );
  }

  // 1d. Sector, Market Cap Tier, Setup State, Min Turnover
  if (filters.sector && filters.sector !== 'ALL') {
    const secFilter = filters.sector.toLowerCase().trim();
    list = list.filter(p => (p.sector || '').toLowerCase() === secFilter);
  }
  if (filters.mcap_tier && filters.mcap_tier !== 'ALL') {
    const tierFilter = filters.mcap_tier.toUpperCase().trim();
    list = list.filter(p => (p.mcap_tier || '').toUpperCase() === tierFilter);
  }
  if (filters.setup_state && filters.setup_state !== 'ALL') {
    const st = filters.setup_state.toUpperCase().trim();
    list = list.filter(p => (p.setup_state || '').toUpperCase() === st);
  }
  const minTurnover = filters.min_turnover !== undefined && filters.min_turnover !== '' ? Number(filters.min_turnover) : NaN;
  if (!isNaN(minTurnover) && minTurnover > 0) {
    list = list.filter(p => (p.avg_turnover_cr ?? 0) >= minTurnover);
  }

  // 2. Catalyst Type Filter & Confidence Tier
  if (filters.catalyst && filters.catalyst !== 'ALL') {
    const cat = filters.catalyst.toLowerCase().trim();
    list = list.filter(p => (p.ep_type || '').toLowerCase().includes(cat));
  }
  if (filters.confidence && filters.confidence !== 'ALL') {
    const conf = filters.confidence.toUpperCase().trim();
    list = list.filter(p => p.confidence === conf);
  }

  // 3. Trigger Score & Quality Thresholds
  const minEpScore = filters.min_ep_score !== undefined && filters.min_ep_score !== '' ? Number(filters.min_ep_score) : NaN;
  if (!isNaN(minEpScore) && minEpScore > 0) {
    list = list.filter(p => (p.ep_score ?? 0) >= minEpScore);
  }
  const minNeglect = filters.min_neglect !== undefined && filters.min_neglect !== '' ? Number(filters.min_neglect) : NaN;
  if (!isNaN(minNeglect) && minNeglect > 0) {
    list = list.filter(p => (p.neglect_score ?? 0) >= minNeglect);
  }
  const minCatScore = filters.min_catalyst !== undefined && filters.min_catalyst !== '' ? Number(filters.min_catalyst) : NaN;
  if (!isNaN(minCatScore) && minCatScore > 0) {
    list = list.filter(p => (p.catalyst_score ?? 0) >= minCatScore);
  }
  const minRepScore = filters.min_reprice !== undefined && filters.min_reprice !== '' ? Number(filters.min_reprice) : NaN;
  if (!isNaN(minRepScore) && minRepScore > 0) {
    list = list.filter(p => (p.reprice_score ?? 0) >= minRepScore);
  }
  const minGap = filters.min_gap !== undefined && filters.min_gap !== '' ? Number(filters.min_gap) : NaN;
  if (!isNaN(minGap)) {
    list = list.filter(p => (p.trigger_gap_pct ?? -999) >= minGap);
  }
  const minCloseLoc = filters.min_closeloc !== undefined && filters.min_closeloc !== '' ? Number(filters.min_closeloc) : NaN;
  if (!isNaN(minCloseLoc) && minCloseLoc > 0) {
    list = list.filter(p => (p.close_loc_pct ?? 0) >= minCloseLoc);
  }
  const minTrigRvol = filters.min_trigger_rvol !== undefined && filters.min_trigger_rvol !== '' ? Number(filters.min_trigger_rvol) : NaN;
  if (!isNaN(minTrigRvol) && minTrigRvol > 0) {
    list = list.filter(p => (p.trigger_rvol ?? 0) >= minTrigRvol);
  }

  // 4. Post-EP Gains, Drawdown & Milestones
  if (filters.max_gain && filters.max_gain !== 'ALL') {
    const minGain = parseFloat(filters.max_gain);
    if (!isNaN(minGain)) {
      list = list.filter(p => p.max_gain_pct >= minGain);
    }
  }
  const minReturn = filters.min_return !== undefined && filters.min_return !== '' ? Number(filters.min_return) : NaN;
  if (!isNaN(minReturn)) {
    list = list.filter(p => (p.current_return_pct ?? -999) >= minReturn);
  }
  const maxDd = filters.max_drawdown !== undefined && filters.max_drawdown !== '' ? Number(filters.max_drawdown) : NaN;
  if (!isNaN(maxDd)) {
    // User can pass -15 or 15 to mean "max 15% drawdown from peak"
    const ddFloor = maxDd > 0 ? -maxDd : maxDd;
    list = list.filter(p => (p.drawdown_from_peak_pct ?? -100) >= ddFloor);
  }
  const min1w = filters.min_ret_1w !== undefined && filters.min_ret_1w !== '' ? Number(filters.min_ret_1w) : NaN;
  if (!isNaN(min1w)) {
    list = list.filter(p => p.ret_1w !== null && p.ret_1w !== undefined && p.ret_1w >= min1w);
  }
  const min1m = filters.min_ret_1m !== undefined && filters.min_ret_1m !== '' ? Number(filters.min_ret_1m) : NaN;
  if (!isNaN(min1m)) {
    list = list.filter(p => p.ret_1m !== null && p.ret_1m !== undefined && p.ret_1m >= min1m);
  }
  const minDays = filters.min_days !== undefined && filters.min_days !== '' ? Number(filters.min_days) : NaN;
  if (!isNaN(minDays)) {
    list = list.filter(p => (p.days_tracked ?? 0) >= minDays);
  }
  const maxDays = filters.max_days !== undefined && filters.max_days !== '' ? Number(filters.max_days) : NaN;
  if (!isNaN(maxDays)) {
    list = list.filter(p => (p.days_tracked ?? 9999) <= maxDays);
  }
  const maxRange5d = filters.max_range_5d !== undefined && filters.max_range_5d !== '' ? Number(filters.max_range_5d) : NaN;
  if (!isNaN(maxRange5d) && maxRange5d > 0) {
    list = list.filter(p => p.range_5d_pct !== null && p.range_5d_pct !== undefined && p.range_5d_pct <= maxRange5d);
  }

  // 4b. Screener Fundamental Filters
  const minSales = filters.min_sales_yoy !== undefined && filters.min_sales_yoy !== '' ? Number(filters.min_sales_yoy) : NaN;
  if (!isNaN(minSales)) {
    list = list.filter(p => p.sales_yoy_pct !== null && p.sales_yoy_pct !== undefined && p.sales_yoy_pct >= minSales);
  }
  const minPat = filters.min_pat_yoy !== undefined && filters.min_pat_yoy !== '' ? Number(filters.min_pat_yoy) : NaN;
  if (!isNaN(minPat)) {
    list = list.filter(p => p.pat_yoy_pct !== null && p.pat_yoy_pct !== undefined && p.pat_yoy_pct >= minPat);
  }
  const minRoe = filters.min_roe !== undefined && filters.min_roe !== '' ? Number(filters.min_roe) : NaN;
  if (!isNaN(minRoe)) {
    list = list.filter(p => (p.roe_pct !== null && p.roe_pct !== undefined && p.roe_pct >= minRoe) || (p.roce_pct !== null && p.roce_pct !== undefined && p.roce_pct >= minRoe));
  }

  // 5. 1M High Filter
  const priceHighParam = filters.price_high || (filters as any).high_filter;
  if (priceHighParam && priceHighParam !== 'ALL') {
    const ph = priceHighParam.toUpperCase().trim();
    if (ph === 'NEAR_1M_HIGH' || ph === 'WITHIN_3PCT' || ph === 'WITHIN_3%' || ph === 'NEAR' || ph === 'NEAR_3PCT') {
      list = list.filter(p => p.is_near_1m_high || (p.dist_high_1m_pct !== null && p.dist_high_1m_pct !== undefined && p.dist_high_1m_pct >= -3.0));
    } else if (ph === '1M_HIGH' || ph === 'NEW_1M_HIGH' || ph === 'BREAKOUT' || ph === 'HIGH') {
      list = list.filter(p => p.is_1m_high || (p.dist_high_1m_pct !== null && p.dist_high_1m_pct !== undefined && p.dist_high_1m_pct >= -0.5));
    } else if (ph === 'AT_OR_NEAR_1M_HIGH' || ph === '1M_HIGH_OR_NEAR') {
      list = list.filter(p => p.is_1m_high || p.is_near_1m_high || (p.dist_high_1m_pct !== null && p.dist_high_1m_pct !== undefined && p.dist_high_1m_pct >= -3.0));
    }
  }

  // 6. MA Base / Support Filter
  if (filters.ma_structure && filters.ma_structure !== 'ALL') {
    const maFilter = filters.ma_structure.toUpperCase().trim();
    if (maFilter === 'BASE_SUPPORT' || maFilter === 'ALL_SUPPORT' || maFilter === 'ABOVE_OR_BETWEEN') {
      list = list.filter(p => {
        const isAbove200 = (p.current_price || 0) >= ((p.dma_200 || p.ema_200) || 0);
        return isAbove200 && ['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(p.ma_structure || '');
      });
    } else if (['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(maFilter)) {
      list = list.filter(p => {
        const isAbove200 = (p.current_price || 0) >= ((p.dma_200 || p.ema_200) || 0);
        return isAbove200 && (p.ma_structure || '').toUpperCase() === maFilter;
      });
    } else if (maFilter === 'BELOW_50SMA') {
      list = list.filter(p => (p.ma_structure || '').toUpperCase() === 'BELOW_50SMA');
    } else if (maFilter === 'ABOVE_21_OR_50') {
      list = list.filter(p => (p.ema_21 && p.current_price >= p.ema_21) || (p.sma_50 && p.current_price >= p.sma_50));
    } else if (maFilter === 'ABOVE_10' || maFilter === 'ABOVE_10EMA') {
      list = list.filter(p => (p.ema_9 || p.ema_10) && p.current_price >= (p.ema_9 || p.ema_10)!);
    } else if (maFilter === 'ABOVE_20' || maFilter === 'ABOVE_20EMA') {
      list = list.filter(p => (p.ema_21 || p.ema_20) && p.current_price >= (p.ema_21 || p.ema_20)!);
    } else if (maFilter === 'ABOVE_50' || maFilter === 'ABOVE_50EMA') {
      list = list.filter(p => (p.sma_50 || p.ema_50) && p.current_price >= (p.sma_50 || p.ema_50)!);
    } else if (maFilter === 'ABOVE_200' || maFilter === 'ABOVE_200EMA') {
      list = list.filter(p => (p.dma_200 || p.ema_200) && p.current_price >= (p.dma_200 || p.ema_200)!);
    } else if (maFilter === 'BELOW_200' || maFilter === 'BELOW_200EMA') {
      list = list.filter(p => (p.dma_200 || p.ema_200) && p.current_price < (p.dma_200 || p.ema_200)!);
    } else {
      list = list.filter(p => (p.ma_structure || '').toUpperCase() === maFilter);
    }
  }

  // 7. Volume Alert Multi-Select
  const volAlertParam = filters.volume_alerts || (filters as any).volume;
  if (volAlertParam && volAlertParam !== 'ALL' && volAlertParam.trim() !== '') {
    const selectedAlerts = volAlertParam.split(',').map((s: string) => s.trim().toLowerCase());
    list = list.filter(p => {
      let matches = false;
      if ((selectedAlerts.includes('ppv') || selectedAlerts.includes('pocket_pivot')) && p.is_blue_bar) matches = true;
      if ((selectedAlerts.includes('vol-surge') || selectedAlerts.includes('vol_surge')) && p.is_green_bar) matches = true;
      if ((selectedAlerts.includes('dry-vol') || selectedAlerts.includes('dry_vol') || selectedAlerts.includes('lowest_vol_any')) && (p.is_orange_bar || p.lowest_vol_period)) matches = true;
      if ((selectedAlerts.includes('dry-vol-m') || selectedAlerts.includes('lowest_vol_m')) && (p.lowest_vol_period === 'M' || p.lowest_vol_period === 'Q' || p.lowest_vol_period === 'Y')) matches = true;
      if ((selectedAlerts.includes('dry-vol-q') || selectedAlerts.includes('lowest_vol_q')) && (p.lowest_vol_period === 'Q' || p.lowest_vol_period === 'Y')) matches = true;
      if ((selectedAlerts.includes('dry-vol-y') || selectedAlerts.includes('lowest_vol_y')) && p.lowest_vol_period === 'Y') matches = true;
      if (selectedAlerts.includes('high_rvol') && (p.rvol || 0) >= 1.5) matches = true;
      if (selectedAlerts.includes('vol_2x') && (p.rvol || 0) >= 2.0) matches = true;
      if (selectedAlerts.includes('vol_5x') && (p.rvol || 0) >= 5.0) matches = true;
      return matches;
    });
  }

  // 8. Daily Change / Range % Min-Max Filter
  const minChangeRaw = filters.change_min ?? filters.daily_change_min ?? filters.daily_range_min;
  const maxChangeRaw = filters.change_max ?? filters.daily_change_max ?? filters.daily_range_max;

  const minChange = (minChangeRaw !== undefined && minChangeRaw !== null && String(minChangeRaw).trim() !== '') ? Number(minChangeRaw) : null;
  const maxChange = (maxChangeRaw !== undefined && maxChangeRaw !== null && String(maxChangeRaw).trim() !== '') ? Number(maxChangeRaw) : null;

  if (minChange !== null && !isNaN(minChange)) {
    list = list.filter(p => {
      const val = p.day_change_pct !== undefined && p.day_change_pct !== null ? p.day_change_pct : (p.change_pct ?? 0);
      return val >= minChange;
    });
  }

  if (maxChange !== null && !isNaN(maxChange)) {
    list = list.filter(p => {
      const val = p.day_change_pct !== undefined && p.day_change_pct !== null ? p.day_change_pct : (p.change_pct ?? 0);
      return val <= maxChange;
    });
  }

  // 9. String format Daily Range Filter
  const dailyRangeParam = filters.daily_range || filters.day_range;
  if (dailyRangeParam && dailyRangeParam !== 'ALL' && dailyRangeParam.trim() !== '') {
    const dr = dailyRangeParam.toUpperCase().trim();
    if (dr.includes('TO') || dr.includes(':')) {
      const parts = dr.split(/TO|:/i).map(s => Number(s.trim()));
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        list = list.filter(p => {
          const val = p.day_change_pct !== undefined && p.day_change_pct !== null ? p.day_change_pct : (p.change_pct ?? 0);
          return val >= parts[0] && val <= parts[1];
        });
      }
    } else if (dr === 'TOP_20' || dr === 'GE_80' || dr === '80') {
      list = list.filter(p => p.daily_range_pct >= 80);
    } else if (dr === 'TOP_25' || dr === 'GE_75' || dr === '75') {
      list = list.filter(p => p.daily_range_pct >= 75);
    } else if (dr === 'TOP_50' || dr === 'GE_50' || dr === '50') {
      list = list.filter(p => p.daily_range_pct >= 50);
    } else if (dr === '70_100' || dr === '70-100') {
      list = list.filter(p => p.daily_range_pct >= 70 && p.daily_range_pct <= 100);
    } else if (dr === '50_70' || dr === '50-70') {
      list = list.filter(p => p.daily_range_pct >= 50 && p.daily_range_pct < 70);
    } else if (dr === '30_50' || dr === '30-50') {
      list = list.filter(p => p.daily_range_pct >= 30 && p.daily_range_pct < 50);
    } else if (dr === 'BELOW_50' || dr === 'LT_50' || dr === '<50') {
      list = list.filter(p => p.daily_range_pct < 50);
    } else if (dr === 'BELOW_30' || dr === 'LT_30' || dr === '<30') {
      list = list.filter(p => p.daily_range_pct < 30);
    } else if (dr.includes('-') || dr.includes('_')) {
      const parts = dr.replace('_', '-').split('-').map(Number);
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        list = list.filter(p => p.daily_range_pct >= parts[0] && p.daily_range_pct <= parts[1]);
      }
    } else if (!isNaN(Number(dr))) {
      const minDr = Number(dr);
      list = list.filter(p => p.daily_range_pct >= minDr);
    }
  }

  // 10. Unique Symbols Deduplication (keep latest EP per symbol before preset filter)
  if (filters.unique_symbols === true || filters.unique_symbols === 'true' || filters.unique_symbols === '1') {
    const seenSymbols = new Set<string>();
    const deduped: EpPerformancePick[] = [];
    for (const p of list) {
      const sym = String(p.symbol || '').toUpperCase().trim();
      if (!sym || seenSymbols.has(sym)) continue;
      seenSymbols.add(sym);
      deduped.push(p);
    }
    list = deduped;
  }

  // 11. Winner Preset Filter
  const preset = (filters.preset || 'all').toLowerCase().trim();
  if (preset === 'post_ep_breakout') {
    list = list.filter(p => {
      if (typeof p.is_post_ep_breakout === 'boolean') return p.is_post_ep_breakout;
      const days = p.days_tracked || 0;
      const dma200 = p.dma_200 || p.ema_200;
      const above200 = !dma200 || (p.current_price || 0) >= dma200;
      const ema21 = p.ema_21 || p.ema_20;
      const above21 = ema21
        ? (p.current_price || 0) >= ema21
        : (p.ma_structure === 'ABOVE_9EMA' || p.ma_structure === 'BETWEEN_9_21');
      const dd = p.drawdown_from_peak_pct != null ? p.drawdown_from_peak_pct : -100;
      const dist1m = p.dist_high_1m_pct != null ? p.dist_high_1m_pct : -100;
      const dayChg = p.day_change_pct != null ? p.day_change_pct : (p.change_pct ?? 0);
      const rvolVal = p.rvol != null ? p.rvol : (p.rvol_50 ?? 0);
      return (
        days >= 4 && days <= 60 &&
        above200 && above21 &&
        (p.current_return_pct || 0) >= 0 &&
        (dd >= -6.0 || dist1m >= -3.0) &&
        dayChg >= 2.0 &&
        (!!p.is_blue_bar || !!p.is_green_bar || rvolVal >= 1.2) &&
        (p.daily_range_pct == null || p.daily_range_pct >= 50)
      );
    });
  } else if (preset === 'active_leaders') {
    list = list.filter(p => p.is_active_leader);
  } else if (preset === 'tight_coils') {
    list = list.filter(p => {
      const days = p.days_tracked || 0;
      const dma200 = p.dma_200 || p.ema_200;
      const above200 = !dma200 || (p.current_price || 0) >= dma200;
      const hasTightBase = (
        p.ma_structure === 'BETWEEN_9_21' ||
        p.ma_structure === 'BETWEEN_21_50' ||
        p.ma_structure === 'NEAR_50SMA' ||
        !!p.is_orange_bar ||
        p.lowest_vol_period !== null ||
        (p.range_5d_pct !== null && p.range_5d_pct !== undefined && p.range_5d_pct <= 8.5)
      );
      return (
        days >= 4 &&
        above200 &&
        (p.current_return_pct >= -3) &&
        (p.max_gain_pct >= 5 || p.winner_score >= 55) &&
        (p.drawdown_from_peak_pct >= -12) &&
        hasTightBase
      );
    });
  } else if (preset === 'fresh_momentum') {
    list = list.filter(p => p.days_tracked >= 2 && p.days_tracked <= 15 && p.nifty_alpha_pct >= 3 && (p.rvol || 0) >= 1.1);
  } else if (preset === 'high_grade_liquid') {
    list = list.filter(p =>
      (p.ep_score || 0) >= 60 &&
      (p.close_loc_pct === null || p.close_loc_pct === undefined || p.close_loc_pct >= 65) &&
      (p.market_cap_cr === null || p.market_cap_cr === undefined || p.market_cap_cr >= 500) &&
      (p.avg_turnover_cr === null || p.avg_turnover_cr === undefined || p.avg_turnover_cr >= 5)
    );
  } else if (preset === 'big_winners') {
    list = list.filter(p => p.max_gain_pct >= 25);
  }

  // Sorting
  const sortBy = filters.sort_by || (preset === 'post_ep_breakout' ? 'day_change_pct' : (preset !== 'all' ? 'winner_score' : 'ep_date'));
  const sortOrder = filters.sort_order || 'desc';

  list.sort((a: any, b: any) => {
    let valA = a[sortBy];
    let valB = b[sortBy];

    if (sortBy === 'rvol_50' || sortBy === 'rvol') {
      valA = a.rvol_50 !== undefined && a.rvol_50 !== null ? a.rvol_50 : (a.rvol !== undefined && a.rvol !== null ? a.rvol : a.vol_multiple);
      valB = b.rvol_50 !== undefined && b.rvol_50 !== null ? b.rvol_50 : (b.rvol !== undefined && b.rvol !== null ? b.rvol : b.vol_multiple);
    } else if (sortBy === 'daily_range_pct' || sortBy === 'daily_range' || sortBy === 'day_range_pct' || sortBy === 'day_range') {
      valA = a.daily_range_pct !== undefined && a.daily_range_pct !== null ? a.daily_range_pct : 0;
      valB = b.daily_range_pct !== undefined && b.daily_range_pct !== null ? b.daily_range_pct : 0;
    } else if (sortBy === 'day_change_pct' || sortBy === 'change_pct' || sortBy === 'change') {
      valA = a.day_change_pct !== undefined && a.day_change_pct !== null ? a.day_change_pct : (a.change_pct ?? 0);
      valB = b.day_change_pct !== undefined && b.day_change_pct !== null ? b.day_change_pct : (b.change_pct ?? 0);
    }

    const aNull = valA === undefined || valA === null || (typeof valA === 'number' && isNaN(valA));
    const bNull = valB === undefined || valB === null || (typeof valB === 'number' && isNaN(valB));

    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;

    if (typeof valA === 'number' && typeof valB === 'number') {
      return sortOrder === 'asc' ? valA - valB : valB - valA;
    }
    return sortOrder === 'asc' ? String(valA).localeCompare(String(valB)) : String(valB).localeCompare(String(valA));
  });

  return list;
}

function buildFactorGroupRows(
  picks: EpPerformancePick[],
  classifier: (p: EpPerformancePick) => { label: string; filterKey: string; filterValue: string } | null
): EpFactorEdgeRow[] {
  const buckets = new Map<string, {
    label: string;
    filterKey: string;
    filterValue: string;
    count: number;
    wins: number;
    bigWins: number;
    sumMaxGain: number;
    sumCurRet: number;
    sumAlpha: number;
    activeLeaders: number;
  }>();

  for (const p of picks) {
    const info = classifier(p);
    if (!info) continue;
    const key = `${info.filterKey}::${info.label}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        label: info.label,
        filterKey: info.filterKey,
        filterValue: info.filterValue,
        count: 0,
        wins: 0,
        bigWins: 0,
        sumMaxGain: 0,
        sumCurRet: 0,
        sumAlpha: 0,
        activeLeaders: 0
      };
      buckets.set(key, b);
    }
    b.count++;
    if (p.is_win || p.max_gain_pct >= 10) b.wins++;
    if (p.max_gain_pct >= 25) b.bigWins++;
    if (p.is_active_leader) b.activeLeaders++;
    b.sumMaxGain += Number(p.max_gain_pct || 0);
    b.sumCurRet += Number(p.current_return_pct || 0);
    b.sumAlpha += Number(p.nifty_alpha_pct || 0);
  }

  return Array.from(buckets.values()).map(b => ({
    label: b.label,
    filter_key: b.filterKey,
    filter_value: b.filterValue,
    count: b.count,
    wins: b.wins,
    big_wins: b.bigWins,
    win_rate_pct: b.count > 0 ? Number(((b.wins / b.count) * 100).toFixed(1)) : 0,
    big_win_rate_pct: b.count > 0 ? Number(((b.bigWins / b.count) * 100).toFixed(1)) : 0,
    avg_max_gain_pct: b.count > 0 ? Number((b.sumMaxGain / b.count).toFixed(1)) : 0,
    avg_current_return_pct: b.count > 0 ? Number((b.sumCurRet / b.count).toFixed(1)) : 0,
    avg_alpha_pct: b.count > 0 ? Number((b.sumAlpha / b.count).toFixed(1)) : 0,
    active_leaders: b.activeLeaders
  }));
}

export function computeEpFactorEdge(picks: EpPerformancePick[]): EpFactorEdgeAnalytics {
  const byCatalyst = buildFactorGroupRows(picks, p => {
    const cat = p.ep_type || 'Growth EP';
    return { label: cat, filterKey: 'catalyst', filterValue: cat };
  }).sort((a, b) => b.win_rate_pct - a.win_rate_pct);

  const epScoreOrder: Record<string, number> = { '≥ 70 High Grade': 1, '55–70 Solid': 2, '< 55 Lower': 3 };
  const byEpScore = buildFactorGroupRows(picks, p => {
    if (p.ep_score == null || p.ep_score <= 0) return null;
    if (p.ep_score >= 70) return { label: '≥ 70 High Grade', filterKey: 'min_ep_score', filterValue: '70' };
    if (p.ep_score >= 55) return { label: '55–70 Solid', filterKey: 'min_ep_score', filterValue: '55' };
    return { label: '< 55 Lower', filterKey: 'min_ep_score', filterValue: '' };
  }).sort((a, b) => (epScoreOrder[a.label] || 9) - (epScoreOrder[b.label] || 9));

  const gapOrder: Record<string, number> = { '≥ 5% Breakaway': 1, '2–5% Gap': 2, '0–2% Tight': 3, 'Negative Gap': 4 };
  const byGap = buildFactorGroupRows(picks, p => {
    if (p.trigger_gap_pct == null) return null;
    if (p.trigger_gap_pct >= 5) return { label: '≥ 5% Breakaway', filterKey: 'min_gap', filterValue: '5' };
    if (p.trigger_gap_pct >= 2) return { label: '2–5% Gap', filterKey: 'min_gap', filterValue: '2' };
    if (p.trigger_gap_pct >= 0) return { label: '0–2% Tight', filterKey: 'min_gap', filterValue: '0' };
    return { label: 'Negative Gap', filterKey: 'min_gap', filterValue: '' };
  }).sort((a, b) => (gapOrder[a.label] || 9) - (gapOrder[b.label] || 9));

  const clOrder: Record<string, number> = { '≥ 80% Strong Close': 1, '60–80% Good Close': 2, '< 60% Faded Close': 3 };
  const byCloseLoc = buildFactorGroupRows(picks, p => {
    if (p.close_loc_pct == null) return null;
    if (p.close_loc_pct >= 80) return { label: '≥ 80% Strong Close', filterKey: 'min_closeloc', filterValue: '80' };
    if (p.close_loc_pct >= 60) return { label: '60–80% Good Close', filterKey: 'min_closeloc', filterValue: '60' };
    return { label: '< 60% Faded Close', filterKey: 'min_closeloc', filterValue: '' };
  }).sort((a, b) => (clOrder[a.label] || 9) - (clOrder[b.label] || 9));

  const rvolOrder: Record<string, number> = { '≥ 5x Mega Vol': 1, '2.5–5x Strong': 2, '1.5–2.5x Mod': 3, '< 1.5x Light': 4 };
  const byTriggerRvol = buildFactorGroupRows(picks, p => {
    if (p.trigger_rvol == null) return null;
    if (p.trigger_rvol >= 5) return { label: '≥ 5x Mega Vol', filterKey: 'min_trigger_rvol', filterValue: '5' };
    if (p.trigger_rvol >= 2.5) return { label: '2.5–5x Strong', filterKey: 'min_trigger_rvol', filterValue: '2.5' };
    if (p.trigger_rvol >= 1.5) return { label: '1.5–2.5x Mod', filterKey: 'min_trigger_rvol', filterValue: '1.5' };
    return { label: '< 1.5x Light', filterKey: 'min_trigger_rvol', filterValue: '' };
  }).sort((a, b) => (rvolOrder[a.label] || 9) - (rvolOrder[b.label] || 9));

  const mcapOrder: Record<string, number> = { 'LARGE (≥20K Cr)': 1, 'MID (5K–20K Cr)': 2, 'SMALL (500–5K Cr)': 3, 'MICRO (<500 Cr)': 4 };
  const byMcapTier = buildFactorGroupRows(picks, p => {
    if (!p.mcap_tier || p.mcap_tier === 'UNKNOWN') return null;
    const labels: Record<string, string> = {
      LARGE: 'LARGE (≥20K Cr)',
      MID: 'MID (5K–20K Cr)',
      SMALL: 'SMALL (500–5K Cr)',
      MICRO: 'MICRO (<500 Cr)'
    };
    return { label: labels[p.mcap_tier] || p.mcap_tier, filterKey: 'mcap_tier', filterValue: p.mcap_tier };
  }).sort((a, b) => (mcapOrder[a.label] || 9) - (mcapOrder[b.label] || 9));

  const byMaStructure = buildFactorGroupRows(picks, p => {
    const ma = p.ma_structure || 'BELOW_50SMA';
    const labels: Record<string, string> = {
      ABOVE_9EMA: 'Above 9 EMA',
      BETWEEN_9_21: '9–21 EMA Flag',
      BETWEEN_21_50: '21–50 MA Base',
      NEAR_50SMA: '50 SMA Test',
      BELOW_50SMA: 'Below 50 SMA'
    };
    return { label: labels[ma] || ma, filterKey: 'ma_structure', filterValue: ma };
  }).sort((a, b) => b.avg_max_gain_pct - a.avg_max_gain_pct);

  const bySector = buildFactorGroupRows(picks, p => {
    const sec = p.sector || 'Diversified';
    return { label: sec, filterKey: 'sector', filterValue: sec };
  })
    .filter(r => r.count >= 3)
    .sort((a, b) => b.win_rate_pct - a.win_rate_pct || b.count - a.count)
    .slice(0, 14);

  return {
    sample_size: picks.length,
    by_catalyst: byCatalyst,
    by_ep_score: byEpScore,
    by_gap: byGap,
    by_closeloc: byCloseLoc,
    by_trigger_rvol: byTriggerRvol,
    by_mcap_tier: byMcapTier,
    by_ma_structure: byMaStructure,
    by_sector: bySector
  };
}

export function computeEpSummary(
  allPicks: EpPerformancePick[],
  filteredPicks: EpPerformancePick[],
  scope: EpHistoryScope = '4m'
): EpPerformanceSummary {
  const monthOrderMap = new Map<string, string>();
  const catalystSet = new Set<string>();
  const sectorSet = new Set<string>();

  for (const p of allPicks) {
    if (p.ep_month && p.ep_date) {
      const prev = monthOrderMap.get(p.ep_month);
      if (!prev || p.ep_date > prev) monthOrderMap.set(p.ep_month, p.ep_date);
    }
    if (p.ep_type) catalystSet.add(p.ep_type);
    if (p.sector && p.sector !== 'Diversified') sectorSet.add(p.sector);
  }

  const dynamicMonths =
    monthOrderMap.size > 0
      ? Array.from(monthOrderMap.entries())
          .sort((a, b) => b[1].localeCompare(a[1]))
          .map(e => e[0])
      : getActiveEpMonths(4);

  if (filteredPicks.length === 0) {
    return {
      total_picks: 0,
      win_rate_pct: 0,
      big_winners_count: 0,
      active_leaders_count: 0,
      avg_winner_score: 0,
      avg_max_gain_pct: 0,
      avg_current_return_pct: 0,
      avg_nifty_alpha_pct: 0,
      available_months: dynamicMonths,
      catalyst_types: Array.from(catalystSet).sort(),
      sectors: Array.from(sectorSet).sort(),
      scope
    };
  }

  let wins = 0;
  let bigWins = 0;
  let activeLeaders = 0;
  let totalWinnerScore = 0;
  let totalMaxGain = 0;
  let totalReturn = 0;
  let totalAlpha = 0;

  for (const p of filteredPicks) {
    if (p.is_win || p.max_gain_pct >= 10.0 || p.current_return_pct >= 10.0) wins++;
    if (p.max_gain_pct >= 25.0) bigWins++;
    if (p.is_active_leader) activeLeaders++;
    totalWinnerScore += Number(p.winner_score || 0);
    totalMaxGain += p.max_gain_pct;
    totalReturn += p.current_return_pct;
    totalAlpha += p.nifty_alpha_pct;
  }

  const count = filteredPicks.length;
  const picksWith1w = filteredPicks.filter(p => p.ret_1w !== null && p.ret_1w !== undefined);
  const picksWith1m = filteredPicks.filter(p => p.ret_1m !== null && p.ret_1m !== undefined);
  const avgRet1w = picksWith1w.length > 0 ? Number((picksWith1w.reduce((s, p) => s + Number(p.ret_1w), 0) / picksWith1w.length).toFixed(1)) : 0;
  const avgRet1m = picksWith1m.length > 0 ? Number((picksWith1m.reduce((s, p) => s + Number(p.ret_1m), 0) / picksWith1m.length).toFixed(1)) : 0;

  return {
    total_picks: count,
    win_rate_pct: Number(((wins / count) * 100).toFixed(1)),
    big_winners_count: bigWins,
    active_leaders_count: activeLeaders,
    avg_winner_score: Math.round(totalWinnerScore / count),
    avg_max_gain_pct: Number((totalMaxGain / count).toFixed(1)),
    avg_current_return_pct: Number((totalReturn / count).toFixed(1)),
    avg_nifty_alpha_pct: Number((totalAlpha / count).toFixed(1)),
    avg_ret_1w_pct: avgRet1w,
    avg_ret_1m_pct: avgRet1m,
    available_months: dynamicMonths,
    catalyst_types: Array.from(catalystSet).sort(),
    sectors: Array.from(sectorSet).sort(),
    scope
  };
}
