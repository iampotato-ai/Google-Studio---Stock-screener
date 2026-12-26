import fs from 'fs';
import path from 'path';
import yahooFinanceModule from 'yahoo-finance2';
const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance();

// In-memory cache for Nifty 50 ratio to prevent redundant requests
let cachedNiftyRatio: number | null = null;
let lastNiftyFetchTime = 0;
const NIFTY_CACHE_TTL = 3600000; // 1 hour

export type MybSetupStage = 'BREAKOUT' | 'COILING';
export type MybExtensionTier = 'COILING' | 'BUY_ZONE' | 'CONSTRUCTIVE' | 'EXTENDED';
export type MybBreakoutType = 'ATH_BREAKOUT' | 'ATH_COIL' | 'RES_3Y_BREAKOUT';

export interface MybInstrumentMeta {
  type?: string | null;
  subtype?: string | null;
  industry?: string | null;
  name?: string | null;
  description?: string | null;
}

const KNOWN_NON_EQUITY_SYMBOLS = new Set([
  'LOWVOL', 'LOWVOL1', 'SENSEXAXIS', 'NV20', 'NEXT50', 'MULTICAP', 'MIDSMALL',
  'CONSUMAXIS', 'SBINEXT50', 'HDFCSML250', 'MOSMALL250', 'MONIFTY500', 'TOP100CASE',
  'MON100', 'MONQ50', 'MAFANG', 'MASPTOP50', 'MAHKTECH', 'BHARAT22', 'ICICIB22',
  'MOM100', 'MOM50', 'MOM30', 'EVINDIA', 'ABSLLIQUID', 'BFSI', 'CPSEETF', 'TNIDETF',
  'ALPHA', 'EQUAL50', 'MODEFENCE', 'MOCAPITAL', 'MOREALTY', 'MOPSE', 'MOGOLD',
  'MOSILVER', 'MOMENTUM50', 'EMBASSY', 'MINDSPACE', 'BIRET', 'NXST',
  'INDIGRID', 'PGINVIT', 'IRBINVIT', 'NHIT', 'CUBEINVIT', 'SHREMINVIT'
]);

const NON_EQUITY_SYMBOL_PATTERNS: RegExp[] = [
  /BEES$/,
  /(IETF|GETF|SETF|DETF|NETF|BETF|METF|AETF|KETF|ETF)$/,
  /(CASE|REIT|INVIT)$/,
  /LIQUID/,
  /(NIFTY|SENSEX|BSE500|MID150|SML250|SMALL250|NEXT50|LOWVOL)/,
  /^(EBBETF|SBIETF|SETF|NETF|CPSEETF|HDFC(NIFTY|SENSEX|GOLD|SILVER|SML|MID|LIQ|QUAL|VAL|MOM|LOW|GROW|PSU|PVT|IT|PHARMA|AUTO|FMCG|HEALTH|REALTY)|ICICIB22|KOTAK(NIFTY|SENSEX|GOLD|SILVER|BK|IT|PSU|NV20|ALPHA|LOWVOL|MNC|CONS|MID|SML|LIQ)|AXIS(NIFTY|SENSEX|GOLD|SILVER|BNK|IT|HC|TECH|CONS|VAL|BP|IL|LIQ)|ABSL(NIFTY|SENSEX|BAN|NN50|PSE|GOLD|SILVER|LIQ)|MIRAE|MO(NIFTY|SMALL|MID|NEXT|HEALTH|METAL|REALTY|DEFENCE|GOLD|SILVER|QUALITY|VALUE|MOMENTUM)|UTINIFT|UTISEN|UTIBANK|UTISXN|GROWW[A-Z0-9]{2,}|BBETF|SGB|GSEC|SDL\d)/
];

const NON_EQUITY_NAME_RE = /\b(etf|etn|bees|exchange\s+traded|index\s+fund|mutual\s+fund|liquid\s+fund|overnight\s+fund|gilt\s+fund|debt\s+fund|sovereign\s+gold|gold\s+fund|silver\s+fund|fund\s+of\s+funds|reit|invit|infrastructure\s+investment\s+trust|real\s+estate\s+investment\s+trust)\b/i;
const NON_EQUITY_INDEX_NAME_RE = /\b(nifty|sensex|bse)\s+(50|100|200|500|next\s+50|midcap|smallcap|mid|india|bank|it|pharma|auto|fmcg|consumption|alpha|momentum|low\s+vol|value|quality|1d\s+rate)/i;
const NON_EQUITY_INDUSTRY_RE = /investment\s+trusts|mutual\s+funds|exchange\s+traded|real\s+estate\s+investment\s+trusts/i;
const NON_EQUITY_SUBTYPE_RE = /^(etf|etn|mutual|closed-end|reit|trust|fund|bond|index)/i;

/**
 * Returns true if the instrument is an ETF, Mutual Fund, Debt/Liquid Fund, REIT, InvIT,
 * or any non-equity instrument so Multi-Year Breakout Terminal strictly keeps equity stocks only.
 */
