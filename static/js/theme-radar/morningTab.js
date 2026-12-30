/**
 * Tab 1 — Morning Radar (Phase P2.2 + P2.3)
 * Top 3-card Action Strip + compact toolbar + 7-column unified table + persistent right drawer.
 */

import { state, isPinnedTheme, saveViewPrefs } from './state.js';
import { fetchOverview, toast } from './api.js';
import {
  esc,
  fmtDelta,
  deltaCls,
  heatColor,
  lifeBadgeClass,
  entryWindowBadgeHtml,
  renderHumanSignalChips,
  buildHeatSparklineSvg,
} from './formatters.js';
import { renderExecutionDrawer } from './drawer.js';

function getClusterIndustrySet() {
  const s = new Set();
  for (const c of state.clData?.clusters || []) {
    if (c.isVerifiedHiddenTheme) {
      for (const ind of c.industries || []) s.add(ind);
    }
  }
  return s;
}

function getRrgByTheme() {
  const map = new Map();
  for (const it of state.rrgData?.items || []) {
    map.set(it.id, it);
    map.set(it.name, it);
  }
  return map;
}

let sharedCallbacks = {};

export function renderActionStrip(callbacks) {
  if (callbacks && typeof callbacks === 'object') {
    sharedCallbacks = { ...sharedCallbacks, ...callbacks };
  }
  const rrgItems = state.rrgData?.items || [];
  const earlyFlips = rrgItems.filter(i => i.flipStatus === 'Early Flip');
  const themes = state.overview?.themes || [];
  const thrusts = themes.filter(t => Boolean(t.breadthThrust));
  const flipThrustCount = earlyFlips.length + thrusts.length;
  const topFT = [
    ...earlyFlips.slice(0, 2).map(x => x.name),
    ...thrusts.slice(0, 2).map(x => x.name),
  ];
  const uniqueTopFT = [...new Set(topFT)].slice(0, 2);

  const flipCnt = document.getElementById('tr-as-flips-cnt');
  const flipSub = document.getElementById('tr-as-flips-sub');
  if (flipCnt) flipCnt.textContent = flipThrustCount || '0';
  if (flipSub) flipSub.textContent = uniqueTopFT.length ? uniqueTopFT.join(' · ') : (state.rrgData ? 'No active flips/thrusts' : 'Click to filter thrusts');

  const clusters = state.clData?.clusters || [];
  const hiddenClusters = clusters.filter(c => c.isVerifiedHiddenTheme);
  const clCnt = document.getElementById('tr-as-clusters-cnt');
  const clSub = document.getElementById('tr-as-clusters-sub');
  if (clCnt) clCnt.textContent = state.clData ? String(hiddenClusters.length) : '—';
  if (clSub) {
    const topCl = hiddenClusters[0];
    clSub.textContent = topCl
      ? `${topCl.aiCluster?.theme_label || topCl.industries.slice(0, 2).join(' + ')} (coh ${(topCl.coherenceScore ?? 0).toFixed(2)})`
      : (state.clData ? `${clusters.length} total clusters` : 'Open Lab to compute');
  }

  const spikes = state.spData?.spikes || state.spData?.phrases || [];
  const confirmed = spikes.filter(p => p.verdict === 'Confirmed Theme');
  const spCnt = document.getElementById('tr-as-spikes-cnt');
  const spSub = document.getElementById('tr-as-spikes-sub');
  if (spCnt) spCnt.textContent = state.spData ? String(confirmed.length) : '—';
  if (spSub) {
    const topSp = confirmed[0] || spikes[0];
    spSub.textContent = topSp ? `${topSp.label}${topSp.tier === 'emergent' ? ' (New)' : ''}` : 'Open Hunt to scan';
  }

  const cardFlips = document.getElementById('tr-as-card-flips');
  if (cardFlips && !cardFlips.dataset.bound) {
    cardFlips.dataset.bound = '1';
    cardFlips.addEventListener('click', () => {
      state.lifecycleFilter = state.lifecycleFilter === 'Thrusts' ? 'all' : 'Thrusts';
      syncLifecyclePills();
      renderMorningTable(sharedCallbacks);
    });
  }
  const cardClusters = document.getElementById('tr-as-card-clusters');
  if (cardClusters && !cardClusters.dataset.bound) {
    cardClusters.dataset.bound = '1';
    cardClusters.addEventListener('click', () => {
      const topHidden = (state.clData?.clusters || []).find(c => c.isVerifiedHiddenTheme) || state.clData?.clusters?.[0];
      if (typeof sharedCallbacks.onJumpLabCluster === 'function') {
        sharedCallbacks.onJumpLabCluster(topHidden?.id || null);
      } else if (typeof window.switchThemeRadarTab === 'function') {
        window.switchThemeRadarTab('clusters', { focusClusterId: topHidden?.id || null });
      }
    });
  }
  const cardSpikes = document.getElementById('tr-as-card-spikes');
  if (cardSpikes && !cardSpikes.dataset.bound) {
    cardSpikes.dataset.bound = '1';
    cardSpikes.addEventListener('click', () => {
      if (typeof sharedCallbacks.onJumpHuntSpikes === 'function') {
        sharedCallbacks.onJumpHuntSpikes();
      } else if (typeof window.switchThemeRadarTab === 'function') {
        window.switchThemeRadarTab('spikes');
      }
    });
  }
}

