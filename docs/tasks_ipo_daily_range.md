# Tasks: IPO Daily Range Fix & Enhancement

- [ ] Task 1: Fix `ipo_service.ts` Yahoo quote resolution
  - Acceptance: Filter out null/trailing quotes before picking `last` bar; extract genuine `dayLow` and `dayHigh` from the last valid trading day.
  - Verify: Run test on Yahoo quote extraction and verify `dayHigh > dayLow`.
  - Files: `ipo_service.ts`

- [ ] Task 2: Enhance `/api/ipo/listings` in `server.ts`
  - Acceptance:
    - Enrich `dayLow` and `dayHigh` from `cachedUniverseStocks` (TradingView scanner) and `liveQuotes` (`getRealTimeQuotes`).
    - Fallback to `prisma.dailyBar` if needed.
    - Return `day_range_pct` (0-100) in each listing.
    - Support sorting by `day_range_pct` / `day_range`.
    - Support filtering by `range_min` / `range_max` (and aliases `day_range_min`, `day_range_max`, `daily_range_min`, `daily_range_max`) alongside `change_min` / `change_max`.
  - Verify: API test returns listings with `day_range_pct`, `day_low`, `day_high`.
  - Files: `server.ts`

- [ ] Task 3: Backfill / Repair existing `IpoMetricsCache` database records
  - Acceptance: Script updates the 170 SQLite records in `ipoMetricsCache` using real-time quotes, TradingView scanner, and Yahoo finance bars so `dayHigh > dayLow`.
  - Verify: Query DB and verify 0 records with `dayLow === dayHigh` for active tickers.
  - Files: `scripts/repair_ipo_daily_ranges.ts`

- [ ] Task 4: Update UI toolbar in `templates/index.html`
  - Acceptance: Provide distinct, clear inputs for:
    - Day Change (%): `ipo-filter-change-min` and `ipo-filter-change-max`
    - Day Range (%): `ipo-filter-range-min` and `ipo-filter-range-max`
  - Verify: Both filters visible and styled cleanly without breaking layout.
  - Files: `templates/index.html`

- [ ] Task 5: Update Frontend Controller in `static/js/app.js`
  - Acceptance:
    - Bind listeners for both `ipo-filter-change-*` and `ipo-filter-range-*`.
    - Update `filterIPOListingsLocally` to filter by both change % and day range %.
    - Update `fetchIPOListings` to pass `range_min` / `range_max` to `/api/ipo/listings`.
    - Ensure `getIPOCellHTML` displays the visual bar with percentage, low, high, and close.
    - Update CSV export to output `DayRangePct` with percentage and range.
  - Verify: Table renders daily range bars, local filtering works instantly, CSV export works.
  - Files: `static/js/app.js`

- [ ] Task 6: End-to-end verification and compile check
  - Acceptance: `compile_applet` succeeds, verification script confirms all endpoints and filters operate correctly.
  - Verify: `compile_applet` and verification script exit 0.
