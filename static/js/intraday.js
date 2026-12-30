/* ==========================================================================
   Intraday Pro Cockpit — Institutional Dark-Slate NSE Live Execution Terminal
   Features:
   - Live IST Session Clock & Pre-Open (09:00-09:15) / Opening Drive Mode
   - Long / Short / Both Directional Scanner + Playbook Presets
   - Unified High-Density Execution Table <-> Balanced 2x2 Multi-Scanner Grid
   - Unified 8-Cell Intraday Breadth & KPI Filter Strip
   - Zero-Scrollbar Live Intraday Tape Stream (HOD/LOD/VWAP/RVOL/GAP + Chime)
   - Collapsible Intraday Sector Money Flow & Breadth Radar
   - Docked Right Split-Pane Execution Desk (5m/15m Candles+VWAP, 1R Sizer+MIS)
   - Cross-Engine Signal Convergence (MCS, EP, Bull Snort, RRG, 72h NSE News)
   - Full J/K/Arrow/Search/Esc Keyboard Navigation & 10s Live Quote Delta Polling
   ========================================================================== */
(function () {
    'use strict';

    const storage = {
        get(key, fallback) {
            try { const v = localStorage.getItem(key); return v !== null ? v : fallback; } catch { return fallback; }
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
            .replace(/\.NS$/i, '').replace(/\.BO$/i, '')
            .replace(/^NSE:/i, '').replace(/^BSE:/i, '')
            .trim().toUpperCase();
    }

    function isIntradayViewActive() {
        const view = document.getElementById('view-intraday');
        return Boolean(view && (view.classList.contains('active') || getComputedStyle(view).display !== 'none'));
    }

    function fmtNum(v, dec = 2) {
        const n = Number(v);
        return Number.isFinite(n) ? n.toFixed(dec) : '--';
    }

    function fmtInr(v, dec = 2) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '--';
        return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    }

    function fmtTurnover(cr) {
        const n = Number(cr || 0);
        if (n >= 1000) return `₹${(n / 1000).toFixed(1)}K Cr`;
        if (n >= 10) return `₹${Math.round(n)} Cr`;
        return `₹${n.toFixed(1)} Cr`;
    }

    function scoreColor(score, side = 'LONG') {
        const n = Number(score || 0);
        if (side === 'SHORT') {
            if (n >= 8) return '#ef4444';
            if (n >= 6) return '#f59e0b';
            return '#94a3b8';
        }
        if (n >= 8) return '#22c55e';
        if (n >= 6) return '#38bdf8';
        if (n >= 4) return '#f59e0b';
        return '#94a3b8';
    }

    function rrgColor(q) {
        if (q === 'Leading') return '#4ade80';
        if (q === 'Improving') return '#38bdf8';
        if (q === 'Weakening') return '#fbbf24';
        if (q === 'Lagging') return '#f87171';
        return '#94a3b8';
    }

    // ── Workspace State ─────────────────────────────────────────────────────
    let idpInitialized = false;
    let idpFetching = false;
    let idpLastFetchTs = 0;
    let idpLiveTimer = null;
    let idpClockTimer = null;
    let idpLivePolling = false;

    let idpSession = { is_market_open: false, market_status: 'CLOSED', phase: 'CLOSED', phase_label: 'EOD REPLAY', ist_time: '' };
    let idpBenchmarks = null;
    let idpNiftyChg = 0;
    let idpBreadthSummary = null;
    let idpRawCount = 0;
    let idpUniverse = [];           // Full server-enriched candidates
    let idpLiquidPool = [];         // After liquidity gate
    let idpFiltered = [];           // After direction, preset, search, signal, sector
    let idpSectorFlow = [];
    let idpTapeEvents = [];         // Rolling live tape buffer (max 40)
    let idpArmedAlerts = new Map();
    const idpPrevPrices = new Map();
    const idpCandleCache = new Map(); // key: `${sym}_${tf}` -> { candles, ts }
    const idpOpen15mMap = new Map();  // sym -> { open15mVol, avgVol20d, open15mVolPct, open15mHigh, open15mLow, source, tradeDate }
    let idpOpen15mHydrating = false;
    let idpOpen15mTradeDate = '';

    let idpDirection = storage.get('idp_direction_v1', 'LONG'); // 'LONG' | 'SHORT' | 'BOTH'
    if (!['LONG', 'SHORT', 'BOTH'].includes(idpDirection)) idpDirection = 'LONG';
    let idpViewMode = storage.get('idp_view_mode_v1', 'table'); // 'table' | 'grid' | 'tracker'
    if (!['table', 'grid', 'tracker'].includes(idpViewMode)) idpViewMode = 'table';
    let idpPreopenMode = false;
    let idpActionableOnly = false;
    let idpWatchlistOnly = false;
    let idpSessionHintPreset = 'hod_break';

    let idpPreset = 'all';
    let idpSignalFilter = 'all';
    let idpSectorFilter = 'all';
    const idpTcsInclude = new Set();
    const idpTcsExclude = new Set();
    let idpSearch = '';
    let idpSort = { field: 'score', dir: 'desc' };

    function syncIdpTcsFilterUI() {
        const btn = document.getElementById('idp-tcs-filter-btn');
        const badge = document.getElementById('idp-tcs-filter-badge');
        const total = idpTcsInclude.size + idpTcsExclude.size;
        if (btn) btn.classList.toggle('has-active', total > 0);
        if (badge) {
            badge.textContent = String(total);
            badge.style.display = total > 0 ? 'inline-flex' : 'none';
        }
        const chips = document.getElementById('idp-tcs-active-chips');
        if (chips && window.TcsStore && typeof window.TcsStore.renderActiveFilterChips === 'function') {
            window.TcsStore.renderActiveFilterChips(chips, {
                include: idpTcsInclude,
                exclude: idpTcsExclude,
                onChange: () => { syncIdpTcsFilterUI(); applyFiltersAndRender(); },
                onClear: () => { syncIdpTcsFilterUI(); applyFiltersAndRender(); }
            });
        }
    }

    let idpTapeFilter = 'ALL'; // 'ALL' | 'SS' | 'HOD' | 'LOD' | 'VWAP' | 'RVOL' | 'GAP'
    let idpTapePaused = false;
    let idpTapeSound = storage.get('idp_tape_sound_v1', 'false') === 'true';
    let idpSectorExpanded = storage.get('idp_sector_expanded_v1', 'false') === 'true';

    let idpSelectedTicker = null;
    let idpInspectorTab = 'execution'; // 'execution' | 'structure' | 'signals'
    let idpChartTf = '5m';             // '5m' | '15m'
    let idpStopAnchor = 'smart';       // 'smart' | 'lod' | 'vwap' | 'orb' | 'session' | 'atr' | 'custom'
    let idpCustomEntry = null;
    let idpCustomStop = null;

    let idpPinnedTapeTicker = null;

    // ── Strong Start Evaluator (Canonical: Gap >= +0.5% · 30m Vol (09:15–09:45) >= 20% of 20D Avg · Close > PDH · LoD Stop <= 6%) ──
    function evaluateStrongStart(row) {
        if (!row) return;
        const sym = row.clean_ticker;
        const sharedRec = (typeof window.getOpen15mVolRecord === 'function')
            ? window.getOpen15mVolRecord(sym)
            : (window.watchlistOpen15mVolMap ? window.watchlistOpen15mVolMap[sym] : null);
        const rec15 = idpOpen15mMap.get(sym) || sharedRec || null;
        if (rec15 && !idpOpen15mMap.has(sym)) idpOpen15mMap.set(sym, rec15);

        const gap = Number(row.gap || 0);
        let pdh = Number(row.pdh || row.prev_high || row.prev_day_high || 0);
        if (!(pdh > 0) && rec15 && Number(rec15.prevDayHigh) > 0) {
            pdh = Number(rec15.prevDayHigh);
            row.pdh = pdh;
            row.prev_day_high = pdh;
            if (Number(rec15.prevDayLow) > 0 && !(Number(row.pdl) > 0)) {
                row.pdl = Number(rec15.prevDayLow);
                row.prev_day_low = row.pdl;
            }
            if (Number(row.close) > 0) {
                row.dist_to_pdh_pct = parseFloat((((Number(row.close) - pdh) / pdh) * 100).toFixed(2));
                row.is_pdh_break = Number(row.close) > pdh && Number(row.change) > 0;
            }
        }
        const closePx = Number(row.close || 0);
        const highPx = Number(row.high || closePx);
        const lowPx = Number(row.low || 0);
        const rvolPct = Number(row.rvol) > 0 ? Number(row.rvol) * 100 : null;

        if (typeof window.evaluateStrongStartMetrics === 'function') {
            const ev = window.evaluateStrongStartMetrics({
                cleanSym: sym,
                rec15m: rec15,
                gapPct: Number.isFinite(gap) ? gap : null,
                gapRaw: Number.isFinite(gap) ? gap : null,
                rvolPct,
                abovePriorDayHigh: pdh > 0 && closePx > pdh,
                currentPrice: closePx,
                dayLow: lowPx > 0 ? lowPx : null,
                dayHigh: highPx > 0 ? highPx : null,
                prevDayHigh: pdh > 0 ? pdh : null
            });
            row.ss_gap_pass = Boolean(ev.gapPass);
            row.ss_vol_pass = Boolean(ev.vol15mPass);
            row.ss_pdh_pass = Boolean(ev.pdhPass);
            row.ss_vol15m_pct = ev.effectiveVolPct;
            row.ss_vol15m_exact = Boolean(ev.vol15mExact);
            row.ss_vol15m_source = ev.vol15mSource || null;
            row.ss_lod_stop_pct = ev.stopRiskPct;
            row.ss_lod_tight = Boolean(ev.stopRiskPass);
            row.ss_pillars = ev.pillars;
            row.is_strong_start = Boolean(ev.confirmed);
            row.is_strong_start_extended = Boolean(ev.extended);
            row.is_strong_start_forming = Boolean(ev.forming);
            return;
        }

        const gapPass = Number.isFinite(gap) && gap >= 0.5;
        const hasExact15m = Boolean(
            rec15 &&
            rec15.open15mVolPct !== null &&
            rec15.open15mVolPct !== undefined &&
            Number.isFinite(Number(rec15.open15mVolPct)) &&
            rec15.source !== 'unavailable'
        );
        const paceInfo = (typeof window.getOpenStrengthRvolThreshold === 'function')
            ? window.getOpenStrengthRvolThreshold()
            : { threshold: 100, isOpening15m: idpSession?.phase === 'OPENING_DRIVE' };
        const volExact = hasExact15m || (paceInfo.isOpening15m && rvolPct !== null);
        const vol15mPct = hasExact15m
            ? parseFloat(Number(rec15.open15mVolPct).toFixed(1))
            : (rvolPct !== null ? parseFloat(rvolPct.toFixed(1)) : null);
        const volPass = vol15mPct !== null && vol15mPct >= (volExact ? 20 : paceInfo.threshold);
        const pdhPass = pdh > 0 && closePx > pdh;
        const lodStopPct = (closePx > 0 && lowPx > 0 && lowPx <= closePx)
            ? parseFloat((((closePx - lowPx) / closePx) * 100).toFixed(2))
            : null;
        const lodTight = lodStopPct !== null && lodStopPct <= 6.0;
        const pillars = (gapPass ? 1 : 0) + (volPass ? 1 : 0) + (pdhPass ? 1 : 0);

        row.ss_gap_pass = gapPass;
        row.ss_vol_pass = volPass;
        row.ss_pdh_pass = pdhPass;
        row.ss_vol15m_pct = vol15mPct;
        row.ss_vol15m_exact = volExact;
        row.ss_vol15m_source = rec15?.source || null;
        row.ss_lod_stop_pct = lodStopPct;
        row.ss_lod_tight = lodTight;
        row.ss_pillars = pillars;
        row.is_strong_start = pillars === 3 && (lodStopPct === null || lodTight);
        row.is_strong_start_extended = pillars === 3 && lodStopPct !== null && !lodTight;
        row.is_strong_start_forming = pillars === 2;
    }

    async function hydrateIntradayOpen15m(force = false, explicitSyms = null) {
        if (idpOpen15mHydrating && !force) return;
        if (!idpUniverse.length && !explicitSyms) return;

        let symbols = [];
        if (Array.isArray(explicitSyms) && explicitSyms.length) {
            symbols = explicitSyms.map(cleanSym).filter(Boolean);
        } else {
            const seen = new Set();
            const push = (sym) => {
                const hasCached = idpOpen15mMap.has(sym) || Boolean(window.watchlistOpen15mVolMap && window.watchlistOpen15mVolMap[sym]);
                if (sym && !seen.has(sym) && (force || !hasCached)) {
                    seen.add(sym);
                    symbols.push(sym);
                }
            };
            idpLiquidPool.filter(x => x.in_watchlist && x.gap >= 0.3).forEach(x => push(x.clean_ticker));
            idpLiquidPool.filter(x => x.gap >= 0.5 && (x.is_pdh_break || x.change >= 0.5)).sort((a, b) => b.rvol - a.rvol).forEach(x => push(x.clean_ticker));
            idpLiquidPool.filter(x => x.in_watchlist).forEach(x => push(x.clean_ticker));
            idpLiquidPool.filter(x => x.gap >= 0.4 || x.is_pdh_break).sort((a, b) => b.intraday_score - a.intraday_score).forEach(x => push(x.clean_ticker));
            if (idpSelectedTicker) push(idpSelectedTicker);
            symbols = symbols.slice(0, 90);
        }

        if (!symbols.length) return;
        idpOpen15mHydrating = true;
        try {
            const resp = await fetchJson('/api/watchlist/open_15m_volume', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbols, force })
            }, 0);
            if (resp?.tradeDate) idpOpen15mTradeDate = resp.tradeDate;
            const dataObj = resp?.data || {};
            let updated = 0;
            Object.entries(dataObj).forEach(([k, rec]) => {
                const sym = cleanSym(k);
                if (!sym || !rec) return;
                idpOpen15mMap.set(sym, rec);
                if (typeof window.setOpen15mVolRecord === 'function') {
                    window.setOpen15mVolRecord(sym, rec);
                } else {
                    window.watchlistOpen15mVolMap = window.watchlistOpen15mVolMap || {};
                    window.watchlistOpen15mVolMap[sym] = rec;
                }
                updated++;
            });
            if (updated > 0) {
                idpUniverse.forEach(evaluateStrongStart);
                applyFiltersAndRender(true);
                seedStrongStartTapeEvents();
                renderTapeRail();
                if (idpSelectedTicker) renderExecutionDesk(idpSelectedTicker, false);
                if (typeof window.autoCaptureStrongStartFromPool === 'function') {
                    window.autoCaptureStrongStartFromPool(idpLiquidPool, Number(idpBenchmarks?.nifty?.price || 0) || null, idpOpen15mTradeDate);
                }
                if (force && typeof showToast === 'function') {
                    showToast(`Synced 09:15–09:45 opening 30m volume for ${updated} stocks`, 'success');
                }
            }
        } catch (err) {
            console.warn('[IntradayPro] 30m volume hydration notice:', err?.message || err);
        } finally {
            idpOpen15mHydrating = false;
        }
    }

    function seedStrongStartTapeEvents() {
        const confirmedSet = new Set(idpLiquidPool.filter(x => x.is_strong_start).map(x => x.clean_ticker));
        // Remove stale proxy SS events that failed exact 15m volume verification
        idpTapeEvents = idpTapeEvents.filter(e => e.type !== 'SS' || confirmedSet.has(e.symbol));

        const leaders = idpLiquidPool
            .filter(x => x.is_strong_start)
            .sort((a, b) => (Number(b.ss_vol15m_exact) - Number(a.ss_vol15m_exact)) || ((b.ss_vol15m_pct || 0) - (a.ss_vol15m_pct || 0)))
            .slice(0, 6);
        if (!leaders.length) return;
        const ts = idpSession?.ist_time ? String(idpSession.ist_time).slice(0, 5) : '09:45';
        leaders.reverse().forEach(r => {
            const id = `${r.clean_ticker}_SS`;
            const vStr = r.ss_vol15m_pct !== null ? `${Math.round(r.ss_vol15m_pct)}%${r.ss_vol15m_exact ? '' : '~'} 30m` : '';
            const slStr = r.ss_lod_stop_pct !== null ? `SL ${r.ss_lod_stop_pct.toFixed(1)}%` : '';
            const detail = [vStr, slStr].filter(Boolean).join(' · ') || 'Gap + PDH Break';
            const existingIdx = idpTapeEvents.findIndex(e => e.id === id);
            if (existingIdx >= 0) {
                idpTapeEvents[existingIdx].detail = detail;
                idpTapeEvents[existingIdx].price = r.close;
                idpTapeEvents[existingIdx].change = r.change;
                return;
            }
            idpTapeEvents.unshift({
                id,
                symbol: r.clean_ticker,
                type: 'SS',
                side: 'LONG',
                price: r.close,
                change: r.change,
                detail,
                ts
            });
            if (idpTapeEvents.length > 40) idpTapeEvents.pop();
        });
    }

    window.syncIntradayOpen15m = function (sym) {
        if (sym) {
            hydrateIntradayOpen15m(true, [sym]);
        } else {
            hydrateIntradayOpen15m(true);
        }
    };

    window.applyIdpStrongStartLodStop = function (sym) {
        const clean = cleanSym(sym || idpSelectedTicker);
        if (!clean) return;
        idpStopAnchor = 'lod';
        idpCustomStop = null;
        const anchorSel = document.getElementById('idp-sizer-anchor');
        if (anchorSel) anchorSel.value = 'lod';
        window.changeIdpStopAnchor(clean, 'lod');
        if (typeof showToast === 'function') {
            const item = findCandidate(clean);
            showToast(`Anchored ${clean} Stop-Loss to Day Low (₹${fmtNum(item?.low, 2)})`, 'success');
        }
    };

    const idpGate = loadLiquidityGate();

    function loadLiquidityGate() {
        try {
            const raw = storage.get('idp_liquidity_gate_v1', null);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    minPrice: Number.isFinite(Number(p.minPrice)) ? Number(p.minPrice) : 30,
                    minMcapB: Number.isFinite(Number(p.minMcapB)) ? Number(p.minMcapB) : 10,
                    minTurnoverM: Number.isFinite(Number(p.minTurnoverM)) ? Number(p.minTurnoverM) : 50
                };
            }
        } catch {}
        return { minPrice: 30, minMcapB: 10, minTurnoverM: 50 };
    }

    function saveLiquidityGate() {
        storage.set('idp_liquidity_gate_v1', JSON.stringify(idpGate));
    }

    function getSizerPrefs() {
        try {
            const raw = storage.get('idp_sizer_prefs_v1', null);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    capital: Number(p.capital) > 0 ? Number(p.capital) : 500000,
                    riskPct: Number(p.riskPct) > 0 ? Number(p.riskPct) : 0.5
                };
            }
        } catch {}
        return { capital: 500000, riskPct: 0.5 };
    }

    function saveSizerPrefs(capital, riskPct) {
        storage.set('idp_sizer_prefs_v1', JSON.stringify({ capital, riskPct }));
    }

    async function fetchJson(url, options = {}, retries = 1) {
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
                if (i < retries) await new Promise(r => setTimeout(r, 500 * (i + 1)));
            }
        }
        throw lastErr || new Error('Network error');
    }

    // Subtle Institutional Chime via Web Audio API (no external audio files)
    function playTapeChime(isBullish = true) {
        if (!idpTapeSound) return;
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(isBullish ? 880 : 520, ctx.currentTime);
            gain.gain.setValueAtTime(0.03, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.15);
        } catch {}
    }

    // ── Precision Horizontal Rail Controller (Zero Scrollbar + Chevrons + Wheel + Drag) ──
    const idpRailUpdaters = [];
    function syncIdpRails() {
        requestAnimationFrame(() => {
            idpRailUpdaters.forEach(fn => { try { fn(); } catch {} });
        });
    }

    function setupHorizontalRail(shellId, railId, prevId, nextId) {
        const shell = document.getElementById(shellId);
        const rail = document.getElementById(railId);
        const prevBtn = document.getElementById(prevId);
        const nextBtn = document.getElementById(nextId);
        if (!shell || !rail || rail.dataset.idpRailBound === '1') return;
        rail.dataset.idpRailBound = '1';

        const updateEdges = () => {
            const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
            shell.classList.toggle('can-left', rail.scrollLeft > 4);
            shell.classList.toggle('can-right', maxScroll > 4 && rail.scrollLeft < maxScroll - 4);
        };
        idpRailUpdaters.push(updateEdges);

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

        let isDown = false; let hasDragged = false; let startX = 0; let startScroll = 0;
        rail.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            isDown = true; hasDragged = false; startX = e.pageX; startScroll = rail.scrollLeft;
        });
        window.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            const dx = e.pageX - startX;
            if (!hasDragged && Math.abs(dx) > 5) { hasDragged = true; rail.classList.add('is-dragging'); }
            if (hasDragged) { e.preventDefault(); rail.scrollLeft = startScroll - dx; updateEdges(); }
        });
        window.addEventListener('mouseup', () => {
            if (!isDown) return;
            isDown = false; rail.classList.remove('is-dragging');
            if (hasDragged) setTimeout(() => { hasDragged = false; }, 40);
        });
        rail.addEventListener('click', (e) => {
            if (hasDragged) { e.preventDefault(); e.stopPropagation(); }
        }, true);

        if (typeof ResizeObserver === 'function') new ResizeObserver(updateEdges).observe(rail);
        window.addEventListener('resize', updateEdges, { passive: true });
        updateEdges();
    }

    // ── Live IST Session Clock, Session Playbook Hint & Index Pulse ─────────
    function updateSessionClockUI() {
        const now = new Date();
        const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
        const dow = ist.getUTCDay();
        const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
        const hh = String(ist.getUTCHours()).padStart(2, '0');
        const mm = String(ist.getUTCMinutes()).padStart(2, '0');
        const ss = String(ist.getUTCSeconds()).padStart(2, '0');
        const isWeekday = dow >= 1 && dow <= 5;

        let phase = 'CLOSED';
        let phaseLabel = 'EOD REPLAY';
        let phaseColor = '#94a3b8';
        if (isWeekday) {
            if (mins >= 540 && mins < 555) { phase = 'PRE_OPEN'; phaseLabel = 'PRE-OPEN AUCTION'; phaseColor = '#f59e0b'; }
            else if (mins >= 555 && mins < 585) { phase = 'OPENING_DRIVE'; phaseLabel = 'OPENING DRIVE'; phaseColor = '#22c55e'; }
            else if (mins >= 585 && mins < 720) { phase = 'MID_MORNING'; phaseLabel = 'LIVE · MID-MORNING'; phaseColor = '#22c55e'; }
            else if (mins >= 720 && mins < 855) { phase = 'MIDDAY'; phaseLabel = 'LIVE · MIDDAY'; phaseColor = '#38bdf8'; }
            else if (mins >= 855 && mins <= 930) { phase = 'POWER_HOUR'; phaseLabel = 'LIVE · POWER HOUR'; phaseColor = '#22c55e'; }
        }

        const el = document.getElementById('idp-session-meta');
        if (el) {
            el.innerHTML = `<span style="color:${phaseColor}; font-weight:700;">${phaseLabel}</span><span>·</span><span>${hh}:${mm}:${ss} IST</span>`;
        }

        const isShort = idpDirection === 'SHORT';
        let hintPreset = isShort ? 'lod_break' : 'hod_break';
        let hintText = isShort ? 'Focus: LOD Breakdown →' : 'Focus: HOD / ORB Break →';
        if (phase === 'PRE_OPEN' || phase === 'OPENING_DRIVE') {
            hintPreset = isShort ? 'gap_fade' : 'strong_start';
            hintText = isShort ? 'Focus: Gap Down Fade →' : 'Focus: ⚡ Strong Start →';
        } else if (phase === 'MID_MORNING') {
            hintPreset = isShort ? 'vwap_reject' : 'vwap_reclaim';
            hintText = isShort ? 'Focus: VWAP Reject →' : 'Focus: VWAP Reclaim →';
        } else if (phase === 'MIDDAY') {
            hintPreset = isShort ? 'weak_ims' : 'confluence';
            hintText = isShort ? 'Focus: Weak IMS →' : 'Focus: Swing Confluence →';
        }
        idpSessionHintPreset = hintPreset;
        const hintEl = document.getElementById('idp-session-hint');
        if (hintEl) {
            hintEl.textContent = hintText;
            hintEl.classList.toggle('active', idpPreset === hintPreset);
        }
    }

    window.applyIdpSessionHint = function () {
        if (!idpSessionHintPreset) return;
        if (idpPreset === idpSessionHintPreset && idpViewMode === 'table') {
            window.applyIntradayFilter('all');
        } else {
            idpPreset = 'all';
            window.applyIntradayFilter(idpSessionHintPreset);
        }
    };

    function renderIndexPulse() {
        const container = document.getElementById('idp-index-pulse');
        if (!container) return;
        const b = idpBenchmarks;
        if (!b || (!b.nifty && !b.banknifty && !b.vix)) {
            container.innerHTML = '';
            return;
        }
        const items = [
            { label: 'NIFTY', data: b.nifty, isVix: false },
            { label: 'BANKNIFTY', data: b.banknifty, isVix: false },
            { label: 'VIX', data: b.vix, isVix: true }
        ].filter(x => x.data && Number(x.data.price) > 0);

        if (!items.length) {
            container.innerHTML = '';
            return;
        }
        container.innerHTML = items.map(it => {
            const px = Number(it.data.price);
            const pct = Number(it.data.changePct || 0);
            const col = it.isVix
                ? (pct > 2 ? '#f59e0b' : (pct < -1 ? '#22c55e' : '#94a3b8'))
                : (pct >= 0 ? '#22c55e' : '#ef4444');
            const pxStr = it.isVix ? px.toFixed(2) : Math.round(px).toLocaleString('en-IN');
            return `
                <div class="idp-idx-item" title="${it.label}: ${px.toFixed(2)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)">
                    <span class="idp-idx-lbl">${it.label}</span>
                    <span class="idp-idx-px">${pxStr}</span>
                    <span style="color:${col}; font-weight:700;">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</span>
                </div>
            `;
        }).join('');
    }

    // ── Data Fetching & Live Quote Delta Engine ─────────────────────────────
    async function fetchArmedAlerts() {
        try {
            const res = await fetchJson('/api/alerts?active_only=true', {}, 1);
            const list = Array.isArray(res?.data) ? res.data : [];
            idpArmedAlerts = new Map();
            list.forEach(a => {
                const sym = cleanSym(a.symbol);
                if (sym) idpArmedAlerts.set(sym, a);
            });
            if (idpSelectedTicker) renderExecutionDesk(idpSelectedTicker);
        } catch {}
    }

    async function fetchCockpitSnapshot(force = false) {
        if (idpFetching && !force) return;
        idpFetching = true;
        const refreshIcon = document.getElementById('idp-refresh-icon');
        if (refreshIcon && force) refreshIcon.classList.add('idp-spinning');

        const tbody = document.getElementById('idp-table-body');
        if (tbody && !idpUniverse.length) {
            tbody.innerHTML = Array.from({ length: 10 }).map(() =>
                `<tr>${Array.from({ length: 10 }).map(() => `<td><div class="idp-skeleton-cell"></div></td>`).join('')}</tr>`
            ).join('');
        }

        try {
            const data = await fetchJson(`/api/v1/intraday/cockpit${force ? '?force=true' : ''}`, {}, 1);
            if (!data || data.error) throw new Error(data?.error || 'Failed to load cockpit');

            idpSession = data.session || idpSession;
            if (data.benchmarks) {
                idpBenchmarks = data.benchmarks;
                idpNiftyChg = Number(idpBenchmarks?.nifty?.changePct || 0);
            }
            idpBreadthSummary = data.breadth_summary || null;
            idpUniverse = Array.isArray(data.candidates) ? data.candidates : [];
            idpUniverse.forEach(evaluateStrongStart);
            idpRawCount = Number(data.count || idpUniverse.length);
            idpSectorFlow = Array.isArray(data.sector_money_flow) ? data.sector_money_flow : [];
            idpLastFetchTs = Date.now();

            if ((force || !idpTapeEvents.length) && Array.isArray(data.initial_tape)) {
                idpTapeEvents = data.initial_tape.slice(0, 36);
            }

            if (idpSession.phase === 'PRE_OPEN' && !idpPreopenMode) {
                idpPreopenMode = true;
                syncPreopenToggleUI();
            }

            renderIndexPulse();
            updateSessionClockUI();
            applyFiltersAndRender();
            seedStrongStartTapeEvents();
            renderTapeRail();

            // Non-blocking first-15m opening volume hydration for Strong Start accuracy
            hydrateIntradayOpen15m(false);

            // Immediately refresh top live ticks if NSE is open or pre-open
            if (idpSession.is_market_open || idpSession.phase === 'PRE_OPEN') {
                pollLiveQuotes(true);
            }
        } catch (err) {
            console.warn('[IntradayPro] Snapshot load notice:', err?.message || err);
            if (tbody && !idpUniverse.length) {
                tbody.innerHTML = `<tr><td colspan="9" style="padding:2.5rem; text-align:center; color:var(--idp-text-muted);">
                    <div style="margin-bottom:8px;">Could not load Intraday Pro Cockpit snapshot.</div>
                    <button type="button" class="idp-btn" onclick="window.refreshIntradayCockpit(true)">Retry</button>
                </td></tr>`;
            }
        } finally {
            idpFetching = false;
            if (refreshIcon) refreshIcon.classList.remove('idp-spinning');
        }
    }

    async function pollLiveQuotes(isAuto = false) {
        if (idpLivePolling || !idpUniverse.length) return;
        idpLivePolling = true;
        try {
            const topSymbols = (idpFiltered.length ? idpFiltered : idpLiquidPool)
                .slice(0, 80)
                .map(x => x.clean_ticker);
            if (!topSymbols.length) return;

            const resp = await fetchJson('/api/quotes/live', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbols: topSymbols })
            }, 0);

            const quotes = Array.isArray(resp?.quotes) ? resp.quotes : [];
            if (!quotes.length) return;

            const bySym = new Map(idpUniverse.map(x => [x.clean_ticker, x]));
            const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
            const ts = `${String(nowIst.getUTCHours()).padStart(2, '0')}:${String(nowIst.getUTCMinutes()).padStart(2, '0')}`;
            let newEventsCount = 0;

            quotes.forEach(q => {
                const sym = cleanSym(q.symbol || q.ticker);
                const row = bySym.get(sym);
                if (!row) return;
                const newPx = Number(q.close || q.price || 0);
                if (!Number.isFinite(newPx) || newPx <= 0) return;

                const prevPx = idpPrevPrices.get(sym) ?? row.close;
                idpPrevPrices.set(sym, newPx);
                const prevHigh = row.high;
                const prevLow = row.low;
                const prevAboveVwap = row.dist_to_vwap_pct >= 0;
                const prevStrongStart = Boolean(row.is_strong_start);

                row._tickDir = newPx > prevPx ? 'up' : (newPx < prevPx ? 'down' : '');
                row.close = parseFloat(newPx.toFixed(2));
                if (q.change !== undefined && q.change !== null) row.change = parseFloat(Number(q.change).toFixed(2));
                if (Number(q.prev_close) > 0) row.prev_close = parseFloat(Number(q.prev_close).toFixed(2));
                if (Number(q.open) > 0) row.open = parseFloat(Number(q.open).toFixed(2));
                if (q.gap !== undefined && q.gap !== null && Number.isFinite(Number(q.gap))) {
                    row.gap = parseFloat(Number(q.gap).toFixed(2));
                } else if (row.prev_close > 0 && row.open > 0) {
                    row.gap = parseFloat((((row.open - row.prev_close) / row.prev_close) * 100).toFixed(2));
                }
                if (Number(q.high) > 0) row.high = Math.max(row.high || 0, parseFloat(Number(q.high).toFixed(2)));
                if (Number(q.low) > 0) {
                    const qLow = parseFloat(Number(q.low).toFixed(2));
                    row.low = row.low > 0 ? Math.min(row.low, qLow) : qLow;
                }
                if (Number(q.volume) > 0) row.volume = Math.round(Number(q.volume));
                if (Number(q.relative_volume_20d) > 0) row.rvol = parseFloat(Number(q.relative_volume_20d).toFixed(2));
                if (Number(q.VWAP || q.vwap) > 0) {
                    row.vwap = parseFloat(Number(q.VWAP || q.vwap).toFixed(2));
                    row.vwap_is_approx = false;
                }
                row.is_preopen_gap = Boolean(row.is_preopen && Math.abs(Number(row.preopen_gap ?? row.gap)) >= 0.8) || Math.abs(row.gap || 0) >= 1.8;

                row.turnover_m = parseFloat(((row.close * row.volume) / 1e6).toFixed(2));
                row.turnover_cr = parseFloat(((row.close * row.volume) / 1e7).toFixed(2));
                if (row.open > 0) {
                    row.change_from_open = parseFloat((((row.close - row.open) / row.open) * 100).toFixed(2));
                }
                const span = Math.max(0.01, row.high - row.low);
                row.day_range_pct = row.high > row.low ? Math.max(0, Math.min(100, Math.round(((row.close - row.low) / span) * 100))) : 50;
                row.dist_to_hod_pct = row.high > 0 ? parseFloat(Math.max(0, ((row.high - row.close) / row.high) * 100).toFixed(2)) : 0;
                row.dist_to_lod_pct = row.low > 0 ? parseFloat(Math.max(0, ((row.close - row.low) / row.low) * 100).toFixed(2)) : 0;
                row.dist_to_vwap_pct = row.vwap > 0 ? parseFloat((((row.close - row.vwap) / row.vwap) * 100).toFixed(2)) : 0;

                // Recompute live IMS scores, setup flags, and execution levels so nothing freezes on live ticks
                const chg = row.change;
                const rv = row.rvol;
                const dVwap = row.dist_to_vwap_pct;
                const drp = row.day_range_pct;
                const cfo = row.change_from_open;
                let ls = 1;
                if (chg >= 4.0) ls += 2.5; else if (chg >= 2.0) ls += 1.8; else if (chg >= 0.8) ls += 1.0;
                if (rv >= 2.5) ls += 2.5; else if (rv >= 1.5) ls += 1.8; else if (rv >= 1.1) ls += 0.9;
                if (dVwap >= 0 && dVwap <= 2.8) ls += 1.8; else if (dVwap > 2.8) ls += 1.0;
                if (drp >= 80) ls += 1.5; else if (drp >= 65) ls += 0.8;
                if (cfo >= 0.8) ls += 0.7;
                row.intraday_score = Math.max(1, Math.min(10, Math.round(ls)));

                let ss = 1;
                if (chg <= -4.0) ss += 2.6; else if (chg <= -2.0) ss += 1.9; else if (chg <= -0.8) ss += 1.1;
                if (rv >= 2.5) ss += 2.4; else if (rv >= 1.5) ss += 1.7; else if (rv >= 1.1) ss += 0.8;
                if (dVwap <= 0 && dVwap >= -2.8) ss += 1.8; else if (dVwap < -2.8) ss += 1.0;
                if (drp <= 20) ss += 1.5; else if (drp <= 35) ss += 0.8;
                if (cfo <= -0.8) ss += 0.7;
                row.short_score = Math.max(1, Math.min(10, Math.round(ss)));

                const isFollowThrough = cfo >= 0 || row.close >= row.open * 0.998;
                const isDownFollow = cfo <= 0 || row.close <= row.open * 1.002;
                row.is_gap_go = row.gap >= 1.0 && isFollowThrough && dVwap >= -0.4;
                row.is_vwap_reclaim = dVwap >= -0.15 && dVwap <= 2.4 && chg > 0 && drp >= 55;
                row.is_hod_break = row.dist_to_hod_pct <= 0.65 && drp >= 82 && chg >= 1.0;
                row.is_high_rvol = rv >= 1.5 && chg >= 0.4;
                row.is_strong_ims = row.intraday_score >= 7;
                row.is_confluence = row.is_strong_ims && (row.swingband === 'strong' || row.swingband === 'elite');

                row.is_gap_fade = row.gap <= -1.0 && isDownFollow && dVwap <= 0.4;
                row.is_vwap_reject = dVwap <= 0.15 && dVwap >= -2.4 && chg < 0 && drp <= 45;
                row.is_lod_break = row.dist_to_lod_pct <= 0.65 && drp <= 18 && chg <= -1.0;
                row.is_high_rvol_sell = rv >= 1.5 && chg <= -0.4;
                row.is_weak_ims = row.short_score >= 7 && chg <= -0.8;

                const longHits = [row.is_gap_go, row.is_vwap_reclaim, row.is_hod_break, row.is_high_rvol, row.is_confluence].filter(Boolean).length;
                const shortHits = [row.is_gap_fade, row.is_vwap_reject, row.is_lod_break, row.is_high_rvol_sell, row.is_weak_ims].filter(Boolean).length;
                row.long_hits = longHits;
                row.short_hits = shortHits;
                row.bias = (chg >= 0 && longHits >= shortHits) ? 'LONG' : ((chg < 0 && shortHits > 0) ? 'SHORT' : (chg >= 0 ? 'LONG' : 'SHORT'));

                // Recompute PDH/PDL breakouts, Intraday Alpha vs Nifty, and Circuit/Extension guards
                if (Number(row.pdh) > 0) {
                    row.dist_to_pdh_pct = parseFloat((((row.close - row.pdh) / row.pdh) * 100).toFixed(2));
                    row.is_pdh_break = row.close > row.pdh && chg > 0;
                }
                if (Number(row.pdl) > 0) {
                    row.dist_to_pdl_pct = parseFloat((((row.close - row.pdl) / row.pdl) * 100).toFixed(2));
                    row.is_pdl_break = row.close < row.pdl && chg < 0;
                }
                row.intraday_alpha_pct = parseFloat((chg - idpNiftyChg).toFixed(2));
                row.is_alpha_leader = (chg > 0 && row.intraday_alpha_pct >= 1.5) || (chg < 0 && row.intraday_alpha_pct <= -1.5);

                const adrPct = Number(row.adr_pct || 2.4);
                const refBase = Math.max(0.01, Number(row.low || row.prev_close || row.open || row.close));
                if (adrPct > 0) {
                    const daySpanPct = ((row.high - row.low) / refBase) * 100;
                    row.adr_consumed_pct = Math.min(350, Math.round((daySpanPct / adrPct) * 100));
                }
                const nearUc = drp >= 97 && (
                    (chg >= 4.75 && chg <= 5.25) ||
                    (chg >= 9.5 && chg <= 10.3) ||
                    chg >= 18.8
                );
                const nearLc = drp <= 3 && (
                    (chg <= -4.75 && chg >= -5.25) ||
                    (chg <= -9.5 && chg >= -10.3) ||
                    chg <= -18.8
                );
                row.near_circuit = nearUc ? 'UC' : (nearLc ? 'LC' : null);
                row.is_extended = Math.abs(dVwap) > 2.5 || (row.adr_consumed_pct || 0) > 120;
                row.is_actionable = !row.near_circuit && !row.is_extended;

                const atrVal = Number(row.atr || 0) || (row.close * 0.024);
                const lTrg = parseFloat((row.dist_to_hod_pct <= 1.2 ? row.high * 1.001 : row.close * 1.002).toFixed(2));
                const lStpV = parseFloat((Math.min(row.vwap, lTrg * 0.992) * 0.997).toFixed(2));
                const lStpS = parseFloat((Math.max(row.low * 0.998, lTrg * 0.955)).toFixed(2));
                const lStpA = parseFloat((lTrg - Math.max(lTrg * 0.008, atrVal * 0.5)).toFixed(2));
                const lStpRaw = Math.max(lTrg * 0.955, Math.min(lTrg * 0.992, Math.max(lStpV, lStpA)));
                const lStp = parseFloat(Math.min(lStpRaw, Math.max(0.01, lTrg - Math.max(0.01, lTrg * 0.005))).toFixed(2));
                const lRisk = Math.max(Math.max(0.01, lTrg * 0.005), lTrg - lStp);
                row.long_levels = {
                    trigger: lTrg, stop: lStp,
                    stop_risk_pct: parseFloat(((lRisk / Math.max(0.01, lTrg)) * 100).toFixed(2)),
                    target_1_5r: parseFloat((lTrg + lRisk * 1.5).toFixed(2)),
                    target_2_5r: parseFloat((lTrg + lRisk * 2.5).toFixed(2)),
                    stop_vwap: lStpV, stop_session: lStpS, stop_atr: lStpA
                };

                const sTrg = parseFloat((row.dist_to_lod_pct <= 1.2 ? row.low * 0.999 : row.close * 0.998).toFixed(2));
                const sStpV = parseFloat((Math.max(row.vwap, sTrg * 1.008) * 1.003).toFixed(2));
                const sStpS = parseFloat((Math.min(row.high * 1.002, sTrg * 1.045)).toFixed(2));
                const sStpA = parseFloat((sTrg + Math.max(sTrg * 0.008, atrVal * 0.5)).toFixed(2));
                const sStpRaw = Math.min(sTrg * 1.045, Math.max(sTrg * 1.008, Math.min(sStpV, sStpA)));
                const sStp = parseFloat(Math.max(sStpRaw, sTrg + Math.max(0.01, sTrg * 0.005)).toFixed(2));
                const sRisk = Math.max(Math.max(0.01, sTrg * 0.005), sStp - sTrg);
                row.short_levels = {
                    trigger: sTrg, stop: sStp,
                    stop_risk_pct: parseFloat(((sRisk / Math.max(0.01, sTrg)) * 100).toFixed(2)),
                    target_1_5r: parseFloat(Math.max(0.01, sTrg - sRisk * 1.5).toFixed(2)),
                    target_2_5r: parseFloat(Math.max(0.01, sTrg - sRisk * 2.5).toFixed(2)),
                    stop_vwap: sStpV, stop_session: sStpS, stop_atr: sStpA
                };

                evaluateStrongStart(row);

                // Emit live tape events on genuine transitions
                if (!idpTapePaused) {
                    const pushEvt = (type, side, detail) => {
                        const key = `${sym}_${type}`;
                        if (idpTapeEvents.slice(0, 12).some(e => e.id === key)) return;
                        idpTapeEvents.unshift({ id: key, symbol: sym, type, side, price: row.close, change: row.change, detail, ts });
                        if (idpTapeEvents.length > 40) idpTapeEvents.pop();
                        newEventsCount++;
                    };
                    if (!prevStrongStart && row.is_strong_start) {
                        const slStr = row.ss_lod_stop_pct !== null ? `SL ${row.ss_lod_stop_pct.toFixed(1)}%` : '';
                        pushEvt('SS', 'LONG', `⚡ Strong Start >PDH${slStr ? ' · ' + slStr : ''}`);
                    } else if (newPx > prevHigh && row.change >= 1.0) {
                        pushEvt('HOD', 'LONG', `New HOD ₹${row.close.toFixed(1)}`);
                    } else if (newPx < prevLow && row.change <= -1.0) {
                        pushEvt('LOD', 'SHORT', `New LOD ₹${row.close.toFixed(1)}`);
                    } else if (!prevAboveVwap && row.dist_to_vwap_pct >= 0.1) {
                        pushEvt('VWAP+', 'LONG', `Reclaimed VWAP`);
                    } else if (prevAboveVwap && row.dist_to_vwap_pct <= -0.1) {
                        pushEvt('VWAP-', 'SHORT', `Rejected VWAP`);
                    }
                }
            });

            if (newEventsCount > 0) {
                playTapeChime(idpTapeEvents[0]?.side !== 'SHORT');
            }

            const tickEl = document.getElementById('idp-last-tick');
            if (tickEl) tickEl.textContent = `Tick ${ts} IST`;

            applyFiltersAndRender(true);
            setTimeout(() => { idpUniverse.forEach(r => { r._tickDir = ''; }); }, 700);
            if (!isAuto && typeof showToast === 'function') {
                showToast(`Synced ${quotes.length} live NSE quotes`, 'success');
            }
        } catch {} finally {
            idpLivePolling = false;
        }
    }

    function startCockpitPolling() {
        stopCockpitPolling();
        updateSessionClockUI();
        idpClockTimer = setInterval(updateSessionClockUI, 1000);
        idpLiveTimer = setInterval(() => {
            if (isIntradayViewActive() && document.visibilityState === 'visible') {
                if (idpSession.is_market_open || idpSession.phase === 'PRE_OPEN') {
                    pollLiveQuotes(true);
                }
            }
        }, 10000);
    }

    function stopCockpitPolling() {
        if (idpLiveTimer) { clearInterval(idpLiveTimer); idpLiveTimer = null; }
        if (idpClockTimer) { clearInterval(idpClockTimer); idpClockTimer = null; }
    }

    // ── Filtering & Sorting Pipeline ────────────────────────────────────────
    function passesLiquidityGate(item) {
        if (item.close < idpGate.minPrice) return false;
        if (idpGate.minMcapB > 0 && Number(item.market_cap_b || 0) < idpGate.minMcapB) return false;
        if (idpGate.minTurnoverM > 0 && item.turnover_m < idpGate.minTurnoverM && !idpPreopenMode) return false;
        return true;
    }

    function getActiveScore(item) {
        if (idpDirection === 'SHORT') return item.short_score || 0;
        if (idpDirection === 'BOTH') return Math.max(item.intraday_score || 0, item.short_score || 0);
        return item.intraday_score || 0;
    }

    function getActiveSide(item) {
        if (idpDirection === 'LONG') return 'LONG';
        if (idpDirection === 'SHORT') return 'SHORT';
        return item.bias === 'SHORT' ? 'SHORT' : 'LONG';
    }

    function matchesPreopenDirection(item) {
        const g = Number(item.preopen_gap !== undefined && item.preopen_gap !== null && item.is_preopen ? item.preopen_gap : (item.gap || 0));
        if (idpDirection === 'LONG') return g >= 0.8 || (Boolean(item.is_preopen_gap) && g >= 0.5);
        if (idpDirection === 'SHORT') return g <= -0.8 || (Boolean(item.is_preopen_gap) && g <= -0.5);
        return Boolean(item.is_preopen_gap) || Math.abs(g) >= 0.8;
    }

    function matchesPreset(item, preset) {
        if (!preset || preset === 'all') return true;
        if (preset === 'strong_start') return idpDirection !== 'SHORT' && Boolean(item.is_strong_start);
        if (preset === 'gap_go') return Boolean(item.is_gap_go);
        if (preset === 'vwap_reclaim') return Boolean(item.is_vwap_reclaim);
        if (preset === 'hod_break') return Boolean(item.is_hod_break);
        if (preset === 'high_rvol') return idpDirection === 'SHORT' ? Boolean(item.is_high_rvol_sell) : Boolean(item.is_high_rvol || (idpDirection === 'BOTH' && item.rvol >= 1.5));
        if (preset === 'strong_ims') return Boolean(item.is_strong_ims);
        if (preset === 'confluence') return Boolean(item.is_confluence);
        if (preset === 'gap_fade') return Boolean(item.is_gap_fade);
        if (preset === 'vwap_reject') return Boolean(item.is_vwap_reject);
        if (preset === 'lod_break') return Boolean(item.is_lod_break);
        if (preset === 'weak_ims') return Boolean(item.is_weak_ims);
        if (preset === 'preopen') return matchesPreopenDirection(item);
        return true;
    }

    function applyFiltersAndRender(fromTick = false) {
        idpLiquidPool = idpUniverse.filter(passesLiquidityGate);

        const q = (idpSearch || '').trim().toUpperCase();
        const preTogglePool = idpLiquidPool.filter(item => {
            if (idpPreopenMode) {
                if (!matchesPreopenDirection(item)) return false;
            } else {
                if (idpDirection === 'LONG' && item.change < -0.5) return false;
                if (idpDirection === 'SHORT' && item.change > 0.5) return false;
            }
            if (idpSectorFilter !== 'all' && String(item.sector || '').toUpperCase() !== idpSectorFilter.toUpperCase()) return false;
            if ((idpTcsInclude.size > 0 || idpTcsExclude.size > 0) && window.TcsStore && !window.TcsStore.matchesFilter(item.clean_ticker, idpTcsInclude, idpTcsExclude)) return false;
            if (idpSignalFilter !== 'all') {
                if (idpSignalFilter === 'strong_start' && (idpDirection === 'SHORT' || !item.is_strong_start)) return false;
                if (idpSignalFilter === 'converged' && (item.convergence_count || 0) < 2) return false;
                if (idpSignalFilter === 'mcs75' && (item.mcs_score === null || item.mcs_score === undefined || item.mcs_score < 75)) return false;
                if (idpSignalFilter === 'ep_bs' && !item.ep_active && !item.bs_active) return false;
                if (idpSignalFilter === 'rrg_fav' && !item.rrg_favorable) return false;
                if (idpSignalFilter === 'news' && (item.news_count || 0) <= 0) return false;
                if (idpSignalFilter === 'pdh_pdl') {
                    if (idpDirection === 'LONG' && !item.is_pdh_break) return false;
                    if (idpDirection === 'SHORT' && !item.is_pdl_break) return false;
                    if (idpDirection === 'BOTH' && !item.is_pdh_break && !item.is_pdl_break) return false;
                }
                if (idpSignalFilter === 'alpha_leader') {
                    const alpha = Number.isFinite(Number(item.intraday_alpha_pct)) ? Number(item.intraday_alpha_pct) : (item.change - idpNiftyChg);
                    if (idpDirection === 'LONG' && alpha < 1.5) return false;
                    if (idpDirection === 'SHORT' && alpha > -1.5) return false;
                    if (idpDirection === 'BOTH' && !item.is_alpha_leader) return false;
                }
            }
            if (q) {
                const hay = `${item.clean_ticker} ${item.name} ${item.sector}`.toUpperCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        const actCntEl = document.getElementById('idp-actionable-cnt');
        if (actCntEl) actCntEl.textContent = String(preTogglePool.filter(x => x.is_actionable !== false).length);
        const wlCntEl = document.getElementById('idp-watchlist-cnt');
        if (wlCntEl) wlCntEl.textContent = String(preTogglePool.filter(x => Boolean(x.in_watchlist)).length);
        const actBtn = document.getElementById('idp-toggle-actionable');
        if (actBtn) actBtn.classList.toggle('active-guard', idpActionableOnly);
        const wlBtn = document.getElementById('idp-toggle-watchlist');
        if (wlBtn) wlBtn.classList.toggle('active-watch', idpWatchlistOnly);

        const basePool = preTogglePool.filter(item => {
            if (idpActionableOnly && item.is_actionable === false) return false;
            if (idpWatchlistOnly && !item.in_watchlist) return false;
            return true;
        });

        renderPlaybooksBar(basePool);
        renderKpiStrip();
        renderTapeRail();
        renderSectorRadar();
        updateSessionClockUI();

        idpFiltered = basePool.filter(item => matchesPreset(item, idpPreset));

        // Sort
        const dirMul = idpSort.dir === 'asc' ? 1 : -1;
        idpFiltered.sort((a, b) => {
            const f = idpSort.field;
            if (f === 'ticker') return dirMul * a.clean_ticker.localeCompare(b.clean_ticker);
            if (f === 'themeRank') {
                const ra = window.TcsStore ? window.TcsStore.getPrimaryRank1m(a.clean_ticker) : null;
                const rb = window.TcsStore ? window.TcsStore.getPrimaryRank1m(b.clean_ticker) : null;
                if (ra === null && rb === null) return a.clean_ticker.localeCompare(b.clean_ticker);
                if (ra === null) return 1;
                if (rb === null) return -1;
                if (ra === rb) return getActiveScore(b) - getActiveScore(a);
                return dirMul * (ra - rb);
            }
            if (f === 'score') return dirMul * (getActiveScore(a) - getActiveScore(b)) || (b.rvol - a.rvol);
            if (f === 'close') return dirMul * (a.close - b.close);
            if (f === 'change') return dirMul * (a.change - b.change);
            if (f === 'gap') return dirMul * (a.gap - b.gap);
            if (f === 'vwap') return dirMul * (a.dist_to_vwap_pct - b.dist_to_vwap_pct);
            if (f === 'range') return dirMul * (a.day_range_pct - b.day_range_pct);
            if (f === 'rvol') return dirMul * (a.rvol - b.rvol);
            if (f === 'signals') return dirMul * ((a.convergence_count || 0) - (b.convergence_count || 0));
            return dirMul * (getActiveScore(a) - getActiveScore(b));
        });

        const metaEl = document.getElementById('idp-results-meta');
        if (metaEl) {
            const sideLbl = idpPreopenMode
                ? `Pre-Open (${idpDirection === 'BOTH' ? 'Long + Short' : idpDirection})`
                : (idpDirection === 'BOTH' ? 'Long + Short' : `${idpDirection} Bias`);
            const flags = [idpActionableOnly && 'Actionable Only', idpWatchlistOnly && 'Watchlist', idpViewMode === 'grid' && '2×2 Scanner Grid'].filter(Boolean).join(' · ');
            const rawDenom = idpRawCount || idpUniverse.length;
            const shownCnt = idpViewMode === 'grid' ? basePool.length : idpFiltered.length;
            metaEl.innerHTML = `Showing <strong>${shownCnt}</strong> setups · Liquid Pool <strong>${idpLiquidPool.length}</strong> / ${rawDenom} · ${sideLbl}${flags ? ` · <span style="color:#38bdf8;">${flags}</span>` : ''}`;
        }

        if (idpViewMode === 'grid') {
            renderScannerGrid(basePool);
        } else {
            renderExecutionTable();
        }

        // Maintain or sync docked inspector selection (including direction/side transitions)
        const selectedObj = idpSelectedTicker ? findCandidate(idpSelectedTicker) : null;
        const selectedInView = Boolean(idpSelectedTicker && (
            idpFiltered.some(x => x.clean_ticker === idpSelectedTicker) ||
            (idpPinnedTapeTicker && idpPinnedTapeTicker === idpSelectedTicker && selectedObj)
        ));

        if (!selectedObj || (!fromTick && !selectedInView)) {
            idpPinnedTapeTicker = null;
            if (idpFiltered.length) {
                idpSelectedTicker = idpFiltered[0].clean_ticker;
                idpCustomEntry = null;
                idpCustomStop = null;
                if (idpStopAnchor === 'custom') idpStopAnchor = 'smart';
                highlightSelection();
                renderExecutionDesk(idpSelectedTicker, false);
            } else {
                idpSelectedTicker = null;
                renderEmptyExecutionDesk();
            }
        } else {
            highlightSelection();
            const bodyEl = document.getElementById('idp-insp-body');
            const expectedSide = getActiveSide(selectedObj);
            const sideChanged = bodyEl && bodyEl.dataset.side && bodyEl.dataset.side !== expectedSide;
            const symChanged = bodyEl && bodyEl.dataset.symbol !== idpSelectedTicker;
            if (sideChanged) {
                idpCustomEntry = null;
                idpCustomStop = null;
                if (idpStopAnchor === 'custom') idpStopAnchor = 'smart';
                renderExecutionDesk(idpSelectedTicker, false);
            } else if (fromTick || symChanged) {
                renderExecutionDesk(idpSelectedTicker, fromTick && !symChanged);
            }
        }
    }

    // ── 1. Unified 8-Cell Intraday Breadth & KPI Strip ──────────────────────
    function renderKpiStrip() {
        const strip = document.getElementById('idp-kpi-strip');
        if (!strip) return;
        const pool = idpLiquidPool;
        const total = pool.length;
        const rawTotal = idpRawCount || idpUniverse.length;
        const denom = Math.max(1, total);
        const adv = pool.filter(x => x.change > 0).length;
        const dec = pool.filter(x => x.change < 0).length;
        const aboveVwapPct = Math.round((pool.filter(x => x.dist_to_vwap_pct >= 0).length / denom) * 100);

        const isShort = idpDirection === 'SHORT';
        const dirPool = pool.filter(x => {
            if (idpPreopenMode) return matchesPreopenDirection(x);
            if (idpDirection === 'LONG' && x.change < -0.5) return false;
            if (idpDirection === 'SHORT' && x.change > 0.5) return false;
            return true;
        });

        const gapLbl = isShort ? 'Gap Down Fade' : 'Gap & Go';
        const gapVal = isShort ? dirPool.filter(x => x.is_gap_fade).length : dirPool.filter(x => x.is_gap_go).length;
        const gapColor = isShort ? '#ef4444' : '#38bdf8';
        const gapSub = isShort ? 'Short Fade' : 'Long Drive';
        const gapAction = isShort ? 'gap_fade' : 'gap_go';

        const breakLbl = isShort ? 'LOD Breakdowns' : 'HOD / ORB Breaks';
        const breakVal = isShort ? dirPool.filter(x => x.is_lod_break).length : dirPool.filter(x => x.is_hod_break).length;
        const breakColor = isShort ? '#ef4444' : '#22c55e';
        const breakAction = isShort ? 'lod_break' : 'hod_break';

        const highRvol = isShort
            ? dirPool.filter(x => x.is_high_rvol_sell).length
            : (idpDirection === 'LONG' ? dirPool.filter(x => x.is_high_rvol).length : dirPool.filter(x => x.rvol >= 1.5).length);
        const converged = dirPool.filter(x => (x.convergence_count || 0) >= 2).length;
        const preopenGaps = pool.filter(matchesPreopenDirection).length;

        strip.innerHTML = `
            <button type="button" class="idp-kpi-cell ${idpPreset === 'all' && idpSignalFilter === 'all' && !idpPreopenMode ? 'active' : ''}" onclick="window.idpKpiAction('all')" title="Reset presets to full liquid intraday pool">
                <span class="idp-kpi-label">Liquid Pool</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value">${total}</span>
                    <span class="idp-kpi-sub">/ ${rawTotal}</span>
                </div>
            </button>
            <div class="idp-kpi-cell idp-kpi-static" title="Full-universe NSE Advancing vs Declining stocks passing the institutional liquidity gate">
                <span class="idp-kpi-label">Adv / Dec</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value" style="color:#22c55e;">${adv}</span>
                    <span class="idp-kpi-sub">/</span>
                    <span class="idp-kpi-value" style="color:#ef4444; font-size:0.88rem;">${dec}</span>
                </div>
            </div>
            <div class="idp-kpi-cell idp-kpi-static" title="Percentage of liquid NSE universe trading above intraday VWAP">
                <span class="idp-kpi-label">Above VWAP</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value" style="color:${aboveVwapPct >= 55 ? '#22c55e' : (aboveVwapPct <= 40 ? '#ef4444' : '#f59e0b')};">${aboveVwapPct}%</span>
                    <span class="idp-kpi-sub">${aboveVwapPct >= 55 ? 'Bullish' : (aboveVwapPct <= 40 ? 'Bearish' : 'Mixed')}</span>
                </div>
            </div>
            <button type="button" class="idp-kpi-cell ${idpPreset === gapAction ? 'active' : ''}" onclick="window.idpKpiAction('${gapAction}')" title="${isShort ? 'Filter to Gap Down <= -1% failing VWAP' : 'Filter to Gap Up >= 1% holding VWAP with follow-through'}">
                <span class="idp-kpi-label">${gapLbl}</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value" style="color:${gapColor};">${gapVal}</span>
                    <span class="idp-kpi-sub">${gapSub}</span>
                </div>
            </button>
            <button type="button" class="idp-kpi-cell ${idpPreset === breakAction ? 'active' : ''}" onclick="window.idpKpiAction('${breakAction}')" title="Filter to intraday HOD Breakouts or LOD Breakdowns">
                <span class="idp-kpi-label">${breakLbl}</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value" style="color:${breakColor};">${breakVal}</span>
                    <span class="idp-kpi-sub">${isShort ? 'Weak Tape' : 'At Highs'}</span>
                </div>
            </button>
            <button type="button" class="idp-kpi-cell ${idpPreset === 'high_rvol' ? 'active' : ''}" onclick="window.idpKpiAction('high_rvol')" title="Filter to High Relative Volume (>= 1.5x 20D avg)">
                <span class="idp-kpi-label">High RVOL &ge;1.5x</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value" style="color:#f59e0b;">${highRvol}</span>
                    <span class="idp-kpi-sub">${isShort ? 'Dist Vol' : 'Vol Surge'}</span>
                </div>
            </button>
            <button type="button" class="idp-kpi-cell ${idpSignalFilter === 'converged' ? 'active' : ''}" onclick="window.idpKpiAction('converged')" title="Filter to setups backed by 2+ MomentumScan engines (MCS, EP, BS, RRG, News)">
                <span class="idp-kpi-label">Converged 2+</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value" style="color:#a855f7;">${converged}</span>
                    <span class="idp-kpi-sub">Multi-Engine</span>
                </div>
            </button>
            <button type="button" class="idp-kpi-cell ${idpPreopenMode ? 'active' : ''}" onclick="window.toggleIntradayPreopenMode()" title="Toggle Pre-Open 09:00-09:15 Auction Gap & Opening Drive focus">
                <span class="idp-kpi-label">Pre-Open Gaps</span>
                <div class="idp-kpi-val-row">
                    <span class="idp-kpi-value" style="color:#fbbf24;">${preopenGaps}</span>
                    <span class="idp-kpi-sub">${idpPreopenMode ? 'Active' : '09:00–09:15'}</span>
                </div>
            </button>
        `;
    }

    window.idpKpiAction = function (action) {
        if (action === 'all') {
            window.resetAllIntradayFilters();
            return;
        }
        if (action === 'converged') {
            idpSignalFilter = idpSignalFilter === 'converged' ? 'all' : 'converged';
            const sel = document.getElementById('idp-filter-signal');
            if (sel) sel.value = idpSignalFilter;
            applyFiltersAndRender();
            return;
        }
        window.applyIntradayFilter(action);
    };

    // ── 2. Live Intraday Tape Stream (Zero Native Scrollbar) ────────────────
    window.setIdpTapeFilter = function (f) {
        idpTapeFilter = f;
        document.querySelectorAll('#view-intraday .idp-rail-tab[data-tape-filter]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tapeFilter === f);
        });
        const rail = document.getElementById('idp-tape-rail');
        if (rail) rail.scrollLeft = 0;
        renderTapeRail();
    };

    window.toggleIdpTapePause = function () {
        idpTapePaused = !idpTapePaused;
        const btn = document.getElementById('idp-tape-pause-btn');
        if (btn) {
            btn.classList.toggle('active', idpTapePaused);
            btn.title = idpTapePaused ? 'Resume live tape events' : 'Pause live tape stream';
            btn.innerHTML = `<i data-lucide="${idpTapePaused ? 'play' : 'pause'}" style="width:12px; height:12px;"></i>`;
            if (window.lucide?.createIcons) window.lucide.createIcons({ root: btn });
        }
    };

    window.toggleIdpTapeSound = function () {
        idpTapeSound = !idpTapeSound;
        storage.set('idp_tape_sound_v1', String(idpTapeSound));
        const btn = document.getElementById('idp-tape-sound-btn');
        if (btn) {
            btn.classList.toggle('active', idpTapeSound);
            btn.title = idpTapeSound ? 'Mute tape alert chime' : 'Enable subtle tape alert chime';
            btn.innerHTML = `<i data-lucide="${idpTapeSound ? 'volume-2' : 'volume-x'}" style="width:12px; height:12px;"></i>`;
            if (window.lucide?.createIcons) window.lucide.createIcons({ root: btn });
        }
        if (idpTapeSound) playTapeChime(true);
    };

    function renderTapeRail() {
        const rail = document.getElementById('idp-tape-rail');
        if (!rail) return;

        let list = idpTapeEvents;
        const explicitDirTab = idpTapeFilter === 'SS' || idpTapeFilter === 'HOD' || idpTapeFilter === 'LOD';
        if (!explicitDirTab) {
            if (idpDirection === 'LONG') list = list.filter(e => e.side === 'LONG');
            else if (idpDirection === 'SHORT') list = list.filter(e => e.side === 'SHORT');
        }

        if (idpTapeFilter !== 'ALL') {
            list = list.filter(e => String(e.type || '').startsWith(idpTapeFilter));
        }

        if (!list.length) {
            rail.innerHTML = '<span style="font-size:0.71rem; color:var(--idp-text-muted);">No matching tape triggers in this filter bucket.</span>';
            syncIdpRails();
            return;
        }

        rail.innerHTML = list.slice(0, 22).map(ev => {
            const isShort = ev.side === 'SHORT';
            const tagColor = ev.type === 'SS' ? '#10b981'
                : (ev.type === 'HOD' ? '#22c55e'
                : (ev.type === 'LOD' ? '#ef4444'
                : (ev.type === 'RVOL' ? '#f59e0b'
                : (isShort ? '#f87171' : '#38bdf8'))));
            const selected = idpSelectedTicker === ev.symbol ? 'selected' : '';
            return `
                <button type="button" class="idp-tape-chip ${selected}" onclick="window.selectIntradayTicker('${escHtml(ev.symbol)}', true, true)">
                    <span class="idp-chip-meta" style="color:${tagColor}; font-weight:700;">${escHtml(ev.type)}</span>
                    <span class="idp-chip-sym">${escHtml(ev.symbol)}</span>
                    <span class="idp-chip-meta" style="color:${ev.change >= 0 ? '#22c55e' : '#ef4444'};">${ev.change >= 0 ? '+' : ''}${Number(ev.change || 0).toFixed(1)}%</span>
                    <span class="idp-chip-meta">${escHtml(ev.detail || '')}</span>
                    <span class="idp-chip-meta" style="color:var(--idp-text-muted);">${escHtml(ev.ts || '')}</span>
                </button>
            `;
        }).join('');
        syncIdpRails();
    }

    // ── 3. Collapsible Intraday Sector Money Flow & Breadth Radar ───────────
    function applySectorCollapseUI(animate = false) {
        const body = document.getElementById('idp-sector-body');
        const chev = document.getElementById('idp-sector-chevron');
        if (chev) chev.style.transform = idpSectorExpanded ? 'rotate(180deg)' : 'rotate(0deg)';
        if (body && animate && window.motionAccordion?.animateCollapse) {
            window.motionAccordion.animateCollapse(body, idpSectorExpanded, {
                collapsedClass: 'collapsed',
                onAfterOpen: syncIdpRails,
            });
        } else {
            if (body) body.classList.toggle('collapsed', !idpSectorExpanded);
            if (idpSectorExpanded) syncIdpRails();
        }
    }

    window.toggleIdpSectorRadar = function () {
        idpSectorExpanded = !idpSectorExpanded;
        storage.set('idp_sector_expanded_v1', String(idpSectorExpanded));
        applySectorCollapseUI(true);
    };

    window.selectIdpSector = function (sector) {
        idpSectorFilter = (idpSectorFilter !== 'all' && idpSectorFilter.toUpperCase() === sector.toUpperCase()) ? 'all' : sector;
        const badge = document.getElementById('idp-active-sector-tag');
        if (badge) {
            if (idpSectorFilter !== 'all') {
                badge.textContent = `Sector: ${idpSectorFilter} ×`;
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        }
        applyFiltersAndRender();
    };

    function renderSectorRadar() {
        const summaryEl = document.getElementById('idp-sector-summary-text');
        const rail = document.getElementById('idp-sector-rail');
        if (summaryEl) {
            if (idpSectorFlow.length) {
                const leaders = idpSectorFlow.slice(0, 3).map(s => `${s.sector} ${s.avg_change >= 0 ? '+' : ''}${s.avg_change}%`).join(' · ');
                summaryEl.textContent = `Leaders: ${leaders}`;
            } else {
                summaryEl.textContent = 'Aggregating NSE sector turnover & breadth...';
            }
        }
        if (!rail) return;
        if (!idpSectorFlow.length) {
            rail.innerHTML = '<span style="font-size:0.72rem; color:var(--idp-text-muted);">No sector flow data available yet.</span>';
            syncIdpRails();
            return;
        }
        rail.innerHTML = idpSectorFlow.map(s => {
            const active = idpSectorFilter !== 'all' && idpSectorFilter.toUpperCase() === s.sector.toUpperCase() ? 'active' : '';
            const chgCol = s.avg_change >= 0 ? '#22c55e' : '#ef4444';
            return `
                <div class="idp-sector-tile ${active}" onclick="window.selectIdpSector('${escHtml(s.sector)}')">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                        <span style="font-size:0.73rem; font-weight:700; color:var(--idp-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escHtml(s.sector)}</span>
                        <span style="font-family:var(--idp-mono); font-size:0.73rem; font-weight:700; color:${chgCol};">${s.avg_change >= 0 ? '+' : ''}${s.avg_change}%</span>
                    </div>
                    <div class="idp-adv-bar"><div class="idp-adv-fill" style="width:${s.adv_pct}%;"></div></div>
                    <div style="display:flex; justify-content:space-between; font-family:var(--idp-mono); font-size:0.64rem; color:var(--idp-text-muted);">
                        <span>${s.adv}↑ / ${s.dec}↓ · ${s.above_vwap_pct}% &gt;VWAP</span>
                        <span>${fmtTurnover(s.turnover_cr)}</span>
                    </div>
                    <div style="display:flex; justify-content:space-between; font-family:var(--idp-mono); font-size:0.63rem; color:var(--idp-text-secondary);">
                        <span>Top: ${escHtml(s.top_ticker || '-')}</span>
                        <span style="color:${rrgColor(s.rrg_quadrant)};">${escHtml(s.rrg_quadrant || '')}</span>
                    </div>
                </div>
            `;
        }).join('');
        syncIdpRails();
    }

    // ── 4. Direction-Aware Playbook Presets Bar ─────────────────────────────
    function renderPlaybooksBar(pool) {
        const container = document.getElementById('idp-playbook-buttons');
        if (!container) return;

        const presets = idpDirection === 'SHORT'
            ? [
                { id: 'all', label: 'All Short', count: pool.length },
                { id: 'gap_fade', label: 'Gap Down Fade', count: pool.filter(x => x.is_gap_fade).length, color: '#ef4444' },
                { id: 'vwap_reject', label: 'VWAP Reject', count: pool.filter(x => x.is_vwap_reject).length, color: '#f87171' },
                { id: 'lod_break', label: 'LOD Breakdown', count: pool.filter(x => x.is_lod_break).length, color: '#ef4444' },
                { id: 'high_rvol', label: 'High RVOL Sell', count: pool.filter(x => x.is_high_rvol_sell).length, color: '#f59e0b' },
                { id: 'weak_ims', label: 'Weak IMS', count: pool.filter(x => x.is_weak_ims).length, color: '#c084fc' }
            ]
            : [
                { id: 'all', label: idpDirection === 'BOTH' ? 'All Setups' : 'All Long', count: pool.length },
                { id: 'strong_start', label: '⚡ Strong Start', count: pool.filter(x => x.is_strong_start).length, color: '#10b981' },
                { id: 'gap_go', label: 'Gap & Go', count: pool.filter(x => x.is_gap_go).length, color: '#22c55e' },
                { id: 'vwap_reclaim', label: 'VWAP Reclaim', count: pool.filter(x => x.is_vwap_reclaim).length, color: '#38bdf8' },
                { id: 'hod_break', label: 'HOD / ORB Break', count: pool.filter(x => x.is_hod_break).length, color: '#4ade80' },
                { id: 'high_rvol', label: 'High RVOL', count: pool.filter(x => x.is_high_rvol || (idpDirection === 'BOTH' && x.rvol >= 1.5)).length, color: '#f59e0b' },
                { id: 'strong_ims', label: 'Strong IMS', count: pool.filter(x => x.is_strong_ims).length, color: '#a855f7' },
                { id: 'confluence', label: 'Swing Confluence', count: pool.filter(x => x.is_confluence).length, color: '#c084fc' }
            ];

        if (!presets.some(p => p.id === idpPreset)) idpPreset = 'all';

        container.innerHTML = presets.map(p => {
            const isAct = idpPreset === p.id;
            const actCls = isAct ? (idpDirection === 'SHORT' ? 'active active-short' : 'active') : '';
            return `
                <button type="button" class="idp-pb-btn ${actCls}" onclick="window.applyIntradayFilter('${p.id}')">
                    <span>${p.label}</span>
                    <span class="idp-pb-cnt" style="${p.color ? 'color:' + p.color + ';' : ''}">${p.count}</span>
                </button>
            `;
        }).join('');
    }

    // ── 5. View Mode A: Unified High-Density Execution Table ────────────────
    function renderSignalSummaryHtml(s) {
        const parts = [];
        if (s.is_pdh_break) parts.push(`<span style="color:#38bdf8;" title="Broke Prev Day High ₹${fmtNum(s.pdh, 1)}">PDH</span>`);
        else if (s.is_pdl_break) parts.push(`<span style="color:#f87171;" title="Broke Prev Day Low ₹${fmtNum(s.pdl, 1)}">PDL</span>`);
        if (s.mcs_score !== null && s.mcs_score !== undefined) {
            const col = s.mcs_score >= 75 ? '#38bdf8' : '#94a3b8';
            parts.push(`<span style="color:${col};">MCS ${s.mcs_score}</span>`);
        }
        if (s.ep_active) parts.push('<span style="color:#fbbf24;">EP</span>');
        if (s.bs_active) parts.push('<span style="color:#38bdf8;">BS</span>');
        if (s.rrg_quadrant) {
            const shortQ = s.rrg_quadrant === 'Leading' ? 'LEAD' : (s.rrg_quadrant === 'Improving' ? 'IMPR' : (s.rrg_quadrant === 'Weakening' ? 'WEAK' : 'LAG'));
            parts.push(`<span style="color:${rrgColor(s.rrg_quadrant)};">${shortQ}</span>`);
        }
        if ((s.news_count || 0) > 0) parts.push(`<span style="color:#c084fc;">NEWS(${s.news_count})</span>`);
        return parts.length ? `<span class="idp-sig-text">${parts.join('<span style="color:#475569;">·</span>')}</span>` : '<span style="color:var(--idp-text-muted); font-size:0.68rem;">—</span>';
    }

    function renderExecutionTable() {
        const tableWrap = document.getElementById('idp-table-wrap');
        const gridWrap = document.getElementById('idp-scanners-grid');
        if (tableWrap) tableWrap.style.display = 'block';
        if (gridWrap) gridWrap.style.display = 'none';

        document.querySelectorAll('#idp-table thead th[data-sort]').forEach(th => {
            const f = th.dataset.sort;
            th.classList.toggle('sorted', idpSort.field === f);
            const arrow = th.querySelector('.idp-sort-arrow');
            if (arrow) arrow.textContent = idpSort.field === f ? (idpSort.dir === 'asc' ? '↑' : '↓') : '';
        });

        const tbody = document.getElementById('idp-table-body');
        if (!tbody) return;

        if (!idpFiltered.length) {
            tbody.innerHTML = `<tr><td colspan="10" style="padding:2.5rem; text-align:center; color:var(--idp-text-muted);">
                No liquid intraday setups match the current filters (Price &gt; ₹${idpGate.minPrice}, MCap &ge; ₹${idpGate.minMcapB}B, Turnover &gt; ₹${idpGate.minTurnoverM}M).
                <div style="margin-top:8px;"><button type="button" class="idp-btn" onclick="window.resetAllIntradayFilters()">Reset Filters</button></div>
            </td></tr>`;
            return;
        }

        tbody.innerHTML = idpFiltered.slice(0, 150).map(s => {
            const sym = s.clean_ticker;
            const side = getActiveSide(s);
            const score = getActiveScore(s);
            const selected = idpSelectedTicker === sym ? 'idp-row-selected' : '';
            const tickCls = s._tickDir === 'up' ? 'idp-tick-up' : (s._tickDir === 'down' ? 'idp-tick-down' : '');
            const chgCol = s.change > 0 ? '#22c55e' : (s.change < 0 ? '#ef4444' : '#94a3b8');
            const alpha = Number.isFinite(Number(s.intraday_alpha_pct)) ? Number(s.intraday_alpha_pct) : parseFloat((s.change - idpNiftyChg).toFixed(2));
            const alphaCol = alpha >= 1.5 ? '#38bdf8' : (alpha <= -1.5 ? '#f87171' : 'var(--idp-text-muted)');
            const vwapCol = s.dist_to_vwap_pct >= 0 ? '#22c55e' : '#ef4444';
            const rangeCol = s.day_range_pct >= 75 ? '#22c55e' : (s.day_range_pct <= 25 ? '#ef4444' : '#38bdf8');
            const rvolCol = s.rvol >= 2.0 ? '#f59e0b' : (s.rvol >= 1.5 ? '#38bdf8' : '#94a3b8');
            const gapCol = s.gap >= 0 ? '#4ade80' : '#f87171';
            const ftCol = s.change_from_open >= 0 ? '#22c55e' : '#ef4444';
            const lv = side === 'SHORT' ? s.short_levels : s.long_levels;
            const armedDot = idpArmedAlerts.has(sym) ? '<span class="idp-tag-inline" style="color:#fbbf24; border-color:rgba(251,191,36,0.4);" title="Alert Armed">ALERT</span>' : '';
            const ssTag = s.is_strong_start
                ? `<span class="idp-tag-inline" style="color:#10b981; border-color:rgba(16,185,129,0.5); background:rgba(16,185,129,0.12);" title="Strong Start Confirmed: Gap ${s.gap >= 0 ? '+' : ''}${s.gap.toFixed(1)}% · 30m Vol (09:15–09:45) ${s.ss_vol15m_pct != null ? Math.round(s.ss_vol15m_pct) + '%' + (s.ss_vol15m_exact ? '' : '~') : '--'} · >PDH · LoD Stop ${s.ss_lod_stop_pct != null ? s.ss_lod_stop_pct.toFixed(1) + '%' : '--'}">⚡SS</span>`
                : '';
            const wlTag = s.in_watchlist ? '<span class="idp-tag-inline" style="color:#fbbf24; border-color:rgba(251,191,36,0.35);" title="In Your Watchlist">WL</span>' : '';
            const guardTag = s.near_circuit
                ? `<span class="idp-tag-inline" style="color:#fca5a5; border-color:rgba(239,68,68,0.45); background:rgba(239,68,68,0.12);" title="Near ${s.near_circuit === 'UC' ? 'Upper' : 'Lower'} Circuit Limit">${s.near_circuit}</span>`
                : (s.is_extended ? `<span class="idp-tag-inline" style="color:#fbbf24; border-color:rgba(245,158,11,0.4);" title="Extended (${s.dist_to_vwap_pct}% VWAP / ${s.adr_consumed_pct}% ADR)">EXT</span>` : '');

            const vol15Sub = (s.ss_vol15m_exact && s.ss_vol15m_pct != null)
                ? `<div style="color:${s.ss_vol_pass ? '#10b981' : 'var(--idp-text-muted)'}; font-size:0.61rem;" title="Opening 30m Volume (09:15–09:45 IST) vs 20D Avg">30m ${Math.round(s.ss_vol15m_pct)}%</div>`
                : `<div style="color:var(--idp-text-muted); font-size:0.63rem;">${fmtTurnover(s.turnover_cr)}</div>`;

            return `
                <tr class="${selected} ${tickCls}" data-symbol="${escHtml(sym)}" onclick="window.selectIntradayTicker('${escHtml(sym)}', true)">
                    <td>
                        <div class="idp-sym-cell">
                            <div class="idp-sym-top">
                                <span class="idp-sym-ticker">${escHtml(sym)}</span>
                                ${idpDirection === 'BOTH' ? `<span style="font-family:var(--idp-mono); font-size:0.59rem; font-weight:700; color:${side === 'SHORT' ? '#f87171' : '#4ade80'};">${side}</span>` : ''}
                                ${ssTag}${wlTag}${guardTag}${armedDot}
                            </div>
                            <span class="idp-sym-sub">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(s.symbol, { fallbackSector: s.sector || 'NSE Equity' }) : escHtml(s.sector || 'NSE Equity')}</span>
                        </div>
                    </td>
                    <td class="idp-tcs-td" onclick="event.stopPropagation();">${window.TcsStore ? window.TcsStore.renderTableCell(sym, { view: 'intraday', label: 'Intraday Pro' }) : '—'}</td>
                    <td style="font-family:var(--idp-mono); font-weight:700;">${fmtInr(s.close)}</td>
                    <td style="font-family:var(--idp-mono);">
                        <div style="font-weight:700; color:${chgCol};">${s.change >= 0 ? '+' : ''}${s.change.toFixed(2)}%</div>
                        <div style="font-size:0.61rem; font-weight:600; color:${alphaCol};" title="Intraday Relative Strength vs Nifty 50">α ${alpha >= 0 ? '+' : ''}${alpha.toFixed(1)}%</div>
                    </td>
                    <td style="font-family:var(--idp-mono); font-size:0.7rem;">
                        <div style="color:${gapCol};">${s.gap >= 0 ? '+' : ''}${s.gap.toFixed(1)}% gap</div>
                        <div style="color:${ftCol}; font-size:0.64rem;">${s.change_from_open >= 0 ? '+' : ''}${s.change_from_open.toFixed(1)}% open</div>
                    </td>
                    <td style="font-family:var(--idp-mono); font-size:0.71rem;">
                        <div style="color:${vwapCol}; font-weight:600;">${s.dist_to_vwap_pct >= 0 ? '+' : ''}${s.dist_to_vwap_pct.toFixed(2)}%</div>
                        <div style="color:var(--idp-text-muted); font-size:0.63rem;">₹${fmtNum(s.vwap, 1)}</div>
                    </td>
                    <td>
                        <div class="idp-range-bar-wrap" title="Day Range Position: ${s.day_range_pct}% | Low ₹${s.low} – High ₹${s.high}">
                            <div style="display:flex; justify-content:space-between; font-family:var(--idp-mono); font-size:0.62rem; color:var(--idp-text-muted);">
                                <span>${s.day_range_pct}%</span>
                                <span>${side === 'SHORT' ? `${s.dist_to_lod_pct.toFixed(1)}% LOD` : `${s.dist_to_hod_pct.toFixed(1)}% HOD`}</span>
                            </div>
                            <div class="idp-range-track">
                                <div class="idp-range-fill" style="width:${s.day_range_pct}%; background:${rangeCol};"></div>
                                <div class="idp-range-dot" style="left:${s.day_range_pct}%;"></div>
                            </div>
                        </div>
                    </td>
                    <td style="font-family:var(--idp-mono); font-size:0.71rem;">
                        <div style="color:${rvolCol}; font-weight:700;">${s.rvol.toFixed(2)}x</div>
                        ${vol15Sub}
                    </td>
                    <td>${renderSignalSummaryHtml(s)}</td>
                    <td style="font-family:var(--idp-mono);">
                        <div style="font-weight:800; color:${scoreColor(score, side)};">${score}/10</div>
                        <div style="font-size:0.62rem; color:var(--idp-text-muted);">Trg ₹${fmtNum(lv?.trigger, 1)}</div>
                    </td>
                </tr>
            `;
        }).join('') + (idpFiltered.length > 150
            ? `<tr><td colspan="10" style="padding:10px 12px; text-align:center; font-size:0.7rem; color:var(--idp-text-muted); background:var(--surface-soft, rgba(15,23,42,0.35));">Showing top 150 of ${idpFiltered.length} matching setups (sorted by ${escHtml(idpSort.field)}) — refine filters or search to narrow further.</td></tr>`
            : '');
    }

    // ── 6. View Mode B: Balanced 2x2 Multi-Scanner Grid ─────────────────────
    function renderScannerGrid(basePool) {
        const tableWrap = document.getElementById('idp-table-wrap');
        const gridWrap = document.getElementById('idp-scanners-grid');
        if (tableWrap) tableWrap.style.display = 'none';
        if (gridWrap) gridWrap.style.display = 'grid';
        if (!gridWrap) return;

        let decks;
        if (idpDirection === 'SHORT') {
            decks = [
                { id: 'gap_fade', preset: 'gap_fade', title: 'Gap Down & Fade', color: '#ef4444', items: basePool.filter(x => x.is_gap_fade).sort((a, b) => a.gap - b.gap), metric: s => `${s.gap.toFixed(1)}% gap` },
                { id: 'vwap_reject', preset: 'vwap_reject', title: 'VWAP Rejection', color: '#f87171', items: basePool.filter(x => x.is_vwap_reject).sort((a, b) => a.dist_to_vwap_pct - b.dist_to_vwap_pct), metric: s => `${s.dist_to_vwap_pct.toFixed(2)}% VWAP` },
                { id: 'lod_break', preset: 'lod_break', title: 'LOD Breakdowns', color: '#ef4444', items: basePool.filter(x => x.is_lod_break).sort((a, b) => a.day_range_pct - b.day_range_pct), metric: s => `${s.dist_to_lod_pct.toFixed(1)}% LOD` },
                { id: 'high_rvol_sell', preset: 'high_rvol', title: 'High RVOL Distribution', color: '#f59e0b', items: basePool.filter(x => x.is_high_rvol_sell).sort((a, b) => b.rvol - a.rvol), metric: s => `${s.rvol.toFixed(1)}x Vol` }
            ];
        } else if (idpDirection === 'BOTH') {
            decks = [
                { id: 'strong_start_gap', preset: 'strong_start', title: 'LONG · ⚡ Strong Start & Gap Go', color: '#10b981', items: basePool.filter(x => x.is_strong_start || x.is_gap_go).sort((a, b) => (Number(b.is_strong_start) - Number(a.is_strong_start)) || (b.gap - a.gap)), metric: s => s.is_strong_start ? `⚡SS +${s.gap.toFixed(1)}%` : `+${s.gap.toFixed(1)}% gap` },
                { id: 'hod_vwap_long', preset: 'hod_break', title: 'LONG · HOD / ORB & VWAP Reclaim', color: '#4ade80', items: basePool.filter(x => x.is_hod_break || x.is_vwap_reclaim).sort((a, b) => (Number(b.is_hod_break) - Number(a.is_hod_break)) || (b.intraday_score - a.intraday_score)), metric: s => s.is_hod_break ? `${s.dist_to_hod_pct.toFixed(1)}% HOD` : `+${s.dist_to_vwap_pct.toFixed(1)}% VWP` },
                { id: 'gap_vwap_short', preset: 'gap_fade', title: 'SHORT · Gap Fade & VWAP Reject', color: '#f87171', items: basePool.filter(x => x.is_gap_fade || x.is_vwap_reject).sort((a, b) => (Number(b.is_gap_fade) - Number(a.is_gap_fade)) || (a.change - b.change)), metric: s => s.is_gap_fade ? `${s.gap.toFixed(1)}% gap` : `${s.dist_to_vwap_pct.toFixed(1)}% VWP` },
                { id: 'lod_rvol_short', preset: 'lod_break', title: 'SHORT · LOD Breaks & RVOL Sell', color: '#ef4444', items: basePool.filter(x => x.is_lod_break || x.is_high_rvol_sell).sort((a, b) => (Number(b.is_lod_break) - Number(a.is_lod_break)) || (b.rvol - a.rvol)), metric: s => s.is_lod_break ? `${s.dist_to_lod_pct.toFixed(1)}% LOD` : `${s.rvol.toFixed(1)}x Vol` }
            ];
        } else {
            decks = [
                { id: 'gap_go', preset: 'gap_go', title: 'Gap & Go / Strong Start', color: '#22c55e', items: basePool.filter(x => x.is_gap_go || x.is_strong_start).sort((a, b) => (Number(b.is_strong_start) - Number(a.is_strong_start)) || (b.gap - a.gap)), metric: s => s.is_strong_start ? `⚡SS +${s.gap.toFixed(1)}%` : `+${s.gap.toFixed(1)}% gap` },
                { id: 'vwap_reclaim', preset: 'vwap_reclaim', title: 'VWAP Reclaim & Hold', color: '#38bdf8', items: basePool.filter(x => x.is_vwap_reclaim).sort((a, b) => b.intraday_score - a.intraday_score), metric: s => `+${s.dist_to_vwap_pct.toFixed(2)}% VWAP` },
                { id: 'hod_break', preset: 'hod_break', title: 'HOD / ORB Breakouts', color: '#4ade80', items: basePool.filter(x => x.is_hod_break).sort((a, b) => b.rvol - a.rvol), metric: s => `${s.dist_to_hod_pct.toFixed(1)}% HOD` },
                { id: 'confluence', preset: 'confluence', title: 'High RVOL & Confluence', color: '#a855f7', items: basePool.filter(x => x.is_confluence || x.is_high_rvol).sort((a, b) => (b.convergence_count - a.convergence_count) || (b.rvol - a.rvol)), metric: s => `${s.rvol.toFixed(1)}x · ${s.intraday_score}/10` }
            ];
        }

        gridWrap.innerHTML = decks.map(d => `
            <div class="idp-scanner-deck">
                <div class="idp-deck-head" style="cursor:pointer;" onclick="window.applyIntradayFilter('${d.preset}')" title="Open full ${escHtml(d.title)} list in Unified Table">
                    <span class="idp-deck-title" style="color:${d.color};">${d.title}</span>
                    <span class="idp-deck-count">${d.items.length} setups ↗</span>
                </div>
                <div class="idp-deck-list">
                    ${d.items.length ? d.items.slice(0, 25).map(s => {
                        const sel = idpSelectedTicker === s.clean_ticker ? 'selected' : '';
                        const chgCol = s.change >= 0 ? '#22c55e' : '#ef4444';
                        return `
                            <div class="idp-deck-row ${sel}" data-symbol="${escHtml(s.clean_ticker)}" onclick="window.selectIntradayTicker('${escHtml(s.clean_ticker)}', true)">
                                <div style="min-width:0;">
                                    <div style="font-family:var(--idp-mono); font-size:0.76rem; font-weight:700; color:var(--idp-text);">${escHtml(s.clean_ticker)}</div>
                                    <div style="font-family:var(--idp-mono); font-size:0.64rem; color:var(--idp-text-muted);">${fmtInr(s.close)}</div>
                                </div>
                                <div style="text-align:right; font-family:var(--idp-mono); font-size:0.72rem; font-weight:700; color:${chgCol};">${s.change >= 0 ? '+' : ''}${s.change.toFixed(1)}%</div>
                                <div style="text-align:right; font-family:var(--idp-mono); font-size:0.68rem; color:${d.color};">${d.metric(s)}</div>
                            </div>
                        `;
                    }).join('') : '<div style="padding:1.5rem; text-align:center; font-size:0.72rem; color:var(--idp-text-muted);">No liquid setups in this scanner right now.</div>'}
                </div>
            </div>
        `).join('');
    }

    // ── 7. Docked Right Split-Pane Execution Desk & 5m/15m Live Chart ───────
    function findCandidate(sym) {
        const clean = cleanSym(sym);
        return idpUniverse.find(x => x.clean_ticker === clean) || null;
    }

    function highlightSelection() {
        document.querySelectorAll('#idp-table-body tr[data-symbol]').forEach(tr => {
            tr.classList.toggle('idp-row-selected', tr.dataset.symbol === idpSelectedTicker);
        });
        document.querySelectorAll('#idp-scanners-grid .idp-deck-row[data-symbol]').forEach(r => {
            r.classList.toggle('selected', r.dataset.symbol === idpSelectedTicker);
        });
        document.querySelectorAll('#idp-tape-rail .idp-tape-chip').forEach(btn => {
            const sym = btn.querySelector('.idp-chip-sym')?.textContent?.trim();
            btn.classList.toggle('selected', sym === idpSelectedTicker);
        });
    }

    window.selectIntradayTicker = function (ticker, openMobile = false, fromTape = false) {
        const sym = cleanSym(ticker);
        if (!sym) return;
        idpSelectedTicker = sym;
        idpPinnedTapeTicker = fromTape ? sym : null;
        idpCustomEntry = null;
        idpCustomStop = null;
        if (idpPreset === 'strong_start' && idpDirection !== 'SHORT') {
            idpStopAnchor = 'lod';
        } else if (idpStopAnchor === 'custom') {
            idpStopAnchor = 'smart';
        }
        highlightSelection();
        renderExecutionDesk(sym);
        if (!idpOpen15mMap.has(sym)) {
            hydrateIntradayOpen15m(false, [sym]);
        }
        if (openMobile && window.innerWidth < 1280) {
            document.getElementById('idp-inspector-pane')?.classList.add('mobile-open');
        }
    };

    window.closeMobileIntradayDesk = function () {
        document.getElementById('idp-inspector-pane')?.classList.remove('mobile-open');
    };

    window.setIdpInspectorTab = function (tab) {
        idpInspectorTab = tab;
        document.querySelectorAll('#view-intraday .idp-insp-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.inspTab === tab);
        });
        if (idpSelectedTicker) renderExecutionDesk(idpSelectedTicker);
    };

    window.setIdpChartTimeframe = function (tf) {
        idpChartTf = tf === '15m' ? '15m' : '5m';
        document.querySelectorAll('#idp-insp-body .idp-rail-tab[data-tf]').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tf === idpChartTf);
        });
        if (idpSelectedTicker) loadAndDrawIntradayChart(idpSelectedTicker);
    };

    function getResolvedEntry(item, side) {
        const lv = side === 'SHORT' ? item.short_levels : item.long_levels;
        if (Number.isFinite(Number(idpCustomEntry)) && Number(idpCustomEntry) > 0) {
            return Number(idpCustomEntry);
        }
        return lv.trigger;
    }

    function getResolvedStop(item, side) {
        const lv = side === 'SHORT' ? item.short_levels : item.long_levels;
        if (idpStopAnchor === 'custom' && Number.isFinite(Number(idpCustomStop)) && Number(idpCustomStop) > 0) {
            return Number(idpCustomStop);
        }
        if (idpStopAnchor === 'orb' && item._orb && item._orb.high > 0 && item._orb.low > 0) {
            return side === 'SHORT'
                ? parseFloat((item._orb.high * 1.001).toFixed(2))
                : parseFloat((item._orb.low * 0.999).toFixed(2));
        }
        if (idpStopAnchor === 'lod') {
            const exact = side === 'SHORT' ? Number(item.high) : Number(item.low);
            if (Number.isFinite(exact) && exact > 0) return parseFloat(exact.toFixed(2));
        }
        if (idpStopAnchor === 'vwap') return lv.stop_vwap;
        if (idpStopAnchor === 'session') return lv.stop_session;
        if (idpStopAnchor === 'atr') return lv.stop_atr;
        return lv.stop;
    }

    function buildIntradayCandlesSVG(candles, item, side) {
        const trigger = getResolvedEntry(item, side);
        const stopPx = getResolvedStop(item, side);
        const riskPerSh = Math.max(0.05, side === 'SHORT' ? (stopPx - trigger) : (trigger - stopPx));
        const target2r = side === 'SHORT' ? (trigger - riskPerSh * 2) : (trigger + riskPerSh * 2);

        const toIstInfo = (t) => {
            const ms = Number(t) > 1e12 ? Number(t) : Number(t) * 1000;
            if (!Number.isFinite(ms) || ms <= 0) return { day: '', mins: -1 };
            const d = new Date(ms + 5.5 * 60 * 60 * 1000);
            return { day: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
        };

        let bars = [];
        let lastDay = '';
        let orbHigh = null;
        let orbLow = null;

        if (Array.isArray(candles) && candles.length >= 4) {
            lastDay = toIstInfo(candles[candles.length - 1].time).day;
            const todayBars = lastDay ? candles.filter(b => toIstInfo(b.time).day === lastDay) : [];

            // Extract true 09:15-09:30 IST Opening Range (ORB-15) from today's intraday candles
            if (todayBars.length) {
                let orbBars = todayBars.filter(b => {
                    const m = toIstInfo(b.time).mins;
                    return m >= 555 && m < 570;
                });
                if (!orbBars.length) {
                    orbBars = todayBars.slice(0, idpChartTf === '15m' ? 1 : 3);
                }
                const hs = orbBars.map(b => Number(b.high)).filter(v => Number.isFinite(v) && v > 0);
                const ls = orbBars.map(b => Number(b.low)).filter(v => Number.isFinite(v) && v > 0);
                if (hs.length && ls.length) {
                    orbHigh = parseFloat(Math.max(...hs).toFixed(2));
                    orbLow = parseFloat(Math.min(...ls).toFixed(2));
                    item._orb = { high: orbHigh, low: orbLow };
                }
            }

            if (idpChartTf === '5m' && todayBars.length >= 12) {
                bars = todayBars.slice(-75);
            } else {
                bars = candles.slice(-46);
            }
        }

        // Update ORB-15 status banner & Stop Anchor dropdown option dynamically
        const orbNoteEl = document.getElementById('idp-chart-orb-note');
        if (orbNoteEl) {
            if (orbHigh && orbLow) {
                if (item.close > orbHigh) {
                    const ext = (((item.close - orbHigh) / orbHigh) * 100).toFixed(1);
                    orbNoteEl.innerHTML = `<span style="color:#38bdf8;">OR-15 ₹${orbLow.toFixed(1)}–₹${orbHigh.toFixed(1)}</span> · <span style="color:#4ade80;">Above ORH +${ext}%</span>`;
                } else if (item.close < orbLow) {
                    const ext = (((orbLow - item.close) / orbLow) * 100).toFixed(1);
                    orbNoteEl.innerHTML = `<span style="color:#38bdf8;">OR-15 ₹${orbLow.toFixed(1)}–₹${orbHigh.toFixed(1)}</span> · <span style="color:#f87171;">Below ORL -${ext}%</span>`;
                } else {
                    orbNoteEl.innerHTML = `<span style="color:#38bdf8;">OR-15 ₹${orbLow.toFixed(1)}–₹${orbHigh.toFixed(1)}</span> · <span>Inside OR</span>`;
                }
            } else {
                orbNoteEl.textContent = 'TRG / STP / 2R Plotted';
            }
        }
        const anchorSel = document.getElementById('idp-sizer-anchor');
        if (anchorSel && orbHigh && orbLow) {
            const orbOpt = anchorSel.querySelector('option[value="orb"]');
            if (orbOpt) {
                const orbStp = side === 'SHORT' ? (orbHigh * 1.001) : (orbLow * 0.999);
                orbOpt.textContent = `OR-15 ${side === 'SHORT' ? 'High' : 'Low'} (₹${orbStp.toFixed(1)})`;
            }
        }

        const W = 368; const H = 184;
        const padL = 6; const padR = 72; const padT = 10; const padB = 8;
        const volZoneH = bars.length ? 30 : 0;
        const volGap = bars.length ? 6 : 0;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB - volZoneH - volGap;
        const volTopY = padT + plotH + volGap;
        const volBotY = H - padB;

        const pdhVal = Number(item.pdh || 0);
        const pdlVal = Number(item.pdl || 0);
        const showPdh = pdhVal > 0 && Math.abs(pdhVal - trigger) / Math.max(1, trigger) <= 0.06;
        const showPdl = pdlVal > 0 && Math.abs(pdlVal - trigger) / Math.max(1, trigger) <= 0.06;

        if (!bars.length) {
            const pts = [item.low, item.open, item.vwap, item.close, item.high, trigger, stopPx].filter(v => Number.isFinite(v) && v > 0);
            if (showPdh) pts.push(pdhVal);
            if (showPdl) pts.push(pdlVal);
            const minV = Math.min(...pts) * 0.994;
            const maxV = Math.max(...pts) * 1.006;
            const span = Math.max(0.01, maxV - minV);
            const toY = v => padT + plotH - ((v - minV) / span) * plotH;
            const line = (val, lbl, col, dash) => {
                const y = toY(val).toFixed(1);
                return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${col}" stroke-width="1" stroke-dasharray="${dash}" opacity="0.85" />
                        <text x="${W - padR + 5}" y="${Number(y) + 3}" fill="${col}" font-size="8.5" font-family="var(--idp-mono)" font-weight="700">${lbl} ₹${val.toFixed(0)}</text>`;
            };
            return `
                <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:${H}px; display:block;">
                    ${showPdh ? line(pdhVal, 'PDH', '#818cf8', '2 3') : ''}
                    ${showPdl ? line(pdlVal, 'PDL', '#fb7185', '2 3') : ''}
                    ${line(item.high, 'HOD', '#4ade80', '2 2')}
                    ${line(item.vwap, 'VWP', '#f59e0b', '3 2')}
                    ${line(trigger, 'TRG', '#38bdf8', '4 2')}
                    ${line(stopPx, 'STP', '#ef4444', '4 2')}
                    ${line(item.low, 'LOD', '#94a3b8', '2 2')}
                    <circle cx="${(W - padR) * 0.5}" cy="${toY(item.close).toFixed(1)}" r="4" fill="#38bdf8" />
                </svg>
            `;
        }

        // Compute session-anchored cumulative VWAP (resets cleanly at each IST 09:15 trading day open)
        let cumPV = 0; let cumV = 0; let prevDay = '';
        const sessionBreaks = [];
        const vwapSegments = [];
        let currentSeg = [];
        let latestDayStartIdx = 0;
        bars.forEach((b, idx) => {
            const d = toIstInfo(b.time).day;
            if (prevDay && d && d !== prevDay) {
                if (currentSeg.length) vwapSegments.push(currentSeg);
                currentSeg = [];
                cumPV = 0;
                cumV = 0;
                sessionBreaks.push(idx);
                if (d === lastDay) latestDayStartIdx = idx;
            }
            prevDay = d || prevDay;
            const typ = (Number(b.high) + Number(b.low) + Number(b.close)) / 3;
            const v = Math.max(1, Number(b.volume || 1));
            cumPV += typ * v;
            cumV += v;
            currentSeg.push({ idx, val: cumPV / cumV });
        });
        if (currentSeg.length) vwapSegments.push(currentSeg);
        const latestSessionVwap = currentSeg.length ? currentSeg[currentSeg.length - 1].val : item.vwap;
        const vwapNoteEl = document.getElementById('idp-chart-vwap-note');
        if (vwapNoteEl && Number.isFinite(latestSessionVwap) && latestSessionVwap > 0) {
            vwapNoteEl.textContent = `VWAP: ₹${latestSessionVwap.toFixed(2)}`;
        }

        const lows = bars.map(b => Number(b.low));
        const highs = bars.map(b => Number(b.high));
        const bounds = [...lows, ...highs, trigger, stopPx].filter(v => Number.isFinite(v) && v > 0);
        if (target2r > 0 && Math.abs(target2r - trigger) / Math.max(1, trigger) < 0.08) bounds.push(target2r);
        if (showPdh && Math.abs(pdhVal - trigger) / Math.max(1, trigger) <= 0.045) bounds.push(pdhVal);
        if (showPdl && Math.abs(pdlVal - trigger) / Math.max(1, trigger) <= 0.045) bounds.push(pdlVal);

        const minV = Math.min(...bounds) * 0.996;
        const maxV = Math.max(...bounds) * 1.004;
        const span = Math.max(0.01, maxV - minV);
        const stepX = plotW / Math.max(1, bars.length);
        const bodyW = Math.max(1.8, Math.min(6, stepX * 0.62));
        const toX = i => padL + i * stepX + stepX * 0.5;
        const toY = v => padT + plotH - ((v - minV) / span) * plotH;

        const sessionDividersSvg = sessionBreaks.map(idx => {
            const x = (padL + idx * stepX).toFixed(1);
            return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="rgba(148,163,184,0.22)" stroke-width="1" stroke-dasharray="2 3" />`;
        }).join('');

        let orbBandSvg = '';
        if (orbHigh && orbLow && orbHigh >= minV && orbLow <= maxV) {
            const bx = (padL + latestDayStartIdx * stepX).toFixed(1);
            const bw = Math.max(4, (W - padR) - (padL + latestDayStartIdx * stepX)).toFixed(1);
            const yH = Math.max(padT, toY(orbHigh));
            const yL = Math.min(H - padB, toY(orbLow));
            const bh = Math.max(1.5, yL - yH);
            orbBandSvg = `
                <rect x="${bx}" y="${yH.toFixed(1)}" width="${bw}" height="${bh.toFixed(1)}" fill="rgba(56,189,248,0.08)" />
                <line x1="${bx}" y1="${yH.toFixed(1)}" x2="${W - padR}" y2="${yH.toFixed(1)}" stroke="rgba(56,189,248,0.38)" stroke-width="0.8" stroke-dasharray="2 2" />
                <line x1="${bx}" y1="${yL.toFixed(1)}" x2="${W - padR}" y2="${yL.toFixed(1)}" stroke="rgba(56,189,248,0.38)" stroke-width="0.8" stroke-dasharray="2 2" />
                <text x="${Number(bx) + 3}" y="${Math.max(padT + 7, yH - 2).toFixed(1)}" fill="rgba(56,189,248,0.75)" font-size="7.5" font-family="var(--idp-mono)" font-weight="700">ORH</text>
            `;
        }

        const candleSvg = bars.map((b, i) => {
            const o = Number(b.open); const h = Number(b.high); const l = Number(b.low); const c = Number(b.close);
            const up = c >= o;
            const col = up ? '#22c55e' : '#ef4444';
            const cx = toX(i);
            const yTop = toY(Math.max(o, c));
            const yBot = toY(Math.min(o, c));
            const bh = Math.max(1.2, yBot - yTop);
            return `
                <line x1="${cx.toFixed(1)}" y1="${toY(h).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${toY(l).toFixed(1)}" stroke="${col}" stroke-width="1" opacity="0.85" />
                <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${yTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${col}" rx="0.5" />
            `;
        }).join('');

        const vwapSvg = vwapSegments.map(seg => {
            const pts = seg.map(p => `${toX(p.idx).toFixed(1)},${toY(p.val).toFixed(1)}`).join(' ');
            return `<polyline points="${pts}" fill="none" stroke="#f59e0b" stroke-width="1.3" stroke-dasharray="3 2" opacity="0.92" />`;
        }).join('');

        const refLine = (val, lbl, col, dash) => {
            if (!Number.isFinite(val) || val < minV || val > maxV) return '';
            const y = toY(val).toFixed(1);
            return `
                <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${col}" stroke-width="1" stroke-dasharray="${dash}" opacity="0.85" />
                <text x="${W - padR + 5}" y="${Number(y) + 3}" fill="${col}" font-size="8.5" font-family="var(--idp-mono)" font-weight="700">${lbl} ₹${val.toFixed(0)}</text>
            `;
        };

        // Simple Volume with Pocket Pivots lower strip + Volume MA polyline
        let volStripSvg = '';
        let volHudHtml = '';
        if (bars.length) {
            const sv = window.MomentumSimpleVolume;
            const volProf = sv
                ? sv.computeProfile(bars, { interval: idpChartTf || '5m', adaptIntradayMa: true })
                : null;
            const vols = bars.map(b => Math.max(0, Number(b.volume) || 0));
            const maxBarVol = Math.max(1, ...vols);
            const barW = Math.max(1.6, Math.min(5.5, stepX * 0.68));
            const dividerColor = sv && sv.isLightTheme() ? 'rgba(15, 23, 42, 0.12)' : 'rgba(148, 163, 184, 0.16)';

            const volBarsSvg = bars.map((b, i) => {
                const v = vols[i];
                if (v <= 0) return '';
                const bh = Math.max(1.5, (v / maxBarVol) * volZoneH);
                const y = (volBotY - bh).toFixed(1);
                const x = (toX(i) - barW / 2).toFixed(1);
                const col = volProf && volProf.bars[i]
                    ? volProf.bars[i].color
                    : (Number(b.close) >= Number(b.open) ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.42)');
                return `<rect x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="${col}" rx="0.5" />`;
            }).join('');

            let volMaSvg = '';
            if (volProf && volProf.maPoints && volProf.maPoints.length > 1) {
                const timeToIdx = new Map(bars.map((b, idx) => [String(b.time), idx]));
                const pts = [];
                volProf.maPoints.forEach(pt => {
                    const idx = timeToIdx.get(String(pt.time));
                    if (idx !== undefined) {
                        const y = volBotY - Math.min(1, pt.value / maxBarVol) * volZoneH;
                        pts.push(`${toX(idx).toFixed(1)},${y.toFixed(1)}`);
                    }
                });
                if (pts.length > 1) {
                    const maCol = volProf.settings.mode === 'simple_pp' ? volProf.palette.maLine : volProf.palette.maLineStd;
                    volMaSvg = `<polyline points="${pts.join(' ')}" fill="none" stroke="${maCol}" stroke-width="1.1" opacity="0.88" />`;
                }
            }

            volStripSvg = `
                <line x1="${padL}" y1="${(volTopY - 2).toFixed(1)}" x2="${W - padR}" y2="${(volTopY - 2).toFixed(1)}" stroke="${dividerColor}" stroke-width="0.75" />
                <text x="${W - padR + 5}" y="${(volTopY + 9).toFixed(1)}" fill="var(--idp-text-muted, #94a3b8)" font-size="7.5" font-family="var(--idp-mono)" font-weight="600">VOL·PP</text>
                ${volBarsSvg}
                ${volMaSvg}
            `;

            if (sv && volProf && volProf.summary) {
                const hudInner = sv.renderHudHtml(volProf.summary, null, { compact: true, settings: volProf.settings });
                if (hudInner) {
                    volHudHtml = `<div class="svpp-hud svpp-hud-inline">${hudInner}</div>`;
                }
            }
        }

        return `
            <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:${H}px; display:block;">
                ${orbBandSvg}
                ${sessionDividersSvg}
                ${showPdh ? refLine(pdhVal, 'PDH', '#818cf8', '2 3') : ''}
                ${showPdl ? refLine(pdlVal, 'PDL', '#fb7185', '2 3') : ''}
                ${refLine(target2r, '2R', '#22c55e', '2 3')}
                ${refLine(trigger, 'TRG', '#38bdf8', '4 2')}
                ${refLine(stopPx, 'STP', '#ef4444', '4 2')}
                ${vwapSvg}
                ${candleSvg}
                ${volStripSvg}
            </svg>
            ${volHudHtml}
        `;
    }

    window.MomentumSimpleVolume?.onChange(() => {
        if (!idpSelectedTicker) return;
        const box = document.getElementById('idp-chart-canvas');
        if (!box) return;
        const item = findCandidate(idpSelectedTicker);
        const cached = idpCandleCache.get(`${idpSelectedTicker}_${idpChartTf}`);
        if (item && cached && Array.isArray(cached.candles)) {
            box.innerHTML = buildIntradayCandlesSVG(cached.candles, item, getActiveSide(item));
        }
    });

    async function loadAndDrawIntradayChart(sym) {
        const box = document.getElementById('idp-chart-canvas');
        if (!box) return;
        const item = findCandidate(sym);
        if (!item) return;
        const side = getActiveSide(item);
        const cacheKey = `${sym}_${idpChartTf}`;
        const cached = idpCandleCache.get(cacheKey);

        if (cached && (Date.now() - cached.ts) < 60_000) {
            box.innerHTML = buildIntradayCandlesSVG(cached.candles, item, side);
            return;
        }

        box.innerHTML = '<div style="height:152px; display:flex; align-items:center; justify-content:center; font-size:0.71rem; color:var(--idp-text-muted); font-family:var(--idp-mono);">Loading ' + idpChartTf + ' NSE candles...</div>';
        try {
            const resp = await fetchJson(`/api/chart/candles/${encodeURIComponent(sym)}?interval=${idpChartTf}&range=5d`, {}, 0);
            const candles = Array.isArray(resp?.candles) ? resp.candles : [];
            idpCandleCache.set(cacheKey, { candles, ts: Date.now() });
            if (idpSelectedTicker === sym) {
                const liveBox = document.getElementById('idp-chart-canvas');
                if (liveBox) {
                    const hadOrb = Boolean(item._orb);
                    liveBox.innerHTML = buildIntradayCandlesSVG(candles, item, side);
                    if (idpStopAnchor === 'orb' && item._orb && !hadOrb) {
                        const stpInp = document.getElementById('idp-sizer-stop');
                        if (stpInp) stpInp.value = getResolvedStop(item, side).toFixed(2);
                        syncExecutionLevelBoxes(item, side);
                        window.recalcIdpSizer(sym);
                        liveBox.innerHTML = buildIntradayCandlesSVG(candles, item, side);
                    }
                }
            }
        } catch {
            if (idpSelectedTicker === sym) {
                const liveBox = document.getElementById('idp-chart-canvas');
                if (liveBox) liveBox.innerHTML = buildIntradayCandlesSVG([], item, side);
            }
        }
    }

    function renderEmptyExecutionDesk() {
        const hdr = document.getElementById('idp-insp-header-content');
        const body = document.getElementById('idp-insp-body');
        const footer = document.getElementById('idp-insp-footer');
        if (hdr) hdr.innerHTML = '<div class="idp-insp-symbol">Select a Setup</div><div class="idp-insp-meta">Click any row, tape trigger, or press J / K</div>';
        if (body) { body.dataset.symbol = ''; body.innerHTML = '<div style="padding:2rem 0.5rem; text-align:center; font-size:0.76rem; color:var(--idp-text-muted);">No intraday ticker selected.</div>'; }
        if (footer) footer.innerHTML = '';
    }

    function renderExecutionDesk(ticker, silentPriceOnly = false) {
        const item = findCandidate(ticker);
        if (!item) { renderEmptyExecutionDesk(); return; }

        const sym = item.clean_ticker;
        const side = getActiveSide(item);
        const lv = side === 'SHORT' ? item.short_levels : item.long_levels;
        const trigger = getResolvedEntry(item, side);
        const stopPx = getResolvedStop(item, side);
        const riskPerSh = Math.max(0.05, side === 'SHORT' ? (stopPx - trigger) : (trigger - stopPx));
        const riskPct = parseFloat(((riskPerSh / Math.max(1, trigger)) * 100).toFixed(2));
        const t15 = parseFloat((side === 'SHORT' ? (trigger - riskPerSh * 1.5) : (trigger + riskPerSh * 1.5)).toFixed(2));
        const t25 = parseFloat((side === 'SHORT' ? (trigger - riskPerSh * 2.5) : (trigger + riskPerSh * 2.5)).toFixed(2));
        const isArmed = idpArmedAlerts.has(sym);

        const hdr = document.getElementById('idp-insp-header-content');
        if (hdr) {
            hdr.innerHTML = `
                <div class="idp-insp-sym-row">
                    <span class="idp-insp-symbol">${escHtml(sym)}</span>
                    <span class="idp-insp-price">${fmtInr(item.close)}</span>
                    <span class="idp-insp-chg" style="color:${item.change >= 0 ? '#22c55e' : '#ef4444'};">${item.change >= 0 ? '+' : ''}${item.change.toFixed(2)}%</span>
                    <span style="font-family:var(--idp-mono); font-size:0.65rem; font-weight:700; color:${side === 'SHORT' ? '#f87171' : '#4ade80'};">${side}</span>
                </div>
                <div class="idp-insp-meta">${escHtml(item.name)} · ${escHtml(item.sector)} · RVOL ${item.rvol.toFixed(2)}x</div>
            `;
        }

        if (silentPriceOnly) {
            if (idpInspectorTab === 'execution') {
                const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
                setTxt('idp-level-trg-val', fmtInr(trigger));
                setTxt('idp-level-stop-val', fmtInr(stopPx));
                setTxt('idp-level-risk-sub', `${riskPct.toFixed(2)}% Risk`);
                setTxt('idp-level-t15-val', fmtInr(t15));
                setTxt('idp-level-t25-val', fmtInr(t25));
                const entInp = document.getElementById('idp-sizer-entry');
                const stpInp = document.getElementById('idp-sizer-stop');
                if (entInp && document.activeElement !== entInp && idpCustomEntry === null) entInp.value = trigger.toFixed(2);
                if (stpInp && document.activeElement !== stpInp && idpStopAnchor !== 'custom') stpInp.value = stopPx.toFixed(2);
                window.recalcIdpSizer(sym);
            }
            return;
        }

        document.querySelectorAll('#view-intraday .idp-insp-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.inspTab === idpInspectorTab);
        });

        const body = document.getElementById('idp-insp-body');
        if (body) {
            body.dataset.symbol = sym;
            body.dataset.side = side;
            if (idpInspectorTab === 'execution') {
                const { capital, riskPct: rPct } = getSizerPrefs();
                const riskBannerHtml = item.near_circuit
                    ? `<div class="idp-risk-banner idp-risk-danger"><strong>CIRCUIT WARNING (${item.near_circuit}):</strong> Price is pinned near ${item.near_circuit === 'UC' ? 'Upper' : 'Lower'} Circuit (${item.change >= 0 ? '+' : ''}${item.change.toFixed(2)}%). High lock-in &amp; exit slippage risk.</div>`
                    : (item.is_extended
                        ? `<div class="idp-risk-banner"><strong>EXTENDED SETUP:</strong> ${item.dist_to_vwap_pct >= 0 ? '+' : ''}${item.dist_to_vwap_pct.toFixed(2)}% from VWAP · ${item.adr_consumed_pct}% ADR used. Wait for a VWAP / 5m pullback.</div>`
                        : '');
                const orbOptLabel = item._orb
                    ? `OR-15 ${side === 'SHORT' ? 'High' : 'Low'} (₹${fmtNum(side === 'SHORT' ? item._orb.high * 1.001 : item._orb.low * 0.999, 1)})`
                    : `OR-15 ${side === 'SHORT' ? 'High' : 'Low'}`;

                const ssCardHtml = side !== 'SHORT' ? (() => {
                    const ssStatusLbl = item.is_strong_start
                        ? '⚡ CONFIRMED (3/3)'
                        : (item.is_strong_start_forming ? 'FORMING (2/3)' : `CHECK (${item.ss_pillars || 0}/3)`);
                    const ssStatusCol = item.is_strong_start ? 'var(--idp-green, #10b981)' : (item.is_strong_start_forming ? 'var(--idp-amber, #f59e0b)' : 'var(--idp-text-muted, #94a3b8)');
                    const vPctStr = item.ss_vol15m_pct !== null && item.ss_vol15m_pct !== undefined
                        ? `${Math.round(item.ss_vol15m_pct)}%${item.ss_vol15m_exact ? '' : '~'}`
                        : '--';
                    const slPctStr = item.ss_lod_stop_pct !== null && item.ss_lod_stop_pct !== undefined
                        ? `${item.ss_lod_stop_pct.toFixed(1)}%`
                        : '--';
                    const slCol = item.ss_lod_tight ? 'var(--idp-green, #10b981)' : 'var(--idp-amber, #f59e0b)';
                    return `
                    <div class="idp-card" style="border-color:${item.is_strong_start ? 'rgba(16,185,129,0.42)' : 'var(--idp-border)'};">
                        <div class="idp-card-head">
                            <span class="idp-card-title" style="color:${ssStatusCol};">Strong Start · ${ssStatusLbl}</span>
                            <div style="display:flex; gap:5px; align-items:center;">
                                ${!item.ss_vol15m_exact ? `<button type="button" class="idp-btn" style="padding:2px 6px; font-size:0.62rem;" onclick="window.syncIntradayOpen15m('${escHtml(sym)}')" title="Fetch exact 09:15-09:45 IST opening 30m volume">Sync 30m</button>` : ''}
                                <button type="button" class="idp-btn idp-ss-lod-btn" onclick="window.applyIdpStrongStartLodStop('${escHtml(sym)}')" title="Set Stop-Loss to today's exact Day Low (LoD)">Use LoD Stop</button>
                            </div>
                        </div>
                        <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px; font-family:var(--idp-mono);">
                            <div class="idp-ss-metric">
                                <div style="font-size:0.58rem; color:var(--idp-text-muted); text-transform:uppercase;">Gap ≥0.5%</div>
                                <div style="font-size:0.72rem; font-weight:700; color:${item.ss_gap_pass ? 'var(--idp-green, #10b981)' : 'var(--idp-text-muted, #94a3b8)'};">${item.ss_gap_pass ? '✓ ' : ''}${item.gap >= 0 ? '+' : ''}${item.gap.toFixed(1)}%</div>
                            </div>
                            <div class="idp-ss-metric" title="${item.ss_vol15m_exact ? 'Exact opening 30m volume (09:15–09:45 IST) vs 20D avg' : 'Session RVOL estimate — click Sync 30m for exact 09:15-09:45 IST volume'}">
                                <div style="font-size:0.58rem; color:var(--idp-text-muted); text-transform:uppercase;">30m ≥20%</div>
                                <div style="font-size:0.72rem; font-weight:700; color:${item.ss_vol_pass ? 'var(--idp-green, #10b981)' : 'var(--idp-text-muted, #94a3b8)'};">${item.ss_vol_pass ? '✓ ' : ''}${vPctStr}</div>
                            </div>
                            <div class="idp-ss-metric" title="Prior Day High: ${item.pdh ? '₹' + fmtNum(item.pdh, 2) : 'N/A'}">
                                <div style="font-size:0.58rem; color:var(--idp-text-muted); text-transform:uppercase;">PDH Break</div>
                                <div style="font-size:0.72rem; font-weight:700; color:${item.ss_pdh_pass ? 'var(--idp-green, #10b981)' : 'var(--idp-text-muted, #94a3b8)'};">${item.ss_pdh_pass ? '✓ YES' : 'NO'}</div>
                            </div>
                            <div class="idp-ss-metric" title="Exact Day Low ₹${fmtNum(item.low, 2)}">
                                <div style="font-size:0.58rem; color:var(--idp-text-muted); text-transform:uppercase;">LoD Stop</div>
                                <div style="font-size:0.72rem; font-weight:700; color:${slCol};">${slPctStr}</div>
                            </div>
                        </div>
                    </div>`;
                })() : '';

                body.innerHTML = `
                    ${riskBannerHtml}
                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">Intraday Candles, OR-15 &amp; VWAP</span>
                            <div class="idp-rail-tabs">
                                <button type="button" class="idp-rail-tab ${idpChartTf === '5m' ? 'active' : ''}" data-tf="5m" onclick="window.setIdpChartTimeframe('5m')">5m</button>
                                <button type="button" class="idp-rail-tab ${idpChartTf === '15m' ? 'active' : ''}" data-tf="15m" onclick="window.setIdpChartTimeframe('15m')">15m</button>
                            </div>
                        </div>
                        <div id="idp-chart-canvas"></div>
                        <div style="display:flex; justify-content:space-between; gap:6px; flex-wrap:wrap; font-family:var(--idp-mono); font-size:0.61rem; color:var(--idp-text-muted); margin-top:4px;">
                            <span id="idp-chart-vwap-note" style="color:#f59e0b;">VWAP: ₹${fmtNum(item.vwap, 2)}</span>
                            <span id="idp-chart-orb-note">TRG / STP / 2R Plotted</span>
                        </div>
                    </div>

                    ${ssCardHtml}

                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">${side === 'SHORT' ? 'Short' : 'Long'} Execution Plan</span>
                            <span style="font-family:var(--idp-mono); font-size:0.7rem; font-weight:700; color:${scoreColor(getActiveScore(item), side)};">IMS ${getActiveScore(item)}/10</span>
                        </div>
                        <div class="idp-levels-grid">
                            <div class="idp-level-box" style="border-color:rgba(56,189,248,0.35);">
                                <div class="idp-level-lbl">${side === 'SHORT' ? 'Short Trigger' : 'Breakout Trigger'}</div>
                                <div class="idp-level-val" style="color:#38bdf8;" id="idp-level-trg-val">${fmtInr(trigger)}</div>
                                <div class="idp-level-sub">${side === 'SHORT' ? `LOD ₹${fmtNum(item.low, 1)}` : `HOD ₹${fmtNum(item.high, 1)}`}</div>
                            </div>
                            <div class="idp-level-box">
                                <div class="idp-level-lbl" id="idp-level-stop-lbl">Stop-Loss (${idpStopAnchor.toUpperCase()})</div>
                                <div class="idp-level-val" style="color:#ef4444;" id="idp-level-stop-val">${fmtInr(stopPx)}</div>
                                <div class="idp-level-sub" id="idp-level-risk-sub">${riskPct.toFixed(2)}% Risk</div>
                            </div>
                            <div class="idp-level-box">
                                <div class="idp-level-lbl">Target 1 (1.5R)</div>
                                <div class="idp-level-val" style="color:#22c55e;" id="idp-level-t15-val">${fmtInr(t15)}</div>
                                <div class="idp-level-sub">Scale 50% · Move SL</div>
                            </div>
                            <div class="idp-level-box">
                                <div class="idp-level-lbl">Target 2 (2.5R)</div>
                                <div class="idp-level-val" style="color:#4ade80;" id="idp-level-t25-val">${fmtInr(t25)}</div>
                                <div class="idp-level-sub">Trail 5m EMA / VWAP</div>
                            </div>
                        </div>
                    </div>

                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">Live 1R Intraday Position Sizer</span>
                            <button type="button" class="idp-btn" style="padding:2px 7px; font-size:0.65rem;" onclick="window.copyIntradayTradePlan('${escHtml(sym)}')">Copy Plan</button>
                        </div>
                        <div class="idp-sizer-grid">
                            <div class="idp-sizer-field">
                                <label>Capital (₹)</label>
                                <input type="number" id="idp-sizer-capital" value="${capital}" min="10000" step="25000" oninput="window.recalcIdpSizer('${escHtml(sym)}')">
                            </div>
                            <div class="idp-sizer-field">
                                <label>Risk (%)</label>
                                <input type="number" id="idp-sizer-risk-pct" value="${rPct}" min="0.1" max="5" step="0.1" oninput="window.recalcIdpSizer('${escHtml(sym)}')">
                            </div>
                            <div class="idp-sizer-field">
                                <label>Stop Anchor</label>
                                <select id="idp-sizer-anchor" onchange="window.changeIdpStopAnchor('${escHtml(sym)}', this.value)">
                                    <option value="smart" ${idpStopAnchor === 'smart' ? 'selected' : ''}>Smart Tight</option>
                                    <option value="lod" ${idpStopAnchor === 'lod' ? 'selected' : ''}>Exact ${side === 'SHORT' ? 'HoD' : 'LoD'} (₹${fmtNum(side === 'SHORT' ? item.high : item.low, 1)})</option>
                                    <option value="vwap" ${idpStopAnchor === 'vwap' ? 'selected' : ''}>VWAP (₹${fmtNum(lv.stop_vwap, 1)})</option>
                                    <option value="orb" ${idpStopAnchor === 'orb' ? 'selected' : ''}>${orbOptLabel}</option>
                                    <option value="session" ${idpStopAnchor === 'session' ? 'selected' : ''}>Day ${side === 'SHORT' ? 'High' : 'Low'} Cap (₹${fmtNum(lv.stop_session, 1)})</option>
                                    <option value="atr" ${idpStopAnchor === 'atr' ? 'selected' : ''}>0.5× ATR (₹${fmtNum(lv.stop_atr, 1)})</option>
                                    <option value="custom" ${idpStopAnchor === 'custom' ? 'selected' : ''}>Custom Level</option>
                                </select>
                            </div>
                        </div>
                        <div class="idp-sizer-custom-row">
                            <div class="idp-sizer-field">
                                <label>Entry Price (₹)</label>
                                <input type="number" id="idp-sizer-entry" value="${trigger.toFixed(2)}" min="0.05" step="0.05" oninput="window.onIdpCustomLevelInput('${escHtml(sym)}')">
                            </div>
                            <div class="idp-sizer-field">
                                <label>Stop Price (₹)</label>
                                <input type="number" id="idp-sizer-stop" value="${stopPx.toFixed(2)}" min="0.05" step="0.05" oninput="window.onIdpCustomLevelInput('${escHtml(sym)}')">
                            </div>
                        </div>
                        <div class="idp-sizer-outputs">
                            <div>
                                <div class="idp-sizer-out-lbl">Qty</div>
                                <div class="idp-sizer-out-val" style="color:#38bdf8;" id="idp-sizer-qty-out">--</div>
                            </div>
                            <div>
                                <div class="idp-sizer-out-lbl">1R Risk</div>
                                <div class="idp-sizer-out-val" style="color:#ef4444;" id="idp-sizer-risk-out">--</div>
                            </div>
                            <div>
                                <div class="idp-sizer-out-lbl">Position</div>
                                <div class="idp-sizer-out-val" style="color:var(--idp-text);" id="idp-sizer-val-out">--</div>
                            </div>
                            <div>
                                <div class="idp-sizer-out-lbl">5× MIS</div>
                                <div class="idp-sizer-out-val" style="color:#4ade80;" id="idp-sizer-mis-out">--</div>
                            </div>
                        </div>
                        <div class="idp-sizer-guard" id="idp-sizer-guard"></div>
                    </div>
                `;
                window.recalcIdpSizer(sym);
                loadAndDrawIntradayChart(sym);
            } else if (idpInspectorTab === 'structure') {
                const adrCol = item.adr_consumed_pct >= 120 ? '#ef4444' : (item.adr_consumed_pct >= 80 ? '#f59e0b' : '#22c55e');
                const alpha = Number.isFinite(Number(item.intraday_alpha_pct)) ? Number(item.intraday_alpha_pct) : parseFloat((item.change - idpNiftyChg).toFixed(2));
                const alphaCol = alpha >= 1.5 ? '#22c55e' : (alpha <= -1.5 ? '#ef4444' : 'var(--idp-text)');
                const pdhStr = Number(item.pdh) > 0
                    ? `₹${fmtNum(item.pdh, 1)} / ₹${fmtNum(item.pdl, 1)}${item.is_pdh_break ? ' (PDH↑)' : (item.is_pdl_break ? ' (PDL↓)' : '')}`
                    : '—';
                const pdhCol = item.is_pdh_break ? '#38bdf8' : (item.is_pdl_break ? '#f87171' : 'var(--idp-text)');
                const activeSetups = [
                    item.is_strong_start && '⚡ Strong Start (Gap + 30m + PDH)',
                    item.is_gap_go && 'Gap & Go',
                    item.is_vwap_reclaim && 'VWAP Reclaim',
                    item.is_hod_break && 'HOD / ORB Breakout',
                    item.is_pdh_break && 'PDH Breakout',
                    item.is_pdl_break && 'PDL Breakdown',
                    item.is_alpha_leader && `Alpha Leader (${alpha >= 0 ? '+' : ''}${alpha.toFixed(1)}% vs Nifty)`,
                    item.is_high_rvol && 'High RVOL Surge',
                    item.is_high_rvol_sell && 'High RVOL Distribution',
                    item.is_strong_ims && 'Strong IMS (≥7)',
                    item.is_confluence && 'IMS + Swing Confluence',
                    item.is_gap_fade && 'Gap Down Fade',
                    item.is_vwap_reject && 'VWAP Rejection',
                    item.is_lod_break && 'LOD Breakdown',
                    item.is_weak_ims && 'Weak IMS (≥7)',
                    item.is_preopen_gap && 'Pre-Open Auction Gap'
                ].filter(Boolean);

                body.innerHTML = `
                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">Session Anatomy (OHLC, PDH/PDL &amp; VWAP)</span>
                            <span style="font-family:var(--idp-mono); font-size:0.68rem; color:var(--idp-text-muted);">${item.day_range_pct}% Day Range</span>
                        </div>
                        <div class="idp-stat-grid-2">
                            <div class="idp-stat-cell"><div class="idp-stat-k">Open / Prev Close</div><div class="idp-stat-v">₹${fmtNum(item.open, 1)} / ₹${fmtNum(item.prev_close, 1)}</div></div>
                            <div class="idp-stat-cell"><div class="idp-stat-k">Day High / Low</div><div class="idp-stat-v">₹${fmtNum(item.high, 1)} / ₹${fmtNum(item.low, 1)}</div></div>
                            <div class="idp-stat-cell"><div class="idp-stat-k">Prev Day High / Low</div><div class="idp-stat-v" style="color:${pdhCol};">${pdhStr}</div></div>
                            <div class="idp-stat-cell"><div class="idp-stat-k">Intraday Alpha (vs Nifty)</div><div class="idp-stat-v" style="color:${alphaCol};">${alpha >= 0 ? '+' : ''}${alpha.toFixed(2)}%</div></div>
                            <div class="idp-stat-cell"><div class="idp-stat-k">Session VWAP</div><div class="idp-stat-v" style="color:${item.dist_to_vwap_pct >= 0 ? '#22c55e' : '#ef4444'};">₹${fmtNum(item.vwap, 2)} (${item.dist_to_vwap_pct >= 0 ? '+' : ''}${item.dist_to_vwap_pct}%)</div></div>
                            <div class="idp-stat-cell"><div class="idp-stat-k">Gap / Open Run</div><div class="idp-stat-v">${item.gap >= 0 ? '+' : ''}${item.gap}% / ${item.change_from_open >= 0 ? '+' : ''}${item.change_from_open}%</div></div>
                            <div class="idp-stat-cell"><div class="idp-stat-k">Session Turnover</div><div class="idp-stat-v">${fmtTurnover(item.turnover_cr)}</div></div>
                            <div class="idp-stat-cell"><div class="idp-stat-k">Market Cap</div><div class="idp-stat-v">₹${fmtNum(item.market_cap_b, 1)}B</div></div>
                        </div>
                    </div>

                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">ADR Fuel &amp; Exhaustion Gauge</span>
                            <span style="font-family:var(--idp-mono); font-size:0.72rem; font-weight:700; color:${adrCol};">${item.adr_consumed_pct}% of ADR</span>
                        </div>
                        <div style="height:5px; border-radius:3px; background:rgba(148,163,184,0.16); overflow:hidden; margin-bottom:6px;">
                            <div style="height:100%; width:${Math.min(100, item.adr_consumed_pct)}%; background:${adrCol};"></div>
                        </div>
                        <div style="font-size:0.7rem; color:var(--idp-text-secondary); line-height:1.45;">
                            Daily ATR ≈ ₹${fmtNum(item.atr, 2)} (${fmtNum(item.adr_pct, 1)}%). ${item.adr_consumed_pct >= 120 ? 'Extended past normal daily range — guard against mean reversion.' : 'Healthy remaining intraday range room for continuation.'}
                        </div>
                    </div>

                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">Active Setup Detections</span>
                            <span style="font-family:var(--idp-mono); font-size:0.68rem; color:var(--idp-accent);">${activeSetups.length} triggers</span>
                        </div>
                        <div style="font-size:0.73rem; color:var(--idp-text-secondary); line-height:1.6;">
                            ${activeSetups.length ? activeSetups.join(' · ') : 'Standard liquid mover — monitoring for VWAP or HOD/LOD trigger.'}
                        </div>
                    </div>
                `;
            } else {
                const headlines = Array.isArray(item.news_headlines) ? item.news_headlines : [];
                body.innerHTML = `
                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">Cross-Engine Convergence</span>
                            <span style="font-family:var(--idp-mono); font-size:0.7rem; font-weight:700; color:#fbbf24;">${item.convergence_count || 0} / 5 Engines</span>
                        </div>
                        <div class="idp-stat-grid-2">
                            <div class="idp-stat-cell">
                                <div class="idp-stat-k">Momentum Confidence</div>
                                <div class="idp-stat-v" style="color:${item.mcs_score >= 75 ? '#38bdf8' : 'var(--idp-text)'};">
                                    ${item.mcs_score !== null && item.mcs_score !== undefined ? `${item.mcs_score}/100 (${item.mcs_delta_5d >= 0 ? '+' : ''}${item.mcs_delta_5d} 5D)` : 'Not Scored'}
                                </div>
                            </div>
                            <div class="idp-stat-cell">
                                <div class="idp-stat-k">Sector RRG Quadrant</div>
                                <div class="idp-stat-v" style="color:${rrgColor(item.rrg_quadrant)};">${escHtml(item.rrg_quadrant || 'Unmapped')}</div>
                            </div>
                            <div class="idp-stat-cell">
                                <div class="idp-stat-k">Episodic Pivot (EP)</div>
                                <div class="idp-stat-v" style="color:${item.ep_active ? '#fbbf24' : 'var(--idp-text-muted)'};">${item.ep_active ? 'Active Catalyst' : 'None'}</div>
                            </div>
                            <div class="idp-stat-cell">
                                <div class="idp-stat-k">Bull Snort Setup</div>
                                <div class="idp-stat-v" style="color:${item.bs_active ? '#38bdf8' : 'var(--idp-text-muted)'};">${item.bs_active ? 'Active Surge' : 'None'}</div>
                            </div>
                        </div>
                        ${item.mcs_score !== null && item.mcs_score !== undefined ? `
                            <button type="button" class="idp-btn" style="width:100%; justify-content:center; margin-top:8px;" onclick="window.jumpFromIntradayToMcs('${escHtml(sym)}')">
                                Open 5-Pillar MCS Breakdown →
                            </button>
                        ` : ''}
                    </div>

                    <div class="idp-card">
                        <div class="idp-card-head">
                            <span class="idp-card-title">72h NSE Newsdesk Catalysts</span>
                            <span style="font-family:var(--idp-mono); font-size:0.68rem; color:#c084fc;">${headlines.length} stories</span>
                        </div>
                        ${headlines.length ? headlines.map(h => `
                            <div class="idp-news-item">
                                <a class="idp-news-link" href="${escHtml(h.link || '#')}" target="_blank" rel="noopener noreferrer">${escHtml(h.title || 'NSE Update')}</a>
                                <div class="idp-news-meta">${escHtml(h.catalyst || 'News')} · ${escHtml(h.sentiment || 'Neutral')} · ${escHtml(h.source || 'NSE')}</div>
                            </div>
                        `).join('') : '<div style="font-size:0.73rem; color:var(--idp-text-muted);">No tagged NSE Newsdesk stories in the last 72 hours.</div>'}
                    </div>
                `;
            }
        }

        const footer = document.getElementById('idp-insp-footer');
        if (footer) {
            footer.innerHTML = `
                <button type="button" id="idp-insp-alert-btn" class="idp-btn ${isArmed ? 'idp-btn-armed' : ''}" onclick="window.toggleIntradayAlert('${escHtml(sym)}', null, '${side}', event)" title="${isArmed ? 'Disarm Trigger Alert' : 'Arm Price Alert @ ₹' + trigger.toFixed(2)}">
                    <i data-lucide="bell" style="width:12px; height:12px;"></i>
                    <span>${isArmed ? 'Armed' : 'Alert'}</span>
                </button>
                <button type="button" id="idp-insp-journal-btn" class="idp-btn idp-btn-primary" onclick="window.logIntradayToJournal('${escHtml(sym)}')" title="Log sized intraday setup to Trade Journal">
                    <i data-lucide="book-open" style="width:12px; height:12px;"></i>
                    <span>Journal</span>
                </button>
                <button type="button" class="idp-btn" onclick="window.openIntradayFullChart('${escHtml(sym)}')" title="Open full 5m chart in MomentumCharts">
                    <i data-lucide="line-chart" style="width:12px; height:12px;"></i>
                    <span>Chart</span>
                </button>
                <button type="button" class="idp-btn" onclick="window.addToWatchlist && window.addToWatchlist('${escHtml(sym)}', event)" title="Add to Watchlist">
                    <i data-lucide="bookmark-plus" style="width:12px; height:12px;"></i>
                    <span>Watch</span>
                </button>
            `;
            if (window.lucide?.createIcons) {
                try { window.lucide.createIcons({ root: footer }); } catch {}
            }
        }
    }

    function syncExecutionLevelBoxes(item, side) {
        const trigger = getResolvedEntry(item, side);
        const stopPx = getResolvedStop(item, side);
        const riskPerSh = Math.max(0.05, side === 'SHORT' ? (stopPx - trigger) : (trigger - stopPx));
        const riskPct = (riskPerSh / Math.max(1, trigger)) * 100;
        const t15 = side === 'SHORT' ? (trigger - riskPerSh * 1.5) : (trigger + riskPerSh * 1.5);
        const t25 = side === 'SHORT' ? (trigger - riskPerSh * 2.5) : (trigger + riskPerSh * 2.5);

        const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
        setTxt('idp-level-trg-val', fmtInr(trigger));
        setTxt('idp-level-stop-lbl', `Stop-Loss (${idpStopAnchor.toUpperCase()})`);
        setTxt('idp-level-stop-val', fmtInr(stopPx));
        setTxt('idp-level-risk-sub', `${riskPct.toFixed(2)}% Risk`);
        setTxt('idp-level-t15-val', fmtInr(t15));
        setTxt('idp-level-t25-val', fmtInr(t25));
    }

    function redrawCachedChart(sym) {
        const box = document.getElementById('idp-chart-canvas');
        const item = findCandidate(sym);
        if (!box || !item) return;
        const side = getActiveSide(item);
        const cached = idpCandleCache.get(`${sym}_${idpChartTf}`);
        if (cached) {
            box.innerHTML = buildIntradayCandlesSVG(cached.candles, item, side);
        } else {
            loadAndDrawIntradayChart(sym);
        }
    }

    // ── Live 1R Position Sizer & Execution Actions ──────────────────────────
    window.onIdpCustomLevelInput = function (sym) {
        const item = findCandidate(sym);
        if (!item) return;
        const side = getActiveSide(item);
        const entVal = Number(document.getElementById('idp-sizer-entry')?.value);
        const stpVal = Number(document.getElementById('idp-sizer-stop')?.value);
        if (Number.isFinite(entVal) && entVal > 0) idpCustomEntry = entVal;
        if (Number.isFinite(stpVal) && stpVal > 0) idpCustomStop = stpVal;
        idpStopAnchor = 'custom';
        const anchorSel = document.getElementById('idp-sizer-anchor');
        if (anchorSel) anchorSel.value = 'custom';

        syncExecutionLevelBoxes(item, side);
        window.recalcIdpSizer(sym);
        redrawCachedChart(sym);
    };

    window.changeIdpStopAnchor = function (sym, anchor) {
        idpStopAnchor = anchor || 'smart';
        const item = findCandidate(sym);
        if (!item) return;
        const side = getActiveSide(item);
        if (idpStopAnchor !== 'custom') {
            idpCustomStop = null;
            const stpInp = document.getElementById('idp-sizer-stop');
            if (stpInp) stpInp.value = getResolvedStop(item, side).toFixed(2);
        }
        syncExecutionLevelBoxes(item, side);
        window.recalcIdpSizer(sym);
        redrawCachedChart(sym);
    };

    window.recalcIdpSizer = function (sym) {
        const item = findCandidate(sym);
        if (!item) return;
        const side = getActiveSide(item);
        const trigger = getResolvedEntry(item, side);
        const stopPx = getResolvedStop(item, side);

        const cap = Math.max(0, Number(document.getElementById('idp-sizer-capital')?.value) || 0);
        const rPct = Math.max(0.1, Math.min(10, Number(document.getElementById('idp-sizer-risk-pct')?.value) || 0));
        saveSizerPrefs(cap, rPct);

        const invalidStop = (side === 'LONG' && stopPx >= trigger) || (side === 'SHORT' && stopPx <= trigger);
        const riskRupees = (cap * rPct) / 100;
        const riskPerSh = invalidStop ? 0 : Math.max(0.05, side === 'SHORT' ? (stopPx - trigger) : (trigger - stopPx));
        const riskPct = trigger > 0 && riskPerSh > 0 ? (riskPerSh / trigger) * 100 : 0;
        const qty = (!invalidStop && cap > 0 && trigger > 0 && riskPerSh > 0) ? Math.floor(riskRupees / riskPerSh) : 0;
        const posVal = qty * trigger;
        const misMargin = posVal / 5; // Standard NSE 5x Intraday MIS margin
        const misCharges = posVal * 0.0004; // ~0.04% NSE MIS round-trip charges (brokerage+STT+exchange+GST)

        const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
        setTxt('idp-sizer-qty-out', invalidStop ? '0' : `${qty.toLocaleString('en-IN')}`);
        setTxt('idp-sizer-risk-out', invalidStop ? '₹0' : `₹${Math.round(qty * riskPerSh).toLocaleString('en-IN')}`);
        setTxt('idp-sizer-val-out', `₹${Math.round(posVal).toLocaleString('en-IN')}`);
        setTxt('idp-sizer-mis-out', `₹${Math.round(misMargin).toLocaleString('en-IN')}`);

        const guardEl = document.getElementById('idp-sizer-guard');
        if (guardEl) {
            const notes = [];
            notes.push(`<span>Est. MIS Cost: <strong>~₹${Math.round(misCharges).toLocaleString('en-IN')}</strong> (0.04% BE)</span>`);
            if (invalidStop) {
                notes.push(`<span style="color:#fca5a5;">Stop must be ${side === 'LONG' ? 'below' : 'above'} Entry</span>`);
            } else if (riskPct > 0 && riskPct < 0.25) {
                notes.push(`<span style="color:#fbbf24;">Tight Stop (${riskPct.toFixed(2)}%): fee &amp; noise risk</span>`);
            }
            const turnoverRupees = Math.max(0, Number(item.turnover_cr || 0) * 1e7);
            const sharePct = turnoverRupees > 0 ? (posVal / turnoverRupees) * 100 : 0;
            if (posVal > 0 && turnoverRupees > 0 && sharePct > 1.0) {
                notes.push(`<span style="color:#fca5a5;">Slippage Guard: ${sharePct.toFixed(2)}% of today's turnover</span>`);
            } else if (Number(item.turnover_cr || 0) < 5) {
                notes.push(`<span style="color:#fbbf24;">Thin Liquidity (₹${fmtNum(item.turnover_cr, 1)} Cr) — use limit orders</span>`);
            }
            guardEl.innerHTML = notes.join(' · ');
        }
    };

    window.toggleIntradayAlert = async function (sym, triggerPrice, side, event) {
        if (event) event.stopPropagation();
        const clean = cleanSym(sym);
        const item = findCandidate(clean);
        const resolvedPrice = (Number.isFinite(Number(triggerPrice)) && Number(triggerPrice) > 0)
            ? Number(triggerPrice)
            : (item ? getResolvedEntry(item, side) : 0);
        const isArmed = idpArmedAlerts.has(clean);
        try {
            if (isArmed) {
                await fetchJson(`/api/alerts/symbol/${encodeURIComponent(clean)}`, { method: 'DELETE' }, 0);
                idpArmedAlerts.delete(clean);
                if (typeof showToast === 'function') showToast(`Disarmed alert for ${clean}`, 'info');
            } else {
                const cond = side === 'SHORT' ? 'PRICE_BELOW' : 'PRICE_ABOVE';
                const resp = await fetchJson('/api/alerts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ symbol: clean, conditionType: cond, threshold: Number(resolvedPrice) })
                }, 0);
                if (resp?.data) idpArmedAlerts.set(clean, resp.data);
                if (typeof showToast === 'function') showToast(`Armed ${side} alert on ${clean} @ ₹${Number(resolvedPrice).toFixed(2)}`, 'success');
            }
            applyFiltersAndRender(true);
            if (idpSelectedTicker === clean) renderExecutionDesk(clean);
        } catch {
            if (typeof showToast === 'function') showToast('Could not update price alert', 'error');
        }
    };

    window.logIntradayToJournal = async function (sym) {
        const item = findCandidate(sym);
        if (!item) return;

        const side = getActiveSide(item);
        const trigger = getResolvedEntry(item, side);
        const stopPx = getResolvedStop(item, side);
        const invalidStop = (side === 'LONG' && stopPx >= trigger) || (side === 'SHORT' && stopPx <= trigger);
        if (invalidStop) {
            if (typeof showToast === 'function') {
                showToast(`Invalid Stop-Loss: Stop must be ${side === 'LONG' ? 'below' : 'above'} Entry before logging`, 'warning');
            }
            return;
        }

        const btn = document.getElementById('idp-insp-journal-btn');
        const btnSpan = btn?.querySelector('span');
        if (btn) btn.disabled = true;
        if (btnSpan) btnSpan.textContent = 'Logging...';

        const riskPerSh = Math.max(0.05, side === 'SHORT' ? (stopPx - trigger) : (trigger - stopPx));
        const { capital, riskPct } = getSizerPrefs();
        const cap = Math.max(0, Number(document.getElementById('idp-sizer-capital')?.value) || capital);
        const rPct = Math.max(0.1, Number(document.getElementById('idp-sizer-risk-pct')?.value) || riskPct);
        const qty = Math.max(1, Math.floor(((cap * rPct) / 100) / riskPerSh));
        const alpha = Number.isFinite(Number(item.intraday_alpha_pct)) ? Number(item.intraday_alpha_pct) : parseFloat((item.change - idpNiftyChg).toFixed(2));

        const payload = {
            id: `idp_${item.clean_ticker}_${Date.now()}`,
            ticker: item.clean_ticker,
            name: item.name || item.clean_ticker,
            date: new Date().toISOString().split('T')[0],
            setupLabel: `Intraday ${side} (${idpPreset.toUpperCase()})`,
            swingband: 'Intraday MIS',
            entry: trigger,
            stop: stopPx,
            target1: parseFloat((side === 'SHORT' ? trigger - riskPerSh * 1.5 : trigger + riskPerSh * 1.5).toFixed(2)),
            target2: parseFloat((side === 'SHORT' ? trigger - riskPerSh * 2.5 : trigger + riskPerSh * 2.5).toFixed(2)),
            target3: parseFloat((side === 'SHORT' ? trigger - riskPerSh * 3.5 : trigger + riskPerSh * 3.5).toFixed(2)),
            riskAmount: parseFloat((qty * riskPerSh).toFixed(2)),
            qty,
            status: 'open',
            notes: `Intraday Pro ${side} | IMS ${getActiveScore(item)}/10 | RVOL ${item.rvol}x | Alpha ${alpha >= 0 ? '+' : ''}${alpha}% | VWAP ₹${item.vwap} | Stop Anchor: ${idpStopAnchor}`
        };

        try {
            await fetchJson('/api/journal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            }, 0);
            if (btnSpan) btnSpan.textContent = 'Logged';
            if (typeof showToast === 'function') showToast(`Logged ${side} ${item.clean_ticker} (${qty} sh @ ₹${trigger.toFixed(2)})`, 'success');
            if (typeof fetchJournalFromBackend === 'function') fetchJournalFromBackend();
        } catch {
            if (btn) btn.disabled = false;
            if (btnSpan) btnSpan.textContent = 'Journal';
            if (typeof showToast === 'function') showToast('Failed to log trade to Journal', 'error');
        }
    };

    window.copyIntradayTradePlan = function (sym) {
        const item = findCandidate(sym);
        if (!item) return;
        const side = getActiveSide(item);
        const trigger = getResolvedEntry(item, side);
        const stopPx = getResolvedStop(item, side);
        const qty = document.getElementById('idp-sizer-qty-out')?.textContent || '--';
        const alpha = Number.isFinite(Number(item.intraday_alpha_pct)) ? Number(item.intraday_alpha_pct) : parseFloat((item.change - idpNiftyChg).toFixed(2));
        const txt = `${item.clean_ticker} [${side} INTRADAY] | IMS ${getActiveScore(item)}/10 | Alpha ${alpha >= 0 ? '+' : ''}${alpha}% | RVOL ${item.rvol}x | Entry ₹${trigger.toFixed(2)} | Stop ₹${stopPx.toFixed(2)} (${idpStopAnchor.toUpperCase()}) | Qty ${qty} sh | VWAP ₹${item.vwap}`;
        navigator.clipboard?.writeText(txt).then(() => {
            if (typeof showToast === 'function') showToast(`Copied ${item.clean_ticker} intraday plan`, 'success');
        }).catch(() => {});
    };

    window.openIntradayFullChart = function (sym) {
        if (typeof window.openTradingView === 'function') {
            window.openTradingView(sym, { interval: idpChartTf });
        } else if (typeof window.openMomentumChart === 'function') {
            window.openMomentumChart(sym, { interval: idpChartTf });
        }
    };

    window.jumpFromIntradayToMcs = function (sym) {
        const tab = document.querySelector('.workspace-tab[data-view="momentum-score"]');
        if (tab) tab.click();
        setTimeout(() => {
            if (typeof window.inspectMcsTicker === 'function') window.inspectMcsTicker(sym);
        }, 250);
    };

    // ── Header & Filter Mode Controls ───────────────────────────────────────
    window.setIntradayDirection = function (dir) {
        idpDirection = ['LONG', 'SHORT', 'BOTH'].includes(dir) ? dir : 'LONG';
        storage.set('idp_direction_v1', idpDirection);
        idpPreset = 'all';
        idpPinnedTapeTicker = null;
        idpCustomEntry = null;
        idpCustomStop = null;
        if (idpStopAnchor === 'custom') idpStopAnchor = 'smart';
        if (idpDirection === 'SHORT' && idpSignalFilter === 'strong_start') {
            idpSignalFilter = 'all';
            const sel = document.getElementById('idp-filter-signal');
            if (sel) sel.value = 'all';
        }
        syncHeaderControlsUI();
        updateSessionClockUI();
        applyFiltersAndRender();
    };

    window.toggleIdpActionableOnly = function () {
        idpActionableOnly = !idpActionableOnly;
        applyFiltersAndRender();
    };

    window.toggleIdpWatchlistOnly = function () {
        idpWatchlistOnly = !idpWatchlistOnly;
        applyFiltersAndRender();
    };

    function applyViewModeLayout() {
        const isTracker = idpViewMode === 'tracker';
        const showHide = (sel, show) => {
            const el = document.querySelector(sel);
            if (el) el.style.display = show ? '' : 'none';
        };
        showHide('#idp-kpi-strip', !isTracker);
        showHide('.idp-tape-strip', !isTracker);
        showHide('.idp-sector-panel', !isTracker);
        showHide('.idp-workspace-split', !isTracker);
        showHide('#idp-direction-group', !isTracker);
        showHide('#idp-preopen-toggle-btn', !isTracker);
        const trackerPane = document.getElementById('idp-tracker-pane');
        if (trackerPane) trackerPane.style.display = isTracker ? 'flex' : 'none';
    }

    window.__getIntradayStrongStartContext = function () {
        return {
            liquidPool: idpLiquidPool,
            benchmarkClose: Number(idpBenchmarks?.nifty?.price || 0) || null,
            tradeDate: idpOpen15mTradeDate || ''
        };
    };

    window.setIntradayViewMode = function (mode) {
        idpViewMode = ['table', 'grid', 'tracker'].includes(mode) ? mode : 'table';
        storage.set('idp_view_mode_v1', idpViewMode);
        if (idpViewMode === 'grid') idpPreset = 'all';
        syncHeaderControlsUI();
        applyViewModeLayout();
        if (idpViewMode === 'tracker') {
            if (typeof window.mountStrongStartTracker === 'function') {
                window.mountStrongStartTracker(false);
            }
            return;
        }
        applyFiltersAndRender();
    };

    window.toggleIntradayPreopenMode = function () {
        idpPreopenMode = !idpPreopenMode;
        syncPreopenToggleUI();
        applyFiltersAndRender();
    };

    function syncPreopenToggleUI() {
        const btn = document.getElementById('idp-preopen-toggle-btn');
        if (btn) btn.classList.toggle('idp-btn-active', idpPreopenMode);
    }

    function syncHeaderControlsUI() {
        document.querySelectorAll('#idp-direction-group .idp-seg-btn').forEach(btn => {
            const d = btn.dataset.dir;
            btn.classList.remove('active', 'active-long', 'active-short');
            if (d === idpDirection) {
                btn.classList.add(d === 'LONG' ? 'active-long' : (d === 'SHORT' ? 'active-short' : 'active'));
            }
        });
        document.querySelectorAll('#idp-view-mode-group .idp-seg-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.mode === idpViewMode);
        });
        syncPreopenToggleUI();
        applyViewModeLayout();
    }

    window.sortIntradayTable = function (field) {
        if (idpSort.field === field) {
            idpSort.dir = idpSort.dir === 'desc' ? 'asc' : 'desc';
        } else {
            idpSort.field = field;
            idpSort.dir = (field === 'ticker' || field === 'themeRank') ? 'asc' : 'desc';
        }
        applyFiltersAndRender();
    };

    window.resetAllIntradayFilters = function () {
        idpPreset = 'all';
        idpSignalFilter = 'all';
        idpSectorFilter = 'all';
        idpTcsInclude.clear();
        idpTcsExclude.clear();
        syncIdpTcsFilterUI();
        idpSearch = '';
        idpPreopenMode = false;
        idpActionableOnly = false;
        idpWatchlistOnly = false;
        idpGate.minPrice = 30;
        idpGate.minMcapB = 10;
        idpGate.minTurnoverM = 50;
        saveLiquidityGate();
        syncGateInputsUI();
        syncPreopenToggleUI();

        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('idp-search-input', '');
        setVal('idp-filter-signal', 'all');
        const secTag = document.getElementById('idp-active-sector-tag');
        if (secTag) secTag.style.display = 'none';
        applyFiltersAndRender();
    };

    function syncGateInputsUI() {
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
        setVal('idp-min-price', idpGate.minPrice);
        setVal('idp-min-mcap', idpGate.minMcapB);
        setVal('idp-min-turnover', idpGate.minTurnoverM);
    }

    function getIntradayFilterLabels() {
        const labels = [];
        if (idpDirection === 'LONG') labels.push('Long');
        else if (idpDirection === 'SHORT') labels.push('Short');
        else if (idpDirection === 'BOTH') labels.push('Long & Short');

        if (idpPreset && idpPreset !== 'all') {
            const presetMap = {
                strong_start: 'Strong Start',
                hod_break: 'HOD Break',
                lod_break: 'LOD Break',
                vwap_reclaim: 'VWAP Reclaim',
                gap_go: 'Gap & Go',
                orb: 'ORB',
                rvol_surge: 'RVOL Surge',
                tight_range: 'Tight Range'
            };
            labels.push(presetMap[idpPreset] || String(idpPreset).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
        }
        if (idpSignalFilter && idpSignalFilter !== 'all') {
            labels.push(String(idpSignalFilter).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
        }
        if (idpSectorFilter && idpSectorFilter !== 'all') {
            labels.push(idpSectorFilter);
        }
        if (idpPreopenMode) labels.push('Pre-Open');
        if (idpActionableOnly) labels.push('Actionable');
        return labels;
    }

    if (window.SmartWatchlist && typeof window.SmartWatchlist.registerContextProvider === 'function') {
        window.SmartWatchlist.registerContextProvider('view-intraday', () => ({
            screenLabel: 'Intraday Cockpit',
            prefix: 'Intraday',
            defaultWatchlistName: 'Intraday',
            aliases: ['intraday', 'day trade', 'daytrade', 'orb'],
            fallbackSection: 'Focus Setups',
            dedicatedWatchlist: true,
            filterLabels: getIntradayFilterLabels(),
            visibleTickers: idpFiltered.map(x => x.clean_ticker).filter(Boolean)
        }));
    }

    window.saveVisibleIntradayToWatchlist = async function () {
        if (!idpFiltered.length) {
            if (typeof showToast === 'function') showToast('No visible setups to save', 'warning');
            return;
        }
        const tickers = idpFiltered.map(x => x.clean_ticker).filter(Boolean);
        if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
            window.SmartWatchlist.open({
                viewId: 'view-intraday',
                tickers,
                onSaved: (data) => {
                    const savedSet = new Set((Array.isArray(data.added) ? data.added : tickers).map(t => String(t).toUpperCase()));
                    idpUniverse.forEach(u => { if (savedSet.has(String(u.clean_ticker || '').toUpperCase())) u.in_watchlist = true; });
                    applyFiltersAndRender(true);
                }
            });
            return;
        }
    };

    window.exportIntradayCsv = function () {
        if (!idpFiltered.length) return;
        const headers = ['Ticker', 'Sector', 'Bias', 'LTP', 'ChgPct', 'GapPct', 'FromOpenPct', 'VWAP', 'DistVWAPPct', 'DayRangePct', 'RVOL', 'TurnoverCr', 'IMS', 'MCS', 'RRG', 'Trigger', 'Stop'];
        const rows = idpFiltered.map(s => {
            const side = getActiveSide(s);
            const lv = side === 'SHORT' ? s.short_levels : s.long_levels;
            return [s.clean_ticker, s.sector, side, s.close, s.change, s.gap, s.change_from_open, s.vwap, s.dist_to_vwap_pct, s.day_range_pct, s.rvol, s.turnover_cr, getActiveScore(s), s.mcs_score ?? '', s.rrg_quadrant ?? '', lv.trigger, lv.stop];
        });
        const csv = [headers, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MomentumScan_Intraday_${idpDirection}_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
        if (typeof showToast === 'function') showToast(`Exported ${idpFiltered.length} intraday setups`, 'success');
    };

    window.refreshIntradayCockpit = async function (force = false) {
        await fetchCockpitSnapshot(force);
        if (idpUniverse.length) await pollLiveQuotes(false);
    };

    // ── Keyboard Navigation (J / K / ↑ / ↓ / / / Esc) ───────────────────────
    function handleKeydown(e) {
        if (!isIntradayViewActive()) return;
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';
        if (e.key === 'Escape') {
            if (isTyping) { e.target.blur(); return; }
            window.closeMobileIntradayDesk();
            return;
        }
        if (isTyping) return;
        if (e.key === '/') {
            e.preventDefault();
            const targetId = idpViewMode === 'tracker' ? 'sst-search-input' : 'idp-search-input';
            document.getElementById(targetId)?.focus();
            return;
        }
        if (idpViewMode === 'tracker') return;
        if (['j', 'J', 'ArrowDown', 'k', 'K', 'ArrowUp'].includes(e.key)) {
            const navList = idpFiltered.slice(0, 150);
            if (!navList.length) return;
            e.preventDefault();
            const idx = navList.findIndex(x => x.clean_ticker === idpSelectedTicker);
            const delta = ['j', 'J', 'ArrowDown'].includes(e.key) ? 1 : -1;
            const nextIdx = idx === -1 ? 0 : Math.max(0, Math.min(navList.length - 1, idx + delta));
            const next = navList[nextIdx];
            if (!next) return;
            idpSelectedTicker = next.clean_ticker;
            idpPinnedTapeTicker = null;
            idpCustomEntry = null;
            idpCustomStop = null;
            if (idpStopAnchor === 'custom') idpStopAnchor = 'smart';
            highlightSelection();
            const rowEl = idpViewMode === 'grid'
                ? document.querySelector(`#idp-scanners-grid .idp-deck-row[data-symbol="${CSS.escape(next.clean_ticker)}"]`)
                : document.querySelector(`#idp-table-body tr[data-symbol="${CSS.escape(next.clean_ticker)}"]`);
            if (rowEl) rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            renderExecutionDesk(next.clean_ticker);
        }
    }

    // ── Init & Clean Override of Legacy app.js Intraday Hooks ───────────────
    function initIntradayTerminal() {
        if (idpInitialized) return;
        idpInitialized = true;

        syncHeaderControlsUI();
        syncGateInputsUI();
        applySectorCollapseUI();

        setupHorizontalRail('idp-tape-shell', 'idp-tape-rail', 'idp-tape-prev', 'idp-tape-next');
        setupHorizontalRail('idp-sector-shell', 'idp-sector-rail', 'idp-sector-prev', 'idp-sector-next');

        document.getElementById('idp-search-input')?.addEventListener('input', (e) => {
            idpSearch = e.target.value.trim();
            applyFiltersAndRender();
        });
        document.getElementById('idp-filter-signal')?.addEventListener('change', (e) => {
            idpSignalFilter = e.target.value || 'all';
            if (idpSignalFilter === 'strong_start') {
                if (idpDirection === 'SHORT') {
                    idpDirection = 'LONG';
                    storage.set('idp_direction_v1', idpDirection);
                    idpPreset = 'all';
                    syncHeaderControlsUI();
                }
                hydrateIntradayOpen15m(false);
            }
            applyFiltersAndRender();
        });

        const tcsBtn = document.getElementById('idp-tcs-filter-btn');
        if (tcsBtn && !tcsBtn.dataset.tcsBound) {
            tcsBtn.dataset.tcsBound = '1';
            tcsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!window.TcsStore || typeof window.TcsStore.openFilterPopover !== 'function') return;
                window.TcsStore.openFilterPopover(tcsBtn, {
                    include: idpTcsInclude,
                    exclude: idpTcsExclude,
                    title: 'Filter Intraday Pro by TCS Themes',
                    onChange: () => { syncIdpTcsFilterUI(); applyFiltersAndRender(); },
                    onClear: () => { syncIdpTcsFilterUI(); applyFiltersAndRender(); }
                });
            });
        }
        if (!window.__idpTcsListenerBound) {
            window.__idpTcsListenerBound = true;
            window.addEventListener('tcs:updated', () => {
                syncIdpTcsFilterUI();
                if (idpUniverse.length && isIntradayViewActive()) applyFiltersAndRender(true);
            });
        }

        const bindGate = (id, key, defVal) => {
            const el = document.getElementById(id);
            if (!el) return;
            const onUp = () => {
                const v = Number(el.value);
                idpGate[key] = Number.isFinite(v) && v >= 0 ? v : defVal;
                saveLiquidityGate();
                applyFiltersAndRender();
            };
            el.addEventListener('input', onUp);
            el.addEventListener('change', onUp);
        };
        bindGate('idp-min-price', 'minPrice', 30);
        bindGate('idp-min-mcap', 'minMcapB', 10);
        bindGate('idp-min-turnover', 'minTurnoverM', 50);

        const soundBtn = document.getElementById('idp-tape-sound-btn');
        if (soundBtn) {
            soundBtn.classList.toggle('active', idpTapeSound);
            soundBtn.innerHTML = `<i data-lucide="${idpTapeSound ? 'volume-2' : 'volume-x'}" style="width:12px; height:12px;"></i>`;
        }

        document.addEventListener('keydown', handleKeydown);
        if (window.lucide?.createIcons) {
            try { window.lucide.createIcons({ root: document.getElementById('view-intraday') }); } catch {}
        }
    }

    // Stop any legacy app.js poller before taking ownership
    if (typeof window.stopIntradayAutoPoll === 'function') {
        try { window.stopIntradayAutoPoll(); } catch {}
    }

    window.applyIntradayFilter = function (preset) {
        const alias = { vwap_leaders: 'vwap_reclaim' };
        const p = alias[preset] || preset || 'all';
        idpPreset = (idpPreset === p && p !== 'all') ? 'all' : p;
        if (idpPreset !== 'all' && idpViewMode === 'grid') {
            idpViewMode = 'table';
            storage.set('idp_view_mode_v1', idpViewMode);
            syncHeaderControlsUI();
        }
        if (idpPreset === 'strong_start') {
            idpStopAnchor = 'lod';
            hydrateIntradayOpen15m(false);
        }
        applyFiltersAndRender();
    };

    window.startIntradayAutoPoll = startCockpitPolling;
    window.stopIntradayAutoPoll = stopCockpitPolling;
    window.refreshIntradayLiveQuotes = () => pollLiveQuotes(false);

    window.renderIntradayWorkspace = function (fromQuoteUpdate = false) {
        initIntradayTerminal();
        applyViewModeLayout();
        startCockpitPolling();
        if (!fromQuoteUpdate) fetchArmedAlerts();
        if (idpViewMode === 'tracker' && !fromQuoteUpdate && typeof window.mountStrongStartTracker === 'function') {
            window.mountStrongStartTracker(false);
        }
        if (!idpUniverse.length || (!fromQuoteUpdate && Date.now() - idpLastFetchTs > 20_000)) {
            fetchCockpitSnapshot(false);
        } else {
            applyFiltersAndRender(fromQuoteUpdate);
            setTimeout(syncIdpRails, 50);
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            if (isIntradayViewActive()) window.renderIntradayWorkspace(false);
        });
    } else if (isIntradayViewActive()) {
        window.renderIntradayWorkspace(false);
    }
})();
