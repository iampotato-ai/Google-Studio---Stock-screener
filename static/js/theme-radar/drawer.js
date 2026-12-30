/**
 * Theme Radar Persistent Right Execution Drawer, Alerts, Confluence,
 * Watchlist & Theme Brief Modals (Phase P2.2 + P2.3)
 */

import { state, isPinnedTheme, togglePinnedTheme } from './state.js';
import {
  toast,
  openChartForSymbol,
  postAiThemeName,
  fetchAlerts,
  postAlert,
  postEvalAlerts,
  postRearmAlert,
  deleteAlert,
  fetchConfluence,
  fetchWatchlists,
  postAddToWatchlist,
  postCreateWatchlist,
  fetchThemeBrief,
} from './api.js';
import {
  esc,
  fmtPct,
  fmtPrice,
  fmtDelta,
  pctClass,
  deltaCls,
  heatColor,
  lifeBadgeClass,
  entryWindowBadgeHtml,
  flipBadgeHtml,
  renderStagePill,
  renderTriggerTags,
  renderRiskTags,
  renderConfBadge,
  buildHeatSparklineSvg,
  buildMiniRrgSvg,
  buildFourPillarBarsHtml,
} from './formatters.js';

function getRrgItemForGroup(grp) {
  if (!grp || !state.rrgData?.items) return null;
  return state.rrgData.items.find(x => x.id === grp.id || x.name === grp.name) || null;
}

function getFundamentalsPill(sym) {
  const src = sym?.fundamentalsSource;
  if (src === 'quarterly') return '<span class="tr-fund-pill is-fq" title="Passed Tier 1 Quarterly YoY check">FQ</span>';
  if (src === 'ttm_fallback') return '<span class="tr-fund-pill is-ttm" title="Passed Tier 2 TTM YoY fallback (-5pt penalty)">TTM</span>';
  if (sym?.fundamentalsUnverified || src === 'none') return '<span class="tr-fund-pill is-unver" title="Fundamentals unverified (-15pt penalty)">UNVER</span>';
  return '';
}

function renderCoiledCard(c, queue) {
  const pivotStr = c.pivotPrice != null ? fmtPrice(c.pivotPrice) : '—';
  const stopStr = c.atrStopPrice != null ? fmtPrice(c.atrStopPrice) : '—';
  const riskStr = c.riskPct != null ? `-${Number(c.riskPct).toFixed(1)}%` : '—';
  const readiness = c.readinessScore ?? c.score ?? 0;
  return `
    <div class="tr-coil-card">
      <div class="tr-coil-top">
        <div class="tr-coil-sym-wrap">
          <button type="button" class="tr-sym-link" data-tr-chart="${esc(c.symbol)}" data-tr-q="${esc(queue.join(','))}">${esc(c.symbol)}</button>
          ${renderStagePill(c.subStage, c.isFreshStage2)}
          ${getFundamentalsPill(c)}
          ${renderRiskTags(c.riskTags, c.riskTier, c.reason)}
        </div>
        <div class="tr-coil-score" title="3-Gate Sympathy Readiness Score">
          <span class="tr-coil-score-lbl">Ready</span>
          <strong>${Math.round(readiness)}</strong>
        </div>
      </div>
      <div class="tr-coil-exec-grid">
        <div class="tr-coil-metric"><span>Pivot (10D)</span><strong>${pivotStr}</strong></div>
        <div class="tr-coil-metric"><span>2.2×ATR Stop</span><strong class="tr-neg">${stopStr}</strong></div>
        <div class="tr-coil-metric"><span>Risk</span><strong class="tr-neg">${riskStr}</strong></div>
        <div class="tr-coil-metric"><span>1M / vs20D</span><strong>${fmtPct(c.ret1m)} · ${fmtPct(c.pctVs20 ?? c.pctVs50)}</strong></div>
      </div>
      <div class="tr-coil-foot">
        <span class="tr-coil-reason" title="${esc(c.reason || '')}">${esc(c.reason || '3-Gate coiled base')}</span>
        <div class="tr-coil-actions">
          <button type="button" class="tr-mini-action" data-tr-chart="${esc(c.symbol)}" data-tr-q="${esc(queue.join(','))}">Chart</button>
          <button type="button" class="tr-mini-action is-wl" data-tr-wl-sym="${esc(c.symbol)}">+ WL</button>
        </div>
      </div>
    </div>
  `;
}

