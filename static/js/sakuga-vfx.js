/*!
 * Sakuga VFX Engine for MomentumScan
 * Single shared DPR-aware canvas + auto-sleeping rAF loop implementing anime-style key animation VFX
 * across 7 UI primitives: Buttons, Text Inputs, Tooltips, Progress Bars, Toasts, Tabs, and Toggles.
 * Inspired by https://sakuga-vfx.vercel.app/gallery/
 */
(function (global) {
  'use strict';

  var reducedMotion = false;
  try {
    var mq = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotion = !!(mq && mq.matches);
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', function (e) {
        reducedMotion = !!e.matches;
        if (reducedMotion) clearCanvas();
      });
    }
  } catch (_) {}

  var canvas = null;
  var ctx = null;
  var dpr = 1;
  var effects = [];
  var rafId = 0;
  var lastTime = 0;

  // ============================================================================
  // THEME-ADAPTIVE PALETTE (cached; invalidates only on theme switch)
  // ============================================================================
  var cachedPalette = null;
  function invalidatePalette() {
    cachedPalette = null;
  }
  document.addEventListener('astryx:theme-changed', invalidatePalette);
  if (typeof MutationObserver === 'function' && document.documentElement) {
    try {
      new MutationObserver(invalidatePalette).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-astryx-theme', 'data-theme'],
      });
    } catch (_) {}
  }

  function getPalette() {
    if (cachedPalette) return cachedPalette;
    var style = getComputedStyle(document.documentElement);
    var bodyTheme = document.body ? document.body.getAttribute('data-theme') : '';
    var htmlTheme = document.documentElement.getAttribute('data-astryx-theme') || '';
    var isLight = bodyTheme === 'light' || htmlTheme === 'light';
    cachedPalette = {
      isLight: isLight,
      primary: (style.getPropertyValue('--accent-primary') || '#3B82F6').trim() || '#3B82F6',
      green: (style.getPropertyValue('--accent-green') || '#10B981').trim() || '#10B981',
      amber: (style.getPropertyValue('--accent-amber') || '#F59E0B').trim() || '#F59E0B',
      red: (style.getPropertyValue('--accent-red') || '#EF4444').trim() || '#EF4444',
      ink: isLight ? '#0F172A' : '#F8FAFC',
      smoke: isLight ? 'rgba(100, 116, 139, 0.72)' : 'rgba(226, 232, 240, 0.82)',
      smokeStroke: isLight ? 'rgba(15, 23, 42, 0.45)' : 'rgba(15, 23, 42, 0.65)',
      outline: isLight ? '#0F172A' : '#090D16',
    };
    return cachedPalette;
  }

  // ============================================================================
  // SHARED CANVAS LIFECYCLE (Zero-CPU & Zero-Compositor Layer when idle)
  // ============================================================================
  var canvasVisible = false;
  var canvasW = 0;
  var canvasH = 0;

  function ensureCanvas() {
    if (canvas && canvas.isConnected) return canvas;
    canvas = document.createElement('canvas');
    canvas.id = 'sakuga-vfx-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.display = 'none';
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');
    resizeCanvas();
    return canvas;
  }

  function showCanvas() {
    if (canvas && !canvasVisible) {
      canvas.style.display = 'block';
      canvasVisible = true;
    }
  }

  function hideCanvas() {
    if (canvas && canvasVisible) {
      canvas.style.display = 'none';
      canvasVisible = false;
    }
  }

  function resizeCanvas() {
    if (!canvas) return;
    // Cap DPR to 1 for lightweight transient impact particles (4x less GPU fill rate)
    dpr = 1;
    canvasW = Math.max(1, global.innerWidth || 1280);
    canvasH = Math.max(1, global.innerHeight || 800);
    if (canvas.width !== canvasW || canvas.height !== canvasH) {
      canvas.width = canvasW;
      canvas.height = canvasH;
    }
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  function clearCanvas() {
    effects.length = 0;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (ctx && canvas) {
      ctx.clearRect(0, 0, canvasW || canvas.width, canvasH || canvas.height);
    }
    hideCanvas();
  }

  function pushEffect(fx) {
    if (reducedMotion) return;
    ensureCanvas();
    showCanvas();
    // Cap simultaneous particles for guaranteed 60/120fps even during frantic typing
    if (effects.length > 90) {
      effects.splice(0, effects.length - 72);
    }
    effects.push(fx);
    if (!rafId) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    var dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
    lastTime = now;

    if (!ctx || !canvas) {
      rafId = 0;
      return;
    }

    ctx.clearRect(0, 0, canvasW || global.innerWidth, canvasH || global.innerHeight);

    for (var i = effects.length - 1; i >= 0; i--) {
      var fx = effects[i];
      fx.t += dt;
      if (fx.t >= fx.dur) {
        effects.splice(i, 1);
        continue;
      }
      var p = fx.t / fx.dur;
      drawEffect(ctx, fx, p, dt);
    }

    if (effects.length > 0) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = 0;
      hideCanvas();
    }
  }

  // ============================================================================
  // SAKUGA ANIME PARTICLE RENDERERS
  // ============================================================================
  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function easeOutQuint(t) {
    return 1 - Math.pow(1 - t, 5);
  }

  function drawEffect(c, fx, p, dt) {
    c.save();

    if (fx.kind === 'spike') {
      // Tapered anime impact burst speedline
      var e = easeOutQuint(p);
      var r0 = fx.rStart + (fx.rEnd - fx.rStart) * e * 0.45;
      var r1 = fx.rStart + (fx.rEnd - fx.rStart) * e;
      var alpha = p < 0.25 ? 1 : 1 - (p - 0.25) / 0.75;
      var halfW = fx.width * (1 - p * 0.78);
      var cos = Math.cos(fx.angle);
      var sin = Math.sin(fx.angle);
      var px = -sin * halfW;
      var py = cos * halfW;

      c.globalAlpha = Math.max(0, alpha);
      c.fillStyle = fx.color;
      c.beginPath();
      c.moveTo(fx.x + cos * r0 + px, fx.y + sin * r0 + py);
      c.lineTo(fx.x + cos * r1, fx.y + sin * r1);
      c.lineTo(fx.x + cos * r0 - px, fx.y + sin * r0 - py);
      c.closePath();
      c.fill();
    } else if (fx.kind === 'ring') {
      // Crisp expanding impact shockwave ring
      var re = easeOutCubic(p);
      var radius = fx.rStart + (fx.rEnd - fx.rStart) * re;
      c.globalAlpha = Math.max(0, (1 - p) * 0.85);
      c.strokeStyle = fx.color;
      c.lineWidth = Math.max(0.8, fx.lw * (1 - p));
      c.beginPath();
      c.arc(fx.x, fx.y, radius, 0, Math.PI * 2);
      c.stroke();
    } else if (fx.kind === 'wedge') {
      // Sharp crystal / dust wedge chip with ballistic arc
      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;
      fx.vy += (fx.gravity || 320) * dt;
      fx.vx *= 0.94;
      fx.rot += fx.vrot * dt;

      var sc = p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8;
      var sz = fx.size * Math.max(0, sc);
      c.translate(fx.x, fx.y);
      c.rotate(fx.rot);
      c.globalAlpha = Math.max(0, 1 - p * 0.92);
      c.fillStyle = fx.color;
      c.beginPath();
      c.moveTo(sz, 0);
      c.lineTo(-sz * 0.7, sz * 0.55);
      c.lineTo(-sz * 0.35, 0);
      c.lineTo(-sz * 0.7, -sz * 0.55);
      c.closePath();
      c.fill();
    } else if (fx.kind === 'puff') {
      // Hand-drawn billowing anime dust / smoke cloud puff
      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;
      fx.vx *= 0.91;
      fx.vy *= 0.91;
      var grow = easeOutCubic(Math.min(1, p * 1.9));
      var fade = p < 0.35 ? 1 : 1 - (p - 0.35) / 0.65;
      var r = fx.r * (0.45 + 0.75 * grow) * (1 - p * 0.22);

      c.globalAlpha = Math.max(0, fade * (fx.alpha || 0.82));
      c.fillStyle = fx.color;
      c.beginPath();
      c.arc(fx.x, fx.y, Math.max(0.5, r), 0, Math.PI * 2);
      c.fill();
      if (fx.stroke) {
        c.strokeStyle = fx.stroke;
        c.lineWidth = 1.1;
        c.stroke();
      }
    } else if (fx.kind === 'droplet') {
      // Painted anime toggle splash teardrop stretched along velocity vector
      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;
      fx.vy += (fx.gravity || 420) * dt;
      fx.vx *= 0.95;

      var ang = Math.atan2(fx.vy, fx.vx);
      var speed = Math.hypot(fx.vx, fx.vy);
      var stretch = Math.min(2.6, 1 + speed / 220);
      var rad = fx.r * (1 - p * 0.72);

      c.translate(fx.x, fx.y);
      c.rotate(ang);
      c.globalAlpha = Math.max(0, 1 - p * 0.85);
      c.fillStyle = fx.color;
      c.beginPath();
      c.ellipse(0, 0, Math.max(0.8, rad * stretch), Math.max(0.6, rad * 0.68), 0, 0, Math.PI * 2);
      c.fill();
    } else if (fx.kind === 'smear') {
      // High-speed Sakuga smear streak connecting tab-to-tab or trailing a toast
      var pe = easeOutCubic(p);
      var headX = fx.x1 + (fx.x2 - fx.x1) * Math.min(1, pe * 1.35);
      var headY = fx.y1 + (fx.y2 - fx.y1) * Math.min(1, pe * 1.35);
      var tailT = Math.max(0, (p - 0.18) / 0.82);
      var tailX = fx.x1 + (fx.x2 - fx.x1) * easeOutCubic(tailT);
      var tailY = fx.y1 + (fx.y2 - fx.y1) * easeOutCubic(tailT);

      c.globalAlpha = Math.max(0, (1 - p) * 0.72);
      var grad = c.createLinearGradient(tailX, tailY, headX, headY);
      grad.addColorStop(0, 'transparent');
      grad.addColorStop(1, fx.color);
      c.strokeStyle = grad;
      c.lineWidth = Math.max(1.5, fx.lw * (1 - p * 0.55));
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(tailX, tailY);
      c.lineTo(headX, headY);
      c.stroke();
    } else if (fx.kind === 'sfx') {
      // Crisp hand-lettered manga onomatopoeia impact stamp (ドン! / カチッ!)
      var pop = p < 0.22 ? 0.55 + (p / 0.22) * 0.62 : 1.17 - ((p - 0.22) / 0.78) * 0.18;
      var op = p < 0.58 ? 1 : 1 - (p - 0.58) / 0.42;
      var lift = -14 * easeOutCubic(p);

      c.translate(fx.x, fx.y + lift);
      c.rotate(fx.rot || -0.14);
      c.scale(pop, pop);
      c.globalAlpha = Math.max(0, op * 0.94);
      c.font = '900 italic ' + (fx.fontSize || 12) + 'px "Cabinet Grotesk", system-ui, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineJoin = 'round';
      c.lineWidth = 3.2;
      c.strokeStyle = fx.outline;
      c.strokeText(fx.text, 0, 0);
      c.fillStyle = fx.color;
      c.fillText(fx.text, 0, 0);
    } else if (fx.kind === 'check') {
      // Drawn anime completion checkmark pop
      var drawP = Math.min(1, p / 0.42);
      var alphaC = p < 0.65 ? 1 : 1 - (p - 0.65) / 0.35;
      c.translate(fx.x, fx.y - 8 * easeOutCubic(p));
      c.globalAlpha = Math.max(0, alphaC);
      c.strokeStyle = fx.color;
      c.lineWidth = 2.6;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(-6, 0);
      if (drawP < 0.45) {
        var t1 = drawP / 0.45;
        c.lineTo(-6 + 4.5 * t1, 4.5 * t1);
      } else {
        var t2 = (drawP - 0.45) / 0.55;
        c.lineTo(-1.5, 4.5);
        c.lineTo(-1.5 + 8.5 * t2, 4.5 - 9.5 * t2);
      }
      c.stroke();
    }

    c.restore();
  }

  // ============================================================================
  // HIGH-LEVEL VFX SPAWNERS FOR EACH OF THE 7 CONTROLS
  // ============================================================================

  // 1. BUTTON IMPACT BURST
  function spawnButtonImpact(x, y, isPrimary, customColor) {
    var pal = getPalette();
    var accent = customColor || pal.primary;
    var count = isPrimary ? 10 : 7;

    // Expanding crisp shockwave ring
    pushEffect({
      kind: 'ring',
      x: x,
      y: y,
      rStart: 4,
      rEnd: isPrimary ? 34 : 24,
      lw: isPrimary ? 2.4 : 1.7,
      color: accent,
      t: 0,
      dur: 0.30,
    });

    // Radiating anime impact spikes
    for (var i = 0; i < count; i++) {
      var ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.28;
      var len = (isPrimary ? 22 : 15) + Math.random() * 14;
      pushEffect({
        kind: 'spike',
        x: x,
        y: y,
        angle: ang,
        rStart: 5,
        rEnd: 5 + len,
        width: isPrimary ? 2.8 : 2.1,
        color: i % 3 === 0 ? pal.ink : accent,
        t: 0,
        dur: 0.24 + Math.random() * 0.1,
      });
    }

    // Angular crystal/spark wedges
    var wedges = isPrimary ? 5 : 3;
    for (var w = 0; w < wedges; w++) {
      var wang = Math.random() * Math.PI * 2;
      var spd = 75 + Math.random() * 115;
      pushEffect({
        kind: 'wedge',
        x: x,
        y: y,
        vx: Math.cos(wang) * spd,
        vy: Math.sin(wang) * spd - 28,
        size: isPrimary ? 4.4 : 3.4,
        rot: wang,
        vrot: (Math.random() - 0.5) * 14,
        color: w % 2 === 0 ? accent : pal.amber,
        gravity: 280,
        t: 0,
        dur: 0.34 + Math.random() * 0.12,
      });
    }

    // Signature manga SFX stamp on primary CTA buttons
    if (isPrimary) {
      pushEffect({
        kind: 'sfx',
        x: x + (Math.random() - 0.5) * 16,
        y: y - 16,
        text: 'ドン!',
        fontSize: 12,
        rot: -0.12 + (Math.random() - 0.5) * 0.14,
        color: accent,
        outline: pal.outline,
        t: 0,
        dur: 0.44,
      });
    }
  }

  // 2. INPUT CARET DUST PUFFS
  var mirrorEl = null;
  function getCaretCoords(input) {
    var rect = input.getBoundingClientRect();
    var fallbackX = rect.left + Math.min(rect.width - 14, 18);
    var fallbackY = rect.top + rect.height * 0.52;

    try {
      var pos = typeof input.selectionStart === 'number' ? input.selectionStart : (input.value || '').length;
      var style = getComputedStyle(input);
      if (!mirrorEl) {
        mirrorEl = document.createElement('div');
        mirrorEl.style.position = 'fixed';
        mirrorEl.style.top = '-9999px';
        mirrorEl.style.left = '-9999px';
        mirrorEl.style.visibility = 'hidden';
        mirrorEl.style.whiteSpace = 'pre';
        mirrorEl.style.pointerEvents = 'none';
        document.body.appendChild(mirrorEl);
      }
      mirrorEl.style.font = style.font;
      mirrorEl.style.fontFamily = style.fontFamily;
      mirrorEl.style.fontSize = style.fontSize;
      mirrorEl.style.fontWeight = style.fontWeight;
      mirrorEl.style.letterSpacing = style.letterSpacing;
      mirrorEl.style.paddingLeft = style.paddingLeft;
      mirrorEl.textContent = (input.value || '').slice(0, pos);

      var textW = mirrorEl.getBoundingClientRect().width;
      var padL = parseFloat(style.paddingLeft) || 0;
      var padR = parseFloat(style.paddingRight) || 0;
      var scrollL = input.scrollLeft || 0;
      var x = rect.left + Math.max(padL, Math.min(rect.width - padR - 4, textW - scrollL));
      return { x: x, y: rect.top + rect.height * 0.58 };
    } catch (_) {
      return { x: fallbackX, y: fallbackY };
    }
  }

  function spawnInputDust(input, isDelete) {
    var pal = getPalette();
    var pt = getCaretCoords(input);
    var puffCount = isDelete ? 4 : 3;

    for (var i = 0; i < puffCount; i++) {
      var ang = -Math.PI * 0.5 + (Math.random() - 0.5) * 2.1;
      var spd = 28 + Math.random() * 52;
      pushEffect({
        kind: 'puff',
        x: pt.x + (Math.random() - 0.5) * 4,
        y: pt.y + (Math.random() - 0.5) * 4,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 12,
        r: 2.8 + Math.random() * 2.6,
        color: i === 0 ? pal.primary : pal.smoke,
        stroke: pal.smokeStroke,
        alpha: i === 0 ? 0.65 : 0.72,
        t: 0,
        dur: 0.28 + Math.random() * 0.12,
      });
    }

    // Crisp micro-spark wedge at caret
    pushEffect({
      kind: 'wedge',
      x: pt.x,
      y: pt.y,
      vx: (Math.random() - 0.5) * 85,
      vy: -45 - Math.random() * 45,
      size: 2.7,
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 16,
      color: isDelete ? pal.amber : pal.primary,
      gravity: 260,
      t: 0,
      dur: 0.24,
    });
  }

  // 3. TOOLTIP SPEECH-BUBBLE PUFFS
  function spawnTooltipPuffs(x, y, pos) {
    var pal = getPalette();
    var dirY = pos === 'bottom' ? 1 : -1;
    for (var i = 0; i < 4; i++) {
      var spread = (i - 1.5) * 0.55;
      var spd = 34 + Math.random() * 28;
      pushEffect({
        kind: 'puff',
        x: x + (Math.random() - 0.5) * 8,
        y: y,
        vx: Math.sin(spread) * spd,
        vy: dirY * Math.cos(spread) * spd * 0.55,
        r: 3.2 + Math.random() * 2.4,
        color: i % 2 === 0 ? pal.smoke : pal.primary,
        stroke: pal.smokeStroke,
        alpha: 0.72,
        t: 0,
        dur: 0.30,
      });
    }
  }

  // 4. PROGRESS BAR STORM CLOUD + COMPLETION BURST
  function spawnProgressStorm(x, y, barColor) {
    var pal = getPalette();
    var col = barColor || pal.primary;
    // Rolling storm-cloud puffs at leading edge
    for (var i = 0; i < 3; i++) {
      pushEffect({
        kind: 'puff',
        x: x - 2 + (Math.random() - 0.5) * 4,
        y: y + (Math.random() - 0.5) * 5,
        vx: -24 - Math.random() * 34,
        vy: -14 + (Math.random() - 0.5) * 26,
        r: 3.4 + Math.random() * 2.8,
        color: i === 0 ? col : pal.smoke,
        stroke: pal.smokeStroke,
        alpha: 0.75,
        t: 0,
        dur: 0.32,
      });
    }
    // Crackling lightning wedge
    pushEffect({
      kind: 'wedge',
      x: x,
      y: y,
      vx: -30 - Math.random() * 40,
      vy: -40 - Math.random() * 30,
      size: 3.1,
      rot: Math.random() * Math.PI,
      vrot: 14,
      color: pal.amber,
      gravity: 220,
      t: 0,
      dur: 0.24,
    });
  }

  function spawnProgressComplete(x, y) {
    var pal = getPalette();
    spawnButtonImpact(x, y, false, pal.green);
    pushEffect({
      kind: 'check',
      x: x,
      y: y - 10,
      color: pal.green,
      t: 0,
      dur: 0.65,
    });
  }

  // 5. TOAST SMEAR & SKID DUST
  function spawnToastArrival(toastEl) {
    var pal = getPalette();
    var rect = toastEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    var color = pal.primary;
    if (toastEl.classList.contains('toast-success')) color = pal.green;
    else if (toastEl.classList.contains('toast-error')) color = pal.red;
    else if (toastEl.classList.contains('toast-warning')) color = pal.amber;

    // Horizontal anime smear streaks trailing behind toast
    for (var s = 0; s < 3; s++) {
      var sy = rect.top + rect.height * (0.24 + s * 0.26);
      pushEffect({
        kind: 'smear',
        x1: rect.right + 44,
        y1: sy,
        x2: rect.right - 8,
        y2: sy,
        lw: s === 1 ? 3.5 : 2.2,
        color: s === 1 ? color : pal.ink,
        t: 0,
        dur: 0.28,
      });
    }

    // Skid dust puffs on landing edge
    for (var i = 0; i < 5; i++) {
      pushEffect({
        kind: 'puff',
        x: rect.left + 6 + Math.random() * 14,
        y: rect.bottom - 2 - Math.random() * 10,
        vx: -48 - Math.random() * 56,
        vy: -12 - Math.random() * 28,
        r: 3.5 + Math.random() * 3.0,
        color: i === 0 ? color : pal.smoke,
        stroke: pal.smokeStroke,
        alpha: 0.78,
        t: 0,
        dur: 0.36 + Math.random() * 0.1,
      });
    }
  }

  function spawnToastExit(toastEl) {
    var pal = getPalette();
    var rect = toastEl.getBoundingClientRect();
    if (!rect.width) return;
    var cx = rect.left + rect.width * 0.5;
    var cy = rect.top + rect.height * 0.5;
    for (var i = 0; i < 4; i++) {
      var a = (Math.PI * 2 * i) / 4 + 0.4;
      pushEffect({
        kind: 'puff',
        x: cx,
        y: cy,
        vx: Math.cos(a) * 42,
        vy: Math.sin(a) * 28,
        r: 4,
        color: pal.smoke,
        stroke: pal.smokeStroke,
        alpha: 0.65,
        t: 0,
        dur: 0.24,
      });
    }
  }

  // 6. TABS SLIDE SMEAR + TWIN LANDING DUST WEDGES
  function spawnTabSwitch(prevRect, nextRect) {
    var pal = getPalette();
    var cx2 = nextRect.left + nextRect.width * 0.5;
    var cy2 = nextRect.top + nextRect.height * 0.5;

    if (prevRect && prevRect.width > 0) {
      var cx1 = prevRect.left + prevRect.width * 0.5;
      var cy1 = prevRect.top + prevRect.height * 0.5;
      pushEffect({
        kind: 'smear',
        x1: cx1,
        y1: cy1,
        x2: cx2,
        y2: cy2,
        lw: 4.5,
        color: pal.primary,
        t: 0,
        dur: 0.26,
      });
    }

    // Twin dust wedges flanking landing tab
    var edges = [
      { x: nextRect.left + 4, dir: -1 },
      { x: nextRect.right - 4, dir: 1 },
    ];
    for (var e = 0; e < edges.length; e++) {
      var ed = edges[e];
      pushEffect({
        kind: 'wedge',
        x: ed.x,
        y: nextRect.bottom - 3,
        vx: ed.dir * (48 + Math.random() * 35),
        vy: -32 - Math.random() * 24,
        size: 3.6,
        rot: ed.dir > 0 ? -0.3 : Math.PI + 0.3,
        vrot: ed.dir * 8,
        color: pal.primary,
        gravity: 240,
        t: 0,
        dur: 0.28,
      });
      pushEffect({
        kind: 'puff',
        x: ed.x,
        y: nextRect.bottom - 2,
        vx: ed.dir * 32,
        vy: -14,
        r: 3.2,
        color: pal.smoke,
        stroke: pal.smokeStroke,
        alpha: 0.72,
        t: 0,
        dur: 0.28,
      });
    }
  }

  // 7. TOGGLE PAINTED SPLASH BURST
  function spawnToggleSplash(rect, isOn) {
    var pal = getPalette();
    var cx = rect.left + rect.width * 0.5;
    var cy = rect.top + rect.height * 0.5;
    var splashColor = isOn ? pal.green : pal.smoke;

    if (isOn) {
      pushEffect({
        kind: 'ring',
        x: cx,
        y: cy,
        rStart: 4,
        rEnd: 22,
        lw: 2.0,
        color: pal.green,
        t: 0,
        dur: 0.26,
      });

      // Fluid anime splash droplets arcing outward
      for (var i = 0; i < 8; i++) {
        var ang = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.35;
        var spd = 70 + Math.random() * 95;
        pushEffect({
          kind: 'droplet',
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 35,
          r: 2.8 + Math.random() * 1.8,
          color: i % 3 === 0 ? pal.primary : splashColor,
          gravity: 380,
          t: 0,
          dur: 0.32 + Math.random() * 0.1,
        });
      }

      pushEffect({
        kind: 'sfx',
        x: cx + 14,
        y: cy - 12,
        text: 'カチッ',
        fontSize: 10,
        rot: -0.1,
        color: pal.green,
        outline: pal.outline,
        t: 0,
        dur: 0.36,
      });
    } else {
      // Crisp toggle-OFF dust puffs
      for (var j = 0; j < 5; j++) {
        var a2 = (Math.PI * 2 * j) / 5;
        pushEffect({
          kind: 'puff',
          x: cx,
          y: cy,
          vx: Math.cos(a2) * 38,
          vy: Math.sin(a2) * 30 - 8,
          r: 3.1,
          color: pal.smoke,
          stroke: pal.smokeStroke,
          alpha: 0.72,
          t: 0,
          dur: 0.26,
        });
      }
    }
  }

  // ============================================================================
  // DOM DELEGATION & OBSERVERS FOR ALL 7 CONTROLS
  // ============================================================================
  var TAB_SELECTOR = [
    '[role="tab"]',
    '.workspace-tab',
    '.dc-seg-btn',
    '.dc-rail-tab',
    '.journal-filter-tab',
    '.idp-rail-tab',
    '.idp-insp-tab',
    '.ipo-rail-tab',
    '.ipo-insp-tab',
    '.nd-lens-btn',
    '.nd-insp-tab',
    '.ep-sub-tab',
    '.rrg-insp-tab',
    '.mcs-mode-btn',
    '.bs2-tab-btn',
    '.myb2-tab-btn',
  ].join(', ');

  var BTN_SELECTOR = [
    'button',
    '.btn',
    '.btn-primary',
    '.btn-secondary',
    '.btn-icon',
    '.astryx-header-btn',
    '.astryx-cmd-trigger',
    '.cta-primary',
    '.cta-secondary',
    'a.btn',
    'a.btn-primary',
  ].join(', ');

  var INPUT_SELECTOR = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="hidden"]):not([type="file"]):not([type="color"]), textarea';

  var PROGRESS_SELECTOR = [
    '.mini-progress-fill',
    '.bs2-progress-fill',
    '.myb2-progress-fill',
    '[id$="progress-bar"]',
    '[role="progressbar"]',
  ].join(', ');

  function triggerClassAnim(el, cls, durationMs) {
    if (!el || reducedMotion) return;
    el.classList.remove(cls);
    clearTimeout(el._skAnimTimer);
    requestAnimationFrame(function () {
      if (!el.isConnected) return;
      el.classList.add(cls);
      el._skAnimTimer = setTimeout(function () {
        el.classList.remove(cls);
      }, durationMs || 360);
    });
  }

  // ── 1 & 6: Buttons + Tabs Event Delegation ──
  var squashedBtn = null;
  var prevTabRects = new WeakMap();

  function getTabGroupContainer(tabEl) {
    return (
      tabEl.closest('[role="tablist"], .workspace-tabs-container, .astryx-rail-nav, .dc-segmented, .journal-status-tabs, .nd-lens-bar, .ep-sub-tabs') ||
      tabEl.parentElement
    );
  }

  function findActiveSiblingRect(tabEl) {
    var group = getTabGroupContainer(tabEl);
    if (!group) return null;
    var active = group.querySelector('.active, [aria-selected="true"]');
    if (active && active !== tabEl) {
      return active.getBoundingClientRect();
    }
    return prevTabRects.get(group) || null;
  }

  document.addEventListener('pointerdown', function (e) {
    if (reducedMotion || e.button !== 0) return;
    var tab = e.target && e.target.closest ? e.target.closest(TAB_SELECTOR) : null;
    if (tab) {
      var group = getTabGroupContainer(tab);
      if (group) {
        var r = findActiveSiblingRect(tab);
        if (r) prevTabRects.set(group, r);
      }
      return;
    }

    var btn = e.target && e.target.closest ? e.target.closest(BTN_SELECTOR) : null;
    if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
    // Don't squash large full-width table row cells or huge dashboard benchmark tiles
    var br = btn.getBoundingClientRect();
    if (br.width > 340 || br.height > 72) return;
    squashedBtn = btn;
    btn.classList.add('sk-btn-squash');
  }, { passive: true });

  function releaseSquash() {
    if (squashedBtn) {
      squashedBtn.classList.remove('sk-btn-squash');
      squashedBtn = null;
    }
  }
  document.addEventListener('pointerup', releaseSquash, { passive: true });
  document.addEventListener('pointercancel', releaseSquash, { passive: true });

  document.addEventListener('click', function (e) {
    if (reducedMotion) return;
    var target = e.target;
    if (!target || !target.closest) return;

    // 6. TABS
    var tab = target.closest(TAB_SELECTOR);
    if (tab) {
      var group = getTabGroupContainer(tab);
      var prevRect = group ? prevTabRects.get(group) : null;
      var nextRect = tab.getBoundingClientRect();
      if (nextRect.width > 0) {
        spawnTabSwitch(prevRect, nextRect);
        triggerClassAnim(tab, 'sk-tab-landing', 320);
        if (group) prevTabRects.set(group, nextRect);
      }
      return;
    }

    // 7. ROLE="SWITCH" TOGGLES
    var roleSwitch = target.closest('[role="switch"]');
    if (roleSwitch) {
      var isOn = roleSwitch.getAttribute('aria-checked') === 'true';
      spawnToggleSplash(roleSwitch.getBoundingClientRect(), isOn);
      triggerClassAnim(roleSwitch, 'sk-toggle-pop', 300);
      return;
    }

    // 1. BUTTONS
    var btn = target.closest(BTN_SELECTOR);
    if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
    var rect = btn.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    // Skip oversized container cards disguised as buttons (e.g. benchmark cards)
    var isCompactButton = rect.width <= 340 && rect.height <= 72;
    var cx = e.clientX || (rect.left + rect.width * 0.5);
    var cy = e.clientY || (rect.top + rect.height * 0.5);

    var isPrimary =
      btn.classList.contains('btn-primary') ||
      btn.classList.contains('cta-primary') ||
      btn.classList.contains('cta-btn-primary') ||
      btn.type === 'submit';

    var customCol = null;
    if (btn.classList.contains('btn-danger') || btn.classList.contains('is-danger')) {
      customCol = getPalette().red;
    } else if (btn.classList.contains('btn-success') || btn.classList.contains('is-success')) {
      customCol = getPalette().green;
    }

    if (isCompactButton) {
      btn.classList.add('sk-btn-flash');
      setTimeout(function () {
        btn.classList.remove('sk-btn-flash');
      }, 65);
      triggerClassAnim(btn, 'sk-btn-bounce', 330);
    }

    spawnButtonImpact(cx, cy, isPrimary, customCol);
  }, true);

  // ── 2. TEXT INPUTS (Caret Dust on Keystrokes) ──
  var lastDustTime = 0;
  document.addEventListener('input', function (e) {
    if (reducedMotion) return;
    var el = e.target;
    if (!el || !el.matches || !el.matches(INPUT_SELECTOR)) return;
    var now = performance.now();
    if (now - lastDustTime < 35) return;
    lastDustTime = now;
    var isDelete = e.inputType && e.inputType.indexOf('delete') === 0;
    spawnInputDust(el, isDelete);
    triggerClassAnim(el, 'sk-input-kick', 140);
  }, true);

  // ── 7. CHECKBOX / TOGGLE SWITCHES ──
  document.addEventListener('change', function (e) {
    if (reducedMotion) return;
    var el = e.target;
    if (!el || el.tagName !== 'INPUT' || el.type !== 'checkbox') return;
    var visualTarget = el.closest('.toggle-switch, .switch, label') || el;
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      rect = visualTarget.getBoundingClientRect();
    }
    if (rect.width === 0) return;
    spawnToggleSplash(rect, !!el.checked);
    triggerClassAnim(visualTarget === el.closest('label') ? el : visualTarget, 'sk-toggle-pop', 300);
  }, true);

  // ── 3. TOOLTIP: Delegated to unified HoverIntelligence engine (static/js/hover-intelligence.js) ──
  // Legacy Sakuga tooltip handler retired to prevent title-stripping and inline visibility:hidden lockouts.

  // ── 4 & 5: SCOPED PROGRESS BARS + TOASTS OBSERVERS (Zero global style/class observer overhead) ──
  var progressPrevPct = new WeakMap();
  var progressLastEmit = new WeakMap();
  var observedProgressBars = new WeakSet();

  function parseProgressPct(el) {
    var aria = el.getAttribute('aria-valuenow');
    if (aria !== null && aria !== '') {
      var max = parseFloat(el.getAttribute('aria-valuemax')) || 100;
      return (parseFloat(aria) / max) * 100;
    }
    var w = el.style && el.style.width;
    if (w && w.indexOf('%') !== -1) {
      return parseFloat(w);
    }
    return NaN;
  }

  function handleProgressMutation(el) {
    if (reducedMotion || !el || !el.isConnected) return;
    var pct = parseProgressPct(el);
    if (isNaN(pct)) return;
    var prev = progressPrevPct.get(el);
    progressPrevPct.set(el, pct);
    if (prev === undefined || Math.abs(pct - prev) < 0.8) return;

    var rect = el.getBoundingClientRect();
    if (rect.width <= 2 || rect.height <= 0 || rect.bottom < 0 || rect.top > global.innerHeight) return;

    var tipX = rect.right;
    var tipY = rect.top + rect.height * 0.5;

    if (pct >= 99.5 && prev < 99.5) {
      el.classList.remove('sk-progress-active');
      spawnProgressComplete(tipX, tipY);
      return;
    }

    if (pct > 1 && pct < 99.5) {
      el.classList.add('sk-progress-active');
      var now = performance.now();
      var last = progressLastEmit.get(el) || 0;
      if (now - last > 85) {
        progressLastEmit.set(el, now);
        var bg = getComputedStyle(el).backgroundColor;
        spawnProgressStorm(tipX, tipY, bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : null);
      }
    } else {
      el.classList.remove('sk-progress-active');
    }
  }

  function attachObservers() {
    // 1. Scoped toast observer strictly on #app-toast-container (not document.body!)
    var toastContainer = document.getElementById('app-toast-container');
    if (toastContainer) {
      var toastObs = new MutationObserver(function (mutations) {
        for (var i = 0; i < mutations.length; i++) {
          var m = mutations[i];
          if (m.type === 'childList') {
            for (var a = 0; a < m.addedNodes.length; a++) {
              var node = m.addedNodes[a];
              if (node.nodeType !== 1 || !node.classList) continue;
              if (node.classList.contains('app-toast-card') || node.classList.contains('bs-toast')) {
                node.classList.add('sk-toast-enter');
                (function (toastNode) {
                  requestAnimationFrame(function () {
                    spawnToastArrival(toastNode);
                  });
                })(node);
              }
            }
          } else if (m.type === 'attributes' && m.attributeName === 'class') {
            var t = m.target;
            if (t && t.classList && t.classList.contains('app-toast-card') && t.classList.contains('hide') && !t._skExitFired) {
              t._skExitFired = true;
              spawnToastExit(t);
            }
          }
        }
      });
      toastObs.observe(toastContainer, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
      });
    }

    // 2. Scoped progress-bar observer attached directly to progress elements (never document.body style!)
    var progObs = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var t = mutations[i].target;
        if (t && t.nodeType === 1) {
          handleProgressMutation(t);
        }
      }
    });

    function bindProgressBars() {
      var bars = document.querySelectorAll(PROGRESS_SELECTOR);
      for (var i = 0; i < bars.length; i++) {
        var bar = bars[i];
        if (observedProgressBars.has(bar)) continue;
        observedProgressBars.add(bar);
        progObs.observe(bar, {
          attributes: true,
          attributeFilter: ['style', 'aria-valuenow'],
        });
      }
    }

    bindProgressBars();
    document.addEventListener('astryx:workspace-changed', function () {
      setTimeout(bindProgressBars, 120);
    });
  }

  var resizeTimer = 0;
  global.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizeTimer = 0;
      if (canvas) resizeCanvas();
    }, 150);
  }, { passive: true });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachObservers);
  } else {
    attachObservers();
  }

  // Public API for programmatic triggers if needed
  global.sakugaVfx = {
    version: '1.0.0',
    buttonImpact: spawnButtonImpact,
    inputDust: spawnInputDust,
    progressStorm: spawnProgressStorm,
    progressComplete: spawnProgressComplete,
    toggleSplash: spawnToggleSplash,
    tabSwitch: spawnTabSwitch,
    toastArrival: spawnToastArrival,
  };
})(typeof window !== 'undefined' ? window : globalThis);
