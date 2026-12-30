/**
 * Dedicated Weinstein Stage Analysis Board (Stage 1 -> 2 -> 3 -> 4)
 * - Market-wide cycle distribution across Nifty 500 (default), Nifty 50, and All NSE
 * - Fresh Stage 1 -> 2 Breakout Spotlight ranked by breakout score & confluence
 * - Sector Stage-2 Leadership Matrix with click-to-filter drilldown
 * - Filterable & sortable Stage table with Bull Snort / MYB / MCS / EP confluence
 * - Live Exclude NSE Risky toggle (ASM / GSM / ESM / IRP / T2T) via window.NseRisk
 * - Click any stock card or row to open in-app MomentumCharts with queue loaded
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'ms_stage_analysis_prefs_v1';
  const CLIENT_TTL_MS = 3 * 60 * 1000;
  const PAGE_SIZE = 80;

  const state = {
    initialized: false,
    loading: false,
    lastFetchedAt: 0,
    meta: null,
    stocks: [],
    universe: 'nifty500',      // 'nifty500' | 'nifty50' | 'all'
    stageFilter: 'all',        // 'all' | 'breakout' | '1' | '2' | '3' | '4'
    matrixLevel: 'sector',     // 'theme' | 'industry' | 'sector'
    tcsStageCache: {},         // level -> groups[]
    tcsGroupFilter: null,      // null | { level, slug, name, statsText }
    sectorFilter: null,        // null | sectorName
    confluenceFilter: 'all',   // 'all' | 'any' | 'bs' | 'myb' | 'mcs' | 'ep'
    excludeRisky: false,
    searchQuery: '',
    sortBy: 'bSc',
    sortDir: 'desc',
    visibleLimit: PAGE_SIZE,
    lastSpotlight: [],
    lastFiltered: []
  };

  const els = {};

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (['nifty500', 'nifty50', 'all'].includes(p.universe)) state.universe = p.universe;
      if (typeof p.excludeRisky === 'boolean') state.excludeRisky = p.excludeRisky;
    } catch (_) {
      // ignore storage errors
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        universe: state.universe,
        excludeRisky: state.excludeRisky
      }));
    } catch (_) {
      // ignore storage errors
    }
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtPct(v, showPlus) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const sign = showPlus !== false && v > 0 ? '+' : '';
    const digits = Math.abs(v) >= 100 ? 0 : 1;
    return `${sign}${v.toFixed(digits)}%`;
  }

  function fmtPrice(px) {
    if (!Number.isFinite(px) || px <= 0) return '—';
    return px >= 1000
      ? `₹${Math.round(px).toLocaleString('en-IN')}`
      : `₹${px.toFixed(2)}`;
  }

  function isStockRisky(sym) {
    if (!window.NseRisk || typeof window.NseRisk.isRisky !== 'function') return false;
    return Boolean(window.NseRisk.isRisky(sym));
  }

  function getUniversePool() {
    let list = state.stocks;
    if (state.universe === 'nifty50') list = list.filter(s => s.n50);
    else if (state.universe === 'nifty500') list = list.filter(s => s.n500);

    let excludedCount = 0;
    if (state.excludeRisky) {
      const clean = [];
      for (const st of list) {
        if (isStockRisky(st.s)) excludedCount++;
        else clean.push(st);
      }
      return { list: clean, excludedCount };
    }
    return { list, excludedCount: 0 };
  }

  function matchesConfluence(st) {
    const f = state.confluenceFilter;
    if (f === 'all') return true;
    if (f === 'any') return st.cc > 0;
    if (f === 'bs') return Boolean(st.bs);
    if (f === 'myb') return Boolean(st.myb);
    if (f === 'mcs') return st.mcs !== null && st.mcs >= 65;
    if (f === 'ep') return Boolean(st.ep);
    return true;
  }

  function renderConfluenceHtml(st) {
    const parts = [];
    if (st.bs) parts.push('<span class="sa-conf-bs" title="Bull Snort 200-DMA Accumulation">BS</span>');
    if (st.myb) parts.push('<span class="sa-conf-myb" title="Multiyear Base Breakout">MYB</span>');
    if (st.mcs !== null && st.mcs >= 65) parts.push('<span class="sa-conf-mcs" title="MCS Score 65+ Leader">MCS</span>');
    if (st.ep) parts.push('<span class="sa-conf-ep" title="Episodic Pivot Setup">EP</span>');
    if (parts.length === 0) return '<span class="sa-conf-none">—</span>';
    return `<span class="sa-conf-list">${parts.join('<span class="sa-conf-sep">·</span>')}</span>`;
  }

  function renderStageCellHtml(st) {
    if (st.bo) {
      return '<span class="sa-stage-lbl st-bo"><span class="sa-st-dot sa-dot-bo"></span>1→2 Breakout</span>';
    }
    if (st.st === 2) {
      const subTxt = st.sub === '2A' ? 'Early' : 'Uptrend';
      return `<span class="sa-stage-lbl st-2"><span class="sa-st-dot sa-dot-2"></span>Stage 2 <span class="sa-stage-sub">${subTxt}</span></span>`;
    }
    if (st.st === 1) {
      const subTxt = st.sub === '1B' ? 'Late Base' : 'Basing';
      return `<span class="sa-stage-lbl st-1"><span class="sa-st-dot sa-dot-1"></span>Stage 1 <span class="sa-stage-sub">${subTxt}</span></span>`;
    }
    if (st.st === 3) {
      return '<span class="sa-stage-lbl st-3"><span class="sa-st-dot sa-dot-3"></span>Stage 3 <span class="sa-stage-sub">Topping</span></span>';
    }
    return '<span class="sa-stage-lbl st-4"><span class="sa-st-dot sa-dot-4"></span>Stage 4 <span class="sa-stage-sub">Declining</span></span>';
  }

  function renderRiskTagsHtml(sym) {
    if (!window.NseRisk || typeof window.NseRisk.renderInlineTags !== 'function') return '—';
    const html = window.NseRisk.renderInlineTags(sym, { compact: true, showClean: false });
    return html || '<span class="sa-conf-none">Clean</span>';
  }

  function openQueueInCharts(list, startSym) {
    const queue = (list || []).slice(0, 60).map(s => ({
      ticker: s.s,
      close: s.p,
      change_pct: s.d1 ?? 0
    }));
    const target = startSym || (queue[0] && queue[0].ticker);
    if (!target) return;

    if (typeof window.loadMomentumChartQueue === 'function') {
      window.loadMomentumChartQueue(queue, target);
    } else if (typeof window.openMomentumChart === 'function') {
      window.openMomentumChart(target, { sameTab: true });
    }
  }

  function syncControlsUI(excludedCount) {
    const syncSeg = (container, val) => {
      if (!container) return;
      container.querySelectorAll('.sa-seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === val);
      });
    };

    syncSeg(els.ctrlUniverse, state.universe);
    syncSeg(els.ctrlStage, state.stageFilter);
    syncSeg(els.ctrlConfluence, state.confluenceFilter);

    if (els.excludeRiskyBtn) {
      els.excludeRiskyBtn.classList.toggle('active', state.excludeRisky);
    }
    if (els.riskyExcludedCnt) {
      els.riskyExcludedCnt.textContent = state.excludeRisky && excludedCount > 0 ? `(-${excludedCount})` : '';
    }

    if (els.kpiGrid) {
      els.kpiGrid.querySelectorAll('.sa-kpi-card').forEach(card => {
        const st = card.dataset.stage;
        const isActive = (state.stageFilter === st) || (st === '2' && state.stageFilter === 'breakout');
        card.classList.toggle('is-active', isActive);
      });
    }

    if (els.clearSectorBtn) {
      els.clearSectorBtn.style.display = state.sectorFilter ? 'inline-block' : 'none';
    }
  }

  // ── Market Cycle Overview (Bar + 4 KPI Cards + Regime Headline) ──────────
  function renderCycleOverview(pool) {
    const total = pool.length || 1;
    let c1 = 0, cBo = 0, c2Pure = 0, c3 = 0, c4 = 0, c1b = 0;

    for (const st of pool) {
      if (st.bo) cBo++;
      else if (st.st === 2) c2Pure++;
      else if (st.st === 1) {
        c1++;
        if (st.sub === '1B') c1b++;
      } else if (st.st === 3) c3++;
      else c4++;
    }

    const c2Total = cBo + c2Pure;
    const p1 = (c1 / total) * 100;
    const pBo = (cBo / total) * 100;
    const p2Pure = (c2Pure / total) * 100;
    const p2Total = (c2Total / total) * 100;
    const p3 = (c3 / total) * 100;
    const p4 = (c4 / total) * 100;

    // Regime classification headline
    if (els.regimeLabel) {
      els.regimeLabel.classList.remove('is-caution', 'is-bear', 'is-rotation');
      if (p2Total >= 52) {
        els.regimeLabel.textContent = `Broad Stage 2 Expansion (${p2Total.toFixed(0)}% Advancing)`;
      } else if (p4 >= 45) {
        els.regimeLabel.textContent = `Stage 4 Corrective Regime (${p4.toFixed(0)}% Declining)`;
        els.regimeLabel.classList.add('is-bear');
      } else if (p3 >= 22 && p2Total < 40) {
        els.regimeLabel.textContent = `Late-Cycle Distribution (${p3.toFixed(0)}% Topping)`;
        els.regimeLabel.classList.add('is-caution');
      } else if (pBo >= 7 || (p1 + pBo) >= 28) {
        els.regimeLabel.textContent = `Early Stage 1→2 Rotation (${cBo} Fresh Breakouts)`;
        els.regimeLabel.classList.add('is-rotation');
      } else {
        els.regimeLabel.textContent = `Selective Stage 2 Leadership (${p2Total.toFixed(0)}% Stage 2)`;
      }
    }

    const univLabel = state.universe === 'nifty50' ? 'Nifty 50' : state.universe === 'nifty500' ? 'Nifty 500' : 'All NSE';
    if (els.subtitleMeta) {
      els.subtitleMeta.textContent = `${univLabel} (${pool.length.toLocaleString('en-IN')} equities) · Weinstein Stage 1–4 cycle distribution, fresh 1→2 breakouts & sector leadership.`;
    }

    // Proportional 5-segment distribution bar
    if (els.cycleBar) {
      const segs = [
        { key: '1', cls: 'seg-1', pct: p1, cnt: c1, title: `Stage 1 Basing: ${c1} (${p1.toFixed(1)}%)` },
        { key: 'breakout', cls: 'seg-bo', pct: pBo, cnt: cBo, title: `Fresh Stage 1→2 Breakouts: ${cBo} (${pBo.toFixed(1)}%)` },
        { key: '2', cls: 'seg-2', pct: p2Pure, cnt: c2Pure, title: `Stage 2 Advancing: ${c2Pure} (${p2Pure.toFixed(1)}%)` },
        { key: '3', cls: 'seg-3', pct: p3, cnt: c3, title: `Stage 3 Topping: ${c3} (${p3.toFixed(1)}%)` },
        { key: '4', cls: 'seg-4', pct: p4, cnt: c4, title: `Stage 4 Declining: ${c4} (${p4.toFixed(1)}%)` }
      ];
      els.cycleBar.innerHTML = segs
        .filter(s => s.cnt > 0)
        .map(s => `<button type="button" class="sa-bar-seg ${s.cls}" data-stage="${s.key}" style="width:${s.pct.toFixed(2)}%" title="${escHtml(s.title)}">${s.pct >= 7 ? `${s.pct.toFixed(0)}%` : ''}</button>`)
        .join('');
    }

    if (els.cycleLegend) {
      els.cycleLegend.innerHTML = `
        <span class="sa-leg-item"><span class="sa-st-dot sa-dot-1"></span>S1 Basing ${p1.toFixed(1)}% (${c1})</span>
        <span class="sa-leg-item"><span class="sa-st-dot sa-dot-bo"></span>1→2 Breakout ${pBo.toFixed(1)}% (${cBo})</span>
        <span class="sa-leg-item"><span class="sa-st-dot sa-dot-2"></span>S2 Advancing ${p2Pure.toFixed(1)}% (${c2Pure})</span>
        <span class="sa-leg-item"><span class="sa-st-dot sa-dot-3"></span>S3 Topping ${p3.toFixed(1)}% (${c3})</span>
        <span class="sa-leg-item"><span class="sa-st-dot sa-dot-4"></span>S4 Declining ${p4.toFixed(1)}% (${c4})</span>
      `;
    }

    // 4 Stage KPI Cards
    if (els.kpiPct1) els.kpiPct1.textContent = `${p1.toFixed(1)}%`;
    if (els.kpiCnt1) els.kpiCnt1.textContent = `${c1} stocks`;
    if (els.kpiSub1) els.kpiSub1.textContent = c1b > 0 ? `${c1b} late-base coils (1B)` : 'Coiling near 200-DMA';

    if (els.kpiPct2) els.kpiPct2.textContent = `${p2Total.toFixed(1)}%`;
    if (els.kpiCnt2) els.kpiCnt2.textContent = `${c2Total} stocks`;
    if (els.kpiSub2) els.kpiSub2.textContent = `${cBo} fresh Stage 1→2 breakouts`;

    if (els.kpiPct3) els.kpiPct3.textContent = `${p3.toFixed(1)}%`;
    if (els.kpiCnt3) els.kpiCnt3.textContent = `${c3} stocks`;
    if (els.kpiSub3) els.kpiSub3.textContent = 'Losing 50-DMA momentum';

    if (els.kpiPct4) els.kpiPct4.textContent = `${p4.toFixed(1)}%`;
    if (els.kpiCnt4) els.kpiCnt4.textContent = `${c4} stocks`;
    if (els.kpiSub4) els.kpiSub4.textContent = 'Below declining 200-DMA';
  }

  // ── Fresh Stage 1 -> 2 Breakout Spotlight ────────────────────────────────
  function renderBreakoutSpotlight(pool) {
    const scoped = state.sectorFilter
      ? pool.filter(s => s.sec === state.sectorFilter)
      : pool;

    const breakouts = scoped
      .filter(s => s.bo)
      .sort((a, b) => (b.bSc - a.bSc) || (b.cc - a.cc) || ((b.rv || 0) - (a.rv || 0)) || (b.mc - a.mc));

    state.lastSpotlight = breakouts;

    if (els.spotlightCount) {
      els.spotlightCount.textContent = `${breakouts.length} setup${breakouts.length === 1 ? '' : 's'}${state.sectorFilter ? ` in ${state.sectorFilter}` : ''}`;
    }

    if (!els.spotlightGrid) return;
    if (breakouts.length === 0) {
      els.spotlightGrid.innerHTML = `<div class="sa-spot-empty">No fresh Stage 1 → 2 breakouts in ${state.sectorFilter ? escHtml(state.sectorFilter) : 'this universe'}. Try switching to All NSE or clearing filters.</div>`;
      return;
    }

    const top = breakouts.slice(0, 8);
    els.spotlightGrid.innerHTML = top.map(st => {
      const chgCls = (st.d1 ?? 0) >= 0 ? 'sa-pos' : 'sa-neg';
      const v200Cls = (st.v200 ?? 0) >= 0 ? 'sa-pos' : 'sa-neg';
      return `
        <div class="sa-spot-card" data-sym="${escHtml(st.s)}" title="Click to open ${escHtml(st.s)} in MomentumCharts">
          <div class="sa-spot-head">
            <span class="sa-spot-sym" title="Open ${escHtml(st.s)} in MomentumCharts (new tab)">${escHtml(st.s)}</span>
            <span class="sa-spot-chg sa-mono ${chgCls}">${fmtPrice(st.p)} · ${fmtPct(st.d1, true)}</span>
          </div>
          <div class="sa-spot-sec">${escHtml(st.sec)}${st.ind && st.ind !== st.sec ? ` · ${escHtml(st.ind)}` : ''}</div>
          <div class="sa-spot-metrics">
            <div class="sa-spot-m">
              <span class="sa-spot-mk">vs 200D</span>
              <span class="sa-spot-mv sa-mono ${v200Cls}">${fmtPct(st.v200, true)}</span>
            </div>
            <div class="sa-spot-m">
              <span class="sa-spot-mk">RVOL</span>
              <span class="sa-spot-mv sa-mono">${st.rv !== null ? `${st.rv.toFixed(1)}x` : '—'}</span>
            </div>
            <div class="sa-spot-m">
              <span class="sa-spot-mk">MCS</span>
              <span class="sa-spot-mv sa-mono">${st.mcs !== null ? st.mcs.toFixed(0) : '—'}</span>
            </div>
          </div>
          <div class="sa-spot-foot">
            ${renderConfluenceHtml(st)}
            <span>${renderRiskTagsHtml(st.s)}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  // ── Sector / Industry / Theme Stage-2 Leadership Matrix ─────────────────
  async function loadTcsStageGroups(level) {
    if (level === 'sector') return;
    if (Array.isArray(state.tcsStageCache[level])) {
      renderSectorMatrix(getUniversePool().list);
      return;
    }
    try {
      const resp = await fetch(`/api/v1/tcs/stage-analysis?level=${encodeURIComponent(level)}`, { credentials: 'same-origin' });
      if (!resp.ok) return;
      const json = await resp.json();
      if (json && json.success && Array.isArray(json.groups)) {
        state.tcsStageCache[level] = json.groups;
        if (state.matrixLevel === level) renderSectorMatrix(getUniversePool().list);
      }
    } catch (_) { /* ignore */ }
  }

  function renderSectorMatrix(pool) {
    if (!els.sectorMatrix) return;

    const titleEl = document.getElementById('sa-matrix-title');
    if (titleEl) {
      titleEl.textContent = state.matrixLevel === 'theme'
        ? 'Theme Stage-2 Leadership'
        : state.matrixLevel === 'industry'
          ? 'Industry Stage-2 Leadership'
          : 'Sector Stage-2 Leadership';
    }
    if (els.ctrlLevel) {
      els.ctrlLevel.querySelectorAll('.sa-seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === state.matrixLevel);
      });
    }

    if (state.matrixLevel !== 'sector') {
      const tcsRows = state.tcsStageCache[state.matrixLevel];
      if (!Array.isArray(tcsRows)) {
        els.sectorMatrix.innerHTML = `<div style="padding:14px;font-size:11.5px;color:var(--sa-text-muted,#94a3b8);">Loading ${state.matrixLevel} stage leadership from India-TCS…</div>`;
        return;
      }
      if (els.activeSectorBar) {
        const gf = state.tcsGroupFilter && state.tcsGroupFilter.level === state.matrixLevel ? state.tcsGroupFilter : null;
        if (gf) {
          els.activeSectorBar.style.display = 'flex';
          if (els.activeSectorName) els.activeSectorName.textContent = gf.name;
          if (els.activeSectorStats) els.activeSectorStats.textContent = gf.statsText || '';
        } else {
          els.activeSectorBar.style.display = 'none';
        }
      }
      if (els.clearSectorBtn) {
        els.clearSectorBtn.style.display = (state.tcsGroupFilter || state.sectorFilter) ? 'inline-flex' : 'none';
      }
      els.sectorMatrix.innerHTML = tcsRows.slice(0, 60).map(r => {
        const activeCls = state.tcsGroupFilter && state.tcsGroupFilter.level === state.matrixLevel && state.tcsGroupFilter.slug === r.slug ? ' is-active' : '';
        const hCol = r.health === 'Strong' ? 'sa-pos' : (r.health === 'Weak' ? 'sa-neg' : '');
        return `
          <button type="button" class="sa-sec-row${activeCls}" data-tcs-level="${escHtml(state.matrixLevel)}" data-tcs-slug="${escHtml(r.slug)}" data-tcs-name="${escHtml(r.name)}" data-tcs-stats="${escHtml(`${r.stockCount} stocks · ${r.s2Pct}% S2 · ${r.s4Pct}% S4 · ${r.health}`)}" title="${escHtml(r.name)}: ${r.s2Count}/${r.stockCount} in Stage 2 (${r.health})">
            <span class="sa-sec-name">${escHtml(r.name)}</span>
            <span class="sa-sec-s2pct sa-mono">${Math.round(r.s2Pct)}%</span>
            <span class="sa-sec-bar" aria-hidden="true">
              <span class="sa-sec-bar-seg" style="width:${Number(r.s2Pct).toFixed(1)}%;background:var(--sa-s2)"></span>
              <span class="sa-sec-bar-seg" style="width:${Number(r.s1Pct).toFixed(1)}%;background:var(--sa-s1)"></span>
              <span class="sa-sec-bar-seg" style="width:${Number(r.s3Pct).toFixed(1)}%;background:var(--sa-s3)"></span>
              <span class="sa-sec-bar-seg" style="width:${Number(r.s4Pct).toFixed(1)}%;background:var(--sa-s4)"></span>
            </span>
            <span class="sa-sec-bo sa-mono">${r.stockCount}</span>
            <span class="sa-sec-ret sa-mono ${hCol}">${escHtml(r.health)}</span>
          </button>
        `;
      }).join('');
      return;
    }

    const bySec = new Map();
    for (const st of pool) {
      if (!bySec.has(st.sec)) {
        bySec.set(st.sec, { name: st.sec, total: 0, s1: 0, bo: 0, s2: 0, s3: 0, s4: 0, m1Sum: 0, m1Cnt: 0 });
      }
      const g = bySec.get(st.sec);
      g.total++;
      if (st.bo) { g.bo++; g.s2++; }
      else if (st.st === 2) g.s2++;
      else if (st.st === 1) g.s1++;
      else if (st.st === 3) g.s3++;
      else g.s4++;
      if (st.m1 !== null) { g.m1Sum += st.m1; g.m1Cnt++; }
    }

    const rows = Array.from(bySec.values()).map(g => ({
      ...g,
      s2Pct: (g.s2 / g.total) * 100,
      s1Pct: (g.s1 / g.total) * 100,
      boPct: (g.bo / g.total) * 100,
      s2PurePct: ((g.s2 - g.bo) / g.total) * 100,
      s3Pct: (g.s3 / g.total) * 100,
      s4Pct: (g.s4 / g.total) * 100,
      avgM1: g.m1Cnt > 0 ? g.m1Sum / g.m1Cnt : null
    }));

    rows.sort((a, b) => (b.s2Pct - a.s2Pct) || (b.bo - a.bo) || (b.total - a.total));

    // Update active sector banner
    if (els.activeSectorBar) {
      const activeRow = state.sectorFilter ? rows.find(r => r.name === state.sectorFilter) : null;
      if (activeRow) {
        els.activeSectorBar.style.display = 'flex';
        if (els.activeSectorName) els.activeSectorName.textContent = activeRow.name;
        if (els.activeSectorStats) {
          els.activeSectorStats.textContent = `${activeRow.total} stocks · ${activeRow.s2Pct.toFixed(0)}% Stage 2 · ${activeRow.bo} Fresh 1→2 · 1M Avg ${fmtPct(activeRow.avgM1, true)}`;
        }
      } else {
        els.activeSectorBar.style.display = 'none';
      }
    }

    els.sectorMatrix.innerHTML = rows.map(r => {
      const activeCls = state.sectorFilter === r.name ? ' is-active' : '';
      const retCls = (r.avgM1 ?? 0) >= 0 ? 'sa-pos' : 'sa-neg';
      return `
        <button type="button" class="sa-sec-row${activeCls}" data-sector="${escHtml(r.name)}" title="${escHtml(r.name)}: ${r.s2}/${r.total} in Stage 2 (${r.bo} fresh 1→2 breakouts)">
          <span class="sa-sec-name">${escHtml(r.name)}</span>
          <span class="sa-sec-s2pct sa-mono">${r.s2Pct.toFixed(0)}%</span>
          <span class="sa-sec-bar" aria-hidden="true">
            <span class="sa-sec-bar-seg" style="width:${r.boPct.toFixed(1)}%;background:var(--sa-bo)"></span>
            <span class="sa-sec-bar-seg" style="width:${r.s2PurePct.toFixed(1)}%;background:var(--sa-s2)"></span>
            <span class="sa-sec-bar-seg" style="width:${r.s1Pct.toFixed(1)}%;background:var(--sa-s1)"></span>
            <span class="sa-sec-bar-seg" style="width:${r.s3Pct.toFixed(1)}%;background:var(--sa-s3)"></span>
            <span class="sa-sec-bar-seg" style="width:${r.s4Pct.toFixed(1)}%;background:var(--sa-s4)"></span>
          </span>
          <span class="sa-sec-bo sa-mono">${r.bo > 0 ? `${r.bo} 1→2` : `${r.total}`}</span>
          <span class="sa-sec-ret sa-mono ${retCls}">${fmtPct(r.avgM1, true)}</span>
        </button>
      `;
    }).join('');
  }

  function ensureStageIndustrySelect() {
    let sel = document.getElementById('sa-industry-filter');
    if (sel) return sel;
    const rightBar = document.querySelector('#view-stage-analysis .sa-table-toolbar-right');
    const searchWrap = rightBar && rightBar.querySelector('.sa-search-wrap');
    if (!rightBar) return null;
    sel = document.createElement('select');
    sel.id = 'sa-industry-filter';
    sel.className = 'ms-tax-select';
    sel.setAttribute('aria-label', 'Filter by TradingView industry');
    sel.innerHTML = '<option value="ALL">All Industries</option>';
    if (searchWrap) rightBar.insertBefore(sel, searchWrap);
    else rightBar.appendChild(sel);
    sel.addEventListener('change', () => {
      sel.classList.toggle('has-value', sel.value !== 'ALL');
      renderAll();
    });
    return sel;
  }

  // ── Filterable & Sortable Stage Stock Table ──────────────────────────────
  function renderTable(pool) {
    if (!els.tbody) return;

    const indSel = ensureStageIndustrySelect();
    let industryFilter = indSel ? (indSel.value || 'ALL') : 'ALL';
    if (indSel && window.StockTaxonomy) {
      const secScoped = state.sectorFilter
        ? pool.filter(st => {
            const m = window.StockTaxonomy.getMeta(st.s);
            return ((m && m.r) || st.sec) === state.sectorFilter;
          })
        : pool;
      const counts = window.StockTaxonomy.countRowsByTaxonomy(secScoped, st => st.s, st => st.sec).byIndustry;
      industryFilter = window.StockTaxonomy.populateIndustrySelect(indSel, state.sectorFilter || 'ALL', industryFilter, {
        allLabel: 'All Industries',
        countsByIndustry: counts
      }) || 'ALL';
    }

    const q = state.searchQuery.trim().toUpperCase();
    const filtered = pool.filter(st => {
      const taxMeta = window.StockTaxonomy ? window.StockTaxonomy.getMeta(st.s) : null;
      const effSec = (taxMeta && taxMeta.r) || st.sec;
      if (state.sectorFilter && effSec !== state.sectorFilter) return false;
      if (state.tcsGroupFilter) {
        if (state.tcsGroupFilter.level === 'theme' && window.TcsStore) {
          const info = window.TcsStore.getStockThemes(st.s);
          if (!info || !info.slugs.includes(state.tcsGroupFilter.slug)) return false;
        } else if (state.tcsGroupFilter.level === 'industry') {
          const indName = (taxMeta && taxMeta.i) || st.ind || '';
          const indSlug = indName.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
          if (indSlug !== state.tcsGroupFilter.slug) return false;
        }
      }
      if (industryFilter !== 'ALL' && (!taxMeta || taxMeta.i !== industryFilter)) return false;
      if (state.stageFilter === 'breakout' && !st.bo) return false;
      if (['1', '2', '3', '4'].includes(state.stageFilter) && String(st.st) !== state.stageFilter) return false;
      if (!matchesConfluence(st)) return false;
      if (q && !st.s.includes(q) && !st.n.toUpperCase().includes(q) && !effSec.toUpperCase().includes(q) && !(taxMeta?.i || '').toUpperCase().includes(q)) return false;
      return true;
    });

    const dir = state.sortDir === 'asc' ? 1 : -1;
    const key = state.sortBy;
    filtered.sort((a, b) => {
      if (key === 's') return a.s.localeCompare(b.s) * dir;
      const av = a[key];
      const bv = b[key];
      const aNull = av === null || av === undefined;
      const bNull = bv === null || bv === undefined;
      if (aNull && bNull) return (b.mc || 0) - (a.mc || 0);
      if (aNull) return 1;
      if (bNull) return -1;
      if (av === bv) return (b.bSc || 0) - (a.bSc || 0);
      return (av > bv ? 1 : -1) * dir;
    });

    state.lastFiltered = filtered;

    // Update sort indicators on headers
    document.querySelectorAll('#view-stage-analysis .sa-sortable').forEach(th => {
      const isSorted = th.dataset.sort === state.sortBy;
      th.classList.toggle('is-sorted', isSorted);
    });

    if (els.tableShowing) {
      const showingCount = Math.min(state.visibleLimit, filtered.length);
      els.tableShowing.textContent = `Showing ${showingCount.toLocaleString('en-IN')} of ${filtered.length.toLocaleString('en-IN')} stocks`;
    }

    if (filtered.length === 0) {
      els.tbody.innerHTML = `
        <tr>
          <td colspan="10" class="sa-table-empty">
            <div>No NSE stocks match the current Stage, Sector, and Confluence filters.</div>
            <div class="sa-table-empty-actions">
              <button type="button" class="sa-action-btn sa-action-btn-primary" id="sa-reset-filters-inline">Reset Filters</button>
              <button type="button" class="sa-action-btn" id="sa-switch-all-inline">Switch to All NSE</button>
            </div>
          </td>
        </tr>`;
      if (els.tableFooter) els.tableFooter.style.display = 'none';
      const resetBtn = document.getElementById('sa-reset-filters-inline');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          state.stageFilter = 'all';
          state.sectorFilter = null;
          state.confluenceFilter = 'all';
          state.searchQuery = '';
          if (els.searchInput) els.searchInput.value = '';
          renderAll();
        });
      }
      const allBtn = document.getElementById('sa-switch-all-inline');
      if (allBtn) {
        allBtn.addEventListener('click', () => {
          state.universe = 'all';
          savePrefs();
          renderAll();
        });
      }
      return;
    }

    const slice = filtered.slice(0, state.visibleLimit);
    els.tbody.innerHTML = slice.map(st => {
      const d1Cls = (st.d1 ?? 0) >= 0 ? 'sa-pos' : 'sa-neg';
      const v200Cls = (st.v200 ?? 0) >= 0 ? 'sa-pos' : 'sa-neg';
      const v50Cls = (st.v50 ?? 0) >= 0 ? 'sa-pos' : 'sa-neg';
      const m1Cls = (st.m1 ?? 0) >= 0 ? 'sa-pos' : 'sa-neg';
      return `
        <tr data-sym="${escHtml(st.s)}">
          <td>
            <div class="sa-cell-stock">
              <span class="sa-cell-sym" title="Open ${escHtml(st.s)} in MomentumCharts (new tab)">${escHtml(st.s)}</span>
              <span class="sa-cell-sec">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(st.s, { fallbackSector: st.sec }) : escHtml(st.sec)}</span>
            </div>
          </td>
          <td class="sa-td-right">
            <div class="sa-cell-px sa-mono">
              <span class="sa-px-main">${fmtPrice(st.p)}</span>
              <span class="sa-px-chg ${d1Cls}">${fmtPct(st.d1, true)}</span>
            </div>
          </td>
          <td>${renderStageCellHtml(st)}</td>
          <td class="sa-td-right sa-mono ${v200Cls}">${fmtPct(st.v200, true)}</td>
          <td class="sa-td-right sa-mono ${v50Cls}">${fmtPct(st.v50, true)}</td>
          <td class="sa-td-right sa-mono ${m1Cls}">${fmtPct(st.m1, true)}</td>
          <td class="sa-td-right sa-mono">${st.rv !== null ? `${st.rv.toFixed(1)}x` : '—'}</td>
          <td class="sa-td-right sa-mono">${st.mcs !== null ? st.mcs.toFixed(0) : '—'}</td>
          <td>${renderConfluenceHtml(st)}</td>
          <td>${renderRiskTagsHtml(st.s)}</td>
        </tr>
      `;
    }).join('');

    if (els.tableFooter) {
      if (filtered.length > state.visibleLimit) {
        els.tableFooter.style.display = 'flex';
        if (els.loadMoreBtn) {
          const rem = filtered.length - state.visibleLimit;
          els.loadMoreBtn.textContent = `Show More Rows (${rem.toLocaleString('en-IN')} remaining)`;
        }
      } else {
        els.tableFooter.style.display = 'none';
      }
    }
  }

  function renderAll() {
    const { list: pool, excludedCount } = getUniversePool();
    syncControlsUI(excludedCount);
    renderCycleOverview(pool);
    renderBreakoutSpotlight(pool);
    renderSectorMatrix(pool);
    renderTable(pool);
  }

  function renderLoadingSkeleton() {
    if (els.spotlightGrid) {
      els.spotlightGrid.innerHTML = Array.from({ length: 4 }).map(() =>
        '<div class="sa-spot-card"><div class="sa-skel-line" style="width:55%"></div><div class="sa-skel-line" style="width:85%"></div><div class="sa-skel-line" style="width:70%"></div></div>'
      ).join('');
    }
    if (els.sectorMatrix) {
      els.sectorMatrix.innerHTML = Array.from({ length: 7 }).map(() =>
        '<div style="padding:8px"><div class="sa-skel-line" style="width:100%"></div></div>'
      ).join('');
    }
    if (els.tbody) {
      els.tbody.innerHTML = Array.from({ length: 8 }).map(() =>
        '<tr><td colspan="10"><div class="sa-skel-line" style="width:100%"></div></td></tr>'
      ).join('');
    }
  }

  // ── Network Fetch ────────────────────────────────────────────────────────
  async function fetchStageAnalysis(forceRefresh) {
    if (state.loading) return;
    const now = Date.now();
    if (!forceRefresh && state.stocks.length > 0 && (now - state.lastFetchedAt) < CLIENT_TTL_MS) {
      renderAll();
      return;
    }

    state.loading = true;
    if (els.refreshBtn) els.refreshBtn.classList.add('is-loading');
    if (state.stocks.length === 0) renderLoadingSkeleton();

    try {
      const riskPromise = (window.NseRisk && typeof window.NseRisk.ensureLoaded === 'function')
        ? window.NseRisk.ensureLoaded().catch(() => null)
        : Promise.resolve(null);

      const url = forceRefresh ? '/api/v1/stage-analysis?refresh=true' : '/api/v1/stage-analysis';
      const resp = await fetch(url, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (!data || !data.success || !Array.isArray(data.stocks)) {
        throw new Error(data?.error || 'Invalid Stage Analysis payload');
      }

      state.stocks = data.stocks;
      state.meta = data.meta || null;
      state.lastFetchedAt = Date.now();

      if (els.updatedAt && state.meta?.updatedAt) {
        const dt = new Date(state.meta.updatedAt);
        els.updatedAt.textContent = `Updated ${dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
      }

      renderAll();

      // Re-render cleanly once NseRisk finishes loading so tags & Exclude Risky stay exact
      riskPromise.then(() => {
        if (els.view && els.view.classList.contains('active') && state.stocks.length > 0) {
          renderAll();
        }
      });
    } catch (err) {
      console.error('[StageAnalysis] Load error:', err);
      if (els.tbody && state.stocks.length === 0) {
        els.tbody.innerHTML = '<tr><td colspan="10" class="sa-table-empty">Unable to load Stage Analysis data. Click Refresh to retry.</td></tr>';
      }
    } finally {
      state.loading = false;
      if (els.refreshBtn) els.refreshBtn.classList.remove('is-loading');
    }
  }

  // ── DOM Caching & Events ─────────────────────────────────────────────────
  function cacheDom() {
    els.view = document.getElementById('view-stage-analysis');
    els.ctrlLevel = document.getElementById('sa-ctrl-level');
    els.regimeLabel = document.getElementById('sa-regime-label');
    els.subtitleMeta = document.getElementById('sa-subtitle-meta');
    els.ctrlUniverse = document.getElementById('sa-ctrl-universe');
    els.excludeRiskyBtn = document.getElementById('sa-exclude-risky-btn');
    els.riskyExcludedCnt = document.getElementById('sa-risky-excluded-cnt');
    els.updatedAt = document.getElementById('sa-updated-at');
    els.refreshBtn = document.getElementById('sa-refresh-btn');

    els.cycleBar = document.getElementById('sa-cycle-bar');
    els.cycleLegend = document.getElementById('sa-cycle-legend');
    els.kpiGrid = document.getElementById('sa-kpi-grid');
    els.kpiPct1 = document.getElementById('sa-kpi-pct-1');
    els.kpiCnt1 = document.getElementById('sa-kpi-cnt-1');
    els.kpiSub1 = document.getElementById('sa-kpi-sub-1');
    els.kpiPct2 = document.getElementById('sa-kpi-pct-2');
    els.kpiCnt2 = document.getElementById('sa-kpi-cnt-2');
    els.kpiSub2 = document.getElementById('sa-kpi-sub-2');
    els.kpiPct3 = document.getElementById('sa-kpi-pct-3');
    els.kpiCnt3 = document.getElementById('sa-kpi-cnt-3');
    els.kpiSub3 = document.getElementById('sa-kpi-sub-3');
    els.kpiPct4 = document.getElementById('sa-kpi-pct-4');
    els.kpiCnt4 = document.getElementById('sa-kpi-cnt-4');
    els.kpiSub4 = document.getElementById('sa-kpi-sub-4');

    els.spotlightCount = document.getElementById('sa-spotlight-count');
    els.spotlightFilterBtn = document.getElementById('sa-spotlight-filter-btn');
    els.spotlightChartsBtn = document.getElementById('sa-spotlight-charts-btn');
    els.spotlightGrid = document.getElementById('sa-spotlight-grid');

    els.clearSectorBtn = document.getElementById('sa-clear-sector-btn');
    els.sectorMatrix = document.getElementById('sa-sector-matrix');
    els.activeSectorBar = document.getElementById('sa-active-sector-bar');
    els.activeSectorName = document.getElementById('sa-active-sector-name');
    els.activeSectorStats = document.getElementById('sa-active-sector-stats');
    els.activeSectorClear = document.getElementById('sa-active-sector-clear');

    els.ctrlStage = document.getElementById('sa-ctrl-stage');
    els.ctrlConfluence = document.getElementById('sa-ctrl-confluence');
    els.searchInput = document.getElementById('sa-search-input');
    els.reviewTableChartsBtn = document.getElementById('sa-review-table-charts-btn');
    els.tableShowing = document.getElementById('sa-table-showing');
    els.tbody = document.getElementById('sa-table-tbody');
    els.tableFooter = document.getElementById('sa-table-footer');
    els.loadMoreBtn = document.getElementById('sa-load-more-btn');
  }

  function applyStageFilter(val) {
    state.stageFilter = val;
    state.visibleLimit = PAGE_SIZE;
    if (val === 'breakout') {
      state.sortBy = 'bSc';
      state.sortDir = 'desc';
    } else if (val === '2') {
      state.sortBy = 'mcs';
      state.sortDir = 'desc';
    } else if (val === '1') {
      state.sortBy = 'v200';
      state.sortDir = 'desc';
    } else {
      state.sortBy = 'bSc';
      state.sortDir = 'desc';
    }
    renderAll();
  }

  function bindEvents() {
    const wireSeg = (container, cb) => {
      if (!container) return;
      container.addEventListener('click', (e) => {
        const btn = e.target.closest('.sa-seg-btn');
        if (!btn || !btn.dataset.val) return;
        cb(btn.dataset.val);
      });
    };

    wireSeg(els.ctrlUniverse, (val) => {
      if (state.universe === val) return;
      state.universe = val;
      state.visibleLimit = PAGE_SIZE;
      savePrefs();
      renderAll();
    });

    wireSeg(els.ctrlStage, (val) => {
      if (state.stageFilter === val) return;
      applyStageFilter(val);
    });

    wireSeg(els.ctrlConfluence, (val) => {
      if (state.confluenceFilter === val) return;
      state.confluenceFilter = val;
      state.visibleLimit = PAGE_SIZE;
      renderAll();
    });

    if (els.excludeRiskyBtn) {
      els.excludeRiskyBtn.addEventListener('click', () => {
        state.excludeRisky = !state.excludeRisky;
        state.visibleLimit = PAGE_SIZE;
        savePrefs();
        renderAll();
      });
    }

    if (els.refreshBtn) {
      els.refreshBtn.addEventListener('click', () => fetchStageAnalysis(true));
    }

    if (els.cycleBar) {
      els.cycleBar.addEventListener('click', (e) => {
        const seg = e.target.closest('.sa-bar-seg');
        if (!seg || !seg.dataset.stage) return;
        const next = state.stageFilter === seg.dataset.stage ? 'all' : seg.dataset.stage;
        applyStageFilter(next);
      });
    }

    if (els.kpiGrid) {
      els.kpiGrid.addEventListener('click', (e) => {
        const card = e.target.closest('.sa-kpi-card');
        if (!card || !card.dataset.stage) return;
        const next = state.stageFilter === card.dataset.stage ? 'all' : card.dataset.stage;
        applyStageFilter(next);
      });
    }

    if (els.spotlightFilterBtn) {
      els.spotlightFilterBtn.addEventListener('click', () => applyStageFilter('breakout'));
    }

    if (els.spotlightChartsBtn) {
      els.spotlightChartsBtn.addEventListener('click', () => {
        if (state.lastSpotlight.length > 0) {
          openQueueInCharts(state.lastSpotlight, state.lastSpotlight[0].s);
        }
      });
    }

    if (els.spotlightGrid) {
      els.spotlightGrid.addEventListener('click', (e) => {
        const card = e.target.closest('.sa-spot-card');
        if (!card || !card.dataset.sym) return;
        openQueueInCharts(state.lastSpotlight, card.dataset.sym);
      });
    }

    wireSeg(els.ctrlLevel, (val) => {
      if (state.matrixLevel === val) return;
      state.matrixLevel = val;
      state.sectorFilter = null;
      state.tcsGroupFilter = null;
      state.visibleLimit = PAGE_SIZE;
      if (val === 'sector') renderAll();
      else {
        renderAll();
        loadTcsStageGroups(val);
      }
    });

    if (els.sectorMatrix) {
      els.sectorMatrix.addEventListener('click', (e) => {
        const row = e.target.closest('.sa-sec-row');
        if (!row) return;
        if (row.dataset.tcsSlug) {
          const lvl = row.dataset.tcsLevel || 'theme';
          const sl = row.dataset.tcsSlug;
          if (state.tcsGroupFilter && state.tcsGroupFilter.level === lvl && state.tcsGroupFilter.slug === sl) {
            state.tcsGroupFilter = null;
          } else {
            state.tcsGroupFilter = {
              level: lvl,
              slug: sl,
              name: row.dataset.tcsName || sl,
              statsText: row.dataset.tcsStats || '',
            };
          }
          state.sectorFilter = null;
          state.visibleLimit = PAGE_SIZE;
          renderAll();
          return;
        }
        if (!row.dataset.sector) return;
        const sec = row.dataset.sector;
        state.sectorFilter = state.sectorFilter === sec ? null : sec;
        state.tcsGroupFilter = null;
        state.visibleLimit = PAGE_SIZE;
        renderAll();
      });
    }

    const clearSector = () => {
      state.sectorFilter = null;
      state.tcsGroupFilter = null;
      state.visibleLimit = PAGE_SIZE;
      renderAll();
    };
    if (els.clearSectorBtn) els.clearSectorBtn.addEventListener('click', clearSector);
    if (els.activeSectorClear) els.activeSectorClear.addEventListener('click', clearSector);

    if (els.searchInput) {
      let timer = null;
      els.searchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          state.searchQuery = els.searchInput.value || '';
          state.visibleLimit = PAGE_SIZE;
          renderAll();
        }, 110);
      });
    }

    if (els.reviewTableChartsBtn) {
      els.reviewTableChartsBtn.addEventListener('click', () => {
        if (state.lastFiltered.length > 0) {
          openQueueInCharts(state.lastFiltered, state.lastFiltered[0].s);
        }
      });
    }

    // Column sorting
    document.querySelectorAll('#view-stage-analysis .sa-sortable').forEach(th => {
      th.addEventListener('click', () => {
        const col = th.dataset.sort;
        if (!col) return;
        if (state.sortBy === col) {
          state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
        } else {
          state.sortBy = col;
          state.sortDir = col === 's' ? 'asc' : 'desc';
        }
        renderAll();
      });
    });

    if (els.tbody) {
      els.tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-sym]');
        if (!tr || !tr.dataset.sym) return;
        openQueueInCharts(state.lastFiltered, tr.dataset.sym);
      });
    }

    if (els.loadMoreBtn) {
      els.loadMoreBtn.addEventListener('click', () => {
        state.visibleLimit += PAGE_SIZE;
        renderAll();
      });
    }
  }

  function initStageAnalysisWorkspace() {
    if (!state.initialized) {
      cacheDom();
      if (!els.view) return;
      loadPrefs();
      bindEvents();
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
      state.initialized = true;
    }
    fetchStageAnalysis(false);
  }

  window.initStageAnalysisWorkspace = initStageAnalysisWorkspace;
  window.StageAnalysisBoard = {
    init: initStageAnalysisWorkspace,
    refresh: () => fetchStageAnalysis(true),
    filterStage: applyStageFilter
  };
})();
