# Spec: Newsdesk Integration — Indian Market Financial News Terminal & Stock Intelligence

## Objective
Integrate the high-speed, calm Indian financial news terminal from [MrChartist/Newsdesk](https://github.com/MrChartist/Newsdesk) into MomentumScan. This replaces slow, fragile external scraping (Google News RSS redirect loops and Yahoo Finance search delays) with:
1. **Multi-Source Ingestion & Local Cache**: Ingest 30+ top Indian financial feeds (Economic Times, Livemint, Business Standard, Moneycontrol, NDTV Profit, Financial Express, Reuters India, Bloomberg) into a local SQLite database (`data/newsdesk.db`) with 30-day retention and automated background sync.
2. **Sub-millisecond Entity & Ticker NLP**: Automatic entity recognition against 500+ NSE instruments, mapping company names and aliases directly to NSE stock symbols.
3. **Algorithmic TextRank Summarization & Key Figures**: Instant bullet-point extraction and financial metrics extraction (`/api/news/summary`) without leaving MomentumScan.
4. **Dedicated Newsdesk Terminal Workspace**: A modern, responsive workspace tab in MomentumScan featuring categorized feed filtering, multi-source filters, ticker tags with 1-click cross-navigation, and an article reader/summary drawer.
5. **Unified Modal & Watchlist News**: Upgrade the Watchlist news card and Stock Events/News modal to leverage instant Newsdesk articles with resolved URLs and publisher branding.

---

## Tech Stack
- **Backend**: Express, TypeScript, SQLite (`better-sqlite3`), `fast-xml-parser`, `cheerio`
- **Frontend**: Vanilla JavaScript / HTML5 / CSS with Tailwind & glassmorphism theme, Lucide icons
- **Data Engine**: `src/services/newsdesk/` (ingestion, entity mapping, TextRank extractive summarization, safe article proxy)

---

## Commands
- **Build**: `npm run build`
- **Compile Applet**: AI Studio applet compilation tool
- **Dev Server**: `npm run dev` (running via `tsx server.ts` on port 3000)
- **Lint**: `npm run lint`

---

## Project Structure
```
src/services/newsdesk/
  ├── db.ts               → SQLite database initialization, indexing, and queries
  ├── feedProxy.ts        → RSS ingestion engine for 30+ Indian & global financial feeds
  ├── instruments.json    → 500+ NSE stock definitions, aliases, and company metadata
  ├── instruments.ts      → In-memory instrument lookup and fuzzy ticker matcher
  ├── companyMap.ts       → News entity tagger & ticker extraction pipeline
  ├── summarize.ts        → Algorithmic TextRank extractive summarizer & key numbers extractor
  ├── gnewsResolver.ts    → Google News redirect decoder
  ├── safeFetch.ts        → SSRF-safe HTTP fetching client with timeouts
  └── index.ts            → Service facade and exports
server.ts                 → Newsdesk API endpoints (/api/news/feed, /sources, /categories, /summary, /article-proxy)
templates/index.html      → Newsdesk workspace navigation tab, Newsdesk view markup, summary modal
static/js/app.js          → Newsdesk UI controller, feed rendering, search/category filters, summary drawer
docs/spec_newsdesk_integration.md → This specification document
```

---

## Code Style
- **TypeScript & Vanilla JS**: Explicit types, robust error handling, async/await with timeouts, zero unhandled promise rejections.
- **Glassmorphism UI**: Consistent with MomentumScan's dark terminal theme (`#131722`, `#181b24`, `#2a2e39` borders, vibrant source badge pills).

Example:
```typescript
// Fast entity lookup and company mapping
const ndArticles = getNewsdeskArticlesByCompany(rawSymbol, 30);
const formatted = ndArticles.map(a => ({
  title: a.title,
  publisher: a.source?.name || 'Financial Newsdesk',
  link: a.link,
  pub_date: a.pubDate,
  category: a.category,
  description: a.description
}));
```

---

## Testing Strategy
- **Unit & Endpoint Verification**: Direct curl/node tests verifying:
  1. `/api/news/feed`: Pagination, category filtering, search filtering, source filtering.
  2. `/api/news/sources` & `/api/news/categories`: Aggregated statistics.
  3. `/api/news?symbol=:ticker`: Sub-millisecond response for top NSE stocks (RELIANCE, TCS, INFY).
  4. `/api/news/summary`: Algorithmic TextRank extraction.
- **UI Verification**:
  1. Verify workspace tab switching to "Newsdesk" activates `#view-newsdesk`.
  2. Verify category pills and search inputs filter the feed dynamically.
  3. Verify clicking a company badge (`RELIANCE`) filters feed or opens chart.
  4. Verify "Instant Summary" opens the drawer with bullet points.
  5. Verify Watchlist news preview and modal display verified Newsdesk headlines.

---

## Boundaries
- **Always do**: Use real publisher feeds and decoded URLs; graceful fallbacks if network fails; responsive layout on mobile/desktop; keep build clean (`npm run build`).
- **Ask first**: Large database schema drops or removing legacy endpoints that could break third-party consumers.
- **Never do**: Expose API keys; block main thread on feed parsing; use infinite polling intervals.

---

## Success Criteria
- [x] Backend services (`src/services/newsdesk/`) initialized with SQLite database (`data/newsdesk.db`).
- [x] REST API endpoints (`/api/news/feed`, `/api/news/sources`, `/api/news/categories`, `/api/news/summary`, `/api/news/article-proxy`) operational.
- [x] Company news lookup (`/api/news?symbol=:ticker`) powered primarily by Newsdesk with < 50ms latency.
- [x] Dedicated "Newsdesk" workspace tab integrated in navigation bar with high-impact UI.
- [x] Category, source, and search filters interactive and instant.
- [x] Ticker badges linked with 1-click cross-navigation (Charts/Watchlist).
- [x] Quick summary modal displaying extracted bullet points and key figures (`openNewsdeskSummary`).
- [x] Watchlist Detail Card and Stock Events modal updated to show verified Newsdesk articles.
- [x] Watchlist Sections updated with "Section News & Intel" modal powered by Newsdesk batch API (`/api/news/section`).
- [x] Watchlist announcements feed updated with section and whole-watchlist filtering using Newsdesk APIs.
- [x] `npm run build` and `compile_applet` pass cleanly.
