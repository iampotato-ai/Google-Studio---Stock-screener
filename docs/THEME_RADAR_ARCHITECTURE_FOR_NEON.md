# MomentumScan — Theme Radar Architecture, Algorithms & Design Review Brief

> **Purpose:** This document is a complete, code-accurate technical and trading-logic specification of **Theme Radar** inside **MomentumScan** (an NSE India swing & momentum equity terminal built on Node.js / Express / TypeScript / Prisma / PostgreSQL + vanilla JS/CSS). It is structured so a frontier reasoning model (**NEON**) can audit the architecture, signal math, NLP/LLM pipeline, UX, and data model—and propose concrete, high-ROI improvements.

---

## Suggested Prompt Frame for NEON

> *Act as a Principal Quantitative Equity Strategist and Staff Full-Stack Systems Architect specializing in Indian equities (NSE) thematic momentum trading. Review the Theme Radar specification below and recommend:*
> 1. *Highest-alpha signal & scoring flaws (forward-return risk, multicollinearity, false positives, look-ahead/survivorship biases).*
> 2. *Better NLP / semantic / embedding architectures for Indian exchange filings, concalls, and news.*
> 3. *Smarter clustering, RRG, breadth-thrust, and leader→laggard rotation techniques.*
> 4. *UX/workflow simplifications to cut cognitive load for an active swing trader scanning daily before/after market.*
> 5. *Concrete architectural refactoring, caching, and database improvements (prioritized P0 / P1 / P2 with exact effort vs. payoff).*

---

## 1. Executive Summary & Trading Objective

**Theme Radar** discovers *emerging cross-industry market themes* and *unextended 2nd-order beneficiaries* on NSE India before broad sector indices move. Rather than relying purely on rigid exchange sector tags, it triangulates **five independent lenses**:

1. **Sub-Theme / Micro-Industry Rotation Radar** — pure-math scoring of granular TradingView/Screener sub-themes on breadth, setup trigger density, RS/volume, narrative velocity, and unextended laggard availability.
2. **Sub-Theme RRG & Breadth-Flip Tracker** — JdK Relative Rotation Graph (`RS-Ratio` / `RS-Momentum`) of equal-weight sub-theme baskets vs. either Market Equal-Weight or Parent Sector, flagging *Early Flips*.
3. **Tape Correlation Clusters ("Let the Tape Reveal the Theme")** — cross-sectionally demeaned 20D/60D Pearson return correlation + average-linkage clustering over 80–150 liquid momentum leaders to expose hidden cross-sector themes.
4. **Phrase Spike Detector** — tracks distinct companies mentioning theme/catalyst phrases across 8 months of exchange filings (`CorporateEvent`), local SQLite news (`newsdesk.db`), cached Concall Audits, and EP Briefs, cross-checked against live price action to separate *Confirmed Themes* from *Hype / Fade*.
5. **2nd-Order & Product Finder** — searches company products, upstream materials, customers, and end-markets using grounded LLM-enriched company profiles (Yahoo Finance `assetProfile` + Google News RSS + NSE/Screener filings), splitting matches into *Surging Leaders* vs. *Unextended Candidates*.

All five lenses converge in a **Cross-Signal Confluence Engine** and feed **Theme Alerts**, **Historical Theme Heat Snapshots** (`Δ7D` / `Δ14D` / Breadth Thrust), and **PDF/Markdown Research Briefs**.

---

## 2. High-Level Architecture & Data Flow

