# Spec: EP Backtest Historical Data Ingestion & Scan Plan

## Assumptions I'm Making
1. The backtest engine currently works properly once `EpFeature` records exist for historical dates.
2. Daily price bars are sourced from Yahoo Finance (`yahoo-finance2`) via the existing `/api/ep/backtest/prepare` endpoint.
3. The historical scan should run automatically during the Data Prepare phase so that the process is completely seamless for the user.
4. Calculations are performed in TypeScript using standard numeric indicators (ATR-14, SMA-20, Volume metrics) to match the production logic.
5. SQLite/PostgreSQL is used as the database backend; our queries must be compatible with Prisma Client.

---

## 1. Objective
The goal is to provide a complete historical data backfill mechanism for the Episodic-Pivot (EP) Screener's backtest engine. While the system has a robust backtesting engine, the `EpFeature` table only contains records for current days (e.g., '2026-07-10'). This prevents backtesting historical dates from 2024 to 2026.

This implementation adds a historical scanner directly into the `prepare` data ingestion pipeline. It:
1. Downloads 2 years of historical daily bars for selected high-momentum NSE stocks.
2. Scans the chronological history of daily bars to detect historical Episodic-Pivot (EP) breakouts based on strict criteria (Gap, Volume, Price Change, and Candle Location).
3. Calculates exact historical breakout scores (Neglect, Catalyst, Repricing, and EP Scores) for each detected breakout.
4. Persists both `DailyBar` records and `EpFeature` candidate records in the database, enabling instantaneous backtests with real win rates and expectancies across various thresholds.

---

## 2. Reframed Success Criteria
- **Automatic Breakout Detection:** Preparing data for any set of symbols scans and identifies historical breakout dates over the last 2 years.
- **Durable Database Sourcing:** Newly generated breakouts are persisted in the `EpFeature` table with unique symbol-date pairs, avoiding duplicates.
- **Accurate Expectancy Metrics:** Running the backtest successfully processes these historical features, returning a non-empty trade simulation list, a compound equity growth curve, win rates, and R-expectancy.
- **Zero Interface Overhead:** Integrates seamlessly into the existing "📥 Import" polling spinner on the frontend.

---

## 3. Tech Stack
- **Runtime:** Node.js / TypeScript (es2022)
- **Database:** Prisma ORM / PostgreSQL
- **Libraries:** `@prisma/client`, `yahoo-finance2`, `cheerio` (for scrape heuristics)

---

## 4. Commands
```bash
# Compile and build the application
npm run build

# Run linter verification
npm run lint

# Restart development server
npm run dev
```

---

## 5. Project Structure
- `/server.ts` → Core Express server containing `/api/ep/backtest/prepare` and `runHistoricalBackfill` logic.
- `/prisma/schema.prisma` → Defines `DailyBar` and `EpFeature` schema.
- `/docs/specs/ep_backtest_data_backfill_spec.md` → This specification file.

---

## 6. Code Style (TypeScript Example)
The breakout detection algorithm utilizes clean slide windows over daily bars:

```typescript
interface DBBar {
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  prevClose: number;
}

function detectHistoricalBreakouts(bars: DBBar[]): EPBreakout[] {
  const breakouts: EPBreakout[] = [];
  for (let j = 50; j < bars.length; j++) {
    const curr = bars[j];
    const prev = bars[j - 1];
    
    const gapPct = ((curr.open - prev.close) / prev.close) * 100;
    const priceChangePct = ((curr.close - prev.close) / prev.close) * 100;
    const closeLoc = (curr.high - curr.low) > 0 ? (curr.close - curr.low) / (curr.high - curr.low) : 0.5;
    
    // 20-day Volume SMA
    const last20Bars = bars.slice(j - 20, j);
    const avgVol20 = last20Bars.reduce((sum, b) => sum + b.volume, 0) / 20;
    const relVolume20 = avgVol20 > 0 ? curr.volume / avgVol20 : 1.0;

    // Strict EP Scan Criteria (Qullamaggie / TradeZella)
    if (gapPct >= 3.0 && priceChangePct >= 8.0 && relVolume20 >= 3.0 && closeLoc >= 0.5) {
      breakouts.push({
        tradeDate: curr.tradeDate,
        gapPct,
        priceChangePct,
        closeLoc,
        relVolume20
      });
    }
  }
  return breakouts;
}
```

---

## 7. Testing Strategy
- **Prisma Verification:** Verify that `prisma.epFeature.count()` shows records for multiple historical dates (2024-2026) after running the prep task.
- **Backtest Verification:** Run a backtest in the UI over a 2-year window (e.g., `2024-01-01` to `2026-07-12`) and verify that it returns real simulated trades with non-zero expectancy.

---

## 8. Boundaries
- **Always do:** Clean up existing features for a stock on historical dates before regenerating them to prevent unique constraint failures.
- **Ask first:** Adjusting structural schemas of `EpFeature` or `DailyBar` (we should stick strictly to the existing schema).
- **Never do:** Use hardcoded mock breakouts for backtesting; all features must represent actual mathematical breakouts on daily price action.
