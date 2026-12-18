# Spec: Enhanced Momentum Confidence Score (MCS) Engine

## Objective
Upgrade the current simplistic MCS scoring engine to a comprehensive, multi-variable rules engine. The new engine will evaluate specific technical, fundamental, momentum, institutional, and risk criteria to generate a detailed breakdown of passed/failed conditions (e.g., "Price above 200 EMA", "Positive Revenue Growth"), matching the provided UI screenshots. 

The backend will return a list of evaluated conditions (text, status, and points) for the frontend to render as a checklist within the detailed score view.

## Tech Stack
- **Backend**: Node.js, Express, TypeScript
- **Data Source**: `yahoo-finance2` (for fundamentals, volume, institutional data, and historical prices)
- **Math/Indicators**: Custom indicator functions or a library like `technicalindicators` to compute EMA, RSI, ADX, ATR, and Supertrend.

## Commands
- Dev: `npm run dev`
- Build: `npm run build`
- Start: `npm run start`

## Project Structure
- `server.ts`: The main Express server where `calculateMcs` lives. (We will extract the logic or expand it significantly).
- `src/utils/indicators.ts` (New): Utility functions for calculating technical indicators (RSI, ADX, Supertrend, EMAs) from historical price arrays.
- `prisma/schema.prisma`: Update the `MomentumScore` model to store the serialized checklist results, so we don't have to re-compute them on every page load.
- `templates/index.html` & `static/js/app.js`: Update the frontend UI to parse and render the checklist items under each pillar.

## Code Style
```typescript
// Example of a checklist item structure
export interface CheckListItem {
  label: string;
  passed: boolean;
  value?: string; // e.g., "74.8"
  pointsAwarded: number;
  maxPoints: number;
}

// Example scoring logic
if (latestClose > ema200) {
  technicalChecks.push({
    label: "Price above 200 EMA",
    passed: true,
    pointsAwarded: 5,
    maxPoints: 5
  });
  technicalScore += 5;
} else {
  technicalChecks.push({
    label: "Price below 200 EMA",
    passed: false,
    pointsAwarded: 0,
    maxPoints: 5
  });
}
```

## Testing Strategy
- **Unit Testing**: Test the technical indicator math functions with known dataset inputs to verify RSI and ADX outputs are accurate.
- **Integration**: Verify that `calculateMcs('RELIANCE')` successfully fetches 1-year historical data, computes the score, and returns the structured `checks` payload without crashing.

## Boundaries
- **Always do**: Cache the historical Yahoo Finance requests or limit the scope to 1 year of daily data to keep calculation times reasonable. Gracefully fallback if a specific fundamental metric (like Debt/Equity) is missing from Yahoo Finance.
- **Ask first**: Before installing heavy technical indicator libraries (e.g., `technicalindicators`), consider if we can implement lightweight versions of just the 5 needed indicators.
- **Never**: Block the main event loop with synchronous heavy math. (Use async operations for history fetching).

## Success Criteria
1. `calculateMcs` evaluates the exact conditions specified in the 5 UI screenshots.
2. The API response for a score includes a `breakdown` object containing arrays of `CheckListItem`s for Technical, Fundamental, Momentum, Institutional, and Risk.
3. The UI renders these lists with green checkmarks (✓) for passed items and grey dots (•) for failed items.
4. Total scores sum correctly according to the max values (30, 25, 20, 15, 10).

## Open Questions
- **Data Availability**: Some data like "MF Holding Stable/Increased" or "Promoter Shares Pledged" might not be reliably available via standard Yahoo Finance endpoints for Indian stocks. If unavailable, should we omit the check or substitute it with a proxy metric?
