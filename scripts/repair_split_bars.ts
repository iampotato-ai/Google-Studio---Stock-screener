import { PrismaClient } from '@prisma/client';
import YahooFinance from 'yahoo-finance2';
import {
  adjustCandlesForSplits,
  extractCorporateActionEventsFromDbRows,
  OhlcvBar,
  SplitEventInput
} from '../src/utils/splitAdjuster.js';

const prisma = new PrismaClient();
const yf = new YahooFinance();
const INT32_MAX = 2_147_483_647;

function parseArgs(argv: string[]) {
  const apply = argv.includes('--apply');
  const includeDetected = argv.includes('--include-detected');
  const symArg = argv.find(a => a.startsWith('--symbol=') || a.startsWith('--symbols='));
  const symbols = symArg
    ? symArg.split('=')[1].split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
    : [];
  const sinceArg = argv.find(a => a.startsWith('--since='));
  const since = sinceArg ? sinceArg.split('=')[1].trim() : '2022-01-01';
  return { apply, includeDetected, symbols, since };
}

function roundPrice(val: number | null): number | null {
  if (val === null || !Number.isFinite(val)) return val;
  if (Math.abs(val) > 0 && Math.abs(val) < 1) return parseFloat(val.toFixed(4));
  return parseFloat(val.toFixed(2));
}

function scaleInt(val: number | null, factor: number): number | null {
  if (val === null || !Number.isFinite(val)) return val;
  const scaled = Math.round(val * factor);
  return Math.max(0, Math.min(INT32_MAX, scaled));
}

