# Plan & Tasks: Fix EP Screener "No Candidates Found"

## Implementation Plan

### 1. Components Involved
- `scripts/train_ep_scoring_model.py`: Script for loading from sqlite/json and training XGBoost.
- `scripts/train_xgboost_ep.py`: Spec-defined training script for JSON-based XGBoost training.
- `models/ep_scoring_model_latest.pkl`: The generated model artifact that the node application uses for inference.

### 2. Strategy & Order
- **Edit `scripts/train_ep_scoring_model.py`**: Calculate `scale_pos_weight` dynamically from the train split and add it to `XGBClassifier`.
- **Edit `scripts/train_xgboost_ep.py`**: Do the same for `train_xgboost_ep.py`.
- **Run Training**: Execute `python3 scripts/train_ep_scoring_model.py` to retrain the active model used by the server.
- **Run Refresh / Inference**: Trigger an EP refresh or let the server compute features using the newly retrained model.
- **Verify**: Inspect `epScore` in the database for the refreshed candidates to confirm they are now populated with realistic, scaled scores.

---

## Task List

- [ ] **Task 1: Edit `scripts/train_ep_scoring_model.py`**
  - Acceptance: `XGBClassifier` includes `scale_pos_weight` set dynamically to `neg_count / pos_count`.
  - Verify: File compiles and passes syntax check.
  - Files: `scripts/train_ep_scoring_model.py`

- [ ] **Task 2: Edit `scripts/train_xgboost_ep.py`**
  - Acceptance: `XGBClassifier` includes `scale_pos_weight` set dynamically.
  - Verify: File compiles and passes syntax check.
  - Files: `scripts/train_xgboost_ep.py`

- [ ] **Task 3: Execute training**
  - Acceptance: Training completes, outputs validation metrics, and saves the balanced model to `models/ep_scoring_model_latest.pkl`.
  - Verify: Run `python3 scripts/train_ep_scoring_model.py` and inspect validation metrics.
  - Files: `models/ep_scoring_model_latest.pkl`, `models/ep_scoring_model_latest_manifest.json`

- [ ] **Task 4: Run EP refresh**
  - Acceptance: Ep features are refreshed with the new model, yielding scores spanning the 0.0 - 1.0 range (with some top candidates >= 0.55).
  - Verify: Run the backend EP refresh or manually run an inference verification script and inspect database scores.
  - Files: `ep_features` database records
