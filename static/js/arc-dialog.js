/* ============================================================================
   Arc UI Dialog Controller (uiarc.dev/components/dialog motion lifecycle)
   Handles smooth spring open + 150ms animated exit via data-state="open|closed"
   ============================================================================ */
(function () {
  'use strict';

  const EXIT_DURATION_MS = 160;
  const closeTimers = new WeakMap();

  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function open(overlay) {
    if (!overlay) return;
    const pending = closeTimers.get(overlay);
    if (pending) {
      clearTimeout(pending);
      closeTimers.delete(overlay);
    }
    overlay.setAttribute('data-state', 'open');
    overlay.classList.remove('hidden');
  }

  function close(overlay, onDone) {
    if (!overlay) {
      if (typeof onDone === 'function') onDone();
      return;
    }
    const pending = closeTimers.get(overlay);
    if (pending) {
      clearTimeout(pending);
      closeTimers.delete(overlay);
    }
    if (overlay.classList.contains('hidden')) {
      overlay.removeAttribute('data-state');
      if (typeof onDone === 'function') onDone();
      return;
    }
    if (prefersReducedMotion()) {
      overlay.classList.add('hidden');
      overlay.removeAttribute('data-state');
      if (typeof onDone === 'function') onDone();
      return;
    }

    overlay.setAttribute('data-state', 'closed');
    const timer = setTimeout(() => {
      closeTimers.delete(overlay);
      if (overlay.getAttribute('data-state') === 'closed') {
        overlay.classList.add('hidden');
        overlay.removeAttribute('data-state');
      }
      if (typeof onDone === 'function') onDone();
    }, EXIT_DURATION_MS);
    closeTimers.set(overlay, timer);
  }

  // Upgrade any [data-modal-close] button click inside .modal-overlay to play Arc exit animation
  function attachGlobalCloseAnimator() {
    document.addEventListener('click', (ev) => {
      const target = ev.target && ev.target.closest ? ev.target.closest('[data-modal-close]') : null;
      if (!target) return;
      const overlay = target.closest('.modal-overlay, .tv-modal-overlay');
      if (!overlay) return;
      // Custom confirm modal manages its own promise lifecycle via ArcDialog.close
      if (overlay.id === 'custom-confirm-modal-overlay') return;
      // If an inline onclick handler isn't already hiding it immediately, animate close smoothly
      if (!target.getAttribute('onclick') && !overlay.classList.contains('hidden')) {
        close(overlay);
      }
    }, false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachGlobalCloseAnimator, { once: true });
  } else {
    attachGlobalCloseAnimator();
  }

  window.ArcDialog = { open, close };
})();