export function getFilteredThemes() {
  let rows = [...(state.overview?.themes || [])];
  const lf = state.lifecycleFilter;
  const rrgMap = getRrgByTheme();

  if (lf === 'Pinned') rows = rows.filter(t => isPinnedTheme(t.id));
  else if (lf === 'Thrusts') rows = rows.filter(t => Boolean(t.breadthThrust) || rrgMap.get(t.id)?.flipStatus === 'Early Flip');
  else if (lf === 'Sympathy') rows = rows.filter(t => (t.qualifiedLaggardCount ?? t.sympathyCount ?? 0) > 0);
  else if (lf === 'Fresh') rows = rows.filter(t => t.entryWindow === 'FRESH');
  else if (lf === 'ExitFlags') rows = rows.filter(t => t.crowdingRisk && t.crowdingRisk.level !== 'none');
  else if (lf !== 'all') rows = rows.filter(t => t.lifecycle === lf);

  if (state.cleanOnly) rows = rows.filter(t => (t.riskCounts?.riskyPct ?? 0) < 30);
  if (state.confOnly) {
    const clusterInds = getClusterIndustrySet();
    rows = rows.filter(t => {
      let sigs = 0;
      if (rrgMap.get(t.id)?.flipStatus === 'Early Flip') sigs++;
      if (t.breadthThrust) sigs++;
      if (clusterInds.has(t.name)) sigs++;
      if (t.topNarrativePhrase) sigs++;
      if (t.triggeredStockCount > 0) sigs++;
      return sigs >= 2;
    });
  }

  const q = (state.searchFilter || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(t => {
      const hay = `${t.name} ${t.parentSector} ${t.aiTheme?.theme_label || ''} ${t.topLeaders?.join(' ') || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  const k = state.sortKey || 'heatScore';
  const dir = state.sortDir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    const ap = isPinnedTheme(a.id) ? 1 : 0;
    const bp = isPinnedTheme(b.id) ? 1 : 0;
    if (ap !== bp) return bp - ap;
    if (k === 'name') return a.name.localeCompare(b.name) * dir;
    if (k === 'entryWindow') {
      const rank = w => w === 'FRESH' ? 3 : w === 'PLAYABLE' ? 2 : 1;
      return (rank(a.entryWindow) - rank(b.entryWindow)) * dir;
    }
    if (k === 'coiled') {
      return ((a.qualifiedLaggardCount ?? a.sympathyCount ?? 0) - (b.qualifiedLaggardCount ?? b.sympathyCount ?? 0)) * dir;
    }
    const av = a[k] ?? -9999;
    const bv = b[k] ?? -9999;
    return (Number(av) - Number(bv)) * dir;
  });

  return rows;
}

function syncLifecyclePills() {
  document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-life') === state.lifecycleFilter);
  });
}

function syncResetButton() {
  const btn = document.getElementById('tr-reset-filters-btn');
  if (!btn) return;
  const dirty = state.lifecycleFilter !== 'all' || Boolean(state.searchFilter.trim()) || state.cleanOnly || state.confOnly;
  btn.style.display = dirty ? 'inline-flex' : 'none';
}

export function renderMorningTable({ onJumpToSearch, onPinToggle } = {}) {
  const tbody = document.getElementById('tr-themes-tbody');
  const countEl = document.getElementById('tr-showing-count');
  const tableEl = document.getElementById('tr-themes-table');
  if (!tbody) return;

  const snapDays = state.overview?.kpis?.snapshotDays ?? 0;
  const showDelta7d = snapDays >= 7;
  if (tableEl) tableEl.classList.toggle('tr-hide-delta7d', !showDelta7d);

  const rows = getFilteredThemes();
  const total = state.overview?.themes?.length || 0;
  if (countEl) countEl.textContent = `${rows.length} / ${total}`;
  syncResetButton();

  const metaEl = document.getElementById('tr-meta-line');
  if (metaEl && state.overview && state.activeTab === 'morning') {
    const k = state.overview.kpis || {};
    const b = state.overview.universeBench;
    metaEl.textContent = `${k.totalThemes || 0} sub-themes · ${k.hotThemes || 0} hot ≥60 · ${k.emergingThemes || 0} emerging · 45/30/15/10 Heat${b?.ret1m != null ? ` · NSE EqWt 1M ${b.ret1m > 0 ? '+' : ''}${b.ret1m.toFixed(1)}%` : ''}`;
  }

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="${showDelta7d ? 7 : 6}" class="tr-empty-cell">${state.loading ? 'Computing live sub-theme scores…' : 'No sub-themes match current filters.'}</td></tr>`;
    renderExecutionDrawer(null);
    return;
  }

  if (!state.selectedGroupId || !rows.some(r => r.id === state.selectedGroupId)) {
    state.selectedGroupId = rows[0].id;
  }

  const rrgMap = getRrgByTheme();
  const clusterInds = getClusterIndustrySet();

  tbody.innerHTML = rows.map(t => {
    const pinned = isPinnedTheme(t.id);
    const active = t.id === state.selectedGroupId;
    const hCol = heatColor(t.heatScore);
    const spark = buildHeatSparklineSvg(t.heatHistory, t.heatDelta7d, 40, 13);
    const rrgItem = rrgMap.get(t.id) || rrgMap.get(t.name) || null;
    const coiledCnt = t.qualifiedLaggardCount ?? t.sympathyCount ?? 0;
    const leadCnt = t.topLeaders?.length || 0;

    return `
      <tr class="tr-row ${active ? 'is-selected' : ''}" data-tr-gid="${esc(t.id)}">
        <td class="tr-td-theme">
          <div class="tr-theme-cell">
            <span class="tr-theme-name">${pinned ? '<span class="tr-star-inline">★</span>' : ''}${esc(t.aiTheme?.theme_label || t.name)}</span>
            <span class="tr-theme-sub">${esc(t.parentSector)} · ${t.stockCount}</span>
          </div>
        </td>
        <td class="num tr-td-heat">
          <div class="tr-heat-cell">
            <strong style="color:${hCol};">${Math.round(t.heatScore)}</strong>
            <div class="tr-heat-track"><span style="width:${Math.max(4, Math.min(100, Math.round(t.heatScore)))}%; background:${hCol};"></span></div>
          </div>
        </td>
        <td class="num tr-col-delta7d">
          <div class="tr-delta-cell">
            <span class="${deltaCls(t.heatDelta7d)}">${fmtDelta(t.heatDelta7d)}</span>
            ${spark}
          </div>
        </td>
        <td><span class="tr-life-pill ${lifeBadgeClass(t.lifecycle)}">${esc(t.lifecycle)}</span></td>
        <td>${entryWindowBadgeHtml(t.entryWindow, coiledCnt, t.pctWithin6PctOf20Dma)}</td>
        <td>${renderHumanSignalChips(t, { rrgItem, clusterHit: clusterInds.has(t.name) })}</td>
        <td class="num tr-td-lc">
          <span class="tr-lc-lead" title="Top surging leaders">${leadCnt}L</span>
          <span class="tr-lc-sep">/</span>
          <span class="tr-lc-coil ${coiledCnt > 0 ? 'has-coil' : ''}" title="3-Gate coiled sympathy laggards">${coiledCnt}C</span>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('tr[data-tr-gid]').forEach(tr => {
    tr.addEventListener('click', () => {
      const id = tr.getAttribute('data-tr-gid');
      state.selectedGroupId = id;
      tbody.querySelectorAll('tr[data-tr-gid]').forEach(r => r.classList.toggle('is-selected', r.getAttribute('data-tr-gid') === id));
      const grp = (state.overview?.themes || []).find(x => x.id === id) || null;
      renderExecutionDrawer(grp, { onPinToggle, onRefreshTable: () => renderMorningTable({ onJumpToSearch, onPinToggle }), onJumpToSearch });
    });
  });

  const selGrp = rows.find(r => r.id === state.selectedGroupId) || rows[0];
  renderExecutionDrawer(selGrp, { onPinToggle, onRefreshTable: () => renderMorningTable({ onJumpToSearch, onPinToggle }), onJumpToSearch });

  document.querySelectorAll('#tr-themes-table thead th[data-sort]').forEach(th => {
    const sk = th.getAttribute('data-sort');
    th.classList.toggle('active-sort', sk === state.sortKey);
  });
}

export function stepSelectedTheme(delta, callbacks) {
  const rows = getFilteredThemes();
  if (!rows.length) return;
  const idx = Math.max(0, rows.findIndex(r => r.id === state.selectedGroupId));
  const nextIdx = Math.max(0, Math.min(rows.length - 1, idx + delta));
  state.selectedGroupId = rows[nextIdx].id;
  renderMorningTable(callbacks);
  const tr = document.querySelector(`tr[data-tr-gid="${CSS.escape(state.selectedGroupId)}"]`);
  if (tr) tr.scrollIntoView({ block: 'nearest' });
}

export function exportVisibleCsv() {
  const rows = getFilteredThemes();
  if (!rows.length) return toast('No rows to export.', 'info');
  const cols = ['Theme', 'Sector', 'Stocks', 'Heat', 'Stage', 'EntryWindow', 'Breadth50%', 'Breadth20%', 'QualifiedCoiled'];
  const lines = [
    cols.join(','),
    ...rows.map(t => [
      `"${String(t.name).replace(/"/g, '""')}"`,
      `"${String(t.parentSector).replace(/"/g, '""')}"`,
      t.stockCount,
      Math.round(t.heatScore),
      t.lifecycle,
      t.entryWindow || '',
      Math.round(t.breadth50Pct ?? 0),
      Math.round(t.breadth20Pct ?? 0),
      t.qualifiedLaggardCount ?? t.sympathyCount ?? 0,
    ].join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `theme-radar-morning-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  toast(`Exported ${rows.length} themes to CSV.`, 'success');
}

export async function loadOverviewData(force = false, callbacks = {}) {
  const seq = ++state.ovSeq;
  state.loading = true;
  const tbody = document.getElementById('tr-themes-tbody');
  if (tbody && !state.overview) {
    tbody.innerHTML = '<tr><td colspan="7" class="tr-empty-cell">Loading Morning Radar…</td></tr>';
  }
  try {
    const json = await fetchOverview({
      capTier: state.capTier,
      minSize: state.minSize,
      windowDays: state.windowDays,
      force,
    });
    if (seq !== state.ovSeq) return;
    state.overview = json;
    // Populate leader datalist in Hunt tab
    const dl = document.getElementById('tr-leader-datalist');
    if (dl && Array.isArray(json.leaderOptions)) {
      dl.innerHTML = json.leaderOptions.slice(0, 80).map(o => `<option value="${esc(o.symbol)}">${esc(o.name)} (${esc(o.industry)})</option>`).join('');
    }
    renderActionStrip(callbacks);
    renderMorningTable(callbacks);
  } catch (err) {
    if (seq !== state.ovSeq) return;
    toast(err?.message || 'Failed to load Theme Radar overview', 'error');
    if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="tr-empty-cell">${esc(err?.message || 'Load failed')}</td></tr>`;
  } finally {
    if (seq === state.ovSeq) state.loading = false;
  }
}

