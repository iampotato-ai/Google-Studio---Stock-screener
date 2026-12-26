(function () {
  'use strict';

  const PRIOR_N = 20;
  const HEALTH_COLORS = {
    Strong: '#22c55e',
    Steady: '#f59e0b',
    Weak: '#f43f5e'
  };

  const METRIC_OPTIONS = [
    ['profitYoY', 'Profit growth'],
    ['salesYoY', 'Sales growth'],
    ['up', 'Profit up'],
    ['told', 'Results in']
  ];

  const METRIC_EXPLAIN = {
    profitYoY: "Profit growth is the middle company's net profit change vs. the same quarter last year.",
    salesYoY: "Sales growth is the middle company's revenue change vs. the same quarter last year.",
    up: 'Profit up is the share of compared companies that earned more than the same quarter last year.',
    told: 'Results in tracks how many companies in each sector have reported current-quarter figures.'
  };

  const SORT_OPTIONS = [
    ['best', 'Best to worst'],
    ['worst', 'Worst to best'],
    ['big', 'Largest profit first'],
    ['az', 'A to Z']
  ];

  const QUAD_OPTIONS = ['all', 'Leading', 'Improving', 'Weakening', 'Lagging'];

  const state = {
    snapshot: null,
    overlayMap: new Map(),
    overlayEnabled: false,
    loading: false,
    error: null,
    inFlight: null,
    metric: 'profitYoY',
    sort: 'best',
    quadFilter: 'all',
    selectedSector: null,
    detailCache: new Map(),
    detailLoading: false,
    detailEnriching: false,
    detailError: null,
    selectedQuarter: 'latest_tv',
    industryFilter: 'ALL',
    searchQuery: '',
    tableSort: { col: 'profitYoY', dir: 'desc' },
    bound: false
  };

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtPct(v, decimals = 0) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'n/a';
    const n = Number(v);
    const sign = n > 0 ? '+' : '';
    return `${sign}${n.toFixed(decimals)}%`;
  }

  function fmtCr(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return 'n/a';
    const n = Number(v);
    const abs = Math.abs(n);
    const sign = n < 0 ? '−' : '';
    if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)} L Cr`;
    if (abs >= 1000) return `${sign}₹${Math.round(abs).toLocaleString('en-IN')} Cr`;
    if (abs >= 10) return `${sign}₹${abs.toFixed(1)} Cr`;
    return `${sign}₹${abs.toFixed(abs < 1 ? 2 : 1)} Cr`;
  }

  function stripSuffix(name) {
    return String(name || '').replace(/\s+(Limited|Ltd\.?|India\s+Limited|Corp\.?)$/i, '').trim();
  }

  function getHealthColor(health) {
    return HEALTH_COLORS[health] || '#94a3b8';
  }

  function quadClass(q) {
    if (q === 'Leading') return 'is-lead';
    if (q === 'Improving') return 'is-imp';
    if (q === 'Weakening') return 'is-weakq';
    if (q === 'Lagging') return 'is-lag';
    return '';
  }

  function openStockInspector(symbol) {
    const clean = String(symbol || '').trim().toUpperCase();
    if (!clean) return;
    if (typeof window.closeTradeDrawer === 'function') window.closeTradeDrawer();
    if (typeof window.openAstryxInspector === 'function') {
      window.openAstryxInspector(clean, null);
    } else if (typeof window.showToast === 'function') {
      window.showToast(`Selected ${clean}`, 'info');
    }
  }

  function buildSlopeSvg(sec) {
    const mapY = (val) => 42 - (Math.max(-28, Math.min(60, Number.isFinite(val) ? val : 0)) / 60) * 34;
    const ySales = mapY(sec.salesMedianYoy);
    const yProfit = mapY(sec.profitMedianYoy);
    const pColor = (sec.profitMedianYoy ?? 0) >= 0 ? '#22c55e' : '#f43f5e';
    const sColor = '#38bdf8';

    return `
      <svg class="rrg-rev-spark" viewBox="0 0 118 58" aria-hidden="true">
        <path d="M4,42H114" stroke="rgba(148,163,184,0.35)" stroke-dasharray="2 4" stroke-width="1"/>
        <path d="M4,42L114,${yProfit.toFixed(1)}L114,42Z" fill="${pColor}" opacity="0.14"/>
        <path d="M4,42L114,${ySales.toFixed(1)}" stroke="${sColor}" stroke-width="2" stroke-linecap="round" fill="none"/>
        <path d="M4,42L114,${yProfit.toFixed(1)}" stroke="${pColor}" stroke-width="2.6" stroke-linecap="round" fill="none"/>
        <circle cx="4" cy="42" r="3" fill="#64748b"/>
        <circle cx="114" cy="${ySales.toFixed(1)}" r="3.2" fill="${sColor}"/>
        <circle cx="114" cy="${yProfit.toFixed(1)}" r="4" fill="${pColor}"/>
      </svg>
    `;
  }

  function metricRankVal(sec, metric, base) {
    if (metric === 'up') {
      return ((sec.profitUpCount || 0) + PRIOR_N * ((base?.upPct ?? 50) / 100)) / ((sec.comparedCount || 0) + PRIOR_N);
    }
    if (metric === 'told') {
      return (sec.reportedCount || 0) / Math.max(1, sec.totalCount || 1);
    }
    if (metric === 'salesYoY') return sec.salesSmoothedYoy ?? -1e9;
    return sec.profitSmoothedYoy ?? -1e9;
  }

  function buildInsightSentence(sectors, metric, base) {
    if (!sectors.length) return METRIC_EXPLAIN[metric] || '';
    const valid = sectors.filter((s) =>
      metric === 'up' || metric === 'told'
        ? true
        : metric === 'salesYoY'
        ? s.salesMedianYoy !== null
        : s.profitMedianYoy !== null
    );
    if (valid.length < 2) return METRIC_EXPLAIN[metric] || '';
    const sorted = [...valid].sort((a, b) => metricRankVal(b, metric, base) - metricRankVal(a, metric, base));
    const top = sorted[0];
    const bot = sorted[sorted.length - 1];
    const fmt = (s) => {
      if (metric === 'up') return `${s.profitUpCount} of ${s.comparedCount}`;
      if (metric === 'told') return `${s.reportedCount} of ${s.totalCount}`;
      if (metric === 'salesYoY') return fmtPct(s.salesMedianYoy, 0);
      return fmtPct(s.profitMedianYoy, 0);
    };
    const positiveCount =
      metric === 'up'
        ? valid.filter((s) => (s.profitUpPct || 0) >= 50).length
        : metric === 'told'
        ? valid.filter((s) => s.reportedCount === s.totalCount).length
        : metric === 'salesYoY'
        ? valid.filter((s) => (s.salesMedianYoy ?? 0) > 0).length
        : valid.filter((s) => (s.profitMedianYoy ?? 0) > 0).length;
    const tail =
      metric === 'up'
        ? `${positiveCount} of ${valid.length} sectors have half or more companies growing profit.`
        : metric === 'told'
        ? `${positiveCount} of ${valid.length} sectors are fully reported.`
        : `${positiveCount} of ${valid.length} sectors posted positive median growth.`;
    return `${esc(METRIC_EXPLAIN[metric])} Leader: <strong>${esc(top.name)} (${fmt(top)})</strong> · Laggard: <strong>${esc(bot.name)} (${fmt(bot)})</strong> · ${tail}`;
  }

  function renderLoading(root) {
    root.innerHTML = `
      <div class="rrg-rev-summary-strip"><span class="rrg-rev-sum-label">Loading live NSE quarterly sales and profit data across RRG sectors...</span></div>
      <div class="rrg-rev-grid">
        ${Array.from({ length: 6 }).map(() => '<div class="rrg-rev-skeleton"></div>').join('')}
      </div>
    `;
  }

  function renderMovers(label, rows, cls) {
    const body = rows.length
      ? rows
          .map((m) => {
            const valText = m.isLoss ? 'loss' : m.multiple ? `${m.multiple.toFixed(1)}x` : fmtPct(m.yoyPct, 0);
            return `
              <button type="button" class="rrg-rev-mover-btn" data-rev-stock="${esc(m.symbol)}" title="${esc(m.name)}">
                <span class="rrg-rev-mover-name">${esc(stripSuffix(m.name))}</span>
                <span class="rrg-rev-mover-pct ${cls}">${valText}</span>
              </button>
            `;
          })
          .join('')
      : '<span class="rrg-rev-cell-muted">None</span>';

    return `
      <div class="rrg-rev-mover-group">
        <span class="rrg-rev-mover-label ${cls}">${label}</span>
        <div class="rrg-rev-mover-list">${body}</div>
      </div>
    `;
  }

  function renderCard(sec) {
    const healthCls = sec.health === 'Strong' ? 'is-strong' : sec.health === 'Weak' ? 'is-weak' : 'is-steady';
    const rrgQ = sec.quadrant ? `<span class="${quadClass(sec.quadrant)}">${esc(sec.quadrant)}</span>` : '';
    const rrgRs = Number.isFinite(sec.rsRatio) ? ` · RS ${sec.rsRatio.toFixed(1)}` : '';
    const metaLine = rrgQ
      ? `${rrgQ}${rrgRs}`
      : `${sec.reportedCount}/${sec.totalCount} reported`;

    const total = Math.max(1, sec.totalCount || 1);
    const cmpPct = Math.min(100, ((sec.comparedCount || 0) / total) * 100);
    const repOnlyPct = Math.min(100 - cmpPct, (Math.max(0, (sec.reportedCount || 0) - (sec.comparedCount || 0)) / total) * 100);

    const salesValCls = sec.salesMedianYoy === null ? 'is-muted' : sec.salesMedianYoy >= 0 ? 'is-pos' : 'is-neg';
    const profitValCls = sec.profitMedianYoy === null ? 'is-muted' : sec.profitMedianYoy >= 0 ? 'is-pos' : 'is-neg';

    const smoothNote =
      sec.salesSmoothedYoy !== null && sec.profitSmoothedYoy !== null
        ? `Ranked as sales ${fmtPct(sec.salesSmoothedYoy, 0)}, profit ${fmtPct(sec.profitSmoothedYoy, 0)} across ${sec.comparedCount} compared results`
        : '';

    return `
      <article class="rrg-rev-card" data-rev-sector="${esc(sec.id)}" tabindex="0" role="button" aria-label="Open ${esc(sec.name)} revenue constituents">
        <div class="rrg-rev-card-head">
          <div class="rrg-rev-card-title-wrap">
            <h3 class="rrg-rev-card-title">${esc(sec.name)}</h3>
            <div class="rrg-rev-card-sub">${metaLine}</div>
          </div>
          <span class="rrg-rev-health ${healthCls}">${esc(sec.health)} quarter</span>
        </div>

        <div class="rrg-rev-narrative-row">
          <p class="rrg-rev-narrative">${esc(sec.narrative)}</p>
          ${buildSlopeSvg(sec)}
        </div>

        <dl class="rrg-rev-kpis">
          <div class="rrg-rev-kpi">
            <dt class="rrg-rev-kpi-dt">
              <span class="rrg-rev-kpi-swatch" style="background:#38bdf8"></span>
              Sales
            </dt>
            <dd class="rrg-rev-kpi-val ${salesValCls}">${sec.salesMedianYoy === null ? 'Low base' : fmtPct(sec.salesMedianYoy, 0)}</dd>
            <dd class="rrg-rev-kpi-amt">${fmtCr(sec.salesTotalCr)}</dd>
          </div>
          <div class="rrg-rev-kpi">
            <dt class="rrg-rev-kpi-dt">
              <span class="rrg-rev-kpi-swatch" style="background:${(sec.profitMedianYoy ?? 0) >= 0 ? '#22c55e' : '#f43f5e'}"></span>
              Net profit
            </dt>
            <dd class="rrg-rev-kpi-val ${profitValCls}">${sec.profitMedianYoy === null ? 'Low base' : fmtPct(sec.profitMedianYoy, 0)}</dd>
            <dd class="rrg-rev-kpi-amt">${fmtCr(sec.profitTotalCr)}</dd>
          </div>
        </dl>

        ${smoothNote ? `<p class="rrg-rev-bayesian" title="Blended with market baseline as if the sector had ${PRIOR_N} extra companies so tiny samples cannot dominate rankings">${smoothNote}</p>` : ''}

        <div class="rrg-rev-coverage">
          <div class="rrg-rev-bar-track" role="img" aria-label="${sec.reportedCount} of ${sec.totalCount} reported, ${sec.comparedCount} compared year-on-year">
            <div class="rrg-rev-bar-compared" style="width:${cmpPct.toFixed(2)}%"></div>
            <div class="rrg-rev-bar-reported" style="width:${repOnlyPct.toFixed(2)}%"></div>
          </div>
          <p class="rrg-rev-cov-text">${sec.reportedCount} of ${sec.totalCount} results in · ${sec.profitUpCount} of ${sec.comparedCount} compared grew profit</p>
        </div>

        <div class="rrg-rev-movers">
          ${renderMovers('Best', sec.bestMovers || [], 'is-best')}
          ${renderMovers('Weak', sec.weakMovers || [], 'is-weak')}
        </div>
      </article>
    `;
  }

  function renderGridView(root) {
    const snap = state.snapshot;
    if (!snap) return;

    const allSectors = snap.sectors || [];
    const base = snap.marketBaseline || { salesYoy: 0, profitYoy: 0, upPct: 50 };

    // Apply RRG quadrant filter if active
    const filtered = state.quadFilter === 'all'
      ? allSectors
      : allSectors.filter((s) => s.quadrant === state.quadFilter);

    // Sort cards
    const sorted = [...filtered].sort((a, b) => {
      if (state.sort === 'az') return a.name.localeCompare(b.name);
      if (state.sort === 'big') return (b.profitTotalCr ?? -1e18) - (a.profitTotalCr ?? -1e18);
      if (state.metric !== 'up' && state.metric !== 'told') {
        const key = state.metric === 'salesYoY' ? 'salesMedianYoy' : 'profitMedianYoy';
        if (a[key] === null && b[key] !== null) return 1;
        if (b[key] === null && a[key] !== null) return -1;
      }
      const diff = metricRankVal(b, state.metric, base) - metricRankVal(a, state.metric, base);
      return state.sort === 'worst' ? -diff : diff;
    });

    const sum = snap.summary || {};
    const sumHtml = [
      sum.bestSector
        ? `<div class="rrg-rev-sum-item"><span class="rrg-rev-sum-label">Best</span><span class="rrg-rev-sum-name is-pos" data-rev-sector="${esc(sum.bestSector.name)}">${esc(sum.bestSector.name)}</span><span class="rrg-rev-sum-val">${fmtPct(sum.bestSector.profitYoy, 0)} profit</span></div>`
        : '',
      sum.weakestSector
        ? `<div class="rrg-rev-sum-item"><span class="rrg-rev-sum-label">Weakest</span><span class="rrg-rev-sum-name ${Number(sum.weakestSector.profitYoy) >= 0 ? '' : 'is-neg'}" data-rev-sector="${esc(sum.weakestSector.name)}">${esc(sum.weakestSector.name)}</span><span class="rrg-rev-sum-val">${fmtPct(sum.weakestSector.profitYoy, 0)} profit</span></div>`
        : '',
      sum.mostReported
        ? `<div class="rrg-rev-sum-item"><span class="rrg-rev-sum-label">Most results in</span><span class="rrg-rev-sum-name" data-rev-sector="${esc(sum.mostReported.name)}">${esc(sum.mostReported.name)}</span><span class="rrg-rev-sum-val">${sum.mostReported.reported} of ${sum.mostReported.total}</span></div>`
        : ''
    ].filter(Boolean).join('');

    const sourceLabel = snap.stale
      ? 'Cached fallback'
      : snap.source === 'tradingview-live'
      ? 'Live NSE'
      : 'Cached';
    const timeStr = snap.generatedAt
      ? new Date(snap.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
      : '';

    const gridBody = sorted.length
      ? `<div class="rrg-rev-grid">${sorted.map(renderCard).join('')}</div>`
      : `<div class="rrg-rev-empty">No RRG sectors currently sit in the <strong>${esc(state.quadFilter)}</strong> quadrant.<br/><button type="button" id="rrg-rev-reset-quad">Show all sectors</button></div>`;

    root.innerHTML = `
      <div class="rrg-rev-summary-strip">
        <div class="rrg-rev-summary-items">${sumHtml}</div>
        <div class="rrg-rev-summary-meta">
          <span>${esc(snap.quarterLabel || '')}</span>
          <span aria-hidden="true">·</span>
          <span>${snap.reportedTotal} of ${snap.universeCount} NSE stocks</span>
          <span aria-hidden="true">·</span>
          <span>${sourceLabel}${timeStr ? ` ${timeStr}` : ''}</span>
        </div>
      </div>

      <div class="rrg-rev-controls">
        <div class="rrg-rev-controls-left">
          <div class="rrg-rev-seg" role="group" aria-label="Sector ranking metric">
            ${METRIC_OPTIONS.map(([k, lbl]) => `<button type="button" data-rev-metric="${k}" aria-pressed="${state.metric === k}">${lbl}</button>`).join('')}
          </div>
          <div class="rrg-rev-seg" role="group" aria-label="Filter by RRG quadrant">
            ${QUAD_OPTIONS.map((q) => `<button type="button" data-rev-quad="${q}" aria-pressed="${state.quadFilter === q}">${q === 'all' ? 'All Quadrants' : q}</button>`).join('')}
          </div>
        </div>
        <div class="rrg-rev-controls-right">
          <label class="rrg-rev-select-label">
            Sort
            <select id="rrg-rev-sort-select" class="rrg-rev-select">
              ${SORT_OPTIONS.map(([k, lbl]) => `<option value="${k}" ${state.sort === k ? 'selected' : ''}>${lbl}</option>`).join('')}
            </select>
          </label>
          <button type="button" id="rrg-rev-refresh-btn" class="rrg-rev-refresh-btn" ${state.loading ? 'disabled' : ''}>
            ${state.loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      <p class="rrg-rev-insight">${buildInsightSentence(allSectors, state.metric, base)}</p>

      ${gridBody}

      <p class="rrg-rev-footnote">
        Growth shows each sector's median company against the same quarter last year (excluding USD-listed issuers and REIT/InvIT trusts). Rankings blend small sectors with the market baseline (+${PRIOR_N} pseudo-companies) so early low-count sectors cannot distort the leaderboard. A quarter is marked Strong at ≥ +15% median profit YoY with ≥ 60% of compared stocks growing, and Weak below 0% or under 50% breadth. Green bar = YoY compared; amber = current quarter reported without prior-year comparison. Source: TradingView India scanner (full 6-quarter filing history with exact YoY matching).
      </p>
    `;

    bindGridEvents(root);
  }

  function renderDetailView(root) {
    const sector = state.selectedSector;
    const detail = state.detailCache.get(sector);
    const snapSec = state.snapshot?.sectors?.find((s) => s.id === sector);

    if (!detail && state.detailLoading) {
      root.innerHTML = `
        <div class="rrg-rev-detail">
          <div class="rrg-rev-detail-head">
            <button type="button" class="rrg-rev-back-btn" id="rrg-rev-back-btn">← Back to all sectors</button>
            <h3 class="rrg-rev-detail-title">${esc(sector)}</h3>
          </div>
          <div class="rrg-rev-skeleton" style="height:260px"></div>
        </div>
      `;
      document.getElementById('rrg-rev-back-btn')?.addEventListener('click', closeSectorDetail);
      return;
    }

    if (state.detailError && !detail) {
      root.innerHTML = `
        <div class="rrg-rev-empty">
          Could not load constituents for <strong>${esc(sector)}</strong>: ${esc(state.detailError)}<br/>
          <button type="button" id="rrg-rev-back-btn">Back to all sectors</button>
        </div>
      `;
      document.getElementById('rrg-rev-back-btn')?.addEventListener('click', closeSectorDetail);
      return;
    }

    if (!detail) return;

    const quarters = detail.availableQuarters || [{ key: 'latest_tv', label: detail.quarterLabel, isLatestTv: true }];
    if (!quarters.some((q) => q.key === state.selectedQuarter)) {
      state.selectedQuarter = quarters[0]?.key || 'latest_tv';
    }
    const activeQuarterObj = quarters.find((q) => q.key === state.selectedQuarter) || quarters[0];
    const isLatestQuarter = Boolean(activeQuarterObj?.isLatestTv);

    const query = state.searchQuery.trim().toLowerCase();
    const allSectorRows = (detail.constituents || []).map((c) => {
      const taxMeta = window.StockTaxonomy?.getMeta?.(c.symbol);
      const tvIndustry = c.tvIndustry || taxMeta?.i || '';
      const tvSector = c.tvSector || taxMeta?.s || '';
      const q = c.quarters?.[state.selectedQuarter] || null;
      if (q) {
        return {
          symbol: c.symbol,
          name: c.name,
          tvSector,
          tvIndustry,
          marketCapCr: c.marketCapCr,
          salesCr: q.salesCr,
          salesYoy: q.salesYoy,
          profitCr: q.profitCr,
          profitYoy: q.profitYoy,
          turnLabel: q.turnLabel,
          perf1m: c.perf1m,
          rsScore: c.rsScore,
          hasQuarter: true
        };
      }
      // On latest quarter only, fall back to top-level TradingView FQ fields if fiscal key is absent
      if (isLatestQuarter && (c.salesCr !== null || c.profitCr !== null)) {
        return {
          symbol: c.symbol,
          name: c.name,
          tvSector,
          tvIndustry,
          marketCapCr: c.marketCapCr,
          salesCr: c.salesCr,
          salesYoy: c.salesYoy,
          profitCr: c.profitCr,
          profitYoy: c.profitYoy,
          turnLabel: c.turnLabel,
          perf1m: c.perf1m,
          rsScore: c.rsScore,
          hasQuarter: true
        };
      }
      return {
        symbol: c.symbol,
        name: c.name,
        tvSector,
        tvIndustry,
        marketCapCr: c.marketCapCr,
        salesCr: null,
        salesYoy: null,
        profitCr: null,
        profitYoy: null,
        turnLabel: null,
        perf1m: c.perf1m,
        rsScore: c.rsScore,
        hasQuarter: false
      };
    });

    const industryCounts = new Map();
    for (const r of allSectorRows) {
      if (r.tvIndustry) industryCounts.set(r.tvIndustry, (industryCounts.get(r.tvIndustry) || 0) + 1);
    }
    const industryOptions = Array.from(industryCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (state.industryFilter !== 'ALL' && !industryCounts.has(state.industryFilter)) {
      state.industryFilter = 'ALL';
    }

    const mappedRows = allSectorRows.filter((r) => {
      if (state.industryFilter !== 'ALL' && r.tvIndustry !== state.industryFilter) return false;
      if (!query) return true;
      return (
        r.symbol.toLowerCase().includes(query) ||
        r.name.toLowerCase().includes(query) ||
        r.tvIndustry.toLowerCase().includes(query)
      );
    });

    const { col, dir } = state.tableSort;
    const mult = dir === 'asc' ? 1 : -1;
    mappedRows.sort((a, b) => {
      if (col === 'symbol') return a.symbol.localeCompare(b.symbol) * mult;
      const av = a[col];
      const bv = b[col];
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return (Number(av) - Number(bv)) * mult;
    });

    const reportedHere = mappedRows.filter((r) => r.hasQuarter).length;
    const comparedHere = mappedRows.filter((r) => r.profitYoy !== null).length;
    const cols = [
      ['marketCapCr', 'Market cap'],
      ['salesCr', 'Sales'],
      ['salesYoy', 'Sales YoY'],
      ['profitCr', 'Net profit'],
      ['profitYoy', 'Profit YoY'],
      ['perf1m', '1M'],
      ['rsScore', 'RS']
    ];

    const rrgMeta = snapSec?.quadrant
      ? `<span class="${quadClass(snapSec.quadrant)}">${esc(snapSec.quadrant)}</span> · RS ${Number(snapSec.rsRatio || 0).toFixed(1)}`
      : '';
    const enrichNote = `${comparedHere} with YoY profit comparison`;

    const tbody = mappedRows.length
      ? mappedRows
          .map((r) => {
            const sYoyCls = r.salesYoy === null ? 'rrg-rev-cell-muted' : r.salesYoy >= 0 ? 'rrg-rev-cell-pos' : 'rrg-rev-cell-neg';
            const pYoyText = r.turnLabel || fmtPct(r.profitYoy, 0);
            const pYoyCls = r.turnLabel
              ? 'rrg-rev-cell-turn'
              : r.profitYoy === null
              ? 'rrg-rev-cell-muted'
              : r.profitYoy >= 0
              ? 'rrg-rev-cell-pos'
              : 'rrg-rev-cell-neg';
            const m1Cls = r.perf1m === null ? 'rrg-rev-cell-muted' : r.perf1m >= 0 ? 'rrg-rev-cell-pos' : 'rrg-rev-cell-neg';

            const taxHtml = window.StockTaxonomy?.renderInline
              ? window.StockTaxonomy.renderInline(r.symbol, { block: true, fallbackSector: sector })
              : (r.tvIndustry ? `<span class="ms-tax-block" data-tax-symbol="${esc(r.symbol)}"><span class="ms-tax-industry">${esc(r.tvIndustry)}</span></span>` : '');

            return `
              <tr data-rev-stock="${esc(r.symbol)}">
                <td>
                  <span class="rrg-rev-stock-sym" data-tax-symbol="${esc(r.symbol)}">${esc(r.symbol)}</span>
                  <span class="rrg-rev-stock-name">${esc(r.name)}</span>
                  ${taxHtml}
                </td>
                <td>${fmtCr(r.marketCapCr)}</td>
                <td>${fmtCr(r.salesCr)}</td>
                <td class="${sYoyCls}">${fmtPct(r.salesYoy, 0)}</td>
                <td>${fmtCr(r.profitCr)}</td>
                <td class="${pYoyCls}">${esc(pYoyText)}</td>
                <td class="${m1Cls}">${fmtPct(r.perf1m, 1)}</td>
                <td>${r.rsScore ?? 'n/a'}</td>
              </tr>
            `;
          })
          .join('')
      : `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--color-text-muted)">No stocks match${state.industryFilter !== 'ALL' ? ` ${esc(state.industryFilter)}` : ''}${state.searchQuery ? ` "${esc(state.searchQuery)}"` : ''}.${state.industryFilter !== 'ALL' ? ' <button type="button" class="ms-tax-reset-btn" id="rrg-rev-empty-reset-ind" style="margin-left:8px">Clear industry filter</button>' : ''}</td></tr>`;

    const indSelectOptions = [
      `<option value="ALL">All industries (${industryOptions.length})</option>`,
      ...industryOptions.map(
        ([indName, cnt]) =>
          `<option value="${esc(indName)}"${state.industryFilter === indName ? ' selected' : ''}>${esc(indName)} (${cnt})</option>`
      )
    ].join('');

    root.innerHTML = `
      <div class="rrg-rev-detail">
        <div class="rrg-rev-detail-head">
          <div class="rrg-rev-detail-left">
            <button type="button" class="rrg-rev-back-btn" id="rrg-rev-back-btn">← All sectors</button>
            <div>
              <h3 class="rrg-rev-detail-title">${esc(sector)}${state.industryFilter !== 'ALL' ? ` <span class="ms-tax-sep">/</span> <span style="font-weight:400;color:var(--text-secondary,#b8b3a6);font-size:0.85em">${esc(state.industryFilter)}</span>` : ''}</h3>
              <div class="rrg-rev-detail-meta">
                ${rrgMeta ? `${rrgMeta} · ` : ''}${reportedHere} of ${mappedRows.length} reported in selected quarter${enrichNote ? ` · ${esc(enrichNote)}` : ''}
              </div>
            </div>
          </div>
          <div class="rrg-rev-detail-actions">
            <button type="button" class="rrg-rev-jump-btn" id="rrg-rev-plot-stocks-btn">Plot in RRG Stocks</button>
          </div>
        </div>

        <div class="rrg-rev-detail-toolbar">
          <div class="rrg-rev-seg" role="group" aria-label="Quarter selector">
            ${quarters
              .map(
                (q) => `<button type="button" data-rev-quarter="${esc(q.key)}" aria-pressed="${state.selectedQuarter === q.key}">${esc(q.label)}</button>`
              )
              .join('')}
          </div>
          <div class="ms-tax-filter-pair">
            <select id="rrg-rev-industry-filter" class="ms-tax-select${state.industryFilter !== 'ALL' ? ' has-value' : ''}" aria-label="Filter by TradingView industry">${indSelectOptions}</select>
            ${state.industryFilter !== 'ALL' ? '<button type="button" id="rrg-rev-reset-industry" class="ms-tax-reset-btn">Reset</button>' : ''}
          </div>
          <input type="text" id="rrg-rev-search" class="rrg-rev-search" placeholder="Search symbol, company, or industry..." value="${esc(state.searchQuery)}" autocomplete="off"/>
        </div>

        <div class="rrg-rev-table-wrap">
          <table class="rrg-rev-table">
            <thead>
              <tr>
                <th><button type="button" data-rev-tcol="symbol" class="${col === 'symbol' ? 'is-active' : ''}">Stock${col === 'symbol' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}</button></th>
                ${cols
                  .map(
                    ([k, lbl]) =>
                      `<th><button type="button" data-rev-tcol="${k}" class="${col === k ? 'is-active' : ''}">${lbl}${col === k ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}</button></th>`
                  )
                  .join('')}
              </tr>
            </thead>
            <tbody>${tbody}</tbody>
          </table>
        </div>
      </div>
    `;

    bindDetailEvents(root, sector);
  }

  function render() {
    const root = document.getElementById('rrg-revenue-root');
    if (!root) return;

    if (state.selectedSector) {
      renderDetailView(root);
      return;
    }

    if (state.loading && !state.snapshot) {
      renderLoading(root);
      return;
    }

    if (state.error && !state.snapshot) {
      root.innerHTML = `
        <div class="rrg-rev-empty">
          Could not load live Sector Revenue data: ${esc(state.error)}<br/>
          <button type="button" id="rrg-rev-retry-btn">Retry</button>
        </div>
      `;
      document.getElementById('rrg-rev-retry-btn')?.addEventListener('click', () => ensureLoaded(true));
      return;
    }

    renderGridView(root);
  }

  function bindGridEvents(root) {
    root.querySelectorAll('[data-rev-metric]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.metric = btn.dataset.revMetric;
        render();
      });
    });

    root.querySelectorAll('[data-rev-quad]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.quadFilter = btn.dataset.revQuad;
        render();
      });
    });

    root.querySelector('#rrg-rev-sort-select')?.addEventListener('change', (e) => {
      state.sort = e.target.value;
      render();
    });

    root.querySelector('#rrg-rev-refresh-btn')?.addEventListener('click', () => ensureLoaded(true));
    root.querySelector('#rrg-rev-reset-quad')?.addEventListener('click', () => {
      state.quadFilter = 'all';
      render();
    });

    root.querySelectorAll('[data-rev-stock]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openStockInspector(btn.dataset.revStock);
      });
    });

    root.querySelectorAll('[data-rev-sector]').forEach((el) => {
      const open = () => openSectorDetail(el.dataset.revSector);
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
    });
  }

  function bindDetailEvents(root, sector) {
    root.querySelector('#rrg-rev-back-btn')?.addEventListener('click', closeSectorDetail);
    root.querySelector('#rrg-rev-plot-stocks-btn')?.addEventListener('click', () => {
      if (window.rrgTerminal && typeof window.rrgTerminal.drillIntoSectorStocks === 'function') {
        window.rrgTerminal.drillIntoSectorStocks(sector);
      }
    });

    root.querySelectorAll('[data-rev-quarter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedQuarter = btn.dataset.revQuarter;
        render();
      });
    });

    root.querySelectorAll('[data-rev-tcol]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextCol = btn.dataset.revTcol;
        if (state.tableSort.col === nextCol) {
          state.tableSort.dir = state.tableSort.dir === 'desc' ? 'asc' : 'desc';
        } else {
          state.tableSort = { col: nextCol, dir: nextCol === 'symbol' ? 'asc' : 'desc' };
        }
        render();
      });
    });

    root.querySelector('#rrg-rev-search')?.addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      state.searchQuery = e.target.value;
      render();
      const inp = document.getElementById('rrg-rev-search');
      if (inp) {
        inp.focus();
        try {
          inp.setSelectionRange(pos, pos);
        } catch {
          // ignore
        }
      }
    });

    root.querySelector('#rrg-rev-industry-filter')?.addEventListener('change', (e) => {
      state.industryFilter = e.target.value || 'ALL';
      render();
    });

    root.querySelector('#rrg-rev-reset-industry')?.addEventListener('click', () => {
      state.industryFilter = 'ALL';
      render();
    });

    root.querySelector('#rrg-rev-empty-reset-ind')?.addEventListener('click', () => {
      state.industryFilter = 'ALL';
      render();
    });

    root.querySelectorAll('tbody tr[data-rev-stock]').forEach((tr) => {
      tr.addEventListener('click', () => openStockInspector(tr.dataset.revStock));
    });
  }

  async function openSectorDetail(sector, initialIndustry = 'ALL') {
    if (!sector) return;
    state.selectedSector = sector;
    state.selectedQuarter = 'latest_tv';
    state.industryFilter = initialIndustry || 'ALL';
    state.searchQuery = '';
    state.detailError = null;

    const cached = state.detailCache.get(sector);
    if (!cached) {
      state.detailLoading = true;
      render();
      try {
        const res = await fetch(`/api/rrg/sector-revenue/detail?sector=${encodeURIComponent(sector)}`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
        state.detailCache.set(sector, json);
        state.selectedQuarter = json.availableQuarters?.[0]?.key || '';
      } catch (err) {
        state.detailError = err?.message || String(err);
      } finally {
        state.detailLoading = false;
        render();
      }
    } else {
      state.selectedQuarter = cached.availableQuarters?.[0]?.key || '';
      render();
    }
  }

  function closeSectorDetail() {
    state.selectedSector = null;
    state.detailError = null;
    render();
  }

  function updateTabBadge() {
    const badge = document.getElementById('rrg-btab-count-rev');
    if (!badge || !state.snapshot) return;
    const strong = (state.snapshot.sectors || []).filter((s) => s.health === 'Strong').length;
    badge.textContent = `${strong}/${(state.snapshot.sectors || []).length} strong`;
  }

  async function ensureLoaded(force = false) {
    if (state.snapshot && !force) {
      render();
      return state.snapshot;
    }
    if (state.inFlight && !force) return state.inFlight;

    state.loading = true;
    state.error = null;
    render();

    const url = force ? '/api/rrg/sector-revenue?force=1' : '/api/rrg/sector-revenue';
    state.inFlight = fetch(url)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        state.snapshot = json;
        state.overlayMap = new Map((json.sectors || []).map((s) => [s.name, s]));
        if (force) state.detailCache.clear();
        updateTabBadge();
        window.rrgTerminal?.scheduleCanvasDraw?.();
        return json;
      })
      .catch((err) => {
        state.error = err?.message || String(err);
        if (state.snapshot && typeof window.showToast === 'function') {
          window.showToast(`Sector Revenue refresh failed: ${state.error}`, 'warning');
        }
        return null;
      })
      .finally(() => {
        state.loading = false;
        state.inFlight = null;
        render();
      });

    return state.inFlight;
  }

  function bindOverlayToggle() {
    if (state.bound) return;
    const btn = document.getElementById('btn-rrg-toggle-fundamentals');
    if (!btn) return;
    state.bound = true;

    btn.addEventListener('click', async () => {
      state.overlayEnabled = !state.overlayEnabled;
      btn.classList.toggle('active', state.overlayEnabled);
      if (state.overlayEnabled && !state.snapshot) {
        await ensureLoaded(false);
      }
      window.rrgTerminal?.scheduleCanvasDraw?.();
    });
  }

  function init() {
    bindOverlayToggle();
  }

  const rrgRevApi = {
    onTabActivated() {
      bindOverlayToggle();
      const pending = window.__pendingRrgIndustryJump;
      if (pending && pending.sector) {
        window.__pendingRrgIndustryJump = null;
        ensureLoaded(false).then(() => openSectorDetail(pending.sector, pending.industry || 'ALL'));
        return;
      }
      ensureLoaded(false);
    },
    openSector(sector, industry) {
      if (!sector) return;
      ensureLoaded(false).then(() => openSectorDetail(sector, industry || 'ALL'));
    },
    ensureLoaded,
    isOverlayEnabled() {
      return state.overlayEnabled;
    },
    getSectorOverlayMap() {
      return state.overlayMap;
    },
    getHealthColor
  };

  window.rrgSectorRevenue = rrgRevApi;
  window.RrgSectorRevenue = rrgRevApi;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
