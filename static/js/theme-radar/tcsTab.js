/**
 * Tab 1 (Default) — India-TCS Matrix & Weinstein Stage Analysis (Sprint 1)
 * Deepvue-inspired split terminal workspace:
 *   - Left Pane: Multi-Horizon Rank Matrix (Theme | Industry | Sector, Columns picker, superscript deltas)
 *   - Right Pane: Stage Analysis | New Highs/Lows switcher, % | # | Both toggle, 4-color Market Overview bar,
 *     120-trading-day inline SVG `% S2` vs `% S4` regime breadth chart, sortable per-group table.
 *   - Click any row -> full Constituent Drill-Down (`% Advancing`, Primary/Secondary, clickable PDF Evidence,
 *     Stage, 1D/1W/1M/3M %, RS, + Watchlist, Chart Pro) with persistent `<- Back` restoring exact scroll/filters.
 */

import { state } from './state.js';
import {
  fetchTcsRanks,
  fetchTcsStageAnalysis,
  fetchTcsNewHighsLows,
  fetchTcsGroupStocks,
  openChartForSymbol,
  toast,
} from './api.js';
import { esc, fmtPct, pctClass } from './formatters.js';
import { openWatchlistModal } from './drawer.js';

const ALL_HORIZONS = [
  { key: '1d', label: '1D', rankField: 'rank1d', deltaField: null },
  { key: '1w', label: '1W', rankField: 'rank1w', deltaField: null },
  { key: '1m', label: '1M', rankField: 'rank1m', deltaField: 'rankDelta1m' },
  { key: '3m', label: '3M', rankField: 'rank3m', deltaField: 'rankDelta3m' },
  { key: '6m', label: '6M', rankField: 'rank6m', deltaField: 'rankDelta6m' },
  { key: '12m', label: '12M', rankField: 'rank12m', deltaField: null },
];

function rankCellClass(rank, total) {
  if (!rank || !total) return 'is-mid';
  const pct = rank / total;
  if (pct <= 0.15) return 'is-top';
  if (pct <= 0.35) return 'is-good';
  if (pct >= 0.80) return 'is-bot';
  if (pct >= 0.65) return 'is-weak';
  return 'is-mid';
}

function fmtSupDelta(d) {
  if (d === null || d === undefined || !Number.isFinite(d) || d === 0) return '';
  const sign = d > 0 ? '+' : '−';
  const cls = d > 0 ? 'is-up' : 'is-dn';
  return `<sup class="tcs-rank-sup ${cls}">${sign}${Math.abs(Math.round(d))}</sup>`;
}

function healthPillClass(h) {
  if (h === 'Strong') return 'is-strong';
  if (h === 'Weak') return 'is-weak';
  return 'is-neutral';
}