```mermaid
flowchart TD
    subgraph DataStores["Data Stores & Feeds"]
        PG_DB["PostgreSQL (Prisma)<br/>DailyBar (~8.7M rows), CorporateEvent (15,304 rows),<br/>NewsArticle, MarketEvent, EpFeature, Alert"]
        PG_JSON["PostgreSQL JSONB<br/>ThemeHeatSnapshot + PersistentJsonCache"]
        SQLITE["SQLite (data/newsdesk.db)<br/>~11.6K news articles"]
        FILES["Local JSON Caches (data/*.json)<br/>enriched_profiles (3.34 MB, 1,001 cos),<br/>ai_concall_audit_cache, ep_event_brief_cache"]
        EXT["External Feeds<br/>Yahoo Finance assetProfile, Google News RSS,<br/>Screener.in / BSE / NSE Filing PDFs"]
    end

    subgraph Services["Theme Radar Backend (10 TS Services)"]
        TR["themeRadarService.ts<br/>Sub-Theme Heat & Product Search"]
        RRG["subThemeRrgService.ts<br/>Sub-Theme JdK RRG & Flips"]
        CLUS["priceClusterService.ts<br/>20D/60D Demeaned Correlation Clusters"]
        SPK["phraseSpikeService.ts<br/>Filing/News Phrase Spike Detector"]
        ENR["productFinderEnrichmentService.ts<br/>Query Expand + Web-Grounded Profiles"]
        WARM["productProfileWarmupService.ts<br/>Batched Profile Warmup Job"]
        CONF["themeConfluenceService.ts<br/>5-Signal Convergence Ranker"]
        SNAP["themeHeatSnapshotService.ts<br/>Daily Snapshots & Breadth Thrust"]
        ALT["themeAlertService.ts<br/>Alerts (reuses Alert table)"]
        BRF["themeBriefService.ts<br/>Markdown & PDFKit Export"]
    end

    subgraph LLM["LLM Providers (Inline Clients)"]
        NIM["NVIDIA NIM<br/>nemotron-3.5-super-vl-120b-a12b<br/>lightning-30b / nano-omni-30b"]
        GEM["Google Gemini Fallback<br/>gemini-helium"]
    end

    UI["Frontend SPA (5 Tabs)<br/>theme-radar.js (4,837 lines) + theme-radar.css (144 KB)"]

    PG_DB --> TR & RRG & CLUS & SPK & ENR
    SQLITE --> SPK
    FILES --> TR & SPK & ENR
    EXT --> ENR & TR
    PG_JSON --> SNAP & ENR & TR & SPK & CLUS
    PG_DB --> ALT

    WARM --> ENR
    ENR & TR & SPK & CLUS --> NIM
    NIM -.fallback.-> GEM

    TR & RRG & CLUS & SPK & SNAP --> CONF
    TR & CLUS & SPK & CONF --> BRF

    TR & RRG & CLUS & SPK & ENR & WARM & CONF & SNAP & ALT & BRF --> UI
```

---

## 3. Complete File Inventory

### Backend Services (`src/services/`)
| File | Lines | Size | Role | AI Models Referenced |
|---|---:|---:|---|---|
| `themeRadarService.ts` | 2,981 | 120.6 KB | Sub-theme Heat Score, lifecycle, leader→laggard queue, filing corpus, product search, AI theme naming & supply-chain mapping, custom themes | `super-vl-120b`, `lightning-30b`, `nano-omni-30b`, `gemini-helium` |
| `phraseSpikeService.ts` | 1,067 | 48.9 KB | Multi-source phrase spike velocity, price cross-check, narrative signals per symbol, AI phrase brief | `super-vl-120b`, `lightning-30b`, `nano-omni-30b`, `gemini-helium` |
| `priceClusterService.ts` | 1,024 | 38.7 KB | Demeaned 20D/60D Pearson correlation matrix, average-linkage clustering, cross-sector detection, AI cluster decode | `super-vl-120b`, `lightning-30b`, `nano-omni-30b`, `gemini-helium` |
| `productFinderEnrichmentService.ts` | 764 | 29.3 KB | AI query expansion + search-grounded company profile enrichment (Yahoo + Google News + filings) | `super-vl-120b`, `lightning-30b`, `nano-omni-30b`, `gemini-helium` |
| `themeHeatSnapshotService.ts` | 704 | 26.6 KB | PostgreSQL `ThemeHeatSnapshot` table, daily save, `DailyBar` backfill, `Δ7D` / `Δ14D`, breadth thrust detection | None (pure math) |
| `themeBriefService.ts` | 694 | 31.1 KB | Unified Markdown/JSON brief builder + PDFKit exporter for sub-themes, clusters, and phrase spikes | None |
| `subThemeRrgService.ts` | 624 | 22.8 KB | Equal-weight sub-theme index, EMA-smoothed JdK `RS-Ratio` / `RS-Momentum`, 20D/50D breadth-flip deltas | None (pure math) |
| `themeConfluenceService.ts` | 526 | 19.4 KB | 5-signal cross-engine convergence scoring (`early_flip`, `cluster`, `spike`, `tight`, `trigger`) | None (pure math) |
| `productProfileWarmupService.ts` | 438 | 15.2 KB | Batched warmup job for active momentum & liquid `>= ₹500 Cr` leaders (`BATCH_SIZE = 4`, `900ms` delay) | Calls `enrichMissingProfiles()` |
| `themeAlertService.ts` | 277 | 9.1 KB | CRUD & evaluation of theme alerts reusing existing Prisma `Alert` table (`THEME:<id>` prefix) | None |

