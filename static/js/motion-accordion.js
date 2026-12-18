/*!
 * Motion.dev-style Spring Accordion Engine for MomentumScan
 * Smoothly animates `height: 0 <-> auto`, opacity, subtle Y-slide, and chevron rotation
 * using a real damped harmonic oscillator spring solver (stiffness/damping/mass) via WAAPI.
 * Automatically upgrades all <details> accordions, expandable table drawers, and workspace panels.
 */
(function (global) {
  'use strict';

  var DEFAULT_SPRING = { stiffness: 320, damping: 28, mass: 1 };
  var activeStates = new WeakMap();

  function prefersReducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  /**
   * Solve second-order damped spring ODE: x'' = -k*(x - 1) - c*x'
   * Returns normalized progress values (0 -> ~1 with optional gentle spring overshoot) and total duration (ms).
   */
  function solveSpring(opts) {
    var k = (opts && opts.stiffness) || DEFAULT_SPRING.stiffness;
    var c = (opts && opts.damping) || DEFAULT_SPRING.damping;
    var m = (opts && opts.mass) || DEFAULT_SPRING.mass;

    var dt = 1 / 120; // 120Hz integration step for smooth curves
    var x = 0;
    var v = 0;
    var samples = [0];
    var maxSteps = 180; // cap at 1.5s
    var settled = 0;

    for (var i = 1; i <= maxSteps; i++) {
      var a = (-k * (x - 1) - c * v) / m;
      v += a * dt;
      x += v * dt;
      samples.push(x);
      if (Math.abs(1 - x) < 0.0015 && Math.abs(v) < 0.015) {
        settled++;
        if (settled >= 4) break;
      } else {
        settled = 0;
      }
    }
    samples[samples.length - 1] = 1;

    // Downsample to ~28 evenly spaced WAAPI keyframes
    var count = Math.min(28, samples.length);
    var out = [];
    for (var j = 0; j < count; j++) {
      var idx = Math.round((j / (count - 1)) * (samples.length - 1));
      out.push(samples[idx]);
    }
    return {
      values: out,
      duration: Math.max(240, Math.min(620, Math.round((samples.length / 120) * 1000))),
    };
  }

  var SPRING_OPEN = solveSpring({ stiffness: 310, damping: 26, mass: 1 });
  var SPRING_CLOSE = solveSpring({ stiffness: 360, damping: 32, mass: 1 });

  function buildHeightKeyframes(fromH, toH, fromOp, toOp, fromY, toY, springObj) {
    var vals = springObj.values;
    var frames = [];
    for (var i = 0; i < vals.length; i++) {
      var t = vals[i];
      var h = Math.max(0, fromH + (toH - fromH) * t);
      var op = Math.max(0, Math.min(1, fromOp + (toOp - fromOp) * Math.min(1, t * 1.15)));
      var y = fromY + (toY - fromY) * t;
      frames.push({
        height: h.toFixed(2) + 'px',
        opacity: op.toFixed(3),
        transform: 'translate3d(0, ' + y.toFixed(2) + 'px, 0)',
      });
    }
    return frames;
  }

  function cancelElementAnim(el) {
    var st = activeStates.get(el);
    if (st && st.anim) {
      try {
        st.anim.cancel();
      } catch (_) {}
    }
    activeStates.delete(el);
  }

  /**
   * Ensure a <details> element has a single animatable content container directly after <summary>.
   */
  function getDetailsContent(details) {
    var summary = details.querySelector(':scope > summary');
    if (!summary) return null;

    var existing = details.querySelector(':scope > .ma-accordion-body');
    if (existing) return existing;

    var nonSummary = [];
    for (var i = 0; i < details.children.length; i++) {
      if (details.children[i] !== summary) {
        nonSummary.push(details.children[i]);
      }
    }
    if (nonSummary.length === 0) return null;

    // If there is already a single div container (e.g. .drawer-section-content or .sp-filter-accordion-body),
    // animate it directly so existing CSS selectors keep matching 100%!
    if (nonSummary.length === 1 && nonSummary[0].tagName === 'DIV') {
      nonSummary[0].classList.add('ma-accordion-body');
      return nonSummary[0];
    }

    var wrap = document.createElement('div');
    wrap.className = 'ma-accordion-body';
    for (var j = 0; j < nonSummary.length; j++) {
      wrap.appendChild(nonSummary[j]);
    }
    details.appendChild(wrap);
    return wrap;
  }

  /**
   * Animate any collapsible body element cleanly between height 0 and auto using Motion spring physics.
   * @param {HTMLElement} bodyEl
   * @param {boolean} shouldOpen
   * @param {Object} [opts] - { collapsedClass, displayMode, onAfterOpen, onAfterClose, containerEl }
   */
  function animateCollapse(bodyEl, shouldOpen, opts) {
    if (!bodyEl) return;
    var o = opts || {};
    var collapsedClass = o.collapsedClass || null;
    var containerEl = o.containerEl || bodyEl;
    var displayMode = o.displayMode || null;

    if (prefersReducedMotion() || typeof bodyEl.animate !== 'function') {
      cancelElementAnim(bodyEl);
      bodyEl.style.height = '';
      bodyEl.style.overflow = '';
      bodyEl.style.opacity = '';
      bodyEl.style.transform = '';
      if (collapsedClass) containerEl.classList.toggle(collapsedClass, !shouldOpen);
      if (displayMode) bodyEl.style.display = shouldOpen ? displayMode : 'none';
      if (shouldOpen && o.onAfterOpen) o.onAfterOpen();
      if (!shouldOpen && o.onAfterClose) o.onAfterClose();
      return;
    }

    // Read current live height before canceling (enables silky mid-flight reversal!)
    var currentRect = bodyEl.getBoundingClientRect();
    var wasHidden =
      (collapsedClass && containerEl.classList.contains(collapsedClass)) ||
      (displayMode && getComputedStyle(bodyEl).display === 'none') ||
      currentRect.height === 0;
    var startH = wasHidden ? 0 : currentRect.height;
    var startOp = wasHidden ? 0 : parseFloat(getComputedStyle(bodyEl).opacity) || 1;

    cancelElementAnim(bodyEl);

    if (shouldOpen) {
      if (collapsedClass) containerEl.classList.remove(collapsedClass);
      if (displayMode) bodyEl.style.display = displayMode;
      bodyEl.style.height = 'auto';
      bodyEl.style.overflow = 'hidden';
      var targetH = bodyEl.scrollHeight || bodyEl.getBoundingClientRect().height;
      if (targetH <= 0) {
        bodyEl.style.height = '';
        bodyEl.style.overflow = '';
        if (o.onAfterOpen) o.onAfterOpen();
        return;
      }

      bodyEl.style.height = startH + 'px';
      var openFrames = buildHeightKeyframes(startH, targetH, startOp, 1, -6, 0, SPRING_OPEN);
      var openAnim = bodyEl.animate(openFrames, {
        duration: SPRING_OPEN.duration,
        easing: 'linear',
        fill: 'forwards',
      });

      var stateObj = { anim: openAnim, opening: true };
      activeStates.set(bodyEl, stateObj);

      openAnim.onfinish = function () {
        if (activeStates.get(bodyEl) !== stateObj) return;
        activeStates.delete(bodyEl);
        openAnim.cancel();
        bodyEl.style.height = '';
        bodyEl.style.overflow = '';
        bodyEl.style.opacity = '';
        bodyEl.style.transform = '';
        if (o.onAfterOpen) o.onAfterOpen();
      };
    } else {
      if (startH <= 0) {
        if (collapsedClass) containerEl.classList.add(collapsedClass);
        if (displayMode) bodyEl.style.display = 'none';
        if (o.onAfterClose) o.onAfterClose();
        return;
      }

      bodyEl.style.overflow = 'hidden';
      bodyEl.style.height = startH + 'px';
      var closeFrames = buildHeightKeyframes(startH, 0, startOp, 0, 0, -4, SPRING_CLOSE);
      var closeAnim = bodyEl.animate(closeFrames, {
        duration: SPRING_CLOSE.duration,
        easing: 'linear',
        fill: 'forwards',
      });

      var closeState = { anim: closeAnim, opening: false };
      activeStates.set(bodyEl, closeState);

      closeAnim.onfinish = function () {
        if (activeStates.get(bodyEl) !== closeState) return;
        activeStates.delete(bodyEl);
        closeAnim.cancel();
        bodyEl.style.height = '';
        bodyEl.style.overflow = '';
        bodyEl.style.opacity = '';
        bodyEl.style.transform = '';
        if (collapsedClass) containerEl.classList.add(collapsedClass);
        if (displayMode) bodyEl.style.display = 'none';
        if (o.onAfterClose) o.onAfterClose();
      };
    }
  }

  /**
   * Toggle a native <details> accordion with Motion.dev spring height physics.
   */
  function toggleDetailsAccordion(details, summary) {
    var content = getDetailsContent(details);
    if (!content) {
      details.open = !details.open;
      return;
    }

    var currentState = activeStates.get(content);
    var isCurrentlyOpening = currentState ? currentState.opening : details.open;
    var shouldOpen = !isCurrentlyOpening;

    summary.setAttribute('aria-expanded', String(shouldOpen));

    if (shouldOpen) {
      details.classList.remove('ma-is-closing');
      details.classList.add('ma-is-open');
      details.open = true;
      animateCollapse(content, true, {
        onAfterOpen: function () {
          details.classList.add('ma-is-open');
        },
      });
    } else {
      details.classList.remove('ma-is-open');
      details.classList.add('ma-is-closing');
      animateCollapse(content, false, {
        onAfterClose: function () {
          details.open = false;
          details.classList.remove('ma-is-closing');
        },
      });
    }
  }

  // Global click delegation for EVERY <details> > <summary> accordion across the app
  document.addEventListener('click', function (e) {
    var summary = e.target && e.target.closest ? e.target.closest('details > summary') : null;
    if (!summary) return;
    // Ignore clicks on interactive controls nested inside a summary (inputs, links, secondary buttons)
    if (e.target.closest('input, select, a, [data-no-accordion]')) return;

    var details = summary.parentElement;
    if (!details || details.tagName !== 'DETAILS') return;

    if (prefersReducedMotion()) return; // allow native browser toggle cleanly

    e.preventDefault();
    toggleDetailsAccordion(details, summary);
  }, false);

  // Sync initial aria-expanded and open class on existing <details> elements
  function initDetailsA11y() {
    var allDetails = document.querySelectorAll('details');
    for (var i = 0; i < allDetails.length; i++) {
      var d = allDetails[i];
      var s = d.querySelector(':scope > summary');
      if (s) s.setAttribute('aria-expanded', String(!!d.open));
      if (d.open) d.classList.add('ma-is-open');
    }
  }

  // Spring-expand dynamically inserted expandable table drawers (.journal-detail-drawer, .myb-drawer-panel)
  function observeDynamicDrawers() {
    if (prefersReducedMotion()) return;
    var roots = document.querySelectorAll('#view-journal, #view-myb, #journal-table-body, #myb-table-body');
    if (!roots || roots.length === 0) return;
    var CHECK_TAGS = { DIV: 1, TR: 1, SECTION: 1 };
    var obs = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (!node || node.nodeType !== 1 || !CHECK_TAGS[node.tagName]) continue;
          var cls = typeof node.className === 'string' ? node.className : '';
          var drawer = null;
          if (cls.indexOf('journal-detail-drawer') !== -1 || cls.indexOf('myb-drawer-panel') !== -1) {
            drawer = node;
          } else if (cls.indexOf('drawer') !== -1 || cls.indexOf('detail') !== -1 || node.tagName === 'TR') {
            if (node.querySelector && node.firstElementChild) {
              drawer = node.querySelector('.journal-detail-drawer, .myb-drawer-panel');
            }
          }
          if (drawer && !drawer._maAnimated) {
            drawer._maAnimated = true;
            drawer.style.height = '0px';
            drawer.style.opacity = '0';
            animateCollapse(drawer, true);
          }
        }
      }
    });
    for (var r = 0; r < roots.length; r++) {
      obs.observe(roots[r], { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      initDetailsA11y();
      observeDynamicDrawers();
    });
  } else {
    initDetailsA11y();
    observeDynamicDrawers();
  }

  global.motionAccordion = {
    version: '1.0.0',
    animateCollapse: animateCollapse,
    toggleDetails: toggleDetailsAccordion,
    spring: solveSpring,
  };
})(typeof window !== 'undefined' ? window : globalThis);
