import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import yahooFinanceModule from 'yahoo-finance2';
import {
  loadStore,
  saveStore,
  flushBullSnortStoreToDb,
  computeMAStructure,
  repairTrackerHistoryBenchmarks,
  BullSnortPickRecord,
  BullSnortSnapshotRecord
} from './bullSnortTracker.js';

const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

export interface BullSnortBackfillStatus {
  running: boolean;
  totalDates: number;
  processedDates: number;
  currentDate: string | null;
  totalPicksCreated: number;
  percent: number;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  lookbackDays: number;
  scannedDateRange?: string | null;
  zeroMatchDates?: string[];
}

export interface BullSnortBackfillOptions {
  lookbackDays?: number;
  clean?: boolean;
  maxCandidatesPerDay?: number;
  onComplete?: () => void;
}

// In-memory job state
let backfillStatus: BullSnortBackfillStatus = {
  running: false,
  totalDates: 0,
  processedDates: 0,
  currentDate: null,
  totalPicksCreated: 0,
  percent: 0,
  error: null,
  startedAt: null,
  completedAt: null,
  lookbackDays: 90
};

// Sector cache (supports both string and { sector, industry } object entries)
let sectorMap: Record<string, any> = {};
try {
  const rawSec = fs.readFileSync(path.resolve(process.cwd(), 'symbol_sector_cache.json'), 'utf-8');
  sectorMap = JSON.parse(rawSec);
} catch {
  // Ignore or empty
}

function resolveSectorIndustry(sym: string): { sector: string; industry: string } {
  const raw = sectorMap[sym];
  if (typeof raw === 'string' && raw.trim()) {
    return { sector: raw.trim(), industry: 'Equities' };
  }
  if (raw && typeof raw === 'object') {
    const sec = String(raw.sector || raw.industry || '').trim() || 'Equities';
    const ind = String(raw.industry || 'Equities').trim() || 'Equities';
    return { sector: sec, industry: ind };
  }
  return { sector: 'Equities', industry: 'Equities' };
}

async function fetchHistoricalBenchmarkMap(fromDateStr: string): Promise<{ byDate: Map<string, number>; latestClose: number | null }> {
  const byDate = new Map<string, number>();
  let latestClose: number | null = null;
  const startDate = new Date(fromDateStr + 'T00:00:00Z');
  startDate.setDate(startDate.getDate() - 10);
  const endDate = new Date();

  for (const ticker of ['^CRSLDX', '^NSEI']) {
    try {
      const res: any = await Promise.race([
        yahooFinance.chart(ticker, { period1: startDate, period2: endDate, interval: '1d' }, { validateResult: false }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Benchmark chart timeout')), 8000))
      ]);
      const quotes = Array.isArray(res?.quotes) ? res.quotes : [];
      for (const q of quotes) {
        if (q?.date && typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0) {
          const d = new Date(q.date);
          const iso = d.toISOString().slice(0, 10);
          const val = Number(q.close.toFixed(2));
          byDate.set(iso, val);
          latestClose = val;
        }
      }
      if (byDate.size > 0) {
        console.log(`[BullSnort Backfill] Loaded ${byDate.size} real benchmark closes from ${ticker} (latest: ${latestClose})`);
        break;
      }
    } catch (e: any) {
      console.warn(`[BullSnort Backfill] Benchmark fetch notice (${ticker}):`, e?.message || e);
    }
  }
  return { byDate, latestClose };
}

function lookupBenchmarkClose(byDate: Map<string, number>, sortedDates: string[], targetDate: string): number | null {
  const exact = byDate.get(targetDate);
  if (exact !== undefined) return exact;
  // Nearest prior trading session
  let lo = 0;
  let hi = sortedDates.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedDates[mid] <= targetDate) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best >= 0 ? (byDate.get(sortedDates[best]) ?? null) : null;
}

const NSE_MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
};

function parseNseBhavDate(raw: string): string | null {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!m) return null;
  const mm = NSE_MONTHS[m[2].toUpperCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
}