export function isMybNonEquityInstrument(symbol: string, meta?: MybInstrumentMeta | null): boolean {
  const clean = String(symbol || '')
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '')
    .trim()
    .toUpperCase();
  if (!clean) return true;

  // Layer 1: Authoritative TradingView classification when available
  if (meta) {
    const rawType = typeof meta.type === 'string' ? meta.type.trim().toLowerCase() : '';
    const rawSubtype = typeof meta.subtype === 'string' ? meta.subtype.trim().toLowerCase() : '';
    const rawIndustry = typeof meta.industry === 'string' ? meta.industry.trim() : '';

    if (rawType && rawType !== 'stock') return true;
    if (rawSubtype && NON_EQUITY_SUBTYPE_RE.test(rawSubtype)) return true;
    if (rawIndustry && NON_EQUITY_INDUSTRY_RE.test(rawIndustry)) return true;

    const fullName = `${meta.description || ''} ${meta.name || ''}`.trim();
    if (fullName && (NON_EQUITY_NAME_RE.test(fullName) || NON_EQUITY_INDEX_NAME_RE.test(fullName))) {
      return true;
    }

    // If TradingView explicitly confirms common stock (and passed industry/name checks above), keep it
    if (rawType === 'stock' && rawSubtype === 'common') {
      return false;
    }
  }

  // Layer 2: Symbol-based fallback for known NSE ETFs, Liquid Funds, REITs, and InvITs
  if (KNOWN_NON_EQUITY_SYMBOLS.has(clean)) return true;
  if (NON_EQUITY_SYMBOL_PATTERNS.some(re => re.test(clean))) return true;

  return false;
}

// Cache extra breakout metrics by symbol
export interface MybExtendedMetrics {
  breakoutVolume: number;
  avgVolume20d: number;
  volumeRatio: number;
  baseLow: number;
  daysSinceBreakout: number;
  recentTightnessPct?: number;
  avgTurnover20dCr?: number;
  setupStage?: MybSetupStage;
  extensionTier?: MybExtensionTier;
  breakoutType?: MybBreakoutType;
  allTimeHighPrice?: number;
  pctFromAllTimeHigh?: number;
  qualityScore?: number;
}
export const mybExtendedCache = new Map<string, MybExtendedMetrics>();

const MYB_EXT_CACHE_PATH = path.resolve(process.cwd(), 'src', 'utils', 'myb_extended_cache.json');
let mybExtendedLoaded = false;

export function loadMybExtendedCache(): void {
  if (mybExtendedLoaded) return;
  mybExtendedLoaded = true;
  try {
    if (fs.existsSync(MYB_EXT_CACHE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(MYB_EXT_CACHE_PATH, 'utf8'));
      if (raw && typeof raw === 'object') {
        for (const [sym, metrics] of Object.entries(raw)) {
          if (sym && metrics && typeof metrics === 'object') {
            mybExtendedCache.set(sym.toUpperCase(), metrics as MybExtendedMetrics);
          }
        }
      }
    }
  } catch {
    // Ignore cache read error
  }
}

