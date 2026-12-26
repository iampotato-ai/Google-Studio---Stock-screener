import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { isNonEquityTrustOrReit } from './stockTaxonomyService.js';

export interface SwingPlaybookEntry {
  /** Pullback 10 EMA match */
  pb10: boolean;
  /** Pullback 20 EMA match */
  pb20: boolean;
  /** Tight Base match */
  tb: boolean;
  /** Signed % distance from close to 10-day EMA */
  e10d: number | null;
  /** Signed % distance from close to 20-day EMA */
  e20d: number | null;
  /** % below the highest close of the last 20 sessions */
  off20h: number | null;
  /** % rally from lowest close of the 63 sessions up to that 20-session peak */
  run63: number | null;
  /** 10-session closing range % ((max - min) / min * 100) */
  rng10: number | null;
  /** 6-session closing range % */
  rng6: number | null;
  /** 10-day avg volume / prior 50-day avg volume */
  vr10: number | null;
  /** Slope confirmation flags */
  e10up: boolean;
  e20up: boolean;
  s50up: boolean;
  /** Weekly 3 Weeks Tight match (strictly finished Friday weeks) */
  w3t: boolean;
  /** Weekly Pullback 10 Week match (strictly finished Friday weeks) */
  wpb10: boolean;
  /** Weekly Breakout match (strictly finished Friday weeks) */
  wbo: boolean;
  /** 3-week closing spread % ((max3 / min3 - 1) * 100) */
  w3s: number | null;
  /** Signed % distance from finished weekly close to 10-week SMA */
  w10d: number | null;
  /** Signed % distance from finished weekly close to 30-week SMA */
  w30d: number | null;
  /** % below highest weekly close of the last 10 finished weeks */
  wo10h: number | null;
  /** % above highest weekly high of the prior 10 finished weeks */
  wboPct: number | null;
  /** Exact highest weekly high of the prior 10 finished weeks */
  wboHi: number | null;
  /** Weekly volume / prior 50-week average volume multiple */
  wv50: number | null;
  /** Weekly slope/trend confirmation flags */
  w10up: boolean;
  w30up: boolean;
}

export interface SwingPlaybookSnapshot {
  success: true;
  schemaVersion: number;
  computedAt: string;
  ttlMinutes: number;
  warming: boolean;
  lastCompletedWeekEnd: string | null;
  candidateCount: number;
  evaluatedCount: number;
  counts: {
    pb10: number;
    pb20: number;
    tb: number;
    w3t: number;
    wpb10: number;
    wbo: number;
  };
  items: Record<string, SwingPlaybookEntry>;
  etag: string;
}

interface DailyBar {
  date: string;
  high: number;
  close: number;
  volume: number;
}

interface WeeklyBar {
  fridayDate: string;
  high: number;
  close: number;
  volume: number;
}

const SCHEMA_VERSION = 3;
const CACHE_TTL_MS = 60 * 60 * 1000; // 60 minutes
const DISK_CACHE_PATH = path.resolve(process.cwd(), 'cache', 'swing_playbooks.json');
const MAX_CANDIDATES = 500;
const CONCURRENCY = 8;

let memoryCache: SwingPlaybookSnapshot | null = null;
let memoryCachedAtMs = 0;
let inFlightPromise: Promise<SwingPlaybookSnapshot> | null = null;
let lastDiskLoadAttempted = false;

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function cleanSym(raw: unknown): string {
  return String(raw || '')
    .trim()
    .split(':')
    .pop()!
    .replace(/\.(NS|BO)$/i, '')
    .trim()
    .toUpperCase();
}

function getIstDateAndMinutes(): { ymd: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const pick = (t: string) => parts.find(p => p.type === t)?.value || '00';
  const ymd = `${pick('year')}-${pick('month')}-${pick('day')}`;
  const hh = Number(pick('hour')) % 24;
  const mm = Number(pick('minute'));
  return { ymd, minutes: hh * 60 + mm };
}

