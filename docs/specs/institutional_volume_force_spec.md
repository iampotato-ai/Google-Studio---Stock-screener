# Spec: Institutional Volume Force & Liquidity Overlay

## Objective
To equip the MomentumScan stock screener with professional, Bloomberg Terminal-inspired parameters—**Institutional Volume Force (IVF)** and **Liquidity Tiering**—allowing swing and intraday traders to instantly verify whether price breakouts are supported by massive institutional accumulation ("Sponsorship") or are merely retail-driven, low-liquidity spikes.

### User Stories / Acceptance Criteria
- **As a Momentum Trader**, I want to see a rating of the current day's institutional buying force based on combined volume and price location, so I can avoid buying "fakeouts" (breakouts on thin volume or weak close).
- **As an Institutional Trader**, I want to know the exact liquidity tier (Tier 1 to Tier 4) based on average daily turnover in Crores, so I can ensure my trade size fits the liquidity profile of the stock.
- **As a User**, I want to see these metrics beautifully highlighted both inside the main screener table columns and within the interactive Stock Detail Drawer.

---

## Tech Stack
- **Backend**: Node.js / Express / TypeScript (Server-side calculation)
- **Frontend**: Vanilla JavaScript / HTML5 / CSS (Tailwind variables)
- **Styling**: Tailwind utility classes, custom styled elements for glassmorphism panels

---

## Commands
- **Dev Server**: `npm run dev`
- **Linter**: `npm run lint`
- **Compiler/Build**: `npm run build`

---

## Project Structure
- `/server.ts` - Process, calculate and append institutional metrics (`ivf_score`, `ivf_level`, `liquidity_tier`, `cloc`) inside `getTradingViewStocks`.
- `/templates/index.html` - Define the layout of the "Institutional Order Flow" details block in the Stock Drawer.
- `/static/js/app.js` - Dynamically populate the drawer details section and manage column configuration toggles.

---

## Code Style & Algorithms

### Metric Calculations (Server-side `/server.ts`)
```typescript
// 1. Close Location Value (CLOC) - between 0.0 and 1.0
const cloc = high > low ? (close - low) / (high - low) : 0.5;

// 2. Institutional Volume Force Score (IVF)
const ivf_score = Math.round(rvol * cloc * 100) / 100;

// 3. Classify IVF Level
let ivf_level = "Normal";
let ivf_label = "Retail Rotation";
if (rvol >= 2.0 && cloc >= 0.7) {
  ivf_level = "Ultra-High";
  ivf_label = "Institutional Block Accumulation";
} else if (rvol >= 1.2 && cloc >= 0.6) {
  ivf_level = "High";
  ivf_label = "Active Institutional Accumulation";
} else if (rvol >= 0.8 && cloc >= 0.5) {
  ivf_level = "Above Average";
  ivf_label = "Steady Accumulation / Support";
} else if (rvol < 0.5) {
  ivf_level = "Anemic";
  ivf_label = "Anemic Order Flow";
}

// 4. Classify Liquidity Tier (Average Daily Turnover in Crores)
const avg_turnover_cr = Math.round(((close * avg_vol) / 10000000) * 100) / 100;
let liquidity_tier = "Tier 4";
let liquidity_label = "Low Liquidity (Retail)";
if (avg_turnover_cr >= 50) {
  liquidity_tier = "Tier 1";
  liquidity_label = "Ultra-Liquid (Mega Institutions)";
} else if (avg_turnover_cr >= 10) {
  liquidity_tier = "Tier 2";
  liquidity_label = "High Liquidity (Mid Institutions)";
} else if (avg_turnover_cr >= 2) {
  liquidity_tier = "Tier 3";
  liquidity_label = "Medium Liquidity (HNIs/Boutique)";
}
```

---

## Testing Strategy
- **Linter & Compiler Checks**: Ensure that new fields do not introduce syntax or compilation errors.
- **Manual Verification**: Run the app locally and click on a stock. Confirm the "Institutional Order Flow" card loads in the drawer, displays correct values, and features clean, Bloomberg-inspired colors.
- **Column Verification**: Confirm both `Volume Force` and `Avg Turnover (Cr)` columns can be enabled via the columns panel and render accurate, sorted values in the screener.

---

## Boundaries
- **Always**: Keep formulas simple, performant, and self-contained on the server-side.
- **Ask first**: N/A
- **Never**: Introduce any complex, heavy client-side calculations that slow down rendering.

---

## Success Criteria
- [ ] Server computes `ivf_score`, `cloc`, `ivf_level`, `ivf_label`, `liquidity_tier`, and `liquidity_label` for every stock in the scan.
- [ ] Main Screener table supports a clean view of `Volume Force` column with custom badges representing institutional levels.
- [ ] Stock Drawer contains a dedicated expandable section `<details>` titled "Institutional Order Flow" displaying the rating, average daily turnover, close location percentage, and an analytical tooltip.

---

## Open Questions
- Do we want custom threshold sliders for IVF on the screener? *Decision: For this phase, we keep it as display columns/details overlays to maintain a pristine, highly focused UI.*
