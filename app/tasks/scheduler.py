"""
Background worker scheduler using APScheduler.
Smart Server-Start Refresh implementation.
"""
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger
import atexit
import logging
import os
import sqlite3
import time
from datetime import datetime, timezone, timedelta
from flask import Flask
from app.services.model_training_service import run_ep_model_training
from app.tasks.score_calculator import calculate_all_scores

logger = logging.getLogger(__name__)


def get_latest_expected_trading_date(now_ist: datetime) -> str:
    """Return YYYY-MM-DD for the last closed trading session in IST."""
    dt = now_ist
    # If today is weekday and time < 16:15 IST, expected session was previous trading day
    if dt.weekday() < 5:
        if (dt.hour < 16) or (dt.hour == 16 and dt.minute < 15):
            dt = dt - timedelta(days=1)
    
    # If dt lands on Saturday (5) or Sunday (6), roll back to Friday
    while dt.weekday() >= 5:
        dt = dt - timedelta(days=1)
        
    return dt.strftime("%Y-%m-%d")


def init_scheduler(app: Flask):
    """Initialize the background scheduler with smart server-start refresh."""
    # Check if we are running in testing environment
    if app.config.get('TESTING', False) or os.environ.get('PYTEST_CURRENT_TEST'):
        logger.info("Background tasks are disabled during testing")
        return None

    # Check if background tasks are enabled via feature flag (read from Flask config)
    if not app.config.get('ENABLE_BACKGROUND_TASKS', True):
        logger.info("Background tasks are disabled via feature flag")
        return None

    # Prevent double initialization in Flask debug mode
    if app.debug and os.environ.get('WERKZEUG_RUN_MAIN') != 'true':
        # We are in the Flask reloader process, skip initialization
        logger.debug("Scheduler not initialized in reloader process")
        return None

    scheduler = BackgroundScheduler()
    now_dt = datetime.now()

    # 1. EP refresh job - runs every 30 minutes, starts 5 min after server boot
    scheduler.add_job(
        func=refresh_ep_task,
        trigger=IntervalTrigger(minutes=30, start_date=now_dt + timedelta(minutes=5)),
        id='ep_refresh_job',
        name='Refresh EP screener data every 30 minutes',
        replace_existing=True,
        args=[app]
    )

    # 2. IPO refresh job - runs every hour
    scheduler.add_job(
        func=refresh_ipo_task,
        trigger=IntervalTrigger(hours=1),
        id='ipo_refresh_job',
        name='Refresh IPO data every hour',
        replace_existing=True,
        args=[app]
    )

    # 2b. India Fear & Greed Index job - runs every 15 minutes
    scheduler.add_job(
        func=refresh_fear_greed_task,
        trigger=IntervalTrigger(minutes=15),
        id='fear_greed_refresh_job',
        name='Refresh India Fear & Greed Index every 15 minutes',
        replace_existing=True,
        args=[app]
    )

    # 3. Market Intelligence news/filings ingestion job - runs every hour
    scheduler.add_job(
        func=ingest_market_intelligence_task,
        trigger=IntervalTrigger(hours=1),
        id='mi_ingest_job',
        name='Ingest market intelligence news & filings every hour',
        replace_existing=True,
        args=[app]
    )

    # 4. Stage Analysis job - runs every 60 min, with immediate startup run
    scheduler.add_job(
        func=_run_stage_analysis_job,
        trigger=IntervalTrigger(minutes=60, next_run_time=now_dt),
        id='stage_analysis_interval',
        name='Recalculate SMAs and Weinstein stage classifications',
        replace_existing=True,
        args=[app]
    )

    # 5. Daily Universe price bars refresh at 16:15 IST
    scheduler.add_job(
        func=refresh_daily_bars_universe,
        trigger='cron',
        hour=16,
        minute=15,
        timezone='Asia/Kolkata',
        id='daily_bars_universe_refresh',
        name='Daily universe EOD price bars refresh',
        replace_existing=True,
        args=[app]
    )

    # 6. Daily Bull Snort refresh at 16:35 IST
    scheduler.add_job(
        func=refresh_bull_snort,
        trigger='cron',
        hour=16,
        minute=35,
        timezone='Asia/Kolkata',
        id='bull_snort_refresh_eod',
        name='Daily Bull Snort screener refresh',
        replace_existing=True,
        args=[app]
    )

    # 7. Daily Momentum Confidence Score calculation at 16:30 IST
    scheduler.add_job(
        func=calculate_all_scores,
        trigger='cron',
        hour=app.config.get('DAILY_SCORE_HOUR', 16),
        minute=app.config.get('DAILY_SCORE_MINUTE', 30),
        timezone='Asia/Kolkata',
        id='daily_momentum_score_job',
        name='Daily Momentum Confidence Score calculation',
        replace_existing=True,
        args=[app]
    )

    # 8. Market Cap Cache refresh daily at 03:00 IST
    if app.config.get('ENABLE_MARKET_CAP_CACHE', True):
        scheduler.add_job(
            func=refresh_market_cap_cache,
            trigger='cron',
            hour=app.config.get('MARKET_CAP_REFRESH_HOUR', 3),
            minute=0,
            timezone='Asia/Kolkata',
            id='startup_market_cap_warmup',
            name='Daily market cap cache refresh',
            replace_existing=True,
            args=[app]
        )

    # 9. EP Model Training job (if enabled)
    if app.config.get('EP_MODEL_TRAINING_ENABLED', False):
        scheduler.add_job(
            func=run_ep_model_training,
            trigger='cron',
            hour=app.config.get('EP_MODEL_TRAIN_HOUR', 16),
            minute=app.config.get('EP_MODEL_TRAIN_MINUTE', 0),
            timezone='Asia/Kolkata',
            id='ep_model_training',
            name='Daily EP scoring model training',
            replace_existing=True,
            args=[app]
        )

    # --- Smart Server-Start One-Shot Warm-Up Sequence ---

    # T+10s: IPO metrics cache warm-up
    scheduler.add_job(
        func=startup_ipo_cache_warmup,
        trigger='date',
        run_date=now_dt + timedelta(seconds=10),
        id='startup_ipo_warmup',
        name='One-shot IPO metrics cache warm-up on server start',
        replace_existing=True,
        args=[app]
    )

    # T+15s: Universe Daily Bars & Bull Snort warm-up
    scheduler.add_job(
        func=startup_universe_bars_and_bull_snort_warmup,
        trigger='date',
        run_date=now_dt + timedelta(seconds=15),
        id='startup_universe_bars_bull_snort_warmup',
        name='One-shot Universe Bars & Bull Snort warm-up on server start',
        replace_existing=True,
        args=[app]
    )

    # T+20s: Daily Momentum Confidence Score warm-up
    scheduler.add_job(
        func=startup_momentum_score_warmup,
        trigger='date',
        run_date=now_dt + timedelta(seconds=20),
        id='startup_momentum_score_warmup',
        name='One-shot Momentum Confidence Score warm-up on server start',
        replace_existing=True,
        args=[app]
    )

    # T+30s: Market Cap Cache warm-up
    scheduler.add_job(
        func=startup_market_cap_warmup,
        trigger='date',
        run_date=now_dt + timedelta(seconds=30),
        id='startup_market_cap_warmup_oneshot',
        name='One-shot Market Cap Cache warm-up on server start',
        replace_existing=True,
        args=[app]
    )

    # Start the scheduler
    scheduler.start()
    logger.info("Background scheduler started with Smart Server-Start Refresh enabled")

    # Shut down the scheduler when exiting the app
    atexit.register(lambda: scheduler.shutdown())

    # Store scheduler on app for potential future access
    app.scheduler = scheduler

    return scheduler


