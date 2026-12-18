# Tasks: EP Backtest Universe Scaling

- [ ] Task 1: Update Symbol Discovery in Prepare Endpoint
  - **Description:** When the user posts to `/api/ep/backtest/prepare` with an empty or unspecified symbol list, query the database to obtain all unique symbols in `DailyBar` that have at least 100 daily bars.
  - **Acceptance:** If the list is empty, retrieve unique symbols from `DailyBar` dynamically and populate `symbols`.
  - **Verify:** Linter and manual checks.
  - **Files:** `/server.ts`

- [ ] Task 2: Implement Local Scan Safeguards and Chunking in backfill
  - **Description:** Modify `runHistoricalBackfill` in `/server.ts` to ensure that if `symbols.length > 50`, we never contact Yahoo Finance. Process the tickers in chunks (e.g., 100 symbols at a time) to prevent excessive memory usage or query timeouts.
  - **Acceptance:** Large scans run 100% database-locally and do not initiate any HTTP requests.
  - **Verify:** Linter and build verification.
  - **Files:** `/server.ts`

- [ ] Task 3: Perform Verification & Compile
  - **Description:** Compile the server to make sure there are no syntax or type errors.
  - **Acceptance:** Applet builds successfully.
  - **Verify:** Run `compile_applet`.
  - **Files:** `/server.ts`