function renderStockRowHtml(s, queue) {
  const confBadge = renderConfBadge(s.symbol, state.confBySymbol);
  const trigs = renderTriggerTags(s.triggers);
  const dimCls = state.cleanOnly && s.isRisky ? 'is-dim-risk' : '';
  return `
    <div class="tr-dr-stock-row ${dimCls}">
      <div class="tr-dr-stock-main">
        <div class="tr-dr-sym-line">
          <button type="button" class="tr-sym-link" data-tr-chart="${esc(s.symbol)}" data-tr-q="${esc(queue.join(','))}">${esc(s.symbol)}</button>
          ${renderStagePill(s.subStage, s.isFreshStage2)}
          ${trigs}
          ${confBadge}
          ${renderRiskTags(s.riskTags, s.riskTier, s.riskSummary)}
        </div>
        <div class="tr-dr-sub-line">${esc(s.name || s.symbol)}${s.productsSnippet ? ` · ${esc(s.productsSnippet.slice(0, 68))}` : ''}</div>
      </div>
      <div class="tr-dr-stock-nums">
        <span class="${pctClass(s.ret1m)}">${fmtPct(s.ret1m)}</span>
        <span class="tr-muted">${s.rvol != null ? `${Number(s.rvol).toFixed(1)}×` : '—'}</span>
      </div>
    </div>
  `;
}