async function fetchNseBhavcopyCsv(ddmmyyyy: string): Promise<string | null> {
  const urls = [
    `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_${ddmmyyyy}.csv`,
    `https://archives.nseindia.com/products/content/sec_bhavdata_full_${ddmmyyyy}.csv`
  ];
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'text/csv,*/*',
    'Referer': 'https://www.nseindia.com/'
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    let saw404 = true;
    for (const url of urls) {
      try {
        const resp = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
        if (!resp.ok) {
          if (resp.status !== 404) saw404 = false;
          continue;
        }
        const text = await resp.text();
        if (text && text.includes('SYMBOL') && text.includes('CLOSE_PRICE') && text.includes('DELIV_PER')) {
          return text;
        }
      } catch {
        saw404 = false;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (saw404) break;
    await new Promise((r) => setTimeout(r, 350));
  }
  return null;
}

/**
 * Automatically downloads official NSE SecBhavdata CSVs for missed weekdays
 * and persists full OHLCV + Delivery % into DailyBar so weekend Backfills
 * require zero manual prerequisites.
 */
async function syncMissingNseBhavcopyBars(prisma: PrismaClient, lookbackDays: number): Promise<{ syncedDates: string[]; totalRows: number }> {
  const existingCounts = await prisma.dailyBar.groupBy({
    by: ['tradeDate'],
    _count: { symbol: true },
    orderBy: { tradeDate: 'desc' }
  });

  const countByDate = new Map<string, number>();
  const fullDates = new Set<string>();
  let latestFullDate: string | null = null;
  for (const row of existingCounts) {
    countByDate.set(row.tradeDate, row._count.symbol);
    if (row._count.symbol >= 500) {
      fullDates.add(row.tradeDate);
      if (!latestFullDate) latestFullDate = row.tradeDate;
    }
  }

  // Build candidate weekdays from today (IST) backwards
  const nowIstIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const todayUtc = new Date(nowIstIso + 'T12:00:00Z');
  const maxCalDays = Math.min(45, Math.max(14, Math.ceil(lookbackDays * 1.55) + 5));

  const candidateDays: { iso: string; ddmmyyyy: string }[] = [];
  for (let offset = 0; offset <= maxCalDays; offset++) {
    const d = new Date(todayUtc.getTime() - offset * 86400000);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue; // Skip Sat/Sun
    const yyyy = String(d.getUTCFullYear());
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;

    if (fullDates.has(iso)) {
      // Stop once we hit already-synced dates older than our gap window
      if (latestFullDate && iso <= latestFullDate && offset > Math.ceil(lookbackDays * 1.5)) break;
      continue;
    }
    candidateDays.push({ iso, ddmmyyyy: `${dd}${mm}${yyyy}` });
  }

  if (candidateDays.length === 0) {
    return { syncedDates: [], totalRows: 0 };
  }

  // Sync oldest missing day first so DB stays chronologically consistent
  candidateDays.reverse();
  const syncedDates: string[] = [];
  let totalRows = 0;

  for (let idx = 0; idx < candidateDays.length; idx++) {
    const cand = candidateDays[idx];
    backfillStatus.currentDate = `Syncing NSE EOD Bhavcopy ${cand.iso} (${idx + 1}/${candidateDays.length})...`;
    backfillStatus.percent = Math.max(3, Math.min(25, Math.round(((idx + 1) / candidateDays.length) * 25)));

    const csv = await fetchNseBhavcopyCsv(cand.ddmmyyyy);
    if (!csv) continue;

    const lines = csv.split(/\r?\n/);
    if (lines.length < 2) continue;

    const header = lines[0].split(',').map((h) => h.trim().toUpperCase());
    const symIdx = header.indexOf('SYMBOL');
    const seriesIdx = header.indexOf('SERIES');
    const dateIdx = header.indexOf('DATE1');
    const prevIdx = header.indexOf('PREV_CLOSE');
    const openIdx = header.indexOf('OPEN_PRICE');
    const highIdx = header.indexOf('HIGH_PRICE');
    const lowIdx = header.indexOf('LOW_PRICE');
    const closeIdx = header.indexOf('CLOSE_PRICE');
    const volIdx = header.indexOf('TTL_TRD_QNTY');
    const turnIdx = header.indexOf('TURNOVER_LACS');
    const delivQtyIdx = header.indexOf('DELIV_QTY');
    const delivPctIdx = header.indexOf('DELIV_PER');

    if (symIdx === -1 || closeIdx === -1 || dateIdx === -1) continue;

    let actualTradeDate: string | null = null;
    const bySymbol = new Map<string, { priority: number; row: any }>();

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const cols = line.split(',').map((c) => c.trim());
      const sym = (cols[symIdx] || '').toUpperCase();
      const series = (cols[seriesIdx] || 'EQ').toUpperCase();
      if (!sym || !['EQ', 'BE', 'SM', 'ST', 'BZ'].includes(series)) continue;

      const parsedDate = parseNseBhavDate(cols[dateIdx]);
      if (!parsedDate) continue;
      if (!actualTradeDate) actualTradeDate = parsedDate;

      const close = parseFloat(cols[closeIdx]);
      if (!Number.isFinite(close) || close <= 0) continue;

      const open = parseFloat(cols[openIdx]);
      const high = parseFloat(cols[highIdx]);
      const low = parseFloat(cols[lowIdx]);
      const prevClose = parseFloat(cols[prevIdx]);
      const volume = parseInt(cols[volIdx], 10);
      const turnoverLacs = parseFloat(cols[turnIdx]);
      const delivQty = parseInt(cols[delivQtyIdx], 10);
      const delivPct = parseFloat(cols[delivPctIdx]);

      const safeOpen = Number.isFinite(open) && open > 0 ? open : close;
      const safeHigh = Number.isFinite(high) && high > 0 ? high : Math.max(safeOpen, close);
      const safeLow = Number.isFinite(low) && low > 0 ? low : Math.min(safeOpen, close);
      const safePrev = Number.isFinite(prevClose) && prevClose > 0 ? prevClose : null;
      const safeVol = Number.isFinite(volume) && volume >= 0 ? volume : 0;
      const safeTurn = Number.isFinite(turnoverLacs) && turnoverLacs >= 0 ? Math.round(turnoverLacs * 100000) : null;
      const safeDelivQty = Number.isFinite(delivQty) && delivQty >= 0 ? delivQty : null;
      const safeDelivPct = Number.isFinite(delivPct) && delivPct >= 0 ? Number(delivPct.toFixed(2)) : null;

      const gapPct = safePrev ? Number((((safeOpen - safePrev) / safePrev) * 100).toFixed(2)) : null;
      const closeLoc = safeHigh > safeLow ? Number(((close - safeLow) / (safeHigh - safeLow)).toFixed(3)) : 0.5;
      const priceChangePct = safePrev ? Number((((close - safePrev) / safePrev) * 100).toFixed(2)) : null;
      const intradayRangePct = safeLow > 0 ? Number((((safeHigh - safeLow) / safeLow) * 100).toFixed(2)) : null;

      const priority = series === 'EQ' ? 2 : 1;
      const existing = bySymbol.get(sym);
      if (existing && existing.priority >= priority) continue;

      bySymbol.set(sym, {
        priority,
        row: {
          symbol: sym,
          exchange: 'NSE',
          tradeDate: parsedDate,
          open: safeOpen,
          high: safeHigh,
          low: safeLow,
          close,
          volume: safeVol,
          deliveryQty: safeDelivQty,
          deliveryPct: safeDelivPct,
          turnover: safeTurn,
          prevClose: safePrev,
          gapPct,
          closeLoc,
          priceChangePct,
          intradayRangePct
        }
      });
    }

    if (!actualTradeDate || bySymbol.size < 200 || fullDates.has(actualTradeDate)) {
      continue;
    }

    const rowsToInsert = Array.from(bySymbol.values()).map((v) => v.row);
    try {
      // Replace partial on-demand rows for this date with authoritative full NSE Bhavcopy
      if ((countByDate.get(actualTradeDate) || 0) > 0) {
        await prisma.dailyBar.deleteMany({
          where: { exchange: 'NSE', tradeDate: actualTradeDate }
        });
      }
      const chunkSize = 500;
      for (let c = 0; c < rowsToInsert.length; c += chunkSize) {
        await prisma.dailyBar.createMany({
          data: rowsToInsert.slice(c, c + chunkSize),
          skipDuplicates: true
        });
      }
      fullDates.add(actualTradeDate);
      countByDate.set(actualTradeDate, rowsToInsert.length);
      syncedDates.push(actualTradeDate);
      totalRows += rowsToInsert.length;
      console.log(`[BullSnort Backfill] Synced NSE Bhavcopy ${actualTradeDate}: ${rowsToInsert.length} symbols.`);
    } catch (dbErr: any) {
      console.warn(`[BullSnort Backfill] Bhavcopy DB write notice for ${actualTradeDate}:`, dbErr?.message || dbErr);
    }
  }

  return { syncedDates, totalRows };
}

