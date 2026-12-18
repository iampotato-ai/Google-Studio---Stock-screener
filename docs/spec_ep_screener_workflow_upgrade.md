# Spec: EP Screener Trader Workflow Upgrade

## Objective
The objective is to upgrade the Episodic Pivot (EP) screener from a simple event-and-volume ranking list into a highly structured, auditable trader workflow for NSE/BSE setups. By transitioning the screener through planned development phases, we will enable traders to quickly evaluate catalyst materiality, price acceptance, position risk, and walk-forward historical edge.

---

## Analysis of Current State & Alignment

Our current EP feature (`server.ts`, `app/services/ep_service.py`, `static/js/app.js`) discovers candidates with a relative volume threshold of at least 3x and enriches them. It scores candidates using a blended score of Neglect, Catalyst, and Repricing. 
As verified from the database:
- **Catalyst Score** is currently driven by a heuristic classification based on NSE corporate announcements.
- **EP Scores** are calculated dynamically or persisted in the `ep_features` table.
- **Watchlist Stop-Loss** currently refreshes dynamically from daily lows, causing a risk of stop-widening, which we need to resolve by introducing frozen risk profiles.

The proposed **Trader Workflow Upgrade** aligns perfectly with our existing PostgreSQL/Prisma stack and service-layer separation. We can transition the existing simple ranking logic into a series of explicit gates and structured assessments without disrupting existing production behaviors.

---

## Implementation Delivery Roadmap

### Phase 0: Safety, Semantics, and Baseline
* **Objective:** Ensure integrity of existing setups and align confidence vocabularies.
* **Key Tasks:**
  1. **Stop Loss Freeze:** Prevent automated stop-widening in the watchlist by freezing the `original_stop_price` upon entry.
  2. **Monotonic Trailing Stop:** Implement a separate `trailing_stop_price` field in `EpWatchlist` / `WatchlistItem` that can only ratchet upward (for long setups).
  3. **Confidence Alignment:** Centralize confidence definitions (`HIGH`, `MEDIUM`, `LOW`) in both the backend score calculator and the frontend display logic.
  4. **Freshness & Version Metadata:** Expose `score_version`, `feature_date`, and `source_status` fields in the EP list API.
* **Exit Gate:** Nightly pipeline refreshes do not overwrite original entry stops. Trailing stops behave monotonically.

### Phase 1: Tradability and Coverage Gates
* **Objective:** Filter out illiquid and unexecutable candidates using strict configuration parameters.
* **Key Tasks:**
  1. **Assess Tradability Service:** Implement a dedicated validation check for each candidate:
     * Market Cap $\ge$ ₹200 Cr.
     * 20-day Median Daily Traded Value $\ge$ ₹20 Cr.
     * EP-day Traded Value $\ge$ ₹5 Cr.
     * Price $\ge$ ₹30.
  2. **Failed-Gate Exposure:** Expose explicit reasons for failed candidates (e.g., `LOW_LIQUIDITY`) in the API, allowing users to toggle failed candidates for audits instead of silently hiding them.
  3. **Derivatives Gate:** Integrate NSE F&O contracts checklist to restrict short candidates only to eligible symbols.
* **Exit Gate:** Illiquid candidates are labeled with `tradability=FAIL` and cannot trigger automated HIGH-priority alerts.

### Phase 2: Catalyst Materiality and Evidence
* **Objective:** Transition the Catalyst Score from a simple classification tag to a quantitative, evidence-based metric.
* **Key Tasks:**
  1. **Evidence-Based Scoring:** Incorporate quantifiable metrics:
     * *Earnings:* reported YoY margin expansion and surprise.
     * *Order Wins:* order value divided by trailing twelve months (TTM) revenue.
     * *Capex:* capex amount relative to total assets or market cap.
  2. **Event Timestamping:** Tag announcements with market session tags (`PRE_MARKET`, `DURING_MARKET`, `POST_MARKET`) to prevent lookahead bias in backtests.
  3. **Audit trail for Overrides:** Allow manual classification overrides by research analysts while keeping the original NLP extraction and logging who reviewed/approved the change.
* **Exit Gate:** Every high catalyst score is backed by a verifiable source URL and measurable facts.

### Phase 3: Price Acceptance and Setup Playbook
* **Objective:** Convert an EP candidate into a concrete, actionable setup category.
* **Key Tasks:**
  1. **Price Acceptance Indicators:** Measure and store ATR expansion, close vs. VWAP, and distance from 20-day EMA.
  2. **Setup State Machine:** Categorize candidates into explicit states:
     * `ACTIONABLE_NOW`: Catalyst verified, clean gap holding, risk within limits.
     * `WAIT_FOR_TRIGGER`: Needs a reclaim or range breakout.
     * `WAIT_FOR_PULLBACK`: Extended beyond maximum chase limits.
     * `AVOID`: Failed acceptance or low liquid gates.
* **Exit Gate:** Candidates display a clear state label and a specific "Why wait" or "Why now" reason code.

### Phase 4: Risk Planning and Journal Integration
* **Objective:** Provide a position-sizing calculator based on account risk rules.
* **Key Tasks:**
  1. **Position Sizer:** Calculate recommended shares based on user-defined account risk (e.g., 0.5% risk per trade) and the distance between entry and the frozen stop.
  2. **Journal Sync:** Auto-populate a `TradeJournal` draft with immutable EP catalyst facts, original stop-loss, and proposed plan once a setup is marked as triggered.
* **Exit Gate:** Setup details show exact share quantity and 1R, 2R target levels based on active account risk.

### Phase 5: Outcome Model and Honest Backtesting
* **Objective:** Validate the scoring strategy through cost-aware, walk-forward testing.
* **Key Tasks:**
  1. **Walk-Forward Validation:** Train future scoring models (or tune baseline heuristics) strictly on out-of-sample past blocks to avoid lookahead leakage.
  2. **Friction-Aware Backtest Engine:** Include slippage, transaction taxes (STT), brokerage fees, and overnight gap risk (gapping through stop).
* **Exit Gate:** Backtest metrics are broken down by EP setup type and demonstrate statistical edge net of slippage.

### Phase 6: Trader Experience and Command Center
* **Objective:** Build a unified, high-performance research interface.
* **Key Tasks:**
  1. **Command Center UI:** Refactor the EP screener UI to display the state playbook, quality indicators, and freshness metadata.
  2. **Detail Tabs:** Expand candidate details to include:
     * *Thesis & Catalyst Evidence* (with clickable PDF links).
     * *Trade Plan & Position Sizer*.
     * *Historic setup performance* (similar setups in this symbol/sector).
* **Exit Gate:** Traders can evaluate and size an EP setup in under 60 seconds with full structural feedback.

---

## Project Boundaries & Rules

* **Always:**
  * Parameterize all query variables to safeguard the database.
  * Keep existing API endpoints operational for backward compatibility.
  * Retain original catalyst-day prices as an immutable baseline.
* **Ask First:**
  * Changing core database engines or major schema architectures.
  * Adding external, third-party libraries for statistical testing or models.
* **Never:**
  * Overwrite historic `original_stop_price` records.
  * Render unsanitized third-party text headers as trusted HTML.
  * Synthesize or fabricate news/earnings numbers where data is missing; fallback gracefully to `WARN` or `STALE` status.