export function persistMybExtendedCache(): void {
  try {
    const obj: Record<string, MybExtendedMetrics> = {};
    for (const [k, v] of mybExtendedCache.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(MYB_EXT_CACHE_PATH, JSON.stringify(obj), 'utf8');
  } catch {
    // Ignore non-fatal cache write failure
  }
}

export function classifyMybExtension(pctAboveAth: number, setupStage?: MybSetupStage): MybExtensionTier {
  if (setupStage === 'COILING' || pctAboveAth < 0) return 'COILING';
  if (pctAboveAth <= 8) return 'BUY_ZONE';
  if (pctAboveAth <= 18) return 'CONSTRUCTIVE';
  return 'EXTENDED';
}

export interface MybQualityBreakdown {
  ageScore: number;
  volScore: number;
  rsScore: number;
  proximityScore: number;
  liqScore: number;
  tightScore: number;
}

export function computeMybQualityScore(params: {
  currentPrice: number;
  yearsBelowAth: number;
  pctAboveAth: number;
  volumeConfirmation?: boolean;
  volumeRatio?: number;
  rsVsNifty?: number;
  consolidationRange?: number;
  recentTightnessPct?: number;
  avgTurnover20dCr?: number;
  marketCapCr?: number;
  setupStage?: MybSetupStage;
}): {
  qualityScore: number;
  extensionTier: MybExtensionTier;
  passesLiquidityFloor: boolean;
  qualityBreakdown: MybQualityBreakdown;
} {
  const price = Number(params.currentPrice || 0);
  const years = Number(params.yearsBelowAth || 0);
  const pct = Number(params.pctAboveAth || 0);
  const rs = Number(params.rsVsNifty ?? 1.0);
  const volRatio = Number(params.volumeRatio || 0);
  const turnoverCr = typeof params.avgTurnover20dCr === 'number' && !isNaN(params.avgTurnover20dCr)
    ? params.avgTurnover20dCr
    : null;
  const mcapCr = Number(params.marketCapCr || 0);
  const tightness = typeof params.recentTightnessPct === 'number' && !isNaN(params.recentTightnessPct)
    ? params.recentTightnessPct
    : null;
  const baseWidth = Number(params.consolidationRange || 50);

  const stage: MybSetupStage = params.setupStage || (pct < 0 ? 'COILING' : 'BREAKOUT');
  const extensionTier = classifyMybExtension(pct, stage);

  // Liquidity floor check: Price >= ₹20 AND 20D avg turnover >= ₹2 Cr/day (when turnover known; fallback to mcap >= 250Cr)
  const pricePass = price >= 20;
  const turnoverPass = turnoverCr !== null ? turnoverCr >= 2.0 : (mcapCr > 0 ? mcapCr >= 250 : true);
  const passesLiquidityFloor = pricePass && turnoverPass;

  // 1. Base Duration (0-25 pts)
  let ageScore = 8;
  if (years >= 10) ageScore = 25;
  else if (years >= 7) ageScore = 22;
  else if (years >= 5) ageScore = 19;
  else if (years >= 3) ageScore = 15;
  else if (years >= 2) ageScore = 11;

  // 2. Relative Volume / Coil Readiness (0-20 pts)
  let volScore = 6;
  if (stage === 'COILING') {
    if (tightness !== null && tightness <= 10) volScore = 18;
    else if (tightness !== null && tightness <= 15) volScore = 15;
    else if (volRatio >= 1.2) volScore = 14;
    else volScore = 10;
  } else {
    if (volRatio >= 3.0) volScore = 20;
    else if (volRatio >= 2.0) volScore = 17;
    else if (volRatio >= 1.5 || params.volumeConfirmation) volScore = 14;
    else if (volRatio >= 1.1) volScore = 8;
    else volScore = 4;
  }

  // 3. Relative Strength vs Nifty 50 (0-20 pts)
  let rsScore = 4;
  if (rs >= 1.4) rsScore = 20;
  else if (rs >= 1.25) rsScore = 17;
  else if (rs >= 1.1) rsScore = 13;
  else if (rs >= 1.0) rsScore = 9;
  else if (rs >= 0.9) rsScore = 6;

  // 4. Pivot Proximity / Anti-Extension (0-20 pts)
  let proximityScore = 4;
  if (extensionTier === 'BUY_ZONE') {
    proximityScore = pct <= 5 ? 20 : 17;
  } else if (extensionTier === 'COILING') {
    proximityScore = pct >= -2.5 ? 19 : 15;
  } else if (extensionTier === 'CONSTRUCTIVE') {
    proximityScore = 11;
  } else {
    proximityScore = pct > 35 ? 2 : 4;
  }

  // 5. Liquidity & Tightness (0-15 pts)
  let liqScore = 0;
  if (turnoverCr !== null) {
    if (turnoverCr >= 25) liqScore = 8;
    else if (turnoverCr >= 10) liqScore = 6;
    else if (turnoverCr >= 2) liqScore = 4;
    else liqScore = 0;
  } else {
    if (mcapCr >= 5000) liqScore = 7;
    else if (mcapCr >= 1000) liqScore = 5;
    else if (mcapCr >= 250) liqScore = 3;
    else liqScore = 1;
  }
  if (!pricePass) liqScore = Math.max(0, liqScore - 4);

  let tightScore = 3;
  if (tightness !== null) {
    if (tightness <= 12) tightScore = 7;
    else if (tightness <= 18) tightScore = 5;
    else if (tightness <= 28) tightScore = 3;
    else tightScore = 1;
  } else {
    if (baseWidth <= 40) tightScore = 6;
    else if (baseWidth <= 65) tightScore = 4;
    else tightScore = 2;
  }

  const rawTotal = ageScore + volScore + rsScore + proximityScore + liqScore + tightScore;
  const qualityScore = Math.max(0, Math.min(100, Math.round(rawTotal)));

  return {
    qualityScore,
    extensionTier,
    passesLiquidityFloor,
    qualityBreakdown: {
      ageScore,
      volScore,
      rsScore,
      proximityScore,
      liqScore,
      tightScore
    }
  };
}

export function mapSymbolForYf(sym: string): string {
  if (!sym) return '';
  let clean = sym.replace('.NS', '').trim().toUpperCase();
  const mapping: { [key: string]: string } = {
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
  if (mapping[clean]) {
    return mapping[clean] + '.NS';
  }
  return clean.replace(/_/g, '-').replace(/\^/, '') + '.NS';
}

export interface MybResult {
  symbol: string;
  currentPrice: number;
  priorAthPrice: number;
  priorAthDate: string;
  breakoutDate: string;
  yearsBelowAth: number;
  pctAboveAth: number;
  volumeConfirmation: boolean;
  breakoutVolume?: number;
  avgVolume20d?: number;
  volumeRatio?: number;
  consolidationRange: number;
  recentTightnessPct?: number;
  avgTurnover20dCr?: number;
  baseLow?: number;
  daysSinceBreakout?: number;
  marketCapCr?: number;
  sector?: string;
  rsVsNifty?: number;
  setupStage: MybSetupStage;
  extensionTier: MybExtensionTier;
  breakoutType: MybBreakoutType;
  allTimeHighPrice?: number;
  pctFromAllTimeHigh?: number;
  qualityScore: number;
  passesLiquidityFloor: boolean;
}

/**
 * Fetches the 50-day return of Nifty 50 (^NSEI)
 */
export async function getNifty50Return(): Promise<number> {
  const now = Date.now();
  if (cachedNiftyRatio !== null && (now - lastNiftyFetchTime < NIFTY_CACHE_TTL)) {
    return cachedNiftyRatio;
  }

  try {
    const res = await fetch(`https://query2.finance.yahoo.com/v8/finance/chart/%5ENSEI?range=6mo&interval=1d`, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }
    });
    if (res.ok) {
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const closes = (result?.indicators?.quote?.[0]?.close || []).filter((c: any) => c !== null && c > 0);
      if (closes.length >= 50) {
        const currentClose = closes[closes.length - 1];
        const prevClose = closes[closes.length - 50];
        if (currentClose && prevClose) {
          cachedNiftyRatio = (currentClose - prevClose) / prevClose;
          lastNiftyFetchTime = now;
          return cachedNiftyRatio;
        }
      }
    }
  } catch (e: any) {
    // ignore
  }

  return 0.0; // Fallback 0% return
}