function getFridayOfWeek(ymd: string): string {
  const dt = new Date(`${ymd}T00:00:00Z`);
  if (isNaN(dt.getTime())) return ymd;
  const dow = dt.getUTCDay(); // 0=Sun..6=Sat
  // For Mon(1)..Fri(5), shift forward to Fri(5); Sat(6) -> prev Fri(-1), Sun(0) -> prev Fri(-2)
  const offset = dow === 0 ? -2 : dow === 6 ? -1 : 5 - dow;
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().slice(0, 10);
}

function getExpectedLatestCompletedWeekEnd(): string {
  const { ymd: todayIst, minutes: istMinutes } = getIstDateAndMinutes();
  const isAfterFridayClose = istMinutes >= 15 * 60 + 35; // 15:35 IST
  const fri = getFridayOfWeek(todayIst);
  if (fri > todayIst || (fri === todayIst && !isAfterFridayClose)) {
    const dt = new Date(`${fri}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - 7);
    return dt.toISOString().slice(0, 10);
  }
  return fri;
}

function crossedFridayRollover(cachedAtMs: number, nowMs: number): boolean {
  if (!Number.isFinite(cachedAtMs) || cachedAtMs <= 0) return true;
  const expectedWeekEnd = getExpectedLatestCompletedWeekEnd();
  // Friday 15:35 IST === Friday 10:05 UTC
  const closeUtcMs = Date.parse(`${expectedWeekEnd}T10:05:00Z`);
  return Number.isFinite(closeUtcMs) && cachedAtMs < closeUtcMs && nowMs >= closeUtcMs;
}

function aggregateFinishedWeeklyBars(bars: DailyBar[]): WeeklyBar[] {
  const { ymd: todayIst, minutes: istMinutes } = getIstDateAndMinutes();
  const isAfterFridayClose = istMinutes >= 15 * 60 + 35; // 15:35 IST

  const buckets = new Map<string, WeeklyBar>();
  for (const b of bars) {
    const fridayDate = getFridayOfWeek(b.date);
    // Strictly exclude any unfinished week
    if (fridayDate > todayIst) continue;
    if (fridayDate === todayIst && !isAfterFridayClose) continue;

    const existing = buckets.get(fridayDate);
    if (!existing) {
      buckets.set(fridayDate, {
        fridayDate,
        high: b.high > 0 ? b.high : b.close,
        close: b.close,
        volume: b.volume,
      });
    } else {
      if (b.high > existing.high) existing.high = b.high;
      existing.close = b.close; // bars are sorted ascending by date
      existing.volume += b.volume;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.fridayDate.localeCompare(b.fridayDate));
}

function calcEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcSmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeEntryFromBars(
  bars: DailyBar[],
  liveRvol: number,
  dailyEligible: boolean
): { entry: SwingPlaybookEntry; lastWeekEnd: string | null } | null {
  const n = bars.length;
  if (n < 62) return null;

  const closes = bars.map(b => b.close);
  const volumes = bars.map(b => b.volume);
  const last = n - 1;
  const close = closes[last];
  if (!Number.isFinite(close) || close <= 0) return null;

  // ── Daily Evaluation (Tight Base, Pullback 10 EMA, Pullback 20 EMA) ──
  const ema10Arr = calcEmaSeries(closes, 10);
  const ema20Arr = calcEmaSeries(closes, 20);
  const sma50Arr = calcSmaSeries(closes, 50);

  const ema10Now = ema10Arr[last];
  const ema10Prev5 = last - 5 >= 0 ? ema10Arr[last - 5] : null;
  const ema20Now = ema20Arr[last];
  const ema20Prev5 = last - 5 >= 0 ? ema20Arr[last - 5] : null;
  const sma50Now = sma50Arr[last];
  const sma50Prev10 = last - 10 >= 0 ? sma50Arr[last - 10] : null;

  let pb10 = false;
  let pb20 = false;
  let tb = false;
  let e10d: number | null = null;
  let e20d: number | null = null;
  let off20h: number | null = null;
  let run63: number | null = null;
  let rng10: number | null = null;
  let rng6: number | null = null;
  let vr10: number | null = null;
  let e10up = false;
  let e20up = false;
  let s50up = false;

  if (
    ema10Now != null && ema10Prev5 != null &&
    ema20Now != null && ema20Prev5 != null &&
    sma50Now != null && sma50Prev10 != null
  ) {
    e10up = ema10Now > ema10Prev5;
    e20up = ema20Now > ema20Prev5;
    s50up = sma50Now > sma50Prev10;
    const aboveSma50 = close > sma50Now;

    e10d = round2(((close - ema10Now) / ema10Now) * 100);
    e20d = round2(((close - ema20Now) / ema20Now) * 100);

    const start20 = Math.max(0, last - 19);
    let maxClose20 = -Infinity;
    let peakIdx = last;
    for (let i = start20; i <= last; i++) {
      if (closes[i] >= maxClose20) {
        maxClose20 = closes[i];
        peakIdx = i;
      }
    }

    const start63 = Math.max(0, peakIdx - 62);
    let minClose63Prior = Infinity;
    let windowCount63 = 0;
    for (let i = start63; i <= peakIdx; i++) {
      if (closes[i] < minClose63Prior) minClose63Prior = closes[i];
      windowCount63++;
    }

    off20h = maxClose20 > 0 ? round2(((maxClose20 - close) / maxClose20) * 100) : null;
    run63 = (minClose63Prior > 0 && Number.isFinite(minClose63Prior) && windowCount63 >= 40)
      ? round2(((maxClose20 - minClose63Prior) / minClose63Prior) * 100)
      : null;

    const pullbackDepthOk = maxClose20 > 0 && close <= maxClose20 * 0.97;
    const priorRunOk = run63 !== null && maxClose20 >= minClose63Prior * 1.20;

    pb10 = Boolean(dailyEligible && aboveSma50 && s50up && e10up && Math.abs(e10d) <= 2.0 && pullbackDepthOk && priorRunOk);
    pb20 = Boolean(dailyEligible && aboveSma50 && s50up && e20up && Math.abs(e20d) <= 2.0 && pullbackDepthOk && priorRunOk);

    const start10 = Math.max(0, last - 9);
    let max10 = -Infinity;
    let min10 = Infinity;
    let volSum10 = 0;
    let volCnt10 = 0;
    for (let i = start10; i <= last; i++) {
      if (closes[i] > max10) max10 = closes[i];
      if (closes[i] < min10) min10 = closes[i];
      if (volumes[i] > 0) {
        volSum10 += volumes[i];
        volCnt10++;
      }
    }
    rng10 = (min10 > 0 && Number.isFinite(min10)) ? round2(((max10 - min10) / min10) * 100) : null;

    const start6 = Math.max(0, last - 5);
    let max6 = -Infinity;
    let min6 = Infinity;
    for (let i = start6; i <= last; i++) {
      if (closes[i] > max6) max6 = closes[i];
      if (closes[i] < min6) min6 = closes[i];
    }
    rng6 = (min6 > 0 && Number.isFinite(min6)) ? round2(((max6 - min6) / min6) * 100) : null;

    const prevVolEnd = Math.max(0, last - 10);
    const prevVolStart = Math.max(0, prevVolEnd - 49);
    let volSum50 = 0;
    let volCnt50 = 0;
    for (let i = prevVolStart; i <= prevVolEnd; i++) {
      if (volumes[i] > 0) {
        volSum50 += volumes[i];
        volCnt50++;
      }
    }
    const avgVol10 = volCnt10 > 0 ? volSum10 / volCnt10 : 0;
    const avgVol50 = volCnt50 > 0 ? volSum50 / volCnt50 : 0;
    vr10 = avgVol50 > 0 ? round2(avgVol10 / avgVol50) : null;

    const hasLiveRvol = Number.isFinite(liveRvol) && liveRvol > 0;
    const liveQuiet = hasLiveRvol && liveRvol <= 1.1;
    const liveNotSpiking = !hasLiveRvol || liveRvol <= 1.25;
    const avgQuiet = vr10 !== null && vr10 <= 1.05;
    const quietVolume = liveNotSpiking && (liveQuiet || avgQuiet);
    tb = Boolean(dailyEligible && aboveSma50 && s50up && rng10 !== null && rng10 <= 8.0 && quietVolume);
  }

  // ── Weekly Evaluation (Strictly Finished Friday Weeks — The 8AM Report Exact Rules) ──
  const weeks = aggregateFinishedWeeklyBars(bars);
  const lastWeekEnd = weeks.length > 0 ? weeks[weeks.length - 1].fridayDate : null;

  let w3t = false;
  let wpb10 = false;
  let wbo = false;
  let w3s: number | null = null;
  let w10d: number | null = null;
  let w30d: number | null = null;
  let wo10h: number | null = null;
  let wboPct: number | null = null;
  let wboHi: number | null = null;
  let wv50: number | null = null;
  let w10up = false;
  let w30up = false;

  if (weeks.length >= 35) {
    const wCloses = weeks.map(w => w.close);
    const wHighs = weeks.map(w => w.high);
    const wVols = weeks.map(w => w.volume);
    const wl = weeks.length - 1;
    const wClose = wCloses[wl];

    const sma10wArr = calcSmaSeries(wCloses, 10);
    const sma30wArr = calcSmaSeries(wCloses, 30);

    const sma10w = sma10wArr[wl];
    const sma10wPrev2 = wl - 2 >= 0 ? sma10wArr[wl - 2] : null;
    const sma30w = sma30wArr[wl];
    const sma30wPrev4 = wl - 4 >= 0 ? sma30wArr[wl - 4] : null;

    if (sma10w != null && sma10wPrev2 != null && sma30w != null && sma30wPrev4 != null) {
      w10up = sma10w > sma10wPrev2;
      w30up = sma30w > sma30wPrev4;
      const weeklyPrereq = wClose > sma30w && w30up;

      w10d = round2(((wClose - sma10w) / sma10w) * 100);
      w30d = round2(((wClose - sma30w) / sma30w) * 100);

      // 3 Weeks Tight: last 3 weekly closes within 1.5% (highest / lowest <= 1.015)
      if (wl >= 2) {
        const c3 = [wCloses[wl - 2], wCloses[wl - 1], wCloses[wl]];
        const max3 = Math.max(...c3);
        const min3 = Math.min(...c3);
        if (min3 > 0) {
          w3s = round2(((max3 / min3) - 1) * 100);
          w3t = Boolean(weeklyPrereq && max3 / min3 <= 1.015);
        }
      }

      // Pullback 10 Week: close ±3% of 10W SMA, 10W > 2W ago, 10W > 30W, close >= 5% under 10W highest close
      if (wl >= 9) {
        let maxClose10w = -Infinity;
        for (let i = wl - 9; i <= wl; i++) {
          if (wCloses[i] > maxClose10w) maxClose10w = wCloses[i];
        }
        if (maxClose10w > 0) {
          wo10h = round2(((maxClose10w - wClose) / maxClose10w) * 100);
          wpb10 = Boolean(
            weeklyPrereq &&
            Math.abs(w10d) <= 3.0 &&
            w10up &&
            sma10w > sma30w &&
            wClose <= maxClose10w * 0.95
          );
        }
      }

      // Weekly Breakout: close > highest weekly high of prior 10 weeks AND volume >= 1.5x prior 50W avg
      if (wl >= 10) {
        let maxHighPrior10w = -Infinity;
        for (let i = wl - 10; i <= wl - 1; i++) {
          if (wHighs[i] > maxHighPrior10w) maxHighPrior10w = wHighs[i];
        }
        if (maxHighPrior10w > 0 && Number.isFinite(maxHighPrior10w)) {
          wboHi = round2(maxHighPrior10w);
          wboPct = round2(((wClose - maxHighPrior10w) / maxHighPrior10w) * 100);
        }

        // Prior 50 finished weeks avg volume (excluding breakout week so spike doesn't inflate baseline)
        if (wl >= 50) {
          let volSum50w = 0;
          let volCnt50w = 0;
          for (let i = wl - 50; i <= wl - 1; i++) {
            if (wVols[i] > 0) {
              volSum50w += wVols[i];
              volCnt50w++;
            }
          }
          const avgVol50w = volCnt50w >= 40 ? volSum50w / volCnt50w : 0;
          if (avgVol50w > 0) {
            wv50 = round2(wVols[wl] / avgVol50w);
            wbo = Boolean(
              weeklyPrereq &&
              maxHighPrior10w > 0 &&
              wClose > maxHighPrior10w &&
              wVols[wl] >= avgVol50w * 1.5
            );
          }
        }
      }
    }
  }

  return {
    entry: {
      pb10, pb20, tb, e10d, e20d, off20h, run63, rng10, rng6, vr10, e10up, e20up, s50up,
      w3t, wpb10, wbo, w3s, w10d, w30d, wo10h, wboPct, wboHi, wv50, w10up, w30up,
    },
    lastWeekEnd,
  };
}

async function fetchYahooDailyBars(yahooSymbol: string, yahooFinance: any): Promise<DailyBar[]> {
  const period2 = new Date();
  const period1 = new Date();
  period1.setDate(period1.getDate() - 560); // ~18 months for >= 52 finished Friday weeks + 50W avg vol
  try {
    const res = await yahooFinance.chart(yahooSymbol, { period1, period2, interval: '1d' });
    const quotes: any[] = Array.isArray(res?.quotes) ? res.quotes : [];
    const seen = new Set<string>();
    const out: DailyBar[] = [];
    for (const q of quotes) {
      const close = Number(q?.close);
      if (!q?.date || !Number.isFinite(close) || close <= 0) continue;
      const dt = q.date instanceof Date ? q.date : new Date(q.date);
      if (isNaN(dt.getTime())) continue;
      const ymd = dt.toISOString().slice(0, 10);
      if (seen.has(ymd)) continue;
      seen.add(ymd);
      const rawHigh = Number(q?.high);
      const volume = Number(q?.volume);
      out.push({
        date: ymd,
        high: Number.isFinite(rawHigh) && rawHigh > 0 ? rawHigh : close,
        close,
        volume: Number.isFinite(volume) && volume > 0 ? volume : 0,
      });
    }
    out.sort((a, b) => a.date.localeCompare(b.date));
    return out;
  } catch {
    return [];
  }
}

async function fetchSymbolBars(sym: string, yahooFinance: any): Promise<DailyBar[]> {
  let bars = await fetchYahooDailyBars(`${sym}.NS`, yahooFinance);
  if (bars.length < 62) {
    const boBars = await fetchYahooDailyBars(`${sym}.BO`, yahooFinance);
    if (boBars.length > bars.length) bars = boBars;
  }
  return bars;
}

function computeEtag(payload: Omit<SwingPlaybookSnapshot, 'etag'>): string {
  const hash = crypto
    .createHash('sha1')
    .update(JSON.stringify({ v: payload.schemaVersion, c: payload.counts, at: payload.computedAt, w: payload.lastCompletedWeekEnd, n: payload.evaluatedCount }))
    .digest('hex')
    .slice(0, 16);
  return `"swpb-${hash}"`;
}

function loadDiskCache(): SwingPlaybookSnapshot | null {
  try {
    if (!fs.existsSync(DISK_CACHE_PATH)) return null;
    const raw = fs.readFileSync(DISK_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as SwingPlaybookSnapshot;
    if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION || !parsed.items || typeof parsed.items !== 'object') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveDiskCache(snap: SwingPlaybookSnapshot): void {
  try {
    const dir = path.dirname(DISK_CACHE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${DISK_CACHE_PATH}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(snap), 'utf8');
    fs.renameSync(tmp, DISK_CACHE_PATH);
  } catch (err: any) {
    console.warn('[SwingPlaybooks] Failed to write disk cache:', err?.message || err);
  }
}

function selectQualifyingCandidates(
  stocks: any[]
): Array<{ sym: string; rvol: number; rs: number; mcap: number; dailyEligible: boolean }> {
  const out: Array<{ sym: string; rvol: number; rs: number; mcap: number; dailyEligible: boolean }> = [];
  const seen = new Set<string>();

  for (const s of stocks || []) {
    const sym = cleanSym(s?.clean_ticker || s?.name || s?.ticker);
    if (!sym || seen.has(sym) || isNonEquityTrustOrReit(sym, String(s?.industry || ''), String(s?.description || s?.name || ''))) continue;

    const close = Number(s?.close || s?.price || 0);
    const hi52 = Number(s?.price_52_week_high || 0);
    const sma50 = Number(s?.SMA50 || 0);
    const sma200 = Number(s?.SMA200 || 0);
    const rs = Number(s?.rs_rating ?? s?.rs ?? NaN);
    const avgVol = Number(s?.average_volume || s?.volume || 0);
    const rvol = Number(s?.relative_volume ?? s?.relative_volume_10d_calc ?? 0);
    const mcap = Number(s?.market_cap_basic || 0);

    if (!Number.isFinite(close) || close <= 0) continue;
    // Shared leader gate: RS >= 70
    if (!Number.isFinite(rs) || rs < 70) continue;

    // Practical liquid NSE equity floor: >= ₹1 Cr avg daily turnover OR >= 50k avg shares
    const turnover = avgVol * close;
    if (turnover < 1_00_00_000 && avgVol < 50_000) continue;

    const dailyEligible = Boolean(
      Number.isFinite(hi52) && hi52 > 0 && close >= hi52 * 0.75 &&
      Number.isFinite(sma50) && sma50 > 0 && close > sma50
    );
    const weeklyCandidate = Boolean(
      (Number.isFinite(sma50) && sma50 > 0 && close > sma50) ||
      (Number.isFinite(sma200) && sma200 > 0 && close > sma200 * 0.92)
    );
    if (!dailyEligible && !weeklyCandidate) continue;

    seen.add(sym);
    out.push({ sym, rvol: Number.isFinite(rvol) ? rvol : 0, rs, mcap: Number.isFinite(mcap) ? mcap : 0, dailyEligible });
  }

  out.sort((a, b) => Number(b.dailyEligible) - Number(a.dailyEligible) || b.rs - a.rs || b.mcap - a.mcap);
  return out.slice(0, MAX_CANDIDATES);
}

async function computeFreshSnapshot(
  getStocks: () => Promise<any[]>,
  yahooFinance: any
): Promise<SwingPlaybookSnapshot> {
  const stocks = await getStocks();
  const candidates = selectQualifyingCandidates(stocks);
  const items: Record<string, SwingPlaybookEntry> = {};
  let evaluatedCount = 0;
  let lastCompletedWeekEnd: string | null = null;
  let pb10 = 0;
  let pb20 = 0;
  let tb = 0;
  let w3t = 0;
  let wpb10 = 0;
  let wbo = 0;

  let cursor = 0;
  async function worker() {
    while (cursor < candidates.length) {
      const idx = cursor++;
      const c = candidates[idx];
      const bars = await fetchSymbolBars(c.sym, yahooFinance);
      const res = computeEntryFromBars(bars, c.rvol, c.dailyEligible);
      if (!res) continue;
      evaluatedCount++;
      if (res.lastWeekEnd && (!lastCompletedWeekEnd || res.lastWeekEnd > lastCompletedWeekEnd)) {
        lastCompletedWeekEnd = res.lastWeekEnd;
      }
      const entry = res.entry;
      items[c.sym] = entry;
      if (entry.pb10) pb10++;
      if (entry.pb20) pb20++;
      if (entry.tb) tb++;
      if (entry.w3t) w3t++;
      if (entry.wpb10) wpb10++;
      if (entry.wbo) wbo++;
    }
  }

  const workers: Promise<void>[] = [];
  const count = Math.min(CONCURRENCY, candidates.length);
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);

  const base: Omit<SwingPlaybookSnapshot, 'etag'> = {
    success: true,
    schemaVersion: SCHEMA_VERSION,
    computedAt: new Date().toISOString(),
    ttlMinutes: Math.round(CACHE_TTL_MS / 60000),
    warming: false,
    lastCompletedWeekEnd,
    candidateCount: candidates.length,
    evaluatedCount,
    counts: { pb10, pb20, tb, w3t, wpb10, wbo },
    items,
  };
  const snap: SwingPlaybookSnapshot = { ...base, etag: computeEtag(base) };
  memoryCache = snap;
  memoryCachedAtMs = Date.now();
  saveDiskCache(snap);
  return snap;
}

export function warmSwingPlaybooksIfStale(
  getStocks: () => Promise<any[]>,
  yahooFinance: any,
  force = false
): void {
  const now = Date.now();
  const rolloverStale = crossedFridayRollover(memoryCachedAtMs, now);
  if (!force && !rolloverStale && memoryCache && memoryCache.schemaVersion === SCHEMA_VERSION && now - memoryCachedAtMs < CACHE_TTL_MS) return;
  if (inFlightPromise) return;
  inFlightPromise = computeFreshSnapshot(getStocks, yahooFinance)
    .catch((err: any) => {
      console.warn('[SwingPlaybooks] Refresh failed:', err?.message || err);
      if (memoryCache && memoryCache.schemaVersion === SCHEMA_VERSION) return memoryCache;
      const fallbackBase: Omit<SwingPlaybookSnapshot, 'etag'> = {
        success: true,
        schemaVersion: SCHEMA_VERSION,
        computedAt: new Date().toISOString(),
        ttlMinutes: Math.round(CACHE_TTL_MS / 60000),
        warming: true,
        lastCompletedWeekEnd: null,
        candidateCount: 0,
        evaluatedCount: 0,
        counts: { pb10: 0, pb20: 0, tb: 0, w3t: 0, wpb10: 0, wbo: 0 },
        items: {},
      };
      return { ...fallbackBase, etag: computeEtag(fallbackBase) };
    })
    .finally(() => {
      inFlightPromise = null;
    });
}

export async function getSwingPlaybooksSnapshot(
  getStocks: () => Promise<any[]>,
  yahooFinance: any,
  options?: { force?: boolean; allowStaleWhileWarm?: boolean }
): Promise<SwingPlaybookSnapshot> {
  const force = Boolean(options?.force);
  const allowStaleWhileWarm = options?.allowStaleWhileWarm !== false;

  if (!lastDiskLoadAttempted) {
    lastDiskLoadAttempted = true;
    const disk = loadDiskCache();
    if (disk) {
      memoryCache = disk;
      const parsedTs = Date.parse(disk.computedAt || '');
      memoryCachedAtMs = Number.isFinite(parsedTs) ? parsedTs : 0;
    }
  }

  const now = Date.now();
  const rolloverStale = crossedFridayRollover(memoryCachedAtMs, now);
  const isFresh = Boolean(
    memoryCache &&
    memoryCache.schemaVersion === SCHEMA_VERSION &&
    !memoryCache.warming &&
    !rolloverStale &&
    now - memoryCachedAtMs < CACHE_TTL_MS
  );

  if (!force && isFresh && memoryCache) {
    return memoryCache;
  }

  if (!force && allowStaleWhileWarm && memoryCache && memoryCache.schemaVersion === SCHEMA_VERSION && Object.keys(memoryCache.items || {}).length > 0) {
    warmSwingPlaybooksIfStale(getStocks, yahooFinance, false);
    return { ...memoryCache, warming: Boolean(inFlightPromise) };
  }

  if (!force && allowStaleWhileWarm) {
    warmSwingPlaybooksIfStale(getStocks, yahooFinance, false);
    const base: Omit<SwingPlaybookSnapshot, 'etag'> = {
      success: true,
      schemaVersion: SCHEMA_VERSION,
      computedAt: new Date().toISOString(),
      ttlMinutes: Math.round(CACHE_TTL_MS / 60000),
      warming: true,
      lastCompletedWeekEnd: null,
      candidateCount: 0,
      evaluatedCount: 0,
      counts: { pb10: 0, pb20: 0, tb: 0, w3t: 0, wpb10: 0, wbo: 0 },
      items: {},
    };
    return { ...base, etag: computeEtag(base) };
  }

  if (inFlightPromise) return inFlightPromise;
  inFlightPromise = computeFreshSnapshot(getStocks, yahooFinance).finally(() => {
    inFlightPromise = null;
  });
  return inFlightPromise;
}
