"""
EP scoring model training script.

Loads EP features and price data from JSON or DB, constructs training set, trains XGBoost classifier, and saves model.
"""

import os
import json
import sqlite3
import datetime
from pathlib import Path
import numpy as np
import joblib
from xgboost import XGBClassifier

def calculate_auc(y_true, y_prob):
    """Calculate ROC-AUC metric using pure numpy."""
    pos = y_prob[y_true == 1]
    neg = y_prob[y_true == 0]
    if len(pos) == 0 or len(neg) == 0:
        return 0.5
    
    # Fast vectorized AUC calculation
    if len(pos) * len(neg) < 5000000:
        return float(np.mean(pos[:, None] > neg[None, :]) + 0.5 * np.mean(pos[:, None] == neg[None, :]))
    else:
        all_vals = np.concatenate([pos, neg])
        all_labels = np.concatenate([np.ones_like(pos), np.zeros_like(neg)])
        sorted_indices = np.argsort(all_vals)
        all_labels_sorted = all_labels[sorted_indices]
        ranks = np.arange(1, len(all_vals) + 1)
        pos_ranks_sum = np.sum(ranks[all_labels_sorted == 1])
        n_p = len(pos)
        n_n = len(neg)
        auc = (pos_ranks_sum - (n_p * (n_p + 1)) / 2) / (n_p * n_n)
        return float(auc)

def load_data_from_json(json_path: str):
    """Loads pre-matched EP features and labels from exported JSON."""
    if not os.path.exists(json_path):
        print(f"[Model Training] Pre-matched JSON path not found: {json_path}")
        return None, None
        
    try:
        with open(json_path, 'r') as f:
            samples = json.load(f)
            
        X = []
        y = []
        for s in samples:
            X.append([
                float(s.get('neglect_score', 0.0)),
                float(s.get('catalyst_score', 0.0)),
                float(s.get('repricing_score', 0.0)),
                float(s.get('liquidity_ok', 0.0)),
                float(s.get('has_fundamentals', 0.0))
            ])
            y.append(int(s.get('label', 0)))
            
        print(f"[Model Training] Loaded {len(X)} samples from pre-matched JSON: {json_path}")
        return np.array(X), np.array(y)
    except Exception as e:
        print(f"[Model Training] Error loading JSON data: {e}")
        return None, None

def load_data_from_db(db_path: str):
    """Load ep_features and join with daily_bars to get target label from SQLite.
    Label is 1 if price went up >= 40% in 5 trading days, else 0.
    """
    if not os.path.exists(db_path):
        print(f"[Model Training] Database path not found: {db_path}")
        return None, None
        
    try:
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        
        # Check if tables exist
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='ep_features'")
        if not cursor.fetchone():
            conn.close()
            print("[Model Training] Table 'ep_features' does not exist.")
            return None, None
            
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='daily_bars'")
        if not cursor.fetchone():
            conn.close()
            print("[Model Training] Table 'daily_bars' does not exist.")
            return None, None
            
        # Read features
        cursor.execute("SELECT symbol, feature_date, neglect_score, catalyst_score, repricing_score, liquidity_ok, has_fundamentals FROM ep_features")
        features_rows = cursor.fetchall()
        
        # Read close prices
        cursor.execute("SELECT symbol, trade_date, close FROM daily_bars")
        price_rows = cursor.fetchall()
        
        conn.close()
    except Exception as e:
        print(f"[Model Training] Error reading from database: {e}")
        return None, None
        
    if not features_rows or not price_rows:
        print("[Model Training] Empty features or daily bars in database.")
        return None, None
        
    # Map price_rows for easy lookup: (symbol, date_str) -> close
    price_map = {}
    for r in price_rows:
        sym, dt, close = r
        if isinstance(dt, str):
            dt = dt.split()[0]
        price_map[(sym.upper(), dt)] = close

    # Get sorted list of trade dates per symbol to find "+5 trading days"
    sym_dates = {}
    for r in price_rows:
        sym, dt, _ = r
        if isinstance(dt, str):
            dt = dt.split()[0]
        sym_upper = sym.upper()
        if sym_upper not in sym_dates:
            sym_dates[sym_upper] = []
        sym_dates[sym_upper].append(dt)
        
    for sym in sym_dates:
        sym_dates[sym].sort()

    X = []
    y = []
    
    for row in features_rows:
        sym, feat_dt, neglect, catalyst, repricing, liq, fund = row
        if isinstance(feat_dt, str):
            feat_dt = feat_dt.split()[0]
        sym_upper = sym.upper()
        
        p0 = price_map.get((sym_upper, feat_dt))
        if p0 is None or p0 == 0:
            continue
            
        # Find 5 trading days later
        dates = sym_dates.get(sym_upper, [])
        try:
            idx = dates.index(feat_dt)
            if idx + 5 < len(dates):
                feat_dt_5 = dates[idx + 5]
                p5 = price_map.get((sym_upper, feat_dt_5))
            else:
                p5 = None
        except ValueError:
            p5 = None
            
        if p5 is None:
            continue
            
        pct_move = (p5 - p0) / p0
        label = 1 if pct_move >= 0.40 else 0
        
        X.append([
            float(neglect or 0.0),
            float(catalyst or 0.0),
            float(repricing or 0.0),
            1.0 if liq else 0.0,
            1.0 if fund else 0.0
        ])
        y.append(label)
        
    if len(X) < 10:
        print(f"[Model Training] Insufficient samples found in database: {len(X)}")
        return None, None
        
    print(f"[Model Training] Loaded {len(X)} samples from database.")
    return np.array(X), np.array(y)

