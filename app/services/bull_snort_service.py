# bull_snort_service.py
"""Service module implementing the Bull Snort institutional accumulation & breakout filter.

Provides:
- compute_bull_snort(symbol, ...) -> dict | None
- screen_bull_snort(symbols: list[str]) -> list[dict]
- Helper functions for scoring base accumulation and final score.

Feature gated via ENABLE_BULL_SNORT flag.
"""

import logging
import numpy as np
import pandas as pd
from typing import List, Dict, Any
from flask import current_app

from app.utils.technical import fetch_historical_prices

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Thresholds — tune via backtesting
# ---------------------------------------------------------------------------
DEFAULT_VOL_AVG_PERIOD = 20  # rolling avg period for Bull Snort candle volume
DEFAULT_VOL_SURGE_MIN = 3.0  # Bull Snort candle: min vol ratio
DEFAULT_CLOSE_POSITION_MIN = 0.65  # Bull Snort candle: min close position (top 35%)
DEFAULT_MIN_GAP_HISTORY = 10.0  # Phase 1: price must have been 10%+ below DMA
DEFAULT_MAX_CURRENT_GAP = 5.0  # Phase 2: price must be within 5% of DMA now
BASE_LOOKBACK_DAYS = 126  # 6 months of trading days
BASE_NO_NEW_LOW_WINDOW = 10  # Phase 2: no new low in last N sessions
MIN_ROWS_REQUIRED = 230  # Minimum rows of historical data required for Bull Snort calculation


def _has_sufficient_history(symbol: str, data=None) -> bool:
    """Return True iff the symbol has at least MIN_ROWS_REQUIRED rows of history.

    Args:
        symbol: Stock symbol to check
        data: Optional pre-fetched historical data to avoid double fetch

    Returns:
        bool: True if sufficient history exists
    """
    if data is not None:
        return len(data) >= MIN_ROWS_REQUIRED

    hist = fetch_historical_prices(symbol, range_str="2y")
    return hist is not None and len(hist) >= MIN_ROWS_REQUIRED


# ---------------------------------------------------------------------------
# Helper: base volume accumulation scoring
# ---------------------------------------------------------------------------
def _score_base_accumulation(close, volume, dma200, lookback) -> Dict[str, Any]:
    """Score institutional volume accumulation during the base period.

    Parameters:
        close (pd.Series): Close price series.
        volume (pd.Series): Volume series.
        dma200 (pd.Series): 200‑day moving average of close.
        lookback (int): Number of days to look back (e.g., 126).

    Returns:
        dict: {'accumulation_score': float, 'pivot_score': float, 'surge_score': float}
    """
    # Extract base window
    base_close = close.iloc[-lookback:]
    base_volume = volume.iloc[-lookback:]
    base_dma = dma200.iloc[-lookback:]

    # Only count when price is below DMA
    mask = base_close < base_dma
    vol_below = base_volume[mask]

    # Detect pivots (local maxima) and surges (>= 2x 20‑day avg)
    def detect_volume_pivots(series, lookback=2):
        pivots = []
        for i in range(lookback, len(series) - lookback):
            window = series.iloc[i - lookback : i + lookback + 1]
            if series.iloc[i] == window.max():
                pivots.append(i)
        return pivots

    def detect_volume_surges(series, avg_period=20, surge_multiplier=2.0):
        avg_vol = series.rolling(avg_period).mean()
        surges = series >= avg_vol * surge_multiplier
        return surges[surges].index.tolist()

    n_pivots = len(detect_volume_pivots(vol_below))
    n_surges = len(detect_volume_surges(vol_below))

    # Scoring: up to 100 points each, weighted equally
    pivot_score = min(n_pivots / 5.0, 1.0) * 100
    surge_score = min(n_surges / 3.0, 1.0) * 100
    accumulation_score = (pivot_score * 0.5) + (surge_score * 0.5)

    return {
        "n_pivots": n_pivots,
        "n_surges": n_surges,
        "pivot_score": pivot_score,
        "surge_score": surge_score,
        "accumulation_score": accumulation_score,
    }


