/**
 * Historical Theme Heat Snapshot Service
 *
 * Persists one daily row per sub-theme in PostgreSQL ("ThemeHeatSnapshot")
 * and computes Heat Momentum (Δ Heat 7D / 14D), sparklines, and Breadth Thrust alerts
 * (e.g. >50 DMA flipping from <30% to >=65%).
 *
 * Supports immediate bounded backfill from PostgreSQL "DailyBar" so Δ Heat 7D / 14D,
 * sparklines, and Breadth Thrust alerts work right away without waiting weeks.
 */

import { prisma } from '../db/prisma.js';

export interface ThemeHeatPoint {
  date: string;
  heat: number;
  b50: number;
}

export interface ThemeBreadthThrust {
  kind: 'thrust' | 'surge';
  fromDate: string;
  fromPct: number;
  toPct: number;
  jumpPp: number;
}

export interface ThemeHeatMomentum {
  heatDelta7d: number | null;
  heatDelta14d: number | null;
  heat7dAgo: number | null;
  heat14dAgo: number | null;
  b50Delta7d: number | null;
  b50Delta14d: number | null;
  b50Min14d: number | null;
  b50Min14dDate: string | null;
  history: ThemeHeatPoint[];
  breadthThrust: ThemeBreadthThrust | null;
  snapshotCount: number;
}

export interface ThemeSnapshotRowInput {
  id: string;
  name: string;
  parentSector: string;
  stockCount: number;
  heatScore: number;
  breadth20Pct: number;
  breadth50Pct: number;
  breadth200Pct: number;
  medianRet1w: number | null;
  medianRet1m: number | null;
  highVolPct: number;
  lifecycle: string;
}

interface StoredSnapshotRow {
  tradeDate: string;
  themeId: string;
  themeName: string;
  parentSector: string;
  stockCount: number;
  heatScore: number;
  breadth20Pct: number;
  breadth50Pct: number;
  breadth200Pct: number;
  medianRet1w: number | null;
  medianRet1m: number | null;
  highVolPct: number;
  lifecycle: string;
  source: string;
}

const TABLE_NAME = 'ThemeHeatSnapshot';
const HISTORY_CACHE_TTL_MS = 3 * 60 * 1000;
const LIVE_SAVE_COOLDOWN_MS = 5 * 60 * 1000;

let tableEnsured = false;
let ensurePromise: Promise<boolean> | null = null;
let historyCache: { ts: number; days: string[]; byTheme: Map<string, StoredSnapshotRow[]> } | null = null;
let historyInFlight: Promise<{ days: string[]; byTheme: Map<string, StoredSnapshotRow[]> }> | null = null;
let lastLiveSaveKey = '';
let lastLiveSaveTs = 0;
let backfillInFlight: Promise<{
  datesWritten: number;
  rowsWritten: number;
  minDate: string | null;
  maxDate: string | null;
}> | null = null;

export function getIstDateStr(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find(p => p.type === 'year')?.value || '2026';
  const m = parts.find(p => p.type === 'month')?.value || '01';
  const d = parts.find(p => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function slugGroupId(name: string): string {
  return String(name || 'other')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'other';
}

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '');
}

