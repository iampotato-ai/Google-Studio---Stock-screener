# Spec: Fix EP Screener "No Candidates Found" Due to Imbalanced Model Scores

## Objective
Address the issue where the Episodic Pivot (EP) Screener displays "No candidates match the selected filters" even when the EP refresh process completes successfully. 
The root cause is that the newly trained XGBoost classifier is trained on an extremely imbalanced dataset (only 1.56% positive samples), resulting in severely suppressed probability outputs (max score ~0.05 - 0.08). Since the UI and API filter candidates using a default threshold of `0.55`, all candidates are filtered out.
We will resolve this by incorporating `scale_pos_weight` to address class imbalance during XGBoost classifier training in both `train_ep_scoring_model.py` and `train_xgboost_ep.py`, ensuring that predictions are properly weighted and span the full [0, 1] probability range.

## Tech Stack
- Python 3.10
- XGBoost (XGBClassifier)
- scikit-learn
- joblib
- numpy

## Commands
- **Train Model**: `python3 scripts/train_ep_scoring_model.py`
- **Train Model (XGBoost specific)**: `python3 scripts/train_xgboost_ep.py`
- **Verify Model Inference**: `echo '[{"neglect_score": 50.0, "catalyst_score": 60.0, "repricing_score": 70.0, "liquidity_ok": 1.0, "has_fundamentals": 1.0}]' | python3 scripts/predict_ep.py`

## Project Structure
- `scripts/train_ep_scoring_model.py` - Main database-connected training script
- `scripts/train_xgboost_ep.py` - Real JSON-connected training script
- `models/ep_scoring_model_latest.pkl` - Serialized model output
- `models/ep_scoring_model_latest_manifest.json` - Model metadata and validation metrics manifest

## Code Style
```python
# Handle extreme class imbalance in XGBoost
neg_count = np.sum(y_train == 0)
pos_count = np.sum(y_train == 1)
scale_pos_weight = float(neg_count) / float(pos_count) if pos_count > 0 else 1.0

model = XGBClassifier(
    n_estimators=150,
    max_depth=4,
    learning_rate=0.08,
    eval_metric='logloss',
    random_state=42,
    subsample=0.8,
    colsample_bytree=0.8,
    scale_pos_weight=scale_pos_weight
)
```

## Testing Strategy
- Evaluate the validation set to ensure that:
  - ROC-AUC remains stable or improves.
  - The maximum predicted probability on validation or new test data exceeds `0.55` and `0.72` for top candidates, allowing them to pass confidence filters.
- Run `pytest tests/test_ep_scoring_model.py` to confirm that fallback and prediction workflows remain unbroken.

## Boundaries
- **Always do**: Maintain the identical feature set and ordering: `["neglect_score", "catalyst_score", "repricing_score", "liquidity_ok", "has_fundamentals"]`.
- **Always do**: Recalculate `scale_pos_weight` dynamically based on the active training set split (`y_train`) to avoid data leakage from validation set labels.
- **Never do**: Change default UI thresholds or hardcode arbitrary multipliers on output scores without addressing class imbalance at training time.

## Success Criteria
1. Modifying the training scripts to include class balancing (`scale_pos_weight`).
2. Successfully running both training scripts (`train_ep_scoring_model.py` and `train_xgboost_ep.py`) without errors.
3. Retrained model's maximum output probability exceeds `0.55` on the validation set.
4. Candidates appear correctly in the EP Screener today view with appropriate confidence scores (HIGH, MEDIUM, LOW) when default filters are active.
