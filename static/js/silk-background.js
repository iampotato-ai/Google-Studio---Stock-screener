/**
 * Skins UI — Silk Background (WebGL GLSL Shader Engine)
 * Molten folds of the active theme's colour falling into near-black, lit from the upper right.
 * Ported faithfully from skinsui.dev/components/background/silk with:
 *   - Exact SkinsUI fragment shader + ordered dither to prevent gradient banding
 *   - Smooth exponential 4-stop colour gliding across all 6 MomentumScan themes
 *   - Configurable Speed ('still' | 'slow' | 'medium') and optional SVG Film Grain overlay
 *   - Auto-pause when tab is hidden or element is offscreen; holds 1 frame under reduced motion
 */
(function initSilkBackground(global) {
  'use strict';

  if (global.SilkBackground && global.SilkBackground._initialized) return;

  var SPEED_KEY = 'ms_silk_bg_speed';
  var GRAIN_KEY = 'ms_silk_bg_grain';
  var VALID_SPEEDS = ['still', 'slow', 'medium'];
  var RATE = { still: 0, slow: 0.05, medium: 0.11 };

  // 4-stop silk palettes [uC0 deep, uC1 mid-fold, uC2 accent fold, uC3 upper-right highlight]
  var THEME_PALETTES = {
    obsidian: [
      [0.031, 0.035, 0.047], // #08090C deep obsidian
      [0.145, 0.102, 0.055], // #251A0E dark bronze fold
      [0.851, 0.467, 0.024], // #D97706 molten amber
      [0.992, 0.902, 0.541]  // #FDE68A warm gold sheen
    ],
    cobalt: [
      [0.024, 0.035, 0.067], // #060911 deep midnight
      [0.055, 0.133, 0.267], // #0E2244 slate-blue fold
      [0.055, 0.545, 0.863], // #0E8BDC electric cobalt
      [0.729, 0.902, 0.992]  // #BAE6FD sky highlight
    ],
    emerald: [
      [0.024, 0.043, 0.035], // #060B09 deep carbon
      [0.047, 0.165, 0.122], // #0C2A1F forest silk
      [0.039, 0.620, 0.431], // #0A9E6E molten emerald
      [0.655, 0.953, 0.816]  // #A7F3D0 mint specular
    ],
    copper: [
      [0.043, 0.031, 0.027], // #0B0807 deep volcanic
      [0.173, 0.094, 0.067], // #2C1811 burnt umber
      [0.918, 0.431, 0.255], // #EA6E41 molten copper
      [0.996, 0.843, 0.667]  // #FED7AA warm peach glint
    ],
    indigo: [
      [0.016, 0.016, 0.031], // #040408 OLED void
      [0.102, 0.098, 0.278], // #1A1947 deep indigo
      [0.424, 0.439, 0.945], // #6C70F1 luminous indigo
      [0.878, 0.906, 1.000]  // #E0E7FF pale violet light
    ],
    daylight: [
      [0.855, 0.890, 0.945], // #DAE3F1 cool mist base
      [0.910, 0.937, 0.976], // #E8EFF9 alabaster fold
      [0.725, 0.816, 0.965], // #B9D0F6 soft cobalt silk
      [1.000, 1.000, 1.000]  // #FFFFFF pure highlight
    ]
  };

  var VERTEX_SRC = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';

  var FRAGMENT_SRC = [
    'precision highp float;',
    'uniform vec2 uRes;',
    'uniform float uTime;',
    'uniform vec3 uC0, uC1, uC2, uC3;',
    'float dither() {',
    '  return (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;',
    '}',
    'void main() {',
    '  vec2 uv = gl_FragCoord.xy / uRes;',
    '  vec2 q = (uv * 2.0 - 1.0) * vec2(uRes.x / max(1.0, uRes.y), 1.0);',
    '  float t = uTime;',
    '  for (int i = 0; i < 4; i++) {',
    '    float f = float(i);',
    '    q += 0.32 * vec2(sin(q.y * 1.6 + t * 1.2 + f), cos(q.x * 1.4 - t * 1.0 + f * 1.7));',
    '  }',
    '  float fold = smoothstep(0.1, 0.95, 0.5 + 0.5 * sin(q.x * 1.15 + q.y * 0.85 + t * 1.6));',
    '  float light = smoothstep(-0.25, 1.15, uv.y * 0.65 + uv.x * 0.35);',
    '  vec3 col = mix(uC0, uC1, fold * 0.9);',
    '  col = mix(col, uC2, pow(fold, 3.0) * light * 0.85);',
    '  col = mix(col, uC3, pow(fold, 9.0) * light * 0.45);',
    '  col *= mix(0.5, 1.0, light);',
    '  gl_FragColor = vec4(col + dither(), 1.0);',
    '}'
  ].join('\n');

  function readStore(key, fallback) {
    try {
      var v = global.safeStorage ? global.safeStorage.getItem(key) : localStorage.getItem(key);
      return (v === null || v === undefined || v === '') ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }

  function writeStore(key, val) {
    try {
      if (global.safeStorage) global.safeStorage.setItem(key, String(val));
      else localStorage.setItem(key, String(val));
    } catch (_) {}
  }

  function prefersReducedMotion() {
    return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function getActiveThemeKey() {
    var k = (document.documentElement && document.documentElement.getAttribute('data-astryx-theme')) ||
            (document.body && document.body.getAttribute('data-astryx-theme')) ||
            'obsidian';
    if (k === 'light') k = 'daylight';
    return THEME_PALETTES[k] ? k : 'obsidian';
  }

  function clonePalette(p) {
    return p.map(function (c) { return [c[0], c[1], c[2]]; });
  }

  function compileShader(gl, type, src) {
    var sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function createGrainSvg(uid) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'sk-silk-grain');
    var filter = document.createElementNS(ns, 'filter');
    filter.setAttribute('id', uid);
    var turb = document.createElementNS(ns, 'feTurbulence');
    turb.setAttribute('type', 'fractalNoise');
    turb.setAttribute('baseFrequency', '0.85');
    turb.setAttribute('numOctaves', '3');
    turb.setAttribute('stitchTiles', 'stitch');
    var mat = document.createElementNS(ns, 'feColorMatrix');
    mat.setAttribute('type', 'saturate');
    mat.setAttribute('values', '0');
    filter.appendChild(turb);
    filter.appendChild(mat);
    var rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('width', '100%');
    rect.setAttribute('height', '100%');
    rect.setAttribute('filter', 'url(#' + uid + ')');
    svg.appendChild(filter);
    svg.appendChild(rect);
    return svg;
  }

  var state = {
    speed: 'slow',
    grain: false,
    instances: [],
    uidCounter: 0
  };

  function syncControlsUI() {
    var seg = document.getElementById('silk-speed-picker');
    if (seg) {
      seg.setAttribute('data-speed', state.speed);
      seg.querySelectorAll('[data-silk-speed]').forEach(function (btn) {
        var active = btn.getAttribute('data-silk-speed') === state.speed;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    var grainBtn = document.getElementById('silk-grain-toggle');
    if (grainBtn) {
      grainBtn.setAttribute('aria-checked', state.grain ? 'true' : 'false');
      grainBtn.setAttribute('data-checked', state.grain ? 'true' : 'false');
    }
  }

  function mountHost(hostEl) {
    if (!hostEl || hostEl.nodeType !== 1 || hostEl.__silkMounted) return null;
    hostEl.__silkMounted = true;

    var isFixed = hostEl.getAttribute('data-silk-fixed') === 'true';
    var intensity = hostEl.getAttribute('data-silk-intensity') || (isFixed ? 'subtle' : 'medium');
    var hostSpeed = hostEl.getAttribute('data-silk-speed') || '';
    var hostGrain = hostEl.getAttribute('data-silk-grain');

    var layer = document.createElement('div');
    layer.className = 'sk-silk-layer' + (isFixed ? ' is-fixed' : '') + ' is-intensity-' + intensity;
    layer.setAttribute('aria-hidden', 'true');

    var canvas = document.createElement('canvas');
    canvas.className = 'sk-silk-canvas';
    layer.appendChild(canvas);

    var grainId = 'sk-silk-grain-' + (++state.uidCounter);
    var grainEl = createGrainSvg(grainId);
    layer.appendChild(grainEl);

    if (!isFixed) {
      var edgeFade = document.createElement('div');
      edgeFade.className = 'sk-silk-edge-fade';
      layer.appendChild(edgeFade);
      hostEl.classList.add('sk-silk-host');
      hostEl.insertBefore(layer, hostEl.firstChild);
    } else {
      hostEl.classList.add('sk-silk-fixed-host');
      hostEl.appendChild(layer);
    }

    function applyGrainState() {
      var enabled = (hostGrain === 'true') ? true : state.grain;
      grainEl.classList.toggle('is-visible', Boolean(enabled));
    }
    applyGrainState();

    var gl = null;
    try {
      gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false, powerPreference: 'low-power' }) ||
           canvas.getContext('experimental-webgl', { antialias: false, premultipliedAlpha: false });
    } catch (_) {
      gl = null;
    }

    if (!gl) {
      // Graceful CSS fallback if WebGL is unavailable
      layer.classList.add('is-fallback', 'is-ready');
      return {
        layer: layer,
        setSpeed: function () {},
        setGrain: applyGrainState,
        recolour: function () {},
        destroy: function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }
      };
    }

    var vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SRC);
    var frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SRC);
    var program = gl.createProgram();
    if (!vert || !frag || !program) {
      layer.classList.add('is-fallback', 'is-ready');
      return null;
    }

    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      layer.classList.add('is-fallback', 'is-ready');
      return null;
    }

    gl.useProgram(program);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    var uRes = gl.getUniformLocation(program, 'uRes');
    var uTime = gl.getUniformLocation(program, 'uTime');
    var uCols = [
      gl.getUniformLocation(program, 'uC0'),
      gl.getUniformLocation(program, 'uC1'),
      gl.getUniformLocation(program, 'uC2'),
      gl.getUniformLocation(program, 'uC3')
    ];

    var current = clonePalette(THEME_PALETTES[getActiveThemeKey()]);
    var target = clonePalette(current);
    var time = 7.3;
    var lastNow = performance.now();
    var visible = true;
    var rafId = 0;

    function getEffectiveRate() {
      if (prefersReducedMotion()) return 0;
      var effSpeed = hostSpeed || state.speed;
      return RATE[effSpeed] !== undefined ? RATE[effSpeed] : RATE.slow;
    }

    function resize() {
      var dpr = Math.min(global.devicePixelRatio || 1, 1.5);
      var w = isFixed ? (global.innerWidth || 1440) : (hostEl.clientWidth || 1200);
      var h = isFixed ? (global.innerHeight || 900) : (hostEl.clientHeight || 560);
      var nextW = Math.max(1, Math.round(w * dpr));
      var nextH = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
    }

    var scrollPausedUntil = 0;
    var lastDrawMs = 0;
    global.addEventListener('scroll', function () {
      scrollPausedUntil = performance.now() + 220;
    }, { passive: true, capture: true });

    function draw(now) {
      var reduced = prefersReducedMotion();
      var rate = getEffectiveRate();

      // Check if palette is still gliding between themes
      var needsSmoothGlide = false;
      for (var ci = 0; ci < 4; ci++) {
        for (var cj = 0; cj < 3; cj++) {
          if (Math.abs(target[ci][cj] - current[ci][cj]) > 0.002) {
            needsSmoothGlide = true;
            break;
          }
        }
        if (needsSmoothGlide) break;
      }

      // Pause WebGL redraws during rapid scroll bursts and cap steady ambient motion to ~30fps
      if (!needsSmoothGlide && lastDrawMs > 0 && (now < scrollPausedUntil || (now - lastDrawMs) < 32)) {
        if (visible && !document.hidden && rate > 0) {
          rafId = requestAnimationFrame(draw);
        } else {
          rafId = 0;
        }
        return;
      }

      var dt = Math.min(0.08, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      lastDrawMs = now;

      time += dt * rate * 10;

      // Exponential glide towards target theme colours (or snap under reduced motion)
      var k = reduced ? 1 : (1 - Math.pow(0.001, dt));
      var settling = false;
      for (var i = 0; i < 4; i++) {
        for (var j = 0; j < 3; j++) {
          var diff = target[i][j] - current[i][j];
          current[i][j] += diff * k;
          if (Math.abs(target[i][j] - current[i][j]) > 0.002) settling = true;
        }
      }

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, time);
      for (var c = 0; c < 4; c++) {
        gl.uniform3f(uCols[c], current[c][0], current[c][1], current[c][2]);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (visible && !document.hidden && (rate > 0 || settling)) {
        rafId = requestAnimationFrame(draw);
      } else {
        rafId = 0;
      }
    }

    function wake() {
      if (!rafId) {
        lastNow = performance.now();
        lastDrawMs = 0;
        rafId = requestAnimationFrame(draw);
      }
    }

    function recolour() {
      target = clonePalette(THEME_PALETTES[getActiveThemeKey()]);
      wake();
    }

    var ro = null;
    var resizeRafId = 0;
    function scheduleResize() {
      if (resizeRafId) return;
      resizeRafId = requestAnimationFrame(function () {
        resizeRafId = 0;
        resize();
        wake();
      });
    }
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(scheduleResize);
      ro.observe(isFixed ? document.documentElement : hostEl);
    } else {
      global.addEventListener('resize', scheduleResize);
    }

    var io = null;
    if (!isFixed && typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(function (entries) {
        visible = entries[0] ? entries[0].isIntersecting : true;
        if (visible) wake();
      });
      io.observe(hostEl);
    }

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) wake();
    });

    resize();
    wake();
    requestAnimationFrame(function () { layer.classList.add('is-ready'); });

    var inst = {
      layer: layer,
      setSpeed: function () { wake(); },
      setGrain: applyGrainState,
      recolour: recolour,
      destroy: function () {
        if (rafId) cancelAnimationFrame(rafId);
        if (resizeRafId) cancelAnimationFrame(resizeRafId);
        if (ro) ro.disconnect();
        if (io) io.disconnect();
        if (layer.parentNode) layer.parentNode.removeChild(layer);
      }
    };
    state.instances.push(inst);
    return inst;
  }

  function setSpeed(next) {
    if (VALID_SPEEDS.indexOf(next) === -1) next = 'slow';
    state.speed = next;
    writeStore(SPEED_KEY, next);
    syncControlsUI();
    state.instances.forEach(function (inst) { inst.setSpeed(next); });
  }

  function toggleGrain() {
    state.grain = !state.grain;
    writeStore(GRAIN_KEY, state.grain ? '1' : '0');
    syncControlsUI();
    state.instances.forEach(function (inst) { inst.setGrain(state.grain); });
  }

  function recolourAll() {
    state.instances.forEach(function (inst) { inst.recolour(); });
  }

  function scanAndMount() {
    var nodes = document.querySelectorAll('[data-silk-bg]');
    for (var i = 0; i < nodes.length; i++) {
      mountHost(nodes[i]);
    }
  }

  function init() {
    var savedSpeed = readStore(SPEED_KEY, 'slow');
    state.speed = VALID_SPEEDS.indexOf(savedSpeed) !== -1 ? savedSpeed : 'slow';
    state.grain = readStore(GRAIN_KEY, '0') === '1';

    scanAndMount();
    syncControlsUI();

    document.addEventListener('astryx:theme-changed', recolourAll);
    if (typeof MutationObserver === 'function' && document.documentElement) {
      var mo = new MutationObserver(recolourAll);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-astryx-theme', 'data-theme'] });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.SilkBackground = {
    _initialized: true,
    mount: mountHost,
    scan: scanAndMount,
    setSpeed: setSpeed,
    getSpeed: function () { return state.speed; },
    toggleGrain: toggleGrain,
    isGrainEnabled: function () { return state.grain; },
    recolour: recolourAll
  };
})(window);
