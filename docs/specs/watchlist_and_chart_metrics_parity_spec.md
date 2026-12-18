# Spec: Watchlist & Chart Metrics Parity and Accuracy

## Objective
Ensure 100% mathematical accuracy, consistency, and real-time parity between stock metrics displayed in the Watchlist (Table columns, Open Strength view, Stock Detail Card) and the MomentumCharts Terminal (Top Header Quote, Crosshair Legend, Badges, Trade Decision HUD, and PDH Price Line).

Regardless of whether a user is viewing a stock in the Watchlist, opening its live chart, switching timeframes (1D, 15m, 5m, 1h, 1wk), or cycling through stocks with the stepper (↑ / ↓), all core trade metrics must strictly agree.

## Core Metrics Standard & Formulas
1. **Current Market Price (CMP)**:
   - Live NSE price from real-time tick or latest trading day close.
2. **Day Change %**:
   - Trading day price percentage change vs previous day close: `((CMP - PrevClose) / PrevClose) * 100`.
   - Never show 15-minute change or 5-year change in the chart header quote.
3. **14D ATR (Average True Range)**:
   - Standard Pine Script / TradingView formula: Wilder's Running Moving Average (RMA with alpha = 1/14) over 14 daily periods.
   - Exact parity with TradingView's `ta.atr(14)`.
4. **Prior Day High (PDH) & Prior Day Low (PDL)**:
   - The exact high (`high[1]`) and low (`low[1]`) of the preceding completed daily trading session.
   - PDH Price Line on chart canvas must always sit at this price level across all intervals.
5. **Day Opening Gap %**:
   - `((TodayOpen - PrevClose) / PrevClose) * 100` with Pre-Market / Pre-Open guard.
6. **Relative Volume (RVOL %)**:
   - Pine Script exact formula: `round((today_vol / sma(volume[1], 20)) * 100)`.
   - User-approved 15% threshold: `<= 15%` sub-threshold (red), `> 15%` active (green), `>= 100%` surge (neon green).
7. **LoD % ATR**:
   - Distance of CMP from Low of Day normalized by 14-day ATR: `round(100 * (CMP - DayLow) / DailyATR)`. Target `< 68%`.
8. **Day Range % ATR**:
   - Today's High-Low range normalized by 14-day ATR: `round(100 * (DayHigh - DayLow) / DailyATR)`. Target `< 68%`.
9. **PDH Breakout Status**:
   - `CMP > PDH` (Pass / YES / ▲ Above).

## Root Causes Identified
1. `/api/chart/candles/:ticker` in `server.ts` looked for `stock` in `getStocksCached()` (~180 screener stocks). Watchlist stocks outside this pool (e.g. NRAIL, MEDANTA) were missing `stock` metadata.
2. On intraday intervals (15m, 5m, 1h) or weekly intervals (1wk), `server.ts` ran `computeRealStockIntelligence` on intraday candles, causing `stock_info` to collapse into 15-minute metrics (e.g. ATR ₹4.39, Gap 0.1%, RVOL 1190%).
3. ATR was calculated as a simple average of 14 True Ranges (`trSum / 14` = 47.31) rather than Wilder's RMA 14 ATR (38.97).
4. `/api/fetch_symbols` did not populate `open_strength`, `daily_atr`, `prev_day_high`, `rvol_pct`, or `gap_pct` on the stock objects it returned to the watchlist, forcing `app.js` to guess with fallback 90-day volume.
5. `momentum-charts.js` recalculated HUD metrics locally from `data.candles` using the active interval instead of daily intelligence and did not sync with `window.watchlistDataMap`.

## Implementation Tasks
1. In `server.ts`:
   - Enhance `computeRealStockIntelligence` to use Wilder's RMA 14 ATR.
   - In `/api/chart/candles/:ticker`, if `stock` is not in `cachedFilteredStocks` or `universe`, fetch its full metadata via TradingView scanner; ensure daily intelligence is always computed from daily data regardless of interval.
   - In `/api/fetch_symbols`, enrich all returned stocks with `daily_atr`, `prev_day_high`, `prev_day_low`, `prev_close`, `gap_pct`, `rvol_pct`, `lod_pct`, `day_range_pct`, and `open_strength`.
2. In `static/js/app.js`:
   - Ensure `evaluateOpenStrength` seamlessly consumes server-provided `open_strength` or consistent fields, updating `window.watchlistDataMap`.
   - Ensure Stock Detail Card displays correct price, change amount, change %, and Open Strength banner.
3. In `static/js/momentum-charts.js`:
   - In `updateHUD`, ensure Topbar quote price and % change always show the daily price and daily change.
   - In `updateTradeDecisionHUD`, use the verified daily metrics (`info.daily_atr`, `info.prev_day_high`, `info.rvol_pct`, `info.gap_pct`, `lod_pct`, `day_range_pct`, etc.) and synchronize with `window.watchlistDataMap[state.ticker]`.
   - Ensure the PDH line on the chart uses the true daily PDH level across all intervals.
   - Sync live tick updates with both the chart HUD and `window.watchlistDataMap`.

## Verification
- Test `/api/fetch_symbols` for watchlist stocks (e.g. NRAIL, MEDANTA, RELIANCE) and verify `open_strength` and metrics.
- Test `/api/chart/candles` for 1d and 15m intervals and verify `stock_info` matches daily metrics.
- Verify Watchlist table, Stock Detail Card, and Chart HUD display identical values for Gap, RVOL, LoD, Range, ATR, and PDH.
