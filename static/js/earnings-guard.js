/**
 * MomentumScan EarningsGuard — App-Wide Upcoming Earnings Risk Store & Badges
 * Surfaces upcoming earnings warnings across Watchlist, Open Swings (Journal),
 * EP Screener, and MomentumCharts with a shared body-portaled tooltip.
 */
(function () {
  'use strict';

  const state = {
    loaded: false,
    loading: false,
    meta: null,
    items: Object.create(null),
    listeners: [],
    readyPromise: null,
    tooltipEl: null,
    activeAnchor: null
  };

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normSym(raw) {
    if (!raw) return '';
    return String(raw)
      .toUpperCase()
      .replace(/^NSE:/, '')
      .replace(/^BSE:/, '')
      .replace(/\.NS$/i, '')
      .replace(/\.BO$/i, '')
      .trim();
  }

  function fmtShortDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
    const parts = ymd.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
    return parseInt(parts[2], 10) + ' ' + months[mIdx];
  }

  function fmtSignedPct(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
    const n = Number(v);
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  function get(symbol) {
    const sym = normSym(symbol);
    if (!sym) return null;
    const raw = state.items[sym];
    if (!raw) return null;
    return {
      symbol: sym,
      date: raw.d,
      daysUntil: Number(raw.days),
      salesYoy: raw.sy !== undefined ? raw.sy : null,
      patYoy: raw.py !== undefined ? raw.py : null,
      source: raw.src || 'TV'
    };
  }

  function getUrgency(daysUntil) {
    if (daysUntil <= 3) return 'urgent';
    if (daysUntil <= 7) return 'soon';
    return 'watch';
  }

  /**
   * Renders a compact inline earnings warning tag (0-14d window by default).
   * Zero-pill sharp terminal tag that sits cleanly alongside NSE risk tags.
   */
  function renderTag(symbol, opts) {
    const sym = normSym(symbol);
    if (!sym) return '';
    const maxDays = (opts && Number.isFinite(opts.maxDays)) ? opts.maxDays : 14;
    const info = get(sym);
    if (!info) {
      // Emit lightweight hydration slot so once map finishes loading, tags populate automatically
      return '<span class="er-guard-slot" data-er-sym="' + escHtml(sym) + '" data-er-max="' + maxDays + '"></span>';
    }
    if (info.daysUntil < 0 || info.daysUntil > maxDays) return '';
    return buildTagHtml(info);
  }

  function buildTagHtml(info) {
    const tier = getUrgency(info.daysUntil);
    const label = info.daysUntil === 0
      ? 'ER Today'
      : info.daysUntil === 1
        ? 'ER 1d'
        : 'ER ' + info.daysUntil + 'd';
    return (
      '<span class="er-tag er-tag--' + tier + '" data-er-tip-sym="' + escHtml(info.symbol) + '" tabindex="0">' +
      '<span class="er-tag-dot" aria-hidden="true"></span>' +
      escHtml(label) +
      '</span>'
    );
  }

  /**
   * Renders an actionable Open Swings earnings risk banner for Trade Journal.
   */
  function renderOpenSwingsBanner(openTickers) {
    const list = Array.isArray(openTickers) ? openTickers : [];
    const seen = Object.create(null);
    const atRisk = [];

    for (let i = 0; i < list.length; i++) {
      const sym = normSym(list[i]);
      if (!sym || seen[sym]) continue;
      seen[sym] = true;
      const info = get(sym);
      if (info && info.daysUntil >= 0 && info.daysUntil <= 7) {
        atRisk.push(info);
      }
    }

    if (atRisk.length === 0) return '';
    atRisk.sort((a, b) => a.daysUntil - b.daysUntil);

    const hasUrgent = atRisk.some(x => x.daysUntil <= 3);
    const chipsHtml = atRisk.slice(0, 6).map((item) => {
      const tier = getUrgency(item.daysUntil);
      const dayTxt = item.daysUntil === 0 ? 'Today' : (item.daysUntil === 1 ? 'Tomorrow' : 'in ' + item.daysUntil + 'd');
      return (
        '<button type="button" class="er-banner-chip er-banner-chip--' + tier + '" ' +
        'data-er-tip-sym="' + escHtml(item.symbol) + '" ' +
        'onclick="if(window.openMomentumChart){window.openMomentumChart(\'' + escHtml(item.symbol) + '\');}">' +
        '<strong>' + escHtml(item.symbol) + '</strong>' +
        '<span>' + escHtml(fmtShortDate(item.date)) + ' · ' + escHtml(dayTxt) + '</span>' +
        '</button>'
      );
    }).join('');

    const overflow = atRisk.length > 6 ? '<span class="er-banner-more">+' + (atRisk.length - 6) + ' more</span>' : '';

    return (
      '<div class="er-swings-banner ' + (hasUrgent ? 'er-swings-banner--urgent' : 'er-swings-banner--soon') + '" role="alert">' +
        '<div class="er-swings-banner-main">' +
          '<div class="er-swings-banner-head">' +
            '<span class="er-swings-banner-icon" aria-hidden="true">!</span>' +
            '<span class="er-swings-banner-title">Holding ' + atRisk.length + ' open swing' + (atRisk.length === 1 ? '' : 's') + ' into earnings (next 7 days)</span>' +
          '</div>' +
          '<div class="er-swings-banner-chips">' + chipsHtml + overflow + '</div>' +
        '</div>' +
        '<button type="button" class="er-swings-banner-cta" onclick="if(window.openEarningsForOpenSwings){window.openEarningsForOpenSwings();}">' +
          'Inspect Earnings Calendar &rarr;' +
        '</button>' +
      '</div>'
    );
  }

  function hydrate(root) {
    if (!state.loaded) return;
    const scope = root && root.querySelectorAll ? root : document;
    const slots = scope.querySelectorAll('.er-guard-slot[data-er-sym]');
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const sym = slot.getAttribute('data-er-sym');
      const maxDays = parseInt(slot.getAttribute('data-er-max') || '14', 10);
      const info = get(sym);
      if (info && info.daysUntil >= 0 && info.daysUntil <= maxDays) {
        slot.outerHTML = buildTagHtml(info);
      } else {
        slot.removeAttribute('data-er-sym');
      }
    }
  }

  function notifyListeners() {
    for (let i = 0; i < state.listeners.length; i++) {
      try {
        state.listeners[i](state);
      } catch {
        // ignore listener errors
      }
    }
  }

  function onReady(fn) {
    if (typeof fn !== 'function') return;
    if (state.loaded) {
      try { fn(state); } catch {}
    } else {
      state.listeners.push(fn);
    }
  }

  function loadMap(force) {
    if (state.loaded && !force) return Promise.resolve(state);
    if (state.readyPromise && !force) return state.readyPromise;

    state.loading = true;
    const url = force ? '/api/v1/earnings/upcoming-map?refresh=true' : '/api/v1/earnings/upcoming-map';
    state.readyPromise = fetch(url, { headers: { Accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((payload) => {
        if (payload && payload.items) {
          state.meta = payload.meta || null;
          state.items = payload.items;
          state.loaded = true;
          hydrate(document);
          notifyListeners();
        }
        return state;
      })
      .catch((err) => {
        console.warn('[EarningsGuard] Upcoming map load warning:', err && err.message ? err.message : err);
        return state;
      })
      .finally(() => {
        state.loading = false;
      });
    return state.readyPromise;
  }

  // Body-portaled tooltip so overflow:hidden containers never clip it
  function ensureTooltip() {
    if (state.tooltipEl && document.body.contains(state.tooltipEl)) return state.tooltipEl;
    const el = document.createElement('div');
    el.id = 'er-guard-tooltip';
    el.className = 'er-guard-tooltip';
    el.setAttribute('role', 'tooltip');
    document.body.appendChild(el);
    state.tooltipEl = el;
    return el;
  }

  function showTooltip(anchor, sym) {
    const info = get(sym);
    if (!info || !anchor) return;
    const tip = ensureTooltip();
    const tier = getUrgency(info.daysUntil);
    const countdown = info.daysUntil === 0
      ? 'Reporting Today'
      : info.daysUntil === 1
        ? 'Reporting Tomorrow'
        : 'Reporting in ' + info.daysUntil + ' days';
    const advice = info.daysUntil <= 3
      ? 'High overnight gap risk — review swing stop & position size'
      : info.daysUntil <= 7
        ? 'Approaching quarterly results — monitor open risk'
        : 'Upcoming quarterly result on radar';

    tip.innerHTML =
      '<div class="er-tip-head">' +
        '<span class="er-tip-sym">' + escHtml(info.symbol) + '</span>' +
        '<span class="er-tip-badge er-tip-badge--' + tier + '">' + escHtml(countdown) + '</span>' +
      '</div>' +
      '<div class="er-tip-date">' +
        '<span>Result Date</span>' +
        '<strong>' + escHtml(fmtShortDate(info.date)) + ' (' + escHtml(info.date) + ')</strong>' +
      '</div>' +
      '<div class="er-tip-grid">' +
        '<div><span>Sales YoY</span><strong class="' + ((info.salesYoy || 0) > 0 ? 'er-pos' : (info.salesYoy || 0) < 0 ? 'er-neg' : '') + '">' + escHtml(fmtSignedPct(info.salesYoy)) + '</strong></div>' +
        '<div><span>PAT YoY</span><strong class="' + ((info.patYoy || 0) > 0 ? 'er-pos' : (info.patYoy || 0) < 0 ? 'er-neg' : '') + '">' + escHtml(fmtSignedPct(info.patYoy)) + '</strong></div>' +
      '</div>' +
      '<div class="er-tip-foot">' + escHtml(advice) + '</div>';

    tip.classList.add('visible');
    const rect = anchor.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    left = Math.max(10, Math.min(window.innerWidth - tipRect.width - 10, left));
    let top = rect.top - tipRect.height - 8;
    if (top < 10) top = rect.bottom + 8;
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
    state.activeAnchor = anchor;
  }

  function hideTooltip() {
    if (state.tooltipEl) state.tooltipEl.classList.remove('visible');
    state.activeAnchor = null;
  }

  function bindGlobalTooltipEvents() {
    document.addEventListener('mouseover', function (e) {
      const target = e.target && e.target.closest ? e.target.closest('[data-er-tip-sym]') : null;
      if (target) {
        showTooltip(target, target.getAttribute('data-er-tip-sym'));
      }
    });
    document.addEventListener('mouseout', function (e) {
      if (!state.activeAnchor) return;
      const related = e.relatedTarget;
      if (related && state.activeAnchor.contains && state.activeAnchor.contains(related)) return;
      if (e.target && e.target.closest && e.target.closest('[data-er-tip-sym]') === state.activeAnchor) {
        hideTooltip();
      }
    });
    document.addEventListener('focusin', function (e) {
      const target = e.target && e.target.closest ? e.target.closest('[data-er-tip-sym]') : null;
      if (target) showTooltip(target, target.getAttribute('data-er-tip-sym'));
    });
    document.addEventListener('focusout', function (e) {
      if (state.activeAnchor && e.target === state.activeAnchor) hideTooltip();
    });
    window.addEventListener('scroll', hideTooltip, true);
  }

  window.EarningsGuard = {
    loadMap: loadMap,
    ensureLoaded: function () { return loadMap(false); },
    isLoaded: function () { return state.loaded; },
    get: get,
    renderTag: renderTag,
    renderOpenSwingsBanner: renderOpenSwingsBanner,
    hydrate: hydrate,
    onReady: onReady,
    formatShortDate: fmtShortDate
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      bindGlobalTooltipEvents();
      setTimeout(function () { loadMap(false); }, 650);
    });
  } else {
    bindGlobalTooltipEvents();
    setTimeout(function () { loadMap(false); }, 650);
  }
})();