def refresh_ep_task(app: Flask):
    """Background task to refresh EP screener data."""
    try:
        with app.app_context():
            from app import refresh_ep_screener
            refresh_ep_screener()
            logger.info("EP refresh task completed successfully")
    except Exception as e:
        logger.error(f"Error in background EP refresh task: {e}")


def refresh_ipo_task(app: Flask):
    """Background task to refresh IPO data."""
    try:
        with app.app_context():
            from app.services.ipo_service import ipo_service
            ipo_service.refresh_ipo_metrics()
            logger.info("IPO refresh task completed successfully")
    except Exception as e:
        logger.error(f"Error in background IPO refresh task: {e}")


def refresh_fear_greed_task(app: Flask):
    """Background task to refresh India Fear & Greed Index."""
    try:
        with app.app_context():
            from app.services.fear_greed_service import fear_greed_service
            fear_greed_service.compute_fear_greed_index(force_refresh=True)
            logger.info("Fear & Greed Index refresh task completed successfully")
    except Exception as e:
        logger.error(f"Error in background Fear & Greed refresh task: {e}")


def startup_ipo_cache_warmup(app: Flask):
    """One-shot startup job: fill any IPO listings missing from the metrics cache."""
    try:
        with app.app_context():
            db_path = app.config.get('DATABASE', 'scan_history.db')
            conn = sqlite3.connect(db_path)
            c = conn.cursor()
            c.execute(
                "SELECT COUNT(*) FROM ipo_listings "
                "WHERE ticker NOT IN (SELECT ticker FROM ipo_metrics_cache)"
            )
            missing_cnt = c.fetchone()[0]
            conn.close()
            if missing_cnt > 0:
                logger.info(
                    f"Startup warm-up: IPO metrics cache is missing {missing_cnt} entries. "
                    "Refreshing..."
                )
                from app import refresh_ipo_metrics
                refresh_ipo_metrics()
                logger.info("Startup IPO cache warm-up complete.")
            else:
                logger.info("Startup IPO cache warm-up: all entries present. Skipping.")
    except Exception as e:
        logger.error(f"Error in startup IPO cache warm-up: {e}")


