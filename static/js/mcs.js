// ============================================================================
// Momentum Confidence Score™ — Institutional Conviction Terminal Controller
// ============================================================================
(function () {
    'use strict';

    const storage = window.safeStorage || {
        getItem: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
        setItem: (k, v) => { try { localStorage.setItem(k, v); } catch {} }
    };

    const WEIGHT_PRESETS = {
        classic:       { label: 'Classic',       tech: 30, fund: 25, mom: 20, inst: 15, risk: 10 },
        swing:         { label: 'Swing Velocity',tech: 45, fund: 0,  mom: 45, inst: 0,  risk: 10 },
        canslim:       { label: 'CANSLIM',       tech: 25, fund: 35, mom: 20, inst: 15, risk: 5  },
        smart_money:   { label: 'Smart Money',   tech: 20, fund: 25, mom: 15, inst: 30, risk: 10 },
        trend_breakout:{ label: 'Breakout',      tech: 40, fund: 10, mom: 35, inst: 10, risk: 5  }
    };

    const PILLAR_DEFS = [
        { key: 'technical_score',      checkKey: 'Technical',     label: 'Technical',       short: 'T', max: 30, weightKey: 'tech' },
        { key: 'fundamental_score',    checkKey: 'Fundamental',   label: 'Fundamental',     short: 'F', max: 25, weightKey: 'fund' },
        { key: 'momentum_score',       checkKey: 'Momentum',      label: 'Momentum',        short: 'M', max: 20, weightKey: 'mom'  },
        { key: 'institutional_score',  checkKey: 'Institutional', label: 'Institutional',   short: 'I', max: 15, weightKey: 'inst' },
        { key: 'risk_liquidity_score', checkKey: 'RiskLiquidity', label: 'Risk & Liquidity',short: 'R', max: 10, weightKey: 'risk' }
    ];

    // State
    let mcsData = [];
    let mcsDetailCache = new Map();
    let mcsHistoryCache = new Map();
    let mcsAiCache = new Map();
    let mcsSortKey = 'total_score';
    let mcsSortDir = -1;
    let mcsLastFetch = 0;
    let mcsActiveCardFilter = null;
    let mcsSelectedSymbol = null;
    let mcsInspectorTab = 'overview'; // overview | fundamentals | ai | compare
    let mcsAccelMode = 'velocity';    // velocity | rs | converged
    let mcsCompareSymbols = [];       // max 2 symbols
    let mcsPollingInterval = null;
    let mcsNavDebounceTimer = null;
    let mcsSessionMeta = { label: 'NSE', isEod: false };

    const MCS_TTL = 5 * 60 * 1000;

    // Mode: 'classic' | 'swing' | 'custom'
    let mcsMode = storage.getItem('mcs_scoring_mode') || 'classic';
    if (!['classic', 'swing', 'custom'].includes(mcsMode)) mcsMode = 'classic';

    let mcsWeights = (() => {
        try {
            const raw = storage.getItem('mcs_custom_weights');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed.tech === 'number') return parsed;
            }
        } catch {}
        return { ...WEIGHT_PRESETS.classic };
    })();

    let mcsActiveWeightPreset = storage.getItem('mcs_weight_preset') || 'classic';
    let mcsSectorExpanded = storage.getItem('mcs_sector_expanded') === 'true';

    // ── Utilities ───────────────────────────────────────────────────────────
    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function stripEmojis(text) {
        return String(text || '')
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function scoreColour(score) {
        if (score === null || score === undefined) return '#64748b';
        if (score >= 85) return '#38bdf8';
        if (score >= 75) return '#22c55e';
        if (score >= 60) return '#f59e0b';
        return '#64748b';
    }

    function scoreLabel(score) {
        if (score === null || score === undefined) return 'Pending';
        if (score >= 85) return 'Elite';
        if (score >= 75) return 'Strong';
        if (score >= 60) return 'Moderate';
        return 'Weak';
    }

    function computeCustomScore(stock) {
        if (!stock || stock.total_score === null || stock.total_score === undefined) return null;
        const wSum = (mcsWeights.tech || 0) + (mcsWeights.fund || 0) + (mcsWeights.mom || 0) + (mcsWeights.inst || 0) + (mcsWeights.risk || 0);
        if (wSum <= 0) return stock.total_score;
        const t = Math.min(1, Math.max(0, (stock.technical_score || 0) / 30));
        const f = Math.min(1, Math.max(0, (stock.fundamental_score || 0) / 25));
        const m = Math.min(1, Math.max(0, (stock.momentum_score || 0) / 20));
        const i = Math.min(1, Math.max(0, (stock.institutional_score || 0) / 15));
        const r = Math.min(1, Math.max(0, (stock.risk_liquidity_score || 0) / 10));
        const raw = (t * mcsWeights.tech + f * mcsWeights.fund + m * mcsWeights.mom + i * mcsWeights.inst + r * mcsWeights.risk) / wSum;
        return Math.min(100, Math.max(0, Math.round(raw * 100)));
    }

    function getActiveScoreField() {
        if (mcsMode === 'swing') return 'swing_score';
        if (mcsMode === 'custom') return 'custom_score';
        return 'total_score';
    }

    function getActiveScore(stock) {
        if (!stock) return null;
        if (mcsMode === 'swing') return stock.swing_score ?? null;
        if (mcsMode === 'custom') return computeCustomScore(stock);
        return stock.total_score ?? null;
    }

    function formatVol(v) {
        if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
        const n = Number(v);
        if (n >= 1e7) return (n / 1e7).toFixed(2) + 'Cr';
        if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
        if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
        return String(n);
    }

    function formatPrice(v) {
        if (v === null || v === undefined || Number.isNaN(Number(v)) || Number(v) <= 0) return '—';
        return '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function formatTimeAgo(dateStr) {
        if (!dateStr) return '';
        const ms = Date.now() - new Date(dateStr).getTime();
        if (!Number.isFinite(ms) || ms < 0) return '';
        const mins = Math.floor(ms / 60000);
        if (mins < 60) return `${mins}m ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 48) return `${hrs}h ago`;
        return `${Math.floor(hrs / 24)}d ago`;
    }

    function rrgTagClass(quad) {
        const q = String(quad || '').toLowerCase();
        if (q === 'leading') return 'mcs-sig-lead';
        if (q === 'improving') return 'mcs-sig-impr';
        if (q === 'weakening') return 'mcs-sig-weak';
        if (q === 'lagging') return 'mcs-sig-lag';
        return '';
    }

    function refreshCustomScoresOnDataset() {
        for (const s of mcsData) {
            s.custom_score = computeCustomScore(s);
        }
    }

    function isMcsViewActive() {
        const view = document.getElementById('view-momentum-score');
        return Boolean(view && view.classList.contains('active'));
    }

    // ── Mode & Custom Pillar Weight Lab ─────────────────────────────────────
    function applyMCSModeUI() {
        const classicBtn = document.getElementById('mcs-mode-classic');
        const swingBtn = document.getElementById('mcs-mode-swing');
        const customBtn = document.getElementById('mcs-mode-custom');
        const labPanel = document.getElementById('mcs-weight-lab');
        const activeColHeader = document.getElementById('mcs-th-active-score');
        const secondaryColHeader = document.getElementById('mcs-th-secondary-score');

        if (classicBtn) classicBtn.className = 'mcs-mode-btn' + (mcsMode === 'classic' ? ' classic-active' : '');
        if (swingBtn) swingBtn.className = 'mcs-mode-btn' + (mcsMode === 'swing' ? ' swing-active' : '');
        if (customBtn) customBtn.className = 'mcs-mode-btn' + (mcsMode === 'custom' ? ' custom-active' : '');

        if (labPanel) {
            labPanel.classList.toggle('hidden', mcsMode !== 'custom');
        }
        if (activeColHeader) {
            const labelEl = activeColHeader.querySelector('.mcs-col-label');
            if (labelEl) {
                labelEl.textContent = mcsMode === 'custom' ? 'Custom' : (mcsMode === 'swing' ? 'Swing' : 'MCS');
            }
            activeColHeader.setAttribute('data-sort', getActiveScoreField());
        }
        if (secondaryColHeader) {
            const secLabelEl = secondaryColHeader.querySelector('.mcs-col-label');
            if (secLabelEl) {
                secLabelEl.textContent = mcsMode === 'swing' ? 'Classic' : 'Swing';
            }
            secondaryColHeader.setAttribute('data-sort', mcsMode === 'swing' ? 'total_score' : 'swing_score');
        }
        renderWeightLabUI();
    }
    window.applyMCSModeUI = applyMCSModeUI;

    window.setMCSMode = function (mode) {
        if (!['classic', 'swing', 'custom'].includes(mode)) mode = 'classic';
        mcsMode = mode;
        storage.setItem('mcs_scoring_mode', mode);
        mcsSortKey = getActiveScoreField();
        mcsSortDir = -1;
        refreshCustomScoresOnDataset();
        applyMCSModeUI();
        renderMCSSummaryCards();
        renderAcceleratorsStrip();
        renderMCSTable();
        updateMCSBadge();
        if (mcsSelectedSymbol) renderDockedInspector(mcsSelectedSymbol, false);
        if (window.renderSectorMomentumHeatmap) window.renderSectorMomentumHeatmap();
    };

    function renderWeightLabUI() {
        const wSum = (mcsWeights.tech || 0) + (mcsWeights.fund || 0) + (mcsWeights.mom || 0) + (mcsWeights.inst || 0) + (mcsWeights.risk || 0);
        PILLAR_DEFS.forEach(p => {
            const val = mcsWeights[p.weightKey] ?? 0;
            const normPct = wSum > 0 ? Math.round((val / wSum) * 100) : 0;
            const slider = document.getElementById(`mcs-slider-${p.weightKey}`);
            const pctEl = document.getElementById(`mcs-slider-pct-${p.weightKey}`);
            if (slider && Number(slider.value) !== val) slider.value = String(val);
            if (pctEl) pctEl.textContent = `${normPct}%`;
        });
        document.querySelectorAll('.mcs-lab-preset-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.preset === mcsActiveWeightPreset);
        });
        const sumEl = document.getElementById('mcs-weight-sum-label');
        if (sumEl) {
            sumEl.textContent = wSum === 100 ? 'Normalized 100%' : `Raw ${wSum} -> Auto-normalized to 100%`;
        }
    }

    window.applyMCSWeightPreset = function (presetKey) {
        const preset = WEIGHT_PRESETS[presetKey];
        if (!preset) return;
        mcsWeights = { tech: preset.tech, fund: preset.fund, mom: preset.mom, inst: preset.inst, risk: preset.risk };
        mcsActiveWeightPreset = presetKey;
        storage.setItem('mcs_custom_weights', JSON.stringify(mcsWeights));
        storage.setItem('mcs_weight_preset', presetKey);
        if (mcsMode !== 'custom') {
            mcsMode = 'custom';
            storage.setItem('mcs_scoring_mode', 'custom');
            mcsSortKey = 'custom_score';
            mcsSortDir = -1;
        }
        refreshCustomScoresOnDataset();
        applyMCSModeUI();
        renderMCSSummaryCards();
        renderAcceleratorsStrip();
        renderMCSTable();
        if (mcsSelectedSymbol) renderDockedInspector(mcsSelectedSymbol, false);
    };

    window.onMCSWeightSliderChange = function (weightKey, rawVal) {
        const v = Math.max(0, Math.min(60, parseInt(rawVal, 10) || 0));
        mcsWeights[weightKey] = v;
        mcsActiveWeightPreset = 'custom_manual';
        storage.setItem('mcs_custom_weights', JSON.stringify(mcsWeights));
        storage.setItem('mcs_weight_preset', 'custom_manual');
        refreshCustomScoresOnDataset();
        renderWeightLabUI();
        renderMCSSummaryCards();
        renderAcceleratorsStrip();
        renderMCSTable();
        if (mcsSelectedSymbol) renderDockedInspector(mcsSelectedSymbol, false);
    };

    // ── Collapsible Sector Heatmap ──────────────────────────────────────────
    function applySectorCollapseUI(animate = false) {
        const body = document.getElementById('mcs-sector-body');
        const chev = document.getElementById('mcs-sector-chevron');
        if (chev) chev.style.transform = mcsSectorExpanded ? 'rotate(180deg)' : 'rotate(0deg)';
        if (body && animate && window.motionAccordion?.animateCollapse) {
            window.motionAccordion.animateCollapse(body, mcsSectorExpanded, {
                collapsedClass: 'collapsed',
                onAfterOpen: syncMcsRails,
            });
        } else {
            if (body) body.classList.toggle('collapsed', !mcsSectorExpanded);
            if (mcsSectorExpanded) syncMcsRails();
        }
    }

    window.toggleMCSSectorHeatmap = function () {
        mcsSectorExpanded = !mcsSectorExpanded;
        storage.setItem('mcs_sector_expanded', String(mcsSectorExpanded));
        applySectorCollapseUI(true);
    };

    window.lastSectorMomentumData = [];
    window.renderSectorMomentumHeatmap = function (sectorsData) {
        const sectors = sectorsData || window.lastSectorMomentumData || [];
        const grid = document.getElementById('mcs-sector-cards-grid');
        const select = document.getElementById('mcs-filter-sector');
        const summaryEl = document.getElementById('mcs-sector-summary-text');

        if (!sectors.length) {
            if (summaryEl) summaryEl.textContent = 'No sector data loaded';
            return;
        }

        const isSwing = (mcsMode === 'swing');
        const sorted = [...sectors].sort((a, b) => {
            const sa = isSwing ? (a.avg_swing ?? a.avg_mcs) : a.avg_mcs;
            const sb = isSwing ? (b.avg_swing ?? b.avg_mcs) : b.avg_mcs;
            return sb - sa;
        });

        if (summaryEl) {
            const top3 = sorted.slice(0, 3).map(s => `${s.sector} ${isSwing ? (s.avg_swing ?? s.avg_mcs) : s.avg_mcs}`).join(' · ');
            summaryEl.textContent = `Leaders: ${top3}`;
        }

        if (select) {
            const curVal = select.value || 'all';
            select.innerHTML = `<option value="all">All Sectors (${sorted.length})</option>` +
                sorted.map(s => {
                    const sc = isSwing ? (s.avg_swing ?? s.avg_mcs) : s.avg_mcs;
                    return `<option value="${escHtml(s.sector)}">${escHtml(s.sector)} (${sc})</option>`;
                }).join('');
            select.value = curVal;
        }

        if (grid) {
            const selectedSector = select ? select.value : 'all';
            grid.innerHTML = sorted.map(s => {
                const displayScore = isSwing ? (s.avg_swing ?? s.avg_mcs) : s.avg_mcs;
                const scCol = scoreColour(displayScore);
                const velSign = s.avg_velocity > 0 ? '+' : '';
                const velCol = s.avg_velocity > 0 ? '#22c55e' : (s.avg_velocity < 0 ? '#ef4444' : '#64748b');
                const isSelected = selectedSector && selectedSector !== 'all' && String(selectedSector).toUpperCase() === String(s.sector).toUpperCase();
                const rrgBadge = s.rrg_quadrant
                    ? `<span class="mcs-sig ${rrgTagClass(s.rrg_quadrant)}">${escHtml(s.rrg_quadrant)}</span>`
                    : '';
                const topStr = s.top_stock ? `${escHtml(s.top_stock.symbol)} ${s.top_stock.score}` : '—';

                return `
                    <div class="mcs-sector-card ${isSelected ? 'active' : ''}" onclick="window.selectMCSSector('${escHtml(s.sector)}')">
                        <div class="mcs-sector-top">
                            <span class="mcs-sector-name" title="${escHtml(s.sector)}">${escHtml(s.sector)}</span>
                            <span class="mcs-sector-score" style="color:${scCol};">${displayScore}</span>
                        </div>
                        <div class="mcs-sector-meta">
                            <span>${s.scored_count || s.stock_count} stocks</span>
                            <span style="color:${velCol};">5D ${velSign}${s.avg_velocity}</span>
                        </div>
                        <div class="mcs-sector-footer">
                            <span style="font-family:var(--mcs-mono);">${topStr}</span>
                            ${rrgBadge}
                        </div>
                    </div>
                `;
            }).join('');
            syncMcsRails();
        }
    };

    window.fetchSectorMomentum = async function (isManualRefresh = false) {
        const btn = document.getElementById('mcs-sector-refresh-btn');
        if (btn) btn.classList.add('mcs-spinning');
        try {
            if (isManualRefresh) {
                await fetchMCSData();
                return;
            }
            const res = await fetch(`/api/v1/score/sector_momentum?_=${Date.now()}`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && Array.isArray(json.sectors)) {
                    window.lastSectorMomentumData = json.sectors;
                    window.renderSectorMomentumHeatmap(json.sectors);
                }
            }
        } catch (err) {
            console.error('[MCS] Failed to fetch sector momentum:', err);
        } finally {
            setTimeout(() => { if (btn) btn.classList.remove('mcs-spinning'); }, 450);
        }
    };

    window.selectMCSSector = function (sectorName) {
        const select = document.getElementById('mcs-filter-sector');
        if (select) {
            const current = select.value;
            select.value = (current && current.toUpperCase() === String(sectorName).toUpperCase()) ? 'all' : sectorName;
        }
        const activeVal = select ? select.value : 'all';
        const badge = document.getElementById('mcs-active-sector-badge');
        const resetBtn = document.getElementById('mcs-sector-reset-btn');
        if (activeVal && activeVal !== 'all') {
            if (badge) { badge.textContent = activeVal; badge.style.display = 'inline-flex'; }
            if (resetBtn) resetBtn.style.display = 'inline-flex';
        } else {
            if (badge) badge.style.display = 'none';
            if (resetBtn) resetBtn.style.display = 'none';
        }
        window.applyMCSFilters();
        window.renderSectorMomentumHeatmap();
    };

    function ensureMCSIndustrySelect() {
        let sel = document.getElementById('mcs-filter-industry');
        if (sel) return sel;
        const secSel = document.getElementById('mcs-filter-sector');
        if (!secSel || !secSel.parentNode) return null;
        sel = document.createElement('select');
        sel.id = 'mcs-filter-industry';
        sel.className = 'ms-tax-select';
        sel.setAttribute('aria-label', 'TradingView industry filter');
        sel.innerHTML = '<option value="ALL">All Industries</option>';
        secSel.parentNode.insertBefore(sel, secSel.nextSibling);
        sel.addEventListener('change', () => {
            sel.classList.toggle('has-value', sel.value !== 'ALL');
            if (typeof window.applyMCSFilters === 'function') window.applyMCSFilters();
        });
        return sel;
    }

    // ── Filtering Pipeline ──────────────────────────────────────────────────
    window.getBaseFilteredMCSData = function () {
        const minScoreVal = parseInt(document.getElementById('mcs-filter-min-score')?.value || '0', 10);
        const searchQuery = document.getElementById('mcs-search-input')?.value?.trim()?.toUpperCase() || '';
        const presetVal = document.getElementById('mcs-preset-select')?.value || 'all';
        const velocityVal = document.getElementById('mcs-filter-velocity')?.value || 'all';
        const volumeVal = document.getElementById('mcs-filter-volume')?.value || 'all';
        const sectorVal = document.getElementById('mcs-filter-sector')?.value || 'all';
        const signalVal = document.getElementById('mcs-filter-signal')?.value || 'all';

        let filtered = [...mcsData];

        if (window.mcsSyncWithScreener === true && Array.isArray(window.filteredStocks) && window.filteredStocks.length > 0) {
            const screenerTickers = new Set();
            window.filteredStocks.forEach(st => {
                if (st.clean_ticker) screenerTickers.add(st.clean_ticker.toUpperCase());
                if (st.ticker) screenerTickers.add(st.ticker.replace('NSE:', '').replace('BSE:', '').toUpperCase());
                if (st.symbol) screenerTickers.add(st.symbol.toUpperCase());
            });
            filtered = filtered.filter(s => screenerTickers.has((s.symbol || '').toUpperCase()));
        }

        const indSel = ensureMCSIndustrySelect();
        let industryVal = indSel ? (indSel.value || 'ALL') : 'ALL';
        if (indSel && window.StockTaxonomy) {
            const scoped = (sectorVal && sectorVal !== 'all')
                ? mcsData.filter(s => {
                    const m = window.StockTaxonomy.getMeta(s.symbol);
                    return ((m && m.r) || s.sector || '').toUpperCase() === String(sectorVal).toUpperCase();
                })
                : mcsData;
            const counts = window.StockTaxonomy.countRowsByTaxonomy(scoped, s => s.symbol, s => s.sector).byIndustry;
            industryVal = window.StockTaxonomy.populateIndustrySelect(indSel, sectorVal, industryVal, {
                allLabel: 'All Industries',
                countsByIndustry: counts
            }) || 'ALL';
        }

        if (searchQuery) {
            filtered = filtered.filter(s => {
                const taxMeta = window.StockTaxonomy ? window.StockTaxonomy.getMeta(s.symbol) : null;
                return (
                    (s.symbol || '').toUpperCase().includes(searchQuery) ||
                    (s.sector || '').toUpperCase().includes(searchQuery) ||
                    (taxMeta?.i || '').toUpperCase().includes(searchQuery)
                );
            });
        }

        if (presetVal === 'rs_blue_dot') {
            filtered = filtered.filter(s => s.rs_blue_dot || (s.badges || []).some(b => String(b).includes('RS Leader')));
        } else if (presetVal === 'high_conviction') {
            filtered = filtered.filter(s => {
                const sc = mcsMode === 'custom'
                    ? computeCustomScore(s)
                    : Math.max(s.total_score || 0, s.swing_score || 0);
                return (sc || 0) >= 80 && (s.delta_5d || 0) > 0;
            });
        } else if (presetVal === 'swing') {
            filtered = filtered.filter(s => s.swing_score != null && s.swing_score >= 70);
        } else if (presetVal === 'position') {
            filtered = filtered.filter(s => (s.fundamental_score || 0) >= 16 && (s.institutional_score || 0) >= 10);
        } else if (presetVal === 'breakout') {
            filtered = filtered.filter(s => (s.technical_score || 0) >= 22 && (s.momentum_score || 0) >= 15);
        } else if (presetVal === 'institutional') {
            filtered = filtered.filter(s => (s.institutional_score || 0) >= 11 && (s.fundamental_score || 0) >= 18);
        } else if (presetVal === 'converged') {
            filtered = filtered.filter(s => (s.convergence_count || 0) >= 2);
        }

        if (minScoreVal > 0) {
            filtered = filtered.filter(s => {
                const sc = getActiveScore(s);
                return sc !== null && sc >= minScoreVal;
            });
        }

        if (velocityVal === 'up') {
            filtered = filtered.filter(s => (s.delta_5d || 0) > 0);
        } else if (velocityVal === 'flat') {
            filtered = filtered.filter(s => s.delta_5d === 0);
        } else if (velocityVal === 'down') {
            filtered = filtered.filter(s => (s.delta_5d || 0) < 0);
        }

        if (volumeVal !== 'all') {
            const sel = volumeVal.split(',');
            filtered = filtered.filter(s => {
                if (sel.includes('ppv') && s.is_blue_bar) return true;
                if (sel.includes('vol-surge') && s.is_green_bar) return true;
                if (sel.includes('dry-vol') && (s.is_orange_bar || s.lowest_vol_period)) return true;
                if (sel.includes('dry-vol-m') && ['M', 'Q', 'Y'].includes(s.lowest_vol_period)) return true;
                if (sel.includes('dry-vol-q') && ['Q', 'Y'].includes(s.lowest_vol_period)) return true;
                if (sel.includes('dry-vol-y') && s.lowest_vol_period === 'Y') return true;
                return false;
            });
        }

        if (signalVal !== 'all') {
            if (signalVal === 'converged') filtered = filtered.filter(s => (s.convergence_count || 0) >= 2);
            else if (signalVal === 'ep') filtered = filtered.filter(s => s.ep_active);
            else if (signalVal === 'bs') filtered = filtered.filter(s => s.bs_active);
            else if (signalVal === 'rrg_favorable') filtered = filtered.filter(s => s.rrg_favorable);
            else if (signalVal === 'news') filtered = filtered.filter(s => (s.news_count || 0) > 0);
            else if (signalVal === 'watchlist') filtered = filtered.filter(s => s.in_watchlist);
        }

        if (sectorVal && sectorVal !== 'all') {
            filtered = filtered.filter(s => {
                const m = window.StockTaxonomy ? window.StockTaxonomy.getMeta(s.symbol) : null;
                return ((m && m.r) || s.sector || '').toUpperCase() === String(sectorVal).toUpperCase();
            });
        }

        if (industryVal && industryVal.toUpperCase() !== 'ALL' && window.StockTaxonomy) {
            filtered = filtered.filter(s => window.StockTaxonomy.matchesFilter(s.symbol, 'ALL', industryVal, s.sector));
        }

        const excludeRisky = window.NseRisk ? window.NseRisk.getExcludeRisky('mcs') : false;
        let riskyHidden = 0;
        if (excludeRisky && window.NseRisk) {
            const res = window.NseRisk.filterList(filtered, s => s.symbol, true);
            filtered = res.items;
            riskyHidden = res.hiddenCount;
        }
        if (window.NseRisk) {
            window.NseRisk.updateExcludeBtn('mcs-exclude-risky-btn', excludeRisky, riskyHidden);
        }

        return filtered;
    };

    window.toggleMCSExcludeRisky = function () {
        if (!window.NseRisk) return;
        const next = !window.NseRisk.getExcludeRisky('mcs');
        window.NseRisk.setExcludeRisky('mcs', next);
        if (typeof window.applyMCSFilters === 'function') window.applyMCSFilters();
    };

    if (window.NseRisk && typeof window.NseRisk.onReady === 'function') {
        window.NseRisk.onReady(() => {
            if (mcsData && mcsData.length && typeof window.applyMCSFilters === 'function') {
                window.applyMCSFilters();
            }
        });
    }

    window.getFilteredMCSData = function () {
        let filtered = window.getBaseFilteredMCSData();
        if (mcsActiveCardFilter === 'scored') {
            filtered = filtered.filter(s => getActiveScore(s) !== null);
        } else if (mcsActiveCardFilter === 'pending') {
            filtered = filtered.filter(s => getActiveScore(s) === null);
        } else if (mcsActiveCardFilter === 'elite') {
            filtered = filtered.filter(s => { const sc = getActiveScore(s); return sc !== null && sc >= 85; });
        } else if (mcsActiveCardFilter === 'accelerators') {
            filtered = filtered.filter(s => (s.delta_5d || 0) > 0 && getActiveScore(s) !== null);
        } else if (mcsActiveCardFilter === 'converged') {
            filtered = filtered.filter(s => (s.convergence_count || 0) >= 2);
        } else if (mcsActiveCardFilter === 'rs_blue_dot') {
            filtered = filtered.filter(s => s.rs_blue_dot || (s.badges || []).some(b => String(b).includes('RS Leader')));
        } else if (mcsActiveCardFilter === 'breakouts') {
            filtered = filtered.filter(s => (s.badges || []).some(b => String(b).includes('Breakout')));
        }
        return filtered;
    };

    function getSortedMCSData() {
        const filtered = window.getFilteredMCSData();
        return filtered.sort((a, b) => {
            let va = mcsSortKey === 'custom_score' ? computeCustomScore(a) : a[mcsSortKey];
            let vb = mcsSortKey === 'custom_score' ? computeCustomScore(b) : b[mcsSortKey];
            if (va === null || va === undefined) va = -999999;
            if (vb === null || vb === undefined) vb = -999999;
            if (typeof va === 'string' && typeof vb === 'string') {
                return mcsSortDir * va.localeCompare(vb);
            }
            return mcsSortDir * (va > vb ? 1 : va < vb ? -1 : 0);
        });
    }

    window.applyMCSFilters = function () {
        renderMCSSummaryCards();
        renderAcceleratorsStrip();
        renderMCSTable();
    };

    window.resetAllMCSFilters = function () {
        mcsActiveCardFilter = null;
        window.mcsSyncWithScreener = false;
        const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        setVal('mcs-search-input', '');
        setVal('mcs-preset-select', 'all');
        setVal('mcs-filter-min-score', '0');
        setVal('mcs-filter-velocity', 'all');
        setVal('mcs-filter-signal', 'all');
        setVal('mcs-filter-sector', 'all');
        setVal('mcs-filter-industry', 'ALL');
        setVal('mcs-filter-volume', 'all');
        const lbl = document.getElementById('selected-mcs-volume-filter-label');
        if (lbl) lbl.textContent = 'All Volume';
        document.querySelectorAll('#mcs-volume-filter-dropdown input[type="checkbox"]').forEach(c => { c.checked = false; });
        const badge = document.getElementById('mcs-active-sector-badge');
        const resetBtn = document.getElementById('mcs-sector-reset-btn');
        if (badge) badge.style.display = 'none';
        if (resetBtn) resetBtn.style.display = 'none';
        window.updateMCSSearchClear();
        window.applyMCSFilters();
        window.renderSectorMomentumHeatmap();
    };

    window.onMCSPresetChange = function () {
        const presetVal = document.getElementById('mcs-preset-select')?.value || 'all';
        if (presetVal === 'rs_blue_dot') { mcsSortKey = 'mansfield_rs'; mcsSortDir = -1; }
        else if (presetVal === 'swing') { window.setMCSMode('swing'); return; }
        else if (presetVal === 'position') { mcsSortKey = 'fundamental_score'; mcsSortDir = -1; }
        else if (presetVal === 'breakout') { mcsSortKey = 'technical_score'; mcsSortDir = -1; }
        else if (presetVal === 'institutional') { mcsSortKey = 'institutional_score'; mcsSortDir = -1; }
        else if (presetVal === 'converged') { mcsSortKey = 'convergence_count'; mcsSortDir = -1; }
        else { mcsSortKey = getActiveScoreField(); mcsSortDir = -1; }
        renderMCSSummaryCards();
        renderAcceleratorsStrip();
        renderMCSTable();
    };

    window.updateMCSSearchClear = function () {
        const input = document.getElementById('mcs-search-input');
        const btn = document.getElementById('mcs-search-clear-btn');
        if (btn) btn.classList.toggle('visible', Boolean(input && input.value.trim().length > 0));
    };

    // ── KPI Summary Strip ───────────────────────────────────────────────────
    function renderMCSSummaryCards() {
        const el = document.getElementById('mcs-summary-cards');
        if (!el) return;
        if (!mcsData.length) { el.innerHTML = ''; return; }

        const base = window.getBaseFilteredMCSData();
        const scored = base.filter(x => getActiveScore(x) !== null);
        const totalScored = scored.length;
        const totalPending = base.length - totalScored;
        const rsBlueDots = base.filter(x => x.rs_blue_dot).length;
        const elite = scored.filter(x => getActiveScore(x) >= 85).length;
        const accelerators = scored.filter(x => (x.delta_5d || 0) > 0).length;
        const converged = base.filter(x => (x.convergence_count || 0) >= 2).length;
        const avgActive = totalScored > 0
            ? Math.round(scored.reduce((acc, x) => acc + (getActiveScore(x) || 0), 0) / totalScored)
            : null;
        const swingStocks = base.filter(x => x.swing_score !== null && x.swing_score !== undefined);
        const avgSwing = swingStocks.length > 0
            ? Math.round(swingStocks.reduce((acc, x) => acc + x.swing_score, 0) / swingStocks.length)
            : null;

        const cell = (filterKey, label, val, color, sub, clickable = true) => {
            const isAct = clickable && mcsActiveCardFilter === filterKey;
            const cls = `mcs-kpi-cell ${clickable ? '' : 'mcs-kpi-static'} ${isAct ? 'active' : ''}`;
            const onClick = clickable ? `onclick="window.toggleMCSCardFilter('${filterKey}')"` : '';
            return `
                <button type="button" class="${cls}" ${onClick}>
                    <span class="mcs-kpi-label">${label}</span>
                    <div class="mcs-kpi-val-row">
                        <span class="mcs-kpi-value" style="color:${color};">${val}</span>
                        ${sub ? `<span class="mcs-kpi-sub">${sub}</span>` : ''}
                    </div>
                </button>
            `;
        };

        const modeLabel = mcsMode === 'custom' ? 'Avg Custom' : (mcsMode === 'swing' ? 'Avg Swing' : 'Avg MCS');
        if (totalPending === 0 && mcsActiveCardFilter === 'pending') {
            mcsActiveCardFilter = null;
        }
        el.innerHTML =
            cell('scored',       'Scored',       totalScored,  '#f1f5f9', `/${base.length}`) +
            (totalPending > 0 ? cell('pending', 'Pending', totalPending, '#64748b', '') : '') +
            cell('elite',        'Elite ≥85',    elite,        '#38bdf8', totalScored ? `${Math.round((elite / totalScored) * 100)}%` : '') +
            cell('accelerators', 'Rising +5D',   accelerators, '#22c55e', '') +
            cell('rs_blue_dot',  'RS Blue Dots', rsBlueDots,   '#60a5fa', '') +
            cell('converged',    'Converged 2+', converged,    '#fbbf24', '') +
            cell('',             modeLabel,      avgActive ?? '—', scoreColour(avgActive), '/100', false) +
            cell('',             'Avg Swing',    avgSwing ?? '—',  scoreColour(avgSwing),  '/100', false);
    }

    window.toggleMCSCardFilter = function (filterType) {
        mcsActiveCardFilter = (mcsActiveCardFilter === filterType) ? null : filterType;
        renderMCSSummaryCards();
        renderMCSTable();
    };

    // ── Top 5D Score Accelerators & Rising Leaders Rail ─────────────────────
    window.setMCSAccelMode = function (mode) {
        mcsAccelMode = mode;
        document.querySelectorAll('.mcs-accel-tab').forEach(t => {
            t.classList.toggle('active', t.dataset.accel === mode);
        });
        const rail = document.getElementById('mcs-accel-rail');
        if (rail) rail.scrollLeft = 0;
        renderAcceleratorsStrip();
    };

    function renderAcceleratorsStrip() {
        const rail = document.getElementById('mcs-accel-rail');
        if (!rail) return;
        const sectorVal = document.getElementById('mcs-filter-sector')?.value || 'all';
        const scopedData = (sectorVal && sectorVal !== 'all')
            ? mcsData.filter(s => (s.sector || '').toUpperCase() === String(sectorVal).toUpperCase())
            : mcsData;
        const pool = scopedData.filter(s => getActiveScore(s) !== null);
        if (!pool.length) {
            rail.innerHTML = sectorVal && sectorVal !== 'all'
                ? `<span style="font-size:0.72rem; color:var(--mcs-text-muted);">No scored leaders in ${escHtml(sectorVal)} right now.</span>`
                : '<span style="font-size:0.72rem; color:var(--mcs-text-muted);">Score stocks to surface top 5D velocity movers and RS leaders.</span>';
            return;
        }

        let items = [];
        if (mcsAccelMode === 'velocity') {
            items = [...pool]
                .filter(s => (s.delta_5d || 0) > 0)
                .sort((a, b) => ((b.delta_5d || 0) - (a.delta_5d || 0)) || ((getActiveScore(b) || 0) - (getActiveScore(a) || 0)))
                .slice(0, 8);
        } else if (mcsAccelMode === 'rs') {
            items = [...pool]
                .filter(s => s.rs_blue_dot || (s.mansfield_rs || 0) > 0)
                .sort((a, b) => (Number(b.rs_blue_dot) - Number(a.rs_blue_dot)) || ((b.mansfield_rs || -99) - (a.mansfield_rs || -99)))
                .slice(0, 8);
        } else {
            items = [...pool]
                .filter(s => (s.convergence_count || 0) >= 2)
                .sort((a, b) => ((b.convergence_count || 0) - (a.convergence_count || 0)) || ((getActiveScore(b) || 0) - (getActiveScore(a) || 0)))
                .slice(0, 8);
        }

        if (!items.length) {
            rail.innerHTML = '<span style="font-size:0.72rem; color:var(--mcs-text-muted);">No matching leaders in this bucket right now.</span>';
            return;
        }

        rail.innerHTML = items.map(s => {
            const sc = getActiveScore(s);
            const delta = s.delta_5d || 0;
            const selected = mcsSelectedSymbol === s.symbol ? 'selected' : '';
            const tags = [];
            if (s.ep_active) tags.push('EP');
            if (s.bs_active) tags.push('BS');
            if (s.rrg_favorable) tags.push(s.rrg_quadrant === 'Leading' ? 'LEAD' : 'IMPR');
            if ((s.news_count || 0) > 0) tags.push('NEWS');
            const metricHtml = mcsAccelMode === 'rs'
                ? `<span style="color:#38bdf8;">RS ${(s.mansfield_rs >= 0 ? '+' : '') + Number(s.mansfield_rs || 0).toFixed(1)}%</span>`
                : mcsAccelMode === 'converged'
                    ? `<span style="color:#fbbf24;">${s.convergence_count}x</span>`
                    : `<span style="color:#22c55e;">+${delta} (5D)</span>`;

            return `
                <button type="button" class="mcs-accel-card ${selected}" onclick="window.selectMCSRow('${escHtml(s.symbol)}', '${escHtml(s.exchange || 'NSE')}', true)">
                    <span class="mcs-accel-sym">${escHtml(s.symbol)}</span>
                    <span class="mcs-accel-meta" style="color:${scoreColour(sc)}; font-weight:700;">${sc}</span>
                    <span class="mcs-accel-meta">${metricHtml}</span>
                    ${tags.length ? `<span class="mcs-sig">${tags.slice(0, 2).join('·')}</span>` : ''}
                </button>
            `;
        }).join('');
        syncMcsRails();
    }

    // ── Leaderboard Table ───────────────────────────────────────────────────
    function renderMiniEqualizer(s) {
        if (s.total_score === null || s.total_score === undefined) {
            return '<span style="color:var(--mcs-text-muted);">—</span>';
        }
        const cols = PILLAR_DEFS.map(p => {
            const val = s[p.key] ?? 0;
            const pct = Math.max(8, Math.min(100, Math.round((val / p.max) * 100)));
            const barCol = pct >= 75 ? '#22c55e' : (pct >= 50 ? '#38bdf8' : '#64748b');
            return `
                <div class="mcs-eq-col" title="${p.label}: ${val}/${p.max} (${pct}%)">
                    <div class="mcs-eq-track">
                        <div class="mcs-eq-fill" style="height:${pct}%; background:${barCol};"></div>
                    </div>
                </div>
            `;
        }).join('');
        return `<div class="mcs-eq-bars">${cols}</div>`;
    }

    function renderSignalTags(s) {
        const parts = [];
        if (s.ep_active) parts.push(`<span class="mcs-sig mcs-sig-ep" title="Active Episodic Pivot${s.ep_gap_pct != null ? ' (' + s.ep_gap_pct + '% gap)' : ''}">EP</span>`);
        if (s.bs_active) parts.push(`<span class="mcs-sig mcs-sig-bs" title="Active Bull Snort 200 DMA Accumulation">BS</span>`);
        if (s.rrg_quadrant) {
            const qShort = s.rrg_quadrant === 'Leading' ? 'LEAD' : s.rrg_quadrant === 'Improving' ? 'IMPR' : s.rrg_quadrant === 'Weakening' ? 'WEAK' : 'LAG';
            parts.push(`<span class="mcs-sig ${rrgTagClass(s.rrg_quadrant)}" title="Sector RRG Quadrant: ${escHtml(s.rrg_quadrant)}">${qShort}</span>`);
        }
        if ((s.news_count || 0) > 0) {
            parts.push(`<span class="mcs-sig mcs-sig-news" title="${s.news_count} NSE news stories (${escHtml(s.news_top_catalyst || 'Catalyst')})">NEWS ${s.news_count}</span>`);
        }
        if (s.rs_blue_dot) {
            parts.push(`<span class="mcs-sig mcs-sig-rs" title="52-Week Mansfield RS High (RS Blue Dot)">RS52</span>`);
        }
        if (s.lowest_vol_period === 'Y' || s.lowest_vol_period === 'Q' || s.lowest_vol_period === 'M') {
            const periodLabel = s.lowest_vol_period === 'Y' ? 'Year' : (s.lowest_vol_period === 'Q' ? 'Quarter' : 'Month');
            const rvolNote = s.rvol != null ? ` (RVOL ${Number(s.rvol).toFixed(2)}x)` : '';
            parts.push(`<span class="mcs-sig mcs-sig-dry-tier" title="${escHtml(s.lowest_vol_desc || `Lowest volume on the ${periodLabel}`)}${rvolNote}">${s.lowest_vol_period}*</span>`);
        } else if (s.is_orange_bar) {
            const rvolNote = s.rvol != null ? ` (RVOL ${Number(s.rvol).toFixed(2)}x)` : '';
            parts.push(`<span class="mcs-sig mcs-sig-dry" title="Dry Volume Contraction${rvolNote}">DRY</span>`);
        } else if (s.is_blue_bar) {
            parts.push(`<span class="mcs-sig mcs-sig-ppv" title="Pocket Pivot Volume">PPV</span>`);
        } else if (s.is_green_bar) {
            parts.push(`<span class="mcs-sig mcs-sig-surge" title="High Volume Surge">SURGE</span>`);
        }
        return parts.length ? `<div class="mcs-signals-wrap">${parts.join('')}</div>` : '<span style="color:var(--mcs-text-muted);">—</span>';
    }

    function renderMCSTable() {
        const tbody = document.getElementById('mcs-tbody');
        const countEl = document.getElementById('mcs-results-count');
        if (!tbody) return;

        const sorted = getSortedMCSData();
        if (countEl) {
            const modeTag = mcsMode === 'custom' ? 'Custom Weights' : (mcsMode === 'swing' ? 'Swing Velocity' : 'Classic 5-Pillar');
            countEl.innerHTML = `<strong>${sorted.length}</strong> stocks · ${modeTag} · <span style="color:var(--mcs-text-muted);">J/K navigate · C compare · / search</span>`;
        }

        if (!sorted.length) {
            tbody.innerHTML = `<tr><td colspan="10" style="padding:3.2rem 1.5rem; text-align:center;">
                <div style="display:flex; flex-direction:column; align-items:center; gap:8px;">
                    <div style="font-weight:700; font-size:0.88rem; color:var(--mcs-text);">No Matching Setups</div>
                    <div style="font-size:0.74rem; color:var(--mcs-text-muted); max-width:300px;">Adjust filters or score any NSE symbol on demand from the header bar.</div>
                    <button type="button" class="mcs-btn" onclick="window.resetAllMCSFilters()">Reset Filters</button>
                </div>
            </td></tr>`;
            if (typeof window.syncAstryxTableEnhancements === 'function') window.syncAstryxTableEnhancements('mcs-table');
            updateMCSSortUI();
            return;
        }

        // Auto-select first scored stock on initial load if none selected
        if (!mcsSelectedSymbol && sorted.length > 0 && window.innerWidth >= 1280) {
            const firstScored = sorted.find(x => x.total_score !== null) || sorted[0];
            if (firstScored) {
                mcsSelectedSymbol = firstScored.symbol;
                setTimeout(() => renderDockedInspector(firstScored.symbol, false), 0);
            }
        }

        tbody.innerHTML = sorted.map(s => {
            const activeScore = getActiveScore(s);
            const hasScore = activeScore !== null;
            const scCol = scoreColour(activeScore);
            const isSelected = mcsSelectedSymbol === s.symbol;
            const cmpIdx = mcsCompareSymbols.indexOf(s.symbol);
            const cmpCls = cmpIdx === 0 ? 'pinned-a' : (cmpIdx === 1 ? 'pinned-b' : '');
            const cmpText = cmpIdx === 0 ? 'A' : (cmpIdx === 1 ? 'B' : '');

            const delta = s.delta_5d;
            const velHtml = (delta === null || delta === undefined)
                ? '<span class="mcs-vel-tag mcs-vel-flat">—</span>'
                : delta > 0
                    ? `<span class="mcs-vel-tag mcs-vel-up">+${delta}</span>`
                    : delta < 0
                        ? `<span class="mcs-vel-tag mcs-vel-down">${delta}</span>`
                        : `<span class="mcs-vel-tag mcs-vel-flat">0</span>`;

            const hasMrs = s.mansfield_rs !== undefined && s.mansfield_rs !== null && !Number.isNaN(Number(s.mansfield_rs));
            const mrsVal = hasMrs ? Number(s.mansfield_rs) : null;
            const mrsCol = !hasMrs ? '#64748b' : (mrsVal > 0 ? '#38bdf8' : (mrsVal < 0 ? '#ef4444' : '#94a3b8'));
            const mrsText = hasMrs ? `${mrsVal >= 0 ? '+' : ''}${mrsVal.toFixed(1)}%` : '—';

            const closeLocVal = s.close_loc != null ? Number(s.close_loc) : (s.day_range_pct != null ? s.day_range_pct / 100 : null);
            const clCol = closeLocVal === null ? '#64748b' : (closeLocVal >= 0.7 ? '#22c55e' : (closeLocVal >= 0.45 ? '#f59e0b' : '#ef4444'));
            const chg = s.change != null ? Number(s.change) : null;
            const chgHtml = chg !== null
                ? `<span style="color:${chg >= 0 ? '#22c55e' : '#ef4444'};">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>`
                : '<span style="color:var(--mcs-text-muted);">—</span>';

            const secondaryScore = mcsMode === 'swing'
                ? (s.total_score ?? '—')
                : (s.swing_score ?? '—');

            return `<tr data-symbol="${escHtml(s.symbol)}" class="${isSelected ? 'mcs-row-selected' : ''}" onclick="window.selectMCSRow('${escHtml(s.symbol)}', '${escHtml(s.exchange || 'NSE')}', true)">
                <td style="width:32px; text-align:center;" onclick="event.stopPropagation();">
                    <button type="button" class="mcs-cmp-btn ${cmpCls}" title="Pin to 2-Stock Compare (C)" onclick="window.toggleMCSCompare('${escHtml(s.symbol)}')">${cmpText}</button>
                </td>
                <td>
                    <div class="mcs-sym-cell">
                        <div class="mcs-sym-top">
                            <span class="mcs-sym-name" onclick="event.stopPropagation(); window.selectMCSRow('${escHtml(s.symbol)}', '${escHtml(s.exchange || 'NSE')}', true)">${escHtml(s.symbol)}</span>
                            ${window.NseRisk ? window.NseRisk.renderInlineTags(s.symbol, { maxTags: 2 }) : ''}
                            <button type="button" class="mcs-row-wl-btn ${s.in_watchlist ? 'saved' : ''}" title="${s.in_watchlist ? 'In Watchlist' : 'Add to Watchlist'}" onclick="event.stopPropagation(); window.addMCSStockToWatchlist('${escHtml(s.symbol)}', event)">
                                <i data-lucide="${s.in_watchlist ? 'bookmark-check' : 'bookmark-plus'}" style="width:12px; height:12px;"></i>
                            </button>
                        </div>
                        <span class="mcs-sym-sub">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(s.symbol, { fallbackSector: s.sector || 'NSE Equity' }) : escHtml(s.sector || 'NSE Equity')}${s.is_stale && s.date ? ` <span style="color:#f59e0b; font-family:var(--mcs-mono); font-size:0.62rem;" title="Score calculated on ${escHtml(s.date)} — click Recalc to refresh">· ${escHtml(s.date.slice(5))}</span>` : ''}</span>
                    </div>
                </td>
                <td style="text-align:right; font-family:var(--mcs-mono);">
                    <div style="color:var(--mcs-text); font-weight:600; font-size:0.75rem;">${formatPrice(s.close)}</div>
                    <div style="font-size:0.66rem;">${chgHtml}</div>
                </td>
                <td style="text-align:right;">
                    <span class="mcs-score-val" style="background:${scCol}1f; color:${scCol}; border:1px solid ${scCol}44;">${hasScore ? activeScore : '—'}</span>
                </td>
                <td style="text-align:right; font-family:var(--mcs-mono); font-size:0.74rem; color:var(--mcs-text-secondary);">${secondaryScore}</td>
                <td style="text-align:right;">${velHtml}</td>
                <td style="text-align:right; font-family:var(--mcs-mono); font-weight:600; color:${mrsCol};">${mrsText}</td>
                <td style="text-align:right; font-family:var(--mcs-mono); color:${clCol};">${closeLocVal !== null ? closeLocVal.toFixed(2) : '—'}</td>
                <td style="text-align:center;">${renderMiniEqualizer(s)}</td>
                <td>${renderSignalTags(s)}</td>
            </tr>`;
        }).join('');

        if (window.initIcons) window.initIcons(tbody);
        if (typeof window.syncAstryxTableEnhancements === 'function') window.syncAstryxTableEnhancements('mcs-table');
        updateMCSSortUI();
    }
    window.renderMCSTable = renderMCSTable;

    function updateMCSSortUI() {
        document.querySelectorAll('#mcs-table th[data-sort]').forEach(th => {
            let indicator = th.querySelector('.sort-indicator');
            if (!indicator) {
                indicator = document.createElement('span');
                indicator.className = 'sort-indicator';
                indicator.style.marginLeft = '3px';
                indicator.style.fontSize = '0.6rem';
                th.appendChild(indicator);
            }
            const field = th.getAttribute('data-sort');
            if (field === mcsSortKey) {
                indicator.textContent = mcsSortDir === 1 ? '▲' : '▼';
                th.classList.add('sorted');
            } else {
                indicator.textContent = '';
                th.classList.remove('sorted');
            }
        });
    }

    window.sortMCS = function (key) {
        const actualKey = key === 'active_score'
            ? getActiveScoreField()
            : (key === 'secondary_score' ? (mcsMode === 'swing' ? 'total_score' : 'swing_score') : key);
        if (mcsSortKey === actualKey) mcsSortDir *= -1;
        else { mcsSortKey = actualKey; mcsSortDir = -1; }
        renderMCSTable();
    };

    window.getMcsStockRecord = function (symbol) {
        const sym = String(symbol || '').toUpperCase().replace(/\.(NS|BO)$/i, '').trim();
        if (!sym || !Array.isArray(mcsData)) return null;
        const s = mcsData.find(x => String(x.symbol || '').toUpperCase().replace(/\.(NS|BO)$/i, '') === sym);
        if (!s) return null;
        return {
            symbol: sym,
            ticker: sym,
            close: s.close ?? s.price ?? undefined,
            change: s.change_pct ?? s.day_change_pct ?? undefined,
            sector: s.sector || undefined,
            mkt_cap_cr: s.market_cap_cr ?? undefined,
            relative_volume: s.rvol ?? s.relative_volume ?? undefined
        };
    };

    window.getMcsSelectedSymbol = function () {
        if (mcsSelectedSymbol) return String(mcsSelectedSymbol).toUpperCase().replace(/\.(NS|BO)$/i, '');
        return mcsData.length ? String(mcsData[0].symbol || '').toUpperCase().replace(/\.(NS|BO)$/i, '') : '';
    };

    // ── Row Selection & Docked Split-Pane Inspector ─────────────────────────
    window.selectMCSRow = function (symbol, exchange = 'NSE', openMobile = false) {
        const sym = String(symbol || '').toUpperCase().trim();
        if (!sym) return;
        mcsSelectedSymbol = sym;

        // Fast row highlight update without full DOM re-render if row exists
        document.querySelectorAll('#mcs-tbody tr').forEach(tr => {
            tr.classList.toggle('mcs-row-selected', tr.dataset.symbol === sym);
        });
        document.querySelectorAll('#mcs-accel-rail .mcs-accel-card').forEach(c => {
            const sEl = c.querySelector('.mcs-accel-sym');
            c.classList.toggle('selected', Boolean(sEl && sEl.textContent === sym));
        });

        if (openMobile && window.innerWidth < 1280) {
            const pane = document.getElementById('mcs-inspector-pane');
            const bd = document.getElementById('mcs-mobile-backdrop');
            if (pane) pane.classList.add('mobile-open');
            if (bd) bd.style.display = 'block';
        }

        renderDockedInspector(sym, false, exchange);

        const globalInsp = document.getElementById('astryx-stock-inspector');
        if (globalInsp && globalInsp.classList.contains('open') && typeof window.openAstryxInspector === 'function') {
            window.openAstryxInspector(sym, window.getMcsStockRecord(sym));
        }
    };

    window.closeMobileMCSInspector = function () {
        const pane = document.getElementById('mcs-inspector-pane');
        const bd = document.getElementById('mcs-mobile-backdrop');
        if (pane) pane.classList.remove('mobile-open');
        if (bd) bd.style.display = 'none';
    };

    window.setMCSInspectorTab = function (tab) {
        mcsInspectorTab = tab;
        document.querySelectorAll('.mcs-insp-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tab);
        });
        if (tab === 'compare') {
            renderCompareTab();
        } else if (mcsSelectedSymbol) {
            renderDockedInspector(mcsSelectedSymbol, false);
        }
    };

    function updateCompareTabCounter() {
        const tabBtn = document.getElementById('mcs-tab-compare-btn');
        if (tabBtn) {
            tabBtn.textContent = `Compare (${mcsCompareSymbols.length}/2)`;
        }
    }

    async function ensureSymbolDetail(symbol, exchange = 'NSE', force = false) {
        const sym = symbol.toUpperCase();
        if (!force && mcsDetailCache.has(sym)) {
            return mcsDetailCache.get(sym);
        }
        const res = await fetch(`/api/v1/score/${encodeURIComponent(sym)}?exchange=${encodeURIComponent(exchange)}&_=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        data.custom_score = computeCustomScore(data);
        mcsDetailCache.set(sym, data);

        // Merge back into mcsData
        const idx = mcsData.findIndex(s => s.symbol === sym);
        if (idx !== -1) {
            mcsData[idx] = {
                ...mcsData[idx],
                total_score: data.total_score,
                swing_score: data.swing_score,
                custom_score: computeCustomScore(data),
                technical_score: data.technical_score,
                fundamental_score: data.fundamental_score,
                momentum_score: data.momentum_score,
                institutional_score: data.institutional_score,
                risk_liquidity_score: data.risk_liquidity_score,
                mansfield_rs: data.mansfield_rs ?? mcsData[idx].mansfield_rs,
                rs_blue_dot: data.rs_blue_dot ?? mcsData[idx].rs_blue_dot,
                delta_5d: data.delta_5d ?? mcsData[idx].delta_5d,
                close_loc: data.close_loc ?? mcsData[idx].close_loc,
                day_range_pct: data.day_range_pct ?? mcsData[idx].day_range_pct,
                volume: data.volume ?? mcsData[idx].volume,
                high: data.high ?? mcsData[idx].high,
                low: data.low ?? mcsData[idx].low,
                close: data.close ?? mcsData[idx].close,
                change: data.change ?? mcsData[idx].change,
                sector: data.sector || mcsData[idx].sector,
                ep_active: data.ep_active ?? mcsData[idx].ep_active,
                bs_active: data.bs_active ?? mcsData[idx].bs_active,
                rrg_quadrant: data.rrg_quadrant ?? mcsData[idx].rrg_quadrant,
                rrg_favorable: data.rrg_favorable ?? mcsData[idx].rrg_favorable,
                news_count: data.news_count ?? mcsData[idx].news_count,
                news_headlines: data.news_headlines ?? mcsData[idx].news_headlines,
                convergence_count: data.convergence_count ?? mcsData[idx].convergence_count,
                badges: data.badges || mcsData[idx].badges,
                date: data.date || mcsData[idx].date
            };
        } else {
            mcsData.unshift({ ...data, symbol: sym, exchange: data.exchange || exchange });
        }
        return data;
    }

    function renderRadarSvg(stockA, stockB = null) {
        const cx = 140, cy = 112, R = 68;
        const angles = [-90, -18, 54, 126, 198];
        const axes = PILLAR_DEFS.map((p, i) => ({
            ...p,
            angle: angles[i],
            pctA: Math.min(100, Math.round(((stockA[p.key] ?? 0) / p.max) * 100)),
            pctB: stockB ? Math.min(100, Math.round(((stockB[p.key] ?? 0) / p.max) * 100)) : null
        }));

        const pt = (deg, f) => {
            const rad = (deg * Math.PI) / 180;
            return { x: cx + R * f * Math.cos(rad), y: cy + R * f * Math.sin(rad) };
        };

        const rings = [0.25, 0.5, 0.75, 1].map(f => {
            const pts = axes.map(a => { const c = pt(a.angle, f); return `${c.x.toFixed(1)},${c.y.toFixed(1)}`; }).join(' ');
            return `<polygon points="${pts}" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="1" stroke-dasharray="${f === 1 ? 'none' : '2 2'}"/>`;
        }).join('');

        const spokes = axes.map(a => {
            const o = pt(a.angle, 1);
            return `<line x1="${cx}" y1="${cy}" x2="${o.x.toFixed(1)}" y2="${o.y.toFixed(1)}" stroke="rgba(148,163,184,0.14)" stroke-width="1"/>`;
        }).join('');

        const colA = '#38bdf8';
        const colB = '#f59e0b';

        const polyA = axes.map(a => {
            const c = pt(a.angle, Math.max(0.06, a.pctA / 100));
            return `${c.x.toFixed(1)},${c.y.toFixed(1)}`;
        }).join(' ');

        const dotsA = axes.map(a => {
            const c = pt(a.angle, Math.max(0.06, a.pctA / 100));
            return `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="${colA}" stroke="#0b0f16" stroke-width="1.5"><title>${a.label}: ${stockA[a.key] ?? 0}/${a.max}</title></circle>`;
        }).join('');

        let polyBHtml = '';
        if (stockB) {
            const polyB = axes.map(a => {
                const c = pt(a.angle, Math.max(0.06, (a.pctB || 0) / 100));
                return `${c.x.toFixed(1)},${c.y.toFixed(1)}`;
            }).join(' ');
            const dotsB = axes.map(a => {
                const c = pt(a.angle, Math.max(0.06, (a.pctB || 0) / 100));
                return `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="${colB}" stroke="#0b0f16" stroke-width="1.5"><title>${stockB.symbol} ${a.label}: ${stockB[a.key] ?? 0}/${a.max}</title></circle>`;
            }).join('');
            polyBHtml = `<polygon points="${polyB}" fill="rgba(245,158,11,0.16)" stroke="${colB}" stroke-width="2" stroke-linejoin="round"/>${dotsB}`;
        }

        const labels = axes.map(a => {
            const pos = pt(a.angle, 1.28);
            const anchor = (a.angle > -80 && a.angle < 80) ? 'start' : ((a.angle > 100 || a.angle < -100) ? 'end' : 'middle');
            const valLabel = stockB ? `${stockA[a.key] ?? 0}/${stockB[a.key] ?? 0}` : `${stockA[a.key] ?? 0}/${a.max}`;
            return `<text x="${pos.x.toFixed(1)}" y="${pos.y.toFixed(1)}" fill="#94a3b8" font-size="9" font-weight="600" text-anchor="${anchor}" dominant-baseline="central">${a.label.replace(' & Liquidity', '')} <tspan fill="#f1f5f9" font-family="JetBrains Mono, monospace">${valLabel}</tspan></text>`;
        }).join('');

        return `
            <svg viewBox="0 0 280 222" style="width:100%; height:auto; max-height:192px; overflow:visible;">
                ${rings}
                ${spokes}
                <polygon points="${polyA}" fill="rgba(56,189,248,0.18)" stroke="${colA}" stroke-width="2" stroke-linejoin="round"/>
                ${polyBHtml}
                ${dotsA}
                ${labels}
            </svg>
        `;
    }

    function renderOverviewTabHtml(data) {
        const activeScore = getActiveScore(data) ?? data.total_score ?? 0;
        const scCol = scoreColour(activeScore);
        const circ = 2 * Math.PI * 33;
        const dash = ((Math.min(100, Math.max(0, activeScore)) / 100) * circ).toFixed(1);
        const modeTitle = mcsMode === 'custom' ? 'CUSTOM' : (mcsMode === 'swing' ? 'SWING' : scoreLabel(activeScore).toUpperCase());

        const customScore = computeCustomScore(data);
        const delta = data.delta_5d ?? 0;
        const mrsStr = data.mansfield_rs != null ? `${data.mansfield_rs >= 0 ? '+' : ''}${Number(data.mansfield_rs).toFixed(1)}%` : '—';

        const checklistRoot = typeof data.checklistData === 'string'
            ? (() => { try { return JSON.parse(data.checklistData); } catch { return null; } })()
            : (data.checklistData || data.checklistObj || null);

        const pillarsHtml = PILLAR_DEFS.map(p => {
            const val = data[p.key] ?? 0;
            const pct = Math.min(100, Math.round((val / p.max) * 100));
            const checkBlock = checklistRoot ? checklistRoot[p.checkKey] : null;
            const checks = checkBlock && Array.isArray(checkBlock.checks) ? checkBlock.checks : [];

            const checksHtml = checks.length
                ? checks.map(c => `
                    <div style="display:flex; justify-content:space-between; gap:8px; color:${c.passed ? '#e2e8f0' : '#64748b'};">
                        <span>${c.passed ? '✓' : '·'} ${escHtml(c.label)}</span>
                        <span style="font-family:var(--mcs-mono); flex-shrink:0; color:${c.passed ? '#22c55e' : '#64748b'};">+${c.pointsAwarded}/${c.maxPoints}</span>
                    </div>
                `).join('')
                : '<div style="color:var(--mcs-text-muted);">Loading detailed criteria checklist...</div>';

            return `
                <div class="mcs-pillar-row">
                    <div class="mcs-pillar-head" onclick="window.toggleMcsPillarDetail('${p.key}')">
                        <span style="display:inline-flex; align-items:center; gap:5px; color:var(--mcs-text-secondary); font-weight:600;">
                            <i class="mcs-accordion-arrow-${p.key}" data-lucide="chevron-right" style="width:12px; height:12px; transition:transform 160ms ease;"></i>
                            ${p.label}
                        </span>
                        <span style="font-family:var(--mcs-mono); font-weight:700; color:var(--mcs-text);">${val}<span style="color:var(--mcs-text-muted); font-weight:500;">/${p.max}</span></span>
                    </div>
                    <div class="mcs-pillar-bar-bg" onclick="window.toggleMcsPillarDetail('${p.key}')">
                        <div class="mcs-pillar-bar-fill" style="width:${pct}%; background:${scoreColour(pct)};"></div>
                    </div>
                    <div id="mcs-pillar-detail-${p.key}" class="mcs-pillar-checks" style="display:none;">
                        ${checksHtml}
                    </div>
                </div>
            `;
        }).join('');

        const cleanBadges = (data.badges || []).map(stripEmojis).filter(Boolean);

        return `
            <div class="mcs-card">
                <div class="mcs-hero-score">
                    <div class="mcs-score-donut">
                        <svg width="78" height="78" viewBox="0 0 78 78" style="transform:rotate(-90deg);">
                            <circle cx="39" cy="39" r="33" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="5"/>
                            <circle cx="39" cy="39" r="33" fill="none" stroke="${scCol}" stroke-width="5" stroke-dasharray="${dash} ${circ.toFixed(1)}" stroke-linecap="round"/>
                        </svg>
                        <div class="mcs-score-donut-inner">
                            <span class="mcs-score-donut-num" style="color:${scCol};">${activeScore}</span>
                            <span class="mcs-score-donut-lbl" style="color:${scCol};">${modeTitle}</span>
                        </div>
                    </div>
                    <div class="mcs-hero-metrics">
                        <div class="mcs-mini-stat">
                            <div class="mcs-mini-stat-k">Classic / Swing</div>
                            <div class="mcs-mini-stat-v">${data.total_score ?? '—'} <span style="color:var(--mcs-text-muted); font-weight:500;">/</span> <span style="color:#fbbf24;">${data.swing_score ?? '—'}</span></div>
                        </div>
                        <div class="mcs-mini-stat">
                            <div class="mcs-mini-stat-k">5D Velocity</div>
                            <div class="mcs-mini-stat-v" style="color:${delta > 0 ? '#22c55e' : (delta < 0 ? '#ef4444' : '#94a3b8')};">${delta > 0 ? '+' : ''}${delta} pts</div>
                        </div>
                        <div class="mcs-mini-stat">
                            <div class="mcs-mini-stat-k">Mansfield RS</div>
                            <div class="mcs-mini-stat-v" style="color:${(data.mansfield_rs || 0) >= 0 ? '#38bdf8' : '#ef4444'};">${mrsStr}${data.rs_blue_dot ? ' · 52W' : ''}</div>
                        </div>
                        <div class="mcs-mini-stat">
                            <div class="mcs-mini-stat-k">${mcsMode === 'custom' ? 'Custom Score' : 'Close Loc'}</div>
                            <div class="mcs-mini-stat-v">${mcsMode === 'custom' ? (customScore ?? '—') : (data.close_loc != null ? Number(data.close_loc).toFixed(2) : '—')}</div>
                        </div>
                    </div>
                </div>
                <div style="margin-top:8px; display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;">
                    ${renderSignalTags(data)}
                    ${cleanBadges.length ? `<span style="font-size:0.65rem; color:var(--mcs-text-muted);">${escHtml(cleanBadges.slice(0, 3).join(' · '))}</span>` : ''}
                </div>
            </div>

            <div class="mcs-card">
                <div class="mcs-card-head">
                    <span class="mcs-card-title">5-Pillar Profile</span>
                    <span style="font-size:0.66rem; color:var(--mcs-text-muted);">Click any pillar to audit rules</span>
                </div>
                ${renderRadarSvg(data)}
                <div style="margin-top:4px;">${pillarsHtml}</div>
            </div>

            <div class="mcs-card">
                <div class="mcs-card-head">
                    <span class="mcs-card-title">30-Day Score Trajectory</span>
                    <span id="mcs-hist-badge" style="font-family:var(--mcs-mono); font-size:0.68rem; color:var(--mcs-text-secondary);">Loading...</span>
                </div>
                <div id="mcs-hist-svg-container" style="height:56px; display:flex; align-items:center; justify-content:center;">
                    <span style="font-size:0.7rem; color:var(--mcs-text-muted);">Fetching history...</span>
                </div>
            </div>
        `;
    }

    window.renderMCSFundamentals = function (data, symbol) {
        const fData = data.fundamentals_data || {};
        const fDetails = data.fundamental_details || {};
        const iDetails = data.institutional_details || {};
        const ratios = fData.ratios || {};
        const quarters = fData.quarters || [];
        const shareholding = fData.shareholding || [];
        const prosCons = fData.pros_cons || {};
        const derived = fData.derived_metrics || {};

        const pe = ratios.stock_pe ?? fDetails.pe ?? '—';
        const roce = ratios.roce_pct ?? fDetails.roce ?? '—';
        const roe = ratios.roe_pct ?? fDetails.roe ?? '—';
        const de = fDetails.de ?? ratios.debt_to_equity ?? '—';
        const mcapNum = ratios.market_cap_cr ?? fDetails.market_cap_cr ?? null;
        const marketCap = mcapNum ? `₹${Number(mcapNum).toLocaleString('en-IN')} Cr` : '—';
        const profitYoY = derived.latest_net_profit_yoy_pct ?? fDetails.profit_growth_yoy ?? null;
        const salesYoY = derived.latest_sales_yoy_pct ?? fDetails.sales_growth_yoy ?? null;
        const opm = derived.latest_opm_pct ?? fDetails.opm ?? null;

        const latestSh = shareholding.length ? shareholding[shareholding.length - 1] : {};
        const promPct = iDetails.promoterPct ?? latestSh.promoters_pct ?? null;
        const fiiPct = iDetails.fiiPct ?? latestSh.fii_pct ?? null;
        const diiPct = iDetails.diiPct ?? latestSh.dii_pct ?? null;
        const instTotal = (fiiPct != null && diiPct != null) ? (Number(fiiPct) + Number(diiPct)).toFixed(1) : (iDetails.instPct ?? null);
        const fiiDiiDelta = iDetails.fiiDiiDelta ?? latestSh.institutional_change_qoq ?? null;

        const qtrsHtml = quarters.length ? `
            <div class="mcs-card">
                <div class="mcs-card-head">
                    <span class="mcs-card-title">Quarterly Results (Last 4Q)</span>
                    <span style="font-size:0.65rem; color:var(--mcs-text-muted);">₹ Cr</span>
                </div>
                <table class="mcs-cmp-table">
                    <thead>
                        <tr>
                            <th style="text-align:left;">Quarter</th>
                            <th style="text-align:right;">Sales</th>
                            <th style="text-align:right;">Profit</th>
                            <th style="text-align:right;">OPM</th>
                            <th style="text-align:right;">YoY</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${quarters.slice(-4).map(q => {
                            const g = q.profit_growth_yoy_pct;
                            const gCol = g != null ? (g >= 15 ? '#22c55e' : (g > 0 ? '#38bdf8' : '#ef4444')) : '#64748b';
                            return `<tr>
                                <td style="font-weight:600; color:var(--mcs-text);">${escHtml(q.quarter_name)}</td>
                                <td style="text-align:right; font-family:var(--mcs-mono);">${(q.sales_cr || 0).toLocaleString('en-IN')}</td>
                                <td style="text-align:right; font-family:var(--mcs-mono); font-weight:600;">${(q.net_profit_cr || 0).toLocaleString('en-IN')}</td>
                                <td style="text-align:right; font-family:var(--mcs-mono);">${q.opm_pct != null ? q.opm_pct + '%' : '—'}</td>
                                <td style="text-align:right; font-family:var(--mcs-mono); font-weight:700; color:${gCol};">${g != null ? (g > 0 ? '+' : '') + Number(g).toFixed(1) + '%' : '—'}</td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        ` : '';

        const pros = prosCons.pros || [];
        const cons = prosCons.cons || [];

        return `
            <div class="mcs-card">
                <div class="mcs-card-head">
                    <span class="mcs-card-title">Financial Ratios (Screener.in)</span>
                    <a href="https://www.screener.in/company/${encodeURIComponent(symbol)}/consolidated/" target="_blank" rel="noopener noreferrer" style="font-size:0.68rem; color:var(--mcs-accent); text-decoration:none; font-weight:600;">Screener.in ↗</a>
                </div>
                <div style="display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px;">
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">Market Cap · P/E</div><div class="mcs-mini-stat-v">${marketCap} <span style="color:var(--mcs-text-muted); font-weight:500;">· ${pe}x</span></div></div>
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">ROCE · ROE</div><div class="mcs-mini-stat-v" style="color:${Number(roce) >= 15 ? '#22c55e' : '#f1f5f9'};">${roce !== '—' ? roce + '%' : '—'} <span style="color:var(--mcs-text-muted); font-weight:500;">· ${roe !== '—' ? roe + '%' : '—'}</span></div></div>
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">Debt / Equity · OPM</div><div class="mcs-mini-stat-v">${de} <span style="color:var(--mcs-text-muted); font-weight:500;">· ${opm != null ? opm + '%' : '—'}</span></div></div>
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">Profit · Sales YoY</div><div class="mcs-mini-stat-v" style="color:${profitYoY >= 15 ? '#22c55e' : '#f1f5f9'};">${profitYoY != null ? (profitYoY > 0 ? '+' : '') + Number(profitYoY).toFixed(1) + '%' : '—'} <span style="color:var(--mcs-text-muted); font-weight:500;">· ${salesYoY != null ? (salesYoY > 0 ? '+' : '') + Number(salesYoY).toFixed(1) + '%' : '—'}</span></div></div>
                </div>
            </div>

            <div class="mcs-card">
                <div class="mcs-card-head">
                    <span class="mcs-card-title">Shareholding & Institutional Stake</span>
                    ${fiiDiiDelta != null ? `<span class="mcs-sig ${fiiDiiDelta >= 0 ? 'mcs-sig-lead' : 'mcs-sig-lag'}">${fiiDiiDelta > 0 ? '+' : ''}${Number(fiiDiiDelta).toFixed(2)}% QoQ</span>` : ''}
                </div>
                <div style="display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; text-align:center;">
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">Promoter</div><div class="mcs-mini-stat-v">${promPct != null ? promPct + '%' : '—'}</div></div>
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">FII</div><div class="mcs-mini-stat-v" style="color:#38bdf8;">${fiiPct != null ? fiiPct + '%' : '—'}</div></div>
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">DII</div><div class="mcs-mini-stat-v" style="color:#c084fc;">${diiPct != null ? diiPct + '%' : '—'}</div></div>
                    <div class="mcs-mini-stat"><div class="mcs-mini-stat-k">Inst Total</div><div class="mcs-mini-stat-v" style="color:#22c55e;">${instTotal != null ? instTotal + '%' : '—'}</div></div>
                </div>
            </div>

            ${qtrsHtml}

            ${(pros.length || cons.length) ? `
                <div class="mcs-card">
                    ${pros.length ? `<div class="mcs-card-title" style="color:#22c55e; margin-bottom:5px;">Strengths</div><div style="display:flex; flex-direction:column; gap:3px; font-size:0.72rem; color:var(--mcs-text-secondary); margin-bottom:8px;">${pros.slice(0, 3).map(p => `<div>· ${escHtml(p)}</div>`).join('')}</div>` : ''}
                    ${cons.length ? `<div class="mcs-card-title" style="color:#f59e0b; margin-bottom:5px;">Cautions</div><div style="display:flex; flex-direction:column; gap:3px; font-size:0.72rem; color:#fcd34d;">${cons.slice(0, 3).map(c => `<div>· ${escHtml(c)}</div>`).join('')}</div>` : ''}
                </div>
            ` : ''}
        `;
    };

    function renderAiAndNewsTabHtml(data, symbol) {
        const headlines = Array.isArray(data.news_headlines) ? data.news_headlines : [];
        const newsHtml = headlines.length
            ? headlines.map(h => `
                <div class="mcs-news-item">
                    <a class="mcs-news-title" href="${escHtml(h.url || '#')}" target="_blank" rel="noopener noreferrer">${escHtml(h.title)}</a>
                    <div class="mcs-news-meta">
                        <span class="mcs-sig mcs-sig-news">${escHtml(h.catalystType || 'Catalyst')}</span>
                        <span style="color:${h.sentiment === 'bullish' ? '#22c55e' : (h.sentiment === 'bearish' ? '#ef4444' : '#94a3b8')}; text-transform:uppercase;">${escHtml(h.sentiment || 'neutral')}</span>
                        <span>· ${escHtml(h.sourceName || 'NSE Wire')}</span>
                        ${h.pubDate ? `<span>· ${formatTimeAgo(h.pubDate)}</span>` : ''}
                    </div>
                </div>
            `).join('')
            : '<div style="font-size:0.74rem; color:var(--mcs-text-muted);">No matched NSE Newsdesk catalysts in the past 72 hours.</div>';

        return `
            <div class="mcs-card">
                <div class="mcs-card-head">
                    <span class="mcs-card-title">AI Setup Synthesis</span>
                    <button type="button" id="mcs-ai-refresh-btn" class="mcs-btn" style="padding:2px 7px; font-size:0.66rem;">Re-run</button>
                </div>
                <div id="mcs-ai-loading" style="font-size:0.74rem; color:var(--mcs-text-muted); padding:6px 0;">Synthesizing multi-pillar institutional thesis for ${escHtml(symbol)}...</div>
                <div id="mcs-ai-content" style="display:none; font-size:0.76rem; line-height:1.48; color:var(--mcs-text-secondary);"></div>
            </div>

            <div class="mcs-card">
                <div class="mcs-card-head">
                    <span class="mcs-card-title">Matched NSE Newsdesk Catalysts (72h)</span>
                    <span style="font-family:var(--mcs-mono); font-size:0.66rem; color:var(--mcs-text-muted);">${headlines.length} stories</span>
                </div>
                ${newsHtml}
            </div>
        `;
    }

    async function hydrateHistorySparkline(symbol) {
        const svgCont = document.getElementById('mcs-hist-svg-container');
        const badgeEl = document.getElementById('mcs-hist-badge');
        if (!svgCont) return;

        try {
            let histRes = mcsHistoryCache.get(symbol);
            if (!histRes) {
                const r = await fetch(`/api/v1/score/history/${encodeURIComponent(symbol)}`);
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                histRes = await r.json();
                mcsHistoryCache.set(symbol, histRes);
            }
            if (mcsSelectedSymbol !== symbol) return;

            const hist = histRes && histRes.success && Array.isArray(histRes.history) ? histRes.history : [];
            if (!hist.length) {
                if (badgeEl) badgeEl.textContent = 'No history yet';
                svgCont.innerHTML = '<span style="font-size:0.7rem; color:var(--mcs-text-muted);">Run daily scans to build score history</span>';
                return;
            }
            const scores = hist.map(h => h.total_score);
            const first = scores[0];
            const last = scores[scores.length - 1];
            const diff = last - first;
            const col = diff >= 0 ? '#22c55e' : '#ef4444';
            if (badgeEl) {
                badgeEl.style.color = col;
                badgeEl.textContent = `${last} (${diff >= 0 ? '+' : ''}${diff} in ${hist.length}d)`;
            }
            const minS = Math.min(...scores, 30) - 5;
            const maxS = Math.max(...scores, 95) + 5;
            const range = maxS - minS || 1;
            const W = 320, H = 48;
            const pts = scores.map((s, idx) => {
                const x = (idx / Math.max(1, scores.length - 1)) * W;
                const y = H - ((s - minS) / range) * H;
                return `${x.toFixed(1)},${y.toFixed(1)}`;
            }).join(' ');
            svgCont.innerHTML = `
                <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:100%; overflow:visible;">
                    <polygon points="0,${H} ${pts} ${W},${H}" fill="${col}18"/>
                    <polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
            `;
        } catch {
            if (badgeEl) badgeEl.textContent = 'Unavailable';
            if (svgCont) svgCont.innerHTML = '<span style="font-size:0.7rem; color:var(--mcs-text-muted);">History unavailable</span>';
        }
    }

    async function hydrateAiSynthesis(symbol, exchange = 'NSE', force = false) {
        const loadingEl = document.getElementById('mcs-ai-loading');
        const contentEl = document.getElementById('mcs-ai-content');
        const refreshBtn = document.getElementById('mcs-ai-refresh-btn');
        if (refreshBtn) refreshBtn.onclick = () => hydrateAiSynthesis(symbol, exchange, true);
        if (!loadingEl || !contentEl) return;

        loadingEl.style.display = 'block';
        contentEl.style.display = 'none';

        try {
            let aiRes = !force ? mcsAiCache.get(symbol) : null;
            if (!aiRes) {
                const r = await fetch(`/api/v1/score/${encodeURIComponent(symbol)}/ai_summary?exchange=${encodeURIComponent(exchange)}${force ? '&refresh=true&force=true' : ''}`);
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                aiRes = await r.json();
                mcsAiCache.set(symbol, aiRes);
            }
            if (mcsSelectedSymbol !== symbol) return;
            loadingEl.style.display = 'none';
            if (!aiRes || !aiRes.success) {
                contentEl.innerHTML = '<span style="color:var(--mcs-text-muted);">AI synthesis unavailable.</span>';
                contentEl.style.display = 'block';
                return;
            }
            const confCol = String(aiRes.catalyst_confidence || '').toLowerCase() === 'high' ? '#22c55e' : '#f59e0b';
            const flags = (aiRes.red_flags || []).filter(rf => rf && !rf.toLowerCase().includes('pristine') && !rf.toLowerCase().includes('none'));
            const agents = aiRes.agent_opinions || {};
            const agentRows = [
                { k: 'TECH', v: agents.Technical_Analyst || agents.technical_agent },
                { k: 'FUND', v: agents.Fundamental_Analyst || agents.fundamental_agent },
                { k: 'RISK', v: agents.Risk_Manager || agents.risk_agent }
            ].filter(a => a.v);

            const modelLabel = aiRes.model_used
                ? `<div style="font-size:0.64rem; color:var(--mcs-text-muted); margin-bottom:6px; font-family:var(--mcs-mono);">Engine: ${escHtml(aiRes.model_used)}</div>`
                : '';

            contentEl.innerHTML = `
                ${modelLabel}
                <p style="margin:0 0 10px; color:var(--mcs-text); font-weight:500;">${escHtml(aiRes.executive_summary || '')}</p>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-bottom:10px;">
                    <div class="mcs-mini-stat">
                        <div class="mcs-mini-stat-k">Catalyst Confidence</div>
                        <div class="mcs-mini-stat-v" style="color:${confCol};">${escHtml(aiRes.catalyst_confidence || 'Moderate')}</div>
                    </div>
                    <div class="mcs-mini-stat">
                        <div class="mcs-mini-stat-k">Setup Bias</div>
                        <div class="mcs-mini-stat-v" style="color:var(--mcs-accent);">${escHtml(aiRes.trader_bias || 'Buy on Dips')}</div>
                    </div>
                </div>
                ${flags.length ? `
                    <div style="background:rgba(245,158,11,0.08); border:1px solid rgba(245,158,11,0.24); border-radius:5px; padding:7px 9px; margin-bottom:10px; font-size:0.71rem; color:#fcd34d;">
                        <div style="font-weight:700; text-transform:uppercase; font-size:0.64rem; margin-bottom:3px;">Risk Radar</div>
                        ${flags.map(f => `<div>· ${escHtml(f)}</div>`).join('')}
                    </div>
                ` : `
                    <div style="background:rgba(34,197,94,0.08); border:1px solid rgba(34,197,94,0.24); border-radius:5px; padding:6px 9px; margin-bottom:10px; font-size:0.71rem; color:#4ade80;">
                        Clean risk profile — no operational or technical red flags detected.
                    </div>
                `}
                ${agentRows.length ? `
                    <div style="display:flex; flex-direction:column; gap:5px;">
                        ${agentRows.map(a => `
                            <div style="display:flex; gap:7px; align-items:flex-start; background:var(--mcs-surface); border:1px solid var(--mcs-border); border-radius:5px; padding:6px 8px; font-size:0.71rem;">
                                <span class="mcs-sig">${a.k}</span>
                                <span style="color:var(--mcs-text-secondary); line-height:1.38;">${escHtml(a.v)}</span>
                            </div>
                        `).join('')}
                    </div>
                ` : ''}
            `;
            contentEl.style.display = 'block';
        } catch {
            loadingEl.textContent = 'AI synthesis temporarily offline.';
        }
    }

    async function renderDockedInspector(symbol, forceRefresh = false, exchange = 'NSE') {
        const sym = String(symbol || '').toUpperCase().trim();
        if (!sym) return;

        const symEl = document.getElementById('mcs-insp-symbol');
        const priceEl = document.getElementById('mcs-insp-price');
        const chgEl = document.getElementById('mcs-insp-chg');
        const metaEl = document.getElementById('mcs-insp-meta');
        const bodyEl = document.getElementById('mcs-insp-body');
        const pinBtn = document.getElementById('mcs-insp-compare-btn');

        const baseRow = mcsData.find(s => s.symbol === sym) || { symbol: sym, exchange };
        const cachedDetail = !forceRefresh ? mcsDetailCache.get(sym) : null;
        const previewData = cachedDetail ? { ...baseRow, ...cachedDetail } : baseRow;

        if (symEl) symEl.textContent = sym;
        if (priceEl) priceEl.textContent = formatPrice(previewData.close);
        if (chgEl) {
            const c = previewData.change != null ? Number(previewData.change) : null;
            chgEl.textContent = c != null ? `${c >= 0 ? '+' : ''}${c.toFixed(2)}%` : '';
            chgEl.style.color = c != null ? (c >= 0 ? '#22c55e' : '#ef4444') : '#94a3b8';
        }
        if (metaEl) {
            metaEl.textContent = `${previewData.sector || 'NSE Equity'} · ${previewData.date ? 'As of ' + previewData.date : 'Live Quote'}`;
        }
        if (pinBtn) {
            const isPinned = mcsCompareSymbols.includes(sym);
            pinBtn.classList.toggle('mcs-btn-active', isPinned);
            pinBtn.textContent = isPinned ? 'Pinned' : '+ Compare';
            pinBtn.onclick = () => window.toggleMCSCompare(sym);
        }

        wireInspectorFooterActions(sym, exchange);

        if (mcsInspectorTab === 'compare') {
            renderCompareTab();
            return;
        }

        // Immediate optimistic render from row/cache
        if (bodyEl) {
            if (mcsInspectorTab === 'overview') bodyEl.innerHTML = renderOverviewTabHtml(previewData);
            else if (mcsInspectorTab === 'fundamentals') bodyEl.innerHTML = window.renderMCSFundamentals(previewData, sym);
            else if (mcsInspectorTab === 'ai') bodyEl.innerHTML = renderAiAndNewsTabHtml(previewData, sym);
            if (window.initIcons) window.initIcons(bodyEl);
        }

        // Fetch full live detail (checklist + Screener.in fundamentals + cross-engine) if not cached or forced
        if (!cachedDetail || forceRefresh) {
            try {
                const detail = await ensureSymbolDetail(sym, exchange, forceRefresh);
                if (mcsSelectedSymbol !== sym) return;
                const merged = { ...baseRow, ...detail };
                if (priceEl) priceEl.textContent = formatPrice(merged.close);
                if (metaEl) metaEl.textContent = `${merged.sector || 'NSE Equity'} · As of ${merged.date || 'Today'}`;
                if (bodyEl && mcsInspectorTab !== 'compare') {
                    if (mcsInspectorTab === 'overview') bodyEl.innerHTML = renderOverviewTabHtml(merged);
                    else if (mcsInspectorTab === 'fundamentals') bodyEl.innerHTML = window.renderMCSFundamentals(merged, sym);
                    else if (mcsInspectorTab === 'ai') bodyEl.innerHTML = renderAiAndNewsTabHtml(merged, sym);
                    if (window.initIcons) window.initIcons(bodyEl);
                }
                renderMCSSummaryCards();
                renderMCSTable();
                updateMCSBadge();
            } catch (err) {
                console.warn('[MCS] Detail fetch notice:', err);
            }
        }

        if (mcsInspectorTab === 'overview') {
            hydrateHistorySparkline(sym);
        } else if (mcsInspectorTab === 'ai') {
            hydrateAiSynthesis(sym, exchange, false);
        }
    }

    window.getMCSStockRecord = function (symbol) {
        const sym = String(symbol || '').replace(/^NSE:/i, '').replace(/\.NS$/i, '').trim().toUpperCase();
        if (!sym) return null;
        const base = mcsData.find(s => s.symbol === sym) || null;
        const det = mcsDetailCache.get(sym) || null;
        if (!base && !det) return null;
        return { ...(base || {}), ...(det || {}), symbol: sym };
    };

    window.addMCSStockToWatchlist = async function (symbol, evt) {
        const sym = String(symbol || '').toUpperCase().trim();
        if (!sym) return;
        try {
            if (typeof window.addToWatchlist === 'function') {
                await window.addToWatchlist(sym, evt);
            }
            const row = mcsData.find(s => s.symbol === sym);
            if (row) row.in_watchlist = true;
            const det = mcsDetailCache.get(sym);
            if (det) det.in_watchlist = true;
            renderMCSTable();
            if (mcsSelectedSymbol === sym) {
                const wlBtn = document.getElementById('mcs-foot-watchlist');
                if (wlBtn) {
                    wlBtn.textContent = 'Saved';
                    wlBtn.classList.add('mcs-btn-active');
                }
            }
        } catch {}
    };

    function wireInspectorFooterActions(symbol, exchange) {
        const sym = String(symbol || '').toUpperCase().trim();
        const tradeBtn = document.getElementById('mcs-foot-trade');
        const chartBtn = document.getElementById('mcs-foot-chart');
        const wlBtn = document.getElementById('mcs-foot-watchlist');
        const recalcBtn = document.getElementById('mcs-foot-recalc');

        if (tradeBtn) {
            tradeBtn.onclick = () => {
                if (typeof window.openTradeDrawer === 'function') window.openTradeDrawer(sym);
            };
        }
        if (chartBtn) {
            chartBtn.onclick = () => {
                if (typeof window.openTradingView === 'function') {
                    window.openTradingView(`${sym}.NS`, { forceInApp: true, sameTab: true });
                }
            };
        }
        if (wlBtn) {
            const cur = window.getMCSStockRecord(sym);
            const saved = Boolean(cur && cur.in_watchlist);
            wlBtn.textContent = saved ? 'Saved' : 'Watchlist';
            wlBtn.classList.toggle('mcs-btn-active', saved);
            wlBtn.onclick = (e) => {
                window.addMCSStockToWatchlist(sym, e);
            };
        }
        if (recalcBtn) {
            recalcBtn.onclick = async () => {
                recalcBtn.disabled = true;
                try {
                    mcsHistoryCache.delete(sym);
                    mcsAiCache.delete(sym);
                    await renderDockedInspector(sym, true, exchange);
                    if (window.fetchSectorMomentum) window.fetchSectorMomentum(false);
                    if (typeof showToast === 'function') showToast(`Recalculated live MCS for ${sym}`, 'success');
                } finally {
                    recalcBtn.disabled = false;
                }
            };
        }
    }

    // ── Side-by-Side 2-Stock Comparison ─────────────────────────────────────
    window.toggleMCSCompare = function (symbol) {
        const sym = String(symbol || '').toUpperCase().trim();
        if (!sym) return;
        const idx = mcsCompareSymbols.indexOf(sym);
        if (idx !== -1) {
            mcsCompareSymbols.splice(idx, 1);
        } else {
            if (mcsCompareSymbols.length >= 2) {
                mcsCompareSymbols.shift();
            }
            mcsCompareSymbols.push(sym);
        }
        updateCompareTabCounter();
        renderMCSTable();

        if (mcsCompareSymbols.length === 2) {
            window.setMCSInspectorTab('compare');
            if (window.innerWidth < 1280) {
                const pane = document.getElementById('mcs-inspector-pane');
                const bd = document.getElementById('mcs-mobile-backdrop');
                if (pane) pane.classList.add('mobile-open');
                if (bd) bd.style.display = 'block';
            }
        } else if (mcsInspectorTab === 'compare') {
            renderCompareTab();
        } else if (mcsSelectedSymbol === sym) {
            const pinBtn = document.getElementById('mcs-insp-compare-btn');
            if (pinBtn) {
                const pinned = mcsCompareSymbols.includes(sym);
                pinBtn.classList.toggle('mcs-btn-active', pinned);
                pinBtn.textContent = pinned ? 'Pinned' : '+ Compare';
            }
        }
    };

    window.clearMCSCompare = function () {
        mcsCompareSymbols = [];
        updateCompareTabCounter();
        renderMCSTable();
        if (mcsInspectorTab === 'compare') renderCompareTab();
    };

    async function renderCompareTab() {
        const bodyEl = document.getElementById('mcs-insp-body');
        if (!bodyEl) return;

        if (mcsCompareSymbols.length < 2) {
            const pinnedTag = mcsCompareSymbols.length === 1
                ? `<div style="margin-top:6px; font-family:var(--mcs-mono); font-size:0.76rem; color:var(--mcs-accent);">Pinned Slot A: ${escHtml(mcsCompareSymbols[0])} — select 1 more stock</div>`
                : '';
            bodyEl.innerHTML = `
                <div class="mcs-card" style="text-align:center; padding:24px 14px;">
                    <div style="font-size:0.86rem; font-weight:700; color:var(--mcs-text);">Side-by-Side 2-Stock Comparison</div>
                    <div style="font-size:0.74rem; color:var(--mcs-text-muted); margin-top:6px; line-height:1.45;">
                        Click the Compare checkbox (left column) on any two stocks in the leaderboard, or press <span class="mcs-kbd">C</span> while scanning.
                    </div>
                    ${pinnedTag}
                </div>
            `;
            return;
        }

        const [symA, symB] = mcsCompareSymbols;
        bodyEl.innerHTML = `<div class="mcs-card" style="text-align:center; padding:24px 12px; font-size:0.76rem; color:var(--mcs-text-muted);">Loading 5-pillar &amp; Screener.in comparison for ${escHtml(symA)} vs ${escHtml(symB)}...</div>`;

        try {
            const [detA, detB] = await Promise.all([
                ensureSymbolDetail(symA, 'NSE', false),
                ensureSymbolDetail(symB, 'NSE', false)
            ]);
            if (mcsInspectorTab !== 'compare') return;

            const rowA = { ...(mcsData.find(s => s.symbol === symA) || {}), ...detA };
            const rowB = { ...(mcsData.find(s => s.symbol === symB) || {}), ...detB };

            const cmpRow = (label, valA, valB, fmt = (v) => v ?? '—', higherBetter = true) => {
                const nA = typeof valA === 'number' && Number.isFinite(valA) ? valA : null;
                const nB = typeof valB === 'number' && Number.isFinite(valB) ? valB : null;
                const winA = nA !== null && nB !== null && nA !== nB && (higherBetter ? nA > nB : nA < nB);
                const winB = nA !== null && nB !== null && nA !== nB && (higherBetter ? nB > nA : nB < nA);
                return `<tr>
                    <td style="color:var(--mcs-text-secondary);">${label}</td>
                    <td style="text-align:right; font-family:var(--mcs-mono);" class="${winA ? 'mcs-cmp-win' : ''}">${fmt(valA)}</td>
                    <td style="text-align:right; font-family:var(--mcs-mono);" class="${winB ? 'mcs-cmp-win' : ''}">${fmt(valB)}</td>
                </tr>`;
            };

            const fA = rowA.fundamental_details || {};
            const fB = rowB.fundamental_details || {};
            const iA = rowA.institutional_details || {};
            const iB = rowB.institutional_details || {};

            bodyEl.innerHTML = `
                <div class="mcs-card">
                    <div class="mcs-card-head">
                        <div style="display:flex; align-items:center; gap:10px; font-family:var(--mcs-mono); font-size:0.74rem; font-weight:700;">
                            <span style="color:#38bdf8;">A · ${escHtml(symA)}</span>
                            <span style="color:var(--mcs-text-muted);">vs</span>
                            <span style="color:#f59e0b;">B · ${escHtml(symB)}</span>
                        </div>
                        <button type="button" class="mcs-btn" style="padding:2px 7px; font-size:0.66rem;" onclick="window.clearMCSCompare()">Clear</button>
                    </div>
                    ${renderRadarSvg(rowA, rowB)}
                </div>

                <div class="mcs-card">
                    <div class="mcs-card-head"><span class="mcs-card-title">Scores &amp; 5-Pillar Delta</span></div>
                    <table class="mcs-cmp-table">
                        <thead>
                            <tr>
                                <th style="text-align:left;">Metric</th>
                                <th style="text-align:right; color:#38bdf8;">${escHtml(symA)}</th>
                                <th style="text-align:right; color:#f59e0b;">${escHtml(symB)}</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${cmpRow('MCS Classic', rowA.total_score, rowB.total_score)}
                            ${cmpRow('Swing Score', rowA.swing_score, rowB.swing_score)}
                            ${mcsMode === 'custom' ? cmpRow('Custom Score', computeCustomScore(rowA), computeCustomScore(rowB)) : ''}
                            ${cmpRow('5D Velocity', rowA.delta_5d, rowB.delta_5d, v => v != null ? (v > 0 ? '+' + v : String(v)) : '—')}
                            ${cmpRow('Mansfield RS', rowA.mansfield_rs, rowB.mansfield_rs, v => v != null ? (v >= 0 ? '+' : '') + Number(v).toFixed(1) + '%' : '—')}
                            ${cmpRow('Technical /30', rowA.technical_score, rowB.technical_score)}
                            ${cmpRow('Fundamental /25', rowA.fundamental_score, rowB.fundamental_score)}
                            ${cmpRow('Momentum /20', rowA.momentum_score, rowB.momentum_score)}
                            ${cmpRow('Institutional /15', rowA.institutional_score, rowB.institutional_score)}
                            ${cmpRow('Risk & Liq /10', rowA.risk_liquidity_score, rowB.risk_liquidity_score)}
                        </tbody>
                    </table>
                </div>

                <div class="mcs-card">
                    <div class="mcs-card-head"><span class="mcs-card-title">Fundamentals &amp; Signals</span></div>
                    <table class="mcs-cmp-table">
                        <tbody>
                            ${cmpRow('Stock P/E', fA.pe, fB.pe, v => v != null ? v + 'x' : '—', false)}
                            ${cmpRow('ROCE %', fA.roce, fB.roce, v => v != null ? v + '%' : '—')}
                            ${cmpRow('ROE %', fA.roe, fB.roe, v => v != null ? v + '%' : '—')}
                            ${cmpRow('Debt / Equity', fA.de, fB.de, v => v != null ? v : '—', false)}
                            ${cmpRow('Profit YoY %', fA.profit_growth_yoy, fB.profit_growth_yoy, v => v != null ? (v > 0 ? '+' : '') + v + '%' : '—')}
                            ${cmpRow('Sales YoY %', fA.sales_growth_yoy, fB.sales_growth_yoy, v => v != null ? (v > 0 ? '+' : '') + v + '%' : '—')}
                            ${cmpRow('Inst Stake %', iA.instPct, iB.instPct, v => v != null ? v + '%' : '—')}
                            ${cmpRow('Convergence', rowA.convergence_count || 0, rowB.convergence_count || 0, v => `${v} engines`)}
                            <tr>
                                <td style="color:var(--mcs-text-secondary);">RRG Sector</td>
                                <td style="text-align:right; font-family:var(--mcs-mono);">${escHtml(rowA.rrg_quadrant || '—')}</td>
                                <td style="text-align:right; font-family:var(--mcs-mono);">${escHtml(rowB.rrg_quadrant || '—')}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            `;
        } catch (err) {
            bodyEl.innerHTML = `<div class="mcs-card" style="color:#ef4444; font-size:0.76rem;">Failed to load comparison: ${escHtml(err.message)}</div>`;
        }
    }

    // ── On-Demand Instant Single-Symbol NSE Scorer ──────────────────────────
    window.scoreSingleMCSTicker = async function (evt) {
        if (evt) evt.preventDefault();
        const input = document.getElementById('mcs-ondemand-input');
        const btn = document.getElementById('mcs-ondemand-btn');
        const raw = (input ? input.value : '').replace(/^NSE:/i, '').replace(/\.NS$/i, '').trim().toUpperCase();
        if (!raw) {
            if (typeof showToast === 'function') showToast('Enter an NSE ticker symbol (e.g. TRENT, DIXON)', 'warning');
            return;
        }

        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i data-lucide="loader-2" class="mcs-spinning" style="width:12px;height:12px;"></i><span>Scoring...</span>';
            if (window.initIcons) window.initIcons(btn);
        }

        try {
            const detail = await ensureSymbolDetail(raw, 'NSE', true);
            refreshCustomScoresOnDataset();
            renderMCSSummaryCards();
            renderAcceleratorsStrip();
            renderMCSTable();
            updateMCSBadge();
            mcsInspectorTab = 'overview';
            document.querySelectorAll('.mcs-insp-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'overview'));
            window.selectMCSRow(detail.symbol || raw, detail.exchange || 'NSE', true);
            if (input) input.value = '';
            if (typeof showToast === 'function') {
                showToast(`${detail.symbol || raw} scored: ${detail.total_score}/100 (Swing ${detail.swing_score})`, 'success');
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast(`Could not score ${raw}: ${err.message}`, 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = '<i data-lucide="zap" style="width:12px;height:12px;"></i><span>Score</span>';
                if (window.initIcons) window.initIcons(btn);
            }
        }
    };

    // ── Legacy / Cross-Workspace Compatibility Hooks ────────────────────────
    window.toggleMcsPillarDetail = function (pillarKey) {
        const detailEl = document.getElementById(`mcs-pillar-detail-${pillarKey}`);
        const arrowEl = document.querySelector(`.mcs-accordion-arrow-${pillarKey}`);
        if (!detailEl) return;
        const open = detailEl.style.display === 'none';
        detailEl.style.display = open ? 'flex' : 'none';
        if (arrowEl) arrowEl.style.transform = open ? 'rotate(90deg)' : 'rotate(0deg)';
    };

    window.inspectMcsTicker = async function (symbol, exchange = 'NSE') {
        const sym = String(symbol || '').toUpperCase().replace(/^NSE:/i, '').replace(/\.NS$/i, '').trim();
        if (!sym) return;

        try {
            if (!Array.isArray(mcsData) || mcsData.length === 0) {
                await fetchMCSData();
            }

            const existing = mcsData.find(s => String(s.symbol || '').toUpperCase() === sym);
            if (!existing) {
                const detail = await ensureSymbolDetail(sym, exchange, false);
                if (detail) {
                    refreshCustomScoresOnDataset();
                    renderMCSSummaryCards();
                    renderAcceleratorsStrip();
                    renderMCSTable();
                    updateMCSBadge();
                }
            }

            mcsInspectorTab = 'overview';
            document.querySelectorAll('.mcs-insp-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'overview'));
            window.selectMCSRow(sym, exchange, true);

            // Scroll the highlighted row into view in the MCS table if visible
            const row = document.querySelector(`#mcs-table-body tr[data-symbol="${sym}"]`);
            if (row && typeof row.scrollIntoView === 'function') {
                row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        } catch (err) {
            if (typeof showToast === 'function') {
                showToast(`Could not load ${sym} in MCS: ${err?.message || 'Unavailable'}`, 'error');
            }
        }
    };

    window.openMCSDrawer = async function (symbol, exchange = 'NSE') {
        const sym = String(symbol || '').toUpperCase().trim();
        if (!sym) return;

        // If MCS workspace is active, route directly to docked split-pane inspector!
        if (isMcsViewActive()) {
            window.selectMCSRow(sym, exchange, true);
            return;
        }

        // Cross-workspace fallback: open upgraded dark-slate slide-over drawer
        const drawer = document.getElementById('mcs-drawer');
        const overlay = document.getElementById('mcs-drawer-overlay');
        if (!drawer) return;

        const setHtml = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
        const setText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

        setText('mcs-drawer-symbol', sym);
        setText('mcs-drawer-date', 'Loading live 5-pillar score...');
        setHtml('mcs-drawer-score-ring', '<div style="padding:1rem; font-size:0.78rem; color:#94a3b8;">Computing Momentum Confidence Score...</div>');
        setHtml('mcs-drawer-radar', '');
        setHtml('mcs-drawer-pillars', '');
        setHtml('mcs-drawer-fundamentals', '');
        setHtml('mcs-drawer-ai-synthesis', '');
        setHtml('mcs-drawer-history', '');
        setHtml('mcs-drawer-badges', '');

        drawer.style.visibility = 'visible';
        drawer.style.right = '0';
        if (overlay) overlay.style.display = 'block';

        try {
            const data = await ensureSymbolDetail(sym, exchange, false);
            setText('mcs-drawer-date', `As of ${data.date || '—'} · ${data.sector || 'NSE Equity'}`);
            setHtml('mcs-drawer-score-ring', renderOverviewTabHtml(data));
            setHtml('mcs-drawer-fundamentals', window.renderMCSFundamentals(data, sym));
            setHtml('mcs-drawer-ai-synthesis', renderAiAndNewsTabHtml(data, sym));
            if (window.initIcons) window.initIcons(drawer);
            const watchBtn = document.getElementById('btn-mcs-drawer-add-watchlist');
            if (watchBtn) watchBtn.onclick = (e) => { e.stopPropagation(); if (window.addToWatchlist) window.addToWatchlist(sym, e); };
            hydrateHistorySparkline(sym);
            hydrateAiSynthesis(sym, exchange, false);
        } catch (err) {
            setHtml('mcs-drawer-score-ring', `<div style="color:#ef4444; padding:1rem; font-size:0.8rem;">Failed to load MCS details: ${escHtml(err.message)}</div>`);
        }
    };

    window.closeMCSDrawer = function () {
        const drawer = document.getElementById('mcs-drawer');
        const overlay = document.getElementById('mcs-drawer-overlay');
        if (drawer) {
            drawer.style.right = '-460px';
            setTimeout(() => { if (drawer.style.right === '-460px') drawer.style.visibility = 'hidden'; }, 300);
        }
        if (overlay) overlay.style.display = 'none';
    };

    window.navigateToMCSWithFilter = function (preset = 'all', velocity = 'all', sortKey = 'total_score') {
        window.mcsSyncWithScreener = false;
        mcsActiveCardFilter = null;
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('mcs-search-input', '');
        setVal('mcs-filter-sector', 'all');
        setVal('mcs-preset-select', preset);
        setVal('mcs-filter-velocity', velocity);
        mcsSortKey = sortKey;
        mcsSortDir = -1;
        if (typeof window.switchWorkspace === 'function') window.switchWorkspace('momentum-score');
        else if (typeof window.switchTab === 'function') window.switchTab('momentum-score');
        renderMCSSummaryCards();
        renderAcceleratorsStrip();
        renderMCSTable();
    };

    window.syncMCS = function () {
        renderMCSSummaryCards();
        renderAcceleratorsStrip();
        renderMCSTable();
        updateMCSBadge();
    };

    function updateMCSBadge() {
        const el = document.getElementById('mcs-top-badge');
        if (!el) return;
        const high = mcsData.filter(s => { const sc = getActiveScore(s); return sc !== null && sc >= 80; }).length;
        if (high > 0) {
            el.textContent = String(high);
            el.title = `${high} High Conviction stocks (Score ≥80)`;
            el.style.display = '';
        } else {
            el.style.display = 'none';
        }
        if (typeof window.recalculateActiveTabHighlight === 'function') {
            window.recalculateActiveTabHighlight();
        }
    }

    // ── Data Fetch & Batch Calculation Polling ──────────────────────────────
    async function fetchMCSData(force = false) {
        try {
            const forceParam = force ? '&force=1' : '';
            const res = await fetch(`/api/v1/scores?limit=5000${forceParam}&_=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) return;
            const json = await res.json();
            mcsData = Array.isArray(json.stocks) ? json.stocks : [];
            refreshCustomScoresOnDataset();
            mcsLastFetch = Date.now();
            const staleSuffix = (json.stale_count && json.stale_count > 0) ? ` · ${json.stale_count} stale` : '';
            mcsSessionMeta = {
                label: (json.is_eod ? `EOD · ${json.session_date || ''}` : 'LIVE NSE') + staleSuffix,
                isEod: Boolean(json.is_eod)
            };
            const tagEl = document.getElementById('mcs-session-tag');
            if (tagEl) {
                tagEl.textContent = mcsSessionMeta.label;
                tagEl.title = staleSuffix
                    ? `${json.fresh_count || 0} stocks scored for ${json.session_date}, ${json.stale_count} from earlier sessions — click Recalc Universe to refresh`
                    : `All ${json.fresh_count || mcsData.length} stocks scored as of ${json.session_date || 'latest NSE session'}`;
            }

            renderMCSSummaryCards();
            renderAcceleratorsStrip();
            renderMCSTable();
            updateMCSBadge();

            // Sync scores into main Screener stocksData if loaded
            if (typeof window.stocksData !== 'undefined' && Array.isArray(window.stocksData) && window.stocksData.length > 0) {
                const map = new Map(mcsData.map(s => [(s.symbol || '').toUpperCase(), s]));
                window.stocksData.forEach(st => {
                    const sym = (st.clean_ticker || st.ticker || '').replace('NSE:', '').replace('BSE:', '').toUpperCase();
                    const sc = map.get(sym);
                    if (sc) {
                        st.mcs_score = sc.total_score;
                        st.total_score = sc.total_score;
                        st.swing_score = sc.swing_score;
                        st.momentum_score = sc.momentum_score;
                        st.technical_score = sc.technical_score;
                        st.fundamental_score = sc.fundamental_score;
                        st.institutional_score = sc.institutional_score;
                        st.risk_liquidity_score = sc.risk_liquidity_score;
                        if (sc.mansfield_rs !== undefined) st.mansfield_rs = sc.mansfield_rs;
                        if (sc.rs_blue_dot !== undefined) st.rs_blue_dot = sc.rs_blue_dot;
                    }
                });
                if (typeof window.calculateSectorScores === 'function') window.calculateSectorScores(window.stocksData);
                if (typeof window.filterAndRender === 'function') window.filterAndRender();
            }

            window.fetchSectorMomentum(false);
        } catch (err) {
            const tbody = document.getElementById('mcs-tbody');
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="10" style="padding:2rem; text-align:center; color:#ef4444;">Failed to load scores: ${escHtml(err.message)}</td></tr>`;
                if (typeof window.syncAstryxTableEnhancements === 'function') window.syncAstryxTableEnhancements('mcs-table');
            }
        }
    }
    window.fetchMCSData = fetchMCSData;

    async function pollMCSJobStatus() {
        try {
            const res = await fetch(`/api/v1/score/job_status?_=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) return;
            const json = await res.json();
            if (!json.success || !json.data) return;
            const st = json.data;
            const container = document.getElementById('mcs-progress-container');
            const bar = document.getElementById('mcs-progress-bar');
            const text = document.getElementById('mcs-progress-text');
            const calcBtn = document.getElementById('btn-calculate-all-mcs');
            const spinner = document.getElementById('mcs-calc-spinner');

            if (st.status === 'running') {
                if (container) container.style.display = 'block';
                if (calcBtn) calcBtn.disabled = true;
                if (spinner) spinner.classList.remove('hidden');
                const pct = st.total > 0 ? Math.round((st.completed / st.total) * 100) : 0;
                if (bar) bar.style.width = `${pct}%`;
                if (text) text.textContent = `${st.completed}/${st.total} (${pct}%)`;
                if (!mcsPollingInterval) mcsPollingInterval = setInterval(pollMCSJobStatus, 2000);
            } else {
                if (st.status === 'completed' || st.status === 'failed') {
                    if (st.status === 'completed') {
                        if (bar) bar.style.width = '100%';
                        if (text) text.textContent = 'Complete';
                        fetchMCSData(true);
                    } else if (text) {
                        text.textContent = `Failed: ${st.error || 'Error'}`;
                    }
                    setTimeout(() => { if (container) container.style.display = 'none'; }, 2800);
                }
                if (calcBtn) calcBtn.disabled = false;
                if (spinner) spinner.classList.add('hidden');
                if (mcsPollingInterval) { clearInterval(mcsPollingInterval); mcsPollingInterval = null; }
            }
        } catch {}
    }
    window.pollMCSJobStatus = pollMCSJobStatus;

    async function triggerMCSCalculateAll() {
        const calcBtn = document.getElementById('btn-calculate-all-mcs');
        const spinner = document.getElementById('mcs-calc-spinner');
        if (calcBtn) calcBtn.disabled = true;
        if (spinner) spinner.classList.remove('hidden');
        try {
            let symbols = [];
            if (Array.isArray(window.stocksData) && window.stocksData.length > 0) {
                symbols = window.stocksData.map(s => s.clean_ticker || s.ticker);
            } else if (Array.isArray(window.filteredStocks) && window.filteredStocks.length > 0) {
                symbols = window.filteredStocks.map(s => s.clean_ticker || s.ticker);
            }
            const res = await fetch('/api/v1/score/calculate_all', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbols, force: true })
            });
            const json = res.ok ? await res.json() : null;
            if (json && json.success) {
                if (typeof showToast === 'function') showToast('Universe MCS recalculation started', 'info');
                pollMCSJobStatus();
            } else {
                if (typeof showToast === 'function') showToast(json?.error || 'Calculation failed to start', 'error');
                if (calcBtn) calcBtn.disabled = false;
                if (spinner) spinner.classList.add('hidden');
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast(`Calculation error: ${err.message}`, 'error');
            if (calcBtn) calcBtn.disabled = false;
            if (spinner) spinner.classList.add('hidden');
        }
    }

    // ── Export & Bulk Watchlist ─────────────────────────────────────────────
    window.exportMcsCSV = function () {
        const filtered = getSortedMCSData();
        if (!filtered.length) {
            if (typeof showToast === 'function') showToast('No MCS rows to export', 'warning');
            return;
        }
        const headers = ['Symbol', 'Sector', 'Close', 'Change%', 'MCS Classic', 'Swing Score', 'Custom Score', '5D Velocity', 'Mansfield RS%', 'Close Loc', 'Technical/30', 'Fundamental/25', 'Momentum/20', 'Institutional/15', 'Risk/10', 'RRG Quadrant', 'EP', 'Bull Snort', 'News Count'];
        const rows = filtered.map(s => [
            s.symbol,
            `"${(s.sector || '').replace(/"/g, '""')}"`,
            s.close ?? '',
            s.change ?? '',
            s.total_score ?? '',
            s.swing_score ?? '',
            computeCustomScore(s) ?? '',
            s.delta_5d ?? '',
            s.mansfield_rs ?? '',
            s.close_loc ?? '',
            s.technical_score ?? '',
            s.fundamental_score ?? '',
            s.momentum_score ?? '',
            s.institutional_score ?? '',
            s.risk_liquidity_score ?? '',
            s.rrg_quadrant ?? '',
            s.ep_active ? 'Yes' : 'No',
            s.bs_active ? 'Yes' : 'No',
            s.news_count ?? 0
        ]);
        const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `MomentumScan_MCS_${new Date().toISOString().split('T')[0]}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        if (typeof showToast === 'function') showToast(`Exported ${filtered.length} MCS records to CSV`, 'success');
    };

    function getMCSFilterLabels() {
        const labels = [];
        if (mcsMode === 'swing') {
            labels.push('Swing Mode');
        } else if (mcsMode === 'custom') {
            const presetLabel = (WEIGHT_PRESETS[mcsActiveWeightPreset] && WEIGHT_PRESETS[mcsActiveWeightPreset].label) || 'Custom Weights';
            labels.push(presetLabel);
        }
        if (mcsActiveCardFilter) {
            const cardMap = {
                elite: 'Elite 85+',
                strong: 'Strong 75+',
                moderate: 'Moderate 60+',
                weak: 'Below 60',
                converged: 'Converged',
                accelerating: 'Accelerators',
                accel: 'Accelerators',
                watchlist: 'Watchlist Only',
                rs: 'RS Leaders'
            };
            labels.push(cardMap[mcsActiveCardFilter] || String(mcsActiveCardFilter).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
        }
        const sectorEl = document.getElementById('mcs-sector-filter') || document.getElementById('mcs-filter-sector');
        if (sectorEl && sectorEl.value && sectorEl.value !== 'all' && sectorEl.value !== 'ALL') {
            labels.push(sectorEl.value);
        }
        const minScoreEl = document.getElementById('mcs-min-score-filter');
        if (minScoreEl && minScoreEl.value && Number(minScoreEl.value) > 0) {
            labels.push(`Score ≥${minScoreEl.value}`);
        }
        return labels;
    }

    if (window.SmartWatchlist && typeof window.SmartWatchlist.registerContextProvider === 'function') {
        window.SmartWatchlist.registerContextProvider('view-momentum-score', () => ({
            screenLabel: 'MCS Leaders',
            prefix: 'MCS',
            defaultWatchlistName: 'MCS Leaders',
            aliases: ['mcs', 'mcs leaders', 'momentum score', 'momentum confidence', 'conviction'],
            fallbackSection: 'High Conviction',
            dedicatedWatchlist: true,
            filterLabels: getMCSFilterLabels(),
            visibleTickers: getSortedMCSData().map(s => s.symbol).filter(Boolean)
        }));
    }

    window.addVisibleMCSToWatchlist = async function () {
        const filtered = getSortedMCSData();
        if (!filtered.length) {
            if (typeof showToast === 'function') showToast('No visible stocks to save', 'warning');
            return;
        }
        const tickers = filtered.map(s => s.symbol).filter(Boolean);
        if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
            window.SmartWatchlist.open({
                viewId: 'view-momentum-score',
                tickers,
                onSaved: (json) => {
                    const addedArr = Array.isArray(json.added) ? json.added : [];
                    const addedSet = new Set(addedArr.map(t => String(t).toUpperCase()));
                    if (addedSet.size > 0) {
                        mcsData.forEach(s => {
                            if (addedSet.has(String(s.symbol || '').toUpperCase())) s.in_watchlist = true;
                        });
                        renderMCSTable();
                    }
                    if (typeof window.loadWatchlist === 'function') {
                        try { window.loadWatchlist(); } catch {}
                    }
                }
            });
            return;
        }
    };

    // ── Keyboard Navigation (J/K, ↑/↓, C compare, / search, Esc) ────────────
    function handleKeyboardNav(e) {
        if (!isMcsViewActive()) return;
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

        if (e.key === 'Escape') {
            if (isTyping) {
                e.target.blur();
                return;
            }
            window.closeMobileMCSInspector();
            return;
        }

        if (isTyping) return;

        if (e.key === '/') {
            e.preventDefault();
            const searchEl = document.getElementById('mcs-search-input');
            if (searchEl) searchEl.focus();
            return;
        }

        if (e.key === 'c' || e.key === 'C') {
            if (mcsSelectedSymbol) {
                e.preventDefault();
                window.toggleMCSCompare(mcsSelectedSymbol);
            }
            return;
        }

        if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown' || e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
            const sorted = getSortedMCSData();
            if (!sorted.length) return;
            e.preventDefault();
            const curIdx = sorted.findIndex(s => s.symbol === mcsSelectedSymbol);
            const delta = (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') ? 1 : -1;
            let nextIdx = curIdx === -1 ? 0 : Math.max(0, Math.min(sorted.length - 1, curIdx + delta));
            const nextStock = sorted[nextIdx];
            if (!nextStock) return;

            mcsSelectedSymbol = nextStock.symbol;
            document.querySelectorAll('#mcs-tbody tr').forEach(tr => {
                const match = tr.dataset.symbol === nextStock.symbol;
                tr.classList.toggle('mcs-row-selected', match);
                if (match) tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            });

            clearTimeout(mcsNavDebounceTimer);
            mcsNavDebounceTimer = setTimeout(() => {
                renderDockedInspector(nextStock.symbol, false, nextStock.exchange || 'NSE');
            }, 140);
        }
    }

    // ── Precision Horizontal Rail Controller (Chevrons + Wheel + Drag) ──────
    const mcsRailUpdaters = [];
    function syncMcsRails() {
        requestAnimationFrame(() => {
            mcsRailUpdaters.forEach(fn => { try { fn(); } catch {} });
        });
    }

    function setupHorizontalRail(shellId, railId, prevId, nextId) {
        const shell = document.getElementById(shellId);
        const rail = document.getElementById(railId);
        const prevBtn = document.getElementById(prevId);
        const nextBtn = document.getElementById(nextId);
        if (!shell || !rail || rail.dataset.mcsRailBound === '1') return;
        rail.dataset.mcsRailBound = '1';

        const updateEdges = () => {
            const maxScroll = Math.max(0, rail.scrollWidth - rail.clientWidth);
            const canLeft = rail.scrollLeft > 4;
            const canRight = maxScroll > 4 && rail.scrollLeft < maxScroll - 4;
            shell.classList.toggle('can-left', canLeft);
            shell.classList.toggle('can-right', canRight);
        };
        mcsRailUpdaters.push(updateEdges);

        const stepBy = (dir) => {
            const dist = Math.max(220, Math.round(rail.clientWidth * 0.65));
            rail.scrollBy({ left: dir * dist, behavior: 'smooth' });
        };
        if (prevBtn) prevBtn.addEventListener('click', (e) => { e.stopPropagation(); stepBy(-1); });
        if (nextBtn) nextBtn.addEventListener('click', (e) => { e.stopPropagation(); stepBy(1); });

        rail.addEventListener('scroll', updateEdges, { passive: true });

        // Vertical mouse wheel -> smooth horizontal glide with boundary pass-through
        rail.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
            const maxScroll = rail.scrollWidth - rail.clientWidth;
            if (maxScroll <= 2) return;
            const goingRight = e.deltaY > 0;
            if ((goingRight && rail.scrollLeft >= maxScroll - 1) || (!goingRight && rail.scrollLeft <= 1)) {
                return;
            }
            e.preventDefault();
            rail.style.scrollBehavior = 'auto';
            rail.scrollLeft += e.deltaY * 1.15;
            rail.style.scrollBehavior = '';
            updateEdges();
        }, { passive: false });

        // Click-and-drag horizontal panning with drag threshold so card clicks still fire
        let isDown = false;
        let hasDragged = false;
        let startX = 0;
        let startScroll = 0;

        rail.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            isDown = true;
            hasDragged = false;
            startX = e.pageX;
            startScroll = rail.scrollLeft;
        });

        window.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            const dx = e.pageX - startX;
            if (!hasDragged && Math.abs(dx) > 5) {
                hasDragged = true;
                rail.classList.add('is-dragging');
            }
            if (hasDragged) {
                e.preventDefault();
                rail.scrollLeft = startScroll - dx;
                updateEdges();
            }
        });

        window.addEventListener('mouseup', () => {
            if (!isDown) return;
            isDown = false;
            rail.classList.remove('is-dragging');
            if (hasDragged) {
                setTimeout(() => { hasDragged = false; }, 40);
            }
        });

        rail.addEventListener('click', (e) => {
            if (hasDragged) {
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);

        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(updateEdges).observe(rail);
        }
        window.addEventListener('resize', updateEdges, { passive: true });
        updateEdges();
    }

    // ── Initialization & Event Wiring ───────────────────────────────────────
    function initMCSWorkspace() {
        applyMCSModeUI();
        applySectorCollapseUI();
        updateCompareTabCounter();
        setupHorizontalRail('mcs-accel-shell', 'mcs-accel-rail', 'mcs-accel-prev', 'mcs-accel-next');
        setupHorizontalRail('mcs-sector-shell', 'mcs-sector-cards-grid', 'mcs-sector-prev', 'mcs-sector-next');
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            try { window.lucide.createIcons(); } catch {}
        }

        // Clear search button
        const clearSearchBtn = document.getElementById('mcs-search-clear-btn');
        if (clearSearchBtn) {
            clearSearchBtn.addEventListener('click', () => {
                const inp = document.getElementById('mcs-search-input');
                if (inp) { inp.value = ''; inp.focus(); }
                window.updateMCSSearchClear();
                window.applyMCSFilters();
            });
        }

        // Volume Alert multi-select dropdown
        const btnVol = document.getElementById('btn-mcs-volume-filter');
        const ddVol = document.getElementById('mcs-volume-filter-dropdown');
        const lblVol = document.getElementById('selected-mcs-volume-filter-label');
        const inpVol = document.getElementById('mcs-filter-volume');

        if (btnVol && ddVol) {
            btnVol.addEventListener('click', (e) => {
                e.stopPropagation();
                ddVol.classList.toggle('hidden');
            });
            document.addEventListener('click', (e) => {
                if (!ddVol.classList.contains('hidden') && !ddVol.contains(e.target) && !btnVol.contains(e.target)) {
                    ddVol.classList.add('hidden');
                }
            });
            ddVol.querySelectorAll('.mcs-vol-item').forEach(item => {
                item.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const chk = item.querySelector('input[type="checkbox"]');
                    if (chk && e.target !== chk) chk.checked = !chk.checked;
                    const sel = [];
                    const labels = [];
                    ddVol.querySelectorAll('.mcs-vol-item').forEach(opt => {
                        const c = opt.querySelector('input[type="checkbox"]');
                        if (c && c.checked) {
                            sel.push(opt.dataset.value);
                            labels.push(opt.dataset.short || opt.dataset.value);
                        }
                    });
                    if (inpVol) inpVol.value = sel.length ? sel.join(',') : 'all';
                    if (lblVol) lblVol.textContent = sel.length ? labels.join(' + ') : 'All Volume';
                    window.applyMCSFilters();
                });
            });
        }

        // Batch calculate all button
        document.getElementById('btn-calculate-all-mcs')?.addEventListener('click', triggerMCSCalculateAll);

        // Fallback drawer close button
        document.getElementById('mcs-drawer-close')?.addEventListener('click', window.closeMCSDrawer);

        // Workspace tab activation listener
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.workspace-tab[data-view="momentum-score"]');
            if (!btn) return;
            if (!mcsData.length || (Date.now() - mcsLastFetch > MCS_TTL)) fetchMCSData();
            pollMCSJobStatus();
            applyMCSModeUI();
            setTimeout(syncMcsRails, 60);
        });

        // Keyboard scanning
        document.addEventListener('keydown', handleKeyboardNav);

        // Initial load if active
        if (isMcsViewActive() && !mcsData.length) {
            fetchMCSData();
        }
        pollMCSJobStatus();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initMCSWorkspace);
    } else {
        initMCSWorkspace();
    }
})();
