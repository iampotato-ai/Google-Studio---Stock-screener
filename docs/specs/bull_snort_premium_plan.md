# Plan: Bull Snort Premium Quantitative Upgrades

## 1. Major Components & Dependencies
- **Nifty 500 Cache Manager**: Fetch and cache Nifty 500 index (`^CNX500` or fallback `^NSEI`) history in-memory using `yahooFinance.chart`.
- **Enhanced Mathematical Computation (`runBullSnortComputation`)**:
  - Incorporate delivery-quantity fallback & delivery volume ratios.
  - Align stock dates with Nifty 500 dates to compute Relative Strength ratios, 126-day change, and SMA 20 vs 50 status.
  - Group daily bar history into weekly bars, calculate 30-week SMA, and run Stan Weinstein's Stage classification algorithm.
  - Gate daily breakout signal based on constructive weekly stages.
- **Enhanced REST Endpoint**: Modify the screen endpoint to fetch the cached index and run the enhanced computation.
- **Upgraded UI Renderers**:
  - **Table Headers** in `templates/index.html`: Add columns with sorting capabilities for Delivery %, Delivery Vol Ratio, RS Change %, RS Trend, and Weekly Stage.
  - **Table Cells** in `static/js/app.js`: Format values, add custom colorful badges for stages/trends, and hook up sorting keys.

---

## 2. Implementation Order
1. **Prerequisite**: View existing `server.ts` lines around the screening endpoint and `runBullSnortComputation` to ensure perfect code replacement.
2. **Backend implementation**: Update `server.ts` with Nifty 500 fetch, enhanced `runBullSnortComputation` math, and index integration in the screening API.
3. **Validation 1**: Run `npm run lint` and `npm run build` to verify backend compilation.
4. **Frontend implementation**: Update `templates/index.html` table headers and update `static/js/app.js` cell rendering & sorting.
5. **Validation 2**: Compile and run checks.

---

## 3. Risks & Mitigations
- **Network Latency**: Fetching Nifty 500 from Yahoo Finance on every stock evaluation would crash performance.
  - *Mitigation*: Fetch the index exactly once and keep it in an in-memory cache variable (`nifty500Cache`), or fetch it once at the start of the `/api/bull_snort/screen` handler and pass it to all concurrent worker routines.
- **Unaligned Calendar Closes**: Indian stock market holidays can cause mismatches between stock daily bar dates and Nifty 500 dates.
  - *Mitigation*: Build a robust closest-date mapping lookup function or fallback to the nearest historical date.
- **Short History**: Some stocks (e.g. recent IPOs) have fewer than 200 daily bars or 30 weekly bars.
  - *Mitigation*: Gracefully return `null` or skip stage analysis for symbols with insufficient historical bars.
