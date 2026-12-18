import pytest
import sys
import os
# Ensure the root folder is in the path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

from app.utils.technical import classify_technical_pattern

def build_history(length, pivot_val, pivot_idx, current_val, vol_ratio):
    # Builds a simple mock history
    # base volume = 1000
    history = []
    for i in range(length):
        if i == pivot_idx:
            history.append({"open": pivot_val, "high": pivot_val, "low": pivot_val*0.9, "close": pivot_val, "volume": 1000})
        elif i == length - 1:
            history.append({"open": current_val, "high": current_val, "low": current_val*0.95, "close": current_val, "volume": 1000 * vol_ratio})
        else:
            history.append({"open": 100, "high": 100, "low": 90, "close": 100, "volume": 1000})
    return history

def test_ipo_base_setup():
    # Length < 250 (e.g. 100)
    # Pivot at index 70 (30 days ago) -> 150
    # Current value = 145 (within 20% of 150)
    # Depth = (150 - 90)/150 = 40%. Wait, depth is min(lows[pivot_idx:])
    # For depth <= 35%, lows must be >= 97.5.
    history = []
    for i in range(100):
        # 100 days history
        history.append({"open": 100, "high": 102, "low": 99, "close": 101, "volume": 1000})
    
    pivot_idx = 70
    pivot_val = 150
    history[pivot_idx] = {"open": 140, "high": pivot_val, "low": 140, "close": 145, "volume": 1000}
    
    # Ensure all lows after pivot are at least 150 * 0.65 = 97.5 (so 100 is fine)
    # Current close = 145 (setup)
    history[-1] = {"open": 140, "high": 146, "low": 140, "close": 145, "volume": 1000}
    
    res = classify_technical_pattern(history)
    assert res["pattern"] == "IPO Base Setup"
    assert "IPO Base consolidation" in res["description"]

def test_ipo_base_breakout():
    history = []
    for i in range(150):
        # 150 days history
        history.append({"open": 100, "high": 102, "low": 99, "close": 101, "volume": 1000})
    
    pivot_idx = 100
    pivot_val = 150
    history[pivot_idx] = {"open": 140, "high": pivot_val, "low": 140, "close": 145, "volume": 1000}
    
    # Current close = 152 (breakout > 0.98 * 150), Volume > 1.2x average
    history[-1] = {"open": 145, "high": 155, "low": 145, "close": 152, "volume": 2000}
    
    res = classify_technical_pattern(history)
    assert res["pattern"] == "IPO Base Breakout"

def test_ipo_base_young_listing():
    # 25 days history (between 15 and 40 days)
    history = []
    for i in range(25):
        history.append({"open": 100, "high": 102, "low": 99, "close": 101, "volume": 1000})
    
    pivot_idx = 5
    pivot_val = 150
    history[pivot_idx] = {"open": 140, "high": pivot_val, "low": 140, "close": 145, "volume": 1000}
    history[-1] = {"open": 145, "high": 155, "low": 145, "close": 152, "volume": 2000}
    
    res = classify_technical_pattern(history)
    assert res["pattern"] == "IPO Base Breakout"

def test_ipo_base_rejection_depth():
    history = []
    for i in range(100):
        history.append({"open": 100, "high": 102, "low": 99, "close": 101, "volume": 1000})
    
    pivot_idx = 70
    pivot_val = 150
    history[pivot_idx] = {"open": 140, "high": pivot_val, "low": 140, "close": 145, "volume": 1000}
    # Trough with depth > 35%: low of 80 gives depth (150-80)/150 = 46.7%
    history[80] = {"open": 90, "high": 90, "low": 80, "close": 85, "volume": 1000}
    history[-1] = {"open": 145, "high": 155, "low": 145, "close": 152, "volume": 2000}
    
    res = classify_technical_pattern(history)
    assert res["pattern"] != "IPO Base Breakout"
    assert res["pattern"] != "IPO Base Setup"

def test_ipo_base_rejection_history_length():
    history = []
    for i in range(300):
        # 300 days history (> 250)
        history.append({"open": 100, "high": 102, "low": 99, "close": 101, "volume": 1000})
    
    pivot_idx = 250
    pivot_val = 150
    history[pivot_idx] = {"open": 140, "high": pivot_val, "low": 140, "close": 145, "volume": 1000}
    
    history[-1] = {"open": 145, "high": 155, "low": 145, "close": 152, "volume": 2000}
    
    res = classify_technical_pattern(history)
    assert res["pattern"] != "IPO Base Breakout"
