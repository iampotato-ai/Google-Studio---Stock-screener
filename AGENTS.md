# Repository Guidelines

## Project Overview
MomentumScan is a full-stack **Node.js / Express / TypeScript / Prisma (PostgreSQL)** stock screener and execution terminal for the NSE (India). It aggregates live data from TradingView, Yahoo Finance (`yahoo-finance2`), NSE feeds, Google News, and Gemini (`@google/genai`) to power swing and intraday momentum scanners, market breadth dashboards, Episodic Pivots (EP), Bull Snort, RRG rotation, Stage Analysis, Multi-Year Breakouts, Newsdesk, IPO tracking, watchlists, trade journaling, and a 10-day Strong Start performance tracker.

> **Legacy Note:** Root-level Python files (`app.py`, `config.py`, `app/`, `tests/`, `e2e/`, `requirements.txt`, `pytest.ini`, and `scripts/*.py`) are leftovers from an older Flask/SQLAlchemy version and are **not** the active runtime. Do not follow Flask/SQLAlchemy/pytest conventions when editing the live application.

## Architecture & Data Flow
- **Client (frontend)** → Nunjucks-rendered HTML (`templates/index.html` at `/app`, `templates/landing.html` at `/`) + vanilla JS/CSS modules bundled dynamically by Express (`app-bundle.css`, `workspaces-bundle.js`, etc. with live MD5 `?v=` hashes) and Firebase Auth client bundle (`static/js/firebase-auth.bundle.js`).
- **Server (`server.ts`)** → Express 4 app (port 3000) serving both `/api/*` and `/api/v1/*` routes, template rendering, dynamic asset bundling, CORS, auth verification (`firebase-admin`), and in-process `node-cron` scheduled jobs.
- **Database (`src/db/prisma.ts` + `prisma/schema.prisma`)** → Single shared `PrismaClient` connected to PostgreSQL (Cloud SQL in production/AI Studio, normalized to `connection_limit=12&pool_timeout=60&connect_timeout=30`).
- **Durable JSONB Tracker Stores** → High-level tracker histories (`BullSnortStore`, `StrongStartStore`) are stored in idempotently created PostgreSQL JSONB tables with local JSON cache/backup files under `data/*.json` and hydrated on server startup.
- **Domain Modules (`src/utils/*`, `src/services/*`)** → Pure TypeScript engines, backfills, trackers, and external service clients (Yahoo Finance, NSE MCP, Newsdesk, Gemini AI decision scoring, Stage Analysis, Earnings Calendar).
- **Caching & Concurrency** → In-memory response caches (`src/utils/swrCache.ts`), client-side stale-while-revalidate (`static/js/tab-swr.js`), and single-flight locks for expensive refreshes/backfills (EP refresh, intraday prev-day levels, Bull Snort/Strong Start backfills).

## Key Directories & Files
- `server.ts` – Express entry point (~30.8k lines): REST API routes (`/api` & `/api/v1`), dynamic JS/CSS bundler, Nunjucks template caching, startup hydration, and `node-cron` jobs.
- `src/db/prisma.ts` – Authoritative `DATABASE_URL` resolver, shared `prisma` singleton, `ensurePrismaConnected()`, and `withPrismaRetry()` helper.
- `prisma/schema.prisma` – PostgreSQL schema (`User`, `Watchlist`, `WatchlistSection`, `WatchlistItem`, `TradeJournal`, `BreadthHistory`, `FearGreedHistory`, `KronosForecast`, `RrgHistory`, `PatternCache`, `PatternSignal`, `IpoListing`, `IpoMetricsCache`, `DailyBar`, `Fundamental`, `CorporateEvent`, `MarketEvent`, `MomentumScore`, `NewsArticle`, `EnrichedNews`, `EpWatchlist`, `EpFeature`, `Alert`, `SectorScore`, `NewsFetchLog`, `SugarBaby`, `ScanHistory`, `ScanPriceLog`, `MultiYearBreakout`).
- `src/client/firebaseAuth.ts` – Browser Firebase Auth source bundled to `static/js/firebase-auth.bundle.js` via `esbuild`.
- `src/services/` – Domain services (`aiDecisionScorer.ts`, `chartProDossierService.ts`, `earningsCalendarService.ts`, `geminiClient.ts`, `nseIndexConstituentsService.ts`, `nseSurveillanceService.ts`, `stageAnalysisService.ts`, and `newsdesk/`).
- `src/utils/` – Core engines & trackers (`epScoringEngine.ts`, `epPerformanceTracker.ts`, `epBackfill.ts`, `bullSnortTracker.ts`, `bullSnortBackfill.ts`, `strongStartTracker.ts`, `mcsEngine.ts`, `mybEngine.ts`, `rrgEngine.ts`, `sectorRotationEngine.ts`, `breadthBackfill.ts`, `indicators.ts`, `swrCache.ts`, `requestScope.ts`, etc.).
- `static/js/` – Vanilla JS workspace controllers (`app.js`, `dashboard.js`, `screener-pro.js`, `intraday.js`, `strong-start-tracker.js`, `bull-snort.js`, `rrg.js`, `mcs.js`, `ipo.js`, `myb.js`, `newsdesk.js`, `momentum-charts-pro.js`, `stage-analysis.js`, `market-map.js`, `earnings-calendar.js`, `watchlist-pro.js`, `tab-swr.js`, etc.).
- `static/css/` – Workspace & design-token stylesheets (`style.css`, `design-tokens.css`, `intraday.css`, `bull-snort.css`, `screener-pro.css`, etc.).
- `templates/` – Nunjucks HTML templates (`index.html` ~10.6k lines for `/app`, `landing.html` for `/`, plus `components/`).
- `data/` – Local JSON cache/backup files for tracker stores and runtime state.
- `scripts/` – Node/TypeScript maintenance utilities (`run_scheduled_tasks.ts`, `analyze_ep_leaders.ts`, `setup-local.mjs`, `build_rune_icons.mjs`, backfill/sync scripts).
- `docs/` – Specifications, design docs, and ADRs.

