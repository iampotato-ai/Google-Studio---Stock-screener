/**
 * Shared PostgreSQL JSONB persistence store for ephemeral local disk caches.
 * Mirrors the BullSnortStore / StrongStartStore pattern using the shared Prisma singleton.
 *
 * Persisted cache IDs:
 *  - chart_pro_dossier_cache  (data/chart_pro_dossier_cache.json)
 *  - ai_concall_audit_cache   (data/ai_concall_audit_cache.json)
 *  - ep_event_brief_cache     (data/ep_event_brief_cache.json)
 *  - theme_radar_ai_cache     (data/theme_radar_ai_cache.json)
 *  - price_cluster_ai_cache   (data/price_cluster_ai_cache.json)
 *  - phrase_spike_ai_cache    (data/phrase_spike_ai_cache.json)
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';

export type PersistentCacheId =
  | 'chart_pro_dossier_cache'
  | 'ai_concall_audit_cache'
  | 'ep_event_brief_cache'
  | 'theme_radar_ai_cache'
  | 'price_cluster_ai_cache'
  | 'phrase_spike_ai_cache'
  | 'theme_radar_custom_themes'
  | 'theme_radar_enriched_profiles'
  | 'theme_radar_query_expansions'
  | 'growth_catalysts_cache'
  | 'guidance_tracker_cache'
  | 'theme_radar_materialized_v2'
  | 'theme_radar_materialized_v3'
  | 'stock_storyline_cache'
  | 'tcs_analytics_v1';

const TABLE_NAME = 'PersistentJsonCache';

let tableEnsured = false;
let ensureTablePromise: Promise<boolean> | null = null;
let boundPrisma: any = prisma;
const pendingPayloads = new Map<PersistentCacheId, any>();
const inFlightKeys = new Map<PersistentCacheId, Promise<void>>();
const debounceTimers = new Map<PersistentCacheId, NodeJS.Timeout>();
const hydratedCacheIds = new Set<PersistentCacheId>();
let activeHydrationPromise: Promise<any> | null = null;
let hydrationCompletedOnce = false;

function getLocalFilePath(id: PersistentCacheId): string {
  return path.join(process.cwd(), 'data', `${id}.json`);
}

function writeLocalAtomic(filePath: string, payload: any): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const jsonStr = JSON.stringify(payload);
  const tmpPath = `${filePath}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, jsonStr, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readLocalJson(filePath: string): any | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

async function ensureTable(prismaClient?: any): Promise<boolean> {
  if (tableEnsured) return true;
  if (ensureTablePromise) return ensureTablePromise;
  const client = prismaClient || boundPrisma || prisma;
  if (!client || typeof client.$executeRawUnsafe !== 'function') return false;
  ensureTablePromise = (async () => {
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "${TABLE_NAME}" (
        "id" TEXT PRIMARY KEY,
        "payload" JSONB NOT NULL,
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    tableEnsured = true;
    return true;
  })().finally(() => {
    ensureTablePromise = null;
  });
  return ensureTablePromise;
}

async function runPersistLoop(id: PersistentCacheId): Promise<void> {
  const existing = inFlightKeys.get(id);
  if (existing) return existing;

  const task = (async () => {
    while (pendingPayloads.has(id)) {
      const payload = pendingPayloads.get(id);
      pendingPayloads.delete(id);
      try {
        const client = boundPrisma || prisma;
        const ok = await ensureTable(client);
        if (!ok) return;
        let payloadToWrite = payload;
        // Safety guard: never allow a pre-hydration write on a cold start to wipe larger DB caches
        if (!hydratedCacheIds.has(id)) {
          const rows: any[] = await client.$queryRawUnsafe(
            `SELECT "payload" FROM "${TABLE_NAME}" WHERE "id" = $1 LIMIT 1`,
            id
          );
          const existingDb = rows?.[0]?.payload && typeof rows[0].payload === 'object' ? rows[0].payload : null;
          if (existingDb) {
            const maxCap = id === 'chart_pro_dossier_cache' || id === 'theme_radar_enriched_profiles' ? 1200 : 300;
            const { merged } = mergeCachePayload(id, payload, existingDb, maxCap);
            payloadToWrite = merged;
            writeLocalAtomic(getLocalFilePath(id), merged);
          }
          hydratedCacheIds.add(id);
        }
        const jsonStr = JSON.stringify(payloadToWrite);
        await client.$executeRawUnsafe(
          `INSERT INTO "${TABLE_NAME}" ("id", "payload", "updatedAt")
           VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT ("id") DO UPDATE
           SET "payload" = EXCLUDED."payload", "updatedAt" = NOW()`,
          id,
          jsonStr
        );
      } catch (err: any) {
        console.warn(`[PersistentJsonCache] persist notice (${id}):`, err?.message || err);
      }
    }
  })().finally(() => {
    inFlightKeys.delete(id);
  });

  inFlightKeys.set(id, task);
  return task;
}

/**
 * Schedules a debounced upsert of the full JSON cache object into PostgreSQL.
 * Safe to call frequently; bursts coalesce into a single JSONB write.
 */
