import fs from 'fs';
import path from 'path';
import yahooFinanceModule from 'yahoo-finance2';

const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'strong_start_tracker.json');
const PG_TABLE = 'StrongStartStore';
const PG_ROW_ID = 'tracker_v1';
const MAX_TRACK_DAYS = 10;

export type StrongStartSource = 'live_15m' | 'eod_proxy';
export type StrongStartState =
  | 'ACTIVE'
  | 'EXPANDING'
  | 'PEAKING'
  | 'FAILING'
  | 'STOPPED'
  | 'COMPLETED';

export interface StrongStartDayEntry {
  dayIndex: number; // 0 = capture day, 1..10 = forward sessions
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  rvol: number | null;
  ema9: number | null;
  dayPct: number;
  cumPct: number;
  rMult: number;
  closeLoc: number;
  dayState: StrongStartState;
  triggerNote: string;
}

export interface StrongStartTrackedPick {
  id: string; // `${captureDate}_${symbol}`
  captureDate: string;
  symbol: string;
  companyName: string;
  sector: string;
  source: StrongStartSource;
  // Frozen Day-0 Entry Snapshot
  entryPrice: number;
  day0Open: number;
  day0High: number;
  day0Low: number; // hard stop
  prevDayHigh: number;
  prevClose: number;
  gapPct: number;
  vol15mPct: number | null;
  day0Rvol: number | null;
  turnoverCr: number | null;
  stopRiskPct: number;
  // Rolling Outcome
  daysElapsed: number; // 0..10
  currentPrice: number;
  returnPct: number;
  rMultiple: number;
  benchmarkEntryClose: number | null;
  benchmarkCurrentClose: number | null;
  benchmarkReturnPct: number;
  alphaPct: number;
  mfePct: number;
  mfeDay: number;
  maePct: number;
  maeDay: number;
  givebackFromPeakPct: number;
  ema9: number | null;
  distEma9Pct: number | null;
  latestRvol: number | null;
  // State Classification
  state: StrongStartState;
  stateReason: string;
  peakFlaggedDay: number | null;
  peakReason: string | null;
  failFlaggedDay: number | null;
  failReason: string | null;
  exitPrice: number | null;
  exitR: number | null;
  exitDate: string | null;
  days: StrongStartDayEntry[];
  priorCloses: number[]; // up to 15 closes strictly before D0 to seed accurate EMA-9
  avgVol20d: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface StrongStartSnapshot {
  captureDate: string;
  source: StrongStartSource;
  confirmedCount: number;
  benchmarkClose: number | null;
  capturedAt: string;
}

export interface StrongStartStoreData {
  snapshots: Record<string, StrongStartSnapshot>;
  picks: Record<string, StrongStartTrackedPick>;
}

export interface StrongStartCaptureCandidate {
  symbol: string;
  companyName?: string;
  sector?: string;
  entryPrice: number;
  day0Open?: number;
  day0High?: number;
  day0Low: number;
  prevDayHigh: number;
  prevClose?: number;
  gapPct: number;
  vol15mPct?: number | null;
  day0Rvol?: number | null;
  turnoverCr?: number | null;
  stopRiskPct?: number | null;
  confirmed?: boolean;
  source?: StrongStartSource;
  captureDate?: string;
}

export interface StrongStartFilterOptions {
  state?: string;
  dayWindow?: string; // all | d0_2 | d3_5 | d6_10
  source?: string; // all | live_15m | eod_proxy
  rangeDays?: number; // 7 | 15 | 30 | 90 | 0 (all)
  search?: string;
  sort?: string; // date_desc | mfe_desc | ret_desc | ret_asc | r_desc | peak_urgency | days_desc
}

export interface StrongStartBackfillStatus {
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
  scannedDateRange: string | null;
}

// ── Sector Cache ───────────────────────────────────────────────────────────
let sectorLookup: Record<string, any> = {};
try {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'symbol_sector_cache.json'), 'utf-8');
  sectorLookup = JSON.parse(raw);
} catch {
  sectorLookup = {};
}

function resolveSector(sym: string, fallback?: string): string {
  if (fallback && fallback.trim() && fallback.trim().toUpperCase() !== 'NSE') return fallback.trim();
  const raw = sectorLookup[sym];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (raw && typeof raw === 'object' && typeof raw.sector === 'string' && raw.sector.trim()) {
    return raw.sector.trim();
  }
  return 'NSE Equity';
}

function cleanSym(sym: any): string {
  return String(sym || '')
    .toUpperCase()
    .replace(/^NSE:|^BSE:/, '')
    .replace(/\.NS$|\.BO$/, '')
    .trim();
}

