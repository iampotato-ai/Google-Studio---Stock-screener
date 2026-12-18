# Spec: Watchlist News & Catalysts

## Objective
To document the architecture, data flow, and scraping implementations that power the **News & Catalysts** features within the Watchlist screen. This encompasses general news aggregation, AI-driven sentiment/catalyst classification, corporate announcements, and Analyst Upgrade scraping.

## Tech Stack & Providers
- **Backend:** Node.js (Express), TypeScript, Prisma (SQLite/PostgreSQL)
- **AI/LLM Providers:**
  - NVIDIA NIM (`meta/llama-3.1-70b-instruct` or `openai/gpt-oss-120b`) for news sentiment analysis.
  - Google Gemini (`gemini-3.5-flash`) with Search Grounding for live analyst upgrade extraction.
- **News Sources:** Yahoo Finance API, Google News RSS, MarketAux.

---

## 1. News Aggregation Data Flow (`/api/news`)

When a user views the Watchlist and interacts with a ticker, the frontend (`static/js/app.js`) queries the `/api/news?symbol={TICKER}` endpoint. The backend aggregates news from a waterfall of providers to ensure maximum coverage:

1. **Yahoo Finance API:** Uses the `yahoo-finance2` package to fetch recent news. Validates that the returned articles actually match the Indian stock ticker (using regex and related tickers check) to prevent noisy/unrelated international news.
2. **Google News RSS (Fallback 1):** Scrapes `news.google.com/rss/search` for `[SYMBOL] NSE India OR [SYMBOL] stock`. Custom regex parsing extracts the `<item>`, `<title>`, `<link>`, and `<pubDate>`.
3. **MarketAux (Fallback 2 - Optional):** If an API key is present, pulls premium structured financial news.

---

## 2. Catalyst & Sentiment Engine (NVIDIA NIM)

Raw news is often noisy. To turn "News" into actionable "Catalysts", the aggregated articles are piped through an LLM.

- The backend takes the top 5 most recent deduplicated articles.
- Sends a prompt to **NVIDIA NIM** (`meta/llama-3.1-70b-instruct`) acting as a Financial Analyst.
- The LLM returns a structured JSON object containing:
  - `sentiment`: Categorized strictly as `sent-positive`, `sent-neutral`, or `sent-negative`.
  - `summary`: A synthesized 1-2 sentence explanation of *why* the news acts as a catalyst and its expected impact on the stock.
- The analyzed results are cached in-memory (`nimNewsCache`) for 5 minutes to prevent redundant LLM calls and reduce API latency.
- *Resilience:* A retry wrapper (`callNvidiaNimWithRetry`) includes exponential backoff and a fallback to Gemini (`gemini-flash-lite-latest`) if NIM is unreachable.

---

## 3. Analyst Upgrades Scraping Implementation

A critical piece of the "Catalyst" view is tracking institutional/broker upgrades (e.g., from Trendlyne). The application handles this asynchronously in the background (`fetchAndSyncTrendlyneUpgrades`) using a two-tier strategy:

### Tier 1: Gemini Search Grounding
- Uses the `@google/genai` SDK with the `gemini-3.5-flash` model.
- **Tooling:** Enables `{ googleSearch: {} }` to give the model real-time web access.
- **Prompt:** Instructs the model to search specifically for "analyst research reports, brokerage ratings, or upgrades on Trendlyne for the stock [SYMBOL] in India."
- **Extraction:** Forces a JSON schema containing `broker`, `rating` (e.g., BUY, ADD), `target_price`, and `summary`.
- **Validation:** Only persists the data to the database as a `CorporateEvent` (type: `ANALYST_UPGRADE`) if the rating contains positive momentum keywords (BUY, STRONG BUY, OUTPERFORM, ACCUMULATE).

### Circuit Breaker Pattern (Rate Limit Handling)
To prevent blocking the event loop or spamming the Gemini API when rate limits (`429 RESOURCE_EXHAUSTED`) are hit, the codebase uses a **Circuit Breaker**:
- If a 429 is encountered, `geminiCircuitBreakerUntil` is set to `Date.now() + 15 minutes`.
- Subsequent upgrade checks skip Tier 1 immediately and fall back to Tier 2 until the cooldown expires.

### Tier 2: Google News RSS Fallback
- If Gemini yields no results or the circuit breaker is open, the system queries the Google News RSS feed.
- It scans article titles against strict RegEx filters:
  - `Upgrade regex`: `/upgrade|target raise|target raised|buy rating|outperform|.../i`
  - `Buy regex`: `/\bbuy\b|\bstrong buy\b|\baccumulate\b|\badd\b/i`
- Matches are persisted as an `ANALYST_UPGRADE` event and tagged with the source (e.g., "Google News / RSS").

---

## 4. Watchlist Frontend UI Behavior

1. **Trigger:** `fetchGoogleNews(ticker)` is fired when the user selects a ticker in the watchlist.
2. **State Management:** Tracks `newsLoadingTickers` Set to prevent duplicate simultaneous network requests.
3. **Display:** 
   - Rendered in an "Announcements / Upcoming Events" panel.
   - UI elements include a colored sentiment pill (🟢, 🟡, 🔴) mapped from the NIM output.
4. **MAGNA Indicator integration:**
   - If a ticker has an active `ANALYST_UPGRADE` in the database, the backend flags it in the `magna_details.a2` property.
   - The frontend intercepts this flag and conditionally renders a `[ANALYST]` badge next to the stock's MAGNA star rating, alerting the user to the positive institutional catalyst.