export function renderExecutionDrawer(grp, { onPinToggle, onRefreshTable, onJumpToSearch } = {}) {
  const card = document.getElementById('tr-drill-card');
  if (!card) return;
  if (!grp) {
    card.innerHTML = '<div class="tr-drill-empty">Select a theme row on the left to inspect its 4-pillar heat score (45/30/15/10), RRG position, surging leaders, and 3-gate coiled laggards.</div>';
    return;
  }

  const pinned = isPinnedTheme(grp.id);
  const rrgItem = getRrgItemForGroup(grp);
  const coiled = Array.isArray(grp.qualifiedLaggards) && grp.qualifiedLaggards.length
    ? grp.qualifiedLaggards
    : (grp.sympathyQueue || []);
  const allStocks = Array.isArray(grp.stocks) ? grp.stocks : [];
  const leaders = allStocks
    .filter(s => s.isSurging || s.triggerCount > 0 || (s.ret1m != null && s.ret1m >= 8))
    .sort((a, b) => (b.triggerCount - a.triggerCount) || ((b.ret1m ?? -99) - (a.ret1m ?? -99)));
  const qFilter = (state.drawerSearch || '').trim().toLowerCase();
  const filteredAll = allStocks.filter(s => {
    if (state.drawerMode === 'coiled') return coiled.some(c => c.symbol === s.symbol);
    if (state.drawerMode === 'leaders') return leaders.some(l => l.symbol === s.symbol);
    return true;
  }).filter(s => {
    if (!qFilter) return true;
    return `${s.symbol} ${s.name || ''} ${s.productsSnippet || ''}`.toLowerCase().includes(qFilter);
  });

  const coiledSyms = coiled.map(c => c.symbol);
  const allSyms = allStocks.map(s => s.symbol);
  const leaderQueue = leaders.map(s => s.symbol);

  const aiHtml = grp.aiTheme
    ? `
      <div class="tr-ai-box">
        <div class="tr-ai-theme-title">${esc(grp.aiTheme.theme_label || grp.name)}</div>
        <div class="tr-ai-thesis">${esc(grp.aiTheme.thesis || '')}</div>
        ${Array.isArray(grp.aiTheme.value_chain_keywords) && grp.aiTheme.value_chain_keywords.length
          ? `<div class="tr-ai-kws">${grp.aiTheme.value_chain_keywords.slice(0, 6).map(k => `<button type="button" class="tr-mini-kw" data-tr-kw="${esc(k)}">${esc(k)}</button>`).join('')}</div>`
          : ''}
      </div>
    `
    : '';

  const spark = buildHeatSparklineSvg(grp.heatHistory, grp.heatDelta7d, 108, 28);
  const miniRrg = buildMiniRrgSvg(rrgItem);
  const heatCol = heatColor(grp.heatScore);

  card.innerHTML = `
    <div class="tr-dr-head">
      <div class="tr-dr-head-main">
        <div class="tr-dr-title-row">
          <button type="button" class="tr-pin-btn ${pinned ? 'is-pinned' : ''}" id="tr-dr-pin-btn" title="${pinned ? 'Unpin theme' : 'Pin theme'}">${pinned ? '★' : '☆'}</button>
          <h3 class="tr-drill-title">${esc(grp.aiTheme?.theme_label || grp.name)}</h3>
        </div>
        <div class="tr-dr-badges">
          <span class="tr-life-pill ${lifeBadgeClass(grp.lifecycle)}">${esc(grp.lifecycle)}</span>
          ${entryWindowBadgeHtml(grp.entryWindow, grp.qualifiedLaggardCount ?? coiled.length, grp.pctWithin6PctOf20Dma)}
          ${rrgItem ? flipBadgeHtml(rrgItem.flipStatus) : ''}
          <span class="tr-muted">${esc(grp.parentSector)} · ${grp.stockCount} stocks</span>
        </div>
      </div>
      <div class="tr-dr-heat-orb" style="border-color:${heatCol}; color:${heatCol};">
        <strong>${Math.round(grp.heatScore)}</strong>
        <span>HEAT</span>
      </div>
    </div>

    <div class="tr-dr-actions">
      <button type="button" class="tr-exec-btn is-alert" id="tr-dr-alert-btn">+ Alert</button>
      <button type="button" class="tr-exec-btn is-brief" id="tr-dr-brief-btn">PDF Brief</button>
      <button type="button" class="tr-exec-btn" id="tr-dr-ainame-btn" ${state.aiNaming ? 'disabled' : ''}>${state.aiNaming ? 'Naming…' : 'AI Name'}</button>
      <button type="button" class="tr-exec-btn is-primary" id="tr-dr-wl-btn">+ Watchlist</button>
    </div>

    ${aiHtml}

    <div class="tr-dr-pillars-card">
      <div class="tr-dr-sec-hdr">
        <span>4-Pillar Heat Score</span>
        <span class="tr-muted">45 / 30 / 15 / 10</span>
      </div>
      ${buildFourPillarBarsHtml(grp.heatBreakdown)}
    </div>

    <div class="tr-dr-visual-strip">
      <div class="tr-dr-vis-box">
        <div class="tr-dr-vis-lbl">Breadth &amp; 20D Heat ${grp.heatDelta7d != null ? `<em class="${deltaCls(grp.heatDelta7d)}">${fmtDelta(grp.heatDelta7d)} (7D)</em>` : ''}</div>
        <div class="tr-dr-vis-body">
          ${spark || '<span class="tr-muted">No snapshot history yet</span>'}
          <div class="tr-dr-vis-stats">
            <span>&gt;50D <strong>${Math.round(grp.breadth50Pct ?? 0)}%</strong></span>
            <span>&gt;20D <strong>${Math.round(grp.breadth20Pct ?? 0)}%</strong></span>
          </div>
        </div>
      </div>
      <div class="tr-dr-vis-box">
        <div class="tr-dr-vis-lbl">RRG Position ${rrgItem ? `<em>${esc(rrgItem.quadrant)}</em>` : ''}</div>
        <div class="tr-dr-vis-body is-center">
          ${miniRrg || '<span class="tr-muted">Open Lab to load RRG</span>'}
        </div>
      </div>
    </div>

    <div class="tr-dr-section">
      <div class="tr-dr-sec-hdr">
        <span>3-Gate Coiled Laggards (${coiled.length})</span>
        ${coiled.length ? `<button type="button" class="tr-mini-action is-wl" id="tr-dr-wl-coiled-btn">+ WL Coiled (${coiled.length})</button>` : ''}
      </div>
      ${coiled.length
        ? `<div class="tr-coil-list">${coiled.slice(0, 6).map(c => renderCoiledCard(c, coiledSyms)).join('')}</div>`
        : `<div class="tr-dr-note">${grp.heatScore >= 65 || grp.lifecycle === 'Emerging' || grp.lifecycle === 'Accelerating' ? 'No laggards currently pass all 3 technical/fundamental/purity gates.' : 'Sympathy queue suppressed on non-hot/cooling themes (P2.1 calibration).'}</div>`}
    </div>

    <div class="tr-dr-section">
      <div class="tr-dr-sec-hdr">
        <span>Surging Leaders (${leaders.length})</span>
        <div class="tr-dr-mode-pills">
          <button type="button" class="tr-dr-mode-btn ${state.drawerMode === 'all' ? 'active' : ''}" data-dr-mode="all">All (${allStocks.length})</button>
          <button type="button" class="tr-dr-mode-btn ${state.drawerMode === 'leaders' ? 'active' : ''}" data-dr-mode="leaders">Leaders (${leaders.length})</button>
        </div>
      </div>
      <input type="search" id="tr-dr-search" class="tr-input tr-dr-search" value="${esc(state.drawerSearch)}" placeholder="Filter constituents…" />
      <div class="tr-dr-stock-list">
        ${filteredAll.slice(0, 28).map(s => renderStockRowHtml(s, state.drawerMode === 'leaders' ? leaderQueue : allSyms)).join('') || '<div class="tr-dr-note">No matching constituents.</div>'}
      </div>
    </div>
  `;

  document.getElementById('tr-dr-pin-btn')?.addEventListener('click', () => {
    const nowPinned = togglePinnedTheme(grp.id);
    toast(nowPinned ? `Pinned ${grp.name}` : `Unpinned ${grp.name}`, 'info');
    if (typeof onPinToggle === 'function') onPinToggle();
    if (typeof onRefreshTable === 'function') onRefreshTable();
    renderExecutionDrawer(grp, { onPinToggle, onRefreshTable, onJumpToSearch });
  });

  document.getElementById('tr-dr-alert-btn')?.addEventListener('click', () => toggleAlertsDrawer(true, grp.id));
  document.getElementById('tr-dr-brief-btn')?.addEventListener('click', () => openThemeBriefModal({ type: 'subtheme', id: grp.id, label: grp.name }));
  document.getElementById('tr-dr-wl-btn')?.addEventListener('click', () => openWatchlistModal(grp.aiTheme?.theme_label || grp.name, allSyms.slice(0, 30), `${grp.stockCount} theme stocks`));
  document.getElementById('tr-dr-wl-coiled-btn')?.addEventListener('click', () => openWatchlistModal(`${grp.name} Coiled`, coiledSyms, `${coiledSyms.length} 3-gate sympathy setups`));

  document.getElementById('tr-dr-ainame-btn')?.addEventListener('click', async () => {
    state.aiNaming = true;
    renderExecutionDrawer(grp, { onPinToggle, onRefreshTable, onJumpToSearch });
    try {
      const json = await postAiThemeName({
        groupId: grp.id,
        industry: grp.name,
        parentSector: grp.parentSector,
        topSymbols: allStocks.slice(0, 12).map(s => s.symbol),
      });
      if (json?.aiTheme) {
        grp.aiTheme = json.aiTheme;
        toast(`Decoded theme: ${json.aiTheme.theme_label}`, 'success');
      }
    } catch (err) {
      toast(err?.message || 'AI naming failed', 'error');
    } finally {
      state.aiNaming = false;
      renderExecutionDrawer(grp, { onPinToggle, onRefreshTable, onJumpToSearch });
      if (typeof onRefreshTable === 'function') onRefreshTable();
    }
  });

  card.querySelectorAll('[data-dr-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.drawerMode = btn.getAttribute('data-dr-mode') || 'all';
      renderExecutionDrawer(grp, { onPinToggle, onRefreshTable, onJumpToSearch });
    });
  });

  document.getElementById('tr-dr-search')?.addEventListener('input', e => {
    state.drawerSearch = e.target.value || '';
    renderExecutionDrawer(grp, { onPinToggle, onRefreshTable, onJumpToSearch });
    const nextInput = document.getElementById('tr-dr-search');
    if (nextInput) {
      nextInput.focus();
      const len = nextInput.value.length;
      try { nextInput.setSelectionRange(len, len); } catch { /* ignore */ }
    }
  });

  card.querySelectorAll('[data-tr-chart]').forEach(btn => {
    btn.addEventListener('click', () => {
      const sym = btn.getAttribute('data-tr-chart');
      const q = (btn.getAttribute('data-tr-q') || '').split(',').filter(Boolean);
      openChartForSymbol(sym, q);
    });
  });

  card.querySelectorAll('[data-tr-wl-sym]').forEach(btn => {
    btn.addEventListener('click', () => {
      const sym = btn.getAttribute('data-tr-wl-sym');
      if (sym) openWatchlistModal(`${grp.name} Coiled`, [sym], `Add ${sym}`);
    });
  });

  card.querySelectorAll('[data-tr-kw]').forEach(btn => {
    btn.addEventListener('click', () => {
      const kw = btn.getAttribute('data-tr-kw');
      if (kw && typeof onJumpToSearch === 'function') onJumpToSearch(kw);
    });
  });
}

