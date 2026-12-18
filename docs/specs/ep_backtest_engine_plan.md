# Plan: EP Screener Backtest Engine Implementation

This plan outlines the architecture and execution steps to restore the Episodic-Pivot (EP) Screener's data import and walk-forward simulation engine in our full-stack Node.js environment.

## 1. Technical Analysis & Architecture

### A. Data Preparation (Import)
When the user clicks the "Import" button, the frontend sends a `POST` request to `/api/ep/backtest/prepare`.
- **Symbols Resolving:** We will parse `symbols` parameter to handle arrays and comma-separated strings. If empty, we load from `epFeature` and `epWatchlist` tables + default high-momentum Indian stocks.
- **Yahoo Finance Chart Sourcing:** Query `yahooFinance.chart` with `1d` interval over a 2-year window (configurable).
- **Technical Indicator Pre-calculation:**
  - True Range ($TR = \max(H - L, |H - C_{prev}|, |L - C_{prev}|)$).
  - ATR-14 (14-period simple average of True Range).
  - Volume-20 ($V_{20}$ simple average of volume over last 20 days).
  - Volume-50 ($V_{50}$ simple average of volume over last 50 days).
- **PostgreSQL Persistence:** Perform a transaction or upsert operation into the `DailyBar` table for each bar.

### B. Status Polling
We will modify `/api/ep/backtest/prep_status` to return:
```json
{
  "success": true,
  "running": true/false,
  "processed": 10,
  "total": 100,
  "current_symbol": "RELIANCE",
  "error": null,
  "status": { ... }
}
```
This ensures compatibility with the frontend polling mechanism (which reads `status.running` directly from the top level) and python test utilities.

### C. Trade Simulation & Compounding Math
When the user runs the backtest (`POST /api/ep/backtest`):
1. **Query Candidates:** Fetch matching records from the `epFeature` table (based on `from_date`, `to_date`, `min_ep_score`, `ep_type`).
2. **Fetch Bars Context:** For each breakout, query `DailyBar` for:
   - Prior 25 bars (to calculate ATR/MA context).
   - Future 120 bars (to walk-forward trade management).
3. **Walk-Forward Loop:**
   - **Entry:** Day-2 Market Open (`DAY1_OPEN`) or Day-2 Market Close (`DAY1_CLOSE`).
   - **Stop:** Day-1 Low (`DAY1_LOW`), 5-day Swing Low (`STRUCTURE_LOW`), or 2x ATR from EP Close (`ATR_2X`).
   - **Exits:**
     - `FIXED_PCT`: Target +20% or initial stop.
     - `20D_MA`: Close below 20-EMA/SMA.
     - `SWING_LOW_TRAIL`: Trail stop under lowest low of last 3 days starting Day-3.
     - `Max Hold`: Auto-exit at 60 trading days.
4. **Portfolio Cash Compounding:**
   - Sort trades by `entry_date`.
   - Iterate daily through the chronological trading timeline.
   - Allocate position size (e.g. 5% cash per trade up to 10 max concurrent positions).
   - Track daily portfolio market value to construct a realistic compounded equity curve.

## 2. Risk Mitigation
- **Empty Tables:** If `epFeature` or `DailyBar` has no data initially, we seed some standard high-momentum stocks to keep tests and simulations running.
- **Prisma Volume:** Bulk uploading hundreds of rows can be slow. We will use Prisma's `createMany` with `skipDuplicates: true` or single upsert batches to prevent database locks.

## 3. Parallelization & Sequence
- **Step 1:** Modify the preparation/import backend endpoints and indicator math.
- **Step 2:** Update status polling for dual-compatibility.
- **Step 3:** Implement complete trade simulation engine in `/api/ep/backtest`.
- **Step 4:** Compile, lint, and run manual checks.