# ---------------------------------------------------------------------------
# Helper: final score composition
# ---------------------------------------------------------------------------
def _compute_final_score(
    vol_ratio: float,
    vol_surge_min: float,
    pct_change: float,
    close_position: float,
    accum_score: float,
    current_gap: float,
    max_gap_6mo: float,
) -> float:
    """Combine phase‑4 metrics with base accumulation into a final score (0‑100)."""
    # Simple weighted sum – weights tuned for typical market conditions
    weights = {
        "vol_ratio": 0.2,
        "pct_change": 0.15,
        "close_position": 0.15,
        "accum_score": 0.3,
        "gap": 0.1,
        "max_gap_6mo": 0.1,
    }
    # Normalise components to 0‑1 where appropriate
    vol_norm = min(vol_ratio / vol_surge_min, 1.0)
    pct_norm = min(pct_change / 5.0, 1.0)  # treat 5%+ as max
    close_norm = close_position  # already 0‑1
    gap_norm = 1.0 - (current_gap / DEFAULT_MAX_CURRENT_GAP) if DEFAULT_MAX_CURRENT_GAP else 0.0
    max_gap_norm = min(max_gap_6mo / DEFAULT_MIN_GAP_HISTORY, 1.0)

    score = (
        weights["vol_ratio"] * vol_norm
        + weights["pct_change"] * pct_norm
        + weights["close_position"] * close_norm
        + weights["accum_score"] * (accum_score / 100.0)
        + weights["gap"] * gap_norm
        + weights["max_gap_6mo"] * max_gap_norm
    )
    return round(score * 100, 2)


# ---------------------------------------------------------------------------
# Public API: compute a single symbol
# ---------------------------------------------------------------------------
def compute_bull_snort(
    symbol: str,
    vol_avg_period: int = DEFAULT_VOL_AVG_PERIOD,
    vol_surge_min: float = DEFAULT_VOL_SURGE_MIN,
    close_position_min: float = DEFAULT_CLOSE_POSITION_MIN,
    min_gap_history: float = DEFAULT_MIN_GAP_HISTORY,
    max_current_gap: float = DEFAULT_MAX_CURRENT_GAP,
    data=None,
    debug_counter=None,
) -> Dict[str, Any] | None:
    """Run the full 4‑phase Bull Snort evaluation for *symbol*.

    Returns a dict with the computed score and candle details, or ``None`` if any required phase fails.
    If debug_counter is provided, it will be updated with counts of rejections per phase.
    """
    try:
        if data is None:
            data = fetch_historical_prices(symbol, range_str="2y")
        if data is None or len(data) < 230:
            logger.warning("%s: insufficient data", symbol)
            return None

        # Convert list of dicts to pandas DataFrame
        df = pd.DataFrame(data)
        # Normalize column names to lowercase to handle case inconsistencies in data source
        df.columns = df.columns.str.lower()
        # Now we expect columns: date, open, high, low, close, volume
        df['date'] = pd.to_datetime(df['date'])
        df = df.set_index('date')
        df = df.sort_index()  # Ensure chronological order

        close = df["close"]
        volume = df["volume"]
        high = df["high"]
        low = df["low"]
        dma200 = close.rolling(200).mean()
        if np.isnan(dma200.iloc[-1]):
            if debug_counter is not None:
                # Not one of the four phases; could count as 'dma_nan' but we skip.
                pass
            return None

        # Phase 1 – deep downtrend & DMA still declining
        gap_series = (dma200 - close) / close * 100
        max_gap_6mo = gap_series.iloc[-BASE_LOOKBACK_DAYS :].max()
        if max_gap_6mo < min_gap_history:
            if debug_counter is not None:
                debug_counter['p1_gap'] = debug_counter.get('p1_gap', 0) + 1
            return None
        dma_slope = (dma200.iloc[-1] - dma200.iloc[-21]) / 20
        norm_slope = (dma_slope / dma200.iloc[-1]) * 100
        if norm_slope >= 0:
            if debug_counter is not None:
                debug_counter['p1_slope'] = debug_counter.get('p1_slope', 0) + 1
            return None

        # Phase 2 – base formation
        recent_lows = close.iloc[-(BASE_NO_NEW_LOW_WINDOW + 1) : -1]
        if close.iloc[-1] < recent_lows.min():
            if debug_counter is not None:
                debug_counter['p2_gap'] = debug_counter.get('p2_gap', 0) + 1
            return None
        current_gap = (dma200.iloc[-1] - close.iloc[-1]) / close.iloc[-1] * 100
        if not (0 <= current_gap <= max_current_gap):
            if debug_counter is not None:
                debug_counter['p2_gap'] = debug_counter.get('p2_gap', 0) + 1
            return None

        # Phase 3 – accumulation score
        accum_result = _score_base_accumulation(close, volume, dma200, BASE_LOOKBACK_DAYS)

        # Phase 4 – candlestick breakout
        today_close = close.iloc[-1]
        prev_close = close.iloc[-2]
        today_high = high.iloc[-1]
        today_low = low.iloc[-1]
        today_vol = volume.iloc[-1]
        avg_vol = volume.iloc[-(vol_avg_period + 1) : -1].mean()
        vol_ratio = today_vol / avg_vol if avg_vol > 0 else 0.0
        is_vol_surge = vol_ratio >= vol_surge_min
        is_positive = today_close > prev_close
        candle_range = today_high - today_low
        if candle_range == 0:
            if debug_counter is not None:
                debug_counter['p4_candle'] = debug_counter.get('p4_candle', 0) + 1
            return None
        close_position = (today_close - today_low) / candle_range
        is_strong_close = close_position >= close_position_min
        if not (is_vol_surge and is_positive and is_strong_close):
            if debug_counter is not None:
                debug_counter['p4_candle'] = debug_counter.get('p4_candle', 0) + 1
            return None

        # Final score composition
        pct_change_calc = (today_close - prev_close) / prev_close * 100 if prev_close and prev_close > 0 else 0.0
        if np.isnan(pct_change_calc) or np.isinf(pct_change_calc):
            valid_closes = df["close"].dropna()
            if len(valid_closes) >= 2 and valid_closes.iloc[-2] > 0:
                pct_change_calc = (valid_closes.iloc[-1] - valid_closes.iloc[-2]) / valid_closes.iloc[-2] * 100
            else:
                pct_change_calc = 0.0

        final_score = _compute_final_score(
            vol_ratio=vol_ratio,
            vol_surge_min=vol_surge_min,
            pct_change=pct_change_calc,
            close_position=close_position,
            accum_score=accum_result["accumulation_score"],
            current_gap=current_gap,
            max_gap_6mo=max_gap_6mo,
        )

        return {
            "symbol": symbol,
            "date": str(df.index[-1].date()),
            # Candle
            "open": round(float(df["open"].iloc[-1]), 2),
            "high": round(float(today_high), 2),
            "low": round(float(today_low), 2),
            "close": round(float(today_close), 2),
            "prev_close": round(float(prev_close), 2),
            "pct_change": round(float(pct_change_calc), 2),
            # Volume
            "volume": int(today_vol),
            "avg_volume": int(avg_vol),
            "vol_ratio": round(float(vol_ratio), 3),
            # Candle strength
            "close_position": round(float(close_position), 3),
            "candle_range": round(float(candle_range), 2),
            # DMA context
            "dma200": round(float(dma200.iloc[-1]), 2),
            "current_gap_pct": round(float(current_gap), 2),
            "max_gap_6mo_pct": round(float(max_gap_6mo), 2),
            "dma_slope_norm": round(float(norm_slope), 4),
            # Base accumulation
            "n_vol_pivots": accum_result["n_pivots"],
            "n_vol_surges": accum_result["n_surges"],
            "accumulation_score": round(float(accum_result["accumulation_score"]), 2),
            # Final score
            "final_score": round(float(final_score), 2),
        }
    except Exception as exc:
        logger.exception("Error computing Bull Snort for %s", symbol)
        return None