export function bindMorningHandlers(callbacks = {}) {
  sharedCallbacks = { ...sharedCallbacks, ...callbacks };
  renderActionStrip(sharedCallbacks);
  document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.lifecycleFilter = btn.getAttribute('data-life') || 'all';
      syncLifecyclePills();
      renderMorningTable(callbacks);
    });
  });

  document.getElementById('tr-filter-search')?.addEventListener('input', e => {
    state.searchFilter = e.target.value || '';
    renderMorningTable(callbacks);
  });

  document.getElementById('tr-filter-clean-only')?.addEventListener('change', e => {
    state.cleanOnly = Boolean(e.target.checked);
    saveViewPrefs();
    renderMorningTable(callbacks);
  });

  document.getElementById('tr-filter-conf-only')?.addEventListener('change', e => {
    state.confOnly = Boolean(e.target.checked);
    renderMorningTable(callbacks);
  });

  document.getElementById('tr-reset-filters-btn')?.addEventListener('click', () => {
    state.lifecycleFilter = 'all';
    state.searchFilter = '';
    state.cleanOnly = false;
    state.confOnly = false;
    const sInp = document.getElementById('tr-filter-search');
    if (sInp) sInp.value = '';
    const cChk = document.getElementById('tr-filter-clean-only');
    if (cChk) cChk.checked = false;
    const cfChk = document.getElementById('tr-filter-conf-only');
    if (cfChk) cfChk.checked = false;
    syncLifecyclePills();
    renderMorningTable(callbacks);
  });

  document.getElementById('tr-export-csv-btn')?.addEventListener('click', exportVisibleCsv);

  // Filters popover
  const advBtn = document.getElementById('tr-adv-filters-btn');
  const advPop = document.getElementById('tr-adv-filters-pop');
  advBtn?.addEventListener('click', e => {
    e.stopPropagation();
    const open = advPop && advPop.style.display !== 'none';
    if (advPop) advPop.style.display = open ? 'none' : 'flex';
    advBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
  });
  document.addEventListener('click', e => {
    if (advPop && advPop.style.display !== 'none' && !advPop.contains(e.target) && e.target !== advBtn) {
      advPop.style.display = 'none';
      advBtn?.setAttribute('aria-expanded', 'false');
    }
  });

  document.getElementById('tr-filter-cap')?.addEventListener('change', e => {
    state.capTier = e.target.value || 'all';
    loadOverviewData(false, callbacks);
  });
  document.getElementById('tr-filter-size')?.addEventListener('change', e => {
    state.minSize = Number(e.target.value) || 3;
    loadOverviewData(false, callbacks);
  });
  document.getElementById('tr-filter-days')?.addEventListener('change', e => {
    state.windowDays = Number(e.target.value) || 30;
    loadOverviewData(false, callbacks);
  });

  document.querySelectorAll('#tr-themes-table thead th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const k = th.getAttribute('data-sort');
      if (!k) return;
      if (state.sortKey === k) state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
      else {
        state.sortKey = k;
        state.sortDir = k === 'name' ? 'asc' : 'desc';
      }
      renderMorningTable(callbacks);
    });
  });
}
