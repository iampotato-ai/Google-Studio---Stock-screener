# Plan & Tasks: Trendlyne Analyst Upgrades for MAGNA

## 1. Technical Implementation Plan
Our implementation maps a clean, multi-tiered data fetching strategy onto the existing codebase with zero overhead.

### Architecture Overview
1. **Durable Cache/Storage**: Instead of introducing new database tables, we will reuse the existing `CorporateEvent` model. Any scraped analyst upgrade will be saved as a `CorporateEvent` with:
   - `symbol`: The stock symbol (e.g. `CAMPUS`)
   - `exchange`: `NSE`
   - `eventDate`: Date of the analyst report (YYYY-MM-DD)
   - `eventType`: `ANALYST_UPGRADE`
   - `headline`: `Analyst BUY Upgrade: [Broker Name] (Target: [Price])`
   - `summary`: A concise description of the upgrade/BUY rating
   - `source`: `Trendlyne / News RSS`
2. **Multi-Tier Scraper (`fetchTrendlyneAnalystUpgrades(symbol)`)**:
   - **Tier 1 (Gemini Search)**: Uses Gemini 3.5 Flash with search grounding to scan Trendlyne/Google for broker ratings. We enforce a 5-second strict timeout.
   - **Tier 2 (Google News RSS fallback)**: If Gemini fails (e.g., quota exceeded), we fetch the Google News RSS feed for the symbol with a search query filtering for analyst BUY upgrades.
   - **Tier 3 (Database scan)**: Read stored corporate events.
3. **Trigger Points**:
   - Whenever `/api/ep/:symbol/detail` is requested, we run the sync in the background or await it if no events exist.
   - When calculating MAGNA in the stock leaders API, it automatically picks up the stored `CorporateEvent` rows, meaning MAGNA stars update seamlessly.

---

## 2. Tasks

- [ ] **Task 1: Implement the Multi-Tier Scraper in `server.ts`**
  - **Description**: Add `fetchAndSyncTrendlyneUpgrades(symbol)` to `server.ts`. This handles Tier 1 (Gemini search grounding) and Tier 2 (Google News RSS broker upgrades scan) and writes them to `prisma.corporateEvent`.
  - **Acceptance**: The function fetches upgrades, parses them, and upserts them to the DB.
  - **Verify**: Run a small node test on the function with a symbol.
  - **Files**: `/server.ts`

- [ ] **Task 2: Integrate into Detail Route and Background Sync**
  - **Description**: Call `fetchAndSyncTrendlyneUpgrades` inside the `/api/ep/:symbol/detail` route so that loading details triggers a sync. Also ensure `calculateMAGNA` can parse these saved events properly.
  - **Acceptance**: Loading stock detail queries and caches the upgrades.
  - **Verify**: Inspect `prisma.corporateEvent` database contents or call the detail API.
  - **Files**: `/server.ts`

- [ ] **Task 3: Polish Frontend Stars and Indicators**
  - **Description**: Enhance the MAGNA stars rendering in the stock table and bento grid to clearly highlight the analyst upgrade star/badge.
  - **Acceptance**: Row rows render correct star counts, and the detail modal shows a beautiful "Analyst Upgrades" MET status card.
  - **Verify**: Visual inspection of the browser iframe.
  - **Files**: `/static/js/app.js`
