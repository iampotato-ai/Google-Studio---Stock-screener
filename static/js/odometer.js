/* ==========================================================================
   Odometer — Spring-Driven Rolling Digit Columns (Zero-Dependency)
   Exact damped-spring physics (--spring-settle: 280 22, --count-width: 380 22),
   4-substep integrator, 70ms left-rippling carry stagger, shallow cylindrical
   drum projection, and velocity-coupled vertical SVG motion blur.
   Extended cleanly for NSE decimal prices, percentages, and en-IN grouping.
   ========================================================================== */

(function (global) {
  'use strict';

  // ---- 1. Tiny Spring Engine (exact math from Motion Studies shared/motion.js) ----
  const MotionEngine = (() => {
    const reduceQuery = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const isReduced = () => Boolean(reduceQuery && reduceQuery.matches);

    const S = (x, k = 400, c = 30) => ({ x, v: 0, t: x, k, c });
    const tune = (s, k, c) => {
      s.k = k;
      s.c = isReduced() ? 2 * Math.sqrt(k) : c;
    };
    const step = (s, dt) => {
      const a = -s.k * (s.x - s.t) - s.c * s.v;
      s.v += a * dt;
      s.x += s.v * dt;
    };
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

    const token = (name, fallback = '') => {
      try {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
      } catch (_) {
        return fallback;
      }
    };
    const num = (name, fallback) => {
      const parsed = parseFloat(token(name, String(fallback)));
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    const spring = (name, fallback) => {
      const parts = token(name, fallback).split(/\s+/).map(Number);
      if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
        return [parts[0], parts[1]];
      }
      return fallback.split(/\s+/).map(Number);
    };

    const timers = [];
    const comps = new Set();
    let rafId = null;
    let last = 0;

    function wake() {
      if (rafId !== null) return;
      last = performance.now();
      rafId = requestAnimationFrame(loop);
    }

    const after = (sec, fn) => {
      const t = { t: sec, fn };
      timers.push(t);
      wake();
      return t;
    };
    const cancel = (t) => {
      const i = timers.indexOf(t);
      if (i > -1) timers.splice(i, 1);
    };

    function loop(now) {
      rafId = null;
      const dt = Math.min(Math.max((now - last) / 1000, 0), 1 / 30);
      last = now;

      for (let i = timers.length - 1; i >= 0; i--) {
        if ((timers[i].t -= dt) <= 0) {
          const item = timers.splice(i, 1)[0];
          item.fn();
        }
      }

      const sub = 4;
      const subDt = dt / sub;
      for (let k = 0; k < sub; k++) {
        comps.forEach((c) => c.frame(subDt));
      }

      let anyActive = timers.length > 0;
      comps.forEach((c) => {
        c.render();
        if (c.isActive && c.isActive()) anyActive = true;
      });

      if (anyActive) {
        rafId = requestAnimationFrame(loop);
      }
    }

    return {
      S, tune, step, clamp, token, num, spring, after, cancel, wake, isReduced,
      register: (c) => { comps.add(c); wake(); },
      unregister: (c) => { comps.delete(c); }
    };
  })();

  // ---- 2. Odometer Cylindrical Drum Component (exact kinematics + decimal/en-IN support) ----
  const OdometerCore = (() => {
    const { S, tune, step, clamp, after, cancel, spring, num, wake, isReduced } = MotionEngine;
    const mod = (n, m) => ((n % m) + m) % m;
    const NS = 'http://www.w3.org/2000/svg';

    let uid = 0;
    let defs = null;
    const live = new Set();

    function filterDefs() {
      if (defs && defs.isConnected) return defs;
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none;';
      defs = document.createElementNS(NS, 'defs');
      svg.appendChild(defs);
      (document.body || document.documentElement).appendChild(svg);
      return defs;
    }

    function needsCommaAfter(colIndex, decimals, groupMode) {
      if (!groupMode) return false;
      const intPos = colIndex - decimals; // 0 = ones, 1 = tens, 2 = hundreds, 3 = thousands...
      if (intPos <= 0) return false;
      if (groupMode === 'indian') {
        // Indian numbering system: 1,000 | 10,000 | 1,00,000 | 10,00,000 | 1,00,00,000
        return intPos === 3 || (intPos > 3 && (intPos - 3) % 2 === 0);
      }
      return intPos % 3 === 0;
    }

    function create(root, opts = {}) {
      const decimals = Math.max(0, Math.min(4, Math.round(opts.decimals || 0)));
      const intDigits = Math.max(1, Math.min(9, Math.round(opts.digits || 6)));
      const totalCols = intDigits + decimals;
      const scaleFactor = Math.pow(10, decimals);
      const maxScaled = typeof opts.max === 'number'
        ? Math.round(opts.max * scaleFactor)
        : Math.pow(10, totalCols) - 1;
      const group = opts.group === true ? 'indian' : (opts.group || false);
      const prefix = opts.prefix || '';
      const suffix = opts.suffix || '';
      const rollSpring = opts.rollSpring || (() => spring('--spring-settle', '280 22'));
      const widthSpring = () => spring('--count-width', '380 22');
      const staggerMs = typeof opts.stagger === 'number' ? opts.stagger : num('--count-stagger', 70);
      const blurStrength = typeof opts.blur === 'number' ? opts.blur : num('--count-blur', 1);

      // Clear placeholder text cleanly before constructing drum columns
      root.textContent = '';
      root.classList.add('odo');

      const makeSpan = (cls, text) => {
        const s = document.createElement('span');
        s.className = cls;
        s.setAttribute('aria-hidden', 'true');
        s.textContent = text;
        root.appendChild(s);
        return s;
      };

      const preEl = prefix ? makeSpan('pre', prefix) : null;
      const probe = makeSpan('probe', '0');
      const sepProbe = group ? makeSpan('probe', ',') : null;

      const cols = new Array(totalCols);
      const filters = [];
      let H = 0, DW = 0, SW = 0, R = 1;

      const [rk, rc] = rollSpring();
      const [wk, wc] = widthSpring();

      for (let c = totalCols - 1; c >= 0; c--) {
        const el = makeSpan('col', '');
        const nodes = Array.from({ length: 4 }, () => {
          const d = document.createElement('span');
          d.className = 'dg';
          el.appendChild(d);
          return d;
        });

        // Vertical-only motion blur: one SVG filter per column, stdDeviation follows column speed
        const f = document.createElementNS(NS, 'filter');
        const id = 'odo_cb_' + (uid++);
        f.id = id;
        f.setAttribute('x', '-20%');
        f.setAttribute('y', '-60%');
        f.setAttribute('width', '140%');
        f.setAttribute('height', '220%');
        const g = document.createElementNS(NS, 'feGaussianBlur');
        g.setAttribute('stdDeviation', '0 0');
        f.appendChild(g);
        filterDefs().appendChild(f);
        filters.push(f);

        const alwaysVisible = c <= decimals; // ones digit + all decimal places stay visible
        const s = S(0);
        const w = S(alwaysVisible ? 1 : 0);
        tune(s, rk, rc);
        tune(w, wk, wc);

        const col = {
          c,
          el,
          nodes,
          g,
          id,
          p: Math.pow(10, c),
          s,
          w,
          alwaysVisible,
          timer: null,
          blur: 0,
          sep: null
        };

        if (decimals > 0 && c === decimals) {
          makeSpan('sep odo-dec', '.');
        } else if (needsCommaAfter(c, decimals, group)) {
          col.sep = makeSpan('sep', ',');
        }

        cols[c] = col;
      }

      const sufEl = suffix ? makeSpan('suf', suffix) : null;

      function measure() {
        const r = probe.getBoundingClientRect();
        if (r.height > 0 && r.width > 0) {
          H = r.height;
          DW = r.width;
          R = H * 0.9;
        } else {
          // Fallback when element is temporarily inside a hidden tab
          const cs = getComputedStyle(root);
          const fs = parseFloat(cs.fontSize) || 14;
          H = fs;
          DW = fs * 0.62;
          R = H * 0.9;
        }
        if (sepProbe) {
          const sr = sepProbe.getBoundingClientRect();
          SW = sr.width > 0 ? sr.width : DW * 0.48;
        }
      }

      let scaledValue = 0;

      function targetCol(col, t, instant) {
        const s = col.s;
        if (instant || isReduced()) {
          s.x = s.t = t;
          s.v = 0;
        } else {
          // Big jumps spin at most two turns: shift by whole turns while keeping visible digit identical
          const d = t - s.x;
          if (Math.abs(d) > 25 && (col.alwaysVisible || s.x >= 1)) {
            s.x += Math.trunc((d - Math.sign(d) * 15) / 10) * 10;
          }
          s.t = t;
        }
        col.w.t = (col.alwaysVisible || t > 0) ? 1 : 0;
        if (instant || isReduced()) {
          col.w.x = col.w.t;
          col.w.v = 0;
        }
      }

      function set(rawVal, instant = false) {
        const numeric = Math.max(0, Number(rawVal) || 0);
        const clampedScaled = Math.min(maxScaled, Math.round(numeric * scaleFactor));
        scaledValue = clampedScaled;

        try {
          const displayNum = clampedScaled / scaleFactor;
          const formatted = decimals > 0 ? displayNum.toFixed(decimals) : String(Math.round(displayNum));
          root.setAttribute('aria-label', `${preEl ? preEl.textContent : ''}${formatted}${sufEl ? sufEl.textContent : ''}`);
        } catch (_) {}

        // Re-measure if element just became visible after being hidden
        if (H <= 0 || DW <= 0) measure();

        for (let c = 0; c < totalCols; c++) {
          const col = cols[c];
          const apply = () => {
            col.timer = null;
            targetCol(col, Math.floor(scaledValue / col.p), instant);
            wake();
          };
          if (instant || isReduced()) {
            if (col.timer) { cancel(col.timer); col.timer = null; }
            apply();
          } else if (col.c === 0 || !staggerMs) {
            apply();
          } else {
            if (col.timer) { cancel(col.timer); col.timer = null; }
            col.timer = after((col.c * staggerMs) / 1000, apply);
          }
        }
        wake();
      }

      function setPrefix(text) {
        if (preEl) preEl.textContent = text;
      }

      function setSuffix(text) {
        if (sufEl) sufEl.textContent = text;
      }

      function frame(dt) {
        for (let c = 0; c < totalCols; c++) {
          const col = cols[c];
          step(col.s, dt);
          step(col.w, dt);
        }
      }

      function isActive() {
        for (let c = 0; c < totalCols; c++) {
          const col = cols[c];
          if (col.timer) return true;
          if (Math.abs(col.s.x - col.s.t) > 0.0008 || Math.abs(col.s.v) > 0.002) return true;
          if (Math.abs(col.w.x - col.w.t) > 0.0008 || Math.abs(col.w.v) > 0.002) return true;
          if (col.blur > 0) return true;
        }
        return false;
      }

      function render() {
        if (H <= 0 || DW <= 0) measure();
        const reduced = isReduced();

        for (let c = 0; c < totalCols; c++) {
          const col = cols[c];
          const s = col.s;
          const x = s.x;
          const base = Math.floor(x);

          for (let k = 0; k < 4; k++) {
            const n = col.nodes[k];
            const i = base - 1 + k;
            const blank = i < 0 || i * col.p > maxScaled || (!col.alwaysVisible && i === 0);
            const txt = blank ? '' : String(mod(i, 10));
            if (n.textContent !== txt) n.textContent = txt;

            if (reduced) {
              const isCurrent = Math.round(x) === i;
              n.style.transform = 'translate3d(-50%,0,0)';
              n.style.opacity = isCurrent && !blank ? '1' : '0';
            } else {
              const a = clamp(((i - x) * H) / R, -1.5, 1.5);
              const cs = Math.cos(a);
              n.style.transform = `translate3d(-50%,${(R * Math.sin(a)).toFixed(2)}px,0) scaleY(${cs.toFixed(3)})`;
              n.style.opacity = (cs * cs * cs).toFixed(3);
            }
          }

          const w = Math.max(0, col.w.x);
          const wc = Math.min(w, 1);
          const op = clamp(w * 1.5 - 0.2, 0, 1);
          col.el.style.width = (w * DW).toFixed(2) + 'px';
          col.el.style.opacity = op.toFixed(3);
          if (col.sep) {
            col.sep.style.width = (w * SW).toFixed(2) + 'px';
            col.sep.style.opacity = op.toFixed(3);
          }

          const px = Math.abs(s.v) * H; // speed in px/s
          const b = reduced ? 0 : Math.round(Math.min(px * 0.0032 * blurStrength, H * 0.16) * 4) / 4;
          if (b !== col.blur) {
            col.blur = b;
            if (b < 0.25) {
              col.el.style.filter = 'none';
            } else {
              col.g.setAttribute('stdDeviation', `0 ${b}`);
              col.el.style.filter = `url(#${col.id})`;
            }
          }

          const sy = reduced ? 1 : (1 + Math.min(px * 0.00005 * blurStrength, 0.16));
          const sx = 0.45 + 0.55 * wc;
          col.el.style.transform = `scale(${sx.toFixed(3)},${sy.toFixed(3)})`;
        }
      }

      const instance = {
        set,
        setPrefix,
        setSuffix,
        frame,
        render,
        measure,
        isActive,
        cols,
        getValue: () => scaledValue / scaleFactor,
        retune: () => {
          const [nrk, nrc] = rollSpring();
          const [nwk, nwc] = widthSpring();
          cols.forEach((col) => {
            tune(col.s, nrk, nrc);
            tune(col.w, nwk, nwc);
          });
        },
        destroy: () => {
          cols.forEach((col) => { if (col.timer) cancel(col.timer); });
          filters.forEach((f) => f.remove());
          live.delete(instance);
          MotionEngine.unregister(instance);
        }
      };

      measure();
      live.add(instance);
      MotionEngine.register(instance);
      return instance;
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        live.forEach((o) => {
          o.measure();
          o.render();
        });
      });
    }

    let resizeTimer = null;
    global.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        live.forEach((o) => {
          o.measure();
          o.render();
        });
      }, 140);
    }, { passive: true });

    return {
      create,
      measureAll: () => live.forEach((o) => { o.measure(); o.render(); }),
      retuneAll: () => live.forEach((o) => o.retune())
    };
  })();

  // ---- 3. MomentumScan Command Center High-Level Adapter ----
  const registry = new WeakMap();

  function formatAccessible(val, opts) {
    const decimals = opts.decimals || 0;
    const prefix = opts.prefix || '';
    const suffix = opts.suffix || '';
    const numStr = opts.group
      ? Number(val).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : Number(val).toFixed(decimals);
    return `${prefix}${numStr}${suffix}`;
  }

  const CommandOdometer = {
    /**
     * Mount or update an Odometer inside `el` with exact DesignBookmark spring physics.
     * On first real value hydration, rolls smoothly from a gentle baseline into the live figure.
     */
    set(el, rawValue, opts = {}) {
      if (!el) return null;
      const numeric = Number(rawValue);
      if (!Number.isFinite(numeric)) {
        // Keep clean fallback text when no numeric value exists yet
        const existing = registry.get(el);
        if (existing) {
          existing.inst.destroy();
          registry.delete(el);
          el.classList.remove('odo');
        }
        el.textContent = opts.fallback || '--';
        delete el.dataset.odoValue;
        return null;
      }

      const decimals = Math.max(0, Math.round(opts.decimals || 0));
      const absVal = Math.abs(numeric);
      const signed = Boolean(opts.signed);
      const dynamicPrefix = signed
        ? (numeric > 0 ? '+' : numeric < 0 ? '-' : '')
        : (opts.prefix || '');
      const suffix = opts.suffix || '';
      const group = opts.group !== undefined ? opts.group : (absVal >= 1000 ? 'indian' : false);
      const digits = opts.digits || Math.max(2, String(Math.floor(absVal)).length + 1);

      let entry = registry.get(el);
      const sig = `${digits}|${decimals}|${group}|${signed ? 's' : (opts.prefix || '')}|${suffix}`;

      if (!entry || entry.sig !== sig || !el.classList.contains('odo')) {
        if (entry) {
          entry.inst.destroy();
        }
        const inst = OdometerCore.create(el, {
          digits,
          decimals,
          group,
          prefix: dynamicPrefix || (signed ? '+' : ''),
          suffix,
          stagger: opts.stagger,
          blur: opts.blur
        });

        // Start slightly offset on first hydration so the Command Center greets with the crisp spring roll
        const instantFirst = opts.instant === true;
        if (instantFirst) {
          inst.set(absVal, true);
        } else {
          const introOffset = opts.introFromZero
            ? 0
            : Math.max(0, absVal - Math.min(absVal, Math.max(1 / Math.pow(10, decimals), absVal * 0.04)));
          inst.set(introOffset, true);
          // Trigger animated spring roll on next microtask so layout measurements settle cleanly
          requestAnimationFrame(() => {
            inst.measure();
            inst.set(absVal, false);
          });
        }

        entry = { inst, sig, lastRaw: numeric };
        registry.set(el, entry);
      } else {
        if (signed) entry.inst.setPrefix(dynamicPrefix);
        if (entry.lastRaw !== numeric || opts.forceRoll) {
          if (opts.forceRoll && entry.lastRaw === numeric && absVal > 0) {
            const nudge = Math.max(0, absVal - (1 / Math.pow(10, decimals)));
            entry.inst.set(nudge, true);
            requestAnimationFrame(() => entry.inst.set(absVal, false));
          } else {
            entry.inst.set(absVal, opts.instant === true);
          }
          entry.lastRaw = numeric;
        }
      }

      el.dataset.odoValue = String(numeric);
      el.setAttribute('aria-label', formatAccessible(signed ? absVal : numeric, {
        decimals,
        group,
        prefix: dynamicPrefix,
        suffix
      }));
      return entry.inst;
    },

    getValue(el) {
      if (!el) return NaN;
      if (el.dataset && el.dataset.odoValue !== undefined) {
        const v = Number(el.dataset.odoValue);
        if (Number.isFinite(v)) return v;
      }
      const txt = (el.textContent || '').replace(/[^0-9.\-]/g, '');
      return txt ? Number(txt) : NaN;
    },

    has(el) {
      return Boolean(el && registry.has(el));
    },

    measureAll() {
      OdometerCore.measureAll();
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    const dashView = document.getElementById('view-dashboard');
    if (dashView && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => {
        if (dashView.classList.contains('active')) {
          requestAnimationFrame(() => OdometerCore.measureAll());
        }
      });
      obs.observe(dashView, { attributes: true, attributeFilter: ['class'] });
    }
  });

  global.Motion = global.Motion || MotionEngine;
  global.Odometer = OdometerCore;
  global.CommandOdometer = CommandOdometer;
})(window);
