from flask import jsonify, request
from . import api_bp
from app.services.fear_greed_service import fear_greed_service

@api_bp.route('/fear-greed-index', methods=['GET'])
def get_fear_greed_index():
    """Endpoint for retrieving the India Fear & Greed Index."""
    try:
        force_refresh = request.args.get('refresh', 'false').lower() in ['true', '1']
        data = fear_greed_service.compute_fear_greed_index(force_refresh=force_refresh)
        return jsonify(data), 200
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e),
            'score': 50,
            'label': 'Neutral',
            'sub_indicators': {
                'momentum': 50.0,
                'strength': 50.0,
                'breadth': 50.0,
                'volatility': 50.0,
                'ad_momentum': 50.0
            }
        }), 500
