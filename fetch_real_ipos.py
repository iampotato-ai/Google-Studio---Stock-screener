import sys
import json
import sqlite3
sys.path.insert(0, '.')
from app.api.v1.legacy_routes import fetch_nse_past_issues, _IPO_MOCK_FALLBACK
from datetime import datetime, timedelta

raw = fetch_nse_past_issues()
cutoff = datetime.now() - timedelta(days=548)

res = []

if raw:
    for item in raw:
        listing_date_str = (item.get("listingDate") or item.get("listing_date") or item.get("Listing Date") or "").strip()
        if not listing_date_str: continue
        try:
            listing_date = datetime.strptime(listing_date_str, "%d-%b-%Y")
        except ValueError:
            continue
        
        if listing_date < cutoff: continue
        
        series = str(item.get("series") or "EQ").upper()
        exchange_raw = str(item.get("exchange") or "NSE").upper()
        security_type = str(item.get("securityType") or "").upper()
        
        if "SME" in series or "SME" in exchange_raw or "SME" in security_type:
            continue
            
        symbol = (item.get("symbol") or item.get("companyName") or item.get("Symbol") or "").strip()
        if not symbol: continue
        ticker = f"{symbol}.NS"
        
        issue_price_str = str(item.get("issuePrice") or "0").replace(",", "").replace("\u20b9", "").strip()
        try:
            issue_price = float(issue_price_str)
        except ValueError:
            issue_price = 0.0
            
        company_name = (item.get("companyName") or symbol).strip()
        
        res.append({
            "ticker": ticker,
            "companyName": company_name,
            "listingDate": listing_date.strftime("%Y-%m-%d"),
            "issuePrice": issue_price if issue_price > 0 else None,
            "exchange": "NSE",
            "sector": item.get("sector") or item.get("Sector") or "General"
        })
else:
    for row in _IPO_MOCK_FALLBACK:
        listing_date = datetime.strptime(row[2], "%Y-%m-%d")
        if listing_date < cutoff: continue
        res.append({
            "ticker": row[0],
            "companyName": row[1],
            "listingDate": row[2],
            "issuePrice": row[3] if row[3] > 0 else None,
            "exchange": row[6],
            "sector": row[7]
        })

print(json.dumps(res, indent=2))
