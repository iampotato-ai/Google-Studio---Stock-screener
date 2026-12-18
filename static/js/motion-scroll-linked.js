/**
 * Motion.dev Scroll-Linked Animation Engine (vue-scroll-linked pattern)
 * -------------------------------------------------------------------
 * Vanilla JS port of Motion's `useScroll` + `useSpring` + `useTransform`:
 *   1. Spring-smoothed `scaleX` scroll progress hairline pinned to the sticky
 *      header bottom edge across both the Trading Terminal (.astryx-topbar)
 *      and the Landing Page (.landing-header).
 *   2. Scoped container scroll-linked progress hairline for the Stock Inspector
 *      Drawer (#astryx-insp-body -> .astryx-inspector-header) and Section News
 *      Modal (#sec-news-modal-feed).
 *   3. Floating Back-to-Top circular SVG progress ring driven continuously by
 *      the spring-smoothed scroll progress value.
 *   4. Landing Page `useScroll({ target })` + `useTransform` GPU-only parallax
 *      depth & active navigation anchor synchronization.
 *
 * Strictly compositor-only (transform, opacity, SVG stroke-dashoffset),
 * zero-latency content availability, and prefers-reduced-motion compliant.
 */
(function initMotionScrollLinked(global) {
  'use strict';

  if (global.__motionScrollLinkedLoaded) return;
  global.__motionScrollLinkedLoaded = true;

  var REDUCED_MOTION_QUERY =
    typeof global.matchMedia === 'function'
      ? global.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function prefersReducedMotion() {
    return !!(REDUCED_MOTION_QUERY && REDUCED_MOTION_QUERY.matches);
  }

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  /**
   * Motion.dev `useTransform(value, inputRange, outputRange)`
   * Clamped piecewise linear interpolation across numeric ranges.
   */
  function useTransform(value, inputRange, outputRange) {
    if (!Array.isArray(inputRange) || !Array.isArray(outputRange) || inputRange.length < 2) {
      return outputRange && outputRange.length ? outputRange[0] : value;
    }
    var n = Math.min(inputRange.length, outputRange.length);
    if (value <= inputRange[0]) return outputRange[0];
    if (value >= inputRange[n - 1]) return outputRange[n - 1];
    for (var i = 0; i < n - 1; i++) {
      var x0 = inputRange[i];
      var x1 = inputRange[i + 1];
      if (value >= x0 && value <= x1) {
        var span = x1 - x0;
        var t = span === 0 ? 0 : (value - x0) / span;
        return outputRange[i] + (outputRange[i + 1] - outputRange[i]) * t;
      }
    }
    return outputRange[n - 1];
  }

  /**
   * Damped harmonic oscillator matching Motion's `useSpring(scrollYProgress, { stiffness, damping, restDelta })`.
   * Runs rAF only while moving and sleeps cleanly at rest (0% idle CPU).
   */
  function createSpringValue(initial, options) {
    var cfg = options || {};
    var stiffness = cfg.stiffness != null ? cfg.stiffness : 180;
    var damping = cfg.damping != null ? cfg.damping : 28;
    var mass = cfg.mass != null ? cfg.mass : 1;
    var restDelta = cfg.restDelta != null ? cfg.restDelta : 0.0005;

    var current = typeof initial === 'number' ? initial : 0;
    var target = current;
    var velocity = 0;
    var rafId = 0;
    var lastTime = 0;
    var listeners = [];

    function notify(val) {
      for (var i = 0; i < listeners.length; i++) {
        try {
          listeners[i](val);
        } catch (_) {}
      }
    }

    function step(now) {
      rafId = 0;
      if (!lastTime) lastTime = now;
      var dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      // Sub-step integration for numerical stability across 60Hz-240Hz displays
      var subSteps = dt > 0.012 ? 2 : 1;
      var h = dt / subSteps;
      for (var s = 0; s < subSteps; s++) {
        var force = -stiffness * (current - target);
        var damper = -damping * velocity;
        var accel = (force + damper) / mass;
        velocity += accel * h;
        current += velocity * h;
      }

      if (Math.abs(target - current) <= restDelta && Math.abs(velocity) <= restDelta * 10) {
        current = target;
        velocity = 0;
        lastTime = 0;
        notify(current);
        return;
      }

      notify(current);
      rafId = global.requestAnimationFrame(step);
    }

    return {
      get: function () {
        return current;
      },
      set: function (nextTarget) {
        target = nextTarget;
        if (prefersReducedMotion()) {
          if (rafId) {
            global.cancelAnimationFrame(rafId);
            rafId = 0;
          }
          current = nextTarget;
          velocity = 0;
          lastTime = 0;
          notify(current);
          return;
        }
        if (Math.abs(target - current) <= restDelta && Math.abs(velocity) <= restDelta) {
          current = target;
          velocity = 0;
          notify(current);
          return;
        }
        if (!rafId) {
          lastTime = 0;
          rafId = global.requestAnimationFrame(step);
        }
      },
      jump: function (val) {
        if (rafId) {
          global.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        current = val;
        target = val;
        velocity = 0;
        lastTime = 0;
        notify(current);
      },
      onChange: function (fn) {
        if (typeof fn === 'function') listeners.push(fn);
        return function unsubscribe() {
          var idx = listeners.indexOf(fn);
          if (idx !== -1) listeners.splice(idx, 1);
        };
      },
      destroy: function () {
        if (rafId) {
          global.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        listeners.length = 0;
      }
    };
  }

  /**
   * Compute normalized [0, 1] vertical scroll metrics for either window or a container element.
   */
  function readScrollMetrics(container) {
    if (!container || container === global || container === document || container === document.documentElement || container === document.body) {
      var docEl = document.documentElement;
      var body = document.body;
      var scrollY = global.scrollY != null ? global.scrollY : (docEl ? docEl.scrollTop : 0);
      var scrollHeight = Math.max(
        docEl ? docEl.scrollHeight : 0,
        body ? body.scrollHeight : 0
      );
      var viewportHeight = global.innerHeight || (docEl ? docEl.clientHeight : 0);
      var maxScroll = Math.max(0, scrollHeight - viewportHeight);
      var progress = maxScroll > 1 ? clamp(scrollY / maxScroll, 0, 1) : 0;
      return { scrollY: scrollY, maxScroll: maxScroll, progress: progress, scrollable: maxScroll > 24 };
    }
    var cScrollTop = container.scrollTop || 0;
    var cMax = Math.max(0, (container.scrollHeight || 0) - (container.clientHeight || 0));
    var cProgress = cMax > 1 ? clamp(cScrollTop / cMax, 0, 1) : 0;
    return { scrollY: cScrollTop, maxScroll: cMax, progress: cProgress, scrollable: cMax > 24 };
  }

  /**
   * Compute target element visibility progress [0, 1] as it moves through the viewport.
   * mode 'enter-exit': 0 when top enters bottom of viewport -> 1 when bottom leaves top of viewport
   * mode 'start-end':  0 when top hits top of viewport -> 1 when bottom hits top of viewport
   */
  function readTargetProgress(el, mode) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return 0;
    var rect = el.getBoundingClientRect();
    var vh = global.innerHeight || document.documentElement.clientHeight || 800;
    if (mode === 'start-end') {
      var total = Math.max(1, rect.height);
      return clamp(-rect.top / total, 0, 1);
    }
    // Default 'enter-exit'
    var travel = vh + rect.height;
    if (travel <= 1) return 0;
    return clamp((vh - rect.top) / travel, 0, 1);
  }

  /**
   * Public `useScroll` helper for custom scroll-linked bindings.
   */
  function useScroll(options, onUpdate) {
    var opts = options || {};
    var container = opts.container || null;
    var target = opts.target || null;
    var mode = opts.mode || 'enter-exit';
    var spring = opts.spring === false
      ? null
      : createSpringValue(0, typeof opts.spring === 'object' ? opts.spring : { stiffness: 180, damping: 28, restDelta: 0.0005 });

    var rawProgress = 0;
    var scheduled = false;

    function compute() {
      scheduled = false;
      var metrics = target
        ? { progress: readTargetProgress(target, mode), scrollY: global.scrollY || 0, maxScroll: 1, scrollable: true }
        : readScrollMetrics(container);
      rawProgress = metrics.progress;
      if (spring) {
        spring.set(rawProgress);
      } else if (typeof onUpdate === 'function') {
        onUpdate(rawProgress, metrics);
      }
    }

    function schedule() {
      if (!scheduled) {
        scheduled = true;
        global.requestAnimationFrame(compute);
      }
    }

    if (spring && typeof onUpdate === 'function') {
      spring.onChange(function (smoothed) {
        onUpdate(smoothed, readScrollMetrics(container));
      });
    }

    var eventTarget = container || global;
    eventTarget.addEventListener('scroll', schedule, { passive: true });
    global.addEventListener('resize', schedule, { passive: true });
    compute();

    return {
      getProgress: function () {
        return spring ? spring.get() : rawProgress;
      },
      refresh: schedule,
      jump: function (v) {
        rawProgress = v;
        if (spring) spring.jump(v);
        else if (typeof onUpdate === 'function') onUpdate(v, readScrollMetrics(container));
      },
      destroy: function () {
        eventTarget.removeEventListener('scroll', schedule);
        global.removeEventListener('resize', schedule);
        if (spring) spring.destroy();
      }
    };
  }

  /* =========================================================================
     UI MOUNTING: GLOBAL HEADER PROGRESS BAR + BACK-TO-TOP RING + SCOPED BARS
     ========================================================================= */
  var state = {
    initialized: false,
    trackEl: null,
    barEl: null,
    topBtnEl: null,
    ringCircleEl: null,
    ringCircumference: 2 * Math.PI * 16,
    scrollSpring: null,
    activeScrollContainer: null,
    scrollHideTimer: 0,
    containerTracks: [],
    landingSectionLinks: [],
    landingHero: null,
    landingParallaxNodes: []
  };

  function createProgressTrackElement(extraClass) {
    var track = document.createElement('div');
    track.className = 'ms-scroll-linked-track' + (extraClass ? ' ' + extraClass : '');
    track.setAttribute('aria-hidden', 'true');

    var bar = document.createElement('div');
    bar.className = 'ms-scroll-linked-bar';
    bar.style.transform = 'scaleX(0)';
    track.appendChild(bar);

    return { track: track, bar: bar };
  }

  function mountHeaderProgressBar() {
    if (state.trackEl) return;

    var topbar = document.querySelector('.astryx-topbar');
    var landingHeader = document.querySelector('.landing-header');
    var host = topbar || landingHeader;

    var created = createProgressTrackElement(
      topbar ? 'ms-scroll-host-topbar' : (landingHeader ? 'ms-scroll-host-landing' : 'ms-scroll-host-fixed')
    );
    state.trackEl = created.track;
    state.barEl = created.bar;

    if (host) {
      host.appendChild(state.trackEl);
    } else if (document.body) {
      document.body.appendChild(state.trackEl);
    }
  }

  function mountBackToTopRing() {
    if (state.topBtnEl || !document.body) return;

    var C = state.ringCircumference;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'ms-scroll-top-btn';
    btn.className = 'ms-scroll-top-btn';
    btn.setAttribute('aria-label', 'Scroll back to top');
    btn.setAttribute('title', 'Back to top');
    btn.innerHTML =
      '<svg class="ms-scroll-ring-svg" viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">' +
        '<circle class="ms-scroll-ring-track" cx="20" cy="20" r="16" fill="none" stroke-width="2.25"></circle>' +
        '<circle class="ms-scroll-ring-fill" cx="20" cy="20" r="16" fill="none" stroke-width="2.25" ' +
          'stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + C.toFixed(2) + '"></circle>' +
      '</svg>' +
      '<svg class="ms-scroll-ring-arrow" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">' +
        '<path d="M8 12.5V3.5M8 3.5L4.25 7.25M8 3.5L11.75 7.25" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';

    btn.addEventListener('click', function () {
      var behavior = prefersReducedMotion() ? 'auto' : 'smooth';
      var activeCont = state.activeScrollContainer;
      if (activeCont && activeCont.scrollTop > 40) {
        try {
          activeCont.scrollTo({ top: 0, behavior: behavior });
        } catch (_) {
          activeCont.scrollTop = 0;
        }
      }
      try {
        global.scrollTo({ top: 0, behavior: behavior });
      } catch (_) {
        document.documentElement.scrollTop = 0;
      }
    });

    document.body.appendChild(btn);
    state.topBtnEl = btn;
    state.ringCircleEl = btn.querySelector('.ms-scroll-ring-fill');
  }

  /**
   * Attach a crisp scoped scroll-linked progress hairline to a scrollable drawer/modal panel
   * by placing the track cleanly on its header bottom border (zero layout shift).
   */
  function bindScopedContainerTrack(scrollSelector, hostHeaderSelector, extraClass) {
    var scrollEl = document.querySelector(scrollSelector);
    var hostEl = document.querySelector(hostHeaderSelector);
    if (!scrollEl || !hostEl) return null;
    if (hostEl.querySelector('.ms-scroll-linked-track')) return null;

    var created = createProgressTrackElement('ms-scroll-host-scoped' + (extraClass ? ' ' + extraClass : ''));
    hostEl.style.position = hostEl.style.position || 'relative';
    hostEl.appendChild(created.track);

    var spring = createSpringValue(0, { stiffness: 210, damping: 30, restDelta: 0.0006 });
    var activeTimer = 0;

    spring.onChange(function (v) {
      var clamped = clamp(v, 0, 1);
      created.bar.style.transform = 'scaleX(' + clamped.toFixed(4) + ')';
    });

    function syncScoped() {
      var m = readScrollMetrics(scrollEl);
      created.track.classList.toggle('is-scrollable', m.scrollable);
      if (!m.scrollable) {
        spring.jump(0);
        return;
      }
      spring.set(m.progress);
      created.track.classList.add('is-scrolling');
      if (activeTimer) global.clearTimeout(activeTimer);
      activeTimer = global.setTimeout(function () {
        created.track.classList.remove('is-scrolling');
      }, 240);
    }

    scrollEl.addEventListener('scroll', syncScoped, { passive: true });
    if (typeof ResizeObserver === 'function') {
      try {
        var roRafId = 0;
        var ro = new ResizeObserver(function () {
          if (roRafId) return;
          roRafId = global.requestAnimationFrame(function () {
            roRafId = 0;
            syncScoped();
          });
        });
        ro.observe(scrollEl);
      } catch (_) {}
    }

    syncScoped();
    var entry = { scrollEl: scrollEl, hostEl: hostEl, track: created.track, spring: spring, sync: syncScoped };
    state.containerTracks.push(entry);
    return entry;
  }

  /* =========================================================================
     LANDING PAGE SCROLL-LINKED DEPTH & ACTIVE NAV SYNC
     ========================================================================= */
  function setupLandingScrollLinked() {
    if (!document.body || !document.body.classList.contains('landing-page-body')) return;

    // 1. Collect nav anchor targets (#metrics-strip, #scan-gallery-section, #market-intel-bento, #workflow-section)
    var navLinks = Array.prototype.slice.call(document.querySelectorAll('.landing-nav .nav-link[href^="#"]'));
    state.landingSectionLinks = navLinks
      .map(function (link) {
        var id = (link.getAttribute('href') || '').slice(1);
        var section = id ? document.getElementById(id) : null;
        return section ? { link: link, section: section, id: id } : null;
      })
      .filter(Boolean);

    // 2. Hero subtle GPU-only parallax layers
    state.landingHero = document.querySelector('.hero-section');
    state.landingParallaxNodes = [
      { el: document.querySelector('.hero-visual-wrapper'), range: [0, -20] },
      { el: document.querySelector('.hero-radial-glow'), range: [0, 44] },
      { el: document.querySelector('.hero-grid-backdrop'), range: [0, 26] }
    ].filter(function (item) {
      return !!item.el;
    });

    // 3. Inject subtle scroll-linked hairline dividers under landing section headers
    // 3. Inject subtle scroll-linked hairline dividers under landing section headers (cached once!)
    state.landingRuleFills = [];
    var sectionHeaders = document.querySelectorAll('.section-header');
    sectionHeaders.forEach(function (hdr) {
      var fill = hdr.querySelector('.ms-section-scroll-rule-fill');
      if (!fill) {
        var rule = document.createElement('div');
        rule.className = 'ms-section-scroll-rule';
        rule.setAttribute('aria-hidden', 'true');
        fill = document.createElement('div');
        fill.className = 'ms-section-scroll-rule-fill';
        fill.style.transform = 'scaleX(0)';
        rule.appendChild(fill);
        hdr.appendChild(rule);
      }
      var sec = fill.closest('section') || fill.parentElement;
      if (sec) state.landingRuleFills.push({ fill: fill, section: sec, top: 0, height: 1 });
    });

    measureLandingGeometry();
  }

  function measureLandingGeometry() {
    if (!document.body || !document.body.classList.contains('landing-page-body')) return;
    var sy = global.scrollY || (document.documentElement ? document.documentElement.scrollTop : 0) || 0;

    for (var i = 0; i < state.landingSectionLinks.length; i++) {
      var item = state.landingSectionLinks[i];
      var r = item.section.getBoundingClientRect();
      item.top = r.top + sy;
      item.height = r.height;
      item.bottom = item.top + r.height;
    }

    if (state.landingHero) {
      var hr = state.landingHero.getBoundingClientRect();
      state.landingHeroGeom = { top: hr.top + sy, height: Math.max(1, hr.height) };
    }

    var fills = state.landingRuleFills || [];
    for (var f = 0; f < fills.length; f++) {
      var pair = fills[f];
      var fr = pair.section.getBoundingClientRect();
      pair.top = fr.top + sy;
      pair.height = Math.max(1, fr.height);
    }
  }

  function updateLandingScrollEffects(smoothedGlobalProgress) {
    if (!document.body || !document.body.classList.contains('landing-page-body')) return;
    var sy = global.scrollY || (document.documentElement ? document.documentElement.scrollTop : 0) || 0;
    var vh = global.innerHeight || 800;

    // Update active nav link cleanly using cached geometry (zero getBoundingClientRect per frame!)
    if (state.landingSectionLinks.length > 0) {
      var probeY = sy + vh * 0.34;
      var activeId = null;

      for (var i = 0; i < state.landingSectionLinks.length; i++) {
        var item = state.landingSectionLinks[i];
        if (item.top <= probeY && item.bottom > sy + 90) {
          activeId = item.id;
        }
      }
      if (!activeId && smoothedGlobalProgress > 0.92) {
        activeId = state.landingSectionLinks[state.landingSectionLinks.length - 1].id;
      }

      for (var j = 0; j < state.landingSectionLinks.length; j++) {
        var linkItem = state.landingSectionLinks[j];
        linkItem.link.classList.toggle('is-scroll-active', linkItem.id === activeId);
      }
    }

    // Hero GPU-only parallax transforms (skipped under reduced motion)
    if (state.landingHero && state.landingParallaxNodes.length > 0 && state.landingHeroGeom) {
      if (prefersReducedMotion()) {
        for (var k = 0; k < state.landingParallaxNodes.length; k++) {
          state.landingParallaxNodes[k].el.style.transform = '';
        }
      } else {
        var heroTopRel = state.landingHeroGeom.top - sy;
        var heroProg = clamp(-heroTopRel / state.landingHeroGeom.height, 0, 1);
        for (var p = 0; p < state.landingParallaxNodes.length; p++) {
          var node = state.landingParallaxNodes[p];
          var ty = useTransform(heroProg, [0, 1], node.range);
          node.el.style.transform = 'translate3d(0, ' + ty.toFixed(2) + 'px, 0)';
        }
      }
    }

    // Section header hairline scroll-linked fills (cached geometry — zero layout reads per frame!)
    var fills = state.landingRuleFills || [];
    for (var f = 0; f < fills.length; f++) {
      var pair = fills[f];
      var relTop = pair.top - sy;
      var travel = vh + pair.height;
      var secProg = travel > 1 ? clamp((vh - relTop) / travel, 0, 1) : 0;
      var barScale = useTransform(secProg, [0.08, 0.55], [0, 1]);
      pair.fill.style.transform = 'scaleX(' + clamp(barScale, 0, 1).toFixed(4) + ')';
    }
  }

  /* =========================================================================
     GLOBAL SCROLL ENGINE ORCHESTRATION
     ========================================================================= */
  var rafScheduled = false;
  var lastMetrics = { scrollY: 0, maxScroll: 0, progress: 0, scrollable: false };
  var isScrollingClassActive = false;

  function applyVisualProgress(smoothed) {
    var clamped = clamp(smoothed, 0, 1);

    if (state.barEl) {
      state.barEl.style.transform = 'scaleX(' + clamped.toFixed(4) + ')';
    }

    if (state.ringCircleEl) {
      var offset = state.ringCircumference * (1 - clamped);
      state.ringCircleEl.style.strokeDashoffset = offset.toFixed(2);
    }

    updateLandingScrollEffects(clamped);
  }

  var pendingInnerTarget = null;

  function syncGlobalScroll(options) {
    rafScheduled = false;
    var winMetrics = readScrollMetrics(null);
    var metrics = winMetrics;

    if (pendingInnerTarget) {
      var cand = pendingInnerTarget;
      pendingInnerTarget = null;
      if ((!winMetrics.scrollable || winMetrics.scrollY <= 4) && isEligibleInnerWorkspaceScroller(cand)) {
        state.activeScrollContainer = cand;
      }
    }

    // If window itself isn't scrolled but an active inner workspace panel is scrolled, track it
    if (!winMetrics.scrollable && state.activeScrollContainer) {
      var innerMetrics = readScrollMetrics(state.activeScrollContainer);
      if (innerMetrics.scrollable) {
        metrics = innerMetrics;
      } else {
        state.activeScrollContainer = null;
      }
    } else if (winMetrics.scrollable && winMetrics.scrollY > 4) {
      state.activeScrollContainer = null;
    }

    lastMetrics = metrics;

    if (state.topBtnEl) {
      var showTopBtn = metrics.scrollable && metrics.scrollY > 240;
      state.topBtnEl.classList.toggle('is-visible', showTopBtn);
    }

    if (state.trackEl) {
      state.trackEl.classList.toggle('is-scrollable', metrics.scrollable);
      if (metrics.scrollable && metrics.progress > 0.002) {
        if (!isScrollingClassActive) {
          isScrollingClassActive = true;
          state.trackEl.classList.add('is-scrolling');
        }
        if (state.scrollHideTimer) global.clearTimeout(state.scrollHideTimer);
        state.scrollHideTimer = global.setTimeout(function () {
          isScrollingClassActive = false;
          if (state.trackEl) state.trackEl.classList.remove('is-scrolling');
        }, 260);
      }
    }

    if (!state.scrollSpring) return;

    if (options && options.jump) {
      state.scrollSpring.jump(metrics.scrollable ? metrics.progress : 0);
    } else {
      state.scrollSpring.set(metrics.scrollable ? metrics.progress : 0);
    }
  }

  function scheduleGlobalSync() {
    if (!rafScheduled) {
      rafScheduled = true;
      global.requestAnimationFrame(function () {
        syncGlobalScroll();
      });
    }
  }

  function isEligibleInnerWorkspaceScroller(el) {
    if (!el || el === document || el === document.documentElement || el === document.body) return false;
    if (el.nodeType !== 1) return false;
    // Exclude small popovers, dropdowns, notification stacks, and scoped drawer bodies
    if (
      el.closest('.astryx-notif-popover') ||
      el.closest('.astryx-session-popover') ||
      el.closest('.astryx-theme-popover') ||
      el.closest('.astryx-inspector-drawer') ||
      el.closest('.astryx-cmd-overlay') ||
      el.id === 'sec-news-modal-feed'
    ) {
      return false;
    }
    var maxScroll = (el.scrollHeight || 0) - (el.clientHeight || 0);
    return maxScroll > 80 && (el.clientHeight || 0) >= 220 && (el.clientWidth || 0) >= 280;
  }

  function handleCapturedInnerScroll(e) {
    var target = e && e.target;
    if (!target || target === document || target === document.documentElement || target === document.body) {
      scheduleGlobalSync();
      return;
    }
    // Defer all layout reads (scrollHeight/clientHeight) into the coalesced rAF callback
    pendingInnerTarget = target;
    scheduleGlobalSync();
  }

  function resetForWorkspace() {
    state.activeScrollContainer = null;
    pendingInnerTarget = null;
    if (state.scrollSpring) {
      state.scrollSpring.jump(0);
    }
    // Re-measure once after the newly activated workspace layout settles
    global.setTimeout(function () {
      syncGlobalScroll({ jump: true });
      for (var i = 0; i < state.containerTracks.length; i++) {
        state.containerTracks[i].sync();
      }
    }, 100);
  }

  function bootstrap() {
    if (state.initialized) return;
    state.initialized = true;

    state.scrollSpring = createSpringValue(0, {
      stiffness: 180,
      damping: 28,
      mass: 1,
      restDelta: 0.0005
    });
    state.scrollSpring.onChange(applyVisualProgress);

    mountHeaderProgressBar();
    mountBackToTopRing();
    setupLandingScrollLinked();

    // Scoped scroll-linked progress hairlines on key internal drawers & modals
    bindScopedContainerTrack('#astryx-insp-body', '.astryx-inspector-header', 'ms-scroll-inspector');
    bindScopedContainerTrack('#sec-news-modal-feed', '#watchlist-section-news-modal .modal-header, #watchlist-section-news-modal > div > div:first-child', 'ms-scroll-modal');

    global.addEventListener('scroll', scheduleGlobalSync, { passive: true });
    document.addEventListener('scroll', handleCapturedInnerScroll, { passive: true, capture: true });

    var resizeTimer = 0;
    global.addEventListener('resize', function () {
      if (resizeTimer) global.clearTimeout(resizeTimer);
      resizeTimer = global.setTimeout(function () {
        resizeTimer = 0;
        measureLandingGeometry();
        scheduleGlobalSync();
      }, 120);
    }, { passive: true });

    // Reset cleanly when switching workspaces in MomentumScan
    document.addEventListener('astryx:workspace-changed', resetForWorkspace);

    syncGlobalScroll({ jump: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }

  global.motionScrollLinked = {
    useScroll: useScroll,
    useTransform: useTransform,
    createSpringValue: createSpringValue,
    refresh: scheduleGlobalSync,
    resetForWorkspace: resetForWorkspace,
    bindContainerTrack: bindScopedContainerTrack,
    getProgress: function () {
      return state.scrollSpring ? state.scrollSpring.get() : 0;
    }
  };
})(window);
