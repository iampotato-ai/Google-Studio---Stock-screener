import yahooFinanceModule from 'yahoo-finance2';

const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

export type RrgTimeframe = 'weekly' | 'daily';
export type RrgMode = 'sectors' | 'stocks';
export type RrgCohort = 'sector' | 'watchlist' | 'ep' | 'bullsnort' | 'custom';
export type RrgBenchmarkKey =
  | 'nifty_50'
  | 'nifty_500'
  | 'midcap_100'
  | 'nifty_bank'
  | 'market_median'
  | 'parent_sector';

export type RrgQuadrant = 'Leading' | 'Improving' | 'Weakening' | 'Lagging';

export const RRG_SECTOR_CONSTITUENTS: Record<string, string[]> = {
  'Financial Services': ['HDFCBANK.NS', 'ICICIBANK.NS', 'SBIN.NS', 'KOTAKBANK.NS', 'AXISBANK.NS', 'BAJFINANCE.NS'],
  'IT': ['TCS.NS', 'INFY.NS', 'HCLTECH.NS', 'WIPRO.NS', 'TECHM.NS', 'LTIM.NS'],
  'Auto': ['TATAMOTORS.NS', 'M&M.NS', 'MARUTI.NS', 'BAJAJ-AUTO.NS', 'HEROMOTOCO.NS', 'EICHERMOT.NS'],
  'Metals': ['TATASTEEL.NS', 'JSWSTEEL.NS', 'HINDALCO.NS', 'VEDL.NS', 'JINDALSTEL.NS', 'NMDC.NS'],
  'Energy': ['RELIANCE.NS', 'ONGC.NS', 'NTPC.NS', 'POWERGRID.NS', 'BPCL.NS', 'TATAPOWER.NS'],
  'Healthcare': ['SUNPHARMA.NS', 'CIPLA.NS', 'DRREDDY.NS', 'DIVISLAB.NS', 'LUPIN.NS', 'APOLLOHOSP.NS'],
  'Capital Goods': ['LT.NS', 'SIEMENS.NS', 'ABB.NS', 'BHEL.NS', 'HAVELLS.NS', 'HAL.NS'],
  'Infrastructure': ['LT.NS', 'BHARTIARTL.NS', 'ULTRACEMCO.NS', 'GRASIM.NS', 'ADANIPORTS.NS', 'DLF.NS'],
  'Consumer': ['ITC.NS', 'HINDUNILVR.NS', 'TITAN.NS', 'TRENT.NS', 'NESTLEIND.NS', 'ASIANPAINT.NS', 'TATACONSUM.NS', 'BRITANNIA.NS'],
  'Chemicals': ['FLUOROCHEM.NS', 'SRF.NS', 'PIDILITIND.NS', 'DEEPAKNTR.NS', 'TATACHEM.NS', 'PIIND.NS'],
  'Industrial': ['CUMMINSIND.NS', 'AIAENG.NS', 'BHARATFORG.NS', 'THERMAX.NS', 'ASTRAL.NS', 'POLYCAB.NS']
};

export const RRG_BENCHMARK_META: Record<
  Exclude<RrgBenchmarkKey, 'parent_sector'>,
  { label: string; shortLabel: string; symbols: string[] }
> = {
  nifty_50: {
    label: 'Nifty 50 (Large Cap)',
    shortLabel: 'Nifty 50',
    symbols: ['^NSEI']
  },
  nifty_500: {
    label: 'Nifty 500 (Broad Market)',
    shortLabel: 'Nifty 500',
    symbols: ['^CRSLDX', '^NSEI']
  },
  midcap_100: {
    label: 'Nifty Midcap 100',
    shortLabel: 'Midcap 100',
    symbols: ['NIFTY_MIDCAP_100.NS', '^NSEMDCP50', '^CRSLDX', '^NSEI']
  },
  nifty_bank: {
    label: 'Nifty Bank',
    shortLabel: 'Nifty Bank',
    symbols: ['^NSEBANK', '^NSEI']
  },
  market_median: {
    label: 'Equal-Weight Market Median',
    shortLabel: 'Market Median',
    symbols: []
  }
};

export interface QuotePoint {
  time: number;
  date: string;
  close: number;
}

export interface ConvergenceTicker {
  ticker: string;
  sector: string;
  close: number | null;
  perf_w: number | null;
  perf_m: number | null;
  badges: ('EP' | 'BS' | 'SCR')[];
  epScore?: number | null;
  bsScore?: number | null;
}

export interface SectorSignalSummary {
  sector: string;
  epCount: number;
  bullSnortCount: number;
  screenerCount: number;
  breadthAdv: number;
  breadthDec: number;
  totalUniverse: number;
  epTickers: string[];
  bullSnortTickers: string[];
  screenerTickers: string[];
  topStocks: ConvergenceTicker[];
}

export interface RrgFrameItem {
  id: string;
  name: string;
  sector: string;
  isStock: boolean;
  jdk_rs: number;
  jdk_rs_momentum: number;
  score: number;
  quadrant: RrgQuadrant;
  velocity: number;
  acceleration: number;
  heading: number;
  headingArrow: string;
  weeksInQuadrant: number;
  isClockwise: boolean;
  isSweetSpot: boolean;
  ret1: number | null;
  ret4: number | null;
  alpha4: number | null;
  epCount: number;
  bullSnortCount: number;
  screenerCount: number;
  breadthAdv: number;
  breadthDec: number;
  badges: ('EP' | 'BS' | 'SCR')[];
  close?: number | null;
}

export interface RrgFrame {
  key: string;
  week: string;
  label: string;
  date: string;
  sectors: Array<{
    sector: string;
    jdk_rs: number;
    jdk_rs_momentum: number;
    score: number;
    quadrant: RrgQuadrant;
    isStock?: boolean;
  }>;
  items: RrgFrameItem[];
  snapshot: Record<string, { rs_ratio: number; rs_momentum: number; quadrant: RrgQuadrant }>;
}

export interface RrgTransitionEvent {
  frameIdx: number;
  key: string;
  week: string;
  date: string;
  id: string;
  name: string;
  sector: string;
  fromQuad: RrgQuadrant;
  toQuad: RrgQuadrant;
  signalType: 'BREAKOUT' | 'RECOVERY' | 'COOLING' | 'BREAKDOWN' | 'DIRECT_SURGE' | 'REVERSAL';
  isClockwise: boolean;
  velocity: number;
  jdk_rs: number;
  jdk_rs_momentum: number;
}

export interface RrgEdgeHorizon {
  label: string;
  bars: number;
  samples: number;
  winRate: number | null;
  avgReturn: number | null;
  avgAlpha: number | null;
}

export interface RrgEdgeRow {
  transition: string;
  fromQuad: RrgQuadrant;
  toQuad: RrgQuadrant;
  signalType: string;
  sampleCount: number;
  horizons: RrgEdgeHorizon[];
}

