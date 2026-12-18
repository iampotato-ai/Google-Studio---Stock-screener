/**
 * Animated Shader Hero Engine (21st.dev @ravikatiyar162 WebGL2 Shader Port)
 * ------------------------------------------------------------------------
 * Full-bleed GPU-accelerated volumetric FBM nebula / plasma light-ray shader
 * for the MomentumScan Landing Page Hero, featuring:
 *   - WebGL2 (#version 300 es) primary renderer with automatic WebGL1 fallback
 *   - Interactive pointer/touch parallax & ripple reaction (smoothly damped)
 *   - Real-time 5-theme Meta Astryx palette morphing (neutral, stone, matcha,
 *     gothic, light) via MutationObserver on data-astryx-theme
 *   - IntersectionObserver + Page Visibility pausing (0% GPU usage offscreen)
 *   - prefers-reduced-motion single-frame static fallback
 */
(function initAnimatedShaderHero(global) {
  'use strict';

  if (global.__animatedShaderHeroLoaded) return;
  global.__animatedShaderHeroLoaded = true;

  var REDUCED_QUERY =
    typeof global.matchMedia === 'function'
      ? global.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function isReducedMotion() {
    return !!(REDUCED_QUERY && REDUCED_QUERY.matches);
  }

  /* 5-Theme Dark 60-30-10 Semantic Shader Palettes (RGB normalized 0..1)
     bg:     deep 60% canvas base
     colA:   10% accent primary volumetric cloud / plasma glow
     colB:   harmonic secondary rim / flare
     light:  0.0 (all 5 themes are dark-mode)
     gain:   luminous intensity calibrated for WCAG text legibility */
  var THEME_PALETTES = {
    obsidian: {
      bg: [0.043, 0.051, 0.067],     // #0B0D11 Charcoal obsidian
      colA: [0.961, 0.620, 0.043],   // #F59E0B Warm trading amber
      colB: [0.340, 0.420, 0.560],   // Cool slate graphite rim
      light: 0.0,
      gain: 0.86
    },
    cobalt: {
      bg: [0.031, 0.047, 0.078],     // #080C14 Midnight navy
      colA: [0.220, 0.741, 0.973],   // #38BDF8 Electric sky cyan
      colB: [0.165, 0.365, 0.780],   // Deep institutional cobalt
      light: 0.0,
      gain: 0.90
    },
    emerald: {
      bg: [0.039, 0.059, 0.051],     // #0A0F0D Carbon forest
      colA: [0.063, 0.725, 0.506],   // #10B981 Luminous emerald
      colB: [0.160, 0.540, 0.480],   // Deep jade teal glow
      light: 0.0,
      gain: 0.86
    },
    copper: {
      bg: [0.063, 0.055, 0.051],     // #100E0D Volcanic espresso
      colA: [0.918, 0.482, 0.322],   // #EA7B52 Warm volcanic copper
      colB: [0.680, 0.310, 0.220],   // Smoldering ember bronze
      light: 0.0,
      gain: 0.88
    },
    indigo: {
      bg: [0.020, 0.020, 0.031],     // #050508 True OLED black
      colA: [0.506, 0.549, 0.973],   // #818CF8 Crisp OLED indigo
      colB: [0.760, 0.440, 0.960],   // Starlight violet filament
      light: 0.0,
      gain: 0.94
    }
  };

  var LEGACY_MAP = {
    neutral: 'obsidian',
    light: 'obsidian',
    stone: 'cobalt',
    matcha: 'emerald',
    gothic: 'indigo'
  };

  function getActiveThemeKey() {
    var attr =
      (document.documentElement && document.documentElement.getAttribute('data-astryx-theme')) ||
      (document.body && document.body.getAttribute('data-astryx-theme')) ||
      'obsidian';
    var resolved = LEGACY_MAP[attr] || attr;
    return THEME_PALETTES[resolved] ? resolved : 'obsidian';
  }

  /* =========================================================================
     GLSL SHADERS (WebGL2 #version 300 es + WebGL1 fallback)
     Inspired directly by 21st.dev @ravikatiyar162 animated-shader-hero
     ========================================================================= */
  var VERTEX_SRC_2 = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 position;',
    'void main() {',
    '  gl_Position = vec4(position, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAGMENT_SRC_2 = [
    '#version 300 es',
    'precision highp float;',
    'out vec4 O;',
    'uniform vec2 resolution;',
    'uniform float time;',
    'uniform vec2 move;',
    'uniform vec2 touch;',
    'uniform float pointerActive;',
    'uniform vec3 uBg;',
    'uniform vec3 uColA;',
    'uniform vec3 uColB;',
    'uniform float uLightMode;',
    'uniform float uGain;',
    '',
    '#define FC gl_FragCoord.xy',
    '#define T time',
    '#define R resolution',
    '#define MN min(R.x, R.y)',
    '',
    'float rnd(vec2 p) {',
    '  p = fract(p * vec2(12.9898, 78.233));',
    '  p += dot(p, p + 34.56);',
    '  return fract(p.x * p.y);',
    '}',
    '',
    'float noise(in vec2 p) {',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  vec2 u = f * f * (3.0 - 2.0 * f);',
    '  float a = rnd(i);',
    '  float b = rnd(i + vec2(1.0, 0.0));',
    '  float c = rnd(i + vec2(0.0, 1.0));',
    '  float d = rnd(i + vec2(1.0, 1.0));',
    '  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);',
    '}',
    '',
    'float fbm(vec2 p) {',
    '  float t = 0.0;',
    '  float a = 0.5;',
    '  mat2 m = mat2(1.0, -0.5, 0.2, 1.2);',
    '  for (int i = 0; i < 4; i++) {',
    '    t += a * noise(p);',
    '    p *= 2.0 * m;',
    '    a *= 0.5;',
    '  }',
    '  return t;',
    '}',
    '',
    'float clouds(vec2 p) {',
    '  float d = 1.0;',
    '  float t = 0.0;',
    '  for (float i = 0.0; i < 2.0; i++) {',
    '    float a = d * fbm(i * 10.0 + p.x * 0.2 + 0.2 * (1.0 + i) * p.y + d + i * i + p);',
    '    t = mix(t, d, a);',
    '    d = a;',
    '    p *= 2.0 / (i + 1.0);',
    '  }',
    '  return t;',
    '}',
    '',
    'void main(void) {',
    '  vec2 uv = (FC - 0.5 * R) / MN;',
    '  vec2 st = uv * vec2(2.0, 1.0);',
    '',
    '  // Subtle pointer-reactive parallax warp',
    '  vec2 ptr = (touch - 0.5 * R) / MN;',
    '  vec2 drift = move * 0.00055;',
    '  vec2 pCloud = st + drift;',
    '',
    '  // Volumetric cosmic cloud layer',
    '  float bg = clouds(vec2(pCloud.x + T * 0.28, -pCloud.y));',
    '',
    '  // Radial light rays & harmonic sweeps',
    '  vec2 q = uv * (1.0 - 0.22 * (sin(T * 0.18) * 0.5 + 0.5));',
    '  q += drift * 0.35;',
    '',
    '  vec3 energy = vec3(0.0);',
    '  for (float i = 1.0; i < 7.0; i++) {',
    '    q += 0.1 * cos(i * vec2(0.1 + 0.01 * i, 0.8) + i * i + T * 0.36 + 0.1 * q.x);',
    '    vec2 p = q;',
    '    float d = length(p);',
    '    vec3 tint = mix(uColA, uColB, 0.5 + 0.5 * sin(i * 0.85 + T * 0.22));',
    '    energy += (0.00145 / (d + 0.009)) * (tint * 1.15 + 0.18);',
    '    float b = noise(i + p + bg * 1.65);',
    '    energy += (0.0020 * b / (length(max(p, vec2(b * p.x * 0.02, p.y))) + 0.015)) * tint;',
    '  }',
    '',
    '  // Interactive cursor halo ripple',
    '  float ptrDist = length(uv - ptr);',
    '  float ptrGlow = pointerActive * exp(-ptrDist * 3.4) * 0.28;',
    '  vec3 cursorTint = mix(uColB, uColA, 0.45) * ptrGlow;',
    '',
    '  // Soft directional cloud coloring',
    '  vec3 cloudCol = mix(uColA * 0.42, uColB * 0.58, clamp(bg * 0.92, 0.0, 1.0));',
    '  vec3 raw = mix(energy * 0.58, cloudCol, 0.46) + cursorTint;',
    '',
    '  // Filmic tone-curve compression so highlights stay silky and never clip harsh neon',
    '  raw = 1.0 - exp(-raw * (1.15 * uGain));',
    '',
    '  // Soft edge framing so hero text on left stays super legible and visual peaks near right/center',
    '  float focusMask = smoothstep(1.35, 0.08, length((FC / R - vec2(0.58, 0.42)) * vec2(1.15, 1.35)));',
    '  float ribbon = clamp(bg * 0.65 + length(raw) * 0.48, 0.0, 1.0);',
    '',
    '  vec3 finalCol;',
    '  if (uLightMode > 0.5) {',
    '    // Daylight Mode: airy translucent porcelain ribbons instead of dark space',
    '    vec3 lightRibbon = mix(uBg, mix(uColA, uColB, bg * 0.65), ribbon * 0.26 * uGain);',
    '    vec3 lightFlare = mix(uColA, uColB, 0.55) * (length(energy) * 0.095 * focusMask);',
    '    finalCol = clamp(mix(uBg, lightRibbon + lightFlare * 0.45, 0.25 + 0.75 * focusMask), 0.0, 1.0);',
    '  } else {',
    '    // Dark Institutional Themes: obsidian base infused with luminous plasma clouds',
    '    finalCol = uBg + raw * (0.28 + 0.72 * focusMask);',
    '    finalCol = clamp(finalCol, 0.0, 1.0);',
    '  }',
    '',
    '  O = vec4(finalCol, 1.0);',
    '}'
  ].join('\n');

  /* WebGL1 fallback shaders (for older Safari / embedded GPUs without WebGL2) */
  var VERTEX_SRC_1 = [
    'precision highp float;',
    'attribute vec2 position;',
    'void main() {',
    '  gl_Position = vec4(position, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAGMENT_SRC_1 = FRAGMENT_SRC_2
    .replace('#version 300 es\n', '')
    .replace('out vec4 O;\n', '')
    .replace('O = vec4(finalCol, 1.0);', 'gl_FragColor = vec4(finalCol, 1.0);');

  function compileShader(gl, type, source) {
    var shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createProgram(gl, vSrc, fSrc) {
    var vs = compileShader(gl, gl.VERTEX_SHADER, vSrc);
    var fs = compileShader(gl, gl.FRAGMENT_SHADER, fSrc);
    if (!vs || !fs) return null;
    var prog = gl.createProgram();
    if (!prog) return null;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function mountAnimatedShaderHero() {
    var canvas = document.getElementById('hero-shader-canvas');
    var heroSection = canvas ? canvas.closest('.hero-section') : null;
    if (!canvas || !heroSection) return;

    var gl = null;
    var isWebGL2 = false;
    try {
      gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      if (gl) {
        isWebGL2 = true;
      } else {
        gl =
          canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false }) ||
          canvas.getContext('experimental-webgl');
      }
    } catch (_) {
      gl = null;
    }

    if (!gl) {
      heroSection.classList.add('hero-shader-fallback');
      return;
    }

    var program = createProgram(
      gl,
      isWebGL2 ? VERTEX_SRC_2 : VERTEX_SRC_1,
      isWebGL2 ? FRAGMENT_SRC_2 : FRAGMENT_SRC_1
    );

    if (!program) {
      heroSection.classList.add('hero-shader-fallback');
      return;
    }

    // Full-screen quad
    var buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, 1, -1, -1, 1, 1, 1, -1]),
      gl.STATIC_DRAW
    );

    var posLoc = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    var uniforms = {
      resolution: gl.getUniformLocation(program, 'resolution'),
      time: gl.getUniformLocation(program, 'time'),
      move: gl.getUniformLocation(program, 'move'),
      touch: gl.getUniformLocation(program, 'touch'),
      pointerActive: gl.getUniformLocation(program, 'pointerActive'),
      uBg: gl.getUniformLocation(program, 'uBg'),
      uColA: gl.getUniformLocation(program, 'uColA'),
      uColB: gl.getUniformLocation(program, 'uColB'),
      uLightMode: gl.getUniformLocation(program, 'uLightMode'),
      uGain: gl.getUniformLocation(program, 'uGain')
    };

    // Smoothly interpolated theme palette state
    var initPal = THEME_PALETTES[getActiveThemeKey()];
    var cur = {
      bg: initPal.bg.slice(),
      colA: initPal.colA.slice(),
      colB: initPal.colB.slice(),
      light: initPal.light,
      gain: initPal.gain
    };
    var targetPal = initPal;

    function syncTargetTheme() {
      targetPal = THEME_PALETTES[getActiveThemeKey()] || THEME_PALETTES.neutral;
      if (isReducedMotion()) {
        cur.bg = targetPal.bg.slice();
        cur.colA = targetPal.colA.slice();
        cur.colB = targetPal.colB.slice();
        cur.light = targetPal.light;
        cur.gain = targetPal.gain;
        renderFrame(18000);
      }
    }

    // Watch live theme switches on <html> & <body>
    if (typeof MutationObserver === 'function') {
      var themeObserver = new MutationObserver(syncTargetTheme);
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-astryx-theme', 'data-theme'] });
      if (document.body) {
        themeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-astryx-theme', 'data-theme'] });
      }
    }

    // Pointer interactivity state (smoothly damped)
    var pointer = {
      x: 0,
      y: 0,
      tx: 0,
      ty: 0,
      moveX: 0,
      moveY: 0,
      targetMoveX: 0,
      targetMoveY: 0,
      active: 0,
      targetActive: 0
    };

    var dpr = 0.55;
    var cachedHeroBounds = { left: 0, topDoc: 0, width: 1, height: 1 };

    function resize() {
      // Soft atmospheric clouds look silky at 0.55x scale while cutting fragment shader work by ~4.5x
      dpr = Math.min(0.6, (global.devicePixelRatio || 1) * 0.5);
      var rect = heroSection.getBoundingClientRect();
      var sy = global.scrollY || (document.documentElement ? document.documentElement.scrollTop : 0) || 0;
      cachedHeroBounds.left = rect.left;
      cachedHeroBounds.topDoc = rect.top + sy;
      cachedHeroBounds.width = Math.max(1, rect.width);
      cachedHeroBounds.height = Math.max(1, rect.height);

      var w = Math.max(1, Math.floor(rect.width * dpr));
      var h = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      if (pointer.x === 0 && pointer.y === 0) {
        pointer.x = pointer.tx = w * 0.62;
        pointer.y = pointer.ty = h * 0.5;
      }
    }

    function onPointerMove(e) {
      if (cachedHeroBounds.width <= 1 || cachedHeroBounds.height <= 1) return;
      var sy = global.scrollY || (document.documentElement ? document.documentElement.scrollTop : 0) || 0;
      var rectTop = cachedHeroBounds.topDoc - sy;
      var clientX = e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
      var clientY = e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY;
      var relX = (clientX - cachedHeroBounds.left) * dpr;
      var relY = (cachedHeroBounds.height - (clientY - rectTop)) * dpr;
      pointer.tx = relX;
      pointer.ty = relY;
      pointer.targetMoveX = ((clientX - cachedHeroBounds.left) / cachedHeroBounds.width - 0.5) * 320;
      pointer.targetMoveY = ((clientY - rectTop) / cachedHeroBounds.height - 0.5) * 220;
      pointer.targetActive = 1.0;
    }

    function onPointerLeave() {
      pointer.targetActive = 0.0;
      pointer.targetMoveX = 0;
      pointer.targetMoveY = 0;
    }

    heroSection.addEventListener('pointermove', onPointerMove, { passive: true });
    heroSection.addEventListener('pointerleave', onPointerLeave, { passive: true });
    heroSection.addEventListener('touchmove', onPointerMove, { passive: true });
    heroSection.addEventListener('touchend', onPointerLeave, { passive: true });

    var rafId = 0;
    var isVisible = true;
    var isScrolling = false;
    var scrollResumeTimer = 0;
    var startTime = 0;
    var lastDrawMs = 0;
    var FRAME_INTERVAL_MS = 33; // Cap ambient WebGL shader to ~30fps so main thread & GPU stay silky

    function renderFrame(nowMs) {
      if (!startTime) startTime = nowMs;
      var elapsed = (nowMs - startTime) * 0.001 + 14.0;

      // Smoothly interpolate theme colors & pointer coordinates
      var k = 0.1;
      for (var i = 0; i < 3; i++) {
        cur.bg[i] = lerp(cur.bg[i], targetPal.bg[i], k);
        cur.colA[i] = lerp(cur.colA[i], targetPal.colA[i], k);
        cur.colB[i] = lerp(cur.colB[i], targetPal.colB[i], k);
      }
      cur.light = lerp(cur.light, targetPal.light, k);
      cur.gain = lerp(cur.gain, targetPal.gain, k);

      pointer.x = lerp(pointer.x, pointer.tx, 0.11);
      pointer.y = lerp(pointer.y, pointer.ty, 0.11);
      pointer.moveX = lerp(pointer.moveX, pointer.targetMoveX, 0.07);
      pointer.moveY = lerp(pointer.moveY, pointer.targetMoveY, 0.07);
      pointer.active = lerp(pointer.active, pointer.targetActive, 0.11);

      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
      gl.uniform1f(uniforms.time, elapsed);
      gl.uniform2f(uniforms.move, pointer.moveX, pointer.moveY);
      gl.uniform2f(uniforms.touch, pointer.x, pointer.y);
      gl.uniform1f(uniforms.pointerActive, pointer.active);
      gl.uniform3f(uniforms.uBg, cur.bg[0], cur.bg[1], cur.bg[2]);
      gl.uniform3f(uniforms.uColA, cur.colA[0], cur.colA[1], cur.colA[2]);
      gl.uniform3f(uniforms.uColB, cur.colB[0], cur.colB[1], cur.colB[2]);
      gl.uniform1f(uniforms.uLightMode, cur.light);
      gl.uniform1f(uniforms.uGain, cur.gain);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function loop(nowMs) {
      rafId = 0;
      if (!isVisible || isScrolling || document.hidden || isReducedMotion()) return;
      if (nowMs - lastDrawMs >= FRAME_INTERVAL_MS) {
        lastDrawMs = nowMs;
        renderFrame(nowMs);
      }
      rafId = global.requestAnimationFrame(loop);
    }

    function start() {
      if (isReducedMotion()) {
        renderFrame(18000);
        return;
      }
      if (!rafId && isVisible && !isScrolling && !document.hidden) {
        rafId = global.requestAnimationFrame(loop);
      }
    }

    function stop() {
      if (rafId) {
        global.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    // Pause WebGL shader briefly while user actively scrolls for silky 60fps scroll responsiveness
    global.addEventListener('scroll', function () {
      isScrolling = true;
      stop();
      if (scrollResumeTimer) global.clearTimeout(scrollResumeTimer);
      scrollResumeTimer = global.setTimeout(function () {
        scrollResumeTimer = 0;
        isScrolling = false;
        start();
      }, 120);
    }, { passive: true });

    // Pause automatically when hero is scrolled out of viewport
    if (typeof IntersectionObserver === 'function') {
      var io = new IntersectionObserver(
        function (entries) {
          var entry = entries[0];
          isVisible = !!(entry && entry.isIntersecting);
          if (isVisible) start();
          else stop();
        },
        { threshold: 0.02 }
      );
      io.observe(heroSection);
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stop();
      else start();
    });

    var resizeRafId = 0;
    function scheduleHeroResize() {
      if (resizeRafId) return;
      resizeRafId = global.requestAnimationFrame(function () {
        resizeRafId = 0;
        resize();
        if (isReducedMotion()) renderFrame(18000);
      });
    }

    if (typeof ResizeObserver === 'function') {
      var ro = new ResizeObserver(scheduleHeroResize);
      ro.observe(heroSection);
    } else {
      global.addEventListener('resize', scheduleHeroResize, { passive: true });
    }

    resize();
    heroSection.classList.add('hero-shader-ready');
    start();

    global.animatedShaderHero = {
      resize: resize,
      syncTheme: syncTargetTheme,
      pause: stop,
      resume: start
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAnimatedShaderHero);
  } else {
    mountAnimatedShaderHero();
  }
})(window);
