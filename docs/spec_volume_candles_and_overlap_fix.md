# Spec: Volume Candles & Chart Scale Separation (Overlap Fix)

## Objective
The user reported two key issues and requested specific changes to the MomentumScan charting workspace:
1. **Fix Volume Overlap**: Currently volume bars overlap the candlesticks because the overlay price scale was not constrained with proper margins, causing volume bars to shoot up through the candlesticks.
2. **Add Volume Candles Feature**: Add a "Volume Candles" chart capability where candlestick widths are dynamically scaled based on relative volume (RVOL), allowing instant visual identification of institutional accumulation / volume breakouts vs low-conviction drift.
3. **Remove EP Flags & RS vs Nifty**: As requested ("you can remove EP flags, RS v Nifty"), remove the Mansfield Relative Strength vs NIFTY 50 sub-pane chart, the RS toggle chip, the RS crosshair legend readout, and the Episodic Pivot (EP) flag markers and toggle chip. This also gives the main price and volume chart full vertical height.

## Tech Stack
- **Frontend**: TradingView LightweightCharts (v5.2.1 standalone build), HTML5 Canvas 2D Rendering Context, CSS3 Flexbox.
- **Backend / API**: Existing `/api/chart/candles/<ticker>?interval=<tf>` endpoint providing OHLCV data and benchmark feeds.

## Commands
- Run server: `npm run dev` or `python run.py`
- Compile / Verification: `compile_applet`

## Project Structure
- `static/js/momentum-charts.js`: Core charting engine implementing `VolumeCandlesPaneView`, `VolumeCandlesPaneRenderer`, scale margin separation, toolbar toggles, and crosshair coordination.
- `templates/index.html`: Chart header toolbar (removing EP & RS chips, adding Vol Bars & Volume Candles chips), crosshair readout bar, and chart container layout.
- `static/css/momentum-charts.css`: Layout styling adjustments ensuring full-height main chart container and responsive canvas presentation.

## Code Style
- Vanilla ES6+ JavaScript, strict mode.
- Clean separation of concerns with CustomSeries plugin architecture matching LightweightCharts v5 specification.
- Resilient error handling and defensive checks for DOM elements and library APIs.

## Testing Strategy
- Verify that price candlesticks are bounded within top 72% (`scaleMargins: { top: 0.06, bottom: 0.28 }`).
- Verify that volume histogram bars are strictly bounded in the bottom 18% (`scaleMargins: { top: 0.82, bottom: 0.0 }`).
- Verify that Volume Candles toggle cleanly renders dynamic width candles scaled by RVOL with surge highlights.
- Verify that EP markers and RS sub-pane are removed without runtime errors or console warnings.
- Run `compile_applet` to ensure syntax, build, and asset integrity.

## Boundaries
- **Always do**: Ensure candlestick prices and volume bars have zero vertical overlap across all zoom and price levels; maintain crosshair sync and keyboard shortcuts (1-5, J/K, Space).
- **Never do**: Remove standard candlestick capability; break existing ticker switching or timeframe selection.

## Success Criteria
1. Candlestick series and volume histogram never overlap; volume bars are constrained to the bottom 18% of the chart height.
2. Users can toggle between standard candlesticks and "Volume Candles" via the toolbar chip.
3. In Volume Candles mode, bars with high volume (>2x RVOL) render wider with institutional surge accents, while low volume bars render narrower.
4. The RS vs Nifty sub-pane and EP flags are completely removed from the UI and charting pipeline, maximizing chart canvas space.
