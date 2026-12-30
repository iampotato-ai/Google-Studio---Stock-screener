/**
 * Tab 3 — Value-Chain & Narrative Hunt + Topbar Warmup Popover (Phase P2.2 + P2.3)
 */

import { state, saveViewPrefs } from './state.js';
import {
  fetchSearch,
  postExpandQuery,
  postEnrichMissing,
  postSupplyChain,
  fetchCustomThemes,
  postCustomTheme,
  deleteCustomTheme,
  fetchPhraseSpikes,
  postPhraseAiBrief,
  fetchWarmupStatus,
  postWarmupStart,
  postWarmupStop,
  openChartForSymbol,
  toast,
} from './api.js';
import { esc, fmtPct, pctClass, verdictClass, renderStagePill, renderTriggerTags } from './formatters.js';
import { openWatchlistModal, openThemeBriefModal } from './drawer.js';
import { renderActionStrip } from './morningTab.js';

function matchesRoleFilter(row, filterKey) {
  if (!filterKey || filterKey === 'all') return true;
  const r = String(row?.valueChainRole || '').toLowerCase();
  const txt = `${row?.productsSnippet || ''} ${row?.industry || ''}`.toLowerCase();
  if (filterKey === 'upstream') return r === 'upstream' || r === 'upstream_material';
  if (filterKey === 'component') return r === 'midstream' || r === 'component';
  if (filterKey === 'oem') return r === 'oem';
  if (filterKey === 'retail_service') return r === 'service' || r === 'retail_service';
  if (filterKey === 'epc_infra') return r === 'epc_infra' || /\b(epc|infra|contractor|turnkey|power t&d)\b/.test(txt);
  return true;
}

function renderFinderColCard(s, queue) {
  return `
    <div class="tr-finder-card">
      <div class="tr-finder-card-top">
        <div class="tr-finder-sym-wrap">
          <button type="button" class="tr-sym-link" data-tr-chart="${esc(s.symbol)}">${esc(s.symbol)}</button>
          ${renderStagePill(s.subStage, s.isFreshStage2)}
          ${renderTriggerTags(s.triggers)}
          ${s.isTightBase ? '<span class="tr-tight-pill">TIGHT</span>' : ''}
          ${s.valueChainRole && s.valueChainRole !== 'unknown' ? `<span class="tr-role-tag">${esc(s.valueChainRole)}</span>` : ''}
        </div>
        <span class="${pctClass(s.ret1m)} tr-mono">${fmtPct(s.ret1m)}</span>
      </div>
      <div class="tr-finder-card-sub">${esc(s.name || s.symbol)} · ${esc(s.industry || '')} · RVOL ${s.rvol != null ? `${Number(s.rvol).toFixed(1)}×` : '—'}</div>
      ${s.productsSnippet ? `<div class="tr-finder-card-snip">${esc(s.productsSnippet.slice(0, 145))}</div>` : ''}
    </div>
  `;
}

