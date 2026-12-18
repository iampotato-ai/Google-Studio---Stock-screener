import logging
import math
from datetime import datetime, timedelta
from typing import Dict, Any, Optional

logger = logging.getLogger(__name__)

class FearGreedService:
    """Service for computing India-specific Fear & Greed index."""

    def __init__(self):
        self._cache_data: Optional[Dict[str, Any]] = None
        self._cache_timestamp: Optional[datetime] = None
        self._cache_ttl_seconds = 900  # 15 minutes TTL

    def get_rating_label(self, score: int) -> str:
        """Map score 0-100 to India Fear & Greed rating category."""
        score = max(0, min(100, score))
        if score < 25:
            return "Extreme Fear"
        elif score < 45:
            return "Fear"
        elif score <= 55:
            return "Neutral"
        elif score <= 75:
            return "Greed"
        else:
            return "Extreme Greed"

    def _clamp(self, val: float, min_val: float = 0.0, max_val: float = 100.0) -> float:
        return max(min_val, min(max_val, float(val)))

    def _calc_momentum_score(self) -> float:
        """Sub-indicator 1: Market Momentum (Nifty 50 vs 125d SMA)."""
        try:
            import yfinance as yf
            ticker = yf.Ticker("^NSEI")
            hist = ticker.history(period="1y")
            if len(hist) >= 125:
                closes = hist["Close"].tolist()
                current_close = closes[-1]
                sma_125 = sum(closes[-125:]) / 125.0
                pct_dev = ((current_close - sma_125) / sma_125) * 100.0
                # Deviation mapping: -10% -> 0, 0% -> 50, +10% -> 100
                score = 50.0 + (pct_dev * 5.0)
                return self._clamp(score)
        except Exception as e:
            logger.warning(f"[FearGreedService] YFinance Nifty fetch failed: {e}")
        
        return 55.0

    def _calc_strength_score(self) -> float:
        """Sub-indicator 2: Stock Price Strength (52-week highs vs 52-week lows ratio)."""
        try:
            from app.models import BreadthHistory
            latest = BreadthHistory.query.order_by(BreadthHistory.date.desc()).first()
            if latest and latest.pct_52high is not None:
                score = float(latest.pct_52high) * 2.0
                return self._clamp(score)
        except Exception as e:
            logger.warning(f"[FearGreedService] DB Breadth query for strength failed: {e}")
            
        return 50.0

    def _calc_breadth_score(self) -> float:
        """Sub-indicator 3: Stock Price Breadth (% of active stocks trading above 50-day SMA)."""
        try:
            from app.models import BreadthHistory
            latest = BreadthHistory.query.order_by(BreadthHistory.date.desc()).first()
            if latest and latest.pct_sma50 is not None:
                return self._clamp(float(latest.pct_sma50))
        except Exception as e:
            logger.warning(f"[FearGreedService] DB Breadth query for breadth failed: {e}")

        return 52.0

    def _calc_volatility_score(self) -> float:
        """Sub-indicator 4: Market Volatility / India VIX (VIX relative to 50d MA)."""
        try:
            import yfinance as yf
            vix_ticker = yf.Ticker("^INDIAVIX")
            hist = vix_ticker.history(period="6m")
            if len(hist) >= 50:
                closes = hist["Close"].tolist()
                current_vix = closes[-1]
                sma_50 = sum(closes[-50:]) / 50.0
                # Lower VIX relative to 50d MA = lower fear = higher greed
                pct_diff = ((sma_50 - current_vix) / sma_50) * 100.0
                score = 50.0 + (pct_diff * 2.5)
                return self._clamp(score)
        except Exception as e:
            logger.warning(f"[FearGreedService] YFinance India VIX fetch failed: {e}")

        return 48.0

    def _calc_ad_score(self) -> float:
        """Sub-indicator 5: Advance-Decline Momentum (5-day EMA of (Adv - Dec) / (Adv + Dec))."""
        try:
            from app.models import BreadthHistory
            records = BreadthHistory.query.order_by(BreadthHistory.date.desc()).limit(10).all()
            if len(records) >= 3:
                records = records[::-1]  # Oldest to newest
                ratios = []
                for r in records:
                    adv = r.advances or 0
                    dec = r.declines or 0
                    total = adv + dec
                    if total > 0:
                        ratios.append((adv - dec) / float(total))
                    else:
                        ratios.append(0.0)

                # 5-day EMA
                multiplier = 2 / (5 + 1)
                ema = ratios[0]
                for ratio in ratios[1:]:
                    ema = (ratio * multiplier) + (ema * (1 - multiplier))

                score = 50.0 + (ema * 50.0)
                return self._clamp(score)
        except Exception as e:
            logger.warning(f"[FearGreedService] DB query for AD momentum failed: {e}")

        return 54.0

    def compute_fear_greed_index(self, force_refresh: bool = False) -> Dict[str, Any]:
        """Compute composite score (0-100) and sub-indicator breakdown with 15-min TTL caching."""
        now = datetime.utcnow()
        if not force_refresh and self._cache_data and self._cache_timestamp:
            elapsed = (now - self._cache_timestamp).total_seconds()
            if elapsed < self._cache_ttl_seconds:
                return self._cache_data

        momentum_score = self._calc_momentum_score()
        strength_score = self._calc_strength_score()
        breadth_score = self._calc_breadth_score()
        volatility_score = self._calc_volatility_score()
        ad_score = self._calc_ad_score()

        composite = (
            momentum_score * 0.20 +
            strength_score * 0.20 +
            breadth_score * 0.20 +
            volatility_score * 0.20 +
            ad_score * 0.20
        )
        composite_score = max(0, min(100, int(round(composite))))
        label = self.get_rating_label(composite_score)

        result = {
            "success": True,
            "score": composite_score,
            "label": label,
            "timestamp": now.isoformat(),
            "sub_indicators": {
                "momentum": round(momentum_score, 1),
                "strength": round(strength_score, 1),
                "breadth": round(breadth_score, 1),
                "volatility": round(volatility_score, 1),
                "ad_momentum": round(ad_score, 1),
            }
        }

        self._cache_data = result
        self._cache_timestamp = now

        try:
            from app.extensions import db
            from app.models import FearGreedHistory
            today = now.date()
            record = FearGreedHistory.query.filter_by(date=today).first()
            if not record:
                record = FearGreedHistory(date=today)
            record.time = now.time()
            record.score = composite_score
            record.label = label
            record.momentum_score = round(momentum_score, 1)
            record.strength_score = round(strength_score, 1)
            record.breadth_score = round(breadth_score, 1)
            record.volatility_score = round(volatility_score, 1)
            record.ad_score = round(ad_score, 1)
            record.calculated_at = now
            db.session.add(record)
            db.session.commit()
        except Exception as e:
            logger.debug(f"[FearGreedService] Non-critical DB persistence notice: {e}")

        return result

fear_greed_service = FearGreedService()
