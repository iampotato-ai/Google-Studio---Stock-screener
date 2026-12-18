import { PrismaClient } from '@prisma/client';

const host = process.env.SQL_HOST || '';
const user = process.env.SQL_USER || '';
const password = process.env.SQL_PASSWORD || '';
const hostParam = host ? `?host=${host}` : '';

const devUrl = `postgresql://${user}:${encodeURIComponent(password)}@localhost/cloud_sql_development_database${hostParam}${hostParam ? '&' : '?'}connection_limit=5&pool_timeout=60`;
const prodUrl = `postgresql://${user}:${encodeURIComponent(password)}@localhost/cloud_sql_production_database${hostParam}${hostParam ? '&' : '?'}connection_limit=5&pool_timeout=60`;

console.log('[Sync Dev->Prod] Connecting to development and production databases...');

const devPrisma = new PrismaClient({
  datasources: { db: { url: devUrl } }
});

const prodPrisma = new PrismaClient({
  datasources: { db: { url: prodUrl } }
});

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 5, delayMs = 1000): Promise<T> {
  let lastErr: any;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise(r => setTimeout(r, delayMs * attempt));
      }
    }
  }
  throw lastErr;
}

const CHUNK_SIZE = 500;

async function syncTableInChunks(tableName: string, modelName: string) {
  try {
    console.log(`[Sync Dev->Prod] Processing ${tableName}...`);
    const totalRecords = await withRetry(() => (devPrisma as any)[modelName].count());
    console.log(`[Sync Dev->Prod] ${tableName} has ${totalRecords} records in Development.`);

    if (totalRecords === 0) {
      console.log(`[Sync Dev->Prod] Skipping ${tableName} as Development table is empty.`);
      return;
    }

    let processed = await withRetry(() => (prodPrisma as any)[modelName].count());
    console.log(`[Sync Dev->Prod] Production currently has ${processed} records in ${tableName}.`);
    
    let lastId = 0;
    if (processed > 0 && processed < totalRecords) {
      const lastItem = await withRetry(() => (prodPrisma as any)[modelName].findFirst({
        orderBy: { id: 'desc' }
      }));
      if (lastItem) lastId = lastItem.id;
      console.log(`[Sync Dev->Prod] Resuming ${tableName} from lastId: ${lastId}...`);
    } else if (processed >= totalRecords) {
      console.log(`[Sync Dev->Prod] ${tableName} is already fully synced (${processed}/${totalRecords}). Skipping.`);
      return;
    } else {
      console.log(`[Sync Dev->Prod] Clearing Production table for ${tableName}...`);
      await withRetry(() => (prodPrisma as any)[modelName].deleteMany());
      processed = 0;
    }

    while (processed < totalRecords) {
      let records: any[] = await withRetry(() => (devPrisma as any)[modelName].findMany({
        take: CHUNK_SIZE,
        where: lastId > 0 ? { id: { gt: lastId } } : undefined,
        orderBy: { id: 'asc' }
      }));

      if (records.length === 0) break;

      lastId = records[records.length - 1].id;

      await withRetry(() => (prodPrisma as any)[modelName].createMany({
        data: records,
        skipDuplicates: true
      }));

      processed += records.length;
      if (processed % 10000 === 0 || processed >= totalRecords) {
        console.log(`[Sync Dev->Prod] Inserted ~${processed}/${totalRecords} records into Production for ${tableName}.`);
      }

      await new Promise(r => setTimeout(r, 50));
    }

    console.log(`[Sync Dev->Prod] ✔ Successfully synced ${tableName} (${totalRecords} records).`);
  } catch (error: any) {
    console.error(`[Sync Dev->Prod] Error syncing table ${tableName}:`, error.message || error);
  }
}