function buildStageHistorySvg(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return '<div class="tcs-chart-empty">Historical S2/S4 breadth builds once 200+ DailyBar sessions are loaded.</div>';
  }
  const W = 600;
  const H = 124;
  const PL = 34;
  const PR = 12;
  const PT = 14;
  const PB = 22;
  const plotW = W - PL - PR;
  const plotH = H - PT - PB;
  const maxVal = Math.max(55, ...points.map(p => Math.max(p.s2Pct || 0, p.s4Pct || 0))) * 1.08;
  const xOf = i => PL + (i / Math.max(1, points.length - 1)) * plotW;
  const yOf = v => PT + ((maxVal - v) / maxVal) * plotH;

  const s2Path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.s2Pct || 0).toFixed(1)}`).join(' ');
  const s4Path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.s4Pct || 0).toFixed(1)}`).join(' ');
  const s2Area = `${s2Path} L ${xOf(points.length - 1).toFixed(1)} ${(PT + plotH).toFixed(1)} L ${xOf(0).toFixed(1)} ${(PT + plotH).toFixed(1)} Z`;

  const ticks = [0, Math.round(maxVal / 2), Math.round(maxVal * 0.85)];
  const grid = ticks.map(t => {
    const yy = yOf(t).toFixed(1);
    return `<line x1="${PL}" y1="${yy}" x2="${W - PR}" y2="${yy}" class="tcs-svg-grid"/><text x="${PL - 4}" y="${(yOf(t) + 3.5).toFixed(1)}" text-anchor="end" class="tcs-svg-ax">${t}%</text>`;
  }).join('');

  const firstDt = points[0].date.slice(5);
  const midDt = points[Math.floor(points.length / 2)].date.slice(5);
  const lastDt = points[points.length - 1].date.slice(5);
  const lastPt = points[points.length - 1];

  return `
    <svg viewBox="0 0 ${W} ${H}" class="tcs-hist-svg" preserveAspectRatio="xMidYMid meet" role="img" aria-label="120-day % Stage 2 vs % Stage 4 breadth">
      ${grid}
      <path d="${s2Area}" fill="rgba(59,130,246,0.14)"/>
      <path d="${s2Path}" fill="none" stroke="#3b82f6" stroke-width="2" stroke-linejoin="round"/>
      <path d="${s4Path}" fill="none" stroke="#ec4899" stroke-width="1.8" stroke-linejoin="round" stroke-dasharray="4 2"/>
      <circle cx="${xOf(points.length - 1).toFixed(1)}" cy="${yOf(lastPt.s2Pct).toFixed(1)}" r="3" fill="#3b82f6"/>
      <circle cx="${xOf(points.length - 1).toFixed(1)}" cy="${yOf(lastPt.s4Pct).toFixed(1)}" r="3" fill="#ec4899"/>
      <text x="${PL}" y="${H - 5}" class="tcs-svg-ax">${esc(firstDt)}</text>
      <text x="${(PL + plotW / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="tcs-svg-ax">${esc(midDt)}</text>
      <text x="${W - PR}" y="${H - 5}" text-anchor="end" class="tcs-svg-ax">${esc(lastDt)}</text>
    </svg>
  `;
}

function syncLevelSelectors() {
  const rData = state.tcsRanksByLevel[state.tcsLevel];
  const counts = rData?.counts || { theme: 100, industry: '—', sector: '—' };
  document.querySelectorAll('#tr-pane-tcs .tcs-level-sel').forEach(sel => {
    sel.innerHTML = `
      <option value="theme" ${state.tcsLevel === 'theme' ? 'selected' : ''}>Theme (${counts.theme})</option>
      <option value="industry" ${state.tcsLevel === 'industry' ? 'selected' : ''}>Industry (${counts.industry})</option>
      <option value="sector" ${state.tcsLevel === 'sector' ? 'selected' : ''}>Sector (${counts.sector})</option>
    `;
  });
}

function renderRankMatrix() {
  const wrap = document.getElementById('tcs-rank-table-wrap');
  if (!wrap) return;
  const payload = state.tcsRanksByLevel[state.tcsLevel];
  if (state.tcsLoading && !payload) {
    wrap.innerHTML = '<div class="tr-empty">Computing multi-horizon TCS ranks…</div>';
    return;
  }
  const allRows = Array.isArray(payload?.ranks) ? payload.ranks : [];
  const total = allRows.length;
  const q = (state.tcsSearch || '').trim().toLowerCase();
  let rows = q
    ? allRows.filter(r => `${r.name} ${r.category}`.toLowerCase().includes(q))
    : [...allRows];

  const activeHorizons = ALL_HORIZONS.filter(h => state.tcsCols.includes(h.key));
  const colsToUse = activeHorizons.length ? activeHorizons : ALL_HORIZONS.filter(h => ['1m', '3m', '6m', '12m'].includes(h.key));

  if (state.tcsRankSort === 'jump') {
    rows.sort((a, b) => (b.rankDelta1m ?? -999) - (a.rankDelta1m ?? -999));
  } else {
    const hObj = ALL_HORIZONS.find(h => h.key === state.tcsRankHorizon) || ALL_HORIZONS[2];
    rows.sort((a, b) => (a[hObj.rankField] ?? 9999) - (b[hObj.rankField] ?? 9999));
  }

  const hdrCols = colsToUse.map(h => `<th class="tcs-num">${h.label}</th>`).join('');
  const bodyHtml = rows.map(r => {
    const cells = colsToUse.map(h => {
      const rk = r[h.rankField];
      const delta = h.deltaField ? r[h.deltaField] : null;
      const cls = rankCellClass(rk, total);
      return `<td class="tcs-num"><span class="tcs-rk-cell ${cls}">${rk ?? '—'}${fmtSupDelta(delta)}</span></td>`;
    }).join('');
    return `
      <tr class="tcs-click-row" data-tcs-open="${esc(r.slug)}" data-tcs-level="${esc(state.tcsLevel)}">
        <td class="tcs-name-cell">
          <div class="tcs-name-main">${esc(r.name)}</div>
          <div class="tcs-name-sub">${esc(r.category)}</div>
        </td>
        ${cells}
        <td class="tcs-num tcs-cnt-cell">${r.stockCount}</td>
      </tr>
    `;
  }).join('');

  wrap.innerHTML = `
    <table class="tcs-table">
      <thead>
        <tr>
          <th>${state.tcsLevel === 'theme' ? 'Theme' : state.tcsLevel === 'industry' ? 'Industry' : 'Sector'}</th>
          ${hdrCols}
          <th class="tcs-num">Stk</th>
        </tr>
      </thead>
      <tbody>${bodyHtml || '<tr><td colspan="7" class="tr-empty">No matching groups.</td></tr>'}</tbody>
    </table>
  `;

  wrap.querySelectorAll('[data-tcs-open]').forEach(tr => {
    tr.addEventListener('click', () => openGroupDrilldown(tr.getAttribute('data-tcs-level'), tr.getAttribute('data-tcs-open')));
  });
}

