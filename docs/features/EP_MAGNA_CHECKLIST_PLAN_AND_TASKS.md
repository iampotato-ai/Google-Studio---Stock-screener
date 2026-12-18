# Plan and Tasks: EP Screener MAGNA Checklist Integration

## Implementation Plan

### 1. Architectural Overview
We will implement the MAGNA checklist dynamically. When the client queries `/api/ep/today` or `/api/ep/:symbol/detail`, the server will gather the underlying fundamental metrics, price indicators, neglect scores, and recent news/events. It will evaluate the five MAGNA criteria, assign a score out of 5, and provide a detailed explanation of which gates passed.

Using a dynamic evaluation approach with batch DB fetching ensures:
- Zero risks of database schema migrations.
- Dynamic adaptation to live market price changes.
- High performance (O(1) queries using SQL `IN` operators).

### 2. Implementation Order
1. **Utility (server.ts)**: Write a robust `calculateMAGNA` helper that processes fundamentals, technicals, and news headlines.
2. **Listings API (server.ts)**: Integrate batch fetching for fundamentals and corporate events into `/api/ep/today` and inject the calculated MAGNA results.
3. **Detail API (server.ts)**: Integrate MAGNA calculations into `/api/ep/:symbol/detail` to provide in-depth checklist details.
4. **Main UI (index.html)**: Add columns or badges for MAGNA scores to the EP candidate list, and add filter toggles.
5. **Detail Popup (app.js)**: Update the EP Details Modal to display a beautiful, high-contrast, professional "MAGNA Scorecard" with explicit checks and values.
6. **Validation**: Test calculation edge cases, compile the applet, and verify no linting errors.

---

## Tasks Breakdown

### Phase 1: Backend Integration & Core Logic
- [ ] **Task 1: Add core `calculateMAGNA` function in `server.ts`**
  - Acceptance: A robust function that computes MAGNA score (0-5) and flags (`m`, `a1`, `g`, `n`, `a2`) with values.
  - Verify: Check via type compilation.
  - Files: `/server.ts`

- [ ] **Task 2: Inject MAGNA score and details into `/api/ep/today`**
  - Acceptance: Batch-fetch fundamentals and events, map MAGNA details for every listing, and return them.
  - Verify: Query `/api/ep/today` and assert `magna_score` and `magna_details` are present in JSON response.
  - Files: `/server.ts`

- [ ] **Task 3: Inject MAGNA details into `/api/ep/:symbol/detail`**
  - Acceptance: Return complete `magna` results inside the detail payload.
  - Verify: Query `/api/ep/:symbol/detail` and assert `magna` object is returned.
  - Files: `/server.ts`

---

### Phase 2: Frontend UI & Quality Center
- [ ] **Task 4: Add MAGNA columns and filters to `templates/index.html`**
  - Acceptance: Add MAGNA header column to the EP Table and a "High MAGNA Score (>=3★)" filter option/toggle.
  - Verify: Filter and column headers visible on the page.
  - Files: `/templates/index.html`

- [ ] **Task 5: Update `static/js/app.js` to render MAGNA Badges and Filters**
  - Acceptance: Render individual MAGNA letter badges (e.g., `M A G - -` or a compact star score `4/5★`) in the table rows. Support filtering by MAGNA score in the table.
  - Verify: Main EP table populated with MAGNA metrics.
  - Files: `/static/js/app.js`

- [ ] **Task 6: Design a magnificent MAGNA Scorecard in the EP Details Modal**
  - Acceptance: Create a clean, beautiful bento-grid style card panel in the modal showing the 5 pillars. Render green checkmarks and real values (e.g. "Revenue YoY: +142% [PASSED]") for each pillar.
  - Verify: Click on any symbol, check scorecard rendering.
  - Files: `/static/js/app.js`, `/templates/index.html`

---

### Phase 3: Verification & Compilation
- [ ] **Task 7: Full compilation, linting, and manual testing**
  - Acceptance: No TS errors, code runs beautifully, is accessible, and builds successfully.
  - Verify: Run `npm run lint` and compile.
  - Files: Multiple
