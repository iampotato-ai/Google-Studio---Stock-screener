/**
 * Theme Radar Native ES Module Bootstrap (Phase P2.3)
 * 3 Workflow Tabs: Morning Radar | Rotation & Tape Lab | Value-Chain & Narrative Hunt
 * Preserves legacy tab aliases: subthemes->morning, rrg/clusters->lab, spikes/finder->hunt
 */

import { state, normalizeTabId, legacyFocusTarget, loadPinnedIds, loadViewPrefs } from './state.js';
import { toast } from './api.js';
import { bindDrawerHandlers, loadThemeAlerts, loadConfluenceData } from './drawer.js';
import { bindMorningHandlers, loadOverviewData, renderActionStrip, renderMorningTable, stepSelectedTheme } from './morningTab.js';
import { bindTcsHandlers, loadTcsData, renderTcsMetaLine, openGroupDrilldown } from './tcsTab.js';
import { bindLabHandlers, loadRrgData, loadClustersData, selectCluster } from './labTab.js';
import { bindHuntHandlers, loadCustomChips, loadSpikesData, runProductSearch, refreshWarmupStatus } from './huntTab.js';

function switchTab(rawTab, { focusClusterId = null } = {}) {
  const focus = legacyFocusTarget(rawTab);
  const tab = normalizeTabId(rawTab);
  state.activeTab = tab;

  document.querySelectorAll('#view-theme-radar [data-tr-tab]').forEach(btn => {
    const btnTab = normalizeTabId(btn.getAttribute('data-tr-tab'));
    btn.classList.toggle('active', btnTab === tab);
  });
  document.querySelectorAll('#view-theme-radar .tr-pane').forEach(p => {
    p.classList.toggle('active', p.id === `tr-pane-${tab}`);
  });

  if (tab === 'tcs') {
    if (!state.tcsRanksByLevel[state.tcsLevel]) loadTcsData(false);
    else renderTcsMetaLine();
  } else if (tab === 'morning') {
    if (!state.overview) loadOverviewData(false, getSharedCallbacks());
    else {
      renderActionStrip(getSharedCallbacks());
      renderMorningTable(getSharedCallbacks());
    }
  } else if (tab === 'lab') {
    const tasks = [];
    if (!state.rrgData) tasks.push(loadRrgData(false));
    if (!state.clData) tasks.push(loadClustersData(false));
    Promise.all(tasks).then(() => {
      if (focusClusterId) selectCluster(focusClusterId);
      setTimeout(() => {
        if (focus === 'clusters') document.getElementById('tr-lab-clusters-pane')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (focus === 'rrg') document.getElementById('tr-lab-rrg-pane')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    });
  } else if (tab === 'hunt') {
    const tasks = [];
    if (!state.spData) tasks.push(loadSpikesData(false));
    if (!state.customThemes.length) loadCustomChips();
    Promise.all(tasks).then(() => {
      if (focus === 'spikes') {
        setTimeout(() => document.getElementById('tr-hunt-spikes-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      } else if (focus === 'finder') {
        setTimeout(() => document.getElementById('tr-product-query')?.focus(), 60);
      }
    });
  }

  if (typeof window.initIcons === 'function') window.initIcons();
}

function getSharedCallbacks() {
  return {
    onJumpToSearch: kw => {
      switchTab('hunt');
      setTimeout(() => runProductSearch(kw), 40);
    },
    onJumpLabCluster: clId => {
      switchTab('clusters', { focusClusterId: clId });
    },
    onJumpHuntSpikes: () => {
      switchTab('spikes');
    },
    onPinToggle: () => {
      renderMorningTable(getSharedCallbacks());
    },
  };
}

function bindGlobalShortcuts() {
  document.addEventListener('keydown', e => {
    const view = document.getElementById('view-theme-radar');
    if (!view || !view.classList.contains('active')) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      if (e.key === 'Escape') document.activeElement.blur();
      return;
    }
    if (e.key === 'j' || e.key === 'ArrowDown') {
      if (state.activeTab === 'morning') { e.preventDefault(); stepSelectedTheme(1, getSharedCallbacks()); }
    } else if (e.key === 'k' || e.key === 'ArrowUp') {
      if (state.activeTab === 'morning') { e.preventDefault(); stepSelectedTheme(-1, getSharedCallbacks()); }
    } else if (e.key === '/') {
      e.preventDefault();
      const target = state.activeTab === 'tcs' ? 'tcs-search-input' : state.activeTab === 'hunt' ? 'tr-product-query' : state.activeTab === 'lab' ? 'tr-rrg-search' : 'tr-filter-search';
      document.getElementById(target)?.focus();
    } else if (e.key === 'r' || e.key === 'R') {
      refreshActiveTab(true);
    } else if (e.key === 'b' || e.key === 'B') {
      if (state.activeTab === 'morning' && state.selectedGroupId) {
        document.getElementById('tr-dr-brief-btn')?.click();
      }
    } else if (e.key === 'Escape') {
      document.querySelectorAll('#view-theme-radar .tr-wl-modal-backdrop').forEach(m => { m.style.display = 'none'; });
      const pop = document.getElementById('tr-warmup-popover');
      if (pop) pop.style.display = 'none';
    }
  });
}

function refreshActiveTab(force = true) {
  if (state.activeTab === 'tcs') {
    loadTcsData(force);
  } else if (state.activeTab === 'morning') {
    loadOverviewData(force, getSharedCallbacks());
    loadConfluenceData(force);
  } else if (state.activeTab === 'lab') {
    loadRrgData(force);
    loadClustersData(force);
  } else if (state.activeTab === 'hunt') {
    loadSpikesData(force);
  }
  toast('Refreshing Theme Radar…', 'info');
}

function syncPrefsToControls() {
  const clean = document.getElementById('tr-filter-clean-only');
  if (clean) clean.checked = state.cleanOnly;
  const rrgB = document.getElementById('tr-rrg-bench');
  if (rrgB) rrgB.value = state.rrgBench;
  const spD = document.getElementById('tr-sp-days');
  if (spD) spD.value = String(state.spDays);
}

export function initThemeRadarWorkspace() {
  if (!state.initialized) {
    state.initialized = true;
    loadPinnedIds();
    loadViewPrefs();
    syncPrefsToControls();

    const cbs = getSharedCallbacks();
    bindTcsHandlers();
    bindMorningHandlers(cbs);
    bindLabHandlers();
    bindHuntHandlers();
    bindDrawerHandlers();
    bindGlobalShortcuts();

    document.querySelectorAll('#view-theme-radar [data-tr-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tr-tab')));
    });
    document.getElementById('tr-refresh-btn')?.addEventListener('click', () => refreshActiveTab(true));

    if (typeof window.initIcons === 'function') window.initIcons();
  }

  const cbs = getSharedCallbacks();
  if (!state.tcsRanksByLevel[state.tcsLevel]) loadTcsData(false);
  if (!state.overview) loadOverviewData(false, cbs);
  loadConfluenceData(false);
  loadThemeAlerts();
  refreshWarmupStatus();
  // Quietly prefetch RRG/Cluster counts for the Morning Radar Action Strip without blocking first paint
  if (!state.rrgData) loadRrgData(false);
  if (!state.clData) loadClustersData(false);
  if (!state.spData) loadSpikesData(false);

  // Flush any cold-boot TCS drill-down queued before this ES module finished loading
  if (window.__tcsPendingDrilldown) {
    const req = window.__tcsPendingDrilldown;
    window.__tcsPendingDrilldown = null;
    setTimeout(() => openThemeRadarDrilldown(req.level, req.slug, req.returnContext), 20);
  }
}

