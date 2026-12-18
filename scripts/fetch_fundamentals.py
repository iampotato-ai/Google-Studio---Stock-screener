"""
CLI script to fetch and output Screener.in fundamental data as JSON.
Called by Express server or CLI tooling.
"""

import sys
import os
import json

# Add project root to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from app.services.screener_in_service import (
    get_company_fundamentals,
    get_company_ratios,
    get_quarterly_results,
    get_shareholding_pattern,
    get_company_pros_cons
)


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"success": False, "error": "Symbol argument required"}))
        return

    symbol = sys.argv[1].strip().upper()
    force_refresh = "--refresh" in sys.argv or "--force" in sys.argv
    section = None

    for arg in sys.argv[2:]:
        if not arg.startswith("--"):
            section = arg.lower()

    try:
        if section == "ratios":
            data = get_company_ratios(symbol)
            print(json.dumps({"success": True, "symbol": symbol, "data": data}))
        elif section == "quarters":
            data = get_quarterly_results(symbol)
            print(json.dumps({"success": True, "symbol": symbol, "data": data}))
        elif section == "shareholding":
            data = get_shareholding_pattern(symbol)
            print(json.dumps({"success": True, "symbol": symbol, "data": data}))
        elif section in ("red-flags", "pros-cons"):
            data = get_company_pros_cons(symbol)
            print(json.dumps({"success": True, "symbol": symbol, "data": data}))
        else:
            data = get_company_fundamentals(symbol, force_refresh=force_refresh)
            if "error" in data and not data.get("ratios") and not data.get("quarters"):
                print(json.dumps({"success": False, "symbol": symbol, "error": data["error"]}))
            else:
                print(json.dumps({"success": True, "symbol": symbol, "data": data}))
    except Exception as e:
        print(json.dumps({"success": False, "symbol": symbol, "error": str(e)}))


if __name__ == "__main__":
    main()
