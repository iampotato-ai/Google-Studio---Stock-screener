# Spec: Bull Snort Screener Migration

## Assumptions Made
1. This is a full-stack Node.js application using Express, TypeScript, Prisma, and PostgreSQL.
2. The user has already run historical backfills/data preparation via the Backtester tab, resulting in over 96,000 `DailyBar` rows stored in the database for 62 symbols.
3. The Bull Snort front-end UI (`static/js/app.js`) is fully functional but expects the real computed screening results from the `/api/bull_snort/screen` endpoint.
4. The user wants the backend to prioritize database-stored bars (`DailyBar`) first, only performing live Yahoo Finance calls as a fallback if the symbol has fewer than 230 bars (the minimum lookback required for calculations).

---

## Objective
Migrate and implement the high-precision "Bull Snort" institutional accumulation and breakout indicator/screener algorithm from Python to TypeScript on the Node/Express backend (`server.ts`). Ensure it seamlessly processes both GET (uses the default list of symbols present in `DailyBar` or active stocks) and POST requests (uses a user-supplied symbol array), checking the local database first to avoid redundant Yahoo Finance network calls.

## Tech Stack
- **Backend:** Node.js, Express, TypeScript, Prisma ORM, PostgreSQL database, `@google/genai` (for general SDK), `yahoo-finance2` (for live fallback quotes).
- **Frontend:** Vanilla HTML5/CSS3/JS (`static/js/app.js`), Lucide icons, TradingView widgets.

## Commands
```bash
# Run the dev server on Port 3000
npm run dev

# Compile TypeScript / Build check
npm run build

# Run unit tests
npm run test
```

## Project Structure
- `server.ts` — Main API server and route handler, containing the relocated Bull Snort algorithm, database checkers, and endpoints.
- `static/js/app.js` — Client-side UI handler (already calls `/api/bull_snort/screen`).
- `docs/features/BULL_SNORT_MIGRATION_SPEC.md` — This specification document.

## Code Style
Standard TypeScript with clean mathematical implementations for technical analysis indicators (rolling SMA, averages, ratios).

Example implementation pattern for accumulation score:
```typescript
function scoreBaseAccumulation(
  close: number[],
  volume: number[],
  dma200: number[],
  lookback: number
) {
  // mathematical translation of pandas series operations ...
}
```

## Testing Strategy
- Manual verification via the preview application.
- API response structure validation: The returned objects must contain all keys expected by `renderBullSnortTable` in `static/js/app.js` (including `symbol`, `pct_change`, `vol_ratio`, `close_position`, `dma200`, `current_gap_pct`, `max_gap_6mo_pct`, `n_vol_pivots`, `n_vol_surges`, `accumulation_score`, and `final_score`).

## Boundaries
- **Always:** Use native `prisma.dailyBar` to query local data before initiating any yfinance calls.
- **Ask first:** Modifying client-side CSS or UI structures beyond the required fields.
- **Never:** Use mock data generators for active screener screens; calculate from actual historical series.

## Success Criteria
- [x] **Database-First Logic:** Backend queries `DailyBar` table first. If a ticker has $\geq 230$ historical bars, it skips any live API calls.
- [x] **Fallback Ingestion:** If a ticker has $< 230$ bars, the backend fetches 2 years of history from Yahoo Finance, computes technical indicators, saves the bars in `DailyBar` to cache them, and then runs calculations.
- [x] **Complete Indicator Output:** The `/api/bull_snort/screen` endpoint calculates and returns real scores (final_score, accumulation_score, dma_slope_norm, volume pivots/surges) instead of hardcoded mock records.
- [x] **Fully-Compatible Schema:** All fields used in `static/js/app.js:renderBullSnortTable` are fully populated.
- [x] **No App Crashes:** Linter and compilation checks pass with zero syntax or runtime types error.
