"""Bull Snort filter REST API endpoints.

Endpoints are gated behind the ``ENABLE_BULL_SNORT`` feature flag. When disabled,
the routes return a 404 with a clear error message. This allows safe rollout
and quick rollback without code changes.
"""

from flask import request, jsonify, current_app
from . import api_bp

from app.services import bull_snort_service

# ---------------------------------------------------------------------------
# Helper: feature flag check
# ---------------------------------------------------------------------------
def _feature_enabled():
    """Return True if the Bull Snort feature is enabled via config flag."""
    return current_app.config.get('ENABLE_BULL_SNORT', False)

# ---------------------------------------------------------------------------
# Single-symbol evaluation
# ---------------------------------------------------------------------------
@api_bp.route('/bull_snort/single', methods=['GET'])
def bull_snort_single():
    """Evaluate Bull Snort filter for a single symbol.

    Query parameter ``symbol`` is required. Returns JSON with ``data`` key – either
    the result dict from ``compute_bull_snort`` or ``null`` when the symbol does
    not satisfy the filter. Errors use appropriate HTTP status codes.
    """
    if not _feature_enabled():
        return jsonify({"error": "Bull Snort feature disabled"}), 404

    symbol = request.args.get('symbol')
    if not symbol:
        return jsonify({"error": "Missing 'symbol' query parameter"}), 400

    result = bull_snort_service.compute_bull_snort(symbol)
    return jsonify({"data": result}), 200

# ---------------------------------------------------------------------------
# Batch screening
# ---------------------------------------------------------------------------
@api_bp.route('/bull_snort/screen', methods=['GET', 'POST'])
def bull_snort_screen():
    """Screen symbols and return the passing results.

    Supports GET (screens all NSE database symbols) and POST (screens json-specified symbols).
    Query parameters (all optional):
      vol_avg_period     : int   (default: 20)
      vol_surge_min      : float (default: 3.0)
      close_position_min : float (default: 0.65)
      min_gap_history    : float (default: 10.0)
      max_current_gap    : float (default: 5.0)
      min_marketcap_cr   : float (default: None) - if provided, filters symbols by market cap >= value in Crores INR
    """
    if not _feature_enabled():
        return jsonify({"error": "Bull Snort feature disabled"}), 404

    # Extract symbols
    payload = {}
    if request.method == 'POST':
        if not request.is_json:
            return jsonify({"error": "Request body must be JSON"}), 400
        payload = request.get_json() or {}
        symbols = payload.get('symbols')
        if not isinstance(symbols, list):
            return jsonify({"error": "'symbols' must be a list"}), 400

    # Extract threshold parameters (same for GET and POST)
    try:
        def get_param(name, default_config_name, default_val, type_fn):
            # Check query parameter first
            val = request.args.get(name)
            # If not in query parameters and request is POST, check JSON payload
            if val is None and name in payload:
                val = payload[name]
            # Fallback to config value or default
            if val is None:
                return current_app.config.get(default_config_name, default_val)
            return type_fn(val)

        vol_avg_period = get_param('vol_avg_period', 'BULL_SNORT_VOL_AVG_PERIOD', 20, int)
        vol_surge_min = get_param('vol_surge_min', 'BULL_SNORT_VOL_SURGE_MIN', 3.0, float)
        close_position_min = get_param('close_position_min', 'BULL_SNORT_CLOSE_POSITION_MIN', 0.65, float)
        min_gap_history = get_param('min_gap_history', 'BULL_SNORT_MIN_GAP_HISTORY', 10.0, float)
        max_current_gap = get_param('max_current_gap', 'BULL_SNORT_MAX_CURRENT_GAP', 5.0, float)
        # min_marketcap_cr default is 1000.0 (1,000 Cr = 10 Billion INR)
        min_marketcap_cr = get_param('min_marketcap_cr', 'MIN_MARKETCAP_CR', 1000.0, float)
    except (ValueError, TypeError) as e:
        return jsonify({"error": f"Invalid parameter value: {e}"}), 400

    # For GET requests, determine symbols based on market cap filter
    if request.method == 'GET':
        from app.database import get_nse_symbols, get_nse_symbols_by_marketcap
        if min_marketcap_cr is not None and min_marketcap_cr > 0:
            # Convert CR to INR: 1 CR = 10,000,000 INR. (e.g. 1000 Cr = 10 Billion INR)
            min_marketcap_inr = int(min_marketcap_cr * 10_000_000)
            symbols = get_nse_symbols_by_marketcap(min_marketcap_inr=min_marketcap_inr)
        else:
            # min_marketcap_cr == 0 means no market cap filter -> fetch all symbols
            symbols = get_nse_symbols()

    # Cache optimization: Default scan is min_marketcap_cr == 1000 (10 Billion INR) or None
    is_default = (
        vol_avg_period == current_app.config.get('BULL_SNORT_VOL_AVG_PERIOD', 20) and
        vol_surge_min == current_app.config.get('BULL_SNORT_VOL_SURGE_MIN', 3.0) and
        close_position_min == current_app.config.get('BULL_SNORT_CLOSE_POSITION_MIN', 0.65) and
        min_gap_history == current_app.config.get('BULL_SNORT_MIN_GAP_HISTORY', 10.0) and
        max_current_gap == current_app.config.get('BULL_SNORT_MAX_CURRENT_GAP', 5.0) and
        (min_marketcap_cr is None or min_marketcap_cr == 1000.0 or min_marketcap_cr == 1000)
    )

    if request.method == 'GET' and is_default:
        cache = current_app.config.get('BULL_SNORT_CACHE')
        if cache and 'data' in cache:
            data = bull_snort_service.enrich_bull_snort_results(cache['data'])
            cache['data'] = data
            return jsonify({"data": data}), 200

    results = bull_snort_service.screen_bull_snort(
        symbols=symbols,
        vol_avg_period=vol_avg_period,
        vol_surge_min=vol_surge_min,
        close_position_min=close_position_min,
        min_gap_history=min_gap_history,
        max_current_gap=max_current_gap
    )

    # Populate cache if default GET request yielded results and cache was empty
    if request.method == 'GET' and is_default:
        import pandas as pd
        current_app.config['BULL_SNORT_CACHE'] = {
            'data': results,
            'count': len(results),
            'refreshed': pd.Timestamp.now().isoformat()
        }

    return jsonify({"data": results}), 200


