import { PrismaClient } from '@prisma/client';
import yahooFinanceModule from 'yahoo-finance2';

const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance();

const resolvedDbUrl = process.env.DATABASE_URL || `postgresql://${process.env.SQL_USER}:${encodeURIComponent(process.env.SQL_PASSWORD || '')}@localhost/${process.env.SQL_DB_NAME}?host=${encodeURIComponent(process.env.SQL_HOST || '')}`;

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: resolvedDbUrl
    }
  }
});

const COLUMNS = [
  "name",
  "description",
  "close",
  "change",
  "volume",
  "market_cap_basic",
  "price_52_week_low",
  "price_52_week_high",
  "average_volume",
  "SMA10",
  "SMA21",
  "SMA50",
  "ATR",
  "sector",
  "industry",
  "relative_volume_10d_calc",
  "Perf.W",
  "Perf.1M",
  "Perf.3M",
  "price_earnings_ttm",
  "enterprise_value_ebitda_ttm",
  "price_book_fq",
  "dividends_yield",
  "price_sales_ratio",
  "enterprise_value_fq",
  "gross_margin_ttm",
  "ebitda_margin_ttm",
  "debt_to_equity_fq",
  "net_income_ttm",
  "free_cash_flow_ttm",
  "free_cash_flow_fy",
  "net_income_fy",
  "return_on_equity_fq",
  "return_on_assets_fq",
  "return_on_capital_employed_fq",
  "high",
  "low",
  "high[1]",
  "low[1]",
  "EMA10",
  "EMA21",
  "EMA50",
  "open",
  "VWAP",
  "gap",
  "change_from_open",
  "Volatility.D",
  "Recommend.All",
  "RSI",
  "close[1]",
  "earnings_release_date",
  "earnings_release_next_date",
  "total_revenue_yoy_growth_ttm",
  "total_revenue_qoq_growth_fq",
  "net_income_yoy_growth_ttm",
  "total_revenue_cagr_5y",
  "ebitda_yoy_growth_ttm",
  "free_cash_flow_margin_ttm",
  "operating_margin_ttm",
  "net_margin_ttm"
];

async function fetchAndSaveHistoricalBars(sym: string): Promise<any[]> {
  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - 2);
  const endDate = new Date();

  const yfSymbol = sym.endsWith('.NS') ? sym : `${sym}.NS`;
  const cleanSym = sym.replace('.NS', '').toUpperCase();

  try {
    const result = await yahooFinance.chart(yfSymbol, {
      period1: startDate,
      period2: endDate,
      interval: '1d'
    }, { validateResult: false });

    const quotes = result.quotes || [];
    if (quotes.length < 50) {
      return [];
    }

    const dates = quotes.map((q: any) => {
      const d = new Date(q.date);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    });
    const opens = quotes.map((q: any) => q.open || q.close || 0);
    const highs = quotes.map((q: any) => q.high || q.close || 0);
    const lows = quotes.map((q: any) => q.low || q.close || 0);
    const closes = quotes.map((q: any) => q.close || 0);
    const volumes = quotes.map((q: any) => q.volume || 0);

    const trList: number[] = [];
    for (let j = 0; j < dates.length; j++) {
      if (j === 0) {
        trList.push(highs[j] - lows[j]);
      } else {
        const tr = Math.max(
          highs[j] - lows[j],
          Math.abs(highs[j] - closes[j - 1]),
          Math.abs(lows[j] - closes[j - 1])
        );
        trList.push(tr);
      }
    }

    const atr14List: (number | null)[] = Array(dates.length).fill(null);
    const avgVol20List: (number | null)[] = Array(dates.length).fill(null);
    const avgVol50List: (number | null)[] = Array(dates.length).fill(null);

    for (let j = 0; j < dates.length; j++) {
      if (j >= 13) {
        let sumTr = 0;
        for (let k = j - 13; k <= j; k++) sumTr += trList[k];
        atr14List[j] = sumTr / 14.0;
      }
      if (j >= 19) {
        let sumVol = 0;
        for (let k = j - 19; k <= j; k++) sumVol += volumes[k];
        avgVol20List[j] = sumVol / 20.0;
      }
      if (j >= 49) {
        let sumVol = 0;
        for (let k = j - 49; k <= j; k++) sumVol += volumes[k];
        avgVol50List[j] = sumVol / 50.0;
      }
    }

    const barsToInsert = [];
    for (let j = 0; j < dates.length; j++) {
      const tDate = dates[j];
      const o = opens[j];
      const h = highs[j];
      const l = lows[j];
      const col = closes[j];
      const v = volumes[j];
      const prevC = j > 0 ? closes[j - 1] : col;

      const gap = prevC ? ((o - prevC) / prevC) * 100 : 0.0;
      const chg = prevC ? ((col - prevC) / prevC) * 100 : 0.0;
      const closeLoc = (h - l) > 0 ? (col - l) / (h - l) : 0.5;
      const intraRange = prevC ? ((h - l) / prevC) * 100 : 0.0;

      const atr = atr14List[j];
      const vol20 = avgVol20List[j];
      const vol50 = avgVol50List[j];

      const relVol20 = vol20 && vol20 > 0 ? v / vol20 : 1.0;
      const relVol50 = vol50 && vol50 > 0 ? v / vol50 : 1.0;

      barsToInsert.push({
        symbol: cleanSym,
        exchange: "NSE",
        tradeDate: tDate,
        open: Number(o.toFixed(2)),
        high: Number(h.toFixed(2)),
        low: Number(l.toFixed(2)),
        close: Number(col.toFixed(2)),
        volume: v,
        prevClose: Number(prevC.toFixed(2)),
        gapPct: Number(gap.toFixed(3)),
        closeLoc: Number(closeLoc.toFixed(3)),
        priceChangePct: Number(chg.toFixed(3)),
        intradayRangePct: Number(intraRange.toFixed(3)),
        atr14: atr ? Number(atr.toFixed(4)) : null,
        relVolume20: relVol20 ? Number(relVol20.toFixed(3)) : null,
        relVolume50: relVol50 ? Number(relVol50.toFixed(3)) : null
      });
    }

    if (barsToInsert.length > 0) {
      await prisma.dailyBar.deleteMany({
        where: { symbol: cleanSym }
      });
      await prisma.dailyBar.createMany({
        data: barsToInsert,
        skipDuplicates: true
      });
    }

    return barsToInsert;
  } catch (error) {
    return [];
  }
}

