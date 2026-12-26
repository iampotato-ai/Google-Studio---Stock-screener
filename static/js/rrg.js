/**
 * Relative Rotation Graph (RRG) Institutional Terminal Controller
 * Unified High-DPI Canvas for Sectors & Stocks, True Multi-Benchmark, Daily/Weekly Timeframes,
 * Tabbed Inspector, Sweet-Spot Clockwise Scanner, Empirical Historical Edge & Sortable Matrix CSV.
 */
(function () {
  'use strict';

  const SECTOR_COLORS = {
    'Capital Goods': '#6366f1',
    'Metals': '#f59e0b',
    'Industrial': '#10b981',
    'Financial Services': '#3b82f6',
    'IT': '#8b5cf6',
    'Healthcare': '#ec4899',
    'Consumer': '#f97316',
    'Energy': '#14b8a6',
    'Infrastructure': '#84cc16',
    'Auto': '#ef4444',
    'Chemicals': '#06b6d4'
  };

  const STOCK_PALETTE = [
    '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899',
    '#06b6d4', '#f97316', '#84cc16', '#14b8a6', '#f43f5e',
    '#6366f1', '#eab308', '#22d3ee', '#a855f7', '#fb7185'
  ];

  const QUAD_COLORS = {
    Leading: '#10b981',
    Improving: '#3b82f6',
    Weakening: '#f59e0b',
    Lagging: '#ef4444'
  };

  const SPEED_STEPS = [0.5, 1, 2];

  const state = {
    mode: 'sectors',          // 'sectors' | 'stocks'
    timeframe: 'weekly',      // 'weekly' | 'daily'
    benchmark: 'nifty_50',    // 'nifty_50' | 'nifty_500' | 'midcap_100' | 'nifty_bank' | 'market_median' | 'parent_sector'
    windowSize: 12,
    tailLength: 6,
    cohort: 'sector',         // 'sector' | 'watchlist' | 'ep' | 'bullsnort' | 'custom'
    cohortSector: 'Financial Services',
    customTickers: '',
    quadFilter: 'all',        // 'all' | 'sweetspot' | 'Leading' | 'Improving' | 'Weakening' | 'Lagging'
    transTypeFilter: 'all',
    hiddenIds: new Set(),
    selectedId: null,
    hoveredId: null,
    frames: [],
    transitions: [],
    edgeStats: [],
    sectorSignals: {},
    lastSectorItems: [],
    sectorHeatmapFetchStarted: false,
    meta: {
      benchmarkLabel: 'Nifty 50',
      timeframe: 'weekly',
      session_date: '',
      is_eod: true,
      skippedTickers: [],
      fallbackSource: null
    },
    currentFrameIdx: 0,
    prevFrameIdx: 0,
    lastFrameChangeTime: 0,
    isPlaying: false,
    playTimer: null,
    animLoopId: null,
    speedIdx: 1, // 1x
    zoom: 1.0,
    panX: 0,
    panY: 0,
    showRings: true,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginPanX: 0,
    dragOriginPanY: 0,
    dragMoved: false,
    mouseX: null,
    mouseY: null,
    scale: { rsMin: 95, rsMax: 105, moMin: -3, moMax: 3 },
    renderedNodes: [],
    inspectorTab: 'inspector',
    bottomTab: 'matrix',
    matrixSort: { col: 'score', dir: -1 },
    matrixSearch: '',
    moneyFlow: null,
    moneyFlowLoading: false,
    moneyFlowError: null,
    moneyFlowView: 'caps',
    isLoading: false,
    loadSeq: 0,
    hasLoadedOnce: false
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getItemColor(name) {
    if (!name) return '#94a3b8';
    if (SECTOR_COLORS[name]) return SECTOR_COLORS[name];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return STOCK_PALETTE[Math.abs(hash) % STOCK_PALETTE.length];
  }

  function getAnimIntervalMs() {
    const mult = SPEED_STEPS[state.speedIdx] || 1;
    return Math.round(620 / mult);
  }

  function formatSigned(val, decimals = 2, suffix = '') {
    if (val === null || val === undefined || isNaN(val)) return '--';
    const num = Number(val);
    return `${num > 0 ? '+' : ''}${num.toFixed(decimals)}${suffix}`;
  }

  function quadPillClass(q) {
    const lower = String(q || '').toLowerCase();
    if (lower === 'leading') return 'rrg-quad-leading';
    if (lower === 'improving') return 'rrg-quad-improving';
    if (lower === 'weakening') return 'rrg-quad-weakening';
    return 'rrg-quad-lagging';
  }

  function getCurrentFrame() {
    if (!state.frames.length) return null;
    const idx = Math.max(0, Math.min(state.frames.length - 1, state.currentFrameIdx));
    return state.frames[idx];
  }

  function itemMatchesQuadFilter(item) {
    if (!item) return false;
    if (state.quadFilter === 'all') return true;
    if (state.quadFilter === 'sweetspot') return Boolean(item.isSweetSpot);
    return item.quadrant === state.quadFilter;
  }

  function itemPassesFilter(item) {
    if (!item) return false;
    if (state.hiddenIds.has(item.id)) return false;
    return itemMatchesQuadFilter(item);
  }

  // --- Scale & Coordinate Mapping (with Zoom & Pan) ---
  function computeScaleBounds() {
    if (!state.frames.length) {
      state.scale = { rsMin: 95, rsMax: 105, moMin: -3, moMax: 3 };
      return;
    }
    let maxDevX = 1.8;
    let maxDevY = 0.8;
    for (const f of state.frames) {
      for (const it of f.items || []) {
        if (state.hiddenIds.has(it.id)) continue;
        const dx = Math.abs((it.jdk_rs ?? 100) - 100);
        const dy = Math.abs(it.jdk_rs_momentum ?? 0);
        if (dx > maxDevX) maxDevX = dx;
        if (dy > maxDevY) maxDevY = dy;
      }
    }
    const padX = Math.min(18, maxDevX * 1.24);
    const padY = Math.min(12, maxDevY * 1.28);
    state.scale = {
      rsMin: 100 - padX,
      rsMax: 100 + padX,
      moMin: -padY,
      moMax: padY
    };
  }

  function getViewportMappers(W, H) {
    const padL = 54;
    const padR = 24;
    const padT = 26;
    const padB = 38;
    const plotW = Math.max(100, W - padL - padR);
    const plotH = Math.max(100, H - padT - padB);

    const halfSpanX = ((state.scale.rsMax - state.scale.rsMin) / 2) / state.zoom;
    const halfSpanY = ((state.scale.moMax - state.scale.moMin) / 2) / state.zoom;

    // Pan shifts center in data units
    const centerRs = 100 - (state.panX / plotW) * (halfSpanX * 2);
    const centerMom = 0 + (state.panY / plotH) * (halfSpanY * 2);

    const rsMin = centerRs - halfSpanX;
    const rsMax = centerRs + halfSpanX;
    const moMin = centerMom - halfSpanY;
    const moMax = centerMom + halfSpanY;

    const toX = (rs) => padL + ((rs - rsMin) / (rsMax - rsMin)) * plotW;
    const toY = (mom) => padT + plotH - ((mom - moMin) / (moMax - moMin)) * plotH;
    const fromX = (px) => rsMin + ((px - padL) / plotW) * (rsMax - rsMin);
    const fromY = (py) => moMin + ((padT + plotH - py) / plotH) * (moMax - moMin);

    return { padL, padR, padT, padB, plotW, plotH, rsMin, rsMax, moMin, moMax, toX, toY, fromX, fromY };
  }

  // --- Data Loader ---
  async function loadTerminalData(opts = {}) {
    const seq = ++state.loadSeq;
    stopPlayback();
    setLoading(true, opts.loadingMessage || 'Computing JdK Relative Rotation...');
    hideNotice();

    const params = new URLSearchParams();
    params.set('mode', state.mode);
    params.set('benchmark', state.benchmark);
    params.set('timeframe', state.timeframe);
    params.set('window', String(state.windowSize));
    if (state.mode === 'stocks') {
      params.set('cohort', state.cohort);
      if (state.cohort === 'sector' && state.cohortSector) {
        params.set('sector', state.cohortSector);
      } else if (state.cohort === 'custom' && state.customTickers.trim()) {
        params.set('tickers', state.customTickers.trim());
      }
    }
    if (opts.force) params.set('force', '1');

    try {
      const res = await fetch(`/api/rrg/terminal?${params.toString()}`);
      const data = await res.json();
      if (seq !== state.loadSeq) return; // stale request

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Unable to compute RRG rotation data');
      }

      state.frames = Array.isArray(data.frames) ? data.frames : [];
      state.transitions = Array.isArray(data.transitions) ? data.transitions : [];
      state.edgeStats = Array.isArray(data.edgeStats) ? data.edgeStats : [];
      state.sectorSignals = data.sectorSignals || {};
      state.meta = {
        ...(data.meta || {}),
        session_date: data.session_date || '',
        is_eod: data.is_eod !== undefined ? data.is_eod : true
      };
      state.hasLoadedOnce = true;

      // Keep global compatibility vars & cached real sector items synced for Screener + Stocks-mode Sector Heatmap
      if (state.mode === 'sectors' && state.frames.length > 0) {
        const lastSecFrame = state.frames[state.frames.length - 1];
        if (lastSecFrame && Array.isArray(lastSecFrame.items) && lastSecFrame.items.length > 0) {
          state.lastSectorItems = lastSecFrame.items.map((it) => ({ ...it }));
        }
        try {
          window.rrgHistoryFrames = state.frames;
          window.rrgCurrentFrame = state.frames.length - 1;
        } catch {
          // ignore if let-scoped
        }
      }

      // Reset zoom/pan on mode/cohort switch if requested
      if (opts.resetView) {
        state.zoom = 1.0;
        state.panX = 0;
        state.panY = 0;
        state.hiddenIds.clear();
      }

      // Select requested entity deterministically after load, or keep selectedId only if it still exists
      const latestFrame = state.frames[state.frames.length - 1];
      if (opts.selectId && latestFrame && latestFrame.items.some((i) => i.id === opts.selectId)) {
        state.selectedId = opts.selectId;
        switchInspectorTab('inspector');
      } else if (state.selectedId && (!latestFrame || !latestFrame.items.some((i) => i.id === state.selectedId))) {
        state.selectedId = null;
      }

      state.currentFrameIdx = Math.max(0, state.frames.length - 1);
      state.prevFrameIdx = state.currentFrameIdx;
      state.lastFrameChangeTime = 0;

      // Sync scrubber bounds
      const scrubber = document.getElementById('rrg-timeline-scrubber');
      if (scrubber) {
        scrubber.max = String(Math.max(0, state.frames.length - 1));
        scrubber.value = String(state.currentFrameIdx);
      }

      // Notice banners for skipped tickers or DB fallback
      const notices = [];
      if (state.meta.fallbackSource === 'DATABASE_SNAPSHOT') {
        notices.push('Live upstream benchmark feed was unavailable; displaying latest saved weekly snapshots.');
      }
      if (Array.isArray(state.meta.skippedTickers) && state.meta.skippedTickers.length > 0) {
        notices.push(`Skipped ${state.meta.skippedTickers.length} symbol(s) with insufficient history: ${state.meta.skippedTickers.slice(0, 6).join(', ')}${state.meta.skippedTickers.length > 6 ? '…' : ''}`);
      }
      if (notices.length > 0) {
        showNotice(notices.join(' · '), false);
      }

      computeScaleBounds();
      syncAllPanels();
      scheduleCanvasDraw();
    } catch (err) {
      if (seq !== state.loadSeq) return;
      showNotice(err?.message || 'Failed to load RRG data. Please retry.', true);
      syncAllPanels();
      scheduleCanvasDraw();
    } finally {
      if (seq === state.loadSeq) setLoading(false);
    }
  }

  function setLoading(isLoading, message) {
    state.isLoading = isLoading;
    const loader = document.getElementById('rrg-canvas-loader');
    const textEl = document.getElementById('rrg-loader-text');
    if (textEl && message) textEl.textContent = message;
    if (loader) loader.classList.toggle('hidden', !isLoading);
  }

  function showNotice(text, withRetry) {
    const banner = document.getElementById('rrg-notice-banner');
    const textEl = document.getElementById('rrg-notice-text');
    const retryBtn = document.getElementById('btn-rrg-notice-retry');
    if (!banner || !textEl) return;
    textEl.textContent = text;
    if (retryBtn) retryBtn.classList.toggle('hidden', !withRetry);
    banner.classList.remove('hidden');
  }

  function hideNotice() {
    document.getElementById('rrg-notice-banner')?.classList.add('hidden');
  }

  // --- Playback Controls ---
  function startPlayback() {
    if (state.isPlaying || state.frames.length < 2) return;
    if (state.currentFrameIdx >= state.frames.length - 1) {
      setFrameIndex(0, false);
    }
    state.isPlaying = true;
    document.getElementById('btn-rrg-play')?.classList.add('hidden');
    document.getElementById('btn-rrg-pause')?.classList.remove('hidden');

    const step = () => {
      if (!state.isPlaying) return;
      const next = state.currentFrameIdx + 1;
      if (next >= state.frames.length) {
        stopPlayback();
        return;
      }
      setFrameIndex(next, true);
      state.playTimer = setTimeout(step, getAnimIntervalMs());
    };
    state.playTimer = setTimeout(step, getAnimIntervalMs());
  }

  function stopPlayback() {
    state.isPlaying = false;
    if (state.playTimer) {
      clearTimeout(state.playTimer);
      state.playTimer = null;
    }
    document.getElementById('btn-rrg-play')?.classList.remove('hidden');
    document.getElementById('btn-rrg-pause')?.classList.add('hidden');
  }

  function setFrameIndex(nextIdx, animate = false) {
    if (!state.frames.length) return;
    const clamped = Math.max(0, Math.min(state.frames.length - 1, nextIdx));
    state.prevFrameIdx = animate ? state.currentFrameIdx : clamped;
    state.currentFrameIdx = clamped;
    state.lastFrameChangeTime = animate ? Date.now() : 0;

    const scrubber = document.getElementById('rrg-timeline-scrubber');
    if (scrubber) scrubber.value = String(clamped);

    syncAllPanels();
    scheduleCanvasDraw();
  }

  // --- High-DPI Unified Trail Canvas Renderer ---
  function scheduleCanvasDraw() {
    if (state.animLoopId) {
      cancelAnimationFrame(state.animLoopId);
      state.animLoopId = null;
    }

    const tick = () => {
      const viewRrg = document.getElementById('view-rrg');
      const isVisible = viewRrg && !viewRrg.classList.contains('hidden') && viewRrg.style.display !== 'none';
      if (!isVisible) {
        state.animLoopId = null;
        return;
      }

      drawCanvas();

      const interval = getAnimIntervalMs();
      const isInterpolating =
        state.prevFrameIdx !== state.currentFrameIdx &&
        state.lastFrameChangeTime > 0 &&
        Date.now() - state.lastFrameChangeTime < interval;

      if (isInterpolating) {
        state.animLoopId = requestAnimationFrame(tick);
      } else {
        state.animLoopId = null;
      }
    };
    state.animLoopId = requestAnimationFrame(tick);
  }

  function drawCanvas() {
    const canvas = document.getElementById('rrg-canvas');
    const emptyEl = document.getElementById('rrg-canvas-empty');
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = rect.width;
    const H = rect.height;
    const vp = getViewportMappers(W, H);
    const { padL, padT, plotW, plotH, rsMin, rsMax, moMin, moMax, toX, toY } = vp;

    const isLight = isLightTheme();
    const pal = getRrgPalette(isLight);

    // 1. Background
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    const cx = toX(100);
    const cy = toY(0);

    // Clip to plot area for quadrant washes, grids, trails, and nodes
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    // 2. Quadrant Washes
    const leftEdge = padL;
    const rightEdge = padL + plotW;
    const topEdge = padT;
    const bottomEdge = padT + plotH;

    // Leading (top-right)
    if (cx < rightEdge && cy > topEdge) {
      ctx.fillStyle = pal.washLeading;
      ctx.fillRect(Math.max(cx, leftEdge), topEdge, rightEdge - Math.max(cx, leftEdge), Math.min(cy, bottomEdge) - topEdge);
    }
    // Improving (top-left)
    if (cx > leftEdge && cy > topEdge) {
      ctx.fillStyle = pal.washImproving;
      ctx.fillRect(leftEdge, topEdge, Math.min(cx, rightEdge) - leftEdge, Math.min(cy, bottomEdge) - topEdge);
    }
    // Weakening (bottom-right)
    if (cx < rightEdge && cy < bottomEdge) {
      ctx.fillStyle = pal.washWeakening;
      ctx.fillRect(Math.max(cx, leftEdge), Math.max(cy, topEdge), rightEdge - Math.max(cx, leftEdge), bottomEdge - Math.max(cy, topEdge));
    }
    // Lagging (bottom-left)
    if (cx > leftEdge && cy < bottomEdge) {
      ctx.fillStyle = pal.washLagging;
      ctx.fillRect(leftEdge, Math.max(cy, topEdge), Math.min(cx, rightEdge) - leftEdge, bottomEdge - Math.max(cy, topEdge));
    }

    // 3. Fine Grid Lines (computed cleanly from scale)
    const xStep = computeNiceTickStep(rsMax - rsMin, 6);
    const yStep = computeNiceTickStep(moMax - moMin, 6);

    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);

    const firstX = Math.ceil(rsMin / xStep) * xStep;
    const xTicks = [];
    for (let v = firstX; v <= rsMax + 1e-6; v += xStep) {
      const px = toX(v);
      xTicks.push({ val: v, px });
      ctx.beginPath();
      ctx.moveTo(px, topEdge);
      ctx.lineTo(px, bottomEdge);
      ctx.stroke();
    }

    const firstY = Math.ceil(moMin / yStep) * yStep;
    const yTicks = [];
    for (let v = firstY; v <= moMax + 1e-6; v += yStep) {
      const py = toY(v);
      yTicks.push({ val: v, py });
      ctx.beginPath();
      ctx.moveTo(leftEdge, py);
      ctx.lineTo(rightEdge, py);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 4. Optional Concentric Distance Rings & Clockwise Guide Arcs
    if (state.showRings) {
      ctx.save();
      ctx.strokeStyle = pal.rings;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 5]);
      const ringFractions = [0.22, 0.44, 0.66];
      const maxR = Math.min(plotW, plotH) * 0.5;
      for (const frac of ringFractions) {
        ctx.beginPath();
        ctx.arc(cx, cy, maxR * frac, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // Subtle clockwise arc arrow hint in top-left Improving -> Leading transition zone
      const hintR = maxR * 0.44;
      ctx.strokeStyle = pal.arcHint;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, hintR, -Math.PI * 0.72, -Math.PI * 0.36);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Center Benchmark Axes (RS=100, Mom=0)
    ctx.strokeStyle = pal.centerAxes;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(leftEdge, cy);
    ctx.lineTo(rightEdge, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, topEdge);
    ctx.lineTo(cx, bottomEdge);
    ctx.stroke();

    // 6. Corner Quadrant Labels (clean, zero pulsing)
    const quadLabels = [
      { text: 'LEADING', x: rightEdge - 12, y: topEdge + 18, align: 'right', color: pal.qLeading },
      { text: 'IMPROVING', x: leftEdge + 12, y: topEdge + 18, align: 'left', color: pal.qImproving },
      { text: 'WEAKENING', x: rightEdge - 12, y: bottomEdge - 10, align: 'right', color: pal.qWeakening },
      { text: 'LAGGING', x: leftEdge + 12, y: bottomEdge - 10, align: 'left', color: pal.qLagging }
    ];
    ctx.font = '700 10px "JetBrains Mono", ui-monospace, monospace';
    for (const ql of quadLabels) {
      ctx.fillStyle = ql.color;
      ctx.textAlign = ql.align;
      ctx.fillText(ql.text, ql.x, ql.y);
    }

    // 7. Build Visible Items & Trails
    const frame = getCurrentFrame();
    const visibleItems = frame ? (frame.items || []).filter(itemPassesFilter) : [];

    if (emptyEl) {
      const showEmpty = !state.isLoading && state.hasLoadedOnce && visibleItems.length === 0;
      emptyEl.classList.toggle('hidden', !showEmpty);
      if (showEmpty) {
        const titleEl = document.getElementById('rrg-empty-title');
        const subEl = document.getElementById('rrg-empty-sub');
        if (state.frames.length === 0) {
          if (titleEl) titleEl.textContent = state.mode === 'stocks' && state.cohort === 'watchlist' ? 'Your watchlist has no symbols to plot' : 'No rotation data available';
          if (subEl) subEl.textContent = state.mode === 'stocks' ? 'Choose another cohort (Sector, EP Leaders, Bull Snort) or enter comma-separated NSE tickers.' : 'Click Refresh & Snap to recalculate live JdK rotation.';
        } else {
          if (titleEl) titleEl.textContent = `No entities match "${state.quadFilter === 'sweetspot' ? 'Sweet Spot' : state.quadFilter}"`;
          if (subEl) subEl.textContent = 'Reset quadrant filters or unhide trails in the Rotation Matrix below.';
        }
      }
    }

    // Interpolation factor
    const interval = getAnimIntervalMs();
    let easeT = 1.0;
    if (state.prevFrameIdx !== state.currentFrameIdx && state.lastFrameChangeTime > 0) {
      const p = Math.min(1, (Date.now() - state.lastFrameChangeTime) / interval);
      easeT = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    }

    const hasFocus = Boolean(state.hoveredId || state.selectedId);
    const renderedNodes = [];
    const labelsToPlace = [];

    // Sort so focused items draw on top
    const drawOrder = [...visibleItems].sort((a, b) => {
      const aFoc = a.id === state.selectedId || a.id === state.hoveredId ? 1 : 0;
      const bFoc = b.id === state.selectedId || b.id === state.hoveredId ? 1 : 0;
      return aFoc - bFoc;
    });

    const tailStart = Math.max(0, state.currentFrameIdx - (state.tailLength - 1));
    const rotOverlayOn =
      state.mode === 'sectors' &&
      window.rrgRotational &&
      typeof window.rrgRotational.isOverlayEnabled === 'function' &&
      window.rrgRotational.isOverlayEnabled();
    const rotTopMap =
      rotOverlayOn && typeof window.rrgRotational.getTopNMap === 'function'
        ? window.rrgRotational.getTopNMap()
        : null;

    for (const item of drawOrder) {
      const color = getItemColor(item.id);
      const isSelected = state.selectedId === item.id;
      const isHovered = state.hoveredId === item.id;
      const isFocused = isSelected || isHovered;
      const opacityMult = hasFocus ? (isFocused ? 1.0 : 0.14) : 0.9;

      const trail = [];
      for (let fIdx = tailStart; fIdx < state.currentFrameIdx; fIdx++) {
        const pt = state.frames[fIdx]?.items?.find((x) => x.id === item.id);
        if (pt) {
          trail.push({ x: toX(pt.jdk_rs), y: toY(pt.jdk_rs_momentum), label: state.frames[fIdx].label });
        }
      }

      let curX = toX(item.jdk_rs);
      let curY = toY(item.jdk_rs_momentum);
      if (easeT < 1.0 && state.frames[state.prevFrameIdx]) {
        const prevPt = state.frames[state.prevFrameIdx]?.items?.find((x) => x.id === item.id);
        if (prevPt) {
          const px = toX(prevPt.jdk_rs);
          const py = toY(prevPt.jdk_rs_momentum);
          curX = px + (curX - px) * easeT;
          curY = py + (curY - py) * easeT;
        }
      }
      trail.push({ x: curX, y: curY, label: frame.label });

      // Tapering trail segments
      for (let i = 1; i < trail.length; i++) {
        const segFrac = i / Math.max(1, trail.length - 1);
        const alpha = (0.15 + segFrac * 0.78) * opacityMult;
        ctx.beginPath();
        ctx.strokeStyle = hexWithAlpha(color, alpha);
        ctx.lineWidth = (isFocused ? 2.6 : 1.5) * (0.55 + segFrac * 0.55);
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();

        // Trail node dot
        if (isFocused || i === trail.length - 2) {
          ctx.beginPath();
          ctx.arc(trail[i - 1].x, trail[i - 1].y, isFocused ? 2.1 : 1.4, 0, Math.PI * 2);
          ctx.fillStyle = hexWithAlpha(color, alpha);
          ctx.fill();
        }
      }

      const cur = trail[trail.length - 1];
      const prev = trail.length > 1 ? trail[trail.length - 2] : null;
      const rotHit = rotTopMap ? rotTopMap.get(item.name) : null;
      const nodeR = isFocused ? 6.0 : rotHit ? 5.4 : item.isSweetSpot ? 5.0 : 4.2;

      // Top-N Rotational System Outer Halo Ring (solid gold for HOLD, dashed amber for CASH_SHIELD)
      if (rotHit && (!hasFocus || isFocused)) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cur.x, cur.y, nodeR + (isFocused ? 8.5 : 5.5), 0, Math.PI * 2);
        if (rotHit.signal === 'CASH_SHIELD') {
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
        } else {
          ctx.strokeStyle = 'rgba(234, 179, 8, 0.92)';
        }
        ctx.lineWidth = isFocused ? 2.0 : 1.65;
        ctx.stroke();
        ctx.restore();
      }

      // Sweet-Spot or Focused Outer Halo Ring (static crisp ring, never pulsing)
      if (isFocused || (item.isSweetSpot && !hasFocus)) {
        ctx.beginPath();
        ctx.arc(cur.x, cur.y, nodeR + (isFocused ? 5.5 : 3.5), 0, Math.PI * 2);
        ctx.strokeStyle = isFocused ? hexWithAlpha(color, 0.55) : 'rgba(16, 185, 129, 0.45)';
        ctx.lineWidth = isFocused ? 1.4 : 1.0;
        ctx.stroke();
      }

      // Fundamentals Quarter-Health Outer Ring (Sector Revenue Overlay)
      if (
        !item.isStock &&
        window.rrgSectorRevenue &&
        typeof window.rrgSectorRevenue.isOverlayEnabled === 'function' &&
        window.rrgSectorRevenue.isOverlayEnabled()
      ) {
        const revHit = window.rrgSectorRevenue.getSectorOverlayMap?.().get(item.name);
        if (revHit) {
          const revColor = window.rrgSectorRevenue.getHealthColor?.(revHit.health) || '#94a3b8';
          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([4, 3]);
          ctx.arc(cur.x, cur.y, nodeR + (isFocused ? 9.5 : 7.5), 0, Math.PI * 2);
          ctx.strokeStyle = hexWithAlpha(revColor, Math.max(0.45, opacityMult));
          ctx.lineWidth = 1.8;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Main head node
      ctx.beginPath();
      ctx.arc(cur.x, cur.y, nodeR, 0, Math.PI * 2);
      ctx.fillStyle = hexWithAlpha(color, opacityMult);
      ctx.fill();
      ctx.strokeStyle = hexWithAlpha('#ffffff', isFocused ? 0.95 : 0.65 * opacityMult);
      ctx.lineWidth = isFocused ? 1.8 : 1.1;
      ctx.stroke();

      // Directional arrowhead at trail tip
      if (prev && Math.hypot(cur.x - prev.x, cur.y - prev.y) > 2.5) {
        const angle = Math.atan2(cur.y - prev.y, cur.x - prev.x);
        const tipX = cur.x + Math.cos(angle) * (nodeR + 4.5);
        const tipY = cur.y + Math.sin(angle) * (nodeR + 4.5);
        const arrowLen = isFocused ? 6.5 : 5.0;
        const spread = Math.PI / 5.5;
        ctx.beginPath();
        ctx.fillStyle = hexWithAlpha(color, opacityMult);
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - Math.cos(angle - spread) * arrowLen, tipY - Math.sin(angle - spread) * arrowLen);
        ctx.lineTo(tipX - Math.cos(angle + spread) * arrowLen, tipY - Math.sin(angle + spread) * arrowLen);
        ctx.closePath();
        ctx.fill();
      }

      renderedNodes.push({ item, x: cur.x, y: cur.y, r: nodeR + 8, color });

      if (!hasFocus || isFocused) {
        ctx.font = isFocused
          ? '700 11px "Plus Jakarta Sans", system-ui, sans-serif'
          : '600 10px "Plus Jakarta Sans", system-ui, sans-serif';
        const sigSuffix = !item.isStock && (item.epCount + item.bullSnortCount > 0)
          ? ` (${item.epCount + item.bullSnortCount})`
          : item.isStock && item.badges?.length
          ? ` · ${item.badges[0]}`
          : '';
        const rotPrefix = rotHit ? `#${rotHit.rank} ` : '';
        const text = `${rotPrefix}${item.name}${sigSuffix}`;
        const tw = ctx.measureText(text).width;
        labelsToPlace.push({
          item,
          text,
          color,
          isFocused,
          anchorX: cur.x,
          anchorY: cur.y,
          w: tw + 12,
          h: isFocused ? 19 : 16,
          x: cur.x + nodeR + 7,
          y: cur.y - (isFocused ? 9.5 : 8)
        });
      }
    }

    state.renderedNodes = renderedNodes;

    // 8. Iterative Collision-Free Label Placement
    const placedBoxes = [];
    // Sort focused labels first so they get prime placement
    labelsToPlace.sort((a, b) => (b.isFocused ? 1 : 0) - (a.isFocused ? 1 : 0));

    for (const lbl of labelsToPlace) {
      const candidates = [
        { x: lbl.anchorX + 12, y: lbl.anchorY - lbl.h / 2 },
        { x: lbl.anchorX - lbl.w - 12, y: lbl.anchorY - lbl.h / 2 },
        { x: lbl.anchorX - lbl.w / 2, y: lbl.anchorY - lbl.h - 10 },
        { x: lbl.anchorX - lbl.w / 2, y: lbl.anchorY + 11 },
        { x: lbl.anchorX + 12, y: lbl.anchorY - lbl.h - 6 },
        { x: lbl.anchorX + 12, y: lbl.anchorY + 8 },
        { x: lbl.anchorX - lbl.w - 12, y: lbl.anchorY - lbl.h - 6 },
        { x: lbl.anchorX - lbl.w - 12, y: lbl.anchorY + 8 }
      ];

      let best = candidates[0];
      let minPenalty = Infinity;
      for (const c of candidates) {
        const bx = Math.max(leftEdge + 4, Math.min(rightEdge - lbl.w - 4, c.x));
        const by = Math.max(topEdge + 4, Math.min(bottomEdge - lbl.h - 4, c.y));
        let penalty = 0;
        for (const p of placedBoxes) {
          const ox = Math.max(0, Math.min(bx + lbl.w, p.x + p.w) - Math.max(bx, p.x));
          const oy = Math.max(0, Math.min(by + lbl.h, p.y + p.h) - Math.max(by, p.y));
          if (ox > 0 && oy > 0) penalty += ox * oy + 200;
        }
        // Slight penalty for sitting on top of another node dot
        for (const n of renderedNodes) {
          if (n.item.id === lbl.item.id) continue;
          if (n.x >= bx - 4 && n.x <= bx + lbl.w + 4 && n.y >= by - 4 && n.y <= by + lbl.h + 4) {
            penalty += 90;
          }
        }
        if (penalty < minPenalty) {
          minPenalty = penalty;
          best = { x: bx, y: by };
        }
      }

      placedBoxes.push({ x: best.x, y: best.y, w: lbl.w, h: lbl.h });

      // Subtle leader line if displaced
      const boxCx = best.x + lbl.w / 2;
      const boxCy = best.y + lbl.h / 2;
      if (Math.hypot(boxCx - lbl.anchorX, boxCy - lbl.anchorY) > lbl.w / 2 + 12) {
        ctx.beginPath();
        ctx.strokeStyle = hexWithAlpha(lbl.color, 0.35);
        ctx.lineWidth = 0.8;
        ctx.moveTo(lbl.anchorX, lbl.anchorY);
        ctx.lineTo(best.x + (boxCx > lbl.anchorX ? 0 : lbl.w), boxCy);
        ctx.stroke();
      }

      ctx.save();
      ctx.fillStyle = lbl.isFocused ? pal.pillBgFocused : pal.pillBg;
      ctx.strokeStyle = lbl.isFocused ? lbl.color : pal.pillBorder;
      ctx.lineWidth = lbl.isFocused ? 1.15 : 0.75;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(best.x, best.y, lbl.w, lbl.h, 4);
      else ctx.rect(best.x, best.y, lbl.w, lbl.h);
      ctx.fill();
      ctx.stroke();

      ctx.font = lbl.isFocused
        ? '700 11px "Plus Jakarta Sans", system-ui, sans-serif'
        : '600 10px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillStyle = lbl.isFocused ? pal.pillTextFocused : pal.pillText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl.text, best.x + 6, best.y + lbl.h / 2 + 0.5);
      ctx.restore();
    }

    // 9. Interactive Crosshair inside Plot Area
    if (
      state.mouseX !== null &&
      state.mouseY !== null &&
      state.mouseX >= leftEdge &&
      state.mouseX <= rightEdge &&
      state.mouseY >= topEdge &&
      state.mouseY <= bottomEdge
    ) {
      ctx.save();
      ctx.strokeStyle = pal.crosshair;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(state.mouseX, topEdge);
      ctx.lineTo(state.mouseX, bottomEdge);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(leftEdge, state.mouseY);
      ctx.lineTo(rightEdge, state.mouseY);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // End plot area clip

    // 10. Plot Frame Border & Numeric Axis Ticks (Outside Clip)
    ctx.strokeStyle = pal.plotBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, padT, plotW, plotH);

    ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = pal.tickText;

    // X-Axis Ticks
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const tk of xTicks) {
      if (tk.px < padL + 14 || tk.px > padL + plotW - 14) continue;
      ctx.fillStyle = Math.abs(tk.val - 100) < 0.001 ? pal.tickHighlight : pal.tickText;
      ctx.fillText(tk.val.toFixed(1), tk.px, padT + plotH + 6);
    }

    // Y-Axis Ticks
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tk of yTicks) {
      if (tk.py < padT + 8 || tk.py > padT + plotH - 8) continue;
      ctx.fillStyle = Math.abs(tk.val) < 0.001 ? pal.tickHighlight : pal.tickText;
      ctx.fillText((tk.val > 0 ? '+' : '') + tk.val.toFixed(1), padL - 8, tk.py);
    }

    // Live Crosshair Axis Pills
    if (
      state.mouseX !== null &&
      state.mouseY !== null &&
      state.mouseX >= padL &&
      state.mouseX <= padL + plotW &&
      state.mouseY >= padT &&
      state.mouseY <= padT + plotH
    ) {
      const mRs = vp.fromX(state.mouseX).toFixed(2);
      const mMom = vp.fromY(state.mouseY);
      const mMomStr = `${mMom >= 0 ? '+' : ''}${mMom.toFixed(2)}`;

      drawAxisReadoutPill(ctx, state.mouseX - 24, padT + plotH + 3, 48, 17, mRs);
      drawAxisReadoutPill(ctx, 4, state.mouseY - 8.5, padL - 7, 17, mMomStr);
    }

    // 11. Floating Hover Tooltip
    if (state.hoveredId && state.mouseX !== null && state.mouseY !== null) {
      const hoveredNode = renderedNodes.find((n) => n.item.id === state.hoveredId);
      if (hoveredNode) {
        drawFloatingTooltip(ctx, hoveredNode.item, hoveredNode.color, state.mouseX, state.mouseY, W, H);
      }
    }

    ctx.restore();
  }

  function computeNiceTickStep(span, targetTicks) {
    const raw = span / Math.max(2, targetTicks);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    if (norm <= 1.5) return 1 * mag;
    if (norm <= 3) return 2 * mag;
    if (norm <= 7) return 5 * mag;
    return 10 * mag;
  }

  function hexWithAlpha(hex, alpha) {
    const a = Math.max(0, Math.min(1, alpha));
    const h = hex.replace('#', '');
    if (h.length !== 6) return `rgba(148, 163, 184, ${a.toFixed(2)})`;
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
  }

  function isLightTheme() {
    return (
      document.body?.getAttribute('data-theme') === 'light' ||
      document.documentElement?.getAttribute('data-theme') === 'light' ||
      document.body?.getAttribute('data-astryx-theme') === 'daylight'
    );
  }

  function getRrgPalette(isLight) {
    if (isLight) {
      return {
        bg: '#ffffff',
        washLeading: 'rgba(16, 185, 129, 0.065)',
        washImproving: 'rgba(37, 99, 235, 0.055)',
        washWeakening: 'rgba(217, 119, 6, 0.06)',
        washLagging: 'rgba(220, 38, 38, 0.05)',
        grid: 'rgba(15, 23, 42, 0.085)',
        rings: 'rgba(15, 23, 42, 0.11)',
        arcHint: 'rgba(37, 99, 235, 0.28)',
        centerAxes: 'rgba(15, 23, 42, 0.28)',
        qLeading: 'rgba(5, 150, 105, 0.78)',
        qImproving: 'rgba(37, 99, 235, 0.78)',
        qWeakening: 'rgba(217, 119, 6, 0.80)',
        qLagging: 'rgba(220, 38, 38, 0.78)',
        pillBgFocused: '#ffffff',
        pillBg: 'rgba(255, 255, 255, 0.92)',
        pillBorder: 'rgba(15, 23, 42, 0.18)',
        pillTextFocused: '#020617',
        pillText: '#1e293b',
        crosshair: 'rgba(15, 23, 42, 0.30)',
        plotBorder: 'rgba(15, 23, 42, 0.16)',
        tickText: '#475569',
        tickHighlight: '#0f172a',
        axisPillBg: '#0f172a',
        axisPillBorder: 'rgba(37, 99, 235, 0.55)',
        axisPillText: '#ffffff',
        tipBg: 'rgba(255, 255, 255, 0.98)',
        tipTitle: '#0f172a',
        tipBody: '#334155',
        tipSig: '#b45309',
        quadMap: {
          Leading: '#059669',
          Improving: '#2563eb',
          Weakening: '#d97706',
          Lagging: '#dc2626'
        }
      };
    }
    function readCssColor(varName, fallback) {
      try {
        const el = document.body || document.documentElement;
        const v = getComputedStyle(el).getPropertyValue(varName).trim();
        return v || fallback;
      } catch (_) {
        return fallback;
      }
    }

    function toRgba(colorStr, alpha, fallback) {
      const a = Math.max(0, Math.min(1, alpha));
      if (!colorStr) return fallback;
      const hex = colorStr.match(/^#([0-9a-f]{6})$/i);
      if (hex) return hexWithAlpha(hex[1], a);
      const rgb = colorStr.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a.toFixed(2)})`;
      return fallback;
    }

    const bgHex = readCssColor('--surface-canvas', '#0b1f1c');
    const softHex = readCssColor('--surface-soft', '#081715');
    const cardHex = readCssColor('--surface-card', '#14352f');
    const textPri = readCssColor('--text-institutional-primary', '#e8efea');
    const textSec = readCssColor('--text-institutional-secondary', '#a7bdb2');
    const textMuted = readCssColor('--text-institutional-muted', '#738d81');
    const accent = readCssColor('--accent-primary', '#3ba08c');

    return {
      bg: bgHex,
      washLeading: 'rgba(16, 185, 129, 0.042)',
      washImproving: 'rgba(59, 130, 246, 0.042)',
      washWeakening: 'rgba(245, 158, 11, 0.038)',
      washLagging: 'rgba(239, 68, 68, 0.038)',
      grid: toRgba(textSec, 0.075, 'rgba(255, 255, 255, 0.04)'),
      rings: toRgba(textSec, 0.11, 'rgba(148, 163, 184, 0.08)'),
      arcHint: toRgba(accent, 0.18, 'rgba(59, 130, 246, 0.16)'),
      centerAxes: toRgba(textPri, 0.22, 'rgba(255, 255, 255, 0.16)'),
      qLeading: 'rgba(52, 211, 153, 0.62)',
      qImproving: 'rgba(96, 165, 250, 0.62)',
      qWeakening: 'rgba(251, 191, 36, 0.62)',
      qLagging: 'rgba(248, 113, 113, 0.62)',
      pillBgFocused: toRgba(softHex, 0.96, 'rgba(8, 23, 21, 0.96)'),
      pillBg: toRgba(bgHex, 0.86, 'rgba(11, 31, 28, 0.86)'),
      pillBorder: toRgba(textSec, 0.24, 'rgba(255, 255, 255, 0.12)'),
      pillTextFocused: textPri,
      pillText: toRgba(textPri, 0.92, 'rgba(241, 245, 249, 0.9)'),
      crosshair: toRgba(textSec, 0.30, 'rgba(148, 163, 184, 0.25)'),
      plotBorder: toRgba(textSec, 0.14, 'rgba(255, 255, 255, 0.08)'),
      tickText: textMuted,
      tickHighlight: textSec,
      axisPillBg: cardHex,
      axisPillBorder: toRgba(accent, 0.55, 'rgba(96, 165, 250, 0.45)'),
      axisPillText: textPri,
      tipBg: toRgba(softHex, 0.96, 'rgba(8, 23, 21, 0.96)'),
      tipTitle: textPri,
      tipBody: textSec,
      tipSig: '#fcd34d',
      quadMap: QUAD_COLORS
    };
  }

  function drawAxisReadoutPill(ctx, x, y, w, h, text) {
    const pal = getRrgPalette(isLightTheme());
    ctx.save();
    ctx.fillStyle = pal.axisPillBg;
    ctx.strokeStyle = pal.axisPillBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, 3);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = pal.axisPillText;
    ctx.font = '600 9.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
    ctx.restore();
  }

  function drawFloatingTooltip(ctx, item, color, mx, my, W, H) {
    const pal = getRrgPalette(isLightTheme());
    ctx.save();
    const lines = [
      { text: `${item.name}${item.isStock && item.sector ? ` · ${item.sector}` : ''}`, bold: true, color: pal.tipTitle },
      { text: `RS-Ratio: ${item.jdk_rs.toFixed(2)}   RS-Mom: ${formatSigned(item.jdk_rs_momentum, 2)}`, color: pal.tipBody },
      { text: `Vel: ${item.velocity.toFixed(2)}   Acc: ${formatSigned(item.acceleration, 2)}   Hdg: ${item.heading}° ${item.headingArrow}`, color: pal.tipBody },
      { text: `${item.quadrant} (${item.weeksInQuadrant} ${state.timeframe === 'weekly' ? 'wk' : 'd'})${item.isSweetSpot ? ' · SWEET SPOT' : ''}`, bold: true, color: pal.quadMap[item.quadrant] || '#64748b' }
    ];
    if (!item.isStock && (item.epCount || item.bullSnortCount || item.screenerCount)) {
      lines.push({ text: `Signals: EP ${item.epCount} · Bull Snort ${item.bullSnortCount} · Screener ${item.screenerCount}`, color: pal.tipSig });
    } else if (item.isStock && item.badges?.length) {
      lines.push({ text: `Active Signals: ${item.badges.join(' · ')}${item.close ? ` · ₹${item.close}` : ''}`, color: pal.tipSig });
    }
    if (!item.isStock && window.rrgRotational && typeof window.rrgRotational.getTopNMap === 'function') {
      const rh = window.rrgRotational.getTopNMap().get(item.name);
      if (rh) {
        const tag = rh.signal === 'HOLD' ? `HOLD (${rh.allocationPct}%)` : 'CASH SHIELD';
        lines.push({ text: `Rotational Rank #${rh.rank} · ${tag} · Score ${rh.activeScore >= 0 ? '+' : ''}${rh.activeScore}%`, bold: true, color: '#eab308' });
      }
    }
    if (!item.isStock && window.rrgSectorRevenue && typeof window.rrgSectorRevenue.getSectorOverlayMap === 'function') {
      const revHit = window.rrgSectorRevenue.getSectorOverlayMap().get(item.name);
      if (revHit) {
        const revCol = window.rrgSectorRevenue.getHealthColor?.(revHit.health) || pal.tipBody;
        const sTxt = revHit.salesMedianYoy !== null ? `${revHit.salesMedianYoy >= 0 ? '+' : ''}${revHit.salesMedianYoy}%` : 'n/a';
        const pTxt = revHit.profitMedianYoy !== null ? `${revHit.profitMedianYoy >= 0 ? '+' : ''}${revHit.profitMedianYoy}%` : 'n/a';
        lines.push({
          text: `${revHit.health} Qtr · Sales ${sTxt} · Profit ${pTxt} · ${Math.round(revHit.profitUpPct || 0)}% up`,
          bold: window.rrgSectorRevenue.isOverlayEnabled?.() || false,
          color: revCol
        });
      }
    }

    ctx.font = '11px "JetBrains Mono", ui-monospace, monospace';
    let maxW = 0;
    for (const l of lines) {
      maxW = Math.max(maxW, ctx.measureText(l.text).width);
    }
    const tw = maxW + 22;
    const th = lines.length * 16 + 14;
    let tx = mx + 14;
    let ty = my + 14;
    if (tx + tw > W - 8) tx = mx - tw - 14;
    if (ty + th > H - 8) ty = my - th - 14;

    ctx.fillStyle = pal.tipBg;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(tx, ty, tw, th, 7);
    else ctx.rect(tx, ty, tw, th);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach((l, idx) => {
      ctx.font = l.bold ? '700 11px "JetBrains Mono", ui-monospace, monospace' : '500 10.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, tx + 10, ty + 8 + idx * 16);
    });
    ctx.restore();
  }

  // --- DOM Synchronization Across All Panels ---
  function syncAllPanels() {
    syncHeaderAndContext();
    syncKpiStrip();
    syncInspectorPanel();
    syncSweetSpotsTab();
    syncStocksTab();
    syncRotationMatrix();
    syncTransitionsTab();
    syncHistoricalEdgeTab();
    renderSectorHeatmap();
    if (window.rrgRotational && typeof window.rrgRotational.refreshConfluence === 'function') {
      window.rrgRotational.refreshConfluence();
    }

    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try {
        window.lucide.createIcons();
      } catch {
        // ignore
      }
    }
  }

  function syncHeaderAndContext() {
    const frame = getCurrentFrame();
    const badge = document.getElementById('rrg-session-badge');
    const weekLabel = document.getElementById('rrg-week-label');
    const ctxLabel = document.getElementById('rrg-canvas-context-label');
    const axisCap = document.getElementById('rrg-axis-caption');
    const clearFocusBtn = document.getElementById('btn-rrg-clear-focus');

    const benchLabel = state.meta.benchmarkLabel || 'Nifty 50';
    const tfLabel = state.timeframe === 'weekly' ? 'Weekly' : 'Daily';
    const isLive = state.meta.is_eod === false;

    if (badge) {
      badge.className = `rrg-term-status-tag ${isLive ? 'is-live' : 'is-eod'}`;
      const dateBit = state.meta.session_date ? ` · ${state.meta.session_date}` : '';
      badge.textContent = `${isLive ? 'LIVE' : 'EOD'}${dateBit} · ${tfLabel} vs ${benchLabel}`;
    }

    if (weekLabel) {
      weekLabel.textContent = frame ? frame.label : '--';
    }

    if (ctxLabel) {
      const count = frame ? (frame.items || []).filter(itemPassesFilter).length : 0;
      const total = frame ? (frame.items || []).length : 0;
      const cohortDesc =
        state.mode === 'sectors'
          ? `${count}/${total} NSE Sectors`
          : state.cohort === 'sector'
          ? `${count}/${total} Stocks in ${state.cohortSector}`
          : state.cohort === 'watchlist'
          ? `${count}/${total} Watchlist Stocks`
          : state.cohort === 'ep'
          ? `${count}/${total} EP Leaders`
          : state.cohort === 'bullsnort'
          ? `${count}/${total} Bull Snort Leaders`
          : `${count}/${total} Custom Tickers`;
      ctxLabel.textContent = `${cohortDesc} · ${tfLabel} JdK vs ${benchLabel}`;
    }

    if (axisCap) {
      axisCap.innerHTML = `
        <span><strong>X-Axis:</strong> JdK RS-Ratio vs ${escapeHtml(benchLabel)} (100 Center)</span>
        <span class="rrg-footer-sep">·</span>
        <span><strong>Y-Axis:</strong> JdK RS-Momentum (${tfLabel}, 0 Center)</span>
        <span class="rrg-footer-sep">·</span>
        <span class="rrg-footer-hint">Scroll to zoom · Drag to pan · Click node to inspect</span>
      `;
    }

    if (clearFocusBtn) {
      clearFocusBtn.classList.toggle('hidden', !state.selectedId);
    }

    // Enable "Parent Sector Index" benchmark option only in Stocks + Sector cohort mode
    const parentOpt = document.getElementById('rrg-opt-parent-sector');
    const benchSel = document.getElementById('rrg-benchmark-select');
    if (parentOpt) {
      const canUseParent = state.mode === 'stocks' && state.cohort === 'sector';
      parentOpt.disabled = !canUseParent;
      parentOpt.textContent = canUseParent ? `Parent Sector (${state.cohortSector})` : 'Parent Sector Index (Stocks · Sector only)';
      if (!canUseParent && state.benchmark === 'parent_sector') {
        state.benchmark = 'nifty_50';
        if (benchSel) benchSel.value = 'nifty_50';
      }
    }
  }

  function syncKpiStrip() {
    const frame = getCurrentFrame();
    const items = frame?.items || [];

    const leading = items.filter((i) => i.quadrant === 'Leading');
    const improving = items.filter((i) => i.quadrant === 'Improving');
    const weakening = items.filter((i) => i.quadrant === 'Weakening');
    const lagging = items.filter((i) => i.quadrant === 'Lagging');
    const sweetSpots = items.filter((i) => i.isSweetSpot).sort((a, b) => b.velocity - a.velocity);

    const bullCount = leading.length + improving.length;
    const total = Math.max(1, items.length);
    const bullRatio = bullCount / total;

    let regimeText = 'Selective Rotation';
    let regimeClass = 'rrg-kpi-amber';
    if (items.length === 0) {
      regimeText = '--';
      regimeClass = '';
    } else if (leading.length >= total * 0.45 && bullRatio >= 0.6) {
      regimeText = 'Risk-On Leadership';
      regimeClass = 'rrg-kpi-emerald';
    } else if (bullRatio >= 0.55) {
      regimeText = 'Broadening Recovery';
      regimeClass = 'rrg-kpi-blue';
    } else if (lagging.length >= total * 0.45) {
      regimeText = 'Defensive / Risk-Off';
      regimeClass = 'rrg-kpi-red';
    }

    const elRegime = document.getElementById('rrg-kpi-regime');
    const elRegimeSub = document.getElementById('rrg-kpi-regime-sub');
    if (elRegime) {
      elRegime.textContent = regimeText;
      elRegime.title = regimeText;
      elRegime.className = `rrg-kpi-value ${regimeClass}`;
    }
    if (elRegimeSub) {
      elRegimeSub.textContent = `${leading.length} Lead · ${improving.length} Imp · ${weakening.length} Weak · ${lagging.length} Lag`;
    }

    const elSweet = document.getElementById('rrg-kpi-sweetspots');
    const elSweetSub = document.getElementById('rrg-kpi-sweetspots-sub');
    if (elSweet) elSweet.textContent = String(sweetSpots.length);
    if (elSweetSub) {
      elSweetSub.textContent = sweetSpots.length
        ? sweetSpots.slice(0, 2).map((s) => s.name).join(', ')
        : 'No clockwise 0°–95° breakouts';
    }

    const fastest = [...items].sort((a, b) => b.velocity - a.velocity)[0];
    const elFast = document.getElementById('rrg-kpi-fastest');
    const elFastSub = document.getElementById('rrg-kpi-fastest-sub');
    if (elFast) elFast.textContent = fastest ? fastest.name : '--';
    if (elFastSub) {
      elFastSub.textContent = fastest
        ? `Vel ${fastest.velocity.toFixed(2)} · Acc ${formatSigned(fastest.acceleration, 2)} · ${fastest.heading}° ${fastest.headingArrow}`
        : 'No velocity data';
    }

    const upToTrans = state.transitions.filter((t) => t.frameIdx <= state.currentFrameIdx);
    const freshTrans = state.transitions.filter((t) => t.frameIdx === state.currentFrameIdx);
    const bullFresh = freshTrans.filter(
      (t) => t.signalType === 'BREAKOUT' || t.signalType === 'RECOVERY' || t.signalType === 'DIRECT_SURGE'
    );
    const bearFresh = freshTrans.length - bullFresh.length;
    const elCross = document.getElementById('rrg-kpi-crossings');
    const elCrossSub = document.getElementById('rrg-kpi-crossings-sub');
    if (elCross) elCross.textContent = String(freshTrans.length);
    if (elCrossSub) {
      const barWord = state.timeframe === 'weekly' ? 'this wk' : 'today';
      elCrossSub.textContent = freshTrans.length
        ? `${bullFresh.length} Bullish · ${bearFresh} Cool/Bear · ${upToTrans.length} in window`
        : `None ${barWord} · ${upToTrans.length} in window`;
      elCrossSub.title = `${freshTrans.length} fresh crossings (${bullFresh.length} Bullish, ${bearFresh} Cooling/Bear) on active bar · ${upToTrans.length} total crossings in window`;
    }

    const bullItems = [...leading, ...improving];
    const epTotal = bullItems.reduce((acc, i) => acc + (i.epCount || 0), 0);
    const bsTotal = bullItems.reduce((acc, i) => acc + (i.bullSnortCount || 0), 0);
    const elConv = document.getElementById('rrg-kpi-convergence');
    const elConvSub = document.getElementById('rrg-kpi-convergence-sub');
    if (elConv) elConv.textContent = String(epTotal + bsTotal);
    if (elConvSub) {
      elConvSub.textContent = `${epTotal} EP · ${bsTotal} Bull Snort in Lead/Imp`;
    }
  }

  function renderHeadingCompassSvg(heading, color) {
    // Mathematical heading: 0 deg = East (+X), 90 deg = North (+Y in RRG)
    // SVG angles increase clockwise from East, so negate heading for screen Y-down
    const rad = (-heading * Math.PI) / 180;
    const cx = 40;
    const cy = 40;
    const r = 24;
    const x2 = cx + Math.cos(rad) * r;
    const y2 = cy + Math.sin(rad) * r;
    const headLen = 7;
    const spread = Math.PI / 5.5;
    const ax1 = x2 - Math.cos(rad - spread) * headLen;
    const ay1 = y2 - Math.sin(rad - spread) * headLen;
    const ax2 = x2 - Math.cos(rad + spread) * headLen;
    const ay2 = y2 - Math.sin(rad + spread) * headLen;

    const isLight = isLightTheme();
    const ringStroke = isLight ? 'rgba(15, 23, 42, 0.16)' : 'var(--border-hairline, rgba(255,255,255,0.12))';
    const lblFill = isLight ? '#475569' : 'var(--text-institutional-muted, #738d81)';
    const centerDot = isLight ? '#0f172a' : 'var(--text-institutional-primary, #e8efea)';

    return `
      <svg viewBox="0 0 80 80" width="76" height="76" aria-hidden="true">
        <circle cx="40" cy="40" r="32" fill="none" stroke="${ringStroke}" stroke-width="1" />
        <line x1="8" y1="40" x2="72" y2="40" stroke="${ringStroke}" stroke-width="1" />
        <line x1="40" y1="8" x2="40" y2="72" stroke="${ringStroke}" stroke-width="1" />
        <text x="40" y="13" text-anchor="middle" fill="${lblFill}" font-size="7" font-family="JetBrains Mono, monospace">N</text>
        <text x="69" y="42.5" text-anchor="middle" fill="${lblFill}" font-size="7" font-family="JetBrains Mono, monospace">E</text>
        <text x="40" y="73" text-anchor="middle" fill="${lblFill}" font-size="7" font-family="JetBrains Mono, monospace">S</text>
        <text x="11" y="42.5" text-anchor="middle" fill="${lblFill}" font-size="7" font-family="JetBrains Mono, monospace">W</text>
        <line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2.2" stroke-linecap="round" />
        <polygon points="${x2.toFixed(1)},${y2.toFixed(1)} ${ax1.toFixed(1)},${ay1.toFixed(1)} ${ax2.toFixed(1)},${ay2.toFixed(1)}" fill="${color}" />
        <circle cx="40" cy="40" r="2.5" fill="${centerDot}" />
      </svg>
    `;
  }

  function syncInspectorPanel() {
    const emptyEl = document.getElementById('rrg-inspector-empty');
    const contentEl = document.getElementById('rrg-inspector-content');
    if (!emptyEl || !contentEl) return;

    const frame = getCurrentFrame();
    const item = state.selectedId && frame ? frame.items.find((i) => i.id === state.selectedId) : null;

    if (!item) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const color = getItemColor(item.id);
    const dotEl = document.getElementById('rrg-det-color-dot');
    if (dotEl) dotEl.style.backgroundColor = color;

    const nameEl = document.getElementById('rrg-det-name');
    if (nameEl) nameEl.textContent = item.name;

    const subEl = document.getElementById('rrg-det-submeta');
    if (subEl) {
      subEl.textContent = item.isStock
        ? `${item.sector}${item.close ? ` · ₹${item.close.toFixed(2)}` : ''}`
        : `NSE Sector Index · vs ${state.meta.benchmarkLabel || 'Nifty 50'}`;
    }

    const quadEl = document.getElementById('rrg-det-quad');
    if (quadEl) {
      quadEl.textContent = item.quadrant;
      quadEl.className = `rrg-quad-pill ${quadPillClass(item.quadrant)}`;
    }

    const compassEl = document.getElementById('rrg-det-compass');
    if (compassEl) compassEl.innerHTML = renderHeadingCompassSvg(item.heading, color);

    const setVal = (id, val, colorHex) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = val;
      if (colorHex) el.style.color = colorHex;
      else el.style.color = '';
    };

    setVal('rrg-det-rs', item.jdk_rs.toFixed(2), item.jdk_rs >= 100 ? '#34d399' : '#f87171');
    setVal('rrg-det-mom', formatSigned(item.jdk_rs_momentum, 2), item.jdk_rs_momentum >= 0 ? '#34d399' : '#f87171');
    setVal('rrg-det-velocity', item.velocity.toFixed(2));
    setVal('rrg-det-accel', formatSigned(item.acceleration, 2), item.acceleration >= 0 ? '#34d399' : '#f87171');
    setVal('rrg-det-heading', `${item.heading}° ${item.headingArrow}`);
    setVal('rrg-det-tenure', `${item.weeksInQuadrant} ${state.timeframe === 'weekly' ? 'wks' : 'bars'}`);
    setVal('rrg-det-score', `${item.score}/99`);

    // Convergence Strip
    const convGrid = document.getElementById('rrg-det-conv-grid');
    if (convGrid) {
      if (!item.isStock) {
        const sig = state.sectorSignals[item.sector] || {};
        const adv = sig.breadthAdv ?? item.breadthAdv ?? 0;
        const dec = sig.breadthDec ?? item.breadthDec ?? 0;
        convGrid.innerHTML = `
          <div class="rrg-conv-cell"><div class="rrg-conv-num" style="color:#d8b4fe">${item.epCount || 0}</div><div class="rrg-conv-lbl">EP</div></div>
          <div class="rrg-conv-cell"><div class="rrg-conv-num" style="color:#fcd34d">${item.bullSnortCount || 0}</div><div class="rrg-conv-lbl">Bull Snort</div></div>
          <div class="rrg-conv-cell"><div class="rrg-conv-num" style="color:#6ee7b7">${item.screenerCount || 0}</div><div class="rrg-conv-lbl">Screener</div></div>
          <div class="rrg-conv-cell"><div class="rrg-conv-num"><span style="color:#34d399">${adv}</span>/<span style="color:#f87171">${dec}</span></div><div class="rrg-conv-lbl">A/D</div></div>
        `;
      } else {
        const badgeText = item.badges?.length ? item.badges.join('·') : 'None';
        convGrid.innerHTML = `
          <div class="rrg-conv-cell"><div class="rrg-conv-num">${item.close ? `₹${Math.round(item.close)}` : '--'}</div><div class="rrg-conv-lbl">Close</div></div>
          <div class="rrg-conv-cell"><div class="rrg-conv-num" style="color:${(item.ret4 ?? 0) >= 0 ? '#34d399' : '#f87171'}">${formatSigned(item.ret4, 1, '%')}</div><div class="rrg-conv-lbl">4-Bar</div></div>
          <div class="rrg-conv-cell"><div class="rrg-conv-num" style="color:${(item.alpha4 ?? 0) >= 0 ? '#34d399' : '#f87171'}">${formatSigned(item.alpha4, 1, '%')}</div><div class="rrg-conv-lbl">Alpha</div></div>
          <div class="rrg-conv-cell"><div class="rrg-conv-num" style="color:#fcd34d">${escapeHtml(badgeText)}</div><div class="rrg-conv-lbl">Signals</div></div>
        `;
      }
    }

    // Trajectory narrative
    const trajEl = document.getElementById('rrg-det-traj-desc');
    if (trajEl) {
      let note = '';
      if (item.isSweetSpot) {
        note = `Sweet-spot clockwise setup in ${item.quadrant} (${item.heading}° ${item.headingArrow}) with ${item.velocity.toFixed(2)} velocity. High-priority rotation candidate.`;
      } else if (item.quadrant === 'Leading') {
        note = item.heading >= 0 && item.heading <= 90
          ? `Sustained Northeast leadership (${item.heading}°). Outperforming ${state.meta.benchmarkLabel || 'benchmark'} with active momentum.`
          : `Inside Leading quadrant for ${item.weeksInQuadrant} ${state.timeframe === 'weekly' ? 'weeks' : 'bars'}, heading ${item.heading}° ${item.headingArrow}—monitor for cooling toward Weakening.`;
      } else if (item.quadrant === 'Improving') {
        note = `Recovering relative momentum (${formatSigned(item.jdk_rs_momentum, 2)}) while RS-Ratio builds toward 100. Prepare stock watchlists.`;
      } else if (item.quadrant === 'Weakening') {
        note = `RS-Ratio remains above 100 but momentum has rolled negative (${formatSigned(item.jdk_rs_momentum, 2)}). Tighten trailing stops.`;
      } else {
        note = `Lagging benchmark on both ratio (${item.jdk_rs.toFixed(2)}) and momentum (${formatSigned(item.jdk_rs_momentum, 2)}). Wait for momentum turn above 0.`;
      }
      trajEl.textContent = note;
    }

    // Recent trajectory history (last 5 bars up to currentFrameIdx)
    const tlEl = document.getElementById('rrg-det-timeline');
    if (tlEl) {
      const steps = [];
      for (let i = Math.max(0, state.currentFrameIdx - 4); i <= state.currentFrameIdx; i++) {
        const f = state.frames[i];
        const pt = f?.items?.find((x) => x.id === item.id);
        if (pt) steps.push({ label: f.label, quad: pt.quadrant, rs: pt.jdk_rs, mom: pt.jdk_rs_momentum, isCurrent: i === state.currentFrameIdx });
      }
      tlEl.innerHTML = steps
        .reverse()
        .map(
          (st) => `
          <div class="rrg-det-tl-row">
            <span style="color:${st.isCurrent ? '#f8fafc' : '#94a3b8'}">${escapeHtml(st.label)}${st.isCurrent ? ' *' : ''}</span>
            <span style="color:#94a3b8">${st.rs.toFixed(1)} / ${formatSigned(st.mom, 1)}</span>
            <span style="color:${QUAD_COLORS[st.quad] || '#94a3b8'}; font-weight:700">${st.quad}</span>
          </div>
        `
        )
        .join('');
    }

    // Contextual Actions
    const actionsEl = document.getElementById('rrg-det-actions');
    if (actionsEl) {
      if (!item.isStock) {
        actionsEl.innerHTML = `
          <button type="button" class="rrg-btn-accent" data-rrg-act="theme-brief" data-val="${escapeHtml(item.sector)}">Theme Brief</button>
          <button type="button" class="rrg-btn-secondary" data-rrg-act="drill-sector" data-val="${escapeHtml(item.sector)}">Plot Sector Stocks</button>
          <button type="button" class="rrg-btn-secondary" data-rrg-act="open-screener" data-val="${escapeHtml(item.sector)}">In Screener</button>
        `;
      } else {
        actionsEl.innerHTML = `
          <button type="button" class="rrg-btn-accent" data-rrg-act="inspect-drawer" data-val="${escapeHtml(item.id)}">Inspect</button>
          <button type="button" class="rrg-btn-secondary" data-rrg-act="trade-drawer" data-val="${escapeHtml(item.id)}">Trade Plan</button>
          <button type="button" class="rrg-btn-secondary" data-rrg-act="open-chart" data-val="${escapeHtml(item.id)}">Chart</button>
          <button type="button" class="rrg-btn-secondary" data-rrg-act="add-wl" data-val="${escapeHtml(item.id)}">+ Watchlist</button>
        `;
      }
    }
  }

  function syncSweetSpotsTab() {
    const frame = getCurrentFrame();
    const items = frame?.items || [];
    const sweet = items
      .filter((i) => i.isSweetSpot)
      .sort((a, b) => b.velocity - a.velocity || b.score - a.score);

    const badge = document.getElementById('rrg-tab-count-sweet');
    if (badge) badge.textContent = String(sweet.length);

    const listEl = document.getElementById('rrg-insp-sweet-list');
    if (!listEl) return;

    if (sweet.length === 0) {
      listEl.innerHTML = `<div class="rrg-table-empty" style="font-size:0.76rem">No entities currently qualify for clockwise Sweet-Spot criteria in this frame.</div>`;
      return;
    }

    listEl.innerHTML = sweet
      .map(
        (it) => `
        <div class="rrg-insp-item-row" data-rrg-focus="${escapeHtml(it.id)}">
          <div class="rrg-insp-item-main">
            <div class="rrg-insp-item-title">
              <span class="rrg-qdot" style="background:${getItemColor(it.id)}; margin:0"></span>
              <span>${escapeHtml(it.name)}</span>
              <span class="rrg-quad-pill ${quadPillClass(it.quadrant)}">${it.quadrant}</span>
            </div>
            <div class="rrg-insp-item-sub">RS ${it.jdk_rs.toFixed(2)} · Mom ${formatSigned(it.jdk_rs_momentum, 2)} · Vel ${it.velocity.toFixed(2)} · ${it.heading}° ${it.headingArrow}</div>
          </div>
          ${
            !it.isStock && it.epCount + it.bullSnortCount > 0
              ? `<span class="rrg-sig-tag rrg-sig-ep">${it.epCount + it.bullSnortCount} sig</span>`
              : `<span class="rrg-mono-readout">${it.score}</span>`
          }
        </div>
      `
      )
      .join('');
  }

  function syncStocksTab() {
    const introEl = document.getElementById('rrg-insp-stocks-intro');
    const listEl = document.getElementById('rrg-insp-stocks-list');
    const countBadge = document.getElementById('rrg-tab-count-stocks');
    if (!listEl) return;

    if (state.mode === 'stocks') {
      const frame = getCurrentFrame();
      const allItems = [...(frame?.items || [])];
      const items = allItems.filter(itemMatchesQuadFilter).sort((a, b) => b.score - a.score);
      if (countBadge) countBadge.textContent = String(items.length);
      const filterLabel = state.quadFilter === 'all' ? '' : ` · ${state.quadFilter === 'sweetspot' ? 'Sweet Spot' : state.quadFilter}`;
      if (introEl) introEl.textContent = `Active stocks in current RRG cohort (${items.length}/${allItems.length}${filterLabel}). Click to focus trail.`;

      if (!items.length) {
        listEl.innerHTML = `<div class="rrg-table-empty" style="font-size:0.76rem">No cohort stocks match the active filter.</div>`;
        return;
      }

      listEl.innerHTML = items
        .map(
          (it) => `
          <div class="rrg-insp-item-row" data-rrg-focus="${escapeHtml(it.id)}">
            <div class="rrg-insp-item-main">
              <div class="rrg-insp-item-title">
                <span class="rrg-qdot" style="background:${getItemColor(it.id)}; margin:0"></span>
                <span>${escapeHtml(it.id)}</span>
                ${(it.badges || []).map((b) => `<span class="rrg-sig-tag rrg-sig-${b.toLowerCase()}">${b}</span>`).join('')}
              </div>
              <div class="rrg-insp-item-sub">${it.quadrant} · RS ${it.jdk_rs.toFixed(1)} · 4-Bar ${formatSigned(it.ret4, 1, '%')}</div>
            </div>
            <button type="button" class="rrg-row-act-btn" data-rrg-act="inspect-drawer" data-val="${escapeHtml(it.id)}">Inspect</button>
          </div>
        `
        )
        .join('');
      return;
    }

    // Sector mode: show selected sector's top stocks (or top leading sector if none selected)
    const frame = getCurrentFrame();
    let targetSector = state.selectedId;
    if (!targetSector && frame?.items?.length) {
      const best = [...frame.items].sort((a, b) => b.score - a.score)[0];
      targetSector = best?.sector || 'Financial Services';
    }
    const secSummary = state.sectorSignals[targetSector];
    const stocks = secSummary?.topStocks || [];

    if (countBadge) countBadge.textContent = String(stocks.length);
    if (introEl) {
      introEl.innerHTML = `Top constituents &amp; EP/Bull Snort signals in <strong>${escapeHtml(targetSector || 'Sector')}</strong>. <button type="button" class="rrg-btn-ghost" style="margin-left:6px;padding:1px 6px" data-rrg-act="drill-sector" data-val="${escapeHtml(targetSector || '')}">Plot in RRG</button>`;
    }

    if (!stocks.length) {
      listEl.innerHTML = `<div class="rrg-table-empty" style="font-size:0.76rem">Select a sector to view constituent signals.</div>`;
      return;
    }

    listEl.innerHTML = stocks
      .map(
        (st) => `
        <div class="rrg-insp-item-row" data-rrg-act="inspect-drawer" data-val="${escapeHtml(st.ticker)}">
          <div class="rrg-insp-item-main">
            <div class="rrg-insp-item-title">
              <span>${escapeHtml(st.ticker)}</span>
              ${(st.badges || []).map((b) => `<span class="rrg-sig-tag rrg-sig-${b.toLowerCase()}">${b}</span>`).join('')}
            </div>
            <div class="rrg-insp-item-sub">
              ${st.close ? `₹${Number(st.close).toFixed(1)}` : '--'} · 1W ${formatSigned(st.perf_w, 1, '%')} · 1M ${formatSigned(st.perf_m, 1, '%')}
            </div>
          </div>
          <div class="rrg-row-actions">
            <button type="button" class="rrg-row-act-btn" data-rrg-act="inspect-drawer" data-val="${escapeHtml(st.ticker)}">Inspect</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  function getFilteredSortedMatrixItems() {
    const frame = getCurrentFrame();
    let items = [...(frame?.items || [])].filter(itemMatchesQuadFilter);
    const q = state.matrixSearch.trim().toLowerCase();
    if (q) {
      items = items.filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          it.sector.toLowerCase().includes(q) ||
          it.quadrant.toLowerCase().includes(q)
      );
    }

    const { col, dir } = state.matrixSort;
    const quadRank = { Leading: 4, Improving: 3, Weakening: 2, Lagging: 1 };
    items.sort((a, b) => {
      let va, vb;
      if (col === 'name') {
        return a.name.localeCompare(b.name) * dir;
      } else if (col === 'quadrant') {
        va = quadRank[a.quadrant] || 0;
        vb = quadRank[b.quadrant] || 0;
      } else if (col === 'signals') {
        va = (a.epCount || 0) * 10 + (a.bullSnortCount || 0) * 10 + (a.screenerCount || 0);
        vb = (b.epCount || 0) * 10 + (b.bullSnortCount || 0) * 10 + (b.screenerCount || 0);
      } else {
        va = a[col] ?? -999999;
        vb = b[col] ?? -999999;
      }
      return (va - vb) * dir;
    });
    return items;
  }

  function syncRotationMatrix() {
    const tbody = document.getElementById('rrg-matrix-tbody');
    const countEl = document.getElementById('rrg-matrix-count');
    const showAllBtn = document.getElementById('btn-rrg-show-all-trails');
    if (!tbody) return;

    if (showAllBtn) {
      showAllBtn.classList.toggle('hidden', state.hiddenIds.size === 0);
    }

    // Update header sort indicators
    document.querySelectorAll('#view-rrg th[data-rrg-sort]').forEach((th) => {
      const ind = th.querySelector('.sort-ind');
      if (!ind) return;
      if (th.dataset.rrgSort === state.matrixSort.col) {
        ind.textContent = state.matrixSort.dir === -1 ? '▼' : '▲';
      } else {
        ind.textContent = '';
      }
    });

    const items = getFilteredSortedMatrixItems();
    if (countEl) countEl.textContent = `${items.length} rows`;

    if (items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="12" class="rrg-table-empty">No matching entities in the current rotation frame.</td></tr>`;
      return;
    }

    tbody.innerHTML = items
      .map((it) => {
        const isHidden = state.hiddenIds.has(it.id);
        const isSel = state.selectedId === it.id;
        const color = getItemColor(it.id);
        const sigBadges = !it.isStock
          ? `
            ${it.epCount ? `<span class="rrg-sig-tag rrg-sig-ep">EP ${it.epCount}</span>` : ''}
            ${it.bullSnortCount ? `<span class="rrg-sig-tag rrg-sig-bs">BS ${it.bullSnortCount}</span>` : ''}
            ${it.screenerCount ? `<span class="rrg-sig-tag rrg-sig-scr">SCR ${it.screenerCount}</span>` : ''}
            ${!it.epCount && !it.bullSnortCount && !it.screenerCount ? '<span class="rrg-val-muted">—</span>' : ''}
          `
          : (it.badges || []).length
          ? it.badges.map((b) => `<span class="rrg-sig-tag rrg-sig-${b.toLowerCase()}">${b}</span>`).join(' ')
          : '<span class="rrg-val-muted">—</span>';

        const isTbFeatured = !it.isStock && (it.quadrant === 'Improving' || it.quadrant === 'Leading');
        const actionBtns = !it.isStock
          ? `<button type="button" class="rrg-row-act-btn${isTbFeatured ? ' is-tb-featured' : ''}" data-rrg-act="theme-brief" data-val="${escapeHtml(it.sector)}" title="Open Rotation Theme Brief for ${escapeHtml(it.sector)}">Brief</button>
             <button type="button" class="rrg-row-act-btn" data-rrg-act="drill-sector" data-val="${escapeHtml(it.sector)}">Stocks</button>
             <button type="button" class="rrg-row-act-btn" data-rrg-act="open-screener" data-val="${escapeHtml(it.sector)}">Screener</button>`
          : `<button type="button" class="rrg-row-act-btn" data-rrg-act="inspect-drawer" data-val="${escapeHtml(it.id)}">Inspect</button>`;

        return `
          <tr class="${isSel ? 'is-selected' : ''} ${isHidden ? 'is-hidden-trail' : ''}" data-rrg-row-id="${escapeHtml(it.id)}">
            <td>
              <button type="button" class="rrg-vis-btn ${isHidden ? 'is-off' : ''}" data-rrg-toggle-vis="${escapeHtml(it.id)}" title="${isHidden ? 'Show trail on canvas' : 'Hide trail from canvas'}">
                <i data-lucide="${isHidden ? 'eye-off' : 'eye'}" style="width:13px;height:13px"></i>
              </button>
            </td>
            <td>
              <div class="rrg-table-entity" data-rrg-focus="${escapeHtml(it.id)}">
                <span class="rrg-qdot" style="background:${color}; margin:0"></span>
                <div>
                  <span${it.isStock ? ` class="rrg-matrix-sym" data-ticker="${escapeHtml(it.id)}" title="Open ${escapeHtml(it.name)} in MomentumCharts (new tab)"` : ''}>${escapeHtml(it.name)}</span>
                  ${it.isSweetSpot ? '<span class="rrg-sig-tag rrg-sig-sw" style="margin-left:5px">SW</span>' : ''}
                  ${it.isStock ? `<span class="rrg-table-entity-sub">${escapeHtml(it.sector)}${it.close ? ` · ₹${it.close.toFixed(1)}` : ''}</span>` : ''}
                </div>
              </div>
            </td>
            <td><span class="rrg-quad-pill ${quadPillClass(it.quadrant)}">${it.quadrant}</span></td>
            <td class="num ${it.jdk_rs >= 100 ? 'rrg-val-pos' : 'rrg-val-neg'}">${it.jdk_rs.toFixed(2)}</td>
            <td class="num ${it.jdk_rs_momentum >= 0 ? 'rrg-val-pos' : 'rrg-val-neg'}">${formatSigned(it.jdk_rs_momentum, 2)}</td>
            <td class="num">${it.velocity.toFixed(2)}</td>
            <td class="num ${it.acceleration >= 0 ? 'rrg-val-pos' : 'rrg-val-neg'}">${formatSigned(it.acceleration, 2)}</td>
            <td class="num">${it.heading}° ${it.headingArrow}</td>
            <td class="num">${it.weeksInQuadrant}${state.timeframe === 'weekly' ? 'w' : 'd'}</td>
            <td class="num ${(it.alpha4 ?? 0) >= 0 ? 'rrg-val-pos' : 'rrg-val-neg'}">${formatSigned(it.alpha4, 1, '%')}</td>
            <td class="num">${sigBadges}</td>
            <td class="num"><div class="rrg-row-actions">${actionBtns}</div></td>
          </tr>
        `;
      })
      .join('');
  }

  function syncTransitionsTab() {
    const frame = getCurrentFrame();
    const items = frame?.items || [];
    const sweet = items.filter((i) => i.isSweetSpot).sort((a, b) => b.velocity - a.velocity);

    const sweetCountEl = document.getElementById('rrg-sweet-radar-count');
    const sweetListEl = document.getElementById('rrg-sweet-radar-list');
    if (sweetCountEl) sweetCountEl.textContent = `${sweet.length} active`;

    if (sweetListEl) {
      if (!sweet.length) {
        sweetListEl.innerHTML = `<div class="rrg-table-empty" style="font-size:0.76rem">No clockwise Sweet-Spot setups in this frame. Try scrubbing the timeline or switching timeframe.</div>`;
      } else {
        sweetListEl.innerHTML = sweet
          .map(
            (it) => `
            <div class="rrg-trans-row" data-rrg-focus="${escapeHtml(it.id)}">
              <div style="display:flex;align-items:center;gap:7px;min-width:0">
                <span class="rrg-qdot" style="background:${getItemColor(it.id)};margin:0"></span>
                <strong style="color:var(--text-institutional-primary,#f8fafc)">${escapeHtml(it.name)}</strong>
                <span class="rrg-quad-pill ${quadPillClass(it.quadrant)}">${it.quadrant}</span>
              </div>
              <div style="display:flex;align-items:center;gap:10px;font-family:var(--font-mono);font-size:0.72rem">
                <span style="color:var(--color-bull,#34d399)">Vel ${it.velocity.toFixed(2)}</span>
                <span style="color:var(--text-institutional-muted,#94a3b8)">${it.heading}° ${it.headingArrow}</span>
                <span style="color:var(--text-institutional-secondary,#cbd5e1)">RS ${it.jdk_rs.toFixed(1)}</span>
              </div>
            </div>
          `
          )
          .join('');
      }
    }

    const logEl = document.getElementById('premium-transition-log');
    const transBadge = document.getElementById('rrg-btab-count-trans');
    const filteredTrans = state.transitions.filter((t) => {
      if (t.frameIdx > state.currentFrameIdx) return false;
      if (state.transTypeFilter === 'FRESH') return t.frameIdx === state.currentFrameIdx;
      if (state.transTypeFilter !== 'all' && t.signalType !== state.transTypeFilter) return false;
      return true;
    });

    if (transBadge) transBadge.textContent = String(state.transitions.filter((t) => t.frameIdx <= state.currentFrameIdx).length);

    if (logEl) {
      if (!filteredTrans.length) {
        logEl.innerHTML = `<div class="rrg-table-empty" style="font-size:0.76rem">No quadrant crossings recorded ${state.transTypeFilter === 'FRESH' ? 'on the active bar' : 'in this window for the active filter'}.</div>`;
      } else {
        logEl.innerHTML = filteredTrans
          .map((t) => {
            const isCur = t.frameIdx === state.currentFrameIdx;
            const sigCls =
              t.signalType === 'BREAKOUT' || t.signalType === 'DIRECT_SURGE'
                ? 'rrg-quad-leading'
                : t.signalType === 'RECOVERY'
                ? 'rrg-quad-improving'
                : t.signalType === 'COOLING'
                ? 'rrg-quad-weakening'
                : 'rrg-quad-lagging';
            return `
              <div class="rrg-trans-row ${isCur ? 'is-active-frame' : ''}" data-rrg-jump-frame="${t.frameIdx}" data-rrg-jump-id="${escapeHtml(t.id)}">
                <div style="display:flex;align-items:center;gap:7px;min-width:0">
                  <span style="font-family:var(--font-mono);color:#7c8aa0;font-size:0.69rem">${escapeHtml(t.key)}</span>
                  <span class="rrg-qdot" style="background:${getItemColor(t.id)};margin:0"></span>
                  <strong style="color:var(--text-institutional-primary,#f8fafc)">${escapeHtml(t.name)}</strong>
                  ${isCur ? '<span class="rrg-sig-tag rrg-sig-sw" style="font-size:0.56rem;padding:1px 4px">FRESH</span>' : ''}
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                  <span style="color:${QUAD_COLORS[t.fromQuad]};font-size:0.7rem">${t.fromQuad}</span>
                  <span style="color:#64748b">→</span>
                  <span style="color:${QUAD_COLORS[t.toQuad]};font-weight:700;font-size:0.7rem">${t.toQuad}</span>
                  <span class="rrg-quad-pill ${sigCls}" style="font-size:0.6rem;padding:1px 5px">${t.signalType}</span>
                </div>
              </div>
            `;
          })
          .join('');
      }
    }
  }

  function syncHistoricalEdgeTab() {
    const tbody = document.getElementById('rrg-edge-tbody');
    const metaPill = document.getElementById('rrg-edge-meta-pill');
    const h1 = document.getElementById('rrg-edge-h1-th');
    const h2 = document.getElementById('rrg-edge-h2-th');
    const h3 = document.getElementById('rrg-edge-h3-th');
    if (!tbody) return;

    const isWeekly = state.timeframe === 'weekly';
    if (h1) h1.textContent = `${isWeekly ? '1W' : '5D'} Win / Ret / Alpha`;
    if (h2) h2.textContent = `${isWeekly ? '4W' : '10D'} Win / Ret / Alpha`;
    if (h3) h3.textContent = `${isWeekly ? '8W' : '20D'} Win / Ret / Alpha`;

    if (metaPill) {
      metaPill.textContent = `${state.meta.totalAvailableFrames || state.frames.length} ${isWeekly ? 'Weekly' : 'Daily'} Bars · vs ${state.meta.benchmarkLabel || 'Nifty 50'}`;
    }

    if (!state.edgeStats.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="rrg-table-empty">Insufficient historical series to compute empirical crossing edge.</td></tr>`;
      return;
    }

    const renderHorizonCell = (h) => {
      if (!h || !h.samples || h.winRate === null) {
        return `<span class="rrg-val-muted">n/a</span>`;
      }
      const barCls = h.winRate >= 58 ? 'is-strong' : h.winRate < 45 ? 'is-weak' : '';
      return `
        <div class="rrg-edge-cell">
          <div class="rrg-edge-nums">
            <strong style="color:var(--text-institutional-primary,#f8fafc)">${h.winRate.toFixed(0)}%</strong>
            <span class="${h.avgReturn >= 0 ? 'rrg-val-pos' : 'rrg-val-neg'}">${formatSigned(h.avgReturn, 1, '%')}</span>
            <span class="${h.avgAlpha >= 0 ? 'rrg-val-pos' : 'rrg-val-neg'}" title="Average Alpha vs Benchmark">(${formatSigned(h.avgAlpha, 1, '%')})</span>
          </div>
          <div class="rrg-edge-bar-track">
            <div class="rrg-edge-bar-fill ${barCls}" style="width:${Math.min(100, Math.max(0, h.winRate))}%"></div>
          </div>
        </div>
      `;
    };

    tbody.innerHTML = state.edgeStats
      .map((row) => {
        const sigCls =
          row.signalType === 'BREAKOUT'
            ? 'rrg-quad-leading'
            : row.signalType === 'RECOVERY'
            ? 'rrg-quad-improving'
            : row.signalType === 'COOLING'
            ? 'rrg-quad-weakening'
            : 'rrg-quad-lagging';
        return `
          <tr>
            <td>
              <span style="color:${QUAD_COLORS[row.fromQuad]};font-weight:600">${row.fromQuad}</span>
              <span style="color:#64748b;margin:0 5px">→</span>
              <span style="color:${QUAD_COLORS[row.toQuad]};font-weight:700">${row.toQuad}</span>
            </td>
            <td><span class="rrg-quad-pill ${sigCls}">${row.signalType}</span></td>
            <td class="num">${row.sampleCount}</td>
            <td class="num">${renderHorizonCell(row.horizons[0])}</td>
            <td class="num">${renderHorizonCell(row.horizons[1])}</td>
            <td class="num">${renderHorizonCell(row.horizons[2])}</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderSectorHeatmap() {
    const container = document.getElementById('sector-heatmap');
    if (!container) return;

    const frame = getCurrentFrame();
    let sectorItems = [];
    if (state.mode === 'sectors' && frame?.items?.length) {
      sectorItems = frame.items;
    } else if (state.lastSectorItems && state.lastSectorItems.length) {
      sectorItems = state.lastSectorItems.map((s) => ({
        ...s,
        epCount: state.sectorSignals[s.sector]?.epCount ?? s.epCount ?? 0,
        bullSnortCount: state.sectorSignals[s.sector]?.bullSnortCount ?? s.bullSnortCount ?? 0,
        breadthAdv: state.sectorSignals[s.sector]?.breadthAdv ?? s.breadthAdv ?? 0,
        breadthDec: state.sectorSignals[s.sector]?.breadthDec ?? s.breadthDec ?? 0
      }));
    } else if (Array.isArray(window.rrgHistoryFrames) && window.rrgHistoryFrames.length > 0) {
      const latestGlobal = window.rrgHistoryFrames[window.rrgHistoryFrames.length - 1];
      if (Array.isArray(latestGlobal?.items) && latestGlobal.items.length > 0) {
        state.lastSectorItems = latestGlobal.items.map((it) => ({ ...it }));
        sectorItems = state.lastSectorItems;
      }
    }

    if (!sectorItems.length) {
      if (!state.sectorHeatmapFetchStarted) {
        state.sectorHeatmapFetchStarted = true;
        fetch('/api/v1/rrg/terminal?mode=sectors&benchmark=nifty_50&timeframe=weekly&window=4')
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            const lf = d?.frames?.[d.frames.length - 1];
            if (Array.isArray(lf?.items) && lf.items.length) {
              state.lastSectorItems = lf.items.map((it) => ({ ...it }));
              renderSectorHeatmap();
            }
          })
          .catch(() => {});
      }
      container.innerHTML = `<div class="rrg-table-empty">Loading live sector rotation heatmap...</div>`;
      return;
    }

    const quadPriority = { Leading: 1, Improving: 2, Weakening: 3, Lagging: 4 };
    const sorted = [...sectorItems].sort((a, b) => {
      if ((quadPriority[a.quadrant] || 5) !== (quadPriority[b.quadrant] || 5)) {
        return (quadPriority[a.quadrant] || 5) - (quadPriority[b.quadrant] || 5);
      }
      return (b.score || 0) - (a.score || 0);
    });

    container.innerHTML = sorted
      .map((s) => {
        const quadClass =
          s.quadrant === 'Leading'
            ? 'quad-leading'
            : s.quadrant === 'Improving'
            ? 'quad-improving'
            : s.quadrant === 'Weakening'
            ? 'quad-weakening'
            : 'quad-lagging';
        const isSel = state.selectedId === s.sector;
        const sigHtml =
          s.epCount || s.bullSnortCount
            ? `<div style="display:flex;gap:4px;margin-top:4px">${s.epCount ? `<span class="rrg-sig-tag rrg-sig-ep">EP ${s.epCount}</span>` : ''}${s.bullSnortCount ? `<span class="rrg-sig-tag rrg-sig-bs">BS ${s.bullSnortCount}</span>` : ''}</div>`
            : '';

        return `
          <div class="sector-tile ${quadClass}"
               style="${isSel ? 'outline: 2px solid #3b82f6;' : ''}"
               data-rrg-heatmap-sector="${escapeHtml(s.sector)}">
            <div class="sector-tile-header">
              <span class="sector-tile-name" title="${escapeHtml(s.sector)}">${escapeHtml(s.sector)}</span>
              <span class="sector-tile-arrow">${s.headingArrow || '→'}</span>
            </div>
            <div style="margin: 3px 0; display:flex; align-items:center; justify-content:space-between;">
              <span class="quadrant-badge ${quadClass}">${s.quadrant}</span>
              <span style="font-family:var(--font-mono);font-size:0.7rem;color:var(--text-institutional-secondary,#cbd5e1)">RS ${Number(s.jdk_rs || 100).toFixed(1)}</span>
            </div>
            <div class="sector-tile-stats">
              <span>Score: ${s.score}</span>
              <span>A/D: <span style="color:var(--color-bull,#34d399)">${s.breadthAdv || 0}</span>/<span style="color:var(--color-bear,#f87171)">${s.breadthDec || 0}</span></span>
            </div>
            ${sigHtml}
          </div>
        `;
      })
      .join('');
  }

  // --- CSV Export ---
  function exportMatrixCsv() {
    const items = getFilteredSortedMatrixItems();
    if (!items.length) {
      if (typeof showToast === 'function') showToast('No rows to export.', 'warning');
      return;
    }

    const frame = getCurrentFrame();
    const csvEscape = (v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const headers = [
      'Date', 'Frame', 'Mode', 'Benchmark', 'Timeframe', 'Entity', 'Sector',
      'Quadrant', 'SweetSpot', 'RS_Ratio', 'RS_Momentum', 'Score',
      'Velocity', 'Acceleration', 'Heading_Deg', 'Tenure_Bars', 'Alpha_4Bar_Pct',
      'EP_Signals', 'BullSnort_Signals', 'Screener_Signals'
    ];

    const rows = items.map((it) => [
      frame?.date || '',
      frame?.label || '',
      state.mode,
      state.meta.benchmarkLabel || state.benchmark,
      state.timeframe,
      it.name,
      it.sector,
      it.quadrant,
      it.isSweetSpot ? 'YES' : 'NO',
      it.jdk_rs.toFixed(2),
      it.jdk_rs_momentum.toFixed(2),
      it.score,
      it.velocity.toFixed(2),
      it.acceleration.toFixed(2),
      it.heading,
      it.weeksInQuadrant,
      it.alpha4 !== null && it.alpha4 !== undefined ? it.alpha4.toFixed(2) : '',
      it.epCount || 0,
      it.bullSnortCount || 0,
      it.screenerCount || 0
    ]);

    const csvContent = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `momentumscan_rrg_${state.mode}_${state.benchmark}_${state.timeframe}_${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    if (typeof showToast === 'function') {
      showToast(`Exported ${items.length} RRG rows to CSV.`, 'success');
    }
  }

  // --- Mode / Cohort / Timeframe Switching Helpers ---
  function switchMode(newMode, opts = {}) {
    state.mode = newMode === 'stocks' ? 'stocks' : 'sectors';
    document.querySelectorAll('[data-rrg-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.rrgMode === state.mode);
    });
    const cohortBar = document.getElementById('rrg-stocks-cohort-bar');
    if (cohortBar) cohortBar.classList.toggle('hidden', state.mode !== 'stocks');

    if (state.mode === 'sectors' && state.benchmark === 'parent_sector') {
      state.benchmark = 'nifty_50';
      const benchSel = document.getElementById('rrg-benchmark-select');
      if (benchSel) benchSel.value = 'nifty_50';
    }

    syncCohortControlsUI();
    if (!opts.skipLoad) {
      loadTerminalData({ resetView: true, selectId: opts.selectId });
    }
  }

  function syncCohortControlsUI() {
    document.querySelectorAll('[data-rrg-cohort]').forEach((b) => {
      b.classList.toggle('active', b.dataset.rrgCohort === state.cohort);
    });
    const secSel = document.getElementById('rrg-cohort-sector-select');
    const custWrap = document.getElementById('rrg-custom-ticker-wrap');
    if (secSel) {
      secSel.classList.toggle('hidden', state.cohort !== 'sector');
      secSel.value = state.cohortSector;
    }
    if (custWrap) {
      custWrap.classList.toggle('hidden', state.cohort !== 'custom');
    }
    const parentOpt = document.getElementById('rrg-opt-parent-sector');
    const benchSel = document.getElementById('rrg-benchmark-select');
    if (parentOpt) {
      const canUseParent = state.mode === 'stocks' && state.cohort === 'sector';
      parentOpt.disabled = !canUseParent;
      parentOpt.textContent = canUseParent ? `Parent Sector (${state.cohortSector})` : 'Parent Sector Index (Stocks · Sector only)';
      if (!canUseParent && state.benchmark === 'parent_sector') {
        state.benchmark = 'nifty_50';
        if (benchSel) benchSel.value = 'nifty_50';
      }
    }
  }

  function switchTimeframe(newTf) {
    if (state.timeframe === newTf) return;
    state.timeframe = newTf === 'daily' ? 'daily' : 'weekly';
    document.querySelectorAll('[data-rrg-tf]').forEach((b) => {
      b.classList.toggle('active', b.dataset.rrgTf === state.timeframe);
    });

    const winSel = document.getElementById('rrg-weeks-select');
    const tailSlider = document.getElementById('rrg-tail-slider');
    const tailVal = document.getElementById('rrg-tail-value');

    if (state.timeframe === 'daily') {
      state.windowSize = 30;
      state.tailLength = 10;
      if (winSel) {
        winSel.innerHTML = `
          <option value="15">15 Sessions</option>
          <option value="30" selected>30 Sessions</option>
          <option value="60">60 Sessions</option>
        `;
      }
      if (tailSlider) {
        tailSlider.min = '3';
        tailSlider.max = '15';
        tailSlider.value = '10';
      }
      if (tailVal) tailVal.textContent = '10';
    } else {
      state.windowSize = 12;
      state.tailLength = 6;
      if (winSel) {
        winSel.innerHTML = `
          <option value="4">4 Weeks</option>
          <option value="8">8 Weeks</option>
          <option value="12" selected>12 Weeks</option>
          <option value="26">26 Weeks</option>
        `;
      }
      if (tailSlider) {
        tailSlider.min = '2';
        tailSlider.max = '12';
        tailSlider.value = '6';
      }
      if (tailVal) tailVal.textContent = '6';
    }

    loadTerminalData({ resetView: true });
  }

  function focusEntity(id, switchToInspector = true) {
    state.selectedId = id;
    if (switchToInspector) switchInspectorTab('inspector');
    syncAllPanels();
    scheduleCanvasDraw();
  }

  function drillIntoSectorStocks(sectorName) {
    if (!sectorName) return;
    state.cohort = 'sector';
    state.cohortSector = sectorName;
    state.selectedId = null;
    switchMode('stocks', { skipLoad: true });
    loadTerminalData({
      resetView: true,
      loadingMessage: `Loading ${sectorName} constituent trails...`
    });
  }

  function switchInspectorTab(tabKey) {
    state.inspectorTab = tabKey;
    document.querySelectorAll('.rrg-insp-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.rrgInsptab === tabKey);
    });
    document.querySelectorAll('.rrg-insp-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `rrg-insp-pane-${tabKey}`);
    });
  }

  // --- Money Flow Matrix (Cap Tiers + 11 NSE Sectors) ---
  async function loadMoneyFlowData(force = false, opts = {}) {
    if (state.moneyFlowLoading) return;
    if (!force && state.moneyFlow) {
      renderMoneyFlowPanel();
      return;
    }
    state.moneyFlowLoading = true;
    state.moneyFlowError = null;
    renderMoneyFlowPanel();
    try {
      const url = force ? '/api/rrg/money-flow?force=1' : '/api/rrg/money-flow';
      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok || !data || !data.success) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      state.moneyFlow = data;
      const badge = document.getElementById('rrg-btab-count-mf');
      if (badge && data.verdict) {
        const shortName = String(data.verdict.leaderLabel || '').replace(/\s*cap$/i, '').trim();
        badge.textContent = `${shortName} ${data.verdict.leaderPoints}/${data.verdict.maxPoints}`;
      }
      if (opts.notify && typeof showToast === 'function') {
        showToast('Money Flow Matrix refreshed.', 'success');
      }
    } catch (err) {
      state.moneyFlowError = err?.message || 'Unable to fetch NSE Money Flow data.';
      if (opts.notify && typeof showToast === 'function') {
        showToast(state.moneyFlowError, 'error');
      }
    } finally {
      state.moneyFlowLoading = false;
      renderMoneyFlowPanel();
    }
  }

  function renderMoneyFlowPanel() {
    const metaEl = document.getElementById('rrg-mf-meta');
    const verdictEl = document.getElementById('rrg-mf-verdict');
    const capWrap = document.getElementById('rrg-mf-cap-wrap');
    const secWrap = document.getElementById('rrg-mf-sector-wrap');
    const capTable = document.getElementById('rrg-mf-cap-table');
    const secTbody = document.getElementById('rrg-mf-sector-tbody');
    const footEl = document.getElementById('rrg-mf-footnote');
    const refreshBtn = document.getElementById('btn-rrg-mf-refresh');
    if (!verdictEl || !capTable || !secTbody) return;

    if (refreshBtn) {
      refreshBtn.disabled = state.moneyFlowLoading;
      const labelSpan = refreshBtn.querySelector('span');
      if (labelSpan) labelSpan.textContent = state.moneyFlowLoading ? 'Refreshing...' : 'Refresh';
    }

    const isCaps = state.moneyFlowView !== 'sectors';
    if (capWrap) capWrap.classList.toggle('hidden', !isCaps);
    if (secWrap) secWrap.classList.toggle('hidden', isCaps);

    if (state.moneyFlowLoading && !state.moneyFlow) {
      verdictEl.innerHTML = `<span class="rrg-val-muted">Scanning Top 750 NSE equities for 20D/5D rupee flow, turnover share shifts, and 20-DMA breadth...</span>`;
      capTable.innerHTML = `<tbody>${Array.from({ length: 6 }).map(() => `<tr><td colspan="5"><div class="rrg-mf-skeleton"></div></td></tr>`).join('')}</tbody>`;
      secTbody.innerHTML = `<tr><td colspan="11" class="rrg-table-empty">Loading NSE Sector Money Flow...</td></tr>`;
      return;
    }

    if (state.moneyFlowError && !state.moneyFlow) {
      verdictEl.innerHTML = `<span class="rrg-val-neg">${escapeHtml(state.moneyFlowError)}</span> <button type="button" class="rrg-row-act-btn" data-rrg-mf-retry="1" style="margin-left:8px;">Retry</button>`;
      capTable.innerHTML = `<tbody><tr><td colspan="5" class="rrg-table-empty">Money flow data unavailable.</td></tr></tbody>`;
      secTbody.innerHTML = `<tr><td colspan="11" class="rrg-table-empty">Sector money flow unavailable.</td></tr>`;
      return;
    }

    const mf = state.moneyFlow;
    if (!mf || !Array.isArray(mf.tiers) || !mf.tiers.length) return;

    if (metaEl) {
      const turnStr = mf.totalTurnoverCr5d ? `₹${Number(mf.totalTurnoverCr5d).toLocaleString('en-IN')} Cr/day` : '';
      const asOfStr = mf.asOf ? `${mf.is_eod ? 'EOD' : 'Live'} ${mf.asOf}` : '';
      metaEl.textContent = [
        `${mf.liquidCount || 0} liquid of ${mf.universeCount || 750} NSE equities`,
        turnStr,
        asOfStr
      ].filter(Boolean).join(' · ');
    }

    if (mf.verdict) {
      const v = mf.verdict;
      const leaderHtml = escapeHtml(v.headline || '')
        .replace(
          new RegExp(`(${escapeHtml(v.leaderLabel.toLowerCase())}s?)`, 'i'),
          '<strong>$1</strong>'
        );
      let subHtml = '';
      if (v.subtext) {
        subHtml = escapeHtml(v.subtext);
        if (v.earlyDivergenceLabel) {
          subHtml = subHtml.replace(
            new RegExp(`(${escapeHtml(v.earlyDivergenceLabel.toLowerCase())}s?)`, 'i'),
            '<strong>$1</strong>'
          );
        }
      }
      verdictEl.innerHTML = `
        <div class="rrg-mf-verdict-main">${leaderHtml}</div>
        ${subHtml ? `<div class="rrg-mf-verdict-sub">${subHtml}</div>` : ''}
      `;
    }

    const tiers = mf.tiers;
    const best = mf.bestByMetric || {};
    const fmtSignPct = (v, dec = 1) => {
      const n = Number(v) || 0;
      return `${n > 0 ? '+' : ''}${n.toFixed(dec)}%`;
    };
    const fmtSignPts = (v) => {
      const n = Number(v) || 0;
      return `${n > 0 ? '+' : ''}${n.toFixed(1)} pts`;
    };
    const valCls = (v) => (Number(v) > 0 ? 'rrg-val-pos' : Number(v) < 0 ? 'rrg-val-neg' : 'rrg-val-muted');

    // Render Cap-Tier Comparison Matrix (SectorDesk 4-column comparison layout)
    const theadHtml = `
      <thead>
        <tr>
          <th class="rrg-mf-metric-th">Money Flow Signal</th>
          ${tiers.map((t) => `
            <th class="num rrg-mf-tier-th ${t.isLeader ? 'rrg-mf-leader-col' : ''}">
              <div class="rrg-mf-tier-head">
                <span class="rrg-mf-tier-name">${escapeHtml(t.label)}</span>
                ${t.isLeader ? '<span class="rrg-mf-leader-tag">Leading</span>' : `<span class="rrg-mf-tier-idx">${escapeHtml(t.indexName)}</span>`}
              </div>
            </th>
          `).join('')}
        </tr>
      </thead>
    `;

    const rows = [
      {
        label: 'Points',
        tip: 'Composite score out of 24 across 8 flow, return, breadth & turnover-share dimensions',
        render: (t) => {
          const pct = Math.max(4, Math.min(100, Math.round((t.points / (t.maxPoints || 24)) * 100)));
          return `
            <div class="rrg-mf-pts-wrap">
              <span class="rrg-mf-pts-val"><strong>${t.points}</strong> <small>/ ${t.maxPoints || 24}</small></span>
              <span class="rrg-mf-pts-track"><span class="rrg-mf-pts-bar ${t.isLeader ? 'is-leader' : ''}" style="width:${pct}%"></span></span>
            </div>
          `;
        },
        isBest: (t) => t.isLeader
      },
      {
        label: 'Net money, 20 days',
        tip: 'Net rupee turnover flow balance across stocks up vs. down over 1 month',
        render: (t) => `<span class="${valCls(t.netMoney20d)}">${t.netMoney20d > 0 ? '+' : ''}${t.netMoney20d}%</span>`,
        isBest: (t) => best.netMoney20d === t.id
      },
      {
        label: 'Net money, 5 days',
        tip: 'Short-term 5-day directional rupee turnover flow balance (early rotation detector)',
        render: (t) => `<span class="${valCls(t.netMoney5d)}">${t.netMoney5d > 0 ? '+' : ''}${t.netMoney5d}%</span>`,
        isBest: (t) => best.netMoney5d === t.id
      },
      {
        label: '1-month return',
        tip: 'Median 1-month return across liquid stocks in this cap tier',
        render: (t) => `<span class="${valCls(t.ret1m)}">${fmtSignPct(t.ret1m, 1)}</span>`,
        isBest: (t) => best.ret1m === t.id
      },
      {
        label: '1-week return',
        tip: 'Median 1-week return across liquid stocks in this cap tier',
        render: (t) => `<span class="${valCls(t.ret1w)}">${fmtSignPct(t.ret1w, 1)}</span>`,
        isBest: (t) => best.ret1w === t.id
      },
      {
        label: 'Above 20-day average',
        tip: 'Percentage of liquid stocks trading above their 20-day simple moving average',
        render: (t) => `<span>${Number(t.above20dmaPct || 0).toFixed(1)}%</span>`,
        isBest: (t) => best.above20dmaPct === t.id
      },
      {
        label: 'Share of money, 5 days',
        tip: 'Share of total Top-750 NSE daily rupee turnover captured by this cap tier',
        render: (t) => `<span title="Avg daily turnover: ₹${Number(t.turnoverCr5d || 0).toLocaleString('en-IN')} Cr">${Number(t.turnoverShare5dPct || 0).toFixed(1)}%</span>`,
        isBest: () => false
      },
      {
        label: 'Change in share',
        tip: '5–10D turnover share minus 30D baseline turnover share (percentage points)',
        render: (t) => `<span class="${valCls(t.shareChangePts)}">${fmtSignPts(t.shareChangePts)}</span>`,
        isBest: (t) => best.shareChangePts === t.id
      },
      {
        label: 'Trend, 10 & 20 days',
        tip: 'Short-term breadth alignment above both 10-DMA and 20-DMA',
        render: (t) => {
          const tr = t.trend10_20 || 'Mixed';
          const cls = tr === 'Up' ? 'rrg-mf-trend-up' : tr === 'Down' ? 'rrg-mf-trend-down' : 'rrg-mf-trend-mixed';
          return `<span class="${cls}">${escapeHtml(tr)}</span>`;
        },
        isBest: () => false
      },
      {
        label: 'Liquid stocks',
        tip: 'Constituents averaging at least ₹1 Cr daily rupee turnover',
        render: (t) => `<span>${t.liquidStocks} <small class="rrg-val-muted">/ ${t.totalStocks}</small></span>`,
        isBest: () => false
      }
    ];

    const tbodyHtml = `
      <tbody>
        ${rows.map((r) => `
          <tr>
            <th scope="row" class="rrg-mf-row-th" title="${escapeHtml(r.tip)}">${escapeHtml(r.label)}</th>
            ${tiers.map((t) => {
              const classes = ['num'];
              if (t.isLeader) classes.push('rrg-mf-leader-col');
              if (r.isBest(t)) classes.push('rrg-mf-best-cell');
              return `<td class="${classes.join(' ')}">${r.render(t)}</td>`;
            }).join('')}
          </tr>
        `).join('')}
      </tbody>
    `;
    capTable.innerHTML = theadHtml + tbodyHtml;

    // Render 11-Sector Money Flow Breakdown (clickable to focus trail on RRG Canvas)
    const sectors = Array.isArray(mf.sectors) ? mf.sectors : [];
    if (!sectors.length) {
      secTbody.innerHTML = `<tr><td colspan="11" class="rrg-table-empty">No sector money flow records available.</td></tr>`;
    } else {
      secTbody.innerHTML = sectors.map((s) => {
        const dotColor = getItemColor(s.sector);
        const tr = s.trend10_20 || 'Mixed';
        const trCls = tr === 'Up' ? 'rrg-mf-trend-up' : tr === 'Down' ? 'rrg-mf-trend-down' : 'rrg-mf-trend-mixed';
        const scoreCls = s.flowScore >= 70 ? 'rrg-val-pos' : s.flowScore <= 35 ? 'rrg-val-neg' : '';
        return `
          <tr class="rrg-mf-sector-row" data-rrg-mf-sector="${escapeHtml(s.sector)}" title="Click to focus ${escapeHtml(s.sector)} on the RRG canvas">
            <td>
              <span class="rrg-table-entity">
                <span class="rrg-entity-dot" style="background:${dotColor};"></span>
                <span>${escapeHtml(s.sector)}</span>
              </span>
            </td>
            <td class="num"><strong class="${scoreCls}">${s.flowScore}</strong><span class="rrg-val-muted">/100</span></td>
            <td class="num ${valCls(s.netMoney20d)}">${s.netMoney20d > 0 ? '+' : ''}${s.netMoney20d}%</td>
            <td class="num ${valCls(s.netMoney5d)}">${s.netMoney5d > 0 ? '+' : ''}${s.netMoney5d}%</td>
            <td class="num ${valCls(s.ret1m)}">${fmtSignPct(s.ret1m, 1)}</td>
            <td class="num ${valCls(s.ret1w)}">${fmtSignPct(s.ret1w, 1)}</td>
            <td class="num">${Number(s.above20dmaPct || 0).toFixed(1)}%</td>
            <td class="num" title="Avg daily turnover: ₹${Number(s.turnoverCr5d || 0).toLocaleString('en-IN')} Cr">${Number(s.turnoverShare5dPct || 0).toFixed(1)}%</td>
            <td class="num ${valCls(s.shareChangePts)}">${fmtSignPts(s.shareChangePts)}</td>
            <td class="num"><span class="${trCls}">${escapeHtml(tr)}</span></td>
            <td class="num">${s.liquidStocks}</td>
          </tr>
        `;
      }).join('');
    }

    if (footEl && mf.methodology) {
      footEl.textContent = mf.methodology;
    }
  }

  function switchBottomTab(tabKey) {
    state.bottomTab = tabKey;
    document.querySelectorAll('[data-rrg-btab]').forEach((t) => {
      t.classList.toggle('active', t.dataset.rrgBtab === tabKey);
    });
    document.querySelectorAll('.rrg-bottom-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `rrg-btab-pane-${tabKey}`);
    });
    if (tabKey === 'moneyflow') {
      loadMoneyFlowData(false);
    } else if (tabKey === 'rotational') {
      window.rrgRotational?.onTabActivated?.();
    } else if (tabKey === 'revenue') {
      window.rrgSectorRevenue?.onTabActivated?.();
    }
  }

  // --- Event Binding ---
  function bindEvents() {
    const viewRoot = document.getElementById('view-rrg');
    if (!viewRoot || viewRoot.dataset.rrgBound === '1') return;
    viewRoot.dataset.rrgBound = '1';

    // Mode toggle
    document.querySelectorAll('[data-rrg-mode]').forEach((btn) => {
      btn.addEventListener('click', () => switchMode(btn.dataset.rrgMode));
    });

    // Timeframe toggle
    document.querySelectorAll('[data-rrg-tf]').forEach((btn) => {
      btn.addEventListener('click', () => switchTimeframe(btn.dataset.rrgTf));
    });

    // Benchmark selector
    document.getElementById('rrg-benchmark-select')?.addEventListener('change', (e) => {
      state.benchmark = e.target.value;
      loadTerminalData({ resetView: false });
    });

    // History window selector
    document.getElementById('rrg-weeks-select')?.addEventListener('change', (e) => {
      state.windowSize = parseInt(e.target.value, 10) || (state.timeframe === 'weekly' ? 12 : 30);
      loadTerminalData({ resetView: false });
    });

    // Stock cohort pills
    document.querySelectorAll('[data-rrg-cohort]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cohort = btn.dataset.rrgCohort;
        syncCohortControlsUI();
        if (state.cohort === 'custom') {
          const inp = document.getElementById('rrg-custom-tickers-input');
          if (inp) {
            if (!inp.value.trim()) inp.value = 'RELIANCE, TCS, HDFCBANK, HAL, TRENT, SUNPHARMA, M&M, LT';
            state.customTickers = inp.value.trim();
            inp.focus();
          }
        }
        loadTerminalData({ resetView: true });
      });
    });

    document.getElementById('rrg-cohort-sector-select')?.addEventListener('change', (e) => {
      state.cohortSector = e.target.value;
      if (state.mode === 'stocks' && state.cohort === 'sector') {
        loadTerminalData({ resetView: true });
      }
    });

    const plotCustom = () => {
      const inp = document.getElementById('rrg-custom-tickers-input');
      const val = (inp?.value || '').trim();
      if (!val) {
        if (typeof showToast === 'function') showToast('Enter comma-separated NSE tickers (e.g. RELIANCE, TCS, HAL).', 'warning');
        return;
      }
      state.cohort = 'custom';
      state.customTickers = val;
      loadTerminalData({ resetView: true, loadingMessage: 'Fetching custom ticker trails...' });
    };

    document.getElementById('btn-rrg-plot-custom')?.addEventListener('click', plotCustom);
    document.getElementById('rrg-custom-tickers-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') plotCustom();
    });

    // Playback & Scrubber
    document.getElementById('btn-rrg-play')?.addEventListener('click', startPlayback);
    document.getElementById('btn-rrg-pause')?.addEventListener('click', stopPlayback);
    document.getElementById('btn-rrg-reset')?.addEventListener('click', () => {
      stopPlayback();
      setFrameIndex(0, false);
    });
    document.getElementById('btn-rrg-speed')?.addEventListener('click', (e) => {
      state.speedIdx = (state.speedIdx + 1) % SPEED_STEPS.length;
      e.currentTarget.textContent = `${SPEED_STEPS[state.speedIdx]}x`;
    });

    document.getElementById('rrg-timeline-scrubber')?.addEventListener('input', (e) => {
      stopPlayback();
      setFrameIndex(parseInt(e.target.value, 10) || 0, false);
    });

    // Tail slider
    document.getElementById('rrg-tail-slider')?.addEventListener('input', (e) => {
      state.tailLength = parseInt(e.target.value, 10) || 6;
      const out = document.getElementById('rrg-tail-value');
      if (out) out.textContent = String(state.tailLength);
      scheduleCanvasDraw();
    });

    // Quadrant filters
    document.querySelectorAll('[data-rrg-qfilter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.quadFilter = btn.dataset.rrgQfilter;
        document.querySelectorAll('[data-rrg-qfilter]').forEach((b) => {
          b.classList.toggle('active', b.dataset.rrgQfilter === state.quadFilter);
        });
        syncHeaderAndContext();
        syncRotationMatrix();
        syncStocksTab();
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          window.lucide.createIcons({ root: document.getElementById('rrg-btab-pane-matrix') });
        }
        scheduleCanvasDraw();
      });
    });

    // Refresh & Snap
    document.getElementById('btn-rrg-snapshot-now')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-rrg-snapshot-now');
      if (!btn) return;
      btn.disabled = true;
      try {
        await fetch('/api/rrg/snapshot', { method: 'POST' }).catch(() => {});
        await Promise.all([
          loadTerminalData({ force: true, loadingMessage: 'Refreshing live JdK benchmark series...' }),
          loadMoneyFlowData(true)
        ]);
        if (typeof showToast === 'function') showToast('RRG & Money Flow refreshed and snapshot updated.', 'success');
      } finally {
        btn.disabled = false;
      }
    });

    // Notice banner buttons
    document.getElementById('btn-rrg-notice-retry')?.addEventListener('click', () => loadTerminalData({ force: true }));
    document.getElementById('btn-rrg-notice-dismiss')?.addEventListener('click', hideNotice);

    // Empty state reset button
    document.getElementById('btn-rrg-empty-action')?.addEventListener('click', () => {
      state.quadFilter = 'all';
      state.hiddenIds.clear();
      document.querySelectorAll('[data-rrg-qfilter]').forEach((b) => {
        b.classList.toggle('active', b.dataset.rrgQfilter === 'all');
      });
      if (!state.frames.length) {
        loadTerminalData({ force: true, resetView: true });
      } else {
        computeScaleBounds();
        syncAllPanels();
        scheduleCanvasDraw();
      }
    });

    // Canvas floating toolbar
    document.getElementById('btn-rrg-clear-focus')?.addEventListener('click', () => {
      state.selectedId = null;
      syncAllPanels();
      scheduleCanvasDraw();
    });
    document.getElementById('btn-rrg-toggle-rings')?.addEventListener('click', (e) => {
      state.showRings = !state.showRings;
      e.currentTarget.classList.toggle('active', state.showRings);
      scheduleCanvasDraw();
    });
    document.getElementById('btn-rrg-zoom-in')?.addEventListener('click', () => {
      state.zoom = Math.min(4.0, Number((state.zoom * 1.25).toFixed(2)));
      scheduleCanvasDraw();
    });
    document.getElementById('btn-rrg-zoom-out')?.addEventListener('click', () => {
      state.zoom = Math.max(0.6, Number((state.zoom / 1.25).toFixed(2)));
      scheduleCanvasDraw();
    });
    document.getElementById('btn-rrg-zoom-reset')?.addEventListener('click', () => {
      state.zoom = 1.0;
      state.panX = 0;
      state.panY = 0;
      scheduleCanvasDraw();
    });

    // Canvas mouse interactions (hover, click, drag pan, wheel zoom, dblclick reset)
    const canvas = document.getElementById('rrg-canvas');
    if (canvas) {
      const findNodeAt = (mx, my) => {
        let best = null;
        let minD = Infinity;
        for (const n of state.renderedNodes) {
          const d = Math.hypot(mx - n.x, my - n.y);
          if (d <= n.r && d < minD) {
            minD = d;
            best = n;
          }
        }
        return best;
      };

      canvas.addEventListener('mousedown', (e) => {
        const rect = canvas.getBoundingClientRect();
        state.isDragging = true;
        state.dragMoved = false;
        state.dragStartX = e.clientX - rect.left;
        state.dragStartY = e.clientY - rect.top;
        state.dragOriginPanX = state.panX;
        state.dragOriginPanY = state.panY;
      });

      window.addEventListener('mouseup', () => {
        state.isDragging = false;
      });

      canvas.addEventListener('mousemove', (e) => {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        state.mouseX = mx;
        state.mouseY = my;

        if (state.isDragging) {
          const dx = mx - state.dragStartX;
          const dy = my - state.dragStartY;
          if (Math.hypot(dx, dy) > 4) state.dragMoved = true;
          if (state.dragMoved) {
            state.panX = state.dragOriginPanX + dx;
            state.panY = state.dragOriginPanY + dy;
            canvas.style.cursor = 'grabbing';
            scheduleCanvasDraw();
            return;
          }
        }

        const hit = findNodeAt(mx, my);
        state.hoveredId = hit ? hit.item.id : null;
        canvas.style.cursor = hit ? 'pointer' : 'crosshair';
        scheduleCanvasDraw();
      });

      canvas.addEventListener('mouseleave', () => {
        state.mouseX = null;
        state.mouseY = null;
        state.hoveredId = null;
        state.isDragging = false;
        canvas.style.cursor = 'default';
        scheduleCanvasDraw();
      });

      canvas.addEventListener('click', (e) => {
        if (state.dragMoved) return;
        const rect = canvas.getBoundingClientRect();
        const hit = findNodeAt(e.clientX - rect.left, e.clientY - rect.top);
        if (hit) {
          focusEntity(hit.item.id, true);
        } else if (state.selectedId) {
          state.selectedId = null;
          syncAllPanels();
          scheduleCanvasDraw();
        }
      });

      canvas.addEventListener('dblclick', () => {
        state.zoom = 1.0;
        state.panX = 0;
        state.panY = 0;
        scheduleCanvasDraw();
      });

      canvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
          state.zoom = Math.max(0.6, Math.min(4.0, Number((state.zoom * factor).toFixed(3))));
          scheduleCanvasDraw();
        },
        { passive: false }
      );
    }

    // Inspector & Bottom tabs
    document.querySelectorAll('.rrg-insp-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchInspectorTab(tab.dataset.rrgInsptab));
    });
    document.querySelectorAll('[data-rrg-btab]').forEach((tab) => {
      tab.addEventListener('click', () => switchBottomTab(tab.dataset.rrgBtab));
    });

    // Money Flow Matrix view switcher & manual refresh
    document.querySelectorAll('[data-rrg-mf-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.moneyFlowView = btn.dataset.rrgMfView === 'sectors' ? 'sectors' : 'caps';
        document.querySelectorAll('[data-rrg-mf-view]').forEach((b) => {
          b.classList.toggle('active', b.dataset.rrgMfView === state.moneyFlowView);
        });
        renderMoneyFlowPanel();
      });
    });
    document.getElementById('btn-rrg-mf-refresh')?.addEventListener('click', () => {
      loadMoneyFlowData(true, { notify: true });
    });

    // Clickable FRESH CROSSINGS KPI card -> jump to Sweet-Spot & Transitions tab (pre-filtered to Fresh if any exist on current bar)
    const crossKpiCard = document.getElementById('rrg-kpi-card-crossings');
    if (crossKpiCard) {
      const openTransitionsTab = () => {
        const hasFresh = state.transitions.some((t) => t.frameIdx === state.currentFrameIdx);
        const filterSel = document.getElementById('rrg-trans-type-filter');
        state.transTypeFilter = hasFresh ? 'FRESH' : 'all';
        if (filterSel) filterSel.value = state.transTypeFilter;
        syncTransitionsTab();
        switchBottomTab('transitions');
        document.getElementById('rrg-btab-pane-transitions')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };
      crossKpiCard.addEventListener('click', openTransitionsTab);
      crossKpiCard.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openTransitionsTab();
        }
      });
    }

    // Rotation Matrix search, sort, show-all, CSV export
    document.getElementById('rrg-matrix-search')?.addEventListener('input', (e) => {
      state.matrixSearch = e.target.value || '';
      syncRotationMatrix();
    });
    document.querySelectorAll('#view-rrg th[data-rrg-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const col = th.dataset.rrgSort;
        if (state.matrixSort.col === col) state.matrixSort.dir *= -1;
        else {
          state.matrixSort.col = col;
          state.matrixSort.dir = col === 'name' ? 1 : -1;
        }
        syncRotationMatrix();
      });
    });
    document.getElementById('btn-rrg-show-all-trails')?.addEventListener('click', () => {
      state.hiddenIds.clear();
      computeScaleBounds();
      syncAllPanels();
      scheduleCanvasDraw();
    });
    document.getElementById('btn-rrg-export-csv')?.addEventListener('click', exportMatrixCsv);

    // Transition filter
    document.getElementById('rrg-trans-type-filter')?.addEventListener('change', (e) => {
      state.transTypeFilter = e.target.value || 'all';
      syncTransitionsTab();
    });

    // Delegated click handler inside #view-rrg for dynamic lists, table actions, heatmap & transitions
    viewRoot.addEventListener('click', (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;

      // Visibility eye toggle
      const visBtn = target.closest('[data-rrg-toggle-vis]');
      if (visBtn) {
        e.stopPropagation();
        const id = visBtn.getAttribute('data-rrg-toggle-vis');
        if (state.hiddenIds.has(id)) state.hiddenIds.delete(id);
        else state.hiddenIds.add(id);
        computeScaleBounds();
        syncRotationMatrix();
        syncHeaderAndContext();
        scheduleCanvasDraw();
        return;
      }

      // Contextual action buttons
      const actBtn = target.closest('[data-rrg-act]');
      if (actBtn) {
        e.stopPropagation();
        const act = actBtn.getAttribute('data-rrg-act');
        const val = actBtn.getAttribute('data-val') || '';
        if (act === 'theme-brief') {
          if (typeof window.openRrgThemeBrief === 'function') {
            const frame = getCurrentFrame();
            const item = frame?.items?.find((i) => !i.isStock && i.sector === val) || null;
            window.openRrgThemeBrief(val, {
              benchmark: state.benchmark,
              timeframe: state.timeframe,
              item
            });
          }
        } else if (act === 'drill-sector') {
          drillIntoSectorStocks(val);
        } else if (act === 'open-screener') {
          if (typeof window.navigateToScreenerWithSector === 'function') {
            window.navigateToScreenerWithSector(val, 'RRG Rotation');
          }
        } else if (act === 'inspect-drawer') {
          if (typeof window.closeTradeDrawer === 'function') {
            window.closeTradeDrawer();
          }
          if (typeof window.openAstryxInspector === 'function') {
            const frame = getCurrentFrame();
            const item = frame?.items?.find((i) => i.id === val) || null;
            const snap = item
              ? { ticker: item.id, symbol: item.id, sector: item.sector, close: item.close }
              : { ticker: val, symbol: val };
            window.openAstryxInspector(val, snap);
          } else if (typeof window.openTradeDrawerFromRRG === 'function') {
            window.openTradeDrawerFromRRG(val);
          }
        } else if (act === 'trade-drawer') {
          if (typeof window.closeAstryxInspector === 'function') {
            window.closeAstryxInspector(true);
          }
          if (typeof window.openTradeDrawerFromRRG === 'function') {
            window.openTradeDrawerFromRRG(val);
          } else if (typeof window.openTradeDrawer === 'function') {
            window.openTradeDrawer(val);
          }
        } else if (act === 'open-chart') {
          if (typeof window.openTradingView === 'function') window.openTradingView(val);
        } else if (act === 'add-wl') {
          if (typeof window.addToWatchlist === 'function') window.addToWatchlist(val, e);
        }
        return;
      }

      // Jump to transition frame
      const jumpRow = target.closest('[data-rrg-jump-frame]');
      if (jumpRow) {
        const fIdx = parseInt(jumpRow.getAttribute('data-rrg-jump-frame'), 10);
        const jumpId = jumpRow.getAttribute('data-rrg-jump-id');
        stopPlayback();
        state.selectedId = jumpId;
        setFrameIndex(fIdx, false);
        switchInspectorTab('inspector');
        document.getElementById('rrg-canvas-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      // Focus item from inspector lists / matrix / sweet-spot radar
      const focusEl = target.closest('[data-rrg-focus]');
      if (focusEl) {
        focusEntity(focusEl.getAttribute('data-rrg-focus'), true);
        return;
      }

      // Money Flow retry button
      if (target.closest('[data-rrg-mf-retry]')) {
        loadMoneyFlowData(true);
        return;
      }

      // Money Flow sector row click -> focus that sector on RRG canvas
      const mfSecRow = target.closest('[data-rrg-mf-sector]');
      if (mfSecRow) {
        const sec = mfSecRow.getAttribute('data-rrg-mf-sector');
        if (sec) {
          if (state.mode !== 'sectors') {
            switchMode('sectors', { selectId: sec });
          } else {
            focusEntity(sec, true);
          }
          document.getElementById('rrg-canvas-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      // Sector heatmap tile click
      const tile = target.closest('[data-rrg-heatmap-sector]');
      if (tile) {
        const sec = tile.getAttribute('data-rrg-heatmap-sector');
        if (state.mode === 'stocks') {
          drillIntoSectorStocks(sec);
        } else {
          focusEntity(sec, true);
          document.getElementById('rrg-canvas-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    });

    // Sector heatmap & Money Flow sector row hover -> live trail highlight on canvas
    viewRoot.addEventListener('mouseover', (e) => {
      const el = e.target instanceof Element ? e.target.closest('[data-rrg-heatmap-sector], [data-rrg-mf-sector]') : null;
      if (el && state.mode === 'sectors') {
        const sec = el.getAttribute('data-rrg-heatmap-sector') || el.getAttribute('data-rrg-mf-sector');
        if (sec && state.hoveredId !== sec) {
          state.hoveredId = sec;
          scheduleCanvasDraw();
        }
      }
    });
    viewRoot.addEventListener('mouseout', (e) => {
      const el = e.target instanceof Element ? e.target.closest('[data-rrg-heatmap-sector], [data-rrg-mf-sector]') : null;
      if (el && state.mode === 'sectors' && state.hoveredId) {
        const nextEl = e.relatedTarget instanceof Element ? e.relatedTarget.closest('[data-rrg-heatmap-sector], [data-rrg-mf-sector]') : null;
        if (nextEl === el) return;
        state.hoveredId = null;
        scheduleCanvasDraw();
      }
    });

    // ResizeObserver for crisp high-DPI redraws whenever view becomes visible or resizes
    const stage = document.getElementById('rrg-canvas-stage');
    if (stage && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (state.frames.length) scheduleCanvasDraw();
      });
      ro.observe(stage);
    }

    // Live theme switch listener (Dark <-> Daylight Slate)
    if (typeof MutationObserver !== 'undefined' && document.body) {
      const themeObs = new MutationObserver(() => {
        if (state.frames.length) {
          scheduleCanvasDraw();
          syncInspectorPanel();
        }
      });
      themeObs.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'data-astryx-theme'] });
    }
  }

  // --- Public & Backward-Compatible Global Hooks ---
  function renderRRG() {
    bindEvents();
    if (!state.hasLoadedOnce && !state.isLoading) {
      loadTerminalData({ resetView: true });
    } else {
      syncAllPanels();
      scheduleCanvasDraw();
    }
    if (!state.moneyFlow && !state.moneyFlowLoading) {
      loadMoneyFlowData(false);
    }
    window.rrgRotational?.ensureLoaded?.();
  }

  function loadRRGHistory(weeks) {
    bindEvents();
    if (weeks && !isNaN(weeks)) {
      state.windowSize = Number(weeks);
    }
    return loadTerminalData({ resetView: false });
  }

  window.renderRRG = renderRRG;
  window.loadRRGHistory = loadRRGHistory;
  window.renderSectorHeatmap = renderSectorHeatmap;
  window.selectSectorFromHeatmap = function (sectorName) {
    bindEvents();
    if (state.mode === 'stocks') drillIntoSectorStocks(sectorName);
    else focusEntity(sectorName, true);
  };
  window.filterBySectorHeatmap = function (sectorName) {
    bindEvents();
    drillIntoSectorStocks(sectorName);
  };
  window.clearRRGSectorFilter = function () {
    bindEvents();
    switchMode('sectors');
  };
  window.pivotRRGToStocksFilter = function () {
    bindEvents();
    drillIntoSectorStocks(state.selectedId || state.cohortSector);
  };
  window.clearSelectedSectorDetail = function () {
    state.selectedId = null;
    syncAllPanels();
    scheduleCanvasDraw();
  };
  window.rrgTerminal = {
    state,
    loadTerminalData,
    loadMoneyFlowData,
    switchMode,
    switchTimeframe,
    switchBottomTab,
    drillIntoSectorStocks,
    focusEntity,
    scheduleCanvasDraw,
    exportMatrixCsv
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }
})();
