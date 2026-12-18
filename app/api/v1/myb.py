"""
Multiyear All-Time High Breakout API Routes
"""

from flask import request, jsonify
from . import api_bp
from app.services.myb_service import MultiYearBreakoutService


@api_bp.route('/myb/screen', methods=['GET'])
@api_bp.route('/multiyear-breakout', methods=['GET'])
def get_myb_screen():
    """Retrieve active multi-year breakout candidates."""
    try:
        min_years = request.args.get('min_base_years', default=3.0, type=float)
        results = MultiYearBreakoutService.get_all_breakouts(min_years=min_years)
        return jsonify({
            'success': True,
            'count': len(results),
            'data': results
        }), 200
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500
