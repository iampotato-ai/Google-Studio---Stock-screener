# Spec: Pine Script RVOL (15% Threshold) & Live Trade Decision Metrics on Charts

## Objective
Provide real-time actionable trade decision metrics directly on the MomentumCharts live charting canvas.
This equips traders to instantly make high-probability execution decisions without having to flip back and forth between the Watchlist, Screener, and Chart.

The implementation strictly mirrors the user-approved Pine Script relative volume logic and open strength breakout methodology:
1. **Pine Script Exact RVOL Calculation**:
   - Volume SMA period: 20
   - Prior Volume Baseline: `avg_vol = sma(volume[1], 20)` (prior 20 completed periods, excluding current forming bar)
   - Current Relative Volume: `volpct = round((today_vol / avg_vol) * 100)` -> displayed as integer percentage `${timeFrame}_RVol: ${volpct}%` (e.g. `D_RVol: 145%`, `W_RVol: 88%`, `M_RVol: 220%`)
   - **Color Threshold: 15%** (User Approved):
     * `<= 15%`: Low volume / Sub-threshold (Red: `#ef4444`, `rgba(239, 68, 68, 0.9)`)
     * `> 15%`: Active volume / Passing threshold (Green: `#00C853` / `#10b981`)
     * `>= 100%`: Above 20D Average (Vivid Neon Green: `#00e676`)
     * `>= 200%`: Explosive Institutional Volume Surge (Purple / Royal Blue: `#8b5cf6`)
2. **Bar-by-Bar Historical RVOL on Crosshair Hover**:
   - `bar_today_vol = volume`
   - `bar_avg_vol = sma(volume[1], 20)`
   - `bar_volpct = round((bar_today_vol / bar_avg_vol) * 100)`
   - Displays in the Legend readout strip when scrubbing across bars with crosshair.
3. **Live Trade Decision Metrics HUD (Floating Chart Widget & Header Integration)**:
   - **Signal Banner**: Highlights setup verdict:
     * `⚡ HIGH CONVICTION BREAKOUT` (RVol > 15%, Above PDH, Gap Up, LoD < 68% ATR)
     * `⚡ OPEN STRENGTH QUALIFIED` (All 4 core criteria satisfied)
     * `⚠️ SUB-THRESHOLD (RVOL < 15%)` (Insufficient volume conviction)
     * `WATCH / RANGE BOUND` (Consolidating within prior range)
   - **5 Core Decision Metrics**:
     1. **RVol %**: Timeframe-aware RVOL vs 20-day prior volume SMA (Threshold: 15%)
     2. **Gap %**: Opening gap vs prior close with Pre-Market / Pre-Open guard
     3. **LoD % ATR**: Distance from low of day relative to 14-day ATR (<68% target)
     4. **Range % ATR**: Day's High-Low range relative to 14-day ATR (<68% target)
     5. **PDH Breakout**: Comparison to Prior Day High (PDH line, price level, and ▲ Above / ▼ Below status)
     6. **Intraday Bias**: 30m ORB / VWAP positioning
4. **Prior Day High (PDH) Visual Level Line**:
   - Rendered as a distinct dotted / dashed horizontal price line on the Lightweight Chart, so the trader visually spots breakouts in real time.
5. **Interactive Controls & Keyboard Shortcuts**:
   - Toolbar Toggle: `#mc-toggle-open-strength` toggles the Decision Panel on/off.
   - Keyboard Shortcut: `Alt + O` toggles the Open Strength Decision Panel.
   - Draggable / Minimizable card interface with high-contrast institutional dark theme.

## Tech Stack & Architecture
- **Backend**: Express + TypeScript (`server.ts`) computing / caching real-time stock intelligence, prior day levels, and ATR.
- **Frontend Engine**: TradingView LightweightCharts v4 (`static/js/momentum-charts.js`).
- **Styling**: `static/css/momentum-charts.css` & `static/css/style.css`.
- **UI Container**: `templates/index.html`.

## Boundaries
- **Always do**: Match the Pine Script formula `sma(volume[1], 20)` precisely; apply the approved 15% threshold; maintain sub-second performance without lag; ensure clean responsive placement that does not obscure price axis.
- **Ask first**: Changing core scoring weights or altering existing database schemas.
- **Never do**: Mock calculations or hardcode static trade signals; never block the right price scale.

## Success Criteria
- [x] Pine Script RVOL calculated using prior 20-bar SMA excluding current bar.
- [x] Color threshold strictly set to 15% (Red <=15%, Green >15%).
- [x] `${timeFrame}_RVol: ${volpct}%` label properly formatted based on active candle interval (1D -> `D_RVol`, 1W -> `W_RVol`, 1M -> `M_RVol`).
- [x] Bar hover readout displays that specific bar's RVOL % accurately.
- [x] Live Trade Decision HUD visible on the chart, displaying RVol %, Gap %, LoD % ATR, Range % ATR, PDH status, and Setup Verdict.
- [x] PDH (Prior Day High) reference level drawn on chart.
- [x] `#mc-toggle-open-strength` button and `Alt + O` shortcut toggle the Decision HUD cleanly.