export interface RrgTerminalPayload {
  success: boolean;
  meta: {
    mode: RrgMode;
    benchmark: RrgBenchmarkKey;
    benchmarkLabel: string;
    benchmarkSymbolUsed: string;
    timeframe: RrgTimeframe;
    window: number;
    totalAvailableFrames: number;
    cohort: RrgCohort | null;
    sectorFilter: string | null;
    skippedTickers: string[];
    fallbackSource: string | null;
  };
  frames: RrgFrame[];
  transitions: RrgTransitionEvent[];
  edgeStats: RrgEdgeRow[];
  sectorSignals: Record<string, SectorSignalSummary>;
}

// --- Price Series Cache (keyed by symbol + interval) ---
const PRICE_CACHE_TTL_MS = 15 * 60 * 1000;
const priceSeriesCache = new Map<string, { fetchedAt: number; quotes: QuotePoint[] }>();
const sectorCompositeCache = new Map<
  string,
  {
    fetchedAt: number;
    dates: string[];
    times: number[];
    sectorSeries: Record<string, number[]>;
  }
>();

const FETCH_TIMEOUT_MS = 9000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Yahoo Finance fetch timed out')), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer!);
  }
}

export function normalizeRrgSectorName(raw: string | null | undefined): string {
  if (!raw) return '';
  const clean = raw.trim();
  if (RRG_SECTOR_CONSTITUENTS[clean]) return clean;

  const lower = clean.toLowerCase();
  const aliasMap: Array<[string[], string]> = [
    [['financial', 'finance', 'bank', 'nbfc', 'insurance', 'fintech'], 'Financial Services'],
    [['it', 'information tech', 'technology', 'software', 'electronic tech', 'tech services'], 'IT'],
    [['auto', 'automobile', 'motor', 'tyre', 'ev'], 'Auto'],
    [['metal', 'mining', 'steel', 'mineral', 'non-energy mineral', 'aluminium', 'copper'], 'Metals'],
    [['energy', 'oil', 'gas', 'power', 'utilit', 'petroleum', 'coal'], 'Energy'],
    [['health', 'pharma', 'hospital', 'biotech', 'diagnostic', 'medical'], 'Healthcare'],
    [['capital goods', 'defence', 'defense', 'electrical', 'producer manufacturing', 'machinery', 'engineering'], 'Capital Goods'],
    [['infra', 'cement', 'telecom', 'port', 'realty', 'real estate', 'construction', 'transport', 'logistics', 'commercial services'], 'Infrastructure'],
    [['consumer', 'fmcg', 'retail', 'textile', 'apparel', 'media', 'hotel', 'leisure', 'food', 'beverage', 'durable'], 'Consumer'],
    [['chemical', 'fertiliz', 'agro', 'process industr', 'plastic', 'petrochem', 'paint'], 'Chemicals'],
    [['industrial', 'manufacturing', 'pipe', 'bearing', 'abrasive', 'casting', 'forging'], 'Industrial']
  ];

  for (const [keywords, canonical] of aliasMap) {
    if (keywords.some((kw) => lower.includes(kw))) {
      return canonical;
    }
  }
  return clean;
}

