# Plan & Tasks: Interactive Cross-Navigation (Click-to-Filter)

## Overview
Implement an institutional-grade, responsive cross-navigation and click-to-filter system across all workspaces in MomentumScan. Traders analyzing market breadth, sector rotations, or alpha discovery setups can click any sector element, stat card, or regime suggestion to instantly navigate to the Screener pre-filtered with an active breadcrumb banner and one-click reset.

## Architecture
1. **Central Cross-Navigation Engine (`static/js/app.js`)**:
   - `window.navigateToScreenerWithSector(sectorName, sourceLabel)`:
     - Sets active sector filter (`selectSector(sectorName)`).
     - Switches to Screener workspace (`switchWorkspace('screener')`).
     - Activates `.cross-filter-banner` with source attribution and sector name.
     - Displays brief toast notification for contextual awareness.
   - `window.navigateToScreenerWithPreset(presetName, sourceLabel)`:
     - Applies preset filter (`applyPreset` or `applyRegimePreset`).
     - Switches to Screener workspace.
     - Displays `.cross-filter-banner` indicating active preset and source.
   - `window.navigateToScreenerWithTicker(ticker, sourceLabel)`:
     - Switches to Screener workspace, populates `#search-input`, triggers input event.
     - Displays `.cross-filter-banner` indicating ticker isolation and source.
   - `window.clearCrossFilter()`:
     - Resets active sector to `'all'` or clears search input / preset.
     - Hides `.cross-filter-banner`.
     - Calls `filterAndRender()`.

2. **Visual Cross-Filter Banner (`templates/index.html` & `static/css/style.css`)**:
   - Positioned cleanly directly above the Screener data view / tables.
   - Glassmorphic styling with high contrast text, icon, and dismiss button (`Clear Filter ✕`).
   - Accessible keyboard support (`Enter` / `Space` to dismiss).

3. **Interactive Targets**:
   - **Dashboard**: Top Sectors list (`.bm-sector-row`, `.top-sector-row`), Sector performance pills (`.sector-pill`), Breadth stat cards (Near 52W High, New Highs, Scan Hit Rate), Trader Playbook Action button.
   - **RRG Workspace**: RRG sector canvas click & RRG sector details sidebar CTA ("Filter Screener to [Sector]"), RRG rotation opportunities list items ("View" button).
   - **Screener Table**: Clickable sector cells (`.sector-clickable-cell`) to instantly isolate the sector.
   - **Discovery Workspaces** (Bull Snort, MCS™, MYB, EP, IPO): Clickable sector badges that cross-filter into Screener.

---

## Tasks

- [x] Task 1: Create Cross-Filter Banner markup in `templates/index.html` & styles in `static/css/style.css`.
  - Acceptance: A sleek, responsive `.cross-filter-banner` element with breadcrumbs and a clear button is styled with glassmorphism and smooth entry animations.
  - Verify: Element renders correctly in DOM and can be toggled via CSS `.hidden`.
  - Files: `templates/index.html`, `static/css/style.css`

- [x] Task 2: Implement Central Cross-Navigation Controller in `static/js/app.js`.
  - Acceptance: `navigateToScreenerWithSector`, `navigateToScreenerWithPreset`, `navigateToScreenerWithTicker`, and `clearCrossFilter` are implemented, globally exposed, and handle filter state synchronization, banner updates, and smooth workspace transitions.
  - Verify: Unit test in browser console calling `navigateToScreenerWithSector('NIFTY IT', 'Test')` updates the screener and shows the banner.
  - Files: `static/js/app.js`

- [x] Task 3: Wire Dashboard Breadth & Sector Components for Click-to-Filter.
  - Acceptance: Clicking top sector rows (`.bm-sector-row`, `.top-sector-row`), sector pills (`.sector-pill`), and regime action buttons navigates to Screener with the cross-filter banner active.
  - Verify: Clicking a sector row in the Dashboard switches view to Screener and isolates that sector.
  - Files: `static/js/app.js`, `templates/index.html`

- [x] Task 4: Wire RRG Rotation Canvas & Opportunities for Click-to-Filter.
  - Acceptance: RRG canvas sector selection provides an actionable CTA button to filter Screener, and RRG sidebar list items trigger `navigateToScreenerWithSector`.
  - Verify: Clicking "View" or the sidebar filter button navigates to Screener with RRG attribution in the banner.
  - Files: `static/js/app.js`

- [x] Task 5: Wire Alpha Discovery Sector Badges & Screener Table Sector Cells.
  - Acceptance: Sector labels in Screener table rows, Bull Snort, MCS, and MYB become interactive with hover indicators and trigger cross-filter navigation.
  - Verify: Clicking a sector badge in Bull Snort or Screener table isolates the sector in the Screener.
  - Files: `static/js/app.js`, `static/css/style.css`

- [x] Task 6: Run Verification Suite (Linter, Build, and Tests).
  - Acceptance: TypeScript linter passes (`npm run lint`), build succeeds (`npm run build`), and Python e2e tests run cleanly.
  - Verify: `npm run lint`, `npm run build`, `python -m pytest -q e2e/tests/*.py`.
  - Files: None
