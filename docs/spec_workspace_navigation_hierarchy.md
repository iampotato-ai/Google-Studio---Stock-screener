# Spec: Workspace Navigation Hierarchy

## Objective
Transform the flat, crowded 10-tab workspace navigation bar into a structured, workflow-oriented navigation system. Traders operate across three distinct workflows:
1. **Market Pulse**: Broad macro regime and relative rotation internals (`Dashboard`, `RRG Rotation`).
2. **Alpha Setups**: High-probability discovery and screening engines (`Screener`, `Bull Snort`, `MCS™`, `Multiyear Breakout`, `EP Screener`, `IPO Momentum`).
3. **Execution & Journal**: Active trade deployment and portfolio journaling (`Intraday Pro`, `Watchlist & Journal`).

Success looks like:
- Logical semantic clustering with subtle category dividers and labels.
- Clear visual hierarchy highlighting proprietary high-conviction scanners (`Bull Snort` in warm amber, `MCS™` in violet) without visual noise.
- 100% backward compatibility: all existing element IDs (`#tab-bull-snort`, `#tab-ep`, `#tab-ipo`, `#tab-momentum-score`, `#tab-myb`), class names (`.workspace-tab`, `.workspace-sliding-cap`), data attributes (`data-view`), functions (`switchWorkspace`), and keyboard/e2e selectors remain intact.
- Responsive layout adapting gracefully from ultra-wide (1920px) to laptop (1280px-1440px) and tablet/mobile viewports.

## Tech Stack
- Frontend: HTML5, Vanilla JavaScript, CSS3 (Tailwind custom variables, Glassmorphism, CSS Grid / Flexbox), Lucide Icons.
- Testing: Playwright E2E (`e2e/tests/`), Pytest unit tests, TypeScript / Node.js linter and compiler.

## Commands
```bash
# Lint checks
npm run lint

# Build / compile applet
npm run build

# Run Playwright E2E suite
python -m pytest -q e2e/tests/*.py
```

## Project Structure
- `templates/index.html` → Primary workspace navigation markup (`#workspace-nav`, `.workspace-tabs-container`).
- `static/css/style.css` → Styling for navigation groups, category micro-labels, dividers, tab variants, and responsive media queries.
- `static/js/app.js` → `switchWorkspace(viewName)`, sliding active capsule calculation, keyboard shortcuts, and responsiveness.
- `docs/spec_workspace_navigation_hierarchy.md` → Specification document.
- `docs/plan_and_tasks_workspace_navigation.md` → Technical plan and discrete task list.

## Code Style
- Semantic markup with accessible `role="tablist"` and `role="tab"` attributes.
- Clean CSS using CSS variables (`--panel-bg`, `--panel-border`, `--radius-md`, `--accent-blue`, etc.).
- Preserved element IDs and classes for zero test regressions.

## Testing Strategy
- Run `npm run lint` and `npm run build` to ensure type and build validity.
- Test Playwright E2E specs (`e2e/tests/test_bull_snort_view.py`, `test_dashboard_view.py`, `test_screener_view.py`, `test_ep_view.py`, etc.).
- Verify tab switching, sliding cap positioning, and local storage state persistence.

## Boundaries
- **Always do**: Keep existing IDs (`tab-bull-snort`, `tab-ep`, etc.) and data attributes. Maintain keyboard navigation and smooth active indicator transitions.
- **Ask first**: Removing any existing tab or view.
- **Never do**: Break existing e2e test selectors or remove tabs.

## Success Criteria
- Navigation bar is organized into 3 distinct workflow clusters (`Market Pulse`, `Alpha Setups`, `Execution & Journal`).
- High-conviction tabs (`Bull Snort`, `MCS™`) have distinctive subtle badge/accent styling without overcrowding.
- Tabs switch cleanly with fluid indicator updates across all screen sizes.
- All e2e tests and builds pass with zero errors.