### Frontend & Server Integration
| File | Size / Lines | Role |
|---|---|---|
| `static/js/theme-radar.js` | 232.8 KB / 4,837 lines | Entire 5-tab SPA controller, SVG RRG plotter, drilldown drawer, alert modal, warmup poller, confluence banner |
| `static/css/theme-radar.css` | 144.1 KB | Complete dark + daylight light-theme styling |
| `templates/index.html` | Around `L4669–4687` | `#view-theme-radar` shell and 5 tab buttons |
| `server.ts` | `L26830–27510` | 27 dual-registered (`/api/...` and `/api/v1/...`) Express endpoints |

### Persisted Local/JSONB Stores
| File / Table | Size / Notes | TTL |
|---|---|---|
| `data/theme_radar_enriched_profiles.json` | **3.34 MB** (`1,001` enriched NSE profiles) | 30 days |
| `data/theme_radar_ai_cache.json` | 2.2 KB (AI theme names & supply-chain maps) | 7 days |
| `data/price_cluster_ai_cache.json` | 3.3 KB (AI cluster decode results) | 7 days |
| `data/theme_radar_query_expansions.json` | 2.1 KB (expanded product search terms) | 14 days |
| `data/theme_radar_custom_themes.json` | 2 B (user-defined custom themes) | Persistent |
| `data/phrase_spike_ai_cache.json` | Dynamic (`PersistentJsonCache`) | 7 days |
| PostgreSQL `ThemeHeatSnapshot` | Daily snapshot per sub-theme (`tradeDate`, `themeId`, `heatScore`, `breadth20/50/200Pct`, `medianRet1w/1m`) | Permanent |
| PostgreSQL `Alert` | Reused for theme alerts (`symbol = 'THEME:<themeId>'` or `'THEME:*'`) | Permanent |

---

## 4. Deep Dive Into Every Subsystem & Formula

### 4.1 Sub-Theme Rotation Radar (`themeRadarService.ts`)
Groups live equity universe by granular TradingView industry / Screener sub-theme (filtering non-equities via `isThemeRadarNonEquity`).

**Heat Score (0–100) — `L1321–1338`:**
- When narrative signals exist (`hasNarrative = true`):
  `0.30 × breadthScore + 0.25 × triggerRatioScore + 0.20 × rsVolScore + 0.15 × narrativeScore + 0.10 × laggardScore`
- When no narrative signals exist:
  `0.33 × breadthScore + 0.27 × triggerRatioScore + 0.30 × rsVolScore + 0.10 × laggardScore`
- **Narrative component:** `min(100, avgNarrative × 0.55 + min(45, (narrativeStockCount / groupSize) × 110 + narrativeStockCount × 7))`
- **Laggards component (gated so dead themes stay low):** `rawLaggardScore = min(100, (unextendedCount / groupSize) × 120 + min(25, unextendedCount × 5)) × clamp((breadthScore × 0.5 + triggerRatioScore × 0.5) / 45, 0, 1)`

