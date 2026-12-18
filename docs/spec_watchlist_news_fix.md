# Spec: Watchlist News and AI Sentiment Analysis Fix

## Objective
Fix the "News & Catalysts" feed and the "AI Analyze Sentiment" feature under the Watchlist tab. Ensure that:
1. Changing the selected stock in the watchlist dynamically and reliably loads and renders the news articles.
2. The frontend doesn't get stuck in a loading lock (`isNewsLoading`) when users switch stocks quickly.
3. A clean, visual loading indicator is displayed while news is fetching, instead of displaying a premature "No announcements found" message.
4. The backend `/api/news` endpoint is robust against high latency or unresponsiveness from NVIDIA NIM by implementing a short, strict network timeout (4000ms), falling back gracefully to raw news immediately so as never to block the user.
5. The AI sentiment analysis features are robust and correctly parse responses.

## Tech Stack
- Full-stack Node.js (TypeScript) & Express
- Vanilla frontend JavaScript (`static/js/app.js`)
- Yahoo Finance (`yahoo-finance2`) and Google News RSS Scraper
- NVIDIA NIM API (`meta/llama-3.1-70b-instruct`) with a Google Gemini fallback (`gemini-flash-lite-latest` using `@google/genai`)

## Commands
- Build: `npm run build`
- Start: `npm run start` (starts the development server)
- Lint: `npm run lint`

## Project Structure
- `/server.ts` - Express backend API routes (specifically `/api/news`, `callNvidiaNimWithRetry`)
- `/static/js/app.js` - Frontend logic for fetching and rendering news, and running sentiment analysis

## Testing & Verification Strategy
- Manually query `/api/news?symbol=DENTA` to verify that raw news is returned and doesn't hang.
- Verify through the browser UI that clicking a stock in the Watchlist displays a loading spinner first, then populates the news.
- Verify that clicking the "AI Analyze Sentiment" button successfully triggers the analysis and renders the detailed report.

## Boundaries
- **Always:** Use strict timeouts on third-party API calls.
- **Never:** Use mock data or disable real integration paths.

## Success Criteria
- Opening the watchlist and selecting `DENTA` (or any other stock) displays "Fetching latest news & insights..." and then renders the news articles.
- The "AI Analyze Sentiment" button performs the sentiment analysis of those articles using NVIDIA NIM (or the Gemini fallback) and displays the result.
- Concurrent or fast switching between stocks does not lock up the news section.
