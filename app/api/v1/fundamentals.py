"""
API endpoints for Fundamental Data from Screener.in
"""

from flask import jsonify, request
from app.api.v1 import api_bp
from app.services.screener_in_service import (
    get_company_fundamentals,
    get_company_ratios,
    get_quarterly_results,
    get_shareholding_pattern,
    get_company_pros_cons
)


@api_bp.route('/fundamentals/<string:symbol>', methods=['GET'])
def get_fundamentals(symbol: str):
    """
    Get full company fundamentals (overview, ratios, quarterly results, shareholding, pros/cons).

    Args:
        symbol: Stock ticker (e.g., 'RELIANCE', 'TATASTEEL')

    Query Parameters:
        refresh: Set to 'true' or '1' to bypass cache and fetch fresh data.
    """
    try:
        force = request.args.get('refresh', '').lower() in ('true', '1', 'yes') or \
                request.args.get('force', '').lower() in ('true', '1', 'yes')
        data = get_company_fundamentals(symbol, force_refresh=force)

        if "error" in data and not data.get("ratios") and not data.get("quarters"):
            return jsonify({
                "success": False,
                "symbol": symbol.upper(),
                "error": data.get("error", "Failed to fetch fundamentals")
            }), 404

        return jsonify({
            "success": True,
            "symbol": symbol.upper(),
            "data": data
        }), 200
    except Exception as e:
        return jsonify({
            "success": False,
            "symbol": symbol.upper(),
            "error": str(e)
        }), 500


@api_bp.route('/fundamentals/<string:symbol>/ratios', methods=['GET'])
def get_fundamentals_ratios(symbol: str):
    """Get key valuation and profitability ratios for a stock."""
    try:
        ratios = get_company_ratios(symbol)
        return jsonify({
            "success": True,
            "symbol": symbol.upper(),
            "data": ratios
        }), 200
    except Exception as e:
        return jsonify({
            "success": False,
            "symbol": symbol.upper(),
            "error": str(e)
        }), 500


@api_bp.route('/fundamentals/<string:symbol>/quarters', methods=['GET'])
def get_fundamentals_quarters(symbol: str):
    """Get historical quarterly results with calculated YoY/QoQ growth for a stock."""
    try:
        quarters = get_quarterly_results(symbol)
        return jsonify({
            "success": True,
            "symbol": symbol.upper(),
            "data": quarters
        }), 200
    except Exception as e:
        return jsonify({
            "success": False,
            "symbol": symbol.upper(),
            "error": str(e)
        }), 500


@api_bp.route('/fundamentals/<string:symbol>/shareholding', methods=['GET'])
def get_fundamentals_shareholding(symbol: str):
    """Get quarterly shareholding pattern and institutional accumulation trends."""
    try:
        shareholding = get_shareholding_pattern(symbol)
        return jsonify({
            "success": True,
            "symbol": symbol.upper(),
            "data": shareholding
        }), 200
    except Exception as e:
        return jsonify({
            "success": False,
            "symbol": symbol.upper(),
            "error": str(e)
        }), 500


@api_bp.route('/fundamentals/<string:symbol>/red-flags', methods=['GET'])
@api_bp.route('/fundamentals/<string:symbol>/pros-cons', methods=['GET'])
def get_fundamentals_pros_cons(symbol: str):
    """Get qualitative Pros & Cons and risk flags for a stock."""
    try:
        pros_cons = get_company_pros_cons(symbol)
        return jsonify({
            "success": True,
            "symbol": symbol.upper(),
            "data": pros_cons
        }), 200
    except Exception as e:
        return jsonify({
            "success": False,
            "symbol": symbol.upper(),
            "error": str(e)
        }), 500
