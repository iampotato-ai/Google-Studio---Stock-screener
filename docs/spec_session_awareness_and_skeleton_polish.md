# Spec: Session Awareness & EOD Context + Initial Load Skeleton Polish

## Objective
1. **Session Awareness & EOD Context**: When the NSE market is closed (evenings and weekends), eliminate any ambiguity about whether market breadth metrics and screener stats represent live ticks or prior session close by providing clear, dynamic EOD sub-captions (e.g. `Showing Friday Close (EOD Data) • Market Opens Mon 09:15 IST (in 11h 45m)`).
2. **Initial Load & Skeleton Polish**: Replace raw waiting text ("Scanning Mid & Smallcap Leaders...", "Calculating Momentum Deltas...") in the Dashboard RS Blue Dot and Top Velocity widgets with shimmering skeleton loader cards matching the exact layout of the stock items, combined with immediate snapshot cache hydration (`localStorage`).

## Tech Stack
- Frontend: HTML5 / Vanilla CSS / Vanilla JavaScript (Jinja2 templates)
- Real-time time calculations in IST (UTC+5:30) with dynamic 5-second interval updates.

## Commands
- Lint: `npm run lint`
- Build: `npm run build`
- Dev server: `node server.ts`

## Project Structure
- `templates/index.html`: Header status elements, breadth bar session strip, dashboard RS and Velocity widget containers.
- `static/css/style.css`: Styles for `.market-eod-subcaption`, `.breadth-session-strip`, and `.dash-widget-skeleton-card`.
- `static/js/app.js`: Central market status engine (`getMarketSessionDetails`, `updateMarketStatusUI`) and dashboard widget loader (`loadDashboardWidgets`, skeleton generator, localStorage snapshot hydration).

## Boundaries
- Always: Calculate IST time accurately based on UTC offsets, handle weekend/weekday/pre-market/open/closed transitions, preserve all existing click and navigation functionality.
- Never: Hardcode dates or countdowns; avoid layout shifts on initial load.

## Success Criteria
1. Header displays `#market-session-badge` and `#market-eod-subcaption` updating in real-time with format:
   `Showing Friday Close (EOD Data) • Market Opens Mon 09:15 IST (in Xh Ym)` when closed, and live indicators when open.
2. Market Breadth section displays `#breadth-session-strip` confirming EOD Replay vs. Live ticks.
3. RS Blue Dot and Top Velocity widgets in the Dashboard render shimmering skeleton cards on load, hydrate immediately from `localStorage` if cached snapshots exist, and smoothly transition to fresh API data without displaying raw placeholder text.

## Status
- [x] Session Awareness & EOD Context implemented across Header & Breadth Bar.
- [x] Initial Load Skeleton Polish implemented in RS Blue Dot & Velocity widgets with `localStorage` snapshot caching.
- [x] Linting and TypeScript checks verified green.
- [x] Production compilation verified.