# ---------------------------------------------------------------------------
# Public API: screen a list of symbols
# ---------------------------------------------------------------------------
def screen_bull_snort(
    symbols: List[str],
    vol_avg_period: int = DEFAULT_VOL_AVG_PERIOD,
    vol_surge_min: float = DEFAULT_VOL_SURGE_MIN,
    close_position_min: float = DEFAULT_CLOSE_POSITION_MIN,
    min_gap_history: float = DEFAULT_MIN_GAP_HISTORY,
    max_current_gap: float = DEFAULT_MAX_CURRENT_GAP,
) -> List[Dict[str, Any]]:
    """Run ``compute_bull_snort`` for each symbol in *symbols* and return successful results.
    """
    results = []
    skipped = []  # for optional diagnostic cache
    phase_kills = {'p1_gap': 0, 'p1_slope': 0, 'p2_gap': 0, 'p4_candle': 0}

    for sym in symbols:
        # Fetch data once per symbol
        data = fetch_historical_prices(sym, range_str="2y")

        # Check if we have sufficient history (pre-filter)
        if not _has_sufficient_history(sym, data):
            skipped.append(sym)
            continue  # silent skip

        # Compute Bull Snort using the already fetched data
        res = compute_bull_snort(
            sym,
            vol_avg_period=vol_avg_period,
            vol_surge_min=vol_surge_min,
            close_position_min=close_position_min,
            min_gap_history=min_gap_history,
            max_current_gap=max_current_gap,
            data=data,
            debug_counter=phase_kills,
        )
        if res:
            results.append(res)

    # Update diagnostic cache if any symbols were skipped and we're in Flask context
    if skipped:
        try:
            # current_app is available only within an application context.
            # Accessing config outside context raises RuntimeError.
            current_app.config.setdefault('BULL_SNORT_SKIPPED', set()).update(skipped)
        except RuntimeError:
            # Outside Flask application context - diagnostic cache unavailable, safe to skip
            pass

    # Log the phase counts for debugging
    if any(phase_kills.values()):
        logger.info(f"Bull Snort phase rejection counts: {phase_kills}")

    # Enrich with market cap if market_cap_cache is available
    enrich_bull_snort_results(results)

    # Sort results by final score descending
    results.sort(key=lambda x: x.get('final_score', 0), reverse=True)
    return results


