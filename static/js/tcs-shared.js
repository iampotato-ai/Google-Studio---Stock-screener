/**
 * MomentumScan — Shared App-Wide India-TCS Client Store & UI Widgets
 *
 * Loaded inside `head-bundle.js` right after `stock-taxonomy.js`.
 * Backed by `GET /api/v1/tcs/map` (themesMeta + compact stocks dictionary)
 * and `PUT /api/v1/tcs/stock/:symbol` (manual_override = true).
 *
 * Exposes `window.TcsStore` and `window.getStockThemes(symbol)`.
 * Emits `window` CustomEvent `'tcs:updated'` whenever loaded or manually edited.
 */
(function (global) {
  'use strict';

  if (global.TcsStore && global.TcsStore._initialized) return;

  var STORAGE_KEY = 'ms_tcs_map_v1';
  var TTL_MS = 20 * 60 * 1000;
  var API_URL = '/api/v1/tcs/map';

  var state = {
    ready: false,
    loading: false,
    themesMeta: Object.create(null),
    stocks: Object.create(null),
    asOfDate: null,
    totalThemes: 0,
    listeners: [],
    inFlight: null,
  };

  var activePopover = null;
  var activePopoverCleanup = null;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normSym(raw) {
    return String(raw || '')
      .toUpperCase()
      .trim()
      .replace(/^NSE:/i, '')
      .replace(/^BSE:/i, '')
      .replace(/\.NS$/i, '')
      .replace(/-EQ$/i, '');
  }

  function readCache() {
    try {
      var raw = global.sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.ts || !parsed.themesMeta || !parsed.stocks) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeCache() {
    try {
      global.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
        ts: Date.now(),
        asOfDate: state.asOfDate,
        themesMeta: state.themesMeta,
        stocks: state.stocks,
      }));
    } catch (_) {
      /* ignore quota errors */
    }
  }

  function hydratePayload(json) {
    if (!json) return false;
    var nextMeta = json.themesMeta && typeof json.themesMeta === 'object' ? json.themesMeta : null;
    var nextStocks = json.stocks && typeof json.stocks === 'object' ? json.stocks : null;
    if (!nextStocks && json.map && typeof json.map === 'object') {
      // Backwards-compat if hitting legacy map-only payload
      nextStocks = Object.create(null);
      Object.keys(json.map).forEach(function (sym) {
        var entry = json.map[sym];
        if (!entry || !entry.primarySlug) return;
        nextStocks[sym] = {
          primary: entry.primarySlug,
          themes: (entry.themes || []).map(function (t) { return t.slug; }).filter(Boolean),
          sources: entry.sources || [],
        };
      });
    }
    if (!nextStocks) return false;
    state.themesMeta = nextMeta || state.themesMeta || Object.create(null);
    state.stocks = nextStocks;
    state.asOfDate = json.asOfDate || state.asOfDate;
    state.totalThemes = Object.keys(state.themesMeta).length;
    state.ready = true;
    return true;
  }

  function emitUpdate(detail) {
    var evDetail = detail || { type: 'loaded', count: Object.keys(state.stocks).length };
    state.listeners.slice().forEach(function (fn) {
      try { fn(api, evDetail); } catch (_) { /* ignore listener errors */ }
    });
    try {
      global.dispatchEvent(new CustomEvent('tcs:updated', { detail: evDetail }));
    } catch (_) { /* ignore */ }
  }

  function load(force) {
    if (!force) {
      var cached = readCache();
      if (cached && !state.ready) {
        hydratePayload(cached);
        emitUpdate({ type: 'cache', count: Object.keys(state.stocks).length });
      }
      if (cached && (Date.now() - cached.ts) < TTL_MS) {
        return Promise.resolve(api);
      }
    }
    if (state.inFlight && !force) return state.inFlight;
    state.loading = true;
    var url = force ? API_URL + '?force=1' : API_URL;
    state.inFlight = fetch(url, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) {
        if (json && json.success && hydratePayload(json)) {
          writeCache();
          emitUpdate({ type: 'network', count: Object.keys(state.stocks).length });
        }
        return api;
      })
      .catch(function (err) {
        if (global.console && global.console.warn) {
          global.console.warn('[TcsStore] Load notice:', err && err.message ? err.message : err);
        }
        return api;
      })
      .finally(function () {
        state.loading = false;
        state.inFlight = null;
      });
    return state.inFlight;
  }

  function onReady(fn) {
    if (typeof fn !== 'function') return function () {};
    state.listeners.push(fn);
    if (state.ready) {
      try { fn(api, { type: 'ready' }); } catch (_) {}
    } else {
      load(false);
    }
    return function unsubscribe() {
      state.listeners = state.listeners.filter(function (f) { return f !== fn; });
    };
  }

  function getThemeMeta(slug) {
    if (!slug) return null;
    return state.themesMeta[slug] || null;
  }

  function getRawEntry(symbol) {
    var s = normSym(symbol);
    if (!s) return null;
    return state.stocks[s] || state.stocks[s.replace(/-/g, '_')] || state.stocks[s.replace(/_/g, '-')] || null;
  }

  function getStockThemes(symbol) {
    var s = normSym(symbol);
    var raw = getRawEntry(s);
    if (!raw) return null;
    var slugs = Array.isArray(raw.themes) && raw.themes.length ? raw.themes.slice() : (raw.primary ? [raw.primary] : []);
    if (!slugs.length) return null;
    var primary = raw.primary || slugs[0];
    var ordered = [primary].concat(slugs.filter(function (x) { return x !== primary; }));
    var themes = ordered.map(function (sl, idx) {
      var m = state.themesMeta[sl] || {};
      return {
        slug: sl,
        name: m.name || sl,
        category: m.category || '',
        isPrimary: idx === 0,
        rank1m: typeof m.rank1m === 'number' && isFinite(m.rank1m) ? m.rank1m : null,
        rank3m: typeof m.rank3m === 'number' && isFinite(m.rank3m) ? m.rank3m : null,
        rankDelta1m: typeof m.rankDelta1m === 'number' && isFinite(m.rankDelta1m) ? m.rankDelta1m : null,
        health: m.health || null,
        s2Pct: typeof m.s2Pct === 'number' && isFinite(m.s2Pct) ? m.s2Pct : null,
        source: (Array.isArray(raw.sources) && raw.sources[idx]) || '',
      };
    });
    return {
      symbol: s,
      primary: primary,
      slugs: ordered,
      themes: themes,
      isManual: Array.isArray(raw.sources) && raw.sources.indexOf('manual') >= 0,
    };
  }

  function getPrimaryRank1m(symbol) {
    var info = getStockThemes(symbol);
    if (!info || !info.themes.length) return null;
    var r = info.themes[0].rank1m;
    return typeof r === 'number' && isFinite(r) && r > 0 ? r : null;
  }

  function getAllThemes() {
    return Object.keys(state.themesMeta).map(function (slug) {
      var m = state.themesMeta[slug] || {};
      return {
        slug: slug,
        name: m.name || slug,
        category: m.category || '',
        rank1m: typeof m.rank1m === 'number' && isFinite(m.rank1m) ? m.rank1m : null,
        rank3m: typeof m.rank3m === 'number' && isFinite(m.rank3m) ? m.rank3m : null,
        rankDelta1m: typeof m.rankDelta1m === 'number' && isFinite(m.rankDelta1m) ? m.rankDelta1m : null,
        health: m.health || null,
        s2Pct: typeof m.s2Pct === 'number' && isFinite(m.s2Pct) ? m.s2Pct : null,
      };
    }).sort(function (a, b) {
      var ra = a.rank1m != null ? a.rank1m : 9999;
      var rb = b.rank1m != null ? b.rank1m : 9999;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });
  }

  function matchesFilter(symbol, includeSet, excludeSet) {
    var hasInc = includeSet && includeSet.size > 0;
    var hasExc = excludeSet && excludeSet.size > 0;
    if (!hasInc && !hasExc) return true;
    var info = getStockThemes(symbol);
    var slugs = info ? info.slugs : [];
    if (hasExc) {
      for (var i = 0; i < slugs.length; i++) {
        if (excludeSet.has(slugs[i])) return false;
      }
    }
    if (hasInc) {
      for (var j = 0; j < slugs.length; j++) {
        if (includeSet.has(slugs[j])) return true;
      }
      return false;
    }
    return true;
  }

  function rankToneClass(rank, total) {
    if (rank == null || !isFinite(rank) || rank <= 0) return 'is-muted';
    var denom = Math.max(10, total || state.totalThemes || 100);
    var pct = rank / denom;
    if (pct <= 0.15) return 'is-top';
    if (pct <= 0.35) return 'is-good';
    if (pct >= 0.80) return 'is-bot';
    if (pct >= 0.65) return 'is-weak';
    return 'is-mid';
  }

  function healthToneClass(health) {
    if (health === 'Strong') return 'is-strong';
    if (health === 'Weak') return 'is-weak';
    return 'is-neutral';
  }

  function openDrilldown(level, slug, returnContext) {
    if (!slug) return;
    var lvl = level || 'theme';
    var ctx = returnContext || null;
    if (typeof global.openThemeRadarDrilldown === 'function') {
      global.openThemeRadarDrilldown(lvl, slug, ctx);
      return;
    }
    // Cold-boot guard: queue drill-down before switching workspace so ES module flushes it immediately
    global.__tcsPendingDrilldown = { level: lvl, slug: slug, returnContext: ctx };
    if (typeof global.switchWorkspace === 'function') {
      global.switchWorkspace('theme-radar');
    } else {
      var navBtn = document.querySelector('[data-view="theme-radar"]');
      if (navBtn) navBtn.click();
    }
  }

  function renderTableCell(symbol, originCtx) {
    var info = getStockThemes(symbol);
    if (!info || !info.themes.length) {
      return '<span class="tcs-tbl-empty">—</span>';
    }
    var prim = info.themes[0];
    var sec = info.themes.slice(1);
    var hCls = healthToneClass(prim.health);
    var rTxt = prim.rank1m != null ? ' · #' + prim.rank1m : '';
    var titleLines = [prim.name + (prim.rank1m != null ? ' (#' + prim.rank1m + ' 1M)' : '')];
    sec.forEach(function (t) {
      titleLines.push('+ ' + t.name + (t.rank1m != null ? ' (#' + t.rank1m + ' 1M)' : ''));
    });
    var view = esc((originCtx && originCtx.view) || 'screener');
    var label = esc((originCtx && originCtx.label) || 'Screener');
    var symAttr = esc((originCtx && originCtx.symbol) || info.symbol);
    var shortName = prim.name.length > 26 ? prim.name.slice(0, 25) + '…' : prim.name;
    var secHtml = sec.length > 0
      ? '<span class="tcs-pill-more" title="' + esc(titleLines.slice(1).join('\n')) + '">+' + sec.length + '</span>'
      : '';
    return (
      '<div class="tcs-tbl-cell">' +
        '<button type="button" class="tcs-pill ' + hCls + '" data-tcs-jump-slug="' + esc(prim.slug) + '" data-tcs-origin-view="' + view + '" data-tcs-origin-label="' + label + '" data-tcs-origin-sym="' + symAttr + '" title="' + esc(titleLines.join('\n') + '\nClick to open constituents in Theme Radar') + '">' +
          '<span class="tcs-pill-txt">' + esc(shortName) + '</span>' +
          (prim.rank1m != null ? '<span class="tcs-pill-rk">' + esc('#' + prim.rank1m) + '</span>' : '') +
        '</button>' +
        secHtml +
      '</div>'
    );
  }

  function renderRankBadge(symbol) {
    var rk = getPrimaryRank1m(symbol);
    if (rk == null) return '<span class="tcs-rk-badge is-muted">—</span>';
    return '<span class="tcs-rk-badge ' + rankToneClass(rk, state.totalThemes) + '" title="Primary Theme 1M Rank (out of ' + (state.totalThemes || 100) + ' themes)">#' + rk + '</span>';
  }

  // Global delegated click handler for any [data-tcs-jump-slug] pill rendered anywhere
  function ensureDelegatedClicks() {
    if (global.__tcsDelegatedBound) return;
    global.__tcsDelegatedBound = true;
    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-tcs-jump-slug]') : null;
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      var slug = btn.getAttribute('data-tcs-jump-slug');
      var lvl = btn.getAttribute('data-tcs-jump-level') || 'theme';
      var view = btn.getAttribute('data-tcs-origin-view') || '';
      var label = btn.getAttribute('data-tcs-origin-label') || '';
      var sym = btn.getAttribute('data-tcs-origin-sym') || '';
      openDrilldown(lvl, slug, view ? { view: view, label: label || view, symbol: sym || undefined } : null);
    });
  }

  function closePopover() {
    if (activePopoverCleanup) {
      try { activePopoverCleanup(); } catch (_) {}
      activePopoverCleanup = null;
    }
    if (activePopover) {
      try { activePopover.remove(); } catch (_) {}
      activePopover = null;
    }
  }

  function positionPopover(pop, anchorEl) {
    var rect = anchorEl.getBoundingClientRect();
    var pw = pop.offsetWidth || 320;
    var ph = pop.offsetHeight || 360;
    var left = rect.left;
    if (left + pw > window.innerWidth - 12) left = window.innerWidth - pw - 12;
    if (left < 10) left = 10;
    var top = rect.bottom + 6;
    if (top + ph > window.innerHeight - 12 && rect.top - ph - 6 > 10) {
      top = rect.top - ph - 6;
    }
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  function mountPopover(pop, anchorEl) {
    closePopover();
    document.body.appendChild(pop);
    activePopover = pop;
    positionPopover(pop, anchorEl);

    function onDocClick(e) {
      if (!pop.contains(e.target) && !anchorEl.contains(e.target)) closePopover();
    }
    function onKey(e) {
      if (e.key === 'Escape') closePopover();
    }
    setTimeout(function () {
      document.addEventListener('mousedown', onDocClick, true);
      document.addEventListener('keydown', onKey, true);
    }, 0);
    activePopoverCleanup = function () {
      document.removeEventListener('mousedown', onDocClick, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }

  /**
   * Reusable searchable Multi-Select Include / Exclude Themes Filter Popover.
   */
  function openFilterPopover(anchorEl, opts) {
    if (!anchorEl) return;
    if (activePopover && activePopover.dataset.anchorId === (anchorEl.id || anchorEl.dataset.tcsPopKey)) {
      closePopover();
      return;
    }
    var inc = opts.include;
    var exc = opts.exclude;
    var onChange = opts.onChange || function () {};
    var onClear = opts.onClear || function () { inc.clear(); exc.clear(); onChange(); };

    var pop = document.createElement('div');
    pop.className = 'tcs-popover tcs-filter-pop';
    pop.dataset.anchorId = anchorEl.id || anchorEl.dataset.tcsPopKey || 'tcs-flt';
    pop.innerHTML =
      '<div class="tcs-pop-hdr">' +
        '<span class="tcs-pop-title">' + esc(opts.title || 'Filter by TCS Themes') + '</span>' +
        '<button type="button" class="tcs-pop-clear" data-act="clear">Clear</button>' +
      '</div>' +
      '<div class="tcs-pop-search-wrap">' +
        '<input type="text" class="tcs-pop-search" placeholder="Search 100 themes or category…" autocomplete="off" />' +
      '</div>' +
      '<div class="tcs-pop-hint"><span><b class="is-inc">+</b> Include (any)</span><span><b class="is-exc">−</b> Exclude</span></div>' +
      '<div class="tcs-pop-list"></div>';

    var listEl = pop.querySelector('.tcs-pop-list');
    var searchEl = pop.querySelector('.tcs-pop-search');

    function renderList() {
      var q = String(searchEl.value || '').trim().toLowerCase();
      var all = getAllThemes();
      var items = q
        ? all.filter(function (t) { return (t.name + ' ' + t.category + ' ' + t.slug).toLowerCase().indexOf(q) >= 0; })
        : all;
      if (!items.length) {
        listEl.innerHTML = '<div class="tcs-pop-empty">' + (state.ready ? 'No matching themes.' : 'Loading themes…') + '</div>';
        return;
      }
      listEl.innerHTML = items.map(function (t) {
        var isInc = inc.has(t.slug);
        var isExc = exc.has(t.slug);
        return (
          '<div class="tcs-pop-row' + (isInc ? ' is-inc' : (isExc ? ' is-exc' : '')) + '" data-slug="' + esc(t.slug) + '">' +
            '<div class="tcs-pop-row-info">' +
              '<span class="tcs-pop-row-name">' + esc(t.name) + '</span>' +
              '<span class="tcs-pop-row-sub">' + esc(t.category) + (t.rank1m != null ? ' · #' + t.rank1m : '') + '</span>' +
            '</div>' +
            '<div class="tcs-pop-row-btns">' +
              '<button type="button" class="tcs-pop-tgl is-inc' + (isInc ? ' active' : '') + '" data-mode="inc" data-slug="' + esc(t.slug) + '" title="Include stocks in this theme">+</button>' +
              '<button type="button" class="tcs-pop-tgl is-exc' + (isExc ? ' active' : '') + '" data-mode="exc" data-slug="' + esc(t.slug) + '" title="Exclude stocks in this theme">−</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    pop.addEventListener('click', function (e) {
      var clr = e.target.closest('[data-act="clear"]');
      if (clr) {
        inc.clear(); exc.clear();
        onClear();
        renderList();
        return;
      }
      var btn = e.target.closest('[data-mode]');
      if (!btn) return;
      var slug = btn.getAttribute('data-slug');
      var mode = btn.getAttribute('data-mode');
      if (mode === 'inc') {
        if (inc.has(slug)) inc.delete(slug);
        else { inc.add(slug); exc.delete(slug); }
      } else {
        if (exc.has(slug)) exc.delete(slug);
        else { exc.add(slug); inc.delete(slug); }
      }
      onChange();
      renderList();
    });

    searchEl.addEventListener('input', renderList);
    renderList();
    mountPopover(pop, anchorEl);
    if (!state.ready) {
      load(false).then(function () { if (activePopover === pop) renderList(); });
    }
    setTimeout(function () { searchEl.focus(); }, 20);
  }

  function renderActiveFilterChips(containerEl, opts) {
    if (!containerEl) return;
    var inc = opts.include;
    var exc = opts.exclude;
    var hasAny = (inc && inc.size > 0) || (exc && exc.size > 0);
    if (!hasAny) {
      containerEl.innerHTML = '';
      containerEl.style.display = 'none';
      return;
    }
    containerEl.style.display = 'flex';
    var parts = [];
    inc.forEach(function (slug) {
      var nm = (state.themesMeta[slug] && state.themesMeta[slug].name) || slug;
      parts.push('<span class="tcs-flt-chip is-inc"><span>+ ' + esc(nm) + '</span><button type="button" data-rm-mode="inc" data-rm-slug="' + esc(slug) + '" aria-label="Remove include filter">×</button></span>');
    });
    exc.forEach(function (slug) {
      var nm = (state.themesMeta[slug] && state.themesMeta[slug].name) || slug;
      parts.push('<span class="tcs-flt-chip is-exc"><span>− ' + esc(nm) + '</span><button type="button" data-rm-mode="exc" data-rm-slug="' + esc(slug) + '" aria-label="Remove exclude filter">×</button></span>');
    });
    parts.push('<button type="button" class="tcs-flt-clear-all" data-rm-all="1">Clear</button>');
    containerEl.innerHTML = parts.join('');
    containerEl.onclick = function (e) {
      var allBtn = e.target.closest('[data-rm-all]');
      if (allBtn) {
        inc.clear(); exc.clear();
        if (opts.onClear) opts.onClear(); else if (opts.onChange) opts.onChange();
        return;
      }
      var rm = e.target.closest('[data-rm-slug]');
      if (!rm) return;
      var sl = rm.getAttribute('data-rm-slug');
      var md = rm.getAttribute('data-rm-mode');
      if (md === 'inc') inc.delete(sl); else exc.delete(sl);
      if (opts.onChange) opts.onChange();
    };
  }

  /**
   * 2-Click Inline Theme Editor Popover (`PUT /api/v1/tcs/stock/:symbol`).
   */
  function openInlineEditor(anchorEl, symbol, opts) {
    var sym = normSym(symbol);
    if (!anchorEl || !sym) return;
    if (activePopover && activePopover.dataset.anchorId === ('edit-' + sym)) {
      closePopover();
      return;
    }
    var cur = getStockThemes(sym);
    var draftPrimary = cur ? cur.primary : '';
    var draftSec = new Set(cur ? cur.slugs.slice(1, 4) : []);

    var pop = document.createElement('div');
    pop.className = 'tcs-popover tcs-edit-pop';
    pop.dataset.anchorId = 'edit-' + sym;
    pop.innerHTML =
      '<div class="tcs-pop-hdr">' +
        '<span class="tcs-pop-title">Edit Themes · <b>' + esc(sym) + '</b></span>' +
        '<button type="button" class="tcs-pop-clear" data-act="close">✕</button>' +
      '</div>' +
      '<div class="tcs-edit-summary"></div>' +
      '<div class="tcs-pop-search-wrap">' +
        '<input type="text" class="tcs-pop-search" placeholder="Search 100 themes…" autocomplete="off" />' +
      '</div>' +
      '<div class="tcs-pop-hint"><span><b>P</b> = Primary (1)</span><span><b>S</b> = Secondary (up to 3)</span></div>' +
      '<div class="tcs-pop-list"></div>' +
      '<div class="tcs-edit-foot">' +
        '<span class="tcs-edit-msg">manual_override protected</span>' +
        '<button type="button" class="tcs-save-btn" data-act="save">Save Override</button>' +
      '</div>';

    var listEl = pop.querySelector('.tcs-pop-list');
    var sumEl = pop.querySelector('.tcs-edit-summary');
    var searchEl = pop.querySelector('.tcs-pop-search');
    var msgEl = pop.querySelector('.tcs-edit-msg');
    var saveBtn = pop.querySelector('[data-act="save"]');

    function renderSummary() {
      var pName = draftPrimary ? ((state.themesMeta[draftPrimary] && state.themesMeta[draftPrimary].name) || draftPrimary) : 'None selected';
      var sArr = Array.from(draftSec).map(function (sl) { return (state.themesMeta[sl] && state.themesMeta[sl].name) || sl; });
      sumEl.innerHTML =
        '<div class="tcs-es-row"><span class="tcs-es-lbl is-p">Primary</span><span class="tcs-es-val">' + esc(pName) + '</span></div>' +
        (sArr.length ? '<div class="tcs-es-row"><span class="tcs-es-lbl is-s">Sec (' + sArr.length + '/3)</span><span class="tcs-es-val">' + esc(sArr.join(' · ')) + '</span></div>' : '');
      saveBtn.disabled = !draftPrimary;
    }

    function renderList() {
      var q = String(searchEl.value || '').trim().toLowerCase();
      var all = getAllThemes();
      var items = q
        ? all.filter(function (t) { return (t.name + ' ' + t.category + ' ' + t.slug).toLowerCase().indexOf(q) >= 0; })
        : all.sort(function (a, b) {
            var pa = a.slug === draftPrimary ? -2 : (draftSec.has(a.slug) ? -1 : 0);
            var pb = b.slug === draftPrimary ? -2 : (draftSec.has(b.slug) ? -1 : 0);
            if (pa !== pb) return pa - pb;
            return (a.rank1m != null ? a.rank1m : 9999) - (b.rank1m != null ? b.rank1m : 9999);
          });
      listEl.innerHTML = items.map(function (t) {
        var isP = t.slug === draftPrimary;
        var isS = draftSec.has(t.slug);
        return (
          '<div class="tcs-pop-row' + (isP ? ' is-inc' : (isS ? ' is-sec' : '')) + '">' +
            '<div class="tcs-pop-row-info">' +
              '<span class="tcs-pop-row-name">' + esc(t.name) + '</span>' +
              '<span class="tcs-pop-row-sub">' + esc(t.category) + (t.rank1m != null ? ' · #' + t.rank1m : '') + '</span>' +
            '</div>' +
            '<div class="tcs-pop-row-btns">' +
              '<button type="button" class="tcs-pop-tgl is-prim' + (isP ? ' active' : '') + '" data-edit-p="' + esc(t.slug) + '" title="Set as Primary Theme">P</button>' +
              '<button type="button" class="tcs-pop-tgl is-sec' + (isS ? ' active' : '') + '" data-edit-s="' + esc(t.slug) + '" title="Toggle Secondary Theme (max 3)">S</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');
    }

    pop.addEventListener('click', function (e) {
      if (e.target.closest('[data-act="close"]')) { closePopover(); return; }
      var pb = e.target.closest('[data-edit-p]');
      if (pb) {
        var sl = pb.getAttribute('data-edit-p');
        draftPrimary = sl;
        draftSec.delete(sl);
        renderSummary();
        renderList();
        return;
      }
      var sb = e.target.closest('[data-edit-s]');
      if (sb) {
        var ssl = sb.getAttribute('data-edit-s');
        if (ssl === draftPrimary) return;
        if (draftSec.has(ssl)) draftSec.delete(ssl);
        else if (draftSec.size < 3) draftSec.add(ssl);
        else {
          msgEl.textContent = 'Max 3 secondary themes';
          return;
        }
        msgEl.textContent = 'manual_override protected';
        renderSummary();
        renderList();
        return;
      }
      if (e.target.closest('[data-act="save"]')) {
        if (!draftPrimary) return;
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        var secArr = Array.from(draftSec);
        fetch('/api/v1/tcs/stock/' + encodeURIComponent(sym), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            primarySlug: draftPrimary,
            secondarySlugs: secArr,
            note: (opts && opts.note) || 'Manual inline override',
          }),
        })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (res) {
            if (!res.ok || !res.j || !res.j.success) {
              throw new Error((res.j && res.j.error) || 'Save failed');
            }
            var entry = res.j.symbolEntry || {
              primary: draftPrimary,
              themes: [draftPrimary].concat(secArr),
              sources: ['manual'].concat(secArr.map(function () { return 'manual'; })),
            };
            state.stocks[sym] = entry;
            writeCache();
            emitUpdate({ type: 'override', symbol: sym, entry: entry });
            if (typeof global.showToast === 'function') global.showToast('Saved TCS theme override for ' + sym, 'success');
            if (opts && typeof opts.onSaved === 'function') opts.onSaved(entry);
            closePopover();
          })
          .catch(function (err) {
            msgEl.textContent = (err && err.message) || 'Save failed';
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save Override';
          });
      }
    });

    searchEl.addEventListener('input', renderList);
    renderSummary();
    renderList();
    mountPopover(pop, anchorEl);
    if (!state.ready) {
      load(false).then(function () { if (activePopover === pop) { renderSummary(); renderList(); } });
    }
    setTimeout(function () { searchEl.focus(); }, 20);
  }

  var api = {
    _initialized: true,
    load: load,
    isReady: function () { return state.ready; },
    onReady: onReady,
    getStockThemes: getStockThemes,
    getThemeMeta: getThemeMeta,
    getPrimaryRank1m: getPrimaryRank1m,
    getAllThemes: getAllThemes,
    getTotalThemes: function () { return state.totalThemes; },
    matchesFilter: matchesFilter,
    rankToneClass: rankToneClass,
    healthToneClass: healthToneClass,
    openDrilldown: openDrilldown,
    renderTableCell: renderTableCell,
    renderRankBadge: renderRankBadge,
    openFilterPopover: openFilterPopover,
    renderActiveFilterChips: renderActiveFilterChips,
    openInlineEditor: openInlineEditor,
    closePopover: closePopover,
    normSym: normSym,
  };

  global.TcsStore = api;
  global.getStockThemes = function (symbol) { return api.getStockThemes(symbol); };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      ensureDelegatedClicks();
      load(false);
    });
  } else {
    ensureDelegatedClicks();
    load(false);
  }
})(window);