export function schedulePgCachePersist(id: PersistentCacheId, payload: any, delayMs = 600): void {
  if (!payload || typeof payload !== 'object') return;
  pendingPayloads.set(id, payload);
  const existingTimer = debounceTimers.get(id);
  if (existingTimer) clearTimeout(existingTimer);
  const timer = setTimeout(() => {
    debounceTimers.delete(id);
    runPersistLoop(id).catch(() => {});
  }, delayMs);
  debounceTimers.set(id, timer);
}

/**
 * Immediately flushes a cache object to PostgreSQL (bypasses debounce).
 */
export async function flushPgCacheNow(id: PersistentCacheId, payload: any): Promise<void> {
  if (!payload || typeof payload !== 'object') return;
  const existingTimer = debounceTimers.get(id);
  if (existingTimer) {
    clearTimeout(existingTimer);
    debounceTimers.delete(id);
  }
  pendingPayloads.set(id, payload);
  await runPersistLoop(id);
}

function mergeFlatEntries(
  localObj: Record<string, any> | null,
  dbObj: Record<string, any> | null,
  maxEntries: number
): { merged: Record<string, any>; dbHadMore: boolean; localHadMore: boolean } {
  const merged: Record<string, any> = {};
  let dbHadMore = false;
  let localHadMore = false;

  const db = dbObj && typeof dbObj === 'object' ? dbObj : {};
  const local = localObj && typeof localObj === 'object' ? localObj : {};

  for (const [k, v] of Object.entries(db)) {
    if (v && typeof v === 'object') merged[k] = v;
  }

  for (const [k, lv] of Object.entries(local)) {
    if (!lv || typeof lv !== 'object') continue;
    const dv = merged[k];
    if (!dv) {
      merged[k] = lv;
      localHadMore = true;
    } else {
      const lTs = Number(lv.ts || 0);
      const dTs = Number(dv.ts || 0);
      if (lTs > dTs) {
        merged[k] = lv;
        localHadMore = true;
      } else if (dTs > lTs) {
        dbHadMore = true;
      }
    }
  }

  for (const k of Object.keys(db)) {
    if (!local[k]) {
      dbHadMore = true;
      break;
    }
  }

  // Cap total entries keeping newest first
  const entries = Object.entries(merged);
  if (entries.length > maxEntries) {
    entries.sort((a, b) => Number(b[1]?.ts || 0) - Number(a[1]?.ts || 0));
    const capped: Record<string, any> = {};
    for (const [k, v] of entries.slice(0, maxEntries)) capped[k] = v;
    return { merged: capped, dbHadMore, localHadMore };
  }

  return { merged, dbHadMore, localHadMore };
}

function mergeCachePayload(
  id: PersistentCacheId,
  localData: any,
  dbData: any,
  maxEntries: number
): { merged: any; dbHadMore: boolean; localHadMore: boolean } {
  if (id === 'theme_radar_ai_cache') {
    const tn = mergeFlatEntries(localData?.themeNames || null, dbData?.themeNames || null, 200);
    const sc = mergeFlatEntries(localData?.supplyChains || null, dbData?.supplyChains || null, 250);
    return {
      merged: { themeNames: tn.merged, supplyChains: sc.merged },
      dbHadMore: tn.dbHadMore || sc.dbHadMore,
      localHadMore: tn.localHadMore || sc.localHadMore,
    };
  }
  return mergeFlatEntries(localData, dbData, maxEntries);
}

function countEntries(id: PersistentCacheId, obj: any): number {
  if (!obj || typeof obj !== 'object') return 0;
  if (id === 'theme_radar_ai_cache') {
    return (
      Object.keys(obj.themeNames || {}).length +
      Object.keys(obj.supplyChains || {}).length
    );
  }
  return Object.keys(obj).length;
}

/**
 * Hydrates a single local JSON cache from PostgreSQL, merging local and DB entries
 * (newest `ts` wins). Writes the merged snapshot to disk and updates DB if local was newer.
 */