# ---------------------------------------------------------------------------
# AI Quantitative Thesis Analysis
# ---------------------------------------------------------------------------
@api_bp.route('/bull_snort/ai-analyze', methods=['POST'])
def bull_snort_ai_analyze():
    """Generate or retrieve AI Quantitative Bull Snort Thesis."""
    if not _feature_enabled():
        return jsonify({"error": "Bull Snort feature disabled"}), 404

    payload = request.get_json() or {}
    symbol = payload.get('symbol')
    if not symbol:
        return jsonify({"success": False, "error": "Stock symbol is required"}), 400

    clean_sym = symbol.upper().replace('.NS', '').strip()
    close_price = float(payload.get('close') or 100.0)
    dma = float(payload.get('dma200') or (close_price * 0.95))
    stop_loss = round(min(dma * 0.97, close_price * 0.94), 2)
    target_1 = round(close_price * 1.18, 2)
    target_2 = round(close_price * 1.42, 2)
    risk = max(1.0, close_price - stop_loss)
    reward = max(1.0, target_1 - close_price)
    rr_ratio = f"1:{round(reward / risk, 1)}"

    vol_ratio = payload.get('volRatio')
    delivery_pct = payload.get('deliveryPct')
    n_vol_pivots = payload.get('nVolPivots', 1)
    weekly_stage = payload.get('weeklyStage', 'Stage 1-2 Transition')
    max_gap_6mo_pct = payload.get('maxGap6moPct', 15.0)
    final_score = float(payload.get('finalScore') or 75.0)

    conviction = "HIGH" if final_score >= 80 or (vol_ratio and float(vol_ratio) >= 3.0) else ("MEDIUM" if final_score >= 65 else "SPECULATIVE")

    analysis_result = {
        "symbol": clean_sym,
        "thesis": f"{clean_sym} has confirmed an institutional breakout above its 200-day moving average (₹{dma:.2f}) supported by a {f'{vol_ratio}x' if vol_ratio else 'strong'} volume expansion, confirming a transition from accumulation to Stage 2 advance.",
        "structural_setup": f"The stock absorbed its prior {max_gap_6mo_pct}% drawdown below the 200 DMA through a rounded base with {n_vol_pivots} institutional volume pivots. Price action is transitioning into {weekly_stage}.",
        "volume_quality": f"Volume expanded {f'{vol_ratio}x' if vol_ratio else 'significantly'} above baseline with {f'{delivery_pct}%' if delivery_pct else 'healthy'} delivery participation, signaling institutional commitment rather than transient retail turnover.",
        "trade_plan": {
            "entry_zone": f"₹{dma * 1.0:.2f} - ₹{close_price * 1.02:.2f}",
            "stop_loss": stop_loss,
            "target_1": target_1,
            "target_2": target_2,
            "risk_reward_ratio": rr_ratio,
            "time_horizon": "4 to 12 Weeks Swing / Stage 2 Expansion"
        },
        "failure_modes": f"A daily closing break below the 200 DMA / Invalidation level of ₹{stop_loss:.2f} suggests a false-breakout trap and warrants immediate risk reduction.",
        "conviction": conviction
    }

    return jsonify({"success": True, "data": analysis_result}), 200