export function openThemeRadarDrilldown(level = 'theme', slug, returnContext = null) {
  if (!slug) return;
  if (typeof window.switchWorkspace === 'function') {
    window.switchWorkspace('theme-radar');
  } else {
    const navBtn = document.querySelector('[data-view="theme-radar"]');
    if (navBtn) navBtn.click();
  }
  if (!state.initialized) {
    initThemeRadarWorkspace();
  }
  switchTab('tcs');
  state.tcsLevel = level === 'industry' || level === 'sector' ? level : 'theme';
  state.tcsReturnContext = returnContext || null;
  if (!state.tcsRanksByLevel[state.tcsLevel]) {
    loadTcsData(false);
  }
  openGroupDrilldown(state.tcsLevel, slug, returnContext);
}

// Expose legacy global + tab helper for cross-workspace navigation & verification
window.__themeRadarReady = initThemeRadarWorkspace;
window.initThemeRadarWorkspace = initThemeRadarWorkspace;
window.switchThemeRadarTab = switchTab;
window.openThemeRadarDrilldown = openThemeRadarDrilldown;

// Flush deferred init queue if app.js invoked initThemeRadarWorkspace() before this module loaded
if (window.__themeRadarPendingInit) {
  window.__themeRadarPendingInit = false;
  initThemeRadarWorkspace();
} else if (window.__tcsPendingDrilldown) {
  const req = window.__tcsPendingDrilldown;
  window.__tcsPendingDrilldown = null;
  openThemeRadarDrilldown(req.level, req.slug, req.returnContext);
}
