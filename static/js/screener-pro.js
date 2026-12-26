/* ============================================================================
   Master Screener Pro — Institutional Terminal Controller
   Features:
   1. Docked Split-Pane Setup Inspector (Live Candlestick + EMA 10/21/50/200,
      Technical Telemetry, Cross-Engine Confluence + 72h News, 1R Sizer + Journal)
   2. Visual Chart Grid Mode (3–4 col mini candlestick scanner with concurrency cap)
   3. AI Natural-Language Screener (POST /api/v1/screener/ai-parse)
   4. Pro Playbook Presets + Saved Custom Screens (localStorage)
   5. Collapsible Sector Rotation & Theme Cluster Summary Strip
   6. Slide-Over Filter Builder Drawer + Cross-Engine Filters
   7. Keyboard Triage (J/K, Enter, W, G, F, I, /, Esc) + Charts Queue Handoff
   ============================================================================ */
(function () {
    'use strict';

    const CUSTOM_SCREENS_KEY = 'ms_custom_screens_v1';
    const PREFS_KEY = 'ms_screener_pro_prefs_v1';
    const CACHE_TTL_MS = 120 * 1000;
    const GRID_MAX_CONCURRENCY = 4;

    const state = {
        viewMode: 'table', // 'table' | 'grid'
        inspectorOpen: true,
        sectorStripCollapsed: false,
        activeTicker: null,
        activeTf: '1d',
        confluenceMin: 0,
        requiredEngines: new Set(),
        deliveryMin: null,
        deltaOnly: false,
        playbookMode: 'daily', // 'daily' | 'weekly'
        swingPlaybookFilter: null, // null | 'tb' | 'pb10' | 'pb20' | 'w3t' | 'wpb10' | 'wbo'
        activeStopPreset: 'atr15',
        aiSectors: null, // null or Set<string>
        activePlaybook: 'all',
        filtered: [],
        allStocks: [],
        currentPage: 1,
        itemsPerPage: 25,
        capital: 500000,
        riskPct: 1.0,
        initialized: false
    };

    const swingPlaybookState = {
        loaded: false,
        warming: false,
        loading: false,
        items: {},
        counts: { pb10: 0, pb20: 0, tb: 0, w3t: 0, wpb10: 0, wbo: 0 },
        lastCompletedWeekEnd: null,
        retryTimer: null,
        promise: null
    };

    function getSwingPlaybookEntry(stockOrSym) {
        const raw = (stockOrSym && typeof stockOrSym === 'object')
            ? (stockOrSym.clean_ticker || stockOrSym.name || stockOrSym.ticker || '')
            : stockOrSym;
        const sym = String(raw || '').trim().split(':').pop().replace(/\.(NS|BO)$/i, '').trim().toUpperCase();
        return sym ? (swingPlaybookState.items[sym] || null) : null;
    }

    function loadSwingPlaybooks(force = false) {
        if (swingPlaybookState.promise && !force) return swingPlaybookState.promise;
        swingPlaybookState.loading = true;
        const url = force ? '/api/screener/swing-playbooks?force=1' : '/api/screener/swing-playbooks';
        const p = fetch(url)
            .then(r => (r.ok ? r.json() : null))
            .then(data => {
                if (!data || !data.success) return null;
                swingPlaybookState.items = (data.items && typeof data.items === 'object') ? data.items : {};
                swingPlaybookState.counts = data.counts || { pb10: 0, pb20: 0, tb: 0, w3t: 0, wpb10: 0, wbo: 0 };
                swingPlaybookState.lastCompletedWeekEnd = data.lastCompletedWeekEnd || null;
                swingPlaybookState.warming = Boolean(data.warming);
                swingPlaybookState.loaded = true;
                updateSwingPlaybookButtonTooltips();
                if (state.swingPlaybookFilter) {
                    getBridge()?.applyAndRender();
                }
                if (swingPlaybookState.warming && !swingPlaybookState.retryTimer) {
                    swingPlaybookState.retryTimer = setTimeout(() => {
                        swingPlaybookState.retryTimer = null;
                        loadSwingPlaybooks(false);
                    }, 6000);
                }
                return data;
            })
            .catch(() => null)
            .finally(() => {
                swingPlaybookState.loading = false;
                swingPlaybookState.promise = null;
            });
        swingPlaybookState.promise = p;
        return p;
    }

    function formatFridayShort(ymd) {
        if (!ymd || typeof ymd !== 'string') return '';
        const dt = new Date(`${ymd}T00:00:00Z`);
        if (isNaN(dt.getTime())) return ymd;
        return new Intl.DateTimeFormat('en-IN', {
            timeZone: 'UTC',
            weekday: 'short',
            day: 'numeric',
            month: 'short'
        }).format(dt);
    }

    const WEEKLY_PLAYBOOK_IDS = new Set(['weekly-3-tight', 'weekly-pullback-10', 'weekly-breakout']);
    const DAILY_PLAYBOOK_IDS = new Set([
        'a-plus-confluence', 'minervini-vcp', 'pocket-pivot', 'high-tight-flag',
        'near-52w-breakout', 'delivery-accum', 'earnings-safe-coil',
        'tight-base', 'pullback-10-ema', 'pullback-20-ema'
    ]);

    function setPlaybookMode(mode, opts = {}) {
        const next = mode === 'weekly' ? 'weekly' : 'daily';
        state.playbookMode = next;
        document.querySelectorAll('#sp-pb-mode-toggle [data-pb-mode]').forEach(btn => {
            const act = btn.dataset.pbMode === next;
            btn.classList.toggle('active', act);
            btn.setAttribute('aria-selected', act ? 'true' : 'false');
        });
        document.getElementById('sp-pb-daily-group')?.classList.toggle('hidden', next !== 'daily');
        document.getElementById('sp-pb-weekly-group')?.classList.toggle('hidden', next !== 'weekly');

        // Clear hidden active playbook when the user explicitly switches Daily <-> Weekly
        if (!opts.preserveFilter && state.activePlaybook && state.activePlaybook !== 'all') {
            const hideActive = (next === 'weekly' && DAILY_PLAYBOOK_IDS.has(state.activePlaybook))
                || (next === 'daily' && WEEKLY_PLAYBOOK_IDS.has(state.activePlaybook));
            if (hideActive) {
                applyFilterSnapshot(PRO_PLAYBOOKS.all, 'all');
                setPlaybookMode(next, { preserveFilter: true });
                return;
            }
        }
        updateSwingPlaybookButtonTooltips();
    }

    function computeLiveSwingCounts() {
        const fallback = swingPlaybookState.counts || { pb10: 0, pb20: 0, tb: 0, w3t: 0, wpb10: 0, wbo: 0 };
        if (!Array.isArray(state.allStocks) || !state.allStocks.length || !swingPlaybookState.loaded) {
            return fallback;
        }
        const live = { pb10: 0, pb20: 0, tb: 0, w3t: 0, wpb10: 0, wbo: 0 };
        for (const stock of state.allStocks) {
            const entry = getSwingPlaybookEntry(stock);
            if (!entry) continue;
            const rs = Number(stock.rs_rating ?? stock.rs ?? NaN);
            if (Number.isFinite(rs) && rs < 70) continue;
            const hi52 = Number(stock.price_52_week_high || 0);
            const close = Number(stock.close || stock.price || 0);
            const dailyOk = !(hi52 > 0 && close > 0 && close < hi52 * 0.75);
            if (dailyOk) {
                if (entry.tb) live.tb++;
                if (entry.pb10) live.pb10++;
                if (entry.pb20) live.pb20++;
            }
            if (entry.w3t) live.w3t++;
            if (entry.wpb10) live.wpb10++;
            if (entry.wbo) live.wbo++;
        }
        return live;
    }

    function updateSwingPlaybookButtonTooltips() {
        const map = [
            { pb: 'tight-base', key: 'tb', base: 'RS ≥ 70 · ≤25% off 52W · Rising 50 SMA · 10D range ≤8% & quiet volume' },
            { pb: 'pullback-10-ema', key: 'pb10', base: 'Close ±2% of rising 10 EMA · ≥3% off 20D high · ≥20% prior 63D run · RS ≥ 70' },
            { pb: 'pullback-20-ema', key: 'pb20', base: 'Close ±2% of rising 20 EMA · ≥3% off 20D high · ≥20% prior 63D run · RS ≥ 70' },
            { pb: 'weekly-3-tight', key: 'w3t', base: 'Last 3 finished Friday closes within 1.5% · RS ≥ 70 · Close > rising 30W SMA' },
            { pb: 'weekly-pullback-10', key: 'wpb10', base: 'Close ±3% of rising 10W SMA (>30W) · ≥5% under 10W high close · RS ≥ 70' },
            { pb: 'weekly-breakout', key: 'wbo', base: 'Close above prior 10W high · Weekly vol ≥ 1.5× 50W avg · RS ≥ 70' }
        ];
        const counts = computeLiveSwingCounts();
        const hasItems = Object.keys(swingPlaybookState.items || {}).length > 0;
        map.forEach(({ pb, key, base }) => {
            const btn = document.querySelector(`#sp-playbook-strip .sp-playbook-btn[data-playbook="${pb}"]`);
            if (!btn) return;
            const cntEl = btn.querySelector(`[data-pb-count="${key}"]`);
            if (swingPlaybookState.warming && !hasItems) {
                btn.title = `${base} (computing finished bars…)`;
                if (cntEl) cntEl.textContent = '';
            } else if (swingPlaybookState.loaded) {
                const cnt = Number(counts[key] || 0);
                btn.title = `${base} — ${cnt} match${cnt === 1 ? '' : 'es'} in active scan`;
                if (cntEl) cntEl.textContent = String(cnt);
            }
        });
        const weekMeta = document.getElementById('sp-pb-week-meta');
        if (weekMeta) {
            if (swingPlaybookState.lastCompletedWeekEnd) {
                weekMeta.textContent = `Week ending ${formatFridayShort(swingPlaybookState.lastCompletedWeekEnd)}`;
            } else if (swingPlaybookState.warming) {
                weekMeta.textContent = 'Computing finished weeks…';
            } else {
                weekMeta.textContent = '';
            }
        }
    }

    const candleCache = new Map();
    const intelCache = new Map();
    const gridCharts = new Map();

    let inspChart = null;
    let inspResizeObserver = null;
    let inspLoadSeq = 0;
    let gridRenderSeq = 0;
    let alertPopoverOpen = false;

    // ── Storage Helpers (localStorage only — never cookies) ──
    function readJson(key, fallback) {
        try {
            const raw = window.safeStorage ? window.safeStorage.getItem(key) : localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed != null ? parsed : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function writeJson(key, val) {
        try {
            const str = JSON.stringify(val);
            if (window.safeStorage) window.safeStorage.setItem(key, str);
            else localStorage.setItem(key, str);
        } catch (_) {}
    }

    function loadPrefs() {
        const p = readJson(PREFS_KEY, {});
        if (typeof p.inspectorOpen === 'boolean') state.inspectorOpen = p.inspectorOpen;
        if (typeof p.sectorStripCollapsed === 'boolean') state.sectorStripCollapsed = p.sectorStripCollapsed;
        if (Number.isFinite(Number(p.capital)) && Number(p.capital) > 0) state.capital = Number(p.capital);
        if (Number.isFinite(Number(p.riskPct)) && Number(p.riskPct) > 0) state.riskPct = Number(p.riskPct);
    }

    function savePrefs() {
        writeJson(PREFS_KEY, {
            inspectorOpen: state.inspectorOpen,
            sectorStripCollapsed: state.sectorStripCollapsed,
            capital: state.capital,
            riskPct: state.riskPct
        });
    }

    function esc(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function cleanSym(raw) {
        return String(raw || '').replace(/\.NS$|\.BO$/i, '').trim().toUpperCase();
    }

    function toast(msg, type = 'info') {
        if (typeof window.showToast === 'function') {
            window.showToast(msg, type);
        }
    }

    function fmtNum(v, decimals = 2) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '—';
        return n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    }

    function fmtPrice(v) {
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) return '—';
        return '₹' + fmtNum(n, 2);
    }

    function fmtMktCap(cr) {
        const n = Number(cr);
        if (!Number.isFinite(n) || n <= 0) return '—';
        if (n >= 100000) return `₹${(n / 100000).toFixed(2)}L Cr`;
        return `₹${Math.round(n).toLocaleString('en-IN')} Cr`;
    }

    function isScreenerActive() {
        const view = document.getElementById('view-screener');
        return !!(view && view.classList.contains('active'));
    }

    function getBridge() {
        return window.ScreenerBridge || null;
    }

    function findStock(ticker) {
        const sym = cleanSym(ticker);
        const list = state.filtered.length ? state.filtered : (getBridge()?.getFiltered() || []);
        let found = list.find(s => cleanSym(s.clean_ticker || s.ticker) === sym);
        if (!found) {
            const all = state.allStocks.length ? state.allStocks : (getBridge()?.getStocks() || []);
            found = all.find(s => cleanSym(s.clean_ticker || s.ticker) === sym);
        }
        return found || null;
    }

    // ── Theme-Aware Chart Palette Helper ──
    function getChartThemeColors() {
        const cs = getComputedStyle(document.documentElement);
        const bg = cs.getPropertyValue('--surface-canvas').trim() || '#090d16';
        const text = cs.getPropertyValue('--text-institutional-secondary').trim() || '#94a3b8';
        const dim = cs.getPropertyValue('--text-institutional-muted').trim() || '#64748b';
        const border = cs.getPropertyValue('--border-hairline').trim() || 'rgba(148, 163, 184, 0.14)';
        return { bg, text, dim, border };
    }

    // ── LightweightCharts v5 + v4 Universal Series Helper ──
    function addChartSeries(chart, type, options) {
        const lc = window.LightweightCharts;
        if (lc && lc[type + 'Series'] && typeof chart.addSeries === 'function') {
            return chart.addSeries(lc[type + 'Series'], options);
        }
        const legacyFn = chart['add' + type + 'Series'];
        if (typeof legacyFn === 'function') {
            return legacyFn.call(chart, options);
        }
        throw new Error(`Unsupported chart series type: ${type}`);
    }

    // ── Technical Indicator Math (EMA) ──
    function calcEMA(candles, period) {
        if (!Array.isArray(candles) || candles.length < period) return [];
        const k = 2 / (period + 1);
        let sum = 0;
        for (let i = 0; i < period; i++) sum += Number(candles[i].close || 0);
        let ema = sum / period;
        const out = [{ time: candles[period - 1].time, value: ema }];
        for (let i = period; i < candles.length; i++) {
            const c = Number(candles[i].close || 0);
            ema = c * k + ema * (1 - k);
            out.push({ time: candles[i].time, value: ema });
        }
        return out;
    }

    // ── Shared Candle & Intel Caching Fetchers ──
    async function fetchCandlesCached(ticker, interval = '1d', range = '6m') {
        const sym = cleanSym(ticker);
        const key = `${sym}_${interval}_${range}`;
        const hit = candleCache.get(key);
        if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
            return hit.data;
        }
        const url = `/api/v1/chart/candles/${encodeURIComponent(sym)}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(range)}`;
        const res = await fetch(url);
        if (!res.ok) {
            throw new Error(`Candle fetch failed (${res.status})`);
        }
        const json = await res.json();
        candleCache.set(key, { ts: Date.now(), data: json });
        return json;
    }

    async function fetchIntelCached(ticker) {
        const sym = cleanSym(ticker);
        const hit = intelCache.get(sym);
        if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
            return hit.data;
        }
        const res = await fetch(`/api/v1/chart/intel/${encodeURIComponent(sym)}`);
        if (!res.ok) return null;
        const json = await res.json();
        intelCache.set(sym, { ts: Date.now(), data: json });
        return json;
    }

    // ── Cross-Engine & Extra Filter Predicate (called by app.js filterAndRender) ──
    function matchesExtraFilters(stock) {
        if (!stock) return false;

        // Multi-sector filter from AI Screener
        if (state.aiSectors && state.aiSectors.size > 0) {
            const sec = String(stock.sector || '').trim().toLowerCase();
            if (!state.aiSectors.has(sec)) return false;
        }

        // Minimum confluence engine count
        if (state.confluenceMin > 0) {
            const c = Number(stock.confluence_count || (Array.isArray(stock.active_engines) ? stock.active_engines.length : 0));
            if (c < state.confluenceMin) return false;
        }

        // Required specific engines
        if (state.requiredEngines.size > 0) {
            const activeSet = new Set(Array.isArray(stock.active_engines) ? stock.active_engines : []);
            for (const eng of state.requiredEngines) {
                if (eng === 'NEWS') {
                    if (!(Number(stock.news_count_72h || 0) > 0)) return false;
                } else if (!activeSet.has(eng)) {
                    return false;
                }
            }
        }

        // Minimum Delivery %
        if (state.deliveryMin !== null && Number.isFinite(state.deliveryMin)) {
            const deliv = Number(stock.delivery_pct);
            if (!Number.isFinite(deliv) || deliv < state.deliveryMin) return false;
        }

        // Fresh Scan Delta filter (New Entry / Upgraded / Breakout Zone)
        if (state.deltaOnly) {
            if (!(stock.scanDelta && stock.scanDelta.message)) return false;
        }

        // Exact Daily & Finished-Friday Weekly Swing Playbooks
        if (state.swingPlaybookFilter) {
            const entry = getSwingPlaybookEntry(stock);
            if (!entry || !entry[state.swingPlaybookFilter]) return false;
            const rs = Number(stock.rs_rating ?? stock.rs ?? NaN);
            if (Number.isFinite(rs) && rs < 70) return false;
            const isDailyPb = state.swingPlaybookFilter === 'tb' || state.swingPlaybookFilter === 'pb10' || state.swingPlaybookFilter === 'pb20';
            if (isDailyPb) {
                const hi52 = Number(stock.price_52_week_high || 0);
                const close = Number(stock.close || stock.price || 0);
                if (hi52 > 0 && close > 0 && close < hi52 * 0.75) return false;
            }
        }

        return true;
    }

    function getExtraFilterCount() {
        let c = 0;
        if (state.confluenceMin > 0) c++;
        c += state.requiredEngines.size;
        if (state.deliveryMin !== null && Number.isFinite(state.deliveryMin)) c++;
        if (state.deltaOnly) c++;
        if (state.swingPlaybookFilter) c++;
        if (state.aiSectors && state.aiSectors.size > 0) c++;
        return c;
    }

    function syncProFilterUI() {
        document.querySelectorAll('#sp-confluence-min-group [data-conf-min]').forEach(btn => {
            btn.classList.toggle('active', Number(btn.dataset.confMin) === state.confluenceMin);
        });
        document.querySelectorAll('#sp-engine-toggles [data-engine]').forEach(btn => {
            btn.classList.toggle('active', state.requiredEngines.has(btn.dataset.engine));
        });
        const delivInput = document.getElementById('sp-filter-delivery-min');
        if (delivInput) {
            delivInput.value = state.deliveryMin !== null && Number.isFinite(state.deliveryMin) ? String(state.deliveryMin) : '';
        }
        document.getElementById('sp-delta-only-btn')?.classList.toggle('active', state.deltaOnly);
        document.querySelectorAll('#sp-playbook-strip .sp-playbook-btn').forEach(btn => {
            const pb = btn.dataset.playbook || btn.dataset.customScreenId;
            btn.classList.toggle('active', pb === state.activePlaybook);
        });
        syncFundamentalsAccordionBadge();
    }

    function syncFundamentalsAccordionBadge() {
        const ids = [
            'filter-mktcap-min', 'filter-mktcap-max',
            'filter-pe-min', 'filter-pe-max',
            'filter-roe-min', 'filter-roe-max',
            'filter-rev-growth-min', 'filter-rev-growth-max'
        ];
        let activeCount = 0;
        ids.forEach(id => {
            const val = document.getElementById(id)?.value;
            if (val !== undefined && val !== '') activeCount++;
        });
        const badge = document.getElementById('sp-fund-active-badge');
        if (badge) {
            badge.textContent = String(activeCount);
            badge.classList.toggle('hidden', activeCount === 0);
        }
        return activeCount;
    }

    function resetProFilters(fromClearAll = false) {
        state.confluenceMin = 0;
        state.requiredEngines.clear();
        state.deliveryMin = null;
        state.deltaOnly = false;
        state.swingPlaybookFilter = null;
        state.aiSectors = null;
        state.activePlaybook = 'all';
        syncProFilterUI();
        hideAiBanner();
        if (!fromClearAll && getBridge()) {
            getBridge().applyAndRender();
        }
    }

    // ── Slide-Over Filter Builder Drawer ──
    function openFilterDrawer() {
        document.getElementById('sp-filter-drawer')?.classList.add('open');
        document.getElementById('sp-filter-backdrop')?.classList.add('open');
    }

    function closeFilterDrawer() {
        document.getElementById('sp-filter-drawer')?.classList.remove('open');
        document.getElementById('sp-filter-backdrop')?.classList.remove('open');
    }

    function toggleFilterDrawer() {
        const drawer = document.getElementById('sp-filter-drawer');
        if (drawer?.classList.contains('open')) closeFilterDrawer();
        else openFilterDrawer();
    }

    // ── View Mode Switcher (Table vs Visual Chart Grid) ──
    function setViewMode(mode) {
        if (mode !== 'table' && mode !== 'grid') return;
        state.viewMode = mode;

        document.getElementById('sp-view-table')?.classList.toggle('active', mode === 'table');
        document.getElementById('sp-view-grid')?.classList.toggle('active', mode === 'grid');

        const rrOpen = document.getElementById('rr-setups-container')?.style.display === 'flex';
        const tableWrap = document.getElementById('main-table-container');
        const gridWrap = document.getElementById('sp-chart-grid-container');

        if (!rrOpen) {
            if (tableWrap) tableWrap.style.display = mode === 'table' ? '' : 'none';
            if (gridWrap) gridWrap.classList.toggle('hidden', mode !== 'grid');
        }

        if (mode === 'grid') {
            renderChartGrid();
        } else {
            destroyGridCharts();
        }
    }

    // ── Docked Split-Pane Inspector Toggle ──
    function toggleInspector(forceState) {
        state.inspectorOpen = typeof forceState === 'boolean' ? forceState : !state.inspectorOpen;
        savePrefs();
        const split = document.getElementById('sp-workspace-split');
        const btn = document.getElementById('sp-btn-toggle-inspector');
        split?.classList.toggle('inspector-closed', !state.inspectorOpen);
        btn?.classList.toggle('active', state.inspectorOpen);

        if (state.inspectorOpen) {
            if (!state.activeTicker && state.filtered.length > 0) {
                inspectStock(state.filtered[0].clean_ticker);
            } else if (inspChart) {
                requestAnimationFrame(() => resizeInspectorChart());
            }
        }
        if (state.viewMode === 'grid') {
            requestAnimationFrame(() => resizeGridCharts());
        }
    }

    function resizeInspectorChart() {
        const box = document.getElementById('sp-insp-chart-box');
        if (inspChart && box && box.clientWidth > 20 && box.clientHeight > 20) {
            inspChart.applyOptions({ width: box.clientWidth, height: box.clientHeight });
        }
    }

    let inspVolCtx = null;
    function destroyInspectorChart() {
        inspVolCtx = null;
        const volHud = document.getElementById('sp-insp-vol-hud');
        if (volHud) {
            volHud.classList.add('hidden');
            volHud.innerHTML = '';
        }
        if (inspResizeObserver) {
            try { inspResizeObserver.disconnect(); } catch (_) {}
            inspResizeObserver = null;
        }
        if (inspChart) {
            try { inspChart.remove(); } catch (_) {}
            inspChart = null;
        }
    }

    // ── Docked Setup Inspector Rendering ──
    function inspectStock(ticker) {
        const sym = cleanSym(ticker);
        if (!sym) return;
        const stock = findStock(sym);
        state.activeTicker = sym;
        alertPopoverOpen = false;
        removeInlineAlertBar();

        // Highlight active table row & chart grid card
        document.querySelectorAll('#table-body tr[data-ticker]').forEach(tr => {
            tr.classList.toggle('sp-row-active', cleanSym(tr.dataset.ticker) === sym);
        });
        document.querySelectorAll('#sp-chart-grid .sp-chart-card').forEach(card => {
            card.classList.toggle('active', cleanSym(card.dataset.ticker) === sym);
        });

        // If inspector was closed, keep selection updated; user may toggle it open anytime
        const symEl = document.getElementById('sp-insp-symbol');
        const subEl = document.getElementById('sp-insp-sub');
        const cmpEl = document.getElementById('sp-insp-cmp');
        const chgEl = document.getElementById('sp-insp-chg');

        const price = Number(stock?.close || stock?.price || 0);
        const chg = Number(stock?.change || 0);
        if (symEl) symEl.textContent = sym;
        if (subEl) {
            const taxMeta = window.StockTaxonomy ? window.StockTaxonomy.getMeta(sym) : null;
            const descTxt = stock?.description || '';
            subEl.textContent = descTxt || (!taxMeta && stock?.sector ? stock.sector : 'NSE Equity');
            subEl.title = descTxt || subEl.textContent;
            let taxSlot = document.getElementById('sp-insp-tax-slot');
            if (!taxSlot && subEl.parentNode) {
                taxSlot = document.createElement('div');
                taxSlot.id = 'sp-insp-tax-slot';
                taxSlot.style.cssText = 'margin-top:2px;min-width:0;overflow:hidden;';
                subEl.parentNode.insertBefore(taxSlot, subEl.nextSibling);
            }
            if (taxSlot && window.StockTaxonomy) {
                taxSlot.innerHTML = window.StockTaxonomy.renderBreadcrumb(sym, { fallbackSector: stock?.sector || '' });
            }
        }
        if (cmpEl) cmpEl.textContent = fmtPrice(price);
        if (chgEl) {
            const sign = chg > 0 ? '+' : '';
            chgEl.textContent = Number.isFinite(chg) ? `${sign}${chg.toFixed(2)}%` : '—';
            chgEl.style.color = chg >= 0 ? '#10b981' : '#ef4444';
        }

        const nseRiskSlot = document.getElementById('sp-insp-nse-risk');
        if (nseRiskSlot) {
            nseRiskSlot.innerHTML = window.NseRisk ? window.NseRisk.renderInspectorCard(sym) : '';
        }

        renderInspectorTelemetry(stock);
        renderInspectorConfluenceBase(stock);
        seedInspectorSizer(stock);

        if (state.inspectorOpen) {
            loadInspectorChart(sym, state.activeTf);
            loadInspectorDeepIntel(sym, stock);
        }
    }

    function renderInspectorTelemetry(stock) {
        const container = document.getElementById('sp-insp-telemetry');
        if (!container) return;
        if (!stock) {
            container.innerHTML = `<div class="sp-kv-item"><span class="sp-kv-label">Status</span><span class="sp-kv-val">—</span></div>`;
            return;
        }

        const swing = stock.swingscore != null ? Number(stock.swingscore).toFixed(1) : '—';
        const ims = stock.intraday_score != null ? Number(stock.intraday_score).toFixed(1) : '—';
        const rvol = stock.relative_volume != null ? `${Number(stock.relative_volume).toFixed(2)}x` : '—';
        const atr = stock.atr_pct != null ? `${Number(stock.atr_pct).toFixed(2)}%` : '—';

        const hi52 = Number(stock.price_52_week_high || 0);
        const cmp = Number(stock.close || 0);
        const dist52 = (hi52 > 0 && cmp > 0) ? `${(((cmp - hi52) / hi52) * 100).toFixed(1)}%` : '—';

        const deliv = stock.delivery_pct != null && Number.isFinite(Number(stock.delivery_pct))
            ? `${Number(stock.delivery_pct).toFixed(1)}%`
            : '—';
        const mcap = fmtMktCap(stock.mkt_cap_cr);

        const rsNum = stock.rs_rating != null && Number.isFinite(Number(stock.rs_rating))
            ? Math.round(Number(stock.rs_rating))
            : null;
        const rsColor = rsNum != null
            ? (rsNum >= 90 ? 'var(--accent-green, #10b981)' : rsNum >= 80 ? 'var(--accent-blue, #38bdf8)' : rsNum >= 60 ? 'var(--text-institutional-primary, #f1f5f9)' : 'var(--text-institutional-secondary, #94a3b8)')
            : 'var(--text-institutional-secondary, #94a3b8)';
        const rsTopPct = rsNum != null ? Math.max(1, 100 - rsNum) : null;
        const rsBlueStar = (rsNum != null && (stock.rs_blue_dot || stock.is_rs_blue_dot)) ? ' ★' : '';
        const rsDisplay = rsNum != null ? `${rsNum} · Top ${rsTopPct}%${rsBlueStar}` : '—';

        const rvolColor = Number(stock.relative_volume) >= 1.8 ? 'var(--accent-green, #10b981)' : 'var(--text-institutional-primary, #f1f5f9)';
        const distColor = (hi52 > 0 && cmp >= hi52 * 0.96) ? 'var(--accent-blue, #38bdf8)' : 'var(--text-institutional-primary, #f1f5f9)';

        container.innerHTML = `
            <div class="sp-kv-item" title="${rsNum != null ? `IBD RS Rating: ${rsNum}/99 — outperforms ${rsNum}% of NSE equities` : 'RS Rating unavailable'}">
                <span class="sp-kv-label">RS Rating</span>
                <span class="sp-kv-val sp-mono" style="color:${rsColor};">${esc(rsDisplay)}</span>
            </div>
            <div class="sp-kv-item">
                <span class="sp-kv-label">Swing / IMS</span>
                <span class="sp-kv-val">${esc(swing)} / ${esc(ims)}</span>
            </div>
            <div class="sp-kv-item">
                <span class="sp-kv-label">RVOL (10d)</span>
                <span class="sp-kv-val" style="color:${rvolColor};">${esc(rvol)}</span>
            </div>
            <div class="sp-kv-item">
                <span class="sp-kv-label">ATR %</span>
                <span class="sp-kv-val">${esc(atr)}</span>
            </div>
            <div class="sp-kv-item">
                <span class="sp-kv-label">From 52W High</span>
                <span class="sp-kv-val" style="color:${distColor};">${esc(dist52)}</span>
            </div>
            <div class="sp-kv-item">
                <span class="sp-kv-label">Delivery %</span>
                <span class="sp-kv-val">${esc(deliv)}</span>
            </div>
            <div class="sp-kv-item">
                <span class="sp-kv-label">Mkt Cap</span>
                <span class="sp-kv-val">${esc(mcap)}</span>
            </div>
        `;
    }

    function renderInspectorConfluenceBase(stock, intel = null) {
        const countEl = document.getElementById('sp-insp-conf-count');
        const listEl = document.getElementById('sp-insp-engines');
        const newsEl = document.getElementById('sp-insp-news');
        if (!listEl) return;

        const ce = intel?.cross_engine || {};
        const mcsScore = intel?.mcs?.score ?? ce.mcs_score ?? stock?.mcs_score ?? null;
        const mcsTier = intel?.mcs?.tier ?? ce.mcs_tier ?? stock?.mcs_tier ?? null;
        const epActive = Boolean(intel?.ep?.active ?? ce.ep_active ?? stock?.ep_active);
        const epGap = intel?.ep?.gap_pct ?? ce.ep_gap_pct ?? stock?.ep_gap_pct ?? null;
        const bsActive = Boolean(intel?.bull_snort?.active ?? ce.bs_active ?? stock?.bs_active);
        const mybActive = Boolean(intel?.myb?.active ?? ce.myb_active ?? stock?.myb_active);
        const mybYears = intel?.myb?.years_below_ath ?? ce.myb_years ?? stock?.myb_years ?? null;
        const rrgQuad = intel?.rrg?.quadrant ?? ce.rrg_quadrant ?? stock?.rrg_quadrant ?? null;
        const rrgFav = rrgQuad === 'Leading' || rrgQuad === 'Improving';

        let activeCount = 0;
        if (mcsScore != null && Number(mcsScore) >= 65) activeCount++;
        if (epActive) activeCount++;
        if (bsActive) activeCount++;
        if (mybActive) activeCount++;
        if (rrgFav) activeCount++;

        if (countEl) {
            countEl.textContent = `${activeCount} / 5`;
            countEl.style.color = activeCount >= 3 ? '#10b981' : (activeCount >= 1 ? '#60a5fa' : '#64748b');
        }

        const mcsTxt = mcsScore != null ? `${Number(mcsScore).toFixed(0)} (${mcsTier || 'Rated'})` : 'Not Ranked';
        const mcsClr = mcsScore != null && Number(mcsScore) >= 65 ? '#60a5fa' : '#64748b';

        const epTxt = epActive ? (epGap != null ? `Active (+${Number(epGap).toFixed(1)}% Gap)` : 'Active Pivot') : 'Inactive';
        const epClr = epActive ? '#10b981' : '#64748b';

        const bsTxt = bsActive ? 'Confirmed Signal' : 'Inactive';
        const bsClr = bsActive ? '#f59e0b' : '#64748b';

        const mybTxt = mybActive ? `${mybYears ? mybYears + 'Y ' : ''}Breakout` : 'Inactive';
        const mybClr = mybActive ? '#a78bfa' : '#64748b';

        const rrgTxt = rrgQuad || 'Unmapped';
        const rrgClr = rrgQuad === 'Leading' ? '#10b981'
            : (rrgQuad === 'Improving' ? '#38bdf8'
                : (rrgQuad === 'Weakening' ? '#f59e0b'
                    : (rrgQuad === 'Lagging' ? '#ef4444' : '#64748b')));

        listEl.innerHTML = `
            <div class="sp-engine-row"><span class="sp-engine-name">MCS™ Score</span><span class="sp-engine-status" style="color:${mcsClr};">${esc(mcsTxt)}</span></div>
            <div class="sp-engine-row"><span class="sp-engine-name">Episodic Pivot</span><span class="sp-engine-status" style="color:${epClr};">${esc(epTxt)}</span></div>
            <div class="sp-engine-row"><span class="sp-engine-name">Bull Snort</span><span class="sp-engine-status" style="color:${bsClr};">${esc(bsTxt)}</span></div>
            <div class="sp-engine-row"><span class="sp-engine-name">Multi-Year Breakout</span><span class="sp-engine-status" style="color:${mybClr};">${esc(mybTxt)}</span></div>
            <div class="sp-engine-row"><span class="sp-engine-name">Sector RRG</span><span class="sp-engine-status" style="color:${rrgClr};">${esc(rrgTxt)}</span></div>
        `;

        if (newsEl) {
            const articles = Array.isArray(intel?.news) ? intel.news.slice(0, 3) : [];
            if (articles.length > 0) {
                newsEl.innerHTML = articles.map(n => {
                    const headline = n.title || n.headline || 'NSE Announcement';
                    const src = n.source || n.category || 'NSE News';
                    const ts = n.published_at || n.date || '';
                    const href = n.url || n.link || '#';
                    const safeHref = /^https?:\/\//i.test(href) ? href : '#';
                    return `
                        <a class="sp-news-item" href="${esc(safeHref)}" ${safeHref !== '#' ? 'target="_blank" rel="noopener noreferrer"' : 'onclick="return false;"'}>
                            <span>${esc(headline)}</span>
                            <span class="sp-news-meta">${esc(src)}${ts ? ' · ' + esc(String(ts).slice(0, 16)) : ''}</span>
                        </a>
                    `;
                }).join('');
            } else if (stock?.news_top_catalyst) {
                newsEl.innerHTML = `<div class="sp-news-item"><span>${esc(stock.news_top_catalyst)}</span><span class="sp-news-meta">72h NSE Catalyst</span></div>`;
            } else {
                newsEl.innerHTML = '';
            }
        }
    }

    async function loadInspectorDeepIntel(sym, stock) {
        try {
            const intel = await fetchIntelCached(sym);
            if (state.activeTicker !== sym) return;
            if (intel) {
                renderInspectorConfluenceBase(stock, intel);
            }
        } catch (_) {}
    }

    async function loadInspectorChart(sym, tf = '1d') {
        const box = document.getElementById('sp-insp-chart-box');
        if (!box) return;
        const seq = ++inspLoadSeq;
        destroyInspectorChart();
        box.innerHTML = `<div class="sp-chart-card-skel">Loading ${esc(sym)} (${tf.toUpperCase()})...</div>`;

        if (!window.LightweightCharts) {
            box.innerHTML = `<div class="sp-chart-card-skel">Chart library unavailable</div>`;
            return;
        }

        try {
            const range = tf === '1wk' ? '2y' : '6m';
            const data = await fetchCandlesCached(sym, tf, range);
            if (seq !== inspLoadSeq || state.activeTicker !== sym) return;

            const candles = Array.isArray(data?.candles) ? data.candles : [];
            if (candles.length < 5) {
                box.innerHTML = `<div class="sp-chart-card-skel">Insufficient OHLCV history</div>`;
                return;
            }

            box.innerHTML = '';
            const w = box.clientWidth || 356;
            const h = box.clientHeight || 196;
            const theme = getChartThemeColors();

            inspChart = window.LightweightCharts.createChart(box, {
                width: w,
                height: h,
                layout: {
                    background: { type: 'solid', color: theme.bg },
                    textColor: theme.text,
                    fontFamily: "'IBM Plex Mono', monospace",
                    fontSize: 10
                },
                grid: {
                    vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
                    horzLines: { color: 'rgba(148, 163, 184, 0.06)' }
                },
                rightPriceScale: {
                    borderColor: theme.border,
                    scaleMargins: { top: 0.08, bottom: 0.22 }
                },
                timeScale: {
                    borderColor: theme.border,
                    timeVisible: false
                },
                crosshair: {
                    mode: 0
                }
            });

            const candleSeries = addChartSeries(inspChart, 'Candlestick', {
                upColor: '#10b981',
                downColor: '#ef4444',
                borderUpColor: '#10b981',
                borderDownColor: '#ef4444',
                wickUpColor: '#10b981',
                wickDownColor: '#ef4444'
            });
            candleSeries.setData(candles.map(c => ({
                time: c.time,
                open: Number(c.open),
                high: Number(c.high),
                low: Number(c.low),
                close: Number(c.close)
            })));

            const volSeries = addChartSeries(inspChart, 'Histogram', {
                priceFormat: { type: 'volume' },
                priceScaleId: 'sp_vol',
                lastValueVisible: false,
                priceLineVisible: false
            });
            inspChart.priceScale('sp_vol').applyOptions({
                scaleMargins: { top: 0.78, bottom: 0 }
            });
            const volMaSeries = addChartSeries(inspChart, 'Line', {
                color: 'rgba(226, 232, 240, 0.72)',
                lineWidth: 1.25,
                priceScaleId: 'sp_vol',
                lastValueVisible: false,
                priceLineVisible: false,
                crosshairMarkerVisible: false
            });

            // Dock Simple Volume Stats HUD below the chart box so candlesticks & price axis stay 100% unobstructed
            let volHudEl = document.getElementById('sp-insp-vol-hud');
            if (!volHudEl && box.parentNode) {
                volHudEl = document.createElement('div');
                volHudEl.id = 'sp-insp-vol-hud';
                box.parentNode.insertBefore(volHudEl, box.nextSibling);
            }
            if (volHudEl) {
                volHudEl.className = 'svpp-hud svpp-hud-inline hidden';
                volHudEl.innerHTML = '';
            }

            function renderInspectorVolume(barTimeKey) {
                const sv = window.MomentumSimpleVolume;
                if (!sv || !volSeries) return;
                const prof = sv.computeProfile(candles, { interval: tf });
                volSeries.setData(prof.bars);
                if (volMaSeries) {
                    const lineCol = prof.settings.mode === 'simple_pp' ? prof.palette.maLine : prof.palette.maLineStd;
                    volMaSeries.applyOptions({ color: lineCol });
                    volMaSeries.setData(prof.maPoints);
                }
                inspVolCtx = { candles, tf, volSeries, volMaSeries, volHudEl, sigMap: prof.sigMap, summary: prof.summary, refresh: () => renderInspectorVolume(null) };
                const activeSig = barTimeKey ? prof.sigMap.get(String(barTimeKey)) : null;
                const hudHtml = sv.renderHudHtml(prof.summary, activeSig, { compact: true, settings: prof.settings });
                if (volHudEl) {
                    if (hudHtml) {
                        volHudEl.innerHTML = hudHtml;
                        volHudEl.classList.remove('hidden');
                    } else {
                        volHudEl.classList.add('hidden');
                        volHudEl.innerHTML = '';
                    }
                }
            }

            if (window.MomentumSimpleVolume) {
                renderInspectorVolume(null);
                inspChart.subscribeCrosshairMove((param) => {
                    if (!inspVolCtx || !window.MomentumSimpleVolume) return;
                    const cfg = window.MomentumSimpleVolume.getSettings();
                    if (!cfg.showStatsHud) return;
                    const activeSig = param && param.time != null ? inspVolCtx.sigMap.get(String(param.time)) : null;
                    const html = window.MomentumSimpleVolume.renderHudHtml(inspVolCtx.summary, activeSig, { compact: true, settings: cfg });
                    if (html && inspVolCtx.volHudEl) {
                        inspVolCtx.volHudEl.innerHTML = html;
                        inspVolCtx.volHudEl.classList.remove('hidden');
                    }
                });
            } else {
                volSeries.setData(candles.map(c => ({
                    time: c.time,
                    value: Number(c.volume || 0),
                    color: Number(c.close) >= Number(c.open) ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)'
                })));
            }

            const emaDefs = [
                { p: 10, color: '#38bdf8' },
                { p: 21, color: '#f59e0b' },
                { p: 50, color: '#a78bfa' },
                { p: 200, color: '#ef4444' }
            ];
            const lastEma = {};
            emaDefs.forEach(({ p, color }) => {
                const pts = calcEMA(candles, p);
                if (pts.length > 2) {
                    lastEma[p] = pts[pts.length - 1].value;
                    const line = addChartSeries(inspChart, 'Line', {
                        color,
                        lineWidth: 1.25,
                        priceLineVisible: false,
                        lastValueVisible: false,
                        crosshairMarkerVisible: false
                    });
                    line.setData(pts);
                }
            });

            // Update live EMA Trend Alignment readout
            const stackEl = document.getElementById('sp-insp-ema-stack');
            if (stackEl) {
                const lastClose = Number(candles[candles.length - 1].close || 0);
                const e10 = lastEma[10];
                const e21 = lastEma[21];
                const e50 = lastEma[50];
                const e200 = lastEma[200];
                let label = 'Mixed Stack';
                let cls = 'is-mixed';
                if (e10 && e21 && e50 && lastClose > e10 && e10 > e21 && e21 > e50 && (!e200 || e50 > e200)) {
                    label = e200 ? 'Stage 2 · 10>21>50>200' : 'Stage 2 · 10>21>50';
                    cls = 'is-stage2';
                } else if (e21 && e50 && lastClose > e21 && e21 > e50) {
                    label = 'Uptrend · Above 21/50';
                    cls = 'is-stage2';
                } else if (e21 && e50 && lastClose >= e50 * 0.985 && lastClose <= e21 * 1.01) {
                    label = 'Pullback to 21/50 EMA';
                    cls = 'is-pullback';
                } else if (e50 && lastClose > e50) {
                    label = 'Above 50 EMA';
                    cls = 'is-mixed';
                } else if (e50 && lastClose < e50) {
                    label = 'Below 50 EMA';
                    cls = 'is-mixed';
                }
                stackEl.textContent = label;
                stackEl.className = `sp-ema-stack-badge ${cls}`;
                const tipBits = [10, 21, 50, 200]
                    .filter(p => Number.isFinite(lastEma[p]))
                    .map(p => `EMA${p}: ₹${lastEma[p].toFixed(1)}`);
                stackEl.title = tipBits.join(' · ');
            }

            inspChart.timeScale().fitContent();

            if (typeof ResizeObserver !== 'undefined') {
                inspResizeObserver = new ResizeObserver(() => resizeInspectorChart());
                inspResizeObserver.observe(box);
            }
        } catch (err) {
            if (seq !== inspLoadSeq) return;
            box.innerHTML = `<div class="sp-chart-card-skel">Chart unavailable</div>`;
        }
    }

    // ── Instant 1R Position Sizer & Smart Stop Presets ──
    function syncStopPresetButtons(preset) {
        state.activeStopPreset = preset || '';
        document.querySelectorAll('#sp-stop-presets [data-stop-preset]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.stopPreset === state.activeStopPreset);
        });
    }

    function applyStopPreset(preset) {
        const stock = findStock(state.activeTicker);
        const entryEl = document.getElementById('sp-sizer-entry');
        const stopEl = document.getElementById('sp-sizer-stop');
        const entry = Number(entryEl?.value || stock?.close || stock?.price || 0);
        if (!Number.isFinite(entry) || entry <= 0) return;

        const atrPct = Number(stock?.atr_pct);
        const validAtr = Number.isFinite(atrPct) && atrPct > 0.4;
        let stopVal = entry * 0.95;

        if (preset === 'atr1') {
            stopVal = validAtr ? entry * (1 - atrPct / 100) : entry * 0.97;
        } else if (preset === 'atr15') {
            stopVal = validAtr ? entry * (1 - (atrPct / 100) * 1.5) : entry * 0.95;
        } else if (preset === 'daylow') {
            const dayLow = Number(stock?.low);
            if (Number.isFinite(dayLow) && dayLow > 0 && dayLow < entry * 0.998) {
                stopVal = dayLow;
            } else {
                stopVal = validAtr ? entry * (1 - atrPct / 100) : entry * 0.97;
                toast('Session low unavailable or at CMP — used 1× ATR stop', 'info');
            }
        } else if (preset === 'pct5') {
            stopVal = entry * 0.95;
        }

        if (stopEl) stopEl.value = Math.max(0.05, stopVal).toFixed(2);
        syncStopPresetButtons(preset);
        recalcSizer();
    }

    function seedInspectorSizer(stock) {
        const capEl = document.getElementById('sp-sizer-capital');
        const riskEl = document.getElementById('sp-sizer-risk');
        const entryEl = document.getElementById('sp-sizer-entry');
        const stopEl = document.getElementById('sp-sizer-stop');
        const stackEl = document.getElementById('sp-insp-ema-stack');
        if (stackEl) {
            stackEl.textContent = '—';
            stackEl.className = 'sp-ema-stack-badge';
        }

        if (capEl) capEl.value = String(state.capital);
        if (riskEl) riskEl.value = String(state.riskPct);

        const cmp = Number(stock?.close || stock?.price || 0);
        if (cmp > 0) {
            if (entryEl) entryEl.value = cmp.toFixed(2);
            const preset = state.activeStopPreset || 'atr15';
            const atrPct = Number(stock?.atr_pct);
            const validAtr = Number.isFinite(atrPct) && atrPct > 0.4;
            let defaultStop = validAtr ? cmp * (1 - (atrPct / 100) * 1.5) : cmp * 0.95;
            if (preset === 'atr1') defaultStop = validAtr ? cmp * (1 - atrPct / 100) : cmp * 0.97;
            else if (preset === 'daylow' && Number(stock?.low) > 0 && Number(stock?.low) < cmp * 0.998) defaultStop = Number(stock.low);
            else if (preset === 'pct5') defaultStop = cmp * 0.95;

            if (stopEl) stopEl.value = Math.max(0.05, defaultStop).toFixed(2);
            syncStopPresetButtons(preset);
        } else {
            if (entryEl) entryEl.value = '';
            if (stopEl) stopEl.value = '';
        }
        recalcSizer();
    }

    function getSizerMetrics() {
        const cap = Number(document.getElementById('sp-sizer-capital')?.value || 0);
        const riskPct = Number(document.getElementById('sp-sizer-risk')?.value || 0);
        const entry = Number(document.getElementById('sp-sizer-entry')?.value || 0);
        const stop = Number(document.getElementById('sp-sizer-stop')?.value || 0);

        const riskAmt = cap > 0 && riskPct > 0 ? (cap * riskPct) / 100 : 0;
        const rps = Math.abs(entry - stop);
        if (cap <= 0 || riskPct <= 0 || entry <= 0 || stop <= 0 || rps < 0.01) {
            return { valid: false, cap, riskPct, riskAmt, entry, stop };
        }
        const isShort = stop > entry;
        const qty = Math.floor(riskAmt / rps);
        const posVal = qty * entry;
        const stopDistPct = (rps / entry) * 100;
        const allocPct = cap > 0 ? (posVal / cap) * 100 : 0;
        const t2 = isShort ? entry - 2 * rps : entry + 2 * rps;
        const t3 = isShort ? entry - 3 * rps : entry + 3 * rps;
        return { valid: qty > 0, cap, riskPct, riskAmt, entry, stop, rps, qty, posVal, stopDistPct, allocPct, t2, t3, isShort };
    }

    function recalcSizer() {
        const m = getSizerMetrics();
        if (m.cap > 0) state.capital = m.cap;
        if (m.riskPct > 0) state.riskPct = m.riskPct;
        savePrefs();

        const riskAmtEl = document.getElementById('sp-sizer-risk-amt');
        const metaEl = document.getElementById('sp-sizer-stop-meta');
        const qtyEl = document.getElementById('sp-sizer-qty');
        const allocEl = document.getElementById('sp-sizer-alloc');
        const t2El = document.getElementById('sp-sizer-t2');
        const t3El = document.getElementById('sp-sizer-t3');

        if (riskAmtEl) {
            riskAmtEl.textContent = m.riskAmt > 0 ? `Risk ₹${Math.round(m.riskAmt).toLocaleString('en-IN')}` : 'Risk —';
        }
        if (!m.valid) {
            if (metaEl) metaEl.innerHTML = '<span>Stop Dist: —</span><span>Pos Value: —</span>';
            if (qtyEl) qtyEl.textContent = '—';
            if (allocEl) allocEl.textContent = '—';
            if (t2El) t2El.textContent = '—';
            if (t3El) t3El.textContent = '—';
            return;
        }
        if (metaEl) {
            const pvTxt = m.posVal >= 100000
                ? `₹${(m.posVal / 100000).toFixed(2)}L`
                : `₹${Math.round(m.posVal).toLocaleString('en-IN')}`;
            const distClr = m.stopDistPct > 8 ? 'var(--sp-amber)' : 'var(--sp-text)';
            metaEl.innerHTML = `<span>Stop Dist: <strong style="color:${distClr};">${m.stopDistPct.toFixed(1)}%</strong></span><span>Pos Value: <strong style="color:var(--sp-text);">${pvTxt}</strong></span>`;
        }
        if (qtyEl) qtyEl.textContent = m.qty.toLocaleString('en-IN');
        if (allocEl) {
            allocEl.textContent = `${m.allocPct.toFixed(1)}%`;
            allocEl.style.color = m.allocPct > 25 ? '#f59e0b' : 'var(--sp-text)';
        }
        if (t2El) t2El.textContent = `₹${m.t2.toFixed(1)}`;
        if (t3El) t3El.textContent = `₹${m.t3.toFixed(1)}`;
    }

    async function logSizerPlanToJournal() {
        const sym = state.activeTicker;
        if (!sym) {
            toast('Select a stock first', 'error');
            return;
        }
        const m = getSizerMetrics();
        if (!m.valid) {
            toast('Enter valid Capital, Entry, and Stop Loss prices', 'error');
            return;
        }
        const btn = document.getElementById('sp-sizer-log-btn');
        if (btn) btn.disabled = true;
        try {
            const stock = findStock(sym);
            const t1 = m.isShort ? m.entry - 1.5 * m.rps : m.entry + 1.5 * m.rps;
            const tradePayload = {
                id: `sp-${Date.now()}-${sym}`,
                ticker: sym,
                name: stock?.description || stock?.name || sym,
                date: new Date().toISOString().split('T')[0],
                setupLabel: stock?.setupLabel || 'Screener Pro Setup',
                swingband: stock?.swingband || 'strong',
                entry: Number(m.entry.toFixed(2)),
                stop: Number(m.stop.toFixed(2)),
                initialStop: Number(m.stop.toFixed(2)),
                initialRiskAmount: Number(m.riskAmt.toFixed(2)),
                target1: Number(t1.toFixed(2)),
                target2: Number(m.t2.toFixed(2)),
                target3: Number(m.t3.toFixed(2)),
                riskAmount: Number(m.riskAmt.toFixed(2)),
                qty: m.qty,
                status: 'open',
                exitPrice: null,
                exitDate: null,
                pnl: null,
                rAchieved: null,
                partialExits: [],
                notes: `${m.isShort ? 'SHORT' : 'LONG'} · Planned from Screener 1R Sizer (Risk ₹${Math.round(m.riskAmt)} | 2R ₹${m.t2.toFixed(2)} | 3R ₹${m.t3.toFixed(2)})`
            };
            const res = await fetch('/api/v1/journal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(tradePayload)
            });
            const json = await res.json();
            if (res.ok && json.success !== false) {
                if (Array.isArray(window.journalData)) {
                    window.journalData.unshift(json.data || tradePayload);
                }
                if (typeof window.renderJournal === 'function') {
                    try { window.renderJournal(); } catch (_) {}
                }
                window.dispatchEvent(new CustomEvent('journal-updated'));
                toast(`Logged ${sym} (${m.qty} sh @ ₹${m.entry.toFixed(2)}) to Trade Journal`, 'success');
            } else {
                toast(json.error || 'Could not log trade plan', 'error');
            }
        } catch (_) {
            toast('Network error saving trade plan', 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    // ── Inline Price Alert Bar in Inspector (No window.prompt/alert) ──
    function removeInlineAlertBar() {
        document.getElementById('sp-insp-inline-alert')?.remove();
    }

    function toggleInlineAlertBar() {
        if (!state.activeTicker) {
            toast('Select a stock first', 'error');
            return;
        }
        if (alertPopoverOpen) {
            alertPopoverOpen = false;
            removeInlineAlertBar();
            return;
        }
        alertPopoverOpen = true;
        const header = document.querySelector('#sp-inspector .sp-insp-header');
        if (!header) return;
        removeInlineAlertBar();

        const stock = findStock(state.activeTicker);
        const cmp = Number(stock?.close || 0);
        const defaultPrice = cmp > 0 ? (cmp * 1.02).toFixed(2) : '';

        const bar = document.createElement('div');
        bar.id = 'sp-insp-inline-alert';
        bar.style.cssText = 'display:flex;align-items:center;gap:5px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.14);';
        bar.innerHTML = `
            <select id="sp-alert-cond" style="height:26px;background:var(--surface-input,#090d16);border:1px solid var(--border-hairline,rgba(148,163,184,0.2));border-radius:4px;color:var(--text-institutional-primary,#f1f5f9);font-size:11px;padding:0 5px;">
                <option value="PRICE_ABOVE">Above ≥</option>
                <option value="PRICE_BELOW">Below ≤</option>
            </select>
            <input type="number" id="sp-alert-price" step="0.05" value="${esc(defaultPrice)}" placeholder="Price ₹" style="flex:1;min-width:0;height:26px;background:var(--surface-input,#090d16);border:1px solid var(--border-hairline,rgba(148,163,184,0.2));border-radius:4px;color:var(--text-institutional-primary,#f1f5f9);font-family:var(--sp-font-mono);font-size:11.5px;padding:0 6px;">
            <button type="button" id="sp-alert-save" class="sp-insp-btn primary" style="flex:0 0 auto;height:26px;padding:0 10px;">Set</button>
        `;
        header.appendChild(bar);

        bar.querySelector('#sp-alert-save')?.addEventListener('click', async () => {
            const cond = bar.querySelector('#sp-alert-cond')?.value || 'PRICE_ABOVE';
            const val = Number(bar.querySelector('#sp-alert-price')?.value || 0);
            if (!Number.isFinite(val) || val <= 0) {
                toast('Enter a valid price threshold', 'error');
                return;
            }
            try {
                const res = await fetch('/api/v1/alerts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        symbol: state.activeTicker,
                        conditionType: cond,
                        threshold: Number(val.toFixed(2))
                    })
                });
                const json = await res.json();
                if (res.ok && json.success !== false) {
                    const arrow = cond === 'PRICE_ABOVE' ? '≥' : '≤';
                    toast(`Price alert set: ${state.activeTicker} ${arrow} ₹${val.toFixed(2)}`, 'success');
                    alertPopoverOpen = false;
                    removeInlineAlertBar();
                } else {
                    toast(json.error || 'Could not create alert', 'error');
                }
            } catch (_) {
                toast('Network error creating price alert', 'error');
            }
        });
        bar.querySelector('#sp-alert-price')?.focus();
    }

    // ── Visual Chart Grid Mode (3–4 Col Mini Candlestick Scanner) ──
    function destroyGridCharts() {
        gridCharts.forEach(entry => {
            try { entry.ro?.disconnect(); } catch (_) {}
            try { entry.chart?.remove(); } catch (_) {}
        });
        gridCharts.clear();
    }

    function resizeGridCharts() {
        gridCharts.forEach(entry => {
            if (entry.chart && entry.el && entry.el.clientWidth > 20) {
                entry.chart.applyOptions({ width: entry.el.clientWidth, height: entry.el.clientHeight || 158 });
            }
        });
    }

    async function renderChartGrid() {
        const gridEl = document.getElementById('sp-chart-grid');
        if (!gridEl) return;

        const seq = ++gridRenderSeq;
        destroyGridCharts();

        const list = state.filtered || [];
        if (list.length === 0) {
            gridEl.innerHTML = `<div style="grid-column:1/-1;padding:36px;text-align:center;color:#94a3b8;font-size:13px;">No matching instruments to chart. Adjust your active filters or playbook.</div>`;
            return;
        }

        const startIdx = (state.currentPage - 1) * state.itemsPerPage;
        const pageItems = list.slice(startIdx, startIdx + Math.min(state.itemsPerPage, 16));
        const selectedSet = new Set(getBridge()?.getSelectedTickers() || []);

        gridEl.innerHTML = pageItems.map(stock => {
            const sym = cleanSym(stock.clean_ticker || stock.ticker);
            const chg = Number(stock.change || 0);
            const chgSign = chg > 0 ? '+' : '';
            const chgClr = chg >= 0 ? '#10b981' : '#ef4444';
            const isAct = sym === state.activeTicker;
            const isChk = selectedSet.has(sym) ? 'checked' : '';
            const engines = Array.isArray(stock.active_engines) ? stock.active_engines.slice(0, 3) : [];
            const rsNum = stock.rs_rating != null && Number.isFinite(Number(stock.rs_rating)) ? Math.round(Number(stock.rs_rating)) : null;
            const rsTxt = rsNum != null ? `RS ${rsNum}` : '';
            const rsClr = rsNum != null ? (rsNum >= 90 ? '#10b981' : rsNum >= 80 ? '#38bdf8' : '#cbd5e1') : '#94a3b8';
            const rvolTxt = stock.relative_volume != null ? `RV ${Number(stock.relative_volume).toFixed(1)}x` : '';
            const swingTxt = stock.swingscore != null ? `SW ${Number(stock.swingscore).toFixed(0)}` : '';
            const engTxt = engines.length ? engines.join('·') : (stock.setupLabel || '');

            const taxLineHtml = window.StockTaxonomy
                ? window.StockTaxonomy.renderInline(sym, { block: true, fallbackSector: stock.sector || '' })
                : (stock.sector ? `<span class="ms-tax-block"><span class="ms-tax-sector">${esc(stock.sector)}</span></span>` : '');

            return `
                <article class="sp-chart-card ${isAct ? 'active' : ''}" data-ticker="${esc(sym)}" data-tax-symbol="${esc(sym)}">
                    <div class="sp-chart-card-head">
                        <div class="sp-chart-card-sym">
                            <input type="checkbox" class="sp-grid-chk" data-ticker="${esc(sym)}" ${isChk} aria-label="Select ${esc(sym)}">
                            <span class="sp-chart-card-ticker" title="Open ${esc(sym)} in MomentumCharts (new tab)">${esc(sym)}</span>
                        </div>
                        <div class="sp-chart-card-price">
                            <span style="color:var(--text-institutional-primary,#f1f5f9);">${esc(fmtPrice(stock.close))}</span>
                            <span style="color:${chgClr};margin-left:5px;">${chgSign}${chg.toFixed(2)}%</span>
                        </div>
                    </div>
                    ${taxLineHtml ? `<div style="padding:0 8px 4px;line-height:1.25;overflow:hidden;">${taxLineHtml}</div>` : ''}
                    <div class="sp-chart-card-canvas" data-canvas-ticker="${esc(sym)}">
                        <div class="sp-chart-card-skel">Loading...</div>
                    </div>
                    <div class="sp-chart-card-foot">
                        <div class="sp-chart-card-meta">
                            ${rsTxt ? `<span style="color:${rsClr};font-weight:700;">${esc(rsTxt)}</span>` : ''}
                            ${swingTxt ? `<span>${esc(swingTxt)}</span>` : ''}
                            ${rvolTxt ? `<span>${esc(rvolTxt)}</span>` : ''}
                            ${engTxt ? `<span style="color:#60a5fa;">${esc(engTxt)}</span>` : ''}
                        </div>
                        <div class="sp-chart-card-actions">
                            <button type="button" class="sp-mini-icon-btn" data-grid-wl="${esc(sym)}" title="Add to Watchlist">+WL</button>
                        </div>
                    </div>
                </article>
            `;
        }).join('');

        // Bind card clicks and actions
        gridEl.querySelectorAll('.sp-chart-card').forEach(card => {
            const sym = card.dataset.ticker;
            card.addEventListener('click', () => inspectStock(sym));
        });
        gridEl.querySelectorAll('.sp-grid-chk').forEach(chk => {
            chk.addEventListener('click', e => e.stopPropagation());
            chk.addEventListener('change', () => {
                getBridge()?.toggleTickerSelection(chk.dataset.ticker, chk.checked);
            });
        });
        gridEl.querySelectorAll('[data-grid-wl]').forEach(btn => {
            btn.addEventListener('click', e => {
                e.stopPropagation();
                if (typeof window.addToWatchlist === 'function') {
                    window.addToWatchlist(btn.dataset.gridWl, e);
                }
            });
        });
        gridEl.querySelectorAll('[data-grid-chart]').forEach(btn => {
            btn.addEventListener('click', e => {
                e.stopPropagation();
                openInChartsWithQueue(btn.dataset.gridChart);
            });
        });

        // Batched concurrent candle loading (max 4 in-flight)
        if (!window.LightweightCharts) return;
        const queue = pageItems.map(s => cleanSym(s.clean_ticker || s.ticker));
        let cursor = 0;

        async function worker() {
            while (cursor < queue.length) {
                if (seq !== gridRenderSeq || state.viewMode !== 'grid') return;
                const sym = queue[cursor++];
                const el = gridEl.querySelector(`.sp-chart-card-canvas[data-canvas-ticker="${CSS.escape(sym)}"]`);
                if (!el) continue;
                try {
                    const data = await fetchCandlesCached(sym, '1d', '3m');
                    if (seq !== gridRenderSeq || state.viewMode !== 'grid') return;
                    const fullCandles = Array.isArray(data?.candles) ? data.candles : [];
                    const candles = fullCandles.slice(-75);
                    if (candles.length < 5) {
                        el.innerHTML = `<div class="sp-chart-card-skel">No data</div>`;
                        continue;
                    }
                    el.innerHTML = '';
                    const theme = getChartThemeColors();
                    const chart = window.LightweightCharts.createChart(el, {
                        width: el.clientWidth || 260,
                        height: el.clientHeight || 158,
                        layout: {
                            background: { type: 'solid', color: theme.bg },
                            textColor: theme.dim,
                            fontFamily: "'IBM Plex Mono', monospace",
                            fontSize: 9
                        },
                        grid: {
                            vertLines: { visible: false },
                            horzLines: { color: 'rgba(148, 163, 184, 0.05)' }
                        },
                        rightPriceScale: {
                            borderVisible: false,
                            scaleMargins: { top: 0.08, bottom: 0.22 }
                        },
                        timeScale: {
                            visible: false,
                            borderVisible: false
                        },
                        handleScroll: false,
                        handleScale: false,
                        crosshair: { mode: 0 }
                    });
                    const cs = addChartSeries(chart, 'Candlestick', {
                        upColor: '#10b981',
                        downColor: '#ef4444',
                        borderUpColor: '#10b981',
                        borderDownColor: '#ef4444',
                        wickUpColor: '#10b981',
                        wickDownColor: '#ef4444',
                        priceLineVisible: false
                    });
                    cs.setData(candles.map(c => ({
                        time: c.time,
                        open: Number(c.open),
                        high: Number(c.high),
                        low: Number(c.low),
                        close: Number(c.close)
                    })));
                    let gridVolSeries = null;
                    if (fullCandles.some(c => Number(c.volume) > 0)) {
                        gridVolSeries = addChartSeries(chart, 'Histogram', {
                            priceFormat: { type: 'volume' },
                            priceScaleId: 'grid_vol',
                            lastValueVisible: false,
                            priceLineVisible: false
                        });
                        chart.priceScale('grid_vol').applyOptions({
                            scaleMargins: { top: 0.80, bottom: 0 }
                        });
                        if (window.MomentumSimpleVolume) {
                            const prof = window.MomentumSimpleVolume.computeProfile(fullCandles, { interval: '1d' });
                            gridVolSeries.setData(prof.bars.slice(-candles.length));
                        } else {
                            gridVolSeries.setData(candles.map(c => ({
                                time: c.time,
                                value: Number(c.volume || 0),
                                color: Number(c.close) >= Number(c.open) ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)'
                            })));
                        }
                    }
                    const ema21 = calcEMA(candles, 21);
                    if (ema21.length > 2) {
                        const l21 = addChartSeries(chart, 'Line', { color: '#f59e0b', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
                        l21.setData(ema21);
                    }
                    const ema50 = calcEMA(candles, 50);
                    if (ema50.length > 2) {
                        const l50 = addChartSeries(chart, 'Line', { color: '#a78bfa', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
                        l50.setData(ema50);
                    }
                    chart.timeScale().fitContent();
                    gridCharts.set(sym, { chart, el, volSeries: gridVolSeries, fullCandles, visibleLen: candles.length });
                } catch (_) {
                    if (seq === gridRenderSeq && el) {
                        el.innerHTML = `<div class="sp-chart-card-skel">Unavailable</div>`;
                    }
                }
            }
        }

        const workers = [];
        for (let i = 0; i < Math.min(GRID_MAX_CONCURRENCY, queue.length); i++) {
            workers.push(worker());
        }
        await Promise.all(workers);
    }

    // ── Collapsible Sector Rotation & Theme Cluster Summary Strip ──
    function renderSectorStrip() {
        const body = document.getElementById('sp-sector-strip-body');
        const meta = document.getElementById('sp-sector-strip-meta');
        if (!body) return;

        const list = state.filtered || [];
        const total = list.length;
        const activeSec = getBridge()?.getSelectedSector() || 'all';

        if (total === 0) {
            body.innerHTML = `<div style="padding:10px 12px;font-size:11.5px;color:#64748b;">No sector clusters for current filters.</div>`;
            if (meta) meta.textContent = '0 clusters';
            return;
        }

        const map = new Map();
        list.forEach(s => {
            const taxMeta = window.StockTaxonomy ? window.StockTaxonomy.getMeta(s.clean_ticker || s.ticker) : null;
            const sec = String((taxMeta && taxMeta.r) || s.sector || 'Unclassified').trim() || 'Unclassified';
            let g = map.get(sec);
            if (!g) {
                g = { sector: sec, count: 0, sumChg: 0, sumRvol: 0, rvolN: 0, rrgCounts: {} };
                map.set(sec, g);
            }
            g.count++;
            if (Number.isFinite(Number(s.change))) g.sumChg += Number(s.change);
            if (Number.isFinite(Number(s.relative_volume))) {
                g.sumRvol += Number(s.relative_volume);
                g.rvolN++;
            }
            if (s.rrg_quadrant) {
                g.rrgCounts[s.rrg_quadrant] = (g.rrgCounts[s.rrg_quadrant] || 0) + 1;
            }
        });

        const ranked = Array.from(map.values())
            .sort((a, b) => b.count - a.count)
            .slice(0, 8);

        if (meta) {
            meta.textContent = `${map.size} sectors · ${total} stocks`;
        }

        body.innerHTML = ranked.map(g => {
            const share = Math.round((g.count / total) * 100);
            const avgChg = g.count ? g.sumChg / g.count : 0;
            const avgRvol = g.rvolN ? g.sumRvol / g.rvolN : null;
            const chgSign = avgChg > 0 ? '+' : '';
            const chgClr = avgChg >= 0 ? '#10b981' : '#ef4444';
            const topRrg = Object.entries(g.rrgCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
            const isAct = activeSec === g.sector;

            return `
                <button type="button" class="sp-sector-tile ${isAct ? 'active' : ''}" data-sector-tile="${esc(g.sector)}" title="Click to filter by ${esc(g.sector)} (click again to clear)">
                    <div class="sp-sector-tile-top">
                        <span class="sp-sector-name">${esc(g.sector)}</span>
                        <span class="sp-sector-count">${g.count} (${share}%)</span>
                    </div>
                    <div class="sp-sector-tile-meta">
                        <span style="color:${chgClr};">${chgSign}${avgChg.toFixed(1)}%</span>
                        ${avgRvol !== null ? `<span>· ${avgRvol.toFixed(1)}x RV</span>` : ''}
                        ${topRrg ? `<span>·</span><span class="sp-rrg-tag-${esc(topRrg)}">${esc(topRrg)}</span>` : ''}
                    </div>
                </button>
            `;
        }).join('');

        body.querySelectorAll('[data-sector-tile]').forEach(tile => {
            tile.addEventListener('click', () => {
                const sec = tile.dataset.sectorTile;
                state.aiSectors = null;
                const current = getBridge()?.getSelectedSector() || 'all';
                getBridge()?.setSector(current === sec ? 'all' : sec);
            });
        });
    }

    // ── Helper: Apply Select/Range/QuickFilter Criteria Programmatically ──
    function setInputVal(id, val) {
        const el = document.getElementById(id);
        if (!el) return;
        el.value = (val === null || val === undefined || val === '') ? '' : String(val);
    }

    function setCustomHiddenSelect(hiddenId, labelId, dropdownId, value, fallbackLabel) {
        const hidden = document.getElementById(hiddenId);
        if (hidden) hidden.value = value || 'all';
        const dd = document.getElementById(dropdownId);
        let pickedLabel = fallbackLabel;
        if (dd) {
            dd.querySelectorAll('.select-dropdown-item').forEach(item => {
                const match = item.dataset.value === value;
                item.classList.toggle('active', match);
                if (match) pickedLabel = item.textContent.trim();
            });
        }
        const lbl = document.getElementById(labelId);
        if (lbl) lbl.textContent = pickedLabel;
    }

    function setVolumeAlerts(arr) {
        const vals = Array.isArray(arr) ? arr.filter(Boolean) : [];
        const hidden = document.getElementById('filter-volume-alert');
        const label = document.getElementById('selected-volume-filter-label');
        const dd = document.getElementById('volume-filter-dropdown');
        if (hidden) hidden.value = vals.length ? vals.join(',') : 'all';
        if (dd) {
            dd.querySelectorAll('.select-dropdown-item').forEach(item => {
                const cb = item.querySelector('input[type="checkbox"]');
                const checked = vals.includes(item.dataset.value);
                if (cb) cb.checked = checked;
            });
        }
        if (label) {
            label.textContent = vals.length ? `${vals.length} Vol Alert${vals.length > 1 ? 's' : ''}` : 'All Volume';
        }
    }

    function setQuickFilters(arr) {
        if (!window.activeQuickFilters) window.activeQuickFilters = new Set();
        window.activeQuickFilters.clear();
        const set = new Set(Array.isArray(arr) ? arr.filter(Boolean) : []);
        set.forEach(k => window.activeQuickFilters.add(k));
        document.querySelectorAll('#screener-quick-pills .pill-filter-toggle').forEach(p => {
            const key = p.dataset.quickFilter;
            p.classList.toggle('active', set.has(key));
        });
    }

    function applyFilterSnapshot(cfg, playbookId = 'all') {
        const bridge = getBridge();
        if (!bridge) return;

        // Clean slate first without double-rendering
        if (typeof window.clearAllFilters === 'function') {
            window.clearAllFilters();
        }
        state.activePlaybook = playbookId;

        if (cfg.search) {
            const sEl = document.getElementById('search-input');
            if (sEl) sEl.value = cfg.search;
        }

        if (Array.isArray(cfg.sectors) && cfg.sectors.length === 1) {
            bridge.setSector(cfg.sectors[0]);
        } else if (Array.isArray(cfg.sectors) && cfg.sectors.length > 1) {
            state.aiSectors = new Set(cfg.sectors.map(s => String(s).trim().toLowerCase()));
        } else if (cfg.sector && cfg.sector !== 'all') {
            bridge.setSector(cfg.sector);
        }

        const quickList = Array.isArray(cfg.quickFilters) ? [...cfg.quickFilters] : [];
        if (cfg.setup === 'Earnings-Safe') {
            if (!quickList.includes('earnings-safe')) quickList.push('earnings-safe');
        } else if (cfg.setup && cfg.setup !== 'all') {
            bridge.setSetup(cfg.setup);
        }
        if (cfg.mtf !== undefined && cfg.mtf !== null && cfg.mtf !== 'all') {
            if (String(cfg.mtf) === '2') {
                if (!quickList.includes('2tf')) quickList.push('2tf');
            } else {
                bridge.setMtf(cfg.mtf);
            }
        }
        if (quickList.length) setQuickFilters(quickList);

        if (cfg.swingScore && cfg.swingScore !== 'all') {
            setCustomHiddenSelect('filter-swing', 'selected-swing-label', 'swing-dropdown', cfg.swingScore, 'All Scores');
        }
        if (cfg.imsScore && cfg.imsScore !== 'all') {
            setCustomHiddenSelect('filter-ims', 'selected-ims-label', 'ims-dropdown', cfg.imsScore, 'All Scores');
        }
        if (cfg.candle && cfg.candle !== 'all') {
            setCustomHiddenSelect('filter-candle', 'selected-candle-label', 'candle-dropdown', cfg.candle, 'All Patterns');
        }
        if (Array.isArray(cfg.volumeAlerts) && cfg.volumeAlerts.length) {
            setVolumeAlerts(cfg.volumeAlerts);
        }

        setInputVal('filter-rvol-min', cfg.rvolMin);
        setInputVal('filter-rvol-max', cfg.rvolMax);
        setInputVal('filter-rs-min', cfg.rsMin);
        setInputVal('filter-rs-max', cfg.rsMax);
        setInputVal('filter-change-min', cfg.changeMin);
        setInputVal('filter-change-max', cfg.changeMax);
        setInputVal('filter-pe-min', cfg.peMin);
        setInputVal('filter-pe-max', cfg.peMax);
        setInputVal('filter-roe-min', cfg.roeMin);
        setInputVal('filter-roe-max', cfg.roeMax);
        setInputVal('filter-rev-growth-min', cfg.revGrowthMin);
        setInputVal('filter-rev-growth-max', cfg.revGrowthMax);
        setInputVal('filter-mktcap-min', cfg.mktCapMin);
        setInputVal('filter-mktcap-max', cfg.mktCapMax);

        if (Number.isFinite(Number(cfg.confluenceMin)) && Number(cfg.confluenceMin) > 0) {
            state.confluenceMin = Number(cfg.confluenceMin);
        }
        if (Array.isArray(cfg.engines)) {
            cfg.engines.forEach(e => state.requiredEngines.add(e));
        }
        if (cfg.deliveryMin !== undefined && cfg.deliveryMin !== null && cfg.deliveryMin !== '') {
            state.deliveryMin = Number(cfg.deliveryMin);
        }
        if (cfg.swingPlaybook && ['tb', 'pb10', 'pb20', 'w3t', 'wpb10', 'wbo'].includes(cfg.swingPlaybook)) {
            state.swingPlaybookFilter = cfg.swingPlaybook;
            const isWeeklyPb = cfg.swingPlaybook === 'w3t' || cfg.swingPlaybook === 'wpb10' || cfg.swingPlaybook === 'wbo';
            setPlaybookMode(isWeeklyPb ? 'weekly' : 'daily', { preserveFilter: true });
            if (!swingPlaybookState.loaded || swingPlaybookState.warming || !Object.keys(swingPlaybookState.items).length) {
                loadSwingPlaybooks(false);
                if (swingPlaybookState.warming || !Object.keys(swingPlaybookState.items).length) {
                    toast(isWeeklyPb ? 'Computing finished-Friday weekly setups…' : 'Computing daily swing setups from historical bars…', 'info');
                }
            }
        }

        syncProFilterUI();
        if (syncFundamentalsAccordionBadge() > 0) {
            const acc = document.getElementById('sp-acc-fundamentals');
            if (acc) acc.open = true;
        }
        if (cfg.sortBy) {
            bridge.setSort(cfg.sortBy, cfg.sortOrder || 'desc', true);
        }
        bridge.applyAndRender();
    }

    // ── Built-in Institutional Pro Playbooks ──
    const PRO_PLAYBOOKS = {
        'all': {
            sortBy: 'swingscore',
            sortOrder: 'desc'
        },
        'a-plus-confluence': {
            confluenceMin: 2,
            sortBy: 'confluence_count',
            sortOrder: 'desc'
        },
        'minervini-vcp': {
            setup: 'stage2_camp',
            quickFilters: ['vcp'],
            swingScore: 'strong',
            sortBy: 'swingscore',
            sortOrder: 'desc'
        },
        'pocket-pivot': {
            volumeAlerts: ['ppv'],
            rvolMin: 1.2,
            sortBy: 'relative_volume',
            sortOrder: 'desc'
        },
        'high-tight-flag': {
            setup: 'High Tight Flag',
            sortBy: 'perf_m',
            sortOrder: 'desc'
        },
        'near-52w-breakout': {
            quickFilters: ['52w'],
            rvolMin: 1.3,
            sortBy: 'relative_volume',
            sortOrder: 'desc'
        },
        'delivery-accum': {
            deliveryMin: 50,
            changeMin: 0,
            sortBy: 'delivery_pct',
            sortOrder: 'desc'
        },
        'earnings-safe-coil': {
            quickFilters: ['vcp', 'earnings-safe'],
            volumeAlerts: ['dry-vol'],
            swingScore: 'strong',
            sortBy: 'swingscore',
            sortOrder: 'desc'
        },
        'tight-base': {
            swingPlaybook: 'tb',
            sortBy: 'tight_range_pct',
            sortOrder: 'asc'
        },
        'pullback-10-ema': {
            swingPlaybook: 'pb10',
            sortBy: 'ema10_dist_abs',
            sortOrder: 'asc'
        },
        'pullback-20-ema': {
            swingPlaybook: 'pb20',
            sortBy: 'ema20_dist_abs',
            sortOrder: 'asc'
        },
        'weekly-3-tight': {
            swingPlaybook: 'w3t',
            sortBy: 'w3_spread_pct',
            sortOrder: 'asc'
        },
        'weekly-pullback-10': {
            swingPlaybook: 'wpb10',
            sortBy: 'w10_dist_abs',
            sortOrder: 'asc'
        },
        'weekly-breakout': {
            swingPlaybook: 'wbo',
            sortBy: 'w_vol_ratio',
            sortOrder: 'desc'
        }
    };

    // ── Saved Custom Screens (localStorage) ──
    function getCustomScreens() {
        const list = readJson(CUSTOM_SCREENS_KEY, []);
        return Array.isArray(list) ? list : [];
    }

    function captureCurrentScreenConfig() {
        const bridge = getBridge();
        const num = (id) => {
            const v = document.getElementById(id)?.value;
            return (v !== undefined && v !== '') ? Number(v) : null;
        };
        const volRaw = document.getElementById('filter-volume-alert')?.value || 'all';
        const sort = bridge?.getSort() || {};
        return {
            search: document.getElementById('search-input')?.value?.trim() || '',
            sector: bridge?.getSelectedSector() || 'all',
            sectors: state.aiSectors ? Array.from(state.aiSectors) : [],
            setup: bridge?.getSetupFilter() || 'all',
            mtf: bridge?.getMtfFilter() || 'all',
            quickFilters: Array.from(window.activeQuickFilters || []),
            swingScore: document.getElementById('filter-swing')?.value || 'all',
            imsScore: document.getElementById('filter-ims')?.value || 'all',
            candle: document.getElementById('filter-candle')?.value || 'all',
            volumeAlerts: volRaw !== 'all' ? volRaw.split(',').filter(Boolean) : [],
            rvolMin: num('filter-rvol-min'),
            rvolMax: num('filter-rvol-max'),
            rsMin: num('filter-rs-min'),
            rsMax: num('filter-rs-max'),
            changeMin: num('filter-change-min'),
            changeMax: num('filter-change-max'),
            peMin: num('filter-pe-min'),
            peMax: num('filter-pe-max'),
            roeMin: num('filter-roe-min'),
            roeMax: num('filter-roe-max'),
            revGrowthMin: num('filter-rev-growth-min'),
            revGrowthMax: num('filter-rev-growth-max'),
            mktCapMin: num('filter-mktcap-min'),
            mktCapMax: num('filter-mktcap-max'),
            confluenceMin: state.confluenceMin,
            engines: Array.from(state.requiredEngines),
            deliveryMin: state.deliveryMin,
            swingPlaybook: state.swingPlaybookFilter || null,
            sortBy: sort.field || 'swingscore',
            sortOrder: sort.order || 'desc'
        };
    }

    function renderCustomScreens() {
        const mount = document.getElementById('sp-custom-screens-mount');
        if (!mount) return;
        const screens = getCustomScreens();
        mount.innerHTML = screens.map(sc => `
            <button type="button" class="sp-playbook-btn sp-custom-screen ${state.activePlaybook === sc.id ? 'active' : ''}" data-custom-screen-id="${esc(sc.id)}" title="Saved custom screen: ${esc(sc.name)}">
                <span>${esc(sc.name)}</span>
                <span class="sp-playbook-del" data-del-screen="${esc(sc.id)}" title="Delete screen">×</span>
            </button>
        `).join('');

        mount.querySelectorAll('[data-custom-screen-id]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                if (e.target.closest('[data-del-screen]')) return;
                const id = btn.dataset.customScreenId;
                const found = getCustomScreens().find(s => s.id === id);
                if (found) {
                    applyFilterSnapshot(found.config || {}, found.id);
                    toast(`Applied screen: ${found.name}`, 'success');
                }
            });
        });

        mount.querySelectorAll('[data-del-screen]').forEach(del => {
            del.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = del.dataset.delScreen;
                const next = getCustomScreens().filter(s => s.id !== id);
                writeJson(CUSTOM_SCREENS_KEY, next);
                if (state.activePlaybook === id) state.activePlaybook = 'all';
                renderCustomScreens();
                toast('Removed saved screen', 'info');
            });
        });
    }

    function saveCurrentCustomScreen() {
        const input = document.getElementById('sp-custom-screen-name');
        const name = (input?.value || '').trim();
        if (!name) {
            toast('Enter a name for your custom screen', 'error');
            input?.focus();
            return;
        }
        const list = getCustomScreens();
        const id = 'cs_' + Date.now();
        list.push({ id, name: name.slice(0, 32), config: captureCurrentScreenConfig() });
        writeJson(CUSTOM_SCREENS_KEY, list.slice(-12));
        state.activePlaybook = id;
        if (input) input.value = '';
        renderCustomScreens();
        syncProFilterUI();
        toast(`Saved "${name}" to Playbook strip`, 'success');
    }

    // ── AI Natural-Language Screener ──
    function showAiBanner(htmlText, isError = false) {
        const banner = document.getElementById('sp-ai-banner');
        const textEl = document.getElementById('sp-ai-banner-text');
        if (!banner || !textEl) return;
        banner.classList.remove('hidden');
        banner.classList.toggle('error', isError);
        textEl.innerHTML = htmlText;
    }

    function hideAiBanner() {
        const banner = document.getElementById('sp-ai-banner');
        if (banner) {
            banner.classList.add('hidden');
            banner.classList.remove('error');
        }
    }

    function formatAppliedCriteriaLabels(c) {
        const bits = [];
        if (Array.isArray(c.sectors) && c.sectors.length) bits.push(`Sectors: ${c.sectors.join(', ')}`);
        if (c.setup && c.setup !== 'all') bits.push(`Setup: ${c.setup}`);
        if (c.mtf && c.mtf !== 'all') bits.push(`MTF: ${c.mtf}TF`);
        if (c.swingScore && c.swingScore !== 'all') bits.push(`Swing: ${c.swingScore}`);
        if (c.imsScore && c.imsScore !== 'all') bits.push(`IMS: ${c.imsScore}`);
        if (c.confluenceMin > 0) bits.push(`Confluence ≥ ${c.confluenceMin}`);
        if (Array.isArray(c.engines) && c.engines.length) bits.push(`Engines: ${c.engines.join('+')}`);
        if (Array.isArray(c.quickFilters) && c.quickFilters.length) bits.push(`Lenses: ${c.quickFilters.join(', ')}`);
        if (c.rvolMin != null) bits.push(`RVOL ≥ ${c.rvolMin}x`);
        if (c.rvolMax != null) bits.push(`RVOL ≤ ${c.rvolMax}x`);
        if (c.rsMin != null) bits.push(`RS ≥ ${c.rsMin}`);
        if (c.rsMax != null) bits.push(`RS ≤ ${c.rsMax}`);
        if (c.changeMin != null) bits.push(`Chg ≥ ${c.changeMin}%`);
        if (c.peMax != null) bits.push(`P/E ≤ ${c.peMax}`);
        if (c.roeMin != null) bits.push(`ROE ≥ ${c.roeMin}%`);
        if (c.revGrowthMin != null) bits.push(`Rev Growth ≥ ${c.revGrowthMin}%`);
        if (c.mktCapMin != null) bits.push(`MCap ≥ ₹${c.mktCapMin}Cr`);
        if (c.mktCapMax != null) bits.push(`MCap ≤ ₹${c.mktCapMax}Cr`);
        if (c.deliveryMin != null) bits.push(`Delivery ≥ ${c.deliveryMin}%`);
        return bits.join(' · ');
    }

    async function handleAiScreenSubmit(e) {
        e.preventDefault();
        const input = document.getElementById('sp-ai-input');
        const btn = document.getElementById('sp-ai-submit');
        const query = (input?.value || '').trim();
        if (!query) {
            input?.focus();
            return;
        }

        const allStocks = state.allStocks.length ? state.allStocks : (getBridge()?.getStocks() || []);
        const sectors = Array.from(new Set(allStocks.map(s => s.sector).filter(Boolean))).sort();

        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span>Parsing...</span>';
        }
        try {
            const res = await fetch('/api/v1/screener/ai-parse', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query, sectors })
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json.success || !json.criteria) {
                const errMsg = json.error || `AI Screener unavailable (HTTP ${res.status})`;
                showAiBanner(`<strong>AI Screener Error:</strong> ${esc(errMsg)}`, true);
                return;
            }

            const c = json.criteria;
            applyFilterSnapshot(c, 'ai');
            const appliedStr = (Array.isArray(c.applied_labels) && c.applied_labels.length)
                ? c.applied_labels.join(' · ')
                : formatAppliedCriteriaLabels(c);
            const summaryText = c.explanation || json.explanation || query;
            const matchCount = (getBridge()?.getFiltered() || []).length;
            showAiBanner(
                `<strong>AI Screen (${matchCount} matches):</strong> ${esc(summaryText)}` +
                (appliedStr ? `<span class="sp-ai-criteria-meta">${esc(appliedStr)}</span>` : ''),
                false
            );
        } catch (err) {
            showAiBanner(`<strong>AI Screener Error:</strong> ${esc(err?.message || 'Network request failed')}`, true);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<span>Screen</span>';
            }
        }
    }

    // ── Charts Queue Handoff (Single Stock or Multi-Selected Queue) ──
    function openInChartsWithQueue(targetTicker, customList = null) {
        const list = Array.isArray(customList) && customList.length > 0
            ? customList
            : (state.filtered.length ? state.filtered.slice(0, 80) : []);
        const sym = cleanSym(targetTicker || state.activeTicker || list[0]?.clean_ticker);
        if (!sym) return;

        if (typeof window.loadMomentumChartQueue === 'function') {
            window.loadMomentumChartQueue(list, sym);
        } else if (typeof window.openMomentumChart === 'function') {
            window.openMomentumChart(sym, { sameTab: true });
        } else if (typeof window.openTradingView === 'function') {
            window.openTradingView(sym, { forceInApp: true, sameTab: true });
        }
    }

    // ── Step Through Filtered Stocks (J/K Triage) ──
    function stepStock(delta) {
        const list = state.filtered || [];
        if (!list.length) return;
        let idx = list.findIndex(s => cleanSym(s.clean_ticker) === state.activeTicker);
        if (idx < 0) idx = delta > 0 ? 0 : list.length - 1;
        else idx = (idx + delta + list.length) % list.length;

        const targetPage = Math.floor(idx / state.itemsPerPage) + 1;
        if (targetPage !== state.currentPage && getBridge()) {
            getBridge().setPage(targetPage);
        }

        const nextSym = cleanSym(list[idx].clean_ticker);
        inspectStock(nextSym);

        // Scroll active row/card into view smoothly
        const activeEl = state.viewMode === 'grid'
            ? document.querySelector(`#sp-chart-grid .sp-chart-card[data-ticker="${CSS.escape(nextSym)}"]`)
            : document.querySelector(`#table-body tr[data-ticker="${CSS.escape(nextSym)}"]`);
        if (activeEl && typeof activeEl.scrollIntoView === 'function') {
            activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    }

    // ── Selection Sync Callback (called by app.js updateBulkActionsBar) ──
    function onSelectionUpdated(tickers) {
        const arr = Array.isArray(tickers) ? tickers : [];
        const bar = document.getElementById('sp-bulk-inline');
        const cnt = document.getElementById('sp-bulk-count');
        if (bar) bar.classList.toggle('hidden', arr.length === 0);
        if (cnt) cnt.textContent = `${arr.length} selected`;

        // Keep grid checkboxes synced
        const set = new Set(arr.map(cleanSym));
        document.querySelectorAll('#sp-chart-grid .sp-grid-chk').forEach(chk => {
            chk.checked = set.has(cleanSym(chk.dataset.ticker));
        });
    }

    // ── Live Filtered Cohort Pulse Strip & Fresh Delta Counter ──
    function renderCohortPulse() {
        const advEl = document.getElementById('sp-pulse-adv');
        const decEl = document.getElementById('sp-pulse-dec');
        const medEl = document.getElementById('sp-pulse-med');
        const rvolEl = document.getElementById('sp-pulse-rvol');
        const deltaBtn = document.getElementById('sp-delta-only-btn');
        const deltaLbl = document.getElementById('sp-delta-count-label');

        const list = state.filtered || [];
        let adv = 0;
        let dec = 0;
        const chgs = [];
        let rvolSum = 0;
        let rvolN = 0;

        list.forEach(s => {
            const c = Number(s?.change);
            if (Number.isFinite(c)) {
                chgs.push(c);
                if (c > 0) adv++;
                else if (c < 0) dec++;
            }
            const rv = Number(s?.relative_volume);
            if (Number.isFinite(rv) && rv > 0) {
                rvolSum += rv;
                rvolN++;
            }
        });

        if (advEl) advEl.textContent = `${adv}▲`;
        if (decEl) decEl.textContent = `${dec}▼`;

        if (medEl) {
            if (chgs.length > 0) {
                chgs.sort((a, b) => a - b);
                const mid = Math.floor(chgs.length / 2);
                const med = chgs.length % 2 === 1 ? chgs[mid] : (chgs[mid - 1] + chgs[mid]) / 2;
                const sign = med > 0 ? '+' : '';
                medEl.textContent = `${sign}${med.toFixed(2)}%`;
                medEl.style.color = med >= 0 ? 'var(--sp-up)' : 'var(--sp-down)';
            } else {
                medEl.textContent = '—';
                medEl.style.color = 'var(--sp-text-dim)';
            }
        }

        if (rvolEl) {
            if (rvolN > 0) {
                const avgRv = rvolSum / rvolN;
                rvolEl.textContent = `${avgRv.toFixed(2)}x`;
                rvolEl.style.color = avgRv >= 1.5 ? 'var(--sp-accent-hi)' : 'var(--sp-text)';
            } else {
                rvolEl.textContent = '—';
                rvolEl.style.color = 'var(--sp-text-dim)';
            }
        }

        const all = state.allStocks.length ? state.allStocks : list;
        const deltaCount = all.filter(s => s && s.scanDelta && s.scanDelta.message).length;
        if (deltaLbl) {
            deltaLbl.textContent = `${deltaCount} Updated`;
        }
        if (deltaBtn) {
            deltaBtn.classList.toggle('hidden', deltaCount === 0 && !state.deltaOnly);
            deltaBtn.classList.toggle('active', state.deltaOnly);
        }
    }

    // ── 1-Click TradingView Watchlist Export (NSE:SYM1,NSE:SYM2,...) ──
    async function copyTickersForTradingView(useSelectedOnly = false) {
        const selected = getBridge()?.getSelectedTickers() || [];
        let tickers = [];
        if (useSelectedOnly || selected.length > 0) {
            tickers = selected;
        } else {
            tickers = (state.filtered || []).map(s => s.clean_ticker || s.ticker);
        }

        const unique = Array.from(new Set(tickers.map(cleanSym).filter(Boolean)));
        if (unique.length === 0) {
            toast('No tickers available to copy', 'error');
            return;
        }

        const payload = unique.map(sym => `NSE:${sym}`).join(',');
        let copied = false;
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(payload);
                copied = true;
            }
        } catch (_) {}

        if (!copied) {
            try {
                const ta = document.createElement('textarea');
                ta.value = payload;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                copied = document.execCommand('copy');
                document.body.removeChild(ta);
            } catch (_) {}
        }

        if (copied) {
            const scope = (useSelectedOnly || selected.length > 0) ? 'selected' : 'filtered';
            toast(`Copied ${unique.length} ${scope} NSE tickers for TradingView`, 'success');
        } else {
            toast('Clipboard copy blocked by browser permissions', 'error');
        }
    }

    // ── Results Updated Callback (called by app.js renderTable) ──
    function onResultsUpdated(filtered, allStocks, page, perPage) {
        state.filtered = Array.isArray(filtered) ? filtered : [];
        state.allStocks = Array.isArray(allStocks) ? allStocks : [];
        state.currentPage = page || 1;
        state.itemsPerPage = perPage || 25;

        const matchBtn = document.getElementById('sp-drawer-match-btn');
        if (matchBtn) {
            matchBtn.textContent = `Show ${state.filtered.length} Match${state.filtered.length === 1 ? '' : 'es'}`;
        }

        renderSectorStrip();
        renderCohortPulse();
        updateSwingPlaybookButtonTooltips();

        if (state.viewMode === 'grid') {
            renderChartGrid();
        }

        // Auto-select top stock in Inspector when results load
        if (state.filtered.length > 0) {
            const stillPresent = state.activeTicker && state.filtered.some(s => cleanSym(s.clean_ticker) === state.activeTicker);
            if (!stillPresent) {
                inspectStock(state.filtered[0].clean_ticker);
            } else {
                // Re-apply active row class after table innerHTML re-render
                document.querySelectorAll('#table-body tr[data-ticker]').forEach(tr => {
                    tr.classList.toggle('sp-row-active', cleanSym(tr.dataset.ticker) === state.activeTicker);
                });
            }
        }
    }

    // ── Keyboard Triage Shortcuts ──
    function handleKeydown(e) {
        if (!isScreenerActive()) return;

        const tag = (e.target?.tagName || '').toLowerCase();
        const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;

        if (e.key === 'Escape') {
            const drawer = document.getElementById('sp-filter-drawer');
            if (drawer?.classList.contains('open')) {
                closeFilterDrawer();
                return;
            }
            if (alertPopoverOpen) {
                alertPopoverOpen = false;
                removeInlineAlertBar();
                return;
            }
            const searchEl = document.getElementById('search-input');
            if (searchEl && searchEl.value) {
                searchEl.value = '';
                searchEl.dispatchEvent(new Event('input', { bubbles: true }));
                searchEl.blur();
            }
            return;
        }

        if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

        if (e.key === '/') {
            e.preventDefault();
            document.getElementById('search-input')?.focus();
        } else if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
            e.preventDefault();
            stepStock(1);
        } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
            e.preventDefault();
            stepStock(-1);
        } else if (e.key === 'Enter' && state.activeTicker) {
            e.preventDefault();
            openInChartsWithQueue(state.activeTicker);
        } else if (e.key === 'w' || e.key === 'W') {
            if (state.activeTicker && typeof window.addToWatchlist === 'function') {
                e.preventDefault();
                window.addToWatchlist(state.activeTicker, e);
            }
        } else if (e.key === 'g' || e.key === 'G') {
            e.preventDefault();
            setViewMode(state.viewMode === 'table' ? 'grid' : 'table');
        } else if (e.key === 'f' || e.key === 'F') {
            e.preventDefault();
            toggleFilterDrawer();
        } else if (e.key === 'i' || e.key === 'I') {
            e.preventDefault();
            toggleInspector();
        }
    }

    // ── Event Binding & Initialization ──
    function bindEvents() {
        // AI Screener Form
        document.getElementById('sp-ai-form')?.addEventListener('submit', handleAiScreenSubmit);
        document.getElementById('sp-ai-banner-clear')?.addEventListener('click', () => {
            const inp = document.getElementById('sp-ai-input');
            if (inp) inp.value = '';
            if (typeof window.clearAllFilters === 'function') window.clearAllFilters();
        });

        // View Mode Switcher
        document.getElementById('sp-view-table')?.addEventListener('click', () => setViewMode('table'));
        document.getElementById('sp-view-grid')?.addEventListener('click', () => setViewMode('grid'));

        // Inspector Toggle & Controls
        document.getElementById('sp-btn-toggle-inspector')?.addEventListener('click', () => toggleInspector());
        document.getElementById('sp-insp-open-chart')?.addEventListener('click', () => openInChartsWithQueue(state.activeTicker));
        document.getElementById('sp-insp-wl-btn')?.addEventListener('click', (e) => {
            if (state.activeTicker && typeof window.addToWatchlist === 'function') {
                window.addToWatchlist(state.activeTicker, e);
            }
        });
        document.getElementById('sp-insp-alert-btn')?.addEventListener('click', toggleInlineAlertBar);
        document.getElementById('sp-insp-prev')?.addEventListener('click', () => stepStock(-1));
        document.getElementById('sp-insp-next')?.addEventListener('click', () => stepStock(1));
        document.getElementById('sp-insp-deep-btn')?.addEventListener('click', () => {
            if (state.activeTicker) getBridge()?.openDeepDrawer(state.activeTicker);
        });

        // Inspector Timeframe Switch (1D / 1W)
        document.querySelectorAll('[data-sp-tf]').forEach(btn => {
            btn.addEventListener('click', () => {
                const tf = btn.dataset.spTf;
                if (!tf || tf === state.activeTf) return;
                state.activeTf = tf;
                document.querySelectorAll('[data-sp-tf]').forEach(b => b.classList.toggle('active', b.dataset.spTf === tf));
                if (state.activeTicker && state.inspectorOpen) {
                    loadInspectorChart(state.activeTicker, tf);
                }
            });
        });

        // 1R Sizer Inputs, Smart Stop Presets & Log Button
        ['sp-sizer-capital', 'sp-sizer-risk', 'sp-sizer-entry'].forEach(id => {
            document.getElementById(id)?.addEventListener('input', recalcSizer);
        });
        document.getElementById('sp-sizer-stop')?.addEventListener('input', () => {
            syncStopPresetButtons('');
            recalcSizer();
        });
        document.querySelectorAll('#sp-stop-presets [data-stop-preset]').forEach(btn => {
            btn.addEventListener('click', () => applyStopPreset(btn.dataset.stopPreset));
        });
        document.getElementById('sp-sizer-log-btn')?.addEventListener('click', logSizerPlanToJournal);

        // Fresh Scan Delta Toggle & TradingView Clipboard Export
        document.getElementById('sp-delta-only-btn')?.addEventListener('click', () => {
            state.deltaOnly = !state.deltaOnly;
            syncProFilterUI();
            getBridge()?.applyAndRender();
        });
        document.getElementById('sp-btn-copy-tv')?.addEventListener('click', () => copyTickersForTradingView(false));

        // Filter Builder Drawer
        document.getElementById('sp-btn-open-filters')?.addEventListener('click', openFilterDrawer);
        document.getElementById('sp-btn-close-filters')?.addEventListener('click', closeFilterDrawer);
        document.getElementById('sp-filter-backdrop')?.addEventListener('click', closeFilterDrawer);
        document.getElementById('sp-drawer-match-btn')?.addEventListener('click', closeFilterDrawer);

        // Confluence Minimum Buttons
        document.querySelectorAll('#sp-confluence-min-group [data-conf-min]').forEach(btn => {
            btn.addEventListener('click', () => {
                state.confluenceMin = Number(btn.dataset.confMin || 0);
                state.activePlaybook = 'custom';
                syncProFilterUI();
                getBridge()?.applyAndRender();
            });
        });

        // Specific Engine Toggles
        document.querySelectorAll('#sp-engine-toggles [data-engine]').forEach(btn => {
            btn.addEventListener('click', () => {
                const eng = btn.dataset.engine;
                if (state.requiredEngines.has(eng)) state.requiredEngines.delete(eng);
                else state.requiredEngines.add(eng);
                state.activePlaybook = 'custom';
                syncProFilterUI();
                getBridge()?.applyAndRender();
            });
        });

        // Min Delivery % Input
        document.getElementById('sp-filter-delivery-min')?.addEventListener('input', (e) => {
            const raw = e.target.value;
            state.deliveryMin = raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
            state.activePlaybook = 'custom';
            getBridge()?.applyAndRender();
        });

        // Keep Fundamentals accordion active badge live
        [
            'filter-mktcap-min', 'filter-mktcap-max',
            'filter-pe-min', 'filter-pe-max',
            'filter-roe-min', 'filter-roe-max',
            'filter-rev-growth-min', 'filter-rev-growth-max'
        ].forEach(id => {
            document.getElementById(id)?.addEventListener('input', () => syncFundamentalsAccordionBadge());
        });

        // Daily | Weekly Playbook Mode Toggle
        document.querySelectorAll('#sp-pb-mode-toggle [data-pb-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
                setPlaybookMode(btn.dataset.pbMode);
            });
        });

        // Pro Playbook Preset Buttons
        document.querySelectorAll('#sp-playbook-strip .sp-playbook-btn[data-playbook]').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.playbook;
                const cfg = PRO_PLAYBOOKS[key];
                if (!cfg) return;
                applyFilterSnapshot(cfg, key);
            });
        });

        // Save Custom Screen
        document.getElementById('sp-btn-save-custom-screen')?.addEventListener('click', saveCurrentCustomScreen);
        document.getElementById('sp-custom-screen-name')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                saveCurrentCustomScreen();
            }
        });

        // Collapsible Sector Rotation Strip (Motion Spring Accordion)
        document.getElementById('sp-sector-strip-head')?.addEventListener('click', () => {
            state.sectorStripCollapsed = !state.sectorStripCollapsed;
            savePrefs();
            const strip = document.getElementById('sp-sector-strip');
            const body = document.getElementById('sp-sector-strip-body');
            if (strip && body && window.motionAccordion?.animateCollapse) {
                window.motionAccordion.animateCollapse(body, !state.sectorStripCollapsed, {
                    containerEl: strip,
                    collapsedClass: 'collapsed',
                });
            } else {
                strip?.classList.toggle('collapsed', state.sectorStripCollapsed);
            }
            const chev = document.getElementById('sp-sector-strip-chev');
            if (chev) chev.style.transform = state.sectorStripCollapsed ? 'rotate(-90deg)' : '';
        });

        // Multi-Select Inline Bulk Bar Actions
        document.getElementById('sp-bulk-charts-btn')?.addEventListener('click', () => {
            const selected = getBridge()?.getSelectedTickers() || [];
            if (!selected.length) return;
            const queueObjs = selected.map(sym => findStock(sym) || { clean_ticker: sym });
            openInChartsWithQueue(selected[0], queueObjs);
        });
        document.getElementById('sp-bulk-copy-tv-btn')?.addEventListener('click', () => {
            copyTickersForTradingView(true);
        });
        document.getElementById('sp-bulk-wl-btn')?.addEventListener('click', (e) => {
            getBridge()?.addSelectedToWatchlist(e);
        });
        document.getElementById('sp-bulk-clear-btn')?.addEventListener('click', () => {
            getBridge()?.clearSelectedTickers();
        });

        // Live theme-switch & Simple Volume settings sync for embedded LightweightCharts instances
        function refreshScreenerVolumeLayers() {
            if (inspVolCtx && typeof inspVolCtx.refresh === 'function') {
                try { inspVolCtx.refresh(); } catch (_) {}
            }
            if (window.MomentumSimpleVolume) {
                gridCharts.forEach(entry => {
                    try {
                        if (entry.volSeries && Array.isArray(entry.fullCandles) && entry.fullCandles.length) {
                            const prof = window.MomentumSimpleVolume.computeProfile(entry.fullCandles, { interval: '1d' });
                            entry.volSeries.setData(prof.bars.slice(-(entry.visibleLen || 75)));
                        }
                    } catch (_) {}
                });
            }
        }
        window.MomentumSimpleVolume?.onChange(() => {
            requestAnimationFrame(refreshScreenerVolumeLayers);
        });
        document.addEventListener('astryx:theme-changed', () => {
            requestAnimationFrame(() => {
                const theme = getChartThemeColors();
                if (inspChart) {
                    try {
                        inspChart.applyOptions({
                            layout: { background: { type: 'solid', color: theme.bg }, textColor: theme.text },
                            rightPriceScale: { borderColor: theme.border },
                            timeScale: { borderColor: theme.border }
                        });
                    } catch (_) {}
                }
                gridCharts.forEach(entry => {
                    try {
                        entry.chart?.applyOptions({
                            layout: { background: { type: 'solid', color: theme.bg }, textColor: theme.dim }
                        });
                    } catch (_) {}
                });
            });
        });

        // Keep Table vs Grid clean when switching between R:R Setups tab and normal tabs
        document.querySelectorAll('#screener-tabs .tab-btn').forEach(tabBtn => {
            tabBtn.addEventListener('click', () => {
                const tab = tabBtn.dataset.tab;
                setTimeout(() => {
                    const gridWrap = document.getElementById('sp-chart-grid-container');
                    const tableWrap = document.getElementById('main-table-container');
                    if (tab === 'rr-setups') {
                        gridWrap?.classList.add('hidden');
                    } else {
                        if (state.viewMode === 'grid') {
                            if (tableWrap) tableWrap.style.display = 'none';
                            gridWrap?.classList.remove('hidden');
                            renderChartGrid();
                        } else {
                            if (tableWrap) tableWrap.style.display = '';
                            gridWrap?.classList.add('hidden');
                        }
                    }
                }, 0);
            });
        });

        // Keyboard Triage
        document.addEventListener('keydown', handleKeydown);
    }

    function init() {
        if (state.initialized) return;
        state.initialized = true;
        loadPrefs();

        // Portal slide-over Filter Builder Drawer & backdrop to document.body so fixed positioning
        // is always anchored cleanly to the browser viewport without ancestor transform clipping.
        const backdrop = document.getElementById('sp-filter-backdrop');
        const drawer = document.getElementById('sp-filter-drawer');
        if (backdrop && backdrop.parentElement !== document.body) {
            document.body.appendChild(backdrop);
        }
        if (drawer && drawer.parentElement !== document.body) {
            document.body.appendChild(drawer);
        }

        // Apply persisted inspector & sector strip states
        document.getElementById('sp-workspace-split')?.classList.toggle('inspector-closed', !state.inspectorOpen);
        document.getElementById('sp-btn-toggle-inspector')?.classList.toggle('active', state.inspectorOpen);
        document.getElementById('sp-sector-strip')?.classList.toggle('collapsed', state.sectorStripCollapsed);
        const chev = document.getElementById('sp-sector-strip-chev');
        if (chev && state.sectorStripCollapsed) chev.style.transform = 'rotate(-90deg)';

        renderCustomScreens();
        bindEvents();

        // Hydrate immediately if app.js already populated filteredStocks
        const existingFiltered = getBridge()?.getFiltered() || window.filteredStocks || [];
        const existingAll = getBridge()?.getStocks() || window.stocksData || [];
        if (existingFiltered.length > 0) {
            const pag = getBridge()?.getPagination() || { currentPage: 1, itemsPerPage: 25 };
            onResultsUpdated(existingFiltered, existingAll, pag.currentPage, pag.itemsPerPage);
        }
        // Quietly warm exact daily-bar swing playbooks cache in background
        loadSwingPlaybooks(false);
    }

    // Export Public Controller
    window.ScreenerPro = {
        matchesExtraFilters,
        getExtraFilterCount,
        resetProFilters,
        onResultsUpdated,
        onSelectionUpdated,
        inspectStock,
        getActiveTicker: () => state.activeTicker,
        getSwingPlaybookEntry,
        getActiveSwingPlaybookFilter: () => state.swingPlaybookFilter,
        loadSwingPlaybooks,
        setViewMode,
        toggleInspector,
        openFilterDrawer,
        closeFilterDrawer,
        openInChartsWithQueue
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
