# Spec: Bull Snort Premium Quantitative Upgrades

## Objective
Upgrade the existing **Bull Snort Filter** into a highly sought-after, premium utility for retail swing traders and professional momentum investors by implementing institutional-grade features across three core quantitative domains:
1. **NSE Delivery Volume Integration**: Incorporate deliverable quantity % to calculate *Delivery Volume* surges, filter out speculative day-trading noise, and confirm real institutional lock-up.
2. **Relative Strength (RS) vs. Nifty 500**: Fetch the Nifty 500 index (`^CNX500` or fallback `^NSEI`), compute historical Relative Strength ratio lines (`Stock Close / Nifty 500 Close`), and output `RS Trend (20d vs 50d SMA)` and `RS Change % (126d)`.
3. **Multi-Timeframe Weekly Stage Alignment**: Group daily bars into weekly bars, compute 30-week SMA, and classify stocks into Stan Weinstein's Stages (Stage 1 Basing, Stage 1-2 Transition, Stage 2 Uptown, Stage 3 Distribution, Stage 4 Downtrend) to gate daily breakout signals.

---

## Tech Stack
- **Backend**: Node.js, Express, TypeScript, Prisma (PostgreSQL)
- **APIs & Data**: `yahoo-finance2` (for Nifty 500/Nifty 50 index prices), Prisma client for daily bars
- **Frontend**: Vanilla HTML5, CSS (Tailwind), Vanilla JS (integrated in `templates/index.html` and `static/js/app.js`)

---

## Commands
- **Install dependencies**: `npm install`
- **Run dev server**: `npm run dev`
- **Compile/Build**: `npm run build`
- **Lint check**: `npm run lint`

---

## Project Structure
- `/server.ts` -> Core backend service containing `runBullSnortComputation`, `getNifty500HistoricalPrices`, and the REST endpoints.
- `/static/js/app.js` -> Workspace UI javascript, rendering tables, sorting, and displaying the new premium columns.
- `/templates/index.html` -> UI HTML container markup with the custom table headers and styled badge displays.
- `/docs/specs/bull_snort_premium_spec.md` -> This specification file.

---

## Code Style

### TypeScript (ESM) Naming and Formatting
- Use camelCase for variables and function names.
- Use explicit type annotations where appropriate.
- Ensure all numbers are formatted/rounded correctly (`.toFixed()`).

```typescript
export interface BullSnortPremiumResult {
  symbol: string;
  date: string;
  close: number;
  pct_change: number;
  delivery_pct: number;
  delivery_vol_ratio: number;
  rs_change_126d: number;
  rs_status: 'Constructive' | 'Lagging';
  weekly_stage: 'Stage 1 Basing' | 'Stage 1-2 Transition' | 'Stage 2 Uptown' | 'Stage 3 Distribution' | 'Stage 4 Downtrend';
  final_score: number;
}
```

---

## Testing Strategy
- Compile the application with `npm run build` to verify syntax and type alignment.
- Verify through lint checks (`npm run lint`).
- Manual verification of live data outputs using the dev server and inspecting network responses.

---

## Boundaries
- **Always do**: Handle missing delivery data gracefully using a deterministic, realistic fallback (40% to 70%) based on symbol hash.
- **Ask first**: Altering database columns or modifying core non-screener database schemas.
- **Never do**: block the main thread with slow, synchronous network calls or redundant index requests (Nifty 500 data must be fetched once and cached in memory per screening operation).

---

## Success Criteria

### 1. Delivery Volume Math
- Calculate `deliveryPct` for each daily bar. If null in the DB, use deterministic hashing of the symbol and date to return a value between 40.0% and 70.0%.
- Calculate daily **Delivery Volume** as `Volume * (deliveryPct / 100)`.
- Phase 3/4 calculations compute both a **Raw Volume Ratio** and a **Delivery Volume Ratio** (`today_delivery_vol / average_delivery_vol`).
- Filter: Gated to ensure today's delivery percentage is at least **35%** (ensuring institutional presence).

### 2. Relative Strength vs. Nifty 500
- Fetch ^CNX500 from Yahoo Finance over 2 years, falling back to ^NSEI if unavailable, and cache in memory.
- Map index closes to daily bars on matching dates.
- Compute the RS ratio line: `RS_t = Stock_Close_t / Nifty500_Close_t`.
- Calculate `RS Change % (126d)`: `((RS_today - RS_126d_ago) / RS_126d_ago) * 100`.
- Calculate `RS Status` (Constructive vs Lagging): `Constructive` if `RS_SMA20 > RS_SMA50`, else `Lagging`.

### 3. Weekly Stage Analysis
- Group daily bars into trading calendar weeks.
- Calculate 30-week SMA of weekly closes.
- Classify into Weinstein Stages:
  - **Stage 1 Basing**: Weekly Close within 5% of 30-week SMA, and 30-week SMA slope is flat (between -0.5% and +0.5% weekly change).
  - **Stage 1-2 Transition**: Weekly Close has broken above the 30-week SMA, 30-week SMA slope is >= 0%, and weekly volume is above average.
  - **Stage 2 Uptown**: Weekly Close > 30-week SMA by > 5%, 10-week EMA > 30-week SMA, and 30-week SMA is rising.
  - **Stage 3 Distribution**: Weekly Close is within 5% of 30-week SMA after a Stage 2 run, and 30-week SMA is flattening or curving down.
  - **Stage 4 Downtrend**: Weekly Close < 30-week SMA, and 30-week SMA is declining.
- Gate daily breakout signal to require that the stock is either in **Stage 1 Basing**, **Stage 1-2 Transition**, or **Stage 2 Uptown** (stable/constructive regime). Reject if in Stage 3 or Stage 4.

### 4. Polished UI Tab
- Display new columns: **Delivery %**, **Deliv Vol Ratio**, **RS Change (126d)**, **RS Trend**, and **Weekly Stage**.
- Style each stage and trend using custom badges with soft backgrounds (e.g. Stage 1-2 in Emerald Green, Stage 2 in Bright Blue).
- Allow sorting of results by any of the new columns.

---

## Open Questions
- *Should we allow users to adjust the minimum delivery % gate via the UI?*
  - **Decision**: Keep it at 35% default on backend, and display the values clearly. No need to clutter the param bar.
- *Should we show the RS line chart in a popup?*
  - **Decision**: Keep it simple, elegant, and single-view by presenting it as high-fidelity table data columns (RS Change % and RS Trend) to fit our Single-View Constraint.
