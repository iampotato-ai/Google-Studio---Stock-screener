/**
 * Tab 2 — Rotation & Tape Lab (Phase P2.2 + P2.3)
 * Responsive split workspace uniting Interactive SVG RRG + Louvain Tape Clusters
 * with bi-directional cluster <-> RRG cross-highlighting.
 */

import { state, saveViewPrefs } from './state.js';
import { fetchRrg, fetchClusters, postClusterAiDecode, openChartForSymbol, toast } from './api.js';
import { esc, fmtPct, pctClass, quadClass, flipBadgeHtml } from './formatters.js';
import { renderRrgSvg } from './rrg.js';
import { openWatchlistModal, openThemeBriefModal } from './drawer.js';
import { renderActionStrip } from './morningTab.js';

function getFilteredRrgRows() {
  let rows = [...(state.rrgData?.items || [])];
  const f = state.rrgFilter || 'all';
  if (f === 'Early Flip') rows = rows.filter(r => r.flipStatus === 'Early Flip');
  else if (f === 'Improving' || f === 'Leading') rows = rows.filter(r => r.quadrant === f);
  else if (f === 'fresh') rows = rows.filter(r => r.freshCross);

  const q = (state.rrgSearch || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(r => `${r.name} ${r.parentSector || ''}`.toLowerCase().includes(q));
  }
  return rows;
}

function getFilteredClusters() {
  let list = [...(state.clData?.clusters || [])];
  if (state.clHiddenOnly) list = list.filter(c => c.isVerifiedHiddenTheme);
  if (state.clCrossOnly) list = list.filter(c => c.isCrossSector);
  return list;
}

