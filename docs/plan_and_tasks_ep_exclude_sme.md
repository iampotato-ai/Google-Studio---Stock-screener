# Plan & Tasks: EP Screener "Exclude SME" Toggle

## Implementation Plan

1. **SME Symbols Cache & Detection (Backend)**:
   - Read `sme_symbols.json` into an in-memory `Set<string>` in `server.ts`.
   - Provide `isSmeStock(symbol: string): boolean`.
   - Schedule periodic refresh (every 6 hours) from `https://www.nseindia.com/api/live-analysis-emerge` to keep up with newly listed Emerge stocks.

2. **Backend API Filtering (`/api/ep/today`)**:
   - Parse `exclude_sme = req.query.exclude_sme === 'true' || req.query.exclude_sme === '1'`.
   - Attach `is_sme: isSmeStock(f.symbol)` to all EP candidates.
   - If `exclude_sme` is enabled, filter candidate listings prior to pagination and update total and confidence breakdown counts accordingly.

3. **Backend Detail Endpoint (`/api/ep/:symbol/detail`)**:
   - Ensure `is_sme: isSmeStock(symbol)` is included in the detail response.

4. **Frontend UI Toggle (`templates/index.html`)**:
   - Add the "Exclude SME" toggle switch in the EP Screener filter toolbar next to Market Cap.
   - Style cleanly with modern Tailwind/CSS classes matching the existing filter bar theme.

5. **Frontend Logic & Persistence (`static/js/app.js`)**:
   - Add `exclude_sme: false` to `epActiveFilters`.
   - Restore saved value from `localStorage.getItem('ep_exclude_sme')` on load.
   - Add change listener to `#filter-ep-exclude-sme` to update `epActiveFilters.exclude_sme`, save to `localStorage`, and call `fetchEPListings()`.
   - In `fetchEPListings()`, append `exclude_sme=true` to `URLSearchParams` when enabled.
   - In `renderEPListingsTable()`, render a clean amber `SME` pill badge next to the ticker if `item.is_sme` is true.

---

## Discrete Tasks

- [ ] **Task 1: Backend SME Cache & /api/ep/today Integration**
  - Acceptance: `server.ts` loads `sme_symbols.json`, `/api/ep/today` attaches `is_sme` flag, and `?exclude_sme=true` excludes SME stocks from listings and summaries.
  - Verify: Query `/api/ep/today?exclude_sme=true` and confirm all 10 SME stocks are excluded while 64 mainboard stocks remain.
  - Files: `server.ts`

- [ ] **Task 2: Frontend Filter Bar Toggle in templates/index.html**
  - Acceptance: Filter bar contains an "Exclude SME" checkbox toggle element with label.
  - Verify: Check element exists in HTML DOM and matches visual styling.
  - Files: `templates/index.html`

- [ ] **Task 3: Frontend Event Handling, Persistence & SME Badge in static/js/app.js**
  - Acceptance: Toggle changes trigger `fetchEPListings()`, state is saved to `localStorage`, and SME stocks display an `SME` badge when shown.
  - Verify: Toggle state persists across page reload, table rows show badge when unchecked and filter out when checked.
  - Files: `static/js/app.js`

- [ ] **Task 4: Build Verification & End-to-End Testing**
  - Acceptance: `npm run build` succeeds, API endpoints return expected responses, and test script validates both states.
  - Verify: Run test script hitting `/api/ep/today` with `exclude_sme=false` and `exclude_sme=true`.
  - Files: N/A
