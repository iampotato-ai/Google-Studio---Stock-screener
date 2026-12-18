"""
Multiyear All-Time High Breakout Service
Comprehensive service for scanning, evaluating, and managing Multi-Year Breakout (MYB) signals.
"""

import os
import logging
import numpy as np
import pandas as pd
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import List, Dict, Any, Optional

from app.extensions import db
from app.models import MultiYearBreakout

logger = logging.getLogger(__name__)


class MultiYearBreakoutService:
    """Service for calculating and querying Multi-Year All-Time High Breakouts."""

    @staticmethod
    def evaluate_symbol_history(
        symbol: str,
        history: List[Dict[str, Any]],
        nifty_history: Optional[List[Dict[str, Any]]] = None,
        min_base_years: int = 5,
        breakout_window_days: int = 10,
        market_cap_cr: Optional[float] = None,
        sector: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        """
        Evaluate a single stock's daily OHLCV history through 5 sequential filtering stages:
        1. History Segmentation
        2. Historical Peak Identification
        3. Base Length Verification
        4. Base Cleanliness Check (Tolerance buffer)
        5. Fresh Breakout Detection in Recent Window
        6. Metric Calculations (Volume surge, base range, RS vs Nifty)
        """
        if not history or len(history) < 252 * min(min_base_years, 3):
            return None

        closes = [b["close"] for b in history if b.get("close") and b["close"] > 0]
        highs = [b.get("high", b["close"]) for b in history if b.get("close") and b["close"] > 0]
        lows = [b.get("low", b["close"]) for b in history if b.get("close") and b["close"] > 0]
        dates = [b["date"] for b in history if b.get("close") and b["close"] > 0]
        volumes = [b.get("volume", 0) for b in history if b.get("close") and b["close"] > 0]
        opens = [b.get("open", b["close"]) for b in history if b.get("close") and b["close"] > 0]
        
        n = len(closes)
        if n < 252:
            return None

        # Stage 1: History Segmentation
        cutoff = max(0, n - breakout_window_days)
        if cutoff < 252:
            return None

        # Stage 2: Historical Peak Identification before recent window
        prior_closes = closes[:cutoff]
        prior_ath = max(prior_closes)
        prior_ath_idx = prior_closes.index(prior_ath)
        prior_ath_date = dates[prior_ath_idx]

        try:
            ath_dt = datetime.strptime(prior_ath_date[:10], "%Y-%m-%d")
            latest_dt = datetime.strptime(dates[-1][:10], "%Y-%m-%d")
        except Exception:
            return None

        years_since_ath = (latest_dt - ath_dt).days / 365.25
        if years_since_ath < min_base_years:
            return None

        # Stage 4: Base Cleanliness Check with tolerance buffer
        for i in range(prior_ath_idx + 1, cutoff):
            if closes[i] > prior_ath:
                prior_ath = closes[i]
                prior_ath_idx = i
                prior_ath_date = dates[i]

        try:
            ath_dt = datetime.strptime(prior_ath_date[:10], "%Y-%m-%d")
            years_since_ath = (latest_dt - ath_dt).days / 365.25
        except Exception:
            return None

        if years_since_ath < min_base_years:
            return None

        # Stage 5: Fresh Breakout Detection in Recent Window
        recent_closes = closes[cutoff:]
        breakout_occurred = False
        breakout_idx = None
        for i, c in enumerate(recent_closes):
            if c > prior_ath:
                breakout_occurred = True
                breakout_idx = cutoff + i
                break

        if not breakout_occurred or breakout_idx is None:
            return None

        current_price = closes[-1]
        # Filter severe breakdown
        if current_price < prior_ath * 0.85:
            return None

        # Stage 6: Metric Calculations
        pct_above_ath = round(((current_price - prior_ath) / prior_ath) * 100, 2)

        # Volume confirmation (20-day MA volume prior to breakout)
        vol_start = max(0, breakout_idx - 20)
        preceding_vols = volumes[vol_start:breakout_idx]
        avg_vol = np.mean(preceding_vols) if preceding_vols else 0
        breakout_vol = volumes[breakout_idx]
        
        # Check upper circuit lock
        is_circuit = (highs[breakout_idx] == lows[breakout_idx] and opens[breakout_idx] == closes[breakout_idx])
        vol_confirmed = bool(is_circuit or (avg_vol > 0 and breakout_vol >= avg_vol * 1.0))

        # Base consolidation range width
        base_lows = lows[prior_ath_idx:cutoff]
        base_low = min(base_lows) if base_lows else prior_ath
        consolidation_range = round(((prior_ath - base_low) / prior_ath) * 100, 2)

        # Relative Strength vs Nifty 50
        rs_vs_nifty = 1.0
        if nifty_history and len(nifty_history) >= 50 and n >= 50:
            nifty_closes = [b["close"] for b in nifty_history if b.get("close") and b["close"] > 0]
            if len(nifty_closes) >= 50:
                nifty_50d = (nifty_closes[-1] - nifty_closes[-50]) / nifty_closes[-50]
                stock_50d = (closes[-1] - closes[-50]) / closes[-50]
                rs_vs_nifty = round(stock_50d - nifty_50d, 2)

        return {
            "symbol": symbol.upper().replace(".NS", ""),
            "current_price": round(current_price, 2),
            "prior_ath_price": round(prior_ath, 2),
            "prior_ath_date": prior_ath_date,
            "breakout_date": dates[breakout_idx],
            "years_below_ath": round(years_since_ath, 1),
            "pct_above_ath": pct_above_ath,
            "volume_confirmation": vol_confirmed,
            "breakout_volume": int(breakout_vol),
            "avg_volume_20d": int(avg_vol),
            "consolidation_range": consolidation_range,
            "base_low": round(base_low, 2),
            "market_cap_cr": market_cap_cr,
            "sector": sector,
            "rs_vs_nifty": rs_vs_nifty,
        }

    @classmethod
    def get_all_breakouts(cls, min_years: float = 3.0) -> List[Dict[str, Any]]:
        """Retrieve all detected breakouts from the database."""
        records = MultiYearBreakout.query.filter(
            MultiYearBreakout.years_below_ath >= min_years
        ).order_by(MultiYearBreakout.years_below_ath.desc()).all()
        return [r.to_dict() for r in records]

    @classmethod
    def save_breakout(cls, data: Dict[str, Any]) -> MultiYearBreakout:
        """Upsert a breakout candidate in the database."""
        sym = data["symbol"].upper().replace(".NS", "")
        existing = MultiYearBreakout.query.filter_by(symbol=sym).first()
        if existing:
            existing.current_price = data["current_price"]
            existing.prior_ath_price = data["prior_ath_price"]
            existing.prior_ath_date = data["prior_ath_date"]
            existing.breakout_date = data["breakout_date"]
            existing.years_below_ath = data["years_below_ath"]
            existing.pct_above_ath = data["pct_above_ath"]
            existing.volume_confirmation = data["volume_confirmation"]
            existing.breakout_volume = data.get("breakout_volume")
            existing.avg_volume_20d = data.get("avg_volume_20d")
            existing.consolidation_range = data["consolidation_range"]
            existing.base_low = data.get("base_low")
            existing.market_cap_cr = data.get("market_cap_cr")
            existing.sector = data.get("sector")
            existing.rs_vs_nifty = data.get("rs_vs_nifty")
            existing.calculated_at = datetime.utcnow()
            db.session.commit()
            return existing
        else:
            new_item = MultiYearBreakout(
                symbol=sym,
                current_price=data["current_price"],
                prior_ath_price=data["prior_ath_price"],
                prior_ath_date=data["prior_ath_date"],
                breakout_date=data["breakout_date"],
                years_below_ath=data["years_below_ath"],
                pct_above_ath=data["pct_above_ath"],
                volume_confirmation=data["volume_confirmation"],
                breakout_volume=data.get("breakout_volume"),
                avg_volume_20d=data.get("avg_volume_20d"),
                consolidation_range=data["consolidation_range"],
                base_low=data.get("base_low"),
                market_cap_cr=data.get("market_cap_cr"),
                sector=data.get("sector"),
                rs_vs_nifty=data.get("rs_vs_nifty"),
                calculated_at=datetime.utcnow()
            )
            db.session.add(new_item)
            db.session.commit()
            return new_item
