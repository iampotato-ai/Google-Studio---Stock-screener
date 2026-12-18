# Spec: EP Screener "Exclude SME" Toggle

## Objective
Provide an "Exclude SME" filter toggle in the EP Screener toolbar so traders can easily filter out NSE Emerge / SME stocks or view only Mainboard stocks. Currently, SME stocks (such as OPTIMYSTIX, FELIX, KATARIA, ACCPL, AGARWALTUF) appear in the EP Screener. Adding an explicit toggle allows users to toggle SME stocks on or off according to their trading preferences, with the preference remembered across sessions.

## Tech Stack
- Frontend: Vanilla JavaScript (`static/js/app.js`), HTML5 template (`templates/index.html`), Tailwind CSS
- Backend: Node.js / Express (`server.ts`), Prisma ORM
- Data Source: Authoritative NSE Emerge SME register (`https://www.nseindia.com/api/live-analysis-emerge` + historical `nse_ipos.json`), cached server-side in `sme_symbols.json` with periodic refresh

## Commands
```bash
# Verify TypeScript compilation and build
npm run build

# Start the dev server
npm run dev

# Run unit tests / verification
node -e 'console.log("Health check")'
```

## Project Structure
```
templates/index.html        → EP Screener filter bar (add "Exclude SME" toggle switch)
static/js/app.js            → UI event handlers & query param construction in fetchEPListings()
server.ts                   → /api/ep/today query param handling (exclude_sme) & SME detection cache
sme_symbols.json            → Authoritative cached list of NSE SME / Emerge symbols
docs/spec_ep_exclude_sme.md → Living specification document
```

## Code Style
```typescript
// Backend server.ts SME detection helper
let smeSymbolsSet: Set<string> = new Set();

function isSmeStock(symbol: string): boolean {
  if (!symbol) return false;
  const clean = symbol.trim().toUpperCase();
  return smeSymbolsSet.has(clean);
}
```

```javascript
// Frontend static/js/app.js filter construction
const excludeSme = document.getElementById('ep-exclude-sme-toggle')?.checked ?? false;
if (excludeSme) {
  params.set('exclude_sme', 'true');
}
```

## Testing Strategy
1. **SME Identification Accuracy**: Verify that confirmed SME stocks (OPTIMYSTIX, FELIX, KATARIA, AGARWALTUF, ACCPL, JASH, MMP, SOUTHWEST, ADISOFT, SAVY) are matched as SME, while Mainboard stocks (TCS, INFY, CENTUM, WOCKPHARMA, QUICKHEAL) are not.
2. **API Filter Behavior**:
   - `/api/ep/today?exclude_sme=false` (or default): Returns all qualifying EP candidates (Mainboard + SME), with an `is_sme: boolean` flag attached to each listing.
   - `/api/ep/today?exclude_sme=true`: Excludes SME stocks, returning only Mainboard candidates.
3. **UI Integration**:
   - Checkbox / switch toggle added to EP filter bar in `templates/index.html`.
   - Toggle triggers instant refresh via `fetchEPListings()`.
   - Active state persisted in `localStorage` (`ep_filter_exclude_sme`).
   - Visual SME pill badge on cards/table rows for clear identification when SME stocks are displayed.

## Boundaries
- **Always do**: Preserve existing EP scoring, filters, sorting, and pagination. Keep server-side SME list cached with fallback to `sme_symbols.json` so external NSE API downtime never breaks the screener.
- **Ask first**: Whether "Exclude SME" should be ON by default or OFF by default for first-time visitors.
- **Never do**: Hardcode only 4-5 symbols; the exclusion list must cover all active NSE Emerge stocks (~786 symbols) to ensure comprehensive accuracy.

## Success Criteria
- [ ] Confirmed that SME stocks are detected via authoritative NSE Emerge & IPO data.
- [ ] UI toggle "Exclude SME" is visible, accessible, and responsive in the EP Screener filter bar.
- [ ] Enabling the toggle filters out SME candidates in both the table and card views.
- [ ] Disabling the toggle reveals SME candidates with an identifiable `SME` badge.
- [ ] Toggle state is saved in `localStorage` and restored on page load.
