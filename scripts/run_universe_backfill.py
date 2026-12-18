#!/usr/bin/env python3
"""
CLI Script to manually execute full universe backfills up to today.
Usage:
    python scripts/run_universe_backfill.py [--mktcap-filter] [--start-date YYYY-MM-DD] [--end-date YYYY-MM-DD]
"""
import sys
import os
import argparse
from datetime import datetime

# Add root directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from app import create_app
from app.api.v1.legacy_routes import run_historical_backfill

def main():
    parser = argparse.ArgumentParser(description="Run universe historical price backfill")
    parser.add_argument("--mktcap-filter", action="store_true", help="Filter universe by market cap >= 1,000 Cr")
    parser.add_argument("--start-date", type=str, default="2019-01-01", help="Start date (YYYY-MM-DD)")
    parser.add_argument("--end-date", type=str, default=None, help="End date (YYYY-MM-DD), default today")
    args = parser.parse_args()

    app = create_app()
    with app.app_context():
        end_date = args.end_date or datetime.now().strftime("%Y-%m-%d")
        print(f"Starting universe backfill from {args.start_date} to {end_date} (mktcap_filter={args.mktcap_filter})...")
        run_historical_backfill(symbols=None, start_date=args.start_date, end_date=end_date)
        print("Universe backfill completed successfully.")

if __name__ == "__main__":
    main()
