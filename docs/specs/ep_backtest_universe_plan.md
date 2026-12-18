# Plan: EP Backtest Universe Scaling Implementation Plan

## 1. Components & Dependencies
- **Component A: Universe Discoverer** (`server.ts`)
  - Dependency: PostgreSQL database populated with `DailyBar` records.
  - Responsibility: Retrieve unique symbols from `DailyBar` that have a substantial history (>= 100 bars).
- **Component B: High-Performance Local Scanner** (`server.ts` -> `runHistoricalBackfill`)
  - Dependency: Component A.
  - Responsibility: Scan local daily bars, calculate features (ATR-14, Volume SMAs, relative volume, close location), detect EP breakouts, and bulk-upsert `EpFeature` records in chunks. Skip any Yahoo Finance API queries for universe-wide scans.
- **Component C: Portfolio Trade Simulator Optimization** (`server.ts` -> `/api/ep/backtest`)
  - Dependency: Component B.
  - Responsibility: Simulate chronological walk-forward portfolio execution across the entire newly-populated feature universe.

---

## 2. Implementation Order
1. **Discoverer Logic:** Update `/api/ep/backtest/prepare` to pull unique symbols from `DailyBar` when no input is specified.
2. **Local Scanner Safeguards:** Modify `runHistoricalBackfill` to block Yahoo Finance calls entirely when performing a large universe-wide scan (e.g., list length > 50 symbols).
3. **Chunked Processing:** Re-implement the scan logic to query, analyze, and save database bars in optimized chunks to prevent database pool exhaustion.
4. **Validation:** Build and verify via compiling and linter checks.

---

## 3. Risks & Mitigations
- **Risk:** Querying bars for 2,356 stocks sequentially could take a long time or hit PostgreSQL connection timeouts.
  - *Mitigation:* Process the stocks in chunks of 100, executing bulk database queries with select parameters (retrieving only the necessary OHLCV fields) to keep memory overhead and DB roundtrips minimal.
- **Risk:** Yahoo Finance rate-limiting or IP bans during testing.
  - *Mitigation:* Explicitly verify that no Yahoo Finance calls are executed when running a universe-wide prep. The fallback to Yahoo Finance will be completely gated behind a condition checking if `symbols.length <= 50`.

---

## 4. Sequential vs. Parallel Tasks
- **Sequential:** Discoverer logic must be written before scanner logic can parse the discovered tickers.
- **Sequential:** Linter validation and test verification must be run after all code changes are finished.

---

## 5. Verification Checkpoints
- **Checkpoint 1:** Compiling the server successfully.
- **Checkpoint 2:** Running a local prepare scan on 5 stocks to verify correct local features creation.
- **Checkpoint 3:** Running a universe-wide prepare scan and verifying that it does not hit any external network APIs, completes rapidly, and populates `EpFeature` in the database.