**Lifecycle State Machine — `L1340–1350`:**
- **Crowded:** `breadth50Pct >= 80 && medianRet1m >= 12`
- **Accelerating:** `(breadth50Pct >= 62 && medianRet1m >= 4 && triggeredStockCount >= 1)` OR `(breadth50Pct >= 50 && medianRet1m >= 0)`
- **Emerging:** `35 <= breadth50Pct < 80 && -2 <= medianRet1m < 14 && (triggeredStockCount >= 1 || highVolPct >= 25 || narrativeStockCount >= 1)`
- **Cooling:** default fallback.

**Filing Corpus & Narrative Matching (`L1705–1768`):**
- Parallel bounded reads: `CorporateEvent` (up to `15,000` rows), `NewsArticle` (`5,000`), `MarketEvent` (`10,000`), `EpFeature` (`5,000`).
- Appends cleaned text up to `4,800` chars/stock and up to `40` headlines/stock with `classifyFilingSignal()`.
- Also supports a **Filing PDF Brief Fallback** (`L2815–2838`) pulling up to 1 PDF (`14,000` chars, `14s` deadline) when fewer than 2 live dossier concall/PPT links exist.

**Product Search:**
- Token/regex matching with spelling variants + compact hardcoded `CONCEPT_SYNONYMS` (`ai`, `ev`, `semicon`, etc.), optionally expanded via `expandProductQuery()`.
- Splits matches into **Surging Leaders** vs. **Unextended Candidates**.

**In-Memory Cache TTLs:** `overviewCache`: 5 min | `localProfilesCache`: 3 min | `aiStore`: 7 days.

---

### 4.2 Sub-Theme RRG & Breadth-Flip Tracker (`subThemeRrgService.ts`)
- Builds an **equal-weight sub-theme index** using up to **10 liquid stocks** per sub-theme (`>= minGroupSize`).
- Computes **EMA-smoothed JdK `RS-Ratio`** (centered at `100`) and **`RS-Momentum`** (centered at `0`), mirroring `src/utils/rrgEngine.ts`.
- Benchmark toggle: **Market Equal-Weight** vs. **Parent Sector** (catches niche sub-theme breakouts *before* the parent sector index turns).
- Tracks exact historical **20D / 50D Breadth-Flip deltas** (today vs. `N` trading days ago).
- Frontend renders interactive SVG trails with AABB collision-free pill labels (selected label prioritized, up to 5 non-overlapping Early Flip labels, inactive tails dimmed). *(Part of uncommitted local polish fixes.)*

---

### 4.3 Tape Correlation Clusters (`priceClusterService.ts`)
- Universe: top **80–150 momentum leaders** across EP, MYB, Bull Snort, Strong Start, and high-RS stocks (`>= ₹250 Cr` market cap, non-equities excluded).
- Window modes: `blend` | `20d` | `60d`.
- Uses **cross-sectionally demeaned returns** before computing pairwise **Pearson correlation** (`min 12 overlapping bars`) so broad market beta does not collapse unrelated stocks into one giant blob.
- Runs **average-linkage agglomerative clustering** (`MAX_CLUSTER_SIZE = 10`).
- Flags **Cross-Sector "hidden theme" clusters** moving tightly together.
- On-demand **AI Decode** explains the shared demand driver and extracts searchable value-chain keywords (7-day cache).
- Result cache TTL: 15 min.

---

### 4.4 Phrase Spike Detector (`phraseSpikeService.ts`)
Tracks distinct companies mentioning catalyst/theme phrases across **4 sources**:
1. **`CorporateEvent` (PostgreSQL)** — up to `15,000` rows over ~8-month `baselineCutoffIso` (filtered by `BOILERPLATE_FILING_RE` unless mentioning `order`, `capex`, `expansion`, `acquisition`, `commission`, `joint venture`, `contract`, `approval`). *Local DB currently holds **15,304 rows across 986 liquid NSE stocks** (9,148 Screener.in docs + 6,100 NSE announcements).*
2. **Newsdesk (`data/newsdesk.db` SQLite)** — recent `30`/`60`-day window (up to `4,500` articles).
3. **Cached AI Concall Audits** (`data/ai_concall_audit_cache.json`).
4. **Cached EP Event Briefs** (`data/ep_event_brief_cache.json`).