function median(arr: number[]): number | null {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function round1(v: number | null): number | null {
  if (v === null || !Number.isFinite(v)) return null;
  return Math.round(v * 10) / 10;
}

export async function ensureThemeHeatTable(): Promise<boolean> {
  if (tableEnsured) return true;
  if (ensurePromise) return ensurePromise;
  ensurePromise = (async () => {
    try {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "${TABLE_NAME}" (
          "tradeDate" TEXT NOT NULL,
          "themeId" TEXT NOT NULL,
          "themeName" TEXT NOT NULL,
          "parentSector" TEXT NOT NULL,
          "stockCount" INT NOT NULL,
          "heatScore" INT NOT NULL,
          "breadth20Pct" INT NOT NULL,
          "breadth50Pct" INT NOT NULL,
          "breadth200Pct" INT NOT NULL,
          "medianRet1w" DOUBLE PRECISION,
          "medianRet1m" DOUBLE PRECISION,
          "highVolPct" INT NOT NULL,
          "lifecycle" TEXT NOT NULL,
          "source" TEXT NOT NULL DEFAULT 'live',
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY ("tradeDate", "themeId")
        )
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS "idx_theme_heat_snapshot_theme_date"
        ON "${TABLE_NAME}" ("themeId", "tradeDate" DESC)
      `);
      tableEnsured = true;
      return true;
    } catch (err: any) {
      console.warn('[ThemeHeatSnapshot] ensureTable notice:', err?.message || err);
      return false;
    }
  })().finally(() => {
    ensurePromise = null;
  });
  return ensurePromise;
}

async function upsertSnapshotBatch(
  tradeDate: string,
  rows: ThemeSnapshotRowInput[],
  source: 'live' | 'backfill'
): Promise<number> {
  if (!rows.length) return 0;
  const ok = await ensureThemeHeatTable();
  if (!ok) return 0;

  let written = 0;
  const BATCH_SIZE = 50;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const valuesSql: string[] = [];
    const params: any[] = [];
    let p = 1;
    for (const r of chunk) {
      valuesSql.push(
        `($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, NOW())`
      );
      params.push(
        tradeDate,
        r.id,
        String(r.name || '').slice(0, 120),
        String(r.parentSector || 'General').slice(0, 80),
        Math.round(Number(r.stockCount) || 0),
        Math.max(0, Math.min(100, Math.round(Number(r.heatScore) || 0))),
        Math.max(0, Math.min(100, Math.round(Number(r.breadth20Pct) || 0))),
        Math.max(0, Math.min(100, Math.round(Number(r.breadth50Pct) || 0))),
        Math.max(0, Math.min(100, Math.round(Number(r.breadth200Pct) || 0))),
        r.medianRet1w !== null && Number.isFinite(Number(r.medianRet1w)) ? round1(Number(r.medianRet1w)) : null,
        r.medianRet1m !== null && Number.isFinite(Number(r.medianRet1m)) ? round1(Number(r.medianRet1m)) : null,
        Math.max(0, Math.min(100, Math.round(Number(r.highVolPct) || 0))),
        String(r.lifecycle || 'Cooling').slice(0, 32),
        source
      );
    }

    // Never overwrite a verified 'live' snapshot with a 'backfill' estimate
    const conflictClause =
      source === 'backfill'
        ? `ON CONFLICT ("tradeDate", "themeId") DO UPDATE SET
            "themeName" = EXCLUDED."themeName",
            "parentSector" = EXCLUDED."parentSector",
            "stockCount" = EXCLUDED."stockCount",
            "heatScore" = EXCLUDED."heatScore",
            "breadth20Pct" = EXCLUDED."breadth20Pct",
            "breadth50Pct" = EXCLUDED."breadth50Pct",
            "breadth200Pct" = EXCLUDED."breadth200Pct",
            "medianRet1w" = EXCLUDED."medianRet1w",
            "medianRet1m" = EXCLUDED."medianRet1m",
            "highVolPct" = EXCLUDED."highVolPct",
            "lifecycle" = EXCLUDED."lifecycle",
            "source" = EXCLUDED."source",
            "updatedAt" = NOW()
           WHERE "${TABLE_NAME}"."source" <> 'live'`
        : `ON CONFLICT ("tradeDate", "themeId") DO UPDATE SET
            "themeName" = EXCLUDED."themeName",
            "parentSector" = EXCLUDED."parentSector",
            "stockCount" = EXCLUDED."stockCount",
            "heatScore" = EXCLUDED."heatScore",
            "breadth20Pct" = EXCLUDED."breadth20Pct",
            "breadth50Pct" = EXCLUDED."breadth50Pct",
            "breadth200Pct" = EXCLUDED."breadth200Pct",
            "medianRet1w" = EXCLUDED."medianRet1w",
            "medianRet1m" = EXCLUDED."medianRet1m",
            "highVolPct" = EXCLUDED."highVolPct",
            "lifecycle" = EXCLUDED."lifecycle",
            "source" = 'live',
            "updatedAt" = NOW()`;

    await prisma.$executeRawUnsafe(
      `INSERT INTO "${TABLE_NAME}" (
        "tradeDate", "themeId", "themeName", "parentSector", "stockCount",
        "heatScore", "breadth20Pct", "breadth50Pct", "breadth200Pct",
        "medianRet1w", "medianRet1m", "highVolPct", "lifecycle", "source", "updatedAt"
      ) VALUES ${valuesSql.join(', ')} ${conflictClause}`,
      ...params
    );
    written += chunk.length;
  }
  return written;
}

/**
 * Saves today's live full-universe Theme Heat snapshot (throttled to avoid churning writes).
 */
export async function saveLiveThemeHeatSnapshot(
  themes: ThemeSnapshotRowInput[],
  force = false
): Promise<{ saved: boolean; tradeDate: string; count: number }> {
  const tradeDate = getIstDateStr();
  if (!themes?.length) return { saved: false, tradeDate, count: 0 };

  const key = `${tradeDate}_${themes.length}`;
  if (!force && lastLiveSaveKey === key && Date.now() - lastLiveSaveTs < LIVE_SAVE_COOLDOWN_MS) {
    return { saved: false, tradeDate, count: 0 };
  }

  try {
    const written = await upsertSnapshotBatch(tradeDate, themes, 'live');
    lastLiveSaveKey = key;
    lastLiveSaveTs = Date.now();
    historyCache = null;
    return { saved: true, tradeDate, count: written };
  } catch (err: any) {
    console.warn('[ThemeHeatSnapshot] live save notice:', err?.message || err);
    return { saved: false, tradeDate, count: 0 };
  }
}

export async function getThemeHeatHistoryStore(
  force = false
): Promise<{ days: string[]; byTheme: Map<string, StoredSnapshotRow[]> }> {
  if (!force && historyCache && Date.now() - historyCache.ts < HISTORY_CACHE_TTL_MS) {
    return { days: historyCache.days, byTheme: historyCache.byTheme };
  }
  if (historyInFlight && !force) return historyInFlight;

  const task = (async () => {
    const byTheme = new Map<string, StoredSnapshotRow[]>();
    const daySet = new Set<string>();
    try {
      const ok = await ensureThemeHeatTable();
      if (!ok) return { days: [], byTheme };

      const cutoff = new Date(Date.now() - 45 * 86400_000).toISOString().slice(0, 10);
      const rows: any[] = await prisma.$queryRawUnsafe(
        `SELECT "tradeDate", "themeId", "themeName", "parentSector", "stockCount",
                "heatScore", "breadth20Pct", "breadth50Pct", "breadth200Pct",
                "medianRet1w", "medianRet1m", "highVolPct", "lifecycle", "source"
         FROM "${TABLE_NAME}"
         WHERE "tradeDate" >= $1
         ORDER BY "tradeDate" ASC`,
        cutoff
      );

      for (const r of rows) {
        const dt = String(r.tradeDate || '');
        const tid = String(r.themeId || '');
        if (!dt || !tid) continue;
        daySet.add(dt);
        let list = byTheme.get(tid);
        if (!list) {
          list = [];
          byTheme.set(tid, list);
        }
        list.push({
          tradeDate: dt,
          themeId: tid,
          themeName: String(r.themeName || ''),
          parentSector: String(r.parentSector || 'General'),
          stockCount: Number(r.stockCount) || 0,
          heatScore: Number(r.heatScore) || 0,
          breadth20Pct: Number(r.breadth20Pct) || 0,
          breadth50Pct: Number(r.breadth50Pct) || 0,
          breadth200Pct: Number(r.breadth200Pct) || 0,
          medianRet1w: r.medianRet1w !== null && r.medianRet1w !== undefined ? Number(r.medianRet1w) : null,
          medianRet1m: r.medianRet1m !== null && r.medianRet1m !== undefined ? Number(r.medianRet1m) : null,
          highVolPct: Number(r.highVolPct) || 0,
          lifecycle: String(r.lifecycle || 'Cooling'),
          source: String(r.source || 'live'),
        });
      }
    } catch (err: any) {
      console.warn('[ThemeHeatSnapshot] history read notice:', err?.message || err);
    }

    const days = Array.from(daySet).sort();
    historyCache = { ts: Date.now(), days, byTheme };
    return { days, byTheme };
  })();

  historyInFlight = task;
  try {
    return await task;
  } finally {
    historyInFlight = null;
  }
}

export async function getThemeHistoryById(themeId: string): Promise<StoredSnapshotRow[]> {
  const cleanId = slugGroupId(themeId);
  const store = await getThemeHeatHistoryStore(false);
  return store.byTheme.get(cleanId) || [];
}

function daysBetweenIso(a: string, b: string): number {
  const tA = Date.parse(a);
  const tB = Date.parse(b);
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) return 0;
  return Math.round((tB - tA) / 86400_000);
}

function pickClosestSnapshot(
  rows: StoredSnapshotRow[],
  refDate: string,
  targetDaysAgo: number,
  minDaysAgo: number,
  maxDaysAgo: number
): StoredSnapshotRow | null {
  let best: StoredSnapshotRow | null = null;
  let bestDiff = Infinity;
  for (const r of rows) {
    const gap = daysBetweenIso(r.tradeDate, refDate);
    if (gap < minDaysAgo || gap > maxDaysAgo) continue;
    const diff = Math.abs(gap - targetDaysAgo);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = r;
    }
  }
  return best;
}

export function computeThemeHeatMomentum(
  currentHeat: number,
  currentB50: number,
  todayDate: string,
  rows: StoredSnapshotRow[]
): ThemeHeatMomentum {
  const cleanRows = (rows || []).filter(r => r.tradeDate <= todayDate);
  const prevRows = cleanRows.filter(r => r.tradeDate < todayDate);

  // Target ~7 calendar days (~5 trading sessions) and ~14 calendar days (~10 trading sessions)
  const snap7 = pickClosestSnapshot(prevRows, todayDate, 7, 4, 11);
  const snap14 = pickClosestSnapshot(prevRows, todayDate, 14, 11, 22);

  const heatDelta7d = snap7 ? Math.round(currentHeat - snap7.heatScore) : null;
  const heatDelta14d = snap14 ? Math.round(currentHeat - snap14.heatScore) : null;
  const b50Delta7d = snap7 ? Math.round(currentB50 - snap7.breadth50Pct) : null;
  const b50Delta14d = snap14 ? Math.round(currentB50 - snap14.breadth50Pct) : null;

  // Breadth thrust window: look back up to 21 calendar days (~15 trading sessions)
  let b50Min14d: number | null = null;
  let b50Min14dDate: string | null = null;
  for (const r of prevRows) {
    const gap = daysBetweenIso(r.tradeDate, todayDate);
    if (gap < 1 || gap > 21) continue;
    if (b50Min14d === null || r.breadth50Pct < b50Min14d) {
      b50Min14d = r.breadth50Pct;
      b50Min14dDate = r.tradeDate;
    }
  }

  let breadthThrust: ThemeBreadthThrust | null = null;
  if (b50Min14d !== null && b50Min14dDate) {
    const jumpPp = Math.round(currentB50 - b50Min14d);
    if (currentB50 >= 65 && b50Min14d < 30) {
      breadthThrust = { kind: 'thrust', fromDate: b50Min14dDate, fromPct: b50Min14d, toPct: currentB50, jumpPp };
    } else if (currentB50 >= 55 && b50Min14d < 45 && jumpPp >= 25) {
      breadthThrust = { kind: 'surge', fromDate: b50Min14dDate, fromPct: b50Min14d, toPct: currentB50, jumpPp };
    }
  }

  // Build chronological sparkline points ending with live today
  const tail = prevRows.slice(-19).map(r => ({
    date: r.tradeDate,
    heat: r.heatScore,
    b50: r.breadth50Pct,
  }));
  tail.push({ date: todayDate, heat: Math.round(currentHeat), b50: Math.round(currentB50) });

  return {
    heatDelta7d,
    heatDelta14d,
    heat7dAgo: snap7 ? snap7.heatScore : null,
    heat14dAgo: snap14 ? snap14.heatScore : null,
    b50Delta7d,
    b50Delta14d,
    b50Min14d,
    b50Min14dDate,
    history: tail,
    breadthThrust,
    snapshotCount: tail.length,
  };
}

/**
 * Backfills up to `tradingDays` full historical NSE trading sessions from PostgreSQL "DailyBar"
 * using a single bounded SQL window query (never uses findMany({ distinct })).
 */
export async function backfillThemeHeatSnapshotsFromDailyBar(
  universe: any[],
  tradingDays = 22
): Promise<{ datesWritten: number; rowsWritten: number; minDate: string | null; maxDate: string | null }> {
  if (backfillInFlight) return backfillInFlight;

  const task = (async () => {
    const ok = await ensureThemeHeatTable();
    if (!ok) return { datesWritten: 0, rowsWritten: 0, minDate: null, maxDate: null };

    const targetSessions = Math.max(5, Math.min(35, Math.round(tradingDays) || 22));
    // 1. Identify full trading dates (>= 1000 stocks) via bounded GROUP BY
    const recentCut = new Date(Date.now() - 80 * 86400_000).toISOString().slice(0, 10);
    const fullDatesRows: Array<{ tradeDate: string; cnt: number }> = await prisma.$queryRawUnsafe(
      `SELECT "tradeDate", COUNT(*)::int AS cnt
       FROM "DailyBar"
       WHERE "tradeDate" >= $1
       GROUP BY "tradeDate"
       HAVING COUNT(*) >= 1000
       ORDER BY "tradeDate" DESC
       LIMIT $2`,
      recentCut,
      targetSessions
    );
    const targetDates = fullDatesRows.map(r => String(r.tradeDate)).sort();
    if (!targetDates.length) {
      return { datesWritten: 0, rowsWritten: 0, minDate: null, maxDate: null };
    }
    const firstTargetDate = targetDates[0];
    const lastTargetDate = targetDates[targetDates.length - 1];

    // 2. Build symbol -> industry/sector map from active universe
    const symMeta = new Map<string, { id: string; name: string; sector: string }>();
    for (const s of universe || []) {
      const sym = normSym(s?.clean_ticker || s?.ticker || s?.symbol);
      if (!sym || sym.includes('.')) continue;
      const industry = String(s?.industry || '').trim();
      const sector = String(s?.sector || '').trim() || 'General';
      if (!industry || industry === 'Other' || industry === 'Miscellaneous') continue;
      symMeta.set(sym, { id: slugGroupId(industry), name: industry, sector });
    }
    if (!symMeta.size) {
      return { datesWritten: 0, rowsWritten: 0, minDate: null, maxDate: null };
    }

    // 3. Single bounded SQL window query covering ~330 calendar days so SMA200 is accurate
    const historyCut = new Date(Date.parse(firstTargetDate) - 320 * 86400_000).toISOString().slice(0, 10);
    const symArray = Array.from(symMeta.keys());
    const metricRows: Array<{
      symbol: string;
      tradeDate: string;
      close: number;
      sma20: number | null;
      sma50: number | null;
      sma200: number | null;
      prev5: number | null;
      prev21: number | null;
      prev63: number | null;
      avgVol10: number | null;
      volume: number;
    }> = await prisma.$queryRawUnsafe(
      `WITH win AS (
         SELECT
           "symbol",
           "tradeDate",
           "close"::double precision AS close,
           COALESCE("volume", 0)::double precision AS volume,
           AVG("close") OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 19 PRECEDING AND CURRENT ROW)::double precision AS sma20,
           AVG("close") OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 49 PRECEDING AND CURRENT ROW)::double precision AS sma50,
           CASE WHEN COUNT(*) OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 199 PRECEDING AND CURRENT ROW) >= 150
                THEN AVG("close") OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 199 PRECEDING AND CURRENT ROW)::double precision
                ELSE NULL END AS sma200,
           LAG("close", 5) OVER (PARTITION BY "symbol" ORDER BY "tradeDate")::double precision AS prev5,
           LAG("close", 21) OVER (PARTITION BY "symbol" ORDER BY "tradeDate")::double precision AS prev21,
           LAG("close", 63) OVER (PARTITION BY "symbol" ORDER BY "tradeDate")::double precision AS prev63,
           AVG(COALESCE("volume", 0)) OVER (PARTITION BY "symbol" ORDER BY "tradeDate" ROWS BETWEEN 10 PRECEDING AND 1 PRECEDING)::double precision AS avgVol10
         FROM "DailyBar"
         WHERE "tradeDate" >= $1 AND "tradeDate" <= $2
           AND "symbol" = ANY($3::text[])
       )
       SELECT "symbol", "tradeDate", close, sma20, sma50, sma200, prev5, prev21, prev63, avgVol10, volume
       FROM win
       WHERE "tradeDate" = ANY($4::text[]) AND close > 0`,
      historyCut,
      lastTargetDate,
      symArray,
      targetDates
    );

    // 4. Bucket by tradeDate -> themeId
    interface DayAgg {
      id: string;
      name: string;
      sectorFreq: Map<string, number>;
      n: number;
      a20: number;
      a50: number;
      a200: number;
      a200Denom: number;
      hv: number;
      breakouts: number;
      unext: number;
      r1w: number[];
      r1m: number[];
      r3m: number[];
    }
    const byDate = new Map<string, Map<string, DayAgg>>();
    for (const row of metricRows) {
      const meta = symMeta.get(row.symbol);
      if (!meta) continue;
      let dayMap = byDate.get(row.tradeDate);
      if (!dayMap) {
        dayMap = new Map();
        byDate.set(row.tradeDate, dayMap);
      }
      let agg = dayMap.get(meta.id);
      if (!agg) {
        agg = {
          id: meta.id,
          name: meta.name,
          sectorFreq: new Map(),
          n: 0,
          a20: 0,
          a50: 0,
          a200: 0,
          a200Denom: 0,
          hv: 0,
          breakouts: 0,
          unext: 0,
          r1w: [],
          r1m: [],
          r3m: [],
        };
        dayMap.set(meta.id, agg);
      }

      agg.n++;
      agg.sectorFreq.set(meta.sector, (agg.sectorFreq.get(meta.sector) || 0) + 1);
      if (row.sma20 && row.close > row.sma20) agg.a20++;
      if (row.sma50 && row.close > row.sma50) agg.a50++;
      if (row.sma200) {
        agg.a200Denom++;
        if (row.close > row.sma200) agg.a200++;
      }
      const rvol = row.avgVol10 && row.avgVol10 > 0 ? row.volume / row.avgVol10 : 1;
      if (rvol >= 1.5) agg.hv++;
      const ret1w = row.prev5 && row.prev5 > 0 ? ((row.close - row.prev5) / row.prev5) * 100 : null;
      const ret1m = row.prev21 && row.prev21 > 0 ? ((row.close - row.prev21) / row.prev21) * 100 : null;
      const ret3m = row.prev63 && row.prev63 > 0 ? ((row.close - row.prev63) / row.prev63) * 100 : null;
      if (ret1w !== null && Number.isFinite(ret1w)) agg.r1w.push(ret1w);
      if (ret1m !== null && Number.isFinite(ret1m)) agg.r1m.push(ret1m);
      if (ret3m !== null && Number.isFinite(ret3m)) agg.r3m.push(ret3m);
      // Proxy breakout/trigger density (aligned with EP/BS/MYB scale)
      if ((ret1m !== null && ret1m >= 12 && rvol >= 1.3) || (ret1w !== null && ret1w >= 8 && rvol >= 2.0)) {
        agg.breakouts++;
      }
      if ((ret1m === null || (ret1m >= -10 && ret1m <= 12)) && (!row.sma50 || row.close >= row.sma50 * 0.94)) {
        agg.unext++;
      }
    }

    // 5. Compute heatScore + lifecycle per theme per day and upsert
    let datesWritten = 0;
    let rowsWritten = 0;
    for (const dt of targetDates) {
      const dayMap = byDate.get(dt);
      if (!dayMap || !dayMap.size) continue;

      const rawList = Array.from(dayMap.values())
        .filter(a => a.n >= 3)
        .map(a => {
          const med1w = median(a.r1w);
          const med1m = median(a.r1m);
          const med3m = median(a.r3m);
          const blendedRs = (med1m ?? 0) * 0.55 + (med3m ?? 0) * 0.45;
          const parentSector = Array.from(a.sectorFreq.entries()).sort((x, y) => y[1] - x[1])[0]?.[0] || 'General';
          return {
            ...a,
            parentSector,
            breadth20Pct: Math.round((a.a20 / a.n) * 100),
            breadth50Pct: Math.round((a.a50 / a.n) * 100),
            breadth200Pct: a.a200Denom > 0 ? Math.round((a.a200 / a.a200Denom) * 100) : 0,
            highVolPct: Math.round((a.hv / a.n) * 100),
            medianRet1w: round1(med1w),
            medianRet1m: round1(med1m),
            blendedRs,
          };
        });

      const sortedRs = [...rawList].sort((x, y) => x.blendedRs - y.blendedRs);
      const rsRankMap = new Map<string, number>();
      sortedRs.forEach((g, idx) => {
        rsRankMap.set(g.id, sortedRs.length <= 1 ? 50 : Math.round((idx / (sortedRs.length - 1)) * 100));
      });

      const snaps: ThemeSnapshotRowInput[] = rawList.map(g => {
        const rsPctRank = rsRankMap.get(g.id) ?? 50;
        const breadthScore = Math.round(0.65 * g.breadth50Pct + 0.35 * g.breadth20Pct);
        const trigScore = Math.round(Math.min(100, (g.breakouts / g.n) * 180 + Math.min(25, g.breakouts * 4)));
        const rsVolScore = Math.round(0.70 * rsPctRank + 0.30 * g.highVolPct);
        const rawLag = Math.min(100, (g.unext / g.n) * 120 + Math.min(25, g.unext * 5));
        const alive = Math.min(1, (breadthScore * 0.5 + trigScore * 0.5) / 45);
        const lagScore = Math.round(rawLag * alive);

        const heatScore = Math.round(
          Math.max(0, Math.min(100, 0.33 * breadthScore + 0.27 * trigScore + 0.30 * rsVolScore + 0.10 * lagScore))
        );

        const m1 = g.medianRet1m ?? 0;
        let lifecycle = 'Cooling';
        if (g.breadth50Pct >= 72 && m1 >= 14) lifecycle = 'Crowded';
        else if (g.breadth50Pct >= 50 && (g.breakouts >= 1 || rsPctRank >= 62)) lifecycle = 'Accelerating';
        else if (g.breakouts >= 1 && g.breadth50Pct >= 25 && g.breadth50Pct < 60 && m1 >= -5 && m1 <= 15) lifecycle = 'Emerging';

        return {
          id: g.id,
          name: g.name,
          parentSector: g.parentSector,
          stockCount: g.n,
          heatScore,
          breadth20Pct: g.breadth20Pct,
          breadth50Pct: g.breadth50Pct,
          breadth200Pct: g.breadth200Pct,
          medianRet1w: g.medianRet1w,
          medianRet1m: g.medianRet1m,
          highVolPct: g.highVolPct,
          lifecycle,
        };
      });

      const cnt = await upsertSnapshotBatch(dt, snaps, 'backfill');
      datesWritten++;
      rowsWritten += cnt;
    }

    historyCache = null;
    console.log(
      `[ThemeHeatSnapshot] Backfilled ${datesWritten} trading days (${rowsWritten} rows, ${firstTargetDate}..${lastTargetDate}).`
    );
    return { datesWritten, rowsWritten, minDate: firstTargetDate, maxDate: lastTargetDate };
  })();

  backfillInFlight = task;
  try {
    return await task;
  } finally {
    backfillInFlight = null;
  }
}
