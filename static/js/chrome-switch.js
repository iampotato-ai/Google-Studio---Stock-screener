/**
 * Skins UI — Chrome Switch Enhancer (skinsui.dev/components/switch/chrome)
 * Upgrades boolean setting, column visibility, and toolbar filter toggles across
 * MomentumScan into tactile turned-steel Chrome switches while leaving bulk
 * table row checkboxes and multi-select dropdown filters untouched.
 */
(function initChromeSwitch(global) {
  'use strict';

  if (global.ChromeSwitch && global.ChromeSwitch._initialized) return;

  // 1. Boolean checkbox toggles (excludes bulk row checkboxes & multi-select filter checklists)
  var CHECKBOX_SELECTORS = [
    '.alert-setting-row input[type="checkbox"]',
    '#mc-sync-symbol',
    '#mc-sync-crosshair',
    '#mc-sync-time',
    '#filter-ep-exclude-sme',
    '#eppf-filter-exclude-sme',
    '#eppf-filter-unique-symbols',
    '#bs2-live-conv-only',
    '#bs2-pf-unique',
    '#bs2-pf-ex-sme',
    'input[type="checkbox"][data-column-toggle]',
    'input[type="checkbox"].ipo-col-chk',
    'input[type="checkbox"].ipo-col-checkbox',
    'input[type="checkbox"][data-chrome-switch]'
  ].join(',');

  // Compact xs size for dense dropdowns & tight toolbar controls
  var COMPACT_CHECKBOX_SELECTORS = [
    'input[type="checkbox"][data-column-toggle]',
    'input[type="checkbox"].ipo-col-chk',
    'input[type="checkbox"].ipo-col-checkbox',
    '#eppf-filter-exclude-sme',
    '#eppf-filter-unique-symbols',
    '#bs2-live-conv-only',
    '#bs2-pf-unique',
    '#bs2-pf-ex-sme'
  ].join(',');

  // 2. Boolean toolbar toggle buttons driven by .active / .active-guard / .active-watch classes
  var BUTTON_SWITCH_SELECTORS = [
    '#idp-toggle-actionable',
    '#idp-toggle-watchlist',
    '#btn-nd-cluster',
    '#btn-nd-toggle-pulse',
    '#ipo-toggle-not-extended',
    '#myb2-btn-floor',
    'button[data-chrome-switch]'
  ].join(',');

  function resolveCheckboxSize(input) {
    var explicit = input.getAttribute('data-chrome-switch');
    if (explicit === 'md' || explicit === 'sm' || explicit === 'xs') return explicit;
    if (input.matches && input.matches(COMPACT_CHECKBOX_SELECTORS)) return 'xs';
    return 'sm';
  }

  function upgradeCheckbox(input) {
    if (!input || input.nodeType !== 1 || input.type !== 'checkbox') return;
    if (input.getAttribute('data-sk-chrome-upgraded') === '1') return;
    if (input.closest('label.switch')) return; // Already styled via CSS label.switch rules

    input.setAttribute('data-sk-chrome-upgraded', '1');
    var size = resolveCheckboxSize(input);

    // Strip legacy inline checkbox styling
    input.style.width = '';
    input.style.height = '';
    input.style.accentColor = '';
    input.style.margin = '';
    input.classList.add('sk-chrome-switch-input');
    input.setAttribute('role', 'switch');

    var track = document.createElement('span');
    track.className = 'sk-chrome-track';
    track.setAttribute('aria-hidden', 'true');

    var thumb = document.createElement('span');
    thumb.className = 'sk-chrome-thumb';
    track.appendChild(thumb);

    var parent = input.parentNode;
    if (!parent) return;

    var wrap = document.createElement('span');
    wrap.className = 'sk-chrome-switch';
    wrap.setAttribute('data-switch-size', size);

    parent.insertBefore(wrap, input);
    wrap.appendChild(input);
    wrap.appendChild(track);

    // Clicking the track toggles the input even if not nested in a <label>
    if (!wrap.closest('label')) {
      track.addEventListener('click', function (ev) {
        ev.preventDefault();
        if (input.disabled) return;
        input.checked = !input.checked;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
  }

  function isButtonSwitchChecked(btn) {
    return (
      btn.classList.contains('active') ||
      btn.classList.contains('active-guard') ||
      btn.classList.contains('active-watch') ||
      btn.getAttribute('aria-pressed') === 'true'
    );
  }

  function syncButtonSwitchAria(btn) {
    if (!btn || btn.getAttribute('data-sk-chrome-btn') !== '1') return;
    var checked = isButtonSwitchChecked(btn);
    btn.setAttribute('aria-checked', checked ? 'true' : 'false');
    var track = btn.querySelector(':scope > .sk-chrome-track');
    if (track) {
      track.setAttribute('data-checked', checked ? 'true' : 'false');
    }
  }

  function upgradeButtonSwitch(btn) {
    if (!btn || btn.nodeType !== 1) return;
    if (btn.getAttribute('data-sk-chrome-btn') === '1') {
      syncButtonSwitchAria(btn);
      return;
    }

    btn.setAttribute('data-sk-chrome-btn', '1');
    btn.classList.add('sk-chrome-btn-switch');
    btn.setAttribute('role', 'switch');

    var size = btn.getAttribute('data-chrome-switch');
    if (size !== 'md' && size !== 'sm' && size !== 'xs') size = 'xs';

    var track = document.createElement('span');
    track.className = 'sk-chrome-track';
    track.setAttribute('data-switch-size', size);
    track.setAttribute('aria-hidden', 'true');

    var thumb = document.createElement('span');
    thumb.className = 'sk-chrome-thumb';
    track.appendChild(thumb);

    // Place the turned-steel switch cleanly on the leading edge of the toggle button
    btn.insertBefore(track, btn.firstChild);
    syncButtonSwitchAria(btn);
  }

  function scanAndUpgrade(root) {
    var scope = (root && root.querySelectorAll) ? root : document;
    var checkboxes = scope.querySelectorAll(CHECKBOX_SELECTORS);
    for (var i = 0; i < checkboxes.length; i++) {
      upgradeCheckbox(checkboxes[i]);
    }
    var buttons = scope.querySelectorAll(BUTTON_SWITCH_SELECTORS);
    for (var j = 0; j < buttons.length; j++) {
      upgradeButtonSwitch(buttons[j]);
    }
  }

  function createButtonSwitch(opts) {
    var o = opts || {};
    var size = (o.size === 'md' || o.size === 'xs') ? o.size : 'sm';
    var checked = Boolean(o.checked);
    var btn = document.createElement('button');
    btn.type = 'button';
    if (o.id) btn.id = o.id;
    btn.className = 'sk-chrome-track' + (o.className ? ' ' + o.className : '');
    btn.setAttribute('role', 'switch');
    btn.setAttribute('aria-checked', checked ? 'true' : 'false');
    btn.setAttribute('data-checked', checked ? 'true' : 'false');
    btn.setAttribute('data-switch-size', size);
    if (o.ariaLabel) btn.setAttribute('aria-label', o.ariaLabel);
    var thumb = document.createElement('span');
    thumb.className = 'sk-chrome-thumb';
    btn.appendChild(thumb);
    if (typeof o.onChange === 'function') {
      btn.addEventListener('click', function (ev) {
        var next = btn.getAttribute('aria-checked') !== 'true';
        btn.setAttribute('aria-checked', next ? 'true' : 'false');
        btn.setAttribute('data-checked', next ? 'true' : 'false');
        o.onChange(next, ev);
      });
    }
    return btn;
  }

  // Keep dynamically rendered column toggles & class-driven toolbar switches in sync automatically
  var observerInstalled = false;
  var pendingScanNodes = new Set();
  var scanScheduled = false;

  function flushPendingScans() {
    scanScheduled = false;
    pendingScanNodes.forEach(function (node) {
      if (node && node.isConnected) {
        if (node.nodeType === 1) {
          if (node.matches && node.matches(CHECKBOX_SELECTORS)) upgradeCheckbox(node);
          if (node.matches && node.matches(BUTTON_SWITCH_SELECTORS)) upgradeButtonSwitch(node);
          scanAndUpgrade(node);
        }
      }
    });
    pendingScanNodes.clear();
  }

  function installObserver() {
    if (observerInstalled || typeof MutationObserver === 'undefined' || !document.body) return;
    observerInstalled = true;
    var observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === 'attributes' && m.attributeName === 'class') {
          if (m.target && m.target.getAttribute && m.target.getAttribute('data-sk-chrome-btn') === '1') {
            syncButtonSwitchAria(m.target);
          }
        } else if (m.type === 'childList' && m.addedNodes && m.addedNodes.length) {
          for (var k = 0; k < m.addedNodes.length; k++) {
            var added = m.addedNodes[k];
            if (added && added.nodeType === 1) {
              pendingScanNodes.add(added);
            }
          }
          if (pendingScanNodes.size > 0 && !scanScheduled) {
            scanScheduled = true;
            requestAnimationFrame(flushPendingScans);
          }
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class']
    });
  }

  function init() {
    scanAndUpgrade(document);
    installObserver();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.ChromeSwitch = {
    _initialized: true,
    upgrade: scanAndUpgrade,
    upgradeCheckbox: upgradeCheckbox,
    upgradeButtonSwitch: upgradeButtonSwitch,
    create: createButtonSwitch
  };
})(window);
