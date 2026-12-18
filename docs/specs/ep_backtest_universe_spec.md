# Spec: EP Backtest Universe Scaling

## Assumptions I'M MAKING
1. The `DailyBar` table has been populated with high-quality daily price bars for up to 2,356 NSE symbols (nearly 1.17 million bars).
2. The backtest engine currently fetches candidate breakouts from the `EpFeature` table, which is populated during the "Prepare Data" phase.
3. Fetching data from Yahoo Finance via the `yahoo-finance2` package is only suitable for small, specific watchlists due to aggressive rate-limiting. For a universe of 2,356 stocks, we must strictly use the locally stored database bars to calculate historical EP breakouts.
4. The database is PostgreSQL, and Prisma client is used for all database queries and writes.

---

## 1. Objective
Scale the Episodic-Pivot (EP) Screener's Backtest engine to leverage the 2,356-stock universe stored in our `DailyBar` table. By calculating and scanning historical EP breakouts across the entire NSE market instead of just a tiny static list of standard stocks, users can run comprehensive, statistically significant backtests with realistic portfolio equity curves, win rates, and R-expectancy.

---

## 2. Reframed Success Criteria
- **Universe-Wide Backfill:** When starting the backtest preparation with an empty symbols input, the engine dynamically discovers and processes all symbols in the database with sufficient historical daily bars (>= 100 bars).
- **Zero Yahoo API Overhead:** Performing prep on the entire universe is 100% database-local and CPU-bound. It never calls Yahoo Finance, preventing any rate-limiting, hanging, or HTTP timeouts.
- **On-Demand Fallback for Custom Tickers:** When the user enters a small list of specific custom tickers (e.g., <= 50 symbols), the engine retains on-demand Yahoo Finance sourcing if those tickers lack data in the database.
- **Candidate Database Sourcing:** Breakout dates across all 2,356 symbols are calculated and persisted as `EpFeature` records in PostgreSQL.
- **Accurate Trade Simulation:** Backtesting accurately simulates walk-forward trade management (entries, stops, trails, exits) across the entire NSE candidate universe.

---

## 3. Tech Stack
- **Backend:** Node.js / TypeScript (es2022) / Express.js
- **Database:** Prisma ORM / PostgreSQL
- **Data Source:** Local `DailyBar` records, with fallback to `yahoo-finance2` only for small watchlists.

---

## 4. Commands
```bash
# Build the application
npm run build

# Run TypeScript linter
npm run lint

# Start development server
npm run dev
```

---

## 5. Project Structure
- `/server.ts` → Contains the preparation and backtest routes (`/api/ep/backtest/prepare`, `runHistoricalBackfill`, `/api/ep/backtest`).
- `/docs/specs/ep_backtest_universe_spec.md` → This specification document.

---

## 6. Code Style (TypeScript Pattern)
When scaling the universe preparation, we process symbols in chunks to keep memory usage low and prevent connection pool starvation:

```typescript
const CHUNK_SIZE = 100;
for (let i = 0; i < symbols.length; i += CHUNK_SIZE) {
  const chunk = symbols.slice(i, i + CHUNK_SIZE);
  // Fetch existing bars for this chunk in a single query
  const bars = await prisma.dailyBar.findMany({
    where: { symbol: { in: chunk } },
    orderBy: { tradeDate: 'asc' }
  });
  // Process bars chunk-wise ...
}
```

---

## 7. Testing Strategy
- **API Functional Test:** Call the `/api/ep/backtest/prepare` endpoint with an empty symbol list and verify it launches a universe-wide local backfill.
- **Performance Test:** Verify that the backfill completes in a reasonable time frame (e.g., < 30 seconds for 2,000+ stocks) by utilizing local database bars.
- **Simulation Test:** Run `/api/ep/backtest` and verify that the trade count, win rate, and equity curve reflect candidates from across the entire stock universe.

---

## 8. Boundaries
- **Always do:** Process database operations in structured chunks. Use transactional/bulk operations like `createMany` with `skipDuplicates`.
- **Ask first:** Modifying the Prisma database schema or adding new database models.
- **Never do:** Make any live API calls to Yahoo Finance when performing a universe-wide backfill.

---

## 9. Open Questions
1. Do we want to filter out low-volume penny stocks from the universe during the backtest preparation?
   - *Assumption:* We will filter to only include stocks that have at least 100 bars of historical data, which naturally weeds out newly listed or extremely inactive instruments.
