# Plan: EP Backtest Performance Optimization

## 1. Components & Dependencies
- **Component A: Unique Symbol Aggregating**
  - Extract unique tickers from the fetched list of candidate features matching the user's filters.
- **Component B: Batched Chunk Preloader**
  - Pre-fetch the complete series of historical `DailyBar` records for those unique symbols in sequential chunks (e.g., 50 tickers per query).
  - Index them in-memory by symbol to allow $O(1)$ lookups.
- **Component C: In-Memory Walk-Forward Simulator**
  - Match candidate dates to their indexed location in the chronological array of bars.
  - Compute `priorBars` and `futureBars` via simple array slicing.
  - Run the walk-forward trade tracking algorithm entirely in RAM.

---

## 2. Implementation Order
1. **Candidate symbols lookup:** Parse candidates from `/api/ep/backtest` and query symbols.
2. **Batch Preloading:** Add the batch query logic to retrieve all daily bars for unique candidate symbols.
3. **Array Slicing replacements:** Replace the sequential DB queries inside `for (const cand of candidates)` with exact array slice equivalents.
4. **Pre-computed prices map:** Eliminate the `barsChunk` database query and populate `pricesMap` directly from the pre-loaded symbols map.
5. **Compilation and linting verification:** Run compile and lint checks to ensure correctness.

---

## 3. Risks & Mitigations
- **Risk:** High memory usage if too many symbols are queried.
  - *Mitigation:* The unique symbols count is naturally capped by the symbols that actually had an EP breakout within the date range. Furthermore, we load only the required records and index them efficiently.
- **Risk:** Handling cases where `featDate` doesn't fall exactly on a trading date.
  - *Mitigation:* Implement a robust fallback that searches for the closest historical trading day before or on `featDate`.

---

## 4. Verification Checkpoints
- **Checkpoint 1:** Successful typescript linting.
- **Checkpoint 2:** Successful build compilation of the whole project.
- **Checkpoint 3:** Live manual test clicking "Run Backtest" in the frontend to observe the near-instant completion speed.
