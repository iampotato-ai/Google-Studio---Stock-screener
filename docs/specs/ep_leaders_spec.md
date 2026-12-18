# Spec: EP Leaders View

## Objective
Create a new tab in the Episodic Pivot (EP) Screener view titled "EP Leaders" that aggregates and ranks stocks based on historical returns during past successful EP events. This view will empower users to discover which stocks are consistent, top-performing leaders during EP catalysts and likely to repeat their performance in future EP events. The interface will include filters for Sector and Timeframe.

## Tech Stack
- Backend: Flask, Python 3.8+, SQLite (SQLAlchemy)
- Frontend: Vanilla HTML5, CSS3 (Tailwind CSS utilities), JavaScript (ES6+), Lucide Icons
- Data Source: Pre-calculated `ep_leaders_report.json` generated from historical Daily Bars and EP Features

## Commands
- Run application locally: `python3 run.py`
- Run test suite: `pytest`
- Build / Lint: `npm run lint` / `npm run build` (if frontend assets were bundled, but this repository uses vanilla JS/CSS)

## Project Structure
- `templates/index.html` → Add "EP Leaders" button to EP sub-tabs, add corresponding view panel with responsive table, filters, and charts.
- `app/api/v1/ep.py` → Add `/ep/leaders` REST endpoint.
- `static/js/` or inline Javascript in `templates/index.html` → Add JS event handlers, data fetching, sorting, pagination, and dynamic rendering for EP Leaders.
- `ep_leaders_report.json` → Read the historical performance database report containing aggregated EP statistics.

## Code Style
### Backend (Python/Flask)
- Type annotations where applicable.
- Exception handling with structured JSON error responses.
- Explicit formatting for dates and percentages.

### Frontend (JavaScript/HTML)
- Descriptive class names aligned with Tailwind CSS.
- Monospace font styling (`font-variant-numeric: tabular-nums`) for numeric table columns.
- Smooth transitions on interactive hover states.

## Testing Strategy
- Manual verification of the EP Leaders tab load and UI rendering.
- Verify filtering behavior (Sector dropdown, Timeframe select).
- Verify table column sorting works as expected (average return, win rate, max return, etc.).

## Boundaries
- **Always do:** Fetch actual data from `ep_leaders_report.json`, dynamically update table statistics upon filtering.
- **Ask first:** None.
- **Never do:** Use hardcoded mock data for the leaders list when actual analyzed data is available.

## Success Criteria
- [ ] A new tab button labeled "EP Leaders" is added to the EP Screener sub-tabs bar.
- [ ] Clicking "EP Leaders" hides all other EP sub-panels and displays the EP Leaders panel.
- [ ] Sector filter dropdown is dynamically populated with sectors present in the universe of analyzed stocks.
- [ ] Timeframe filter select allows filtering past events by: All Time, Last 1 Year, Last 3 Years, Last 5 Years.
- [ ] Statistics (epCount, winRate, avgReturn, maxReturn, avgEpScore) are dynamically recalculated on the server based on the selected timeframe.
- [ ] The table is sortable by any column (Symbol, EP Count, Avg Return, Max Return, Win Rate, Avg EP Score).
- [ ] Row expandable details are implemented to list individual past EP events for that stock (date, EP score, return %).
- [ ] A search input is available to search for specific symbols within the leaders list.

## Open Questions
None.
