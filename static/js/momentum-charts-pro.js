/**
 * MomentumCharts Pro Intelligence Extension
 *
 * Adds four synchronized institutional upgrades to #view-charts:
 *  1. Top Synchronized Benchmark Mini-Chart Strip (CNXSMALLCAP / NIFTY 50 / MIDCAP 150 / NIFTY 500)
 *  2. Toggleable On-Chart Overlays: Company Context Card, 4Q Financials Mini-Table
 *     (Consistent / Accelerating dots), Top-Right Setup/ADR/Turnover HUD, UC/LC Circuit Limit
 *     Price Lines, HVY & Pullback Callouts, and N/I/PP Timeline Event Markers
 *  3. Top-Toolbar Concall Quarter + Management Trust Score Chip & Body-Portaled Audit Popover
 *  4. Right Sidebar "Key Triggers, Active Theme & Corporate Filings" Panel + On-Demand Gemini AI Concall Audit
 */
(function () {
    'use strict';

    const PRO_PREFS_KEY = 'mc_pro_overlays_v1';
    const BENCH_KEYS = ['CNXSMALLCAP', 'NIFTY50', 'MIDCAP150', 'NIFTY500'];

    const BENCH_MIN_H = 88;       // 30px header + 58px compact chart
    const BENCH_DEFAULT_H = 148;  // 30px header + 118px crisp candlestick chart
    const BENCH_EXPANDED_H = 264; // 30px header + 234px expanded analysis chart

    const DEFAULT_PRO_PREFS = {
        benchVisible: true,
        benchHeight: BENCH_DEFAULT_H,
        benchSymbol: 'AUTO', // 'AUTO' | 'CNXSMALLCAP' | 'NIFTY50' | 'MIDCAP150' | 'NIFTY500'
        showCompanyCard: true,
        showFinancialsTable: true,
        showHudAndCircuits: true,
        showCallouts: true,
        finQuarterMode: '4q', // '4q' | '8q'
    };

    function readProPrefs() {
        try {
            const raw = window.safeStorage ? window.safeStorage.getItem(PRO_PREFS_KEY) : localStorage.getItem(PRO_PREFS_KEY);
            if (!raw) return { ...DEFAULT_PRO_PREFS };
            return Object.assign({}, DEFAULT_PRO_PREFS, JSON.parse(raw));
        } catch (_) {
            return { ...DEFAULT_PRO_PREFS };
        }
    }

    function saveProPrefs(prefs) {
        try {
            const s = JSON.stringify(prefs);
            if (window.safeStorage) window.safeStorage.setItem(PRO_PREFS_KEY, s);
            else localStorage.setItem(PRO_PREFS_KEY, s);
        } catch (_) {}
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtCr(val) {
        const n = Number(val);
        if (!Number.isFinite(n) || n <= 0) return '—';
        if (n >= 1000) return '₹' + Math.round(n).toLocaleString('en-IN') + ' Cr';
        if (n >= 10) return '₹' + n.toFixed(0) + ' Cr';
        return '₹' + n.toFixed(1) + ' Cr';
    }

    function fmtSignedPct(val, decimals = 0) {
        if (val == null || !Number.isFinite(Number(val))) return '—';
        const n = Number(val);
        return (n > 0 ? '+' : '') + n.toFixed(decimals) + '%';
    }

    function pctClass(val) {
        if (val == null || !Number.isFinite(Number(val))) return 'flat';
        const n = Number(val);
        if (n > 0) return 'up';
        if (n < 0) return 'dn';
        return 'flat';
    }

    function fmtVolCompact(v) {
        const n = Number(v) || 0;
        if (n >= 1e7) return (n / 1e7).toFixed(2) + 'Cr';
        if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
        if (n >= 1e5) return (n / 1e5).toFixed(1) + 'L';
        if (n >= 1e3) return (n / 1e3).toFixed(0) + 'K';
        return String(Math.round(n));
    }

    const proState = {
        prefs: readProPrefs(),
        activeSymbol: '',
        activeInterval: '1d',
        activeRange: '5y',
        activeLayout: '1',
        activePane: null,
        activeCandles: [],
        activeStockInfo: null,
        activeBenchmarkMeta: null,

        // Dossier & AI Audit state
        dossier: null,
        dossierLoading: false,
        dossierAbort: null,
        dossierInFlightSym: '',
        dossierCache: new Map(), // sym -> { ts, dossier }
        aiAuditCache: new Map(), // sym -> audit
        aiAuditLoading: false,
        aiAuditError: null,
        aiPdfDownloading: false,
        activeReportTab: 'concall', // 'concall' | 'catalysts' | 'guidance' | 'storyline'
        catalystsCache: new Map(), // sym -> report
        catalystsLoading: false,
        catalystsError: null,
        catalystsPdfDownloading: false,
        guidanceCache: new Map(), // sym -> report
        guidanceLoading: false,
        guidanceError: null,
        guidancePdfDownloading: false,
        storylineCache: new Map(), // sym -> { report, svgLight, svgDark }
        storylineLoading: false,
        storylineError: null,
        storylineTheme: 'light', // 'light' | 'dark'
        storylineSelectedPin: null,
        storylinePdfDownloading: false,

        // Benchmark Mini-Chart state
        benchChart: null,
        benchSeries: null,
        benchCandles: [],
        benchCandlesRaw: [],
        benchReplayClipped: false,
        benchLast: null,
        benchChangePct: 0,
        benchResolvedKey: 'CNXSMALLCAP',
        benchLoadedKey: '',
        benchInFlightSig: '',
        benchAbort: null,
        benchResizeObs: null,

        // Active pane overlays & price lines
        circuitLines: [],
        circuitLinesSeries: null,
        calloutRaf: null,

        // Trust Popover state
        trustPopoverEl: null,
        trustPopoverOpen: false,
        trustAnchorEl: null,

        bound: false,
    };

    // ==================== 1. BENCHMARK MINI-CHART STRIP ====================
    function isBenchStripAllowed() {
        return Boolean(proState.prefs.benchVisible) && proState.activeLayout !== '4';
    }

    function resolveAutoBenchKey(dossier, stockInfo) {
        if (proState.prefs.benchSymbol && proState.prefs.benchSymbol !== 'AUTO') {
            return proState.prefs.benchSymbol;
        }
        // Sync strictly with Mansfield RS 3-tier benchmark_meta when available
        const bmKey = String(proState.activeBenchmarkMeta?.key || '').toLowerCase();
        if (bmKey === 'nifty50') return 'NIFTY50';
        if (bmKey === 'midcap150') return 'MIDCAP150';
        if (bmKey === 'smallcap250') return 'CNXSMALLCAP';
        if (bmKey === 'nifty500') return 'NIFTY500';

        const mcap = Number(dossier?.marketCapCr || stockInfo?.mkt_cap_cr || stockInfo?.market_cap_cr || 0);
        if (mcap >= 25000) return 'NIFTY50';
        if (mcap >= 5000) return 'MIDCAP150';
        return 'CNXSMALLCAP';
    }

    function getMaxBenchHeight() {
        const ws = document.querySelector('#view-charts .mc-center-col') || document.getElementById('view-charts');
        const wsH = ws?.clientHeight || window.innerHeight || 760;
        return Math.max(240, Math.min(460, Math.floor(wsH * 0.48)));
    }

    function clampBenchHeight(h) {
        const num = Number(h);
        const fallback = BENCH_DEFAULT_H;
        const val = Number.isFinite(num) ? num : fallback;
        return Math.max(BENCH_MIN_H, Math.min(getMaxBenchHeight(), Math.round(val)));
    }

    function updateBenchExpandButtonUI() {
        const expBtn = document.getElementById('mc-pro-btn-bench-expand');
        if (!expBtn) return;
        const visible = isBenchStripAllowed();
        const curH = clampBenchHeight(proState.prefs.benchHeight);
        const isTall = visible && curH >= 210;
        expBtn.classList.toggle('active', isTall);
        expBtn.title = isTall
            ? 'Restore Standard Benchmark Height (or drag bottom divider)'
            : 'Expand Benchmark Chart Height (or drag bottom divider)';
    }

    function applyBenchHeight(heightPx, persist = false) {
        const clamped = clampBenchHeight(heightPx);
        proState.prefs.benchHeight = clamped;
        if (persist) saveProPrefs(proState.prefs);

        const strip = document.getElementById('mc-pro-bench-strip');
        if (strip && isBenchStripAllowed()) {
            strip.style.height = `${clamped}px`;
        }
        updateBenchExpandButtonUI();
        resizeBenchChart();
        window.__mcProBridge?.resizeAllPanes?.();
    }

    function applyBenchStripVisibility(skipFetch = false) {
        const strip = document.getElementById('mc-pro-bench-strip');
        const btn = document.getElementById('mc-pro-btn-bench');
        const showCanvas = isBenchStripAllowed();
        if (strip) {
            strip.classList.remove('hidden');
            strip.classList.toggle('is-collapsed', !showCanvas);
            if (showCanvas) {
                strip.style.height = `${clampBenchHeight(proState.prefs.benchHeight)}px`;
            } else {
                strip.style.height = '30px';
            }
        }
        if (btn) btn.classList.toggle('active', Boolean(proState.prefs.benchVisible));
        updateBenchExpandButtonUI();

        if (showCanvas) {
            ensureBenchChartCreated();
            resizeBenchChart();
            if (!skipFetch) {
                loadBenchmarkSeries(false);
            }
        }
        window.__mcProBridge?.resizeAllPanes?.();
    }

    function getBenchThemeColors() {
        const isLight = typeof window.__mcProBridge?.isLightTheme === 'function'
            ? window.__mcProBridge.isLightTheme()
            : (document.body?.getAttribute('data-theme') === 'light'
                || document.documentElement?.getAttribute('data-theme') === 'light'
                || document.body?.getAttribute('data-astryx-theme') === 'daylight');
        return {
            bg: isLight ? '#ffffff' : '#090d16',
            text: isLight ? '#475569' : '#94a3b8',
            grid: isLight ? 'rgba(15, 23, 42, 0.05)' : 'rgba(148, 163, 184, 0.06)',
            border: isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(148, 163, 184, 0.14)',
            up: isLight ? '#16a34a' : '#10b981',
            dn: isLight ? '#dc2626' : '#ef4444',
        };
    }

    function ensureBenchChartCreated() {
        if (proState.benchChart) return;
        const target = document.getElementById('mc-pro-bench-canvas');
        if (!target || !window.LightweightCharts) return;

        const rect = target.getBoundingClientRect();
        const th = getBenchThemeColors();
        const initH = Math.max(58, Math.floor(rect.height || (BENCH_DEFAULT_H - 30)));
        const chart = window.LightweightCharts.createChart(target, {
            width: Math.max(240, Math.floor(rect.width || 800)),
            height: initH,
            layout: {
                background: { type: 'solid', color: th.bg },
                textColor: th.text,
                fontSize: 10.5,
                fontFamily: "'IBM Plex Mono', monospace",
                attributionLogo: false,
            },
            grid: {
                vertLines: { visible: initH >= 130, color: th.grid },
                horzLines: { color: th.grid },
            },
            crosshair: {
                vertLine: { visible: true, labelVisible: false, color: 'rgba(148,163,184,0.35)', width: 1, style: 2 },
                horzLine: { visible: true, labelVisible: true, color: 'rgba(148,163,184,0.28)', width: 1, style: 2 },
            },
            rightPriceScale: {
                borderColor: th.border,
                scaleMargins: { top: 0.08, bottom: 0.08 },
                ticksVisible: initH >= 84,
                minimumWidth: 68,
            },
            timeScale: {
                visible: false,
                borderColor: th.border,
                rightOffset: 6,
            },
            handleScroll: false,
            handleScale: {
                mouseWheel: false,
                pinch: false,
                axisPressedMouseMove: { time: false, price: true },
                axisDoubleClickReset: { time: false, price: true },
            },
        });

        const createFn = window.__mcProBridge?.createSeriesSafe;
        let series = null;
        const seriesOpts = {
            upColor: th.up,
            downColor: th.dn,
            borderUpColor: th.up,
            borderDownColor: th.dn,
            wickUpColor: th.up,
            wickDownColor: th.dn,
            priceLineVisible: true,
            lastValueVisible: true,
        };
        if (typeof createFn === 'function') {
            series = createFn(chart, 'Candlestick', seriesOpts);
        } else if (typeof chart.addCandlestickSeries === 'function') {
            series = chart.addCandlestickSeries(seriesOpts);
        }

        proState.benchChart = chart;
        proState.benchSeries = series;

        if (typeof ResizeObserver !== 'undefined' && !proState.benchResizeObs) {
            proState.benchResizeObs = new ResizeObserver(() => resizeBenchChart());
            proState.benchResizeObs.observe(target);
        }
    }

    function resizeBenchChart() {
        const target = document.getElementById('mc-pro-bench-canvas');
        if (!proState.benchChart || !target) return;
        const r = target.getBoundingClientRect();
        if (r.width > 20 && r.height > 20) {
            const h = Math.floor(r.height);
            const th = getBenchThemeColors();
            proState.benchChart.applyOptions({
                width: Math.floor(r.width),
                height: h,
                grid: {
                    vertLines: { visible: h >= 130, color: th.grid },
                    horzLines: { color: th.grid },
                },
                rightPriceScale: {
                    ticksVisible: h >= 84,
                },
            });
        }
    }

    function applyThemeToBenchChart() {
        if (!proState.benchChart) return;
        const th = getBenchThemeColors();
        try {
            proState.benchChart.applyOptions({
                layout: { background: { type: 'solid', color: th.bg }, textColor: th.text },
                grid: { horzLines: { color: th.grid } },
                rightPriceScale: { borderColor: th.border },
                timeScale: { borderColor: th.border },
            });
            if (proState.benchSeries) {
                proState.benchSeries.applyOptions({
                    upColor: th.up,
                    downColor: th.dn,
                    borderUpColor: th.up,
                    borderDownColor: th.dn,
                    wickUpColor: th.up,
                    wickDownColor: th.dn,
                });
            }
        } catch (_) {}
    }

    function updateBenchOhlcReadout(bar) {
        const el = document.getElementById('mc-pro-bench-ohlc');
        if (!el) return;
        const b = bar || proState.benchLast;
        if (!b) {
            el.innerHTML = '<span class="mc-pro-muted">No benchmark bars</span>';
            return;
        }
        const idx = proState.benchCandles.findIndex(c => String(c.time) === String(b.time));
        const prev = idx > 0 ? proState.benchCandles[idx - 1] : null;
        const chgPct = prev && prev.close > 0 ? ((b.close - prev.close) / prev.close) * 100 : proState.benchChangePct;
        const cls = chgPct > 0 ? 'up' : (chgPct < 0 ? 'dn' : 'flat');
        const lbl = proState.benchResolvedKey === 'NIFTY50' ? 'NIFTY 50'
            : (proState.benchResolvedKey === 'MIDCAP150' ? 'MIDCAP 150'
                : (proState.benchResolvedKey === 'NIFTY500' ? 'NIFTY 500' : 'CNXSMALLCAP'));
        el.innerHTML = `
            <span class="mc-pro-bench-sym">${escapeHtml(lbl)}</span>
            <span class="mc-pro-bench-ohl-vals">
                <span>O <b>${Number(b.open).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
                <span>H <b>${Number(b.high).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
                <span>L <b>${Number(b.low).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
            </span>
            <span><b>${Number(b.close).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
            <span class="mc-pro-chg ${cls}">${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%</span>
        `;
    }

    function updateBenchTabsUI() {
        document.querySelectorAll('#mc-pro-bench-strip .mc-pro-bench-tab').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-bench') === proState.benchResolvedKey);
        });
    }

    function syncBenchReplaySlice() {
        if (!proState.benchSeries || !proState.benchCandlesRaw.length) return;
        const isReplay = Boolean(window.__mcProBridge?.isReplayActive?.());
        if (isReplay && proState.activeCandles.length) {
            const lastTime = proState.activeCandles[proState.activeCandles.length - 1].time;
            const sliced = proState.benchCandlesRaw.filter(c => {
                if (typeof c.time === typeof lastTime) return c.time <= lastTime;
                return String(c.time) <= String(lastTime);
            });
            proState.benchCandles = sliced;
            proState.benchLast = sliced.length ? sliced[sliced.length - 1] : null;
            proState.benchReplayClipped = true;
            try { proState.benchSeries.setData(sliced); } catch (_) {}
            updateBenchOhlcReadout(null);
        } else if (proState.benchReplayClipped) {
            proState.benchCandles = proState.benchCandlesRaw;
            proState.benchLast = proState.benchCandlesRaw.length ? proState.benchCandlesRaw[proState.benchCandlesRaw.length - 1] : null;
            proState.benchReplayClipped = false;
            try { proState.benchSeries.setData(proState.benchCandlesRaw); } catch (_) {}
            updateBenchOhlcReadout(null);
        }
    }

    function syncBenchVisibleRange(pane) {
        if (!isBenchStripAllowed() || !proState.benchChart || !proState.benchCandles.length || !pane?.mainChart) return;
        try {
            const vis = pane.mainChart.timeScale().getVisibleRange();
            const firstTime = proState.benchCandles[0].time;
            const lastTime = proState.benchCandles[proState.benchCandles.length - 1].time;
            if (vis && vis.from != null && vis.to != null && typeof vis.from === typeof firstTime && typeof vis.to === typeof lastTime) {
                const clampedFrom = vis.from < firstTime ? firstTime : vis.from;
                const clampedTo = vis.to > lastTime ? lastTime : vis.to;
                if (clampedFrom < clampedTo) {
                    proState.benchChart.timeScale().setVisibleRange({ from: clampedFrom, to: clampedTo });
                    return;
                }
            }
            const lr = pane.mainChart.timeScale().getVisibleLogicalRange();
            if (lr) {
                const diff = proState.benchCandles.length - (pane.displayCandles?.length || proState.benchCandles.length);
                proState.benchChart.timeScale().setVisibleLogicalRange({
                    from: lr.from + diff,
                    to: lr.to + diff,
                });
            }
        } catch (_) {
            try { proState.benchChart.timeScale().fitContent(); } catch (__) {}
        }
    }

    function syncBenchCrosshair(timeVal) {
        if (!isBenchStripAllowed() || !proState.benchCandles.length) return;
        if (timeVal == null) {
            updateBenchOhlcReadout(null);
            return;
        }
        const key = String(timeVal);
        const exact = proState.benchCandles.find(c => String(c.time) === key);
        if (exact) {
            updateBenchOhlcReadout(exact);
            try {
                if (proState.benchChart && proState.benchSeries && typeof proState.benchChart.setCrosshairPosition === 'function') {
                    proState.benchChart.setCrosshairPosition(exact.close, exact.time, proState.benchSeries);
                }
            } catch (_) {}
        }
    }

    async function loadBenchmarkSeries(force = false) {
        if (!isBenchStripAllowed()) return;
        const benchKey = resolveAutoBenchKey(proState.dossier, proState.activeStockInfo);
        proState.benchResolvedKey = benchKey;
        updateBenchTabsUI();

        const reqSig = `${benchKey}|${proState.activeInterval}|${proState.activeRange}`;
        if (!force && proState.benchLoadedKey === reqSig && proState.benchCandles.length > 0) {
            syncBenchVisibleRange(proState.activePane);
            return;
        }
        if (!force && proState.benchInFlightSig === reqSig && proState.benchAbort) {
            return;
        }

        if (proState.benchAbort) {
            try { proState.benchAbort.abort(); } catch (_) {}
        }
        const controller = new AbortController();
        proState.benchAbort = controller;
        proState.benchInFlightSig = reqSig;

        const ohlcEl = document.getElementById('mc-pro-bench-ohlc');
        if (ohlcEl && !proState.benchCandles.length) {
            ohlcEl.innerHTML = `<span class="mc-pro-muted">Loading ${escapeHtml(benchKey)}...</span>`;
        }

        try {
            const url = `/api/chart/benchmark/${encodeURIComponent(benchKey)}?interval=${encodeURIComponent(proState.activeInterval)}&range=${encodeURIComponent(proState.activeRange)}`;
            const res = await fetch(url, { signal: controller.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            if (controller.signal.aborted) return;

            const candles = Array.isArray(json?.candles) ? json.candles : [];
            proState.benchCandlesRaw = candles;
            proState.benchCandles = candles;
            proState.benchReplayClipped = false;
            proState.benchLast = json?.last || (candles.length ? candles[candles.length - 1] : null);
            proState.benchChangePct = Number(json?.changePct || 0);
            proState.benchLoadedKey = reqSig;

            ensureBenchChartCreated();
            if (proState.benchSeries && candles.length) {
                proState.benchSeries.setData(candles);
                syncBenchReplaySlice();
                resizeBenchChart();
                syncBenchVisibleRange(proState.activePane);
            }
            updateBenchOhlcReadout(null);
        } catch (err) {
            if (err && err.name === 'AbortError') return;
            if (ohlcEl) ohlcEl.innerHTML = '<span class="mc-pro-muted">Benchmark unavailable</span>';
        } finally {
            if (proState.benchAbort === controller) {
                proState.benchAbort = null;
                proState.benchInFlightSig = '';
            }
        }
    }

    // ==================== 2. DOSSIER FETCHING & PREFETCH ====================
    function reanchorDossierCircuitWithCandles(dossier) {
        if (!dossier || !dossier.circuit || !dossier.circuit.bandPct || !Array.isArray(proState.activeCandles) || !proState.activeCandles.length) {
            return;
        }
        const len = proState.activeCandles.length;
        const prevBar = len >= 2 ? proState.activeCandles[len - 2] : proState.activeCandles[len - 1];
        const prevClose = Number(prevBar?.close || 0);
        if (prevClose > 0 && dossier.circuit.prevClose !== prevClose) {
            const band = Number(dossier.circuit.bandPct);
            dossier.circuit.prevClose = prevClose;
            dossier.circuit.upperCircuit = +(prevClose * (1 + band / 100)).toFixed(2);
            dossier.circuit.lowerCircuit = +(prevClose * (1 - band / 100)).toFixed(2);
        }
    }

    async function loadDossierForSymbol(symbol, force = false) {
        const sym = String(symbol || '').trim().toUpperCase();
        if (!sym) return;

        const cached = proState.dossierCache.get(sym);
        if (!force && cached && Date.now() - cached.ts < 20 * 60 * 1000) {
            if (proState.dossierAbort) {
                try { proState.dossierAbort.abort(); } catch (_) {}
                proState.dossierAbort = null;
                proState.dossierInFlightSym = '';
            }
            proState.dossier = cached.dossier;
            reanchorDossierCircuitWithCandles(proState.dossier);
            proState.dossierLoading = false;
            proState.aiAuditError = null;
            renderAllProSurfaces();
            if (proState.prefs.benchSymbol === 'AUTO' && resolveAutoBenchKey(proState.dossier, proState.activeStockInfo) !== proState.benchResolvedKey) {
                loadBenchmarkSeries(false);
            }
            prefetchNextQueueSymbol(sym);
            return;
        }

        if (!force && proState.dossierInFlightSym === sym && proState.dossierAbort) {
            return;
        }

        if (proState.dossierAbort) {
            try { proState.dossierAbort.abort(); } catch (_) {}
        }

        proState.dossier = null;
        proState.dossierLoading = true;
        proState.aiAuditError = null;
        renderAllProSurfaces(); // render crisp skeletons immediately

        const controller = new AbortController();
        proState.dossierAbort = controller;
        proState.dossierInFlightSym = sym;

        try {
            const params = new URLSearchParams();
            if (force) params.set('force', '1');
            if (Array.isArray(proState.activeCandles) && proState.activeCandles.length) {
                const lastC = proState.activeCandles[proState.activeCandles.length - 1];
                const prevC = proState.activeCandles.length >= 2 ? proState.activeCandles[proState.activeCandles.length - 2] : lastC;
                if (lastC?.close) params.set('close', String(lastC.close));
                if (prevC?.close) params.set('prevClose', String(prevC.close));
            }
            const qs = params.toString();
            const url = `/api/chart/dossier/${encodeURIComponent(sym)}${qs ? `?${qs}` : ''}`;
            const res = await fetch(url, { signal: controller.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const json = await res.json();
            if (controller.signal.aborted || proState.activeSymbol !== sym) return;

            proState.dossierLoading = false;
            proState.dossier = json?.dossier || null;
            if (proState.dossier) {
                reanchorDossierCircuitWithCandles(proState.dossier);
                proState.dossierCache.set(sym, { ts: Date.now(), dossier: proState.dossier });
            }
            if (json?.cachedAudit && Number(json.cachedAudit.schema_version || 0) >= 2 && !proState.aiAuditCache.has(sym)) {
                proState.aiAuditCache.set(sym, json.cachedAudit);
            }
            if (json?.cachedCatalysts && Number(json.cachedCatalysts.schema_version || 0) >= 2 && !proState.catalystsCache.has(sym)) {
                proState.catalystsCache.set(sym, json.cachedCatalysts);
            }
            if (json?.cachedGuidance && Number(json.cachedGuidance.schema_version || 0) >= 2 && !proState.guidanceCache.has(sym)) {
                proState.guidanceCache.set(sym, json.cachedGuidance);
            }
            renderAllProSurfaces();
            if (proState.prefs.benchSymbol === 'AUTO' && resolveAutoBenchKey(proState.dossier, proState.activeStockInfo) !== proState.benchResolvedKey) {
                loadBenchmarkSeries(false);
            }
            prefetchNextQueueSymbol(sym);
        } catch (err) {
            if (err && err.name === 'AbortError') return;
            proState.dossierLoading = false;
            renderAllProSurfaces();
        } finally {
            if (proState.dossierAbort === controller) {
                proState.dossierAbort = null;
                proState.dossierInFlightSym = '';
            }
        }
    }

    function prefetchNextQueueSymbol(currentSym) {
        try {
            const st = window.__mcProBridge?.getState?.();
            const list = st?.watchlistTickers || [];
            const idx = list.indexOf(currentSym);
            if (idx < 0) return;
            [idx + 1, idx + 2].forEach((targetIdx, offset) => {
                if (targetIdx >= list.length) return;
                const nextSym = list[targetIdx];
                if (nextSym && !proState.dossierCache.has(nextSym)) {
                    setTimeout(() => {
                        if (proState.dossierCache.has(nextSym) || proState.dossierInFlightSym === nextSym) return;
                        fetch(`/api/chart/dossier/${encodeURIComponent(nextSym)}`)
                            .then(r => r.ok ? r.json() : null)
                            .then(j => {
                                if (j?.dossier) proState.dossierCache.set(nextSym, { ts: Date.now(), dossier: j.dossier });
                            })
                            .catch(() => {});
                    }, 250 + offset * 450);
                }
            });
        } catch (_) {}
    }

    // ==================== 3. TECHNICAL VOLATILITY / VCP / PULLBACK / HVY MATH ====================
    function computeChartProMetrics(candles, stockInfo) {
        if (!Array.isArray(candles) || candles.length < 5) {
            return {
                turnoverCr: null,
                adrPct: null,
                vcpDetected: false,
                vcpContractionCount: 0,
                maxPullbackPct: null,
                recentPullbackPct: null,
                maxPullbackBar: null,
                recentPullbackBar: null,
                contractions: [],
                hvyBar: null,
                hvyLabel: null,
                pctFrom52wHigh: null,
            };
        }

        const last = candles[candles.length - 1];
        const turnoverCr = (last.close > 0 && last.volume > 0)
            ? +((last.close * last.volume) / 1e7).toFixed(1)
            : null;

        // 20D ADR %
        const adrSlice = candles.slice(-20);
        const adrSum = adrSlice.reduce((acc, c) => acc + (c.low > 0 ? ((c.high - c.low) / c.low) * 100 : 0), 0);
        const adrPct = adrSlice.length ? +(adrSum / adrSlice.length).toFixed(2) : null;

        // 52W High distance
        const slice252 = candles.slice(-252);
        const hi52 = Math.max(...slice252.map(c => c.high));
        const pctFrom52wHigh = hi52 > 0 ? +(((last.close - hi52) / hi52) * 100).toFixed(1) : null;

        // HVY (Highest Volume bar in last 252 bars / 1 year)
        let hvyBar = null;
        let maxVol = 0;
        for (const c of slice252) {
            if ((c.volume || 0) > maxVol) {
                maxVol = c.volume || 0;
                hvyBar = c;
            }
        }

        // Multi-swing VCP contraction & base pullback detector across last ~115 bars (~5 months on 1D)
        const baseSlice = candles.slice(-115);
        const n = baseSlice.length;
        const minSwing = Math.max(2.0, Math.min(3.5, (adrPct || 2.5) * 0.75));
        const rawContractions = [];

        if (n >= 10) {
            let mode = 'SEEK_PEAK';
            let peakIdx = 0;
            let peakHigh = baseSlice[0].high;
            let troughIdx = 0;
            let troughLow = baseSlice[0].low;

            for (let i = 1; i < n; i++) {
                const c = baseSlice[i];
                if (mode === 'SEEK_PEAK') {
                    if (c.high >= peakHigh) {
                        peakHigh = c.high;
                        peakIdx = i;
                    } else {
                        const dd = peakHigh > 0 ? ((c.low - peakHigh) / peakHigh) * 100 : 0;
                        const reqDd = (i >= n - 18 && rawContractions.length > 0) ? Math.min(minSwing, 1.5) : minSwing;
                        if (dd <= -reqDd && i > peakIdx) {
                            mode = 'SEEK_TROUGH';
                            troughIdx = i;
                            troughLow = c.low;
                        }
                    }
                } else {
                    if (c.low < troughLow) {
                        troughLow = c.low;
                        troughIdx = i;
                    }
                    const dropPts = peakHigh - troughLow;
                    const curDd = peakHigh > 0 ? ((troughLow - peakHigh) / peakHigh) * 100 : 0;
                    const barsSinceTrough = i - troughIdx;
                    const brokeAbovePeak = c.high > peakHigh && barsSinceTrough >= 1;
                    const retrace = dropPts > 0 ? (c.high - troughLow) / dropPts : 0;
                    const bouncePct = troughLow > 0 ? ((c.high - troughLow) / troughLow) * 100 : 0;
                    const confirmedBounce = barsSinceTrough >= 3 && retrace >= 0.55 && bouncePct >= 1.8;

                    if (brokeAbovePeak || confirmedBounce) {
                        if (curDd <= -1.4 && curDd >= -45 && peakIdx < troughIdx) {
                            rawContractions.push({
                                peakIdx,
                                troughIdx,
                                peakBar: baseSlice[peakIdx],
                                troughBar: baseSlice[troughIdx],
                                peakHigh,
                                troughLow,
                                ddPct: +curDd.toFixed(1),
                            });
                        }
                        mode = 'SEEK_PEAK';
                        peakIdx = i;
                        peakHigh = c.high;
                        troughIdx = i;
                        troughLow = c.low;
                    }
                }
            }

            // Capture active / right-edge pullback if price has started stabilizing off the trough
            if (mode === 'SEEK_TROUGH' && peakIdx < troughIdx) {
                const curDd = peakHigh > 0 ? ((troughLow - peakHigh) / peakHigh) * 100 : 0;
                const barsSinceTrough = (n - 1) - troughIdx;
                const lastBounce = (last.close - troughLow) / (peakHigh - troughLow || 1);
                const reqEdgeDd = rawContractions.length > 0 ? 1.4 : 2.2;
                if (curDd <= -reqEdgeDd && curDd >= -45 && (barsSinceTrough >= 1 || lastBounce >= 0.25)) {
                    rawContractions.push({
                        peakIdx,
                        troughIdx,
                        peakBar: baseSlice[peakIdx],
                        troughBar: baseSlice[troughIdx],
                        peakHigh,
                        troughLow,
                        ddPct: +curDd.toFixed(1),
                    });
                }
            }
        }

        // Merge falling-knife lower-high + lower-low cascades & overly close swings
        const merged = [];
        for (const item of rawContractions) {
            const prev = merged[merged.length - 1];
            if (prev && item.peakHigh < prev.peakHigh * 0.96 && item.troughLow < prev.troughLow && (item.troughIdx - prev.troughIdx) <= 35) {
                prev.troughIdx = item.troughIdx;
                prev.troughBar = item.troughBar;
                prev.troughLow = item.troughLow;
                prev.ddPct = +(((prev.troughLow - prev.peakHigh) / prev.peakHigh) * 100).toFixed(1);
            } else if (prev && (item.troughIdx - prev.troughIdx) < 5) {
                if (Math.abs(item.ddPct) > Math.abs(prev.ddPct)) merged[merged.length - 1] = { ...item };
            } else {
                merged.push({ ...item });
            }
        }

        // Keep up to 4 contractions (always retaining the deepest swing + newest right-side contractions)
        const validContractions = merged.filter(c => c.ddPct <= -1.4 && c.ddPct >= -45);
        let contractions = validContractions;
        if (validContractions.length > 4) {
            let deepest = validContractions[0];
            for (const c of validContractions) {
                if (Math.abs(c.ddPct) > Math.abs(deepest.ddPct)) deepest = c;
            }
            const recentThree = validContractions.slice(-3);
            const selected = new Set([...recentThree]);
            if (!selected.has(deepest)) {
                contractions = [deepest, ...recentThree].sort((a, b) => a.troughIdx - b.troughIdx);
            } else {
                contractions = validContractions.slice(-4);
            }
        }

        let maxItem = null;
        for (const c of contractions) {
            if (!maxItem || Math.abs(c.ddPct) > Math.abs(maxItem.ddPct)) {
                maxItem = c;
            }
        }

        contractions = contractions.map((c, idx) => {
            const isMax = c === maxItem;
            const isTight = !isMax && maxItem && Math.abs(c.ddPct) <= 8.5 && Math.abs(c.ddPct) < Math.abs(maxItem.ddPct) * 0.85;
            return {
                ...c,
                seq: idx + 1,
                isMax,
                isTight,
            };
        });

        const maxPullbackPct = maxItem ? maxItem.ddPct : null;
        const maxPullbackBar = maxItem ? maxItem.troughBar : null;

        const lastC = contractions.length ? contractions[contractions.length - 1] : null;
        const hasDistinctRecent = Boolean(lastC && maxItem && lastC.troughIdx !== maxItem.troughIdx);
        const recentPullbackPct = hasDistinctRecent ? lastC.ddPct : null;
        const recentPullbackBar = hasDistinctRecent ? lastC.troughBar : null;

        let vcpDetected = false;
        let vcpContractionCount = 0;

        if (contractions.length >= 2 && lastC && maxItem) {
            const firstC = contractions[0];
            const maxAbs = Math.abs(maxItem.ddPct);
            const lastAbs = Math.abs(lastC.ddPct);
            const isTightening = lastAbs <= 10.5 && (lastAbs <= maxAbs * 0.78 || lastAbs < Math.abs(firstC.ddPct) * 0.85);
            const nearHigh = (pctFrom52wHigh ?? -50) >= -18;
            const recentEnough = (n - 1 - lastC.troughIdx) <= 35;
            if (isTightening && nearHigh && recentEnough && !lastC.isMax) {
                vcpDetected = true;
                vcpContractionCount = contractions.length;
            }
        }

        // Fallback VCP tightness check: last 10D range <= 0.68 * prior 20D range & near 52W high
        if (!vcpDetected && candles.length >= 35) {
            const recent10 = candles.slice(-10);
            const prev20 = candles.slice(-30, -10);
            const r10 = (Math.max(...recent10.map(c => c.high)) - Math.min(...recent10.map(c => c.low))) / last.close;
            const r20 = (Math.max(...prev20.map(c => c.high)) - Math.min(...prev20.map(c => c.low))) / last.close;
            if (r20 > 0 && r10 < r20 * 0.68 && (pctFrom52wHigh ?? -50) >= -12) {
                vcpDetected = true;
                vcpContractionCount = contractions.length >= 2 ? contractions.length : 0;
            }
        }

        return {
            turnoverCr,
            adrPct,
            vcpDetected,
            vcpContractionCount,
            maxPullbackPct,
            recentPullbackPct,
            maxPullbackBar,
            recentPullbackBar,
            contractions,
            hvyBar,
            hvyLabel: hvyBar ? `HVY ${fmtVolCompact(hvyBar.volume)}` : null,
            pctFrom52wHigh,
        };
    }

    // ==================== 4. ON-CHART FLOATING OVERLAYS, UC/LC LINES & CALLOUTS ====================
    function shouldShowFloatingCards() {
        if (proState.activeLayout !== '1') return false;
        const paneW = proState.activePane?.mainWrap?.clientWidth || window.innerWidth;
        if (paneW < 620) return false;
        return true;
    }

    function renderTcsBarAndWatermark(pane) {
        const sym = String(proState.activeSymbol || pane?.symbol || '').trim().toUpperCase();
        const store = window.TcsStore;
        const info = (store && sym) ? store.getStockThemes(sym) : null;

        // 1. Slim Data Bar Strip (`#mc-pro-tcs-bar`) directly below topbar
        const pillsWrap = document.getElementById('mc-pro-tcs-pills');
        const editBtn = document.getElementById('mc-pro-tcs-edit-btn');
        if (editBtn && !editBtn.dataset.tcsBound) {
            editBtn.dataset.tcsBound = '1';
            editBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const curSym = String(proState.activeSymbol || '').trim().toUpperCase();
                if (!curSym || !window.TcsStore || typeof window.TcsStore.openInlineEditor !== 'function') return;
                window.TcsStore.openInlineEditor(editBtn, curSym, {
                    note: 'Charts Pro inline override',
                    onSaved: () => renderTcsBarAndWatermark(proState.activePane)
                });
            });
        }
        if (pillsWrap) {
            if (!info || !info.themes.length) {
                pillsWrap.innerHTML = `<span class="mc-pro-tcs-empty">${store && !store.isReady() ? 'Loading themes…' : 'Unmapped — click Edit to assign'}</span>`;
            } else {
                pillsWrap.innerHTML = info.themes.map(t => {
                    const hCls = store.healthToneClass(t.health);
                    const pCls = t.isPrimary ? ' is-primary' : ' is-secondary';
                    const tip = `${t.isPrimary ? 'Primary' : 'Secondary'} · ${t.name}${t.rank1m != null ? ` · #${t.rank1m} 1M` : ''}${t.health ? ` · ${t.health}` : ''}${t.s2Pct != null ? ` (${t.s2Pct}% S2)` : ''}\nClick to view constituents in Theme Radar`;
                    return `<button type="button" class="tcs-pill mc-pro-tcs-pill ${hCls}${pCls}" data-tcs-jump-slug="${escapeHtml(t.slug)}" data-tcs-origin-view="charts" data-tcs-origin-label="Charts · ${escapeHtml(sym)}" data-tcs-origin-sym="${escapeHtml(sym)}" title="${escapeHtml(tip)}">
                        ${t.isPrimary ? '<span class="mc-pro-tcs-dot"></span>' : ''}
                        <span class="tcs-pill-txt">${escapeHtml(t.name)}</span>
                        ${t.rank1m != null ? `<span class="tcs-pill-rk">#${t.rank1m}</span>` : ''}
                    </button>`;
                }).join('') + (info.isManual ? '<span class="mc-pro-tcs-manual" title="Protected manual override">PIN</span>' : '');
            }
        }

        // 2. Clickable On-Chart Primary Theme Watermark (top-left, inside left flex stack)
        if (!pane || !pane.mainWrap) return;
        const layer = ensureOverlayContainers(pane);
        if (!layer) return;
        const stack = layer.querySelector('.mc-pro-left-stack') || layer;
        let wm = stack.querySelector('.mc-pro-tcs-watermark');
        if (!wm) {
            wm = document.createElement('button');
            wm.type = 'button';
            wm.className = 'mc-pro-tcs-watermark hidden';
            stack.insertBefore(wm, stack.firstChild);
        }
        if (!info || !info.themes.length) {
            wm.classList.add('hidden');
            return;
        }
        const prim = info.themes[0];
        const rkTxt = prim.rank1m != null ? ` · #${prim.rank1m} 1M` : '';
        wm.className = `mc-pro-tcs-watermark ${store.healthToneClass(prim.health)}`;
        wm.setAttribute('data-tcs-jump-slug', prim.slug);
        wm.setAttribute('data-tcs-origin-view', 'charts');
        wm.setAttribute('data-tcs-origin-label', `Charts · ${sym}`);
        wm.setAttribute('data-tcs-origin-sym', sym);
        wm.title = `Open ${prim.name} constituents in Theme Radar`;
        wm.innerHTML = `<span class="mc-pro-tcs-wm-dot"></span><span>${escapeHtml(prim.name)}</span>${rkTxt ? `<span class="mc-pro-tcs-wm-rk">${escapeHtml(rkTxt)}</span>` : ''}`;
    }

    function ensureOverlayContainers(pane) {
        if (!pane || !pane.mainWrap) return null;
        let layer = pane.mainWrap.querySelector('.mc-pro-overlay-layer');
        if (!layer) {
            layer = document.createElement('div');
            layer.className = 'mc-pro-overlay-layer';
            layer.innerHTML = `
                <div class="mc-pro-left-stack">
                    <button type="button" class="mc-pro-tcs-watermark hidden"></button>
                    <div class="mc-pro-company-card hidden" id="mc-pro-company-card"></div>
                    <div class="mc-pro-fin-card hidden" id="mc-pro-fin-card"></div>
                </div>
                <div class="mc-pro-setup-hud hidden" id="mc-pro-setup-hud"></div>
                <div class="mc-pro-callouts-layer" id="mc-pro-callouts-layer"></div>
            `;
            pane.mainWrap.appendChild(layer);
        }
        return layer;
    }

    function clearCircuitLines() {
        if (proState.circuitLinesSeries && proState.circuitLines.length) {
            proState.circuitLines.forEach(line => {
                try { proState.circuitLinesSeries.removePriceLine(line); } catch (_) {}
            });
        }
        proState.circuitLines = [];
        proState.circuitLinesSeries = null;
    }

    function renderOnChartOverlays() {
        const pane = proState.activePane;
        if (!pane || !pane.mainWrap) return;
        const layer = ensureOverlayContainers(pane);
        if (!layer) return;

        // Clean overlays from inactive panes when switching active pane in split layouts
        document.querySelectorAll('#mc-pane-grid .mc-pro-overlay-layer').forEach(otherLayer => {
            if (otherLayer === layer) return;
            otherLayer.querySelector('.mc-pro-tcs-watermark')?.classList.add('hidden');
            otherLayer.querySelector('.mc-pro-company-card')?.classList.add('hidden');
            otherLayer.querySelector('.mc-pro-fin-card')?.classList.add('hidden');
            otherLayer.querySelector('.mc-pro-setup-hud')?.classList.add('hidden');
            const cLayer = otherLayer.querySelector('.mc-pro-callouts-layer');
            if (cLayer) cLayer.innerHTML = '';
        });

        renderTcsBarAndWatermark(pane);

        const companyEl = layer.querySelector('.mc-pro-company-card');
        const finEl = layer.querySelector('.mc-pro-fin-card');
        const hudEl = layer.querySelector('.mc-pro-setup-hud');

        const allowDesktop = shouldShowFloatingCards();
        const paneH = pane.mainWrap.clientHeight || 520;
        const paneW = pane.mainWrap.clientWidth || window.innerWidth;
        const dossier = proState.dossier;
        const metrics = computeChartProMetrics(proState.activeCandles, proState.activeStockInfo);
        const isReplay = Boolean(window.__mcProBridge?.isReplayActive?.());

        // Vertical collision prevention when both Company Card & 4Q Financials Table are active
        const wantCompany = Boolean(allowDesktop && proState.prefs.showCompanyCard && (dossier || proState.dossierLoading));
        const wantFin = Boolean(allowDesktop && proState.prefs.showFinancialsTable && (dossier || proState.dossierLoading));
        const bothWanted = wantCompany && wantFin;
        const compactCards = (bothWanted && paneH < 540) || paneH < 360;
        const sideBySideFin = bothWanted && paneH < 395 && paneW >= 820;
        const autoSuppressCompany = bothWanted && paneH < 350 && paneW < 820;

        companyEl.classList.toggle('is-compact', compactCards);
        finEl.classList.toggle('is-compact', compactCards);
        layer.querySelector('.mc-pro-left-stack')?.classList.toggle('is-side-by-side', sideBySideFin);
        finEl.classList.toggle('is-side-by-side', sideBySideFin);

        // --- A. Floating Company Context Card ---
        if (!wantCompany || autoSuppressCompany) {
            companyEl.classList.add('hidden');
        } else if (proState.dossierLoading && !dossier) {
            companyEl.classList.remove('hidden');
            companyEl.innerHTML = `
                <div class="mc-pro-skel-line w70"></div>
                <div class="mc-pro-skel-line w100"></div>
                <div class="mc-pro-skel-line w85"></div>
                <div class="mc-pro-skel-line w60"></div>
            `;
        } else if (dossier) {
            companyEl.classList.remove('hidden');
            const trustTone = dossier.trust?.tierTone || 'moderate';
            companyEl.innerHTML = `
                <div class="mc-pro-cc-hdr">
                    <span class="mc-pro-cc-name">${escapeHtml(dossier.companyName)}</span>
                    <div class="mc-pro-cc-right">
                        <span class="mc-pro-cc-sym mc-mono">${escapeHtml(dossier.symbol)}</span>
                        <button type="button" class="mc-pro-card-close" data-close-card="company" title="Hide Company Card">×</button>
                    </div>
                </div>
                <p class="mc-pro-cc-desc">${escapeHtml(dossier.description)}</p>
                <div class="mc-pro-cc-meta">
                    <span class="k">Theme</span><span class="v">${escapeHtml(dossier.theme || '—')}</span>
                    <span class="k">Sub-theme</span><span class="v">${escapeHtml(dossier.subTheme || '—')}</span>
                    <span class="k">Industry</span><span class="v">${escapeHtml(dossier.industry || '—')}</span>
                    <span class="k">Macro</span><span class="v">${escapeHtml(dossier.macro || '—')}</span>
                </div>
                <div class="mc-pro-cc-foot">
                    <button type="button" class="mc-pro-cc-foot-btn" data-open-triggers="1">
                        <span>Concall · ${escapeHtml(dossier.latestConcallQuarter || 'Tracked')}</span>
                    </button>
                    <button type="button" class="mc-pro-cc-trust ${trustTone}" data-open-trust="1">
                        <span>Trust ${dossier.trust?.score ?? '--'}%</span>
                    </button>
                </div>
            `;
            companyEl.querySelector('[data-close-card="company"]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                proState.prefs.showCompanyCard = false;
                saveProPrefs(proState.prefs);
                syncOverlayCheckboxes();
                renderOnChartOverlays();
            });
            companyEl.querySelector('[data-open-trust="1"]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleTrustPopover(e.currentTarget);
            });
            companyEl.querySelector('[data-open-triggers="1"]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                window.__mcProBridge?.openRightDrawer?.('triggers', false);
            });
        }

        // --- B. Floating 4Q / 8Q Financials Mini-Table ---
        if (!allowDesktop || !proState.prefs.showFinancialsTable || (!dossier && !proState.dossierLoading)) {
            finEl.classList.add('hidden');
        } else if (proState.dossierLoading && !dossier) {
            finEl.classList.remove('hidden');
            finEl.innerHTML = `
                <div class="mc-pro-skel-line w60"></div>
                <div class="mc-pro-skel-line w100"></div>
                <div class="mc-pro-skel-line w100"></div>
                <div class="mc-pro-skel-line w90"></div>
            `;
        } else if (dossier) {
            finEl.classList.remove('hidden');
            const is8q = proState.prefs.finQuarterMode === '8q';
            finEl.classList.toggle('is-8q', is8q);
            const mcapStr = fmtCr(dossier.marketCapCr);
            const roceStr = dossier.rocePct != null ? `ROCE ${Number(dossier.rocePct).toFixed(1)}%` : '';
            const q4 = Array.isArray(dossier.quarters) ? dossier.quarters : [];
            const q8 = Array.isArray(dossier.quarters8) && dossier.quarters8.length ? dossier.quarters8 : q4;
            const rows = is8q ? q8 : q4;
            const growthHeat = (val) => {
                if (val == null || !isFinite(Number(val))) return '';
                const n = Number(val);
                if (n >= 100) return ' heat-100';
                if (n >= 50) return ' heat-50';
                if (n >= 25) return ' heat-25';
                return '';
            };
            const trs = rows.length
                ? rows.map(q => `
                    <tr>
                        <td class="col-fq">${escapeHtml(q.period)}</td>
                        <td>${q.eps != null ? q.eps.toFixed(1) : '—'}</td>
                        <td class="${pctClass(q.epsYoYPct)}${growthHeat(q.epsYoYPct)}">${fmtSignedPct(q.epsYoYPct)}</td>
                        <td class="${pctClass(q.epsQoQPct)}">${fmtSignedPct(q.epsQoQPct)}</td>
                        <td>${q.salesCr != null ? q.salesCr.toLocaleString('en-IN') : '—'}</td>
                        <td class="${pctClass(q.salesYoYPct)}${growthHeat(q.salesYoYPct)}">${fmtSignedPct(q.salesYoYPct)}</td>
                        <td class="${pctClass(q.salesQoQPct)}">${fmtSignedPct(q.salesQoQPct)}</td>
                        <td>${q.opmPct != null ? q.opmPct + '%' : '—'}</td>
                        <td>${q.pe != null ? q.pe.toFixed(1) : '—'}</td>
                    </tr>
                `).join('')
                : `<tr><td colspan="9" class="mc-pro-fin-empty">Fewer than 4 quarters reported since listing</td></tr>`;
            const t = dossier.trends || { consistent: {}, accelerating: {} };
            const dot = (on, lbl) => `<span class="mc-pro-tdot-item"><i class="mc-pro-tdot ${on ? 'on' : ''}"></i>${lbl}</span>`;
            finEl.innerHTML = `
                <div class="mc-pro-fin-hdr">
                    <div class="mc-pro-fin-title mc-mono">
                        <span>MCap <b>${escapeHtml(mcapStr)}</b></span>
                        ${roceStr ? `<span class="mc-pro-muted">·</span><span>${escapeHtml(roceStr)}</span>` : ''}
                    </div>
                    <div class="mc-pro-fin-hdr-actions">
                        <span class="mc-pro-qmode-switch" role="group" aria-label="Quarter history depth">
                            <button type="button" class="mc-pro-qmode-btn ${!is8q ? 'active' : ''}" data-qmode="4q" title="Compact 4-quarter view">4Q</button>
                            <button type="button" class="mc-pro-qmode-btn ${is8q ? 'active' : ''}" data-qmode="8q" title="Expanded 8-quarter matrix (exposes base effects & margin trends)">8Q</button>
                        </span>
                        <button type="button" class="mc-pro-card-close" data-close-card="financials" title="Hide Quarterly Table">×</button>
                    </div>
                </div>
                <table class="mc-pro-fin-table mc-mono">
                    <thead>
                        <tr>
                            <th class="col-fq">FQ</th>
                            <th>EPS</th>
                            <th>YoY</th>
                            <th>QoQ</th>
                            <th>Sales</th>
                            <th>YoY</th>
                            <th>QoQ</th>
                            <th>OPM%</th>
                            <th>P/E</th>
                        </tr>
                    </thead>
                    <tbody>${trs}</tbody>
                </table>
                <div class="mc-pro-fin-trends">
                    <div class="mc-pro-trend-row">
                        <span class="mc-pro-trend-lbl">Consistent</span>
                        ${dot(t.consistent?.sales, 'Sales')}
                        ${dot(t.consistent?.pat, 'PAT')}
                        ${dot(t.consistent?.opm, 'OPM')}
                    </div>
                    <div class="mc-pro-trend-row">
                        <span class="mc-pro-trend-lbl">Accelerating</span>
                        ${dot(t.accelerating?.sales, 'Sales')}
                        ${dot(t.accelerating?.pat, 'PAT')}
                        ${dot(t.accelerating?.opm, 'OPM')}
                    </div>
                </div>
            `;
            finEl.querySelectorAll('[data-qmode]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const mode = btn.getAttribute('data-qmode') === '8q' ? '8q' : '4q';
                    if (proState.prefs.finQuarterMode === mode) return;
                    proState.prefs.finQuarterMode = mode;
                    saveProPrefs(proState.prefs);
                    renderOnChartOverlays();
                    if (mode === '8q' && proState.dossier && (!Array.isArray(proState.dossier.quarters8) || proState.dossier.quarters8.length <= 4)) {
                        loadDossierForSymbol(proState.dossier.symbol || proState.activeSymbol, true);
                    }
                });
            });
            finEl.querySelector('[data-close-card="financials"]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                proState.prefs.showFinancialsTable = false;
                saveProPrefs(proState.prefs);
                syncOverlayCheckboxes();
                renderOnChartOverlays();
            });
        }

        // --- C. Top-Right Setup & Volatility HUD ---
        if (!proState.prefs.showHudAndCircuits || proState.activeLayout === '4' || !proState.activeCandles.length) {
            hudEl.classList.add('hidden');
        } else {
            hudEl.classList.remove('hidden');
            const stageRaw = proState.activeStockInfo?.stage_label || proState.activeStockInfo?.stage || '';
            const stageMatch = String(stageRaw).match(/Stage\s*([1-4])/i);
            const stageNum = stageMatch ? stageMatch[1] : '';
            const stageTag = stageMatch ? `Stage ${stageNum}` : (stageRaw ? String(stageRaw).slice(0, 12) : '');
            const stageCls = stageNum ? `stg stg-${stageNum}` : 'stg';
            const circ = isReplay ? null : dossier?.circuit;
            const ucLine = circ && circ.bandPct && circ.upperCircuit
                ? `<div class="mc-pro-hud-row"><span class="k">UC ${circ.bandPct}%</span><span class="v up">₹${circ.upperCircuit.toFixed(1)}</span></div>
                   <div class="mc-pro-hud-row"><span class="k">LC ${circ.bandPct}%</span><span class="v dn">₹${circ.lowerCircuit.toFixed(1)}</span></div>`
                : (circ?.isFnoNoBand ? `<div class="mc-pro-hud-row"><span class="k">Band</span><span class="v flat">No Band (F&O)</span></div>` : '');

            const vcpBadgeText = metrics.vcpContractionCount >= 2 ? `VCP ${metrics.vcpContractionCount}T` : 'VCP';
            hudEl.innerHTML = `
                <div class="mc-pro-hud-tags">
                    ${metrics.vcpDetected ? `<span class="mc-pro-hud-flag vcp">${vcpBadgeText}</span>` : ''}
                    ${stageTag ? `<span class="mc-pro-hud-flag ${stageCls}" title="${escapeHtml(String(stageRaw))}">${escapeHtml(stageTag)}</span>` : ''}
                </div>
                <div class="mc-pro-hud-grid mc-mono">
                    ${metrics.turnoverCr != null ? `<div class="mc-pro-hud-row"><span class="k">₹Vol</span><span class="v">${metrics.turnoverCr >= 100 ? Math.round(metrics.turnoverCr) : metrics.turnoverCr.toFixed(1)} Cr</span></div>` : ''}
                    ${metrics.adrPct != null ? `<div class="mc-pro-hud-row"><span class="k">ADR</span><span class="v ${metrics.adrPct <= 5 ? 'up' : 'warn'}">${metrics.adrPct.toFixed(2)}%</span></div>` : ''}
                    ${ucLine}
                    ${metrics.maxPullbackPct != null ? `<div class="mc-pro-hud-row"><span class="k">MAX DD</span><span class="v dn">${metrics.maxPullbackPct.toFixed(1)}%</span></div>` : ''}
                    ${metrics.recentPullbackPct != null ? `<div class="mc-pro-hud-row"><span class="k">LAST DD</span><span class="v ${Math.abs(metrics.recentPullbackPct) <= 8 ? 'up' : 'dn'}">${metrics.recentPullbackPct.toFixed(1)}%</span></div>` : ''}
                </div>
            `;
        }

        // --- D. Projected HVY/Pullback Callouts (UC/LC kept exclusively in Top-Right HUD for a clean chart) ---
        clearCircuitLines();
        scheduleCalloutsRender(pane, metrics);
    }

    function scheduleCalloutsRender(pane, cachedMetrics) {
        if (proState.calloutRaf) cancelAnimationFrame(proState.calloutRaf);
        proState.calloutRaf = requestAnimationFrame(() => {
            proState.calloutRaf = null;
            renderCallouts(pane || proState.activePane, cachedMetrics);
        });
    }

    function renderCallouts(pane, cachedMetrics) {
        if (!pane || !pane.mainWrap || !pane.mainChart || !pane.mainSeries) return;
        const container = pane.mainWrap.querySelector('.mc-pro-callouts-layer');
        if (!container) return;

        if (!proState.prefs.showCallouts || proState.activeLayout === '4' || !proState.activeCandles.length) {
            container.innerHTML = '';
            return;
        }

        const metrics = cachedMetrics || computeChartProMetrics(proState.activeCandles, proState.activeStockInfo);
        const ts = pane.mainChart.timeScale();
        const w = pane.mainTarget?.clientWidth ? pane.mainTarget.clientWidth - 72 : 600;
        const h = pane.mainTarget?.clientHeight || 400;
        const items = [];

        const project = (bar, price) => {
            if (!bar) return null;
            const x = ts.timeToCoordinate(bar.time);
            const y = pane.mainSeries.priceToCoordinate(price);
            if (x == null || y == null || !isFinite(x) || !isFinite(y)) return null;
            if (x < 40 || x > w - 20 || y < 24 || y > h - 42) return null;
            return { x, y };
        };

        // 1. Multi-swing VCP & MAX pullback callouts (placed with priority + anti-overlap)
        const rawSwings = Array.isArray(metrics.contractions) && metrics.contractions.length
            ? metrics.contractions
            : [
                ...(metrics.maxPullbackBar && metrics.maxPullbackPct != null ? [{ troughBar: metrics.maxPullbackBar, ddPct: metrics.maxPullbackPct, isMax: true, isTight: false }] : []),
                ...(metrics.recentPullbackBar && metrics.recentPullbackPct != null ? [{ troughBar: metrics.recentPullbackBar, ddPct: metrics.recentPullbackPct, isMax: false, isTight: true }] : []),
            ];

        // Prioritize deepest (MAX) and rightmost contractions first if zoomed out & crowded
        const prioritized = [...rawSwings].sort((a, b) => {
            if (a.isMax !== b.isMax) return a.isMax ? -1 : 1;
            return (b.troughIdx ?? 0) - (a.troughIdx ?? 0);
        });

        const placedBoxes = [];
        for (const c of prioritized) {
            const pt = project(c.troughBar, c.troughBar.low);
            if (!pt) continue;
            const label = c.isMax ? `▲ MAX ${c.ddPct.toFixed(1)}%` : `● ${c.ddPct.toFixed(1)}%`;
            const estW = Math.max(54, label.length * 6.5 + 12);
            const cls = c.isMax ? 'dd-max' : (c.isTight ? 'dd-vcp' : 'dd-tight');
            let py = Math.min(h - 46, pt.y + 10);

            const collides = (testY) => placedBoxes.some(b =>
                Math.abs(pt.x - b.x) < (estW + b.w) * 0.52 && Math.abs(testY - b.y) < 20
            );

            if (collides(py)) {
                const altY = Math.min(h - 46, py + 20);
                if (!collides(altY) && altY <= h - 46) {
                    py = altY;
                } else {
                    continue;
                }
            }
            placedBoxes.push({ x: pt.x, y: py, w: estW });
            items.push(`<div class="mc-pro-callout ${cls} mc-mono" style="left:${pt.x.toFixed(1)}px;top:${py.toFixed(1)}px;">${label}</div>`);
        }

        // 2. HVY (Highest Volume in 1 Year) callout positioned above volume histogram region
        let hvyX = null;
        if (metrics.hvyBar && metrics.hvyLabel) {
            const x = ts.timeToCoordinate(metrics.hvyBar.time);
            if (x != null && isFinite(x) && x > 40 && x < w - 24) {
                hvyX = x;
                items.push(`<div class="mc-pro-callout hvy mc-mono" style="left:${x.toFixed(1)}px;bottom:78px;">${escapeHtml(metrics.hvyLabel)}</div>`);
            }
        }

        // 3. Lowest Volume of Quarter ('Q') & Year ('Y') badges strictly on Daily (1D) volume bars
        const isDailyPane = String(pane.interval || proState.activeInterval || '1d').toLowerCase() === '1d';
        if (isDailyPane && pane.volSigMap && pane.displayCandles?.length) {
            const lvCands = [];
            for (let i = 0; i < pane.displayCandles.length; i++) {
                const c = pane.displayCandles[i];
                if (!c || !(Number(c.volume) > 0)) continue;
                const sig = pane.volSigMap.get(String(c.time));
                if (!sig || !sig.lowestPeriod) continue;
                const x = ts.timeToCoordinate(c.time);
                if (x == null || !isFinite(x) || x < 24 || x > w - 18) continue;
                if (hvyX != null && Math.abs(x - hvyX) < 34) continue;
                lvCands.push({ x, period: sig.lowestPeriod, vol: Number(c.volume), date: String(c.time).slice(0, 10) });
            }
            // Prefer 'Y' over 'Q' when adjacent within 20px so badges never collide
            lvCands.sort((a, b) => {
                if (a.period !== b.period) return a.period === 'Y' ? -1 : 1;
                return b.x - a.x;
            });
            const placedLvXs = [];
            for (const lv of lvCands) {
                if (placedLvXs.length >= 14) break;
                if (placedLvXs.some(px => Math.abs(px - lv.x) < 20)) continue;
                placedLvXs.push(lv.x);
                const cls = lv.period === 'Y' ? 'lv-y' : 'lv-q';
                const tip = lv.period === 'Y' ? `Lowest volume in 1Y (${lv.date})` : `Lowest volume in Quarter (${lv.date})`;
                items.push(`<div class="mc-pro-callout ${cls} mc-mono" style="left:${lv.x.toFixed(1)}px;bottom:54px;" title="${escapeHtml(tip)}">${lv.period}</div>`);
            }
        }

        container.innerHTML = items.join('');
    }

    // ==================== 5. TOP TOOLBAR TRUST / CONCALL CHIPS & POPOVER ====================
    function renderToolbarProChips() {
        const concallBtn = document.getElementById('mc-pro-concall-btn');
        const concallLbl = document.getElementById('mc-pro-concall-label');
        const trustBtn = document.getElementById('mc-pro-trust-btn');
        const trustLbl = document.getElementById('mc-pro-trust-label');
        const railCount = document.getElementById('mc-rail-triggers-count');

        const d = proState.dossier;
        if (!d) {
            if (concallBtn) concallBtn.classList.add('hidden');
            if (trustBtn) {
                trustBtn.classList.toggle('hidden', !proState.dossierLoading);
                if (trustLbl) trustLbl.textContent = 'Trust --%';
                trustBtn.classList.remove('tone-high', 'tone-moderate', 'tone-caution');
            }
            if (railCount) railCount.classList.add('hidden');
            return;
        }

        if (concallBtn && concallLbl) {
            if (d.latestConcallQuarter) {
                concallLbl.textContent = `Concall · ${d.latestConcallQuarter}`;
                concallBtn.classList.remove('hidden');
            } else {
                concallBtn.classList.add('hidden');
            }
        }

        if (trustBtn && trustLbl) {
            trustLbl.textContent = `Trust ${d.trust?.score ?? '--'}%`;
            trustBtn.classList.remove('hidden', 'tone-high', 'tone-moderate', 'tone-caution');
            trustBtn.classList.add(`tone-${d.trust?.tierTone || 'moderate'}`);
        }

        if (railCount) {
            const cnt = Array.isArray(d.quarterlyHighlights) ? d.quarterlyHighlights.length : 0;
            railCount.textContent = cnt > 99 ? '99+' : String(cnt);
            railCount.classList.toggle('hidden', cnt <= 0);
        }
    }

    function ensureTrustPopoverEl() {
        if (proState.trustPopoverEl) return proState.trustPopoverEl;
        const el = document.createElement('div');
        el.id = 'mc-pro-trust-popover';
        el.className = 'mc-pro-trust-popover hidden';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', 'Management Trust Audit');
        document.body.appendChild(el);
        proState.trustPopoverEl = el;
        return el;
    }

    function closeTrustPopover() {
        proState.trustPopoverOpen = false;
        proState.trustAnchorEl = null;
        if (proState.trustPopoverEl) {
            proState.trustPopoverEl.classList.add('hidden');
        }
    }

    function renderTrustPopoverContent() {
        const el = ensureTrustPopoverEl();
        const d = proState.dossier;
        if (!d || !d.trust) {
            el.innerHTML = `<div class="mc-pro-tp-empty">Loading Management Trust Audit...</div>`;
            return;
        }
        const t = d.trust;
        const factorsHtml = (t.factors || []).map(f => `
            <div class="mc-pro-tp-row">
                <div class="mc-pro-tp-row-info">
                    <div class="mc-pro-tp-row-lbl">${escapeHtml(f.label)}</div>
                    <div class="mc-pro-tp-row-sub">${escapeHtml(f.detail)}</div>
                </div>
                <span class="mc-pro-tp-pts mc-mono ${f.status}">+${f.points}</span>
            </div>
        `).join('');

        el.innerHTML = `
            <div class="mc-pro-tp-hdr">
                <div class="mc-pro-tp-kicker">MANAGEMENT TRUST AUDIT</div>
                <div class="mc-pro-tp-score mc-mono tone-${t.tierTone}">
                    ${t.score}% <span>(${escapeHtml(t.tier.toUpperCase())})</span>
                </div>
            </div>
            <p class="mc-pro-tp-desc">${escapeHtml(t.summary)}</p>
            <div class="mc-pro-tp-list">${factorsHtml}</div>
            <div class="mc-pro-tp-foot">
                <span class="mc-pro-tp-base mc-mono">Base ${t.baseScore} + ${t.score - t.baseScore} pts</span>
                <button type="button" class="mc-btn primary" id="mc-pro-tp-run-ai">
                    <span>Run AI Concall Audit</span>
                </button>
            </div>
        `;
        el.querySelector('#mc-pro-tp-run-ai')?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeTrustPopover();
            window.__mcProBridge?.openRightDrawer?.('triggers', false);
            triggerAiConcallAudit(false);
        });
    }

    function toggleTrustPopover(anchorEl) {
        if (proState.trustPopoverOpen && proState.trustAnchorEl === anchorEl) {
            closeTrustPopover();
            return;
        }
        const el = ensureTrustPopoverEl();
        renderTrustPopoverContent();
        el.classList.remove('hidden');
        proState.trustPopoverOpen = true;
        proState.trustAnchorEl = anchorEl;

        const rect = anchorEl.getBoundingClientRect();
        const popW = Math.min(350, window.innerWidth - 20);
        el.style.width = `${popW}px`;
        const left = Math.max(10, Math.min(window.innerWidth - popW - 10, rect.right - popW));
        const top = Math.min(window.innerHeight - 360, rect.bottom + 8);
        el.style.left = `${left}px`;
        el.style.top = `${Math.max(52, top)}px`;
    }

    // ==================== 6. RIGHT SIDEBAR: KEY TRIGGERS, ACTIVE THEME & FILINGS ====================
    function renderTriggersDrawer() {
        const hdrSym = document.getElementById('mc-trig-header-sym');
        const cntEl = document.getElementById('mc-trig-catalyst-count');
        const secLine = document.getElementById('mc-trig-sector-line');
        const kpiStrip = document.getElementById('mc-trig-kpi-strip');
        const wlBtn = document.getElementById('mc-trig-wl-btn');
        const aiBtn = document.getElementById('mc-trig-ai-btn');
        const aiBox = document.getElementById('mc-trig-ai-audit-box');
        const aboutCard = document.getElementById('mc-trig-about-card');
        const callCard = document.getElementById('mc-trig-latest-call-card');
        const feedList = document.getElementById('mc-trig-feed-list');

        if (!hdrSym || !feedList) return;

        const sym = proState.activeSymbol || 'NSE';
        const d = proState.dossier;
        const stock = proState.activeStockInfo || {};
        const metrics = computeChartProMetrics(proState.activeCandles, stock);

        hdrSym.textContent = sym;
        if (wlBtn) {
            const rawTxt = String(window.__mcProBridge?.getWatchlistButtonText?.() || '').trim();
            wlBtn.textContent = rawTxt.includes('✓') || rawTxt.toLowerCase().includes('saved') ? '✓ In Watchlist' : '+ Watchlist';
        }

        if (proState.dossierLoading && !d) {
            if (cntEl) cntEl.textContent = 'Loading...';
            if (secLine) secLine.textContent = 'Fetching NSE taxonomy & quarterly triggers...';
            if (kpiStrip) kpiStrip.innerHTML = '';
            if (aboutCard) aboutCard.innerHTML = '<div class="mc-pro-skel-line w70"></div><div class="mc-pro-skel-line w100"></div><div class="mc-pro-skel-line w85"></div>';
            if (callCard) callCard.innerHTML = '<div class="mc-pro-skel-line w60"></div><div class="mc-pro-skel-line w100"></div>';
            feedList.innerHTML = '<div class="mc-pro-skel-line w100"></div><div class="mc-pro-skel-line w85"></div>';
            return;
        }

        if (!d) {
            if (cntEl) cntEl.textContent = '0 triggers';
            if (secLine) secLine.textContent = 'Benchmark index or equity metadata unavailable.';
            if (kpiStrip) kpiStrip.innerHTML = '';
            if (aboutCard) aboutCard.innerHTML = '<div class="mc-empty-note">Select an NSE equity symbol to view its company profile.</div>';
            if (callCard) callCard.innerHTML = '<div class="mc-empty-note">Select an NSE equity symbol to view its latest concall transcript.</div>';
            feedList.innerHTML = '<div class="mc-empty-note">No quarterly triggers available for this symbol.</div>';
            if (aiBox) aiBox.classList.add('hidden');
            return;
        }

        const qCount = Array.isArray(d.quarterlyHighlights) ? d.quarterlyHighlights.length : 0;
        if (cntEl) cntEl.textContent = `${qCount} ${qCount === 1 ? 'trigger' : 'triggers'}`;
        if (secLine) {
            const parts = [d.symbol, d.sector, d.industry].filter(Boolean);
            secLine.textContent = parts.join(' · ');
        }

        // Unboxed tabular KPI strip (zero pill clutter)
        if (kpiStrip) {
            const kpis = [];
            const rs = stock.rs_rating ?? stock.rs_percentile;
            if (rs != null) kpis.push(`<span>RS <b>${Math.round(Number(rs))}</b></span>`);
            if (metrics.pctFrom52wHigh != null) {
                const cls = metrics.pctFrom52wHigh >= -5 ? 'up' : '';
                kpis.push(`<span>52W High <b class="${cls}">${metrics.pctFrom52wHigh.toFixed(1)}%</b></span>`);
            }
            if (stock.stage_label || stock.stage) {
                kpis.push(`<span><b>${escapeHtml(String(stock.stage_label || stock.stage))}</b></span>`);
            }
            if (stock.mcs_score != null) {
                kpis.push(`<span>MCS <b>${Math.round(Number(stock.mcs_score))}</b></span>`);
            }
            if (d.trust?.score != null) {
                kpis.push(`<button type="button" class="mc-trig-trust-inline tone-${d.trust.tierTone}" id="mc-trig-inline-trust" title="Inspect Management Trust Audit">Trust <b>${d.trust.score}%</b></button>`);
            }
            kpiStrip.innerHTML = kpis.join('<span class="mc-pro-sep-dot">·</span>');
            kpiStrip.querySelector('#mc-trig-inline-trust')?.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleTrustPopover(e.currentTarget);
            });
        }

        // AI Concall Audit button & unified Research Reports tabs (CNCL · CTLS · GUID)
        const rawCachedAudit = proState.aiAuditCache.get(sym);
        const cachedAudit = rawCachedAudit && Number(rawCachedAudit.schema_version || 0) >= 2 ? rawCachedAudit : null;
        if (rawCachedAudit && !cachedAudit) proState.aiAuditCache.delete(sym);
        const cachedCatalysts = proState.catalystsCache.get(sym);
        const cachedGuidance = proState.guidanceCache.get(sym);
        const cachedStoryline = proState.storylineCache.get(sym);
        const activeTab = proState.activeReportTab || 'concall';

        if (aiBtn) {
            aiBtn.disabled = proState.aiAuditLoading;
            const span = aiBtn.querySelector('span');
            if (span) span.textContent = proState.aiAuditLoading ? 'Auditing Concalls...' : (cachedAudit ? 'Refresh AI Audit' : 'AI Concall Audit');
        }

        document.querySelectorAll('.mc-trig-rtab').forEach((btn) => {
            const tab = btn.getAttribute('data-report-tab');
            const isActive = tab === activeTab;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
            const hasData = (tab === 'concall' && Boolean(cachedAudit))
                || (tab === 'catalysts' && Boolean(cachedCatalysts))
                || (tab === 'guidance' && Boolean(cachedGuidance))
                || (tab === 'storyline' && Boolean(cachedStoryline));
            btn.classList.toggle('has-data', hasData);
        });

        if (aiBox) {
            if (activeTab === 'storyline') {
                renderStorylinePanel(aiBox, sym, cachedStoryline);
            } else if (activeTab === 'catalysts') {
                renderCatalystsPanel(aiBox, sym, cachedCatalysts);
            } else if (activeTab === 'guidance') {
                renderGuidancePanel(aiBox, sym, cachedGuidance);
            } else if (proState.aiAuditLoading) {
                aiBox.classList.remove('hidden');
                aiBox.innerHTML = `
                    <div class="mc-trig-ai-loading">
                        <div class="mc-spinner" style="width:14px;height:14px;border-width:2px;"></div>
                        <span>Reading concall &amp; filing PDFs, auditing guidance, credibility &amp; catalysts...</span>
                    </div>
                `;
            } else if (proState.aiAuditError && !cachedAudit) {
                aiBox.classList.remove('hidden');
                aiBox.innerHTML = `
                    <div class="mc-trig-ai-err">
                        <strong>AI Concall Audit Unavailable</strong>
                        <p>${escapeHtml(proState.aiAuditError)}</p>
                    </div>
                `;
            } else if (cachedAudit) {
                const errBannerHtml = proState.aiAuditError
                    ? `<div class="mc-trig-ai-err" style="margin-bottom:8px;"><strong>Refresh deferred</strong><p>${escapeHtml(proState.aiAuditError)} Showing last saved audit.</p></div>`
                    : '';
                aiBox.classList.remove('hidden');
                const providerLabel = cachedAudit.provider === 'nvidia-nim' ? 'NVIDIA NIM' : (cachedAudit.provider === 'gemini' ? 'Gemini' : 'AI');
                const srcList = Array.isArray(cachedAudit.sources_read) ? cachedAudit.sources_read : [];
                const totalPages = Number(cachedAudit.total_pages_read || 0);
                const totalAvail = Number(cachedAudit.total_pages_available || totalPages || 0);
                const safeLink = (u) => /^https?:\/\//i.test(String(u || ''));
                const srcLinksHtml = srcList
                    .filter(s => safeLink(s?.url))
                    .map(s => {
                        const dt = s.displayType || s.label || s.quarter || 'PDF';
                        const pgTxt = s.pageCount ? ` (${s.pagesSelected || s.pageCount}/${s.pageCount}p)` : '';
                        return `<a class="mc-trig-pdf-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(dt + pgTxt)} ↗</a>`;
                    })
                    .join(' · ');
                const badgeLabel = cachedAudit.audit_badge
                    || (cachedAudit.audit_mode === '2-quarter-transcript' ? '2-QUARTER CONCALL AUDIT'
                        : cachedAudit.audit_mode === 'single-quarter-transcript' ? 'SINGLE-QUARTER CONCALL AUDIT'
                            : cachedAudit.audit_mode === 'presentation-only' ? 'PRESENTATION AUDIT (NO TRANSCRIPT FILED)'
                                : 'FINANCIALS & FILINGS ONLY');
                const metaParts = [escapeHtml(providerLabel)];
                if (cachedAudit.entity_basis) metaParts.push(`${escapeHtml(cachedAudit.entity_basis)} Basis`);
                if (srcList.length > 0) {
                    metaParts.push(`${totalPages}/${Math.max(totalPages, totalAvail)} pg read`);
                } else {
                    metaParts.push('Financials &amp; filings only');
                }
                const metaLineHtml = `<div class="mc-trig-ai-meta">${metaParts.join(' · ')}${srcLinksHtml ? ` · ${srcLinksHtml}` : ''}</div>`;

                const deliveryVerdict = cachedAudit.concall_delivery_verdict || cachedAudit.credibility_verdict || 'Unverifiable (Single Quarter)';
                const deliveryRationale = cachedAudit.concall_delivery_rationale || cachedAudit.credibility_rationale || '';
                const dvSlug = String(deliveryVerdict).toLowerCase().replace(/[^a-z]+/g, '-');
                const callTone = cachedAudit.call_tone || cachedAudit.latest_call?.tone || 'Balanced';
                const ctSlug = String(callTone).toLowerCase().replace(/[^a-z]+/g, '-');
                const trustScore = d?.trust?.score;
                const trustBadgeHtml = typeof trustScore === 'number'
                    ? `<span class="mc-trig-ai-trust-pill tone-${escapeHtml(d.trust.tierTone || 'moderate')}">Trust ${Math.round(trustScore)}/100</span>`
                    : '';

                const execSummaryHtml = cachedAudit.executive_summary
                    ? `<p class="mc-trig-ai-rat"><strong>Executive Summary:</strong> ${escapeHtml(cachedAudit.executive_summary)}</p>`
                    : '';

                const takeawaysHtml = Array.isArray(cachedAudit.key_takeaways) && cachedAudit.key_takeaways.length
                    ? `<div class="mc-trig-ai-sub">Key Takeaways</div><ul class="mc-trig-ai-ul mc-trig-ai-takeaways">${cachedAudit.key_takeaways.map(t => {
                        const isWatch = Boolean(t?.is_watch_item);
                        const cls = isWatch ? 'is-watch' : (t?.tone === 'risk' ? 'tone-risk' : 'tone-pos');
                        const head = isWatch ? '' : (t?.headline || t?.title || '');
                        const ref = t?.page_ref ? ` <span class="mc-trig-ai-ref">[${escapeHtml(t.page_ref)}]</span>` : '';
                        return `<li class="${cls}">${head ? `<strong>${escapeHtml(head)}:</strong> ` : ''}${escapeHtml(t?.detail || '')}${ref}</li>`;
                    }).join('')}</ul>`
                    : '';

                const isPresOnly = cachedAudit.audit_mode === 'presentation-only';
                const thematicList = Array.isArray(cachedAudit.thematic_sections) && cachedAudit.thematic_sections.length
                    ? cachedAudit.thematic_sections
                    : null;
                const chaptersHtml = thematicList
                    ? `<div class="mc-trig-ai-sub">Thematic Deep Dive</div><div class="mc-trig-ai-chapters">${thematicList.map((sec, idx) => {
                        const bullets = (sec?.bullets || []).map(b => {
                            const ref = b?.page_ref ? ` <span class="mc-trig-ai-ref">[${escapeHtml(b.page_ref)}]</span>` : '';
                            return `<li class="tone-neu">${b?.headline ? `<strong>${escapeHtml(b.headline)}:</strong> ` : ''}${escapeHtml(b?.detail || '')}${ref}</li>`;
                        }).join('');
                        const pq = !isPresOnly && sec?.pull_quote && sec.pull_quote.verbatim_quote ? sec.pull_quote : null;
                        const q = pq
                            ? `<blockquote class="mc-trig-ai-quote">&ldquo;${escapeHtml(pq.verbatim_quote)}&rdquo; <span class="mc-trig-ai-cite">— ${escapeHtml([pq.speaker, pq.role, pq.page_ref].filter(Boolean).join(', '))}</span></blockquote>`
                            : '';
                        return `<details class="mc-trig-ai-chapter"${idx < 2 ? ' open' : ''}><summary>${escapeHtml(sec?.title || 'Section')}</summary><ul class="mc-trig-ai-ul">${bullets}</ul>${q}</details>`;
                    }).join('')}</div>`
                    : '';

                const isTwoQuarter = cachedAudit.audit_mode === '2-quarter-transcript';
                const guidanceHtml = Array.isArray(cachedAudit.guidance_commitments) && cachedAudit.guidance_commitments.length
                    ? `<div class="mc-trig-ai-sub">Guidance &amp; Commitments</div><div class="mc-trig-ai-table-wrap"><table class="mc-trig-ai-table"><thead><tr><th>Commitment</th><th>Specifics</th><th>Timeline</th></tr></thead><tbody>${cachedAudit.guidance_commitments.map(g => {
                        const stRaw = (!isTwoQuarter && String(g?.status || '').toLowerCase() === 'reiterated') ? 'New' : (g?.status || '');
                        const st = String(stRaw).toLowerCase();
                        const stCls = st.includes('rais') || st.includes('reit') ? 'tone-pos' : (st.includes('low') || st.includes('delay') ? 'tone-risk' : '');
                        const vsQ1 = (isTwoQuarter && g?.audit_vs_q1) ? `<div class="mc-trig-ai-mctx">vs Q-1: ${escapeHtml(g.audit_vs_q1)}</div>` : '';
                        return `<tr><td><strong>${escapeHtml(g?.commitment || '')}</strong>${stRaw ? `<div class="mc-trig-ai-tag ${stCls}">${escapeHtml(stRaw)}</div>` : ''}</td><td>${escapeHtml(g?.specifics || '')}${vsQ1}</td><td class="mc-mono">${escapeHtml(g?.timeline || '')}</td></tr>`;
                    }).join('')}</tbody></table></div>`
                    : '';

                const metricsHtml = Array.isArray(cachedAudit.key_metrics) && cachedAudit.key_metrics.length
                    ? `<div class="mc-trig-ai-sub">Key Operating Metrics</div><div class="mc-trig-ai-table-wrap"><table class="mc-trig-ai-table"><thead><tr><th>Metric</th><th style="text-align:right;white-space:nowrap;">Q0 Value</th><th>YoY / QoQ Context &amp; Ref</th></tr></thead><tbody>${cachedAudit.key_metrics.map(m => {
                        const val = m?.q0_value || m?.value || '';
                        const ctxBase = m?.context_yoy_qoq || m?.context || '';
                        const ref = m?.page_ref && !ctxBase.includes(m.page_ref) ? ` [${m.page_ref}]` : '';
                        return `<tr><td><strong>${escapeHtml(m?.metric || '')}</strong></td><td class="mc-mono mc-trig-num-nowrap" style="text-align:right;">${escapeHtml(val)}</td><td>${escapeHtml(ctxBase + ref)}</td></tr>`;
                    }).join('')}</tbody></table></div>`
                    : '';

                const pvdRows = (cachedAudit.promise_vs_delivery || []).map(p => {
                    const st = p.status || p.delivery_status || 'On Track';
                    const stSlug = String(st).toLowerCase().replace(/[^a-z]+/g, '-');
                    const ev = p.q0_evidence || p.evidence || p.q1_commitment || p.commitment || '';
                    const ref = p.page_ref && !ev.includes(p.page_ref) ? ` [${p.page_ref}]` : '';
                    return `
                    <div class="mc-trig-pvd-row">
                        <div class="mc-trig-pvd-top">
                            <span class="mc-trig-pvd-area">${escapeHtml(p.area)}</span>
                            <span class="mc-trig-pvd-stat status-${stSlug}">${escapeHtml(st)}</span>
                        </div>
                        <div class="mc-trig-pvd-ev">${escapeHtml(ev + ref)}</div>
                    </div>`;
                }).join('');

                const flagsHtml = Array.isArray(cachedAudit.flags_risks) && cachedAudit.flags_risks.length
                    ? `<div class="mc-trig-ai-sub warn">Flags, Risks &amp; Challenges</div><ul class="mc-trig-ai-ul mc-trig-ai-risks">${cachedAudit.flags_risks.map(r => {
                        const sev = String(r?.severity || 'Medium').toUpperCase();
                        const sevCls = sev === 'HIGH' ? 'sev-high' : (sev === 'LOW' ? 'sev-low' : 'sev-med');
                        const ref = r?.page_ref ? ` <span class="mc-trig-ai-ref">[${escapeHtml(r.page_ref)}]</span>` : '';
                        return `<li><span class="mc-trig-sev-pill ${sevCls}">${escapeHtml(sev)}</span> <strong>${escapeHtml(r?.headline || '')}:</strong> ${escapeHtml(r?.detail || '')}${ref}</li>`;
                    }).join('')}</ul>`
                    : '';

                const pdfBtnHtml = `
                    <button type="button" class="mc-trig-ai-pdf-btn" id="mc-trig-ai-pdf-btn" ${proState.aiPdfDownloading ? 'disabled' : ''} title="Download formatted Bloomberg-theme AI Concall Audit PDF report">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                            <polyline points="7 10 12 15 17 10"/>
                            <line x1="12" y1="15" x2="12" y2="3"/>
                        </svg>
                        <span>${proState.aiPdfDownloading ? 'Preparing...' : 'PDF'}</span>
                    </button>
                `;
                aiBox.innerHTML = `
                    ${errBannerHtml}
                    <div class="mc-trig-ai-badge-bar">
                        <span class="mc-trig-ai-mode-badge">${escapeHtml(badgeLabel)}</span>
                        <span class="mc-trig-ai-tone-pill tone-${escapeHtml(ctSlug)}">${escapeHtml(callTone)}</span>
                        ${trustBadgeHtml}
                    </div>
                    <div class="mc-trig-ai-hdr">
                        <span class="mc-trig-ai-title">Concall Delivery Audit</span>
                        <span class="mc-trig-ai-hdr-right">
                            <span class="mc-trig-ai-verdict verdict-${escapeHtml(dvSlug)}">${escapeHtml(deliveryVerdict)}</span>
                            ${pdfBtnHtml}
                        </span>
                    </div>
                    ${metaLineHtml}
                    ${execSummaryHtml}
                    ${deliveryRationale ? `<p class="mc-trig-ai-rat">${escapeHtml(deliveryRationale)}</p>` : ''}
                    ${takeawaysHtml}
                    ${pvdRows ? `<div class="mc-trig-ai-sub">Promise vs Delivery</div><div class="mc-trig-pvd-list">${pvdRows}</div>` : ''}
                    ${chaptersHtml}
                    ${guidanceHtml}
                    ${metricsHtml}
                    ${flagsHtml}
                `;
                aiBox.querySelector('#mc-trig-ai-pdf-btn')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    downloadAiConcallAuditPdf(sym, cachedAudit);
                });
            } else {
                aiBox.classList.add('hidden');
                aiBox.innerHTML = '';
            }
        }

        // Section 1: About the company (matching mockup format)
        if (aboutCard) {
            const prof = cachedAudit?.company_profile || d.companyProfile || null;
            const crumbs = [d.macro, d.industry || d.sector].filter(Boolean);
            const breadcrumbText = crumbs.length >= 2 && crumbs[0].toLowerCase() !== crumbs[1].toLowerCase()
                ? `${crumbs[0]} › ${crumbs[1]}`
                : (crumbs[0] || d.sector || '');
            const summaryText = prof?.summary || d.description || `${d.companyName || sym} operates in ${d.industry || d.sector || 'NSE equities'}.`;
            const bulletDefs = [
                { label: 'Segments', value: prof?.segments },
                { label: 'Products', value: prof?.products },
                { label: 'Background', value: prof?.background },
                { label: 'Markets', value: prof?.markets },
            ].filter(b => b.value && String(b.value).trim());

            const fullText = String(d.aboutFull || d.description || '').trim();
            const isExpanded = proState.aboutExpandedSym === sym;
            const canToggleMore = Boolean(fullText && fullText.length > summaryText.length + 30) || bulletDefs.length > 2;
            const shownBullets = isExpanded ? bulletDefs : bulletDefs.slice(0, 4);

            const bulletsHtml = shownBullets.length
                ? `<ul class="mc-about-list">${shownBullets.map(b => `<li><strong>${escapeHtml(b.label)}:</strong> ${escapeHtml(b.value)}</li>`).join('')}</ul>`
                : '';

            const extraFullHtml = isExpanded && fullText && fullText.length > summaryText.length + 30
                ? `<p class="mc-about-extra">${escapeHtml(fullText)}</p>`
                : '';

            aboutCard.innerHTML = `
                ${breadcrumbText ? `<div class="mc-about-crumb">${escapeHtml(breadcrumbText)}</div>` : ''}
                <p class="mc-about-summary">${escapeHtml(summaryText)}</p>
                ${bulletsHtml}
                ${extraFullHtml}
                ${canToggleMore ? `<button type="button" class="mc-about-more-btn" id="mc-about-read-more">${isExpanded ? 'Show less' : 'Read more'}</button>` : ''}
            `;
            aboutCard.querySelector('#mc-about-read-more')?.addEventListener('click', () => {
                proState.aboutExpandedSym = isExpanded ? null : sym;
                renderTriggersDrawer();
            });
        }

        // Section 2: Stock's latest call (matching mockup format)
        if (callCard) {
            const safeHttp = (u) => {
                const s = String(u || '').trim();
                return /^https?:\/\//i.test(s) ? s : '';
            };
            const lc = cachedAudit?.latest_call || null;
            const meta = d.latestCallMeta || {};
            const quarter = lc?.quarter || meta.quarter || d.latestConcallQuarter || 'Latest';
            const callDate = lc?.call_date || meta.dateLabel || '';
            const callUrl = safeHttp(lc?.call_url || meta.callUrl || (d.concallLinks?.[0]?.url || ''));
            const tone = lc?.tone || (proState.aiAuditLoading ? 'Analyzing' : '');
            const toneClass = tone ? `tone-${tone.toLowerCase().replace(/[^a-z]+/g, '-')}` : '';
            const updatedDateStr = d.updatedAt
                ? new Date(d.updatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                : '';

            const callLinkHtml = callUrl
                ? `<a class="mc-call-link" href="${escapeHtml(callUrl)}" target="_blank" rel="noopener noreferrer">Call page →</a>`
                : '';

            if (lc && (lc.summary || cachedAudit?.executive_summary)) {
                const execSum = cachedAudit?.executive_summary || lc.summary;
                const displayTone = cachedAudit?.call_tone || tone;
                const displayToneClass = displayTone ? `tone-${displayTone.toLowerCase().replace(/[^a-z]+/g, '-')}` : '';
                callCard.innerHTML = `
                    <div class="mc-call-hdr">
                        <span class="mc-call-hdr-left">
                            <span class="mc-call-dot" aria-hidden="true"></span>
                            <strong>Stock's latest call</strong>
                            <span class="mc-call-sym">${escapeHtml(sym)}</span>
                        </span>
                        <button type="button" class="mc-call-refresh-btn" id="mc-call-analyze-btn" title="Re-read latest concall PDFs">↻</button>
                    </div>
                    <div class="mc-call-meta-row">
                        <span class="mc-call-qtr">${escapeHtml(quarter)}</span>
                        ${callDate ? `<span class="mc-call-date">${escapeHtml(callDate)}</span>` : ''}
                        ${displayTone ? `<span class="mc-call-tone ${displayToneClass}">${escapeHtml(displayTone)}</span>` : ''}
                        ${callLinkHtml}
                    </div>
                    <div class="mc-call-box">
                        <p class="mc-call-summary">${escapeHtml(execSum)}</p>
                    </div>
                    ${updatedDateStr ? `<div class="mc-call-foot">Data ${escapeHtml(updatedDateStr)}</div>` : ''}
                `;
            } else {
                const latestQ = (d.quarterlyHighlights || [])[0] || null;
                const fallbackSummary = latestQ
                    ? `${latestQ.detail} Run the transcript reader to extract growth drivers, guidance, capacity, and order book.`
                    : `Read the latest ${quarter} concall transcript to extract management tone, growth drivers, guidance, capacity, and order book.`;
                callCard.innerHTML = `
                    <div class="mc-call-hdr">
                        <span class="mc-call-hdr-left">
                            <span class="mc-call-dot" aria-hidden="true"></span>
                            <strong>Stock's latest call</strong>
                            <span class="mc-call-sym">${escapeHtml(sym)}</span>
                        </span>
                    </div>
                    <div class="mc-call-meta-row">
                        <span class="mc-call-qtr">${escapeHtml(quarter)}</span>
                        ${callDate ? `<span class="mc-call-date">${escapeHtml(callDate)}</span>` : ''}
                        ${callLinkHtml}
                    </div>
                    <div class="mc-call-box">
                        <p class="mc-call-summary">${escapeHtml(fallbackSummary)}</p>
                        <button type="button" class="mc-call-analyze-btn" id="mc-call-analyze-btn" ${proState.aiAuditLoading ? 'disabled' : ''}>
                            ${proState.aiAuditLoading ? 'Reading latest concall PDF...' : 'Analyze latest call'}
                        </button>
                    </div>
                    ${updatedDateStr ? `<div class="mc-call-foot">Data ${escapeHtml(updatedDateStr)}</div>` : ''}
                `;
            }
            callCard.querySelector('#mc-call-analyze-btn')?.addEventListener('click', () => {
                triggerAiConcallAudit(Boolean(cachedAudit));
            });
        }

        // Quarterly Triggers Feed
        const cards = [];

        (d.quarterlyHighlights || []).forEach(qh => {
            cards.push(`
                <article class="mc-trig-card kind-quarter tone-${qh.tone}">
                    <div class="mc-trig-card-top">
                        <span class="mc-trig-card-title">⚡ ${escapeHtml(qh.headline)}</span>
                        <span class="mc-trig-card-date mc-mono">${escapeHtml(qh.period)}</span>
                    </div>
                    <p class="mc-trig-card-body">${escapeHtml(qh.detail)}</p>
                </article>
            `);
        });

        feedList.innerHTML = cards.length
            ? cards.join('')
            : '<div class="mc-empty-note">No recent quarterly triggers indexed for this symbol yet.</div>';
    }

    async function triggerAiConcallAudit(force = false) {
        const sym = proState.activeSymbol;
        if (!sym || proState.aiAuditLoading) return;
        const existing = proState.aiAuditCache.get(sym);
        if (!force && existing && Number(existing.schema_version || 0) >= 2) {
            renderTriggersDrawer();
            return;
        }
        proState.aiAuditLoading = true;
        proState.aiAuditError = null;
        renderTriggersDrawer();

        try {
            const ac = typeof AbortController === 'function' ? new AbortController() : null;
            const timeoutId = ac ? setTimeout(() => ac.abort(), 210000) : null;
            let res;
            try {
                res = await fetch('/api/chart/ai-concall-audit', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ symbol: sym, force }),
                    ...(ac ? { signal: ac.signal } : {}),
                });
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json?.success) {
                throw new Error(json?.error || `Audit failed (HTTP ${res.status})`);
            }
            if (proState.activeSymbol === sym && json.audit) {
                proState.aiAuditCache.set(sym, json.audit);
            }
        } catch (err) {
            proState.aiAuditError = err?.name === 'AbortError'
                ? 'Audit timed out after 3.5 minutes. Please retry.'
                : (err?.message || 'Unable to run AI Concall Audit right now.');
        } finally {
            proState.aiAuditLoading = false;
            renderTriggersDrawer();
        }
    }

    async function downloadAiConcallAuditPdf(sym, audit) {
        if (!sym || !audit || proState.aiPdfDownloading) return;
        proState.aiPdfDownloading = true;
        renderTriggersDrawer();

        try {
            const res = await fetch('/api/chart/ai-concall-audit/pdf', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbol: sym, audit }),
            });
            if (!res.ok) {
                const errJson = await res.json().catch(() => ({}));
                throw new Error(errJson?.error || `PDF export failed (HTTP ${res.status})`);
            }
            const blob = await res.blob();
            const cd = res.headers.get('Content-Disposition') || '';
            const fnMatch = cd.match(/filename="([^"]+)"/i);
            const filename = fnMatch ? fnMatch[1] : `${sym}_Concall_Audit.pdf`;

            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
        } catch (err) {
            proState.aiAuditError = err?.message || 'Unable to generate PDF report right now.';
        } finally {
            proState.aiPdfDownloading = false;
            renderTriggersDrawer();
        }
    }

    const PDF_ICON_SVG = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;

    function buildSourceLinksRow(sources) {
        const list = Array.isArray(sources) ? sources : [];
        if (!list.length) return '';
        const safeLink = (u) => /^https?:\/\//i.test(String(u || ''));
        const items = list.map((s) => {
            const lbl = escapeHtml(s?.displayType || s?.label || s?.kind || 'Source');
            const total = Number(s?.pageCount || s?.pagesRead || 0);
            const badge = s?.textStatus === 'scanned-or-empty'
                ? ' (scanned)'
                : (s?.pagesRead ? ` (${s.pagesRead}/${Math.max(s.pagesRead, total)}p)` : '');
            if (safeLink(s?.url)) {
                return `<a class="mc-trig-pdf-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${lbl}${escapeHtml(badge)} ↗</a>`;
            }
            return `<span>${lbl}${escapeHtml(badge)}</span>`;
        });
        return `<div class="mc-trig-rp-sources">${items.join(' · ')}</div>`;
    }

    function renderCatalystsPanel(aiBox, sym, rawReport) {
        const report = rawReport && Number(rawReport.schema_version || 0) >= 2 ? rawReport : null;
        if (rawReport && !report) proState.catalystsCache.delete(sym);
        aiBox.classList.remove('hidden');
        if (proState.catalystsLoading) {
            aiBox.innerHTML = `
                <div class="mc-trig-ai-loading">
                    <div class="mc-spinner" style="width:14px;height:14px;border-width:2px;"></div>
                    <span>Synthesizing forward Growth Catalysts across full transcripts, PPT &amp; NSE filings...</span>
                </div>
            `;
            return;
        }
        if (proState.catalystsError && !report) {
            aiBox.innerHTML = `
                <div class="mc-trig-ai-err">
                    <strong>Growth Catalysts Unavailable</strong>
                    <p>${escapeHtml(proState.catalystsError)}</p>
                    <button type="button" class="mc-trig-rp-cta" id="mc-trig-cat-run-btn" style="margin-top:8px;">Retry Generation</button>
                </div>
            `;
            aiBox.querySelector('#mc-trig-cat-run-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                triggerGrowthCatalysts(true);
            });
            return;
        }
        if (!report) {
            aiBox.innerHTML = `
                <div class="mc-trig-rp-empty">
                    <div class="mc-trig-rp-empty-hdr">
                        <strong>Growth Catalysts</strong>
                        <span class="mc-trig-rtab-code">CTLS</span>
                    </div>
                    <p>Strictly forward-looking, quantified catalysts extracted across full transcripts, latest presentation, and material exchange filings.</p>
                    <button type="button" class="mc-trig-rp-cta" id="mc-trig-cat-run-btn">Generate Growth Catalysts</button>
                </div>
            `;
            aiBox.querySelector('#mc-trig-cat-run-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                triggerGrowthCatalysts(false);
            });
            return;
        }

        const errBanner = proState.catalystsError
            ? `<div class="mc-trig-ai-err" style="margin-bottom:8px;"><strong>Refresh deferred</strong><p>${escapeHtml(proState.catalystsError)} Showing last saved report.</p></div>`
            : '';
        const covHtml = report.coverage_note
            ? `<div class="mc-trig-rp-note">${escapeHtml(report.coverage_note)}</div>`
            : '';
        const cats = Array.isArray(report.catalysts) ? report.catalysts : [];
        const safeLink = (u) => /^https?:\/\//i.test(String(u || ''));

        const cardsHtml = cats.map((c) => {
            const stCls = String(c?.status || '').toLowerCase().replace(/[^a-z]+/g, '-');
            const srcLbl = c.source_ref || c.source_label || c.source_date || 'Filing';
            const srcHtml = safeLink(c?.source_url)
                ? `<a class="mc-trig-pdf-link" href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(srcLbl)} ↗</a>`
                : `<span>${escapeHtml(srcLbl)}</span>`;
            return `
                <div class="mc-trig-cat-card st-${stCls}">
                    <div class="mc-trig-cat-top">
                        <span class="mc-trig-cat-rank mc-mono">${escapeHtml(String(c.rank || ''))}</span>
                        <strong class="mc-trig-cat-title">${escapeHtml(c.title || '')}</strong>
                        <span class="mc-trig-rp-badge st-${stCls}">${escapeHtml(c.status || 'ANNOUNCED')}</span>
                    </div>
                    <p class="mc-trig-cat-sum">${escapeHtml(c.summary || '')}</p>
                    <div class="mc-trig-cat-foot">
                        <span class="mc-trig-cat-meta mc-mono">${escapeHtml([c.category, c.quantified_impact || c.impact_metric, c.target_timeline || c.timeline].filter(Boolean).join(' · '))}</span>
                        <span class="mc-trig-cat-src">${srcHtml}</span>
                    </div>
                </div>
            `;
        }).join('');

        const pgTxt = report.total_pages_read ? ` · ${report.total_pages_read}/${Math.max(report.total_pages_read, report.total_pages_available || 0)}p read` : '';
        aiBox.innerHTML = `
            ${errBanner}
            <div class="mc-trig-ai-hdr">
                <span class="mc-trig-ai-title">Growth Catalysts · ${escapeHtml(report.as_of_label || 'Latest')}</span>
                <span class="mc-trig-ai-hdr-right">
                    <button type="button" class="mc-trig-rp-ref-btn" id="mc-trig-cat-ref-btn" title="Re-generate Growth Catalysts">↻</button>
                    <button type="button" class="mc-trig-ai-pdf-btn" id="mc-trig-cat-pdf-btn" ${proState.catalystsPdfDownloading ? 'disabled' : ''}>
                        ${PDF_ICON_SVG}
                        <span>${proState.catalystsPdfDownloading ? 'Preparing...' : 'PDF'}</span>
                    </button>
                </span>
            </div>
            <div class="mc-trig-ai-meta">${cats.length} forward catalysts · ${escapeHtml(report.entity_basis || 'Consolidated')} Basis${pgTxt}</div>
            ${report.executive_summary ? `<p class="mc-trig-ai-rat">${escapeHtml(report.executive_summary)}</p>` : ''}
            ${covHtml}
            <div class="mc-trig-cat-list">${cardsHtml}</div>
            ${buildSourceLinksRow(report.sources_read)}
        `;

        aiBox.querySelector('#mc-trig-cat-ref-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerGrowthCatalysts(true);
        });
        aiBox.querySelector('#mc-trig-cat-pdf-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            downloadGrowthCatalystsPdf(sym, report);
        });
    }

    function renderGuidancePanel(aiBox, sym, rawReport) {
        const report = rawReport && Number(rawReport.schema_version || 0) >= 2 ? rawReport : null;
        if (rawReport && !report) proState.guidanceCache.delete(sym);
        aiBox.classList.remove('hidden');
        if (proState.guidanceLoading) {
            aiBox.innerHTML = `
                <div class="mc-trig-ai-loading">
                    <div class="mc-spinner" style="width:14px;height:14px;border-width:2px;"></div>
                    <span>Auditing Guidance vs Delivery across up to 4 full transcripts, PPT &amp; NSE filings...</span>
                </div>
            `;
            return;
        }
        if (proState.guidanceError && !report) {
            aiBox.innerHTML = `
                <div class="mc-trig-ai-err">
                    <strong>Guidance Tracker Unavailable</strong>
                    <p>${escapeHtml(proState.guidanceError)}</p>
                    <button type="button" class="mc-trig-rp-cta" id="mc-trig-guid-run-btn" style="margin-top:8px;">Retry Generation</button>
                </div>
            `;
            aiBox.querySelector('#mc-trig-guid-run-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                triggerGuidanceTracker(true);
            });
            return;
        }
        if (!report) {
            aiBox.innerHTML = `
                <div class="mc-trig-rp-empty">
                    <div class="mc-trig-rp-empty-hdr">
                        <strong>Guidance &amp; Execution Tracker</strong>
                        <span class="mc-trig-rtab-code">GUID</span>
                    </div>
                    <p>Longitudinal audit tracking management promises against actual execution across up to 4 full transcripts, presentation, and material filings.</p>
                    <button type="button" class="mc-trig-rp-cta" id="mc-trig-guid-run-btn">Generate Guidance Tracker</button>
                </div>
            `;
            aiBox.querySelector('#mc-trig-guid-run-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                triggerGuidanceTracker(false);
            });
            return;
        }

        const errBanner = proState.guidanceError
            ? `<div class="mc-trig-ai-err" style="margin-bottom:8px;"><strong>Refresh deferred</strong><p>${escapeHtml(proState.guidanceError)} Showing last saved report.</p></div>`
            : '';
        const modeBannerHtml = Number(report.transcript_count || 0) < 2 && report.mode_banner
            ? `<div class="mc-trig-rp-note" style="border-color:rgba(56,189,248,0.4);color:#7dd3fc;">${escapeHtml(report.mode_banner)}</div>`
            : '';
        const covHtml = report.coverage_note
            ? `<div class="mc-trig-rp-note">${escapeHtml(report.coverage_note)}</div>`
            : '';
        const sc = report.scorecard || { delivered: 0, beat_raised: 0, on_track: 0, partial: 0, delayed: 0, missed: 0, pending: 0 };
        const items = Array.isArray(report.items) ? report.items : [];
        const safeLink = (u) => /^https?:\/\//i.test(String(u || ''));

        const scoreHtml = `
            <div class="mc-trig-guid-score mc-guid-7">
                <div class="gs-cell st-delivered"><b class="mc-mono">${sc.delivered || 0}</b><span>Deliv</span></div>
                <div class="gs-cell st-beat-raised"><b class="mc-mono">${sc.beat_raised || 0}</b><span>Beat+</span></div>
                <div class="gs-cell st-on-track"><b class="mc-mono">${sc.on_track || 0}</b><span>OnTrk</span></div>
                <div class="gs-cell st-partial"><b class="mc-mono">${sc.partial || 0}</b><span>Part</span></div>
                <div class="gs-cell st-delayed"><b class="mc-mono">${sc.delayed || 0}</b><span>Delay</span></div>
                <div class="gs-cell st-missed"><b class="mc-mono">${sc.missed || 0}</b><span>Miss</span></div>
                <div class="gs-cell st-pending"><b class="mc-mono">${sc.pending || 0}</b><span>Pend</span></div>
            </div>
        `;

        const cardsHtml = items.map((it) => {
            const verdict = it.verdict || it.status || 'ON TRACK';
            const stCls = String(verdict).toLowerCase().replace(/[^a-z]+/g, '-');
            const srcPair = [it.initial_source, it.latest_source].filter((v, i, a) => v && a.indexOf(v) === i).join(' → ');
            const srcHtml = safeLink(it?.source_url)
                ? `<a class="mc-trig-pdf-link" href="${escapeHtml(it.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(srcPair || it.source_label || 'Filing')} ↗</a>`
                : `<span>${escapeHtml(srcPair || it.source_label || '')}</span>`;
            return `
                <div class="mc-trig-cat-card st-${stCls}">
                    <div class="mc-trig-cat-top">
                        <span class="mc-trig-cat-rank mc-mono">${escapeHtml(String(it.rank || ''))}</span>
                        <strong class="mc-trig-cat-title">${escapeHtml(it.commitment_title || it.title || '')}</strong>
                        <span class="mc-trig-rp-badge st-${stCls}">${escapeHtml(verdict)}</span>
                    </div>
                    ${it.initial_commitment ? `<div class="mc-trig-guid-kv"><span>Initial:</span> ${escapeHtml(it.initial_commitment)}</div>` : ''}
                    ${(it.latest_outcome || it.latest_update) ? `<div class="mc-trig-guid-kv is-latest"><span>Latest:</span> ${escapeHtml(it.latest_outcome || it.latest_update)}</div>` : ''}
                    ${(it.audit_commentary || it.narrative) ? `<p class="mc-trig-cat-sum" style="margin-top:3px;">${escapeHtml(it.audit_commentary || it.narrative)}</p>` : ''}
                    <div class="mc-trig-cat-foot">
                        <span class="mc-trig-cat-meta mc-mono">${escapeHtml(it.scope ? `Scope: ${it.scope}` : (it.target_metric || ''))}</span>
                        <span class="mc-trig-cat-src">${srcHtml}</span>
                    </div>
                </div>
            `;
        }).join('');

        const pgTxt = report.total_pages_read ? ` · ${report.total_pages_read}/${Math.max(report.total_pages_read, report.total_pages_available || 0)}p read` : '';
        aiBox.innerHTML = `
            ${errBanner}
            <div class="mc-trig-ai-hdr">
                <span class="mc-trig-ai-title">Guidance Tracker · ${escapeHtml(report.as_of_label || 'Latest')}</span>
                <span class="mc-trig-ai-hdr-right">
                    <button type="button" class="mc-trig-rp-ref-btn" id="mc-trig-guid-ref-btn" title="Re-generate Guidance Tracker">↻</button>
                    <button type="button" class="mc-trig-ai-pdf-btn" id="mc-trig-guid-pdf-btn" ${proState.guidancePdfDownloading ? 'disabled' : ''}>
                        ${PDF_ICON_SVG}
                        <span>${proState.guidancePdfDownloading ? 'Preparing...' : 'PDF'}</span>
                    </button>
                </span>
            </div>
            <div class="mc-trig-ai-meta">${escapeHtml(report.entity_basis || 'Consolidated')} Basis${pgTxt}</div>
            ${modeBannerHtml}
            ${scoreHtml}
            ${report.executive_summary ? `<p class="mc-trig-ai-rat">${escapeHtml(report.executive_summary)}</p>` : ''}
            ${covHtml}
            <div class="mc-trig-cat-list">${cardsHtml}</div>
            ${buildSourceLinksRow(report.sources_read)}
        `;

        aiBox.querySelector('#mc-trig-guid-ref-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerGuidanceTracker(true);
        });
        aiBox.querySelector('#mc-trig-guid-pdf-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            downloadGuidanceTrackerPdf(sym, report);
        });
    }

    async function triggerGrowthCatalysts(force = false) {
        const sym = proState.activeSymbol;
        if (!sym || proState.catalystsLoading) return;
        const cached = proState.catalystsCache.get(sym);
        if (!force && cached && Number(cached.schema_version || 0) >= 2) {
            renderTriggersDrawer();
            return;
        }
        proState.activeReportTab = 'catalysts';
        proState.catalystsLoading = true;
        proState.catalystsError = null;
        renderTriggersDrawer();

        try {
            const ac = typeof AbortController === 'function' ? new AbortController() : null;
            const timeoutId = ac ? setTimeout(() => ac.abort(), 240000) : null;
            let res;
            try {
                res = await fetch('/api/chart/growth-catalysts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ symbol: sym, force }),
                    ...(ac ? { signal: ac.signal } : {}),
                });
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json?.success) {
                throw new Error(json?.error || `Generation failed (HTTP ${res.status})`);
            }
            if (proState.activeSymbol === sym && json.report) {
                proState.catalystsCache.set(sym, json.report);
            }
        } catch (err) {
            proState.catalystsError = err?.name === 'AbortError'
                ? 'Request timed out after 2.5 minutes. Please retry.'
                : (err?.message || 'Unable to generate Growth Catalysts right now.');
        } finally {
            proState.catalystsLoading = false;
            renderTriggersDrawer();
        }
    }

    async function triggerGuidanceTracker(force = false) {
        const sym = proState.activeSymbol;
        if (!sym || proState.guidanceLoading) return;
        const cached = proState.guidanceCache.get(sym);
        if (!force && cached && Number(cached.schema_version || 0) >= 2) {
            renderTriggersDrawer();
            return;
        }
        proState.activeReportTab = 'guidance';
        proState.guidanceLoading = true;
        proState.guidanceError = null;
        renderTriggersDrawer();

        try {
            const ac = typeof AbortController === 'function' ? new AbortController() : null;
            const timeoutId = ac ? setTimeout(() => ac.abort(), 240000) : null;
            let res;
            try {
                res = await fetch('/api/chart/guidance-tracker', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ symbol: sym, force }),
                    ...(ac ? { signal: ac.signal } : {}),
                });
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json?.success) {
                throw new Error(json?.error || `Generation failed (HTTP ${res.status})`);
            }
            if (proState.activeSymbol === sym && json.report) {
                proState.guidanceCache.set(sym, json.report);
            }
        } catch (err) {
            proState.guidanceError = err?.name === 'AbortError'
                ? 'Request timed out after 2.5 minutes. Please retry.'
                : (err?.message || 'Unable to generate Guidance Tracker right now.');
        } finally {
            proState.guidanceLoading = false;
            renderTriggersDrawer();
        }
    }

    async function downloadResearchPdf(endpoint, sym, payloadKey, payload, fallbackSuffix, flagKey, errKey) {
        if (!sym || !payload || proState[flagKey]) return;
        proState[flagKey] = true;
        renderTriggersDrawer();
        try {
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbol: sym, [payloadKey]: payload }),
            });
            if (!res.ok) {
                const errJson = await res.json().catch(() => ({}));
                throw new Error(errJson?.error || `PDF export failed (HTTP ${res.status})`);
            }
            const blob = await res.blob();
            const cd = res.headers.get('Content-Disposition') || '';
            const fnMatch = cd.match(/filename="([^"]+)"/i);
            const filename = fnMatch ? fnMatch[1] : `${sym}_${fallbackSuffix}.pdf`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
        } catch (err) {
            proState[errKey] = err?.message || 'Unable to generate PDF report right now.';
        } finally {
            proState[flagKey] = false;
            renderTriggersDrawer();
        }
    }

    function downloadGrowthCatalystsPdf(sym, report) {
        return downloadResearchPdf(
            '/api/chart/growth-catalysts/pdf',
            sym,
            'report',
            report,
            'Growth_Catalysts',
            'catalystsPdfDownloading',
            'catalystsError',
        );
    }

    function downloadGuidanceTrackerPdf(sym, report) {
        return downloadResearchPdf(
            '/api/chart/guidance-tracker/pdf',
            sym,
            'report',
            report,
            'Guidance_Tracker',
            'guidancePdfDownloading',
            'guidanceError',
        );
    }

    // ==================== 6B. PRICE-ACTION STORYLINE (`STORY`) ====================
    function triggerBlobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }

    function downloadStorylineSvg(sym, theme, svgStr, asOfDate) {
        const safeDate = asOfDate || new Date().toISOString().slice(0, 10);
        const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
        triggerBlobDownload(blob, `${sym}_STORYLINE_${theme.toUpperCase()}_${safeDate}.svg`);
    }

    async function exportStorylineClientPng(sym, theme, svgStr, asOfDate) {
        const safeDate = asOfDate || new Date().toISOString().slice(0, 10);
        const filename = `${sym}_STORYLINE_${theme.toUpperCase()}_${safeDate}.png`;
        try {
            if (document.fonts && document.fonts.ready) {
                await document.fonts.ready;
            }
            const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
            const objUrl = URL.createObjectURL(svgBlob);
            try {
                const img = new Image();
                img.decoding = 'sync';
                await new Promise((resolve, reject) => {
                    img.onload = resolve;
                    img.onerror = reject;
                    img.src = objUrl;
                });
                const canvas = document.createElement('canvas');
                canvas.width = 3200;
                canvas.height = 2240;
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Canvas unavailable');
                ctx.drawImage(img, 0, 0, 3200, 2240);
                const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
                if (!pngBlob) throw new Error('PNG conversion returned empty blob');
                triggerBlobDownload(pngBlob, filename);
                return;
            } finally {
                URL.revokeObjectURL(objUrl);
            }
        } catch (_err) {
            // Fallback to server-side @resvg/resvg-js 2x PNG with bundled Noto Sans TTFs
            const res = await fetch(`/api/v1/chart-pro/${encodeURIComponent(sym)}/storyline.png?theme=${encodeURIComponent(theme)}&download=1`);
            if (!res.ok) throw new Error(`PNG export failed (HTTP ${res.status})`);
            const blob = await res.blob();
            triggerBlobDownload(blob, filename);
        }
    }

    async function downloadStorylinePdf(sym, theme, asOfDate) {
        if (!sym || proState.storylinePdfDownloading) return;
        proState.storylinePdfDownloading = true;
        renderTriggersDrawer();
        try {
            const res = await fetch(`/api/v1/chart-pro/${encodeURIComponent(sym)}/storyline.pdf?theme=${encodeURIComponent(theme)}`);
            if (!res.ok) {
                const errJson = await res.json().catch(() => ({}));
                throw new Error(errJson?.error || `Storyline PDF failed (HTTP ${res.status})`);
            }
            const blob = await res.blob();
            const safeDate = asOfDate || new Date().toISOString().slice(0, 10);
            triggerBlobDownload(blob, `${sym}_STORYLINE_${theme.toUpperCase()}_${safeDate}.pdf`);
        } catch (err) {
            proState.storylineError = err?.message || 'Unable to download Storyline PDF.';
        } finally {
            proState.storylinePdfDownloading = false;
            renderTriggersDrawer();
        }
    }

    function openStorylineFullscreenModal(sym, bundle) {
        if (!bundle?.report) return;
        document.getElementById('mc-story-modal-backdrop')?.remove();

        let modalTheme = proState.storylineTheme || 'light';
        let zoomPct = 100;
        let selectedPin = proState.storylineSelectedPin || null;
        const report = bundle.report;
        const milestones = Array.isArray(report.milestones) ? report.milestones : [];

        const backdrop = document.createElement('div');
        backdrop.id = 'mc-story-modal-backdrop';
        backdrop.className = 'mc-story-modal-backdrop';

        const renderModal = () => {
            const svgStr = modalTheme === 'dark' ? bundle.svgDark : bundle.svgLight;
            const ms = milestones.find((m) => m.pinCode === selectedPin) || milestones.find((m) => m.isInflection) || milestones[0] || null;
            backdrop.innerHTML = `
                <div class="mc-story-modal-bar">
                    <div class="mc-story-modal-title">${escapeHtml(`${report.companyName} (${sym}) — Price-Action Storyline`)}</div>
                    <div class="mc-story-modal-tools">
                        <div class="mc-story-theme-seg">
                            <button type="button" class="mc-story-theme-btn ${modalTheme === 'light' ? 'active' : ''}" data-mtheme="light">Light</button>
                            <button type="button" class="mc-story-theme-btn ${modalTheme === 'dark' ? 'active' : ''}" data-mtheme="dark">Dark</button>
                        </div>
                        <button type="button" class="mc-story-exp-btn" data-mzoom="-25">−</button>
                        <button type="button" class="mc-story-exp-btn" data-mzoom="reset">${zoomPct}%</button>
                        <button type="button" class="mc-story-exp-btn" data-mzoom="25">+</button>
                        <button type="button" class="mc-story-exp-btn" data-mexp="png">PNG 2×</button>
                        <button type="button" class="mc-story-exp-btn" data-mexp="svg">SVG</button>
                        <button type="button" class="mc-story-exp-btn" data-mexp="pdf">PDF</button>
                        <button type="button" class="mc-story-exp-btn" data-mclose="1">Close ✕</button>
                    </div>
                </div>
                <div class="mc-story-modal-viewport ${modalTheme === 'light' ? 'is-light' : ''}">
                    <div class="mc-story-modal-canvas" style="width:${zoomPct}%;max-width:${Math.round(1600 * (zoomPct / 100))}px;">
                        ${svgStr}
                    </div>
                </div>
                ${ms ? `<div class="mc-story-modal-src"><strong>#${escapeHtml(ms.pinCode)} · ${escapeHtml(ms.displayMonth)} (₹${Math.round(ms.closePrice || 0).toLocaleString('en-IN')})</strong> — ${escapeHtml(ms.quarterOrEventLabel)}: ${escapeHtml(ms.phaseTitle)} · <em>Source: ${escapeHtml(ms.sourceRef || 'Exchange Filing')}</em></div>` : ''}
            `;

            backdrop.querySelectorAll('[data-mtheme]').forEach((b) => {
                b.addEventListener('click', () => {
                    modalTheme = b.getAttribute('data-mtheme') || 'light';
                    proState.storylineTheme = modalTheme;
                    renderModal();
                    renderTriggersDrawer();
                });
            });
            backdrop.querySelectorAll('[data-mzoom]').forEach((b) => {
                b.addEventListener('click', () => {
                    const act = b.getAttribute('data-mzoom');
                    if (act === 'reset') zoomPct = 100;
                    else zoomPct = Math.max(60, Math.min(225, zoomPct + Number(act)));
                    renderModal();
                });
            });
            backdrop.querySelector('[data-mexp="png"]')?.addEventListener('click', () => {
                exportStorylineClientPng(sym, modalTheme, modalTheme === 'dark' ? bundle.svgDark : bundle.svgLight, report.spine?.asOfDate);
            });
            backdrop.querySelector('[data-mexp="svg"]')?.addEventListener('click', () => {
                downloadStorylineSvg(sym, modalTheme, modalTheme === 'dark' ? bundle.svgDark : bundle.svgLight, report.spine?.asOfDate);
            });
            backdrop.querySelector('[data-mexp="pdf"]')?.addEventListener('click', () => {
                downloadStorylinePdf(sym, modalTheme, report.spine?.asOfDate);
            });
            backdrop.querySelector('[data-mclose="1"]')?.addEventListener('click', closeModal);
            backdrop.querySelectorAll('[data-pin]').forEach((el) => {
                el.addEventListener('click', () => {
                    selectedPin = el.getAttribute('data-pin');
                    proState.storylineSelectedPin = selectedPin;
                    renderModal();
                });
            });
        };

        const onKey = (ev) => {
            if (ev.key === 'Escape') closeModal();
        };
        const closeModal = () => {
            document.removeEventListener('keydown', onKey);
            backdrop.remove();
        };
        backdrop.addEventListener('click', (ev) => {
            if (ev.target === backdrop) closeModal();
        });
        document.addEventListener('keydown', onKey);
        document.body.appendChild(backdrop);
        renderModal();
    }

    function renderStorylinePanel(aiBox, sym, rawBundle) {
        const bundle = rawBundle && rawBundle.report && Number(rawBundle.report.schema_version || 0) >= 1 ? rawBundle : null;
        if (rawBundle && !bundle) proState.storylineCache.delete(sym);
        aiBox.classList.remove('hidden');

        if (proState.storylineLoading) {
            aiBox.innerHTML = `
                <div class="mc-trig-ai-loading">
                    <div class="mc-spinner" style="width:14px;height:14px;border-width:2px;"></div>
                    <span>Building 24-month NSE price curve &amp; synthesizing fundamental milestones...</span>
                </div>
            `;
            return;
        }
        if (proState.storylineError && !bundle) {
            aiBox.innerHTML = `
                <div class="mc-trig-ai-err">
                    <strong>Price-Action Storyline Unavailable</strong>
                    <p>${escapeHtml(proState.storylineError)}</p>
                    <button type="button" class="mc-trig-rp-cta" id="mc-trig-story-run-btn" style="margin-top:8px;">Retry Generation</button>
                </div>
            `;
            aiBox.querySelector('#mc-trig-story-run-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                triggerStoryline(true);
            });
            return;
        }
        if (!bundle) {
            aiBox.innerHTML = `
                <div class="mc-trig-rp-empty">
                    <div class="mc-trig-rp-empty-hdr">
                        <strong>Price-Action Storyline Infographic</strong>
                        <span class="mc-trig-rtab-code">STORY</span>
                    </div>
                    <p>Deterministic 24-month monthly NSE closing price chart overlaid with 6–8 verified fundamental milestones, call-day % reactions, and 1-click SVG / 2× PNG / Landscape PDF export.</p>
                    <button type="button" class="mc-trig-rp-cta" id="mc-trig-story-run-btn">Generate Storyline Infographic</button>
                </div>
            `;
            aiBox.querySelector('#mc-trig-story-run-btn')?.addEventListener('click', (e) => {
                e.stopPropagation();
                triggerStoryline(false);
            });
            return;
        }

        const report = bundle.report;
        const theme = proState.storylineTheme === 'dark' ? 'dark' : 'light';
        const svgStr = theme === 'dark' ? bundle.svgDark : bundle.svgLight;
        const milestones = Array.isArray(report.milestones) ? report.milestones : [];
        const activePin = proState.storylineSelectedPin || (milestones.find((m) => m.isInflection) || milestones[0])?.pinCode || null;
        const activeMs = milestones.find((m) => m.pinCode === activePin) || null;
        const errBanner = proState.storylineError
            ? `<div class="mc-trig-ai-err" style="margin-bottom:6px;"><strong>Notice</strong><p>${escapeHtml(proState.storylineError)}</p></div>`
            : '';

        const chipsHtml = milestones.map((m) => {
            const cls = [
                'mc-story-pin-chip',
                m.isInflection ? 'is-inf' : '',
                m.pinCode === activePin ? 'active' : '',
            ].filter(Boolean).join(' ');
            return `<button type="button" class="${cls}" data-story-chip="${escapeHtml(m.pinCode)}" title="${escapeHtml(`${m.displayMonth} · ${m.phaseTitle}`)}">${escapeHtml(`${m.pinCode} ${m.quarterOrEventLabel}`)}</button>`;
        }).join('');

        aiBox.innerHTML = `
            ${errBanner}
            <div class="mc-trig-ai-hdr">
                <span class="mc-trig-ai-title">Storyline · ${escapeHtml(report.spine?.stageLabel || '24M')}</span>
                <span class="mc-trig-ai-hdr-right">
                    <button type="button" class="mc-trig-rp-ref-btn" id="mc-trig-story-ref-btn" title="Regenerate Storyline">↻</button>
                </span>
            </div>
            <div class="mc-trig-ai-meta">${escapeHtml(report.spine?.windowLabel || '')} · ${milestones.length} milestones · ${escapeHtml(report.sourceSummary || '')}</div>
            <div class="mc-story-toolbar">
                <div class="mc-story-theme-seg">
                    <button type="button" class="mc-story-theme-btn ${theme === 'light' ? 'active' : ''}" data-story-theme="light">Light</button>
                    <button type="button" class="mc-story-theme-btn ${theme === 'dark' ? 'active' : ''}" data-story-theme="dark">Dark</button>
                </div>
                <div class="mc-story-export-row">
                    <button type="button" class="mc-story-exp-btn" id="mc-story-btn-png">PNG 2×</button>
                    <button type="button" class="mc-story-exp-btn" id="mc-story-btn-svg">SVG</button>
                    <button type="button" class="mc-story-exp-btn" id="mc-story-btn-pdf" ${proState.storylinePdfDownloading ? 'disabled' : ''}>${proState.storylinePdfDownloading ? 'PDF…' : 'PDF'}</button>
                    <button type="button" class="mc-story-exp-btn" id="mc-story-btn-zoom">⤢ Zoom</button>
                </div>
            </div>
            <div class="mc-story-stage-wrap ${theme === 'light' ? 'is-light' : ''}" id="mc-story-stage-wrap" title="Click to inspect fullscreen">
                ${svgStr}
                <span class="mc-story-zoom-hint">Click to Zoom ⤢</span>
            </div>
            <div class="mc-story-pin-chips">${chipsHtml}</div>
            ${activeMs ? `
                <div class="mc-story-source-bar">
                    <strong>#${escapeHtml(activeMs.pinCode)} · ${escapeHtml(activeMs.displayMonth)} (₹${Math.round(activeMs.closePrice || 0).toLocaleString('en-IN')})</strong>
                    — ${escapeHtml(activeMs.phaseTitle)}
                    ${activeMs.callDayRetPct !== null && activeMs.callDayRetPct !== undefined ? ` <span class="mc-mono">(${activeMs.callDayRetPct > 0 ? '+' : ''}${Number(activeMs.callDayRetPct).toFixed(1)}% call day)</span>` : ''}
                    <div style="margin-top:2px;opacity:0.86;">Source: ${escapeHtml(activeMs.sourceRef || 'Exchange Filing')}</div>
                </div>
            ` : ''}
        `;

        aiBox.querySelector('#mc-trig-story-ref-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerStoryline(true);
        });
        aiBox.querySelectorAll('[data-story-theme]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                proState.storylineTheme = btn.getAttribute('data-story-theme') === 'dark' ? 'dark' : 'light';
                renderTriggersDrawer();
            });
        });
        aiBox.querySelector('#mc-story-btn-png')?.addEventListener('click', (e) => {
            e.stopPropagation();
            exportStorylineClientPng(sym, theme, svgStr, report.spine?.asOfDate);
        });
        aiBox.querySelector('#mc-story-btn-svg')?.addEventListener('click', (e) => {
            e.stopPropagation();
            downloadStorylineSvg(sym, theme, svgStr, report.spine?.asOfDate);
        });
        aiBox.querySelector('#mc-story-btn-pdf')?.addEventListener('click', (e) => {
            e.stopPropagation();
            downloadStorylinePdf(sym, theme, report.spine?.asOfDate);
        });
        aiBox.querySelector('#mc-story-btn-zoom')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openStorylineFullscreenModal(sym, bundle);
        });
        aiBox.querySelector('#mc-story-stage-wrap')?.addEventListener('click', (e) => {
            const pinNode = e.target.closest?.('[data-pin]');
            if (pinNode) {
                e.stopPropagation();
                proState.storylineSelectedPin = pinNode.getAttribute('data-pin');
                renderTriggersDrawer();
                return;
            }
            openStorylineFullscreenModal(sym, bundle);
        });
        aiBox.querySelectorAll('[data-story-chip]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                proState.storylineSelectedPin = btn.getAttribute('data-story-chip');
                renderTriggersDrawer();
            });
        });
    }

    async function triggerStoryline(force = false) {
        const sym = proState.activeSymbol;
        if (!sym || proState.storylineLoading) return;
        const cached = proState.storylineCache.get(sym);
        if (!force && cached && cached.report && Number(cached.report.schema_version || 0) >= 1) {
            renderTriggersDrawer();
            return;
        }
        proState.activeReportTab = 'storyline';
        proState.storylineLoading = true;
        proState.storylineError = null;
        renderTriggersDrawer();

        try {
            const ac = typeof AbortController === 'function' ? new AbortController() : null;
            const timeoutId = ac ? setTimeout(() => ac.abort(), 240000) : null;
            let res;
            try {
                const url = `/api/v1/chart-pro/${encodeURIComponent(sym)}/storyline${force ? '?force=1' : ''}`;
                res = await fetch(url, { ...(ac ? { signal: ac.signal } : {}) });
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
            }
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json?.success || !json?.report) {
                throw new Error(json?.error || `Generation failed (HTTP ${res.status})`);
            }
            if (proState.activeSymbol === sym) {
                proState.storylineCache.set(sym, {
                    report: json.report,
                    svgLight: json.svgLight,
                    svgDark: json.svgDark,
                });
                const inf = (json.report.milestones || []).find((m) => m.isInflection);
                proState.storylineSelectedPin = inf ? inf.pinCode : (json.report.milestones?.[0]?.pinCode || null);
            }
        } catch (err) {
            proState.storylineError = err?.name === 'AbortError'
                ? 'Request timed out after 4 minutes. Please retry.'
                : (err?.message || 'Unable to generate Storyline infographic right now.');
        } finally {
            proState.storylineLoading = false;
            renderTriggersDrawer();
        }
    }

    function syncEventLegendUI() {
        const leg = document.querySelector('#view-charts .mc-pro-event-legend');
        if (!leg) return;
        const enabled = Boolean(window.__mcProBridge?.isEventMarkersEnabled?.());
        leg.classList.toggle('is-dimmed', !enabled);
        leg.title = enabled
            ? 'Showing E / N / I / PP event markers — click to hide'
            : 'Event markers hidden by chart preset — click to show E / N / I / PP dots';
        if (!leg.dataset.evToggleBound) {
            leg.dataset.evToggleBound = '1';
            leg.addEventListener('click', (e) => {
                e.stopPropagation();
                if (typeof window.__mcProBridge?.toggleEventMarkers === 'function') {
                    window.__mcProBridge.toggleEventMarkers();
                    syncEventLegendUI();
                }
            });
        }
    }

    function renderAllProSurfaces() {
        renderToolbarProChips();
        renderOnChartOverlays();
        renderTriggersDrawer();
        syncEventLegendUI();
        if (proState.trustPopoverOpen) renderTrustPopoverContent();
        if (proState.activePane && typeof proState.activePane._scheduleEventRailUpdate === 'function') {
            proState.activePane._scheduleEventRailUpdate();
        }
    }

    // ==================== 7. EXTRA EVENT RAIL MARKERS ('N', 'I', 'PP') ====================
    function getExtraEventDots(pane, findNearestBar, ts, railW, firstBarDate, lastBarDate, isReplay) {
        const dots = [];
        const d = proState.dossier;

        // 1. Filings ('N') and Insider/SAST ('I') markers from Dossier (cleanly de-clustered so no bunched caterpillar)
        if (d && Array.isArray(d.filings)) {
            const plottedXs = [];
            const MAX_FILING_DOTS = 5;
            for (const f of d.filings) {
                if (plottedXs.length >= MAX_FILING_DOTS) break;
                if (!f?.date || (f.markerType !== 'N' && f.markerType !== 'I')) continue;
                if (isReplay && f.date > lastBarDate) continue;
                if (f.date < firstBarDate) continue;

                const match = findNearestBar(f.date);
                if (!match) continue;
                const x = ts.timeToCoordinate(match.bar.time);
                if (x == null || !isFinite(x) || x < 14 || x > railW - 14) continue;
                // Skip if another filing dot is already within 28px horizontally
                if (plottedXs.some(px => Math.abs(px - x) < 28)) continue;

                plottedXs.push(x);
                dots.push({
                    kind: f.markerType,
                    tone: f.markerType === 'I' ? 'ev-insider' : 'ev-filing',
                    x,
                    bar: match.bar,
                    rxChg: null,
                    rvol: null,
                    ev: f,
                });
            }
        }

        // 2. Pocket Pivot ('PP') markers from MomentumCharts' own volSigMap (limit to most recent 6 visible)
        if (pane?.volSigMap && pane.displayCandles?.length) {
            let ppCount = 0;
            for (let i = pane.displayCandles.length - 1; i >= 0 && ppCount < 6; i--) {
                const c = pane.displayCandles[i];
                const sig = pane.volSigMap.get(String(c.time));
                if (!sig || !(sig.isPp || sig.isPocketPivot)) continue;
                const x = ts.timeToCoordinate(c.time);
                if (x == null || !isFinite(x) || x < 10 || x > railW - 10) continue;
                const prev = i > 0 ? pane.displayCandles[i - 1] : null;
                const rxChg = prev && prev.close > 0 ? ((c.close - prev.close) / prev.close) * 100 : null;
                dots.push({
                    kind: 'PP',
                    tone: 'ev-pp-dot',
                    x,
                    bar: c,
                    rxChg,
                    rvol: sig.rvol ?? null,
                    ev: { date: String(c.time).slice(0, 10) },
                });
                ppCount++;
            }
        }

        return dots;
    }

    function onFilingMarkerClick(filing) {
        window.__mcProBridge?.openRightDrawer?.('triggers', false);
        if (!filing?.id) return;
        setTimeout(() => {
            const card = document.querySelector(`#mc-trig-feed-list [data-filing-id="${CSS.escape(filing.id)}"]`);
            if (card) {
                card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                card.classList.add('is-highlighted');
                setTimeout(() => card.classList.remove('is-highlighted'), 1800);
            }
        }, 120);
    }

    // ==================== 8. TOOLBAR & EVENT BINDINGS ====================
    function syncOverlayCheckboxes() {
        const setChk = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.checked = Boolean(val);
        };
        setChk('mc-pro-opt-company', proState.prefs.showCompanyCard);
        setChk('mc-pro-opt-financials', proState.prefs.showFinancialsTable);
        setChk('mc-pro-opt-hud', proState.prefs.showHudAndCircuits);
        setChk('mc-pro-opt-callouts', proState.prefs.showCallouts);

        const anyOn = proState.prefs.showCompanyCard || proState.prefs.showFinancialsTable || proState.prefs.showHudAndCircuits || proState.prefs.showCallouts;
        document.getElementById('mc-pro-btn-overlays')?.classList.toggle('active', anyOn);
    }

    function bindProControls() {
        if (proState.bound) return;
        proState.bound = true;

        syncOverlayCheckboxes();

        // 1. Bench Strip Toggle & Expand Height Button + Drag Splitter Handle
        document.getElementById('mc-pro-btn-bench')?.addEventListener('click', (e) => {
            e.stopPropagation();
            proState.prefs.benchVisible = !proState.prefs.benchVisible;
            saveProPrefs(proState.prefs);
            applyBenchStripVisibility();
            setTimeout(() => renderOnChartOverlays(), 40);
        });

        document.getElementById('mc-pro-btn-bench-expand')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (proState.activeLayout === '4') return;
            if (!proState.prefs.benchVisible) {
                proState.prefs.benchVisible = true;
                proState.prefs.benchHeight = clampBenchHeight(BENCH_EXPANDED_H);
                saveProPrefs(proState.prefs);
                applyBenchStripVisibility();
            } else {
                const curH = clampBenchHeight(proState.prefs.benchHeight);
                const nextH = curH >= 210 ? BENCH_DEFAULT_H : clampBenchHeight(BENCH_EXPANDED_H);
                applyBenchHeight(nextH, true);
            }
            setTimeout(() => renderOnChartOverlays(), 50);
        });

        const resizer = document.getElementById('mc-pro-bench-resizer');
        if (resizer) {
            let dragStartY = 0;
            let dragStartH = BENCH_DEFAULT_H;
            let dragRaf = null;
            let pendingH = BENCH_DEFAULT_H;

            const onPointerMove = (ev) => {
                const dy = ev.clientY - dragStartY;
                pendingH = clampBenchHeight(dragStartH + dy);
                if (!dragRaf) {
                    dragRaf = requestAnimationFrame(() => {
                        dragRaf = null;
                        applyBenchHeight(pendingH, false);
                    });
                }
            };

            const onPointerUp = () => {
                resizer.classList.remove('is-dragging');
                document.body.classList.remove('mc-pro-bench-resizing');
                window.removeEventListener('pointermove', onPointerMove);
                window.removeEventListener('pointerup', onPointerUp);
                window.removeEventListener('pointercancel', onPointerUp);
                if (dragRaf) {
                    cancelAnimationFrame(dragRaf);
                    dragRaf = null;
                }
                applyBenchHeight(pendingH, true);
                setTimeout(() => {
                    syncBenchVisibleRange(proState.activePane);
                    renderOnChartOverlays();
                }, 40);
            };

            resizer.addEventListener('pointerdown', (ev) => {
                if (ev.button !== 0 || !isBenchStripAllowed()) return;
                ev.preventDefault();
                ev.stopPropagation();
                const strip = document.getElementById('mc-pro-bench-strip');
                dragStartY = ev.clientY;
                dragStartH = strip ? Math.round(strip.getBoundingClientRect().height) : clampBenchHeight(proState.prefs.benchHeight);
                pendingH = dragStartH;
                resizer.classList.add('is-dragging');
                document.body.classList.add('mc-pro-bench-resizing');
                window.addEventListener('pointermove', onPointerMove);
                window.addEventListener('pointerup', onPointerUp);
                window.addEventListener('pointercancel', onPointerUp);
            });

            resizer.addEventListener('dblclick', (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                applyBenchHeight(BENCH_DEFAULT_H, true);
                setTimeout(() => {
                    syncBenchVisibleRange(proState.activePane);
                    renderOnChartOverlays();
                }, 40);
            });
        }

        // 2. Benchmark Index Tabs (CNXSMALLCAP / NIFTY 50 / MIDCAP 150 / NIFTY 500)
        document.querySelectorAll('#mc-pro-bench-strip .mc-pro-bench-tab').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const key = btn.getAttribute('data-bench');
                if (!BENCH_KEYS.includes(key)) return;
                proState.prefs.benchSymbol = key;
                if (!proState.prefs.benchVisible && proState.activeLayout !== '4') {
                    proState.prefs.benchVisible = true;
                }
                saveProPrefs(proState.prefs);
                applyBenchStripVisibility();
                loadBenchmarkSeries(true);
            });
        });

        // 3. Overlays Dropdown Toggle
        const ovBtn = document.getElementById('mc-pro-btn-overlays');
        const ovMenu = document.getElementById('mc-pro-overlays-menu');
        ovBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = !ovMenu?.classList.contains('open');
            window.__mcProBridge?.closeAllDropdowns?.(true);
            closeTrustPopover();
            if (ovMenu) ovMenu.classList.toggle('open', willOpen);
        });
        ovMenu?.addEventListener('click', (e) => e.stopPropagation());

        const bindOpt = (id, key) => {
            document.getElementById(id)?.addEventListener('change', (e) => {
                proState.prefs[key] = Boolean(e.target.checked);
                saveProPrefs(proState.prefs);
                syncOverlayCheckboxes();
                renderOnChartOverlays();
            });
        };
        bindOpt('mc-pro-opt-company', 'showCompanyCard');
        bindOpt('mc-pro-opt-financials', 'showFinancialsTable');
        bindOpt('mc-pro-opt-hud', 'showHudAndCircuits');
        bindOpt('mc-pro-opt-callouts', 'showCallouts');

        // 4. Concall & Triggers Toolbar Chips
        document.getElementById('mc-pro-concall-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            window.__mcProBridge?.closeAllDropdowns?.();
            window.__mcProBridge?.openRightDrawer?.('triggers', false);
        });
        document.getElementById('mc-pro-triggers-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            window.__mcProBridge?.closeAllDropdowns?.();
            window.__mcProBridge?.openRightDrawer?.('triggers', true);
        });

        // 5. Management Trust Score Chip -> Body-Portaled Popover
        document.getElementById('mc-pro-trust-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            window.__mcProBridge?.closeAllDropdowns?.(true);
            ovMenu?.classList.remove('open');
            toggleTrustPopover(e.currentTarget);
        });

        // 6. Triggers Drawer Buttons
        document.getElementById('mc-trig-wl-btn')?.addEventListener('click', () => {
            window.__mcProBridge?.toggleWatchlistCurrent?.();
        });
        document.getElementById('mc-trig-ai-btn')?.addEventListener('click', () => {
            proState.activeReportTab = 'concall';
            const hasCached = proState.aiAuditCache.has(proState.activeSymbol);
            triggerAiConcallAudit(hasCached);
        });
        document.querySelectorAll('.mc-trig-rtab').forEach((btn) => {
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-report-tab') || 'concall';
                proState.activeReportTab = tab;
                renderTriggersDrawer();
            });
        });

        // Global outside click dismissal
        document.addEventListener('click', (e) => {
            if (proState.trustPopoverOpen && proState.trustPopoverEl && !proState.trustPopoverEl.contains(e.target)) {
                closeTrustPopover();
            }
            if (ovMenu && ovMenu.classList.contains('open') && !ovMenu.contains(e.target) && e.target !== ovBtn) {
                ovMenu.classList.remove('open');
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && proState.trustPopoverOpen) {
                closeTrustPopover();
            }
        });
        window.addEventListener('resize', () => {
            if (proState.trustPopoverOpen) closeTrustPopover();
            if (isBenchStripAllowed()) {
                const strip = document.getElementById('mc-pro-bench-strip');
                const clamped = clampBenchHeight(proState.prefs.benchHeight);
                if (strip) strip.style.height = `${clamped}px`;
            }
            updateBenchExpandButtonUI();
            renderOnChartOverlays();
            resizeBenchChart();
        });
    }

    function syncTriggersButtonActive(drawerName) {
        document.getElementById('mc-pro-triggers-btn')?.classList.toggle('active', drawerName === 'triggers');
    }

    // ==================== 9. LIFECYCLE HOOK REGISTRATION ====================
    window.__mcProHooks = {
        onWorkspaceReady() {
            bindProControls();
            applyBenchStripVisibility();
            syncTriggersButtonActive(window.__mcProBridge?.getState?.()?.activeDrawer);
        },

        onLayoutChange(layoutMode) {
            proState.activeLayout = layoutMode || '1';
            clearCircuitLines();
            applyBenchStripVisibility();
            renderOnChartOverlays();
        },

        onThemeChange() {
            applyThemeToBenchChart();
        },

        onDrawerChange(drawerName) {
            syncTriggersButtonActive(drawerName);
        },

        onWatchlistStateChanged() {
            const wlBtn = document.getElementById('mc-trig-wl-btn');
            if (!wlBtn) return;
            const rawTxt = String(window.__mcProBridge?.getWatchlistButtonText?.() || '').trim();
            wlBtn.textContent = rawTxt.includes('✓') || rawTxt.toLowerCase().includes('saved') ? '✓ In Watchlist' : '+ Watchlist';
        },

        onResize() {
            if (isBenchStripAllowed()) {
                const strip = document.getElementById('mc-pro-bench-strip');
                if (strip) strip.style.height = `${clampBenchHeight(proState.prefs.benchHeight)}px`;
            }
            updateBenchExpandButtonUI();
            resizeBenchChart();
            renderOnChartOverlays();
        },

        closePopovers() {
            closeTrustPopover();
            document.getElementById('mc-pro-overlays-menu')?.classList.remove('open');
        },

        onSymbolRequested(pane) {
            bindProControls();
            if (!window.__mcProTcsListenerBound) {
                window.__mcProTcsListenerBound = true;
                window.addEventListener('tcs:updated', () => renderTcsBarAndWatermark(proState.activePane));
            }
            if (!pane || !pane.symbol) return;
            const sym = String(pane.symbol).trim().toUpperCase();
            if (!sym) return;
            proState.activePane = pane;
            const symChanged = sym !== proState.activeSymbol;
            proState.activeSymbol = sym;
            proState.activeInterval = pane.interval || proState.activeInterval;
            proState.activeRange = pane.range || proState.activeRange;
            renderTcsBarAndWatermark(pane);
            if (symChanged) {
                proState.activeCandles = [];
                closeTrustPopover();
                loadDossierForSymbol(sym, false);
                if (typeof window.__mcRvCompSetSymbol === 'function') window.__mcRvCompSetSymbol(sym);
            }
            if (!proState.benchCandlesRaw.length && isBenchStripAllowed()) {
                loadBenchmarkSeries(false);
            }
        },

        onPaneRendered(pane, data) {
            bindProControls();
            proState.activePane = pane;
            proState.activeCandles = Array.isArray(data?.candles) ? data.candles : [];
            proState.activeStockInfo = data?.stock_info || null;
            proState.activeBenchmarkMeta = data?.benchmark_meta || null;

            const sym = String(pane.symbol || '').trim().toUpperCase();
            const symChanged = sym !== proState.activeSymbol;
            const tfChanged = pane.interval !== proState.activeInterval || pane.range !== proState.activeRange;

            proState.activeSymbol = sym;
            proState.activeInterval = pane.interval;
            proState.activeRange = pane.range;
            renderTcsBarAndWatermark(pane);

            applyBenchStripVisibility(true);
            syncTriggersButtonActive(window.__mcProBridge?.getState?.()?.activeDrawer);
            if (symChanged || (!proState.dossier && !proState.dossierLoading && proState.dossierInFlightSym !== sym) || (proState.dossier && proState.dossier.symbol !== sym)) {
                closeTrustPopover();
                loadDossierForSymbol(sym, false);
                if (symChanged && typeof window.__mcRvCompSetSymbol === 'function') window.__mcRvCompSetSymbol(sym);
            } else {
                if (proState.dossier && proState.dossier.symbol === sym) {
                    reanchorDossierCircuitWithCandles(proState.dossier);
                }
                renderAllProSurfaces();
            }
            if (tfChanged || !proState.benchCandlesRaw.length || (proState.prefs.benchSymbol === 'AUTO' && resolveAutoBenchKey(proState.dossier, proState.activeStockInfo) !== proState.benchResolvedKey)) {
                loadBenchmarkSeries(false);
            } else {
                syncBenchReplaySlice();
                syncBenchVisibleRange(pane);
            }
        },

        onVisibleRangeChange(pane) {
            syncBenchVisibleRange(pane);
            scheduleCalloutsRender(pane);
        },

        onCrosshairMove(pane, param) {
            syncBenchCrosshair(param?.time ?? null);
        },

        getExtraEventDots,
        onEventMarkersChanged: () => syncEventLegendUI(),
        onFilingMarkerClick,

        getSnapshotPayload() {
            const candles = proState.activeCandles || [];
            const stockInfo = proState.activeStockInfo || null;
            return {
                dossier: proState.dossier || null,
                stockInfo,
                metrics: computeChartProMetrics(candles, stockInfo),
                prefs: { ...proState.prefs },
                activeLayout: proState.activeLayout || '1'
            };
        },
    };

    // Bootstrap immediately if MomentumCharts already initialized before this script loaded
    if (window.__mcProBridge?.getState?.()?.isInitialized) {
        bindProControls();
        const ap = window.__mcProBridge.getActivePane();
        if (ap && ap.data) {
            window.__mcProHooks.onPaneRendered(ap, ap.data);
        } else {
            applyBenchStripVisibility();
        }
    }
})();
