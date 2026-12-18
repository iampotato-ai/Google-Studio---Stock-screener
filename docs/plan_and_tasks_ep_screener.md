# Plan and Tasks: EP Screener Trader Workflow Upgrade

This document outlines the detailed engineering plan and discrete tasks for implementing the EP Screener Trader Workflow Upgrade.

---

## Technical Implementation Plan

### 1. Identify Major Components & Dependencies
*   **Database Schema (`prisma/schema.prisma`):**
    *   Add fields to `EpFeature` for tracking scoring versions, pipelines, states, tradability gates, and category-level outcomes (quality gates: catalyst, price acceptance, participation, context).
    *   Add fields to `EpWatchlist` for freezing `originalStopPrice` and implementing non-decreasing `trailingStopPrice`.
*   **Pipeline Scorer (`server.ts`):**
    *   Implement `assessTradability` function to check liquidity (market cap, turnover, price thresholds).
    *   Implement detailed `assessCatalyst` materiality checks (YoY surprise, order values vs. TTM revenue).
    *   Implement `setupState` classification (`ACTIONABLE_NOW`, `WAIT_FOR_TRIGGER`, `WAIT_FOR_PULLBACK`, `AVOID`).
    *   Calculate dynamic suggested position size based on custom risk defaults (0.5% account risk).
*   **REST API Layer (`server.ts`):**
    *   Upgrade list endpoints to include the additional metadata fields.
    *   Serve detailed audit information and state playbooks for each candidate.
*   **Frontend Dashboard (`static/js/app.js` & `templates/index.html`):**
    *   Update tabular layout in the "EP" panel to show status/state badges, tradability gate statuses, and freshness indicators.
    *   Add an interactive candidate modal or sliding sidebar to show detailed tabs: Thesis, Price/Volume, Catalyst Evidence, and Risk Plan.

### 2. Implementation Order
1.  **Database Updates:** Modify `prisma/schema.prisma` and run a database schema push.
2.  **Safety & Stop-Loss Freeze (Phase 0):** Freeze original stops and implement monotonic trailing stops.
3.  **Liquidity & Tradability Gates (Phase 1):** Add market cap, median daily value, and price constraints.
4.  **Catalyst Materiality & Evidence (Phase 2):** Upgrade catalyst scoring heuristics with quantitative metrics.
5.  **Setup Playbook & State Machine (Phase 3):** Standardize setups (`ACTIONABLE_NOW`, etc.) and reasons.
6.  **Risk Sizing & Prefilled Journal (Phase 4):** Connect setups to position sizing and prefill journal drafts.
7.  **Outcome & Friction-Aware Backtest (Phase 5):** Walk-forward simulation including transaction slippage and costs.
8.  **Interactive Unified Command Center (Phase 6):** Refactor the UI tables, details tab layout, and alert panels.

### 3. Risks & Mitigations
*   **Risk:** Direct schema push might cause downtime or drop existing rows if not handled correctly.
    *   *Mitigation:* Run schema updates additively. Set defaults or allow fields to be nullable so existing records are unaffected.
*   **Risk:** Performance latency when loading many candidates with deep enrichment.
    *   *Mitigation:* Cache calculated attributes (like tradability/setup state) in the database upon creation rather than calculating them on every API request.

---

## Discrete Tasks & Checklist

### Phase 0: Safety, Semantics, and Baseline
- [ ] **Task 0.1: Database Migrations**
  * **Acceptance:** Add `originalStopPrice` and `trailingStopPrice` to `EpWatchlist`. Add metadata fields (`scoreVersion`, `pipelineCompletedAt`, `sourceStatus`, `setupState`, `tradabilityStatus`, `tradabilityReasons`, `catalystStatus`, `catalystReasons`, `priceAcceptanceStatus`, `priceAcceptanceReasons`, `participationStatus`, `participationReasons`, `contextStatus`, `contextReasons`) to `EpFeature`.
  * **Verify:** Run database schema validation and verify compilation.
  * **Files:** `/prisma/schema.prisma`
