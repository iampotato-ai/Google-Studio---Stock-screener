(function () {
  'use strict';

  const state = {
    initialized: false,
    loading: false,
    activeTab: 'subthemes',
    overview: null,
    selectedGroupId: null,
    lifecycleFilter: 'all',
    searchFilter: '',
    cleanOnly: false,
    sortKey: 'heatScore',
    sortDir: 'desc',
    horizon: '1m',
    quickSort: 'heat',
    groupMode: 'all',
    breadthMode: '50',
    stagePanelStage: 2,
    drillDetailsOpen: false,
    drillSortKey: 'rsRank',
    drillSortDir: 'desc',
    drillSearch: '',
    drillMode: 'all',
    pinnedIds: [],
    storyRefs: {},
    capTier: 'all',
    minSize: 3,
    windowDays: 30,
    aiNaming: false,
    scLoading: false,
    supplyChain: null,
    searchResult: null,
    finderSort: 'tightness',
    clLoading: false,
    clData: null,
    clWindow: 'blend',
    clPool: 120,
    clThreshold: 0.46,
    clCrossOnly: false,
    clSelectedId: null,
    clAiLoadingId: null,
    spLoading: false,
    spData: null,
    spDays: 30,
    spCategory: 'all',
    spVerdict: 'all',
    spSearch: '',
    spSortKey: 'velocityScore',
    spSortDir: 'desc',
    spSelectedId: null,
    spAiLoadingId: null,
    rrgLoading: false,
    rrgData: null,
    rrgBench: 'market',
    rrgWeeks: 8,
    rrgLookback: 20,
    rrgFilter: 'all',
    rrgSearch: '',
    rrgSortKey: 'breadth50Delta',
    rrgSortDir: 'desc',
    rrgSelectedId: null,
    ovSeq: 0,
    clSeq: 0,
    spSeq: 0,
    rrgSeq: 0,
    activeKpiDrawer: null,
    warmupTimer: null,
    warmupStatus: null,
    finderExclude: '',
    finderSmartFilter: true,
    finderBaseQuery: '',
    finderExpansion: null,
    finderExpanding: false,
    finderActiveExtraTerms: [],
    finderEnriching: false,
    customThemes: [],
    pendingSaveSource: 'search',
    alerts: [],
    alertsOpen: false,
    alertsLoading: false,
    alertsEvalResult: null,
    wlLists: [],
    wlPendingSymbols: [],
    wlSaving: false,
    confData: null,
    confBySymbol: {},
    confOpen: false,
    confLoading: false,
    confFilter: 'all',
    briefTarget: null,
    briefData: null,
  };

  function esc(v) {
    return String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtPct(v, showPlus = true) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    return `${showPlus && n > 0 ? '+' : ''}${n.toFixed(1)}%`;
  }

  function pctClass(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return 'tr-muted';
    const n = Number(v);
    if (n > 0) return 'tr-pos';
    if (n < 0) return 'tr-neg';
    return 'tr-muted';
  }

  function heatColor(score) {
    if (score >= 72) return '#10b981';
    if (score >= 55) return '#3b82f6';
    if (score >= 38) return '#f59e0b';
    return '#64748b';
  }

  function lifeBadgeClass(life) {
    if (life === 'Emerging') return 'is-emerging';
    if (life === 'Accelerating') return 'is-accelerating';
    if (life === 'Crowded') return 'is-crowded';
    return 'is-cooling';
  }

  function shortModel(m) {
    const s = String(m || '');
    return s.includes('/') ? s.split('/').pop() : s;
  }

  function openChartInNewTab(symbol, opts = {}) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return;
    if (typeof window.purgeBloatedAppCookies === 'function') {
      window.purgeBloatedAppCookies();
    }
    const params = new URLSearchParams({ view: 'charts', symbol: sym });
    if (Array.isArray(opts.queue) && opts.queue.length >= 2) {
      params.set('queue', opts.queue.slice(0, 40).join(','));
    }
    if (opts.rv) {
      params.set('rv', '1');
    }
    const targetUrl = `/dashboard?${params.toString()}`;
    const link = document.createElement('a');
    link.href = targetUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  function openChartForSymbol(symbol, queueSymbols) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return;
    const queue = Array.isArray(queueSymbols)
      ? Array.from(new Set(queueSymbols.map(s => String(s || '').trim().toUpperCase()).filter(Boolean)))
      : [];
    openChartInNewTab(sym, { queue });
  }

  function openRvForSymbol(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return;
    openChartInNewTab(sym, { rv: true });
  }

  function showTrToast(msg, type = 'info') {
    if (typeof window.showToast === 'function') window.showToast(msg, type);
  }

  const TR_PIN_STORAGE_KEY = 'tr_pinned_themes_v1';
  const TR_PREFS_STORAGE_KEY = 'tr_view_prefs_v1';

  function loadPinnedIds() {
    try {
      const raw = localStorage.getItem(TR_PIN_STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      state.pinnedIds = Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x) : [];
    } catch {
      state.pinnedIds = [];
    }
  }

  function isPinnedTheme(gid) {
    return state.pinnedIds.includes(gid);
  }

  function togglePinTheme(gid) {
    if (!gid) return;
    const idx = state.pinnedIds.indexOf(gid);
    const added = idx === -1;
    if (added) state.pinnedIds.unshift(gid);
    else state.pinnedIds.splice(idx, 1);
    try {
      localStorage.setItem(TR_PIN_STORAGE_KEY, JSON.stringify(state.pinnedIds));
    } catch {}
    const grp = (state.overview?.themes || []).find(t => t.id === gid);
    showTrToast(added ? `Pinned ${grp?.name || 'theme'}` : `Unpinned ${grp?.name || 'theme'}`, 'info');
    renderThemesTable();
    if (gid === state.selectedGroupId && grp) renderDrilldown(grp);
  }

  function saveViewPrefs() {
    try {
      localStorage.setItem(TR_PREFS_STORAGE_KEY, JSON.stringify({
        horizon: state.horizon,
        breadthMode: state.breadthMode,
        groupMode: state.groupMode,
        quickSort: state.quickSort,
        cleanOnly: state.cleanOnly,
        drillDetailsOpen: state.drillDetailsOpen,
      }));
    } catch {}
  }

  function loadViewPrefs() {
    try {
      const raw = localStorage.getItem(TR_PREFS_STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (['1d', '1w', '1m', '3m', '6m'].includes(p.horizon)) state.horizon = p.horizon;
      if (['20', '50'].includes(p.breadthMode)) state.breadthMode = p.breadthMode;
      if (['all', 'group'].includes(p.groupMode)) state.groupMode = p.groupMode;
      if (['heat', 'return', 'rs'].includes(p.quickSort)) {
        state.quickSort = p.quickSort;
        state.sortKey = p.quickSort === 'return' ? 'horizonRet' : p.quickSort === 'rs' ? 'rsPctRank' : 'heatScore';
      }
      if (typeof p.cleanOnly === 'boolean') state.cleanOnly = p.cleanOnly;
      if (typeof p.drillDetailsOpen === 'boolean') state.drillDetailsOpen = p.drillDetailsOpen;
    } catch {}
  }

  function syncPrefsToControls() {
    document.querySelectorAll('#tr-horizon-pills [data-horizon]').forEach(b =>
      b.classList.toggle('active', b.getAttribute('data-horizon') === state.horizon)
    );
    document.querySelectorAll('#tr-breadth-pills [data-bmode]').forEach(b =>
      b.classList.toggle('active', b.getAttribute('data-bmode') === state.breadthMode)
    );
    document.querySelectorAll('#tr-group-pills [data-group]').forEach(b =>
      b.classList.toggle('active', b.getAttribute('data-group') === state.groupMode)
    );
    document.querySelectorAll('#tr-quicksort-pills [data-qsort]').forEach(b =>
      b.classList.toggle('active', b.getAttribute('data-qsort') === state.quickSort)
    );
    const cleanEl = document.getElementById('tr-filter-clean-only');
    if (cleanEl) cleanEl.checked = state.cleanOnly;
    syncSortHeaderIndicators();
  }

  function syncSortHeaderIndicators() {
    document.querySelectorAll('#tr-themes-table th[data-sort]').forEach(h => {
      const active = h.getAttribute('data-sort') === state.sortKey;
      h.classList.toggle('active-sort', active);
      if (active) h.setAttribute('data-dir', state.sortDir);
      else h.removeAttribute('data-dir');
    });
  }

  function hasActiveFilters() {
    return (
      state.lifecycleFilter !== 'all' ||
      state.searchFilter.trim() !== '' ||
      state.cleanOnly ||
      state.capTier !== 'all' ||
      state.minSize !== 3 ||
      state.windowDays !== 30
    );
  }

  function resetAllFilters() {
    const needsReload = state.capTier !== 'all' || state.minSize !== 3 || state.windowDays !== 30;
    state.lifecycleFilter = 'all';
    state.searchFilter = '';
    state.cleanOnly = false;
    state.capTier = 'all';
    state.minSize = 3;
    state.windowDays = 30;
    const fInp = document.getElementById('tr-filter-search');
    if (fInp) fInp.value = '';
    const cleanEl = document.getElementById('tr-filter-clean-only');
    if (cleanEl) cleanEl.checked = false;
    const capEl = document.getElementById('tr-filter-cap');
    if (capEl) capEl.value = 'all';
    const sizeEl = document.getElementById('tr-filter-size');
    if (sizeEl) sizeEl.value = '3';
    const daysEl = document.getElementById('tr-filter-days');
    if (daysEl) daysEl.value = '30';
    document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(b =>
      b.classList.toggle('active', b.getAttribute('data-life') === 'all')
    );
    const advBtn = document.getElementById('tr-adv-filters-btn');
    if (advBtn) {
      advBtn.classList.remove('is-active');
      advBtn.innerHTML = '<span>Filters ▾</span>';
    }
    saveViewPrefs();
    if (needsReload) {
      loadOverview(false);
    } else {
      renderThemesTable();
      const grp = (state.overview?.themes || []).find(t => t.id === state.selectedGroupId) || null;
      if (grp) renderDrilldown(grp);
    }
  }

  function copyTickersToClipboard(symbols, label) {
    const clean = Array.from(new Set((symbols || []).map(s => String(s || '').trim().toUpperCase()).filter(Boolean)));
    if (!clean.length) {
      showTrToast('No tickers to copy.', 'info');
      return;
    }
    const text = clean.join(', ');
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text)
        .then(() => showTrToast(`Copied ${clean.length} ticker${clean.length === 1 ? '' : 's'} (${label})`, 'success'))
        .catch(() => fallbackCopyText(text, clean.length, label));
    } else {
      fallbackCopyText(text, clean.length, label);
    }
  }

  function fallbackCopyText(text, count, label) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showTrToast(`Copied ${count} ticker${count === 1 ? '' : 's'} (${label})`, 'success');
    } catch {
      showTrToast('Copy failed — browser blocked clipboard access.', 'error');
    }
  }

  function exportThemesCsv() {
    const rows = getFilteredThemes();
    if (!rows.length) {
      showTrToast('No rows match current filters to export.', 'info');
      return;
    }
    const h = state.horizon;
    const meta = HORIZON_META[h] || HORIZON_META['1m'];
    const csvEsc = v => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ['Theme', 'ParentSector', 'Lifecycle', 'Heat', 'Delta7D', 'RS', 'RSDelta1W', 'DominantStage', `Ret_${meta.short}`, `Breadth_${state.breadthMode === '20' ? '21E' : '50D'}`, 'Live', 'Total', `SectorRet_${meta.short}`, 'AlphaVsSec', 'EP', 'MYB', 'BS', 'Sympathy', 'Pinned'];
    const lines = [header.join(',')];
    rows.forEach(t => {
      const rMain = getThemeHorizonRet(t, h);
      const secRet = getThemeSectorRet(t, h);
      const alpha = (rMain != null && secRet != null) ? (rMain - secRet).toFixed(1) : '';
      lines.push([
        t.name, t.parentSector, t.lifecycle, t.heatScore, t.heatDelta7d ?? '',
        t.rsPctRank ?? '', t.rsDelta1w ?? '', `S${t.dominantStage || 2}`,
        rMain != null ? rMain.toFixed(1) : '', getThemeBreadth(t),
        state.cleanOnly ? (t.cleanMemberCount ?? t.stockCount) : t.stockCount,
        t.totalIndustryCount || t.stockCount,
        secRet != null ? secRet.toFixed(1) : '', alpha,
        t.epCount || 0, t.mybCount || 0, t.bsCount || 0, t.sympathyCount || 0,
        isPinnedTheme(t.id) ? 'Yes' : 'No',
      ].map(csvEsc).join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dStr = new Date().toISOString().slice(0, 10);
    a.download = `theme-radar-${meta.short.toLowerCase()}-${dStr}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showTrToast(`Exported ${rows.length} sub-themes to CSV.`, 'success');
  }

  function alertConditionLabel(cond, threshold) {
    if (cond === 'THEME_EARLY_FLIP') return 'Hits Early Flip (RRG)';
    if (cond === 'THEME_BREADTH_THRUST') return 'Breadth Thrust (<30% → ≥65% >50DMA)';
    const th = threshold != null && Number.isFinite(Number(threshold)) ? Math.round(Number(threshold)) : 60;
    return `Heat ≥ ${th}`;
  }

  function updateAlertsBadge() {
    const badge = document.getElementById('tr-alerts-badge');
    if (!badge) return;
    const activeCount = (state.alerts || []).filter(a => a.isActive).length;
    if (activeCount > 0) {
      badge.textContent = String(activeCount);
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  }

  function syncAlertScopeOptions() {
    const sel = document.getElementById('tr-alert-scope');
    if (!sel) return;
    const prev = sel.value || '*';
    const themes = [...(state.overview?.themes || [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    sel.innerHTML = `<option value="*">Any Sub-Theme (*)</option>` +
      themes.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    if (prev && Array.from(sel.options).some(o => o.value === prev)) {
      sel.value = prev;
    } else {
      sel.value = '*';
    }
  }

  function syncAlertThresholdVisibility() {
    const condSel = document.getElementById('tr-alert-cond');
    const threshInp = document.getElementById('tr-alert-thresh');
    if (!condSel || !threshInp) return;
    const show = condSel.value === 'THEME_HEAT_ABOVE';
    threshInp.style.display = show ? '' : 'none';
  }

  function renderAlertsDrawer() {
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
        bannerEl.innerHTML = `<strong>Triggered ${ev.triggered.length} match${ev.triggered.length === 1 ? '' : 'es'}:</strong> ${esc(names)}${ev.triggered.length > 4 ? ` +${ev.triggered.length - 4} more` : ''}`;
      } else {
        bannerEl.style.display = 'block';
        bannerEl.classList.add('is-quiet');
        bannerEl.textContent = `Checked ${ev.checkedCount || 0} active rule${ev.checkedCount === 1 ? '' : 's'} — no new triggers right now.`;
      }
    }

    if (!listEl) return;
    const rows = state.alerts || [];
    if (!rows.length) {
      listEl.innerHTML = `<div class="tr-alerts-empty">${state.alertsLoading ? 'Loading theme alerts…' : 'No theme alerts configured yet. Add one above or click + Alert on any sub-theme.'}</div>`;
      return;
    }

    listEl.innerHTML = rows.map(a => {
      const ts = a.lastTriggered
        ? `Fired ${new Date(a.lastTriggered).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}`
        : '';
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
            <button type="button" class="tr-exec-btn is-xs is-danger" data-tr-alert-del="${a.id}" title="Delete alert">Delete</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-tr-alert-rearm]').forEach(btn => {
      btn.addEventListener('click', () => rearmAlert(Number(btn.getAttribute('data-tr-alert-rearm'))));
    });
    listEl.querySelectorAll('[data-tr-alert-del]').forEach(btn => {
      btn.addEventListener('click', () => deleteAlert(Number(btn.getAttribute('data-tr-alert-del'))));
    });
  }

  function toggleAlertsDrawer(forceOpen, prefillThemeId) {
    const drawer = document.getElementById('tr-alerts-drawer');
    const btn = document.getElementById('tr-alerts-btn');
    if (!drawer) return;
    const next = typeof forceOpen === 'boolean' ? forceOpen : !state.alertsOpen;
    state.alertsOpen = next;
    drawer.style.display = next ? 'flex' : 'none';
    btn?.classList.toggle('is-open', next);
    if (next) {
      if (state.confOpen) toggleConfluenceDrawer(false);
      if (state.activeKpiDrawer) closeKpiDrawer();
      syncAlertScopeOptions();
      if (prefillThemeId) {
        const sel = document.getElementById('tr-alert-scope');
        if (sel && Array.from(sel.options).some(o => o.value === prefillThemeId)) {
          sel.value = prefillThemeId;
        }
      }
      syncAlertThresholdVisibility();
      loadThemeAlerts();
    }
  }

  async function loadThemeAlerts() {
    state.alertsLoading = true;
    try {
      const res = await fetch('/api/theme-radar/alerts');
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.alerts)) {
        state.alerts = json.alerts;
      }
    } catch (_) {
      /* silent */
    } finally {
      state.alertsLoading = false;
      renderAlertsDrawer();
    }
  }

  async function createAlertRule(themeId, conditionType, threshold) {
    const addBtn = document.getElementById('tr-alert-add-btn');
    if (addBtn) addBtn.disabled = true;
    try {
      const res = await fetch('/api/theme-radar/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          themeId: themeId || '*',
          conditionType: conditionType || 'THEME_HEAT_ABOVE',
          threshold: conditionType === 'THEME_HEAT_ABOVE' ? Number(threshold || 60) : null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.alerts = Array.isArray(json.alerts) ? json.alerts : state.alerts;
      renderAlertsDrawer();
      showTrToast(`Theme alert armed: ${json.alert?.themeLabel || themeId}`, 'success');
    } catch (err) {
      showTrToast(err?.message || 'Failed to save theme alert.', 'error');
    } finally {
      if (addBtn) addBtn.disabled = false;
    }
  }

  async function evaluateAlertsNow() {
    const evalBtn = document.getElementById('tr-alert-eval-btn');
    if (evalBtn) { evalBtn.disabled = true; evalBtn.textContent = 'Checking…'; }
    try {
      const res = await fetch('/api/theme-radar/alerts/evaluate', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.alerts = Array.isArray(json.alerts) ? json.alerts : state.alerts;
      state.alertsEvalResult = { triggered: json.triggered || [], checkedCount: json.checkedCount || 0 };
      renderAlertsDrawer();
      if (json.triggered?.length) {
        showTrToast(`${json.triggered.length} theme alert${json.triggered.length === 1 ? '' : 's'} triggered!`, 'success');
      } else {
        showTrToast('No theme alerts triggered right now.', 'info');
      }
    } catch (err) {
      showTrToast(err?.message || 'Failed to evaluate theme alerts.', 'error');
    } finally {
      if (evalBtn) { evalBtn.disabled = false; evalBtn.textContent = 'Check Now'; }
    }
  }

  async function rearmAlert(id) {
    if (!id) return;
    try {
      const res = await fetch(`/api/theme-radar/alerts/${id}/rearm`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      await loadThemeAlerts();
      showTrToast('Theme alert re-armed.', 'success');
    } catch (err) {
      showTrToast(err?.message || 'Failed to re-arm alert.', 'error');
    }
  }

  async function deleteAlert(id) {
    if (!id) return;
    try {
      const res = await fetch(`/api/theme-radar/alerts/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.alerts = Array.isArray(json.alerts) ? json.alerts : state.alerts.filter(a => a.id !== id);
      renderAlertsDrawer();
      showTrToast('Theme alert removed.', 'info');
    } catch (err) {
      showTrToast(err?.message || 'Failed to delete alert.', 'error');
    }
  }

  async function fetchWatchlistLists(force) {
    if (!force && state.wlLists.length) return state.wlLists;
    try {
      const res = await fetch('/api/watchlist/lists');
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.data)) {
        state.wlLists = json.data;
      }
    } catch (_) { /* ignore */ }
    return state.wlLists;
  }

  function populateWlSelect() {
    const sel = document.getElementById('tr-wl-select');
    const newWrap = document.getElementById('tr-wl-new-wrap');
    const newName = document.getElementById('tr-wl-new-name');
    if (!sel) return;
    const lists = state.wlLists || [];
    const themeWl = lists.find(l => String(l.name || '').trim().toLowerCase() === 'theme radar');
    const opts = lists.map(l => `<option value="${esc(l.id)}">${esc(l.name)} (${l.symbolCount || 0})</option>`);
    opts.push('<option value="__new__">+ Create New Watchlist…</option>');
    sel.innerHTML = opts.join('');
    if (themeWl) {
      sel.value = themeWl.id;
    } else if (lists.length) {
      sel.value = lists[0].id;
    } else {
      sel.value = '__new__';
      if (newName && !newName.value) newName.value = 'Theme Radar';
    }
    if (newWrap) newWrap.style.display = sel.value === '__new__' ? 'flex' : 'none';
  }

  async function openWatchlistModal(sectionName, symbols, subtitle) {
    const modal = document.getElementById('tr-wl-modal');
    if (!modal) return;
    const clean = Array.from(new Set(
      (Array.isArray(symbols) ? symbols : [])
        .map(s => String(s || '').trim().toUpperCase().replace(/^NSE:/, ''))
        .filter(Boolean)
    ));
    if (!clean.length) {
      showTrToast('No symbols available to save.', 'info');
      return;
    }
    state.wlPendingSymbols = clean;
    const secInp = document.getElementById('tr-wl-section-name');
    const subEl = document.getElementById('tr-wl-modal-sub');
    const countEl = document.getElementById('tr-wl-preview-count');
    const chipsEl = document.getElementById('tr-wl-chip-list');
    const fb = document.getElementById('tr-wl-feedback');
    const openLink = document.getElementById('tr-wl-open-link');
    const saveBtn = document.getElementById('tr-wl-save-btn');

    if (secInp) secInp.value = String(sectionName || 'Theme Basket').slice(0, 80);
    if (subEl) subEl.textContent = subtitle || 'Creates or appends to a named watchlist section directly.';
    if (countEl) countEl.textContent = `${clean.length} symbol${clean.length === 1 ? '' : 's'}`;
    if (chipsEl) {
      const shown = clean.slice(0, 18);
      chipsEl.innerHTML = shown.map(s => `<span class="tr-wl-chip">${esc(s)}</span>`).join('') +
        (clean.length > 18 ? `<span class="tr-wl-chip is-more">+${clean.length - 18} more</span>` : '');
    }
    if (fb) { fb.style.display = 'none'; fb.textContent = ''; fb.classList.remove('is-error'); }
    if (openLink) openLink.style.display = 'none';
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save to Watchlist'; }

    modal.style.display = 'flex';
    await fetchWatchlistLists(true);
    populateWlSelect();
  }

  function closeWatchlistModal() {
    const modal = document.getElementById('tr-wl-modal');
    if (modal) modal.style.display = 'none';
  }

  async function submitWatchlistSave() {
    if (state.wlSaving) return;
    const sel = document.getElementById('tr-wl-select');
    const newNameInp = document.getElementById('tr-wl-new-name');
    const secInp = document.getElementById('tr-wl-section-name');
    const fb = document.getElementById('tr-wl-feedback');
    const openLink = document.getElementById('tr-wl-open-link');
    const saveBtn = document.getElementById('tr-wl-save-btn');

    const sectionName = String(secInp?.value || '').trim();
    if (!sectionName) {
      if (fb) { fb.style.display = 'block'; fb.classList.add('is-error'); fb.textContent = 'Please enter a section name.'; }
      return;
    }
    const selVal = sel?.value || '';
    const createNew = selVal === '__new__';
    const payload = {
      section_name: sectionName,
      tickers: state.wlPendingSymbols.join(','),
    };
    if (createNew) {
      const wlName = String(newNameInp?.value || '').trim() || 'Theme Radar';
      payload.create_watchlist = true;
      payload.watchlist_name = wlName;
    } else if (selVal) {
      payload.watchlist_id = selVal;
    }

    state.wlSaving = true;
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
    try {
      const res = await fetch('/api/watchlist/smart-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      if (fb) {
        fb.style.display = 'block';
        fb.classList.remove('is-error');
        fb.textContent = json.message || `Saved ${state.wlPendingSymbols.length} symbol(s) to "${sectionName}".`;
      }
      if (openLink) openLink.style.display = 'inline-flex';
      if (saveBtn) saveBtn.textContent = 'Saved ✓';
      showTrToast(json.message || `Saved to "${sectionName}"`, 'success');
      fetchWatchlistLists(true);
      if (typeof window.loadWatchlistLists === 'function') {
        try { window.loadWatchlistLists(); } catch (_) { /* ignore */ }
      }
    } catch (err) {
      if (fb) {
        fb.style.display = 'block';
        fb.classList.add('is-error');
        fb.textContent = err?.message || 'Failed to save to watchlist.';
      }
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save to Watchlist'; }
    } finally {
      state.wlSaving = false;
    }
  }

  function renderConfBadge(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    const b = state.confBySymbol?.[sym];
    if (!b || b.c < 2) return '';
    const cls = b.c >= 4 ? 'is-c4' : (b.c === 3 ? 'is-c3' : 'is-c2');
    return `<span class="tr-conf-badge ${cls}" title="${esc(b.tip || `${b.c}x Confluence`)}">${b.c}×</span>`;
  }

  function getFilteredConfluenceEntries() {
    const rows = state.confData?.entries || [];
    const f = state.confFilter || 'all';
    if (f === 'triple') return rows.filter(e => e.engineCount >= 3);
    if (f === 'tight') return rows.filter(e => e.isTightBase);
    if (f === 'early_flip') return rows.filter(e => (e.signals || []).some(s => s.key === 'early_flip'));
    if (f === 'cross') return rows.filter(e => e.isCrossSectorCluster);
    return rows;
  }

  function renderConfluenceDrawer() {
    const badge = document.getElementById('tr-conf-badge');
    const meta = document.getElementById('tr-conf-meta');
    const tbody = document.getElementById('tr-conf-tbody');
    const k = state.confData?.kpis;

    if (badge) {
      const cnt = k?.totalMultiEngine || 0;
      if (cnt > 0) {
        badge.textContent = String(cnt);
        badge.style.display = 'inline-flex';
      } else {
        badge.style.display = 'none';
      }
    }
    if (meta && k) {
      meta.textContent = `${k.totalMultiEngine} stocks in 2+ engines · ${k.triplePlusCount} in 3+ · ${k.tightConfluenceCount} TIGHT base · ${k.earlyFlipConfluenceCount} Early Flip · ${k.crossSectorConfluenceCount} Cross-Sector`;
    }
    if (!tbody) return;
    if (state.confLoading && !state.confData) {
      tbody.innerHTML = '<tr><td colspan="7" class="tr-empty-cell">Scanning confluence across 5 Theme Radar engines…</td></tr>';
      return;
    }
    const rows = getFilteredConfluenceEntries();
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="tr-empty-cell">No setups match this confluence filter right now.</td></tr>';
      return;
    }
    const qSyms = rows.map(r => r.symbol);
    tbody.innerHTML = rows.slice(0, 60).map(e => `
      <tr>
        <td>
          <div class="tr-sym-cell">
            <button type="button" class="tr-sym-link" data-conf-chart="${esc(e.symbol)}">${esc(e.symbol)}</button>
            <button type="button" class="tr-rv-btn" data-conf-rv="${esc(e.symbol)}" title="Open RV Peer Comparison">RV</button>
          </div>
          <div class="tr-sym-sub">${esc(e.themeName || e.industry)}</div>
        </td>
        <td><span class="tr-conf-badge ${e.engineCount >= 4 ? 'is-c4' : (e.engineCount === 3 ? 'is-c3' : 'is-c2')}">${e.engineCount}×</span></td>
        <td>
          <div class="tr-conf-sigs">
            ${(e.signals || []).map(sig => `<span class="tr-conf-sig is-${esc(sig.key)}" title="${esc(sig.detail)}">${esc(sig.label)}</span>`).join('')}
          </div>
        </td>
        <td class="num ${pctClass(e.ret1m)}">${fmtPct(e.ret1m)}</td>
        <td class="num">${e.rvol != null ? `${e.rvol.toFixed(1)}x` : '—'}</td>
        <td class="num">${e.range10Pct != null ? `${e.range10Pct}%` : '—'}</td>
        <td class="num"><strong style="color:${heatColor(e.convictionScore)}">${e.convictionScore}</strong></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-conf-chart]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-conf-chart'), qSyms));
    });
    tbody.querySelectorAll('[data-conf-rv]').forEach(btn => {
      btn.addEventListener('click', () => openRvForSymbol(btn.getAttribute('data-conf-rv')));
    });
  }

  function rerenderActiveBadges() {
    if (state.overview?.themes) {
      const grp = state.overview.themes.find(t => t.id === state.selectedGroupId);
      if (grp) renderDrilldown(grp);
    }
    if (state.lastFinderData) renderFinderResults(state.lastFinderData);
    if (state.clData?.clusters) {
      const cl = state.clData.clusters.find(c => c.id === state.clSelectedId);
      if (cl) renderClusterDetail(cl);
    }
    if (state.spData?.spikes) {
      const sp = state.spData.spikes.find(s => s.id === state.spSelectedId);
      if (sp) renderPhraseSpikeDetail(sp);
    }
    if (state.rrgData?.items) {
      const it = state.rrgData.items.find(x => x.id === state.rrgSelectedId);
      if (it) renderRrgDetail(it);
    }
    if (state.activeKpiDrawer && state.overview) {
      renderKpiDrawer(state.activeKpiDrawer);
    }
  }

  async function loadThemeConfluence(force) {
    state.confLoading = true;
    const btn = document.getElementById('tr-conf-refresh-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Scanning…'; }
    try {
      const qs = force ? '?force=1' : '';
      const res = await fetch(`/api/theme-radar/confluence${qs}`);
      const json = await res.json();
      if (res.ok && json?.success) {
        state.confData = json;
        state.confBySymbol = json.bySymbol || {};
        renderConfluenceDrawer();
        rerenderActiveBadges();
      }
    } catch (_) {
      /* silent */
    } finally {
      state.confLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Refresh'; }
      renderConfluenceDrawer();
    }
  }

  function toggleConfluenceDrawer(forceOpen) {
    const drawer = document.getElementById('tr-conf-drawer');
    const btn = document.getElementById('tr-conf-btn');
    if (!drawer) return;
    const next = typeof forceOpen === 'boolean' ? forceOpen : !state.confOpen;
    state.confOpen = next;
    drawer.style.display = next ? 'flex' : 'none';
    btn?.classList.toggle('is-open', next);
    if (next) {
      if (state.alertsOpen) toggleAlertsDrawer(false);
      if (state.activeKpiDrawer) closeKpiDrawer();
      if (!state.confData && !state.confLoading) loadThemeConfluence(false);
      else renderConfluenceDrawer();
    }
  }

  function buildBriefQueryString(target) {
    const qs = new URLSearchParams({ type: target.type, id: target.id });
    if (target.type === 'subtheme') {
      qs.set('cap', state.capTier);
      qs.set('minSize', String(state.minSize));
      qs.set('days', String(state.windowDays));
    } else if (target.type === 'cluster') {
      qs.set('window', state.clWindow);
      qs.set('pool', String(state.clPool));
    } else if (target.type === 'phrase') {
      qs.set('days', String(state.spDays));
    }
    return qs.toString();
  }

  function briefBadgeToneClass(badge, type) {
    const t = String(badge || '').toLowerCase();
    if (t.includes('hot') || t.includes('leading') || t.includes('confirmed') || t.includes('thrust')) return 'is-emerald';
    if (t.includes('accel') || t.includes('early') || t.includes('cross-sector')) return 'is-blue';
    if (t.includes('emerg') || t.includes('improv') || t.includes('surge') || t.includes('watch')) return 'is-amber';
    if (t.includes('cool') || t.includes('lag') || t.includes('fade')) return 'is-rose';
    if (type === 'cluster') return 'is-violet';
    return 'is-slate';
  }

  function briefRetClass(val) {
    const s = String(val || '').trim();
    if (s.startsWith('+')) return 'is-pos';
    if (s.startsWith('-')) return 'is-neg';
    return 'is-flat';
  }

  function renderBriefMetaCell(meta, briefType) {
    const m = String(meta || '').trim();
    if (!m) return '<span class="tr-brief-dash">—</span>';
    if (briefType === 'subtheme') {
      if (m === '>50DMA') return '<span class="tr-brief-dma is-above">&gt;50 DMA</span>';
      if (m === '<50DMA') return '<span class="tr-brief-dma is-below">&lt;50 DMA</span>';
      const parts = m.split('/').map(p => p.trim()).filter(Boolean);
      return `<div class="tr-brief-trigs">${parts.map(p => {
        const cls = p === 'EP' ? 'tr-trig-ep' : p === 'MYB' ? 'tr-trig-myb' : p === 'BS' ? 'tr-trig-bs' : '';
        return `<span class="tr-trig ${cls}">${esc(p)}</span>`;
      }).join('')}</div>`;
    }
    return `<span class="tr-brief-meta-txt">${esc(m)}</span>`;
  }

  function renderBriefConfPill(conf) {
    const c = String(conf || '').trim();
    if (!c) return '<span class="tr-brief-dash">—</span>';
    const match = c.match(/^(\d+)x/i);
    const n = match ? Number(match[1]) : 2;
    const tier = n >= 4 ? 'is-c4' : n >= 3 ? 'is-c3' : 'is-c2';
    return `<span class="tr-conf-badge ${tier}">${esc(c.replace(/x/i, '×'))}</span>`;
  }

  function renderBriefTrendSvg(series) {
    const valid = (Array.isArray(series) ? series : []).filter(
      pt => Number.isFinite(Number(pt?.heatScore)) && Number.isFinite(Number(pt?.breadth50Pct))
    );
    if (valid.length < 2) return '';
    const W = 320, H = 92, pL = 22, pR = 8, pT = 8, pB = 18;
    const cW = W - pL - pR;
    const cH = H - pT - pB;
    const xAt = i => pL + (i / (valid.length - 1)) * cW;
    const yAt = v => pT + cH - (Math.max(0, Math.min(100, Number(v))) / 100) * cH;

    const heatPts = valid.map((pt, i) => `${xAt(i).toFixed(1)},${yAt(pt.heatScore).toFixed(1)}`);
    const b50Pts = valid.map((pt, i) => `${xAt(i).toFixed(1)},${yAt(pt.breadth50Pct).toFixed(1)}`);
    const areaPts = `${pL},${(pT + cH).toFixed(1)} ${heatPts.join(' ')} ${xAt(valid.length - 1).toFixed(1)},${(pT + cH).toFixed(1)}`;
    const y60 = yAt(60).toFixed(1);
    const firstDate = String(valid[0].date || '').slice(5);
    const lastDate = String(valid[valid.length - 1].date || '').slice(5);
    const lastPt = valid[valid.length - 1];

    return `
      <svg class="tr-brief-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-label="Heat and breadth trend">
        <line x1="${pL}" y1="${pT}" x2="${W - pR}" y2="${pT}" class="tr-brief-grid-line" />
        <line x1="${pL}" y1="${y60}" x2="${W - pR}" y2="${y60}" class="tr-brief-ref-line" />
        <line x1="${pL}" y1="${pT + cH}" x2="${W - pR}" y2="${pT + cH}" class="tr-brief-grid-line" />
        <text x="${pL - 4}" y="${pT + 4}" class="tr-brief-axis-lbl" text-anchor="end">100</text>
        <text x="${pL - 4}" y="${Number(y60) + 3}" class="tr-brief-axis-lbl" text-anchor="end">60</text>
        <text x="${pL - 4}" y="${pT + cH}" class="tr-brief-axis-lbl" text-anchor="end">0</text>
        <polygon points="${areaPts}" class="tr-brief-area-heat" />
        <polyline points="${b50Pts.join(' ')}" class="tr-brief-line-b50" />
        <polyline points="${heatPts.join(' ')}" class="tr-brief-line-heat" />
        <circle cx="${xAt(valid.length - 1).toFixed(1)}" cy="${yAt(lastPt.heatScore).toFixed(1)}" r="2.8" class="tr-brief-dot-heat" />
        <text x="${pL}" y="${H - 4}" class="tr-brief-axis-lbl" text-anchor="start">${esc(firstDate)}</text>
        <text x="${W - pR}" y="${H - 4}" class="tr-brief-axis-lbl" text-anchor="end">${esc(lastDate)}</text>
      </svg>
    `;
  }

  function renderBriefBodyHtml(b) {
    const kpisHtml = (b.kpis || []).map(k => `
      <div class="tr-brief-kpi is-tone-${esc(k.tone || 'slate')}">
        <span>${esc(k.label)}</span>
        <strong>${esc(k.value)}</strong>
      </div>
    `).join('');

    const calloutHtml = b.callout
      ? `<div class="tr-brief-callout is-tone-${esc(b.callout.tone || 'emerald')}">
           <strong>${esc(b.callout.title)}:</strong> ${esc(b.callout.body)}
         </div>`
      : '';

    let analyticsHtml = '';
    if (Array.isArray(b.pillars) && b.pillars.length) {
      const hasTrend = Array.isArray(b.heatSeries) && b.heatSeries.length >= 2;
      const trendCard = hasTrend
        ? `<div class="tr-brief-card">
             <div class="tr-brief-card-hdr">
               <span>Heat &amp; &gt;50 DMA Trend (${b.heatSeries.length}d)</span>
               <div class="tr-brief-legend">
                 <span class="is-heat">— Heat</span>
                 <span class="is-b50">┄ &gt;50 DMA</span>
               </div>
             </div>
             ${renderBriefTrendSvg(b.heatSeries)}
           </div>`
        : '';
      const pillarRows = b.pillars.map(p => {
        const val = Math.max(0, Math.min(100, Number(p.value || 0)));
        const fillCls = val >= 65 ? 'is-emerald' : val >= 40 ? 'is-blue' : 'is-amber';
        return `
          <div class="tr-brief-pillar">
            <span class="tr-brief-pillar-lbl">${esc(p.label)} <em>(${esc(p.weight)})</em></span>
            <div class="tr-brief-pillar-track"><div class="tr-brief-pillar-fill ${fillCls}" style="width:${val.toFixed(1)}%"></div></div>
            <strong class="tr-brief-pillar-val">${Math.round(val)}</strong>
          </div>
        `;
      }).join('');
      const pillarCard = `
        <div class="tr-brief-card">
          <div class="tr-brief-card-hdr"><span>Heat Score Breakdown (5 Pillars)</span></div>
          <div class="tr-brief-pillars">${pillarRows}</div>
        </div>
      `;
      analyticsHtml = `<div class="tr-brief-split${hasTrend ? '' : ' is-single'}">${trendCard}${pillarCard}</div>`;
    }

    let thesisHtml = '';
    if (b.aiThesis && b.aiThesis.summary) {
      const kws = Array.isArray(b.aiThesis.keywords) ? b.aiThesis.keywords.filter(Boolean) : [];
      const kwHtml = kws.length
        ? `<div class="tr-brief-kws">
             <span class="tr-brief-kws-lbl">2nd-Order:</span>
             ${kws.map(kw => `<button type="button" class="tr-brief-kw" data-brief-kw="${esc(kw)}" title="Search Product Finder for ${esc(kw)}">${esc(kw)}</button>`).join('')}
           </div>`
        : '';
      const extraHtml = b.aiThesis.extra
        ? `<div class="tr-brief-thesis-extra">${esc(b.aiThesis.extra)}</div>`
        : '';
      thesisHtml = `
        <div class="tr-brief-thesis">
          <div class="tr-brief-thesis-hdr">
            <strong>${esc(b.aiThesis.headline || b.title)}</strong>
            ${b.aiThesis.model ? `<span class="tr-brief-model">${esc(b.aiThesis.model)}</span>` : ''}
          </div>
          <p class="tr-brief-thesis-body">${esc(b.aiThesis.summary)}</p>
          ${extraHtml}
          ${kwHtml}
        </div>
      `;
    }

    const pairsHtml = (Array.isArray(b.pairs) && b.pairs.length)
      ? `<div class="tr-brief-card">
           <div class="tr-brief-card-hdr"><span>Tightest Co-Moving Pairs</span></div>
           <div class="tr-brief-pairs">${b.pairs.map(p => `<span class="tr-brief-pair">${esc(p)}</span>`).join('')}</div>
         </div>`
      : '';

    const headers = Array.isArray(b.tableHeaders) && b.tableHeaders.length === 6
      ? b.tableHeaders
      : ['Stock', 'Setup', '1M', '3M', 'RVOL', 'Confluence'];
    const rows = Array.isArray(b.rows) ? b.rows : [];
    const tableHtml = rows.length
      ? `<div class="tr-brief-card tr-brief-table-card">
           <div class="tr-brief-card-hdr">
             <span>${esc(b.tableTitle || `Constituents (${rows.length})`)}</span>
             <span class="tr-brief-card-hint">Click symbol for Chart Pro</span>
           </div>
           <div class="tr-brief-table-wrap">
             <table class="tr-brief-table">
               <thead>
                 <tr>
                   <th>${esc(headers[0])}</th>
                   <th>${esc(headers[1])}</th>
                   <th class="is-num">${esc(headers[2])}</th>
                   <th class="is-num">${esc(headers[3])}</th>
                   <th class="is-num">${esc(headers[4])}</th>
                   <th class="is-center">${esc(headers[5])}</th>
                 </tr>
               </thead>
               <tbody>
                 ${rows.map(r => `
                   <tr>
                     <td class="tr-brief-sym-cell">
                       <button type="button" class="tr-brief-sym-btn" data-brief-chart="${esc(r.symbol)}">${esc(r.symbol)}</button>
                       ${r.name ? `<span class="tr-brief-sym-name" title="${esc(r.name)}">${esc(r.name)}</span>` : ''}
                     </td>
                     <td>${renderBriefMetaCell(r.meta, b.type)}</td>
                     <td class="is-num tr-brief-ret ${briefRetClass(r.ret1m)}">${esc(r.ret1m)}</td>
                     <td class="is-num tr-brief-ret ${briefRetClass(r.ret3m)}">${esc(r.ret3m)}</td>
                     <td class="is-num tr-brief-rvol">${esc(r.rvol)}</td>
                     <td class="is-center">${renderBriefConfPill(r.conf)}</td>
                   </tr>
                 `).join('')}
               </tbody>
             </table>
           </div>
         </div>`
      : '';

    const snippetsHtml = (Array.isArray(b.snippets) && b.snippets.length)
      ? `<div class="tr-brief-card">
           <div class="tr-brief-card-hdr"><span>Recent Evidence (${b.snippets.length})</span></div>
           <div class="tr-brief-snippets">
             ${b.snippets.map(sn => `
               <div class="tr-brief-snippet">
                 <div class="tr-brief-snippet-hdr">
                   <button type="button" class="tr-brief-sym-btn" data-brief-chart="${esc(sn.symbol)}">${esc(sn.symbol)}</button>
                   <span class="tr-brief-snippet-src">${esc(sn.source)}</span>
                   <span class="tr-brief-snippet-date">${esc(sn.date)}</span>
                 </div>
                 <p>${esc(sn.text)}</p>
               </div>
             `).join('')}
           </div>
         </div>`
      : '';

    return `
      <div class="tr-brief-kpis">${kpisHtml}</div>
      ${calloutHtml}
      ${analyticsHtml}
      ${thesisHtml}
      ${pairsHtml}
      ${tableHtml}
      ${snippetsHtml}
    `;
  }

  async function openThemeBriefModal(target) {
    const modal = document.getElementById('tr-brief-modal');
    const titleEl = document.getElementById('tr-brief-modal-title');
    const badgeEl = document.getElementById('tr-brief-modal-badge');
    const subEl = document.getElementById('tr-brief-modal-sub');
    const tsEl = document.getElementById('tr-brief-modal-ts');
    const bodyEl = document.getElementById('tr-brief-modal-body');
    const copyBtn = document.getElementById('tr-brief-copy-btn');
    const pdfBtn = document.getElementById('tr-brief-pdf-btn');
    if (!modal || !target?.id) return;

    state.briefTarget = target;
    state.briefData = null;
    if (titleEl) titleEl.textContent = target.label || 'Theme Brief';
    if (badgeEl) { badgeEl.style.display = 'none'; badgeEl.textContent = ''; badgeEl.className = 'tr-brief-badge'; }
    if (subEl) subEl.textContent = 'Building live summary & Confluence check…';
    if (tsEl) tsEl.textContent = '';
    if (bodyEl) bodyEl.innerHTML = '<div class="tr-empty-cell">Compiling theme brief…</div>';
    if (copyBtn) copyBtn.disabled = true;
    if (pdfBtn) pdfBtn.disabled = false;
    modal.style.display = 'flex';

    try {
      const res = await fetch(`/api/theme-radar/brief?${buildBriefQueryString(target)}`);
      const json = await res.json();
      if (!res.ok || !json?.success || !json?.brief) throw new Error(json?.error || `HTTP ${res.status}`);
      const b = json.brief;
      state.briefData = b;
      if (titleEl) titleEl.textContent = b.title;
      if (badgeEl && b.badge) {
        badgeEl.textContent = b.badge;
        badgeEl.className = `tr-brief-badge ${briefBadgeToneClass(b.badge, b.type)}`;
        badgeEl.style.display = 'inline-flex';
      }
      if (subEl) subEl.textContent = b.subtitle || '';
      if (tsEl && b.generatedAt) {
        tsEl.textContent = `Generated ${String(b.generatedAt).slice(0, 16).replace('T', ' ')} UTC`;
      }
      if (bodyEl) {
        bodyEl.innerHTML = renderBriefBodyHtml(b);
        const queue = (b.rows || []).map(r => r.symbol).filter(Boolean);
        bodyEl.querySelectorAll('[data-brief-chart]').forEach(btn => {
          btn.addEventListener('click', () => {
            const sym = btn.getAttribute('data-brief-chart');
            closeThemeBriefModal();
            openChartForSymbol(sym, queue);
          });
        });
        bodyEl.querySelectorAll('[data-brief-kw]').forEach(btn => {
          btn.addEventListener('click', () => {
            const kw = btn.getAttribute('data-brief-kw');
            closeThemeBriefModal();
            jumpToProductSearch(kw);
          });
        });
      }
      if (copyBtn) copyBtn.disabled = false;
    } catch (err) {
      if (subEl) subEl.textContent = 'Failed to build brief preview';
      if (bodyEl) bodyEl.innerHTML = `<div class="tr-empty-cell">${esc(err?.message || err)}</div>`;
    }
  }

  function closeThemeBriefModal() {
    const modal = document.getElementById('tr-brief-modal');
    if (modal) modal.style.display = 'none';
  }

  async function copyThemeBriefSummary() {
    const md = state.briefData?.markdown;
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      showTrToast('Theme brief summary copied to clipboard.', 'success');
    } catch (_) {
      showTrToast('Could not copy automatically — select text to copy.', 'info');
    }
  }

  async function downloadThemeBriefPdf() {
    if (!state.briefTarget?.id) return;
    const pdfBtn = document.getElementById('tr-brief-pdf-btn');
    if (pdfBtn) { pdfBtn.disabled = true; pdfBtn.textContent = 'Generating PDF…'; }
    try {
      const res = await fetch(`/api/theme-radar/brief.pdf?${buildBriefQueryString(state.briefTarget)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${state.briefData?.filenameSlug || `theme-brief-${state.briefTarget.id}`}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showTrToast('Theme Brief PDF downloaded.', 'success');
    } catch (err) {
      showTrToast(err?.message || 'Failed to download PDF brief.', 'error');
    } finally {
      if (pdfBtn) { pdfBtn.disabled = false; pdfBtn.textContent = 'Download PDF'; }
    }
  }

  function renderTriggerTags(triggers) {
    if (!triggers) return '';
    const out = [];
    if (triggers.ep) out.push(`<span class="tr-trig tr-trig-ep" title="EP ${esc(triggers.ep.date)}">EP</span>`);
    if (triggers.myb) out.push(`<span class="tr-trig tr-trig-myb" title="MYB ${esc(triggers.myb.date)}">MYB</span>`);
    if (triggers.bs) out.push(`<span class="tr-trig tr-trig-bs" title="Bull Snort ${esc(triggers.bs.date)}">BS</span>`);
    return out.join('');
  }

  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll('#view-theme-radar [data-tr-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tr-tab') === tab);
    });
    const subPane = document.getElementById('tr-pane-subthemes');
    const rrgPane = document.getElementById('tr-pane-rrg');
    const clPane = document.getElementById('tr-pane-clusters');
    const spPane = document.getElementById('tr-pane-spikes');
    const findPane = document.getElementById('tr-pane-finder');
    if (subPane) subPane.classList.toggle('active', tab === 'subthemes');
    if (rrgPane) rrgPane.classList.toggle('active', tab === 'rrg');
    if (clPane) clPane.classList.toggle('active', tab === 'clusters');
    if (spPane) spPane.classList.toggle('active', tab === 'spikes');
    if (findPane) findPane.classList.toggle('active', tab === 'finder');
    if (tab === 'rrg' && !state.rrgData && !state.rrgLoading) {
      loadSubThemeRrg(false);
    }
    if (tab === 'clusters' && !state.clData && !state.clLoading) {
      loadPriceClusters(false);
    }
    if (tab === 'spikes' && !state.spData && !state.spLoading) {
      loadPhraseSpikes(false);
    }
  }

  function jumpToProductSearch(query) {
    const qInput = document.getElementById('tr-product-query');
    if (qInput) qInput.value = query;
    switchTab('finder');
    runProductSearch(query);
  }

  async function loadOverview(force = false) {
    const seq = ++state.ovSeq;
    state.loading = true;
    const metaEl = document.getElementById('tr-meta-line');
    const tbody = document.getElementById('tr-themes-tbody');
    if (metaEl) metaEl.textContent = 'Computing sub-theme heat scores from live universe & scanner caches…';
    if (!state.overview && tbody) {
      tbody.innerHTML = '<tr><td colspan="12" class="tr-empty-cell">Loading sub-theme rankings…</td></tr>';
    }
    try {
      const qs = new URLSearchParams({
        cap: state.capTier,
        minSize: String(state.minSize),
        days: String(state.windowDays),
      });
      if (force) qs.set('force', '1');
      const res = await fetch(`/api/theme-radar/overview?${qs.toString()}`);
      const json = await res.json();
      if (seq !== state.ovSeq) return;
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.overview = json;
      renderKpis(json);
      renderStoryStrip(json.themes || [], json.universeBench || null);
      populateLeaderDatalist(json.leaderOptions || []);
      syncAlertScopeOptions();
      if (state.selectedGroupId) {
        const stillExists = (json.themes || []).find(t => t.id === state.selectedGroupId);
        if (stillExists) {
          renderThemesTable();
          renderDrilldown(stillExists);
        } else {
          state.selectedGroupId = json.themes?.[0]?.id || null;
          renderThemesTable();
          renderDrilldown(json.themes?.[0] || null);
        }
      } else if (json.themes?.length) {
        state.selectedGroupId = json.themes[0].id;
        renderThemesTable();
        renderDrilldown(json.themes[0]);
      } else {
        renderThemesTable();
        renderDrilldown(null);
      }
      if (metaEl) {
        const dt = json.computedAt ? new Date(json.computedAt) : new Date();
        const ts = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
        const linked = json.kpis?.narrativeLinkedThemes ? ` · ${json.kpis.narrativeLinkedThemes} narrative-linked` : '';
        const symNote = json.kpis?.sympathyPicksCount ? ` · ${json.kpis.sympathyPicksCount} sympathy picks` : '';
        const exitNote = json.kpis?.crowdedAlertCount ? ` · ${json.kpis.crowdedAlertCount} crowding/exit` : '';
        const survNote = json.kpis?.surveillanceReady ? ' · ASM/GSM live' : '';
        const histNote = json.kpis?.snapshotDays ? ` · ${json.kpis.snapshotDays}d history` : '';
        metaEl.textContent = `${json.kpis?.universeCount || 0} stocks · ${json.kpis?.totalThemes || 0} sub-themes${linked}${symNote}${exitNote}${survNote}${histNote} · Trigger window ${json.triggerWindowDays}d · Updated ${ts}`;
      }
      if (state.activeKpiDrawer) renderKpiDrawer(state.activeKpiDrawer);
    } catch (err) {
      if (seq !== state.ovSeq) return;
      if (metaEl) metaEl.textContent = `Failed to load Theme Radar: ${err?.message || err}`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="12" class="tr-empty-cell tr-neg">${esc(err?.message || 'Unable to load themes')}</td></tr>`;
    } finally {
      if (seq === state.ovSeq) state.loading = false;
    }
  }

  function renderKpis(data) {
    const k = data?.kpis || {};
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('tr-kpi-hot', k.hotThemes ?? '0');
    set('tr-kpi-emerging', k.emergingThemes ?? '0');
    set('tr-kpi-triggers', k.triggeredLeaders ?? '0');
    set('tr-kpi-thrusts', k.breadthThrustCount ?? '0');
    set('tr-kpi-profiles', k.indexedProfilesCount ?? '0');
    const cov = document.getElementById('tr-finder-coverage');
    if (cov) {
      cov.textContent = `Indexed: ${k.indexedProfilesCount || 0} real company profiles (web-enriched, concalls, EP briefs) + ${k.universeCount || 0} NSE industries.`;
    }
  }

  function populateLeaderDatalist(leaders) {
    const dl = document.getElementById('tr-leader-datalist');
    if (!dl) return;
    dl.innerHTML = (leaders || []).map(l =>
      `<option value="${esc(l.symbol)}">${esc(l.name)} · ${esc(l.industry)}${l.triggers?.length ? ` [${l.triggers.join('/')}]` : ''}</option>`
    ).join('');
  }

  function fmtHeatDelta(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Math.round(Number(v));
    return `${n > 0 ? '+' : ''}${n}`;
  }

  function deltaCls(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return 'tr-muted';
    const n = Number(v);
    if (n >= 10) return 'tr-delta-surge';
    if (n > 0) return 'tr-pos';
    if (n < 0) return 'tr-neg';
    return 'tr-muted';
  }

  function buildHeatSparklineSvg(history, delta7d, width, height) {
    const pts = Array.isArray(history) ? history : [];
    if (pts.length < 2) return '<span class="tr-muted" title="Needs ≥2 snapshots">—</span>';
    const vals = pts.map(p => Number(p.heat) || 0);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(8, maxV - minV);
    const padX = 2;
    const padY = 2;
    const w = width || 58;
    const h = height || 20;
    const coords = pts.map((p, i) => {
      const x = padX + (i / (pts.length - 1)) * (w - padX * 2);
      const y = h - padY - (((Number(p.heat) || 0) - minV) / span) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const trend = delta7d != null ? Number(delta7d) : (vals[vals.length - 1] - vals[0]);
    const color = trend >= 8 ? '#10b981' : (trend > 0 ? '#38bdf8' : (trend <= -6 ? '#f43f5e' : '#64748b'));
    const last = coords[coords.length - 1].split(',');
    const tip = `${pts[0].date}: ${vals[0]} → ${pts[pts.length - 1].date}: ${vals[vals.length - 1]}`;
    return `<svg class="tr-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(tip)}"><title>${esc(tip)}</title><polyline fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(' ')}"/><circle cx="${last[0]}" cy="${last[1]}" r="2" fill="${color}"/></svg>`;
  }

  function buildDrillTrendSvg(history) {
    const pts = Array.isArray(history) ? history : [];
    if (pts.length < 2) return '';
    const w = 340, h = 68, padL = 24, padR = 6, padT = 6, padB = 14;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const xAt = i => padL + (i / (pts.length - 1)) * plotW;
    const yAt = v => padT + (1 - Math.max(0, Math.min(100, Number(v) || 0)) / 100) * plotH;
    const heatPts = pts.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.heat).toFixed(1)}`).join(' ');
    const b50Pts = pts.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.b50).toFixed(1)}`).join(' ');
    const y60 = yAt(60).toFixed(1);
    const y30 = yAt(30).toFixed(1);
    const firstDt = pts[0].date.slice(5);
    const lastDt = pts[pts.length - 1].date.slice(5);
    return `
      <div class="tr-trend-box">
        <div class="tr-trend-hdr">
          <span class="tr-trend-title">${pts.length}D Heat &amp; &gt;50 DMA Trajectory</span>
          <span class="tr-trend-legend"><i class="is-heat"></i>Heat <i class="is-b50"></i>&gt;50 DMA</span>
        </div>
        <svg class="tr-trend-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
          <line x1="${padL}" y1="${y60}" x2="${w - padR}" y2="${y60}" class="tr-trend-ref" />
          <line x1="${padL}" y1="${y30}" x2="${w - padR}" y2="${y30}" class="tr-trend-ref" />
          <text x="2" y="${Number(y60) + 3}" class="tr-trend-lbl">60</text>
          <text x="2" y="${Number(y30) + 3}" class="tr-trend-lbl">30</text>
          <polyline class="tr-trend-b50" points="${b50Pts}" />
          <polyline class="tr-trend-heat" points="${heatPts}" />
          <text x="${padL}" y="${h - 2}" class="tr-trend-lbl">${esc(firstDt)}</text>
          <text x="${w - padR}" y="${h - 2}" text-anchor="end" class="tr-trend-lbl">${esc(lastDt)}</text>
        </svg>
      </div>
    `;
  }

  function renderStagePill(subStage, isFresh) {
    const s = String(subStage || '1A');
    const pretty = s === '1->2' ? '1→2' : s;
    const cls = isFresh || s === '1->2'
      ? 'is-fresh'
      : s.startsWith('2') ? 'is-s2' : s.startsWith('3') ? 'is-s3' : s.startsWith('4') ? 'is-s4' : 'is-s1';
    return `<span class="tr-stage-pill ${cls}" title="Weinstein Stage ${esc(pretty)}">${esc(pretty)}</span>`;
  }

  function renderStageMiniBar(dist) {
    if (!dist) return '<span class="tr-muted">—</span>';
    const s1 = dist.s1Pct || 0, s2 = dist.s2Pct || 0, s3 = dist.s3Pct || 0, s4 = dist.s4Pct || 0;
    const fresh = dist.fresh12 || 0;
    const tip = `S1 Base ${s1}% (${dist.s1}) · S2 Adv ${s2}% (${dist.s2}) · S3 Top ${s3}% (${dist.s3}) · S4 Dec ${s4}% (${dist.s4})${fresh ? ` · ${fresh} fresh 1→2` : ''}`;
    return `
      <div class="tr-stage-mini" title="${esc(tip)}">
        <div class="tr-stage-bar">
          ${s1 ? `<i class="is-s1" style="width:${s1}%"></i>` : ''}
          ${s2 ? `<i class="is-s2" style="width:${s2}%"></i>` : ''}
          ${s3 ? `<i class="is-s3" style="width:${s3}%"></i>` : ''}
          ${s4 ? `<i class="is-s4" style="width:${s4}%"></i>` : ''}
        </div>
        ${fresh > 0 ? `<span class="tr-stage-fresh-dot" title="${fresh} fresh Stage 1→2 breakout${fresh === 1 ? '' : 's'}">1→2:${fresh}</span>` : `<span class="tr-stage-s2-lbl">${s2}% S2</span>`}
      </div>
    `;
  }

  function renderRiskTags(riskTags, riskTier, riskSummary) {
    const tags = Array.isArray(riskTags) ? riskTags : [];
    if (!tags.length) {
      if (riskTier === 'restricted') return '<span class="tr-risk-pill is-crimson" title="Surveillance restricted">RSK</span>';
      return '';
    }
    const titleAttr = riskSummary ? ` title="${esc(riskSummary)}"` : '';
    return `<span class="tr-risk-wrap"${titleAttr}>${tags.slice(0, 2).map(tg => {
      const tone = tg.tone === 'crimson' ? 'is-crimson' : tg.tone === 'amber' ? 'is-amber' : tg.tone === 'sky' ? 'is-sky' : 'is-slate';
      return `<span class="tr-risk-pill ${tone}">${esc(tg.code)}</span>`;
    }).join('')}</span>`;
  }

  const HORIZON_META = {
    '1d': { label: 'Today', short: '1D', field: 'medianRet1d', benchField: 'ret1d', secField: 'parentSectorRet1d', comp: '1w' },
    '1w': { label: '1W', short: '1W', field: 'medianRet1w', benchField: 'ret1w', secField: 'parentSectorRet1w', comp: '1m' },
    '1m': { label: '1M', short: '1M', field: 'medianRet1m', benchField: 'ret1m', secField: 'parentSectorRet1m', comp: '1w' },
    '3m': { label: '3M', short: '3M', field: 'medianRet3m', benchField: 'ret3m', secField: 'parentSectorRet3m', comp: '1m' },
    '6m': { label: '6M', short: '6M', field: 'medianRet6m', benchField: 'ret6m', secField: 'parentSectorRet6m', comp: '3m' },
  };

  function getThemeHorizonRet(t, h) {
    const meta = HORIZON_META[h] || HORIZON_META['1m'];
    const v = t?.[meta.field];
    return v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);
  }

  function getThemeSectorRet(t, h) {
    const meta = HORIZON_META[h] || HORIZON_META['1m'];
    const v = t?.[meta.secField];
    return v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);
  }

  function getBenchHorizonRet(bench, h) {
    const meta = HORIZON_META[h] || HORIZON_META['1m'];
    const v = bench?.[meta.benchField];
    return v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);
  }

  function getThemeBreadth(t) {
    return state.breadthMode === '20' ? Number(t?.breadth20Pct ?? 0) : Number(t?.breadth50Pct ?? 0);
  }

  function getBenchBreadth(bench) {
    return state.breadthMode === '20' ? Number(bench?.breadth20Pct ?? 0) : Number(bench?.breadth50Pct ?? 0);
  }

  function fmtSignedRsDelta(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Math.round(Number(v));
    if (n === 0) return '0';
    return `${n > 0 ? '+' : ''}${n}`;
  }

  function renderDivergingBar(val, maxAbs) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return '<div class="tr-divbar-track"><span class="tr-divbar-mid"></span></div>';
    }
    const n = Number(val);
    const cap = Math.max(1, Number(maxAbs) || 1);
    const pct = Math.min(50, (Math.abs(n) / cap) * 50);
    const isPos = n >= 0;
    const style = isPos
      ? `left:50%;width:${pct.toFixed(1)}%`
      : `right:50%;width:${pct.toFixed(1)}%`;
    return `<div class="tr-divbar-track" title="${fmtPct(n)}"><span class="tr-divbar-mid"></span><i class="tr-divbar-fill ${isPos ? 'is-pos' : 'is-neg'}" style="${style}"></i></div>`;
  }

  function renderStoryStrip(allThemes, bench) {
    const themes = Array.isArray(allThemes) ? allThemes : [];
    const h = state.horizon;
    const meta = HORIZON_META[h] || HORIZON_META['1m'];
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('tr-story-best-lbl', `Best ${meta.label}`);

    if (!themes.length) {
      ['tr-story-rs-name', 'tr-story-best-name', 'tr-story-rise-name', 'tr-story-s2-val'].forEach(id => set(id, '—'));
      state.storyRefs = {};
      return;
    }

    const byRs = [...themes].sort((a, b) => (b.rsPctRank || 0) - (a.rsPctRank || 0));
    const topRs = byRs[0];
    const byHor = [...themes].sort((a, b) => (getThemeHorizonRet(b, h) ?? -999) - (getThemeHorizonRet(a, h) ?? -999));
    const topHor = byHor[0];
    const byRise = [...themes].filter(t => t.rsDelta1w !== null && t.rsDelta1w !== undefined)
      .sort((a, b) => (Number(b.rsDelta1w) || -999) - (Number(a.rsDelta1w) || -999));
    const topRise = byRise[0] || topRs;

    const benchRet = getBenchHorizonRet(bench, h);
    const s2Count = bench?.stage2Themes ?? themes.filter(t => t.dominantStage === 2).length;
    const s4Count = bench?.stage4Themes ?? themes.filter(t => t.dominantStage === 4).length;
    const totalCount = bench?.totalThemes ?? themes.length;

    state.storyRefs = {
      strongestRs: topRs?.id || null,
      bestHorizon: topHor?.id || null,
      rsRising: topRise?.id || null,
      stage2Count: null,
    };

    set('tr-story-rs-name', topRs ? topRs.name : '—');
    set('tr-story-rs-sub', topRs ? `RS ${topRs.rsPctRank} · stage ${topRs.dominantStage || 2}` : '');

    const bestRet = getThemeHorizonRet(topHor, h);
    set('tr-story-best-name', topHor ? topHor.name : '—');
    set('tr-story-best-sub', topHor ? `${fmtPct(bestRet)} vs NSE ${benchRet != null ? fmtPct(benchRet) : '—'}` : '');

    set('tr-story-rise-name', topRise ? topRise.name : '—');
    set('tr-story-rise-sub', topRise ? `RS ${topRise.rsPctRank} (${fmtSignedRsDelta(topRise.rsDelta1w)})` : '');

    set('tr-story-s2-val', `${s2Count} of ${totalCount}`);
    set('tr-story-s2-sub', `${s4Count} in stage 4`);

    const benchPill = document.getElementById('tr-scan-bench-pill');
    if (benchPill && bench) {
      const bVal = getBenchHorizonRet(bench, h);
      const bCls = bVal == null ? '' : (bVal >= 0 ? 'tr-pos' : 'tr-neg');
      benchPill.innerHTML = `NSE EqWt ${meta.label}: <strong class="${bCls}">${fmtPct(bVal)}</strong> · &gt;${state.breadthMode === '20' ? '21E' : '50D'} <strong>${getBenchBreadth(bench)}%</strong>`;
    }
  }

  function renderPinnedLeadersStrip(allThemes) {
    const strip = document.getElementById('tr-pinned-strip');
    if (!strip) return;
    const themes = Array.isArray(allThemes) ? allThemes : [];
    if (!themes.length) { strip.innerHTML = ''; return; }
    const topToday = [...themes].sort((a, b) => (getThemeHorizonRet(b, '1d') ?? -999) - (getThemeHorizonRet(a, '1d') ?? -999))[0];
    const topRs = [...themes].sort((a, b) => (b.rsPctRank || 0) - (a.rsPctRank || 0))[0];
    const cards = [
      { label: 'Top theme today', grp: topToday },
      { label: 'Strongest RS', grp: topRs },
    ].filter(x => x.grp);

    strip.innerHTML = cards.map(({ label, grp }) => {
      const isSel = grp.id === state.selectedGroupId;
      return `
        <button type="button" class="tr-pinned-card ${isSel ? 'is-selected' : ''}" data-pin-gid="${esc(grp.id)}">
          <div class="tr-pinned-top">
            <span class="tr-pinned-lbl">${esc(label)}</span>
            <span class="tr-pinned-rs">RS ${grp.rsPctRank}</span>
          </div>
          <div class="tr-pinned-name">${esc(grp.name)}</div>
          <div class="tr-pinned-stats">
            <span class="${pctClass(grp.medianRet1d)}"><em>Today</em> ${fmtPct(grp.medianRet1d)}</span>
            <span class="${pctClass(grp.medianRet1w)}"><em>1W</em> ${fmtPct(grp.medianRet1w)}</span>
            <span class="${pctClass(grp.medianRet1m)}"><em>1M</em> ${fmtPct(grp.medianRet1m)}</span>
          </div>
        </button>
      `;
    }).join('');

    strip.querySelectorAll('[data-pin-gid]').forEach(btn => {
      btn.addEventListener('click', () => {
        const gid = btn.getAttribute('data-pin-gid');
        selectThemeRow(gid);
      });
    });
  }

  function selectThemeRow(gid) {
    if (!gid) return;
    if (gid !== state.selectedGroupId) {
      state.stagePanelStage = 2;
      state.drillSearch = '';
    }
    state.selectedGroupId = gid;
    const tbody = document.getElementById('tr-themes-tbody');
    if (tbody) {
      tbody.querySelectorAll('.tr-theme-row').forEach(r => r.classList.toggle('is-selected', r.getAttribute('data-group-id') === gid));
      const targetRow = tbody.querySelector(`.tr-theme-row[data-group-id="${CSS.escape(gid)}"]`);
      targetRow?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    const grp = (state.overview?.themes || []).find(t => t.id === gid) || null;
    renderDrilldown(grp);
  }

  function matchesLifecycleFilter(t, life) {
    if (life === 'all') return true;
    if (life === 'Pinned') return isPinnedTheme(t.id);
    if (life === 'Thrusts') return Boolean(t.breadthThrust);
    if (life === 'Rising7D') return t.heatDelta7d !== null && t.heatDelta7d !== undefined && t.heatDelta7d >= 10;
    if (life === 'Sympathy') return (t.sympathyCount || 0) >= 1;
    if (life === 'ExitFlags') return Boolean(t.crowdingRisk && t.crowdingRisk.level !== 'none');
    return t.lifecycle === life;
  }

  function updateLifecycleCounts() {
    const baseList = (state.overview?.themes || []).filter(t => !state.cleanOnly || !t.crowdingRisk?.trapWarning);
    document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(btn => {
      const life = btn.getAttribute('data-life') || 'all';
      const cnt = baseList.filter(t => matchesLifecycleFilter(t, life)).length;
      let badge = btn.querySelector('.tr-pill-cnt');
      if (!badge) {
        badge = document.createElement('em');
        badge.className = 'tr-pill-cnt';
        btn.appendChild(badge);
      }
      badge.textContent = String(cnt);
    });
  }

  function getFilteredThemes() {
    const list = state.overview?.themes || [];
    const q = state.searchFilter.trim().toLowerCase();
    const filtered = list.filter(t => {
      if (state.cleanOnly && t.crowdingRisk?.trapWarning) return false;
      if (!matchesLifecycleFilter(t, state.lifecycleFilter)) return false;
      if (q) {
        const hay = `${t.name} ${t.parentSector} ${t.aiTheme?.theme_label || ''} ${t.topLeaders.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const key = state.sortKey;
    const dir = state.sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (key === 'name') return a.name.localeCompare(b.name) * dir;
      if (key === 'horizonRet') {
        const av = getThemeHorizonRet(a, state.horizon) ?? -9999;
        const bv = getThemeHorizonRet(b, state.horizon) ?? -9999;
        return (av - bv) * dir;
      }
      if (key === 'sectorRet') {
        const av = getThemeSectorRet(a, state.horizon) ?? -9999;
        const bv = getThemeSectorRet(b, state.horizon) ?? -9999;
        return (av - bv) * dir;
      }
      if (key === 'activeBreadth') {
        return (getThemeBreadth(a) - getThemeBreadth(b)) * dir;
      }
      const av = a[key] ?? -9999;
      const bv = b[key] ?? -9999;
      return (Number(av) - Number(bv)) * dir;
    });
    return filtered;
  }

  function buildThemeRowHtml(t, maxAbsRet) {
    const h = state.horizon;
    const meta = HORIZON_META[h] || HORIZON_META['1m'];
    const compH = meta.comp;
    const selected = t.id === state.selectedGroupId ? 'is-selected' : '';
    const hCol = heatColor(t.heatScore);
    const aiTag = t.aiTheme?.theme_label
      ? `<div class="tr-ai-label-sub">★ ${esc(t.aiTheme.theme_label)}</div>`
      : '';
    const thrustBadge = t.breadthThrust
      ? `<span class="tr-thrust-badge ${t.breadthThrust.kind === 'thrust' ? 'is-thrust' : 'is-surge'}" title=">50 DMA flipped ${t.breadthThrust.fromPct}% → ${t.breadthThrust.toPct}% (+${t.breadthThrust.jumpPp}pp since ${t.breadthThrust.fromDate})">${t.breadthThrust.kind === 'thrust' ? 'THRUST' : 'SURGE'}</span>`
      : '';
    const exitBadge = t.crowdingRisk && t.crowdingRisk.level !== 'none'
      ? `<span class="tr-exit-badge ${t.crowdingRisk.level === 'high' ? 'is-high' : 'is-elevated'}" title="${esc((t.crowdingRisk.flags || []).join(' · '))}">${t.crowdingRisk.level === 'high' ? 'EXIT' : 'CROWD'}</span>`
      : '';
    const trapBadge = t.crowdingRisk?.trapWarning
      ? `<span class="tr-trap-badge" title="${esc(`${t.riskCounts?.riskyPct || 0}% restricted/caution (ASM: ${t.riskCounts?.asm || 0}, GSM: ${t.riskCounts?.gsm || 0}, T2T: ${t.riskCounts?.t2t || 0})`)}">ASM</span>`
      : '';
    const phraseTag = t.topNarrativePhrase
      ? ` · <span class="tr-phrase-hint">${esc(t.topNarrativePhrase)}</span>`
      : '';
    const d7 = t.heatDelta7d;
    const d14 = t.heatDelta14d;
    const deltaCell = `<div class="tr-delta-cell" title="7D: ${t.heat7dAgo ?? '—'} → ${t.heatScore} | 14D: ${t.heat14dAgo ?? '—'} → ${t.heatScore} (Δ14D ${fmtHeatDelta(d14)})">
        <span class="tr-delta-7 ${deltaCls(d7)}">${fmtHeatDelta(d7)}</span>
        ${buildHeatSparklineSvg(t.heatHistory, d7, 46, 14)}
      </div>`;
    const rsDelta = t.rsDelta1w;
    const rsDeltaCls = rsDelta == null ? 'tr-muted' : (rsDelta > 0 ? 'tr-pos' : (rsDelta < 0 ? 'tr-neg' : 'tr-muted'));
    const domStage = t.dominantStage || 2;
    const stDotCls = domStage === 2 ? 'is-s2' : domStage === 4 ? 'is-s4' : domStage === 3 ? 'is-s3' : 'is-s1';
    const retMain = getThemeHorizonRet(t, h);
    const retComp = getThemeHorizonRet(t, compH);
    const secRet = getThemeSectorRet(t, h);
    const alphaVsSec = (retMain != null && secRet != null) ? (retMain - secRet) : null;
    const alphaHtml = alphaVsSec != null
      ? `<div class="tr-alpha-sub ${alphaVsSec >= 0 ? 'tr-pos' : 'tr-neg'}" title="Sub-theme return minus parent sector return (${meta.label})">α ${alphaVsSec > 0 ? '+' : ''}${alphaVsSec.toFixed(1)}</div>`
      : '';
    const breadthVal = getThemeBreadth(t);
    const breadthTone = breadthVal >= 70 ? 'is-strong' : breadthVal >= 45 ? 'is-mid' : 'is-weak';
    const pinned = isPinnedTheme(t.id);
    const starBtn = `<button type="button" class="tr-star-btn ${pinned ? 'is-pinned' : ''}" data-star-gid="${esc(t.id)}" title="${pinned ? 'Unpin theme' : 'Pin theme to ★ Pinned'}">${pinned ? '★' : '☆'}</button>`;
    const liveNum = state.cleanOnly ? (t.cleanMemberCount ?? t.stockCount) : t.stockCount;
    const totalNum = t.totalIndustryCount || t.stockCount;
    const symPart = (t.sympathyCount || 0) > 0
      ? `<span class="tr-sym-mini" title="${t.sympathyCount} unextended catch-up pick${t.sympathyCount === 1 ? '' : 's'}">S:${t.sympathyCount}</span>`
      : '';
    const narrPart = (t.narrativeScore || 0) > 0
      ? `<span class="tr-narr-mini" title="Narrative Velocity ${t.narrativeScore} (${esc(t.topNarrativePhrase || '')})">N:${t.narrativeScore}</span>`
      : '';
    const extraLine = (symPart || narrPart) ? `<div class="tr-trig-sub">${symPart}${narrPart}</div>` : '';

    return `
      <tr class="tr-theme-row ${selected}" data-group-id="${esc(t.id)}">
        <td class="tr-td-theme">
          <div class="tr-grp-name-row">
            ${starBtn}
            <span class="tr-grp-name">${esc(t.name)}</span>
            <span class="tr-life-tag is-compact ${lifeBadgeClass(t.lifecycle)}">${esc(t.lifecycle)}</span>
            ${thrustBadge}${exitBadge}${trapBadge}
          </div>
          <div class="tr-grp-meta">${esc(t.parentSector)}${phraseTag}</div>
          ${aiTag}
        </td>
        <td class="num">
          <div class="tr-heat-cell">
            <span class="tr-heat-num" style="color:${hCol}">${t.heatScore}</span>
            <div class="tr-heat-bar"><div style="width:${t.heatScore}%; background:${hCol}"></div></div>
          </div>
        </td>
        <td class="num">${deltaCell}</td>
        <td class="num"><span class="tr-rs-num">${t.rsPctRank ?? '—'}</span></td>
        <td class="num"><span class="tr-rs-delta ${rsDeltaCls}">${fmtSignedRsDelta(rsDelta)}</span></td>
        <td>
          <div class="tr-stage-combo">
            <span class="tr-dom-stage ${stDotCls}"><i></i>S${domStage}</span>
            ${renderStageMiniBar(t.stageDist)}
          </div>
        </td>
        <td class="num tr-ret-stack">
          <div class="tr-ret-main ${pctClass(retMain)}">${fmtPct(retMain)}</div>
          <div class="tr-ret-sub ${pctClass(retComp)}">${HORIZON_META[compH]?.short || compH} ${fmtPct(retComp)}</div>
        </td>
        <td class="tr-divbar-cell">${renderDivergingBar(retMain, maxAbsRet)}</td>
        <td class="num tr-breadth-cell ${breadthTone}">
          <span class="tr-breadth-num">${breadthVal}%</span>
          <div class="tr-breadth-bar"><i style="width:${Math.max(0, Math.min(100, breadthVal))}%"></i></div>
        </td>
        <td class="num"><span class="tr-live-ratio">${liveNum}/${totalNum}</span></td>
        <td class="num tr-ret-stack">
          <div class="tr-sec-bench ${pctClass(secRet)}" title="${esc(t.parentSector)} ${meta.label} benchmark">${secRet != null ? fmtPct(secRet) : '—'}</div>
          ${alphaHtml}
        </td>
        <td class="num tr-trig-counts">
          <div>
            <span class="${t.epCount ? 'is-ep' : 'tr-muted'}">${t.epCount}</span>·<span class="${t.mybCount ? 'is-myb' : 'tr-muted'}">${t.mybCount}</span>·<span class="${t.bsCount ? 'is-bs' : 'tr-muted'}">${t.bsCount}</span>
          </div>
          ${extraLine}
        </td>
      </tr>
    `;
  }

  function renderThemesTable() {
    const tbody = document.getElementById('tr-themes-tbody');
    if (!tbody) return;
    const h = state.horizon;
    const meta = HORIZON_META[h] || HORIZON_META['1m'];
    const compMeta = HORIZON_META[meta.comp] || HORIZON_META['1w'];
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('tr-th-ret-lbl', meta.label);
    set('tr-th-sec-lbl', `Sec ${meta.short}`);
    set('tr-th-breadth-lbl', state.breadthMode === '20' ? '>21E' : '>50D');
    syncSortHeaderIndicators();
    updateLifecycleCounts();

    const totalCount = (state.overview?.themes || []).length;
    const rows = getFilteredThemes();
    const showEl = document.getElementById('tr-showing-count');
    if (showEl) showEl.textContent = totalCount ? `${rows.length} / ${totalCount}` : '—';
    const resetBtn = document.getElementById('tr-reset-filters-btn');
    if (resetBtn) resetBtn.style.display = hasActiveFilters() ? 'inline-flex' : 'none';

    if (!rows.length) {
      const emptyMsg = state.lifecycleFilter === 'Pinned'
        ? 'No pinned themes yet — click ☆ beside any theme to star it for quick tracking.'
        : 'No sub-themes match the current filters.';
      tbody.innerHTML = `<tr><td colspan="12" class="tr-empty-cell">${emptyMsg} ${hasActiveFilters() ? '<button type="button" class="tr-inline-reset-btn" id="tr-empty-reset-btn">Reset Filters</button>' : ''}</td></tr>`;
      tbody.querySelector('#tr-empty-reset-btn')?.addEventListener('click', resetAllFilters);
      return;
    }

    const bench = state.overview?.universeBench || null;
    const benchRet = getBenchHorizonRet(bench, h);
    const benchComp = getBenchHorizonRet(bench, meta.comp);
    const allAbs = rows.map(r => Math.abs(getThemeHorizonRet(r, h) || 0));
    if (benchRet != null) allAbs.push(Math.abs(benchRet));
    const maxAbsRet = Math.max(2, ...allAbs);

    const benchRowHtml = bench ? `
      <tr class="tr-bench-row" aria-label="NSE Equal-Weight Universe Benchmark">
        <td colspan="6"><span class="tr-bench-label">${esc(bench.label || 'NSE Universe, equal weight')}</span></td>
        <td class="num tr-ret-stack">
          <div class="tr-ret-main ${pctClass(benchRet)}">${fmtPct(benchRet)}</div>
          <div class="tr-ret-sub ${pctClass(benchComp)}">${compMeta.short} ${fmtPct(benchComp)}</div>
        </td>
        <td class="tr-divbar-cell">${renderDivergingBar(benchRet, maxAbsRet)}</td>
        <td class="num tr-breadth-num">${getBenchBreadth(bench)}%</td>
        <td class="num"><span class="tr-live-ratio is-bench">${bench.liveCount}/${bench.totalCount}</span></td>
        <td class="num"><span class="tr-sec-bench tr-muted">EQ</span></td>
        <td class="num tr-muted">—</td>
      </tr>
    ` : '';

    let html = '';
    if (state.groupMode === 'group') {
      const grouped = new Map();
      rows.forEach(r => {
        const key = r.parentSector || 'Other';
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(r);
      });
      const sectors = [...grouped.entries()].sort((a, b) => {
        const avg = arr => {
          const vals = arr.map(x => getThemeHorizonRet(x, h)).filter(v => v != null);
          return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : -999;
        };
        if (state.sortKey === 'horizonRet') return (avg(b[1]) - avg(a[1])) * (state.sortDir === 'asc' ? -1 : 1);
        const avgH = arr => arr.reduce((s, x) => s + (x.heatScore || 0), 0) / arr.length;
        return avgH(b[1]) - avgH(a[1]);
      });
      html = sectors.map(([secName, list]) => {
        const secRet = getThemeSectorRet(list[0], h);
        const avgHeat = Math.round(list.reduce((s, x) => s + (x.heatScore || 0), 0) / list.length);
        const avgRs = Math.round(list.reduce((s, x) => s + (x.rsPctRank || 0), 0) / list.length);
        return `
          <tr class="tr-group-hdr-row">
            <td colspan="12">
              <div class="tr-group-hdr-inner">
                <strong>${esc(secName)}</strong>
                <span>${list.length} sub-theme${list.length === 1 ? '' : 's'}</span>
                <span>Avg Heat <b>${avgHeat}</b></span>
                <span>Avg RS <b>${avgRs}</b></span>
                <span class="${pctClass(secRet)}">Sec ${meta.label} <b>${fmtPct(secRet)}</b></span>
              </div>
            </td>
          </tr>
          ${list.map(t => buildThemeRowHtml(t, maxAbsRet)).join('')}
        `;
      }).join('');
    } else {
      const showBenchDivider = bench && benchRet != null && state.sortKey === 'horizonRet';
      let insertedBench = false;
      const parts = [];
      rows.forEach(t => {
        const rVal = getThemeHorizonRet(t, h);
        if (showBenchDivider && !insertedBench && rVal != null) {
          if ((state.sortDir === 'desc' && rVal < benchRet) || (state.sortDir === 'asc' && rVal > benchRet)) {
            parts.push(benchRowHtml);
            insertedBench = true;
          }
        }
        parts.push(buildThemeRowHtml(t, maxAbsRet));
      });
      if (showBenchDivider && !insertedBench) parts.push(benchRowHtml);
      html = parts.join('');
    }

    tbody.innerHTML = html;
    tbody.querySelectorAll('[data-star-gid]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePinTheme(btn.getAttribute('data-star-gid'));
      });
    });
    tbody.querySelectorAll('.tr-theme-row').forEach(tr => {
      tr.addEventListener('click', () => selectThemeRow(tr.getAttribute('data-group-id')));
    });
  }

  function renderAiThemeBox(grp) {
    if (!grp) return '';
    const ai = grp.aiTheme;
    if (!ai) {
      return `
        <div class="tr-ai-box">
          <div class="tr-ai-box-hdr">
            <span>AI Theme Label &amp; Value-Chain Keywords</span>
            <button type="button" class="tr-ai-btn" id="tr-name-theme-btn" ${state.aiNaming ? 'disabled' : ''}>
              ${state.aiNaming ? 'Analyzing…' : 'Name Theme (AI)'}
            </button>
          </div>
          <div class="tr-ai-hint">Click to synthesize what demand driver connects these stocks and extract 2nd-order product keywords (cached 7 days).</div>
        </div>
      `;
    }

    const kwHtml = (ai.value_chain_keywords || []).map(kw =>
      `<button type="button" class="tr-kw-chip" data-kw="${esc(kw)}">${esc(kw)}</button>`
    ).join('');
    const drvHtml = (ai.catalyst_drivers || []).map(d => `<li>${esc(d)}</li>`).join('');

    return `
      <div class="tr-ai-box is-populated">
        <div class="tr-ai-box-hdr">
          <div>
            <div class="tr-ai-theme-title">${esc(ai.theme_label)}</div>
            <div class="tr-ai-meta">Cached 7d · ${esc(shortModel(ai.model_used))}</div>
          </div>
          <button type="button" class="tr-ai-btn is-subtle" id="tr-name-theme-refresh-btn" ${state.aiNaming ? 'disabled' : ''}>
            ${state.aiNaming ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        <p class="tr-ai-thesis">${esc(ai.thesis)}</p>
        ${drvHtml ? `<ul class="tr-ai-list">${drvHtml}</ul>` : ''}
        ${ai.indirect_plays_hint ? `<div class="tr-ai-indirect"><strong>2nd-Order Angle:</strong> ${esc(ai.indirect_plays_hint)}</div>` : ''}
        ${kwHtml ? `<div class="tr-kw-row"><span class="tr-kw-lbl">Search chain:</span>${kwHtml}</div>` : ''}
      </div>
    `;
  }

  function renderDrilldown(grp) {
    const card = document.getElementById('tr-drill-card');
    if (!card) return;
    if (!grp) {
      card.innerHTML = '<div class="tr-drill-empty">Select a sub-theme row to inspect its constituents, trigger badges, and on-demand AI theme naming.</div>';
      return;
    }

    const allStocks = [...(grp.stocks || [])];
    const dq = state.drillSearch.trim().toLowerCase();
    const visibleStocks = allStocks.filter(s => {
      const isClean = s.riskTier !== 'restricted' && !s.isRisky;
      if (state.drillMode === 's2' && Number(s.stage) !== 2) return false;
      if (state.drillMode === 'clean' && !isClean) return false;
      if (dq) {
        const hay = `${s.symbol} ${s.name}`.toLowerCase();
        if (!hay.includes(dq)) return false;
      }
      return true;
    });
    const dKey = state.drillSortKey || 'rsRank';
    const dDir = state.drillSortDir === 'asc' ? 1 : -1;
    visibleStocks.sort((a, b) => {
      const aClean = a.riskTier !== 'restricted' && !a.isRisky ? 0 : 1;
      const bClean = b.riskTier !== 'restricted' && !b.isRisky ? 0 : 1;
      if (state.cleanOnly && aClean !== bClean) return aClean - bClean;
      if (dKey === 'symbol') return String(a.symbol || '').localeCompare(String(b.symbol || '')) * dDir;
      const av = a[dKey] ?? -9999;
      const bv = b[dKey] ?? -9999;
      return (Number(av) - Number(bv)) * dDir;
    });
    const stocksList = visibleStocks.filter(s => !state.cleanOnly || (s.riskTier !== 'restricted' && !s.isRisky));
    const cleanCount = allStocks.filter(s => s.riskTier !== 'restricted' && !s.isRisky).length;

    const rowsHtml = visibleStocks.map(s => {
      const isCleanMember = s.riskTier !== 'restricted' && !s.isRisky;
      const dotHtml = isCleanMember
        ? '<span class="tr-dot-live" title="Clean constituent in active filter">●</span>'
        : '<span class="tr-dot-out" title="Surveillance restricted / caution stock">○</span>';
      const mutedCls = !isCleanMember && state.cleanOnly ? 'is-dim-row' : '';
      return `
      <tr class="${mutedCls}">
        <td>
          <div class="tr-sym-cell">
            ${dotHtml}
            <button type="button" class="tr-sym-link" data-chart-sym="${esc(s.symbol)}">${esc(s.symbol)}</button>
            ${renderStagePill(s.subStage, s.isFreshStage2)}
            ${renderConfBadge(s.symbol)}
            ${renderTriggerTags(s.triggers)}
            ${renderRiskTags(s.riskTags, s.riskTier, s.riskSummary)}
          </div>
          <div class="tr-sym-sub">${esc(s.name)}</div>
        </td>
        <td class="num tr-rs-col">${s.rsRank ?? '—'}</td>
        <td class="num ${pctClass(s.changePct)}">${fmtPct(s.changePct)}</td>
        <td class="num ${pctClass(s.ret1w)}">${fmtPct(s.ret1w)}</td>
        <td class="num ${pctClass(s.ret1m)}">${fmtPct(s.ret1m)}</td>
        <td class="num">
          <div class="tr-row-actions">
            <button type="button" class="tr-rv-btn" data-rv-sym="${esc(s.symbol)}" title="Open RV Peer Comparison in ChartPro">RV</button>
            <button type="button" class="tr-mini-btn" data-sc-sym="${esc(s.symbol)}" title="Map 2nd-order beneficiaries">Chain</button>
          </div>
        </td>
      </tr>
    `;
    }).join('');

    const hb = grp.heatBreakdown || { breadth: 0, triggers: 0, rsVol: 0, narrative: 0, laggards: 0 };
    const pillRow = [
      { lbl: 'Breadth', wt: '30%', val: hb.breadth },
      { lbl: 'Triggers', wt: '25%', val: hb.triggers },
      { lbl: 'RS / Vol', wt: '20%', val: hb.rsVol },
      { lbl: 'Narrative', wt: '15%', val: hb.narrative },
      { lbl: 'Laggards', wt: '10%', val: hb.laggards },
    ].map(p => `
      <div class="tr-hb-item">
        <div class="tr-hb-top"><span>${p.lbl} <em>${p.wt}</em></span><strong>${p.val}</strong></div>
        <div class="tr-hb-bar"><div style="width:${p.val}%; background:${heatColor(p.val)}"></div></div>
      </div>
    `).join('');

    const phraseJumpHtml = grp.topNarrativePhrase
      ? `<div class="tr-narr-link-row">
           <span class="tr-kw-lbl">Active catalyst:</span>
           <button type="button" class="tr-narr-chip" data-jump-phrase="${esc(grp.topNarrativePhraseId || '')}">
             ${esc(grp.topNarrativePhrase)} (${grp.narrativeStockCount} stock${grp.narrativeStockCount === 1 ? '' : 's'}) →
           </button>
         </div>`
      : '';

    const thrustBanner = grp.breadthThrust
      ? `<div class="tr-thrust-banner ${grp.breadthThrust.kind === 'thrust' ? 'is-thrust' : 'is-surge'}">
           <strong>${grp.breadthThrust.kind === 'thrust' ? '⚡ Breadth Thrust' : '▲ Breadth Surge'}:</strong>
           &gt;50 DMA flipped <strong>${grp.breadthThrust.fromPct}% → ${grp.breadthThrust.toPct}%</strong> (+${grp.breadthThrust.jumpPp}pp since ${esc(grp.breadthThrust.fromDate)})
         </div>`
      : '';

    // Crowding / Exit & ASM/GSM Surveillance Risk Banner
    const rc = grp.riskCounts || {};
    const survChips = [
      rc.asm ? `ASM: ${rc.asm}` : '',
      rc.gsm ? `GSM: ${rc.gsm}` : '',
      rc.esm ? `ESM: ${rc.esm}` : '',
      rc.t2t ? `T2T: ${rc.t2t}` : '',
      rc.tightBand ? `≤5% Band: ${rc.tightBand}` : '',
    ].filter(Boolean);
    const hasRiskBanner = (grp.crowdingRisk && grp.crowdingRisk.level !== 'none') || survChips.length > 0;
    const riskBanner = hasRiskBanner
      ? `<div class="tr-risk-banner ${grp.crowdingRisk?.level === 'high' ? 'is-high' : (grp.crowdingRisk?.level === 'elevated' ? 'is-elevated' : 'is-info')}">
           ${grp.crowdingRisk && grp.crowdingRisk.level !== 'none'
             ? `<div class="tr-risk-banner-top">
                  <strong>${grp.crowdingRisk.level === 'high' ? 'Exit / Crowding Risk' : 'Crowding Watch'}:</strong>
                  <span>${esc((grp.crowdingRisk.flags || []).join(' · '))}</span>
                </div>`
             : ''}
           <div class="tr-risk-banner-meta">
             ${grp.avgExt20Pct != null ? `<span>Avg Ext 20D: <strong>${grp.avgExt20Pct > 0 ? '+' : ''}${grp.avgExt20Pct}%</strong></span>` : ''}
             ${grp.avgExt50Pct != null ? `<span>Avg Ext 50D: <strong>${grp.avgExt50Pct > 0 ? '+' : ''}${grp.avgExt50Pct}%</strong></span>` : ''}
             ${survChips.map(c => `<span class="tr-surv-chip">${esc(c)}</span>`).join('')}
           </div>
         </div>`
      : '';

    // Weinstein Stage Distribution Bar + Interactive Stage Stock Chips (defaults to all Stage 2 stocks)
    const sd = grp.stageDist;
    const activeSt = [1, 2, 3, 4].includes(Number(state.stagePanelStage)) ? Number(state.stagePanelStage) : 2;
    const stageMeta = {
      1: { label: 'Stage 1 Base', short: 'S1 Base', cls: 'is-s1' },
      2: { label: 'Stage 2 Advancing', short: 'S2 Adv', cls: 'is-s2' },
      3: { label: 'Stage 3 Topping', short: 'S3 Top', cls: 'is-s3' },
      4: { label: 'Stage 4 Declining', short: 'S4 Dec', cls: 'is-s4' },
    };
    const stageStocks = allStocks
      .filter(s => Number(s.stage) === activeSt)
      .sort((a, b) => {
        if (activeSt === 2 && Boolean(b.isFreshStage2) !== Boolean(a.isFreshStage2)) {
          return b.isFreshStage2 ? 1 : -1;
        }
        return (b.rsRank ?? -1) - (a.rsRank ?? -1);
      });
    const stageQueue = stageStocks.map(s => s.symbol);
    const stageChipsHtml = stageStocks.length
      ? stageStocks.map(s => {
          const isClean = s.riskTier !== 'restricted' && !s.isRisky;
          const dot = isClean ? '<b class="tr-dot-live">●</b>' : '<b class="tr-dot-out">○</b>';
          const dimCls = !isClean && state.cleanOnly ? 'is-dim' : '';
          const subPretty = String(s.subStage || `S${activeSt}`).replace('->', '→');
          const rsTxt = s.rsRank != null ? `RS ${s.rsRank}` : '';
          return `<button type="button" class="tr-stage-stk-chip ${stageMeta[activeSt].cls} ${dimCls}" data-stage-chart="${esc(s.symbol)}" title="${esc(s.name)} · Stage ${esc(subPretty)}${rsTxt ? ` · ${rsTxt}` : ''} · ${fmtPct(s.ret1m)} 1M (opens in new tab)">
            ${dot}<span class="tr-stage-stk-sym">${esc(s.symbol)}</span>
            <em class="tr-stage-stk-sub">${esc(subPretty)}</em>
            ${rsTxt ? `<span class="tr-stage-stk-rs">${s.rsRank}</span>` : ''}
          </button>`;
        }).join('')
      : `<span class="tr-stage-empty">No stocks currently in ${esc(stageMeta[activeSt].label)}.</span>`;

    const stagePanel = sd
      ? `<div class="tr-stage-panel">
           <div class="tr-stage-panel-hdr">
             <span>Weinstein Stage Distribution</span>
             ${sd.fresh12 > 0 ? `<span class="tr-stage-fresh-pill">${sd.fresh12} Fresh 1→2 Breakout${sd.fresh12 === 1 ? '' : 's'}</span>` : ''}
           </div>
           <div class="tr-stage-bar is-lg">
             ${sd.s1Pct ? `<i class="is-s1" style="width:${sd.s1Pct}%" title="Stage 1 Base: ${sd.s1} (${sd.s1Pct}%)"></i>` : ''}
             ${sd.s2Pct ? `<i class="is-s2" style="width:${sd.s2Pct}%" title="Stage 2 Advancing: ${sd.s2} (${sd.s2Pct}%)"></i>` : ''}
             ${sd.s3Pct ? `<i class="is-s3" style="width:${sd.s3Pct}%" title="Stage 3 Topping: ${sd.s3} (${sd.s3Pct}%)"></i>` : ''}
             ${sd.s4Pct ? `<i class="is-s4" style="width:${sd.s4Pct}%" title="Stage 4 Declining: ${sd.s4} (${sd.s4Pct}%)"></i>` : ''}
           </div>
           <div class="tr-stage-legend" role="tablist" aria-label="Filter stage stocks">
             <button type="button" class="tr-stage-leg-btn ${activeSt === 1 ? 'active' : ''}" data-stage-tab="1"><b class="is-s1"></b>S1 Base ${sd.s1Pct}% (${sd.s1})</button>
             <button type="button" class="tr-stage-leg-btn ${activeSt === 2 ? 'active' : ''}" data-stage-tab="2"><b class="is-s2"></b>S2 Adv ${sd.s2Pct}% (${sd.s2})</button>
             <button type="button" class="tr-stage-leg-btn ${activeSt === 3 ? 'active' : ''}" data-stage-tab="3"><b class="is-s3"></b>S3 Top ${sd.s3Pct}% (${sd.s3})</button>
             <button type="button" class="tr-stage-leg-btn ${activeSt === 4 ? 'active' : ''}" data-stage-tab="4"><b class="is-s4"></b>S4 Dec ${sd.s4Pct}% (${sd.s4})</button>
           </div>
           <div class="tr-stage-stocks-wrap">
             <div class="tr-stage-stocks-hdr">
               <span>${esc(stageMeta[activeSt].label)} (${stageStocks.length})</span>
               <span class="tr-stage-stocks-hint">Click stock to open chart in new tab</span>
             </div>
             <div class="tr-stage-stocks-list">${stageChipsHtml}</div>
           </div>
         </div>`
      : '';

    // Leader -> Laggard Sympathy Queue
    const symList = state.cleanOnly
      ? (grp.sympathyQueue || []).filter(x => x.riskTier === 'clean' || x.riskTier === 'watch')
      : (grp.sympathyQueue || []);
    const sympathyPanel = symList.length > 0
      ? `<div class="tr-sym-panel">
           <div class="tr-sym-panel-hdr">
             <div>
               <span class="tr-sym-panel-title">Leader → Laggard Sympathy Queue</span>
               ${grp.leaderRef ? `<span class="tr-sym-leader-ref">Leader: <strong>${esc(grp.leaderRef.symbol)}</strong> (${fmtPct(grp.leaderRef.ret1m)} 1M)</span>` : ''}
             </div>
             <button type="button" class="tr-exec-btn" id="tr-drill-sym-wl-btn" title="Save sympathy catch-up candidates to a watchlist section">+ Watchlist (${symList.length})</button>
           </div>
           <div class="tr-sym-list">
             ${symList.map(sy => `
               <div class="tr-sym-item">
                 <div class="tr-sym-item-left">
                   <button type="button" class="tr-sym-link" data-sym-chart="${esc(sy.symbol)}">${esc(sy.symbol)}</button>
                   ${renderStagePill(sy.subStage, sy.isFreshStage2)}
                   ${renderRiskTags(sy.riskTags, sy.riskTier, '')}
                   <span class="tr-sym-reason">${esc(sy.reason)}</span>
                 </div>
                 <div class="tr-sym-item-right">
                   <span class="tr-sym-stat ${pctClass(sy.ret1m)}">${fmtPct(sy.ret1m)}</span>
                   <span class="tr-sym-score" title="Sympathy setup score">${sy.score}</span>
                 </div>
               </div>
             `).join('')}
           </div>
         </div>`
      : '';

    const dMeta = grp.heatDelta7d != null || grp.heatDelta14d != null
      ? ` · Δ7D <strong>${fmtHeatDelta(grp.heatDelta7d)}</strong> · Δ14D <strong>${fmtHeatDelta(grp.heatDelta14d)}</strong>`
      : '';

    const aiSummaryHint = grp.aiTheme?.theme_label
      ? ` · ★ ${esc(grp.aiTheme.theme_label)}`
      : '';
    const grpPinned = isPinnedTheme(grp.id);
    const dThAttr = key => dKey === key ? `class="num tr-dsort active-sort" data-dsort="${key}" data-dir="${state.drillSortDir}"` : `class="num tr-dsort" data-dsort="${key}"`;
    const dNameAttr = dKey === 'symbol' ? `class="tr-dsort active-sort" data-dsort="symbol" data-dir="${state.drillSortDir}"` : `class="tr-dsort" data-dsort="symbol"`;
    card.innerHTML = `
      <div class="tr-drill-hdr">
        <div>
          <h3 class="tr-drill-title">${esc(grp.name)}</h3>
          <div class="tr-drill-sub">${esc(grp.parentSector)} · Heat <strong>${grp.heatScore}/100</strong>${dMeta} · &gt;20D ${grp.breadth20Pct}% · &gt;50D ${grp.breadth50Pct}% · &gt;200D ${grp.breadth200Pct}%</div>
        </div>
        <div class="tr-kpi-drawer-actions">
          <button type="button" class="tr-exec-btn tr-drill-pin-btn ${grpPinned ? 'is-pinned' : ''}" id="tr-drill-pin-btn" title="${grpPinned ? 'Unpin theme' : 'Pin theme to ★ Pinned'}">${grpPinned ? '★' : '☆'}</button>
          <button type="button" class="tr-exec-btn is-brief" id="tr-drill-brief-btn" title="Preview, copy, or download PDF Theme Brief">Brief</button>
          <button type="button" class="tr-exec-btn" id="tr-drill-wl-btn" title="Save visible stocks to a watchlist section">+ WL</button>
          <button type="button" class="tr-exec-btn is-alert" id="tr-drill-alert-btn" title="Configure an alert for this sub-theme">+ Alert</button>
          <span class="tr-life-tag ${lifeBadgeClass(grp.lifecycle)}">${esc(grp.lifecycle)}</span>
        </div>
      </div>
      ${thrustBanner}
      ${riskBanner}
      ${stagePanel}
      <div class="tr-drill-table-wrap">
        <div class="tr-drill-toolbar">
          <div class="tr-dot-legend">
            <span><b class="tr-dot-live">●</b> ${cleanCount} clean</span>
            <span><b class="tr-dot-out">○</b> ${Math.max(0, allStocks.length - cleanCount)} restricted</span>
          </div>
          <div class="tr-drill-controls">
            <input type="search" id="tr-drill-search" class="tr-drill-search-inp" placeholder="Find ticker…" value="${esc(state.drillSearch)}" />
            <div class="tr-drill-mode-group">
              <button type="button" class="tr-dmode-btn ${state.drillMode === 'all' ? 'active' : ''}" data-dmode="all">All</button>
              <button type="button" class="tr-dmode-btn ${state.drillMode === 's2' ? 'active' : ''}" data-dmode="s2">S2</button>
              <button type="button" class="tr-dmode-btn ${state.drillMode === 'clean' ? 'active' : ''}" data-dmode="clean">Clean</button>
            </div>
            <button type="button" class="tr-util-btn is-mini" id="tr-drill-copy-btn" title="Copy visible tickers comma-separated (for TradingView watchlist)">Copy (${visibleStocks.length})</button>
          </div>
        </div>
        <table class="tr-table tr-table-compact">
          <thead>
            <tr>
              <th ${dNameAttr}>Name / Stage / Risk</th>
              <th ${dThAttr('rsRank')}>RS</th>
              <th ${dThAttr('changePct')}>Today</th>
              <th ${dThAttr('ret1w')}>1W</th>
              <th ${dThAttr('ret1m')}>1M</th>
              <th class="num">Act</th>
            </tr>
          </thead>
          <tbody>${rowsHtml || '<tr><td colspan="6" class="tr-empty-cell">No constituents match this filter.</td></tr>'}</tbody>
        </table>
      </div>
      ${sympathyPanel}
      <details class="tr-drill-details" id="tr-drill-details" ${state.drillDetailsOpen ? 'open' : ''}>
        <summary class="tr-drill-details-sum">
          <span>AI Thesis, 20D Heat Trend &amp; 5-Pillar Breakdown${aiSummaryHint}</span>
        </summary>
        <div class="tr-drill-details-body">
          ${buildDrillTrendSvg(grp.heatHistory)}
          <div class="tr-hb-grid">${pillRow}</div>
          ${phraseJumpHtml}
          ${renderAiThemeBox(grp)}
        </div>
      </details>
    `;

    card.querySelector('#tr-drill-details')?.addEventListener('toggle', (e) => {
      state.drillDetailsOpen = Boolean(e.currentTarget.open);
      saveViewPrefs();
    });
    card.querySelector('#tr-drill-pin-btn')?.addEventListener('click', () => togglePinTheme(grp.id));
    card.querySelector('#tr-drill-copy-btn')?.addEventListener('click', () => {
      copyTickersToClipboard(visibleStocks.map(s => s.symbol), grp.name);
    });
    card.querySelectorAll('[data-dmode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.drillMode = btn.getAttribute('data-dmode') || 'all';
        renderDrilldown(grp);
      });
    });
    card.querySelectorAll('th[data-dsort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-dsort');
        if (state.drillSortKey === key) state.drillSortDir = state.drillSortDir === 'desc' ? 'asc' : 'desc';
        else { state.drillSortKey = key; state.drillSortDir = key === 'symbol' ? 'asc' : 'desc'; }
        renderDrilldown(grp);
      });
    });
    const dSearchEl = card.querySelector('#tr-drill-search');
    if (dSearchEl) {
      dSearchEl.addEventListener('input', (e) => {
        const pos = e.target.selectionStart;
        state.drillSearch = e.target.value || '';
        renderDrilldown(grp);
        const ref = card.querySelector('#tr-drill-search');
        if (ref) {
          ref.focus();
          try { ref.setSelectionRange(pos, pos); } catch {}
        }
      });
    }
    card.querySelector('#tr-name-theme-btn')?.addEventListener('click', () => requestAiThemeName(grp, false));
    card.querySelector('#tr-name-theme-refresh-btn')?.addEventListener('click', () => requestAiThemeName(grp, true));
    card.querySelector('[data-jump-phrase]')?.addEventListener('click', (e) => {
      const pid = e.currentTarget.getAttribute('data-jump-phrase');
      if (pid) state.spSelectedId = pid;
      state.spCategory = 'all';
      state.spVerdict = 'all';
      state.spSearch = '';
      const spInp = document.getElementById('tr-sp-search');
      if (spInp) spInp.value = '';
      const spCat = document.getElementById('tr-sp-category');
      if (spCat) spCat.value = 'all';
      document.querySelectorAll('#tr-sp-verdict-pills [data-sp-verdict]').forEach(b =>
        b.classList.toggle('active', b.getAttribute('data-sp-verdict') === 'all')
      );
      switchTab('spikes');
      if (state.spData) renderPhraseSpikesTable();
    });
    card.querySelectorAll('[data-kw]').forEach(btn => {
      btn.addEventListener('click', () => jumpToProductSearch(btn.getAttribute('data-kw')));
    });
    card.querySelector('#tr-drill-brief-btn')?.addEventListener('click', () => {
      openThemeBriefModal({ type: 'subtheme', id: grp.id, label: grp.name });
    });
    card.querySelector('#tr-drill-wl-btn')?.addEventListener('click', () => {
      const syms = stocksList.map(s => s.symbol);
      openWatchlistModal(grp.name, syms, `Save ${syms.length} constituent${syms.length === 1 ? '' : 's'} from ${grp.name}.`);
    });
    card.querySelector('#tr-drill-sym-wl-btn')?.addEventListener('click', () => {
      const syms = symList.map(s => s.symbol);
      openWatchlistModal(`${grp.name} Sympathy`, syms, `Save ${syms.length} unextended catch-up pick${syms.length === 1 ? '' : 's'} from ${grp.name}.`);
    });
    card.querySelector('#tr-drill-alert-btn')?.addEventListener('click', () => {
      toggleAlertsDrawer(true, grp.id);
    });
    const grpQueue = stocksList.map(s => s.symbol);
    const symQueue = symList.map(s => s.symbol);
    card.querySelectorAll('[data-stage-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.stagePanelStage = Number(btn.getAttribute('data-stage-tab')) || 2;
        renderDrilldown(grp);
      });
    });
    card.querySelectorAll('[data-stage-chart]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-stage-chart'), stageQueue));
    });
    card.querySelectorAll('[data-sym-chart]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-sym-chart'), symQueue));
    });
    card.querySelectorAll('[data-chart-sym]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-chart-sym'), grpQueue));
    });
    card.querySelectorAll('[data-rv-sym]').forEach(btn => {
      btn.addEventListener('click', () => openRvForSymbol(btn.getAttribute('data-rv-sym')));
    });
    card.querySelectorAll('[data-sc-sym]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sym = btn.getAttribute('data-sc-sym');
        const inp = document.getElementById('tr-leader-input');
        if (inp) inp.value = sym;
        switchTab('finder');
        runSupplyChainMap(sym, false);
      });
    });
  }

  async function requestAiThemeName(grp, force) {
    if (!grp || state.aiNaming) return;
    state.aiNaming = true;
    renderDrilldown(grp);
    try {
      const res = await fetch('/api/theme-radar/ai-name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groupId: grp.id,
          groupName: grp.name,
          cap: state.capTier,
          minSize: state.minSize,
          days: state.windowDays,
          force: Boolean(force),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success || !json?.theme) throw new Error(json?.error || `HTTP ${res.status}`);
      grp.aiTheme = json.theme;
      state.aiNaming = false;
      renderThemesTable();
      renderDrilldown(grp);
    } catch (err) {
      state.aiNaming = false;
      renderDrilldown(grp);
      if (typeof window.showToast === 'function') window.showToast(`Theme AI failed: ${err?.message || err}`, 'error');
    }
  }

  function renderCustomChips() {
    const wrap = document.getElementById('tr-custom-chips-wrap');
    const host = document.getElementById('tr-custom-chips');
    if (!wrap || !host) return;
    const list = state.customThemes || [];
    if (!list.length) {
      wrap.style.display = 'none';
      host.innerHTML = '';
      return;
    }
    wrap.style.display = 'flex';
    host.innerHTML = list.map(ct => {
      const exclTitle = ct.excludeTerms?.length ? ` · Excl: ${ct.excludeTerms.join(', ')}` : '';
      return `
        <span class="tr-custom-chip" title="${esc(ct.query)}${esc(exclTitle)}">
          <button type="button" class="tr-custom-chip-run" data-ct-id="${esc(ct.id)}">${ct.sourceType === 'cluster' ? '◈ ' : ''}${esc(ct.label)}</button>
          <button type="button" class="tr-custom-chip-del" data-ct-del="${esc(ct.id)}" aria-label="Delete ${esc(ct.label)}">×</button>
        </span>
      `;
    }).join('');
    host.querySelectorAll('[data-ct-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-ct-id');
        const ct = (state.customThemes || []).find(x => x.id === id);
        if (!ct) return;
        const inp = document.getElementById('tr-product-query');
        const exclInp = document.getElementById('tr-product-exclude');
        if (inp) inp.value = ct.query;
        const exclStr = (ct.excludeTerms || []).join(', ');
        if (exclInp) exclInp.value = exclStr;
        state.finderExclude = exclStr;
        switchTab('finder');
        runProductSearch(ct.query, { exclude: exclStr });
      });
    });
    host.querySelectorAll('[data-ct-del]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-ct-del');
        if (!id) return;
        try {
          const res = await fetch(`/api/theme-radar/custom-themes/${encodeURIComponent(id)}`, { method: 'DELETE' });
          const json = await res.json();
          if (json?.success) {
            state.customThemes = json.themes || [];
            renderCustomChips();
            if (typeof window.showToast === 'function') window.showToast('Custom theme chip removed.', 'info');
          }
        } catch {
          if (typeof window.showToast === 'function') window.showToast('Failed to remove theme chip.', 'error');
        }
      });
    });
  }

  async function loadCustomThemes() {
    try {
      const res = await fetch('/api/theme-radar/custom-themes');
      const json = await res.json();
      if (json?.success && Array.isArray(json.themes)) {
        state.customThemes = json.themes;
        renderCustomChips();
      }
    } catch {
      // ignore initial load errors
    }
  }

  function openSaveThemeBar(defaultLabel, query, excludeStr, sourceType) {
    const q = String(query || '').trim();
    if (!q) {
      if (typeof window.showToast === 'function') window.showToast('Enter a search query first to save a custom theme.', 'info');
      return;
    }
    state.pendingSaveSource = sourceType === 'cluster' ? 'cluster' : 'search';
    const bar = document.getElementById('tr-save-theme-inline');
    const nameInp = document.getElementById('tr-save-theme-name');
    const qInp = document.getElementById('tr-product-query');
    const eInp = document.getElementById('tr-product-exclude');
    if (qInp) qInp.value = q;
    if (eInp && excludeStr !== undefined) {
      eInp.value = excludeStr;
      state.finderExclude = excludeStr;
    }
    if (nameInp) {
      nameInp.value = String(defaultLabel || q.split(/[,;/|]+/)[0] || '').trim().slice(0, 48);
    }
    if (bar) {
      bar.style.display = 'flex';
      nameInp?.focus();
      nameInp?.select();
    }
  }

  function closeSaveThemeBar() {
    const bar = document.getElementById('tr-save-theme-inline');
    if (bar) bar.style.display = 'none';
  }

  async function confirmSaveCustomTheme() {
    const q = String(document.getElementById('tr-product-query')?.value || '').trim();
    const label = String(document.getElementById('tr-save-theme-name')?.value || '').trim();
    const excludeRaw = String(document.getElementById('tr-product-exclude')?.value || '').trim();
    if (!q || !label) {
      if (typeof window.showToast === 'function') window.showToast('Provide both a chip name and a search query.', 'info');
      return;
    }
    try {
      const res = await fetch('/api/theme-radar/custom-themes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          query: q,
          excludeTerms: excludeRaw,
          sourceType: state.pendingSaveSource || 'search',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.customThemes = json.themes || [];
      renderCustomChips();
      closeSaveThemeBar();
      if (typeof window.showToast === 'function') window.showToast(`Saved "${label}" to Theme Radar chips.`, 'success');
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(`Save failed: ${err?.message || err}`, 'error');
    }
  }

  function safeExternalUrl(raw) {
    const s = String(raw || '').trim();
    if (/^https?:\/\//i.test(s)) return s;
    return '';
  }

  function getWarmupTargetLimit() {
    const sel = document.getElementById('tr-warmup-limit');
    const v = parseInt(String(sel?.value || '800'), 10);
    return Number.isFinite(v) && v >= 5 ? Math.min(1000, v) : 800;
  }

  function getWarmupLimitLabel(limit) {
    const n = Number(limit || 800);
    return n >= 800 ? `Liquid ${n}` : `Top ${n}`;
  }

  function clearExpandPanel() {
    state.finderExpansion = null;
    state.finderActiveExtraTerms = [];
    const panel = document.getElementById('tr-expand-panel');
    if (panel) {
      panel.style.display = 'none';
      panel.innerHTML = '';
    }
  }

  function renderExpandPanel() {
    const panel = document.getElementById('tr-expand-panel');
    if (!panel) return;
    const exp = state.finderExpansion;
    if (!exp) {
      panel.style.display = 'none';
      panel.innerHTML = '';
      return;
    }

    const activeSet = new Set((state.finderActiveExtraTerms || []).map(t => t.toLowerCase()));
    const exclInp = document.getElementById('tr-product-exclude');
    const currentExcludes = new Set(
      String(exclInp?.value || state.finderExclude || '')
        .split(/[,;/|]+/)
        .map(s => s.trim().toLowerCase())
        .filter(Boolean)
    );

    const renderGroup = (label, items, isExclude) => {
      if (!items?.length) return '';
      const chips = items.map(term => {
        const key = String(term || '').trim().toLowerCase();
        const isActive = isExclude ? currentExcludes.has(key) : activeSet.has(key);
        return `<button type="button" class="tr-exp-chip ${isExclude ? 'is-exclude' : ''} ${isActive ? 'active' : ''}" data-exp-term="${esc(term)}" data-exp-kind="${isExclude ? 'exclude' : 'include'}" aria-pressed="${isActive ? 'true' : 'false'}">${isExclude ? '− ' : '+ '}${esc(term)}</button>`;
      }).join('');
      return `<div class="tr-exp-row"><span class="tr-exp-lbl">${esc(label)}</span><div class="tr-exp-chips">${chips}</div></div>`;
    };

    const allPos = Array.from(new Set([
      ...(exp.synonyms || []),
      ...(exp.upstreamMaterials || []),
      ...(exp.components || []),
      ...(exp.endMarkets || []),
    ])).filter(Boolean);

    panel.style.display = 'block';
    panel.innerHTML = `
      <div class="tr-exp-hdr">
        <div class="tr-exp-title">
          <span>AI Expansion for <strong>${esc(exp.query)}</strong></span>
          <span class="tr-exp-meta">${exp.fromCache ? '14d cache' : 'fresh'} · ${activeSet.size} active</span>
        </div>
        <div class="tr-exp-actions">
          ${allPos.length ? `<button type="button" class="tr-mini-btn" id="tr-exp-apply-all">Add all (${allPos.length})</button>` : ''}
          ${activeSet.size ? '<button type="button" class="tr-mini-btn" id="tr-exp-clear-active">Clear</button>' : ''}
          <button type="button" class="tr-mini-btn" id="tr-exp-refresh" title="Regenerate AI expansion">Refresh</button>
          <button type="button" class="tr-mini-btn" id="tr-exp-close" aria-label="Hide expansion">✕</button>
        </div>
      </div>
      ${renderGroup('Synonyms', exp.synonyms, false)}
      ${renderGroup('Upstream Materials', exp.upstreamMaterials, false)}
      ${renderGroup('Components', exp.components, false)}
      ${renderGroup('End-Markets', exp.endMarkets, false)}
      ${renderGroup('Suggested Excludes', exp.suggestedExcludes, true)}
    `;

    panel.querySelector('#tr-exp-close')?.addEventListener('click', () => {
      panel.style.display = 'none';
    });
    panel.querySelector('#tr-exp-refresh')?.addEventListener('click', () => {
      runExpandQuery(true);
    });
    panel.querySelector('#tr-exp-apply-all')?.addEventListener('click', () => {
      state.finderActiveExtraTerms = allPos.slice(0, 18);
      renderExpandPanel();
      runProductSearch(exp.query || document.getElementById('tr-product-query')?.value || '', { preserveExpansion: true });
    });
    panel.querySelector('#tr-exp-clear-active')?.addEventListener('click', () => {
      state.finderActiveExtraTerms = [];
      renderExpandPanel();
      runProductSearch(exp.query || document.getElementById('tr-product-query')?.value || '', { preserveExpansion: true });
    });
    panel.querySelectorAll('[data-exp-term]').forEach(btn => {
      btn.addEventListener('click', () => {
        const term = String(btn.getAttribute('data-exp-term') || '').trim();
        const kind = btn.getAttribute('data-exp-kind');
        const key = term.toLowerCase();
        if (!term) return;

        if (kind === 'exclude') {
          const cur = String(exclInp?.value || state.finderExclude || '')
            .split(/[,;/|]+/)
            .map(s => s.trim())
            .filter(Boolean);
          const idx = cur.findIndex(x => x.toLowerCase() === key);
          if (idx >= 0) cur.splice(idx, 1);
          else cur.push(term);
          const next = cur.join(', ');
          if (exclInp) exclInp.value = next;
          state.finderExclude = next;
        } else {
          const cur = [...(state.finderActiveExtraTerms || [])];
          const idx = cur.findIndex(x => x.toLowerCase() === key);
          if (idx >= 0) cur.splice(idx, 1);
          else cur.push(term);
          state.finderActiveExtraTerms = cur;
        }
        renderExpandPanel();
        runProductSearch(document.getElementById('tr-product-query')?.value || exp.query, { preserveExpansion: true });
      });
    });
  }

  async function runExpandQuery(force) {
    const inp = document.getElementById('tr-product-query');
    const q = String(inp?.value || state.finderBaseQuery || '').trim();
    const btn = document.getElementById('tr-expand-query-btn');
    const panel = document.getElementById('tr-expand-panel');
    if (q.length < 2) {
      if (typeof window.showToast === 'function') window.showToast('Enter a product or material keyword first.', 'info');
      inp?.focus();
      return;
    }
    if (state.finderExpanding) return;
    state.finderExpanding = true;
    if (btn) {
      btn.disabled = true;
      btn.classList.add('is-loading');
    }
    if (panel) {
      panel.style.display = 'block';
      panel.innerHTML = `<div class="tr-exp-loading">Expanding synonyms, upstream materials, components &amp; end-markets for <strong>${esc(q)}</strong>…</div>`;
    }
    try {
      const res = await fetch('/api/theme-radar/expand-query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, force: Boolean(force) }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success || !json?.expansion) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      state.finderBaseQuery = q;
      state.finderExpansion = json.expansion;
      if (!force && state.finderExpansion.query.toLowerCase() !== q.toLowerCase()) {
        state.finderActiveExtraTerms = [];
      }
      renderExpandPanel();
    } catch (err) {
      if (panel) {
        panel.style.display = 'block';
        panel.innerHTML = `<div class="tr-exp-error">${esc(err?.message || 'Query expansion failed')}</div>`;
      }
    } finally {
      state.finderExpanding = false;
      if (btn) {
        btn.disabled = false;
        btn.classList.remove('is-loading');
      }
    }
  }

  async function runEnrichMissing(candidates, triggerBtn) {
    if (state.finderEnriching) return;
    const list = (candidates || []).slice(0, 8);
    if (!list.length) return;
    state.finderEnriching = true;
    const batchBtn = document.getElementById('tr-enrich-missing-btn');
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'Enriching…';
      triggerBtn.classList.add('is-loading');
    } else if (batchBtn) {
      batchBtn.disabled = true;
      batchBtn.textContent = `Enriching ${list.length} via NIM…`;
    }
    try {
      const q = String(state.searchResult?.query || document.getElementById('tr-product-query')?.value || '').trim();
      const res = await fetch('/api/theme-radar/enrich-missing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          candidates: list.map(s => ({
            symbol: s.symbol,
            name: s.name,
            industry: s.industry,
            sector: s.sector,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      const okCount = (json.enriched || []).length;
      const failCount = (json.failed || []).length;
      if (typeof window.showToast === 'function') {
        const label = list.length === 1 ? list[0].symbol : `${okCount} profile${okCount === 1 ? '' : 's'}`;
        window.showToast(
          failCount
            ? `Enriched ${label} (${failCount} skipped).`
            : `Enriched ${label} via NIM with verified citations.`,
          okCount > 0 ? 'success' : 'info'
        );
      }
      if (q) {
        await runProductSearch(q, { preserveExpansion: true });
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast(err?.message || 'NIM enrichment failed.', 'error');
      }
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = '+ Enrich';
        triggerBtn.classList.remove('is-loading');
      }
    } finally {
      state.finderEnriching = false;
      const refreshedBtn = document.getElementById('tr-enrich-missing-btn');
      if (refreshedBtn) refreshedBtn.disabled = false;
    }
  }

  async function runProductSearch(query, opts) {
    const q = String(query || '').trim();
    const resEl = document.getElementById('tr-finder-results');
    const scBanner = document.getElementById('tr-supply-chain-banner');
    if (scBanner) scBanner.style.display = 'none';
    if (!q) return;

    const preserveExpansion = Boolean(opts && opts.preserveExpansion);
    if (!preserveExpansion && state.finderBaseQuery && state.finderBaseQuery.toLowerCase() !== q.toLowerCase()) {
      clearExpandPanel();
    }
    state.finderBaseQuery = q;

    const excludeInp = document.getElementById('tr-product-exclude');
    const smartChk = document.getElementById('tr-smart-filter-toggle');
    const negate = opts && opts.exclude !== undefined
      ? String(opts.exclude || '').trim()
      : String(excludeInp?.value ?? state.finderExclude ?? '').trim();
    const smart = opts && opts.smart !== undefined
      ? Boolean(opts.smart)
      : (smartChk ? Boolean(smartChk.checked) : state.finderSmartFilter);
    state.finderExclude = negate;
    state.finderSmartFilter = smart;

    const extraTerms = preserveExpansion ? (state.finderActiveExtraTerms || []) : [];

    if (resEl) resEl.innerHTML = '<div class="tr-empty-box">Searching dossiers, filings, news, market events, EP briefs &amp; grounded profiles…</div>';
    try {
      const qs = new URLSearchParams({ q, smart: smart ? '1' : '0' });
      if (negate) qs.set('negate', negate);
      if (extraTerms.length) qs.set('extraTerms', extraTerms.join(','));
      const res = await fetch(`/api/theme-radar/search?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.searchResult = json;
      renderFinderResults(json);
    } catch (err) {
      if (resEl) resEl.innerHTML = `<div class="tr-empty-box tr-neg">${esc(err?.message || 'Search failed')}</div>`;
    }
  }

  async function runSupplyChainMap(symbol, force) {
    const sym = String(symbol || '').trim().toUpperCase().replace(/^NSE:/i, '').replace(/\.NS$/i, '');
    if (!sym || state.scLoading) return;
    state.scLoading = true;
    const btn = document.getElementById('tr-supply-chain-btn');
    const scBanner = document.getElementById('tr-supply-chain-banner');
    const resEl = document.getElementById('tr-finder-results');
    if (btn) btn.disabled = true;
    if (scBanner) {
      scBanner.style.display = 'block';
      scBanner.innerHTML = `<div class="tr-sc-loading">Mapping upstream inputs, components &amp; 2nd-order beneficiaries for <strong>${esc(sym)}</strong>…</div>`;
    }
    if (resEl) {
      resEl.innerHTML = `<div class="tr-empty-box">Analyzing supply chain &amp; matching 2nd-order peers for <strong>${esc(sym)}</strong>…</div>`;
    }
    try {
      const res = await fetch('/api/theme-radar/supply-chain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: sym, force: Boolean(force) }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success || !json?.result) throw new Error(json?.error || `HTTP ${res.status}`);
      state.supplyChain = json.result;
      renderSupplyChainBanner(json.result);
      if (json.result.matches) renderFinderResults(json.result.matches);
    } catch (err) {
      if (scBanner) {
        scBanner.style.display = 'block';
        scBanner.innerHTML = `<div class="tr-neg">${esc(err?.message || 'Supply-chain mapping failed')}</div>`;
      }
      if (resEl && !state.searchResult) {
        resEl.innerHTML = '<div class="tr-empty-box">Try a direct product keyword search above or retry mapping.</div>';
      }
    } finally {
      state.scLoading = false;
      if (btn) btn.disabled = false;
    }
  }

  function renderSupplyChainBanner(sc) {
    const el = document.getElementById('tr-supply-chain-banner');
    if (!el || !sc) return;
    const chipRow = (label, arr) => arr?.length
      ? `<div class="tr-sc-row"><span class="tr-sc-lbl">${esc(label)}:</span>${arr.map(x => `<button type="button" class="tr-kw-chip" data-sc-kw="${esc(x)}">${esc(x)}</button>`).join('')}</div>`
      : '';
    el.style.display = 'block';
    el.innerHTML = `
      <div class="tr-sc-hdr">
        <div>
          <div class="tr-sc-title">${esc(sc.symbol)} — ${esc(sc.leader_role)}${sc.pdfBacked ? ` <span class="tr-pdf-badge">PDF · ${sc.pdfPagesRead || 0}p</span>` : ''}</div>
          <div class="tr-ai-meta">Cached 7d · ${esc(shortModel(sc.model_used))} · ${esc(sc.source_note)}</div>
        </div>
        <button type="button" class="tr-ai-btn is-subtle" id="tr-sc-refresh-btn">Refresh</button>
      </div>
      <p class="tr-sc-thesis">${esc(sc.indirect_thesis)}</p>
      ${chipRow('Inputs / Materials', sc.upstream_inputs)}
      ${chipRow('Components', sc.component_keywords)}
      ${chipRow('End Markets', sc.end_markets)}
    `;
    el.querySelector('#tr-sc-refresh-btn')?.addEventListener('click', () => runSupplyChainMap(sc.symbol, true));
    el.querySelectorAll('[data-sc-kw]').forEach(btn => {
      btn.addEventListener('click', () => {
        const kw = btn.getAttribute('data-sc-kw');
        const inp = document.getElementById('tr-product-query');
        if (inp) inp.value = kw;
        runProductSearch(kw);
      });
    });
  }

  function sortFinderList(list, isSecondOrder) {
    const arr = [...(list || [])];
    const mode = state.finderSort || 'match';
    if (mode === 'tightness') {
      return arr.sort((a, b) => (b.tightnessScore ?? -1) - (a.tightnessScore ?? -1) || (b.matchScore ?? 0) - (a.matchScore ?? 0));
    }
    if (mode === 'rvol') {
      return arr.sort((a, b) => (b.rvol ?? 0) - (a.rvol ?? 0));
    }
    if (mode === 'ret1m_asc') {
      return arr.sort((a, b) => (a.ret1m ?? 999) - (b.ret1m ?? 999));
    }
    return isSecondOrder
      ? arr.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || (b.rvol ?? 0) - (a.rvol ?? 0))
      : arr.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || ((b.ret1m ?? -999) - (a.ret1m ?? -999)));
  }

  function renderStockMatchTable(list, emptyMsg) {
    if (!list?.length) return `<div class="tr-empty-cell">${esc(emptyMsg)}</div>`;
    return `
      <div class="tr-table-scroll">
        <table class="tr-table tr-table-compact">
          <thead>
            <tr>
              <th>Stock &amp; Evidence</th>
              <th>Industry</th>
              <th class="num">1M</th>
              <th class="num">Base (10D)</th>
              <th class="num">RVOL</th>
              <th>Match</th>
            </tr>
          </thead>
          <tbody>
            ${list.map(s => {
              const tCell = s.tightnessScore != null
                ? `<div class="tr-tight-cell"><strong style="color:${heatColor(s.tightnessScore)}">${s.tightnessScore}</strong>${s.isTightBase ? '<span class="tr-tight-pill">TIGHT</span>' : ''}</div><div class="tr-sp-subcounts">${s.range10Pct != null ? `${s.range10Pct}%` : '—'}</div>`
                : '<span class="tr-muted">—</span>';

              const expType = s.exposureType || '';
              const expLabel = expType === 'direct' ? 'Direct' : expType === 'indirect' ? 'Indirect' : expType === 'incidental' ? 'Incidental' : '';
              const expCls = expType === 'direct' ? 'tr-exp-direct' : expType === 'indirect' ? 'tr-exp-indirect' : 'tr-exp-incidental';
              const confTier = s.confidenceTier || '';
              const confCls = confTier === 'High' ? 'tr-conf-high' : confTier === 'Medium' ? 'tr-conf-med' : 'tr-conf-low';

              const metaParts = [];
              if (expLabel) metaParts.push(`<span class="${expCls}">${expLabel}</span>`);
              if (s.revenueMixLabel) metaParts.push(`<span class="tr-rev-mix" title="Revenue mix (strictly grounded — unquantified if not verified)">${esc(s.revenueMixLabel)}</span>`);
              if (confTier && s.confidenceScore != null) metaParts.push(`<span class="${confCls}">${esc(confTier)} ${s.confidenceScore}</span>`);
              if (s.freshnessLabel) metaParts.push(`<span class="tr-fresh-lbl">${esc(s.freshnessLabel)}</span>`);
              if (s.valueChainRole && s.valueChainRole !== 'unknown') metaParts.push(`<span class="tr-role-lbl">${esc(s.valueChainRole)}</span>`);

              const chipsObj = s.entityChips || {};
              const pivotChips = [
                ...(chipsObj.materials || []).slice(0, 2).map(v => ({ label: v, kind: 'mat' })),
                ...(chipsObj.customers || []).slice(0, 2).map(v => ({ label: v, kind: 'cust' })),
                ...(chipsObj.endMarkets || []).slice(0, 2).map(v => ({ label: v, kind: 'mkt' })),
              ].slice(0, 5);
              const pivotHtml = pivotChips.length
                ? `<div class="tr-pivot-row">${pivotChips.map(c => `<button type="button" class="tr-pivot-chip is-${c.kind}" data-pivot-q="${esc(c.label)}" title="Pivot search to ${esc(c.label)}">${esc(c.label)}</button>`).join('')}</div>`
                : '';

              const snippets = (s.catalystSnippets || []).slice(0, 2);
              const snippetsHtml = snippets.length
                ? `<div class="tr-snippet-list">${snippets.map(sn => {
                    const safeUrl = safeExternalUrl(sn.url);
                    const sigLabel = sn.signalType === 'order_capex' ? 'Order/Capex' : sn.signalType === 'news' ? 'News' : sn.signalType === 'event' ? 'Event' : sn.source || 'Filing';
                    const head = esc(sn.headline || '');
                    const linkOrText = safeUrl
                      ? `<a class="tr-snippet-link" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">${head}</a>`
                      : `<span>${head}</span>`;
                    return `<div class="tr-snippet-item"><span class="tr-snippet-meta">${esc(sn.date || '')} · ${esc(sigLabel)}</span> ${linkOrText}</div>`;
                  }).join('')}</div>`
                : '';

              const cites = (s.citations || []).map(c => ({ url: safeExternalUrl(c.url), title: c.title || '' })).filter(c => c.url).slice(0, 2);
              const citesHtml = cites.length
                ? `<div class="tr-cite-row">${cites.map((c, idx) => {
                    let host = c.title;
                    if (!host) {
                      try { host = new URL(c.url).hostname.replace(/^www\./, ''); } catch { host = `Source ${idx + 1}`; }
                    }
                    return `<a class="tr-cite-link" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(host.slice(0, 28))} ↗</a>`;
                  }).join('<span class="tr-meta-dot">·</span>')}</div>`
                : '';

              const srcSummary = (s.sourceList || []).slice(0, 3).join(' · ') || s.matchSource || '';
              return `
              <tr>
                <td class="tr-match-main-cell">
                  <div class="tr-sym-cell">
                    <button type="button" class="tr-sym-link" data-chart-sym="${esc(s.symbol)}">${esc(s.symbol)}</button>
                    <button type="button" class="tr-rv-btn" data-rv-sym="${esc(s.symbol)}" title="Open RV Peer Comparison in ChartPro">RV</button>
                    ${renderConfBadge(s.symbol)}
                    ${renderTriggerTags(s.triggers)}
                    ${s.profileStatus === 'missing' ? `<button type="button" class="tr-prof-gap-btn" data-enrich-sym="${esc(s.symbol)}" title="Enrich ${esc(s.symbol)} now via NVIDIA NIM + Yahoo Finance, News &amp; Filings">+ Enrich</button>` : ''}
                  </div>
                  <div class="tr-sym-sub">${esc(s.productsSnippet || s.name)}</div>
                  ${metaParts.length ? `<div class="tr-row-meta-line">${metaParts.join('<span class="tr-meta-dot">·</span>')}</div>` : ''}
                  ${pivotHtml}
                  ${snippetsHtml}
                  ${citesHtml}
                </td>
                <td class="tr-ind-cell">${esc(s.industry)}</td>
                <td class="num ${pctClass(s.ret1m)}">${fmtPct(s.ret1m)}</td>
                <td class="num">${tCell}</td>
                <td class="num">${s.rvol.toFixed(1)}x</td>
                <td>
                  <div class="tr-match-tags">
                    ${(s.matchedTerms || []).slice(0, 3).map(t => `<span class="tr-match-pill">${esc(t)}</span>`).join('')}
                    ${s.bestFilingSignal === 'order_capex' ? '<span class="tr-sig-badge is-catalyst" title="Recent order/capex/commissioning filing">Order/Capex</span>' : ''}
                    ${s.bestFilingSignal === 'routine' ? '<span class="tr-sig-badge is-routine" title="Routine results/board meeting boilerplate filing">Routine</span>' : ''}
                    ${s.filingHitCount >= 2 ? `<span class="tr-sig-badge is-count" title="${s.filingHitCount} matching filings">${s.filingHitCount}×</span>` : ''}
                  </div>
                  <div class="tr-match-src" title="Relevance score ${s.matchScore ?? 0}">${esc(srcSummary)}${s.matchScore != null ? ` · ${s.matchScore}` : ''}</div>
                </td>
              </tr>
            `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderFinderResults(data) {
    const el = document.getElementById('tr-finder-results');
    if (!el) return;
    const webCount = data.enrichedProfilesCount || data.indexedWebProfilesCount || 0;
    const scopeParts = [`${data.indexedProfilesCount || 0} real profiles${webCount ? ` (${webCount} web)` : ''}`];
    if (data.indexedFilingsCompanies) {
      const fRec = data.indexedFilingsRecords || 0;
      const eRec = data.indexedEventsRecords || 0;
      const detail = [];
      if (fRec) detail.push(`${fRec.toLocaleString('en-IN')} filings`);
      if (eRec) detail.push(`${eRec.toLocaleString('en-IN')} events/EP`);
      scopeParts.push(`${data.indexedFilingsCompanies} cos${detail.length ? ` (${detail.join(' · ')})` : ''}`);
    }
    const srcScope = `${scopeParts.join(' · ')} + NSE industries`;

    const exclNote = [];
    if (data.appliedAutoExcludes?.length) exclNote.push(...data.appliedAutoExcludes);
    if (data.excludeTerms?.length) exclNote.push(...data.excludeTerms.map(t => `-${t}`));
    const noiseBar = (data.filteredOutCount > 0 || exclNote.length)
      ? `<div class="tr-noise-bar">
          <span>${data.filteredOutCount > 0 ? `<strong>${data.filteredOutCount}</strong> noisy hit${data.filteredOutCount === 1 ? '' : 's'} excluded` : 'Smart filter active'}${exclNote.length ? ` (${esc(exclNote.join(', '))})` : ''}.</span>
          ${data.smartFilter
            ? '<button type="button" class="tr-noise-toggle" id="tr-show-raw-btn">Show raw</button>'
            : '<button type="button" class="tr-noise-toggle" id="tr-show-filtered-btn">Enable smart filter</button>'}
        </div>`
      : '';

    if (!data?.matchedCount) {
      el.innerHTML = `${noiseBar}<div class="tr-empty-box">
        No stocks matched <strong>${esc(data?.query || '')}</strong> across ${esc(srcScope)}.
        <div class="tr-empty-actions">
          <button type="button" class="tr-ai-btn is-subtle" id="tr-empty-expand-btn">Expand Query with AI</button>
          ${data.smartFilter ? '<button type="button" class="tr-mini-btn" id="tr-empty-raw-btn">Show Raw Matches</button>' : ''}
        </div>
      </div>`;
      el.querySelector('#tr-empty-expand-btn')?.addEventListener('click', () => runExpandQuery(false));
      const rawHandler = () => {
        const chk = document.getElementById('tr-smart-filter-toggle');
        if (chk) chk.checked = false;
        runProductSearch(data.query, { smart: false, preserveExpansion: true });
      };
      el.querySelector('#tr-show-raw-btn')?.addEventListener('click', rawHandler);
      el.querySelector('#tr-empty-raw-btn')?.addEventListener('click', rawHandler);
      return;
    }

    state.lastFinderData = data;
    const leaders = sortFinderList(data.leaders, false);
    const secondOrder = sortFinderList(data.secondOrder, true);
    const sBtn = (id, label) =>
      `<button type="button" class="tr-life-btn ${state.finderSort === id ? 'active' : ''}" data-finder-sort="${id}">${label}</button>`;

    const missingPool = [...leaders, ...secondOrder].filter(s => s.profileStatus !== 'rich');
    const enrichBatchCount = Math.min(8, missingPool.length);

    const tightCandidates = secondOrder.filter(s => s.isTightBase);
    const tightBtnCount = tightCandidates.length;
    const baseLabel = String(data.query || 'Theme Finder').split(',')[0].trim().slice(0, 42) || 'Theme Finder';

    el.innerHTML = `
      <div class="tr-finder-summary tr-finder-summary-row">
        <span>Matched <strong>${data.matchedCount}</strong> stocks for [${(data.terms || []).map(t => `<em>${esc(t)}</em>`).join(', ')}] · <span class="tr-muted">${esc(srcScope)}</span></span>
        <div class="tr-finder-actions">
          ${enrichBatchCount > 0 ? `<button type="button" class="tr-ai-btn is-subtle" id="tr-enrich-missing-btn" title="Run NVIDIA NIM enrichment grounded in Yahoo Finance profile, Google News &amp; filings on top ${enrichBatchCount} missing/partial rows (30d cache)" ${state.finderEnriching ? 'disabled' : ''}>${state.finderEnriching ? 'Enriching…' : `Enrich Missing (${enrichBatchCount})`}</button>` : ''}
          ${secondOrder.length > 0 ? `<button type="button" class="tr-exec-btn is-primary" id="tr-finder-wl-tight-btn" title="${tightBtnCount ? 'Save all TIGHT 2nd-order candidates' : 'Save top 15 unextended 2nd-order candidates'}">+ Watchlist ${tightBtnCount ? `TIGHT (${tightBtnCount})` : '2nd-Order'}</button>` : ''}
          <div class="tr-lifecycle-pills">
            ${sBtn('tightness', 'Tightest Base')}
            ${sBtn('match', 'Best Match')}
            ${sBtn('rvol', 'RVOL')}
            ${sBtn('ret1m_asc', 'Lagging 1M')}
          </div>
        </div>
      </div>
      ${noiseBar}
      <div class="tr-split-results">
        <div class="tr-result-col" data-tr-col="leaders">
          <div class="tr-result-hdr tr-result-hdr-row is-leaders">
            <span>1st-Order Surging Leaders (${leaders.length})</span>
            ${leaders.length > 0 ? '<button type="button" class="tr-exec-btn is-xs" id="tr-finder-wl-leaders-btn">+ Watchlist</button>' : ''}
          </div>
          ${renderStockMatchTable(leaders, 'No surging leaders matched yet.')}
        </div>
        <div class="tr-result-col" data-tr-col="second">
          <div class="tr-result-hdr tr-result-hdr-row is-second">
            <span>2nd-Order / Unextended Watchlist (${secondOrder.length})</span>
            ${secondOrder.length > 0 ? '<button type="button" class="tr-exec-btn is-xs" id="tr-finder-wl-second-btn">+ Watchlist</button>' : ''}
          </div>
          ${renderStockMatchTable(secondOrder, 'No unextended matches found.')}
        </div>
      </div>
    `;
    el.querySelector('#tr-enrich-missing-btn')?.addEventListener('click', () => {
      runEnrichMissing(missingPool.slice(0, 8));
    });
    el.querySelector('#tr-finder-wl-tight-btn')?.addEventListener('click', () => {
      const picks = tightCandidates.length ? tightCandidates : secondOrder.slice(0, 15);
      const secName = tightCandidates.length ? `TIGHT: ${baseLabel}` : `2nd-Order: ${baseLabel}`;
      openWatchlistModal(secName, picks.map(s => s.symbol), `${tightCandidates.length ? 'TIGHT base' : 'Top unextended'} 2nd-order candidates for "${data.query}".`);
    });
    el.querySelector('#tr-finder-wl-leaders-btn')?.addEventListener('click', () => {
      openWatchlistModal(`Leaders: ${baseLabel}`, leaders.map(s => s.symbol), `1st-order surging leaders for "${data.query}".`);
    });
    el.querySelector('#tr-finder-wl-second-btn')?.addEventListener('click', () => {
      openWatchlistModal(`2nd-Order: ${baseLabel}`, secondOrder.map(s => s.symbol), `Unextended 2nd-order matches for "${data.query}".`);
    });
    el.querySelector('#tr-show-raw-btn')?.addEventListener('click', () => {
      const chk = document.getElementById('tr-smart-filter-toggle');
      if (chk) chk.checked = false;
      runProductSearch(data.query, { smart: false, preserveExpansion: true });
    });
    el.querySelector('#tr-show-filtered-btn')?.addEventListener('click', () => {
      const chk = document.getElementById('tr-smart-filter-toggle');
      if (chk) chk.checked = true;
      runProductSearch(data.query, { smart: true, preserveExpansion: true });
    });
    el.querySelectorAll('[data-finder-sort]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.finderSort = btn.getAttribute('data-finder-sort') || 'tightness';
        renderFinderResults(data);
      });
    });
    el.querySelectorAll('[data-pivot-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        const kw = btn.getAttribute('data-pivot-q');
        if (!kw) return;
        const inp = document.getElementById('tr-product-query');
        if (inp) inp.value = kw;
        clearExpandPanel();
        runProductSearch(kw);
      });
    });
    el.querySelectorAll('[data-enrich-sym]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const sym = btn.getAttribute('data-enrich-sym');
        if (!sym) return;
        const target = [...leaders, ...secondOrder].find(r => r.symbol === sym) || { symbol: sym };
        runEnrichMissing([target], btn);
      });
    });
    const leaderQueue = leaders.map(s => s.symbol);
    const secondQueue = secondOrder.map(s => s.symbol);
    el.querySelectorAll('[data-chart-sym]').forEach(btn => {
      const col = btn.closest('[data-tr-col]')?.getAttribute('data-tr-col');
      const queue = col === 'leaders' ? leaderQueue : secondQueue;
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-chart-sym'), queue));
    });
    el.querySelectorAll('[data-rv-sym]').forEach(btn => {
      btn.addEventListener('click', () => openRvForSymbol(btn.getAttribute('data-rv-sym')));
    });
  }

  function setActiveKpiCard(key) {
    document.querySelectorAll('#tr-kpi-strip [data-tr-kpi]').forEach(btn => {
      btn.classList.toggle('is-active', Boolean(key) && btn.getAttribute('data-tr-kpi') === key);
    });
  }

  function closeKpiDrawer() {
    state.activeKpiDrawer = null;
    setActiveKpiCard(null);
    const drawer = document.getElementById('tr-kpi-drawer');
    if (drawer) {
      drawer.style.display = 'none';
      drawer.innerHTML = '';
    }
  }

  function renderKpiDrawer(kind) {
    const drawer = document.getElementById('tr-kpi-drawer');
    if (!drawer) return;
    if (!state.overview) {
      drawer.style.display = 'block';
      drawer.innerHTML = '<div class="tr-empty-cell">Theme Radar data is still loading…</div>';
      return;
    }

    if (kind === 'triggers') {
      const list = state.overview.triggeredLeaders || [];
      drawer.style.display = 'block';
      drawer.innerHTML = `
        <div class="tr-kpi-drawer-hdr">
          <div>
            <div class="tr-kpi-drawer-title">Triggered Leaders (${list.length})</div>
            <div class="tr-drill-sub">Active EP, MYB &amp; Bull Snort triggers in the last ${state.overview.triggerWindowDays}d · sorted by trigger count &amp; 1M return</div>
          </div>
          <button type="button" class="tr-kpi-drawer-close" id="tr-kpi-drawer-close" aria-label="Close">✕</button>
        </div>
        ${list.length ? `
          <div class="tr-table-scroll tr-kpi-drawer-scroll">
            <table class="tr-table tr-table-compact">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>Industry</th>
                  <th class="num">1M</th>
                  <th class="num">3M</th>
                  <th class="num">RVOL</th>
                  <th class="num">DMA</th>
                  <th class="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${list.map(s => `
                  <tr>
                    <td>
                      <div class="tr-sym-cell">
                        <button type="button" class="tr-sym-link" data-chart-sym="${esc(s.symbol)}">${esc(s.symbol)}</button>
                        ${renderConfBadge(s.symbol)}
                        ${renderTriggerTags(s.triggers)}
                      </div>
                      <div class="tr-sym-sub">${esc(s.name)}</div>
                    </td>
                    <td class="tr-ind-cell">${esc(s.industry)}</td>
                    <td class="num ${pctClass(s.ret1m)}">${fmtPct(s.ret1m)}</td>
                    <td class="num ${pctClass(s.ret3m)}">${fmtPct(s.ret3m)}</td>
                    <td class="num">${(s.rvol ?? 0).toFixed(1)}x</td>
                    <td class="num">${s.above50 ? '<span class="tr-pos">▲50</span>' : '<span class="tr-muted">▼50</span>'}</td>
                    <td class="num">
                      <div class="tr-row-actions">
                        <button type="button" class="tr-rv-btn" data-rv-sym="${esc(s.symbol)}" title="Open RV Peer Comparison in ChartPro">RV</button>
                        <button type="button" class="tr-mini-btn" data-sc-sym="${esc(s.symbol)}">Chain</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : '<div class="tr-empty-cell">No triggered leaders in this window.</div>'}
      `;
    } else if (kind === 'profiles') {
      const list = state.overview.profiledStocks || [];
      drawer.style.display = 'block';
      drawer.innerHTML = `
        <div class="tr-kpi-drawer-hdr">
          <div>
            <div class="tr-kpi-drawer-title">Indexed Product Profiles (${list.length})</div>
            <div class="tr-drill-sub">Companies with cached dossiers, concall audits, or EP briefs powering Finder keyword &amp; 2nd-order matches</div>
          </div>
          <div class="tr-kpi-drawer-actions">
            <button type="button" class="tr-warmup-btn" id="tr-drawer-warm-btn">${state.warmupStatus?.running ? 'Stop Warmup' : `Warm ${getWarmupLimitLabel(getWarmupTargetLimit())}`}</button>
            <button type="button" class="tr-kpi-drawer-close" id="tr-kpi-drawer-close" aria-label="Close">✕</button>
          </div>
        </div>
        ${list.length ? `
          <div class="tr-table-scroll tr-kpi-drawer-scroll">
            <table class="tr-table tr-table-compact">
              <thead>
                <tr>
                  <th>Stock</th>
                  <th>Sources</th>
                  <th>Products / Theme Snippet</th>
                  <th class="num">1M</th>
                  <th class="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${list.map(p => `
                  <tr>
                    <td>
                      <div class="tr-sym-cell">
                        <button type="button" class="tr-sym-link" data-chart-sym="${esc(p.symbol)}">${esc(p.symbol)}</button>
                        ${renderConfBadge(p.symbol)}
                      </div>
                      <div class="tr-sym-sub">${esc(p.industry)}</div>
                    </td>
                    <td>
                      <div class="tr-match-tags">${(p.sources || []).map(src => `<span class="tr-match-pill">${esc(src)}</span>`).join('')}</div>
                    </td>
                    <td class="tr-ind-cell" style="max-width:360px;">${esc(p.snippet || '—')}</td>
                    <td class="num ${pctClass(p.ret1m)}">${fmtPct(p.ret1m)}</td>
                    <td class="num">
                      <div class="tr-row-actions">
                        <button type="button" class="tr-rv-btn" data-rv-sym="${esc(p.symbol)}" title="Open RV Peer Comparison in ChartPro">RV</button>
                        <button type="button" class="tr-mini-btn" data-sc-sym="${esc(p.symbol)}">Chain</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : '<div class="tr-empty-cell">No rich company profiles cached yet. Click <strong>Warm Top 150</strong> to populate product &amp; segment profiles from active leaders.</div>'}
      `;
    }

    drawer.querySelector('#tr-kpi-drawer-close')?.addEventListener('click', closeKpiDrawer);
    drawer.querySelector('#tr-drawer-warm-btn')?.addEventListener('click', () => toggleProfileWarmup());
    const drawerQueue = kind === 'profiles'
      ? (state.overview.profiledStocks || []).map(p => p.symbol)
      : (state.overview.triggeredLeaders || []).map(s => s.symbol);
    drawer.querySelectorAll('[data-chart-sym]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-chart-sym'), drawerQueue));
    });
    drawer.querySelectorAll('[data-rv-sym]').forEach(btn => {
      btn.addEventListener('click', () => openRvForSymbol(btn.getAttribute('data-rv-sym')));
    });
    drawer.querySelectorAll('[data-sc-sym]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sym = btn.getAttribute('data-sc-sym');
        closeKpiDrawer();
        const inp = document.getElementById('tr-leader-input');
        if (inp) inp.value = sym;
        switchTab('finder');
        runSupplyChainMap(sym, false);
      });
    });
  }

  function handleKpiClick(kind) {
    if (state.alertsOpen) toggleAlertsDrawer(false);
    if (state.confOpen) toggleConfluenceDrawer(false);
    if (kind === 'thrusts') {
      closeKpiDrawer();
      state.lifecycleFilter = 'Thrusts';
      state.searchFilter = '';
      state.sortKey = 'heatDelta7d';
      state.sortDir = 'desc';
      const fInp = document.getElementById('tr-filter-search');
      if (fInp) fInp.value = '';
      document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(b =>
        b.classList.toggle('active', b.getAttribute('data-life') === 'Thrusts')
      );
      document.querySelectorAll('#tr-themes-table th[data-sort]').forEach(h =>
        h.classList.toggle('active-sort', h.getAttribute('data-sort') === 'heatDelta7d')
      );
      switchTab('subthemes');
      if (state.overview) {
        const filtered = getFilteredThemes();
        if (filtered.length) {
          state.selectedGroupId = filtered[0].id;
          renderDrilldown(filtered[0]);
        } else if (typeof window.showToast === 'function') {
          window.showToast('No sub-themes triggered a Breadth Thrust/Surge right now.', 'info');
        }
        renderThemesTable();
      }
      return;
    }
    if (kind === 'emerging') {
      closeKpiDrawer();
      state.lifecycleFilter = 'Emerging';
      state.searchFilter = '';
      state.sortKey = 'heatScore';
      state.sortDir = 'desc';
      const fInp = document.getElementById('tr-filter-search');
      if (fInp) fInp.value = '';
      document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(b =>
        b.classList.toggle('active', b.getAttribute('data-life') === 'Emerging')
      );
      document.querySelectorAll('#tr-themes-table th[data-sort]').forEach(h =>
        h.classList.toggle('active-sort', h.getAttribute('data-sort') === 'heatScore')
      );
      switchTab('subthemes');
      if (state.overview) {
        const filtered = getFilteredThemes();
        if (filtered.length) {
          state.selectedGroupId = filtered[0].id;
          renderDrilldown(filtered[0]);
        }
        renderThemesTable();
      }
      return;
    }
    if (kind === 'hot') {
      closeKpiDrawer();
      state.lifecycleFilter = 'all';
      state.searchFilter = '';
      state.sortKey = 'heatScore';
      state.sortDir = 'desc';
      const fInp = document.getElementById('tr-filter-search');
      if (fInp) fInp.value = '';
      document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(b =>
        b.classList.toggle('active', b.getAttribute('data-life') === 'all')
      );
      document.querySelectorAll('#tr-themes-table th[data-sort]').forEach(h =>
        h.classList.toggle('active-sort', h.getAttribute('data-sort') === 'heatScore')
      );
      switchTab('subthemes');
      if (state.overview) {
        const hotCount = state.overview.kpis?.hotThemes || 0;
        const top = state.overview.themes?.[0] || null;
        if (top) {
          state.selectedGroupId = top.id;
          renderDrilldown(top);
        }
        renderThemesTable();
        if (hotCount === 0 && typeof window.showToast === 'function') {
          window.showToast('No sub-themes currently score ≥60 — showing highest-ranked themes instead.', 'info');
        }
      }
      return;
    }
    if (kind === 'triggers' || kind === 'profiles') {
      if (state.activeKpiDrawer === kind) {
        closeKpiDrawer();
      } else {
        state.activeKpiDrawer = kind;
        setActiveKpiCard(kind);
        renderKpiDrawer(kind);
      }
    }
  }

  function renderWarmupUI(st) {
    state.warmupStatus = st || null;
    const btn = document.getElementById('tr-warm-profiles-btn');
    const drawerBtn = document.getElementById('tr-drawer-warm-btn');
    const statusEl = document.getElementById('tr-warmup-status');
    const running = Boolean(st && st.running);

    const totalQueued = running
      ? Math.max(
          st.processed || 0,
          (st.totalCandidates || 0) - (st.skipped || 0) + (st.processed || 0) - (st.succeeded || 0) - (st.failed || 0)
        )
      : 0;

    const targetLabel = getWarmupLimitLabel(running ? (st?.targetCount || getWarmupTargetLimit()) : getWarmupTargetLimit());
    [btn, drawerBtn].forEach(el => {
      if (!el) return;
      el.disabled = false;
      el.classList.toggle('is-running', running);
      if (el === btn) {
        el.innerHTML = running ? `<span>Stop Warmup (${st.processed || 0}/${Math.max(1, totalQueued)})</span>` : `<span>Warm ${esc(targetLabel)}</span>`;
      } else {
        el.textContent = running ? 'Stop Warmup' : `Warm ${targetLabel}`;
      }
    });

    if (statusEl) {
      statusEl.classList.toggle('is-running', running);
      if (running) {
        statusEl.textContent = `Warming ${st.processed || 0}/${totalQueued || st.targetCount} · +${st.succeeded || 0} saved${st.lastSymbol ? ` · ${st.lastSymbol}` : ''}`;
      } else if (st && st.finishedAt) {
        statusEl.textContent = `Last run: +${st.succeeded || 0} web-enriched · ${st.profiledTotal || 0} total · Auto Mon–Fri 17:15 IST`;
      } else {
        statusEl.textContent = `${st?.profiledTotal ? `${st.profiledTotal} web-enriched · ` : '0 web-enriched · '}Auto Mon–Fri 17:15 IST`;
      }
    }
  }

  function stopWarmupPolling() {
    if (state.warmupTimer) {
      clearTimeout(state.warmupTimer);
      state.warmupTimer = null;
    }
  }

  async function pollWarmupStatus(initial) {
    try {
      const res = await fetch('/api/theme-radar/warmup/status');
      const data = await res.json();
      if (!data || !data.success) return;
      const wasRunning = Boolean(state.warmupStatus && state.warmupStatus.running);
      const prevSucceeded = Number(state.warmupStatus?.succeeded || 0);
      renderWarmupUI(data);

      // Refresh overview KPIs when a new batch lands or the job completes
      if (!initial && ((data.succeeded || 0) >= prevSucceeded + 8 || (wasRunning && !data.running))) {
        loadOverview(true);
      }

      if (data.running) {
        stopWarmupPolling();
        state.warmupTimer = setTimeout(() => pollWarmupStatus(false), 2500);
      } else {
        stopWarmupPolling();
      }
    } catch {
      stopWarmupPolling();
    }
  }

  async function toggleProfileWarmup() {
    const btn = document.getElementById('tr-warm-profiles-btn');
    const drawerBtn = document.getElementById('tr-drawer-warm-btn');
    const isRunning = Boolean(state.warmupStatus && state.warmupStatus.running);
    [btn, drawerBtn].forEach(el => { if (el) el.disabled = true; });
    const limit = getWarmupTargetLimit();
    try {
      const url = isRunning ? '/api/theme-radar/warmup/stop' : '/api/theme-radar/warmup/start';
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isRunning ? {} : { limit, force: false })
      });
      const data = await res.json();
      if (data && data.success) {
        renderWarmupUI(data);
        if (typeof window.showToast === 'function') {
          if (isRunning) {
            window.showToast('Stopping Product Profile Warmup after current batch…', 'info');
          } else if (data.started) {
            window.showToast(`Warming product profiles for ${getWarmupLimitLabel(data.targetCount || limit)} stocks…`, 'info');
          } else {
            window.showToast(`All ${data.totalCandidates || limit} target liquid stocks already have fresh cached profiles.`, 'success');
          }
        }
        if (data.running) {
          stopWarmupPolling();
          state.warmupTimer = setTimeout(() => pollWarmupStatus(false), 2000);
        }
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast('Failed to update profile warmup job.', 'error');
      }
      [btn, drawerBtn].forEach(el => { if (el) el.disabled = false; });
    }
  }

  function bindControls() {
    document.querySelectorAll('#tr-kpi-strip [data-tr-kpi]').forEach(btn => {
      btn.addEventListener('click', () => handleKpiClick(btn.getAttribute('data-tr-kpi')));
    });
    document.querySelectorAll('#view-theme-radar [data-tr-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tr-tab')));
    });
    document.getElementById('tr-refresh-btn')?.addEventListener('click', () => loadOverview(true));

    document.getElementById('tr-filter-search')?.addEventListener('input', (e) => {
      state.searchFilter = e.target.value || '';
      renderThemesTable();
    });
    const syncAdvFilterBtn = () => {
      const btn = document.getElementById('tr-adv-filters-btn');
      if (!btn) return;
      const active = (state.capTier !== 'all' ? 1 : 0) + (state.minSize !== 3 ? 1 : 0) + (state.windowDays !== 30 ? 1 : 0);
      btn.classList.toggle('is-active', active > 0);
      btn.innerHTML = active > 0 ? `<span>Filters (${active}) ▾</span>` : '<span>Filters ▾</span>';
    };
    const advBtn = document.getElementById('tr-adv-filters-btn');
    const advPop = document.getElementById('tr-adv-filters-pop');
    advBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!advPop) return;
      const open = advPop.style.display === 'none';
      advPop.style.display = open ? 'flex' : 'none';
      advBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    advPop?.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => {
      if (advPop && advPop.style.display !== 'none') {
        advPop.style.display = 'none';
        advBtn?.setAttribute('aria-expanded', 'false');
      }
    });
    document.getElementById('tr-filter-cap')?.addEventListener('change', (e) => {
      state.capTier = e.target.value;
      syncAdvFilterBtn();
      loadOverview(false);
    });
    document.getElementById('tr-filter-size')?.addEventListener('change', (e) => {
      state.minSize = Number(e.target.value) || 3;
      syncAdvFilterBtn();
      loadOverview(false);
    });
    document.getElementById('tr-filter-days')?.addEventListener('change', (e) => {
      state.windowDays = Number(e.target.value) || 30;
      syncAdvFilterBtn();
      loadOverview(false);
    });
    syncAdvFilterBtn();

    document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.lifecycleFilter = btn.getAttribute('data-life') || 'all';
        document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(b => b.classList.toggle('active', b === btn));
        renderThemesTable();
      });
    });

    document.getElementById('tr-filter-clean-only')?.addEventListener('change', (e) => {
      state.cleanOnly = Boolean(e.target.checked);
      saveViewPrefs();
      renderThemesTable();
      const grp = (state.overview?.themes || []).find(t => t.id === state.selectedGroupId) || null;
      if (grp) renderDrilldown(grp);
    });
    document.getElementById('tr-reset-filters-btn')?.addEventListener('click', resetAllFilters);
    document.getElementById('tr-export-csv-btn')?.addEventListener('click', exportThemesCsv);

    // Keyboard power-user shortcuts on Sub-Theme Radar
    document.addEventListener('keydown', (e) => {
      const view = document.getElementById('view-theme-radar');
      if (!view || !view.classList.contains('active') || state.activeTab !== 'subthemes') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      const inField = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;
      if (e.key === 'Escape') {
        if (advPop && advPop.style.display !== 'none') {
          advPop.style.display = 'none';
          advBtn?.setAttribute('aria-expanded', 'false');
          return;
        }
        if (e.target?.id === 'tr-filter-search' && state.searchFilter) {
          state.searchFilter = '';
          e.target.value = '';
          renderThemesTable();
          e.target.blur();
          return;
        }
        if (inField) e.target.blur();
        return;
      }
      if (inField) return;
      if (e.key === '/') {
        e.preventDefault();
        document.getElementById('tr-filter-search')?.focus();
        return;
      }
      if (e.key === 'j' || e.key === 'ArrowDown' || e.key === 'k' || e.key === 'ArrowUp') {
        const list = getFilteredThemes();
        if (!list.length) return;
        e.preventDefault();
        const idx = list.findIndex(t => t.id === state.selectedGroupId);
        const delta = (e.key === 'j' || e.key === 'ArrowDown') ? 1 : -1;
        const nextIdx = idx === -1 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
        if (list[nextIdx]) selectThemeRow(list[nextIdx].id);
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        loadOverview(true);
        showTrToast('Refreshing Theme Radar…', 'info');
        return;
      }
      if (e.key === 'b' || e.key === 'B') {
        const grp = (state.overview?.themes || []).find(t => t.id === state.selectedGroupId);
        if (grp) openThemeBriefModal({ type: 'subtheme', id: grp.id, label: grp.name });
      }
    });

    // Headline story cards
    document.querySelectorAll('#tr-story-strip [data-story-key]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-story-key');
        if (key === 'stage2Count') {
          state.sortKey = 'activeBreadth';
          state.sortDir = 'desc';
          state.quickSort = 'return';
          state.groupMode = 'all';
          document.querySelectorAll('#tr-group-pills [data-group]').forEach(b => b.classList.toggle('active', b.getAttribute('data-group') === 'all'));
          syncSortHeaderIndicators();
          renderThemesTable();
          return;
        }
        const gid = state.storyRefs?.[key];
        if (gid) selectThemeRow(gid);
      });
    });

    // Horizon switcher: Today | 1W | 1M | 3M | 6M
    document.querySelectorAll('#tr-horizon-pills [data-horizon]').forEach(btn => {
      btn.addEventListener('click', () => {
        const h = btn.getAttribute('data-horizon') || '1m';
        state.horizon = h;
        saveViewPrefs();
        document.querySelectorAll('#tr-horizon-pills [data-horizon]').forEach(b => b.classList.toggle('active', b === btn));
        renderStoryStrip(state.overview?.themes || [], state.overview?.universeBench || null);
        renderThemesTable();
      });
    });

    // Quick sort: By heat | By return | By RS
    document.querySelectorAll('#tr-quicksort-pills [data-qsort]').forEach(btn => {
      btn.addEventListener('click', () => {
        const qs = btn.getAttribute('data-qsort') || 'heat';
        state.quickSort = qs;
        state.sortDir = 'desc';
        state.sortKey = qs === 'return' ? 'horizonRet' : qs === 'rs' ? 'rsPctRank' : 'heatScore';
        saveViewPrefs();
        document.querySelectorAll('#tr-quicksort-pills [data-qsort]').forEach(b => b.classList.toggle('active', b === btn));
        syncSortHeaderIndicators();
        renderThemesTable();
      });
    });

    // Group toggle: All | By group
    document.querySelectorAll('#tr-group-pills [data-group]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.groupMode = btn.getAttribute('data-group') || 'all';
        saveViewPrefs();
        document.querySelectorAll('#tr-group-pills [data-group]').forEach(b => b.classList.toggle('active', b === btn));
        renderThemesTable();
      });
    });

    // Breadth toggle: Above 21 EMA | Above 50 DMA
    document.querySelectorAll('#tr-breadth-pills [data-bmode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.breadthMode = btn.getAttribute('data-bmode') || '50';
        saveViewPrefs();
        document.querySelectorAll('#tr-breadth-pills [data-bmode]').forEach(b => b.classList.toggle('active', b === btn));
        renderStoryStrip(state.overview?.themes || [], state.overview?.universeBench || null);
        renderThemesTable();
      });
    });

    document.querySelectorAll('#tr-themes-table th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort');
        if (state.sortKey === key) state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
        else { state.sortKey = key; state.sortDir = key === 'name' ? 'asc' : 'desc'; }
        state.quickSort = key === 'horizonRet' ? 'return' : key === 'rsPctRank' ? 'rs' : key === 'heatScore' ? 'heat' : '';
        document.querySelectorAll('#tr-quicksort-pills [data-qsort]').forEach(b => b.classList.toggle('active', b.getAttribute('data-qsort') === state.quickSort));
        syncSortHeaderIndicators();
        renderThemesTable();
      });
    });

    document.getElementById('tr-product-search-btn')?.addEventListener('click', () => {
      runProductSearch(document.getElementById('tr-product-query')?.value || '');
    });
    document.getElementById('tr-expand-query-btn')?.addEventListener('click', () => {
      runExpandQuery(false);
    });
    document.getElementById('tr-product-query')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runProductSearch(e.target.value);
    });
    document.getElementById('tr-product-exclude')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runProductSearch(document.getElementById('tr-product-query')?.value || '', { preserveExpansion: true });
    });
    document.getElementById('tr-smart-filter-toggle')?.addEventListener('change', (e) => {
      state.finderSmartFilter = Boolean(e.target.checked);
      const q = document.getElementById('tr-product-query')?.value || '';
      if (q.trim()) runProductSearch(q, { smart: state.finderSmartFilter, preserveExpansion: true });
    });
    document.getElementById('tr-save-theme-btn')?.addEventListener('click', () => {
      const q = document.getElementById('tr-product-query')?.value || '';
      const excl = document.getElementById('tr-product-exclude')?.value || '';
      openSaveThemeBar('', q, excl, 'search');
    });
    document.getElementById('tr-save-theme-confirm')?.addEventListener('click', confirmSaveCustomTheme);
    document.getElementById('tr-save-theme-cancel')?.addEventListener('click', closeSaveThemeBar);
    document.getElementById('tr-save-theme-name')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') confirmSaveCustomTheme();
      else if (e.key === 'Escape') closeSaveThemeBar();
    });
    document.querySelectorAll('#tr-quick-chips [data-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        const q = btn.getAttribute('data-q');
        const inp = document.getElementById('tr-product-query');
        const exclInp = document.getElementById('tr-product-exclude');
        if (inp) inp.value = q;
        if (exclInp) exclInp.value = '';
        state.finderExclude = '';
        clearExpandPanel();
        runProductSearch(q, { exclude: '' });
      });
    });

    document.getElementById('tr-supply-chain-btn')?.addEventListener('click', () => {
      runSupplyChainMap(document.getElementById('tr-leader-input')?.value || '', false);
    });
    document.getElementById('tr-leader-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runSupplyChainMap(e.target.value, false);
    });
    document.getElementById('tr-warmup-limit')?.addEventListener('change', () => {
      renderWarmupUI(state.warmupStatus);
    });
    document.getElementById('tr-warm-profiles-btn')?.addEventListener('click', () => toggleProfileWarmup());
    document.getElementById('tr-alerts-btn')?.addEventListener('click', () => toggleAlertsDrawer());
    document.getElementById('tr-alerts-close-btn')?.addEventListener('click', () => toggleAlertsDrawer(false));
    document.getElementById('tr-alert-cond')?.addEventListener('change', syncAlertThresholdVisibility);
    document.getElementById('tr-alert-add-btn')?.addEventListener('click', () => {
      const themeId = document.getElementById('tr-alert-scope')?.value || '*';
      const cond = document.getElementById('tr-alert-cond')?.value || 'THEME_HEAT_ABOVE';
      const thresh = Number(document.getElementById('tr-alert-thresh')?.value || 60);
      createAlertRule(themeId, cond, thresh);
    });
    document.getElementById('tr-alert-eval-btn')?.addEventListener('click', () => evaluateAlertsNow());

    // Shared Watchlist Quick-Save modal bindings
    document.getElementById('tr-wl-close-btn')?.addEventListener('click', closeWatchlistModal);
    document.getElementById('tr-wl-cancel-btn')?.addEventListener('click', closeWatchlistModal);
    document.getElementById('tr-wl-save-btn')?.addEventListener('click', submitWatchlistSave);
    document.getElementById('tr-wl-select')?.addEventListener('change', (e) => {
      const newWrap = document.getElementById('tr-wl-new-wrap');
      const newName = document.getElementById('tr-wl-new-name');
      const isNew = e.target.value === '__new__';
      if (newWrap) newWrap.style.display = isNew ? 'flex' : 'none';
      if (isNew && newName && !newName.value) newName.value = 'Theme Radar';
    });
    document.getElementById('tr-wl-open-link')?.addEventListener('click', () => {
      closeWatchlistModal();
      if (typeof window.switchWorkspace === 'function') window.switchWorkspace('watchlist');
    });
    document.getElementById('tr-wl-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeWatchlistModal();
    });
    document.getElementById('tr-wl-section-name')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitWatchlistSave();
      else if (e.key === 'Escape') closeWatchlistModal();
    });

    document.getElementById('tr-conf-btn')?.addEventListener('click', () => toggleConfluenceDrawer());
    document.getElementById('tr-conf-close-btn')?.addEventListener('click', () => toggleConfluenceDrawer(false));
    document.getElementById('tr-conf-refresh-btn')?.addEventListener('click', () => loadThemeConfluence(true));
    document.getElementById('tr-conf-wl-btn')?.addEventListener('click', () => {
      const picks = getFilteredConfluenceEntries();
      const lblMap = { all: 'Confluence 2+', triple: 'Confluence 3+', tight: 'Confluence TIGHT', early_flip: 'Confluence Early Flip', cross: 'Confluence X-Sector' };
      const sec = lblMap[state.confFilter] || 'Confluence 2+';
      openWatchlistModal(sec, picks.map(e => e.symbol), `Save ${picks.length} multi-engine confluence setup${picks.length === 1 ? '' : 's'}.`);
    });
    document.querySelectorAll('#tr-conf-filters [data-conf-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.confFilter = btn.getAttribute('data-conf-filter') || 'all';
        document.querySelectorAll('#tr-conf-filters [data-conf-filter]').forEach(b => b.classList.toggle('active', b === btn));
        renderConfluenceDrawer();
      });
    });

    // Shared Theme Brief modal bindings
    document.getElementById('tr-brief-close-btn')?.addEventListener('click', closeThemeBriefModal);
    document.getElementById('tr-brief-cancel-btn')?.addEventListener('click', closeThemeBriefModal);
    document.getElementById('tr-brief-copy-btn')?.addEventListener('click', copyThemeBriefSummary);
    document.getElementById('tr-brief-pdf-btn')?.addEventListener('click', downloadThemeBriefPdf);
    document.getElementById('tr-brief-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeThemeBriefModal();
    });

    pollWarmupStatus(true);
    loadCustomThemes();
    loadThemeAlerts();
    loadThemeConfluence(false);
    syncAlertThresholdVisibility();

    // Tape Clusters controls
    document.getElementById('tr-cl-window')?.addEventListener('change', (e) => {
      state.clWindow = e.target.value;
      loadPriceClusters(false);
    });
    document.getElementById('tr-cl-pool')?.addEventListener('change', (e) => {
      state.clPool = Number(e.target.value) || 120;
      loadPriceClusters(false);
    });
    document.getElementById('tr-cl-threshold')?.addEventListener('change', (e) => {
      state.clThreshold = Number(e.target.value) || 0.46;
      loadPriceClusters(false);
    });
    document.getElementById('tr-cl-cross-only')?.addEventListener('change', (e) => {
      state.clCrossOnly = Boolean(e.target.checked);
      renderClusterList();
    });
    document.getElementById('tr-cl-recompute-btn')?.addEventListener('click', () => loadPriceClusters(true));

    // Phrase Spikes controls
    document.getElementById('tr-sp-search')?.addEventListener('input', (e) => {
      state.spSearch = e.target.value || '';
      renderPhraseSpikesTable();
    });
    document.getElementById('tr-sp-days')?.addEventListener('change', (e) => {
      state.spDays = Number(e.target.value) === 60 ? 60 : 30;
      loadPhraseSpikes(false);
    });
    document.getElementById('tr-sp-category')?.addEventListener('change', (e) => {
      state.spCategory = e.target.value || 'all';
      renderPhraseSpikesTable();
    });
    document.querySelectorAll('#tr-sp-verdict-pills [data-sp-verdict]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.spVerdict = btn.getAttribute('data-sp-verdict') || 'all';
        document.querySelectorAll('#tr-sp-verdict-pills [data-sp-verdict]').forEach(b => b.classList.toggle('active', b === btn));
        renderPhraseSpikesTable();
      });
    });
    document.querySelectorAll('#tr-sp-table th[data-sp-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sp-sort');
        if (state.spSortKey === key) state.spSortDir = state.spSortDir === 'desc' ? 'asc' : 'desc';
        else { state.spSortKey = key; state.spSortDir = key === 'label' ? 'asc' : 'desc'; }
        document.querySelectorAll('#tr-sp-table th[data-sp-sort]').forEach(h => h.classList.toggle('active-sort', h === th));
        renderPhraseSpikesTable();
      });
    });
    document.getElementById('tr-sp-refresh-btn')?.addEventListener('click', () => loadPhraseSpikes(true));

    // Sub-Theme RRG & Breadth-Flip controls
    document.getElementById('tr-rrg-search')?.addEventListener('input', (e) => {
      state.rrgSearch = e.target.value || '';
      renderSubThemeRrg();
    });
    document.getElementById('tr-rrg-bench')?.addEventListener('change', (e) => {
      state.rrgBench = e.target.value === 'parent_sector' ? 'parent_sector' : 'market';
      loadSubThemeRrg(false);
    });
    document.getElementById('tr-rrg-weeks')?.addEventListener('change', (e) => {
      state.rrgWeeks = Number(e.target.value) || 8;
      loadSubThemeRrg(false);
    });
    document.getElementById('tr-rrg-lookback')?.addEventListener('change', (e) => {
      state.rrgLookback = Number(e.target.value) || 20;
      loadSubThemeRrg(false);
    });
    document.querySelectorAll('#tr-rrg-pills [data-rrg-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.rrgFilter = btn.getAttribute('data-rrg-filter') || 'all';
        document.querySelectorAll('#tr-rrg-pills [data-rrg-filter]').forEach(b => b.classList.toggle('active', b === btn));
        renderSubThemeRrg();
      });
    });
    document.querySelectorAll('#tr-rrg-table th[data-rrg-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-rrg-sort');
        if (state.rrgSortKey === key) state.rrgSortDir = state.rrgSortDir === 'desc' ? 'asc' : 'desc';
        else { state.rrgSortKey = key; state.rrgSortDir = key === 'name' ? 'asc' : 'desc'; }
        document.querySelectorAll('#tr-rrg-table th[data-rrg-sort]').forEach(h => h.classList.toggle('active-sort', h === th));
        renderSubThemeRrg();
      });
    });
    document.getElementById('tr-rrg-refresh-btn')?.addEventListener('click', () => loadSubThemeRrg(true));
  }

  async function loadPriceClusters(force) {
    const seq = ++state.clSeq;
    state.clLoading = true;
    const meta = document.getElementById('tr-cl-meta');
    const listEl = document.getElementById('tr-cl-list');
    if (meta) meta.textContent = `Computing ${state.clWindow.toUpperCase()} return correlation matrix across top ${state.clPool} leaders…`;
    if (!state.clData && listEl) {
      listEl.innerHTML = '<div class="tr-empty-box">Loading DailyBar return series &amp; clustering co-moving leaders…</div>';
    }
    try {
      const qs = new URLSearchParams({
        window: state.clWindow,
        pool: String(state.clPool),
        threshold: String(state.clThreshold),
      });
      if (force) qs.set('force', '1');
      const res = await fetch(`/api/theme-radar/clusters?${qs.toString()}`);
      const json = await res.json();
      if (seq !== state.clSeq) return;
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.clData = json;
      const k = json.kpis || {};
      if (meta) {
        meta.textContent = `${k.analyzedWithBars || 0}/${k.leaderPoolCount || 0} leaders · ${k.clusterCount || 0} clusters (${k.crossSectorClusters || 0} cross-sector) · ${k.tradingDatesLoaded || 0} trading days${json.cacheHit ? ' · cached' : ''}`;
      }
      renderClusterList();
    } catch (err) {
      if (seq !== state.clSeq) return;
      if (meta) meta.textContent = `Cluster error: ${err?.message || err}`;
      if (listEl) listEl.innerHTML = `<div class="tr-empty-box tr-neg">${esc(err?.message || 'Failed to load clusters')}</div>`;
    } finally {
      if (seq === state.clSeq) state.clLoading = false;
    }
  }

  function renderClusterList() {
    const listEl = document.getElementById('tr-cl-list');
    if (!listEl) return;
    const all = state.clData?.clusters || [];
    const rows = state.clCrossOnly ? all.filter(c => c.isCrossSector) : all;
    if (!rows.length) {
      listEl.innerHTML = '<div class="tr-empty-box">No clusters found at this correlation threshold. Try lowering <strong>Min Corr</strong> to 0.38 or turning off Cross-Sector Only.</div>';
      renderClusterDetail(null);
      return;
    }
    if (!state.clSelectedId || !rows.some(r => r.id === state.clSelectedId)) {
      state.clSelectedId = rows[0].id;
    }

    listEl.innerHTML = rows.map(c => {
      const sel = c.id === state.clSelectedId ? 'is-selected' : '';
      const pctBar = Math.max(0, Math.min(100, Math.round(c.avgCorr * 100)));
      const aiTitle = c.aiCluster?.theme_label
        ? `<div class="tr-ai-label-sub">★ ${esc(c.aiCluster.theme_label)}</div>`
        : '';
      const syms = c.members.slice(0, 6).map(m =>
        `<span class="tr-cl-sym-chip">${esc(m.symbol)}${m.triggers.length ? ` <em>${esc(m.triggers[0])}</em>` : ''}</span>`
      ).join('');
      return `
        <div class="tr-cl-card ${sel}" data-cl-id="${esc(c.id)}">
          <div class="tr-cl-card-hdr">
            <div>
              <div class="tr-cl-card-title">Cluster #${esc(c.id.replace('cluster-', ''))} · ${c.size} Stocks</div>
              <div class="tr-grp-meta">${c.uniqueSectors} sector${c.uniqueSectors > 1 ? 's' : ''} · ${c.uniqueIndustries} industr${c.uniqueIndustries > 1 ? 'ies' : 'y'} · ${esc(c.sectors.slice(0, 3).join(', '))}</div>
              ${aiTitle}
            </div>
            <div class="tr-cl-badges">
              ${c.isCrossSector ? '<span class="tr-life-tag is-emerging">Cross-Sector</span>' : '<span class="tr-life-tag is-accelerating">Sector</span>'}
              <div class="tr-heat-cell">
                <span class="tr-heat-num" style="color:${heatColor(pctBar)}">r=${c.avgCorr.toFixed(2)}</span>
                <div class="tr-heat-bar"><div style="width:${pctBar}%; background:${heatColor(pctBar)}"></div></div>
              </div>
            </div>
          </div>
          <div class="tr-cl-chips">${syms}${c.members.length > 6 ? `<span class="tr-muted" style="font-size:0.65rem;">+${c.members.length - 6} more</span>` : ''}</div>
          <div class="tr-cl-stats">
            <span>20D: <strong>${c.avgCorr20 != null ? c.avgCorr20.toFixed(2) : '—'}</strong></span>
            <span>60D: <strong>${c.avgCorr60 != null ? c.avgCorr60.toFixed(2) : '—'}</strong></span>
            <span>1M Med: <strong class="${pctClass(c.medianRet1m)}">${fmtPct(c.medianRet1m)}</strong></span>
            <span>Triggers: <strong>${c.triggerCount}</strong></span>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.tr-cl-card').forEach(el => {
      el.addEventListener('click', () => {
        state.clSelectedId = el.getAttribute('data-cl-id');
        listEl.querySelectorAll('.tr-cl-card').forEach(x => x.classList.toggle('is-selected', x === el));
        const grp = rows.find(r => r.id === state.clSelectedId) || null;
        renderClusterDetail(grp);
      });
    });

    const selected = rows.find(r => r.id === state.clSelectedId) || rows[0];
    renderClusterDetail(selected);
  }

  function renderClusterAiBox(c) {
    const busy = state.clAiLoadingId === c.id;
    const ai = c.aiCluster;
    if (!ai) {
      return `
        <div class="tr-ai-box">
          <div class="tr-ai-box-hdr">
            <span>What connects these co-moving stocks?</span>
            <button type="button" class="tr-ai-btn" id="tr-cl-decode-btn" ${busy ? 'disabled' : ''}>${busy ? 'Decoding…' : 'Decode Theme (AI)'}</button>
          </div>
          <div class="tr-ai-hint">Sends these companies’ sectors, products &amp; concall drivers to Nemotron/Gemini to uncover the hidden theme (cached 7 days).</div>
        </div>
      `;
    }
    const kwHtml = (ai.value_chain_keywords || []).map(kw =>
      `<button type="button" class="tr-kw-chip" data-kw="${esc(kw)}">${esc(kw)}</button>`
    ).join('');
    return `
      <div class="tr-ai-box is-populated">
        <div class="tr-ai-box-hdr">
          <div>
            <div class="tr-ai-theme-title">${esc(ai.theme_label)} <span class="tr-life-tag ${ai.confidence === 'High' ? 'is-emerging' : (ai.confidence === 'Low' ? 'is-cooling' : 'is-accelerating')}">${esc(ai.confidence)}</span></div>
            <div class="tr-ai-meta">Cached 7d · ${esc(shortModel(ai.model_used))}</div>
          </div>
          <button type="button" class="tr-ai-btn is-subtle" id="tr-cl-decode-refresh-btn" ${busy ? 'disabled' : ''}>${busy ? 'Refreshing…' : 'Refresh'}</button>
        </div>
        <div class="tr-ai-indirect"><strong>Shared Driver:</strong> ${esc(ai.shared_driver)}</div>
        <p class="tr-ai-thesis">${esc(ai.linkage_explanation)}</p>
        ${ai.cross_sector_insight ? `<div class="tr-ai-hint"><strong>Cross-Sector Note:</strong> ${esc(ai.cross_sector_insight)}</div>` : ''}
        ${kwHtml ? `<div class="tr-kw-row"><span class="tr-kw-lbl">Find 2nd-order:</span>${kwHtml}</div>` : ''}
      </div>
    `;
  }

  function renderClusterDetail(c) {
    const card = document.getElementById('tr-cl-detail');
    if (!card) return;
    if (!c) {
      card.innerHTML = '<div class="tr-drill-empty">Select a cluster to view strongest co-moving pairs, member profiles, and decode the shared theme with AI.</div>';
      return;
    }

    const pairsHtml = (c.topPairs || []).map(p =>
      `<span class="tr-pair-chip ${p.crossSector ? 'is-cross' : ''}">${esc(p.a)} ↔ ${esc(p.b)} <strong>${p.corr.toFixed(2)}</strong></span>`
    ).join('');

    const rowsHtml = (c.members || []).map(m => `
      <tr>
        <td>
          <div class="tr-sym-cell">
            <button type="button" class="tr-sym-link" data-chart-sym="${esc(m.symbol)}">${esc(m.symbol)}</button>
            <button type="button" class="tr-rv-btn" data-rv-sym="${esc(m.symbol)}" title="Open RV Peer Comparison in ChartPro">RV</button>
            ${renderConfBadge(m.symbol)}
            ${m.triggers.map(t => `<span class="tr-trig tr-trig-${t.toLowerCase() === 'ep' ? 'ep' : (t.toLowerCase() === 'myb' ? 'myb' : 'bs')}">${esc(t)}</span>`).join('')}
          </div>
          <div class="tr-sym-sub">${esc(m.productsSnippet || m.industry)}</div>
        </td>
        <td class="tr-ind-cell">${esc(m.sector)}</td>
        <td class="num">${m.avgCorrToCluster.toFixed(2)}</td>
        <td class="num ${pctClass(m.ret1m)}">${fmtPct(m.ret1m)}</td>
        <td class="num">${m.rvol.toFixed(1)}x</td>
      </tr>
    `).join('');

    card.innerHTML = `
      <div class="tr-drill-hdr">
        <div>
          <h3 class="tr-drill-title">Cluster #${esc(c.id.replace('cluster-', ''))} · ${c.size} Co-Movers</h3>
          <div class="tr-drill-sub">Avg r=${c.avgCorr.toFixed(2)} (excess r=${c.avgExcessCorr.toFixed(2)}) · 20D ${c.avgCorr20 != null ? c.avgCorr20.toFixed(2) : '—'} · 60D ${c.avgCorr60 != null ? c.avgCorr60.toFixed(2) : '—'}</div>
        </div>
        <div class="tr-kpi-drawer-actions">
          <button type="button" class="tr-exec-btn is-brief" id="tr-cl-brief-btn" title="Export PDF / summary brief for this cluster">Brief</button>
          <button type="button" class="tr-exec-btn" id="tr-cl-wl-btn" title="Save this cluster to a watchlist section">+ Watchlist</button>
          <button type="button" class="tr-save-theme-btn" id="tr-cl-save-theme-btn" title="Save this cluster as a reusable Finder theme chip">+ Save Theme</button>
          ${c.isCrossSector ? '<span class="tr-life-tag is-emerging">Cross-Sector</span>' : '<span class="tr-life-tag is-accelerating">Sector</span>'}
        </div>
      </div>
      ${renderClusterAiBox(c)}
      ${pairsHtml ? `<div class="tr-pair-row"><span class="tr-kw-lbl">Tightest pairs:</span>${pairsHtml}</div>` : ''}
      <div class="tr-drill-table-wrap">
        <table class="tr-table tr-table-compact">
          <thead>
            <tr>
              <th>Stock / Exposure</th>
              <th>Sector</th>
              <th class="num">Avg r</th>
              <th class="num">1M</th>
              <th class="num">RVOL</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;

    card.querySelector('#tr-cl-brief-btn')?.addEventListener('click', () => {
      const label = c.aiCluster?.theme_label || `Cluster #${c.id.replace('cluster-', '')}`;
      openThemeBriefModal({ type: 'cluster', id: c.id, label });
    });
    card.querySelector('#tr-cl-wl-btn')?.addEventListener('click', () => {
      const syms = (c.members || []).map(m => m.symbol);
      const label = c.aiCluster?.theme_label || `Cluster ${c.id.replace('cluster-', '')}`;
      openWatchlistModal(label, syms, `Save ${syms.length} co-moving stocks from ${label}.`);
    });
    card.querySelector('#tr-cl-save-theme-btn')?.addEventListener('click', () => {
      const kws = (c.aiCluster?.value_chain_keywords || []).slice(0, 5);
      const fallbackTerms = Array.from(new Set((c.members || []).map(m => String(m.industry || '').split(/[:/]/)[0].trim()).filter(Boolean))).slice(0, 3);
      const query = kws.length ? kws.join(', ') : fallbackTerms.join(', ');
      const label = c.aiCluster?.theme_label || `Cluster ${c.id.replace('cluster-', '')}`;
      switchTab('finder');
      openSaveThemeBar(label, query, '', 'cluster');
    });
    card.querySelector('#tr-cl-decode-btn')?.addEventListener('click', () => requestClusterAiDecode(c, false));
    card.querySelector('#tr-cl-decode-refresh-btn')?.addEventListener('click', () => requestClusterAiDecode(c, true));
    card.querySelectorAll('[data-kw]').forEach(btn => {
      btn.addEventListener('click', () => jumpToProductSearch(btn.getAttribute('data-kw')));
    });
    const clQueue = (c.members || []).map(m => m.symbol);
    card.querySelectorAll('[data-chart-sym]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-chart-sym'), clQueue));
    });
    card.querySelectorAll('[data-rv-sym]').forEach(btn => {
      btn.addEventListener('click', () => openRvForSymbol(btn.getAttribute('data-rv-sym')));
    });
  }

  async function requestClusterAiDecode(c, force) {
    if (!c || state.clAiLoadingId) return;
    state.clAiLoadingId = c.id;
    renderClusterDetail(c);
    try {
      const res = await fetch('/api/theme-radar/clusters/ai-decode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signature: c.signature,
          avgCorr: c.avgCorr,
          avgCorr20: c.avgCorr20,
          avgCorr60: c.avgCorr60,
          isCrossSector: c.isCrossSector,
          members: c.members,
          force: Boolean(force),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success || !json?.aiCluster) throw new Error(json?.error || `HTTP ${res.status}`);
      c.aiCluster = json.aiCluster;
      state.clAiLoadingId = null;
      renderClusterList();
    } catch (err) {
      state.clAiLoadingId = null;
      renderClusterDetail(c);
      if (typeof window.showToast === 'function') window.showToast(`Cluster AI failed: ${err?.message || err}`, 'error');
    }
  }

  function verdictClass(v) {
    if (v === 'Confirmed Theme') return 'is-confirmed';
    if (v === 'Early Watch') return 'is-early';
    if (v === 'Hype / Fade') return 'is-hype';
    return 'is-quiet';
  }

  function srcBadgeClass(s) {
    if (s === 'Filing') return 'is-filing';
    if (s === 'News') return 'is-news';
    if (s === 'Concall') return 'is-concall';
    return 'is-ep';
  }

  async function loadPhraseSpikes(force) {
    const seq = ++state.spSeq;
    state.spLoading = true;
    const meta = document.getElementById('tr-sp-meta');
    const tbody = document.getElementById('tr-sp-tbody');
    if (meta) meta.textContent = `Scanning filings, Newsdesk & audits (${state.spDays}d vs prior 6m)…`;
    if (!state.spData && tbody) {
      tbody.innerHTML = '<tr><td colspan="7" class="tr-empty-cell">Scanning narrative sources &amp; cross-checking 1M returns…</td></tr>';
    }
    try {
      const qs = new URLSearchParams({ days: String(state.spDays) });
      if (force) qs.set('force', '1');
      const res = await fetch(`/api/theme-radar/phrase-spikes?${qs.toString()}`);
      const json = await res.json();
      if (seq !== state.spSeq) return;
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.spData = json;
      const catSel = document.getElementById('tr-sp-category');
      if (catSel && Array.isArray(json.categories)) {
        const prev = state.spCategory;
        catSel.innerHTML = '<option value="all">All Categories</option>' +
          json.categories.map(c => `<option value="${esc(c)}"${c === prev ? ' selected' : ''}>${esc(c)}</option>`).join('');
      }
      const k = json.kpis || {};
      if (meta) {
        meta.textContent = `${k.confirmedThemes || 0} confirmed · ${k.earlyWatchCount || 0} early · ${k.hypeFadeCount || 0} hype · ${(k.filingsScanned || 0).toLocaleString()} filings · ${(k.newsArticlesScanned || 0).toLocaleString()} news · ${k.auditsScanned || 0} audits`;
      }
      renderPhraseSpikesTable();
    } catch (err) {
      if (seq !== state.spSeq) return;
      if (meta) meta.textContent = `Phrase scan error: ${err?.message || err}`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="7" class="tr-empty-cell">Failed to load phrase spikes: ${esc(err?.message || err)}</td></tr>`;
    } finally {
      if (seq === state.spSeq) state.spLoading = false;
    }
  }

  function getFilteredSpikes() {
    const all = state.spData?.spikes || [];
    const q = state.spSearch.trim().toLowerCase();
    const filtered = all.filter(s => {
      if (state.spCategory !== 'all' && s.category !== state.spCategory) return false;
      if (state.spVerdict !== 'all' && s.verdict !== state.spVerdict) return false;
      if (q) {
        const hay = `${s.label} ${s.category} ${(s.topStocks || []).map(x => x.symbol).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const k = state.spSortKey;
    const dir = state.spSortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      if (k === 'label') return a.label.localeCompare(b.label) * dir;
      const av = a[k] ?? -9999;
      const bv = b[k] ?? -9999;
      return (Number(av) - Number(bv)) * dir;
    });
  }

  function renderPhraseSpikesTable() {
    const tbody = document.getElementById('tr-sp-tbody');
    if (!tbody) return;
    const rows = getFilteredSpikes();
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="tr-empty-cell">No catalyst phrases match the current filters.</td></tr>';
      renderPhraseSpikeDetail(null);
      return;
    }
    if (!state.spSelectedId || !rows.some(r => r.id === state.spSelectedId)) {
      state.spSelectedId = rows[0].id;
    }

    tbody.innerHTML = rows.map(s => {
      const sel = s.id === state.spSelectedId ? 'is-selected' : '';
      const ratioStr = s.spikeRatio != null ? `${s.spikeRatio.toFixed(2)}×` : '—';
      const ratioCls = s.spikeRatio != null && s.spikeRatio >= 2 ? 'tr-sp-ratio-hi' : (s.spikeRatio != null && s.spikeRatio >= 1.25 ? 'tr-sp-ratio-md' : 'tr-muted');
      const aiMark = s.aiBrief ? ` <span class="tr-ai-dot" title="AI brief cached">✦</span>` : '';
      return `
        <tr class="${sel}" data-sp-id="${esc(s.id)}">
          <td>
            <div class="tr-grp-name">${esc(s.label)}${aiMark}</div>
            <div class="tr-grp-meta">${esc(s.category)}</div>
          </td>
          <td><span class="tr-verdict-tag ${verdictClass(s.verdict)}">${esc(s.verdict)}</span></td>
          <td class="num">
            <div class="tr-heat-cell">
              <span class="tr-heat-num" style="color:${heatColor(s.velocityScore)}">${s.velocityScore}</span>
              <div class="tr-heat-bar"><div style="width:${s.velocityScore}%; background:${heatColor(s.velocityScore)}"></div></div>
            </div>
          </td>
          <td class="num ${ratioCls}">${ratioStr}</td>
          <td class="num">
            <strong>${s.totalRecentCos}</strong>
            <div class="tr-sp-subcounts">${s.recentFilingCos}F · ${s.recentNewsCos}N · ${s.recentAuditCos}A</div>
          </td>
          <td class="num ${pctClass(s.avgRet1m)}">${fmtPct(s.avgRet1m)}</td>
          <td class="num">${s.pctAbove50Dma != null ? `${s.pctAbove50Dma}%` : '—'}</td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr[data-sp-id]').forEach(tr => {
      tr.addEventListener('click', () => {
        state.spSelectedId = tr.getAttribute('data-sp-id');
        tbody.querySelectorAll('tr[data-sp-id]').forEach(r => r.classList.toggle('is-selected', r === tr));
        const grp = rows.find(x => x.id === state.spSelectedId) || null;
        renderPhraseSpikeDetail(grp);
      });
    });

    const selected = rows.find(x => x.id === state.spSelectedId) || rows[0];
    renderPhraseSpikeDetail(selected);
  }

  function renderPhraseAiBox(s) {
    const busy = state.spAiLoadingId === s.id;
    const ai = s.aiBrief;
    if (!ai) {
      return `
        <div class="tr-ai-box">
          <div class="tr-ai-box-hdr">
            <span>Real institutional theme or headline noise?</span>
            <button type="button" class="tr-ai-btn" id="tr-sp-ai-btn" ${busy ? 'disabled' : ''}>${busy ? 'Analyzing…' : 'AI Brief'}</button>
          </div>
          <div class="tr-ai-hint">Synthesizes recent filings, news &amp; price action via Nemotron/Gemini (cached 7 days).</div>
        </div>
      `;
    }
    const cls = ai.is_real_theme === 'Real Theme' ? 'is-confirmed' : (ai.is_real_theme === 'Early Catalyst' ? 'is-early' : (ai.is_real_theme === 'Narrative Hype' ? 'is-hype' : 'is-quiet'));
    const kwHtml = (ai.related_keywords || []).map(kw =>
      `<button type="button" class="tr-kw-chip" data-sp-kw="${esc(kw)}">${esc(kw)}</button>`
    ).join('');
    return `
      <div class="tr-ai-box is-populated">
        <div class="tr-ai-box-hdr">
          <div>
            <div class="tr-ai-theme-title">${esc(ai.verdict_headline)} <span class="tr-verdict-tag ${cls}">${esc(ai.is_real_theme)}</span></div>
            <div class="tr-ai-meta">Cached 7d · ${esc(shortModel(ai.model_used))}</div>
          </div>
          <button type="button" class="tr-ai-btn is-subtle" id="tr-sp-ai-refresh-btn" ${busy ? 'disabled' : ''}>${busy ? 'Refreshing…' : 'Refresh'}</button>
        </div>
        <p class="tr-ai-thesis">${esc(ai.why_now)}</p>
        ${ai.risk_to_watch ? `<div class="tr-ai-hint"><strong>Watch out:</strong> ${esc(ai.risk_to_watch)}</div>` : ''}
        ${kwHtml ? `<div class="tr-kw-row"><span class="tr-kw-lbl">Explore 2nd-order:</span>${kwHtml}</div>` : ''}
      </div>
    `;
  }

  function renderPhraseSpikeDetail(s) {
    const card = document.getElementById('tr-sp-detail');
    if (!card) return;
    if (!s) {
      card.innerHTML = '<div class="tr-drill-empty">Select a phrase row to inspect source-by-source evidence, mentioning stocks, and run an AI signal-vs-hype check.</div>';
      return;
    }

    const snippetsHtml = (s.recentSnippets || []).slice(0, 8).map(sn => `
      <div class="tr-sp-snippet">
        <div class="tr-sp-snippet-top">
          <div class="tr-sp-snippet-meta">
            <span class="tr-src-badge ${srcBadgeClass(sn.source)}">${esc(sn.source)}</span>
            <button type="button" class="tr-sym-link" data-chart-sym="${esc(sn.symbol)}">${esc(sn.symbol)}</button>
            <span class="tr-muted">${esc(sn.date)}</span>
          </div>
          <span class="${pctClass(sn.ret1m)}">${fmtPct(sn.ret1m)}</span>
        </div>
        <div class="tr-sp-snippet-txt">${esc(sn.text)}</div>
      </div>
    `).join('');

    const stocksHtml = (s.topStocks || []).slice(0, 12).map(st => `
      <tr>
        <td>
          <div class="tr-sym-cell">
            <button type="button" class="tr-sym-link" data-chart-sym="${esc(st.symbol)}">${esc(st.symbol)}</button>
            <button type="button" class="tr-rv-btn" data-rv-sym="${esc(st.symbol)}" title="Open RV Peer Comparison in ChartPro">RV</button>
            ${renderConfBadge(st.symbol)}
            ${st.sources.map(src => `<span class="tr-src-badge ${srcBadgeClass(src)}">${esc(src === 'EP Brief' ? 'EP' : src.slice(0, 3))}</span>`).join('')}
          </div>
          <div class="tr-sym-sub">${esc(st.sector)} · ${esc(st.latestDate)}</div>
        </td>
        <td class="num ${pctClass(st.ret1m)}">${fmtPct(st.ret1m)}</td>
        <td class="num ${pctClass(st.ret3m)}">${fmtPct(st.ret3m)}</td>
        <td class="num">${st.above50Dma === true ? '<span class="tr-pos">Yes</span>' : (st.above50Dma === false ? '<span class="tr-neg">No</span>' : '—')}</td>
        <td class="num">${st.rvol != null ? `${st.rvol.toFixed(1)}x` : '—'}</td>
      </tr>
    `).join('');

    card.innerHTML = `
      <div class="tr-drill-hdr">
        <div>
          <h3 class="tr-drill-title">${esc(s.label)}</h3>
          <div class="tr-drill-sub">${esc(s.category)} · Filings ${s.recentFilingCos} cos (${state.spDays}d) vs ${s.priorFilingCos} prior 6m (${s.baselineMonthlyFilingRate}/mo → ${s.recentMonthlyFilingRate}/mo) · News ${s.recentNewsArticles} articles</div>
        </div>
        <div class="tr-kpi-drawer-actions">
          <button type="button" class="tr-exec-btn is-brief" id="tr-sp-brief-btn" title="Export PDF / summary brief for this phrase spike">Brief</button>
          <span class="tr-verdict-tag ${verdictClass(s.verdict)}">${esc(s.verdict)}</span>
        </div>
      </div>
      <div class="tr-drill-metrics">
        <div><span>Velocity</span><strong>${s.velocityScore}/100</strong></div>
        <div><span>Spike Ratio</span><strong>${s.spikeRatio != null ? `${s.spikeRatio.toFixed(2)}×` : '—'}</strong></div>
        <div><span>1M Avg / Med</span><strong class="${pctClass(s.avgRet1m)}">${fmtPct(s.avgRet1m)} / ${fmtPct(s.medianRet1m)}</strong></div>
        <div><span>&gt;50 DMA</span><strong>${s.pctAbove50Dma != null ? `${s.pctAbove50Dma}%` : '—'}</strong></div>
      </div>
      ${renderPhraseAiBox(s)}
      <div class="tr-sp-section-hdr">
        <span>Mentioning Companies (${s.totalRecentCos})</span>
        <div class="tr-kpi-drawer-actions">
          ${(s.topStocks || []).length ? '<button type="button" class="tr-exec-btn is-xs" id="tr-sp-wl-btn">+ Watchlist</button>' : ''}
          <button type="button" class="tr-sp-jump-btn" id="tr-sp-finder-jump">Search in Finder →</button>
        </div>
      </div>
      <div class="tr-drill-table-wrap">
        <table class="tr-table tr-table-compact">
          <thead>
            <tr>
              <th>Stock / Sources</th>
              <th class="num">1M</th>
              <th class="num">3M</th>
              <th class="num">&gt;50D</th>
              <th class="num">RVOL</th>
            </tr>
          </thead>
          <tbody>${stocksHtml || '<tr><td colspan="5" class="tr-empty-cell">No mapped NSE equities.</td></tr>'}</tbody>
        </table>
      </div>
      ${snippetsHtml ? `<div class="tr-sp-section-hdr"><span>Recent Evidence Feed</span><span>${s.recentSnippets.length} items</span></div><div class="tr-sp-snippets">${snippetsHtml}</div>` : ''}
    `;

    card.querySelector('#tr-sp-brief-btn')?.addEventListener('click', () => {
      openThemeBriefModal({ type: 'phrase', id: s.id, label: s.label });
    });
    card.querySelector('#tr-sp-ai-btn')?.addEventListener('click', () => requestPhraseAiBrief(s, false));
    card.querySelector('#tr-sp-ai-refresh-btn')?.addEventListener('click', () => requestPhraseAiBrief(s, true));
    card.querySelector('#tr-sp-finder-jump')?.addEventListener('click', () => jumpToProductSearch(s.searchQuery));
    card.querySelectorAll('[data-sp-kw]').forEach(btn => {
      btn.addEventListener('click', () => jumpToProductSearch(btn.getAttribute('data-sp-kw')));
    });
    card.querySelector('#tr-sp-wl-btn')?.addEventListener('click', () => {
      const syms = (s.topStocks || []).map(st => st.symbol);
      openWatchlistModal(`Spike: ${s.label}`, syms, `Save ${syms.length} stock${syms.length === 1 ? '' : 's'} mentioning "${s.label}".`);
    });
    const spQueue = (s.topStocks || []).slice(0, 12).map(st => st.symbol);
    card.querySelectorAll('[data-chart-sym]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-chart-sym'), spQueue));
    });
    card.querySelectorAll('[data-rv-sym]').forEach(btn => {
      btn.addEventListener('click', () => openRvForSymbol(btn.getAttribute('data-rv-sym')));
    });
  }

  async function requestPhraseAiBrief(s, force) {
    if (!s || state.spAiLoadingId) return;
    state.spAiLoadingId = s.id;
    renderPhraseSpikeDetail(s);
    try {
      const res = await fetch('/api/theme-radar/phrase-spikes/ai-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phraseId: s.id, days: state.spDays, force: Boolean(force) }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success || !json?.aiBrief) throw new Error(json?.error || `HTTP ${res.status}`);
      s.aiBrief = json.aiBrief;
      state.spAiLoadingId = null;
      renderPhraseSpikesTable();
    } catch (err) {
      state.spAiLoadingId = null;
      renderPhraseSpikeDetail(s);
      if (typeof window.showToast === 'function') window.showToast(`Phrase AI failed: ${err?.message || err}`, 'error');
    }
  }

  function quadColor(q) {
    if (q === 'Leading') return '#10b981';
    if (q === 'Improving') return '#3b82f6';
    if (q === 'Weakening') return '#f59e0b';
    return '#f43f5e';
  }

  function quadClass(q) {
    if (q === 'Leading') return 'is-lead';
    if (q === 'Improving') return 'is-imp';
    if (q === 'Weakening') return 'is-weak';
    return 'is-lag';
  }

  function flipBadgeHtml(status) {
    if (status === 'Early Flip') return '<span class="tr-flip-badge is-early">FLIP</span>';
    if (status === 'Broad Surge') return '<span class="tr-flip-badge is-surge">SURGE</span>';
    if (status === 'Breakdown') return '<span class="tr-flip-badge is-down">DROP</span>';
    return '';
  }

  function fmtDelta(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    return `${n > 0 ? '+' : ''}${n}`;
  }

  async function loadSubThemeRrg(force) {
    const seq = ++state.rrgSeq;
    state.rrgLoading = true;
    const meta = document.getElementById('tr-rrg-meta');
    const wrap = document.getElementById('tr-rrg-svg-wrap');
    if (meta) meta.textContent = `Computing weekly JdK tails & ${state.rrgLookback}d breadth flips (${state.rrgBench === 'parent_sector' ? 'vs Parent Sector' : 'vs Market EW'})…`;
    if (!state.rrgData && wrap) {
      wrap.innerHTML = '<div class="tr-empty-box">Loading DailyBar history for granular industry indices &amp; SMA50 flips…</div>';
    }
    try {
      const qs = new URLSearchParams({
        benchmark: state.rrgBench,
        weeks: String(state.rrgWeeks),
        lookback: String(state.rrgLookback),
      });
      if (force) qs.set('force', '1');
      const res = await fetch(`/api/theme-radar/rrg?${qs.toString()}`);
      const json = await res.json();
      if (seq !== state.rrgSeq) return;
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      state.rrgData = json;
      const k = json.kpis || {};
      if (meta) {
        meta.textContent = `${k.industriesTracked || 0} industries · ${k.earlyFlips || 0} early flips · ${k.broadSurges || 0} surges · ${k.freshCrossings || 0} fresh crossings · ${json.compareDate || ''} → ${json.asOfDate || ''}`;
      }
      renderSubThemeRrg();
    } catch (err) {
      if (seq !== state.rrgSeq) return;
      if (meta) meta.textContent = `RRG error: ${err?.message || err}`;
      if (wrap) wrap.innerHTML = `<div class="tr-empty-box tr-neg">Failed to compute sub-theme RRG: ${esc(err?.message || err)}</div>`;
    } finally {
      if (seq === state.rrgSeq) state.rrgLoading = false;
    }
  }

  function getFilteredRrgItems() {
    const all = state.rrgData?.items || [];
    const q = state.rrgSearch.trim().toLowerCase();
    const filtered = all.filter(it => {
      if (state.rrgFilter === 'Early Flip' && it.flipStatus !== 'Early Flip') return false;
      if (state.rrgFilter === 'Improving' && it.quadrant !== 'Improving') return false;
      if (state.rrgFilter === 'Leading' && it.quadrant !== 'Leading') return false;
      if (state.rrgFilter === 'fresh' && !it.isFreshCrossing) return false;
      if (q) {
        const hay = `${it.name} ${it.parentSector} ${(it.leaders || []).map(l => l.symbol).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const k = state.rrgSortKey;
    const dir = state.rrgSortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      if (k === 'name') return a.name.localeCompare(b.name) * dir;
      return (Number(a[k] ?? -9999) - Number(b[k] ?? -9999)) * dir;
    });
  }

  function renderSubThemeRrg() {
    const rows = getFilteredRrgItems();
    if (!rows.length) {
      const tbody = document.getElementById('tr-rrg-tbody');
      const wrap = document.getElementById('tr-rrg-svg-wrap');
      if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="tr-empty-cell">No industries match the active filter.</td></tr>';
      if (wrap) wrap.innerHTML = '<div class="tr-empty-box">No industries match the active filter.</div>';
      renderRrgDetail(null);
      return;
    }

    if (!state.rrgSelectedId || !rows.some(r => r.id === state.rrgSelectedId)) {
      state.rrgSelectedId = rows[0].id;
    }

    // Table
    const tbody = document.getElementById('tr-rrg-tbody');
    if (tbody) {
      tbody.innerHTML = rows.map(it => {
        const sel = it.id === state.rrgSelectedId ? 'is-selected' : '';
        return `
          <tr class="${sel}" data-rrg-id="${esc(it.id)}">
            <td>
              <div class="tr-grp-name">${esc(it.name)}</div>
              <div class="tr-grp-meta">${esc(it.parentSector)} · ${it.basketSize} tracked</div>
            </td>
            <td><span class="tr-quad-tag ${quadClass(it.quadrant)}">${esc(it.quadrant)}</span>${flipBadgeHtml(it.flipStatus)}</td>
            <td class="num">${it.breadth50Now}%</td>
            <td class="num ${pctClass(it.breadth50Delta)}"><strong>${fmtDelta(it.breadth50Delta)}</strong></td>
            <td class="num ${pctClass(it.flipSpreadVsParent)}">${fmtDelta(it.flipSpreadVsParent)}</td>
            <td class="num">${it.rsRatio.toFixed(1)}</td>
          </tr>
        `;
      }).join('');
      tbody.querySelectorAll('tr[data-rrg-id]').forEach(tr => {
        tr.addEventListener('click', () => {
          state.rrgSelectedId = tr.getAttribute('data-rrg-id');
          renderSubThemeRrg();
        });
      });
    }

    renderRrgSvg(rows);
    const selected = rows.find(r => r.id === state.rrgSelectedId) || rows[0];
    renderRrgDetail(selected);
  }

  function renderRrgSvg(rows) {
    const wrap = document.getElementById('tr-rrg-svg-wrap');
    if (!wrap) return;
    const isLight = document.body.getAttribute('data-theme') === 'light';

    // Always include selected item, then prioritize Early Flip industries up to 28 plotted items
    const selectedItem = rows.find(r => r.id === state.rrgSelectedId);
    const plotted = [];
    if (selectedItem) plotted.push(selectedItem);
    for (const r of rows) {
      if (plotted.length >= 28) break;
      if (r.flipStatus === 'Early Flip' && !plotted.some(p => p.id === r.id)) plotted.push(r);
    }
    for (const r of rows) {
      if (plotted.length >= 28) break;
      if (!plotted.some(p => p.id === r.id)) plotted.push(r);
    }

    let minX = 98, maxX = 102, minY = -2, maxY = 2;
    for (const it of plotted) {
      for (const pt of it.tail || []) {
        if (pt.rsRatio < minX) minX = pt.rsRatio;
        if (pt.rsRatio > maxX) maxX = pt.rsRatio;
        if (pt.rsMomentum < minY) minY = pt.rsMomentum;
        if (pt.rsMomentum > maxY) maxY = pt.rsMomentum;
      }
    }
    const padX = Math.max(0.6, (maxX - minX) * 0.14);
    const padY = Math.max(0.6, (maxY - minY) * 0.14);
    minX = Math.min(99, minX - padX);
    maxX = Math.max(101, maxX + padX);
    minY = Math.min(-1, minY - padY);
    maxY = Math.max(1, maxY + padY);

    const W = 720, H = 460, M = 38;
    const sx = x => M + ((x - minX) / (maxX - minX)) * (W - M * 2);
    const sy = y => H - M - ((y - minY) / (maxY - minY)) * (H - M * 2);
    const cx = sx(100);
    const cy = sy(0);

    const txtCol = isLight ? '#334155' : '#cbd5e1';
    const axisCol = isLight ? 'rgba(15,23,42,0.28)' : 'rgba(148,163,184,0.34)';
    const gridCol = isLight ? 'rgba(15,23,42,0.08)' : 'rgba(148,163,184,0.12)';
    const qFill = {
      lead: isLight ? 'rgba(16,185,129,0.07)' : 'rgba(16,185,129,0.08)',
      imp: isLight ? 'rgba(59,130,246,0.07)' : 'rgba(59,130,246,0.08)',
      weak: isLight ? 'rgba(245,158,11,0.07)' : 'rgba(245,158,11,0.07)',
      lag: isLight ? 'rgba(244,63,94,0.05)' : 'rgba(244,63,94,0.07)',
    };

    const tailsSvg = plotted.map(it => {
      const isSel = it.id === state.rrgSelectedId;
      const isFlip = it.flipStatus === 'Early Flip';
      const col = quadColor(it.quadrant);
      const pts = it.tail || [];
      if (pts.length < 2) return '';
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.rsRatio).toFixed(1)},${sy(p.rsMomentum).toFixed(1)}`).join(' ');
      const last = pts[pts.length - 1];
      const lx = sx(last.rsRatio);
      const ly = sy(last.rsMomentum);
      const op = isSel ? 1 : (isFlip ? 0.85 : 0.38);
      const sw = isSel ? 2.8 : (isFlip ? 1.8 : 1.15);
      const r = isSel ? 6.5 : (isFlip ? 5.2 : 3.6);
      const shortName = it.name.length > 18 ? `${it.name.slice(0, 17)}…` : it.name;
      const dots = isSel
        ? pts.slice(0, -1).map(p => `<circle cx="${sx(p.rsRatio).toFixed(1)}" cy="${sy(p.rsMomentum).toFixed(1)}" r="2.2" fill="${col}" opacity="0.7" />`).join('')
        : '';
      const labelSvg = (isSel || isFlip)
        ? `<text x="${(lx + 8).toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" font-size="${isSel ? '11.5' : '9.5'}" font-weight="${isSel ? '800' : '700'}" fill="${isSel ? (isLight ? '#0f172a' : '#f8fafc') : txtCol}" style="pointer-events:none;">${esc(shortName)}</text>`
        : '';
      return `
        <g class="tr-rrg-node" data-rrg-node="${esc(it.id)}" style="cursor:pointer;">
          <title>${esc(it.name)} (${esc(it.quadrant)}) · RS ${it.rsRatio.toFixed(2)} · Mom ${it.rsMomentum.toFixed(2)} · Δ50D ${fmtDelta(it.breadth50Delta)} pts</title>
          <path d="${d}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}" />
          ${dots}
          <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="${r}" fill="${col}" stroke="${isSel ? '#ffffff' : 'rgba(15,23,42,0.7)'}" stroke-width="${isSel ? 2 : 1}" opacity="${isSel ? 1 : (isFlip ? 0.95 : 0.72)}" />
          ${labelSvg}
        </g>
      `;
    }).join('');

    wrap.innerHTML = `
      <svg class="tr-rrg-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sub-Theme Relative Rotation Graph">
        <!-- Quadrant backgrounds -->
        <rect x="${M}" y="${M}" width="${Math.max(0, cx - M)}" height="${Math.max(0, cy - M)}" fill="${qFill.imp}" />
        <rect x="${cx}" y="${M}" width="${Math.max(0, W - M - cx)}" height="${Math.max(0, cy - M)}" fill="${qFill.lead}" />
        <rect x="${M}" y="${cy}" width="${Math.max(0, cx - M)}" height="${Math.max(0, H - M - cy)}" fill="${qFill.lag}" />
        <rect x="${cx}" y="${cy}" width="${Math.max(0, W - M - cx)}" height="${Math.max(0, H - M - cy)}" fill="${qFill.weak}" />
        <!-- Border & Crosshairs -->
        <rect x="${M}" y="${M}" width="${W - M * 2}" height="${H - M * 2}" fill="none" stroke="${gridCol}" stroke-width="1" />
        <line x1="${cx}" y1="${M}" x2="${cx}" y2="${H - M}" stroke="${axisCol}" stroke-width="1.2" stroke-dasharray="4 4" />
        <line x1="${M}" y1="${cy}" x2="${W - M}" y2="${cy}" stroke="${axisCol}" stroke-width="1.2" stroke-dasharray="4 4" />
        <!-- Quadrant Labels -->
        <text x="${M + 8}" y="${M + 16}" font-size="10.5" font-weight="800" fill="#3b82f6" opacity="0.85">IMPROVING</text>
        <text x="${W - M - 8}" y="${M + 16}" font-size="10.5" font-weight="800" fill="#10b981" text-anchor="end" opacity="0.85">LEADING</text>
        <text x="${M + 8}" y="${H - M - 8}" font-size="10.5" font-weight="800" fill="#f43f5e" opacity="0.85">LAGGING</text>
        <text x="${W - M - 8}" y="${H - M - 8}" font-size="10.5" font-weight="800" fill="#f59e0b" text-anchor="end" opacity="0.85">WEAKENING</text>
        <!-- Axis Captions -->
        <text x="${W / 2}" y="${H - 12}" font-size="10" fill="${txtCol}" text-anchor="middle" opacity="0.75">JdK RS-Ratio (${minX.toFixed(1)} → ${maxX.toFixed(1)}) · center 100</text>
        <text x="14" y="${H / 2}" font-size="10" fill="${txtCol}" text-anchor="middle" transform="rotate(-90 14 ${H / 2})" opacity="0.75">JdK RS-Momentum (center 0)</text>
        ${tailsSvg}
      </svg>
    `;

    wrap.querySelectorAll('[data-rrg-node]').forEach(g => {
      g.addEventListener('click', () => {
        state.rrgSelectedId = g.getAttribute('data-rrg-node');
        renderSubThemeRrg();
      });
    });

    const sub = document.getElementById('tr-rrg-chart-sub');
    if (sub) {
      sub.textContent = `Showing ${plotted.length} of ${rows.length} industries (${state.rrgBench === 'parent_sector' ? 'vs Parent Sector' : 'vs Market Equal-Weight'}) · Tail ${state.rrgWeeks}w · Click any dot or row.`;
    }
  }

  function renderRrgDetail(it) {
    const card = document.getElementById('tr-rrg-detail');
    if (!card) return;
    if (!it) {
      card.innerHTML = '<div class="tr-drill-empty">Select a sub-theme dot or row to see its exact 50DMA flip vs parent sector and breakout leaders.</div>';
      return;
    }

    const chips = (it.leaders || []).map(l => `
      <button type="button" class="tr-rrg-stk-chip ${l.flippedAbove50 ? 'is-flipped' : ''}" data-chart-sym="${esc(l.symbol)}" title="${l.flippedAbove50 ? 'Flipped above 50 DMA' : (l.above50Now ? 'Holding above 50 DMA' : 'Below 50 DMA')}">
        <span>${esc(l.symbol)}</span>
        ${renderConfBadge(l.symbol)}
        <span class="${pctClass(l.ret1m)}">${fmtPct(l.ret1m)}</span>
        ${l.flippedAbove50 ? '<span class="tr-pos">▲50</span>' : ''}
      </button>
    `).join('');

    card.innerHTML = `
      <div class="tr-drill-hdr">
        <div>
          <h3 class="tr-drill-title">${esc(it.name)}</h3>
          <div class="tr-drill-sub">${esc(it.parentSector)} · RS ${it.rsRatio.toFixed(2)} · Mom ${it.rsMomentum.toFixed(2)} · ${it.isClockwise ? 'Clockwise ↻' : 'Counter-clockwise'}${it.isFreshCrossing ? ` · Crossed from ${esc(it.prevQuadrant || '')}` : ''}</div>
        </div>
        <div class="tr-kpi-drawer-actions">
          <button type="button" class="tr-exec-btn is-brief" id="tr-rrg-brief-btn" title="Export PDF / summary brief for this sub-theme">Brief</button>
          <button type="button" class="tr-exec-btn" id="tr-rrg-wl-btn" title="Save this RRG basket to a watchlist section">+ Watchlist</button>
          <button type="button" class="tr-exec-btn is-alert" id="tr-rrg-alert-btn" title="Create an alert for this sub-theme">+ Alert</button>
          <span class="tr-quad-tag ${quadClass(it.quadrant)}">${esc(it.quadrant)}</span>${flipBadgeHtml(it.flipStatus)}
        </div>
      </div>
      <div class="tr-drill-metrics">
        <div><span>&gt;50 DMA Flip</span><strong class="${pctClass(it.breadth50Delta)}">${it.breadth50Prev}% → ${it.breadth50Now}% (${fmtDelta(it.breadth50Delta)})</strong></div>
        <div><span>Parent Sector</span><strong class="${pctClass(it.parentBreadth50Delta)}">${it.parentBreadth50Now}% (${fmtDelta(it.parentBreadth50Delta)})</strong></div>
        <div><span>Spread vs Sec</span><strong class="${pctClass(it.flipSpreadVsParent)}">${fmtDelta(it.flipSpreadVsParent)} pts</strong></div>
        <div><span>1M Alpha vs Sec</span><strong class="${pctClass(it.alphaVsParent1m)}">${fmtPct(it.alphaVsParent1m)}</strong></div>
      </div>
      <div class="tr-sp-section-hdr">
        <span>Tracked Basket (${it.basketSize} of ${it.totalUniverseCount}) · ▲50 = Flipped above 50 DMA</span>
        <button type="button" class="tr-sp-jump-btn" id="tr-rrg-jump-sub">Open in Radar →</button>
      </div>
      <div class="tr-rrg-leaders-wrap">${chips || '<span class="tr-muted">No leader chips available.</span>'}</div>
    `;

    card.querySelector('#tr-rrg-brief-btn')?.addEventListener('click', () => {
      openThemeBriefModal({ type: 'subtheme', id: it.id, label: it.name });
    });
    card.querySelector('#tr-rrg-wl-btn')?.addEventListener('click', () => {
      const syms = (it.leaders || []).map(l => l.symbol);
      const secName = it.flipStatus === 'Early Flip' ? `Early Flip: ${it.name}` : `RRG: ${it.name}`;
      openWatchlistModal(secName, syms, `Save ${syms.length} basket leader${syms.length === 1 ? '' : 's'} from ${it.name}.`);
    });
    card.querySelector('#tr-rrg-alert-btn')?.addEventListener('click', () => {
      toggleAlertsDrawer(true, it.id);
    });
    card.querySelector('#tr-rrg-jump-sub')?.addEventListener('click', () => {
      state.selectedGroupId = it.id;
      // Clear blocking Sub-Theme Radar filters so the jumped industry is visible & highlighted
      state.lifecycleFilter = 'all';
      state.searchFilter = '';
      const fInp = document.getElementById('tr-filter-search');
      if (fInp) fInp.value = '';
      document.querySelectorAll('#tr-lifecycle-pills [data-life]').forEach(b =>
        b.classList.toggle('active', b.getAttribute('data-life') === 'all')
      );
      switchTab('subthemes');
      if (state.overview?.themes) {
        const grp = state.overview.themes.find(t => t.id === it.id);
        renderThemesTable();
        if (grp) renderDrilldown(grp);
      }
    });
    const rrgQueue = (it.leaders || []).map(l => l.symbol);
    card.querySelectorAll('[data-chart-sym]').forEach(btn => {
      btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-chart-sym'), rrgQueue));
    });
  }

  window.initThemeRadarWorkspace = function () {
    if (!state.initialized) {
      state.initialized = true;
      loadPinnedIds();
      loadViewPrefs();
      bindControls();
      syncPrefsToControls();
      if (window.initIcons) window.initIcons(document.getElementById('view-theme-radar'));
    }
    if (!state.overview) {
      loadOverview(false);
    }
  };
})();
