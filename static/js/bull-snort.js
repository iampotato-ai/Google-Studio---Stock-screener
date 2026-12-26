/* ============================================================================
   Bull Snort Screener — Institutional 200-DMA Accumulation Terminal Controller
   Overrides window.renderBullSnortWorkspace & window.switchBullSnortTab.
   ============================================================================ */
(function () {
    'use strict';

    const RISK_STORAGE_KEY = 'ms_bs2_risk_budget';

    const state = {
        initialized: false,
        activeTab: 'scanner', // 'scanner' | 'performance'
        inspectorTab: 'chart', // 'chart' | 'signals'
        chartRange: '6m', // '6m' | '1y'
        spotlightMode: 'delivery', // 'delivery' | 'tight' | 'accum' | 'converged'
        sectorOpen: false,
        paramsOpen: false,
        edgeOpen: false,
        advOpen: false,

        // Live Scanner data & filters
        liveLoading: false,
        liveRaw: [],
        liveFiltered: [],
        liveClusters: [],
        liveFeedMeta: { source: 'LIVE_NSE', delay: '0s', isMarketClosed: false, cached: false, scannedAt: null },
        liveSort: { col: 'final_score', dir: 'desc' },
        liveFilters: {
            preset: 'classic',
            search: '',
            sector: 'ALL',
            ma: 'ALL',
            convOnly: false
        },
        scanParams: {
            vol_avg_period: 20,
            vol_surge_min: 3.0,
            min_gap_history: 10.0,
            max_current_gap: 5.0,
            close_position_min: 0.65,
            min_marketcap_cr: 0
        },

        // Performance & Scan History data & filters
        perfLoaded: false,
        perfLoading: false,
        perfSummary: null,
        perfPicks: [],
        perfClusters: [],
        perfEdge: null,
        perfEdgeDim: 'by_base_months',
        perfDisplayLimit: 60,
        perfSort: { col: 'scan_date', dir: 'desc' },
        perfFilters: {
            preset: 'all',
            search: '',
            month: 'ALL',
            date: 'ALL',
            sector: 'ALL',
            status: 'ALL',
            ma_structure: 'ALL',
            dist_200_filter: 'ALL',
            min_base_months: '',
            min_surge: '',
            price_high: 'ALL',
            min_max_gain: '',
            min_ret_1w: '',
            min_ret_1m: '',
            min_ret_3m: '',
            min_alpha: '',
            max_drawdown: '',
            mcap_tier: 'ALL',
            min_turnover: '',
            exclude_sme: true,
            unique_symbols: false,
            volume_alerts: [],
            base_bucket: 'ALL',
            surge_bucket: 'ALL'
        },

        // Active leader snapshot for fallback sector map when live scan has <3 rows
        activeLeaderClusters: [],
        activeLeaderSamples: [],

        // Shared Inspector state
        selectedKey: null, // `${source}:${symbol}:${date||''}`
        selectedItem: null,
        selectedSource: 'live', // 'live' | 'perf'
        chartCache: new Map(),
        sizer: {
            riskBudget: 10000,
            anchor: 'dma200', // 'dma200' | 'ema21' | 'sma50' | 'custom'
            entry: 0,
            stop: 0
        },
        backfillTimer: null,
        backfillWasRunning: false,
        alertBarOpen: false
    };

    // ── Utilities ──────────────────────────────────────────────────────────
    function $(id) {
        return document.getElementById(id);
    }

    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function num(v, fallback = null) {
        if (v === null || v === undefined || v === '') return fallback;
        const n = Number(v);
        return Number.isFinite(n) ? n : fallback;
    }

    function fmtPrice(v) {
        const n = num(v);
        if (n === null) return '—';
        return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtPct(v, digits = 1, showPlus = true) {
        const n = num(v);
        if (n === null) return '—';
        const sign = showPlus && n > 0 ? '+' : '';
        return sign + n.toFixed(digits) + '%';
    }

    function fmtMult(v) {
        const n = num(v);
        if (n === null) return '—';
        return n.toFixed(2) + 'x';
    }

    function fmtCr(v) {
        const n = num(v);
        if (n === null || n <= 0) return '—';
        if (n >= 100000) return '₹' + (n / 100000).toFixed(2) + 'L Cr';
        if (n >= 1000) return '₹' + (n / 1000).toFixed(1) + 'K Cr';
        return '₹' + Math.round(n).toLocaleString('en-IN') + ' Cr';
    }

    function fmtVol(v) {
        const n = num(v);
        if (n === null || n <= 0) return '—';
        if (n >= 1e7) return (n / 1e7).toFixed(2) + ' Cr';
        if (n >= 1e5) return (n / 1e5).toFixed(2) + ' L';
        if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
        return String(Math.round(n));
    }

    function cleanSym(s) {
        return String(s || '').replace(/^NSE:/i, '').replace(/^BSE:/i, '').trim().toUpperCase();
    }

    function sectorStr(v) {
        if (!v) return '';
        if (typeof v === 'string') return v.trim();
        if (typeof v === 'object') return String(v.sector || v.industry || '').trim();
        return String(v).trim();
    }

    // Unified signed distance from 200-DMA: negative = below 200-DMA, positive = above 200-DMA
    function signed200Gap(item) {
        if (!item) return null;
        if (item.dist_dma200_pct !== undefined && item.dist_dma200_pct !== null) {
            return num(item.dist_dma200_pct);
        }
        if (item.current_gap_pct !== undefined && item.current_gap_pct !== null) {
            const raw = num(item.current_gap_pct);
            return raw !== null ? Number((-raw).toFixed(2)) : null;
        }
        return null;
    }

    function fmtSessionDate(iso) {
        if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return '';
        try {
            const d = new Date(`${iso}T12:00:00Z`);
            return d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
        } catch (_) {
            return String(iso);
        }
    }

    function loadSavedRiskBudget() {
        try {
            const raw = (window.safeStorage && window.safeStorage.getItem(RISK_STORAGE_KEY)) || localStorage.getItem(RISK_STORAGE_KEY);
            const parsed = Number(raw);
            if (Number.isFinite(parsed) && parsed >= 500) state.sizer.riskBudget = parsed;
        } catch (_) {}
    }

    function saveRiskBudget(val) {
        try {
            if (window.safeStorage && window.safeStorage.setItem) {
                window.safeStorage.setItem(RISK_STORAGE_KEY, String(val));
            } else {
                localStorage.setItem(RISK_STORAGE_KEY, String(val));
            }
        } catch (_) {}
    }

    function showToast(msg) {
        if (typeof window.showToast === 'function') {
            window.showToast(msg);
            return;
        }
        const el = $('bs2-toast-msg');
        if (el) {
            el.textContent = msg;
            el.classList.remove('bs2-hidden');
            clearTimeout(el._t);
            el._t = setTimeout(() => el.classList.add('bs2-hidden'), 2600);
        }
    }

    function maShortLabel(ma) {
        const m = String(ma || '').toUpperCase();
        if (m === 'ABOVE_9EMA') return '> 9 EMA';
        if (m === 'BETWEEN_9_21') return '9–21 EMA';
        if (m === 'BETWEEN_21_50') return '21E–50S';
        if (m === 'NEAR_50SMA') return 'Near 50S';
        if (m === 'BELOW_50SMA') return '< 50 SMA';
        return m ? m.replace(/_/g, ' ') : '—';
    }

    function maToneClass(ma) {
        const m = String(ma || '').toUpperCase();
        if (m === 'ABOVE_9EMA' || m === 'BETWEEN_9_21') return 'bs2-pos';
        if (m === 'BETWEEN_21_50' || m === 'NEAR_50SMA') return 'bs2-accent';
        if (m === 'BELOW_50SMA') return 'bs2-neg';
        return '';
    }

    function rrgToneClass(q) {
        if (q === 'Leading') return 'bs2-pos';
        if (q === 'Improving') return 'bs2-accent';
        if (q === 'Weakening') return 'bs2-amber';
        if (q === 'Lagging') return 'bs2-neg';
        return '';
    }

    function renderCrossSignalsInline(item) {
        const parts = [];
        const mcs = num(item.mcs_score);
        if (mcs !== null) {
            const cls = mcs >= 70 ? 'bs2-sig-mcs' : '';
            parts.push(`<span class="${cls}" title="Momentum Confidence Score">MCS ${Math.round(mcs)}</span>`);
        }
        if (item.ep_active) {
            parts.push(`<span class="bs2-sig-ep" title="Episodic Pivot Active">EP</span>`);
        }
        if (item.myb_active) {
            const yrs = num(item.myb_years);
            parts.push(`<span class="bs2-sig-myb" title="Multi-Year Breakout">${yrs ? `MYB ${yrs}Y` : 'MYB'}</span>`);
        }
        if (item.rrg_quadrant) {
            const qShort = item.rrg_quadrant.slice(0, 4).toUpperCase();
            parts.push(`<span class="${rrgToneClass(item.rrg_quadrant)}" title="Sector RRG: ${esc(item.rrg_quadrant)}">${qShort}</span>`);
        }
        if ((item.news_count || 0) > 0) {
            parts.push(`<span class="bs2-sig-news" title="${esc(item.news_top_catalyst || '72h NSE News')}">NEWS ${item.news_count}</span>`);
        }
        if (!parts.length) return '<span style="color:var(--bs-muted)">—</span>';
        return `<div class="bs2-sig-list">${parts.join('')}</div>`;
    }

    function render50DSparkline(history50d) {
        if (!Array.isArray(history50d) || history50d.length < 4) {
            return '<span style="color:var(--bs-muted);font-family:var(--bs-font-mono);font-size:0.68rem;">—</span>';
        }
        const W = 92;
        const H = 26;
        const pad = 2;
        const closes = history50d.map((d) => num(d.close ?? d.c, null)).filter((v) => v !== null);
        const dmas = history50d.map((d) => num(d.dma200 ?? d.dma_200 ?? d.d, null)).filter((v) => v !== null);
        if (closes.length < 4) return '<span style="color:var(--bs-muted)">—</span>';

        const allVals = closes.concat(dmas);
        const minV = Math.min(...allVals);
        const maxV = Math.max(...allVals);
        const span = maxV - minV || 1;
        const xScale = (i, len) => pad + (i / Math.max(1, len - 1)) * (W - pad * 2);
        const yScale = (v) => H - pad - ((v - minV) / span) * (H - pad * 2);

        const pricePts = history50d
            .map((d, i) => {
                const v = num(d.close ?? d.c, null);
                return v === null ? null : `${xScale(i, history50d.length).toFixed(1)},${yScale(v).toFixed(1)}`;
            })
            .filter(Boolean)
            .join(' ');

        const dmaPts = history50d
            .map((d, i) => {
                const v = num(d.dma200 ?? d.dma_200 ?? d.d, null);
                return v === null ? null : `${xScale(i, history50d.length).toFixed(1)},${yScale(v).toFixed(1)}`;
            })
            .filter(Boolean)
            .join(' ');

        const lastClose = closes[closes.length - 1];
        const firstClose = closes[0];
        const strokeColor = lastClose >= firstClose ? '#34d399' : '#f87171';

        return `<svg class="bs2-spark-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
            ${dmaPts ? `<polyline fill="none" stroke="#f59e0b" stroke-width="1" stroke-dasharray="2,2" opacity="0.78" points="${dmaPts}"/>` : ''}
            <polyline fill="none" stroke="${strokeColor}" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round" points="${pricePts}"/>
        </svg>`;
    }

    function itemKey(item, source) {
        const sym = cleanSym(item.symbol);
        if (source === 'perf') return `perf:${sym}:${item.scan_date || item.id || ''}`;
        return `live:${sym}`;
    }

    // ── Header & Tab Switching ─────────────────────────────────────────────
    function updateHeaderMeta() {
        const metaEl = $('bs2-feed-meta');
        if (!metaEl) return;
        const m = state.liveFeedMeta;
        const sessionLabel = m.dataDate ? fmtSessionDate(m.dataDate) : '';
        const modeTxt = m.isMarketClosed
            ? (sessionLabel ? `EOD • ${sessionLabel}` : 'EOD SNAPSHOT')
            : (sessionLabel ? `LIVE NSE • ${sessionLabel}` : 'LIVE NSE (0s)');
        const tsTxt = m.scannedAt ? `• Scanned ${m.scannedAt}` : '';
        metaEl.innerHTML = `<span class="bs2-meta-live">${esc(modeTxt)}</span><span>• 200-DMA Institutional Accumulation ${esc(tsTxt)}</span>`;

        const liveCnt = $('bs2-tab-live-cnt');
        if (liveCnt) liveCnt.textContent = String(state.liveRaw.length);
        const pfCnt = $('bs2-tab-perf-cnt');
        if (pfCnt && state.perfSummary) {
            pfCnt.textContent = String(state.perfSummary.totalPicks ?? state.perfPicks.length);
        }
    }

    function switchTab(tab) {
        const target = tab === 'performance' ? 'performance' : 'scanner';
        state.activeTab = target;

        const btnLive = $('bs2-tab-scanner');
        const btnPerf = $('bs2-tab-performance');
        const paneLive = $('bs2-pane-scanner');
        const panePerf = $('bs2-pane-performance');

        if (btnLive) btnLive.classList.toggle('active', target === 'scanner');
        if (btnPerf) btnPerf.classList.toggle('active', target === 'performance');
        if (paneLive) paneLive.classList.toggle('bs2-hidden', target !== 'scanner');
        if (panePerf) panePerf.classList.toggle('bs2-hidden', target !== 'performance');

        if (target === 'performance') {
            if (!state.perfLoaded && !state.perfLoading) {
                loadPerformanceAll();
            } else if (state.perfPicks.length > 0 && state.selectedSource !== 'perf') {
                selectItem(state.perfPicks[0], 'perf', false);
            }
        } else {
            if (state.liveFiltered.length > 0 && state.selectedSource !== 'live') {
                selectItem(state.liveFiltered[0], 'live', false);
            }
        }
    }

    // ── Live Scanner Data Flow ─────────────────────────────────────────────
    async function loadLiveScanner(forceRefresh = false, retryCount = 0) {
        if (state.liveLoading && retryCount === 0) return;
        state.liveLoading = true;
        setRunButtonBusy(true);

        const tbody = $('bs2-live-tbody');
        if (tbody && (forceRefresh || state.liveRaw.length === 0)) {
            tbody.innerHTML = `<tr><td colspan="8" class="bs2-empty-cell">Scanning NSE universe for 200-DMA institutional accumulation &amp; volume surges...</td></tr>`;
        }

        try {
            const p = state.scanParams;
            const qs = new URLSearchParams({
                vol_avg_period: String(p.vol_avg_period),
                vol_surge_min: String(p.vol_surge_min),
                close_position_min: String(p.close_position_min),
                min_gap_history: String(p.min_gap_history),
                max_current_gap: String(p.max_current_gap),
                min_marketcap_cr: String(p.min_marketcap_cr)
            });
            if (forceRefresh) {
                if (window.TabSWR && typeof window.TabSWR.invalidate === 'function') {
                    window.TabSWR.invalidate(['bull-snort']);
                }
                qs.set('refresh', 'true');
                qs.set('force', '1');
                qs.set('_', String(Date.now()));
            }

            const resp = await fetch(`/api/v1/bull_snort/screen?${qs.toString()}`);
            const json = await resp.json();

            if (json && json.transient_gateway_html && retryCount < 2) {
                await new Promise((r) => setTimeout(r, 1400));
                return loadLiveScanner(forceRefresh, retryCount + 1);
            }

            if (!resp.ok || !json || !json.success) {
                throw new Error((json && json.error) || `HTTP ${resp.status}`);
            }

            const rows = Array.isArray(json.data) ? json.data : Array.isArray(json.stocks) ? json.stocks : [];
            state.liveRaw = rows;
            state.liveClusters = Array.isArray(json.sector_clusters) ? json.sector_clusters : [];
            state.liveFeedMeta = {
                source: json.feed_source || 'LIVE_NSE',
                delay: json.data_delay || '0s',
                isMarketClosed: Boolean(json.isMarketClosed),
                cached: Boolean(json.cached),
                dataDate: json.data_date || (rows[0] && (rows[0].date || rows[0].trade_date)) || null,
                scannedAt: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
            };

            populateLiveSectorDropdown();
            applyLiveFiltersAndRender();
            updateHeaderMeta();

            if (forceRefresh) {
                const sessionStr = fmtSessionDate(state.liveFeedMeta.dataDate);
                const label = sessionStr ? ` (${sessionStr})` : '';
                showToast(
                    rows.length > 0
                        ? `Bull Snort scan complete${label}: ${rows.length} live 200-DMA ${rows.length === 1 ? 'setup' : 'setups'} found`
                        : `Bull Snort scan complete${label}: 0 stocks met ${p.vol_surge_min}x vol / ±${p.max_current_gap}% 200-DMA filters`
                );
            }

            if (state.activeTab === 'scanner') {
                if (state.liveFiltered.length > 0) {
                    const keep = state.selectedItem && state.selectedSource === 'live'
                        ? state.liveFiltered.find((r) => cleanSym(r.symbol) === cleanSym(state.selectedItem.symbol))
                        : null;
                    selectItem(keep || state.liveFiltered[0], 'live', false);
                } else if (state.activeLeaderSamples.length > 0 && !state.selectedItem) {
                    selectItem(state.activeLeaderSamples[0], 'perf', false);
                }
            }
        } catch (err) {
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="8" class="bs2-empty-cell bs2-neg">Failed to load Bull Snort screen: ${esc(err.message || err)}</td></tr>`;
            }
            if (forceRefresh) {
                showToast('Bull Snort scan failed: ' + (err.message || err));
            }
        } finally {
            state.liveLoading = false;
            setRunButtonBusy(false);
        }
    }

    // Background hydrate performance summary + active leaders so Sector Map & Spotlight have rich context even on quiet live sessions
    async function hydrateActiveLeadersContext() {
        try {
            const [sumRes, leadRes] = await Promise.all([
                fetch('/api/v1/bull_snort/performance/summary').then((r) => r.json()).catch(() => null),
                fetch('/api/v1/bull_snort/performance/picks?preset=active_leaders&unique_symbols=true&exclude_sme=true').then((r) => r.json()).catch(() => null)
            ]);
            if (sumRes && sumRes.success && sumRes.data) {
                state.perfSummary = sumRes.data;
                updateHeaderMeta();
            }
            if (leadRes && leadRes.success) {
                state.activeLeaderSamples = Array.isArray(leadRes.data) ? leadRes.data.slice(0, 30) : [];
                state.activeLeaderClusters = Array.isArray(leadRes.sector_clusters) ? leadRes.sector_clusters : [];
                renderLiveKPIs();
                renderSpotlightRail();
                renderSectorMap();
                if (!state.selectedItem && state.liveFiltered.length === 0 && state.activeLeaderSamples.length > 0) {
                    selectItem(state.activeLeaderSamples[0], 'perf', false);
                }
            }
        } catch (_) {}
    }

    function setRunButtonBusy(busy) {
        const btn = $('bs2-btn-run');
        if (!btn) return;
        btn.disabled = busy;
        const icon = btn.querySelector('.bs2-run-icon');
        const txt = btn.querySelector('.bs2-run-text');
        if (icon) icon.classList.toggle('bs2-spin', busy);
        if (txt) txt.textContent = busy ? 'Scanning...' : 'Run Screen';
    }

    function populateLiveSectorDropdown() {
        const sel = $('bs2-live-sector');
        if (!sel) return;
        const prev = state.liveFilters.sector;
        const set = new Set();
        state.liveRaw.forEach((r) => {
            if (r.sector && r.sector !== 'Unclassified') set.add(r.sector);
        });
        const sorted = Array.from(set).sort();
        sel.innerHTML = `<option value="ALL">All Sectors (${sorted.length})</option>` +
            sorted.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
        sel.value = sorted.includes(prev) ? prev : 'ALL';
        state.liveFilters.sector = sel.value;
    }

    function applyLiveFiltersAndRender() {
        const f = state.liveFilters;
        const q = (f.search || '').trim().toLowerCase();

        const filtered = state.liveRaw.filter((r) => {
            if (q) {
                const hay = `${r.symbol || ''} ${r.sector || ''} ${r.company_name || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            if (f.sector && f.sector !== 'ALL' && r.sector !== f.sector) return false;
            if (f.ma && f.ma !== 'ALL' && String(r.ma_structure || '').toUpperCase() !== f.ma) return false;
            if (f.convOnly && (num(r.convergence_count, 0) < 2)) return false;
            if (f.preset === 'swing_ready') {
                const gap = signed200Gap(r);
                const ma = String(r.ma_structure || '').toUpperCase();
                const score = num(r.final_score ?? r.accumulation_score, 0);
                const deliv = num(r.delivery_pct, 0);
                const tight200 = gap === null || Math.abs(gap) <= 5.0;
                const constructiveMa = !ma || ma === 'ABOVE_9EMA' || ma === 'BETWEEN_9_21' || ma === 'BETWEEN_21_50';
                const strongAccum = score >= 55 || deliv >= 45;
                if (!tight200 || !constructiveMa || !strongAccum) return false;
            }
            if (window.NseRisk && window.NseRisk.getExcludeRisky('bullsnort') && window.NseRisk.isRisky(r.symbol)) {
                return false;
            }
            return true;
        });

        if (window.NseRisk) {
            const ex = window.NseRisk.getExcludeRisky('bullsnort');
            const hiddenRisky = ex ? state.liveRaw.filter((r) => window.NseRisk.isRisky(r.symbol)).length : 0;
            window.NseRisk.updateExcludeBtn('bs2-exclude-risky-btn', ex, hiddenRisky);
        }

        const { col, dir } = state.liveSort;
        const mult = dir === 'asc' ? 1 : -1;
        filtered.sort((a, b) => {
            let va, vb;
            if (col === 'symbol') {
                return String(a.symbol || '').localeCompare(String(b.symbol || '')) * mult;
            } else if (col === 'close') {
                va = num(a.close ?? a.price, 0); vb = num(b.close ?? b.price, 0);
            } else if (col === 'current_gap_pct') {
                va = Math.abs(num(a.current_gap_pct, 999)); vb = Math.abs(num(b.current_gap_pct, 999));
            } else if (col === 'vol_ratio') {
                va = num(a.vol_ratio, 0); vb = num(b.vol_ratio, 0);
            } else if (col === 'final_score') {
                va = num(a.final_score ?? a.accumulation_score, 0); vb = num(b.final_score ?? b.accumulation_score, 0);
            } else if (col === 'convergence_count') {
                va = num(a.convergence_count, 0); vb = num(b.convergence_count, 0);
            } else {
                va = num(a[col], 0); vb = num(b[col], 0);
            }
            return (va - vb) * mult;
        });

        state.liveFiltered = filtered;
        renderLiveKPIs();
        renderSpotlightRail();
        renderSectorMap();
        renderLiveTable();
    }

    function renderLiveKPIs() {
        const rows = state.liveRaw;
        const total = rows.length;
        const avgScore = total > 0
            ? rows.reduce((acc, r) => acc + (num(r.final_score ?? r.accumulation_score, 0) || 0), 0) / total
            : 0;

        const delivRows = rows.filter((r) => (num(r.delivery_pct, 0) >= 50) || (num(r.delivery_vol_ratio, 0) >= 1.5));
        const tightRows = rows.filter((r) => {
            const g = num(r.current_gap_pct, null);
            return g !== null && Math.abs(g) <= 3.5;
        });
        const convRows = rows.filter((r) => (num(r.convergence_count, 0) >= 2));
        const surges = rows.map((r) => num(r.vol_ratio, 0)).filter((v) => v > 0).sort((a, b) => a - b);
        const maxSurge = surges.length ? surges[surges.length - 1] : 0;
        const medSurge = surges.length ? surges[Math.floor(surges.length / 2)] : 0;

        const clusters = state.liveClusters.length > 0 ? state.liveClusters : state.activeLeaderClusters;
        const topSec = clusters[0] || null;

        const setTxt = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
        setTxt('bs2-kpi-total', String(total));
        setTxt('bs2-kpi-total-sub', total > 0 ? `Avg Score ${avgScore.toFixed(1)}` : 'Strict 200-DMA filter');

        setTxt('bs2-kpi-deliv', String(delivRows.length));
        setTxt('bs2-kpi-deliv-sub', total > 0 ? 'Deliv ≥50% or ≥1.5x' : 'Awaiting surge');

        setTxt('bs2-kpi-tight', String(tightRows.length));
        setTxt('bs2-kpi-tight-sub', 'Within ±3.5% of 200D');

        setTxt('bs2-kpi-conv', String(convRows.length));
        setTxt('bs2-kpi-conv-sub', '2+ Engines (MCS/EP/MYB)');

        setTxt('bs2-kpi-surge', maxSurge > 0 ? `${maxSurge.toFixed(1)}x` : '—');
        setTxt('bs2-kpi-surge-sub', medSurge > 0 ? `Median ${medSurge.toFixed(1)}x Vol` : '20D Avg Ratio');

        setTxt('bs2-kpi-topsec', topSec ? topSec.sector : '—');
        setTxt(
            'bs2-kpi-topsec-sub',
            topSec
                ? `${topSec.count} setups • ${state.liveClusters.length > 0 ? 'Live' : 'Active Leaders'}`
                : 'Sector rotation'
        );
    }

    function getSpotlightPool() {
        // Prefer live rows; if live session has <4 rows, supplement with active historical leaders clearly tagged
        const useLeadersFallback = state.liveRaw.length < 3 && state.activeLeaderSamples.length > 0;
        const pool = useLeadersFallback
            ? [
                ...state.liveRaw.map((r) => ({ ...r, _spotSource: 'live' })),
                ...state.activeLeaderSamples
                    .filter((p) => !state.liveRaw.some((l) => cleanSym(l.symbol) === cleanSym(p.symbol)))
                    .map((p) => ({ ...p, _spotSource: 'perf' }))
              ]
            : state.liveRaw.map((r) => ({ ...r, _spotSource: 'live' }));
        return { pool, isFallback: useLeadersFallback };
    }

    function renderSpotlightRail() {
        const track = $('bs2-rail-track');
        const noteEl = $('bs2-rail-scope');
        if (!track) return;

        const { pool, isFallback } = getSpotlightPool();
        if (noteEl) {
            noteEl.textContent = isFallback
                ? `Live (${state.liveRaw.length}) + Active Leaders`
                : `Live Session (${state.liveRaw.length})`;
        }

        const deliveryList = pool
            .filter((r) => (num(r.delivery_pct, 0) >= 40) || (num(r.delivery_vol_ratio, 0) >= 1.3) || (num(r.vol_ratio ?? r.scan_surge_ratio ?? r.surge_ratio, 0) >= 4))
            .sort((a, b) => (num(b.delivery_pct, 0) - num(a.delivery_pct, 0)) || (num(b.vol_ratio ?? b.scan_surge_ratio, 0) - num(a.vol_ratio ?? a.scan_surge_ratio, 0)));

        const tightList = pool
            .filter((r) => {
                const g = num(r.current_gap_pct ?? r.dist_dma200_pct, null);
                return g !== null && Math.abs(g) <= 8;
            })
            .sort((a, b) => Math.abs(num(a.current_gap_pct ?? a.dist_dma200_pct, 99)) - Math.abs(num(b.current_gap_pct ?? b.dist_dma200_pct, 99)));

        const accumList = [...pool].sort(
            (a, b) => (num(b.final_score ?? b.accumulation_score ?? b.winner_score, 0)) - (num(a.final_score ?? a.accumulation_score ?? a.winner_score, 0))
        );

        const convList = pool
            .filter((r) => num(r.convergence_count, 0) >= 1)
            .sort((a, b) => (num(b.convergence_count, 0) - num(a.convergence_count, 0)) || (num(b.mcs_score, 0) - num(a.mcs_score, 0)));

        const setCnt = (id, n) => { const el = $(id); if (el) el.textContent = String(n); };
        setCnt('bs2-spot-cnt-delivery', deliveryList.length);
        setCnt('bs2-spot-cnt-tight', tightList.length);
        setCnt('bs2-spot-cnt-accum', accumList.length);
        setCnt('bs2-spot-cnt-converged', convList.length);

        const activeList =
            state.spotlightMode === 'delivery' ? deliveryList :
            state.spotlightMode === 'tight' ? tightList :
            state.spotlightMode === 'converged' ? convList :
            accumList;

        const slice = activeList.slice(0, 14);
        if (!slice.length) {
            track.innerHTML = `<div class="bs2-rail-empty">No setups match this spotlight filter. Adjust Scan Params or switch to Performance &amp; Scan History.</div>`;
            updateRailFade();
            return;
        }

        track.innerHTML = slice.map((item) => {
            const sym = cleanSym(item.symbol);
            const src = item._spotSource || 'live';
            const k = itemKey(item, src);
            const isSel = state.selectedKey === k;
            const score = num(item.final_score ?? item.accumulation_score ?? item.winner_score, null);
            const surge = num(item.vol_ratio ?? item.scan_surge_ratio ?? item.surge_ratio, null);
            const gap = signed200Gap(item);
            const deliv = num(item.delivery_pct, null);
            const ret = num(item.return_pct, null);

            return `<div class="bs2-spot-card ${isSel ? 'active' : ''}" data-bs2-spot-sym="${esc(sym)}" data-bs2-spot-src="${esc(src)}" data-bs2-spot-date="${esc(item.scan_date || '')}">
                <div class="bs2-spot-top">
                    <span class="bs2-spot-sym">${esc(sym)}</span>
                    <span class="bs2-spot-score">${score !== null ? score.toFixed(1) : '—'}</span>
                </div>
                <div class="bs2-spot-metrics">
                    <div class="bs2-spot-m">
                        <span class="bs2-spot-ml">Surge</span>
                        <span class="bs2-spot-mv bs2-accent">${surge !== null ? surge.toFixed(1) + 'x' : '—'}</span>
                    </div>
                    <div class="bs2-spot-m">
                        <span class="bs2-spot-ml">vs 200D</span>
                        <span class="bs2-spot-mv ${gap !== null && gap >= 0 ? 'bs2-pos' : 'bs2-neg'}">${fmtPct(gap, 1)}</span>
                    </div>
                    <div class="bs2-spot-m">
                        <span class="bs2-spot-ml">${deliv !== null ? 'Deliv' : 'Ret'}</span>
                        <span class="bs2-spot-mv ${deliv !== null ? '' : (ret !== null && ret >= 0 ? 'bs2-pos' : 'bs2-neg')}">${deliv !== null ? deliv.toFixed(0) + '%' : fmtPct(ret, 1)}</span>
                    </div>
                </div>
                <div class="bs2-spot-foot">
                    <span>${esc(sectorStr(item.sector) || 'NSE')}</span>
                    <span>${src === 'live' ? 'LIVE' : 'LEADER'}</span>
                </div>
            </div>`;
        }).join('');

        updateRailFade();
    }

    function renderSectorMap() {
        const grid = $('bs2-sector-grid');
        const sub = $('bs2-sector-sub');
        if (!grid) return;

        const useLive = state.liveClusters.length >= 2;
        const clusters = useLive ? state.liveClusters : (state.activeLeaderClusters.length ? state.activeLeaderClusters : state.liveClusters);
        if (sub) {
            sub.textContent = clusters.length
                ? `${clusters.length} sectors • ${useLive ? 'Live Session' : 'Active Leaders (90D)'}`
                : 'No sector clusters yet';
        }

        if (!clusters.length) {
            grid.innerHTML = `<div style="font-size:0.74rem;color:var(--bs-muted);">Sector accumulation clusters will populate once scan data loads.</div>`;
            return;
        }

        const activeSec = useLive ? state.liveFilters.sector : state.perfFilters.sector;
        grid.innerHTML = clusters.slice(0, 12).map((c) => {
            const isActive = activeSec === c.sector;
            const qCls = rrgToneClass(c.rrg_quadrant);
            return `<div class="bs2-sec-card ${isActive ? 'active' : ''}" data-bs2-sec="${esc(c.sector)}" data-bs2-sec-mode="${useLive ? 'live' : 'perf'}">
                <div class="bs2-sec-top">
                    <span class="bs2-sec-name" title="${esc(c.sector)}">${esc(c.sector)}</span>
                    <span class="bs2-sec-cnt">${c.count}</span>
                </div>
                <div class="bs2-sec-stats">
                    <span>Score ${num(c.avg_score, 0).toFixed(1)}</span>
                    <span>Surge ${num(c.avg_surge, 0).toFixed(1)}x</span>
                </div>
                <div class="bs2-sec-foot">
                    <span>Top: <strong style="color:var(--bs-text)">${esc(c.top_symbol || '—')}</strong></span>
                    <span class="${qCls}">${esc(c.rrg_quadrant || '—')}</span>
                </div>
            </div>`;
        }).join('');
    }

    function renderLiveTable() {
        const tbody = $('bs2-live-tbody');
        const cntEl = $('bs2-live-count');
        if (!tbody) return;

        if (cntEl) {
            cntEl.textContent = `Showing ${state.liveFiltered.length} of ${state.liveRaw.length} live 200-DMA setups`;
        }

        // Update sort indicators
        document.querySelectorAll('#view-bull-snort th[data-bs2-sort]').forEach((th) => {
            const c = th.getAttribute('data-bs2-sort');
            th.classList.toggle('bs2-sorted', c === state.liveSort.col);
            const ind = th.querySelector('.bs2-sort-ind');
            if (ind) {
                ind.textContent = c === state.liveSort.col ? (state.liveSort.dir === 'asc' ? '▲' : '▼') : '↕';
            }
        });

        if (!state.liveFiltered.length) {
            const msg = state.liveRaw.length === 0
                ? 'No NSE stocks met the strict live 200-DMA Bull Snort thresholds today. Relax Scan Params (e.g. Vol Surge 2.0x / Max Gap 8%) or review Active Leaders in Performance & Scan History.'
                : 'No live setups match your current search/sector/MA filters.';
            tbody.innerHTML = `<tr><td colspan="8" class="bs2-empty-cell">${esc(msg)}</td></tr>`;
            return;
        }

        tbody.innerHTML = state.liveFiltered.map((r) => {
            const sym = cleanSym(r.symbol);
            const k = itemKey(r, 'live');
            const isSel = state.selectedKey === k;
            const price = num(r.close ?? r.price);
            const chg = num(r.pct_change ?? r.change);
            const gap = signed200Gap(r);
            const maxGap = num(r.max_gap_6mo_pct);
            const surge = num(r.vol_ratio);
            const deliv = num(r.delivery_pct);
            const score = num(r.final_score ?? r.accumulation_score);
            const baseM = num(r.base_months);
            const volDot = r.is_blue_bar
                ? '<span class="bs2-vol-dot bs2-vol-blue" title="Pocket Pivot Volume"></span>'
                : r.is_green_bar
                ? '<span class="bs2-vol-dot bs2-vol-green" title="High Volume Surge"></span>'
                : r.is_orange_bar
                ? '<span class="bs2-vol-dot bs2-vol-orange" title="Dry Volume"></span>'
                : '';

            return `<tr class="${isSel ? 'bs2-row-selected' : ''}" data-bs2-live-sym="${esc(sym)}">
                <td>
                    <div class="bs2-sym-cell">
                        <div class="bs2-sym-row">
                            <span class="bs2-sym-name">${esc(sym)}</span>
                            ${volDot}
                            ${window.NseRisk ? window.NseRisk.renderInlineTags(sym, { maxTags: 2 }) : ''}
                        </div>
                        <span class="bs2-sym-sub">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(sym, { fallbackSector: sectorStr(r.sector) || 'NSE' }) : esc(sectorStr(r.sector) || 'NSE')}${r.mkt_cap_cr ? ' • ' + esc(fmtCr(r.mkt_cap_cr)) : ''}</span>
                    </div>
                </td>
                <td class="bs2-num">
                    <span style="color:var(--bs-text);font-weight:700;">${fmtPrice(price)}</span>
                    <span class="bs2-sub-val ${chg !== null && chg >= 0 ? 'bs2-pos' : 'bs2-neg'}">${fmtPct(chg, 2)}</span>
                </td>
                <td class="bs2-num">
                    <span class="${gap !== null && gap >= 0 ? 'bs2-pos' : (gap !== null && Math.abs(gap) <= 3.5 ? 'bs2-accent' : 'bs2-neg')}" style="font-weight:700;">${fmtPct(gap, 1)}</span>
                    <span class="bs2-sub-val">6M Low ${maxGap !== null ? '-' + maxGap.toFixed(1) + '%' : '—'}</span>
                </td>
                <td class="bs2-num">
                    <span class="bs2-accent" style="font-weight:700;">${fmtMult(surge)}</span>
                    <span class="bs2-sub-val">Deliv ${deliv !== null ? deliv.toFixed(0) + '%' : '—'}${deliv !== null && deliv >= 85 ? ' ⚡' : ''}</span>
                </td>
                <td class="bs2-num">
                    <span class="bs2-pos" style="font-weight:700;">${score !== null ? score.toFixed(1) : '—'}</span>
                    <span class="bs2-sub-val">${baseM !== null ? baseM.toFixed(1) + 'm Base' : '—'}</span>
                </td>
                <td>
                    <span class="${maToneClass(r.ma_structure)}" style="font-weight:700;font-size:0.73rem;">${esc(maShortLabel(r.ma_structure))}</span>
                    <span class="bs2-sub-val">${esc(r.weekly_stage || (r.rs_change_126d != null ? 'RS ' + fmtPct(r.rs_change_126d, 0) : '—'))}</span>
                </td>
                <td class="bs2-ctr">${render50DSparkline(r.history_50d)}</td>
                <td>${renderCrossSignalsInline(r)}</td>
            </tr>`;
        }).join('');
    }

    // ── Performance & Scan History Data Flow ───────────────────────────────
    function buildPerfQueryParams() {
        const f = state.perfFilters;
        const qs = new URLSearchParams();
        if (f.preset && f.preset !== 'all') qs.set('preset', f.preset);
        if (f.search && f.search.trim()) qs.set('search', f.search.trim());
        if (f.month && f.month !== 'ALL') qs.set('month', f.month);
        if (f.date && f.date !== 'ALL') qs.set('date', f.date);
        if (f.sector && f.sector !== 'ALL') qs.set('sector', f.sector);
        if (f.status && f.status !== 'ALL') qs.set('status', f.status);
        if (f.ma_structure && f.ma_structure !== 'ALL') qs.set('ma_structure', f.ma_structure);
        if (f.dist_200_filter && f.dist_200_filter !== 'ALL') qs.set('dist_200_filter', f.dist_200_filter);
        if (f.min_base_months) qs.set('min_base_months', f.min_base_months);
        if (f.min_surge) qs.set('min_surge', f.min_surge);
        if (f.price_high && f.price_high !== 'ALL') qs.set('price_high', f.price_high);
        if (f.min_max_gain) qs.set('min_max_gain', f.min_max_gain);
        if (f.min_ret_1w) qs.set('min_ret_1w', f.min_ret_1w);
        if (f.min_ret_1m) qs.set('min_ret_1m', f.min_ret_1m);
        if (f.min_ret_3m) qs.set('min_ret_3m', f.min_ret_3m);
        if (f.min_alpha) qs.set('min_alpha', f.min_alpha);
        if (f.max_drawdown) qs.set('max_drawdown', f.max_drawdown);
        if (f.mcap_tier && f.mcap_tier !== 'ALL') qs.set('mcap_tier', f.mcap_tier);
        if (f.min_turnover) qs.set('min_turnover', f.min_turnover);
        if (f.base_bucket && f.base_bucket !== 'ALL') qs.set('base_bucket', f.base_bucket);
        if (f.surge_bucket && f.surge_bucket !== 'ALL') qs.set('surge_bucket', f.surge_bucket);
        if (f.exclude_sme) qs.set('exclude_sme', 'true');
        if (f.unique_symbols) qs.set('unique_symbols', 'true');
        if (Array.isArray(f.volume_alerts) && f.volume_alerts.length > 0) {
            qs.set('volume_alerts', f.volume_alerts.join(','));
        }
        return qs;
    }

    async function loadPerformanceAll() {
        state.perfLoading = true;
        const tbody = $('bs2-pf-tbody');
        if (tbody && !state.perfPicks.length) {
            tbody.innerHTML = `<tr><td colspan="9" class="bs2-empty-cell">Loading tracked Bull Snort performance &amp; scan history...</td></tr>`;
        }

        try {
            const qs = buildPerfQueryParams();
            const [sumRes, picksRes, edgeRes] = await Promise.all([
                fetch('/api/v1/bull_snort/performance/summary').then((r) => r.json()),
                fetch(`/api/v1/bull_snort/performance/picks?${qs.toString()}`).then((r) => r.json()),
                fetch(`/api/v1/bull_snort/performance/edge?${qs.toString()}`).then((r) => r.json())
            ]);

            if (sumRes && sumRes.success && sumRes.data) {
                state.perfSummary = sumRes.data;
                populatePerfDropdowns();
                renderPerfKPIs();
            }

            if (picksRes && picksRes.success) {
                state.perfPicks = Array.isArray(picksRes.data) ? picksRes.data : [];
                state.perfClusters = Array.isArray(picksRes.sector_clusters) ? picksRes.sector_clusters : [];
                state.perfDisplayLimit = 60;
                sortAndRenderPerfTable();
            }

            if (edgeRes && edgeRes.success && edgeRes.data) {
                state.perfEdge = edgeRes.data;
                renderFactorEdge();
            }

            state.perfLoaded = true;
            updateHeaderMeta();
            renderPerfActiveChips();

            if (state.activeTab === 'performance' && state.perfPicks.length > 0) {
                const keep = state.selectedItem && state.selectedSource === 'perf'
                    ? state.perfPicks.find((p) => itemKey(p, 'perf') === state.selectedKey)
                    : null;
                selectItem(keep || state.perfPicks[0], 'perf', false);
            }
        } catch (err) {
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="9" class="bs2-empty-cell bs2-neg">Failed to load performance history: ${esc(err.message || err)}</td></tr>`;
            }
        } finally {
            state.perfLoading = false;
        }
    }

    async function loadPerformancePicksAndEdge() {
        state.perfLoading = true;
        try {
            const qs = buildPerfQueryParams();
            const [picksRes, edgeRes] = await Promise.all([
                fetch(`/api/v1/bull_snort/performance/picks?${qs.toString()}`).then((r) => r.json()),
                fetch(`/api/v1/bull_snort/performance/edge?${qs.toString()}`).then((r) => r.json())
            ]);
            if (picksRes && picksRes.success) {
                state.perfPicks = Array.isArray(picksRes.data) ? picksRes.data : [];
                state.perfDisplayLimit = 60;
                sortAndRenderPerfTable();
                renderPerfKPIs();
            }
            if (edgeRes && edgeRes.success && edgeRes.data) {
                state.perfEdge = edgeRes.data;
                renderFactorEdge();
            }
            renderPerfActiveChips();
            if (state.activeTab === 'performance' && state.perfPicks.length > 0) {
                const keep = state.perfPicks.find((p) => itemKey(p, 'perf') === state.selectedKey);
                if (!keep) selectItem(state.perfPicks[0], 'perf', false);
            }
        } catch (err) {
            showToast('Performance filter error: ' + (err.message || err));
        } finally {
            state.perfLoading = false;
        }
    }

    function populatePerfDropdowns() {
        const s = state.perfSummary;
        if (!s) return;

        const mSel = $('bs2-pf-month');
        if (mSel && Array.isArray(s.months)) {
            const cur = state.perfFilters.month;
            const monthItems = s.months
                .map((m) => {
                    if (typeof m === 'string') return { value: m, label: m };
                    if (m && typeof m === 'object' && m.month) {
                        const cnt = m.count != null ? ` (${m.count})` : '';
                        return { value: String(m.month), label: `${m.label || m.month}${cnt}` };
                    }
                    return null;
                })
                .filter(Boolean);
            mSel.innerHTML = `<option value="ALL">All Months</option>` +
                monthItems.map((m) => `<option value="${esc(m.value)}">${esc(m.label)}</option>`).join('');
            const validMonths = monthItems.map((m) => m.value);
            mSel.value = validMonths.includes(cur) ? cur : 'ALL';
        }

        const dSel = $('bs2-pf-date');
        if (dSel && Array.isArray(s.dates)) {
            const cur = state.perfFilters.date;
            const dateItems = s.dates
                .slice(0, 90)
                .map((d) => {
                    if (typeof d === 'string') return { value: d, label: d };
                    if (d && typeof d === 'object' && d.scan_date) {
                        const cnt = d.total_candidates != null ? ` (${d.total_candidates})` : '';
                        return { value: String(d.scan_date), label: `${d.scan_date}${cnt}` };
                    }
                    return null;
                })
                .filter(Boolean);
            dSel.innerHTML = `<option value="ALL">All Scan Dates</option>` +
                dateItems.map((d) => `<option value="${esc(d.value)}">${esc(d.label)}</option>`).join('');
            const validDates = dateItems.map((d) => d.value);
            dSel.value = validDates.includes(cur) ? cur : 'ALL';
        }

        const secSel = $('bs2-pf-sector');
        if (secSel && Array.isArray(s.sectorPerformance)) {
            const cur = state.perfFilters.sector;
            const secs = Array.from(new Set(
                s.sectorPerformance.map((x) => sectorStr(x?.sector)).filter(Boolean)
            )).sort();
            secSel.innerHTML = `<option value="ALL">All Sectors (${secs.length})</option>` +
                secs.map((sec) => `<option value="${esc(sec)}">${esc(sec)}</option>`).join('');
            secSel.value = secs.includes(cur) ? cur : 'ALL';
        }
    }

    function isPerfCohortFiltered() {
        const f = state.perfFilters;
        return Boolean(
            (f.preset && f.preset !== 'all') ||
            (f.search && f.search.trim()) ||
            f.month !== 'ALL' || f.date !== 'ALL' || f.sector !== 'ALL' ||
            f.status !== 'ALL' || f.ma_structure !== 'ALL' || f.dist_200_filter !== 'ALL' ||
            f.price_high !== 'ALL' || f.mcap_tier !== 'ALL' ||
            f.base_bucket !== 'ALL' || f.surge_bucket !== 'ALL' ||
            f.min_base_months || f.min_surge || f.min_max_gain ||
            f.min_ret_1w || f.min_ret_1m || f.min_ret_3m ||
            f.min_alpha || f.max_drawdown || f.min_turnover ||
            (Array.isArray(f.volume_alerts) && f.volume_alerts.length > 0)
        );
    }

    function renderPerfKPIs() {
        const s = state.perfSummary;
        const setTxt = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };

        const filtered = isPerfCohortFiltered();
        const rows = state.perfPicks;
        if (filtered && Array.isArray(rows) && rows.length > 0) {
            const n = rows.length;
            const wins = rows.filter((p) => num(p.return_pct, 0) > 0).length;
            const leaders = rows.filter((p) => Boolean(p.is_active_leader)).length;
            const wr = (wins / n) * 100;
            const avgRet = rows.reduce((a, p) => a + num(p.return_pct, 0), 0) / n;
            const avgGain = rows.reduce((a, p) => a + num(p.max_gain_pct, 0), 0) / n;
            const avgAlpha = rows.reduce((a, p) => a + num(p.alpha_pct, 0), 0) / n;
            const avgDd = rows.reduce((a, p) => a + num(p.max_drawdown_pct, 0), 0) / n;
            const best = rows.reduce((b, p) => (!b || num(p.max_gain_pct, -999) > num(b.max_gain_pct, -999) ? p : b), null);

            setTxt('bs2-pf-kpi-total', String(n));
            setTxt('bs2-pf-kpi-total-sub', `${leaders} Active Leaders • Filtered Cohort`);

            setTxt('bs2-pf-kpi-win', `${wr.toFixed(1)}%`);
            const wrEl = $('bs2-pf-kpi-win');
            if (wrEl) wrEl.className = `bs2-kpi-val ${wr >= 45 ? 'pos' : 'accent'}`;
            setTxt('bs2-pf-kpi-win-sub', `Cohort Avg ${fmtPct(avgRet, 1)}`);

            setTxt('bs2-pf-kpi-gain', fmtPct(avgGain, 1));
            setTxt('bs2-pf-kpi-gain-sub', best ? `Top: ${best.symbol} (${fmtPct(best.max_gain_pct ?? best.return_pct, 0)})` : 'Peak Forward Run');

            setTxt('bs2-pf-kpi-alpha', fmtPct(avgAlpha, 1));
            const aEl = $('bs2-pf-kpi-alpha');
            if (aEl) aEl.className = `bs2-kpi-val ${avgAlpha >= 0 ? 'pos' : 'neg'}`;
            setTxt('bs2-pf-kpi-alpha-sub', `Avg Max DD ${fmtPct(avgDd, 1, false)}`);
            return;
        }

        if (!s) return;
        setTxt('bs2-pf-kpi-total', String(s.totalPicks ?? 0));
        setTxt('bs2-pf-kpi-total-sub', `${s.activeLeadersCount ?? 0} Active Leaders • ${s.totalSnapshots ?? 0} days`);

        const wr = num(s.winRate, 0);
        setTxt('bs2-pf-kpi-win', `${wr.toFixed(1)}%`);
        const wrEl = $('bs2-pf-kpi-win');
        if (wrEl) wrEl.className = `bs2-kpi-val ${wr >= 45 ? 'pos' : 'accent'}`;
        setTxt('bs2-pf-kpi-win-sub', `Avg Return ${fmtPct(s.avgReturn, 1)}`);

        setTxt('bs2-pf-kpi-gain', fmtPct(s.avgMaxGain, 1));
        const bp = s.bestPerformer;
        setTxt('bs2-pf-kpi-gain-sub', bp ? `Top: ${bp.symbol} (${fmtPct(bp.max_gain_pct ?? bp.return_pct, 0)})` : 'Peak Forward Run');

        const alpha = num(s.avgAlpha, 0);
        setTxt('bs2-pf-kpi-alpha', fmtPct(alpha, 1));
        const aEl = $('bs2-pf-kpi-alpha');
        if (aEl) aEl.className = `bs2-kpi-val ${alpha >= 0 ? 'pos' : 'neg'}`;
        setTxt('bs2-pf-kpi-alpha-sub', `Avg Max DD ${fmtPct(s.avgMaxDrawdown, 1, false)}`);
    }

    function renderFactorEdge() {
        const grid = $('bs2-edge-grid');
        const sub = $('bs2-edge-sub');
        if (!grid) return;
        const e = state.perfEdge;
        if (!e) {
            grid.innerHTML = `<div style="font-size:0.74rem;color:var(--bs-muted);">Loading factor edge analytics...</div>`;
            return;
        }
        if (sub) sub.textContent = `Sample N=${e.sample_size ?? state.perfPicks.length} • Click any cohort to cross-filter`;

        const buckets = Array.isArray(e[state.perfEdgeDim]) ? e[state.perfEdgeDim] : [];
        if (!buckets.length) {
            grid.innerHTML = `<div style="font-size:0.74rem;color:var(--bs-muted);">No cohorts in current filter scope.</div>`;
            return;
        }

        grid.innerHTML = buckets.slice(0, 12).map((b) => {
            const fk = b.filter_key;
            const fv = b.filter_value;
            const isActive = fk && fv && (
                (fk === 'volume_alerts' && state.perfFilters.volume_alerts.includes(fv)) ||
                (fk !== 'volume_alerts' && String(state.perfFilters[fk] || '') === String(fv))
            );
            const wr = num(b.win_rate_pct, 0);
            const avgRet = num(b.avg_return_pct, 0);
            const avgMax = num(b.avg_max_gain_pct, 0);
            const bag = num(b.bagger_rate_pct, 0);

            return `<div class="bs2-edge-card ${isActive ? 'active' : ''}" data-bs2-edge-key="${esc(fk || '')}" data-bs2-edge-val="${esc(fv || '')}">
                <div class="bs2-edge-head">
                    <span class="bs2-edge-label" title="${esc(b.label)}">${esc(b.label)}</span>
                    <span class="bs2-edge-n">N=${b.count}</span>
                </div>
                <div class="bs2-edge-bar-track">
                    <div class="bs2-edge-bar-fill" style="width:${Math.max(4, Math.min(100, wr))}%"></div>
                </div>
                <div class="bs2-edge-stats">
                    <span>WR <strong style="color:var(--bs-text)">${wr.toFixed(0)}%</strong></span>
                    <span class="${avgRet >= 0 ? 'bs2-pos' : 'bs2-neg'}">${fmtPct(avgRet, 1)}</span>
                    <span class="bs2-accent">Peak ${fmtPct(avgMax, 0)}</span>
                    <span>20%+ ${bag.toFixed(0)}%</span>
                </div>
            </div>`;
        }).join('');
    }

    function renderPerfActiveChips() {
        const wrap = $('bs2-pf-active-chips');
        if (!wrap) return;
        const f = state.perfFilters;
        const chips = [];
        const add = (key, label) => chips.push({ key, label });

        const PRESET_LABELS = {
            swing_watch_next_days: 'Next 1–10D Watch',
            active_leaders: 'Active Leaders',
            dry_pullbacks: 'Dry Pullbacks',
            ppv_1m_breakout: '1M High & PPV',
            deep_base_surge: 'Deep Base + 5x',
            baggers: '20%+ Baggers'
        };
        if (f.preset && f.preset !== 'all') add('preset', `Preset: ${PRESET_LABELS[f.preset] || f.preset.replace(/_/g, ' ')}`);
        if (f.month !== 'ALL') add('month', `Month: ${f.month}`);
        if (f.date !== 'ALL') add('date', `Date: ${f.date}`);
        if (f.sector !== 'ALL') add('sector', `Sector: ${f.sector}`);
        if (f.status !== 'ALL') add('status', `Status: ${f.status}`);
        if (f.ma_structure !== 'ALL') add('ma_structure', `MA: ${maShortLabel(f.ma_structure)}`);
        if (f.dist_200_filter !== 'ALL') add('dist_200_filter', `200D: ${f.dist_200_filter}`);
        if (f.base_bucket !== 'ALL') add('base_bucket', `Base: ${f.base_bucket}`);
        if (f.surge_bucket !== 'ALL') add('surge_bucket', `Surge: ${f.surge_bucket}`);
        if (f.mcap_tier !== 'ALL') add('mcap_tier', `MCap: ${f.mcap_tier}`);
        if (f.price_high !== 'ALL') add('price_high', `High: ${f.price_high}`);
        if (f.min_base_months) add('min_base_months', `Base ≥${f.min_base_months}m`);
        if (f.min_surge) add('min_surge', `Surge ≥${f.min_surge}x`);
        if (f.min_max_gain) add('min_max_gain', `Peak ≥${f.min_max_gain}%`);
        if (f.min_ret_1w) add('min_ret_1w', `1W ≥${f.min_ret_1w}%`);
        if (f.min_ret_1m) add('min_ret_1m', `1M ≥${f.min_ret_1m}%`);
        if (f.min_ret_3m) add('min_ret_3m', `3M ≥${f.min_ret_3m}%`);
        if (f.min_alpha) add('min_alpha', `Alpha ≥${f.min_alpha}%`);
        if (f.max_drawdown) add('max_drawdown', `Max DD ≤${f.max_drawdown}%`);
        if (f.min_turnover) add('min_turnover', `Turnover ≥₹${f.min_turnover}Cr`);
        if (f.volume_alerts.length) add('volume_alerts', `Vol: ${f.volume_alerts.join(',')}`);

        if (!chips.length) {
            wrap.classList.add('bs2-hidden');
            wrap.innerHTML = '';
            return;
        }
        wrap.classList.remove('bs2-hidden');
        wrap.innerHTML = chips.map((c) =>
            `<span class="bs2-filter-chip">${esc(c.label)} <button type="button" data-bs2-clear-chip="${esc(c.key)}" aria-label="Remove filter">×</button></span>`
        ).join('');
    }

    function sortAndRenderPerfTable() {
        const tbody = $('bs2-pf-tbody');
        const cntEl = $('bs2-pf-count');
        const loadMoreWrap = $('bs2-pf-load-more-wrap');
        if (!tbody) return;

        const { col, dir } = state.perfSort;
        const mult = dir === 'asc' ? 1 : -1;
        const rows = [...state.perfPicks].sort((a, b) => {
            if (col === 'scan_date' || col === 'symbol' || col === 'ma_structure') {
                return String(a[col] || '').localeCompare(String(b[col] || '')) * mult;
            }
            const va = num(a[col], -999999);
            const vb = num(b[col], -999999);
            return (va - vb) * mult;
        });
        state.perfPicks = rows;

        document.querySelectorAll('#view-bull-snort th[data-bs2-pfsort]').forEach((th) => {
            const c = th.getAttribute('data-bs2-pfsort');
            th.classList.toggle('bs2-sorted', c === col);
            const ind = th.querySelector('.bs2-sort-ind');
            if (ind) ind.textContent = c === col ? (dir === 'asc' ? '▲' : '▼') : '↕';
        });

        const visible = rows.slice(0, state.perfDisplayLimit);
        if (cntEl) {
            cntEl.textContent = `Showing ${visible.length} of ${rows.length} tracked Bull Snort signals`;
        }

        if (loadMoreWrap) {
            loadMoreWrap.classList.toggle('bs2-hidden', visible.length >= rows.length);
            const btn = $('bs2-pf-load-more');
            if (btn) btn.textContent = `Show More (${rows.length - visible.length} remaining)`;
        }

        if (!visible.length) {
            tbody.innerHTML = `<tr><td colspan="9" class="bs2-empty-cell">No tracked Bull Snort signals match the selected filters. Click Reset to view all history.</td></tr>`;
            return;
        }

        tbody.innerHTML = visible.map((p) => {
            const sym = cleanSym(p.symbol);
            const k = itemKey(p, 'perf');
            const isSel = state.selectedKey === k;
            const ret = num(p.return_pct);
            const peak = num(p.max_gain_pct);
            const dd = num(p.max_drawdown_pct);
            const alpha = num(p.alpha_pct);
            const surge = num(p.scan_surge_ratio ?? p.surge_ratio ?? p.rvol);
            const baseM = num(p.base_months);
            const volDot = p.is_blue_bar
                ? '<span class="bs2-vol-dot bs2-vol-blue" title="Pocket Pivot"></span>'
                : p.is_green_bar
                ? '<span class="bs2-vol-dot bs2-vol-green" title="Volume Surge"></span>'
                : p.is_orange_bar
                ? '<span class="bs2-vol-dot bs2-vol-orange" title="Dry Volume"></span>'
                : '';

            return `<tr class="${isSel ? 'bs2-row-selected' : ''}" data-bs2-perf-key="${esc(k)}">
                <td class="bs2-num" style="text-align:left;color:var(--bs-muted);font-size:0.72rem;">${esc(p.scan_date || '—')}</td>
                <td>
                    <div class="bs2-sym-cell">
                        <div class="bs2-sym-row">
                            <span class="bs2-sym-name">${esc(sym)}</span>
                            ${volDot}
                        </div>
                        <span class="bs2-sym-sub">${esc(sectorStr(p.sector) || 'NSE')}${p.mcap_tier ? ' • ' + esc(p.mcap_tier) : ''}</span>
                    </div>
                </td>
                <td class="bs2-num">
                    <span style="color:var(--bs-text);font-weight:700;">${fmtPrice(p.current_price)}</span>
                    <span class="bs2-sub-val">Entry ${fmtPrice(p.entry_price)}</span>
                </td>
                <td class="bs2-num">
                    <span class="${ret !== null && ret >= 0 ? 'bs2-pos' : 'bs2-neg'}" style="font-weight:700;">${fmtPct(ret, 1)}</span>
                    <span class="bs2-sub-val">1M ${fmtPct(p.ret_1m, 1)}</span>
                </td>
                <td class="bs2-num">
                    <span class="bs2-pos" style="font-weight:700;">${fmtPct(peak, 1)}</span>
                    <span class="bs2-sub-val bs2-neg">DD ${fmtPct(dd, 1, false)}</span>
                </td>
                <td class="bs2-num">
                    <span class="${alpha !== null && alpha >= 0 ? 'bs2-pos' : 'bs2-neg'}" style="font-weight:700;">${fmtPct(alpha, 1)}</span>
                    <span class="bs2-sub-val">200D ${fmtPct(p.dist_dma200_pct, 1)}</span>
                </td>
                <td class="bs2-num">
                    <span class="bs2-accent" style="font-weight:700;">${fmtMult(surge)}</span>
                    <span class="bs2-sub-val">${num(p.delivery_pct) !== null ? `Deliv ${num(p.delivery_pct).toFixed(0)}%${num(p.delivery_pct) >= 85 ? ' ⚡' : ''}` : (baseM !== null ? baseM.toFixed(1) + 'm Base' : '—')}</span>
                </td>
                <td>
                    <span class="${maToneClass(p.ma_structure)}" style="font-weight:700;font-size:0.72rem;">${esc(maShortLabel(p.ma_structure))}</span>
                    <span class="bs2-sub-val">${esc(p.is_active_leader ? 'ACTIVE LEADER' : (p.status || 'TRACKED'))}</span>
                </td>
                <td>${renderCrossSignalsInline(p)}</td>
            </tr>`;
        }).join('');
    }

    // ── Shared Docked Accumulation Inspector ───────────────────────────────
    function selectItem(item, source, openDrawerOnMobile = true) {
        if (!item) return;
        state.selectedItem = item;
        state.selectedSource = source === 'perf' ? 'perf' : 'live';
        state.selectedKey = itemKey(item, state.selectedSource);

        // Initialize 1R sizer defaults for newly selected stock
        const entry = num(item.close ?? item.current_price ?? item.price ?? item.entry_price, 0);
        state.sizer.entry = entry ? Number(entry.toFixed(2)) : 0;
        applyStopAnchor(state.sizer.anchor, false);

        // Highlight active row across active table & spotlight rail
        document.querySelectorAll('#view-bull-snort tbody tr.bs2-row-selected').forEach((tr) => tr.classList.remove('bs2-row-selected'));
        if (state.selectedSource === 'live') {
            const tr = document.querySelector(`#bs2-live-tbody tr[data-bs2-live-sym="${CSS.escape(cleanSym(item.symbol))}"]`);
            if (tr) tr.classList.add('bs2-row-selected');
        } else {
            const tr = document.querySelector(`#bs2-pf-tbody tr[data-bs2-perf-key="${CSS.escape(state.selectedKey)}"]`);
            if (tr) tr.classList.add('bs2-row-selected');
        }
        document.querySelectorAll('#bs2-rail-track .bs2-spot-card').forEach((card) => {
            const match = card.getAttribute('data-bs2-spot-sym') === cleanSym(item.symbol) &&
                card.getAttribute('data-bs2-spot-src') === state.selectedSource;
            card.classList.toggle('active', match);
        });

        removeInlineAlertBar();
        renderInspectorHeader();
        renderInspectorBody();

        if (openDrawerOnMobile && window.innerWidth < 1280) {
            toggleInspectorDrawer(true);
        }
    }

    function toggleInspectorDrawer(open) {
        const insp = $('bs2-inspector');
        const bd = $('bs2-insp-backdrop');
        if (insp) insp.classList.toggle('bs2-drawer-open', open);
        if (bd) bd.classList.toggle('bs2-drawer-open', open);
    }

    function stepSelection(delta) {
        const list = state.activeTab === 'performance' ? state.perfPicks : state.liveFiltered;
        const src = state.activeTab === 'performance' ? 'perf' : 'live';
        if (!list.length) return;

        let idx = list.findIndex((it) => itemKey(it, src) === state.selectedKey);
        if (idx < 0) idx = 0;
        else idx = Math.max(0, Math.min(list.length - 1, idx + delta));

        selectItem(list[idx], src, false);
        const selRow = document.querySelector(`#view-bull-snort #${src === 'live' ? 'bs2-live-tbody' : 'bs2-pf-tbody'} tr.bs2-row-selected`);
        if (selRow && selRow.scrollIntoView) {
            selRow.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    }

    function applyStopAnchor(anchor, rerender = true) {
        state.sizer.anchor = anchor;
        const it = state.selectedItem;
        if (!it) return;
        const entry = num(state.sizer.entry || it.close || it.current_price || it.price, 0);
        const dma200 = num(it.dma200 ?? it.dma_200 ?? it.sma_200, null);
        const ema21 = num(it.ema_21, null);
        const sma50 = num(it.sma_50, null);

        let stop = entry * 0.94;
        if (anchor === 'dma200') {
            stop = dma200 && dma200 < entry ? dma200 * 0.98 : entry * 0.93;
        } else if (anchor === 'ema21') {
            stop = ema21 && ema21 < entry ? ema21 * 0.99 : entry * 0.95;
        } else if (anchor === 'sma50') {
            stop = sma50 && sma50 < entry ? sma50 * 0.985 : entry * 0.92;
        } else if (anchor === 'custom') {
            if (rerender) return;
            stop = state.sizer.stop || entry * 0.94;
        }
        state.sizer.stop = Number(Math.max(0.05, stop).toFixed(2));
        if (rerender) updateSizerOutputsOnly();
    }

    function renderInspectorHeader() {
        const it = state.selectedItem;
        const symEl = $('bs2-insp-sym');
        const metaEl = $('bs2-insp-meta');
        const priceEl = $('bs2-insp-price');
        const chgEl = $('bs2-insp-chg');
        const srcEl = $('bs2-insp-source');
        const watchBtn = $('bs2-foot-watch');

        if (!it) {
            if (symEl) symEl.textContent = 'Select a Setup';
            if (metaEl) metaEl.textContent = 'Click any row or press J / K to inspect';
            if (priceEl) priceEl.textContent = '—';
            if (chgEl) chgEl.textContent = '';
            if (srcEl) srcEl.textContent = 'READY';
            return;
        }

        const sym = cleanSym(it.symbol);
        const ltp = num(it.close ?? it.current_price ?? it.price);
        const chg = state.selectedSource === 'live'
            ? num(it.pct_change ?? it.change)
            : num(it.return_pct);
        const mcap = num(it.mkt_cap_cr ?? it.market_cap_cr);

        if (symEl) symEl.textContent = sym;
        if (metaEl) {
            const sec = sectorStr(it.sector) || 'NSE';
            const subParts = [sec];
            if (mcap) subParts.push(fmtCr(mcap));
            if (it.ma_structure) subParts.push(maShortLabel(it.ma_structure));
            metaEl.textContent = subParts.join(' • ');
        }
        if (priceEl) priceEl.textContent = fmtPrice(ltp);
        if (chgEl) {
            chgEl.textContent = chg !== null ? fmtPct(chg, 2) : '';
            chgEl.className = `bs2-insp-chg ${chg !== null && chg >= 0 ? 'bs2-pos' : 'bs2-neg'}`;
        }
        if (srcEl) {
            srcEl.textContent = state.selectedSource === 'live'
                ? 'LIVE ACCUMULATION'
                : `SIGNAL • ${it.scan_date || 'HISTORY'}`;
        }
        if (watchBtn) {
            const watched = typeof window.isInWatchlist === 'function'
                ? window.isInWatchlist(sym)
                : Boolean(it.in_watchlist);
            it.in_watchlist = watched;
            watchBtn.textContent = watched ? 'Watching' : '+ Watch';
            watchBtn.classList.toggle('bs2-foot-primary', !watched);
        }
    }

    function renderInspectorBody() {
        const body = $('bs2-insp-body');
        if (!body) return;

        const it = state.selectedItem;
        if (!it) {
            body.innerHTML = `<div class="bs2-insp-empty">Select any stock in Live Scanner or Performance &amp; Scan History to inspect its 200-DMA daily structure, 1R position sizing, delivery footprints, and cross-engine convergence.</div>`;
            return;
        }

        document.querySelectorAll('#view-bull-snort .bs2-insp-tab').forEach((btn) => {
            btn.classList.toggle('active', btn.getAttribute('data-bs2-insp-tab') === state.inspectorTab);
        });

        if (state.inspectorTab === 'chart') {
            renderInspectorChartAndSizer(body, it);
        } else {
            renderInspectorSignals(body, it);
        }
    }

    function renderInspectorChartAndSizer(body, it) {
        const sym = cleanSym(it.symbol);
        const dma200 = num(it.dma200 ?? it.dma_200 ?? it.sma_200);
        const ema21 = num(it.ema_21);
        const sma50 = num(it.sma_50);
        const currGap = signed200Gap(it);
        const maxGap = num(it.max_gap_6mo_pct);

        // Compression progress: how much of the 6M peak gap has compressed toward 200-DMA
        let compPct = 0;
        if (maxGap !== null && maxGap > 0 && currGap !== null) {
            compPct = Math.max(5, Math.min(100, ((maxGap - Math.abs(currGap)) / maxGap) * 100));
        } else if (currGap !== null) {
            compPct = Math.max(8, Math.min(100, 100 - Math.abs(currGap) * 5));
        }

        body.innerHTML = `
            <div class="bs2-insp-sec">
                <div class="bs2-insp-sec-head">
                    <span class="bs2-insp-sec-title">200-DMA Daily Structure &amp; Volume</span>
                    <div class="bs2-chart-ranges">
                        <button type="button" class="bs2-range-btn ${state.chartRange === '6m' ? 'active' : ''}" data-bs2-range="6m">6M</button>
                        <button type="button" class="bs2-range-btn ${state.chartRange === '1y' ? 'active' : ''}" data-bs2-range="1y">1Y</button>
                    </div>
                </div>
                <div class="bs2-chart-box">
                    <div class="bs2-chart-legend">
                        <span><strong style="color:var(--text-institutional-primary)">—</strong> Price</span>
                        <span><strong style="color:#f59e0b">--</strong> 200D</span>
                        <span><strong style="color:#38bdf8">—</strong> 50S</span>
                        <span><strong style="color:#34d399">—</strong> 21E</span>
                        <span><strong style="color:#60a5fa">▮</strong> Surge Vol</span>
                    </div>
                    <div id="bs2-chart-canvas" style="min-height:142px;display:flex;align-items:center;justify-content:center;color:var(--bs-muted);font-size:0.72rem;">Loading 200-DMA daily candles...</div>
                    <div id="bs2-chart-hover" class="bs2-chart-hover">Hover chart for daily OHLCV &amp; 200-DMA readout</div>
                </div>
            </div>

            <div class="bs2-insp-sec">
                <div class="bs2-insp-sec-head">
                    <span class="bs2-insp-sec-title">200-DMA Compression &amp; MA Stack</span>
                    <span style="font-family:var(--bs-font-mono);font-size:0.68rem;color:var(--bs-accent);">${esc(maShortLabel(it.ma_structure))}</span>
                </div>
                <div class="bs2-gauge-bar" title="200-DMA base tightness">
                    <div class="bs2-gauge-fill" style="width:${compPct.toFixed(0)}%"></div>
                </div>
                <div class="bs2-kv-grid bs2-kv-grid-3">
                    <div class="bs2-kv-cell">
                        <span class="bs2-kv-k">200-DMA</span>
                        <span class="bs2-kv-v">${fmtPrice(dma200)}</span>
                    </div>
                    <div class="bs2-kv-cell">
                        <span class="bs2-kv-k">vs 200-DMA</span>
                        <span class="bs2-kv-v ${currGap !== null && currGap >= 0 ? 'bs2-pos' : 'bs2-neg'}">${fmtPct(currGap, 1)}</span>
                    </div>
                    <div class="bs2-kv-cell">
                        <span class="bs2-kv-k">6M Max Drawdown</span>
                        <span class="bs2-kv-v">${maxGap !== null ? '-' + maxGap.toFixed(1) + '%' : '—'}</span>
                    </div>
                    <div class="bs2-kv-cell">
                        <span class="bs2-kv-k">21 EMA</span>
                        <span class="bs2-kv-v">${fmtPrice(ema21)}</span>
                    </div>
                    <div class="bs2-kv-cell">
                        <span class="bs2-kv-k">50 SMA</span>
                        <span class="bs2-kv-v">${fmtPrice(sma50)}</span>
                    </div>
                    <div class="bs2-kv-cell">
                        <span class="bs2-kv-k">Base Length</span>
                        <span class="bs2-kv-v">${num(it.base_months) !== null ? num(it.base_months).toFixed(1) + 'm' : '—'}</span>
                    </div>
                </div>
            </div>

            <div class="bs2-insp-sec">
                <div class="bs2-insp-sec-head">
                    <span class="bs2-insp-sec-title">1R Institutional Position Sizer</span>
                    <span style="font-family:var(--bs-font-mono);font-size:0.66rem;color:var(--bs-muted);">Risk-Normalized</span>
                </div>
                <div class="bs2-anchor-row">
                    <button type="button" class="bs2-anchor-btn ${state.sizer.anchor === 'dma200' ? 'active' : ''}" data-bs2-anchor="dma200">200D -2%</button>
                    <button type="button" class="bs2-anchor-btn ${state.sizer.anchor === 'ema21' ? 'active' : ''}" data-bs2-anchor="ema21">21E / -5%</button>
                    <button type="button" class="bs2-anchor-btn ${state.sizer.anchor === 'sma50' ? 'active' : ''}" data-bs2-anchor="sma50">50S / -8%</button>
                    <button type="button" class="bs2-anchor-btn ${state.sizer.anchor === 'custom' ? 'active' : ''}" data-bs2-anchor="custom">Custom</button>
                </div>
                <div class="bs2-sizer-inputs">
                    <div class="bs2-field">
                        <label for="bs2-sz-risk">1R Risk (₹)</label>
                        <input id="bs2-sz-risk" type="number" min="500" step="500" value="${esc(state.sizer.riskBudget)}">
                    </div>
                    <div class="bs2-field">
                        <label for="bs2-sz-entry">Entry (₹)</label>
                        <input id="bs2-sz-entry" type="number" step="0.05" value="${esc(state.sizer.entry)}">
                    </div>
                    <div class="bs2-field">
                        <label for="bs2-sz-stop">Stop (₹)</label>
                        <input id="bs2-sz-stop" type="number" step="0.05" value="${esc(state.sizer.stop)}">
                    </div>
                </div>
                <div id="bs2-sizer-out" class="bs2-sizer-outputs"></div>
            </div>
        `;

        updateSizerOutputsOnly();
        loadAndDrawDailyChart(sym);
    }

    function updateSizerOutputsOnly() {
        const out = $('bs2-sizer-out');
        const stopInput = $('bs2-sz-stop');
        if (stopInput && document.activeElement !== stopInput) {
            stopInput.value = state.sizer.stop;
        }
        document.querySelectorAll('#view-bull-snort .bs2-anchor-btn').forEach((b) => {
            b.classList.toggle('active', b.getAttribute('data-bs2-anchor') === state.sizer.anchor);
        });
        if (!out) return;

        const risk = num(state.sizer.riskBudget, 10000);
        const entry = num(state.sizer.entry, 0);
        const stop = num(state.sizer.stop, 0);
        const rps = entry - stop;

        if (entry <= 0 || rps <= 0.01) {
            out.innerHTML = `<div class="bs2-kv-cell" style="grid-column:1 / -1;"><span class="bs2-kv-k">Invalid Stop</span><span class="bs2-kv-v bs2-neg">Stop must be below Entry price</span></div>`;
            return;
        }

        const qty = Math.max(1, Math.floor(risk / rps));
        const capital = qty * entry;
        const stopPct = (rps / entry) * 100;
        const t2r = entry + rps * 2;
        const t3r = entry + rps * 3;

        out.innerHTML = `
            <div class="bs2-kv-cell">
                <span class="bs2-kv-k">Share Qty</span>
                <span class="bs2-kv-v bs2-accent">${qty.toLocaleString('en-IN')} sh</span>
            </div>
            <div class="bs2-kv-cell">
                <span class="bs2-kv-k">Capital Required</span>
                <span class="bs2-kv-v">₹${Math.round(capital).toLocaleString('en-IN')}</span>
            </div>
            <div class="bs2-kv-cell">
                <span class="bs2-kv-k">Risk / Share (${stopPct.toFixed(1)}%)</span>
                <span class="bs2-kv-v bs2-neg">₹${rps.toFixed(2)}</span>
            </div>
            <div class="bs2-kv-cell">
                <span class="bs2-kv-k">2R / 3R Targets</span>
                <span class="bs2-kv-v bs2-pos">${fmtPrice(t2r)} / ${fmtPrice(t3r)}</span>
            </div>
        `;
        renderChartTradePlanOverlay();
    }

    function renderChartTradePlanOverlay() {
        const g = $('bs2-plan-overlay');
        const meta = state._chartMeta;
        if (!g || !meta) return;
        const entry = num(state.sizer.entry, 0);
        const stop = num(state.sizer.stop, 0);
        const rps = entry - stop;
        if (entry <= 0 || rps <= 0.01) {
            g.innerHTML = '';
            return;
        }
        const t2r = entry + rps * 2;
        const { minP, maxP, padL, padR, padT, priceH, W } = meta;
        const pSpan = maxP - minP || 1;
        const yOf = (p) => padT + (1 - (p - minP) / pSpan) * priceH;
        const clampY = (y) => Math.max(padT + 1, Math.min(padT + priceH - 1, y));
        const inView = (p) => p >= minP - pSpan * 0.05 && p <= maxP + pSpan * 0.05;

        const lines = [];
        const addLine = (price, color, tag) => {
            if (!inView(price)) return;
            const y = clampY(yOf(price));
            lines.push(
                `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${color}" stroke-width="1" stroke-dasharray="3,2.5" opacity="0.85"/>` +
                `<rect x="${W - padR + 1}" y="${(y - 5.5).toFixed(1)}" width="43" height="11" rx="2" fill="${color}" opacity="0.18"/>` +
                `<text x="${W - padR + 4}" y="${(y + 2.8).toFixed(1)}" fill="${color}" font-size="7.5" font-weight="700" font-family="JetBrains Mono,monospace">${tag} ${price >= 1000 ? price.toFixed(0) : price.toFixed(1)}</text>`
            );
        };
        addLine(entry, '#cbd5e1', 'E');
        addLine(stop, '#f87171', 'SL');
        addLine(t2r, '#34d399', '2R');
        g.innerHTML = lines.join('');
    }

    function computeSma(values, period) {
        const out = new Array(values.length).fill(null);
        let sum = 0;
        for (let i = 0; i < values.length; i++) {
            sum += values[i];
            if (i >= period) sum -= values[i - period];
            if (i >= period - 1) out[i] = sum / period;
        }
        return out;
    }

    function computeEma(values, period) {
        const out = new Array(values.length).fill(null);
        if (values.length < period) return out;
        const k = 2 / (period + 1);
        let ema = 0;
        for (let i = 0; i < period; i++) ema += values[i];
        ema /= period;
        out[period - 1] = ema;
        for (let i = period; i < values.length; i++) {
            ema = values[i] * k + ema * (1 - k);
            out[i] = ema;
        }
        return out;
    }

    async function loadAndDrawDailyChart(symbol) {
        const canvas = $('bs2-chart-canvas');
        if (!canvas) return;
        const sym = cleanSym(symbol);

        let candles = state.chartCache.get(sym);
        if (!candles) {
            try {
                const resp = await fetch(`/api/chart/candles/${encodeURIComponent(sym)}?interval=1d&range=2y`);
                const json = await resp.json();
                const raw = Array.isArray(json.candles) ? json.candles : Array.isArray(json.data) ? json.data : [];
                candles = raw
                    .map((c) => ({
                        time: c.time || c.date || c.tradeDate || '',
                        open: num(c.open, 0),
                        high: num(c.high, 0),
                        low: num(c.low, 0),
                        close: num(c.close, 0),
                        volume: num(c.volume, 0)
                    }))
                    .filter((c) => c.close > 0);
                if (candles.length > 0) state.chartCache.set(sym, candles);
            } catch (_) {
                candles = [];
            }
        }

        // Guard if user switched symbol while fetching
        if (!state.selectedItem || cleanSym(state.selectedItem.symbol) !== sym) return;
        const freshCanvas = $('bs2-chart-canvas');
        if (!freshCanvas) return;

        if (!candles || candles.length < 10) {
            freshCanvas.innerHTML = `<span style="color:var(--bs-muted);font-size:0.72rem;">Daily candle history unavailable for ${esc(sym)}</span>`;
            return;
        }

        const allCloses = candles.map((c) => c.close);
        const allVols = candles.map((c) => c.volume);
        const dma200All = computeSma(allCloses, 200);
        const sma50All = computeSma(allCloses, 50);
        const ema21All = computeEma(allCloses, 21);
        const volAvg20All = computeSma(allVols, 20);

        const winSize = state.chartRange === '1y' ? 252 : 126;
        const startIdx = Math.max(0, candles.length - winSize);
        const slice = candles.slice(startIdx).map((c, idx) => {
            const gIdx = startIdx + idx;
            return {
                ...c,
                dma200: dma200All[gIdx],
                sma50: sma50All[gIdx],
                ema21: ema21All[gIdx],
                volRatio: volAvg20All[gIdx] ? c.volume / volAvg20All[gIdx] : 1
            };
        });

        const W = 376;
        const H = 152;
        const padL = 6;
        const padR = 46;
        const padT = 8;
        const priceH = 104;
        const volTop = 118;
        const volH = 28;

        const pVals = [];
        slice.forEach((d) => {
            pVals.push(d.high || d.close, d.low || d.close, d.close);
            if (d.dma200) pVals.push(d.dma200);
            if (d.sma50) pVals.push(d.sma50);
            if (d.ema21) pVals.push(d.ema21);
        });
        const minP = Math.min(...pVals);
        const maxP = Math.max(...pVals);
        const pSpan = maxP - minP || 1;
        const maxV = Math.max(...slice.map((d) => d.volume), 1);

        const xOf = (i) => padL + (i / Math.max(1, slice.length - 1)) * (W - padL - padR);
        const yOf = (p) => padT + (1 - (p - minP) / pSpan) * priceH;

        const mkLine = (key) => slice
            .map((d, i) => (d[key] != null ? `${xOf(i).toFixed(1)},${yOf(d[key]).toFixed(1)}` : null))
            .filter(Boolean)
            .join(' ');

        const closeLine = mkLine('close');
        const dma200Line = mkLine('dma200');
        const sma50Line = mkLine('sma50');
        const ema21Line = mkLine('ema21');

        const barW = Math.max(1.2, ((W - padL - padR) / slice.length) * 0.72);
        const volBars = slice.map((d, i) => {
            const h = Math.max(1.5, (d.volume / maxV) * volH);
            const x = xOf(i) - barW / 2;
            const y = volTop + (volH - h);
            const isSurge = d.volRatio >= 2.0;
            const col = isSurge ? '#38bdf8' : d.close >= d.open ? 'rgba(52,211,153,0.42)' : 'rgba(248,113,113,0.36)';
            return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${col}" />`;
        }).join('');

        // Horizontal reference ticks
        const midP = (minP + maxP) / 2;
        const gridY = [minP, midP, maxP].map((v) => {
            const y = yOf(v);
            return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.1)" stroke-width="1"/>
                    <text x="${W - padR + 4}" y="${(y + 3).toFixed(1)}" fill="#94a3b8" font-size="8.5" font-family="JetBrains Mono,monospace">${v >= 1000 ? v.toFixed(0) : v.toFixed(1)}</text>`;
        }).join('');

        // Optional vertical Trigger Date marker for historical Bull Snort picks
        let triggerMarker = '';
        if (state.selectedSource === 'perf' && state.selectedItem && state.selectedItem.scan_date) {
            const targetDt = String(state.selectedItem.scan_date).slice(0, 10);
            const trigIdx = slice.findIndex((d) => {
                const dt = typeof d.time === 'number'
                    ? new Date(d.time * 1000).toISOString().slice(0, 10)
                    : String(d.time || '').slice(0, 10);
                return dt === targetDt;
            });
            if (trigIdx >= 0) {
                const tx = xOf(trigIdx);
                const ty = yOf(slice[trigIdx].close);
                triggerMarker =
                    `<line x1="${tx.toFixed(1)}" y1="${padT}" x2="${tx.toFixed(1)}" y2="${volTop + volH}" stroke="#f59e0b" stroke-width="1" stroke-dasharray="2,2" opacity="0.7"/>` +
                    `<circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="3.2" fill="#f59e0b" stroke="#0b0f16" stroke-width="1.2"/>`;
            }
        }

        state._chartMeta = { minP, maxP, padL, padR, padT, priceH, W };

        freshCanvas.innerHTML = `<svg id="bs2-daily-svg" width="100%" viewBox="0 0 ${W} ${H}" style="display:block;cursor:crosshair;">
            ${gridY}
            ${volBars}
            ${triggerMarker}
            ${dma200Line ? `<polyline fill="none" stroke="#f59e0b" stroke-width="1.35" stroke-dasharray="3,2.5" points="${dma200Line}"/>` : ''}
            ${sma50Line ? `<polyline fill="none" stroke="#38bdf8" stroke-width="1.15" opacity="0.85" points="${sma50Line}"/>` : ''}
            ${ema21Line ? `<polyline fill="none" stroke="#34d399" stroke-width="1.1" opacity="0.85" points="${ema21Line}"/>` : ''}
            <polyline fill="none" stroke="#f1f5f9" stroke-width="1.55" stroke-linejoin="round" points="${closeLine}"/>
            <g id="bs2-plan-overlay"></g>
            <line id="bs2-xhair-v" x1="0" y1="${padT}" x2="0" y2="${volTop + volH}" stroke="rgba(56,189,248,0.65)" stroke-width="1" stroke-dasharray="2,2" visibility="hidden"/>
            <circle id="bs2-xhair-dot" cx="0" cy="0" r="3" fill="#38bdf8" stroke="#0b0f16" stroke-width="1.5" visibility="hidden"/>
        </svg>`;
        renderChartTradePlanOverlay();

        const svg = $('bs2-daily-svg');
        const hoverEl = $('bs2-chart-hover');
        const xv = $('bs2-xhair-v');
        const dot = $('bs2-xhair-dot');
        if (svg && hoverEl) {
            svg.addEventListener('mousemove', (ev) => {
                const rect = svg.getBoundingClientRect();
                const relX = ((ev.clientX - rect.left) / rect.width) * W;
                const frac = Math.max(0, Math.min(1, (relX - padL) / (W - padL - padR)));
                const idx = Math.round(frac * (slice.length - 1));
                const d = slice[idx];
                if (!d) return;
                const cx = xOf(idx);
                const cy = yOf(d.close);
                if (xv) { xv.setAttribute('x1', cx.toFixed(1)); xv.setAttribute('x2', cx.toFixed(1)); xv.setAttribute('visibility', 'visible'); }
                if (dot) { dot.setAttribute('cx', cx.toFixed(1)); dot.setAttribute('cy', cy.toFixed(1)); dot.setAttribute('visibility', 'visible'); }
                const dt = typeof d.time === 'number'
                    ? new Date(d.time * 1000).toISOString().slice(0, 10)
                    : String(d.time || '').slice(0, 10);
                hoverEl.textContent = `${dt}  C:${d.close.toFixed(1)}  200D:${d.dma200 ? d.dma200.toFixed(1) : '—'}  Vol:${fmtVol(d.volume)} (${d.volRatio.toFixed(1)}x)`;
            });
            svg.addEventListener('mouseleave', () => {
                if (xv) xv.setAttribute('visibility', 'hidden');
                if (dot) dot.setAttribute('visibility', 'hidden');
                hoverEl.textContent = 'Hover chart for daily OHLCV & 200-DMA readout';
            });
        }
    }

    function renderInspectorSignals(body, it) {
        const sym = cleanSym(it.symbol);
        const deliv = num(it.delivery_pct);
        const delivRatio = num(it.delivery_vol_ratio);
        const closePos = num(it.close_position);
        const surge = num(it.vol_ratio ?? it.scan_surge_ratio ?? it.surge_ratio ?? it.rvol);
        const pivots = num(it.n_vol_pivots);
        const surges = num(it.n_vol_surges);
        const rs126 = num(it.rs_change_126d);
        const score = num(it.final_score ?? it.accumulation_score ?? it.winner_score);

        // Automatic risk & conviction notes
        const notes = [];
        if (deliv !== null && deliv >= 85) {
            notes.push(`Extreme ${deliv.toFixed(1)}% NSE delivery spike — verify bulk/block deal disclosure before chasing.`);
        } else if (deliv !== null && deliv >= 50) {
            notes.push(`High institutional delivery (${deliv.toFixed(1)}%) confirms real accumulation rather than intraday churn.`);
        }
        if (surge !== null && surge >= 4) notes.push(`Strong ${surge.toFixed(1)}x volume expansion relative to 20-day average.`);
        const gap = signed200Gap(it);
        if (gap !== null && Math.abs(gap) <= 3.5) notes.push(`Tight ${fmtPct(gap, 1)} proximity to 200-DMA offers a defined, low-risk stop anchor.`);
        if (gap !== null && gap > 12) notes.push(`Extended ${fmtPct(gap, 1)} above 200-DMA; consider staggered entry or pullback toward 21 EMA.`);
        if (it.upcoming_earnings) notes.push(`Earnings catalyst noted (${it.upcoming_earnings}); account for event gap risk.`);
        if ((it.convergence_count || 0) >= 2) notes.push(`Multi-engine alignment (${it.convergence_count} confirming signals) strengthens breakout follow-through odds.`);
        if (!notes.length) notes.push('Monitor volume contraction on pullbacks and 200-DMA support defense.');

        const histSection = state.selectedSource === 'perf' ? `
            <div class="bs2-insp-sec">
                <div class="bs2-insp-sec-head">
                    <span class="bs2-insp-sec-title">Historical Trigger Scorecard</span>
                    <span style="font-family:var(--bs-font-mono);font-size:0.68rem;color:var(--bs-accent);">${esc(it.scan_date || '—')}</span>
                </div>
                <div class="bs2-kv-grid bs2-kv-grid-3">
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Entry</span><span class="bs2-kv-v">${fmtPrice(it.entry_price)}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Return</span><span class="bs2-kv-v ${num(it.return_pct, 0) >= 0 ? 'bs2-pos' : 'bs2-neg'}">${fmtPct(it.return_pct, 1)}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Peak Gain</span><span class="bs2-kv-v bs2-pos">${fmtPct(it.max_gain_pct, 1)}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Max DD</span><span class="bs2-kv-v bs2-neg">${fmtPct(it.max_drawdown_pct, 1, false)}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Alpha vs Nifty</span><span class="bs2-kv-v ${num(it.alpha_pct, 0) >= 0 ? 'bs2-pos' : 'bs2-neg'}">${fmtPct(it.alpha_pct, 1)}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Winner Score</span><span class="bs2-kv-v bs2-accent">${num(it.winner_score) !== null ? num(it.winner_score).toFixed(1) : '—'}</span></div>
                </div>
            </div>` : '';

        const mcsScore = num(it.mcs_score);
        const mcsDelta = num(it.mcs_delta_5d);
        const mcsTxt = mcsScore !== null
            ? `${mcsScore.toFixed(1)}${mcsDelta !== null ? ` (${mcsDelta >= 0 ? '+' : ''}${mcsDelta.toFixed(1)} 5D)` : ''}`
            : 'Not ranked';

        const newsList = Array.isArray(it.news_headlines) ? it.news_headlines.slice(0, 3) : [];

        body.innerHTML = `
            ${histSection}

            <div class="bs2-insp-sec">
                <div class="bs2-insp-sec-head">
                    <span class="bs2-insp-sec-title">Institutional Accumulation Diagnostics</span>
                    <span style="font-family:var(--bs-font-mono);font-size:0.7rem;color:var(--bs-emerald);font-weight:700;">Score ${score !== null ? score.toFixed(1) : '—'}</span>
                </div>
                <div class="bs2-kv-grid bs2-kv-grid-3">
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Vol Surge</span><span class="bs2-kv-v bs2-accent">${fmtMult(surge)}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Delivery %</span><span class="bs2-kv-v ${deliv !== null && deliv >= 50 ? 'bs2-pos' : ''}">${deliv !== null ? deliv.toFixed(1) + '%' : '—'}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Deliv Ratio</span><span class="bs2-kv-v">${fmtMult(delivRatio)}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Close Pos</span><span class="bs2-kv-v">${closePos !== null ? Math.round(closePos * 100) + '%' : '—'}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">Vol Pivots</span><span class="bs2-kv-v">${pivots !== null ? pivots : '—'} / ${surges !== null ? surges : '—'}</span></div>
                    <div class="bs2-kv-cell"><span class="bs2-kv-k">RS 126D</span><span class="bs2-kv-v ${rs126 !== null && rs126 >= 0 ? 'bs2-pos' : 'bs2-neg'}">${fmtPct(rs126, 1)}</span></div>
                </div>
                <ul class="bs2-note-list">
                    ${notes.map((n) => `<li>${esc(n)}</li>`).join('')}
                </ul>
            </div>

            <div class="bs2-insp-sec">
                <div class="bs2-insp-sec-head">
                    <span class="bs2-insp-sec-title">Cross-Engine Convergence Matrix</span>
                    <span style="font-family:var(--bs-font-mono);font-size:0.68rem;color:var(--bs-accent);">${num(it.convergence_count, 0)} / 5 Aligned</span>
                </div>
                <div class="bs2-ce-list">
                    <div class="bs2-ce-row">
                        <span class="bs2-ce-name">Momentum Confidence (MCS™)</span>
                        ${mcsScore !== null
                            ? `<button type="button" class="bs2-ce-link" data-bs2-jump-mcs="${esc(sym)}">${esc(mcsTxt)} →</button>`
                            : `<span class="bs2-ce-val">${esc(mcsTxt)}</span>`}
                    </div>
                    <div class="bs2-ce-row">
                        <span class="bs2-ce-name">Episodic Pivot (EP)</span>
                        <span class="bs2-ce-val ${it.ep_active ? 'bs2-pos' : ''}">${it.ep_active ? `ACTIVE${it.ep_gap_pct != null ? ` (${fmtPct(it.ep_gap_pct, 1)} gap)` : ''}` : 'None'}</span>
                    </div>
                    <div class="bs2-ce-row">
                        <span class="bs2-ce-name">Multi-Year Breakout (MYB)</span>
                        <span class="bs2-ce-val ${it.myb_active ? 'bs2-accent' : ''}">${it.myb_active ? `ACTIVE (${it.myb_years || '?'}Y Base)` : 'None'}</span>
                    </div>
                    <div class="bs2-ce-row">
                        <span class="bs2-ce-name">Sector RRG Quadrant</span>
                        <span class="bs2-ce-val ${rrgToneClass(it.rrg_quadrant)}">${esc(it.rrg_quadrant || 'Unavailable')}</span>
                    </div>
                    <div class="bs2-ce-row">
                        <span class="bs2-ce-name">72h NSE News Catalysts</span>
                        <span class="bs2-ce-val ${(it.news_count || 0) > 0 ? 'bs2-amber' : ''}">${(it.news_count || 0) > 0 ? `${it.news_count} item(s) • ${esc(it.news_sentiment || 'Neutral')}` : 'No recent headlines'}</span>
                    </div>
                </div>
                ${newsList.length ? `
                    <div class="bs2-news-list">
                        ${newsList.map((h) => `<div class="bs2-news-item">${esc(typeof h === 'string' ? h : (h.title || h.headline || ''))}</div>`).join('')}
                    </div>` : ''}
            </div>
        `;
    }

    // ── Exports, Backfill & Footer Actions ─────────────────────────────────
    function copyTradingViewList() {
        const list = state.activeTab === 'performance' ? state.perfPicks : state.liveFiltered;
        if (!list.length) {
            showToast('No symbols in current view to copy');
            return;
        }
        const syms = Array.from(new Set(list.map((r) => 'NSE:' + cleanSym(r.symbol))));
        const text = syms.join(',');
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => showToast(`Copied ${syms.length} NSE symbols for TradingView`)).catch(() => showToast('Clipboard unavailable'));
        }
    }

    function exportCurrentCSV() {
        const isPerf = state.activeTab === 'performance';
        const rows = isPerf ? state.perfPicks : state.liveFiltered;
        if (!rows.length) {
            showToast('No rows to export');
            return;
        }
        const headers = isPerf
            ? ['ScanDate', 'Symbol', 'Sector', 'Entry', 'LTP', 'ReturnPct', 'MaxGainPct', 'MaxDDPct', 'AlphaPct', 'BaseMonths', 'SurgeRatio', 'MAStructure', 'Status', 'MCS']
            : ['Symbol', 'Sector', 'Close', 'PctChange', 'DMA200', 'CurrentGapPct', 'MaxGap6MPct', 'VolRatio', 'DeliveryPct', 'FinalScore', 'BaseMonths', 'MAStructure', 'MCS', 'Convergence'];

        const lines = [headers.join(',')];
        rows.forEach((r) => {
            const vals = isPerf
                ? [r.scan_date, r.symbol, sectorStr(r.sector), r.entry_price, r.current_price, r.return_pct, r.max_gain_pct, r.max_drawdown_pct, r.alpha_pct, r.base_months, r.scan_surge_ratio ?? r.surge_ratio, r.ma_structure, r.status, r.mcs_score]
                : [r.symbol, sectorStr(r.sector), r.close ?? r.price, r.pct_change, r.dma200, r.current_gap_pct, r.max_gap_6mo_pct, r.vol_ratio, r.delivery_pct, r.final_score, r.base_months, r.ma_structure, r.mcs_score, r.convergence_count];
            lines.push(vals.map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(','));
        });

        const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `bull_snort_${isPerf ? 'performance' : 'live'}_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast(`Exported ${rows.length} rows to CSV`);
    }

    async function runPerformanceRefresh() {
        const btn = $('bs2-btn-pf-refresh');
        if (btn) btn.disabled = true;
        try {
            const res = await fetch('/api/v1/bull_snort/performance/update', { method: 'POST' });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Refresh failed');
            showToast('Updated forward performance metrics');
            await loadPerformanceAll();
        } catch (err) {
            showToast('Refresh error: ' + (err.message || err));
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function startBackfillJob() {
        const sel = $('bs2-pf-backfill-days');
        const lookbackDays = sel ? Number(sel.value || 90) : 90;
        const btn = $('bs2-btn-backfill');
        if (btn) btn.disabled = true;
        try {
            const res = await fetch('/api/v1/bull_snort/performance/backfill', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ lookbackDays })
            });
            const json = await res.json();
            if (!res.ok && res.status !== 409) throw new Error(json.error || 'Backfill failed');
            showToast(json.message || `Backfill started (${lookbackDays}d)`);
            pollBackfillStatus();
        } catch (err) {
            showToast('Backfill error: ' + (err.message || err));
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function pollBackfillStatus() {
        clearTimeout(state.backfillTimer);
        try {
            const res = await fetch('/api/v1/bull_snort/performance/backfill/status');
            const json = await res.json();
            const st = json.status;
            const strip = $('bs2-backfill-strip');
            const msgEl = $('bs2-backfill-msg');
            const bar = $('bs2-backfill-bar');
            if (!st || !strip) return;

            if (st.running) {
                state.backfillWasRunning = true;
                strip.classList.remove('bs2-hidden');
                const total = num(st.totalDates ?? st.totalDays, 0);
                const processed = num(st.processedDates ?? st.processedDays, 0);
                const picksFound = num(st.totalPicksCreated ?? st.recordedPicks, 0);
                const pctRaw = num(st.percent, null);
                const pct = pctRaw !== null && pctRaw > 0
                    ? Math.round(pctRaw)
                    : (total > 0 ? Math.round((processed / total) * 100) : 10);
                const curDt = st.currentDate ? ` (${st.currentDate})` : '';
                if (msgEl) {
                    msgEl.textContent = total > 0
                        ? `Backfilling ${processed}/${total} trading days • ${picksFound} picks found${curDt}`
                        : (st.currentDate || 'Syncing missed NSE EOD sessions...');
                }
                if (bar) bar.style.width = `${Math.max(6, Math.min(100, pct))}%`;
                state.backfillTimer = setTimeout(pollBackfillStatus, 2200);
            } else {
                strip.classList.add('bs2-hidden');
                if (state.backfillWasRunning) {
                    state.backfillWasRunning = false;
                    if (st.error) {
                        showToast(`Backfill finished with notice: ${st.error}`);
                    } else {
                        const created = num(st.totalPicksCreated ?? st.recordedPicks, 0);
                        const rangeTxt = st.scannedDateRange ? ` (${st.scannedDateRange})` : '';
                        const zeroTxt = Array.isArray(st.zeroMatchDates) && st.zeroMatchDates.length > 0
                            ? ` • 0 strict matches on ${st.zeroMatchDates.join(', ')}`
                            : '';
                        showToast(`Backfill complete${rangeTxt}: ${created} picks indexed${zeroTxt}`);
                        loadLiveScanner(true);
                    }
                    if (state.perfLoaded) loadPerformanceAll();
                }
            }
        } catch (_) {}
    }

    function removeInlineAlertBar() {
        state.alertBarOpen = false;
        $('bs2-insp-inline-alert')?.remove();
    }

    function toggleInlineAlertBar() {
        const it = state.selectedItem;
        if (!it) {
            showToast('Select a stock first');
            return;
        }
        if (state.alertBarOpen) {
            removeInlineAlertBar();
            return;
        }
        const insp = $('bs2-inspector');
        const foot = insp ? insp.querySelector('.bs2-insp-foot') : null;
        if (!insp || !foot) return;

        removeInlineAlertBar();
        state.alertBarOpen = true;

        const sym = cleanSym(it.symbol);
        const cmp = num(it.close ?? it.current_price ?? it.price, 0);
        const defaultPrice = cmp > 0 ? (cmp * 1.02).toFixed(2) : '';

        const bar = document.createElement('div');
        bar.id = 'bs2-insp-inline-alert';
        bar.style.cssText = 'display:flex;align-items:center;gap:6px;padding:8px 12px;border-top:1px solid var(--border-subtle,rgba(148,163,184,0.16));background:var(--surface-elevated,#0b111b);';
        bar.innerHTML = `
            <select id="bs2-alert-cond" style="height:28px;background:var(--surface-input,#0f172a);border:1px solid var(--border-hairline,rgba(148,163,184,0.22));border-radius:5px;color:var(--text-institutional-primary,#f1f5f9);font-size:0.72rem;padding:0 6px;">
                <option value="PRICE_ABOVE">Above ≥</option>
                <option value="PRICE_BELOW">Below ≤</option>
            </select>
            <input type="number" id="bs2-alert-price" step="0.05" value="${esc(defaultPrice)}" placeholder="Price ₹" style="flex:1;min-width:0;height:28px;background:var(--surface-input,#0f172a);border:1px solid var(--border-hairline,rgba(148,163,184,0.22));border-radius:5px;color:var(--text-institutional-primary,#f1f5f9);font-family:var(--bs-font-mono);font-size:0.76rem;padding:0 8px;">
            <button type="button" id="bs2-alert-save" class="bs2-btn bs2-btn-sm bs2-btn-primary" style="height:28px;padding:0 10px;">Set Alert</button>
        `;
        insp.insertBefore(bar, foot);

        bar.querySelector('#bs2-alert-save')?.addEventListener('click', async () => {
            const cond = bar.querySelector('#bs2-alert-cond')?.value || 'PRICE_ABOVE';
            const val = num(bar.querySelector('#bs2-alert-price')?.value, 0);
            if (!val || val <= 0) {
                showToast('Enter a valid price threshold');
                return;
            }
            const saveBtn = bar.querySelector('#bs2-alert-save');
            if (saveBtn) saveBtn.disabled = true;
            try {
                const res = await fetch('/api/v1/alerts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        symbol: sym,
                        conditionType: cond,
                        threshold: Number(val.toFixed(2))
                    })
                });
                const json = await res.json().catch(() => ({}));
                if (res.ok && json.success !== false) {
                    const arrow = cond === 'PRICE_ABOVE' ? '≥' : '≤';
                    showToast(`Price alert set: ${sym} ${arrow} ₹${val.toFixed(2)}`);
                    removeInlineAlertBar();
                } else {
                    showToast(json.error || 'Could not create alert');
                }
            } catch (_) {
                showToast('Network error creating price alert');
            } finally {
                if (saveBtn) saveBtn.disabled = false;
            }
        });
        bar.querySelector('#bs2-alert-price')?.focus();
    }

    async function logSizerPlanToJournal() {
        const it = state.selectedItem;
        if (!it) {
            showToast('Select a stock first');
            return;
        }
        const sym = cleanSym(it.symbol);
        const risk = num(state.sizer.riskBudget, 10000);
        const entry = num(state.sizer.entry, 0);
        const stop = num(state.sizer.stop, 0);
        const rps = entry - stop;

        if (!entry || entry <= 0 || rps <= 0.01) {
            showToast('Set a valid Entry and Stop Loss (Stop below Entry) in the 1R Position Sizer first');
            return;
        }

        const qty = Math.max(1, Math.floor(risk / rps));
        const actualRisk = qty * rps;
        const t1 = entry + rps * 1.5;
        const t2 = entry + rps * 2.0;
        const t3 = entry + rps * 3.0;
        const btn = $('bs2-foot-journal');
        if (btn) btn.disabled = true;

        try {
            const payload = {
                id: `bs-${Date.now()}-${sym}`,
                ticker: sym,
                name: it.company_name || it.name || sym,
                date: new Date().toISOString().slice(0, 10),
                setupLabel: 'Bull Snort 200-DMA',
                swingband: num(it.final_score ?? it.accumulation_score, 0) >= 80 ? 'elite' : 'strong',
                entry: Number(entry.toFixed(2)),
                stop: Number(stop.toFixed(2)),
                initialStop: Number(stop.toFixed(2)),
                initialRiskAmount: Number(actualRisk.toFixed(2)),
                target1: Number(t1.toFixed(2)),
                target2: Number(t2.toFixed(2)),
                target3: Number(t3.toFixed(2)),
                riskAmount: Number(actualRisk.toFixed(2)),
                qty,
                status: 'open',
                exitPrice: null,
                exitDate: null,
                pnl: null,
                rAchieved: null,
                partialExits: [],
                notes: `LONG · Bull Snort 200-DMA (${state.sizer.anchor.toUpperCase()} stop · Risk ₹${Math.round(actualRisk)} | 2R ₹${t2.toFixed(2)} | 3R ₹${t3.toFixed(2)})`
            };
            const res = await fetch('/api/v1/journal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok && json.success !== false) {
                if (Array.isArray(window.journalData)) {
                    window.journalData.unshift(json.data || payload);
                }
                if (typeof window.renderJournal === 'function') {
                    try { window.renderJournal(); } catch (_) {}
                }
                window.dispatchEvent(new CustomEvent('journal-updated'));
                showToast(`Logged ${sym} (${qty} sh @ ₹${entry.toFixed(2)}) to Trade Journal`);
            } else {
                showToast(json.error || 'Could not log trade plan to Journal');
            }
        } catch (_) {
            showToast('Network error saving trade plan');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    function getBullSnortFilterLabels() {
        const labels = [];
        if (state.activeTab === 'performance') {
            labels.push('Scan History');
            const pf = state.perfFilters || {};
            if (pf.preset && pf.preset !== 'all') {
                labels.push(String(pf.preset).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
            }
            if (pf.status && pf.status !== 'ALL') labels.push(pf.status);
            if (pf.sector && pf.sector !== 'ALL') labels.push(pf.sector);
        } else {
            const lf = state.liveFilters || {};
            if (lf.preset && lf.preset !== 'classic' && lf.preset !== 'all') {
                labels.push(String(lf.preset).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
            }
            if (lf.sector && lf.sector !== 'ALL') labels.push(lf.sector);
            if (lf.ma && lf.ma !== 'ALL') labels.push(lf.ma);
            if (lf.convOnly) labels.push('Converged');
        }
        return labels;
    }

    function getBullSnortVisibleTickers() {
        const rows = state.activeTab === 'performance'
            ? (Array.isArray(state.perfFiltered) ? state.perfFiltered : state.perfPicks)
            : state.liveFiltered;
        return (Array.isArray(rows) ? rows : []).map(r => cleanSym(r.symbol || r.ticker)).filter(Boolean);
    }

    if (window.SmartWatchlist && typeof window.SmartWatchlist.registerContextProvider === 'function') {
        window.SmartWatchlist.registerContextProvider('view-bull-snort', () => ({
            screenLabel: 'Bull Snort',
            prefix: 'Bull Snort',
            defaultWatchlistName: 'Bull Snort',
            aliases: ['bull snort', 'bullsnort', 'snort', '200-dma', '200dma'],
            fallbackSection: 'Live Setups',
            dedicatedWatchlist: true,
            filterLabels: getBullSnortFilterLabels(),
            visibleTickers: getBullSnortVisibleTickers()
        }));
    }

    window.saveVisibleBullSnortToWatchlist = function () {
        const tickers = getBullSnortVisibleTickers();
        if (!tickers.length) {
            showToast('No visible Bull Snort setups to save');
            return;
        }
        if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
            window.SmartWatchlist.open({
                viewId: 'view-bull-snort',
                tickers,
                onSaved: () => setTimeout(() => renderInspectorHeader(), 200)
            });
        }
    };

    function toggleWatchlistForSelected(ev) {
        const it = state.selectedItem;
        if (!it) return;
        const sym = cleanSym(it.symbol);
        if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
            window.SmartWatchlist.open({
                singleTicker: sym,
                viewId: 'view-bull-snort',
                onSaved: () => setTimeout(() => renderInspectorHeader(), 200)
            });
            return;
        }
        if (typeof window.addToWatchlist === 'function') {
            window.addToWatchlist(sym, ev);
            setTimeout(() => renderInspectorHeader(), 350);
            return;
        }
        showToast(`Watchlist manager unavailable for ${sym}`);
    }

    // ── Spotlight Rail Interactions (Edge Fade, Wheel, Drag) ───────────────
    function updateRailFade() {
        const vp = $('bs2-rail-viewport');
        const tr = $('bs2-rail-track');
        if (!vp || !tr) return;
        vp.classList.toggle('has-left', tr.scrollLeft > 4);
        vp.classList.toggle('has-right', tr.scrollLeft + tr.clientWidth < tr.scrollWidth - 4);
    }

    function wireRailInteractions() {
        const tr = $('bs2-rail-track');
        if (!tr) return;
        tr.addEventListener('scroll', updateRailFade, { passive: true });
        tr.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                tr.scrollLeft += e.deltaY;
                e.preventDefault();
            }
        }, { passive: false });

        let dragging = false, startX = 0, startScroll = 0, moved = false;
        tr.addEventListener('mousedown', (e) => {
            dragging = true; moved = false;
            startX = e.pageX; startScroll = tr.scrollLeft;
            tr.classList.add('dragging');
        });
        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const dx = e.pageX - startX;
            if (Math.abs(dx) > 4) moved = true;
            tr.scrollLeft = startScroll - dx;
        });
        window.addEventListener('mouseup', () => {
            if (!dragging) return;
            dragging = false;
            tr.classList.remove('dragging');
            if (moved) {
                tr._justDragged = true;
                setTimeout(() => { tr._justDragged = false; }, 60);
            }
        });

        const prev = $('bs2-rail-prev');
        const next = $('bs2-rail-next');
        if (prev) prev.addEventListener('click', () => { tr.scrollBy({ left: -260, behavior: 'smooth' }); });
        if (next) next.addEventListener('click', () => { tr.scrollBy({ left: 260, behavior: 'smooth' }); });
    }

    // ── Event Wiring (Bound Once) ──────────────────────────────────────────
    function bindEventsOnce() {
        if (state.initialized) return;
        state.initialized = true;
        loadSavedRiskBudget();

        const root = $('view-bull-snort');
        if (!root) return;

        // Top Header actions
        $('bs2-tab-scanner')?.addEventListener('click', () => switchTab('scanner'));
        $('bs2-tab-performance')?.addEventListener('click', () => switchTab('performance'));
        $('bs2-btn-run')?.addEventListener('click', () => {
            if (state.activeTab !== 'scanner') switchTab('scanner');
            loadLiveScanner(true);
        });
        $('bs2-btn-copy-tv')?.addEventListener('click', copyTradingViewList);
        $('bs2-btn-csv')?.addEventListener('click', exportCurrentCSV);

        // Spotlight rail tabs & card clicks
        root.querySelectorAll('.bs2-spot-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.spotlightMode = btn.getAttribute('data-bs2-spot') || 'delivery';
                root.querySelectorAll('.bs2-spot-tab').forEach((b) => b.classList.toggle('active', b === btn));
                renderSpotlightRail();
            });
        });

        $('bs2-rail-track')?.addEventListener('click', (e) => {
            const tr = $('bs2-rail-track');
            if (tr && tr._justDragged) return;
            const card = e.target.closest('.bs2-spot-card');
            if (!card) return;
            const sym = card.getAttribute('data-bs2-spot-sym');
            const src = card.getAttribute('data-bs2-spot-src');
            if (src === 'live') {
                const found = state.liveRaw.find((r) => cleanSym(r.symbol) === sym);
                if (found) selectItem(found, 'live', true);
            } else {
                const dt = card.getAttribute('data-bs2-spot-date') || '';
                const found = state.activeLeaderSamples.find((p) => cleanSym(p.symbol) === sym && (!dt || p.scan_date === dt));
                if (found) selectItem(found, 'perf', true);
            }
        });

        wireRailInteractions();

        // Collapsible Sector Map
        $('bs2-sector-toggle')?.addEventListener('click', () => {
            state.sectorOpen = !state.sectorOpen;
            $('bs2-sector-body')?.classList.toggle('bs2-hidden', !state.sectorOpen);
            const chev = $('bs2-sector-chev');
            if (chev) chev.textContent = state.sectorOpen ? '▾' : '▸';
        });

        $('bs2-sector-grid')?.addEventListener('click', (e) => {
            const card = e.target.closest('.bs2-sec-card');
            if (!card) return;
            const sec = card.getAttribute('data-bs2-sec');
            const mode = card.getAttribute('data-bs2-sec-mode');
            if (mode === 'live') {
                state.liveFilters.sector = state.liveFilters.sector === sec ? 'ALL' : sec;
                const sel = $('bs2-live-sector');
                if (sel) sel.value = state.liveFilters.sector;
                applyLiveFiltersAndRender();
            } else {
                state.perfFilters.sector = state.perfFilters.sector === sec ? 'ALL' : sec;
                const sel = $('bs2-pf-sector');
                if (sel) sel.value = state.perfFilters.sector;
                switchTab('performance');
                loadPerformancePicksAndEdge();
            }
        });

        // Live Scanner presets
        function syncLiveScanParamInputs() {
            if ($('bs2-p-vol-period')) $('bs2-p-vol-period').value = String(state.scanParams.vol_avg_period);
            if ($('bs2-p-vol-surge')) $('bs2-p-vol-surge').value = String(state.scanParams.vol_surge_min);
            if ($('bs2-p-gap-hist')) $('bs2-p-gap-hist').value = String(state.scanParams.min_gap_history);
            if ($('bs2-p-gap-curr')) $('bs2-p-gap-curr').value = String(state.scanParams.max_current_gap);
            if ($('bs2-p-close-pos')) $('bs2-p-close-pos').value = String(state.scanParams.close_position_min);
            if ($('bs2-p-mcap')) $('bs2-p-mcap').value = String(state.scanParams.min_marketcap_cr);
        }

        function activatePerfPreset(presetKey) {
            state.perfFilters.preset = presetKey;
            if (presetKey === 'swing_watch_next_days') {
                state.perfFilters.unique_symbols = true;
                state.perfFilters.exclude_sme = true;
                state.perfSort = { col: 'winner_score', dir: 'desc' };
                syncAdvInputsFromState();
            }
            root.querySelectorAll('[data-bs2-preset]').forEach((b) =>
                b.classList.toggle('active', b.getAttribute('data-bs2-preset') === presetKey)
            );
        }

        root.querySelectorAll('[data-bs2-live-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const pr = btn.getAttribute('data-bs2-live-preset') || 'classic';
                if (pr === 'jump_next_days') {
                    activatePerfPreset('swing_watch_next_days');
                    switchTab('performance');
                    if (state.perfLoaded) {
                        loadPerformancePicksAndEdge();
                    }
                    return;
                }

                state.liveFilters.preset = pr;
                root.querySelectorAll('[data-bs2-live-preset]').forEach((b) => b.classList.toggle('active', b === btn));

                if (pr === 'classic') {
                    state.scanParams = { vol_avg_period: 20, vol_surge_min: 3.0, min_gap_history: 10.0, max_current_gap: 5.0, close_position_min: 0.65, min_marketcap_cr: 0 };
                    syncLiveScanParamInputs();
                    loadLiveScanner(true);
                } else if (pr === 'early_coil') {
                    state.scanParams = { vol_avg_period: 20, vol_surge_min: 2.0, min_gap_history: 8.0, max_current_gap: 7.0, close_position_min: 0.55, min_marketcap_cr: 250 };
                    syncLiveScanParamInputs();
                    loadLiveScanner(true);
                } else if (pr === 'swing_ready') {
                    applyLiveFiltersAndRender();
                }
            });
        });

        // Live Scanner filters & Scan Params drawer
        $('bs2-live-search')?.addEventListener('input', (e) => {
            state.liveFilters.search = e.target.value;
            applyLiveFiltersAndRender();
        });
        $('bs2-live-sector')?.addEventListener('change', (e) => {
            state.liveFilters.sector = e.target.value;
            applyLiveFiltersAndRender();
        });
        $('bs2-live-ma')?.addEventListener('change', (e) => {
            state.liveFilters.ma = e.target.value;
            applyLiveFiltersAndRender();
        });
        $('bs2-live-conv-only')?.addEventListener('change', (e) => {
            state.liveFilters.convOnly = e.target.checked;
            applyLiveFiltersAndRender();
        });
        $('bs2-exclude-risky-btn')?.addEventListener('click', () => {
            if (!window.NseRisk) return;
            const next = !window.NseRisk.getExcludeRisky('bullsnort');
            window.NseRisk.setExcludeRisky('bullsnort', next);
            applyLiveFiltersAndRender();
        });
        if (window.NseRisk && typeof window.NseRisk.onReady === 'function') {
            window.NseRisk.onReady(() => {
                if (state.liveRaw && state.liveRaw.length) applyLiveFiltersAndRender();
            });
        }
        $('bs2-live-reset')?.addEventListener('click', () => {
            state.liveFilters = { preset: 'classic', search: '', sector: 'ALL', ma: 'ALL', convOnly: false };
            if ($('bs2-live-search')) $('bs2-live-search').value = '';
            if ($('bs2-live-sector')) $('bs2-live-sector').value = 'ALL';
            if ($('bs2-live-ma')) $('bs2-live-ma').value = 'ALL';
            if ($('bs2-live-conv-only')) $('bs2-live-conv-only').checked = false;
            if (window.NseRisk) window.NseRisk.setExcludeRisky('bullsnort', false);
            root.querySelectorAll('[data-bs2-live-preset]').forEach((b) =>
                b.classList.toggle('active', b.getAttribute('data-bs2-live-preset') === 'classic')
            );
            applyLiveFiltersAndRender();
        });

        $('bs2-btn-params')?.addEventListener('click', () => {
            state.paramsOpen = !state.paramsOpen;
            $('bs2-params-drawer')?.classList.toggle('bs2-hidden', !state.paramsOpen);
            $('bs2-btn-params')?.classList.toggle('bs2-btn-active', state.paramsOpen);
        });
        $('bs2-btn-apply-params')?.addEventListener('click', () => {
            state.scanParams.vol_avg_period = num($('bs2-p-vol-period')?.value, 20);
            state.scanParams.vol_surge_min = num($('bs2-p-vol-surge')?.value, 3.0);
            state.scanParams.min_gap_history = num($('bs2-p-gap-hist')?.value, 10.0);
            state.scanParams.max_current_gap = num($('bs2-p-gap-curr')?.value, 5.0);
            state.scanParams.close_position_min = num($('bs2-p-close-pos')?.value, 0.65);
            state.scanParams.min_marketcap_cr = num($('bs2-p-mcap')?.value, 0);
            loadLiveScanner(true);
        });
        $('bs2-btn-reset-params')?.addEventListener('click', () => {
            state.scanParams = { vol_avg_period: 20, vol_surge_min: 3.0, min_gap_history: 10.0, max_current_gap: 5.0, close_position_min: 0.65, min_marketcap_cr: 0 };
            state.liveFilters.preset = 'classic';
            root.querySelectorAll('[data-bs2-live-preset]').forEach((b) =>
                b.classList.toggle('active', b.getAttribute('data-bs2-live-preset') === 'classic')
            );
            syncLiveScanParamInputs();
            loadLiveScanner(true);
        });

        // Live table sorting & row click
        root.querySelectorAll('th[data-bs2-sort]').forEach((th) => {
            th.addEventListener('click', () => {
                const col = th.getAttribute('data-bs2-sort');
                if (state.liveSort.col === col) {
                    state.liveSort.dir = state.liveSort.dir === 'desc' ? 'asc' : 'desc';
                } else {
                    state.liveSort = { col, dir: col === 'current_gap_pct' || col === 'symbol' ? 'asc' : 'desc' };
                }
                applyLiveFiltersAndRender();
            });
        });

        $('bs2-live-tbody')?.addEventListener('click', (e) => {
            const tr = e.target.closest('tr[data-bs2-live-sym]');
            if (!tr) return;
            const sym = tr.getAttribute('data-bs2-live-sym');
            const found = state.liveFiltered.find((r) => cleanSym(r.symbol) === sym);
            if (found) selectItem(found, 'live', true);
        });

        // Performance presets
        root.querySelectorAll('[data-bs2-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const pr = btn.getAttribute('data-bs2-preset') || 'all';
                activatePerfPreset(pr);
                loadPerformancePicksAndEdge();
            });
        });

        // Performance toolbar controls
        let pfSearchTimer = null;
        $('bs2-pf-search')?.addEventListener('input', (e) => {
            state.perfFilters.search = e.target.value;
            clearTimeout(pfSearchTimer);
            pfSearchTimer = setTimeout(loadPerformancePicksAndEdge, 220);
        });
        $('bs2-pf-month')?.addEventListener('change', (e) => { state.perfFilters.month = e.target.value; loadPerformancePicksAndEdge(); });
        $('bs2-pf-sector')?.addEventListener('change', (e) => { state.perfFilters.sector = e.target.value; loadPerformancePicksAndEdge(); });
        $('bs2-pf-unique')?.addEventListener('change', (e) => { state.perfFilters.unique_symbols = e.target.checked; loadPerformancePicksAndEdge(); });

        $('bs2-btn-edge')?.addEventListener('click', () => {
            state.edgeOpen = !state.edgeOpen;
            $('bs2-edge-panel')?.classList.toggle('bs2-hidden', !state.edgeOpen);
            $('bs2-btn-edge')?.classList.toggle('bs2-btn-active', state.edgeOpen);
        });
        $('bs2-btn-adv')?.addEventListener('click', () => {
            state.advOpen = !state.advOpen;
            $('bs2-adv-drawer')?.classList.toggle('bs2-hidden', !state.advOpen);
            $('bs2-btn-adv')?.classList.toggle('bs2-btn-active', state.advOpen);
        });
        $('bs2-btn-pf-refresh')?.addEventListener('click', runPerformanceRefresh);
        $('bs2-btn-backfill')?.addEventListener('click', startBackfillJob);

        $('bs2-btn-pf-reset')?.addEventListener('click', () => {
            state.perfFilters = {
                preset: 'all', search: '', month: 'ALL', date: 'ALL', sector: 'ALL', status: 'ALL',
                ma_structure: 'ALL', dist_200_filter: 'ALL', min_base_months: '', min_surge: '',
                price_high: 'ALL', min_max_gain: '', min_ret_1w: '', min_ret_1m: '', min_ret_3m: '',
                min_alpha: '', max_drawdown: '', mcap_tier: 'ALL', min_turnover: '',
                exclude_sme: true, unique_symbols: false, volume_alerts: [], base_bucket: 'ALL', surge_bucket: 'ALL'
            };
            syncAdvInputsFromState();
            root.querySelectorAll('[data-bs2-preset]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-bs2-preset') === 'all'));
            loadPerformancePicksAndEdge();
        });

        // Factor Edge tabs & bucket cross-filter click
        root.querySelectorAll('.bs2-edge-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.perfEdgeDim = btn.getAttribute('data-bs2-edge-dim') || 'by_base_months';
                root.querySelectorAll('.bs2-edge-tab').forEach((b) => b.classList.toggle('active', b === btn));
                renderFactorEdge();
            });
        });

        $('bs2-edge-grid')?.addEventListener('click', (e) => {
            const card = e.target.closest('.bs2-edge-card');
            if (!card) return;
            const fk = card.getAttribute('data-bs2-edge-key');
            const fv = card.getAttribute('data-bs2-edge-val');
            if (!fk || !fv) return;
            if (fk === 'volume_alerts') {
                const idx = state.perfFilters.volume_alerts.indexOf(fv);
                if (idx >= 0) state.perfFilters.volume_alerts.splice(idx, 1);
                else state.perfFilters.volume_alerts = [fv];
            } else {
                state.perfFilters[fk] = String(state.perfFilters[fk] || '') === fv ? 'ALL' : fv;
            }
            syncAdvInputsFromState();
            loadPerformancePicksAndEdge();
        });

        // Clear active chip
        $('bs2-pf-active-chips')?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-bs2-clear-chip]');
            if (!btn) return;
            const key = btn.getAttribute('data-bs2-clear-chip');
            if (key === 'preset') {
                state.perfFilters.preset = 'all';
                root.querySelectorAll('[data-bs2-preset]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-bs2-preset') === 'all'));
            } else if (key === 'volume_alerts') {
                state.perfFilters.volume_alerts = [];
            } else if (['min_base_months', 'min_surge', 'min_max_gain', 'min_alpha', 'min_turnover', 'min_ret_1w', 'min_ret_1m', 'min_ret_3m', 'max_drawdown'].includes(key)) {
                state.perfFilters[key] = '';
            } else {
                state.perfFilters[key] = 'ALL';
            }
            syncAdvInputsFromState();
            loadPerformancePicksAndEdge();
        });

        // 3-Group Advanced Filter inputs
        const advSelectMap = [
            ['bs2-pf-status', 'status'],
            ['bs2-pf-ma', 'ma_structure'],
            ['bs2-pf-dist200', 'dist_200_filter'],
            ['bs2-pf-high', 'price_high'],
            ['bs2-pf-mcap', 'mcap_tier'],
            ['bs2-pf-date', 'date']
        ];
        advSelectMap.forEach(([id, field]) => {
            $(id)?.addEventListener('change', (e) => {
                state.perfFilters[field] = e.target.value;
                loadPerformancePicksAndEdge();
            });
        });

        const advNumMap = [
            ['bs2-pf-min-base', 'min_base_months'],
            ['bs2-pf-min-surge', 'min_surge'],
            ['bs2-pf-min-gain', 'min_max_gain'],
            ['bs2-pf-min-1w', 'min_ret_1w'],
            ['bs2-pf-min-1m', 'min_ret_1m'],
            ['bs2-pf-min-3m', 'min_ret_3m'],
            ['bs2-pf-min-alpha', 'min_alpha'],
            ['bs2-pf-max-dd', 'max_drawdown'],
            ['bs2-pf-min-to', 'min_turnover']
        ];
        let advTimer = null;
        advNumMap.forEach(([id, field]) => {
            $(id)?.addEventListener('input', (e) => {
                state.perfFilters[field] = e.target.value;
                clearTimeout(advTimer);
                advTimer = setTimeout(loadPerformancePicksAndEdge, 280);
            });
        });

        $('bs2-pf-ex-sme')?.addEventListener('change', (e) => {
            state.perfFilters.exclude_sme = e.target.checked;
            loadPerformancePicksAndEdge();
        });

        root.querySelectorAll('.bs2-vol-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const v = btn.getAttribute('data-bs2-vol');
                const idx = state.perfFilters.volume_alerts.indexOf(v);
                if (idx >= 0) state.perfFilters.volume_alerts.splice(idx, 1);
                else state.perfFilters.volume_alerts.push(v);
                btn.classList.toggle('active', idx < 0);
                loadPerformancePicksAndEdge();
            });
        });

        // Performance table sort, row click & Show More
        root.querySelectorAll('th[data-bs2-pfsort]').forEach((th) => {
            th.addEventListener('click', () => {
                const col = th.getAttribute('data-bs2-pfsort');
                if (state.perfSort.col === col) {
                    state.perfSort.dir = state.perfSort.dir === 'desc' ? 'asc' : 'desc';
                } else {
                    state.perfSort = { col, dir: col === 'symbol' ? 'asc' : 'desc' };
                }
                sortAndRenderPerfTable();
            });
        });

        $('bs2-pf-tbody')?.addEventListener('click', (e) => {
            const tr = e.target.closest('tr[data-bs2-perf-key]');
            if (!tr) return;
            const k = tr.getAttribute('data-bs2-perf-key');
            const found = state.perfPicks.find((p) => itemKey(p, 'perf') === k);
            if (found) selectItem(found, 'perf', true);
        });

        $('bs2-pf-load-more')?.addEventListener('click', () => {
            state.perfDisplayLimit += 60;
            sortAndRenderPerfTable();
        });

        // Shared Inspector controls
        $('bs2-insp-prev')?.addEventListener('click', () => stepSelection(-1));
        $('bs2-insp-next')?.addEventListener('click', () => stepSelection(1));
        $('bs2-insp-close')?.addEventListener('click', () => toggleInspectorDrawer(false));
        $('bs2-insp-backdrop')?.addEventListener('click', () => toggleInspectorDrawer(false));

        root.querySelectorAll('.bs2-insp-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.inspectorTab = btn.getAttribute('data-bs2-insp-tab') || 'chart';
                renderInspectorBody();
            });
        });

        // Delegated clicks & inputs inside dynamic inspector body
        $('bs2-insp-body')?.addEventListener('click', (e) => {
            const rBtn = e.target.closest('[data-bs2-range]');
            if (rBtn) {
                state.chartRange = rBtn.getAttribute('data-bs2-range') || '6m';
                $('bs2-insp-body').querySelectorAll('[data-bs2-range]').forEach((b) => b.classList.toggle('active', b === rBtn));
                if (state.selectedItem) loadAndDrawDailyChart(state.selectedItem.symbol);
                return;
            }
            const aBtn = e.target.closest('[data-bs2-anchor]');
            if (aBtn) {
                applyStopAnchor(aBtn.getAttribute('data-bs2-anchor'), true);
                return;
            }
            const mcsLink = e.target.closest('[data-bs2-jump-mcs]');
            if (mcsLink) {
                const sym = mcsLink.getAttribute('data-bs2-jump-mcs');
                if (typeof window.switchWorkspaceView === 'function') {
                    window.switchWorkspaceView('momentum-score');
                    setTimeout(() => {
                        const search = document.getElementById('mcs-search-input');
                        if (search) {
                            search.value = sym;
                            search.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                    }, 180);
                }
            }
        });

        $('bs2-insp-body')?.addEventListener('input', (e) => {
            const id = e.target.id;
            if (id === 'bs2-sz-risk') {
                const v = num(e.target.value, 10000);
                state.sizer.riskBudget = v;
                saveRiskBudget(v);
                updateSizerOutputsOnly();
            } else if (id === 'bs2-sz-entry') {
                state.sizer.entry = num(e.target.value, 0);
                updateSizerOutputsOnly();
            } else if (id === 'bs2-sz-stop') {
                state.sizer.stop = num(e.target.value, 0);
                state.sizer.anchor = 'custom';
                updateSizerOutputsOnly();
            }
        });

        // Sticky 4-Action Footer
        $('bs2-foot-alert')?.addEventListener('click', toggleInlineAlertBar);

        $('bs2-foot-journal')?.addEventListener('click', logSizerPlanToJournal);

        $('bs2-foot-chart')?.addEventListener('click', () => {
            const it = state.selectedItem;
            if (!it) return;
            const sym = cleanSym(it.symbol);
            if (typeof window.openMomentumChart === 'function') {
                window.openMomentumChart(sym);
            } else if (typeof window.openChartModal === 'function') {
                window.openChartModal(sym);
            } else {
                showToast(`Chart modal ready for ${sym}`);
            }
        });

        $('bs2-foot-watch')?.addEventListener('click', (e) => toggleWatchlistForSelected(e));

        window.addEventListener('watchlist-updated', () => {
            if (state.selectedItem) renderInspectorHeader();
        });

        // Keyboard navigation (J / K / ArrowDown / ArrowUp / Esc) scoped to active Bull Snort view
        document.addEventListener('keydown', (e) => {
            const view = $('view-bull-snort');
            if (!view || !view.classList.contains('active')) return;
            const tag = (e.target && e.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;

            if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
                e.preventDefault();
                stepSelection(1);
            } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
                e.preventDefault();
                stepSelection(-1);
            } else if (e.key === 'Escape') {
                toggleInspectorDrawer(false);
            }
        });
    }

    function syncAdvInputsFromState() {
        const f = state.perfFilters;
        const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
        setVal('bs2-pf-search', f.search);
        setVal('bs2-pf-month', f.month);
        setVal('bs2-pf-sector', f.sector);
        setVal('bs2-pf-date', f.date);
        setVal('bs2-pf-status', f.status);
        setVal('bs2-pf-ma', f.ma_structure);
        setVal('bs2-pf-dist200', f.dist_200_filter);
        setVal('bs2-pf-high', f.price_high);
        setVal('bs2-pf-mcap', f.mcap_tier);
        setVal('bs2-pf-min-base', f.min_base_months);
        setVal('bs2-pf-min-surge', f.min_surge);
        setVal('bs2-pf-min-gain', f.min_max_gain);
        setVal('bs2-pf-min-1w', f.min_ret_1w);
        setVal('bs2-pf-min-1m', f.min_ret_1m);
        setVal('bs2-pf-min-3m', f.min_ret_3m);
        setVal('bs2-pf-min-alpha', f.min_alpha);
        setVal('bs2-pf-max-dd', f.max_drawdown);
        setVal('bs2-pf-min-to', f.min_turnover);
        if ($('bs2-pf-unique')) $('bs2-pf-unique').checked = Boolean(f.unique_symbols);
        if ($('bs2-pf-ex-sme')) $('bs2-pf-ex-sme').checked = Boolean(f.exclude_sme);
        document.querySelectorAll('#view-bull-snort .bs2-vol-btn').forEach((btn) => {
            btn.classList.toggle('active', f.volume_alerts.includes(btn.getAttribute('data-bs2-vol')));
        });
    }

    // ── Public Global Hooks (cleanly overrides legacy app.js Bull Snort) ───
    window.renderBullSnortWorkspace = function () {
        bindEventsOnce();
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
        if (!state.liveRaw.length && !state.liveLoading) {
            loadLiveScanner(false);
        }
        if (!state.perfSummary) {
            hydrateActiveLeadersContext();
        }
        if (state.activeTab === 'performance' && !state.perfLoaded && !state.perfLoading) {
            loadPerformanceAll();
        }
    };

    window.switchBullSnortTab = function (tab) {
        bindEventsOnce();
        switchTab(tab);
    };

    window.bs2InspectSymbol = function (symbol, source) {
        bindEventsOnce();
        const sym = cleanSym(symbol);
        const found = source === 'perf'
            ? state.perfPicks.find((p) => cleanSym(p.symbol) === sym)
            : state.liveRaw.find((r) => cleanSym(r.symbol) === sym);
        if (found) selectItem(found, source || 'live', true);
    };
})();
