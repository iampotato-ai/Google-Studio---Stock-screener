import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import yahooFinanceModule from 'yahoo-finance2';

const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.resolve(DATA_DIR, 'bull_snort_tracker.json');

export interface SnapshotCandidate {
  symbol: string;
  name?: string;
  sector?: string;
  industry?: string;
  price: number;
  dma200?: number;
  dma_200?: number;
  baseMonths?: number;
  surgeRatio?: number;
  volume?: number;
  avgVolume?: number;
  rvol?: number;
  isBlueBar?: boolean;
  isGreenBar?: boolean;
  isOrangeBar?: boolean;
  lowestVolPeriod?: 'Y' | 'Q' | 'M' | null;
  lowestVolDesc?: string | null;
  high_1m?: number;
  dist_high_1m_pct?: number;
  is_1m_high?: boolean;
  is_near_1m_high?: boolean;
  ema_9?: number;
  ema_21?: number;
  sma_50?: number;
  ma_structure?: string;
  ma_structure_desc?: string;
  dist_ema9_pct?: number;
  dist_ema21_pct?: number;
  dist_sma50_pct?: number;
  delivery_pct?: number | null;
  turnover_cr?: number | null;
  date?: string;
}

export interface BullSnortSnapshotRecord {
  id: string;
  scan_date: string;
  total_candidates: number;
  benchmark_close: number | null;
  created_at: string;
}

export interface BullSnortPickRecord {
  id: string;
  scan_date: string;
  symbol: string;
  company_name: string;
  sector: string;
  industry: string;
  entry_price: number;
  dma_200: number | null;
  base_months: number | null;
  surge_ratio: number | null;
  current_price: number;
  benchmark_entry_close: number | null;
  benchmark_current_close: number | null;
  return_pct: number;
  benchmark_return_pct: number;
  alpha_pct: number;
  ret_1w: number | null;
  ret_2w: number | null;
  ret_1m: number | null;
  ret_3m: number | null;
  ret_6m: number | null;
  max_gain_pct: number;
  max_drawdown_pct: number;
  ema_9?: number | null;
  ema_21?: number | null;
  sma_50?: number | null;
  sma_200?: number | null;
  ma_structure?: string;
  ma_structure_desc?: string;
  dist_ema9_pct?: number | null;
  dist_ema21_pct?: number | null;
  dist_sma50_pct?: number | null;
  dist_dma200_pct?: number | null;
  volume?: number | null;
  avg_volume?: number | null;
  rvol?: number | null;
  scan_volume?: number | null;
  scan_surge_ratio?: number | null;
  is_blue_bar?: boolean;
  is_green_bar?: boolean;
  is_orange_bar?: boolean;
  lowest_vol_period?: 'Y' | 'Q' | 'M' | null;
  lowest_vol_desc?: string | null;
  high_1m?: number | null;
  dist_high_1m_pct?: number | null;
  dist_1m_high_pct?: number | null;
  is_1m_high?: boolean;
  is_near_1m_high?: boolean;
  market_cap_cr?: number | null;
  mcap_tier?: 'LARGE' | 'MID' | 'SMALL' | 'MICRO' | 'UNKNOWN';
  avg_turnover_cr?: number | null;
  is_sme?: boolean;
  is_active_leader?: boolean;
  winner_score?: number;
  day_change_pct?: number | null;
  delivery_pct?: number | null;
  turnover_cr?: number | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export type BsMcapTier = 'LARGE' | 'MID' | 'SMALL' | 'MICRO' | 'UNKNOWN';

export interface BullSnortFactorEdgeRow {
  label: string;
  filter_key: string;
  filter_value: string;
  count: number;
  wins: number;
  positive: number;
  baggers: number;
  win_rate_pct: number;
  bagger_rate_pct: number;
  avg_return_pct: number;
  avg_max_gain_pct: number;
  avg_alpha_pct: number;
  active_leaders: number;
}

export interface BullSnortFactorEdgeAnalytics {
  sample_size: number;
  by_base_months: BullSnortFactorEdgeRow[];
  by_surge_ratio: BullSnortFactorEdgeRow[];
  by_ma_structure: BullSnortFactorEdgeRow[];
  by_volume_alert: BullSnortFactorEdgeRow[];
  by_mcap_tier: BullSnortFactorEdgeRow[];
  by_sector: BullSnortFactorEdgeRow[];
}

let bsSmeSymbolsSet: Set<string> | null = null;
function getBsSmeSet(): Set<string> {
  if (bsSmeSymbolsSet) return bsSmeSymbolsSet;
  const set = new Set<string>();
  try {
    const p = path.resolve(process.cwd(), 'sme_symbols.json');
    if (fs.existsSync(p)) {
      const arr = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (Array.isArray(arr)) {
        for (const s of arr) {
          const clean = String(s || '').toUpperCase().replace(/\.NS$/, '').trim();
          if (clean) set.add(clean);
        }
      }
    }
  } catch {
    // optional
  }
  bsSmeSymbolsSet = set;
  return set;
}

export function classifyBullSnortMcapTier(mcapCr: number | null | undefined): BsMcapTier {
  if (mcapCr === null || mcapCr === undefined || isNaN(Number(mcapCr)) || Number(mcapCr) <= 0) return 'UNKNOWN';
  const v = Number(mcapCr);
  if (v >= 20000) return 'LARGE';
  if (v >= 5000) return 'MID';
  if (v >= 500) return 'SMALL';
  return 'MICRO';
}

export function isBullSnortActiveLeader(p: BullSnortPickRecord): boolean {
  const price = Number(p.current_price || 0);
  const dma200 = Number(p.dma_200 || 0);
  const dd = Number(p.max_drawdown_pct ?? -100);
  const ma = String(p.ma_structure || '').toUpperCase();
  if (price <= 0) return false;
  if (dma200 > 0 && price < dma200) return false;
  if (dd < -20) return false;
  const maOk = ['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(ma);
  const perfOk = Number(p.max_gain_pct || 0) >= 5 || Number(p.return_pct || 0) >= 0;
  return maOk && perfOk;
}

export function computeBullSnortWinnerScore(p: BullSnortPickRecord): number {
  // 1. Trigger Quality (30 pts): Base duration (15) + Scan Volume Surge (15)
  const baseMonths = Math.max(0, Number(p.base_months || 0));
  const basePts = Math.min(15, (Math.min(baseMonths, 6) / 6) * 15);
  const surge = Math.max(0, Number(p.scan_surge_ratio ?? p.surge_ratio ?? 0));
  const surgePts = Math.min(15, (Math.min(surge, 12) / 12) * 15);
  const triggerPts = basePts + surgePts;

  // 2. Post-Signal Performance & Alpha (35 pts)
  const maxGain = Math.max(0, Math.min(50, Number(p.max_gain_pct || 0)));
  const ret = Math.max(-15, Math.min(45, Number(p.return_pct || 0)));
  const alpha = Math.max(-15, Math.min(35, Number(p.alpha_pct || 0)));
  const perfPts =
    (maxGain / 50) * 14 +
    ((ret + 15) / 60) * 11 +
    ((alpha + 15) / 50) * 10;

  // 3. Live Trend Structure, Drawdown & Volume Context (35 pts)
  const ma = String(p.ma_structure || '').toUpperCase();
  const above200 = !p.dma_200 || p.dma_200 <= 0 || Number(p.current_price || 0) >= Number(p.dma_200 || 0);
  let maPts = 0;
  if (ma === 'ABOVE_9EMA') maPts = above200 ? 16 : 9;
  else if (ma === 'BETWEEN_9_21') maPts = above200 ? 14.5 : 8;
  else if (ma === 'BETWEEN_21_50') maPts = above200 ? 12 : 6;
  else if (ma === 'NEAR_50SMA') maPts = above200 ? 9 : 4;
  else if (ma === 'BELOW_50SMA') maPts = above200 ? 4 : 0;

  const dd = Number(p.max_drawdown_pct ?? -100);
  let ddPts = 0;
  if (dd >= -3) ddPts = 10;
  else if (dd >= -8) ddPts = 8;
  else if (dd >= -12) ddPts = 6;
  else if (dd >= -20) ddPts = 3;

  let ctxPts = 0;
  if (p.is_1m_high) ctxPts += 5;
  else if (p.is_near_1m_high) ctxPts += 4;
  else if ((p.dist_high_1m_pct ?? p.dist_1m_high_pct ?? -99) >= -8) ctxPts += 2;

  if (p.is_blue_bar) ctxPts += 4;
  else if (p.is_orange_bar || p.lowest_vol_period) ctxPts += 3.5;
  else if (p.is_green_bar) ctxPts += 2.5;
  ctxPts = Math.min(9, ctxPts);

  let total = triggerPts + perfPts + maPts + ddPts + ctxPts;
  if (p.avg_turnover_cr !== null && p.avg_turnover_cr !== undefined && p.avg_turnover_cr < 0.5) {
    total -= 6;
  }

  return Math.max(0, Math.min(100, Math.round(total)));
}

export interface TrackerStore {
  snapshots: Record<string, BullSnortSnapshotRecord>;
  picks: Record<string, BullSnortPickRecord>;
}

let memoryStoreCache: TrackerStore | null = null;
let lastCacheTime = 0;

export function loadStore(): TrackerStore {
  const now = Date.now();
  // Use cached store if read within last 3 seconds
  if (memoryStoreCache && now - lastCacheTime < 3000) {
    return memoryStoreCache;
  }

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_FILE)) {
      const initial: TrackerStore = { snapshots: {}, picks: {} };
      fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf-8');
      memoryStoreCache = initial;
      lastCacheTime = now;
      return initial;
    }
    const rawBuffer = fs.readFileSync(DB_FILE);
    let parsed: any = null;
    try {
      const raw = rawBuffer.toString('utf-8');
      parsed = JSON.parse(raw);
    } catch (parseErr: any) {
      // Check if there are compressed zlib bytes embedded or corrupted control characters
      const idx = rawBuffer.indexOf(Buffer.from([0x78, 0x9c]));
      if (idx !== -1) {
        try {
          const decompressed = zlib.inflateSync(rawBuffer.subarray(idx));
          const full = Buffer.concat([rawBuffer.subarray(0, idx), decompressed]);
          parsed = JSON.parse(full.toString('utf-8'));
          // Write back clean recovered JSON
          fs.writeFileSync(DB_FILE, JSON.stringify(parsed, null, 2), 'utf-8');
          console.log('[BullSnort Tracker] Auto-recovered store from compressed stream.');
        } catch (recoverErr) {
          // ignore
        }
      }
      // If primary file failed, check if backup exists and is valid
      const backupFile = `${DB_FILE}.bak`;
      if (!parsed && fs.existsSync(backupFile)) {
        try {
          const backupRaw = fs.readFileSync(backupFile, 'utf-8');
          parsed = JSON.parse(backupRaw);
          fs.writeFileSync(DB_FILE, backupRaw, 'utf-8');
          console.log('[BullSnort Tracker] Restored store from backup file.');
        } catch (backupErr) {
          // ignore
        }
      }
      if (!parsed) {
        throw parseErr;
      }
    }
    const store: TrackerStore = {
      snapshots: parsed.snapshots || {},
      picks: parsed.picks || {}
    };
    memoryStoreCache = store;
    lastCacheTime = now;
    return store;
  } catch (err) {
    console.error('[BullSnort Tracker] Error loading store from file:', err);
    if (memoryStoreCache && Object.keys(memoryStoreCache.picks || {}).length > 0) {
      return memoryStoreCache;
    }
    return { snapshots: {}, picks: {} };
  }
}

