/* ==========================================================================
   Dashboard Institutional Command Center Controller
   Powers: Live Benchmark Tape, Multi-Engine Signal Convergence Radar,
           Sector RRG + News Buzz Overlay, and 3-Tab Right Command Rail.
   ========================================================================== */

(function () {
  'use strict';

  const LIVE_TICK_INTERVAL_MS = 5000;

  const state = {
    loading: false,
    loaded: false,
    liveTickLoading: false,
    liveTickTimer: null,
    lastPrices: {},
    data: null,
    convFilter: 'all', // 'all' | 'aplus' | 'multi' | 'earnings' | 'ep_bs' | 'news' | 'erisk' | 'watchlist'
    convSort: 'score', // 'score' | 'ai' | 'change1d' | 'rs' | 'trust'
    convSearch: '',
    convExpanded: false,
    railTab: 'news',   // 'news' | 'watchlist' | 'alerts'
    lastFetchTs: 0,
    partialRetryTimer: null,
    partialRetryCount: 0,
    aiScoring: false,
    autoSelectedAiSort: false,
  };

  window.dashboardSectorOverlay = window.dashboardSectorOverlay || {};

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtPrice(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return '--';
    return n >= 1000
      ? n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : n.toFixed(2);
  }

  function fmtPct(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '--';
    return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
  }

  function relTime(isoStr) {
    const ms = new Date(isoStr).getTime();
    if (!Number.isFinite(ms)) return '';
    const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (diffMin < 2) return 'Just now';
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.round(diffHr / 24);
    return `${diffDay}d ago`;
  }

  function buildSparklineSvg(points, tone) {
    if (!Array.isArray(points) || points.length < 2) return '';
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;
    const w = 58;
    const h = 22;
    const coords = points.map((p, i) => {
      const x = ((i / (points.length - 1)) * w).toFixed(1);
      const y = (h - 2 - ((p - min) / span) * (h - 4)).toFixed(1);
      return `${x},${y}`;
    });
    const color = tone === 'up' ? '#10b981' : tone === 'down' ? '#ef4444' : '#64748b';
    return `<svg class="dc-bench-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <polyline fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(' ')}" />
    </svg>`;
  }

  /* ---------- 1. Render Benchmark Tape ---------- */
  function renderBenchmarks(benchmarks) {
    if (Array.isArray(benchmarks) && benchmarks.length > 0 && typeof window.updateAstryxRailPulse === 'function') {
      window.updateAstryxRailPulse(benchmarks);
    }
    const container = document.getElementById('dc-benchmark-cells');
    if (!container) return;
    if (!Array.isArray(benchmarks) || benchmarks.length === 0) return;

    benchmarks.forEach((b) => {
      const cell = document.getElementById(`dc-bench-${b.key}`);
      if (!cell) return;
      const numPrice = Number(b.price);
      const prevPrice = state.lastPrices[b.key];
      const tickDir = (Number.isFinite(numPrice) && Number.isFinite(prevPrice) && numPrice !== prevPrice)
        ? (numPrice > prevPrice ? 'up' : 'down')
        : null;
      if (Number.isFinite(numPrice) && numPrice > 0) {
        state.lastPrices[b.key] = numPrice;
      }

      const chg = Number(b.changePct);
      const isUp = Number.isFinite(chg) && chg > 0;
      const isDown = Number.isFinite(chg) && chg < 0;
      // For VIX, rising volatility is bearish/caution tone
      const toneClass = b.isVix
        ? (isUp ? 'is-down' : isDown ? 'is-up' : 'is-flat')
        : (isUp ? 'is-up' : isDown ? 'is-down' : 'is-flat');
      const sparkTone = toneClass === 'is-up' ? 'up' : toneClass === 'is-down' ? 'down' : 'flat';
      const arrow = isUp ? '▲' : isDown ? '▼' : '';
      const trendCls = b.trendTone === 'bull' ? 'tone-bull' : b.trendTone === 'bear' ? 'tone-bear' : b.trendTone === 'warn' ? 'tone-warn' : '';

      // Initialize structure once so Odometer columns persist smoothly across 5s live ticks
      if (!cell.dataset.dcBenchMounted) {
        cell.innerHTML = `
          <div class="dc-bench-left">
            <span class="dc-bench-label"></span>
            <div class="dc-bench-price-row">
              <span class="dc-bench-price">--</span>
              <span class="dc-bench-chg is-flat"><span class="dc-bench-arrow"></span><span class="dc-bench-chg-val">--%</span></span>
            </div>
            <span class="dc-bench-meta"></span>
          </div>
          <span class="dc-bench-spark-slot"></span>
        `;
        cell.dataset.dcBenchMounted = '1';
      }

      const labelEl = cell.querySelector('.dc-bench-label');
      const priceEl = cell.querySelector('.dc-bench-price');
      const chgEl = cell.querySelector('.dc-bench-chg');
      const arrowEl = cell.querySelector('.dc-bench-arrow');
      const chgValEl = cell.querySelector('.dc-bench-chg-val');
      const metaEl = cell.querySelector('.dc-bench-meta');
      const sparkSlot = cell.querySelector('.dc-bench-spark-slot');

      if (labelEl) labelEl.textContent = b.label || '';
      if (metaEl) {
        metaEl.textContent = b.trendState || 'NSE Benchmark';
        metaEl.className = `dc-bench-meta ${trendCls}`.trim();
      }
      if (chgEl) {
        chgEl.className = `dc-bench-chg ${toneClass}`;
      }
      if (arrowEl) {
        arrowEl.textContent = arrow ? `${arrow} ` : '';
      }

      if (priceEl) {
        if (window.CommandOdometer && Number.isFinite(numPrice) && numPrice > 0) {
          window.CommandOdometer.set(priceEl, numPrice, {
            digits: numPrice >= 10000 ? 6 : numPrice >= 1000 ? 5 : 3,
            decimals: 2,
            group: numPrice >= 1000 ? 'indian' : false,
            fallback: '--'
          });
        } else {
          priceEl.textContent = fmtPrice(b.price);
        }
      }

      if (chgValEl) {
        if (window.CommandOdometer && Number.isFinite(chg)) {
          window.CommandOdometer.set(chgValEl, chg, {
            digits: Math.abs(chg) >= 10 ? 3 : 2,
            decimals: 2,
            group: false,
            signed: true,
            suffix: '%',
            fallback: '--%'
          });
        } else {
          chgValEl.textContent = fmtPct(b.changePct);
        }
      }

      if (sparkSlot) {
        sparkSlot.innerHTML = buildSparklineSvg(b.sparkline, sparkTone);
      }

      if (tickDir && priceEl) {
        priceEl.style.transition = 'color 180ms ease';
        priceEl.style.color = tickDir === 'up' ? '#34d399' : '#f87171';
        setTimeout(() => {
          if (priceEl.isConnected) priceEl.style.color = '';
        }, 700);
      }
      cell.onclick = () => {
        if (typeof window.openTradingView === 'function' && b.chartSymbol) {
          window.openTradingView(b.chartSymbol, { forceInApp: true });
        }
      };
    });
  }

  function isDashboardVisible() {
    if (document.hidden) return false;
    const view = document.getElementById('view-dashboard');
    return Boolean(view && view.classList.contains('active'));
  }

  async function loadLiveBenchmarks(force = false) {
    if (state.liveTickLoading) return;
    if (!force && !isDashboardVisible()) return;
    state.liveTickLoading = true;
    try {
      const url = `/api/dashboard/benchmarks-live${force ? '?refresh=1' : ''}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      if (json && json.success && Array.isArray(json.benchmarks) && json.benchmarks.length > 0) {
        if (state.data) state.data.benchmarks = json.benchmarks;
        renderBenchmarks(json.benchmarks);
      }
    } catch (_) {
      // Non-fatal; next 5s tick will retry automatically
    } finally {
      state.liveTickLoading = false;
    }
  }

  function startLiveBenchmarkPolling() {
    if (state.liveTickTimer) return;
    state.liveTickTimer = setInterval(() => {
      if (isDashboardVisible()) {
        loadLiveBenchmarks(false);
      }
    }, LIVE_TICK_INTERVAL_MS);
  }

  /* ---------- 2. Render Multi-Engine Signal Convergence Radar v2 ---------- */
  function getFilteredConvergenceItems() {
    const items = state.data?.convergence?.items || [];
    const q = (state.convSearch || '').trim().toUpperCase();
    const list = items.filter((item) => {
      if (state.convFilter === 'aplus' && !item.isAPlus) return false;
      if (state.convFilter === 'multi' && (item.convergenceCount || 0) < 2) return false;
      if (state.convFilter === 'earnings' && !item.engines?.earningsMomentum) return false;
      if (state.convFilter === 'ep_bs' && !item.engines?.ep && !item.engines?.bullSnort) return false;
      if (state.convFilter === 'news' && !item.engines?.newsCatalyst) return false;
      if (state.convFilter === 'erisk' && !item.risks?.upcomingEarningsRisk7d) return false;
      if (state.convFilter === 'watchlist' && !item.engines?.watchlist) return false;
      if (q) {
        const hay = `${item.symbol} ${item.name || ''} ${item.sector || ''} ${item.latestCatalyst || ''} ${item.thesis || ''}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.convSort === 'ai') {
      list.sort((a, b) => {
        const da = a.aiDecision?.status === 'scored' ? a.aiDecision : null;
        const db = b.aiDecision?.status === 'scored' ? b.aiDecision : null;
        if (Boolean(db) !== Boolean(da)) return Number(Boolean(db)) - Number(Boolean(da));
        if (da && db) {
          const sa = da.conviction?.score ?? -1;
          const sb = db.conviction?.score ?? -1;
          if (sb !== sa) return sb - sa;
          const pa = da.aPlusProbability ?? -1;
          const pb = db.aPlusProbability ?? -1;
          if (pb !== pa) return pb - pa;
        }
        return (Number(b.convergenceScore) || 0) - (Number(a.convergenceScore) || 0);
      });
    } else if (state.convSort === 'change1d') {
      list.sort((a, b) => (Number(b.change1d) || -999) - (Number(a.change1d) || -999));
    } else if (state.convSort === 'rs') {
      list.sort((a, b) => (Number(b.rsRating) || -1) - (Number(a.rsRating) || -1));
    } else if (state.convSort === 'trust') {
      list.sort((a, b) => (Number(b.trustScore) || -1) - (Number(a.trustScore) || -1));
    } else if (state.convFilter === 'erisk') {
      list.sort((a, b) => (a.risks?.upcomingEarningsDays ?? 99) - (b.risks?.upcomingEarningsDays ?? 99));
    }
    return list;
  }

  function renderConvergenceCounts() {
    const c = state.data?.convergence?.counts || {};
    const map = {
      'dc-cnt-all': c.all ?? 0,
      'dc-cnt-aplus': c.aPlus ?? 0,
      'dc-cnt-multi': c.multiEngine ?? 0,
      'dc-cnt-earnings': c.postEarnings ?? 0,
      'dc-cnt-epbs': c.epBullSnort ?? 0,
      'dc-cnt-news': c.newsCatalyst ?? 0,
      'dc-cnt-erisk': c.earningsRisk ?? 0,
      'dc-cnt-wl': c.watchlist ?? 0,
    };
    Object.entries(map).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (window.CommandOdometer) {
        window.CommandOdometer.set(el, Number(val) || 0, {
          digits: 4,
          decimals: 0,
          group: false,
          introFromZero: true
        });
      } else {
        el.textContent = String(val);
      }
    });
  }

  function renderConvergenceTable() {
    const tbody = document.getElementById('dc-convergence-tbody');
    const footInfo = document.getElementById('dc-conv-foot-info');
    const toggleMoreBtn = document.getElementById('dc-conv-toggle-more');
    const reviewQueueBtn = document.getElementById('dc-conv-review-queue');
    const saveWlBtn = document.getElementById('dc-conv-save-watchlist');
    if (!tbody) return;

    const filtered = getFilteredConvergenceItems();
    const limit = state.convExpanded ? 30 : 10;
    const rows = filtered.slice(0, limit);

    if (saveWlBtn) {
      saveWlBtn.disabled = filtered.length === 0;
      const span = saveWlBtn.querySelector('span');
      if (span) {
        span.textContent = filtered.length > 0 ? `Save to Watchlist (${filtered.length})` : 'Save to Watchlist';
      }
    }

    if (reviewQueueBtn) {
      reviewQueueBtn.disabled = filtered.length === 0;
      const span = reviewQueueBtn.querySelector('span');
      if (span) {
        span.textContent = filtered.length > 0 ? `Review in Charts (${Math.min(40, filtered.length)})` : 'Review in Charts';
      }
    }

    if (footInfo) {
      footInfo.textContent = filtered.length > 0
        ? `Showing ${rows.length} of ${filtered.length} converging NSE setups · Click any row to Inspect or open in Charts`
        : 'No setups match the current filter';
    }
    if (toggleMoreBtn) {
      if (filtered.length > 10) {
        toggleMoreBtn.style.display = 'inline';
        toggleMoreBtn.textContent = state.convExpanded ? 'Show Top 10' : `Show More (${Math.min(30, filtered.length)})`;
      } else {
        toggleMoreBtn.style.display = 'none';
      }
    }

    if (rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7">
            <div class="dc-empty">
              <span>No NSE stocks currently match this convergence filter.</span>
              <button type="button" class="dc-row-btn" onclick="window.dashboardCommand.setConvergenceFilter('all')">Reset Filter</button>
            </div>
          </td>
        </tr>`;
      return;
    }

    tbody.innerHTML = rows.map((item) => {
      const sym = esc(item.symbol);
      const chg = Number(item.change1d);
      const chgCls = Number.isFinite(chg) ? (chg > 0 ? 'dc-sent-bull' : chg < 0 ? 'dc-sent-bear' : 'dc-sent-neut') : 'dc-sent-neut';
      const w1 = Number(item.perf1w);
      const w1Cls = Number.isFinite(w1) ? (w1 > 0 ? 'dc-sent-bull' : w1 < 0 ? 'dc-sent-bear' : 'dc-sent-neut') : 'dc-sent-neut';

      const engineParts = [];
      if (item.engines?.ep) {
        const epTitle = item.epScore ? `Episodic Pivot · Score ${item.epScore}` : 'Episodic Pivot (EP)';
        engineParts.push(`<span class="dc-eng-ep" data-tip-title="${esc(epTitle)}" data-tip-category="Signal Engine" data-tip-meaning="High-volume episodic pivot breakout driven by a fresh fundamental or earnings catalyst." data-tip-tone="bullish">EP${item.epScore ? ` ${item.epScore}` : ''}</span>`);
      }
      if (item.engines?.earningsMomentum) {
        const rx = item.earningsReaction;
        const rxStr = rx?.day1Rx != null ? ` ${rx.day1Rx >= 0 ? '+' : ''}${Number(rx.day1Rx).toFixed(1)}%` : '';
        const rxMeaning = rx?.day1Rx != null
          ? `Positive post-earnings momentum (${rx.day1Rx >= 0 ? '+' : ''}${Number(rx.day1Rx).toFixed(1)}% Day-1 reaction) within 45 days of quarterly results.`
          : 'Strong YoY quarterly Sales & PAT momentum within 45 days of results.';
        engineParts.push(`<span class="dc-eng-earn" data-tip-title="Post-Result Momentum" data-tip-category="Signal Engine" data-tip-meaning="${esc(rxMeaning)}" data-tip-tone="bullish">Post-Result${rxStr}</span>`);
      }
      if (item.engines?.bullSnort) {
        engineParts.push(`<span class="dc-eng-bs" data-tip-title="Bull Snort Signal" data-tip-category="Signal Engine" data-tip-meaning="Institutional accumulation breakout triggered on strong volume around the 200-DMA structure." data-tip-tone="bullish">Bull Snort</span>`);
      }
      if (item.engines?.stage2Quality) {
        engineParts.push(`<span class="dc-eng-stage" data-tip-title="Weinstein Stage 2 Uptrend" data-tip-category="Trend Structure" data-tip-meaning="Price is trading in a confirmed Stage 2 advancing trend above rising key moving averages." data-tip-tone="bullish">Stage 2</span>`);
      }
      if (item.engines?.fundamentalQuality) {
        const isAccel = !!item.fundamentalFlags?.accelerating;
        const fLbl = isAccel ? '4Q Accel' : '4Q Quality';
        const fTitle = isAccel ? '4-Quarter Fundamental Acceleration' : '4-Quarter Fundamental Quality';
        const fMeaning = isAccel
          ? 'Latest quarterly Sales and PAT YoY growth is accelerating faster than the prior 3-quarter pace.'
          : 'Consistent 4-quarter fundamental strength across YoY Sales, PAT growth, and operating margins.';
        engineParts.push(`<span class="dc-eng-fund" data-tip-title="${fTitle}" data-tip-category="Fundamental Engine" data-tip-meaning="${fMeaning}" data-tip-tone="bullish">${fLbl}</span>`);
      }
      if (item.engines?.rrgLeading && item.rrgQuadrant) {
        engineParts.push(`<span class="dc-eng-rrg" data-tip-title="RRG ${esc(item.rrgQuadrant)}" data-tip-category="Sector Rotation" data-tip-meaning="Parent sector is positioned in the ${esc(item.rrgQuadrant)} quadrant on the weekly Relative Rotation Graph vs Nifty 50." data-tip-tone="bullish">RRG ${esc(item.rrgQuadrant)}</span>`);
      }
      if (item.engines?.screener) {
        engineParts.push(`<span data-tip-title="Momentum Screener Match" data-tip-category="Signal Engine" data-tip-meaning="Passes the core NSE momentum screener trend, liquidity, and relative strength filters.">Screener</span>`);
      }
      if (item.engines?.newsCatalyst && item.latestCatalyst) {
        const sTag = item.newsSentiment === 'Bullish' ? '+' : '';
        const newsMeaning = item.latestHeadline
          ? `${item.latestHeadline}`
          : `Recent high-impact ${item.newsSentiment ? item.newsSentiment.toLowerCase() : 'corporate'} news catalyst detected in Newsdesk.`;
        engineParts.push(`<span class="dc-eng-news" data-tip-title="${esc(item.latestCatalyst)}${sTag ? ' (Bullish)' : ''}" data-tip-category="News Catalyst" data-tip-meaning="${esc(newsMeaning)}" data-tip-tone="${sTag ? 'bullish' : 'neutral'}">${esc(item.latestCatalyst)}${sTag ? ` (${sTag})` : ''}</span>`);
      }
      if (item.engines?.watchlist) {
        engineParts.push(`<span class="dc-eng-wl" data-tip-title="In Your Watchlist" data-tip-category="Watchlist" data-tip-meaning="${sym} is currently tracked in one of your saved watchlists.">WL</span>`);
      }

      // Risk guardrail notices rendered clearly in amber/rose without clutter
      const riskParts = [];
      if (item.risks?.upcomingEarningsRisk7d) {
        const d = item.risks.upcomingEarningsDays;
        const whenStr = item.risks.upcomingEarningsDate ? `Scheduled for ${item.risks.upcomingEarningsDate}` : 'Scheduled within 7 days';
        riskParts.push(`<span class="dc-eng-erisk" data-tip-title="Upcoming Earnings Risk" data-tip-category="Event Risk Guardrail" data-tip-meaning="${esc(whenStr)}. Holding new breakouts into results carries gap risk." data-tip-tone="warning">E in ${d === 0 ? 'Today' : `${d}d`}</span>`);
      }
      if (item.risks?.bearishNews) {
        riskParts.push(`<span class="dc-eng-risk" data-tip-title="Bearish News Alert" data-tip-category="Risk Guardrail" data-tip-meaning="${esc(item.latestHeadline || 'High-impact bearish corporate news detected in Newsdesk.')}" data-tip-tone="warning">Bearish News</span>`);
      }
      if (item.risks?.surveillanceRisk) {
        riskParts.push(`<span class="dc-eng-risk" data-tip-title="NSE Surveillance Caution" data-tip-category="Risk Guardrail" data-tip-meaning="Stock carries an active NSE ASM, GSM, ESM, or Trade-to-Trade surveillance flag." data-tip-tone="warning">ASM/Risk</span>`);
      }
      if (item.risks?.tightBand) {
        riskParts.push(`<span class="dc-eng-risk" data-tip-title="5% Circuit Band" data-tip-category="Liquidity Guardrail" data-tip-meaning="Tight 5% daily price band increases gap-lock and execution slippage risk." data-tip-tone="caution">5% Band</span>`);
      }

      const engineStr = [...engineParts, ...riskParts].length > 0
        ? [...engineParts, ...riskParts].join('<span class="dc-sep">·</span>')
        : `<span class="dc-sent-neut">${esc(item.sector || 'NSE')}</span>`;

      const totalEng = item.totalEngines || 8;
      const scoreCls = item.isAPlus || item.convergenceCount >= 4 ? 'is-high' : item.convergenceCount >= 2 ? 'is-mid' : '';
      const wlCls = item.engines?.watchlist ? 'is-active-wl' : '';
      const wlLabel = item.engines?.watchlist ? 'Saved' : '+ WL';
      const wlTipTitle = item.engines?.watchlist ? `${sym} Saved in Watchlist` : `Add ${sym} to Watchlist`;
      const wlTipMeaning = item.engines?.watchlist
        ? `${sym} is already in your watchlist. Click to open Smart Watchlist and organize or add to another list.`
        : `Add ${sym} to your Smart Watchlist.`;

      const rsStr = item.rsRating != null ? `RS ${item.rsRating}` : 'RS --';
      const trustVal = item.trustScore != null ? Number(item.trustScore) : null;
      const trustCls = trustVal != null ? (trustVal >= 75 ? 'dc-sent-bull' : trustVal < 55 ? 'dc-sent-bear' : 'dc-sent-neut') : 'dc-sent-neut';
      const trustStr = trustVal != null ? `T ${trustVal}%` : 'T --';

      const topTags = [];
      if (item.isAPlus) {
        topTags.push('<span class="dc-tag-aplus" data-tip-title="A+ Convergence Setup" data-tip-category="Strict Shortlist" data-tip-meaning="5+ of 8 engines, Stage 2, active breakout/catalyst trigger, RS ≥85, within 8% of 52W high, and zero risk flags (capped at top 20)." data-tip-tone="bullish">A+</span>');
      }
      if (item.isNewToday) {
        topTags.push('<span class="dc-tag-new" data-tip-title="Fresh Trigger Today" data-tip-category="Fresh Signal" data-tip-meaning="Newly triggered in today\'s session across EP, Bull Snort, or high-impact Newsdesk feeds." data-tip-tone="bullish">NEW</span>');
      }

      const thesisLine = item.thesis
        ? `<span class="dc-sym-thesis" data-tip-title="${sym} Signal Thesis" data-tip-meaning="${esc(item.thesis)}">${esc(item.thesis)}</span>`
        : `<span class="dc-sym-sub">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(sym, { fallbackSector: item.sector || 'NSE Equity' }) : esc(item.sector || 'NSE Equity')}${item.rrgQuadrant && !item.engines?.rrgLeading ? ` · ${esc(item.rrgQuadrant)}` : ''}</span>`;

      const aiGradeCls = (grade) => {
        if (grade === 'A+') return 'is-aplus';
        if (grade === 'A') return 'is-a';
        if (grade === 'B') return 'is-b';
        return 'is-pass';
      };
      const aiD = item.aiDecision;
      let aiCellHtml = `<span class="dc-ai-empty" data-tip-title="Not AI-scored" data-tip-meaning="Click Score AI in Pre-Market Focus to evaluate shortlisted candidates with gemini-decision-2.">--</span>`;
      if (aiD && aiD.status === 'scored' && aiD.grade) {
        const pPct = aiD.aPlusProbability != null ? `${Math.round(aiD.aPlusProbability * 100)}%` : '--';
        const archShort = aiD.archetype?.label || 'Mixed Setup';
        const convStr = aiD.conviction?.score != null ? `${aiD.conviction.score.toFixed(1)}/4` : '--';
        const tipMeaning = `Grade ${aiD.grade} · P(A+) ${pPct} · Conviction ${convStr} · ${archShort}. Click for full 5-part rubric breakdown.`;
        aiCellHtml = `
          <button type="button" class="dc-ai-cell-btn" onclick="event.stopPropagation(); window.dashboardCommand.openRubricModal('${sym}')"
            data-tip-title="${sym} AI Decision" data-tip-meaning="${esc(tipMeaning)}">
            <span class="dc-ai-grade ${aiGradeCls(aiD.grade)}">${esc(aiD.grade)}</span>
            <span class="dc-ai-prob">${pPct}</span>
            <span class="dc-sub-mono dc-ai-arch">${esc(archShort)}</span>
          </button>`;
      } else if (aiD && (aiD.status === 'error' || aiD.status === 'blocked')) {
        aiCellHtml = `<span class="dc-ai-err" data-tip-title="AI Unavailable for ${sym}" data-tip-meaning="${esc(aiD.errorMessage || 'Could not evaluate this setup.')}">N/A</span>`;
      }

      return `
        <tr onclick="window.dashboardCommand.openInspector('${sym}')" data-tip-title="Inspect ${sym}" data-tip-meaning="Click row to open ${sym} in the Stock Inspector Drawer with chart, fundamentals, and trade plan.">
          <td>
            <div class="dc-sym-cell">
              <div class="dc-sym-top">
                <span class="dc-sym-ticker" data-tip-title="Open ${sym} Chart" data-tip-meaning="Open ${sym} in MomentumCharts in a new tab. Click anywhere else on the row to inspect.">${sym}</span>
                ${topTags.join('')}
                ${window.NseRisk ? window.NseRisk.renderInlineTags(sym, { maxTags: 1 }) : ''}
              </div>
              ${thesisLine}
            </div>
          </td>
          <td>
            <div class="dc-engine-meta">${engineStr}</div>
          </td>
          <td class="is-num">
            <div class="dc-conv-score ${scoreCls}" data-tip-title="Engine Confluence (${item.convergenceCount || 0}/${totalEng})" data-tip-meaning="${item.convergenceCount || 0} of ${totalEng} independent bullish engines active · Weighted conviction score ${item.convergenceScore ?? '--'} pts.">${item.convergenceCount || 0}/${totalEng}</div>
            <div class="dc-sub-mono">Pts ${item.convergenceScore ?? '--'}</div>
          </td>
          <td class="is-num dc-ai-td">
            ${aiCellHtml}
          </td>
          <td class="is-num">
            <div class="dc-rs-val" data-tip-title="Relative Strength &amp; Trust" data-tip-meaning="${rsStr} percentile vs NSE universe · Data &amp; setup Trust ${trustVal != null ? `${trustVal}%` : 'not rated'}.">${rsStr}</div>
            <div class="${trustCls} dc-sub-mono">${trustStr}</div>
          </td>
          <td class="is-num">
            <div>${item.close != null ? `₹${fmtPrice(item.close)}` : '--'}</div>
            <div class="${chgCls} dc-sub-mono">${fmtPct(item.change1d)} <span class="${w1Cls}" style="opacity:0.75;">(${fmtPct(item.perf1w)})</span></div>
          </td>
          <td class="is-num" onclick="event.stopPropagation()">
            <div class="dc-row-actions">
              <button type="button" class="dc-row-btn" onclick="window.dashboardCommand.openTickerNews('${sym}')" data-tip-title="${sym} Newsdesk Catalysts" data-tip-meaning="Open Newsdesk filtered to corporate announcements, earnings, and news catalysts for ${sym}.">News</button>
              <button type="button" class="dc-row-btn ${wlCls}" onclick="window.dashboardCommand.addWatchlist('${sym}', event)" data-tip-title="${wlTipTitle}" data-tip-meaning="${wlTipMeaning}" data-tip-tone="${item.engines?.watchlist ? 'bullish' : 'neutral'}">${wlLabel}</button>
            </div>
          </td>
        </tr>`;
    }).join('');
  }

  /* ---------- 3. Right Command Rail: High-Impact News ---------- */
  function renderHighImpactNews(newsList) {
    const body = document.getElementById('dc-rail-news-body');
    const countBadge = document.getElementById('dc-rail-news-count');
    if (countBadge) countBadge.textContent = String(Array.isArray(newsList) ? newsList.length : 0);
    if (!body) return;

    if (!Array.isArray(newsList) || newsList.length === 0) {
      body.innerHTML = `
        <div class="dc-empty">
          <span>No high-impact India catalysts cached yet.</span>
          <button type="button" class="dc-row-btn" onclick="if(typeof switchWorkspace==='function') switchWorkspace('newsdesk')">Open Newsdesk</button>
        </div>`;
      return;
    }

    body.innerHTML = newsList.map((n) => {
      const sentCls = n.sentiment === 'Bullish' ? 'dc-sent-bull' : n.sentiment === 'Bearish' ? 'dc-sent-bear' : 'dc-sent-neut';
      const impCls = n.impactScore >= 72 ? 'is-high' : '';
      const tickersHtml = (n.companies || []).map((sym) => {
        const safe = esc(sym);
        return `<button type="button" class="dc-ticker-link" onclick="event.stopPropagation(); window.dashboardCommand.openTradePlan('${safe}')" title="Open Trade Plan Drawer for ${safe}">${safe}</button>`;
      }).join('<span style="opacity:0.35">·</span>');

      const clusterStr = n.clusterCount > 1 ? `<span>+${n.clusterCount - 1} sources</span><span>·</span>` : '';

      return `
        <div class="dc-news-item" onclick="window.dashboardCommand.openNewsStory('${esc(n.id)}', '${esc(n.companies?.[0] || '')}')" title="Open in Newsdesk Terminal">
          <div class="dc-news-meta">
            <span class="dc-news-impact ${impCls}">Impact ${n.impactScore}</span>
            <span>·</span>
            <span>${esc(n.catalystType || 'Market')}</span>
            <span>·</span>
            <span class="${sentCls}">${esc(n.sentiment || 'Neutral')}</span>
          </div>
          <p class="dc-news-title">${esc(n.title)}</p>
          <div class="dc-news-foot">
            <div class="dc-news-tickers">${tickersHtml || `<span>${esc(n.sourceName || 'NSE Wire')}</span>`}</div>
            <span>${clusterStr}${esc(relTime(n.pubDate))}</span>
          </div>
        </div>`;
    }).join('');
  }

  /* ---------- 4. Right Command Rail: Watchlist Pulse ---------- */
  function renderWatchlistPulse(list) {
    const body = document.getElementById('dc-rail-wl-body');
    const countBadge = document.getElementById('dc-rail-wl-count');
    if (countBadge) countBadge.textContent = String(Array.isArray(list) ? list.length : 0);
    if (!body) return;

    if (!Array.isArray(list) || list.length === 0) {
      body.innerHTML = `
        <div class="dc-empty">
          <span>Your Watchlist is empty. Add stocks from Convergence Radar or Screener to track live catalysts and 1D moves here.</span>
          <button type="button" class="dc-row-btn" onclick="if(typeof switchWorkspace==='function') switchWorkspace('watchlist')">Open Watchlist</button>
        </div>`;
      return;
    }

    body.innerHTML = list.slice(0, 20).map((w) => {
      const sym = esc(w.symbol);
      const chg = Number(w.change1d);
      const chgCls = Number.isFinite(chg) ? (chg > 0 ? 'dc-sent-bull' : chg < 0 ? 'dc-sent-bear' : 'dc-sent-neut') : 'dc-sent-neut';
      const tags = [];
      if (w.isEp) tags.push('<span class="dc-eng-ep">EP</span>');
      if (w.isBullSnort) tags.push('<span class="dc-eng-bs">Bull Snort</span>');
      if (w.rrgQuadrant) tags.push(`<span>${esc(w.rrgQuadrant)}</span>`);
      if (w.latestCatalyst && w.newsImpactScore >= 52) tags.push(`<span>${esc(w.latestCatalyst)}</span>`);
      const taxHtml = window.StockTaxonomy
        ? window.StockTaxonomy.renderInline(w.symbol, { block: true, fallbackSector: w.sector || '' })
        : (w.sector ? `<span class="ms-tax-block"><span class="ms-tax-sector">${esc(w.sector)}</span></span>` : '');
      const metaStr = tags.length > 0 ? tags.join(' · ') : '';

      return `
        <div class="dc-wl-row" data-tax-symbol="${sym}" onclick="window.dashboardCommand.openTradePlan('${sym}')" title="Open Trade Plan Drawer for ${sym}">
          <div class="dc-wl-left">
            <span class="dc-wl-sym">${sym}${window.NseRisk ? window.NseRisk.renderInlineTags(sym, { maxTags: 1, showMtf: false }) : ''}</span>
            ${taxHtml}
            ${metaStr ? `<span class="dc-wl-meta">${metaStr}</span>` : ''}
          </div>
          <div class="dc-wl-right">
            <span class="dc-wl-price">${w.close != null ? `₹${fmtPrice(w.close)}` : '--'}</span>
            <span class="dc-wl-chg ${chgCls}">${fmtPct(w.change1d)}</span>
          </div>
        </div>`;
    }).join('');
  }

  /* ---------- 5. Sync Alert Count Badge & Rail Tabs ---------- */
  function setRailTab(tab) {
    if (!['news', 'watchlist', 'alerts'].includes(tab)) return;
    state.railTab = tab;
    document.querySelectorAll('.dc-rail-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.railTab === tab);
      btn.setAttribute('aria-selected', btn.dataset.railTab === tab ? 'true' : 'false');
    });
    document.querySelectorAll('.dc-rail-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `dc-rail-pane-${tab}`);
    });
  }

  function syncAlertTabBadge() {
    const src = document.getElementById('alert-log-count');
    const dst = document.getElementById('dc-rail-alerts-count');
    if (!src || !dst) return;
    const count = parseInt(src.textContent || '0', 10) || 0;
    dst.textContent = String(count);
    dst.classList.toggle('has-alerts', count > 0);
  }

  function aiGradeToneClass(grade) {
    if (grade === 'A+') return 'is-aplus';
    if (grade === 'A') return 'is-a';
    if (grade === 'B') return 'is-b';
    return 'is-pass';
  }

  function renderAiStatusUi(aiStatus) {
    const modeTag = document.getElementById('dc-focus-ai-badge');
    const banner = document.getElementById('dc-focus-ai-banner');
    const bannerTxt = document.getElementById('dc-focus-ai-banner-text');
    const retryBtn = document.getElementById('dc-focus-ai-retry');
    const rescoreBtn = document.getElementById('dc-focus-rescore-ai');
    const rescoreLabel = document.getElementById('dc-focus-rescore-label');
    const dot = document.getElementById('dc-focus-ai-dot');

    const st = state.aiScoring ? 'running' : (aiStatus?.state || 'unscored');
    const isAiActive = (st === 'ready' || st === 'partial') && Number(aiStatus?.scoredCount || 0) > 0;

    if (modeTag) {
      modeTag.hidden = false;
      modeTag.classList.toggle('is-ai', isAiActive);
      modeTag.classList.toggle('is-warn', st === 'unavailable' || st === 'unconfigured' || st === 'partial');
      if (st === 'running') {
        modeTag.textContent = 'Scoring…';
      } else if (isAiActive) {
        const ago = aiStatus?.evaluatedAt ? ` · ${relTime(aiStatus.evaluatedAt)}` : '';
        modeTag.textContent = `AI Hybrid${ago}`;
      } else if (st === 'unavailable' || st === 'unconfigured') {
        modeTag.textContent = 'Rule-Based · AI Off';
      } else {
        modeTag.textContent = 'Rule-Based';
      }
    }

    if (rescoreBtn) {
      rescoreBtn.disabled = state.aiScoring;
      rescoreBtn.classList.toggle('is-running', state.aiScoring);
    }
    if (dot) dot.classList.toggle('is-pulsing', state.aiScoring);
    if (rescoreLabel) {
      rescoreLabel.textContent = state.aiScoring
        ? 'Scoring…'
        : isAiActive
          ? 'Re-score AI'
          : 'Score AI';
    }

    if (banner && bannerTxt) {
      let msg = '';
      let tone = '';
      let showRetry = false;
      if (st === 'running') {
        const n = aiStatus?.candidateCount || 35;
        msg = `Evaluating up to ${n} shortlisted setups with gemini-decision-2…`;
        tone = 'is-running';
      } else if (st === 'unavailable' || st === 'unconfigured') {
        msg = aiStatus?.message || 'AI scoring unavailable — showing rule-based shortlist.';
        tone = 'is-warn';
        showRetry = st === 'unavailable';
      } else if (st === 'partial' && aiStatus?.message) {
        msg = aiStatus.message;
        tone = 'is-warn';
        showRetry = true;
      } else if (aiStatus?.staleCache && aiStatus?.message) {
        msg = aiStatus.message;
        tone = 'is-info';
        showRetry = true;
      } else if (st === 'unscored' && aiStatus?.message) {
        msg = aiStatus.message;
        tone = 'is-info';
      }

      if (msg) {
        banner.hidden = false;
        banner.className = `dc-ai-banner ${tone}`.trim();
        bannerTxt.textContent = msg;
        if (retryBtn) {
          retryBtn.style.display = showRetry ? 'inline-flex' : 'none';
          retryBtn.disabled = state.aiScoring;
        }
      } else {
        banner.hidden = true;
      }
    }
  }

  function renderFocusBrief(focusBrief) {
    const grid = document.getElementById('dc-focus-brief-grid');
    const metaEl = document.getElementById('dc-focus-meta');
    const badgeEl = document.getElementById('dc-focus-count-badge');
    const filterBtn = document.getElementById('dc-focus-filter-aplus');
    if (!grid) return;

    const aiStatus = focusBrief?.aiStatus || state.data?.aiStatus || null;
    renderAiStatusUi(aiStatus);

    const isAiActive = focusBrief?.mode === 'ai_hybrid';
    const items = Array.isArray(focusBrief?.items) ? focusBrief.items : [];
    const aPlusCount = Number(focusBrief?.aPlusCount ?? state.data?.convergence?.counts?.aPlus ?? 0);
    const aPlusCap = Number(focusBrief?.aPlusCap ?? state.data?.convergence?.counts?.aPlusCap ?? 20);
    const ruleAPlusCount = Number(focusBrief?.ruleAPlusCount ?? state.data?.convergence?.counts?.ruleAPlus ?? aPlusCount);
    const freshCount = Number(focusBrief?.freshCount ?? 0);

    if (badgeEl) {
      badgeEl.textContent = items.length ? `Top ${items.length}` : 'Top 5';
    }
    if (filterBtn) {
      filterBtn.textContent = `View A+ (${aPlusCount})`;
    }
    if (metaEl) {
      const capNote = aPlusCount >= aPlusCap ? ` (capped at ${aPlusCap})` : '';
      const freshNote = freshCount > 0 ? ` · ${freshCount} fresh trigger${freshCount === 1 ? '' : 's'} today` : '';
      if (isAiActive) {
        metaEl.textContent = `${aPlusCount} AI-verified A+ from ${ruleAPlusCount} rule A+${capNote}${freshNote} · Sector-diversified conviction ranking`;
      } else {
        metaEl.textContent = `${aPlusCount} strict rule-based A+ setups${capNote}${freshNote} · Sector-diversified focus for today`;
      }
    }

    if (!items.length) {
      grid.innerHTML = '<div class="dc-focus-empty">No clean Stage 2 focus setups qualified in the current feed.</div>';
      return;
    }

    grid.innerHTML = items.map((item, idx) => {
      const sym = esc(item.symbol || '');
      const chg = Number(item.change1d);
      const chgValid = Number.isFinite(chg);
      const chgCls = !chgValid ? 'dc-sent-neut' : chg > 0 ? 'dc-sent-bull' : chg < 0 ? 'dc-sent-bear' : 'dc-sent-neut';
      const sectorTxt = esc(item.sector || 'NSE');
      const triggerTxt = esc(item.triggerLabel || 'Stage 2');
      const whyTxt = esc(item.whyLine || `${item.convergenceCount || 0}/${item.totalEngines || 8} eng`);
      const priceStr = item.close != null ? `₹${fmtPrice(item.close)}` : '--';
      const pctStr = chgValid ? fmtPct(chg) : '--';
      const newTag = item.isNewToday ? '<span class="dc-tag-new">NEW</span>' : '';
      const aPlusTag = item.isAPlus ? '<span class="dc-tag-aplus">A+</span>' : '';
      const wlTag = item.isWatchlist ? '<span class="dc-focus-wl" title="Saved in Watchlist">WL</span>' : '';

      const aiD = item.aiDecision;
      let aiRowHtml = '';
      if (aiD && aiD.status === 'scored' && aiD.grade) {
        const pPct = aiD.aPlusProbability != null ? `${Math.round(aiD.aPlusProbability * 100)}%` : '--';
        const convStr = aiD.conviction?.score != null ? `${aiD.conviction.score.toFixed(1)}/4` : '--';
        aiRowHtml = `
          <div class="dc-focus-ai-row" onclick="event.stopPropagation(); window.dashboardCommand.openRubricModal('${sym}')"
            role="button" tabindex="0"
            onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();window.dashboardCommand.openRubricModal('${sym}');}"
            data-tip-title="${sym} AI Rubric" data-tip-meaning="Calibrated P(A+) ${pPct} · Conviction ${convStr}. Click for full 5-part breakdown.">
            <span class="dc-ai-grade ${aiGradeToneClass(aiD.grade)}">${esc(aiD.grade)}</span>
            <span class="dc-focus-ai-stat">P(A+) <strong>${pPct}</strong></span>
            <span class="dc-focus-ai-stat">${convStr}</span>
          </div>`;
      }

      return `
        <article class="dc-focus-item" role="button" tabindex="0"
          onclick="window.dashboardCommand.openInspector('${sym}')"
          onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.dashboardCommand.openInspector('${sym}');}"
          data-tip-title="Inspect ${sym}" data-tip-meaning="${esc(item.name || sym)} · ${whyTxt}">
          <div class="dc-focus-item-top">
            <div class="dc-focus-sym-wrap">
              <span class="dc-focus-rank">${idx + 1}</span>
              <span class="dc-focus-sym" title="Open ${sym} in MomentumCharts (new tab)">${sym}</span>
              ${aPlusTag}${newTag}${wlTag}
            </div>
            <span class="dc-focus-trigger">${triggerTxt}</span>
          </div>
          <div class="dc-focus-sector">${sectorTxt}</div>
          <div class="dc-focus-price-row">
            <span class="dc-focus-price">${priceStr}</span>
            <span class="dc-focus-chg ${chgCls}">${pctStr}</span>
          </div>
          ${aiRowHtml}
          <div class="dc-focus-why">${whyTxt}</div>
          <div class="dc-focus-actions" onclick="event.stopPropagation()">
            <button type="button" class="dc-row-btn" onclick="window.dashboardCommand.openTickerNews('${sym}')">News</button>
            ${aiD && aiD.status === 'scored' ? `<button type="button" class="dc-row-btn" onclick="window.dashboardCommand.openRubricModal('${sym}')">Rubric</button>` : ''}
          </div>
        </article>`;
    }).join('');
  }

  function renderSyncNote(syncStatus) {
    const el = document.getElementById('dc-conv-sync-note');
    if (!el) return;
    if (syncStatus && syncStatus.isPartial && Array.isArray(syncStatus.missing) && syncStatus.missing.length > 0) {
      el.textContent = `Still syncing ${syncStatus.missing.join(', ')} — counts will update automatically.`;
      el.hidden = false;
    } else {
      el.textContent = '';
      el.hidden = true;
    }
  }

  /* ---------- 6. Data Fetching ---------- */
  async function loadCommandCenter(force = false, opts = {}) {
    if (state.loading) return;
    const bypassCache = Boolean(force || opts?.bypassCache);
    const prevWasPartial = Boolean(state.data?.syncStatus?.isPartial);
    if (!bypassCache && !prevWasPartial && state.loaded && Date.now() - state.lastFetchTs < 30_000) return;
    if (state.partialRetryTimer) {
      clearTimeout(state.partialRetryTimer);
      state.partialRetryTimer = null;
    }
    state.loading = true;

    const refreshBtn = document.getElementById('dc-refresh-all-btn');
    if (refreshBtn) refreshBtn.classList.add('is-loading');

    try {
      const url = `/api/dashboard/command-center${force ? '?refresh=1' : ''}`;
      const fetchOpts = bypassCache
        ? { cache: 'no-store', headers: { 'x-swr-bypass': '1' } }
        : undefined;
      const res = await fetch(url, fetchOpts);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !data.success) throw new Error(data?.error || 'Invalid payload');

      state.data = data;
      state.loaded = true;
      state.lastFetchTs = Date.now();

      // Publish Sector RRG + News Buzz overlay globally for Sector Heatmap
      window.dashboardSectorOverlay = data.sectorOverlay || {};

      if (
        !state.autoSelectedAiSort &&
        (data.aiStatus?.state === 'ready' || data.aiStatus?.state === 'partial') &&
        Number(data.aiStatus?.scoredCount || 0) > 0
      ) {
        state.autoSelectedAiSort = true;
        const sortEl = document.getElementById('dc-conv-sort');
        if (sortEl && state.convSort === 'score') {
          state.convSort = 'ai';
          sortEl.value = 'ai';
        }
      }

      renderSyncNote(data.syncStatus);
      renderBenchmarks(data.benchmarks || []);
      renderFocusBrief(data.focusBrief || null);
      renderConvergenceCounts();
      renderConvergenceTable();
      renderHighImpactNews(data.highImpactNews || []);
      renderWatchlistPulse(data.watchlistPulse || []);

      // Re-render Sector Heatmap so RRG quadrants & news buzz immediately appear
      if (typeof window.renderBreadthSectorHeatmap === 'function') {
        window.renderBreadthSectorHeatmap();
      }

      if (data.syncStatus?.isPartial) {
        if (state.partialRetryCount < 3) {
          state.partialRetryCount += 1;
          state.partialRetryTimer = setTimeout(() => {
            state.partialRetryTimer = null;
            loadCommandCenter(false, { bypassCache: true });
          }, 5000);
        }
      } else {
        state.partialRetryCount = 0;
      }
    } catch (err) {
      console.warn('[Dashboard Command Center] Load notice:', err);
      const tbody = document.getElementById('dc-convergence-tbody');
      if (tbody && !state.loaded) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7">
              <div class="dc-empty">
                <span>Could not load signal convergence feed right now.</span>
                <button type="button" class="dc-row-btn" onclick="window.dashboardCommand.refresh(true)">Retry</button>
              </div>
            </td>
          </tr>`;
      }
    } finally {
      state.loading = false;
      if (refreshBtn) refreshBtn.classList.remove('is-loading');
    }
  }

  async function runAiScoring(force = false) {
    if (state.aiScoring) return;
    if (!state.loaded) {
      await loadCommandCenter(false, { bypassCache: true });
    }
    state.aiScoring = true;
    renderAiStatusUi(state.data?.aiStatus || null);

    try {
      const res = await fetch('/api/dashboard/command-center/ai-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: Boolean(force) }),
      });
      const json = await res.json().catch(() => null);
      if (json && json.aiStatus && state.data) {
        state.data.aiStatus = json.aiStatus;
        if (state.data.focusBrief) state.data.focusBrief.aiStatus = json.aiStatus;
      }
      if (res.ok && json?.success) {
        state.lastFetchTs = 0;
        await loadCommandCenter(false, { bypassCache: true });
      } else {
        if (typeof window.showToast === 'function') {
          window.showToast(json?.error || json?.aiStatus?.message || 'AI scoring unavailable — keeping rule-based picks.', 'info');
        }
      }
    } catch (err) {
      if (state.data) {
        state.data.aiStatus = {
          ...(state.data.aiStatus || {}),
          state: 'unavailable',
          message: 'AI scoring request failed — showing rule-based shortlist.',
        };
        if (state.data.focusBrief) state.data.focusBrief.aiStatus = state.data.aiStatus;
      }
      if (typeof window.showToast === 'function') {
        window.showToast('AI scoring unavailable — showing rule-based shortlist.', 'info');
      }
    } finally {
      state.aiScoring = false;
      renderAiStatusUi(state.data?.aiStatus || null);
    }
  }

  function closeRubricModal() {
    const modal = document.getElementById('dc-ai-rubric-modal');
    if (modal) modal.hidden = true;
  }

  function openRubricModal(symbol) {
    const clean = String(symbol || '').trim().toUpperCase();
    const modal = document.getElementById('dc-ai-rubric-modal');
    const titleEl = document.getElementById('dc-rubric-title');
    const subEl = document.getElementById('dc-rubric-sub');
    const bodyEl = document.getElementById('dc-rubric-body');
    if (!modal || !bodyEl) return;
    if (modal.parentElement !== document.body) {
      document.body.appendChild(modal);
    }

    const focusHit = (state.data?.focusBrief?.items || []).find((i) => i.symbol === clean);
    const convHit = (state.data?.convergence?.items || []).find((i) => i.symbol === clean);
    const item = convHit || focusHit;
    const d = item?.aiDecision || focusHit?.aiDecision;
    if (!item || !d || d.status !== 'scored') return;

    const pPct = (v) => (v != null && Number.isFinite(Number(v)) ? `${Math.round(Number(v) * 100)}%` : '--');
    const archLabel = d.archetype?.label || 'Mixed Setup';
    const convScore = d.conviction?.score != null ? `${d.conviction.score.toFixed(2)} / ${d.conviction.maxScore || 4}` : '--';
    const cleanRiskPct = d.riskTrapProbability != null ? pPct(1 - d.riskTrapProbability) : '--';

    if (titleEl) titleEl.textContent = `${clean} · AI Rubric Breakdown`;
    if (subEl) {
      const ts = d.evaluatedAt ? `Scored ${relTime(d.evaluatedAt)}` : 'Cached';
      subEl.textContent = `gemini-decision-2 · ${archLabel} · ${ts} · ${d.aiQualifiedAPlus ? 'Verified A+' : 'Below A+ Gate'}`;
    }

    const metricRow = (label, valueText, pct01, toneCls) => `
      <div class="dc-rubric-metric">
        <div class="dc-rubric-metric-top">
          <span>${esc(label)}</span>
          <strong>${esc(valueText)}</strong>
        </div>
        <div class="dc-rubric-bar-track">
          <div class="dc-rubric-bar-fill ${toneCls}" style="width:${Math.max(2, Math.min(100, Math.round((pct01 || 0) * 100)))}%"></div>
        </div>
      </div>`;

    const convDistRows = Object.entries(d.conviction?.probabilities || {})
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([idx, prob]) => {
        const rawLbl = String(d.conviction?.legend?.[idx] || `Level ${idx}`).split(':')[0];
        return `
          <div class="dc-rubric-dist-row">
            <span class="dc-rubric-dist-lbl">${esc(idx)} · ${esc(rawLbl)}</span>
            <div class="dc-rubric-bar-track"><div class="dc-rubric-bar-fill is-neutral" style="width:${Math.max(0, Math.min(100, Math.round(Number(prob) * 100)))}%"></div></div>
            <span class="dc-rubric-dist-val">${pPct(prob)}</span>
          </div>`;
      }).join('');

    const archLabelsMap = {
      episodic_pivot: 'Episodic Pivot',
      earnings_drift: 'Earnings Drift',
      stage2_breakout: 'Stage 2 Breakout',
      news_catalyst: 'Catalyst Thrust',
      trend_continuation: 'Trend Pullback',
      other: 'Mixed Setup',
    };
    const archRows = Object.entries(d.archetype?.probabilities || {})
      .sort(([, a], [, b]) => Number(b) - Number(a))
      .slice(0, 4)
      .map(([k, prob]) => `
        <div class="dc-rubric-dist-row">
          <span class="dc-rubric-dist-lbl">${esc(archLabelsMap[k] || k)}</span>
          <div class="dc-rubric-bar-track"><div class="dc-rubric-bar-fill is-accent" style="width:${Math.max(0, Math.min(100, Math.round(Number(prob) * 100)))}%"></div></div>
          <span class="dc-rubric-dist-val">${pPct(prob)}</span>
        </div>`).join('');

    const headlinesHtml = Array.isArray(d.headlinesEvaluated) && d.headlinesEvaluated.length
      ? `<div class="dc-rubric-section">
          <div class="dc-rubric-sec-title">News Headlines Evaluated (${d.headlinesEvaluated.length})</div>
          <ul class="dc-rubric-headlines">${d.headlinesEvaluated.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
        </div>`
      : '';

    bodyEl.innerHTML = `
      <div class="dc-rubric-summary">
        <span class="dc-ai-grade is-lg ${aiGradeToneClass(d.grade)}">${esc(d.grade || 'Pass')}</span>
        <div class="dc-rubric-summary-meta">
          <div>Conviction Score: <strong>${convScore}</strong></div>
          <div>Archetype: <strong>${esc(archLabel)}</strong> (${pPct(d.archetype?.confidence)})</div>
        </div>
        <div class="dc-rubric-summary-meta is-right">
          <div>Gate: <strong>${d.aiQualifiedAPlus ? 'Pass (A+)' : 'Filtered Out'}</strong></div>
          <div>Rule A+: <strong>${item.ruleAPlus ? 'Yes' : 'No'}</strong></div>
        </div>
      </div>

      <div class="dc-rubric-section">
        <div class="dc-rubric-sec-title">Calibrated Rubric Gates</div>
        ${metricRow('True Institutional A+ Probability', pPct(d.aPlusProbability), d.aPlusProbability, 'is-good')}
        ${metricRow('Material Bullish Catalyst', pPct(d.catalystProbability), d.catalystProbability, 'is-accent')}
        ${metricRow('Clean Setup (Low Trap/Headline Risk)', cleanRiskPct, d.riskTrapProbability != null ? 1 - d.riskTrapProbability : 0, (d.riskTrapProbability ?? 0) >= 0.5 ? 'is-risk' : 'is-good')}
      </div>

      ${convDistRows ? `<div class="dc-rubric-section"><div class="dc-rubric-sec-title">5-Level Conviction Distribution</div>${convDistRows}</div>` : ''}
      ${archRows ? `<div class="dc-rubric-section"><div class="dc-rubric-sec-title">Setup Archetype Probabilities</div>${archRows}</div>` : ''}
      ${headlinesHtml}
    `;

    modal.hidden = false;
  }

  /* ---------- 7. Cross-Workspace Actions ---------- */
  function openInspector(symbol) {
    const clean = String(symbol || '').trim().toUpperCase();
    if (!clean) return;
    if (typeof window.closeTradeDrawer === 'function') {
      window.closeTradeDrawer();
    }
    if (typeof window.openAstryxInspector === 'function') {
      const items = state.data?.convergence?.items || [];
      const hit = items.find((i) => i.symbol === clean) || null;
      const snap = hit
        ? {
            ticker: hit.symbol,
            symbol: hit.symbol,
            name: hit.name,
            sector: hit.sector,
            close: hit.close,
            change: hit.change1d,
            perf_w: hit.perf1w,
            ep_score: hit.epScore,
          }
        : { ticker: clean, symbol: clean };
      window.openAstryxInspector(clean, snap);
      return;
    }
    openTradePlan(clean);
  }

  function openTradePlan(symbol) {
    const clean = String(symbol || '').trim().toUpperCase();
    if (!clean) return;
    if (typeof window.closeAstryxInspector === 'function') {
      window.closeAstryxInspector(true);
    }
    if (typeof window.openTradeDrawerFromRRG === 'function') {
      window.openTradeDrawerFromRRG(clean);
      return;
    }
    if (typeof window.openTradingView === 'function') {
      window.openTradingView(`${clean}.NS`, { forceInApp: true });
    }
  }

  function openTickerNews(symbol) {
    const clean = String(symbol || '').trim().toUpperCase();
    if (!clean) return;
    if (typeof window.switchWorkspace === 'function') {
      window.switchWorkspace('newsdesk');
    }
    setTimeout(() => {
      if (typeof window.onNewsdeskTickerClick === 'function') {
        window.onNewsdeskTickerClick(clean);
      } else if (window.newsdeskTerminal && typeof window.newsdeskTerminal.inspectStock === 'function') {
        window.newsdeskTerminal.inspectStock(clean);
      }
    }, 180);
  }

  function openNewsStory(articleId, firstTicker) {
    if (typeof window.switchWorkspace === 'function') {
      window.switchWorkspace('newsdesk');
    }
    setTimeout(() => {
      if (window.newsdeskTerminal && typeof window.newsdeskTerminal.selectArticle === 'function' && articleId) {
        window.newsdeskTerminal.selectArticle(articleId);
      } else if (firstTicker && typeof window.onNewsdeskTickerClick === 'function') {
        window.onNewsdeskTickerClick(firstTicker);
      }
    }, 220);
  }

  function addWatchlist(symbol, ev) {
    const clean = String(symbol || '').trim().toUpperCase();
    if (!clean) return;
    if (typeof window.addToWatchlist === 'function') {
      window.addToWatchlist(clean, ev);
    }
    // Optimistically reflect saved state in UI
    const items = state.data?.convergence?.items || [];
    const hit = items.find((i) => i.symbol === clean);
    if (hit && hit.engines) {
      hit.engines.watchlist = true;
      renderConvergenceTable();
    }
    const focusItems = state.data?.focusBrief?.items || [];
    const fHit = focusItems.find((i) => i.symbol === clean);
    if (fHit) {
      fHit.isWatchlist = true;
      renderFocusBrief(state.data.focusBrief);
    }
  }

  function getRadarFilterMeta() {
    const filterMap = {
      all: { label: 'All Setups', defaultWl: 'Convergence Setups' },
      aplus: { label: 'A+ Setups', defaultWl: 'A+ Convergence Setups' },
      multi: { label: '2+ Engines', defaultWl: 'Multi-Engine Setups' },
      earnings: { label: 'Post-Earnings', defaultWl: 'Post-Earnings Leaders' },
      ep_bs: { label: 'EP & Bull Snort', defaultWl: 'EP & Bull Snort' },
      news: { label: 'News Catalysts', defaultWl: 'News Catalysts' },
      erisk: { label: 'Earnings Risk', defaultWl: 'Earnings Watch' },
      watchlist: { label: 'Watchlist', defaultWl: 'Main Watchlist' },
    };
    const sortMap = {
      score: 'Conviction',
      change1d: '1D %',
      rs: 'RS Rating',
      trust: 'Trust %',
    };
    const meta = filterMap[state.convFilter] || filterMap.all;
    const labels = [meta.label];
    const search = (state.convSearch || '').trim();
    if (search) labels.push(search);
    return {
      filterLabel: meta.label,
      filterLabels: labels,
      defaultWatchlistName: meta.defaultWl,
      sortLabel: sortMap[state.convSort] || 'Conviction',
    };
  }

  function saveConvergenceToWatchlist() {
    const filtered = getFilteredConvergenceItems();
    if (!filtered.length) {
      if (typeof window.showToast === 'function') {
        window.showToast('No Signal Convergence setups match the current filter to save.', 'warning');
      }
      return;
    }

    const tickers = filtered.map((item) => item.symbol).filter(Boolean);
    const meta = getRadarFilterMeta();

    if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
      window.SmartWatchlist.open({
        viewId: 'view-dashboard',
        tickers,
        contextOverride: {
          screenLabel: 'Signal Convergence Radar',
          prefix: 'Radar',
          defaultWatchlistName: meta.defaultWatchlistName,
          filterLabels: meta.filterLabels,
          fallbackSection: meta.filterLabel,
          sortLabel: meta.sortLabel,
          visibleTickers: tickers,
        },
        onSaved: (res) => {
          const savedList = Array.isArray(res?.added_tickers) && res.added_tickers.length
            ? res.added_tickers
            : tickers.slice(0, 150);
          const savedSet = new Set(savedList.map((s) => String(s || '').trim().toUpperCase()));
          const allItems = state.data?.convergence?.items || [];
          let wlCount = 0;
          allItems.forEach((it) => {
            if (it.engines && savedSet.has(String(it.symbol || '').toUpperCase())) {
              it.engines.watchlist = true;
            }
            if (it.engines?.watchlist) wlCount += 1;
          });
          if (state.data?.convergence?.counts) {
            state.data.convergence.counts.watchlist = wlCount;
          }
          renderConvergenceCounts();
          renderConvergenceTable();
        },
      });
      return;
    }

    if (typeof window.showToast === 'function') {
      window.showToast('Smart Watchlist picker is still loading. Please try again in a moment.', 'info');
    }
  }

  function openFocusQueue(startSymbol) {
    const focusItems = Array.isArray(state.data?.focusBrief?.items) ? state.data.focusBrief.items : [];
    const source = focusItems.length ? focusItems : getFilteredConvergenceItems().slice(0, 5);
    if (!source.length) return;
    const cleanStart = startSymbol ? String(startSymbol).trim().toUpperCase() : source[0].symbol;
    const queue = source.map((item) => ({
      ticker: item.symbol,
      close: Number(item.close || 0),
      change_pct: Number(item.change1d || 0),
      sector: item.sector || '',
    }));
    if (typeof window.loadMomentumChartQueue === 'function') {
      window.loadMomentumChartQueue(queue, cleanStart);
    } else if (typeof window.openMomentumChart === 'function') {
      window.openMomentumChart(cleanStart, { sameTab: true });
    } else if (typeof window.switchWorkspace === 'function') {
      window.switchWorkspace('charts');
    }
  }

  function openConvergenceChart(startSymbol) {
    const filtered = getFilteredConvergenceItems().slice(0, 40);
    const cleanStart = startSymbol ? String(startSymbol).trim().toUpperCase() : (filtered[0]?.symbol || '');
    if (!cleanStart) return;
    const queue = filtered.map((item) => ({
      ticker: item.symbol,
      close: Number(item.close || 0),
      change_pct: Number(item.change1d || 0),
      sector: item.sector || '',
    }));
    if (!queue.some((q) => q.ticker === cleanStart)) {
      queue.unshift({ ticker: cleanStart, close: 0, change_pct: 0, sector: '' });
    }
    if (typeof window.loadMomentumChartQueue === 'function') {
      window.loadMomentumChartQueue(queue, cleanStart);
    } else if (typeof window.openMomentumChart === 'function') {
      window.openMomentumChart(cleanStart, { sameTab: true });
    } else if (typeof window.switchWorkspace === 'function') {
      window.switchWorkspace('charts');
    }
  }

  function setConvergenceFilter(filterKey) {
    state.convFilter = filterKey || 'all';
    state.convExpanded = false;
    document.querySelectorAll('.dc-conv-filter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.convFilter === state.convFilter);
    });
    renderConvergenceTable();
  }

  function bindEvents() {
    const searchEl = document.getElementById('dc-conv-search');
    if (searchEl) {
      searchEl.addEventListener('input', (e) => {
        state.convSearch = e.target.value || '';
        renderConvergenceTable();
      });
    }

    const sortEl = document.getElementById('dc-conv-sort');
    if (sortEl) {
      sortEl.addEventListener('change', (e) => {
        state.convSort = e.target.value || 'score';
        renderConvergenceTable();
      });
    }

    const saveWlBtn = document.getElementById('dc-conv-save-watchlist');
    if (saveWlBtn) {
      saveWlBtn.addEventListener('click', () => {
        saveConvergenceToWatchlist();
      });
    }

    const focusOpenChartsBtn = document.getElementById('dc-focus-open-charts');
    if (focusOpenChartsBtn) {
      focusOpenChartsBtn.addEventListener('click', () => {
        openFocusQueue(null);
      });
    }

    const focusRescoreBtn = document.getElementById('dc-focus-rescore-ai');
    if (focusRescoreBtn) {
      focusRescoreBtn.addEventListener('click', () => {
        runAiScoring(true);
      });
    }

    const focusFilterAPlusBtn = document.getElementById('dc-focus-filter-aplus');
    if (focusFilterAPlusBtn) {
      focusFilterAPlusBtn.addEventListener('click', () => {
        setConvergenceFilter('aplus');
        const tableWrap = document.querySelector('.dc-conv-toolbar');
        if (tableWrap && typeof tableWrap.scrollIntoView === 'function') {
          tableWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeRubricModal();
    });

    const reviewQueueBtn = document.getElementById('dc-conv-review-queue');
    if (reviewQueueBtn) {
      reviewQueueBtn.addEventListener('click', () => {
        openConvergenceChart(null);
      });
    }

    document.querySelectorAll('.dc-conv-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setConvergenceFilter(btn.dataset.convFilter || 'all');
      });
    });

    const toggleMoreBtn = document.getElementById('dc-conv-toggle-more');
    if (toggleMoreBtn) {
      toggleMoreBtn.addEventListener('click', () => {
        state.convExpanded = !state.convExpanded;
        renderConvergenceTable();
      });
    }

    document.querySelectorAll('.dc-rail-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        setRailTab(btn.dataset.railTab || 'news');
      });
    });

    const refreshBtn = document.getElementById('dc-refresh-all-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        await loadCommandCenter(true);
        if (typeof window.fetchLiveBreadth === 'function') {
          window.fetchLiveBreadth();
        }
        if (state.data?.aiStatus?.state !== 'unconfigured') {
          runAiScoring(false);
        }
      });
    }

    // Observe #alert-log-count so Alerts tab badge stays live
    const alertCountEl = document.getElementById('alert-log-count');
    if (alertCountEl && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(syncAlertTabBadge);
      obs.observe(alertCountEl, { childList: true, characterData: true, subtree: true });
      syncAlertTabBadge();
    }
  }

  async function hydrateFastMarketRegime() {
    try {
      const res = await fetch('/api/breadth-latest');
      if (!res.ok) return;
      const json = await res.json();
      if (json && json.data && typeof window.hydrateMarketRegimeFromApi === 'function') {
        window.hydrateMarketRegimeFromApi(json.data);
      }
    } catch (e) {
      // Non-fatal: full /api/scan will populate Market Regime shortly after
    }
  }

  function init() {
    bindEvents();
    if (window.SmartWatchlist && typeof window.SmartWatchlist.registerContextProvider === 'function') {
      window.SmartWatchlist.registerContextProvider('view-dashboard', () => {
        const filtered = getFilteredConvergenceItems();
        const meta = getRadarFilterMeta();
        return {
          screenLabel: 'Signal Convergence Radar',
          prefix: 'Radar',
          defaultWatchlistName: meta.defaultWatchlistName,
          filterLabels: meta.filterLabels,
          fallbackSection: meta.filterLabel,
          sortLabel: meta.sortLabel,
          visibleTickers: filtered.map((i) => i.symbol).filter(Boolean),
        };
      });
    }
    hydrateFastMarketRegime();
    loadCommandCenter(false);
    startLiveBenchmarkPolling();

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isDashboardVisible()) {
        loadLiveBenchmarks(false);
      }
    });
  }

  window.dashboardCommand = {
    refresh: (force) => loadCommandCenter(Boolean(force)),
    refreshBenchmarks: (force) => loadLiveBenchmarks(Boolean(force)),
    runAiScoring: (force) => runAiScoring(Boolean(force)),
    openRubricModal,
    closeRubricModal,
    setConvergenceFilter,
    setRailTab,
    openInspector,
    openFocusQueue,
    openConvergenceChart,
    saveConvergenceToWatchlist,
    openTradePlan,
    openTickerNews,
    openNewsStory,
    addWatchlist,
  };
  window.initDashboardCommandCenter = () => {
    hydrateFastMarketRegime();
    const wasLoaded = state.loaded;
    loadCommandCenter(false);
    if (wasLoaded) {
      loadLiveBenchmarks(false);
    }
    startLiveBenchmarkPolling();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