export function formatIsoDate(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatIsoWeek(d: Date): string {
  const year = d.getFullYear();
  const firstDayOfYear = new Date(year, 0, 1);
  const pastDaysOfYear = (d.getTime() - firstDayOfYear.getTime()) / 86400000;
  const weekNum = Math.max(1, Math.min(53, Math.ceil((pastDaysOfYear + firstDayOfYear.getDay() + 1) / 7)));
  return `${year}-W${String(weekNum).padStart(2, '0')}`;
}

export function classifyQuadrant(rs: number, mom: number): RrgQuadrant {
  if (rs >= 100 && mom >= 0) return 'Leading';
  if (rs < 100 && mom >= 0) return 'Improving';
  if (rs < 100 && mom < 0) return 'Lagging';
  return 'Weakening';
}

export function headingToArrow(heading: number): string {
  if (heading >= 22.5 && heading < 67.5) return '↗';
  if (heading >= 67.5 && heading < 112.5) return '↑';
  if (heading >= 112.5 && heading < 157.5) return '↖';
  if (heading >= 157.5 && heading < 202.5) return '←';
  if (heading >= 202.5 && heading < 247.5) return '↙';
  if (heading >= 247.5 && heading < 292.5) return '↓';
  if (heading >= 292.5 && heading < 337.5) return '↘';
  return '→';
}

export function classifyTransitionSignal(
  fromQuad: RrgQuadrant,
  toQuad: RrgQuadrant
): { signalType: RrgTransitionEvent['signalType']; isClockwise: boolean } {
  if (fromQuad === 'Improving' && toQuad === 'Leading') {
    return { signalType: 'BREAKOUT', isClockwise: true };
  }
  if (fromQuad === 'Lagging' && toQuad === 'Improving') {
    return { signalType: 'RECOVERY', isClockwise: true };
  }
  if (fromQuad === 'Leading' && toQuad === 'Weakening') {
    return { signalType: 'COOLING', isClockwise: true };
  }
  if (fromQuad === 'Weakening' && toQuad === 'Lagging') {
    return { signalType: 'BREAKDOWN', isClockwise: true };
  }
  if (fromQuad === 'Lagging' && toQuad === 'Leading') {
    return { signalType: 'DIRECT_SURGE', isClockwise: true };
  }
  return { signalType: 'REVERSAL', isClockwise: false };
}

export function isHeadingClockwise(quad: RrgQuadrant, heading: number): boolean {
  // Standard RRG clockwise flow:
  // Lagging (bottom-left) -> up/right (20..120 deg) toward Improving
  // Improving (top-left) -> right/up-right (330..360 or 0..85 deg) toward Leading
  // Leading (top-right) -> up-right/east/southeast (0..85 or 300..360 deg)
  // Weakening (bottom-right) -> south/southwest (180..300 deg)
  if (quad === 'Improving') return heading <= 95 || heading >= 330;
  if (quad === 'Leading') return heading <= 95 || heading >= 315;
  if (quad === 'Lagging') return heading >= 15 && heading <= 135;
  return heading >= 180 && heading <= 315;
}

export function isSweetSpotItem(
  quad: RrgQuadrant,
  heading: number,
  velocity: number,
  acceleration: number,
  weeksInQuadrant: number,
  jdkRs: number,
  jdkMom: number
): boolean {
  // Classic Julius de Kempenaer Sweet Spot:
  // 1) In Improving heading Northeast/East toward Leading (0..90 deg or 340..360 deg)
  // 2) Or fresh Leading (<= 5 bars in Leading) still accelerating Northeast (0..90 deg)
  // 3) Meaningful velocity (>= 0.20)
  const bullishHeading = (heading >= 0 && heading <= 95) || heading >= 340;
  if (!bullishHeading || velocity < 0.12) return false;
  if (quad === 'Improving') {
    return jdkMom >= 0 && (acceleration >= -0.2 || velocity >= 0.3);
  }
  if (quad === 'Leading') {
    return weeksInQuadrant <= 6 && jdkRs >= 100 && jdkMom >= 0 && acceleration >= -0.15;
  }
  return false;
}

export async function fetchCachedQuotes(
  yfSymbol: string,
  timeframe: RrgTimeframe,
  forceRefresh = false
): Promise<QuotePoint[]> {
  const interval = timeframe === 'weekly' ? '1wk' : '1d';
  const cacheKey = `${yfSymbol}::${interval}`;
  const now = Date.now();
  const cached = priceSeriesCache.get(cacheKey);
  if (!forceRefresh && cached && now - cached.fetchedAt < PRICE_CACHE_TTL_MS && cached.quotes.length >= 15) {
    return cached.quotes;
  }

  const lookbackDays = timeframe === 'weekly' ? 460 : 210;
  const startDate = new Date(now - lookbackDays * 86400000);

  try {
    const res: any = await withTimeout(
      yahooFinance.chart(yfSymbol, { period1: startDate, interval }, { validateResult: false }),
      FETCH_TIMEOUT_MS
    );
    const rawQuotes = (res?.quotes || []).filter((q: any) => q && q.close && q.close > 0 && q.date);
    const dedupMap = new Map<string, QuotePoint>();
    for (const q of rawQuotes) {
      const dObj = new Date(q.date);
      const dateStr = formatIsoDate(dObj);
      dedupMap.set(dateStr, {
        time: dObj.getTime(),
        date: dateStr,
        close: Number(q.close)
      });
    }
    const quotes = Array.from(dedupMap.values()).sort((a, b) => a.time - b.time);
    if (quotes.length >= 15) {
      priceSeriesCache.set(cacheKey, { fetchedAt: now, quotes });
      return quotes;
    }
  } catch {
    // Return stale cache if available
    if (cached && cached.quotes.length >= 15) {
      return cached.quotes;
    }
  }
  return cached?.quotes || [];
}

function alignSeriesToTimeline(
  quotes: QuotePoint[],
  targetTimes: number[],
  toleranceMs: number
): number[] {
  if (!quotes.length) return [];
  const baseClose = quotes[0].close;
  if (!baseClose || baseClose <= 0) return [];

  const result: number[] = [];
  let qPtr = 0;
  let lastValid = quotes[0].close;

  for (let i = 0; i < targetTimes.length; i++) {
    const t = targetTimes[i];
    while (qPtr + 1 < quotes.length && quotes[qPtr + 1].time <= t + toleranceMs) {
      qPtr++;
    }
    if (quotes[qPtr].time <= t + toleranceMs) {
      lastValid = quotes[qPtr].close;
    }
    result.push((lastValid / baseClose) * 100);
  }
  return result;
}

async function getSectorCompositeMatrix(
  timeframe: RrgTimeframe,
  forceRefresh = false
): Promise<{
  dates: string[];
  times: number[];
  sectorSeries: Record<string, number[]>;
}> {
  const now = Date.now();
  const cached = sectorCompositeCache.get(timeframe);
  if (!forceRefresh && cached && now - cached.fetchedAt < PRICE_CACHE_TTL_MS && cached.dates.length >= 25) {
    return { dates: cached.dates, times: cached.times, sectorSeries: cached.sectorSeries };
  }

  // Use ^NSEI timeline as canonical NSE calendar anchor
  const anchorQuotes = await fetchCachedQuotes('^NSEI', timeframe, forceRefresh);
  if (anchorQuotes.length < 20) {
    if (cached) return { dates: cached.dates, times: cached.times, sectorSeries: cached.sectorSeries };
    return { dates: [], times: [], sectorSeries: {} };
  }

  const dates = anchorQuotes.map((q) => q.date);
  const times = anchorQuotes.map((q) => q.time);
  const toleranceMs = timeframe === 'weekly' ? 4 * 86400000 : 1 * 86400000;

  // Deduplicate constituent symbols across sectors and fetch in parallel batches
  const allUniqueSymbols = Array.from(new Set(Object.values(RRG_SECTOR_CONSTITUENTS).flat()));
  const symbolQuotesMap = new Map<string, QuotePoint[]>();

  const BATCH_SIZE = 12;
  for (let i = 0; i < allUniqueSymbols.length; i += BATCH_SIZE) {
    const batch = allUniqueSymbols.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (sym) => {
        const quotes = await fetchCachedQuotes(sym, timeframe, forceRefresh);
        if (quotes.length >= 15) {
          symbolQuotesMap.set(sym, quotes);
        }
      })
    );
  }

  const sectorSeries: Record<string, number[]> = {};
  for (const [sector, symbols] of Object.entries(RRG_SECTOR_CONSTITUENTS)) {
    const alignedList: number[][] = [];
    for (const sym of symbols) {
      const q = symbolQuotesMap.get(sym);
      if (q && q.length >= 15) {
        const aligned = alignSeriesToTimeline(q, times, toleranceMs);
        if (aligned.length === times.length) alignedList.push(aligned);
      }
    }

    const closes: number[] = [];
    let prevVal = 100;
    for (let i = 0; i < times.length; i++) {
      if (alignedList.length === 0) {
        closes.push(prevVal);
        continue;
      }
      let sum = 0;
      for (const arr of alignedList) sum += arr[i];
      const val = sum / alignedList.length;
      prevVal = val;
      closes.push(val);
    }
    sectorSeries[sector] = closes;
  }

  sectorCompositeCache.set(timeframe, {
    fetchedAt: now,
    dates,
    times,
    sectorSeries
  });

  return { dates, times, sectorSeries };
}