/* ── Alerts Drawer ── */

function alertConditionLabel(type, threshold) {
  if (type === 'THEME_HEAT_ABOVE') return `Heat ≥ ${threshold ?? 60}`;
  if (type === 'THEME_EARLY_FLIP') return 'RRG Early Flip';
  if (type === 'THEME_BREADTH_THRUST') return 'Breadth Thrust (>50D)';
  return String(type || '');
}

export function updateAlertsBadge() {
  const badge = document.getElementById('tr-alerts-badge');
  if (!badge) return;
  const fired = (state.alerts || []).filter(a => !a.isActive && a.lastTriggered).length;
  const total = (state.alerts || []).length;
  if (total === 0) {
    badge.style.display = 'none';
    return;
  }
  badge.style.display = 'inline-flex';
  badge.textContent = fired > 0 ? `${fired}!` : String(total);
}

function syncAlertScopeOptions() {
  const sel = document.getElementById('tr-alert-scope');
  if (!sel) return;
  const current = sel.value || '*';
  const themes = state.overview?.themes || [];
  sel.innerHTML = `<option value="*">Any Sub-Theme (*)</option>${themes.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}`;
  if (Array.from(sel.options).some(o => o.value === current)) sel.value = current;
}

function syncAlertThresholdVisibility() {
  const cond = document.getElementById('tr-alert-cond')?.value;
  const inp = document.getElementById('tr-alert-thresh');
  if (inp) inp.style.display = cond === 'THEME_HEAT_ABOVE' ? 'inline-block' : 'none';
}

