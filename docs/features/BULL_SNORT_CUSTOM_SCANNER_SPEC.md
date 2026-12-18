# Spec: Bull Snort Custom List & CSV Scanner

## Objective
Enable users to run the high-precision **Bull Snort Screener** on a custom list of symbols. Users can paste a list of symbols or upload/drag-and-drop a CSV file (such as the NSE stock listing sheet containing columns like `SYMBOL`, `NAME OF COMPANY`, etc.). The application will parse the symbols, download any missing or insufficient historical bars from Yahoo Finance, run the real-time screening algorithm, and render the signals dynamically.

---

## Assumptions Made
1. The backend `/api/bull_snort/screen` endpoint is already optimized to handle `POST` requests with a custom `{ symbols: string[] }` body, falling back to Yahoo Finance to fetch/cache 2 years of daily bar history on-demand.
2. The user wants a clean, unobtrusive UI integration within the existing **Bull Snort Screener** panel.
3. The CSV sheet can be parsed directly in the browser using a simple client-side parser (to avoid large file uploads) and extracting the `SYMBOL` column.

---

## Tech Stack
- **Frontend:** Vanilla HTML5, CSS3, ES6 JavaScript (`static/js/app.js`, `templates/index.html`).
- **Backend:** Express, TypeScript, Prisma ORM, PostgreSQL, `yahoo-finance2` (handles raw history downloads).

---

## Commands
```bash
# Run dev server
npm run dev

# Run linter
npm run lint

# Compile/Build
npm run build
```

---

## Project Structure
- `templates/index.html` — Custom input area (textarea for symbols, file uploader for Excel/CSV).
- `static/js/app.js` — Client-side event handling, CSV parsing, symbol extraction, POST request dispatcher, and rendering.
- `server.ts` — Existing backend handles calculations and yfinance downloads.

---

## Code Style
- Clean, semantic HTML.
- Responsive, accessible Tailwind styling matching the core visual guidelines.
- Clean client-side CSV parsing.

---

## Testing Strategy
- Verify custom list uploads containing known symbols (e.g. `ONESOURCE`, `RELIANCE`, `INFY`).
- Assert that invalid or noisy tickers are handled gracefully without crashing the screen.
- Verify file parsing extracts tickers properly from multi-column CSV formats.

---

## Boundaries
- **Always:** Deduplicate and normalize symbols to uppercase before sending to the backend.
- **Ask first:** Modifying any non-Bull Snort backend services.
- **Never:** Run custom scans with more than 150 tickers simultaneously to avoid Yahoo Finance IP rate-limiting issues during on-demand historical ingestion.

---

## Success Criteria
- [ ] Users can toggle/expand a "Custom Scan" drawer/modal in the Bull Snort Screener.
- [ ] Users can drag-and-drop or select any NSE CSV file, which instantly extracts symbols.
- [ ] Users can copy-paste a list of symbols (comma/space/newline separated).
- [ ] Clicking "Run Custom Screen" dispatches symbols to the POST endpoint, downloads history from Yahoo Finance on-demand, and displays the qualified accumulation/breakout signals.
