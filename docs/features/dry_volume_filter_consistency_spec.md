# Spec: Dry Volume Filter (M, Q, Y) Consistency Across Screener Application

## Objective
Verify, align, and ensure end-to-end consistency of the Dry Volume filter (M - Month Low Vol, Q - Quarter Low Vol, Y - Year Low Vol, and Orange Bar Dry Volume) across all screener workspaces:
1. **Main Screener Table** (`#volume-filter-dropdown`, `/api/scan`)
2. **Bull Snort Screener > Performance & Scan History** (`#bspf-volume-filter-dropdown`, `/api/bull_snort/performance/picks`, `bullSnortTracker.ts`)
3. **Momentum Confidence Score™ (MCS)** (`#mcs-volume-filter-dropdown`, `/api/scores`, `renderMCSTable`)
4. **Episodic Pivot Screener > Performance & Scan History** (`#eppf-volume-filter-dropdown`, `/api/ep/performance/picks`, `epPerformanceTracker.ts`)
5. Also ensure calculation sanity for **Max Gain** and **Return** in forward performance trackers so current return never exceeds max peak gain.

## Current State & Issues Identified
1. **Momentum Confidence Score™ (MCS)**:
   - UI dropdown `#mcs-volume-filter-dropdown` in `templates/index.html` only had `ppv`, `vol-surge`, `dry-vol`. It was missing `dry-vol-m`, `dry-vol-q`, `dry-vol-y`.
   - Event listener for `#mcs-volume-filter-dropdown` in `templates/index.html` didn't push labels for `dry-vol-m`, `dry-vol-q`, `dry-vol-y`.
   - Tooltip fallback for `lowest_vol_period === 'M'` incorrectly defaulted to 'quarter' when description was not present.
2. **Main Screener Table**:
   - Volume filter label listener in `static/js/app.js` was missing `dry-vol-m` in the `labels` array when updating the trigger button text.
   - Tooltip fallback for 'M' in `static/js/app.js` (line 4807) defaulted to 'quarter'.
3. **Bull Snort Screener > Performance & Scan History**:
   - Volume filter label listener in `static/js/app.js` (line 23072) was missing `dry-vol-m` in `labels`.
   - `SnapshotCandidate` interface in `src/utils/bullSnortTracker.ts` missed `'M'` in type union (`'Y' | 'Q' | 'M' | null`).
   - `runBullSnortComputation` in `server.ts` and `candidatesToRecord` did not pass `lowest_vol_period` and `lowest_vol_desc` to auto-snapshot.
   - `getPerformancePicks` did not sync `lowest_vol_period` from live stock data.
   - Max Gain calculation: when live price updated `current_price` and `return_pct`, `max_gain_pct` was not updated if `return_pct > max_gain_pct`.
4. **Episodic Pivot Screener > Performance & Scan History**:
   - `src/utils/epPerformanceTracker.ts`: `buildEpPerformancePicks` did not calculate `mBars` (Month low volume: 20-bar lookback), only checking 64-bar (Q) and 251-bar (Y).
   - `lowestVolDesc` returned `null` for 'M' instead of `'Volume is the lowest on the month'`.
   - `enrichPicksWithLiveQuotes` did not sync `lowest_vol_period` from live data.
   - `filterEPPerformanceList` in `static/js/app.js`: `dry-vol` only checked `!!p.is_orange_bar`, missing `|| !!p.lowest_vol_period`.
   - `#eppf-volume-filter-dropdown` listener missed `dry-vol-m` in `labels`.
   - Tooltip fallback for 'M' in `renderEPPerformanceBody` defaulted to 'quarter'.

## Unified Architecture & Concept
- **Concept Definition**:
  - `M*` (Month Low Vol): Daily volume is the lowest in the past 21 trading sessions (1 month) or ultra-dry RVOL <= 0.45.
  - `Q*` (Quarter Low Vol): Daily volume is the lowest in the past 65 trading sessions (1 quarter) or ultra-dry RVOL <= 0.30.
  - `Y*` (Year Low Vol): Daily volume is the lowest in the past 252 trading sessions (1 year) or ultra-dry RVOL <= 0.15.
  - Hierarchy: A 1-year low volume is by definition a 1-quarter and 1-month low volume. A 1-quarter low volume is by definition a 1-month low volume.
  - Filter logic:
    - `dry-vol` (All): matches any orange bar OR any lowest volume period (`M`, `Q`, `Y`).
    - `dry-vol-m`: matches `M`, `Q`, or `Y`.
    - `dry-vol-q`: matches `Q` or `Y`.
    - `dry-vol-y`: matches `Y`.
  - Visual Badges:
    - `M*`: Purple capsule/tag `.lowest-vol-tag--month` (`#e9d5ff` on purple) with title "Volume is the lowest on the month".
    - `Q*`: Peach capsule/tag `.lowest-vol-tag--quarter` (`#fed7aa` on orange) with title "Volume is the lowest on the quarter".
    - `Y*`: Gold capsule/tag `.lowest-vol-tag--year` (`#fef08a` on yellow) with title "Volume is the lowest on the year".
  - Label format on multiselect buttons:
    - `ppv`: 🔵 PPV
    - `vol-surge`: 🟢 Surge
    - `dry-vol`: 🟠 Dry
    - `dry-vol-m`: 🟣 Dry (M*)
    - `dry-vol-q`: 🟠 Dry (Q*)
    - `dry-vol-y`: 🟡 Dry (Y*)

## Commands
- Build: `npm run build`
- Server Restart: dev server on port 3000

## Boundaries
- Always: Ensure all 4 screeners support multi-select filtering with consistent labels, badges, and hierarchical logic.
- Always: Ensure Max Gain is strictly >= Return.