function renderMarketOverviewCard() {
  const card = document.getElementById('tcs-market-overview');
  if (!card) return;

  if (state.tcsRightMode === 'hl') {
    const hl = state.tcsHlOverview;
    if (!hl) {
      card.innerHTML = '<div class="tr-muted" style="padding:10px;">Loading market-wide 52W High / Low summary…</div>';
      return;
    }
    const netCls = hl.netHighLow >= 0 ? 'tr-pos' : 'tr-neg';
    const netSign = hl.netHighLow > 0 ? '+' : '';
    const netPctSign = hl.netHighLowPct > 0 ? '+' : '';
    card.innerHTML = `
      <div class="tcs-hl-summary">
        <div class="tcs-hl-stat">
          <span class="tcs-hl-k">52W Highs</span>
          <strong class="tcs-hl-v tr-pos">${hl.new52wHighCount}</strong>
        </div>
        <div class="tcs-hl-stat">
          <span class="tcs-hl-k">52W Lows</span>
          <strong class="tcs-hl-v tr-neg">${hl.new52wLowCount}</strong>
        </div>
        <div class="tcs-hl-stat">
          <span class="tcs-hl-k">Net H/L</span>
          <strong class="tcs-hl-v ${netCls}">${netSign}${hl.netHighLow} <span>(${netPctSign}${hl.netHighLowPct}%)</span></strong>
        </div>
        <div class="tcs-hl-stat">
          <span class="tcs-hl-k">&gt;50 DMA</span>
          <strong class="tcs-hl-v">${hl.pctAbove50Dma}%</strong>
        </div>
        <div class="tcs-hl-stat">
          <span class="tcs-hl-k">&gt;200 DMA</span>
          <strong class="tcs-hl-v">${hl.pctAbove200Dma}%</strong>
        </div>
      </div>
      <div class="tcs-hl-subnote">Unique NSE stocks tracked: <b>${hl.total.toLocaleString('en-IN')}</b> · Within 5% of 52W High: <b>${hl.within5PctOfHighCount}</b></div>
    `;
    return;
  }

  const ov = state.tcsMarketOverview;
  if (!ov) {
    card.innerHTML = '<div class="tr-muted" style="padding:10px;">Loading Market Overview Stage distribution…</div>';
    return;
  }
  const mode = state.tcsStageDisplay || 'pct';
  const fmtVal = (cnt, pct) => mode === 'cnt' ? `${cnt}` : mode === 'both' ? `${pct}% (${cnt})` : `${pct}%`;
  card.innerHTML = `
    <div class="tcs-mo-top">
      <div class="tcs-mo-title">Market Overview · <span>${ov.total} NSE Stocks</span></div>
      <div class="tcs-mo-legend">
        <span><i class="tcs-dot is-s1"></i>S1 ${fmtVal(ov.s1Count, ov.s1Pct)}</span>
        <span><i class="tcs-dot is-s2"></i>S2 ${fmtVal(ov.s2Count, ov.s2Pct)}</span>
        <span><i class="tcs-dot is-s3"></i>S3 ${fmtVal(ov.s3Count, ov.s3Pct)}</span>
        <span><i class="tcs-dot is-s4"></i>S4 ${fmtVal(ov.s4Count, ov.s4Pct)}</span>
      </div>
    </div>
    <div class="tcs-stack-bar is-lg">
      <div class="tcs-seg is-s1" style="width:${ov.s1Pct}%"></div>
      <div class="tcs-seg is-s2" style="width:${ov.s2Pct}%"></div>
      <div class="tcs-seg is-s3" style="width:${ov.s3Pct}%"></div>
      <div class="tcs-seg is-s4" style="width:${ov.s4Pct}%"></div>
    </div>
    <div class="tcs-hist-wrap">
      <div class="tcs-hist-lbl">120-Day Regime Breadth: <b style="color:#3b82f6;">% S2 Advancing</b> vs <b style="color:#ec4899;">% S4 Declining</b></div>
      ${buildStageHistorySvg(ov.history120d)}
    </div>
  `;
}