def refresh_daily_bars_universe(app: Flask):
    """Sync EOD price bars for all universe stocks (market cap >= ₹1,000 Cr)."""
    try:
        with app.app_context():
            logger.info("Starting universe daily bars refresh...")
            from app.api.v1.legacy_routes import run_historical_backfill
            today_str = datetime.now().strftime("%Y-%m-%d")
            five_days_ago = (datetime.now() - timedelta(days=5)).strftime("%Y-%m-%d")
            run_historical_backfill(symbols=None, start_date=five_days_ago, end_date=today_str)
            logger.info("Universe daily bars refresh completed successfully.")
    except Exception as e:
        logger.error(f"Error in universe daily bars refresh task: {e}")


def refresh_bull_snort(app: Flask):
    """Background task to run Bull Snort screening and cache results."""
    try:
        with app.app_context():
            from app.database import get_nse_symbols_by_marketcap
            from app.services.bull_snort_service import screen_bull_snort
            import pandas as pd
            # Run only on stocks with Market cap >= 10 Billion INR (10,000,000,000 INR = 1,000 Cr)
            symbols = get_nse_symbols_by_marketcap(min_marketcap_inr=10_000_000_000)
            results = screen_bull_snort(
                symbols,
                vol_avg_period=app.config.get('BULL_SNORT_VOL_AVG_PERIOD', 20),
                vol_surge_min=app.config.get('BULL_SNORT_VOL_SURGE_MIN', 3.0),
                close_position_min=app.config.get('BULL_SNORT_CLOSE_POSITION_MIN', 0.65),
                min_gap_history=app.config.get('BULL_SNORT_MIN_GAP_HISTORY', 10.0),
                max_current_gap=app.config.get('BULL_SNORT_MAX_CURRENT_GAP', 5.0)
            )
            app.config['BULL_SNORT_CACHE'] = {
                'data': results,
                'count': len(results),
                'refreshed': pd.Timestamp.now().isoformat()
            }
            logger.info(f"Bull Snort background screen completed: {len(results)} signals found")
    except Exception as e:
        logger.error(f"Error in background Bull Snort refresh task: {e}")