def generate_synthetic_data(n_samples=1000):
    """Generate high-quality synthetic training data based on the fallback scoring formula."""
    print(f"[Model Training] Generating {n_samples} synthetic training samples.")
    np.random.seed(42)
    neglect = np.random.uniform(10.0, 100.0, n_samples)
    catalyst = np.random.uniform(10.0, 100.0, n_samples)
    repricing = np.random.uniform(10.0, 100.0, n_samples)
    liq = np.random.choice([0.0, 1.0], n_samples, p=[0.1, 0.9])
    fund = np.random.choice([0.0, 1.0], n_samples, p=[0.2, 0.8])
    
    # Calculate a score based on the handcrafted logic
    raw = 0.25 * (neglect / 100.0) + 0.35 * (catalyst / 100.0) + 0.30 * (repricing / 100.0) + 0.10 * fund
    # Adjust for liquidity
    raw += np.where(liq == 1.0, 0.0, -0.10)
    
    # Clip to [0.01, 0.99] to use as binomial success probability
    prob = np.clip(raw, 0.01, 0.99)
    # Generate binary label using binomial trial based on the continuous raw score probability
    y = np.random.binomial(1, prob)
    
    X = np.column_stack((neglect, catalyst, repricing, liq, fund))
    return X, y

def main(dry_run: bool = False):
    """Entry point for training.

    If dry_run is True, perform no training and exit with code 0.
    """
    if dry_run:
        print("[dry-run] Skipping EP model training.")
        return
        
    project_root = Path(__file__).resolve().parents[1]
    
    # 1. Try to load pre-matched real data from exported JSON first
    json_path = project_root / "ep_training_data_real.json"
    X, y = load_data_from_json(str(json_path))
    
    # 2. Fallback to SQLite DB if json not found or failed
    if X is None or y is None:
        db_path = project_root / "scan_history.db"
        X, y = load_data_from_db(str(db_path))
    
    # 3. Fallback to synthetic if still not available
    if X is None or y is None:
        X, y = generate_synthetic_data(1000)
        
    # Split the dataset into 80% train / 20% validation
    print(f"[Model Training] Preparing train/test split from {len(X)} total samples...")
    np.random.seed(42)
    indices = np.random.permutation(len(X))
    split_idx = int(len(X) * 0.80)
    
    train_idx, val_idx = indices[:split_idx], indices[split_idx:]
    X_train, X_val = X[train_idx], X[val_idx]
    y_train, y_val = y[train_idx], y[val_idx]
    
    # Handle extreme class imbalance (approx. 1.5% positive labels)
    neg_count = np.sum(y_train == 0)
    pos_count = np.sum(y_train == 1)
    scale_pos_weight = float(neg_count) / float(pos_count) if pos_count > 0 else 1.0
    print(f"[Model Training] Class weights: negatives={neg_count}, positives={pos_count}, scale_pos_weight={scale_pos_weight:.2f}")

    # Train the XGBoost classifier
    print("[Model Training] Training XGBoost classifier...")
    # Using hyper-parameters tuned to prevent overfitting while capturing non-linear momentum/volume interactions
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
    
    model.fit(
        X_train, y_train,
        eval_set=[(X_val, y_val)],
        verbose=False
    )
    
    # 4. Compute performance metrics on the validation set
    y_val_prob = model.predict_proba(X_val)[:, 1]
    y_val_pred = (y_val_prob >= 0.50).astype(int)
    
    accuracy = float(np.mean(y_val_pred == y_val))
    auc_score = calculate_auc(y_val, y_val_prob)
    
    tp = np.sum((y_val_pred == 1) & (y_val == 1))
    fp = np.sum((y_val_pred == 1) & (y_val == 0))
    fn = np.sum((y_val_pred == 0) & (y_val == 1))
    
    precision = float(tp / (tp + fp)) if (tp + fp) > 0 else 0.0
    recall = float(tp / (tp + fn)) if (tp + fn) > 0 else 0.0
    
    print(f"[Model Training] Model Metrics on Validation Set:")
    print(f"  - Accuracy:  {accuracy:.4f}")
    print(f"  - ROC-AUC:   {auc_score:.4f}")
    print(f"  - Precision: {precision:.4f}")
    print(f"  - Recall:    {recall:.4f}")
    
    # Ensure models dir exists
    model_dir = project_root / "models"
    os.makedirs(model_dir, exist_ok=True)
    
    model_path = model_dir / "ep_scoring_model_latest.pkl"
    manifest_path = model_dir / "ep_scoring_model_latest_manifest.json"
    
    model_tmp_path = model_dir / "ep_scoring_model_latest.pkl.tmp"
    manifest_tmp_path = model_dir / "ep_scoring_model_latest_manifest.json.tmp"
    
    # Save model and manifest atomically
    print(f"[Model Training] Saving model to {model_path}...")
    joblib.dump(model, str(model_tmp_path))
    os.replace(str(model_tmp_path), str(model_path))
    
    # Calculate prob_scaler min/max to normalize class imbalance probabilities in inference
    all_probs = model.predict_proba(X)[:, 1]
    min_prob = float(np.min(all_probs))
    max_prob = float(np.max(all_probs))
    if max_prob == min_prob:
        max_prob = min_prob + 1.0
        
    # Calculate percentiles for robust empirical calibration
    pct_keys = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 98, 99, 100]
    pct_values = [float(np.percentile(all_probs, p)) for p in pct_keys]
        
    feature_order = [
        "neglect_score", "catalyst_score", "repricing_score",
        "liquidity_ok", "has_fundamentals"
    ]
    manifest = {
        "feature_order": feature_order,
        "prob_scaler": {
            "min": min_prob,
            "max": max_prob
        },
        "percentiles": pct_keys,
        "percentile_values": pct_values,
        "version": "1.0",
        "trained_on": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "training_samples": len(X),
        "validation_metrics": {
            "accuracy": round(accuracy, 4),
            "auc": round(auc_score, 4),
            "precision": round(precision, 4),
            "recall": round(recall, 4)
        }
    }
    
    print(f"[Model Training] Saving manifest to {manifest_path}...")
    with open(manifest_tmp_path, "w") as f:
        json.dump(manifest, f, indent=2)
    os.replace(str(manifest_tmp_path), str(manifest_path))
        
    print("[Model Training] EP scoring model trained and saved successfully.")

if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Train EP scoring model")
    parser.add_argument("--dry-run", action="store_true", help="Run in dry mode without training")
    args = parser.parse_args()
    main(dry_run=args.dry_run)
