/* Dashboard Bloomberg Suite:
 * 1) FII / DII Institutional Flow Strip & 10D Cumulative Chart (FLOW)
 * 2) Live Index Attribution Snapshot (IMAP Mini-Widget)
 * 3) Live Unusual Activity / Most Active Tape (MOST)
 */
(function () {
    'use strict';

    const state = {
        flow: null,
        flowHoverIdx: null,
        imap: null,
        most: null,
        mostTab: 'rvol',
        loadingFlow: false,
        loadingImap: false,
        loadingMost: false,
        lastLoadTs: 0,
        rafResize: 0
    };

    function esc(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function fmtCr(v, showSign = true) {
        if (v == null || !isFinite(v)) return '—';
        const n = Number(v);
        const abs = Math.abs(n);
        const sign = showSign ? (n > 0 ? '+' : n < 0 ? '-' : '') : (n < 0 ? '-' : '');
        if (abs >= 1000) return `${sign}₹${abs.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
        return `${sign}₹${abs.toFixed(0)}`;
    }

    function fmtPrice(v) {
        if (v == null || !isFinite(v)) return '—';
        return `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function fmtPct(v, d = 1) {
        if (v == null || !isFinite(v)) return '—';
        const n = Number(v);
        return `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
    }

    function toneCls(v) {
        if (v == null || !isFinite(v)) return 'db-muted';
        return v > 0 ? 'db-up' : v < 0 ? 'db-dn' : 'db-muted';
    }

    function cssTokens() {
        const cs = getComputedStyle(document.body || document.documentElement);
        const isLight = (document.body?.getAttribute('data-theme') === 'light'
            || document.documentElement?.getAttribute('data-astryx-theme') === 'daylight');
        return {
            isLight,
            border: cs.getPropertyValue('--border-hairline').trim() || (isLight ? 'rgba(15,23,42,0.14)' : 'rgba(148,163,184,0.2)'),
            borderStrong: cs.getPropertyValue('--border-strong').trim() || (isLight ? 'rgba(15,23,42,0.32)' : 'rgba(148,163,184,0.38)'),
            textMuted: cs.getPropertyValue('--text-institutional-muted').trim() || (isLight ? '#64748B' : '#8596A8'),
            textPrimary: cs.getPropertyValue('--text-institutional-primary').trim() || (isLight ? '#0F172A' : '#F1F5F9'),
            accent: cs.getPropertyValue('--accent-primary').trim() || (isLight ? '#2563EB' : '#3BA08C'),
            green: isLight ? '#15803d' : (cs.getPropertyValue('--accent-green').trim() || '#10B981'),
            red: isLight ? '#b91c1c' : (cs.getPropertyValue('--accent-red').trim() || '#EF4444'),
            amber: isLight ? '#b45309' : (cs.getPropertyValue('--accent-amber').trim() || '#F59E0B'),
            fontMono: cs.getPropertyValue('--font-mono').trim() || "'IBM Plex Mono', monospace",
            fontBody: cs.getPropertyValue('--font-body').trim() || "'Geist', sans-serif"
        };
    }

    function openChart(ticker) {
        if (!ticker) return;
        if (typeof window.openTradingView === 'function') {
            window.openTradingView(`${ticker}.NS`, { forceInApp: true });
        } else if (typeof window.openMomentumChart === 'function') {
            window.openMomentumChart(ticker);
        }
    }

    function isDashboardActive() {
        const el = document.getElementById('view-dashboard');
        return !!(el && el.classList.contains('active'));
    }

    /* ─────────────────────────── 1) FII / DII FLOW ─────────────────────────── */
    async function loadFlow(force = false) {
        if (state.loadingFlow) return;
        state.loadingFlow = true;
        try {
            const url = force ? '/api/market/fii-dii-flow?force=1' : '/api/market/fii-dii-flow';
            const res = await fetch(url, { cache: 'no-store' });
            const json = await res.json();
            if (res.ok && json.success && json.flow) {
                state.flow = json.flow;
                renderFlow();
            } else {
                const sub = document.getElementById('db-flow-sub');
                if (sub && !state.flow) sub.textContent = json.error || 'Institutional flow feed temporarily unavailable';
            }
        } catch (_) {
            // Leave existing state intact on transient errors
        } finally {
            state.loadingFlow = false;
        }
    }

    function renderFlow() {
        const f = state.flow;
        const kpiEl = document.getElementById('db-flow-kpi-strip');
        const dateEl = document.getElementById('db-flow-date');
        const biasEl = document.getElementById('db-flow-bias-tag');
        const futNoteEl = document.getElementById('db-flow-fut-note');
        if (!f || !f.latest || !kpiEl) return;

        const l = f.latest;
        const s = f.summary;

        if (dateEl) dateEl.textContent = `Latest: ${l.label}${f.source === 'disk-cache' ? ' (Cached)' : ''}`;
        if (biasEl) {
            biasEl.textContent = s.biasLabel;
            biasEl.className = 'db-bias-tag ' + (
                s.biasLabel.includes('Risk-On') || s.biasLabel.includes('Dual Inflow') || s.biasLabel.includes('Net Institutional Buy')
                    ? 'is-bull'
                    : s.biasLabel.includes('Risk-Off') || s.biasLabel.includes('Net Institutional Sell')
                        ? 'is-bear'
                        : 'is-neutral'
            );
        }

        const fiiStreakTxt = s.fiiStreak ? `${Math.abs(s.fiiStreak)}D ${s.fiiStreak > 0 ? 'buy' : 'sell'} streak` : 'Flat';
        const diiStreakTxt = s.diiStreak ? `${Math.abs(s.diiStreak)}D ${s.diiStreak > 0 ? 'buy' : 'sell'} streak` : 'Flat';

        kpiEl.innerHTML = `
            <div class="db-flow-kpi">
                <span class="db-kpi-k">FII Cash</span>
                <span class="db-kpi-v ${toneCls(l.fiiCashCr)}">${fmtCr(l.fiiCashCr)} Cr</span>
                <span class="db-kpi-sub">${esc(fiiStreakTxt)}</span>
            </div>
            <div class="db-flow-kpi">
                <span class="db-kpi-k">DII Cash</span>
                <span class="db-kpi-v ${toneCls(l.diiCashCr)}">${fmtCr(l.diiCashCr)} Cr</span>
                <span class="db-kpi-sub">${esc(diiStreakTxt)}</span>
            </div>
            <div class="db-flow-kpi">
                <span class="db-kpi-k">Net Cash</span>
                <span class="db-kpi-v ${toneCls(l.netInstCr)}">${fmtCr(l.netInstCr)} Cr</span>
                <span class="db-kpi-sub">FII + DII combined</span>
            </div>
            <div class="db-flow-kpi">
                <span class="db-kpi-k">FII Idx Fut</span>
                <span class="db-kpi-v ${toneCls(l.fiiIdxFutCr)}">${fmtCr(l.fiiIdxFutCr)} Cr</span>
                <span class="db-kpi-sub">5D: ${fmtCr(s.idxFut5D)} Cr</span>
            </div>
            <div class="db-flow-kpi">
                <span class="db-kpi-k">5D Net Cash</span>
                <span class="db-kpi-v ${toneCls(s.net5D)}">${fmtCr(s.net5D)} Cr</span>
                <span class="db-kpi-sub">FII ${fmtCr(s.fii5D)} · DII ${fmtCr(s.dii5D)}</span>
            </div>
            <div class="db-flow-kpi">
                <span class="db-kpi-k">${s.daysCount}D Net Cash</span>
                <span class="db-kpi-v ${toneCls(s.net10D)}">${fmtCr(s.net10D)} Cr</span>
                <span class="db-kpi-sub">FII ${fmtCr(s.fii10D)} · DII ${fmtCr(s.dii10D)}</span>
            </div>
        `;

        if (futNoteEl) {
            const topParts = (l.idxFutBreakdown || []).slice(0, 3).map(c => `${esc(c.shortName)} ${fmtCr(c.valueCr)}`).join(' · ');
            futNoteEl.innerHTML = topParts ? `Idx Fut: ${topParts} Cr` : `Stk Fut ${fmtCr(l.fiiStkFutCr)} Cr`;
        }

        drawFlowChart();
    }

    function drawFlowChart() {
        const canvas = document.getElementById('db-flow-canvas');
        const days = state.flow?.days;
        if (!canvas || !Array.isArray(days) || !days.length) return;

        const rect = canvas.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 40) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const c = cssTokens();
        const w = rect.width;
        const h = rect.height;
        const padL = 52, padR = 54, padT = 14, padB = 24;
        const plotW = Math.max(20, w - padL - padR);
        const plotH = Math.max(20, h - padT - padB);

        const maxBar = Math.max(
            500,
            ...days.map(d => Math.max(Math.abs(d.fiiCashCr), Math.abs(d.diiCashCr)))
        ) * 1.18;

        const maxCum = Math.max(
            500,
            ...days.map(d => Math.abs(d.netCumCr))
        ) * 1.22;

        const yBar = (v) => padT + ((maxBar - v) / (2 * maxBar)) * plotH;
        const yCum = (v) => padT + ((maxCum - v) / (2 * maxCum)) * plotH;
        const slotW = plotW / days.length;
        const barW = Math.max(5, Math.min(18, slotW * 0.30));

        ctx.clearRect(0, 0, w, h);

        // Horizontal grid & zero baseline
        ctx.font = `10px ${c.fontMono}`;
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        for (const frac of [-0.5, 0.5]) {
            const val = maxBar * frac;
            const y = yBar(val);
            ctx.beginPath();
            ctx.moveTo(padL, y);
            ctx.lineTo(w - padR, y);
            ctx.stroke();
        }
        ctx.setLineDash([]);

        const y0 = yBar(0);
        ctx.strokeStyle = c.borderStrong;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(padL, y0);
        ctx.lineTo(w - padR, y0);
        ctx.stroke();

        // Left Y-axis (Daily ₹ Cr)
        ctx.fillStyle = c.textMuted;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const fmtAxis = (v) => `${v >= 0 ? '' : '-'}${Math.abs(v) >= 1000 ? (Math.abs(v) / 1000).toFixed(1) + 'k' : Math.round(Math.abs(v))}`;
        ctx.fillText(fmtAxis(maxBar), padL - 6, padT + 4);
        ctx.fillText('0', padL - 6, y0);
        ctx.fillText(fmtAxis(-maxBar), padL - 6, h - padB - 4);

        // Right Y-axis (Cumulative Net ₹ Cr)
        ctx.textAlign = 'left';
        ctx.fillStyle = c.amber;
        ctx.fillText(fmtAxis(maxCum), w - padR + 6, padT + 4);
        ctx.fillText('Cum', w - padR + 6, y0);
        ctx.fillText(fmtAxis(-maxCum), w - padR + 6, h - padB - 4);

        // Hover column highlight
        if (state.flowHoverIdx != null && state.flowHoverIdx >= 0 && state.flowHoverIdx < days.length) {
            ctx.fillStyle = c.isLight ? 'rgba(15,23,42,0.045)' : 'rgba(255,255,255,0.045)';
            ctx.fillRect(padL + state.flowHoverIdx * slotW, padT, slotW, plotH);
        }

        // Daily FII & DII paired bars
        days.forEach((d, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const xFii = cx - barW - 1;
            const xDii = cx + 1;

            // FII bar
            const yF = yBar(d.fiiCashCr);
            ctx.fillStyle = c.accent;
            ctx.globalAlpha = d.fiiCashCr >= 0 ? 0.92 : 0.52;
            ctx.fillRect(xFii, Math.min(y0, yF), barW, Math.max(2, Math.abs(yF - y0)));

            // DII bar
            const yD = yBar(d.diiCashCr);
            ctx.fillStyle = c.green;
            ctx.globalAlpha = d.diiCashCr >= 0 ? 0.85 : 0.48;
            ctx.fillRect(xDii, Math.min(y0, yD), barW, Math.max(2, Math.abs(yD - y0)));
            ctx.globalAlpha = 1;

            // Date label
            ctx.fillStyle = state.flowHoverIdx === idx ? c.textPrimary : c.textMuted;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText(d.label, cx, h - padB + 6);
        });

        // 10D Cumulative Net line overlay
        ctx.strokeStyle = c.amber;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        days.forEach((d, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const yc = yCum(d.netCumCr);
            if (idx === 0) ctx.moveTo(cx, yc);
            else ctx.lineTo(cx, yc);
        });
        ctx.stroke();

        // Cumulative dots
        days.forEach((d, idx) => {
            const cx = padL + idx * slotW + slotW / 2;
            const yc = yCum(d.netCumCr);
            ctx.fillStyle = c.amber;
            ctx.beginPath();
            ctx.arc(cx, yc, state.flowHoverIdx === idx ? 4.2 : 2.6, 0, Math.PI * 2);
            ctx.fill();
        });
    }

    function updateFlowTooltip(mx, my, boxW) {
        const tt = document.getElementById('db-flow-tooltip');
        const days = state.flow?.days;
        if (!tt || !days || state.flowHoverIdx == null || !days[state.flowHoverIdx]) return;
        const d = days[state.flowHoverIdx];
        const niftyStr = d.niftyClose != null
            ? `Nifty ${d.niftyClose.toLocaleString('en-IN', { maximumFractionDigits: 0 })} (${fmtPct(d.niftyChgPct, 2)})`
            : '';

        tt.innerHTML = `
            <div class="db-flow-tt-head"><span>${esc(d.label)} (${esc(d.date)})</span><span>${esc(niftyStr)}</span></div>
            <div class="db-flow-tt-row"><span>FII Cash</span><b class="${toneCls(d.fiiCashCr)}">${fmtCr(d.fiiCashCr)} Cr</b></div>
            <div class="db-flow-tt-row"><span>DII Cash</span><b class="${toneCls(d.diiCashCr)}">${fmtCr(d.diiCashCr)} Cr</b></div>
            <div class="db-flow-tt-row"><span>Net Cash</span><b class="${toneCls(d.netInstCr)}">${fmtCr(d.netInstCr)} Cr</b></div>
            <div class="db-flow-tt-row"><span>FII Idx Fut</span><b class="${toneCls(d.fiiIdxFutCr)}">${fmtCr(d.fiiIdxFutCr)} Cr</b></div>
            <div class="db-flow-tt-row"><span>Cum Net</span><b class="${toneCls(d.netCumCr)}">${fmtCr(d.netCumCr)} Cr</b></div>
        `;
        tt.hidden = false;
        const left = mx > boxW * 0.62 ? Math.max(10, mx - 208) : Math.min(boxW - 200, mx + 14);
        tt.style.left = `${left}px`;
        tt.style.top = `${Math.max(8, Math.min(60, my - 10))}px`;
    }

    /* ─────────────────────────── 2) IMAP MINI-WIDGET ─────────────────────────── */
    async function loadImapMini() {
        if (state.loadingImap) return;
        state.loadingImap = true;
        try {
            const res = await fetch('/api/market/imap-breadth', { cache: 'no-store' });
            const json = await res.json();
            if (res.ok && json.success && json.imap) {
                state.imap = json.imap;
                renderImapMini();
            }
        } catch (_) {
            // Keep existing state
        } finally {
            state.loadingImap = false;
        }
    }

    function renderImapMini() {
        const im = state.imap;
        const body = document.getElementById('db-imap-mini-body');
        const tag = document.getElementById('db-imap-move-tag');
        if (!im || !body) return;

        const wtd = Number(im.weightedIndexChangePct ?? 0);
        if (tag) {
            tag.textContent = `${wtd >= 0 ? '+' : ''}${wtd.toFixed(2)}% Wtd`;
            tag.className = `db-move-tag ${wtd >= 0 ? 'is-bull' : 'is-bear'}`;
        }

        const topSec = im.sectors?.[0];
        const botSec = im.sectors?.[im.sectors.length - 1];

        const listHtml = (items) => (items || []).slice(0, 5).map(d => {
            const wt = Number(d.weightPct ?? 0);
            const bps = Number(d.contribBps ?? 0);
            return `
            <button type="button" class="db-imap-item" data-db-jump="${esc(d.ticker)}" title="${esc(d.name)} · Weight ${wt.toFixed(2)}%">
                <span class="db-imap-sym">${esc(d.ticker)}</span>
                <span class="db-imap-nums">
                    <span class="${toneCls(d.changePct)}">${fmtPct(d.changePct, 1)}</span>
                    <span class="db-imap-bps ${toneCls(bps)}">${bps >= 0 ? '+' : ''}${bps.toFixed(1)}bp</span>
                </span>
            </button>
        `;
        }).join('');

        const sectors = Array.isArray(im.sectors) ? im.sectors : [];
        const maxAbsSecBps = Math.max(0.5, ...sectors.map(s => Math.abs(Number(s.contribBps ?? 0))));
        const sectorBarsHtml = sectors.map(s => {
            const bps = Number(s.contribBps ?? 0);
            const widthPct = Math.min(50, (Math.abs(bps) / maxAbsSecBps) * 50);
            const fillCls = bps >= 0 ? 'is-pos' : 'is-neg';
            return `
                <button type="button" class="db-imap-sec-bar-row" data-db-open-imap="1" title="${esc(s.sector)} · Wt ${Number(s.weightPct ?? 0).toFixed(1)}% · ${s.advancers}↑ / ${s.decliners}↓ · Click for full matrix">
                    <span class="db-imap-sec-name">${esc(s.sector)}</span>
                    <span class="db-imap-bar-track"><i class="db-imap-bar-fill ${fillCls}" style="width:${widthPct.toFixed(1)}%"></i></span>
                    <span class="db-imap-sec-bps ${toneCls(bps)}">${bps >= 0 ? '+' : ''}${bps.toFixed(1)}</span>
                </button>
            `;
        }).join('');

        body.innerHTML = `
            <div class="db-imap-sector-bar">
                <div class="db-imap-sec-pill">
                    <span>Top Sector Driver</span>
                    <div class="db-imap-sec-val">
                        <strong>${esc(topSec?.sector || '—')}</strong>
                        <b class="${toneCls(topSec?.contribBps)}">${topSec && isFinite(Number(topSec.contribBps)) ? `${Number(topSec.contribBps) >= 0 ? '+' : ''}${Number(topSec.contribBps).toFixed(1)}bp` : '—'}</b>
                    </div>
                </div>
                <div class="db-imap-sec-pill">
                    <span>Biggest Sector Drag</span>
                    <div class="db-imap-sec-val">
                        <strong>${esc(botSec?.sector || '—')}</strong>
                        <b class="${toneCls(botSec?.contribBps)}">${botSec && isFinite(Number(botSec.contribBps)) ? `${Number(botSec.contribBps) >= 0 ? '+' : ''}${Number(botSec.contribBps).toFixed(1)}bp` : '—'}</b>
                    </div>
                </div>
            </div>
            <div class="db-imap-cols">
                <div>
                    <div class="db-imap-col-head">Top Contributors (bps)</div>
                    <div class="db-imap-list">${listHtml(im.topContributors)}</div>
                </div>
                <div>
                    <div class="db-imap-col-head">Top Draggers (bps)</div>
                    <div class="db-imap-list">${listHtml(im.topDraggers)}</div>
                </div>
            </div>
            ${sectors.length ? `
            <div class="db-imap-sec-strip">
                <div class="db-imap-col-head">Sector Attribution (bps)</div>
                <div class="db-imap-sec-grid">${sectorBarsHtml}</div>
            </div>` : ''}
            <div class="db-imap-breadth-foot">
                <span>${Number(im.universeCount || 0).toLocaleString('en-IN')} stocks · ${Number(im.advancers || 0)}↑/${Number(im.decliners || 0)}↓ · 52W ${Number(im.highs52w || 0)}H/${Number(im.lows52w || 0)}L</span>
                <span>&gt;20D ${Number(im.pctAboveSma20 || 0)}% · &gt;50D ${Number(im.pctAboveSma50 || 0)}% · &gt;200D ${Number(im.pctAboveSma200 || 0)}%</span>
            </div>
        `;

        body.querySelectorAll('[data-db-jump]').forEach(btn => {
            btn.addEventListener('click', () => openChart(btn.getAttribute('data-db-jump')));
        });
        body.querySelectorAll('[data-db-open-imap]').forEach(btn => {
            btn.addEventListener('click', () => {
                if (typeof window.openMarketImap === 'function') window.openMarketImap();
            });
        });
    }

    /* ─────────────────────────── 3) MOST UNUSUAL ACTIVITY TAPE ─────────────────────────── */
    async function loadMostActive() {
        if (state.loadingMost) return;
        state.loadingMost = true;
        try {
            const res = await fetch('/api/market/most-active', { cache: 'no-store' });
            const json = await res.json();
            if (res.ok && json.success && json.mostActive) {
                state.most = json.mostActive;
                renderMostActive();
            }
        } catch (_) {
            // Keep existing state
        } finally {
            state.loadingMost = false;
        }
    }

    function renderMostActive() {
        const m = state.most;
        const body = document.getElementById('db-most-body');
        if (!m || !body) return;

        const list = m.tabs?.[state.mostTab] || [];
        if (!list.length) {
            body.innerHTML = `<div class="db-empty-state">No qualifying stocks in this category right now.</div>`;
            return;
        }

        body.innerHTML = list.map(r => {
            let tagCls = 'db-most-tag';
            if (state.mostTab === 'rvol' || state.mostTab === 'breakouts') tagCls += ' is-rvol';
            else if (state.mostTab === 'gaps') tagCls += (r.gapPct || 0) >= 0 ? ' is-up' : ' is-dn';
            else tagCls += r.changePct >= 0 ? ' is-up' : ' is-dn';

            const subMeta = r.turnoverCr >= 100
                ? `₹${Math.round(r.turnoverCr).toLocaleString('en-IN')} Cr`
                : `₹${r.turnoverCr.toFixed(1)} Cr`;

            return `
                <div class="db-most-row" data-most-sym="${esc(r.ticker)}" title="${esc(r.name)} · Open in MomentumCharts">
                    <div class="db-most-left">
                        <div class="db-most-sym-line">
                            <span class="db-most-sym" data-tax-symbol="${esc(r.ticker)}">${esc(r.ticker)}</span>
                            <span class="db-most-sec">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(r.ticker, { fallbackSector: r.sector }) : esc(r.sector)}</span>
                        </div>
                        <span class="db-most-meta">Val ${subMeta}${r.rvol != null && state.mostTab !== 'rvol' ? ` · ${r.rvol.toFixed(1)}x` : ''}</span>
                    </div>
                    <div class="db-most-price">
                        <span>${fmtPrice(r.close)}</span>
                        <small class="${toneCls(r.changePct)}">${fmtPct(r.changePct, 1)}</small>
                    </div>
                    <span class="${tagCls}">${esc(r.tag)}</span>
                    <button type="button" class="db-most-wl-btn" data-most-wl="${esc(r.ticker)}" title="Add ${esc(r.ticker)} to Watchlist">+</button>
                </div>
            `;
        }).join('');

        body.querySelectorAll('[data-most-sym]').forEach(row => {
            row.addEventListener('click', () => openChart(row.getAttribute('data-most-sym')));
        });
        body.querySelectorAll('[data-most-wl]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const sym = btn.getAttribute('data-most-wl');
                if (typeof window.addToWatchlist === 'function') window.addToWatchlist(sym, e);
            });
        });
    }

    function loadAll(force = false) {
        if (!force && Date.now() - state.lastLoadTs < 20_000 && state.flow && state.imap && state.most) {
            drawFlowChart();
            return;
        }
        state.lastLoadTs = Date.now();
        loadFlow(force);
        loadImapMini();
        loadMostActive();
    }

    function bindEvents() {
        document.getElementById('db-flow-refresh-btn')?.addEventListener('click', () => loadFlow(true));
        document.getElementById('dc-refresh-all-btn')?.addEventListener('click', () => loadAll(true));

        document.getElementById('db-open-full-imap-btn')?.addEventListener('click', () => {
            if (typeof window.openMarketImap === 'function') {
                window.openMarketImap();
            }
        });

        document.querySelectorAll('[data-most-tab]').forEach(btn => {
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-most-tab');
                if (!tab) return;
                state.mostTab = tab;
                document.querySelectorAll('[data-most-tab]').forEach(b => {
                    b.classList.toggle('active', b.getAttribute('data-most-tab') === tab);
                });
                renderMostActive();
            });
        });

        const canvas = document.getElementById('db-flow-canvas');
        if (canvas) {
            canvas.addEventListener('mousemove', (e) => {
                const days = state.flow?.days;
                if (!days?.length) return;
                const rect = canvas.getBoundingClientRect();
                const padL = 52, padR = 54;
                const plotW = Math.max(20, rect.width - padL - padR);
                const relX = e.clientX - rect.left - padL;
                const idx = Math.max(0, Math.min(days.length - 1, Math.floor((relX / plotW) * days.length)));
                if (idx !== state.flowHoverIdx) {
                    state.flowHoverIdx = idx;
                    drawFlowChart();
                }
                updateFlowTooltip(e.clientX - rect.left, e.clientY - rect.top, rect.width);
            });
            canvas.addEventListener('mouseleave', () => {
                state.flowHoverIdx = null;
                drawFlowChart();
                const tt = document.getElementById('db-flow-tooltip');
                if (tt) tt.hidden = true;
            });
        }

        window.addEventListener('resize', () => {
            if (!state.flow) return;
            if (state.rafResize) cancelAnimationFrame(state.rafResize);
            state.rafResize = requestAnimationFrame(() => drawFlowChart());
        });

        // Redraw 10D FLOW chart immediately on theme switch across all 5 themes
        if (typeof MutationObserver !== 'undefined') {
            const obs = new MutationObserver(() => {
                if (state.flow && isDashboardActive()) {
                    requestAnimationFrame(() => drawFlowChart());
                }
            });
            obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-astryx-theme', 'data-theme'] });
            if (document.body) {
                obs.observe(document.body, { attributes: true, attributeFilter: ['data-astryx-theme', 'data-theme'] });
            }
        }

        // Refresh when switching back to Dashboard workspace tab or activating #view-dashboard
        document.querySelectorAll('.workspace-tab[data-view="dashboard"]').forEach(tab => {
            tab.addEventListener('click', () => {
                setTimeout(() => {
                    if (isDashboardActive()) loadAll(false);
                }, 120);
            });
        });

        const viewEl = document.getElementById('view-dashboard');
        if (viewEl && typeof MutationObserver !== 'undefined') {
            let wasActive = viewEl.classList.contains('active');
            const visObs = new MutationObserver(() => {
                const nowActive = viewEl.classList.contains('active');
                if (nowActive && !wasActive) {
                    setTimeout(() => loadAll(false), 60);
                }
                wasActive = nowActive;
            });
            visObs.observe(viewEl, { attributes: true, attributeFilter: ['class'] });
        }
    }

    function init() {
        if (!document.getElementById('db-flow-card')) return;
        bindEvents();
        if (isDashboardActive()) {
            loadAll(false);
        }
    }

    window.dashboardBloomberg = { loadAll, loadFlow, loadImapMini, loadMostActive };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
