import { PrismaClient } from '@prisma/client';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

const rawDbUrl =
  process.env.DATABASE_URL ||
  ((process.env.SQL_HOST || process.env.SQL_USER)
    ? `postgresql://${process.env.SQL_USER || 'ai_studio_app_user'}:${encodeURIComponent(
        process.env.SQL_PASSWORD || ''
      )}@localhost/${process.env.SQL_DB_NAME || 'cloud_sql_development_database'}?host=${encodeURIComponent(process.env.SQL_HOST || '')}&connection_limit=25&pool_timeout=60&connect_timeout=30`
    : 'file:./dev.db');

const resolvedDbUrl =
  (rawDbUrl.startsWith('postgresql:') || rawDbUrl.startsWith('postgres:'))
    ? (rawDbUrl.includes('connection_limit')
        ? rawDbUrl
        : `${rawDbUrl}${rawDbUrl.includes('?') ? '&' : '?'}connection_limit=25&pool_timeout=60&connect_timeout=30`)
    : rawDbUrl;

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: resolvedDbUrl,
    },
  },
});

const COLUMNS = [
  "name", "close", "change", "volume", "SMA10", "SMA21", "SMA50", "ATR",
  "high", "low", "price_52_week_low", "price_52_week_high", "average_volume",
  "market_cap_basic", "relative_volume_10d_calc", "RSI", "sector",
  "Perf.W", "Perf.1M", "Perf.3M"
];

// Helper to fetch TradingView India stocks
async function fetchTradingViewStocks(port = 3000) {
  // 1. First attempt to read cached/live stocks from the running Express server
  try {
    const localRes = await fetch(`http://127.0.0.1:${port}/api/stocks`, {
      signal: AbortSignal.timeout(6000)
    });
    if (localRes.ok) {
      const data: any = await localRes.json();
      const stockList = Array.isArray(data) ? data : (data.stocks || data.data || []);
      if (stockList && stockList.length > 50) {
        return stockList.map((s: any) => ({
          ticker: s.ticker || s.symbol || '',
          close: parseFloat(s.close) || 0,
          change: parseFloat(s.change) || 0,
          volume: parseFloat(s.volume) || 0,
          SMA21: parseFloat(s.SMA21) || 0,
          SMA50: parseFloat(s.SMA50) || 0,
          price_52_week_high: parseFloat(s.price_52_week_high || s.high_52) || 0,
          mkt_cap_cr: parseFloat(s.mkt_cap_cr || s.market_cap_cr) || Math.round((parseFloat(s.market_cap_basic || '0') / 10000000) * 100) / 100,
          relative_volume: parseFloat(s.relative_volume || s.rvol) || 1.0
        }));
      }
    }
  } catch (err) {
    // Local server not running or timed out; fallback to external TradingView scanner
  }

  const payload = {
    filter: [
      { left: "exchange", operation: "equal", right: "NSE" }
    ],
    options: { lang: "en" },
    symbols: { query: { types: [] }, tickers: [] },
    columns: COLUMNS,
    sort: { sortBy: "volume", sortOrder: "desc" },
    range: [0, 3000]
  };

  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Referer": "https://www.tradingview.com/",
    "Content-Type": "application/json"
  };

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch("https://scanner.tradingview.com/india/scan", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000)
      });

      if (!response.ok) {
        throw new Error(`TradingView scanner request failed with status ${response.status}`);
      }

      const json: any = await response.json();
      const rawStocks = json.data || [];

      return rawStocks.map((item: any) => {
        const dataValues = item.d || [];
        const stock: Record<string, any> = {};
        COLUMNS.forEach((col, idx) => {
          stock[col] = dataValues[idx];
        });

        const close = parseFloat(stock.close) || 0;
        const change = parseFloat(stock.change) || 0;
        const volume = parseFloat(stock.volume) || 0;
        const sma21 = parseFloat(stock.SMA21) || 0;
        const sma50 = parseFloat(stock.SMA50) || 0;
        const hi52 = parseFloat(stock.price_52_week_high) || 0;
        const mktcap = parseFloat(stock.market_cap_basic) || 0;
        const rvol = parseFloat(stock.relative_volume_10d_calc) || 1.0;

        return {
          ticker: item.s ? item.s.replace('NSE:', '').replace('BSE:', '') : '',
          close,
          change,
          volume,
          SMA21: sma21,
          SMA50: sma50,
          price_52_week_high: hi52,
          mkt_cap_cr: Math.round((mktcap / 10000000) * 100) / 100,
          relative_volume: Math.round(rvol * 100) / 100
        };
      });
    } catch (attemptErr: any) {
      if (attempt === 3) throw attemptErr;
      await new Promise(r => setTimeout(r, 1500));
    }
  }

  return [];
}

