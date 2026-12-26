/* ==========================================================================
   Intraday Pro — Strong Start 10-Day Performance & Peak/Failure Tracker
   Tracks Confirmed 3/3 Liquid Pool signals (LoD Stop <= 6%) over D0 -> D10.
   ========================================================================== */
(function () {
    'use strict';

    const API_BASE = '/api/v1/intraday/strong-start-tracker';
    const STORAGE_KEY_AUTOCAP = 'idp_sst_autocap_v1';

    const state = {
        initialized: false,
        loading: false,
        picks: [],
        summary: null,
        selectedId: null,
        filters: {
            state: 'all',
            dayWindow: 'all',
            source: 'all',
            rangeDays: 30,
            search: '',
            sort: 'date_desc'
        },
        backfillPollTimer: null,
        backfillStatus: null,
        error: null,
        lastLoadedTs: 0,
        capturedKeys: loadCapturedKeySet(),
        autoCapInFlight: false
    };

    function esc(v) {
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtNum(n, d = 2) {
        const v = Number(n);
        if (!Number.isFinite(v)) return '--';
        return v.toFixed(d);
    }

    function fmtPct(n, d = 2, showPlus = true) {
        const v = Number(n);
        if (!Number.isFinite(v)) return '--';
        const sign = showPlus && v > 0 ? '+' : '';
        return `${sign}${v.toFixed(d)}%`;
    }

    function fmtR(n) {
        const v = Number(n);
        if (!Number.isFinite(v)) return '--';
        return `${v > 0 ? '+' : ''}${v.toFixed(2)}R`;
    }

    function fmtPx(n) {
        const v = Number(n);
        if (!Number.isFinite(v) || v <= 0) return '--';
        return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function fmtDateShort(iso) {
        if (!iso || typeof iso !== 'string') return '--';
        const parts = iso.split('-');
        if (parts.length !== 3) return iso;
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const m = months[Number(parts[1]) - 1] || parts[1];
        return `${parts[2]} ${m}`;
    }

    function notify(msg, type = 'info') {
        if (typeof window.showToast === 'function') {
            try { window.showToast(msg, type); return; } catch {}
        }
        const el = document.getElementById('sst-inline-notice');
        if (!el) return;
        el.textContent = msg;
        el.className = `sst-inline-notice is-${type}`;
        el.style.display = 'flex';
        clearTimeout(el._t);
        el._t = setTimeout(() => { el.style.display = 'none'; }, 4200);
    }

    function loadCapturedKeySet() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_AUTOCAP);
            if (!raw) return new Set();
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return new Set();
            const cutoff = Date.now() - 4 * 24 * 60 * 60 * 1000;
            const fresh = parsed.filter(e => e && e.k && Number(e.t || 0) >= cutoff);
            return new Set(fresh.map(e => String(e.k)));
        } catch {
            return new Set();
        }
    }

    function saveCapturedKey(key) {
        state.capturedKeys.add(key);
        try {
            const raw = localStorage.getItem(STORAGE_KEY_AUTOCAP);
            const arr = raw ? JSON.parse(raw) : [];
            const now = Date.now();
            const cutoff = now - 4 * 24 * 60 * 60 * 1000;
            const next = (Array.isArray(arr) ? arr : []).filter(e => e && e.k && Number(e.t || 0) >= cutoff && e.k !== key);
            next.push({ k: key, t: now });
            localStorage.setItem(STORAGE_KEY_AUTOCAP, JSON.stringify(next.slice(-300)));
        } catch {}
    }

    async function fetchJson(url, opts = {}) {
        const res = await fetch(url, {
            headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
            ...opts
        });
        let data = null;
        try { data = await res.json(); } catch {}
        if (!res.ok) {
            const err = new Error(data?.error || data?.message || `HTTP ${res.status}`);
            err.status = res.status;
            err.payload = data;
            throw err;
        }
        return data;
    }

    function stateMeta(s) {
        switch (String(s || '').toUpperCase()) {
            case 'EXPANDING': return { label: 'Expanding', cls: 'st-expanding', dot: '●' };
            case 'PEAKING':   return { label: 'Peaking',   cls: 'st-peaking',   dot: '▲' };
            case 'FAILING':   return { label: 'Failing',   cls: 'st-failing',   dot: '▼' };
            case 'STOPPED':   return { label: 'Stopped',   cls: 'st-stopped',   dot: '×' };
            case 'COMPLETED': return { label: 'Completed', cls: 'st-completed', dot: '✓' };
            default:          return { label: 'Active',    cls: 'st-active',    dot: '○' };
        }
    }

    function mapCandidateForCapture(row, tradeDate) {
        const closePx = Number(row.close || 0);
        const lowPx = Number(row.low || 0);
        const highPx = Number(row.high || closePx);
        const openPx = Number(row.open || closePx);
        const pdh = Number(row.pdh || row.prev_day_high || row.prev_high || 0);
        const prevClose = Number(row.prev_close || 0);
        const gapPct = Number(row.gap);
        const stopRiskPct = row.ss_lod_stop_pct != null && Number.isFinite(Number(row.ss_lod_stop_pct))
            ? Number(row.ss_lod_stop_pct)
            : (closePx > 0 && lowPx > 0 && lowPx < closePx ? ((closePx - lowPx) / closePx) * 100 : null);

        return {
            symbol: row.clean_ticker || row.ticker,
            companyName: row.name || row.clean_ticker || row.ticker,
            sector: row.sector || 'NSE Equity',
            entryPrice: closePx,
            day0Open: openPx,
            day0High: highPx,
            day0Low: lowPx,
            prevDayHigh: pdh,
            prevClose: prevClose > 0 ? prevClose : undefined,
            gapPct,
            vol15mPct: row.ss_vol15m_pct != null ? Number(row.ss_vol15m_pct) : null,
            day0Rvol: row.rvol != null ? Number(row.rvol) : null,
            turnoverCr: row.turnover_cr != null ? Number(row.turnover_cr) : (row.turnover_m != null ? Number(row.turnover_m) / 10 : null),
            stopRiskPct,
            confirmed: Boolean(row.is_strong_start),
            source: 'live_15m',
            captureDate: tradeDate || undefined
        };
    }

    function isConfirmedStrict(row) {
        if (!row || !row.is_strong_start) return false;
        const closePx = Number(row.close || 0);
        const lowPx = Number(row.low || 0);
        const pdh = Number(row.pdh || row.prev_day_high || row.prev_high || 0);
        const gapPct = Number(row.gap);
        if (!(closePx > 0) || !(lowPx > 0) || lowPx >= closePx || !(pdh > 0)) return false;
        if (!Number.isFinite(gapPct) || gapPct < 0.5 || closePx <= pdh) return false;
        const stopPct = row.ss_lod_stop_pct != null && Number.isFinite(Number(row.ss_lod_stop_pct))
            ? Number(row.ss_lod_stop_pct)
            : ((closePx - lowPx) / closePx) * 100;
        return stopPct > 0 && stopPct <= 6.0;
    }

    function bindUiOnce() {
        if (state.initialized) return;
        state.initialized = true;

        const searchEl = document.getElementById('sst-search-input');
        if (searchEl) {
            let t = null;
            searchEl.addEventListener('input', (e) => {
                clearTimeout(t);
                t = setTimeout(() => {
                    state.filters.search = String(e.target.value || '').trim();
                    loadTrackerData(true);
                }, 220);
            });
        }

        const bindSelect = (id, key, isNum = false) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener('change', (e) => {
                state.filters[key] = isNum ? Number(e.target.value || 0) : String(e.target.value || 'all');
                loadTrackerData(true);
            });
        };
        bindSelect('sst-filter-day', 'dayWindow', false);
        bindSelect('sst-filter-source', 'source', false);
        bindSelect('sst-filter-range', 'rangeDays', true);
        bindSelect('sst-filter-sort', 'sort', false);
    }

    async function loadTrackerData(quiet = false) {
        if (state.loading && quiet) return;
        state.loading = true;
        state.error = null;
        if (!quiet && !state.picks.length) {
            renderTableSkeleton();
        }
        syncFilterButtons();

        try {
            const params = new URLSearchParams();
            if (state.filters.state && state.filters.state !== 'all') params.set('state', state.filters.state);
            if (state.filters.dayWindow && state.filters.dayWindow !== 'all') params.set('day_window', state.filters.dayWindow);
            if (state.filters.source && state.filters.source !== 'all') params.set('source', state.filters.source);
            if (state.filters.rangeDays > 0) params.set('range_days', String(state.filters.rangeDays));
            if (state.filters.search) params.set('search', state.filters.search);
            if (state.filters.sort) params.set('sort', state.filters.sort);

            // Also grab unscoped range+source summary when state filter is active so KPIs remain accurate
            const sumParams = new URLSearchParams();
            if (state.filters.rangeDays > 0) sumParams.set('range_days', String(state.filters.rangeDays));
            if (state.filters.source && state.filters.source !== 'all') sumParams.set('source', state.filters.source);

            const [picksRes, sumRes] = await Promise.all([
                fetchJson(`${API_BASE}/picks?${params.toString()}`),
                fetchJson(`${API_BASE}/summary?${sumParams.toString()}`).catch(() => null)
            ]);

            state.picks = Array.isArray(picksRes?.data) ? picksRes.data : [];
            state.summary = sumRes?.data || picksRes?.summary || null;
            state.lastLoadedTs = Date.now();

            if (state.selectedId && !state.picks.some(p => p.id === state.selectedId)) {
                state.selectedId = state.picks.length ? state.picks[0].id : null;
            } else if (!state.selectedId && state.picks.length) {
                state.selectedId = state.picks[0].id;
            }
        } catch (err) {
            state.error = err?.message || 'Failed to load Strong Start 10D tracker';
        } finally {
            state.loading = false;
            renderAll();
        }
    }

    function renderAll() {
        renderKpiStrip();
        renderMetaLine();
        renderTable();
        renderInspector();
        renderBackfillBanner();
        if (window.lucide?.createIcons) {
            try { window.lucide.createIcons({ root: document.getElementById('idp-tracker-pane') }); } catch {}
        }
    }

    function renderKpiStrip() {
        const el = document.getElementById('sst-kpi-strip');
        if (!el) return;
        const s = state.summary || {
            totalTracked: 0, totalSnapshots: 0, activeCount: 0, completedCount: 0,
            expandingCount: 0, peakingNowCount: 0, failingNowCount: 0, stoppedCount: 0,
            liveCount: 0, proxyCount: 0, winRate: 0, avgReturn: 0, avgR: 0,
            avgAlpha: 0, avgMfe: 0, avgMae: 0, avgGivebackPct: 0, medianPeakDay: 0
        };
        const activeFilter = state.filters.state;
        const cell = (key, label, value, sub, valueCls = '', filterVal = null) => {
            const clickable = filterVal !== null;
            const isAct = clickable && activeFilter === filterVal;
            const attr = clickable ? `role="button" tabindex="0" onclick="window.setStrongStartStateFilter('${filterVal}')"` : '';
            return `
                <div class="sst-kpi-cell ${clickable ? 'is-clickable' : ''} ${isAct ? 'is-active' : ''}" ${attr}>
                    <span class="sst-kpi-label">${label}</span>
                    <div class="sst-kpi-val ${valueCls}">${value}</div>
                    <span class="sst-kpi-sub">${sub}</span>
                </div>
            `;
        };

        const wrCls = s.winRate >= 55 ? 'is-pos' : (s.winRate > 0 && s.winRate < 42 ? 'is-neg' : '');
        const retCls = s.avgReturn > 0 ? 'is-pos' : (s.avgReturn < 0 ? 'is-neg' : '');
        const rCls = s.avgR > 0 ? 'is-pos' : (s.avgR < 0 ? 'is-neg' : '');

        el.innerHTML = [
            cell('total', 'Tracked Setups', String(s.totalTracked || 0), `${s.liveCount || 0} live · ${s.proxyCount || 0} proxy`, '', 'all'),
            cell('wr', 'Win Rate', `${fmtNum(s.winRate, 1)}%`, `${s.totalSnapshots || 0} sessions · R>0`, wrCls, null),
            cell('ret', 'Avg Return', fmtPct(s.avgReturn, 2), `Alpha ${fmtPct(s.avgAlpha, 2)}`, retCls, null),
            cell('r', 'Avg R-Mult', fmtR(s.avgR), `${s.expandingCount || 0} expanding`, rCls, null),
            cell('mfe', 'Avg MFE / MAE', `${fmtPct(s.avgMfe, 1)} / ${fmtPct(s.avgMae, 1)}`, `Giveback ${fmtPct(s.avgGivebackPct, 1, false)}`, '', null),
            cell('peakd', 'Median Peak Day', s.medianPeakDay > 0 ? `D${fmtNum(s.medianPeakDay, 1)}` : '--', `Flagged ${s.peakFlaggedTotal || 0}`, 'is-amber', null),
            cell('peaking', 'Peaking Now', String(s.peakingNowCount || 0), 'Climax / stall alerts', s.peakingNowCount > 0 ? 'is-amber' : '', 'PEAKING'),
            cell('failing', 'Failing / Stopped', `${s.failingNowCount || 0} / ${s.stoppedCount || 0}`, 'Below EMA9 or D0 Low', (s.failingNowCount + s.stoppedCount) > 0 ? 'is-neg' : '', 'FAILING')
        ].join('');
    }

    function renderMetaLine() {
        const meta = document.getElementById('sst-results-meta');
        if (!meta) return;
        const s = state.summary;
        const spanTxt = s?.earliestDate && s?.latestDate
            ? `${fmtDateShort(s.earliestDate)} – ${fmtDateShort(s.latestDate)}`
            : 'No sessions yet';
        const srcTxt = state.filters.source === 'live_15m'
            ? 'Live 30m only'
            : (state.filters.source === 'eod_proxy' ? 'EOD Proxy only' : 'Live 30m + EOD Proxy');
        const tsTxt = state.lastLoadedTs
            ? new Date(state.lastLoadedTs).toLocaleTimeString('en-IN', { hour12: false, timeZone: 'Asia/Kolkata' })
            : '--';
        meta.innerHTML = `Showing <strong>${state.picks.length}</strong> setups · ${spanTxt} · ${srcTxt} <span class="sst-meta-sep">·</span> Updated ${tsTxt} IST`;
    }

    function renderTableSkeleton() {
        const body = document.getElementById('sst-table-body');
        if (!body) return;
        body.innerHTML = Array.from({ length: 8 }).map(() => `
            <tr>
                <td colspan="10"><div class="idp-skeleton-cell" style="height: 18px;"></div></td>
            </tr>
        `).join('');
    }

    function buildDayStripHtml(pick) {
        const days = Array.isArray(pick.days) ? pick.days : [];
        const byIdx = new Map();
        for (const d of days) byIdx.set(Number(d.dayIndex), d);

        const cells = [];
        for (let i = 0; i <= 10; i++) {
            const d = byIdx.get(i);
            if (!d) {
                cells.push(`<span class="sst-dcell is-empty" title="D${i}: pending"></span>`);
                continue;
            }
            const pct = Number(d.cumPct || 0);
            let cls = 'is-flat';
            if (d.dayState === 'STOPPED') cls = 'is-stop';
            else if (pct >= 4) cls = 'is-up-strong';
            else if (pct >= 0.4) cls = 'is-up';
            else if (pct <= -3) cls = 'is-dn-strong';
            else if (pct <= -0.4) cls = 'is-dn';

            const isPeak = pick.mfeDay === i && pick.mfePct > 0;
            const isStop = d.dayState === 'STOPPED';
            const isPeakFlag = pick.peakFlaggedDay === i;
            const mark = isStop ? '×' : (isPeak ? '★' : (isPeakFlag ? '▲' : ''));
            const title = `D${i} (${d.date}): ${fmtPct(pct, 2)} · ${fmtR(d.rMult)} · ${d.dayState}${d.triggerNote ? ' — ' + d.triggerNote : ''}`;
            cells.push(`<span class="sst-dcell ${cls} ${isPeak ? 'is-peak' : ''} ${isStop ? 'is-stopped' : ''}" title="${esc(title)}">${mark}</span>`);
        }
        return `<div class="sst-day-strip">${cells.join('')}</div>`;
    }

    function renderTable() {
        const body = document.getElementById('sst-table-body');
        if (!body) return;

        if (state.error) {
            body.innerHTML = `
                <tr><td colspan="10" class="sst-empty-cell">
                    <div class="sst-empty-title">Could not load 10D Tracker</div>
                    <div class="sst-empty-sub">${esc(state.error)}</div>
                    <button type="button" class="idp-btn" onclick="window.mountStrongStartTracker(true)">Retry</button>
                </td></tr>
            `;
            return;
        }

        if (!state.picks.length) {
            const hasFilters = state.filters.state !== 'all' || state.filters.search || state.filters.dayWindow !== 'all' || state.filters.source !== 'all';
            body.innerHTML = `
                <tr><td colspan="10" class="sst-empty-cell">
                    <div class="sst-empty-title">${hasFilters ? 'No tracked setups match current filters' : 'No Strong Start setups tracked yet'}</div>
                    <div class="sst-empty-sub">${hasFilters
                        ? 'Try widening the date range or clearing the state filter.'
                        : 'Click Backfill 30D to seed the last 30 completed NSE sessions from DailyBar, or Capture Now for live Confirmed 3/3 signals.'}</div>
                    <div class="sst-empty-actions">
                        ${hasFilters
                            ? `<button type="button" class="idp-btn" onclick="window.resetStrongStartFilters()">Reset Filters</button>`
                            : `<button type="button" class="idp-btn idp-btn-primary" onclick="window.startStrongStartBackfillUi()">Backfill 30D</button>
                               <button type="button" class="idp-btn" onclick="window.captureStrongStartNow()">Capture Now</button>`}
                    </div>
                </td></tr>
            `;
            return;
        }

        body.innerHTML = state.picks.map(p => {
            const st = stateMeta(p.state);
            const activeR = p.exitR !== null && p.state === 'STOPPED' ? p.exitR : p.rMultiple;
            const retCls = p.returnPct > 0 ? 'is-pos' : (p.returnPct < 0 ? 'is-neg' : '');
            const rCls = activeR > 0 ? 'is-pos' : (activeR < 0 ? 'is-neg' : '');
            const alphaCls = p.alphaPct > 0 ? 'is-pos' : (p.alphaPct < 0 ? 'is-neg' : '');
            const isSel = p.id === state.selectedId;
            const srcLabel = p.source === 'live_15m' ? 'LIVE' : 'PROXY';
            const srcCls = p.source === 'live_15m' ? 'is-live' : 'is-proxy';
            const gbPct = Number(p.givebackFromPeakPct || 0);
            const gbCls = gbPct >= 40 ? 'is-neg' : (gbPct >= 25 ? 'is-amber' : '');

            return `
                <tr class="sst-row ${isSel ? 'is-selected' : ''}" data-pick-id="${esc(p.id)}" onclick="window.selectStrongStartPick('${esc(p.id)}')">
                    <td class="sst-col-ticker">
                        <div class="sst-sym-line">
                            <span class="sst-sym" onclick="event.stopPropagation(); window.openIntradayFullChart && window.openIntradayFullChart('${esc(p.symbol)}')" title="Click to open chart for ${esc(p.symbol)}">${esc(p.symbol)}</span>
                            <span class="sst-src ${srcCls}" title="${p.source === 'live_15m' ? 'Exact live 15m opening capture' : 'Backfilled EOD proxy from DailyBar'}">${srcLabel}</span>
                        </div>
                        <div class="sst-sec">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(p.symbol, { fallbackSector: p.sector || 'NSE Equity' }) : esc(p.sector || 'NSE Equity')}</div>
                    </td>
                    <td class="sst-mono">
                        <div class="sst-primary-num">${fmtPx(p.entryPrice)}</div>
                        <div class="sst-sub-num">${fmtDateShort(p.captureDate)} · SL ${fmtNum(p.stopRiskPct, 1)}%</div>
                    </td>
                    <td class="sst-mono sst-center">
                        <span class="sst-day-num">D${Number(p.daysElapsed || 0)}</span>
                        <div class="sst-sub-num">/ 10</div>
                    </td>
                    <td class="sst-mono sst-right">
                        <div class="sst-primary-num ${retCls}">${fmtPct(p.returnPct, 2)}</div>
                        <div class="sst-sub-num">${fmtPx(p.currentPrice)}</div>
                    </td>
                    <td class="sst-mono sst-right">
                        <div class="sst-primary-num ${rCls}">${fmtR(activeR)}</div>
                        <div class="sst-sub-num">Gap ${fmtPct(p.gapPct, 1)}</div>
                    </td>
                    <td class="sst-mono sst-right">
                        <div class="sst-primary-num ${alphaCls}">${fmtPct(p.alphaPct, 2)}</div>
                        <div class="sst-sub-num">vs Nifty</div>
                    </td>
                    <td class="sst-mono sst-right">
                        <div class="sst-primary-num is-pos">${fmtPct(p.mfePct, 1)}</div>
                        <div class="sst-sub-num">Peak D${Number(p.mfeDay || 0)}</div>
                    </td>
                    <td class="sst-mono sst-right">
                        <div class="sst-primary-num ${gbCls}">${fmtPct(gbPct, 0, false)}</div>
                        <div class="sst-sub-num">MAE ${fmtPct(p.maePct, 1)}</div>
                    </td>
                    <td class="sst-col-strip">${buildDayStripHtml(p)}</td>
                    <td class="sst-col-status">
                        <span class="sst-status-txt ${st.cls}">${st.dot} ${st.label}</span>
                        <div class="sst-sub-num sst-reason-trunc" title="${esc(p.stateReason || '')}">${esc(p.peakFlaggedDay !== null && p.state === 'PEAKING' ? `D${p.peakFlaggedDay} trigger` : (p.failFlaggedDay !== null && p.state === 'FAILING' ? `D${p.failFlaggedDay} break` : (p.exitDate ? fmtDateShort(p.exitDate) : `EMA9 ${p.distEma9Pct != null ? fmtPct(p.distEma9Pct, 1) : '--'}`)))}</div>
                    </td>
                </tr>
            `;
        }).join('');
    }

    function renderInspector() {
        const headerEl = document.getElementById('sst-insp-header');
        const bodyEl = document.getElementById('sst-insp-body');
        const footerEl = document.getElementById('sst-insp-footer');
        if (!headerEl || !bodyEl || !footerEl) return;

        const pick = state.picks.find(p => p.id === state.selectedId);
        if (!pick) {
            headerEl.innerHTML = `<div class="idp-insp-symbol">10D Inspector</div><div class="idp-insp-meta">Select a tracked Strong Start row</div>`;
            bodyEl.innerHTML = `<div class="sst-insp-empty">Choose any tracked setup to inspect its D0–D10 price progression, volume climax / peak triggers, 9 EMA distance, and cohort peak distribution.</div>`;
            footerEl.innerHTML = '';
            return;
        }

        const st = stateMeta(pick.state);
        const activeR = pick.exitR !== null && pick.state === 'STOPPED' ? pick.exitR : pick.rMultiple;
        headerEl.innerHTML = `
            <div class="sst-insp-title-row">
                <span class="idp-insp-symbol">${esc(pick.symbol)}</span>
                <span class="sst-status-txt ${st.cls}">${st.dot} ${st.label}</span>
            </div>
            <div class="idp-insp-meta">${esc(pick.companyName || pick.symbol)} · ${pick.source === 'live_15m' ? 'Live 15m' : 'EOD Proxy'}</div>
            <div style="margin-top:2px;">${window.StockTaxonomy ? window.StockTaxonomy.renderBreadcrumb(pick.symbol, { fallbackSector: pick.sector || 'NSE Equity' }) : esc(pick.sector || 'NSE Equity')}</div>
        `;

        const dist = state.summary?.peakDayDistribution || { d1_2: 0, d3_5: 0, d6_10: 0 };
        const distTotal = Math.max(1, (dist.d1_2 || 0) + (dist.d3_5 || 0) + (dist.d6_10 || 0));

        const daysRows = (Array.isArray(pick.days) ? pick.days : []).map(d => {
            const dst = stateMeta(d.dayState);
            const cCls = d.cumPct > 0 ? 'is-pos' : (d.cumPct < 0 ? 'is-neg' : '');
            const dCls = d.dayPct > 0 ? 'is-pos' : (d.dayPct < 0 ? 'is-neg' : '');
            const isPeak = pick.mfeDay === d.dayIndex && pick.mfePct > 0;
            return `
                <tr class="${isPeak ? 'is-peak-day' : ''}">
                    <td class="sst-mono">D${d.dayIndex}${isPeak ? ' ★' : ''}</td>
                    <td class="sst-mono">${fmtDateShort(d.date)}</td>
                    <td class="sst-mono sst-right">${fmtPx(d.close)}</td>
                    <td class="sst-mono sst-right ${dCls}">${fmtPct(d.dayPct, 1)}</td>
                    <td class="sst-mono sst-right ${cCls}">${fmtPct(d.cumPct, 1)}</td>
                    <td class="sst-mono sst-right">${d.rvol != null ? `${fmtNum(d.rvol, 1)}x` : '--'}</td>
                    <td class="sst-mono sst-right">${d.ema9 != null ? fmtNum(d.ema9, 1) : '--'}</td>
                    <td><span class="sst-status-txt ${dst.cls}" title="${esc(d.triggerNote || '')}">${dst.dot} ${dst.label}</span></td>
                </tr>
            `;
        }).join('');

        const notes = [];
        if (pick.stateReason) notes.push(`<div class="sst-diag-line"><span class="sst-diag-k">Current</span><span>${esc(pick.stateReason)}</span></div>`);
        if (pick.peakFlaggedDay !== null && pick.peakReason) notes.push(`<div class="sst-diag-line is-amber"><span class="sst-diag-k">Peak D${pick.peakFlaggedDay}</span><span>${esc(pick.peakReason)}</span></div>`);
        if (pick.failFlaggedDay !== null && pick.failReason) notes.push(`<div class="sst-diag-line is-neg"><span class="sst-diag-k">Fail D${pick.failFlaggedDay}</span><span>${esc(pick.failReason)}</span></div>`);
        if (pick.exitDate && pick.exitPrice != null) notes.push(`<div class="sst-diag-line is-neg"><span class="sst-diag-k">Exit</span><span>${fmtDateShort(pick.exitDate)} @ ${fmtPx(pick.exitPrice)} (${fmtR(pick.exitR)})</span></div>`);

        bodyEl.innerHTML = `
            <div class="sst-insp-section">
                <div class="sst-insp-grid">
                    <div class="idp-stat-cell"><div class="idp-stat-k">Entry (${fmtDateShort(pick.captureDate)})</div><div class="idp-stat-v">${fmtPx(pick.entryPrice)}</div></div>
                    <div class="idp-stat-cell"><div class="idp-stat-k">Day-0 Low Stop</div><div class="idp-stat-v is-neg">${fmtPx(pick.day0Low)} (${fmtNum(pick.stopRiskPct, 1)}%)</div></div>
                    <div class="idp-stat-cell"><div class="idp-stat-k">Prev Day High</div><div class="idp-stat-v">${fmtPx(pick.prevDayHigh)}</div></div>
                    <div class="idp-stat-cell"><div class="idp-stat-k">Gap / RVOL / 30m</div><div class="idp-stat-v">${fmtPct(pick.gapPct, 1)} · ${pick.day0Rvol != null ? fmtNum(pick.day0Rvol, 1) + 'x' : '--'}${pick.vol15mPct != null ? ' · ' + fmtNum(pick.vol15mPct, 0) + '%' : ''}</div></div>
                    <div class="idp-stat-cell"><div class="idp-stat-k">Current / Return</div><div class="idp-stat-v ${pick.returnPct >= 0 ? 'is-pos' : 'is-neg'}">${fmtPx(pick.currentPrice)} (${fmtPct(pick.returnPct, 2)})</div></div>
                    <div class="idp-stat-cell"><div class="idp-stat-k">R-Multiple / Alpha</div><div class="idp-stat-v ${activeR >= 0 ? 'is-pos' : 'is-neg'}">${fmtR(activeR)} · ${fmtPct(pick.alphaPct, 1)}</div></div>
                    <div class="idp-stat-cell"><div class="idp-stat-k">Peak MFE (D${pick.mfeDay})</div><div class="idp-stat-v is-pos">${fmtPct(pick.mfePct, 2)}</div></div>
                    <div class="idp-stat-cell"><div class="idp-stat-k">Giveback / EMA9</div><div class="idp-stat-v">${fmtPct(pick.givebackFromPeakPct, 0, false)} · ${pick.distEma9Pct != null ? fmtPct(pick.distEma9Pct, 1) : '--'}</div></div>
                </div>
            </div>

            <div class="sst-insp-section">
                <div class="sst-section-title">Lifecycle Diagnosis</div>
                <div class="sst-diag-box">${notes.join('') || '<div class="sst-sub-num">No trigger events recorded yet.</div>'}</div>
            </div>

            <div class="sst-insp-section">
                <div class="sst-section-title">Cohort Peak-Day Distribution</div>
                <div class="sst-dist-list">
                    <div class="sst-dist-row">
                        <span>D1–D2</span>
                        <div class="sst-dist-bar"><span style="width:${Math.round((dist.d1_2 / distTotal) * 100)}%"></span></div>
                        <span class="sst-mono">${dist.d1_2}</span>
                    </div>
                    <div class="sst-dist-row">
                        <span>D3–D5</span>
                        <div class="sst-dist-bar"><span style="width:${Math.round((dist.d3_5 / distTotal) * 100)}%"></span></div>
                        <span class="sst-mono">${dist.d3_5}</span>
                    </div>
                    <div class="sst-dist-row">
                        <span>D6–D10</span>
                        <div class="sst-dist-bar"><span style="width:${Math.round((dist.d6_10 / distTotal) * 100)}%"></span></div>
                        <span class="sst-mono">${dist.d6_10}</span>
                    </div>
                </div>
            </div>

            <div class="sst-insp-section">
                <div class="sst-section-title">D0–D10 Daily Progression (${(pick.days || []).length} rows)</div>
                <div class="sst-log-wrap">
                    <table class="sst-log-table">
                        <thead>
                            <tr>
                                <th>Day</th><th>Date</th><th class="sst-right">Close</th><th class="sst-right">Chg</th><th class="sst-right">Cum</th><th class="sst-right">RVOL</th><th class="sst-right">EMA9</th><th>State</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${daysRows || '<tr><td colspan="8" style="text-align:center; padding:12px; color:var(--idp-text-muted);">No daily bars rolled yet. Click Update EOD to compute.</td></tr>'}
                        </tbody>
                    </table>
                </div>
            </div>
        `;

        footerEl.innerHTML = `
            <button type="button" class="idp-btn idp-btn-primary" onclick="window.openIntradayFullChart && window.openIntradayFullChart('${esc(pick.symbol)}')" title="Open chart in MomentumCharts">
                <i data-lucide="line-chart" style="width:12px; height:12px;"></i>
                <span>Open Chart</span>
            </button>
            <button type="button" class="idp-btn" onclick="window.addToWatchlist && window.addToWatchlist('${esc(pick.symbol)}', event)" title="Add ${esc(pick.symbol)} to Watchlist">
                <i data-lucide="bookmark-plus" style="width:12px; height:12px;"></i>
                <span>Watchlist</span>
            </button>
            <button type="button" class="idp-btn" onclick="window.planStrongStartTrade('${esc(pick.symbol)}', ${Number(pick.entryPrice || 0)}, ${Number(pick.day0Low || 0)})" title="Open Trade Planner with Entry & D0 Low stop">
                <i data-lucide="target" style="width:12px; height:12px;"></i>
                <span>Plan Trade</span>
            </button>
        `;
    }

    function renderBackfillBanner() {
        const bar = document.getElementById('sst-backfill-bar');
        if (!bar) return;
        const st = state.backfillStatus;
        if (!st || (!st.running && !st.error)) {
            bar.style.display = 'none';
            return;
        }
        bar.style.display = 'flex';
        const pct = Math.max(0, Math.min(100, Number(st.percent || 0)));
        if (st.error && !st.running) {
            bar.classList.add('is-error');
            bar.innerHTML = `<span>Backfill error: ${esc(st.error)}</span><button type="button" class="idp-btn" onclick="document.getElementById('sst-backfill-bar').style.display='none'">Dismiss</button>`;
            return;
        }
        bar.classList.remove('is-error');
        bar.innerHTML = `
            <div class="sst-bf-info">
                <span>Backfilling 30D EOD Proxy · ${st.processedDates || 0}/${st.totalDates || 0} sessions${st.currentDate ? ` · ${esc(st.currentDate)}` : ''} · ${st.totalPicksCreated || 0} setups</span>
                <span class="sst-mono">${pct}%</span>
            </div>
            <div class="sst-bf-track"><span style="width:${pct}%"></span></div>
        `;
    }

    function syncFilterButtons() {
        document.querySelectorAll('#sst-state-tabs .idp-rail-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.sstState === state.filters.state);
        });
        const setSel = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
        setSel('sst-filter-day', state.filters.dayWindow);
        setSel('sst-filter-source', state.filters.source);
        setSel('sst-filter-range', state.filters.rangeDays);
        setSel('sst-filter-sort', state.filters.sort);
    }

    async function pollBackfillStatus(autoStartReload = false) {
        try {
            const res = await fetchJson(`${API_BASE}/backfill/status`);
            state.backfillStatus = res?.status || null;
            renderBackfillBanner();

            if (state.backfillStatus?.running) {
                clearTimeout(state.backfillPollTimer);
                state.backfillPollTimer = setTimeout(() => pollBackfillStatus(true), 2000);
            } else if (autoStartReload) {
                clearTimeout(state.backfillPollTimer);
                state.backfillPollTimer = null;
                if (!state.backfillStatus?.error) {
                    notify(`30D backfill finished: ${state.backfillStatus?.totalPicksCreated || 0} setups tracked`, 'success');
                }
                loadTrackerData(true);
            }
        } catch {
            clearTimeout(state.backfillPollTimer);
            state.backfillPollTimer = null;
        }
    }

    // ── Public Actions ──────────────────────────────────────────────────────
    window.mountStrongStartTracker = function (force = false) {
        bindUiOnce();
        if (force || !state.lastLoadedTs || Date.now() - state.lastLoadedTs > 15_000) {
            loadTrackerData(false);
        } else {
            renderAll();
        }
        pollBackfillStatus(false);
    };

    window.setStrongStartStateFilter = function (st) {
        state.filters.state = st || 'all';
        loadTrackerData(true);
    };

    window.resetStrongStartFilters = function () {
        state.filters = { state: 'all', dayWindow: 'all', source: 'all', rangeDays: 30, search: '', sort: 'date_desc' };
        const inp = document.getElementById('sst-search-input');
        if (inp) inp.value = '';
        loadTrackerData(true);
    };

    window.selectStrongStartPick = function (id) {
        state.selectedId = id;
        document.querySelectorAll('#sst-table-body tr.sst-row').forEach(tr => {
            tr.classList.toggle('is-selected', tr.dataset.pickId === id);
        });
        renderInspector();
        if (window.lucide?.createIcons) {
            try { window.lucide.createIcons({ root: document.getElementById('sst-inspector') }); } catch {}
        }
    };

    window.planStrongStartTrade = function (sym, entry, stop) {
        if (typeof window.openTradePlanModal === 'function') {
            window.openTradePlanModal(sym, { entry, stop });
        } else if (typeof window.jumpFromIntradayToMcs === 'function') {
            window.jumpFromIntradayToMcs(sym);
        } else if (typeof window.openIntradayFullChart === 'function') {
            window.openIntradayFullChart(sym);
        }
    };

    window.captureStrongStartNow = async function () {
        const ctx = typeof window.__getIntradayStrongStartContext === 'function'
            ? window.__getIntradayStrongStartContext()
            : { liquidPool: [], benchmarkClose: null, tradeDate: '' };
        const strict = (ctx.liquidPool || []).filter(isConfirmedStrict);
        if (!strict.length) {
            notify('No Confirmed 3/3 Strong Start setups (tight LoD stop ≤ 6%) in the current Liquid Pool.', 'info');
            return;
        }
        const btn = document.getElementById('sst-btn-capture');
        if (btn) btn.disabled = true;
        try {
            const candidates = strict.map(r => mapCandidateForCapture(r, ctx.tradeDate));
            const res = await fetchJson(`${API_BASE}/capture`, {
                method: 'POST',
                body: JSON.stringify({
                    candidates,
                    benchmarkClose: ctx.benchmarkClose || null,
                    captureDate: ctx.tradeDate || undefined
                })
            });
            const dStr = res?.captureDate || ctx.tradeDate || '';
            strict.forEach(r => { if (dStr) saveCapturedKey(`${dStr}_${r.clean_ticker}`); });
            notify(`Captured ${res?.added || 0} new Strong Start setups (${res?.skipped || 0} already frozen/skipped).`, res?.added > 0 ? 'success' : 'info');
            await loadTrackerData(true);
        } catch (err) {
            notify(`Capture failed: ${err?.message || 'Error'}`, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    window.updateStrongStartEod = async function () {
        const btn = document.getElementById('sst-btn-update');
        if (btn) btn.disabled = true;
        try {
            const ctx = typeof window.__getIntradayStrongStartContext === 'function'
                ? window.__getIntradayStrongStartContext()
                : { liquidPool: [] };
            const liveQuotes = {};
            (ctx.liquidPool || []).forEach(r => {
                if (r?.clean_ticker && Number(r.close) > 0) {
                    liveQuotes[r.clean_ticker] = {
                        open: Number(r.open || 0) || undefined,
                        high: Number(r.high || 0) || undefined,
                        low: Number(r.low || 0) || undefined,
                        close: Number(r.close),
                        volume: Number(r.volume || 0) || undefined,
                        date: ctx.tradeDate || undefined
                    };
                }
            });
            const res = await fetchJson(`${API_BASE}/update`, {
                method: 'POST',
                body: JSON.stringify({ liveQuotes })
            });
            notify(`Updated ${res?.updatedCount || 0} of ${res?.totalPicks || 0} tracked setups.`, 'success');
            await loadTrackerData(true);
        } catch (err) {
            notify(`Update failed: ${err?.message || 'Error'}`, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    window.startStrongStartBackfillUi = async function () {
        const btn = document.getElementById('sst-btn-backfill');
        if (btn) btn.disabled = true;
        try {
            const res = await fetchJson(`${API_BASE}/backfill`, {
                method: 'POST',
                body: JSON.stringify({ lookbackDays: 30, maxPerDay: 12 })
            });
            state.backfillStatus = res?.status || { running: true, percent: 0 };
            renderBackfillBanner();
            notify('Started 30-session Strong Start backfill (EOD Proxy).', 'info');
            clearTimeout(state.backfillPollTimer);
            state.backfillPollTimer = setTimeout(() => pollBackfillStatus(true), 1500);
        } catch (err) {
            if (err?.status === 409) {
                notify('Backfill is already running.', 'info');
                pollBackfillStatus(true);
            } else {
                notify(`Backfill failed: ${err?.message || 'Error'}`, 'error');
            }
        } finally {
            if (btn) btn.disabled = false;
        }
    };

    window.exportStrongStartCsv = function () {
        if (!state.picks.length) {
            notify('No rows to export.', 'info');
            return;
        }
        const headers = [
            'CaptureDate', 'Symbol', 'Sector', 'Source', 'EntryPrice', 'Day0Low', 'StopRiskPct',
            'PrevDayHigh', 'GapPct', 'Vol30mPct', 'Day0Rvol', 'DaysElapsed', 'CurrentPrice',
            'ReturnPct', 'RMultiple', 'AlphaPct', 'MfePct', 'MfeDay', 'MaePct', 'GivebackPct',
            'EMA9', 'DistEma9Pct', 'State', 'PeakFlaggedDay', 'FailFlaggedDay', 'StateReason'
        ];
        const rows = state.picks.map(p => [
            p.captureDate, p.symbol, p.sector, p.source, p.entryPrice, p.day0Low, p.stopRiskPct,
            p.prevDayHigh, p.gapPct, p.vol15mPct ?? '', p.day0Rvol ?? '', p.daysElapsed, p.currentPrice,
            p.returnPct, p.rMultiple, p.alphaPct, p.mfePct, p.mfeDay, p.maePct, p.givebackFromPeakPct,
            p.ema9 ?? '', p.distEma9Pct ?? '', p.state, p.peakFlaggedDay ?? '', p.failFlaggedDay ?? '', p.stateReason
        ]);
        const csv = [headers, ...rows].map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MomentumScan_StrongStart_10D_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        notify(`Exported ${state.picks.length} tracked Strong Start setups.`, 'success');
    };

    window.autoCaptureStrongStartFromPool = async function (liquidPool, benchmarkClose, tradeDate) {
        if (state.autoCapInFlight || !Array.isArray(liquidPool) || !liquidPool.length) return;
        const dStr = (typeof tradeDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tradeDate))
            ? tradeDate
            : new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })).toISOString().slice(0, 10);

        const freshConfirmed = liquidPool.filter(r => {
            if (!isConfirmedStrict(r)) return false;
            return !state.capturedKeys.has(`${dStr}_${r.clean_ticker}`);
        });
        if (!freshConfirmed.length) return;

        state.autoCapInFlight = true;
        try {
            const candidates = freshConfirmed.map(r => mapCandidateForCapture(r, dStr));
            const res = await fetchJson(`${API_BASE}/capture`, {
                method: 'POST',
                body: JSON.stringify({
                    candidates,
                    benchmarkClose: Number.isFinite(Number(benchmarkClose)) && Number(benchmarkClose) > 0 ? Number(benchmarkClose) : null,
                    captureDate: dStr
                })
            });
            freshConfirmed.forEach(r => saveCapturedKey(`${dStr}_${r.clean_ticker}`));
            if (res?.added > 0) {
                const pane = document.getElementById('idp-tracker-pane');
                if (pane && pane.style.display !== 'none') loadTrackerData(true);
            }
        } catch (err) {
            console.warn('[StrongStartTracker] Auto-capture notice:', err?.message || err);
        } finally {
            state.autoCapInFlight = false;
        }
    };
})();
