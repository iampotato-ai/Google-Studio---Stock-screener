/*!
 * Actionable Notifications Center & Motion Engine (`motion-notifications-list.js`)
 * - Segmented Stock Signals vs. System tabs with live counts
 * - Opens immediately as an expanded scrollable list on bell click
 * - Single-click any stock notification -> opens in-app MomentumCharts pre-loaded with the alert queue
 * - Header "Review in Charts" batch queue launcher
 * - Per-card quick actions: Stock Inspector drawer, Smart Watchlist, and FLIP animated dismiss
 * - Preserves Dashboard Alert Rail stack toggle & Toast stack FLIP reflow
 */
(function (global) {
  'use strict';

  var MAX_ITEMS = 40;
  var STORAGE_KEY = 'astryx_notifications_v1';

  var NON_TICKER_TOKENS = {
    SUCCESS: 1, ERROR: 1, WARNING: 1, INFO: 1, UPDATE: 1, ALERT: 1, ALERTS: 1,
    SYSTEM: 1, SYNC: 1, SYNCED: 1, SAVED: 1, COPIED: 1, FAILED: 1, READY: 1,
    CLOSED: 1, OPEN: 1, LIVE: 1, DATA: 1, IPO: 1, NSE: 1, BSE: 1, CHART: 1,
    CHARTS: 1, WATCHLIST: 1, SCREENER: 1, MARKET: 1, MOMENTUM: 1, SWING: 1,
    PRICE: 1, REGIME: 1, JOURNAL: 1, DEAL: 1, DEALS: 1, KRONOS: 1, NOTICE: 1,
    LOADED: 1, REFRESHED: 1, CONNECTED: 1, OFFLINE: 1, ONLINE: 1, COMPLETE: 1,
    COMPLETED: 1, ADDED: 1, REMOVED: 1, UPDATED: 1, EXPORTED: 1, IMPORTED: 1,
    NOTIFICATION: 1, MOMENTUMSCAN: 1, TOP: 1, NEW: 1, ALL: 1, NONE: 1
  };

  var items = [];
  var isPopoverOpen = false;
  var activeTab = 'signals';
  var userPinnedTab = false;
  var unreadCount = 0;

  function prefersReducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  // ============================================================================
  // DAMPED SPRING SOLVER (for FLIP dismiss & Dashboard Alert Rail stack)
  // ============================================================================
  function solveSpring(stiffness, damping, mass) {
    var k = stiffness || 320;
    var c = damping || 26;
    var m = mass || 1;
    var dt = 1 / 120;
    var x = 0;
    var v = 0;
    var samples = [0];
    var settled = 0;
    for (var i = 1; i <= 160; i++) {
      var a = (-k * (x - 1) - c * v) / m;
      v += a * dt;
      x += v * dt;
      samples.push(x);
      if (Math.abs(1 - x) < 0.0014 && Math.abs(v) < 0.014) {
        settled++;
        if (settled >= 4) break;
      } else {
        settled = 0;
      }
    }
    samples[samples.length - 1] = 1;
    var count = Math.min(26, samples.length);
    var values = [];
    for (var j = 0; j < count; j++) {
      values.push(samples[Math.round((j / (count - 1)) * (samples.length - 1))]);
    }
    return {
      values: values,
      duration: Math.max(220, Math.min(480, Math.round((samples.length / 120) * 1000))),
    };
  }

  var SPRING_STACK = solveSpring(320, 26, 1);
  var SPRING_FLIP = solveSpring(380, 30, 1);

  function springAnimate(el, from, to, springObj, onFinish) {
    if (!el) return null;
    if (el._mnAnim) {
      try {
        el._mnAnim.cancel();
      } catch (_) {}
      el._mnAnim = null;
    }

    if (prefersReducedMotion() || typeof el.animate !== 'function') {
      el.style.transform = 'translate3d(' + (to.x || 0) + 'px, ' + (to.y || 0) + 'px, 0) scale(' + (to.scale != null ? to.scale : 1) + ')';
      el.style.opacity = String(to.opacity != null ? to.opacity : 1);
      if (onFinish) onFinish();
      return null;
    }

    var sp = springObj || SPRING_STACK;
    var vals = sp.values;
    var frames = [];
    var fx = from.x || 0, tx = to.x || 0;
    var fy = from.y || 0, ty = to.y || 0;
    var fs = from.scale != null ? from.scale : 1;
    var ts = to.scale != null ? to.scale : 1;
    var fo = from.opacity != null ? from.opacity : 1;
    var toOp = to.opacity != null ? to.opacity : 1;

    for (var i = 0; i < vals.length; i++) {
      var t = vals[i];
      var x = fx + (tx - fx) * t;
      var y = fy + (ty - fy) * t;
      var s = Math.max(0.4, fs + (ts - fs) * t);
      var o = Math.max(0, Math.min(1, fo + (toOp - fo) * Math.min(1, t * 1.15)));
      frames.push({
        transform: 'translate3d(' + x.toFixed(2) + 'px, ' + y.toFixed(2) + 'px, 0) scale(' + s.toFixed(4) + ')',
        opacity: o.toFixed(3),
      });
    }

    var anim = el.animate(frames, {
      duration: sp.duration,
      easing: 'linear',
      fill: 'forwards',
    });
    el._mnAnim = anim;
    anim.onfinish = function () {
      if (el._mnAnim !== anim) return;
      el._mnAnim = null;
      el.style.transform = '';
      el.style.opacity = '';
      try {
        anim.cancel();
      } catch (_) {}
      if (onFinish) onFinish();
    };
    return anim;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function formatRelTime(ts) {
    var diff = Math.max(0, Math.floor((Date.now() - (ts || Date.now())) / 1000));
    if (diff < 10) return 'Just now';
    if (diff < 60) return diff + 's ago';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    return Math.floor(diff / 86400) + 'd ago';
  }

  function iconForType(type, category) {
    if (category === 'signals') {
      if (type === 'deal') return 'zap';
      if (type === 'price') return 'crosshair';
      if (type === 'error' || type === 'journal') return 'alert-triangle';
      return 'trending-up';
    }
    if (type === 'success') return 'check-circle';
    if (type === 'error') return 'alert-triangle';
    if (type === 'warning') return 'alert-circle';
    if (type === 'regime') return 'activity';
    return 'bell';
  }

  // ============================================================================
  // SYMBOL NORMALIZATION, EXTRACTION & SIGNAL CLASSIFICATION
  // ============================================================================
  function normalizeSymbol(raw) {
    if (!raw) return '';
    var cleaned = String(raw)
      .split(':')
      .pop()
      .replace(/\.(NS|BO)$/i, '')
      .replace(/[^A-Z0-9&-]/gi, '')
      .trim()
      .toUpperCase();
    if (!cleaned || cleaned.length < 2 || cleaned.length > 20) return '';
    if (!/[A-Z]/.test(cleaned)) return '';
    if (NON_TICKER_TOKENS[cleaned]) return '';
    return cleaned;
  }

  function extractSymbol(entry) {
    if (!entry) return '';
    var direct = normalizeSymbol(entry.symbol || entry.ticker);
    if (direct) return direct;

    var title = String(entry.title || '');
    var message = String(entry.message || entry.body || '');

    // Pattern 1: "Swing Flip: DHOOTTRANS", "Price Alert - RELIANCE", "Bulk Deal: TCS"
    var titleMatch = title.match(/(?:Swing Flip|Price Alert|EP Surge|EP Alert|Bulk Deal|Block Deal|Breakout|Kronos|Signal|Trigger|Alert)\s*[:\-–|]\s*(?:NSE:)?([A-Z0-9&-]{2,20})/i);
    if (titleMatch && titleMatch[1]) {
      var sym1 = normalizeSymbol(titleMatch[1]);
      if (sym1) return sym1;
    }

    // Pattern 2: "NSE:SYMBOL" anywhere in title or message
    var nseMatch = (title + ' ' + message).match(/\bNSE:([A-Z0-9&-]{2,20})\b/i);
    if (nseMatch && nseMatch[1]) {
      var sym2 = normalizeSymbol(nseMatch[1]);
      if (sym2) return sym2;
    }

    // Pattern 3: Message starts with uppercase ticker + action verb
    var msgMatch = message.match(/^\s*([A-Z][A-Z0-9&-]{1,19})\s+(?:upgraded|downgraded|crossed|broke|hit|triggered|surged|flipped|closed|reclaimed|rallied|gapped|entered|exited|triggered|alert)\b/);
    if (msgMatch && msgMatch[1]) {
      var sym3 = normalizeSymbol(msgMatch[1]);
      if (sym3) return sym3;
    }

    return '';
  }

  function deriveSignalLabel(entry, symbol) {
    var rawTitle = String((entry && entry.title) || '').trim();
    if (!symbol) return rawTitle || 'System Update';

    var cleaned = rawTitle;
    if (cleaned) {
      // Remove ": SYMBOL", "- SYMBOL", "(SYMBOL)", or bare leading/trailing symbol
      var symRe = new RegExp('(?:[:\\-–|]\\s*)?(?:NSE:)?' + escapeRegex(symbol) + '(?:\\s*[:\\-–|])?', 'ig');
      cleaned = cleaned.replace(symRe, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
      cleaned = cleaned.replace(/^[:\-–|·\s]+|[:\-–|·\s]+$/g, '').trim();
    }

    if (cleaned) return cleaned;
    var t = String((entry && entry.type) || '').toLowerCase();
    if (t === 'swing') return 'Swing Flip';
    if (t === 'price') return 'Price Alert';
    if (t === 'deal') return 'Bulk Deal';
    if (t === 'kronos') return 'Kronos Signal';
    if (t === 'journal') return 'Trade Alert';
    return 'Stock Signal';
  }

  function deriveDisplayMessage(entry, symbol) {
    var msg = String((entry && (entry.message != null ? entry.message : entry.body)) || '').trim();
    if (!msg) return '';
    if (symbol) {
      // Strip redundant leading "DHOOTTRANS " so card doesn't repeat the ticker 3 times
      var leadRe = new RegExp('^(?:NSE:)?' + escapeRegex(symbol) + '(?:\\s*[:\\-–|]\\s*|\\s+)', 'i');
      if (leadRe.test(msg)) {
        var stripped = msg.replace(leadRe, '').trim();
        if (stripped) {
          msg = stripped.charAt(0).toUpperCase() + stripped.slice(1);
        }
      }
    }
    return msg;
  }

  function normalizeRecord(raw, fallbackId) {
    var title = String((raw && raw.title) || 'MomentumScan').trim();
    var message = String((raw && (raw.message != null ? raw.message : raw.body)) || '').trim();
    var type = String((raw && raw.type) || 'info').toLowerCase();
    var symbol = extractSymbol({ symbol: raw && (raw.symbol || raw.ticker), title: title, message: message });
    var category = symbol ? 'signals' : 'system';
    var tsVal = raw && raw.ts ? Number(raw.ts) : (raw && raw.firedAt ? new Date(raw.firedAt).getTime() : Date.now());
    if (!tsVal || isNaN(tsVal)) tsVal = Date.now();

    return {
      id: (raw && raw.id) || fallbackId || ('mn-' + tsVal + '-' + Math.random().toString(36).slice(2, 6)),
      category: category,
      symbol: symbol,
      signalLabel: deriveSignalLabel({ title: title, type: type }, symbol),
      title: title,
      message: message,
      displayMessage: deriveDisplayMessage({ message: message }, symbol),
      type: type,
      ts: tsVal,
    };
  }

  function getItemsByTab(tab) {
    return items.filter(function (x) { return x.category === tab; });
  }

  function getUniqueSignalSymbols() {
    var seen = {};
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.category === 'signals' && it.symbol && !seen[it.symbol]) {
        seen[it.symbol] = true;
        out.push(it.symbol);
      }
    }
    return out;
  }

  // ============================================================================
  // ACTION HANDLERS (MomentumCharts, Stock Inspector, Smart Watchlist)
  // ============================================================================
  function openNotificationChart(symbol) {
    var clean = normalizeSymbol(symbol);
    if (!clean) return;

    var uniqueSyms = getUniqueSignalSymbols();
    if (uniqueSyms.indexOf(clean) === -1) {
      uniqueSyms.unshift(clean);
    }
    var queueItems = uniqueSyms.map(function (sym) {
      return { ticker: sym, close: 0, change_pct: 0 };
    });

    togglePopover(false);

    if (typeof global.loadMomentumChartQueue === 'function') {
      global.loadMomentumChartQueue(queueItems, clean);
      return;
    }
    if (typeof global.openMomentumChart === 'function') {
      global.openMomentumChart(clean, {
        sameTab: true,
        watchlistTickers: uniqueSyms,
      });
      return;
    }
    if (typeof global.switchWorkspace === 'function') {
      global.switchWorkspace('charts');
    }
  }

  function reviewAllSignalsInCharts() {
    var uniqueSyms = getUniqueSignalSymbols();
    if (!uniqueSyms.length) return;
    openNotificationChart(uniqueSyms[0]);
    if (typeof global.showToast === 'function') {
      global.showToast(
        'Loaded ' + uniqueSyms.length + ' alerted ' + (uniqueSyms.length === 1 ? 'stock' : 'stocks') + ' into MomentumCharts',
        'success',
        'Alert Queue Ready'
      );
    }
  }

  function openNotificationInspector(symbol) {
    var clean = normalizeSymbol(symbol);
    if (!clean) return;
    togglePopover(false);
    if (typeof global.openAstryxInspector === 'function') {
      global.openAstryxInspector(clean);
    } else if (typeof global.openMomentumChart === 'function') {
      global.openMomentumChart(clean, { sameTab: true });
    }
  }

  function addNotificationToWatchlist(symbol, signalLabel) {
    var clean = normalizeSymbol(symbol);
    if (!clean) return;
    togglePopover(false);

    var sectionLbl = signalLabel || 'Swing Flips';
    if (global.SmartWatchlist && typeof global.SmartWatchlist.open === 'function') {
      global.SmartWatchlist.open({
        singleTicker: clean,
        contextOverride: {
          screenLabel: 'Alert Signals',
          prefix: 'Alerts',
          defaultWatchlistName: 'Alert Signals',
          fallbackSection: sectionLbl,
          filterLabels: [sectionLbl],
          dedicatedWatchlist: false,
        },
      });
      return;
    }
    if (typeof global.addToWatchlist === 'function') {
      global.addToWatchlist(clean);
    }
  }

  // ============================================================================
  // TOPBAR NOTIFICATION CENTER UI
  // ============================================================================
  function updateBadges() {
    var badge = document.getElementById('astryx-notif-badge');
    var headerCount = document.getElementById('mn-popover-count');
    var sigCountEl = document.getElementById('mn-tab-count-signals');
    var sysCountEl = document.getElementById('mn-tab-count-system');
    var clearBtn = document.getElementById('mn-btn-clear');
    var reviewBtn = document.getElementById('mn-btn-review-charts');
    var reviewLbl = document.getElementById('mn-btn-review-label');
    var tabSig = document.getElementById('mn-tab-signals');
    var tabSys = document.getElementById('mn-tab-system');

    var signalItems = getItemsByTab('signals');
    var systemItems = getItemsByTab('system');
    var activeItems = activeTab === 'signals' ? signalItems : systemItems;
    var uniqueSignalSyms = getUniqueSignalSymbols();

    if (badge) {
      if (unreadCount > 0) {
        badge.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
        badge.classList.remove('hidden');
      } else {
        badge.textContent = '0';
        badge.classList.add('hidden');
      }
    }
    if (headerCount) {
      headerCount.textContent = String(items.length);
    }
    if (sigCountEl) {
      sigCountEl.textContent = String(signalItems.length);
    }
    if (sysCountEl) {
      sysCountEl.textContent = String(systemItems.length);
    }
    if (tabSig && tabSys) {
      var isSig = activeTab === 'signals';
      tabSig.classList.toggle('is-active', isSig);
      tabSig.setAttribute('aria-selected', String(isSig));
      tabSys.classList.toggle('is-active', !isSig);
      tabSys.setAttribute('aria-selected', String(!isSig));
    }
    if (reviewBtn) {
      var showReview = activeTab === 'signals' && uniqueSignalSyms.length > 0;
      reviewBtn.style.display = showReview ? 'inline-flex' : 'none';
      if (reviewLbl && showReview) {
        reviewLbl.textContent = uniqueSignalSyms.length > 1
          ? 'Review in Charts (' + uniqueSignalSyms.length + ')'
          : 'Open in Charts';
      }
    }
    if (clearBtn) {
      clearBtn.style.display = activeItems.length > 0 ? 'inline-flex' : 'none';
      clearBtn.title = activeTab === 'signals'
        ? 'Clear all Stock Signals'
        : 'Clear all System notifications';
    }
  }

  function buildCardElement(item) {
    var isSignal = item.category === 'signals' && Boolean(item.symbol);
    var card = document.createElement('article');
    card.className = 'mn-notif-card mn-type-' + escapeHtml(item.type || 'info') + (isSignal ? ' mn-card-signal' : ' mn-card-system');
    card.dataset.notifId = item.id;
    card.dataset.category = item.category;
    if (isSignal) {
      card.dataset.symbol = item.symbol;
      card.setAttribute('tabindex', '0');
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', 'Open ' + item.symbol + ' in MomentumCharts — ' + item.signalLabel);
    }

    var iconName = iconForType(item.type, item.category);
    var topHtml = isSignal
      ? '<span class="mn-card-symbol">' + escapeHtml(item.symbol) + '</span>' +
        '<span class="mn-card-sep" aria-hidden="true">·</span>' +
        '<span class="mn-card-signal-label">' + escapeHtml(item.signalLabel) + '</span>' +
        '<span class="mn-card-time">' + escapeHtml(formatRelTime(item.ts)) + '</span>'
      : '<span class="mn-card-title">' + escapeHtml(item.title || 'Update') + '</span>' +
        '<span class="mn-card-time">' + escapeHtml(formatRelTime(item.ts)) + '</span>';

    var footHtml = isSignal
      ? '<div class="mn-card-foot">' +
          '<span class="mn-card-chart-hint">' +
            '<span>Chart</span>' +
            '<i data-lucide="arrow-right" style="width:11px;height:11px;"></i>' +
          '</span>' +
          '<div class="mn-card-quick-actions">' +
            '<button type="button" class="mn-qa-btn" data-mn-act="inspect" title="Inspect ' + escapeHtml(item.symbol) + ' in Drawer" aria-label="Inspect ' + escapeHtml(item.symbol) + '">' +
              '<i data-lucide="eye" style="width:12px;height:12px;"></i>' +
              '<span>Inspect</span>' +
            '</button>' +
            '<button type="button" class="mn-qa-btn" data-mn-act="watchlist" title="Add ' + escapeHtml(item.symbol) + ' to Watchlist" aria-label="Add ' + escapeHtml(item.symbol) + ' to Watchlist">' +
              '<i data-lucide="bookmark-plus" style="width:12px;height:12px;"></i>' +
              '<span>Watchlist</span>' +
            '</button>' +
          '</div>' +
        '</div>'
      : '';

    var msgText = item.displayMessage || item.message || '';

    card.innerHTML =
      '<div class="mn-card-icon"><i data-lucide="' + iconName + '" style="width:14px;height:14px;"></i></div>' +
      '<div class="mn-card-body">' +
        '<div class="mn-card-top">' + topHtml + '</div>' +
        (msgText ? '<div class="mn-card-msg">' + escapeHtml(msgText) + '</div>' : '') +
        footHtml +
      '</div>' +
      '<button type="button" class="mn-card-dismiss" data-mn-act="dismiss" aria-label="Dismiss notification" title="Dismiss">' +
        '<i data-lucide="x" style="width:12px;height:12px;"></i>' +
      '</button>';

    card.addEventListener('click', function (ev) {
      var actBtn = ev.target.closest('[data-mn-act]');
      if (actBtn) {
        ev.stopPropagation();
        var act = actBtn.dataset.mnAct;
        if (act === 'dismiss') {
          dismissNotification(item.id);
        } else if (act === 'inspect' && item.symbol) {
          openNotificationInspector(item.symbol);
        } else if (act === 'watchlist' && item.symbol) {
          addNotificationToWatchlist(item.symbol, item.signalLabel);
        }
        return;
      }
      if (isSignal) {
        ev.stopPropagation();
        openNotificationChart(item.symbol);
      }
    });

    if (isSignal) {
      card.addEventListener('keydown', function (ev) {
        if (ev.target !== card) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openNotificationChart(item.symbol);
        }
      });
    }

    return card;
  }

  function renderPopoverList(animate, enteringId) {
    var listEl = document.getElementById('mn-notif-stack-list');
    var emptyEl = document.getElementById('mn-notif-empty');
    var emptyTitle = document.getElementById('mn-notif-empty-title');
    var emptySub = document.getElementById('mn-notif-empty-sub');
    if (!listEl) return;

    updateBadges();

    var visibleItems = getItemsByTab(activeTab);

    if (visibleItems.length === 0) {
      listEl.innerHTML = '';
      if (emptyEl) {
        emptyEl.classList.remove('hidden');
        if (emptyTitle) {
          emptyTitle.textContent = activeTab === 'signals'
            ? 'No stock signals yet this session'
            : 'No system notifications';
        }
        if (emptySub) {
          emptySub.textContent = activeTab === 'signals'
            ? 'Swing Flips, Price Alerts, and Deal triggers will appear here.'
            : 'Data sync updates and workspace status notices appear here.';
        }
      }
      return;
    }

    if (emptyEl) emptyEl.classList.add('hidden');

    var frag = document.createDocumentFragment();
    for (var i = 0; i < visibleItems.length; i++) {
      frag.appendChild(buildCardElement(visibleItems[i]));
    }

    listEl.innerHTML = '';
    listEl.appendChild(frag);

    if (global.runeIcons && typeof global.runeIcons.createIcons === 'function') {
      global.runeIcons.createIcons({ root: listEl });
    } else if (global.lucide && typeof global.lucide.createIcons === 'function') {
      global.lucide.createIcons();
    }

    if (animate && enteringId && !prefersReducedMotion()) {
      var entered = listEl.querySelector('.mn-notif-card[data-notif-id="' + enteringId + '"]');
      if (entered) {
        springAnimate(entered, { x: 0, y: -12, scale: 0.97, opacity: 0 }, { x: 0, y: 0, scale: 1, opacity: 1 }, SPRING_FLIP);
      }
    }
  }

  function setActiveTab(tab) {
    if (tab !== 'signals' && tab !== 'system') return;
    activeTab = tab;
    userPinnedTab = true;
    renderPopoverList(false);
  }

  function dismissNotification(id) {
    var listEl = document.getElementById('mn-notif-stack-list');
    var card = listEl ? listEl.querySelector('.mn-notif-card[data-notif-id="' + id + '"]') : null;

    // Capture FLIP positions of sibling cards before removal
    var siblings = listEl
      ? Array.from(listEl.querySelectorAll('.mn-notif-card')).filter(function (c) { return c !== card; })
      : [];
    var beforeRects = new Map();
    siblings.forEach(function (s) {
      beforeRects.set(s.dataset.notifId, s.getBoundingClientRect().top);
    });

    items = items.filter(function (x) { return x.id !== id; });
    persistItems();

    if (card && !prefersReducedMotion()) {
      card.style.pointerEvents = 'none';
      springAnimate(card, { x: 0, y: 0, scale: 1, opacity: 1 }, { x: 28, y: 0, scale: 0.96, opacity: 0 }, SPRING_FLIP, function () {
        renderPopoverList(false);
        // Apply FLIP vertical settle to remaining cards
        if (listEl) {
          var afterCards = Array.from(listEl.querySelectorAll('.mn-notif-card'));
          afterCards.forEach(function (c) {
            var oldTop = beforeRects.get(c.dataset.notifId);
            if (oldTop == null) return;
            var newTop = c.getBoundingClientRect().top;
            var dy = oldTop - newTop;
            if (Math.abs(dy) > 1) {
              springAnimate(c, { x: 0, y: dy, scale: 1, opacity: 1 }, { x: 0, y: 0, scale: 1, opacity: 1 }, SPRING_FLIP);
            }
          });
        }
      });
    } else {
      renderPopoverList(false);
    }
  }

  function clearActiveTabNotifications() {
    var tabToClear = activeTab;
    items = items.filter(function (x) { return x.category !== tabToClear; });
    if (items.length === 0) unreadCount = 0;
    persistItems();
    renderPopoverList(false);
  }

  function pushNotification(entry) {
    var title = (entry && entry.title) || 'MomentumScan';
    var message = (entry && (entry.message != null ? entry.message : entry.body)) || '';
    if (!message && !title) return;

    // Avoid echoing our own Alert Queue confirmation toast back into the list
    if (title === 'Alert Queue Ready') return;

    var rec = normalizeRecord(entry);
    var now = rec.ts;

    // Deduplicate identical notifications within 3 seconds
    for (var i = 0; i < Math.min(5, items.length); i++) {
      if (items[i].title === rec.title && items[i].message === rec.message && Math.abs(now - items[i].ts) < 3000) {
        return;
      }
    }

    items.unshift(rec);
    if (items.length > MAX_ITEMS) items.length = MAX_ITEMS;
    if (!isPopoverOpen) unreadCount = Math.min(99, unreadCount + 1);
    persistItems();
    updateBadges();

    if (isPopoverOpen && rec.category === activeTab) {
      renderPopoverList(true, rec.id);
    }
  }

  function persistItems() {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 30)));
    } catch (_) {}
  }

  function appendIfUnique(rec) {
    var exists = items.some(function (x) {
      return x.title === rec.title && x.message === rec.message && Math.abs(x.ts - rec.ts) < 60000;
    });
    if (!exists) {
      items.push(rec);
    }
  }

  function hydrateItems() {
    items = [];

    try {
      var raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (var i = 0; i < Math.min(MAX_ITEMS, parsed.length); i++) {
            appendIfUnique(normalizeRecord(parsed[i]));
          }
        }
      }
    } catch (_) {}

    // Hydrate from alerts.js primary daily log (`alert_log_entries_v1`)
    try {
      var logRaw = localStorage.getItem('alert_log_entries_v1');
      if (logRaw) {
        var logParsed = JSON.parse(logRaw);
        var entries = logParsed && Array.isArray(logParsed.entries) ? logParsed.entries : [];
        for (var j = 0; j < Math.min(20, entries.length); j++) {
          var e = entries[j];
          if (e && e.title) {
            appendIfUnique(normalizeRecord({
              id: 'mn-alog-' + j + '-' + (e.firedAt || Date.now()),
              title: e.title,
              message: e.body || '',
              type: e.type || 'info',
              symbol: e.symbol || '',
              firedAt: e.firedAt,
            }));
          }
        }
      }
    } catch (_) {}

    // Hydrate from legacy session alerts key (`momentum_session_alerts_v1`)
    try {
      var alertRaw = localStorage.getItem('momentum_session_alerts_v1');
      if (alertRaw) {
        var aList = JSON.parse(alertRaw);
        if (Array.isArray(aList)) {
          for (var k = 0; k < Math.min(12, aList.length); k++) {
            var a = aList[k];
            if (a && a.title) {
              appendIfUnique(normalizeRecord({
                id: 'mn-al-' + k + '-' + (a.firedAt || Date.now()),
                title: a.title,
                message: a.body || '',
                type: a.type || 'info',
                symbol: a.symbol || '',
                firedAt: a.firedAt,
              }));
            }
          }
        }
      }
    } catch (_) {}

    items.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    if (items.length > MAX_ITEMS) items.length = MAX_ITEMS;
  }

  function togglePopover(forceState) {
    var pop = document.getElementById('astryx-notif-popover');
    var btn = document.getElementById('astryx-notif-btn');
    if (!pop || !btn) return;

    var next = typeof forceState === 'boolean' ? forceState : !isPopoverOpen;
    isPopoverOpen = next;
    btn.setAttribute('aria-expanded', String(next));
    btn.classList.toggle('active', next);

    if (next) {
      // Close sibling topbar popovers cleanly
      ['astryx-session-popover', 'astryx-theme-popover'].forEach(function (pid) {
        var p = document.getElementById(pid);
        if (p) p.classList.add('hidden');
      });
      unreadCount = 0;

      // Smart default tab: prefer Stock Signals unless Signals is empty and System has entries
      if (!userPinnedTab) {
        var hasSignals = getItemsByTab('signals').length > 0;
        var hasSystem = getItemsByTab('system').length > 0;
        activeTab = (!hasSignals && hasSystem) ? 'system' : 'signals';
      }

      pop.classList.remove('hidden');
      renderPopoverList(false);
    } else {
      pop.classList.add('hidden');
      userPinnedTab = false;
    }
    updateBadges();
  }

  // ============================================================================
  // DASHBOARD ALERT LOG STACK MODE (#alert-log-body)
  // ============================================================================
  var railStackCollapsed = false;

  function applyAlertRailStack(animate) {
    var body = document.getElementById('alert-log-body');
    var btn = document.getElementById('btn-toggle-alert-stack');
    if (!body) return;
    var entries = Array.from(body.querySelectorAll('.alert-log-entry'));
    if (entries.length <= 1) {
      body.classList.remove('mn-rail-stacked');
      entries.forEach(function (el) {
        el.style.transform = '';
        el.style.opacity = '';
        el.style.marginTop = '';
        el.style.zIndex = '';
      });
      if (btn) btn.classList.remove('active');
      return;
    }

    body.classList.toggle('mn-rail-stacked', railStackCollapsed);
    if (btn) {
      btn.classList.toggle('active', railStackCollapsed);
      btn.textContent = railStackCollapsed ? 'Expand (' + entries.length + ')' : 'Stack';
    }

    entries.forEach(function (el, idx) {
      var prev = el._mnRailState || { y: 0, scale: 1, opacity: 1 };
      el.style.zIndex = String(entries.length - idx);
      var tgt;
      if (railStackCollapsed) {
        var vis = Math.min(idx, 3);
        tgt = {
          x: 0,
          y: 0,
          scale: Math.max(0.86, 1 - vis * 0.045),
          opacity: idx === 0 ? 1 : idx === 1 ? 0.78 : idx === 2 ? 0.52 : 0,
        };
      } else {
        tgt = { x: 0, y: 0, scale: 1, opacity: 1 };
      }
      el._mnRailState = tgt;
      if (animate) {
        springAnimate(el, prev, tgt, SPRING_STACK);
      } else {
        el.style.transform = 'translate3d(0px, 0px, 0) scale(' + tgt.scale.toFixed(4) + ')';
        el.style.opacity = String(tgt.opacity);
      }
    });
  }

  // ============================================================================
  // TOAST STACK FLIP REFLOW & HOVER EXPANSION (#app-toast-container)
  // ============================================================================
  function attachToastFlipObserver() {
    var toastObserved = false;

    function handleToastMutations(mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type !== 'childList') continue;

        for (var a = 0; a < m.addedNodes.length; a++) {
          var node = m.addedNodes[a];
          if (node.nodeType === 1 && node.classList && node.classList.contains('app-toast-card')) {
            var titleEl = node.querySelector('.toast-title');
            var msgEl = node.querySelector('.toast-message');
            var tType = 'info';
            if (node.classList.contains('toast-success')) tType = 'success';
            else if (node.classList.contains('toast-error')) tType = 'error';
            else if (node.classList.contains('toast-warning')) tType = 'warning';

            pushNotification({
              title: titleEl ? titleEl.textContent : 'Notification',
              message: msgEl ? msgEl.textContent : '',
              type: tType,
            });
          }
        }

        var target = m.target;
        if (target && target.id === 'app-toast-container') {
          var toasts = target.querySelectorAll('.app-toast-card:not(.hide)');
          target.classList.toggle('mn-toast-stacked', toasts.length >= 3);
        }
      }
    }

    function bindToastContainer(container) {
      if (!container || toastObserved) return;
      toastObserved = true;
      var toastObs = new MutationObserver(handleToastMutations);
      toastObs.observe(container, { childList: true });
    }

    var existingToast = document.getElementById('app-toast-container');
    if (existingToast) {
      bindToastContainer(existingToast);
    } else if (document.body) {
      var bodyWatcher = new MutationObserver(function () {
        var c = document.getElementById('app-toast-container');
        if (c) {
          bindToastContainer(c);
          bodyWatcher.disconnect();
        }
      });
      bodyWatcher.observe(document.body, { childList: true, subtree: false });
    }

    var alertBody = document.getElementById('alert-log-body');
    if (alertBody) {
      var alertObs = new MutationObserver(function () {
        applyAlertRailStack(true);
      });
      alertObs.observe(alertBody, { childList: true });
    }
  }

  function init() {
    hydrateItems();
    updateBadges();
    attachToastFlipObserver();

    // Listen for live alerts dispatched by alerts.js
    document.addEventListener('astryx:alert-added', function (e) {
      if (e && e.detail) {
        pushNotification({
          title: e.detail.title,
          message: e.detail.body,
          type: e.detail.type,
          symbol: e.detail.symbol,
        });
      }
    });

    // Click outside to close topbar notification popover
    document.addEventListener('click', function (e) {
      if (!isPopoverOpen) return;
      var wrap = document.getElementById('astryx-notif-wrap');
      if (wrap && !wrap.contains(e.target)) {
        togglePopover(false);
      }
    });

    // Escape key closes popover & restores focus to bell trigger
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isPopoverOpen) {
        togglePopover(false);
        var btn = document.getElementById('astryx-notif-btn');
        if (btn) btn.focus();
      }
    });

    // Clicking a collapsed alert stack in Dashboard expands it cleanly
    var alertBody = document.getElementById('alert-log-body');
    if (alertBody) {
      alertBody.addEventListener('click', function (e) {
        if (railStackCollapsed) {
          e.stopPropagation();
          railStackCollapsed = false;
          applyAlertRailStack(true);
        }
      }, true);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.toggleAstryxNotifPopover = function (ev) {
    if (ev && ev.stopPropagation) ev.stopPropagation();
    togglePopover();
  };
  global.setMnNotifTab = setActiveTab;
  global.reviewAllMnSignalsInCharts = reviewAllSignalsInCharts;
  global.clearMnNotifications = clearActiveTabNotifications;
  global.toggleMnNotifStackExpand = function () {
    renderPopoverList(false);
  };
  global.toggleAlertRailStackMode = function () {
    railStackCollapsed = !railStackCollapsed;
    applyAlertRailStack(true);
  };
  global.motionNotifications = {
    version: '2.0.0',
    push: pushNotification,
    dismiss: dismissNotification,
    clear: clearActiveTabNotifications,
    setTab: setActiveTab,
    openChart: openNotificationChart,
    reviewAllInCharts: reviewAllSignalsInCharts,
    togglePopover: togglePopover,
  };
})(typeof window !== 'undefined' ? window : globalThis);
