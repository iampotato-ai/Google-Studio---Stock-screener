/*!
 * Motion.dev-style Tab Select Spring Indicator Engine (`js-tab-select`)
 * Automatically attaches a GPU-accelerated, spring-physics FLIP sliding indicator
 * to every tablist, segmented control, inspector tab bar, and vertical workspace rail.
 * Handles mid-flight interruption, nested rail groups, hidden-to-visible workspace reveals,
 * and respects prefers-reduced-motion.
 */
(function (global) {
  'use strict';

  var CONTAINER_SELECTOR = [
    '[role="tablist"]',
    '.dc-segmented',
    '.idp-segmented',
    '.rrg-term-segmented',
    '.nd-segmented',
    '.ipo-segmented',
    '.astryx-segmented',
    '.ep-sub-tabs',
    '.preview-segmented',
    '.gallery-rail',
  ].join(', ');

  var UNDERLINE_MATCH = [
    '.dc-rail-tabs',
    '.idp-rail-tabs',
    '.idp-insp-tabs',
    '.ipo-rail-tabs',
    '.ipo-insp-tabs',
    '.nd-inspector-tabs',
    '.rrg-inspector-tabs',
    '.rrg-bottom-tabs',
    '.bs2-insp-tabs',
    '.mcs-insp-tabs',
    '.mcs-accel-tabs',
    '.myb2-insp-tabs',
    '.myb2-rail-controls',
  ].join(', ');

  var RAIL_MATCH = '#workspace-nav, .astryx-rail-nav, .gallery-rail';

  var TAB_ITEM_SELECTOR = 'button, [role="tab"], a.workspace-tab';

  var tracked = new WeakMap(); // container -> { indicator, anim, activeEl, variant, lastRect }
  var containerSet = new Set();

  function prefersReducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  /**
   * Solve damped spring physics matching Motion's { type: "spring", stiffness: 430, damping: 30, mass: 1 }
   */
  function solveSpring(stiffness, damping, mass) {
    var k = stiffness || 430;
    var c = damping || 30;
    var m = mass || 1;
    var dt = 1 / 120;
    var x = 0;
    var v = 0;
    var samples = [0];
    var settled = 0;

    for (var i = 1; i <= 150; i++) {
      var a = (-k * (x - 1) - c * v) / m;
      v += a * dt;
      x += v * dt;
      samples.push(x);
      if (Math.abs(1 - x) < 0.0012 && Math.abs(v) < 0.012) {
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
      var idx = Math.round((j / (count - 1)) * (samples.length - 1));
      values.push(samples[idx]);
    }
    return {
      values: values,
      duration: Math.max(220, Math.min(540, Math.round((samples.length / 120) * 1000))),
    };
  }

  var SPRING_PILL = solveSpring(430, 30, 1);
  var SPRING_RAIL = solveSpring(380, 29, 1);

  function getVariant(container) {
    if (container.matches(RAIL_MATCH)) return 'rail';
    if (container.matches(UNDERLINE_MATCH)) return 'underline';
    return 'pill';
  }

  function findActiveTab(container) {
    var items = container.querySelectorAll(TAB_ITEM_SELECTOR);
    for (var i = 0; i < items.length; i++) {
      var el = items[i];
      if (
        el.classList.contains('active') ||
        el.classList.contains('is-active') ||
        el.getAttribute('aria-selected') === 'true' ||
        el.getAttribute('aria-pressed') === 'true'
      ) {
        return el;
      }
    }
    return null;
  }

  function measureRelative(container, tabEl) {
    var cRect = container.getBoundingClientRect();
    var tRect = tabEl.getBoundingClientRect();
    if (cRect.width === 0 || tRect.width === 0 || tRect.height === 0) {
      return null;
    }
    return {
      x: tRect.left - cRect.left + container.scrollLeft - container.clientLeft,
      y: tRect.top - cRect.top + container.scrollTop - container.clientTop,
      w: tRect.width,
      h: tRect.height,
    };
  }

  function applyStaticRect(indicator, rect) {
    indicator.style.transform = 'translate3d(' + rect.x.toFixed(2) + 'px, ' + rect.y.toFixed(2) + 'px, 0)';
    indicator.style.width = rect.w.toFixed(2) + 'px';
    indicator.style.height = rect.h.toFixed(2) + 'px';
    indicator.style.opacity = '1';
  }

  function updateContainer(container, animate) {
    var state = tracked.get(container);
    if (!state) return;

    var activeTab = findActiveTab(container);
    if (!activeTab) {
      state.indicator.style.opacity = '0';
      state.activeEl = null;
      return;
    }

    var nextRect = measureRelative(container, activeTab);
    if (!nextRect) {
      // Container is currently inside a hidden workspace; will snap on reveal
      return;
    }

    var shouldSpring =
      animate &&
      !prefersReducedMotion() &&
      state.lastRect &&
      state.activeEl &&
      state.activeEl !== activeTab &&
      typeof state.indicator.animate === 'function';

    if (!shouldSpring) {
      if (state.anim) {
        try {
          state.anim.cancel();
        } catch (_) {}
        state.anim = null;
      }
      applyStaticRect(state.indicator, nextRect);
      state.activeEl = activeTab;
      state.lastRect = nextRect;
      return;
    }

    // Sample live mid-flight visual position for seamless interruption!
    var liveRect = measureRelative(container, state.indicator) || state.lastRect;

    if (state.anim) {
      try {
        state.anim.cancel();
      } catch (_) {}
      state.anim = null;
    }

    var springObj = state.variant === 'rail' ? SPRING_RAIL : SPRING_PILL;
    var vals = springObj.values;
    var targetW = Math.max(1, nextRect.w);
    var targetH = Math.max(1, nextRect.h);
    var frames = [];
    for (var i = 0; i < vals.length; i++) {
      var t = vals[i];
      var x = liveRect.x + (nextRect.x - liveRect.x) * t;
      var y = liveRect.y + (nextRect.y - liveRect.y) * t;
      var w = Math.max(4, liveRect.w + (nextRect.w - liveRect.w) * t);
      var h = Math.max(4, liveRect.h + (nextRect.h - liveRect.h) * t);
      var sx = w / targetW;
      var sy = h / targetH;
      frames.push({
        transform:
          'translate3d(' +
          x.toFixed(2) +
          'px, ' +
          y.toFixed(2) +
          'px, 0) scale3d(' +
          sx.toFixed(4) +
          ', ' +
          sy.toFixed(4) +
          ', 1)',
        opacity: '1',
      });
    }

    // Lock final dimensions once and animate transform purely on GPU compositor
    state.indicator.style.transformOrigin = '0 0';
    state.indicator.style.width = targetW.toFixed(2) + 'px';
    state.indicator.style.height = targetH.toFixed(2) + 'px';
    state.indicator.style.opacity = '1';
    var anim = state.indicator.animate(frames, {
      duration: springObj.duration,
      easing: 'linear',
      fill: 'forwards',
    });

    state.anim = anim;
    state.activeEl = activeTab;
    state.lastRect = nextRect;

    anim.onfinish = function () {
      if (state.anim !== anim) return;
      state.anim = null;
      applyStaticRect(state.indicator, nextRect);
      try {
        anim.cancel();
      } catch (_) {}
    };
  }

  var resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            var c = entries[i].target;
            if (tracked.has(c)) {
              scheduleContainerUpdate(c, false);
            }
          }
        })
      : null;

  var containerAttrObserver =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var t = mutations[i].target;
            if (!t || t.nodeType !== 1 || !t.closest) continue;
            var container = t.closest('.mt-tab-select');
            if (container) {
              scheduleContainerUpdate(container, true);
            }
          }
        })
      : null;

  function enhanceContainer(container) {
    if (!container || tracked.has(container)) return;
    // Skip containers with fewer than 2 tabs
    var tabs = container.querySelectorAll(TAB_ITEM_SELECTOR);
    if (tabs.length < 2) return;

    var variant = getVariant(container);
    container.classList.add('mt-tab-select');
    container.setAttribute('data-mt-variant', variant);

    // Ensure positioning context without overriding sticky/fixed/absolute
    var pos = getComputedStyle(container).position;
    if (pos === 'static') {
      container.style.position = 'relative';
    }

    var indicator = document.createElement('span');
    indicator.className = 'mt-tab-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    indicator.setAttribute('data-mt-variant', variant);
    container.insertBefore(indicator, container.firstChild);

    tracked.set(container, {
      indicator: indicator,
      anim: null,
      activeEl: null,
      variant: variant,
      lastRect: null,
    });
    containerSet.add(container);
    if (resizeObserver) resizeObserver.observe(container);
    if (containerAttrObserver) {
      containerAttrObserver.observe(container, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'aria-selected', 'aria-pressed'],
      });
    }

    updateContainer(container, false);
  }

  function scanAll(root) {
    var scope = root || document;
    var nodes = scope.querySelectorAll(CONTAINER_SELECTOR);
    for (var i = 0; i < nodes.length; i++) {
      enhanceContainer(nodes[i]);
    }
  }

  function syncVisibleContainers(animate) {
    containerSet.forEach(function (c) {
      if (!c.isConnected) {
        containerSet.delete(c);
        return;
      }
      updateContainer(c, !!animate);
    });
  }

  // Schedule coalesced micro-sync after class/attribute changes
  var pendingContainers = new Set();
  var rafScheduled = false;

  function scheduleContainerUpdate(container, animate) {
    pendingContainers.add({ container: container, animate: animate });
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(function () {
      rafScheduled = false;
      var items = Array.from(pendingContainers);
      pendingContainers.clear();
      var seen = new Set();
      for (var i = 0; i < items.length; i++) {
        var c = items[i].container;
        if (seen.has(c)) continue;
        seen.add(c);
        updateContainer(c, items[i].animate);
      }
    });
  }

  function init() {
    scanAll(document);

    // Re-scan once after initial async widgets mount (no global document.body MutationObserver)
    setTimeout(function () {
      scanAll(document);
    }, 650);

    // Snap newly revealed tab bars cleanly when switching workspaces
    document.addEventListener('astryx:workspace-changed', function () {
      requestAnimationFrame(function () {
        scanAll(document);
        syncVisibleContainers(false);
      });
    });

    // Keep indicators aligned on window resize & sidebar collapse transitions
    var resizeTimer = 0;
    global.addEventListener(
      'resize',
      function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          syncVisibleContainers(false);
        }, 60);
      },
      { passive: true }
    );

    // Also re-sync once web fonts finish loading (tab widths can subtly shift)
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        syncVisibleContainers(false);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.motionTabSelect = {
    version: '1.0.0',
    scan: scanAll,
    sync: syncVisibleContainers,
    update: updateContainer,
  };
})(typeof window !== 'undefined' ? window : globalThis);