**Scoring (`L610–690`):**
- `smoothedSpikeRatio = recentMonthlyFilingRate / ((priorFilingCos + 1) / baselineMonths)`
- **Velocity Score (0–100):**
  - Filing acceleration: up to **40 pts** (`smoothedSpikeRatio × 14`, or up to `20 pts` from news volume if ratio is `null`)
  - Unique company breadth: up to **35 pts** (`totalRecentCos × 2.4 + min(6, recentNewsArticles × 0.4)`)
  - Cross-source confirmation: **6 pts** (1 source) | **16 pts** (2 sources) | **25 pts** (3 sources)
- **Trigger (`isSpiking`):** `(smoothedSpikeRatio >= 1.25 && recentFilingCos >= 2)` OR `(totalRecentCos >= 5 && crossSourceCount >= 2)` OR `(velocityScore >= 52)`.
- **Verdict cross-checked against live price action** (`avgRet1m`, `medianRet1m`, `pctAbove50Dma`, `pctPositive1m`): `Confirmed Theme` | `Early Watch` | `Hype / Fade` | `Quiet / Cooling`.
- Result cache TTL: 10 min | AI brief cache TTL: 7 days.

---

### 4.5 2nd-Order & Product Finder (`productFinderEnrichmentService.ts` + `productProfileWarmupService.ts`)
- **`expandProductQuery()`** — expands search query into synonyms, upstream materials, components, end-markets, and suggested excludes (14-day cache).
- **`enrichMissingProfiles()`** — per stock, runs parallel evidence fetch:
  1. Yahoo Finance `assetProfile` (`longBusinessSummary`, website, industry/sector)
  2. Google News RSS headlines & links
  3. Latest `8` PostgreSQL `CorporateEvent` rows
  4. Latest `6` PostgreSQL `MarketEvent` rows
  Synthesizes structured profile (products, segments, materials, customers, end-markets, value-chain role, grounded revenue mix hints, verified clickable citations; `MAX_ENRICH_BATCH = 8`, 30-day cache).
- **`productProfileWarmupService.ts`** — nightly/on-demand warmup prioritizing EP, Bull Snort, Strong Start, MYB, top RS, and liquid `>= ₹500 Cr` stocks (`BATCH_SIZE = 4`, `BATCH_DELAY_MS = 900`, `MAX_CONSECUTIVE_FAILURES = 6`).

---

### 4.6 Cross-Signal Confluence Engine (`themeConfluenceService.ts`)
Aggregates stocks appearing across **5 independent signals**:
1. **`early_flip`** — inside an RRG Early Flip (or strong Broad Surge) sub-theme
2. **`cluster`** — inside a Tape Correlation Cluster (extra weight if Cross-Sector)
3. **`spike`** — mentioned in a Confirmed Theme or Early Watch Phrase Spike
4. **`tight`** — coiled 10D/20D price base (`range <= 9.5%` & `contraction <= 0.85`)
5. **`trigger`** — active EP / MYB / Bull Snort trigger in a warming theme (`Heat >= 45` or Breadth Thrust)

---

### 4.7 Historical Heat Snapshots & Alerts
- **`themeHeatSnapshotService.ts`**: creates/persists `"ThemeHeatSnapshot"` table in PostgreSQL (one row per sub-theme per IST trade date). Computes `heatDelta7d`, `heatDelta14d`, sparklines, and **Breadth Thrusts** (`>50 DMA` jumping from `<30%` to `>=65%`). Includes bounded backfill from `DailyBar`.
- **`themeAlertService.ts`**: zero-migration reuse of Prisma `Alert` table (`symbol = 'THEME:<themeId>'` or `'THEME:*'`) with 3 conditions: `THEME_HEAT_ABOVE`, `THEME_EARLY_FLIP`, `THEME_BREADTH_THRUST`.

