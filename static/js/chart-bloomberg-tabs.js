/* Bloomberg-style SEAS, BETA, GF, and HVOL Tab Renderers for Charts Pro Drawer */
(function () {
    'use strict';

    function escapeHtml(s) {
        return String(s ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function fmtSignedPct(v, d = 1) {
        if (v == null || !isFinite(v)) return '—';
        const n = Number(v);
        return `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
    }

    function fmtNum(v, d = 2) {
        if (v == null || !isFinite(v)) return '—';
        return Number(v).toFixed(d);
    }

    function fmtPrice(v) {
        if (v == null || !isFinite(v)) return '—';
        return `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    function toneCls(v) {
        if (v == null || !isFinite(v)) return 'val-muted';
        return v > 0 ? 'val-up' : v < 0 ? 'val-dn' : '';
    }

    function kpiTone(v) {
        if (v == null || !isFinite(v)) return '';
        return v > 0 ? 'is-up' : v < 0 ? 'is-dn' : '';
    }

    function seasHeatCls(v) {
        if (v == null || !isFinite(v)) return 'mc-seas-cell-empty';
        if (v >= 8) return 'mc-seas-p3';
        if (v >= 3) return 'mc-seas-p2';
        if (v > 0) return 'mc-seas-p1';
        if (v <= -8) return 'mc-seas-n3';
        if (v <= -3) return 'mc-seas-n2';
        if (v < 0) return 'mc-seas-n1';
        return '';
    }

    function cssTokens() {
        const cs = getComputedStyle(document.body || document.documentElement);
        const isLight = (document.body?.getAttribute('data-theme') === 'light'
            || document.documentElement?.getAttribute('data-astryx-theme') === 'daylight');
        return {
            border: cs.getPropertyValue('--border-hairline').trim() || (isLight ? 'rgba(15,23,42,0.16)' : 'rgba(148,163,184,0.22)'),
            textMuted: cs.getPropertyValue('--text-institutional-muted').trim() || (isLight ? '#64748B' : '#94a3b8'),
            textPrimary: cs.getPropertyValue('--text-institutional-primary').trim() || (isLight ? '#0F172A' : '#f1f5f9'),
            accent: cs.getPropertyValue('--accent-primary').trim() || (isLight ? '#2563EB' : '#3BA08C'),
            green: isLight ? '#15803d' : (cs.getPropertyValue('--accent-green').trim() || '#10B981'),
            red: isLight ? '#b91c1c' : (cs.getPropertyValue('--accent-red').trim() || '#EF4444'),
            fontMono: cs.getPropertyValue('--font-mono').trim() || "'IBM Plex Mono', monospace",
            isLight
        };
    }

    function renderKpiStrip(tab, analytics, el) {
        if (!el) return;
        if (!analytics) {
            el.innerHTML = '';
            return;
        }
        if (tab === 'seas') {
            const s = analytics.seas;
            if (!s) { el.innerHTML = ''; return; }
            const cur = s.stats?.[s.currentMonthIndex];
            const latestYr = s.matrix?.[0];
            el.innerHTML = `
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">History Span</span>
                    <span class="mc-rv-kpi-val">${s.years?.length || 0} Yrs</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Best Month (Avg)</span>
                    <span class="mc-rv-kpi-val is-up">${s.bestMonth ? `${escapeHtml(s.bestMonth.label)} ${fmtSignedPct(s.bestMonth.avgPct, 1)}` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Worst Month (Avg)</span>
                    <span class="mc-rv-kpi-val is-dn">${s.worstMonth ? `${escapeHtml(s.worstMonth.label)} ${fmtSignedPct(s.worstMonth.avgPct, 1)}` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Current Month (${escapeHtml(cur?.label || '')})</span>
                    <span class="mc-rv-kpi-val ${kpiTone(cur?.avgPct)}">${cur?.avgPct != null ? `${fmtSignedPct(cur.avgPct, 1)} avg` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">${escapeHtml(cur?.label || 'Cur')} Win Rate</span>
                    <span class="mc-rv-kpi-val">${cur?.winRatePct != null ? `${cur.winRatePct}% (${cur.count}y)` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">${latestYr?.year || 'YTD'} Return</span>
                    <span class="mc-rv-kpi-val ${kpiTone(latestYr?.ytdPct)}">${fmtSignedPct(latestYr?.ytdPct, 1)}</span>
                </div>
            `;
            return;
        }
        if (tab === 'beta') {
            const b = analytics.beta;
            if (!b) { el.innerHTML = ''; return; }
            el.innerHTML = `
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">1Y Beta (vs NIFTY)</span>
                    <span class="mc-rv-kpi-val">${fmtNum(b.beta1Y, 2)}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">6M Beta</span>
                    <span class="mc-rv-kpi-val">${fmtNum(b.beta6M, 2)}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Ann. Alpha (1Y)</span>
                    <span class="mc-rv-kpi-val ${kpiTone(b.alphaAnnPct)}">${fmtSignedPct(b.alphaAnnPct, 1)}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">R² vs NIFTY</span>
                    <span class="mc-rv-kpi-val">${b.r2Nifty != null ? `${Math.round(b.r2Nifty * 100)}%` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Upside Capture</span>
                    <span class="mc-rv-kpi-val ${b.upsideCapturePct >= 100 ? 'is-up' : ''}">${b.upsideCapturePct != null ? `${b.upsideCapturePct.toFixed(0)}%` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Downside Capture</span>
                    <span class="mc-rv-kpi-val ${b.downsideCapturePct != null && b.downsideCapturePct <= 95 ? 'is-up' : b.downsideCapturePct > 110 ? 'is-dn' : ''}">${b.downsideCapturePct != null ? `${b.downsideCapturePct.toFixed(0)}%` : '—'}</span>
                </div>
            `;
            return;
        }
        if (tab === 'gf') {
            const v = analytics.valuation;
            if (!v) { el.innerHTML = ''; return; }
            const pctCls = v.pePercentile != null ? (v.pePercentile <= 30 ? 'is-up' : v.pePercentile >= 75 ? 'is-dn' : '') : '';
            el.innerHTML = `
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Current P/E</span>
                    <span class="mc-rv-kpi-val">${v.currentPe != null ? `${v.currentPe.toFixed(1)}x` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Hist. P/E %ile</span>
                    <span class="mc-rv-kpi-val ${pctCls}">${v.pePercentile != null ? `${v.pePercentile}th` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Median P/E</span>
                    <span class="mc-rv-kpi-val">${v.medianPe != null ? `${v.medianPe.toFixed(1)}x` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">P25 – P75 Range</span>
                    <span class="mc-rv-kpi-val">${v.p25Pe != null && v.p75Pe != null ? `${v.p25Pe.toFixed(1)}x – ${v.p75Pe.toFixed(1)}x` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">TTM EPS</span>
                    <span class="mc-rv-kpi-val">${v.currentTtmEps != null ? `₹${v.currentTtmEps.toFixed(2)}` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Valuation Zone</span>
                    <span class="mc-rv-kpi-val ${pctCls}">${escapeHtml(v.zoneLabel || '—')}</span>
                </div>
            `;
            return;
        }
        if (tab === 'hvol') {
            const h = analytics.hvol;
            if (!h) { el.innerHTML = ''; return; }
            const regCls = `mc-hvol-regime-tag mc-hvol-regime-${escapeHtml(h.regime || 'NORMAL')}`;
            el.innerHTML = `
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">HV20 (Ann.)</span>
                    <span class="mc-rv-kpi-val">${h.hv20Pct != null ? `${h.hv20Pct.toFixed(1)}%` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">HV60 / HV252</span>
                    <span class="mc-rv-kpi-val">${h.hv60Pct != null ? `${h.hv60Pct.toFixed(1)}%` : '—'} / ${h.hv252Pct != null ? `${h.hv252Pct.toFixed(1)}%` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">1Y HV %ile / Rank</span>
                    <span class="mc-rv-kpi-val">${h.hvPercentile != null ? `${h.hvPercentile}th` : '—'} / ${h.hvRank != null ? `${h.hvRank}` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">HV20 / HV60 Ratio</span>
                    <span class="mc-rv-kpi-val ${h.compressionRatio != null && h.compressionRatio <= 0.75 ? 'is-up' : ''}">${fmtNum(h.compressionRatio, 2)}x</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">ATR(14) %</span>
                    <span class="mc-rv-kpi-val">${h.atrPct != null ? `${h.atrPct.toFixed(2)}%` : '—'}</span>
                </div>
                <div class="mc-rv-kpi">
                    <span class="mc-rv-kpi-label">Vol Regime</span>
                    <span class="mc-rv-kpi-val"><span class="${regCls}">${escapeHtml(h.regime || 'NORMAL')}</span></span>
                </div>
            `;
        }
    }

    function renderToolbar(tab, analytics, el) {
        if (!el) return;
        const yrSpan = analytics?.seas?.years?.length || 0;
        const descriptions = {
            seas: `Monthly return seasonality matrix (${yrSpan ? `last ${yrSpan} yr${yrSpan === 1 ? '' : 's'}` : 'monthly history'}) · Current month column highlighted`,
            beta: `Realized OLS regression & capture ratios vs ${escapeHtml(analytics?.beta?.benchmark || 'NIFTY 50')} (${analytics?.beta?.windowDays || 0} trading days)`,
            gf: analytics?.valuation?.source === 'screener-ttm'
                ? `Rolling 4Q TTM P/E band constructed from ${analytics.valuation.quartersUsed} quarterly Screener.in EPS filings`
                : 'Historical TTM EPS valuation band (requires ≥ 7 positive EPS quarters)',
            hvol: 'Annualized realized volatility, 1Y percentile regime & ±1σ expected move price bands'
        };
        el.innerHTML = `<span class="mc-rv-note">${descriptions[tab] || ''}</span>`;
    }

    function renderBody(tab, analytics, el) {
        if (!el) return;
        if (!analytics) {
            el.innerHTML = `<div class="mc-rv-empty">No analytics data available.</div>`;
            return;
        }
        if (tab === 'seas') return renderSeas(analytics.seas, el);
        if (tab === 'beta') return renderBeta(analytics.beta, analytics.symbol, el);
        if (tab === 'gf') return renderGf(analytics.valuation, el);
        if (tab === 'hvol') return renderHvol(analytics.hvol, el);
    }

    function renderSeas(s, el) {
        if (!s || !Array.isArray(s.matrix) || s.matrix.length === 0) {
            el.innerHTML = `<div class="mc-rv-empty">Not enough monthly history to build seasonality matrix.</div>`;
            return;
        }
        const curM = s.currentMonthIndex;
        const headCells = s.monthLabels.map((lbl, idx) =>
            `<th class="${idx === curM ? 'is-cur-month' : ''}">${escapeHtml(lbl)}</th>`
        ).join('');

        const bodyRows = s.matrix.map(row => {
            const cells = row.months.map((v, idx) => {
                const curCls = idx === curM ? ' is-cur-month' : '';
                if (v == null || !isFinite(v)) {
                    return `<td class="mc-seas-cell-empty${curCls}">—</td>`;
                }
                const title = `${s.monthLabels[idx]} ${row.year}: ${fmtSignedPct(v, 2)}`;
                return `<td class="${seasHeatCls(v)}${curCls}" title="${escapeHtml(title)}">${v > 0 ? '+' : ''}${v.toFixed(1)}%</td>`;
            }).join('');
            return `
                <tr>
                    <td class="mc-seas-yr">${row.year}</td>
                    ${cells}
                    <td class="mc-seas-ytd ${seasHeatCls(row.ytdPct)}">${row.ytdPct != null ? fmtSignedPct(row.ytdPct, 1) : '—'}</td>
                </tr>
            `;
        }).join('');

        const avgRow = s.stats.map((st, idx) => {
            const curCls = idx === curM ? ' is-cur-month' : '';
            const title = st.count ? `${st.label}: Best ${fmtSignedPct(st.bestPct, 1)} / Worst ${fmtSignedPct(st.worstPct, 1)} (${st.count} yrs)` : '';
            return `<td class="${toneCls(st.avgPct)}${curCls}" title="${escapeHtml(title)}">${st.avgPct != null ? fmtSignedPct(st.avgPct, 1) : '—'}</td>`;
        }).join('');

        const medRow = s.stats.map((st, idx) => {
            const curCls = idx === curM ? ' is-cur-month' : '';
            return `<td class="${toneCls(st.medianPct)}${curCls}">${st.medianPct != null ? fmtSignedPct(st.medianPct, 1) : '—'}</td>`;
        }).join('');

        const winRow = s.stats.map((st, idx) => {
            const curCls = idx === curM ? ' is-cur-month' : '';
            const cls = st.winRatePct != null ? (st.winRatePct >= 65 ? 'val-up' : st.winRatePct <= 35 ? 'val-dn' : '') : 'val-muted';
            return `<td class="${cls}${curCls}">${st.winRatePct != null ? `${st.winRatePct}%` : '—'}</td>`;
        }).join('');

        const ytdVals = s.matrix.map(r => r.ytdPct).filter(v => v != null && isFinite(v));
        const ytdAvg = ytdVals.length ? ytdVals.reduce((a, b) => a + b, 0) / ytdVals.length : null;
        const ytdSorted = [...ytdVals].sort((a, b) => a - b);
        const ytdMed = ytdSorted.length
            ? (ytdSorted.length % 2 === 1 ? ytdSorted[Math.floor(ytdSorted.length / 2)] : (ytdSorted[ytdSorted.length / 2 - 1] + ytdSorted[ytdSorted.length / 2]) / 2)
            : null;
        const ytdWin = ytdVals.length ? Math.round((ytdVals.filter(v => v > 0).length / ytdVals.length) * 100) : null;

        el.innerHTML = `
            <div class="mc-bb-wrap">
                <div class="mc-seas-scroll">
                    <table class="mc-seas-table">
                        <thead>
                            <tr>
                                <th class="mc-seas-yr">Year</th>
                                ${headCells}
                                <th>Full Yr</th>
                            </tr>
                        </thead>
                        <tbody>${bodyRows}</tbody>
                        <tfoot>
                            <tr><td class="mc-seas-yr">Avg %</td>${avgRow}<td class="${toneCls(ytdAvg)}">${ytdAvg != null ? fmtSignedPct(ytdAvg, 1) : '—'}</td></tr>
                            <tr><td class="mc-seas-yr">Median %</td>${medRow}<td class="${toneCls(ytdMed)}">${ytdMed != null ? fmtSignedPct(ytdMed, 1) : '—'}</td></tr>
                            <tr><td class="mc-seas-yr">Win Rate</td>${winRow}<td class="${ytdWin != null ? (ytdWin >= 65 ? 'val-up' : ytdWin <= 35 ? 'val-dn' : '') : 'val-muted'}">${ytdWin != null ? `${ytdWin}%` : '—'}</td></tr>
                        </tfoot>
                    </table>
                </div>
                <div class="mc-seas-legend">
                    <span>Hover any summary cell for best/worst historical outcome across the sample window.</span>
                    <span class="mc-seas-swatches">
                        <span>&lt;-8%</span>
                        <i class="mc-seas-n3"></i><i class="mc-seas-n2"></i><i class="mc-seas-n1"></i>
                        <i class="mc-seas-p1"></i><i class="mc-seas-p2"></i><i class="mc-seas-p3"></i>
                        <span>&gt;+8%</span>
                    </span>
                </div>
            </div>
        `;
    }

    function renderBeta(b, sym, el) {
        if (!b || !Array.isArray(b.scatterPoints) || b.scatterPoints.length < 15) {
            el.innerHTML = `<div class="mc-rv-empty">Not enough overlapping trading sessions with NIFTY 50 to compute Beta.</div>`;
            return;
        }
        const macroCards = (b.macro || []).map(m => `
            <div class="mc-macro-card">
                <div class="mc-macro-head">
                    <span class="mc-macro-name">${escapeHtml(m.label)}</span>
                    <span class="mc-macro-1m ${toneCls(m.asset1MChangePct)}">${m.asset1MChangePct != null ? `1M ${fmtSignedPct(m.asset1MChangePct, 1)}` : '—'}</span>
                </div>
                <div class="mc-macro-metrics">
                    <div class="mc-macro-m"><span>Beta</span><span>${fmtNum(m.beta, 2)}</span></div>
                    <div class="mc-macro-m"><span>Corr</span><span class="${toneCls(m.corr)}">${fmtNum(m.corr, 2)}</span></div>
                    <div class="mc-macro-m"><span>R²</span><span>${m.r2 != null ? `${Math.round(m.r2 * 100)}%` : '—'}</span></div>
                </div>
            </div>
        `).join('');

        const upW = Math.min(100, Math.max(0, ((b.upsideCapturePct || 0) / 180) * 100));
        const dnW = Math.min(100, Math.max(0, ((b.downsideCapturePct || 0) / 180) * 100));

        el.innerHTML = `
            <div class="mc-bb-wrap">
                <div class="mc-beta-grid">
                    <div class="mc-bb-panel">
                        <div class="mc-bb-section-title" style="margin-bottom:8px;">
                            <span>${escapeHtml(sym)} vs ${escapeHtml(b.benchmark)} Daily Return Scatter</span>
                            <span>Slope β = ${fmtNum(b.beta1Y, 2)} · r = ${fmtNum(b.corrNifty, 2)}</span>
                        </div>
                        <div class="mc-bb-canvas-box">
                            <canvas id="mc-beta-canvas"></canvas>
                        </div>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:10px;">
                        <div class="mc-bb-panel">
                            <div class="mc-bb-section-title" style="margin-bottom:8px;">
                                <span>Macro Factor Sensitivity (1Y)</span>
                                <span>Daily Returns</span>
                            </div>
                            <div class="mc-macro-list">${macroCards}</div>
                        </div>
                        <div class="mc-bb-panel">
                            <div class="mc-bb-section-title">
                                <span>Capture Ratios (1Y)</span>
                                <span>${b.upDaysCount}↑ / ${b.downDaysCount}↓ days</span>
                            </div>
                            <div class="mc-capture-bars">
                                <div class="mc-cap-card">
                                    <div class="mc-cap-row"><span>Upside</span><span class="val-up">${b.upsideCapturePct != null ? `${b.upsideCapturePct.toFixed(0)}%` : '—'}</span></div>
                                    <div class="mc-meter-track"><div class="mc-meter-fill" style="width:${upW}%;background:var(--accent-green);"></div></div>
                                </div>
                                <div class="mc-cap-card">
                                    <div class="mc-cap-row"><span>Downside</span><span class="${b.downsideCapturePct == null ? 'val-muted' : b.downsideCapturePct > 105 ? 'val-dn' : 'val-up'}">${b.downsideCapturePct != null ? `${b.downsideCapturePct.toFixed(0)}%` : '—'}</span></div>
                                    <div class="mc-meter-track"><div class="mc-meter-fill" style="width:${dnW}%;background:${b.downsideCapturePct != null && b.downsideCapturePct > 105 ? 'var(--accent-red)' : 'var(--accent-primary)'};"></div></div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        drawBetaCanvas(b);
    }

    function drawBetaCanvas(b) {
        const canvas = document.getElementById('mc-beta-canvas');
        if (!canvas || !b?.scatterPoints?.length) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const c = cssTokens();
        const w = rect.width;
        const h = rect.height;
        const padL = 44, padR = 16, padT = 14, padB = 26;
        const plotW = w - padL - padR;
        const plotH = h - padT - padB;

        const pts = b.scatterPoints;
        const maxAbsX = Math.max(2, ...pts.map(p => Math.abs(p.mktPct))) * 1.1;
        const maxAbsY = Math.max(4, ...pts.map(p => Math.abs(p.stkPct))) * 1.1;

        const xOf = (v) => padL + ((v + maxAbsX) / (2 * maxAbsX)) * plotW;
        const yOf = (v) => padT + ((maxAbsY - v) / (2 * maxAbsY)) * plotH;

        ctx.clearRect(0, 0, w, h);

        // Zero axes
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, yOf(0)); ctx.lineTo(w - padR, yOf(0));
        ctx.moveTo(xOf(0), padT); ctx.lineTo(xOf(0), h - padB);
        ctx.stroke();

        // Scatter dots
        for (const p of pts) {
            ctx.fillStyle = p.stkPct >= 0 ? 'rgba(16, 185, 129, 0.58)' : 'rgba(239, 68, 68, 0.58)';
            ctx.beginPath();
            ctx.arc(xOf(p.mktPct), yOf(p.stkPct), 2.8, 0, Math.PI * 2);
            ctx.fill();
        }

        // Regression line
        if (b.beta1Y != null && isFinite(b.beta1Y)) {
            const alphaDaily = (b.alphaAnnPct || 0) / 252;
            const x1 = -maxAbsX * 0.92;
            const y1 = b.beta1Y * x1 + alphaDaily;
            const x2 = maxAbsX * 0.92;
            const y2 = b.beta1Y * x2 + alphaDaily;
            ctx.strokeStyle = c.accent;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(xOf(x1), yOf(y1));
            ctx.lineTo(xOf(x2), yOf(y2));
            ctx.stroke();
        }

        // Labels
        ctx.fillStyle = c.textMuted;
        ctx.font = `10px ${c.fontMono}`;
        ctx.textAlign = 'center';
        ctx.fillText(`-${maxAbsX.toFixed(1)}%`, padL + 18, h - 8);
        ctx.fillText('NIFTY 50 Daily %', padL + plotW / 2, h - 8);
        ctx.fillText(`+${maxAbsX.toFixed(1)}%`, w - padR - 18, h - 8);

        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(`+${maxAbsY.toFixed(0)}%`, padL - 6, padT + 4);
        ctx.fillText('0%', padL - 6, yOf(0));
        ctx.fillText(`-${maxAbsY.toFixed(0)}%`, padL - 6, h - padB - 4);
    }

    function renderGf(v, el) {
        if (!v || v.source === 'unavailable') {
            el.innerHTML = `<div class="mc-rv-empty">P/E valuation data is unavailable for this symbol.</div>`;
            return;
        }
        if (v.source !== 'screener-ttm' || !Array.isArray(v.series) || v.series.length < 12) {
            el.innerHTML = `
                <div class="mc-bb-wrap">
                    <div class="mc-bb-panel" style="text-align:center;padding:28px 16px;">
                        <div style="font-size:14px;font-weight:700;margin-bottom:6px;">Current P/E: ${v.currentPe != null ? `${v.currentPe.toFixed(1)}x` : '—'}</div>
                        <div class="mc-rv-note">Historical P/E percentile bands require at least 7 positive quarterly EPS filings from Screener.in (${v.quartersUsed || 0} available).</div>
                    </div>
                </div>
            `;
            return;
        }

        const eps = v.currentTtmEps;
        const pctDiff = (target) => (target && v.currentPrice ? ((target - v.currentPrice) / v.currentPrice) * 100 : null);
        const dP25 = pctDiff(v.impliedPriceP25);
        const dMed = pctDiff(v.impliedPriceMedian);
        const dP75 = pctDiff(v.impliedPriceP75);

        el.innerHTML = `
            <div class="mc-bb-wrap">
                <div class="mc-bb-panel">
                    <div class="mc-bb-section-title" style="margin-bottom:8px;">
                        <span>Historical P/E Percentile Position</span>
                        <span>${v.pePercentile}th percentile · ${escapeHtml(v.zoneLabel)}</span>
                    </div>
                    <div class="mc-gf-pctbar-wrap">
                        <div class="mc-gf-pctbar">
                            <div class="mc-gf-pct-marker" style="left:${Math.max(2, Math.min(98, v.pePercentile))}%;"></div>
                        </div>
                        <div class="mc-gf-pct-labels">
                            <span>Min ${v.minPe?.toFixed(1)}x</span>
                            <span>P25 ${v.p25Pe?.toFixed(1)}x</span>
                            <span>Med ${v.medianPe?.toFixed(1)}x</span>
                            <span>P75 ${v.p75Pe?.toFixed(1)}x</span>
                            <span>Max ${v.maxPe?.toFixed(1)}x</span>
                        </div>
                    </div>
                </div>

                <div class="mc-bb-panel">
                    <div class="mc-bb-section-title" style="margin-bottom:8px;">
                        <span>Rolling TTM P/E Ratio History</span>
                        <span>Solid = P/E · Dashed = P25 / Median / P75</span>
                    </div>
                    <div class="mc-bb-canvas-box">
                        <canvas id="mc-gf-canvas"></canvas>
                    </div>
                </div>

                <div class="mc-gf-implied-grid">
                    <div class="mc-gf-implied-card">
                        <span>Current Price</span>
                        <strong>${fmtPrice(v.currentPrice)}</strong>
                        <small class="val-muted">TTM EPS ₹${eps?.toFixed(2)}</small>
                    </div>
                    <div class="mc-gf-implied-card">
                        <span>Implied @ P25 (${v.p25Pe?.toFixed(1)}x)</span>
                        <strong>${fmtPrice(v.impliedPriceP25)}</strong>
                        <small class="${toneCls(dP25)}">${fmtSignedPct(dP25, 1)} vs CMP</small>
                    </div>
                    <div class="mc-gf-implied-card">
                        <span>Implied @ Median (${v.medianPe?.toFixed(1)}x)</span>
                        <strong>${fmtPrice(v.impliedPriceMedian)}</strong>
                        <small class="${toneCls(dMed)}">${fmtSignedPct(dMed, 1)} vs CMP</small>
                    </div>
                    <div class="mc-gf-implied-card">
                        <span>Implied @ P75 (${v.p75Pe?.toFixed(1)}x)</span>
                        <strong>${fmtPrice(v.impliedPriceP75)}</strong>
                        <small class="${toneCls(dP75)}">${fmtSignedPct(dP75, 1)} vs CMP</small>
                    </div>
                </div>
            </div>
        `;
        drawGfCanvas(v);
    }

    function drawGfCanvas(v) {
        const canvas = document.getElementById('mc-gf-canvas');
        if (!canvas || !v?.series?.length) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const c = cssTokens();
        const w = rect.width, h = rect.height;
        const padL = 14, padR = 54, padT = 14, padB = 24;
        const plotW = w - padL - padR, plotH = h - padT - padB;

        const pts = v.series;
        let minP = Math.min(...pts.map(p => p.pe), v.p25Pe || Infinity);
        let maxP = Math.max(...pts.map(p => p.pe), v.p75Pe || -Infinity);
        if (!isFinite(minP) || !isFinite(maxP) || maxP <= minP) { minP = 0; maxP = 50; }
        const span = maxP - minP;
        minP = Math.max(0, minP - span * 0.08);
        maxP = maxP + span * 0.08;

        const xOf = (i) => padL + (pts.length > 1 ? (i / (pts.length - 1)) * plotW : plotW / 2);
        const yOf = (val) => padT + ((maxP - val) / (maxP - minP)) * plotH;

        ctx.clearRect(0, 0, w, h);

        // Shaded P25–P75 fair band
        if (v.p25Pe != null && v.p75Pe != null) {
            const yTop = yOf(v.p75Pe);
            const yBot = yOf(v.p25Pe);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
            ctx.fillRect(padL, yTop, plotW, Math.max(1, yBot - yTop));
        }

        // Band lines
        const drawHLine = (val, color, label) => {
            if (val == null) return;
            const y = yOf(val);
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(padL, y); ctx.lineTo(w - padR, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = color;
            ctx.font = `10px ${c.fontMono}`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(`${label} ${val.toFixed(0)}x`, w - padR + 5, y);
        };

        drawHLine(v.p75Pe, c.red, '75%');
        drawHLine(v.medianPe, c.textMuted, 'Med');
        drawHLine(v.p25Pe, c.green, '25%');

        // Historical P/E curve
        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        pts.forEach((p, idx) => {
            const x = xOf(idx), y = yOf(p.pe);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // Last dot
        const last = pts[pts.length - 1];
        ctx.fillStyle = c.accent;
        ctx.beginPath();
        ctx.arc(xOf(pts.length - 1), yOf(last.pe), 3.5, 0, Math.PI * 2);
        ctx.fill();

        // X date ticks
        ctx.fillStyle = c.textMuted;
        ctx.font = `10px ${c.fontMono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const step = Math.max(1, Math.floor((pts.length - 1) / 4));
        for (let i = 0; i < pts.length; i += step) {
            ctx.fillText(String(pts[i].date || '').slice(0, 7), xOf(i), h - padB + 6);
        }
    }

    function renderHvol(h, el) {
        if (!h || !Array.isArray(h.series) || h.series.length < 10) {
            el.innerHTML = `<div class="mc-rv-empty">Not enough price history to compute realized volatility.</div>`;
            return;
        }
        const emRows = (h.expectedMoves || []).map(em => `
            <tr>
                <td>${escapeHtml(em.horizonLabel)}</td>
                <td>±${em.sigmaPct.toFixed(1)}%</td>
                <td class="val-dn">${fmtPrice(em.lowPrice)}</td>
                <td>
                    <div class="mc-em-bar" title="CMP ${fmtPrice(h.currentPrice)} centered within ±1σ band">
                        <span class="mc-em-dot"></span>
                    </div>
                </td>
                <td class="val-up">${fmtPrice(em.highPrice)}</td>
            </tr>
        `).join('');

        el.innerHTML = `
            <div class="mc-bb-wrap">
                <div class="mc-hvol-grid">
                    <div class="mc-bb-panel">
                        <div class="mc-bb-section-title" style="margin-bottom:8px;">
                            <span>HV20 vs HV60 Trend (180D)</span>
                            <span>1Y Range: ${h.hvMin1Y != null ? `${h.hvMin1Y.toFixed(1)}%` : '—'} – ${h.hvMax1Y != null ? `${h.hvMax1Y.toFixed(1)}%` : '—'}</span>
                        </div>
                        <div class="mc-bb-canvas-box">
                            <canvas id="mc-hvol-canvas"></canvas>
                        </div>
                    </div>
                    <div class="mc-bb-panel">
                        <div class="mc-bb-section-title" style="margin-bottom:8px;">
                            <span>±1σ Expected Move Bands</span>
                            <span>CMP ${fmtPrice(h.currentPrice)}</span>
                        </div>
                        <table class="mc-em-table">
                            <thead>
                                <tr>
                                    <th>Horizon</th>
                                    <th>±1σ %</th>
                                    <th>Lower</th>
                                    <th style="text-align:center;">Band</th>
                                    <th>Upper</th>
                                </tr>
                            </thead>
                            <tbody>${emRows || '<tr><td colspan="5" style="text-align:center;" class="val-muted">Insufficient vol data</td></tr>'}</tbody>
                        </table>
                        <div class="mc-rv-note" style="margin-top:10px;line-height:1.45;">
                            Blended active volatility weights HV20 (60%) + HV60 (40%). Readings with HV20/HV60 &le; 0.72 signal tight volatility compression (breakout watch).
                        </div>
                    </div>
                </div>
            </div>
        `;
        drawHvolCanvas(h);
    }

    function drawHvolCanvas(h) {
        const canvas = document.getElementById('mc-hvol-canvas');
        if (!canvas || !h?.series?.length) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 20) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const c = cssTokens();
        const w = rect.width, hPx = rect.height;
        const padL = 14, padR = 46, padT = 14, padB = 24;
        const plotW = w - padL - padR, plotH = hPx - padT - padB;

        const pts = h.series;
        let minV = Infinity, maxV = -Infinity;
        for (const p of pts) {
            if (p.hv20 < minV) minV = p.hv20;
            if (p.hv20 > maxV) maxV = p.hv20;
            if (p.hv60 != null) {
                if (p.hv60 < minV) minV = p.hv60;
                if (p.hv60 > maxV) maxV = p.hv60;
            }
        }
        const span = Math.max(4, maxV - minV);
        minV = Math.max(0, minV - span * 0.12);
        maxV = maxV + span * 0.12;

        const xOf = (i) => padL + (pts.length > 1 ? (i / (pts.length - 1)) * plotW : plotW / 2);
        const yOf = (val) => padT + ((maxV - val) / (maxV - minV)) * plotH;

        ctx.clearRect(0, 0, w, hPx);

        // Horizontal grid
        ctx.font = `10px ${c.fontMono}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (let t = 0; t <= 4; t++) {
            const val = minV + ((maxV - minV) * t) / 4;
            const y = yOf(val);
            ctx.strokeStyle = c.border;
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(padL, y); ctx.lineTo(w - padR, y);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = c.textMuted;
            ctx.fillText(`${val.toFixed(0)}%`, w - padR + 5, y);
        }

        // HV60 dashed baseline
        ctx.strokeStyle = c.textMuted;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        let started = false;
        pts.forEach((p, i) => {
            if (p.hv60 == null) return;
            const x = xOf(i), y = yOf(p.hv60);
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.setLineDash([]);

        // HV20 solid curve
        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        pts.forEach((p, i) => {
            const x = xOf(i), y = yOf(p.hv20);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // Dates
        ctx.fillStyle = c.textMuted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const step = Math.max(1, Math.floor((pts.length - 1) / 4));
        for (let i = 0; i < pts.length; i += step) {
            ctx.fillText(String(pts[i].date || '').slice(5), xOf(i), hPx - padB + 6);
        }
    }

    function resize(tab, analytics) {
        if (!analytics) return;
        if (tab === 'beta') drawBetaCanvas(analytics.beta);
        else if (tab === 'gf') drawGfCanvas(analytics.valuation);
        else if (tab === 'hvol') drawHvolCanvas(analytics.hvol);
    }

    window.McBloombergTabs = {
        renderKpiStrip,
        renderToolbar,
        renderBody,
        resize
    };
})();
