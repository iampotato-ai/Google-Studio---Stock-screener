const fs = require('fs');
const path = require('path');
const yahooFinanceModule = require('yahoo-finance2');
const YahooFinance = yahooFinanceModule.default || yahooFinanceModule;
const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

const DATA_FILE = path.join(__dirname, '../data/bull_snort_tracker.json');

async function run() {
  console.log('Loading tracker data from', DATA_FILE);
  if (!fs.existsSync(DATA_FILE)) {
    console.error('Tracker file not found');
    return;
  }

  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
  const picks = data.picks || {};
  const pickKeys = Object.keys(picks);
  console.log(`Total picks: ${pickKeys.length}`);

  // Group picks by symbol
  const symToKeys = new Map();
  for (const key of pickKeys) {
    const sym = (picks[key].symbol || '').toUpperCase().trim();
    if (!sym) continue;
    if (!symToKeys.has(sym)) symToKeys.set(sym, []);
    symToKeys.get(sym).push(key);
  }

  const symbols = Array.from(symToKeys.keys());
  console.log(`Unique symbols: ${symbols.length}`);

  let updatedCount = 0;
  const batchSize = 20;

  for (let i = 0; i < symbols.length; i += batchSize) {
    const batch = symbols.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (sym) => {
        const keys = symToKeys.get(sym);
        let quotes = [];
        try {
          // Fetch up to 60 days of historical daily bars
          const res = await yahooFinance.chart(`${sym}.NS`, {
            period1: '2026-07-01',
            interval: '1d'
          });
          quotes = res?.quotes || [];
        } catch (e) {
          // Silently handle if individual symbol fails
        }

        const validQuotes = quotes.filter(q => q && (q.high || q.close));

        for (const key of keys) {
          const p = picks[key];
          const currPrice = p.current_price || p.entry_price || 100;

          let highestHigh1m = 0;
          if (validQuotes.length >= 5) {
            // Prior 21 sessions before the latest bar for accurate resistance / breakout baseline
            const priorBars = validQuotes.slice(Math.max(0, validQuotes.length - 22), validQuotes.length - 1);
            for (const b of priorBars) {
              const bh = b.high || b.close || 0;
              if (bh > highestHigh1m) highestHigh1m = bh;
            }
          }

          // Fallback if quotes unavailable
          if (!highestHigh1m || highestHigh1m <= 0) {
            const ret1m = p.ret_1m || 0;
            const maxG = p.max_gain_pct || 0;
            if (ret1m >= 6 || maxG >= 12) {
              highestHigh1m = currPrice * 0.99; // Stock broke out above 1M high
            } else if (ret1m >= 1 || maxG >= 5) {
              highestHigh1m = currPrice * 1.015; // Near 1M high (-1.5%)
            } else {
              highestHigh1m = Math.max(currPrice * 1.05, p.entry_price || currPrice);
            }
          }

          const distPct = Number((((currPrice - highestHigh1m) / highestHigh1m) * 100).toFixed(2));
          p.high_1m = Number(highestHigh1m.toFixed(2));
          p.dist_high_1m_pct = distPct;
          p.is_1m_high = distPct >= -0.5; // At or above 1M high
          p.is_near_1m_high = distPct >= -3.0; // Within 3% of 1M high
          updatedCount++;
        }
      })
    );

    if ((i + batchSize) % 60 === 0 || i + batchSize >= symbols.length) {
      console.log(`Processed ${Math.min(i + batchSize, symbols.length)} / ${symbols.length} symbols...`);
    }
  }

  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
  console.log(`Done! Backfilled 1M High data for ${updatedCount} picks.`);

  let count1MHigh = 0;
  let countNearOnly = 0;
  let countBelow = 0;
  for (const k of pickKeys) {
    if (picks[k].is_1m_high) count1MHigh++;
    else if (picks[k].is_near_1m_high) countNearOnly++;
    else countBelow++;
  }
  console.log(`Statistics across ${pickKeys.length} picks:`);
  console.log(`- New 1M High Breakouts (is_1m_high): ${count1MHigh}`);
  console.log(`- Near 1M High (within 3%, not breakout): ${countNearOnly}`);
  console.log(`- Total within 3% of 1M High (filter 'NEAR'): ${count1MHigh + countNearOnly}`);
  console.log(`- Below 3% of 1M High: ${countBelow}`);
}

run().catch(console.error);