export async function hydrateJsonCacheFromDb(
  prismaClient: any,
  id: PersistentCacheId,
  maxEntries = 300
): Promise<{ id: PersistentCacheId; count: number; fromDb: boolean; pushedToDb: boolean }> {
  boundPrisma = prismaClient || prisma;
  const filePath = getLocalFilePath(id);
  const localData = readLocalJson(filePath);

  try {
    const ok = await ensureTable(boundPrisma);
    if (!ok) {
      return { id, count: countEntries(id, localData), fromDb: false, pushedToDb: false };
    }

    const rows: any[] = await boundPrisma.$queryRawUnsafe(
      `SELECT "payload" FROM "${TABLE_NAME}" WHERE "id" = $1 LIMIT 1`,
      id
    );
    const dbData = rows?.[0]?.payload && typeof rows[0].payload === 'object' ? rows[0].payload : null;

    if (!dbData) {
      const localCount = countEntries(id, localData);
      if (localData && localCount > 0) {
        await flushPgCacheNow(id, localData);
        return { id, count: localCount, fromDb: false, pushedToDb: true };
      }
      return { id, count: 0, fromDb: false, pushedToDb: false };
    }

    const { merged, dbHadMore, localHadMore } = mergeCachePayload(id, localData, dbData, maxEntries);
    const mergedCount = countEntries(id, merged);

    if (dbHadMore || !localData) {
      writeLocalAtomic(filePath, merged);
    }
    hydratedCacheIds.add(id);
    if (localHadMore) {
      await flushPgCacheNow(id, merged);
    }
    return { id, count: mergedCount, fromDb: true, pushedToDb: localHadMore };
  } catch (err: any) {
    console.warn(`[PersistentJsonCache] hydrate notice (${id}):`, err?.message || err);
    return { id, count: countEntries(id, localData), fromDb: false, pushedToDb: false };
  }
}

/**
 * Waits briefly for startup PostgreSQL cache hydration to finish so cold-start API responses
 * do not flash stale pre-hydration disk snapshots (e.g. PROFILES 4 instead of 630).
 */
export async function waitForPersistentCachesHydrated(timeoutMs = 5000): Promise<void> {
  if (hydrationCompletedOnce) return;
  if (!activeHydrationPromise) return;
  let timer: NodeJS.Timeout | null = null;
  await Promise.race([
    activeHydrationPromise.catch(() => {}),
    new Promise<void>(resolve => { timer = setTimeout(resolve, timeoutMs); }),
  ]);
  if (timer) clearTimeout(timer);
}

/**
 * Hydrates all 6 dossier, concall, EP brief, and Theme Radar AI caches from PostgreSQL.
 */
export async function hydrateAllPersistentJsonCaches(
  prismaClient: any,
  onHydrated?: (results: Array<{ id: PersistentCacheId; count: number; fromDb: boolean; pushedToDb: boolean }>) => void
): Promise<Array<{ id: PersistentCacheId; count: number; fromDb: boolean; pushedToDb: boolean }>> {
  boundPrisma = prismaClient || prisma;
  try {
    await ensureTable(boundPrisma);
  } catch (err: any) {
    console.warn('[PersistentJsonCache] ensureTable notice:', err?.message || err);
  }
  const specs: Array<{ id: PersistentCacheId; max: number }> = [
    { id: 'chart_pro_dossier_cache', max: 1200 },
    { id: 'ai_concall_audit_cache', max: 200 },
    { id: 'ep_event_brief_cache', max: 250 },
    { id: 'theme_radar_ai_cache', max: 250 },
    { id: 'price_cluster_ai_cache', max: 200 },
    { id: 'phrase_spike_ai_cache', max: 150 },
    { id: 'theme_radar_custom_themes', max: 100 },
    { id: 'theme_radar_enriched_profiles', max: 1200 },
    { id: 'theme_radar_query_expansions', max: 300 },
    { id: 'growth_catalysts_cache', max: 200 },
    { id: 'guidance_tracker_cache', max: 200 },
    { id: 'theme_radar_materialized_v3', max: 5 },
    { id: 'stock_storyline_cache', max: 150 },
    { id: 'tcs_analytics_v1', max: 5 },
  ];
  const runPromise = Promise.allSettled(
    specs.map(s => hydrateJsonCacheFromDb(boundPrisma, s.id, s.max))
  );
  activeHydrationPromise = runPromise;
  const settled = await runPromise;
  hydrationCompletedOnce = true;
  const results = settled
    .filter((r): r is PromiseFulfilledResult<{ id: PersistentCacheId; count: number; fromDb: boolean; pushedToDb: boolean }> => r.status === 'fulfilled')
    .map(r => r.value);

  const summary = results.map(r => `${r.id}=${r.count}`).join(', ');
  console.log(`[PersistentJsonCache] Hydrated from PostgreSQL: ${summary}`);

  if (onHydrated) {
    try {
      onHydrated(results);
    } catch {
      // ignore callback error
    }
  }
  return results;
}
