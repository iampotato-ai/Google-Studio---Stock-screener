import { PrismaClient } from '@prisma/client';

const host = process.env.SQL_HOST || '';
const user = process.env.SQL_USER || '';
const password = process.env.SQL_PASSWORD || '';
const hostParam = host ? `?host=${host}` : '';

const prodUrl = `postgresql://${user}:${encodeURIComponent(password)}@localhost/cloud_sql_production_database${hostParam}`;
const devUrl = `postgresql://${user}:${encodeURIComponent(password)}@localhost/cloud_sql_development_database${hostParam}`;

console.log('[Sync Script] Connecting to production and development databases...');

const prodPrisma = new PrismaClient({
  datasources: { db: { url: prodUrl } }
});

const devPrisma = new PrismaClient({
  datasources: { db: { url: devUrl } }
});

async function syncTable(tableName: string, modelName: string) {
  try {
    console.log(`[Sync] Syncing table: ${tableName}...`);
    // 1. Fetch from production
    const records = await (prodPrisma as any)[modelName].findMany();
    console.log(`[Sync] Fetched ${records.length} records from production for ${tableName}.`);

    // 2. Clear development
    await (devPrisma as any)[modelName].deleteMany();
    console.log(`[Sync] Cleared development table for ${tableName}.`);

    // 3. Insert into development
    if (records.length > 0) {
      await (devPrisma as any)[modelName].createMany({
        data: records,
        skipDuplicates: true
      });
      console.log(`[Sync] Successfully inserted ${records.length} records into development for ${tableName}.`);
    }
  } catch (error: any) {
    console.error(`[Sync] Error syncing table ${tableName}:`, error.message || error);
  }
}

async function main() {
  console.log('====================================================');
  console.log('           MOMENTUMSCAN DB SYNC UTILITY             ');
  console.log('====================================================');

  // Order of deletion (dependent tables first to avoid FK constraints)
  console.log('[Sync] Clearing old development records...');
  
  try {
    await devPrisma.watchlistItem.deleteMany();
    await devPrisma.watchlistSection.deleteMany();
    await devPrisma.epFeature.deleteMany();
    await devPrisma.corporateEvent.deleteMany();
    await devPrisma.dailyBar.deleteMany();
    await devPrisma.fundamental.deleteMany();
    await devPrisma.epWatchlist.deleteMany();
    await devPrisma.breadthHistory.deleteMany();
    await devPrisma.momentumScore.deleteMany();
    await devPrisma.ipoMetricsCache.deleteMany();
    await devPrisma.ipoListing.deleteMany();
    await devPrisma.sugarBaby.deleteMany();
    await devPrisma.sectorScore.deleteMany();
    console.log('[Sync] All development target tables cleared successfully.');
  } catch (err: any) {
    console.warn('[Sync] Warning during initial tables clear:', err.message);
  }

  // Sync in correct hierarchical order
  await syncTable('WatchlistSection', 'watchlistSection');
  await syncTable('WatchlistItem', 'watchlistItem');
  await syncTable('EpFeature', 'epFeature');
  await syncTable('CorporateEvent', 'corporateEvent');
  await syncTable('DailyBar', 'dailyBar');
  await syncTable('Fundamental', 'fundamental');
  await syncTable('EpWatchlist', 'epWatchlist');
  await syncTable('BreadthHistory', 'breadthHistory');
  await syncTable('MomentumScore', 'momentumScore');
  await syncTable('IpoListing', 'ipoListing');
  await syncTable('IpoMetricsCache', 'ipoMetricsCache');
  await syncTable('SugarBaby', 'sugarBaby');
  await syncTable('SectorScore', 'sectorScore');

  console.log('====================================================');
  console.log('[Sync] Database Synchronization Complete!');
  console.log('====================================================');
}

main()
  .catch((e) => {
    console.error('[Sync] Fatal error in sync process:', e);
  })
  .finally(async () => {
    await prodPrisma.$disconnect();
    await devPrisma.$disconnect();
  });