export function renderSearchResults() {
  const wrap = document.getElementById('tr-finder-results');
  if (!wrap) return;
  const res = state.searchResult;
  if (!res) {
    wrap.innerHTML = '<div class="tr-empty-box">Search a theme, product, or acronym (e.g. <strong>HVDC transformer</strong>, <strong>BESS</strong>, <strong>Kavach</strong>) or map a leader’s supply chain to split <strong>Surging Leaders</strong> from <strong>3-Gate Unextended Watchlist</strong>.</div>';
    return;
  }

  const leaders = (res.leaders || []).filter(r => matchesRoleFilter(r, state.searchRoleFilter));
  const second = (res.secondOrder || []).filter(r => matchesRoleFilter(r, state.searchRoleFilter));
  const tightSyms = second.filter(s => s.isTightBase).map(s => s.symbol);
  const allSecondSyms = second.map(s => s.symbol);
  const leadQueue = leaders.map(s => s.symbol);
  const secQueue = second.map(s => s.symbol);

  const cov = document.getElementById('tr-finder-coverage');
  if (cov) {
    cov.textContent = `Hybrid RRF (${res.hybridMode || 'rrf'}) · ${res.matchedCount || 0} matches · ${res.indexedProfilesCount || 0} profiles · ${res.searchDurationMs || 0}ms`;
  }

  wrap.innerHTML = `
    <div class="tr-finder-summary-bar">
      <span class="tr-muted">Showing <strong>${leaders.length}</strong> Surging Leaders &amp; <strong>${second.length}</strong> Unextended 2nd-Order (${esc(state.searchRoleFilter)})</span>
      <div class="tr-finder-summary-actions">
        ${tightSyms.length ? `<button type="button" class="tr-exec-btn is-primary" id="tr-wl-tight-btn">+ Watchlist TIGHT (${tightSyms.length})</button>` : ''}
        ${allSecondSyms.length ? `<button type="button" class="tr-exec-btn" id="tr-wl-second-btn">+ Watchlist 2nd-Order (${allSecondSyms.length})</button>` : ''}
      </div>
    </div>
    <div class="tr-finder-grid">
      <div class="tr-result-col">
        <div class="tr-col-hdr"><span>Surging Leaders (${leaders.length})</span></div>
        <div class="tr-col-list">
          ${leaders.map(s => renderFinderColCard(s, leadQueue)).join('') || '<div class="tr-dr-note">No surging leaders in this role filter.</div>'}
        </div>
      </div>
      <div class="tr-result-col">
        <div class="tr-col-hdr is-watch"><span>3-Gate Unextended Watchlist (${second.length})</span></div>
        <div class="tr-col-list">
          ${second.map(s => renderFinderColCard(s, secQueue)).join('') || '<div class="tr-dr-note">No unextended candidates in this role filter.</div>'}
        </div>
      </div>
    </div>
  `;

  wrap.querySelectorAll('[data-tr-chart]').forEach(btn => {
    btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-tr-chart'), [...leadQueue, ...secQueue]));
  });
  document.getElementById('tr-wl-tight-btn')?.addEventListener('click', () => {
    openWatchlistModal(`${res.query || 'Theme'} TIGHT`, tightSyms, `${tightSyms.length} tight-base candidates`);
  });
  document.getElementById('tr-wl-second-btn')?.addEventListener('click', () => {
    openWatchlistModal(`${res.query || 'Theme'} 2nd-Order`, allSecondSyms, `${allSecondSyms.length} unextended beneficiaries`);
  });
}

export async function runProductSearch(qOverride) {
  const inp = document.getElementById('tr-product-query');
  const excl = document.getElementById('tr-product-exclude')?.value || '';
  const smart = document.getElementById('tr-smart-filter-toggle')?.checked !== false;
  const q = String(qOverride ?? inp?.value ?? '').trim();
  if (!q) return toast('Enter a product, material, or theme keyword.', 'info');
  if (inp && qOverride != null) inp.value = q;
  state.searchQuery = q;
  state.searchExclude = excl;
  state.searchSmartFilter = smart;

  const seq = ++state.srchSeq;
  const wrap = document.getElementById('tr-finder-results');
  if (wrap) wrap.innerHTML = '<div class="tr-empty-cell">Running Hybrid RRF search across PostgreSQL profiles &amp; filings…</div>';
  try {
    const json = await fetchSearch({
      q,
      negate: excl,
      extraTerms: state.searchActiveExtraTerms.join(','),
      smart,
    });
    if (seq !== state.srchSeq) return;
    state.searchResult = json;
    renderSearchResults();
  } catch (err) {
    if (seq !== state.srchSeq) return;
    toast(err?.message || 'Search failed', 'error');
    if (wrap) wrap.innerHTML = `<div class="tr-empty-cell">${esc(err?.message || 'Search failed')}</div>`;
  }
}

