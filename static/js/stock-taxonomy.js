/**
 * MomentumScan — Shared Client Stock Taxonomy Store & UI Helpers
 * Single frontend source of truth backed by GET /api/taxonomy (TradingView India, 6h cache).
 * Exposes window.StockTaxonomy with:
 *   - load(force) / isReady() / onReady(fn)
 *   - getMeta(symbol) -> { r: rrgSector, s: tvSector, i: tvIndustry, o?: 1, n?: reason } | null
 *   - getSectors() / getIndustriesForSector(sector)
 *   - matchesFilter(symbol, sectorFilter, industryFilter, fallbackSector)
 *   - renderInline(symbol, opts)      -> compact unboxed "RRG · TV Industry" HTML
 *   - renderCell(symbol, opts)        -> stacked table cell HTML
 *   - renderBreadcrumb(symbol, opts)  -> 3-tier "RRG / TV Sector / TV Industry" HTML
 *   - populateIndustrySelect(sel, sectorVal, selectedIndustry, rowSymbols?)
 *   - hydrateDom(root)                -> updates all [data-tax-slot] nodes once loaded
 *   - navigateToIndustry(sector, industry) -> jumps to RRG Sector Revenue filtered view
 */
(function (global) {
  'use strict';

  if (global.StockTaxonomy && global.StockTaxonomy._initialized) return;

  var STORAGE_KEY = 'ms_stock_taxonomy_v1';
  var TTL_MS = 6 * 60 * 60 * 1000;
  var API_URL = '/api/taxonomy';

  var state = {
    ready: false,
    loading: false,
    bySymbol: Object.create(null),
    sectors: [],
    allIndustries: [],
    generatedAt: null,
    totalSymbols: 0,
    totalIndustries: 0,
    listeners: [],
    inFlight: null
  };

  function cleanSymbol(raw) {
    if (!raw) return '';
    return String(raw)
      .trim()
      .toUpperCase()
      .replace(/^NSE:/, '')
      .replace(/^BSE:/, '')
      .replace(/\.NS$/, '')
      .replace(/\.BO$/, '');
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function rebuildIndex(snapshot) {
    var bySym = Object.create(null);
    var src = snapshot && snapshot.bySymbol ? snapshot.bySymbol : {};
    var keys = Object.keys(src);
    for (var k = 0; k < keys.length; k++) {
      var sym = cleanSymbol(keys[k]);
      if (sym) bySym[sym] = src[keys[k]];
    }
    state.bySymbol = bySym;
    state.sectors = Array.isArray(snapshot && snapshot.sectors) ? snapshot.sectors : [];
    state.generatedAt = (snapshot && snapshot.generatedAt) || null;
    state.totalSymbols = (snapshot && snapshot.totalSymbols) || keys.length;
    state.totalIndustries = (snapshot && snapshot.totalIndustries) || 0;

    // Flat sorted list of unique industries across all sectors
    var indMap = Object.create(null);
    for (var s = 0; s < state.sectors.length; s++) {
      var sec = state.sectors[s];
      var inds = Array.isArray(sec.industries) ? sec.industries : [];
      for (var j = 0; j < inds.length; j++) {
        var item = inds[j];
        var existing = indMap[item.name];
        if (existing) {
          existing.count += item.count || 0;
        } else {
          indMap[item.name] = {
            name: item.name,
            tvSector: item.tvSector || '',
            rrgSector: sec.name,
            count: item.count || 0
          };
        }
      }
    }
    state.allIndustries = Object.keys(indMap)
      .map(function (n) { return indMap[n]; })
      .sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name); });

    state.ready = true;
  }

  function readSessionCache() {
    try {
      var raw = global.sessionStorage && global.sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.savedAt || !parsed.snapshot || !parsed.snapshot.bySymbol) return null;
      if (Date.now() - parsed.savedAt > TTL_MS) return null;
      return parsed.snapshot;
    } catch (_err) {
      return null;
    }
  }

  function writeSessionCache(snapshot) {
    try {
      if (!global.sessionStorage || !snapshot || !snapshot.bySymbol) return;
      global.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
        savedAt: Date.now(),
        snapshot: snapshot
      }));
    } catch (_err) {
      // Ignore quota exceeded
    }
  }

  function notifyReady() {
    try {
      hydrateDom(document);
    } catch (_e) {}
    var listeners = state.listeners.slice();
    state.listeners.length = 0;
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](api); } catch (_e2) {}
    }
    try {
      global.dispatchEvent(new CustomEvent('taxonomy:ready', { detail: { totalSymbols: state.totalSymbols, totalIndustries: state.totalIndustries } }));
    } catch (_e3) {}
  }

  function load(force) {
    if (!force && state.ready) return Promise.resolve(api);
    if (!force) {
      var cached = readSessionCache();
      if (cached) {
        rebuildIndex(cached);
        notifyReady();
        return Promise.resolve(api);
      }
    }
    if (state.inFlight) return state.inFlight;
    state.loading = true;
    var url = force ? API_URL + '?force=1' : API_URL;
    state.inFlight = fetch(url, { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) {
        if (json && json.bySymbol) {
          rebuildIndex(json);
          writeSessionCache(json);
          notifyReady();
        }
        return api;
      })
      .catch(function (err) {
        if (global.console && global.console.warn) {
          global.console.warn('[StockTaxonomy] Load failed:', err && err.message ? err.message : err);
        }
        return api;
      })
      .finally(function () {
        state.loading = false;
        state.inFlight = null;
      });
    return state.inFlight;
  }

  function getMeta(symbol) {
    var sym = cleanSymbol(symbol);
    if (!sym) return null;
    return state.bySymbol[sym] || null;
  }

  function getSectors() {
    return state.sectors.slice();
  }

  function getIndustriesForSector(sectorVal) {
    var norm = String(sectorVal || '').trim();
    if (!norm || norm.toUpperCase() === 'ALL') return state.allIndustries.slice();
    var low = norm.toLowerCase();
    for (var i = 0; i < state.sectors.length; i++) {
      if (state.sectors[i].name.toLowerCase() === low) {
        return (state.sectors[i].industries || []).map(function (ind) {
          return {
            name: ind.name,
            tvSector: ind.tvSector || '',
            rrgSector: state.sectors[i].name,
            count: ind.count || 0
          };
        });
      }
    }
    return state.allIndustries.slice();
  }

  function matchesFilter(symbol, sectorFilter, industryFilter, fallbackSector) {
    var secF = String(sectorFilter || '').trim();
    var indF = String(industryFilter || '').trim();
    var secActive = secF && secF.toUpperCase() !== 'ALL';
    var indActive = indF && indF.toUpperCase() !== 'ALL';
    if (!secActive && !indActive) return true;

    var meta = getMeta(symbol);
    var rowSec = (meta && meta.r) || String(fallbackSector || '').trim();
    var rowInd = (meta && meta.i) || '';

    if (secActive && rowSec.toLowerCase() !== secF.toLowerCase()) return false;
    if (indActive && rowInd.toLowerCase() !== indF.toLowerCase()) return false;
    return true;
  }

  function formatInlineText(symbol, fallbackSector) {
    var meta = getMeta(symbol);
    if (!meta) {
      return fallbackSector ? String(fallbackSector) : 'Unclassified';
    }
    if (!meta.i || meta.i === meta.r) return meta.r;
    return meta.r + ' · ' + meta.i;
  }

  function buildTooltipTitle(symbol, meta) {
    if (!meta) return '';
    var parts = ['RRG: ' + meta.r];
    if (meta.s) parts.push('TV Sector: ' + meta.s);
    if (meta.i) parts.push('TV Industry: ' + meta.i);
    if (meta.o && meta.n) parts.push(meta.n);
    return parts.join(' → ');
  }

  function renderInline(symbol, opts) {
    opts = opts || {};
    var sym = cleanSymbol(symbol);
    var meta = getMeta(sym);
    var fallback = opts.fallbackSector || '';
    var cls = opts.block ? 'ms-tax-block' : 'ms-tax-inline';
    if (opts.className) cls += ' ' + opts.className;
    var sep = opts.separator || '·';

    if (!meta) {
      var fbText = fallback ? escapeHtml(fallback) : (state.ready ? 'Unclassified' : '\u00A0');
      var fbCls = fallback ? 'ms-tax-sector' : 'ms-tax-unclassified';
      return '<span class="' + cls + '" data-tax-slot="' + escapeHtml(sym) + '" data-tax-mode="' + (opts.block ? 'block' : 'inline') + '"' +
        (fallback ? ' data-tax-fallback="' + escapeHtml(fallback) + '"' : '') +
        (opts.clickable ? ' data-tax-clickable="1"' : '') +
        '><span class="' + fbCls + '">' + fbText + '</span></span>';
    }

    var titleAttr = ' title="' + escapeHtml(buildTooltipTitle(sym, meta)) + '"';
    var mark = meta.o ? '<span class="ms-tax-override-mark" aria-label="Reclassified">*</span>' : '';
    var indHtml = meta.i && meta.i !== meta.r
      ? '<span class="ms-tax-sep" aria-hidden="true">' + escapeHtml(sep) + '</span>' +
        '<span class="ms-tax-industry">' + escapeHtml(meta.i) + '</span>'
      : '';

    return '<span class="' + cls + '" data-tax-slot="' + escapeHtml(sym) + '" data-tax-symbol="' + escapeHtml(sym) + '" data-tax-mode="' + (opts.block ? 'block' : 'inline') + '"' +
      (fallback ? ' data-tax-fallback="' + escapeHtml(fallback) + '"' : '') +
      (opts.clickable ? ' data-tax-clickable="1"' : '') +
      titleAttr + '>' +
      '<span class="ms-tax-sector">' + escapeHtml(meta.r) + '</span>' +
      indHtml + mark + '</span>';
  }

  function renderCell(symbol, opts) {
    opts = opts || {};
    var sym = cleanSymbol(symbol);
    var meta = getMeta(sym);
    var fallback = opts.fallbackSector || '';
    if (!meta) {
      var fbText = fallback ? escapeHtml(fallback) : (state.ready ? 'Unclassified' : '—');
      return '<span class="ms-tax-cell" data-tax-slot="' + escapeHtml(sym) + '" data-tax-mode="cell"' +
        (fallback ? ' data-tax-fallback="' + escapeHtml(fallback) + '"' : '') +
        '><span class="ms-tax-sector' + (fallback ? '' : ' ms-tax-unclassified') + '">' + fbText + '</span></span>';
    }

    var mark = meta.o ? '<span class="ms-tax-override-mark" aria-label="Reclassified">*</span>' : '';
    return '<span class="ms-tax-cell" data-tax-slot="' + escapeHtml(sym) + '" data-tax-symbol="' + escapeHtml(sym) + '" data-tax-mode="cell"' +
      (fallback ? ' data-tax-fallback="' + escapeHtml(fallback) + '"' : '') +
      ' title="' + escapeHtml(buildTooltipTitle(sym, meta)) + '">' +
      '<span class="ms-tax-sector">' + escapeHtml(meta.r) + mark + '</span>' +
      '<span class="ms-tax-industry">' + escapeHtml(meta.i || meta.s || '') + '</span>' +
      '</span>';
  }

  function renderBreadcrumb(symbol, opts) {
    opts = opts || {};
    var sym = cleanSymbol(symbol);
    var meta = getMeta(sym);
    var fallback = opts.fallbackSector || '';
    var clickable = opts.clickable !== false;

    if (!meta) {
      var fb = fallback ? escapeHtml(fallback) : (state.ready ? 'Unclassified' : '\u00A0');
      return '<span class="ms-tax-breadcrumb" data-tax-slot="' + escapeHtml(sym) + '" data-tax-mode="breadcrumb"' +
        (fallback ? ' data-tax-fallback="' + escapeHtml(fallback) + '"' : '') +
        '><span class="ms-tax-crumb-tv">' + fb + '</span></span>';
    }

    var rrgNode = clickable
      ? '<button type="button" class="ms-tax-link ms-tax-crumb-rrg" data-tax-jump-sector="' + escapeHtml(meta.r) + '">' + escapeHtml(meta.r) + '</button>'
      : '<span class="ms-tax-crumb-rrg">' + escapeHtml(meta.r) + '</span>';

    var indNode = clickable && meta.i
      ? '<button type="button" class="ms-tax-link ms-tax-crumb-ind" data-tax-jump-sector="' + escapeHtml(meta.r) + '" data-tax-jump-industry="' + escapeHtml(meta.i) + '">' + escapeHtml(meta.i) + '</button>'
      : '<span class="ms-tax-crumb-ind">' + escapeHtml(meta.i || '') + '</span>';

    var tvPart = meta.s && meta.s !== meta.r
      ? '<span class="ms-tax-sep" aria-hidden="true">/</span><span class="ms-tax-crumb-tv">' + escapeHtml(meta.s) + '</span>'
      : '';

    var indPart = meta.i && meta.i !== meta.s
      ? '<span class="ms-tax-sep" aria-hidden="true">/</span>' + indNode
      : (meta.i ? '<span class="ms-tax-sep" aria-hidden="true">/</span>' + indNode : '');

    var notePart = meta.o
      ? '<span class="ms-tax-crumb-note" title="' + escapeHtml(meta.n || 'India-specific classification override') + '">· Reclassified</span>'
      : '';

    return '<span class="ms-tax-breadcrumb" data-tax-slot="' + escapeHtml(sym) + '" data-tax-symbol="' + escapeHtml(sym) + '" data-tax-mode="breadcrumb"' +
      ' title="' + escapeHtml(buildTooltipTitle(sym, meta)) + '">' +
      rrgNode + tvPart + indPart + notePart + '</span>';
  }

  function populateSectorSelect(selectEl, selectedValue, opts) {
    if (!selectEl) return;
    opts = opts || {};
    var current = selectedValue != null ? String(selectedValue) : (selectEl.value || 'ALL');
    var allLabel = opts.allLabel || 'All Sectors';
    var counts = opts.countsBySector || null;
    var list = state.sectors.length
      ? state.sectors.map(function (s) {
          return { name: s.name, count: counts ? (counts[s.name] || 0) : s.count };
        })
      : (counts ? Object.keys(counts).sort().map(function (n) { return { name: n, count: counts[n] }; }) : []);

    var html = '<option value="ALL">' + escapeHtml(allLabel) + '</option>';
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (counts && !item.count && item.name !== current) continue;
      var sel = item.name.toLowerCase() === current.toLowerCase() ? ' selected' : '';
      html += '<option value="' + escapeHtml(item.name) + '"' + sel + '>' +
        escapeHtml(item.name) + ' (' + item.count + ')</option>';
    }
    selectEl.innerHTML = html;
    selectEl.classList.toggle('has-value', current && current.toUpperCase() !== 'ALL');
  }

  function populateIndustrySelect(selectEl, sectorVal, selectedIndustry, opts) {
    if (!selectEl) return;
    opts = opts || {};
    var current = selectedIndustry != null ? String(selectedIndustry) : (selectEl.value || 'ALL');
    var allLabel = opts.allLabel || 'All Industries';
    var counts = opts.countsByIndustry || null;
    var list = [];

    if (counts) {
      list = Object.keys(counts)
        .filter(function (k) { return k && (counts[k] > 0 || k === current); })
        .map(function (name) { return { name: name, count: counts[name] || 0 }; })
        .sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name); });
    } else {
      list = getIndustriesForSector(sectorVal);
    }

    var stillValid = current.toUpperCase() === 'ALL' || list.some(function (it) {
      return it.name.toLowerCase() === current.toLowerCase();
    });
    if (!stillValid) current = 'ALL';

    var html = '<option value="ALL">' + escapeHtml(allLabel) + (list.length ? ' (' + list.length + ')' : '') + '</option>';
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var sel = item.name.toLowerCase() === current.toLowerCase() ? ' selected' : '';
      html += '<option value="' + escapeHtml(item.name) + '"' + sel + '>' +
        escapeHtml(item.name) + ' (' + item.count + ')</option>';
    }
    selectEl.innerHTML = html;
    selectEl.value = current;
    selectEl.classList.toggle('has-value', current && current.toUpperCase() !== 'ALL');
    return current;
  }

  function countRowsByTaxonomy(rows, getSymbolFn, getFallbackSectorFn) {
    var bySector = Object.create(null);
    var byIndustry = Object.create(null);
    for (var i = 0; i < (rows || []).length; i++) {
      var sym = getSymbolFn(rows[i]);
      var meta = getMeta(sym);
      var sec = (meta && meta.r) || (getFallbackSectorFn ? getFallbackSectorFn(rows[i]) : '') || '';
      var ind = (meta && meta.i) || '';
      if (sec) bySector[sec] = (bySector[sec] || 0) + 1;
      if (ind) byIndustry[ind] = (byIndustry[ind] || 0) + 1;
    }
    return { bySector: bySector, byIndustry: byIndustry };
  }

  function hydrateDom(root) {
    if (!state.ready || !root || !root.querySelectorAll) return;
    var nodes = root.querySelectorAll('[data-tax-slot]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var sym = el.getAttribute('data-tax-slot');
      if (!sym) continue;
      var meta = getMeta(sym);
      if (!meta) continue;
      var mode = el.getAttribute('data-tax-mode') || 'inline';
      var fallback = el.getAttribute('data-tax-fallback') || '';
      var clickable = el.getAttribute('data-tax-clickable') === '1';

      var temp = document.createElement('div');
      if (mode === 'breadcrumb') temp.innerHTML = renderBreadcrumb(sym, { fallbackSector: fallback, clickable: true });
      else if (mode === 'cell') temp.innerHTML = renderCell(sym, { fallbackSector: fallback });
      else temp.innerHTML = renderInline(sym, { block: mode === 'block', fallbackSector: fallback, clickable: clickable });

      if (temp.firstChild && el.parentNode) {
        el.parentNode.replaceChild(temp.firstChild, el);
      }
    }
  }

  function navigateToIndustry(sector, industry) {
    if (!sector && !industry) return;
    global.__pendingRrgIndustryJump = { sector: sector || '', industry: industry || '' };
    // Switch to RRG workspace -> Sector Revenue sub-tab
    var navBtn = document.querySelector('[data-view="rrg"], #nav-rrg, .nav-item[data-tab="rrg"]');
    if (navBtn && typeof navBtn.click === 'function') {
      navBtn.click();
    } else if (typeof global.switchView === 'function') {
      global.switchView('rrg');
    }
    setTimeout(function () {
      var subTab = document.querySelector('[data-rrg-btab="revenue"]');
      if (subTab && typeof subTab.click === 'function') subTab.click();
      setTimeout(function () {
        if (global.RrgSectorRevenue && typeof global.RrgSectorRevenue.openSector === 'function') {
          global.RrgSectorRevenue.openSector(sector, industry);
        }
      }, 120);
    }, 80);
  }

  // Global delegated click handler for clickable taxonomy breadcrumbs
  document.addEventListener('click', function (ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest('[data-tax-jump-sector], [data-tax-jump-industry]') : null;
    if (!target) return;
    ev.stopPropagation();
    ev.preventDefault();
    var sec = target.getAttribute('data-tax-jump-sector') || '';
    var ind = target.getAttribute('data-tax-jump-industry') || '';
    if (global.dispatchEvent) {
      var evt = new CustomEvent('taxonomy:filter-jump', {
        cancelable: true,
        detail: { sector: sec, industry: ind, sourceEl: target }
      });
      var notCancelled = global.dispatchEvent(evt);
      if (notCancelled) {
        navigateToIndustry(sec, ind);
      }
    } else {
      navigateToIndustry(sec, ind);
    }
  });

  function onReady(fn) {
    if (typeof fn !== 'function') return;
    if (state.ready) {
      try { fn(api); } catch (_e) {}
    } else {
      state.listeners.push(fn);
    }
  }

  var api = {
    _initialized: true,
    load: load,
    isReady: function () { return state.ready; },
    onReady: onReady,
    cleanSymbol: cleanSymbol,
    getMeta: getMeta,
    getSectors: getSectors,
    getIndustriesForSector: getIndustriesForSector,
    matchesFilter: matchesFilter,
    formatInlineText: formatInlineText,
    renderInline: renderInline,
    renderCell: renderCell,
    renderBreadcrumb: renderBreadcrumb,
    populateSectorSelect: populateSectorSelect,
    populateIndustrySelect: populateIndustrySelect,
    countRowsByTaxonomy: countRowsByTaxonomy,
    hydrateDom: hydrateDom,
    navigateToIndustry: navigateToIndustry,
    stats: function () {
      return {
        ready: state.ready,
        totalSymbols: state.totalSymbols,
        totalIndustries: state.totalIndustries,
        generatedAt: state.generatedAt
      };
    }
  };

  global.StockTaxonomy = api;

  // Kick off background load immediately (served from sessionStorage cache when fresh)
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { load(false); });
  } else {
    load(false);
  }
})(window);