- [ ] **Task 0.2: Freeze Stop Prices upon Entry**
  * **Acceptance:** When creating an `EpWatchlist` entry, set `originalStopPrice` equal to the initial stop price, and set `trailingStopPrice` equal to the initial stop price. Ensure they do not change on future pipeline runs.
  * **Verify:** Inspect `prisma.epWatchlist.create` in `/server.ts`.
  * **Files:** `/server.ts`
- [ ] **Task 0.3: Implement Monotonic Trailing Stops**
  * **Acceptance:** Write logic in the watchlist updater that allows the `trailingStopPrice` to only move upward (never decrease) for long setups.
  * **Verify:** Unit tests or direct database check.
  * **Files:** `/server.ts`
- [ ] **Task 0.4: Centralize Confidence Vocabulary**
  * **Acceptance:** Align confidence boundaries (`HIGH`, `MEDIUM`, `LOW`) and expose them cleanly.
  * **Verify:** Run linter and verify API response payloads.
  * **Files:** `/server.ts`

### Phase 1: Tradability and Coverage Gates
- [ ] **Task 1.1: Implement Tradability Assessment**
  * **Acceptance:** Implement `assessTradability` function applying: Market Cap $\ge$ ₹200 Cr, 20-day Median Daily Traded Value $\ge$ ₹20 Cr, EP-day Traded Value $\ge$ ₹5 Cr, Price $\ge$ ₹30.
  * **Verify:** Test against sample tickers (e.g. illiquid vs highly liquid stocks).
  * **Files:** `/server.ts`
- [ ] **Task 1.2: Failed-Gate Exposure in API**
  * **Acceptance:** Return failed-gate reason codes in list responses so candidates are transparently annotated.
  * **Verify:** Invoke local endpoints and check JSON properties.
  * **Files:** `/server.ts`

### Phase 2: Catalyst Materiality and Evidence
- [ ] **Task 2.1: Quantitative Catalyst Evaluation**
  * **Acceptance:** Enhance `getHeuristicCatalystScore` to compute and scale scores using numeric surprise metrics, TTM order percentages, and session/timestamp metadata.
  * **Verify:** Run compilation and check server startup.
  * **Files:** `/server.ts`

### Phase 3: Setup Playbook & State Machine
- [ ] **Task 3.1: Define Setup States**
  * **Acceptance:** Implement classification engine assigning candidates into state playbooks (`ACTIONABLE_NOW`, `WAIT_FOR_TRIGGER`, `WAIT_FOR_PULLBACK`, `AVOID`).
  * **Verify:** Check state transitions under simulated price scenarios.
  * **Files:** `/server.ts`

### Phase 4: Risk Sizing & Position Calculator
- [ ] **Task 4.1: Sizing Logic & Journal Drafting**
  * **Acceptance:** Build risk planning helper showing suggested position sizes for a 0.5% account risk target and auto-populate journal draft records.
  * **Verify:** Verify integration between watchlist activation and `TradeJournal` insertion.
  * **Files:** `/server.ts`

### Phase 5 & 6: Unified Interactive UI & Backtest Engine
- [ ] **Task 5.1: Front-end UI Upgrade**
  * **Acceptance:** Implement detailed tabs in client-side candidate detail popups (Thesis, Price/Volume, Catalyst Evidence, Risk Plan) and display modern status tags.
  * **Verify:** Load dashboard and trigger interactive elements.
  * **Files:** `/templates/index.html`, `/static/js/app.js`, `/static/css/style.css`
- [ ] **Task 5.2: Cost-Aware Backtest Refinement**
  * **Acceptance:** Add transaction friction (slippage, taxes) to existing backtest metrics.
  * **Verify:** Verify compilation and test suite runs successfully.
  * **Files:** `/server.ts`
