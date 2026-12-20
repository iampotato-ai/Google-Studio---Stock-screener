/**
 * Smart Filter-Aware Watchlist & Auto-Section Engine
 *
 * Centralizes context extraction, fuzzy watchlist matching, auto-creation,
 * filter-to-section naming, per-section merge preview, and Arc UI Dialog UI
 * across every MomentumScan workspace (both bulk & single-stock adds).
 */
(function () {
  'use strict';

  const MAX_CAPACITY = 250;
  const NEW_WATCHLIST_SENTINEL = '__create_new__';

  const contextProviders = new Map();
  let cachedWatchlists = [];
  let activeDraft = null;
  let overlayEl = null;

  // Canonical workspace routing metadata
  const SCREEN_CONFIGS = {
    'view-ipo': {
      screenLabel: 'IPO Momentum',
      prefix: 'IPO',
      defaultWatchlistName: 'IPO',
      aliases: ['ipo', 'ipo momentum', 'ipo swing', 'new listing', 'ipos'],
      fallbackSection: 'All Setups',
      dedicatedWatchlist: true,
    },
    'view-ep': {
      screenLabel: 'EP Screener',
      prefix: 'EP',
      defaultWatchlistName: 'EP Screener',
      aliases: ['ep', 'ep screener', 'episodic', 'episodic pivot'],
      fallbackSection: 'Active Setups',
      dedicatedWatchlist: true,
    },
    'view-momentum-score': {
      screenLabel: 'MCS Leaders',
      prefix: 'MCS',
      defaultWatchlistName: 'MCS Leaders',
      aliases: ['mcs', 'mcs leaders', 'momentum score', 'momentum confidence', 'conviction'],
      fallbackSection: 'High Conviction',
      dedicatedWatchlist: true,
    },
    'view-myb': {
      screenLabel: 'Multi-Year Breakouts',
      prefix: 'MYB',
      defaultWatchlistName: 'Multi-Year Breakouts',
      aliases: ['myb', 'multi-year', 'multiyear', 'multi year', 'ath breakout'],
      fallbackSection: 'All Breakouts',
      dedicatedWatchlist: true,
    },
    'view-bull-snort': {
      screenLabel: 'Bull Snort',
      prefix: 'Bull Snort',
      defaultWatchlistName: 'Bull Snort',
      aliases: ['bull snort', 'bullsnort', 'snort', '200-dma', '200dma'],
      fallbackSection: 'Live Setups',
      dedicatedWatchlist: true,
    },
    'view-intraday': {
      screenLabel: 'Intraday Cockpit',
      prefix: 'Intraday',
      defaultWatchlistName: 'Intraday',
      aliases: ['intraday', 'day trade', 'daytrade', 'orb'],
      fallbackSection: 'Focus Setups',
      dedicatedWatchlist: true,
    },
    'view-screener': {
      screenLabel: 'Momentum Screener',
      prefix: 'Screener',
      defaultWatchlistName: 'Main Watchlist',
      aliases: ['screener', 'momentum screener', 'main watchlist', 'swing'],
      fallbackSection: 'Filtered Setups',
      dedicatedWatchlist: false,
    },
    'view-rrg': {
      screenLabel: 'RRG Rotation',
      prefix: 'RRG',
      defaultWatchlistName: 'RRG Rotation',
      aliases: ['rrg', 'rotation', 'sector rotation'],
      fallbackSection: 'Sector Leaders',
      dedicatedWatchlist: false,
    },
    'view-newsdesk': {
      screenLabel: 'Newsdesk',
      prefix: 'Newsdesk',
      defaultWatchlistName: 'Main Watchlist',
      aliases: ['news', 'newsdesk', 'catalyst'],
      fallbackSection: 'News Catalysts',
      dedicatedWatchlist: false,
    },
    'view-charts': {
      screenLabel: 'Charts',
      prefix: '',
      defaultWatchlistName: 'Main Watchlist',
      aliases: [],
      fallbackSection: 'General',
      dedicatedWatchlist: false,
    },
    'view-dashboard': {
      screenLabel: 'Command Center',
      prefix: '',
      defaultWatchlistName: 'Main Watchlist',
      aliases: [],
      fallbackSection: 'General',
      dedicatedWatchlist: false,
    },
  };

  function cleanSym(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/^NSE:/i, '')
      .replace(/^BSE:/i, '')
      .replace(/\.NS$/i, '')
      .replace(/\.BO$/i, '')
      .trim();
  }

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uniqueCleanTickers(list) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const sym = cleanSym(raw);
      if (sym && !seen.has(sym)) {
        seen.add(sym);
        out.push(sym);
      }
    }
    return out;
  }

  function detectActiveViewId() {
    const active = document.querySelector('.workspace-view.active');
    if (active && active.id) return active.id;
    const views = document.querySelectorAll('.workspace-view');
    for (const v of views) {
      if (v.id && getComputedStyle(v).display !== 'none') return v.id;
    }
    return 'view-screener';
  }

  function getActiveWatchlistIdFromApp() {
    try {
      const stored = window.safeStorage
        ? window.safeStorage.getItem('tv_active_watchlist_id')
        : localStorage.getItem('tv_active_watchlist_id');
      return stored || null;
    } catch {
      return null;
    }
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Matches an existing watchlist against workspace aliases with priority:
   * 1. Exact case-insensitive match
   * 2. Word-boundary match (prevents "EP" matching "Deep" or "Keep")
   * 3. Substring match (only for aliases >= 4 chars)
   */
  function findMatchingWatchlist(lists, config) {
    if (!Array.isArray(lists) || lists.length === 0) return null;

    const aliases = (config.aliases || []).map((a) => String(a).trim().toLowerCase()).filter(Boolean);
    const defaultName = String(config.defaultWatchlistName || '').trim().toLowerCase();
    if (defaultName && !aliases.includes(defaultName)) aliases.unshift(defaultName);

    // 1. Exact match
    for (const alias of aliases) {
      const hit = lists.find((w) => String(w.name || '').trim().toLowerCase() === alias);
      if (hit) return hit;
    }

    // 2. Whole-word / token match
    for (const alias of aliases) {
      const re = new RegExp(`(^|[\\s\\-_:/])${escapeRegex(alias)}($|[\\s\\-_:/])`, 'i');
      const hit = lists.find((w) => re.test(String(w.name || '')));
      if (hit) return hit;
    }

    // 3. Substring match for descriptive aliases (>= 4 chars)
    for (const alias of aliases) {
      if (alias.length < 4) continue;
      const hit = lists.find((w) => String(w.name || '').toLowerCase().includes(alias));
      if (hit) return hit;
    }

    return null;
  }

  function buildSmartSectionName(config, filterLabels, fallbackOverride, targetWatchlist) {
    const cleanLabels = [];
    const seen = new Set();
    for (const raw of Array.isArray(filterLabels) ? filterLabels : []) {
      const lbl = String(raw || '').replace(/\s+/g, ' ').trim();
      const key = lbl.toLowerCase();
      if (lbl && !seen.has(key)) {
        seen.add(key);
        cleanLabels.push(lbl);
      }
      if (cleanLabels.length >= 3) break;
    }

    const prefix = config.prefix ? String(config.prefix).trim() : '';

    if (cleanLabels.length > 0) {
      const joined = cleanLabels.join(' · ');
      return prefix ? `${prefix} - ${joined}` : joined;
    }

    if (fallbackOverride) {
      return prefix ? `${prefix} - ${fallbackOverride}` : fallbackOverride;
    }

    // If non-dedicated screen with no active filters (e.g. Charts / Dashboard), default to first section of target watchlist
    if (!config.dedicatedWatchlist && targetWatchlist && Array.isArray(targetWatchlist.sections) && targetWatchlist.sections.length > 0) {
      return targetWatchlist.sections[0].name;
    }

    const fallback = config.fallbackSection || 'General';
    return prefix ? `${prefix} - ${fallback}` : fallback;
  }

  async function fetchFreshWatchlists() {
    try {
      const res = await fetch('/api/v1/watchlist/lists', { headers: { Accept: 'application/json' } });
      const json = await res.json().catch(() => null);
      if (res.ok && json && json.success && Array.isArray(json.data)) {
        cachedWatchlists = json.data.map((w) => ({
          id: w.id,
          name: w.name,
          symbolCount: Number(w.symbolCount ?? (Array.isArray(w.symbols) ? w.symbols.length : 0)),
          symbols: Array.isArray(w.symbols) ? w.symbols.map(cleanSym) : [],
          sections: Array.isArray(w.sections)
            ? w.sections.map((s) => ({
                id: s.id,
                name: s.name,
                position: s.position ?? 0,
                tickers: Array.isArray(s.tickers) ? s.tickers.map(cleanSym) : [],
              }))
            : [],
        }));
        return cachedWatchlists;
      }
    } catch (err) {
      console.warn('[SmartWatchlist] Failed to fetch watchlists:', err);
    }
    return cachedWatchlists;
  }

  function resolveContext(viewId, contextOverride) {
    const resolvedViewId = viewId || detectActiveViewId();
    const baseConfig = SCREEN_CONFIGS[resolvedViewId] || {
      screenLabel: 'MomentumScan',
      prefix: '',
      defaultWatchlistName: 'Main Watchlist',
      aliases: [],
      fallbackSection: 'General',
      dedicatedWatchlist: false,
    };

    let provided = null;
    const provider = contextProviders.get(resolvedViewId);
    if (typeof provider === 'function') {
      try {
        provided = provider() || null;
      } catch (err) {
        console.warn('[SmartWatchlist] Context provider error for', resolvedViewId, err);
      }
    }

    const merged = Object.assign(
      {
        viewId: resolvedViewId,
        screenLabel: baseConfig.screenLabel,
        prefix: baseConfig.prefix,
        defaultWatchlistName: baseConfig.defaultWatchlistName,
        aliases: baseConfig.aliases,
        fallbackSection: baseConfig.fallbackSection,
        dedicatedWatchlist: baseConfig.dedicatedWatchlist,
        filterLabels: [],
        visibleTickers: [],
      },
      provided || {},
      contextOverride || {}
    );

    return merged;
  }

  function ensureOverlayDom() {
    if (overlayEl && document.body.contains(overlayEl)) return overlayEl;

    const el = document.createElement('div');
    el.id = 'smart-watchlist-overlay';
    el.className = 'modal-overlay hidden';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'swl-dialog-title');

    el.innerHTML = `
      <div class="swl-dialog modal" tabindex="-1">
        <div class="swl-header">
          <div class="swl-header-text">
            <h3 class="swl-title" id="swl-dialog-title">Save to Watchlist</h3>
            <div class="swl-context-meta" id="swl-context-meta"></div>
          </div>
          <button type="button" class="arc-dialog-close" id="swl-close-btn" aria-label="Close dialog">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>

        <div class="swl-body">
          <div class="swl-field">
            <div class="swl-label-row">
              <label class="swl-label" for="swl-watchlist-select">Watchlist</label>
              <span class="swl-status-note" id="swl-wl-status"></span>
            </div>
            <select id="swl-watchlist-select" class="swl-select"></select>
            <div class="swl-new-wl-wrap hidden" id="swl-new-wl-wrap">
              <input type="text" id="swl-new-wl-input" class="swl-input" placeholder="New watchlist name (e.g. IPO)" maxlength="60" autocomplete="off" />
              <div class="swl-helper-text">Creates a dedicated watchlist with your section below.</div>
            </div>
          </div>

          <div class="swl-field">
            <div class="swl-label-row">
              <label class="swl-label" for="swl-section-input">Section</label>
              <span class="swl-status-note" id="swl-sec-status"></span>
            </div>
            <input type="text" id="swl-section-input" class="swl-input" placeholder="Section name (e.g. IPO - Hot Phase)" maxlength="80" autocomplete="off" />
            <div class="swl-quick-sections hidden" id="swl-quick-sections"></div>
          </div>

          <div class="swl-tickers-block hidden" id="swl-tickers-block">
            <div class="swl-tickers-head">
              <span id="swl-tickers-label">Stocks to save</span>
              <div class="swl-tickers-actions">
                <button type="button" class="swl-text-btn" id="swl-select-all">Select all</button>
                <button type="button" class="swl-text-btn" id="swl-select-none">Clear</button>
              </div>
            </div>
            <div class="swl-ticker-grid" id="swl-ticker-grid"></div>
          </div>

          <div class="swl-summary-bar">
            <div class="swl-summary-line">
              <div class="swl-summary-metrics" id="swl-summary-metrics"></div>
              <span class="swl-metric-cap" id="swl-cap-meter"></span>
            </div>
            <div class="swl-cap-alert hidden" id="swl-cap-alert"></div>
            <div class="swl-remove-row hidden" id="swl-remove-row">
              <span id="swl-remove-desc"></span>
              <button type="button" class="swl-link-danger" id="swl-remove-btn">Remove from section</button>
            </div>
          </div>
        </div>

        <div class="swl-footer">
          <button type="button" class="swl-btn swl-btn-secondary" id="swl-cancel-btn">Cancel</button>
          <button type="button" class="swl-btn swl-btn-primary" id="swl-confirm-btn">Save</button>
        </div>
      </div>
    `;

    document.body.appendChild(el);
    overlayEl = el;

    // Bind persistent handlers
    el.addEventListener('click', (e) => {
      if (e.target === el) closeDialog();
    });

    el.querySelector('#swl-close-btn').addEventListener('click', closeDialog);
    el.querySelector('#swl-cancel-btn').addEventListener('click', closeDialog);

    el.querySelector('#swl-watchlist-select').addEventListener('change', (e) => {
      if (!activeDraft) return;
      activeDraft.selectedWatchlistId = e.target.value;
      updateDialogReactiveState();
    });

    el.querySelector('#swl-new-wl-input').addEventListener('input', (e) => {
      if (!activeDraft) return;
      activeDraft.newWatchlistName = e.target.value;
      updateDialogReactiveState();
    });

    el.querySelector('#swl-section-input').addEventListener('input', (e) => {
      if (!activeDraft) return;
      activeDraft.sectionName = e.target.value;
      updateDialogReactiveState();
    });

    el.querySelector('#swl-select-all').addEventListener('click', () => {
      if (!activeDraft) return;
      activeDraft.selectedSet = new Set(activeDraft.allTickers);
      renderTickerGrid();
      updateDialogReactiveState();
    });

    el.querySelector('#swl-select-none').addEventListener('click', () => {
      if (!activeDraft) return;
      activeDraft.selectedSet.clear();
      renderTickerGrid();
      updateDialogReactiveState();
    });

    el.querySelector('#swl-confirm-btn').addEventListener('click', submitSmartSave);
    el.querySelector('#swl-remove-btn').addEventListener('click', removeSingleFromMatchedSection);

    el.addEventListener('keydown', (e) => {
      if (!activeDraft || el.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDialog();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        if (tag === 'button') return;
        e.preventDefault();
        const confirmBtn = el.querySelector('#swl-confirm-btn');
        if (confirmBtn && !confirmBtn.disabled) {
          submitSmartSave();
        }
      }
    });

    return el;
  }

  function getSelectedWatchlistObj() {
    if (!activeDraft) return null;
    if (activeDraft.selectedWatchlistId === NEW_WATCHLIST_SENTINEL) return null;
    return activeDraft.watchlists.find((w) => w.id === activeDraft.selectedWatchlistId) || null;
  }

  function findMatchedSection(wlObj, sectionName) {
    if (!wlObj || !Array.isArray(wlObj.sections)) return null;
    const target = String(sectionName || '').trim().toLowerCase();
    if (!target) return null;
    return wlObj.sections.find((s) => String(s.name || '').trim().toLowerCase() === target) || null;
  }

  function renderQuickSections(wlObj) {
    const container = overlayEl.querySelector('#swl-quick-sections');
    if (!container) return;
    if (!wlObj || !Array.isArray(wlObj.sections) || wlObj.sections.length === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    const currentSecLower = String(activeDraft.sectionName || '').trim().toLowerCase();
    container.classList.remove('hidden');
    container.innerHTML = `<span class="swl-quick-label">Existing:</span>` + wlObj.sections
      .slice(0, 8)
      .map((sec) => {
        const isActive = String(sec.name || '').trim().toLowerCase() === currentSecLower;
        return `<button type="button" class="swl-sec-btn ${isActive ? 'is-active' : ''}" data-sec-name="${escHtml(sec.name)}" title="${escHtml(sec.name)} (${sec.tickers.length})">
          <span>${escHtml(sec.name)}</span>
          <span class="swl-sec-cnt">${sec.tickers.length}</span>
        </button>`;
      })
      .join('');

    container.querySelectorAll('.swl-sec-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!activeDraft) return;
        const name = btn.getAttribute('data-sec-name') || '';
        activeDraft.sectionName = name;
        const input = overlayEl.querySelector('#swl-section-input');
        if (input) input.value = name;
        updateDialogReactiveState();
      });
    });
  }

  function renderTickerGrid() {
    if (!activeDraft || !overlayEl) return;
    const block = overlayEl.querySelector('#swl-tickers-block');
    const grid = overlayEl.querySelector('#swl-ticker-grid');
    const label = overlayEl.querySelector('#swl-tickers-label');
    if (!block || !grid) return;

    if (activeDraft.isSingle) {
      block.classList.add('hidden');
      grid.innerHTML = '';
      return;
    }

    block.classList.remove('hidden');
    const wlObj = getSelectedWatchlistObj();
    const matchedSec = findMatchedSection(wlObj, activeDraft.sectionName);
    const inSecSet = new Set(matchedSec ? matchedSec.tickers : []);

    if (label) {
      label.textContent = `Stocks (${activeDraft.selectedSet.size} of ${activeDraft.allTickers.length} selected)`;
    }

    grid.innerHTML = activeDraft.allTickers
      .map((sym) => {
        const checked = activeDraft.selectedSet.has(sym);
        const dup = inSecSet.has(sym);
        return `<label class="swl-ticker-item ${dup ? 'is-duplicate' : ''}" title="${dup ? `${sym} (already in section)` : sym}">
          <input type="checkbox" data-sym="${escHtml(sym)}" ${checked ? 'checked' : ''} />
          <span class="swl-ticker-sym">${escHtml(sym)}</span>
        </label>`;
      })
      .join('');

    grid.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        if (!activeDraft) return;
        const sym = cb.getAttribute('data-sym');
        if (cb.checked) activeDraft.selectedSet.add(sym);
        else activeDraft.selectedSet.delete(sym);
        updateDialogReactiveState();
      });
    });
  }

  function updateDialogReactiveState() {
    if (!activeDraft || !overlayEl) return;

    const isCreatingWl = activeDraft.selectedWatchlistId === NEW_WATCHLIST_SENTINEL;
    const wlObj = getSelectedWatchlistObj();
    const newWlWrap = overlayEl.querySelector('#swl-new-wl-wrap');
    const wlStatusEl = overlayEl.querySelector('#swl-wl-status');
    const secStatusEl = overlayEl.querySelector('#swl-sec-status');
    const summaryMetricsEl = overlayEl.querySelector('#swl-summary-metrics');
    const capMeterEl = overlayEl.querySelector('#swl-cap-meter');
    const capAlertEl = overlayEl.querySelector('#swl-cap-alert');
    const removeRowEl = overlayEl.querySelector('#swl-remove-row');
    const removeDescEl = overlayEl.querySelector('#swl-remove-desc');
    const confirmBtn = overlayEl.querySelector('#swl-confirm-btn');

    if (newWlWrap) newWlWrap.classList.toggle('hidden', !isCreatingWl);

    const typedNewWlName = String(activeDraft.newWatchlistName || '').trim();
    const duplicateExistingWl = isCreatingWl && typedNewWlName
      ? activeDraft.watchlists.find((w) => String(w.name || '').trim().toLowerCase() === typedNewWlName.toLowerCase())
      : null;

    const effectiveWl = isCreatingWl ? duplicateExistingWl : wlObj;
    const cleanSection = String(activeDraft.sectionName || '').trim();
    const matchedSec = findMatchedSection(effectiveWl, cleanSection);

    // Watchlist status note
    if (wlStatusEl) {
      if (isCreatingWl && !duplicateExistingWl) {
        wlStatusEl.textContent = 'New watchlist';
        wlStatusEl.className = 'swl-status-note is-new';
      } else if (isCreatingWl && duplicateExistingWl) {
        wlStatusEl.textContent = 'Matches existing watchlist';
        wlStatusEl.className = 'swl-status-note is-merge';
      } else if (activeDraft.matchedWatchlistId && wlObj && wlObj.id === activeDraft.matchedWatchlistId) {
        wlStatusEl.textContent = 'Matched existing watchlist';
        wlStatusEl.className = 'swl-status-note is-merge';
      } else {
        wlStatusEl.textContent = wlObj ? `${wlObj.sections.length} section${wlObj.sections.length === 1 ? '' : 's'}` : '';
        wlStatusEl.className = 'swl-status-note';
      }
    }

    // Section status note
    if (secStatusEl) {
      if (!cleanSection) {
        secStatusEl.textContent = 'Required';
        secStatusEl.className = 'swl-status-note is-warn';
      } else if (matchedSec) {
        secStatusEl.textContent = `Merging into existing (${matchedSec.tickers.length})`;
        secStatusEl.className = 'swl-status-note is-merge';
      } else {
        secStatusEl.textContent = 'New section';
        secStatusEl.className = 'swl-status-note is-new';
      }
    }

    renderQuickSections(effectiveWl);

    // Compute exact merge + 250-unique-stock cap math
    const selectedTickers = activeDraft.allTickers.filter((s) => activeDraft.selectedSet.has(s));
    const secTickerSet = new Set(matchedSec ? matchedSec.tickers : []);
    const wlSymbolSet = new Set(effectiveWl ? effectiveWl.symbols : []);
    const currentWlCount = effectiveWl ? effectiveWl.symbolCount : 0;

    const alreadyInSec = selectedTickers.filter((s) => secTickerSet.has(s));
    const toAdd = selectedTickers.filter((s) => !secTickerSet.has(s));
    const brandNewToWl = toAdd.filter((s) => !wlSymbolSet.has(s));
    const remainingSlots = Math.max(0, MAX_CAPACITY - currentWlCount);
    const willFitNewToWl = Math.min(brandNewToWl.length, remainingSlots);
    const existingInWlOtherSec = toAdd.length - brandNewToWl.length;
    const totalSavable = willFitNewToWl + existingInWlOtherSec;
    const overflowCount = Math.max(0, brandNewToWl.length - remainingSlots);
    const projectedCount = currentWlCount + willFitNewToWl;

    // Update ticker duplicate dim state in bulk grid
    if (!activeDraft.isSingle) {
      const lbl = overlayEl.querySelector('#swl-tickers-label');
      const totalAvail = activeDraft.totalAvailableCount || activeDraft.allTickers.length;
      if (lbl) {
        const capTag = totalAvail > MAX_CAPACITY ? ` · top ${MAX_CAPACITY} of ${totalAvail}` : '';
        lbl.textContent = `Stocks (${selectedTickers.length} of ${activeDraft.allTickers.length} selected${capTag})`;
      }
      overlayEl.querySelectorAll('.swl-ticker-item').forEach((item) => {
        const cb = item.querySelector('input[type="checkbox"]');
        const sym = cb ? cb.getAttribute('data-sym') : '';
        item.classList.toggle('is-duplicate', secTickerSet.has(sym));
      });
    }

    // Summary strip
    if (summaryMetricsEl) {
      if (activeDraft.isSingle) {
        const sym = selectedTickers[0] || '';
        if (alreadyInSec.length > 0 && matchedSec) {
          summaryMetricsEl.innerHTML = `<span class="swl-metric-strong">${escHtml(sym)}</span><span>already in ${escHtml(matchedSec.name)}</span>`;
        } else {
          const verb = matchedSec ? 'Merges into' : 'Creates';
          summaryMetricsEl.innerHTML = `<span class="swl-metric-strong">${escHtml(sym)}</span><span>·</span><span>${verb} ${escHtml(cleanSection || 'section')}</span>`;
        }
      } else {
        const parts = [`<span class="swl-metric-strong">${totalSavable} new</span>`];
        if (alreadyInSec.length > 0) parts.push(`<span>${alreadyInSec.length} already in section</span>`);
        summaryMetricsEl.innerHTML = parts.join('<span aria-hidden="true">·</span>');
      }
    }

    if (capMeterEl) {
      capMeterEl.textContent = `${projectedCount} / ${MAX_CAPACITY} cap`;
      capMeterEl.classList.toggle('is-warn', projectedCount >= 240 || overflowCount > 0);
    }

    if (capAlertEl) {
      const totalAvail = activeDraft.totalAvailableCount || activeDraft.allTickers.length;
      const truncatedNote = !activeDraft.isSingle && totalAvail > MAX_CAPACITY
        ? `Showing top ${MAX_CAPACITY} of ${totalAvail} setups${activeDraft.sortLabel ? ` by ${activeDraft.sortLabel}` : ''} (250-stock watchlist cap).`
        : '';
      if (overflowCount > 0) {
        const overflowMsg = remainingSlots === 0
          ? `Watchlist is at its 250-stock limit. Switch watchlists or create a new one above.`
          : `Only ${remainingSlots} slot${remainingSlots === 1 ? '' : 's'} remaining — first ${totalSavable} will save and ${overflowCount} will be skipped.`;
        capAlertEl.textContent = truncatedNote ? `${overflowMsg} ${truncatedNote}` : overflowMsg;
        capAlertEl.classList.remove('hidden');
      } else if (truncatedNote) {
        capAlertEl.textContent = truncatedNote;
        capAlertEl.classList.remove('hidden');
      } else {
        capAlertEl.classList.add('hidden');
      }
    }

    // Single-stock quick remove row when already inside matched section
    if (removeRowEl && removeDescEl) {
      if (activeDraft.isSingle && alreadyInSec.length > 0 && matchedSec && effectiveWl) {
        removeDescEl.textContent = `Saved in ${effectiveWl.name} / ${matchedSec.name}`;
        removeRowEl.classList.remove('hidden');
      } else {
        removeRowEl.classList.add('hidden');
      }
    }

    // Primary button state & copy
    if (confirmBtn) {
      const missingWlName = isCreatingWl && !typedNewWlName;
      const missingSecName = !cleanSection;
      const nothingSelected = selectedTickers.length === 0;
      const nothingToSave = totalSavable === 0;

      confirmBtn.disabled = activeDraft.submitting || missingWlName || missingSecName || nothingSelected || nothingToSave;

      if (activeDraft.submitting) {
        confirmBtn.textContent = 'Saving...';
      } else if (nothingToSave && alreadyInSec.length > 0) {
        confirmBtn.textContent = 'Already Saved';
      } else if (nothingToSave && overflowCount > 0) {
        confirmBtn.textContent = 'Watchlist Full';
      } else if (activeDraft.isSingle) {
        const sym = selectedTickers[0] || 'Stock';
        confirmBtn.textContent = (isCreatingWl && !duplicateExistingWl)
          ? `Create & Add ${sym}`
          : (matchedSec ? `Add ${sym}` : `Create Section & Add`);
      } else {
        const noun = totalSavable === 1 ? '1 Stock' : `${totalSavable} Stocks`;
        if (isCreatingWl && !duplicateExistingWl) {
          confirmBtn.textContent = `Create & Save ${noun}`;
        } else if (matchedSec) {
          confirmBtn.textContent = `Merge ${noun}`;
        } else {
          confirmBtn.textContent = `Save ${noun}`;
        }
      }
    }
  }

  function showSmartSaveToast(result) {
    const toastType = result.limit_reached && result.added_count === 0
      ? 'warning'
      : (result.added_count > 0 ? 'success' : 'info');

    const safeMsg = escHtml(result.message || 'Saved to watchlist');
    const actionBtn = result.watchlist_id
      ? `<button type="button" class="swl-toast-action" onclick="window.SmartWatchlist && window.SmartWatchlist.openWatchlistAndHighlight('${escHtml(result.watchlist_id)}', '${escHtml(result.section_id || '')}')">Open Watchlist</button>`
      : '';

    if (typeof window.showToast === 'function') {
      window.showToast({
        title: result.watchlist_created ? 'Watchlist Created' : (result.section_created ? 'Section Created' : 'Watchlist Updated'),
        message: `${safeMsg}${actionBtn}`,
        type: toastType,
        duration: 5000,
      });
    }
  }

  async function syncAppWatchlistState(targetWatchlistId, savedResult) {
    try {
      await fetchFreshWatchlists();
      if (typeof window.loadAllWatchlists === 'function') {
        await window.loadAllWatchlists(false).catch(() => {});
      }
      const activeId = getActiveWatchlistIdFromApp();
      if (typeof window.fetchWatchlistFromBackend === 'function') {
        if (!activeId || activeId === targetWatchlistId) {
          await window.fetchWatchlistFromBackend(activeId || targetWatchlistId).catch(() => {});
        }
      }
      window.dispatchEvent(new CustomEvent('watchlist-updated', {
        detail: {
          watchlistId: targetWatchlistId || null,
          watchlistCreated: Boolean(savedResult?.watchlist_created),
          sectionId: savedResult?.section_id || null,
          addedCount: Number(savedResult?.added_count || 0),
        }
      }));
    } catch (_) {}
  }

  async function submitSmartSave() {
    if (!activeDraft || activeDraft.submitting) return;
    const isCreatingWl = activeDraft.selectedWatchlistId === NEW_WATCHLIST_SENTINEL;
    const cleanSection = String(activeDraft.sectionName || '').trim();
    const cleanNewWl = String(activeDraft.newWatchlistName || '').trim();
    const selectedTickers = activeDraft.allTickers.filter((s) => activeDraft.selectedSet.has(s));

    if (!cleanSection || selectedTickers.length === 0 || (isCreatingWl && !cleanNewWl)) return;

    activeDraft.submitting = true;
    updateDialogReactiveState();

    try {
      const payload = {
        watchlist_id: isCreatingWl ? null : activeDraft.selectedWatchlistId,
        watchlist_name: isCreatingWl ? cleanNewWl : null,
        create_watchlist: isCreatingWl,
        section_name: cleanSection,
        tickers: selectedTickers,
      };

      const res = await fetch('/api/v1/watchlist/smart-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }

      const onSavedCb = activeDraft.onSaved;
      closeDialog();

      await syncAppWatchlistState(json.watchlist_id, json);
      if (typeof onSavedCb === 'function') {
        try { onSavedCb(json); } catch (_) {}
      }
      showSmartSaveToast(json);
    } catch (err) {
      activeDraft.submitting = false;
      updateDialogReactiveState();
      if (typeof window.showToast === 'function') {
        window.showToast(`Could not save to Watchlist: ${err?.message || 'Request failed'}`, 'error');
      }
    }
  }

  async function removeSingleFromMatchedSection() {
    if (!activeDraft || !activeDraft.isSingle || activeDraft.submitting) return;
    const wlObj = getSelectedWatchlistObj();
    const matchedSec = findMatchedSection(wlObj, activeDraft.sectionName);
    const sym = activeDraft.allTickers[0];
    if (!wlObj || !matchedSec || !sym) return;

    activeDraft.submitting = true;
    updateDialogReactiveState();

    try {
      const res = await fetch('/api/watchlist/items', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          section_id: matchedSec.id,
          ticker: sym,
          watchlist_id: wlObj.id,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const onSavedCb = activeDraft.onSaved;
      closeDialog();
      await syncAppWatchlistState(wlObj.id);
      if (typeof onSavedCb === 'function') {
        try { onSavedCb({ removed: true, ticker: sym, watchlist_id: wlObj.id, section_id: matchedSec.id }); } catch (_) {}
      }
      if (typeof window.showToast === 'function') {
        window.showToast(`Removed ${sym} from "${matchedSec.name}"`, 'info');
      }
    } catch (err) {
      activeDraft.submitting = false;
      updateDialogReactiveState();
      if (typeof window.showToast === 'function') {
        window.showToast(`Could not remove ${sym}: ${err?.message || 'Request failed'}`, 'error');
      }
    }
  }

  function closeDialog() {
    if (!overlayEl) return;
    if (window.ArcDialog && typeof window.ArcDialog.close === 'function') {
      window.ArcDialog.close(overlayEl);
    } else {
      overlayEl.classList.add('hidden');
    }
    activeDraft = null;
  }

  async function open(options) {
    const opts = options || {};
    const ctx = resolveContext(opts.viewId, opts.contextOverride);
    const isSingle = Boolean(opts.singleTicker);
    const allTickers = isSingle
      ? uniqueCleanTickers([opts.singleTicker])
      : uniqueCleanTickers(opts.tickers && opts.tickers.length ? opts.tickers : ctx.visibleTickers);

    if (allTickers.length === 0) {
      if (typeof window.showToast === 'function') {
        window.showToast(`No visible stocks in ${ctx.screenLabel} to save`, 'warning');
      }
      return;
    }

    const watchlists = await fetchFreshWatchlists();
    const activeWlId = getActiveWatchlistIdFromApp();

    // Determine best target watchlist
    let matchedWl = null;
    let selectedWatchlistId = NEW_WATCHLIST_SENTINEL;
    let newWatchlistName = ctx.defaultWatchlistName || 'Watchlist';

    if (ctx.dedicatedWatchlist) {
      matchedWl = findMatchingWatchlist(watchlists, ctx);
      if (matchedWl) {
        selectedWatchlistId = matchedWl.id;
      } else {
        selectedWatchlistId = NEW_WATCHLIST_SENTINEL;
        newWatchlistName = ctx.defaultWatchlistName || ctx.prefix || 'Watchlist';
      }
    } else {
      // Non-dedicated workspace (Main Screener, Charts, Dashboard, Newsdesk, RRG)
      matchedWl = findMatchingWatchlist(watchlists, ctx);
      const activeWl = watchlists.find((w) => w.id === activeWlId);
      const chosen = activeWl || matchedWl || watchlists[0] || null;
      if (chosen) {
        selectedWatchlistId = chosen.id;
        matchedWl = matchedWl || chosen;
      } else {
        selectedWatchlistId = NEW_WATCHLIST_SENTINEL;
        newWatchlistName = 'Main Watchlist';
      }
    }

    const targetWlForName = selectedWatchlistId !== NEW_WATCHLIST_SENTINEL
      ? watchlists.find((w) => w.id === selectedWatchlistId)
      : null;

    const suggestedSection = buildSmartSectionName(
      ctx,
      ctx.filterLabels,
      opts.fallbackSectionOverride || null,
      targetWlForName
    );

    const el = ensureOverlayDom();

    activeDraft = {
      isSingle,
      allTickers: allTickers.slice(0, MAX_CAPACITY),
      totalAvailableCount: allTickers.length,
      sortLabel: ctx.sortLabel || '',
      selectedSet: new Set(allTickers.slice(0, MAX_CAPACITY)),
      watchlists,
      matchedWatchlistId: matchedWl ? matchedWl.id : null,
      selectedWatchlistId,
      newWatchlistName,
      sectionName: suggestedSection,
      context: ctx,
      onSaved: typeof opts.onSaved === 'function' ? opts.onSaved : null,
      submitting: false,
    };

    // Populate title & context metadata (clean unboxed text with middots)
    const titleEl = el.querySelector('#swl-dialog-title');
    const metaEl = el.querySelector('#swl-context-meta');
    if (titleEl) {
      titleEl.textContent = isSingle ? `Add ${allTickers[0]} to Watchlist` : 'Save Filtered Stocks to Watchlist';
    }
    if (metaEl) {
      const metaParts = [ctx.screenLabel];
      if (ctx.filterLabels && ctx.filterLabels.length > 0) {
        metaParts.push(ctx.filterLabels.slice(0, 3).join(' · '));
      }
      if (!isSingle) {
        metaParts.push(`${allTickers.length} setup${allTickers.length === 1 ? '' : 's'}`);
      }
      metaEl.textContent = metaParts.join(' · ');
    }

    // Populate Watchlist <select>
    const selectEl = el.querySelector('#swl-watchlist-select');
    if (selectEl) {
      const optionsHtml = watchlists
        .map((w) => `<option value="${escHtml(w.id)}">${escHtml(w.name)} (${w.symbolCount}/${MAX_CAPACITY})</option>`)
        .join('');
      selectEl.innerHTML = optionsHtml + `<option value="${NEW_WATCHLIST_SENTINEL}">+ Create new watchlist…</option>`;
      selectEl.value = selectedWatchlistId;
    }

    const newWlInput = el.querySelector('#swl-new-wl-input');
    if (newWlInput) newWlInput.value = newWatchlistName;

    const secInput = el.querySelector('#swl-section-input');
    if (secInput) secInput.value = suggestedSection;

    renderTickerGrid();
    updateDialogReactiveState();

    // Show via Arc UI Dialog controller for consistent spring motion
    if (window.ArcDialog && typeof window.ArcDialog.open === 'function') {
      window.ArcDialog.open(el);
    } else {
      el.classList.remove('hidden');
    }

    requestAnimationFrame(() => {
      if (secInput) {
        secInput.focus();
        secInput.select();
      }
    });
  }

  function openBulkForActiveView(viewId, opts) {
    return open(Object.assign({}, opts || {}, { viewId: viewId || detectActiveViewId() }));
  }

  async function openWatchlistAndHighlight(watchlistId, sectionId) {
    try {
      if (typeof window.switchWorkspace === 'function') {
        window.switchWorkspace('watchlist');
      } else {
        const navBtn = document.querySelector('[data-view="watchlist"]');
        if (navBtn) navBtn.click();
      }

      if (watchlistId && typeof window.switchWatchlist === 'function') {
        await window.switchWatchlist(watchlistId);
      } else if (watchlistId && typeof window.fetchWatchlistFromBackend === 'function') {
        await window.fetchWatchlistFromBackend(watchlistId);
      }

      if (sectionId) {
        setTimeout(() => {
          const safeId = String(sectionId).replace(/"/g, '\\"');
          const card = document.querySelector(`.watchlist-section-card[data-section-id="${safeId}"]`);
          if (card) {
            card.classList.remove('collapsed');
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.classList.remove('swl-section-highlight');
            void card.offsetWidth;
            card.classList.add('swl-section-highlight');
          }
        }, 320);
      }
    } catch (err) {
      console.warn('[SmartWatchlist] Could not navigate to saved watchlist:', err);
    }
  }

  window.SmartWatchlist = {
    registerContextProvider(viewId, providerFn) {
      if (viewId && typeof providerFn === 'function') {
        contextProviders.set(viewId, providerFn);
      }
    },
    open,
    openBulkForActiveView,
    openWatchlistAndHighlight,
    close: closeDialog,
    refreshCache: fetchFreshWatchlists,
  };
})();