async function resolveBenchmarkSeries(
  benchmark: RrgBenchmarkKey,
  timeframe: RrgTimeframe,
  times: number[],
  sectorSeries: Record<string, number[]>,
  parentSectorName: string | null,
  forceRefresh = false
): Promise<{ closes: number[]; label: string; symbolUsed: string }> {
  const toleranceMs = timeframe === 'weekly' ? 4 * 86400000 : 1 * 86400000;

  if (benchmark === 'parent_sector' && parentSectorName) {
    const canonical = normalizeRrgSectorName(parentSectorName);
    if (sectorSeries[canonical] && sectorSeries[canonical].length === times.length) {
      return {
        closes: sectorSeries[canonical],
        label: `${canonical} Index`,
        symbolUsed: `SECTOR:${canonical}`
      };
    }
  }

  if (benchmark === 'market_median') {
    const allSectorArrays = Object.values(sectorSeries).filter((arr) => arr.length === times.length);
    if (allSectorArrays.length > 0) {
      const medianCloses: number[] = [];
      for (let i = 0; i < times.length; i++) {
        const vals = allSectorArrays.map((arr) => arr[i]).sort((a, b) => a - b);
        const mid = Math.floor(vals.length / 2);
        const med = vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
        medianCloses.push(med || 100);
      }
      return {
        closes: medianCloses,
        label: RRG_BENCHMARK_META.market_median.label,
        symbolUsed: 'EQUAL_WEIGHT_MEDIAN'
      };
    }
  }

  const meta =
    benchmark !== 'parent_sector'
      ? RRG_BENCHMARK_META[benchmark] || RRG_BENCHMARK_META.nifty_50
      : RRG_BENCHMARK_META.nifty_50;

  for (const sym of meta.symbols) {
    const quotes = await fetchCachedQuotes(sym, timeframe, forceRefresh);
    if (quotes.length >= 20) {
      const aligned = alignSeriesToTimeline(quotes, times, toleranceMs);
      if (aligned.length === times.length) {
        return {
          closes: aligned,
          label: meta.label,
          symbolUsed: sym
        };
      }
    }
  }

  // Final safety fallback to Nifty 50 or flat 100
  const fallbackNifty = await fetchCachedQuotes('^NSEI', timeframe, forceRefresh);
  if (fallbackNifty.length >= 20) {
    return {
      closes: alignSeriesToTimeline(fallbackNifty, times, toleranceMs),
      label: 'Nifty 50 (Fallback)',
      symbolUsed: '^NSEI'
    };
  }
  return {
    closes: times.map(() => 100),
    label: meta.label,
    symbolUsed: 'FALLBACK_100'
  };
}

export function buildSectorSignalMap(
  universeStocks: any[],
  epPicks: any[],
  bullSnortPicks: any[]
): {
  sectorSignals: Record<string, SectorSignalSummary>;
  tickerBadgeMap: Map<string, { badges: ('EP' | 'BS' | 'SCR')[]; sector: string; close: number | null; perf_w: number | null; perf_m: number | null; epScore: number | null; bsScore: number | null }>;
} {
  const sectorSignals: Record<string, SectorSignalSummary> = {};
  for (const sector of Object.keys(RRG_SECTOR_CONSTITUENTS)) {
    sectorSignals[sector] = {
      sector,
      epCount: 0,
      bullSnortCount: 0,
      screenerCount: 0,
      breadthAdv: 0,
      breadthDec: 0,
      totalUniverse: 0,
      epTickers: [],
      bullSnortTickers: [],
      screenerTickers: [],
      topStocks: []
    };
  }

  const tickerBadgeMap = new Map<
    string,
    {
      badges: ('EP' | 'BS' | 'SCR')[];
      sector: string;
      close: number | null;
      perf_w: number | null;
      perf_m: number | null;
      epScore: number | null;
      bsScore: number | null;
    }
  >();

  const ensureTicker = (sym: string, rawSector?: string) => {
    const clean = sym.replace(/^NSE:/i, '').replace(/^BSE:/i, '').replace(/\.NS$/i, '').trim().toUpperCase();
    if (!clean) return null;
    let entry = tickerBadgeMap.get(clean);
    if (!entry) {
      entry = {
        badges: [],
        sector: normalizeRrgSectorName(rawSector),
        close: null,
        perf_w: null,
        perf_m: null,
        epScore: null,
        bsScore: null
      };
      tickerBadgeMap.set(clean, entry);
    } else if (!entry.sector && rawSector) {
      entry.sector = normalizeRrgSectorName(rawSector);
    }
    return { clean, entry };
  };

  // 1. Universe / Screener stocks
  for (const s of universeStocks || []) {
    const sym = String(s.clean_ticker || s.ticker || s.symbol || '').trim();
    const res = ensureTicker(sym, s.sector);
    if (!res) continue;
    const { clean, entry } = res;
    if (s.close != null) entry.close = Number(s.close);
    if (s.perf_w != null) entry.perf_w = Number(s.perf_w);
    if (s.perf_m != null) entry.perf_m = Number(s.perf_m);

    const secObj = sectorSignals[entry.sector];
    if (secObj) {
      secObj.totalUniverse++;
      const chg = Number(s.change ?? s.perf_d ?? s.perf_w ?? 0);
      if (chg >= 0) secObj.breadthAdv++;
      else secObj.breadthDec++;
    }

    // Screener momentum leader qualification (matches app's bullish trend structure)
    const close = Number(s.close || 0);
    const sma21 = Number(s.SMA21 || s.ema21 || 0);
    const sma50 = Number(s.SMA50 || s.sma50 || 0);
    const perfM = Number(s.perf_m ?? 0);
    const isScreenerLeader = close > 0 && sma21 > 0 && sma50 > 0 && close >= sma21 && sma21 >= sma50 && perfM > 0;
    if (isScreenerLeader) {
      if (!entry.badges.includes('SCR')) entry.badges.push('SCR');
      if (secObj && !secObj.screenerTickers.includes(clean)) {
        secObj.screenerTickers.push(clean);
        secObj.screenerCount++;
      }
    }
  }

  // 2. Active EP signals / leaders (most recent 45 days or active winners)
  const epCutoff = new Date(Date.now() - 45 * 86400000).toISOString().split('T')[0];
  for (const ep of epPicks || []) {
    const sym = String(ep.symbol || ep.ticker || '').trim();
    const scanDate = String(ep.scan_date || ep.featureDate || ep.date || '');
    const isRecentOrActive =
      Boolean(ep.is_active_leader) ||
      ep.status === 'ACTIVE' ||
      ep.status === 'TRIGGERED' ||
      (scanDate && scanDate >= epCutoff);
    if (!isRecentOrActive) continue;

    const res = ensureTicker(sym, ep.sector);
    if (!res) continue;
    const { clean, entry } = res;
    if (!entry.badges.includes('EP')) entry.badges.push('EP');
    const score = Number(ep.winner_score ?? ep.ep_score ?? ep.epScore ?? 0) || null;
    if (score && (!entry.epScore || score > entry.epScore)) entry.epScore = score;
    if (entry.close == null && ep.current_price != null) entry.close = Number(ep.current_price);

    const secObj = sectorSignals[entry.sector];
    if (secObj && !secObj.epTickers.includes(clean)) {
      secObj.epTickers.push(clean);
      secObj.epCount++;
    }
  }

  // 3. Active Bull Snort signals / leaders
  const bsCutoff = new Date(Date.now() - 45 * 86400000).toISOString().split('T')[0];
  for (const bs of bullSnortPicks || []) {
    const sym = String(bs.symbol || bs.ticker || '').trim();
    const scanDate = String(bs.scan_date || bs.date || '');
    const isRecentOrActive = Boolean(bs.is_active_leader) || (scanDate && scanDate >= bsCutoff);
    if (!isRecentOrActive) continue;

    const res = ensureTicker(sym, bs.sector);
    if (!res) continue;
    const { clean, entry } = res;
    if (!entry.badges.includes('BS')) entry.badges.push('BS');
    const score = Number(bs.winner_score ?? bs.final_score ?? 0) || null;
    if (score && (!entry.bsScore || score > entry.bsScore)) entry.bsScore = score;
    if (entry.close == null && bs.current_price != null) entry.close = Number(bs.current_price);

    const secObj = sectorSignals[entry.sector];
    if (secObj && !secObj.bullSnortTickers.includes(clean)) {
      secObj.bullSnortTickers.push(clean);
      secObj.bullSnortCount++;
    }
  }

  // 4. Populate topStocks per canonical sector (prioritizing EP + BS + SCR convergence, then 1M perf)
  for (const [sector, secObj] of Object.entries(sectorSignals)) {
    const candidates: ConvergenceTicker[] = [];
    for (const [ticker, info] of tickerBadgeMap.entries()) {
      if (info.sector === sector) {
        candidates.push({
          ticker,
          sector,
          close: info.close,
          perf_w: info.perf_w,
          perf_m: info.perf_m,
          badges: info.badges,
          epScore: info.epScore,
          bsScore: info.bsScore
        });
      }
    }
    // Also ensure canonical constituents are represented even if universe is sparse
    const existingSet = new Set(candidates.map((c) => c.ticker));
    for (const yfSym of RRG_SECTOR_CONSTITUENTS[sector] || []) {
      const clean = yfSym.replace(/\.NS$/i, '');
      if (!existingSet.has(clean)) {
        const info = tickerBadgeMap.get(clean);
        candidates.push({
          ticker: clean,
          sector,
          close: info?.close ?? null,
          perf_w: info?.perf_w ?? null,
          perf_m: info?.perf_m ?? null,
          badges: info?.badges ?? [],
          epScore: info?.epScore ?? null,
          bsScore: info?.bsScore ?? null
        });
      }
    }

    candidates.sort((a, b) => {
      const weight = (c: ConvergenceTicker) =>
        (c.badges.includes('EP') ? 30 : 0) +
        (c.badges.includes('BS') ? 25 : 0) +
        (c.badges.includes('SCR') ? 10 : 0) +
        Math.max(-20, Math.min(40, c.perf_m ?? 0));
      return weight(b) - weight(a);
    });
    secObj.topStocks = candidates.slice(0, 15);
  }

  return { sectorSignals, tickerBadgeMap };
}

