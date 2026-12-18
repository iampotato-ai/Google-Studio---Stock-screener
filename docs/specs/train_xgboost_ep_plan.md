# Plan: train_xgboost_ep

This plan details the steps to build, test, and verify the `scripts/train_xgboost_ep.py` script.

## Implementation Steps

### Step 1: Design and Scaffolding
- Define the directory requirements (`models/` must exist).
- Import libraries: `os`, `json`, `joblib`, `numpy`, `xgboost`, `sklearn.model_selection`, `sklearn.metrics`.

### Step 2: Data Loading & Parsing
- Attempt to read `./ep_training_data_real.json`.
- Log the number of loaded samples.
- Fallback to synthetic data generation (similar to `train_ep_scoring_model.py`) if the file has fewer than 10 records.

### Step 3: Model Training Setup
- Configure training features in the strict order: `neglect_score`, `catalyst_score`, `repricing_score`, `liquidity_ok`, `has_fundamentals`.
- Split data: 80% train / 20% validation with `random_state=42`.
- Initialize `XGBClassifier` with standard momentum-tuned hyperparameters:
  - `n_estimators=150`
  - `max_depth=4`
  - `learning_rate=0.08`
  - `eval_metric="logloss"`
  - `subsample=0.8`
  - `colsample_bytree=0.8`
  - `random_state=42`

### Step 4: Metrics Computation and Feature Importance Logging
- Fit the model.
- Compute validation metrics (Accuracy, ROC-AUC, Precision, Recall).
- Extract feature importances:
  - **Gain Importance**: Relative contribution of each feature to the model's tree splits.
  - **Weight/Frequency Importance**: Number of times a feature is used to split data across trees.
- Print importances in a cleanly formatted table.

### Step 5: Save Model & Manifest
- Serialize model via `joblib.dump` to `models/ep_scoring_model_latest.pkl`.
- Write `models/ep_scoring_model_latest_manifest.json` with the exact feature order, training date, sample counts, and validation metrics.

## Risks and Mitigations
- **Risk**: Missing dependencies (e.g. `scikit-learn` or `xgboost`).
  - **Mitigation**: We already successfully ran pip3 installation and verified `predict_ep.py` with mock input.
- **Risk**: No data in `ep_training_data_real.json`.
  - **Mitigation**: Fallback synthetic data generator provides robust default data.

## Verification Checkpoints
- **Checkpoint 1**: Verify the script executes successfully without any exceptions.
- **Checkpoint 2**: Verify accuracy and AUC metrics are printed correctly.
- **Checkpoint 3**: Verify `models/ep_scoring_model_latest.pkl` and `models/ep_scoring_model_latest_manifest.json` are written with correct feature order.
- **Checkpoint 4**: Run `predict_ep.py` using standard stdin pipeline to confirm the new model runs inference seamlessly.
