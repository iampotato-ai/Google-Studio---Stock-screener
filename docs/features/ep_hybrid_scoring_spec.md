# Spec: Hybrid Ensemble EP Scoring & Re-calibrated Confidence Logic (Suggestion 2)

## ASSUMPTIONS
1. The EP Scoring Model (`models/ep_scoring_model_latest.pkl`) is a trained XGBoost model that outputs raw probabilities between `0.0` and `1.0`.
2. Due to the high class-imbalance in historical training data (only 1.5% positive labels), raw probabilities are naturally extremely low (typically < 5%).
3. Percentile calibration is currently used to linearly map these raw probabilities into `ep_score` percentiles from `0.0` to `1.0`.
4. High sub-scores (such as Catalyst >= 70 or 80) signify high-impact qualitative events (e.g., earnings beats, structural announcements, order wins) that warrant higher prominence even if the day-1 price action was moderate.
5. This implementation resides fully in `server.ts` and does not require modifying the python files or the client-side UI, as the server serves these fields directly over the `/api/ep/today` and other endpoints.

---

## 1. Objective
Currently, the Episodic Pivot (EP) Screener's scoring engine relies entirely on an XGBoost ML model calibrated against highly sparse positive label outcomes (>=40% gain in 5 days). This results in extreme non-linear penalties: if a stock has an exceptional Catalyst score (e.g. 70 or 85) but a moderate Reppricing score, its raw probability collapses, mapping it to a very low percentile rank and resulting in a "LOW" confidence rating. 

To solve this, we will implement **Suggestion 2**: A robust, industrial-grade **Hybrid Ensemble EP Scoring & Multi-Factor Confidence engine**. 
Success looks like:
- High-quality catalyst stocks (e.g., KSOLVES with 85 Catalyst, GABRIEL with 70 Catalyst) receive proportionally higher EP scores.
- Confidence levels are dynamically assigned using multi-factor threshold rules rather than brittle conjunctive `AND` gates, eliminating the "all-LOW confidence" issue.
- Perfect consistency between real-time EP refreshes and backtesting historical feature imports.

---

## 2. Tech Stack & Commands
- **Framework:** Node.js (TypeScript) / Express backend in `/server.ts`
- **Machine Learning Integration:** Python 3 (`scripts/predict_ep.py` calling XGBoost via `joblib`)
- **Database:** Prisma ORM connected to SQLite (`prisma/schema.prisma`)
- **Development Commands:**
  - Run Server: `npm run dev`
  - Re-run EP Refresh: `curl -X POST -H "Content-Type: application/json" -d '{"force":true}' http://localhost:3000/api/ep/refresh`
  - Fetch Today's EP: `curl -s http://localhost:3000/api/ep/today`

---

## 3. Project Structure
The changes will be entirely self-contained within `/server.ts` to implement the scoring and confidence assignment, maintaining backward-compatibility with all database schemas and existing API contracts.
- `/server.ts` - Refactor and implement:
  - `computeEnsembleEPScoreAndConfidence(...)`: A new unified, robust central calculator.
  - Integration of this utility inside the real-time refresh pipeline (pass 2).
  - Integration inside the historical/backtest simulation import pipelines.
- `/docs/features/ep_hybrid_scoring_spec.md` - This specification file.

---

## 4. Code Style
The backend code follows standard modern TypeScript guidelines:
- Strictly typed parameters and return values.
- Clean inline comments documenting mathematical calculations and threshold decisions.
- Descriptive naming conventions (e.g., `computeEnsembleEPScoreAndConfidence`).

```typescript
/**
 * Computes a blended EP Score (ML + Heuristic) and a robust multi-factor confidence rating.
 */
function computeEnsembleEPScoreAndConfidence(
  neglect: number,
  catalyst: number,
  repricing: number,
  rawMLProbScore: number | undefined,
  relVolume: number
): { epScore: number; confidence: string } {
  // ...
}
```

---

## 5. Testing Strategy
We will verify the changes through end-to-end integration testing:
1. **Verification of Scoring Calculations:** Query `/api/ep/today` to confirm that KSOLVES and GABRIEL have been elevated to higher EP scores (e.g., >= 0.55 and >= 0.65) and are correctly assigned `MEDIUM` confidence.
2. **Sanity Check Linter/Build:** Compile the applet successfully to ensure no TS errors or broken types are introduced.
3. **Execution Verification:** Trigger a manual background EP refresh and monitor completion.

---

## 6. Boundaries
- **Always do:** Preserve exact database fields and types; format scores to 3 decimal places.
- **Ask first:** Modifying the Python ML model or training scripts directly.
- **Never do:** Break the REST API structure or change existing database column definitions in Prisma.

---

## 7. Success Criteria
- [ ] GABRIEL (70 Catalyst) has an EP Score of `0.55` or higher and a confidence rating of `MEDIUM`.
- [ ] KSOLVES (85 Catalyst) has an EP Score of `0.65` or higher and a confidence rating of `MEDIUM`.
- [ ] Overall list contains a healthy mix of `HIGH`, `MEDIUM`, and `LOW` confidence signals based on actual sub-score strength.
- [ ] Real-time scheduler and historical importer utilize the exact same centralized scoring logic.
- [ ] The full application builds successfully and lints cleanly.