---

## 5. Complete REST API Surface (27 Dual-Versioned Endpoints)

Every route is registered on both `/api/theme-radar/...` and `/api/v1/theme-radar/...`:

| Method | Path | Service | Purpose |
|---|---|---|---|
| `GET` | `/overview` | `themeRadarService` | Full ranked sub-themes, KPIs, lifecycle, narrative badges |
| `GET` | `/history/:themeId` | `themeHeatSnapshotService` | Historical heat sparkline & deltas for one sub-theme |
| `POST` | `/snapshots/backfill` | `themeHeatSnapshotService` | Bounded backfill of `ThemeHeatSnapshot` from `DailyBar` |
| `GET` | `/alerts` | `themeAlertService` | List theme alerts |
| `POST` | `/alerts` | `themeAlertService` | Create theme alert |
| `POST` | `/alerts/evaluate` | `themeAlertService` | Evaluate active alerts against live overview/RRG/thrust |
| `POST` | `/alerts/:id/rearm` | `themeAlertService` | Rearm triggered alert |
| `DELETE` | `/alerts/:id` | `themeAlertService` | Delete alert |
| `GET` | `/search` | `themeRadarService` | Product / material / end-market search (Leaders vs. Unextended) |
| `POST` | `/expand-query` | `productFinderEnrichmentService` | AI synonym/supply-chain query expansion |
| `POST` | `/enrich-missing` | `productFinderEnrichmentService` | On-demand web+filing profile enrichment (max 8/batch) |
| `GET` | `/custom-themes` | `themeRadarService` | List custom user-saved themes |
| `POST` | `/custom-themes` | `themeRadarService` | Save custom theme |
| `DELETE` | `/custom-themes/:id` | `themeRadarService` | Delete custom theme |
| `GET` | `/warmup/status` | `productProfileWarmupService` | Live warmup progress & breakdown |
| `POST` | `/warmup/start` | `productProfileWarmupService` | Start batched profile warmup |
| `POST` | `/warmup/stop` | `productProfileWarmupService` | Stop warmup cleanly |
| `POST` | `/ai-name` | `themeRadarService` | AI-generate crisp theme name for cluster/group |
| `POST` | `/supply-chain` | `themeRadarService` | AI supply-chain & 2nd-order beneficiary map for a ticker |
| `GET` | `/clusters` | `priceClusterService` | Demeaned 20D/60D correlation clusters |
| `POST` | `/clusters/ai-decode` | `priceClusterService` | AI demand-driver decode for a price cluster |
| `GET` | `/phrase-spikes` | `phraseSpikeService` | Multi-source phrase spikes (`windowDays=30\|60`) |
| `POST` | `/phrase-spikes/ai-brief` | `phraseSpikeService` | AI narrative synthesis for a phrase spike |
| `GET` | `/rrg` | `subThemeRrgService` | Sub-theme JdK RRG trails & breadth flips |
| `GET` | `/confluence` | `themeConfluenceService` | 5-signal cross-engine convergence candidates |
| `GET` | `/brief` | `themeBriefService` | Structured brief JSON/Markdown |
| `GET` | `/brief.pdf` | `themeBriefService` | Downloadable PDFKit research brief |

---

## 6. Frontend UX Structure (5 Tabs in `theme-radar.js`)

Mounted at `#view-theme-radar` (`templates/index.html` `L4669–4687`):
1. **Sub-Theme Radar** (`subthemes`) — sortable heat table, lifecycle filter chips, narrative badges (`N:<score>`), sparklines, confluence highlights, right-hand drilldown inspector, brief export, alert creation.
2. **RRG & Flips** (`rrg`) — interactive SVG RRG quadrant plot, Market vs. Parent Sector benchmark switch, Early Flip filter & search box, collision-free label placement.
3. **Tape Clusters** (`clusters`) — 20D/60D/Blend demeaned correlation clusters, cross-sector hidden-theme highlighting, on-demand AI Decode button.
4. **Phrase Spikes** (`spikes`) — `30D`/`60D` velocity rankings, `Confirmed Theme` / `Early Watch` / `Hype / Fade` verdicts, price cross-check stats, evidence snippets, AI Brief.
5. **2nd-Order & Product Finder** (`finder`) — semantic/expanded search, leader ticker supply-chain mapper, warmup control panel (`Liquid 1000`, `Start/Stop Warmup`, `Enrich Missing`), `Surging Leaders` vs. `Unextended Watchlist` tables with `+ Watchlist TIGHT`.

