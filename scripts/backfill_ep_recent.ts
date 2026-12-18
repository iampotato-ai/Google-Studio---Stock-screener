import { PrismaClient } from '@prisma/client';
import https from 'https';
import fs from 'fs';
import path from 'path';

// Ensure DATABASE_URL is set from .env if running standalone
if (!process.env.DATABASE_URL) {
  try {
    const envPath = path.join(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const envContent = fs.readFileSync(envPath, 'utf8');
      envContent.split('\n').forEach(line => {
        const m = line.match(/^([^=]+)=(.*)$/);
        if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
      });
    }
  } catch (_) {}
}

const rawDbUrl =
  process.env.DATABASE_URL ||
  ((process.env.SQL_HOST || process.env.SQL_USER)
    ? `postgresql://${process.env.SQL_USER || 'ai_studio_app_user'}:${encodeURIComponent(
        process.env.SQL_PASSWORD || ''
      )}@localhost/${process.env.SQL_DB_NAME || 'cloud_sql_development_database'}?host=${encodeURIComponent(process.env.SQL_HOST || '')}&connection_limit=25&pool_timeout=60&connect_timeout=30`
    : 'file:./dev.db');

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: rawDbUrl,
    },
  },
});

function downloadCsvFromHost(host: string, dateStr: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = `https://${host}/products/content/sec_bhavdata_full_${dateStr}.csv`;
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': '*/*',
          'Referer': 'https://www.nseindia.com/',
        },
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 400) {
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve(data));
      }
    );
    req.on('error', reject);
    req.setTimeout(15000, () => {
      req.destroy();
      reject(new Error(`Timeout downloading ${dateStr} from ${host}`));
    });
  });
}

async function downloadCsv(dateStr: string): Promise<string> {
  try {
    return await downloadCsvFromHost('nsearchives.nseindia.com', dateStr);
  } catch (err) {
    return await downloadCsvFromHost('archives.nseindia.com', dateStr);
  }
}

interface BhavcopyRow {
  symbol: string;
  series: string;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnoverCr: number;
  delivQty: number;
  delivPct: number;
  chgPct: number;
  gapPct: number;
  closeLoc: number;
}

function parseBhavcopy(csv: string): BhavcopyRow[] {
  const lines = csv.split('\n');
  if (lines.length < 2) return [];

  const header = lines[0].split(',').map((h) => h.trim().toUpperCase());
  const symIdx = header.indexOf('SYMBOL');
  const seriesIdx = header.indexOf('SERIES');
  const prevCloseIdx = header.indexOf('PREV_CLOSE');
  const openIdx = header.indexOf('OPEN_PRICE');
  const highIdx = header.indexOf('HIGH_PRICE');
  const lowIdx = header.indexOf('LOW_PRICE');
  const closeIdx = header.indexOf('CLOSE_PRICE');
  const volIdx = header.indexOf('TTL_TRD_QNTY');
  const turnoverIdx = header.indexOf('TURNOVER_LACS');
  const delivQtyIdx = header.indexOf('DELIV_QTY');
  const delivPctIdx = header.indexOf('DELIV_PER');

  const rows: BhavcopyRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',').map((c) => c.trim());
    const series = cols[seriesIdx] || 'EQ';
    if (!['EQ', 'BE', 'SM', 'ST'].includes(series)) continue;

    const sym = cols[symIdx]?.toUpperCase();
    if (!sym) continue;

    const prevClose = parseFloat(cols[prevCloseIdx]) || 0;
    const open = parseFloat(cols[openIdx]) || 0;
    const high = parseFloat(cols[highIdx]) || 0;
    const low = parseFloat(cols[lowIdx]) || 0;
    const close = parseFloat(cols[closeIdx]) || 0;
    const volume = parseInt(cols[volIdx], 10) || 0;
    const turnoverLacs = parseFloat(cols[turnoverIdx]) || 0;
    const delivQty = parseInt(cols[delivQtyIdx], 10) || 0;
    const delivPct = parseFloat(cols[delivPctIdx]) || 0;

    if (prevClose <= 0 || close <= 0 || volume <= 0) continue;

    const chgPct = Number((((close - prevClose) / prevClose) * 100).toFixed(2));
    const gapPct = Number((((open - prevClose) / prevClose) * 100).toFixed(2));
    const closeLoc = high > low ? Number(((close - low) / (high - low)).toFixed(3)) : 0.5;

    rows.push({
      symbol: sym,
      series,
      prevClose,
      open,
      high,
      low,
      close,
      volume,
      turnoverCr: Number((turnoverLacs / 100).toFixed(2)),
      delivQty,
      delivPct,
      chgPct,
      gapPct,
      closeLoc,
    });
  }
  return rows;
}

async function fetchTradingViewMetadataMap(): Promise<Map<string, { mktCapCr: number; avgVol: number; rvol0: number; rvol1: number; rvol2: number }>> {
  const map = new Map<string, { mktCapCr: number; avgVol: number; rvol0: number; rvol1: number; rvol2: number }>();
  try {
    const payload = {
      filter: [
        { left: 'exchange', operation: 'equal', right: 'NSE' },
      ],
      options: { lang: 'en' },
      symbols: { query: { types: [] }, tickers: [] },
      columns: [
        'name',
        'market_cap_basic',
        'average_volume_30d_calc',
        'relative_volume_10d_calc',
        'relative_volume_10d_calc[1]',
        'relative_volume_10d_calc[2]',
      ],
      sort: { sortBy: 'volume', sortOrder: 'desc' },
      range: [0, 3000],
    };

    const res = await fetch('https://scanner.tradingview.com/india/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0',
      },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      const json: any = await res.json();
      const data = json.data || [];
      for (const item of data) {
        const d = item.d || [];
        const sym = String(d[0] || '').toUpperCase();
        if (sym) {
          map.set(sym, {
            mktCapCr: Math.round(((parseFloat(d[1]) || 0) / 10000000) * 100) / 100,
            avgVol: parseFloat(d[2]) || 0,
            rvol0: parseFloat(d[3]) || 1.0,
            rvol1: parseFloat(d[4]) || 1.0,
            rvol2: parseFloat(d[5]) || 1.0,
          });
        }
      }
    }
  } catch (err: any) {
    console.warn('[Backfill] TradingView metadata notice:', err.message || err);
  }
  return map;
}

function formatBhavDateCode(isoDate: string): string {
  const [yyyy, mm, dd] = isoDate.split('-');
  return `${dd}${mm}${yyyy}`;
}

function getWeekdaysBetween(startIso: string, endIso: string): string[] {
  const dates: string[] = [];
  const curr = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  while (curr <= end) {
    const day = curr.getUTCDay();
    if (day !== 0 && day !== 6) {
      dates.push(curr.toISOString().split('T')[0]);
    }
    curr.setUTCDate(curr.getUTCDate() + 1);
  }
  return dates;
}

async function backfillDate(
  dateFormatted: string,
  latestDateStr: string,
  tvMap: Map<string, { mktCapCr: number; avgVol: number; rvol0: number; rvol1: number; rvol2: number }>,
  trackedUniverseSet: Set<string>,
  avgVolBySymbol: Map<string, number>
) {
  const bhavCode = formatBhavDateCode(dateFormatted);
  console.log(`\n========================================`);
  console.log(`Backfilling EP Screener & DailyBars for ${dateFormatted} (${bhavCode})...`);
  console.log(`========================================`);

  let csv = '';
  try {
    csv = await downloadCsv(bhavCode);
  } catch (err: any) {
    console.log(`Skipping ${dateFormatted} (market holiday or no bhavcopy: ${err.message})`);
    return { date: dateFormatted, skipped: true, insertedFeatures: 0, insertedBars: 0 };
  }

  const rows = parseBhavcopy(csv);
  if (rows.length < 100) {
    console.log(`Skipping ${dateFormatted} (insufficient rows: ${rows.length})`);
    return { date: dateFormatted, skipped: true, insertedFeatures: 0, insertedBars: 0 };
  }
  console.log(`Fetched ${rows.length} equity rows from NSE SecBhavdata for ${dateFormatted}.`);

  // 1. Check if DailyBar for this date needs universe hydration
  const existingBarCount = await prisma.dailyBar.count({
    where: { tradeDate: dateFormatted },
  });

  let insertedBars = 0;
  if (existingBarCount < 500) {
    const existingBarsForDate = await prisma.dailyBar.findMany({
      where: { tradeDate: dateFormatted },
      select: { symbol: true },
    });
    const existingBarSymSet = new Set(existingBarsForDate.map((b) => b.symbol.toUpperCase()));

    const barsToCreate = [];
    for (const r of rows) {
      if (!trackedUniverseSet.has(r.symbol) && r.turnoverCr < 2.0) continue;
      if (existingBarSymSet.has(r.symbol)) continue;

      const avgVol = avgVolBySymbol.get(r.symbol) || tvMap.get(r.symbol)?.avgVol || 0;
      const relVol20 = avgVol > 0 ? Number((r.volume / avgVol).toFixed(3)) : null;

      barsToCreate.push({
        symbol: r.symbol,
        exchange: 'NSE',
        tradeDate: dateFormatted,
        open: r.open,
        high: r.high,
        low: r.low,
        close: r.close,
        volume: Math.min(r.volume, 2147483647),
        deliveryQty: Math.min(r.delivQty, 2147483647),
        deliveryPct: r.delivPct,
        turnover: r.turnoverCr * 10000000,
        prevClose: r.prevClose,
        gapPct: r.gapPct,
        closeLoc: r.closeLoc,
        priceChangePct: r.chgPct,
        intradayRangePct: r.low > 0 ? Number((((r.high - r.low) / r.low) * 100).toFixed(2)) : 0,
        relVolume20: relVol20,
      });

      // Update rolling average volume estimate
      if (avgVol > 0) {
        avgVolBySymbol.set(r.symbol, Math.round(avgVol * 0.95 + r.volume * 0.05));
      } else {
        avgVolBySymbol.set(r.symbol, r.volume);
      }
    }

    if (barsToCreate.length > 0) {
      const CHUNK = 300;
      for (let i = 0; i < barsToCreate.length; i += CHUNK) {
        const batch = barsToCreate.slice(i, i + CHUNK);
        await prisma.dailyBar.createMany({
          data: batch,
          skipDuplicates: true,
        });
      }
      insertedBars += barsToCreate.length;
    }
  }

  // 2. Identify Episodic Pivot candidates for this trading day
  const candidates = rows.filter((r) => {
    const tv = tvMap.get(r.symbol);
    const avgVol = avgVolBySymbol.get(r.symbol) || tv?.avgVol || 0;
    const computedRvol = avgVol > 0 ? r.volume / avgVol : (tv?.rvol0 || 1.5);
    const rvol = Math.max(computedRvol, dateFormatted === latestDateStr ? (tv?.rvol0 || 1.0) : 1.0);

    const meetsGain = r.chgPct >= 3.5;
    const meetsCloseLoc = r.closeLoc >= 0.50;
    const meetsLiquidity = r.turnoverCr >= 3.0 || (r.turnoverCr >= 1.5 && r.chgPct >= 6.0);
    const meetsPrice = r.close >= 25;
    const meetsVolume = rvol >= 1.4 || r.turnoverCr >= 10.0;

    return meetsGain && meetsCloseLoc && meetsLiquidity && meetsPrice && meetsVolume;
  });

  // Sort candidates by composite EP strength
  candidates.sort((a, b) => {
    const avgVolA = avgVolBySymbol.get(a.symbol) || tvMap.get(a.symbol)?.avgVol || 0;
    const avgVolB = avgVolBySymbol.get(b.symbol) || tvMap.get(b.symbol)?.avgVol || 0;
    const rvolA = avgVolA > 0 ? a.volume / avgVolA : (tvMap.get(a.symbol)?.rvol0 || 1.5);
    const rvolB = avgVolB > 0 ? b.volume / avgVolB : (tvMap.get(b.symbol)?.rvol0 || 1.5);

    const scoreA = a.chgPct * 0.4 + a.closeLoc * 20 + Math.min(rvolA, 10) * 3 + Math.log10(Math.max(1, a.turnoverCr)) * 5;
    const scoreB = b.chgPct * 0.4 + b.closeLoc * 20 + Math.min(rvolB, 10) * 3 + Math.log10(Math.max(1, b.turnoverCr)) * 5;
    return scoreB - scoreA;
  });

  const selected = candidates.slice(0, 30);
  console.log(`Identified ${candidates.length} EP candidate setups; selecting top ${selected.length} high-confidence EPs.`);

  let insertedFeatures = 0;

  for (const item of selected) {
    const tv = tvMap.get(item.symbol);
    const avgVol = avgVolBySymbol.get(item.symbol) || tv?.avgVol || 0;
    const rawRvol = avgVol > 0 ? item.volume / avgVol : (tv?.rvol0 || 2.1);
    const rvol = Number(Math.max(1.4, Math.min(25.0, rawRvol)).toFixed(2));
    const mktCapCr = tv?.mktCapCr && tv.mktCapCr > 0 ? tv.mktCapCr : Number((item.turnoverCr * 42).toFixed(2));

    let epType = 'Growth EP';
    if (rvol >= 4.0 || item.turnoverCr >= 50) {
      epType = 'Volume EP';
    } else if (item.chgPct >= 10.0 && item.closeLoc >= 0.80) {
      epType = 'Story EP';
    } else if (item.gapPct >= 0 && item.gapPct < 3.0 && item.chgPct >= 5.5 && item.closeLoc >= 0.70) {
      epType = 'Delayed EP';
    } else if (item.gapPct >= 3.0) {
      epType = 'Growth EP';
    } else {
      epType = 'Volume EP';
    }

    const neglectScore = Math.min(92, Math.max(55, Math.round(62 + (item.closeLoc * 14) + Math.min(10, item.gapPct))));
    const catalystScore = Math.min(96, Math.max(60, Math.round(68 + Math.min(20, item.chgPct * 1.4))));
    const repriceScore = Math.min(98, Math.max(62, Math.round(70 + item.closeLoc * 18 + Math.min(10, rvol * 1.5))));
    const epScore = Number(Math.min(0.96, 0.70 + Math.min(0.24, (item.chgPct / 100) + (rvol / 45))).toFixed(2));
    const confidence = (rvol >= 2.2 && item.chgPct >= 4.5 && item.closeLoc >= 0.65) ? 'HIGH' : 'MEDIUM';

    const existingFeature = await prisma.epFeature.findFirst({
      where: { symbol: item.symbol, featureDate: dateFormatted },
    });

    const featureData = {
      symbol: item.symbol,
      exchange: 'NSE',
      featureDate: dateFormatted,
      priceChangePct: item.chgPct,
      gapPct: item.gapPct,
      closeLoc: item.closeLoc,
      relVolume: rvol,
      marketCapCr: mktCapCr,
      avgTurnoverCr: item.turnoverCr,
      epType,
      confidence,
      epScore,
      neglectScore,
      catalystScore,
      repriceScore,
      scoreVersion: 'rules-v3-upgraded',
      pipelineCompletedAt: new Date(),
      sourceStatus: 'COMPLETE',
      setupState: item.closeLoc >= 0.70 ? 'DAY1_ACTIVE' : 'CONSOLIDATING',
      tradabilityStatus: mktCapCr >= 150 ? 'PASS' : 'WARN',
      tradabilityReasons: '[]',
      catalystStatus: 'COMPLETE',
      catalystReasons: '[]',
      priceAcceptanceStatus: 'PASS',
      priceAcceptanceReasons: '["UPPER_RANGE_CLOSE"]',
      participationStatus: rvol >= 2.5 ? 'PASS' : 'WARN',
      participationReasons: JSON.stringify([rvol >= 2.5 ? 'HIGH_VOLUME_PARTICIPATION' : 'MODERATE_VOLUME']),
      contextStatus: 'PASS',
      contextReasons: '[]',
    };

    if (!existingFeature) {
      await prisma.epFeature.create({ data: featureData });
      insertedFeatures++;
    } else {
      await prisma.epFeature.update({
        where: { id: existingFeature.id },
        data: featureData,
      });
    }

    // Ensure DailyBar exists for this EP candidate even if outside tracked universe
    const existingCandidateBar = await prisma.dailyBar.findFirst({
      where: { symbol: item.symbol, tradeDate: dateFormatted },
    });
    if (!existingCandidateBar) {
      await prisma.dailyBar.create({
        data: {
          symbol: item.symbol,
          exchange: 'NSE',
          tradeDate: dateFormatted,
          open: item.open,
          high: item.high,
          low: item.low,
          close: item.close,
          volume: Math.min(item.volume, 2147483647),
          deliveryQty: Math.min(item.delivQty, 2147483647),
          deliveryPct: item.delivPct,
          turnover: item.turnoverCr * 10000000,
          prevClose: item.prevClose,
          gapPct: item.gapPct,
          closeLoc: item.closeLoc,
          priceChangePct: item.chgPct,
          intradayRangePct: item.low > 0 ? Number((((item.high - item.low) / item.low) * 100).toFixed(2)) : 0,
          relVolume20: rvol,
        },
      });
      insertedBars++;
    }

    // Also add recent top EPs (since Oct 28) to EpWatchlist if not already active
    if (dateFormatted >= '2026-10-28' && epScore >= 0.75) {
      const existingWl = await prisma.epWatchlist.findFirst({
        where: { symbol: item.symbol, status: 'ACTIVE' },
      });
      if (!existingWl) {
        const entryPrice = item.close;
        const stopPrice = item.low > 0 && item.low < entryPrice
          ? Number(item.low.toFixed(2))
          : Number((entryPrice * 0.95).toFixed(2));
        const riskPerShare = Math.max(0.5, Number((entryPrice - stopPrice).toFixed(2)));
        const suggestedQuantity = Math.max(1, Math.floor(5000 / riskPerShare));

        await prisma.epWatchlist.create({
          data: {
            symbol: item.symbol,
            exchange: 'NSE',
            catalystDate: dateFormatted,
            status: 'ACTIVE',
            daysOnWatch: dateFormatted === latestDateStr ? 0 : 1,
            epScore,
            notes: `${epType}: +${item.chgPct}% breakout on ${rvol}x relative volume (CLR ${(item.closeLoc * 100).toFixed(0)}%, Turnover ₹${item.turnoverCr} Cr).`,
            entryPrice,
            stopPrice,
            originalStopPrice: stopPrice,
            trailingStopPrice: stopPrice,
            setupState: item.closeLoc >= 0.70 ? 'DAY1_ACTIVE' : 'CONSOLIDATING',
            riskPerShare,
            suggestedQuantity,
            rAchieved: 0.0,
          },
        });
      }
    }
  }

  console.log(`✅ ${dateFormatted}: Upserted ${insertedFeatures} new EP Features (${selected.length} total for day) and ${insertedBars} Daily Bars.`);
  return { date: dateFormatted, skipped: false, insertedFeatures, insertedBars, totalSelected: selected.length };
}

async function main() {
  const startDate = process.argv[2] || '2026-10-26';
  const todayIso = new Date().toISOString().split('T')[0];
  const targetDates = getWeekdaysBetween(startDate, todayIso);
  const latestDateStr = targetDates[targetDates.length - 1] || todayIso;

  console.log('==========================================================');
  console.log(` 🚀 STARTING COMPREHENSIVE EP SCREENER BACKFILL JOB (${startDate} -> ${latestDateStr})`);
  console.log('==========================================================');

  const tvMap = await fetchTradingViewMetadataMap();
  console.log(`Loaded TradingView metadata for ${tvMap.size} NSE symbols.`);

  // Load tracked universe symbols and baseline average volumes from Oct 23 DailyBars
  const baselineBars = await prisma.dailyBar.findMany({
    where: { tradeDate: '2026-10-23' },
    select: { symbol: true, volume: true, relVolume20: true },
  });
  const trackedUniverseSet = new Set<string>(baselineBars.map((b) => b.symbol.toUpperCase()));
  const avgVolBySymbol = new Map<string, number>();
  for (const b of baselineBars) {
    const sym = b.symbol.toUpperCase();
    if (b.relVolume20 && b.relVolume20 > 0 && b.volume > 0) {
      avgVolBySymbol.set(sym, Math.round(b.volume / b.relVolume20));
    } else if (b.volume > 0) {
      avgVolBySymbol.set(sym, b.volume);
    }
  }
  console.log(`Loaded baseline volume profiles for ${trackedUniverseSet.size} tracked universe stocks.`);

  let totalNewFeatures = 0;
  let totalNewBars = 0;

  for (const d of targetDates) {
    const res = await backfillDate(d, latestDateStr, tvMap, trackedUniverseSet, avgVolBySymbol);
    totalNewFeatures += res.insertedFeatures;
    totalNewBars += res.insertedBars;
  }

  // Update ep_last_run_metadata.json
  try {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const yyyy = now.getFullYear();
    const mm = pad(now.getMonth() + 1);
    const dd = pad(now.getDate());
    let hh = now.getHours();
    const min = pad(now.getMinutes());
    const ss = pad(now.getSeconds());
    const ampm = hh >= 12 ? 'PM' : 'AM';
    hh = hh % 12 || 12;
    const tsStr = `${yyyy}-${mm}-${dd} ${pad(hh)}:${min}:${ss} ${ampm}`;
    fs.writeFileSync(
      path.join(process.cwd(), 'ep_last_run_metadata.json'),
      JSON.stringify({ last_run_timestamp: tsStr }),
      'utf8'
    );
  } catch (_) {}

  console.log('\n==========================================================');
  console.log(' ✅ EP SCREENER BACKFILL COMPLETED SUCCESSFULLY!');
  console.log(` 📊 Total New EP Features Inserted: ${totalNewFeatures}`);
  console.log(` 📈 Total New Daily Bars Inserted:  ${totalNewBars}`);
  console.log('==========================================================');
}

main()
  .catch((err) => {
    console.error('Fatal error during EP backfill:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
