# Plan: Bull Snort Screener Migration

## Implementation Phases

### Phase 1: Mathematical Indicators & Calculation Engine
1. Implement standard helper function `scoreBaseAccumulation` in `server.ts` to detect volume pivots (local maxima) and volume surges (above rolling average volume) on close prices below DMA 200.
2. Implement `computeBullSnortFinalScore` to apply the weighted compound scoring of the four phases.
3. Implement `runBullSnortComputation` to handle:
   - Rolling 200 DMA calculation.
   - **Phase 1 Validation:** Deep downtrend (DMA distance gap $\geq 10\%$) and declining DMA slope over the last 21 days.
   - **Phase 2 Validation:** Base formation (close is not a new 10-day low, and is within 5% below DMA 200).
   - **Phase 3 Scoring:** Runs the accumulation algorithm.
   - **Phase 4 Validation:** Candlestick breakout (positive close, volume surge $\geq 3\times$ 20-day average, and strong close in top 35% of high-low range).

### Phase 2: Database & Fetch Layer
1. Create `fetchAndSaveHistoricalBars` to pull 2 years of daily quotes from `yahoo-finance2` for symbols lacking database history.
2. Calculate and populate technical values (`atr14`, `relVolume20`, `relVolume50`, `gapPct`, `closeLoc`, `priceChangePct`, `intradayRangePct`) to match the Prisma `DailyBar` database schema exactly.
3. Save/cache the bars inside the database to avoid repeat network calls.

### Phase 3: Route Handlers & Integration
1. Replace the mock implementation of `/api/bull_snort/screen` and `/api/v1/bull_snort/screen` in `server.ts` to support both GET and POST requests.
2. Ensure both the `data` and `stocks` properties are populated in the JSON payload for backward/frontend compatibility.
3. Implement `/api/bull_snort/single` for single ticker evaluation.

## Verification Checkpoints
- Run `npm run lint` or `lint_applet` after edits.
- Run `compile_applet` to verify compile-time type safety.
- Test endpoint directly in the browser or via frontend UI "Run Screen".
