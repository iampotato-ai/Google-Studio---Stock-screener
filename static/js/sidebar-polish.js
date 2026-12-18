/**
 * Sidebar Institutional Utility Controller
 * - Syncs live NIFTY 50 pulse readout in the sidebar footer (from dashboard.js or on-demand fallback)
 * - Powers the compact ? Keyboard Shortcuts popover with outside-click & Escape handling
 */
(function initSidebarPolish() {
  'use strict';

  function updateRailPulse(benchmarks) {
    if (!Array.isArray(benchmarks) || !benchmarks.length) return;
    const nifty = benchmarks.find(
      (b) =>
        b &&
        (String(b.key || '').toLowerCase() === 'nifty50' ||
          String(b.key || '').toLowerCase() === 'nifty_50' ||
          String(b.label || '').toUpperCase().includes('NIFTY 50'))
    );
    if (!nifty) return;

    const priceEl = document.getElementById('astryx-rail-nifty-price');
    const chgEl = document.getElementById('astryx-rail-nifty-chg');
    const numPrice = Number(nifty.price);
    const chg = Number(nifty.changePct);

    if (priceEl && Number.isFinite(numPrice) && numPrice > 0) {
      priceEl.textContent = numPrice.toLocaleString('en-IN', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
      });
    }
    if (chgEl && Number.isFinite(chg)) {
      const sign = chg > 0 ? '+' : '';
      chgEl.textContent = `${sign}${chg.toFixed(2)}%`;
      chgEl.classList.remove('is-up', 'is-down');
      if (chg > 0) chgEl.classList.add('is-up');
      else if (chg < 0) chgEl.classList.add('is-down');
    }
  }

  async function hydratePulseIfEmpty() {
    const priceEl = document.getElementById('astryx-rail-nifty-price');
    if (!priceEl || (priceEl.textContent && priceEl.textContent.trim() !== '--')) return;
    try {
      const res = await fetch('/api/dashboard/benchmarks-live');
      if (!res.ok) return;
      const json = await res.json();
      if (json && json.success && Array.isArray(json.benchmarks)) {
        updateRailPulse(json.benchmarks);
      }
    } catch (_) {
      // silent fallback
    }
  }

  function bindSidebarControls() {
    const helpBtn = document.getElementById('astryx-rail-shortcuts-btn');
    const pop = document.getElementById('astryx-rail-shortcuts-popover');

    if (helpBtn && pop && helpBtn.dataset.sbBound !== '1') {
      helpBtn.dataset.sbBound = '1';
      const setOpen = (open) => {
        pop.classList.toggle('hidden', !open);
        helpBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      };

      helpBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setOpen(pop.classList.contains('hidden'));
      });

      document.addEventListener('click', (e) => {
        if (pop.classList.contains('hidden')) return;
        if (!pop.contains(e.target) && !helpBtn.contains(e.target)) {
          setOpen(false);
        }
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !pop.classList.contains('hidden')) {
          setOpen(false);
        }
      });
    }

    // Populate NIFTY 50 pulse softly after initial paint if dashboard hasn't already pushed it
    setTimeout(hydratePulseIfEmpty, 1400);
  }

  window.updateAstryxRailPulse = updateRailPulse;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindSidebarControls);
  } else {
    bindSidebarControls();
  }
})();