interface SeriesEntry {
  id: string;
  name: string;
  sector: string;
  isStock: boolean;
  closes: number[];
  rawCloses?: number[];
}

function computeFramesAndAnalytics(params: {
  entries: SeriesEntry[];
  dates: string[];
  benchCloses: number[];
  timeframe: RrgTimeframe;
  windowSize: number;
  sectorSignals: Record<string, SectorSignalSummary>;
  tickerBadgeMap: Map<string, any>;
}): {
  allFrames: RrgFrame[];
  slicedFrames: RrgFrame[];
  transitions: RrgTransitionEvent[];
  edgeStats: RrgEdgeRow[];
} {
  const { entries, dates, benchCloses, timeframe, windowSize, sectorSignals, tickerBadgeMap } = params;
  const N = timeframe === 'weekly' ? 10 : 14;
  const startBar = N + 2;

  if (dates.length <= startBar || entries.length === 0) {
    return { allFrames: [], slicedFrames: [], transitions: [], edgeStats: [] };
  }

  // First pass: compute raw JdK coordinates for every entry across all valid bars
  const perEntryPoints: Record<
    string,
    Array<{
      barIdx: number;
      date: string;
      key: string;
      jdk_rs: number;
      jdk_rs_momentum: number;
      quadrant: RrgQuadrant;
      score: number;
      velocity: number;
      acceleration: number;
      heading: number;
      headingArrow: string;
      weeksInQuadrant: number;
      isClockwise: boolean;
      isSweetSpot: boolean;
      ret1: number | null;
      ret4: number | null;
      alpha4: number | null;
    }>
  > = {};

  const barKeys: Array<{ barIdx: number; key: string; week: string; label: string; date: string }> = [];
  const seenKeys = new Map<string, number>();

  for (let t = startBar; t < dates.length; t++) {
    const dStr = dates[t];
    const dObj = new Date(`${dStr}T15:30:00+05:30`);
    const weekStr = formatIsoWeek(dObj);
    const key = timeframe === 'weekly' ? weekStr : dStr;
    const label = timeframe === 'weekly' ? weekStr : dStr;

    if (seenKeys.has(key)) {
      const existingIdx = seenKeys.get(key)!;
      barKeys[existingIdx] = { barIdx: t, key, week: weekStr, label, date: dStr };
    } else {
      seenKeys.set(key, barKeys.length);
      barKeys.push({ barIdx: t, key, week: weekStr, label, date: dStr });
    }
  }

  const alphaRatio = timeframe === 'weekly' ? 0.35 : 0.28;
  const alphaMom = timeframe === 'weekly' ? 0.4 : 0.32;

  for (const entry of entries) {
    // Precompute EMA-smoothed JdK RS-Ratio and RS-Momentum across all bars t >= N
    // so rotation trails arc smoothly clockwise without 1-bar whipsaw noise.
    const smoothRsByBar = new Array<number>(dates.length).fill(100);
    const smoothMomByBar = new Array<number>(dates.length).fill(0);
    let emaRs = 100;
    let emaMom = 0;
    let initializedRs = false;
    let initializedMom = false;

    for (let t = N; t < dates.length; t++) {
      const rsWindow: number[] = [];
      for (let k = t - N; k <= t; k++) {
        const b = benchCloses[k] || 100;
        rsWindow.push((entry.closes[k] / b) * 100);
      }
      const curRawRs = rsWindow[rsWindow.length - 1];
      const meanRs = rsWindow.reduce((a, b) => a + b, 0) / rsWindow.length;
      const variance = rsWindow.reduce((a, b) => a + (b - meanRs) * (b - meanRs), 0) / rsWindow.length;
      const stdDev = Math.sqrt(variance) || 1.0;
      const rawRsRatio = 100 + ((curRawRs - meanRs) / stdDev) * 1.5;

      if (!initializedRs) {
        emaRs = rawRsRatio;
        initializedRs = true;
      } else {
        emaRs = emaRs * (1 - alphaRatio) + rawRsRatio * alphaRatio;
      }
      smoothRsByBar[t] = emaRs;

      if (t > N) {
        const rawMom = (smoothRsByBar[t] - smoothRsByBar[t - 1]) * 2.2;
        if (!initializedMom) {
          emaMom = rawMom;
          initializedMom = true;
        } else {
          emaMom = emaMom * (1 - alphaMom) + rawMom * alphaMom;
        }
        smoothMomByBar[t] = emaMom;
      }
    }

    const pts: (typeof perEntryPoints)[string] = [];
    let prevRs = 100;
    let prevMom = 0;
    let prevVel = 0;
    let prevQuad: RrgQuadrant | null = null;
    let quadStreak = 0;

    for (let idx = 0; idx < barKeys.length; idx++) {
      const { barIdx: t, key, date } = barKeys[idx];

      const rsRatio = smoothRsByBar[t];
      const rsMomentum = smoothMomByBar[t];

      const jdk_rs = Number(rsRatio.toFixed(2));
      const jdk_rs_momentum = Number(rsMomentum.toFixed(2));
      const quadrant = classifyQuadrant(jdk_rs, jdk_rs_momentum);
      const score = Math.round(Math.min(99, Math.max(30, 50 + (jdk_rs - 100) * 10 + jdk_rs_momentum * 15)));

      let velocity = 0;
      let heading = 0;
      let acceleration = 0;
      if (idx > 0) {
        const dx = jdk_rs - prevRs;
        const dy = jdk_rs_momentum - prevMom;
        velocity = Number(Math.sqrt(dx * dx + dy * dy).toFixed(2));
        heading = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360);
        acceleration = idx > 1 ? Number((velocity - prevVel).toFixed(2)) : 0;
      }

      if (prevQuad === quadrant) quadStreak++;
      else quadStreak = 1;

      const ret1 =
        t >= 1 && entry.closes[t - 1] > 0
          ? Number((((entry.closes[t] - entry.closes[t - 1]) / entry.closes[t - 1]) * 100).toFixed(2))
          : null;
      const look4 = timeframe === 'weekly' ? 4 : 5;
      const ret4 =
        t >= look4 && entry.closes[t - look4] > 0
          ? Number((((entry.closes[t] - entry.closes[t - look4]) / entry.closes[t - look4]) * 100).toFixed(2))
          : null;
      const benchRet4 =
        t >= look4 && benchCloses[t - look4] > 0
          ? ((benchCloses[t] - benchCloses[t - look4]) / benchCloses[t - look4]) * 100
          : null;
      const alpha4 = ret4 !== null && benchRet4 !== null ? Number((ret4 - benchRet4).toFixed(2)) : null;

      const isClockwise = idx > 0 ? isHeadingClockwise(quadrant, heading) : false;
      const isSweetSpot =
        idx > 0
          ? isSweetSpotItem(quadrant, heading, velocity, acceleration, quadStreak, jdk_rs, jdk_rs_momentum)
          : false;

      pts.push({
        barIdx: t,
        date,
        key,
        jdk_rs,
        jdk_rs_momentum,
        quadrant,
        score,
        velocity,
        acceleration,
        heading,
        headingArrow: idx > 0 ? headingToArrow(heading) : '→',
        weeksInQuadrant: quadStreak,
        isClockwise,
        isSweetSpot,
        ret1,
        ret4,
        alpha4
      });

      prevRs = jdk_rs;
      prevMom = jdk_rs_momentum;
      prevVel = velocity;
      prevQuad = quadrant;
    }

    perEntryPoints[entry.id] = pts;
  }

  // Assemble chronological frames
  const allFrames: RrgFrame[] = barKeys.map((bk, frameIdx) => {
    const items: RrgFrameItem[] = [];
    const sectorsCompat: RrgFrame['sectors'] = [];
    const snapshot: RrgFrame['snapshot'] = {};

    for (const entry of entries) {
      const pt = perEntryPoints[entry.id]?.[frameIdx];
      if (!pt) continue;

      const sigSummary = !entry.isStock ? sectorSignals[entry.sector] : null;
      const tickerInfo = entry.isStock ? tickerBadgeMap.get(entry.id) : null;
      const rawClose = entry.rawCloses ? entry.rawCloses[bk.barIdx] : tickerInfo?.close ?? null;

      const item: RrgFrameItem = {
        id: entry.id,
        name: entry.name,
        sector: entry.sector,
        isStock: entry.isStock,
        jdk_rs: pt.jdk_rs,
        jdk_rs_momentum: pt.jdk_rs_momentum,
        score: pt.score,
        quadrant: pt.quadrant,
        velocity: pt.velocity,
        acceleration: pt.acceleration,
        heading: pt.heading,
        headingArrow: pt.headingArrow,
        weeksInQuadrant: pt.weeksInQuadrant,
        isClockwise: pt.isClockwise,
        isSweetSpot: pt.isSweetSpot,
        ret1: pt.ret1,
        ret4: pt.ret4,
        alpha4: pt.alpha4,
        epCount: sigSummary ? sigSummary.epCount : tickerInfo?.badges.includes('EP') ? 1 : 0,
        bullSnortCount: sigSummary ? sigSummary.bullSnortCount : tickerInfo?.badges.includes('BS') ? 1 : 0,
        screenerCount: sigSummary ? sigSummary.screenerCount : tickerInfo?.badges.includes('SCR') ? 1 : 0,
        breadthAdv: sigSummary?.breadthAdv ?? 0,
        breadthDec: sigSummary?.breadthDec ?? 0,
        badges: tickerInfo?.badges ?? [],
        close: rawClose != null ? Number(Number(rawClose).toFixed(2)) : null
      };

      items.push(item);
      sectorsCompat.push({
        sector: entry.name,
        jdk_rs: pt.jdk_rs,
        jdk_rs_momentum: pt.jdk_rs_momentum,
        score: pt.score,
        quadrant: pt.quadrant,
        isStock: entry.isStock
      });
      snapshot[entry.name] = {
        rs_ratio: pt.jdk_rs,
        rs_momentum: Number((pt.jdk_rs_momentum + 100).toFixed(2)),
        quadrant: pt.quadrant
      };
    }

    return {
      key: bk.key,
      week: bk.week,
      label: bk.label,
      date: bk.date,
      sectors: sectorsCompat,
      items,
      snapshot
    };
  });

  // Compute empirical forward-return Historical Edge across ALL available historical frames
  const horizonsDef =
    timeframe === 'weekly'
      ? [
          { label: '1W', bars: 1 },
          { label: '4W', bars: 4 },
          { label: '8W', bars: 8 }
        ]
      : [
          { label: '5D', bars: 5 },
          { label: '10D', bars: 10 },
          { label: '20D', bars: 20 }
        ];

  const canonicalTransitions: Array<{ fromQuad: RrgQuadrant; toQuad: RrgQuadrant; signalType: string }> = [
    { fromQuad: 'Lagging', toQuad: 'Improving', signalType: 'RECOVERY' },
    { fromQuad: 'Improving', toQuad: 'Leading', signalType: 'BREAKOUT' },
    { fromQuad: 'Leading', toQuad: 'Weakening', signalType: 'COOLING' },
    { fromQuad: 'Weakening', toQuad: 'Lagging', signalType: 'BREAKDOWN' }
  ];

  const edgeBuckets = new Map<
    string,
    {
      fromQuad: RrgQuadrant;
      toQuad: RrgQuadrant;
      signalType: string;
      sampleCount: number;
      horizonData: Map<number, { returns: number[]; alphas: number[] }>;
    }
  >();

  for (const ct of canonicalTransitions) {
    const k = `${ct.fromQuad}->${ct.toQuad}`;
    const hMap = new Map<number, { returns: number[]; alphas: number[] }>();
    for (const h of horizonsDef) hMap.set(h.bars, { returns: [], alphas: [] });
    edgeBuckets.set(k, {
      fromQuad: ct.fromQuad,
      toQuad: ct.toQuad,
      signalType: ct.signalType,
      sampleCount: 0,
      horizonData: hMap
    });
  }

  for (const entry of entries) {
    const pts = perEntryPoints[entry.id] || [];
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      if (prev.quadrant === cur.quadrant) continue;

      const bucketKey = `${prev.quadrant}->${cur.quadrant}`;
      const bucket = edgeBuckets.get(bucketKey);
      if (!bucket) continue;

      bucket.sampleCount++;
      const barIdx = cur.barIdx;
      const entryPrice = entry.closes[barIdx];
      const benchEntry = benchCloses[barIdx];
      if (!entryPrice || entryPrice <= 0 || !benchEntry || benchEntry <= 0) continue;

      for (const h of horizonsDef) {
        const futureIdx = barIdx + h.bars;
        if (futureIdx < entry.closes.length && futureIdx < benchCloses.length) {
          const futPrice = entry.closes[futureIdx];
          const futBench = benchCloses[futureIdx];
          if (futPrice > 0 && futBench > 0) {
            const ret = ((futPrice - entryPrice) / entryPrice) * 100;
            const benchRet = ((futBench - benchEntry) / benchEntry) * 100;
            const alpha = ret - benchRet;
            const hStore = bucket.horizonData.get(h.bars)!;
            hStore.returns.push(ret);
            hStore.alphas.push(alpha);
          }
        }
      }
    }
  }

  const edgeStats: RrgEdgeRow[] = canonicalTransitions.map((ct) => {
    const bucket = edgeBuckets.get(`${ct.fromQuad}->${ct.toQuad}`)!;
    return {
      transition: `${ct.fromQuad} → ${ct.toQuad}`,
      fromQuad: ct.fromQuad,
      toQuad: ct.toQuad,
      signalType: ct.signalType,
      sampleCount: bucket.sampleCount,
      horizons: horizonsDef.map((h) => {
        const hStore = bucket.horizonData.get(h.bars)!;
        const n = hStore.returns.length;
        if (n === 0) {
          return { label: h.label, bars: h.bars, samples: 0, winRate: null, avgReturn: null, avgAlpha: null };
        }
        const wins = hStore.returns.filter((r) => r > 0).length;
        const avgRet = hStore.returns.reduce((a, b) => a + b, 0) / n;
        const avgAlpha = hStore.alphas.reduce((a, b) => a + b, 0) / n;
        return {
          label: h.label,
          bars: h.bars,
          samples: n,
          winRate: Number(((wins / n) * 100).toFixed(1)),
          avgReturn: Number(avgRet.toFixed(2)),
          avgAlpha: Number(avgAlpha.toFixed(2))
        };
      })
    };
  });

  // Slice frames to requested window
  const slicedFrames = allFrames.slice(-Math.max(4, windowSize));

  // Build transitions within the sliced window (indexed relative to slicedFrames)
  const transitions: RrgTransitionEvent[] = [];
  for (const entry of entries) {
    let prevQuad: RrgQuadrant | null = null;
    for (let fIdx = 0; fIdx < slicedFrames.length; fIdx++) {
      const f = slicedFrames[fIdx];
      const item = f.items.find((it) => it.id === entry.id);
      if (!item) continue;
      if (prevQuad && prevQuad !== item.quadrant) {
        const { signalType, isClockwise } = classifyTransitionSignal(prevQuad, item.quadrant);
        transitions.push({
          frameIdx: fIdx,
          key: f.key,
          week: f.week,
          date: f.date,
          id: item.id,
          name: item.name,
          sector: item.sector,
          fromQuad: prevQuad,
          toQuad: item.quadrant,
          signalType,
          isClockwise,
          velocity: item.velocity,
          jdk_rs: item.jdk_rs,
          jdk_rs_momentum: item.jdk_rs_momentum
        });
      }
      prevQuad = item.quadrant;
    }
  }

  // Sort transitions newest first, then highest velocity
  transitions.sort((a, b) => {
    if (b.frameIdx !== a.frameIdx) return b.frameIdx - a.frameIdx;
    return b.velocity - a.velocity;
  });

  return { allFrames, slicedFrames, transitions, edgeStats };
}

