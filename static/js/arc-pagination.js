/**
 * Arc UI Pagination (ported from https://uiarc.dev/components/pagination)
 *
 * Exposes `window.ArcPagination`:
 *   - ArcPagination.render(container, { page, pageCount, onPageChange, label })
 *   - ArcPagination.clear(container)
 *
 * Keeps a persistent `<nav>` and `.arc-pagination-mark` per container via WeakMap
 * so the active mark smoothly glides with spring physics across page clicks,
 * while the visible 5-page window belt-slides when shifting past the edges.
 */
(function () {
  'use strict';

  const MAX_VISIBLE = 5;
  const instances = new WeakMap();

  const CHEVRON_LEFT_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  const CHEVRON_RIGHT_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function createStepButton(direction, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'arc-pagination-btn arc-pagination-step';
    btn.setAttribute('aria-label', direction === 'prev' ? 'Previous page' : 'Next page');
    btn.title = direction === 'prev' ? 'Previous page' : 'Next page';
    btn.innerHTML = direction === 'prev' ? CHEVRON_LEFT_SVG : CHEVRON_RIGHT_SVG;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function createPageButton(onSelect) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'arc-pagination-btn arc-pagination-page';
    const num = document.createElement('span');
    num.className = 'arc-pagination-num';
    btn.appendChild(num);
    btn.addEventListener('click', function () {
      const target = Number(btn.dataset.page);
      if (target && btn.getAttribute('aria-current') !== 'page') {
        onSelect(target);
      }
    });
    return btn;
  }

  function positionMark(inst, snap) {
    const nav = inst.nav;
    const mark = inst.mark;
    if (!nav || !mark || !nav.isConnected) return;

    const active = nav.querySelector('.arc-pagination-page[aria-current="page"]');
    if (!active) {
      delete nav.dataset.markReady;
      return;
    }

    const x = active.offsetLeft;
    const y = active.offsetTop;
    const w = active.offsetWidth;
    const h = active.offsetHeight;

    // Wait until container is laid out (e.g., hidden workspace tab becomes visible)
    if (w === 0 || h === 0) return;

    const shouldSnap = snap || !nav.dataset.markReady || prefersReducedMotion();
    if (shouldSnap) {
      mark.dataset.snapping = 'true';
    } else {
      delete mark.dataset.snapping;
    }

    mark.style.width = w + 'px';
    mark.style.height = h + 'px';
    mark.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';

    if (!nav.dataset.markReady) {
      // Flush geometry before enabling opacity/transitions so mark doesn't fly in from (0,0)
      void mark.offsetWidth;
      nav.dataset.markReady = 'true';
    }

    if (shouldSnap) {
      requestAnimationFrame(function () {
        if (mark && mark.dataset.snapping) {
          delete mark.dataset.snapping;
        }
      });
    }
  }

  function destroyInstance(container) {
    const inst = instances.get(container);
    if (!inst) return;
    if (inst.resizeObserver) {
      try {
        inst.resizeObserver.disconnect();
      } catch (_) {
        // ignore observer disconnect error
      }
    }
    if (inst.nav && inst.nav.parentNode === container) {
      container.removeChild(inst.nav);
    }
    instances.delete(container);
  }

  function ensureInstance(container) {
    let inst = instances.get(container);
    if (inst && container.contains(inst.nav)) {
      return inst;
    }
    if (inst) {
      destroyInstance(container);
    }

    container.innerHTML = '';

    const nav = document.createElement('nav');
    nav.className = 'arc-pagination';
    nav.setAttribute('aria-label', 'Pagination');

    const mark = document.createElement('span');
    mark.className = 'arc-pagination-mark';
    mark.setAttribute('aria-hidden', 'true');

    inst = {
      nav: nav,
      mark: mark,
      prevBtn: null,
      nextBtn: null,
      pageBtns: [],
      previousStart: null,
      currentPage: 1,
      pageCount: 0,
      onPageChange: null,
      resizeObserver: null,
    };

    inst.prevBtn = createStepButton('prev', function () {
      if (inst.currentPage > 1 && typeof inst.onPageChange === 'function') {
        inst.onPageChange(inst.currentPage - 1);
      }
    });

    inst.nextBtn = createStepButton('next', function () {
      if (inst.currentPage < inst.pageCount && typeof inst.onPageChange === 'function') {
        inst.onPageChange(inst.currentPage + 1);
      }
    });

    nav.appendChild(mark);
    nav.appendChild(inst.prevBtn);
    nav.appendChild(inst.nextBtn);

    nav.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' && inst.currentPage > 1) {
        e.preventDefault();
        if (typeof inst.onPageChange === 'function') inst.onPageChange(inst.currentPage - 1);
      } else if (e.key === 'ArrowRight' && inst.currentPage < inst.pageCount) {
        e.preventDefault();
        if (typeof inst.onPageChange === 'function') inst.onPageChange(inst.currentPage + 1);
      }
    });

    container.appendChild(nav);

    if (typeof ResizeObserver !== 'undefined') {
      var roRafId = 0;
      inst.resizeObserver = new ResizeObserver(function () {
        if (roRafId) return;
        roRafId = requestAnimationFrame(function () {
          roRafId = 0;
          positionMark(inst, true);
        });
      });
      inst.resizeObserver.observe(nav);
    }

    instances.set(container, inst);
    return inst;
  }

  function render(container, options) {
    if (!container) return;
    const opts = options || {};
    const safePageCount = Math.max(0, Math.floor(Number(opts.pageCount) || 0));

    if (safePageCount <= 0) {
      clear(container);
      return;
    }

    const currentPage = Math.min(Math.max(1, Math.floor(Number(opts.page) || 1)), safePageCount);
    const visibleCount = Math.min(safePageCount, MAX_VISIBLE);
    const start = Math.max(1, Math.min(safePageCount - (MAX_VISIBLE - 1), currentPage - 2));

    const inst = ensureInstance(container);
    inst.currentPage = currentPage;
    inst.pageCount = safePageCount;
    inst.onPageChange = typeof opts.onPageChange === 'function' ? opts.onPageChange : null;

    if (opts.label) {
      inst.nav.setAttribute('aria-label', String(opts.label));
    }

    // Reconcile number of visible page buttons (1..5)
    while (inst.pageBtns.length < visibleCount) {
      const btn = createPageButton(function (targetPage) {
        if (typeof inst.onPageChange === 'function') {
          inst.onPageChange(targetPage);
        }
      });
      inst.nav.insertBefore(btn, inst.nextBtn);
      inst.pageBtns.push(btn);
    }
    while (inst.pageBtns.length > visibleCount) {
      const removed = inst.pageBtns.pop();
      if (removed && removed.parentNode === inst.nav) {
        inst.nav.removeChild(removed);
      }
    }

    const prevStart = inst.previousStart;
    const shift = prevStart !== null ? start - prevStart : 0;
    const animateBelt = shift !== 0 && !prefersReducedMotion();

    // Measure slot stride (button width + gap) for belt offset
    let slotStride = 36;
    if (inst.pageBtns.length >= 2) {
      const stride = inst.pageBtns[1].offsetLeft - inst.pageBtns[0].offsetLeft;
      if (stride > 0) slotStride = stride;
    } else if (inst.pageBtns.length === 1 && inst.pageBtns[0].offsetWidth > 0) {
      slotStride = inst.pageBtns[0].offsetWidth + 4;
    }

    const beltOffsetPx = Math.max(-slotStride * 2, Math.min(slotStride * 2, shift * slotStride));

    for (let i = 0; i < visibleCount; i++) {
      const pageNum = start + i;
      const btn = inst.pageBtns[i];
      const numEl = btn.firstElementChild;
      const isCurrent = pageNum === currentPage;

      btn.dataset.page = String(pageNum);
      btn.setAttribute('aria-label', 'Page ' + pageNum);
      if (isCurrent) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }

      if (numEl) {
        numEl.textContent = String(pageNum);
        if (animateBelt) {
          numEl.classList.remove('is-shifting');
          numEl.style.setProperty('--arc-belt-offset', beltOffsetPx + 'px');
          void numEl.offsetWidth;
          numEl.classList.add('is-shifting');
        } else {
          numEl.classList.remove('is-shifting');
        }
      }
    }

    inst.prevBtn.disabled = currentPage <= 1;
    inst.nextBtn.disabled = currentPage >= safePageCount;
    inst.previousStart = start;

    positionMark(inst, false);
  }

  function clear(container) {
    if (!container) return;
    destroyInstance(container);
    container.innerHTML = '';
  }

  window.ArcPagination = {
    render: render,
    clear: clear,
  };
})();
