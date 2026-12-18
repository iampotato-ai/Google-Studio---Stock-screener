import sys
import json
import sqlite3
import datetime

# We will just run their seed_ipo_listings() but redirect to JSON or stdout?
# Wait, they already run seed_ipo_listings() when legacy_routes is imported!
# And it saves to scan_history.db (SQLite).
# I can just read from scan_history.db and output JSON!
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
print(json.dumps(res))
conn.close()
