# Tasks: train_xgboost_ep

- [ ] Task 1: Create script boilerplate & data loading function
  - Acceptance: Script defined with imports, parses `ep_training_data_real.json`, maps features to `X` and `y` correctly.
  - Verify: Run script with placeholder and check parsed data shape.
  - Files: `scripts/train_xgboost_ep.py`

- [ ] Task 2: Implement synthetic data fallback generator
  - Acceptance: If JSON not found or empty, generates 1000 high-quality synthetic records to prevent failure.
  - Verify: Rename JSON temp file, run script to verify fallback.
  - Files: `scripts/train_xgboost_ep.py`

- [ ] Task 3: Train XGBoost Classifier and compute metrics
  - Acceptance: Fits `XGBClassifier`, predicts on 20% validation set, computes Accuracy, ROC-AUC, Precision, and Recall.
  - Verify: Print metrics clearly to console.
  - Files: `scripts/train_xgboost_ep.py`

- [ ] Task 4: Extract and log detailed feature importances
  - Acceptance: Logs feature importances by Gain (importance) and Weight. Prints a clean text-based table with percentages.
  - Verify: Check stdout for the feature importance logs.
  - Files: `scripts/train_xgboost_ep.py`

- [ ] Task 5: Save model artifact and manifest
  - Acceptance: Saves `.pkl` and `.json` to `models/` with correct structure and metadata.
  - Verify: File exists, inspect JSON metadata structure.
  - Files: `scripts/train_xgboost_ep.py`, `models/ep_scoring_model_latest.pkl`, `models/ep_scoring_model_latest_manifest.json`

- [ ] Task 6: End-to-end integration test
  - Acceptance: Command `echo '...' | python3 scripts/predict_ep.py` runs successfully and outputs valid probability scores.
  - Verify: Run command in shell, verify output contains no errors.
  - Files: `scripts/predict_ep.py`
