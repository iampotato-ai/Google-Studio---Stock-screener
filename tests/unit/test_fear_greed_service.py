import pytest
from unittest.mock import patch
from app.services.fear_greed_service import FearGreedService

def test_get_rating_label():
    service = FearGreedService()
    assert service.get_rating_label(10) == "Extreme Fear"
    assert service.get_rating_label(0) == "Extreme Fear"
    assert service.get_rating_label(24) == "Extreme Fear"
    assert service.get_rating_label(25) == "Fear"
    assert service.get_rating_label(40) == "Fear"
    assert service.get_rating_label(45) == "Neutral"
    assert service.get_rating_label(50) == "Neutral"
    assert service.get_rating_label(55) == "Neutral"
    assert service.get_rating_label(56) == "Greed"
    assert service.get_rating_label(70) == "Greed"
    assert service.get_rating_label(76) == "Extreme Greed"
    assert service.get_rating_label(100) == "Extreme Greed"
    # Clamping tests
    assert service.get_rating_label(-15) == "Extreme Fear"
    assert service.get_rating_label(150) == "Extreme Greed"

def test_compute_fear_greed_index_structure(flask_app):
    with flask_app.app_context():
        service = FearGreedService()
        res = service.compute_fear_greed_index(force_refresh=True)
        assert res["success"] is True
        assert isinstance(res["score"], int)
        assert 0 <= res["score"] <= 100
        assert res["label"] in ["Extreme Fear", "Fear", "Neutral", "Greed", "Extreme Greed"]
        assert "timestamp" in res
        assert "sub_indicators" in res
        sub = res["sub_indicators"]
        for key in ["momentum", "strength", "breadth", "volatility", "ad_momentum"]:
            assert key in sub
            assert 0.0 <= sub[key] <= 100.0

def test_caching_behavior(flask_app):
    with flask_app.app_context():
        service = FearGreedService()
        res1 = service.compute_fear_greed_index(force_refresh=True)
        res2 = service.compute_fear_greed_index(force_refresh=False)
        assert res1 == res2

def test_yfinance_fallback(flask_app):
    with flask_app.app_context():
        service = FearGreedService()
        with patch("yfinance.Ticker", side_effect=Exception("Network Timeout")):
            res = service.compute_fear_greed_index(force_refresh=True)
            assert res["success"] is True
            assert 0 <= res["score"] <= 100
            assert "sub_indicators" in res