function round2(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function getTodayIST(): string {
  const s = new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
  const d = new Date(s);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Durable Store (Memory + Local JSON + PostgreSQL JSONB) ─────────────────
let memStore: StrongStartStoreData | null = null;
let memStoreTs = 0;
let boundPrisma: any = null;
let pgTableReady = false;
let pgSyncInFlight: Promise<void> | null = null;
let pgPending: StrongStartStoreData | null = null;
let pgSyncTimer: ReturnType<typeof setTimeout> | null = null;

async function ensurePgTable(client: any): Promise<boolean> {
  if (pgTableReady) return true;
  if (!client || typeof client.$executeRawUnsafe !== 'function') return false;
  await client.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "${PG_TABLE}" (
      "id" TEXT PRIMARY KEY,
      "payload" JSONB NOT NULL,
      "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  pgTableReady = true;
  return true;
}

function writeLocalFile(store: StrongStartStoreData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const serialized = JSON.stringify(store);
  const tmp = `${DB_FILE}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, serialized, 'utf-8');
  fs.renameSync(tmp, DB_FILE);
  try {
    fs.copyFileSync(DB_FILE, `${DB_FILE}.bak`);
  } catch {}
}

export function loadStrongStartStore(): StrongStartStoreData {
  const now = Date.now();
  if (memStore && now - memStoreTs < 3000) return memStore;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
      const store: StrongStartStoreData = {
        snapshots: parsed?.snapshots || {},
        picks: parsed?.picks || {}
      };
      memStore = store;
      memStoreTs = now;
      return store;
    }
    if (fs.existsSync(`${DB_FILE}.bak`)) {
      const parsed = JSON.parse(fs.readFileSync(`${DB_FILE}.bak`, 'utf-8'));
      const store: StrongStartStoreData = {
        snapshots: parsed?.snapshots || {},
        picks: parsed?.picks || {}
      };
      memStore = store;
      memStoreTs = now;
      return store;
    }
  } catch (err: any) {
    console.warn('[StrongStartTracker] Error loading local cache:', err?.message || err);
  }
  const empty: StrongStartStoreData = { snapshots: {}, picks: {} };
  memStore = empty;
  memStoreTs = now;
  return empty;
}

async function runPgPersistLoop(): Promise<void> {
  if (pgSyncInFlight) return pgSyncInFlight;
  pgSyncInFlight = (async () => {
    while (pgPending && boundPrisma) {
      const next = pgPending;
      pgPending = null;
      try {
        await ensurePgTable(boundPrisma);
        const jsonStr = JSON.stringify(next);
        await boundPrisma.$executeRawUnsafe(
          `INSERT INTO "${PG_TABLE}" ("id", "payload", "updatedAt")
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT ("id") DO UPDATE
           SET "payload" = EXCLUDED."payload", "updatedAt" = NOW()`,
          PG_ROW_ID,
          jsonStr
        );
      } catch (err: any) {
        console.warn('[StrongStartTracker] DB persist notice:', err?.message || err);
      }
    }
  })().finally(() => {
    pgSyncInFlight = null;
  });
  return pgSyncInFlight;
}

function schedulePgPersist(store: StrongStartStoreData): void {
  if (!boundPrisma) return;
  pgPending = store;
  if (pgSyncTimer) return;
  pgSyncTimer = setTimeout(() => {
    pgSyncTimer = null;
    runPgPersistLoop().catch(() => {});
  }, 400);
}

export async function flushStrongStartStoreToDb(store?: StrongStartStoreData): Promise<void> {
  if (!boundPrisma) return;
  if (pgSyncTimer) {
    clearTimeout(pgSyncTimer);
    pgSyncTimer = null;
  }
  pgPending = store || loadStrongStartStore();
  await runPgPersistLoop();
}

export function saveStrongStartStore(store: StrongStartStoreData): void {
  memStore = store;
  memStoreTs = Date.now();
  try {
    writeLocalFile(store);
  } catch (err: any) {
    console.warn('[StrongStartTracker] Error saving local cache:', err?.message || err);
  }
  schedulePgPersist(store);
}

function mergeStores(localS: StrongStartStoreData, dbS: StrongStartStoreData): {
  merged: StrongStartStoreData;
  dbHadMore: boolean;
  localHadMore: boolean;
} {
  const snaps: Record<string, StrongStartSnapshot> = { ...(dbS.snapshots || {}) };
  const picks: Record<string, StrongStartTrackedPick> = { ...(dbS.picks || {}) };
  let dbHadMore = false;
  let localHadMore = false;

  for (const [k, s] of Object.entries(localS.snapshots || {})) {
    if (!snaps[k]) {
      snaps[k] = s;
      localHadMore = true;
    } else if (s.source === 'live_15m' && snaps[k].source !== 'live_15m') {
      snaps[k] = s;
      localHadMore = true;
    }
  }
  for (const k of Object.keys(dbS.snapshots || {})) {
    if (!localS.snapshots?.[k]) dbHadMore = true;
  }

  for (const [k, p] of Object.entries(localS.picks || {})) {
    const dbP = picks[k];
    if (!dbP) {
      picks[k] = p;
      localHadMore = true;
    } else if (p.source === 'live_15m' && dbP.source !== 'live_15m') {
      picks[k] = p;
      localHadMore = true;
    } else {
      const lTs = Date.parse(p.updatedAt || p.createdAt || '') || 0;
      const dTs = Date.parse(dbP.updatedAt || dbP.createdAt || '') || 0;
      if (lTs > dTs && (p.daysElapsed >= dbP.daysElapsed)) {
        picks[k] = p;
        localHadMore = true;
      }
    }
  }
  for (const k of Object.keys(dbS.picks || {})) {
    if (!localS.picks?.[k]) dbHadMore = true;
  }

  return { merged: { snapshots: snaps, picks }, dbHadMore, localHadMore };
}

export async function hydrateStrongStartStoreFromDb(prismaClient: any): Promise<void> {
  if (!prismaClient) return;
  boundPrisma = prismaClient;
  try {
    const ok = await ensurePgTable(prismaClient);
    if (!ok) return;
    const rows: any[] = await prismaClient.$queryRawUnsafe(
      `SELECT "payload" FROM "${PG_TABLE}" WHERE "id" = $1 LIMIT 1`,
      PG_ROW_ID
    );
    const local = loadStrongStartStore();
    if (!rows || rows.length === 0 || !rows[0]?.payload) {
      if (Object.keys(local.picks).length > 0) {
        await flushStrongStartStoreToDb(local);
      }
      return;
    }
    const raw = rows[0].payload;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const dbStore: StrongStartStoreData = {
      snapshots: parsed?.snapshots || {},
      picks: parsed?.picks || {}
    };
    const { merged, dbHadMore, localHadMore } = mergeStores(local, dbStore);
    if (dbHadMore) {
      memStore = merged;
      memStoreTs = Date.now();
      writeLocalFile(merged);
      console.log(
        `[StrongStartTracker] Hydrated ${Object.keys(merged.picks).length} picks across ${Object.keys(merged.snapshots).length} sessions from PostgreSQL.`
      );
    }
    if (localHadMore) {
      await flushStrongStartStoreToDb(merged);
    }
  } catch (err: any) {
    console.warn('[StrongStartTracker] DB hydrate notice:', err?.message || err);
  }
}

// ── Benchmark Helper (^NSEI closes) ─────────────────────────────────────────
async function fetchNiftyBenchmarkMap(fromDateStr: string): Promise<{
  byDate: Map<string, number>;
  sortedDates: string[];
  latestClose: number | null;
}> {
  const byDate = new Map<string, number>();
  let latestClose: number | null = null;
  try {
    const start = new Date(`${fromDateStr}T00:00:00Z`);
    start.setDate(start.getDate() - 12);
    const res: any = await Promise.race([
      yahooFinance.chart('^NSEI', { period1: start, period2: new Date(), interval: '1d' }, { validateResult: false }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Nifty benchmark timeout')), 7000))
    ]);
    const quotes = Array.isArray(res?.quotes) ? res.quotes : [];
    for (const q of quotes) {
      if (q?.date && typeof q.close === 'number' && Number.isFinite(q.close) && q.close > 0) {
        const dStr = new Date(q.date).toISOString().slice(0, 10);
        const val = round2(q.close);
        byDate.set(dStr, val);
        latestClose = val;
      }
    }
  } catch (err: any) {
    console.warn('[StrongStartTracker] Benchmark fetch notice:', err?.message || err);
  }
  const sortedDates = Array.from(byDate.keys()).sort();
  return { byDate, sortedDates, latestClose };
}

function lookupBench(byDate: Map<string, number>, sortedDates: string[], dateStr: string): number | null {
  if (byDate.has(dateStr)) return byDate.get(dateStr)!;
  let last: number | null = null;
  for (const d of sortedDates) {
    if (d <= dateStr) last = byDate.get(d)!;
    else break;
  }
  return last;
}

// ── Core Deterministic Peak / Failure Lifecycle State Machine ──────────────
interface BarLike {
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function computeNextEma9(prevEma: number | null, close: number): number {
  const k = 2 / (9 + 1);
  if (prevEma === null || !Number.isFinite(prevEma)) return close;
  return close * k + prevEma * (1 - k);
}

function seedEma9FromCloses(closes: number[]): number | null {
  const valid = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (valid.length === 0) return null;
  let ema: number | null = null;
  for (const c of valid) ema = computeNextEma9(ema, c);
  return ema;
}

export function evaluateStrongStartLifecycle(
  pick: StrongStartTrackedPick,
  forwardBars: BarLike[],
  liveBenchmarkClose?: number | null,
  benchByDate?: Map<string, number>,
  benchSortedDates?: string[]
): StrongStartTrackedPick {
  const entry = pick.entryPrice;
  const stop = pick.day0Low;
  const riskPerShare = Math.max(0.01, entry - stop);
  const avgVol = pick.avgVol20d && pick.avgVol20d > 0 ? pick.avgVol20d : null;

  // Seed EMA-9 using closes prior to D0, then roll through D0 close
  let ema9 = seedEma9FromCloses([...(pick.priorCloses || []), entry]);

  const d0Range = Math.max(0.0001, pick.day0High - pick.day0Low);
  const d0CloseLoc = round2(Math.max(0, Math.min(1, (entry - pick.day0Low) / d0Range)));
  const d0Day: StrongStartDayEntry = {
    dayIndex: 0,
    date: pick.captureDate,
    open: round2(pick.day0Open || entry),
    high: round2(pick.day0High || entry),
    low: round2(pick.day0Low),
    close: round2(entry),
    volume: Math.round(pick.days?.[0]?.volume || 0),
    rvol: pick.day0Rvol,
    ema9: ema9 !== null ? round2(ema9) : null,
    dayPct: round2(pick.prevClose > 0 ? ((entry - pick.prevClose) / pick.prevClose) * 100 : pick.gapPct),
    cumPct: 0,
    rMult: 0,
    closeLoc: d0CloseLoc,
    dayState: 'ACTIVE',
    triggerNote: pick.source === 'live_15m'
      ? `Entered Live 15m (Gap ${pick.gapPct >= 0 ? '+' : ''}${pick.gapPct.toFixed(1)}% · SL ${pick.stopRiskPct.toFixed(1)}%)`
      : `Entered EOD Proxy (Gap ${pick.gapPct >= 0 ? '+' : ''}${pick.gapPct.toFixed(1)}% · RVOL ${(pick.day0Rvol || 0).toFixed(1)}x)`
  };

  const days: StrongStartDayEntry[] = [d0Day];
  const capped = forwardBars
    .filter((b) => b.tradeDate > pick.captureDate && b.close > 0)
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))
    .slice(0, MAX_TRACK_DAYS);

  let runningPeakHigh = Math.max(pick.day0High || entry, entry);
  let runningPeakPct = round2(((runningPeakHigh - entry) / entry) * 100);
  let runningPeakDay = 0;

  let mfePct = runningPeakPct;
  let mfeDay = 0;
  let maePct = round2(((pick.day0Low - entry) / entry) * 100);
  let maeDay = 0;

  let prevClose = entry;
  let consecBelowEntryPdh = 0;
  let consecLowerClosesAfterPeak = 0;
  let prevDayWasPeak = false;

  let stoppedOut = false;
  let peakFlaggedDay: number | null = null;
  let peakReason: string | null = null;
  let failFlaggedDay: number | null = null;
  let failReason: string | null = null;
  let exitPrice: number | null = null;
  let exitR: number | null = null;
  let exitDate: string | null = null;
  let currentState: StrongStartState = 'ACTIVE';
  let stateReason = d0Day.triggerNote;

  let lastClose = entry;
  let lastRvol: number | null = pick.day0Rvol;
  let lastEma9: number | null = ema9;

  for (let i = 0; i < capped.length; i++) {
    const bar = capped[i];
    const dayIdx = i + 1;
    const high = bar.high > 0 ? bar.high : bar.close;
    const low = bar.low > 0 ? bar.low : bar.close;
    const open = bar.open > 0 ? bar.open : bar.close;
    const close = bar.close;
    const vol = Number(bar.volume || 0);
    const rvol = avgVol && vol > 0 ? round2(vol / avgVol) : null;

    ema9 = computeNextEma9(ema9, close);
    const range = Math.max(0.0001, high - low);
    const closeLoc = round2(Math.max(0, Math.min(1, (close - low) / range)));
    const dayPct = round2(((close - prevClose) / prevClose) * 100);
    const cumPct = round2(((close - entry) / entry) * 100);
    const rMult = round2((close - entry) / riskPerShare);

    const madeNewPeak = high > runningPeakHigh;
    if (madeNewPeak) {
      runningPeakHigh = high;
      runningPeakPct = round2(((high - entry) / entry) * 100);
      runningPeakDay = dayIdx;
      mfePct = runningPeakPct;
      mfeDay = dayIdx;
      consecLowerClosesAfterPeak = 0;
    } else if (close < prevClose && dayIdx > runningPeakDay) {
      consecLowerClosesAfterPeak++;
    } else {
      consecLowerClosesAfterPeak = 0;
    }

    const lowPct = round2(((low - entry) / entry) * 100);
    if (lowPct < maePct) {
      maePct = lowPct;
      maeDay = dayIdx;
    }

    if (close < entry && close < pick.prevDayHigh) {
      consecBelowEntryPdh++;
    } else {
      consecBelowEntryPdh = 0;
    }

    const rAtPeak = (runningPeakHigh - entry) / riskPerShare;
    const givebackPct = mfePct > 0 ? Math.max(0, mfePct - cumPct) : 0;
    const givebackRatio = mfePct > 0 ? givebackPct / mfePct : 0;

    let dayState: StrongStartState = 'ACTIVE';
    let triggerNote = 'Holding inside range';

    if (stoppedOut) {
      dayState = 'STOPPED';
      triggerNote = `Post-stop (D${failFlaggedDay || '?'})`;
    } else if (low <= stop || close < stop) {
      // 1. Hard Terminal Failure: broke Day-0 Low stop
      stoppedOut = true;
      dayState = 'STOPPED';
      const fillPx = open < stop ? open : stop;
      exitPrice = round2(fillPx);
      exitR = round2((fillPx - entry) / riskPerShare);
      exitDate = bar.tradeDate;
      if (failFlaggedDay === null) {
        failFlaggedDay = dayIdx;
        failReason = `Broke Day-0 Low ₹${stop.toFixed(2)}`;
      }
      triggerNote = open < stop
        ? `Gapped below D0 Low ₹${stop.toFixed(2)} (${exitR.toFixed(2)}R)`
        : `Broke D0 Low ₹${stop.toFixed(2)} (${exitR.toFixed(2)}R)`;
      currentState = 'STOPPED';
      stateReason = triggerNote;
    } else {
      // 2. Soft Breakdown: FAILING
      let failHit: string | null = null;
      if (consecBelowEntryPdh >= 2) {
        failHit = '2 closes < Entry & PDH';
      } else if (ema9 !== null && close < ema9 && (rvol === null || rvol >= 1.2) && ((mfePct >= 3 && cumPct <= 0) || (mfePct >= 4 && givebackRatio >= 0.5))) {
        failHit = `< 9 EMA w/ Vol (${rvol ? rvol.toFixed(1) + 'x' : 'sell'}), gave back ${Math.round(givebackRatio * 100)}% of peak`;
      } else if (dayIdx <= 2 && close < entry && closeLoc <= 0.25) {
        failHit = `Immediate D${dayIdx} fade (closed bottom ${Math.round(closeLoc * 100)}%)`;
      }

      // 3. Exhaustion / Lock-Profit Warning: PEAKING
      let peakHit: string | null = null;
      if (mfePct >= 4.0 || rAtPeak >= 1.0) {
        if ((rvol !== null && rvol >= 2.5) && (closeLoc <= 0.35 || close < open) && high >= runningPeakHigh * 0.99) {
          peakHit = `Climax Vol ${rvol.toFixed(1)}x + wick rejection`;
        } else if (mfePct >= 5.0 && ema9 !== null && close < ema9) {
          peakHit = `Closed < 9 EMA after +${mfePct.toFixed(1)}% peak`;
        } else if (mfePct >= 5.0 && close <= runningPeakHigh * 0.965) {
          peakHit = `Rejected ${round2(((runningPeakHigh - close) / runningPeakHigh) * 100)}% off peak ₹${runningPeakHigh.toFixed(2)}`;
        } else if (consecLowerClosesAfterPeak >= 2 && mfePct >= 4.0 && !prevDayWasPeak) {
          peakHit = `2 lower closes after D${runningPeakDay} peak (+${mfePct.toFixed(1)}%)`;
        }
      }

      if (failHit) {
        dayState = 'FAILING';
        triggerNote = failHit;
        if (failFlaggedDay === null) {
          failFlaggedDay = dayIdx;
          failReason = failHit;
        }
        currentState = 'FAILING';
        stateReason = failHit;
      } else if (peakHit) {
        dayState = 'PEAKING';
        triggerNote = peakHit;
        if (peakFlaggedDay === null) {
          peakFlaggedDay = dayIdx;
          peakReason = peakHit;
        }
        currentState = 'PEAKING';
        stateReason = peakHit;
      } else if (close > entry && (dayIdx < 2 || ema9 === null || close >= ema9) && (madeNewPeak || close >= runningPeakHigh * 0.975)) {
        dayState = 'EXPANDING';
        triggerNote = madeNewPeak
          ? `New 10D high ₹${high.toFixed(2)} (+${mfePct.toFixed(1)}%)`
          : `Holding near peak above 9 EMA (+${cumPct.toFixed(1)}%)`;
        currentState = 'EXPANDING';
        stateReason = triggerNote;
      } else {
        dayState = 'ACTIVE';
        triggerNote = close >= entry
          ? `Consolidating above entry (+${cumPct.toFixed(1)}%)`
          : `Pullback inside D0 stop (${cumPct.toFixed(1)}%)`;
        if (currentState !== 'PEAKING' && currentState !== 'FAILING') {
          currentState = 'ACTIVE';
          stateReason = triggerNote;
        } else {
          // Remain in active trend-follow if recovered above 9 EMA & entry after warning
          if (ema9 !== null && close > ema9 && close > entry && madeNewPeak) {
            currentState = 'EXPANDING';
            stateReason = triggerNote;
          }
        }
      }
      prevDayWasPeak = dayState === 'PEAKING';
    }

    days.push({
      dayIndex: dayIdx,
      date: bar.tradeDate,
      open: round2(open),
      high: round2(high),
      low: round2(low),
      close: round2(close),
      volume: Math.round(vol),
      rvol,
      ema9: ema9 !== null ? round2(ema9) : null,
      dayPct,
      cumPct,
      rMult,
      closeLoc,
      dayState,
      triggerNote
    });

    prevClose = close;
    lastClose = close;
    lastRvol = rvol;
    lastEma9 = ema9;
  }

  const daysElapsed = capped.length;
  const finalReturnPct = round2(((lastClose - entry) / entry) * 100);
  const finalRMult = round2((lastClose - entry) / riskPerShare);
  const givebackFromPeakPct = mfePct > 0 ? round2(Math.max(0, mfePct - finalReturnPct)) : 0;

  if (!stoppedOut && daysElapsed >= MAX_TRACK_DAYS) {
    currentState = 'COMPLETED';
    exitPrice = round2(lastClose);
    exitR = finalRMult;
    exitDate = capped[capped.length - 1].tradeDate;
    stateReason = finalReturnPct >= 0
      ? `Completed D10 (+${finalReturnPct.toFixed(1)}% · Peak +${mfePct.toFixed(1)}% on D${mfeDay})`
      : `Completed D10 (${finalReturnPct.toFixed(1)}% · Peak +${mfePct.toFixed(1)}% on D${mfeDay})`;
  }

  const benchEntry = pick.benchmarkEntryClose ??
    (benchByDate && benchSortedDates ? lookupBench(benchByDate, benchSortedDates, pick.captureDate) : null);
  const lastDate = days[days.length - 1].date;
  const benchCurr = (benchByDate && benchSortedDates ? lookupBench(benchByDate, benchSortedDates, lastDate) : null)
    ?? liveBenchmarkClose ?? benchEntry;
  const benchRetPct = benchEntry && benchCurr && benchEntry > 0
    ? round2(((benchCurr - benchEntry) / benchEntry) * 100)
    : 0;
  const alphaPct = round2(finalReturnPct - benchRetPct);

  const distEma9Pct = lastEma9 && lastEma9 > 0
    ? round2(((lastClose - lastEma9) / lastEma9) * 100)
    : null;

  return {
    ...pick,
    daysElapsed,
    currentPrice: round2(lastClose),
    returnPct: finalReturnPct,
    rMultiple: finalRMult,
    benchmarkEntryClose: benchEntry,
    benchmarkCurrentClose: benchCurr,
    benchmarkReturnPct: benchRetPct,
    alphaPct,
    mfePct: round2(mfePct),
    mfeDay,
    maePct: round2(maePct),
    maeDay,
    givebackFromPeakPct,
    ema9: lastEma9 !== null ? round2(lastEma9) : null,
    distEma9Pct,
    latestRvol: lastRvol,
    state: currentState,
    stateReason,
    peakFlaggedDay,
    peakReason,
    failFlaggedDay,
    failReason,
    exitPrice,
    exitR,
    exitDate,
    days,
    updatedAt: new Date().toISOString()
  };
}

// ── Live Strong Start Capture (Confirmed 3/3 Only, Frozen Day-0 Entry) ─────
export async function captureStrongStartSnapshots(
  candidates: StrongStartCaptureCandidate[],
  opts?: { captureDate?: string; source?: StrongStartSource; benchmarkClose?: number | null }
): Promise<{ added: number; skipped: number; totalForDate: number; captureDate: string }> {
  const store = loadStrongStartStore();
  const captureDate = opts?.captureDate || getTodayIST();
  const src: StrongStartSource = opts?.source || 'live_15m';
  let added = 0;
  let skipped = 0;

  for (const c of candidates) {
    const sym = cleanSym(c?.symbol);
    if (!sym) continue;
    // Strict Confirmed 3/3 guard
    if (c.confirmed === false) {
      skipped++;
      continue;
    }
    const entryPrice = Number(c.entryPrice || 0);
    const day0Low = Number(c.day0Low || 0);
    const pdh = Number(c.prevDayHigh || 0);
    const gapPct = Number(c.gapPct);
    if (!(entryPrice > 0) || !(day0Low > 0) || day0Low >= entryPrice || !(pdh > 0)) {
      skipped++;
      continue;
    }
    if (!Number.isFinite(gapPct) || gapPct < 0.5 || entryPrice <= pdh) {
      skipped++;
      continue;
    }
    const stopRiskPct = c.stopRiskPct != null && Number.isFinite(Number(c.stopRiskPct))
      ? Number(c.stopRiskPct)
      : round2(((entryPrice - day0Low) / entryPrice) * 100);
    if (stopRiskPct <= 0 || stopRiskPct > 6.0) {
      skipped++;
      continue;
    }

    const key = `${captureDate}_${sym}`;
    // Freeze Day-0 entry: never overwrite an already captured live entry on the same day
    if (store.picks[key]) {
      skipped++;
      continue;
    }

    const day0High = Number(c.day0High || entryPrice) >= entryPrice ? Number(c.day0High || entryPrice) : entryPrice;
    const day0Open = Number(c.day0Open || entryPrice) > 0 ? Number(c.day0Open || entryPrice) : entryPrice;
    const prevClose = Number(c.prevClose || 0) > 0
      ? Number(c.prevClose)
      : round2(day0Open / (1 + gapPct / 100));

    const newPick: StrongStartTrackedPick = {
      id: key,
      captureDate,
      symbol: sym,
      companyName: String(c.companyName || sym).trim(),
      sector: resolveSector(sym, c.sector),
      source: c.source || src,
      entryPrice: round2(entryPrice),
      day0Open: round2(day0Open),
      day0High: round2(day0High),
      day0Low: round2(day0Low),
      prevDayHigh: round2(pdh),
      prevClose: round2(prevClose),
      gapPct: round2(gapPct),
      vol15mPct: c.vol15mPct != null && Number.isFinite(Number(c.vol15mPct)) ? round2(Number(c.vol15mPct)) : null,
      day0Rvol: c.day0Rvol != null && Number.isFinite(Number(c.day0Rvol)) ? round2(Number(c.day0Rvol)) : null,
      turnoverCr: c.turnoverCr != null && Number.isFinite(Number(c.turnoverCr)) ? round2(Number(c.turnoverCr)) : null,
      stopRiskPct: round2(stopRiskPct),
      daysElapsed: 0,
      currentPrice: round2(entryPrice),
      returnPct: 0,
      rMultiple: 0,
      benchmarkEntryClose: opts?.benchmarkClose ?? null,
      benchmarkCurrentClose: opts?.benchmarkClose ?? null,
      benchmarkReturnPct: 0,
      alphaPct: 0,
      mfePct: round2(((day0High - entryPrice) / entryPrice) * 100),
      mfeDay: 0,
      maePct: round2(((day0Low - entryPrice) / entryPrice) * 100),
      maeDay: 0,
      givebackFromPeakPct: 0,
      ema9: round2(entryPrice),
      distEma9Pct: 0,
      latestRvol: c.day0Rvol != null ? round2(Number(c.day0Rvol)) : null,
      state: 'ACTIVE',
      stateReason: `Entered ${src === 'live_15m' ? 'Live 15m' : 'EOD Proxy'} (Gap +${gapPct.toFixed(1)}% · SL ${stopRiskPct.toFixed(1)}%)`,
      peakFlaggedDay: null,
      peakReason: null,
      failFlaggedDay: null,
      failReason: null,
      exitPrice: null,
      exitR: null,
      exitDate: null,
      days: [],
      priorCloses: [],
      avgVol20d: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    store.picks[key] = evaluateStrongStartLifecycle(newPick, [], opts?.benchmarkClose ?? null);
    added++;
  }

  const totalForDate = Object.values(store.picks).filter((p) => p.captureDate === captureDate).length;
  if (added > 0 || !store.snapshots[captureDate]) {
    store.snapshots[captureDate] = {
      captureDate,
      source: src,
      confirmedCount: totalForDate,
      benchmarkClose: opts?.benchmarkClose ?? store.snapshots[captureDate]?.benchmarkClose ?? null,
      capturedAt: new Date().toISOString()
    };
    saveStrongStartStore(store);
    await flushStrongStartStoreToDb(store).catch(() => {});
  }

  return { added, skipped, totalForDate, captureDate };
}

// ── Forward EOD / Live Performance Roll (D1 → D10) ─────────────────────────
export async function updateStrongStartPerformance(
  prisma: any,
  livePriceMap?: Map<string, { open?: number; high?: number; low?: number; close: number; volume?: number; date?: string }>
): Promise<{ updatedCount: number; totalPicks: number }> {
  const store = loadStrongStartStore();
  const activePicks = Object.values(store.picks).filter(
    (p) => p.daysElapsed < MAX_TRACK_DAYS && p.state !== 'STOPPED' && p.state !== 'COMPLETED'
  );
  if (activePicks.length === 0) {
    return { updatedCount: 0, totalPicks: Object.keys(store.picks).length };
  }

  const syms = Array.from(new Set(activePicks.map((p) => p.symbol)));
  const oldestDate = activePicks.reduce(
    (min, p) => (p.captureDate < min ? p.captureDate : min),
    activePicks[0].captureDate
  );

  // Pull bounded prior history for EMA-9 & 20D avg vol if missing
  const earliestPull = new Date(`${oldestDate}T00:00:00Z`);
  earliestPull.setDate(earliestPull.getDate() - 45);
  const earliestPullStr = earliestPull.toISOString().slice(0, 10);

  const [bars, bench] = await Promise.all([
    prisma.dailyBar.findMany({
      where: {
        symbol: { in: syms },
        tradeDate: { gte: earliestPullStr }
      },
      select: { symbol: true, tradeDate: true, open: true, high: true, low: true, close: true, volume: true },
      orderBy: [{ symbol: 'asc' }, { tradeDate: 'asc' }]
    }),
    fetchNiftyBenchmarkMap(oldestDate)
  ]);

  const barsBySym = new Map<string, BarLike[]>();
  for (const b of bars as any[]) {
    const sym = cleanSym(b.symbol);
    if (!sym || !(b.close > 0)) continue;
    let arr = barsBySym.get(sym);
    if (!arr) {
      arr = [];
      barsBySym.set(sym, arr);
    }
    arr.push({
      tradeDate: String(b.tradeDate),
      open: Number(b.open || b.close),
      high: Number(b.high || b.close),
      low: Number(b.low || b.close),
      close: Number(b.close),
      volume: Number(b.volume || 0)
    });
  }

  const todayStr = getTodayIST();
  let updatedCount = 0;
  for (const pick of activePicks) {
    const symBars = (barsBySym.get(pick.symbol) || []).slice();
    // Inject live session bar if newer than last DailyBar and market has live data
    const live = livePriceMap?.get(pick.symbol);
    if (live && live.close > 0) {
      const liveDate = live.date || todayStr;
      const idx = symBars.findIndex((x) => x.tradeDate === liveDate);
      const liveBar: BarLike = {
        tradeDate: liveDate,
        open: live.open && live.open > 0 ? live.open : live.close,
        high: live.high && live.high > 0 ? live.high : live.close,
        low: live.low && live.low > 0 ? live.low : live.close,
        close: live.close,
        volume: live.volume && live.volume > 0 ? live.volume : 0
      };
      if (idx >= 0) symBars[idx] = liveBar;
      else if (liveDate > pick.captureDate) symBars.push(liveBar);
    }

    if ((!pick.priorCloses || pick.priorCloses.length === 0) || !pick.avgVol20d) {
      const prior = symBars.filter((b) => b.tradeDate < pick.captureDate);
      if (prior.length > 0) {
        pick.priorCloses = prior.slice(-15).map((b) => b.close);
        const volSlice = prior.slice(-20).map((b) => b.volume).filter((v) => v > 0);
        if (volSlice.length >= 5) {
          pick.avgVol20d = Math.round(volSlice.reduce((a, b) => a + b, 0) / volSlice.length);
        }
      }
    }

    const forward = symBars.filter((b) => b.tradeDate > pick.captureDate);
    store.picks[pick.id] = evaluateStrongStartLifecycle(
      pick,
      forward,
      bench.latestClose,
      bench.byDate,
      bench.sortedDates
    );
    updatedCount++;
  }

  saveStrongStartStore(store);
  await flushStrongStartStoreToDb(store).catch(() => {});
  return { updatedCount, totalPicks: Object.keys(store.picks).length };
}

// ── 30-Session Historical Backfill (EOD Proxy from DailyBar) ───────────────
let backfillStatus: StrongStartBackfillStatus = {
  running: false,
  totalDates: 0,
  processedDates: 0,
  currentDate: null,
  totalPicksCreated: 0,
  percent: 0,
  error: null,
  startedAt: null,
  completedAt: null,
  lookbackDays: 30,
  scannedDateRange: null
};

export function getStrongStartBackfillStatus(): StrongStartBackfillStatus {
  return { ...backfillStatus };
}

export async function startStrongStartBackfill(
  prisma: any,
  opts?: { lookbackDays?: number; maxPerDay?: number; liquidUniverseSet?: Set<string> | null; onComplete?: () => void }
): Promise<{ started: boolean; message: string; status: StrongStartBackfillStatus }> {
  if (backfillStatus.running) {
    return { started: false, message: 'Strong Start backfill is already running.', status: getStrongStartBackfillStatus() };
  }

  const lookbackDays = Math.min(90, Math.max(7, Math.round(Number(opts?.lookbackDays || 30))));
  const maxPerDay = Math.min(20, Math.max(3, Math.round(Number(opts?.maxPerDay || 12))));

  backfillStatus = {
    running: true,
    totalDates: 0,
    processedDates: 0,
    currentDate: 'Finding completed NSE sessions...',
    totalPicksCreated: 0,
    percent: 2,
    error: null,
    startedAt: new Date().toISOString(),
    completedAt: null,
    lookbackDays,
    scannedDateRange: null
  };

  (async () => {
    try {
      // Safe PostgreSQL groupBy (never distinct:['tradeDate'] on 8.7M-row DailyBar!)
      const rawDates = await prisma.dailyBar.groupBy({
        by: ['tradeDate'],
        _count: { _all: true },
        orderBy: { tradeDate: 'desc' },
        take: lookbackDays + 55
      });

      // Only treat fully populated EOD sessions (>= 1000 symbols) as completed trading days
      const completedDesc = (rawDates as any[])
        .filter((d) => Number(d?._count?._all || 0) >= 1000)
        .map((d) => String(d.tradeDate));

      if (completedDesc.length < 22) {
        throw new Error(`Insufficient completed DailyBar sessions (${completedDesc.length}) for 30D backfill.`);
      }

      const targetDates = completedDesc.slice(0, lookbackDays).sort();
      const allDatesNeededDesc = completedDesc.slice(0, lookbackDays + 30);
      const oldestNeeded = allDatesNeededDesc[allDatesNeededDesc.length - 1];
      const latestNeeded = allDatesNeededDesc[0];

      backfillStatus.totalDates = targetDates.length;
      backfillStatus.scannedDateRange = `${targetDates[0]} → ${targetDates[targetDates.length - 1]}`;
      backfillStatus.currentDate = `Loading Nifty benchmark & liquid symbols...`;
      backfillStatus.percent = 8;

      const [bench, activeSymRows] = await Promise.all([
        fetchNiftyBenchmarkMap(targetDates[0]),
        prisma.dailyBar.groupBy({
          by: ['symbol'],
          where: { tradeDate: { gte: targetDates[0], lte: latestNeeded } }
        })
      ]);

      let symbols: string[] = (activeSymRows as any[])
        .map((r) => cleanSym(r.symbol))
        .filter((s) => s && !s.includes(' ') && s.length <= 20);

      if (opts?.liquidUniverseSet && opts.liquidUniverseSet.size >= 100) {
        symbols = symbols.filter((s) => opts.liquidUniverseSet!.has(s));
      }

      const store = loadStrongStartStore();
      const targetSet = new Set(targetDates);
      const candidatesByDate = new Map<string, StrongStartTrackedPick[]>();
      for (const d of targetDates) candidatesByDate.set(d, []);

      // Process symbols in memory-safe batches of 250
      const BATCH_SIZE = 250;
      const totalBatches = Math.ceil(symbols.length / BATCH_SIZE);

      for (let bIdx = 0; bIdx < totalBatches; bIdx++) {
        const batchSyms = symbols.slice(bIdx * BATCH_SIZE, (bIdx + 1) * BATCH_SIZE);
        backfillStatus.currentDate = `Scanning batch ${bIdx + 1}/${totalBatches} (${Math.min((bIdx + 1) * BATCH_SIZE, symbols.length)}/${symbols.length} stocks)`;
        backfillStatus.percent = Math.min(92, Math.round(10 + ((bIdx + 1) / totalBatches) * 80));
        backfillStatus.processedDates = Math.min(
          targetDates.length,
          Math.round(((bIdx + 1) / totalBatches) * targetDates.length)
        );

        const rows = await prisma.dailyBar.findMany({
          where: {
            symbol: { in: batchSyms },
            tradeDate: { gte: oldestNeeded, lte: latestNeeded }
          },
          select: { symbol: true, tradeDate: true, open: true, high: true, low: true, close: true, volume: true },
          orderBy: [{ symbol: 'asc' }, { tradeDate: 'asc' }]
        });

        const bySym = new Map<string, BarLike[]>();
        for (const r of rows as any[]) {
          const s = cleanSym(r.symbol);
          if (!s || !(r.close > 0)) continue;
          let arr = bySym.get(s);
          if (!arr) {
            arr = [];
            bySym.set(s, arr);
          }
          arr.push({
            tradeDate: String(r.tradeDate),
            open: Number(r.open || r.close),
            high: Number(r.high || r.close),
            low: Number(r.low || r.close),
            close: Number(r.close),
            volume: Number(r.volume || 0)
          });
        }

        for (const [sym, series] of bySym.entries()) {
          if (series.length < 22) continue;
          for (let i = 20; i < series.length; i++) {
            const bar = series[i];
            if (!targetSet.has(bar.tradeDate)) continue;
            const prev = series[i - 1];
            if (!(prev.close > 0) || !(prev.high > 0) || !(bar.close >= 30)) continue;
            if (!(bar.low > 0) || bar.low >= bar.close) continue;

            // Turnover gate: ₹5 Cr (50M) matching Intraday Pro Liquid Pool default gate
            const turnoverCr = (bar.close * bar.volume) / 1e7;
            if (turnoverCr < 5.0) continue;

            // Pillar 1: Gap >= +0.5%
            const gapPct = ((bar.open - prev.close) / prev.close) * 100;
            if (gapPct < 0.5 || gapPct > 18.0) continue;

            // Pillar 2: Close > PDH (and held upper portion of day range)
            if (bar.close <= prev.high) continue;
            const dayRange = Math.max(0.0001, bar.high - bar.low);
            const closeLoc = (bar.close - bar.low) / dayRange;
            if (closeLoc < 0.55) continue;

            // Pillar 3: Volume surge proxy (RVOL >= 1.8x of prior 20D avg)
            let volSum = 0;
            let volCnt = 0;
            for (let k = i - 20; k < i; k++) {
              if (series[k].volume > 0) {
                volSum += series[k].volume;
                volCnt++;
              }
            }
            if (volCnt < 10) continue;
            const avgVol20d = volSum / volCnt;
            if (avgVol20d <= 0) continue;
            const rvol = bar.volume / avgVol20d;
            if (rvol < 1.8) continue;

            // Risk Gate: Tight Day-0 Low stop <= 6.0%
            const stopRiskPct = ((bar.close - bar.low) / bar.close) * 100;
            if (stopRiskPct <= 0 || stopRiskPct > 6.0) continue;

            const priorCloses = series.slice(Math.max(0, i - 15), i).map((x) => x.close);
            const forward = series.slice(i + 1, i + 1 + MAX_TRACK_DAYS);

            const basePick: StrongStartTrackedPick = {
              id: `${bar.tradeDate}_${sym}`,
              captureDate: bar.tradeDate,
              symbol: sym,
              companyName: sym,
              sector: resolveSector(sym),
              source: 'eod_proxy',
              entryPrice: round2(bar.close),
              day0Open: round2(bar.open),
              day0High: round2(bar.high),
              day0Low: round2(bar.low),
              prevDayHigh: round2(prev.high),
              prevClose: round2(prev.close),
              gapPct: round2(gapPct),
              vol15mPct: null,
              day0Rvol: round2(rvol),
              turnoverCr: round2(turnoverCr),
              stopRiskPct: round2(stopRiskPct),
              daysElapsed: 0,
              currentPrice: round2(bar.close),
              returnPct: 0,
              rMultiple: 0,
              benchmarkEntryClose: lookupBench(bench.byDate, bench.sortedDates, bar.tradeDate),
              benchmarkCurrentClose: bench.latestClose,
              benchmarkReturnPct: 0,
              alphaPct: 0,
              mfePct: round2(((bar.high - bar.close) / bar.close) * 100),
              mfeDay: 0,
              maePct: round2(((bar.low - bar.close) / bar.close) * 100),
              maeDay: 0,
              givebackFromPeakPct: 0,
              ema9: null,
              distEma9Pct: null,
              latestRvol: round2(rvol),
              state: 'ACTIVE',
              stateReason: '',
              peakFlaggedDay: null,
              peakReason: null,
              failFlaggedDay: null,
              failReason: null,
              exitPrice: null,
              exitR: null,
              exitDate: null,
              days: [],
              priorCloses,
              avgVol20d: Math.round(avgVol20d),
              createdAt: `${bar.tradeDate}T15:30:00.000Z`,
              updatedAt: new Date().toISOString()
            };

            const evaluated = evaluateStrongStartLifecycle(
              basePick,
              forward,
              bench.latestClose,
              bench.byDate,
              bench.sortedDates
            );
            // Attach accurate D0 volume
            if (evaluated.days[0]) evaluated.days[0].volume = Math.round(bar.volume);
            candidatesByDate.get(bar.tradeDate)?.push(evaluated);
          }
        }

        // Let event loop breathe
        await new Promise((r) => setTimeout(r, 8));
      }

      // Rank & keep top maxPerDay candidates per session (never overwrite existing live_15m entries!)
      let totalSaved = 0;
      for (const dateStr of targetDates) {
        const list = candidatesByDate.get(dateStr) || [];
        list.sort((a, b) => {
          const scoreA = (a.day0Rvol || 1) * (1 + Math.min(a.gapPct, 10) / 10);
          const scoreB = (b.day0Rvol || 1) * (1 + Math.min(b.gapPct, 10) / 10);
          return scoreB - scoreA;
        });
        const picked = list.slice(0, maxPerDay);
        for (const p of picked) {
          const existing = store.picks[p.id];
          if (existing && existing.source === 'live_15m') continue;
          store.picks[p.id] = p;
          totalSaved++;
        }
        const dayTotal = Object.values(store.picks).filter((x) => x.captureDate === dateStr).length;
        store.snapshots[dateStr] = {
          captureDate: dateStr,
          source: store.snapshots[dateStr]?.source === 'live_15m' ? 'live_15m' : 'eod_proxy',
          confirmedCount: dayTotal,
          benchmarkClose: lookupBench(bench.byDate, bench.sortedDates, dateStr),
          capturedAt: new Date().toISOString()
        };
      }

      saveStrongStartStore(store);
      await flushStrongStartStoreToDb(store);

      backfillStatus = {
        ...backfillStatus,
        running: false,
        processedDates: targetDates.length,
        currentDate: null,
        totalPicksCreated: totalSaved,
        percent: 100,
        error: null,
        completedAt: new Date().toISOString()
      };

      console.log(
        `[StrongStart Backfill] Completed ${targetDates.length} sessions (${backfillStatus.scannedDateRange}) -> ${totalSaved} picks saved.`
      );
      if (typeof opts?.onComplete === 'function') {
        try { opts.onComplete(); } catch {}
      }
    } catch (err: any) {
      console.error('[StrongStart Backfill] Error:', err?.message || err);
      backfillStatus = {
        ...backfillStatus,
        running: false,
        currentDate: null,
        error: err?.message || String(err),
        completedAt: new Date().toISOString()
      };
    }
  })();

  return {
    started: true,
    message: `Strong Start backfill started across ${lookbackDays} completed trading sessions.`,
    status: getStrongStartBackfillStatus()
  };
}

// ── Filtering, Sorting & Analytics Summary ─────────────────────────────────
export function getStrongStartPicks(opts?: StrongStartFilterOptions): StrongStartTrackedPick[] {
  const store = loadStrongStartStore();
  let rows = Object.values(store.picks || {});

  if (opts?.rangeDays && opts.rangeDays > 0) {
    const uniqueDatesDesc = Array.from(new Set(rows.map((r) => r.captureDate))).sort().reverse();
    const allowed = new Set(uniqueDatesDesc.slice(0, opts.rangeDays));
    rows = rows.filter((r) => allowed.has(r.captureDate));
  }

  if (opts?.source && opts.source !== 'all') {
    rows = rows.filter((r) => r.source === opts.source);
  }

  if (opts?.state && opts.state !== 'all') {
    const st = opts.state.toUpperCase();
    if (st === 'ACTIVE_OPEN') {
      rows = rows.filter((r) => r.state !== 'COMPLETED' && r.state !== 'STOPPED');
    } else if (st === 'PEAKING_ANY') {
      rows = rows.filter((r) => r.state === 'PEAKING' || r.peakFlaggedDay !== null);
    } else if (st === 'FAILING_ANY') {
      rows = rows.filter((r) => r.state === 'FAILING' || r.state === 'STOPPED' || r.failFlaggedDay !== null);
    } else {
      rows = rows.filter((r) => r.state === st);
    }
  }

  if (opts?.dayWindow && opts.dayWindow !== 'all') {
    if (opts.dayWindow === 'd0_2') rows = rows.filter((r) => r.daysElapsed <= 2);
    else if (opts.dayWindow === 'd3_5') rows = rows.filter((r) => r.daysElapsed >= 3 && r.daysElapsed <= 5);
    else if (opts.dayWindow === 'd6_10') rows = rows.filter((r) => r.daysElapsed >= 6);
  }

  if (opts?.search && opts.search.trim()) {
    const q = opts.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.sector.toLowerCase().includes(q) ||
        r.stateReason.toLowerCase().includes(q)
    );
  }

  const sort = opts?.sort || 'date_desc';
  const urgencyRank = (st: StrongStartState): number => {
    switch (st) {
      case 'PEAKING': return 5;
      case 'FAILING': return 4;
      case 'STOPPED': return 3;
      case 'EXPANDING': return 2;
      case 'ACTIVE': return 1;
      case 'COMPLETED': return 0;
    }
  };

  rows.sort((a, b) => {
    if (sort === 'mfe_desc') return b.mfePct - a.mfePct;
    if (sort === 'ret_desc') return b.returnPct - a.returnPct;
    if (sort === 'ret_asc') return a.returnPct - b.returnPct;
    if (sort === 'r_desc') return b.rMultiple - a.rMultiple;
    if (sort === 'days_desc') return b.daysElapsed - a.daysElapsed || b.captureDate.localeCompare(a.captureDate);
    if (sort === 'peak_urgency') {
      return urgencyRank(b.state) - urgencyRank(a.state) || b.mfePct - a.mfePct;
    }
    return b.captureDate.localeCompare(a.captureDate) || b.mfePct - a.mfePct;
  });

  return rows;
}

export function computeStrongStartSummary(rowsInput?: StrongStartTrackedPick[]) {
  const rows = rowsInput || getStrongStartPicks({});
  const store = loadStrongStartStore();
  const totalTracked = rows.length;

  const activeCount = rows.filter((r) => r.state !== 'COMPLETED' && r.state !== 'STOPPED').length;
  const completedCount = rows.filter((r) => r.state === 'COMPLETED').length;
  const stoppedCount = rows.filter((r) => r.state === 'STOPPED').length;
  const peakingNowCount = rows.filter((r) => r.state === 'PEAKING').length;
  const failingNowCount = rows.filter((r) => r.state === 'FAILING').length;
  const expandingCount = rows.filter((r) => r.state === 'EXPANDING').length;
  const liveCount = rows.filter((r) => r.source === 'live_15m').length;
  const proxyCount = rows.filter((r) => r.source === 'eod_proxy').length;

  const winners = rows.filter((r) => (r.exitR !== null ? r.exitR > 0 : r.returnPct > 0));
  const winRate = totalTracked > 0 ? round2((winners.length / totalTracked) * 100) : 0;

  const avg = (arr: number[]) => (arr.length > 0 ? round2(arr.reduce((a, b) => a + b, 0) / arr.length) : 0);
  const median = (arr: number[]) => {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : round2((s[mid - 1] + s[mid]) / 2);
  };

  const avgReturn = avg(rows.map((r) => r.returnPct));
  const avgR = avg(rows.map((r) => (r.exitR !== null && r.state === 'STOPPED' ? r.exitR : r.rMultiple)));
  const avgAlpha = avg(rows.map((r) => r.alphaPct));
  const avgMfe = avg(rows.map((r) => r.mfePct));
  const avgMae = avg(rows.map((r) => r.maePct));
  const avgGivebackPct = avg(rows.filter((r) => r.mfePct > 0).map((r) => r.givebackFromPeakPct));
  const medianPeakDay = median(rows.filter((r) => r.mfeDay > 0).map((r) => r.mfeDay));

  const peakD1_2 = rows.filter((r) => r.mfeDay >= 1 && r.mfeDay <= 2).length;
  const peakD3_5 = rows.filter((r) => r.mfeDay >= 3 && r.mfeDay <= 5).length;
  const peakD6_10 = rows.filter((r) => r.mfeDay >= 6).length;

  const peakHitRows = rows.filter((r) => r.peakFlaggedDay !== null);
  const failHitRows = rows.filter((r) => r.failFlaggedDay !== null);

  return {
    totalTracked,
    totalSnapshots: Object.keys(store.snapshots || {}).length,
    activeCount,
    completedCount,
    expandingCount,
    peakingNowCount,
    failingNowCount,
    stoppedCount,
    liveCount,
    proxyCount,
    winRate,
    avgReturn,
    avgR,
    avgAlpha,
    avgMfe,
    avgMae,
    avgGivebackPct,
    medianPeakDay,
    peakDayDistribution: {
      d1_2: peakD1_2,
      d3_5: peakD3_5,
      d6_10: peakD6_10
    },
    peakFlaggedTotal: peakHitRows.length,
    failFlaggedTotal: failHitRows.length,
    avgPeakDayFlagged: avg(peakHitRows.map((r) => r.peakFlaggedDay!)),
    avgFailDayFlagged: avg(failHitRows.map((r) => r.failFlaggedDay!)),
    latestDate: rows.length > 0 ? rows.reduce((m, r) => (r.captureDate > m ? r.captureDate : m), rows[0].captureDate) : null,
    earliestDate: rows.length > 0 ? rows.reduce((m, r) => (r.captureDate < m ? r.captureDate : m), rows[0].captureDate) : null
  };
}
