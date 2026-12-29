/**
 * MomentumScan Client-Side SWR Cache, Hover/Idle Tab Prefetcher & On-Demand Script Loader
 * - Returns cached JSON responses in <1ms on tab switches while revalidating silently in the background
 * - Single-flight deduplicates concurrent identical GET requests
 * - Automatically invalidates affected domains on POST/PUT/PATCH/DELETE mutations
 * - Prefetches neighboring workspace tabs during browser idle time and on sidebar tab hover
 * - Lazily loads SheetJS (XLSX) on demand when Export to Excel is clicked
 */
(function initMomentumTabSwr(global) {
  'use strict';

  if (global.TabSWR && global.TabSWR._initialized) return;

  // ── 1. On-Demand SheetJS (XLSX) Loader (~430 KB deferred off initial boot) ──
  var xlsxLoadPromise = null;
  function ensureXlsxLoaded() {
    if (typeof global.XLSX !== 'undefined') return Promise.resolve(global.XLSX);
    if (xlsxLoadPromise) return xlsxLoadPromise;
    xlsxLoadPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.crossOrigin = 'anonymous';
      s.async = true;
      s.onload = function () {
        if (typeof global.XLSX !== 'undefined') resolve(global.XLSX);
        else { xlsxLoadPromise = null; reject(new Error('XLSX failed to initialize')); }
      };
      s.onerror = function () {
        xlsxLoadPromise = null;
        reject(new Error('Failed to load XLSX script'));
      };
      document.head.appendChild(s);
    });
    return xlsxLoadPromise;
  }
  global.ensureXlsxLoaded = ensureXlsxLoaded;

  // ── 2. Client SWR Policy Table ──
  var SWR_RULES = [
    { re: /^\/api(?:\/v1)?\/dashboard\/command-center$/i, domain: 'dashboard', freshMs: 30000, staleMs: 600000, persist: true },
    { re: /^\/api(?:\/v1)?\/breadth-latest$/i, domain: 'breadth', freshMs: 30000, staleMs: 600000, persist: true },
    { re: /^\/api(?:\/v1)?\/fear-greed-index$/i, domain: 'breadth', freshMs: 45000, staleMs: 600000, persist: true },
    { re: /^\/api(?:\/v1)?\/rrg\/terminal$/i, domain: 'rrg', freshMs: 90000, staleMs: 900000, persist: true },
    { re: /^\/api(?:\/v1)?\/rrg\/money-flow$/i, domain: 'rrg', freshMs: 90000, staleMs: 900000, persist: true },
    { re: /^\/api(?:\/v1)?\/news\/terminal$/i, domain: 'news', freshMs: 45000, staleMs: 600000, persist: true },
    { re: /^\/api(?:\/v1)?\/(?:screener\/)?scan$/i, domain: 'screener', freshMs: 45000, staleMs: 900000, persist: false },
    { re: /^\/api(?:\/v1)?\/bull_snort\/(?:screen|performance\/summary)$/i, domain: 'bull-snort', freshMs: 60000, staleMs: 900000, persist: true },
    { re: /^\/api(?:\/v1)?\/scores$/i, domain: 'mcs', freshMs: 90000, staleMs: 900000, persist: false },
    { re: /^\/api(?:\/v1)?\/score\/sector_momentum$/i, domain: 'mcs', freshMs: 90000, staleMs: 900000, persist: true },
    { re: /^\/api(?:\/v1)?\/myb\/screen$/i, domain: 'myb', freshMs: 60000, staleMs: 900000, persist: true },
    { re: /^\/api(?:\/v1)?\/ep\/(?:today|themes|sector-rotation|watchlist)$/i, domain: 'ep', freshMs: 45000, staleMs: 900000, persist: true },
    { re: /^\/api(?:\/v1)?\/ipo$/i, domain: 'ipo', freshMs: 60000, staleMs: 900000, persist: false },
    { re: /^\/api(?:\/v1)?\/intraday\/cockpit$/i, domain: 'intraday', freshMs: 15000, staleMs: 300000, persist: false },
    { re: /^\/api(?:\/v1)?\/chart\/(?:candles|events|intel)\//i, domain: 'charts', freshMs: 30000, staleMs: 600000, persist: false },
    { re: /^\/api(?:\/v1)?\/watchlist(?:\/lists)?$/i, domain: 'watchlist', freshMs: 25000, staleMs: 180000, persist: false },
    { re: /^\/api(?:\/v1)?\/journal(?:\/summary)?$/i, domain: 'journal', freshMs: 25000, staleMs: 180000, persist: false },
    { re: /^\/api(?:\/v1)?\/alerts$/i, domain: 'alerts', freshMs: 25000, staleMs: 180000, persist: false }
  ];

  var MUTATION_MAP = [
    { re: /^\/api(?:\/v1)?\/watchlist/i, domains: ['watchlist', 'dashboard'] },
    { re: /^\/api(?:\/v1)?\/journal/i, domains: ['journal'] },
    { re: /^\/api(?:\/v1)?\/alerts/i, domains: ['alerts'] },
    { re: /^\/api(?:\/v1)?\/ep\//i, domains: ['ep', 'dashboard'] },
    { re: /^\/api(?:\/v1)?\/myb\//i, domains: ['myb', 'dashboard'] },
    { re: /^\/api(?:\/v1)?\/ipo\//i, domains: ['ipo'] },
    { re: /^\/api(?:\/v1)?\/score/i, domains: ['mcs'] },
    { re: /^\/api(?:\/v1)?\/bull_snort/i, domains: ['bull-snort'] },
    { re: /^\/api(?:\/v1)?\/rrg/i, domains: ['rrg'] },
    { re: /^\/api(?:\/v1)?\/dashboard\/command-center\/ai-score/i, domains: ['dashboard'] },
    { re: /^\/api(?:\/v1)?\/breadth/i, domains: ['breadth', 'dashboard'] },
    { re: /^\/api(?:\/v1)?\/screener\/refresh/i, domains: ['screener', 'dashboard', 'breadth'] },
    { re: /^\/api(?:\/v1)?\/intraday\/strong-start-tracker/i, domains: ['intraday'] },
    { re: /^\/api(?:\/v1)?\/theme-radar\/warmup/i, domains: ['theme-radar'] },
    { re: /^\/api(?:\/v1)?\/theme-radar\/custom-themes/i, domains: ['theme-radar'] },
    { re: /^\/api(?:\/v1)?\/theme-radar\/snapshots/i, domains: ['theme-radar'] },
    { re: /^\/api(?:\/v1)?\/theme-radar\/alerts/i, domains: ['theme-radar', 'alerts'] }
  ];

  var TAB_PREFETCH_ENDPOINTS = {
    'dashboard': ['/api/dashboard/command-center', '/api/breadth-latest', '/api/fear-greed-index'],
    'rrg': ['/api/v1/rrg/terminal?mode=sectors&benchmark=nifty_50&timeframe=weekly&window=4', '/api/rrg/money-flow'],
    'newsdesk': ['/api/news/terminal?category=all&limit=40'],
    'screener': ['/api/scan'],
    'bull-snort': ['/api/v1/bull_snort/screen', '/api/v1/bull_snort/performance/summary'],
    'momentum-score': ['/api/v1/scores?limit=5000', '/api/v1/score/sector_momentum'],
    'myb': ['/api/v1/myb/screen'],
    'ep': ['/api/v1/ep/today', '/api/v1/ep/watchlist', '/api/v1/ep/themes', '/api/v1/ep/sector-rotation'],
    'ipo': ['/api/v1/ipo?limit=500&sort_by=swing_score&order=desc'],
    'intraday': ['/api/v1/intraday/cockpit'],
    'watchlist': ['/api/v1/watchlist/lists', '/api/v1/watchlist', '/api/v1/journal', '/api/alerts?active_only=true']
  };

  var memCache = new Map();      // cacheKey -> { text, ts, domain }
  var inFlight = new Map();      // cacheKey -> Promise<string>
  var SS_PREFIX = 'ms_swr_v1:';
  var MAX_MEM_ENTRIES = 120;
  var MAX_SS_BYTES = 110000;

  function findRule(pathname) {
    for (var i = 0; i < SWR_RULES.length; i++) {
      if (SWR_RULES[i].re.test(pathname)) return SWR_RULES[i];
    }
    return null;
  }

  function normalizeUrl(rawUrl) {
    try {
      var u = new URL(rawUrl, global.location.origin);
      if (u.origin !== global.location.origin) return null;
      var path = u.pathname;
      var rule = findRule(path);
      if (!rule) return null;

      var force =
        u.searchParams.get('force') === '1' ||
        u.searchParams.get('force') === 'true' ||
        u.searchParams.get('refresh') === '1' ||
        u.searchParams.get('refresh') === 'true' ||
        u.searchParams.get('force_refresh') === '1' ||
        u.searchParams.get('force_refresh') === 'true' ||
        u.searchParams.get('evaluate') === '1';

      // Build normalized key (ignoring _ timestamp cache-buster & /v1 alias)
      var normPath = path.replace(/^\/api\/v1\//i, '/api/').toLowerCase();
      var pairs = [];
      u.searchParams.forEach(function (val, key) {
        if (key === '_' || key === 'force' || key === 'refresh' || key === 'force_refresh') return;
        pairs.push(key + '=' + val);
      });
      pairs.sort();
      var cacheKey = rule.domain + ':' + normPath + (pairs.length ? '?' + pairs.join('&') : '');
      return { rule: rule, cacheKey: cacheKey, force: force, pathname: path };
    } catch (_) {
      return null;
    }
  }

  function readSession(cacheKey) {
    try {
      var raw = global.sessionStorage && global.sessionStorage.getItem(SS_PREFIX + cacheKey);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed.text === 'string' && typeof parsed.ts === 'number') {
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function writeSession(cacheKey, text, ts, domain) {
    try {
      if (!global.sessionStorage || text.length > MAX_SS_BYTES) return;
      global.sessionStorage.setItem(SS_PREFIX + cacheKey, JSON.stringify({ text: text, ts: ts, domain: domain }));
    } catch (_) {
      // Quota exceeded — silently skip session mirror
    }
  }

  function getCachedEntry(cacheKey, persist) {
    var hit = memCache.get(cacheKey);
    if (hit) return hit;
    if (persist) {
      var ss = readSession(cacheKey);
      if (ss) {
        memCache.set(cacheKey, ss);
        return ss;
      }
    }
    return null;
  }

  function setCachedEntry(cacheKey, text, domain, persist) {
    var ts = Date.now();
    if (memCache.size >= MAX_MEM_ENTRIES && !memCache.has(cacheKey)) {
      var firstKey = memCache.keys().next().value;
      if (firstKey) memCache.delete(firstKey);
    }
    memCache.set(cacheKey, { text: text, ts: ts, domain: domain });
    if (persist) writeSession(cacheKey, text, ts, domain);
  }

  function invalidateDomains(domains) {
    if (!Array.isArray(domains) || domains.length === 0) return;
    memCache.forEach(function (val, key) {
      if (domains.indexOf(val.domain) !== -1) memCache.delete(key);
    });
    try {
      if (global.sessionStorage) {
        var toDel = [];
        for (var i = 0; i < global.sessionStorage.length; i++) {
          var k = global.sessionStorage.key(i);
          if (!k || k.indexOf(SS_PREFIX) !== 0) continue;
          for (var j = 0; j < domains.length; j++) {
            if (k.indexOf(SS_PREFIX + domains[j] + ':') === 0) {
              toDel.push(k);
              break;
            }
          }
        }
        for (var d = 0; d < toDel.length; d++) global.sessionStorage.removeItem(toDel[d]);
      }
    } catch (_) {}
  }

  function makeJsonResponse(text, cacheState) {
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Client-SWR': cacheState
      }
    });
  }

  // ── 3. Wrap window.fetch with Client SWR + Single-Flight Deduplication ──
  var baseFetch = typeof global.fetch === 'function' ? global.fetch.bind(global) : null;

  function fetchAndCache(input, init, meta) {
    if (!meta.force) {
      var existing = inFlight.get(meta.cacheKey);
      if (existing) {
        return existing.then(function (result) {
          return result.ok && result.text != null
            ? makeJsonResponse(result.text, 'coalesced')
            : result.fallbackRes.clone();
        });
      }
    }

    var flight = baseFetch(input, init).then(function (res) {
      if (!res || !res.ok) {
        return { ok: false, text: null, fallbackRes: res };
      }
      var ct = (res.headers && res.headers.get('content-type')) || '';
      if (ct.indexOf('application/json') === -1) {
        return { ok: false, text: null, fallbackRes: res };
      }
      return res.text().then(function (text) {
        try {
          var isPartial = text && (text.indexOf('"isPartial":true') !== -1 || text.indexOf('"isPartial": true') !== -1);
          if (text && !isPartial && text.indexOf('"success":false') === -1 && text.indexOf('"success": false') === -1) {
            setCachedEntry(meta.cacheKey, text, meta.rule.domain, meta.rule.persist);
          }
        } catch (_) {}
        return { ok: true, text: text, fallbackRes: null };
      });
    });

    inFlight.set(meta.cacheKey, flight);
    flight.catch(function () {}).finally(function () {
      inFlight.delete(meta.cacheKey);
    });

    return flight.then(function (result) {
      return result.ok && result.text != null
        ? makeJsonResponse(result.text, 'miss')
        : result.fallbackRes;
    });
  }

  if (baseFetch && typeof Response !== 'undefined') {
    var swrFetchImpl = function swrFetch(input, init) {
      var method = (init && init.method ? String(init.method) : (input && input.method ? String(input.method) : 'GET')).toUpperCase();
      var rawUrl = typeof input === 'string' ? input : (input && input.url ? input.url : '');

      // Invalidate affected cache domains on mutations
      if (method !== 'GET' && method !== 'HEAD' && rawUrl) {
        try {
          var mu = new URL(rawUrl, global.location.origin);
          if (mu.origin === global.location.origin) {
            for (var m = 0; m < MUTATION_MAP.length; m++) {
              if (MUTATION_MAP[m].re.test(mu.pathname)) {
                var doms = MUTATION_MAP[m].domains;
                return baseFetch(input, init).then(function (res) {
                  if (res && res.ok) invalidateDomains(doms);
                  return res;
                });
              }
            }
          }
        } catch (_) {}
        return baseFetch(input, init);
      }

      if (method !== 'GET' || !rawUrl) {
        return baseFetch(input, init);
      }

      var meta = normalizeUrl(rawUrl);
      if (!meta) return baseFetch(input, init);

      var bypassHeader = false;
      try {
        if (init && init.cache === 'no-store') bypassHeader = true;
        if (init && init.headers) {
          if (typeof init.headers.get === 'function') {
            bypassHeader = bypassHeader || init.headers.get('x-swr-bypass') === '1';
          } else {
            bypassHeader = bypassHeader || init.headers['x-swr-bypass'] === '1' || init.headers['X-SWR-Bypass'] === '1';
          }
        }
      } catch (_) {}
      if (bypassHeader) {
        meta.force = true;
      }

      if (!meta.force) {
        var entry = getCachedEntry(meta.cacheKey, meta.rule.persist);
        var entryIsPartial = entry && entry.text && (entry.text.indexOf('"isPartial":true') !== -1 || entry.text.indexOf('"isPartial": true') !== -1);
        if (entry && !entryIsPartial) {
          var age = Date.now() - entry.ts;
          if (age <= meta.rule.freshMs) {
            return Promise.resolve(makeJsonResponse(entry.text, 'hit'));
          }
          if (age <= meta.rule.staleMs) {
            // Stale-While-Revalidate: resolve IMMEDIATELY and refresh silently in background
            fetchAndCache(input, init, meta).catch(function () {});
            return Promise.resolve(makeJsonResponse(entry.text, 'stale'));
          }
        }
      }

      return fetchAndCache(input, init, meta);
    };
    if (typeof global.__safeSetWindowFetch === 'function') {
      global.__safeSetWindowFetch(swrFetchImpl);
    } else {
      try {
        global.fetch = swrFetchImpl;
      } catch (_) {
        try {
          Object.defineProperty(global, 'fetch', { value: swrFetchImpl, writable: true, configurable: true, enumerable: true });
        } catch (__) {
          // window.fetch is non-configurable getter in this environment; skip fetch wrapping safely
        }
      }
    }
  }

  // ── 4. Prefetching Helpers (Idle Queue + Sidebar Tab Hover Intent) ──
  var prefetchedTabs = new Set();

  function prefetchUrl(url) {
    if (!baseFetch) return Promise.resolve();
    var meta = normalizeUrl(url);
    if (!meta) return Promise.resolve();
    var existing = getCachedEntry(meta.cacheKey, meta.rule.persist);
    if (existing && (Date.now() - existing.ts) <= meta.rule.freshMs) {
      return Promise.resolve();
    }
    return fetchAndCache(url, { method: 'GET' }, meta).catch(function () {});
  }

  function prefetchTab(viewName) {
    var urls = TAB_PREFETCH_ENDPOINTS[viewName];
    if (!urls || urls.length === 0) return;
    if (prefetchedTabs.has(viewName)) return;
    prefetchedTabs.add(viewName);
    for (var i = 0; i < urls.length; i++) {
      prefetchUrl(urls[i]);
    }
  }

  function bindHoverPrefetch() {
    var tabs = document.querySelectorAll('.workspace-tab[data-view]');
    for (var i = 0; i < tabs.length; i++) {
      (function (tab) {
        var view = tab.getAttribute('data-view');
        if (!view || !TAB_PREFETCH_ENDPOINTS[view]) return;
        tab.addEventListener('pointerenter', function () {
          prefetchTab(view);
        }, { passive: true, once: true });
      })(tabs[i]);
    }
  }

  function startIdlePrefetchQueue() {
    // Respect Save-Data or slow 2G connections
    try {
      var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) {
        return;
      }
    } catch (_) {}

    // Skip background prefetching on dedicated single-ticker chart tabs so chart candles/intel get 100% bandwidth
    try {
      var params = new URLSearchParams(global.location.search || '');
      var pathIsCharts = (global.location.pathname || '').indexOf('/chart') === 0;
      if (pathIsCharts || params.get('view') === 'charts') {
        return;
      }
    } catch (_) {}

    // Hover-intent handles all tabs instantly; idle queue warms only lightweight top-priority screens
    var queue = ['dashboard', 'ep'];
    var idx = 0;

    function runNext() {
      if (idx >= queue.length) return;
      if (document.hidden) {
        setTimeout(runNext, 3000);
        return;
      }
      var view = queue[idx++];
      var active = document.querySelector('.workspace-tab.active');
      if (active && active.getAttribute('data-view') === view) {
        setTimeout(runNext, 250);
        return;
      }
      prefetchTab(view);
      var schedule = global.requestIdleCallback
        ? function (fn) { global.requestIdleCallback(fn, { timeout: 2000 }); }
        : function (fn) { setTimeout(fn, 900); };
      setTimeout(function () { schedule(runNext); }, 1200);
    }

    // Begin gentle idle prefetching ~6.5s after initial load so active workspace boots completely uncontested
    setTimeout(function () {
      if (global.requestIdleCallback) {
        global.requestIdleCallback(runNext, { timeout: 2500 });
      } else {
        runNext();
      }
    }, 6500);
  }

  function boot() {
    bindHoverPrefetch();
    startIdlePrefetchQueue();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  global.TabSWR = {
    _initialized: true,
    prefetchTab: prefetchTab,
    prefetchUrl: prefetchUrl,
    invalidate: invalidateDomains,
    clearAll: function () {
      memCache.clear();
      prefetchedTabs.clear();
    },
    stats: function () {
      return { entries: memCache.size, inFlight: inFlight.size };
    }
  };
})(window);