*(Note: Local uncommitted UI polish fixes already handle topbar breadcrumb truncation, tighter vertical spacing for 7–8 rows above the fold, auto-hiding `Δ7D` when `<7` snapshot days exist, single-flight `/overview` deduping, and collision-free RRG pill labels.)*

---

## 7. Honest Weaknesses, Bottlenecks & Technical Debt

These are real issues observed directly in the codebase and live runs:

### A. Quantitative & Signal Quality Gaps
1. **Zero empirical backtest / weight calibration:** Heat Score weights (`30/25/20/15/10`), Lifecycle thresholds (`breadth50 >= 80`, `med1m >= 12`), Phrase Spike weights (`40/35/25`), and tightness thresholds (`range <= 9.5%`, `contraction <= 0.85`) are hand-picked heuristics—not calibrated against forward 10D/20D/60D NSE excess returns.
2. **Collinearity inside Heat Score:** `breadthScore`, `triggerRatioScore`, `rsVolScore`, and `narrativeScore` are partially correlated during broad risk-on rallies, and `Crowded` vs. `Accelerating` can oscillate wildly in small 4–6 stock industries.
3. **No market-cap weighting or liquidity floor variance in Sub-Theme RRG:** `subThemeRrgService.ts` uses an equal-weight index capped at `10` liquid stocks—can diverge sharply from what institutional flows actually chase, and small sub-themes suffer single-stock noise.
4. **Leader → Laggard trap risk:** Unextended laggards in hot themes are often *structurally weaker* (low ROCE, governance/ASM flags, earnings decline) rather than coiled catch-up candidates. Currently the `laggardScore` doesn't penalize broken fundamentals or poor EPS momentum.
5. **Single-timeframe tape clustering:** `priceClusterService.ts` only looks at 80–150 momentum leaders (`>= ₹250 Cr`), which misses *early base-building* sectors before they hit EP/MYB/RS screens. Average-linkage Pearson correlation is also linear and sensitive to outlier gap-up candles (e.g., earnings day +20% circuit spikes).

### B. NLP / Discovery / Data Limitations
6. **Hardcoded static phrase dictionary (`phraseSpikeService.ts`):** Only tracks pre-authored phrases (`~51` tracked phrases). Truly novel NSE themes (e.g., a new PLI scheme, export molecule, or emerging sub-sector buzzword) cannot be discovered automatically unless a human adds the phrase first.
7. **Keyword-regex product matching (`themeRadarService.ts`):** Even with `expandProductQuery()`, matching relies on regex word boundaries over free-text summaries instead of hybrid **dense vector embeddings + BM25** (or PostgreSQL `pgvector`), causing both missed synonyms and false-positive boilerplate hits.
8. **CorporateEvent dedupe & coverage:** The Prisma `CorporateEvent` table has **no unique constraint** on `(symbol, eventDate, headline)`, risking duplicates if multiple sync paths run. Also, `~824` warmed profiles in `data/theme_radar_enriched_profiles.json` were generated *before* the local `15,304`-row `CorporateEvent` backfill, so they lack the newer Screener.in/NSE filing evidence.
9. **Mixed-quality news/filing signals:** `CorporateEvent` rows contain mostly headline + short summary (not full filing PDFs/concall transcripts), whereas our newly upgraded **Concall Audit / CTLS / GUID v2** pipeline extracts 100% full PDFs—Theme Radar doesn't yet ingest structured outputs (e.g., forward catalysts/capex/guidance) from those v2 reports!