function renderRightPaneTable() {
  const wrap = document.getElementById('tcs-right-table-wrap');
  if (!wrap) return;
  const q = (state.tcsSearch || '').trim().toLowerCase();

  if (state.tcsRightMode === 'hl') {
    const payload = state.tcsHlByLevel[state.tcsLevel];
    if (state.tcsLoading && !payload) {
      wrap.innerHTML = '<div class="tr-empty">Computing group New Highs / Lows…</div>';
      return;
    }
    let rows = Array.isArray(payload?.groups) ? [...payload.groups] : [];
    if (q) rows = rows.filter(r => `${r.name} ${r.category}`.toLowerCase().includes(q));
    const sk = state.tcsHlSort || 'netHighLowPct';
    const dir = state.tcsHlSortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      const va = Number(a[sk] ?? 0);
      const vb = Number(b[sk] ?? 0);
      if (va !== vb) return (va - vb) * dir;
      return (b.new52wHighCount - a.new52wHighCount) || a.name.localeCompare(b.name);
    });
    const arrow = key => (sk === key ? (state.tcsHlSortDir === 'asc' ? ' ▲' : ' ▼') : '');
    wrap.innerHTML = `
      <table class="tcs-table">
        <thead>
          <tr>
            <th>Group</th>
            <th class="tcs-num tcs-sortable" data-hl-sort="new52wHighCount">52W H${arrow('new52wHighCount')}</th>
            <th class="tcs-num tcs-sortable" data-hl-sort="new52wLowCount">52W L${arrow('new52wLowCount')}</th>
            <th class="tcs-num tcs-sortable" data-hl-sort="within5PctOfHighCount">≤5% H${arrow('within5PctOfHighCount')}</th>
            <th class="tcs-num tcs-sortable" data-hl-sort="netHighLowPct">Net H/L${arrow('netHighLowPct')}</th>
            <th class="tcs-num tcs-sortable" data-hl-sort="pctAbove50Dma">&gt;50D${arrow('pctAbove50Dma')}</th>
            <th class="tcs-num tcs-sortable" data-hl-sort="pctAbove200Dma">&gt;200D${arrow('pctAbove200Dma')}</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr class="tcs-click-row" data-tcs-open="${esc(r.slug)}" data-tcs-level="${esc(state.tcsLevel)}">
              <td class="tcs-name-cell"><div class="tcs-name-main">${esc(r.name)} <span class="tcs-dim">(${r.stockCount})</span></div></td>
              <td class="tcs-num tr-pos"><strong>${r.new52wHighCount}</strong></td>
              <td class="tcs-num tr-neg">${r.new52wLowCount}</td>
              <td class="tcs-num">${r.within5PctOfHighCount}</td>
              <td class="tcs-num ${r.netHighLowPct >= 0 ? 'tr-pos' : 'tr-neg'}">${r.netHighLowPct > 0 ? '+' : ''}${r.netHighLowPct}%</td>
              <td class="tcs-num">${r.pctAbove50Dma}%</td>
              <td class="tcs-num">${r.pctAbove200Dma}%</td>
            </tr>
          `).join('') || '<tr><td colspan="7" class="tr-empty">No matching groups.</td></tr>'}
        </tbody>
      </table>
    `;
    wrap.querySelectorAll('[data-hl-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-hl-sort');
        if (state.tcsHlSort === key) state.tcsHlSortDir = state.tcsHlSortDir === 'desc' ? 'asc' : 'desc';
        else {
          state.tcsHlSort = key;
          state.tcsHlSortDir = 'desc';
        }
        const sel = document.getElementById('tcs-hl-sort');
        if (sel && sel.querySelector(`option[value="${key}"]`)) sel.value = key;
        renderRightPaneTable();
      });
    });
  } else {
    const payload = state.tcsStageByLevel[state.tcsLevel];
    if (state.tcsLoading && !payload) {
      wrap.innerHTML = '<div class="tr-empty">Computing Weinstein Stage Analysis…</div>';
      return;
    }
    let rows = Array.isArray(payload?.groups) ? [...payload.groups] : [];
    if (q) rows = rows.filter(r => `${r.name} ${r.category}`.toLowerCase().includes(q));
    if (state.tcsStageSort === 's1PlusS2Pct') rows.sort((a, b) => b.s1PlusS2Pct - a.s1PlusS2Pct);
    else if (state.tcsStageSort === 'stockCount') rows.sort((a, b) => b.stockCount - a.stockCount);
    else if (state.tcsStageSort === 'health') {
      const ord = { Strong: 3, Neutral: 2, Weak: 1 };
      rows.sort((a, b) => (ord[b.health] || 0) - (ord[a.health] || 0) || b.s2Pct - a.s2Pct);
    } else {
      rows.sort((a, b) => b.s2Pct - a.s2Pct || b.stockCount - a.stockCount);
    }

    const mode = state.tcsStageDisplay || 'pct';
    const cell = (cnt, pct) => mode === 'cnt' ? `${cnt}` : mode === 'both' ? `${pct}% <span class="tcs-dim">(${cnt})</span>` : `${pct}%`;

    wrap.innerHTML = `
      <table class="tcs-table">
        <thead>
          <tr>
            <th>Group</th>
            <th style="width:68px;">Dist</th>
            <th class="tcs-num">S1</th>
            <th class="tcs-num">S2</th>
            <th class="tcs-num">S3</th>
            <th class="tcs-num">S4</th>
            <th class="tcs-num">Health</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr class="tcs-click-row" data-tcs-open="${esc(r.slug)}" data-tcs-level="${esc(state.tcsLevel)}">
              <td class="tcs-name-cell"><div class="tcs-name-main">${esc(r.name)} <span class="tcs-dim">(${r.stockCount})</span></div></td>
              <td>
                <div class="tcs-stack-bar">
                  <div class="tcs-seg is-s1" style="width:${r.s1Pct}%"></div>
                  <div class="tcs-seg is-s2" style="width:${r.s2Pct}%"></div>
                  <div class="tcs-seg is-s3" style="width:${r.s3Pct}%"></div>
                  <div class="tcs-seg is-s4" style="width:${r.s4Pct}%"></div>
                </div>
              </td>
              <td class="tcs-num tcs-s1-txt">${cell(r.s1Count, r.s1Pct)}</td>
              <td class="tcs-num tcs-s2-txt"><strong>${cell(r.s2Count, r.s2Pct)}</strong></td>
              <td class="tcs-num tcs-s3-txt">${cell(r.s3Count, r.s3Pct)}</td>
              <td class="tcs-num tcs-s4-txt">${cell(r.s4Count, r.s4Pct)}</td>
              <td class="tcs-num"><span class="tcs-health-pill ${healthPillClass(r.health)}">${esc(r.health)}</span></td>
            </tr>
          `).join('') || '<tr><td colspan="7" class="tr-empty">No matching groups.</td></tr>'}
        </tbody>
      </table>
    `;
  }

  wrap.querySelectorAll('[data-tcs-open]').forEach(tr => {
    tr.addEventListener('click', () => openGroupDrilldown(tr.getAttribute('data-tcs-level'), tr.getAttribute('data-tcs-open')));
  });
}

