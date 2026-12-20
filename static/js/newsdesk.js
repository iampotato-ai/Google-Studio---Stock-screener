/* ============================================================================
   NEWSDESK CATALYST & MARKET INTELLIGENCE TERMINAL (static/js/newsdesk.js)
   Unified NSE-first terminal wire + docked Story Reader & Stock Inspector
   ============================================================================ */
(function () {
  'use strict';

  const state = {
    initialized: false,
    loading: false,
    loadSeq: 0,
    scope: 'india',            // 'india' | 'all' | 'global'
    lens: 'all',               // 'all' | 'watchlist' | 'ep' | 'bullsnort' | 'screener' | 'high_impact'
    category: 'ALL',
    catalyst: 'ALL',
    sentiment: 'ALL',
    sourceId: '',
    company: '',
    search: '',
    cluster: true,
    density: 'compact',        // 'compact' | 'detailed'
    showPulse: true,
    page: 1,
    limit: 30,
    total: 0,
    totalPages: 1,
    meta: {},
    items: [],
    brief: null,
    sources: [],
    selectedArticleId: null,
    selectedArticleObj: null,
    activeRightTab: 'brief',   // 'brief' | 'stock' | 'radar'
    readerMode: 'summary',     // 'summary' | 'clean'
    inspectedTicker: null,
    inspectorData: null,
    expandedClusters: new Set(),
    summaryCache: new Map(),
    inspectorCache: new Map(),
    sourceNames: {}
  };

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    if (!url) return '#';
    try {
      const parsed = new URL(String(url));
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch (_) {}
    return '#';
  }

  function formatTimeAgo(pubDate) {
    if (!pubDate) return '';
    try {
      const d = new Date(pubDate);
      const diffMs = Date.now() - d.getTime();
      const diffMin = Math.floor(diffMs / 60000);
      if (diffMin < 1) return 'Just now';
      if (diffMin < 60) return `${diffMin}m ago`;
      const diffHr = Math.floor(diffMin / 60);
      if (diffHr < 24) return `${diffHr}h ago`;
      const diffDays = Math.floor(diffHr / 24);
      if (diffDays < 7) return `${diffDays}d ago`;
      return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
    } catch (_) {
      return '';
    }
  }

  function formatPct(val) {
    if (val === null || val === undefined || isNaN(Number(val))) return '--';
    const n = Number(val);
    return `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
  }

  function formatPrice(val) {
    if (val === null || val === undefined || isNaN(Number(val)) || Number(val) <= 0) return '--';
    return `₹${Number(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }

  function sentimentClass(s) {
    if (s === 'Bullish') return 'nd-meta-sent-bull';
    if (s === 'Bearish') return 'nd-meta-sent-bear';
    return 'nd-meta-sent-neut';
  }

  function impactClass(tier) {
    if (tier === 'High') return 'nd-meta-impact-high';
    if (tier === 'Medium') return 'nd-meta-impact-med';
    return 'nd-meta-impact-low';
  }

  function isNewsdeskVisible() {
    const view = document.getElementById('view-newsdesk');
    return Boolean(view && view.classList.contains('active'));
  }

  function refreshIcons() {
    if (typeof lucide !== 'undefined' && typeof lucide.createIcons === 'function') {
      lucide.createIcons();
    }
  }

  /* ------------------------------------------------------------------------
     INITIALIZATION & EVENT BINDING
     ------------------------------------------------------------------------ */
  function bindEventsOnce() {
    if (state.initialized) return;
    state.initialized = true;

    // Scope segmented switch
    document.getElementById('nd-scope-switch')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.nd-seg-btn');
      if (!btn || !btn.dataset.scope) return;
      state.scope = btn.dataset.scope;
      state.page = 1;
      syncToolbarUI();
      loadTerminal();
    });

    // Strategy lens tabs
    document.getElementById('nd-lens-bar')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.nd-lens-btn');
      if (!btn || !btn.dataset.lens) return;
      state.lens = btn.dataset.lens;
      state.page = 1;
      syncToolbarUI();
      loadTerminal();
    });

    // KPI Card shortcuts
    document.getElementById('nd-kpi-card-high')?.addEventListener('click', () => {
      state.lens = state.lens === 'high_impact' ? 'all' : 'high_impact';
      state.page = 1;
      syncToolbarUI();
      loadTerminal();
    });

    document.getElementById('nd-kpi-card-signals')?.addEventListener('click', () => {
      state.lens = state.lens === 'watchlist' ? 'all' : 'watchlist';
      state.page = 1;
      syncToolbarUI();
      loadTerminal();
    });

    document.getElementById('nd-kpi-card-buzz')?.addEventListener('click', () => {
      const topSym = state.brief?.kpis?.topTicker;
      if (topSym) openStockInspector(topSym);
    });

    // Search input (debounced)
    let searchTimer = null;
    document.getElementById('nd-search-input')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = (e.target.value || '').trim();
        state.page = 1;
        renderActiveFilters();
        loadTerminal();
      }, 260);
    });

    // Refresh button
    document.getElementById('btn-nd-refresh')?.addEventListener('click', () => {
      refreshFeed();
    });

    // Cluster toggle
    document.getElementById('btn-nd-cluster')?.addEventListener('click', () => {
      state.cluster = !state.cluster;
      state.page = 1;
      syncToolbarUI();
      loadTerminal();
    });

    // Density toggle
    document.getElementById('btn-nd-density')?.addEventListener('click', () => {
      state.density = state.density === 'compact' ? 'detailed' : 'compact';
      syncToolbarUI();
      renderWireList();
    });

    // Pulse strip toggle
    document.getElementById('btn-nd-toggle-pulse')?.addEventListener('click', () => {
      state.showPulse = !state.showPulse;
      syncToolbarUI();
    });

    // Open full brief tab shortcut
    document.getElementById('btn-nd-open-full-brief')?.addEventListener('click', () => {
      setRightTab('radar');
    });

    // Dropdown filters
    document.getElementById('nd-category-select')?.addEventListener('change', (e) => {
      state.category = e.target.value || 'ALL';
      state.page = 1;
      renderActiveFilters();
      loadTerminal();
    });

    document.getElementById('nd-catalyst-select')?.addEventListener('change', (e) => {
      state.catalyst = e.target.value || 'ALL';
      state.page = 1;
      renderActiveFilters();
      loadTerminal();
    });

    document.getElementById('nd-sentiment-select')?.addEventListener('change', (e) => {
      state.sentiment = e.target.value || 'ALL';
      state.page = 1;
      renderActiveFilters();
      loadTerminal();
    });

    document.getElementById('nd-source-select')?.addEventListener('change', (e) => {
      state.sourceId = e.target.value || '';
      state.page = 1;
      renderActiveFilters();
      loadTerminal();
    });

    // NSE Ticker quick filter
    const applyCompanyFilter = () => {
      const input = document.getElementById('nd-company-input');
      const val = (input?.value || '').trim().toUpperCase().replace(/^NSE:/i, '').replace(/\.NS$/i, '');
      state.company = val;
      if (input) input.value = val;
      state.page = 1;
      renderActiveFilters();
      loadTerminal();
    };
    document.getElementById('btn-nd-company-apply')?.addEventListener('click', applyCompanyFilter);
    document.getElementById('nd-company-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') applyCompanyFilter();
    });

    // Right inspector tab switching
    document.querySelectorAll('.nd-insp-tab').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        setRightTab(tabBtn.dataset.tab || 'brief');
      });
    });

    // Delegated clicks inside Wire List
    document.getElementById('nd-wire-list')?.addEventListener('click', (e) => {
      const tickerBtn = e.target.closest('[data-inspect-ticker]');
      if (tickerBtn) {
        e.stopPropagation();
        openStockInspector(tickerBtn.dataset.inspectTicker);
        return;
      }

      const clusterBtn = e.target.closest('[data-toggle-cluster]');
      if (clusterBtn) {
        e.stopPropagation();
        const cid = clusterBtn.dataset.toggleCluster;
        if (state.expandedClusters.has(cid)) state.expandedClusters.delete(cid);
        else state.expandedClusters.add(cid);
        renderWireList();
        return;
      }

      if (e.target.closest('a')) return;

      const row = e.target.closest('.nd-wire-row');
      if (row && row.dataset.articleId) {
        const found = state.items.find((a) => a.id === row.dataset.articleId);
        if (found) selectArticle(found, true);
      }
    });

    // Delegated clicks inside Top Catalysts strip
    document.getElementById('nd-top-catalysts-list')?.addEventListener('click', (e) => {
      const row = e.target.closest('[data-jump-article]');
      if (!row) return;
      jumpToArticleById(row.dataset.jumpArticle);
    });

    // Delegated clicks inside Trending Tickers strip
    document.getElementById('nd-trending-strip')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-inspect-ticker]');
      if (!btn) return;
      openStockInspector(btn.dataset.inspectTicker);
    });

    // Keyboard navigation (J / K / ArrowDown / ArrowUp / Enter / /)
    document.addEventListener('keydown', (e) => {
      if (!isNewsdeskVisible()) return;
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        if (e.key === 'Escape') document.activeElement.blur();
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        document.getElementById('nd-search-input')?.focus();
        return;
      }

      if (!state.items.length) return;
      const idx = state.items.findIndex((a) => a.id === state.selectedArticleId);

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = idx < 0 ? 0 : Math.min(state.items.length - 1, idx + 1);
        selectArticle(state.items[nextIdx], true);
        scrollRowIntoView(state.items[nextIdx].id);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = idx <= 0 ? 0 : idx - 1;
        selectArticle(state.items[prevIdx], true);
        scrollRowIntoView(state.items[prevIdx].id);
      } else if (e.key === 'Enter' && state.selectedArticleObj) {
        e.preventDefault();
        state.readerMode = state.readerMode === 'clean' ? 'summary' : 'clean';
        setRightTab('brief');
        renderStoryBriefPane();
      }
    });
  }

  function scrollRowIntoView(articleId) {
    const el = document.querySelector(`.nd-wire-row[data-article-id="${CSS.escape(articleId)}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function syncToolbarUI() {
    document.querySelectorAll('#nd-scope-switch .nd-seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.scope === state.scope);
    });

    document.querySelectorAll('#nd-lens-bar .nd-lens-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lens === state.lens);
    });

    const clusterBtn = document.getElementById('btn-nd-cluster');
    if (clusterBtn) clusterBtn.classList.toggle('active', state.cluster);

    const densityBtn = document.getElementById('btn-nd-density');
    const densityLabel = document.getElementById('nd-density-label');
    if (densityBtn) densityBtn.classList.toggle('active', state.density === 'detailed');
    if (densityLabel) densityLabel.textContent = state.density === 'compact' ? 'Compact' : 'Detailed';

    const pulseBtn = document.getElementById('btn-nd-toggle-pulse');
    const pulseStrip = document.getElementById('nd-pulse-strip');
    if (pulseBtn) pulseBtn.classList.toggle('active', state.showPulse);
    if (pulseStrip) pulseStrip.classList.toggle('hidden', !state.showPulse);

    const catSel = document.getElementById('nd-category-select');
    if (catSel) catSel.value = state.category;
    const cataSel = document.getElementById('nd-catalyst-select');
    if (cataSel) cataSel.value = state.catalyst;
    const sentSel = document.getElementById('nd-sentiment-select');
    if (sentSel) sentSel.value = state.sentiment;
    const srcSel = document.getElementById('nd-source-select');
    if (srcSel) srcSel.value = state.sourceId;
    const compInput = document.getElementById('nd-company-input');
    if (compInput) compInput.value = state.company;
    const searchInput = document.getElementById('nd-search-input');
    if (searchInput && document.activeElement !== searchInput) searchInput.value = state.search;
  }

  function setRightTab(tab) {
    state.activeRightTab = tab;
    document.querySelectorAll('.nd-insp-tab').forEach((btn) => {
      const isAct = btn.dataset.tab === tab;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });
    ['brief', 'stock', 'radar'].forEach((t) => {
      const panel = document.getElementById(`nd-panel-${t}`);
      if (panel) panel.classList.toggle('active', t === tab);
    });
  }

  /* ------------------------------------------------------------------------
     DATA FETCHING
     ------------------------------------------------------------------------ */
  function renderWireSkeleton() {
    const list = document.getElementById('nd-wire-list');
    if (!list) return;
    list.innerHTML = Array.from({ length: 8 })
      .map(
        () => `
        <div class="nd-skeleton-row">
          <div class="nd-skeleton-line" style="width: 48%;"></div>
          <div class="nd-skeleton-line" style="width: 92%; height: 15px;"></div>
          <div class="nd-skeleton-line" style="width: 34%;"></div>
        </div>`
      )
      .join('');
  }

  async function loadTerminal(forceRefresh = false) {
    const seq = ++state.loadSeq;
    state.loading = true;
    renderWireSkeleton();

    const params = new URLSearchParams();
    params.set('scope', state.scope);
    params.set('lens', state.lens);
    params.set('cluster', state.cluster ? '1' : '0');
    params.set('page', String(state.page));
    params.set('limit', String(state.limit));
    if (state.category && state.category !== 'ALL') params.set('category', state.category);
    if (state.catalyst && state.catalyst !== 'ALL') params.set('catalyst', state.catalyst);
    if (state.sentiment && state.sentiment !== 'ALL') params.set('sentiment', state.sentiment);
    if (state.sourceId) params.set('source', state.sourceId);
    if (state.company) params.set('company', state.company);
    if (state.search) params.set('search', state.search);
    if (forceRefresh) params.set('refresh', '1');

    try {
      const res = await fetch(`/api/news/terminal?${params.toString()}`);
      const data = await res.json();
      if (seq !== state.loadSeq) return;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load Newsdesk terminal');
      }

      state.total = data.total || 0;
      state.page = data.page || 1;
      state.totalPages = data.totalPages || 1;
      state.meta = data.meta || {};
      state.items = Array.isArray(data.items) ? data.items : [];
      state.brief = data.brief || null;
      state.sources = Array.isArray(data.sources) ? data.sources : [];

      populateSourcesDropdown();
      renderKpiStrip();
      renderLensCounts();
      renderPulseStrip();
      renderActiveFilters();
      renderWireList();
      renderPagination();
      renderRadarTab();

      // Auto-select top story on initial load or if current selection is absent
      if (state.items.length > 0) {
        const stillExists = state.items.find((a) => a.id === state.selectedArticleId);
        if (stillExists) {
          state.selectedArticleObj = stillExists;
        } else if (!state.selectedArticleObj) {
          selectArticle(state.items[0], false);
        }
      }
    } catch (err) {
      if (seq !== state.loadSeq) return;
      console.warn('[Newsdesk Terminal] Load error:', err);
      const list = document.getElementById('nd-wire-list');
      if (list) {
        list.innerHTML = `
          <div class="nd-empty-state">
            <div class="nd-empty-title">Unable to reach Newsdesk feed</div>
            <p class="nd-empty-copy">${escHtml(err.message || 'Please retry syncing feeds.')}</p>
            <button type="button" class="nd-btn-ghost" id="btn-nd-retry">Retry</button>
          </div>`;
        document.getElementById('btn-nd-retry')?.addEventListener('click', () => loadTerminal(false));
      }
    } finally {
      if (seq === state.loadSeq) {
        state.loading = false;
        refreshIcons();
      }
    }
  }

  async function refreshFeed() {
    const btn = document.getElementById('btn-nd-refresh');
    if (btn) btn.disabled = true;
    try {
      await loadTerminal(true);
      if (typeof showToast === 'function') {
        showToast('Newsdesk feeds synced and catalysts updated', 'success');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ------------------------------------------------------------------------
     RENDER: KPI STRIP, LENSES, SOURCES, ACTIVE FILTERS, PULSE STRIP
     ------------------------------------------------------------------------ */
  function populateSourcesDropdown() {
    const sel = document.getElementById('nd-source-select');
    if (!sel) return;
    const prev = state.sourceId;
    state.sourceNames = {};
    const opts = [`<option value="">All Publications (${state.sources.length})</option>`];
    state.sources.forEach((s) => {
      state.sourceNames[s.id] = s.name;
      opts.push(`<option value="${escHtml(s.id)}">${escHtml(s.name)} (${s.count})</option>`);
    });
    sel.innerHTML = opts.join('');
    sel.value = prev;
  }

  function renderKpiStrip() {
    const k = state.brief?.kpis;
    if (!k) return;

    const totalEl = document.getElementById('nd-kpi-total');
    const totalSub = document.getElementById('nd-kpi-total-sub');
    const highEl = document.getElementById('nd-kpi-high');
    const highSub = document.getElementById('nd-kpi-high-sub');
    const sigEl = document.getElementById('nd-kpi-signals');
    const sigSub = document.getElementById('nd-kpi-signals-sub');
    const sentEl = document.getElementById('nd-kpi-sentiment');
    const bullBar = document.getElementById('nd-kpi-bull-bar');
    const bearBar = document.getElementById('nd-kpi-bear-bar');
    const buzzEl = document.getElementById('nd-kpi-top-ticker');
    const buzzSub = document.getElementById('nd-kpi-top-sector');

    if (totalEl) totalEl.textContent = String(state.meta.totalClusteredInScope ?? k.totalIndia);
    if (totalSub) {
      const collapsed = state.meta.duplicatesCollapsed || 0;
      const otherScopeLabel = state.scope === 'global'
        ? `${k.totalIndia} India`
        : `${k.totalGlobal} Global`;
      totalSub.textContent = collapsed > 0
        ? `${collapsed} duplicates clustered · ${otherScopeLabel}`
        : `${k.totalIndia} India · ${k.totalGlobal} Global`;
    }

    if (highEl) highEl.textContent = String(k.highImpactCount);
    if (highSub) highSub.textContent = `Impact score 72+ in active scope`;

    const signalTotal = k.uniqueSignalHits ?? (k.watchlistHits + k.epHits + k.bullSnortHits);
    if (sigEl) sigEl.textContent = String(signalTotal);
    if (sigSub) sigSub.textContent = `WL ${k.watchlistHits} · EP ${k.epHits} · BS ${k.bullSnortHits}`;

    if (sentEl) {
      sentEl.innerHTML = `<span class="nd-text-green">${k.bullishPct}% Bull</span> <span class="nd-text-muted">/</span> <span class="nd-text-red">${k.bearishPct}% Bear</span>`;
    }
    if (bullBar) bullBar.style.width = `${k.bullishPct}%`;
    if (bearBar) bearBar.style.width = `${k.bearishPct}%`;

    if (buzzEl) buzzEl.textContent = k.topTicker || 'N/A';
    if (buzzSub) {
      buzzSub.textContent = k.topTicker
        ? `${k.topTickerMentions} mentions · Top sector: ${k.topSector || 'Broad Market'}`
        : 'No ticker mentions in window';
    }
  }

  function renderLensCounts() {
    const counts = state.brief?.lensCounts || {};
    ['all', 'watchlist', 'ep', 'bullsnort', 'screener', 'high_impact'].forEach((lens) => {
      const el = document.getElementById(`nd-lens-cnt-${lens}`);
      if (el) el.textContent = String(counts[lens] ?? 0);
    });
  }

  function renderActiveFilters() {
    const container = document.getElementById('nd-active-filters');
    if (!container) return;
    const chips = [];

    if (state.category !== 'ALL') {
      chips.push(`<span class="nd-active-chip">Sector: ${escHtml(state.category)} <button type="button" data-clear="category">&times;</button></span>`);
    }
    if (state.catalyst !== 'ALL') {
      chips.push(`<span class="nd-active-chip">Catalyst: ${escHtml(state.catalyst)} <button type="button" data-clear="catalyst">&times;</button></span>`);
    }
    if (state.sentiment !== 'ALL') {
      chips.push(`<span class="nd-active-chip">Sentiment: ${escHtml(state.sentiment)} <button type="button" data-clear="sentiment">&times;</button></span>`);
    }
    if (state.sourceId) {
      const lbl = state.sourceNames[state.sourceId] || state.sourceId;
      chips.push(`<span class="nd-active-chip">Source: ${escHtml(lbl)} <button type="button" data-clear="sourceId">&times;</button></span>`);
    }
    if (state.company) {
      chips.push(`<span class="nd-active-chip nd-mono">Ticker: ${escHtml(state.company)} <button type="button" data-clear="company">&times;</button></span>`);
    }
    if (state.search) {
      chips.push(`<span class="nd-active-chip">Query: "${escHtml(state.search)}" <button type="button" data-clear="search">&times;</button></span>`);
    }
    if (chips.length > 1) {
      chips.push(`<button type="button" class="nd-btn-ghost" data-clear="all" style="padding:3px 8px;font-size:0.72rem;">Reset All</button>`);
    }

    container.innerHTML = chips.join('');
    container.querySelectorAll('[data-clear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.clear;
        if (key === 'all') {
          clearAllFilters();
          return;
        }
        if (key === 'category') state.category = 'ALL';
        if (key === 'catalyst') state.catalyst = 'ALL';
        if (key === 'sentiment') state.sentiment = 'ALL';
        if (key === 'sourceId') state.sourceId = '';
        if (key === 'company') state.company = '';
        if (key === 'search') state.search = '';
        state.page = 1;
        syncToolbarUI();
        renderActiveFilters();
        loadTerminal();
      });
    });
  }

  function renderPulseStrip() {
    const topList = document.getElementById('nd-top-catalysts-list');
    const trendStrip = document.getElementById('nd-trending-strip');
    const brief = state.brief;
    if (!brief) return;

    if (topList) {
      if (!brief.topCatalysts || brief.topCatalysts.length === 0) {
        topList.innerHTML = `<div class="nd-pane-meta">No high-impact catalysts detected in this scope.</div>`;
      } else {
        topList.innerHTML = brief.topCatalysts
          .map((c) => {
            const sentCls = sentimentClass(c.sentiment);
            const clusterTxt = c.clusterCount > 1 ? ` · +${c.clusterCount - 1} src` : '';
            return `
              <button type="button" class="nd-catalyst-brief-row" data-jump-article="${escHtml(c.id)}">
                <span class="nd-catalyst-brief-title">${escHtml(c.title)}</span>
                <span class="nd-catalyst-brief-meta nd-mono">
                  <span class="nd-meta-catalyst">${escHtml(c.catalystType)}</span> ·
                  <span class="${sentCls}">${escHtml(c.sentiment)}</span> ·
                  <span class="nd-meta-impact-high">IMP ${c.impactScore}</span>${escHtml(clusterTxt)}
                </span>
              </button>`;
          })
          .join('');
      }
    }

    if (trendStrip) {
      const tickers = (brief.trendingTickers || []).slice(0, 10);
      if (!tickers.length) {
        trendStrip.innerHTML = `<div class="nd-pane-meta">No trending NSE symbols detected in recent dispatches.</div>`;
      } else {
        trendStrip.innerHTML = tickers
          .map((t) => {
            const flags = [];
            if (t.isWatchlist) flags.push('<span class="nd-sig-tag nd-sig-wl">WL</span>');
            if (t.isEp) flags.push('<span class="nd-sig-tag nd-sig-ep">EP</span>');
            if (t.isBullSnort) flags.push('<span class="nd-sig-tag nd-sig-bs">BS</span>');
            const sentCls = sentimentClass(t.dominantSentiment);
            const cnt = t.mentions24h > 0 ? `${t.mentions24h} / 24h` : `${t.mentions7d} / 7d`;
            return `
              <button type="button" class="nd-buzz-btn" data-inspect-ticker="${escHtml(t.symbol)}" title="${escHtml(t.topCatalyst)} · ${escHtml(t.dominantSentiment)}">
                <span class="nd-buzz-sym nd-mono">${escHtml(t.symbol)}</span>
                <span class="nd-buzz-cnt nd-mono">${escHtml(cnt)}</span>
                <span class="${sentCls}" style="font-size:0.68rem;">${t.dominantSentiment === 'Bullish' ? 'Bull' : t.dominantSentiment === 'Bearish' ? 'Bear' : 'Flat'}</span>
                ${flags.join('')}
              </button>`;
          })
          .join('');
      }
    }
  }

  /* ------------------------------------------------------------------------
     RENDER: LEFT WIRE LIST & PAGINATION
     ------------------------------------------------------------------------ */
  function renderWireList() {
    const list = document.getElementById('nd-wire-list');
    const statusEl = document.getElementById('nd-wire-status');
    if (!list) return;

    list.classList.toggle('is-compact', state.density === 'compact');

    if (statusEl) {
      const scopeLabel = state.scope === 'india' ? 'NSE & India' : state.scope === 'global' ? 'Global Macro' : 'All Feeds';
      statusEl.textContent = `${state.total} dispatches · ${scopeLabel}${state.cluster ? ' · Clustered' : ''}`;
    }

    if (!state.items.length) {
      list.innerHTML = `
        <div class="nd-empty-state">
          <div class="nd-empty-title">No matching dispatches</div>
          <p class="nd-empty-copy">No stories match the active strategy lens and filters. Try broadening your scope or resetting filters.</p>
          <button type="button" class="nd-btn-ghost" id="btn-nd-empty-reset">Reset Filters</button>
        </div>`;
      document.getElementById('btn-nd-empty-reset')?.addEventListener('click', clearAllFilters);
      return;
    }

    list.innerHTML = state.items
      .map((item) => {
        const isSel = item.id === state.selectedArticleId;
        const timeAgo = formatTimeAgo(item.pubDate);
        const srcName = item.source?.name || 'Feed';
        const sentCls = sentimentClass(item.sentiment);
        const impCls = impactClass(item.impactTier);
        const signals = Array.isArray(item.tickerSignals) ? item.tickerSignals : [];
        const hasFooter = signals.length > 0 || (item.clusterCount && item.clusterCount > 1);
        const isExpanded = state.expandedClusters.has(item.id);

        const tickersHtml = signals
          .slice(0, 5)
          .map((ts) => {
            const tags = [];
            if (ts.isWatchlist) tags.push('<span class="nd-sig-tag nd-sig-wl">WL</span>');
            if (ts.isEp) tags.push('<span class="nd-sig-tag nd-sig-ep">EP</span>');
            if (ts.isBullSnort) tags.push('<span class="nd-sig-tag nd-sig-bs">BS</span>');
            return `
              <button type="button" class="nd-ticker-btn nd-mono" data-inspect-ticker="${escHtml(ts.symbol)}" title="Inspect ${escHtml(ts.symbol)} live stats &amp; setup">
                <span>${escHtml(ts.symbol)}</span>
                ${tags.join('')}
              </button>`;
          })
          .join('');

        const clusterBtnHtml =
          item.clusterCount > 1
            ? `<button type="button" class="nd-cluster-btn nd-mono" data-toggle-cluster="${escHtml(item.id)}">${isExpanded ? 'Hide' : `+${item.clusterCount - 1} sources`}</button>`
            : '';

        const clusterDrawerHtml =
          isExpanded && Array.isArray(item.relatedArticles) && item.relatedArticles.length > 0
            ? `<div class="nd-cluster-drawer">
                ${item.relatedArticles
                  .map(
                    (rel) => `
                    <div class="nd-cluster-item">
                      <a href="${escHtml(safeUrl(rel.link))}" target="_blank" rel="noopener noreferrer">${escHtml(rel.title)}</a>
                      <span class="nd-pane-meta nd-mono">${escHtml(rel.sourceName)} · ${escHtml(formatTimeAgo(rel.pubDate))}</span>
                    </div>`
                  )
                  .join('')}
               </div>`
            : '';

        return `
          <article class="nd-wire-row ${isSel ? 'is-selected' : ''}" data-article-id="${escHtml(item.id)}" role="option" aria-selected="${isSel}">
            <div class="nd-wire-meta">
              <div class="nd-wire-meta-left">
                <span class="nd-mono">${escHtml(timeAgo)}</span>
                <span class="nd-meta-sep">·</span>
                <span class="nd-meta-source">${escHtml(srcName)}</span>
                <span class="nd-meta-sep">·</span>
                <span class="nd-meta-catalyst">${escHtml(item.catalystType || 'General')}</span>
                <span class="nd-meta-sep">·</span>
                <span class="${sentCls}">${escHtml(item.sentiment || 'Neutral')}</span>
              </div>
              <span class="nd-mono ${impCls}" title="Catalyst impact score (${escHtml(item.impactTier)})">IMP ${item.impactScore}</span>
            </div>

            <h3 class="nd-wire-headline">${escHtml(item.title)}</h3>
            ${item.description ? `<p class="nd-wire-desc">${escHtml(item.description)}</p>` : ''}

            ${
              hasFooter
                ? `<div class="nd-wire-foot">
                     <div class="nd-ticker-group">${tickersHtml}</div>
                     <div>${clusterBtnHtml}</div>
                   </div>`
                : ''
            }
            ${clusterDrawerHtml}
          </article>`;
      })
      .join('');
  }

  function renderPagination() {
    const info = document.getElementById('nd-pagination-info');
    const controls = document.getElementById('nd-pagination-controls');

    const start = state.total > 0 ? (state.page - 1) * state.limit + 1 : 0;
    const end = Math.min(state.page * state.limit, state.total);
    if (info) {
      info.textContent = state.total > 0
        ? `Showing ${start}–${end} of ${state.total}`
        : '0 dispatches';
    }
    if (controls && window.ArcPagination) {
      if (state.total > 0) {
        window.ArcPagination.render(controls, {
          page: state.page,
          pageCount: Math.max(1, state.totalPages || 1),
          label: 'Newsdesk pagination',
          onPageChange: (nextPage) => {
            if (nextPage >= 1 && nextPage <= Math.max(1, state.totalPages || 1) && nextPage !== state.page) {
              state.page = nextPage;
              loadTerminal();
            }
          },
        });
      } else {
        window.ArcPagination.clear(controls);
      }
    }
  }

  /* ------------------------------------------------------------------------
     RIGHT PANE TAB 1: STORY BRIEF & INLINE CLEAN READER
     ------------------------------------------------------------------------ */
  function jumpToArticleById(articleId) {
    const inCurrent = state.items.find((a) => a.id === articleId);
    if (inCurrent) {
      selectArticle(inCurrent, true);
      scrollRowIntoView(articleId);
      return;
    }
    const fullTop = (state.brief?.topCatalystItems || []).find((a) => a.id === articleId);
    if (fullTop) {
      selectArticle(fullTop, true);
      return;
    }
    const top = (state.brief?.topCatalysts || []).find((c) => c.id === articleId);
    if (top) {
      state.lens = 'high_impact';
      state.category = 'ALL';
      state.catalyst = 'ALL';
      state.sentiment = 'ALL';
      state.company = '';
      state.search = '';
      state.page = 1;
      syncToolbarUI();
      loadTerminal().then(() => {
        const match = state.items.find((a) => a.id === articleId);
        if (match) {
          selectArticle(match, true);
          scrollRowIntoView(articleId);
        }
      });
    }
  }

  function selectArticle(article, switchToBriefTab = true) {
    if (!article) return;
    state.selectedArticleId = article.id;
    state.selectedArticleObj = article;
    state.readerMode = 'summary';
    if (switchToBriefTab) setRightTab('brief');

    document.querySelectorAll('.nd-wire-row').forEach((row) => {
      const sel = row.dataset.articleId === article.id;
      row.classList.toggle('is-selected', sel);
      row.setAttribute('aria-selected', String(sel));
    });

    renderStoryBriefPane();
    loadArticleSummary(article);
  }

  function renderStoryBriefPane() {
    const emptyEl = document.getElementById('nd-brief-empty');
    const contentEl = document.getElementById('nd-brief-content');
    const a = state.selectedArticleObj;
    if (!contentEl || !emptyEl) return;

    if (!a) {
      emptyEl.classList.remove('hidden');
      contentEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    const link = safeUrl(a.link);
    const srcName = a.source?.name || 'Source';
    const timeAgo = formatTimeAgo(a.pubDate);
    const sentCls = sentimentClass(a.sentiment);
    const impCls = impactClass(a.impactTier);
    const cachedSummary = state.summaryCache.get(a.link);

    const tickerBtns = (a.tickerSignals || [])
      .map((ts) => {
        const tags = [];
        if (ts.isWatchlist) tags.push('<span class="nd-sig-tag nd-sig-wl">WL</span>');
        if (ts.isEp) tags.push('<span class="nd-sig-tag nd-sig-ep">EP</span>');
        if (ts.isBullSnort) tags.push('<span class="nd-sig-tag nd-sig-bs">BS</span>');
        return `
          <button type="button" class="nd-ticker-btn nd-mono" data-brief-ticker="${escHtml(ts.symbol)}">
            <span>${escHtml(ts.symbol)}</span>${tags.join('')}
          </button>`;
      })
      .join('');

    let bodyHtml = '';
    if (state.readerMode === 'clean') {
      const params = new URLSearchParams({ url: link });
      if (a.title) params.set('title', a.title);
      if (a.description) params.set('desc', a.description);
      if (srcName) params.set('source', srcName);
      bodyHtml = `
        <iframe
          class="nd-reader-frame"
          src="/api/news/article-proxy?${params.toString()}"
          sandbox="allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox"
          title="Clean Article Reader"
        ></iframe>`;
    } else if (!cachedSummary) {
      bodyHtml = `
        <div>
          <div class="nd-section-label">Key Takeaways</div>
          <div class="nd-takeaways-list">
            <div class="nd-skeleton-line" style="width: 95%;"></div>
            <div class="nd-skeleton-line" style="width: 88%;"></div>
            <div class="nd-skeleton-line" style="width: 72%;"></div>
          </div>
        </div>`;
    } else {
      const bullets = Array.isArray(cachedSummary.summary) && cachedSummary.summary.length > 0
        ? cachedSummary.summary
        : cachedSummary.bullets || [a.description || a.title].filter(Boolean);
      const figures = cachedSummary.figures || cachedSummary.keyFigures || [];
      const readMeta = cachedSummary.readingMinutes ? `${cachedSummary.readingMinutes} min read` : '';

      bodyHtml = `
        <div>
          <div class="nd-section-label">
            <span>Key Takeaways</span>
            ${readMeta ? `<span class="nd-pane-meta nd-mono">${escHtml(readMeta)}</span>` : ''}
          </div>
          <div class="nd-takeaways-list">
            ${bullets
              .map(
                (b) => `
                <div class="nd-takeaway-item">
                  <span class="nd-takeaway-bullet">›</span>
                  <span>${escHtml(b)}</span>
                </div>`
              )
              .join('')}
          </div>
        </div>
        ${
          figures.length > 0
            ? `<div>
                 <div class="nd-section-label">Extracted Key Figures</div>
                 <div class="nd-figures-row">
                   ${figures.map((f) => `<span class="nd-figure-item nd-mono">${escHtml(f)}</span>`).join('')}
                 </div>
               </div>`
            : ''
        }`;
    }

    const relatedHtml =
      Array.isArray(a.relatedArticles) && a.relatedArticles.length > 0
        ? `<div>
             <div class="nd-section-label">Clustered Coverage (${a.relatedArticles.length} additional sources)</div>
             <div class="nd-cluster-drawer">
               ${a.relatedArticles
                 .map(
                   (rel) => `
                   <div class="nd-cluster-item">
                     <a href="${escHtml(safeUrl(rel.link))}" target="_blank" rel="noopener noreferrer">${escHtml(rel.title)}</a>
                     <span class="nd-pane-meta nd-mono">${escHtml(rel.sourceName)} · ${escHtml(formatTimeAgo(rel.pubDate))}</span>
                   </div>`
                 )
                 .join('')}
             </div>
           </div>`
        : '';

    contentEl.innerHTML = `
      <div class="nd-brief-meta">
        <span class="nd-meta-source">${escHtml(srcName)}</span>
        <span class="nd-meta-sep">·</span>
        <span class="nd-mono">${escHtml(timeAgo)}</span>
        <span class="nd-meta-sep">·</span>
        <span class="nd-meta-catalyst">${escHtml(a.catalystType || 'General')}</span>
        <span class="nd-meta-sep">·</span>
        <span class="${sentCls}">${escHtml(a.sentiment || 'Neutral')}</span>
        <span class="nd-meta-sep">·</span>
        <span class="nd-mono ${impCls}">IMP ${a.impactScore}</span>
      </div>

      <h3 class="nd-brief-title">${escHtml(a.title)}</h3>

      ${tickerBtns ? `<div class="nd-ticker-group">${tickerBtns}</div>` : ''}

      <div class="nd-brief-actions">
        <div class="nd-segmented" role="group" aria-label="Reader mode">
          <button type="button" class="nd-seg-btn ${state.readerMode === 'summary' ? 'active' : ''}" data-reader-mode="summary">Takeaways</button>
          <button type="button" class="nd-seg-btn ${state.readerMode === 'clean' ? 'active' : ''}" data-reader-mode="clean">Clean Reader</button>
        </div>
        <a href="${escHtml(link)}" target="_blank" rel="noopener noreferrer" class="nd-btn-ghost">
          <span>Original Source</span>
          <i data-lucide="external-link" style="width: 12px; height: 12px;"></i>
        </a>
      </div>

      ${bodyHtml}
      ${relatedHtml}
    `;

    contentEl.querySelectorAll('[data-reader-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.readerMode = btn.dataset.readerMode;
        renderStoryBriefPane();
      });
    });

    contentEl.querySelectorAll('[data-brief-ticker]').forEach((btn) => {
      btn.addEventListener('click', () => openStockInspector(btn.dataset.briefTicker));
    });

    refreshIcons();
  }

  async function loadArticleSummary(article) {
    if (!article || !article.link) return;
    if (state.summaryCache.has(article.link)) {
      renderStoryBriefPane();
      return;
    }

    try {
      const params = new URLSearchParams({
        url: article.link,
        title: article.title || '',
        desc: article.description || ''
      });
      const res = await fetch(`/api/news/summary?${params.toString()}`);
      const data = await res.json();
      if (data.success && data.data) {
        state.summaryCache.set(article.link, data.data);
      } else {
        state.summaryCache.set(article.link, {
          summary: [article.description || article.title].filter(Boolean),
          figures: []
        });
      }
    } catch (_) {
      state.summaryCache.set(article.link, {
        summary: [article.description || article.title].filter(Boolean),
        figures: []
      });
    }

    if (state.selectedArticleId === article.id) {
      renderStoryBriefPane();
    }
  }

  /* ------------------------------------------------------------------------
     RIGHT PANE TAB 2: LIVE STOCK INSPECTOR
     ------------------------------------------------------------------------ */
  async function openStockInspector(rawSymbol, forceFresh = false) {
    const symbol = String(rawSymbol || '').replace(/^NSE:/i, '').replace(/\.NS$/i, '').trim().toUpperCase();
    if (!symbol) return;

    state.inspectedTicker = symbol;
    const tabSym = document.getElementById('nd-insp-tab-sym');
    if (tabSym) tabSym.textContent = symbol;
    setRightTab('stock');

    const emptyEl = document.getElementById('nd-stock-empty');
    const contentEl = document.getElementById('nd-stock-content');
    if (emptyEl) emptyEl.classList.add('hidden');
    if (contentEl && !forceFresh) {
      contentEl.classList.remove('hidden');
      contentEl.innerHTML = `
        <div class="nd-skeleton-row" style="border:none;padding:0;">
          <div class="nd-skeleton-line" style="width: 45%; height: 18px;"></div>
          <div class="nd-skeleton-line" style="width: 100%; height: 48px;"></div>
          <div class="nd-skeleton-line" style="width: 85%;"></div>
          <div class="nd-skeleton-line" style="width: 78%;"></div>
        </div>`;
    }

    try {
      const cached = state.inspectorCache.get(symbol);
      if (!forceFresh && cached && Date.now() - cached.ts < 60_000) {
        state.inspectorData = cached.data;
        renderStockInspectorPane();
        return;
      }

      const qs = forceFresh ? '?fresh=1' : '';
      const res = await fetch(`/api/news/inspector/${encodeURIComponent(symbol)}${qs}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to inspect stock');
      }
      state.inspectorCache.set(symbol, { ts: Date.now(), data });
      if (state.inspectedTicker === symbol) {
        state.inspectorData = data;
        renderStockInspectorPane();
      }
    } catch (err) {
      if (contentEl && state.inspectedTicker === symbol) {
        contentEl.innerHTML = `
          <div class="nd-empty-state">
            <div class="nd-empty-title">Could not load ${escHtml(symbol)}</div>
            <p class="nd-empty-copy">${escHtml(err.message || 'Temporary error loading live ticker stats.')}</p>
          </div>`;
      }
    }
  }

  function renderStockInspectorPane() {
    const contentEl = document.getElementById('nd-stock-content');
    const data = state.inspectorData;
    if (!contentEl || !data || !data.snapshot) return;

    const s = data.snapshot;
    const articles = Array.isArray(data.articles) ? data.articles : [];
    const chgCls = (s.change1d ?? 0) >= 0 ? 'nd-text-green' : 'nd-text-red';
    const wCls = (s.perf1w ?? 0) >= 0 ? 'nd-text-green' : 'nd-text-red';
    const mCls = (s.perf1m ?? 0) >= 0 ? 'nd-text-green' : 'nd-text-red';

    const quadColor =
      s.rrgQuadrant === 'Leading' ? 'nd-text-green'
      : s.rrgQuadrant === 'Improving' ? 'nd-text-blue'
      : s.rrgQuadrant === 'Weakening' ? 'nd-text-amber'
      : s.rrgQuadrant === 'Lagging' ? 'nd-text-red'
      : 'nd-text-muted';

    const sentSum = s.sentimentSummary || { total: 0, bullish: 0, bearish: 0, neutral: 0 };

    contentEl.innerHTML = `
      <div class="nd-stock-header">
        <div>
          <div class="nd-stock-sym nd-mono">${escHtml(s.symbol)}</div>
          <div class="nd-stock-name">${escHtml(s.name !== s.symbol ? s.name : s.sector)} · ${escHtml(s.sector)}${s.rrgQuadrant ? ` · <span class="${quadColor}">RRG ${escHtml(s.rrgQuadrant)}</span>` : ''}</div>
        </div>
        <div style="text-align:right;">
          <div class="nd-mono" style="font-size:1.05rem;font-weight:700;color:var(--text-institutional-primary,#f8fafc);">${escHtml(formatPrice(s.close))}</div>
          <div class="nd-mono ${chgCls}" style="font-size:0.76rem;font-weight:600;">${escHtml(formatPct(s.change1d))} 1D</div>
        </div>
      </div>

      <div class="nd-stock-cta-row">
        <button type="button" class="nd-btn-primary" id="btn-nd-full-inspector">
          <span>Full Inspector</span>
        </button>
        <button type="button" class="nd-btn-ghost" id="btn-nd-open-drawer">Trade Plan</button>
        <button type="button" class="nd-btn-ghost" id="btn-nd-filter-wire-sym">Filter Wire</button>
        <button type="button" class="nd-btn-ghost ${s.inWatchlist ? 'is-active' : ''}" id="btn-nd-toggle-wl">
          ${s.inWatchlist ? '✓ Watchlist' : '+ Watchlist'}
        </button>
        <button type="button" class="nd-btn-ghost" id="btn-nd-tv-chart">Chart</button>
      </div>

      <div class="nd-stock-metrics">
        <div class="nd-metric-cell">
          <span class="nd-metric-lbl">Close</span>
          <span class="nd-metric-val nd-mono">${escHtml(formatPrice(s.close))}</span>
        </div>
        <div class="nd-metric-cell">
          <span class="nd-metric-lbl">1D Return</span>
          <span class="nd-metric-val nd-mono ${chgCls}">${escHtml(formatPct(s.change1d))}</span>
        </div>
        <div class="nd-metric-cell">
          <span class="nd-metric-lbl">1W Return</span>
          <span class="nd-metric-val nd-mono ${wCls}">${escHtml(formatPct(s.perf1w))}</span>
        </div>
        <div class="nd-metric-cell">
          <span class="nd-metric-lbl">1M Return</span>
          <span class="nd-metric-val nd-mono ${mCls}">${escHtml(formatPct(s.perf1m))}</span>
        </div>
      </div>

      <div class="nd-signal-grid">
        <div class="nd-signal-cell">
          <span class="nd-text-muted">EP Signal</span>
          <span class="nd-mono ${s.epSignal ? 'nd-text-green' : 'nd-text-muted'}">${s.epSignal ? `Score ${Math.round(s.epSignal.epScore)} · ${escHtml(s.epSignal.status || 'Active')}` : 'None'}</span>
        </div>
        <div class="nd-signal-cell">
          <span class="nd-text-muted">Bull Snort</span>
          <span class="nd-mono ${s.bullSnortSignal ? 'nd-text-amber' : 'nd-text-muted'}">${s.bullSnortSignal ? (s.bullSnortSignal.surge ? `${s.bullSnortSignal.surge.toFixed(1)}x Surge` : 'Active Pick') : 'None'}</span>
        </div>
        <div class="nd-signal-cell">
          <span class="nd-text-muted">Screener</span>
          <span class="nd-mono ${s.inScreener ? 'nd-text-blue' : 'nd-text-muted'}">${s.inScreener ? 'Active Momentum Pick' : 'Universe Only'}</span>
        </div>
        <div class="nd-signal-cell">
          <span class="nd-text-muted">30D News Skew</span>
          <span class="nd-mono"><span class="nd-text-green">${sentSum.bullish}B</span> / <span class="nd-text-red">${sentSum.bearish}S</span> / ${sentSum.neutral}N</span>
        </div>
      </div>

      <div>
        <div class="nd-section-label">
          <span>Recent Catalysts for ${escHtml(s.symbol)} (${articles.length})</span>
          ${data.fetchedOnDemand ? '<span class="nd-pane-meta">Live synced</span>' : ''}
        </div>
        ${
          articles.length === 0
            ? `<div class="nd-pane-meta">No news dispatches indexed for ${escHtml(s.symbol)} in the last 30 days.</div>`
            : `<div class="nd-stock-news-list">
                ${articles
                  .map(
                    (art, idx) => `
                    <div class="nd-stock-news-item" data-insp-art-idx="${idx}">
                      <div class="nd-wire-meta">
                        <div class="nd-wire-meta-left">
                          <span class="nd-mono">${escHtml(formatTimeAgo(art.pubDate))}</span>
                          <span class="nd-meta-sep">·</span>
                          <span>${escHtml(art.source?.name || 'Feed')}</span>
                          <span class="nd-meta-sep">·</span>
                          <span class="nd-meta-catalyst">${escHtml(art.catalystType)}</span>
                          <span class="nd-meta-sep">·</span>
                          <span class="${sentimentClass(art.sentiment)}">${escHtml(art.sentiment)}</span>
                        </div>
                        <span class="nd-mono ${impactClass(art.impactTier)}">IMP ${art.impactScore}</span>
                      </div>
                      <div class="nd-stock-news-title">${escHtml(art.title)}</div>
                    </div>`
                  )
                  .join('')}
               </div>`
        }
      </div>
    `;

    document.getElementById('btn-nd-full-inspector')?.addEventListener('click', () => {
      if (typeof window.openAstryxInspector === 'function') {
        window.openAstryxInspector(s.symbol, {
          name: s.name,
          sector: s.sector,
          close: s.close,
          change_pct: s.change1d,
          perf_w: s.perf1w,
          perf_m: s.perf1m
        });
      } else if (typeof window.openTradeDrawerFromRRG === 'function') {
        window.openTradeDrawerFromRRG(s.symbol);
      }
    });

    document.getElementById('btn-nd-open-drawer')?.addEventListener('click', () => {
      if (typeof window.openTradeDrawerFromRRG === 'function') {
        window.openTradeDrawerFromRRG(s.symbol);
      } else if (typeof window.openTradeDrawer === 'function') {
        window.openTradeDrawer(s.symbol);
      }
    });

    document.getElementById('btn-nd-filter-wire-sym')?.addEventListener('click', () => {
      state.company = s.symbol;
      state.page = 1;
      syncToolbarUI();
      renderActiveFilters();
      loadTerminal();
    });

    document.getElementById('btn-nd-toggle-wl')?.addEventListener('click', (e) => {
      if (typeof window.addToWatchlist === 'function') {
        const ret = window.addToWatchlist(s.symbol, e);
        state.inspectorCache.delete(s.symbol);
        const refreshAfterWl = () => {
          setTimeout(() => {
            if (state.inspectedTicker === s.symbol) {
              openStockInspector(s.symbol, true);
            }
          }, 900);
        };
        if (ret && typeof ret.then === 'function') ret.then(refreshAfterWl).catch(() => {});
        else refreshAfterWl();
      }
    });

    document.getElementById('btn-nd-tv-chart')?.addEventListener('click', () => {
      if (typeof window.openTradingView === 'function') {
        window.openTradingView(s.symbol);
      }
    });

    contentEl.querySelectorAll('[data-insp-art-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        const art = articles[Number(row.dataset.inspArtIdx)];
        if (art) selectArticle(art, true);
      });
    });
  }

  /* ------------------------------------------------------------------------
     RIGHT PANE TAB 3: FULL SESSION BRIEF & BUZZ RADAR
     ------------------------------------------------------------------------ */
  function renderRadarTab() {
    const container = document.getElementById('nd-radar-content');
    const brief = state.brief;
    if (!container || !brief) return;

    const k = brief.kpis;
    const sectors = brief.sectorBuzz || [];
    const tickers = brief.trendingTickers || [];

    container.innerHTML = `
      <div>
        <div class="nd-section-label">
          <span>Session Intelligence Summary</span>
          <span class="nd-pane-meta nd-mono">${k.totalIndia} India · ${k.totalGlobal} Global</span>
        </div>
        <p style="margin:0;font-size:0.8rem;line-height:1.55;color:var(--text-institutional-secondary,#cbd5e1);">
          Directional tone across active dispatches is <strong class="${k.bullishPct >= 50 ? 'nd-text-green' : 'nd-text-red'}">${k.bullishPct}% Bullish / ${k.bearishPct}% Bearish</strong>, with <strong class="nd-text-amber">${k.highImpactCount}</strong> high-impact catalysts and <strong class="nd-text-blue">${k.uniqueSignalHits ?? (k.watchlistHits + k.epHits + k.bullSnortHits)}</strong> unique Watchlist, EP, and Bull Snort hits.
        </p>
      </div>

      <div>
        <div class="nd-section-label">
          <span>Sector News Velocity &amp; RRG Alignment</span>
          <span class="nd-pane-meta">Click row to filter wire</span>
        </div>
        ${
          sectors.length === 0
            ? '<div class="nd-pane-meta">No sector buzz metrics available yet.</div>'
            : `<table class="nd-radar-table">
                <thead>
                  <tr>
                    <th>Sector</th>
                    <th class="num">24h / 7d</th>
                    <th class="num">Skew</th>
                    <th>RRG</th>
                  </tr>
                </thead>
                <tbody>
                  ${sectors
                    .map((sec) => {
                      const skewCls = sec.sentimentScore > 10 ? 'nd-text-green' : sec.sentimentScore < -10 ? 'nd-text-red' : 'nd-text-muted';
                      const rrgCls =
                        sec.rrgQuadrant === 'Leading' ? 'nd-text-green'
                        : sec.rrgQuadrant === 'Improving' ? 'nd-text-blue'
                        : sec.rrgQuadrant === 'Weakening' ? 'nd-text-amber'
                        : sec.rrgQuadrant === 'Lagging' ? 'nd-text-red'
                        : 'nd-text-muted';
                      return `
                        <tr data-radar-sector="${escHtml(sec.sector)}">
                          <td><strong>${escHtml(sec.sector)}</strong></td>
                          <td class="num nd-mono">${sec.mentions24h} / ${sec.mentions7d}</td>
                          <td class="num nd-mono ${skewCls}">${sec.sentimentScore >= 0 ? '+' : ''}${sec.sentimentScore}</td>
                          <td class="${rrgCls}">${escHtml(sec.rrgQuadrant || '--')}</td>
                        </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>`
        }
      </div>

      <div>
        <div class="nd-section-label">
          <span>Trending NSE Tickers Leaderboard</span>
          <span class="nd-pane-meta">Click row to inspect</span>
        </div>
        ${
          tickers.length === 0
            ? '<div class="nd-pane-meta">No NSE tickers detected in active window.</div>'
            : `<table class="nd-radar-table">
                <thead>
                  <tr>
                    <th>Ticker</th>
                    <th>Catalyst</th>
                    <th class="num">24h / 7d</th>
                    <th class="num">1D %</th>
                  </tr>
                </thead>
                <tbody>
                  ${tickers
                    .map((t) => {
                      const chgCls = (t.change1d ?? 0) >= 0 ? 'nd-text-green' : 'nd-text-red';
                      return `
                        <tr data-radar-ticker="${escHtml(t.symbol)}">
                          <td class="nd-mono"><strong>${escHtml(t.symbol)}</strong></td>
                          <td>${escHtml(t.topCatalyst)}</td>
                          <td class="num nd-mono">${t.mentions24h} / ${t.mentions7d}</td>
                          <td class="num nd-mono ${chgCls}">${escHtml(formatPct(t.change1d))}</td>
                        </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>`
        }
      </div>
    `;

    container.querySelectorAll('[data-radar-sector]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const sec = tr.dataset.radarSector;
        const catMap = {
          'Financial Services': 'Banking',
          Metals: 'Commodities',
          Macro: 'Economy',
          'Broad Market': 'Markets'
        };
        const targetCat = catMap[sec] || sec;
        const catSel = document.getElementById('nd-category-select');
        if (catSel && !Array.from(catSel.options).some((o) => o.value === targetCat)) {
          const opt = document.createElement('option');
          opt.value = targetCat;
          opt.textContent = sec;
          catSel.appendChild(opt);
        }
        state.category = targetCat;
        state.page = 1;
        syncToolbarUI();
        renderActiveFilters();
        loadTerminal();
      });
    });

    container.querySelectorAll('[data-radar-ticker]').forEach((tr) => {
      tr.addEventListener('click', () => openStockInspector(tr.dataset.radarTicker));
    });
  }

  /* ------------------------------------------------------------------------
     PUBLIC / COMPATIBILITY HOOKS
     ------------------------------------------------------------------------ */
  function clearAllFilters() {
    state.lens = 'all';
    state.category = 'ALL';
    state.catalyst = 'ALL';
    state.sentiment = 'ALL';
    state.sourceId = '';
    state.company = '';
    state.search = '';
    state.page = 1;
    syncToolbarUI();
    renderActiveFilters();
    loadTerminal();
  }

  window.initNewsdeskWorkspace = function () {
    bindEventsOnce();
    syncToolbarUI();
    loadTerminal(false);
  };

  window.refreshNewsdeskFeed = refreshFeed;
  window.setNewsdeskCategory = function (cat) {
    state.category = cat || 'ALL';
    state.page = 1;
    syncToolbarUI();
    renderActiveFilters();
    loadTerminal();
  };
  window.setNewsdeskSource = function (src) {
    state.sourceId = src || '';
    state.page = 1;
    syncToolbarUI();
    renderActiveFilters();
    loadTerminal();
  };
  window.setNewsdeskCompany = function (sym) {
    state.company = String(sym || '').trim().toUpperCase();
    state.page = 1;
    syncToolbarUI();
    renderActiveFilters();
    loadTerminal();
  };
  window.clearAllNewsdeskFilters = clearAllFilters;
  window.onNewsdeskTickerClick = function (ticker) {
    if (ticker) openStockInspector(ticker);
  };
  window.newsdeskTerminal = {
    state,
    reload: loadTerminal,
    inspectTicker: openStockInspector,
    clearAllFilters
  };
})();