def startup_bull_snort_warmup(app: Flask):
    """One-shot startup job: refresh Bull Snort cache if stale or missing."""
    try:
        ist = timezone(timedelta(hours=5, minutes=30))
        now_ist = datetime.now(ist)
        expected_date = get_latest_expected_trading_date(now_ist)

        with app.app_context():
            cache = app.config.get('BULL_SNORT_CACHE')
            refreshed_date = None
            if cache and isinstance(cache, dict) and cache.get('refreshed'):
                refreshed_date = str(cache['refreshed'])[:10]

            if not refreshed_date or refreshed_date < expected_date:
                logger.info(
                    f"Startup warm-up: Bull Snort cache stale or missing "
                    f"(expected {expected_date}, cache date {refreshed_date}). Refreshing..."
                )
                refresh_bull_snort(app)
                logger.info("Startup Bull Snort warm-up complete.")
            else:
                logger.info(f"Startup Bull Snort cache up-to-date ({refreshed_date}). Skipping.")
    except Exception as e:
        logger.error(f"Error in startup Bull Snort warm-up: {e}")


def startup_universe_bars_and_bull_snort_warmup(app: Flask):
    """Combined startup warm-up for universe daily bars and Bull Snort."""
    try:
        ist = timezone(timedelta(hours=5, minutes=30))
        now_ist = datetime.now(ist)
        expected_date = get_latest_expected_trading_date(now_ist)

        with app.app_context():
            db_path = app.config.get('DATABASE', 'scan_history.db')
            conn = sqlite3.connect(db_path)
            c = conn.cursor()
            c.execute("SELECT MAX(trade_date) FROM daily_bars")
            row = c.fetchone()
            max_date = row[0] if row and row[0] else None
            conn.close()

            if not max_date or max_date < expected_date:
                logger.info(
                    f"Startup warm-up: daily_bars universe missing latest session data "
                    f"(expected {expected_date}, max in DB is {max_date}). Refreshing universe..."
                )
                refresh_daily_bars_universe(app)
                logger.info("Startup universe daily bars refresh complete.")
            else:
                logger.info(f"Startup universe daily bars up-to-date (max date: {max_date}). Skipping.")

            # Run Bull Snort warm-up immediately after
            startup_bull_snort_warmup(app)
    except Exception as e:
        logger.error(f"Error in startup universe bars & Bull Snort warm-up: {e}")


def startup_momentum_score_warmup(app: Flask):
    """One-shot startup job: calculate daily momentum confidence scores if missing for latest session."""
    try:
        ist = timezone(timedelta(hours=5, minutes=30))
        now_ist = datetime.now(ist)
        expected_date = get_latest_expected_trading_date(now_ist)

        with app.app_context():
            db_path = app.config.get('DATABASE', 'scan_history.db')
            conn = sqlite3.connect(db_path)
            c = conn.cursor()
            c.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='momentum_scores'")
            has_table = c.fetchone()[0] > 0
            cnt = 0
            if has_table:
                c.execute(
                    "SELECT COUNT(*) FROM momentum_scores WHERE date(created_at) = ? OR trade_date = ?",
                    (expected_date, expected_date)
                )
                cnt = c.fetchone()[0]
            conn.close()

            if cnt == 0:
                logger.info(
                    f"Startup warm-up: Momentum confidence scores missing for expected date {expected_date}. Calculating..."
                )
                calculate_all_scores(app, force=True)
                logger.info("Startup momentum confidence score calculation complete.")
            else:
                logger.info(f"Startup momentum scores present for {expected_date} ({cnt} rows). Skipping.")
    except Exception as e:
        logger.error(f"Error in startup momentum score warm-up: {e}")


