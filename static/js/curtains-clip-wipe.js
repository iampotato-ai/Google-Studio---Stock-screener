/*!
 * Instant GPU Workspace Transition Engine (Fast Replacement for Heavy Clip-Path Curtain)
 * Swaps workspace views IMMEDIATELY with zero pre-swap blocking delay and plays a crisp,
 * compositor-only opacity + translate3d glide (~145ms) respecting prefers-reduced-motion.
 */
(function (global) {
  'use strict';

  var activeToken = 0;
  var activeAnims = [];
  var REVEAL_DURATION = 145;
  var CONTENT_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

  function prefersReducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function cancelActiveAnimations() {
    for (var i = 0; i < activeAnims.length; i++) {
      try {
        activeAnims[i].cancel();
      } catch (_) {}
    }
    activeAnims = [];
  }

  /**
   * Execute an instant, non-blocking workspace transition around a DOM swap.
   * @param {Function} swapFn - Performs the workspace DOM swap immediately
   * @param {Object}   opts   - { scope, label, group, direction }
   */
  async function curtainsClipWipe(swapFn, opts) {
    var options = opts || {};
    var token = ++activeToken;
    cancelActiveAnimations();

    // Swap workspace content IMMEDIATELY so tab switching feels crisp and instantaneous
    try {
      if (typeof swapFn === 'function') {
        await swapFn();
      }
    } catch (err) {
      console.error('[CurtainsClipWipe] Workspace swap failed:', err);
    }

    if (token !== activeToken) return;
    if (prefersReducedMotion() || typeof Element === 'undefined' || !Element.prototype.animate) {
      return;
    }

    var scopeEl = options.scope || document.querySelector('.astryx-main-viewport');
    var activeView = scopeEl ? scopeEl.querySelector('.workspace-view.active') : null;
    if (!activeView) return;

    var direction = typeof options.direction === 'number' ? options.direction : 1;
    var offsetX = direction >= 0 ? '8px' : '-8px';

    try {
      var anim = activeView.animate(
        [
          { opacity: 0.78, transform: 'translate3d(' + offsetX + ', 0, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        {
          duration: REVEAL_DURATION,
          easing: CONTENT_EASING,
          fill: 'none',
        }
      );
      activeAnims.push(anim);
      anim.onfinish = function () {
        if (token === activeToken) activeAnims = [];
      };
    } catch (_) {}
  }

  curtainsClipWipe.cancel = function () {
    activeToken++;
    cancelActiveAnimations();
  };

  global.curtainsClipWipe = curtainsClipWipe;
})(typeof window !== 'undefined' ? window : globalThis);
