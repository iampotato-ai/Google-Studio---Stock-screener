# Spec: Trendlyne Analyst Upgrades Scraping for MAGNA

## Objective
The goal of this feature is to integrate real-time analyst rating upgrades and "BUY" calls into the "A" (Analyst Upgrades) pillar of the MAGNA scoring engine. Specifically:
1. Scraping or retrieving analyst "BUY" calls for specific stocks within the last six months from Trendlyne (or premium financial news portals if blocked).
2. Updating the "A" condition (a2) in `calculateMAGNA` inside `server.ts` based on these findings.
3. Propagating the score to both the leader lists and the single-stock detail modal.
4. Ensuring the frontend renders the star ratings dynamically and displays a clear "Analyst BUY Upgrade!" indicator when the criteria are met.

## ASSUMPTIONS I'M MAKING
1. Direct scraping of `https://trendlyne.com/research-reports/recent-upgrades/` is protected by AWS WAF (returning 405 Human Verification).
2. Gemini 3.5 Flash with Google Search Grounding (`googleSearch` tool) can query public search indexes of Trendlyne and fetch these updates without being blocked.
3. If Gemini API key quota is exceeded (429), we must fall back to a local RSS search on Google News/Yahoo News for broker upgrades, and to existing corporate announcements stored in `CorporateEvent`.
4. The system has `GEMINI_API_KEY` active in the environment, and we should use the new `@google/genai` library client.

---

## Tech Stack
- **Runtime**: Node.js (TypeScript) & Express
- **LLM SDK**: `@google/genai` (specifically Gemini 3.5 Flash)
- **Scraper / Fallbacks**: Google News RSS Scraper, Cheerio
- **Database**: SQLite / Prisma (`CorporateEvent`)

---

## Commands
- Build: `npm run build`
- Dev/Start: `npm run dev`
- Lint: `npm run lint`

---

## Project Structure
- `/server.ts` - Backend Express server, containing `fetchTrendlyneAnalystUpgrades`, `calculateMAGNA` adjustment, and caching layers.
- `/static/js/app.js` - Frontend views, including stock table rendering and detail modal bento grid.
- `/docs/spec_analyst_upgrades.md` - This specification.

---

## Code Style
We adhere to standard type-safe TypeScript. Below is an example of the multi-tiered retrieval function:

```typescript
async function fetchAnalystUpgrades(symbol: string): Promise<boolean> {
  try {
    // Tier 1: Try Gemini with Search Grounding
    const upgrades = await queryGeminiForUpgrades(symbol);
    if (upgrades && upgrades.length > 0) return true;
  } catch (err) {
    console.warn(`[Upgrades] Gemini search failed, falling back to RSS...`, err);
  }
  
  // Tier 2: Fallback to Google News RSS upgrade keywords scan
  return await scanRssForUpgrades(symbol);
}
```

---

## Testing Strategy
- Run `node scripts/test_upgrades.js` or query the local endpoint `/api/ep/:symbol/detail` to verify the "A" condition results.
- Verify that the MAGNA score and stars increment correctly in the frontend.

---

## Boundaries
- **Always**: Implement strict timeouts (e.g. 5000ms max) and complete try-catch blocks for external API calls.
- **Never**: Block or delay loading the primary Episodic Pivot lists due to slow analyst upgrades fetches; use lazy initialization, caching, and background sync.
- **Never**: Return mock data; always attempt the multi-tier real fetching.

---

## Success Criteria
1. The "A" (Analyst Upgrades) bento card on the stock detail modal shows "MET" with details of the analyst/target price if a "BUY" call was made in the last 6 months.
2. The MAGNA score increments, and the star ratings are updated correctly on the stock row.
3. Rate limits or failures on Gemini API do not break the app; it falls back to the Google News RSS upgrade scan cleanly.
