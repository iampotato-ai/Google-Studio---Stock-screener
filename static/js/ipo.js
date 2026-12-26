/* ==========================================================================
   IPO Momentum — Institutional Dark-Slate NSE Execution Terminal Controller
   Features:
   - Unified 8-Cell KPI & Appetite Filter Strip
   - Zero-Scrollbar Precision Horizontal Setup Rail (Chevrons + Wheel + Drag)
   - Collapsible SEBI 30D/90D/180D Lock-In Cliff Calendar & Cohort/Sector Radar
   - Cross-Engine Signal Convergence (MCS, EP, Bull Snort, RRG, 72h NSE News)
   - High-Density Drag-Reorderable Table with 3 Column Lenses & Playbooks
   - Docked Right Split-Pane Execution Inspector & Live 1R Position Sizer (J/K nav)
   ========================================================================== */
(function () {
    'use strict';

    const storage = {
        get(key, fallback) {
            try {
                const v = localStorage.getItem(key);
                return v !== null ? v : fallback;
            } catch {
                return fallback;
            }
        },
        set(key, val) {
            try { localStorage.setItem(key, val); } catch {}
        }
    };

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function cleanSym(ticker) {
        return String(ticker || '')
            .replace(/\.NS$/i, '')
            .replace(/\.BO$/i, '')
            .replace(/^NSE:/i, '')
            .replace(/^BSE:/i, '')
            .trim()
            .toUpperCase();
    }

    function isIpoViewActive() {
        const view = document.getElementById('view-ipo');
        return Boolean(view && (view.classList.contains('active') || getComputedStyle(view).display !== 'none'));
    }

    function fmtVol(v) {
        if (typeof window.formatVolume === 'function') return window.formatVolume(v);
        const n = Number(v || 0);
        if (!n) return '-';
        if (n >= 1e7) return (n / 1e7).toFixed(2) + 'Cr';
        if (n >= 1e5) return (n / 1e5).toFixed(2) + 'L';
        if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
        return String(n);
    }

    function rrgTagClass(q) {
        if (q === 'Leading') return 'ipo-sig-lead';
        if (q === 'Improving') return 'ipo-sig-impr';
        if (q === 'Weakening') return 'ipo-sig-warn';
        if (q === 'Lagging') return 'ipo-sig-lag';
        return '';
    }

    function phaseTagClass(phase) {
        if (phase === 'HOT') return 'ipo-sig-hot';
        if (phase === 'STABLE') return 'ipo-sig-stable';
        if (phase === 'FADING') return 'ipo-sig-fading';
        return 'ipo-sig-broken';
    }

    function swingColor(score) {
        const n = Number(score || 0);
        if (n >= 8) return '#22c55e';
        if (n >= 6) return '#38bdf8';
        if (n >= 4) return '#f59e0b';
        return '#ef4444';
    }

    function fmtIpoDate(dateStr) {
        if (!dateStr || dateStr === '-') return '-';
        const d = new Date(dateStr + 'T00:00:00');
        if (isNaN(d.getTime())) return String(dateStr);
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return `${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`;
    }

    // ── Column Definitions & Lenses ─────────────────────────────────────────
    const DEFAULT_IPO_COLUMNS = [
        { id: 'ticker', label: 'Ticker', sortKey: 'ticker', minWidth: '175px', visible: true },
        { id: 'listing_date', label: 'Listed', sortKey: 'listing_date', minWidth: '88px', title: 'Official IPO Listing Date & Age', visible: true },
        { id: 'current_price', label: 'CMP', sortKey: 'current_price', minWidth: '84px', visible: true },
        { id: 'change_pct', label: 'Chg %', sortKey: 'change_pct', minWidth: '72px', visible: true },
        { id: 'buy_pivot', label: 'Buy Pivot', sortKey: 'dist_to_pivot_pct', minWidth: '108px', title: 'Actionable Buy Pivot & % distance', visible: true },
        { id: 'stop_loss', label: 'Stop Loss', sortKey: 'stop_risk_pct', minWidth: '96px', title: 'Technical Stop-Loss & % risk', visible: true },
        { id: 'targets_rr', label: '2R / 3R', sortKey: 'target_2r_pct', minWidth: '116px', title: '1W (2R) & 2W (3R) swing targets', visible: true },
        { id: 'ema_base', label: 'EMA & Base', sortKey: 'dist_from_ema21_pct', minWidth: '132px', title: '10/21 EMA stack, ADR & 5D base range', visible: true },
        { id: 'signals', label: 'Signals', sortKey: 'convergence_count', minWidth: '142px', title: 'Cross-engine convergence: MCS, EP, Bull Snort, RRG, News', visible: true },
        { id: 'lockin_catalyst', label: 'Lock-In', sortKey: 'lockin_days_remaining', minWidth: '128px', title: 'SEBI 30D/90D/180D Lock-In Radar & Catalyst', visible: true },
        { id: 'swing_score', label: 'Swing', sortKey: 'swing_score', minWidth: '74px', title: '4-Pillar Composite Swing Readiness Score', visible: true },
        { id: 'volume', label: 'Vol & Deliv%', sortKey: 'volume', minWidth: '108px', visible: false },
        { id: 'avg_turnover_20d_cr', label: '20D ADTV', sortKey: 'avg_turnover_20d_cr', minWidth: '86px', title: '20-Day Average Daily Turnover (₹ Cr)', visible: false },
        { id: 'market_cap_cr', label: 'Mkt Cap', sortKey: 'market_cap_cr', minWidth: '88px', title: 'Market Capitalization (₹ Cr)', visible: false },
        { id: 'base_depth_pct', label: 'Base Depth', sortKey: 'base_depth_pct', minWidth: '84px', title: 'Max peak-to-trough post-listing drawdown %', visible: false },
        { id: 'company_name', label: 'Company', sortKey: 'company_name', minWidth: '165px', visible: false },
        { id: 'days_since_listing', label: 'Age', sortKey: 'days_since_listing', minWidth: '72px', visible: false },
        { id: 'issue_price', label: 'Issue Px', sortKey: 'issue_price', minWidth: '82px', visible: false },
        { id: 'day_range_pct', label: 'Day Range', sortKey: 'day_range_pct', minWidth: '95px', visible: false },
        { id: 'trend', label: 'Trend', sortKey: null, minWidth: '72px', visible: false },
        { id: 'sector_rs', label: 'Sector RS', sortKey: 'sector_rs', minWidth: '82px', visible: false },
        { id: 'mansfield_rs', label: 'RS (Nifty 500)', sortKey: 'mansfield_rs', minWidth: '116px', title: 'Mansfield RS & 20D Alpha vs Nifty 500', visible: false },
        { id: 'listing_gain_pct', label: 'List Gain %', sortKey: 'listing_gain_pct', minWidth: '88px', visible: false },
        { id: 'current_vs_issue_pct', label: 'vs Issue %', sortKey: 'current_vs_issue_pct', minWidth: '88px', visible: false },
        { id: 'current_vs_listing_pct', label: 'Post-List %', sortKey: 'current_vs_listing_pct', minWidth: '88px', visible: false },
        { id: 'momentum_phase', label: 'Phase', sortKey: 'momentum_phase', minWidth: '82px', visible: false },
        { id: 'pattern_name', label: 'Pattern', sortKey: 'pattern_name', minWidth: '115px', visible: false }
    ];

    const IPO_COLUMN_LENSES = {
        execution: ['ticker', 'listing_date', 'current_price', 'change_pct', 'buy_pivot', 'stop_loss', 'targets_rr', 'signals', 'lockin_catalyst', 'swing_score'],
        momentum: ['ticker', 'listing_date', 'current_price', 'change_pct', 'volume', 'avg_turnover_20d_cr', 'ema_base', 'trend', 'mansfield_rs', 'current_vs_listing_pct', 'signals', 'momentum_phase', 'swing_score'],
        full: DEFAULT_IPO_COLUMNS.map(c => c.id)
    };

    // ── Workspace State ─────────────────────────────────────────────────────
    let activeLens = storage.get('momentumscan_ipo_lens_v2', 'execution');
    if (!IPO_COLUMN_LENSES[activeLens]) activeLens = 'execution';
    let ipoColumns = loadColumnsConfig();
    let draggedColId = null;

    let ipoUniverseData = [];        // Full 18M universe returned from backend
    let ipoFilteredData = [];        // Currently visible filtered & sorted rows
    let ipoAppetiteSummary = null;
    let ipoCohortSummary = [];
    let ipoSectorSummary = [];
    let ipoUpcomingLockins = [];
    let ipoArmedAlertsMap = new Map();

    let ipoSelectedTicker = null;    // Clean ticker selected in docked inspector
    let ipoInspectorTab = 'execution'; // 'execution' | 'lockin' | 'signals'
    let ipoSetupRailMode = 'pivot';  // 'pivot' | 'fresh' | 'base' | 'lockin' | 'converged'
    let ipoRadarTab = 'lockins';     // 'lockins' | 'cohorts'
    let ipoRadarExpanded = storage.get('ipo_radar_expanded_v1', 'false') === 'true';
    let ipoInitialized = false;
    let ipoLastFetchTs = 0;
    let ipoFetching = false;
    let prevSortBeforeFresh = null;

    const ipoFilters = {
        exchange: 'all',
        days: 'all',
        cohort: 'all',
        phase: 'all',
        lockin_filter: 'all',
        signal_filter: 'all',
        min_turnover: '',
        not_extended: false,
        sector: 'all',
        volume_alert: 'all',
        swing_preset: 'all',
        change_min: '',
        change_max: '',
        range_min: '',
        range_max: '',
        search: '',
        sort_by: 'listing_date',
        order: 'desc'
    };

    const COHORT_RANGES = {
        '1m': { min: 0, max: 30, label: '0–30D Fresh' },
        '3m': { min: 31, max: 90, label: '1–3M Young' },
        '6m': { min: 91, max: 180, label: '3–6M First Base' },
        '1y': { min: 181, max: 365, label: '6–12M Maturing' },
        '18m': { min: 366, max: 548, label: '12–18M Seasoned' }
    };

    function loadColumnsConfig() {
        try {
            const raw = storage.get('momentumscan_ipo_columns_v5', null);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length) {
                    const map = new Map(DEFAULT_IPO_COLUMNS.map(c => [c.id, c]));
                    const merged = [];
                    parsed.forEach(p => {
                        if (map.has(p.id)) {
                            const def = map.get(p.id);
                            merged.push({ ...def, visible: p.visible !== undefined ? Boolean(p.visible) : def.visible });
                            map.delete(p.id);
                        }
                    });
                    map.forEach(def => merged.push({ ...def }));
                    return merged;
                }
            }
        } catch {}
        const visSet = new Set(IPO_COLUMN_LENSES[activeLens]);
        return DEFAULT_IPO_COLUMNS.map(c => ({ ...c, visible: visSet.has(c.id) }));
    }

    function saveColumnsConfig() {
        storage.set('momentumscan_ipo_columns_v5', JSON.stringify(ipoColumns.map(c => ({ id: c.id, visible: c.visible }))));
    }

    function getSizerPrefs() {
        try {
            const raw = storage.get('momentumscan_ipo_sizer_v1', null);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    capital: Number(p.capital) > 0 ? Number(p.capital) : 1000000,
                    riskPct: Number(p.riskPct) > 0 ? Number(p.riskPct) : 1.0
                };
            }
        } catch {}
        return { capital: 1000000, riskPct: 1.0 };
    }

    function saveSizerPrefs(capital, riskPct) {
        storage.set('momentumscan_ipo_sizer_v1', JSON.stringify({ capital, riskPct }));
    }

    async function fetchJsonWithRetry(url, options = {}, retries = 2) {
        let lastErr = null;
        for (let i = 0; i <= retries; i++) {
            try {
                const res = await fetch(url, {
                    ...options,
                    headers: { Accept: 'application/json', ...(options.headers || {}) }
                });
                const txt = (await res.text() || '').trim();
                if (!txt || txt.startsWith('<')) throw new Error(`HTTP ${res.status}`);
                return JSON.parse(txt);
            } catch (err) {
                lastErr = err;
                if (i < retries) await new Promise(r => setTimeout(r, 600 * (i + 1)));
            }
        }
        throw lastErr || new Error('Network error');
    }

    // ── Precision Horizontal Rail Controller (Zero Scrollbar + Chevrons + Wheel + Drag) ──
    const ipoRailUpdaters = [];
    function syncIpoRails() {
        requestAnimationFrame(() => {
            ipoRailUpdaters.forEach(fn => { try { fn(); } catch {} });
        });
    }

    function setupHorizontalRail(shellId, railId, prevId, nextId) {
        const shell = document.getElementById(shellId);
        const rail = document.getElementById(railId);
        const prevBtn = document.getElementById(prevId);
        const nextBtn = document.getElementById(nextId);
        if (!shell || !rail || rail.dataset.ipoRailBound === '1') return;
        rail.dataset.ipoRailBound = '1';

        const updateEdges = () => {
            const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
            shell.classList.toggle('can-left', rail.scrollLeft > 4);
            shell.classList.toggle('can-right', maxScroll > 4 && rail.scrollLeft < maxScroll - 4);
        };
        ipoRailUpdaters.push(updateEdges);

        const stepBy = (dir) => {
            const dist = Math.max(220, Math.round(rail.clientWidth * 0.65));
            rail.scrollBy({ left: dir * dist, behavior: 'smooth' });
        };
        if (prevBtn) prevBtn.addEventListener('click', (e) => { e.stopPropagation(); stepBy(-1); });
        if (nextBtn) nextBtn.addEventListener('click', (e) => { e.stopPropagation(); stepBy(1); });

        rail.addEventListener('scroll', updateEdges, { passive: true });

        rail.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
            const maxScroll = rail.scrollWidth - rail.clientWidth;
            if (maxScroll <= 2) return;
            const goingRight = e.deltaY > 0;
            if ((goingRight && rail.scrollLeft >= maxScroll - 1) || (!goingRight && rail.scrollLeft <= 1)) return;
            e.preventDefault();
            rail.style.scrollBehavior = 'auto';
            rail.scrollLeft += e.deltaY * 1.15;
            rail.style.scrollBehavior = '';
            updateEdges();
        }, { passive: false });

        let isDown = false;
        let hasDragged = false;
        let startX = 0;
        let startScroll = 0;

        rail.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            isDown = true;
            hasDragged = false;
            startX = e.pageX;
            startScroll = rail.scrollLeft;
        });

        window.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            const dx = e.pageX - startX;
            if (!hasDragged && Math.abs(dx) > 5) {
                hasDragged = true;
                rail.classList.add('is-dragging');
            }
            if (hasDragged) {
                e.preventDefault();
                rail.scrollLeft = startScroll - dx;
                updateEdges();
            }
        });

        window.addEventListener('mouseup', () => {
            if (!isDown) return;
            isDown = false;
            rail.classList.remove('is-dragging');
            if (hasDragged) setTimeout(() => { hasDragged = false; }, 40);
        });

        rail.addEventListener('click', (e) => {
            if (hasDragged) {
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);

        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(updateEdges).observe(rail);
        }
        window.addEventListener('resize', updateEdges, { passive: true });
        updateEdges();
    }

    // ── Data Fetching ───────────────────────────────────────────────────────
    async function fetchIpoAlerts() {
        try {
            const res = await fetchJsonWithRetry('/api/alerts?active_only=true', {}, 1);
            const list = Array.isArray(res?.data) ? res.data : [];
            ipoArmedAlertsMap = new Map();
            list.forEach(a => {
                const sym = cleanSym(a.symbol);
                if (sym) ipoArmedAlertsMap.set(sym, a);
            });
            if (ipoUniverseData.length) {
                renderIpoTable();
                if (ipoSelectedTicker) renderDockedInspector(ipoSelectedTicker);
            }
        } catch {}
    }

    async function fetchIpoUniverse(force = false) {
        if (ipoFetching && !force) return;
        ipoFetching = true;

        const tbody = document.getElementById('ipo-table-body');
        if (tbody && !ipoUniverseData.length) {
            const colCount = Math.max(1, ipoColumns.filter(c => c.visible).length);
            tbody.innerHTML = Array.from({ length: 10 }).map(() =>
                `<tr>${Array.from({ length: colCount }).map(() => `<td><div class="ipo-skeleton-cell"></div></td>`).join('')}</tr>`
            ).join('');
        }

        try {
            const url = `/api/v1/ipo?limit=500&sort_by=listing_date&order=desc${force ? '&force=1' : ''}`;
            const data = await fetchJsonWithRetry(url, {}, 2);
            if (!data || data.error) throw new Error(data?.error || 'Failed to load IPO universe');

            ipoUniverseData = Array.isArray(data.listings) ? data.listings : [];
            ipoAppetiteSummary = data.appetite_summary || null;
            ipoCohortSummary = Array.isArray(data.cohort_summary) ? data.cohort_summary : [];
            ipoSectorSummary = Array.isArray(data.sector_summary) ? data.sector_summary : [];
            ipoUpcomingLockins = Array.isArray(data.upcoming_lockins) ? data.upcoming_lockins : [];
            ipoLastFetchTs = Date.now();

            const badge = document.getElementById('ipo-hot-count');
            const hotCount = (data.summary && data.summary.HOT) || ipoUniverseData.filter(x => x.momentum_phase === 'HOT').length;
            if (badge) {
                badge.textContent = String(hotCount);
                badge.style.display = hotCount > 0 ? 'inline-block' : 'none';
            }

            const sessionEl = document.getElementById('ipo-session-tag');
            if (sessionEl) {
                sessionEl.textContent = `${data.feed_source === 'LIVE_NSE' ? 'LIVE NSE' : 'EOD NSE'} · ${ipoUniverseData.length} IPOs`;
            }

            renderKpiStrip();
            renderSetupRail();
            renderRadarPanel();
            applyFiltersAndRender();
        } catch (err) {
            console.warn('[IPO] Load error:', err?.message || err);
            if (tbody && !ipoUniverseData.length) {
                const colCount = Math.max(1, ipoColumns.filter(c => c.visible).length);
                tbody.innerHTML = `<tr><td colspan="${colCount}" style="padding:2.5rem; text-align:center; color:var(--ipo-text-muted);">
                    <div style="margin-bottom:8px;">Could not load IPO Momentum data.</div>
                    <button type="button" class="ipo-btn" onclick="window.renderIPOWorkspace()">Retry</button>
                </td></tr>`;
            }
        } finally {
            ipoFetching = false;
        }
    }

    // ── Filtering & Sorting Engine (Instant Client-Side) ────────────────────
    function matchesPreset(item, preset) {
        if (!preset || preset === 'all') return true;
        if (preset === 'fresh-30d') return Boolean(item.preset_fresh_30d || (item.days_since_listing ?? 999) <= 30);
        if (preset === 'near-pivot') return Boolean(item.preset_near_pivot);
        if (preset === 'breakout-ready') return Boolean(item.preset_breakout_ready);
        if (preset === 'ipo-base') return Boolean(item.ipo_base_reclaim || item.preset_ipo_base);
        if (preset === 'vdu-pullback') return Boolean(item.preset_vdu_pullback);
        if (preset === 'power-ppv') return Boolean(item.preset_power_ppv);
        if (preset === 'tight-coil') return Boolean(item.preset_tight_coil);
        if (preset === 'post-unlock') return Boolean(item.post_unlock_hold);
        return true;
    }

    function getPrePresetFiltered() {
        const dayMap = { '1m': 30, '3m': 90, '6m': 180, '1y': 365, '18m': 548 };
        const activeCohort = ipoFilters.cohort !== 'all' ? COHORT_RANGES[ipoFilters.cohort] : null;
        const maxDays = !activeCohort && ipoFilters.days !== 'all' ? (dayMap[ipoFilters.days] || 548) : null;
        const q = (ipoFilters.search || '').trim().toUpperCase();
        const minTurn = ipoFilters.min_turnover !== '' && !isNaN(Number(ipoFilters.min_turnover)) ? Number(ipoFilters.min_turnover) : null;
        const chgMin = ipoFilters.change_min !== '' && !isNaN(Number(ipoFilters.change_min)) ? Number(ipoFilters.change_min) : null;
        const chgMax = ipoFilters.change_max !== '' && !isNaN(Number(ipoFilters.change_max)) ? Number(ipoFilters.change_max) : null;
        const rngMin = ipoFilters.range_min !== '' && !isNaN(Number(ipoFilters.range_min)) ? Number(ipoFilters.range_min) : null;
        const rngMax = ipoFilters.range_max !== '' && !isNaN(Number(ipoFilters.range_max)) ? Number(ipoFilters.range_max) : null;
        const volTokens = ipoFilters.volume_alert && ipoFilters.volume_alert !== 'all'
            ? ipoFilters.volume_alert.split(',').map(v => v.trim().toLowerCase()).filter(Boolean)
            : [];

        return ipoUniverseData.filter(item => {
            if (ipoFilters.exchange !== 'all' && String(item.exchange || '').toUpperCase() !== ipoFilters.exchange) return false;
            const dsl = item.days_since_listing ?? 999;
            if (activeCohort && (dsl < activeCohort.min || dsl > activeCohort.max)) return false;
            if (maxDays !== null && dsl > maxDays) return false;
            if (ipoFilters.sector !== 'all' && String(item.sector || '').toUpperCase() !== ipoFilters.sector.toUpperCase()) return false;
            if (minTurn !== null && minTurn > 0 && Number(item.avg_turnover_20d_cr ?? 0) < minTurn) return false;
            if (ipoFilters.not_extended) {
                const d21 = Number(item.dist_from_ema21_pct ?? 99);
                if (d21 < -2.5 || d21 > 8.0) return false;
            }

            if (ipoFilters.lockin_filter === 'clear' && item.lockin_stage && item.lockin_stage !== 'CLEAR') return false;
            if (ipoFilters.lockin_filter === 'soon' && (!item.lockin_stage || item.lockin_stage === 'CLEAR')) return false;
            if (ipoFilters.lockin_filter === 'post-unlock' && !item.post_unlock_hold) return false;

            if (ipoFilters.signal_filter !== 'all') {
                if (ipoFilters.signal_filter === 'converged' && (item.convergence_count || 0) < 2) return false;
                if (ipoFilters.signal_filter === 'rs_nh' && !item.rs_blue_dot) return false;
                if (ipoFilters.signal_filter === 'high_delivery' && !item.has_strong_delivery) return false;
                if (ipoFilters.signal_filter === 'earnings_growth' && !item.has_earnings_growth) return false;
                if (ipoFilters.signal_filter === 'mcs75' && (item.mcs_score === null || item.mcs_score === undefined || item.mcs_score < 75)) return false;
                if (ipoFilters.signal_filter === 'ep_bs' && !item.ep_active && !item.bs_active) return false;
                if (ipoFilters.signal_filter === 'rrg_fav' && !item.rrg_favorable) return false;
                if (ipoFilters.signal_filter === 'news' && (item.news_count || 0) <= 0) return false;
            }

            if (volTokens.length) {
                let matchedVol = false;
                for (const va of volTokens) {
                    if (va === 'ppv' && item.is_blue_bar) { matchedVol = true; break; }
                    if (va === 'vol-surge' && item.is_green_bar) { matchedVol = true; break; }
                    if (va === 'dry-vol' && item.is_orange_bar) { matchedVol = true; break; }
                    if (va === 'dry-vol-m' && (item.lowest_vol_period === 'M' || item.lowest_vol_period === 'Q' || item.lowest_vol_period === 'Y')) { matchedVol = true; break; }
                    if (va === 'dry-vol-q' && (item.lowest_vol_period === 'Q' || item.lowest_vol_period === 'Y')) { matchedVol = true; break; }
                    if (va === 'dry-vol-y' && item.lowest_vol_period === 'Y') { matchedVol = true; break; }
                }
                if (!matchedVol) return false;
            }

            const chg = Number(item.change_pct ?? 0);
            if (chgMin !== null && chg < chgMin) return false;
            if (chgMax !== null && chg > chgMax) return false;

            if (rngMin !== null || rngMax !== null) {
                const dr = item.day_range_pct !== null && item.day_range_pct !== undefined ? Number(item.day_range_pct) : null;
                if (dr === null) { if (rngMin !== null && rngMin > 0) return false; }
                else {
                    if (rngMin !== null && dr < rngMin) return false;
                    if (rngMax !== null && dr > rngMax) return false;
                }
            }

            if (q) {
                const hit =
                    String(item.ticker || '').toUpperCase().includes(q) ||
                    String(item.company_name || '').toUpperCase().includes(q) ||
                    String(item.sector || '').toUpperCase().includes(q) ||
                    String(item.setup_type || '').toUpperCase().includes(q) ||
                    String(item.pattern_name || '').toUpperCase().includes(q);
                if (!hit) return false;
            }
            if (window.NseRisk && window.NseRisk.getExcludeRisky('ipo') && window.NseRisk.isRisky(item.ticker)) {
                return false;
            }
            return true;
        });
    }

    window.toggleIpoExcludeRisky = function () {
        if (!window.NseRisk) return;
        const next = !window.NseRisk.getExcludeRisky('ipo');
        window.NseRisk.setExcludeRisky('ipo', next);
        applyFiltersAndRender();
    };

    if (window.NseRisk && typeof window.NseRisk.onReady === 'function') {
        window.NseRisk.onReady(() => {
            if (ipoUniverseData && ipoUniverseData.length) applyFiltersAndRender();
        });
    }

    function applyFiltersAndRender() {
        const prePreset = getPrePresetFiltered();
        if (window.NseRisk) {
            const ex = window.NseRisk.getExcludeRisky('ipo');
            const hiddenRisky = ex ? ipoUniverseData.filter(x => window.NseRisk.isRisky(x.ticker)).length : 0;
            window.NseRisk.updateExcludeBtn('ipo-exclude-risky-btn', ex, hiddenRisky);
        }

        // Update Playbook Counters
        const setCount = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = String(val);
        };
        setCount('ipo-preset-count-all', prePreset.length);
        setCount('ipo-preset-count-fresh', prePreset.filter(x => x.preset_fresh_30d || (x.days_since_listing ?? 999) <= 30).length);
        setCount('ipo-preset-count-pivot', prePreset.filter(x => x.preset_near_pivot).length);
        setCount('ipo-preset-count-breakout', prePreset.filter(x => x.preset_breakout_ready).length);
        setCount('ipo-preset-count-base', prePreset.filter(x => x.ipo_base_reclaim).length);
        setCount('ipo-preset-count-vdu', prePreset.filter(x => x.preset_vdu_pullback).length);
        setCount('ipo-preset-count-ppv', prePreset.filter(x => x.preset_power_ppv).length);
        setCount('ipo-preset-count-coil', prePreset.filter(x => x.preset_tight_coil).length);
        setCount('ipo-preset-count-unlock', prePreset.filter(x => x.post_unlock_hold).length);

        let list = prePreset.filter(x => matchesPreset(x, ipoFilters.swing_preset));
        if (ipoFilters.phase !== 'all') {
            list = list.filter(x => x.momentum_phase === ipoFilters.phase);
        }

        const field = ipoFilters.sort_by || 'swing_score';
        const dir = ipoFilters.order === 'asc' ? 1 : -1;
        const getSortVal = (row) => {
            if (field === 'swing_score') return row.swing_score_exact ?? row.swing_score;
            if (field === 'lockin_days_remaining') return row.lockin_milestones?.next_days_left ?? null;
            return row[field];
        };
        list.sort((a, b) => {
            const aKey = getSortVal(a);
            const bKey = getSortVal(b);
            if (typeof aKey === 'string' || typeof bKey === 'string') {
                const aEmpty = aKey === null || aKey === undefined || aKey === '';
                const bEmpty = bKey === null || bKey === undefined || bKey === '';
                if (aEmpty && bEmpty) return 0;
                if (aEmpty) return 1;
                if (bEmpty) return -1;
                return String(aKey).localeCompare(String(bKey)) * dir;
            }
            const aNull = aKey === null || aKey === undefined || isNaN(Number(aKey));
            const bNull = bKey === null || bKey === undefined || isNaN(Number(bKey));
            if (aNull && bNull) return 0;
            if (aNull) return 1;
            if (bNull) return -1;
            return (Number(aKey) - Number(bKey)) * dir;
        });

        ipoFilteredData = list;
        renderKpiStrip();
        renderIpoTable();

        // Keep inspector synced with a valid stock
        if (!ipoSelectedTicker || !ipoUniverseData.some(x => cleanSym(x.ticker) === ipoSelectedTicker)) {
            if (ipoFilteredData.length) {
                ipoSelectedTicker = cleanSym(ipoFilteredData[0].ticker);
                renderDockedInspector(ipoSelectedTicker);
            } else {
                renderEmptyInspector();
            }
        } else {
            highlightSelectedRow();
        }
    }

    // ── 1. Unified 8-Cell KPI & Appetite Strip ──────────────────────────────
    function renderKpiStrip() {
        const container = document.getElementById('ipo-kpi-strip');
        if (!container) return;

        const total = ipoUniverseData.length;
        const hot = ipoUniverseData.filter(x => x.momentum_phase === 'HOT').length;
        const stable = ipoUniverseData.filter(x => x.momentum_phase === 'STABLE').length;
        const aboveList = ipoAppetiteSummary?.pct_above_listing ?? (total ? Math.round(ipoUniverseData.filter(x => (x.current_vs_listing_pct ?? 0) > 0).length / total * 100) : 0);
        const above21 = ipoAppetiteSummary?.pct_above_ema21 ?? (total ? Math.round(ipoUniverseData.filter(x => x.current_price >= x.ema_21).length / total * 100) : 0);
        const nearPivot = ipoUniverseData.filter(x => x.preset_near_pivot).length;
        const cliffs = ipoUniverseData.filter(x => x.lockin_stage && x.lockin_stage !== 'CLEAR').length;
        const baseReclaim = ipoUniverseData.filter(x => x.ipo_base_reclaim).length;

        const isAll = ipoFilters.phase === 'all' && ipoFilters.swing_preset === 'all' && ipoFilters.lockin_filter === 'all' && ipoFilters.signal_filter === 'all' && !ipoFilters.min_turnover && !ipoFilters.not_extended && ipoFilters.sector === 'all' && ipoFilters.cohort === 'all' && ipoFilters.days === 'all';
        const isHot = ipoFilters.phase === 'HOT';
        const isStable = ipoFilters.phase === 'STABLE';
        const isPivot = ipoFilters.swing_preset === 'near-pivot';
        const isCliff = ipoFilters.lockin_filter === 'soon';
        const isBase = ipoFilters.swing_preset === 'ipo-base';

        container.innerHTML = `
            <button type="button" class="ipo-kpi-cell ${isAll ? 'active' : ''}" onclick="window.ipoKpiAction('all')" title="Show all 18-Month Mainboard IPOs">
                <span class="ipo-kpi-label">18M Universe</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value">${total}</span>
                    <span class="ipo-kpi-sub">NSE/BSE</span>
                </div>
            </button>
            <button type="button" class="ipo-kpi-cell ${isHot ? 'active' : ''}" onclick="window.ipoKpiAction('HOT')" title="Filter to HOT momentum phase IPOs">
                <span class="ipo-kpi-label">HOT Phase</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value" style="color:#22c55e;">${hot}</span>
                    <span class="ipo-kpi-sub">${total ? Math.round(hot / total * 100) : 0}%</span>
                </div>
            </button>
            <button type="button" class="ipo-kpi-cell ${isStable ? 'active' : ''}" onclick="window.ipoKpiAction('STABLE')" title="Filter to STABLE base-building IPOs">
                <span class="ipo-kpi-label">STABLE Phase</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value" style="color:#38bdf8;">${stable}</span>
                    <span class="ipo-kpi-sub">${total ? Math.round(stable / total * 100) : 0}%</span>
                </div>
            </button>
            <div class="ipo-kpi-cell ipo-kpi-static" title="Percentage of 18M IPOs trading above Listing-Day Close">
                <span class="ipo-kpi-label">Above List Close</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value" style="color:${aboveList >= 50 ? '#22c55e' : '#f59e0b'};">${aboveList}%</span>
                    <span class="ipo-kpi-sub">Appetite</span>
                </div>
            </div>
            <div class="ipo-kpi-cell ipo-kpi-static" title="Percentage of 18M IPOs holding above rising 21-Day EMA">
                <span class="ipo-kpi-label">Above 21 EMA</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value" style="color:${above21 >= 50 ? '#38bdf8' : '#f59e0b'};">${above21}%</span>
                    <span class="ipo-kpi-sub">Trend</span>
                </div>
            </div>
            <button type="button" class="ipo-kpi-cell ${isPivot ? 'active' : ''}" onclick="window.ipoKpiAction('near-pivot')" title="Filter to IPOs within 2.5% of actionable Buy Pivot">
                <span class="ipo-kpi-label">Near Pivot ≤2.5%</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value" style="color:#38bdf8;">${nearPivot}</span>
                    <span class="ipo-kpi-sub">Actionable</span>
                </div>
            </button>
            <button type="button" class="ipo-kpi-cell ${isCliff ? 'active' : ''}" onclick="window.ipoKpiAction('lockin-soon')" title="Filter to IPOs approaching SEBI 30D/90D/180D lock-in unlock within 14D">
                <span class="ipo-kpi-label">14D Lock-In Cliffs</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value" style="color:#f59e0b;">${cliffs}</span>
                    <span class="ipo-kpi-sub">SEBI Supply</span>
                </div>
            </button>
            <button type="button" class="ipo-kpi-cell ${isBase ? 'active' : ''}" onclick="window.ipoKpiAction('ipo-base')" title="Filter to IPO Base / Listing-Day High Reclaim & Near-ATH setups">
                <span class="ipo-kpi-label">IPO Base / ATH</span>
                <div class="ipo-kpi-val-row">
                    <span class="ipo-kpi-value" style="color:#a855f7;">${baseReclaim}</span>
                    <span class="ipo-kpi-sub">Leaders</span>
                </div>
            </button>
        `;
    }

    window.ipoKpiAction = function (action) {
        if (action === 'all') {
            window.resetAllIPOFilters();
            return;
        }
        if (action === 'HOT' || action === 'STABLE') {
            ipoFilters.phase = ipoFilters.phase === action ? 'all' : action;
        } else if (action === 'near-pivot') {
            ipoFilters.swing_preset = ipoFilters.swing_preset === 'near-pivot' ? 'all' : 'near-pivot';
            syncPlaybookButtonsUI();
        } else if (action === 'ipo-base') {
            ipoFilters.swing_preset = ipoFilters.swing_preset === 'ipo-base' ? 'all' : 'ipo-base';
            syncPlaybookButtonsUI();
        } else if (action === 'lockin-soon') {
            ipoFilters.lockin_filter = ipoFilters.lockin_filter === 'soon' ? 'all' : 'soon';
            const sel = document.getElementById('ipo-filter-lockin');
            if (sel) sel.value = ipoFilters.lockin_filter;
        }
        applyFiltersAndRender();
    };

    // ── 2. Actionable Setup Rail (Zero Native Scrollbar) ────────────────────
    window.setIPOSetupRailMode = function (mode) {
        ipoSetupRailMode = mode;
        document.querySelectorAll('#view-ipo .ipo-rail-tab[data-setup-mode]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.setupMode === mode);
        });
        const rail = document.getElementById('ipo-setup-rail');
        if (rail) rail.scrollLeft = 0;
        renderSetupRail();
    };

    function renderSetupRail() {
        const rail = document.getElementById('ipo-setup-rail');
        if (!rail) return;
        if (!ipoUniverseData.length) {
            rail.innerHTML = '<span style="font-size:0.72rem; color:var(--ipo-text-muted);">Loading actionable IPO setups...</span>';
            return;
        }

        let items = [];
        if (ipoSetupRailMode === 'pivot') {
            items = [...ipoUniverseData]
                .filter(x => x.momentum_phase !== 'BROKEN' && x.dist_to_pivot_pct !== null && x.dist_to_pivot_pct !== undefined && x.dist_to_pivot_pct <= 4.5 && x.current_price >= x.ema_21)
                .sort((a, b) => (a.dist_to_pivot_pct ?? 99) - (b.dist_to_pivot_pct ?? 99) || (b.swing_score_exact || 0) - (a.swing_score_exact || 0))
                .slice(0, 14);
        } else if (ipoSetupRailMode === 'fresh') {
            items = [...ipoUniverseData]
                .filter(x => (x.days_since_listing ?? 999) <= 30)
                .sort((a, b) => (a.days_since_listing ?? 999) - (b.days_since_listing ?? 999) || (b.swing_score_exact || 0) - (a.swing_score_exact || 0))
                .slice(0, 14);
        } else if (ipoSetupRailMode === 'base') {
            items = [...ipoUniverseData]
                .filter(x => x.ipo_base_reclaim)
                .sort((a, b) => (b.swing_score_exact || 0) - (a.swing_score_exact || 0) || (b.current_vs_listing_pct || 0) - (a.current_vs_listing_pct || 0))
                .slice(0, 14);
        } else if (ipoSetupRailMode === 'lockin') {
            items = [...ipoUniverseData]
                .filter(x => x.lockin_stage && x.lockin_stage !== 'CLEAR')
                .sort((a, b) => (a.lockin_days_remaining ?? 99) - (b.lockin_days_remaining ?? 99))
                .slice(0, 14);
        } else {
            items = [...ipoUniverseData]
                .filter(x => (x.convergence_count || 0) >= 2)
                .sort((a, b) => (b.convergence_count || 0) - (a.convergence_count || 0) || (b.swing_score_exact || 0) - (a.swing_score_exact || 0))
                .slice(0, 14);
        }

        if (!items.length) {
            rail.innerHTML = '<span style="font-size:0.72rem; color:var(--ipo-text-muted);">No matching IPOs in this setup bucket right now.</span>';
            syncIpoRails();
            return;
        }

        rail.innerHTML = items.map(s => {
            const sym = cleanSym(s.ticker);
            const selected = ipoSelectedTicker === sym ? 'selected' : '';
            let metricHtml = '';
            if (ipoSetupRailMode === 'pivot') {
                const dist = Number(s.dist_to_pivot_pct ?? 0);
                metricHtml = `<span style="color:${dist <= 1.0 ? '#22c55e' : '#38bdf8'};">${dist <= 0.8 ? 'AT PIVOT' : dist.toFixed(1) + '% to PIV'}</span>`;
            } else if (ipoSetupRailMode === 'fresh') {
                const chg = Number(s.change_pct ?? 0);
                metricHtml = `<span style="color:#38bdf8;">${escHtml(fmtIpoDate(s.listing_date))}</span> <span style="color:${chg >= 0 ? '#22c55e' : '#ef4444'};">${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%</span>`;
            } else if (ipoSetupRailMode === 'base') {
                const pl = Number(s.current_vs_listing_pct ?? 0);
                metricHtml = `<span style="color:#a855f7;">${pl >= 0 ? '+' : ''}${pl.toFixed(1)}% list</span>`;
            } else if (ipoSetupRailMode === 'lockin') {
                metricHtml = `<span style="color:#f59e0b;">${escHtml(s.lockin_label || (s.lockin_days_remaining + 'd'))}</span>`;
            } else {
                const tags = [];
                if (s.mcs_score >= 75) tags.push(`MCS ${s.mcs_score}`);
                if (s.ep_active) tags.push('EP');
                if (s.bs_active) tags.push('BS');
                if (s.rrg_favorable) tags.push(s.rrg_quadrant === 'Leading' ? 'LEAD' : 'IMPR');
                if ((s.news_count || 0) > 0) tags.push('NEWS');
                metricHtml = `<span style="color:#fbbf24;">${s.convergence_count}x</span> <span class="ipo-sig">${tags.slice(0, 2).join('·')}</span>`;
            }

            return `
                <button type="button" class="ipo-setup-chip ${selected}" onclick="window.selectIPORow('${escHtml(sym)}', true)">
                    <span class="ipo-chip-sym">${escHtml(sym)}</span>
                    <span class="ipo-chip-metric" style="color:${swingColor(s.swing_score)}; font-weight:700;">${s.swing_score}/10</span>
                    <span class="ipo-chip-metric">${metricHtml}</span>
                </button>
            `;
        }).join('');
        syncIpoRails();
    }

    // ── 3. Collapsible SEBI Lock-In Cliff Calendar & Cohort Radar ───────────
    function applyRadarCollapseUI(animate = false) {
        const body = document.getElementById('ipo-radar-body');
        const chev = document.getElementById('ipo-radar-chevron');
        if (chev) chev.style.transform = ipoRadarExpanded ? 'rotate(180deg)' : 'rotate(0deg)';
        if (body && animate && window.motionAccordion?.animateCollapse) {
            window.motionAccordion.animateCollapse(body, ipoRadarExpanded, {
                collapsedClass: 'collapsed',
                onAfterOpen: syncIpoRails,
            });
        } else {
            if (body) body.classList.toggle('collapsed', !ipoRadarExpanded);
            if (ipoRadarExpanded) syncIpoRails();
        }
    }

    window.toggleIPORadarPanel = function () {
        ipoRadarExpanded = !ipoRadarExpanded;
        storage.set('ipo_radar_expanded_v1', String(ipoRadarExpanded));
        applyRadarCollapseUI(true);
    };

    window.setIPORadarTab = function (tab, e) {
        if (e) e.stopPropagation();
        ipoRadarTab = tab;
        if (!ipoRadarExpanded) {
            ipoRadarExpanded = true;
            storage.set('ipo_radar_expanded_v1', 'true');
            applyRadarCollapseUI();
        }
        document.querySelectorAll('#view-ipo .ipo-rail-tab[data-radar-tab]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.radarTab === tab);
        });
        renderRadarPanel();
    };

    function renderRadarPanel() {
        const summaryEl = document.getElementById('ipo-radar-summary-text');
        const lockinPane = document.getElementById('ipo-radar-lockins-pane');
        const cohortPane = document.getElementById('ipo-radar-cohorts-pane');
        const lockinRail = document.getElementById('ipo-lockin-calendar-rail');
        const cohortGrid = document.getElementById('ipo-cohort-grid');
        const sectorRail = document.getElementById('ipo-sector-rail');

        const urgent14 = ipoUpcomingLockins.filter(x => x.days_left >= 0 && x.days_left <= 14);
        const topSector = ipoSectorSummary[0];
        if (summaryEl) {
            const parts = [];
            if (urgent14.length) {
                parts.push(`${urgent14.length} unlocking ≤14D (next: ${urgent14[0].clean_ticker} ${urgent14[0].stage} in ${urgent14[0].days_left}d)`);
            } else {
                parts.push(`${ipoUpcomingLockins.length} lock-in events in 30D window`);
            }
            if (topSector) {
                parts.push(`Top Sector: ${topSector.sector} (${topSector.avg_swing}/10)`);
            }
            summaryEl.textContent = parts.join(' · ');
        }

        if (lockinPane) lockinPane.style.display = ipoRadarTab === 'lockins' ? 'block' : 'none';
        if (cohortPane) cohortPane.style.display = ipoRadarTab === 'cohorts' ? 'flex' : 'none';

        if (lockinRail) {
            if (!ipoUpcomingLockins.length) {
                lockinRail.innerHTML = '<span style="font-size:0.72rem; color:var(--ipo-text-muted);">No SEBI 30D / 90D / 180D lock-in expiries within the 30-day calendar window.</span>';
            } else {
                lockinRail.innerHTML = ipoUpcomingLockins.map(ev => {
                    const isPassed = ev.days_left < 0;
                    const isUrgent = ev.days_left >= 0 && ev.days_left <= 7;
                    const badgeCls = isPassed ? 'ipo-sig-clear' : (isUrgent ? 'ipo-sig-warn' : 'ipo-sig-stable');
                    const countdownTxt = isPassed ? `Passed ${Math.abs(ev.days_left)}d ago` : (ev.days_left === 0 ? 'Unlocks Today' : `In ${ev.days_left}d`);
                    const emaTxt = ev.above_ema21 ? '<span style="color:#22c55e;">Above 21 EMA</span>' : '<span style="color:#ef4444;">Below 21 EMA</span>';
                    return `
                        <div class="ipo-lockin-card ${isPassed ? 'passed' : (isUrgent ? 'urgent' : '')}" onclick="window.selectIPORow('${escHtml(ev.clean_ticker)}', true, 'lockin')">
                            <div class="ipo-lockin-top">
                                <span class="ipo-chip-sym">${escHtml(ev.clean_ticker)}</span>
                                <span class="ipo-sig ${badgeCls}">${escHtml(ev.stage)} · ${countdownTxt}</span>
                            </div>
                            <div style="font-size:0.68rem; color:var(--ipo-text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escHtml(ev.company_name || '')}</div>
                            <div class="ipo-lockin-meta">
                                <span>Date: ${escHtml(ev.unlock_date || '-')}</span>
                                ${emaTxt}
                            </div>
                            <div class="ipo-lockin-meta">
                                <span>₹${Number(ev.current_price || 0).toFixed(1)} · Swing ${ev.swing_score}/10</span>
                                <span style="color:${(ev.change_pct || 0) >= 0 ? '#22c55e' : '#ef4444'};">${(ev.change_pct || 0) >= 0 ? '+' : ''}${Number(ev.change_pct || 0).toFixed(1)}%</span>
                            </div>
                        </div>
                    `;
                }).join('');
            }
        }

        if (cohortGrid) {
            cohortGrid.innerHTML = ipoCohortSummary.map(c => {
                const active = ipoFilters.cohort === c.key ? 'active' : '';
                const retCol = c.avg_return >= 0 ? '#22c55e' : '#ef4444';
                return `
                    <div class="ipo-cohort-card ${active}" onclick="window.selectIPOCohort('${escHtml(c.key)}')">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
                            <span style="font-size:0.72rem; font-weight:700; color:var(--ipo-text);">${escHtml(c.label)}</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.68rem; color:var(--ipo-text-muted);">${c.count} IPOs</span>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:baseline; font-family:var(--ipo-mono); font-size:0.74rem;">
                            <span style="color:${retCol}; font-weight:700;">${c.avg_return >= 0 ? '+' : ''}${c.avg_return}% avg</span>
                            <span style="font-size:0.66rem; color:var(--ipo-text-secondary);">${c.pct_above_ema21}% &gt;21E</span>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px; font-size:0.64rem; color:var(--ipo-text-muted); font-family:var(--ipo-mono);">
                            <span>HOT: ${c.hot_count}</span>
                            <span>${c.top_ticker ? 'Top: ' + escHtml(c.top_ticker) : '—'}</span>
                        </div>
                    </div>
                `;
            }).join('');
        }

        if (sectorRail) {
            sectorRail.innerHTML = ipoSectorSummary.map(sec => {
                const isSelected = ipoFilters.sector !== 'all' && ipoFilters.sector.toUpperCase() === sec.sector.toUpperCase();
                const rrgBadge = sec.rrg_quadrant ? `<span class="ipo-sig ${rrgTagClass(sec.rrg_quadrant)}">${escHtml(sec.rrg_quadrant)}</span>` : '';
                return `
                    <div class="ipo-sector-tile ${isSelected ? 'active' : ''}" onclick="window.selectIPOSector('${escHtml(sec.sector)}')">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:3px;">
                            <span style="font-size:0.72rem; font-weight:700; color:var(--ipo-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escHtml(sec.sector)}</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.72rem; font-weight:700; color:${swingColor(sec.avg_swing)};">${sec.avg_swing}</span>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; font-family:var(--ipo-mono); font-size:0.65rem; color:var(--ipo-text-muted);">
                            <span>${sec.count} IPOs · ${sec.avg_return >= 0 ? '+' : ''}${sec.avg_return}%</span>
                            ${rrgBadge}
                        </div>
                    </div>
                `;
            }).join('');
        }

        syncIpoRails();
    }

    window.selectIPOCohort = function (key) {
        const nextCohort = (key === 'all' || ipoFilters.cohort === key) ? 'all' : key;
        ipoFilters.cohort = nextCohort;
        ipoFilters.days = 'all';
        const sel = document.getElementById('ipo-filter-age');
        if (sel) sel.value = 'all';
        const badge = document.getElementById('ipo-active-cohort-tag');
        if (badge) {
            if (nextCohort !== 'all' && COHORT_RANGES[nextCohort]) {
                badge.textContent = `Cohort: ${COHORT_RANGES[nextCohort].label} ✕`;
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        }
        renderRadarPanel();
        applyFiltersAndRender();
    };

    window.selectIPOSector = function (sector) {
        ipoFilters.sector = (ipoFilters.sector !== 'all' && ipoFilters.sector.toUpperCase() === sector.toUpperCase()) ? 'all' : sector;
        const badge = document.getElementById('ipo-active-sector-tag');
        if (badge) {
            if (ipoFilters.sector !== 'all') {
                badge.textContent = `Sector: ${ipoFilters.sector} ✕`;
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        }
        renderRadarPanel();
        applyFiltersAndRender();
    };

    // ── 4. Columns, Lenses & Sortable High-Density Table ────────────────────
    window.applyIPOColumnLens = function (lensKey) {
        activeLens = IPO_COLUMN_LENSES[lensKey] ? lensKey : 'execution';
        storage.set('momentumscan_ipo_lens_v2', activeLens);
        const visSet = new Set(IPO_COLUMN_LENSES[activeLens]);
        ipoColumns.forEach(c => { c.visible = visSet.has(c.id); });
        saveColumnsConfig();

        document.querySelectorAll('#ipo-view-lens-group .ipo-seg-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.lens === activeLens);
        });
        renderTableHeader();
        renderIpoTable();
        renderColumnsDropdown();
    };

    window.moveIPOColumn = function (colId, delta) {
        const idx = ipoColumns.findIndex(c => c.id === colId);
        const target = idx + delta;
        if (idx < 0 || target < 0 || target >= ipoColumns.length) return;
        const tmp = ipoColumns[idx];
        ipoColumns[idx] = ipoColumns[target];
        ipoColumns[target] = tmp;
        saveColumnsConfig();
        renderTableHeader();
        renderIpoTable();
        renderColumnsDropdown();
    };

    function renderColumnsDropdown() {
        const list = document.getElementById('ipo-columns-list');
        if (!list) return;
        list.innerHTML = ipoColumns.map((c, idx) => `
            <div class="ipo-col-row">
                <label class="ipo-col-label">
                    <input type="checkbox" class="ipo-col-chk" data-col-id="${c.id}" ${c.visible ? 'checked' : ''}>
                    <span>${escHtml(c.label)}</span>
                </label>
                <div style="display:flex; gap:3px;">
                    <button type="button" class="ipo-col-move-btn" onclick="window.moveIPOColumn('${c.id}', -1)" ${idx === 0 ? 'disabled style="opacity:0.35;"' : ''} title="Move up">▲</button>
                    <button type="button" class="ipo-col-move-btn" onclick="window.moveIPOColumn('${c.id}', 1)" ${idx === ipoColumns.length - 1 ? 'disabled style="opacity:0.35;"' : ''} title="Move down">▼</button>
                </div>
            </div>
        `).join('');

        list.querySelectorAll('.ipo-col-chk').forEach(cb => {
            cb.addEventListener('change', (e) => {
                const col = ipoColumns.find(x => x.id === e.target.dataset.colId);
                if (col) {
                    col.visible = e.target.checked;
                    saveColumnsConfig();
                    renderTableHeader();
                    renderIpoTable();
                }
            });
        });
    }

    function renderTableHeader() {
        const tr = document.getElementById('ipo-table-head-row');
        if (!tr) return;
        const visible = ipoColumns.filter(c => c.visible);
        if (!visible.length) {
            tr.innerHTML = '<th style="text-align:center;">No columns visible — open Columns menu</th>';
            return;
        }
        tr.innerHTML = visible.map(col => {
            const isSorted = col.sortKey && ipoFilters.sort_by === col.sortKey;
            const icon = isSorted ? (ipoFilters.order === 'asc' ? '▲' : '▼') : '⇅';
            return `
                <th class="${col.sortKey ? 'sortable-header' : ''} ${isSorted ? 'sorted' : ''}"
                    data-col-id="${col.id}"
                    ${col.sortKey ? `data-sort="${col.sortKey}"` : ''}
                    draggable="true"
                    style="cursor:pointer; ${col.minWidth ? `min-width:${col.minWidth};` : ''}"
                    title="${escHtml(col.title || ('Sort by ' + col.label + ' or drag to reorder'))}">
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:4px;">
                        <span>${escHtml(col.label)}</span>
                        ${col.sortKey ? `<span style="opacity:${isSorted ? 1 : 0.4}; font-size:0.58rem;">${icon}</span>` : ''}
                    </div>
                </th>
            `;
        }).join('');

        bindHeaderEvents();
        if (typeof window.syncAstryxTableEnhancements === 'function') window.syncAstryxTableEnhancements('ipo-table');
    }

    function bindHeaderEvents() {
        const ths = document.querySelectorAll('#ipo-table thead th');
        ths.forEach(th => {
            const colId = th.dataset.colId;
            if (!colId) return;

            th.addEventListener('click', () => {
                if (th.classList.contains('was-dragged')) {
                    th.classList.remove('was-dragged');
                    return;
                }
                const key = th.dataset.sort;
                if (!key) return;
                if (ipoFilters.sort_by === key) {
                    ipoFilters.order = ipoFilters.order === 'desc' ? 'asc' : 'desc';
                } else {
                    ipoFilters.sort_by = key;
                    ipoFilters.order = (key === 'dist_to_pivot_pct' || key === 'stop_risk_pct' || key === 'lockin_days_remaining') ? 'asc' : 'desc';
                }
                renderTableHeader();
                applyFiltersAndRender();
            });

            th.addEventListener('dragstart', (e) => {
                draggedColId = colId;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', colId);
            });
            th.addEventListener('dragover', (e) => {
                e.preventDefault();
                if (!draggedColId || draggedColId === colId) return;
                const rect = th.getBoundingClientRect();
                const left = e.clientX < rect.left + rect.width / 2;
                th.classList.toggle('drag-over-left', left);
                th.classList.toggle('drag-over-right', !left);
            });
            th.addEventListener('dragleave', () => {
                th.classList.remove('drag-over-left', 'drag-over-right');
            });
            th.addEventListener('drop', (e) => {
                e.preventDefault();
                th.classList.remove('drag-over-left', 'drag-over-right');
                if (!draggedColId || draggedColId === colId) return;
                const rect = th.getBoundingClientRect();
                const insertBefore = e.clientX < rect.left + rect.width / 2;
                const fromIdx = ipoColumns.findIndex(c => c.id === draggedColId);
                if (fromIdx < 0) return;
                const [moved] = ipoColumns.splice(fromIdx, 1);
                let toIdx = ipoColumns.findIndex(c => c.id === colId);
                if (!insertBefore) toIdx += 1;
                ipoColumns.splice(toIdx, 0, moved);
                saveColumnsConfig();
                renderTableHeader();
                renderIpoTable();
                renderColumnsDropdown();
                th.classList.add('was-dragged');
                setTimeout(() => th.classList.remove('was-dragged'), 250);
            });
            th.addEventListener('dragend', () => {
                draggedColId = null;
                ths.forEach(h => h.classList.remove('drag-over-left', 'drag-over-right'));
            });
        });
    }

    function renderSignalTags(item) {
        const parts = [];
        if (item.mcs_score !== null && item.mcs_score !== undefined) {
            const cls = item.mcs_score >= 75 ? 'ipo-sig-hot' : 'ipo-sig-mcs';
            parts.push(`<span class="ipo-sig ${cls}" title="Momentum Confidence Score: ${item.mcs_score}/100">MCS ${item.mcs_score}</span>`);
        }
        if (item.rs_blue_dot) {
            parts.push(`<span class="ipo-sig ipo-sig-bs" title="Relative Strength New High vs ${escHtml(item.benchmark || 'Nifty 500')}${item.rs_20d_alpha_pct != null ? ' (20D Alpha ' + (item.rs_20d_alpha_pct >= 0 ? '+' : '') + item.rs_20d_alpha_pct + '%)' : ''}">RS NH</span>`);
        }
        if (item.ipo_u_reclaim) {
            parts.push(`<span class="ipo-sig ipo-sig-ep" title="IPO-U Setup: Reclaiming Day-1 Listing High (₹${Number(item.listing_day_high || 0).toFixed(0)})">IPO-U</span>`);
        } else if (item.ipo_base_reclaim) {
            parts.push(`<span class="ipo-sig ipo-sig-hot" title="IPO Base / Near-ATH Leader">BASE</span>`);
        }
        if (item.ep_active) {
            parts.push(`<span class="ipo-sig ipo-sig-ep" title="Active Episodic Pivot${item.ep_gap_pct != null ? ' (' + item.ep_gap_pct + '% gap)' : ''}">EP</span>`);
        }
        if (item.bs_active) {
            parts.push(`<span class="ipo-sig ipo-sig-bs" title="Active Bull Snort Accumulation">BS</span>`);
        }
        if (item.has_earnings_growth && item.latest_earnings) {
            const pat = item.latest_earnings.net_profit_yoy_pct;
            const rev = item.latest_earnings.revenue_yoy_pct;
            const lbl = pat != null && pat >= 20 ? `PAT +${Math.round(pat)}%` : `REV +${Math.round(rev || 0)}%`;
            parts.push(`<span class="ipo-sig ipo-sig-hot" title="Post-IPO Quarterly Growth (${escHtml(item.latest_earnings.quarter || 'Latest Q')})">${lbl}</span>`);
        }
        if (item.has_strong_delivery) {
            const dVal = Math.round(Number(item.delivery_5d_avg_pct ?? item.delivery_pct ?? 0));
            if (dVal >= 55) {
                parts.push(`<span class="ipo-sig ipo-sig-stable" title="5D Avg NSE Delivery: ${dVal}%">DEL ${dVal}%</span>`);
            }
        }
        if (item.rrg_quadrant) {
            const qShort = item.rrg_quadrant === 'Leading' ? 'LEAD' : item.rrg_quadrant === 'Improving' ? 'IMPR' : item.rrg_quadrant === 'Weakening' ? 'WEAK' : 'LAG';
            parts.push(`<span class="ipo-sig ${rrgTagClass(item.rrg_quadrant)}" title="Sector RRG Quadrant: ${escHtml(item.rrg_quadrant)}">${qShort}</span>`);
        }
        if ((item.news_count || 0) > 0) {
            parts.push(`<span class="ipo-sig ipo-sig-news" title="${item.news_count} NSE news catalysts (${escHtml(item.news_top_catalyst || 'Catalyst')})">NEWS ${item.news_count}</span>`);
        }
        return parts.length ? `<div class="ipo-sig-wrap">${parts.slice(0, 4).join('')}</div>` : '<span style="color:var(--ipo-text-muted);">—</span>';
    }

    function getCellHTML(item, colId) {
        const sym = cleanSym(item.ticker);
        switch (colId) {
            case 'ticker': {
                const isArmed = ipoArmedAlertsMap.has(sym);
                const pivot = Number(item.buy_pivot || item.current_price || 0);
                const adtv = Number(item.avg_turnover_20d_cr ?? 0);
                const liqTxt = adtv > 0 ? ` · ₹${adtv >= 10 ? adtv.toFixed(0) : adtv.toFixed(1)}Cr` : '';
                const exchBadge = String(item.exchange || '').toUpperCase() === 'BSE'
                    ? '<span style="color:#f59e0b; font-weight:700;">BSE</span> · '
                    : '';
                return `
                    <td>
                        <div class="ipo-sym-cell">
                            <div class="ipo-sym-top">
                                <span class="ipo-sym-ticker">${escHtml(sym)}</span>
                                ${window.NseRisk ? window.NseRisk.renderInlineTags(sym, { maxTags: 2 }) : ''}
                                <span class="ipo-sig ${phaseTagClass(item.momentum_phase)}" style="font-size:0.56rem; padding:0 4px;">${escHtml(item.momentum_phase || '-')}</span>
                                <button type="button" class="ipo-row-icon-btn ${isArmed ? 'armed' : ''}" onclick="window.toggleIPOPivotAlert('${escHtml(sym)}', ${pivot}, event)" title="${isArmed ? 'Disarm Pivot Alert' : 'Arm Buy Pivot Alert @ ₹' + pivot.toFixed(2)}">
                                    <i data-lucide="bell" style="width:11px; height:11px;"></i>
                                </button>
                                <button type="button" class="ipo-row-icon-btn ${item.in_watchlist ? 'saved' : ''}" onclick="event.stopPropagation(); window.quickAddIPOTowatchlist('${escHtml(item.ticker)}', event)" title="Add to Watchlist">
                                    <i data-lucide="bookmark-plus" style="width:11px; height:11px;"></i>
                                </button>
                            </div>
                            <div class="ipo-sym-sub">${exchBadge}${window.StockTaxonomy ? window.StockTaxonomy.renderInline(sym, { fallbackSector: item.sector || 'General' }) : escHtml(item.sector || 'General')} · ${item.days_since_listing || 0}d${liqTxt}</div>
                        </div>
                    </td>
                `;
            }
            case 'current_price':
                return `<td style="font-family:var(--ipo-mono); font-weight:700; color:var(--ipo-text);">₹${Number(item.current_price || 0).toFixed(2)}</td>`;
            case 'change_pct': {
                const chg = Number(item.change_pct ?? 0);
                const col = chg >= 0 ? '#22c55e' : '#ef4444';
                return `<td style="font-family:var(--ipo-mono); font-weight:600; color:${col};">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</td>`;
            }
            case 'buy_pivot': {
                const piv = Number(item.buy_pivot || item.current_price || 0);
                const dist = Number(item.dist_to_pivot_pct ?? 0);
                const col = dist <= 0.8 && item.momentum_phase !== 'BROKEN' ? '#22c55e' : (dist <= 2.5 ? '#38bdf8' : 'var(--ipo-text-muted)');
                const lbl = dist <= 0.8 && item.momentum_phase !== 'BROKEN' ? 'At Pivot' : `${dist.toFixed(1)}% away`;
                const extBadge = item.entry_quality === 'EXTENDED'
                    ? ' <span class="ipo-sig ipo-sig-warn" style="font-size:0.54rem; padding:0 3px;" title="Extended >10% above 21 EMA — chasing risk">EXT</span>'
                    : '';
                return `
                    <td style="font-family:var(--ipo-mono); line-height:1.25;">
                        <div style="font-weight:700; color:var(--ipo-text);">₹${piv.toFixed(2)}${extBadge}</div>
                        <div style="font-size:0.65rem; font-weight:600; color:${col};">${lbl}</div>
                    </td>
                `;
            }
            case 'stop_loss': {
                const sl = Number(item.stop_loss || 0);
                const risk = Number(item.stop_risk_pct || 0);
                const col = risk <= 4.5 ? '#22c55e' : (risk <= 6.5 ? '#f59e0b' : '#ef4444');
                return `
                    <td style="font-family:var(--ipo-mono); line-height:1.25;">
                        <div style="font-weight:700; color:var(--ipo-text);">₹${sl.toFixed(2)}</div>
                        <div style="font-size:0.65rem; font-weight:600; color:${col};">-${risk.toFixed(1)}%</div>
                    </td>
                `;
            }
            case 'targets_rr': {
                const t2 = Number(item.target_2r || 0);
                const t2p = Number(item.target_2r_pct || 0);
                const t3 = Number(item.target_3r || 0);
                const t3p = Number(item.target_3r_pct || 0);
                return `
                    <td style="font-family:var(--ipo-mono); line-height:1.25;">
                        <div style="font-size:0.73rem; font-weight:700; color:#22c55e;">2R ₹${t2.toFixed(0)} <span style="font-weight:500; opacity:0.85;">+${t2p.toFixed(0)}%</span></div>
                        <div style="font-size:0.64rem; color:var(--ipo-text-muted);">3R ₹${t3.toFixed(0)} +${t3p.toFixed(0)}%</div>
                    </td>
                `;
            }
            case 'ema_base': {
                const stack = item.ema_stack || 'BELOW_TREND';
                const dist21 = Number(item.dist_from_ema21_pct ?? 0);
                let lbl = 'Below 21E';
                let col = 'var(--ipo-text-muted)';
                if (stack === 'BULLISH_STACK') { lbl = '10 > 21E'; col = '#22c55e'; }
                else if (stack === 'PULLBACK_ZONE') { lbl = '10–21E Zone'; col = '#a855f7'; }
                else if (stack === 'RECLAIMING') { lbl = 'Reclaim 21E'; col = '#38bdf8'; }
                const depthStr = item.base_depth_pct != null ? ` · D-${Number(item.base_depth_pct).toFixed(0)}%` : '';
                return `
                    <td style="font-family:var(--ipo-mono); line-height:1.25;">
                        <div style="font-size:0.72rem; font-weight:600; color:${col};">${lbl} <span style="color:${item.entry_quality === 'EXTENDED' ? '#f59e0b' : 'var(--ipo-text-secondary)'};">(${dist21 >= 0 ? '+' : ''}${dist21.toFixed(1)}%)</span></div>
                        <div style="font-size:0.64rem; color:var(--ipo-text-muted);">ADR ${Number(item.adr_14_pct || 0).toFixed(1)}% · 5D ${Number(item.range_5d_pct || 0).toFixed(1)}%${depthStr}</div>
                    </td>
                `;
            }
            case 'signals':
                return `<td>${renderSignalTags(item)}</td>`;
            case 'lockin_catalyst': {
                const isWarn = item.lockin_stage && item.lockin_stage !== 'CLEAR';
                const ms = item.lockin_milestones || {};
                const lockTxt = isWarn ? (item.lockin_label || 'Unlock Soon') : (ms.next_stage && ms.next_stage !== 'ALL_CLEAR' ? `${ms.next_stage} in ${ms.next_days_left}d` : 'All Clear');
                const cls = isWarn ? 'ipo-sig-warn' : (item.post_unlock_hold ? 'ipo-sig-hot' : 'ipo-sig-clear');
                const sub = item.post_unlock_hold
                    ? `Post-${ms.recent_stage} Hold`
                    : (item.latest_earnings ? `${item.latest_earnings.quarter || 'Q'} PAT ${item.latest_earnings.net_profit_yoy_pct ?? '--'}%` : `${item.current_vs_listing_pct >= 0 ? '+' : ''}${Number(item.current_vs_listing_pct || 0).toFixed(1)}% list`);
                return `
                    <td style="line-height:1.28;">
                        <span class="ipo-sig ${cls}">${escHtml(lockTxt)}</span>
                        <div style="font-size:0.64rem; font-family:var(--ipo-mono); color:var(--ipo-text-muted); margin-top:2px;">${escHtml(sub)}</div>
                    </td>
                `;
            }
            case 'swing_score': {
                const sc = Number(item.swing_score || 0);
                const bd = item.swing_breakdown || { base: 0, rs_ema: 0, volume: 0, risk: 0 };
                return `
                    <td style="font-family:var(--ipo-mono); text-align:center; line-height:1.25;">
                        <div style="font-weight:800; font-size:0.84rem; color:${swingColor(sc)};">${sc}/10</div>
                        <div style="font-size:0.6rem; color:var(--ipo-text-muted);">${bd.base}+${bd.rs_ema}+${bd.volume}+${bd.risk}</div>
                    </td>
                `;
            }
            case 'volume': {
                const deliv = item.delivery_5d_avg_pct ?? item.delivery_pct;
                const volTag = item.is_blue_bar ? 'PPV' : (item.is_green_bar ? 'SURGE' : (item.is_orange_bar ? 'DRY' : ''));
                const volCls = item.is_blue_bar ? 'ipo-sig-bs' : (item.is_green_bar ? 'ipo-sig-hot' : 'ipo-sig-warn');
                return `
                    <td style="font-family:var(--ipo-mono); line-height:1.25;">
                        <div style="display:flex; align-items:center; gap:4px;">
                            <span style="font-weight:600;">${fmtVol(item.volume)}</span>
                            ${volTag ? `<span class="ipo-sig ${volCls}" style="font-size:0.56rem;">${volTag}</span>` : ''}
                            ${item.lowest_vol_period ? `<span class="ipo-sig ipo-sig-news" style="font-size:0.56rem;">${escHtml(item.lowest_vol_period)}*</span>` : ''}
                        </div>
                        <div style="font-size:0.64rem; color:var(--ipo-text-muted);">${deliv != null ? `Deliv ${Number(deliv).toFixed(0)}% · ` : ''}${Number(item.rvol_ratio || 1).toFixed(1)}x</div>
                    </td>
                `;
            }
            case 'avg_turnover_20d_cr': {
                const v = Number(item.avg_turnover_20d_cr ?? 0);
                const col = v >= 10 ? '#22c55e' : (v >= 2 ? 'var(--ipo-text)' : '#f59e0b');
                return `<td style="font-family:var(--ipo-mono); font-weight:600; color:${col};">₹${v >= 10 ? v.toFixed(1) : v.toFixed(2)} Cr</td>`;
            }
            case 'market_cap_cr': {
                const mc = item.market_cap_cr;
                if (mc === null || mc === undefined) return '<td style="color:var(--ipo-text-muted);">—</td>';
                return `<td style="font-family:var(--ipo-mono); color:var(--ipo-text-secondary);">₹${Number(mc).toLocaleString('en-IN')} Cr</td>`;
            }
            case 'base_depth_pct': {
                const dp = item.base_depth_pct;
                if (dp === null || dp === undefined) return '<td>—</td>';
                const col = dp <= 25 ? '#22c55e' : (dp <= 38 ? '#38bdf8' : '#ef4444');
                return `<td style="font-family:var(--ipo-mono); font-weight:600; color:${col};">-${Number(dp).toFixed(1)}%</td>`;
            }
            case 'company_name':
                return `<td style="max-width:170px; overflow:hidden; text-overflow:ellipsis;" title="${escHtml(item.company_name || '')}">${escHtml(item.company_name || '-')}</td>`;
            case 'listing_date': {
                const rawDate = item.listing_date || '-';
                const dsl = item.days_since_listing;
                const tip = rawDate !== '-' ? `Listed: ${rawDate}${dsl != null ? ` (${dsl}d ago)` : ''}` : '';
                const ageColor = (dsl != null && dsl <= 30) ? '#38bdf8' : 'var(--ipo-text-muted)';
                return `
                    <td style="font-family:var(--ipo-mono); line-height:1.25;" title="${escHtml(tip)}">
                        <div style="color:var(--ipo-text-secondary); font-weight:600;">${escHtml(fmtIpoDate(rawDate))}</div>
                        ${dsl != null ? `<div style="font-size:0.62rem; color:${ageColor};">${dsl}d ago</div>` : ''}
                    </td>
                `;
            }
            case 'days_since_listing':
                return `<td style="font-family:var(--ipo-mono);">${item.days_since_listing ?? '-'}d</td>`;
            case 'issue_price':
                return `<td style="font-family:var(--ipo-mono);">₹${item.issue_price ?? '-'}</td>`;
            case 'day_range_pct': {
                const pct = Math.max(0, Math.min(100, Number(item.day_range_pct ?? 0)));
                return `
                    <td>
                        <div style="display:flex; align-items:center; gap:6px; font-family:var(--ipo-mono); font-size:0.68rem;">
                            <div style="width:46px; height:4px; background:rgba(148,163,184,0.16); border-radius:2px; overflow:hidden;">
                                <div style="width:${pct}%; height:100%; background:${pct >= 65 ? '#22c55e' : (pct <= 35 ? '#ef4444' : '#38bdf8')};"></div>
                            </div>
                            <span style="color:var(--ipo-text-secondary);">${pct.toFixed(0)}%</span>
                        </div>
                    </td>
                `;
            }
            case 'trend': {
                if (!Array.isArray(item.sparkline) || item.sparkline.length < 2) return '<td style="color:var(--ipo-text-muted);">—</td>';
                const w = 56; const h = 20;
                const min = Math.min(...item.sparkline);
                const max = Math.max(...item.sparkline);
                const span = max - min || 1;
                const pts = item.sparkline.map((v, i) => `${((i / (item.sparkline.length - 1)) * w).toFixed(1)},${(h - ((v - min) / span) * h).toFixed(1)}`).join(' ');
                const col = item.sparkline[item.sparkline.length - 1] >= item.sparkline[0] ? '#22c55e' : '#ef4444';
                return `<td><svg width="${w}" height="${h}" viewBox="-2 -2 ${w + 4} ${h + 4}" stroke="${col}" stroke-width="1.5" fill="none"><polyline points="${pts}"></polyline></svg></td>`;
            }
            case 'sector_rs': {
                const v = item.sector_rs;
                if (v === null || v === undefined) return '<td>—</td>';
                return `<td style="font-family:var(--ipo-mono); font-weight:600; color:${v >= 0 ? '#22c55e' : '#ef4444'};">${v >= 0 ? '+' : ''}${Number(v).toFixed(1)}</td>`;
            }
            case 'mansfield_rs': {
                const v = item.mansfield_rs;
                if (v === null || v === undefined) return '<td>—</td>';
                const alphaSub = item.rs_20d_alpha_pct != null
                    ? `<div style="font-size:0.6rem; color:${item.rs_20d_alpha_pct >= 0 ? '#4ade80' : '#f87171'};">20D ${item.rs_20d_alpha_pct >= 0 ? '+' : ''}${Number(item.rs_20d_alpha_pct).toFixed(1)}%</div>`
                    : '';
                return `<td style="font-family:var(--ipo-mono); font-weight:600; line-height:1.25;">
                    <div style="color:${v >= 0 ? '#22c55e' : '#ef4444'};">${v >= 0 ? '+' : ''}${Number(v).toFixed(1)}%${item.rs_blue_dot ? ' <span class="ipo-sig ipo-sig-bs" style="font-size:0.55rem;">RS NH</span>' : ''}</div>
                    ${alphaSub}
                </td>`;
            }
            case 'listing_gain_pct':
            case 'current_vs_issue_pct':
            case 'current_vs_listing_pct': {
                const v = Number(item[colId] ?? 0);
                return `<td style="font-family:var(--ipo-mono); font-weight:600; color:${v >= 0 ? '#22c55e' : '#ef4444'};">${v >= 0 ? '+' : ''}${v.toFixed(1)}%</td>`;
            }
            case 'momentum_phase':
                return `<td><span class="ipo-sig ${phaseTagClass(item.momentum_phase)}">${escHtml(item.momentum_phase || '-')}</span></td>`;
            case 'pattern_name':
                return `<td style="font-size:0.72rem; color:var(--ipo-text-secondary);">${escHtml(item.pattern_name && item.pattern_name !== 'None' ? item.pattern_name : (item.setup_type || '—'))}</td>`;
            default:
                return '<td>—</td>';
        }
    }

    function renderIpoTable() {
        const tbody = document.getElementById('ipo-table-body');
        const countEl = document.getElementById('ipo-results-count');
        if (!tbody) return;

        const visibleCols = ipoColumns.filter(c => c.visible);
        if (countEl) {
            const lensLabel = activeLens === 'execution' ? 'Execution' : (activeLens === 'momentum' ? 'Momentum & RS' : 'Full Grid');
            countEl.innerHTML = `<strong>${ipoFilteredData.length}</strong> of ${ipoUniverseData.length} IPOs · ${lensLabel} Lens · <span>J/K navigate · / search</span>`;
        }

        if (!ipoFilteredData.length) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="${Math.max(1, visibleCols.length)}" style="padding:3rem 1.5rem; text-align:center;">
                        <div style="display:flex; flex-direction:column; align-items:center; gap:8px;">
                            <div style="font-weight:700; font-size:0.86rem; color:var(--ipo-text);">No Matching IPO Setups</div>
                            <div style="font-size:0.73rem; color:var(--ipo-text-muted); max-width:310px;">Try relaxing your playbook, lock-in, or cross-engine filters to inspect more 18-month listings.</div>
                            <button type="button" class="ipo-btn" onclick="window.resetAllIPOFilters()">Reset All Filters</button>
                        </div>
                    </td>
                </tr>
            `;
            if (typeof window.syncAstryxTableEnhancements === 'function') window.syncAstryxTableEnhancements('ipo-table');
            return;
        }

        tbody.innerHTML = ipoFilteredData.map(item => {
            const sym = cleanSym(item.ticker);
            const selected = ipoSelectedTicker === sym ? 'ipo-row-selected' : '';
            return `<tr class="${selected}" data-symbol="${escHtml(sym)}" onclick="window.selectIPORow('${escHtml(sym)}', true)">${visibleCols.map(c => getCellHTML(item, c.id)).join('')}</tr>`;
        }).join('');

        if (typeof window.syncAstryxTableEnhancements === 'function') window.syncAstryxTableEnhancements('ipo-table');
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            try { window.lucide.createIcons({ root: tbody }); } catch {}
        }
    }

    function highlightSelectedRow() {
        document.querySelectorAll('#ipo-table-body tr').forEach(tr => {
            tr.classList.toggle('ipo-row-selected', tr.dataset.symbol === ipoSelectedTicker);
        });
        document.querySelectorAll('#ipo-setup-rail .ipo-setup-chip').forEach(btn => {
            const sym = btn.querySelector('.ipo-chip-sym')?.textContent?.trim();
            btn.classList.toggle('selected', sym === ipoSelectedTicker);
        });
    }

    // ── 5. Docked Right Split-Pane Execution & Trade Plan Inspector ─────────
    function findIpoItem(ticker) {
        const sym = cleanSym(ticker);
        return ipoUniverseData.find(x => cleanSym(x.ticker) === sym) || null;
    }

    window.selectIPORow = function (ticker, openMobile = false, switchTab = null) {
        const sym = cleanSym(ticker);
        if (!sym) return;
        ipoSelectedTicker = sym;
        if (switchTab) ipoInspectorTab = switchTab;
        highlightSelectedRow();
        renderDockedInspector(sym);

        if (openMobile && window.innerWidth < 1280) {
            const pane = document.getElementById('ipo-inspector-pane');
            if (pane) pane.classList.add('mobile-open');
        }
    };

    window.closeMobileIPOInspector = function () {
        const pane = document.getElementById('ipo-inspector-pane');
        if (pane) pane.classList.remove('mobile-open');
    };

    window.setIPOInspectorTab = function (tab) {
        ipoInspectorTab = tab;
        document.querySelectorAll('#view-ipo .ipo-insp-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.inspTab === tab);
        });
        if (ipoSelectedTicker) renderDockedInspector(ipoSelectedTicker);
    };

    function buildLevelChartSVG(item) {
        const closes = Array.isArray(item.sparkline) && item.sparkline.length >= 2
            ? item.sparkline.map(Number)
            : [Number(item.current_price || 100), Number(item.current_price || 100)];
        const emaSeries = Array.isArray(item.ema21_series) && item.ema21_series.length === closes.length
            ? item.ema21_series.map(Number)
            : [];
        const pivot = Number(item.buy_pivot || item.current_price || 0);
        const stopPx = Number(item.stop_loss || 0);
        const t2r = Number(item.target_2r || 0);
        const d1h = Number(item.listing_day_high || 0);
        const cmp = Number(item.current_price || closes[closes.length - 1] || 0);

        const vals = [...closes, ...emaSeries, pivot, stopPx].filter(v => Number.isFinite(v) && v > 0);
        if (t2r > 0 && t2r <= Math.max(...closes, pivot) * 1.18) vals.push(t2r);
        if (d1h > 0 && d1h >= Math.min(...closes) * 0.88 && d1h <= Math.max(...closes) * 1.12) vals.push(d1h);

        const minV = Math.min(...vals) * 0.985;
        const maxV = Math.max(...vals) * 1.015;
        const span = Math.max(0.01, maxV - minV);

        const W = 368; const H = 136;
        const padL = 6; const padR = 72; const padT = 10; const padB = 10;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;
        const toX = (i, len) => padL + (len <= 1 ? plotW : (i / (len - 1)) * plotW);
        const toY = (v) => padT + plotH - ((v - minV) / span) * plotH;

        const pricePts = closes.map((v, i) => `${toX(i, closes.length).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');
        const emaPts = emaSeries.length >= 2
            ? emaSeries.map((v, i) => `${toX(i, emaSeries.length).toFixed(1)},${toY(v).toFixed(1)}`).join(' ')
            : '';

        const refLine = (val, label, color, dash) => {
            if (!Number.isFinite(val) || val <= 0 || val < minV || val > maxV) return '';
            const y = toY(val).toFixed(1);
            return `
                <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${color}" stroke-width="1" stroke-dasharray="${dash}" opacity="0.85" />
                <text x="${W - padR + 5}" y="${Number(y) + 3}" fill="${color}" font-size="9" font-family="var(--ipo-mono)" font-weight="700">${label} ₹${val.toFixed(0)}</text>
            `;
        };

        const lastX = toX(closes.length - 1, closes.length).toFixed(1);
        const lastY = toY(cmp).toFixed(1);

        return `
            <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:136px; display:block;">
                ${refLine(t2r, '2R', '#22c55e', '2 3')}
                ${Math.abs(d1h - pivot) > (span * 0.06) ? refLine(d1h, 'D1H', '#a855f7', '2 2') : ''}
                ${refLine(pivot, 'PIV', '#38bdf8', '4 2')}
                ${refLine(stopPx, 'STP', '#ef4444', '4 2')}
                ${emaPts ? `<polyline points="${emaPts}" fill="none" stroke="#f59e0b" stroke-width="1.35" stroke-dasharray="3 2" opacity="0.9" />` : ''}
                <polyline points="${pricePts}" fill="none" stroke="#e2e8f0" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                <circle cx="${lastX}" cy="${lastY}" r="3.2" fill="#38bdf8" stroke="#0f141c" stroke-width="1.5" />
            </svg>
        `;
    }

    function renderEmptyInspector() {
        const hdr = document.getElementById('ipo-insp-header-content');
        const body = document.getElementById('ipo-insp-body');
        const footer = document.getElementById('ipo-insp-footer');
        if (hdr) hdr.innerHTML = '<div class="ipo-insp-symbol">Select an IPO</div><div class="ipo-insp-meta">Click any row or press J / K to inspect execution levels</div>';
        if (body) body.innerHTML = '<div style="padding:2rem 0.5rem; text-align:center; font-size:0.76rem; color:var(--ipo-text-muted);">No IPO selected.</div>';
        if (footer) footer.innerHTML = '';
    }

    function renderDockedInspector(ticker) {
        const item = findIpoItem(ticker);
        if (!item) { renderEmptyInspector(); return; }

        const sym = cleanSym(item.ticker);
        const chg = Number(item.change_pct ?? 0);
        const pivot = Number(item.buy_pivot || item.current_price || 0);
        const stopPx = Number(item.stop_loss || 0);
        const stopRisk = Number(item.stop_risk_pct || 0);
        const t2r = Number(item.target_2r || 0);
        const t2rPct = Number(item.target_2r_pct || 0);
        const t3r = Number(item.target_3r || 0);
        const t3rPct = Number(item.target_3r_pct || 0);
        const isArmed = ipoArmedAlertsMap.has(sym);
        const adtvCr = Number(item.avg_turnover_20d_cr ?? 0);
        const mcapTxt = item.market_cap_cr ? ` · MCap ₹${Number(item.market_cap_cr).toLocaleString('en-IN')}Cr` : '';
        const adtvTxt = adtvCr > 0 ? ` · ADTV ₹${adtvCr >= 10 ? adtvCr.toFixed(1) : adtvCr.toFixed(2)}Cr` : '';

        const hdr = document.getElementById('ipo-insp-header-content');
        if (hdr) {
            hdr.innerHTML = `
                <div class="ipo-insp-sym-row">
                    <span class="ipo-insp-symbol">${escHtml(sym)}</span>
                    <span class="ipo-insp-price">₹${Number(item.current_price || 0).toFixed(2)}</span>
                    <span class="ipo-insp-chg" style="color:${chg >= 0 ? '#22c55e' : '#ef4444'};">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>
                    <span class="ipo-sig ${phaseTagClass(item.momentum_phase)}">${escHtml(item.momentum_phase || '-')}</span>
                </div>
                <div class="ipo-insp-meta">${String(item.exchange || '').toUpperCase() === 'BSE' ? '<span style="color:#f59e0b; font-weight:700;">BSE</span> · ' : ''}${escHtml(item.company_name || '')} · ${escHtml(item.sector || 'General')} · Listed ${escHtml(fmtIpoDate(item.listing_date))} (${item.days_since_listing || 0}d)${mcapTxt}${adtvTxt}</div>
            `;
        }

        document.querySelectorAll('#view-ipo .ipo-insp-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.inspTab === ipoInspectorTab);
        });

        const body = document.getElementById('ipo-insp-body');
        if (body) {
            if (ipoInspectorTab === 'execution') {
                const { capital, riskPct } = getSizerPrefs();
                const bd = item.swing_breakdown || { base: 0, rs_ema: 0, volume: 0, risk: 0 };
                const ms = item.lockin_milestones || {};
                const hasLockinCliff = Boolean(item.lockin_stage && item.lockin_stage !== 'CLEAR');
                const entryQ = item.entry_quality || 'ACTIONABLE';
                const entryBadge = entryQ === 'IDEAL'
                    ? '<span class="ipo-sig ipo-sig-hot" title="Ideal low-risk zone: within 5% of 21 EMA">IDEAL ENTRY</span>'
                    : (entryQ === 'EXTENDED'
                        ? `<span class="ipo-sig ipo-sig-warn" title="Extended +${Number(item.dist_from_ema21_pct || 0).toFixed(1)}% above 21 EMA — avoid chasing">EXTENDED +${Number(item.dist_from_ema21_pct || 0).toFixed(1)}%</span>`
                        : '');

                const pillarBar = (label, val, col) => {
                    const pct = Math.min(100, Math.round((Number(val || 0) / 2.5) * 100));
                    return `
                        <div class="ipo-pillar-row">
                            <div class="ipo-pillar-head">
                                <span style="color:var(--ipo-text-secondary);">${label}</span>
                                <span style="font-family:var(--ipo-mono); font-weight:700; color:${col};">${Number(val || 0).toFixed(1)} / 2.5</span>
                            </div>
                            <div class="ipo-pillar-track"><div class="ipo-pillar-fill" style="width:${pct}%; background:${col};"></div></div>
                        </div>
                    `;
                };

                body.innerHTML = `
                    ${hasLockinCliff ? `
                        <div style="padding:7px 10px; border-radius:6px; background:rgba(245,158,11,0.1); border:1px solid rgba(245,158,11,0.38); font-size:0.71rem; color:#fbbf24; line-height:1.35;">
                            <strong>SEBI Lock-In Cliff:</strong> ${escHtml(item.lockin_label || 'Unlock Soon')}${ms.next_date ? ` (${escHtml(ms.next_date)})` : ''}. Consider reduced size or waiting for post-unlock absorption.
                        </div>
                    ` : ''}
                    ${item.post_unlock_hold ? `
                        <div style="padding:7px 10px; border-radius:6px; background:rgba(34,197,94,0.09); border:1px solid rgba(34,197,94,0.32); font-size:0.71rem; color:#4ade80; line-height:1.35;">
                            <strong>Post-Unlock Absorption:</strong> Holding above 21 EMA after ${escHtml(ms.recent_stage || '')} lock-in cleared ${ms.recent_days_ago ?? ''}d ago.
                        </div>
                    ` : ''}
                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">Actionable Swing Levels</span>
                            <div style="display:flex; align-items:center; gap:6px;">
                                ${entryBadge}
                                <span style="font-family:var(--ipo-mono); font-size:0.7rem; font-weight:700; color:${swingColor(item.swing_score)};">Swing ${item.swing_score_exact || item.swing_score}/10</span>
                            </div>
                        </div>
                        <div class="ipo-levels-grid">
                            <div class="ipo-level-box" style="border-color:rgba(56,189,248,0.35);">
                                <div class="ipo-level-lbl">Buy Pivot</div>
                                <div class="ipo-level-val" style="color:#38bdf8;">₹${pivot.toFixed(2)}</div>
                                <div class="ipo-level-sub">${Number(item.dist_to_pivot_pct || 0) <= 0.8 ? 'At Trigger' : Number(item.dist_to_pivot_pct || 0).toFixed(1) + '% above CMP'}</div>
                            </div>
                            <div class="ipo-level-box">
                                <div class="ipo-level-lbl">Stop-Loss</div>
                                <div class="ipo-level-val" style="color:#ef4444;">₹${stopPx.toFixed(2)}</div>
                                <div class="ipo-level-sub">-${stopRisk.toFixed(1)}% Risk</div>
                            </div>
                            <div class="ipo-level-box">
                                <div class="ipo-level-lbl">Target 1 (2R)</div>
                                <div class="ipo-level-val" style="color:#22c55e;">₹${t2r.toFixed(2)}</div>
                                <div class="ipo-level-sub">+${t2rPct.toFixed(1)}% · Book 50%</div>
                            </div>
                            <div class="ipo-level-box">
                                <div class="ipo-level-lbl">Target 2 (3R)</div>
                                <div class="ipo-level-val" style="color:#4ade80;">₹${t3r.toFixed(2)}</div>
                                <div class="ipo-level-sub">+${t3rPct.toFixed(1)}% · Trail 10E</div>
                            </div>
                        </div>
                    </div>

                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">20D Structure &amp; Execution Levels</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.66rem; color:#f59e0b;">21 EMA ₹${Number(item.ema_21 || 0).toFixed(0)}</span>
                        </div>
                        ${buildLevelChartSVG(item)}
                    </div>

                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">Live 1R Position Sizer</span>
                            <button type="button" class="ipo-cols-link" onclick="window.copyIPOTradePlan('${escHtml(sym)}')">Copy Plan</button>
                        </div>
                        <div class="ipo-sizer-inputs">
                            <div class="ipo-sizer-field">
                                <label for="ipo-sizer-capital">Capital (₹)</label>
                                <input type="number" id="ipo-sizer-capital" value="${capital}" step="50000" min="0" oninput="window.recalcIPOTradeSizer(${pivot}, ${stopPx}, ${adtvCr})">
                            </div>
                            <div class="ipo-sizer-field">
                                <label for="ipo-sizer-risk-pct">Risk (%)</label>
                                <input type="number" id="ipo-sizer-risk-pct" value="${riskPct}" step="0.25" min="0.1" max="10" oninput="window.recalcIPOTradeSizer(${pivot}, ${stopPx}, ${adtvCr})">
                            </div>
                        </div>
                        <div class="ipo-sizer-outputs">
                            <div>
                                <div class="ipo-sizer-out-lbl">Share Qty</div>
                                <div class="ipo-sizer-out-val" id="ipo-sizer-qty-out" style="color:#38bdf8;">--</div>
                            </div>
                            <div>
                                <div class="ipo-sizer-out-lbl">1R Max Loss</div>
                                <div class="ipo-sizer-out-val" id="ipo-sizer-risk-out" style="color:#ef4444;">--</div>
                            </div>
                            <div>
                                <div class="ipo-sizer-out-lbl">Allocation</div>
                                <div class="ipo-sizer-out-val" id="ipo-sizer-alloc-out">--</div>
                            </div>
                        </div>
                        <div id="ipo-sizer-liq-out" style="margin-top:7px; font-family:var(--ipo-mono); font-size:0.66rem; color:var(--ipo-text-muted);"></div>
                    </div>

                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">4-Pillar Swing Readiness</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.66rem; color:var(--ipo-text-muted);">${escHtml(item.setup_type || 'Watching')}</span>
                        </div>
                        ${pillarBar('1. Base Tightness & Structure', bd.base, '#38bdf8')}
                        ${pillarBar('2. Relative Strength & EMA', bd.rs_ema, '#22c55e')}
                        ${pillarBar('3. Volume & Delivery', bd.volume, '#a855f7')}
                        ${pillarBar('4. R:R & Lock-In Safety', bd.risk, '#f59e0b')}
                    </div>
                `;
                window.recalcIPOTradeSizer(pivot, stopPx, adtvCr);
            } else if (ipoInspectorTab === 'lockin') {
                const ms = item.lockin_milestones || {};
                const renderMilestone = (title, sub, dateStr, daysLeft) => {
                    const isPassed = daysLeft !== null && daysLeft < 0;
                    const isSoon = daysLeft !== null && daysLeft >= 0 && daysLeft <= 14;
                    const cls = isPassed ? 'passed' : (isSoon ? 'soon' : '');
                    const statusTxt = daysLeft === null ? '—'
                        : (isPassed ? `Passed ${Math.abs(daysLeft)}d ago` : (daysLeft === 0 ? 'Unlocks Today' : `In ${daysLeft} days`));
                    const statusCol = isPassed ? '#22c55e' : (isSoon ? '#f59e0b' : 'var(--ipo-text-secondary)');
                    return `
                        <div class="ipo-milestone-box ${cls}">
                            <span style="font-size:0.64rem; font-weight:700; color:var(--ipo-text);">${title}</span>
                            <span style="font-size:0.6rem; color:var(--ipo-text-muted);">${sub}</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.7rem; font-weight:700; color:${statusCol}; margin-top:4px;">${statusTxt}</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.62rem; color:var(--ipo-text-muted);">${escHtml(dateStr || '-')}</span>
                        </div>
                    `;
                };

                const vsIssue = Number(item.current_vs_issue_pct ?? 0);
                const vsList = Number(item.current_vs_listing_pct ?? 0);
                const listGain = Number(item.listing_gain_pct ?? 0);
                const ddAth = Number(item.drawdown_from_ath ?? 0);
                const d1h = Number(item.listing_day_high ?? item.listing_close ?? 0);
                const distD1h = Number(item.dist_from_listing_high_pct ?? 0);
                const baseDepth = Number(item.base_depth_pct ?? 0);
                const depthCol = baseDepth <= 25 ? '#22c55e' : (baseDepth <= 38 ? '#38bdf8' : '#ef4444');
                const depthLbl = baseDepth <= 25 ? 'Shallow' : (baseDepth <= 38 ? 'Healthy' : 'Deep');

                body.innerHTML = `
                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">SEBI Lock-In Supply Schedule</span>
                            <span class="ipo-sig ${item.lockin_stage && item.lockin_stage !== 'CLEAR' ? 'ipo-sig-warn' : 'ipo-sig-clear'}">${escHtml(item.lockin_label || 'Clear')}</span>
                        </div>
                        <div class="ipo-lockin-timeline">
                            ${renderMilestone('30D Anchor', '50% Tranche', ms.d30_date, ms.d30_left)}
                            ${renderMilestone('90D Anchor', 'Remaining 50%', ms.d90_date, ms.d90_left)}
                            ${renderMilestone('180D Pre-IPO', 'PE / Early Inv.', ms.d180_date, ms.d180_left)}
                        </div>
                        ${item.post_unlock_hold ? `
                            <div style="margin-top:8px; padding:6px 8px; border-radius:5px; background:rgba(34,197,94,0.08); border:1px solid rgba(34,197,94,0.28); font-size:0.71rem; color:#4ade80;">
                                Post-Unlock Absorption: Holding above 21 EMA after recent ${escHtml(ms.recent_stage || '')} lock-in expiry (${ms.recent_days_ago}d ago).
                            </div>
                        ` : ''}
                    </div>

                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">IPO Base &amp; Listing Anchors</span>
                            <span class="ipo-sig ${item.ipo_u_reclaim ? 'ipo-sig-ep' : (item.ipo_base_reclaim ? 'ipo-sig-hot' : '')}">${item.ipo_u_reclaim ? 'IPO-U Day-1 Reclaim' : (item.ipo_base_reclaim ? 'IPO Base Reclaim' : (item.near_ath ? 'Near ATH' : 'Building Base'))}</span>
                        </div>
                        <div class="ipo-stat-grid-2">
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Issue Price</div>
                                <div class="ipo-stat-v">₹${Number(item.issue_price || 0).toFixed(2)}</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Day-1 High (IPO-U)</div>
                                <div class="ipo-stat-v" style="color:${distD1h >= -3 ? '#a855f7' : 'var(--ipo-text)'};">₹${d1h.toFixed(1)} <span style="font-size:0.66rem; color:${distD1h >= 0 ? '#22c55e' : 'var(--ipo-text-muted)'};">(${distD1h >= 0 ? '+' : ''}${distD1h.toFixed(1)}%)</span></div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Listing Close</div>
                                <div class="ipo-stat-v">₹${Number(item.listing_close || 0).toFixed(2)}</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">IPO Base Depth</div>
                                <div class="ipo-stat-v" style="color:${depthCol};">-${baseDepth.toFixed(1)}% <span style="font-size:0.64rem; opacity:0.85;">${depthLbl}</span></div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Net vs Issue</div>
                                <div class="ipo-stat-v" style="color:${vsIssue >= 0 ? '#22c55e' : '#ef4444'};">${vsIssue >= 0 ? '+' : ''}${vsIssue.toFixed(1)}%</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Post-Listing %</div>
                                <div class="ipo-stat-v" style="color:${vsList >= 0 ? '#22c55e' : '#ef4444'};">${vsList >= 0 ? '+' : ''}${vsList.toFixed(1)}%</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Listing-Day Gain</div>
                                <div class="ipo-stat-v" style="color:${listGain >= 0 ? '#22c55e' : '#ef4444'};">${listGain >= 0 ? '+' : ''}${listGain.toFixed(1)}%</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Drawdown from ATH</div>
                                <div class="ipo-stat-v" style="color:${ddAth >= -6 ? '#22c55e' : (ddAth >= -15 ? '#f59e0b' : '#ef4444')};">${ddAth.toFixed(1)}%</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">5D / 10D Range</div>
                                <div class="ipo-stat-v">${Number(item.range_5d_pct || 0).toFixed(1)}% / ${Number(item.range_10d_pct || 0).toFixed(1)}%</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">14D ADR %</div>
                                <div class="ipo-stat-v">${Number(item.adr_14_pct || 0).toFixed(1)}%</div>
                            </div>
                        </div>
                    </div>
                `;
            } else {
                const headlines = Array.isArray(item.news_headlines) ? item.news_headlines : [];
                const mcsHtml = item.mcs_score !== null && item.mcs_score !== undefined
                    ? `<span style="color:${item.mcs_score >= 75 ? '#22c55e' : '#38bdf8'};">${item.mcs_score}/100</span>`
                    : `<span style="color:var(--ipo-text-muted);">Unscored</span>`;
                const delivVal = item.delivery_5d_avg_pct ?? item.delivery_pct;

                body.innerHTML = `
                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">Cross-Engine &amp; Benchmark RS</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.7rem; color:#fbbf24; font-weight:700;">${item.convergence_count || 0} Signals</span>
                        </div>
                        <div class="ipo-stat-grid-2">
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Momentum Score (MCS)</div>
                                <div class="ipo-stat-v" style="display:flex; justify-content:space-between; align-items:center;">
                                    ${mcsHtml}
                                    <button type="button" class="ipo-cols-link" onclick="window.openMCSDrawer && window.openMCSDrawer('${escHtml(sym)}')">Inspect</button>
                                </div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Sector RRG Quadrant</div>
                                <div class="ipo-stat-v">${item.rrg_quadrant ? `<span class="ipo-sig ${rrgTagClass(item.rrg_quadrant)}">${escHtml(item.rrg_quadrant)}</span>` : '—'}</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Mansfield RS (${escHtml(item.benchmark || 'Nifty 500')})</div>
                                <div class="ipo-stat-v" style="color:${(item.mansfield_rs || 0) >= 0 ? '#22c55e' : '#ef4444'};">${item.mansfield_rs != null ? ((item.mansfield_rs >= 0 ? '+' : '') + Number(item.mansfield_rs).toFixed(1) + '%') : '—'}${item.rs_blue_dot ? ' <span class="ipo-sig ipo-sig-bs" style="font-size:0.56rem;">RS NH</span>' : ''}</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">20D / 60D Alpha vs Nifty</div>
                                <div class="ipo-stat-v" style="color:${(item.rs_20d_alpha_pct ?? 0) >= 0 ? '#22c55e' : '#ef4444'};">${item.rs_20d_alpha_pct != null ? ((item.rs_20d_alpha_pct >= 0 ? '+' : '') + Number(item.rs_20d_alpha_pct).toFixed(1) + '%') : '—'}${item.rs_60d_alpha_pct != null ? ` / <span style="color:${item.rs_60d_alpha_pct >= 0 ? '#4ade80' : '#f87171'};">${item.rs_60d_alpha_pct >= 0 ? '+' : ''}${Number(item.rs_60d_alpha_pct).toFixed(0)}%</span>` : ''}</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">EP / Bull Snort</div>
                                <div class="ipo-stat-v" style="display:flex; gap:4px; align-items:center;">
                                    ${item.ep_active ? '<span class="ipo-sig ipo-sig-ep">EP Active</span>' : ''}
                                    ${item.bs_active ? '<span class="ipo-sig ipo-sig-bs">Bull Snort</span>' : ''}
                                    ${!item.ep_active && !item.bs_active ? '<span style="color:var(--ipo-text-muted); font-size:0.74rem;">None</span>' : ''}
                                </div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">NSE Delivery (5D)</div>
                                <div class="ipo-stat-v" style="color:${(delivVal ?? 0) >= 50 ? '#22c55e' : 'var(--ipo-text)'};">${delivVal != null ? Number(delivVal).toFixed(1) + '%' : 'N/A'}</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">20D Avg Turnover</div>
                                <div class="ipo-stat-v" style="color:${adtvCr >= 5 ? '#22c55e' : (adtvCr >= 2 ? 'var(--ipo-text)' : '#f59e0b')};">₹${adtvCr >= 10 ? adtvCr.toFixed(1) : adtvCr.toFixed(2)} Cr</div>
                            </div>
                            <div class="ipo-stat-cell">
                                <div class="ipo-stat-k">Market Cap / RVOL</div>
                                <div class="ipo-stat-v">${item.market_cap_cr ? '₹' + Number(item.market_cap_cr).toLocaleString('en-IN') + 'Cr' : '—'} · ${Number(item.rvol_ratio || 1).toFixed(1)}x</div>
                            </div>
                        </div>
                    </div>

                    ${item.latest_earnings ? `
                        <div class="ipo-card">
                            <div class="ipo-card-head">
                                <span class="ipo-card-title">Latest Post-IPO Earnings</span>
                                <span style="font-family:var(--ipo-mono); font-size:0.68rem; color:var(--ipo-accent);">${escHtml(item.latest_earnings.quarter || 'Latest Q')}</span>
                            </div>
                            <div class="ipo-stat-grid-2">
                                <div class="ipo-stat-cell">
                                    <div class="ipo-stat-k">Revenue YoY</div>
                                    <div class="ipo-stat-v" style="color:${(item.latest_earnings.revenue_yoy_pct || 0) >= 0 ? '#22c55e' : '#ef4444'};">${item.latest_earnings.revenue_yoy_pct ?? '--'}%</div>
                                </div>
                                <div class="ipo-stat-cell">
                                    <div class="ipo-stat-k">Net Profit YoY</div>
                                    <div class="ipo-stat-v" style="color:${(item.latest_earnings.net_profit_yoy_pct || 0) >= 0 ? '#22c55e' : '#ef4444'};">${item.latest_earnings.net_profit_yoy_pct ?? '--'}%</div>
                                </div>
                            </div>
                        </div>
                    ` : ''}

                    ${item.latest_catalyst ? (() => {
                        const cat = item.latest_catalyst;
                        const catSent = String(cat.sentiment || '').toLowerCase();
                        const catCol = catSent === 'positive' || catSent === 'bullish' ? '#22c55e' : (catSent === 'negative' || catSent === 'bearish' ? '#ef4444' : 'var(--ipo-text-muted)');
                        return `
                            <div class="ipo-card">
                                <div class="ipo-card-head">
                                    <span class="ipo-card-title">Exchange Event &amp; Bulk Deal Catalyst</span>
                                    <span class="ipo-sig ipo-sig-news">${escHtml(cat.event_type || 'EVENT')}</span>
                                </div>
                                <div style="font-size:0.74rem; color:var(--ipo-text); line-height:1.38; margin-bottom:4px;">${escHtml(cat.title || 'Exchange filing')}</div>
                                <div class="ipo-news-meta">
                                    <span>${escHtml(cat.event_date || '')}</span>
                                    ${cat.sentiment ? `<span style="color:${catCol};">· ${escHtml(cat.sentiment)}</span>` : ''}
                                    ${cat.catalyst_score != null ? `<span>· Score ${Number(cat.catalyst_score).toFixed(1)}</span>` : ''}
                                </div>
                            </div>
                        `;
                    })() : ''}

                    <div class="ipo-card">
                        <div class="ipo-card-head">
                            <span class="ipo-card-title">72h NSE Newsdesk Catalysts</span>
                            <span style="font-family:var(--ipo-mono); font-size:0.66rem; color:var(--ipo-text-muted);">${headlines.length} stories</span>
                        </div>
                        ${headlines.length ? headlines.map(h => {
                            const hUrl = h.url || h.link || '#';
                            const hSrc = h.sourceName || h.source || 'NSE Wire';
                            const hCat = h.catalystType || h.catalyst || '';
                            const hSent = h.sentiment || '';
                            const sentLow = String(hSent).toLowerCase();
                            const sentCol = sentLow === 'bullish' || sentLow === 'positive' ? '#22c55e' : (sentLow === 'bearish' || sentLow === 'negative' ? '#ef4444' : 'var(--ipo-text-muted)');
                            return `
                                <div class="ipo-news-item">
                                    <a class="ipo-news-link" href="${escHtml(hUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(h.title || 'Untitled story')}</a>
                                    <div class="ipo-news-meta">
                                        <span>${escHtml(hSrc)}</span>
                                        ${hCat ? `<span>· ${escHtml(hCat)}</span>` : ''}
                                        ${hSent ? `<span style="color:${sentCol};">· ${escHtml(hSent)}</span>` : ''}
                                    </div>
                                </div>
                            `;
                        }).join('') : '<div style="font-size:0.73rem; color:var(--ipo-text-muted);">No tagged NSE Newsdesk catalyst stories for this IPO in the last 72 hours.</div>'}
                    </div>
                `;
            }
        }

        const footer = document.getElementById('ipo-insp-footer');
        if (footer) {
            footer.innerHTML = `
                <button type="button" id="ipo-insp-alert-btn" class="ipo-btn ${isArmed ? 'ipo-btn-armed' : ''}" onclick="window.toggleIPOPivotAlert('${escHtml(sym)}', ${pivot}, event)" title="${isArmed ? 'Disarm Pivot Alert' : 'Arm Buy Pivot Alert @ ₹' + pivot.toFixed(2)}">
                    <i data-lucide="bell" style="width:12px; height:12px;"></i>
                    <span>${isArmed ? 'Armed' : 'Alert'}</span>
                </button>
                <button type="button" id="ipo-modal-journal-btn" class="ipo-btn ipo-btn-primary" onclick="window.logIPOTradeToJournal('${escHtml(sym)}')" title="Log sized setup to Trade Journal">
                    <i data-lucide="book-open" style="width:12px; height:12px;"></i>
                    <span>Journal</span>
                </button>
                <button type="button" class="ipo-btn" onclick="window.openTradingView && window.openTradingView('${escHtml(item.ticker)}')" title="Open Technical Chart">
                    <i data-lucide="line-chart" style="width:12px; height:12px;"></i>
                    <span>Chart</span>
                </button>
                <button type="button" class="ipo-btn" onclick="window.quickAddIPOTowatchlist('${escHtml(item.ticker)}', event)" title="Add to Watchlist">
                    <i data-lucide="bookmark-plus" style="width:12px; height:12px;"></i>
                    <span>Watch</span>
                </button>
            `;
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                try { window.lucide.createIcons({ root: footer }); } catch {}
            }
        }
    }

    // ── Live 1R Position Sizer & Execution Actions ──────────────────────────
    window.recalcIPOTradeSizer = function (pivot, stopPx, adtvCr) {
        const capEl = document.getElementById('ipo-sizer-capital');
        const riskEl = document.getElementById('ipo-sizer-risk-pct');
        const cap = Math.max(0, Number(capEl?.value) || 0);
        const rPct = Math.max(0.1, Math.min(10, Number(riskEl?.value) || 0));
        saveSizerPrefs(cap, rPct);

        const riskRupees = (cap * rPct) / 100;
        const riskPerShare = Math.max(0.05, Number(pivot || 0) - Number(stopPx || 0));
        const qty = cap > 0 && pivot > 0 ? Math.floor(riskRupees / riskPerShare) : 0;
        const posVal = qty * Number(pivot || 0);
        const allocPct = cap > 0 ? (posVal / cap) * 100 : 0;

        const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
        setTxt('ipo-sizer-qty-out', `${qty.toLocaleString('en-IN')} sh`);
        setTxt('ipo-sizer-risk-out', `₹${Math.round(qty * riskPerShare).toLocaleString('en-IN')}`);
        setTxt('ipo-sizer-alloc-out', `${allocPct.toFixed(1)}%`);

        const liqEl = document.getElementById('ipo-sizer-liq-out');
        if (liqEl) {
            const turnCr = Number(adtvCr || 0);
            if (turnCr <= 0) {
                liqEl.innerHTML = '';
            } else {
                const posPctAdtv = (posVal / (turnCr * 1e7)) * 100;
                if (turnCr < 2.0) {
                    liqEl.style.color = '#f59e0b';
                    liqEl.textContent = `⚠ Low Liquidity: 20D Avg Turnover ₹${turnCr.toFixed(2)} Cr (${posPctAdtv.toFixed(1)}% of ADTV)`;
                } else if (posPctAdtv > 2.0) {
                    liqEl.style.color = '#f59e0b';
                    liqEl.textContent = `⚠ Slippage Risk: Order is ${posPctAdtv.toFixed(1)}% of ₹${turnCr.toFixed(1)} Cr 20D ADTV`;
                } else {
                    liqEl.style.color = '#4ade80';
                    liqEl.textContent = `✓ Liquid Execution: ${posPctAdtv.toFixed(2)}% of ₹${turnCr.toFixed(1)} Cr 20D ADTV`;
                }
            }
        }
    };

    window.toggleIPOPivotAlert = async function (ticker, pivotPrice, event) {
        if (event) event.stopPropagation();
        const sym = cleanSym(ticker);
        if (!sym) return;
        const isArmed = ipoArmedAlertsMap.has(sym);

        try {
            if (isArmed) {
                const resp = await fetchJsonWithRetry(`/api/alerts/symbol/${encodeURIComponent(sym)}`, { method: 'DELETE' }, 0);
                if (resp?.error) throw new Error(resp.error);
                ipoArmedAlertsMap.delete(sym);
                if (typeof showToast === 'function') showToast(`Removed pivot alert for ${sym}`, 'info');
            } else {
                const threshold = Number(pivotPrice);
                if (!Number.isFinite(threshold) || threshold <= 0) return;
                const resp = await fetchJsonWithRetry('/api/alerts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ symbol: sym, conditionType: 'PRICE_ABOVE', threshold })
                }, 0);
                if (resp?.error) throw new Error(resp.error);
                if (resp?.data) ipoArmedAlertsMap.set(sym, resp.data);
                if (typeof showToast === 'function') showToast(`Pivot alert armed for ${sym} @ ₹${threshold.toFixed(2)}`, 'success');
            }
            renderIpoTable();
            if (ipoSelectedTicker === sym) renderDockedInspector(sym);
        } catch {
            if (typeof showToast === 'function') showToast('Could not update price alert right now', 'error');
        }
    };

    window.logIPOTradeToJournal = async function (ticker) {
        const sym = cleanSym(ticker);
        const item = findIpoItem(sym);
        if (!item) return;

        const btn = document.getElementById('ipo-modal-journal-btn');
        if (btn) { btn.disabled = true; btn.textContent = 'Logging...'; }

        const pivot = Number(item.buy_pivot || item.current_price || 0);
        const stopPx = Number(item.stop_loss || 0);
        const { capital, riskPct } = getSizerPrefs();
        const cap = Math.max(0, Number(document.getElementById('ipo-sizer-capital')?.value) || capital);
        const rPct = Math.max(0.1, Number(document.getElementById('ipo-sizer-risk-pct')?.value) || riskPct);
        const riskPerShare = Math.max(0.05, pivot - stopPx);
        const qty = Math.max(1, Math.floor(((cap * rPct) / 100) / riskPerShare));

        const payload = {
            id: `ipo_${sym}_${Date.now()}`,
            ticker: sym,
            name: item.company_name || sym,
            date: new Date().toISOString().split('T')[0],
            setupLabel: item.setup_type || item.pattern_name || 'IPO Swing',
            swingband: '1-2W Swing',
            entry: pivot,
            stop: stopPx,
            target1: parseFloat((pivot + riskPerShare).toFixed(2)),
            target2: Number(item.target_2r || 0),
            target3: Number(item.target_3r || 0),
            riskAmount: parseFloat((qty * riskPerShare).toFixed(2)),
            qty,
            status: 'ACTIVE',
            notes: `IPO ${item.listing_date || '-'} (${item.days_since_listing || 0}d) | Swing ${item.swing_score_exact || item.swing_score}/10 | Lock-In: ${item.lockin_label || 'Clear'}`
        };

        try {
            const resp = await fetchJsonWithRetry('/api/journal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }, 0);
            if (resp?.error) throw new Error(resp.error);
            if (btn) btn.textContent = 'Logged';
            if (typeof showToast === 'function') showToast(`Logged ${sym} (${qty} sh @ ₹${pivot.toFixed(2)}) to Trade Journal`, 'success');
            if (typeof fetchJournalFromBackend === 'function') fetchJournalFromBackend();
        } catch {
            if (btn) { btn.disabled = false; btn.textContent = 'Journal'; }
            if (typeof showToast === 'function') showToast('Failed to log trade to Journal', 'error');
        }
    };

    window.copyIPOTradePlan = function (ticker) {
        const item = findIpoItem(ticker);
        if (!item) return;
        const sym = cleanSym(item.ticker);
        const qtyTxt = document.getElementById('ipo-sizer-qty-out')?.textContent || '';
        const text = `${sym} (${item.setup_type || 'IPO Swing'}) | Swing ${item.swing_score_exact || item.swing_score}/10 | Pivot ₹${Number(item.buy_pivot || item.current_price).toFixed(2)} | Stop ₹${Number(item.stop_loss || 0).toFixed(2)} (-${Number(item.stop_risk_pct || 0).toFixed(1)}%)${qtyTxt && qtyTxt !== '--' ? ' | Qty ' + qtyTxt : ''} | 2R ₹${Number(item.target_2r || 0).toFixed(2)} | 3R ₹${Number(item.target_3r || 0).toFixed(2)}`;
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => {
                if (typeof showToast === 'function') showToast(`Copied ${sym} sized trade plan`, 'success');
            }).catch(() => {});
        }
    };

    const IPO_PHASE_LABELS = {
        HOT: 'Hot Phase',
        STABLE: 'Stable Phase',
        COOLING: 'Cooling Phase'
    };

    const IPO_PRESET_LABELS = {
        'fresh-30d': 'Fresh (≤ 30D)',
        'near-pivot': 'Near Pivot',
        'breakout-ready': 'Breakout Ready',
        'ipo-base': 'IPO Base',
        'vdu-pullback': 'VDU Pullback',
        'power-ppv': 'Power PPV',
        'tight-coil': 'Tight Coil',
        'post-unlock': 'Post-Unlock'
    };

    const IPO_LOCKIN_LABELS = {
        clear: 'Lock-In Clear',
        soon: 'Cliff Soon',
        'post-unlock': 'Post-Unlock'
    };

    const IPO_SIGNAL_LABELS = {
        converged: 'Converged',
        rs_nh: 'RS New High',
        high_delivery: 'High Delivery',
        earnings_growth: 'Earnings Growth',
        mcs75: 'MCS 75+',
        ep_bs: 'EP/BS Active',
        rrg_fav: 'RRG Favorable',
        news: 'With News'
    };

    function getIPOFilterLabels() {
        const labels = [];
        if (ipoFilters.phase && ipoFilters.phase !== 'all') {
            labels.push(IPO_PHASE_LABELS[ipoFilters.phase] || `${ipoFilters.phase} Phase`);
        }
        if (ipoFilters.swing_preset && ipoFilters.swing_preset !== 'all') {
            const p = ipoFilters.swing_preset;
            labels.push(IPO_PRESET_LABELS[p] || p.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
        }
        if (ipoFilters.lockin_filter && ipoFilters.lockin_filter !== 'all') {
            labels.push(IPO_LOCKIN_LABELS[ipoFilters.lockin_filter] || ipoFilters.lockin_filter);
        }
        if (ipoFilters.signal_filter && ipoFilters.signal_filter !== 'all') {
            labels.push(IPO_SIGNAL_LABELS[ipoFilters.signal_filter] || ipoFilters.signal_filter);
        }
        if (ipoFilters.sector && ipoFilters.sector !== 'all') {
            labels.push(ipoFilters.sector);
        }
        if (ipoFilters.cohort && ipoFilters.cohort !== 'all') {
            labels.push(String(ipoFilters.cohort).toUpperCase());
        }
        if (ipoFilters.not_extended) {
            labels.push('Not Extended');
        }
        return labels;
    }

    if (window.SmartWatchlist && typeof window.SmartWatchlist.registerContextProvider === 'function') {
        window.SmartWatchlist.registerContextProvider('view-ipo', () => ({
            screenLabel: 'IPO Momentum',
            prefix: 'IPO',
            defaultWatchlistName: 'IPO',
            aliases: ['ipo', 'ipo momentum', 'ipo swing', 'new listing', 'ipos'],
            fallbackSection: 'All Setups',
            dedicatedWatchlist: true,
            filterLabels: getIPOFilterLabels(),
            visibleTickers: ipoFilteredData.map(x => cleanSym(x.ticker)).filter(Boolean)
        }));
    }

    window.quickAddIPOTowatchlist = function (ticker, event) {
        if (event) event.stopPropagation();
        const sym = cleanSym(ticker);
        if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
            window.SmartWatchlist.open({ singleTicker: sym, viewId: 'view-ipo' });
            return;
        }
        if (typeof window.addToWatchlist === 'function') {
            window.addToWatchlist(sym, event);
        }
    };

    window.saveVisibleIPOsToWatchlist = async function () {
        if (!ipoFilteredData.length) {
            if (typeof showToast === 'function') showToast('No visible IPOs to save', 'warning');
            return;
        }
        const tickers = ipoFilteredData.map(x => cleanSym(x.ticker)).filter(Boolean);
        if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
            window.SmartWatchlist.open({
                viewId: 'view-ipo',
                tickers
            });
            return;
        }
        try {
            const res = await fetch('/api/v1/watchlist/sections', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'IPO Swing Leaders', tickers: tickers.slice(0, 50) })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.success === false) {
                throw new Error(data.error || `HTTP ${res.status}`);
            }
            if (typeof showToast === 'function') {
                showToast(data.message || `Saved ${data.added_count ?? 0} IPOs`, 'success');
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast(`Could not save to Watchlist: ${err?.message || 'Request failed'}`, 'error');
        }
    };

    // Backwards-compatible modal hooks now route straight into Docked Split-Pane Inspector
    window.openIPOTradePlanModal = function (ticker) {
        window.selectIPORow(ticker, true, 'execution');
    };
    window.closeIPOTradePlanModal = function () {
        window.closeMobileIPOInspector();
    };

    // ── Sync, Force Refresh, Export CSV & Reset ─────────────────────────────
    async function triggerIpoRefresh(endpoint, btnId, busyLabel, idleLabel) {
        const btn = document.getElementById(btnId);
        if (!btn || btn.disabled) return;
        const span = btn.querySelector('span');
        const svg = btn.querySelector('svg');
        btn.disabled = true;
        if (span) span.textContent = busyLabel;
        if (svg) svg.classList.add('ipo-spinning');

        const finishBtn = () => {
            btn.disabled = false;
            if (span) span.textContent = idleLabel;
            if (svg) svg.classList.remove('ipo-spinning');
        };

        try {
            const resp = await fetchJsonWithRetry(endpoint, { method: 'POST' }, 0);
            if (resp?.error) throw new Error(resp.error);
            if (typeof showToast === 'function') showToast(resp.message || 'IPO refresh started in background', 'info');

            let polls = 0;
            const maxPolls = 30; // up to 90s for full 191-stock OHLCV + DailyBar sync
            const timer = setInterval(async () => {
                polls++;
                try {
                    const status = await fetchJsonWithRetry('/api/ipo/status', {}, 0);
                    const stillRunning = Boolean(status?.running);
                    if (!stillRunning || polls >= maxPolls) {
                        clearInterval(timer);
                        await fetchIpoUniverse(true);
                        finishBtn();
                        if (!stillRunning && typeof showToast === 'function') {
                            showToast('IPO Momentum data & charts synced', 'success');
                        }
                    } else if (polls % 3 === 0) {
                        fetchIpoUniverse(true);
                    }
                } catch {
                    if (polls >= maxPolls) {
                        clearInterval(timer);
                        await fetchIpoUniverse(true);
                        finishBtn();
                    }
                }
            }, 3000);
        } catch {
            if (typeof showToast === 'function') showToast('Could not start IPO refresh', 'error');
            finishBtn();
        }
    }

    function exportIpoCsv() {
        if (!ipoFilteredData.length) {
            if (typeof showToast === 'function') showToast('No visible IPO rows to export', 'warning');
            return;
        }
        const headers = ['Ticker', 'Company', 'Sector', 'Listed', 'AgeDays', 'CMP', 'ChgPct', 'BuyPivot', 'DistToPivotPct', 'StopLoss', 'StopRiskPct', 'Target2R', 'Target3R', 'SwingScore', 'MCS', 'RRG', 'LockIn', 'Phase'];
        const rows = ipoFilteredData.map(x => [
            cleanSym(x.ticker),
            x.company_name || '',
            x.sector || '',
            x.listing_date || '',
            x.days_since_listing ?? '',
            x.current_price ?? '',
            x.change_pct ?? '',
            x.buy_pivot ?? '',
            x.dist_to_pivot_pct ?? '',
            x.stop_loss ?? '',
            x.stop_risk_pct ?? '',
            x.target_2r ?? '',
            x.target_3r ?? '',
            x.swing_score_exact ?? x.swing_score ?? '',
            x.mcs_score ?? '',
            x.rrg_quadrant ?? '',
            x.lockin_label || 'Clear',
            x.momentum_phase || ''
        ]);
        const csv = [headers, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MomentumScan_IPO_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        if (typeof showToast === 'function') showToast(`Exported ${ipoFilteredData.length} IPO setups to CSV`, 'success');
    }

    function syncPlaybookButtonsUI() {
        document.querySelectorAll('#ipo-swing-preset-buttons .ipo-pb-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.preset === ipoFilters.swing_preset);
        });
    }

    window.resetAllIPOFilters = function () {
        ipoFilters.exchange = 'all';
        ipoFilters.days = 'all';
        ipoFilters.cohort = 'all';
        ipoFilters.phase = 'all';
        ipoFilters.lockin_filter = 'all';
        ipoFilters.signal_filter = 'all';
        ipoFilters.min_turnover = '';
        ipoFilters.not_extended = false;
        ipoFilters.sector = 'all';
        ipoFilters.volume_alert = 'all';
        ipoFilters.swing_preset = 'all';
        ipoFilters.change_min = '';
        ipoFilters.change_max = '';
        ipoFilters.range_min = '';
        ipoFilters.range_max = '';
        ipoFilters.search = '';

        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('ipo-filter-search', '');
        setVal('ipo-filter-exchange', 'all');
        setVal('ipo-filter-age', 'all');
        setVal('ipo-filter-lockin', 'all');
        setVal('ipo-filter-signal', 'all');
        setVal('ipo-filter-turnover', '');
        setVal('ipo-filter-change-min', '');
        setVal('ipo-filter-change-max', '');
        setVal('ipo-filter-range-min', '');
        setVal('ipo-filter-range-max', '');

        document.getElementById('ipo-toggle-not-extended')?.classList.remove('active');

        const lblVol = document.getElementById('selected-ipo-volume-filter-label');
        if (lblVol) lblVol.textContent = 'All Volume';
        document.querySelectorAll('#ipo-volume-filter-dropdown input[type="checkbox"]').forEach(c => { c.checked = false; });

        const secBadge = document.getElementById('ipo-active-sector-tag');
        if (secBadge) secBadge.style.display = 'none';
        const cohortBadge = document.getElementById('ipo-active-cohort-tag');
        if (cohortBadge) cohortBadge.style.display = 'none';

        if (prevSortBeforeFresh) {
            ipoFilters.sort_by = prevSortBeforeFresh.sort_by;
            ipoFilters.order = prevSortBeforeFresh.order;
            prevSortBeforeFresh = null;
            renderTableHeader();
        }
        syncPlaybookButtonsUI();
        renderRadarPanel();
        applyFiltersAndRender();
    };

    // ── Keyboard Navigation (J/K, ↑/↓, / search, Esc) ───────────────────────
    function handleIpoKeydown(e) {
        if (!isIpoViewActive()) return;
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

        if (e.key === 'Escape') {
            if (isTyping) { e.target.blur(); return; }
            window.closeMobileIPOInspector();
            return;
        }
        if (isTyping) return;

        if (e.key === '/') {
            e.preventDefault();
            document.getElementById('ipo-filter-search')?.focus();
            return;
        }

        if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown' || e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
            if (!ipoFilteredData.length) return;
            e.preventDefault();
            const curIdx = ipoFilteredData.findIndex(x => cleanSym(x.ticker) === ipoSelectedTicker);
            const delta = (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') ? 1 : -1;
            const nextIdx = curIdx === -1 ? 0 : Math.max(0, Math.min(ipoFilteredData.length - 1, curIdx + delta));
            const next = ipoFilteredData[nextIdx];
            if (!next) return;
            const sym = cleanSym(next.ticker);
            ipoSelectedTicker = sym;
            highlightSelectedRow();
            const tr = document.querySelector(`#ipo-table-body tr[data-symbol="${CSS.escape(sym)}"]`);
            if (tr) tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            renderDockedInspector(sym);
        }
    }

    // ── Init & Event Wiring ─────────────────────────────────────────────────
    function initIpoTerminal() {
        if (ipoInitialized) return;
        ipoInitialized = true;

        applyRadarCollapseUI();
        renderTableHeader();
        renderColumnsDropdown();

        // Precision horizontal rails (zero native scrollbar)
        setupHorizontalRail('ipo-setup-shell', 'ipo-setup-rail', 'ipo-setup-prev', 'ipo-setup-next');
        setupHorizontalRail('ipo-lockin-shell', 'ipo-lockin-calendar-rail', 'ipo-lockin-prev', 'ipo-lockin-next');
        setupHorizontalRail('ipo-sector-shell', 'ipo-sector-rail', 'ipo-sector-prev', 'ipo-sector-next');

        // Lens buttons
        document.querySelectorAll('#ipo-view-lens-group .ipo-seg-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.lens === activeLens);
            btn.addEventListener('click', () => window.applyIPOColumnLens(btn.dataset.lens));
        });

        // Playbook preset buttons
        document.querySelectorAll('#ipo-swing-preset-buttons .ipo-pb-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const p = btn.dataset.preset || 'all';
                const nextPreset = (ipoFilters.swing_preset === p && p !== 'all') ? 'all' : p;
                ipoFilters.swing_preset = nextPreset;
                if (nextPreset === 'fresh-30d') {
                    if (!prevSortBeforeFresh) {
                        prevSortBeforeFresh = { sort_by: ipoFilters.sort_by, order: ipoFilters.order };
                    }
                    ipoFilters.sort_by = 'listing_date';
                    ipoFilters.order = 'desc';
                    renderTableHeader();
                } else if (prevSortBeforeFresh) {
                    ipoFilters.sort_by = prevSortBeforeFresh.sort_by;
                    ipoFilters.order = prevSortBeforeFresh.order;
                    prevSortBeforeFresh = null;
                    renderTableHeader();
                }
                syncPlaybookButtonsUI();
                applyFiltersAndRender();
            });
        });

        // Columns dropdown
        const colBtn = document.getElementById('ipo-columns-toggle-btn');
        const colMenu = document.getElementById('ipo-columns-dropdown');
        if (colBtn && colMenu) {
            colBtn.addEventListener('click', (e) => { e.stopPropagation(); colMenu.classList.toggle('hidden'); });
            document.addEventListener('click', (e) => {
                if (!colMenu.classList.contains('hidden') && !colMenu.contains(e.target) && !colBtn.contains(e.target)) {
                    colMenu.classList.add('hidden');
                }
            });
        }
        document.getElementById('ipo-cols-select-all')?.addEventListener('click', () => {
            ipoColumns.forEach(c => { c.visible = true; });
            saveColumnsConfig(); renderTableHeader(); renderIpoTable(); renderColumnsDropdown();
        });
        document.getElementById('ipo-cols-reset-default')?.addEventListener('click', () => {
            ipoColumns = DEFAULT_IPO_COLUMNS.map(c => ({ ...c }));
            window.applyIPOColumnLens('execution');
        });

        // Volume multi-select dropdown
        const volBtn = document.getElementById('btn-ipo-volume-filter');
        const volMenu = document.getElementById('ipo-volume-filter-dropdown');
        const volLbl = document.getElementById('selected-ipo-volume-filter-label');
        if (volBtn && volMenu) {
            volBtn.addEventListener('click', (e) => { e.stopPropagation(); volMenu.classList.toggle('hidden'); });
            document.addEventListener('click', (e) => {
                if (!volMenu.classList.contains('hidden') && !volMenu.contains(e.target) && !volBtn.contains(e.target)) {
                    volMenu.classList.add('hidden');
                }
            });
            volMenu.querySelectorAll('.ipo-vol-item').forEach(item => {
                item.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const chk = item.querySelector('input[type="checkbox"]');
                    if (chk) chk.checked = !chk.checked;
                    const vals = []; const names = [];
                    volMenu.querySelectorAll('.ipo-vol-item').forEach(opt => {
                        const c = opt.querySelector('input[type="checkbox"]');
                        if (c && c.checked) {
                            vals.push(opt.dataset.value);
                            names.push(opt.dataset.short || opt.dataset.value);
                        }
                    });
                    ipoFilters.volume_alert = vals.length ? vals.join(',') : 'all';
                    if (volLbl) volLbl.textContent = names.length ? names.join(' + ') : 'All Volume';
                    applyFiltersAndRender();
                });
            });
        }

        // Standard selects & inputs
        const bindSelect = (id, key) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('change', () => {
                ipoFilters[key] = el.value;
                if (key === 'days') {
                    ipoFilters.cohort = 'all';
                    const cohortBadge = document.getElementById('ipo-active-cohort-tag');
                    if (cohortBadge) cohortBadge.style.display = 'none';
                    renderRadarPanel();
                }
                applyFiltersAndRender();
            });
        };
        bindSelect('ipo-filter-exchange', 'exchange');
        bindSelect('ipo-filter-age', 'days');
        bindSelect('ipo-filter-lockin', 'lockin_filter');
        bindSelect('ipo-filter-signal', 'signal_filter');
        bindSelect('ipo-filter-turnover', 'min_turnover');

        const notExtBtn = document.getElementById('ipo-toggle-not-extended');
        if (notExtBtn) {
            notExtBtn.addEventListener('click', () => {
                ipoFilters.not_extended = !ipoFilters.not_extended;
                notExtBtn.classList.toggle('active', ipoFilters.not_extended);
                applyFiltersAndRender();
            });
        }

        const bindInput = (id, key) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('input', () => {
                ipoFilters[key] = el.value.trim();
                applyFiltersAndRender();
            });
        };
        bindInput('ipo-filter-search', 'search');
        bindInput('ipo-filter-change-min', 'change_min');
        bindInput('ipo-filter-change-max', 'change_max');
        bindInput('ipo-filter-range-min', 'range_min');
        bindInput('ipo-filter-range-max', 'range_max');

        document.getElementById('ipo-filter-reset-btn')?.addEventListener('click', window.resetAllIPOFilters);
        document.getElementById('ipo-export-btn')?.addEventListener('click', exportIpoCsv);
        document.getElementById('ipo-watchlist-batch-btn')?.addEventListener('click', window.saveVisibleIPOsToWatchlist);
        document.getElementById('ipo-sync-btn')?.addEventListener('click', () => triggerIpoRefresh('/api/ipo/refresh', 'ipo-sync-btn', 'Syncing...', 'Sync'));
        document.getElementById('ipo-force-refresh-btn')?.addEventListener('click', () => triggerIpoRefresh('/api/ipo/force-refresh', 'ipo-force-refresh-btn', 'Refreshing...', 'Force'));

        document.addEventListener('keydown', handleIpoKeydown);
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            try { window.lucide.createIcons({ root: document.getElementById('view-ipo') }); } catch {}
        }
    }

    // Override public workspace entry point cleanly
    window.renderIPOWorkspace = function () {
        initIpoTerminal();
        fetchIpoAlerts();
        if (!ipoUniverseData.length || (Date.now() - ipoLastFetchTs > 60000)) {
            fetchIpoUniverse();
        } else {
            applyFiltersAndRender();
            setTimeout(syncIpoRails, 60);
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            if (isIpoViewActive()) window.renderIPOWorkspace();
        });
    } else if (isIpoViewActive()) {
        window.renderIPOWorkspace();
    }
})();