function renderDrilldownView() {
  const splitEl = document.getElementById('tcs-split-view');
  const drillEl = document.getElementById('tcs-drill-view');
  if (!splitEl || !drillEl) return;

  if (!state.tcsDrillGroup) {
    splitEl.style.display = '';
    drillEl.style.display = 'none';
    return;
  }

  splitEl.style.display = 'none';
  drillEl.style.display = 'block';
  const d = state.tcsDrillGroup.data;
  if (!d) {
    drillEl.innerHTML = '<div class="tr-empty">Loading constituent stocks…</div>';
    return;
  }
  const syms = (d.stocks || []).map(s => s.symbol);
  const stMeta = d.stageMeta;
  const outlierBadge = d.stockCount <= 3
    ? '<span class="tcs-outlier-pill" title="Small group count — interpret % breadth cautiously">Small N</span>'
    : '';

  const retCtx = state.tcsReturnContext;
  const backLabel = retCtx?.label
    ? `← Back to ${esc(retCtx.label)}`
    : `← Back to ${state.tcsLevel === 'theme' ? 'Theme' : state.tcsLevel === 'industry' ? 'Industry' : 'Sector'} Ranks`;

  drillEl.innerHTML = `
    <div class="tcs-drill-hdr">
      <button type="button" class="tcs-back-btn" id="tcs-back-btn">${backLabel}</button>
      <div class="tcs-drill-title-wrap">
        <h3>${esc(d.name)} ${outlierBadge}</h3>
        <div class="tr-muted">${esc(d.category || '')} · <b>${d.stockCount}</b> stocks · <b class="${d.advancingPct >= 50 ? 'tr-pos' : 'tr-neg'}">${d.advancingPct}% Advancing</b> (${d.advancingCount}/${d.stockCount} green today)${stMeta ? ` · S2: <b class="tcs-s2-txt">${stMeta.s2Pct}%</b>` : ''}</div>
      </div>
      <div class="tcs-drill-actions">
        <button type="button" class="tr-mini-action is-wl" id="tcs-drill-wl-all">+ Watchlist All (${syms.length})</button>
      </div>
    </div>
    <div class="tcs-table-wrap is-drill">
      <table class="tcs-table">
        <thead>
          <tr>
            <th>Ticker</th>
            <th>Role / Themes</th>
            <th class="tcs-num">Stage</th>
            <th class="tcs-num">Close</th>
            <th class="tcs-num">1D</th>
            <th class="tcs-num">1W</th>
            <th class="tcs-num">1M</th>
            <th class="tcs-num">3M</th>
            <th class="tcs-num">RS</th>
            <th>Filing Evidence</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${(d.stocks || []).map(s => {
            const rolePill = s.isPrimary
              ? '<span class="tcs-role-pill is-prim">Primary</span>'
              : '<span class="tcs-role-pill is-sec">Secondary</span>';
            const otherThemes = (s.allThemes || [])
              .filter(t => t.slug !== d.slug)
              .slice(0, 2)
              .map(t => `<span class="tcs-other-th">${esc(t.name)}</span>`)
              .join(' ');
            const evHtml = s.evidenceSummary
              ? (s.evidenceUrl && /^https?:\/\//i.test(s.evidenceUrl)
                ? `<a class="tcs-ev-link" href="${esc(s.evidenceUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(s.evidenceSummary)}">${esc(s.source === 'filing_pivot' ? 'Filing Pivot ↗' : 'Evidence ↗')}</a><div class="tcs-ev-sub">${esc(s.evidenceSummary.slice(0, 68))}</div>`
                : `<span class="tcs-ev-sub" title="${esc(s.evidenceSummary)}">${esc(s.evidenceSummary.slice(0, 68))}</span>`)
              : '<span class="tr-muted">—</span>';
            const nameTrim = String(s.name || '').trim();
            const showSubName = Boolean(nameTrim) && nameTrim.toUpperCase() !== String(s.symbol || '').trim().toUpperCase();
            return `
              <tr>
                <td>
                  <button type="button" class="tr-sym-chip" data-tcs-chart="${esc(s.symbol)}">${esc(s.symbol)}</button>
                  ${showSubName ? `<div class="tcs-name-sub">${esc(nameTrim.slice(0, 26))}</div>` : ''}
                </td>
                <td>${rolePill} ${otherThemes}</td>
                <td class="tcs-num"><span class="tcs-st-badge is-${s.stage.toLowerCase()}">${s.stage}</span></td>
                <td class="tcs-num">₹${Number(s.close).toLocaleString('en-IN', { maximumFractionDigits: 1 })}</td>
                <td class="tcs-num ${pctClass(s.ret1d)}">${fmtPct(s.ret1d)}</td>
                <td class="tcs-num ${pctClass(s.ret1w)}">${fmtPct(s.ret1w)}</td>
                <td class="tcs-num ${pctClass(s.ret1m)}">${fmtPct(s.ret1m)}</td>
                <td class="tcs-num ${pctClass(s.ret3m)}">${fmtPct(s.ret3m)}</td>
                <td class="tcs-num"><strong>${s.rsRating}</strong></td>
                <td class="tcs-ev-cell">${evHtml}</td>
                <td><button type="button" class="tr-mini-action is-wl" data-tcs-wl="${esc(s.symbol)}">+WL</button></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;

  document.getElementById('tcs-back-btn')?.addEventListener('click', () => {
    const ctx = state.tcsReturnContext;
    state.tcsDrillGroup = null;
    state.tcsReturnContext = null;
    renderDrilldownView();
    if (ctx?.view) {
      if (ctx.view === 'charts' && ctx.symbol && typeof window.openMomentumChart === 'function') {
        window.openMomentumChart(ctx.symbol, { sameTab: true });
      } else if (typeof window.switchWorkspace === 'function') {
        window.switchWorkspace(ctx.view);
      } else {
        document.querySelector(`[data-view="${ctx.view}"]`)?.click();
      }
      return;
    }
    const lw = document.getElementById('tcs-rank-table-wrap');
    const rw = document.getElementById('tcs-right-table-wrap');
    if (lw) lw.scrollTop = state.tcsSavedScroll.left || 0;
    if (rw) rw.scrollTop = state.tcsSavedScroll.right || 0;
  });
  document.getElementById('tcs-drill-wl-all')?.addEventListener('click', () => openWatchlistModal(syms, d.name));
  drillEl.querySelectorAll('[data-tcs-chart]').forEach(btn => {
    btn.addEventListener('click', () => openChartForSymbol(btn.getAttribute('data-tcs-chart'), syms));
  });
  drillEl.querySelectorAll('[data-tcs-wl]').forEach(btn => {
    btn.addEventListener('click', () => openWatchlistModal([btn.getAttribute('data-tcs-wl')], d.name));
  });
}

