# Spec: EP Screener Real Mathematical Calculations

## Objective
To replace randomized placeholders (`Math.random()`) in the backend/server code (`server.ts` specifically `/api/ep/refresh` endpoint) with actual mathematical calculations for:
1. **Consolidation Range** (60-day price consolidation percentage)
2. **Closing Candle Location (CLR)** (location of close relative to candle high and low)
3. **Relative Volume (RVOL)** (ratio of volume to its 20-day average)

This will align the EP screener signals with precise, deterministic calculations derived from real market data, mirroring the core Episode Pivot strategy rules.

## Tech Stack
- **Backend:** Node.js (v18+), Express, TypeScript, Prisma (SQLite database client)
- **Data Integrations:** Yahoo Finance (`yahoo-finance2`), TradingView
- **Mathematical Formulations:** Python (`app/services/ep_service.py`) and Architecture Spec (`/docs/features/ep_screener_architecture.md`) parity

## Commands
- **Build/Compile:** `npm run build` or AI Studio `compile_applet` tool
- **Lint:** `npm run lint` or AI Studio `lint_applet` tool
- **Dev Server:** `npm run dev`

## Project Structure
- `/server.ts` → Express server, API endpoints, background scheduler, and live-scoring loops
- `/prisma/schema.prisma` → SQLite database schema, defining `DailyBar`, `EpFeature`, `EpWatchlist`
- `/app/services/ep_service.py` → Reference Python business logic containing correct mathematical formulas

## Code Style
All formulas must use deterministic TS code. Example calculations:
```typescript
// CLR Calculation
const close_loc = (high - low) > 0 ? (close - low) / (high - low) : 0.5;

// RVOL Calculation
const avg_vol_20 = last20Bars.reduce((sum, b) => sum + b.volume, 0) / 20;
const rvol = avg_vol_20 > 0 ? current_volume / avg_vol_20 : 1.0;
```

## Testing Strategy
- **Lint Check:** Ensure no TypeScript syntax or compilation errors are introduced.
- **Dry-run Execution:** Trigger the refresh background job `/api/ep/refresh` via a POST request and inspect the calculated values persisted to `EpFeature` in the DB.
- **Log Verification:** Log calculation inputs and output scores to console during EP refresh to verify realistic values.

## Boundaries
- **Always:** Use fallback helpers to query Yahoo Finance or database history if current TradingView feed lacks historical data. Keep calculations deterministic.
- **Ask first:** Changes to DB schema (e.g. adding columns).
- **Never:** Commit or hardcode secrets, mock scores using Math.random() in production code.

## Success Criteria
- Eliminate all `Math.random()` calls inside the `epCandidates` scoring loop in `/api/ep/refresh`.
- Successfully fetch and process historical closes and volumes (up to 130 days to cover 3m, 6m, and 60d ranges).
- Calculate **Consolidation Range** precisely over 60 trading days.
- Calculate **Closing Candle Location (CLR)** exactly using today's candle values.
- Calculate **Relative Volume (RVOL)** against a 20-day volume SMA.
- Calculate sub-scores (`neglectScore`, `catalystScore`, `repriceScore`) and final `epScore` using deterministic formulas mapped from Python services.
