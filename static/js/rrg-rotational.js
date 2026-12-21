/**
 * Quantpedia Sector Momentum Rotational System Controller (RRG Workspace)
 * Implements all 6 integrated capabilities:
 *  1. 11-Sector Rotational Leaderboard with multi-horizon momentum & rank delta
 *  2. Configurable lookbacks (1M/3M/6M/10M/12M/Blended), Top-N, Vol-Adj, & Faber Cash Shield
 *  3. RRG Quadrant x Rotational Confluence alerts + Canvas Top-N Overlay data provider
 *  4. NSE Execution Bridge (Liquid Sector ETFs + Top Constituent Leaders + Smart Watchlist / Charts / TV Copy)
 *  5. Interactive High-DPI Walk-Forward Monthly Backtester (Equity Curve + Drawdown + Monthly Log)
 *  6. Month-End Rebalance Diff Checklist & 1-Click Trade Journal Sync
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

  const rotState = {
    lookback: 'blended',
    topN: 3,
    weighting: 'raw',
    cashFilter: 'sma10',
    rebalanceFreq: 'monthly',
    years: 5,
    data: null,
    isLoading: false,
    error: null,
    loadSeq: 0,
    showOverlay: true,
    showMonthlyLog: false,
    hoverIdx: null,
    bound: false
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type);
    }
  }

  function isLightTheme() {
    const b = document.body;
    const h = document.documentElement;
    return (
      b?.getAttribute('data-theme') === 'light' ||
      b?.getAttribute('data-astryx-theme') === 'light' ||
      h?.getAttribute('data-theme') === 'light' ||
      b?.classList.contains('light-mode')
    );
  }

  function fmtPct(val, decimals = 1, showPlus = true) {
    if (val === null || val === undefined || isNaN(val)) return '--';
    const n = Number(val);
    const sign = showPlus && n > 0 ? '+' : '';
    return `${sign}${n.toFixed(decimals)}%`;
  }

  function fmtInrCompact(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return '--';
    if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)}Cr`;
    if (n >= 100000) return `₹${(n / 100000).toFixed(2)}L`;
    return `₹${Math.round(n).toLocaleString('en-IN')}`;
  }

  function valCls(v) {
    if (v === null || v === undefined || isNaN(v)) return '';
    return Number(v) > 0 ? 'rrg-val-pos' : Number(v) < 0 ? 'rrg-val-neg' : '';
  }

  function getRrgSectorSnapshotMap() {
    const map = new Map();
    const term = window.rrgTerminal;
    if (!term || !term.state) return map;
    const frames = term.state.frames || [];
    let items = [];
    if (term.state.mode === 'sectors' && frames.length) {
      const idx = Math.max(0, Math.min(frames.length - 1, term.state.currentFrameIdx || 0));
      items = frames[idx]?.items || [];
    } else if (Array.isArray(term.state.lastSectorItems) && term.state.lastSectorItems.length) {
      items = term.state.lastSectorItems;
    }
    for (const it of items) {
      if (it && it.name) map.set(it.name, it);
    }
    return map;
  }

  function getTopNMap() {
    const map = new Map();
    if (!rotState.data || !Array.isArray(rotState.data.rankings)) return map;
    for (const r of rotState.data.rankings) {
      if (r.rank <= rotState.topN) {
        map.set(r.sector, {
          rank: r.rank,
          signal: r.signal,
          activeScore: r.activeScore,
          allocationPct: r.allocationPct
        });
      }
    }
    return map;
  }

  function isValidRotationalPayload(json) {
    return Boolean(
      json &&
      json.success === true &&
      !json.transient_gateway_html &&
      json.allocation &&
      Array.isArray(json.rankings) &&
      json.rankings.length > 0 &&
      json.rebalance &&
      json.backtest &&
      json.backtest.metrics
    );
  }

  async function loadRotationalData(force = false, opts = {}) {
    const seq = ++rotState.loadSeq;
    const retryAttempt = Number(opts.retryAttempt || 0);
    rotState.isLoading = true;
    rotState.error = null;
    updateLoadingUI(true);

    const params = new URLSearchParams({
      lookback: rotState.lookback,
      topN: String(rotState.topN),
      weighting: rotState.weighting,
      cashFilter: rotState.cashFilter,
      rebalanceFreq: rotState.rebalanceFreq,
      years: String(rotState.years)
    });
    if (force) params.set('force', '1');

    try {
      const res = await fetch(`/api/rrg/rotational?${params.toString()}`);
      const json = await res.json();
      if (seq !== rotState.loadSeq) return;

      if (json && json.transient_gateway_html && retryAttempt < 2) {
        rotState.isLoading = false;
        setTimeout(() => {
          if (seq === rotState.loadSeq) {
            loadRotationalData(force, { ...opts, retryAttempt: retryAttempt + 1 });
          }
        }, 900 * (retryAttempt + 1));
        return;
      }

      if (!res.ok || !isValidRotationalPayload(json)) {
        throw new Error(json?.error || 'Rotational engine is warming up — please retry in a moment');
      }

      rotState.data = json;
      rotState.error = null;
      renderAll();

      // Trigger RRG canvas redraw so Top-N overlay rings appear immediately
      if (window.rrgTerminal && typeof window.rrgTerminal.scheduleCanvasDraw === 'function') {
        window.rrgTerminal.scheduleCanvasDraw();
      }
      if (opts.notify) {
        toast('Sector Momentum Rotational System updated.', 'success');
      }
    } catch (err) {
      if (seq !== rotState.loadSeq) return;
      rotState.error = err?.message || 'Unable to load Rotational System data';
      renderErrorState(rotState.error);
    } finally {
      if (seq === rotState.loadSeq) {
        rotState.isLoading = false;
        updateLoadingUI(false);
      }
    }
  }

  function updateLoadingUI(loading) {
    const btn = document.getElementById('btn-rot-refresh');
    if (btn) btn.disabled = loading;
    if (loading && !rotState.data) {
      const tbody = document.getElementById('rot-rankings-tbody');
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="12" class="rrg-table-empty">Fetching 5Y monthly NSE sector series &amp; computing walk-forward backtest...</td></tr>`;
      }
    }
  }

  function renderErrorState(msg) {
    const tbody = document.getElementById('rot-rankings-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="12" class="rrg-table-empty">${esc(msg)} · <button type="button" class="rot-exec-link" data-rot-retry="1">Retry</button></td></tr>`;
    }
    const summaryEl = document.getElementById('rot-regime-summary');
    if (summaryEl) summaryEl.textContent = msg;
  }

  function renderAll() {
    if (!isValidRotationalPayload(rotState.data)) return;
    syncTabBadge();
    renderConfluenceStrip();
    renderRankingsTable();
    renderRebalanceChecklist();
    renderExecutionBridge();
    renderBacktestPanel();
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      const pane = document.getElementById('rrg-btab-pane-rotational');
      if (pane) window.lucide.createIcons({ root: pane });
    }
  }

  function syncTabBadge() {
    const badge = document.getElementById('rrg-btab-count-rot');
    const alloc = rotState.data && rotState.data.allocation;
    if (!badge || !alloc) return;
    const activeCount = Array.isArray(alloc.activeSectors) ? alloc.activeSectors.length : 0;
    if (Number(alloc.cashSlots) > 0) {
      badge.textContent = `${activeCount}/${rotState.topN} · Cash`;
    } else {
      badge.textContent = `Top ${rotState.topN}`;
    }
  }

  function evaluateConfluence(row, rrgItem) {
    if (!rrgItem) {
      return { quad: null, label: '--', cls: '', note: '', kind: 'none' };
    }
    const q = rrgItem.quadrant;
    const qCls = `q-${String(q || '').toLowerCase()}`;
    let note = '';
    let kind = 'neutral';

    if (row.rank <= rotState.topN) {
      if (q === 'Leading' || q === 'Improving') {
        note = 'Aligned';
        kind = 'aligned';
      } else if (q === 'Weakening') {
        note = 'Early cooling';
        kind = 'warn';
      } else if (q === 'Lagging') {
        note = 'RRG divergence';
        kind = 'warn';
      }
    } else if (row.rank <= rotState.topN + 2) {
      if (q === 'Improving' && rrgItem.isClockwise) {
        note = 'Next-month contender';
        kind = 'contender';
      } else if (q === 'Leading') {
        note = 'Rising fast';
        kind = 'contender';
      }
    }
    return { quad: q, label: q, cls: qCls, note, kind };
  }

  function renderConfluenceStrip() {
    const d = rotState.data;
    if (!d) return;
    const summaryEl = document.getElementById('rot-regime-summary');
    const signalsEl = document.getElementById('rot-confluence-signals');
    const metaEl = document.getElementById('rot-meta-caption');
    const allocReadout = document.getElementById('rot-allocation-readout');

    const lookbackLabels = {
      '1m': '1-Month',
      '3m': '3-Month',
      '6m': '6-Month',
      '10m': '10-Month',
      '12m': '12-Month',
      blended: 'Blended (1/3/6/12M)'
    };
    const cashLabels = {
      none: 'Cash Shield Off',
      sma10: '10M SMA Cash Shield',
      abs_pos: 'Absolute Momentum > 0'
    };

    if (metaEl) {
      metaEl.textContent = `${lookbackLabels[d.config.lookback] || 'Blended'} · Top ${d.config.topN} equal-weight · ${cashLabels[d.config.cashFilter]} · As of ${d.asOfDate}`;
    }

    if (summaryEl) {
      summaryEl.innerHTML = `
        <span>${esc(d.allocation.regimeVerdict)}</span>
        <span class="rot-sep">·</span>
        <span>Active: ${d.allocation.activeSectors.length ? esc(d.allocation.activeSectors.join(', ')) : 'LIQUIDBEES (100%)'}</span>
      `;
    }

    if (allocReadout) {
      allocReadout.textContent = `Equity ${d.allocation.equityPct.toFixed(0)}% · Cash ${d.allocation.cashPct.toFixed(0)}%`;
    }

    if (!signalsEl) return;
    const rrgMap = getRrgSectorSnapshotMap();
    const aligned = [];
    const warnings = [];
    const contenders = [];

    for (const row of d.rankings) {
      const c = evaluateConfluence(row, rrgMap.get(row.sector));
      if (c.kind === 'aligned') aligned.push(row.sector);
      else if (c.kind === 'warn') warnings.push(`${row.sector} (${c.quad})`);
      else if (c.kind === 'contender') contenders.push(`#${row.rank} ${row.sector}`);
    }

    const parts = [];
    if (aligned.length) {
      parts.push(
        `<span class="rot-conf-item" data-rot-focus-sector="${esc(aligned[0])}" title="Top-N Rotational leaders confirmed in RRG Leading/Improving">` +
          `<span class="rot-conf-k is-aligned">RRG Aligned</span> ${esc(aligned.join(', '))}` +
          `</span>`
      );
    }
    if (warnings.length) {
      const firstWarn = warnings[0].split(' (')[0];
      parts.push(
        `<span class="rot-conf-item" data-rot-focus-sector="${esc(firstWarn)}" title="Top-N Rotational holding showing short-term cooling on RRG">` +
          `<span class="rot-conf-k is-warn">Early Exhaustion</span> ${esc(warnings.join(', '))}` +
          `</span>`
      );
    }
    if (contenders.length) {
      const firstCont = contenders[0].replace(/^#\d+\s+/, '');
      parts.push(
        `<span class="rot-conf-item" data-rot-focus-sector="${esc(firstCont)}" title="Rank #${rotState.topN + 1}–#${rotState.topN + 2} sector rotating clockwise into leadership">` +
          `<span class="rot-conf-k is-contender">Next-Month Watch</span> ${esc(contenders.join(', '))}` +
          `</span>`
      );
    }

    signalsEl.innerHTML = parts.length
      ? parts.join('<span class="rot-sep">·</span>')
      : `<span>RRG confluence syncs automatically with weekly/daily JdK quadrants</span>`;
  }

  function renderRankingsTable() {
    const d = rotState.data;
    const tbody = document.getElementById('rot-rankings-tbody');
    const scoreTh = document.getElementById('rot-th-score');
    if (!d || !tbody) return;

    if (scoreTh) {
      scoreTh.textContent = d.config.weighting === 'vol_adj' ? 'Vol-Adj Score' : 'Active Score';
    }

    const rrgMap = getRrgSectorSnapshotMap();
    tbody.innerHTML = d.rankings
      .map((row) => {
        const dotColor = SECTOR_COLORS[row.sector] || '#94a3b8';
        const deltaHtml =
          row.rankDelta > 0
            ? `<span class="rot-rank-delta up">▲${row.rankDelta}</span>`
            : row.rankDelta < 0
            ? `<span class="rot-rank-delta down">▼${Math.abs(row.rankDelta)}</span>`
            : `<span class="rot-rank-delta flat">–</span>`;

        const conf = evaluateConfluence(row, rrgMap.get(row.sector));
        const confHtml = conf.quad
          ? `<span class="rot-conf-tag ${conf.cls}">${esc(conf.label)}</span>${conf.note ? `<span class="rot-conf-note">· ${esc(conf.note)}</span>` : ''}`
          : `<span class="rrg-val-muted">--</span>`;

        let sigCls = 'sig-out';
        let sigLabel = 'ROTATE OUT';
        if (row.signal === 'HOLD') {
          sigCls = 'sig-hold';
          sigLabel = `HOLD TOP ${d.config.topN}`;
        } else if (row.signal === 'CASH_SHIELD') {
          sigCls = 'sig-cash';
          sigLabel = 'CASH SHIELD';
        } else if (row.signal === 'ON_DECK') {
          sigCls = 'sig-deck';
          sigLabel = 'ON DECK';
        }

        const rowCls =
          row.signal === 'HOLD'
            ? 'rot-rank-row is-top-hold'
            : row.signal === 'CASH_SHIELD'
            ? 'rot-rank-row is-cash-shield'
            : 'rot-rank-row';

        const smaTxt = row.distSma10Pct !== null ? fmtPct(row.distSma10Pct, 1) : '--';
        const smaCls = row.aboveSma10 ? 'rrg-val-pos' : 'rrg-val-neg';

        return `
          <tr class="${rowCls}" data-rot-focus-sector="${esc(row.sector)}" title="Click to focus ${esc(row.sector)} on the RRG canvas">
            <td class="num"><span class="rot-rank-num">#${row.rank}</span>${deltaHtml}</td>
            <td>
              <span class="rrg-table-entity">
                <span class="rrg-entity-dot" style="background:${dotColor};"></span>
                <span>${esc(row.sector)}</span>
              </span>
            </td>
            <td class="num ${valCls(row.ret1m)}">${fmtPct(row.ret1m, 1)}</td>
            <td class="num ${valCls(row.ret3m)}">${fmtPct(row.ret3m, 1)}</td>
            <td class="num ${valCls(row.ret6m)}">${fmtPct(row.ret6m, 1)}</td>
            <td class="num ${valCls(row.ret10m)}">${fmtPct(row.ret10m, 1)}</td>
            <td class="num ${valCls(row.ret12m)}">${fmtPct(row.ret12m, 1)}</td>
            <td class="num ${valCls(row.activeScore)}"><strong>${fmtPct(row.activeScore, 1)}</strong></td>
            <td class="num ${smaCls}">${smaTxt}</td>
            <td>${confHtml}</td>
            <td><span class="rot-sig-text ${sigCls}">${sigLabel}</span></td>
            <td class="num">${row.allocationPct > 0 ? `<strong>${row.allocationPct.toFixed(1)}%</strong>` : '<span class="rrg-val-muted">0%</span>'}</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderRebalanceChecklist() {
    const d = rotState.data;
    if (!d || !d.rebalance) return;
    const countEl = document.getElementById('rot-rebalance-countdown');
    const listEl = document.getElementById('rot-rebalance-diff-list');

    if (countEl) {
      const days = d.rebalance.tradingDaysLeft;
      const dayLabel = days === 0 ? 'Month-end rebalance session today' : `${days} trading session${days === 1 ? '' : 's'} to ${d.rebalance.nextRebalanceDate}`;
      countEl.textContent = `${dayLabel} · vs ${d.rebalance.prevMonthLabel} close`;
    }

    if (!listEl) return;
    const items = d.rebalance.diff || [];
    if (!items.length) {
      listEl.innerHTML = `<div class="rrg-table-empty">No rebalance changes detected vs prior month-end.</div>`;
      return;
    }

    listEl.innerHTML = items
      .map((item) => {
        const dotColor = SECTOR_COLORS[item.sector] || '#f59e0b';
        let actCls = 'act-keep';
        let actTxt = 'KEEP';
        if (item.action === 'BUY') {
          actCls = 'act-buy';
          actTxt = 'BUY IN';
        } else if (item.action === 'EXIT') {
          actCls = 'act-exit';
          actTxt = 'ROTATE OUT';
        } else if (item.action === 'TO_CASH') {
          actCls = 'act-tocash';
          actTxt = 'TO LIQUIDBEES';
        }
        const weightFlow = `${Number(item.prevWeight || 0).toFixed(0)}% → ${Number(item.nextWeight || 0).toFixed(0)}%`;
        return `
          <div class="rot-diff-item">
            <div class="rot-diff-top">
              <span class="rot-diff-sector">
                <span class="rrg-entity-dot" style="background:${dotColor};"></span>
                <span>${esc(item.sector)}</span>
              </span>
              <span class="rot-diff-act ${actCls}">${actTxt}</span>
            </div>
            <div class="rot-diff-meta">
              <span>${esc(item.etfSymbol)} · ${esc(item.reason)}</span>
              <span class="rot-diff-weight">${weightFlow}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderExecutionBridge() {
    const d = rotState.data;
    const grid = document.getElementById('rot-execution-grid');
    if (!d || !grid) return;

    const activeRows = d.rankings.filter((r) => r.signal === 'HOLD');
    const cards = activeRows.map((row) => {
      const dotColor = SECTOR_COLORS[row.sector] || '#38bdf8';
      const etf = row.etf || {};
      const etfPrice = etf.ltp !== null && etf.ltp !== undefined ? `₹${Number(etf.ltp).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : 'NSE ETF';
      const etfRet = etf.ret1m !== null && etf.ret1m !== undefined ? `1M ${fmtPct(etf.ret1m, 1)}` : (etf.isProxy ? 'Sector Proxy' : 'Direct Index ETF');
      const etfRetCls = valCls(etf.ret1m);

      const leaders = (row.topStocks || []).slice(0, 4);
      const leadersHtml = leaders.length
        ? leaders
            .map((st) => {
              const badgesTxt = Array.isArray(st.badges) && st.badges.length ? st.badges.join(' / ') : 'Constituent';
              const hasPerf = st.perf_m !== null && st.perf_m !== undefined && Number.isFinite(Number(st.perf_m));
              const perfTxt = hasPerf ? fmtPct(Number(st.perf_m), 1) : '—';
              return `
                <div class="rot-leader-row" data-rot-open-chart="${esc(st.ticker)}" title="Open ${esc(st.ticker)} in MomentumCharts">
                  <div>
                    <span class="rot-leader-sym" title="Open ${esc(st.ticker)} in MomentumCharts (new tab)">${esc(st.ticker)}</span>
                    <span class="rot-leader-sigs">${esc(badgesTxt)}</span>
                  </div>
                  <span class="rot-leader-perf ${hasPerf ? valCls(Number(st.perf_m)) : ''}">${perfTxt}</span>
                </div>
              `;
            })
            .join('')
        : `<div class="rrg-table-empty">No live constituent quotes yet</div>`;

      return `
        <div class="rot-exec-card">
          <div class="rot-exec-top">
            <div>
              <div class="rot-exec-sector-name">
                <span class="rrg-entity-dot" style="background:${dotColor};"></span>
                <span>#${row.rank} ${esc(row.sector)}</span>
              </div>
              <div class="rot-exec-sub">Score ${fmtPct(row.activeScore, 1)} · 10M SMA ${fmtPct(row.distSma10Pct, 1)} · ${row.epCount + row.bullSnortCount} signals</div>
            </div>
            <div class="rot-exec-weight">
              ${row.allocationPct.toFixed(1)}%
              <span class="rot-exec-weight-sub">Target Slot</span>
            </div>
          </div>

          <div class="rot-etf-strip">
            <div>
              <div class="rot-etf-sym">${esc(etf.symbol || 'NIFTYBEES')}</div>
              <div class="rot-etf-name">${esc(etf.name || 'NSE Sector ETF')}</div>
            </div>
            <div class="rot-etf-price">
              <div>${etfPrice}</div>
              <div class="rot-etf-ret ${etfRetCls}">${etfRet}</div>
            </div>
          </div>

          <div class="rot-leaders-head">
            <span>Top Momentum Constituents</span>
            <span>1M Perf</span>
          </div>
          <div class="rot-leaders-list">${leadersHtml}</div>

          <div class="rot-exec-footer">
            <button type="button" class="rot-exec-link" data-rot-drill-sector="${esc(row.sector)}">Drill on RRG</button>
            <button type="button" class="rot-exec-link" data-rot-save-sector="${esc(row.sector)}">Save Watchlist</button>
            <button type="button" class="rot-exec-link" data-rot-charts-sector="${esc(row.sector)}">Charts Queue</button>
          </div>
        </div>
      `;
    });

    // Add Cash Shield card whenever cashPct > 0
    if (d.allocation.cashPct > 0) {
      const cashEtf = d.cashEtf || { symbol: 'LIQUIDBEES', name: 'Nippon India ETF Liquid BeES', ltp: 1000 };
      const shieldedNames = d.rankings
        .filter((r) => r.signal === 'CASH_SHIELD')
        .map((r) => `#${r.rank} ${r.sector}`)
        .join(', ');
      cards.push(`
        <div class="rot-exec-card is-cash-card">
          <div class="rot-exec-top">
            <div>
              <div class="rot-exec-sector-name">
                <span class="rrg-entity-dot" style="background:#f59e0b;"></span>
                <span>Cash Shield · Safe Haven</span>
              </div>
              <div class="rot-exec-sub">${d.allocation.cashSlots} slot(s) gated by ${d.config.cashFilter === 'sma10' ? '10M SMA' : 'Abs Momentum'}</div>
            </div>
            <div class="rot-exec-weight">
              ${d.allocation.cashPct.toFixed(1)}%
              <span class="rot-exec-weight-sub">Defensive</span>
            </div>
          </div>

          <div class="rot-etf-strip">
            <div>
              <div class="rot-etf-sym">${esc(cashEtf.symbol)}</div>
              <div class="rot-etf-name">${esc(cashEtf.name)}</div>
            </div>
            <div class="rot-etf-price">
              <div>${cashEtf.ltp ? `₹${Number(cashEtf.ltp).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '₹1,000'}</div>
              <div class="rot-etf-ret rrg-val-pos">~6.4% p.a.</div>
            </div>
          </div>

          <div class="rot-exec-sub" style="line-height:1.5;">
            Blocked Top-${d.config.topN} sector(s): <strong>${esc(shieldedNames || 'None')}</strong>. Capital stays preserved in overnight liquid debt until trend reclaims its filter at month-end.
          </div>
        </div>
      `);
    }

    grid.innerHTML = cards.join('');
  }

  function renderBacktestPanel() {
    const d = rotState.data;
    if (!d || !d.backtest) return;
    const m = d.backtest.metrics;

    const setTxt = (id, text, cls) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      el.classList.remove('rrg-val-pos', 'rrg-val-neg');
      if (cls) el.classList.add(cls);
    };

    setTxt('rot-kpi-cagr', fmtPct(m.strategyCagr, 1), valCls(m.strategyCagr));
    setTxt('rot-kpi-cagr-sub', `Nifty 50 ${fmtPct(m.benchmarkCagr, 1)}`);
    setTxt('rot-kpi-alpha', fmtPct(m.excessCagr, 1), valCls(m.excessCagr));
    setTxt('rot-kpi-alpha-sub', `Beat Nifty ${m.beatBenchmarkMonthsPct}% of mos`);
    setTxt('rot-kpi-dd', `${m.strategyMaxDd.toFixed(1)}%`, 'rrg-val-neg');
    setTxt('rot-kpi-dd-sub', `Nifty ${m.benchmarkMaxDd.toFixed(1)}%`);
    setTxt('rot-kpi-sharpe', m.strategySharpe.toFixed(2), m.strategySharpe >= m.benchmarkSharpe ? 'rrg-val-pos' : '');
    setTxt('rot-kpi-sharpe-sub', `Nifty ${m.benchmarkSharpe.toFixed(2)}`);
    setTxt('rot-kpi-value', fmtInrCompact(m.finalValue1LStrategy), valCls(m.finalValue1LStrategy - 100000));
    setTxt('rot-kpi-value-sub', `Nifty ${fmtInrCompact(m.finalValue1LBenchmark)}`);
    setTxt('rot-kpi-win', `${m.winMonthsPct}%`, '');
    setTxt('rot-kpi-turn-sub', `Turnover ${m.avgMonthlyTurnoverPct}%/mo · Cash ${m.cashMonthsPct}%`);

    // Monthly Rotation Log Table
    const logBody = document.getElementById('rot-monthly-log-tbody');
    if (logBody) {
      const rows = d.backtest.monthlyLog || [];
      logBody.innerHTML = rows.length
        ? rows
            .map((r) => {
              const heldStr = r.holdings.length ? r.holdings.join(', ') : 'LIQUIDBEES (100%)';
              return `
                <tr>
                  <td><strong>${esc(r.label)}</strong></td>
                  <td>${esc(heldStr)}</td>
                  <td class="num">${r.cashPct}%</td>
                  <td class="num ${valCls(r.monthRet)}"><strong>${fmtPct(r.monthRet, 2)}</strong></td>
                  <td class="num ${valCls(r.benchRet)}">${fmtPct(r.benchRet, 2)}</td>
                  <td class="num ${valCls(r.alpha)}">${fmtPct(r.alpha, 2)}</td>
                  <td class="num">${r.turnoverPct}%</td>
                </tr>
              `;
            })
            .join('')
        : `<tr><td colspan="7" class="rrg-table-empty">No monthly log entries available.</td></tr>`;
    }

    drawBacktestCanvas();
  }

  function drawBacktestCanvas() {
    const canvas = document.getElementById('rot-backtest-canvas');
    if (!canvas || !rotState.data?.backtest?.equityCurve?.length) return;

    const curve = rotState.data.backtest.equityCurve;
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
    const light = isLightTheme();

    const padL = 56;
    const padR = 18;
    const padT = 16;
    const padB = 26;
    const ddGap = 14;
    const totalPlotH = Math.max(90, H - padT - padB);
    const eqH = Math.round(totalPlotH * 0.72);
    const ddTop = padT + eqH + ddGap;
    const ddH = Math.max(26, totalPlotH - eqH - ddGap);
    const plotW = Math.max(120, W - padL - padR);

    ctx.clearRect(0, 0, W, H);

    // Bounds
    let minEq = Infinity;
    let maxEq = -Infinity;
    let minDd = -5;
    for (const pt of curve) {
      if (pt.strategyEq < minEq) minEq = pt.strategyEq;
      if (pt.benchmarkEq < minEq) minEq = pt.benchmarkEq;
      if (pt.strategyEq > maxEq) maxEq = pt.strategyEq;
      if (pt.benchmarkEq > maxEq) maxEq = pt.benchmarkEq;
      if (pt.strategyDd < minDd) minDd = pt.strategyDd;
      if (pt.benchmarkDd < minDd) minDd = pt.benchmarkDd;
    }
    const eqSpan = Math.max(10, maxEq - minEq);
    minEq = Math.max(10, minEq - eqSpan * 0.08);
    maxEq = maxEq + eqSpan * 0.08;
    minDd = Math.min(-5, minDd * 1.15);

    const toX = (i) => padL + (i / Math.max(1, curve.length - 1)) * plotW;
    const toEqY = (v) => padT + eqH - ((v - minEq) / (maxEq - minEq)) * eqH;
    const toDdY = (dd) => ddTop + (Math.abs(dd) / Math.abs(minDd)) * ddH;

    // 1. Cash Shield shading bands on equity panel
    const stepW = plotW / Math.max(1, curve.length - 1);
    for (let i = 1; i < curve.length; i++) {
      if (curve[i].cashWeightPct > 0) {
        const alpha = 0.06 + (curve[i].cashWeightPct / 100) * 0.12;
        ctx.fillStyle = `rgba(245, 158, 11, ${alpha.toFixed(3)})`;
        ctx.fillRect(toX(i - 1), padT, stepW, eqH);
      }
    }

    // 2. Grid lines & Y-axis labels (Equity, shown as ₹1L growth)
    ctx.strokeStyle = light ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.11)';
    ctx.lineWidth = 1;
    ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = light ? '#64748b' : '#94a3b8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const gridSteps = 4;
    for (let g = 0; g <= gridSteps; g++) {
      const v = minEq + ((maxEq - minEq) * g) / gridSteps;
      const py = toEqY(v);
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();
      ctx.fillText(`₹${(v / 100).toFixed(1)}L`, padL - 7, py);
    }

    // Drawdown separator & baseline
    ctx.strokeStyle = light ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.2)';
    ctx.beginPath();
    ctx.moveTo(padL, ddTop);
    ctx.lineTo(padL + plotW, ddTop);
    ctx.stroke();
    ctx.fillText('0%', padL - 7, ddTop + 2);
    ctx.fillText(`${Math.round(minDd)}%`, padL - 7, ddTop + ddH);

    // 3. Benchmark (Nifty 50) Curve
    ctx.beginPath();
    ctx.strokeStyle = light ? '#64748b' : '#94a3b8';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    curve.forEach((pt, i) => {
      const x = toX(i);
      const y = toEqY(pt.benchmarkEq);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // 4. Strategy Area Fill + Line
    const grad = ctx.createLinearGradient(0, padT, 0, padT + eqH);
    grad.addColorStop(0, light ? 'rgba(16, 185, 129, 0.20)' : 'rgba(16, 185, 129, 0.22)');
    grad.addColorStop(1, 'rgba(16, 185, 129, 0.0)');
    ctx.beginPath();
    curve.forEach((pt, i) => {
      const x = toX(i);
      const y = toEqY(pt.strategyEq);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(toX(curve.length - 1), padT + eqH);
    ctx.lineTo(toX(0), padT + eqH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.2;
    curve.forEach((pt, i) => {
      const x = toX(i);
      const y = toEqY(pt.strategyEq);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // 5. Underwater Drawdown Area (Strategy in crimson, Benchmark faint slate)
    ctx.beginPath();
    ctx.moveTo(toX(0), ddTop);
    curve.forEach((pt, i) => ctx.lineTo(toX(i), toDdY(pt.benchmarkDd)));
    ctx.lineTo(toX(curve.length - 1), ddTop);
    ctx.closePath();
    ctx.fillStyle = light ? 'rgba(100, 116, 139, 0.14)' : 'rgba(148, 163, 184, 0.12)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(toX(0), ddTop);
    curve.forEach((pt, i) => ctx.lineTo(toX(i), toDdY(pt.strategyDd)));
    ctx.lineTo(toX(curve.length - 1), ddTop);
    ctx.closePath();
    ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
    ctx.fill();

    ctx.beginPath();
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.78)';
    ctx.lineWidth = 1.2;
    curve.forEach((pt, i) => {
      const x = toX(i);
      const y = toDdY(pt.strategyDd);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // 6. X-Axis Date Labels
    ctx.fillStyle = light ? '#64748b' : '#94a3b8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const labelStride = Math.max(1, Math.ceil(curve.length / 8));
    for (let i = 0; i < curve.length; i += labelStride) {
      ctx.fillText(curve[i].label, toX(i), ddTop + ddH + 6);
    }
    if ((curve.length - 1) % labelStride !== 0) {
      ctx.fillText(curve[curve.length - 1].label, toX(curve.length - 1) - 10, ddTop + ddH + 6);
    }

    // 7. Hover Crosshair & Highlight Dots
    if (rotState.hoverIdx !== null && curve[rotState.hoverIdx]) {
      const idx = rotState.hoverIdx;
      const pt = curve[idx];
      const hx = toX(idx);
      const hyStrat = toEqY(pt.strategyEq);
      const hyBench = toEqY(pt.benchmarkEq);

      ctx.strokeStyle = light ? 'rgba(15, 23, 42, 0.35)' : 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, ddTop + ddH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(hx, hyBench, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = light ? '#64748b' : '#94a3b8';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(hx, hyStrat, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#10b981';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();
  }

  function updateBacktestTooltip(clientX, clientY) {
    const canvas = document.getElementById('rot-backtest-canvas');
    const wrap = document.getElementById('rot-bt-chart-wrap');
    const tt = document.getElementById('rot-bt-tooltip');
    const curve = rotState.data?.backtest?.equityCurve;
    if (!canvas || !wrap || !tt || !curve?.length) return;

    const rect = canvas.getBoundingClientRect();
    const padL = 56;
    const padR = 18;
    const plotW = Math.max(120, rect.width - padL - padR);
    const mx = clientX - rect.left;
    const frac = Math.max(0, Math.min(1, (mx - padL) / plotW));
    const idx = Math.round(frac * (curve.length - 1));

    rotState.hoverIdx = idx;
    drawBacktestCanvas();

    const pt = curve[idx];
    const stratVal = fmtInrCompact(pt.strategyEq * 1000);
    const benchVal = fmtInrCompact(pt.benchmarkEq * 1000);
    const heldText = pt.holdings?.length
      ? pt.holdings.join(', ') + (pt.cashWeightPct > 0 ? ` + ${pt.cashWeightPct}% Cash` : '')
      : idx === 0
      ? 'Base Portfolio (₹1.00L)'
      : '100% LIQUIDBEES (Cash Shield)';

    tt.innerHTML = `
      <div class="rot-bt-tt-head">
        <span>${esc(pt.label)}</span>
        <span>${pt.cashWeightPct > 0 ? `Cash ${pt.cashWeightPct}%` : 'Full Equity'}</span>
      </div>
      <div class="rot-bt-tt-row"><span>Strategy</span><strong style="color:#10b981;">${stratVal} (${pt.strategyDd.toFixed(1)}% DD)</strong></div>
      <div class="rot-bt-tt-row"><span>Nifty 50</span><span>${benchVal} (${pt.benchmarkDd.toFixed(1)}% DD)</span></div>
      <div class="rot-bt-tt-holdings"><strong>Held:</strong> ${esc(heldText)}</div>
    `;
    tt.classList.remove('hidden');

    // Keep tooltip cleanly inside chart bounds
    const wrapRect = wrap.getBoundingClientRect();
    const ttW = tt.offsetWidth || 240;
    let leftPx = clientX - wrapRect.left + 16;
    if (leftPx + ttW > wrapRect.width - 12) {
      leftPx = Math.max(12, clientX - wrapRect.left - ttW - 16);
    }
    const topPx = Math.max(12, Math.min(wrapRect.height - 120, clientY - wrapRect.top - 24));
    tt.style.left = `${leftPx}px`;
    tt.style.top = `${topPx}px`;
  }

  // --- Workflow Integrations: Smart Watchlist, MomentumCharts, TV Copy, Trade Journal ---
  function getActiveBasketTickers(singleSector = null) {
    if (!rotState.data) return [];
    const targetRows = singleSector
      ? rotState.data.rankings.filter((r) => r.sector === singleSector)
      : rotState.data.rankings.filter((r) => r.signal === 'HOLD');

    const seen = new Set();
    const tickers = [];
    for (const row of targetRows) {
      const etfSym = row.etf?.symbol;
      if (etfSym && !seen.has(etfSym)) {
        seen.add(etfSym);
        tickers.push(etfSym);
      }
      for (const st of (row.topStocks || []).slice(0, singleSector ? 6 : 3)) {
        const clean = String(st.ticker || '').replace(/\.NS$/i, '').toUpperCase();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          tickers.push(clean);
        }
      }
    }
    if (!singleSector && rotState.data.allocation.cashPct > 0 && !seen.has('LIQUIDBEES')) {
      tickers.push('LIQUIDBEES');
    }
    return tickers;
  }

  function saveBasketToWatchlist(singleSector = null) {
    const tickers = getActiveBasketTickers(singleSector);
    if (!tickers.length) {
      toast('No active Rotational symbols to save.', 'warning');
      return;
    }
    const monthLbl = rotState.data?.rebalance?.currentMonthLabel || 'Monthly';
    const sectionName = singleSector
      ? `${singleSector} Leaders (${monthLbl})`
      : `Top ${rotState.topN} Rotation (${monthLbl})`;

    if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
      window.SmartWatchlist.open({
        symbols: tickers,
        sourceView: 'rrg',
        watchlistName: 'Sector Rotation',
        sectionName,
        mode: 'bulk'
      });
    } else if (typeof window.addToWatchlist === 'function') {
      tickers.slice(0, 6).forEach((sym) => window.addToWatchlist(sym));
      toast(`Added ${Math.min(6, tickers.length)} symbols to watchlist.`, 'success');
    } else {
      toast('Watchlist module is not ready yet.', 'warning');
    }
  }

  function reviewBasketInCharts(singleSector = null) {
    const tickers = getActiveBasketTickers(singleSector);
    if (!tickers.length) {
      toast('No symbols available to open in MomentumCharts.', 'warning');
      return;
    }
    const queueItems = tickers.map((ticker) => ({ ticker, close: 0, change_pct: 0 }));
    if (typeof window.loadMomentumChartQueue === 'function') {
      window.loadMomentumChartQueue(queueItems, queueItems[0].ticker);
      toast(`Loaded ${queueItems.length} Rotational symbols into MomentumCharts`, 'success');
    } else if (typeof window.openMomentumChart === 'function') {
      window.openMomentumChart(queueItems[0].ticker, {
        sameTab: true,
        watchlistTickers: tickers
      });
    } else {
      toast('MomentumCharts workspace is unavailable.', 'warning');
    }
  }

  async function copyTvBasket() {
    const tickers = getActiveBasketTickers(null);
    if (!tickers.length) {
      toast('No active symbols to copy.', 'warning');
      return;
    }
    const tvText = tickers.map((t) => `NSE:${t}`).join(',');
    try {
      await navigator.clipboard.writeText(tvText);
      toast(`Copied ${tickers.length} symbols in TradingView NSE format.`, 'success');
    } catch {
      toast(tvText, 'info');
    }
  }

  async function logRebalanceToJournal() {
    const d = rotState.data;
    if (!d || !d.rebalance) {
      toast('Load Rotational rankings first before logging.', 'warning');
      return;
    }
    const entriesToLog = (d.rebalance.diff || []).filter((item) => item.action === 'BUY' || item.action === 'KEEP');
    if (!entriesToLog.length) {
      toast('No active BUY or KEEP allocations to log.', 'info');
      return;
    }

    const btn = document.getElementById('btn-rot-log-journal');
    if (btn) btn.disabled = true;

    const today = new Date().toISOString().split('T')[0];
    let loggedCount = 0;

    try {
      for (const item of entriesToLog) {
        const entryPrice = Number(item.etfLtp || 100);
        const stopPrice = Number((entryPrice * 0.93).toFixed(2)); // 7% monthly rotational stop guide
        const riskPerUnit = Math.max(0.5, entryPrice - stopPrice);
        const qty = Math.max(1, Math.round(5000 / riskPerUnit));
        const payload = {
          id: `rot-${Date.now()}-${item.etfSymbol}`,
          ticker: item.etfSymbol,
          name: `${item.sector} (${item.etfSymbol})`,
          date: today,
          setupLabel: `Sector Rotation (${d.config.lookback.toUpperCase()} Top ${d.config.topN})`,
          swingband: 'rotational',
          entry: Number(entryPrice.toFixed(2)),
          stop: stopPrice,
          initialStop: stopPrice,
          target1: Number((entryPrice + riskPerUnit * 2).toFixed(2)),
          target2: Number((entryPrice + riskPerUnit * 3).toFixed(2)),
          target3: Number((entryPrice + riskPerUnit * 5).toFixed(2)),
          riskAmount: Number((riskPerUnit * qty).toFixed(2)),
          initialRiskAmount: Number((riskPerUnit * qty).toFixed(2)),
          qty,
          status: 'open',
          notes: `Quantpedia Monthly Sector Rotation · ${item.action} · Weight ${item.nextWeight}% · ${item.reason}`
        };

        const res = await fetch('/api/journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (res.ok) loggedCount++;
      }

      if (loggedCount > 0) {
        toast(`Logged ${loggedCount} active rotational allocation${loggedCount === 1 ? '' : 's'} to Trade Journal.`, 'success');
        if (typeof window.loadJournal === 'function') await window.loadJournal();
        else if (typeof window.renderJournal === 'function') window.renderJournal();
      } else {
        toast('Could not save rebalance entries to Trade Journal.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error logging rebalance to journal.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function focusSectorOnRrg(sectorName) {
    if (!sectorName || !window.rrgTerminal) return;
    if (window.rrgTerminal.state?.mode !== 'sectors') {
      window.rrgTerminal.switchMode('sectors', { selectId: sectorName });
    } else if (typeof window.rrgTerminal.focusEntity === 'function') {
      window.rrgTerminal.focusEntity(sectorName, true);
    }
    document.getElementById('rrg-canvas-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function bindEvents() {
    if (rotState.bound) return;
    const pane = document.getElementById('rrg-btab-pane-rotational');
    if (!pane) return;
    rotState.bound = true;

    const bindSeg = (attr, stateKey, parseFn = (v) => v) => {
      pane.querySelectorAll(`[${attr}]`).forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseFn(btn.getAttribute(attr));
          if (rotState[stateKey] === val) return;
          rotState[stateKey] = val;
          pane.querySelectorAll(`[${attr}]`).forEach((b) => {
            b.classList.toggle('active', parseFn(b.getAttribute(attr)) === val);
          });
          loadRotationalData(false);
        });
      });
    };

    bindSeg('data-rot-lookback', 'lookback');
    bindSeg('data-rot-topn', 'topN', (v) => parseInt(v, 10) || 3);
    bindSeg('data-rot-weighting', 'weighting');
    bindSeg('data-rot-cash', 'cashFilter');
    bindSeg('data-rot-freq', 'rebalanceFreq');
    bindSeg('data-rot-years', 'years', (v) => parseInt(v, 10) || 5);

    document.getElementById('btn-rot-refresh')?.addEventListener('click', () => loadRotationalData(true, { notify: true }));
    document.getElementById('btn-rot-save-wl')?.addEventListener('click', () => saveBasketToWatchlist(null));
    document.getElementById('btn-rot-review-charts')?.addEventListener('click', () => reviewBasketInCharts(null));
    document.getElementById('btn-rot-copy-tv')?.addEventListener('click', copyTvBasket);
    document.getElementById('btn-rot-log-journal')?.addEventListener('click', logRebalanceToJournal);

    document.getElementById('btn-rot-toggle-log')?.addEventListener('click', (e) => {
      rotState.showMonthlyLog = !rotState.showMonthlyLog;
      document.getElementById('rot-monthly-log-wrap')?.classList.toggle('hidden', !rotState.showMonthlyLog);
      e.currentTarget.classList.toggle('active', rotState.showMonthlyLog);
    });

    // Top-N Overlay Toggle button in RRG Canvas Toolbar
    document.getElementById('btn-rrg-toggle-rotational')?.addEventListener('click', (e) => {
      rotState.showOverlay = !rotState.showOverlay;
      e.currentTarget.classList.toggle('active', rotState.showOverlay);
      if (rotState.showOverlay && !rotState.data && !rotState.isLoading) {
        loadRotationalData(false);
      }
      window.rrgTerminal?.scheduleCanvasDraw?.();
    });

    // Delegated click handler inside Rotational pane
    pane.addEventListener('click', (e) => {
      const target = e.target;
      if (!(target instanceof Element)) return;

      if (target.closest('[data-rot-retry]')) {
        loadRotationalData(true);
        return;
      }

      const focusEl = target.closest('[data-rot-focus-sector]');
      if (focusEl) {
        focusSectorOnRrg(focusEl.getAttribute('data-rot-focus-sector'));
        return;
      }

      const drillEl = target.closest('[data-rot-drill-sector]');
      if (drillEl) {
        const sec = drillEl.getAttribute('data-rot-drill-sector');
        if (sec && window.rrgTerminal?.drillIntoSectorStocks) {
          window.rrgTerminal.drillIntoSectorStocks(sec);
          document.getElementById('rrg-canvas-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      const saveSecEl = target.closest('[data-rot-save-sector]');
      if (saveSecEl) {
        saveBasketToWatchlist(saveSecEl.getAttribute('data-rot-save-sector'));
        return;
      }

      const chartSecEl = target.closest('[data-rot-charts-sector]');
      if (chartSecEl) {
        reviewBasketInCharts(chartSecEl.getAttribute('data-rot-charts-sector'));
        return;
      }

      const openChartEl = target.closest('[data-rot-open-chart]');
      if (openChartEl) {
        const sym = openChartEl.getAttribute('data-rot-open-chart');
        if (sym && typeof window.openMomentumChart === 'function') {
          window.openMomentumChart(sym, { sameTab: true });
        } else if (sym && typeof window.openTradingView === 'function') {
          window.openTradingView(sym);
        }
      }
    });

    // Backtest canvas hover & resize
    const btCanvas = document.getElementById('rot-backtest-canvas');
    if (btCanvas) {
      btCanvas.addEventListener('mousemove', (e) => updateBacktestTooltip(e.clientX, e.clientY));
      btCanvas.addEventListener('mouseleave', () => {
        rotState.hoverIdx = null;
        document.getElementById('rot-bt-tooltip')?.classList.add('hidden');
        drawBacktestCanvas();
      });
    }

    const btWrap = document.getElementById('rot-bt-chart-wrap');
    if (btWrap && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (rotState.data) drawBacktestCanvas();
      });
      ro.observe(btWrap);
    }

    if (typeof MutationObserver !== 'undefined' && document.body) {
      const themeObs = new MutationObserver(() => {
        if (rotState.data) drawBacktestCanvas();
      });
      themeObs.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'data-astryx-theme', 'class'] });
    }
  }

  window.rrgRotational = {
    state: rotState,
    ensureLoaded() {
      bindEvents();
      if (!isValidRotationalPayload(rotState.data) && !rotState.isLoading) {
        loadRotationalData(false);
      }
    },
    onTabActivated() {
      bindEvents();
      if (!isValidRotationalPayload(rotState.data)) {
        if (!rotState.isLoading) {
          loadRotationalData(false);
        }
      } else {
        renderAll();
        requestAnimationFrame(drawBacktestCanvas);
      }
    },
    refreshConfluence() {
      if (isValidRotationalPayload(rotState.data)) {
        renderConfluenceStrip();
        renderRankingsTable();
      }
    },
    isOverlayEnabled() {
      return Boolean(rotState.showOverlay);
    },
    getTopNMap,
    redrawChart: drawBacktestCanvas
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents);
  } else {
    bindEvents();
  }
})();
