# Spec: Bull Snort UI/UX High-End Presentation

## Objective
Enhance the Bull Snort Stock Screener with state-of-the-art interactive visualizations, providing institutional-grade analytical confidence to premium swing and intraday traders on the NSE (India). 

We will build:
1. **Visual Base Stage & Consolidation Shape (Sparklines)**: Embed a high-contrast mini sparkline showing the 200 DMA (dashed blue) and closing price line (solid emerald/green or ruby/red based on today's change) inside a new column in each table row. This displays base consolidation tightness directly in the table.
2. **Bespoke Gauge Visualizers**: Implement a dynamic, polished bento-grid panel inside a detail modal that breaks down the compound Bull Snort Score into four progress gauges:
   - **Downtrend Intensity**: Measures the depth and duration of the prior downtrend (using `max_gap_6mo_pct`).
   - **Base Quality (Accumulation)**: Represents institutional footprints (using `accumulation_score`).
   - **Breakout Force**: Measures today's volume surge and closing range position (using `vol_ratio` and `close_position`).
   - **Risk/Reward Ratio**: Quantifies the entry safety margin (using `current_gap_pct` to 200 DMA).
3. **Annotated Accumulation Charts**: Create an interactive candlestick chart (using D3.js or Canvas/SVG) displaying the last 150 trading days, 200 DMA, and volume bars. Highlight the precise days where **Volume Pivots** and **Institutional Surges** occurred with visual markers (e.g. green stars for institutional surges, orange triangles for volume pivots) to reveal the "footprints of big money".

---

## Tech Stack
- **Backend**: Node.js, Express, Prisma ORM (interacting with PostgreSQL)
- **Frontend**: Vanilla JS (`static/js/app.js`), Nunjucks templates (`templates/index.html`), Tailwind CSS classes, Lucide icons, and **D3.js** loaded via CDN.

---

## Commands
- **Run dev server**: `npm run dev`
- **Linter check**: `npm run lint`
- **Build applet**: `npm run build`

---

## Project Structure
- `/server.ts`: Contains the database queries and API routers. We will add the `/api/bull_snort/history` endpoint here.
- `/templates/index.html`: Contains the structural layout and CSS styling. We will add the Sparkline column to the Bull Snort table, load the D3 CDN script, and add a beautiful modal template.
- `/static/js/app.js`: Contains the client-side rendering logic. We will implement Sparkline rendering, gauge creation, and the annotated D3 candlestick chart.

---

## Architectural Changes & API design

### 1. New History Endpoint: `/api/bull_snort/history`
- **Params**: `symbol` (e.g., `RELIANCE`), plus parameters matching the screener (`vol_avg_period`, `vol_surge_min`, etc. for consistent flagging).
- **Return JSON format**:
```json
{
  "success": true,
  "symbol": "RELIANCE",
  "bars": [
    {
      "tradeDate": "2026-07-10",
      "open": 2450.0,
      "high": 2480.0,
      "low": 2445.0,
      "close": 2472.0,
      "volume": 1200000,
      "dma200": 2420.5,
      "deliveryPct": 45.5,
      "isVolumePivot": false,
      "isInstitutionalSurge": true
    },
    ...
  ]
}
```

### 2. Math/Logic Definitions for Markers:
- **Institutional Surge (Green star/marker)**:
  - `volume >= avg_volume_20 * 2.5` AND positive day (`close > open` or positive change).
- **Volume Pivot (Orange triangle/marker)**:
  - Formed when the stock is below or within 5% of the 200 DMA, and volume is a local peak (higher than volume of 2 days prior and 2 days after).

---

## Code Style
We adhere strictly to vanilla JavaScript in the frontend, clean Tailwind CSS utility classes, and standard TypeScript on the backend. No mock data will be used.

---

## Testing Strategy
1. **Linter validation**: Ensure no syntax or compilation issues occur via `npm run lint`.
2. **Build verification**: Build successfully via `npm run build`.
3. **Manual testing / E2E verification**: Ensure clicking on a row opens the detail modal with correct gauges, the candlestick chart displays successfully, and sparklines are drawn inline.

---

## Boundaries
- **Always**: Use real API endpoints and actual SQLite/PostgreSQL database records via Prisma.
- **Never**: Introduce mock data, simulated network delays, or fake success indicators.
- **Ask first**: If modifying fundamental schema parameters.

---

## Success Criteria
- [ ] Sparkline columns added and rendered correctly with 200 DMA and price.
- [ ] Clicking a table row or symbol opens an elegant, high-contrast modal displaying the selected stock.
- [ ] Four bespoke progress gauges (Downtrend Intensity, Base Quality, Breakout Force, Risk/Reward Ratio) render inside a beautiful bento-grid panel.
- [ ] Interactive D3.js candlestick chart renders 150 trading days of historical data, including OHLC, volume, the 200 DMA line, and clear visual annotations for Volume Pivots and Institutional Surges.
- [ ] Linter is completely green and app compiles successfully.
