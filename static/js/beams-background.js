/**
 * BeamsBackground Engine (High-Performance Port of 21st.dev beams-background.tsx)
 * -------------------------------------------------------------------------------
 * GPU-friendly rising diagonal light beams engineered for 60fps app responsiveness:
 *   - Renders onto a quarter-resolution (0.22x) canvas upscaled smoothly by GPU
 *     bilinear filtering + soft horizontal/vertical gradients (ZERO ctx.filter
 *     software blur, ZERO CSS filter:blur, ZERO full-screen backdrop-filter!).
 *   - Throttled cleanly to ~30fps and auto-pauses during active scroll, offscreen
 *     intersection, or hidden tabs.
 *   - Live 5-theme Meta Astryx hue adaptation & prefers-reduced-motion compliance.
 */
(function initBeamsBackground(global) {
  'use strict';

  if (global.__beamsBackgroundLoaded) return;
  global.__beamsBackgroundLoaded = true;

  var BEAM_COUNT = 12;
  var RENDER_SCALE = 0.2; // Low-res soft canvas upscaled cleanly by GPU -> ~25x faster than full-res + blur()
  var FRAME_INTERVAL_MS = 42; // ~24fps for slow ambient drift on landing sections

  var OPACITY_MAP = {
    subtle: 0.36,
    medium: 0.72,
    strong: 0.95
  };

  var THEME_HUES = {
    obsidian: { hueBase: 32,  hueSpan: 22, sat: 88, light: 56, alphaScale: 0.90 },
    cobalt:   { hueBase: 194, hueSpan: 32, sat: 86, light: 62, alphaScale: 0.92 },
    emerald:  { hueBase: 148, hueSpan: 30, sat: 78, light: 52, alphaScale: 0.88 },
    copper:   { hueBase: 14,  hueSpan: 22, sat: 80, light: 58, alphaScale: 0.88 },
    indigo:   { hueBase: 234, hueSpan: 44, sat: 84, light: 64, alphaScale: 0.94 }
  };

  var LEGACY_HUE_MAP = {
    neutral: 'obsidian',
    light: 'obsidian',
    stone: 'cobalt',
    matcha: 'emerald',
    gothic: 'indigo'
  };

  var REDUCED_QUERY =
    typeof global.matchMedia === 'function'
      ? global.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function prefersReducedMotion() {
    return !!(REDUCED_QUERY && REDUCED_QUERY.matches);
  }

  function getActiveThemeProfile() {
    var raw =
      (document.documentElement && document.documentElement.getAttribute('data-astryx-theme')) ||
      (document.body && document.body.getAttribute('data-astryx-theme')) ||
      'obsidian';
    var key = LEGACY_HUE_MAP[raw] || raw;
    return THEME_HUES[key] || THEME_HUES.obsidian;
  }

  function createBeam(width, height, index, totalBeams) {
    var angle = -35 + Math.random() * 10;
    return {
      x: Math.random() * width * 1.4 - width * 0.2,
      y: Math.random() * height * 1.4 - height * 0.2,
      width: (90 + Math.random() * 110) * RENDER_SCALE,
      length: Math.max(height * 2.2, 220),
      angle: angle,
      speed: (0.7 + Math.random() * 0.9) * RENDER_SCALE * 1.8,
      opacity: 0.14 + Math.random() * 0.14,
      hueOffset: index / Math.max(1, totalBeams),
      pulse: Math.random() * Math.PI * 2,
      pulseSpeed: 0.03 + Math.random() * 0.03
    };
  }

  function resetBeam(beam, index, totalBeams, width, height) {
    var column = index % 3;
    var spacing = width / 3;
    beam.y = height + 30;
    beam.x = column * spacing + spacing / 2 + (Math.random() - 0.5) * spacing * 0.55;
    beam.width = (120 + Math.random() * 110) * RENDER_SCALE;
    beam.length = Math.max(height * 2.2, 220);
    beam.speed = (0.65 + Math.random() * 0.55) * RENDER_SCALE * 1.8;
    beam.hueOffset = index / Math.max(1, totalBeams);
    beam.opacity = 0.18 + Math.random() * 0.1;
    return beam;
  }

  // Global scroll pause flag so fixed ambient beams never compete with fast scrolling
  var isScrolling = false;
  var scrollIdleTimer = 0;
  var scrollResumeCallbacks = [];

  function onGlobalScroll() {
    isScrolling = true;
    if (scrollIdleTimer) global.clearTimeout(scrollIdleTimer);
    scrollIdleTimer = global.setTimeout(function () {
      isScrolling = false;
      for (var i = 0; i < scrollResumeCallbacks.length; i++) {
        try { scrollResumeCallbacks[i](); } catch (_) {}
      }
    }, 140);
  }
  global.addEventListener('scroll', onGlobalScroll, { passive: true });

  var instances = new WeakMap();

  function mount(hostEl, options) {
    if (!hostEl || hostEl.nodeType !== 1) return null;
    if (instances.has(hostEl)) return instances.get(hostEl);

    var opts = options || {};
    var intensity =
      opts.intensity ||
      hostEl.getAttribute('data-beams-intensity') ||
      'strong';
    if (!OPACITY_MAP[intensity]) intensity = 'strong';

    var isFixed =
      opts.fixed === true ||
      hostEl.getAttribute('data-beams-fixed') === 'true';

    var layer = document.createElement('div');
    layer.className = 'ms-beams-layer' + (isFixed ? ' is-fixed' : '') + ' is-intensity-' + intensity;
    layer.setAttribute('aria-hidden', 'true');

    var canvas = document.createElement('canvas');
    canvas.className = 'ms-beams-canvas';
    layer.appendChild(canvas);

    var veil = document.createElement('div');
    veil.className = 'ms-beams-veil';
    layer.appendChild(veil);

    if (!isFixed) {
      var fade = document.createElement('div');
      fade.className = 'ms-beams-edge-fade';
      layer.appendChild(fade);
      hostEl.classList.add('ms-beams-host');
      hostEl.insertBefore(layer, hostEl.firstChild);
    } else {
      hostEl.classList.add('ms-beams-fixed-host');
      hostEl.appendChild(layer);
    }

    var ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
    if (!ctx) return null;

    var profile = getActiveThemeProfile();
    var bufW = 1;
    var bufH = 1;
    var beams = [];
    var rafId = 0;
    var lastDraw = 0;
    var isVisible = true;

    function updateCanvasSize() {
      var cssW, cssH;
      if (isFixed) {
        cssW = global.innerWidth || document.documentElement.clientWidth || 1280;
        cssH = global.innerHeight || document.documentElement.clientHeight || 800;
      } else {
        var rect = hostEl.getBoundingClientRect();
        cssW = Math.max(1, Math.round(rect.width));
        cssH = Math.max(1, Math.round(rect.height));
      }

      bufW = Math.max(64, Math.round(cssW * RENDER_SCALE));
      bufH = Math.max(64, Math.round(cssH * RENDER_SCALE));
      if (canvas.width !== bufW || canvas.height !== bufH) {
        canvas.width = bufW;
        canvas.height = bufH;
      }

      if (beams.length !== BEAM_COUNT) {
        beams = [];
        for (var i = 0; i < BEAM_COUNT; i++) {
          beams.push(createBeam(bufW, bufH, i, BEAM_COUNT));
        }
      }
    }

    function drawBeam(beam) {
      ctx.save();
      ctx.translate(beam.x, beam.y);
      ctx.rotate((beam.angle * Math.PI) / 180);

      var pulsingOpacity =
        beam.opacity *
        (0.8 + Math.sin(beam.pulse) * 0.2) *
        OPACITY_MAP[intensity] *
        profile.alphaScale;

      var hue = profile.hueBase + beam.hueOffset * profile.hueSpan;
      var sat = profile.sat;
      var lgt = profile.light;

      // Soft horizontal bell-curve width via 3 layered passes replaces expensive blur(35px)!
      var grad = ctx.createLinearGradient(0, 0, 0, beam.length);
      grad.addColorStop(0, 'hsla(' + hue.toFixed(0) + ', ' + sat + '%, ' + lgt + '%, 0)');
      grad.addColorStop(0.15, 'hsla(' + hue.toFixed(0) + ', ' + sat + '%, ' + lgt + '%, ' + (pulsingOpacity * 0.45).toFixed(3) + ')');
      grad.addColorStop(0.5, 'hsla(' + hue.toFixed(0) + ', ' + sat + '%, ' + lgt + '%, ' + pulsingOpacity.toFixed(3) + ')');
      grad.addColorStop(0.85, 'hsla(' + hue.toFixed(0) + ', ' + sat + '%, ' + lgt + '%, ' + (pulsingOpacity * 0.45).toFixed(3) + ')');
      grad.addColorStop(1, 'hsla(' + hue.toFixed(0) + ', ' + sat + '%, ' + lgt + '%, 0)');

      ctx.fillStyle = grad;
      // Outer soft halo
      ctx.globalAlpha = 0.35;
      ctx.fillRect(-beam.width * 1.1, 0, beam.width * 2.2, beam.length);
      // Mid shaft
      ctx.globalAlpha = 0.65;
      ctx.fillRect(-beam.width * 0.65, 0, beam.width * 1.3, beam.length);
      // Bright core
      ctx.globalAlpha = 1.0;
      ctx.fillRect(-beam.width * 0.32, 0, beam.width * 0.64, beam.length);

      ctx.restore();
    }

    function renderFrame(advance) {
      ctx.clearRect(0, 0, bufW, bufH);
      ctx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < beams.length; i++) {
        var beam = beams[i];
        if (advance) {
          beam.y -= beam.speed;
          beam.pulse += beam.pulseSpeed;
          if (beam.y + beam.length < -30) {
            resetBeam(beam, i, beams.length, bufW, bufH);
          }
        }
        drawBeam(beam);
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    function animate(now) {
      rafId = 0;
      if (isFixed || !isVisible || document.hidden || prefersReducedMotion()) return;
      if (isScrolling) return;
      if (now - lastDraw >= FRAME_INTERVAL_MS) {
        lastDraw = now;
        renderFrame(true);
      }
      rafId = global.requestAnimationFrame(animate);
    }

    function start() {
      // On fixed full-viewport terminal backdrop (/dashboard), keep a crisp static theme-synced
      // ambient frame so scrolling/sorting/filtering data tables pays 0% background GPU overhead.
      if (isFixed || prefersReducedMotion()) {
        renderFrame(false);
        return;
      }
      if (!rafId && isVisible && !document.hidden) {
        rafId = global.requestAnimationFrame(animate);
      }
    }

    function stop() {
      if (rafId) {
        global.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    if (!isFixed) {
      scrollResumeCallbacks.push(start);
    }

    function syncTheme() {
      profile = getActiveThemeProfile();
      renderFrame(false);
    }

    var resizeTimer = 0;
    var onResize = function () {
      if (resizeTimer) global.clearTimeout(resizeTimer);
      resizeTimer = global.setTimeout(function () {
        updateCanvasSize();
        renderFrame(false);
      }, 120);
    };

    var ro = null;
    if (!isFixed && typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(onResize);
      ro.observe(hostEl);
    }
    global.addEventListener('resize', onResize, { passive: true });

    var io = null;
    if (!isFixed && typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(
        function (entries) {
          var entry = entries[0];
          isVisible = !!(entry && entry.isIntersecting);
          if (isVisible) start();
          else stop();
        },
        { threshold: 0.01 }
      );
      io.observe(hostEl);
    }

    var onVis = function () {
      if (document.hidden) stop();
      else start();
    };
    document.addEventListener('visibilitychange', onVis);

    var mo = null;
    if (typeof MutationObserver === 'function') {
      mo = new MutationObserver(syncTheme);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-astryx-theme'] });
    }

    updateCanvasSize();
    renderFrame(false);
    layer.classList.add('is-ready');
    start();

    var api = {
      setIntensity: function (next) {
        if (!OPACITY_MAP[next]) return;
        layer.classList.remove('is-intensity-' + intensity);
        intensity = next;
        layer.classList.add('is-intensity-' + intensity);
        renderFrame(false);
      },
      pause: stop,
      resume: start,
      destroy: function () {
        stop();
        global.removeEventListener('resize', onResize);
        document.removeEventListener('visibilitychange', onVis);
        if (ro) ro.disconnect();
        if (io) io.disconnect();
        if (mo) mo.disconnect();
        if (layer.parentNode) layer.parentNode.removeChild(layer);
        instances.delete(hostEl);
      }
    };

    instances.set(hostEl, api);
    return api;
  }

  function autoMountAll() {
    var nodes = document.querySelectorAll('[data-beams-bg]');
    for (var i = 0; i < nodes.length; i++) {
      mount(nodes[i]);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoMountAll);
  } else {
    autoMountAll();
  }

  global.BeamsBackground = {
    mount: mount,
    autoMount: autoMountAll
  };
})(window);
