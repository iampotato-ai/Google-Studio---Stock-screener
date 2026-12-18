# Tasks: Hybrid Ensemble EP Scoring & Re-calibrated Confidence Logic

The following tasks represent the atomic, testable, and discrete implementation steps to deliver the Hybrid Ensemble EP Scoring model.

---

### Task 1: Create Centralized Utility in `/server.ts`
- **Acceptance:** A function `computeEnsembleEPScoreAndConfidence` is defined at a high level in `/server.ts` with correct parameter typing, implementing the blended mathematical formula, catalyst floors, and multi-factor confidence rating logic.
- **Verify:** Add unit tests or verify the code compiles and contains correct logic.
- **Files:** `/server.ts`

---

### Task 2: Integrate Utility into Background EP Refresh (Pass 2)
- **Acceptance:** Pass 2 of the live `/api/ep/refresh` endpoint imports and invokes `computeEnsembleEPScoreAndConfidence` using the results of Python batch inference.
- **Verify:** Run a manual refresh and check that today's listings reflect the new scores and confidence levels.
- **Files:** `/server.ts`

---

### Task 3: Integrate Utility into Historical Importer
- **Acceptance:** Both backtest import routes in `/server.ts` are updated to call `computeEnsembleEPScoreAndConfidence` (passing `undefined` for `mlScore`), replacing redundant inline formulas.
- **Verify:** Run a quick compile check to verify there are no syntax or type mismatches.
- **Files:** `/server.ts`

---

### Task 4: Compilation & E2E Validation
- **Acceptance:** The full app compiles cleanly (`npm run build` or `compile_applet`) and the live `/api/ep/today` endpoint serves properly populated, highly calibrated scores.
- **Verify:** Trigger `compile_applet` and inspect output from `/api/ep/today` for GABRIEL and KSOLVES.
- **Files:** `/server.ts`
