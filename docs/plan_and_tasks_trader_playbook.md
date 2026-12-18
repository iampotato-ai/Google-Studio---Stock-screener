# Implementation Plan & Tasks: Trader Playbook Anchor

## Plan Overview
1. **Server Endpoint**: Implement `/api/v1/market/playbook_ai` in `server.ts` utilizing `gemini-3.8-flash` to generate macro tactical trade notes based on the current market breadth snapshot. Include in-memory caching (15 min TTL).
2. **Dashboard UI Markup**: Add the `#trader-playbook-anchor` container into `templates/index.html` directly under the Market Breadth Bar (`#breadth-bar`).
3. **CSS Styling**: Add dedicated styles in `static/css/style.css` for the Playbook Anchor, including the glowing posture badge, exposure range bar, tactical bento grid, and AI macro note card.
4. **Client-Side Playbook Engine**: In `static/js/app.js`, add `computeTraderPlaybook(marketBreadth)` and `renderTraderPlaybook(playbook)` that update automatically whenever breadth refreshes.
5. **Interactive Execution**: Connect the "Trade This Playbook →" button to switch to the Screener tab and auto-apply the recommended preset (e.g. `sys-tml-breakout`, `sys-volatility-coil`, `sys-earnings-safe`). Add handler for the "Synthesize AI Macro Note" button.
6. **Validation & Polish**: Verify builds, linting, responsiveness, and dark/light mode compatibility.

---

## Discrete Tasks

- [ ] **Task 1: Server-side Gemini 3.8 Macro AI Endpoint**
  - **Files**: `server.ts`
  - **Acceptance**: GET `/api/v1/market/playbook_ai` accepts breadth parameters (`regimeScore`, `regimeBand`, `adRatio`, `pctAboveSMA50`, `topSectors`) and returns concise 2-sentence institutional trade guidance via `gemini-3.8-flash`.
  - **Verify**: `curl -s "http://localhost:3000/api/v1/market/playbook_ai?regimeScore=68&regimeBand=Bullish&adRatio=2.1"` returns JSON with `success: true`.

- [ ] **Task 2: Playbook Anchor Markup in Dashboard**
  - **Files**: `templates/index.html`
  - **Acceptance**: Container `#trader-playbook-anchor` placed right below `#breadth-bar` with semantic structure for Posture Badge, Exposure Dial, Tactical Cards, and AI Macro drawer.
  - **Verify**: Inspect element in browser / HTML structure verification.

- [ ] **Task 3: Playbook CSS Styling**
  - **Files**: `static/css/style.css`
  - **Acceptance**: Polished styling with no purple-to-blue generic gradients, clear typography, crisp borders, and dark/light theme support.
  - **Verify**: Visual check and CSS syntax verification.

- [ ] **Task 4: Dynamic Playbook Engine in JavaScript**
  - **Files**: `static/js/app.js`
  - **Acceptance**: Computes posture (Aggressive / Prudent / Defensive / Risk-Off), exposure (80-100%, 50-75%, 25-50%, 0-20%), primary setup, stop rules, and leading sectors. Replaces old minimal `regime-warning-banner` with the rich Playbook Anchor.
  - **Verify**: Updates live when breadth updates; clicking preset button switches tab & sets preset.

- [ ] **Task 5: End-to-End Build and Verification**
  - **Files**: `server.ts`, `templates/index.html`, `static/js/app.js`, `static/css/style.css`
  - **Acceptance**: `npm run build` and `npm run lint` pass with 0 errors.
  - **Verify**: `compile_applet` and `lint_applet` tools succeed.
