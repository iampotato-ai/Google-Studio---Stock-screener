# Spec: Interactive Cross-Navigation (Click-to-Filter)

## Objective
Enable a seamless, institutional-grade **Click-to-Filter and Cross-Navigation workflow** across MomentumScan's workspaces. Traders analyzing macro breadth or sector rotation should be able to click any sector, stat card, setup metric, or ticker to instantly jump into the Screener (or active discovery views) pre-filtered to that focus area, accompanied by a visual breadcrumb and one-click clear control.

### User Stories & Workflows
1. **Dashboard & Breadth → Screener Cross-Filter**:
   - Clicking any sector row (`bm-sector-row`), heatmap pill (`sector-pill`), or sector performance bar filters the Screener to that sector and smoothly transitions the user to the Screener workspace.
   - Clicking regime metric cards (e.g., *Advancing Stocks*, *52W Highs*, or *A/A+ Elite Setups*) applies the corresponding preset/filter and navigates to the Screener.
   - Clicking the Market Regime action button (*"Use Breakout Preset →"*, etc.) switches to the Screener with the preset applied.
2. **RRG (Relative Rotation Graph) → Screener Cross-Filter**:
   - Clicking a sector dot or trail on the RRG canvas, or clicking a sector item in the RRG table/benchmark list, cross-filters the Screener to that sector and displays a non-intrusive toast notification: *"Screener filtered to [Sector] — Viewing Alpha Setups"*.
3. **Alpha Discovery (Bull Snort, MCS™, Multiyear, EP, IPO) Cross-Navigation**:
   - Clicking a sector badge on any setup card/row cross-navigates to the Screener with that sector filtered.
   - Clicking a ticker or action button opens the Universal Stock Cockpit / Trade Drawer or jumps to the Screener with that stock isolated in search.
4. **Active Cross-Filter Breadcrumb Banner**:
   - A sleek, floating or embedded dismissible banner appears at the top of the Screener table whenever an external cross-filter is active:
     - E.g.: `Filtered by Sector: NIFTY IT (from Market Breadth) [Clear Filter ✕]`
   - Clicking `[Clear Filter ✕]` restores the default unfiltered state without page reload.

## Tech Stack
- Frontend: Vanilla JavaScript (ES2022), HTML5, CSS3 with Glassmorphism and CSS variables, Lucide icons.
- Server: Express / Node.js backend (`server.ts`).
- Testing: Playwright E2E (`e2e/tests/`), Pytest unit tests, TypeScript type checker (`tsc --noEmit`).

## Commands
- Build: `npm run build`
- Lint: `npm run lint`
- Dev server: `python run.py` or Node server `npm start`
- Test: `python -m pytest -q e2e/tests/*.py`

## Project Structure
- `templates/index.html` → Active cross-filter banner markup inside Screener workspace (`#view-screener`), data attributes on clickable cards.
- `static/css/style.css` → Styling for `.cross-filter-banner`, hover states on clickable sector pills, cursor indicators, and smooth transition animations.
- `static/js/app.js` → Central cross-navigation dispatchers:
  - `navigateToScreenerWithSector(sector, source)`
  - `navigateToScreenerWithTicker(ticker, source)`
  - `navigateToScreenerWithFilter(filterType, filterValue, source)`
  - `clearCrossFilter()`
  - Hit-testing & click listeners on RRG canvas and Dashboard breadth components.
- `docs/spec_interactive_cross_navigation.md` → This specification document.
- `docs/plan_and_tasks_cross_navigation.md` → Step-by-step implementation plan and discrete task list.

## Code Style
```javascript
// Centralized cross-navigation controller
function navigateToScreenerWithSector(sectorName, sourceLabel = 'Market Breadth') {
    if (typeof selectSector === 'function') {
        selectSector(sectorName);
    }
    renderCrossFilterBanner({
        type: 'sector',
        value: sectorName,
        source: sourceLabel
    });
    switchWorkspace('screener');
    showToast(`Filtered to ${sectorName} (${sourceLabel})`, 'info');
}
```

## Testing Strategy
- **Unit & Linter Verification**: Ensure `npm run lint` and `npm run build` pass with zero warnings or errors.
- **Interaction Testing**:
  - Test clicking a sector row in Dashboard (`#bm-top-sectors .bm-sector-row`) navigates to `#view-screener` with `#selected-sector-label` set to that sector.
  - Test cross-filter banner appears in Screener and clicking `[Clear Filter]` resets `#selected-sector-label` to "All Sectors".
  - Test RRG sector click navigates and applies sector filter.
  - Test setup cards (Bull Snort, MCS) sector badge clicks navigate to Screener.
- **Regression Testing**: All existing Playwright test suites (`e2e/tests/test_*.py`) must pass cleanly.

## Boundaries
- **Always do**:
  - Keep full backward compatibility with manual filters (dropdowns, search inputs, setup chips).
  - Provide a visible, easy-to-reach `[Clear Filter]` button so traders are never stuck in a filtered state.
  - Ensure all clickable elements have accessible visual cues (`cursor: pointer`, hover background, title tooltip).
- **Ask first**:
  - Changing the default unfiltered scan results or default view on initial page load.
- **Never do**:
  - Reload the webpage when navigating between views (must be instantaneous client-side SPA navigation).
  - Break existing filter APIs (`selectSector`, `applyPreset`, `filterAndRender`).

## Success Criteria
1. Clicking any sector in Dashboard (top breadth list or heatmap pills) transitions to Screener filtered to that sector.
2. An elegant, dismissible active-filter banner (`.cross-filter-banner`) displays the applied filter with a 1-click `[Clear]` button.
3. RRG sector clicks filter the Screener to that sector with immediate visual feedback.
4. Setup badges across Bull Snort, MCS, and EP support 1-click cross-filtering to Screener.
5. All automated linters, compilers, and end-to-end tests pass cleanly.

## Open Questions & Clarifications
1. When clicking a sector on the Dashboard, should it immediately switch the view to Screener, or should it offer an inline preview with a quick CTA button? (Assuming direct seamless transition to Screener with a toast & active filter banner).
2. For RRG, should clicking a quadrant (e.g. *Leading*) filter the screener to all stocks in leading sectors, or should clicking individual sector bubbles filter to that specific sector? (Assuming both: clicking a sector bubble filters by that sector, and clicking a quadrant filter filters by sectors in that quadrant).
