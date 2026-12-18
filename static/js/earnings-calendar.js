/**
 * MomentumScan — Quarterly Earnings Calendar & Post-Result Reaction Tracker
 * Lives inside EP Screener (#ep-panel-earnings).
 */
(function () {
  'use strict';

  const state = {
    initialized: false,
    loading: false,
    data: null,
    view: 'upcoming',          // 'upcoming' | 'reactions'
    scope: 'nifty500',         // 'nifty500' | 'all' | 'watchlist' | 'swings'
    windowDays: 14,            // 7 | 14 | 45
    rxFilter: 'all',           // 'all' | 'blowout' | 'positive' | 'negative'
    query: '',
    upSort: { field: 'days', dir: 'asc' },
    rxSort: { field: 'rd', dir: 'desc' },
    lastRenderedSymbols: []
  };

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtSignedPct(val, digits) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
    const n = Number(val);
    const d = digits != null ? digits : 1;
    return (n > 0 ? '+' : '') + n.toFixed(d) + '%';
  }

  function pctClass(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return 'ec-muted';
    const n = Number(val);
    if (n > 0.05) return 'ec-pos';
    if (n < -0.05) return 'ec-neg';
    return 'ec-muted';
  }

  function fmtPrice(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val)) || Number(val) <= 0) return '—';
    return '₹' + Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtMcap(cr) {
    if (cr === null || cr === undefined || !Number.isFinite(Number(cr)) || Number(cr) <= 0) return '—';
    const n = Number(cr);
    if (n >= 100000) return (n / 100000).toFixed(2) + 'L Cr';
    return Math.round(n).toLocaleString('en-IN');
  }

  function fmtShortDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
    const p = ymd.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mIdx = Math.max(0, Math.min(11, parseInt(p[1], 10) - 1));
    return parseInt(p[2], 10) + ' ' + months[mIdx];
  }

  function fmtWeekdayDate(ymd) {
    if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
    const dt = new Date(ymd + 'T00:00:00Z');
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const wd = days[dt.getUTCDay()] || '';
    return wd + ', ' + fmtShortDate(ymd);
  }

  function getLiveOpenSwingSet() {
    const out = new Set();
    if (Array.isArray(window.tradeJournalData)) {
      for (let i = 0; i < window.tradeJournalData.length; i++) {
        const t = window.tradeJournalData[i];
        const st = String((t && t.status) || '').toLowerCase();
        if (st === 'open' || st === 'partial') {
          const sym = String(t.ticker || '').replace(/^NSE:/i, '').replace(/\.NS$/i, '').toUpperCase().trim();
          if (sym) out.add(sym);
        }
      }
    }
    return out;
  }

  function getLiveWatchlistSet() {
    const out = new Set();
    if (typeof window.getAllWatchlistTickers === 'function') {
      const arr = window.getAllWatchlistTickers();
      if (Array.isArray(arr)) {
        for (let i = 0; i < arr.length; i++) {
          const sym = String(arr[i] || '').replace(/^NSE:/i, '').replace(/\.NS$/i, '').toUpperCase().trim();
          if (sym) out.add(sym);
        }
      }
    }
    return out;
  }

  function matchesScope(item, liveSwings, liveWl) {
    const isSw = item.sw || liveSwings.has(item.s);
    const isWl = item.wl || liveWl.has(item.s);
    if (state.scope === 'nifty500') return Boolean(item.n500);
    if (state.scope === 'watchlist') return isWl;
    if (state.scope === 'swings') return isSw;
    return true; // 'all'
  }

  function matchesSearch(item) {
    if (!state.query) return true;
    const q = state.query;
    return (
      String(item.s || '').toLowerCase().includes(q) ||
      String(item.n || '').toLowerCase().includes(q) ||
      String(item.sec || '').toLowerCase().includes(q)
    );
  }

  function renderSummary() {
    const d = state.data;
    if (!d) return;
    const liveSwings = getLiveOpenSwingSet();
    const liveWl = getLiveWatchlistSet();

    const up = d.upcoming || [];
    const rx = d.reactions || [];

    const openSwingsRisk = up.filter(u => (u.sw || liveSwings.has(u.s)) && u.days <= 7).length;
    const wlRisk = up.filter(u => (u.wl || liveWl.has(u.s)) && u.days <= 7).length;
    const up14d = up.filter(u => u.days <= 14).length;
    const up7d = up.filter(u => u.days <= 7).length;
    const rep45d = rx.filter(r => r.ds <= 45).length;
    const blowouts = rx.filter(r => r.tag === 'EP Blowout').length;
    const posDrift = d.summary ? d.summary.positiveDrift5dPct : null;

    const elSw = document.getElementById('ec-kpi-swings-risk');
    if (elSw) {
      elSw.textContent = String(openSwingsRisk);
      elSw.classList.toggle('has-risk', openSwingsRisk > 0);
    }
    const elSwSub = document.getElementById('ec-kpi-swings-sub');
    if (elSwSub) {
      const totalOpen = Math.max(liveSwings.size, (d.summary && d.summary.openSwingsTotal) || 0);
      elSwSub.textContent = totalOpen > 0
        ? (openSwingsRisk > 0 ? 'Review stops before results' : 'Clear across ' + totalOpen + ' open swing' + (totalOpen === 1 ? '' : 's'))
        : 'No open swings logged';
    }

    const elWl = document.getElementById('ec-kpi-wl-risk');
    if (elWl) {
      elWl.textContent = String(wlRisk);
      elWl.classList.toggle('has-risk', wlRisk > 0);
    }

    const elUp = document.getElementById('ec-kpi-up-14d');
    const elUpSub = document.getElementById('ec-kpi-up-sub');
    const upCardLbl = elUp && elUp.previousElementSibling;
    if (up14d > 0) {
      if (upCardLbl) upCardLbl.textContent = 'Upcoming Results (14d)';
      if (elUp) elUp.textContent = String(up14d);
      if (elUpSub) elUpSub.textContent = up7d + ' reporting in next 7 days';
    } else {
      if (upCardLbl) upCardLbl.textContent = 'Upcoming Results (45d)';
      if (elUp) elUp.textContent = String(up.length);
      if (elUpSub) {
        const nextDays = up.length > 0 ? up[0].days : null;
        elUpSub.textContent = nextDays !== null
          ? 'Next wave starts in ' + nextDays + 'd (' + fmtShortDate(up[0].d) + ')'
          : 'No scheduled dates in 45d';
      }
    }

    const elRep = document.getElementById('ec-kpi-reported');
    if (elRep) elRep.textContent = String(rep45d);
    const elDriftSub = document.getElementById('ec-kpi-drift-sub');
    if (elDriftSub) {
      elDriftSub.textContent = posDrift !== null
        ? posDrift + '% of +3% beats followed through (5D)'
        : '5D & 20D drift tracked from NSE bars';
    }

    const elBlow = document.getElementById('ec-kpi-blowouts');
    if (elBlow) elBlow.textContent = String(blowouts);

    const elUpd = document.getElementById('ec-updated-label');
    if (elUpd && d.meta) {
      const t = d.meta.updatedAt ? new Date(d.meta.updatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';
      const nseTxt = d.meta.nseCalendarCount > 0 ? (' · NSE Filings: ' + d.meta.nseCalendarCount) : '';
      elUpd.textContent = 'IST ' + (d.meta.todayIst || '') + (t ? ' · Updated ' + t : '') + nseTxt;
    }
  }

  function syncToolbarUI() {
    document.querySelectorAll('#ec-view-seg .ec-seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.ecView === state.view);
    });
    document.querySelectorAll('#ec-scope-seg .ec-seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.ecScope === state.scope);
    });
    document.querySelectorAll('#ec-window-seg .ec-seg-btn').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.ecWindow) === state.windowDays);
    });
    document.querySelectorAll('#ec-rx-seg .ec-seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.ecRx === state.rxFilter);
    });

    const winSeg = document.getElementById('ec-window-seg');
    const rxSeg = document.getElementById('ec-rx-seg');
    const upBoard = document.getElementById('ec-view-upcoming');
    const rxBoard = document.getElementById('ec-view-reactions');

    if (winSeg) winSeg.style.display = state.view === 'upcoming' ? 'inline-flex' : 'none';
    if (rxSeg) rxSeg.style.display = state.view === 'reactions' ? 'inline-flex' : 'none';
    if (upBoard) upBoard.style.display = state.view === 'upcoming' ? 'block' : 'none';
    if (rxBoard) rxBoard.style.display = state.view === 'reactions' ? 'block' : 'none';

    // Update sort indicators
    document.querySelectorAll('#ec-upcoming-table thead th[data-ec-sort-up]').forEach(th => {
      th.classList.remove('ec-sort-asc', 'ec-sort-desc');
      if (th.dataset.ecSortUp === state.upSort.field) {
        th.classList.add(state.upSort.dir === 'asc' ? 'ec-sort-asc' : 'ec-sort-desc');
      }
    });
    document.querySelectorAll('#ec-reactions-table thead th[data-ec-sort-rx]').forEach(th => {
      th.classList.remove('ec-sort-asc', 'ec-sort-desc');
      if (th.dataset.ecSortRx === state.rxSort.field) {
        th.classList.add(state.rxSort.dir === 'asc' ? 'ec-sort-asc' : 'ec-sort-desc');
      }
    });
  }

  function sortItems(list, field, dir) {
    const mult = dir === 'asc' ? 1 : -1;
    return list.slice().sort((a, b) => {
      const av = a[field];
      const bv = b[field];
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (typeof av === 'string' && typeof bv === 'string') {
        return av.localeCompare(bv) * mult;
      }
      return (Number(av) - Number(bv)) * mult;
    });
  }

  function renderStockFlags(item, isSw, isWl) {
    let html = '';
    if (isSw) html += '<span class="ec-flag ec-flag--swing" title="Active open swing in Trade Journal">SWING</span>';
    if (isWl) html += '<span class="ec-flag ec-flag--wl" title="Saved in Watchlist">WL</span>';
    if (item.ep) html += '<span class="ec-flag ec-flag--ep" title="Active EP Screener candidate">EP</span>';
    if (window.NseRisk && typeof window.NseRisk.renderInlineTags === 'function') {
      html += window.NseRisk.renderInlineTags(item.s, { maxTags: 1 });
    }
    return html;
  }

  function renderUpcomingTable() {
    const tbody = document.getElementById('ec-upcoming-tbody');
    if (!tbody || !state.data) return;

    const liveSwings = getLiveOpenSwingSet();
    const liveWl = getLiveWatchlistSet();

    let rows = (state.data.upcoming || []).filter(item => {
      if (item.days > state.windowDays) return false;
      if (!matchesScope(item, liveSwings, liveWl)) return false;
      if (!matchesSearch(item)) return false;
      return true;
    });

    rows = sortItems(rows, state.upSort.field, state.upSort.dir);
    state.lastRenderedSymbols = rows.map(r => r.s);
    updateQueueAndCount(rows.length, 'upcoming results');

    if (rows.length === 0) {
      const scopeName = state.scope === 'swings' ? 'open swings' : (state.scope === 'watchlist' ? 'watchlist stocks' : 'stocks');
      tbody.innerHTML = '<tr><td colspan="7" class="ec-empty-cell">No ' + escHtml(scopeName) + ' scheduled to report within the next ' + state.windowDays + ' days.</td></tr>';
      return;
    }

    const groupByDate = state.upSort.field === 'days';
    let html = '';
    let lastDate = null;

    // Precompute counts per date for clean group headers
    const dateCounts = Object.create(null);
    if (groupByDate) {
      for (let i = 0; i < rows.length; i++) {
        dateCounts[rows[i].d] = (dateCounts[rows[i].d] || 0) + 1;
      }
    }

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const isSw = r.sw || liveSwings.has(r.s);
      const isWl = r.wl || liveWl.has(r.s);

      if (groupByDate && r.d !== lastDate) {
        lastDate = r.d;
        const tier = r.days <= 3 ? 'urgent' : (r.days <= 7 ? 'soon' : 'watch');
        const cTxt = r.days === 0 ? 'Today' : (r.days === 1 ? 'Tomorrow' : 'In ' + r.days + ' days');
        html +=
          '<tr class="ec-group-row">' +
            '<td colspan="7">' +
              '<div class="ec-group-flex">' +
                '<div class="ec-group-left">' +
                  '<span>' + escHtml(fmtWeekdayDate(r.d)) + '</span>' +
                  '<span class="ec-group-countdown ec-group-countdown--' + tier + '">' + escHtml(cTxt) + '</span>' +
                '</div>' +
                '<span class="ec-group-count">' + dateCounts[r.d] + ' ' + (dateCounts[r.d] === 1 ? 'company' : 'companies') + '</span>' +
              '</div>' +
            '</td>' +
          '</tr>';
      }

      const daysTag = r.days === 0 ? 'Today' : (r.days === 1 ? '1d' : r.days + 'd');
      const daysTone = r.days <= 3 ? 'urgent' : (r.days <= 7 ? 'soon' : 'watch');

      html +=
        '<tr class="ec-data-row ' + (isSw ? 'ec-row-swing' : '') + '">' +
          '<td>' +
            '<div class="ec-stock-cell">' +
              '<div class="ec-stock-top">' +
                '<button type="button" class="ec-ticker-btn" data-ec-chart="' + escHtml(r.s) + '">' + escHtml(r.s) + '</button>' +
                renderStockFlags(r, isSw, isWl) +
              '</div>' +
              '<div class="ec-stock-sub">' + escHtml(r.n) + ' · ' + escHtml(r.sec) + '</div>' +
            '</div>' +
          '</td>' +
          '<td>' +
            '<div class="ec-primary-val">' + escHtml(fmtShortDate(r.d)) + ' <span class="er-tag er-tag--' + daysTone + '">' + escHtml(daysTag) + '</span></div>' +
            '<div class="ec-sub-val"><span class="ec-flag ec-flag--src">' + escHtml(r.src) + '</span>' + (r.purpose ? ' ' + escHtml(r.purpose.slice(0, 34)) : '') + '</div>' +
          '</td>' +
          '<td class="ec-num">' +
            '<div class="ec-primary-val">' + escHtml(fmtPrice(r.p)) + '</div>' +
            '<div class="ec-sub-val ' + pctClass(r.d1) + '">' + escHtml(fmtSignedPct(r.d1, 2)) + '</div>' +
          '</td>' +
          '<td class="ec-num">' +
            '<div class="ec-primary-val ' + pctClass(r.sy) + '">' + escHtml(fmtSignedPct(r.sy, 1)) + '</div>' +
            '<div class="ec-sub-val">QoQ ' + escHtml(fmtSignedPct(r.sq, 1)) + '</div>' +
          '</td>' +
          '<td class="ec-num">' +
            '<div class="ec-primary-val ' + pctClass(r.py) + '">' + escHtml(fmtSignedPct(r.py, 1)) + '</div>' +
            '<div class="ec-sub-val">QoQ ' + escHtml(fmtSignedPct(r.pq, 1)) + '</div>' +
          '</td>' +
          '<td class="ec-num">' + escHtml(fmtMcap(r.mc)) + '</td>' +
          '<td class="ec-act">' +
            '<button type="button" class="ec-row-btn ' + (isWl ? 'in-wl' : '') + '" data-ec-wl="' + escHtml(r.s) + '" title="' + (isWl ? 'Already in Watchlist' : 'Add to Watchlist') + '">' + (isWl ? 'In WL' : '+WL') + '</button>' +
            '<button type="button" class="ec-row-btn" data-ec-chart="' + escHtml(r.s) + '" title="Open in MomentumCharts">Chart</button>' +
          '</td>' +
        '</tr>';
    }

    tbody.innerHTML = html;
  }

  function rxTagClass(tag) {
    if (tag === 'EP Blowout') return 'ec-rx-tag--blowout';
    if (tag === 'Strong Beat') return 'ec-rx-tag--beat';
    if (tag === 'Positive') return 'ec-rx-tag--pos';
    if (tag === 'Fade / Miss') return 'ec-rx-tag--fade';
    if (tag === 'Sell-Off') return 'ec-rx-tag--selloff';
    return 'ec-rx-tag--muted';
  }

  function renderReactionsTable() {
    const tbody = document.getElementById('ec-reactions-tbody');
    if (!tbody || !state.data) return;

    const liveSwings = getLiveOpenSwingSet();
    const liveWl = getLiveWatchlistSet();

    let rows = (state.data.reactions || []).filter(item => {
      if (!matchesScope(item, liveSwings, liveWl)) return false;
      if (!matchesSearch(item)) return false;
      if (state.rxFilter === 'blowout') return item.tag === 'EP Blowout';
      if (state.rxFilter === 'positive') return item.d1Rx !== null && item.d1Rx >= 1.5;
      if (state.rxFilter === 'negative') return item.d1Rx !== null && item.d1Rx <= -1.5;
      return true;
    });

    rows = sortItems(rows, state.rxSort.field, state.rxSort.dir);
    state.lastRenderedSymbols = rows.map(r => r.s);
    updateQueueAndCount(rows.length, 'post-result reactions');

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="10" class="ec-empty-cell">No post-result reactions match the current filter. Try switching scope to All NSE or clearing filters.</td></tr>';
      return;
    }

    // Cap initial render at 250 rows for snappy DOM while keeping all filtered symbols in queue
    const visible = rows.slice(0, 250);
    let html = '';

    for (let i = 0; i < visible.length; i++) {
      const r = visible[i];
      const isSw = r.sw || liveSwings.has(r.s);
      const isWl = r.wl || liveWl.has(r.s);

      const dr5Html = r.dr5 !== null
        ? '<span class="ec-primary-val ' + pctClass(r.dr5) + '">' + escHtml(fmtSignedPct(r.dr5, 1)) + '</span>'
        : (r.p5
            ? '<span class="ec-pending" title="' + r.sess + ' of 5 trading sessions elapsed">Pending (' + r.sess + '/5d)</span>'
            : '<span class="ec-muted">—</span>');

      const dr20Html = r.dr20 !== null
        ? '<div class="ec-primary-val ' + pctClass(r.dr20) + '">' + escHtml(fmtSignedPct(r.dr20, 1)) + '</div>'
        : (r.p20
            ? '<span class="ec-pending" title="' + r.sess + ' of 20 trading sessions elapsed">Pending (' + r.sess + '/20d)</span>' +
              (r.drNow !== null ? '<div class="ec-sub-val ' + pctClass(r.drNow) + '">Now ' + escHtml(fmtSignedPct(r.drNow, 1)) + '</div>' : '')
            : '<span class="ec-muted">—</span>');

      const volHtml = r.volX !== null
        ? '<span class="' + (r.volX >= 2.0 ? 'ec-vol-hot' : 'ec-primary-val') + '">' + Number(r.volX).toFixed(2) + 'x</span>'
        : '<span class="ec-muted">—</span>';

      html +=
        '<tr class="ec-data-row ' + (isSw ? 'ec-row-swing' : '') + '">' +
          '<td>' +
            '<div class="ec-stock-cell">' +
              '<div class="ec-stock-top">' +
                '<button type="button" class="ec-ticker-btn" data-ec-chart="' + escHtml(r.s) + '">' + escHtml(r.s) + '</button>' +
                renderStockFlags(r, isSw, isWl) +
              '</div>' +
              '<div class="ec-stock-sub">' + escHtml(r.n) + ' · ' + escHtml(r.sec) + '</div>' +
            '</div>' +
          '</td>' +
          '<td>' +
            '<div class="ec-primary-val">' + escHtml(fmtShortDate(r.rd)) + '</div>' +
            '<div class="ec-sub-val">' + (r.ds === 0 ? 'Today' : (r.ds + 'd ago')) + (r.rxDate && r.rxDate !== r.rd ? ' · Rx ' + escHtml(fmtShortDate(r.rxDate)) : '') + '</div>' +
          '</td>' +
          '<td>' +
            '<span class="ec-rx-tag ' + rxTagClass(r.tag) + '">' + escHtml(r.tag) + '</span>' +
          '</td>' +
          '<td class="ec-num">' +
            '<div class="ec-primary-val ' + pctClass(r.sy) + '">' + escHtml(fmtSignedPct(r.sy, 1)) + '</div>' +
            '<div class="ec-sub-val">QoQ ' + escHtml(fmtSignedPct(r.sq, 1)) + '</div>' +
          '</td>' +
          '<td class="ec-num">' +
            '<div class="ec-primary-val ' + pctClass(r.py) + '">' + escHtml(fmtSignedPct(r.py, 1)) + '</div>' +
            '<div class="ec-sub-val">QoQ ' + escHtml(fmtSignedPct(r.pq, 1)) + '</div>' +
          '</td>' +
          '<td class="ec-num">' +
            '<div class="ec-primary-val ' + pctClass(r.d1Rx) + '">' + escHtml(fmtSignedPct(r.d1Rx, 2)) + '</div>' +
            (r.gap !== null ? '<div class="ec-sub-val">Gap ' + escHtml(fmtSignedPct(r.gap, 1)) + '</div>' : '') +
          '</td>' +
          '<td class="ec-num">' + volHtml + '</td>' +
          '<td class="ec-num">' + dr5Html + '</td>' +
          '<td class="ec-num">' + dr20Html + '</td>' +
          '<td class="ec-act">' +
            '<button type="button" class="ec-row-btn ' + (isWl ? 'in-wl' : '') + '" data-ec-wl="' + escHtml(r.s) + '" title="' + (isWl ? 'Already in Watchlist' : 'Add to Watchlist') + '">' + (isWl ? 'In WL' : '+WL') + '</button>' +
            '<button type="button" class="ec-row-btn" data-ec-chart="' + escHtml(r.s) + '" title="Open in MomentumCharts">Chart</button>' +
          '</td>' +
        '</tr>';
    }

    tbody.innerHTML = html;
  }

  function updateQueueAndCount(count, noun) {
    const lbl = document.getElementById('ec-count-label');
    if (lbl) {
      const scopeMap = { nifty500: 'Nifty 500', all: 'All NSE', watchlist: 'Watchlist', swings: 'Open Swings' };
      lbl.textContent = 'Showing ' + count + ' ' + noun + ' · ' + (scopeMap[state.scope] || 'NSE');
    }
    const qCnt = document.getElementById('ec-queue-count');
    if (qCnt) qCnt.textContent = String(Math.min(count, 60));
    const qBtn = document.getElementById('ec-review-charts-btn');
    if (qBtn) qBtn.disabled = count === 0;
  }

  function renderAll() {
    syncToolbarUI();
    renderSummary();
    if (state.view === 'upcoming') {
      renderUpcomingTable();
    } else {
      renderReactionsTable();
    }
  }

  async function fetchEarningsData(force) {
    if (state.loading) return;
    state.loading = true;
    const refreshBtn = document.getElementById('ec-refresh-btn');
    if (refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Loading...';
    }
    try {
      const url = force ? '/api/v1/earnings/calendar?refresh=true' : '/api/v1/earnings/calendar';
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (json && json.success) {
        const isFirstLoad = !state.data;
        state.data = json;
        if (isFirstLoad && state.windowDays === 14) {
          const up = json.upcoming || [];
          const has14 = up.some(u => u.days <= 14);
          if (!has14 && up.length > 0) {
            state.windowDays = 45;
          }
        }
        renderAll();
      }
    } catch (err) {
      console.warn('[EarningsCalendar] Fetch error:', err);
      const tbody = document.getElementById(state.view === 'upcoming' ? 'ec-upcoming-tbody' : 'ec-reactions-tbody');
      if (tbody && !state.data) {
        tbody.innerHTML = '<tr><td colspan="10" class="ec-empty-cell">Unable to load earnings calendar right now. Click Refresh to retry.</td></tr>';
      }
    } finally {
      state.loading = false;
      if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = 'Refresh';
      }
    }
  }

  function openSymbolChart(sym) {
    if (!sym) return;
    const queue = state.lastRenderedSymbols.slice(0, 60);
    if (typeof window.loadMomentumChartQueue === 'function' && queue.length > 0) {
      const title = state.view === 'upcoming' ? 'Earnings Calendar' : 'Post-Result Reactions';
      window.loadMomentumChartQueue(queue, title, sym);
      return;
    }
    if (typeof window.openMomentumChart === 'function') {
      window.openMomentumChart(sym);
    } else if (typeof window.openWatchlistStockInChart === 'function') {
      window.openWatchlistStockInChart(sym);
    }
  }

  function handleAddToWatchlist(sym, btn, ev) {
    if (!sym) return;
    if (typeof window.addToWatchlist === 'function') {
      window.addToWatchlist(sym, ev);
      if (btn) {
        btn.classList.add('in-wl');
        btn.textContent = 'In WL';
      }
      // Mark locally so switching views keeps state
      if (state.data) {
        (state.data.upcoming || []).forEach(x => { if (x.s === sym) x.wl = true; });
        (state.data.reactions || []).forEach(x => { if (x.s === sym) x.wl = true; });
      }
    }
  }

  function bindEvents() {
    const root = document.getElementById('ec-root');
    if (!root || root.dataset.bound === '1') return;
    root.dataset.bound = '1';

    // View switcher
    document.querySelectorAll('#ec-view-seg .ec-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.view = btn.dataset.ecView || 'upcoming';
        renderAll();
      });
    });

    // Scope switcher
    document.querySelectorAll('#ec-scope-seg .ec-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.scope = btn.dataset.ecScope || 'nifty500';
        renderAll();
      });
    });

    // Window switcher
    document.querySelectorAll('#ec-window-seg .ec-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.windowDays = Number(btn.dataset.ecWindow) || 14;
        renderAll();
      });
    });

    // Reaction filter switcher
    document.querySelectorAll('#ec-rx-seg .ec-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.rxFilter = btn.dataset.ecRx || 'all';
        renderAll();
      });
    });

    // KPI strip quick presets
    document.querySelectorAll('#ec-summary-strip .ec-kpi-card[data-ec-preset]').forEach(card => {
      card.addEventListener('click', () => {
        const p = card.dataset.ecPreset;
        if (p === 'swings-risk') {
          state.view = 'upcoming';
          state.scope = 'swings';
          state.windowDays = 7;
        } else if (p === 'wl-risk') {
          state.view = 'upcoming';
          state.scope = 'watchlist';
          state.windowDays = 7;
        } else if (p === 'upcoming-14d') {
          state.view = 'upcoming';
          state.scope = 'all';
          state.windowDays = 14;
        } else if (p === 'reported-all') {
          state.view = 'reactions';
          state.rxFilter = 'all';
        } else if (p === 'strong-rx') {
          state.view = 'reactions';
          state.scope = 'all';
          state.rxFilter = 'blowout';
        }
        renderAll();
      });
    });

    // Search input
    const searchEl = document.getElementById('ec-search-input');
    if (searchEl) {
      let timer = null;
      searchEl.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          state.query = searchEl.value.trim().toLowerCase();
          renderAll();
        }, 120);
      });
    }

    // Refresh
    const refreshBtn = document.getElementById('ec-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        fetchEarningsData(true);
        if (window.EarningsGuard && typeof window.EarningsGuard.loadMap === 'function') {
          window.EarningsGuard.loadMap(true);
        }
      });
    }

    // Review in Charts queue button
    const queueBtn = document.getElementById('ec-review-charts-btn');
    if (queueBtn) {
      queueBtn.addEventListener('click', () => {
        const syms = state.lastRenderedSymbols.slice(0, 60);
        if (syms.length === 0) return;
        const label = state.view === 'upcoming' ? 'Earnings Calendar' : 'Post-Result Reactions';
        if (typeof window.loadMomentumChartQueue === 'function') {
          window.loadMomentumChartQueue(syms, label, syms[0]);
        } else if (typeof window.openMomentumChart === 'function') {
          window.openMomentumChart(syms[0]);
        }
      });
    }

    // Sortable headers (Upcoming)
    document.querySelectorAll('#ec-upcoming-table thead th[data-ec-sort-up]').forEach(th => {
      th.addEventListener('click', () => {
        const f = th.dataset.ecSortUp;
        if (state.upSort.field === f) {
          state.upSort.dir = state.upSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.upSort.field = f;
          state.upSort.dir = (f === 'days' || f === 's') ? 'asc' : 'desc';
        }
        renderAll();
      });
    });

    // Sortable headers (Reactions)
    document.querySelectorAll('#ec-reactions-table thead th[data-ec-sort-rx]').forEach(th => {
      th.addEventListener('click', () => {
        const f = th.dataset.ecSortRx;
        if (state.rxSort.field === f) {
          state.rxSort.dir = state.rxSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.rxSort.field = f;
          state.rxSort.dir = f === 's' ? 'asc' : 'desc';
        }
        renderAll();
      });
    });

    // Delegated row actions (Chart + Watchlist)
    root.addEventListener('click', (e) => {
      const chartBtn = e.target.closest('[data-ec-chart]');
      if (chartBtn) {
        e.stopPropagation();
        openSymbolChart(chartBtn.getAttribute('data-ec-chart'));
        return;
      }
      const wlBtn = e.target.closest('[data-ec-wl]');
      if (wlBtn) {
        e.stopPropagation();
        handleAddToWatchlist(wlBtn.getAttribute('data-ec-wl'), wlBtn, e);
      }
    });
  }

  window.setEarningsCalendarPreset = function (preset) {
    if (!preset) return;
    if (preset.view) state.view = preset.view;
    if (preset.scope) state.scope = preset.scope;
    if (preset.windowDays) state.windowDays = Number(preset.windowDays);
    if (preset.rxFilter) state.rxFilter = preset.rxFilter;
    if (state.data) {
      renderAll();
    } else {
      syncToolbarUI();
    }
  };

  window.initEarningsCalendarPanel = function (force) {
    bindEvents();
    state.initialized = true;
    syncToolbarUI();
    if (!state.data || force) {
      fetchEarningsData(Boolean(force));
    } else {
      renderAll();
    }
  };
})();