## Development Commands
```bash
# Install dependencies
npm install

# Run dev server (Prisma generate + tsx server.ts on port 3000)
npm run dev

# Build production bundles (Prisma + Firebase Auth IIFE + dist/server.cjs)
npm run build

# Run production server
npm start

# Type-check server entry & imported TypeScript modules
npm run lint

# Local PostgreSQL & schema helpers
npm run db:up
npm run db:down
npm run db:push
npm run db:studio

# Scheduled/maintenance jobs (via tsx)
npm run run-breadth
npm run run-ep-refresh
npm run run-watchlist-maintenance
npm run run-leaders-report
npm run run-all-jobs
```

## Critical Conventions & Gotchas
- **Database Pool Safety (`src/db/prisma.ts`)**:
  - Always import the shared `prisma` singleton from `src/db/prisma.ts` (never instantiate extra `PrismaClient` instances in request handlers).
  - Never call `prisma.$disconnect()` during error recovery — it kills in-flight queries for concurrent requests. Use `withPrismaRetry()`.
  - **Never use `prisma.dailyBar.findMany({ distinct: ['tradeDate'] })`** on `DailyBar` (~8.7M+ rows); it streams millions of rows and exhausts the 12-connection pool. Always use `prisma.dailyBar.groupBy({ by: ['tradeDate'] })` or bounded `tradeDate` filters.
- **Background Jobs (`node-cron` in `server.ts`)**:
  - Mon–Fri `15 9-15 * * 1-5`: Hourly WhatsApp market report (gated by env vars).
  - Mon–Fri `30 16 * * 1-5`: Bull Snort EOD forward performance update.
  - Mon–Fri `40 16 * * 1-5` (`Asia/Kolkata`): Strong Start 10D performance roll.
  - Guard long-running refreshes and backfills with single-flight locks so overlapping requests cannot race on DB writes.
- **Asset Bundling**:
  - New workspace JS files added under `static/js/` must be registered in the `DASHBOARD_JS_BUNDLES` map (e.g. `'workspaces-bundle.js'`) in `server.ts` to be served in `/app`.
  - When adding new mutation API routes that affect cached workspace data, register their path regex in `MUTATION_MAP` inside `static/js/tab-swr.js`.
- **Route Versioning & Templates**:
  - Register new API routes for both `/api/...` and `/api/v1/...` where matching existing patterns.
  - `/` renders `templates/landing.html`; `/app` (and SPA fallback) renders `templates/index.html`.
- **Styling & Theme Parity**:
  - Keep both dark mode (default) and `body[data-theme="light"]` Daylight Slate styles updated using existing CSS custom properties (e.g. `--idp-*`). Use tabular monospace numerals for prices, returns, and counts.
- **Environment & Secrets**:
  - Never hardcode API keys or secrets; define variables in `.env.example` and keep Gemini/DB/Firebase Admin credentials server-side only.
  - Avoid `window.alert` / `window.open` in frontend code (app runs in an iframe-friendly preview environment).
- **Verification**:
  - Check vanilla JS edits with `node --check static/js/<file>.js`.
  - Run `npm run lint` (`tsc --noEmit`) and `npm run build` after backend/TypeScript changes.