export function renderAlertsDrawer() {
  const listEl = document.getElementById('tr-alerts-list');
  const bannerEl = document.getElementById('tr-alerts-eval-banner');
  updateAlertsBadge();

  if (bannerEl) {
    const ev = state.alertsEvalResult;
    if (!ev) {
      bannerEl.style.display = 'none';
      bannerEl.textContent = '';
    } else if (ev.triggered && ev.triggered.length > 0) {
      bannerEl.style.display = 'block';
      bannerEl.classList.remove('is-quiet');
      const names = ev.triggered.slice(0, 4).map(m => `${m.themeName} (${m.detail})`).join(' · ');
      bannerEl.innerHTML = `<strong>Triggered ${ev.triggered.length}:</strong> ${esc(names)}`;
    } else {
      bannerEl.style.display = 'block';
      bannerEl.classList.add('is-quiet');
      bannerEl.textContent = `Checked ${ev.checkedCount || 0} active rules — no new triggers right now.`;
    }
  }
  if (!listEl) return;
  const rows = state.alerts || [];
  if (!rows.length) {
    listEl.innerHTML = '<div class="tr-alerts-empty">No theme alerts configured yet.</div>';
    return;
  }
  listEl.innerHTML = rows.map(a => {
    const ts = a.lastTriggered ? `Fired ${new Date(a.lastTriggered).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}` : '';
    return `
      <div class="tr-alert-row ${a.isActive ? '' : 'is-triggered'}">
        <div class="tr-alert-row-main">
          <span class="tr-alert-status ${a.isActive ? 'is-armed' : 'is-fired'}">${a.isActive ? 'Armed' : 'Triggered'}</span>
          <span class="tr-alert-scope-lbl">${esc(a.themeLabel || a.themeId)}</span>
          <span class="tr-alert-cond-lbl">${esc(alertConditionLabel(a.conditionType, a.threshold))}</span>
          ${ts ? `<span class="tr-alert-time">${esc(ts)}</span>` : ''}
        </div>
        <div class="tr-alert-row-actions">
          ${!a.isActive ? `<button type="button" class="tr-exec-btn is-xs" data-tr-alert-rearm="${a.id}">Re-arm</button>` : ''}
          <button type="button" class="tr-exec-btn is-xs is-danger" data-tr-alert-del="${a.id}">Delete</button>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('[data-tr-alert-rearm]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await postRearmAlert(btn.getAttribute('data-tr-alert-rearm'));
        await loadThemeAlerts();
      } catch (e) { toast(e?.message || 'Re-arm failed', 'error'); }
    });
  });
  listEl.querySelectorAll('[data-tr-alert-del]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await deleteAlert(btn.getAttribute('data-tr-alert-del'));
        await loadThemeAlerts();
      } catch (e) { toast(e?.message || 'Delete failed', 'error'); }
    });
  });
}

export async function loadThemeAlerts() {
  try {
    const json = await fetchAlerts();
    if (Array.isArray(json?.alerts)) state.alerts = json.alerts;
  } catch { /* silent */ }
  renderAlertsDrawer();
}

export function toggleAlertsDrawer(forceOpen, prefillThemeId) {
  const drawer = document.getElementById('tr-alerts-drawer');
  const btn = document.getElementById('tr-alerts-btn');
  if (!drawer) return;
  const next = typeof forceOpen === 'boolean' ? forceOpen : !state.alertsOpen;
  state.alertsOpen = next;
  drawer.style.display = next ? 'flex' : 'none';
  btn?.classList.toggle('is-open', next);
  if (next) {
    if (state.confOpen) toggleConfluenceDrawer(false);
    syncAlertScopeOptions();
    if (prefillThemeId) {
      const sel = document.getElementById('tr-alert-scope');
      if (sel && Array.from(sel.options).some(o => o.value === prefillThemeId)) sel.value = prefillThemeId;
    }
    syncAlertThresholdVisibility();
    loadThemeAlerts();
  }
}

/* ── Confluence Drawer ── */

export function updateConfluenceBadge() {
  const badge = document.getElementById('tr-conf-badge');
  if (!badge) return;
  const n = state.confData?.kpis?.totalMultiEngine || 0;
  if (n <= 0) {
    badge.style.display = 'none';
    return;
  }
  badge.style.display = 'inline-flex';
  badge.textContent = String(n);
}

function filteredConfluenceEntries() {
  const entries = state.confData?.entries || [];
  const f = state.confFilter || 'all';
  if (f === 'triple') return entries.filter(e => e.engineCount >= 3);
  if (f === 'tight') return entries.filter(e => e.isTightBase);
  if (f === 'early_flip') return entries.filter(e => e.signals?.some(s => s.key === 'early_flip'));
  if (f === 'cross') return entries.filter(e => e.isCrossSectorCluster);
  return entries;
}

export function renderConfluenceDrawer() {
  const tbody = document.getElementById('tr-conf-tbody');
  const meta = document.getElementById('tr-conf-meta');
  updateConfluenceBadge();
  if (!tbody) return;
  const k = state.confData?.kpis;
  if (meta && k) {
    meta.textContent = `${k.totalMultiEngine} multi-engine stocks · ${k.triplePlusCount} triple+ · ${k.tightConfluenceCount} tight bases`;
  }
  const rows = filteredConfluenceEntries();
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="tr-empty-cell">No confluence setups match this filter.</td></tr>';
    return;
  }
  const queue = rows.map(r => r.symbol);
  tbody.innerHTML = rows.slice(0, 60).map(r => `
    <tr>
      <td>
        <button type="button" class="tr-sym-link" data-tr-chart="${esc(r.symbol)}">${esc(r.symbol)}</button>
        <div class="tr-muted" style="font-size:0.65rem;">${esc(r.industry || r.sector || '')}</div>
      </td>
      <td><span class="tr-conf-badge is-c${Math.min(4, Math.max(2, r.engineCount))}">${r.engineCount}×</span></td>
      <td><div class="tr-conf-sigs">${(r.signals || []).map(s => `<span class="tr-conf-sig is-${esc(s.key)}" title="${esc(s.detail || '')}">${esc(s.label)}</span>`).join('')}</div></td>
      <td class="num ${pctClass(r.ret1m)}">${fmtPct(r.ret1m)}</td>
      <td class="num">${r.rvol != null ? `${Number(r.rvol).toFixed(1)}×` : '—'}</td>
      <td class="num">${r.range10Pct != null ? `${Number(r.range10Pct).toFixed(1)}%` : '—'}</td>
      <td class="num"><strong>${Math.round(r.convictionScore || 0)}</strong></td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-tr-chart]').forEach(btn => {
    btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-tr-chart'), queue));
  });
}

