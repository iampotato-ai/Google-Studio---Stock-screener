# Tasks: EP Leaders Implementation

- [ ] Task 1: Create the backend endpoint `/api/v1/ep/leaders`
  - Acceptance: Endpoint is callable and returns a list of ranked EP leaders with computed statistics, sectors, and unique sector list.
  - Verify: Call `/api/v1/ep/leaders` via mock request or inspect output.
  - Files: `app/api/v1/ep.py`

- [ ] Task 2: Add sub-tab button and panel in `templates/index.html`
  - Acceptance: Button is visible under Episodic Pivot Screener sub-tabs; panel structure with filters, search, and table header is defined.
  - Verify: Refresh UI and see the new sub-tab button and its styling.
  - Files: `templates/index.html`

- [ ] Task 3: Implement client-side JavaScript for fetching and rendering data
  - Acceptance: Clicking the sub-tab triggers data fetching, filtering works dynamically, headers are sortable, search input filters symbols, and table rows can be expanded to show event lists.
  - Verify: Try interactive filtering and search in the browser interface.
  - Files: `templates/index.html` (or `static/js/app.js` if frontend code is in a separate file)