export async function openGroupDrilldown(level, slug, returnContext = null) {
  const lw = document.getElementById('tcs-rank-table-wrap');
  const rw = document.getElementById('tcs-right-table-wrap');
  state.tcsSavedScroll = { left: lw?.scrollTop || 0, right: rw?.scrollTop || 0 };
  state.tcsReturnContext = returnContext || null;
  state.tcsDrillGroup = { level, slug, data: null };
  renderDrilldownView();
  try {
    const data = await fetchTcsGroupStocks(level, slug);
    if (state.tcsDrillGroup?.slug === slug) {
      state.tcsDrillGroup.data = data;
      renderDrilldownView();
    }
  } catch (err) {
    toast(err?.message || 'Failed to load theme stocks', 'error');
    state.tcsDrillGroup = null;
    renderDrilldownView();
  }
}

export function renderTcsMetaLine() {
  const el = document.getElementById('tr-meta-line');
  if (!el || state.activeTab !== 'tcs') return;
  const r = state.tcsRanksByLevel[state.tcsLevel];
  if (!r) return;
  const ov = state.tcsMarketOverview;
  const s2Txt = ov ? ` · S2 ${ov.s2Pct}% / S4 ${ov.s4Pct}%` : '';
  el.textContent = `${r.counts?.theme ?? 0} TCS themes · ${r.mappedCount ?? 0} mapped NSE stocks (as of ${r.asOfDate || 'latest'})${s2Txt}`;
}

