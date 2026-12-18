# Tasks: Dry Volume Consistency Across Screener Application

- [ ] Task 1: Update `templates/index.html`
  - Acceptance:
    - Add `dry-vol-m`, `dry-vol-q`, `dry-vol-y` items to `#mcs-volume-filter-dropdown` matching `#volume-filter-dropdown` and `#bspf-volume-filter-dropdown`.
    - Update `#mcs-volume-filter-dropdown` JavaScript click listener to handle `dry-vol-m`, `dry-vol-q`, `dry-vol-y` labels and values.
    - Fix tooltip fallback in `renderMCSTable` for 'M'.
  - Files: `templates/index.html`

- [ ] Task 2: Update `static/js/app.js`
  - Acceptance:
    - In `#volume-filter-dropdown` listener: add `dry-vol-m` to labels (`🟣 Dry (M*)`).
    - In Main Screener table render: fix tooltip ternary for `lowest_vol_period === 'M'`.
    - In `#bspf-volume-filter-dropdown` listener: add `dry-vol-m` to labels (`🟣 Dry (M*)`).
    - In Bull Snort table render: fix tooltip ternary for `lowest_vol_period === 'M'`.
    - In `#eppf-volume-filter-dropdown` listener: add `dry-vol-m` to labels (`🟣 Dry (M*)`).
    - In `filterEPPerformanceList`: ensure `dry-vol` checks `!!p.is_orange_bar || !!p.lowest_vol_period`.
    - In `renderEPPerformanceBody`: fix tooltip ternary for `lowest_vol_period === 'M'`.
  - Files: `static/js/app.js`

- [ ] Task 3: Update `src/utils/epPerformanceTracker.ts`
  - Acceptance:
    - Compute `mBars` (Month low volume: lookback 20 bars, minM) in `buildEpPerformancePicks` when `volume <= minM`.
    - Set `lowestVolDesc = 'Volume is the lowest on the month'` when `lowestVolPeriod === 'M'`.
    - In `enrichPicksWithLiveQuotes`: sync `lowest_vol_period` and `lowest_vol_desc` from `live` quote.
  - Files: `src/utils/epPerformanceTracker.ts`

- [ ] Task 4: Update `src/utils/bullSnortTracker.ts` and `server.ts`
  - Acceptance:
    - Add `'M'` to `SnapshotCandidate.lowestVolPeriod` type union.
    - In `getPerformancePicks`: sync `lowest_vol_period` and `lowest_vol_desc` from `live` quote.
    - In `getPerformancePicks` and `updateForwardPerformance`: ensure `max_gain_pct = Math.max(mutated.max_gain_pct || 0, mutated.return_pct || 0)`.
    - In `server.ts`: in `runBullSnortComputation` or candidate recording, enrich `computed` with `enrichStockLowestVol` and pass `lowestVolPeriod` and `lowestVolDesc` to `recordBullSnortSnapshot`.
  - Files: `src/utils/bullSnortTracker.ts`, `server.ts`

- [ ] Task 5: Verification & End-to-End Tests
  - Acceptance:
    - Compile applet with `compile_applet`.
    - Write and run verification script testing API outputs for all 4 endpoints (`/api/scan`, `/api/bull_snort/performance/picks`, `/api/scores`, `/api/ep/performance/picks`).
    - Verify filter query parameters return expected subsets for M, Q, Y.
    - Verify dev server runs cleanly.