interface MybQuoteFetchResult {
  quotes: any[];
  failed: boolean;
  status?: number;
  error?: string;
}

const YF_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9'
};

/**
 * Fetches historical price quotes for a symbol over a 25-year horizon with split-adjusted OHLCV.
 * Tries query2 -> query1 (with timeout & 429/5xx backoff) -> yahoo-finance2 fallback.
 */
async function fetchQuotesDetailed(yfSymbol: string): Promise<MybQuoteFetchResult> {
  const hosts = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];
  let lastStatus: number | undefined;
  let lastError: string | undefined;

  for (let attempt = 0; attempt < hosts.length; attempt++) {
    const host = hosts[attempt];
    try {
      const res = await fetch(`https://${host}/v8/finance/chart/${encodeURIComponent(yfSymbol)}?range=25y&interval=1d&events=splits`, {
        headers: YF_HEADERS,
        signal: AbortSignal.timeout(10000)
      });
      lastStatus = res.status;

      if (res.status === 404) {
        return { quotes: [], failed: false, status: 404 };
      }

      if (res.status === 429 || res.status >= 500) {
        lastError = `Yahoo HTTP ${res.status} (${host})`;
        await new Promise(r => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }

      if (!res.ok) {
        lastError = `Yahoo HTTP ${res.status} (${host})`;
        continue;
      }

      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result) {
        return { quotes: [], failed: false, status: res.status };
      }

      const instType = String(result?.meta?.instrumentType || '').toUpperCase();
      if (instType && instType !== 'EQUITY') {
        return { quotes: [], failed: false, status: res.status };
      }

      const timestamps = result.timestamp || [];
      const quote = result.indicators?.quote?.[0] || {};
      const adjCloseArr = result.indicators?.adjclose?.[0]?.adjclose || [];
      const opens = quote.open || [];
      const highs = quote.high || [];
      const lows = quote.low || [];
      const closes = quote.close || [];
      const volumes = quote.volume || [];
      const quotes: any[] = [];
      for (let i = 0; i < timestamps.length; i++) {
        const rawClose = closes[i];
        if (rawClose !== null && rawClose !== undefined && rawClose > 0) {
          quotes.push({
            date: new Date(timestamps[i] * 1000).toISOString().split('T')[0],
            time: timestamps[i] * 1000,
            open: opens[i] || rawClose,
            high: highs[i] || rawClose,
            low: lows[i] || rawClose,
            close: rawClose,
            adjClose: adjCloseArr[i] || rawClose,
            volume: volumes[i] || 0
          });
        }
      }
      return { quotes, failed: false, status: res.status };
    } catch (e: any) {
      lastError = String(e?.message || e || 'Network error');
      await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
    }
  }

  // 3rd fallback: yahoo-finance2 library
  try {
    const startDate = new Date();
    startDate.setFullYear(startDate.getFullYear() - 25);
    const chartResult = await yahooFinance.chart(yfSymbol, {
      period1: startDate.toISOString().split('T')[0],
      interval: '1d'
    }, { validateResult: false });

    const quotes = (chartResult.quotes || [])
      .filter((q: any) => q && q.close !== null && q.close > 0)
      .map((q: any) => ({
        date: new Date(q.date).toISOString().split('T')[0],
        time: new Date(q.date).getTime(),
        open: q.open || q.close,
        high: q.high || q.close,
        low: q.low || q.close,
        close: q.close,
        adjClose: q.adjclose || q.close,
        volume: q.volume || 0
      }));
    return { quotes, failed: false, status: 200 };
  } catch (e: any) {
    return {
      quotes: [],
      failed: true,
      status: lastStatus,
      error: lastError || String(e?.message || e || 'All Yahoo chart sources failed')
    };
  }
}

