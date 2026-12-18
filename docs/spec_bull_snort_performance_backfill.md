# Spec: Bull Snort Performance Tab Historical Backfill Job

## Objective
Enable users to trigger and monitor an asynchronous, institutional-grade historical backfill job directly from the **Bull Snort Screener -> Performance & Scan History** tab, mirroring the existing EP Screener backfill preparation workflow. 

Currently, Bull Snort scans are either recorded live day-by-day or generated via manual offline command-line scripts (`app/applet/scripts/backfill_bull_snort_history.ts`). Users require a self-contained, real-time-observable backfill engine accessible right from the Bull Snort Performance UI that:
1. Re-evaluates historical daily market bars (from Prisma / SQLite daily bars database) across historical trading sessions.
2. Identifies Bull Snort institutional accumulation patterns (Volume Pivots, Volume Surges $\ge 2.2\times$, 200 DMA proximity, healthy basing, delivery percentage threshold).
3. Computes forward return metrics (1-week, 2-week, 1-month, 3-month, max peak gain, max drawdown, Nifty 500 alpha, and milestone statuses like WINNER, MULTI_BAGGER, STOPPED_OUT).
4. Persists cohorts into `data/bull_snort_tracker.json` with thread/process-safe locking.
5. Provides a live visual status bar with real-time percentage progress, current date being scanned, pick counter, and automatic UI table/metric refresh upon completion.

---

## Tech Stack
- **Backend**: Node.js, Express, TypeScript, Prisma ORM (`DailyBar` model / SQLite / Cloud SQL), `yahoo-finance2`.
- **Storage**: `data/bull_snort_tracker.json` (snapshots and picks records).
- **Frontend**: Vanilla JavaScript (`static/js/app.js`), HTML/Nunjucks templates (`templates/index.html`), Tailwind CSS classes, OpenSource UI toast notifications.

---

## Commands
- **Dev Server**: `npm run dev`
- **Lint Check**: `npm run lint`
- **Build Applet**: `npm run build`
- **Verify Script (optional CLI run)**: `npx tsx src/utils/bullSnortBackfillWorker.ts`

---

## Project Structure
- `src/utils/bullSnortBackfill.ts`: Core backfill execution engine, job state tracking (`running`, `totalDates`, `processedDates`, `currentDate`, `totalPicks`, `error`), and batch processing loop.
- `src/utils/bullSnortTracker.ts`: Tracker persistence layer and performance summary/pick filters.
- `server.ts`: Express routes:
  - `POST /api/bull_snort/performance/backfill` (Trigger backfill with optional lookback days or date range)
  - `GET /api/bull_snort/performance/backfill/status` (Poll real-time progress)
  - `POST /api/bull_snort/performance/backfill/cancel` (Optional abort/cancel signal)
- `templates/index.html`: UI additions inside `#bs-tab-content-performance`:
  - `btn-backfill-bspf`: "📥 Run Historical Backfill" trigger button with lookback options.
  - `#bspf-backfill-status-bar`: Glass panel progress bar with animated spinner, active date indicator, pick count, and percent bar.
- `static/js/app.js`: Client-side controllers:
  - `triggerBullSnortBackfill()`, `pollBullSnortBackfillStatus()`, `renderBullSnortBackfillProgress()`, and auto-refresh of summary KPIs & table upon completion.

---

## Architecture & Data Flow

```
User clicks "📥 Run Historical Backfill"
         │
         ▼
POST /api/bull_snort/performance/backfill
  { lookbackDays: 60, clean: false }
         │
         ▼
Sets job state: { running: true, processed: 0, total: N, currentDate: ... }
Runs async chunked generator in background (yielding event loop)
         │
         ├────────────────────────────────────────┐
         ▼                                        ▼
Client polls GET .../backfill/status      Processes Daily Bars:
(every 1.5s - 2s)                         1. Queries DailyBar by tradeDate
Updates UI Progress Bar & Counts          2. Evaluates runBullSnortOnSlice()
                                          3. Computes forward returns & alpha
                                          4. Updates store.snapshots & store.picks
                                          5. Flushes atomic save to JSON
         │                                        │
         ▼                                        ▼
Job finishes (running: false) ◄───────────────────┘
Client detects completion:
- Hides progress bar
- Shows success toast
- Automatically reloads Performance Summary & Table
```

---

## Code Style & Conventions
- Pure TypeScript on server with type-safe interfaces.
- Non-blocking asynchronous chunking (using `setImmediate` or micro-pauses between date cohorts) to prevent starving the Express HTTP event loop.
- Error resilience: Individual date or ticker computation failures are logged without terminating the overall job.
- Clean vanilla JS in `static/js/app.js` with defensive DOM element checks.

---

## Testing Strategy
1. **Compilation & Linting**: `npm run lint` and `npm run build` must succeed without warnings or errors.
2. **Status Endpoint Polling**: Verify `GET /api/bull_snort/performance/backfill/status` responds correctly when idle and when running.
3. **Execution Verification**: Trigger a 30-day or 60-day backfill, observe real-time progress transitions in the UI, and verify generated picks in the table.
4. **Resilience Test**: Verify triggering backfill while a job is already in progress returns an informative `{ error: "Backfill is already running" }` with 409/400 status.

---

## Boundaries
- **Always**:
  - Maintain data integrity with atomic writes (temporary file + rename) for `data/bull_snort_tracker.json`.
  - Provide live progress feedback to the user without freezing the UI or server.
  - Refresh filters and table smoothly upon completion.
- **Ask First**:
  - Modifying the underlying database schema (`prisma/schema.prisma`).
  - Purging existing historical picks without user confirmation.
- **Never**:
  - Block the Node.js event loop with synchronous heavy calculation loops.
  - Return mocked progress or simulated fake picks.

---

## Success Criteria
- [ ] Backend provides `/api/bull_snort/performance/backfill` (POST) and `/api/bull_snort/performance/backfill/status` (GET).
- [ ] Backend executes multi-day Bull Snort evaluation over historical daily bars without blocking HTTP requests.
- [ ] Frontend Bull Snort Performance tab displays "📥 Run Historical Backfill" button and an animated progress bar.
- [ ] Live progress accurately updates date, percentage, and total picks created.
- [ ] Completing backfill updates the summary cards (Win Rate, Total Picks, Avg Gain) and populates the table without needing a full page reload.
- [ ] TypeScript build and linter pass with zero errors.

---

## Open Questions & Assumptions
- **Assumption 1**: Default lookback will be 60 trading days (~3 months), with configurable presets (30, 60, 90, 180 days) for flexibility.
- **Assumption 2**: Backfill will merge with existing picks by default (using `date_symbol` keys), preserving existing records while updating or adding cohorts, with an optional toggle for clean overwrite if needed.
- **Assumption 3**: Calculation criteria for Bull Snort matches `runBullSnortComputation` / `app/applet/scripts/backfill_bull_snort_history.ts` (Volume Surge $\ge 2.2\times$, 200 DMA base, strong close position $\ge 0.58$, delivery $\ge 35\%$).
