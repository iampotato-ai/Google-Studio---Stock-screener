# Spec: Watchlist Keyboard Cycling & Chart Stepper Navigation

## Objective
Fix the keyboard shortcut navigation (↑ / ↓ and J / K) and stepper arrow buttons on the MomentumCharts terminal so that cycling navigates exclusively through the stocks on the user's currently selected watchlist, rather than defaulting to hardcoded screener stocks (`RELIANCE`, `TCS`, `HDFCBANK`, etc.). Additionally, display the user's active watchlist position in the `#mc-cycle-counter` indicator (e.g. `3 / 12`) and support keyboard arrow navigation on the Watchlist workspace table.

## Problem Analysis
1. In `static/js/momentum-charts.js`, the keyboard handlers for `ArrowUp` / `k` and `ArrowDown` / `j` invoked `cycleTicker(direction)`.
2. `cycleTicker` solely queried `state.screenerTickers`, which was initialized with `['RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', ...]`, and `updateScreenerTickersList` only extracted rows from the screener table (`window.stocksData`), completely ignoring `window.watchlistStocks`, `watchlistSections`, and the current watchlist database.
3. When the user was on the live chart and pressed Down Arrow, it moved from the initial stock to `TCS`, then `HDFCBANK`, ignoring whatever stocks were in their current active watchlist.
4. `#mc-cycle-counter` remained static (`-- / --`) without reflecting the current watchlist item index.

## Solution Architecture
1. **Dynamic Watchlist Resolution (`updateWatchlistTickersList`)**:
   - Priority 1: Read rendered rows from `#watchlist-sections .watchlist-row`, preserving any custom section sort or manual ordering applied by the trader.
   - Priority 2: Read `window.watchlistStocks` synced by `syncWatchlistStocksFlat()` in `app.js`.
   - Priority 3: Read sections from `window.watchlistSections`.
   - Priority 4: Read cached symbols from `safeStorage.getItem('tv_watchlist_stocks')` / `localStorage`.
   - Priority 5: Asynchronously fetch from `/api/watchlist` (specifying `tv_active_watchlist_id` if present) to ensure synchronization even on direct page loads.
2. **Watchlist-Aware `cycleTicker(direction)`**:
   - Queries `updateWatchlistTickersList()`.
   - If watchlist contains stocks:
     - Identifies current stock index in the watchlist.
     - If current stock is not on watchlist (e.g., custom search), Down arrow moves to index 0 and Up arrow moves to the last index.
     - Loops seamlessly (`newIndex = (idx + direction + length) % length`).
     - Loads chart for target stock via `loadChartData(targetTicker)`.
     - Updates `#mc-cycle-counter` (e.g. `2 / 8` with full tooltip).
   - If watchlist is empty, alerts the user with a friendly notification toast.
3. **Synchronized Events**:
   - Listens to `watchlist-updated` custom DOM events dispatched by `app.js` whenever stocks are added, removed, reordered, or when watchlists are switched.
   - Synchronizes `state.watchlistTickers` and refreshes `#mc-cycle-counter` on chart load.
4. **Watchlist Tab Keyboard Accessibility**:
   - In `app.js`, when `activeWorkspace === 'watchlist'`, allow `ArrowDown` and `ArrowUp` to navigate through watchlist rows with highlight and detail card update, and `Enter` or `C` to open that stock's chart.

## Success Criteria
- [x] Pressing `ArrowDown` / `ArrowUp` or `j` / `k` on the live chart cycles through the stocks on the user's current watchlist.
- [x] Stepper buttons (`#mc-btn-prev-ticker` and `#mc-btn-next-ticker`) cycle through the current watchlist.
- [x] `#mc-cycle-counter` displays the accurate position (e.g. `1 / 5`) and tooltip for the active watchlist.
- [x] Switching active watchlists automatically updates the cycling sequence.
- [x] If the current watchlist is empty, a clear message is provided without cycling to unrelated hardcoded stocks.
