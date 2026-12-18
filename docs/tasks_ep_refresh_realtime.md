# Tasks: EP Real-time Price and Indicator Updates

- [x] **Task 1**: Optimize `fetchCurrentPrice` with TradingView Cache
  - **Acceptance**: `fetchCurrentPrice` checks the TradingView live cache (`getUniverseCached()`) first to resolve current stock price.
  - **Verify**: Code compiles and lints successfully.
  - **Files**: `/server.ts`

- [x] **Task 2**: Enrich `/api/ep/today` with Real-time Metrics
  - **Acceptance**: `/api/ep/today` parses complete live stock records from `getUniverseCached()`, injecting live close, daily change %, gap %, relative volume, and recalculated close LOC into listings mapping.
  - **Verify**: API response schema is preserved and returns real prices.
  - **Files**: `/server.ts`

- [x] **Task 3**: Append Today's Live Candle to Detail Modal Charts
  - **Acceptance**: `/api/ep/:symbol/detail` maps and overlays today's live price candle into `history` using `getLatestTradingDateIST()` and live TradingView cache.
  - **Verify**: No duplicate daily candle entries are produced for the current date.
  - **Files**: `/server.ts`