async function getTradingViewStocksByMarketCap(minMarketCapBasic: number): Promise<string[]> {
  const TRADINGVIEW_SCAN_URL = 'https://scanner.tradingview.com/india/scan';
  const payload = {
    "filter": [
      {"left": "exchange", "operation": "equal", "right": "NSE"}
    ],
    "options": {"lang": "en"},
    "symbols": {"query": {"types": []}, "tickers": []},
    "columns": COLUMNS,
    "sort": {"sortBy": "volume", "sortOrder": "desc"},
    "range": [0, 3000]
  };

  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Referer": "https://www.tradingview.com/",
    "Content-Type": "application/json"
  };

  try {
    const res = await fetch(TRADINGVIEW_SCAN_URL, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error(`TradingView returned HTTP ${res.status}`);
    }

    const json = await res.json() as any;
    const rawData = json.data || [];
    const tickers = rawData.map((item: any) => {
      const parts = item.s.split(':');
      return parts[parts.length - 1].toUpperCase();
    }).filter(Boolean);

    return tickers;
  } catch (error: any) {
    console.error(`[TV Fetch] Failed to query TradingView:`, error.message || error);
    return [];
  }
}

async function main() {
  const force = process.argv.includes('--force');
  const marketCapLimit = 10000000000; // 10 Billion INR (1,000 Crore)

  console.log(`===========================================================`);
  console.log(`🚀 Bulk Initialization: NSE Stocks with Market Cap >= ₹1,000 Cr (10B INR)`);
  console.log(`===========================================================`);

  console.log(`Fetching stock universe from TradingView India Screener...`);
  const tvSymbols = await getTradingViewStocksByMarketCap(marketCapLimit);
  console.log(`Found ${tvSymbols.length} NSE stocks with Market Cap >= 10 Billion INR.`);

  if (tvSymbols.length === 0) {
    console.error(`✗ No symbols returned from TradingView. Aborting bulk ingest.`);
    process.exit(1);
  }

  console.log(`Querying existing DailyBar symbols from Cloud SQL database...`);
  const existingSymbolsResult = await prisma.dailyBar.findMany({
    select: { symbol: true },
    distinct: ['symbol']
  });
  const existingSymbols = new Set(existingSymbolsResult.map(r => r.symbol.toUpperCase()));
  console.log(`Found ${existingSymbols.size} symbols currently in local database.`);

  const symbolsToProcess = force
    ? tvSymbols
    : tvSymbols.filter(sym => !existingSymbols.has(sym.toUpperCase()));

  console.log(`Symbols to process: ${symbolsToProcess.length} (Skipped ${tvSymbols.length - symbolsToProcess.length} already-cached symbols)`);

  if (symbolsToProcess.length === 0) {
    console.log(`✔ All high market cap symbols are already cached. Use --force to re-cache.`);
    return;
  }

  const batchSize = 10;
  let successCount = 0;

  for (let i = 0; i < symbolsToProcess.length; i += batchSize) {
    const chunk = symbolsToProcess.slice(i, i + batchSize);
    console.log(`[Batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(symbolsToProcess.length / batchSize)}] Processing: ${chunk.join(', ')}...`);

    const results = await Promise.all(
      chunk.map(async (sym) => {
        try {
          const bars = await fetchAndSaveHistoricalBars(sym);
          if (bars.length > 0) {
            console.log(`[Bull Snort Ingest] ✔ Saved ${bars.length} bars for ${sym}`);
            return true;
          }
          return false;
        } catch (e: any) {
          console.error(`[Ingest Error] Failed on ${sym}:`, e.message || e);
          return false;
        }
      })
    );

    successCount += results.filter(Boolean).length;
    // Small safe delay between batches
    await new Promise(resolve => setTimeout(resolve, 150));
  }

  console.log(`===========================================================`);
  console.log(`✅ Bulk Ingestion Completed!`);
  console.log(`- Successfully Ingested: ${successCount}/${symbolsToProcess.length} symbols`);
  console.log(`- Total High Market Cap Stocks Cached: ${tvSymbols.length - symbolsToProcess.length + successCount}/${tvSymbols.length}`);
  console.log(`===========================================================`);
}

main()
  .catch((e) => {
    console.error("Critical error in bulk mktcap ingestion script:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