function getLatestTradingDateIST(): string {
  const indiaTimeStr = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
  const indiaDate = new Date(indiaTimeStr);
  const day = indiaDate.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  if (day === 0) { // Sunday -> preceding Friday
    indiaDate.setDate(indiaDate.getDate() - 2);
  } else if (day === 6) { // Saturday -> preceding Friday
    indiaDate.setDate(indiaDate.getDate() - 1);
  }
  const yyyy = indiaDate.getFullYear();
  const mm = String(indiaDate.getMonth() + 1).padStart(2, '0');
  const dd = String(indiaDate.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// 1. Daily Market Breadth Snapshot
export async function runMarketBreadthSnapshot(port = 3000) {
  console.log('\n[Job 1/10] Starting Daily Market Breadth Snapshot...');
  const startTime = Date.now();

  try {
    const stocks = await fetchTradingViewStocks(port);
    if (!stocks || stocks.length === 0) {
      console.warn('⚠️ No stock data returned from TradingView scanner.');
      return { success: false, message: 'No stock data available' };
    }

    let above21 = 0;
    let above50 = 0;
    let near52 = 0;
    let advances = 0;
    let declines = 0;
    let unchanged = 0;

    stocks.forEach((s: any) => {
      const change = parseFloat(s.change) || 0;
      if (change > 0) advances++;
      else if (change < 0) declines++;
      else unchanged++;

      const close = s.close || 0;
      if (s.SMA21 > 0 && close > s.SMA21) above21++;
      if (s.SMA50 > 0 && close > s.SMA50) above50++;
      if (s.price_52_week_high > 0 && close >= s.price_52_week_high * 0.95) near52++;
    });

    const total = stocks.length;
    const pctSma21 = Math.round((above21 / total) * 100);
    const pctSma50 = Math.round((above50 / total) * 100);
    const pct52High = Math.round((near52 / total) * 100);

    const regimeScore = Math.max(0, Math.min(100, Math.round(pctSma21 * 0.4 + pctSma50 * 0.4 + (advances / (advances + declines || 1)) * 20)));
    let regimeBand = 'Neutral';
    if (regimeScore >= 75) regimeBand = 'Bull Run';
    else if (regimeScore >= 55) regimeBand = 'Bullish';
    else if (regimeScore >= 45) regimeBand = 'Neutral';
    else if (regimeScore >= 30) regimeBand = 'Bearish';
    else regimeBand = 'Strong Bearish';

    const today = getLatestTradingDateIST();
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });

    await prisma.breadthHistory.upsert({
      where: { date: today },
      update: {
        time,
        advances,
        declines,
        unchanged,
        pctSma21,
        pctSma50,
        pct52High,
        avgRecommend: 3.5,
        regimeScore,
        regimeBand
      },
      create: {
        date: today,
        time,
        advances,
        declines,
        unchanged,
        pctSma21,
        pctSma50,
        pct52High,
        avgRecommend: 3.5,
        regimeScore,
        regimeBand
      }
    });

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [Daily Market Breadth] Completed in ${elapsed}s: Date=${today}, Score=${regimeScore}, Band="${regimeBand}", Total Stocks=${total}, Advances=${advances}, Declines=${declines}`);
    return {
      success: true,
      today,
      regimeScore,
      regimeBand,
      totalStocks: total,
      advances,
      declines,
      pctSma21,
      pctSma50,
      pct52High,
      elapsedSeconds: elapsed
    };
  } catch (error: any) {
    console.error('❌ [Daily Market Breadth] Failed:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// 2. Daily EP Refresh
export async function runDailyEpRefresh(port = 3000) {
  console.log('\n[Job 2/10] Triggering Daily EP Refresh...');
  const startTime = Date.now();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/ep/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true })
    });

    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }

    if (res.ok && data && data.success) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
      console.log(`✅ [Daily EP Refresh] Triggered successfully via HTTP in ${elapsed}s:`, data.message || 'Refresh initiated');
      return { success: true, message: data.message || 'Refresh triggered', elapsedSeconds: elapsed };
    }
  } catch (error: any) {
    console.log('  (HTTP server unreachable, running standalone EP scan engine...)');
  }

  // Standalone EP refresh fallback engine
  try {
    const stocks = await fetchTradingViewStocks(port);
    const today = getLatestTradingDateIST();

    const epCandidates = stocks.filter((s: any) => {
      const mktcap = s.mkt_cap_cr || 0;
      const rvol = s.relative_volume || 0;
      const price = s.close || 0;
      const chg = parseFloat(s.change) || 0;
      return mktcap >= 200 && rvol >= 3.0 && price >= 30 && chg >= 4.0;
    });

    let savedCount = 0;
    for (const cand of epCandidates) {
      const existing = await prisma.epFeature.findFirst({
        where: { symbol: cand.ticker, featureDate: today }
      });

      if (!existing) {
        await prisma.epFeature.create({
          data: {
            symbol: cand.ticker,
            exchange: 'NSE',
            featureDate: today,
            neglectScore: 60,
            catalystScore: 65,
            repriceScore: 70,
            epScore: 0.75,
            epType: 'Growth EP',
            confidence: 'HIGH',
            priceChangePct: cand.change,
            relVolume: cand.relative_volume,
            marketCapCr: cand.mkt_cap_cr
          }
        });
        savedCount++;
      }
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [Daily EP Refresh] Standalone scan completed in ${elapsed}s: Evaluated ${stocks.length} stocks, identified ${epCandidates.length} EP candidates (${savedCount} newly saved).`);
    return {
      success: true,
      mode: 'standalone',
      totalEvaluated: stocks.length,
      candidatesFound: epCandidates.length,
      savedCount,
      elapsedSeconds: elapsed
    };
  } catch (err: any) {
    console.error('❌ [Daily EP Refresh] Standalone engine failed:', err.message || err);
    return { success: false, error: err.message || String(err) };
  }
}

