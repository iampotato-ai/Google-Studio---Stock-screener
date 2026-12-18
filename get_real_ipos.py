import sys
import json
import sqlite3
sys.path.insert(0, '.')

# Mock flask imports so it doesn't fail
import sys
from unittest.mock import MagicMock
sys.modules['flask'] = MagicMock()

# Now import
from app.api.v1.legacy_routes import seed_ipo_listings

# Seed SQLite DB
seed_ipo_listings()

conn = sqlite3.connect('scan_history.db')
c = conn.cursor()
c.execute("SELECT ticker, company_name, listing_date, issue_price, exchange, sector FROM ipo_listings")
rows = c.fetchall()
res = []
for r in rows:
    res.append({
        "ticker": r[0],
        "companyName": r[1],
        "listingDate": r[2],
        "issuePrice": float(r[3]) if r[3] else None,
        "exchange": r[4],
        "sector": r[5]
    })
conn.close()

with open('ipo_seed.json', 'w') as f:
    json.dump(res, f, indent=2)

print("Saved", len(res), "IPOs to ipo_seed.json")