function isoDate(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(ist.getUTCDate()).padStart(2, '0')}`;
}

async function fetchSplitEventsForSymbol(symbol: string, since: string): Promise<SplitEventInput[]> {
  let dbCorpRows: any[] = [];
  let dbMarketRows: any[] = [];

  // 1. CorporateEvent & MarketEvent tables in Postgres (real column names: headline, summary, nlpCategory)
  try {
    dbCorpRows = await prisma.corporateEvent.findMany({
      where: {
        symbol,
        eventDate: { gte: since }
      },
      select: { eventDate: true, eventType: true, headline: true, summary: true, nlpCategory: true }
    });
  } catch (err: any) {
    console.warn(`[repair_split_bars] CorporateEvent read warn for ${symbol}:`, err?.message || err);
  }
  try {
    dbMarketRows = await prisma.marketEvent.findMany({
      where: {
        symbol,
        eventDate: { gte: since }
      },
      select: { eventDate: true, eventType: true, title: true, details: true, ratio: true }
    });
  } catch (err: any) {
    console.warn(`[repair_split_bars] MarketEvent read warn for ${symbol}:`, err?.message || err);
  }

  const events: SplitEventInput[] = extractCorporateActionEventsFromDbRows(symbol, dbCorpRows, dbMarketRows);

  // 2. Yahoo Finance split events stream
  for (const suffix of ['.NS', '.BO']) {
    try {
      const res: any = await yf.chart(
        `${symbol}${suffix}`,
        { period1: since, interval: '1d', events: 'split' } as any,
        { validateResult: false }
      );
      const rawSplits = res?.events?.splits;
      if (rawSplits) {
        const list = Array.isArray(rawSplits) ? rawSplits : Object.values(rawSplits);
        for (const sp of list as any[]) {
          if (!sp?.date) continue;
          const d = new Date(sp.date);
          if (Number.isNaN(d.getTime())) continue;
          const num = Number(sp.numerator);
          const den = Number(sp.denominator);
          if (num <= 0 || den <= 0) continue;
          const dt = isoDate(d);
          const dup = events.some(e => e.date === dt && Math.abs(e.numerator / e.denominator - num / den) < 0.01);
          if (!dup) {
            events.push({
              date: dt,
              numerator: num,
              denominator: den,
              ratio: sp.splitRatio || `${num}:${den}`,
              kind: 'SPLIT',
              source: 'YAHOO'
            });
          }
        }
        break;
      }
    } catch (_) {}
  }

  return events;
}

async function discoverCandidateSymbols(since: string): Promise<string[]> {
  const rows = await prisma.$queryRawUnsafe<Array<{ symbol: string }>>(`
    WITH ordered AS (
      SELECT
        symbol,
        "tradeDate",
        open,
        close,
        volume,
        LAG(close) OVER (PARTITION BY symbol, exchange ORDER BY "tradeDate") AS prev_close,
        LAG(volume) OVER (PARTITION BY symbol, exchange ORDER BY "tradeDate") AS prev_vol
      FROM "DailyBar"
      WHERE close > 0 AND open > 0 AND "tradeDate" >= $1
    )
    SELECT DISTINCT symbol
    FROM ordered
    WHERE prev_close > 0
      AND prev_vol > 0
      AND volume > 0
      AND (prev_close / open >= 1.75 OR open / prev_close >= 1.75)
    ORDER BY symbol
  `, since);
  return rows.map(r => r.symbol);
}

interface RepairSummaryRow {
  symbol: string;
  exchange: string;
  source: string;
  ratio: string;
  reportedDate: string;
  effectiveDate: string;
  observedRatio: number;
  barsToAdjust: number;
  sampleBefore: string;
  sampleAfter: string;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(`[repair_split_bars] Mode: ${opts.apply ? 'APPLY' : 'DRY-RUN'} | includeDetected=${opts.includeDetected} | since=${opts.since}`);

  const candidateSymbols = opts.symbols.length > 0
    ? opts.symbols
    : await discoverCandidateSymbols(opts.since);

  console.log(`[repair_split_bars] Inspecting ${candidateSymbols.length} candidate symbol(s)...`);

  const summary: RepairSummaryRow[] = [];
  let totalBarsUpdated = 0;

  for (const symbol of candidateSymbols) {
    const allRows = await prisma.dailyBar.findMany({
      where: { symbol },
      orderBy: [{ exchange: 'asc' }, { tradeDate: 'asc' }]
    });
    if (allRows.length < 2) continue;

    const byExchange = new Map<string, typeof allRows>();
    for (const r of allRows) {
      const list = byExchange.get(r.exchange) || [];
      list.push(r);
      byExchange.set(r.exchange, list);
    }

    const splitEvents = await fetchSplitEventsForSymbol(symbol, opts.since);

    for (const [exchange, rows] of byExchange.entries()) {
      const bars: OhlcvBar[] = rows.map(r => ({
        time: r.tradeDate,
        open: Number(r.open ?? r.close ?? 0),
        high: Number(r.high ?? r.close ?? 0),
        low: Number(r.low ?? r.close ?? 0),
        close: Number(r.close ?? 0),
        volume: Number(r.volume ?? 0)
      })).filter(b => b.open > 0 && b.close > 0);

      if (bars.length < 2) continue;

      const result = adjustCandlesForSplits(bars, splitEvents, {
        interval: '1d',
        allowInferred: opts.includeDetected,
        maxInt32Volume: true
      });

      const eligible = result.adjustments.filter(a =>
        a.source === 'event' || a.source === 'event_refined' || a.source === 'demerger' || opts.includeDetected
      );
      if (eligible.length === 0) continue;

      // Map cumulative factor per bar index strictly from eligible adjustments
      // (DEMERGER scales OHLC only, leaving volume/deliveryQty unchanged)
      const rowByDate = new Map(rows.map(r => [r.tradeDate, r]));
      const barDates = bars.map(b => String(b.time));
      const factorPerBar = new Array<number>(bars.length).fill(1);
      const volFactorPerBar = new Array<number>(bars.length).fill(1);
      for (const adj of eligible) {
        for (let j = 0; j < adj.barIndex; j++) {
          factorPerBar[j] *= adj.factor;
          if (adj.volumeScaled && adj.kind !== 'DEMERGER') {
            volFactorPerBar[j] *= adj.factor;
          }
        }
      }

      const updates: Array<{ id: number; data: Record<string, any> }> = [];
      for (let j = 0; j < bars.length; j++) {
        const f = factorPerBar[j];
        const vf = volFactorPerBar[j];
        if (Math.abs(f - 1) <= 0.001) continue;
        const orig = rowByDate.get(barDates[j]);
        if (!orig) continue;
        updates.push({
          id: orig.id,
          data: {
            open: roundPrice(orig.open !== null ? orig.open / f : null),
            high: roundPrice(orig.high !== null ? orig.high / f : null),
            low: roundPrice(orig.low !== null ? orig.low / f : null),
            close: roundPrice(orig.close !== null ? orig.close / f : null),
            prevClose: roundPrice(orig.prevClose !== null ? orig.prevClose / f : null),
            atr14: roundPrice(orig.atr14 !== null ? orig.atr14 / f : null),
            volume: scaleInt(orig.volume, vf),
            deliveryQty: scaleInt(orig.deliveryQty, vf)
          }
        });
      }

      // Recompute gap/change on the split bar itself against adjusted prior close
      for (const adj of eligible) {
        const idx = adj.barIndex;
        if (idx <= 0) continue;
        const prevOrig = rowByDate.get(barDates[idx - 1]);
        const curOrig = rowByDate.get(barDates[idx]);
        if (!prevOrig || !curOrig || prevOrig.close === null || curOrig.open === null || curOrig.close === null) continue;
        const adjPrevClose = prevOrig.close / factorPerBar[idx - 1];
        const adjCurOpen = curOrig.open / factorPerBar[idx];
        const adjCurClose = curOrig.close / factorPerBar[idx];
        if (adjPrevClose > 0) {
          const existing = updates.find(u => u.id === curOrig.id);
          const patch = {
            prevClose: roundPrice(adjPrevClose),
            gapPct: parseFloat((((adjCurOpen - adjPrevClose) / adjPrevClose) * 100).toFixed(2)),
            priceChangePct: parseFloat((((adjCurClose - adjPrevClose) / adjPrevClose) * 100).toFixed(2))
          };
          if (existing) Object.assign(existing.data, patch);
          else updates.push({ id: curOrig.id, data: patch });
        }
      }

      for (const adj of eligible) {
        const prevOrig = rowByDate.get(barDates[adj.barIndex - 1]);
        const beforeClose = prevOrig?.close ?? 0;
        const afterClose = roundPrice(beforeClose / factorPerBar[adj.barIndex - 1]) ?? 0;
        summary.push({
          symbol,
          exchange,
          source: adj.source,
          ratio: adj.ratio,
          reportedDate: adj.reportedDate,
          effectiveDate: adj.effectiveDate,
          observedRatio: adj.observedRatio,
          barsToAdjust: adj.barIndex,
          sampleBefore: String(beforeClose),
          sampleAfter: String(afterClose)
        });
      }

      if (opts.apply && updates.length > 0) {
        const CHUNK = 150;
        for (let k = 0; k < updates.length; k += CHUNK) {
          const slice = updates.slice(k, k + CHUNK);
          await prisma.$transaction(
            slice.map(u => prisma.dailyBar.update({ where: { id: u.id }, data: u.data }))
          );
        }
        totalBarsUpdated += updates.length;
      }
    }
  }

  if (summary.length === 0) {
    console.log('[repair_split_bars] No unadjusted split bars found.');
  } else {
    console.table(summary);
    if (opts.apply) {
      console.log(`[repair_split_bars] Applied updates to ${totalBarsUpdated} DailyBar rows across ${new Set(summary.map(s => s.symbol)).size} symbol(s).`);
    } else {
      console.log(`[repair_split_bars] Dry-run complete. Re-run with --apply to persist these ${summary.length} split adjustment(s).`);
    }
  }
}

main()
  .catch(err => {
    console.error('[repair_split_bars] Fatal error:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