function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

const BASE_LOOKBACK_DAYS = 126;
const BASE_NO_NEW_LOW_WINDOW = 10;
const MIN_ROWS_REQUIRED = 230;
const VOL_AVG_PERIOD = 20;
const VOL_SURGE_MIN = 3.0;
const CLOSE_POSITION_MIN = 0.65;
const MIN_GAP_HISTORY = 10.0;
const MAX_CURRENT_GAP = 5.0;

function scoreBaseAccumulation(
  close: number[],
  volume: number[],
  dma200: number[],
  lookback: number = BASE_LOOKBACK_DAYS
) {
  const startIdx = Math.max(0, close.length - lookback);
  const baseClose = close.slice(startIdx);
  const baseVolume = volume.slice(startIdx);
  const baseDma = dma200.slice(startIdx);

  const volBelow: number[] = [];
  for (let i = 0; i < baseClose.length; i++) {
    if (baseClose[i] < baseDma[i]) {
      volBelow.push(baseVolume[i]);
    }
  }

  const pivots: number[] = [];
  const pLookback = 2;
  for (let i = pLookback; i < volBelow.length - pLookback; i++) {
    const val = volBelow[i];
    let isMax = true;
    for (let k = i - pLookback; k <= i + pLookback; k++) {
      if (volBelow[k] > val) {
        isMax = false;
        break;
      }
    }
    if (isMax) {
      pivots.push(i);
    }
  }
  const nPivots = pivots.length;

  const nSurges: number[] = [];
  const avgPeriod = 20;
  const surgeMultiplier = 2.0;
  for (let i = 0; i < volBelow.length; i++) {
    const start = Math.max(0, i - avgPeriod + 1);
    const slice = volBelow.slice(start, i + 1);
    const avg = slice.reduce((sum, v) => sum + v, 0) / slice.length;
    if (i >= avgPeriod - 1 && volBelow[i] >= avg * surgeMultiplier) {
      nSurges.push(i);
    }
  }
  const n_surges = nSurges.length;

  const pivotScore = Math.min(nPivots / 5.0, 1.0) * 100;
  const surgeScore = Math.min(n_surges / 3.0, 1.0) * 100;
  const accumulationScore = pivotScore * 0.5 + surgeScore * 0.5;

  return {
    n_pivots: nPivots,
    n_surges: n_surges,
    pivot_score: pivotScore,
    surge_score: surgeScore,
    accumulation_score: accumulationScore
  };
}

function computeBullSnortFinalScore(
  vol_ratio: number,
  vol_surge_min: number,
  pct_change: number,
  close_position: number,
  accum_score: number,
  current_gap: number,
  max_gap_6mo: number,
  max_current_gap: number = MAX_CURRENT_GAP,
  min_gap_history: number = MIN_GAP_HISTORY
): number {
  const weights = {
    vol_ratio: 0.2,
    pct_change: 0.15,
    close_position: 0.15,
    accum_score: 0.3,
    gap: 0.1,
    max_gap_6mo: 0.1
  };

  const vol_norm = Math.min(vol_ratio / vol_surge_min, 1.0);
  const pct_norm = Math.min(pct_change / 5.0, 1.0);
  const close_norm = close_position;
  const gap_norm = max_current_gap ? 1.0 - current_gap / max_current_gap : 0.0;
  const max_gap_norm = Math.min(max_gap_6mo / min_gap_history, 1.0);

  const score =
    weights.vol_ratio * vol_norm +
    weights.pct_change * pct_norm +
    weights.close_position * close_norm +
    weights.accum_score * (accum_score / 100.0) +
    weights.gap * gap_norm +
    weights.max_gap_6mo * max_gap_norm;

  return Math.round(score * 100 * 100) / 100;
}

