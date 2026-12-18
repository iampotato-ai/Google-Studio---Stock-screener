# Plan: Bull Snort CSV Ingestion Script

## Implementation Phases

### Phase 1: Script Setup and Ticker Extraction
1. Create the `scripts/ingest_bull_snort_csv.ts` file.
2. Embed the list of symbols directly into the script or write a separate JSON/CSV file. Embedding directly is the most robust way because it avoids any relative file resolution problems across environments.
3. Import Prisma Client and `yahoo-finance2` package.

### Phase 2: Core Data Fetching and Indicator Engine
1. Implement a robust fetching engine that requests historical data using `yahooFinance.historical(symbol + ".NS", { period1, period2, interval: "1d" })`.
2. Implement rolling calculations:
   - **ATR(14):** Average True Range.
   - **Relative Volume (20 & 50):** Current volume compared to the simple moving average of volume.
   - **Gap Percentage:** `(Open - PrevClose) / PrevClose * 100`.
   - **Close Location Value (CloseLoc):** `((Close - Low) - (High - Close)) / (High - Low)` normalized or calculated as `(Close - Low) / (High - Low)` depending on target.
   - **Price Change Percentage:** `(Close - PrevClose) / PrevClose * 100`.
   - **Intraday Range Percentage:** `(High - Low) / Low * 100`.

### Phase 3: DB Integration & Throttling Queue
1. Use an async loop with a sliding delay (e.g., 100ms) to pace API requests to Yahoo Finance, avoiding rate limits.
2. Insert downloaded bars in batches into the `DailyBar` table. Skip existing duplicates using `upsert` or safe conflict resolution.
3. Log progress in real-time, indicating success rates and remaining tickers.

---

## Risks & Mitigations
- **Risk:** Yahoo Finance API may return error codes for recently delisted or renamed tickers.
- **Mitigation:** Wrap each symbol fetch in a try-catch block, logging warnings on failure but allowing the rest of the ingestion queue to process uninterrupted.