def enrich_bull_snort_results(results: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Enrich Bull Snort result dictionaries with market cap and missing fields (e.g. pct_change)."""
    if not results:
        return results

    # 1. Read market cap from SQLite (market_cap_cache and nse_symbols)
    mkt_map = {}
    try:
        from app.database import fetch_all
        mkt_rows = fetch_all("SELECT ticker, market_cap_inr FROM market_cap_cache")
        for r in (mkt_rows or []):
            if r.get("ticker") and r.get("market_cap_inr") is not None:
                mkt_map[str(r["ticker"]).upper()] = r["market_cap_inr"]

        missing_in_cache = [str(r.get("symbol", "")).upper() for r in results if str(r.get("symbol", "")).upper() not in mkt_map]
        if missing_in_cache:
            placeholders = ','.join(['?'] * len(missing_in_cache))
            nse_rows = fetch_all(f"SELECT ticker, market_cap_inr FROM nse_symbols WHERE ticker IN ({placeholders})", tuple(missing_in_cache))
            for r in (nse_rows or []):
                if r.get("ticker") and r.get("market_cap_inr") is not None:
                    mkt_map[str(r["ticker"]).upper()] = r["market_cap_inr"]
    except Exception as e:
        logger.debug("Error reading SQLite market cap tables: %s", e)

    # 2. Assign market caps from DB map and collect symbols still missing data
    symbols_to_fetch = []
    for res in results:
        sym = str(res.get("symbol", "")).upper()
        if sym in mkt_map and mkt_map[sym] is not None and mkt_map[sym] > 0:
            inr_val = float(mkt_map[sym])
            res["market_cap_inr"] = inr_val
            res["market_cap_cr"] = round(inr_val / 10_000_000, 2)

        need_mcap = res.get("market_cap_cr") is None or res.get("market_cap_cr") == 0
        need_pct = res.get("pct_change") is None or np.isnan(res.get("pct_change", np.nan))
        if need_mcap or need_pct:
            symbols_to_fetch.append(sym)

    # 3. Batch query TradingView scanner for any symbols missing market cap or pct_change
    if symbols_to_fetch:
        try:
            import requests
            from app.database import execute_query
            tv_tickers = [f"NSE:{s}" for s in symbols_to_fetch] + [f"BSE:{s}" for s in symbols_to_fetch]
            payload = {
                "symbols": {"tickers": tv_tickers},
                "columns": ["market_cap_basic", "change"]
            }
            headers = {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                "Referer": "https://www.tradingview.com/"
            }
            resp = requests.post("https://scanner.tradingview.com/india/scan", json=payload, headers=headers, timeout=5)
            if resp.status_code == 200:
                tv_data = resp.json().get("data", [])
                for item in tv_data:
                    raw_s = item.get("s", "")
                    tv_sym = raw_s.split(":")[-1].upper() if ":" in raw_s else raw_s.upper()
                    d = item.get("d", [])
                    if len(d) >= 2:
                        tv_mcap = d[0]
                        tv_change = d[1]

                        for res in results:
                            if str(res.get("symbol", "")).upper() == tv_sym:
                                if (res.get("market_cap_cr") is None or res.get("market_cap_cr") == 0) and tv_mcap is not None:
                                    mcap_inr = float(tv_mcap)
                                    res["market_cap_inr"] = mcap_inr
                                    res["market_cap_cr"] = round(mcap_inr / 10_000_000, 2)
                                    try:
                                        execute_query(
                                            "INSERT OR REPLACE INTO market_cap_cache (ticker, market_cap_inr, fetched_at) VALUES (?, ?, datetime('now'))",
                                            (tv_sym, int(mcap_inr)),
                                            commit=True
                                        )
                                    except Exception:
                                        pass
                                if (res.get("pct_change") is None or np.isnan(res.get("pct_change", np.nan)) or res.get("pct_change") == 0.0) and tv_change is not None:
                                    res["pct_change"] = round(float(tv_change), 2)
        except Exception as e:
            logger.warning("Failed to fetch missing stock info from TradingView scanner: %s", e)

    # 4. Final sanitization pass to guarantee valid floats (no NaN, Inf, or None)
    for res in results:
        pct = res.get("pct_change")
        if pct is None or np.isnan(pct) or np.isinf(pct):
            res["pct_change"] = 0.0
        else:
            res["pct_change"] = round(float(pct), 2)

        mcap = res.get("market_cap_cr")
        if mcap is None or np.isnan(mcap) or np.isinf(mcap):
            res["market_cap_cr"] = 0.0
        else:
            res["market_cap_cr"] = round(float(mcap), 2)

    return results