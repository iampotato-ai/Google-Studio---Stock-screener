# Tasks: Bull Snort Custom List & CSV Scanner

- [ ] Task 1: UI Container for Custom Scan Ingestion
  - Acceptance: Expandable container with textarea and CSV drag-and-drop targets is added to `templates/index.html`.
  - Verify: Container is styled and toggle function works smoothly.
  - Files: `/templates/index.html`

- [ ] Task 2: CSV Parsing & String Normalization
  - Acceptance: Extraction logic successfully identifies NSE symbols from CSV uploads and pasted strings.
  - Verify: Pasting `"RELIANCE.NS, TCS, infy"` parses exactly to `["RELIANCE", "TCS", "INFY"]`.
  - Files: `/static/js/app.js`

- [ ] Task 3: Trigger POST Screener Call
  - Acceptance: Clicking "Run Screen" with custom symbols dispatches a POST request to `/api/bull_snort/screen` and renders real calculations.
  - Verify: Results populate in the UI; linter and compiler compile successfully.
  - Files: `/static/js/app.js`
