/* ============================================================================
   Watchlist Pro Engine (Items 1, 2, 4, 5)
   1. Section-Level Live Breadth & Heat Header
   2. Actionable Setup Inspector (Technicals · Trade & Alert · Notes & Filings)
   4. Section-Level Triage Actions (Charts · Sort · Copy TV)
   5. Watchlist Health & Pruning Alerts
   ============================================================================ */
(function () {
  'use strict';

  const NOTES_STORAGE_KEY = 'momentumscan_wl_symbol_notes_v1';
  const RISK_STORAGE_KEY = 'momentumscan_wl_default_risk_inr_v1';
  const ACTIVE_TAB_KEY = 'momentumscan_wl_inspector_tab_v1';

  const state = {
    activeTab: 'technicals', // 'technicals' | 'trade' | 'notes'
    healthFilter: 'all',     // 'all' | 'pivot' | 'weak'
    signalsCache: {},        // { [SYM]: { mcs, ep, myb, ipo, rs } }
    signalsFetchedAt: 0,
    signalsFetching: false,
    lastSignalsKey: '',
    activeAlertsBySym: {},   // { [SYM]: Alert[] }
    currentSymbol: null,
    sortPopoverEl: null,
    noteSaveTimer: null
  };

  try {
    const savedTab = localStorage.getItem(ACTIVE_TAB_KEY);
    if (savedTab === 'technicals' || savedTab === 'trade' || savedTab === 'notes') {
      state.activeTab = savedTab;
    }
  } catch (_) {}

  function cleanSym(raw) {
    return String(raw || '')
      .replace(/^NSE:/i, '')
      .replace(/^BSE:/i, '')
      .replace(/\.NS$/i, '')
      .replace(/\.BO$/i, '')
      .trim()
      .toUpperCase();
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
    }
  }

  function getStockObject(symbol) {
    const sym = cleanSym(symbol);
    if (!sym) return null;
    const map = window.watchlistDataMap || {};
    if (map[sym]) return map[sym];
    if (Array.isArray(window.stocksData)) {
      const hit = window.stocksData.find(
        (s) => cleanSym(s.clean_ticker || s.ticker || s.name) === sym
      );
      if (hit) return hit;
    }
    return null;
  }

  function getScreenerStock(symbol) {
    const sym = cleanSym(symbol);
    if (!sym || !Array.isArray(window.stocksData)) return null;
    return window.stocksData.find(
      (s) => cleanSym(s.clean_ticker || s.ticker || s.name) === sym
    ) || null;
  }

  function getDefaultRiskInr() {
    try {
      const v = Number(localStorage.getItem(RISK_STORAGE_KEY));
      if (Number.isFinite(v) && v >= 100) return v;
    } catch (_) {}
    return 5000;
  }

  function saveDefaultRiskInr(val) {
    if (Number.isFinite(val) && val >= 100) {
      try { localStorage.setItem(RISK_STORAGE_KEY, String(Math.round(val))); } catch (_) {}
    }
  }

  // --------------------------------------------------------------------------
  // Persistent Per-Symbol Thesis Notes (localStorage)
  // --------------------------------------------------------------------------
  function loadAllNotes() {
    try {
      const raw = localStorage.getItem(NOTES_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function getNote(symbol) {
    const sym = cleanSym(symbol);
    if (!sym) return '';
    const all = loadAllNotes();
    return typeof all[sym] === 'string' ? all[sym] : '';
  }

  function setNote(symbol, text) {
    const sym = cleanSym(symbol);
    if (!sym) return;
    const all = loadAllNotes();
    const trimmed = String(text || '');
    if (trimmed.trim()) {
      all[sym] = trimmed;
    } else {
      delete all[sym];
    }
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  // --------------------------------------------------------------------------
  // Cross-Engine Signals Hydration (MCS, EP, MYB, IPO, RS)
  // --------------------------------------------------------------------------
  async function hydrateWatchlistSignals(symbols, force = false) {
    const cleanList = Array.from(new Set((symbols || []).map(cleanSym).filter(Boolean)));
    if (cleanList.length === 0) return;

    const key = cleanList.slice().sort().join(',');
    const fresh = Date.now() - state.signalsFetchedAt < 60000;
    if (!force && fresh && state.lastSignalsKey === key) return;
    if (state.signalsFetching && state.lastSignalsKey === key) return;

    state.signalsFetching = true;
    state.lastSignalsKey = key;
    try {
      const res = await fetch('/api/v1/watchlist/signals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols: cleanList })
      });
      if (res.ok) {
        const payload = await res.json();
        const sigs = (payload && payload.signals) || {};
        Object.keys(sigs).forEach((k) => {
          state.signalsCache[cleanSym(k)] = sigs[k];
        });
        state.signalsFetchedAt = Date.now();
        if (state.currentSymbol) {
          renderTechnicalsPane(state.currentSymbol, getStockObject(state.currentSymbol) || {});
        }
        if (typeof window.renderWatchlist === 'function' && !window.__wlProSuppressRerender) {
          window.__wlProSuppressRerender = true;
          try { window.renderWatchlist(); } finally { window.__wlProSuppressRerender = false; }
        }
      }
    } catch (_) {
      // Non-fatal fallback to local stocksData / watchlistDataMap
    } finally {
      state.signalsFetching = false;
    }
  }

  function getStockMetrics(symbol, stockObj) {
    const sym = cleanSym(symbol);
    const s = stockObj || getStockObject(sym) || {};
    const scr = getScreenerStock(sym) || {};
    const sig = state.signalsCache[sym] || {};

    const close = toNum(s.close ?? s.price ?? scr.close);
    const high = toNum(s.high ?? s.day_high ?? scr.high);
    const low = toNum(s.low ?? s.day_low ?? scr.low);
    const change = toNum(s.change_pct ?? s.change ?? scr.change);
    const rvol = toNum(s.relative_volume_10d_calc ?? s.rvol ?? scr.relative_volume_10d_calc ?? scr.rvol);
    const atr = toNum(s.ATR ?? s.atr ?? scr.ATR);
    const volD = toNum(s['Volatility.D'] ?? s.adr_pct ?? scr['Volatility.D'] ?? scr.adr_pct);
    const adrPct = volD !== null ? volD : (atr !== null && close && close > 0 ? (atr / close) * 100 : null);

    const ema21 = toNum(s.EMA21 ?? s.SMA21 ?? scr.EMA21 ?? scr.SMA21);
    const sma50 = toNum(s.SMA50 ?? s.EMA50 ?? scr.SMA50 ?? scr.EMA50);
    const hi52 = toNum(s.price_52_week_high ?? scr.price_52_week_high);

    const dist21 = close && ema21 && ema21 > 0 ? ((close - ema21) / ema21) * 100 : null;
    const dist50 = close && sma50 && sma50 > 0 ? ((close - sma50) / sma50) * 100 : null;
    const dist52h = close && hi52 && hi52 > 0 ? ((close - hi52) / hi52) * 100 : null;

    // MCS score from backend signal cache or screener/global mcs cache
    const mcs = toNum(sig.mcs ?? s.mcs_score ?? s.total_score ?? scr.mcs_score ?? scr.total_score);

    // RS rating (1-99) from screener or derived from multi-period performance if unavailable
    let rs = toNum(scr.rs_rating ?? s.rs_rating ?? sig.rs);
    if (rs === null) {
      const p3 = toNum(s['Perf.3M'] ?? scr['Perf.3M']);
      const p6 = toNum(s['Perf.6M'] ?? scr['Perf.6M']);
      const pY = toNum(s['Perf.Y'] ?? scr['Perf.Y']);
      if (p3 !== null || p6 !== null || pY !== null) {
        const wPerf = (p3 || 0) * 0.4 + (p6 || 0) * 0.3 + (pY || 0) * 0.3;
        rs = Math.max(1, Math.min(99, Math.round(50 + wPerf * 0.65)));
      }
    }

    const perf3m = toNum(s['Perf.3M'] ?? scr['Perf.3M']);

    return {
      sym, close, high, low, change, rvol, adrPct, ema21, sma50, hi52,
      dist21, dist50, dist52h, mcs, rs, perf3m, sig
    };
  }

  // --------------------------------------------------------------------------
  // Item 1: Section-Level Live Breadth & Heat Calculator
  // --------------------------------------------------------------------------
  function computeSectionBreadth(stocks) {
    let adv = 0;
    let dec = 0;
    let flat = 0;
    let chgSum = 0;
    let chgCount = 0;

    (stocks || []).forEach((sym) => {
      const s = getStockObject(sym);
      const chg = s ? toNum(s.change_pct ?? s.change) : null;
      if (chg !== null) {
        chgSum += chg;
        chgCount++;
        if (chg > 0.02) adv++;
        else if (chg < -0.02) dec++;
        else flat++;
      }
    });

    const avgChg = chgCount > 0 ? chgSum / chgCount : null;
    let heat = 'neutral';
    if (avgChg !== null) {
      if (avgChg >= 1.2) heat = 'hot';
      else if (avgChg >= 0.35) heat = 'warm';
      else if (avgChg <= -1.2) heat = 'cold';
      else if (avgChg <= -0.35) heat = 'cool';
    }

    return { adv, dec, flat, avgChg, pricedCount: chgCount, heat };
  }

  function renderSectionBreadthHtml(stocks) {
    const b = computeSectionBreadth(stocks);
    if (b.pricedCount === 0) {
      return { html: '<span class="wl-sec-sep">—</span>', heat: 'neutral', stats: b };
    }
    const avgSign = b.avgChg > 0 ? '+' : '';
    const avgClass = b.avgChg > 0.02 ? 'is-up' : (b.avgChg < -0.02 ? 'is-down' : '');
    const html = `
      <span class="wl-sec-adv" title="${b.adv} advancing">${b.adv}▲</span>
      <span class="wl-sec-sep">/</span>
      <span class="wl-sec-dec" title="${b.dec} declining">${b.dec}▼</span>
      <span class="wl-sec-sep">·</span>
      <span class="wl-sec-avg ${avgClass}" title="Average daily change across ${b.pricedCount} stocks">${avgSign}${b.avgChg.toFixed(2)}%</span>
    `;
    return { html, heat: b.heat, stats: b };
  }

  // --------------------------------------------------------------------------
  // Item 5: Structural Health Evaluator (Weak / Broken vs Near Pivot)
  // --------------------------------------------------------------------------
  function evaluateStockHealth(symbol, stockObj) {
    const m = getStockMetrics(symbol, stockObj);
    const reasons = [];

    // Weak / broken structure checks
    if (m.close !== null && m.sma50 !== null && m.sma50 > 0 && m.close < m.sma50) {
      const pctBelow = ((m.close - m.sma50) / m.sma50) * 100;
      reasons.push(`Below 50D (${pctBelow.toFixed(1)}%)`);
    }
    if (m.rs !== null && m.rs < 45) {
      reasons.push(`Weak RS (${m.rs})`);
    }
    if (m.perf3m !== null && m.perf3m <= -15 && (m.dist21 === null || m.dist21 < 0)) {
      reasons.push(`3M Lag (${m.perf3m.toFixed(0)}%)`);
    }

    if (reasons.length > 0) {
      const shortTag = (m.close !== null && m.sma50 !== null && m.close < m.sma50) ? '<50D' : 'Weak RS';
      return {
        status: 'weak',
        shortTag,
        reason: reasons.join(' · '),
        tooltip: `Broken Structure: ${reasons.join(' · ')}${m.sma50 ? `\n50-DMA: ₹${m.sma50.toFixed(2)}` : ''}`,
        metrics: m
      };
    }

    // Near pivot / trigger checks
    const nearHigh = m.dist52h !== null && m.dist52h >= -3.5 && m.dist52h <= 1.0 && (m.dist50 === null || m.dist50 >= 0);
    const rvolSurge = m.rvol !== null && m.rvol >= 2.0 && m.change !== null && m.change >= 1.5 && (m.dist21 === null || m.dist21 >= -1);
    if (nearHigh || rvolSurge) {
      const pReasons = [];
      if (nearHigh) pReasons.push(`${Math.abs(m.dist52h).toFixed(1)}% from 52W H`);
      if (rvolSurge) pReasons.push(`RVOL ${m.rvol.toFixed(1)}x`);
      return {
        status: 'pivot',
        shortTag: 'Pivot',
        reason: pReasons.join(' · '),
        tooltip: `Near Pivot / Trigger: ${pReasons.join(' · ')}${m.hi52 ? `\n52W High: ₹${m.hi52.toFixed(2)}` : ''}`,
        metrics: m
      };
    }

    return { status: 'healthy', shortTag: '', reason: '', tooltip: '', metrics: m };
  }

  function updateHealthBar(sections) {
    const bar = document.getElementById('wl-health-bar');
    if (!bar) return;

    const allSyms = [];
    const seen = new Set();
    let weakCount = 0;
    let pivotCount = 0;

    (sections || []).forEach((sec) => {
      (sec.stocks || []).forEach((raw) => {
        const sym = cleanSym(raw);
        if (!sym || seen.has(sym)) return;
        seen.add(sym);
        allSyms.push(sym);
        const h = evaluateStockHealth(sym);
        if (h.status === 'weak') weakCount++;
        else if (h.status === 'pivot') pivotCount++;
      });
    });

    if (allSyms.length === 0) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');

    // Trigger background batch cross-engine signal hydration once for active watchlist
    hydrateWatchlistSignals(allSyms, false);

    const allCountEl = document.getElementById('wl-health-all-count');
    const pivotCountEl = document.getElementById('wl-health-pivot-count');
    const weakCountEl = document.getElementById('wl-health-weak-count');
    const pruneBtn = document.getElementById('btn-wl-prune-weak');

    if (allCountEl) allCountEl.textContent = String(allSyms.length);
    if (pivotCountEl) pivotCountEl.textContent = String(pivotCount);
    if (weakCountEl) weakCountEl.textContent = String(weakCount);

    bar.querySelectorAll('.wl-health-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.wlHealth === state.healthFilter);
    });

    if (pruneBtn) {
      pruneBtn.disabled = weakCount === 0;
      pruneBtn.title = weakCount > 0
        ? `Review & remove ${weakCount} weak / below-50D symbol${weakCount === 1 ? '' : 's'}`
        : 'All watchlist symbols are structurally healthy';
    }
  }

  function setHealthFilter(mode) {
    const next = mode === state.healthFilter && mode !== 'all' ? 'all' : (mode || 'all');
    state.healthFilter = next;
    if (typeof window.renderWatchlist === 'function') {
      window.renderWatchlist();
    }
  }

  // Prune Weak Modal (Arc Dialog)
  function ensurePruneModalDom() {
    let overlay = document.getElementById('wl-prune-modal-overlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'wl-prune-modal-overlay';
    overlay.className = 'modal-overlay hidden';
    overlay.innerHTML = `
      <div class="modal-card wl-prune-modal-card" role="dialog" aria-modal="true" aria-labelledby="wl-prune-modal-title">
        <div class="modal-header">
          <div>
            <h3 id="wl-prune-modal-title" style="margin:0; font-size:0.95rem; font-weight:700;">Prune Weak Watchlist Stocks</h3>
            <p id="wl-prune-modal-sub" style="margin:2px 0 0; font-size:0.74rem; color:var(--text-institutional-secondary,#94a3b8);">Flagged for closing below 50-DMA or lagging RS</p>
          </div>
          <button type="button" class="modal-close-btn" id="wl-prune-close-x" aria-label="Close">✕</button>
        </div>
        <div class="modal-body" style="padding: 12px 16px;">
          <div class="wl-prune-toolbar">
            <span id="wl-prune-selected-summary">0 selected for removal</span>
            <div style="display:flex; gap:10px;">
              <button type="button" class="wl-prune-link-btn" id="wl-prune-select-all">Select All</button>
              <button type="button" class="wl-prune-link-btn" id="wl-prune-select-none">Clear</button>
            </div>
          </div>
          <div class="wl-prune-list" id="wl-prune-list"></div>
        </div>
        <div class="modal-footer" style="display:flex; justify-content:flex-end; gap:8px; padding: 10px 16px; border-top:1px solid var(--border-hairline, rgba(255,255,255,0.08));">
          <button type="button" class="btn btn-secondary" id="wl-prune-cancel-btn">Cancel</button>
          <button type="button" class="btn btn-primary" id="wl-prune-confirm-btn" style="background:#dc2626; border-color:#dc2626; color:#fff;">Remove Selected</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const closeModal = () => {
      if (window.ArcDialog && typeof window.ArcDialog.close === 'function') {
        window.ArcDialog.close(overlay);
      } else {
        overlay.classList.add('hidden');
      }
    };

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    overlay.querySelector('#wl-prune-close-x').addEventListener('click', closeModal);
    overlay.querySelector('#wl-prune-cancel-btn').addEventListener('click', closeModal);

    const updateSelectionCount = () => {
      const checks = Array.from(overlay.querySelectorAll('input[data-prune-check]:checked'));
      const sumEl = overlay.querySelector('#wl-prune-selected-summary');
      const confirmBtn = overlay.querySelector('#wl-prune-confirm-btn');
      if (sumEl) sumEl.textContent = `${checks.length} selected for removal`;
      if (confirmBtn) {
        confirmBtn.disabled = checks.length === 0;
        confirmBtn.textContent = checks.length > 0 ? `Remove ${checks.length} Stock${checks.length === 1 ? '' : 's'}` : 'Remove Selected';
      }
    };

    overlay.querySelector('#wl-prune-select-all').addEventListener('click', () => {
      overlay.querySelectorAll('input[data-prune-check]').forEach((cb) => { cb.checked = true; });
      updateSelectionCount();
    });
    overlay.querySelector('#wl-prune-select-none').addEventListener('click', () => {
      overlay.querySelectorAll('input[data-prune-check]').forEach((cb) => { cb.checked = false; });
      updateSelectionCount();
    });
    overlay.querySelector('#wl-prune-list').addEventListener('change', updateSelectionCount);

    overlay.querySelector('#wl-prune-confirm-btn').addEventListener('click', async () => {
      const checked = Array.from(overlay.querySelectorAll('input[data-prune-check]:checked'));
      if (checked.length === 0) return;

      const removals = checked.map((cb) => ({
        sectionId: cb.dataset.sectionId,
        symbol: cb.dataset.symbol
      }));

      const sections = typeof window.getWatchlistSectionsRef === 'function'
        ? window.getWatchlistSectionsRef()
        : null;

      if (Array.isArray(sections)) {
        const bySection = new Map();
        removals.forEach((r) => {
          if (!bySection.has(r.sectionId)) bySection.set(r.sectionId, new Set());
          bySection.get(r.sectionId).add(cleanSym(r.symbol));
        });
        sections.forEach((sec) => {
          const dropSet = bySection.get(sec.id);
          if (dropSet) {
            sec.stocks = sec.stocks.filter((sym) => !dropSet.has(cleanSym(sym)));
          }
        });
        if (typeof window.syncWatchlistFlatStocks === 'function') {
          window.syncWatchlistFlatStocks();
        }
        if (typeof window.saveWatchlistSections === 'function') {
          await window.saveWatchlistSections(true);
        }
        if (typeof window.renderWatchlist === 'function') {
          window.renderWatchlist();
        }
        if (typeof window.loadAllWatchlists === 'function') {
          window.loadAllWatchlists();
        }
      } else if (typeof window.removeStockFromSection === 'function') {
        removals.forEach((r) => window.removeStockFromSection(r.sectionId, r.symbol));
      }

      closeModal();
      toast(`Pruned ${removals.length} weak stock${removals.length === 1 ? '' : 's'} from watchlist`, 'success');
    });

    overlay._updateSelectionCount = updateSelectionCount;
    return overlay;
  }

  function openPruneWeakModal() {
    const sections = typeof window.getWatchlistSectionsRef === 'function'
      ? window.getWatchlistSectionsRef()
      : [];
    const flagged = [];
    (sections || []).forEach((sec) => {
      (sec.stocks || []).forEach((rawSym) => {
        const sym = cleanSym(rawSym);
        const h = evaluateStockHealth(sym);
        if (h.status === 'weak') {
          flagged.push({
            sectionId: sec.id,
            sectionName: sec.name,
            symbol: sym,
            close: h.metrics.close,
            reason: h.reason
          });
        }
      });
    });

    if (flagged.length === 0) {
      toast('No weak or below-50D stocks found in this watchlist', 'info');
      return;
    }

    const overlay = ensurePruneModalDom();
    const listEl = overlay.querySelector('#wl-prune-list');
    const subEl = overlay.querySelector('#wl-prune-modal-sub');
    if (subEl) {
      subEl.textContent = `${flagged.length} symbol${flagged.length === 1 ? '' : 's'} flagged below 50-DMA or lagging RS. Uncheck any you want to keep.`;
    }
    listEl.innerHTML = flagged.map((item) => {
      const priceTxt = item.close !== null ? `₹${item.close.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '—';
      return `
        <label class="wl-prune-item">
          <input type="checkbox" checked data-prune-check="1" data-section-id="${esc(item.sectionId)}" data-symbol="${esc(item.symbol)}">
          <div class="wl-prune-sym-col">
            <div class="wl-prune-sym-line">
              <span>${esc(item.symbol)}</span>
              <span style="font-family:var(--font-tabular,'IBM Plex Mono',monospace); font-size:0.72rem; font-weight:500; color:var(--text-institutional-secondary,#94a3b8);">${priceTxt}</span>
            </div>
            <span class="wl-prune-sec">${esc(item.sectionName)}</span>
          </div>
          <span class="wl-prune-reason">${esc(item.reason)}</span>
        </label>
      `;
    }).join('');

    if (typeof overlay._updateSelectionCount === 'function') {
      overlay._updateSelectionCount();
    }

    if (window.ArcDialog && typeof window.ArcDialog.open === 'function') {
      window.ArcDialog.open(overlay);
    } else {
      overlay.classList.remove('hidden');
    }
  }

  // --------------------------------------------------------------------------
  // Item 4: Section-Level Triage Actions (Charts · Sort · Copy TV)
  // --------------------------------------------------------------------------
  function getSortedSectionStocks(section, sortState) {
    const list = Array.isArray(section?.stocks) ? section.stocks.slice() : [];
    if (!sortState || !sortState.field) return list;

    const field = sortState.field;
    const dir = sortState.dir === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      const ma = getStockMetrics(a);
      const mb = getStockMetrics(b);
      let va = -Infinity;
      let vb = -Infinity;

      if (field === 'change') {
        va = ma.change !== null ? ma.change : -Infinity;
        vb = mb.change !== null ? mb.change : -Infinity;
      } else if (field === 'rvol_raw') {
        va = ma.rvol !== null ? ma.rvol : -Infinity;
        vb = mb.rvol !== null ? mb.rvol : -Infinity;
      } else if (field === 'mcs') {
        va = ma.mcs !== null ? ma.mcs : -Infinity;
        vb = mb.mcs !== null ? mb.mcs : -Infinity;
      } else if (field === 'rs') {
        va = ma.rs !== null ? ma.rs : -Infinity;
        vb = mb.rs !== null ? mb.rs : -Infinity;
      } else {
        return 0;
      }
      return (va - vb) * dir;
    });

    return list;
  }

  function reviewSectionInCharts(sectionId) {
    const sections = typeof window.getWatchlistSectionsRef === 'function'
      ? window.getWatchlistSectionsRef()
      : [];
    const section = (sections || []).find((s) => s.id === sectionId);
    if (!section || !Array.isArray(section.stocks) || section.stocks.length === 0) {
      toast('Section has no stocks to review in charts', 'info');
      return;
    }

    const sortMap = typeof window.getWatchlistSectionSortRef === 'function'
      ? window.getWatchlistSectionSortRef()
      : {};
    const ordered = getSortedSectionStocks(section, sortMap[sectionId]);
    const queueItems = ordered.map((sym) => {
      const clean = cleanSym(sym);
      const st = getStockObject(clean) || {};
      return {
        ticker: clean,
        close: Number(st.close || st.price || 0),
        change_pct: Number(st.change_pct ?? st.change ?? 0)
      };
    });

    if (typeof window.loadMomentumChartQueue === 'function') {
      window.loadMomentumChartQueue(queueItems, queueItems[0].ticker);
      toast(`Loaded ${queueItems.length} stock${queueItems.length === 1 ? '' : 's'} from "${section.name}" into MomentumCharts`, 'success');
    } else if (typeof window.openMomentumChart === 'function') {
      window.openMomentumChart(queueItems[0].ticker, {
        sameTab: true,
        watchlistTickers: queueItems.map((q) => q.ticker)
      });
    }
  }

  function copySectionTV(sectionId) {
    const sections = typeof window.getWatchlistSectionsRef === 'function'
      ? window.getWatchlistSectionsRef()
      : [];
    const section = (sections || []).find((s) => s.id === sectionId);
    if (!section || !Array.isArray(section.stocks) || section.stocks.length === 0) {
      toast('Section is empty', 'info');
      return;
    }
    const sortMap = typeof window.getWatchlistSectionSortRef === 'function'
      ? window.getWatchlistSectionSortRef()
      : {};
    const ordered = getSortedSectionStocks(section, sortMap[sectionId]);
    const tvString = ordered.map((s) => `NSE:${cleanSym(s)}`).join(',');

    const onSuccess = () => {
      toast(`Copied ${ordered.length} TradingView symbol${ordered.length === 1 ? '' : 's'} from "${section.name}"`, 'success');
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(tvString).then(onSuccess).catch(() => {
        fallbackCopyText(tvString, onSuccess);
      });
    } else {
      fallbackCopyText(tvString, onSuccess);
    }
  }

  function fallbackCopyText(text, cb) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      if (cb) cb();
    } catch (_) {
      toast('Clipboard copy blocked by browser', 'error');
    }
  }

  function closeSortPopover() {
    if (state.sortPopoverEl && state.sortPopoverEl.parentNode) {
      state.sortPopoverEl.parentNode.removeChild(state.sortPopoverEl);
    }
    state.sortPopoverEl = null;
  }

  function openSectionSortMenu(sectionId, anchorBtn) {
    const existingForSame = state.sortPopoverEl && state.sortPopoverEl.dataset.sectionId === sectionId;
    closeSortPopover();
    if (existingForSame) return;

    const sortMap = typeof window.getWatchlistSectionSortRef === 'function'
      ? window.getWatchlistSectionSortRef()
      : {};
    const currentField = (sortMap[sectionId] && sortMap[sectionId].field) || '';

    const options = [
      { field: '', label: 'Default Order' },
      { field: 'change', label: '% Chg (High → Low)' },
      { field: 'rvol_raw', label: 'RVOL (High → Low)' },
      { field: 'mcs', label: 'MCS Score (High → Low)' },
      { field: 'rs', label: 'RS Rating (High → Low)' }
    ];

    const pop = document.createElement('div');
    pop.className = 'wl-sort-popover';
    pop.dataset.sectionId = sectionId;

    options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `wl-sort-option ${currentField === opt.field ? 'active' : ''}`;
      btn.innerHTML = `<span>${opt.label}</span>${currentField === opt.field ? '<span>✓</span>' : ''}`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (opt.field) {
          sortMap[sectionId] = { field: opt.field, dir: 'desc' };
        } else {
          delete sortMap[sectionId];
        }
        closeSortPopover();
        if (typeof window.renderWatchlist === 'function') {
          window.renderWatchlist();
        }
      });
      pop.appendChild(btn);
    });

    document.body.appendChild(pop);
    state.sortPopoverEl = pop;

    if (anchorBtn && anchorBtn.getBoundingClientRect) {
      const rect = anchorBtn.getBoundingClientRect();
      const popRect = pop.getBoundingClientRect();
      let left = rect.left;
      let top = rect.bottom + 4;
      if (left + popRect.width > window.innerWidth - 10) {
        left = Math.max(10, window.innerWidth - popRect.width - 10);
      }
      if (top + popRect.height > window.innerHeight - 10) {
        top = Math.max(10, rect.top - popRect.height - 4);
      }
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    }
  }

  function getSortShortLabel(sortState) {
    if (!sortState || !sortState.field) return 'Sort';
    const map = {
      change: '% Chg',
      rvol_raw: 'RVOL',
      mcs: 'MCS',
      rs: 'RS',
      cmp: 'CMP',
      vol: 'Vol',
      open_strength: 'SS'
    };
    return map[sortState.field] || 'Sorted';
  }

  // --------------------------------------------------------------------------
  // Item 2: Bottom Stock Detail Card → 3-Tab Actionable Setup Inspector
  // --------------------------------------------------------------------------
  function setInspectorTab(tabName) {
    if (tabName !== 'technicals' && tabName !== 'trade' && tabName !== 'notes') return;
    state.activeTab = tabName;
    try { localStorage.setItem(ACTIVE_TAB_KEY, tabName); } catch (_) {}

    const card = document.getElementById('tv-stock-detail-card');
    if (!card) return;
    card.querySelectorAll('.wl-insp-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.wlTab === tabName);
    });
    card.querySelectorAll('.wl-insp-pane').forEach((pane) => {
      pane.classList.toggle('hidden', pane.dataset.wlPane !== tabName);
    });

    if (state.currentSymbol) {
      if (tabName === 'trade') {
        refreshSymbolAlertsCount(state.currentSymbol);
      } else if (tabName === 'notes') {
        renderExtraFilings(state.currentSymbol);
      }
    }
  }

  function renderTechnicalsPane(symbol, stockObj) {
    const m = getStockMetrics(symbol, stockObj);

    // 1. Day Range Bar
    const lowEl = document.getElementById('wl-insp-day-low');
    const highEl = document.getElementById('wl-insp-day-high');
    const clocEl = document.getElementById('wl-insp-cloc');
    const fillEl = document.getElementById('wl-insp-range-fill');
    const markEl = document.getElementById('wl-insp-range-marker');

    if (m.low !== null && m.high !== null && m.high > m.low && m.close !== null) {
      const pct = Math.max(0, Math.min(100, ((m.close - m.low) / (m.high - m.low)) * 100));
      if (lowEl) lowEl.textContent = `L ₹${m.low.toFixed(1)}`;
      if (highEl) highEl.textContent = `H ₹${m.high.toFixed(1)}`;
      if (clocEl) clocEl.textContent = `${Math.round(pct)}% range`;
      if (fillEl) fillEl.style.width = `${pct.toFixed(1)}%`;
      if (markEl) {
        markEl.style.display = 'block';
        markEl.style.left = `${pct.toFixed(1)}%`;
      }
    } else {
      if (lowEl) lowEl.textContent = 'L —';
      if (highEl) highEl.textContent = 'H —';
      if (clocEl) clocEl.textContent = 'Day range';
      if (fillEl) fillEl.style.width = '0%';
      if (markEl) markEl.style.display = 'none';
    }

    // 2. 6-Cell Technicals Grid
    const setCell = (id, text, cls) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      el.className = `wl-tech-val${cls ? ' ' + cls : ''}`;
    };

    if (m.rvol !== null) {
      setCell('wl-tech-rvol', `${m.rvol.toFixed(2)}x`, m.rvol >= 1.5 ? 'is-up' : (m.rvol < 0.7 ? 'is-warn' : ''));
    } else {
      setCell('wl-tech-rvol', '—', '');
    }

    if (m.adrPct !== null) {
      setCell('wl-tech-adr', `${m.adrPct.toFixed(1)}%`, m.adrPct >= 3.5 && m.adrPct <= 7.5 ? 'is-up' : '');
    } else {
      setCell('wl-tech-adr', '—', '');
    }

    if (m.dist21 !== null) {
      setCell('wl-tech-d21', `${m.dist21 >= 0 ? '+' : ''}${m.dist21.toFixed(1)}%`, m.dist21 >= 0 ? 'is-up' : 'is-down');
    } else {
      setCell('wl-tech-d21', '—', '');
    }

    if (m.dist50 !== null) {
      setCell('wl-tech-d50', `${m.dist50 >= 0 ? '+' : ''}${m.dist50.toFixed(1)}%`, m.dist50 >= 0 ? 'is-up' : 'is-down');
    } else {
      setCell('wl-tech-d50', '—', '');
    }

    if (m.dist52h !== null) {
      const near = m.dist52h >= -3.5;
      setCell('wl-tech-d52', `${m.dist52h >= 0 ? '+' : ''}${m.dist52h.toFixed(1)}%`, near ? 'is-up' : (m.dist52h <= -20 ? 'is-down' : ''));
    } else {
      setCell('wl-tech-d52', '—', '');
    }

    const rsTxt = m.rs !== null ? `RS ${m.rs}` : 'RS —';
    const rsCls = m.rs !== null ? (m.rs >= 80 ? 'is-up' : (m.rs < 45 ? 'is-down' : '')) : '';
    setCell('wl-tech-rs', rsTxt, rsCls);

    // 3. Cross-Engine Signals Strip
    const sigStrip = document.getElementById('wl-insp-signals-strip');
    if (sigStrip) {
      const hits = [];
      if (m.mcs !== null) {
        hits.push(`<span class="wl-sig-hit ${m.mcs >= 70 ? 'is-bull' : (m.mcs >= 55 ? 'is-amber' : '')}">MCS ${Math.round(m.mcs)}</span>`);
      }
      if (m.sig && m.sig.ep) {
        const rawSt = String(m.sig.ep.setupState || '').toUpperCase();
        const epLbl = rawSt === 'DAY1_ACTIVE' || rawSt === 'ACTIVE'
          ? 'EP Live'
          : rawSt === 'WAIT_FOR_PULLBACK' || rawSt === 'PULLBACK'
            ? 'EP Pullback'
            : rawSt === 'BREAKOUT' || rawSt === 'TRIGGERED'
              ? 'EP Breakout'
              : 'EP Active';
        hits.push(`<span class="wl-sig-hit is-amber">${esc(epLbl)}</span>`);
      }
      if (m.sig && m.sig.myb) {
        const yr = m.sig.myb.years ? `${Number(m.sig.myb.years).toFixed(1)}Y` : '';
        hits.push(`<span class="wl-sig-hit is-blue">MYB ${yr || 'Breakout'}</span>`);
      }
      if (m.sig && m.sig.ipo) {
        hits.push(`<span class="wl-sig-hit is-bull">IPO ${esc(m.sig.ipo.phase || 'Active')}</span>`);
      }
      const health = evaluateStockHealth(symbol, stockObj);
      if (health.status === 'weak') {
        hits.push(`<span class="wl-sig-hit is-danger">${esc(health.shortTag)}</span>`);
      } else if (health.status === 'pivot') {
        hits.push(`<span class="wl-sig-hit is-bull">Near Pivot</span>`);
      }

      if (hits.length > 0) {
        sigStrip.innerHTML = `<span class="wl-sig-label">Signals</span> ${hits.join('<span class="wl-sec-sep">·</span>')}`;
      } else {
        sigStrip.innerHTML = `<span class="wl-sig-label">Signals</span> <span>No active cross-engine hits</span>`;
      }
    }
  }

  function populateTradeSizer(symbol, stockObj) {
    const m = getStockMetrics(symbol, stockObj);
    const entryEl = document.getElementById('wl-sizer-entry');
    const stopEl = document.getElementById('wl-sizer-stop');
    const riskEl = document.getElementById('wl-sizer-risk');

    if (!entryEl || !stopEl || !riskEl) return;

    const cmp = m.close && m.close > 0 ? m.close : 0;
    const defaultStop = (cmp > 0 && m.low && m.low > 0 && m.low < cmp && ((cmp - m.low) / cmp) <= 0.08)
      ? m.low
      : (cmp > 0 ? cmp * 0.96 : 0);

    entryEl.value = cmp > 0 ? cmp.toFixed(2) : '';
    stopEl.value = defaultStop > 0 ? defaultStop.toFixed(2) : '';
    riskEl.value = String(getDefaultRiskInr());

    recalcTradeSizer();
    refreshSymbolAlertsCount(symbol);
  }

  function recalcTradeSizer() {
    const entry = toNum(document.getElementById('wl-sizer-entry')?.value);
    const stop = toNum(document.getElementById('wl-sizer-stop')?.value);
    const risk = toNum(document.getElementById('wl-sizer-risk')?.value);

    const qtyEl = document.getElementById('wl-sizer-qty');
    const riskPctEl = document.getElementById('wl-sizer-risk-pct');
    const valEl = document.getElementById('wl-sizer-pos-val');
    const t1El = document.getElementById('wl-sizer-t1');
    const t2El = document.getElementById('wl-sizer-t2');
    const t3El = document.getElementById('wl-sizer-t3');

    if (risk && risk >= 100) saveDefaultRiskInr(risk);

    if (!entry || !stop || entry <= 0 || stop <= 0 || Math.abs(entry - stop) < 0.01) {
      if (qtyEl) qtyEl.textContent = '0';
      if (riskPctEl) riskPctEl.textContent = '—';
      if (valEl) valEl.textContent = '₹0';
      if (t1El) t1El.textContent = '—';
      if (t2El) t2El.textContent = '—';
      if (t3El) t3El.textContent = '—';
      return null;
    }

    const rps = Math.abs(entry - stop);
    const isShort = stop > entry;
    const dir = isShort ? -1 : 1;
    const riskPct = (rps / entry) * 100;
    const riskAmt = risk && risk > 0 ? risk : getDefaultRiskInr();
    const qty = Math.max(1, Math.floor(riskAmt / rps));
    const posVal = qty * entry;

    const t1 = entry + rps * 1 * dir;
    const t2 = entry + rps * 2 * dir;
    const t3 = entry + rps * 3 * dir;

    if (qtyEl) qtyEl.textContent = String(qty);
    if (riskPctEl) riskPctEl.textContent = `${riskPct.toFixed(1)}%`;
    if (valEl) valEl.textContent = `₹${Math.round(posVal).toLocaleString('en-IN')}`;
    if (t1El) t1El.textContent = `₹${t1.toFixed(1)}`;
    if (t2El) t2El.textContent = `₹${t2.toFixed(1)}`;
    if (t3El) t3El.textContent = `₹${t3.toFixed(1)}`;

    return { entry, stop, riskAmt, qty, t1, t2, t3, isShort };
  }

  async function refreshSymbolAlertsCount(symbol) {
    const sym = cleanSym(symbol);
    const metaEl = document.getElementById('wl-insp-alert-meta');
    if (!sym || !metaEl) return;

    try {
      const res = await fetch('/api/alerts?active_only=true');
      if (!res.ok) return;
      const json = await res.json();
      const rows = Array.isArray(json.data) ? json.data : [];
      const matching = rows.filter((a) => cleanSym(a.symbol) === sym);
      state.activeAlertsBySym[sym] = matching;
      if (state.currentSymbol !== sym) return;
      if (matching.length > 0) {
        const first = matching[0];
        const dirTxt = String(first.conditionType || '').includes('BELOW') ? '≤' : '≥';
        metaEl.textContent = `${matching.length} active alert${matching.length === 1 ? '' : 's'} (${dirTxt} ₹${Number(first.threshold).toFixed(1)})`;
      } else {
        metaEl.textContent = 'Alert triggers at Entry price';
      }
    } catch (_) {}
  }

  async function submitQuickPriceAlert() {
    const sym = state.currentSymbol;
    if (!sym) return;
    const entry = toNum(document.getElementById('wl-sizer-entry')?.value);
    if (!entry || entry <= 0) {
      toast('Enter a valid trigger price first', 'error');
      return;
    }

    const st = getStockObject(sym) || {};
    const cmp = toNum(st.close ?? st.price);
    const conditionType = (cmp !== null && entry < cmp) ? 'PRICE_BELOW' : 'PRICE_ABOVE';
    const btn = document.getElementById('btn-wl-quick-alert');
    if (btn) btn.disabled = true;

    try {
      const res = await fetch('/api/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: sym, conditionType, threshold: Number(entry.toFixed(2)) })
      });
      if (!res.ok) throw new Error('Alert save failed');
      const dirLabel = conditionType === 'PRICE_BELOW' ? 'below' : 'above';
      toast(`Price alert set: ${sym} ${dirLabel} ₹${entry.toFixed(2)}`, 'success');
      refreshSymbolAlertsCount(sym);
      if (typeof window.fetchAlerts === 'function') window.fetchAlerts();
    } catch (_) {
      toast('Could not save price alert', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function submitQuickJournalTrade() {
    const sym = state.currentSymbol;
    if (!sym) return;
    const calc = recalcTradeSizer();
    if (!calc) {
      toast('Enter valid Entry & Stop prices (Entry ≠ Stop)', 'error');
      return;
    }

    const st = getStockObject(sym) || {};
    const note = getNote(sym);
    const btn = document.getElementById('btn-wl-quick-journal');
    if (btn) btn.disabled = true;

    const today = new Date().toISOString().split('T')[0];
    const payload = {
      id: `wl-${Date.now()}-${sym}`,
      ticker: sym,
      name: st.description || st.name || sym,
      date: today,
      setupLabel: st.setupLabel || 'Watchlist Setup',
      swingband: st.swingband || 'watchlist',
      entry: Number(calc.entry.toFixed(2)),
      stop: Number(calc.stop.toFixed(2)),
      initialStop: Number(calc.stop.toFixed(2)),
      target1: Number(calc.t1.toFixed(2)),
      target2: Number(calc.t2.toFixed(2)),
      target3: Number(calc.t3.toFixed(2)),
      riskAmount: Number(calc.riskAmt.toFixed(2)),
      initialRiskAmount: Number(calc.riskAmt.toFixed(2)),
      qty: calc.qty,
      status: 'open',
      notes: note || ''
    };

    try {
      const res = await fetch('/api/journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to log trade');
      }
      toast(`Logged ${sym} (${calc.qty} qty @ ₹${calc.entry.toFixed(2)}) to Trade Journal`, 'success');
      if (typeof window.loadJournal === 'function') {
        await window.loadJournal();
      } else if (typeof window.renderJournal === 'function') {
        window.renderJournal();
      }
    } catch (e) {
      toast(e?.message || 'Could not log trade to journal', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function populateNotesPane(symbol) {
    const ta = document.getElementById('wl-insp-notes-input');
    const statusEl = document.getElementById('wl-insp-notes-status');
    if (ta) {
      ta.value = getNote(symbol);
      ta.placeholder = `Thesis note for ${symbol} (e.g. Watching breakout pivot on volume)...`;
    }
    if (statusEl) statusEl.classList.remove('visible');
    renderExtraFilings(symbol);
  }

  function renderExtraFilings(symbol) {
    const container = document.getElementById('wl-insp-filings-extra');
    if (!container) return;
    const sym = cleanSym(symbol);

    const items = [];
    if (Array.isArray(window.loadedAnnouncements)) {
      window.loadedAnnouncements
        .filter((a) => cleanSym(a.symbol || a.ticker) === sym)
        .slice(0, 2)
        .forEach((a) => items.push({ title: a.subject || a.desc || a.title, date: a.date || a.dt || '' }));
    }
    if (window.loadedNews && Array.isArray(window.loadedNews[sym])) {
      window.loadedNews[sym].slice(0, 2).forEach((n) => {
        if (n && n.title) items.push({ title: n.title, date: n.published || n.time || n.date || '' });
      });
    }

    // Deduplicate and take top 2 supplementary items
    const seen = new Set();
    const unique = [];
    items.forEach((it) => {
      const k = String(it.title || '').trim().toLowerCase();
      if (!k || seen.has(k)) return;
      seen.add(k);
      unique.push(it);
    });

    if (unique.length <= 1) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = unique.slice(1, 3).map((it) => `
      <div class="wl-filing-row" onclick="window.openNewsModalForActiveStock()" title="${esc(it.title)}">
        <span class="wl-filing-title">${esc(it.title)}</span>
        <span class="wl-filing-time">${esc(String(it.date || '').slice(0, 10))}</span>
      </div>
    `).join('');
  }

  function onStockSelected(ticker, stockObj) {
    const sym = cleanSym(ticker);
    if (!sym) return;
    state.currentSymbol = sym;
    setInspectorTab(state.activeTab);
    renderTechnicalsPane(sym, stockObj);
    populateTradeSizer(sym, stockObj);
    populateNotesPane(sym);
  }

  // Bind inspector interactive handlers once DOM is ready
  function bindInspectorControls() {
    const card = document.getElementById('tv-stock-detail-card');
    if (!card || card.dataset.wlProBound === '1') return;
    card.dataset.wlProBound = '1';

    card.querySelectorAll('.wl-insp-tab').forEach((btn) => {
      btn.addEventListener('click', () => setInspectorTab(btn.dataset.wlTab));
    });

    ['wl-sizer-entry', 'wl-sizer-stop', 'wl-sizer-risk'].forEach((id) => {
      const input = document.getElementById(id);
      if (input) input.addEventListener('input', recalcTradeSizer);
    });

    const alertBtn = document.getElementById('btn-wl-quick-alert');
    if (alertBtn) alertBtn.addEventListener('click', submitQuickPriceAlert);

    const journalBtn = document.getElementById('btn-wl-quick-journal');
    if (journalBtn) journalBtn.addEventListener('click', submitQuickJournalTrade);

    const notesInput = document.getElementById('wl-insp-notes-input');
    const notesStatus = document.getElementById('wl-insp-notes-status');
    if (notesInput) {
      const persist = () => {
        if (!state.currentSymbol) return;
        setNote(state.currentSymbol, notesInput.value);
        if (notesStatus) {
          notesStatus.textContent = 'Saved';
          notesStatus.classList.add('visible');
          clearTimeout(state.noteSaveTimer);
          state.noteSaveTimer = setTimeout(() => notesStatus.classList.remove('visible'), 1400);
        }
        // Update row note indicator without losing textarea focus
        const row = document.querySelector(`#watchlist-sections tr.watchlist-row[data-symbol="${state.currentSymbol}"]`);
        if (row) {
          const symDiv = row.querySelector('.watchlist-symbol > div');
          if (symDiv) {
            const existingMark = symDiv.querySelector('.wl-row-note-mark');
            const hasText = notesInput.value.trim().length > 0;
            if (hasText && !existingMark) {
              const span = document.createElement('span');
              span.className = 'wl-row-note-mark';
              span.textContent = '✎';
              span.title = `Thesis Note: ${notesInput.value.trim().slice(0, 120)}`;
              symDiv.appendChild(span);
            } else if (hasText && existingMark) {
              existingMark.title = `Thesis Note: ${notesInput.value.trim().slice(0, 120)}`;
            } else if (!hasText && existingMark) {
              existingMark.remove();
            }
          }
        }
      };
      notesInput.addEventListener('input', persist);
      notesInput.addEventListener('blur', persist);
    }

    // Bind health bar buttons
    const healthBar = document.getElementById('wl-health-bar');
    if (healthBar) {
      healthBar.querySelectorAll('.wl-health-tab').forEach((btn) => {
        btn.addEventListener('click', () => setHealthFilter(btn.dataset.wlHealth));
      });
      const pruneBtn = document.getElementById('btn-wl-prune-weak');
      if (pruneBtn) pruneBtn.addEventListener('click', openPruneWeakModal);
    }

    // Close sort popover on outside click or Escape
    document.addEventListener('click', (e) => {
      if (state.sortPopoverEl && !state.sortPopoverEl.contains(e.target)) {
        closeSortPopover();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeSortPopover();
    });

    setInspectorTab(state.activeTab);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindInspectorControls);
  } else {
    bindInspectorControls();
  }

  window.WatchlistPro = {
    get state() { return state; },
    get healthFilter() { return state.healthFilter; },
    cleanSym,
    getNote,
    setNote,
    getStockMetrics,
    computeSectionBreadth,
    renderSectionBreadthHtml,
    evaluateStockHealth,
    updateHealthBar,
    setHealthFilter,
    openPruneWeakModal,
    reviewSectionInCharts,
    copySectionTV,
    openSectionSortMenu,
    getSortShortLabel,
    setInspectorTab,
    onStockSelected,
    renderExtraFilings,
    hydrateWatchlistSignals,
    bindInspectorControls
  };
})();