def refresh_market_cap_cache(app: Flask):
    """Background task to refresh market cap cache for NSE symbols via TradingView."""
    try:
        with app.app_context():
            from app.database import execute_query
            import requests

            logger.info("Starting market cap cache refresh via TradingView...")
            payload = {
                "filter": [
                    {"left": "exchange", "operation": "equal", "right": "NSE"}
                ],
                "options": {"lang": "en"},
                "symbols": {"query": {"types": []}, "tickers": []},
                "columns": ["name", "market_cap_basic"],
                "sort": {"sortBy": "market_cap_basic", "sortOrder": "desc"},
                "range": [0, 5000]
            }
            headers = {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                "Referer": "https://www.tradingview.com/"
            }
            resp = requests.post("https://scanner.tradingview.com/india/scan", json=payload, headers=headers, timeout=15)
            if resp.status_code == 200:
                raw_stocks = resp.json().get("data", [])
                logger.info(f"Fetched market cap for {len(raw_stocks)} symbols from TradingView")
                execute_query("DELETE FROM market_cap_cache", commit=True)
                inserted = 0
                for item in raw_stocks:
                    raw_s = item.get("s", "")
                    sym = raw_s.split(":")[-1].upper() if ":" in raw_s else raw_s.upper()
                    d = item.get("d", [])
                    if sym and len(d) >= 2 and d[1] is not None:
                        mkt_cap_inr = int(float(d[1]))
                        execute_query(
                            "INSERT OR REPLACE INTO market_cap_cache (ticker, market_cap_inr, fetched_at) VALUES (?, ?, datetime('now'))",
                            (sym, mkt_cap_inr),
                            commit=False
                        )
                        inserted += 1
                execute_query("SELECT 1", commit=True)
                logger.info(f"Market cap cache refresh completed. Inserted/updated {inserted} symbols.")
            else:
                logger.warning(f"TradingView scan returned status {resp.status_code}")
    except Exception as e:
        logger.error(f"Error in background market cap refresh task: {e}")


def startup_market_cap_warmup(app: Flask):
    """One-shot startup job: seed market cap cache if completely empty."""
    try:
        with app.app_context():
            db_path = app.config.get('DATABASE', 'scan_history.db')
            conn = sqlite3.connect(db_path)
            c = conn.cursor()
            c.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='market_cap_cache'")
            has_table = c.fetchone()[0] > 0
            cnt = 0
            if has_table:
                c.execute("SELECT COUNT(*) FROM market_cap_cache")
                cnt = c.fetchone()[0]
            conn.close()

            if cnt < 500:
                logger.info(f"Startup warm-up: market_cap_cache has only {cnt} rows. Running refresh...")
                refresh_market_cap_cache(app)
                logger.info("Startup market cap cache warm-up complete.")
            else:
                logger.info(f"Startup market cap cache populated ({cnt} rows). Skipping.")
    except Exception as e:
        logger.error(f"Error in startup market cap warm-up: {e}")


def _run_stage_analysis_job(app: Flask):
    """Background task to recalculate 21d/50d SMAs and Weinstein stage classifications."""
    try:
        with app.app_context():
            logger.info("Starting Stage Analysis job...")
            from app.services.screener_service import screener_service
            screener_service.get_scan_results(limit=300, live=True)
            logger.info("Stage Analysis job completed successfully.")
    except Exception as e:
        logger.error(f"Error in Stage Analysis job: {e}")


def ingest_market_intelligence_task(app: Flask):
    """Background task to ingest news and filings for priority watchlist tickers."""
    try:
        with app.app_context():
            logger.info("Starting Market Intelligence news & filings ingestion...")
            from app.services.news_service import news_service
            from app.database import get_nse_symbols
            symbols = get_nse_symbols()[:20]
            for sym in symbols:
                clean_sym = sym.get('ticker', str(sym)).replace('.NS', '').replace('NSE:', '') if isinstance(sym, dict) else str(sym).replace('.NS', '').replace('NSE:', '')
                if clean_sym:
                    news_service.get_news_for_symbol(clean_sym)
            logger.info("Market Intelligence ingestion completed successfully.")
    except Exception as e:
        logger.error(f"Error in Market Intelligence ingestion task: {e}")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    print("Scheduler module - initializes background jobs when integrated with Flask app")
