/**
 * Interactive NSE Market Map (Finviz-Style Sector & Stock Treemap)
 * - Uses D3 v7 squarified treemap layout (treemapSquarify)
 * - Universes: Nifty 500 (default), Nifty 50, All NSE
 * - Size By: Market Cap, Turnover
 * - Color By: % Change (1D / 1W / 1M / 3M), RVOL, MCS Score
 * - Overlay Filter: All, EP, Bull Snort, Watchlist (+ Focus Matches toggle)
 * - Click sector header to drill down; click stock tile to open MomentumCharts with peer queue
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'ms_market_map_prefs_v1';
  const CLIENT_TTL_MS = 3 * 60 * 1000;

  const PERF_SCALES = {
    '1d': { max: 3.0, ticks: ['-3%', '-2%', '-1%', '0%', '+1%', '+2%', '+3%'], label: '1D' },
    '1w': { max: 7.0, ticks: ['-7%', '-4.5%', '-2%', '0%', '+2%', '+4.5%', '+7%'], label: '1W' },
    '1m': { max: 15.0, ticks: ['-15%', '-10%', '-5%', '0%', '+5%', '+10%', '+15%'], label: '1M' },
    '3m': { max: 25.0, ticks: ['-25%', '-16%', '-8%', '0%', '+8%', '+16%', '+25%'], label: '3M' }
  };

  const state = {
    initialized: false,
    loading: false,
    lastFetchedAt: 0,
    meta: null,
    stocks: [],
    stockBySym: new Map(),
    universe: 'nifty500',      // 'nifty500' | 'nifty50' | 'all'
    sizeBy: 'marketCap',       // 'marketCap' | 'turnover'
    colorBy: 'perf',           // 'perf' | 'rvol' | 'mcs'
    timeframe: '1d',           // '1d' | '1w' | '1m' | '3m'
    overlay: 'all',            // 'all' | 'ep' | 'bullSnort' | 'watchlist'
    focusOverlayOnly: false,
    activeSector: null,
    currentSectorMap: new Map(),
    hoveredSym: null,
    resizeObserver: null,
    resizeTimer: null,
    themeObserver: null
  };

  const els = {};

  function isLightTheme() {
    return document.body.getAttribute('data-theme') === 'light' ||
      document.documentElement.getAttribute('data-theme') === 'light';
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (['nifty500', 'nifty50', 'all'].includes(p.universe)) state.universe = p.universe;
      if (['marketCap', 'turnover'].includes(p.sizeBy)) state.sizeBy = p.sizeBy;
      if (['perf', 'rvol', 'mcs'].includes(p.colorBy)) state.colorBy = p.colorBy;
      if (['1d', '1w', '1m', '3m'].includes(p.timeframe)) state.timeframe = p.timeframe;
    } catch (_) {
      // ignore storage errors
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        universe: state.universe,
        sizeBy: state.sizeBy,
        colorBy: state.colorBy,
        timeframe: state.timeframe
      }));
    } catch (_) {
      // ignore storage errors
    }
  }

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getPerfVal(st, tf) {
    const key = tf === '1w' ? 'w1' : tf === '1m' ? 'm1' : tf === '3m' ? 'm3' : 'd1';
    const v = st[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  function getSizeVal(st) {
    if (state.sizeBy === 'turnover') {
      return st.tv > 0 ? st.tv : Math.max(0.05, (st.mc || 1) * 0.0005);
    }
    return st.mc > 0 ? st.mc : Math.max(1, (st.tv || 0.1) * 10);
  }

  function getColorMetricVal(st) {
    if (state.colorBy === 'rvol') {
      return typeof st.rv === 'number' && Number.isFinite(st.rv) ? st.rv : null;
    }
    if (state.colorBy === 'mcs') {
      return typeof st.mcs === 'number' && Number.isFinite(st.mcs) ? st.mcs : null;
    }
    return getPerfVal(st, state.timeframe);
  }

  function matchesOverlay(st) {
    if (state.overlay === 'ep') return Boolean(st.ep);
    if (state.overlay === 'bullSnort') return Boolean(st.bs);
    if (state.overlay === 'watchlist') return Boolean(st.wl);
    return true;
  }

  function formatPct(val, showSign) {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    const sign = showSign !== false && val > 0 ? '+' : '';
    const digits = Math.abs(val) >= 100 ? 0 : Math.abs(val) >= 10 ? 1 : 2;
    return `${sign}${val.toFixed(digits)}%`;
  }

  function formatCompactMetric(st) {
    const val = getColorMetricVal(st);
    if (val === null) return '—';
    if (state.colorBy === 'rvol') return `${val.toFixed(1)}x`;
    if (state.colorBy === 'mcs') return `${Math.round(val)}`;
    const sign = val > 0 ? '+' : '';
    const digits = Math.abs(val) >= 20 ? 1 : 2;
    return `${sign}${val.toFixed(digits)}%`;
  }

  function formatCrores(cr) {
    if (!Number.isFinite(cr) || cr <= 0) return '—';
    if (cr >= 100000) return `₹${(cr / 100000).toFixed(2)}L Cr`;
    if (cr >= 1000) return `₹${(cr / 1000).toFixed(1)}K Cr`;
    if (cr >= 10) return `₹${Math.round(cr).toLocaleString('en-IN')} Cr`;
    return `₹${cr.toFixed(1)} Cr`;
  }

  function formatPrice(px) {
    if (!Number.isFinite(px) || px <= 0) return '—';
    if (px >= 1000) return `₹${Math.round(px).toLocaleString('en-IN')}`;
    return `₹${px.toFixed(2)}`;
  }

  // ── Calibrated Finviz Color Scales (Dark + Dedicated Light Mode Ramps) ───
  function lerpRgbArr(c1, c2, t) {
    const k = Math.max(0, Math.min(1, t));
    return [
      Math.round(c1[0] + (c2[0] - c1[0]) * k),
      Math.round(c1[1] + (c2[1] - c1[1]) * k),
      Math.round(c1[2] + (c2[2] - c1[2]) * k)
    ];
  }

  function rgbStr(arr) {
    return `rgb(${arr[0]}, ${arr[1]}, ${arr[2]})`;
  }

  function rgbLuminance(arr) {
    const lin = arr.map(v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  }

  function buildTileStyle(rgb, lightTextHex, darkTextHex) {
    const lum = rgbLuminance(rgb);
    const useDark = lum > 0.34;
    return {
      bg: rgbStr(rgb),
      darkText: useDark,
      textColor: useDark ? (darkTextHex || '#0f172a') : (lightTextHex || '#ffffff')
    };
  }

  function readThemeRgb(varName, fallback) {
    try {
      const target = document.body || document.documentElement;
      const raw = getComputedStyle(target).getPropertyValue(varName).trim();
      const hex = raw.match(/^#([0-9a-f]{6})$/i);
      if (hex) {
        const h = hex[1];
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
      }
      const rgb = raw.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    } catch (_) {}
    return fallback;
  }

  function liftRgb(rgb, delta) {
    return [
      Math.max(0, Math.min(255, Math.round(rgb[0] + delta))),
      Math.max(0, Math.min(255, Math.round(rgb[1] + delta))),
      Math.max(0, Math.min(255, Math.round(rgb[2] + delta)))
    ];
  }

  function getDarkNeutralRgb() {
    return liftRgb(readThemeRgb('--surface-card', [28, 36, 48]), 20);
  }

  function computeTileColor(val) {
    const light = isLightTheme();
    const themeNeutral = light ? null : getDarkNeutralRgb();

    if (val === null || val === undefined || !Number.isFinite(val)) {
      return light
        ? { bg: '#e2e8f0', darkText: true, textColor: '#334155' }
        : { bg: rgbStr(liftRgb(themeNeutral, -6)), darkText: false, textColor: '#e2e8f0' };
    }

    if (state.colorBy === 'perf') {
      const cap = (PERF_SCALES[state.timeframe] || PERF_SCALES['1d']).max;
      const ratio = Math.max(-1, Math.min(1, val / cap));

      if (light) {
        // Dedicated Daylight Slate ramp: crisp neutral slate -> fresh mint/rose -> vibrant emerald/crimson
        if (Math.abs(ratio) < 0.035) {
          return { bg: '#e2e8f0', darkText: true, textColor: '#1e293b' };
        }
        if (ratio > 0) {
          let rgb;
          if (ratio < 0.28) {
            rgb = lerpRgbArr([209, 250, 229], [134, 239, 172], (ratio - 0.035) / 0.245);
          } else if (ratio < 0.62) {
            rgb = lerpRgbArr([74, 222, 128], [22, 163, 74], (ratio - 0.28) / 0.34);
          } else {
            rgb = lerpRgbArr([22, 163, 74], [21, 128, 61], (ratio - 0.62) / 0.38);
          }
          return buildTileStyle(rgb, '#ffffff', '#052e16');
        } else {
          const mag = -ratio;
          let rgb;
          if (mag < 0.28) {
            rgb = lerpRgbArr([255, 228, 230], [253, 164, 175], (mag - 0.035) / 0.245);
          } else if (mag < 0.62) {
            rgb = lerpRgbArr([248, 113, 113], [220, 38, 38], (mag - 0.28) / 0.34);
          } else {
            rgb = lerpRgbArr([220, 38, 38], [185, 28, 28], (mag - 0.62) / 0.38);
          }
          return buildTileStyle(rgb, '#ffffff', '#7f1d1d');
        }
      }

      // Dark terminal Finviz ramp anchored to active theme surface
      const neutralRgb = themeNeutral;
      if (Math.abs(ratio) < 0.04) {
        return { bg: rgbStr(neutralRgb), darkText: false, textColor: '#f1f5f9' };
      }
      if (ratio > 0) {
        const midGreen = [22, 130, 74];
        const brightGreen = [34, 197, 94];
        const rgb = ratio < 0.55
          ? lerpRgbArr(neutralRgb, midGreen, ratio / 0.55)
          : lerpRgbArr(midGreen, brightGreen, (ratio - 0.55) / 0.45);
        return { bg: rgbStr(rgb), darkText: false, textColor: '#ffffff' };
      } else {
        const mag = -ratio;
        const midRed = [175, 42, 47];
        const brightRed = [220, 38, 38];
        const rgb = mag < 0.55
          ? lerpRgbArr(neutralRgb, midRed, mag / 0.55)
          : lerpRgbArr(midRed, brightRed, (mag - 0.55) / 0.45);
        return { bg: rgbStr(rgb), darkText: false, textColor: '#ffffff' };
      }
    }

    if (state.colorBy === 'rvol') {
      if (light) {
        if (val <= 0.75) return { bg: '#e2e8f0', darkText: true, textColor: '#334155' };
        if (val <= 1.35) return buildTileStyle(lerpRgbArr([224, 242, 254], [125, 211, 252], (val - 0.75) / 0.6), '#ffffff', '#0c4a6e');
        if (val <= 2.3) return buildTileStyle(lerpRgbArr([56, 189, 248], [2, 132, 199], (val - 1.35) / 0.95), '#ffffff', '#0c4a6e');
        if (val <= 3.5) return buildTileStyle(lerpRgbArr([253, 230, 138], [245, 158, 11], (val - 2.3) / 1.2), '#ffffff', '#451a03');
        return buildTileStyle(lerpRgbArr([245, 158, 11], [217, 119, 6], Math.min(1, (val - 3.5) / 1.5)), '#ffffff', '#451a03');
      }
      const c0 = liftRgb(themeNeutral, -8);
      const c1 = [30, 64, 108];
      const c2 = [14, 116, 144];
      const c3 = [217, 119, 6];
      const c4 = [245, 158, 11];
      if (val <= 0.75) return { bg: rgbStr(c0), darkText: false, textColor: '#cbd5e1' };
      if (val <= 1.25) return { bg: rgbStr(lerpRgbArr(c0, c1, (val - 0.75) / 0.5)), darkText: false, textColor: '#ffffff' };
      if (val <= 2.2) return { bg: rgbStr(lerpRgbArr(c1, c2, (val - 1.25) / 0.95)), darkText: false, textColor: '#ffffff' };
      if (val <= 3.5) return { bg: rgbStr(lerpRgbArr(c2, c3, (val - 2.2) / 1.3)), darkText: false, textColor: '#ffffff' };
      return buildTileStyle(lerpRgbArr(c3, c4, Math.min(1, (val - 3.5) / 1.5)), '#ffffff', '#1e1b0a');
    }

    // MCS Score (0 -> 100)
    if (light) {
      if (val < 40) return { bg: '#e2e8f0', darkText: true, textColor: '#334155' };
      if (val < 62) return buildTileStyle(lerpRgbArr([219, 234, 254], [96, 165, 250], (val - 40) / 22), '#ffffff', '#1e3a8a');
      if (val < 78) return buildTileStyle(lerpRgbArr([59, 130, 246], [29, 78, 216], (val - 62) / 16), '#ffffff', '#1e3a8a');
      return buildTileStyle(lerpRgbArr([22, 163, 74], [5, 150, 105], Math.min(1, (val - 78) / 16)), '#ffffff', '#052e16');
    }
    const s0 = liftRgb(themeNeutral, -4);
    const s1 = [30, 64, 175];
    const s2 = [21, 128, 61];
    const s3 = [16, 185, 129];
    if (val < 40) return { bg: rgbStr(s0), darkText: false, textColor: '#cbd5e1' };
    if (val < 65) return { bg: rgbStr(lerpRgbArr(s0, s1, (val - 40) / 25)), darkText: false, textColor: '#ffffff' };
    if (val < 82) return { bg: rgbStr(lerpRgbArr(s1, s2, (val - 65) / 17)), darkText: false, textColor: '#ffffff' };
    return { bg: rgbStr(lerpRgbArr(s2, s3, Math.min(1, (val - 82) / 14))), darkText: false, textColor: '#ffffff' };
  }

  function renderLegend() {
    if (!els.legend) return;
    let steps = [];
    if (state.colorBy === 'perf') {
      const cfg = PERF_SCALES[state.timeframe] || PERF_SCALES['1d'];
      const vals = [-cfg.max, -cfg.max * 0.55, -cfg.max * 0.2, 0, cfg.max * 0.2, cfg.max * 0.55, cfg.max];
      steps = vals.map((v, idx) => {
        const c = computeTileColor(v);
        return { label: cfg.ticks[idx], bg: c.bg, darkText: c.darkText, textColor: c.textColor };
      });
    } else if (state.colorBy === 'rvol') {
      const pts = [
        { v: 0.5, label: '0.5x' },
        { v: 1.0, label: '1.0x' },
        { v: 1.8, label: '1.8x' },
        { v: 2.8, label: '2.8x' },
        { v: 4.0, label: '4.0x+' }
      ];
      steps = pts.map(pt => {
        const c = computeTileColor(pt.v);
        return { label: pt.label, bg: c.bg, darkText: c.darkText, textColor: c.textColor };
      });
    } else {
      const pts = [
        { v: 30, label: '<40' },
        { v: 55, label: '55' },
        { v: 70, label: '70' },
        { v: 82, label: '82' },
        { v: 92, label: '90+' }
      ];
      steps = pts.map(pt => {
        const c = computeTileColor(pt.v);
        return { label: pt.label, bg: c.bg, darkText: c.darkText, textColor: c.textColor };
      });
    }

    els.legend.innerHTML = steps.map(s =>
      `<span class="mm-legend-step${s.darkText ? ' is-dark-text' : ''}" style="background:${s.bg};color:${s.textColor || ''}">${s.label}</span>`
    ).join('');
  }

  // ── Data Filtering & Sector Aggregation ──────────────────────────────────
  function getUniverseStocks() {
    if (state.universe === 'nifty50') return state.stocks.filter(s => s.n50);
    if (state.universe === 'nifty500') return state.stocks.filter(s => s.n500);
    return state.stocks;
  }

  function computeSectorWeightedMetric(list) {
    let wSum = 0;
    let totalW = 0;
    for (const st of list) {
      const v = getColorMetricVal(st);
      if (v === null) continue;
      const w = getSizeVal(st);
      wSum += v * w;
      totalW += w;
    }
    return totalW > 0 ? wSum / totalW : null;
  }

  function updateSummaryStrip(universeList, sectorSummaries) {
    const tfLabel = (PERF_SCALES[state.timeframe] || PERF_SCALES['1d']).label;
    const univLabel = state.universe === 'nifty50' ? 'Nifty 50' : state.universe === 'nifty500' ? 'Nifty 500' : 'All NSE';
    const sizeLabel = state.sizeBy === 'turnover' ? 'Turnover' : 'Market Cap';
    const colorLabel = state.colorBy === 'rvol' ? 'RVOL' : state.colorBy === 'mcs' ? 'MCS Score' : `${tfLabel} % Change`;

    if (els.subtitleMeta) {
      els.subtitleMeta.textContent = `${univLabel} (${universeList.length}) · ${sizeLabel} · ${colorLabel}`;
    }

    let adv = 0;
    let dec = 0;
    let totalTurnover = 0;
    for (const st of universeList) {
      const p = getPerfVal(st, state.timeframe);
      if (p !== null) {
        if (p > 0) adv++;
        else if (p < 0) dec++;
      }
      totalTurnover += st.tv || 0;
    }

    const totalMoved = adv + dec;
    const advPct = totalMoved > 0 ? Math.round((adv / totalMoved) * 100) : 50;

    if (els.statBreadth) {
      els.statBreadth.textContent = `${adv} ▲ / ${dec} ▼`;
    }
    if (els.breadthAdvBar) {
      els.breadthAdvBar.style.width = `${advPct}%`;
    }

    const aggMetric = computeSectorWeightedMetric(universeList);
    if (els.statMetricLbl) {
      els.statMetricLbl.textContent = state.colorBy === 'rvol' ? 'Wtd RVOL' : state.colorBy === 'mcs' ? 'Wtd MCS' : `Wtd ${tfLabel}`;
    }
    if (els.statMetricVal) {
      els.statMetricVal.classList.remove('is-pos', 'is-neg');
      if (aggMetric === null) {
        els.statMetricVal.textContent = '—';
      } else if (state.colorBy === 'rvol') {
        els.statMetricVal.textContent = `${aggMetric.toFixed(2)}x`;
      } else if (state.colorBy === 'mcs') {
        els.statMetricVal.textContent = `${aggMetric.toFixed(1)}`;
      } else {
        els.statMetricVal.textContent = formatPct(aggMetric, true);
        if (aggMetric > 0) els.statMetricVal.classList.add('is-pos');
        else if (aggMetric < 0) els.statMetricVal.classList.add('is-neg');
      }
    }

    if (els.statTurnover) {
      els.statTurnover.textContent = formatCrores(totalTurnover);
    }

    // Leading & Lagging sectors (require at least 2 constituents unless Nifty 50)
    const minCount = state.universe === 'nifty50' ? 1 : 2;
    const ranked = sectorSummaries
      .filter(s => s.metric !== null && s.count >= minCount)
      .sort((a, b) => b.metric - a.metric);

    const top = ranked[0] || null;
    const lag = ranked.length > 1 ? ranked[ranked.length - 1] : null;

    if (els.statTopSector) {
      els.statTopSector.classList.remove('is-pos', 'is-neg');
      if (top) {
        const valText = state.colorBy === 'rvol' ? `${top.metric.toFixed(1)}x` : state.colorBy === 'mcs' ? `${Math.round(top.metric)}` : formatPct(top.metric, true);
        els.statTopSector.textContent = `${top.name} ${valText}`;
        els.statTopSector.dataset.sector = top.name;
        if (state.colorBy === 'perf' && top.metric >= 0) els.statTopSector.classList.add('is-pos');
      } else {
        els.statTopSector.textContent = '—';
        delete els.statTopSector.dataset.sector;
      }
    }

    if (els.statLagSector) {
      els.statLagSector.classList.remove('is-pos', 'is-neg');
      if (lag) {
        const valText = state.colorBy === 'rvol' ? `${lag.metric.toFixed(1)}x` : state.colorBy === 'mcs' ? `${Math.round(lag.metric)}` : formatPct(lag.metric, true);
        els.statLagSector.textContent = `${lag.name} ${valText}`;
        els.statLagSector.dataset.sector = lag.name;
        if (state.colorBy === 'perf' && lag.metric < 0) els.statLagSector.classList.add('is-neg');
      } else {
        els.statLagSector.textContent = '—';
        delete els.statLagSector.dataset.sector;
      }
    }
  }

  function syncToolbarUI() {
    const syncGroup = (container, val) => {
      if (!container) return;
      container.querySelectorAll('.mm-seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === val);
      });
    };

    syncGroup(els.ctrlUniverse, state.universe);
    syncGroup(els.ctrlSize, state.sizeBy);
    syncGroup(els.ctrlColor, state.colorBy);
    syncGroup(els.ctrlTimeframe, state.timeframe);
    syncGroup(els.ctrlOverlay, state.overlay);

    if (els.groupTimeframe) {
      els.groupTimeframe.classList.toggle('is-subdued', state.colorBy !== 'perf');
    }

    const overlayActive = state.overlay !== 'all';
    if (els.focusMatchesBtn) {
      els.focusMatchesBtn.style.display = overlayActive ? 'inline-flex' : 'none';
      els.focusMatchesBtn.classList.toggle('active', state.focusOverlayOnly);
    }
    if (els.overlayMatchCount) {
      els.overlayMatchCount.style.display = overlayActive ? 'inline' : 'none';
    }
  }

  function renderSkeleton() {
    if (!els.canvas) return;
    let html = '<div class="mm-skeleton-grid">';
    for (let i = 0; i < 6; i++) {
      html += `
        <div class="mm-skel-sector">
          <div class="mm-skel-bar"></div>
          <div class="mm-skel-tile"></div>
          <div class="mm-skel-tile"></div>
          <div class="mm-skel-tile"></div>
          <div class="mm-skel-tile"></div>
        </div>`;
    }
    html += '</div>';
    els.canvas.innerHTML = html;
  }

  function showEmptyState(title, sub) {
    if (els.emptyTitle) els.emptyTitle.textContent = title;
    if (els.emptySub) els.emptySub.textContent = sub;
    if (els.emptyState) els.emptyState.style.display = 'flex';
    if (els.canvas) els.canvas.innerHTML = '';
  }

  function hideEmptyState() {
    if (els.emptyState) els.emptyState.style.display = 'none';
  }

  // ── Core Squarified Treemap Render Engine (D3 v7) ────────────────────────
  function renderTreemap(animateTransition) {
    if (!els.canvas || !window.d3) return;
    syncToolbarUI();
    renderLegend();

    const universeList = getUniverseStocks();
    const overlayActive = state.overlay !== 'all';

    // Count overlay matches in active universe (and sector if drilled down)
    const matchPool = state.activeSector
      ? universeList.filter(s => s.sec === state.activeSector)
      : universeList;
    const matchCount = overlayActive ? matchPool.filter(matchesOverlay).length : universeList.length;

    if (overlayActive && els.overlayMatchCount) {
      const ovName = state.overlay === 'ep' ? 'EP' : state.overlay === 'bullSnort' ? 'Bull Snort' : 'Watchlist';
      els.overlayMatchCount.textContent = `${matchCount} ${ovName}`;
    }

    // Group entire universe by sector for accurate breadth & summary strip
    const fullSectorMap = new Map();
    for (const st of universeList) {
      if (!fullSectorMap.has(st.sec)) fullSectorMap.set(st.sec, []);
      fullSectorMap.get(st.sec).push(st);
    }

    const sectorSummaries = [];
    fullSectorMap.forEach((list, name) => {
      list.sort((a, b) => getSizeVal(b) - getSizeVal(a));
      sectorSummaries.push({
        name,
        count: list.length,
        metric: computeSectorWeightedMetric(list),
        turnover: list.reduce((acc, s) => acc + (s.tv || 0), 0)
      });
    });

    updateSummaryStrip(universeList, sectorSummaries);

    // Build working stock list for treemap
    let workingList = universeList;
    if (state.activeSector) {
      workingList = fullSectorMap.get(state.activeSector) || [];
      if (workingList.length === 0) {
        state.activeSector = null;
        workingList = universeList;
      }
    }

    if (overlayActive && state.focusOverlayOnly) {
      workingList = workingList.filter(matchesOverlay);
    }

    // Update sector drilldown breadcrumb bar
    if (els.drilldownBar) {
      if (state.activeSector) {
        const secStocks = fullSectorMap.get(state.activeSector) || [];
        const secRet = computeSectorWeightedMetric(secStocks);
        const secAdv = secStocks.filter(s => (getPerfVal(s, state.timeframe) ?? 0) > 0).length;
        const secDec = secStocks.filter(s => (getPerfVal(s, state.timeframe) ?? 0) < 0).length;
        const secTv = secStocks.reduce((a, b) => a + (b.tv || 0), 0);
        const retStr = secRet === null ? '—' : state.colorBy === 'rvol' ? `${secRet.toFixed(2)}x` : state.colorBy === 'mcs' ? `MCS ${secRet.toFixed(1)}` : formatPct(secRet, true);

        els.drilldownBar.style.display = 'flex';
        if (els.drillSectorName) els.drillSectorName.textContent = state.activeSector;
        if (els.drillSectorMeta) {
          els.drillSectorMeta.textContent = `${secStocks.length} stocks · ${secAdv}▲/${secDec}▼ · ${retStr} · ${formatCrores(secTv)}`;
        }
      } else {
        els.drilldownBar.style.display = 'none';
      }
    }

    if (workingList.length === 0) {
      const ovName = state.overlay === 'ep' ? 'EP' : state.overlay === 'bullSnort' ? 'Bull Snort' : 'Watchlist';
      showEmptyState(
        overlayActive ? `No ${ovName} matches in this selection` : 'No stocks available',
        overlayActive
          ? `None of the stocks in ${state.activeSector ? state.activeSector : (state.universe === 'nifty50' ? 'Nifty 50' : 'Nifty 500')} currently have an active ${ovName} flag.`
          : 'Click Refresh to reload the live NSE dataset.'
      );
      return;
    }

    hideEmptyState();

    const width = els.canvas.clientWidth;
    const height = els.canvas.clientHeight;
    if (width < 40 || height < 40) return;

    if (animateTransition) {
      els.canvas.classList.add('is-transitioning');
    }

    // Group workingList by sector for layout
    state.currentSectorMap = new Map();
    for (const st of workingList) {
      if (!state.currentSectorMap.has(st.sec)) state.currentSectorMap.set(st.sec, []);
      state.currentSectorMap.get(st.sec).push(st);
    }

    const d3 = window.d3;
    const frag = document.createDocumentFragment();

    if (state.activeSector) {
      // Single-sector drilled-in treemap (all constituents shown at full scale)
      const sectorList = workingList.slice().sort((a, b) => getSizeVal(b) - getSizeVal(a));
      const rootData = {
        name: state.activeSector,
        children: sectorList.map(st => ({ stock: st, value: getSizeVal(st) }))
      };
      const root = d3.hierarchy(rootData)
        .sum(d => d.value || 0)
        .sort((a, b) => (b.value || 0) - (a.value || 0));

      d3.treemap()
        .size([width, height])
        .tile(d3.treemapSquarify.ratio(1.18))
        .paddingOuter(2)
        .paddingInner(2)
        .round(true)(root);

      for (const leaf of root.leaves()) {
        const el = createTileNode(leaf, overlayActive);
        if (el) frag.appendChild(el);
      }
    } else {
      // Multi-sector treemap (All NSE top-level caps micro-dust per sector at 55 tiles to stay 60fps;
      // drilling into any sector immediately reveals 100% of its constituents)
      const isAllNse = state.universe === 'all' && !state.focusOverlayOnly;
      const perSectorCap = isAllNse ? 55 : 500;

      const sectorChildren = [];
      state.currentSectorMap.forEach((list, secName) => {
        list.sort((a, b) => getSizeVal(b) - getSizeVal(a));
        const kept = list.slice(0, perSectorCap);
        // Ensure highlighted overlay matches are never dropped by per-sector cap
        if (overlayActive && list.length > perSectorCap) {
          const keptSet = new Set(kept.map(x => x.s));
          for (let i = perSectorCap; i < list.length; i++) {
            if (matchesOverlay(list[i]) && !keptSet.has(list[i].s)) {
              kept.push(list[i]);
            }
          }
        }
        sectorChildren.push({
          name: secName,
          sectorMetric: computeSectorWeightedMetric(list),
          totalCount: list.length,
          children: kept.map(st => ({ stock: st, value: getSizeVal(st) }))
        });
      });

      const root = d3.hierarchy({ name: 'NSE', children: sectorChildren })
        .sum(d => d.value || 0)
        .sort((a, b) => (b.value || 0) - (a.value || 0));

      d3.treemap()
        .size([width, height])
        .tile(d3.treemapSquarify.ratio(1.2))
        .paddingOuter(2)
        .paddingInner(3)
        .paddingTop(d => (d.depth === 1 ? 20 : 0))
        .round(true)(root);

      for (const secNode of (root.children || [])) {
        const sw = secNode.x1 - secNode.x0;
        const sh = secNode.y1 - secNode.y0;
        if (sw < 14 || sh < 18) continue;

        const secEl = document.createElement('div');
        secEl.className = 'mm-sector';
        secEl.style.left = `${secNode.x0}px`;
        secEl.style.top = `${secNode.y0}px`;
        secEl.style.width = `${sw}px`;
        secEl.style.height = `${sh}px`;

        // Clickable Sector Header
        const hdr = document.createElement('div');
        hdr.className = 'mm-sector-hdr';
        hdr.dataset.sector = secNode.data.name;
        hdr.title = `Click to drill into ${secNode.data.name} (${secNode.data.totalCount} stocks)`;

        const m = secNode.data.sectorMetric;
        let retHtml = '';
        if (sw >= 96 && m !== null) {
          const retCls = state.colorBy === 'perf' ? (m > 0 ? ' is-pos' : m < 0 ? ' is-neg' : '') : '';
          const retStr = state.colorBy === 'rvol' ? `${m.toFixed(1)}x` : state.colorBy === 'mcs' ? `${Math.round(m)}` : formatPct(m, true);
          retHtml = `<span class="mm-sector-ret${retCls}">${retStr}</span>`;
        }
        hdr.innerHTML = `<span class="mm-sector-name">${escHtml(secNode.data.name)}</span>${retHtml}`;
        secEl.appendChild(hdr);

        for (const leaf of (secNode.children || [])) {
          const tile = createTileNode(leaf, overlayActive, secNode.x0, secNode.y0);
          if (tile) secEl.appendChild(tile);
        }

        frag.appendChild(secEl);
      }
    }

    els.canvas.innerHTML = '';
    els.canvas.appendChild(frag);

    if (animateTransition) {
      requestAnimationFrame(() => {
        if (els.canvas) els.canvas.classList.remove('is-transitioning');
      });
    }
  }

  function createTileNode(leaf, overlayActive, offsetX = 0, offsetY = 0) {
    const w = leaf.x1 - leaf.x0;
    const h = leaf.y1 - leaf.y0;
    if (w < 3 || h < 3) return null;

    const st = leaf.data.stock;
    const val = getColorMetricVal(st);
    const { bg, darkText, textColor } = computeTileColor(val);
    const isMatch = matchesOverlay(st);

    const tile = document.createElement('div');
    let cls = 'mm-tile';
    if (darkText) cls += ' is-dark-text';
    if (overlayActive && !state.focusOverlayOnly) {
      cls += isMatch ? ' is-highlighted' : ' is-dimmed';
    }
    tile.className = cls;
    tile.dataset.sym = st.s;
    tile.dataset.sector = st.sec;
    tile.style.left = `${leaf.x0 - offsetX}px`;
    tile.style.top = `${leaf.y0 - offsetY}px`;
    tile.style.width = `${w}px`;
    tile.style.height = `${h}px`;
    tile.style.backgroundColor = bg;
    if (textColor) tile.style.color = textColor;

    // Adaptive label disclosure based on rendered tile geometry
    const minDim = Math.min(w, h);
    let inner = '';

    if (w >= 86 && h >= 58) {
      const symSize = Math.min(20, Math.max(11, Math.round(minDim * 0.19)));
      const valSize = Math.min(14, Math.max(10, Math.round(symSize * 0.72)));
      inner += `<div class="mm-tile-sym" style="font-size:${symSize}px">${escHtml(st.s)}</div>`;
      inner += `<div class="mm-tile-val" style="font-size:${valSize}px">${formatCompactMetric(st)}</div>`;
      if (h >= 78 && w >= 106) {
        inner += `<div class="mm-tile-sub">${formatPrice(st.p)}</div>`;
      }
    } else if (w >= 46 && h >= 32) {
      const symSize = Math.min(13, Math.max(9.5, Math.round(minDim * 0.24)));
      const valSize = Math.max(8.5, Math.round(symSize * 0.82));
      inner += `<div class="mm-tile-sym" style="font-size:${symSize}px">${escHtml(st.s)}</div>`;
      inner += `<div class="mm-tile-val" style="font-size:${valSize}px">${formatCompactMetric(st)}</div>`;
    } else if (w >= 30 && h >= 16) {
      const symSize = w >= 42 ? 9.5 : 8.5;
      inner += `<div class="mm-tile-sym" style="font-size:${symSize}px">${escHtml(st.s)}</div>`;
    }

    // Subtle non-pill corner dots for EP / Bull Snort / Watchlist signals
    if (w >= 26 && h >= 22 && (st.ep || st.bs || st.wl)) {
      let dots = '';
      if (st.ep) dots += '<span class="mm-sig-dot mm-ov-ep"></span>';
      if (st.bs) dots += '<span class="mm-sig-dot mm-ov-bs"></span>';
      if (st.wl) dots += '<span class="mm-sig-dot mm-ov-wl"></span>';
      inner += `<div class="mm-sig-dots">${dots}</div>`;
    }

    if (inner) tile.innerHTML = inner;
    return tile;
  }

  // ── Edge-Clamped Finviz Hover Tooltip (with Live NseRisk Integration) ────
  function renderTooltipHtml(st) {
    const perfCells = [
      { k: '1D', v: st.d1 },
      { k: '1W', v: st.w1 },
      { k: '1M', v: st.m1 },
      { k: '3M', v: st.m3 }
    ].map(c => {
      const cls = c.v > 0 ? ' is-pos' : c.v < 0 ? ' is-neg' : '';
      return `<div class="mm-tt-perf-cell"><span class="mm-tt-k">${c.k}</span><span class="mm-tt-v mm-mono${cls}">${formatPct(c.v, true)}</span></div>`;
    }).join('');

    const signals = [];
    if (st.ep) signals.push(`<span class="mm-tt-sig-item" style="color:var(--mm-ep)"><span class="mm-ov-dot mm-ov-ep"></span>EP${st.epS ? ` ${Math.round(st.epS)}` : ''}</span>`);
    if (st.bs) signals.push(`<span class="mm-tt-sig-item" style="color:var(--mm-bs)"><span class="mm-ov-dot mm-ov-bs"></span>Bull Snort</span>`);
    if (st.wl) signals.push(`<span class="mm-tt-sig-item" style="color:var(--mm-wl)"><span class="mm-ov-dot mm-ov-wl"></span>Watchlist</span>`);

    // Pull live NSE Surveillance / Price Band / MTF status from cached window.NseRisk
    let riskHtml = '';
    if (window.NseRisk && typeof window.NseRisk.get === 'function') {
      const r = window.NseRisk.get(st.s);
      if (r) {
        const parts = [];
        if (r.pb) parts.push(`Band ${r.pb}`);
        if (r.ser && r.ser !== 'EQ') parts.push(`Series ${r.ser}`);
        if (r.mtf && r.mtf.val > 0) parts.push(`MTF ₹${r.mtf.val.toFixed(0)}Cr`);
        const flagLine = (r.flags && r.flags.length)
          ? `<div class="${r.sev >= 3 ? 'mm-tt-risk-danger' : 'mm-tt-risk-warn'}">Surveillance: ${escHtml(r.flags.join(' · '))}</div>`
          : '';
        if (flagLine || parts.length) {
          riskHtml = `<div class="mm-tt-risk">${flagLine}${parts.length ? `<div class="mm-mono">${escHtml(parts.join(' · '))}</div>` : ''}</div>`;
        }
      }
    }

    const taxMeta = (window.StockTaxonomy && typeof window.StockTaxonomy.getMeta === 'function')
      ? window.StockTaxonomy.getMeta(st.s)
      : null;
    const ttSec = (taxMeta && taxMeta.r) ? taxMeta.r : st.sec;
    const ttInd = (taxMeta && taxMeta.i) ? taxMeta.i : st.ind;
    const ttOverride = (taxMeta && taxMeta.o) ? `<span class="ms-tax-override-mark" title="${escHtml(taxMeta.n || 'Reclassified')}">*</span>` : '';

    return `
      <div class="mm-tt-head">
        <span class="mm-tt-sym">${escHtml(st.s)}</span>
        <span class="mm-tt-price mm-mono">${formatPrice(st.p)}</span>
      </div>
      <div class="mm-tt-name">${escHtml(st.n)}</div>
      <div class="mm-tt-sec">${escHtml(ttSec)}${ttInd && ttInd !== ttSec ? ` · ${escHtml(ttInd)}` : ''}${ttOverride}</div>
      <div class="mm-tt-perf-grid">${perfCells}</div>
      <div class="mm-tt-metrics">
        <div class="mm-tt-metric-row"><span class="mm-tt-k">MCap</span><span class="mm-tt-v mm-mono">${formatCrores(st.mc)}</span></div>
        <div class="mm-tt-metric-row"><span class="mm-tt-k">Turnover</span><span class="mm-tt-v mm-mono">${formatCrores(st.tv)}</span></div>
        <div class="mm-tt-metric-row"><span class="mm-tt-k">RVOL</span><span class="mm-tt-v mm-mono">${st.rv !== null ? `${st.rv.toFixed(2)}x` : '—'}</span></div>
        <div class="mm-tt-metric-row"><span class="mm-tt-k">MCS</span><span class="mm-tt-v mm-mono">${st.mcs !== null ? st.mcs.toFixed(1) : '—'}</span></div>
      </div>
      ${signals.length ? `<div class="mm-tt-signals">${signals.join('')}</div>` : ''}
      ${riskHtml}
      <div class="mm-tt-cta">Click to open in MomentumCharts ↗</div>
    `;
  }

  function positionTooltip(clientX, clientY) {
    if (!els.tooltip) return;
    const pad = 14;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const tw = els.tooltip.offsetWidth || 288;
    const th = els.tooltip.offsetHeight || 220;

    let x = clientX + pad;
    let y = clientY + pad;
    if (x + tw > vw - 10) x = clientX - tw - pad;
    if (y + th > vh - 10) y = clientY - th - pad;
    x = Math.max(8, Math.min(vw - tw - 8, x));
    y = Math.max(8, Math.min(vh - th - 8, y));

    els.tooltip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }

  function showTooltip(sym, clientX, clientY) {
    if (!els.tooltip) return;
    const st = state.stockBySym.get(sym);
    if (!st) return;
    if (state.hoveredSym !== sym) {
      state.hoveredSym = sym;
      els.tooltip.innerHTML = renderTooltipHtml(st);
    }
    els.tooltip.classList.add('is-visible');
    els.tooltip.setAttribute('aria-hidden', 'false');
    positionTooltip(clientX, clientY);
  }

  function hideTooltip() {
    if (!els.tooltip) return;
    state.hoveredSym = null;
    els.tooltip.classList.remove('is-visible');
    els.tooltip.setAttribute('aria-hidden', 'true');
  }

  // ── Launch MomentumCharts with Sector Peer Queue ─────────────────────────
  function openStockInCharts(sym, sectorName) {
    hideTooltip();
    const peers = (state.currentSectorMap.get(sectorName) || getUniverseStocks())
      .slice()
      .sort((a, b) => getSizeVal(b) - getSizeVal(a))
      .slice(0, 60)
      .map(s => ({
        ticker: s.s,
        close: s.p,
        change_pct: s.d1 ?? 0
      }));

    if (typeof window.loadMomentumChartQueue === 'function') {
      window.loadMomentumChartQueue(peers, sym);
    } else if (typeof window.openMomentumChart === 'function') {
      window.openMomentumChart(sym, { sameTab: true });
    }
  }

  // ── Network Fetch ────────────────────────────────────────────────────────
  async function fetchMarketMap(forceRefresh) {
    if (state.loading) return;
    const now = Date.now();
    if (!forceRefresh && state.stocks.length > 0 && (now - state.lastFetchedAt) < CLIENT_TTL_MS) {
      renderTreemap(false);
      return;
    }

    state.loading = true;
    if (els.refreshBtn) els.refreshBtn.classList.add('is-loading');
    if (state.stocks.length === 0) renderSkeleton();

    try {
      // Warm NSE surveillance risk map in parallel if not loaded yet
      if (window.NseRisk && typeof window.NseRisk.ensureLoaded === 'function') {
        window.NseRisk.ensureLoaded().catch(() => {});
      }

      const url = forceRefresh ? '/api/v1/market-map?refresh=true' : '/api/v1/market-map';
      let resp = null;
      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        resp = await fetch(url, { credentials: 'same-origin' });
        if (resp.ok || (resp.status !== 429 && resp.status !== 503) || attempt === maxAttempts) {
          break;
        }
        const retryAfterHdr = parseInt(resp.headers.get('retry-after') || '', 10);
        const delayMs = Number.isFinite(retryAfterHdr) && retryAfterHdr > 0
          ? Math.min(retryAfterHdr * 1000, 6000)
          : (attempt === 1 ? 1200 : 2600);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
      if (!resp || !resp.ok) throw new Error(`HTTP ${resp ? resp.status : 'NETWORK'}`);
      const data = await resp.json();
      if (!data || !data.success || !Array.isArray(data.stocks)) {
        throw new Error(data?.error || 'Invalid Market Map payload');
      }

      state.stocks = data.stocks;
      state.meta = data.meta || null;
      state.lastFetchedAt = Date.now();
      state.stockBySym = new Map();
      for (const st of state.stocks) {
        state.stockBySym.set(st.s, st);
      }

      if (els.updatedAt && state.meta?.updatedAt) {
        const dt = new Date(state.meta.updatedAt);
        els.updatedAt.textContent = `Updated ${dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
      }

      renderTreemap(false);
    } catch (err) {
      console.error('[MarketMap] Load error:', err);
      if (state.stocks.length === 0) {
        showEmptyState('Unable to load NSE Market Map', 'Could not reach the Market Map feed. Click Refresh to try again.');
      }
    } finally {
      state.loading = false;
      if (els.refreshBtn) els.refreshBtn.classList.remove('is-loading');
    }
  }

  // ── Event Wiring & Lifecycle ─────────────────────────────────────────────
  function cacheDom() {
    els.view = document.getElementById('view-market-map');
    els.canvas = document.getElementById('mm-canvas');
    els.tooltip = document.getElementById('mm-tooltip');
    // Portal tooltip to document.body so ancestor transforms never clip fixed positioning
    if (els.tooltip && els.tooltip.parentNode !== document.body) {
      document.body.appendChild(els.tooltip);
    }
    els.legend = document.getElementById('mm-legend');
    els.subtitleMeta = document.getElementById('mm-subtitle-meta');
    els.statBreadth = document.getElementById('mm-stat-breadth');
    els.breadthAdvBar = document.getElementById('mm-breadth-adv-bar');
    els.statMetricLbl = document.getElementById('mm-stat-metric-lbl');
    els.statMetricVal = document.getElementById('mm-stat-metric-val');
    els.statTurnover = document.getElementById('mm-stat-turnover');
    els.statTopSector = document.getElementById('mm-stat-top-sector');
    els.statLagSector = document.getElementById('mm-stat-lag-sector');
    els.updatedAt = document.getElementById('mm-updated-at');
    els.refreshBtn = document.getElementById('mm-refresh-btn');

    els.ctrlUniverse = document.getElementById('mm-ctrl-universe');
    els.ctrlSize = document.getElementById('mm-ctrl-size');
    els.ctrlColor = document.getElementById('mm-ctrl-color');
    els.ctrlTimeframe = document.getElementById('mm-ctrl-timeframe');
    els.groupTimeframe = document.getElementById('mm-group-timeframe');
    els.ctrlOverlay = document.getElementById('mm-ctrl-overlay');
    els.focusMatchesBtn = document.getElementById('mm-focus-matches-btn');
    els.overlayMatchCount = document.getElementById('mm-overlay-match-count');

    els.drilldownBar = document.getElementById('mm-drilldown-bar');
    els.backAllBtn = document.getElementById('mm-back-all-btn');
    els.drillSectorName = document.getElementById('mm-drill-sector-name');
    els.drillSectorMeta = document.getElementById('mm-drill-sector-meta');
    els.openSectorChartsBtn = document.getElementById('mm-open-sector-charts-btn');

    els.emptyState = document.getElementById('mm-empty-state');
    els.emptyTitle = document.getElementById('mm-empty-title');
    els.emptySub = document.getElementById('mm-empty-sub');
    els.emptyResetBtn = document.getElementById('mm-empty-reset-btn');
    els.emptyAllNseBtn = document.getElementById('mm-empty-all-nse-btn');
  }

  function bindEvents() {
    const wireSegmented = (container, onChange) => {
      if (!container) return;
      container.addEventListener('click', (e) => {
        const btn = e.target.closest('.mm-seg-btn');
        if (!btn || !btn.dataset.val) return;
        onChange(btn.dataset.val);
      });
    };

    wireSegmented(els.ctrlUniverse, (val) => {
      if (state.universe === val) return;
      state.universe = val;
      savePrefs();
      renderTreemap(true);
    });

    wireSegmented(els.ctrlSize, (val) => {
      if (state.sizeBy === val) return;
      state.sizeBy = val;
      savePrefs();
      renderTreemap(true);
    });

    wireSegmented(els.ctrlColor, (val) => {
      if (state.colorBy === val) return;
      state.colorBy = val;
      savePrefs();
      renderTreemap(false);
    });

    wireSegmented(els.ctrlTimeframe, (val) => {
      if (state.timeframe === val) return;
      state.timeframe = val;
      // If user explicitly clicks a timeframe while in RVOL/MCS, smoothly switch color back to % Change
      if (state.colorBy !== 'perf') {
        state.colorBy = 'perf';
      }
      savePrefs();
      renderTreemap(false);
    });

    wireSegmented(els.ctrlOverlay, (val) => {
      if (state.overlay === val) return;
      state.overlay = val;
      if (val === 'all') state.focusOverlayOnly = false;
      renderTreemap(state.focusOverlayOnly);
    });

    if (els.focusMatchesBtn) {
      els.focusMatchesBtn.addEventListener('click', () => {
        state.focusOverlayOnly = !state.focusOverlayOnly;
        renderTreemap(true);
      });
    }

    if (els.refreshBtn) {
      els.refreshBtn.addEventListener('click', () => fetchMarketMap(true));
    }

    if (els.backAllBtn) {
      els.backAllBtn.addEventListener('click', () => {
        state.activeSector = null;
        hideTooltip();
        renderTreemap(true);
      });
    }

    if (els.openSectorChartsBtn) {
      els.openSectorChartsBtn.addEventListener('click', () => {
        if (!state.activeSector) return;
        const list = state.currentSectorMap.get(state.activeSector) || [];
        if (list.length > 0) {
          openStockInCharts(list[0].s, state.activeSector);
        }
      });
    }

    // Leading / Lagging sector quick drilldown clicks in summary strip
    const wireSectorJump = (btn) => {
      if (!btn) return;
      btn.addEventListener('click', () => {
        const sec = btn.dataset.sector;
        if (!sec) return;
        state.activeSector = sec;
        hideTooltip();
        renderTreemap(true);
      });
    };
    wireSectorJump(els.statTopSector);
    wireSectorJump(els.statLagSector);

    if (els.emptyResetBtn) {
      els.emptyResetBtn.addEventListener('click', () => {
        state.overlay = 'all';
        state.focusOverlayOnly = false;
        renderTreemap(true);
      });
    }

    if (els.emptyAllNseBtn) {
      els.emptyAllNseBtn.addEventListener('click', () => {
        state.universe = 'all';
        savePrefs();
        renderTreemap(true);
      });
    }

    // Delegated Canvas Hover & Click Interactions
    if (els.canvas) {
      els.canvas.addEventListener('mousemove', (e) => {
        const tile = e.target.closest('.mm-tile');
        if (tile && tile.dataset.sym) {
          showTooltip(tile.dataset.sym, e.clientX, e.clientY);
        } else {
          hideTooltip();
        }
      });

      els.canvas.addEventListener('mouseleave', () => {
        hideTooltip();
      });

      els.canvas.addEventListener('click', (e) => {
        const hdr = e.target.closest('.mm-sector-hdr');
        if (hdr && hdr.dataset.sector) {
          state.activeSector = hdr.dataset.sector;
          hideTooltip();
          renderTreemap(true);
          return;
        }
        const tile = e.target.closest('.mm-tile');
        if (tile && tile.dataset.sym) {
          openStockInCharts(tile.dataset.sym, tile.dataset.sector);
        }
      });
    }

    // Escape key resets sector drilldown (or overlay if already top-level)
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!els.view || !els.view.classList.contains('active')) return;
      if (state.activeSector) {
        state.activeSector = null;
        hideTooltip();
        renderTreemap(true);
      } else if (state.overlay !== 'all') {
        state.overlay = 'all';
        state.focusOverlayOnly = false;
        renderTreemap(true);
      }
    });

    // Responsive ResizeObserver (handles window resize & sidebar collapse/expand)
    if (typeof ResizeObserver !== 'undefined' && els.canvas) {
      state.resizeObserver = new ResizeObserver(() => {
        if (!els.view || !els.view.classList.contains('active')) return;
        clearTimeout(state.resizeTimer);
        state.resizeTimer = setTimeout(() => {
          if (state.stocks.length > 0) renderTreemap(false);
        }, 70);
      });
      state.resizeObserver.observe(els.canvas);
    }

    // Dark / Light theme switch sync (watch both html and body for Daylight Slate & dark themes)
    state.themeObserver = new MutationObserver(() => {
      if (els.view && els.view.classList.contains('active') && state.stocks.length > 0) {
        renderTreemap(false);
      }
    });
    state.themeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'data-astryx-theme'] });
    state.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-astryx-theme'] });
  }

  function initMarketMapWorkspace() {
    if (!state.initialized) {
      cacheDom();
      if (!els.view || !els.canvas) return;
      loadPrefs();
      bindEvents();
      syncToolbarUI();
      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons();
      }
      state.initialized = true;
    }

    fetchMarketMap(false);
    // Ensure layout matches freshly visible container dimensions after workspace transition
    setTimeout(() => {
      if (state.stocks.length > 0 && els.view && els.view.classList.contains('active')) {
        renderTreemap(false);
      }
    }, 120);
  }

  window.initMarketMapWorkspace = initMarketMapWorkspace;
  window.MarketMap = {
    init: initMarketMapWorkspace,
    refresh: () => fetchMarketMap(true),
    drillSector: (sectorName) => {
      state.activeSector = sectorName || null;
      if (state.stocks.length > 0) renderTreemap(true);
    },
    getState: () => ({ ...state })
  };
})();