function runBullSnortOnSlice(sym: string, barsSlice: any[]): any | null {
  if (barsSlice.length < MIN_ROWS_REQUIRED) return null;

  const closes = barsSlice.map((b) => Number(b.close || 0));
  const highs = barsSlice.map((b) => Number(b.high || 0));
  const lows = barsSlice.map((b) => Number(b.low || 0));
  const volumes = barsSlice.map((b) => Number(b.volume || 0));

  const deliveryPcts: (number | null)[] = barsSlice.map((b) => {
    if (b.deliveryPct !== null && b.deliveryPct !== undefined && Number(b.deliveryPct) > 0) {
      return Number(b.deliveryPct);
    }
    return null;
  });
  const effectiveVolumes = volumes.map((vol, i) => {
    const dPct = deliveryPcts[i];
    return dPct !== null && dPct > 0 ? vol * (dPct / 100) : vol;
  });

  // 1. Delivery % gate (matching server.ts line 16683: >= 35.0% when exchange delivery data is present)
  const today_delivery_pct = deliveryPcts[deliveryPcts.length - 1];
  if (today_delivery_pct !== null && today_delivery_pct < 35.0) return null;

  // 2. 200 DMA calculation via O(N) sliding sum
  const dma200: number[] = new Array(closes.length);
  let sum200 = 0;
  for (let i = 0; i < closes.length; i++) {
    sum200 += closes[i];
    if (i >= 200) sum200 -= closes[i - 200];
    dma200[i] = i < 199 ? NaN : (sum200 / 200);
  }
  const lastDMA = dma200[dma200.length - 1];
  if (isNaN(lastDMA) || lastDMA <= 0) return null;

  // 3. Phase 1 - Deep downtrend (maxGap6mo >= 10.0%) & 200 DMA still declining (norm_slope < 0)
  const gapSeries: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    if (isNaN(dma200[i])) gapSeries.push(NaN);
    else gapSeries.push(((dma200[i] - closes[i]) / closes[i]) * 100);
  }
  const last126Gaps = gapSeries.slice(-BASE_LOOKBACK_DAYS).filter((g) => !isNaN(g));
  if (last126Gaps.length === 0) return null;

  const maxGap6mo = Math.max(...last126Gaps);
  if (maxGap6mo < MIN_GAP_HISTORY) return null;

  const dma_slope = (dma200[dma200.length - 1] - dma200[dma200.length - 21]) / 20;
  const norm_slope = (dma_slope / lastDMA) * 100;
  if (norm_slope >= 0) return null;

  // 4. Phase 2 – Base formation (no new 10-day low) & proximity to 200 DMA ([-5.0%, +5.0%])
  const recentLows = closes.slice(-(BASE_NO_NEW_LOW_WINDOW + 1), -1);
  const lastClose = closes[closes.length - 1];
  if (recentLows.length > 0) {
    const minRecentLow = Math.min(...recentLows);
    if (lastClose < minRecentLow) return null;
  }

  const currentGap = ((lastDMA - lastClose) / lastClose) * 100;
  if (currentGap < -5.0 || currentGap > MAX_CURRENT_GAP) return null;

  // 5. Phase 3 – Score base accumulation
  const accum = scoreBaseAccumulation(closes, effectiveVolumes, dma200, BASE_LOOKBACK_DAYS);

  // 6. Phase 4 – Candlestick breakout (vol_ratio >= 3.0, today_close > prev_close, close_position >= 0.65)
  const today_close = lastClose;
  const prev_close = closes[closes.length - 2] || today_close;
  const today_high = highs[highs.length - 1];
  const today_low = lows[lows.length - 1];
  const today_vol = volumes[volumes.length - 1];
  const sliceVol = volumes.slice(-(VOL_AVG_PERIOD + 1), -1);
  const avg_vol = sliceVol.reduce((s, v) => s + v, 0) / (sliceVol.length || 1);
  const vol_ratio = avg_vol > 0 ? today_vol / avg_vol : 0.0;

  const is_vol_surge = vol_ratio >= VOL_SURGE_MIN;
  const is_positive = today_close > prev_close;
  const candle_range = today_high - today_low;
  if (candle_range <= 0) return null;

  const close_position = (today_close - today_low) / candle_range;
  const is_strong_close = close_position >= CLOSE_POSITION_MIN;

  if (!is_vol_surge || !is_positive || !is_strong_close) return null;

  // 7. Weekly Trend Gate (Weinstein Stage Analysis: reject Stage 3 Distribution)
  const weeklyBarsMap = new Map<string, { close: number; high: number; low: number; volume: number }>();
  for (let i = 0; i < barsSlice.length; i++) {
    const b = barsSlice[i];
    const d = new Date(b.tradeDate);
    const year = d.getFullYear();
    const target = new Date(d.valueOf());
    const dayNr = (d.getDay() + 6) % 7;
    target.setDate(target.getDate() - dayNr + 3);
    const firstThursday = target.valueOf();
    target.setMonth(0, 1);
    if (target.getDay() !== 4) {
      target.setMonth(0, 1 + ((4 - target.getDay() + 7) % 7));
    }
    const weekNum = 1 + Math.ceil((firstThursday - target.valueOf()) / 604800000);
    const weekKey = `${year}-W${String(weekNum).padStart(2, '0')}`;

    let wBar = weeklyBarsMap.get(weekKey);
    if (!wBar) {
      wBar = { close: Number(b.close || 0), high: Number(b.high || 0), low: Number(b.low || 0), volume: Number(b.volume || 0) };
      weeklyBarsMap.set(weekKey, wBar);
    } else {
      wBar.close = Number(b.close || 0);
      wBar.high = Math.max(wBar.high, Number(b.high || 0));
      wBar.low = Math.min(wBar.low, Number(b.low || 0));
      wBar.volume += Number(b.volume || 0);
    }
  }
  const sortedWeekKeys = Array.from(weeklyBarsMap.keys()).sort();
  const weeklyBars = sortedWeekKeys.map((k) => weeklyBarsMap.get(k)!);
  const wCloses = weeklyBars.map((w) => w.close);
  if (wCloses.length >= 35) {
    let sum30 = 0;
    for (let k = wCloses.length - 30; k < wCloses.length; k++) sum30 += wCloses[k];
    const lastWSMA30 = sum30 / 30;
    let sum30Prev = 0;
    for (let k = wCloses.length - 34; k < wCloses.length - 4; k++) sum30Prev += wCloses[k];
    const prevWSMA30_4 = sum30Prev / 30;
    const smaSlopePct = prevWSMA30_4 > 0 ? ((lastWSMA30 - prevWSMA30_4) / prevWSMA30_4) * 100 : 0;

    let lastWEMA10 = wCloses[0];
    const mult10 = 2 / 11;
    for (let i = 1; i < wCloses.length; i++) {
      lastWEMA10 = (wCloses[i] - lastWEMA10) * mult10 + lastWEMA10;
    }
    const lastWClose = wCloses[wCloses.length - 1];
    if (lastWClose >= lastWSMA30 && smaSlopePct > 0.35 && smaSlopePct < 0.6 && lastWClose < lastWEMA10) {
      return null; // Stage 3 Distribution
    }
  }

  // Compute real base duration in months from sessions spent below 200 DMA
  const lookbackStart = Math.max(0, closes.length - BASE_LOOKBACK_DAYS);
  let daysBelow200 = 0;
  for (let i = lookbackStart; i < closes.length; i++) {
    if (!isNaN(dma200[i]) && closes[i] < dma200[i]) daysBelow200++;
  }
  const realBaseMonths = Math.max(1.0, Number((daysBelow200 / 21).toFixed(1)));

  const finalScore = computeBullSnortFinalScore(
    vol_ratio,
    VOL_SURGE_MIN,
    ((today_close - prev_close) / prev_close) * 100,
    close_position,
    accum.accumulation_score,
    currentGap,
    maxGap6mo,
    MAX_CURRENT_GAP,
    MIN_GAP_HISTORY
  );

  // Moving average values
  const ema9 = calculateEMA(closes, 9);
  const ema21 = calculateEMA(closes, 21);
  const sma50 = calculateSMA(closes, 50);

  // Lowest volume check
  const lowestVolPeriod = checkLowestVol(volumes);

  const lastBar = barsSlice[barsSlice.length - 1];
  const rawTurnover = Number(lastBar?.turnover || 0);
  const turnoverCr = rawTurnover > 0
    ? Number((rawTurnover / 1e7).toFixed(2))
    : (today_vol > 0 && today_close > 0 ? Number(((today_vol * today_close) / 1e7).toFixed(2)) : null);

  return {
    symbol: sym,
    entryPrice: Number(today_close.toFixed(2)),
    dma200: Number(lastDMA.toFixed(2)),
    surgeRatio: Number(vol_ratio.toFixed(2)),
    baseMonths: realBaseMonths,
    accumulationScore: accum.accumulation_score,
    finalScore,
    volume: today_vol,
    avgVolume: Math.round(avg_vol),
    deliveryPct: today_delivery_pct !== null ? Number(today_delivery_pct.toFixed(1)) : null,
    turnoverCr,
    ema9,
    ema21,
    sma50,
    lowestVolPeriod
  };
}

