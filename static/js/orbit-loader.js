/**
 * Skins UI — Orbit Loader Controller (skinsui.dev/components/loader/orbit)
 * Provides a reusable OrbitLoader API and automatically upgrades all static &
 * dynamically rendered loading spinners across all 12 MomentumScan workspaces.
 */
(function initOrbitLoader(global) {
  'use strict';

  if (global.OrbitLoader && global.OrbitLoader._initialized) return;

  var LEGACY_SPINNER_SELECTOR = [
    '.btn-spinner',
    '.loading-spinner',
    '.small-spinner',
    '.spinner',
    '.init-spinner',
    '.mc-spinner',
    '.myb2-spinner',
    '.eppf-backfill-spinner',
    '[data-orbit-loader]'
  ].join(',');

  function buildInnerHtml(label) {
    var safeLabel = String(label || 'Loading')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return (
      '<span class="sk-orbit__ring" aria-hidden="true"></span>' +
      '<span class="sk-orbit__track" aria-hidden="true">' +
        '<span class="sk-orbit__arm sk-orbit__arm--0"><span class="sk-orbit__bead"></span></span>' +
        '<span class="sk-orbit__arm sk-orbit__arm--1"><span class="sk-orbit__bead"></span></span>' +
        '<span class="sk-orbit__arm sk-orbit__arm--2"><span class="sk-orbit__bead"></span></span>' +
      '</span>' +
      '<span class="sk-orbit__sr">' + safeLabel + '</span>'
    );
  }

  function resolveSize(el) {
    var explicit = el.getAttribute('data-orbit-size') || el.getAttribute('data-orbit-loader');
    if (explicit === 'sm' || explicit === 'md' || explicit === 'lg') return explicit;

    // Inspect inline width if present
    var inlineW = el.style && el.style.width ? parseFloat(el.style.width) : NaN;
    if (!isNaN(inlineW)) {
      if (inlineW <= 18) return 'sm';
      if (inlineW <= 30) return 'md';
      return 'lg';
    }

    if (el.id === 'bs-chart-spinner' || el.classList.contains('spinner') || el.classList.contains('init-spinner')) {
      return 'lg';
    }
    if (el.classList.contains('mc-spinner') || el.closest('.rrg-loader-card')) {
      return 'md';
    }
    if (
      el.classList.contains('btn-spinner') ||
      el.classList.contains('small-spinner') ||
      el.classList.contains('myb2-spinner') ||
      el.classList.contains('eppf-backfill-spinner') ||
      el.classList.contains('loading-spinner')
    ) {
      return 'sm';
    }
    return 'md';
  }

  function upgradeElement(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.getAttribute('data-sk-orbit-upgraded') === '1') return;

    var size = resolveSize(el);
    var label = el.getAttribute('data-orbit-label') || el.getAttribute('aria-label') || 'Loading';

    // Strip conflicting inline border/spin styles while preserving layout/margins
    if (el.style) {
      el.style.border = '';
      el.style.borderColor = '';
      el.style.borderTopColor = '';
      el.style.borderRadius = '';
      el.style.animation = '';
      el.style.width = '';
      el.style.height = '';
    }

    el.classList.add('sk-orbit');
    el.setAttribute('data-orbit-size', size);
    el.setAttribute('data-sk-orbit-upgraded', '1');
    el.setAttribute('role', 'status');
    el.innerHTML = buildInnerHtml(label);
  }

  function scanAndUpgrade(root) {
    var scope = (root && root.querySelectorAll) ? root : document;
    if (root && root.nodeType === 1 && root.matches && root.matches(LEGACY_SPINNER_SELECTOR)) {
      upgradeElement(root);
    }
    var list = scope.querySelectorAll(LEGACY_SPINNER_SELECTOR);
    for (var i = 0; i < list.length; i++) {
      upgradeElement(list[i]);
    }
  }

  function renderHtml(size, label, extraClass) {
    var sz = (size === 'sm' || size === 'lg') ? size : 'md';
    var cls = 'sk-orbit' + (extraClass ? ' ' + extraClass : '');
    return '<span class="' + cls + '" data-orbit-size="' + sz + '" data-sk-orbit-upgraded="1" role="status">' +
      buildInnerHtml(label || 'Loading') +
    '</span>';
  }

  function createNode(size, label, extraClass) {
    var span = document.createElement('span');
    var sz = (size === 'sm' || size === 'lg') ? size : 'md';
    span.className = 'sk-orbit' + (extraClass ? ' ' + extraClass : '');
    span.setAttribute('data-orbit-size', sz);
    span.setAttribute('data-sk-orbit-upgraded', '1');
    span.setAttribute('role', 'status');
    span.innerHTML = buildInnerHtml(label || 'Loading');
    return span;
  }

  function init() {
    scanAndUpgrade(document);
    if (typeof MutationObserver === 'function' && document.body) {
      var mo = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          var added = mutations[i].addedNodes;
          if (!added || !added.length) continue;
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (n && n.nodeType === 1) {
              scanAndUpgrade(n);
            }
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.OrbitLoader = {
    _initialized: true,
    render: renderHtml,
    create: createNode,
    upgrade: scanAndUpgrade
  };
})(window);
