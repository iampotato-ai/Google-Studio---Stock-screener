# Plan: Bull Snort Custom List & CSV Scanner

## Implementation Phases

### Phase 1: User Interface Enhancements
1. **Custom Scanner Drawer/Panel:**
   - Add a subtle expandable drawer or button group `[📋 Custom Scan]` in `templates/index.html` under the parameter bar.
   - Design a premium, modal-like or expandable container containing:
     - A drag-and-drop file upload target supporting CSV files.
     - A textarea for copy-pasting a list of comma, space, or newline-separated symbols.
     - A quick symbol counter/preview (e.g., `"Detected 125 unique tickers"`).
2. **Tailwind Classes:** Use existing styling elements to preserve aesthetic continuity.

### Phase 2: Client-side Parsing & Extraction Engine
1. **CSV Parsing Function:**
   - Implement `parseNSEExcelCSV(text: string): string[]` in `static/js/app.js` to process the uploaded file content.
   - It will handle standard CSV formatting, looking specifically for a column labeled `SYMBOL` or using the first column of the raw text.
2. **Textarea Extractor:**
   - Implement extraction logic that automatically splits pasted text, cleans up common formatting noise (such as `.NS` suffixes, spaces, or exchange prefixes like `NSE:`).
3. **Queue / Batch Guard:**
   - Guard against sending more than 150 tickers in a single scan to avoid yfinance rate limits. If a user uploads a large sheet, warn them and suggest scanning the first 100-150 tickers.

### Phase 3: Integration & Backend Triggering
1. **Integrate with `Run Screen` logic:**
   - When custom mode is active, the `btn-run-bull-snort` click event will capture the extracted symbol list.
   - It will dispatch a `POST` request to `/api/bull_snort/screen` with the symbol list in the JSON payload body.
2. **Progress Indicators:**
   - Display a refined spinner and a live indicator: `"Scanning 24 symbols... Checking historical data..."`.
3. **Rendering:**
   - Render results directly in the standard Bull Snort results table.

---

## Risks & Mitigations
- **Risk:** High volume of custom tickers could hit Yahoo Finance rate limits.
- **Mitigation:** Limit custom list size to 150 tickers per scan, and reuse database-cached daily bars first.