function calculateEMA(closes: number[], period: number): number | null {
  if (closes.length < period) return null;
  const k = 2 / (period + 1);
  let ema = closes.slice(0, period).reduce((s, c) => s + c, 0) / period;
  for (let i = period; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
  }
  return Number(ema.toFixed(2));
}

function calculateSMA(closes: number[], period: number): number | null {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  const sum = slice.reduce((s, c) => s + c, 0);
  return Number((sum / period).toFixed(2));
}

function checkLowestVol(volumes: number[]): 'Y' | 'Q' | 'M' | null {
  if (volumes.length < 21) return null;
  const todayVol = volumes[volumes.length - 1];
  if (todayVol <= 0) return null;

  if (volumes.length >= 250) {
    const minYear = Math.min(...volumes.slice(-250, -1));
    if (todayVol <= minYear) return 'Y';
  }
  if (volumes.length >= 63) {
    const minQuarter = Math.min(...volumes.slice(-63, -1));
    if (todayVol <= minQuarter) return 'Q';
  }
  const minMonth = Math.min(...volumes.slice(-21, -1));
  if (todayVol <= minMonth) return 'M';

  return null;
}

/**
 * Returns the current status of the Bull Snort backfill job
 */
export function getBullSnortBackfillStatus(): BullSnortBackfillStatus {
  return { ...backfillStatus };
}

/**
 * Initiates the asynchronous Bull Snort performance backfill job
 */
