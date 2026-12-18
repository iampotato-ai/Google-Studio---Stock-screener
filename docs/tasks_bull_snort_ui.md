# Technical Implementation Plan & Tasks: Bull Snort UI/UX Upgrades

## Phase 2: Technical Plan

### Component Dependencies
- Frontend (`static/js/app.js`) depends on `/api/bull_snort/history` from `server.ts` to load the candlestick chart bars and volume markers.
- Table Row click and D3 chart rendering require the D3.js library, which should be loaded from CDN in `templates/index.html`.
- Sparkline rendering uses HTML `<canvas>` elements dynamically drawn in JS, which avoids adding external sparkline library weight and runs with extreme performance.

### Risks & Mitigations
- **D3 Library Weight / Load failures**: Use a robust, reliable CDN like jsDelivr for D3.js, and failover gracefully to a clean SVG/Canvas drawing if D3 is not loaded.
- **Canvas Sizing**: On responsive resizes, redraw the D3 chart dynamically using a `ResizeObserver` on the modal's chart container.

---

## Phase 3: Implementation Tasks

- [ ] **Task 1: Add backend `/api/bull_snort/history` endpoint in `server.ts`**
  - **Acceptance Criteria**: Endpoint successfully fetches 200 daily bars for a symbol, runs computations to calculate 200 DMA, flags `isVolumePivot` and `isInstitutionalSurge`, and returns JSON response.
  - **Verify**: Query `/api/bull_snort/history?symbol=RELIANCE` and assert JSON format.
  - **Files**: `/server.ts`

- [ ] **Task 2: Load D3 CDN and add Sparkline Column & Details Modal in `templates/index.html`**
  - **Acceptance Criteria**: D3.js library is loaded. The Bull Snort table has a "Trend & Base" column header. A hidden, gorgeous full-featured details modal wrapper is added.
  - **Verify**: Inspect DOM for script tag and modal.
  - **Files**: `/templates/index.html`

- [ ] **Task 3: Implement Inline Sparkline Drawing in `static/js/app.js`**
  - **Acceptance Criteria**: After running a screen, a high-contrast mini sparkline (price + 200 DMA) is rendered inside each row's canvas.
  - **Verify**: Run Bull Snort screener and visually inspect the new column.
  - **Files**: `/static/js/app.js`

- [ ] **Task 4: Implement Bento-Grid Bento Progress Gauges in `static/js/app.js`**
  - **Acceptance Criteria**: Click row opens modal. Computes and renders 4 bespoke gauges with clean circular/bar animations and clear metrics.
  - **Verify**: Click a stock row and view the bento gauges.
  - **Files**: `/static/js/app.js`

- [ ] **Task 5: Implement Interactive D3 Candlestick Chart with Accumulation Markers**
  - **Acceptance Criteria**: Full interactive candlestick chart (with pan/zoom or hover crosshair, showing OHLC, 200 DMA, and Volume bars) rendered inside the modal. Green stars highlight institutional surges, orange triangles highlight volume pivots.
  - **Verify**: Click a stock row, hover/interact with the chart.
  - **Files**: `/static/js/app.js`

- [ ] **Task 6: Verification and Polish**
  - **Acceptance Criteria**: Code lints successfully. Build completes. UI operates flawlessly without performance lag.
  - **Verify**: Run `npm run lint` and `npm run build`.
