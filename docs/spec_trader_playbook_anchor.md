# Spec: Market Actionability — The "Trader Playbook" Anchor

## Objective
Transform the MomentumScan Dashboard from a passive data display into an active execution terminal by introducing the **Trader Playbook Anchor**.

Traders currently see 7+ disconnected quantitative indicators (Market Regime score, Fear & Greed index, Advance/Decline ratio, % above 21/50 DMA, 52W Highs/Lows, TV Sentiment, and Sector Breadth). While informative, this forces the trader to mentally synthesize multiple indicators to answer the most critical morning question:
> *"What is my exact risk posture and tactical gameplan today?"*

The **Trader Playbook Anchor** provides an immediate, decisive, and data-grounded daily execution directive that automatically updates based on live quantitative breadth parameters.

---

## Assumptions
1. The Playbook is synthesized deterministically from real-time breadth metrics (Regime Score, Fear & Greed, A/D ratio, % Above MA, and 52W Highs) so it renders instantaneously with zero latency.
2. An on-demand "AI Macro Briefing" powered by Gemini 3.8 Flash can be invoked by the trader to generate a 2-sentence institutional synthesis integrating sector leaders and macro breadth.
3. The Playbook provides 1-click actionability (e.g., clicking "Launch Playbook Screener" instantly applies the recommended screener preset or navigates to the relevant workspace tab).

---

## Core Components

### 1. Playbook Status Bar (Dashboard Anchor)
Located immediately below the Market Pulse Breadth bar as a prominent, high-contrast command panel:
- **Daily Posture Badge**:
  - `AGGRESSIVE OFFENSE` (Regime >= 75, A/D > 2.0, MA50 > 60%): Emerald green glow.
  - `PRUDENT SWING / SELECTIVE` (Regime 55–74): Cyan / Blue institutional glow.
  - `DEFENSIVE / CAPITAL PRESERVATION` (Regime 35–54): Amber / Orange warning glow.
  - `RISK-OFF / HIGH CASH` (Regime < 35, Declines dominant): Crimson red alert glow.
- **Exposure Guidance**: Visual dial/meter indicating recommended portfolio allocation:
  - Aggressive: `80% - 100% Equity Exposure`
  - Prudent: `50% - 75% Equity Exposure`
  - Defensive: `25% - 50% Equity Exposure`
  - Risk-Off: `0% - 20% Cash Preservation`

### 2. Four Tactical Directives
Presented in a clean, high-contrast bento layout:
1. **Primary Setup**: Which technical setup has the highest statistical expectancy today (e.g., *"High Volume 52W Base Breakouts"*, *"Low-Risk Volatility Coils on 21 DMA"*, *"Earnings EP Post-Earnings Momentum"*, *"Short-term mean reversion only"*).
2. **Stop & Sizing Protocol**: (e.g., *"Full position size (1.0R), 6-8% trailing stops"*, *"Half size (0.5R), tighten stops to 3-4% breakeven"*, *"Tight trailing stops, take partial profits at 1.5R"*).
3. **Leading Focus Sectors**: Dynamically pulled from the top breadth sectors (e.g., *"NIFTY AUTO, REALTY leading momentum"*).
4. **Actionable Shortcut**: A 1-click execution button (`"Trade This Playbook →"`) that activates the corresponding screener preset (e.g., TML Breakout, Volatility Coil, or Bull Snort).

### 3. Gemini 3.8 Flash "Tactical Macro Briefing" (On-Demand)
A collapsible/popover AI briefing with a "Synthesize AI Briefing" button:
- Invokes `gemini-3.8-flash` via `/api/v1/market/playbook_ai` to produce a 2-3 sentence institutional morning note.
- Cached for 15 minutes to preserve latency and rate limits.

---

## Tech Stack
- **Backend**: Express / TypeScript in `server.ts`
- **Frontend**: Vanilla JavaScript (`static/js/app.js`), HTML template (`templates/index.html`), CSS (`static/css/style.css`), Lucide icons.
- **AI Model**: `@google/genai` using `gemini-3.8-flash`

---

## Commands
- **Compile / Typecheck**: `npm run build`
- **Linter**: `npm run lint`
- **Start Dev Server**: `node server.ts`

---

## Project Structure
- `templates/index.html`: Playbook Anchor container markup within `view-dashboard`.
- `static/js/app.js`: Real-time calculation of posture, exposure, and tactical directives from `marketBreadth` state.
- `static/css/style.css`: High-contrast styling for the Playbook Anchor card, posture badges, and exposure meters.
- `server.ts`: `/api/v1/market/playbook_ai` endpoint utilizing Gemini 3.8 Flash.

---

## Boundaries
- **Always**: Compute posture deterministically so the dashboard is interactive immediately without waiting for API calls.
- **Never**: Use mock data or fake market metrics. Use actual breadth variables (`advances`, `declines`, `regimeScore`, `pctAboveSMA50`, `new52Highs`).
- **Ask first**: If removing any existing metrics from the breadth bar.

---

## Success Criteria
- [ ] Prominent Trader Playbook Anchor renders on Dashboard view.
- [ ] Posture badge dynamically reflects current market regime and breadth conditions.
- [ ] Recommended portfolio exposure meter updates responsively.
- [ ] Four tactical directives (Setup, Sizing/Stop, Sector Focus, One-Click Preset) render with clean typography and spacing.
- [ ] 1-Click preset button switches to the recommended screener configuration.
- [ ] Gemini 3.8 Flash AI synthesis button provides an institutional macro summary on demand.
- [ ] Both light and dark theme contrast adhere to WCAG AA guidelines.
- [ ] Applet compiles cleanly with no lint or TypeScript errors.