function renderRrgDetail(item) {
  const el = document.getElementById('tr-rrg-detail');
  if (!el) return;
  if (!item) {
    el.innerHTML = '<div class="tr-drill-empty">Click an RRG dot to inspect breadth flip metrics and highlight overlapping tape clusters.</div>';
    return;
  }
  const syms = (item.topLeaders || item.leaders || []).map(x => (typeof x === 'string' ? x : x.symbol)).filter(Boolean);
  el.innerHTML = `
    <div class="tr-lab-detail-hdr">
      <div>
        <div class="tr-lab-detail-title">${esc(item.name)}</div>
        <div class="tr-muted">${esc(item.parentSector || '')} · ${item.adtvFloorCr === 0 ? 'Unfiltered pool' : `ADTV ≥ ₹${item.adtvFloorCr ?? 5}Cr`}</div>
      </div>
      <div class="tr-lab-detail-badges">
        <span class="tr-quad-pill ${quadClass(item.quadrant)}">${esc(item.quadrant)}</span>
        ${flipBadgeHtml(item.flipStatus)}
      </div>
    </div>
    <div class="tr-lab-stats-row">
      <div><span>RS-Ratio</span><strong>${Number(item.rsRatio).toFixed(2)}</strong></div>
      <div><span>RS-Mom</span><strong>${Number(item.rsMomentum).toFixed(2)}</strong></div>
      <div><span>&gt;50D Now</span><strong>${item.breadth50Now}%</strong></div>
      <div><span>Δ50D</span><strong class="${item.breadth50Delta >= 0 ? 'tr-pos' : 'tr-neg'}">${item.breadth50Delta > 0 ? '+' : ''}${item.breadth50Delta}pp</strong></div>
    </div>
    ${syms.length ? `<div class="tr-lab-syms">${syms.slice(0, 8).map(s => `<button type="button" class="tr-sym-chip" data-lab-chart="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
    <div class="tr-lab-detail-foot">
      <button type="button" class="tr-mini-action" id="tr-rrg-clear-hl-btn">Clear highlight</button>
      <button type="button" class="tr-mini-action is-wl" id="tr-rrg-brief-btn">PDF Brief</button>
    </div>
  `;
  el.querySelectorAll('[data-lab-chart]').forEach(btn => {
    btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-lab-chart'), syms));
  });
  document.getElementById('tr-rrg-clear-hl-btn')?.addEventListener('click', clearCrossHighlights);
  document.getElementById('tr-rrg-brief-btn')?.addEventListener('click', () => openThemeBriefModal({ type: 'subtheme', id: item.id, label: item.name }));
}

export function renderRrgPane() {
  const rows = getFilteredRrgRows();
  const meta = document.getElementById('tr-rrg-meta');
  if (meta && state.rrgData) {
    const flips = (state.rrgData.items || []).filter(i => i.flipStatus === 'Early Flip').length;
    meta.textContent = `${state.rrgData.items?.length || 0} sub-themes · ${flips} Early Flip${flips === 1 ? '' : 's'} · √ADTV capped 15%`;
  }
  renderRrgSvg(rows, {
    onSelect: id => {
      state.rrgSelectedId = id;
      const item = (state.rrgData?.items || []).find(r => r.id === id);
      if (item) {
        // Bi-directional cross-link: clicking an RRG industry highlights clusters containing it
        state.highlightedIndustries = new Set([item.name]);
        state.highlightedSymbols = new Set();
        renderRrgDetail(item);
        renderClusterList();
      }
      renderRrgSvg(getFilteredRrgRows(), {
        onSelect: id2 => {
          state.rrgSelectedId = id2;
          const it2 = (state.rrgData?.items || []).find(r => r.id === id2);
          if (it2) {
            state.highlightedIndustries = new Set([it2.name]);
            renderRrgDetail(it2);
            renderClusterList();
          }
          renderRrgPane();
        },
      });
    },
  });
  const selItem = (state.rrgData?.items || []).find(r => r.id === state.rrgSelectedId) || rows[0] || null;
  if (selItem && !state.rrgSelectedId) renderRrgDetail(null);
  else renderRrgDetail(selItem);
}

function renderClusterDetail(cl) {
  const el = document.getElementById('tr-cl-detail');
  if (!el) return;
  if (!cl) {
    el.innerHTML = '<div class="tr-drill-empty">Select a Louvain tape cluster to cross-highlight its industries on the RRG plot and decode the shared theme.</div>';
    return;
  }
  const syms = (cl.members || []).map(m => m.symbol);
  const ai = cl.aiCluster;
  el.innerHTML = `
    <div class="tr-lab-detail-hdr">
      <div>
        <div class="tr-lab-detail-title">${esc(ai?.theme_label || cl.industries.slice(0, 2).join(' + ') || 'Tape Cluster')}</div>
        <div class="tr-muted">${cl.size} stocks · Coherence <strong>${(cl.coherenceScore ?? 0).toFixed(2)}</strong> · Avg Corr ${(cl.avgCorr ?? 0).toFixed(2)}</div>
      </div>
      <div class="tr-lab-detail-badges">
        ${cl.isVerifiedHiddenTheme ? '<span class="tr-hidden-badge">Verified Hidden Theme</span>' : ''}
        ${cl.isCrossSector ? '<span class="tr-cross-badge">Cross-Sector</span>' : ''}
      </div>
    </div>
    ${ai ? `<div class="tr-ai-box"><div class="tr-ai-thesis">${esc(ai.shared_driver || ai.linkage_explanation || '')}</div></div>` : ''}
    <div class="tr-cl-members">
      ${(cl.members || []).map(m => `
        <div class="tr-cl-member-row">
          <div class="tr-cl-member-left">
            <button type="button" class="tr-sym-link" data-cl-chart="${esc(m.symbol)}">${esc(m.symbol)}</button>
            <span class="tr-role-pill ${m.role === 'accumulator' ? 'is-accum' : 'is-lead'}">${m.role === 'accumulator' ? 'Accum' : 'Leader'}</span>
            <span class="tr-muted" style="font-size:0.65rem;">${esc(m.industry)}</span>
          </div>
          <div class="tr-cl-member-right">
            <span class="${pctClass(m.ret1m)}">${fmtPct(m.ret1m)}</span>
            <span class="tr-muted">r=${(m.avgCorrToCluster ?? 0).toFixed(2)}</span>
          </div>
        </div>
      `).join('')}
    </div>
    <div class="tr-lab-detail-foot">
      <button type="button" class="tr-exec-btn" id="tr-cl-ai-btn" ${state.clAiLoadingId === cl.id ? 'disabled' : ''}>${state.clAiLoadingId === cl.id ? 'Decoding…' : 'AI Decode'}</button>
      <button type="button" class="tr-exec-btn is-primary" id="tr-cl-wl-btn">+ WL Cluster</button>
      <button type="button" class="tr-exec-btn is-brief" id="tr-cl-brief-btn">PDF Brief</button>
    </div>
  `;

  el.querySelectorAll('[data-cl-chart]').forEach(btn => {
    btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-cl-chart'), syms));
  });
  document.getElementById('tr-cl-wl-btn')?.addEventListener('click', () => {
    openWatchlistModal(ai?.theme_label || `Cluster ${cl.id}`, syms, `${syms.length} Louvain tape-cluster stocks`);
  });
  document.getElementById('tr-cl-brief-btn')?.addEventListener('click', () => {
    openThemeBriefModal({ type: 'cluster', id: cl.id, label: ai?.theme_label || 'Tape Cluster' });
  });
  document.getElementById('tr-cl-ai-btn')?.addEventListener('click', async () => {
    state.clAiLoadingId = cl.id;
    renderClusterDetail(cl);
    try {
      const json = await postClusterAiDecode({
        clusterId: cl.id,
        signature: cl.signature,
        symbols: syms,
        industries: cl.industries,
        avgCorr: cl.avgCorr,
      });
      if (json?.aiCluster) {
        cl.aiCluster = json.aiCluster;
        toast(`Decoded cluster: ${json.aiCluster.theme_label}`, 'success');
      }
    } catch (err) {
      toast(err?.message || 'AI decode failed', 'error');
    } finally {
      state.clAiLoadingId = null;
      renderClusterList();
      renderClusterDetail(cl);
    }
  });
}

export function selectCluster(clId) {
  state.clSelectedId = clId;
  const cl = (state.clData?.clusters || []).find(c => c.id === clId) || null;
  if (cl) {
    state.highlightedIndustries = new Set(cl.industries || []);
    state.highlightedSymbols = new Set((cl.members || []).map(m => m.symbol));
  } else {
    state.highlightedIndustries = new Set();
    state.highlightedSymbols = new Set();
  }
  renderClusterList();
  renderClusterDetail(cl);
  renderRrgPane();
}

export function clearCrossHighlights() {
  state.highlightedIndustries = new Set();
  state.highlightedSymbols = new Set();
  state.rrgSelectedId = null;
  state.clSelectedId = null;
  renderClusterList();
  renderClusterDetail(null);
  renderRrgPane();
}

export function renderClusterList() {
  const wrap = document.getElementById('tr-cl-list');
  const meta = document.getElementById('tr-cl-meta');
  if (!wrap) return;
  const list = getFilteredClusters();
  const k = state.clData?.kpis;
  if (meta && k) {
    meta.textContent = `${k.clusterCount || 0} Louvain clusters · ${k.verifiedHiddenThemes ?? 0} Verified Hidden · ${k.leaderPoolCount || 0} pool`;
  }
  if (!list.length) {
    wrap.innerHTML = `<div class="tr-empty-box">${state.clLoading ? 'Running 2-factor Ledoit–Wolf + Louvain clustering…' : 'No tape clusters match current filters.'}</div>`;
    return;
  }

  wrap.innerHTML = list.map(cl => {
    const isSel = cl.id === state.clSelectedId;
    const isRrgMatch = state.rrgSelectedId && state.highlightedIndustries.size > 0 &&
      (cl.industries || []).some(ind => state.highlightedIndustries.has(ind));
    const title = cl.aiCluster?.theme_label || cl.industries.slice(0, 2).join(' + ') || `Cluster ${cl.id}`;
    return `
      <button type="button" class="tr-cl-card ${isSel ? 'is-selected' : ''} ${isRrgMatch ? 'is-cross-hl' : ''}" data-cl-id="${esc(cl.id)}">
        <div class="tr-cl-card-top">
          <strong>${esc(title)}</strong>
          <span class="tr-cl-coh">coh ${(cl.coherenceScore ?? 0).toFixed(2)}</span>
        </div>
        <div class="tr-cl-card-badges">
          ${cl.isVerifiedHiddenTheme ? '<span class="tr-hidden-badge">Verified Hidden</span>' : ''}
          ${cl.isCrossSector ? '<span class="tr-cross-badge">Cross-Sector</span>' : ''}
          <span class="tr-muted">${cl.leaderCount ?? 0}L · ${cl.accumulatorCount ?? 0}A · ${cl.size} stocks</span>
        </div>
        <div class="tr-cl-card-syms">
          ${(cl.members || []).slice(0, 6).map(m => `<span class="tr-role-mini ${m.role === 'accumulator' ? 'is-accum' : 'is-lead'}">${esc(m.symbol)}</span>`).join('')}
        </div>
      </button>
    `;
  }).join('');

  wrap.querySelectorAll('[data-cl-id]').forEach(btn => {
    btn.addEventListener('click', () => selectCluster(btn.getAttribute('data-cl-id')));
  });
}

export async function loadRrgData(force = false) {
  const seq = ++state.rrgSeq;
  state.rrgLoading = true;
  try {
    const json = await fetchRrg({
      benchmark: state.rrgBench,
      minSize: state.minSize,
      weeks: state.rrgWeeks,
      lookback: state.rrgLookback,
      force,
    });
    if (seq !== state.rrgSeq) return;
    state.rrgData = json;
    renderRrgPane();
    renderActionStrip();
  } catch (err) {
    if (seq !== state.rrgSeq) return;
    toast(err?.message || 'Failed to load RRG data', 'error');
  } finally {
    if (seq === state.rrgSeq) state.rrgLoading = false;
  }
}

export async function loadClustersData(force = false) {
  const seq = ++state.clSeq;
  state.clLoading = true;
  renderClusterList();
  try {
    const json = await fetchClusters({
      windowMode: state.clWindow,
      pool: state.clPool,
      threshold: state.clThreshold,
      force,
    });
    if (seq !== state.clSeq) return;
    state.clData = json;
    renderClusterList();
    renderActionStrip();
    const sel = state.clSelectedId ? (json.clusters || []).find(c => c.id === state.clSelectedId) : null;
    if (sel) renderClusterDetail(sel);
  } catch (err) {
    if (seq !== state.clSeq) return;
    toast(err?.message || 'Failed to load tape clusters', 'error');
  } finally {
    if (seq === state.clSeq) state.clLoading = false;
  }
}

export function bindLabHandlers() {
  document.getElementById('tr-rrg-search')?.addEventListener('input', e => {
    state.rrgSearch = e.target.value || '';
    renderRrgPane();
  });
  document.getElementById('tr-rrg-bench')?.addEventListener('change', e => {
    state.rrgBench = e.target.value || 'market';
    saveViewPrefs();
    loadRrgData(false);
  });
  document.getElementById('tr-rrg-weeks')?.addEventListener('change', e => {
    state.rrgWeeks = Number(e.target.value) || 8;
    loadRrgData(false);
  });
  document.getElementById('tr-rrg-lookback')?.addEventListener('change', e => {
    state.rrgLookback = Number(e.target.value) || 20;
    loadRrgData(false);
  });
  document.querySelectorAll('#tr-rrg-pills [data-rrg-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.rrgFilter = btn.getAttribute('data-rrg-filter') || 'all';
      document.querySelectorAll('#tr-rrg-pills [data-rrg-filter]').forEach(b => b.classList.toggle('active', b === btn));
      renderRrgPane();
    });
  });
  document.getElementById('tr-rrg-refresh-btn')?.addEventListener('click', () => loadRrgData(true));

  document.getElementById('tr-cl-window')?.addEventListener('change', e => {
    state.clWindow = e.target.value || 'blend';
    loadClustersData(false);
  });
  document.getElementById('tr-cl-pool')?.addEventListener('change', e => {
    state.clPool = Number(e.target.value) || 450;
    loadClustersData(false);
  });
  document.getElementById('tr-cl-threshold')?.addEventListener('change', e => {
    state.clThreshold = Number(e.target.value) || 0.28;
    loadClustersData(false);
  });
  document.getElementById('tr-cl-cross-only')?.addEventListener('change', e => {
    state.clCrossOnly = Boolean(e.target.checked);
    renderClusterList();
  });
  document.getElementById('tr-cl-hidden-only')?.addEventListener('change', e => {
    state.clHiddenOnly = Boolean(e.target.checked);
    renderClusterList();
  });
  document.getElementById('tr-cl-recompute-btn')?.addEventListener('click', () => loadClustersData(true));
}