export async function loadCustomChips() {
  try {
    const json = await fetchCustomThemes();
    state.customThemes = json?.themes || [];
    const wrap = document.getElementById('tr-custom-chips-wrap');
    const row = document.getElementById('tr-custom-chips');
    if (!wrap || !row) return;
    if (!state.customThemes.length) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'flex';
    row.innerHTML = state.customThemes.map(c => `
      <span class="tr-custom-chip">
        <button type="button" class="tr-chip" data-custom-q="${esc(c.query)}" data-custom-ex="${esc((c.excludeTerms || []).join(', '))}">${esc(c.label)}</button>
        <button type="button" class="tr-chip-del" data-del-chip="${esc(c.id)}" title="Delete saved chip">×</button>
      </span>
    `).join('');
    row.querySelectorAll('[data-custom-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        const ex = document.getElementById('tr-product-exclude');
        if (ex) ex.value = btn.getAttribute('data-custom-ex') || '';
        runProductSearch(btn.getAttribute('data-custom-q'));
      });
    });
    row.querySelectorAll('[data-del-chip]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await deleteCustomTheme(btn.getAttribute('data-del-chip'));
        loadCustomChips();
      });
    });
  } catch { /* silent */ }
}

/* ── Phrase Spikes (Curated + Emergent) ── */

function getFilteredSpikes() {
  let rows = [...(state.spData?.spikes || state.spData?.phrases || [])];
  if (state.spTier && state.spTier !== 'all') {
    rows = rows.filter(p => (p.tier || 'curated') === state.spTier);
  }
  if (state.spVerdict && state.spVerdict !== 'all') {
    rows = rows.filter(p => p.verdict === state.spVerdict);
  }
  if (state.spCategory && state.spCategory !== 'all') {
    rows = rows.filter(p => p.category === state.spCategory);
  }
  const q = (state.spSearch || '').trim().toLowerCase();
  if (q) {
    rows = rows.filter(p => `${p.label} ${p.category} ${(p.topStocks || []).map(s => s.symbol).join(' ')}`.toLowerCase().includes(q));
  }
  return rows;
}

function renderSpikeDetail(p) {
  const el = document.getElementById('tr-sp-detail');
  if (!el) return;
  if (!p) {
    el.innerHTML = '<div class="tr-drill-empty">Select a phrase row to inspect v2 PDF catalysts, evidence snippets, and run an AI signal-vs-hype brief.</div>';
    return;
  }
  const syms = (p.topStocks || []).map(s => s.symbol);
  const ai = p.aiBrief;
  el.innerHTML = `
    <div class="tr-lab-detail-hdr">
      <div>
        <div class="tr-lab-detail-title">${esc(p.label)}</div>
        <div class="tr-muted">${esc(p.category)} · ${p.tier === 'emergent' ? `Emergent · z=${p.zBurst != null ? Number(p.zBurst).toFixed(1) : '—'}` : 'Curated'}</div>
      </div>
      <span class="tr-verdict-pill ${verdictClass(p.verdict)}">${esc(p.verdict)}</span>
    </div>
    ${p.v2CatalystCount ? `<div class="tr-v2-cat-banner">Backed by <strong>${p.v2CatalystCount}</strong> v2 full-PDF catalyst${p.v2CatalystCount === 1 ? '' : 's'} (2.0× weight)</div>` : ''}
    ${ai ? `<div class="tr-ai-box"><div class="tr-ai-theme-title">${esc(ai.verdict_headline)}</div><div class="tr-ai-thesis">${esc(ai.why_now || '')}</div></div>` : ''}
    <div class="tr-sp-stocks">
      ${(p.topStocks || []).slice(0, 10).map(s => `
        <button type="button" class="tr-sym-chip" data-sp-chart="${esc(s.symbol)}">${esc(s.symbol)} <span class="${pctClass(s.ret1m)}">${fmtPct(s.ret1m)}</span></button>
      `).join('')}
    </div>
    <div class="tr-sp-snips">
      ${(p.recentSnippets || []).slice(0, 4).map(sn => `
        <div class="tr-sp-snip">
          <div class="tr-sp-snip-top"><strong>${esc(sn.symbol)}</strong><span>${esc(sn.source)} · ${esc(sn.date)}</span></div>
          <p>${esc(sn.text)}</p>
        </div>
      `).join('')}
    </div>
    <div class="tr-lab-detail-foot">
      <button type="button" class="tr-exec-btn" id="tr-sp-ai-btn" ${state.spAiLoadingId === p.id ? 'disabled' : ''}>${state.spAiLoadingId === p.id ? 'Checking…' : 'AI Brief'}</button>
      <button type="button" class="tr-exec-btn is-primary" id="tr-sp-search-btn">Search Theme</button>
      <button type="button" class="tr-exec-btn is-brief" id="tr-sp-pdf-btn">PDF Brief</button>
    </div>
  `;
  el.querySelectorAll('[data-sp-chart]').forEach(btn => {
    btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-sp-chart'), syms));
  });
  document.getElementById('tr-sp-search-btn')?.addEventListener('click', () => runProductSearch(p.searchQuery || p.label));
  document.getElementById('tr-sp-pdf-btn')?.addEventListener('click', () => openThemeBriefModal({ type: 'phrase', id: p.id, label: p.label }));
  document.getElementById('tr-sp-ai-btn')?.addEventListener('click', async () => {
    state.spAiLoadingId = p.id;
    renderSpikeDetail(p);
    try {
      const json = await postPhraseAiBrief({
        phraseId: p.id,
        label: p.label,
        verdict: p.verdict,
        snippets: (p.recentSnippets || []).slice(0, 6),
      });
      if (json?.aiBrief) {
        p.aiBrief = json.aiBrief;
        toast('Generated AI signal-vs-hype brief.', 'success');
      }
    } catch (err) {
      toast(err?.message || 'AI brief failed', 'error');
    } finally {
      state.spAiLoadingId = null;
      renderSpikeDetail(p);
    }
  });
}

