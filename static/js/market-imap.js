/* Standalone Fullscreen-Safe IMAP Index Attribution & Sector Breadth Matrix Drawer */
(function () {
    'use strict';

    const COLUMNS = [
        { key: 'sector', label: 'Sector', defaultDir: 'asc' },
        { key: 'stockCount', label: 'Stocks', defaultDir: 'desc' },
        { key: 'weightPct', label: 'Wt%', defaultDir: 'desc' },
        { key: 'weightedChangePct', label: 'Wtd %', defaultDir: 'desc' },
        { key: 'contribBps', label: 'Contrib (bps)', defaultDir: 'desc' },
        { key: 'adRatio', label: 'A/D', defaultDir: 'desc' },
        { key: 'pctAboveSma20', label: '>20D', defaultDir: 'desc' },
        { key: 'pctAboveSma50', label: '>50D', defaultDir: 'desc' },
        { key: 'pctAboveSma200', label: '>200D', defaultDir: 'desc' },
        { key: 'highs52w', label: '52W H/L', defaultDir: 'desc' },
        { key: 'avgRvol', label: 'RVOL', defaultDir: 'desc' }
    ];

    const state = {
        open: false,
        loading: false,
        error: '',
        data: null,
        sortKey: 'contribBps',
        sortDir: 'desc',
        expandedSector: null
    };

    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function fmtSigned(v, d = 2, suffix = '') {
        if (v == null || !isFinite(v)) return '—';
        const n = Number(v);
        return `${n >= 0 ? '+' : ''}${n.toFixed(d)}${suffix}`;
    }

    function toneCls(v) {
        if (v == null || !isFinite(v)) return 'val-muted';
        return v > 0 ? 'val-up' : v < 0 ? 'val-dn' : '';
    }

    function breadthColor(pct) {
        if (pct >= 65) return 'var(--accent-green)';
        if (pct >= 40) return 'var(--accent-primary)';
        return 'var(--accent-red)';
    }

    function getMountTarget() {
        return document.fullscreenElement || document.webkitFullscreenElement || document.body;
    }

    function mountToActiveLayer(el) {
        if (!el) return;
        const target = getMountTarget();
        if (target && el.parentNode !== target) target.appendChild(el);
    }

    function ensureModal() {
        let el = document.getElementById('mc-imap-backdrop');
        if (el) {
            mountToActiveLayer(el);
            return el;
        }

        el = document.createElement('div');
        el.id = 'mc-imap-backdrop';
        el.className = 'mc-imap-backdrop';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.setAttribute('aria-label', 'Index Attribution and Sector Breadth Matrix');
        el.innerHTML = `
            <div class="mc-imap-dialog">
                <div class="mc-rv-hdr">
                    <div class="mc-rv-title-wrap">
                        <span class="mc-rv-sym-badge">IMAP</span>
                        <span class="mc-rv-scope-meta" id="mc-imap-meta">Index Attribution &amp; Sector Breadth Matrix</span>
                    </div>
                    <div class="mc-rv-hdr-right">
                        <button type="button" class="mc-rv-btn" id="mc-imap-refresh-btn">Refresh</button>
                        <button type="button" class="mc-rv-close-btn" id="mc-imap-close-btn" aria-label="Close IMAP">×</button>
                    </div>
                </div>
                <div class="mc-rv-kpi-strip" id="mc-imap-kpi-strip"></div>
                <div class="mc-imap-body" id="mc-imap-body"></div>
            </div>
        `;
        mountToActiveLayer(el);

        el.addEventListener('click', (e) => {
            if (e.target === el) closeImap();
        });
        el.querySelector('#mc-imap-close-btn').addEventListener('click', closeImap);
        el.querySelector('#mc-imap-refresh-btn').addEventListener('click', () => loadImap(true));

        const onFsChange = () => {
            const modalEl = document.getElementById('mc-imap-backdrop');
            if (modalEl) mountToActiveLayer(modalEl);
        };
        document.addEventListener('fullscreenchange', onFsChange);
        document.addEventListener('webkitfullscreenchange', onFsChange);

        return el;
    }

    function openImap() {
        if (typeof window.closeChartRvComp === 'function') window.closeChartRvComp();
        ensureModal();
        state.open = true;
        document.getElementById('mc-imap-backdrop')?.classList.add('open');
        document.getElementById('mc-imap-btn')?.classList.add('active');
        render();
        loadImap(false);
    }

    function closeImap() {
        state.open = false;
        document.getElementById('mc-imap-backdrop')?.classList.remove('open');
        document.getElementById('mc-imap-btn')?.classList.remove('active');
    }

    async function loadImap(force) {
        if (state.loading) return;
        if (state.data && !force && Date.now() - (state.data.updatedAt || 0) < 30_000) {
            render();
            return;
        }
        state.loading = true;
        state.error = '';
        render();
        try {
            const res = await fetch('/api/market/imap-breadth');
            const json = await res.json();
            if (!res.ok || !json.success || !json.imap) {
                state.error = json.error || 'Unable to load sector breadth matrix.';
            } else {
                state.data = json.imap;
            }
        } catch (_) {
            state.error = 'Failed to load IMAP breadth data.';
        } finally {
            state.loading = false;
            render();
        }
    }

    function jumpToStock(ticker) {
        if (!ticker) return;
        closeImap();
        if (typeof window.openMomentumChart === 'function') {
            window.openMomentumChart(ticker);
        }
    }

    function renderDriverChips(list, isPos) {
        if (!Array.isArray(list) || !list.length) return '<span class="mc-rv-note">—</span>';
        return list.map(d => `
            <button type="button" class="mc-imap-chip" data-imap-sym="${escapeHtml(d.ticker)}" title="${escapeHtml(d.name)} · Wt ${d.weightPct.toFixed(2)}% · ${fmtSigned(d.changePct, 2, '%')}">
                <strong>${escapeHtml(d.ticker)}</strong>
                <span class="${isPos ? 'val-up' : 'val-dn'}">${fmtSigned(d.changePct, 1, '%')}</span>
                <span class="${toneCls(d.contribBps)}">${fmtSigned(d.contribBps, 1)}bp</span>
            </button>
        `).join('');
    }

    function renderBreadthBar(pct) {
        const safe = Math.max(0, Math.min(100, Number(pct) || 0));
        return `
            <span class="mc-imap-breadth-cell">
                <span class="mc-imap-mini-bar"><i style="width:${safe}%;background:${breadthColor(safe)};"></i></span>
                <span>${safe}%</span>
            </span>
        `;
    }

    function render() {
        const backdrop = document.getElementById('mc-imap-backdrop');
        if (!backdrop) return;
        const metaEl = backdrop.querySelector('#mc-imap-meta');
        const kpiEl = backdrop.querySelector('#mc-imap-kpi-strip');
        const bodyEl = backdrop.querySelector('#mc-imap-body');

        const d = state.data;
        if (d) {
            const ts = new Date(d.updatedAt || Date.now()).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            metaEl.textContent = `${d.universeCount.toLocaleString('en-IN')} stocks · ${d.sectors.length} sectors · Updated ${ts}`;
            kpiEl.innerHTML = `
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Weighted Move</span>
                    <span class="mc-rv-kpi-val ${d.weightedIndexChangePct >= 0 ? 'is-up' : 'is-dn'}">${fmtSigned(d.weightedIndexChangePct, 2, '%')}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Adv / Dec (Ratio)</span>
                    <span class="mc-rv-kpi-val">${d.advancers} / ${d.decliners} (${d.adRatio.toFixed(2)})</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">% &gt; 20 DMA</span>
                    <span class="mc-rv-kpi-val ${d.pctAboveSma20 >= 55 ? 'is-up' : d.pctAboveSma20 <= 35 ? 'is-dn' : ''}">${d.pctAboveSma20}%</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">% &gt; 50 DMA</span>
                    <span class="mc-rv-kpi-val ${d.pctAboveSma50 >= 55 ? 'is-up' : d.pctAboveSma50 <= 35 ? 'is-dn' : ''}">${d.pctAboveSma50}%</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">% &gt; 200 DMA</span>
                    <span class="mc-rv-kpi-val ${d.pctAboveSma200 >= 55 ? 'is-up' : d.pctAboveSma200 <= 35 ? 'is-dn' : ''}">${d.pctAboveSma200}%</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">52W High / Low</span>
                    <span class="mc-rv-kpi-val"><span class="val-up">${d.highs52w}</span> / <span class="val-dn">${d.lows52w}</span></span>
                </div>
            `;
        } else {
            metaEl.textContent = 'Index Attribution & Sector Breadth Matrix';
            kpiEl.innerHTML = '';
        }

        if (state.loading && !d) {
            bodyEl.innerHTML = `<div class="mc-rv-loading">Computing universe sector breadth and index attribution...</div>`;
            return;
        }
        if (state.error && !d) {
            bodyEl.innerHTML = `<div class="mc-rv-empty">${escapeHtml(state.error)}</div>`;
            return;
        }
        if (!d || !Array.isArray(d.sectors) || !d.sectors.length) {
            bodyEl.innerHTML = `<div class="mc-rv-empty">No sector breadth data available yet.</div>`;
            return;
        }

        const sectors = [...d.sectors];
        const sk = state.sortKey;
        const dir = state.sortDir === 'asc' ? 1 : -1;
        sectors.sort((a, b) => {
            const av = a[sk];
            const bv = b[sk];
            if (typeof av === 'string' || typeof bv === 'string') {
                return String(av || '').localeCompare(String(bv || '')) * dir;
            }
            const an = av != null && isFinite(av) ? Number(av) : -Infinity;
            const bn = bv != null && isFinite(bv) ? Number(bv) : -Infinity;
            return an === bn ? 0 : (an > bn ? 1 : -1) * dir;
        });

        const thead = COLUMNS.map(col => {
            const sorted = state.sortKey === col.key;
            const arrow = sorted ? (state.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
            return `<th class="${sorted ? 'sorted' : ''}" data-imap-sort="${col.key}">${escapeHtml(col.label)}${arrow}</th>`;
        }).join('');

        const rowsHtml = sectors.map(s => {
            const isExp = state.expandedSector === s.sector;
            const mainRow = `
                <tr class="mc-imap-row${isExp ? ' expanded' : ''}" data-imap-sector="${escapeHtml(s.sector)}">
                    <td><span class="mc-imap-caret">${isExp ? '▼' : '▸'}</span><strong>${escapeHtml(s.sector)}</strong></td>
                    <td>${s.stockCount}</td>
                    <td>${s.weightPct.toFixed(1)}%</td>
                    <td class="${toneCls(s.weightedChangePct)}">${fmtSigned(s.weightedChangePct, 2, '%')}</td>
                    <td class="${toneCls(s.contribBps)}" style="font-weight:700;">${fmtSigned(s.contribBps, 1)}</td>
                    <td><span class="val-up">${s.advancers}</span>/<span class="val-dn">${s.decliners}</span></td>
                    <td>${renderBreadthBar(s.pctAboveSma20)}</td>
                    <td>${renderBreadthBar(s.pctAboveSma50)}</td>
                    <td>${renderBreadthBar(s.pctAboveSma200)}</td>
                    <td><span class="val-up">${s.highs52w}</span> / <span class="val-dn">${s.lows52w}</span></td>
                    <td>${s.avgRvol != null ? `${s.avgRvol.toFixed(2)}x` : '—'}</td>
                </tr>
            `;
            if (!isExp) return mainRow;
            return mainRow + `
                <tr class="mc-imap-detail-row">
                    <td colspan="${COLUMNS.length}">
                        <div class="mc-imap-detail-grid">
                            <div>
                                <div class="mc-bb-section-title" style="margin-bottom:5px;"><span>Top Positive Drivers · ${escapeHtml(s.sector)}</span></div>
                                <div class="mc-imap-mover-chips">${renderDriverChips(s.topGainers, true)}</div>
                            </div>
                            <div>
                                <div class="mc-bb-section-title" style="margin-bottom:5px;"><span>Top Negative Draggers · ${escapeHtml(s.sector)}</span></div>
                                <div class="mc-imap-mover-chips">${renderDriverChips(s.topDraggers, false)}</div>
                            </div>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        bodyEl.innerHTML = `
            <div class="mc-imap-movers-grid">
                <div class="mc-bb-panel">
                    <div class="mc-bb-section-title"><span>Top Universe Contributors (bps)</span></div>
                    <div class="mc-imap-mover-chips">${renderDriverChips(d.topContributors, true)}</div>
                </div>
                <div class="mc-bb-panel">
                    <div class="mc-bb-section-title"><span>Top Universe Draggers (bps)</span></div>
                    <div class="mc-imap-mover-chips">${renderDriverChips(d.topDraggers, false)}</div>
                </div>
            </div>
            <div class="mc-imap-table-wrap">
                <table class="mc-imap-table">
                    <thead><tr>${thead}</tr></thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
            <div class="mc-rv-note">Click any sector row to expand its top positive and negative index contributors. Click any stock chip to open its chart.</div>
        `;

        bodyEl.querySelectorAll('[data-imap-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const key = th.getAttribute('data-imap-sort');
                const colDef = COLUMNS.find(c => c.key === key);
                if (state.sortKey === key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
                else {
                    state.sortKey = key;
                    state.sortDir = colDef?.defaultDir || 'desc';
                }
                render();
            });
        });

        bodyEl.querySelectorAll('[data-imap-sector]').forEach(tr => {
            tr.addEventListener('click', () => {
                const sec = tr.getAttribute('data-imap-sector');
                state.expandedSector = state.expandedSector === sec ? null : sec;
                render();
            });
        });

        bodyEl.querySelectorAll('[data-imap-sym]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                jumpToStock(btn.getAttribute('data-imap-sym'));
            });
        });
    }

    function wireTriggers() {
        document.getElementById('mc-imap-btn')?.addEventListener('click', () => {
            if (state.open) closeImap();
            else openImap();
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && state.open) {
                e.preventDefault();
                e.stopPropagation();
                closeImap();
                return;
            }
            const tag = (document.activeElement?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable) return;
            if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'I' || e.key === 'i')) {
                const chartsView = document.getElementById('view-charts');
                if (chartsView && chartsView.classList.contains('active')) {
                    e.preventDefault();
                    if (state.open) closeImap();
                    else openImap();
                }
            }
        });
    }

    window.openMarketImap = openImap;
    window.closeMarketImap = closeImap;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', wireTriggers);
    } else {
        wireTriggers();
    }
})();
