"""
Episodic Pivot (EP) API endpoints.
"""
import os
import json
import requests
from datetime import datetime, timedelta
from flask import request, jsonify, current_app
from . import api_bp
from app.services.ep_service import ep_service


@api_bp.route('/ep/today', methods=['GET'])
def get_ep_today():
    """
    Get latest EP features with optional filtering and pagination.
    Query parameters:
    - ep_type: filter by EP type (all, Growth EP, Turnaround EP, Story EP, Volume EP)
    - confidence: filter by confidence (all, HIGH, MEDIUM, LOW)
    - min_score: minimum score filter (default: 0.55)
    - min_mktcap: minimum market cap in Crores
    - max_mktcap: maximum market cap in Crores
    - exchange: filter by exchange (all, NSE, BSE)
    - limit: limit count for pagination
    - offset: offset count for pagination
    """
    ep_type = request.args.get('ep_type', 'all').strip()
    confidence = request.args.get('confidence', 'all').strip()
    min_score_raw = request.args.get('min_score', '').strip()
    min_score = float(min_score_raw) if min_score_raw else 0.55
    min_mktcap_raw = request.args.get('min_mktcap', '').strip()
    min_mktcap = float(min_mktcap_raw) if min_mktcap_raw else 0.0
    max_mktcap_raw = request.args.get('max_mktcap', '').strip()
    max_mktcap = float(max_mktcap_raw) if max_mktcap_raw else 999999.0
    exchange = request.args.get('exchange', 'all').strip()
    
    limit = request.args.get('limit', '').strip()
    offset = request.args.get('offset', '').strip()
    
    try:
        res = ep_service.get_ep_today(
            ep_type=ep_type,
            confidence=confidence,
            min_score=min_score,
            min_mktcap=min_mktcap,
            max_mktcap=max_mktcap,
            exchange=exchange,
            limit=int(limit) if limit.isdigit() else None,
            offset=int(offset) if offset.isdigit() else None
        )
        return jsonify(
            listings=res["listings"],
            total=res["total"],
            summary=res["summary"],
            latest_date=res["latest_date"]
        )
    except Exception as e:
        current_app.logger.error(f"Error getting EP today listings: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/sugar-babies', methods=['GET'])
def get_ep_sugar_babies():
    """Get active sugar babies listings."""
    try:
        babies = ep_service.get_ep_sugar_babies()
        return jsonify(sugar_babies=babies)
    except Exception as e:
        current_app.logger.error(f"Error getting EP sugar babies: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/sugar-babies', methods=['POST'])
def add_to_sugar_babies():
    """Add a ticker to active sugar babies list."""
    if not request.is_json:
        # Support both JSON and form data parameters
        data = request.form or {}
    else:
        data = request.get_json() or {}
        
    symbol = data.get("symbol", "").upper().strip()
    if not symbol:
        return jsonify(error="Symbol is required"), 400
    exchange = data.get("exchange", "NSE").upper().strip()
    notes = data.get("notes", "")
    is_active = int(data.get("is_active", 1))

    try:
        ep_service.add_to_sugar_babies(symbol, exchange, notes, is_active)
        status_text = "added to" if is_active else "removed from"
        return jsonify(success=True, message=f"Symbol {status_text} Sugar Babies")
    except Exception as e:
        current_app.logger.error(f"Error adding to EP sugar babies: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/<symbol>/detail', methods=['GET'])
def get_ep_detail(symbol):
    """Get detailed information for a specific symbol."""
    try:
        detail = ep_service.get_ep_detail(symbol)
        return jsonify(detail)
    except ValueError as e:
        return jsonify(error=str(e)), 404
    except Exception as e:
        current_app.logger.error(f"Error getting EP detail for {symbol}: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/themes', methods=['GET'])
def get_ep_themes():
    """Get EP theme groupings."""
    types_param = request.args.get("types", "").strip()
    try:
        themes = ep_service.get_ep_themes(types_param)
        return jsonify(themes=themes)
    except Exception as e:
        current_app.logger.error(f"Error getting EP themes: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/sector-rotation', methods=['GET'])
def get_ep_sector_rotation():
    """Get sector rotation details blended with watchlist counts."""
    try:
        rotation = ep_service.get_ep_sector_rotation()
        return jsonify(rotation=rotation)
    except Exception as e:
        current_app.logger.error(f"Error getting EP sector rotation: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/refresh', methods=['POST'])
def api_refresh_ep():
    """Trigger background EP features refresh."""
    try:
        started = ep_service.refresh_ep_screener()
        if started:
            return jsonify(success=True, message="Background EP refresh started.")
        else:
            return jsonify(success=True, message="Background EP refresh is already in progress or cooldown active.")
    except Exception as e:
        current_app.logger.error(f"Error triggering EP refresh: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/refresh/status', methods=['GET'])
def api_refresh_ep_status():
    """Get EP features refresh status (running or not)."""
    try:
        is_running = ep_service.ep_refresh_lock.locked()
        return jsonify(running=is_running)
    except Exception as e:
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/backtest/prepare', methods=['POST'])
def api_prep_backtest():
    """Trigger historical backfill for backtest data preparation."""
    data = request.get_json() or {}
    start_date = data.get("start_date", "2019-01-01").strip()
    end_date = data.get("end_date", "2025-12-31").strip()
    symbols_param = data.get("symbols", "").strip()

    try:
        started = ep_service.prep_backtest(start_date, end_date, symbols_param)
        if started:
            return jsonify(success=True, message="Background preparation started.")
        else:
            return jsonify(error="Preparation is already running."), 400
    except Exception as e:
        current_app.logger.error(f"Error starting backtest preparation: {e}")
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/backtest/prep_status', methods=['GET'])
def api_prep_backtest_status():
    """Get status of background backtest preparation."""
    try:
        with ep_service.ep_backtest_prep_lock:
            return jsonify(ep_service.ep_backtest_prep_status)
    except Exception as e:
        return jsonify(error=str(e)), 500


@api_bp.route('/ep/backtest', methods=['POST'])
def api_ep_backtest():
    """Run EP strategy backtest simulation."""
    try:
        from app.api.v1.legacy_routes import api_ep_backtest as legacy_backtest
        return legacy_backtest()
    except Exception as e:
        current_app.logger.error(f"Error running EP backtest: {e}")
        return jsonify(error=str(e)), 500


_symbol_sector_cache = {}

def get_symbol_sector_map():
    global _symbol_sector_cache
    if _symbol_sector_cache:
        return _symbol_sector_cache
    
    # Try loading from a cache file first to avoid calling TV every time
    cache_paths = [
        os.path.join(os.path.dirname(__file__), 'symbol_sector_cache.json'),
        os.path.join(os.getcwd(), 'symbol_sector_cache.json'),
        os.path.abspath('symbol_sector_cache.json')
    ]
    for cache_path in cache_paths:
        if os.path.exists(cache_path):
            try:
                with open(cache_path, 'r', encoding='utf-8') as f:
                    _symbol_sector_cache = json.load(f)
                    return _symbol_sector_cache
            except Exception:
                pass
            
    # If not cached, fetch from TradingView (like in scan_stocks)
    try:
        url = "https://scanner.tradingview.com/india/scan"
        payload = {
            "filter": [
                {"left": "exchange", "operation": "equal", "right": "NSE"}
            ],
            "options": {"lang": "en"},
            "symbols": {"query": {"types": []}, "tickers": []},
            "columns": ["name", "sector"],
            "sort": {"sortBy": "market_cap_basic", "sortOrder": "desc"},
            "range": [0, 5000]
        }
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Referer": "https://www.tradingview.com/"
        }
        response = requests.post(url, json=payload, headers=headers, timeout=10)
        if response.status_code == 200:
            data = response.json().get("data", [])
            for item in data:
                d = item.get("d", [])
                if len(d) >= 2:
                    sym = item.get("s", "").replace("NSE:", "").replace("BSE:", "").strip()
                    sector = d[1] or "Unknown"
                    _symbol_sector_cache[sym] = sector
            
            # Save cache to file
            try:
                with open(cache_path, 'w', encoding='utf-8') as f:
                    json.dump(_symbol_sector_cache, f)
            except Exception:
                pass
    except Exception as e:
        current_app.logger.error(f"Error fetching sectors from TradingView: {e}")
        
    return _symbol_sector_cache


@api_bp.route('/ep/leaders', methods=['GET'])
def get_ep_leaders():
    """
    Get EP leaders aggregated stats with sector and timeframe filters.
    """
    timeframe = request.args.get('timeframe', 'all').strip().lower()
    sector_filter = request.args.get('sector', 'all').strip()
    
    # Calculate cutoff date
    today = datetime.utcnow().date()
    cutoff_date = None
    if timeframe == '1y':
        cutoff_date = today - timedelta(days=365)
    elif timeframe == '3y':
        cutoff_date = today - timedelta(days=3 * 365)
    elif timeframe == '5y':
        cutoff_date = today - timedelta(days=5 * 365)
        
    try:
        # Load ep_leaders_report.json
        workspace_root = os.path.dirname(current_app.root_path)
        report_path = os.path.join(workspace_root, 'ep_leaders_report.json')
        
        if not os.path.exists(report_path):
            return jsonify(leaders=[], sectors=[], error="EP leaders report not found. Please run the analysis script first."), 404
            
        with open(report_path, 'r', encoding='utf-8') as f:
            raw_leaders = json.load(f)
            
        sector_map = get_symbol_sector_map()
        
        processed_leaders = []
        unique_sectors = set()
        
        for leader in raw_leaders:
            symbol = leader.get("symbol", "").strip().upper()
            sector = sector_map.get(symbol, "Unknown")
            
            # Keep unique sectors of all stocks in the universe
            unique_sectors.add(sector)
            
            # If we have an active sector filter, skip mismatched sectors
            if sector_filter != 'all' and sector != sector_filter:
                continue
                
            # Filter events by date if timeframe is specified
            events = leader.get("events", [])
            if cutoff_date:
                filtered_events = []
                for ev in events:
                    ev_date_str = ev.get("date", "")
                    try:
                        ev_date = datetime.strptime(ev_date_str, "%Y-%m-%d").date()
                        if ev_date >= cutoff_date:
                            filtered_events.append(ev)
                    except ValueError:
                        # Fallback: if parsing fails, keep the event
                        filtered_events.append(ev)
            else:
                filtered_events = events
                
            # If no events left in this timeframe, skip
            if not filtered_events:
                continue
                
            # Recalculate statistics for this timeframe
            ep_count = len(filtered_events)
            returns = [ev.get("returnPct", 0.0) for ev in filtered_events]
            avg_return = sum(returns) / ep_count if ep_count > 0 else 0.0
            max_return = max(returns) if ep_count > 0 else 0.0
            win_count = sum(1 for r in returns if r > 0)
            win_rate = (win_count / ep_count) * 100 if ep_count > 0 else 0.0
            avg_ep_score = sum(ev.get("epScore", 0.0) for ev in filtered_events) / ep_count if ep_count > 0 else 0.0
            
            processed_leaders.append({
                "symbol": symbol,
                "sector": sector,
                "epCount": ep_count,
                "avgReturnPct": avg_return,
                "maxReturnPct": max_return,
                "winRatePct": win_rate,
                "avgEpScore": avg_ep_score,
                "events": filtered_events
            })
            
        # Sort by avgReturnPct descending
        processed_leaders.sort(key=lambda x: x["avgReturnPct"], reverse=True)
        
        return jsonify(
            leaders=processed_leaders,
            sectors=sorted(list(unique_sectors))
        )
        
    except Exception as e:
        current_app.logger.error(f"Error in /ep/leaders endpoint: {e}")
        return jsonify(error=str(e)), 500
