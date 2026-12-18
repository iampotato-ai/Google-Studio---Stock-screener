import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';

const rawDbUrl = process.env.DATABASE_URL || 
  ((process.env.SQL_HOST || process.env.SQL_USER)
    ? `postgresql://${process.env.SQL_USER || 'ai_studio_app_user'}:${encodeURIComponent(process.env.SQL_PASSWORD || '')}@localhost/${process.env.SQL_DB_NAME || 'cloud_sql_development_database'}?host=${encodeURIComponent(process.env.SQL_HOST || '')}&connection_limit=25&pool_timeout=60&connect_timeout=30`
    : 'file:./dev.db');

const resolvedDbUrl = (rawDbUrl.startsWith('postgresql:') || rawDbUrl.startsWith('postgres:'))
  ? (rawDbUrl.includes('connection_limit') ? rawDbUrl : `${rawDbUrl}${rawDbUrl.includes('?') ? '&' : '?'}connection_limit=25&pool_timeout=60&connect_timeout=30`)
  : rawDbUrl;

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: resolvedDbUrl
    }
  }
});

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 4, delayMs = 600): Promise<T> {
  let lastError: any;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      if (attempt < maxRetries) {
        console.warn(`[EP Leaders Analysis] DB connection attempt ${attempt} failed (${err?.message || err}). Retrying in ${delayMs * attempt}ms...`);
        try {
          await prisma.$connect();
        } catch (_) {}
        await new Promise(r => setTimeout(r, delayMs * attempt));
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}

interface EpEventPerformance {
  symbol: string;
  featureDate: string;
  epScore: number;
  pctMove5: number;
  volRatio: number;
}

interface LeaderStats {
  symbol: string;
  epCount: number;
  avgReturnPct: number;
  maxReturnPct: number;
  winRatePct: number;
  avgEpScore: number;
  events: {
    date: string;
    epScore: number;
    returnPct: number;
    volRatio: number;
  }[];
}

async function main() {
  console.log('[EP Leaders Analysis] Starting query of historical EP features from database...');
  
  // 1. Fetch all EP features
  const features = await withRetry(() => prisma.epFeature.findMany({
    select: {
      symbol: true,
      featureDate: true,
      epScore: true,
    }
  }));

  console.log(`[EP Leaders Analysis] Found ${features.length} EP features in database.`);

  if (features.length === 0) {
    console.log('[EP Leaders Analysis] No EP features found in the database. Creating an empty report.');
    return;
  }

  // 2. Fetch distinct symbols
  const uniqueSymbols = Array.from(new Set(features.map(f => f.symbol.trim().toUpperCase())));
  console.log(`[EP Leaders Analysis] Found ${uniqueSymbols.length} unique symbols with EP features. Fetching daily bars...`);

  // 3. Fetch all daily bars for these unique symbols in chunks to prevent memory bottlenecks
  const symbolToBarsMap: Record<string, { tradeDate: string; close: number; volume: number }[]> = {};
  const CHUNK_SIZE = 50;

  for (let i = 0; i < uniqueSymbols.length; i += CHUNK_SIZE) {
    const chunk = uniqueSymbols.slice(i, i + CHUNK_SIZE);
    const bars = await withRetry(() => prisma.dailyBar.findMany({
      where: {
        symbol: { in: chunk }
      },
      select: {
        symbol: true,
        tradeDate: true,
        close: true,
        volume: true
      },
      orderBy: {
        tradeDate: 'asc'
      }
    }));

    for (const b of bars) {
      const sym = b.symbol.trim().toUpperCase();
      if (!symbolToBarsMap[sym]) {
        symbolToBarsMap[sym] = [];
      }
      if (b.close && b.close > 0) {
        symbolToBarsMap[sym].push({
          tradeDate: b.tradeDate,
          close: b.close,
          volume: Number(b.volume || 0)
        });
      }
    }
  }

  console.log('[EP Leaders Analysis] Finished loading daily bar data. Computing returns...');

  // 4. Align features with returns after 5 trading days
  const performanceRecords: EpEventPerformance[] = [];

  for (const feat of features) {
    const sym = feat.symbol.trim().toUpperCase();
    const featDate = feat.featureDate;
    const bars = symbolToBarsMap[sym] || [];

    if (bars.length === 0) continue;

    // Find the closest or exact index of the feature date
    let idx = bars.findIndex(b => b.tradeDate === featDate);
    if (idx === -1) {
      const nextIdx = bars.findIndex(b => b.tradeDate > featDate);
      if (nextIdx > 0) {
        idx = nextIdx - 1;
      } else if (nextIdx === -1 && bars.length > 0) {
        idx = bars.length - 1;
      }
    }

    if (idx === -1) continue;


    const p0 = bars[idx].close;
    if (!p0 || p0 <= 0) continue;
    
    // calculate vol ratio (20 day avg)
    let sumVol = 0;
    let countVol = 0;
    for (let k = Math.max(0, idx - 20); k < idx; k++) {
      sumVol += bars[k].volume;
      countVol++;
    }
    const avgVol = countVol > 0 ? sumVol / countVol : 1;
    const volRatio = (avgVol > 0) ? (bars[idx].volume / avgVol) : 0;


    // We look 5 trading days later (p5)
    if (idx + 5 < bars.length) {
      const p5 = bars[idx + 5].close;
      if (p5 && p5 > 0) {
        const pctMove = (p5 - p0) / p0;
        performanceRecords.push({
          symbol: sym,
          featureDate: featDate,
          epScore: Number(feat.epScore || 0),
          pctMove5: pctMove,
          volRatio: volRatio
        });
      }
    }
  }

  console.log(`[EP Leaders Analysis] Aligned and calculated returns for ${performanceRecords.length} EP events.`);

  // 5. Group and aggregate statistics per symbol
  const symbolStatsMap: Record<string, { epScoreSum: number; returns: number[]; events: { date: string; score: number; ret: number; volRatio: number }[] }> = {};

  for (const rec of performanceRecords) {
    if (!symbolStatsMap[rec.symbol]) {
      symbolStatsMap[rec.symbol] = {
        epScoreSum: 0,
        returns: [],
        events: []
      };
    }
    const stat = symbolStatsMap[rec.symbol];
    stat.epScoreSum += rec.epScore;
    stat.returns.push(rec.pctMove5);
    stat.events.push({
      date: rec.featureDate,
      score: rec.epScore,
      ret: rec.pctMove5,
      volRatio: rec.volRatio
    });
  }

  const leaders: LeaderStats[] = [];

  for (const [sym, data] of Object.entries(symbolStatsMap)) {
    const returns = data.returns;
    const epCount = returns.length;
    const avgReturn = returns.reduce((sum, r) => sum + r, 0) / epCount;
    const maxReturn = Math.max(...returns);
    const winCount = returns.filter(r => r > 0).length;
    const winRate = (winCount / epCount) * 100;
    const avgEpScore = data.epScoreSum / epCount;

    leaders.push({
      symbol: sym,
      epCount,
      avgReturnPct: avgReturn * 100,
      maxReturnPct: maxReturn * 100,
      winRatePct: winRate,
      avgEpScore,
      events: data.events.map(ev => ({
        date: ev.date,
        epScore: ev.score,
        returnPct: ev.ret * 100,
        volRatio: ev.volRatio
      })).sort((a, b) => b.returnPct - a.returnPct) // sort events by descending return
    });
  }

  // 6. Write reports to disk
  const reportPath = path.join(process.cwd(), 'ep_leaders_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(leaders, null, 2), 'utf8');
  console.log(`[EP Leaders Analysis] Saved complete analysis of ${leaders.length} symbols to ${reportPath}`);

  // 7. Sort and display top leaders
  // Category A: Consistent Winners (Highest Avg Return with at least 2 EP events)
  const consistentLeaders = leaders
    .filter(l => l.epCount >= 2)
    .sort((a, b) => b.avgReturnPct - a.avgReturnPct)
    .slice(0, 20);

  // Category B: Absolute Explosive Gains (Single highest EP event return)
  const explosiveLeaders = [...leaders]
    .sort((a, b) => b.maxReturnPct - a.maxReturnPct)
    .slice(0, 20);

  console.log('\n' + '='.repeat(90));
  console.log('                 HISTORICAL EP LEADERS: CONSISTENT WINNERS (EP Count >= 2)');
  console.log('='.repeat(90));
  console.log(`${'SYMBOL'.padEnd(12)} | ${'EP EVENTS'.padEnd(9)} | ${'AVG 5D RETURN'.padEnd(14)} | ${'MAX 5D RETURN'.padEnd(14)} | ${'WIN RATE'.padEnd(9)} | ${'AVG EP SCORE'}`);
  console.log('-'.repeat(90));
  for (const l of consistentLeaders) {
    console.log(
      `${l.symbol.padEnd(12)} | ` +
      `${String(l.epCount).padStart(9)} | ` +
      `${l.avgReturnPct.toFixed(2).padStart(12)}% | ` +
      `${l.maxReturnPct.toFixed(2).padStart(12)}% | ` +
      `${l.winRatePct.toFixed(1).padStart(7)}% | ` +
      `${l.avgEpScore.toFixed(1)}`
    );
  }

  console.log('\n' + '='.repeat(90));
  console.log('              HISTORICAL EP LEADERS: MAX SINGLE-EVENT RETURN (EXPLOSIVE)');
  console.log('='.repeat(90));
  console.log(`${'SYMBOL'.padEnd(12)} | ${'EP DATE'.padEnd(10)} | ${'5D RETURN'.padEnd(12)} | ${'EP SCORE'.padEnd(9)} | ${'TOTAL EP EVENTS'}`);
  console.log('-'.repeat(90));
  for (const l of explosiveLeaders) {
    const bestEvent = l.events[0];
    console.log(
      `${l.symbol.padEnd(12)} | ` +
      `${bestEvent.date.padEnd(10)} | ` +
      `${bestEvent.returnPct.toFixed(2).padStart(10)}% | ` +
      `${bestEvent.epScore.toFixed(1).padStart(9)} | ` +
      `${l.epCount}`
    );
  }
  console.log('='.repeat(90) + '\n');
}

main()
  .catch(err => {
    console.error('[EP Leaders Analysis] Error:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