export async function loadConfluenceData(force = false) {
  try {
    const json = await fetchConfluence(force);
    state.confData = json;
    state.confBySymbol = json?.bySymbol || {};
    updateConfluenceBadge();
    if (state.confOpen) renderConfluenceDrawer();
    return json;
  } catch (err) {
    if (force) toast(err?.message || 'Confluence refresh failed', 'error');
    return null;
  }
}

export function toggleConfluenceDrawer(forceOpen) {
  const drawer = document.getElementById('tr-conf-drawer');
  const btn = document.getElementById('tr-conf-btn');
  if (!drawer) return;
  const next = typeof forceOpen === 'boolean' ? forceOpen : !state.confOpen;
  state.confOpen = next;
  drawer.style.display = next ? 'flex' : 'none';
  btn?.classList.toggle('is-open', next);
  if (next) {
    if (state.alertsOpen) toggleAlertsDrawer(false);
    if (!state.confData) loadConfluenceData(false);
    else renderConfluenceDrawer();
  }
}

/* ── Watchlist Modal ── */

export async function openWatchlistModal(sectionName, symbols, subtitle) {
  const modal = document.getElementById('tr-wl-modal');
  const sel = document.getElementById('tr-wl-select');
  const secInp = document.getElementById('tr-wl-section-name');
  const sub = document.getElementById('tr-wl-modal-sub');
  const count = document.getElementById('tr-wl-preview-count');
  const chips = document.getElementById('tr-wl-chip-list');
  const fb = document.getElementById('tr-wl-feedback');
  const openLink = document.getElementById('tr-wl-open-link');
  const cleanSyms = [...new Set((symbols || []).map(s => String(s || '').trim().toUpperCase()).filter(Boolean))];
  if (!modal || !cleanSyms.length) {
    toast('No symbols to add to watchlist.', 'info');
    return;
  }
  state.wlPendingSymbols = cleanSyms;
  if (secInp) secInp.value = String(sectionName || 'Theme Radar').slice(0, 80);
  if (sub) sub.textContent = subtitle || 'Creates or appends to a named watchlist section.';
  if (count) count.textContent = `${cleanSyms.length} symbol${cleanSyms.length === 1 ? '' : 's'}`;
  if (chips) {
    chips.innerHTML = cleanSyms.slice(0, 24).map(s => `<span class="tr-wl-chip">${esc(s)}</span>`).join('') +
      (cleanSyms.length > 24 ? `<span class="tr-wl-chip is-more">+${cleanSyms.length - 24} more</span>` : '');
  }
  if (fb) { fb.style.display = 'none'; fb.textContent = ''; fb.classList.remove('is-error'); }
  if (openLink) openLink.style.display = 'none';
  const newWrap = document.getElementById('tr-wl-new-wrap');
  if (newWrap) newWrap.style.display = 'none';
  modal.style.display = 'flex';

  state.wlLists = await fetchWatchlists();
  if (sel) {
    sel.innerHTML = state.wlLists.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('') +
      '<option value="__new__">+ Create new watchlist…</option>';
    if (!state.wlLists.length && newWrap) newWrap.style.display = 'flex';
  }
}

/* ── Theme Brief Modal ── */

