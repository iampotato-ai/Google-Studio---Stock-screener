# Spec: EP Screener MAGNA Checklist Integration

## Objective
To train trader pattern recognition by integrating the **MAGNA Checklist** directly into the Episodic Pivot (EP) screener, candidate watchlists, and detail popups. This helps users quickly identify super-performance candidates that satisfy the five key pillars of legendary momentum stock setups.

### MAGNA Criteria Definitions:
1. **M (Massive Earnings Acceleration)**: YoY EPS or Net Profit growth >= 100% (triple-digit growth) in the latest quarter or previous quarter.
2. **A (Sales Acceleration)**: YoY Revenue growth >= 39% in the latest quarter OR consecutive quarterly revenue growth for at least 2 quarters.
3. **G (Gap & Volume)**: Gap up between 10% and 50% on massive Relative Volume (RVOL >= 3.0x).
4. **N (Neglected)**: High Neglect Score (>= 0.65) or narrow consolidation sideways prior to the breakout.
5. **A (Analyst Upgrades)**: News/catalyst contains upgrades, buy rating confirmations, target raises, or positive institutional coverage.

---

## Tech Stack
- **Backend**: Node.js, Express, TypeScript, Prisma ORM
- **Database**: PostgreSQL (Prisma Client)
- **Frontend**: Vanilla JavaScript (app.js), Nunjucks HTML templates, CSS (Tailwind utilities)

---

## Commands
- **Lint**: `npm run lint`
- **Build**: `npm run build`
- **Dev**: `npm run dev`

---

## Project Structure
- `/server.ts` → Core backend API endpoints (`/api/ep/today`, `/api/ep/:symbol/detail`), MAGNA calculation logic.
- `/templates/index.html` → Main workspace UI, rendering MAGNA checklist metrics.
- `/static/js/app.js` → Frontend rendering of MAGNA badges, checklist indicators in the details modal, and sorting/filtering.
- `/docs/features/EP_MAGNA_CHECKLIST_SPEC.md` → This specification document.

---

## Code Style
- Use clear type annotations and clean JS/TS helpers.
- Use explicit and semantic boolean variables for each MAGNA letter.

Example calculation logic:
```typescript
interface MagnaChecklistResult {
  score: number; // 0-5
  m: boolean;
  a1: boolean;
  g: boolean;
  n: boolean;
  a2: boolean;
  mValue: string;
  a1Value: string;
  gValue: string;
  nValue: string;
  a2Value: string;
}

function calculateMAGNA(
  feature: any,
  fundamentals: any[],
  events: any[]
): MagnaChecklistResult {
  // 1. M: Massive Earnings YoY >= 100%
  const latestFund = fundamentals[0];
  const netProfitYoy = latestFund ? latestFund.net_profit_yoy_pct : null;
  const epsYoy = latestFund ? latestFund.epsYoyPct : null;
  const mMet = (netProfitYoy !== null && netProfitYoy >= 100) || (epsYoy !== null && epsYoy >= 100);

  // ... implementation details
}
```

---

## Testing Strategy
- Verify the MAGNA calculation utility matches correct margins (>=100% for M, >=39% for A, 10-50% & RVOL>=3 for G, Neglect>=0.65 for N, Upgrade keywords for A).
- Verify server startup and route integration.
- Ensure the linter passes successfully.

---

## Boundaries
- **Always do**: Cache calculations or execute single batch joins to prevent performance regressions on listings APIs.
- **Ask first**: Adding a column directly to the PostgreSQL schema (not needed if we calculate dynamically and return).
- **Never do**: Mock the fundamental data or news. Use actual database records.

---

## Success Criteria
- [ ] **M (Earnings)** evaluates YoY growth in Net Profit/EPS >= 100% successfully.
- [ ] **A (Sales)** evaluates YoY revenue growth >= 39% or sequential growth.
- [ ] **G (Gap & Volume)** checks gapPct between 10% - 50% and relVolume >= 3.0.
- [ ] **N (Neglected)** checks neglectScore >= 0.65.
- [ ] **A (Upgrades)** scans event headlines/summaries for upgrades keywords.
- [ ] **Detail Modal** displays a beautiful "MAGNA Scorecard" section with star/checklist icons and detailed metrics.
- [ ] **Main Table** shows a summary MAGNA Badge (e.g. `M A G - -` or a number score like `4/5★`).
- [ ] **Filters & Sort** allow sorting by MAGNA score and filtering candidates.

---

## Open Questions
1. Should we add a filter option to show ONLY MAGNA candidates with a score >= 3?
   *(Decision: Yes, we will add a filter toggle for high-scoring MAGNA candidates to the UI).*
