import { PrismaClient } from '@prisma/client';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { invalidateEpPerformanceCache } from './epPerformanceTracker.js';
import { scoreEpisodicPivotV5 } from './epScoringEngine.js';

export const ALLOWED_EP_BACKFILL_DAYS = [7, 15, 30, 60, 90] as const;
export type AllowedEpBackfillDays = (typeof ALLOWED_EP_BACKFILL_DAYS)[number];

export interface EpBackfillStatus {
  running: boolean;
  lookbackDays: number;
  stage: string;
  currentDate: string | null;
  processedDates: number;
  totalDates: number;
  skippedDates: number;
  totalFeaturesSynced: number;
  totalBarsInserted: number;
  percent: number;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
}

export interface EpBackfillOptions {
  lookbackDays?: number;
  onComplete?: (lastRunTimestamp: string) => void;
}

interface BhavcopyRow {
  symbol: string;
  series: string;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnoverCr: number;
  delivQty: number;
  delivPct: number;
  chgPct: number;
  gapPct: number;
  closeLoc: number;
}

interface TvMeta {
  mktCapCr: number;
  avgVol: number;
  rvol0: number;
}

const ALLOWED_NSE_HOSTS = ['nsearchives.nseindia.com', 'archives.nseindia.com'] as const;

let epBackfillStatus: EpBackfillStatus = {
  running: false,
  lookbackDays: 15,
  stage: 'Idle',
  currentDate: null,
  processedDates: 0,
  totalDates: 0,
  skippedDates: 0,
  totalFeaturesSynced: 0,
  totalBarsInserted: 0,
  percent: 0,
  startedAt: null,
  completedAt: null,
  error: null,
};

export function isAllowedEpBackfillDays(days: number): days is AllowedEpBackfillDays {
  return (ALLOWED_EP_BACKFILL_DAYS as readonly number[]).includes(days);
}

export function getEpBackfillStatus(): EpBackfillStatus {
  return { ...epBackfillStatus };
}

function isEpNonEquitySymbol(symbol: string): boolean {
  const s = String(symbol || '').trim().toUpperCase().replace(/\.NS$/i, '');
  if (!s) return true;
  if (
    /BEES$/.test(s) ||
    /ETF$/.test(s) ||
    /IETF$/.test(s) ||
    /LIQUID/.test(s) ||
    /^NIFTY/.test(s) ||
    /^SENSEX/.test(s) ||
    /^SETF/.test(s) ||
    /^ICICIB22$/.test(s) ||
    /^BHARAT22$/.test(s) ||
    /^CPSEETF$/.test(s) ||
    /^MON100$/.test(s) ||
    /^MAFANG$/.test(s) ||
    /^MASPTOP50$/.test(s) ||
    /^MONQ50$/.test(s) ||
    /^MID150/.test(s) ||
    /^GILT/.test(s) ||
    /^GOLDSHARE$/.test(s) ||
    /^GOLDBEES$/.test(s) ||
    /^SILVERBEES$/.test(s) ||
    /^EBANK$/.test(s) ||
    /^TNIDETF$/.test(s) ||
    /^EBBETF/.test(s) ||
    /^BBETF/.test(s) ||
    /^SDL2/.test(s) ||
    /^GSEC/.test(s) ||
    /NCD$|BOND$|SGB/.test(s)
  ) {
    return true;
  }
  return false;
}