async function syncSimpleTable(tableName: string, modelName: string) {
  try {
    console.log(`[Sync Dev->Prod] Processing ${tableName}...`);
    let records = await withRetry(() => (devPrisma as any)[modelName].findMany());
    console.log(`[Sync Dev->Prod] Fetched ${records.length} records from Development for ${tableName}.`);

    if (tableName === 'EpFeature') {
      records = records.map((r: any) => {
        const {
          tradabilityReasons,
          catalystReasons,
          priceAcceptanceReasons,
          participationReasons,
          contextReasons,
          ...rest
        } = r;
        return rest;
      });
    }

    await withRetry(() => (prodPrisma as any)[modelName].deleteMany());

    if (records.length > 0) {
      const CHUNK = 200;
      for (let i = 0; i < records.length; i += CHUNK) {
        const chunk = records.slice(i, i + CHUNK);
        await withRetry(() => (prodPrisma as any)[modelName].createMany({
          data: chunk,
          skipDuplicates: true
        }));
      }
    }
    console.log(`[Sync Dev->Prod] ✔ Successfully synced ${tableName}.`);
  } catch (error: any) {
    console.error(`[Sync Dev->Prod] Error syncing table ${tableName}:`, error.message || error);
  }
}

async function main() {
  console.log('====================================================');
  console.log('         MOMENTUMSCAN DEV -> PROD DB SYNC           ');
  console.log('====================================================');

  try {
    await prodPrisma.$executeRawUnsafe(`ALTER TABLE "EpFeature" ADD COLUMN IF NOT EXISTS "tradabilityReasons" TEXT[];`);
  } catch(e: any) {
    console.warn('[Sync Dev->Prod] Warning altering EpFeature:', e.message);
  }

  console.log('[Sync Dev->Prod] Clearing Production target tables...');
  try {
    await prodPrisma.watchlistItem.deleteMany();
    await prodPrisma.watchlistSection.deleteMany();
    await prodPrisma.epFeature.deleteMany();
    await prodPrisma.corporateEvent.deleteMany();
    await prodPrisma.dailyBar.deleteMany();
    await prodPrisma.fundamental.deleteMany();
    await prodPrisma.epWatchlist.deleteMany();
    await prodPrisma.breadthHistory.deleteMany();
    await prodPrisma.momentumScore.deleteMany();
    await prodPrisma.ipoMetricsCache.deleteMany();
    await prodPrisma.ipoListing.deleteMany();
    await prodPrisma.sugarBaby.deleteMany();
    await prodPrisma.sectorScore.deleteMany();
    console.log('[Sync Dev->Prod] All Production target tables cleared.');
  } catch (err: any) {
    console.warn('[Sync Dev->Prod] Warning clearing tables:', err.message);
  }

  // Sync in order
  await syncSimpleTable('WatchlistSection', 'watchlistSection');
  await syncSimpleTable('WatchlistItem', 'watchlistItem');
  await syncSimpleTable('EpFeature', 'epFeature');
  await syncSimpleTable('CorporateEvent', 'corporateEvent');
  await syncTableInChunks('DailyBar', 'dailyBar');
  await syncSimpleTable('Fundamental', 'fundamental');
  await syncSimpleTable('EpWatchlist', 'epWatchlist');
  await syncSimpleTable('BreadthHistory', 'breadthHistory');
  await syncTableInChunks('MomentumScore', 'momentumScore');
  await syncSimpleTable('IpoListing', 'ipoListing');
  await syncSimpleTable('IpoMetricsCache', 'ipoMetricsCache');
  await syncSimpleTable('SugarBaby', 'sugarBaby');
  await syncSimpleTable('SectorScore', 'sectorScore');

  console.log('====================================================');
  console.log('[Sync Dev->Prod] Database Synchronization Complete!');
  console.log('====================================================');
}

main()
  .catch((e) => {
    console.error('[Sync Dev->Prod] Fatal error:', e);
  })
  .finally(async () => {
    await devPrisma.$disconnect();
    await prodPrisma.$disconnect();
  });