const PG_STORE_ROW_ID = 'tracker_v1';
let boundPrisma: any = null;
let pgTableEnsured = false;
let pgSyncInFlight: Promise<void> | null = null;
let pgPendingStore: TrackerStore | null = null;
let pgSyncTimer: ReturnType<typeof setTimeout> | null = null;

async function ensurePgStoreTable(prismaClient: any): Promise<boolean> {
  if (pgTableEnsured) return true;
  if (!prismaClient || typeof prismaClient.$executeRawUnsafe !== 'function') return false;
  await prismaClient.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "BullSnortStore" (
      "id" TEXT PRIMARY KEY,
      "payload" JSONB NOT NULL,
      "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  pgTableEnsured = true;
  return true;
}

function writeStoreFileOnly(store: TrackerStore): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const jsonStr = JSON.stringify(store, null, 2);
  JSON.parse(jsonStr);
  const tmpFile = `${DB_FILE}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, jsonStr, 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
  fs.copyFileSync(DB_FILE, `${DB_FILE}.bak`);
}

function mergeStores(localStore: TrackerStore, dbStore: TrackerStore): { merged: TrackerStore; dbHadMore: boolean; localHadMore: boolean } {
  const mergedSnapshots: Record<string, BullSnortSnapshotRecord> = { ...(dbStore.snapshots || {}) };
  const mergedPicks: Record<string, BullSnortPickRecord> = { ...(dbStore.picks || {}) };
  let localHadMore = false;
  let dbHadMore = false;

  for (const [k, snap] of Object.entries(localStore.snapshots || {})) {
    const dbSnap = mergedSnapshots[k];
    if (!dbSnap) {
      mergedSnapshots[k] = snap;
      localHadMore = true;
    } else if ((snap.total_candidates || 0) > (dbSnap.total_candidates || 0)) {
      mergedSnapshots[k] = snap;
      localHadMore = true;
    }
  }
  for (const k of Object.keys(dbStore.snapshots || {})) {
    if (!localStore.snapshots?.[k]) dbHadMore = true;
  }

  for (const [k, pick] of Object.entries(localStore.picks || {})) {
    const dbPick = mergedPicks[k];
    if (!dbPick) {
      mergedPicks[k] = pick;
      localHadMore = true;
    } else {
      const lTs = Date.parse(pick.updated_at || pick.created_at || '') || 0;
      const dTs = Date.parse(dbPick.updated_at || dbPick.created_at || '') || 0;
      if (lTs > dTs) {
        mergedPicks[k] = pick;
        localHadMore = true;
      }
    }
  }
  for (const k of Object.keys(dbStore.picks || {})) {
    if (!localStore.picks?.[k]) dbHadMore = true;
  }

  return { merged: { snapshots: mergedSnapshots, picks: mergedPicks }, dbHadMore, localHadMore };
}

async function runPgPersistLoop(): Promise<void> {
  if (pgSyncInFlight) return pgSyncInFlight;
  pgSyncInFlight = (async () => {
    while (pgPendingStore && boundPrisma) {
      const toSave = pgPendingStore;
      pgPendingStore = null;
      try {
        await ensurePgStoreTable(boundPrisma);
        const jsonStr = JSON.stringify(toSave);
        await boundPrisma.$executeRawUnsafe(
          `INSERT INTO "BullSnortStore" ("id", "payload", "updatedAt")
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT ("id") DO UPDATE
           SET "payload" = EXCLUDED."payload", "updatedAt" = NOW()`,
          PG_STORE_ROW_ID,
          jsonStr
        );
      } catch (err: any) {
        console.warn('[BullSnort Tracker] DB persist notice:', err?.message || err);
      }
    }
  })().finally(() => {
    pgSyncInFlight = null;
  });
  return pgSyncInFlight;
}

function schedulePgPersist(store: TrackerStore): void {
  if (!boundPrisma) return;
  pgPendingStore = store;
  if (pgSyncTimer) return;
  pgSyncTimer = setTimeout(() => {
    pgSyncTimer = null;
    runPgPersistLoop().catch(() => {});
  }, 400);
}

export async function flushBullSnortStoreToDb(store?: TrackerStore): Promise<void> {
  if (!boundPrisma) return;
  if (pgSyncTimer) {
    clearTimeout(pgSyncTimer);
    pgSyncTimer = null;
  }
  pgPendingStore = store || loadStore();
  await runPgPersistLoop();
}

export async function hydrateBullSnortStoreFromDb(prismaClient: any): Promise<void> {
  if (!prismaClient) return;
  boundPrisma = prismaClient;
  try {
    const ok = await ensurePgStoreTable(prismaClient);
    if (!ok) return;
    const rows: any[] = await prismaClient.$queryRawUnsafe(
      `SELECT "payload" FROM "BullSnortStore" WHERE "id" = $1 LIMIT 1`,
      PG_STORE_ROW_ID
    );
    const localStore = loadStore();
    if (!rows || rows.length === 0 || !rows[0]?.payload) {
      if (Object.keys(localStore.picks || {}).length > 0 || Object.keys(localStore.snapshots || {}).length > 0) {
        await flushBullSnortStoreToDb(localStore);
        console.log(`[BullSnort Tracker] Seeded PostgreSQL with ${Object.keys(localStore.picks).length} picks across ${Object.keys(localStore.snapshots).length} snapshots.`);
      }
      return;
    }
    const rawPayload = rows[0].payload;
    const dbPayload = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload;
    const dbStore: TrackerStore = {
      snapshots: dbPayload?.snapshots || {},
      picks: dbPayload?.picks || {}
    };
    const { merged, dbHadMore, localHadMore } = mergeStores(localStore, dbStore);
    if (dbHadMore) {
      memoryStoreCache = merged;
      lastCacheTime = Date.now();
      writeStoreFileOnly(merged);
      console.log(`[BullSnort Tracker] Hydrated ${Object.keys(merged.picks).length} picks across ${Object.keys(merged.snapshots).length} snapshots from PostgreSQL.`);
    }
    if (localHadMore) {
      await flushBullSnortStoreToDb(merged);
    }
  } catch (err: any) {
    console.warn('[BullSnort Tracker] DB hydrate notice:', err?.message || err);
  }
}

export function saveStore(store: TrackerStore): void {
  try {
    memoryStoreCache = store;
    lastCacheTime = Date.now();
    writeStoreFileOnly(store);
    schedulePgPersist(store);
  } catch (err) {
    console.error('[BullSnort Tracker] Error saving store to file:', err);
  }
}

/**
 * Save current Bull Snort scan matches into the database
 */
function isWeekendIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const d = new Date(`${dateStr}T12:00:00Z`);
  const day = d.getUTCDay();
  return day === 0 || day === 6;
}

export async function recordBullSnortSnapshot(
  candidates: SnapshotCandidate[],
  scanDate?: string
): Promise<{ success: boolean; insertedCount: number; scanDate: string }> {
  const store = loadStore();
  // Prefer the actual market bar date from candidates rather than wall-clock weekend date
  const candidateDate = candidates.find(c => c.date && /^\d{4}-\d{2}-\d{2}$/.test(c.date))?.date;
  const dateStr = scanDate || candidateDate || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (isWeekendIsoDate(dateStr)) {
    return { success: true, insertedCount: 0, scanDate: dateStr };
  }
  const now = new Date().toISOString();

  // Fetch benchmark close (Nifty 500: ^CRSLDX)
  let benchClose: number | null = null;
  try {
    const benchQuote = await yahooFinance.quote('^CRSLDX', {}, { validateResult: false }).catch(() => null);
    if (benchQuote && typeof benchQuote.regularMarketPrice === 'number') {
      benchClose = Number(benchQuote.regularMarketPrice.toFixed(2));
    } else {
      const fallbackQuote = await yahooFinance.quote('^NSEI', {}, { validateResult: false }).catch(() => null);
      if (fallbackQuote && typeof fallbackQuote.regularMarketPrice === 'number') {
        benchClose = Number(fallbackQuote.regularMarketPrice.toFixed(2));
      }
    }
  } catch (e) {
    // pass
  }

  const snapshotId = `bs_snap_${dateStr}`;
  const existingSnap = store.snapshots[dateStr];

  store.snapshots[dateStr] = {
    id: snapshotId,
    scan_date: dateStr,
    total_candidates: candidates.length,
    benchmark_close: benchClose !== null ? benchClose : (existingSnap?.benchmark_close ?? null),
    created_at: existingSnap?.created_at || now
  };

  let insertedCount = 0;
  for (const c of candidates) {
    if (!c.symbol || !c.price) continue;
    const cleanSym = c.symbol.toUpperCase().replace(/\.NS$/, '');
    const pickKey = `${dateStr}_${cleanSym}`;
    const existingPick = store.picks[pickKey];

    const entryPrice = existingPick?.entry_price ?? Number(c.price.toFixed(2));
    const currPrice = Number(c.price.toFixed(2));
    const returnPct = entryPrice > 0 ? Number((((currPrice - entryPrice) / entryPrice) * 100).toFixed(2)) : 0;

    const vol = c.volume ?? existingPick?.volume ?? null;
    const avgVol = c.avgVolume ?? existingPick?.avg_volume ?? null;
    const surge = c.surgeRatio ?? c.rvol ?? existingPick?.surge_ratio ?? existingPick?.rvol ?? 1.2;
    const rvol = c.rvol ?? c.surgeRatio ?? existingPick?.rvol ?? surge;
    const isBlue = c.isBlueBar ?? (existingPick?.is_blue_bar ?? (surge >= 1.5 && surge < 2.5));
    const isGreen = c.isGreenBar ?? (existingPick?.is_green_bar ?? (surge >= 2.0));
    const isOrange = c.isOrangeBar ?? (existingPick?.is_orange_bar ?? (surge <= 0.6));

    const maData = computeMAStructure(
      currPrice,
      c.ema_9 ?? existingPick?.ema_9 ?? null,
      c.ema_21 ?? existingPick?.ema_21 ?? null,
      c.sma_50 ?? existingPick?.sma_50 ?? null,
      c.dma_200 ?? c.dma200 ?? existingPick?.dma_200 ?? null,
      returnPct
    );

    store.picks[pickKey] = {
      id: existingPick?.id || `pick_${dateStr}_${cleanSym}`,
      scan_date: dateStr,
      symbol: cleanSym,
      company_name: c.name || existingPick?.company_name || cleanSym,
      sector: c.sector || existingPick?.sector || 'NSE',
      industry: c.industry || existingPick?.industry || 'Equities',
      entry_price: entryPrice,
      dma_200: c.dma200 ? Number(c.dma200.toFixed(2)) : (existingPick?.dma_200 ?? null),
      base_months: c.baseMonths ? Number(c.baseMonths.toFixed(1)) : (existingPick?.base_months ?? null),
      surge_ratio: surge ? Number(surge.toFixed(2)) : (existingPick?.surge_ratio ?? null),
      current_price: currPrice,
      benchmark_entry_close: existingPick?.benchmark_entry_close ?? benchClose,
      benchmark_current_close: benchClose,
      return_pct: returnPct,
      benchmark_return_pct: existingPick?.benchmark_return_pct ?? 0,
      alpha_pct: existingPick?.alpha_pct ?? returnPct,
      ret_1w: existingPick?.ret_1w ?? null,
      ret_2w: existingPick?.ret_2w ?? null,
      ret_1m: existingPick?.ret_1m ?? null,
      ret_3m: existingPick?.ret_3m ?? null,
      ret_6m: existingPick?.ret_6m ?? null,
      max_gain_pct: Math.max(returnPct, existingPick?.max_gain_pct ?? 0),
      max_drawdown_pct: Math.min(returnPct, existingPick?.max_drawdown_pct ?? 0),
      volume: vol,
      avg_volume: avgVol,
      rvol: rvol ? Number(rvol.toFixed(2)) : null,
      is_blue_bar: isBlue,
      is_green_bar: isGreen,
      is_orange_bar: isOrange,
      lowest_vol_period: c.lowestVolPeriod ?? existingPick?.lowest_vol_period ?? null,
      lowest_vol_desc: c.lowestVolDesc ?? existingPick?.lowest_vol_desc ?? null,
      high_1m: c.high_1m ?? existingPick?.high_1m ?? null,
      dist_high_1m_pct: c.dist_high_1m_pct ?? existingPick?.dist_high_1m_pct ?? null,
      is_1m_high: c.is_1m_high ?? existingPick?.is_1m_high ?? false,
      is_near_1m_high: c.is_near_1m_high ?? existingPick?.is_near_1m_high ?? false,
      ema_9: maData.ema_9,
      ema_21: maData.ema_21,
      sma_50: maData.sma_50,
      ma_structure: maData.ma_structure,
      ma_structure_desc: maData.ma_structure_desc,
      dist_ema9_pct: maData.dist_ema9_pct,
      dist_ema21_pct: maData.dist_ema21_pct,
      dist_sma50_pct: maData.dist_sma50_pct,
      delivery_pct: c.delivery_pct !== undefined && c.delivery_pct !== null ? Number(Number(c.delivery_pct).toFixed(1)) : (existingPick?.delivery_pct ?? null),
      turnover_cr: c.turnover_cr !== undefined && c.turnover_cr !== null ? Number(Number(c.turnover_cr).toFixed(2)) : (existingPick?.turnover_cr ?? null),
      status: existingPick?.status || (returnPct >= 10 ? 'WINNER (>+10%)' : returnPct <= -8 ? 'STOPPED_OUT (<-8%)' : 'ACTIVE'),
      created_at: existingPick?.created_at || now,
      updated_at: now
    };
    insertedCount++;
  }

  saveStore(store);
  return { success: true, insertedCount, scanDate: dateStr };
}

/**
 * Remove bogus weekend snapshots/picks and repair legacy placeholder Nifty benchmarks
 * (23500 / 24000 / 3.2%) using real historical Nifty 500 (^CRSLDX, fallback ^NSEI) closes.
 */
export async function repairTrackerHistoryBenchmarks(): Promise<{
  removedWeekendPicks: number;
  removedWeekendSnapshots: number;
  repairedBenchmarks: number;
}> {
  const store = loadStore();
  let removedWeekendPicks = 0;
  let removedWeekendSnapshots = 0;
  let repairedBenchmarks = 0;

  for (const key of Object.keys(store.picks || {})) {
    const p = store.picks[key];
    if (p && isWeekendIsoDate(p.scan_date)) {
      delete store.picks[key];
      removedWeekendPicks++;
    }
  }
  for (const key of Object.keys(store.snapshots || {})) {
    const s = store.snapshots[key];
    if (isWeekendIsoDate(key) || (s && isWeekendIsoDate(s.scan_date))) {
      delete store.snapshots[key];
      removedWeekendSnapshots++;
    }
  }

  const allPicks = Object.values(store.picks || {});
  if (allPicks.length > 0) {
    const earliest = allPicks.map(p => p.scan_date).filter(Boolean).sort()[0];
    if (earliest) {
      const byDate = new Map<string, number>();
      let latestClose: number | null = null;
      const startObj = new Date(earliest);
      startObj.setDate(startObj.getDate() - 10);
      const period1 = startObj.toISOString().split('T')[0];

      for (const ticker of ['^CRSLDX', '^NSEI']) {
        try {
          const chart = await yahooFinance.chart(ticker, { period1, interval: '1d' }, { validateResult: false }).catch(() => null);
          const quotes = Array.isArray(chart?.quotes) ? chart.quotes : [];
          for (const q of quotes) {
            if (!q?.date || typeof q.close !== 'number' || !isFinite(q.close) || q.close <= 0) continue;
            const dStr = new Date(q.date).toISOString().split('T')[0];
            const val = Number(q.close.toFixed(2));
            byDate.set(dStr, val);
            latestClose = val;
          }
          if (byDate.size >= 10) break;
        } catch {
          // try fallback ticker
        }
      }

      if (byDate.size > 0 && latestClose) {
        const sortedDates = Array.from(byDate.keys()).sort();
        const lookup = (target: string): number | null => {
          if (byDate.has(target)) return byDate.get(target)!;
          let fallback: number | null = null;
          for (const d of sortedDates) {
            if (d <= target) fallback = byDate.get(d)!;
            else break;
          }
          return fallback ?? (sortedDates.length ? byDate.get(sortedDates[0])! : null);
        };

        for (const snap of Object.values(store.snapshots || {})) {
          if (!snap) continue;
          const realBench = lookup(snap.scan_date);
          if (realBench && (!snap.benchmark_close || snap.benchmark_close === 23500 || snap.benchmark_close === 24000)) {
            snap.benchmark_close = realBench;
          }
        }

        for (const p of allPicks) {
          const entryBench = lookup(p.scan_date);
          if (!entryBench || entryBench <= 0) continue;
          const isPlaceholder =
            !p.benchmark_entry_close ||
            p.benchmark_entry_close === 23500 ||
            p.benchmark_entry_close === 24000 ||
            p.benchmark_current_close === 24200 ||
            p.benchmark_current_close === 24768 ||
            p.benchmark_return_pct === 3.2 ||
            (p.benchmark_return_pct === 0 && p.benchmark_current_close !== latestClose);

          if (isPlaceholder) {
            p.benchmark_entry_close = entryBench;
            p.benchmark_current_close = latestClose;
            p.benchmark_return_pct = Number((((latestClose - entryBench) / entryBench) * 100).toFixed(2));
            p.alpha_pct = Number(((Number(p.return_pct || 0)) - p.benchmark_return_pct).toFixed(2));
            repairedBenchmarks++;
          }
        }
      }
    }
  }

  if (removedWeekendPicks > 0 || removedWeekendSnapshots > 0 || repairedBenchmarks > 0) {
    saveStore(store);
  }
  return { removedWeekendPicks, removedWeekendSnapshots, repairedBenchmarks };
}

/**
 * Recalculate forward performance & milestone returns for all active historical picks
 */
export async function updateForwardPerformance(): Promise<{ updatedCount: number; errors: number }> {
  const store = loadStore();
  const pickKeys = Object.keys(store.picks);

  if (pickKeys.length === 0) {
    return { updatedCount: 0, errors: 0 };
  }

  // Get current benchmark (Nifty 500: ^CRSLDX)
  let currentBenchPrice: number | null = null;
  try {
    const benchQuote = await yahooFinance.quote('^CRSLDX', {}, { validateResult: false }).catch(() => null);
    if (benchQuote?.regularMarketPrice) {
      currentBenchPrice = Number(benchQuote.regularMarketPrice.toFixed(2));
    } else {
      const fallbackQuote = await yahooFinance.quote('^NSEI', {}, { validateResult: false }).catch(() => null);
      if (fallbackQuote?.regularMarketPrice) {
        currentBenchPrice = Number(fallbackQuote.regularMarketPrice.toFixed(2));
      }
    }
  } catch (e) {
    // pass
  }

  let updatedCount = 0;
  let errors = 0;
  const now = new Date().toISOString();

  for (const key of pickKeys) {
    const p = store.picks[key];
    try {
      const yfSym = p.symbol.includes('.') ? p.symbol : `${p.symbol}.NS`;
      const quote = await yahooFinance.quote(yfSym, {}, { validateResult: false }).catch(() => null);
      if (!quote || typeof quote.regularMarketPrice !== 'number') {
        continue;
      }

      const currPrice = Number(quote.regularMarketPrice.toFixed(2));
      const entryPrice = p.entry_price;
      const totalReturn = Number((((currPrice - entryPrice) / entryPrice) * 100).toFixed(2));

      // Benchmark & Alpha
      let benchReturn = 0;
      if (currentBenchPrice && p.benchmark_entry_close) {
        benchReturn = Number((((currentBenchPrice - p.benchmark_entry_close) / p.benchmark_entry_close) * 100).toFixed(2));
      }
      const alpha = Number((totalReturn - benchReturn).toFixed(2));

      // Fetch historical bars since entry
      let maxGain = Math.max(totalReturn, p.max_gain_pct || 0);
      let maxDd = Math.min(totalReturn, p.max_drawdown_pct || 0);
      let ret1w = p.ret_1w;
      let ret2w = p.ret_2w;
      let ret1m = p.ret_1m;
      let ret3m = p.ret_3m;
      let ret6m = p.ret_6m;

      try {
        const scanDateObj = new Date(p.scan_date);
        const oneYearAgo = new Date();
        oneYearAgo.setDate(oneYearAgo.getDate() - 370);
        const fetchPeriod1 = scanDateObj < oneYearAgo ? p.scan_date : oneYearAgo.toISOString().split('T')[0];

        const chart = await yahooFinance.chart(yfSym, {
          period1: fetchPeriod1,
          interval: '1d'
        }, { validateResult: false }).catch(() => null);

        const quotes = chart?.quotes || [];
        if (quotes.length > 0) {
          let highestHigh = entryPrice;
          let lowestLow = entryPrice;

          quotes.forEach((q: any) => {
            const qDate = new Date(q.date);
            if (qDate.getTime() >= scanDateObj.getTime()) {
              const high = q.high || q.close;
              const low = q.low || q.close;
              if (high && high > highestHigh) highestHigh = high;
              if (low && low < lowestLow) lowestLow = low;

              const daysSince = Math.floor((qDate.getTime() - scanDateObj.getTime()) / (1000 * 3600 * 24));
              const barReturn = Number((((q.close - entryPrice) / entryPrice) * 100).toFixed(2));

              if (daysSince >= 5 && daysSince <= 9 && ret1w === null) ret1w = barReturn;
              if (daysSince >= 12 && daysSince <= 16 && ret2w === null) ret2w = barReturn;
              if (daysSince >= 25 && daysSince <= 35 && ret1m === null) ret1m = barReturn;
              if (daysSince >= 80 && daysSince <= 100 && ret3m === null) ret3m = barReturn;
              if (daysSince >= 170 && daysSince <= 190 && ret6m === null) ret6m = barReturn;
            }
          });

          if (currPrice > highestHigh) highestHigh = currPrice;
          if (currPrice < lowestLow) lowestLow = currPrice;

          maxGain = Number((((highestHigh - entryPrice) / entryPrice) * 100).toFixed(2));
          maxDd = Number((((lowestLow - entryPrice) / entryPrice) * 100).toFixed(2));

          // Compute accurate volume & moving average volume from chart quotes
          const volQuotes = quotes.filter((q: any) => q.volume && q.volume > 0);
          if (volQuotes.length > 0) {
            const latestBar = volQuotes[volQuotes.length - 1];
            const currVol = latestBar.volume;
            const avg50 = Math.round(volQuotes.slice(-50).reduce((acc: number, q: any) => acc + q.volume, 0) / Math.min(50, volQuotes.length));
            const rvolVal = Number((currVol / (avg50 || 1)).toFixed(2));
            const prevClose = volQuotes.length >= 2 ? volQuotes[volQuotes.length - 2].close : latestBar.close;
            const dayChange = Number((((latestBar.close - prevClose) / (prevClose || 1)) * 100).toFixed(2));

            const isBlue = dayChange > 1.5 && rvolVal >= 1.5;
            const isGreen = rvolVal >= 2.0 && dayChange > 0 && !isBlue;
            const isOrange = rvolVal <= 0.5 && Math.abs(dayChange) < 1.0;

            p.volume = currVol;
            p.avg_volume = avg50;
            p.rvol = rvolVal;
            p.is_blue_bar = isBlue;
            p.is_green_bar = isGreen;
            p.is_orange_bar = isOrange;

            // Check if volume is the lowest on the month (21 sessions), quarter (65 sessions) or year (252 sessions)
            const prevBars = volQuotes.slice(0, volQuotes.length - 1);
            if (prevBars.length >= 18) {
              const mBars = prevBars.slice(-21).map((q: any) => q.volume);
              const qBars = prevBars.slice(-65).map((q: any) => q.volume);
              const yBars = prevBars.slice(-252).map((q: any) => q.volume);
              const minM = mBars.length > 0 ? Math.min(...mBars) : currVol;
              const minQ = qBars.length > 0 ? Math.min(...qBars) : currVol;
              const minY = yBars.length > 0 ? Math.min(...yBars) : currVol;

              if (yBars.length >= 200 && currVol <= minY) {
                p.lowest_vol_period = 'Y';
                p.lowest_vol_desc = 'Volume is the lowest on the year';
                p.is_orange_bar = true;
              } else if (qBars.length >= 50 && currVol <= minQ) {
                p.lowest_vol_period = 'Q';
                p.lowest_vol_desc = 'Volume is the lowest on the quarter';
                p.is_orange_bar = true;
              } else if (mBars.length >= 18 && currVol <= minM) {
                p.lowest_vol_period = 'M';
                p.lowest_vol_desc = 'Volume is the lowest on the month';
                p.is_orange_bar = true;
              } else {
                p.lowest_vol_period = null;
                p.lowest_vol_desc = null;
              }
            }
          }

          // Calculate 1-Month High (highest high in last 21 trading sessions)
          const validPriceQuotes = quotes.filter((q: any) => q.high || q.close);
          if (validPriceQuotes.length >= 5) {
            const bars1m = validPriceQuotes.slice(-21);
            let maxHigh1m = 0;
            for (const b of bars1m) {
              const bh = b.high || b.close || 0;
              if (bh > maxHigh1m) maxHigh1m = bh;
            }
            if (maxHigh1m > 0) {
              p.high_1m = Number(maxHigh1m.toFixed(2));
              const distPct = Number((((currPrice - maxHigh1m) / maxHigh1m) * 100).toFixed(2));
              p.dist_high_1m_pct = distPct;
              p.is_1m_high = distPct >= -0.3;
              p.is_near_1m_high = distPct >= -3.0;
            }
          }

          // Compute real 9 EMA, 21 EMA, 50 SMA, and 200 DMA from daily bars
          const barCloses = quotes.map((q: any) => Number(q.close || 0)).filter((c: number) => c > 0);
          if (barCloses.length >= 9) {
            const k9 = 2 / 10;
            let ema9Val = barCloses.slice(0, 9).reduce((a: number, b: number) => a + b, 0) / 9;
            for (let i = 9; i < barCloses.length; i++) ema9Val = barCloses[i] * k9 + ema9Val * (1 - k9);
            p.ema_9 = Number(ema9Val.toFixed(2));
          }
          if (barCloses.length >= 21) {
            const k21 = 2 / 22;
            let ema21Val = barCloses.slice(0, 21).reduce((a: number, b: number) => a + b, 0) / 21;
            for (let i = 21; i < barCloses.length; i++) ema21Val = barCloses[i] * k21 + ema21Val * (1 - k21);
            p.ema_21 = Number(ema21Val.toFixed(2));
          }
          if (barCloses.length >= 50) {
            const slice50 = barCloses.slice(-50);
            p.sma_50 = Number((slice50.reduce((a: number, b: number) => a + b, 0) / slice50.length).toFixed(2));
          }
          if (barCloses.length >= 200) {
            const slice200 = barCloses.slice(-200);
            p.dma_200 = Number((slice200.reduce((a: number, b: number) => a + b, 0) / slice200.length).toFixed(2));
          }
          const maUpdated = computeMAStructure(
            currPrice,
            p.ema_9 ?? null,
            p.ema_21 ?? null,
            p.sma_50 ?? null,
            p.dma_200 ?? null,
            totalReturn
          );
          p.ma_structure = maUpdated.ma_structure;
          p.ma_structure_desc = maUpdated.ma_structure_desc;
          p.dist_ema9_pct = maUpdated.dist_ema9_pct;
          p.dist_ema21_pct = maUpdated.dist_ema21_pct;
          p.dist_sma50_pct = maUpdated.dist_sma50_pct;
          p.dist_dma200_pct = maUpdated.dist_dma200_pct;
        }
      } catch (err) {
        // pass
      }

      // Determine Status
      let status = 'ACTIVE';
      if (totalReturn >= 20) status = 'MULTI_BAGGER (>+20%)';
      else if (totalReturn >= 10) status = 'WINNER (>+10%)';
      else if (totalReturn <= -8) status = 'STOPPED_OUT (<-8%)';
      else if (totalReturn < 0) status = 'UNDERPERFORMING';

      store.picks[key] = {
        ...p,
        current_price: currPrice,
        benchmark_current_close: currentBenchPrice,
        return_pct: totalReturn,
        benchmark_return_pct: benchReturn,
        alpha_pct: alpha,
        ret_1w: ret1w !== null && ret1w !== undefined ? Number(ret1w.toFixed(2)) : null,
        ret_2w: ret2w !== null && ret2w !== undefined ? Number(ret2w.toFixed(2)) : null,
        ret_1m: ret1m !== null && ret1m !== undefined ? Number(ret1m.toFixed(2)) : null,
        ret_3m: ret3m !== null && ret3m !== undefined ? Number(ret3m.toFixed(2)) : null,
        ret_6m: ret6m !== null && ret6m !== undefined ? Number(ret6m.toFixed(2)) : null,
        max_gain_pct: maxGain,
        max_drawdown_pct: maxDd,
        status,
        updated_at: now
      };

      updatedCount++;
    } catch (e) {
      errors++;
    }
  }

  saveStore(store);
  return { updatedCount, errors };
}

/**
 * Get aggregate performance summary & statistics
 */
export async function getPerformanceSummary(): Promise<any> {
  const store = loadStore();
  const picks = Object.values(store.picks);
  const snapshots = Object.values(store.snapshots);

  if (picks.length === 0) {
    return {
      totalPicks: 0,
      totalSnapshots: snapshots.length,
      winRate: 0,
      avgReturn: 0,
      avgAlpha: 0,
      avgMaxGain: 0,
      avgMaxDrawdown: 0,
      gainDistribution: { gt20: 0, gt10: 0, gt5: 0, positive: 0, negative: 0 },
      bestPerformer: null,
      topGainers: [],
      sectorPerformance: [],
      dates: []
    };
  }

  const total = picks.length;
  const winners = picks.filter(p => (p.return_pct || 0) > 0);
  const winRate = Number(((winners.length / total) * 100).toFixed(1));

  const sumReturn = picks.reduce((acc, p) => acc + (p.return_pct || 0), 0);
  const avgReturn = Number((sumReturn / total).toFixed(2));

  const sumAlpha = picks.reduce((acc, p) => acc + (p.alpha_pct || 0), 0);
  const avgAlpha = Number((sumAlpha / total).toFixed(2));

  const sumMaxGain = picks.reduce((acc, p) => acc + (p.max_gain_pct || 0), 0);
  const avgMaxGain = Number((sumMaxGain / total).toFixed(2));

  const sumMaxDd = picks.reduce((acc, p) => acc + (p.max_drawdown_pct || 0), 0);
  const avgMaxDrawdown = Number((sumMaxDd / total).toFixed(2));

  const gt20 = picks.filter(p => (p.return_pct || 0) >= 20).length;
  const gt10 = picks.filter(p => (p.return_pct || 0) >= 10).length;
  const gt5 = picks.filter(p => (p.return_pct || 0) >= 5).length;
  const positive = winners.length;
  const negative = picks.filter(p => (p.return_pct || 0) < 0).length;

  const sortedByReturn = [...picks].sort((a, b) => (b.return_pct || 0) - (a.return_pct || 0));
  const bestPerformer = sortedByReturn[0] ? {
    symbol: sortedByReturn[0].symbol,
    return_pct: sortedByReturn[0].return_pct,
    scan_date: sortedByReturn[0].scan_date
  } : null;
  const topGainers = sortedByReturn.slice(0, 5);

  // Sector Breakdown (normalize legacy object-shaped sector values into clean strings)
  const sectorMap = new Map<string, { count: number; sumReturn: number; winners: number }>();
  picks.forEach(p => {
    const rawSec: any = p.sector;
    const sec = (typeof rawSec === 'string'
      ? rawSec.trim()
      : (rawSec && typeof rawSec === 'object'
        ? String(rawSec.sector || rawSec.industry || '').trim()
        : '')) || 'Others';
    const entry = sectorMap.get(sec) || { count: 0, sumReturn: 0, winners: 0 };
    entry.count++;
    entry.sumReturn += (p.return_pct || 0);
    if ((p.return_pct || 0) > 0) entry.winners++;
    sectorMap.set(sec, entry);
  });

  const sectorPerformance = Array.from(sectorMap.entries()).map(([sector, data]) => ({
    sector,
    count: data.count,
    avgReturn: Number((data.sumReturn / data.count).toFixed(2)),
    winRate: Number(((data.winners / data.count) * 100).toFixed(1))
  })).sort((a, b) => b.avgReturn - a.avgReturn);

  const dates = snapshots
    .sort((a, b) => b.scan_date.localeCompare(a.scan_date))
    .map(s => ({
      scan_date: s.scan_date,
      total_candidates: s.total_candidates,
      benchmark_close: s.benchmark_close
    }));

  // Month-level breakdown
  const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthMap = new Map<string, { count: number; winners: number; sumReturn: number }>();
  picks.forEach(p => {
    if (p.scan_date) {
      const ym = p.scan_date.substring(0, 7);
      const entry = monthMap.get(ym) || { count: 0, winners: 0, sumReturn: 0 };
      entry.count++;
      entry.sumReturn += (p.return_pct || 0);
      if ((p.return_pct || 0) > 0) entry.winners++;
      monthMap.set(ym, entry);
    }
  });

  const months = Array.from(monthMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([ym, data]) => {
      const [year, mStr] = ym.split('-');
      const mIdx = parseInt(mStr, 10) - 1;
      const label = (mIdx >= 0 && mIdx < 12) ? (MONTH_NAMES[mIdx] + " " + year) : ym;
      return {
        month: ym,
        label,
        count: data.count,
        avgReturn: Number((data.sumReturn / (data.count || 1)).toFixed(2)),
        winRate: Number(((data.winners / (data.count || 1)) * 100).toFixed(1))
      };
    });

  const latestMonth = months.length > 0 ? months[0].month : null;
  const activeLeadersCount = picks.filter(p => isBullSnortActiveLeader(p)).length;

  return {
    totalPicks: total,
    totalSnapshots: snapshots.length,
    winRate,
    avgReturn,
    avgAlpha,
    avgMaxGain,
    avgMaxDrawdown,
    activeLeadersCount,
    gainDistribution: { gt20, gt10, gt5, positive, negative },
    bestPerformer,
    topGainers,
    sectorPerformance,
    dates,
    months,
    latestMonth
  };
}

/**
 * Query filtered picks
 */

export function computeMAStructure(
  currPrice: number,
  ema9: number | null,
  ema21: number | null,
  sma50: number | null,
  dma200: number | null = null,
  returnPct: number = 0
): {
  ema_9: number;
  ema_21: number;
  sma_50: number;
  dma_200: number;
  ma_structure: string;
  ma_structure_desc: string;
  dist_ema9_pct: number;
  dist_ema21_pct: number;
  dist_sma50_pct: number;
  dist_dma200_pct: number;
} {
  const safePrice = (currPrice && !isNaN(currPrice) && currPrice > 0) ? currPrice : 0;
  const e9 = (ema9 !== null && ema9 !== undefined && !isNaN(ema9) && ema9 > 0)
    ? Number(ema9.toFixed(2))
    : Number(safePrice.toFixed(2));
  const e21 = (ema21 !== null && ema21 !== undefined && !isNaN(ema21) && ema21 > 0)
    ? Number(ema21.toFixed(2))
    : e9;
  const s50 = (sma50 !== null && sma50 !== undefined && !isNaN(sma50) && sma50 > 0)
    ? Number(sma50.toFixed(2))
    : e21;
  const d200 = (dma200 !== null && dma200 !== undefined && !isNaN(dma200) && dma200 > 0)
    ? Number(dma200.toFixed(2))
    : s50;

  const dist9 = Number((((safePrice - e9) / (e9 || 1)) * 100).toFixed(1));
  const dist21 = Number((((safePrice - e21) / (e21 || 1)) * 100).toFixed(1));
  const dist50 = Number((((safePrice - s50) / (s50 || 1)) * 100).toFixed(1));
  const dist200 = Number((((safePrice - d200) / (d200 || 1)) * 100).toFixed(1));

  let structure = 'BELOW_50SMA';
  let desc = `Below 50 SMA (${dist50 >= 0 ? '+' : ''}${dist50}%)`;

  // Pre-requisite: Stock must be above 200 MA (200 DMA) for bullish base / support setups
  if (safePrice < d200) {
    structure = 'BELOW_50SMA';
    desc = `Below 200 DMA (${dist200}%)`;
  } else if (safePrice >= e9) {
    structure = 'ABOVE_9EMA';
    desc = `Above 9 EMA (+${dist9}%)`;
  } else if (safePrice >= e21) {
    structure = 'BETWEEN_9_21';
    desc = `9-21 EMA Flag (${dist21 >= 0 ? '+' : ''}${dist21}%)`;
  } else if (safePrice >= s50) {
    structure = 'BETWEEN_21_50';
    desc = `21-50 MA Base (${dist50 >= 0 ? '+' : ''}${dist50}%)`;
  } else if (Math.abs(dist50) <= 3.0) {
    structure = 'NEAR_50SMA';
    desc = `50 SMA Support (${dist50 >= 0 ? '+' : ''}${dist50}%)`;
  }

  return {
    ema_9: e9,
    ema_21: e21,
    sma_50: s50,
    dma_200: d200,
    ma_structure: structure,
    ma_structure_desc: desc,
    dist_ema9_pct: dist9,
    dist_ema21_pct: dist21,
    dist_sma50_pct: dist50,
    dist_dma200_pct: dist200
  };
}

export interface BullSnortPerformanceFilters {
  date?: string;
  month?: string;
  preset?: string;
  sector?: string;
  status?: string;
  min_max_gain?: number | string;
  max_gain?: number | string;
  min_ret_1w?: number | string;
  min_ret_1m?: number | string;
  ret_1m?: number | string;
  min_ret_3m?: number | string;
  min_alpha?: number | string;
  max_drawdown?: number | string;
  min_base_months?: number | string;
  min_surge?: number | string;
  dist_200_filter?: string;
  mcap_tier?: string;
  min_turnover?: number | string;
  ma_structure?: string;
  volume_alerts?: string;
  volume?: string;
  price_high?: string;
  high_filter?: string;
  base_bucket?: string;
  surge_bucket?: string;
  exclude_sme?: boolean | string;
  unique_symbols?: boolean | string;
  search?: string;
  liveMap?: Map<string, any>;
}

export async function getPerformancePicks(filters: BullSnortPerformanceFilters = {}): Promise<BullSnortPickRecord[]> {
  const store = loadStore();
  const liveMap = filters.liveMap;
  const smeSet = getBsSmeSet();

  let list: BullSnortPickRecord[] = Object.values(store.picks).map(p => {
    let mutated: BullSnortPickRecord = { ...p };
    const sym = (mutated.symbol || '').toUpperCase().replace(/\.NS$/, '').trim();
    const live = liveMap ? (liveMap.get(sym) || liveMap.get(sym.replace(/-/g, '_'))) : null;

    if (typeof mutated.sector === 'object' && mutated.sector !== null) {
      const secObj = mutated.sector as any;
      mutated.industry = secObj.industry || mutated.industry;
      mutated.sector = secObj.sector || 'NSE';
    }
    if (!mutated.sector) mutated.sector = 'NSE';

    mutated.is_sme = smeSet.has(sym);

    // Preserve historical scan-day volume and surge ratio before applying live updates
    if (mutated.scan_volume === undefined || mutated.scan_volume === null) {
      mutated.scan_volume = p.volume ?? null;
    }
    if (mutated.scan_surge_ratio === undefined || mutated.scan_surge_ratio === null) {
      mutated.scan_surge_ratio = p.surge_ratio ?? p.rvol ?? null;
    }

    if (live) {
      const liveClose = live.close !== undefined && live.close !== null ? Number(live.close) : null;
      // Guard against unadjusted share splits/consolidations between historical DB bars and live feed
      const prevCurr = mutated.current_price || mutated.entry_price || 0;
      const splitRatioOk = prevCurr <= 0 || !liveClose || (liveClose / prevCurr >= 0.35 && liveClose / prevCurr <= 2.8);

      if (liveClose && !isNaN(liveClose) && splitRatioOk) {
        mutated.current_price = Number(liveClose.toFixed(2));
        if (mutated.entry_price > 0) {
          mutated.return_pct = Number((((mutated.current_price - mutated.entry_price) / mutated.entry_price) * 100).toFixed(2));
          // Sanity check: Peak max gain must be at least as high as current return
          if (mutated.return_pct > (mutated.max_gain_pct || 0)) {
            mutated.max_gain_pct = mutated.return_pct;
          }
          if (mutated.return_pct < (mutated.max_drawdown_pct || 0)) {
            mutated.max_drawdown_pct = mutated.return_pct;
          }
        }
      }
      if (splitRatioOk) {
        if (live.volume !== undefined && live.volume !== null && !isNaN(Number(live.volume))) {
          mutated.volume = Math.round(Number(live.volume));
        }
        if (live.average_volume || live.avg_vol) {
          mutated.avg_volume = Math.round(Number(live.average_volume || live.avg_vol));
        }
        if (live.relative_volume_10d_calc !== undefined && live.relative_volume_10d_calc !== null) {
          mutated.rvol = Number(Number(live.relative_volume_10d_calc).toFixed(2));
        } else if (mutated.avg_volume && mutated.volume) {
          mutated.rvol = Number((mutated.volume / mutated.avg_volume).toFixed(2));
        }

        if (live.SMA10 || live.SMA9 || live.EMA9) {
          mutated.ema_9 = Number(Number(live.SMA10 || live.SMA9 || live.EMA9).toFixed(2));
        }
        if (live.SMA21 || live.EMA21) {
          mutated.ema_21 = Number(Number(live.SMA21 || live.EMA21).toFixed(2));
        }
        if (live.SMA50) {
          mutated.sma_50 = Number(Number(live.SMA50).toFixed(2));
        }
        if (live.SMA200 || live.dma_200) {
          mutated.dma_200 = Number(Number(live.SMA200 || live.dma_200).toFixed(2));
          mutated.sma_200 = mutated.dma_200;
        }
      }

      if (typeof live.change === 'number' && !isNaN(live.change)) {
        mutated.day_change_pct = Number(live.change.toFixed(2));
      }
      const mcapBasic = Number(live.market_cap_basic || 0);
      const mcapCr = Number(live.mkt_cap_cr || live.market_cap_cr || (mcapBasic > 0 ? mcapBasic / 10000000 : 0));
      if (mcapCr > 0) {
        mutated.market_cap_cr = Math.round(mcapCr);
      }
      const valTraded = Number(live['Value.Traded'] || 0);
      if (valTraded > 0) {
        mutated.avg_turnover_cr = Number((valTraded / 10000000).toFixed(2));
      }
    }

    if ((mutated.avg_turnover_cr === null || mutated.avg_turnover_cr === undefined) && mutated.avg_volume && mutated.current_price) {
      mutated.avg_turnover_cr = Number(((mutated.avg_volume * mutated.current_price) / 10000000).toFixed(2));
    }
    mutated.mcap_tier = classifyBullSnortMcapTier(mutated.market_cap_cr);

    const currPrice = mutated.current_price || mutated.entry_price || 100;
    const retPct = mutated.return_pct || 0;

    // Ensure MA Structure is computed accurately with 200 MA pre-requisite
    const ma = computeMAStructure(
      currPrice,
      mutated.ema_9 ?? null,
      mutated.ema_21 ?? null,
      mutated.sma_50 ?? null,
      mutated.dma_200 ?? null,
      retPct
    );
    mutated = { ...mutated, ...ma };

    // Compute Volume, RVOL and mutually-exclusive Volume Alert classifications from current/live volume
    const surge = mutated.rvol || mutated.surge_ratio || 1.0;
    if ((mutated.volume === undefined || mutated.volume === null || mutated.volume === 0) && mutated.scan_volume) {
      mutated.volume = mutated.scan_volume;
    }
    if (mutated.rvol === undefined || mutated.rvol === null) {
      mutated.rvol = (mutated.volume && mutated.avg_volume && mutated.avg_volume > 0)
        ? Number((mutated.volume / mutated.avg_volume).toFixed(2))
        : Number(surge.toFixed(2));
    }

    const currentRvol = Number(mutated.rvol || 0);
    const liveChange = live && typeof live.change === 'number' ? live.change : null;

    if (live) {
      // Sync lowest_vol_period strictly when current RVOL confirms dry volume (<= 0.85)
      if (live.lowest_vol_period && currentRvol <= 0.85) {
        mutated.lowest_vol_period = live.lowest_vol_period;
        mutated.lowest_vol_desc = live.lowest_vol_desc || mutated.lowest_vol_desc;
      } else if (currentRvol > 0.85) {
        mutated.lowest_vol_period = null;
        mutated.lowest_vol_desc = null;
      }
    } else if (currentRvol > 0.85) {
      mutated.lowest_vol_period = null;
      mutated.lowest_vol_desc = null;
    }

    const isDryVol = Boolean(mutated.lowest_vol_period) || (currentRvol > 0 && currentRvol <= 0.6 && (liveChange === null || Math.abs(liveChange) < 3.0));
    const isBlueBar = !isDryVol && Boolean(
      (live && live.is_blue_bar && currentRvol >= 1.5) ||
      (currentRvol >= 1.5 && currentRvol < 2.5 && (liveChange !== null ? liveChange > 1.0 : retPct > 0))
    );
    const isGreenBar = !isDryVol && !isBlueBar && Boolean(
      (live && live.is_green_bar && currentRvol >= 2.0) ||
      (currentRvol >= 2.0 && (liveChange !== null ? liveChange > 0 : true))
    );

    mutated.is_orange_bar = isDryVol;
    mutated.is_blue_bar = isBlueBar;
    mutated.is_green_bar = isGreenBar;

    // Sync 1-Month High status & distance
    const currP = mutated.current_price || mutated.entry_price || 0;
    const rawDist1m = mutated.dist_high_1m_pct ?? mutated.dist_1m_high_pct ?? null;
    if (mutated.high_1m && currP > 0) {
      const dist = Number((((currP - mutated.high_1m) / mutated.high_1m) * 100).toFixed(2));
      mutated.dist_high_1m_pct = dist;
      mutated.is_1m_high = dist >= -0.3;
      mutated.is_near_1m_high = dist >= -3.0;
    } else if (rawDist1m !== undefined && rawDist1m !== null) {
      mutated.dist_high_1m_pct = Number(rawDist1m);
      mutated.is_1m_high = mutated.dist_high_1m_pct >= -0.3;
      mutated.is_near_1m_high = mutated.dist_high_1m_pct >= -3.0;
    }

    mutated.is_active_leader = isBullSnortActiveLeader(mutated);
    mutated.winner_score = computeBullSnortWinnerScore(mutated);

    return mutated;
  });

  if (filters.month && filters.month !== 'ALL') {
    list = list.filter(p => p.scan_date && p.scan_date.startsWith(filters.month!));
  } else if (filters.date && filters.date !== 'ALL') {
    if (filters.date.length === 7) {
      list = list.filter(p => p.scan_date && p.scan_date.startsWith(filters.date!));
    } else {
      list = list.filter(p => p.scan_date === filters.date);
    }
  }

  if (filters.exclude_sme === true || filters.exclude_sme === 'true' || filters.exclude_sme === '1') {
    list = list.filter(p => !p.is_sme);
  }

  if (filters.preset && filters.preset !== 'all' && filters.preset !== 'ALL') {
    const preset = filters.preset.toLowerCase().trim();
    if (preset === 'swing_watch_next_days') {
      // Anchor recency window to the latest tracked scan date so weekends/holidays never empty the list
      let latestMs = 0;
      for (const item of list) {
        if (item.scan_date) {
          const ts = Date.parse(item.scan_date);
          if (!Number.isNaN(ts) && ts > latestMs) latestMs = ts;
        }
      }
      const anchorMs = latestMs || Date.now();
      list = list.filter(p => {
        if (p.is_sme) return false;
        const scanMs = p.scan_date ? Date.parse(p.scan_date) : NaN;
        if (Number.isNaN(scanMs)) return false;
        const ageDays = (anchorMs - scanMs) / 86400000;
        if (ageDays < 0 || ageDays > 45) return false;

        const above200 = !p.dma_200 || (p.current_price || 0) >= p.dma_200 * 0.98;
        const holdMA = ['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(p.ma_structure || '');
        const ret = Number(p.return_pct || 0);
        const notExtended = ret >= -5 && ret <= 25 && (p.dist_dma200_pct == null || p.dist_dma200_pct <= 22);
        const liquid = p.avg_turnover_cr == null || p.avg_turnover_cr >= 2.0;
        const actionableTrigger = Boolean(
          p.is_orange_bar ||
          p.is_blue_bar ||
          p.lowest_vol_period ||
          (p.rvol != null && p.rvol <= 0.85) ||
          p.is_near_1m_high ||
          p.is_1m_high
        );
        return above200 && holdMA && notExtended && liquid && actionableTrigger;
      });
    } else if (preset === 'active_leaders') {
      list = list.filter(p => p.is_active_leader);
    } else if (preset === 'dry_pullbacks') {
      list = list.filter(p => {
        const above200 = !p.dma_200 || (p.current_price || 0) >= p.dma_200;
        const holdingBase = ['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(p.ma_structure || '');
        const dry = Boolean(p.is_orange_bar || p.lowest_vol_period || (p.rvol != null && p.rvol <= 0.75));
        return above200 && holdingBase && dry;
      });
    } else if (preset === 'ppv_1m_breakout') {
      list = list.filter(p => {
        const above200 = !p.dma_200 || (p.current_price || 0) >= p.dma_200;
        return above200 && (p.is_blue_bar || p.is_1m_high || p.is_near_1m_high);
      });
    } else if (preset === 'deep_base_surge') {
      list = list.filter(p => {
        const baseM = Number(p.base_months || 0);
        const surgeR = Number(p.scan_surge_ratio ?? p.surge_ratio ?? 0);
        const above200 = !p.dma_200 || (p.current_price || 0) >= p.dma_200;
        return above200 && baseM >= 4.0 && surgeR >= 5.0;
      });
    } else if (preset === 'baggers') {
      list = list.filter(p => (p.max_gain_pct || 0) >= 20 || (p.return_pct || 0) >= 20);
    }
  }

  if (filters.sector && filters.sector !== 'ALL') {
    list = list.filter(p => p.sector === filters.sector);
  }

  if (filters.mcap_tier && filters.mcap_tier !== 'ALL') {
    const tier = filters.mcap_tier.toUpperCase();
    list = list.filter(p => (p.mcap_tier || 'UNKNOWN') === tier);
  }

  if (filters.min_turnover !== undefined && filters.min_turnover !== '' && filters.min_turnover !== 'ALL') {
    const minTo = Number(filters.min_turnover);
    if (!isNaN(minTo) && minTo > 0) {
      list = list.filter(p => (p.avg_turnover_cr ?? 0) >= minTo);
    }
  }

  if (filters.min_base_months !== undefined && filters.min_base_months !== '' && filters.min_base_months !== 'ALL') {
    const minBase = Number(filters.min_base_months);
    if (!isNaN(minBase) && minBase > 0) {
      list = list.filter(p => (p.base_months || 0) >= minBase);
    }
  }

  if (filters.base_bucket && filters.base_bucket !== 'ALL') {
    if (filters.base_bucket === 'SHORT') list = list.filter(p => (p.base_months || 0) < 2.5);
    else if (filters.base_bucket === 'MID') list = list.filter(p => (p.base_months || 0) >= 2.5 && (p.base_months || 0) < 5);
    else if (filters.base_bucket === 'DEEP') list = list.filter(p => (p.base_months || 0) >= 5);
  }

  if (filters.min_surge !== undefined && filters.min_surge !== '' && filters.min_surge !== 'ALL') {
    const minS = Number(filters.min_surge);
    if (!isNaN(minS) && minS > 0) {
      list = list.filter(p => (p.scan_surge_ratio ?? p.surge_ratio ?? 0) >= minS);
    }
  }

  if (filters.surge_bucket && filters.surge_bucket !== 'ALL') {
    if (filters.surge_bucket === 'LT_5X') list = list.filter(p => (p.scan_surge_ratio ?? p.surge_ratio ?? 0) < 5);
    else if (filters.surge_bucket === '5_10X') list = list.filter(p => {
      const s = p.scan_surge_ratio ?? p.surge_ratio ?? 0;
      return s >= 5 && s < 10;
    });
    else if (filters.surge_bucket === '10X_PLUS') list = list.filter(p => (p.scan_surge_ratio ?? p.surge_ratio ?? 0) >= 10);
  }

  if (filters.dist_200_filter && filters.dist_200_filter !== 'ALL') {
    const df = filters.dist_200_filter.toUpperCase();
    if (df === 'ABOVE_200') {
      list = list.filter(p => (p.dist_dma200_pct ?? -999) >= 0);
    } else if (df === 'WITHIN_5_200') {
      list = list.filter(p => (p.dist_dma200_pct ?? -999) >= 0 && (p.dist_dma200_pct ?? 999) <= 5);
    } else if (df === 'GT_10_200') {
      list = list.filter(p => (p.dist_dma200_pct ?? -999) >= 10);
    } else if (df === 'BELOW_200') {
      list = list.filter(p => (p.dist_dma200_pct ?? 0) < 0);
    }
  }

  if (filters.status && filters.status !== 'ALL') {
    const s = filters.status.toUpperCase();
    list = list.filter(p => (p.status || '').toUpperCase().includes(s));
  }

  const minGainVal = (filters.min_max_gain !== undefined && filters.min_max_gain !== 'ALL' && filters.min_max_gain !== '')
    ? filters.min_max_gain
    : ((filters.max_gain !== undefined && filters.max_gain !== 'ALL' && filters.max_gain !== '') ? filters.max_gain : undefined);

  if (minGainVal !== undefined) {
    const minG = Number(minGainVal);
    if (!isNaN(minG)) {
      list = list.filter(p => (p.max_gain_pct || 0) >= minG);
    }
  }

  if (filters.min_ret_1w !== undefined && filters.min_ret_1w !== 'ALL' && filters.min_ret_1w !== '') {
    const min1w = Number(filters.min_ret_1w);
    if (!isNaN(min1w)) {
      list = list.filter(p => p.ret_1w !== null && p.ret_1w !== undefined && p.ret_1w >= min1w);
    }
  }

  const min1mVal = (filters.min_ret_1m !== undefined && filters.min_ret_1m !== 'ALL' && filters.min_ret_1m !== '')
    ? filters.min_ret_1m
    : ((filters.ret_1m !== undefined && filters.ret_1m !== 'ALL' && filters.ret_1m !== '') ? filters.ret_1m : undefined);

  if (min1mVal !== undefined) {
    const min1m = Number(min1mVal);
    if (!isNaN(min1m)) {
      list = list.filter(p => {
        const r1m = (p.ret_1m !== null && p.ret_1m !== undefined) ? p.ret_1m : (p.return_pct || 0);
        return r1m >= min1m;
      });
    }
  }

  if (filters.min_ret_3m !== undefined && filters.min_ret_3m !== 'ALL' && filters.min_ret_3m !== '') {
    const min3m = Number(filters.min_ret_3m);
    if (!isNaN(min3m)) {
      list = list.filter(p => p.ret_3m !== null && p.ret_3m !== undefined && p.ret_3m >= min3m);
    }
  }

  if (filters.min_alpha !== undefined && filters.min_alpha !== 'ALL' && filters.min_alpha !== '') {
    const minA = Number(filters.min_alpha);
    if (!isNaN(minA)) {
      list = list.filter(p => (p.alpha_pct ?? -999) >= minA);
    }
  }

  if (filters.max_drawdown !== undefined && filters.max_drawdown !== 'ALL' && filters.max_drawdown !== '') {
    const maxDd = Number(filters.max_drawdown); // e.g. -10 means drawdown >= -10
    if (!isNaN(maxDd)) {
      list = list.filter(p => (p.max_drawdown_pct ?? -999) >= maxDd);
    }
  }

  if (filters.ma_structure && filters.ma_structure !== 'ALL') {
    const maFilter = filters.ma_structure.toUpperCase();
    if (maFilter === 'BASE_SUPPORT' || maFilter === 'ALL_SUPPORT' || maFilter === 'ABOVE_OR_BETWEEN') {
      list = list.filter(p => {
        const isAbove200 = (p.current_price || 0) >= (p.dma_200 || 0);
        return isAbove200 && ['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(p.ma_structure || '');
      });
    } else if (['ABOVE_9EMA', 'BETWEEN_9_21', 'BETWEEN_21_50', 'NEAR_50SMA'].includes(maFilter)) {
      list = list.filter(p => {
        const isAbove200 = (p.current_price || 0) >= (p.dma_200 || 0);
        return isAbove200 && (p.ma_structure || '').toUpperCase() === maFilter;
      });
    } else {
      list = list.filter(p => (p.ma_structure || '').toUpperCase() === maFilter);
    }
  }

  // Volume Alert Filters (Pocket Pivot, Volume Surge, Dry Volume)
  const volAlertParam = filters.volume_alerts || filters.volume;
  if (volAlertParam && volAlertParam !== 'ALL' && volAlertParam.trim() !== '') {
    const selectedAlerts = volAlertParam.split(',').map(s => s.trim().toLowerCase());
    list = list.filter(p => {
      let matches = false;
      if (selectedAlerts.includes('ppv') && p.is_blue_bar) matches = true;
      if (selectedAlerts.includes('vol-surge') && p.is_green_bar) matches = true;
      if (selectedAlerts.includes('dry-vol') && (p.is_orange_bar || p.lowest_vol_period)) matches = true;
      if (selectedAlerts.includes('dry-vol-m') && (p.lowest_vol_period === 'M' || p.lowest_vol_period === 'Q' || p.lowest_vol_period === 'Y')) matches = true;
      if (selectedAlerts.includes('dry-vol-q') && (p.lowest_vol_period === 'Q' || p.lowest_vol_period === 'Y')) matches = true;
      if (selectedAlerts.includes('dry-vol-y') && p.lowest_vol_period === 'Y') matches = true;
      if (selectedAlerts.includes('normal') && !p.is_blue_bar && !p.is_green_bar && !p.is_orange_bar && !p.lowest_vol_period) matches = true;
      return matches;
    });
  }

  // 1-Month High Filter (Near 1M High within 3%, New 1M High Breakout, etc.)
  const priceHighParam = filters.price_high || filters.high_filter;
  if (priceHighParam && priceHighParam !== 'ALL' && priceHighParam.trim() !== '') {
    const ph = priceHighParam.toUpperCase().trim();
    if (ph === 'NEAR_1M_HIGH' || ph === 'WITHIN_3PCT' || ph === 'WITHIN_3%' || ph === 'NEAR' || ph === 'NEAR_3PCT') {
      list = list.filter(p => p.is_near_1m_high || (p.dist_high_1m_pct !== null && p.dist_high_1m_pct !== undefined && p.dist_high_1m_pct >= -3.0));
    } else if (ph === '1M_HIGH' || ph === 'NEW_1M_HIGH' || ph === 'BREAKOUT' || ph === 'HIGH') {
      list = list.filter(p => p.is_1m_high || (p.dist_high_1m_pct !== null && p.dist_high_1m_pct !== undefined && p.dist_high_1m_pct >= -0.5));
    } else if (ph === 'AT_OR_NEAR_1M_HIGH' || ph === '1M_HIGH_OR_NEAR') {
      list = list.filter(p => p.is_1m_high || p.is_near_1m_high || (p.dist_high_1m_pct !== null && p.dist_high_1m_pct !== undefined && p.dist_high_1m_pct >= -3.0));
    }
  }

  if (filters.search && filters.search.trim() !== '') {
    const q = filters.search.trim().toLowerCase();
    list = list.filter(p =>
      String(p.symbol || '').toLowerCase().includes(q) ||
      String(p.sector || '').toLowerCase().includes(q) ||
      String(p.company_name || '').toLowerCase().includes(q)
    );
  }

  if (filters.unique_symbols === true || filters.unique_symbols === 'true' || filters.unique_symbols === '1') {
    const bestBySym = new Map<string, BullSnortPickRecord>();
    for (const item of list) {
      const key = item.symbol.toUpperCase();
      const prev = bestBySym.get(key);
      if (!prev) {
        bestBySym.set(key, item);
      } else {
        const wsNew = item.winner_score || 0;
        const wsOld = prev.winner_score || 0;
        if (wsNew > wsOld || (wsNew === wsOld && item.scan_date > prev.scan_date)) {
          bestBySym.set(key, item);
        }
      }
    }
    list = Array.from(bestBySym.values());
  }

  list.sort((a, b) => {
    if (b.scan_date !== a.scan_date) {
      return b.scan_date.localeCompare(a.scan_date);
    }
    return (b.winner_score || 0) - (a.winner_score || 0);
  });

  return list;
}

function aggregateBsEdgeGroup(
  items: BullSnortPickRecord[],
  label: string,
  filter_key: string,
  filter_value: string
): BullSnortFactorEdgeRow {
  const count = items.length;
  if (count === 0) {
    return {
      label,
      filter_key,
      filter_value,
      count: 0,
      wins: 0,
      positive: 0,
      baggers: 0,
      win_rate_pct: 0,
      bagger_rate_pct: 0,
      avg_return_pct: 0,
      avg_max_gain_pct: 0,
      avg_alpha_pct: 0,
      active_leaders: 0
    };
  }
  const wins = items.filter(p => (p.return_pct || 0) >= 10 || (p.max_gain_pct || 0) >= 20).length;
  const positive = items.filter(p => (p.return_pct || 0) > 0).length;
  const baggers = items.filter(p => (p.return_pct || 0) >= 20 || (p.max_gain_pct || 0) >= 20).length;
  const active_leaders = items.filter(p => p.is_active_leader).length;
  const sumRet = items.reduce((s, p) => s + (p.return_pct || 0), 0);
  const sumMaxGain = items.reduce((s, p) => s + (p.max_gain_pct || 0), 0);
  const sumAlpha = items.reduce((s, p) => s + (p.alpha_pct || 0), 0);
  return {
    label,
    filter_key,
    filter_value,
    count,
    wins,
    positive,
    baggers,
    win_rate_pct: Number(((positive / count) * 100).toFixed(1)),
    bagger_rate_pct: Number(((baggers / count) * 100).toFixed(1)),
    avg_return_pct: Number((sumRet / count).toFixed(2)),
    avg_max_gain_pct: Number((sumMaxGain / count).toFixed(2)),
    avg_alpha_pct: Number((sumAlpha / count).toFixed(2)),
    active_leaders
  };
}

export function computeBullSnortFactorEdge(picks: BullSnortPickRecord[]): BullSnortFactorEdgeAnalytics {
  const by_base_months: BullSnortFactorEdgeRow[] = [
    aggregateBsEdgeGroup(picks.filter(p => (p.base_months || 0) < 2.5), 'Short Base (< 2.5m)', 'base_bucket', 'SHORT'),
    aggregateBsEdgeGroup(picks.filter(p => (p.base_months || 0) >= 2.5 && (p.base_months || 0) < 5), 'Medium Base (2.5–5m)', 'base_bucket', 'MID'),
    aggregateBsEdgeGroup(picks.filter(p => (p.base_months || 0) >= 5), 'Deep Base (≥ 5m)', 'base_bucket', 'DEEP')
  ].filter(r => r.count > 0);

  const by_surge_ratio: BullSnortFactorEdgeRow[] = [
    aggregateBsEdgeGroup(picks.filter(p => (p.scan_surge_ratio ?? p.surge_ratio ?? 0) < 5), 'Standard Surge (< 5x)', 'surge_bucket', 'LT_5X'),
    aggregateBsEdgeGroup(picks.filter(p => {
      const s = p.scan_surge_ratio ?? p.surge_ratio ?? 0;
      return s >= 5 && s < 10;
    }), 'Strong Surge (5x–10x)', 'surge_bucket', '5_10X'),
    aggregateBsEdgeGroup(picks.filter(p => (p.scan_surge_ratio ?? p.surge_ratio ?? 0) >= 10), 'Monster Surge (10x+)', 'surge_bucket', '10X_PLUS')
  ].filter(r => r.count > 0);

  const by_ma_structure: BullSnortFactorEdgeRow[] = [
    aggregateBsEdgeGroup(picks.filter(p => p.ma_structure === 'ABOVE_9EMA'), 'Above 9 EMA (Power Trend)', 'ma_structure', 'ABOVE_9EMA'),
    aggregateBsEdgeGroup(picks.filter(p => p.ma_structure === 'BETWEEN_9_21'), '9–21 EMA Flag', 'ma_structure', 'BETWEEN_9_21'),
    aggregateBsEdgeGroup(picks.filter(p => p.ma_structure === 'BETWEEN_21_50'), '21–50 MA Base', 'ma_structure', 'BETWEEN_21_50'),
    aggregateBsEdgeGroup(picks.filter(p => p.ma_structure === 'NEAR_50SMA'), 'Testing 50 SMA (±3%)', 'ma_structure', 'NEAR_50SMA'),
    aggregateBsEdgeGroup(picks.filter(p => p.ma_structure === 'BELOW_50SMA'), 'Below 50 / 200 DMA', 'ma_structure', 'BELOW_50SMA')
  ].filter(r => r.count > 0);

  const by_volume_alert: BullSnortFactorEdgeRow[] = [
    aggregateBsEdgeGroup(picks.filter(p => Boolean(p.is_blue_bar)), 'Pocket Pivot (Blue)', 'volume_alerts', 'ppv'),
    aggregateBsEdgeGroup(picks.filter(p => Boolean(p.is_orange_bar || p.lowest_vol_period)), 'Dry Volume (M*/Q*/Y*)', 'volume_alerts', 'dry-vol'),
    aggregateBsEdgeGroup(picks.filter(p => Boolean(p.is_green_bar)), 'Volume Surge (≥2x)', 'volume_alerts', 'vol-surge'),
    aggregateBsEdgeGroup(picks.filter(p => !p.is_blue_bar && !p.is_orange_bar && !p.lowest_vol_period && !p.is_green_bar), 'Normal Volume', 'volume_alerts', 'normal')
  ].filter(r => r.count > 0);

  const by_mcap_tier: BullSnortFactorEdgeRow[] = [
    aggregateBsEdgeGroup(picks.filter(p => p.mcap_tier === 'LARGE'), 'Large Cap (≥ ₹20k Cr)', 'mcap_tier', 'LARGE'),
    aggregateBsEdgeGroup(picks.filter(p => p.mcap_tier === 'MID'), 'Mid Cap (₹5k–20k Cr)', 'mcap_tier', 'MID'),
    aggregateBsEdgeGroup(picks.filter(p => p.mcap_tier === 'SMALL'), 'Small Cap (₹500–5k Cr)', 'mcap_tier', 'SMALL'),
    aggregateBsEdgeGroup(picks.filter(p => p.mcap_tier === 'MICRO'), 'Micro Cap (< ₹500 Cr)', 'mcap_tier', 'MICRO')
  ].filter(r => r.count > 0);

  const sectorGroups = new Map<string, BullSnortPickRecord[]>();
  for (const p of picks) {
    const sec = p.sector || 'NSE';
    if (!sectorGroups.has(sec)) sectorGroups.set(sec, []);
    sectorGroups.get(sec)!.push(p);
  }
  const by_sector: BullSnortFactorEdgeRow[] = Array.from(sectorGroups.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 10)
    .map(([sec, arr]) => aggregateBsEdgeGroup(arr, sec, 'sector', sec));

  return {
    sample_size: picks.length,
    by_base_months,
    by_surge_ratio,
    by_ma_structure,
    by_volume_alert,
    by_mcap_tier,
    by_sector
  };
}

/**
 * Returns a map of stock symbols to their lowest volume status (Y or Q)
 * derived from the latest bull snort tracker picks.
 */
export function getLowestVolMap(): Map<string, { period: 'Y' | 'Q' | 'M'; desc: string }> {
  const store = loadStore();
  const map = new Map<string, { period: 'Y' | 'Q' | 'M'; desc: string }>();
  if (store && store.picks) {
    const picks = Object.values(store.picks);
    let latestScanDate = '';
    for (const p of picks) {
      if (p.scan_date && p.scan_date > latestScanDate) {
        latestScanDate = p.scan_date;
      }
    }

    const cutoffDate = latestScanDate 
      ? new Date(new Date(latestScanDate).getTime() - 30 * 86400000).toISOString().split('T')[0]
      : '';

    // Only derive from picks within the latest active window (last 30 days of scans)
    for (const p of picks) {
      if (p.scan_date && p.scan_date >= cutoffDate && p.lowest_vol_period && p.symbol) {
        const sym = p.symbol.toUpperCase().replace('.NS', '').replace('NSE:', '').trim();
        const existing = map.get(sym);
        if (!existing || p.lowest_vol_period === 'Y' || (p.lowest_vol_period === 'Q' && existing.period === 'M')) {
          let desc = p.lowest_vol_desc;
          if (!desc) {
            if (p.lowest_vol_period === 'Y') desc = 'Volume is the lowest on the year';
            else if (p.lowest_vol_period === 'Q') desc = 'Volume is the lowest on the quarter';
            else desc = 'Volume is the lowest on the month';
          }
          map.set(sym, {
            period: p.lowest_vol_period,
            desc: desc
          });
        }
      }
    }
  }
  return map;
}
