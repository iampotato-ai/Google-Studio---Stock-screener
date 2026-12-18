# Spec: IPO Momentum Daily Range Fix & Enhancement

## Objective
Fix the "Daily Range" feature on the IPO Momentum tab across backend data pipelines, API endpoints, table rendering, sorting, and filter controls.
Previously:
1. `dayLow` and `dayHigh` in `IpoMetricsCache` were identical (`dayLow === dayHigh`) for all 170 IPO stocks because Yahoo Finance chart history includes an unfinalized/closed trailing quote with null high/low, defaulting both to `currentPrice`.
2. As a result, the `Day's Range` column in the IPO table always rendered a dash (`-`) instead of the visual position bar.
3. Column sorting by `Day's Range` failed because all computed range percentages evaluated to `-1`.
4. The toolbar filter was labeled `Day Range (%):` but was bound only to `change_min` and `change_max` (`changePct`), creating confusion and causing searches for daily range (e.g. 50% to 100%) to return 0 results.
5. `/api/ipo/listings` did not enrich `dayLow` and `dayHigh` from real-time quotes or TradingView universe cache, and omitted `day_range_pct` from the returned listing objects.
6. CSV export for `day_range_pct` exported `-` or identical high/low.

## Tech Stack
- Frontend: Vanilla JavaScript (`static/js/app.js`), HTML5 (`templates/index.html`), CSS3 (`static/css/style.css`)
- Backend: Node.js / Express / TypeScript (`server.ts`, `ipo_service.ts`)
- Database: SQLite / Prisma ORM (`prisma/schema.prisma`, `dev.db`)
- Data Feeds: TradingView Scanner, Yahoo Finance 2, NSE Real-time Quotes

## Commands
- Build: `npm run build`
- Dev restart: dev server automatically reloads or restart via applet controls
- Verification Script: `npx tsx scripts/verify_ipo_daily_range.ts`

## Project Structure
- `ipo_service.ts` -> Yahoo Finance chart parser, `dayLow`/`dayHigh` extraction logic, DB cache updates
- `server.ts` -> `/api/ipo/listings` endpoint, universe quote enrichment, sorting, filtering by `day_range_min`/`day_range_max` and `change_min`/`change_max`
- `static/js/app.js` -> IPO filter listeners, `filterIPOListingsLocally`, `getIPOCellHTML` range bar rendering, CSV export
- `templates/index.html` -> IPO filter toolbar with distinct `Day Change (%)` and `Day Range (%)` controls
- `scripts/verify_ipo_daily_range.ts` -> Verification script asserting valid daily ranges across IPO universe

## Code Style
- Clean TypeScript/JavaScript with strict null/undefined checks
- Guard against divide-by-zero (`dayHigh > dayLow`)
- Consistent CSS class `.day-range-container` and tooltip formatting matching Main Screener and EP Performance

## Testing Strategy
- Verification script querying `/api/ipo/listings` with various parameters:
  - Verify `day_range_pct`, `day_low`, `day_high` populated (>90% of active IPOs have valid visual bars)
  - Verify sorting by `day_range_pct` ascending and descending
  - Verify filtering by `range_min` and `range_max` (0-100%)
  - Verify filtering by `change_min` and `change_max`
  - Verify local and server-side filter coherence

## Boundaries
- Always: Preserve real exchange data integrity, maintain backward compatibility of API response fields.
- Never: Hardcode mock prices or break other screener views.

## Success Criteria
- [ ] Every IPO with market quote displays an interactive visual Daily Range bar with Low, High, Close, and % in tooltip.
- [ ] Sorting by `Day's Range` correctly sorts stocks by their position in the daily range (0% to 100%).
- [ ] Both Day Change (%) and Day Range (%) filters are available, clearly labeled, and filter correctly locally and on server.
- [ ] CSV export outputs Day's Range % as well as Low and High.
- [ ] Existing `IpoMetricsCache` database records are backfilled and repaired with correct `dayLow` and `dayHigh`.