function renderBriefBody(b) {
  const kpis = Array.isArray(b.kpis) ? b.kpis : [];
  const kpiHtml = kpis.length
    ? `<div class="tr-brief-kpis">${kpis.slice(0, 4).map(k => `<div class="tr-brief-kpi is-tone-${esc(k.tone || 'blue')}"><span>${esc(k.label)}</span><strong>${esc(k.value)}</strong></div>`).join('')}</div>`
    : '';
  const summaryHtml = b.summary
    ? `<div class="tr-brief-thesis"><div class="tr-brief-thesis-hdr"><strong>${esc(b.subtitle || 'Executive Thesis')}</strong></div><p class="tr-brief-thesis-body">${esc(b.summary)}</p></div>`
    : '';
  const rows = Array.isArray(b.rows) ? b.rows : [];
  const tableHtml = rows.length
    ? `
      <div class="tr-brief-card tr-brief-table-card">
        <div class="tr-brief-card-hdr"><span>Constituents (${rows.length})</span></div>
        <div class="tr-brief-table-wrap">
          <table class="tr-brief-table">
            <thead><tr><th>Symbol</th><th class="is-num">1M</th><th class="is-num">RVOL</th><th>Note</th></tr></thead>
            <tbody>
              ${rows.slice(0, 25).map(r => `
                <tr>
                  <td class="tr-brief-sym-cell"><button type="button" class="tr-brief-sym-btn" data-brief-chart="${esc(r.symbol)}">${esc(r.symbol)}</button><span class="tr-brief-sym-name">${esc(r.name || r.industry || '')}</span></td>
                  <td class="is-num ${r.ret1m != null && r.ret1m > 0 ? 'tr-brief-ret is-pos' : r.ret1m != null && r.ret1m < 0 ? 'tr-brief-ret is-neg' : 'tr-brief-ret is-flat'}">${fmtPct(r.ret1m)}</td>
                  <td class="is-num tr-brief-rvol">${r.rvol != null ? `${Number(r.rvol).toFixed(1)}×` : '—'}</td>
                  <td class="tr-brief-meta-txt">${esc(r.note || r.industry || '')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `
    : '';
  return `${kpiHtml}${summaryHtml}${tableHtml}`;
}

export async function openThemeBriefModal(target) {
  const modal = document.getElementById('tr-brief-modal');
  const titleEl = document.getElementById('tr-brief-modal-title');
  const badgeEl = document.getElementById('tr-brief-modal-badge');
  const subEl = document.getElementById('tr-brief-modal-sub');
  const tsEl = document.getElementById('tr-brief-modal-ts');
  const bodyEl = document.getElementById('tr-brief-modal-body');
  const copyBtn = document.getElementById('tr-brief-copy-btn');
  if (!modal || !target?.id) return;

  state.briefTarget = target;
  state.briefData = null;
  if (titleEl) titleEl.textContent = target.label || 'Theme Brief';
  if (badgeEl) badgeEl.style.display = 'none';
  if (subEl) subEl.textContent = 'Building live summary & Confluence check…';
  if (tsEl) tsEl.textContent = '';
  if (bodyEl) bodyEl.innerHTML = '<div class="tr-empty-cell">Compiling theme brief…</div>';
  if (copyBtn) copyBtn.disabled = true;
  modal.style.display = 'flex';

  try {
    const json = await fetchThemeBrief(target.type || 'subtheme', target.id);
    const b = json?.brief;
    if (!b) throw new Error('Empty brief payload');
    state.briefData = b;
    if (titleEl) titleEl.textContent = b.title || target.label;
    if (badgeEl && b.badge) {
      badgeEl.textContent = b.badge;
      badgeEl.className = 'tr-brief-badge is-emerald';
      badgeEl.style.display = 'inline-flex';
    }
    if (subEl) subEl.textContent = b.subtitle || '';
    if (tsEl && b.generatedAt) tsEl.textContent = `Generated ${String(b.generatedAt).slice(0, 16).replace('T', ' ')} UTC`;
    if (bodyEl) {
      bodyEl.innerHTML = renderBriefBody(b);
      const q = (b.rows || []).map(r => r.symbol).filter(Boolean);
      bodyEl.querySelectorAll('[data-brief-chart]').forEach(btn => {
        btn.addEventListener('click', () => {
          modal.style.display = 'none';
          openChartForSymbol(btn.getAttribute('data-brief-chart'), q);
        });
      });
    }
    if (copyBtn) copyBtn.disabled = false;
  } catch (err) {
    if (subEl) subEl.textContent = 'Failed to build brief preview';
    if (bodyEl) bodyEl.innerHTML = `<div class="tr-empty-cell">${esc(err?.message || err)}</div>`;
  }
}

export function bindDrawerHandlers() {
  document.getElementById('tr-alerts-btn')?.addEventListener('click', () => toggleAlertsDrawer());
  document.getElementById('tr-alerts-close-btn')?.addEventListener('click', () => toggleAlertsDrawer(false));
  document.getElementById('tr-alert-cond')?.addEventListener('change', syncAlertThresholdVisibility);
  document.getElementById('tr-alert-add-btn')?.addEventListener('click', async () => {
    const scope = document.getElementById('tr-alert-scope')?.value || '*';
    const cond = document.getElementById('tr-alert-cond')?.value || 'THEME_HEAT_ABOVE';
    const thresh = Number(document.getElementById('tr-alert-thresh')?.value || 60);
    const themeLabel = (state.overview?.themes || []).find(t => t.id === scope)?.name || (scope === '*' ? 'Any Sub-Theme' : scope);
    try {
      await postAlert({ themeId: scope, themeLabel, conditionType: cond, threshold: cond === 'THEME_HEAT_ABOVE' ? thresh : null });
      toast('Theme alert added.', 'success');
      await loadThemeAlerts();
    } catch (e) { toast(e?.message || 'Failed to add alert', 'error'); }
  });
  document.getElementById('tr-alert-eval-btn')?.addEventListener('click', async () => {
    try {
      state.alertsEvalResult = await postEvalAlerts();
      await loadThemeAlerts();
    } catch (e) { toast(e?.message || 'Alert evaluation failed', 'error'); }
  });

  document.getElementById('tr-conf-btn')?.addEventListener('click', () => toggleConfluenceDrawer());
  document.getElementById('tr-conf-close-btn')?.addEventListener('click', () => toggleConfluenceDrawer(false));
  document.getElementById('tr-conf-refresh-btn')?.addEventListener('click', () => loadConfluenceData(true));
  document.getElementById('tr-conf-wl-btn')?.addEventListener('click', () => {
    const syms = filteredConfluenceEntries().map(r => r.symbol).slice(0, 40);
    openWatchlistModal(`Confluence (${state.confFilter})`, syms, `${syms.length} multi-engine stocks`);
  });
  document.querySelectorAll('#tr-conf-filters [data-conf-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.confFilter = btn.getAttribute('data-conf-filter') || 'all';
      document.querySelectorAll('#tr-conf-filters [data-conf-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderConfluenceDrawer();
    });
  });

  // Watchlist modal
  const wlModal = document.getElementById('tr-wl-modal');
  const closeWl = () => { if (wlModal) wlModal.style.display = 'none'; };
  document.getElementById('tr-wl-close-btn')?.addEventListener('click', closeWl);
  document.getElementById('tr-wl-cancel-btn')?.addEventListener('click', closeWl);
  document.getElementById('tr-wl-select')?.addEventListener('change', e => {
    const wrap = document.getElementById('tr-wl-new-wrap');
    if (wrap) wrap.style.display = e.target.value === '__new__' ? 'flex' : 'none';
  });
  document.getElementById('tr-wl-open-link')?.addEventListener('click', () => {
    closeWl();
    if (typeof window.switchWorkspace === 'function') window.switchWorkspace('watchlist');
  });
  document.getElementById('tr-wl-save-btn')?.addEventListener('click', async () => {
    const sel = document.getElementById('tr-wl-select');
    const secName = (document.getElementById('tr-wl-section-name')?.value || 'Theme Radar').trim();
    const fb = document.getElementById('tr-wl-feedback');
    const openLink = document.getElementById('tr-wl-open-link');
    const saveBtn = document.getElementById('tr-wl-save-btn');
    if (!saveBtn) return;
    saveBtn.disabled = true;
    try {
      let targetId = sel?.value;
      if (!targetId || targetId === '__new__') {
        const newName = (document.getElementById('tr-wl-new-name')?.value || 'Theme Radar').trim();
        const created = await postCreateWatchlist(newName);
        targetId = created?.watchlist?.id || created?.id;
      }
      await postAddToWatchlist(targetId, secName, state.wlPendingSymbols);
      if (fb) {
        fb.classList.remove('is-error');
        fb.style.display = 'block';
        fb.textContent = `Saved ${state.wlPendingSymbols.length} symbol(s) into "${secName}".`;
      }
      if (openLink) openLink.style.display = 'inline-flex';
      toast(`Added ${state.wlPendingSymbols.length} symbols to ${secName}`, 'success');
    } catch (err) {
      if (fb) {
        fb.classList.add('is-error');
        fb.style.display = 'block';
        fb.textContent = err?.message || 'Watchlist save failed.';
      }
    } finally {
      saveBtn.disabled = false;
    }
  });

  // Brief modal
  const brModal = document.getElementById('tr-brief-modal');
  const closeBr = () => { if (brModal) brModal.style.display = 'none'; };
  document.getElementById('tr-brief-close-btn')?.addEventListener('click', closeBr);
  document.getElementById('tr-brief-cancel-btn')?.addEventListener('click', closeBr);
  document.getElementById('tr-brief-copy-btn')?.addEventListener('click', async () => {
    const md = state.briefData?.markdown;
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      toast('Theme brief copied.', 'success');
    } catch { toast('Copy blocked by browser.', 'info'); }
  });
  document.getElementById('tr-brief-pdf-btn')?.addEventListener('click', async () => {
    if (!state.briefTarget?.id) return;
    const btn = document.getElementById('tr-brief-pdf-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Generating…'; }
    try {
      const qs = new URLSearchParams({ type: String(state.briefTarget.type || 'subtheme'), id: String(state.briefTarget.id) });
      const res = await fetch(`/api/theme-radar/brief.pdf?${qs.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${state.briefData?.filenameSlug || `theme-brief-${state.briefTarget.id}`}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('PDF brief downloaded.', 'success');
    } catch (err) {
      toast(err?.message || 'PDF download failed', 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Download PDF'; }
    }
  });
}
