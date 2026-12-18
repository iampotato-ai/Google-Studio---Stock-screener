import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';

const csvData = `Date,Ticker,Setup,Entry Price,Stop Loss,Current/Exit Price,Target 1,Target 2,Target 3,Quantity,Risk Amount,Status,PnL,R-Achieved,Notes
2026-08-13,MBAPL,Pullback to MA,163.52,155,164.73,176.3,180.56,189.08,400,5000,open,484.00,0.14,
2026-08-10,LCL,Breakout ready,525.41,490,542,578.525,596.23,631.64,190,6727.9,manual-exit,3152.10,0.47,
2026-07-24,ACE,Breakout ready,1040,960,1039.4,1160,1200,1280,100,8000,ACTIVE,-60.00,-0.01,
2026-07-17,AEGISVOPAK,Pullback to MA,272.9,263,280.65,287.75,292.7,302.6,260,2574,manual-exit,2015.00,0.78,
2026-07-02,ARE&M,BULL SNORT,866.45,820,872.9,936.125,959.35,1005.8,59,2500,ACTIVE,380.55,0.14,
2026-07-02,EMMVEE,Breakout ready,364.2,344,331,394.5,404.6,424.8,415,8383,ACTIVE,-13778.00,-1.64,
2026-06-25,KISSHT,Pullback to MA,290.18,280,307,305.45,310.54,320.72,400,4072,CLOSED,6728.00,1.65,
2026-06-24,KRISHANA,Breakout ready,142.32,132,152,157.8,162.96,173.28,710,7327.2,CLOSED,6872.80,0.94,
2026-06-24,OFSS,Pullback to MA,10043,9500,10522,10857.5,11129,11672,10,5430,CLOSED,4790.00,0.88,
2026-06-22,SILVERTUC,Pullback to MA,194.99,180,186.88,217.475,224.97,239.96,625,9368.75,CLOSED,-5068.75,-0.54,5% circuit stop
2026-06-19,CEIGALL,Breakout ready,378.82,344,337.1,431.05,448.46,483.28,264,9192.48,ACTIVE,-11014.08,-1.20,
2026-06-18,ABSLAMC,Breakout ready,1134,1090,1180,1200,1222,1266,100,4400,CLOSED,4600.00,1.05,
2026-06-16,PREMEEXPLN,Breakout ready,732.82,687,764,801.55,824.46,870.28,154,7056.28,CLOSED,4801.72,0.68,
2026-06-11,WOCKPHARMA,Pullback to MA,1932.71,1821,1940,2100.275,2156.13,2267.84,58,6479.18,CLOSED,422.82,0.07,
2026-06-08,GLAND,Pullback to MA,2290,2199,2314.52,2426.5,2472,2563,40,3640,CLOSED,980.80,0.27,
2026-05-27,NETWEB,Breakout ready,3971.5,3853,4665,4149.25,4208.5,4327,24,2844,CLOSED,16644.00,5.85,`;

const rawDbUrl = process.env.DATABASE_URL || 
  ((process.env.SQL_HOST || process.env.SQL_USER)
    ? `postgresql://${process.env.SQL_USER || 'ai_studio_app_user'}:${encodeURIComponent(process.env.SQL_PASSWORD || '')}@localhost/${process.env.SQL_DB_NAME || 'cloud_sql_development_database'}?host=${encodeURIComponent(process.env.SQL_HOST || '')}&connection_limit=15&pool_timeout=30`
    : 'file:./dev.db');

process.env.DATABASE_URL = rawDbUrl;

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: rawDbUrl
    }
  }
});

async function main() {
  console.log('Starting trade import script...');

  const lines = csvData.trim().split('\n');
  const headers = lines[0].split(',');
  const rows = lines.slice(1);

  console.log(`Found ${rows.length} rows of trade data to import.`);

  // Verify sec-main watchlist section exists
  const sectionId = 'sec-main';
  const section = await prisma.watchlistSection.findUnique({
    where: { id: sectionId },
    include: { items: true },
  });

  if (!section) {
    console.log(`Watchlist section "${sectionId}" not found. Creating it...`);
    await prisma.watchlistSection.create({
      data: { id: sectionId, name: 'Main Watchlist', position: 0 },
    });
  }

  // Get current watchlist items to prevent duplicates
  const existingWatchlistItems = await prisma.watchlistItem.findMany({
    where: { sectionId },
  });
  const existingTickers = new Set(existingWatchlistItems.map(item => item.ticker.toUpperCase()));
  let nextWatchlistPosition = existingWatchlistItems.length;

  let journalInserted = 0;
  let watchlistAdded = 0;

  for (const rowText of rows) {
    if (!rowText.trim()) continue;

    // Use simple comma splitting since there are no commas in quotes in our CSV
    const cols = rowText.split(',');
    
    const date = cols[0].trim();
    const ticker = cols[1].trim().toUpperCase();
    const setup = cols[2].trim();
    const entryPrice = parseFloat(cols[3]) || 0;
    const stopLoss = parseFloat(cols[4]) || 0;
    const currentOrExitPrice = parseFloat(cols[5]) || 0;
    const target1 = parseFloat(cols[6]) || 0;
    const target2 = parseFloat(cols[7]) || 0;
    const target3 = parseFloat(cols[8]) || 0;
    const quantity = parseInt(cols[9]) || 0;
    const riskAmount = parseFloat(cols[10]) || 0;
    const csvStatus = cols[11].trim().toLowerCase();
    const pnl = parseFloat(cols[12]) || 0;
    const rAchieved = parseFloat(cols[13]) || 0;
    const notes = cols[14] ? cols[14].trim() : '';

    const dbStatus = (csvStatus === 'open' || csvStatus === 'active') ? 'ACTIVE' : 'CLOSED';

    // Generate unique ID for Trade Journal entry
    const journalId = randomUUID();

    // Insert into Trade Journal
    await prisma.tradeJournal.create({
      data: {
        id: journalId,
        ticker,
        name: `${ticker} Trade`,
        date,
        setupLabel: setup,
        swingband: 'LOCAL_IMPORT',
        entry: entryPrice,
        stop: stopLoss,
        target1,
        target2,
        target3,
        riskAmount,
        qty: quantity,
        status: dbStatus,
        exitPrice: currentOrExitPrice,
        exitDate: dbStatus === 'CLOSED' ? date : null,
        pnl,
        rAchieved,
        notes: notes || null,
      }
    });
    journalInserted++;

    // Add ticker to watchlist if not already exists
    if (!existingTickers.has(ticker)) {
      await prisma.watchlistItem.create({
        data: {
          sectionId,
          ticker,
          position: nextWatchlistPosition++,
        }
      });
      existingTickers.add(ticker);
      watchlistAdded++;
    }
  }

  console.log(`SUCCESS: Imported ${journalInserted} Trade Journal entries!`);
  console.log(`SUCCESS: Added ${watchlistAdded} new tickers to "Main Watchlist"!`);
}

main()
  .catch(e => {
    console.error('Import failed with error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
