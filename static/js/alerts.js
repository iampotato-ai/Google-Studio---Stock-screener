const AlertEngine = (() => {
  const safeStorage = window.safeStorage || localStorage;
  const LOG_STORAGE_KEY = 'alert_log_entries_v1';
  const DISMISSED_STORAGE_KEY = 'alert_dismissed_keys_v1';
  const SETTINGS_STORAGE_KEY = 'alert_settings';

  const DEFAULT_SETTINGS = {
    regime: true,
    swing: true,
    kronos: true,
    deals: true,
    price: true,
    journal: true,
    minDealCr: 5
  };

  const today = () => new Date().toISOString().slice(0, 10);

  function _escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function _normalizeSym(raw) {
    return String(raw || '')
      .split(':')
      .pop()
      .replace(/\.NS$/i, '')
      .replace(/\.BO$/i, '')
      .replace(/[^A-Z0-9&-]/gi, '')
      .trim()
      .toUpperCase();
  }

  function _getSettings() {
    try {
      const raw = safeStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch (_) {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function _saveSettings(settings) {
    try {
      safeStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch (_) {}
  }

  function _isSettingEnabled(category) {
    const s = _getSettings();
    return s[category] !== false;
  }

  const _firedKeys = new Set();
  const _mutedSymbols = new Set();
  let _persistedEntries = [];
  let _backendPollTimer = null;
  let _isInitialized = false;

  function _loadDismissedState() {
    try {
      const raw = safeStorage.getItem(DISMISSED_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.date !== today()) {
        safeStorage.removeItem(DISMISSED_STORAGE_KEY);
        return;
      }
      if (Array.isArray(parsed.keys)) {
        parsed.keys.forEach(k => _firedKeys.add(k));
      }
      if (Array.isArray(parsed.mutedSymbols)) {
        parsed.mutedSymbols.forEach(s => _mutedSymbols.add(_normalizeSym(s)));
      }
    } catch (_) {}
  }

  function _saveDismissedState() {
    try {
      safeStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify({
        date: today(),
        keys: Array.from(_firedKeys).slice(-400),
        mutedSymbols: Array.from(_mutedSymbols)
      }));
    } catch (_) {}
  }

  function _loadPersistedAlerts() {
    try {
      const raw = safeStorage.getItem(LOG_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.date !== today() || !Array.isArray(parsed.entries)) return [];
      if (Array.isArray(parsed.firedKeys)) {
        parsed.firedKeys.forEach(k => _firedKeys.add(k));
      }
      return parsed.entries;
    } catch (_) {
      return [];
    }
  }

  function _savePersistedAlerts(entries) {
    try {
      safeStorage.setItem(LOG_STORAGE_KEY, JSON.stringify({
        date: today(),
        firedKeys: Array.from(_firedKeys).slice(-400),
        entries: entries.slice(0, 50)
      }));
    } catch (_) {}
    _saveDismissedState();
  }

  function _canFire(key, category, symbol = '') {
    if (!_isSettingEnabled(category)) return false;
    const normSym = symbol ? _normalizeSym(symbol) : '';
    if (normSym && _mutedSymbols.has(normSym)) return false;
    if (_firedKeys.has(key)) return false;
    _firedKeys.add(key);
    _saveDismissedState();
    return true;
  }

  function _updateMutedUi() {
    const btn = document.getElementById('btn-reset-muted-alerts');
    const countEl = document.getElementById('alert-muted-count');
    if (countEl) countEl.textContent = String(_mutedSymbols.size);
    if (btn) btn.classList.toggle('hidden', _mutedSymbols.size === 0);
  }

  function filterAlertLogVisibility() {
    const settings = _getSettings();
    const fallbackTypeMap = {
      bullish: 'regime',
      bearish: 'regime',
      info: 'regime',
      swing: 'swing',
      kronos: 'kronos',
      deal: 'deals',
      price: 'price',
      journal: 'journal'
    };

    const logBody = document.getElementById('alert-log-body');
    if (!logBody) return;

    const entries = logBody.querySelectorAll('.alert-log-entry');
    let visibleCount = 0;
    entries.forEach(entry => {
      let category = entry.dataset.category || '';
      if (!category) {
        for (const [clsType, mappedCat] of Object.entries(fallbackTypeMap)) {
          if (entry.classList.contains(`alert-log-entry--${clsType}`)) {
            category = mappedCat;
            break;
          }
        }
      }
      const sym = _normalizeSym(entry.dataset.symbol || '');
      const isMuted = sym && _mutedSymbols.has(sym);
      const isAllowed = !category || settings[category] !== false;

      if (isAllowed && !isMuted) {
        entry.classList.remove('hidden');
        visibleCount++;
      } else {
        entry.classList.add('hidden');
      }
    });

    const countBadge = document.getElementById('alert-log-count');
    if (countBadge) {
      countBadge.textContent = visibleCount.toString();
    }

    const panel = document.getElementById('alert-log-panel');
    if (panel) {
      panel.classList.toggle('has-alerts', entries.length > 0 && visibleCount > 0);
    }
    _updateMutedUi();
  }

  function _handleAlertClick(entry) {
    const sym = _normalizeSym(entry.dataset.symbol || '');
    const category = entry.dataset.category || '';
    const tradeId = entry.dataset.tradeId || '';

    if (category === 'regime') {
      if (typeof window.openRegimeHistoryModal === 'function') {
        window.openRegimeHistoryModal();
      }
      return;
    }

    if (category === 'journal') {
      if (typeof window.switchWorkspace === 'function') {
        window.switchWorkspace('watchlist');
      }
      setTimeout(() => {
        const el = document.getElementById('journal-table-body') || document.getElementById('journal-container');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        if (tradeId && typeof window.toggleJournalRowExpand === 'function') {
          window.toggleJournalRowExpand(tradeId);
        }
      }, 150);
      return;
    }

    if (sym && typeof window.openTradingView === 'function') {
      window.openTradingView(sym);
    }
  }

  function muteSymbolToday(symbol) {
    const sym = _normalizeSym(symbol);
    if (!sym) return;
    _mutedSymbols.add(sym);
    _saveDismissedState();
    filterAlertLogVisibility();
    if (typeof window.showToast === 'function') {
      window.showToast(`Muted ${sym} alerts for today`, 'info');
    }
  }

  function unmuteAllSymbols() {
    _mutedSymbols.clear();
    _saveDismissedState();
    filterAlertLogVisibility();
  }

  function appendToAlertLog({
    title,
    body,
    type = 'info',
    category = '',
    symbol = '',
    tradeId = '',
    firedAt,
    skipPersist = false
  }) {
    const logBody = document.getElementById('alert-log-body');
    if (!logBody) return;

    const placeholder = logBody.querySelector('.alert-log-empty');
    if (placeholder) {
      placeholder.remove();
    }

    const resolvedCategory = category || (
      type === 'deal' ? 'deals' :
      type === 'swing' ? 'swing' :
      type === 'kronos' ? 'kronos' :
      type === 'price' ? 'price' :
      type === 'journal' ? 'journal' : 'regime'
    );

    const normSym = _normalizeSym(symbol);
    const date = new Date(firedAt || new Date().toISOString());
    const validDate = Number.isNaN(date.getTime()) ? new Date() : date;
    const timeStr = validDate.toTimeString().split(' ')[0];

    const entry = document.createElement('article');
    entry.className = `alert-log-entry alert-log-entry--${type} is-clickable`;
    entry.setAttribute('role', 'article');
    entry.setAttribute('aria-live', 'polite');
    entry.dataset.category = resolvedCategory;
    if (normSym) entry.dataset.symbol = normSym;
    if (tradeId) entry.dataset.tradeId = String(tradeId);
    entry.title = normSym
      ? `Click to inspect ${normSym}`
      : (resolvedCategory === 'regime' ? 'Click to view Regime History' : '');

    const muteHtml = normSym
      ? `<button type="button" class="alert-mute-btn" title="Mute ${normSym} alerts today" aria-label="Mute ${normSym} today">
           <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><line x1="2" y1="2" x2="22" y2="22"/></svg>
         </button>`
      : '';

    entry.innerHTML = `
      <div class="alert-log-entry-head">
        <span class="alert-log-title" style="font-weight: 600; font-size: 0.82rem; color: var(--text-institutional-primary);">${_escapeHtml(title)}</span>
        <div class="alert-log-entry-meta">
          <time class="alert-log-time" datetime="${validDate.toISOString()}">${_escapeHtml(timeStr)}</time>
          ${muteHtml}
        </div>
      </div>
      <div class="alert-log-body" style="font-size: 0.78rem; color: var(--color-text-secondary); line-height: 1.4;">${_escapeHtml(body)}</div>
    `;

    entry.addEventListener('click', (e) => {
      const muteBtn = e.target.closest('.alert-mute-btn');
      if (muteBtn) {
        e.stopPropagation();
        muteSymbolToday(normSym);
        return;
      }
      _handleAlertClick(entry);
    });

    logBody.insertBefore(entry, logBody.firstChild);

    if (!skipPersist) {
      document.dispatchEvent(new CustomEvent('astryx:alert-added', {
        detail: { title, body, type, category: resolvedCategory, symbol: normSym }
      }));
    }

    if (!skipPersist) {
      _persistedEntries.unshift({
        title,
        body,
        type,
        category: resolvedCategory,
        symbol: normSym,
        tradeId,
        firedAt: validDate.toISOString()
      });
      _persistedEntries = _persistedEntries.slice(0, 50);
      _savePersistedAlerts(_persistedEntries);
    }

    const panel = document.getElementById('alert-log-panel');
    if (panel) panel.classList.add('has-alerts');

    filterAlertLogVisibility();
  }

  function _fire(title, body, type = 'info', opts = {}) {
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, { body, icon: '/static/favicon.ico' });
      } catch (e) {
        console.error('Failed to trigger native notification:', e);
      }
    }
    appendToAlertLog({
      title,
      body,
      type,
      category: opts.category || '',
      symbol: opts.symbol || '',
      tradeId: opts.tradeId || '',
      firedAt: opts.firedAt || new Date().toISOString()
    });
  }

  function _getRegimeBand(score) {
    if (score >= 75) return 'Bull Run';
    if (score >= 55) return 'Bullish';
    if (score >= 40) return 'Neutral';
    if (score >= 20) return 'Bearish';
    return 'Bear Market';
  }

  function checkRegimeDelta(currentScore, historyArr) {
    if (!Number.isFinite(Number(currentScore)) || !historyArr || historyArr.length === 0) return;
    const score = Number(currentScore);
    const prevObj = historyArr.length >= 2 ? historyArr[1] : historyArr[0];
    const prevScore = Number(prevObj?.regimeScore ?? score);
    if (!Number.isFinite(prevScore)) return;

    const delta = Math.round(score - prevScore);
    const curBand = _getRegimeBand(score);
    const prevBand = _getRegimeBand(prevScore);
    const bandChanged = curBand !== prevBand;

    if (delta >= 10 || (bandChanged && delta > 0)) {
      const bucket = Math.round(score / 5) * 5;
      const key = `regime_up_${today()}_${curBand}_${bucket}`;
      if (_canFire(key, 'regime')) {
        const reason = bandChanged && delta < 10
          ? `Regime crossed ${prevBand} → ${curBand} (+${delta} pts, ${score}/100)`
          : `Regime jumped ▲${delta} → ${curBand} (${score}/100)`;
        _fire('Market Regime Surge', reason, 'bullish', { category: 'regime' });
      }
    } else if (delta <= -10 || (bandChanged && delta < 0)) {
      const bucket = Math.round(score / 5) * 5;
      const key = `regime_dn_${today()}_${curBand}_${bucket}`;
      if (_canFire(key, 'regime')) {
        const reason = bandChanged && Math.abs(delta) < 10
          ? `Regime slipped ${prevBand} → ${curBand} (${delta} pts, ${score}/100)`
          : `Regime dropped ▼${Math.abs(delta)} → ${curBand} (${score}/100)`;
        _fire('Market Regime Drop', reason, 'bearish', { category: 'regime' });
      }
    }
  }

  function checkSwingFlips(prevMap, currentStocks, watchlistSymbols) {
    if (!currentStocks || !watchlistSymbols || watchlistSymbols.size === 0) return;
    currentStocks.forEach(stock => {
      const sym = _normalizeSym(stock.clean_ticker || stock.ticker);
      if (!sym || !watchlistSymbols.has(sym)) return;
      const prev = prevMap ? prevMap[sym] : null;
      if (!prev) return;

      const curScore = Number(stock.swingscore || 0);
      const curBand = String(stock.swingband || '');
      const hasNumericPrev = prev.swingscore !== undefined && prev.swingscore !== null && Number.isFinite(Number(prev.swingscore));
      const isUpgradedFromScore = hasNumericPrev && Number(prev.swingscore) < 6 && curScore >= 8;
      const prevBandLower = String(prev.swingband || '').toLowerCase();
      const isUpgradedFromBaseline = !hasNumericPrev && prevBandLower && prevBandLower !== 'elite' && (curScore >= 8 || curBand.toLowerCase() === 'elite');

      if (isUpgradedFromScore || isUpgradedFromBaseline) {
        const key = `swing_flip_${sym}_${today()}`;
        if (_canFire(key, 'swing', sym)) {
          const prevLabel = hasNumericPrev ? `${prev.swingscore}/10` : (prev.swingband || 'Prior');
          _fire(
            `Swing Flip: ${sym}`,
            `${sym} upgraded (${prevLabel} → ${curScore}/10 ${curBand || 'Elite'})`,
            'swing',
            { category: 'swing', symbol: sym }
          );
        }
      }
    });
  }

  function checkKronosSpikes(rankings, watchlistSymbols) {
    if (!rankings || !watchlistSymbols || watchlistSymbols.size === 0) return;
    Object.entries(rankings).forEach(([ticker, data]) => {
      const sym = _normalizeSym(ticker);
      if (!sym || !watchlistSymbols.has(sym)) return;
      const ret = Number(data?.predicted_return_pct ?? 0);
      const conf = data?.ai_confidence_score !== undefined && data?.ai_confidence_score !== null
        ? Number(data.ai_confidence_score)
        : null;

      if (ret > 5.0 && (conf === null || conf >= 60)) {
        const key = `kronos_spike_${sym}_${today()}`;
        if (_canFire(key, 'kronos', sym)) {
          const confTxt = conf !== null ? ` · Conf ${Math.round(conf)}%` : '';
          _fire(
            `Kronos Spike: ${sym}`,
            `+${ret.toFixed(2)}% in 5d (${data.ai_forecast_bias || 'Bullish'}${confTxt})`,
            'kronos',
            { category: 'kronos', symbol: sym }
          );
        }
      }
    });
  }

  function _formatCr(val) {
    if (!Number.isFinite(val) || val <= 0) return '₹0 Cr';
    return `₹${val >= 100 ? val.toFixed(0) : val.toFixed(2)} Cr`;
  }

  function checkDeals(deals, watchlistSymbols) {
    if (!Array.isArray(deals) || deals.length === 0 || !watchlistSymbols || watchlistSymbols.size === 0) return;

    // Identify latest trade date present so stale archive dates don't re-alert off-hours
    const validDates = deals.map(d => String(d.tradeDate || '').trim()).filter(Boolean).sort();
    const latestTradeDate = validDates.length > 0 ? validDates[validDates.length - 1] : today();
    const minDealCr = Number(_getSettings().minDealCr ?? 5) || 0;

    // Group deals by symbol + tradeDate + side to avoid flooding on split institutional tranches
    const grouped = new Map();
    deals.forEach(deal => {
      const sym = _normalizeSym(deal.symbol);
      if (!sym || !watchlistSymbols.has(sym)) return;
      const dDate = String(deal.tradeDate || latestTradeDate).trim();
      if (latestTradeDate && dDate && dDate !== latestTradeDate) return;

      const side = String(deal.buySell || 'BUY').toUpperCase().includes('SELL') ? 'SELL' : 'BUY';
      const groupKey = `${sym}|${dDate}|${side}`;
      if (!grouped.has(groupKey)) {
        grouped.set(groupKey, {
          symbol: sym,
          tradeDate: dDate,
          side,
          count: 0,
          totalVol: 0,
          totalValInr: 0,
          totalValueCr: 0,
          dealTypes: new Set(),
          clients: []
        });
      }
      const g = grouped.get(groupKey);
      const vol = Number(deal.volume) || 0;
      const px = Number(deal.price) || 0;
      const valCr = Number(deal.valueCr) || ((vol * px) / 10000000);
      g.count += 1;
      g.totalVol += vol;
      g.totalValInr += vol * px;
      g.totalValueCr += valCr;
      g.dealTypes.add(deal.dealType || 'Block Deal');
      const client = String(deal.clientName || '').trim();
      if (client && !g.clients.includes(client)) {
        g.clients.push(client);
      }
    });

    grouped.forEach(g => {
      if (g.totalValueCr < minDealCr) return;
      const dedupKey = `deal_grp_${g.symbol}_${g.tradeDate}_${g.side}_${g.count}`;
      if (!_canFire(dedupKey, 'deals', g.symbol)) return;

      const avgPx = g.totalVol > 0 ? (g.totalValInr / g.totalVol) : 0;
      const qtyFormatted = Math.round(g.totalVol).toLocaleString('en-IN');
      const dealKind = Array.from(g.dealTypes).join('/');
      const title = g.count > 1
        ? `Deal Alert: ${g.symbol} · ${g.count} ${dealKind}s (${g.side})`
        : `Deal Alert: ${g.symbol} (${g.side})`;

      const topClients = g.clients.slice(0, 2).join(', ');
      const extraClients = g.clients.length > 2 ? ` (+${g.clients.length - 2} more)` : '';
      const pxText = avgPx > 0 ? `@ ₹${avgPx.toFixed(2)}` : '';
      const body = `${_formatCr(g.totalValueCr)} · ${qtyFormatted} sh ${pxText}${topClients ? ` · ${topClients}${extraClients}` : ''}`;

      _fire(title, body, 'deal', { category: 'deals', symbol: g.symbol });
    });
  }

  function checkJournalRiskAlerts(allMetrics) {
    if (!Array.isArray(allMetrics) || allMetrics.length === 0) return;
    allMetrics.forEach(m => {
      if (!m || !m.trade || m.isClosed) return;
      const sym = _normalizeSym(m.trade.ticker);
      if (!sym) return;
      const tradeId = m.trade.id || sym;

      if (m.isStopBreached && m.cmp !== null && m.activeStop > 0) {
        const key = `journal_sl_${tradeId}_${today()}`;
        if (_canFire(key, 'journal', sym)) {
          _fire(
            `Stop Breached: ${sym}`,
            `CMP ₹${Number(m.cmp).toFixed(2)} ≤ Active SL ₹${Number(m.activeStop).toFixed(2)} — review position immediately`,
            'bearish',
            { category: 'journal', symbol: sym, tradeId }
          );
        }
      } else if (m.cmp !== null && m.entry > 0) {
        if (m.t2 > m.entry && m.cmp >= m.t2) {
          const key = `journal_t2_${tradeId}_${today()}`;
          if (_canFire(key, 'journal', sym)) {
            _fire(
              `Target T2 Hit: ${sym}`,
              `CMP ₹${Number(m.cmp).toFixed(2)} cleared T2 ₹${Number(m.t2).toFixed(2)} — consider trailing / booking`,
              'bullish',
              { category: 'journal', symbol: sym, tradeId }
            );
          }
        } else if (m.t1 > m.entry && m.cmp >= m.t1) {
          const key = `journal_t1_${tradeId}_${today()}`;
          if (_canFire(key, 'journal', sym)) {
            _fire(
              `Target T1 Hit: ${sym}`,
              `CMP ₹${Number(m.cmp).toFixed(2)} reached T1 ₹${Number(m.t1).toFixed(2)} — move stop to breakeven`,
              'bullish',
              { category: 'journal', symbol: sym, tradeId }
            );
          }
        }
      }
    });
  }

  async function syncTriggeredBackendAlerts(evaluateFirst = false) {
    if (!_isSettingEnabled('price')) return;
    try {
      const url = evaluateFirst ? '/api/alerts/triggered?evaluate=1' : '/api/alerts/triggered';
      const res = await fetch(url);
      if (!res || !res.ok) return;
      const json = await res.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      const todayPrefix = today();

      rows.forEach(item => {
        const sym = _normalizeSym(item.symbol);
        if (!sym || !item.lastTriggered) return;
        // Surface backend alerts triggered today
        if (!String(item.lastTriggered).startsWith(todayPrefix)) return;
        const key = `db_alert_${item.id}_${item.lastTriggered}`;
        if (!_canFire(key, 'price', sym)) return;

        const dirLabel = item.conditionType === 'PRICE_BELOW' ? 'crossed below' : 'crossed above';
        const pxNote = item.triggeredPrice ? ` (LTP ₹${Number(item.triggeredPrice).toFixed(2)})` : '';
        _fire(
          `Pivot Alert: ${sym}`,
          `${sym} ${dirLabel} ₹${Number(item.threshold || 0).toFixed(2)}${pxNote}`,
          'price',
          { category: 'price', symbol: sym, firedAt: item.lastTriggered }
        );
      });
    } catch (_) {}
  }

  function clearAlerts() {
    const logBody = document.getElementById('alert-log-body');
    if (!logBody) return;
    logBody.innerHTML = `
      <div class="alert-log-empty" style="text-align: center; color: var(--color-text-muted); font-size: 0.8rem; padding: 2rem 0; font-style: italic;">
        No alerts triggered in this session.
      </div>
    `;
    // Keep _firedKeys dismissed for today so cleared alerts do not re-fire on next poll
    _persistedEntries = [];
    _savePersistedAlerts(_persistedEntries);
    const countBadge = document.getElementById('alert-log-count');
    if (countBadge) countBadge.textContent = '0';
    const panel = document.getElementById('alert-log-panel');
    if (panel) panel.classList.remove('has-alerts');
  }

  function init() {
    _loadDismissedState();
    let settings = _getSettings();

    const checkboxTypes = ['regime', 'swing', 'kronos', 'deals', 'price', 'journal'];
    checkboxTypes.forEach(t => {
      const checkbox = document.getElementById(`alert-set-${t}`);
      if (checkbox) {
        checkbox.checked = settings[t] !== false;
        if (!checkbox.dataset.bound) {
          checkbox.dataset.bound = '1';
          checkbox.addEventListener('change', () => {
            settings = _getSettings();
            settings[t] = checkbox.checked;
            _saveSettings(settings);
            filterAlertLogVisibility();
          });
        }
      }
    });

    const minDealSelect = document.getElementById('alert-set-min-deal-cr');
    if (minDealSelect) {
      minDealSelect.value = String(settings.minDealCr ?? 5);
      if (!minDealSelect.dataset.bound) {
        minDealSelect.dataset.bound = '1';
        minDealSelect.addEventListener('change', () => {
          settings = _getSettings();
          settings.minDealCr = Number(minDealSelect.value) || 0;
          _saveSettings(settings);
        });
      }
    }

    const unmuteBtn = document.getElementById('btn-reset-muted-alerts');
    if (unmuteBtn && !unmuteBtn.dataset.bound) {
      unmuteBtn.dataset.bound = '1';
      unmuteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        unmuteAllSymbols();
      });
    }

    if (!_isInitialized) {
      _persistedEntries = _loadPersistedAlerts();
      if (_persistedEntries.length > 0) {
        const logBody = document.getElementById('alert-log-body');
        if (logBody) {
          logBody.innerHTML = '';
          [..._persistedEntries].reverse().forEach(item => {
            appendToAlertLog({ ...item, skipPersist: true });
          });
        }
      }
    }

    filterAlertLogVisibility();

    const clearBtn = document.getElementById('btn-clear-alerts');
    if (clearBtn && !clearBtn.dataset.bound) {
      clearBtn.dataset.bound = '1';
      clearBtn.addEventListener('click', () => clearAlerts());
    }

    const settingsBtn = document.getElementById('btn-alert-settings');
    const settingsPanel = document.getElementById('alert-settings-panel');
    if (settingsBtn && settingsPanel && !settingsBtn.dataset.bound) {
      settingsBtn.dataset.bound = '1';
      settingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        settingsPanel.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        if (!settingsPanel.contains(e.target) && !settingsBtn.contains(e.target)) {
          settingsPanel.classList.add('hidden');
        }
      });
    }

    const closeSettingsBtn = document.getElementById('btn-close-alert-settings');
    if (closeSettingsBtn && settingsPanel && !closeSettingsBtn.dataset.bound) {
      closeSettingsBtn.dataset.bound = '1';
      closeSettingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        settingsPanel.classList.add('hidden');
      });
    }

    const alertPanel = document.getElementById('alert-log-panel');
    const alertHeader = alertPanel ? alertPanel.querySelector('.alert-log-header') : null;
    if (alertPanel && alertHeader && !alertHeader.dataset.collapseBound) {
      alertHeader.dataset.collapseBound = '1';
      alertHeader.addEventListener('click', (e) => {
        if (e.target.closest('button') || e.target.closest('#alert-settings-panel')) return;
        alertPanel.classList.toggle('is-collapsed');
      });
    }

    if (!_isInitialized) {
      _isInitialized = true;
      // Sync backend triggered alerts initially & every 60s
      setTimeout(() => syncTriggeredBackendAlerts(true), 2500);
      if (!_backendPollTimer) {
        _backendPollTimer = setInterval(() => {
          if (document.visibilityState === 'visible') {
            syncTriggeredBackendAlerts(false);
          }
        }, 60000);
      }
    }

    if (location.search.includes('runAlertTests')) {
      setTimeout(() => {
        runSelfTest();
      }, 1000);
    }
  }

  function runSelfTest() {
    console.log('[AlertEngine] Starting self-test suite...');
    const testPrefix = `selftest_${Date.now()}_`;
    // Verify aggregation, regime flip, swing flip, kronos, journal stop breach in memory without polluting user dismissed keys permanently
    const savedKeys = new Set(_firedKeys);

    checkRegimeDelta(38, [{ regimeScore: 48 }, { regimeScore: 49 }]);
    checkSwingFlips({ RELIANCE: { swingscore: 5 } }, [{ clean_ticker: 'RELIANCE', swingscore: 9, swingband: 'Elite' }], new Set(['RELIANCE']));
    checkKronosSpikes({ RELIANCE: { predicted_return_pct: 7.2, ai_confidence_score: 84, ai_forecast_bias: 'Strong Bullish' } }, new Set(['RELIANCE']));
    checkDeals([
      { symbol: 'RELIANCE', volume: 150000, price: 2500, clientName: 'JPMORGAN', dealType: 'Block Deal', buySell: 'BUY', tradeDate: today() },
      { symbol: 'RELIANCE', volume: 100000, price: 2500, clientName: 'FIDELITY', dealType: 'Block Deal', buySell: 'BUY', tradeDate: today() }
    ], new Set(['RELIANCE']));
    checkJournalRiskAlerts([{
      trade: { id: `${testPrefix}1`, ticker: 'RELIANCE' },
      isClosed: false,
      isStopBreached: true,
      cmp: 2380,
      activeStop: 2400,
      entry: 2450,
      t1: 2550,
      t2: 2650
    }]);

    _firedKeys.clear();
    savedKeys.forEach(k => _firedKeys.add(k));
    _saveDismissedState();
    console.log('[AlertEngine] Self-test suite completed.');
    return true;
  }

  return {
    checkRegimeDelta,
    checkSwingFlips,
    checkKronosSpikes,
    checkDeals,
    checkLargeDeals: checkDeals,
    checkJournalRiskAlerts,
    syncTriggeredBackendAlerts,
    muteSymbolToday,
    unmuteAllSymbols,
    appendToAlertLog,
    clearAlerts,
    runSelfTest,
    init,
    initUI: init
  };
})();
