# Plan: EP Backtest Historical Data Ingestion & Scan Implementation

This document describes the technical plan to implement the historical EP breakout detection scanner as part of the data preparation flow.

## 1. Technical Analysis & Architecture

Currently, `/api/ep/backtest/prepare` downloads Yahoo Finance price data and updates the `DailyBar` table, but it does not generate historical `EpFeature` breakouts. The backtest simulator (`/api/ep/backtest`) searches the `EpFeature` table for candidate breakout setups, resulting in empty backtests for historical dates.

We will integrate the breakout scanner directly into the `runHistoricalBackfill` process in `/server.ts`. For each stock symbol prepared:
1. Sourced price data will be saved to the `DailyBar` table (completed).
2. We will load the full array of daily bars chronologically.
3. We will slide a window over the chronological bars to compute historical technical indicators (ATR-14, Volume SMA-20, Volume SMA-50).
4. For each daily bar (excluding the first 50 warm-up bars), we will run a breakout detection filter.
5. If a breakout matches our Episodic-Pivot (EP) rules, we will calculate the corresponding `Neglect Score`, `Catalyst Score`, and `Reprice Score`, and compute a heuristic `EP Score` and `Confidence`.
6. We will save the candidate breakout directly to the `EpFeature` table in PostgreSQL.

---

## 2. Breakout Detection & Metrics Formulas

At each chronological index `j` (for `j >= 50`):
- Let `curr` be the bar at index `j`, and `prev` be the bar at `j - 1`.
- **Gap Percent:**
  $$\text{gapPct} = \frac{\text{curr.open} - \text{prev.close}}{\text{prev.close}} \times 100$$
- **Price Change Percent:**
  $$\text{priceChangePct} = \frac{\text{curr.close} - \text{prev.close}}{\text{prev.close}} \times 100$$
- **Candle Close Location:**
  $$\text{closeLoc} = \frac{\text{curr.close} - \text{curr.low}}{\text{curr.high} - \text{curr.low}}$$ (defaults to 0.5 if high - low == 0)
- **Relative Volume (20-day SMA):**
  $$\text{avgVol20} = \frac{1}{20} \sum_{k=j-20}^{j-1} \text{bars}[k].\text{volume}$$
  $$\text{relVolume20} = \frac{\text{curr.volume}}{\text{avgVol20}}$$

### Episodic-Pivot (EP) Breakout Signal Rules:
- $\text{gapPct} \ge 3.0$
- $\text{priceChangePct} \ge 8.0$
- $\text{relVolume20} \ge 3.0$
- $\text{closeLoc} \ge 0.5$

---

## 3. Score Calculations

Once a breakout is identified on day `j`:

### A. Neglect Score
We measure how "quiet" or ignored the stock was prior to the breakout:
- **3-Month Performance:** $\text{perf\_3m} = \frac{\text{prev.close} - \text{bars}[j-63].\text{close}}{\text{bars}[j-63].\text{close}} \times 100$ (normalized: lower is better).
- **6-Month Performance:** $\text{perf\_6m} = \frac{\text{prev.close} - \text{bars}[j-126].\text{close}}{\text{bars}[j-126].\text{close}} \times 100$ (normalized: lower is better).
- **60-Day Consolidation Range:**
  $$\text{maxClose} = \max(\text{closes}[j-60 \dots j-1])$$
  $$\text{minClose} = \min(\text{closes}[j-60 \dots j-1])$$
  $$\text{range\_60d} = \frac{\text{maxClose} - \text{minClose}}{\text{avgClose}} \times 100$$ (normalized: tighter/lower is better).
- **Historical Volatility (20-day and 50-day):** Standard deviation of daily log returns over prior 20/50 days. Lower pre-breakout volatility yields a higher Neglect Score (representing a silent consolidation pattern).
- **Weighted Formula:**
  $$\text{neglectScore} = 0.30 \times n_{\text{perf\_3m}} + 0.20 \times n_{\text{perf\_6m}} + 0.25 \times n_{\text{range}} + 0.15 \times n_{\text{hv20}} + 0.10 \times n_{\text{hv50}}$$

### B. Catalyst Score
Since this is historical backfilling, we check for historical corporate events or default to standard EP catalysts:
- Search `prisma.corporateEvent` or `prisma.marketEvent` for records with the same `symbol` within $\pm 1$ day of `curr.tradeDate`.
- If found, use `event.catalystScore` or weight the event sentiment.
- Fallback: Volume EP = 65, Story EP = 85, Growth EP = 75.

### C. Repricing Score
Quantifies the sheer force and quality of the technical breakout:
- High gap, heavy relative volume, deep close location, and explosive intraday strength increase this score.
- Weighted formula:
  $$\text{repriceScore} = 0.35 \times n_{\text{gap}} + 0.35 \times n_{\text{vol}} + 0.20 \times n_{\text{close}} + 0.10 \times n_{\text{strength}}$$
- If $\text{closeLoc} < 0.5$, $\text{repriceScore}$ is capped at 30. If $\text{relVolume} < 3.0$, capped at 40.

### D. EP Score & Confidence
- Weighted Score:
  $$\text{epScore} = 0.25 \times \frac{\text{neglect}}{100} + 0.35 \times \frac{\text{catalyst}}{100} + 0.30 \times \frac{\text{reprice}}{100} + 0.10$$
- Confidence:
  - `HIGH`: $\text{epScore} \ge 0.80$ and $\text{catalyst} \ge 70$ and $\text{reprice} \ge 60$
  - `MEDIUM`: $\text{epScore} \ge 0.65$
  - `LOW`: otherwise

---

## 4. Prisma Database Insertion Pipeline

For each stock being prepared:
1. Delete any existing historical `EpFeature` records for that stock to avoid unique constraint key violations (`symbol`, `featureDate`).
2. Scan daily bars and accumulate detected `EpFeature` candidate records.
3. Insert them using a single batch `createMany` transaction block to optimize performance.

---

## 5. Risk Mitigation & Verification Checkpoints

- **Data Completeness:** Standard list of high-momentum Indian stocks (e.g., RELIANCE, TCS, INFY, ICICIBANK, GANDHAR, ELECON, ATGL) contains ample historical breakout events to build high-quality backtest runs.
- **Transaction Safety:** Wrap DB operations in a clean try-catch so that one stock's failure does not freeze the entire import queue.
- **Duplication Prevention:** A clean `deleteMany` executes before `createMany` for each stock's features, ensuring perfect idempotency.

---

## 6. Project Tasks (Breakdown)

- [ ] **Task 1: Add Historical EP Scanner inside `runHistoricalBackfill`**
  - Implement the window-slide detector on the chronological bars in `/server.ts`.
  - Calculate `Neglect`, `Catalyst`, `Reprice`, `EP Score`, and `Confidence`.
  - Persist the scanned historical breakouts into the `EpFeature` table in the database.
- [ ] **Task 2: Validation & Build Verification**
  - Compile the application and ensure lint checks are clean.
- [ ] **Task 3: Run Data Prep via UI and Validate Backtest Results**
  - Open the EP Screener, trigger the Import pipeline, wait for completion, and run backtests over multiple EP thresholds to verify successful win rates and expectancy calculations.
