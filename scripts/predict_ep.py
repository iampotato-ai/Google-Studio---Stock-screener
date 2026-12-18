import sys
import json
from pathlib import Path

def main():
    try:
        import joblib
        import numpy as np
    except ImportError as e:
        try:
            sys.stdin.read()
        except Exception:
            pass
        print(json.dumps({"success": False, "error": f"Missing required ML packages: {str(e)}"}))
        return

    try:
        input_data = sys.stdin.read()
        features_list = json.loads(input_data)
        
        project_root = Path(__file__).resolve().parents[1]
        model_path = project_root / "models" / "ep_scoring_model_latest.pkl"
        manifest_path = project_root / "models" / "ep_scoring_model_latest_manifest.json"
        
        if not model_path.exists() or not manifest_path.exists():
            print(json.dumps({"success": False, "error": "Model files not found"}))
            return
            
        model = joblib.load(model_path)
        with open(manifest_path, 'r') as f:
            manifest = json.load(f)
            
        feature_order = manifest.get('feature_order', [])
        prob_scaler = manifest.get('prob_scaler', {'min': 0.0, 'max': 1.0})
        pct_keys = manifest.get('percentiles')
        pct_values = manifest.get('percentile_values')
        
        results = []
        for features in features_list:
            ordered = [features.get(col, 0.0) for col in feature_order]
            preds = model.predict_proba(np.array([ordered]))
            raw_prob = preds[0, 1]
            
            if pct_keys and pct_values:
                # Use linear interpolation on training percentiles for robust empirical calibration
                scaled_prob = float(np.interp(raw_prob, pct_values, [p / 100.0 for p in pct_keys]))
            else:
                # Normalize to [0, 1] range using the scaler from training
                scaled_prob = (raw_prob - prob_scaler['min']) / (prob_scaler['max'] - prob_scaler['min'])
            scaled_prob = max(0.0, min(1.0, scaled_prob))
            
            results.append(float(scaled_prob))
        
        print(json.dumps({"success": True, "scores": results}))
    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}))

if __name__ == "__main__":
    main()
