# Implementation Plan: Hybrid Ensemble EP Scoring & Re-calibrated Confidence Logic

This plan details the step-by-step implementation of the Hybrid Ensemble EP Scoring and Multi-Factor Confidence engine in the backend server.

## 1. Overview of Approach
The scoring and confidence calculations are currently fragmented in `/server.ts` across real-time generation and historical imports. We will consolidate this logic into a single, highly optimized, thread-safe utility function:
`computeEnsembleEPScoreAndConfidence(neglect, catalyst, repricing, mlScore, relVolume)`

### A. Blended Scoring Formula
- **ML Percentile Score ($S_{\text{ML}}$):** The percentile-calibrated probability returned from Python inference. If inference fails or is not available, defaults to `0.70`.
- **Heuristic Score ($S_{\text{Heur}}$):** 
  $$S_{\text{Heur}} = 0.20 \times \left(\frac{\text{Neglect}}{100}\right) + 0.40 \times \left(\frac{\text{Catalyst}}{100}\right) + 0.40 \times \left(\frac{\text{Repricing}}{100}\right)$$
- **Blended Score ($S_{\text{Blend}}$):** 
  $$S_{\text{Blend}} = 0.50 \times S_{\text{ML}} + 0.50 \times S_{\text{Heur}}$$
- **Exceptional Catalyst Floors:**
  - If $\text{Catalyst} \ge 80 \implies S_{\text{Final}} = \max(S_{\text{Blend}}, 0.65)$
  - If $\text{Catalyst} \ge 70 \implies S_{\text{Final}} = \max(S_{\text{Blend}}, 0.55)$
  - Otherwise $\text{S}_{\text{Final}} = \max(0.0, \min(1.0, S_{\text{Blend}}))$

### B. Multi-Factor Confidence Logic
- **HIGH Confidence Criteria:**
  - `(epScore >= 0.75 && catalyst >= 65 && repricing >= 50)` OR
  - `(catalyst >= 80 && repricing >= 55 && relVolume >= 3.0)` OR
  - `(epScore >= 0.80 && relVolume >= 5.0)`
- **MEDIUM Confidence Criteria:**
  - `epScore >= 0.55` (which honors the catalyst floors) OR
  - `(catalyst >= 70 && repricing >= 45)` OR
  - `(repricing >= 70 && relVolume >= 3.0)`
- **LOW Confidence Criteria:**
  - Default fallback for all other listings.

---

## 2. Implementation Steps & Tasks

### Phase 1: Code Integration & Refactoring
- [ ] **Task 1: Add Centralized Scoring Utility**
  - Define `computeEnsembleEPScoreAndConfidence` in `/server.ts` with explicit type safety.
  - Implement the blended formula, exceptional catalyst floors, and the multi-factor confidence rating rules.
- [ ] **Task 2: Refactor Real-Time EP Refresh (Pass 2)**
  - Update Pass 2 of the background EP refresh endpoint to call the new utility function instead of the raw inferred score / old logic.
- [ ] **Task 3: Refactor Historical/Backtest Import Pipelines**
  - Locate both historical import loops in `/server.ts` and replace their old inline heuristic scoring with calls to `computeEnsembleEPScoreAndConfidence` (passing `undefined` for `mlScore` so it seamlessly falls back to the heuristic portion of the blend).

### Phase 2: Verification & Validation
- [ ] **Task 4: Compilation and Lint Verification**
  - Run the application build/compilation and lint scripts to confirm syntactic and programmatic correctness.
- [ ] **Task 5: Execute Manual EP Refresh & Verify REST Output**
  - Post a refresh request to `/api/ep/refresh` with `force: true`.
  - Fetch results from `/api/ep/today` and verify that KSOLVES, GABRIEL, and other candidates have high-fidelity, elevated scores and confidence metrics.

---

## 3. Risks & Mitigations
- **Risk:** Python inference failure during refresh causes scores to break.
  - **Mitigation:** The utility function is fully self-healing and accepts `undefined` or `null` for the `mlScore` parameter, automatically defaulting gracefully to the robust 100% heuristic calculation without crashing the pipeline.
- **Risk:** Type casting mismatch on decimal format fields in Prisma.
  - **Mitigation:** Ensure all returned scores are cast using `parseFloat(score.toFixed(3))` before save.