export async function computeRrgTerminalData(options: {
  mode: RrgMode;
  benchmark: RrgBenchmarkKey;
  timeframe: RrgTimeframe;
  windowSize: number;
  cohort?: RrgCohort | null;
  sectorFilter?: string | null;
  tickers?: string[];
  universeStocks: any[];
  epPicks: any[];
  bullSnortPicks: any[];
  watchlistTickers: string[];
  mapSymbolForYf: (sym: string) => string;
  forceRefresh?: boolean;
}): Promise<RrgTerminalPayload> {
  const {
    mode,
    benchmark,
    timeframe,
    windowSize,
    cohort = null,
    sectorFilter = null,
    tickers = [],
    universeStocks,
    epPicks,
    bullSnortPicks,
    watchlistTickers,
    mapSymbolForYf,
    forceRefresh = false
  } = options;

  const { sectorSignals, tickerBadgeMap } = buildSectorSignalMap(universeStocks, epPicks, bullSnortPicks);
  const { dates, times, sectorSeries } = await getSectorCompositeMatrix(timeframe, forceRefresh);

  if (dates.length < 20) {
    return {
      success: false,
      meta: {
        mode,
        benchmark,
        benchmarkLabel: 'Nifty 50',
        benchmarkSymbolUsed: '^NSEI',
        timeframe,
        window: windowSize,
        totalAvailableFrames: 0,
        cohort,
        sectorFilter,
        skippedTickers: [],
        fallbackSource: 'UNAVAILABLE'
      },
      frames: [],
      transitions: [],
      edgeStats: [],
      sectorSignals
    };
  }

  const effectiveBenchmark: RrgBenchmarkKey =
    mode === 'sectors' && benchmark === 'parent_sector' ? 'nifty_50' : benchmark;

  const benchData = await resolveBenchmarkSeries(
    effectiveBenchmark,
    timeframe,
    times,
    sectorSeries,
    sectorFilter,
    forceRefresh
  );

  // SECTORS MODE
  if (mode === 'sectors') {
    const entries: SeriesEntry[] = Object.entries(sectorSeries).map(([sector, closes]) => ({
      id: sector,
      name: sector,
      sector,
      isStock: false,
      closes
    }));

    const { allFrames, slicedFrames, transitions, edgeStats } = computeFramesAndAnalytics({
      entries,
      dates,
      benchCloses: benchData.closes,
      timeframe,
      windowSize,
      sectorSignals,
      tickerBadgeMap
    });

    return {
      success: true,
      meta: {
        mode: 'sectors',
        benchmark: effectiveBenchmark,
        benchmarkLabel: benchData.label,
        benchmarkSymbolUsed: benchData.symbolUsed,
        timeframe,
        window: windowSize,
        totalAvailableFrames: allFrames.length,
        cohort: null,
        sectorFilter: null,
        skippedTickers: [],
        fallbackSource: null
      },
      frames: slicedFrames,
      transitions,
      edgeStats,
      sectorSignals
    };
  }

  // STOCKS MODE — build validated cohort tickers (max 25)
  const effectiveCohort: RrgCohort = cohort || (tickers.length > 0 ? 'custom' : sectorFilter ? 'sector' : 'ep');
  let rawTickers: string[] = [];
  let resolvedSectorFilter = sectorFilter ? normalizeRrgSectorName(sectorFilter) : null;

  if (effectiveCohort === 'custom') {
    rawTickers = tickers;
  } else if (effectiveCohort === 'watchlist') {
    rawTickers = watchlistTickers;
  } else if (effectiveCohort === 'ep') {
    const epSorted = [...(epPicks || [])]
      .filter((p) => p && (p.symbol || p.ticker))
      .sort((a, b) => Number(b.winner_score ?? b.ep_score ?? b.epScore ?? 0) - Number(a.winner_score ?? a.ep_score ?? a.epScore ?? 0));
    rawTickers = epSorted.map((p) => String(p.symbol || p.ticker));
  } else if (effectiveCohort === 'bullsnort') {
    const bsSorted = [...(bullSnortPicks || [])]
      .filter((p) => p && (p.symbol || p.ticker))
      .sort((a, b) => Number(b.winner_score ?? b.final_score ?? 0) - Number(a.winner_score ?? a.final_score ?? 0));
    rawTickers = bsSorted.map((p) => String(p.symbol || p.ticker));
  } else if (effectiveCohort === 'sector') {
    if (!resolvedSectorFilter || !RRG_SECTOR_CONSTITUENTS[resolvedSectorFilter]) {
      resolvedSectorFilter = 'Financial Services';
    }
    const secSummary = sectorSignals[resolvedSectorFilter];
    const fromSignals = secSummary ? secSummary.topStocks.map((s) => s.ticker) : [];
    const fromCanonical = (RRG_SECTOR_CONSTITUENTS[resolvedSectorFilter] || []).map((s) => s.replace(/\.NS$/i, ''));
    rawTickers = [...fromSignals, ...fromCanonical];
  }

  const sanitizedTickers = Array.from(
    new Set(
      rawTickers
        .map((t) => t.replace(/^NSE:/i, '').replace(/^BSE:/i, '').replace(/\.NS$/i, '').trim().toUpperCase())
        .filter((t) => /^[A-Z0-9&-]{1,20}$/.test(t))
    )
  ).slice(0, 25);

  if (sanitizedTickers.length === 0) {
    return {
      success: true,
      meta: {
        mode: 'stocks',
        benchmark: effectiveBenchmark,
        benchmarkLabel: benchData.label,
        benchmarkSymbolUsed: benchData.symbolUsed,
        timeframe,
        window: windowSize,
        totalAvailableFrames: 0,
        cohort: effectiveCohort,
        sectorFilter: resolvedSectorFilter,
        skippedTickers: [],
        fallbackSource: null
      },
      frames: [],
      transitions: [],
      edgeStats: [],
      sectorSignals
    };
  }

  const toleranceMs = timeframe === 'weekly' ? 4 * 86400000 : 1 * 86400000;
  const skippedTickers: string[] = [];
  const stockEntries: SeriesEntry[] = [];

  const BATCH_SIZE = 10;
  for (let i = 0; i < sanitizedTickers.length; i += BATCH_SIZE) {
    const batch = sanitizedTickers.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (ticker) => {
        const yfSym = mapSymbolForYf(ticker);
        const quotes = await fetchCachedQuotes(yfSym, timeframe, forceRefresh);
        if (quotes.length < 18) {
          skippedTickers.push(ticker);
          return;
        }
        const alignedNorm = alignSeriesToTimeline(quotes, times, toleranceMs);
        if (alignedNorm.length !== times.length) {
          skippedTickers.push(ticker);
          return;
        }
        // Raw close alignment for tooltip/table display
        const rawCloses: number[] = [];
        let qPtr = 0;
        let lastC = quotes[0].close;
        for (let idx = 0; idx < times.length; idx++) {
          while (qPtr + 1 < quotes.length && quotes[qPtr + 1].time <= times[idx] + toleranceMs) qPtr++;
          if (quotes[qPtr].time <= times[idx] + toleranceMs) lastC = quotes[qPtr].close;
          rawCloses.push(lastC);
        }

        const tInfo = tickerBadgeMap.get(ticker);
        stockEntries.push({
          id: ticker,
          name: ticker,
          sector: tInfo?.sector || resolvedSectorFilter || 'NSE Equity',
          isStock: true,
          closes: alignedNorm,
          rawCloses
        });
      })
    );
  }

  // Keep deterministic order matching sanitizedTickers
  stockEntries.sort((a, b) => sanitizedTickers.indexOf(a.id) - sanitizedTickers.indexOf(b.id));

  const { allFrames, slicedFrames, transitions, edgeStats } = computeFramesAndAnalytics({
    entries: stockEntries,
    dates,
    benchCloses: benchData.closes,
    timeframe,
    windowSize,
    sectorSignals,
    tickerBadgeMap
  });

  return {
    success: true,
    meta: {
      mode: 'stocks',
      benchmark: effectiveBenchmark,
      benchmarkLabel: benchData.label,
      benchmarkSymbolUsed: benchData.symbolUsed,
      timeframe,
      window: windowSize,
      totalAvailableFrames: allFrames.length,
      cohort: effectiveCohort,
      sectorFilter: resolvedSectorFilter,
      skippedTickers,
      fallbackSource: null
    },
    frames: slicedFrames,
    transitions,
    edgeStats,
    sectorSignals
  };
}
