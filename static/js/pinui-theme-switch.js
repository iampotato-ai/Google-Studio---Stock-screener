/**
 * Pin UI Theme Switch Engine — MomentumScan Integration
 * Authentic implementation of Pin UI's three physics-driven theme transitions:
 *   1. Droplet — gravity kinematics (s = v0*t + 1/2*g*t^2), volume-preserving stretch,
 *                squash impact, button spring dip, twin ripples & radial flood.
 *   2. Rain    — depth-layered wind-slanted rain streaks, ballistic splash crowns,
 *                organic wetting puddles with computed guaranteed viewport coverage.
 *   3. Diwali  — rockets launching from the switch button with spark trails, closed-form
 *                drag/gravity starburst peonies & tilted rings, full-coverage star bloom,
 *                and optional stereo-panned Web Audio whistle/boom/crackle synthesis.
 */
(function (global) {
  'use strict';

  if (global.PinUIThemeSwitch && global.PinUIThemeSwitch._initialized) return;

  var EFFECT_KEY = 'ms_pinui_theme_effect';
  var SOUND_KEY = 'ms_pinui_theme_sound';
  var LAST_DARK_KEY = 'ms_pinui_last_dark_preset';
  var VALID_EFFECTS = ['droplet', 'rain', 'diwali'];

  var THEME_PALETTES = {
    daylight:          { bg: '#F4F6FA', accent: '#2563EB', spark: '#F59E0B', posture: 'light', label: 'Daylight Slate' },
    'obsidian-pine':   { bg: '#0B1F1C', accent: '#3BA08C', spark: '#5FC0AC', posture: 'dark',  label: 'Obsidian Pine' },
    obsidian:          { bg: '#0B0D11', accent: '#F59E0B', spark: '#FBBF24', posture: 'dark',  label: 'Obsidian Amber' },
    'silver-noir':     { bg: '#131416', accent: '#C4C5C1', spark: '#F5F5F3', posture: 'dark',  label: 'Silver Noir' },
    'champagne-slate': { bg: '#1B1A18', accent: '#E2D4B7', spark: '#F9F5EB', posture: 'dark',  label: 'Champagne Slate' }
  };

  var LEGACY_THEME_MAP = {
    neutral:        'obsidian',
    emerald:        'obsidian-pine',
    matcha:         'obsidian-pine',
    cobalt:         'obsidian-pine',
    stone:          'obsidian-pine',
    copper:         'obsidian',
    'nordic-fjord': 'obsidian-pine',
    'amber-dusk':   'obsidian',
    indigo:         'silver-noir',
    gothic:         'silver-noir',
    light:          'daylight'
  };

  function resolveThemeKey(key) {
    var mapped = LEGACY_THEME_MAP[key] || key;
    return THEME_PALETTES[mapped] ? mapped : 'obsidian-pine';
  }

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

  var state = {
    effect: 'droplet',
    sound: true,
    busy: false,
    audioCtx: null,
    noiseBuf: null,
    activeRaf: 0,
    watchdog: 0,
    overlayEl: null,
    initialized: false
  };

  function prefersReducedMotion() {
    return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function getActiveThemeKey() {
    var k = document.documentElement.getAttribute('data-astryx-theme') || 'obsidian-pine';
    return resolveThemeKey(k);
  }

  function getLastDarkPreset() {
    var d = resolveThemeKey(readStore(LAST_DARK_KEY, 'obsidian-pine'));
    return (THEME_PALETTES[d] && THEME_PALETTES[d].posture === 'dark') ? d : 'obsidian-pine';
  }

  function rememberDarkPreset(key) {
    if (THEME_PALETTES[key] && THEME_PALETTES[key].posture === 'dark') {
      writeStore(LAST_DARK_KEY, key);
    }
  }

  // ── Web Audio Synthesizer (Diwali whistle, stereo-panned boom, crackle; Droplet plink) ──
  function ensureAudio() {
    if (!state.sound) return null;
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      if (!state.audioCtx) {
        state.audioCtx = new AC();
      }
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(function () {});
      }
      if (!state.noiseBuf && state.audioCtx) {
        var sr = state.audioCtx.sampleRate;
        var len = Math.floor(sr * 0.6);
        var buf = state.audioCtx.createBuffer(1, len, sr);
        var data = buf.getChannelData(0);
        for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        state.noiseBuf = buf;
      }
      return state.audioCtx;
    } catch (_) {
      return null;
    }
  }

  function connectPan(ctx, node, panVal) {
    var clamped = Math.max(-0.85, Math.min(0.85, panVal || 0));
    if (typeof ctx.createStereoPanner === 'function') {
      var panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamped, ctx.currentTime);
      node.connect(panner);
      panner.connect(ctx.destination);
    } else {
      node.connect(ctx.destination);
    }
  }

  function playDropletPlink(panVal) {
    var ctx = ensureAudio();
    if (!ctx) return;
    try {
      var now = ctx.currentTime;
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.085);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.09, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain);
      connectPan(ctx, gain, panVal);
      osc.start(now);
      osc.stop(now + 0.18);
    } catch (_) {}
  }

  function playDiwaliWhistle(delaySec, durSec, panVal) {
    var ctx = ensureAudio();
    if (!ctx) return;
    try {
      var start = ctx.currentTime + delaySec;
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640 + Math.random() * 260, start);
      osc.frequency.exponentialRampToValueAtTime(1950 + Math.random() * 500, start + durSec);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.032, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + durSec);
      osc.connect(gain);
      connectPan(ctx, gain, panVal);
      osc.start(start);
      osc.stop(start + durSec + 0.02);
    } catch (_) {}
  }

  function playDiwaliBoom(delaySec, panVal) {
    var ctx = ensureAudio();
    if (!ctx || !state.noiseBuf) return;
    try {
      var start = ctx.currentTime + delaySec;
      // Low thump
      var thump = ctx.createOscillator();
      var tGain = ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(135, start);
      thump.frequency.exponentialRampToValueAtTime(38, start + 0.24);
      tGain.gain.setValueAtTime(0.0001, start);
      tGain.gain.linearRampToValueAtTime(0.11, start + 0.012);
      tGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      thump.connect(tGain);
      connectPan(ctx, tGain, panVal);
      thump.start(start);
      thump.stop(start + 0.30);

      // Soft filtered burst noise + crackle
      var src = ctx.createBufferSource();
      src.buffer = state.noiseBuf;
      var filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(980 + Math.random() * 600, start);
      filter.Q.setValueAtTime(0.9, start);
      var nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, start);
      nGain.gain.linearRampToValueAtTime(0.055, start + 0.018);
      nGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
      src.connect(filter);
      filter.connect(nGain);
      connectPan(ctx, nGain, panVal);
      src.start(start);
      src.stop(start + 0.35);
    } catch (_) {}
  }

  // ── Overlay Helpers ──
  function createOverlayCanvas() {
    cleanupOverlay();
    var vw = global.innerWidth || document.documentElement.clientWidth || 1440;
    var vh = global.innerHeight || document.documentElement.clientHeight || 900;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);

    var wrap = document.createElement('div');
    wrap.className = 'pts-overlay';
    wrap.setAttribute('aria-hidden', 'true');

    var canvas = document.createElement('canvas');
    canvas.className = 'pts-fx-canvas';
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    canvas.style.width = vw + 'px';
    canvas.style.height = vh + 'px';

    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    wrap.appendChild(canvas);
    document.body.appendChild(wrap);
    state.overlayEl = wrap;

    return { wrap: wrap, canvas: canvas, ctx: ctx, vw: vw, vh: vh };
  }

  function cleanupOverlay() {
    if (state.activeRaf) {
      cancelAnimationFrame(state.activeRaf);
      state.activeRaf = 0;
    }
    if (state.watchdog) {
      clearTimeout(state.watchdog);
      state.watchdog = 0;
    }
    if (state.overlayEl && state.overlayEl.parentNode) {
      state.overlayEl.parentNode.removeChild(state.overlayEl);
    }
    state.overlayEl = null;
  }

  function getOriginCoords(originEl) {
    var vw = global.innerWidth || 1440;
    var vh = global.innerHeight || 900;
    var btn = originEl || document.getElementById('pinui-theme-switch-btn') || document.getElementById('astryx-theme-switcher-btn');
    if (btn && btn.isConnected) {
      var r = btn.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5, el: btn };
      }
    }
    return { x: vw * 0.82, y: 28, el: null };
  }

  function triggerButtonDip(el) {
    if (!el || !el.classList) return;
    el.classList.remove('pts-btn--dip');
    void el.offsetWidth;
    el.classList.add('pts-btn--dip');
    setTimeout(function () {
      if (el && el.classList) el.classList.remove('pts-btn--dip');
    }, 520);
  }

  function fadeOutAndFinish(wrap, done) {
    if (!wrap || !wrap.isConnected) {
      cleanupOverlay();
      state.busy = false;
      if (done) done();
      return;
    }
    wrap.classList.add('is-fading');
    setTimeout(function () {
      cleanupOverlay();
      state.busy = false;
      if (done) done();
    }, 185);
  }

  // ── EFFECT 1: DROPLET ──
  // Real kinematics (s = v0*t + 1/2*g*t^2), volume-preserving stretch, squash, dip, twin ripples & circular flood
  function runDroplet(nextPalette, origin, commitTheme, done) {
    var stage = createOverlayCanvas();
    var ctx = stage.ctx;
    var vw = stage.vw;
    var vh = stage.vh;
    var ox = origin.x;
    var oy = Math.max(26, origin.y);
    var maxR = Math.hypot(Math.max(ox, vw - ox), Math.max(oy, vh - oy)) + 16;

    var startY = -18;
    var dist = Math.max(36, oy - startY);
    var v0 = 140;
    var g = 2400;
    // Solve 0.5*g*t^2 + v0*t - dist = 0
    var fallDur = (-v0 + Math.sqrt(v0 * v0 + 2 * g * dist)) / g;
    fallDur = Math.max(0.14, Math.min(0.32, fallDur));
    var floodDur = 0.54;
    var r0 = 7.5;
    var impacted = false;
    var committed = false;
    var t0 = performance.now();

    function frame(now) {
      var elapsed = (now - t0) / 1000;
      ctx.clearRect(0, 0, vw, vh);

      if (elapsed < fallDur) {
        var s = v0 * elapsed + 0.5 * g * elapsed * elapsed;
        var y = startY + Math.min(dist, s);
        var vel = v0 + g * elapsed;
        var stretch = Math.min(1.85, 1 + vel / 1450);
        var ry = r0 * stretch;
        var rx = (r0 * r0) / ry;

        ctx.save();
        ctx.translate(ox, y);
        ctx.fillStyle = nextPalette.bg;
        ctx.strokeStyle = nextPalette.accent;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        // Teardrop silhouette
        ctx.moveTo(0, -ry * 1.35);
        ctx.bezierCurveTo(rx * 1.15, -ry * 0.25, rx * 1.1, ry * 0.95, 0, ry);
        ctx.bezierCurveTo(-rx * 1.1, ry * 0.95, -rx * 1.15, -ry * 0.25, 0, -ry * 1.35);
        ctx.fill();
        ctx.stroke();

        // Specular bead glint
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.ellipse(-rx * 0.28, ry * 0.15, rx * 0.22, ry * 0.32, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        var ft = elapsed - fallDur;
        if (!impacted) {
          impacted = true;
          triggerButtonDip(origin.el);
          playDropletPlink((ox / vw) * 2 - 1);
        }

        var p = Math.min(1, ft / floodDur);
        // Smooth exponential-out expansion
        var ease = 1 - Math.pow(1 - p, 3.2);
        var rad = ease * maxR;

        // Expanding theme flood disc
        ctx.fillStyle = nextPalette.bg;
        ctx.beginPath();
        ctx.arc(ox, oy, rad, 0, Math.PI * 2);
        ctx.fill();

        // Twin concentric splash ripples
        for (var k = 0; k < 2; k++) {
          var rp = Math.min(1, Math.max(0, (ft - k * 0.065) / 0.36));
          if (rp > 0 && rp < 1) {
            ctx.save();
            ctx.strokeStyle = nextPalette.accent;
            ctx.globalAlpha = (1 - rp) * 0.65;
            ctx.lineWidth = 2.2 * (1 - rp * 0.6);
            ctx.beginPath();
            ctx.arc(ox, oy, 14 + rp * 110, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }

        // Squash droplet burst right on impact
        if (ft < 0.09) {
          var sp = ft / 0.09;
          ctx.save();
          ctx.fillStyle = nextPalette.accent;
          ctx.globalAlpha = (1 - sp) * 0.7;
          ctx.beginPath();
          ctx.ellipse(ox, oy, r0 * (1.8 + sp * 2.1), Math.max(1.2, r0 * (0.45 - sp * 0.35)), 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        if (p >= 1) {
          if (!committed) {
            committed = true;
            commitTheme();
          }
          fadeOutAndFinish(stage.wrap, done);
          return;
        }
      }

      state.activeRaf = requestAnimationFrame(frame);
    }

    state.activeRaf = requestAnimationFrame(frame);
  }

  // ── EFFECT 2: RAIN ──
  // Depth-layered wind-slanted shower, splash crowns, and puddles computed to guarantee 100% coverage
  function runRain(nextPalette, origin, commitTheme, done) {
    var stage = createOverlayCanvas();
    var ctx = stage.ctx;
    var vw = stage.vw;
    var vh = stage.vh;

    // Build deterministic jittered grid of puddles so coverage is mathematically guaranteed
    var cols = Math.max(6, Math.round(vw / 210));
    var rows = Math.max(4, Math.round(vh / 190));
    var cellW = vw / cols;
    var cellH = vh / rows;
    var maxCellDiag = Math.hypot(cellW, cellH);

    var drops = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var tx = (c + 0.2 + Math.random() * 0.6) * cellW;
        var ty = (r + 0.2 + Math.random() * 0.6) * cellH;
        var depth = 0.55 + Math.random() * 0.45;
        var landAt = 0.05 + Math.random() * 0.48;
        drops.push({
          tx: tx,
          ty: ty,
          depth: depth,
          landAt: landAt,
          speed: 1150 + depth * 750,
          len: 20 + depth * 28,
          maxR: maxCellDiag * (0.95 + Math.random() * 0.28),
          wobbleSeed: Math.random() * Math.PI * 2,
          splashed: false,
          crown: []
        });
      }
    }

    // Aim one dedicated drop right onto the Theme Switch button mid-shower
    drops.push({
      tx: origin.x,
      ty: origin.y,
      depth: 1,
      landAt: 0.22,
      speed: 1750,
      len: 44,
      maxR: maxCellDiag * 1.15,
      wobbleSeed: 1.2,
      isButtonDrop: true,
      splashed: false,
      crown: []
    });

    // Extra visual background rain streaks for atmosphere
    var ambient = [];
    for (var a = 0; a < 42; a++) {
      ambient.push({
        x: Math.random() * (vw + 160),
        y: -Math.random() * vh,
        speed: 950 + Math.random() * 900,
        len: 14 + Math.random() * 24,
        alpha: 0.25 + Math.random() * 0.45
      });
    }

    var windSlope = -0.18;
    var totalDur = 0.98;
    var committed = false;
    var t0 = performance.now();

    function frame(now) {
      var elapsed = (now - t0) / 1000;
      ctx.clearRect(0, 0, vw, vh);

      // 1. Expanding organic wetting puddles (under rain streaks)
      ctx.fillStyle = nextPalette.bg;
      for (var i = 0; i < drops.length; i++) {
        var d = drops[i];
        if (elapsed >= d.landAt) {
          if (!d.splashed) {
            d.splashed = true;
            if (d.isButtonDrop) {
              triggerButtonDip(origin.el);
              playDropletPlink((origin.x / vw) * 2 - 1);
            }
            for (var s = 0; s < 5; s++) {
              var ang = -Math.PI * (0.15 + Math.random() * 0.7);
              var spd = 75 + Math.random() * 115;
              d.crown.push({ vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, r: 1.6 + Math.random() * 1.6 });
            }
          }
          var pt = elapsed - d.landAt;
          var prog = Math.min(1, pt / 0.46);
          var ease = 1 - Math.pow(1 - prog, 2.4);
          var rad = ease * d.maxR;

          ctx.beginPath();
          // Organic slightly-elliptical puddle
          ctx.ellipse(d.tx, d.ty, rad * 1.06, rad * 0.96, d.wobbleSeed * 0.2, 0, Math.PI * 2);
          ctx.fill();

          // Splash ring on landing
          if (pt < 0.24) {
            var rp = pt / 0.24;
            ctx.save();
            ctx.strokeStyle = nextPalette.accent;
            ctx.globalAlpha = (1 - rp) * 0.42;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.ellipse(d.tx, d.ty, 6 + rp * 34, (6 + rp * 34) * 0.55, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // Ballistic droplet splash crown
          if (pt < 0.26 && d.crown.length) {
            ctx.save();
            ctx.fillStyle = nextPalette.accent;
            ctx.globalAlpha = (1 - pt / 0.26) * 0.72;
            for (var k = 0; k < d.crown.length; k++) {
              var cDot = d.crown[k];
              var cx = d.tx + cDot.vx * pt;
              var cy = d.ty + cDot.vy * pt + 0.5 * 620 * pt * pt;
              ctx.beginPath();
              ctx.arc(cx, cy, cDot.r, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
        }
      }

      // 2. Falling slanted rain streaks
      ctx.save();
      ctx.lineCap = 'round';
      for (var j = 0; j < drops.length; j++) {
        var dr = drops[j];
        var dtLeft = dr.landAt - elapsed;
        if (dtLeft > 0 && dtLeft < 0.55) {
          var y = dr.ty - dr.speed * dtLeft;
          var x = dr.tx - windSlope * (dr.ty - y);
          ctx.strokeStyle = nextPalette.accent;
          ctx.globalAlpha = 0.35 + dr.depth * 0.5;
          ctx.lineWidth = 1.1 + dr.depth * 1.2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + windSlope * dr.len, y - dr.len);
          ctx.stroke();
        }
      }
      for (var m = 0; m < ambient.length; m++) {
        var am = ambient[m];
        var ay = (am.y + elapsed * am.speed) % (vh + 80) - 40;
        var ax = am.x + windSlope * ay;
        ctx.strokeStyle = nextPalette.accent;
        ctx.globalAlpha = am.alpha * Math.max(0, 1 - elapsed / totalDur);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + windSlope * am.len, ay - am.len);
        ctx.stroke();
      }
      ctx.restore();

      if (elapsed >= totalDur) {
        // Seal full frame cleanly before committing theme
        ctx.fillStyle = nextPalette.bg;
        ctx.fillRect(0, 0, vw, vh);
        if (!committed) {
          committed = true;
          commitTheme();
        }
        fadeOutAndFinish(stage.wrap, done);
        return;
      }

      state.activeRaf = requestAnimationFrame(frame);
    }

    state.activeRaf = requestAnimationFrame(frame);
  }

  // ── EFFECT 3: DIWALI ──
  // Rockets fly from behind button, burst into peonies/rings under closed-form drag + gravity,
  // bloom into guaranteed full-coverage dots, with stereo-panned Web Audio whistle/boom/crackle
  function runDiwali(nextPalette, origin, commitTheme, done) {
    var stage = createOverlayCanvas();
    var ctx = stage.ctx;
    var vw = stage.vw;
    var vh = stage.vh;
    var ox = origin.x;
    var oy = origin.y;

    triggerButtonDip(origin.el);

    // Pre-plan 7 shells distributed across viewport quadrants so blooming stars guarantee 100% coverage
    var anchors = [
      { fx: 0.16, fy: 0.24 },
      { fx: 0.50, fy: 0.22 },
      { fx: 0.84, fy: 0.28 },
      { fx: 0.22, fy: 0.68 },
      { fx: 0.52, fy: 0.58 },
      { fx: 0.82, fy: 0.74 },
      { fx: 0.42, fy: 0.86 }
    ];

    var shells = [];
    var coverR = Math.hypot(vw * 0.28, vh * 0.30);

    for (var i = 0; i < anchors.length; i++) {
      var bx = anchors[i].fx * vw + (Math.random() - 0.5) * vw * 0.08;
      var by = anchors[i].fy * vh + (Math.random() - 0.5) * vh * 0.08;
      var launchAt = i * 0.045;
      var flightDur = 0.24 + Math.random() * 0.12;
      var burstAt = launchAt + flightDur;
      var pan = (bx / vw) * 2 - 1;

      playDiwaliWhistle(launchAt, flightDur * 0.9, pan);
      playDiwaliBoom(burstAt + 0.03, pan);

      // Build peony + tilted ring stars solved in closed-form drag/gravity
      var stars = [];
      var starCount = 20;
      var isRing = (i % 2 === 1);
      var tilt = (Math.random() - 0.5) * 0.9;
      for (var s = 0; s < starCount; s++) {
        var theta = (s / starCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.12;
        var speed = isRing ? (210 + Math.random() * 35) : (100 + Math.random() * 195);
        var vx = Math.cos(theta) * speed;
        var vy = Math.sin(theta) * speed * (isRing ? 0.58 : 1);
        // Apply ring tilt rotation
        var rvx = vx * Math.cos(tilt) - vy * Math.sin(tilt);
        var rvy = vx * Math.sin(tilt) + vy * Math.cos(tilt);
        stars.push({
          vx: rvx,
          vy: rvy,
          size: 2.2 + Math.random() * 2.2,
          color: (s % 3 === 0) ? nextPalette.spark : nextPalette.accent,
          bloomMax: coverR * (0.48 + Math.random() * 0.24)
        });
      }

      shells.push({
        bx: bx,
        by: by,
        launchAt: launchAt,
        flightDur: flightDur,
        burstAt: burstAt,
        stars: stars,
        centerBloomMax: coverR * 1.15
      });
    }

    var drag = 3.2;
    var grav = 240;
    var totalDur = 1.24;
    var committed = false;
    var t0 = performance.now();

    function frame(now) {
      var elapsed = (now - t0) / 1000;
      ctx.clearRect(0, 0, vw, vh);

      // 1. Expanding theme-color bloom discs from settled burst stars
      ctx.fillStyle = nextPalette.bg;
      for (var i = 0; i < shells.length; i++) {
        var sh = shells[i];
        var bt = elapsed - sh.burstAt;
        if (bt > 0.12) {
          var bp = Math.min(1, (bt - 0.12) / 0.52);
          var ease = Math.pow(bp, 1.55);
          // Central shell bloom
          ctx.beginPath();
          ctx.arc(sh.bx, sh.by, ease * sh.centerBloomMax, 0, Math.PI * 2);
          ctx.fill();

          // Settled peony star blooms
          var settleT = Math.min(0.45, bt);
          var decay = (1 - Math.exp(-drag * settleT)) / drag;
          for (var s = 0; s < sh.stars.length; s += 2) {
            var st = sh.stars[s];
            var sx = sh.bx + st.vx * decay;
            var sy = sh.by + st.vy * decay + 0.5 * grav * settleT * settleT * 0.4;
            ctx.beginPath();
            ctx.arc(sx, sy, ease * st.bloomMax, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 2. Rockets + luminous spark trails + starburst peonies
      for (var j = 0; j < shells.length; j++) {
        var shell = shells[j];
        if (elapsed >= shell.launchAt && elapsed < shell.burstAt) {
          var fp = (elapsed - shell.launchAt) / shell.flightDur;
          var easeF = 1 - Math.pow(1 - fp, 2.1);
          var rx = ox + (shell.bx - ox) * easeF;
          var ry = oy + (shell.by - oy) * easeF - Math.sin(fp * Math.PI) * 34;

          var prevP = Math.max(0, fp - 0.16);
          var prevEase = 1 - Math.pow(1 - prevP, 2.1);
          var px = ox + (shell.bx - ox) * prevEase;
          var py = oy + (shell.by - oy) * prevEase - Math.sin(prevP * Math.PI) * 34;

          ctx.save();
          ctx.strokeStyle = nextPalette.spark;
          ctx.lineWidth = 2.4;
          ctx.lineCap = 'round';
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(rx, ry);
          ctx.stroke();

          ctx.fillStyle = '#FFFFFF';
          ctx.beginPath();
          ctx.arc(rx, ry, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (elapsed >= shell.burstAt) {
          var dt = elapsed - shell.burstAt;
          if (dt < 0.72) {
            // Initial flash halo
            if (dt < 0.12) {
              var fl = 1 - dt / 0.12;
              ctx.save();
              ctx.fillStyle = nextPalette.spark;
              ctx.globalAlpha = fl * 0.55;
              ctx.beginPath();
              ctx.arc(shell.bx, shell.by, 12 + (1 - fl) * 44, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }

            // Closed-form drag & gravity trajectory for every star
            var factor = (1 - Math.exp(-drag * dt)) / drag;
            var alpha = Math.max(0, 1 - dt / 0.72);
            ctx.save();
            for (var k = 0; k < shell.stars.length; k++) {
              var star = shell.stars[k];
              var x = shell.bx + star.vx * factor;
              var y = shell.by + star.vy * factor + 0.5 * grav * dt * dt * 0.45;
              ctx.fillStyle = star.color;
              ctx.globalAlpha = alpha * (0.75 + 0.25 * Math.sin(dt * 38 + k));
              ctx.beginPath();
              ctx.arc(x, y, star.size * (0.65 + 0.35 * alpha), 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
        }
      }

      if (elapsed >= totalDur) {
        ctx.fillStyle = nextPalette.bg;
        ctx.fillRect(0, 0, vw, vh);
        if (!committed) {
          committed = true;
          commitTheme();
        }
        fadeOutAndFinish(stage.wrap, done);
        return;
      }

      state.activeRaf = requestAnimationFrame(frame);
    }

    state.activeRaf = requestAnimationFrame(frame);
  }

  // ── UI Sync & Public Orchestration ──
  function syncPickerUI() {
    var seg = document.getElementById('pinui-effect-picker');
    if (seg) {
      seg.setAttribute('data-effect', state.effect);
      seg.querySelectorAll('[data-pts-effect]').forEach(function (btn) {
        var active = btn.getAttribute('data-pts-effect') === state.effect;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    var sndBtn = document.getElementById('pinui-sound-toggle');
    if (sndBtn) {
      sndBtn.setAttribute('aria-checked', state.sound ? 'true' : 'false');
      sndBtn.setAttribute('data-checked', state.sound ? 'true' : 'false');
    }
    syncButtonPosture();
  }

  function syncButtonPosture() {
    var btn = document.getElementById('pinui-theme-switch-btn');
    if (!btn) return;
    var posture = document.documentElement.getAttribute('data-theme') || 'dark';
    btn.setAttribute('data-theme', posture);
    var nextLabel = posture === 'light' ? 'Switch to Dark Theme' : 'Switch to Light Theme';
    btn.setAttribute('aria-label', nextLabel + ' (' + state.effect + ' effect)');
    btn.setAttribute('data-tip-title', nextLabel);
    btn.setAttribute('data-tip-category', 'Pin UI Theme Switch · ' + state.effect.charAt(0).toUpperCase() + state.effect.slice(1));
    btn.setAttribute('data-tip-meaning', 'Toggle between Daylight Slate and your active Dark terminal theme using the ' + state.effect.charAt(0).toUpperCase() + state.effect.slice(1) + ' physics transition.');
    btn.setAttribute('data-tip-signal', 'Open the Theme menu beside this button to pick Droplet, Rain, or Diwali effects.');
  }

  function transitionToPreset(targetPreset, originEl) {
    var nextKey = resolveThemeKey(targetPreset);
    var currentKey = getActiveThemeKey();
    if (nextKey === currentKey) {
      if (typeof global.closeAstryxThemeMenu === 'function') global.closeAstryxThemeMenu();
      return;
    }

    rememberDarkPreset(currentKey);
    rememberDarkPreset(nextKey);

    var commit = function () {
      if (typeof global._applyAstryxThemeImmediate === 'function') {
        global._applyAstryxThemeImmediate(nextKey);
      } else if (typeof global.setAstryxTheme === 'function') {
        global.setAstryxTheme(nextKey, { instant: true });
      }
      syncButtonPosture();
    };

    if (typeof global.closeAstryxThemeMenu === 'function') {
      global.closeAstryxThemeMenu();
    }

    if (prefersReducedMotion() || state.busy) {
      cleanupOverlay();
      state.busy = false;
      commit();
      return;
    }

    state.busy = true;
    var palette = THEME_PALETTES[nextKey];
    var origin = getOriginCoords(originEl);

    // Watchdog guarantees switch can never stall if tab is backgrounded
    state.watchdog = setTimeout(function () {
      if (state.busy) {
        commit();
        cleanupOverlay();
        state.busy = false;
      }
    }, 2400);

    var onDone = function () {
      syncButtonPosture();
    };

    if (state.effect === 'rain') {
      runRain(palette, origin, commit, onDone);
    } else if (state.effect === 'diwali') {
      runDiwali(palette, origin, commit, onDone);
    } else {
      runDroplet(palette, origin, commit, onDone);
    }
  }

  function toggleLightDark(originEl) {
    var currentKey = getActiveThemeKey();
    var isCurrentlyLight = THEME_PALETTES[currentKey] && THEME_PALETTES[currentKey].posture === 'light';
    var nextKey = isCurrentlyLight ? getLastDarkPreset() : 'daylight';
    transitionToPreset(nextKey, originEl || document.getElementById('pinui-theme-switch-btn'));
  }

  function setEffect(eff) {
    if (VALID_EFFECTS.indexOf(eff) === -1) return;
    state.effect = eff;
    writeStore(EFFECT_KEY, eff);
    syncPickerUI();
  }

  function toggleSound() {
    state.sound = !state.sound;
    writeStore(SOUND_KEY, state.sound ? '1' : '0');
    syncPickerUI();
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    var savedEff = readStore(EFFECT_KEY, 'droplet');
    state.effect = VALID_EFFECTS.indexOf(savedEff) !== -1 ? savedEff : 'droplet';
    state.sound = readStore(SOUND_KEY, '1') !== '0';

    var cur = getActiveThemeKey();
    rememberDarkPreset(cur);
    syncPickerUI();

    document.addEventListener('astryx:theme-changed', function (ev) {
      if (ev && ev.detail && ev.detail.theme) rememberDarkPreset(ev.detail.theme);
      syncButtonPosture();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.PinUIThemeSwitch = {
    _initialized: true,
    toggle: toggleLightDark,
    transitionTo: transitionToPreset,
    setEffect: setEffect,
    getEffect: function () { return state.effect; },
    toggleSound: toggleSound,
    isSoundEnabled: function () { return state.sound; },
    isBusy: function () { return state.busy; },
    syncUI: syncPickerUI
  };
})(window);
