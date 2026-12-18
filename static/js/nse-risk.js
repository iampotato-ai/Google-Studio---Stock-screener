/**
 * NSE Surveillance, Price Band, Series & MTF Risk Store + Shared UI Helpers
 * Powered by live official NSE daily archive feeds via /api/v1/surveillance/map.
 */
(function () {
  'use strict';

  const STORAGE_PREFIX = 'ms_exclude_risky_';
  const state = {
    loaded: false,
    loading: false,
    meta: null,
    marketMtf: null,
    items: Object.create(null),
    listeners: [],
    readyPromise: null,
  };

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeSymbol(raw) {
    if (!raw) return '';
    return String(raw)
      .toUpperCase()
      .replace(/^NSE:/, '')
      .replace(/^BSE:/, '')
      .replace(/\.NS$/i, '')
      .replace(/\.BO$/i, '')
      .trim();
  }

  function fmtCr(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
    const n = Number(val);
    if (Math.abs(n) >= 1000) return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 }) + ' Cr';
    if (Math.abs(n) >= 100) return '₹' + n.toFixed(1) + ' Cr';
    return '₹' + n.toFixed(2) + ' Cr';
  }

  function fmtSignedCr(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '';
    const n = Number(val);
    const sign = n > 0 ? '+' : n < 0 ? '-' : '';
    const abs = Math.abs(n);
    return sign + '₹' + (abs >= 100 ? abs.toFixed(1) : abs.toFixed(2)) + ' Cr';
  }

  function fmtSignedPct(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '';
    const n = Number(val);
    const sign = n > 0 ? '+' : '';
    return sign + n.toFixed(1) + '%';
  }

  function fmtQty(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
    const n = Number(val);
    if (Math.abs(n) >= 1e7) return (n / 1e7).toFixed(2) + ' Cr';
    if (Math.abs(n) >= 1e5) return (n / 1e5).toFixed(2) + ' L';
    return Math.round(n).toLocaleString('en-IN');
  }

  function expandCompact(sym, raw) {
    if (!raw) return null;
    const mtfArr = Array.isArray(raw.mtf) ? raw.mtf : null;
    const tags = Array.isArray(raw.tg)
      ? raw.tg.map((pair) => ({ code: pair[0], tone: pair[1] }))
      : [];
    return {
      symbol: sym,
      series: raw.s || 'EQ',
      band: raw.b || '',
      bandPct: raw.bp !== undefined ? raw.bp : null,
      riskTier: raw.t || 'clean',
      isRisky: raw.r === 1,
      isT2T: raw.t2t === 1,
      isSme: raw.sme === 1,
      isFno: raw.fno === 1,
      gsmStage: raw.gsm !== undefined ? raw.gsm : null,
      ltAsmStage: raw.lta !== undefined ? raw.lta : null,
      stAsmStage: raw.sta !== undefined ? raw.sta : null,
      esmStage: raw.esm !== undefined ? raw.esm : null,
      isIrp: raw.irp === 1,
      isHighEncumbrance: raw.plg === 1,
      isLossMaking: raw.los === 1,
      isFnoExit: raw.fx === 1,
      applicableMarginPct: raw.mgn !== undefined ? raw.mgn : null,
      mtfEligible: Boolean(mtfArr),
      mtfValueCr: mtfArr ? mtfArr[0] : null,
      mtfQty: mtfArr ? mtfArr[1] : null,
      mtfValueChangeCr: mtfArr ? mtfArr[2] : null,
      mtfValueChangePct: mtfArr ? mtfArr[3] : null,
      mtfQtyChange: mtfArr ? mtfArr[4] : null,
      tags,
      flags: Array.isArray(raw.fl) ? raw.fl : [],
      summary: raw.sm || (raw.fno === 1 ? 'No daily circuit cap (F&O eligible)' : 'Standard mainboard equity · Clean surveillance'),
    };
  }

  function tierLabel(tier) {
    if (tier === 'restricted') return 'RESTRICTED';
    if (tier === 'caution') return 'CAUTION';
    if (tier === 'watch') return 'WATCH';
    return 'CLEAN';
  }

  function formatBandLabel(profile) {
    if (!profile) return '—';
    if (profile.isFno || String(profile.band).toLowerCase() === 'no band') return 'No Band (F&O)';
    if (profile.bandPct) return profile.bandPct + '% Band';
    return profile.band || '—';
  }

  function formatSeriesLabel(profile) {
    if (!profile) return '—';
    const s = profile.series || 'EQ';
    if (s === 'BE') return 'BE · Trade-to-Trade';
    if (s === 'BZ') return 'BZ · Z-Group T2T';
    if (s === 'ST') return 'ST · SME T2T';
    if (s === 'SZ') return 'SZ · SME Z-Group';
    if (s === 'SM') return 'SM · NSE Emerge SME';
    return s + ' · Rolling';
  }

  async function loadMap(force) {
    if (state.loaded && !force) return state;
    if (state.readyPromise && !force) return state.readyPromise;

    state.loading = true;
    const url = force ? '/api/v1/surveillance/map?refresh=true' : '/api/v1/surveillance/map';
    state.readyPromise = fetch(url, { headers: { Accept: 'application/json' } })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((payload) => {
        if (payload && payload.items) {
          state.meta = payload.meta || null;
          state.marketMtf = payload.marketMtf || null;
          state.items = payload.items;
          state.loaded = true;
          notifyListeners();
          hydrate(document);
        }
        return state;
      })
      .catch((err) => {
        console.warn('[NseRisk] Surveillance map load warning:', err && err.message ? err.message : err);
        return state;
      })
      .finally(() => {
        state.loading = false;
      });

    return state.readyPromise;
  }

  function notifyListeners() {
    for (let i = 0; i < state.listeners.length; i++) {
      try {
        state.listeners[i](state);
      } catch (e) {
        console.warn('[NseRisk] Listener error:', e);
      }
    }
  }

  function onReady(cb) {
    if (typeof cb !== 'function') return;
    state.listeners.push(cb);
    if (state.loaded) {
      try {
        cb(state);
      } catch (e) {
        console.warn('[NseRisk] Ready callback error:', e);
      }
    }
  }

  function get(sym) {
    const clean = normalizeSymbol(sym);
    if (!clean) return null;
    const raw = state.items[clean];
    return raw ? expandCompact(clean, raw) : null;
  }

  function isRisky(sym) {
    const clean = normalizeSymbol(sym);
    if (!clean) return false;
    const raw = state.items[clean];
    return Boolean(raw && raw.r === 1);
  }

  function getExcludeRisky(scope) {
    try {
      return localStorage.getItem(STORAGE_PREFIX + String(scope || 'global')) === '1';
    } catch {
      return false;
    }
  }

  function setExcludeRisky(scope, enabled) {
    try {
      localStorage.setItem(STORAGE_PREFIX + String(scope || 'global'), enabled ? '1' : '0');
    } catch {
      // ignore storage quota
    }
    return Boolean(enabled);
  }

  function filterList(items, getSymFn, excludeRisky) {
    if (!excludeRisky || !Array.isArray(items)) {
      return { items: Array.isArray(items) ? items : [], hiddenCount: 0 };
    }
    const kept = [];
    let hiddenCount = 0;
    for (let i = 0; i < items.length; i++) {
      const sym = typeof getSymFn === 'function' ? getSymFn(items[i]) : items[i];
      if (isRisky(sym)) hiddenCount++;
      else kept.push(items[i]);
    }
    return { items: kept, hiddenCount };
  }

  function updateExcludeBtn(btnOrId, enabled, hiddenCount) {
    const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
    if (!btn) return;
    btn.classList.toggle('is-active', Boolean(enabled));
    btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    const cntEl = btn.querySelector('.nse-er-count');
    if (cntEl) {
      cntEl.textContent = enabled && hiddenCount > 0 ? '· ' + hiddenCount + ' hidden' : '';
      cntEl.style.display = enabled && hiddenCount > 0 ? 'inline' : 'none';
    }
  }

  /**
   * Compact inline risk tags for scanner & watchlist rows.
   * Clean EQ stocks stay uncluttered; funded clean stocks show a quiet MTF tag.
   */
  function renderInlineTags(sym, opts) {
    const clean = normalizeSymbol(sym);
    if (!clean) return '';
    const options = opts || {};
    const maxTags = options.maxTags != null ? options.maxTags : 2;
    const showMtf = options.showMtf !== false;
    const showCleanBand = Boolean(options.showCleanBand);

    const profile = get(clean);
    if (!profile) {
      // Render an empty hydration slot if map hasn't finished loading yet
      if (!state.loaded) {
        return `<span class="nse-risk-slot" data-nse-risk-slot="${escHtml(clean)}" data-nse-max="${maxTags}" data-nse-mtf="${showMtf ? '1' : '0'}"></span>`;
      }
      return '';
    }

    const chosen = [];
    for (let i = 0; i < profile.tags.length; i++) {
      const tg = profile.tags[i];
      if (tg.code === 'MTF' && !showMtf) continue;
      // Avoid noisy 10% tag if higher-severity tags already fill slots
      if (tg.code === '10%' && chosen.length >= 1) continue;
      chosen.push(tg);
      if (chosen.length >= maxTags) break;
    }

    if (chosen.length === 0 && showCleanBand && profile.band) {
      const bandCode = profile.isFno ? 'F&O' : profile.bandPct ? profile.bandPct + '%' : '';
      if (bandCode) chosen.push({ code: bandCode, tone: 'slate' });
    }

    if (chosen.length === 0) return '';

    const htmlTags = chosen
      .map((tg) => `<span class="nse-rtag nse-rtag--${escHtml(tg.tone)}">${escHtml(tg.code)}</span>`)
      .join('');

    return `<span class="nse-risk-strip" data-nse-risk-sym="${escHtml(clean)}" tabindex="0" aria-label="NSE risk details for ${escHtml(clean)}">${htmlTags}</span>`;
  }

  /**
   * Concise inline readout for MomentumCharts top header bar.
   */
  function renderChartHeaderStrip(sym) {
    const clean = normalizeSymbol(sym);
    if (!clean) return '';
    const profile = get(clean);
    if (!profile) return '';

    const parts = [];
    // Show top surveillance / series warning tags (up to 2)
    const warnTags = profile.tags.filter((t) => t.code !== 'MTF' && t.code !== '10%').slice(0, 2);
    if (warnTags.length > 0) {
      parts.push(
        warnTags
          .map((tg) => `<span class="nse-rtag nse-rtag--${escHtml(tg.tone)}">${escHtml(tg.code)}</span>`)
          .join(' '),
      );
    }

    // Circuit Band label (skip duplicating if already shown as 2%/5% tag)
    const hasBandTag = warnTags.some((t) => t.code === '2%' || t.code === '5%');
    if (!hasBandTag && profile.band) {
      const bandTxt = profile.isFno ? 'No Band · F&O' : profile.bandPct ? profile.bandPct + '% Band' : profile.band;
      parts.push(`<span class="nse-chart-band-txt">${escHtml(bandTxt)}</span>`);
    }

    // MTF Funded Value + 1D delta
    if (profile.mtfEligible && profile.mtfValueCr !== null) {
      let deltaHtml = '';
      if (profile.mtfValueChangePct !== null) {
        const cls =
          profile.mtfValueChangePct > 0.05
            ? 'nse-tt-delta--up'
            : profile.mtfValueChangePct < -0.05
              ? 'nse-tt-delta--down'
              : 'nse-tt-delta--flat';
        deltaHtml = ` <span class="${cls}">(${escHtml(fmtSignedPct(profile.mtfValueChangePct))})</span>`;
      }
      parts.push(`<span class="nse-chart-mtf-txt">MTF ${escHtml(fmtCr(profile.mtfValueCr))}${deltaHtml}</span>`);
    }

    if (parts.length === 0) return '';

    return `<span class="nse-chart-risk-strip" data-nse-risk-sym="${escHtml(clean)}" tabindex="0">${parts.join('<span class="nse-chart-risk-sep">·</span>')}</span>`;
  }

  /**
   * Full Stock Inspector Risk & MTF Profile card.
   */
  function renderInspectorCard(sym) {
    const clean = normalizeSymbol(sym);
    if (!clean) return '';
    const profile = get(clean);
    if (!profile) {
      if (!state.loaded) {
        return `<div class="nse-inspector-risk-card" data-nse-inspector-slot="${escHtml(clean)}">
          <div class="nse-ir-header"><span class="nse-ir-title">NSE Surveillance & Margin Profile</span><span class="nse-ir-status nse-tt-tier--watch">Loading...</span></div>
        </div>`;
      }
      return '';
    }

    const tierCls = 'tier-' + profile.riskTier;
    const statusCls = 'nse-tt-tier--' + profile.riskTier;
    const mgnText = profile.applicableMarginPct !== null ? profile.applicableMarginPct.toFixed(1) + '%' : '—';

    let mtfValHtml = '<span style="color:#94a3b8;">Not MTF Funded</span>';
    let mtfSubHtml = '';
    if (profile.mtfEligible && profile.mtfValueCr !== null) {
      mtfValHtml = `<span style="color:#38bdf8;">${escHtml(fmtCr(profile.mtfValueCr))}</span>`;
      const deltaParts = [];
      if (profile.mtfValueChangeCr !== null) {
        const cls =
          profile.mtfValueChangeCr > 0
            ? 'nse-tt-delta--up'
            : profile.mtfValueChangeCr < 0
              ? 'nse-tt-delta--down'
              : 'nse-tt-delta--flat';
        const pctStr = profile.mtfValueChangePct !== null ? ' (' + fmtSignedPct(profile.mtfValueChangePct) + ')' : '';
        deltaParts.push(`<span class="${cls}">1D ${escHtml(fmtSignedCr(profile.mtfValueChangeCr))}${escHtml(pctStr)}</span>`);
      }
      if (profile.mtfQty !== null) {
        deltaParts.push(`${escHtml(fmtQty(profile.mtfQty))} sh`);
      }
      if (deltaParts.length > 0) {
        mtfSubHtml = `<div class="nse-ir-metric-sub">${deltaParts.join(' · ')}</div>`;
      }
    }

    const flagsHtml =
      profile.flags.length > 0
        ? `<div class="nse-ir-flags">${profile.flags
            .map((f) => `<div class="nse-ir-flag-item">• ${escHtml(f)}</div>`)
            .join('')}</div>`
        : '';

    const regDate = (state.meta && state.meta.regIndDate) || 'NSE EOD';
    const mtfDate = (state.meta && state.meta.mtfDate) || '';

    return `
      <div class="nse-inspector-risk-card ${tierCls}" data-nse-inspector-card="${escHtml(clean)}">
        <div class="nse-ir-header">
          <span class="nse-ir-title">NSE Surveillance & Margin Profile</span>
          <span class="nse-ir-status ${statusCls}">${tierLabel(profile.riskTier)}</span>
        </div>
        <div class="nse-ir-summary">${escHtml(profile.summary)}</div>
        <div class="nse-ir-grid">
          <div>
            <div class="nse-ir-metric-label">Circuit Band</div>
            <div class="nse-ir-metric-val">${escHtml(formatBandLabel(profile))}</div>
          </div>
          <div>
            <div class="nse-ir-metric-label">Series & Settlement</div>
            <div class="nse-ir-metric-val">${escHtml(formatSeriesLabel(profile))}</div>
          </div>
          <div>
            <div class="nse-ir-metric-label">NSE Clearing Margin</div>
            <div class="nse-ir-metric-val">${escHtml(mgnText)}</div>
          </div>
          <div>
            <div class="nse-ir-metric-label">MTF Margin Funding</div>
            <div class="nse-ir-metric-val">${mtfValHtml}</div>
            ${mtfSubHtml}
          </div>
        </div>
        ${flagsHtml}
        <div class="nse-ir-footer">
          <span>NSE Reg Feed: ${escHtml(regDate)}</span>
          <span>${mtfDate ? 'MTF: ' + escHtml(mtfDate) : 'Official NSE Archives'}</span>
        </div>
      </div>
    `;
  }

  function hydrate(root) {
    if (!state.loaded || !root || !root.querySelectorAll) return;
    const slots = root.querySelectorAll('[data-nse-risk-slot]');
    for (let i = 0; i < slots.length; i++) {
      const el = slots[i];
      const sym = el.getAttribute('data-nse-risk-slot');
      const maxTags = Number(el.getAttribute('data-nse-max') || '2');
      const showMtf = el.getAttribute('data-nse-mtf') !== '0';
      el.outerHTML = renderInlineTags(sym, { maxTags, showMtf });
    }
    const inspSlots = root.querySelectorAll('[data-nse-inspector-slot]');
    for (let i = 0; i < inspSlots.length; i++) {
      const el = inspSlots[i];
      const sym = el.getAttribute('data-nse-inspector-slot');
      el.outerHTML = renderInspectorCard(sym);
    }
  }

  // =========================================================================
  // Single Shared Floating Hover Tooltip (Delegated, Viewport-Clamped)
  // =========================================================================
  let tooltipEl = null;
  let hideTimer = null;
  let activeAnchor = null;

  function ensureTooltip() {
    if (tooltipEl) return tooltipEl;
    tooltipEl = document.createElement('div');
    tooltipEl.id = 'nse-risk-tooltip';
    tooltipEl.setAttribute('role', 'tooltip');
    tooltipEl.addEventListener('pointerenter', () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    });
    tooltipEl.addEventListener('pointerleave', () => {
      scheduleHide();
    });
    document.body.appendChild(tooltipEl);
    return tooltipEl;
  }

  function buildTooltipHtml(profile) {
    const mgnText = profile.applicableMarginPct !== null ? profile.applicableMarginPct.toFixed(0) + '%' : '—';
    const flagsHtml =
      profile.flags.length > 0
        ? `<div class="nse-tt-flags">${profile.flags
            .map(
              (f) =>
                `<div class="nse-tt-flag-row ${profile.riskTier === 'restricted' ? 'is-restricted' : ''}"><span>•</span><span>${escHtml(f)}</span></div>`,
            )
            .join('')}</div>`
        : '';

    let mtfHtml = '';
    if (profile.mtfEligible && profile.mtfValueCr !== null) {
      let deltaHtml = '<span class="nse-tt-delta--flat">No 1D delta</span>';
      if (profile.mtfValueChangeCr !== null) {
        const cls =
          profile.mtfValueChangeCr > 0
            ? 'nse-tt-delta--up'
            : profile.mtfValueChangeCr < 0
              ? 'nse-tt-delta--down'
              : 'nse-tt-delta--flat';
        const pct = profile.mtfValueChangePct !== null ? ' (' + fmtSignedPct(profile.mtfValueChangePct) + ')' : '';
        deltaHtml = `<span class="${cls}">1D ${escHtml(fmtSignedCr(profile.mtfValueChangeCr))}${escHtml(pct)}</span>`;
      }
      mtfHtml = `
        <div class="nse-tt-mtf">
          <div class="nse-tt-mtf-head">
            <span>MTF Margin Funding</span>
            <span>${escHtml(fmtQty(profile.mtfQty))} shares</span>
          </div>
          <div class="nse-tt-mtf-row">
            <span class="nse-tt-mtf-val">${escHtml(fmtCr(profile.mtfValueCr))}</span>
            ${deltaHtml}
          </div>
        </div>
      `;
    }

    const regDate = (state.meta && state.meta.regIndDate) || '';
    const mtfDate = (state.meta && state.meta.mtfDate) || '';

    return `
      <div class="nse-tt-head">
        <span class="nse-tt-sym">${escHtml(profile.symbol)}</span>
        <span class="nse-tt-tier nse-tt-tier--${escHtml(profile.riskTier)}">${tierLabel(profile.riskTier)}</span>
      </div>
      <div class="nse-tt-summary">${escHtml(profile.summary)}</div>
      <div class="nse-tt-grid">
        <div>
          <span class="nse-tt-cell-label">Circuit Band</span>
          <span class="nse-tt-cell-val">${escHtml(formatBandLabel(profile))}</span>
        </div>
        <div>
          <span class="nse-tt-cell-label">Series</span>
          <span class="nse-tt-cell-val">${escHtml(profile.series)}${profile.isT2T ? ' (T2T)' : profile.isSme ? ' (SME)' : ''}</span>
        </div>
        <div>
          <span class="nse-tt-cell-label">NSE Margin</span>
          <span class="nse-tt-cell-val">${escHtml(mgnText)}</span>
        </div>
      </div>
      ${flagsHtml}
      ${mtfHtml}
      <div class="nse-tt-foot">
        <span>NSE Official</span>
        <span>${escHtml(regDate || mtfDate || 'Live EOD')}</span>
      </div>
    `;
  }

  function showTooltip(anchor, sym) {
    const profile = get(sym);
    if (!profile) return;
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    const el = ensureTooltip();
    activeAnchor = anchor;
    el.innerHTML = buildTooltipHtml(profile);
    el.classList.add('is-visible');

    // Measure & position within viewport bounds
    const rect = anchor.getBoundingClientRect();
    const ttRect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 8;

    let left = rect.left;
    if (left + ttRect.width > vw - 12) {
      left = Math.max(12, vw - ttRect.width - 12);
    }
    let top = rect.bottom + gap;
    if (top + ttRect.height > vh - 12) {
      top = Math.max(12, rect.top - ttRect.height - gap);
    }

    el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  function hideTooltipImmediate() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    activeAnchor = null;
    if (tooltipEl) {
      tooltipEl.classList.remove('is-visible');
    }
  }

  function scheduleHide() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(hideTooltipImmediate, 110);
  }

  function bindGlobalTooltipDelegates() {
    document.addEventListener('pointerover', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('[data-nse-risk-sym]') : null;
      if (!target) return;
      const sym = target.getAttribute('data-nse-risk-sym');
      if (sym) showTooltip(target, sym);
    });

    document.addEventListener('pointerout', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('[data-nse-risk-sym]') : null;
      if (!target) return;
      const rel = e.relatedTarget;
      if (rel && (target.contains(rel) || (tooltipEl && tooltipEl.contains(rel)))) return;
      scheduleHide();
    });

    document.addEventListener('focusin', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('[data-nse-risk-sym]') : null;
      if (!target) return;
      const sym = target.getAttribute('data-nse-risk-sym');
      if (sym) showTooltip(target, sym);
    });

    document.addEventListener('focusout', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('[data-nse-risk-sym]') : null;
      if (!target) return;
      scheduleHide();
    });

    document.addEventListener('scroll', hideTooltipImmediate, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideTooltipImmediate();
    });
  }

  // Expose public API immediately
  window.NseRisk = {
    load: loadMap,
    ready: () => loadMap(false),
    onReady,
    normalizeSymbol,
    get,
    isRisky,
    getExcludeRisky,
    setExcludeRisky,
    filterList,
    updateExcludeBtn,
    renderInlineTags,
    renderChartHeaderStrip,
    renderInspectorCard,
    hydrate,
    hideTooltip: hideTooltipImmediate,
    getMeta: () => state.meta,
    getMarketMtf: () => state.marketMtf,
    isLoaded: () => state.loaded,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      bindGlobalTooltipDelegates();
      loadMap(false);
    });
  } else {
    bindGlobalTooltipDelegates();
    loadMap(false);
  }
})();
