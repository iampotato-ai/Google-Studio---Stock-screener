# Spec: EP Performance Filter Speed Optimization

## Objective
The EP Performance tab filters currently experience severe latency (over 15 seconds or timing out) when users change filter options or sort columns. This specification optimizes the EP Performance tab to provide instantaneous (< 10ms) filter response on the client, persistent backend cache with live quotation updates (< 5ms response time), and prevents any slow database queries or server hangs.

## Core Issues Identified
1. **Frontend Roundtrip on Every Filter Change:** The UI triggered two concurrent server network requests (`/api/ep/performance/summary` and `/api/ep/performance/picks`) on every single dropdown change, range input, or checkbox click, displaying a blocking "Loading..." spinner.
2. **Backend Cache Bypass:** `buildEpPerformancePicks` had a check `(!liveMap || liveMap.size === 0)` that forced a full rebuild whenever live market data was provided. Because `liveMap` was provided on every request, the backend cache was never utilized.
3. **Heavy Remote Database Queries:** When rebuilding from scratch, the server queried `dailyBar` from `2025-06-01` across 755 symbols on a 1.37M row table in Cloud SQL (`asia-south1`), transferring over 100,000 records over the network.

## Reframed Success Criteria
- **Instant Client-Side Filtering:** All filter interactions (Month, Catalyst, Confidence, Max Gain, 1M High, MA Base, Volume Alerts, Daily Range, Exclude SME, and Column Sorting) re-render the table and KPI summary cards locally in under 10ms without any network lag or loading spinner.
- **Persistent Backend Caching:** EP Performance picks are persisted to `data/ep_performance_cache.json` and kept in memory (`cachedEpPicks`), loaded in < 2ms on server startup or request.
- **Fast In-Memory Live Quote Enrichment:** When live TradingView universe data (`liveMap`) is passed, live metrics (current price, volume, day change %, daily range %, 1M high, MA structure) are updated in-memory in under 1ms.
- **Server API Latency < 50ms:** When the API is called (e.g. initial load or explicit Refresh), response is returned in < 50ms.
- **Data Consistency:** All metrics, indicators, and calculations (Daily Range %, Volume, Max Gain %, Return %, Alpha) remain 100% accurate and consistent with the live market data.

## Commands
```bash
npm run build
npm run lint
```

## Boundaries
- **Always do:** Ensure local in-memory filtering matches backend filtering behavior exactly.
- **Always do:** Update both the table rows and the KPI summary cards when filters are applied.
- **Never do:** Bypass the cache when live data is provided; enrich existing cached picks in memory instead.
