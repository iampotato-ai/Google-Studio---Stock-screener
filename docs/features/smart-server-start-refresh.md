# Feature Specification: Smart Server-Start Refresh

## 1. Executive Summary
Smart Server-Start Refresh is an intelligent background synchronization mechanism built into MomentumScan's APScheduler framework. When the local Flask server (development or production) starts up, it automatically evaluates the current market state (India Standard Time - IST) and checks whether scheduled market-close tasks were missed because the server was turned off during market close hours (16:00–17:00 IST).

If any session data for the current or latest trading date is missing or stale, the scheduler triggers non-blocking background warm-up jobs to catch up on all missing data without slowing down initial page loads or blocking HTTP server initialization.

## 2. Core Objectives
- **Zero-Stale-Data Assurance**: Guarantees that screens, scores, and daily bars reflect the most recent completed market session even if the application server was offline at 16:15/16:30 IST.
- **Non-Blocking Architecture**: All warm-up routines run asynchronously via APScheduler one-shot (`trigger='date'`) jobs, ensuring the web interface remains immediately responsive on startup.
- **Market Hours Sensitivity**: Uses IST timezone checks and trading-day awareness to avoid unnecessary external API queries during active market hours or on weekends when data is unchanged.
- **End-to-End Managed Pipeline**: Orchestrates daily bars universe backfills, Bull Snort scans, momentum confidence score calculations, IPO metrics cache fills, and market cap cache seeding.

## 3. Architecture & Synchronization Flow

```
                     +---------------------------------------+
                     |        Flask App Startup              |
                     +---------------------------------------+
                                         |
                                         v
                     +---------------------------------------+
                     |    apscheduler init_scheduler(app)    |
                     +---------------------------------------+
                                         |
          +------------------------------+------------------------------+
          |                              |                              |
          v                              v                              v
  [T+10s Warm-Up]               [T+15s Warm-Up]                [T+20s Warm-Up]
  startup_ipo_warmup            startup_universe_bars_         startup_momentum_
                                & bull_snort_warmup            score_warmup
          |                              |                              |
          v                              v                              v
  Check missing IPO            Check MAX(trade_date)          Check today's rows
  entries in cache              vs expected session            in momentum_scores
          |                              |                              |
          +------------------------------+------------------------------+
                                         |
                                         v
                                [T+30s Warm-Up]
                           startup_market_cap_warmup
                                         |
                                         v
                           Check market_cap_cache count
```

## 4. Managed Background Jobs Matrix

| Job Identifier | Function Name | Scheduled Time (IST) | Warm-Up Stagger | Trigger Condition / Logic |
| :--- | :--- | :--- | :--- | :--- |
| `daily_bars_universe_refresh` | `refresh_daily_bars_universe` | Daily @ 16:15 IST | T+15s | Checks if `MAX(trade_date)` in `daily_bars` < expected latest trading session date. |
| `bull_snort_refresh_eod` | `refresh_bull_snort` | Daily @ 16:35 IST | T+15s | Runs immediately after universe bars refresh if `BULL_SNORT_CACHE` date < expected session date. |
| `daily_momentum_score_job` | `calculate_all_scores` | Daily @ 16:30 IST | T+20s | Checks if `momentum_scores` table has 0 rows for expected trading date. |
| `startup_market_cap_warmup` | `refresh_market_cap_cache` | Daily @ 03:00 IST | T+30s | Checks if `market_cap_cache` table is completely empty (0 rows). |
| `startup_ipo_warmup` | `startup_ipo_cache_warmup` | Hourly | T+10s | Checks if any listings in `ipo_listings` are missing from `ipo_metrics_cache`. |
| `stage_analysis_interval` | `_run_stage_analysis_job` | Hourly & 16:30 IST | Immediate | Recalculates 21d/50d SMAs and Weinstein stage classifications on startup. |
| `ep_refresh_job` | `refresh_ep_task` | Every 30 min | T+5m | Refreshes EpWatchlist table and EP signals. |
| `mi_ingest_job` | `ingest_market_intelligence_task` | Hourly | Hourly | Ingests news & filings for priority watchlist tickers. |

## 5. Timezone & Market Hours Rules
All date and session evaluations use India Standard Time (`Asia/Kolkata` / `UTC+05:30`):
- **Weekday session close**: Market closes at 15:30 IST. EOD daily bar processing begins at 16:15 IST.
- **Mid-Day Startup (e.g., 10:00 AM IST)**: Expected trading date resolves to previous trading session (e.g. yesterday or last Friday). If that date's data is already present, warm-up skips execution.
- **Post-Market Startup (e.g., 19:00 IST)**: Expected trading date resolves to today's date. If today's data was missed (e.g. server was off at 16:15), warm-up executes immediately.
- **Weekend Startup (Saturday/Sunday)**: Expected trading date resolves to Friday. If Friday's EOD bars exist, warm-up skips execution.

## 6. Verification & CLI Usage
To verify or trigger tasks manually via CLI:
```bash
# Execute unit/integration test suite covering scheduler logic
pytest tests/unit/test_scheduler.py

# Manually execute full universe backfill up to today's date
python scripts/run_universe_backfill.py --mktcap-filter
```
