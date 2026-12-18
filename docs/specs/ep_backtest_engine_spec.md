# Spec: EP Screener Backtest Engine

## Objective
The goal is to fix the "Import" (Data Prep) and "Run Backtest" features of the Episodic-Pivot (EP) Screener backtest engine in the migrated Node.js/TypeScript codebase. Currently, the import button fails to persist historical prices and indicators into the PostgreSQL database, and the backtest endpoint does not implement the precise portfolio walk-forward math from the legacy Python codebase, preventing any meaningful backtests from running.

Success means:
1. The "Import" button triggers an async, multi-stock data download from Yahoo Finance.
2. The downloaded daily bars are pre-calculated with indicators (ATR-14, EMA-20, Volume 20/50) and saved to the `DailyBar` table in PostgreSQL.
3. The prep status endpoint `/api/ep/backtest/prep_status` works seamlessly with both the frontend polling structure and Python testing scripts.
4. The backtest API implements full, exact trade management simulation matching the legacy Python walk-forward engine (DAY1_OPEN/DAY1_CLOSE entries, DAY1_LOW/STRUCTURE_LOW/ATR_2X initial stops, SWING_LOW_TRAIL/20D_MA/FIXED_PCT exits) with compounded portfolio equity curve calculations.

## Tech Stack
- TypeScript / Node.js
- Express.js (App server)
- Prisma ORM (PostgreSQL)
- yahoo-finance2 (Data sourcing)

## Commands
```bash
# Compile and build the applet
npm run build

# Run lint checks
npm run lint

# Restart development server
npm run dev
```

## Project Structure
- `/server.ts` → Implements the backend routing and backtest simulation business logic.
- `/prisma/schema.prisma` → Declares database tables (`EpFeature`, `DailyBar`, `EpWatchlist`).
- `/static/js/app.js` → Frontend script capturing "Import" and "Run Backtest" actions.

## Code Style
Standard ES6 TypeScript using Prisma Client for database queries. Calculations use clean helper functions with type definitions.
Example pattern:
```typescript
interface DBBar {
  tradeDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  atr14?: number;
}
```

## Testing Strategy
- Manual verification via the UI console and toasts.
- Automated API validation of `/api/ep/backtest/prepare`, `/api/ep/backtest/prep_status`, and `/api/ep/backtest` to ensure they return exactly the expected JSON formats.

## Boundaries
- **Always do:** Implement type-safe models, handle date parsing safely (using `Date` instance check), write clean SQL transactions/bulk inserts where appropriate.
- **Ask first:** Modifying core Prisma schema fields (we should stay strictly with existing `DailyBar` schema).
- **Never do:** Write mock data responses that bypass the database for the final implementation.

## Success Criteria
- **Data Sourcing & Persistence:** "Import" download inserts real OHLCV data + indicators directly into the `DailyBar` table in PostgreSQL.
- **API Status Contracts:** `/api/ep/backtest/prep_status` supports both `{ success: true, running, processed, total, current_symbol }` flat shape and nested `{ status: { running, ... } }`.
- **Trade Simulation Precision:** Compounding math precisely matches the multi-day walk-forward trade management logic of the legacy engine.
- **Zero Crashes:** Graceful handling of Yahoo Finance rate-limits, missing dates, and null bar values.