### C. Engineering, LLM & Maintainability Debt
10. **Monolithic files:** `themeRadarService.ts` (`2,981` lines) and `theme-radar.js` (`4,837` lines) mix data loading, scoring math, caching, AI prompting, and DOM rendering.
11. **Duplicated legacy LLM clients:** 4 Theme Radar services (`themeRadarService`, `phraseSpikeService`, `priceClusterService`, `productFinderEnrichmentService`) each maintain their own inline NVIDIA NIM + Gemini fallback client (still using loose `json_object` and legacy `nano-omni` in fallbacks), rather than sharing a single hardened `json_schema` + `enable_thinking: false` + sanitizer helper like our upgraded Concall Audit / CTLS / GUID v2 pipeline.
12. **Heavy whole-file JSON caching:** `data/theme_radar_enriched_profiles.json` is already **`3.34 MB`** for `1,001` stocks—rewritten atomically in full and persisted as a single JSONB blob via `PersistentJsonCache`. Scaling to `2,500–3,500` NSE equities will become slow/bloat memory unless moved to a normalized PostgreSQL table (with optional `pgvector` embeddings).
13. **Database pool sensitivity:** `DailyBar` holds **`~8.7M+` rows** on a 12-connection Prisma pool (must always use bounded `tradeDate` filters or `groupBy`, never unbounded `findMany({ distinct })`). Cold-start latency when Overview + RRG + Clusters + Phrase Spikes + Confluence all fire simultaneously needs disciplined single-flight + materialized caching.
14. **No automated test suite** for the math engines (RRG EMA math, correlation clustering stability, phrase spike ratios, lifecycle transitions, confluence scoring).

---

## 8. High-Value Questions for NEON to Answer

1. **Signal Calibration & Forward-Return Design:** How would you redesign the 5-pillar Heat Score and Lifecycle classifier to be statistically grounded, size-invariant across 4-stock vs. 40-stock industries, and resistant to broad market-beta surges? What minimal backtest harness on `DailyBar` + `ThemeHeatSnapshot` would validate predictive power (10D/20D/60D hit rate & alpha)?
2. **Separating "Coiled Sympathy Laggards" from "Value Traps":** What exact technical + fundamental + filing criteria should replace the current simple `unextendedCount` metric so the leader→laggard queue surfaces genuine catch-up setups rather than structurally broken stocks?
3. **Emergent (Unsupervised) Theme & Phrase Discovery:** How can we upgrade `phraseSpikeService.ts` beyond a static ~51-phrase dictionary to automatically detect *new* surging n-grams, capex themes, or supply-chain bottlenecks from `CorporateEvent` (15K+ rows) + `newsdesk.db` + our v2 `CTLS`/`GUID` catalyst outputs—without blowing LLM budgets?
4. **Better Clustering Math:** Should `priceClusterService.ts` replace Pearson + average-linkage with Spearman/Winsorized returns, Marchenko–Pastur denoising, Louvain/Leiden community detection, or hierarchical risk-style graph clustering? How do we include *early base-building* stocks (`Stage 1 -> 2`) instead of only already-surging leaders?
5. **Semantic Product / Value-Chain Search:** Design a clean PostgreSQL + `pgvector` (or lightweight hybrid BM25 + embedding) schema to replace the `3.34 MB` whole-file `theme_radar_enriched_profiles.json` cache and regex matching—keeping operational cost low on a single Docker Postgres instance.
6. **Trader Workflow & UX Architecture:** With 5 tabs + confluence banner + drawer + alerts + briefs, where is the UX over-fragmented? How would you reorganize Theme Radar around a trader's actual daily routine (e.g., *5-minute Morning Scan → Idea Triage → Deep Validation → Alert/Watchlist Execution*)?
7. **Unified AI Layer & Modularization:** Propose a minimal refactoring roadmap (P0/P1/P2) to split `themeRadarService.ts` / `theme-radar.js`, unify the 4 inline NIM/Gemini clients onto strict `json_schema` + retry-before-fallback, and feed structured v2 `CTLS`/`GUID`/Concall Audit catalysts straight into Theme Radar.