export async function loadTcsData(force = false) {
  const seq = ++state.tcsSeq;
  state.tcsLoading = true;
  renderRankMatrix();
  renderRightPaneTable();
  try {
    const lvl = state.tcsLevel;
    const [ranksRes, stageRes, hlRes] = await Promise.all([
      fetchTcsRanks(lvl, force),
      fetchTcsStageAnalysis(lvl, force),
      fetchTcsNewHighsLows(lvl, force),
    ]);
    if (seq !== state.tcsSeq) return;
    state.tcsRanksByLevel[lvl] = ranksRes;
    state.tcsStageByLevel[lvl] = stageRes;
    state.tcsHlByLevel[lvl] = hlRes;
    if (stageRes?.marketOverview) state.tcsMarketOverview = stageRes.marketOverview;
    if (hlRes?.marketOverview) state.tcsHlOverview = hlRes.marketOverview;
    syncLevelSelectors();
    renderTcsMetaLine();
  } catch (err) {
    if (seq === state.tcsSeq) toast(err?.message || 'Failed to load TCS analytics', 'error');
  } finally {
    if (seq === state.tcsSeq) {
      state.tcsLoading = false;
      renderRankMatrix();
      renderMarketOverviewCard();
      renderRightPaneTable();
      renderDrilldownView();
    }
  }
}

