# Spec: Dashboard Redesign & MidSmallcap 400 Command Center

## Objective
Redesign and enrich the **Dashboard** tab of MomentumScan into a high-powered market command center tailored for NSE Mid & SmallCap swing traders. The new dashboard will integrate live market regime indicators, RS Blue Dot leadership tickers (vs Nifty MidSmallcap 400 benchmark), sector rotation heatmaps, top velocity movers, and real-time alert logs.

## Tech Stack
- Frontend: HTML5, CSS3 (CSS Custom Properties & Glassmorphism), Vanilla JavaScript ES2022
- Icons: Lucide Icons (`window.initIcons`)
- Backend API: Express / Node.js (`server.ts`), Flask REST API (`/api/v1/scores`, `/api/v1/breadth`, `/api/v1/screener`)

## Commands
- Lint: `npm run lint`
- Build: `npm run build`
- Start: `npm start`

## Key Visual & Functional Components
1. **Regime & Breadth Overview Banner**:
   - Market Regime Gauge (Score + Band, e.g., Bearish 31 or Bullish 75)
   - Dynamic Action Recommendation Banner (e.g., "Bearish Regime Active — Avoid new long entries" or "MidSmallcap Outperformance Active — Focus on RS Blue Dot Leaders")
   - A/D Ratio bar, % Above MA, Near 52W High, New Highs/Lows, and Scan Hit Rate.

2. **RS Blue Dot Leaders Widget (vs Nifty MidSmallcap 400)**:
   - High-visibility card highlighting top Mid & SmallCap market leaders with Mansfield RS > 0 and 52-week RS breakouts.
   - Direct click-to-open stock details drawer or TradingView chart.

3. **Sector Heatmap & Rotation Grid**:
   - Responsive cards displaying top sector strength (e.g., Industrial, Consumer, Auto, Metals) with color-coded strength bars.
   - Quick filter trigger to isolate stocks in the selected sector within the Screener or MCS tab.

4. **Velocity Movers & Setups Dashboard Panel**:
   - Quick-access list of Top 5 Momentum Velocity Gainers (`delta_5d`).
   - Live Alert Log panel with filter toggles for Regime, Swing Score, Kronos, and Deal alerts.

## Success Criteria
- [x] High-contrast, clean dark glassmorphism layout adhering to MomentumScan aesthetic.
- [x] Dynamic integration with Mansfield RS vs Nifty MidSmallcap 400 benchmark.
- [x] Fully responsive layout across desktop and mobile devices.
- [x] Zero console or linter errors; passes `npm run lint` and `npm run build`.
