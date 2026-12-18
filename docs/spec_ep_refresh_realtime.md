# Spec: Real-time Price and Indicator Updates on EP Refresh

## Objective
The goal is to fix the issue where candidate listings in the EP (Episodic Pivots) screen do not show real-time changes (the close price displays as ₹0, and the daily change %, gap %, and close LOC are static scan-time database values).

Specifically, we will:
1. Eliminate the hardcoded `close: 0` in `/api/ep/today`.
2. Enrich the candidates returned by `/api/ep/today` with live or cached real-time metrics (close price, daily change %, gap %, relative volume, and close LOC) from the high-performance TradingView stock universe cache (`getUniverseCached()`).
3. Enhance `fetchCurrentPrice` to look up stock prices from `getUniverseCached()` first, before querying the database or falling back to Yahoo Finance, ensuring that the watchlist is also instantly updated with real-time quotes on refresh.
4. Update the EP Detail modal's historical bar-data endpoint to append or overlay today's live/cached daily candle so that the candlestick chart shows today's price action even before it is persisted in the historical DB.

## Tech Stack
- Backend: Node.js (TypeScript) with Express, Prisma Client (SQLite DB for dev)
- Frontend: Vanilla JS/CSS/HTML (Tailwind utility classes)
- Integrations: TradingView Scan API, Yahoo Finance

## Commands
- Build/Compile: `npm run build`
- Lint: `npm run lint`

## Project Structure
- `/server.ts` - Main Express server hosting API routes (`/api/ep/today`, `/api/ep/:symbol/detail`, `/api/ep/watchlist`) and helper methods.
- `/static/js/app.js` - Client-side state manager and table rendering functions (`renderEPListingsTable`, `renderEPWatchlistTable`).

## Success Criteria
- **Real-time candidates data**: The `/api/ep/today` endpoint returns accurate live close prices (not `0`), up-to-date daily change %, gap %, relative volume, and close LOC from the live TradingView cache.
- **Instant watchlist updates**: The EP Watchlist table displays current market prices (CMP) and gain percentages calculated from the live TradingView data on page refresh.
- **Real-time Detail charts**: Opening the EP Detail modal for any candidate displays today's live candlestick in the chart, corresponding to current session activity.
- **Compilation**: The server compiles and lints cleanly without any type errors.

## Boundaries
- Always: Maintain strict backward-compatibility of JSON response schemas so no frontend rendering structures break.
- Ask first: Schema changes, introducing heavy NPM packages.
- Never: Re-introduce hardcoded placeholder prices (`close: 0`) or bypass the Thread-Safe background lock in the server.