export function bindTcsHandlers() {
  document.querySelectorAll('#tr-pane-tcs .tcs-level-sel').forEach(sel => {
    sel.addEventListener('change', () => {
      state.tcsLevel = sel.value || 'theme';
      state.tcsDrillGroup = null;
      syncLevelSelectors();
      if (state.tcsRanksByLevel[state.tcsLevel] && state.tcsStageByLevel[state.tcsLevel]) {
        renderRankMatrix();
        renderRightPaneTable();
        renderDrilldownView();
      } else {
        loadTcsData(false);
      }
    });
  });

  document.getElementById('tcs-search-input')?.addEventListener('input', e => {
    state.tcsSearch = e.target.value || '';
    renderRankMatrix();
    renderRightPaneTable();
  });

  document.getElementById('tcs-rank-sort')?.addEventListener('change', e => {
    state.tcsRankSort = e.target.value || 'rank';
    renderRankMatrix();
  });

  // Columns multi-select toggle chips
  document.querySelectorAll('#tcs-col-picker [data-tcs-col]').forEach(btn => {
    btn.addEventListener('click', () => {
      const col = btn.getAttribute('data-tcs-col');
      const idx = state.tcsCols.indexOf(col);
      if (idx >= 0 && state.tcsCols.length > 1) state.tcsCols.splice(idx, 1);
      else if (idx < 0) state.tcsCols.push(col);
      btn.classList.toggle('active', state.tcsCols.includes(col));
      renderRankMatrix();
    });
  });

  // Right Pane switcher (Stage Analysis | New Highs / Lows)
  document.querySelectorAll('#tcs-right-mode [data-tcs-rmode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.tcsRightMode = btn.getAttribute('data-tcs-rmode') || 'stage';
      document.querySelectorAll('#tcs-right-mode [data-tcs-rmode]').forEach(b => b.classList.toggle('active', b === btn));
      const stageCtrls = document.getElementById('tcs-stage-ctrls');
      const hlCtrls = document.getElementById('tcs-hl-ctrls');
      if (stageCtrls) stageCtrls.style.display = state.tcsRightMode === 'stage' ? 'inline-flex' : 'none';
      if (hlCtrls) hlCtrls.style.display = state.tcsRightMode === 'hl' ? 'inline-flex' : 'none';
      renderMarketOverviewCard();
      renderRightPaneTable();
    });
  });

  document.getElementById('tcs-hl-sort')?.addEventListener('change', e => {
    state.tcsHlSort = e.target.value || 'netHighLowPct';
    state.tcsHlSortDir = 'desc';
    renderRightPaneTable();
  });

  // Live refresh if user edits a stock's TCS override from Charts Pro / elsewhere
  if (!window.__tcsTabUpdateBound) {
    window.__tcsTabUpdateBound = true;
    window.addEventListener('tcs:updated', ev => {
      if (ev?.detail?.type === 'override' && state.activeTab === 'tcs' && state.tcsDrillGroup?.slug) {
        openGroupDrilldown(state.tcsDrillGroup.level, state.tcsDrillGroup.slug, state.tcsReturnContext);
      }
    });
  }

  // Stage Analysis display toggle (% | # | Both)
  document.querySelectorAll('#tcs-stage-disp [data-tcs-disp]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.tcsStageDisplay = btn.getAttribute('data-tcs-disp') || 'pct';
      document.querySelectorAll('#tcs-stage-disp [data-tcs-disp]').forEach(b => b.classList.toggle('active', b === btn));
      renderMarketOverviewCard();
      renderRightPaneTable();
    });
  });

  document.getElementById('tcs-stage-sort')?.addEventListener('change', e => {
    state.tcsStageSort = e.target.value || 's2Pct';
    renderRightPaneTable();
  });
}
