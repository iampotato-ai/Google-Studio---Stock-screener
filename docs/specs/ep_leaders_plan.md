# Plan: EP Leaders View Implementation

## 1. Major Components and Dependencies
- **Backend API Endpoints (`app/api/v1/ep.py`):**
  - Route: `/ep/leaders` (GET)
  - Accepts parameters: `sector` (default 'all'), `timeframe` (default 'all')
  - Uses a TradingView batch query to build a `symbol -> sector` map dynamically (with file-based caching for optimal performance).
  - Processes `ep_leaders_report.json` to filter events by `timeframe`, recalculates statistics, and returns a sorted list of stocks.
  - Returns a list of unique available sectors to populate the frontend dropdown.
- **Frontend UI Integration (`templates/index.html`):**
  - Add sub-tab button under EP Screener sub-tabs: `<button class="ep-sub-tab" data-sub="leaders">EP Leaders</button>`.
  - Add corresponding container: `<div class="ep-panel" id="ep-panel-leaders" style="display: none;">`.
  - Create a modern layout with search bar, sector filter, timeframe filter, stats summary, and interactive results table.
- **Frontend Interactivity Script:**
  - Logic to handle sub-tab click.
  - Logic to fetch `/api/v1/ep/leaders` with current filters.
  - Logic to render the table rows with expandable detail drawers showing individual historical events.
  - Logic to handle client-side search, pagination, and sorting.

## 2. Implementation Order
1. **Backend Endpoints:** Build the `/ep/leaders` endpoint and verify its outputs.
2. **Frontend View Structure:** Update `templates/index.html` to inject the new EP Leaders sub-tab and the table container with filters.
3. **Frontend Interactivity Logic:** Implement Javascript code to fetch data, handle filters, sort columns, search symbols, and toggle individual stock event drawers.
4. **Verification & Refinement:** Run the application, verify responsiveness, type safety, visual layout, and test filter combinations.

## 3. Risks & Mitigations
- **Risk:** Reading and filtering `ep_leaders_report.json` dynamically on every request might be slow.
- **Mitigation:** The JSON file contains ~500-1000 stocks which is extremely lightweight and parses in <5ms. Sector mapping is cached locally to avoid redundant TradingView network calls.
- **Risk:** Some stocks from historical events might have "Unknown" sectors if they are no longer in the NSE database or TradingView.
- **Mitigation:** Gracefully fallback to "Unknown" sector and allow filtering them.