async function downloadCsvFromHost(host: (typeof ALLOWED_NSE_HOSTS)[number], dateCode: string): Promise<string> {
  if (!/^\d{8}$/.test(dateCode)) {
    throw new Error('Invalid NSE date code');
  }
  const url = `https://${host}/products/content/sec_bhavdata_full_${dateCode}.csv`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/csv,*/*',
      Referer: 'https://www.nseindia.com/',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  const text = await resp.text();
  if (!text || !text.includes('SYMBOL') || !text.includes('CLOSE_PRICE')) {
    throw new Error(`Invalid Bhavcopy payload for ${dateCode}`);
  }
  return text;
}

async function downloadBhavcopyCsv(dateCode: string): Promise<string> {
  let lastErr: any = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const host of ALLOWED_NSE_HOSTS) {
      try {
        return await downloadCsvFromHost(host, dateCode);
      } catch (err: any) {
        lastErr = err;
        // 404 means market holiday or not published yet — no need to retry same date repeatedly after trying both mirrors
        if (String(err?.message || '').includes('HTTP 404')) continue;
        await new Promise((r) => setTimeout(r, 250 + Math.floor(Math.random() * 200)));
      }
    }
    if (String(lastErr?.message || '').includes('HTTP 404')) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw lastErr || new Error(`Failed to download Bhavcopy ${dateCode}`);
}

async function loadDailyBarsAsBhavcopy(prisma: PrismaClient, tradeDate: string): Promise<BhavcopyRow[]> {
  const dbBars = await prisma.dailyBar.findMany({
    where: { tradeDate },
    select: {
      symbol: true,
      prevClose: true,
      open: true,
      high: true,
      low: true,
      close: true,
      volume: true,
      turnover: true,
      deliveryQty: true,
      deliveryPct: true,
      priceChangePct: true,
      gapPct: true,
      closeLoc: true,
    },
  });
  if (dbBars.length < 100) return [];

  const rows: BhavcopyRow[] = [];
  for (const b of dbBars) {
    const sym = String(b.symbol || '').trim().toUpperCase();
    if (!sym || isEpNonEquitySymbol(sym)) continue;
    const close = Number(b.close || 0);
    const volume = Number(b.volume || 0);
    if (close <= 0 || volume <= 0) continue;

    const open = Number(b.open || close);
    const high = Number(b.high || Math.max(open, close));
    const low = Number(b.low || Math.min(open, close));
    const prevClose = Number(b.prevClose || 0) > 0
      ? Number(b.prevClose)
      : (b.priceChangePct != null && b.priceChangePct !== -100 ? close / (1 + Number(b.priceChangePct) / 100) : open);
    if (prevClose <= 0) continue;

    const chgPct = b.priceChangePct != null
      ? Number(Number(b.priceChangePct).toFixed(2))
      : Number((((close - prevClose) / prevClose) * 100).toFixed(2));
    const gapPct = b.gapPct != null
      ? Number(Number(b.gapPct).toFixed(2))
      : Number((((open - prevClose) / prevClose) * 100).toFixed(2));
    const closeLoc = b.closeLoc != null
      ? Number(Number(b.closeLoc).toFixed(3))
      : (high > low ? Number(((close - low) / (high - low)).toFixed(3)) : 0.5);
    const rawTurnover = Number(b.turnover || 0);
    const turnoverCr = rawTurnover > 0
      ? Number((rawTurnover / 1e7).toFixed(2))
      : Number(((close * volume) / 1e7).toFixed(2));

    rows.push({
      symbol: sym,
      series: 'EQ',
      prevClose,
      open,
      high,
      low,
      close,
      volume,
      turnoverCr,
      delivQty: Number(b.deliveryQty || 0),
      delivPct: Number(b.deliveryPct || 0),
      chgPct,
      gapPct,
      closeLoc,
    });
  }
  return rows;
}

function parseBhavcopy(csv: string): BhavcopyRow[] {
  const lines = csv.split('\n');
  if (lines.length < 2) return [];

  const header = lines[0].split(',').map((h) => h.trim().toUpperCase());
  const symIdx = header.indexOf('SYMBOL');
  const seriesIdx = header.indexOf('SERIES');
  const prevCloseIdx = header.indexOf('PREV_CLOSE');
  const openIdx = header.indexOf('OPEN_PRICE');
  const highIdx = header.indexOf('HIGH_PRICE');
  const lowIdx = header.indexOf('LOW_PRICE');
  const closeIdx = header.indexOf('CLOSE_PRICE');
  const volIdx = header.indexOf('TTL_TRD_QNTY');
  const turnoverIdx = header.indexOf('TURNOVER_LACS');
  const delivQtyIdx = header.indexOf('DELIV_QTY');
  const delivPctIdx = header.indexOf('DELIV_PER');

  if (symIdx < 0 || closeIdx < 0 || volIdx < 0) return [];

  const rows: BhavcopyRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',').map((c) => c.trim());
    const series = cols[seriesIdx] || 'EQ';
    if (!['EQ', 'BE', 'SM', 'ST'].includes(series)) continue;

    const sym = (cols[symIdx] || '').toUpperCase();
    if (!sym || isEpNonEquitySymbol(sym)) continue;

    const prevClose = parseFloat(cols[prevCloseIdx]) || 0;
    const open = parseFloat(cols[openIdx]) || 0;
    const high = parseFloat(cols[highIdx]) || 0;
    const low = parseFloat(cols[lowIdx]) || 0;
    const close = parseFloat(cols[closeIdx]) || 0;
    const volume = parseInt(cols[volIdx], 10) || 0;
    const turnoverLacs = parseFloat(cols[turnoverIdx]) || 0;
    const delivQty = parseInt(cols[delivQtyIdx], 10) || 0;
    const delivPct = parseFloat(cols[delivPctIdx]) || 0;

    if (prevClose <= 0 || close <= 0 || volume <= 0) continue;

    const chgPct = Number((((close - prevClose) / prevClose) * 100).toFixed(2));
    const gapPct = Number((((open - prevClose) / prevClose) * 100).toFixed(2));
    const closeLoc = high > low ? Number(((close - low) / (high - low)).toFixed(3)) : 0.5;

    rows.push({
      symbol: sym,
      series,
      prevClose,
      open,
      high,
      low,
      close,
      volume,
      turnoverCr: Number((turnoverLacs / 100).toFixed(2)),
      delivQty,
      delivPct,
      chgPct,
      gapPct,
      closeLoc,
    });
  }
  return rows;
}

async function fetchTradingViewMetadataMap(): Promise<Map<string, TvMeta>> {
  const map = new Map<string, TvMeta>();
  try {
    const payload = {
      filter: [{ left: 'exchange', operation: 'equal', right: 'NSE' }],
      options: { lang: 'en' },
      symbols: { query: { types: [] }, tickers: [] },
      columns: ['name', 'market_cap_basic', 'average_volume_30d_calc', 'relative_volume_10d_calc'],
      sort: { sortBy: 'volume', sortOrder: 'desc' },
      range: [0, 3000],
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch('https://scanner.tradingview.com/india/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const json: any = await res.json();
      for (const item of json.data || []) {
        const d = item.d || [];
        const sym = String(d[0] || '').toUpperCase();
        if (sym) {
          map.set(sym, {
            mktCapCr: Math.round(((parseFloat(d[1]) || 0) / 10000000) * 100) / 100,
            avgVol: parseFloat(d[2]) || 0,
            rvol0: parseFloat(d[3]) || 1.0,
          });
        }
      }
    }
  } catch (err: any) {
    console.warn('[EP Backfill] TradingView metadata notice:', err?.message || err);
  }
  return map;
}

function formatBhavDateCode(isoDate: string): string {
  const [yyyy, mm, dd] = isoDate.split('-');
  return `${dd}${mm}${yyyy}`;
}

function getRecentWeekdayDates(sessionCount: number): string[] {
  // Compute IST today so weekend/post-close runs target Indian market calendar accurately
  const istNow = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const curr = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
  const dates: string[] = [];
  let guard = 0;
  while (dates.length < sessionCount && guard < 400) {
    const day = curr.getUTCDay();
    if (day !== 0 && day !== 6) {
      dates.push(curr.toISOString().split('T')[0]);
    }
    curr.setUTCDate(curr.getUTCDate() - 1);
    guard++;
  }
  // Oldest -> newest so rolling volume advances chronologically
  return dates.reverse();
}

function formatLastRunTimestamp(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = ist.getUTCFullYear();
  const mm = pad(ist.getUTCMonth() + 1);
  const dd = pad(ist.getUTCDate());
  let hh = ist.getUTCHours();
  const min = pad(ist.getUTCMinutes());
  const ss = pad(ist.getUTCSeconds());
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  return `${yyyy}-${mm}-${dd} ${pad(hh)}:${min}:${ss} ${ampm}`;
}

async function loadDynamicVolumeBaselines(
  prisma: PrismaClient,
  firstTargetDate: string
): Promise<{ trackedUniverseSet: Set<string>; avgVolBySymbol: Map<string, number> }> {
  const trackedUniverseSet = new Set<string>();
  const avgVolBySymbol = new Map<string, number>();

  try {
    // Pull up to the 20 latest distinct tradeDates prior to the backfill window
    const priorDatesRaw = await prisma.dailyBar.findMany({
      where: { tradeDate: { lt: firstTargetDate } },
      select: { tradeDate: true },
      distinct: ['tradeDate'],
      orderBy: { tradeDate: 'desc' },
      take: 20,
    });

    const priorDates = priorDatesRaw.map((d) => d.tradeDate);
    if (priorDates.length > 0) {
      const oldestPrior = priorDates[priorDates.length - 1];
      const newestPrior = priorDates[0];

      const agg = await prisma.dailyBar.groupBy({
        by: ['symbol'],
        where: {
          tradeDate: { gte: oldestPrior, lte: newestPrior },
        },
        _avg: { volume: true },
      });

      for (const row of agg) {
        const sym = String(row.symbol || '').toUpperCase().replace(/\.NS$/i, '');
        if (!sym || isEpNonEquitySymbol(sym)) continue;
        trackedUniverseSet.add(sym);
        const avgV = row._avg?.volume ? Math.round(row._avg.volume) : 0;
        if (avgV > 0) avgVolBySymbol.set(sym, avgV);
      }
    }
  } catch (err: any) {
    console.warn('[EP Backfill] Dynamic baseline volume notice:', err?.message || err);
  }

  return { trackedUniverseSet, avgVolBySymbol };
}

async function backfillSingleDate(
  prisma: PrismaClient,
  dateFormatted: string,
  latestDateStr: string,
  tvMap: Map<string, TvMeta>,
  trackedUniverseSet: Set<string>,
  avgVolBySymbol: Map<string, number>,
  prefetchedRows?: BhavcopyRow[] | null
): Promise<{ skipped: boolean; featuresSynced: number; barsInserted: number }> {
  const bhavCode = formatBhavDateCode(dateFormatted);
  epBackfillStatus.stage = `Downloading NSE Bhavcopy ${dateFormatted}...`;
  epBackfillStatus.currentDate = dateFormatted;

  let rows: BhavcopyRow[] = [];
  if (Array.isArray(prefetchedRows) && prefetchedRows.length >= 100) {
    rows = prefetchedRows;
  } else {
    try {
      const csv = await downloadBhavcopyCsv(bhavCode);
      rows = parseBhavcopy(csv);
    } catch {
      rows = [];
    }
    // Fallback to persisted DailyBar rows if NSE archive is temporarily unreachable for a valid trading session
    if (rows.length < 100) {
      const dbFallbackRows = await loadDailyBarsAsBhavcopy(prisma, dateFormatted).catch(() => []);
      if (dbFallbackRows.length >= 100) {
        console.log(`[EP Backfill] Using persisted DailyBar fallback (${dbFallbackRows.length} rows) for ${dateFormatted}.`);
        rows = dbFallbackRows;
      }
    }
  }

  if (rows.length < 100) {
    return { skipped: true, featuresSynced: 0, barsInserted: 0 };
  }

  // 1. Hydrate missing DailyBar rows for tracked universe + liquid movers
  epBackfillStatus.stage = `Hydrating daily bars ${dateFormatted}...`;
  let barsInserted = 0;

  const existingBarCount = await prisma.dailyBar.count({
    where: { tradeDate: dateFormatted },
  });

  if (existingBarCount < 500) {
    const existingBars = await prisma.dailyBar.findMany({
      where: { tradeDate: dateFormatted },
      select: { symbol: true },
    });
    const existingSymSet = new Set(existingBars.map((b) => b.symbol.toUpperCase()));
    const barsToCreate: any[] = [];

    for (const r of rows) {
      if (!trackedUniverseSet.has(r.symbol) && r.turnoverCr < 2.0) continue;
      if (existingSymSet.has(r.symbol)) continue;

      const avgVol = avgVolBySymbol.get(r.symbol) || tvMap.get(r.symbol)?.avgVol || 0;
      const relVol20 = avgVol > 0 ? Number((r.volume / avgVol).toFixed(3)) : null;

      barsToCreate.push({
        symbol: r.symbol,
        exchange: 'NSE',
        tradeDate: dateFormatted,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: Math.min(r.volume, 2147483647),
        deliveryQty: Math.min(r.delivQty, 2147483647),
        deliveryPct: r.delivPct,
        turnover: r.turnoverCr * 10000000,
        prevClose: r.prevClose,
        gapPct: r.gapPct,
        closeLoc: r.closeLoc,
        priceChangePct: r.chgPct,
        intradayRangePct: r.low > 0 ? Number((((r.high - r.low) / r.low) * 100).toFixed(2)) : 0,
        relVolume20: relVol20,
      });

      trackedUniverseSet.add(r.symbol);
    }

    if (barsToCreate.length > 0) {
      const CHUNK = 300;
      for (let i = 0; i < barsToCreate.length; i += CHUNK) {
        await prisma.dailyBar.createMany({
          data: barsToCreate.slice(i, i + CHUNK),
          skipDuplicates: true,
        });
      }
      barsInserted += barsToCreate.length;
    }
  }

  // 2. Score & select high-conviction EP candidates for the day
  epBackfillStatus.stage = `Scoring EP setups ${dateFormatted}...`;

  const candidates = rows.filter((r) => {
    const tv = tvMap.get(r.symbol);
    const avgVol = avgVolBySymbol.get(r.symbol) || tv?.avgVol || 0;
    const computedRvol = avgVol > 0 ? r.volume / avgVol : (tv?.rvol0 || 1.5);
    const rvol = Math.max(computedRvol, dateFormatted === latestDateStr ? (tv?.rvol0 || 1.0) : 1.0);

    const meetsGain = r.chgPct >= 3.5;
    const meetsCloseLoc = r.closeLoc >= 0.50;
    const meetsLiquidity = r.turnoverCr >= 3.0 || (r.turnoverCr >= 1.5 && r.chgPct >= 6.0);
    const meetsPrice = r.close >= 25;
    const meetsVolume = rvol >= 1.4 || r.turnoverCr >= 10.0;

    return meetsGain && meetsCloseLoc && meetsLiquidity && meetsPrice && meetsVolume;
  });

  candidates.sort((a, b) => {
    const avgVolA = avgVolBySymbol.get(a.symbol) || tvMap.get(a.symbol)?.avgVol || 0;
    const avgVolB = avgVolBySymbol.get(b.symbol) || tvMap.get(b.symbol)?.avgVol || 0;
    const rvolA = avgVolA > 0 ? a.volume / avgVolA : (tvMap.get(a.symbol)?.rvol0 || 1.5);
    const rvolB = avgVolB > 0 ? b.volume / avgVolB : (tvMap.get(b.symbol)?.rvol0 || 1.5);

    const scoreA = a.chgPct * 0.4 + a.closeLoc * 20 + Math.min(rvolA, 10) * 3 + Math.log10(Math.max(1, a.turnoverCr)) * 5;
    const scoreB = b.chgPct * 0.4 + b.closeLoc * 20 + Math.min(rvolB, 10) * 3 + Math.log10(Math.max(1, b.turnoverCr)) * 5;
    return scoreB - scoreA;
  });

  const selected = candidates.slice(0, 30);
  let featuresSynced = 0;

  if (selected.length > 0) {
    const selectedSymbols = selected.map((s) => s.symbol);
    const cutoff200d = shiftIsoDays(dateFormatted, -320);
    const cutoff14d = shiftIsoDays(dateFormatted, -14);

    const [existingFeatures, existingCandidateBars, priorBarsRaw, recentEventsRaw, fundamentalsRaw] = await Promise.all([
      prisma.epFeature.findMany({
        where: { featureDate: dateFormatted, symbol: { in: selectedSymbols } },
        select: { id: true, symbol: true },
      }),
      prisma.dailyBar.findMany({
        where: { tradeDate: dateFormatted, symbol: { in: selectedSymbols } },
        select: { symbol: true },
      }),
      prisma.dailyBar.findMany({
        where: {
          symbol: { in: selectedSymbols },
          tradeDate: { lt: dateFormatted, gte: cutoff200d },
        },
        orderBy: { tradeDate: 'asc' },
        select: { symbol: true, tradeDate: true, high: true, low: true, close: true },
      }),
      prisma.corporateEvent.findMany({
        where: {
          symbol: { in: selectedSymbols },
          eventDate: { lte: dateFormatted, gte: cutoff14d },
        },
        orderBy: { eventDate: 'desc' },
        select: { symbol: true, eventDate: true, headline: true, catalystScore: true, nlpCategory: true },
      }),
      prisma.fundamental.findMany({
        where: {
          symbol: { in: selectedSymbols },
          resultDate: { lte: dateFormatted },
        },
        orderBy: { resultDate: 'desc' },
        select: { symbol: true, quarter: true, resultDate: true, revenue: true, revenueYoyPct: true, netProfit: true, netProfitYoyPct: true, eps: true, epsYoyPct: true },
      }),
    ]);

    const priorBarsBySym = new Map<string, Array<{ tradeDate: string; high: number; low: number; close: number }>>();
    for (const b of priorBarsRaw) {
      const k = b.symbol.toUpperCase();
      let arr = priorBarsBySym.get(k);
      if (!arr) {
        arr = [];
        priorBarsBySym.set(k, arr);
      }
      arr.push(b);
    }

    const eventsBySym = new Map<string, Array<{ eventDate: string; headline: string; catalystScore: number | null; nlpCategory: string | null }>>();
    for (const ev of recentEventsRaw) {
      const k = ev.symbol.toUpperCase();
      let arr = eventsBySym.get(k);
      if (!arr) {
        arr = [];
        eventsBySym.set(k, arr);
      }
      arr.push(ev);
    }

    const fundsBySym = new Map<string, typeof fundamentalsRaw>();
    for (const fn of fundamentalsRaw) {
      const k = fn.symbol.toUpperCase();
      let arr = fundsBySym.get(k);
      if (!arr) {
        arr = [];
        fundsBySym.set(k, arr);
      }
      if (arr.length < 6) arr.push(fn);
    }

    const existingFeatBySym = new Map(existingFeatures.map((f) => [f.symbol.toUpperCase(), f.id]));
    const existingBarSymSet = new Set(existingCandidateBars.map((b) => b.symbol.toUpperCase()));
    const missingCandidateBars: any[] = [];

    for (const item of selected) {
      const tv = tvMap.get(item.symbol);
      const avgVol = avgVolBySymbol.get(item.symbol) || tv?.avgVol || 0;
      const rawRvol = avgVol > 0 ? item.volume / avgVol : (tv?.rvol0 || 2.1);
      const rvol = Number(Math.max(1.4, Math.min(250.0, rawRvol)).toFixed(2));
      const mktCapCr = tv?.mktCapCr && tv.mktCapCr > 0 ? tv.mktCapCr : Number((item.turnoverCr * 42).toFixed(2));
      const intradayRangePct = item.prevClose > 0
        ? Number((((item.high - item.low) / item.prevClose) * 100).toFixed(2))
        : (item.low > 0 ? Number((((item.high - item.low) / item.low) * 100).toFixed(2)) : Math.abs(item.chgPct));

      let epType = 'Growth EP';
      if (rvol >= 4.0 || item.turnoverCr >= 50) {
        epType = 'Volume EP';
      } else if (item.chgPct >= 10.0 && item.closeLoc >= 0.80) {
        epType = 'Story EP';
      } else if (item.gapPct >= 0 && item.gapPct < 3.0 && item.chgPct >= 5.5 && item.closeLoc >= 0.70) {
        epType = 'Delayed EP';
      } else if (item.gapPct >= 3.0) {
        epType = 'Growth EP';
      } else {
        epType = 'Volume EP';
      }

      const scored = scoreEpisodicPivotV5({
        epType,
        close: item.close,
        gapPct: item.gapPct,
        chgPct: item.chgPct,
        closeLoc: item.closeLoc,
        rvol,
        intradayRangePct,
        deliveryPct: item.delivPct > 0 ? item.delivPct : null,
        marketCapCr: mktCapCr,
        avgTurnoverCr: item.turnoverCr,
        priorBars: priorBarsBySym.get(item.symbol.toUpperCase()) || [],
        recentEvents: eventsBySym.get(item.symbol.toUpperCase()) || [],
        fundamentals: fundsBySym.get(item.symbol.toUpperCase()) || [],
      });

      const featureData = {
        symbol: item.symbol,
        exchange: 'NSE',
        featureDate: dateFormatted,
        priceChangePct: item.chgPct,
        gapPct: item.gapPct,
        closeLoc: item.closeLoc,
        relVolume: rvol,
        marketCapCr: mktCapCr,
        avgTurnoverCr: item.turnoverCr,
        epType,
        confidence: scored.confidence,
        epScore: scored.epScore,
        neglectScore: scored.neglectScore,
        catalystScore: scored.catalystScore,
        repriceScore: scored.repriceScore,
        scoreVersion: scored.scoreVersion,
        pipelineCompletedAt: new Date(),
        sourceStatus: 'COMPLETE',
        setupState: item.closeLoc >= 0.70 ? 'DAY1_ACTIVE' : 'CONSOLIDATING',
        tradabilityStatus: mktCapCr >= 200 && item.turnoverCr >= 5 ? 'PASSED' : 'WARN',
        tradabilityReasons: mktCapCr < 200 ? '["MICROCAP"]' : item.turnoverCr < 5 ? '["LOW_TURNOVER"]' : '[]',
        catalystStatus: 'COMPLETE',
        catalystReasons: '[]',
        priceAcceptanceStatus: scored.priceAcceptanceStatus,
        priceAcceptanceReasons: JSON.stringify(scored.priceAcceptanceReasons),
        participationStatus: scored.participationStatus,
        participationReasons: JSON.stringify(scored.participationReasons),
        contextStatus: scored.contextStatus,
        contextReasons: JSON.stringify(scored.contextReasons),
      };

      const existingId = existingFeatBySym.get(item.symbol);
      if (!existingId) {
        await prisma.epFeature.create({ data: featureData });
      } else {
        await prisma.epFeature.update({
          where: { id: existingId },
          data: featureData,
        });
      }
      featuresSynced++;

      if (!existingBarSymSet.has(item.symbol)) {
        missingCandidateBars.push({
          symbol: item.symbol,
          exchange: 'NSE',
          tradeDate: dateFormatted,
          open: item.open,
          high: item.high,
          low: item.low,
          close: item.close,
          volume: Math.min(item.volume, 2147483647),
          deliveryQty: Math.min(item.delivQty, 2147483647),
          deliveryPct: item.delivPct,
          turnover: item.turnoverCr * 10000000,
          prevClose: item.prevClose,
          gapPct: item.gapPct,
          closeLoc: item.closeLoc,
          priceChangePct: item.chgPct,
          intradayRangePct: item.low > 0 ? Number((((item.high - item.low) / item.low) * 100).toFixed(2)) : 0,
          relVolume20: rvol,
        });
      }
    }

    if (missingCandidateBars.length > 0) {
      await prisma.dailyBar.createMany({
        data: missingCandidateBars,
        skipDuplicates: true,
      });
      barsInserted += missingCandidateBars.length;
    }
  }

  // Advance rolling 20-day average volume estimate chronologically for the next trading day
  for (const r of rows) {
    const prev = avgVolBySymbol.get(r.symbol) || 0;
    if (prev > 0) {
      avgVolBySymbol.set(r.symbol, Math.round(prev * 0.95 + r.volume * 0.05));
    } else if (r.volume > 0) {
      avgVolBySymbol.set(r.symbol, r.volume);
    }
  }

  return { skipped: false, featuresSynced, barsInserted };
}

export async function startEpBackfill(
  prisma: PrismaClient,
  options: EpBackfillOptions = {}
): Promise<{ started: boolean; message: string; status: EpBackfillStatus }> {
  if (epBackfillStatus.running) {
    return {
      started: false,
      message: 'An EP Screener backfill job is already running.',
      status: getEpBackfillStatus(),
    };
  }

  const rawDays = options.lookbackDays ?? 15;
  const lookbackDays: AllowedEpBackfillDays = isAllowedEpBackfillDays(rawDays) ? rawDays : 15;

  epBackfillStatus = {
    running: true,
    lookbackDays,
    stage: 'Preparing trading session calendar...',
    currentDate: null,
    processedDates: 0,
    totalDates: lookbackDays,
    skippedDates: 0,
    totalFeaturesSynced: 0,
    totalBarsInserted: 0,
    percent: 2,
    startedAt: new Date().toISOString(),
    completedAt: null,
    error: null,
  };

  executeEpBackfillJob(prisma, lookbackDays, options.onComplete).catch((err) => {
    console.error('[EP Backfill] Fatal job error:', err);
    epBackfillStatus.running = false;
    epBackfillStatus.stage = 'Failed';
    epBackfillStatus.error = err?.message || String(err);
    epBackfillStatus.completedAt = new Date().toISOString();
  });

  return {
    started: true,
    message: `EP backfill started across ${lookbackDays} trading sessions.`,
    status: getEpBackfillStatus(),
  };
}

async function executeEpBackfillJob(
  prisma: PrismaClient,
  lookbackDays: AllowedEpBackfillDays,
  onComplete?: (lastRunTimestamp: string) => void
): Promise<void> {
  try {
    // Probe a generous weekday buffer backwards from IST today so holidays or unpublished today's Bhavcopy
    // NEVER reduce the count below the requested `lookbackDays` actual NSE trading sessions.
    const bufferCount = Math.min(180, Math.ceil(lookbackDays * 1.65) + 8);
    const candidateWeekdaysDesc = getRecentWeekdayDates(bufferCount).reverse(); // newest -> oldest

    epBackfillStatus.stage = `Resolving last ${lookbackDays} actual NSE trading days...`;
    epBackfillStatus.percent = 4;

    const existingDbDatesRaw = await prisma.dailyBar.groupBy({
      by: ['tradeDate'],
      where: { tradeDate: { in: candidateWeekdaysDesc } },
      _count: { symbol: true },
    });
    const dbCountByDate = new Map<string, number>();
    for (const row of existingDbDatesRaw) {
      dbCountByDate.set(row.tradeDate, row._count.symbol);
    }

    const resolvedSessions: Array<{ dateStr: string; rows: BhavcopyRow[] }> = [];
    let skippedHolidays = 0;

    for (const dateStr of candidateWeekdaysDesc) {
      if (resolvedSessions.length >= lookbackDays) break;

      epBackfillStatus.currentDate = dateStr;
      epBackfillStatus.stage = `Checking NSE session ${dateStr} (${resolvedSessions.length}/${lookbackDays} found)...`;

      let rows: BhavcopyRow[] = [];
      try {
        const csv = await downloadBhavcopyCsv(formatBhavDateCode(dateStr));
        rows = parseBhavcopy(csv);
      } catch {
        rows = [];
      }

      if (rows.length < 100 && (dbCountByDate.get(dateStr) || 0) >= 100) {
        rows = await loadDailyBarsAsBhavcopy(prisma, dateStr).catch(() => []);
      }

      if (rows.length >= 100) {
        resolvedSessions.push({ dateStr, rows });
      } else {
        skippedHolidays++;
      }

      // Gentle pacing to avoid NSE archive Akamai rate-limiting across multi-day backfills
      await new Promise((r) => setTimeout(r, 140));
    }

    // Order chronologically (oldest -> newest) so rolling volume baselines advance cleanly
    resolvedSessions.reverse();

    if (resolvedSessions.length === 0) {
      throw new Error('Could not resolve any NSE trading sessions from archives or local DailyBar history.');
    }

    const firstDate = resolvedSessions[0].dateStr;
    const latestDate = resolvedSessions[resolvedSessions.length - 1].dateStr;

    epBackfillStatus.totalDates = resolvedSessions.length;
    epBackfillStatus.skippedDates = skippedHolidays;
    epBackfillStatus.stage = 'Loading TradingView & 20-day volume baselines...';
    epBackfillStatus.percent = 18;

    const [tvMap, baseline] = await Promise.all([
      fetchTradingViewMetadataMap(),
      loadDynamicVolumeBaselines(prisma, firstDate),
    ]);

    const { trackedUniverseSet, avgVolBySymbol } = baseline;
    epBackfillStatus.percent = 24;

    for (let i = 0; i < resolvedSessions.length; i++) {
      const { dateStr, rows } = resolvedSessions[i];
      const res = await backfillSingleDate(
        prisma,
        dateStr,
        latestDate,
        tvMap,
        trackedUniverseSet,
        avgVolBySymbol,
        rows
      );

      epBackfillStatus.processedDates = i + 1;
      if (res.skipped) {
        epBackfillStatus.skippedDates += 1;
      } else {
        epBackfillStatus.totalFeaturesSynced += res.featuresSynced;
        epBackfillStatus.totalBarsInserted += res.barsInserted;
      }

      const loopProgress = Math.round(((i + 1) / Math.max(1, resolvedSessions.length)) * 70);
      epBackfillStatus.percent = Math.min(94, 24 + loopProgress);
    }

    epBackfillStatus.stage = 'Refreshing EP performance cache...';
    epBackfillStatus.percent = 97;

    const tsStr = formatLastRunTimestamp(new Date());
    try {
      fs.writeFileSync(
        path.join(process.cwd(), 'ep_last_run_metadata.json'),
        JSON.stringify({ last_run_timestamp: tsStr }),
        'utf8'
      );
    } catch (_) {}

    invalidateEpPerformanceCache();
    if (onComplete) {
      try {
        onComplete(tsStr);
      } catch (_) {}
    }

    epBackfillStatus.running = false;
    epBackfillStatus.stage = 'Completed';
    epBackfillStatus.currentDate = latestDate;
    epBackfillStatus.percent = 100;
    epBackfillStatus.completedAt = new Date().toISOString();

    console.log(
      `[EP Backfill] Completed (${lookbackDays}D): ${epBackfillStatus.processedDates - epBackfillStatus.skippedDates} trading days synced (${epBackfillStatus.skippedDates} holidays skipped), ${epBackfillStatus.totalFeaturesSynced} EP setups, ${epBackfillStatus.totalBarsInserted} daily bars.`
    );
  } catch (err: any) {
    console.error('[EP Backfill] Job failed:', err);
    epBackfillStatus.running = false;
    epBackfillStatus.stage = 'Failed';
    epBackfillStatus.error = err?.message || String(err);
    epBackfillStatus.completedAt = new Date().toISOString();
  }
}

function shiftIsoDays(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return isoDate;
  return new Date(ms + deltaDays * 86400_000).toISOString().split('T')[0];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Re-score existing EpFeature rows for the specified dates using the unified v5 institutional engine
 * (200 DMA / breakout context, tight-base Neglect, NSE Delivery %, Gap >= 4%, and Fundamentals).
 */
export async function rescoreBackfilledEpDates(
  prisma: PrismaClient,
  dates: string[]
): Promise<{ datesProcessed: number; rowsUpdated: number }> {
  let rowsUpdated = 0;
  for (const featureDate of dates) {
    const feats = await prisma.epFeature.findMany({
      where: { featureDate },
    });
    if (feats.length === 0) continue;

    const symbols = Array.from(new Set(feats.map((f) => f.symbol)));
    const cutoff200d = shiftIsoDays(featureDate, -320);
    const cutoff14d = shiftIsoDays(featureDate, -14);

    const [barsRaw, eventsRaw, fundamentalsRaw] = await Promise.all([
      prisma.dailyBar.findMany({
        where: {
          symbol: { in: symbols },
          tradeDate: { lte: featureDate, gte: cutoff200d },
        },
        orderBy: { tradeDate: 'asc' },
        select: { symbol: true, tradeDate: true, high: true, low: true, close: true, prevClose: true, volume: true, deliveryPct: true, relVolume20: true, intradayRangePct: true },
      }),
      prisma.corporateEvent.findMany({
        where: {
          symbol: { in: symbols },
          eventDate: { lte: featureDate, gte: cutoff14d },
        },
        orderBy: { eventDate: 'desc' },
        select: { symbol: true, eventDate: true, headline: true, catalystScore: true, nlpCategory: true },
      }),
      prisma.fundamental.findMany({
        where: {
          symbol: { in: symbols },
          resultDate: { lte: featureDate },
        },
        orderBy: { resultDate: 'desc' },
        select: { symbol: true, quarter: true, resultDate: true, revenue: true, revenueYoyPct: true, netProfit: true, netProfitYoyPct: true, eps: true, epsYoyPct: true },
      }),
    ]);

    const priorBarsBySym = new Map<string, typeof barsRaw>();
    const dayBarBySym = new Map<string, (typeof barsRaw)[number]>();
    for (const b of barsRaw) {
      const k = b.symbol.toUpperCase();
      if (b.tradeDate === featureDate) {
        dayBarBySym.set(k, b);
      } else {
        let arr = priorBarsBySym.get(k);
        if (!arr) {
          arr = [];
          priorBarsBySym.set(k, arr);
        }
        arr.push(b);
      }
    }

    const eventsBySym = new Map<string, typeof eventsRaw>();
    for (const ev of eventsRaw) {
      const k = ev.symbol.toUpperCase();
      let arr = eventsBySym.get(k);
      if (!arr) {
        arr = [];
        eventsBySym.set(k, arr);
      }
      arr.push(ev);
    }

    const fundsBySym = new Map<string, typeof fundamentalsRaw>();
    for (const fn of fundamentalsRaw) {
      const k = fn.symbol.toUpperCase();
      let arr = fundsBySym.get(k);
      if (!arr) {
        arr = [];
        fundsBySym.set(k, arr);
      }
      if (arr.length < 6) arr.push(fn);
    }

    for (const f of feats) {
      const k = f.symbol.toUpperCase();
      const priorBars = priorBarsBySym.get(k) || [];
      const dayBar = dayBarBySym.get(k);

      // Compute true 20D RVOL if dayBar + priorBars have volume
      let rvol = Number(f.relVolume || 1.5);
      if (dayBar && dayBar.volume > 0 && priorBars.length >= 5) {
        const volSlice = priorBars.slice(-20).map((b) => b.volume).filter((v) => v > 0);
        if (volSlice.length >= 5) {
          const avg20 = volSlice.reduce((s, v) => s + v, 0) / volSlice.length;
          if (avg20 > 0) {
            rvol = Number(clamp(dayBar.volume / avg20, 0.5, 250.0).toFixed(2));
          }
        }
      } else if (dayBar?.relVolume20 && dayBar.relVolume20 > 0) {
        rvol = Number(clamp(dayBar.relVolume20, 0.5, 250.0).toFixed(2));
      }

      const gapPct = Number(f.gapPct ?? 0);
      const chgPct = Number(f.priceChangePct ?? 0);
      const closeLoc = Number(f.closeLoc ?? 0.5);
      const closePrice = dayBar?.close || (priorBars.length > 0 ? priorBars[priorBars.length - 1].close * (1 + chgPct / 100) : 0);
      const intradayRangePct = dayBar && dayBar.prevClose && dayBar.prevClose > 0
        ? Number((((dayBar.high - dayBar.low) / dayBar.prevClose) * 100).toFixed(2))
        : (dayBar?.intradayRangePct ?? Math.abs(chgPct));

      const scored = scoreEpisodicPivotV5({
        epType: f.epType || 'Volume EP',
        close: closePrice,
        gapPct,
        chgPct,
        closeLoc,
        rvol,
        intradayRangePct,
        deliveryPct: dayBar?.deliveryPct && dayBar.deliveryPct > 0 ? dayBar.deliveryPct : null,
        marketCapCr: f.marketCapCr,
        avgTurnoverCr: f.avgTurnoverCr,
        priorBars,
        recentEvents: eventsBySym.get(k) || [],
        fundamentals: fundsBySym.get(k) || [],
      });

      await prisma.epFeature.update({
        where: { id: f.id },
        data: {
          relVolume: rvol,
          neglectScore: scored.neglectScore,
          catalystScore: scored.catalystScore,
          repriceScore: scored.repriceScore,
          epScore: scored.epScore,
          confidence: scored.confidence,
          scoreVersion: scored.scoreVersion,
          priceAcceptanceStatus: scored.priceAcceptanceStatus,
          priceAcceptanceReasons: JSON.stringify(scored.priceAcceptanceReasons),
          participationStatus: scored.participationStatus,
          participationReasons: JSON.stringify(scored.participationReasons),
          contextStatus: scored.contextStatus,
          contextReasons: JSON.stringify(scored.contextReasons),
        },
      });
      rowsUpdated++;
    }
  }

  invalidateEpPerformanceCache();
  return { datesProcessed: dates.length, rowsUpdated };
}

