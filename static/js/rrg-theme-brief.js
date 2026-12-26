(function () {
  'use strict';

  const QUAD_COLORS = {
    Leading: '#10b981',
    Improving: '#3b82f6',
    Weakening: '#f59e0b',
    Lagging: '#ef4444',
  };

  const state = {
    open: false,
    sector: '',
    benchmark: 'nifty_50',
    timeframe: 'weekly',
    currentQuadrant: 'Improving',
    tab: 'current',
    loading: false,
    loadingStep: '',
    brief: null,
    history: [],
    historyLoading: false,
    error: '',
    mounted: false,
    stepTimer: null,
    requestSeq: 0,
  };

  let backdropEl = null;
  let drawerEl = null;
  let tooltipEl = null;

  function escapeHtml(raw) {
    return String(raw == null ? '' : raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHttpUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
      const parsed = new URL(s);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return parsed.toString();
    } catch {
      return '';
    }
  }

  function fmtSignedPct(val, digits = 1) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '—';
    return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`;
  }

  function fmtNum(val, digits = 1) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '—';
    return n.toFixed(digits);
  }

  function fmtTimestamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function quadClass(q) {
    const v = String(q || '').toLowerCase();
    if (v === 'leading') return 'is-leading';
    if (v === 'weakening') return 'is-weakening';
    if (v === 'lagging') return 'is-lagging';
    return 'is-improving';
  }

  function isSignedIn() {
    return Boolean(window.firebaseUser && window.firebaseUser.uid);
  }

  function ensureMounted() {
    if (state.mounted) return;
    state.mounted = true;

    backdropEl = document.createElement('div');
    backdropEl.className = 'rrg-tb-backdrop';
    backdropEl.setAttribute('aria-hidden', 'true');
    backdropEl.addEventListener('click', closeDrawer);

    drawerEl = document.createElement('aside');
    drawerEl.className = 'rrg-tb-drawer';
    drawerEl.setAttribute('role', 'dialog');
    drawerEl.setAttribute('aria-modal', 'true');
    drawerEl.setAttribute('aria-label', 'Sector Rotation Theme Brief');
    drawerEl.innerHTML = `
      <header class="rrg-tb-header">
        <div class="rrg-tb-title-group">
          <div class="rrg-tb-eyebrow">RRG Rotation Theme Brief</div>
          <h2 class="rrg-tb-title" id="rrg-tb-title">Sector Brief</h2>
          <div class="rrg-tb-meta" id="rrg-tb-meta"></div>
        </div>
        <div class="rrg-tb-header-actions">
          <button type="button" class="rrg-tb-close" id="rrg-tb-close" aria-label="Close Theme Brief">&times;</button>
        </div>
      </header>
      <nav class="rrg-tb-toolbar" aria-label="Theme Brief Controls">
        <div class="rrg-tb-tabs" role="tablist">
          <button type="button" role="tab" class="rrg-tb-tab" id="rrg-tb-tab-current" data-tb-tab="current" aria-selected="true">Current Brief</button>
          <button type="button" role="tab" class="rrg-tb-tab" id="rrg-tb-tab-history" data-tb-tab="history" aria-selected="false">History</button>
        </div>
        <div class="rrg-tb-actions">
          <button type="button" class="rrg-tb-btn" id="rrg-tb-copy" hidden>Copy Markdown</button>
          <button type="button" class="rrg-tb-btn rrg-tb-btn-primary" id="rrg-tb-generate">Generate Brief</button>
        </div>
      </nav>
      <div class="rrg-tb-body" id="rrg-tb-body"></div>
    `;

    tooltipEl = document.createElement('div');
    tooltipEl.className = 'rrg-tb-tooltip';

    document.body.appendChild(backdropEl);
    document.body.appendChild(drawerEl);
    document.body.appendChild(tooltipEl);

    drawerEl.querySelector('#rrg-tb-close').addEventListener('click', closeDrawer);
    drawerEl.querySelector('#rrg-tb-generate').addEventListener('click', () => generateBrief(true));
    drawerEl.querySelector('#rrg-tb-copy').addEventListener('click', copyBriefMarkdown);

    drawerEl.addEventListener('click', (e) => {
      const target = e.target;
      const tabBtn = target.closest('[data-tb-tab]');
      if (tabBtn) {
        state.tab = tabBtn.getAttribute('data-tb-tab') || 'current';
        render();
        if (state.tab === 'history') loadHistory();
        return;
      }
      const stockRow = target.closest('[data-tb-symbol]');
      if (stockRow) {
        const sym = stockRow.getAttribute('data-tb-symbol');
        if (sym) openStockChart(sym);
        return;
      }
      const delBtn = target.closest('[data-tb-del-id]');
      if (delBtn) {
        e.stopPropagation();
        const bid = delBtn.getAttribute('data-tb-del-id');
        if (bid) deleteSavedBrief(bid);
        return;
      }
      const histRow = target.closest('[data-tb-hist-id]');
      if (histRow) {
        const bid = histRow.getAttribute('data-tb-hist-id');
        const found = state.history.find((h) => h.briefId === bid);
        if (found) {
          state.brief = found;
          state.tab = 'current';
          render();
        }
        return;
      }
      const retryBtn = target.closest('[data-tb-retry]');
      if (retryBtn) {
        generateBrief(true);
      }
    });

    drawerEl.addEventListener('mousemove', handleChartHover);
    drawerEl.addEventListener('mouseleave', hideTooltip);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.open) {
        closeDrawer();
      }
    });

    window.addEventListener('firebase-auth-changed', () => {
      if (state.open && state.sector) {
        loadHistory();
      }
    });
  }

  function handleChartHover(e) {
    const el = e.target.closest('[data-tb-tip]');
    if (!el || !tooltipEl) {
      hideTooltip();
      return;
    }
    tooltipEl.textContent = el.getAttribute('data-tb-tip') || '';
    tooltipEl.style.display = 'block';
    const rect = tooltipEl.getBoundingClientRect();
    const x = Math.min(window.innerWidth - rect.width - 12, e.clientX + 12);
    const y = Math.max(8, e.clientY - rect.height - 10);
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${y}px`;
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.style.display = 'none';
  }

  function openStockChart(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return;
    if (typeof window.openAstryxInspector === 'function') {
      window.openAstryxInspector(sym, { symbol: sym, ticker: sym, sector: state.sector });
      return;
    }
    if (typeof window.openTradingView === 'function') {
      window.openTradingView(sym);
      return;
    }
    window.location.href = `/charts?symbol=${encodeURIComponent(sym)}`;
  }

  function closeDrawer() {
    state.open = false;
    clearStepTimer();
    hideTooltip();
    if (backdropEl) backdropEl.classList.remove('is-open');
    if (drawerEl) drawerEl.classList.remove('is-open');
  }

  function clearStepTimer() {
    if (state.stepTimer) {
      clearInterval(state.stepTimer);
      state.stepTimer = null;
    }
  }

  function startLoadingSteps() {
    const steps = [
      'Pulling live RRG tail, sector earnings breadth & constituent leaders…',
      'Searching recent policy, commodity, and demand headlines with citations…',
      'Synthesizing sector rotation thesis & scoring conviction…',
    ];
    let idx = 0;
    state.loadingStep = steps[0];
    clearStepTimer();
    state.stepTimer = setInterval(() => {
      idx = Math.min(steps.length - 1, idx + 1);
      state.loadingStep = steps[idx];
      const stepEl = drawerEl?.querySelector('.rrg-tb-loading-step');
      if (stepEl) stepEl.textContent = state.loadingStep;
    }, 5500);
  }

  async function loadHistory() {
    if (!isSignedIn() || typeof window.listSectorThemeBriefs !== 'function') {
      state.history = [];
      state.historyLoading = false;
      render();
      return;
    }
    state.historyLoading = true;
    render();
    try {
      const list = await window.listSectorThemeBriefs(state.sector);
      state.history = Array.isArray(list) ? list : [];
    } catch {
      state.history = [];
    } finally {
      state.historyLoading = false;
      render();
    }
  }

  async function deleteSavedBrief(briefId) {
    if (!isSignedIn() || typeof window.deleteSectorThemeBrief !== 'function') return;
    try {
      await window.deleteSectorThemeBrief(briefId);
      state.history = state.history.filter((h) => h.briefId !== briefId);
      if (state.brief && state.brief.briefId === briefId) {
        state.brief = state.history[0] || null;
      }
      render();
    } catch {
      // Quietly keep list intact if delete failed
    }
  }

  async function generateBrief(force) {
    if (!state.sector || state.loading) return;
    const seq = ++state.requestSeq;
    state.loading = true;
    state.error = '';
    state.tab = 'current';
    startLoadingSteps();
    render();

    try {
      const res = await fetch('/api/rrg/theme-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sector: state.sector,
          benchmark: state.benchmark,
          timeframe: state.timeframe,
          force: Boolean(force),
        }),
      });
      const json = await res.json().catch(() => null);
      if (seq !== state.requestSeq) return;
      if (!res.ok || !json || !json.success || !json.brief) {
        state.error = (json && json.error) || 'Could not generate theme brief right now.';
      } else {
        state.brief = json.brief;
        state.currentQuadrant = json.brief.quadrant || state.currentQuadrant;
        if (isSignedIn() && typeof window.saveSectorThemeBrief === 'function') {
          window.saveSectorThemeBrief(json.brief)
            .then((saved) => {
              if (saved) {
                state.history = [saved, ...state.history.filter((h) => h.briefId !== saved.briefId)].slice(0, 12);
              }
            })
            .catch(() => {});
        }
      }
    } catch {
      if (seq !== state.requestSeq) return;
      state.error = 'Network error while generating theme brief. Please try again.';
    } finally {
      if (seq === state.requestSeq) {
        clearStepTimer();
        state.loading = false;
        render();
      }
    }
  }

  function buildCitationLinks(indices, sources) {
    if (!Array.isArray(indices) || !indices.length || !Array.isArray(sources) || !sources.length) {
      return '';
    }
    return indices
      .map((idx) => {
        const src = sources.find((s) => Number(s.index) === Number(idx));
        const safeUrl = src ? safeHttpUrl(src.url) : '';
        if (!safeUrl) return '';
        return `<a class="rrg-tb-cite" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(src.title || src.domain)}">[${Number(idx)}]</a>`;
      })
      .join('');
  }

  function renderTrailChart(chartSnapshot) {
    const trail = Array.isArray(chartSnapshot?.trail) ? chartSnapshot.trail : [];
    if (trail.length < 2) {
      return `<div class="rrg-tb-chart-empty">Insufficient RRG trail history for this benchmark.</div>`;
    }
    const w = 316;
    const h = 192;
    const pad = { l: 34, r: 16, t: 16, b: 26 };
    const iw = w - pad.l - pad.r;
    const ih = h - pad.t - pad.b;

    const rsVals = trail.map((p) => Number(p.rs)).concat([100]);
    const momVals = trail.map((p) => Number(p.mom)).concat([0]);
    const minRs = Math.min(...rsVals) - 0.8;
    const maxRs = Math.max(...rsVals) + 0.8;
    const minMom = Math.min(...momVals) - 0.8;
    const maxMom = Math.max(...momVals) + 0.8;
    const spanRs = Math.max(2, maxRs - minRs);
    const spanMom = Math.max(2, maxMom - minMom);

    const sx = (v) => pad.l + ((v - minRs) / spanRs) * iw;
    const sy = (v) => pad.t + ih - ((v - minMom) / spanMom) * ih;
    const cx = sx(100);
    const cy = sy(0);

    const polyPoints = trail.map((p) => `${sx(p.rs).toFixed(1)},${sy(p.mom).toFixed(1)}`).join(' ');
    const dots = trail
      .map((p, i) => {
        const isLast = i === trail.length - 1;
        const color = QUAD_COLORS[p.quadrant] || '#3b82f6';
        const tip = `${p.label} · ${p.quadrant} · RS ${Number(p.rs).toFixed(2)} · Mom ${Number(p.mom) >= 0 ? '+' : ''}${Number(p.mom).toFixed(2)}`;
        return `<circle class="rrg-tb-chart-dot" cx="${sx(p.rs).toFixed(1)}" cy="${sy(p.mom).toFixed(1)}" r="${isLast ? 5 : 2.8}" fill="${color}" stroke="${isLast ? '#ffffff' : 'none'}" stroke-width="${isLast ? 1.5 : 0}" data-tb-tip="${escapeHtml(tip)}" />`;
      })
      .join('');

    const last = trail[trail.length - 1];
    const lineColor = QUAD_COLORS[last.quadrant] || '#3b82f6';

    return `
      <svg class="rrg-tb-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Sector RRG Rotation Trail">
        <rect x="${cx}" y="${pad.t}" width="${Math.max(0, pad.l + iw - cx)}" height="${Math.max(0, cy - pad.t)}" fill="rgba(16,185,129,0.08)" />
        <rect x="${pad.l}" y="${pad.t}" width="${Math.max(0, cx - pad.l)}" height="${Math.max(0, cy - pad.t)}" fill="rgba(59,130,246,0.08)" />
        <rect x="${cx}" y="${cy}" width="${Math.max(0, pad.l + iw - cx)}" height="${Math.max(0, pad.t + ih - cy)}" fill="rgba(245,158,11,0.07)" />
        <rect x="${pad.l}" y="${cy}" width="${Math.max(0, cx - pad.l)}" height="${Math.max(0, pad.t + ih - cy)}" fill="rgba(239,68,68,0.07)" />
        <line x1="${cx}" y1="${pad.t}" x2="${cx}" y2="${pad.t + ih}" stroke="rgba(148,163,184,0.35)" stroke-dasharray="3 3" />
        <line x1="${pad.l}" y1="${cy}" x2="${pad.l + iw}" y2="${cy}" stroke="rgba(148,163,184,0.35)" stroke-dasharray="3 3" />
        <text x="${pad.l + iw - 4}" y="${pad.t + 11}" text-anchor="end" font-size="8.5" fill="#10b981" font-weight="600">Leading</text>
        <text x="${pad.l + 4}" y="${pad.t + 11}" text-anchor="start" font-size="8.5" fill="#3b82f6" font-weight="600">Improving</text>
        <text x="${pad.l + iw - 4}" y="${pad.t + ih - 5}" text-anchor="end" font-size="8.5" fill="#f59e0b" font-weight="600">Weakening</text>
        <text x="${pad.l + 4}" y="${pad.t + ih - 5}" text-anchor="start" font-size="8.5" fill="#ef4444" font-weight="600">Lagging</text>
        <polyline fill="none" stroke="${lineColor}" stroke-width="2" stroke-linejoin="round" points="${polyPoints}" />
        ${dots}
        <text x="${pad.l + iw / 2}" y="${h - 6}" text-anchor="middle" font-size="9" fill="#94a3b8">RS-Ratio</text>
        <text x="11" y="${pad.t + ih / 2}" text-anchor="middle" font-size="9" fill="#94a3b8" transform="rotate(-90 11 ${pad.t + ih / 2})">RS-Mom</text>
      </svg>
    `;
  }

  function renderBreadthChart(chartSnapshot) {
    const b = chartSnapshot?.breadth;
    if (!b || (b.salesMedianYoy == null && b.profitMedianYoy == null)) {
      return `<div class="rrg-tb-chart-empty">Quarterly earnings breadth unavailable for this sector.</div>`;
    }
    const items = [
      { label: 'Sales YoY', sec: Number(b.salesMedianYoy ?? 0), mkt: Number(b.marketSalesYoy ?? 0) },
      { label: 'Profit YoY', sec: Number(b.profitMedianYoy ?? 0), mkt: Number(b.marketProfitYoy ?? 0) },
    ];
    const maxAbs = Math.max(15, ...items.flatMap((x) => [Math.abs(x.sec), Math.abs(x.mkt)])) * 1.25;
    const w = 316;
    const h = 192;
    const pad = { l: 38, r: 16, t: 22, b: 44 };
    const iw = w - pad.l - pad.r;
    const ih = h - pad.t - pad.b;
    const zeroY = pad.t + ih * 0.65;
    const posScale = (zeroY - pad.t) / maxAbs;
    const negScale = (pad.t + ih - zeroY) / maxAbs;

    const barGroups = items
      .map((it, idx) => {
        const cx = pad.l + iw * (idx === 0 ? 0.28 : 0.72);
        const bw = 28;
        const drawBar = (val, x, color, lbl) => {
          const barH = Math.max(2, Math.abs(val) * (val >= 0 ? posScale : negScale));
          const y = val >= 0 ? zeroY - barH : zeroY;
          const tip = `${lbl}: ${fmtSignedPct(val, 1)}`;
          return `
            <rect class="rrg-tb-chart-dot" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw}" height="${barH.toFixed(1)}" rx="3" fill="${color}" data-tb-tip="${escapeHtml(tip)}" />
            <text x="${(x + bw / 2).toFixed(1)}" y="${(val >= 0 ? y - 4 : y + barH + 10).toFixed(1)}" text-anchor="middle" font-size="9" fill="#cbd5e1" font-weight="600">${fmtSignedPct(val, 1)}</text>
          `;
        };
        return `
          ${drawBar(it.sec, cx - bw - 3, '#f59e0b', `Sector ${it.label}`)}
          ${drawBar(it.mkt, cx + 3, 'rgba(148,163,184,0.55)', `Market ${it.label}`)}
          <text x="${cx}" y="${h - 22}" text-anchor="middle" font-size="9.5" fill="#94a3b8" font-weight="600">${it.label}</text>
        `;
      })
      .join('');

    const upPct = b.profitUpPct != null ? `${Number(b.profitUpPct).toFixed(0)}% companies growing profit YoY` : '';

    return `
      <svg class="rrg-tb-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Sector Revenue and Profit YoY vs Market Baseline">
        <line x1="${pad.l}" y1="${zeroY.toFixed(1)}" x2="${pad.l + iw}" y2="${zeroY.toFixed(1)}" stroke="rgba(148,163,184,0.4)" />
        ${barGroups}
        <rect x="${pad.l}" y="${h - 12}" width="8" height="8" rx="2" fill="#f59e0b" />
        <text x="${pad.l + 12}" y="${h - 4.5}" font-size="8.5" fill="#94a3b8">Sector Median</text>
        <rect x="${pad.l + 84}" y="${h - 12}" width="8" height="8" rx="2" fill="rgba(148,163,184,0.55)" />
        <text x="${pad.l + 96}" y="${h - 4.5}" font-size="8.5" fill="#94a3b8">NSE Baseline</text>
        ${upPct ? `<text x="${w - 8}" y="12" text-anchor="end" font-size="8.5" fill="#10b981" font-weight="600">${escapeHtml(upPct)}</text>` : ''}
      </svg>
    `;
  }

  function renderScatterChart(chartSnapshot) {
    const pts = Array.isArray(chartSnapshot?.scatter) ? chartSnapshot.scatter : [];
    if (pts.length < 2) {
      return `<div class="rrg-tb-chart-empty">Not enough constituent RS and growth data to plot.</div>`;
    }
    const w = 640;
    const h = 210;
    const pad = { l: 44, r: 24, t: 18, b: 30 };
    const iw = w - pad.l - pad.r;
    const ih = h - pad.t - pad.b;

    const rsMin = Math.max(0, Math.min(...pts.map((p) => Number(p.rs))) - 5);
    const rsMax = Math.min(100, Math.max(...pts.map((p) => Number(p.rs))) + 5);
    const yoyMin = Math.min(-20, Math.min(...pts.map((p) => Number(p.yoy))) - 10);
    const yoyMax = Math.max(30, Math.max(...pts.map((p) => Number(p.yoy))) + 15);
    const rsSpan = Math.max(10, rsMax - rsMin);
    const yoySpan = Math.max(20, yoyMax - yoyMin);

    const sx = (v) => pad.l + ((v - rsMin) / rsSpan) * iw;
    const sy = (v) => pad.t + ih - ((v - yoyMin) / yoySpan) * ih;
    const zeroY = sy(0);
    const midX = sx(50);

    const circles = pts
      .map((p) => {
        const perf = Number(p.perf1m || 0);
        const r = Math.max(4, Math.min(10, 5 + Math.abs(perf) * 0.14));
        const fill = perf >= 0 ? 'rgba(16,185,129,0.78)' : 'rgba(239,68,68,0.72)';
        const tip = `${p.symbol} · RS ${Number(p.rs).toFixed(0)} · YoY ${fmtSignedPct(p.yoy, 1)} · 1M ${fmtSignedPct(perf, 1)}`;
        const showLabel = pts.length <= 14 || Number(p.rs) >= rsMax - 18 || Number(p.yoy) >= yoyMax - 40;
        return `
          <g data-tb-symbol="${escapeHtml(p.symbol)}" style="cursor:pointer">
            <circle class="rrg-tb-chart-dot" cx="${sx(p.rs).toFixed(1)}" cy="${sy(p.yoy).toFixed(1)}" r="${r.toFixed(1)}" fill="${fill}" stroke="rgba(15,23,42,0.5)" stroke-width="0.9" data-tb-tip="${escapeHtml(tip)}" />
            ${showLabel ? `<text x="${sx(p.rs).toFixed(1)}" y="${(sy(p.yoy) - r - 3).toFixed(1)}" text-anchor="middle" font-size="8.5" fill="#94a3b8" font-weight="600">${escapeHtml(p.symbol)}</text>` : ''}
          </g>
        `;
      })
      .join('');

    return `
      <svg class="rrg-tb-chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Constituent RS vs YoY Earnings Growth">
        ${zeroY >= pad.t && zeroY <= pad.t + ih ? `<line x1="${pad.l}" y1="${zeroY.toFixed(1)}" x2="${pad.l + iw}" y2="${zeroY.toFixed(1)}" stroke="rgba(148,163,184,0.32)" stroke-dasharray="3 3" />` : ''}
        ${midX >= pad.l && midX <= pad.l + iw ? `<line x1="${midX.toFixed(1)}" y1="${pad.t}" x2="${midX.toFixed(1)}" y2="${pad.t + ih}" stroke="rgba(148,163,184,0.24)" stroke-dasharray="3 3" />` : ''}
        <line x1="${pad.l}" y1="${pad.t + ih}" x2="${pad.l + iw}" y2="${pad.t + ih}" stroke="rgba(148,163,184,0.25)" />
        <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ih}" stroke="rgba(148,163,184,0.25)" />
        <text x="${pad.l - 6}" y="${pad.t + 6}" text-anchor="end" font-size="8.5" fill="#94a3b8">${yoyMax.toFixed(0)}%</text>
        <text x="${pad.l - 6}" y="${pad.t + ih}" text-anchor="end" font-size="8.5" fill="#94a3b8">${yoyMin.toFixed(0)}%</text>
        <text x="${pad.l}" y="${h - 8}" text-anchor="start" font-size="8.5" fill="#94a3b8">RS ${rsMin.toFixed(0)}</text>
        <text x="${pad.l + iw}" y="${h - 8}" text-anchor="end" font-size="8.5" fill="#94a3b8">RS ${rsMax.toFixed(0)}</text>
        <text x="${pad.l + iw / 2}" y="${h - 8}" text-anchor="middle" font-size="9" fill="#94a3b8">Relative Strength Percentile (Click dot to open chart)</text>
        ${circles}
      </svg>
    `;
  }

  function renderBulletsSection(title, items, sources) {
    if (!Array.isArray(items) || !items.length) return '';
    const rows = items
      .map((item) => {
        const detail = item.detail || item.point || '';
        const cites = buildCitationLinks(item.citationIndices, sources);
        return `
          <li class="rrg-tb-bullet">
            ${item.title || item.impact ? `
              <div class="rrg-tb-bullet-top">
                <span class="rrg-tb-bullet-title">${escapeHtml(item.title || '')}</span>
                ${item.impact ? `<span class="rrg-tb-bullet-impact">${escapeHtml(item.impact)}</span>` : ''}
              </div>
            ` : ''}
            <p class="rrg-tb-bullet-detail">${escapeHtml(detail)}${cites}</p>
          </li>
        `;
      })
      .join('');
    return `
      <section class="rrg-tb-section">
        <h3 class="rrg-tb-section-title">${escapeHtml(title)}</h3>
        <ul class="rrg-tb-bullets">${rows}</ul>
      </section>
    `;
  }

  function renderCurrentView(bodyEl) {
    if (state.loading) {
      bodyEl.innerHTML = `
        <div class="rrg-tb-loading-step">${escapeHtml(state.loadingStep || 'Generating theme brief…')}</div>
        <div class="rrg-tb-skel h-lg"></div>
        <div class="rrg-tb-charts-grid">
          <div class="rrg-tb-skel h-chart"></div>
          <div class="rrg-tb-skel h-chart"></div>
        </div>
        <div class="rrg-tb-skel h-md"></div>
        <div class="rrg-tb-skel h-md"></div>
      `;
      return;
    }

    if (state.error && !state.brief) {
      bodyEl.innerHTML = `
        <div class="rrg-tb-empty">
          <strong>Theme Brief unavailable</strong>
          ${escapeHtml(state.error)}
          <div style="margin-top:12px;">
            <button type="button" class="rrg-tb-btn rrg-tb-btn-primary" data-tb-retry="1">Retry</button>
          </div>
        </div>
      `;
      return;
    }

    if (!state.brief) {
      bodyEl.innerHTML = `
        <div class="rrg-tb-empty">
          <strong>No brief generated yet for ${escapeHtml(state.sector)}</strong>
          Click <em>Generate Brief</em> to pull live RRG rotation history, sector earnings breadth, constituent winners, and cited web catalysts.
          ${!isSignedIn() ? '<div style="margin-top:8px;font-size:0.74rem;">Sign in with Google to save briefs to History across sessions.</div>' : ''}
        </div>
      `;
      return;
    }

    const b = state.brief;
    const sources = Array.isArray(b.sources) ? b.sources : [];
    const winners = Array.isArray(b.constituentWinners) ? b.constituentWinners : [];
    const conv = b.conviction || null;

    const noticeHtml = b.aiStatus && b.aiStatus !== 'ok' && b.aiMessage
      ? `
        <div class="rrg-tb-notice">
          <span>${escapeHtml(b.aiMessage)}</span>
          <button type="button" class="rrg-tb-btn" data-tb-retry="1">Retry</button>
        </div>
      `
      : '';

    const authHintHtml = !isSignedIn()
      ? `<div class="rrg-tb-auth-hint">Sign in with Google to save this brief to your History for later comparison.</div>`
      : '';

    const convScore = conv && conv.convictionScore != null ? `${Number(conv.convictionScore).toFixed(1)} / 4.0` : '—';
    const convGradeClass = conv?.grade === 'High Conviction' ? 'is-high' : conv?.grade === 'Constructive' ? 'is-mid' : conv?.grade === 'Cautious' ? 'is-risk' : 'is-warn';
    const convHtml = conv
      ? `
        <div class="rrg-tb-conviction-strip" aria-label="Rotation Conviction Rating">
          <div class="rrg-tb-conv-item">
            <div class="rrg-tb-conv-label">Conviction</div>
            <div class="rrg-tb-conv-val ${convGradeClass}">${escapeHtml(conv.grade || 'Watch')} · ${convScore}</div>
          </div>
          <div class="rrg-tb-conv-item">
            <div class="rrg-tb-conv-label">Archetype</div>
            <div class="rrg-tb-conv-val">${escapeHtml(conv.themeArchetype || 'Tactical')}</div>
          </div>
          <div class="rrg-tb-conv-item">
            <div class="rrg-tb-conv-label">Tailwind</div>
            <div class="rrg-tb-conv-val is-high">${conv.tailwindStrength != null ? `${Math.round(conv.tailwindStrength * 100)}%` : '—'}</div>
          </div>
          <div class="rrg-tb-conv-item">
            <div class="rrg-tb-conv-label">Reversal Risk</div>
            <div class="rrg-tb-conv-val ${(conv.durabilityRisk ?? 0) >= 0.55 ? 'is-risk' : 'is-warn'}">${conv.durabilityRisk != null ? `${Math.round(conv.durabilityRisk * 100)}%` : '—'}</div>
          </div>
        </div>
      `
      : '';

    const qLabel = b.chartSnapshot?.breadth?.quarterLabel || 'Latest';
    const chartsHtml = `
      <div class="rrg-tb-charts-grid">
        <div class="rrg-tb-chart-card">
          <div class="rrg-tb-chart-head">
            <h3 class="rrg-tb-chart-title">RRG Rotation Trail</h3>
            <span class="rrg-tb-chart-caption">${escapeHtml(b.timeframe || 'weekly')} vs ${escapeHtml((b.benchmark || 'nifty_50').replace(/_/g, ' ').toUpperCase())}</span>
          </div>
          ${renderTrailChart(b.chartSnapshot)}
        </div>
        <div class="rrg-tb-chart-card">
          <div class="rrg-tb-chart-head">
            <h3 class="rrg-tb-chart-title">YoY Growth Breadth</h3>
            <span class="rrg-tb-chart-caption">${escapeHtml(qLabel)} · vs NSE baseline</span>
          </div>
          ${renderBreadthChart(b.chartSnapshot)}
        </div>
        <div class="rrg-tb-chart-card is-wide">
          <div class="rrg-tb-chart-head">
            <h3 class="rrg-tb-chart-title">Constituent RS vs YoY Growth</h3>
            <span class="rrg-tb-chart-caption">Bubble size = 1M return · Click stock for Charts Pro</span>
          </div>
          ${renderScatterChart(b.chartSnapshot)}
        </div>
      </div>
    `;

    const winnersHtml = winners.length
      ? `
        <section class="rrg-tb-section">
          <h3 class="rrg-tb-section-title">Leading Constituent Winners</h3>
          <div class="rrg-tb-table-wrap">
            <table class="rrg-tb-table">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>RS</th>
                  <th>1M</th>
                  <th>Sales YoY</th>
                  <th>PAT YoY</th>
                </tr>
              </thead>
              <tbody>
                ${winners.map((w) => `
                  <tr data-tb-symbol="${escapeHtml(w.symbol)}" title="Open ${escapeHtml(w.symbol)} in Charts Pro">
                    <td>
                      <span class="rrg-tb-sym">${escapeHtml(w.symbol)}</span>
                      <span class="rrg-tb-name">${escapeHtml(w.name)}</span>
                    </td>
                    <td>${fmtNum(w.rsScore, 0)}</td>
                    <td class="${(w.perf1m ?? 0) >= 0 ? 'is-pos' : 'is-neg'}">${fmtSignedPct(w.perf1m, 1)}</td>
                    <td class="${w.salesYoy == null ? 'is-muted' : w.salesYoy >= 0 ? 'is-pos' : 'is-neg'}">${fmtSignedPct(w.salesYoy, 1)}</td>
                    <td class="${w.profitYoy == null ? 'is-muted' : w.profitYoy >= 0 ? 'is-pos' : 'is-neg'}">${fmtSignedPct(w.profitYoy, 1)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      `
      : '';

    const sourcesHtml = sources.length
      ? `
        <section class="rrg-tb-section">
          <h3 class="rrg-tb-section-title">Cited Sources (${sources.length})</h3>
          <div class="rrg-tb-sources">
            ${sources.map((s) => {
              const safeUrl = safeHttpUrl(s.url);
              if (!safeUrl) return '';
              return `
                <a class="rrg-tb-source-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">
                  <span class="rrg-tb-source-idx">[${Number(s.index)}]</span>
                  <span class="rrg-tb-source-title">${escapeHtml(s.title || s.domain)}</span>
                  <span class="rrg-tb-source-domain">${escapeHtml(s.domain)}</span>
                </a>
              `;
            }).join('')}
          </div>
        </section>
      `
      : '';

    const provParts = [
      b.generatedAt ? `Generated ${fmtTimestamp(b.generatedAt)}` : '',
      b.cached ? 'Cached (30m)' : '',
      b.synthesisModel ? `Synthesis: ${b.synthesisModel}` : '',
      b.groundingModel ? `Search: ${b.groundingModel}` : '',
      conv?.model ? `Scoring: ${conv.model}` : '',
    ].filter(Boolean);

    bodyEl.innerHTML = `
      ${noticeHtml}
      ${authHintHtml}
      <section>
        <h3 class="rrg-tb-headline">${escapeHtml(b.headline)}</h3>
        <p class="rrg-tb-thesis">${escapeHtml(b.rotationThesis)}</p>
      </section>
      ${convHtml}
      ${chartsHtml}
      ${renderBulletsSection('Policy & Regulatory Tailwinds', b.policyTailwinds, sources)}
      ${renderBulletsSection('Margin & Commodity Drivers', b.marginCommodityDrivers, sources)}
      ${renderBulletsSection('Demand Trends & Institutional Flow', b.demandTrends, sources)}
      ${winnersHtml}
      ${renderBulletsSection('Key Risks & Invalidations', b.keyRisks, sources)}
      ${sourcesHtml}
      <div class="rrg-tb-provenance">${escapeHtml(provParts.join(' · '))}</div>
    `;
  }

  function renderHistoryView(bodyEl) {
    if (!isSignedIn()) {
      bodyEl.innerHTML = `
        <div class="rrg-tb-empty">
          <strong>Sign in to view saved History</strong>
          Saved sector briefs are stored securely in your account so you can compare how a theme evolves across quadrants.
        </div>
      `;
      return;
    }
    if (state.historyLoading) {
      bodyEl.innerHTML = `
        <div class="rrg-tb-skel h-lg"></div>
        <div class="rrg-tb-skel h-lg"></div>
      `;
      return;
    }
    if (!state.history.length) {
      bodyEl.innerHTML = `
        <div class="rrg-tb-empty">
          <strong>No saved briefs for ${escapeHtml(state.sector)}</strong>
          Generate a brief to archive its quadrant snapshot, charts, and citations here.
        </div>
      `;
      return;
    }
    const rows = state.history
      .map((h) => {
        const diff = h.quadrant && state.currentQuadrant && h.quadrant !== state.currentQuadrant
          ? `${h.quadrant} → ${state.currentQuadrant}`
          : h.quadrant || '';
        const convLabel = h.conviction?.grade ? ` · ${h.conviction.grade}` : '';
        return `
          <div class="rrg-tb-history-row" data-tb-hist-id="${escapeHtml(h.briefId)}">
            <div class="rrg-tb-history-main">
              <div class="rrg-tb-history-headline">${escapeHtml(h.headline || state.sector)}</div>
              <div class="rrg-tb-history-meta">
                ${escapeHtml(fmtTimestamp(h.createdAt || h.generatedAt))} ·
                <span class="rrg-tb-quad-text ${quadClass(h.quadrant)}">${escapeHtml(diff)}</span>${escapeHtml(convLabel)} ·
                ${(h.sources || []).length} sources
              </div>
            </div>
            <button type="button" class="rrg-tb-history-del" data-tb-del-id="${escapeHtml(h.briefId)}" title="Delete saved brief">Delete</button>
          </div>
        `;
      })
      .join('');
    bodyEl.innerHTML = `<div class="rrg-tb-history-list">${rows}</div>`;
  }

  function render() {
    if (!drawerEl) return;
    drawerEl.querySelector('#rrg-tb-title').textContent = state.sector || 'Sector Brief';
    const metaEl = drawerEl.querySelector('#rrg-tb-meta');
    const q = state.brief?.quadrant || state.currentQuadrant || 'Improving';
    const rsText = state.brief?.rsRatio != null ? `RS ${fmtNum(state.brief.rsRatio, 2)}` : '';
    const momText = state.brief?.rsMomentum != null ? `Mom ${Number(state.brief.rsMomentum) >= 0 ? '+' : ''}${fmtNum(state.brief.rsMomentum, 2)}` : '';
    const benchLabel = (state.benchmark || 'nifty_50').replace(/_/g, ' ').toUpperCase();
    const parts = [
      `<span class="rrg-tb-quad-text ${quadClass(q)}">${escapeHtml(q)}</span>`,
      rsText,
      momText,
      `${escapeHtml(state.timeframe)} vs ${escapeHtml(benchLabel)}`,
    ].filter(Boolean);
    metaEl.innerHTML = parts.join(' · ');

    const tabCur = drawerEl.querySelector('#rrg-tb-tab-current');
    const tabHist = drawerEl.querySelector('#rrg-tb-tab-history');
    tabCur.setAttribute('aria-selected', state.tab === 'current' ? 'true' : 'false');
    tabHist.setAttribute('aria-selected', state.tab === 'history' ? 'true' : 'false');
    tabHist.textContent = state.history.length ? `History (${state.history.length})` : 'History';

    const genBtn = drawerEl.querySelector('#rrg-tb-generate');
    genBtn.disabled = state.loading;
    genBtn.textContent = state.loading ? 'Generating…' : state.brief ? 'Refresh Brief' : 'Generate Brief';

    const copyBtn = drawerEl.querySelector('#rrg-tb-copy');
    copyBtn.hidden = !state.brief || state.tab !== 'current';

    const bodyEl = drawerEl.querySelector('#rrg-tb-body');
    if (state.tab === 'history') renderHistoryView(bodyEl);
    else renderCurrentView(bodyEl);
  }

  function copyBriefMarkdown() {
    const b = state.brief;
    if (!b) return;
    const lines = [
      `# ${b.sector} — ${b.headline}`,
      `Quadrant: ${b.quadrant} | RS-Ratio: ${b.rsRatio ?? 'N/A'} | RS-Momentum: ${b.rsMomentum ?? 'N/A'} | ${b.timeframe} vs ${b.benchmark}`,
      b.conviction ? `Conviction: ${b.conviction.grade} (${b.conviction.convictionScore ?? 'N/A'}/4.0) · ${b.conviction.themeArchetype}` : '',
      '',
      b.rotationThesis || '',
    ];
    const pushSec = (title, items) => {
      if (!Array.isArray(items) || !items.length) return;
      lines.push('', `## ${title}`);
      items.forEach((it) => {
        const cites = Array.isArray(it.citationIndices) && it.citationIndices.length
          ? ` ${it.citationIndices.map((i) => `[${i}]`).join('')}`
          : '';
        lines.push(`- ${it.title ? `**${it.title}**: ` : ''}${it.detail || it.point || ''}${cites}`);
      });
    };
    pushSec('Policy & Regulatory Tailwinds', b.policyTailwinds);
    pushSec('Margin & Commodity Drivers', b.marginCommodityDrivers);
    pushSec('Demand Trends & Institutional Flow', b.demandTrends);
    pushSec('Key Risks & Invalidations', b.keyRisks);
    if (Array.isArray(b.sources) && b.sources.length) {
      lines.push('', '## Sources');
      b.sources.forEach((s) => {
        const safeUrl = safeHttpUrl(s.url);
        if (safeUrl) lines.push(`${s.index}. [${s.title || s.domain}](${safeUrl})`);
      });
    }
    const md = lines.filter((l) => l !== undefined).join('\n');
    const copyBtn = drawerEl?.querySelector('#rrg-tb-copy');
    navigator.clipboard?.writeText(md).then(() => {
      if (copyBtn) {
        const prev = copyBtn.textContent;
        copyBtn.textContent = 'Copied';
        setTimeout(() => { copyBtn.textContent = prev; }, 1600);
      }
    }).catch(() => {});
  }

  async function openRrgThemeBrief(sector, context = {}) {
    ensureMounted();
    const cleanSector = String(sector || '').trim();
    if (!cleanSector) return;

    state.sector = cleanSector;
    state.benchmark = String(context.benchmark || 'nifty_50');
    state.timeframe = String(context.timeframe || 'weekly') === 'daily' ? 'daily' : 'weekly';
    state.currentQuadrant = context.item?.quadrant || context.quadrant || 'Improving';
    state.tab = 'current';
    state.error = '';
    state.brief = null;
    state.open = true;

    backdropEl.classList.add('is-open');
    drawerEl.classList.add('is-open');
    render();

    // Load saved Firestore history first; show latest saved brief immediately if available
    if (isSignedIn() && typeof window.listSectorThemeBriefs === 'function') {
      state.historyLoading = true;
      render();
      try {
        const list = await window.listSectorThemeBriefs(cleanSector);
        if (state.sector !== cleanSector) return;
        state.history = Array.isArray(list) ? list : [];
        if (state.history.length > 0 && !state.brief) {
          state.brief = state.history[0];
        }
      } catch {
        state.history = [];
      } finally {
        state.historyLoading = false;
        render();
      }
    }
  }

  window.openRrgThemeBrief = openRrgThemeBrief;
  window.closeRrgThemeBrief = closeDrawer;
})();