export function renderSpikesTable() {
  const tbody = document.getElementById('tr-sp-tbody');
  const meta = document.getElementById('tr-sp-meta');
  if (!tbody) return;
  const rows = getFilteredSpikes();
  const k = state.spData?.kpis;
  if (meta && k) {
    meta.textContent = `${k.confirmedThemes || 0} confirmed · ${k.emergentThemesCount ?? 0} emergent · ${k.v2CatalystsScanned ?? 0} v2 PDF docs`;
  }
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="tr-empty-cell">${state.spLoading ? 'Scanning filings, news & v2 PDF catalysts…' : 'No phrase spikes match current filters.'}</td></tr>`;
    renderSpikeDetail(null);
    return;
  }
  if (!state.spSelectedId || !rows.some(r => r.id === state.spSelectedId)) {
    state.spSelectedId = rows[0].id;
  }
  tbody.innerHTML = rows.slice(0, 60).map(p => `
    <tr class="tr-row ${p.id === state.spSelectedId ? 'is-selected' : ''}" data-sp-id="${esc(p.id)}">
      <td>
        <div class="tr-sp-lbl-cell">
          <strong>${esc(p.label)}</strong>
          ${p.tier === 'emergent' ? `<span class="tr-tier-pill is-emergent">z=${p.zBurst != null ? Number(p.zBurst).toFixed(1) : 'NEW'}</span>` : ''}
          ${p.v2CatalystCount ? `<span class="tr-tier-pill is-v2">v2×${p.v2CatalystCount}</span>` : ''}
        </div>
      </td>
      <td><span class="tr-verdict-pill ${verdictClass(p.verdict)}">${esc(p.verdict)}</span></td>
      <td class="num">${Math.round(p.velocityScore || 0)}</td>
      <td class="num">${p.spikeRatio != null ? `${Number(p.spikeRatio).toFixed(1)}×` : '—'}</td>
      <td class="num">${p.totalRecentCos || 0}</td>
      <td class="num ${pctClass(p.avgRet1m)}">${fmtPct(p.avgRet1m)}</td>
    </tr>
  `).join('');

  tbody.querySelectorAll('tr[data-sp-id]').forEach(tr => {
    tr.addEventListener('click', () => {
      state.spSelectedId = tr.getAttribute('data-sp-id');
      tbody.querySelectorAll('tr[data-sp-id]').forEach(r => r.classList.toggle('is-selected', r.getAttribute('data-sp-id') === state.spSelectedId));
      renderSpikeDetail(rows.find(x => x.id === state.spSelectedId));
    });
  });
  renderSpikeDetail(rows.find(x => x.id === state.spSelectedId) || rows[0]);
}

export async function loadSpikesData(force = false) {
  const seq = ++state.spSeq;
  state.spLoading = true;
  renderSpikesTable();
  try {
    const json = await fetchPhraseSpikes({ days: state.spDays, force });
    if (seq !== state.spSeq) return;
    state.spData = json;
    const catSel = document.getElementById('tr-sp-category');
    const spRows = json?.spikes || json?.phrases || [];
    if (catSel && Array.isArray(spRows)) {
      const cats = [...new Set(spRows.map(p => p.category).filter(Boolean))].sort();
      const cur = catSel.value || 'all';
      catSel.innerHTML = `<option value="all">All Categories</option>${cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}`;
      if (Array.from(catSel.options).some(o => o.value === cur)) catSel.value = cur;
    }
    renderSpikesTable();
    renderActionStrip();
  } catch (err) {
    if (seq !== state.spSeq) return;
    toast(err?.message || 'Failed to load phrase spikes', 'error');
  } finally {
    if (seq === state.spSeq) state.spLoading = false;
  }
}

/* ── Topbar Warmup Popover ── */

function renderWarmupUi(st) {
  state.warmupStatus = st;
  const pill = document.getElementById('tr-warmup-pill');
  const pillTxt = document.getElementById('tr-warmup-pill-txt');
  const dot = document.getElementById('tr-warmup-dot');
  const bar = document.getElementById('tr-warmup-bar-fill');
  const txt = document.getElementById('tr-warmup-status');
  const btn = document.getElementById('tr-warm-profiles-btn');

  const totalProf = st?.profiledTotal ?? state.overview?.kpis?.indexedProfilesCount ?? 0;
  const stale = st?.staleCount ?? 0;
  const legacyV1 = st?.legacyVersionCount ?? 0;
  const running = Boolean(st?.running);

  if (dot) dot.classList.toggle('is-running', running);
  if (pill) pill.classList.toggle('is-running', running);
  if (pillTxt) {
    const v1Tag = legacyV1 > 0 ? ` (${Number(legacyV1).toLocaleString('en-IN')} v1)` : '';
    pillTxt.textContent = running
      ? `Warming ${st.processed ?? 0}/${st.totalCandidates ?? 0}…`
      : `Profiles: ${Number(totalProf).toLocaleString('en-IN')} · ${stale} stale${v1Tag}`;
  }
  if (bar) {
    const pct = running && st.totalCandidates > 0 ? Math.round(((st.processed || 0) / st.totalCandidates) * 100) : (totalProf > 0 ? 100 : 0);
    bar.style.width = `${pct}%`;
  }
  if (txt) {
    txt.textContent = running
      ? `Enriching ${st.lastSymbol || '…'} (${st.processed || 0}/${st.totalCandidates || 0}, +${st.succeeded || 0} saved)`
      : `${Number(totalProf).toLocaleString('en-IN')} indexed in Postgres · ${stale} filing-stale${legacyV1 > 0 ? ` · ${Number(legacyV1).toLocaleString('en-IN')} legacy v1` : ''}`;
  }
  if (btn) {
    btn.textContent = running ? 'Stop Warmup' : 'Start Warmup';
    btn.classList.toggle('is-stop', running);
  }
}

export async function refreshWarmupStatus() {
  try {
    const st = await fetchWarmupStatus();
    renderWarmupUi(st);
    if (st?.running && !state.warmupTimer) {
      state.warmupTimer = setInterval(refreshWarmupStatus, 3000);
    } else if (!st?.running && state.warmupTimer) {
      clearInterval(state.warmupTimer);
      state.warmupTimer = null;
    }
  } catch { /* silent */ }
}

export function bindHuntHandlers() {
  document.getElementById('tr-product-search-btn')?.addEventListener('click', () => runProductSearch());
  document.getElementById('tr-product-query')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') runProductSearch();
  });

  document.querySelectorAll('#tr-quick-chips [data-q]').forEach(btn => {
    btn.addEventListener('click', () => runProductSearch(btn.getAttribute('data-q')));
  });

  document.querySelectorAll('#tr-role-pills [data-role]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.searchRoleFilter = btn.getAttribute('data-role') || 'all';
      document.querySelectorAll('#tr-role-pills [data-role]').forEach(b => b.classList.toggle('active', b === btn));
      renderSearchResults();
    });
  });

  document.getElementById('tr-expand-query-btn')?.addEventListener('click', async () => {
    const q = (document.getElementById('tr-product-query')?.value || '').trim();
    if (!q) return toast('Type a query first to expand.', 'info');
    const panel = document.getElementById('tr-expand-panel');
    if (panel) { panel.style.display = 'block'; panel.textContent = 'Expanding upstream materials & value-chain terms…'; }
    try {
      const json = await postExpandQuery(q);
      const terms = json?.expansion?.terms || json?.terms || [];
      if (panel) {
        panel.innerHTML = terms.length
          ? `<span>Expanded:</span> ${terms.map(t => `<button type="button" class="tr-mini-kw" data-exp-term="${esc(t)}">${esc(t)}</button>`).join('')}`
          : '<span class="tr-muted">No extra terms suggested.</span>';
        panel.querySelectorAll('[data-exp-term]').forEach(b => {
          b.addEventListener('click', () => {
            const term = b.getAttribute('data-exp-term');
            if (!state.searchActiveExtraTerms.includes(term)) state.searchActiveExtraTerms.push(term);
            b.classList.add('active');
            runProductSearch(q);
          });
        });
      }
    } catch (err) {
      if (panel) panel.textContent = err?.message || 'Expansion failed';
    }
  });

  document.getElementById('tr-save-theme-btn')?.addEventListener('click', () => {
    const el = document.getElementById('tr-save-theme-inline');
    if (el) el.style.display = el.style.display === 'none' ? 'flex' : 'none';
  });
  document.getElementById('tr-save-theme-cancel')?.addEventListener('click', () => {
    const el = document.getElementById('tr-save-theme-inline');
    if (el) el.style.display = 'none';
  });
  document.getElementById('tr-save-theme-confirm')?.addEventListener('click', async () => {
    const label = (document.getElementById('tr-save-theme-name')?.value || '').trim();
    const query = (document.getElementById('tr-product-query')?.value || '').trim();
    const ex = (document.getElementById('tr-product-exclude')?.value || '').split(',').map(x => x.trim()).filter(Boolean);
    if (!label || !query) return toast('Enter both label and query.', 'info');
    try {
      await postCustomTheme({ label, query, excludeTerms: ex, sourceType: 'search' });
      const el = document.getElementById('tr-save-theme-inline');
      if (el) el.style.display = 'none';
      loadCustomChips();
      toast(`Saved theme chip "${label}"`, 'success');
    } catch (e) { toast(e?.message || 'Save failed', 'error'); }
  });

  document.getElementById('tr-supply-chain-btn')?.addEventListener('click', async () => {
    const sym = (document.getElementById('tr-leader-input')?.value || '').trim().toUpperCase();
    if (!sym) return toast('Enter a leader ticker (e.g. ABB, SIEMENS).', 'info');
    const banner = document.getElementById('tr-supply-chain-banner');
    if (banner) { banner.style.display = 'block'; banner.textContent = `Mapping ${sym} supply chain via AI…`; }
    try {
      const json = await postSupplyChain(sym);
      const sc = json?.supplyChain;
      if (banner && sc) {
        const kws = [...(sc.suppliers_materials || []), ...(sc.components || [])].slice(0, 6);
        banner.innerHTML = `<strong>${esc(sym)} 2nd-Order Map:</strong> ${esc(sc.thesis || '')} ${kws.map(k => `<button type="button" class="tr-mini-kw" data-sc-kw="${esc(k)}">${esc(k)}</button>`).join('')}`;
        banner.querySelectorAll('[data-sc-kw]').forEach(b => {
          b.addEventListener('click', () => runProductSearch(b.getAttribute('data-sc-kw')));
        });
      }
      if (json?.searchResult) {
        state.searchResult = json.searchResult;
        renderSearchResults();
      }
    } catch (err) {
      if (banner) banner.textContent = err?.message || 'Supply-chain mapping failed';
    }
  });

  // Phrase Spikes
  document.getElementById('tr-sp-search')?.addEventListener('input', e => {
    state.spSearch = e.target.value || '';
    renderSpikesTable();
  });
  document.getElementById('tr-sp-days')?.addEventListener('change', e => {
    state.spDays = Number(e.target.value) || 30;
    saveViewPrefs();
    loadSpikesData(false);
  });
  document.getElementById('tr-sp-category')?.addEventListener('change', e => {
    state.spCategory = e.target.value || 'all';
    renderSpikesTable();
  });
  document.querySelectorAll('#tr-sp-verdict-pills [data-sp-verdict]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.spVerdict = btn.getAttribute('data-sp-verdict') || 'all';
      document.querySelectorAll('#tr-sp-verdict-pills [data-sp-verdict]').forEach(b => b.classList.toggle('active', b === btn));
      renderSpikesTable();
    });
  });
  document.querySelectorAll('#tr-sp-tier-pills [data-sp-tier]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.spTier = btn.getAttribute('data-sp-tier') || 'all';
      document.querySelectorAll('#tr-sp-tier-pills [data-sp-tier]').forEach(b => b.classList.toggle('active', b === btn));
      renderSpikesTable();
    });
  });
  document.getElementById('tr-sp-refresh-btn')?.addEventListener('click', () => loadSpikesData(true));

  // Topbar Warmup Popover
  const pill = document.getElementById('tr-warmup-pill');
  const pop = document.getElementById('tr-warmup-popover');
  pill?.addEventListener('click', e => {
    e.stopPropagation();
    const open = pop && pop.style.display !== 'none';
    if (pop) pop.style.display = open ? 'none' : 'flex';
    pill.setAttribute('aria-expanded', open ? 'false' : 'true');
    if (!open) refreshWarmupStatus();
  });
  document.addEventListener('click', e => {
    if (pop && pop.style.display !== 'none' && !pop.contains(e.target) && !pill?.contains(e.target)) {
      pop.style.display = 'none';
      pill?.setAttribute('aria-expanded', 'false');
    }
  });
  document.getElementById('tr-warm-profiles-btn')?.addEventListener('click', async () => {
    try {
      if (state.warmupStatus?.running) {
        await postWarmupStop();
        toast('Stopping profile warmup…', 'info');
      } else {
        const limit = Number(document.getElementById('tr-warmup-limit')?.value || 800);
        await postWarmupStart(limit, false);
        toast(`Started profile warmup (${limit} stocks).`, 'success');
      }
      refreshWarmupStatus();
    } catch (e) { toast(e?.message || 'Warmup request failed', 'error'); }
  });
  document.getElementById('tr-enrich-missing-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('tr-enrich-missing-btn');
    if (btn) btn.disabled = true;
    try {
      const q = state.searchQuery || 'industrial';
      const json = await postEnrichMissing({ query: q, candidates: [], force: false });
      toast(`Enriched ${json?.enrichedCount ?? 0} missing profile(s).`, 'success');
      refreshWarmupStatus();
    } catch (e) { toast(e?.message || 'Enrich failed', 'error'); }
    finally { if (btn) btn.disabled = false; }
  });
}
