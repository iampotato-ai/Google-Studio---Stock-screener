# Implementation Plan & Tasks: Bull Snort Performance Backfill Job

## Phase 2: Technical Plan

### Major Components & Dependencies
1. **Backfill Engine (`src/utils/bullSnortBackfill.ts`)**:
   - Manages backfill job state (`running`, `totalDates`, `processedDates`, `currentDate`, `totalPicks`, `error`, `startedAt`, `finishedAt`).
   - Queries `DailyBar` records from Prisma sorted by trade date.
   - Evaluates Bull Snort qualification logic per trading date using historical bar slices up to that date.
   - Computes forward price performance (ret_1w, ret_2w, ret_1m, ret_3m, max gain, max drawdown, status) for each candidate using subsequent bars up to the latest date.
   - Persists snapshots and picks into `data/bull_snort_tracker.json` via atomic writes.
   - Uses `setImmediate` / asynchronous chunking between dates so the event loop remains responsive.

2. **API Routes (`server.ts`)**:
   - `POST /api/bull_snort/performance/backfill` & `POST /api/v1/bull_snort/performance/backfill`: Initiates background job with `{ lookbackDays?: number, clean?: boolean }`.
   - `GET /api/bull_snort/performance/backfill/status` & `GET /api/v1/bull_snort/performance/backfill/status`: Returns current progress object.

3. **Frontend UI Components (`templates/index.html`)**:
   - Add lookback selector (`30 Days`, `60 Days`, `90 Days`, `180 Days`) and trigger button (`#btn-backfill-bspf`) next to "Recalculate Live Prices" in `#bs-tab-content-performance`.
   - Add `#bspf-backfill-status-bar` progress card with animated loading spinner, active date readout, count of processed dates / total picks, and dynamic progress bar.

4. **Frontend Controller Logic (`static/js/app.js`)**:
   - Event listeners for `#btn-backfill-bspf`.
   - Polling loop `pollBullSnortBackfillStatus()` every 1.5s while job is active.
   - On completion, triggers `loadBullSnortPerformanceTab()`, re-fetches summary and picks, and shows an OpenSource UI success toast.

---

## Phase 3: Task Breakdown

- [x] **Task 1: Core Backfill Engine Service**
  - **Files**: `src/utils/bullSnortBackfill.ts`
  - **Acceptance**: Module exports `startBullSnortBackfill(options)` and `getBullSnortBackfillStatus()`, executes async iteration over dates without blocking the Node.js event loop, and writes valid snapshots/picks to `data/bull_snort_tracker.json`.
  - **Verify**: Unit execution / import check, lint validation.

- [x] **Task 2: Server API Endpoints**
  - **Files**: `server.ts`
  - **Acceptance**: Register `/api/bull_snort/performance/backfill` and `/api/bull_snort/performance/backfill/status`. Disallows concurrent backfill runs with clear 400/409 responses.
  - **Verify**: `compile_applet` and test route invocation.

- [x] **Task 3: Bull Snort Performance Tab UI**
  - **Files**: `templates/index.html`
  - **Acceptance**: UI has "📥 Run Historical Backfill" button, lookback select, and hidden `#bspf-backfill-status-bar` progress container with modern glass-panel styling.
  - **Verify**: HTML inspection and layout alignment in browser preview.

- [x] **Task 4: Frontend Polling & Auto-Refresh**
  - **Files**: `static/js/app.js`
  - **Acceptance**: Clicking the backfill button disables it, shows the status bar, polls progress until `running === false`, then updates table, KPIs, and displays toast.
  - **Verify**: Trigger backfill, observe smooth progress bar updates and table re-render.

- [x] **Task 5: End-to-End Verification & Linter Check**
  - **Files**: All touched files
  - **Acceptance**: Zero linting errors, clean applet compilation, and verified backfill results in Bull Snort performance table.
  - **Verify**: `npm run lint` and `npm run build`.
