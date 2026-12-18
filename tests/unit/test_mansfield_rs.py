import pytest
import pandas as pd
import numpy as np
from app.utils.technical import calculate_mansfield_rs, detect_rs_blue_dots

def test_mansfield_rs_calculation():
    # Construct synthetic price series
    # Benchmark stays flat at 100
    # Stock starts at 100, then surges to 150
    dates = pd.date_range("2025-01-01", periods=100)
    benchmark = pd.Series([100.0] * 100, index=dates)
    
    stock = [100.0] * 50 + [100.0 + i * 1.0 for i in range(50)]
    stock_series = pd.Series(stock, index=dates)
    
    mrs = calculate_mansfield_rs(stock_series, benchmark, window=50)
    
    # During initial 50 flat days, MRS should be 0.0
    assert abs(mrs.iloc[40]) < 1e-3
    
    # After stock surges relative to benchmark, MRS must be positive (> 0)
    assert mrs.iloc[-1] > 10.0

def test_rs_blue_dot_detection():
    dates = pd.date_range("2025-01-01", periods=300)
    benchmark = pd.Series([100.0] * 300, index=dates)
    
    # Stock stays at 100 for 250 days, then breaks out to new 52-week high at 150
    stock_prices = [100.0] * 250 + [100.0 + (i + 1) * 2.0 for i in range(50)]
    stock_series = pd.Series(stock_prices, index=dates)
    
    blue_dots = detect_rs_blue_dots(stock_series, benchmark, lookback_high=252)
    
    # Should not trigger blue dots during flat consolidated period
    assert not blue_dots.iloc[100]
    
    # Should trigger blue dot on breakout surge to new RS 52-week high
    assert blue_dots.iloc[-1]
