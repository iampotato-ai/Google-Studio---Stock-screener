# Technical Implementation Plan & Tasks: Workspace Navigation Hierarchy

## Plan Architecture
1. **HTML Structure Updates (`templates/index.html`)**:
   - Wrap the 10 tabs into 3 semantic workflow groups:
     - Group 1: `Market Pulse` (`dashboard`, `rrg`)
     - Group 2: `Alpha Setups` (`screener`, `bull-snort`, `momentum-score`, `myb`, `ep`, `ipo`)
     - Group 3: `Execution` (`intraday`, `watchlist`)
   - Add category separator dividers (`.workspace-nav-divider`) and subtle group labels (`.workspace-nav-group-label`) or grouped pill containers.
   - Retain all exact button IDs, classes (`workspace-tab`), and `data-view` attributes.
   - Retain `.workspace-sliding-cap` inside the main container or support fluid tab indicator.

2. **CSS Styling Updates (`static/css/style.css`)**:
   - Create styles for `.workspace-nav-group` and `.workspace-nav-divider`.
   - Category micro-labels: `.workspace-nav-group-label` with crisp, subtle typography (`0.62rem`, font-weight 700, letter-spacing `0.08em`, uppercase).
   - High-conviction visual accents:
     - `.workspace-tab.tab-bull-snort`: subtle warm gold gradient border, luminous star icon.
     - `.workspace-tab.tab-mcs`: subtle purple shimmer and violet badge.
     - `.workspace-tab.tab-myb`: subtle cyan/emerald breakout styling.
   - Responsive design:
     - Breakpoints for desktop (>1350px), compact laptop (1024px-1350px), and mobile (<1024px).
     - Compact mode hides text labels in favor of tooltips or collapses group labels cleanly.
     - Overflow scroll handling with smooth fade edges.
   - Light mode overrides for all new navigation components.

3. **JavaScript Enhancements (`static/js/app.js`)**:
   - Update `updateSlidingCap` so it correctly calculates offsets relative to the parent container when tabs are nested inside group wrappers (`tab.getBoundingClientRect()` vs `container.getBoundingClientRect()`, or calculating `offsetLeft` properly).
   - Ensure `recalculateActiveTabHighlight` and resize handlers position the sliding cap with precision.
   - Re-render Lucide icons on initialization so any new icons render instantly.

4. **Verification**:
   - Run `npm run lint` and `npm run build`.
   - Run Playwright E2E tests (`python -m pytest -q e2e/tests/*.py`).

---

## Tasks

- [x] Task 1: Update HTML navigation structure in `templates/index.html` with workflow groups (`Market Pulse`, `Alpha Setups`, `Execution`).
  - Acceptance: All 10 tabs present with original IDs, data-view attributes, and badges, organized into semantic groups.
  - Verify: Check HTML output via curl and grep.
  - Files: `templates/index.html`

- [x] Task 2: Implement styling for grouped navigation, dividers, category labels, and distinctive setup tabs in `static/css/style.css`.
  - Acceptance: Clean glassmorphic appearance with elegant micro-labels, subtle vertical dividers, and distinctive gold/violet accents.
  - Verify: Inspect CSS syntax and verify layout in browser.
  - Files: `static/css/style.css`

- [x] Task 3: Update `static/js/app.js` for precise sliding cap positioning across nested group elements.
  - Acceptance: Sliding indicator aligns perfectly beneath the active tab regardless of grouping wrappers.
  - Verify: Verify tab switching in browser and automated tests.
  - Files: `static/js/app.js`

- [x] Task 4: Run validation tools, linters, and Playwright E2E test suite.
  - Acceptance: Linting, build, and all e2e tests pass cleanly without errors.
  - Verify: `npm run lint`, `npm run build`, `python -m pytest -q e2e/tests/*.py`.
  - Files: None

- [x] Task 5: Refine Navigation to Simple & Premium Executive Island.
  - Acceptance: Removed crowded inline text chips, refined verbose labels (`Multiyear`, `Watchlist`), unified badges into sleek micro-pills, centered floating pill geometry fitting standard screens without clipping.
  - Verify: Verified via `compile_applet` and browser verification.
  - Files: `templates/index.html`, `static/css/style.css`