export async function startBullSnortBackfill(
  prisma: PrismaClient,
  options: BullSnortBackfillOptions = {}
): Promise<{ started: boolean; message: string; status: BullSnortBackfillStatus }> {
  if (backfillStatus.running) {
    return {
      started: false,
      message: 'A Bull Snort backfill job is already running in background.',
      status: getBullSnortBackfillStatus()
    };
  }

  const lookbackDays = options.lookbackDays !== undefined && options.lookbackDays > 0 ? options.lookbackDays : 90;
  const clean = options.clean === true;
  const maxCandidates = options.maxCandidatesPerDay || 15;

  backfillStatus = {
    running: true,
    totalDates: 0,
    processedDates: 0,
    currentDate: null,
    totalPicksCreated: 0,
    percent: 0,
    error: null,
    startedAt: new Date().toISOString(),
    completedAt: null,
    lookbackDays
  };

  // Launch background job asynchronously
  executeBackfillJob(prisma, lookbackDays, clean, maxCandidates, options.onComplete).catch((err) => {
    console.error('[BullSnort Backfill] Job fatal error:', err);
    backfillStatus.running = false;
    backfillStatus.error = err?.message || String(err);
    backfillStatus.completedAt = new Date().toISOString();
  });

  return {
    started: true,
    message: `Bull Snort backfill job started across ${lookbackDays} trading sessions.`,
    status: getBullSnortBackfillStatus()
  };
}

