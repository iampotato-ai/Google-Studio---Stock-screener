/* Bloomberg-style RV Peer Comps Matrix & COMP Normalized Return Overlay for Charts Pro */
(function () {
    'use strict';

    const COMP_PALETTE = [
        '#38bdf8', // Subject (bright sky blue / leader focus)
        '#f59e0b', // Peer 1 (amber)
        '#10b981', // Peer 2 (emerald)
        '#a855f7', // Peer 3 (purple)
        '#fb7185', // Peer 4 (rose)
        '#94a3b8'  // Benchmark (slate dashed)
    ];

    const RV_COLUMNS = [
        { key: 'ticker', label: 'Symbol', type: 'text', defaultDir: 'asc' },
        { key: 'mcapCr', label: 'MCap (Cr)', type: 'num', defaultDir: 'desc' },
        { key: 'close', label: 'Price', type: 'num', defaultDir: 'desc' },
        { key: 'perf1M', label: '1M%', type: 'pct', heat: true, defaultDir: 'desc' },
        { key: 'perf3M', label: '3M%', type: 'pct', heat: true, defaultDir: 'desc' },
        { key: 'perf6M', label: '6M%', type: 'pct', heat: true, defaultDir: 'desc' },
        { key: 'dist52wHighPct', label: '52W%', type: 'pct', defaultDir: 'desc' },
        { key: 'rsScore', label: 'RS', type: 'int', defaultDir: 'desc' },
        { key: 'pe', label: 'P/E', type: 'dec1', defaultDir: 'asc' },
        { key: 'roce', label: 'ROCE%', type: 'pctPlain', defaultDir: 'desc' },
        { key: 'opm', label: 'OPM%', type: 'pctPlain', defaultDir: 'desc' },
        { key: 'salesYoY', label: 'Sales YoY', type: 'pct', heat: true, defaultDir: 'desc' },
        { key: 'epsYoY', label: 'EPS YoY', type: 'pct', heat: true, defaultDir: 'desc' }
    ];

    const BB_TABS = new Set(['seas', 'beta', 'gf', 'hvol']);
    const ALL_TABS = new Set(['rv', 'comp', 'fund', 'seas', 'beta', 'gf', 'hvol']);

    const state = {
        open: false,
        activeTab: 'rv', // 'rv' | 'comp' | 'fund' | 'seas' | 'beta' | 'gf' | 'hvol'
        symbol: '',
        comps: null,
        compsLoading: false,
        compsError: '',
        customPeers: null, // null = auto sector/industry peers; string[] = custom override
        selectedPeers: [], // up to 4 checked peers for COMP overlay
        sortKey: 'mcapCr',
        sortDir: 'desc',
        compRange: '6mo',
        compBench: '^NSEI',
        compSpread: false,
        compIncludeBench: true,
        compData: null,
        compLoading: false,
        compError: '',
        analytics: null,
        analyticsLoading: false,
        analyticsReqSym: '',
        analyticsError: '',
        fundamentals: null,
        fundLoading: false,
        fundError: '',
        fundReqSym: '',
        fundPdfDownloading: false,
        mutedSymbols: new Set(),
        hoverIdx: null,
        rafResize: 0
    };

    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function cleanSym(raw) {
        return String(raw || '')
            .trim()
            .toUpperCase()
            .replace(/^NSE:/i, '')
            .replace(/^BSE:/i, '')
            .replace(/\.NS$/i, '')
            .replace(/\.BO$/i, '');
    }

    function resolveActiveSymbol() {
        if (state.symbol && !state.symbol.startsWith('^')) return state.symbol;
        const lbl = document.getElementById('mc-symbol-label')?.textContent
            || document.getElementById('mc-symbol-trigger')?.textContent
            || '';
        const cleaned = cleanSym(lbl.split(/\s+/)[0]);
        if (cleaned && !cleaned.startsWith('^')) return cleaned;
        return 'RELIANCE';
    }

    function fmtMcap(v) {
        if (v == null || !isFinite(v)) return '—';
        if (v >= 100000) return `${(v / 100000).toFixed(2)}L`;
        if (v >= 1000) return `${Math.round(v).toLocaleString('en-IN')}`;
        return `${v.toFixed(0)}`;
    }

    function fmtPrice(v) {
        if (v == null || !isFinite(v)) return '—';
        return `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function fmtSignedPct(v, decimals = 1) {
        if (v == null || !isFinite(v)) return '—';
        const n = Number(v);
        return `${n >= 0 ? '+' : ''}${n.toFixed(decimals)}%`;
    }

    function heatClass(v) {
        if (v == null || !isFinite(v)) return '';
        const n = Number(v);
        if (n >= 25) return ' heat-pos-2';
        if (n >= 10) return ' heat-pos-1';
        if (n <= -20) return ' heat-neg-2';
        if (n <= -8) return ' heat-neg-1';
        return '';
    }

    function valToneClass(v) {
        if (v == null || !isFinite(v)) return 'val-muted';
        if (v > 0) return 'val-up';
        if (v < 0) return 'val-dn';
        return '';
    }

    function getModalMountTarget() {
        return document.fullscreenElement || document.webkitFullscreenElement || document.body;
    }

    function mountModalToActiveLayer(el) {
        if (!el) return;
        const target = getModalMountTarget();
        if (target && el.parentNode !== target) {
            target.appendChild(el);
        }
    }

    function ensureModal() {
        let el = document.getElementById('mc-rv-backdrop');
        if (el) {
            mountModalToActiveLayer(el);
            return el;
        }

        el = document.createElement('div');
        el.id = 'mc-rv-backdrop';
        el.className = 'mc-rv-backdrop';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.setAttribute('aria-label', 'Relative Valuation Peer Comps and Comparison Overlay');
        el.innerHTML = `
            <div class="mc-rv-dialog" id="mc-rv-dialog">
                <div class="mc-rv-hdr">
                    <div class="mc-rv-title-wrap">
                        <span class="mc-rv-sym-badge" id="mc-rv-sym-badge">—</span>
                        <span class="mc-rv-scope-meta" id="mc-rv-scope-meta"></span>
                    </div>
                    <div class="mc-rv-hdr-right">
                        <div class="mc-rv-mode-tabs" role="tablist">
                            <button type="button" class="mc-rv-mode-tab active" data-rv-tab="rv" role="tab">RV Comps</button>
                            <button type="button" class="mc-rv-mode-tab" data-rv-tab="comp" role="tab">COMP</button>
                            <button type="button" class="mc-rv-mode-tab" data-rv-tab="fund" role="tab" title="Fundamental Infographic Snapshot & PDF Export">FUND</button>
                            <button type="button" class="mc-rv-mode-tab" data-rv-tab="seas" role="tab" title="Monthly Seasonality Heatmap">SEAS</button>
                            <button type="button" class="mc-rv-mode-tab" data-rv-tab="beta" role="tab" title="Realized Beta, Capture & Macro Sensitivity">BETA</button>
                            <button type="button" class="mc-rv-mode-tab" data-rv-tab="gf" role="tab" title="Historical Valuation P/E Band">GF</button>
                            <button type="button" class="mc-rv-mode-tab" data-rv-tab="hvol" role="tab" title="Volatility Percentile & Expected Move">HVOL</button>
                        </div>
                        <button type="button" class="mc-rv-close-btn" id="mc-rv-close-btn" aria-label="Close RV / COMP">×</button>
                    </div>
                </div>
                <div class="mc-rv-kpi-strip" id="mc-rv-kpi-strip"></div>
                <div class="mc-rv-toolbar" id="mc-rv-toolbar"></div>
                <div class="mc-rv-body" id="mc-rv-body"></div>
            </div>
        `;
        mountModalToActiveLayer(el);

        el.addEventListener('click', (e) => {
            if (e.target === el) closeRvComp();
        });
        el.querySelector('#mc-rv-close-btn').addEventListener('click', closeRvComp);
        el.querySelectorAll('[data-rv-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-rv-tab');
                if (ALL_TABS.has(tab)) {
                    state.activeTab = tab;
                    renderAll();
                    if (tab === 'comp') loadCompSeries();
                    else if (tab === 'fund' && !isFundMatched()) loadFundamentals();
                    else if (BB_TABS.has(tab) && !isAnalyticsMatched()) loadAnalytics();
                }
            });
        });

        window.addEventListener('resize', () => {
            if (!state.open) return;
            if (state.rafResize) cancelAnimationFrame(state.rafResize);
            state.rafResize = requestAnimationFrame(() => {
                if (state.activeTab === 'comp') drawCompChart();
                else if (BB_TABS.has(state.activeTab) && window.McBloombergTabs && isAnalyticsMatched()) {
                    window.McBloombergTabs.resize(state.activeTab, state.analytics);
                }
            });
        });

        const onFsChange = () => {
            const modalEl = document.getElementById('mc-rv-backdrop');
            if (modalEl) mountModalToActiveLayer(modalEl);
        };
        document.addEventListener('fullscreenchange', onFsChange);
        document.addEventListener('webkitfullscreenchange', onFsChange);

        const onThemeChange = () => {
            if (!state.open) return;
            requestAnimationFrame(() => {
                if (state.activeTab === 'comp') drawCompChart();
                else if (BB_TABS.has(state.activeTab) && window.McBloombergTabs && isAnalyticsMatched()) {
                    window.McBloombergTabs.resize(state.activeTab, state.analytics);
                }
            });
        };
        if (typeof MutationObserver !== 'undefined') {
            const themeObs = new MutationObserver(onThemeChange);
            themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-astryx-theme', 'data-theme'] });
            if (document.body) {
                themeObs.observe(document.body, { attributes: true, attributeFilter: ['data-astryx-theme', 'data-theme'] });
            }
        }

        return el;
    }

    function resetSymbolData() {
        state.comps = null;
        state.compsError = '';
        state.customPeers = null;
        state.selectedPeers = [];
        state.compData = null;
        state.compError = '';
        state.analytics = null;
        state.analyticsError = '';
        state.fundamentals = null;
        state.fundError = '';
        state.fundReqSym = '';
        state.fundPdfDownloading = false;
        state.mutedSymbols.clear();
        state.hoverIdx = null;
    }

    function isCompsMatched() {
        return !!(state.comps && cleanSym(state.comps.subject?.ticker) === state.symbol);
    }

    function isAnalyticsMatched() {
        return !!(state.analytics && cleanSym(state.analytics.symbol) === state.symbol);
    }

    function isFundMatched() {
        return !!(state.fundamentals && cleanSym(state.fundamentals.symbol) === state.symbol);
    }

    function openRvComp(tabOverride, symOverride) {
        if (typeof window.closeMarketImap === 'function') window.closeMarketImap();
        ensureModal();
        const nextSym = cleanSym(symOverride || resolveActiveSymbol());
        const symChanged = !!(nextSym && nextSym !== state.symbol);
        if (nextSym) state.symbol = nextSym;
        const compsStale = !isCompsMatched();
        if (symChanged || compsStale) {
            resetSymbolData();
        }
        if (tabOverride && ALL_TABS.has(tabOverride)) {
            state.activeTab = tabOverride;
        }
        state.open = true;
        document.getElementById('mc-rv-backdrop').classList.add('open');
        document.getElementById('mc-rv-comp-btn')?.classList.add('active');
        renderAll();
        if (symChanged || compsStale) {
            loadPeerComps().then(() => {
                if (state.open && state.activeTab === 'comp' && state.symbol === nextSym) {
                    loadCompSeries();
                }
            });
        } else if (state.activeTab === 'comp' && !state.compData) {
            loadCompSeries();
        }
        if (state.activeTab === 'fund' && !isFundMatched()) {
            loadFundamentals();
        }
        if (BB_TABS.has(state.activeTab) && !isAnalyticsMatched()) {
            loadAnalytics();
        }
    }

    function closeRvComp() {
        state.open = false;
        document.getElementById('mc-rv-backdrop')?.classList.remove('open');
        document.getElementById('mc-rv-comp-btn')?.classList.remove('active');
    }

    async function loadPeerComps() {
        const sym = state.symbol;
        if (!sym) return;
        state.compsLoading = true;
        state.compsError = '';
        renderAll();
        try {
            const params = new URLSearchParams({ limit: '8' });
            if (state.customPeers && state.customPeers.length > 0) {
                params.set('peers', state.customPeers.join(','));
            }
            const res = await fetch(`/api/chart/peer-comps/${encodeURIComponent(sym)}?${params.toString()}`);
            const json = await res.json();
            if (state.symbol !== sym) return;
            if (!res.ok || !json.success || !json.comps) {
                state.comps = null;
                state.compsError = json.error || 'Peer comps unavailable for this symbol.';
            } else {
                state.comps = json.comps;
                // Seed default COMP selection: top 3 peers by market cap/proximity
                if (state.selectedPeers.length === 0) {
                    state.selectedPeers = state.comps.peers.slice(0, 3).map(p => p.ticker);
                } else {
                    const validSet = new Set(state.comps.peers.map(p => p.ticker));
                    state.selectedPeers = state.selectedPeers.filter(t => validSet.has(t)).slice(0, 4);
                }
            }
        } catch (err) {
            if (state.symbol === sym) {
                state.comps = null;
                state.compsError = 'Failed to fetch peer comps.';
            }
        } finally {
            if (state.symbol === sym) {
                state.compsLoading = false;
                renderAll();
            }
        }
    }

    async function loadCompSeries() {
        const sym = state.symbol;
        if (!sym) return;
        const peers = state.selectedPeers.slice(0, 4);
        const syms = [sym, ...peers];
        if (state.compIncludeBench && state.compBench) syms.push(state.compBench);

        state.compLoading = true;
        state.compError = '';
        renderAll();
        try {
            const params = new URLSearchParams({
                symbols: syms.join(','),
                range: state.compRange,
                bench: state.compBench
            });
            const res = await fetch(`/api/chart/compare?${params.toString()}`);
            const json = await res.json();
            if (state.symbol !== sym) return;
            if (!res.ok || !json.success || !json.data) {
                state.compData = null;
                state.compError = json.error || 'Comparison data unavailable.';
            } else {
                state.compData = json.data;
                state.hoverIdx = null;
            }
        } catch (_) {
            if (state.symbol === sym) {
                state.compData = null;
                state.compError = 'Failed to load comparison series.';
            }
        } finally {
            if (state.symbol === sym) {
                state.compLoading = false;
                renderAll();
            }
        }
    }

    async function loadAnalytics() {
        const sym = state.symbol;
        if (!sym) return;
        if (state.analyticsLoading && state.analyticsReqSym === sym) return;
        state.analyticsLoading = true;
        state.analyticsReqSym = sym;
        state.analyticsError = '';
        renderAll();
        try {
            const res = await fetch(`/api/chart/analytics/${encodeURIComponent(sym)}`);
            const json = await res.json();
            if (state.symbol !== sym) return;
            if (!res.ok || !json.success || !json.analytics) {
                state.analytics = null;
                state.analyticsError = json.error || 'Analytics unavailable for this symbol.';
            } else {
                state.analytics = json.analytics;
            }
        } catch (_) {
            if (state.symbol === sym) {
                state.analytics = null;
                state.analyticsError = 'Failed to fetch stock analytics.';
            }
        } finally {
            if (state.analyticsReqSym === sym) state.analyticsReqSym = '';
            if (state.symbol === sym) {
                state.analyticsLoading = false;
                renderAll();
            }
        }
    }

    async function loadFundamentals(force = false) {
        const sym = state.symbol;
        if (!sym) return;
        if (!force && state.fundLoading && state.fundReqSym === sym) return;
        state.fundLoading = true;
        state.fundReqSym = sym;
        state.fundError = '';
        renderAll();
        try {
            const res = await fetch(`/api/chart/rv-fundamentals/${encodeURIComponent(sym)}`);
            const json = await res.json();
            if (state.symbol !== sym) return;
            if (!res.ok || !json.success || !json.snapshot) {
                state.fundamentals = null;
                state.fundError = json.error || 'Fundamental snapshot unavailable for this symbol.';
            } else {
                state.fundamentals = json.snapshot;
            }
        } catch (_) {
            if (state.symbol === sym) {
                state.fundamentals = null;
                state.fundError = 'Failed to fetch fundamental snapshot.';
            }
        } finally {
            if (state.fundReqSym === sym) state.fundReqSym = '';
            if (state.symbol === sym) {
                state.fundLoading = false;
                renderAll();
            }
        }
    }

    async function downloadFundamentalsPdf() {
        const sym = state.symbol;
        if (!sym || state.fundPdfDownloading) return;
        state.fundPdfDownloading = true;
        renderToolbar(document.getElementById('mc-rv-toolbar'));
        try {
            const res = await fetch(`/api/chart/rv-fundamentals/${encodeURIComponent(sym)}/pdf`);
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.error || `PDF export failed (HTTP ${res.status})`);
            }
            const blob = await res.blob();
            const cd = res.headers.get('Content-Disposition') || '';
            const fnMatch = cd.match(/filename="([^"]+)"/i);
            const filename = fnMatch ? fnMatch[1] : `${sym}_Fundamentals_Snapshot.pdf`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
        } catch (err) {
            state.fundError = err?.message || 'Unable to generate Fundamentals PDF.';
            renderBody(document.getElementById('mc-rv-body'));
        } finally {
            state.fundPdfDownloading = false;
            renderToolbar(document.getElementById('mc-rv-toolbar'));
        }
    }

    function renderAll() {
        const backdrop = document.getElementById('mc-rv-backdrop');
        if (!backdrop) return;

        backdrop.querySelectorAll('[data-rv-tab]').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-rv-tab') === state.activeTab);
        });

        const symBadge = backdrop.querySelector('#mc-rv-sym-badge');
        const scopeMeta = backdrop.querySelector('#mc-rv-scope-meta');
        symBadge.textContent = state.symbol || '—';

        if (state.comps) {
            const scopeLbl = state.comps.matchScope === 'custom'
                ? 'Custom Peer Set'
                : state.comps.matchScope === 'industry'
                    ? `${state.comps.industry} Peers`
                    : `${state.comps.sector} Peers`;
            scopeMeta.textContent = `${state.comps.subject.name} · ${scopeLbl} (${state.comps.peers.length})`;
        } else {
            scopeMeta.textContent = state.compsLoading ? 'Loading sector universe...' : '';
        }

        renderKpiStrip(backdrop.querySelector('#mc-rv-kpi-strip'));
        renderToolbar(backdrop.querySelector('#mc-rv-toolbar'));
        renderBody(backdrop.querySelector('#mc-rv-body'));
    }

    function renderKpiStrip(el) {
        if (!el) return;
        if (state.activeTab === 'fund') {
            el.innerHTML = '';
            return;
        }
        if (BB_TABS.has(state.activeTab)) {
            if (window.McBloombergTabs && isAnalyticsMatched()) {
                window.McBloombergTabs.renderKpiStrip(state.activeTab, state.analytics, el);
            } else {
                el.innerHTML = '';
            }
            return;
        }
        const c = state.comps;
        if (!c) {
            el.innerHTML = '';
            return;
        }
        const s = c.subject;
        const r = c.ranks;
        const peDisc = c.peVsMedianPct;
        const peDiscHtml = peDisc != null
            ? `<span class="mc-rv-kpi-val ${peDisc <= 0 ? 'is-up' : 'is-dn'}">${peDisc > 0 ? '+' : ''}${peDisc.toFixed(1)}% vs Med</span>`
            : `<span class="mc-rv-kpi-val">—</span>`;

        el.innerHTML = `
            <div class="mc-rv-kpi">
                <span class="mc-rv-kpi-label">3M Leader Rank</span>
                <span class="mc-rv-kpi-val">${r.perf3M != null ? `#${r.perf3M} / ${r.total}` : '—'}</span>
            </div>
            <div class="mc-rv-kpi">
                <span class="mc-rv-kpi-label">6M Leader Rank</span>
                <span class="mc-rv-kpi-val">${r.perf6M != null ? `#${r.perf6M} / ${r.total}` : '—'}</span>
            </div>
            <div class="mc-rv-kpi">
                <span class="mc-rv-kpi-label">ROCE Rank</span>
                <span class="mc-rv-kpi-val">${r.roce != null ? `#${r.roce} / ${r.total}` : '—'}</span>
            </div>
            <div class="mc-rv-kpi">
                <span class="mc-rv-kpi-label">Sales YoY Rank</span>
                <span class="mc-rv-kpi-val">${r.salesYoY != null ? `#${r.salesYoY} / ${r.total}` : '—'}</span>
            </div>
            <div class="mc-rv-kpi">
                <span class="mc-rv-kpi-label">P/E vs Peer Median</span>
                ${peDiscHtml}
            </div>
            <div class="mc-rv-kpi">
                <span class="mc-rv-kpi-label">RS Percentile</span>
                <span class="mc-rv-kpi-val ${s.rsScore >= 70 ? 'is-up' : s.rsScore != null && s.rsScore < 35 ? 'is-dn' : ''}">${s.rsScore != null ? `${Math.round(s.rsScore)} / 99` : '—'}</span>
            </div>
        `;
    }

    function renderToolbar(el) {
        if (!el) return;
        if (state.activeTab === 'fund') {
            const snap = isFundMatched() ? state.fundamentals : null;
            const metaText = snap
                ? `${escapeHtml(snap.industry)} (${snap.industryPeerCount} ${snap.peerScope} peers) · Market Cap Rank #${snap.mcapRank ?? '—'} of ${snap.universeCount} on NSE`
                : 'Live NSE universe medians + Screener.in financials & shareholding pattern';
            el.innerHTML = `
                <div class="mc-rv-toolbar-group">
                    <span class="mc-rv-note">${metaText}</span>
                </div>
                <div class="mc-rv-toolbar-group">
                    <button type="button" class="mc-rv-btn" id="mc-fund-refresh-btn" ${state.fundLoading ? 'disabled' : ''}>↻ Refresh</button>
                    <button type="button" class="mc-rv-btn mc-rv-btn-primary" id="mc-fund-pdf-btn" ${(!snap || state.fundPdfDownloading) ? 'disabled' : ''}>
                        ${state.fundPdfDownloading ? 'Preparing PDF...' : '↓ Download PDF'}
                    </button>
                </div>
            `;
            el.querySelector('#mc-fund-refresh-btn')?.addEventListener('click', () => loadFundamentals(true));
            el.querySelector('#mc-fund-pdf-btn')?.addEventListener('click', downloadFundamentalsPdf);
            return;
        }
        if (BB_TABS.has(state.activeTab)) {
            if (window.McBloombergTabs) {
                window.McBloombergTabs.renderToolbar(state.activeTab, isAnalyticsMatched() ? state.analytics : null, el);
            }
            return;
        }
        if (state.activeTab === 'rv') {
            el.innerHTML = `
                <div class="mc-rv-toolbar-group">
                    <input type="text" class="mc-rv-input" id="mc-rv-add-input" placeholder="Add peer (e.g. TCS)" maxlength="18" />
                    <button type="button" class="mc-rv-btn" id="mc-rv-add-btn">+ Add Peer</button>
                    ${state.customPeers ? `<button type="button" class="mc-rv-btn" id="mc-rv-reset-btn">Auto Peers</button>` : ''}
                </div>
                <div class="mc-rv-toolbar-group">
                    <span class="mc-rv-note">Checked (${state.selectedPeers.length}/4) feed COMP overlay</span>
                    <button type="button" class="mc-rv-btn mc-rv-btn-primary" id="mc-rv-goto-comp">Plot Selected →</button>
                </div>
            `;
            const input = el.querySelector('#mc-rv-add-input');
            const submitAdd = () => {
                const sym = cleanSym(input.value);
                if (!sym || sym === state.symbol) return;
                const current = state.customPeers
                    ? [...state.customPeers]
                    : (state.comps?.peers || []).map(p => p.ticker);
                if (!current.includes(sym)) current.unshift(sym);
                state.customPeers = current.slice(0, 10);
                if (!state.selectedPeers.includes(sym) && state.selectedPeers.length < 4) {
                    state.selectedPeers.unshift(sym);
                }
                input.value = '';
                state.compData = null;
                loadPeerComps();
            };
            el.querySelector('#mc-rv-add-btn').addEventListener('click', submitAdd);
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); submitAdd(); }
            });
            el.querySelector('#mc-rv-reset-btn')?.addEventListener('click', () => {
                state.customPeers = null;
                state.selectedPeers = [];
                state.compData = null;
                loadPeerComps();
            });
            el.querySelector('#mc-rv-goto-comp').addEventListener('click', () => {
                state.activeTab = 'comp';
                renderAll();
                loadCompSeries();
            });
        } else {
            const ranges = [
                { id: '1mo', lbl: '1M' },
                { id: '3mo', lbl: '3M' },
                { id: '6mo', lbl: '6M' },
                { id: 'ytd', lbl: 'YTD' },
                { id: '1y', lbl: '1Y' }
            ];
            el.innerHTML = `
                <div class="mc-rv-toolbar-group">
                    ${ranges.map(r => `<button type="button" class="mc-rv-btn ${state.compRange === r.id ? 'active' : ''}" data-comp-range="${r.id}">${r.lbl}</button>`).join('')}
                </div>
                <div class="mc-rv-toolbar-group">
                    <select class="mc-rv-select" id="mc-comp-bench-sel" title="Benchmark Index">
                        <option value="^NSEI" ${state.compBench === '^NSEI' ? 'selected' : ''}>vs NIFTY 50</option>
                        <option value="^CRSLDX" ${state.compBench === '^CRSLDX' ? 'selected' : ''}>vs NIFTY 500</option>
                        <option value="^NSEBANK" ${state.compBench === '^NSEBANK' ? 'selected' : ''}>vs NIFTY BANK</option>
                    </select>
                    <button type="button" class="mc-rv-btn ${state.compIncludeBench ? 'active' : ''}" id="mc-comp-bench-toggle">Benchmark Line</button>
                    <button type="button" class="mc-rv-btn ${state.compSpread ? 'active' : ''}" id="mc-comp-spread-toggle" title="Plot excess return (%) vs benchmark">Alpha Spread</button>
                </div>
            `;
            el.querySelectorAll('[data-comp-range]').forEach(btn => {
                btn.addEventListener('click', () => {
                    state.compRange = btn.getAttribute('data-comp-range');
                    loadCompSeries();
                });
            });
            el.querySelector('#mc-comp-bench-sel').addEventListener('change', (e) => {
                state.compBench = e.target.value;
                loadCompSeries();
            });
            el.querySelector('#mc-comp-bench-toggle').addEventListener('click', () => {
                state.compIncludeBench = !state.compIncludeBench;
                loadCompSeries();
            });
            el.querySelector('#mc-comp-spread-toggle').addEventListener('click', () => {
                state.compSpread = !state.compSpread;
                renderAll();
            });
        }
    }

    function renderBody(el) {
        if (!el) return;
        if (BB_TABS.has(state.activeTab)) {
            if (state.analyticsLoading && !isAnalyticsMatched()) {
                el.innerHTML = `<div class="mc-rv-loading">Computing ${escapeHtml(state.activeTab.toUpperCase())} analytics for ${escapeHtml(state.symbol)}...</div>`;
                return;
            }
            if (state.analyticsError && !isAnalyticsMatched()) {
                el.innerHTML = `<div class="mc-rv-empty">${escapeHtml(state.analyticsError)}</div>`;
                return;
            }
            if (window.McBloombergTabs && isAnalyticsMatched()) {
                window.McBloombergTabs.renderBody(state.activeTab, state.analytics, el);
            } else {
                el.innerHTML = `<div class="mc-rv-loading">Preparing analytics...</div>`;
            }
            return;
        }
        if (state.activeTab === 'fund') {
            renderFundamentalsView(el);
            return;
        }
        if (state.activeTab === 'rv') {
            renderRvTable(el);
        } else {
            renderCompView(el);
        }
    }

    function fmtFundMoneyCr(v) {
        if (v == null || !isFinite(v)) return '—';
        if (Math.abs(v) >= 100000) return `₹${(v / 100000).toFixed(2)} L Cr`;
        return `₹${Math.round(v).toLocaleString('en-IN')} Cr`;
    }

    function fundIconSvg(kind, size = 16) {
        const paths = {
            wallet: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M16 12h4"/>',
            coins: '<circle cx="9" cy="10" r="5"/><circle cx="15" cy="14" r="5"/>',
            scale: '<path d="M12 3v18M8 21h8M4 7h16M4 7l-2 6h4l-2-6ZM20 7l-2 6h4l-2-6Z"/>',
            pie: '<path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M12 3a9 9 0 0 1 9 9h-9z"/>',
            briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
            bank: '<path d="M3 10l9-6 9 6H3zM5 10v8M12 10v8M19 10v8M3 20h18"/>',
            globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
            users: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.2"/><path d="M16 14a4.5 4.5 0 0 1 5 4.5"/>',
            dots: '<circle cx="6" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="18" cy="12" r="1.5" fill="currentColor"/>'
        };
        return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind] || ''}</svg>`;
    }

    function renderFundGaugeHtml(label, metric, suffix, toneClass) {
        const valText = metric && metric.value != null && isFinite(metric.value)
            ? `${Number(metric.value).toFixed(2)}${suffix}`
            : '—';
        const vals = [metric?.value || 0, metric?.industryMedian || 0].filter(v => v > 0);
        const maxRef = vals.length ? Math.max(...vals) * 1.38 : 10;
        const pct = v => (v == null || !isFinite(v) ? null : Math.max(3, Math.min(97, (v / maxRef) * 100)));
        const valPos = pct(metric?.value);
        const medPos = pct(metric?.industryMedian);
        return `
            <div class="mcf-gauge ${toneClass}">
                <div class="mcf-gauge-top">
                    <span class="mcf-gauge-lbl">${escapeHtml(label)}</span>
                    <span class="mcf-gauge-val">${escapeHtml(valText)}</span>
                </div>
                <div class="mcf-gauge-track">
                    ${valPos != null ? `<span class="mcf-gauge-fill" style="width:${valPos.toFixed(1)}%"></span><span class="mcf-gauge-dot" style="left:${valPos.toFixed(1)}%"></span>` : ''}
                    ${medPos != null ? `<span class="mcf-gauge-tick" style="left:${medPos.toFixed(1)}%" title="Industry median"></span>` : ''}
                </div>
                <div class="mcf-gauge-sub">${escapeHtml(metric?.label || 'Industry data unavailable')}</div>
            </div>
        `;
    }

    function renderFundamentalsView(el) {
        if (state.fundLoading && !isFundMatched()) {
            el.innerHTML = `<div class="mc-rv-loading">Building Fundamental Snapshot for ${escapeHtml(state.symbol)}...</div>`;
            return;
        }
        if (state.fundError && !isFundMatched()) {
            el.innerHTML = `<div class="mc-rv-empty">${escapeHtml(state.fundError)}</div>`;
            return;
        }
        const s = isFundMatched() ? state.fundamentals : null;
        if (!s) {
            el.innerHTML = `<div class="mc-rv-loading">Loading fundamentals...</div>`;
            return;
        }

        const chgHtml = s.changePct != null && isFinite(s.changePct)
            ? `<span class="mcf-chg ${s.changePct >= 0 ? 'up' : 'dn'}">${s.changePct >= 0 ? '▲ +' : '▼ '}${s.changePct.toFixed(2)}%</span>`
            : '';

        const rankLabel = s.mcapRank === 1
            ? `Largest of ${s.universeCount} on NSE`
            : s.mcapRank != null
                ? `Rank #${s.mcapRank} of ${s.universeCount} on NSE`
                : `${s.capBucket} cap on NSE`;

        const stairBars = (s.staircaseHeights || []).map((h, i) => `
            <span class="mcf-stair-bar ${i === s.staircaseBin ? 'active' : ''}" style="height:${Math.round(h * 100)}%"></span>
        `).join('');

        // Valuation P/E block bar
        const maxBlocks = 30;
        const peNum = s.pe != null && isFinite(s.pe) ? Math.max(0, s.pe) : 0;
        const peCapped = peNum > maxBlocks;
        const fullBlocks = peCapped ? maxBlocks : Math.floor(peNum);
        const fracBlock = peCapped ? 0 : peNum - fullBlocks;
        let peBlocksHtml = '';
        for (let i = 0; i < fullBlocks; i++) peBlocksHtml += '<span class="mcf-pe-blk"></span>';
        if (fracBlock > 0.08 && fullBlocks < maxBlocks) {
            peBlocksHtml += `<span class="mcf-pe-blk partial" style="width:${Math.max(3, Math.round(fracBlock * 14))}px"></span>`;
        }
        if (peCapped) peBlocksHtml += '<span class="mcf-pe-plus">+</span>';

        const indPeCount = s.peIndustryMedian != null && isFinite(s.peIndustryMedian)
            ? Math.min(maxBlocks, Math.max(0, Math.round(s.peIndustryMedian)))
            : 0;
        let indBlocksHtml = '';
        for (let i = 0; i < indPeCount; i++) indBlocksHtml += '<span class="mcf-ind-blk"></span>';

        const peTagHtml = s.peComparison && s.peComparison !== 'na'
            ? `<span class="mcf-pe-tag ${s.peComparison === 'below' ? 'good' : 'above'}">${s.peComparison === 'above' ? 'Above its industry' : s.peComparison === 'below' ? 'Below its industry' : 'In line with industry'}</span>`
            : '';

        // 100-square Net Margin waffle grid
        const nmVal = s.netMarginPct != null && isFinite(s.netMarginPct) ? Math.max(0, Math.min(100, s.netMarginPct)) : 0;
        const nmFull = Math.floor(nmVal);
        let waffleHtml = '';
        for (let i = 0; i < 100; i++) {
            const fillPct = i < nmFull ? 100 : (i === nmFull ? Math.round((nmVal - nmFull) * 100) : 0);
            if (fillPct === 100) waffleHtml += '<span class="mcf-wf-cell full"></span>';
            else if (fillPct > 8) waffleHtml += `<span class="mcf-wf-cell"><i style="width:${fillPct}%"></i></span>`;
            else waffleHtml += '<span class="mcf-wf-cell"></span>';
        }

        // Shareholding segmented bar + 5-column breakdown
        const shIconMap = { promoters: 'briefcase', dii: 'bank', fii: 'globe', public: 'users', others: 'dots' };
        const sh = Array.isArray(s.shareholding) ? s.shareholding : [];
        const shSegHtml = sh.filter(b => b.pct > 0.1).map(b => `
            <div class="mcf-own-seg seg-${b.key}" style="flex:${Math.max(b.pct, 1.5)};background:${b.color};" title="${escapeHtml(b.label)}: ${b.pct.toFixed(2)}%">
                ${b.pct >= 6 && b.key !== 'others' ? fundIconSvg(shIconMap[b.key], 16) : ''}
            </div>
        `).join('');

        const shLegendHtml = sh.map(b => {
            const dHtml = b.deltaPts != null && Math.abs(b.deltaPts) >= 0.01
                ? `<div class="mcf-own-delta ${b.deltaPts > 0 ? 'up' : 'dn'}">${b.deltaPts > 0 ? '▲ +' : '▼ '}${b.deltaPts.toFixed(2)} pts</div>`
                : '';
            return `
                <div class="mcf-own-col col-${b.key}">
                    <div class="mcf-own-lbl-row">
                        <span class="mcf-own-mini-ic">${fundIconSvg(shIconMap[b.key], 12)}</span>
                        <span class="mcf-own-lbl">${escapeHtml(b.label)}</span>
                    </div>
                    <div class="mcf-own-pct">${b.pct.toFixed(2)}%</div>
                    ${dHtml}
                </div>
            `;
        }).join('');

        const qtrNote = s.shareholdingQuarter && s.shareholdingPrevQuarter
            ? `Change from ${escapeHtml(s.shareholdingPrevQuarter)} to ${escapeHtml(s.shareholdingQuarter)}`
            : 'Change since the quarter before';

        el.innerHTML = `
            <div class="mcf-wrap">
                ${state.fundError ? `<div class="mcf-inline-err">${escapeHtml(state.fundError)}</div>` : ''}
                <!-- Hero Card -->
                <div class="mcf-card mcf-hero">
                    <div class="mcf-hero-id">
                        <div class="mcf-id-top">
                            <span class="mcf-mono-badge">${escapeHtml(s.symbol.slice(0, 2))}</span>
                            <div>
                                <div class="mcf-sym">${escapeHtml(s.symbol)}</div>
                                <div class="mcf-cname">${escapeHtml(s.companyName)}</div>
                            </div>
                        </div>
                        <div class="mcf-price-row">
                            <span class="mcf-price">${s.close != null ? fmtPrice(s.close) : '—'}</span>
                            ${chgHtml}
                        </div>
                        <div class="mcf-crumb">${escapeHtml(s.sector)} &rsaquo; ${escapeHtml(s.industry)}</div>
                    </div>

                    <div class="mcf-hero-ttm">
                        <div class="mcf-ttm-item">
                            <span class="mcf-ic-box peach">${fundIconSvg('wallet', 16)}</span>
                            <div>
                                <div class="mcf-ttm-lbl">Sales, last 12 months</div>
                                <div class="mcf-ttm-val">${fmtFundMoneyCr(s.salesTtmCr)}</div>
                            </div>
                        </div>
                        <div class="mcf-ttm-item">
                            <span class="mcf-ic-box teal">${fundIconSvg('coins', 16)}</span>
                            <div>
                                <div class="mcf-ttm-lbl">Profit, last 12 months</div>
                                <div class="mcf-ttm-val">${fmtFundMoneyCr(s.profitTtmCr)}</div>
                            </div>
                        </div>
                    </div>

                    <div class="mcf-hero-mcap">
                        <div class="mcf-mcap-top">
                            <span class="mcf-mcap-val">${fmtFundMoneyCr(s.mcapCr)}</span>
                            <span class="mcf-mcap-rank">${escapeHtml(rankLabel)}</span>
                        </div>
                        <div class="mcf-stair">${stairBars}</div>
                        <div class="mcf-stair-axis">
                            <span class="${s.capBucket === 'Small' ? 'active' : ''}">Small</span>
                            <span class="${s.capBucket === 'Mid' ? 'active' : ''}">Mid</span>
                            <span class="${s.capBucket === 'Large' ? 'active' : ''}">Large</span>
                        </div>
                    </div>
                </div>

                <!-- Middle Row: Valuation & Profit quality -->
                <div class="mcf-mid-grid">
                    <div class="mcf-card mcf-panel">
                        <div class="mcf-panel-hdr">
                            <div class="mcf-panel-title">
                                <span class="mcf-ic-box blue sm">${fundIconSvg('scale', 13)}</span>
                                <strong>Valuation</strong>
                            </div>
                            <span class="mcf-panel-meta">Against ${s.industryPeerCount} in its ${escapeHtml(s.peerScope)}</span>
                        </div>
                        <div class="mcf-big-row">
                            <span class="mcf-big-num">${s.pe != null ? `${s.pe.toFixed(2)}×` : '—'}</span>
                            <span class="mcf-big-unit">P/E</span>
                            ${peTagHtml}
                        </div>
                        <div class="mcf-pe-blocks">${peBlocksHtml || '<span class="mcf-muted-note">P/E not meaningful</span>'}</div>
                        <div class="mcf-ind-blocks">${indBlocksHtml}</div>
                        <div class="mcf-pe-foot">
                            <span>${s.peIndustryMedian != null ? `Industry ${s.peIndustryMedian.toFixed(2)}×` : 'Industry N/A'}</span>
                            <span>${s.epsTtm != null && s.epsTtm > 0 ? `One block is a year of its ₹${s.epsTtm.toFixed(2)} profit a share` : ''}</span>
                        </div>
                        <div class="mcf-val-gauges">
                            ${renderFundGaugeHtml('P/B', s.pb, '×', 'tone-blue')}
                            ${renderFundGaugeHtml('Dividend yield', s.dividendYield, '%', 'tone-green')}
                        </div>
                    </div>

                    <div class="mcf-card mcf-panel">
                        <div class="mcf-panel-hdr">
                            <div class="mcf-panel-title">
                                <span class="mcf-ic-box teal sm">${fundIconSvg('coins', 13)}</span>
                                <strong>Profit quality</strong>
                            </div>
                        </div>
                        <div class="mcf-big-row">
                            <span class="mcf-big-num">${s.netMarginPct != null ? `₹${s.netMarginPct.toFixed(2)}` : '—'}</span>
                            <span class="mcf-big-unit">kept of every ₹100 of sales</span>
                        </div>
                        <div class="mcf-waffle" aria-label="Net margin percentage grid">${waffleHtml}</div>
                        <div class="mcf-pq-grid">
                            ${renderFundGaugeHtml('Operating margin', s.operatingMargin, '%', 'tone-teal')}
                            ${renderFundGaugeHtml('ROE', s.roe, '%', 'tone-teal')}
                            ${renderFundGaugeHtml('ROCE', s.roce, '%', 'tone-teal')}
                            ${renderFundGaugeHtml('Debt to equity', s.debtToEquity, '×', 'tone-amber')}
                        </div>
                    </div>
                </div>

                <!-- Bottom Card: Who owns it -->
                <div class="mcf-card mcf-own-card">
                    <div class="mcf-panel-hdr">
                        <div class="mcf-panel-title">
                            <span class="mcf-ic-box pink sm">${fundIconSvg('pie', 13)}</span>
                            <strong>Who owns it</strong>
                        </div>
                        <span class="mcf-panel-meta">${qtrNote}</span>
                    </div>
                    ${sh.length > 0
                        ? `<div class="mcf-own-bar">${shSegHtml}</div><div class="mcf-own-legend">${shLegendHtml}</div>`
                        : `<div class="mcf-muted-note" style="padding:18px 0;text-align:center;">Shareholding pattern unavailable for this symbol.</div>`
                    }
                </div>
            </div>
        `;
    }

    function formatCell(col, val) {
        if (val == null || (typeof val === 'number' && !isFinite(val))) {
            return { text: '—', cls: 'val-muted' };
        }
        switch (col.type) {
            case 'num':
                return { text: col.key === 'mcapCr' ? fmtMcap(val) : fmtPrice(val), cls: '' };
            case 'pct':
                return { text: fmtSignedPct(val, 1), cls: `${valToneClass(val)}${col.heat ? heatClass(val) : ''}` };
            case 'pctPlain':
                return { text: `${Number(val).toFixed(1)}%`, cls: val < 0 ? 'val-dn' : '' };
            case 'int':
                return { text: `${Math.round(val)}`, cls: val >= 70 ? 'val-up' : val < 35 ? 'val-dn' : '' };
            case 'dec1':
                return { text: Number(val) > 0 ? Number(val).toFixed(1) : '—', cls: Number(val) <= 0 ? 'val-muted' : '' };
            default:
                return { text: String(val), cls: '' };
        }
    }

    function renderRvTable(el) {
        if (state.compsLoading && !state.comps) {
            el.innerHTML = `<div class="mc-rv-loading">Loading peer valuation matrix...</div>`;
            return;
        }
        if (state.compsError) {
            el.innerHTML = `<div class="mc-rv-empty">${escapeHtml(state.compsError)}</div>`;
            return;
        }
        if (!state.comps) {
            el.innerHTML = `<div class="mc-rv-empty">No peer data available.</div>`;
            return;
        }

        const peers = [...state.comps.peers];
        const sk = state.sortKey;
        const dir = state.sortDir === 'asc' ? 1 : -1;
        peers.sort((a, b) => {
            const av = a[sk];
            const bv = b[sk];
            if (typeof av === 'string' || typeof bv === 'string') {
                return String(av || '').localeCompare(String(bv || '')) * dir;
            }
            const an = av != null && isFinite(av) ? Number(av) : -Infinity;
            const bn = bv != null && isFinite(bv) ? Number(bv) : -Infinity;
            if (an === bn) return 0;
            return (an > bn ? 1 : -1) * dir;
        });

        const rows = [state.comps.subject, ...peers];
        const med = state.comps.medians || {};

        const thead = RV_COLUMNS.map(col => {
            const isSorted = state.sortKey === col.key;
            const arrow = isSorted ? (state.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
            return `<th class="${col.key === 'ticker' ? 'col-sym' : ''}${isSorted ? ' sorted' : ''}" data-rv-sort="${col.key}">${escapeHtml(col.label)}${arrow}</th>`;
        }).join('');

        const tbody = rows.map(row => {
            const checked = row.isSubject || state.selectedPeers.includes(row.ticker);
            const cells = RV_COLUMNS.slice(1).map(col => {
                const f = formatCell(col, row[col.key]);
                return `<td class="${f.cls}">${escapeHtml(f.text)}</td>`;
            }).join('');
            return `
                <tr class="${row.isSubject ? 'is-subject' : ''}">
                    <td class="col-chk">
                        <input type="checkbox" ${checked ? 'checked' : ''} ${row.isSubject ? 'disabled' : ''} data-peer-chk="${escapeHtml(row.ticker)}" title="${row.isSubject ? 'Subject symbol (always plotted)' : 'Include in COMP overlay'}" />
                    </td>
                    <td class="col-sym">
                        <button type="button" class="mc-rv-sym-btn" data-jump-sym="${escapeHtml(row.ticker)}" title="Open ${escapeHtml(row.ticker)} chart">
                            ${escapeHtml(row.ticker)}
                        </button>
                        ${!row.isSubject && state.customPeers ? `<button type="button" class="mc-rv-rm-peer" data-rm-peer="${escapeHtml(row.ticker)}" title="Remove peer">×</button>` : ''}
                        <span class="mc-rv-co-sub">${escapeHtml(row.name)}</span>
                    </td>
                    ${cells}
                </tr>
            `;
        }).join('');

        const tfootCells = RV_COLUMNS.slice(1).map(col => {
            const f = col.key === 'close' ? { text: '—', cls: 'val-muted' } : formatCell(col, med[col.key]);
            return `<td>${escapeHtml(f.text)}</td>`;
        }).join('');

        el.innerHTML = `
            <div class="mc-rv-table-wrap">
                <table class="mc-rv-table">
                    <thead>
                        <tr>
                            <th class="col-chk" title="Include in COMP overlay"></th>
                            ${thead}
                        </tr>
                    </thead>
                    <tbody>${tbody}</tbody>
                    <tfoot>
                        <tr>
                            <td></td>
                            <td class="col-sym">Peer Median</td>
                            ${tfootCells}
                        </tr>
                    </tfoot>
                </table>
            </div>
        `;

        el.querySelectorAll('[data-rv-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const key = th.getAttribute('data-rv-sort');
                const colDef = RV_COLUMNS.find(c => c.key === key);
                if (state.sortKey === key) {
                    state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
                } else {
                    state.sortKey = key;
                    state.sortDir = colDef?.defaultDir || 'desc';
                }
                renderRvTable(el);
            });
        });

        el.querySelectorAll('[data-peer-chk]').forEach(chk => {
            chk.addEventListener('change', () => {
                const sym = chk.getAttribute('data-peer-chk');
                if (chk.checked) {
                    if (!state.selectedPeers.includes(sym)) {
                        if (state.selectedPeers.length >= 4) {
                            chk.checked = false;
                            return;
                        }
                        state.selectedPeers.push(sym);
                    }
                } else {
                    state.selectedPeers = state.selectedPeers.filter(t => t !== sym);
                }
                state.compData = null;
                const toolbar = document.getElementById('mc-rv-toolbar');
                if (toolbar && state.activeTab === 'rv') renderToolbar(toolbar);
            });
        });

        el.querySelectorAll('[data-jump-sym]').forEach(btn => {
            btn.addEventListener('click', () => {
                const sym = btn.getAttribute('data-jump-sym');
                if (!sym) return;
                closeRvComp();
                if (typeof window.openMomentumChart === 'function') {
                    window.openMomentumChart(sym);
                }
            });
        });

        el.querySelectorAll('[data-rm-peer]').forEach(btn => {
            btn.addEventListener('click', () => {
                const sym = btn.getAttribute('data-rm-peer');
                state.customPeers = (state.customPeers || []).filter(t => t !== sym);
                if (state.customPeers.length === 0) state.customPeers = null;
                state.selectedPeers = state.selectedPeers.filter(t => t !== sym);
                state.compData = null;
                loadPeerComps();
            });
        });
    }

    function getSeriesColor(item, idx) {
        if (item.isBenchmark) return COMP_PALETTE[5];
        return COMP_PALETTE[idx % 5];
    }

    function renderCompView(el) {
        if (state.compLoading && !state.compData) {
            el.innerHTML = `<div class="mc-rv-loading">Loading normalized return comparison...</div>`;
            return;
        }
        if (state.compError) {
            el.innerHTML = `<div class="mc-rv-empty">${escapeHtml(state.compError)}</div>`;
            return;
        }
        if (!state.compData || !Array.isArray(state.compData.series) || state.compData.series.length === 0) {
            el.innerHTML = `<div class="mc-rv-empty">No aligned historical bars found for selected symbols.</div>`;
            return;
        }

        const seriesList = state.compData.series;
        let eqIdx = 0;
        const colorMap = new Map();
        seriesList.forEach(s => {
            if (s.isBenchmark) colorMap.set(s.symbol, COMP_PALETTE[5]);
            else colorMap.set(s.symbol, COMP_PALETTE[eqIdx++ % 5]);
        });

        const statRows = seriesList.map(s => {
            const color = colorMap.get(s.symbol);
            const muted = state.mutedSymbols.has(s.symbol);
            const retCls = valToneClass(s.totalReturnPct);
            const alphaCls = valToneClass(s.alphaVsBenchPct);
            return `
                <tr class="${muted ? 'is-muted' : ''}">
                    <td>
                        <button type="button" class="mc-comp-legend-btn" data-toggle-line="${escapeHtml(s.symbol)}" title="Click to show/hide curve">
                            <span class="mc-comp-swatch" style="background:${color};"></span>
                            <span>${escapeHtml(s.label)}</span>
                            ${s.isBenchmark ? `<span class="mc-rv-note">BENCH</span>` : ''}
                        </button>
                    </td>
                    <td>${fmtPrice(s.startPrice)}</td>
                    <td>${fmtPrice(s.endPrice)}</td>
                    <td class="${retCls}">${fmtSignedPct(s.totalReturnPct, 2)}</td>
                    <td class="${alphaCls}">${s.alphaVsBenchPct != null ? fmtSignedPct(s.alphaVsBenchPct, 2) : '—'}</td>
                    <td class="val-dn">${s.maxDrawdownPct.toFixed(2)}%</td>
                    <td>${s.annVolPct != null ? `${s.annVolPct.toFixed(1)}%` : '—'}</td>
                </tr>
            `;
        }).join('');

        el.innerHTML = `
            <div class="mc-comp-wrap">
                <div class="mc-comp-canvas-box" id="mc-comp-canvas-box">
                    <canvas class="mc-comp-canvas" id="mc-comp-canvas"></canvas>
                    <div class="mc-comp-tooltip" id="mc-comp-tooltip"></div>
                </div>
                <table class="mc-comp-stats-table">
                    <thead>
                        <tr>
                            <th>Instrument</th>
                            <th>Start</th>
                            <th>Last</th>
                            <th>Return</th>
                            <th>Alpha vs Bench</th>
                            <th>Max DD</th>
                            <th>Ann. Vol</th>
                        </tr>
                    </thead>
                    <tbody>${statRows}</tbody>
                </table>
            </div>
        `;

        el.querySelectorAll('[data-toggle-line]').forEach(btn => {
            btn.addEventListener('click', () => {
                const sym = btn.getAttribute('data-toggle-line');
                if (state.mutedSymbols.has(sym)) state.mutedSymbols.delete(sym);
                else state.mutedSymbols.add(sym);
                renderCompView(el);
            });
        });

        const canvas = el.querySelector('#mc-comp-canvas');
        canvas.addEventListener('mousemove', (e) => {
            const rect = canvas.getBoundingClientRect();
            const padL = 16;
            const padR = 62;
            const plotW = Math.max(10, rect.width - padL - padR);
            const relX = e.clientX - rect.left - padL;
            const n = state.compData?.dates?.length || 0;
            if (n < 2) return;
            const idx = Math.max(0, Math.min(n - 1, Math.round((relX / plotW) * (n - 1))));
            if (idx !== state.hoverIdx) {
                state.hoverIdx = idx;
                drawCompChart();
                updateCompTooltip(e.clientX - rect.left, e.clientY - rect.top, rect.width, colorMap);
            }
        });
        canvas.addEventListener('mouseleave', () => {
            state.hoverIdx = null;
            drawCompChart();
            const tt = document.getElementById('mc-comp-tooltip');
            if (tt) tt.classList.remove('open');
        });

        drawCompChart(colorMap);
    }

    function updateCompTooltip(mx, my, boxW, colorMap) {
        const tt = document.getElementById('mc-comp-tooltip');
        const data = state.compData;
        if (!tt || !data || state.hoverIdx == null) return;
        const idx = state.hoverIdx;
        const dateStr = data.dates[idx] || '';
        const rows = data.series
            .filter(s => !state.mutedSymbols.has(s.symbol))
            .map(s => {
                const arr = state.compSpread ? s.spreadValues : s.values;
                const val = arr[idx];
                return { label: s.label, sym: s.symbol, val, color: colorMap.get(s.symbol) || '#94a3b8' };
            })
            .filter(r => r.val != null && isFinite(r.val))
            .sort((a, b) => b.val - a.val);

        tt.innerHTML = `
            <div class="mc-comp-tt-date">${escapeHtml(dateStr)}${state.compSpread ? ' · Alpha Spread' : ' · Normalized %'}</div>
            ${rows.map(r => `
                <div class="mc-comp-tt-row">
                    <span class="mc-comp-tt-sym"><span class="mc-comp-swatch" style="background:${r.color};"></span>${escapeHtml(r.label)}</span>
                    <span style="color:${r.val >= 0 ? 'var(--accent-green)' : 'var(--accent-red)'};font-weight:600;">${fmtSignedPct(r.val, 2)}</span>
                </div>
            `).join('')}
        `;
        tt.classList.add('open');
        const placeLeft = mx > boxW * 0.62 ? Math.max(10, mx - 190) : Math.min(boxW - 185, mx + 14);
        tt.style.left = `${placeLeft}px`;
        tt.style.top = `${Math.max(8, Math.min(180, my - 10))}px`;
    }

    function drawCompChart(colorMapArg) {
        const canvas = document.getElementById('mc-comp-canvas');
        const data = state.compData;
        if (!canvas || !data || !data.dates.length) return;

        const rect = canvas.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const cs = getComputedStyle(document.body || document.documentElement);
        const isLight = (document.body?.getAttribute('data-theme') === 'light'
            || document.documentElement?.getAttribute('data-astryx-theme') === 'daylight');
        const gridColor = cs.getPropertyValue('--border-hairline').trim() || (isLight ? 'rgba(15,23,42,0.14)' : 'rgba(148,163,184,0.18)');
        const textMuted = cs.getPropertyValue('--text-institutional-muted').trim() || (isLight ? '#64748B' : '#94a3b8');
        const fontMono = cs.getPropertyValue('--font-mono').trim() || "'IBM Plex Mono', monospace";
        const baselineColor = cs.getPropertyValue('--border-strong').trim() || (isLight ? 'rgba(15,23,42,0.35)' : 'rgba(148,163,184,0.45)');
        const crosshairColor = isLight ? 'rgba(15,23,42,0.30)' : 'rgba(248,250,252,0.35)';

        const padL = 16;
        const padR = 62;
        const padT = 18;
        const padB = 26;
        const w = rect.width;
        const h = rect.height;
        const plotW = Math.max(10, w - padL - padR);
        const plotH = Math.max(10, h - padT - padB);

        let eqIdx = 0;
        const colorMap = colorMapArg || new Map();
        if (!colorMapArg) {
            data.series.forEach(s => {
                if (s.isBenchmark) colorMap.set(s.symbol, COMP_PALETTE[5]);
                else colorMap.set(s.symbol, COMP_PALETTE[eqIdx++ % 5]);
            });
        }

        const activeSeries = data.series.filter(s => !state.mutedSymbols.has(s.symbol));
        let minV = 0;
        let maxV = 0;
        for (const s of activeSeries) {
            const arr = state.compSpread ? s.spreadValues : s.values;
            for (const v of arr) {
                if (v == null || !isFinite(v)) continue;
                if (v < minV) minV = v;
                if (v > maxV) maxV = v;
            }
        }
        if (Math.abs(maxV - minV) < 1) {
            maxV += 5;
            minV -= 5;
        }
        const padSpan = (maxV - minV) * 0.1;
        minV -= padSpan;
        maxV += padSpan;

        const n = data.dates.length;
        const xOf = (i) => padL + (n > 1 ? (i / (n - 1)) * plotW : plotW / 2);
        const yOf = (v) => padT + ((maxV - v) / (maxV - minV)) * plotH;

        ctx.clearRect(0, 0, w, h);

        // Horizontal grid & right Y-axis labels
        const ticks = 5;
        ctx.font = `10px ${fontMono}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (let t = 0; t <= ticks; t++) {
            const val = minV + ((maxV - minV) * t) / ticks;
            const y = yOf(val);
            ctx.strokeStyle = gridColor;
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(padL, y);
            ctx.lineTo(w - padR, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = textMuted;
            ctx.fillText(`${val >= 0 ? '+' : ''}${val.toFixed(0)}%`, w - padR + 7, y);
        }

        // Bold 0% baseline
        const y0 = yOf(0);
        if (y0 >= padT && y0 <= h - padB) {
            ctx.strokeStyle = baselineColor;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(padL, y0);
            ctx.lineTo(w - padR, y0);
            ctx.stroke();
        }

        // X-axis date ticks
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = textMuted;
        const dateStep = Math.max(1, Math.floor((n - 1) / 5));
        for (let i = 0; i < n; i += dateStep) {
            const dStr = data.dates[i] || '';
            ctx.fillText(dStr.slice(2), xOf(i), h - padB + 7);
        }

        // Curves (draw benchmark first behind equities, subject last on top)
        const ordered = [...activeSeries].sort((a, b) => {
            if (a.isBenchmark !== b.isBenchmark) return a.isBenchmark ? -1 : 1;
            if (a.symbol === state.symbol) return 1;
            if (b.symbol === state.symbol) return -1;
            return 0;
        });

        for (const s of ordered) {
            const arr = state.compSpread ? s.spreadValues : s.values;
            const color = colorMap.get(s.symbol) || '#94a3b8';
            ctx.strokeStyle = color;
            ctx.lineWidth = s.symbol === state.symbol ? 2.4 : s.isBenchmark ? 1.5 : 1.7;
            ctx.setLineDash(s.isBenchmark ? [5, 4] : []);
            ctx.beginPath();
            let started = false;
            for (let i = 0; i < n; i++) {
                const v = arr[i];
                if (v == null || !isFinite(v)) continue;
                const x = xOf(i);
                const y = yOf(v);
                if (!started) { ctx.moveTo(x, y); started = true; }
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.setLineDash([]);

            // Terminal dot + mini value pill on right edge
            let lastIdx = -1;
            for (let i = n - 1; i >= 0; i--) {
                if (arr[i] != null && isFinite(arr[i])) { lastIdx = i; break; }
            }
            if (lastIdx >= 0) {
                const lx = xOf(lastIdx);
                const ly = yOf(arr[lastIdx]);
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(lx, ly, s.symbol === state.symbol ? 3.5 : 2.6, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // Crosshair vertical guide
        if (state.hoverIdx != null && state.hoverIdx >= 0 && state.hoverIdx < n) {
            const hx = xOf(state.hoverIdx);
            ctx.strokeStyle = crosshairColor;
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(hx, padT);
            ctx.lineTo(hx, h - padB);
            ctx.stroke();
            ctx.setLineDash([]);

            for (const s of ordered) {
                const arr = state.compSpread ? s.spreadValues : s.values;
                const v = arr[state.hoverIdx];
                if (v == null || !isFinite(v)) continue;
                ctx.fillStyle = colorMap.get(s.symbol) || '#fff';
                ctx.beginPath();
                ctx.arc(hx, yOf(v), 3.6, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    function wireTriggers() {
        document.getElementById('mc-rv-comp-btn')?.addEventListener('click', () => {
            if (state.open) closeRvComp();
            else openRvComp('rv');
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && state.open) {
                e.preventDefault();
                e.stopPropagation();
                closeRvComp();
                return;
            }
            // Shift+R toggles RV / COMP inside Charts workspace when not typing in an input
            const tag = (document.activeElement?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable) return;
            if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'R' || e.key === 'r')) {
                const chartsView = document.getElementById('view-charts');
                if (chartsView && chartsView.classList.contains('active')) {
                    e.preventDefault();
                    if (state.open) closeRvComp();
                    else openRvComp('rv');
                }
            }
        });
    }

    window.openChartRvComp = openRvComp;
    window.closeChartRvComp = closeRvComp;
    window.__mcRvCompSetSymbol = function (sym) {
        const cleaned = cleanSym(sym);
        if (!cleaned || cleaned.startsWith('^')) return;
        const changed = cleaned !== state.symbol;
        state.symbol = cleaned;
        if (changed || (state.comps && cleanSym(state.comps.subject?.ticker) !== cleaned)) {
            resetSymbolData();
        }
        if (state.open && changed) {
            loadPeerComps().then(() => {
                if (state.open && state.activeTab === 'comp' && state.symbol === cleaned) {
                    loadCompSeries();
                }
            });
            if (BB_TABS.has(state.activeTab)) {
                loadAnalytics();
            }
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', wireTriggers);
    } else {
        wireTriggers();
    }
})();
