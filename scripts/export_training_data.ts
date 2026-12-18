import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';

const resolvedDbUrl = process.env.DATABASE_URL || `postgresql://${process.env.SQL_USER}:${encodeURIComponent(process.env.SQL_PASSWORD || '')}@localhost/${process.env.SQL_DB_NAME}?host=${encodeURIComponent(process.env.SQL_HOST || '')}`;

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: resolvedDbUrl
    }
  }
});

async function main() {
  console.log('[Export Training Data] Starting features and labels generation...');
  
  // 1. Fetch all EP features
  const features = await prisma.epFeature.findMany({
    select: {
      symbol: true,
      featureDate: true,
      neglectScore: true,
      catalystScore: true,
      repriceScore: true,
      marketCapCr: true,
      relVolume: true,
      avgTurnoverCr: true
    }
  });

  console.log(`[Export Training Data] Found ${features.length} EP features in database.`);

  if (features.length === 0) {
    console.log('[Export Training Data] No features to export.');
    return;
  }

  // 2. Fetch symbols with fundamentals to precompute has_fundamentals
  const distinctFundamentals = await prisma.fundamental.findMany({
    select: { symbol: true },
    distinct: ['symbol']
  });
  const fundamentalSymbolsSet = new Set(distinctFundamentals.map(f => f.symbol.trim().toUpperCase()));
  console.log(`[Export Training Data] Found ${fundamentalSymbolsSet.size} unique symbols with fundamental data.`);

  // 3. Fetch all daily bars for the unique symbols in chunks to avoid memory/network bottleneck
  const uniqueSymbols = Array.from(new Set(features.map(f => f.symbol.trim().toUpperCase())));
  console.log(`[Export Training Data] Fetching daily bars for ${uniqueSymbols.length} unique symbols...`);

  const symbolToBarsMap: Record<string, any[]> = {};
  const CHUNK_SIZE = 50;

  for (let i = 0; i < uniqueSymbols.length; i += CHUNK_SIZE) {
    const chunk = uniqueSymbols.slice(i, i + CHUNK_SIZE);
    const bars = await prisma.dailyBar.findMany({
      where: {
        symbol: { in: chunk }
      },
      select: {
        symbol: true,
        tradeDate: true,
        close: true
      },
      orderBy: {
        tradeDate: 'asc'
      }
    });

    for (const b of bars) {
      const sym = b.symbol.trim().toUpperCase();
      if (!symbolToBarsMap[sym]) {
        symbolToBarsMap[sym] = [];
      }
      symbolToBarsMap[sym].push(b);
    }
    if ((i + CHUNK_SIZE) % 200 === 0 || i + CHUNK_SIZE >= uniqueSymbols.length) {
      console.log(`[Export Training Data] Loaded bars for ${Math.min(i + CHUNK_SIZE, uniqueSymbols.length)} / ${uniqueSymbols.length} symbols.`);
    }
  }

  // 4. Process and align features with future close price 5 trading days later
  const samples: any[] = [];
  let alignedCount = 0;

  for (const feat of features) {
    const sym = feat.symbol.trim().toUpperCase();
    const featDate = feat.featureDate;
    const bars = symbolToBarsMap[sym] || [];

    if (bars.length === 0) continue;

    // Find index of featureDate
    let idx = bars.findIndex(b => b.tradeDate === featDate);
    if (idx === -1) {
      // Fallback to find closest trade date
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

    // Find price 5 trading days later (idx + 5)
    if (idx + 5 < bars.length) {
      const p5 = bars[idx + 5].close;
      if (p5 && p5 > 0) {
        const pctMove = (p5 - p0) / p0;
        const label = pctMove >= 0.40 ? 1 : 0;

        const mCap = feat.marketCapCr || 0.0;
        const rVol = feat.relVolume || 1.0;
        const turn = feat.avgTurnoverCr || 0.0;

        // s.mkt_cap_cr >= 200 && s.relative_volume >= 3.0 && s.turnover_m >= 5.0
        const liquidityOk = (mCap >= 200 && rVol >= 3.0 && turn >= 5.0) ? 1.0 : 0.0;
        const hasFundamentals = fundamentalSymbolsSet.has(sym) ? 1.0 : 0.0;

        samples.push({
          neglect_score: Number(feat.neglectScore || 0),
          catalyst_score: Number(feat.catalystScore || 0),
          repricing_score: Number(feat.repriceScore || 0),
          liquidity_ok: liquidityOk,
          has_fundamentals: hasFundamentals,
          pct_move: pctMove,
          label: label
        });
        alignedCount++;
      }
    }
  }

  console.log(`[Export Training Data] Successfully matched and aligned ${alignedCount} training samples.`);

  const outputPath = path.join(process.cwd(), 'ep_training_data_real.json');
  fs.writeFileSync(outputPath, JSON.stringify(samples, null, 2), 'utf8');
  console.log(`[Export Training Data] Exported training samples to ${outputPath}`);
}

main()
  .catch(err => {
    console.error('[Export Training Data] Fatal error:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