async function executeBackfillJob(
  prisma: PrismaClient,
  lookbackDays: number,
  clean: boolean,
  maxCandidates: number,
  onComplete?: () => void
): Promise<void> {
  console.log(`[BullSnort Backfill] Beginning execution. Lookback: ${lookbackDays} days, Clean: ${clean}`);

  try {
    // 0. Automatically sync missing NSE EOD Bhavcopy sessions into DailyBar before replaying
    backfillStatus.currentDate = 'Checking for missed NSE trading days...';
    const bhavSync = await syncMissingNseBhavcopyBars(prisma, lookbackDays).catch((err) => {
      console.warn('[BullSnort Backfill] EOD Bhavcopy catch-up notice:', err?.message || err);
      return { syncedDates: [], totalRows: 0 };
    });
    if (bhavSync.syncedDates.length > 0) {
      console.log(`[BullSnort Backfill] Auto-synced ${bhavSync.syncedDates.length} missed NSE sessions (${bhavSync.totalRows} bars): ${bhavSync.syncedDates.join(', ')}`);
    }

    // 1. Fetch valid trading dates from dailyBar database
    const rawDates = await prisma.dailyBar.groupBy({
      by: ['tradeDate'],
      _count: { symbol: true },
      orderBy: { tradeDate: 'asc' }
    });

    // Accept active market sessions present in the database
    const validDates = rawDates.filter((d) => d._count.symbol >= 100).map((d) => d.tradeDate);
    if (validDates.length === 0) {
      throw new Error('No valid trading dates with daily bars found in the database.');
    }

    const scanDatesToRun = validDates.slice(-lookbackDays);
    const eligibleDates = scanDatesToRun.filter((d) => validDates.indexOf(d) >= MIN_ROWS_REQUIRED);
    const scanDateSet = new Set(eligibleDates);

    backfillStatus.totalDates = scanDatesToRun.length;
    backfillStatus.currentDate = 'Loading Nifty benchmark closes...';
    console.log(
      `[BullSnort Backfill] Found ${validDates.length} market dates. Running ${scanDatesToRun.length} dates from ${scanDatesToRun[0]} to ${scanDatesToRun[scanDatesToRun.length - 1]}`
    );

    // 2. Determine earliest date required (260 trading dates before first scan date so EVERY scan date has >= 230 bars)
    const firstScanIdx = validDates.indexOf(scanDatesToRun[0]);
    const minDateIdx = Math.max(0, firstScanIdx - 260);
    const minDateNeeded = validDates[minDateIdx];

    // 2b. Fetch real Nifty 500 (^CRSLDX, fallback ^NSEI) historical benchmark closes for accurate Alpha
    const { byDate: benchByDate, latestClose: benchLatestClose } = await fetchHistoricalBenchmarkMap(scanDatesToRun[0]);
    const benchSortedDates = Array.from(benchByDate.keys()).sort();

    // 2c. Discover distinct symbols traded during the scan window
    backfillStatus.currentDate = 'Discovering active NSE symbols...';
    const activeSymRows = await prisma.dailyBar.groupBy({
      by: ['symbol'],
      where: {
        tradeDate: { gte: scanDatesToRun[0] }
      }
    });
    const allSymbols = Array.from(
      new Set(activeSymRows.map((r) => (r.symbol || '').toUpperCase().trim()).filter(Boolean))
    ).sort();
    console.log(`[BullSnort Backfill] Streaming ${allSymbols.length} symbols in 250-symbol chunks from ${minDateNeeded}...`);

    // 3. Stream in low-memory 250-symbol chunks to avoid loading 500k+ rows into RAM at once
    const candidatesByDate = new Map<string, BullSnortPickRecord[]>();
    for (const d of eligibleDates) candidatesByDate.set(d, []);

    const CHUNK_SIZE = 250;
    let totalMatched = 0;

    for (let c = 0; c < allSymbols.length; c += CHUNK_SIZE) {
      const chunkSymbols = allSymbols.slice(c, c + CHUNK_SIZE);
      const batchNum = Math.floor(c / CHUNK_SIZE) + 1;
      const totalBatches = Math.ceil(allSymbols.length / CHUNK_SIZE);
      backfillStatus.currentDate = `Scanning NSE batch ${batchNum}/${totalBatches} (${Math.min(c + CHUNK_SIZE, allSymbols.length)}/${allSymbols.length} stocks)`;
      backfillStatus.processedDates = Math.min(
        scanDatesToRun.length,
        Math.floor(((c + chunkSymbols.length) / Math.max(1, allSymbols.length)) * scanDatesToRun.length)
      );
      backfillStatus.percent = Math.min(92, Math.round(((c + chunkSymbols.length) / Math.max(1, allSymbols.length)) * 90));

      const chunkBars = await prisma.dailyBar.findMany({
        where: {
          symbol: { in: chunkSymbols },
          tradeDate: { gte: minDateNeeded }
        },
        select: {
          symbol: true,
          tradeDate: true,
          open: true,
          high: true,
          low: true,
          close: true,
          volume: true,
          turnover: true,
          deliveryPct: true
        },
        orderBy: [{ symbol: 'asc' }, { tradeDate: 'asc' }]
      });

      const barsBySym = new Map<string, any[]>();
      for (const b of chunkBars) {
        const s = (b.symbol || '').toUpperCase().trim();
        if (!s) continue;
        let list = barsBySym.get(s);
        if (!list) {
          list = [];
          barsBySym.set(s, list);
        }
        list.push(b);
      }

      for (const sym of chunkSymbols) {
        const symBars = barsBySym.get(sym);
        if (!symBars || symBars.length < MIN_ROWS_REQUIRED) continue;

        // Precompute current-day indicators once per symbol instead of repeating per scan date
        const latestBar = symBars[symBars.length - 1];
        const currentPrice = latestBar ? Number((latestBar.close || 0).toFixed(2)) : 0;
        const latestCloses = symBars.map((b) => Number(b.close || 0)).filter((v) => v > 0);
        const curEma9 = calculateEMA(latestCloses, 9);
        const curEma21 = calculateEMA(latestCloses, 21);
        const curSma50 = calculateSMA(latestCloses, 50);
        const curDma200 = calculateSMA(latestCloses, 200);
        const recent21Bars = symBars.slice(-21);
        const high1m = Math.max(...recent21Bars.map((b) => Number(b.high || b.close || 0)));
        const dist1mHighPct = high1m > 0 && currentPrice > 0 ? Number((((currentPrice - high1m) / high1m) * 100).toFixed(2)) : null;
        const is1mHigh = dist1mHighPct !== null && dist1mHighPct >= -0.3;
        const isNear1mHigh = dist1mHighPct !== null && dist1mHighPct >= -3.0;
        const { sector: sec, industry: ind } = resolveSectorIndustry(sym);

        // Scan only indices whose tradeDate is in our target window
        for (let idx = MIN_ROWS_REQUIRED - 1; idx < symBars.length; idx++) {
          const scanDate = symBars[idx].tradeDate;
          if (!scanDateSet.has(scanDate)) continue;

          const barsUpToScan = symBars.slice(0, idx + 1);
          const result = runBullSnortOnSlice(sym, barsUpToScan);
          if (!result) continue;

          const entryPrice = result.entryPrice;
          const curP = currentPrice > 0 ? currentPrice : entryPrice;
          const returnPct = Number((((curP - entryPrice) / entryPrice) * 100).toFixed(2));

          let highestHigh = entryPrice;
          let lowestLow = entryPrice;
          let ret1w: number | null = null;
          let ret2w: number | null = null;
          let ret1m: number | null = null;
          let ret3m: number | null = null;

          for (let fIdx = idx; fIdx < symBars.length; fIdx++) {
            const fb = symBars[fIdx];
            const h = Number(fb.high || fb.close || entryPrice);
            const l = Number(fb.low || fb.close || entryPrice);
            if (h > highestHigh) highestHigh = h;
            if (l < lowestLow) lowestLow = l;

            const daysElapsed = fIdx - idx;
            const barRet = Number((((fb.close - entryPrice) / entryPrice) * 100).toFixed(2));
            if (daysElapsed === 5 && ret1w === null) ret1w = barRet;
            if (daysElapsed === 10 && ret2w === null) ret2w = barRet;
            if (daysElapsed === 21 && ret1m === null) ret1m = barRet;
            if (daysElapsed === 63 && ret3m === null) ret3m = barRet;
          }

          const maxGainPct = Number((((highestHigh - entryPrice) / entryPrice) * 100).toFixed(2));
          const maxDdPct = Number((((lowestLow - entryPrice) / entryPrice) * 100).toFixed(2));

          let status = 'ACTIVE';
          if (returnPct >= 20 || maxGainPct >= 25) status = 'MULTI_BAGGER (>+20%)';
          else if (returnPct >= 10 || maxGainPct >= 15) status = 'WINNER (>+10%)';
          else if (returnPct <= -8 || maxDdPct <= -10) status = 'STOPPED_OUT (<-8%)';
          else if (returnPct < 0) status = 'UNDERPERFORMING';

          const benchEntryClose = lookupBenchmarkClose(benchByDate, benchSortedDates, scanDate);
          const benchCurrClose = benchLatestClose ?? benchEntryClose;
          const benchmarkReturnPct = (benchEntryClose && benchCurrClose && benchEntryClose > 0)
            ? Number((((benchCurrClose - benchEntryClose) / benchEntryClose) * 100).toFixed(2))
            : 0;
          const alphaPct = Number((returnPct - benchmarkReturnPct).toFixed(2));

          const maData = computeMAStructure(
            curP,
            curEma9 ?? result.ema9,
            curEma21 ?? result.ema21,
            curSma50 ?? result.sma50,
            curDma200 ?? result.dma200,
            returnPct
          );

          const surgeRatio = result.surgeRatio;
          const isBlue = surgeRatio >= 1.5 && surgeRatio < 2.5;
          const isGreen = surgeRatio >= 2.0;
          const isOrange = surgeRatio <= 0.6;

          const pickRecord: BullSnortPickRecord = {
            id: `pick_${scanDate}_${sym}`,
            scan_date: scanDate,
            symbol: sym,
            company_name: sym,
            sector: sec,
            industry: ind,
            entry_price: entryPrice,
            dma_200: result.dma200,
            base_months: result.baseMonths,
            surge_ratio: surgeRatio,
            current_price: curP,
            benchmark_entry_close: benchEntryClose,
            benchmark_current_close: benchCurrClose,
            return_pct: returnPct,
            benchmark_return_pct: benchmarkReturnPct,
            alpha_pct: alphaPct,
            ret_1w: ret1w,
            ret_2w: ret2w,
            ret_1m: ret1m,
            ret_3m: ret3m,
            ret_6m: null,
            max_gain_pct: maxGainPct,
            max_drawdown_pct: maxDdPct,
            volume: result.volume,
            avg_volume: result.avgVolume,
            rvol: surgeRatio,
            scan_volume: result.volume,
            scan_surge_ratio: surgeRatio,
            delivery_pct: result.deliveryPct,
            turnover_cr: result.turnoverCr,
            is_blue_bar: isBlue,
            is_green_bar: isGreen,
            is_orange_bar: isOrange,
            lowest_vol_period: result.lowestVolPeriod,
            lowest_vol_desc: result.lowestVolPeriod ? `Volume lowest on the ${result.lowestVolPeriod === 'Y' ? 'Year' : result.lowestVolPeriod === 'Q' ? 'Quarter' : 'Month'}` : null,
            high_1m: high1m > 0 ? Number(high1m.toFixed(2)) : null,
            dist_1m_high_pct: dist1mHighPct,
            is_1m_high: is1mHigh,
            is_near_1m_high: isNear1mHigh,
            ema_9: maData.ema_9,
            ema_21: maData.ema_21,
            sma_50: maData.sma_50,
            sma_200: maData.dma_200,
            ma_structure: maData.ma_structure,
            ma_structure_desc: maData.ma_structure_desc,
            dist_ema9_pct: maData.dist_ema9_pct,
            dist_ema21_pct: maData.dist_ema21_pct,
            dist_sma50_pct: maData.dist_sma50_pct,
            dist_dma200_pct: maData.dist_dma200_pct,
            status,
            created_at: `${scanDate}T15:30:00.000Z`,
            updated_at: new Date().toISOString()
          };

          candidatesByDate.get(scanDate)?.push(pickRecord);
          totalMatched++;
        }
      }

      backfillStatus.totalPicksCreated = totalMatched;
      // Micro-pause to prevent blocking the Node.js event loop and let GC reclaim chunk bars
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    // 4. Merge top N candidates per day into store
    backfillStatus.currentDate = 'Saving picks & verifying Nifty benchmarks...';
    backfillStatus.percent = 95;
    let store = loadStore();
    if (clean) {
      store = { snapshots: {}, picks: {} };
    } else {
      if (!store.snapshots) store.snapshots = {};
      if (!store.picks) store.picks = {};
    }

    let newlyCreatedOrUpdated = 0;
    const zeroMatchDates: string[] = [];
    for (const scanDate of eligibleDates) {
      const candidatesForDate = candidatesByDate.get(scanDate) || [];
      candidatesForDate.sort((a, b) => (b.surge_ratio || 0) - (a.surge_ratio || 0));
      const topCandidates = candidatesForDate.slice(0, maxCandidates);

      const snapBenchClose = lookupBenchmarkClose(benchByDate, benchSortedDates, scanDate);
      const snapRecord: BullSnortSnapshotRecord = {
        id: `bs_snap_${scanDate}`,
        scan_date: scanDate,
        total_candidates: topCandidates.length,
        benchmark_close: snapBenchClose,
        created_at: `${scanDate}T15:30:00.000Z`
      };

      // Always record the snapshot even when 0 strict candidates matched so the user sees the session was scanned
      store.snapshots[scanDate] = snapRecord;
      if (topCandidates.length === 0) {
        zeroMatchDates.push(scanDate);
      } else {
        for (const pick of topCandidates) {
          store.picks[`${scanDate}_${pick.symbol}`] = pick;
          newlyCreatedOrUpdated++;
        }
      }
    }

    // Final atomic flush to disk
    saveStore(store);

    // Clean any legacy weekend picks and repair placeholder benchmarks across history
    await repairTrackerHistoryBenchmarks().catch((repErr) => {
      console.warn('[BullSnort Backfill] Benchmark repair notice:', repErr?.message || repErr);
    });

    // Ensure final repaired store is durably persisted to PostgreSQL
    await flushBullSnortStoreToDb().catch((dbErr) => {
      console.warn('[BullSnort Backfill] DB flush notice:', dbErr?.message || dbErr);
    });

    backfillStatus.running = false;
    backfillStatus.percent = 100;
    backfillStatus.processedDates = scanDatesToRun.length;
    backfillStatus.totalPicksCreated = newlyCreatedOrUpdated;
    backfillStatus.currentDate = null;
    backfillStatus.completedAt = new Date().toISOString();
    backfillStatus.scannedDateRange = eligibleDates.length > 0
      ? `${eligibleDates[0]} → ${eligibleDates[eligibleDates.length - 1]}`
      : null;
    backfillStatus.zeroMatchDates = zeroMatchDates;

    if (typeof onComplete === 'function') {
      try { onComplete(); } catch (_) {}
    }

    console.log(
      `[BullSnort Backfill] Job successfully completed! Indexed ${newlyCreatedOrUpdated} picks across ${eligibleDates.length} dates (${backfillStatus.scannedDateRange || 'none'}; 0-match days: ${zeroMatchDates.join(', ') || 'none'}; Total picks: ${Object.keys(store.picks).length})`
    );
  } catch (err: any) {
    console.error('[BullSnort Backfill] Job failed with error:', err);
    backfillStatus.running = false;
    backfillStatus.error = err?.message || String(err);
    backfillStatus.completedAt = new Date().toISOString();
  }
}
