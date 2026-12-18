# Tasks: Bull Snort Premium Quantitative Upgrades

- [ ] Task 1: Nifty 500 Index Fetcher & Cache in `server.ts`
  - Acceptance: A helper function `getNifty500HistoricalPrices` fetches `^CNX500` (or `^NSEI` fallback) and caches it.
  - Verify: Compiles without errors.
  - Files: `/server.ts`

- [ ] Task 2: Implement Premium Calculations in `runBullSnortComputation`
  - Acceptance: Includes delivery quantity fallback, Delivery Vol Ratio, RS Change (126d), RS Trend (20 SMA vs 50 SMA), and weekly Weinstein Stage (1, 1-2, 2, 3, 4).
  - Verify: Gate daily breakout signals based on constructive weekly stage (stages 1, 1-2, or 2).
  - Files: `/server.ts`

- [ ] Task 3: Integrate Premium Calculations in the Screening Route
  - Acceptance: The screening route fetches Nifty 500 prices and feeds them into the computation.
  - Verify: REST API returns JSON with the upgraded quantitative fields.
  - Files: `/server.ts`

- [ ] Task 4: Upgrade HTML Table Headers in `templates/index.html`
  - Acceptance: Table has columns for Deliv %, Deliv Vol Ratio, RS Change %, RS Trend, and Weekly Stage, and clicking them calls `sortBullSnort()`.
  - Verify: Headers match the premium dark UI style.
  - Files: `/templates/index.html`

- [ ] Task 5: Upgrade Table Cell Rendering and Sorting in `static/js/app.js`
  - Acceptance: Renders gorgeous colored badges for Weekly Stage and RS Trend, formats decimal values, and supports sorting by new fields.
  - Verify: Successful compilation of entire workspace; no JS errors.
  - Files: `/static/js/app.js`