/**
 * Evaluates a single stock for Multi-Year All-Time High Breakout OR Pre-Breakout Coil (-5% to 0% below ATH):
 * - Minimum consolidation duration >= minBaseYears (e.g. 2 to 20+ years)
 * - Breakout occurred within breakoutWindowDays trading bars
 * - Active price holds above or within 3% retest zone of prior ATH (excludes failed breakouts)
 * - Pre-Breakout Coils sit within -5% to 0% beneath a >= minBaseYears un-broken prior ATH
 * - Strict >= 1.5x breakout volume surge confirmation (or upper-circuit lock)
 * - Relative Strength Ratio vs Nifty 50: (1 + R_stock_50d) / (1 + R_nifty_50d)
 */
export async function calculateMyb(
  symbol: string,
  minBaseYears: number = 2,
  breakoutWindowDays: number = 90,
  marketCapCr?: number,
  sector?: string,
  options?: {
    includeCoils?: boolean;
    include3yRes?: boolean;
    meta?: { fetchFailed?: boolean; fetchStatus?: number; fetchError?: string };
  }
): Promise<MybResult | null> {
  loadMybExtendedCache();
  const cleanSymbol = symbol.replace('.NS', '').trim().toUpperCase();
  if (isMybNonEquityInstrument(cleanSymbol)) return null;
  const yfSymbol = mapSymbolForYf(cleanSymbol);
  const includeCoils = options?.includeCoils !== false;
  const include3yRes = options?.include3yRes !== false;
  
  try {
    const fetchRes = await fetchQuotesDetailed(yfSymbol);
    if (options?.meta) {
      options.meta.fetchFailed = fetchRes.failed;
      options.meta.fetchStatus = fetchRes.status;
      options.meta.fetchError = fetchRes.error;
    }
    const quotes = fetchRes.quotes;
    if (!quotes || quotes.length < Math.floor(240 * Math.min(minBaseYears, 2))) return null;
    
    const n = quotes.length;
    const closes = quotes.map(q => q.close);
    const highs = quotes.map(q => q.high);
    const lows = quotes.map(q => q.low);
    const dates = quotes.map(q => q.date);
    const volumes = quotes.map(q => q.volume);
    
    const currentPrice = closes[n - 1];

    // Trailing 20-day avg volume & 20D turnover (INR Cr)
    const latestVolSlice = volumes.slice(Math.max(0, n - 21), n - 1).filter(v => v > 0);
    const latestAvgVol20d = latestVolSlice.length > 0
      ? latestVolSlice.reduce((a, b) => a + b, 0) / latestVolSlice.length
      : 0;
    const avgTurnover20dCr = Number(((latestAvgVol20d * currentPrice) / 1e7).toFixed(2));

    // Recent 60-bar tightness (% contraction near right side of base)
    const recentSliceStart = Math.max(0, n - 60);
    const recentHighs = highs.slice(recentSliceStart).filter(h => h > 0);
    const recentLows = lows.slice(recentSliceStart).filter(l => l > 0);
    const recentHigh60 = recentHighs.length > 0 ? Math.max(...recentHighs) : currentPrice;
    const recentLow60 = recentLows.length > 0 ? Math.min(...recentLows) : currentPrice;
    const recentTightnessPct = recentHigh60 > 0
      ? Math.round(((recentHigh60 - recentLow60) / recentHigh60) * 100 * 10) / 10
      : 0;

    // Relative Strength Ratio vs Nifty 50: (1 + stock50dReturn) / (1 + nifty50dReturn)
    let rsVsNifty = 1.0;
    if (n >= 50 && closes[n - 50] > 0) {
      const stock50dReturn = (closes[n - 1] - closes[n - 50]) / closes[n - 50];
      const nifty50dReturn = await getNifty50Return();
      const denom = Math.max(0.1, 1 + nifty50dReturn);
      rsVsNifty = Math.round(((1 + stock50dReturn) / denom) * 100) / 100;
      if (isNaN(rsVsNifty) || rsVsNifty <= 0) rsVsNifty = 1.0;
    }
    
    // Find all prominent candidate peaks that were ATHs at the time
    let runningMax = 0;
    const historicalPeaks: { index: number; price: number; date: string }[] = [];
    
    for (let i = 0; i < n; i++) {
      if (closes[i] > runningMax) {
        runningMax = closes[i];
        historicalPeaks.push({ index: i, price: closes[i], date: dates[i] });
      }
    }
    
    let bestCandidate: MybResult | null = null;
    
    for (const peak of historicalPeaks) {
      const peakDt = new Date(peak.date);
      const peakPrice = peak.price;
      const peakIdx = peak.index;
      if (peakPrice <= 0) continue;
      
      let breakoutIdx = -1;
      let baseBrokenEarly = false;
      
      for (let i = peakIdx + 1; i < n; i++) {
        const barDt = new Date(dates[i]);
        const yearsElapsed = (barDt.getTime() - peakDt.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
        
        if (closes[i] > peakPrice) {
          if (yearsElapsed < minBaseYears) {
            baseBrokenEarly = true;
            break;
          } else {
            breakoutIdx = i;
            break;
          }
        }
      }
      
      if (baseBrokenEarly || breakoutIdx === -1) continue;
      
      const breakoutDate = dates[breakoutIdx];
      const breakoutDt = new Date(breakoutDate);
      const baseDurationYears = (breakoutDt.getTime() - peakDt.getTime()) / (1000 * 60 * 60 * 24 * 365.25);
      
      // Measure breakout recency in actual trading days (bars)
      const tradingDaysSinceBreakout = (n - 1) - breakoutIdx;
      if (breakoutWindowDays < 9999 && tradingDaysSinceBreakout > breakoutWindowDays) {
        continue;
      }
      
      // Active breakout validation: current price must hold above prior ATH or within tight 3% retest support
      if (currentPrice < peakPrice * 0.97) {
        continue;
      }
      
      const pctAboveAth = Math.round(((currentPrice - peakPrice) / peakPrice) * 100 * 100) / 100;
      
      // Strict >= 1.5x Breakout Volume Surge Confirmation
      const volStart20 = Math.max(0, breakoutIdx - 20);
      const precedingVolumes20 = volumes.slice(volStart20, breakoutIdx).filter(v => v > 0);
      const avgVol20d = precedingVolumes20.length > 0
        ? precedingVolumes20.reduce((a, b) => a + b, 0) / precedingVolumes20.length
        : latestAvgVol20d;

      const clusterEnd = Math.min(n, breakoutIdx + 3);
      const clusterVols = volumes.slice(breakoutIdx, clusterEnd);
      const breakoutVol = Math.max(volumes[breakoutIdx] || 0, ...clusterVols);

      const isCircuitLocked = quotes[breakoutIdx].high === quotes[breakoutIdx].low && 
                              quotes[breakoutIdx].open === quotes[breakoutIdx].close &&
                              quotes[breakoutIdx].close > peakPrice;

      const volumeRatio = avgVol20d > 0 ? Math.round((breakoutVol / avgVol20d) * 100) / 100 : 1.0;
      const volumeConfirmation = isCircuitLocked || (avgVol20d > 0 && breakoutVol >= avgVol20d * 1.5);
      
      // Consolidation range (% depth of the multi-year base)
      const baseLows = lows.slice(peakIdx, breakoutIdx).filter(l => l > 0);
      const baseLow = baseLows.length > 0 ? Math.min(...baseLows) : peakPrice * 0.7;
      const consolidationRange = Math.round(((peakPrice - baseLow) / peakPrice) * 100 * 100) / 100;

      const { qualityScore, extensionTier, passesLiquidityFloor } = computeMybQualityScore({
        currentPrice,
        yearsBelowAth: Math.round(baseDurationYears * 10) / 10,
        pctAboveAth,
        volumeConfirmation,
        volumeRatio,
        rsVsNifty,
        consolidationRange,
        recentTightnessPct,
        avgTurnover20dCr,
        marketCapCr,
        setupStage: 'BREAKOUT'
      });
      
      const candidate: MybResult = {
        symbol: cleanSymbol,
        currentPrice: Math.round(currentPrice * 100) / 100,
        priorAthPrice: Math.round(peakPrice * 100) / 100,
        priorAthDate: peak.date,
        breakoutDate,
        yearsBelowAth: Math.round(baseDurationYears * 10) / 10,
        pctAboveAth,
        volumeConfirmation,
        breakoutVolume: breakoutVol,
        avgVolume20d: Math.round(avgVol20d),
        volumeRatio,
        consolidationRange,
        recentTightnessPct,
        avgTurnover20dCr,
        baseLow: Math.round(baseLow * 100) / 100,
        daysSinceBreakout: tradingDaysSinceBreakout,
        marketCapCr,
        sector,
        rsVsNifty,
        setupStage: 'BREAKOUT',
        extensionTier,
        breakoutType: 'ATH_BREAKOUT',
        allTimeHighPrice: Math.round(runningMax * 100) / 100,
        pctFromAllTimeHigh: runningMax > 0 ? Math.round(((currentPrice - runningMax) / runningMax) * 100 * 100) / 100 : 0,
        qualityScore,
        passesLiquidityFloor
      };
      
      if (!bestCandidate || candidate.yearsBelowAth > bestCandidate.yearsBelowAth) {
        bestCandidate = candidate;
      }
    }

    // If no active confirmed breakout was found, evaluate for Pre-Breakout Coil (-5% to 0% below un-broken multi-year ATH)
    if (!bestCandidate && includeCoils && historicalPeaks.length > 0) {
      const lastPeak = historicalPeaks[historicalPeaks.length - 1];
      const peakDt = new Date(lastPeak.date);
      const latestDt = new Date(dates[n - 1]);
      const baseDurationYears = (latestDt.getTime() - peakDt.getTime()) / (1000 * 60 * 60 * 24 * 365.25);

      if (
        lastPeak.price > 0 &&
        baseDurationYears >= minBaseYears &&
        currentPrice >= lastPeak.price * 0.95 &&
        currentPrice <= lastPeak.price
      ) {
        const pctAboveAth = Math.round(((currentPrice - lastPeak.price) / lastPeak.price) * 100 * 100) / 100;
        const recentVols = volumes.slice(Math.max(0, n - 3));
        const coilVol = recentVols.length > 0 ? Math.max(...recentVols) : 0;
        const volumeRatio = latestAvgVol20d > 0 ? Math.round((coilVol / latestAvgVol20d) * 100) / 100 : 1.0;
        const volumeConfirmation = latestAvgVol20d > 0 && coilVol >= latestAvgVol20d * 1.5;

        const baseLows = lows.slice(lastPeak.index).filter(l => l > 0);
        const baseLow = baseLows.length > 0 ? Math.min(...baseLows) : lastPeak.price * 0.7;
        const consolidationRange = Math.round(((lastPeak.price - baseLow) / lastPeak.price) * 100 * 100) / 100;
        const roundedYears = Math.round(baseDurationYears * 10) / 10;

        const { qualityScore, extensionTier, passesLiquidityFloor } = computeMybQualityScore({
          currentPrice,
          yearsBelowAth: roundedYears,
          pctAboveAth,
          volumeConfirmation,
          volumeRatio,
          rsVsNifty,
          consolidationRange,
          recentTightnessPct,
          avgTurnover20dCr,
          marketCapCr,
          setupStage: 'COILING'
        });

        bestCandidate = {
          symbol: cleanSymbol,
          currentPrice: Math.round(currentPrice * 100) / 100,
          priorAthPrice: Math.round(lastPeak.price * 100) / 100,
          priorAthDate: lastPeak.date,
          breakoutDate: dates[n - 1],
          yearsBelowAth: roundedYears,
          pctAboveAth,
          volumeConfirmation,
          breakoutVolume: coilVol,
          avgVolume20d: Math.round(latestAvgVol20d),
          volumeRatio,
          consolidationRange,
          recentTightnessPct,
          avgTurnover20dCr,
          baseLow: Math.round(baseLow * 100) / 100,
          daysSinceBreakout: 0,
          marketCapCr,
          sector,
          rsVsNifty,
          setupStage: 'COILING',
          extensionTier,
          breakoutType: 'ATH_COIL',
          allTimeHighPrice: Math.round(runningMax * 100) / 100,
          pctFromAllTimeHigh: pctAboveAth,
          qualityScore,
          passesLiquidityFloor
        };
      }
    }

    // Tier 2: 3-Year Resistance Breakout (3Y Res BO) — catches stocks clearing a 3-year rolling ceiling
    // even when an older All-Time High sits higher (e.g., BANKINDIA, FINEORG, MOTILALOFS) or when a
    // prior ATH breakout formed a fresh >=5-month consolidation before breaking out to a new 3Y high.
    if (!bestCandidate && include3yRes && n >= 500) {
      const MS_PER_DAY = 1000 * 60 * 60 * 24;
      const MS_3Y = 3 * 365.25 * MS_PER_DAY;
      const MS_MIN_HISTORY = 2.8 * 365.25 * MS_PER_DAY;
      const MS_MIN_PEAK_AGE = 150 * MS_PER_DAY; // >= ~5 months below resistance ceiling
      const firstBarMs = quotes[0].time;
      const effectiveWindow = Math.min(Math.max(10, breakoutWindowDays), 90);
      const scanStartIdx = Math.max(250, n - effectiveWindow);

      for (let bi = scanStartIdx; bi < n; bi++) {
        const bTime = quotes[bi].time;
        if ((bTime - firstBarMs) < MS_MIN_HISTORY) continue;

        const winStart = bTime - MS_3Y;
        let resPrice = 0;
        let resDate = '';
        let resTime = 0;
        let resIdx = -1;
        for (let j = bi - 1; j >= 0 && quotes[j].time >= winStart; j--) {
          if (closes[j] > resPrice) {
            resPrice = closes[j];
            resDate = dates[j];
            resTime = quotes[j].time;
            resIdx = j;
          }
        }

        if (resPrice <= 0 || resIdx < 0) continue;
        if (closes[bi] <= resPrice) continue;
        if ((bTime - resTime) < MS_MIN_PEAK_AGE) continue;

        // Active breakout validation: current price must hold above 3Y resistance or within tight 3% retest
        if (currentPrice < resPrice * 0.97) continue;

        // Compute how many years of overhead resistance this breakout clears (>= 3.0Y by construction)
        let clearedBackTime = firstBarMs;
        for (let k = resIdx - 1; k >= 0; k--) {
          if (closes[k] > resPrice) {
            clearedBackTime = quotes[k].time;
            break;
          }
        }
        const clearedYears = Math.max(
          3.0,
          Math.round(((bTime - clearedBackTime) / (365.25 * MS_PER_DAY)) * 10) / 10
        );

        const tradingDaysSinceBreakout = (n - 1) - bi;
        const pctAboveRes = Math.round(((currentPrice - resPrice) / resPrice) * 100 * 100) / 100;
        const pctFromAth = runningMax > 0
          ? Math.round(((currentPrice - runningMax) / runningMax) * 100 * 100) / 100
          : 0;

        // Volume confirmation on 3Y resistance breakout bar cluster
        const volStart20 = Math.max(0, bi - 20);
        const precedingVolumes20 = volumes.slice(volStart20, bi).filter(v => v > 0);
        const avgVol20d = precedingVolumes20.length > 0
          ? precedingVolumes20.reduce((a, b) => a + b, 0) / precedingVolumes20.length
          : latestAvgVol20d;
        const clusterEnd = Math.min(n, bi + 3);
        const clusterVols = volumes.slice(bi, clusterEnd);
        const breakoutVol = Math.max(volumes[bi] || 0, ...clusterVols);
        const isCircuitLocked = quotes[bi].high === quotes[bi].low &&
                                quotes[bi].open === quotes[bi].close &&
                                quotes[bi].close > resPrice;
        const volumeRatio = avgVol20d > 0 ? Math.round((breakoutVol / avgVol20d) * 100) / 100 : 1.0;
        const volumeConfirmation = isCircuitLocked || (avgVol20d > 0 && breakoutVol >= avgVol20d * 1.5);

        // Base low inside the 3Y resistance window
        const baseLows = lows.slice(resIdx, bi).filter(l => l > 0);
        const baseLow = baseLows.length > 0 ? Math.min(...baseLows) : resPrice * 0.7;
        const consolidationRange = Math.round(((resPrice - baseLow) / resPrice) * 100 * 100) / 100;

        const { qualityScore, extensionTier, passesLiquidityFloor } = computeMybQualityScore({
          currentPrice,
          yearsBelowAth: clearedYears,
          pctAboveAth: pctAboveRes,
          volumeConfirmation,
          volumeRatio,
          rsVsNifty,
          consolidationRange,
          recentTightnessPct,
          avgTurnover20dCr,
          marketCapCr,
          setupStage: 'BREAKOUT'
        });

        bestCandidate = {
          symbol: cleanSymbol,
          currentPrice: Math.round(currentPrice * 100) / 100,
          priorAthPrice: Math.round(resPrice * 100) / 100,
          priorAthDate: resDate,
          breakoutDate: dates[bi],
          yearsBelowAth: clearedYears,
          pctAboveAth: pctAboveRes,
          volumeConfirmation,
          breakoutVolume: breakoutVol,
          avgVolume20d: Math.round(avgVol20d),
          volumeRatio,
          consolidationRange,
          recentTightnessPct,
          avgTurnover20dCr,
          baseLow: Math.round(baseLow * 100) / 100,
          daysSinceBreakout: tradingDaysSinceBreakout,
          marketCapCr,
          sector,
          rsVsNifty,
          setupStage: 'BREAKOUT',
          extensionTier,
          breakoutType: 'RES_3Y_BREAKOUT',
          allTimeHighPrice: Math.round(runningMax * 100) / 100,
          pctFromAllTimeHigh: pctFromAth,
          qualityScore,
          passesLiquidityFloor
        };
        break;
      }
    }
    
    if (bestCandidate) {
      mybExtendedCache.set(cleanSymbol, {
        breakoutVolume: bestCandidate.breakoutVolume || 0,
        avgVolume20d: bestCandidate.avgVolume20d || 0,
        volumeRatio: bestCandidate.volumeRatio || (bestCandidate.volumeConfirmation ? 1.6 : 1.0),
        baseLow: bestCandidate.baseLow || Math.round((bestCandidate.priorAthPrice * (1 - (bestCandidate.consolidationRange || 50) / 100)) * 100) / 100,
        daysSinceBreakout: bestCandidate.daysSinceBreakout ?? 0,
        recentTightnessPct: bestCandidate.recentTightnessPct,
        avgTurnover20dCr: bestCandidate.avgTurnover20dCr,
        setupStage: bestCandidate.setupStage,
        extensionTier: bestCandidate.extensionTier,
        breakoutType: bestCandidate.breakoutType,
        allTimeHighPrice: bestCandidate.allTimeHighPrice,
        pctFromAllTimeHigh: bestCandidate.pctFromAllTimeHigh,
        qualityScore: bestCandidate.qualityScore
      });
      persistMybExtendedCache();
    }
    
    return bestCandidate;
  } catch (e: any) {
    return null;
  }
}
