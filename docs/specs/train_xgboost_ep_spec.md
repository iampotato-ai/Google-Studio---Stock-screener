# Spec: train_xgboost_ep

## Objective
Create a new python script `scripts/train_xgboost_ep.py` to train an XGBoost classifier utilizing 8-year historical EP data (specifically `ep_training_data_real.json`). The trained model will predict the probability of a successful EP setup. The script must log the performance metrics (Accuracy, ROC-AUC, Precision, Recall) and detailed feature importances (Gain and Weight) to stdout. It should save the resulting model to `models/ep_scoring_model_latest.pkl` and its metadata to `models/ep_scoring_model_latest_manifest.json`.

## Tech Stack
- Python 3.10
- XGBoost (XGBClassifier)
- scikit-learn (for metrics, split)
- joblib (for model serialization)
- numpy (for numeric processing)

## Commands
- **Train Model**: `python3 scripts/train_xgboost_ep.py`
- **Verify Model Inference**: `echo '[{"neglect_score": 50.0, "catalyst_score": 60.0, "repricing_score": 70.0, "liquidity_ok": 1.0, "has_fundamentals": 1.0}]' | python3 scripts/predict_ep.py`

## Project Structure
- `scripts/train_xgboost_ep.py` - Core training script
- `models/ep_scoring_model_latest.pkl` - Serialized model file
- `models/ep_scoring_model_latest_manifest.json` - Feature order & validation metrics manifest

## Code Style
- Follow PEP 8 style guide for python scripts.
- Type annotations for functions.
- Detailed docstrings explaining parameters and outputs.
- Informative and structured standard output printing.

## Testing Strategy
- The script will evaluate the trained model on a 20% validation set split randomly with a fixed seed (`42`) to ensure reproducibility.
- Metrics computed on the validation set:
  - Accuracy
  - ROC-AUC
  - Precision
  - Recall
- Output of `predict_ep.py` will be checked with sample inputs after training to verify end-to-end integration.

## Boundaries
- **Always do**: Use the exact 5 features in the exact same feature order: `["neglect_score", "catalyst_score", "repricing_score", "liquidity_ok", "has_fundamentals"]`.
- **Always do**: Fallback to synthetic data generation if `ep_training_data_real.json` is missing or contains insufficient records.
- **Never do**: Overwrite other model formats or modify the inference pipeline in `server.ts` / `predict_ep.py` unless requested.

## Success Criteria
1. The script `scripts/train_xgboost_ep.py` executes successfully using `python3`.
2. The script prints validation metrics: Accuracy, ROC-AUC, Precision, and Recall.
3. The script prints a clean feature importance table (listing features ordered by Gain/Importance).
4. The script saves the model to `models/ep_scoring_model_latest.pkl` and manifest to `models/ep_scoring_model_latest_manifest.json` with the identical 5 features in the specified order.
5. End-to-end integration is verified by executing `scripts/predict_ep.py` with mock input and obtaining valid probability outputs.
