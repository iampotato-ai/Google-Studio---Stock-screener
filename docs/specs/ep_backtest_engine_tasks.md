# Tasks: EP Screener Backtest Engine Integration

- [ ] Task 1: Update API Status Contracts
  - Acceptance: `/api/ep/backtest/prep_status` returns both top-level keys and nested status keys for full compatibility.
  - Verify: Call `GET /api/ep/backtest/prep_status` using curl and check output JSON format.
  - Files: `/server.ts`

- [ ] Task 2: Implement Robust Symbol Normalization & DB Sourcing
  - Acceptance: `/api/ep/backtest/prepare` correctly normalizes symbol strings (splits by comma and trims) and queries DB tables `epFeature` and `epWatchlist` to fetch candidate symbols if none are provided.
  - Verify: Trigger preparation with `""` and check that it initializes with fetched symbols.
  - Files: `/server.ts`

- [ ] Task 3: Implement Indicator Math & DB Persistence in Backfill
  - Acceptance: `runHistoricalBackfill` fetches 10-year (or 2-year) daily bar history from Yahoo Finance, computes ATR-14, Volume-20, Volume-50 SMAs, and inserts them into PostgreSQL's `DailyBar` table.
  - Verify: Run preparation, query PostgreSQL `DailyBar` table to confirm entries are written.
  - Files: `/server.ts`

- [ ] Task 4: Implement Walk-Forward Trade Simulation Engine
  - Acceptance: `POST /api/ep/backtest` implements exact legacy walk-forward trade management rules (DAY1_OPEN/CLOSE, DAY1_LOW/STRUCTURE_LOW/ATR_2X, SWING_LOW_TRAIL/20D_MA/FIXED_PCT) and outputs `summary`, `equity_curve`, and `trades`.
  - Verify: Run backtest on the frontend or via API and inspect trade metrics & equity curve.
  - Files: `/server.ts`

- [ ] Task 5: Final Validation & Compilation
  - Acceptance: The application lints and compiles with zero errors, and backtests run flawlessly on the UI.
  - Verify: Run `npm run lint` and `npm run build`.
  - Files: `/server.ts`