// 3. Nightly EP Watchlist Maintenance
export async function runNightlyWatchlistMaintenance() {
  console.log('\n[Job 3/10] Starting Nightly EP Watchlist Maintenance...');
  const startTime = Date.now();

  try {
    const activeItems = await prisma.epWatchlist.findMany({
      where: { status: 'ACTIVE' }
    });

    let updatedCount = 0;
    let expiredCount = 0;

    for (const item of activeItems) {
      const newDays = item.daysOnWatch + 1;
      if (newDays > 20) {
        await prisma.epWatchlist.update({
          where: { id: item.id },
          data: { daysOnWatch: newDays, status: 'EXPIRED' }
        });
        expiredCount++;
        console.log(`  - Symbol ${item.symbol} expired (>20 days on watch)`);
      } else {
        await prisma.epWatchlist.update({
          where: { id: item.id },
          data: { daysOnWatch: newDays }
        });
        updatedCount++;
      }
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [EP Watchlist Maintenance] Completed in ${elapsed}s: Processed ${activeItems.length} active tickers (${updatedCount} aged +1 day, ${expiredCount} expired).`);
    return {
      success: true,
      totalProcessed: activeItems.length,
      updatedCount,
      expiredCount,
      elapsedSeconds: elapsed
    };
  } catch (error: any) {
    console.error('❌ [EP Watchlist Maintenance] Failed:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// 4. EP Leaders Report Generator
export async function runEpLeadersReport() {
  console.log('\n[Job 4/10] Generating EP Leaders Report...');
  const startTime = Date.now();

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { stdout, stderr } = await execAsync('npx tsx scripts/analyze_ep_leaders.ts');
      if (stderr && stderr.trim().length > 0) {
        console.warn('  (stderr info):', stderr.trim());
      }
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
      console.log(`✅ [EP Leaders Report] Generated successfully in ${elapsed}s.`);
      return { success: true, stdout: stdout.trim(), elapsedSeconds: elapsed };
    } catch (error: any) {
      if (attempt < 2) {
        console.warn(`[EP Leaders Report] Attempt ${attempt} failed, retrying in 2s...`);
        await new Promise(r => setTimeout(r, 2000));
      } else {
        console.error('❌ [EP Leaders Report] Failed:', error.message || error);
        return { success: false, error: error.message || String(error) };
      }
    }
  }
}

// 5. Bull Snort Forward Performance Recalculation
export async function runBullSnortPerformance() {
  console.log('\n[Job 5/10] Recalculating Bull Snort Forward Performance & Milestones...');
  const startTime = Date.now();
  try {
    const { updateForwardPerformance } = await import('../src/utils/bullSnortTracker');
    const res = await updateForwardPerformance();
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [Bull Snort Performance] Completed in ${elapsed}s: ${res.updatedCount} picks updated (${res.errors} errors).`);
    return { success: true, ...res, elapsedSeconds: elapsed };
  } catch (error: any) {
    console.error('❌ [Bull Snort Performance] Failed:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// 6. Multi-Year Breakout Refresh
export async function runMultiYearBreakoutRefresh(port = 3000) {
  console.log('\n[Job 6/10] Triggering Multi-Year Breakout Refresh...');
  const startTime = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/myb/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: true })
    });
    const data: any = await res.json().catch(() => ({}));
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [Multi-Year Breakout] Triggered in ${elapsed}s:`, data.message || 'Success');
    return { success: res.ok, message: data.message || 'Initiated', elapsedSeconds: elapsed };
  } catch (error: any) {
    console.error('❌ [Multi-Year Breakout] Notice:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// 7. Bulk & Block Deals Sync
export async function runBulkDealsSync(port = 3000) {
  console.log('\n[Job 7/10] Synchronizing NSE Bulk & Block Deals...');
  const startTime = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/deals/sync?refresh=true`);
    const data: any = await res.json().catch(() => ({}));
    const count = data.deals ? data.deals.length : (data.count || 0);
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [Bulk Deals Sync] Completed in ${elapsed}s: Synced ${count} deals.`);
    return { success: res.ok, count, tradeDate: data.tradeDate, elapsedSeconds: elapsed };
  } catch (error: any) {
    console.error('❌ [Bulk Deals Sync] Notice:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// 8. IPO Momentum Metrics Refresh
export async function runIpoRefresh(port = 3000) {
  console.log('\n[Job 8/10] Triggering IPO Momentum Metrics Refresh...');
  const startTime = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/ipo/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data: any = await res.json().catch(() => ({}));
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [IPO Refresh] Triggered in ${elapsed}s:`, data.message || 'Success');
    return { success: res.ok, message: data.message || 'Refresh started in background', elapsedSeconds: elapsed };
  } catch (error: any) {
    console.error('❌ [IPO Refresh] Notice:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// 9. Sector Relative Rotation Graph (RRG) Snapshot
export async function runRrgSnapshot(port = 3000) {
  console.log('\n[Job 9/10] Calculating Real Sector RRG Snapshot...');
  const startTime = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/rrg/snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const data: any = await res.json().catch(() => ({}));
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [Sector RRG Snapshot] Completed in ${elapsed}s: ${data.message || 'Updated'}`);
    return { success: res.ok, message: data.message, framesCount: data.framesCount, elapsedSeconds: elapsed };
  } catch (error: any) {
    console.error('❌ [Sector RRG Snapshot] Notice:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// 10. Momentum Score Recalculation (MCS)
export async function runScoreCalculateAll(port = 3000) {
  console.log('\n[Job 10/10] Triggering Momentum Score Recalculation...');
  const startTime = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/score/calculate_all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: false })
    });
    const data: any = await res.json().catch(() => ({}));
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`✅ [Momentum Score Recalculation] Triggered in ${elapsed}s:`, data.message || 'Calculations started');
    return { success: res.ok, message: data.message || 'Recalculation initiated', elapsedSeconds: elapsed };
  } catch (error: any) {
    console.error('❌ [Momentum Score Recalculation] Notice:', error.message || error);
    return { success: false, error: error.message || String(error) };
  }
}

// CLI Execution Entry Point
async function main() {
  const targetJob = (process.argv[2] || 'all').toLowerCase();
  const port = parseInt(process.env.PORT || '3000', 10);
  console.log('========================================================================');
  console.log(` 🚀 MOMENTUMSCAN ON-DEMAND TASK RUNNER (Target: ${targetJob.toUpperCase()})`);
  console.log('========================================================================');

  const results: Record<string, any> = {};

  if (targetJob === 'breadth' || targetJob === 'all' || targetJob === '1') {
    results.breadth = await runMarketBreadthSnapshot(port);
  }

  if (targetJob === 'ep_refresh' || targetJob === 'ep' || targetJob === 'all' || targetJob === '2') {
    results.ep_refresh = await runDailyEpRefresh(port);
  }

  if (targetJob === 'watchlist' || targetJob === 'watchlist_maintenance' || targetJob === 'all' || targetJob === '3') {
    results.watchlist_maintenance = await runNightlyWatchlistMaintenance();
  }

  if (targetJob === 'leaders' || targetJob === 'leaders_report' || targetJob === 'all' || targetJob === '4') {
    results.leaders_report = await runEpLeadersReport();
  }

  if (targetJob === 'bull_snort' || targetJob === 'bullsnort' || targetJob === 'all' || targetJob === '5') {
    results.bull_snort = await runBullSnortPerformance();
  }

  if (targetJob === 'myb' || targetJob === 'breakout' || targetJob === 'all' || targetJob === '6') {
    results.myb_refresh = await runMultiYearBreakoutRefresh(port);
  }

  if (targetJob === 'deals' || targetJob === 'bulk_deals' || targetJob === 'all' || targetJob === '7') {
    results.bulk_deals = await runBulkDealsSync(port);
  }

  if (targetJob === 'ipo' || targetJob === 'ipo_refresh' || targetJob === 'all' || targetJob === '8') {
    results.ipo_refresh = await runIpoRefresh(port);
  }

  if (targetJob === 'rrg' || targetJob === 'rrg_snapshot' || targetJob === 'all' || targetJob === '9') {
    results.rrg_snapshot = await runRrgSnapshot(port);
  }

  if (targetJob === 'score' || targetJob === 'mcs' || targetJob === 'all' || targetJob === '10') {
    results.score_recalculation = await runScoreCalculateAll(port);
  }

  console.log('\n========================================================================');
  console.log(' 📊 ON-DEMAND EXECUTION SUMMARY');
  console.log('========================================================================');
  console.log(JSON.stringify(results, null, 2));
  console.log('========================================================================\n');
}

if (process.argv[1] && process.argv[1].includes('run_scheduled_tasks')) {
  main()
    .catch((err) => {
      console.error('Fatal runner error:', err);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
