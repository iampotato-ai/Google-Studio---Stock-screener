/* ============================================================================
   Multi-Year Breakout Screener — Dark-Slate Institutional Terminal Controller
   Self-contained module using myb2-* DOM IDs; supersedes legacy app.js view.
   ============================================================================ */

(function () {
    'use strict';

    const RISK_STORAGE_KEY = 'ms_myb2_risk_inr_v1';

    let mybInitialized = false;
    let rawRows = [];
    let filteredRows = [];
    let serverClusters = [];
    let selectedSymbol = null;

    // Filter & sort state
    let activePreset = 'ALL';       // ALL | RETESTS | BUY_ZONE | FRESH | COILS | CONVERGED
    let activeBaseAge = '2';        // 2 | 2-3 | 3-5 | 5 | 10
    let activeSpotlight = 'RETESTS'; // RETESTS | COILS | SECULAR | CONVERGED
    let sectorFilter = 'ALL';
    let liquidityFloorOn = true;
    let advancedOpen = false;
    let sectorRadarOpen = false;
    let sortCol = 'qualityScore';
    let sortDir = 'desc';

    // Inspector state
    let inspectorTab = 'plan';      // plan | diagnostics | thesis
    let chartTf = '5y_1wk';         // 5y_1wk | 10y_1mo
    let stopAnchor = 'ath_retest';  // ath_retest | tight_6 | base_cushion | custom
    let customEntryVal = null;
    let customStopVal = null;
    let riskBudgetInr = loadRiskBudget();

    // Runtime caches & background polling
    const candleCache = new Map();
    const thesisCache = new Map();
    const armedAlerts = new Map();
    const loggedSymbols = new Set();
    let scanPollTimer = null;

    function loadRiskBudget() {
        try {
            const v = Number(localStorage.getItem(RISK_STORAGE_KEY));
            if (Number.isFinite(v) && v >= 500 && v <= 5000000) return v;
        } catch {}
        return 10000;
    }

    function saveRiskBudget(v) {
        riskBudgetInr = v;
        try { localStorage.setItem(RISK_STORAGE_KEY, String(v)); } catch {}
    }

    function cleanSym(s) {
        return String(s || '').toUpperCase().replace(/^NSE:/i, '').replace(/^BSE:/i, '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim();
    }

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtInr(v, decimals = 2) {
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) return '—';
        return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    }

    function fmtPct(v, decimals = 1) {
        const n = Number(v);
        if (!Number.isFinite(n)) return '—';
        const sign = n > 0 ? '+' : '';
        return `${sign}${n.toFixed(decimals)}%`;
    }

    function fmtMcap(cr) {
        const n = Number(cr || 0);
        if (!Number.isFinite(n) || n <= 0) return '—';
        if (n >= 100000) return `₹${(n / 100000).toFixed(1)}L Cr`;
        if (n >= 1000) return `₹${(n / 1000).toFixed(1)}k Cr`;
        return `₹${Math.round(n)} Cr`;
    }

    function fmtDateShort(iso) {
        if (!iso) return '—';
        const s = String(iso).slice(0, 10);
        const d = new Date(s + 'T00:00:00Z');
        if (isNaN(d.getTime())) return s;
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' });
    }

    function getStageDescriptor(item) {
        if (item.breakoutType === 'RES_3Y_BREAKOUT') {
            if (item.isThrowbackRetest) {
                return { label: '3Y Res Retest', sub: '3Y Pivot', color: '#a78bfa' };
            }
            if (item.extensionTier === 'BUY_ZONE') {
                return { label: '3Y Res BO', sub: '≤+8% 3Y Res', color: '#a78bfa' };
            }
            if (item.extensionTier === 'CONSTRUCTIVE') {
                return { label: '3Y Res BO', sub: '+8% to +18%', color: '#c084fc' };
            }
            return { label: '3Y Res Ext', sub: '>+18% 3Y Res', color: '#f59e0b' };
        }
        if (item.setupStage === 'COILING') {
            return { label: 'Coil', sub: `${Number(item.pctAboveAth || 0).toFixed(1)}% to ATH`, color: '#38bdf8' };
        }
        if (item.isThrowbackRetest) {
            return { label: 'Retest', sub: 'ATH Pivot', color: '#34d399' };
        }
        if (item.extensionTier === 'BUY_ZONE') {
            return { label: 'Buy Zone', sub: '≤+8% ATH', color: '#22c55e' };
        }
        if (item.extensionTier === 'CONSTRUCTIVE') {
            return { label: 'Constructive', sub: '+8% to +18%', color: '#60a5fa' };
        }
        return { label: 'Extended', sub: '>+18% ATH', color: '#f59e0b' };
    }

    function getQualityColor(q) {
        if (q >= 80) return '#22c55e';
        if (q >= 65) return '#38bdf8';
        if (q >= 50) return '#f59e0b';
        return '#94a3b8';
    }

    function getRrgColor(q) {
        if (q === 'Leading') return '#22c55e';
        if (q === 'Improving') return '#38bdf8';
        if (q === 'Weakening') return '#f59e0b';
        if (q === 'Lagging') return '#ef4444';
        return '#94a3b8';
    }

    function findRow(sym) {
        const key = cleanSym(sym);
        return rawRows.find(r => cleanSym(r.symbol) === key) || null;
    }

    function refreshIcons(root) {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            try { window.lucide.createIcons(root ? { root } : undefined); } catch {}
        }
    }

    // ── Horizontal Spotlight Rail Navigation (Edge Fades, Wheel, Drag) ─────
    function setupSpotlightRail() {
        const shell = document.getElementById('myb2-spot-shell');
        const track = document.getElementById('myb2-spot-rail');
        const prev = document.getElementById('myb2-spot-prev');
        const next = document.getElementById('myb2-spot-next');
        if (!shell || !track || track.dataset.railBound === '1') return;
        track.dataset.railBound = '1';

        const updateEdges = () => {
            const left = track.scrollLeft > 4;
            const right = track.scrollLeft + track.clientWidth < track.scrollWidth - 4;
            shell.classList.toggle('can-scroll-left', left);
            shell.classList.toggle('can-scroll-right', right);
        };

        track.addEventListener('scroll', updateEdges, { passive: true });
        window.addEventListener('resize', updateEdges);

        track.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.preventDefault();
                track.scrollLeft += e.deltaY;
            }
        }, { passive: false });

        let isDown = false, startX = 0, scrollStart = 0, moved = false;
        track.addEventListener('mousedown', (e) => {
            isDown = true;
            moved = false;
            startX = e.pageX - track.offsetLeft;
            scrollStart = track.scrollLeft;
        });
        window.addEventListener('mouseup', () => { isDown = false; });
        track.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            const x = e.pageX - track.offsetLeft;
            const dx = x - startX;
            if (Math.abs(dx) > 4) moved = true;
            track.scrollLeft = scrollStart - dx;
        });
        track.addEventListener('click', (e) => {
            if (moved) {
                e.stopPropagation();
                e.preventDefault();
                moved = false;
            }
        }, true);

        if (prev) prev.addEventListener('click', () => { track.scrollBy({ left: -280, behavior: 'smooth' }); });
        if (next) next.addEventListener('click', () => { track.scrollBy({ left: 280, behavior: 'smooth' }); });

        track._updateEdges = updateEdges;
    }

    // ── Active Alerts Hydration ─────────────────────────────────────────────
    async function loadArmedAlerts() {
        try {
            const res = await fetch('/api/alerts?active_only=true');
            if (!res.ok) return;
            const json = await res.json();
            const list = json.alerts || json.data || [];
            armedAlerts.clear();
            list.forEach(a => {
                const sym = cleanSym(a.symbol || a.ticker);
                if (sym) armedAlerts.set(sym, a);
            });
        } catch {}
    }

    // ── Core Data Load ──────────────────────────────────────────────────────
    async function fetchMybScreenData(silent = false) {
        const tbody = document.getElementById('myb2-table-body');
        if (!silent && tbody && rawRows.length === 0) {
            tbody.innerHTML = Array.from({ length: 8 }).map(() => `
                <tr>
                    <td><div class="myb2-skel" style="width:120px;"></div></td>
                    <td><div class="myb2-skel" style="width:68px;"></div></td>
                    <td class="myb2-num"><div class="myb2-skel" style="width:74px;margin-left:auto;"></div></td>
                    <td class="myb2-num"><div class="myb2-skel" style="width:52px;margin-left:auto;"></div></td>
                    <td class="myb2-num"><div class="myb2-skel" style="width:58px;margin-left:auto;"></div></td>
                    <td class="myb2-num"><div class="myb2-skel" style="width:46px;margin-left:auto;"></div></td>
                    <td class="myb2-num"><div class="myb2-skel" style="width:66px;margin-left:auto;"></div></td>
                    <td class="myb2-num"><div class="myb2-skel" style="width:56px;margin-left:auto;"></div></td>
                </tr>
            `).join('');
        }

        try {
            const [screenRes] = await Promise.all([
                fetch('/api/v1/myb/screen'),
                loadArmedAlerts()
            ]);
            if (!screenRes.ok) throw new Error(`HTTP ${screenRes.status}`);
            const json = await screenRes.json();
            rawRows = Array.isArray(json.data) ? json.data : [];
            serverClusters = Array.isArray(json.sector_clusters) ? json.sector_clusters : [];
            window.mybData = rawRows;

            // Update header feed freshness
            const metaEl = document.getElementById('myb2-feed-meta');
            if (metaEl) {
                const refTxt = json.refreshed
                    ? new Date(json.refreshed).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                    : 'Live';
                metaEl.innerHTML = `<span class="myb2-meta-live">Live NSE 0s</span><span>·</span><span>${rawRows.length} setups</span><span>·</span><span>Updated ${escHtml(refTxt)}</span>`;
            }

            populateSectorDropdown();
            applyFiltersAndRender();
        } catch (err) {
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="8"><div class="myb2-empty"><span>Failed to load Multi-Year Breakout data (${escHtml(err.message)}).</span><button type="button" class="myb2-btn myb2-btn-primary" onclick="window.reloadMybTerminal()">Retry Load</button></div></td></tr>`;
            }
        }
    }

    let industryFilter = 'ALL';

    function ensureMybIndustrySelect() {
        let indSel = document.getElementById('myb2-filter-industry');
        if (indSel) return indSel;
        const secSel = document.getElementById('myb2-filter-sector');
        if (!secSel || !secSel.parentNode) return null;
        indSel = document.createElement('select');
        indSel.id = 'myb2-filter-industry';
        indSel.className = 'ms-tax-select';
        indSel.setAttribute('aria-label', 'TradingView industry filter');
        indSel.innerHTML = '<option value="ALL">All Industries</option>';
        secSel.parentNode.insertBefore(indSel, secSel.nextSibling);
        indSel.addEventListener('change', () => {
            industryFilter = indSel.value || 'ALL';
            indSel.classList.toggle('has-value', industryFilter !== 'ALL');
            applyFiltersAndRender();
        });
        return indSel;
    }

    function populateIndustryDropdown() {
        const indSel = ensureMybIndustrySelect();
        if (!indSel || !window.StockTaxonomy) return;
        const scoped = sectorFilter === 'ALL'
            ? rawRows
            : rawRows.filter(r => {
                const m = window.StockTaxonomy.getMeta(r.symbol);
                const sec = (m && m.r) || r.sector || 'NSE Equity';
                return sec === sectorFilter;
            });
        const counts = window.StockTaxonomy.countRowsByTaxonomy(scoped, r => r.symbol, r => r.sector).byIndustry;
        industryFilter = window.StockTaxonomy.populateIndustrySelect(indSel, sectorFilter, industryFilter, {
            allLabel: 'All Industries',
            countsByIndustry: counts
        }) || 'ALL';
    }

    function populateSectorDropdown() {
        const sel = document.getElementById('myb2-filter-sector');
        if (!sel) return;
        const sectors = [...new Set(rawRows.map(r => (typeof r.sector === 'string' && r.sector.trim()) ? r.sector.trim() : 'NSE Equity'))].sort();
        const prev = sectorFilter;
        sel.innerHTML = `<option value="ALL">All Sectors (${sectors.length})</option>` +
            sectors.map(s => `<option value="${escHtml(s)}">${escHtml(s)}</option>`).join('');
        sel.value = sectors.includes(prev) ? prev : 'ALL';
        sectorFilter = sel.value;
        populateIndustryDropdown();
    }

    // ── Filtering & Sorting Pipeline ────────────────────────────────────────
    function matchesBaseAge(item, ageKey) {
        const yrs = Number(item.yearsBelowAth || 0);
        if (ageKey === '2-3') return yrs >= 2 && yrs < 3;
        if (ageKey === '3-5') return yrs >= 3 && yrs < 5;
        if (ageKey === '5') return yrs >= 5;
        if (ageKey === '10') return yrs >= 10;
        return yrs >= 2;
    }

    function matchesPreset(item, preset) {
        if (preset === 'RETESTS') return !!item.isThrowbackRetest;
        if (preset === 'BUY_ZONE') return item.extensionTier === 'BUY_ZONE';
        if (preset === 'FRESH') return item.setupStage === 'BREAKOUT' && Number(item.daysSinceBreakout ?? 999) <= 10;
        if (preset === 'COILS') return item.setupStage === 'COILING';
        if (preset === 'RES_3Y') return item.breakoutType === 'RES_3Y_BREAKOUT';
        if (preset === 'EP_BACKED') return !!(item.ep_active || item.ep_has_signal || (item.ep_status && item.ep_status !== 'NONE'));
        if (preset === 'CONVERGED') return Number(item.convergence_count || 0) >= 2;
        return true;
    }

    function matchesAdvancedAndSearch(item, ignoreSector = false) {
        if (liquidityFloorOn && item.passesLiquidityFloor === false) return false;
        if (window.NseRisk && window.NseRisk.getExcludeRisky('myb') && window.NseRisk.isRisky(item.symbol)) return false;

        const q = (document.getElementById('myb2-search')?.value || '').trim().toLowerCase();
        if (q) {
            const taxMeta = window.StockTaxonomy ? window.StockTaxonomy.getMeta(item.symbol) : null;
            const hay = `${item.symbol || ''} ${item.name || ''} ${item.sector || ''} ${taxMeta?.i || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }

        const winDays = Number(document.getElementById('myb2-filter-window')?.value || 90);
        if (winDays < 9000 && item.setupStage !== 'COILING') {
            if (Number(item.daysSinceBreakout ?? 0) > winDays) return false;
        }

        if (!ignoreSector && sectorFilter !== 'ALL') {
            const taxMeta = window.StockTaxonomy ? window.StockTaxonomy.getMeta(item.symbol) : null;
            const sec = (taxMeta && taxMeta.r) || ((typeof item.sector === 'string' && item.sector.trim()) ? item.sector.trim() : 'NSE Equity');
            if (sec !== sectorFilter) return false;
        }

        if (industryFilter !== 'ALL' && window.StockTaxonomy && !window.StockTaxonomy.matchesFilter(item.symbol, 'ALL', industryFilter, item.sector)) {
            return false;
        }

        const mcapTier = document.getElementById('myb2-filter-mktcap')?.value || 'ALL';
        if (mcapTier !== 'ALL') {
            const mc = Number(item.marketCapCr || 0);
            if (mcapTier === 'LARGE' && mc < 20000) return false;
            if (mcapTier === 'MID' && (mc < 5000 || mc >= 20000)) return false;
            if (mcapTier === 'SMALL' && (mc < 1000 || mc >= 5000)) return false;
            if (mcapTier === 'MICRO' && mc >= 1000) return false;
        }

        const volMode = document.getElementById('myb2-filter-vol')?.value || 'ALL';
        if (volMode === 'CONFIRMED' && !(item.volumeConfirmation || Number(item.volumeRatio || 0) >= 1.5)) return false;

        const dFrom = (document.getElementById('myb2-filter-date-from')?.value || '').trim();
        const dTo = (document.getElementById('myb2-filter-date-to')?.value || '').trim();
        if (dFrom || dTo) {
            const bd = String(item.breakoutDate || '').slice(0, 10);
            if (!bd) return false;
            if (dFrom && bd < dFrom) return false;
            if (dTo && bd > dTo) return false;
        }
        return true;
    }

    function updateAdvancedBadgeCount() {
        let count = 0;
        if ((document.getElementById('myb2-filter-window')?.value || '90') !== '90') count++;
        if (sectorFilter !== 'ALL') count++;
        if ((document.getElementById('myb2-filter-mktcap')?.value || 'ALL') !== 'ALL') count++;
        if ((document.getElementById('myb2-filter-vol')?.value || 'ALL') !== 'ALL') count++;
        if (document.getElementById('myb2-filter-date-from')?.value) count++;
        if (document.getElementById('myb2-filter-date-to')?.value) count++;
        const badge = document.getElementById('myb2-adv-count');
        if (badge) {
            badge.textContent = count > 0 ? `(${count})` : '';
        }
    }

    function applyFiltersAndRender() {
        updateAdvancedBadgeCount();

        if (window.NseRisk) {
            const ex = window.NseRisk.getExcludeRisky('myb');
            const hiddenRisky = ex ? rawRows.filter(r => window.NseRisk.isRisky(r.symbol)).length : 0;
            window.NseRisk.updateExcludeBtn('myb2-exclude-risky-btn', ex, hiddenRisky);
        }

        // Pool for KPIs & segment counts (respects liquidity floor + search + advanced)
        const basePool = rawRows.filter(r => matchesAdvancedAndSearch(r, false));

        // Update stage preset counts (within current base age)
        const agePool = basePool.filter(r => matchesBaseAge(r, activeBaseAge));
        const presetKeys = ['ALL', 'RETESTS', 'BUY_ZONE', 'FRESH', 'COILS', 'RES_3Y', 'EP_BACKED', 'CONVERGED'];
        presetKeys.forEach(pk => {
            const el = document.getElementById(`myb2-cnt-${pk}`);
            if (el) el.textContent = String(agePool.filter(r => matchesPreset(r, pk)).length);
        });

        // Update base-age counts (within current preset)
        const presetPool = basePool.filter(r => matchesPreset(r, activePreset));
        ['2', '2-3', '3-5', '5', '10'].forEach(ak => {
            const el = document.getElementById(`myb2-age-cnt-${ak}`);
            if (el) el.textContent = String(presetPool.filter(r => matchesBaseAge(r, ak)).length);
        });

        filteredRows = agePool.filter(r => matchesPreset(r, activePreset));

        // Sort
        filteredRows.sort((a, b) => {
            let va, vb;
            switch (sortCol) {
                case 'symbol':
                    va = String(a.symbol || ''); vb = String(b.symbol || '');
                    return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
                case 'stage': {
                    const rank = (x) => x.isThrowbackRetest ? 5 : (x.extensionTier === 'BUY_ZONE' ? 4 : (x.setupStage === 'COILING' ? 3 : (x.extensionTier === 'CONSTRUCTIVE' ? 2 : 1)));
                    va = rank(a); vb = rank(b); break;
                }
                case 'currentPrice': va = Number(a.currentPrice || 0); vb = Number(b.currentPrice || 0); break;
                case 'pctAboveAth': va = Number(a.pctAboveAth ?? -999); vb = Number(b.pctAboveAth ?? -999); break;
                case 'yearsBelowAth': va = Number(a.yearsBelowAth || 0); vb = Number(b.yearsBelowAth || 0); break;
                case 'breakoutDate': {
                    const ta = a.breakoutDate ? Date.parse(String(a.breakoutDate).slice(0, 10)) : NaN;
                    const tb = b.breakoutDate ? Date.parse(String(b.breakoutDate).slice(0, 10)) : NaN;
                    const aValid = Number.isFinite(ta);
                    const bValid = Number.isFinite(tb);
                    if (aValid && !bValid) return -1;
                    if (!aValid && bValid) return 1;
                    if (!aValid && !bValid) return Number(b.qualityScore || 0) - Number(a.qualityScore || 0);
                    return sortDir === 'asc' ? ta - tb : tb - ta;
                }
                case 'volumeRatio': va = Number(a.volumeRatio || 0); vb = Number(b.volumeRatio || 0); break;
                case 'upside': va = Number(a.measuredMove?.upsideToT1Pct ?? -999); vb = Number(b.measuredMove?.upsideToT1Pct ?? -999); break;
                case 'qualityScore':
                default:
                    va = Number(a.qualityScore || 0); vb = Number(b.qualityScore || 0); break;
            }
            return sortDir === 'asc' ? va - vb : vb - va;
        });

        renderKpiStrip(filteredRows, basePool);
        renderSpotlightRail(rawRows);
        renderSectorClusters(rawRows);
        renderTable();

        // Maintain or initialize docked inspector selection
        if (filteredRows.length > 0) {
            const stillVisible = selectedSymbol && filteredRows.some(r => cleanSym(r.symbol) === selectedSymbol);
            if (!stillVisible) {
                selectedSymbol = cleanSym(filteredRows[0].symbol);
                customEntryVal = null;
                customStopVal = null;
                if (typeof syncGlobalAstryxInspector === 'function') {
                    syncGlobalAstryxInspector(selectedSymbol);
                }
            }
            renderInspector(selectedSymbol);
        } else if (selectedSymbol && findRow(selectedSymbol)) {
            renderInspector(selectedSymbol);
        } else {
            renderInspectorEmpty();
        }
    }

    // ── 1. KPI Strip Renderer ───────────────────────────────────────────────
    function renderKpiStrip(rows, pool) {
        const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
        const n = rows.length;
        const buyZone = rows.filter(r => r.extensionTier === 'BUY_ZONE').length;
        const retests = rows.filter(r => r.isThrowbackRetest).length;
        const coils = rows.filter(r => r.setupStage === 'COILING').length;
        const tightCoils = rows.filter(r => r.setupStage === 'COILING' && Number(r.pctAboveAth || -99) >= -2.5).length;
        const avgYrs = n > 0 ? (rows.reduce((s, r) => s + Number(r.yearsBelowAth || 0), 0) / n) : 0;
        const sec5y = rows.filter(r => Number(r.yearsBelowAth || 0) >= 5).length;
        const sec10y = rows.filter(r => Number(r.yearsBelowAth || 0) >= 10).length;
        const surge = rows.filter(r => r.volumeConfirmation || Number(r.volumeRatio || 0) >= 1.5).length;
        const surgePct = n > 0 ? Math.round((surge / n) * 100) : 0;
        const conv = rows.filter(r => Number(r.convergence_count || 0) >= 2).length;
        const avgQ = n > 0 ? Math.round(rows.reduce((s, r) => s + Number(r.qualityScore || 0), 0) / n) : 0;

        setTxt('myb2-kpi-total', String(n));
        setTxt('myb2-kpi-total-sub', `${buyZone} Buy Zone · ${liquidityFloorOn ? `${pool.length} liquid` : `${pool.length} total`}`);

        setTxt('myb2-kpi-retests', String(retests));
        setTxt('myb2-kpi-retests-sub', '0% to +3.5% ATH pivot');

        setTxt('myb2-kpi-coils', String(coils));
        setTxt('myb2-kpi-coils-sub', `${tightCoils} tight within -2.5%`);

        setTxt('myb2-kpi-age', `${avgYrs.toFixed(1)}Y`);
        setTxt('myb2-kpi-age-sub', `${sec5y} ≥5Y · ${sec10y} ≥10Y`);

        setTxt('myb2-kpi-surge', `${surgePct}%`);
        setTxt('myb2-kpi-surge-sub', `${surge}/${n} ≥1.5× volume`);

        setTxt('myb2-kpi-conv', String(conv));
        setTxt('myb2-kpi-conv-sub', `Avg Quality ${avgQ}/100`);
    }

    // ── 2. Spotlight Rail Renderer ──────────────────────────────────────────
    function renderSpotlightRail(all) {
        const track = document.getElementById('myb2-spot-rail');
        if (!track) return;

        const base = liquidityFloorOn ? all.filter(r => r.passesLiquidityFloor !== false) : all;
        let items = [];
        if (activeSpotlight === 'RETESTS') {
            items = base.filter(r => r.isThrowbackRetest)
                .sort((a, b) => Number(b.qualityScore || 0) - Number(a.qualityScore || 0));
        } else if (activeSpotlight === 'COILS') {
            items = base.filter(r => r.setupStage === 'COILING')
                .sort((a, b) => Number(b.pctAboveAth ?? -99) - Number(a.pctAboveAth ?? -99));
        } else if (activeSpotlight === 'SECULAR') {
            items = base.filter(r => Number(r.yearsBelowAth || 0) >= 5)
                .sort((a, b) => Number(b.yearsBelowAth || 0) - Number(a.yearsBelowAth || 0));
        } else {
            items = base.filter(r => Number(r.convergence_count || 0) >= 2)
                .sort((a, b) => (Number(b.convergence_count || 0) - Number(a.convergence_count || 0)) || (Number(b.qualityScore || 0) - Number(a.qualityScore || 0)));
        }

        items = items.slice(0, 20);
        if (items.length === 0) {
            track.innerHTML = `<span style="font-size:0.72rem;color:var(--myb-muted);padding:4px 6px;">No active setups in this spotlight bucket under current liquidity floor.</span>`;
        } else {
            track.innerHTML = items.map(it => {
                const sym = cleanSym(it.symbol);
                const isAct = sym === selectedSymbol;
                const pct = Number(it.pctAboveAth || 0);
                const yrs = Number(it.yearsBelowAth || 0).toFixed(1);
                let metricHtml = '';
                if (activeSpotlight === 'RETESTS') {
                    metricHtml = `<span class="myb2-spot-metric" style="color:#34d399;">${fmtPct(pct)}</span><span class="myb2-spot-sub">${yrs}Y · Q${it.qualityScore}</span>`;
                } else if (activeSpotlight === 'COILS') {
                    metricHtml = `<span class="myb2-spot-metric" style="color:#38bdf8;">${fmtPct(pct)}</span><span class="myb2-spot-sub">${yrs}Y base</span>`;
                } else if (activeSpotlight === 'SECULAR') {
                    metricHtml = `<span class="myb2-spot-metric" style="color:#60a5fa;">${yrs}Y</span><span class="myb2-spot-sub">${fmtPct(pct)} · Q${it.qualityScore}</span>`;
                } else {
                    const tags = [];
                    if (it.mcs_score !== null && it.mcs_score >= 70) tags.push(`MCS ${it.mcs_score}`);
                    if (it.ep_status === 'ACTIVE' || it.ep_active) tags.push('EP LIVE');
                    else if (it.ep_status === 'BREAKOUT_EP') tags.push('EP BO');
                    if (it.bs_active) tags.push('BS');
                    if (it.rrg_favorable) tags.push(it.rrg_quadrant === 'Leading' ? 'LEAD' : 'IMPR');
                    metricHtml = `<span class="myb2-spot-metric" style="color:#22c55e;">${it.convergence_count}×</span><span class="myb2-spot-sub">${escHtml(tags.slice(0, 2).join(' · ') || `Q${it.qualityScore}`)}</span>`;
                }
                return `<button type="button" class="myb2-spot-card ${isAct ? 'active' : ''}" onclick="window.focusMybTicker('${escHtml(sym)}')">
                    <span class="myb2-spot-sym">${escHtml(sym)}</span>
                    ${metricHtml}
                </button>`;
            }).join('');
        }

        setupSpotlightRail();
        if (typeof track._updateEdges === 'function') {
            requestAnimationFrame(() => track._updateEdges());
        }
    }

    // ── 3. Collapsible Sector Breakout Cluster & Vintage Map ────────────────
    function renderSectorClusters(all) {
        const sumEl = document.getElementById('myb2-sector-summary');
        const gridEl = document.getElementById('myb2-sector-grid');
        const clearBtn = document.getElementById('myb2-clear-sector-btn');

        const pool = liquidityFloorOn ? all.filter(r => r.passesLiquidityFloor !== false) : all;
        const map = new Map();
        pool.forEach(it => {
            const sec = (typeof it.sector === 'string' && it.sector.trim()) ? it.sector.trim() : 'NSE Equity';
            let b = map.get(sec);
            if (!b) {
                b = { sector: sec, total: 0, breakouts: 0, coils: 0, retests: 0, sumY: 0, sumQ: 0, rrg: it.rrg_quadrant || null, topSym: it.symbol, topY: Number(it.yearsBelowAth || 0), topQ: Number(it.qualityScore || 0) };
                map.set(sec, b);
            }
            b.total++;
            if (it.setupStage === 'COILING') b.coils++; else b.breakouts++;
            if (it.isThrowbackRetest) b.retests++;
            b.sumY += Number(it.yearsBelowAth || 0);
            b.sumQ += Number(it.qualityScore || 0);
            if (!b.rrg && it.rrg_quadrant) b.rrg = it.rrg_quadrant;
            if (Number(it.qualityScore || 0) > b.topQ) {
                b.topQ = Number(it.qualityScore || 0);
                b.topSym = it.symbol;
                b.topY = Number(it.yearsBelowAth || 0);
            }
        });

        const clusters = Array.from(map.values())
            .map(b => ({
                ...b,
                avgY: b.total > 0 ? (b.sumY / b.total) : 0,
                avgQ: b.total > 0 ? Math.round(b.sumQ / b.total) : 0
            }))
            .sort((a, b) => (b.total - a.total) || (b.avgQ - a.avgQ));

        if (sumEl) {
            const top3 = clusters.slice(0, 3).map(c => `${c.sector} (${c.total} · ${c.avgY.toFixed(1)}Y)`).join(' · ');
            sumEl.textContent = sectorFilter !== 'ALL'
                ? `Filtered: ${sectorFilter} · ${clusters.length} active sectors`
                : (top3 || 'No active clusters');
        }
        if (clearBtn) {
            clearBtn.style.display = sectorFilter !== 'ALL' ? 'inline-flex' : 'none';
        }
        if (!gridEl) return;

        if (clusters.length === 0) {
            gridEl.innerHTML = `<div style="font-size:0.74rem;color:var(--myb-muted);padding:8px 0;">No sector clusters available.</div>`;
            return;
        }

        const maxTotal = Math.max(1, ...clusters.map(c => c.total));
        gridEl.innerHTML = clusters.map(c => {
            const isAct = sectorFilter === c.sector;
            const boW = Math.round((c.breakouts / maxTotal) * 100);
            const coilW = Math.round((c.coils / maxTotal) * 100);
            const rrgCol = getRrgColor(c.rrg);
            return `<button type="button" class="myb2-sector-tile ${isAct ? 'active' : ''}" onclick="window.selectMybSectorCluster('${escHtml(c.sector)}')">
                <div class="myb2-sector-tile-top">
                    <span class="myb2-sector-name" title="${escHtml(c.sector)}">${escHtml(c.sector)}</span>
                    <span class="myb2-sector-count">${c.total}</span>
                </div>
                <div class="myb2-sector-bar">
                    <div style="width:${boW}%;background:#22c55e;"></div>
                    <div style="width:${coilW}%;background:#38bdf8;"></div>
                </div>
                <div class="myb2-sector-meta">
                    <span>Avg ${c.avgY.toFixed(1)}Y · Q${c.avgQ}</span>
                    <span style="color:${rrgCol};">${escHtml(c.rrg || '—')}</span>
                </div>
                <div class="myb2-sector-meta">
                    <span>${c.breakouts} BO · ${c.coils} Coil${c.retests ? ` · ${c.retests} Ret` : ''}</span>
                    <span style="color:var(--myb-text-sec);">${escHtml(cleanSym(c.topSym))}</span>
                </div>
            </button>`;
        }).join('');
    }

    // ── 4. High-Density Breakout Table Renderer ─────────────────────────────
    function renderTable() {
        const tbody = document.getElementById('myb2-table-body');
        const statusEl = document.getElementById('myb2-table-count');
        if (!tbody) return;

        // Update sort indicators
        document.querySelectorAll('#myb2-table thead th[data-sort]').forEach(th => {
            const col = th.getAttribute('data-sort');
            th.classList.toggle('sorted', col === sortCol);
            const arrow = th.querySelector('.myb2-sort-arrow');
            if (arrow) arrow.textContent = col === sortCol ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '';
        });
        document.querySelectorAll('#myb2-table thead [data-sort-sub]').forEach(sub => {
            const col = sub.getAttribute('data-sort-sub');
            const isActive = col === sortCol;
            sub.classList.toggle('sorted', isActive);
            const arrow = sub.querySelector('.myb2-sort-arrow-sub');
            if (arrow) arrow.textContent = isActive ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '';
        });
        const dateBtn = document.getElementById('myb2-sort-date-btn');
        if (dateBtn) {
            const isDateSorted = sortCol === 'breakoutDate';
            dateBtn.classList.toggle('active', isDateSorted);
            dateBtn.textContent = isDateSorted
                ? (sortDir === 'desc' ? 'Newest BO ↓' : 'Oldest BO ↑')
                : 'Sort by Date';
        }

        const hiddenByFloor = liquidityFloorOn ? rawRows.filter(r => r.passesLiquidityFloor === false).length : 0;
        if (statusEl) {
            statusEl.innerHTML = `Showing <strong>${filteredRows.length}</strong> of ${rawRows.length} multi-year setups${hiddenByFloor > 0 ? ` · ${hiddenByFloor} illiquid hidden` : ''}${sectorFilter !== 'ALL' ? ` · Sector: ${escHtml(sectorFilter)}` : ''}`;
        }

        if (filteredRows.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8"><div class="myb2-empty">
                <span>No multi-year breakouts or coils match the current filter combination.</span>
                <button type="button" class="myb2-btn myb2-btn-primary" onclick="window.resetMybTerminalFilters()">Reset Filters</button>
            </div></td></tr>`;
            return;
        }

        tbody.innerHTML = filteredRows.map(it => {
            const sym = cleanSym(it.symbol);
            const isSel = sym === selectedSymbol;
            const st = getStageDescriptor(it);
            const pct = Number(it.pctAboveAth || 0);
            const pctCol = pct < 0 ? '#38bdf8' : (pct <= 8 ? '#22c55e' : (pct <= 18 ? '#60a5fa' : '#f59e0b'));
            const yrs = Number(it.yearsBelowAth || 0);
            const vr = Number(it.volumeRatio || 0);
            const volCol = vr >= 2.0 ? '#22c55e' : (vr >= 1.5 ? '#34d399' : '#94a3b8');
            const q = Number(it.qualityScore || 0);
            const qCol = getQualityColor(q);
            const rs = Number(it.rsVsNifty || 1);
            const mmUp = it.measuredMove?.upsideToT1Pct;
            const mmT1 = it.measuredMove?.target1;

            // Cross-engine compact unboxed text strip
            const ceParts = [];
            if (it.mcs_score !== null && it.mcs_score !== undefined) {
                const d5 = Number(it.mcs_delta_5d || 0);
                ceParts.push(`<span class="${it.mcs_score >= 70 ? 'myb2-ce-hit' : ''}">MCS ${it.mcs_score}${d5 > 0 ? `+${d5}` : (d5 < 0 ? `${d5}` : '')}</span>`);
            }
            const epDet = it.ep_details || null;
            const epTip = epDet && epDet.ep_date
                ? `${epDet.ep_type || 'EP'} on ${epDet.ep_date}${epDet.day_change_pct !== null ? ` (+${epDet.day_change_pct}%)` : ''}${epDet.vol_ratio ? ` · ${epDet.vol_ratio}× Vol` : ''}${epDet.ep_score ? ` · Score ${epDet.ep_score}` : ''}`
                : 'Episodic Pivot';
            if (it.ep_status === 'ACTIVE' || it.ep_active) {
                ceParts.push(`<span class="myb2-ce-ep" title="${escHtml(epTip)}">EP LIVE</span>`);
            } else if (it.ep_status === 'BREAKOUT_EP') {
                ceParts.push(`<span style="color:#38bdf8;font-weight:700;" title="${escHtml(epTip)}">EP BO</span>`);
            } else if (it.ep_status === 'RECENT') {
                ceParts.push(`<span style="color:#94a3b8;font-weight:600;" title="${escHtml(epTip)}">EP</span>`);
            }
            if (it.bs_active) ceParts.push(`<span class="myb2-ce-bs">BS</span>`);
            if (it.rrg_quadrant) ceParts.push(`<span style="color:${getRrgColor(it.rrg_quadrant)};">${escHtml(it.rrg_quadrant.slice(0, 4))}</span>`);
            if (it.news_count > 0) ceParts.push(`<span>${it.news_count}N</span>`);

            return `<tr data-symbol="${escHtml(sym)}" class="${isSel ? 'selected' : ''}" onclick="window.selectMybRow('${escHtml(sym)}')">
                <td>
                    <div class="myb2-sym-cell">
                        <div class="myb2-sym-top">
                            <span class="myb2-sym-name">${escHtml(sym)}</span>
                            ${window.NseRisk ? window.NseRisk.renderInlineTags(sym, { maxTags: 2 }) : ''}
                            <span class="myb2-sym-mcap">${fmtMcap(it.marketCapCr)}</span>
                        </div>
                        <div class="myb2-sym-sub">${window.StockTaxonomy ? window.StockTaxonomy.renderInline(sym, { fallbackSector: it.sector || 'NSE Equity' }) : escHtml(it.sector || 'NSE Equity')}</div>
                        ${ceParts.length ? `<div class="myb2-ce-line">${ceParts.join(' · ')}</div>` : ''}
                    </div>
                </td>
                <td>
                    <div class="myb2-stage-txt" style="color:${st.color};">${st.label}</div>
                    <div class="myb2-stage-sub">${st.sub}</div>
                </td>
                <td class="myb2-num">
                    <div style="font-weight:700;color:var(--myb-text);">${fmtInr(it.currentPrice)}</div>
                    <div class="myb2-stage-sub">${it.breakoutType === 'RES_3Y_BREAKOUT' ? '3Y Res' : 'ATH'} ${fmtInr(it.priorAthPrice)}</div>
                </td>
                <td class="myb2-num">
                    <div style="font-weight:700;color:${pctCol};">${fmtPct(pct)}</div>
                    <div class="myb2-stage-sub">${it.setupStage === 'COILING' ? 'Below pivot' : `${it.daysSinceBreakout || 0}d ago`}</div>
                </td>
                <td class="myb2-num">
                    <div style="font-weight:700;color:${yrs >= 5 ? '#38bdf8' : 'var(--myb-text)'};">${yrs.toFixed(1)}Y</div>
                    <div class="myb2-stage-sub">${fmtDateShort(it.breakoutDate)}</div>
                </td>
                <td class="myb2-num">
                    <div style="font-weight:700;color:${volCol};">${vr > 0 ? vr.toFixed(1) + '×' : '—'}</div>
                    <div class="myb2-stage-sub">${it.avgTurnover20dCr ? '₹' + Number(it.avgTurnover20dCr).toFixed(1) + 'Cr' : '—'}</div>
                </td>
                <td class="myb2-num">
                    <div class="myb2-qbar-wrap">
                        <div class="myb2-qbar"><div class="myb2-qbar-fill" style="width:${q}%;background:${qCol};"></div></div>
                        <span style="font-weight:700;color:${qCol};">${q}</span>
                    </div>
                    <div class="myb2-stage-sub">RS ${rs.toFixed(2)}×</div>
                </td>
                <td class="myb2-num">
                    <div style="font-weight:700;color:${mmUp > 0 ? '#34d399' : '#94a3b8'};">${mmUp !== undefined ? fmtPct(mmUp, 0) : '—'}</div>
                    <div class="myb2-stage-sub">${mmT1 ? 'T1 ' + fmtInr(mmT1, 0) : '—'}</div>
                </td>
            </tr>`;
        }).join('');
    }

    // ── 5. Docked Right Base Inspector ──────────────────────────────────────
    function renderInspectorEmpty() {
        const body = document.getElementById('myb2-insp-body');
        const symEl = document.getElementById('myb2-insp-sym');
        const pxEl = document.getElementById('myb2-insp-price');
        const metaEl = document.getElementById('myb2-insp-meta');
        const footer = document.getElementById('myb2-insp-footer');
        if (symEl) symEl.textContent = 'No Setup Selected';
        if (pxEl) pxEl.textContent = '—';
        if (metaEl) metaEl.textContent = 'Select a ticker from the table or spotlight rail.';
        if (body) body.innerHTML = `<div class="myb2-empty">Click any multi-year breakout or coil row to inspect its weekly base structure, 1R position sizer, and institutional thesis.</div>`;
        if (footer) footer.innerHTML = '';
    }

    function getDefaultEntryAndStop(item) {
        const cur = Number(item.currentPrice || 0);
        const ath = Number(item.priorAthPrice || cur);
        const entry = customEntryVal !== null
            ? customEntryVal
            : (item.setupStage === 'COILING' ? Number((ath * 1.003).toFixed(2)) : cur);

        let stop;
        if (stopAnchor === 'custom' && customStopVal !== null && customStopVal > 0) {
            stop = customStopVal;
        } else if (stopAnchor === 'tight_6') {
            stop = Number((entry * 0.94).toFixed(2));
        } else if (stopAnchor === 'base_cushion') {
            stop = Number((entry * 0.90).toFixed(2));
        } else {
            // Default: ATH Pivot Retest stop (-4% below prior ATH, capped at -8% from entry)
            const athStop = ath * 0.96;
            stop = Number(Math.min(entry * 0.985, Math.max(entry * 0.90, athStop)).toFixed(2));
        }
        return { entry, stop };
    }

    function renderInspector(sym) {
        const item = findRow(sym);
        if (!item) { renderInspectorEmpty(); return; }
        const clean = cleanSym(item.symbol);
        const st = getStageDescriptor(item);
        const pct = Number(item.pctAboveAth || 0);
        const yrs = Number(item.yearsBelowAth || 0);

        // Header
        const symEl = document.getElementById('myb2-insp-sym');
        const pxEl = document.getElementById('myb2-insp-price');
        const chgEl = document.getElementById('myb2-insp-pct');
        const metaEl = document.getElementById('myb2-insp-meta');

        if (symEl) symEl.textContent = clean;
        if (pxEl) pxEl.textContent = fmtInr(item.currentPrice);
        const isRes3y = item.breakoutType === 'RES_3Y_BREAKOUT';
        if (chgEl) {
            chgEl.textContent = `${fmtPct(pct)} vs ${isRes3y ? '3Y Res' : 'ATH'}`;
            chgEl.style.color = st.color;
        }
        if (metaEl) {
            metaEl.innerHTML = `
                <span style="color:${st.color};font-weight:700;">${st.label}</span>
                <span>·</span>
                <span>${yrs.toFixed(1)}Y Base</span>
                <span>·</span>
                <span>${escHtml(item.sector || 'NSE Equity')}</span>
                <span>·</span>
                <span>${fmtMcap(item.marketCapCr)}</span>
            `;
        }

        // Sync tab highlight
        document.querySelectorAll('#view-myb .myb2-insp-tab').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-insp-tab') === inspectorTab);
        });

        const body = document.getElementById('myb2-insp-body');
        if (!body) return;

        if (inspectorTab === 'plan') {
            renderInspectorPlanTab(body, item);
            loadAndDrawBaseChart(item);
        } else if (inspectorTab === 'diagnostics') {
            renderInspectorDiagnosticsTab(body, item);
        } else {
            renderInspectorThesisTab(body, item);
        }

        renderInspectorFooter(item);
    }

    function renderInspectorPlanTab(container, item) {
        const sym = cleanSym(item.symbol);
        const mm = item.measuredMove || {};
        const { entry, stop } = getDefaultEntryAndStop(item);
        const riskPerSh = Math.max(0.05, entry - stop);
        const riskPct = entry > 0 ? (riskPerSh / entry) * 100 : 0;
        const qty = riskBudgetInr > 0 ? Math.floor(riskBudgetInr / riskPerSh) : 0;
        const capitalReq = qty * entry;
        const t1 = Number(mm.target1 || (entry + riskPerSh * 2.5));
        const rrT1 = entry > 0 && t1 > entry ? ((t1 - entry) / riskPerSh) : 0;

        container.innerHTML = `
            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">Structural Multi-Year Base Chart</span>
                    <div class="myb2-tf-switch">
                        <button type="button" class="myb2-tf-btn ${chartTf === '5y_1wk' ? 'active' : ''}" onclick="window.setMybChartTf('5y_1wk')">5Y 1W</button>
                        <button type="button" class="myb2-tf-btn ${chartTf === '10y_1mo' ? 'active' : ''}" onclick="window.setMybChartTf('10y_1mo')">10Y 1M</button>
                    </div>
                </div>
                <div class="myb2-chart-box" id="myb2-chart-box">
                    <div class="myb2-chart-readout" id="myb2-chart-readout">
                        <span>${item.breakoutType === 'RES_3Y_BREAKOUT' ? '3Y Resistance' : 'Prior ATH'} ${fmtInr(item.priorAthPrice)} (${fmtDateShort(item.priorAthDate)})${item.breakoutType === 'RES_3Y_BREAKOUT' && item.allTimeHighPrice ? ` · ATH ${fmtInr(item.allTimeHighPrice)} (${fmtPct(item.pctFromAllTimeHigh || 0)})` : ''}</span>
                        <span>Base Floor ${fmtInr(item.baseLow)}</span>
                    </div>
                    <div id="myb2-chart-canvas" style="min-height:148px;display:flex;align-items:center;justify-content:center;color:var(--myb-muted);font-size:0.73rem;">
                        Loading multi-year candles...
                    </div>
                </div>
            </div>

            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">Measured-Move Structural Targets</span>
                    <span style="font-family:var(--myb-font-mono);font-size:0.68rem;color:var(--myb-muted);">Depth ${Number(mm.baseDepthPct || item.consolidationRange || 0).toFixed(0)}%</span>
                </div>
                <div class="myb2-kv-grid myb2-kv-grid-3">
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">${item.breakoutType === 'RES_3Y_BREAKOUT' ? '3Y Res Pivot' : 'Prior ATH Pivot'}</span>
                        <span class="myb2-kv-val" style="color:${item.breakoutType === 'RES_3Y_BREAKOUT' ? '#a78bfa' : '#38bdf8'};">${fmtInr(item.priorAthPrice)}</span>
                        <span class="myb2-kv-sub">${fmtDateShort(item.priorAthDate)}</span>
                    </div>
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">1.0× Target</span>
                        <span class="myb2-kv-val" style="color:#22c55e;">${fmtInr(mm.target1, 0)}</span>
                        <span class="myb2-kv-sub">${fmtPct(mm.upsideToT1Pct || 0, 0)} upside</span>
                    </div>
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">1.618× Secular</span>
                        <span class="myb2-kv-val" style="color:#34d399;">${fmtInr(mm.target2, 0)}</span>
                        <span class="myb2-kv-sub">${fmtPct(mm.upsideToT2Pct || 0, 0)} upside</span>
                    </div>
                </div>
            </div>

            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">1R Position Sizer &amp; Stop Anchor</span>
                    <span id="myb2-sizer-rr" style="font-family:var(--myb-font-mono);font-size:0.71rem;color:${rrT1 >= 2 ? '#22c55e' : '#f59e0b'};font-weight:700;">R:R 1:${rrT1.toFixed(1)} to T1</span>
                </div>
                <div class="myb2-anchor-row">
                    <button type="button" class="myb2-anchor-btn ${stopAnchor === 'ath_retest' ? 'active' : ''}" onclick="window.setMybStopAnchor('ath_retest')">ATH -4%</button>
                    <button type="button" class="myb2-anchor-btn ${stopAnchor === 'tight_6' ? 'active' : ''}" onclick="window.setMybStopAnchor('tight_6')">Tight -6%</button>
                    <button type="button" class="myb2-anchor-btn ${stopAnchor === 'base_cushion' ? 'active' : ''}" onclick="window.setMybStopAnchor('base_cushion')">Base -10%</button>
                    <button type="button" class="myb2-anchor-btn ${stopAnchor === 'custom' ? 'active' : ''}" onclick="window.setMybStopAnchor('custom')">Custom</button>
                </div>
                <div class="myb2-sizer-row">
                    <div class="myb2-input-wrap">
                        <label class="myb2-input-label" for="myb2-risk-inr">1R Risk Budget (₹)</label>
                        <input id="myb2-risk-inr" type="number" min="500" step="500" class="myb2-num-input" value="${riskBudgetInr}" oninput="window.recalcMybSizer('${escHtml(sym)}')" />
                    </div>
                    <div class="myb2-input-wrap">
                        <label class="myb2-input-label" for="myb2-entry-px">Entry / Trigger (₹)</label>
                        <input id="myb2-entry-px" type="number" step="0.05" class="myb2-num-input" value="${entry}" oninput="window.recalcMybSizer('${escHtml(sym)}', true)" />
                    </div>
                </div>
                <div class="myb2-sizer-row">
                    <div class="myb2-input-wrap">
                        <label class="myb2-input-label" for="myb2-stop-px">Invalidation Stop (₹)</label>
                        <input id="myb2-stop-px" type="number" step="0.05" class="myb2-num-input" value="${stop}" oninput="window.recalcMybSizer('${escHtml(sym)}', false, true)" />
                    </div>
                    <div class="myb2-kv-cell" style="justify-content:center;">
                        <span class="myb2-kv-label">Stop Distance</span>
                        <span class="myb2-kv-val" id="myb2-sizer-risk-pct" style="color:${riskPct > 9 ? '#f59e0b' : '#f1f5f9'};">${riskPct.toFixed(2)}% (₹${riskPerSh.toFixed(2)}/sh)</span>
                    </div>
                </div>
                <div class="myb2-kv-grid">
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">Position Size</span>
                        <span class="myb2-kv-val" id="myb2-sizer-qty" style="color:#38bdf8;">${qty.toLocaleString('en-IN')} shares</span>
                        <span class="myb2-kv-sub" id="myb2-sizer-actual-risk">Risk ₹${Math.round(qty * riskPerSh).toLocaleString('en-IN')}</span>
                    </div>
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">Capital Deployed</span>
                        <span class="myb2-kv-val" id="myb2-sizer-cap">₹${Math.round(capitalReq).toLocaleString('en-IN')}</span>
                        <span class="myb2-kv-sub">CNC Positional</span>
                    </div>
                </div>
            </div>
        `;
    }

    function renderInspectorDiagnosticsTab(container, item) {
        const sym = cleanSym(item.symbol);
        const qb = item.qualityBreakdown || { ageScore: 0, volScore: 0, rsScore: 0, proximityScore: 0, liqScore: 0, tightScore: 0 };
        const liqTight = Number(qb.liqScore || 0) + Number(qb.tightScore || 0);
        const factors = [
            { name: 'Base Duration (Supply Exhaustion)', pts: Number(qb.ageScore || 0), max: 25, note: `${Number(item.yearsBelowAth || 0).toFixed(1)}Y consolidation` },
            { name: item.setupStage === 'COILING' ? 'Coil Contraction Readiness' : 'Breakout Volume Expansion', pts: Number(qb.volScore || 0), max: 20, note: `${Number(item.volumeRatio || 0).toFixed(1)}× vs 20D avg` },
            { name: 'Relative Strength vs Nifty 50', pts: Number(qb.rsScore || 0), max: 20, note: `${Number(item.rsVsNifty || 1).toFixed(2)}× RS ratio` },
            { name: 'Pivot Proximity / Anti-Extension', pts: Number(qb.proximityScore || 0), max: 20, note: `${fmtPct(item.pctAboveAth || 0)} vs Prior ATH` },
            { name: 'Liquidity & Pre-Breakout Tightness', pts: liqTight, max: 15, note: `₹${Number(item.avgTurnover20dCr || 0).toFixed(1)}Cr/d · ${item.recentTightnessPct ? item.recentTightnessPct + '% tight' : 'base ' + Math.round(item.consolidationRange || 0) + '%'}` }
        ];

        // Automatic diagnostic callouts
        const diags = [];
        if (item.isThrowbackRetest) {
            diags.push({ color: '#34d399', text: 'Prime ATH Throwback: Price is retesting prior multi-year resistance as fresh support within +3.5% of pivot.' });
        } else if (item.setupStage === 'COILING') {
            diags.push({ color: '#38bdf8', text: `Pre-Breakout Coil: Trading ${Math.abs(Number(item.pctAboveAth || 0)).toFixed(1)}% below multi-year ATH. Arm an alert at ${fmtInr(item.priorAthPrice)}.` });
        } else if (item.extensionTier === 'EXTENDED') {
            diags.push({ color: '#f59e0b', text: `Chase Risk Warning: Extended ${fmtPct(item.pctAboveAth)} above prior ATH. Wait for a multi-day handle or throwback toward ${fmtInr(item.priorAthPrice)}.` });
        }
        if (Number(item.volumeRatio || 0) >= 2.0) {
            diags.push({ color: '#22c55e', text: `Institutional Footprint: Confirmed ${Number(item.volumeRatio).toFixed(1)}× volume expansion on breakout.` });
        } else if (item.setupStage === 'BREAKOUT' && Number(item.volumeRatio || 0) < 1.3) {
            diags.push({ color: '#f59e0b', text: `Muted Breakout Volume (${Number(item.volumeRatio || 0).toFixed(1)}×): Requires follow-through demand to avoid a false breakout trap.` });
        }
        if (item.passesLiquidityFloor === false) {
            diags.push({ color: '#ef4444', text: `Liquidity Caution: Counter falls below the ₹20 price or ₹2 Cr average daily turnover floor.` });
        }

        // EP status diagnostic callout
        const ep = item.ep_details || null;
        const epStatus = item.ep_status || (item.ep_active ? 'ACTIVE' : 'NONE');
        if (epStatus === 'ACTIVE' && ep) {
            diags.push({
                color: '#34d399',
                text: `Active Episodic Pivot (${ep.ep_type || 'EP'} · ${ep.ep_date || 'Live'}): ${ep.day_change_pct !== null ? `+${ep.day_change_pct}%` : 'Surge'}${ep.vol_ratio ? ` on ${ep.vol_ratio}× volume` : ''}${ep.ep_score ? ` (Score ${ep.ep_score}/100)` : ''}.`
            });
        } else if (epStatus === 'BREAKOUT_EP' && ep) {
            const relBo = ep.days_vs_breakout === 0 ? 'exact breakout day' : `${ep.days_vs_breakout > 0 ? '+' : ''}${ep.days_vs_breakout}d vs breakout`;
            diags.push({
                color: '#38bdf8',
                text: `Breakout-Launch EP Confirmed (${ep.ep_date || '—'}, ${relBo}): ${ep.day_change_pct !== null ? `+${ep.day_change_pct}%` : 'Thrust'}${ep.vol_ratio ? ` on ${ep.vol_ratio}× volume` : ''} launched the multi-year breakout.`
            });
        } else if (epStatus === 'NONE' && item.setupStage === 'BREAKOUT') {
            diags.push({
                color: '#f59e0b',
                text: `No EP Catalyst Detected: Multi-year breakouts without an Episodic Pivot carry higher false-breakout or slow-grind risk. Run Live EP Check or monitor for an earnings/volume thrust.`
            });
        }

        const mcsTxt = item.mcs_score !== null && item.mcs_score !== undefined
            ? `${item.mcs_score}/100${item.mcs_delta_5d ? ` (${item.mcs_delta_5d > 0 ? '+' : ''}${item.mcs_delta_5d} 5D)` : ''}`
            : 'Unscored';

        const epCardMeta = (() => {
            if (epStatus === 'ACTIVE') {
                return {
                    color: '#34d399',
                    val: `Active EP${ep?.ep_score ? ` · ${ep.ep_score}` : (ep?.vol_ratio ? ` · ${ep.vol_ratio}×` : '')}`,
                    sub: ep?.in_ep_engine ? 'Open EP details →' : `${ep?.ep_date ? fmtDateShort(ep.ep_date) : 'Live surge'} · Check EP →`
                };
            }
            if (epStatus === 'BREAKOUT_EP') {
                return {
                    color: '#38bdf8',
                    val: `Breakout EP${ep?.vol_ratio ? ` · ${ep.vol_ratio}×` : ''}`,
                    sub: `${ep?.ep_date ? fmtDateShort(ep.ep_date) : 'BO launch'}${ep?.in_ep_engine ? ' · Open EP →' : ' · Check Live →'}`
                };
            }
            if (epStatus === 'RECENT') {
                return {
                    color: '#94a3b8',
                    val: `Recent EP${ep?.ep_score ? ` · ${ep.ep_score}` : ''}`,
                    sub: `${ep?.ep_date ? fmtDateShort(ep.ep_date) : 'Last 90D'}${ep?.in_ep_engine ? ' · Open EP →' : ' · Check Live →'}`
                };
            }
            return {
                color: 'var(--myb-muted)',
                val: 'No Active EP',
                sub: 'Click to run live EP check →'
            };
        })();

        const epStatusLabel = epStatus === 'ACTIVE'
            ? { text: 'ACTIVE EP', color: '#22c55e' }
            : (epStatus === 'BREAKOUT_EP'
                ? { text: 'BREAKOUT-DAY EP', color: '#38bdf8' }
                : (epStatus === 'RECENT'
                    ? { text: 'RECENT EP', color: '#94a3b8' }
                    : { text: 'NO EP DETECTED', color: '#f59e0b' }));

        const boTimingTxt = ep && ep.days_vs_breakout !== null && ep.days_vs_breakout !== undefined
            ? (ep.days_vs_breakout === 0 ? 'On BO Day' : `${ep.days_vs_breakout > 0 ? '+' : ''}${ep.days_vs_breakout}d vs BO`)
            : (ep?.days_ago !== null && ep?.days_ago !== undefined ? `${ep.days_ago}d ago` : '—');

        const epMoveTxt = ep
            ? `${ep.day_change_pct !== null && ep.day_change_pct !== undefined ? fmtPct(ep.day_change_pct) : '—'}${ep.gap_pct !== null && ep.gap_pct !== undefined ? ` · Gap ${fmtPct(ep.gap_pct)}` : ''}`
            : '—';

        const epVolTxt = ep && ep.vol_ratio
            ? `${ep.vol_ratio}× RVOL${ep.close_loc_pct ? ` · ${ep.close_loc_pct}% DCR` : ''}`
            : '—';

        const epScoreOrWl = (() => {
            if (!ep) return { val: '—', sub: 'Not on EP Watchlist' };
            if (ep.entry_price && ep.stop_price) {
                const wlTag = ep.watchlist_status ? `${ep.watchlist_status}` : 'EP Watchlist';
                const rTxt = ep.r_achieved ? ` · ${ep.r_achieved > 0 ? '+' : ''}${ep.r_achieved}R` : '';
                return {
                    val: `${ep.ep_score ? ep.ep_score + '/100 · ' : ''}${wlTag}`,
                    sub: `Entry ${fmtInr(ep.entry_price, 0)} · Stop ${fmtInr(ep.stop_price, 0)}${rTxt}`
                };
            }
            if (ep.ep_score !== null && ep.ep_score !== undefined) {
                return {
                    val: `${ep.ep_score} / 100${ep.confidence ? ` · ${ep.confidence}` : ''}`,
                    sub: ep.setup_state ? ep.setup_state.replace(/_/g, ' ') : 'EP Engine verified'
                };
            }
            return {
                val: ep.source === 'BREAKOUT_OHLCV' ? 'OHLCV Pivot' : 'Live Scan',
                sub: 'Price/Volume thrust verified'
            };
        })();

        const headlines = Array.isArray(item.news_headlines) ? item.news_headlines.slice(0, 4) : [];

        container.innerHTML = `
            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">5-Factor Quality Breakdown</span>
                    <span style="font-family:var(--myb-font-mono);font-size:0.8rem;font-weight:700;color:${getQualityColor(item.qualityScore || 0)};">${item.qualityScore || 0} / 100</span>
                </div>
                <div class="myb2-factor-list">
                    ${factors.map(f => {
                        const pct = Math.min(100, Math.round((f.pts / f.max) * 100));
                        const col = pct >= 75 ? '#22c55e' : (pct >= 50 ? '#38bdf8' : '#f59e0b');
                        return `<div class="myb2-factor-row">
                            <div class="myb2-factor-top">
                                <span class="myb2-factor-name">${f.name}</span>
                                <span class="myb2-factor-pts">${f.pts}/${f.max} · ${escHtml(f.note)}</span>
                            </div>
                            <div class="myb2-factor-track"><div class="myb2-factor-fill" style="width:${pct}%;background:${col};"></div></div>
                        </div>`;
                    }).join('')}
                </div>
            </div>

            <div class="myb2-section" id="myb2-ep-panel">
                <div class="myb2-section-head">
                    <div style="display:inline-flex;align-items:center;gap:8px;">
                        <span class="myb2-section-title">Episodic Pivot (EP) Verification</span>
                        <span style="font-family:var(--myb-font-mono);font-size:0.68rem;font-weight:700;color:${epStatusLabel.color};">${epStatusLabel.text}</span>
                    </div>
                    <div style="display:inline-flex;align-items:center;gap:6px;">
                        <button type="button" class="myb2-btn myb2-btn-sm" id="myb2-btn-check-ep" onclick="window.checkMybLiveEp('${escHtml(sym)}')" title="Scan live quote, EP Engine, and 6M daily bars for an active or breakout-day EP">Check Live EP</button>
                        ${ep?.in_ep_engine ? `<button type="button" class="myb2-btn myb2-btn-sm" onclick="window.openMybEpTerminal('${escHtml(sym)}')" title="Open full EP setup details">EP Details →</button>` : ''}
                    </div>
                </div>
                ${epStatus !== 'NONE' && ep ? `
                    <div class="myb2-kv-grid">
                        <div class="myb2-kv-cell">
                            <span class="myb2-kv-label">EP Type · Date</span>
                            <span class="myb2-kv-val" style="font-size:0.74rem;color:${epStatusLabel.color};">${escHtml(ep.ep_type || 'Episodic Pivot')}</span>
                            <span class="myb2-kv-sub">${ep.ep_date ? fmtDateShort(ep.ep_date) : 'Live'} · ${escHtml(boTimingTxt)}</span>
                        </div>
                        <div class="myb2-kv-cell">
                            <span class="myb2-kv-label">EP Day Move · Gap</span>
                            <span class="myb2-kv-val" style="font-size:0.74rem;color:#22c55e;">${escHtml(epMoveTxt)}</span>
                            <span class="myb2-kv-sub">${ep.source === 'EP_WATCHLIST' ? 'EP Watchlist' : (ep.source === 'EP_ENGINE' ? 'EP Engine' : 'Daily OHLCV')}</span>
                        </div>
                        <div class="myb2-kv-cell">
                            <span class="myb2-kv-label">Volume Thrust · DCR</span>
                            <span class="myb2-kv-val" style="font-size:0.74rem;color:#38bdf8;">${escHtml(epVolTxt)}</span>
                            <span class="myb2-kv-sub">Institutional footprint</span>
                        </div>
                        <div class="myb2-kv-cell">
                            <span class="myb2-kv-label">EP Score / Levels</span>
                            <span class="myb2-kv-val" style="font-size:0.74rem;">${escHtml(epScoreOrWl.val)}</span>
                            <span class="myb2-kv-sub">${escHtml(epScoreOrWl.sub)}</span>
                        </div>
                    </div>
                    ${ep.breakout_ep ? `
                        <div class="myb2-diag-item" style="border-color:rgba(56,189,248,0.32);">
                            <span style="color:#38bdf8;font-weight:700;">Breakout-Launch EP (${escHtml(fmtDateShort(ep.breakout_ep.date))}):</span>
                            ${fmtPct(ep.breakout_ep.day_change_pct)} (Gap ${fmtPct(ep.breakout_ep.gap_pct)}) on <strong>${ep.breakout_ep.vol_ratio}× Vol</strong> (${ep.breakout_ep.close_loc_pct}% DCR · ${ep.breakout_ep.days_vs_breakout === 0 ? 'Exact BO day' : `${ep.breakout_ep.days_vs_breakout > 0 ? '+' : ''}${ep.breakout_ep.days_vs_breakout}d vs BO`}).
                        </div>
                    ` : ''}
                    ${ep.notes ? `
                        <div class="myb2-thesis-block">
                            <span class="myb2-thesis-label">EP Catalyst Note</span>
                            <p class="myb2-thesis-text">${escHtml(ep.notes)}</p>
                        </div>
                    ` : ''}
                ` : `
                    <div style="font-size:0.73rem;color:var(--myb-muted);line-height:1.45;">
                        No Active, Breakout-Day, or Recent (90D) Episodic Pivot found in the EP Engine or daily history for <strong>${escHtml(sym)}</strong>. Click <strong>Check Live EP</strong> to run a live 6-month OHLCV &amp; intraday scan.
                    </div>
                `}
            </div>

            ${diags.length ? `
            <div class="myb2-section">
                <span class="myb2-section-title">Execution Diagnostics</span>
                <div class="myb2-diag-list">
                    ${diags.map(d => `<div class="myb2-diag-item" style="border-color:${d.color}44;"><span style="color:${d.color};font-weight:700;">Note:</span> ${escHtml(d.text)}</div>`).join('')}
                </div>
            </div>` : ''}

            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">Cross-Engine Convergence</span>
                    <span style="font-family:var(--myb-font-mono);font-size:0.72rem;color:${(item.convergence_count || 0) >= 2 ? '#22c55e' : 'var(--myb-muted)'};font-weight:700;">${item.convergence_count || 0} / 5 Engines</span>
                </div>
                <div class="myb2-ce-grid">
                    <div class="myb2-ce-card clickable" onclick="window.jumpFromMybToMcs('${escHtml(sym)}')" title="Open in Momentum Confidence Score">
                        <span class="myb2-kv-label">Momentum Score™</span>
                        <span class="myb2-kv-val" style="color:${(item.mcs_score || 0) >= 70 ? '#22c55e' : 'var(--myb-text)'};">${mcsTxt}</span>
                        <span class="myb2-kv-sub">Inspect 5 pillars →</span>
                    </div>
                    <div class="myb2-ce-card">
                        <span class="myb2-kv-label">Sector RRG Quadrant</span>
                        <span class="myb2-kv-val" style="color:${getRrgColor(item.rrg_quadrant)};">${escHtml(item.rrg_quadrant || 'Neutral')}</span>
                        <span class="myb2-kv-sub">${escHtml(item.sector || 'NSE Equity')}</span>
                    </div>
                    <div class="myb2-ce-card clickable" onclick="${ep?.in_ep_engine ? `window.openMybEpTerminal('${escHtml(sym)}')` : `window.checkMybLiveEp('${escHtml(sym)}')`}" title="${ep?.in_ep_engine ? 'Open Episodic Pivot details' : 'Run live EP check'}">
                        <span class="myb2-kv-label">Episodic Pivot (EP)</span>
                        <span class="myb2-kv-val" style="color:${epCardMeta.color};">${escHtml(epCardMeta.val)}</span>
                        <span class="myb2-kv-sub">${escHtml(epCardMeta.sub)}</span>
                    </div>
                    <div class="myb2-ce-card">
                        <span class="myb2-kv-label">Bull Snort Signal</span>
                        <span class="myb2-kv-val" style="color:${item.bs_active ? '#f59e0b' : 'var(--myb-muted)'};">${item.bs_active ? 'Active' : 'Inactive'}</span>
                        <span class="myb2-kv-sub">High-momentum thrust</span>
                    </div>
                </div>
            </div>

            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">72h NSE Catalyst News</span>
                    <span style="font-family:var(--myb-font-mono);font-size:0.69rem;color:var(--myb-muted);">${item.news_count || 0} items</span>
                </div>
                ${headlines.length ? `<div class="myb2-news-list">${headlines.map(h => {
                    const title = typeof h === 'string' ? h : (h.title || h.headline || 'NSE Update');
                    const src = typeof h === 'object' ? (h.source || h.catalyst || 'NSE') : 'NSE';
                    const url = typeof h === 'object' && h.url ? h.url : null;
                    return url
                        ? `<a class="myb2-news-item" href="${escHtml(url)}" target="_blank" rel="noopener noreferrer"><span>${escHtml(title)}</span><span class="myb2-news-meta">${escHtml(src)}</span></a>`
                        : `<div class="myb2-news-item"><span>${escHtml(title)}</span><span class="myb2-news-meta">${escHtml(src)}</span></div>`;
                }).join('')}</div>` : `<div style="font-size:0.73rem;color:var(--myb-muted);">No material 72h NSE news headlines indexed for ${escHtml(sym)}.</div>`}
            </div>
        `;
    }

    function renderInspectorThesisTab(container, item) {
        const sym = cleanSym(item.symbol);
        const cached = thesisCache.get(sym);
        if (cached) {
            renderThesisContent(container, item, cached);
            return;
        }
        container.innerHTML = `
            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">Institutional Breakout Thesis</span>
                </div>
                <div class="myb2-thesis-block" style="gap:8px;align-items:flex-start;">
                    <p class="myb2-thesis-text">Synthesize supply exhaustion across the ${Number(item.yearsBelowAth || 0).toFixed(1)}-year base, volume footprint, risk-reward entry zone, and failure invalidation triggers for <strong>${escHtml(sym)}</strong>.</p>
                    <button type="button" class="myb2-btn myb2-btn-primary" onclick="window.loadMybThesis('${escHtml(sym)}', true)">
                        <i data-lucide="sparkles" style="width:13px;height:13px;"></i>
                        <span>Generate Breakout Thesis</span>
                    </button>
                </div>
            </div>
        `;
        refreshIcons(container);
        // Auto-load thesis seamlessly when user opens Tab 3
        window.loadMybThesis(sym, false);
    }

    function renderThesisContent(container, item, data) {
        const sym = cleanSym(item.symbol);
        const conv = String(data.conviction || 'MEDIUM').toUpperCase();
        const convCol = conv === 'HIGH' ? '#22c55e' : (conv === 'MEDIUM' ? '#38bdf8' : '#f59e0b');
        const tp = data.trade_plan || {};

        container.innerHTML = `
            <div class="myb2-section">
                <div class="myb2-section-head">
                    <span class="myb2-section-title">Institutional Breakout Thesis</span>
                    <div style="display:inline-flex;align-items:center;gap:8px;">
                        <span style="font-family:var(--myb-font-mono);font-size:0.71rem;font-weight:700;color:${convCol};">${escHtml(conv)} CONVICTION</span>
                        <button type="button" class="myb2-btn myb2-btn-sm" onclick="window.loadMybThesis('${escHtml(sym)}', true)" title="Regenerate thesis">Refresh</button>
                    </div>
                </div>
                <div class="myb2-thesis-block">
                    <span class="myb2-thesis-label">Core Thesis &amp; Catalyst</span>
                    <p class="myb2-thesis-text">${escHtml(data.thesis || '—')}</p>
                </div>
                <div class="myb2-thesis-block">
                    <span class="myb2-thesis-label">Structural Base &amp; Supply Exhaustion</span>
                    <p class="myb2-thesis-text">${escHtml(data.structural_setup || '—')}</p>
                </div>
                <div class="myb2-thesis-block">
                    <span class="myb2-thesis-label">Volume Footprint</span>
                    <p class="myb2-thesis-text">${escHtml(data.volume_quality || '—')}</p>
                </div>
                <div class="myb2-kv-grid">
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">Entry Zone</span>
                        <span class="myb2-kv-val" style="font-size:0.74rem;">${escHtml(tp.entry_zone || '—')}</span>
                    </div>
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">Horizon · R:R</span>
                        <span class="myb2-kv-val" style="font-size:0.74rem;color:#22c55e;">${escHtml(tp.risk_reward_ratio || '—')}</span>
                        <span class="myb2-kv-sub">${escHtml(tp.time_horizon || 'Positional')}</span>
                    </div>
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">Retest Stop</span>
                        <span class="myb2-kv-val" style="color:#f87171;">${tp.stop_loss ? fmtInr(tp.stop_loss) : '—'}</span>
                    </div>
                    <div class="myb2-kv-cell">
                        <span class="myb2-kv-label">Measured Targets</span>
                        <span class="myb2-kv-val" style="color:#34d399;font-size:0.74rem;">${tp.target_1 ? fmtInr(tp.target_1, 0) : '—'} / ${tp.target_2 ? fmtInr(tp.target_2, 0) : '—'}</span>
                    </div>
                </div>
                <div class="myb2-thesis-block" style="border-color:rgba(239,68,68,0.28);">
                    <span class="myb2-thesis-label" style="color:#f87171;">Failure Modes &amp; Invalidation</span>
                    <p class="myb2-thesis-text">${escHtml(data.failure_modes || '—')}</p>
                </div>
            </div>
        `;
    }

    window.loadMybThesis = async function (sym, force = false) {
        const clean = cleanSym(sym);
        const item = findRow(clean);
        const body = document.getElementById('myb2-insp-body');
        if (!item || !body) return;

        if (!force && thesisCache.has(clean)) {
            renderThesisContent(body, item, thesisCache.get(clean));
            return;
        }

        body.innerHTML = `
            <div class="myb2-section" style="gap:10px;">
                <span class="myb2-section-title">Synthesizing Breakout Thesis for ${escHtml(clean)}...</span>
                <div class="myb2-skel" style="height:64px;"></div>
                <div class="myb2-skel" style="height:56px;"></div>
                <div class="myb2-skel" style="height:56px;"></div>
            </div>
        `;

        try {
            const res = await fetch('/api/v1/myb/ai-analyze', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    symbol: clean,
                    currentPrice: item.currentPrice,
                    priorAthPrice: item.priorAthPrice,
                    priorAthDate: item.priorAthDate,
                    yearsBelowAth: item.yearsBelowAth,
                    breakoutDate: item.breakoutDate,
                    pctAboveAth: item.pctAboveAth,
                    volumeConfirmation: item.volumeConfirmation,
                    breakoutVolume: item.breakoutVolume,
                    avgVolume20d: item.avgVolume20d,
                    consolidationRange: item.consolidationRange,
                    baseLow: item.baseLow,
                    rsVsNifty: item.rsVsNifty,
                    sector: item.sector,
                    marketCapCr: item.marketCapCr,
                    ep_status: item.ep_status || 'NONE',
                    ep_details: item.ep_details || null,
                    force: !!force
                })
            });
            const json = await res.json();
            if (!json.success || !json.data) throw new Error(json.error || 'Unable to synthesize thesis');
            thesisCache.set(clean, json.data);
            if (selectedSymbol === clean && inspectorTab === 'thesis') {
                renderThesisContent(body, item, json.data);
            }
        } catch (err) {
            if (selectedSymbol === clean && inspectorTab === 'thesis') {
                body.innerHTML = `<div class="myb2-empty">
                    <span>Could not load breakout thesis (${escHtml(err.message)}).</span>
                    <button type="button" class="myb2-btn myb2-btn-primary" onclick="window.loadMybThesis('${escHtml(clean)}', true)">Retry</button>
                </div>`;
            }
        }
    };

    // ── Live Multi-Year Weekly / Monthly SVG Structural Base Chart ──────────
    async function loadAndDrawBaseChart(item) {
        const sym = cleanSym(item.symbol);
        const canvas = document.getElementById('myb2-chart-canvas');
        if (!canvas) return;

        const cacheKey = `${sym}_${chartTf}`;
        let candles = candleCache.get(cacheKey);
        if (!candles) {
            canvas.innerHTML = `<div class="myb2-skel" style="width:100%;height:142px;"></div>`;
            try {
                const qs = chartTf === '10y_1mo' ? 'interval=1mo&range=10y' : 'interval=1wk&range=5y';
                const res = await fetch(`/api/chart/candles/${encodeURIComponent(sym)}?${qs}`);
                const json = await res.json();
                candles = Array.isArray(json.candles) ? json.candles.filter(c => Number(c.close) > 0) : [];
                candleCache.set(cacheKey, candles);
            } catch {
                candles = [];
            }
        }

        if (selectedSymbol !== sym || inspectorTab !== 'plan') return;
        drawBaseSvg(canvas, item, candles);
    }

    function drawBaseSvg(container, item, candles) {
        if (!candles || candles.length < 4) {
            container.innerHTML = `<div style="font-size:0.72rem;color:var(--myb-muted);padding:16px 8px;">Multi-year candle series unavailable for ${escHtml(cleanSym(item.symbol))}.</div>`;
            return;
        }

        const W = 382, H = 148, padL = 6, padR = 54, padT = 12, padB = 18;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;

        const priorAth = Number(item.priorAthPrice || 0);
        const curPx = Number(item.currentPrice || candles[candles.length - 1].close);
        const t1 = Number(item.measuredMove?.target1 || 0);

        const highs = candles.map(c => Number(c.high || c.close));
        const lows = candles.map(c => Number(c.low || c.close));
        let minP = Math.min(...lows);
        let maxP = Math.max(...highs, priorAth, curPx);
        // Include T1 reference gently only if within 1.55x of maxP so base action stays readable
        const showT1Line = t1 > 0 && t1 <= maxP * 1.45;
        if (showT1Line) maxP = Math.max(maxP, t1);

        const span = Math.max(0.01, maxP - minP);
        minP = Math.max(0, minP - span * 0.06);
        maxP = maxP + span * 0.08;
        const yRange = Math.max(0.01, maxP - minP);

        const xAt = (i) => padL + (i / Math.max(1, candles.length - 1)) * plotW;
        const yAt = (p) => padT + ((maxP - p) / yRange) * plotH;

        const pts = candles.map((c, i) => `${xAt(i).toFixed(1)},${yAt(Number(c.close)).toFixed(1)}`).join(' ');
        const areaPts = `${xAt(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${pts} ${xAt(candles.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)}`;

        const yAth = priorAth > 0 ? yAt(priorAth) : null;
        const yCur = yAt(curPx);
        const yT1 = showT1Line ? yAt(t1) : null;
        const firstDate = String(candles[0].time || '').slice(0, 7);
        const lastDate = String(candles[candles.length - 1].time || '').slice(0, 7);

        // Volume histogram at bottom 22% of plot
        const maxVol = Math.max(1, ...candles.map(c => Number(c.volume || 0)));
        const barW = Math.max(1, plotW / candles.length);
        const volBars = candles.map((c, i) => {
            const v = Number(c.volume || 0);
            const vh = (v / maxVol) * (plotH * 0.22);
            const up = Number(c.close) >= Number(c.open || c.close);
            return `<rect x="${(xAt(i) - barW * 0.4).toFixed(1)}" y="${(padT + plotH - vh).toFixed(1)}" width="${Math.max(1, barW * 0.75).toFixed(1)}" height="${vh.toFixed(1)}" fill="${up ? 'rgba(34,197,94,0.22)' : 'rgba(148,163,184,0.16)'}" />`;
        }).join('');

        // Vertical collision-avoidance for right-axis price labels (T1, Cur, ATH) so Retests & Coils stay legible
        const axisLabels = [];
        if (yT1 !== null) axisLabels.push({ key: 't1', y: yT1 + 3, fill: '#22c55e', weight: '600', text: `T1 ${Math.round(t1)}` });
        axisLabels.push({ key: 'cur', y: yCur + 3, fill: '#f1f5f9', weight: '700', text: `${Math.round(curPx)}` });
        if (yAth !== null) axisLabels.push({ key: 'ath', y: yAth + 3, fill: '#f59e0b', weight: '600', text: `ATH ${Math.round(priorAth)}` });
        axisLabels.sort((a, b) => a.y - b.y);
        const minY = padT + 4;
        const maxY = padT + plotH - 2;
        const minGap = 10.5;
        for (let i = 0; i < axisLabels.length; i++) {
            axisLabels[i].y = Math.max(minY, Math.min(maxY, axisLabels[i].y));
            if (i > 0 && axisLabels[i].y - axisLabels[i - 1].y < minGap) {
                axisLabels[i].y = axisLabels[i - 1].y + minGap;
            }
        }
        if (axisLabels.length > 0 && axisLabels[axisLabels.length - 1].y > maxY) {
            const overflow = axisLabels[axisLabels.length - 1].y - maxY;
            axisLabels[axisLabels.length - 1].y = maxY;
            for (let i = axisLabels.length - 2; i >= 0; i--) {
                axisLabels[i].y = Math.max(minY, Math.min(axisLabels[i].y - overflow, axisLabels[i + 1].y - minGap));
            }
        }
        const labelMap = Object.fromEntries(axisLabels.map(l => [l.key, l]));

        container.innerHTML = `
            <svg class="myb2-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" id="myb2-svg-el">
                <defs>
                    <linearGradient id="myb2AreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.22" />
                        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.01" />
                    </linearGradient>
                </defs>
                ${volBars}
                <polygon points="${areaPts}" fill="url(#myb2AreaGrad)" />
                <polyline points="${pts}" fill="none" stroke="#38bdf8" stroke-width="1.6" stroke-linejoin="round" />
                ${yT1 !== null ? `
                    <line x1="${padL}" y1="${yT1.toFixed(1)}" x2="${W - padR}" y2="${yT1.toFixed(1)}" stroke="#22c55e" stroke-width="1" stroke-dasharray="3,3" opacity="0.7" />
                    <text x="${W - padR + 4}" y="${labelMap.t1.y.toFixed(1)}" fill="#22c55e" font-size="8.5" font-family="JetBrains Mono, monospace">${labelMap.t1.text}</text>
                ` : ''}
                ${yAth !== null ? `
                    <line x1="${padL}" y1="${yAth.toFixed(1)}" x2="${W - padR}" y2="${yAth.toFixed(1)}" stroke="#f59e0b" stroke-width="1.15" stroke-dasharray="4,3" />
                    <text x="${W - padR + 4}" y="${labelMap.ath.y.toFixed(1)}" fill="#f59e0b" font-size="8.5" font-family="JetBrains Mono, monospace">${labelMap.ath.text}</text>
                ` : ''}
                <circle cx="${xAt(candles.length - 1).toFixed(1)}" cy="${yCur.toFixed(1)}" r="3" fill="#f1f5f9" stroke="#38bdf8" stroke-width="1.5" />
                <text x="${W - padR + 4}" y="${labelMap.cur.y.toFixed(1)}" fill="#f1f5f9" font-size="8.5" font-weight="700" font-family="JetBrains Mono, monospace">${labelMap.cur.text}</text>
                <text x="${padL}" y="${H - 4}" fill="#64748b" font-size="8.5" font-family="JetBrains Mono, monospace">${escHtml(firstDate)}</text>
                <text x="${W - padR - 4}" y="${H - 4}" text-anchor="end" fill="#64748b" font-size="8.5" font-family="JetBrains Mono, monospace">${escHtml(lastDate)}</text>
                <line id="myb2-xhair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="rgba(241,245,249,0.35)" stroke-width="1" style="display:none;" />
            </svg>
        `;

        // Interactive hover readout
        const svg = document.getElementById('myb2-svg-el');
        const xhair = document.getElementById('myb2-xhair');
        const readout = document.getElementById('myb2-chart-readout');
        if (svg && xhair && readout) {
            const defaultHtml = `<span>Prior ATH ${fmtInr(item.priorAthPrice)} (${fmtDateShort(item.priorAthDate)})</span><span>Base Floor ${fmtInr(item.baseLow)}</span>`;
            svg.addEventListener('mousemove', (e) => {
                const rect = svg.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * W;
                const clamped = Math.max(padL, Math.min(W - padR, relX));
                const idx = Math.max(0, Math.min(candles.length - 1, Math.round(((clamped - padL) / plotW) * (candles.length - 1))));
                const c = candles[idx];
                if (!c) return;
                xhair.setAttribute('x1', xAt(idx).toFixed(1));
                xhair.setAttribute('x2', xAt(idx).toFixed(1));
                xhair.style.display = '';
                readout.innerHTML = `<span style="color:var(--myb-text);">${escHtml(String(c.time || '').slice(0, 10))} · C ${fmtInr(c.close)}</span><span>H ${fmtInr(c.high, 0)} · L ${fmtInr(c.low, 0)}</span>`;
            });
            svg.addEventListener('mouseleave', () => {
                xhair.style.display = 'none';
                readout.innerHTML = defaultHtml;
            });
        }
    }

    function renderInspectorFooter(item) {
        const footer = document.getElementById('myb2-insp-footer');
        if (!footer) return;
        const sym = cleanSym(item.symbol);
        const isArmed = armedAlerts.has(sym);
        const isLogged = loggedSymbols.has(sym);
        const pivotPx = item.setupStage === 'COILING' ? Number(item.priorAthPrice || item.currentPrice) : Number(item.currentPrice);

        footer.innerHTML = `
            <button type="button" id="myb2-btn-alert" class="myb2-btn ${isArmed ? 'myb2-btn-armed' : ''}" onclick="window.toggleMybAlert('${escHtml(sym)}', ${pivotPx})" title="${isArmed ? 'Disarm alert' : 'Arm breakout/pivot alert'}">
                <i data-lucide="bell" style="width:12px;height:12px;"></i>
                <span>${isArmed ? 'Armed' : 'Alert'}</span>
            </button>
            <button type="button" id="myb2-btn-journal" class="myb2-btn myb2-btn-primary" onclick="window.logMybToJournal('${escHtml(sym)}')" title="Log sized setup to Trade Journal">
                <i data-lucide="book-open" style="width:12px;height:12px;"></i>
                <span>${isLogged ? 'Logged' : 'Journal'}</span>
            </button>
            <button type="button" class="myb2-btn" onclick="window.openMybFullChart('${escHtml(sym)}')" title="Open full interactive chart">
                <i data-lucide="line-chart" style="width:12px;height:12px;"></i>
                <span>Chart</span>
            </button>
            <button type="button" class="myb2-btn" onclick="window.addToWatchlist && window.addToWatchlist('${escHtml(sym)}', event)" title="Add to Watchlist">
                <i data-lucide="bookmark-plus" style="width:12px;height:12px;"></i>
                <span>Watch</span>
            </button>
        `;
        refreshIcons(footer);
    }

    // ── Smart Watchlist Context Provider & Bulk Save ────────────────────────
    const MYB_PRESET_LABELS = {
        RETESTS: 'Pivot Retests',
        BUY_ZONE: 'Buy Zone',
        FRESH: 'Fresh ≤10D',
        COILS: 'Pre-Breakout Coils',
        RES_3Y: '3Y Resistance Breakouts',
        EP_BACKED: 'EP-Backed',
        CONVERGED: 'Converged'
    };

    const MYB_AGE_LABELS = {
        '2-3': '2-3Y Base',
        '3-5': '3-5Y Base',
        '5': '5Y+ Base',
        '10': '10Y+ Base'
    };

    function getMybFilterLabels() {
        const labels = [];
        if (activePreset && activePreset !== 'ALL') {
            labels.push(MYB_PRESET_LABELS[activePreset] || activePreset);
        }
        if (activeBaseAge && activeBaseAge !== '2') {
            labels.push(MYB_AGE_LABELS[activeBaseAge] || `${activeBaseAge}Y+`);
        }
        if (sectorFilter && sectorFilter !== 'ALL') {
            labels.push(sectorFilter);
        }
        return labels;
    }

    if (window.SmartWatchlist && typeof window.SmartWatchlist.registerContextProvider === 'function') {
        window.SmartWatchlist.registerContextProvider('view-myb', () => ({
            screenLabel: 'Multi-Year Breakouts',
            prefix: 'MYB',
            defaultWatchlistName: 'Multi-Year Breakouts',
            aliases: ['myb', 'multi-year', 'multiyear', 'multi year', 'ath breakout'],
            fallbackSection: 'All Breakouts',
            dedicatedWatchlist: true,
            filterLabels: getMybFilterLabels(),
            visibleTickers: filteredRows.map(r => cleanSym(r.symbol || r.ticker)).filter(Boolean)
        }));
    }

    window.saveVisibleMYBToWatchlist = function () {
        const tickers = filteredRows.map(r => cleanSym(r.symbol || r.ticker)).filter(Boolean);
        if (!tickers.length) {
            if (typeof showToast === 'function') showToast('No visible multi-year breakouts to save', 'warning');
            return;
        }
        if (window.SmartWatchlist && typeof window.SmartWatchlist.open === 'function') {
            window.SmartWatchlist.open({ viewId: 'view-myb', tickers });
        }
    };

    // ── Interactive Global Handlers ─────────────────────────────────────────
    window.reloadMybTerminal = () => fetchMybScreenData(false);

    window.setMybTerminalPreset = function (preset) {
        activePreset = preset || 'ALL';
        document.querySelectorAll('#myb2-preset-group .myb2-seg-btn').forEach(b => {
            b.classList.toggle('active', b.getAttribute('data-preset') === activePreset);
        });
        applyFiltersAndRender();
    };

    window.setMybTerminalAge = function (ageKey) {
        activeBaseAge = ageKey || '2';
        document.querySelectorAll('#myb2-age-group .myb2-seg-btn').forEach(b => {
            b.classList.toggle('active', b.getAttribute('data-age') === activeBaseAge);
        });
        applyFiltersAndRender();
    };

    window.setMybSpotlightTab = function (tab) {
        activeSpotlight = tab || 'RETESTS';
        document.querySelectorAll('#myb2-spot-tabs .myb2-rail-tab').forEach(b => {
            b.classList.toggle('active', b.getAttribute('data-spot') === activeSpotlight);
        });
        renderSpotlightRail(rawRows);
    };

    window.toggleMybLiquidityFloorV2 = function () {
        liquidityFloorOn = !liquidityFloorOn;
        const btn = document.getElementById('myb2-btn-floor');
        if (btn) btn.classList.toggle('active', liquidityFloorOn);
        applyFiltersAndRender();
    };

    window.toggleMybExcludeRisky = function () {
        if (!window.NseRisk) return;
        const next = !window.NseRisk.getExcludeRisky('myb');
        window.NseRisk.setExcludeRisky('myb', next);
        applyFiltersAndRender();
    };

    if (window.NseRisk && typeof window.NseRisk.onReady === 'function') {
        window.NseRisk.onReady(() => {
            if (rawRows && rawRows.length) applyFiltersAndRender();
        });
    }

    window.toggleMybAdvFiltersV2 = function () {
        advancedOpen = !advancedOpen;
        const drawer = document.getElementById('myb2-adv-drawer');
        const btn = document.getElementById('myb2-btn-adv');
        if (drawer && window.motionAccordion?.animateCollapse) {
            window.motionAccordion.animateCollapse(drawer, advancedOpen, { displayMode: 'flex' });
        } else if (drawer) {
            drawer.style.display = advancedOpen ? 'flex' : 'none';
        }
        if (btn) btn.setAttribute('aria-expanded', String(advancedOpen));
    };

    window.toggleMybSectorRadar = function () {
        sectorRadarOpen = !sectorRadarOpen;
        const body = document.getElementById('myb2-sector-body');
        const chev = document.getElementById('myb2-sector-chev');
        if (body && window.motionAccordion?.animateCollapse) {
            window.motionAccordion.animateCollapse(body, sectorRadarOpen, { displayMode: 'block' });
        } else if (body) {
            body.style.display = sectorRadarOpen ? 'block' : 'none';
        }
        if (chev) chev.style.transform = sectorRadarOpen ? 'rotate(180deg)' : 'rotate(0deg)';
    };

    window.selectMybSectorCluster = function (sec) {
        sectorFilter = (sectorFilter === sec) ? 'ALL' : sec;
        const sel = document.getElementById('myb2-filter-sector');
        if (sel) sel.value = sectorFilter;
        populateIndustryDropdown();
        applyFiltersAndRender();
    };

    window.clearMybSectorFilter = function (e) {
        if (e) e.stopPropagation();
        sectorFilter = 'ALL';
        industryFilter = 'ALL';
        const sel = document.getElementById('myb2-filter-sector');
        if (sel) sel.value = 'ALL';
        populateIndustryDropdown();
        applyFiltersAndRender();
    };

    window.resetMybTerminalFilters = function () {
        activePreset = 'ALL';
        activeBaseAge = '2';
        sectorFilter = 'ALL';
        industryFilter = 'ALL';
        liquidityFloorOn = true;
        populateIndustryDropdown();
        const ids = {
            'myb2-search': '',
            'myb2-filter-window': '90',
            'myb2-filter-sector': 'ALL',
            'myb2-filter-mktcap': 'ALL',
            'myb2-filter-vol': 'ALL',
            'myb2-filter-date-from': '',
            'myb2-filter-date-to': ''
        };
        Object.entries(ids).forEach(([id, val]) => {
            const el = document.getElementById(id);
            if (el) el.value = val;
        });
        document.querySelectorAll('#myb2-preset-group .myb2-seg-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-preset') === 'ALL'));
        document.querySelectorAll('#myb2-age-group .myb2-seg-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-age') === '2'));
        const fl = document.getElementById('myb2-btn-floor');
        if (fl) fl.classList.add('active');
        applyFiltersAndRender();
    };

    window.sortMybTerminal = function (col) {
        if (sortCol === col) {
            sortDir = sortDir === 'desc' ? 'asc' : 'desc';
        } else {
            sortCol = col;
            sortDir = col === 'symbol' ? 'asc' : 'desc';
        }
        applyFiltersAndRender();
    };

    function buildMybInspectorSnapshot(item) {
        if (!item) return null;
        const ep = item.ep_details || {};
        return {
            symbol: cleanSym(item.symbol),
            ticker: cleanSym(item.symbol),
            close: item.currentPrice ?? undefined,
            price: item.currentPrice ?? undefined,
            sector: item.sector || undefined,
            mkt_cap_cr: item.marketCapCr ?? undefined,
            avg_turnover_cr: item.avgTurnover20dCr ?? undefined,
            relative_volume: item.volumeRatio ?? undefined,
            ep_type: ep.ep_type || undefined,
            ep_score: ep.ep_score ?? undefined,
            gap_pct: ep.gap_pct ?? undefined,
            day_change_pct: ep.day_change_pct ?? undefined
        };
    }

    function syncGlobalAstryxInspector(sym) {
        const clean = cleanSym(sym);
        if (!clean) return;
        const drawer = document.getElementById('astryx-stock-inspector');
        if (drawer && drawer.classList.contains('open') && typeof window.openAstryxInspector === 'function') {
            window.openAstryxInspector(clean, buildMybInspectorSnapshot(findRow(clean)));
        }
    }

    window.getMybStockRecord = function (sym) {
        return buildMybInspectorSnapshot(findRow(sym));
    };

    window.getMybSelectedSymbol = function () {
        if (selectedSymbol) return cleanSym(selectedSymbol);
        return filteredRows.length ? cleanSym(filteredRows[0].symbol) : '';
    };

    window.selectMybRow = function (sym, openDrawerOnMobile = true) {
        const clean = cleanSym(sym);
        if (selectedSymbol !== clean) {
            selectedSymbol = clean;
            customEntryVal = null;
            customStopVal = null;
        }
        renderTable();
        renderSpotlightRail(rawRows);
        renderInspector(clean);
        syncGlobalAstryxInspector(clean);
        if (openDrawerOnMobile && window.innerWidth < 1280) {
            document.getElementById('myb2-inspector')?.classList.add('drawer-open');
            document.getElementById('myb2-drawer-backdrop')?.classList.add('open');
        }
    };

    window.closeMybDrawer = function () {
        document.getElementById('myb2-inspector')?.classList.remove('drawer-open');
        document.getElementById('myb2-drawer-backdrop')?.classList.remove('open');
    };

    window.focusMybTicker = function (sym) {
        const clean = cleanSym(sym);
        const visible = filteredRows.some(r => cleanSym(r.symbol) === clean);
        if (!visible) {
            activePreset = 'ALL';
            activeBaseAge = '2';
            sectorFilter = 'ALL';
            const sSel = document.getElementById('myb2-filter-sector');
            if (sSel) sSel.value = 'ALL';
            document.querySelectorAll('#myb2-preset-group .myb2-seg-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-preset') === 'ALL'));
            document.querySelectorAll('#myb2-age-group .myb2-seg-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-age') === '2'));
            selectedSymbol = clean;
            customEntryVal = null;
            customStopVal = null;
            applyFiltersAndRender();
            syncGlobalAstryxInspector(clean);
        } else {
            window.selectMybRow(clean, true);
        }
        const rowEl = document.querySelector(`#myb2-table-body tr[data-symbol="${CSS.escape(clean)}"]`);
        if (rowEl) rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };

    window.stepMybInspector = function (delta) {
        if (!filteredRows.length) return;
        const idx = filteredRows.findIndex(r => cleanSym(r.symbol) === selectedSymbol);
        const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(filteredRows.length - 1, idx + delta));
        const nextSym = cleanSym(filteredRows[nextIdx].symbol);
        window.selectMybRow(nextSym, false);
        const rowEl = document.querySelector(`#myb2-table-body tr[data-symbol="${CSS.escape(nextSym)}"]`);
        if (rowEl) rowEl.scrollIntoView({ block: 'nearest' });
    };

    window.setMybInspectorTab = function (tab) {
        inspectorTab = tab || 'plan';
        if (selectedSymbol) renderInspector(selectedSymbol);
    };

    window.setMybChartTf = function (tf) {
        chartTf = tf || '5y_1wk';
        if (selectedSymbol) renderInspector(selectedSymbol);
    };

    window.setMybStopAnchor = function (anchor) {
        stopAnchor = anchor || 'ath_retest';
        if (anchor !== 'custom') customStopVal = null;
        if (selectedSymbol) renderInspector(selectedSymbol);
    };

    window.recalcMybSizer = function (sym, editedEntry = false, editedStop = false) {
        const item = findRow(sym);
        if (!item) return;
        const riskIn = Math.max(0, Number(document.getElementById('myb2-risk-inr')?.value) || 0);
        if (riskIn >= 500) saveRiskBudget(riskIn);
        const entry = Math.max(0.05, Number(document.getElementById('myb2-entry-px')?.value) || Number(item.currentPrice || 0));
        const stop = Math.max(0.05, Number(document.getElementById('myb2-stop-px')?.value) || (entry * 0.94));
        if (editedEntry) customEntryVal = entry;
        if (editedStop) {
            customStopVal = stop;
            stopAnchor = 'custom';
            document.querySelectorAll('#view-myb .myb2-anchor-btn').forEach(b => {
                b.classList.toggle('active', b.textContent.trim() === 'Custom');
            });
        }
        const riskPerSh = Math.max(0.05, entry - stop);
        const riskPct = (riskPerSh / entry) * 100;
        const qty = riskIn > 0 && entry > stop ? Math.floor(riskIn / riskPerSh) : 0;
        const cap = qty * entry;
        const t1 = Number(item.measuredMove?.target1 || (entry + riskPerSh * 2.5));
        const rr = t1 > entry ? ((t1 - entry) / riskPerSh) : 0;

        const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
        setTxt('myb2-sizer-risk-pct', `${riskPct.toFixed(2)}% (₹${riskPerSh.toFixed(2)}/sh)`);
        setTxt('myb2-sizer-qty', `${qty.toLocaleString('en-IN')} shares`);
        setTxt('myb2-sizer-actual-risk', `Risk ₹${Math.round(qty * riskPerSh).toLocaleString('en-IN')}`);
        setTxt('myb2-sizer-cap', `₹${Math.round(cap).toLocaleString('en-IN')}`);
        const rrEl = document.getElementById('myb2-sizer-rr');
        if (rrEl) {
            rrEl.textContent = `R:R 1:${rr.toFixed(1)} to T1`;
            rrEl.style.color = rr >= 2 ? '#22c55e' : '#f59e0b';
        }
    };

    // ── Header Actions (Evaluate Symbol, Copy TV Tickers, CSV Export, Scan) ─
    window.evaluateMybSingleSymbol = async function () {
        const input = document.getElementById('myb2-eval-input');
        const btn = document.getElementById('myb2-eval-btn');
        const sym = cleanSym(input?.value || '');
        if (!sym) {
            if (typeof showToast === 'function') showToast('Enter an NSE symbol to evaluate (e.g. HAL, TRENT)', 'warning');
            return;
        }
        if (btn) { btn.disabled = true; btn.innerHTML = `<span class="myb2-spinner"></span><span>Checking</span>`; }
        try {
            const res = await fetch('/api/v1/myb/evaluate-symbol', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ symbol: sym, min_base_years: 2, breakout_window_days: 90 })
            });
            const json = await res.json();
            if (json.success && json.data) {
                if (typeof showToast === 'function') showToast(json.message || `${sym} qualified as Multi-Year Breakout`, 'success');
                if (input) input.value = '';
                await fetchMybScreenData(true);
                window.focusMybTicker(sym);
            } else {
                if (typeof showToast === 'function') showToast(json.message || `${sym} did not meet ≥2Y breakout or -5% coil criteria`, 'info');
            }
        } catch {
            if (typeof showToast === 'function') showToast(`Could not evaluate ${sym} right now`, 'error');
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = `<i data-lucide="radar" style="width:12px;height:12px;"></i><span>Check</span>`; refreshIcons(btn); }
        }
    };

    window.copyMybTradingViewList = function () {
        if (!filteredRows.length) {
            if (typeof showToast === 'function') showToast('No filtered breakouts to copy', 'warning');
            return;
        }
        const list = filteredRows.map(r => `NSE:${cleanSym(r.symbol)}`).join(',');
        navigator.clipboard?.writeText(list).then(() => {
            if (typeof showToast === 'function') showToast(`Copied ${filteredRows.length} NSE tickers (TradingView format)`, 'success');
        }).catch(() => {});
    };

    window.exportMybCsv = function () {
        if (!filteredRows.length) {
            if (typeof showToast === 'function') showToast('No filtered setups to export', 'warning');
            return;
        }
        const headers = ['Symbol', 'Sector', 'Breakout_Type', 'Stage', 'Close', 'Pivot_Level', 'Pct_vs_Pivot', 'Base_Years', 'Breakout_Date', 'Vol_Ratio', 'Quality_Score', 'RS_Nifty', 'Measured_T1', 'Upside_T1_Pct', 'EP_Status', 'EP_Type', 'EP_Date', 'EP_Vol_Ratio', 'MCS_Score', 'RRG', 'Convergence'];
        const lines = [headers.join(',')];
        filteredRows.forEach(r => {
            const ep = r.ep_details || {};
            const boType = r.breakoutType === 'RES_3Y_BREAKOUT' ? '3Y Res BO' : (r.setupStage === 'COILING' ? 'ATH Coil' : 'ATH Breakout');
            const vals = [
                cleanSym(r.symbol),
                `"${String(r.sector || 'NSE Equity').replace(/"/g, '""')}"`,
                boType,
                r.isThrowbackRetest ? 'RETEST' : (r.setupStage === 'COILING' ? 'COILING' : r.extensionTier),
                Number(r.currentPrice || 0).toFixed(2),
                Number(r.priorAthPrice || 0).toFixed(2),
                Number(r.pctAboveAth || 0).toFixed(2),
                Number(r.yearsBelowAth || 0).toFixed(1),
                String(r.breakoutDate || '').slice(0, 10),
                Number(r.volumeRatio || 0).toFixed(2),
                Number(r.qualityScore || 0),
                Number(r.rsVsNifty || 1).toFixed(2),
                Number(r.measuredMove?.target1 || 0).toFixed(2),
                Number(r.measuredMove?.upsideToT1Pct || 0).toFixed(1),
                r.ep_status || 'NONE',
                `"${String(ep.ep_type || '').replace(/"/g, '""')}"`,
                ep.ep_date || '',
                ep.vol_ratio ?? '',
                r.mcs_score ?? '',
                r.rrg_quadrant || '',
                Number(r.convergence_count || 0)
            ];
            lines.push(vals.join(','));
        });
        const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `multiyear_breakouts_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        if (typeof showToast === 'function') showToast(`Exported ${filteredRows.length} multi-year setups to CSV`, 'success');
    };

    window.runMybUniverseScan = async function () {
        const runBtn = document.getElementById('myb2-btn-run');
        const stopBtn = document.getElementById('myb2-btn-stop');
        const prog = document.getElementById('myb2-progress');
        if (runBtn) runBtn.disabled = true;
        if (stopBtn) stopBtn.style.display = 'inline-flex';
        if (prog) prog.style.display = 'flex';

        try {
            await fetch('/api/v1/myb/refresh', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ min_base_years: 2, breakout_window_days: 90 })
            });
            startScanStatusPolling();
        } catch {
            if (runBtn) runBtn.disabled = false;
            if (stopBtn) stopBtn.style.display = 'none';
            if (prog) prog.style.display = 'none';
            if (typeof showToast === 'function') showToast('Failed to start NSE multi-year scan', 'error');
        }
    };

    window.stopMybUniverseScan = async function () {
        try { await fetch('/api/v1/myb/stop', { method: 'POST' }); } catch {}
        if (typeof showToast === 'function') showToast('Stopping multi-year scan...', 'info');
    };

    function startScanStatusPolling() {
        if (scanPollTimer) clearInterval(scanPollTimer);
        scanPollTimer = setInterval(async () => {
            try {
                const res = await fetch('/api/v1/myb/refresh/status');
                const json = await res.json();
                const st = json.status || {};
                const pct = st.total > 0 ? Math.min(100, Math.round((st.processed / st.total) * 100)) : 0;
                const setTxt = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
                setTxt('myb2-prog-sym', st.currentSymbol || '—');
                setTxt('myb2-prog-cnt', `${st.processed || 0} / ${st.total || 0} (${pct}%)`);
                setTxt('myb2-prog-found', String(st.breakoutsFound || 0));
                const fill = document.getElementById('myb2-prog-fill');
                if (fill) fill.style.width = `${pct}%`;

                if (!json.running) {
                    clearInterval(scanPollTimer);
                    scanPollTimer = null;
                    const runBtn = document.getElementById('myb2-btn-run');
                    const stopBtn = document.getElementById('myb2-btn-stop');
                    const prog = document.getElementById('myb2-progress');
                    if (runBtn) runBtn.disabled = false;
                    if (stopBtn) stopBtn.style.display = 'none';
                    if (prog) prog.style.display = 'none';
                    await fetchMybScreenData(true);
                    if (typeof showToast === 'function') {
                        const saved = st.breakoutsFound || 0;
                        const upErr = st.upsertErrors || 0;
                        const fErr = st.fetchErrors || 0;
                        if (saved === 0 && (upErr > 0 || fErr > 0)) {
                            const reason = st.lastError ? ` · ${st.lastError}` : '';
                            showToast(`Scan finished with 0 saved (${fErr} fetch errs, ${upErr} DB errs${reason})`, 'warning');
                        } else {
                            showToast(`Multi-year scan completed (${saved} setups${fErr > 0 ? `, ${fErr} skipped` : ''})`, 'success');
                        }
                    }
                }
            } catch {}
        }, 1500);
    }

    // ── Inspector Footer Actions ────────────────────────────────────────────
    window.toggleMybAlert = async function (sym, threshold) {
        const clean = cleanSym(sym);
        const isArmed = armedAlerts.has(clean);
        try {
            if (isArmed) {
                await fetch(`/api/alerts/symbol/${encodeURIComponent(clean)}`, { method: 'DELETE' });
                armedAlerts.delete(clean);
                if (typeof showToast === 'function') showToast(`Disarmed alert for ${clean}`, 'info');
            } else {
                const res = await fetch('/api/alerts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ symbol: clean, conditionType: 'PRICE_ABOVE', threshold: Number(threshold) })
                });
                const json = await res.json();
                armedAlerts.set(clean, json.data || { symbol: clean });
                if (typeof showToast === 'function') showToast(`Armed breakout alert on ${clean} @ ₹${Number(threshold).toFixed(2)}`, 'success');
            }
            const item = findRow(clean);
            if (item && selectedSymbol === clean) renderInspectorFooter(item);
        } catch {
            if (typeof showToast === 'function') showToast('Could not update price alert', 'error');
        }
    };

    window.logMybToJournal = async function (sym) {
        const item = findRow(sym);
        if (!item) return;
        const clean = cleanSym(item.symbol);
        const { entry, stop } = getDefaultEntryAndStop(item);
        const riskPerSh = Math.max(0.05, entry - stop);
        const qty = Math.max(1, Math.floor(riskBudgetInr / riskPerSh));
        const mm = item.measuredMove || {};

        const payload = {
            id: `myb_${clean}_${Date.now()}`,
            ticker: clean,
            name: item.name || clean,
            date: new Date().toISOString().split('T')[0],
            setupLabel: `${Number(item.yearsBelowAth || 2).toFixed(1)}Y Breakout (${item.isThrowbackRetest ? 'Retest' : item.setupStage})`,
            swingband: 'Positional MYB',
            entry,
            stop,
            target1: Number(mm.target1 || (entry + riskPerSh * 2.5).toFixed(2)),
            target2: Number(mm.target2 || (entry + riskPerSh * 4.0).toFixed(2)),
            target3: Number(((mm.target2 || entry * 1.4) * 1.15).toFixed(2)),
            riskAmount: Number((qty * riskPerSh).toFixed(2)),
            qty,
            status: 'open',
            notes: `MYB ${Number(item.yearsBelowAth || 0).toFixed(1)}Y Base | Prior ATH ₹${item.priorAthPrice} | Quality ${item.qualityScore}/100 | Vol ${Number(item.volumeRatio || 0).toFixed(1)}x${item.ep_status && item.ep_status !== 'NONE' ? ` | EP: ${item.ep_status}` : ''} | Stop Anchor: ${stopAnchor}`
        };

        try {
            const res = await fetch('/api/journal', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error('Journal write failed');
            loggedSymbols.add(clean);
            renderInspectorFooter(item);
            if (typeof showToast === 'function') showToast(`Logged ${clean} (${qty} sh @ ₹${entry.toFixed(2)}) to Journal`, 'success');
            if (typeof fetchJournalFromBackend === 'function') fetchJournalFromBackend();
        } catch {
            if (typeof showToast === 'function') showToast('Could not log trade to Journal', 'error');
        }
    };

    window.openMybFullChart = function (sym) {
        const clean = cleanSym(sym);
        if (!clean) return;
        const nseSym = clean.includes('.') ? clean : `${clean}.NS`;
        if (typeof window.openTradingView === 'function') {
            window.openTradingView(nseSym, { forceInApp: true, sameTab: true });
        } else if (typeof window.openMomentumCharts === 'function') {
            window.openMomentumCharts(nseSym);
        }
    };

    window.jumpFromMybToMcs = function (sym) {
        const clean = cleanSym(sym);
        if (!clean) return;
        if (typeof window.switchWorkspace === 'function') {
            window.switchWorkspace('momentum-score');
        } else {
            const tab = document.querySelector('.workspace-tab[data-view="momentum-score"]');
            if (tab) tab.click();
        }
        setTimeout(() => {
            if (typeof window.inspectMcsTicker === 'function') {
                window.inspectMcsTicker(clean, 'NSE');
            } else if (typeof window.selectMCSRow === 'function') {
                window.selectMCSRow(clean, 'NSE', true);
            }
        }, 180);
    };

    window.openMybEpTerminal = function (sym) {
        const clean = cleanSym(sym);
        if (!clean) return;
        if (typeof window.openEPDetailModal === 'function') {
            window.openEPDetailModal(clean);
            return;
        }
        if (typeof window.switchWorkspace === 'function') {
            window.switchWorkspace('ep');
        } else {
            const tab = document.querySelector('.workspace-tab[data-view="ep"]');
            if (tab) tab.click();
        }
    };

    window.checkMybLiveEp = async function (sym) {
        const clean = cleanSym(sym);
        const item = findRow(clean);
        if (!clean || !item) return;

        const btn = document.getElementById('myb2-btn-check-ep');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Checking...';
        }
        try {
            const res = await fetch('/api/v1/myb/check-ep', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    symbol: clean,
                    breakoutDate: item.breakoutDate || null
                })
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Live EP check failed');
            }

            item.ep_active = !!json.ep_active;
            item.ep_has_signal = !!json.ep_has_signal;
            item.ep_status = json.ep_status || 'NONE';
            item.ep_gap_pct = json.ep_gap_pct ?? item.ep_gap_pct;
            item.ep_details = json.ep_details || null;

            const epConv = item.ep_status === 'ACTIVE' || item.ep_status === 'BREAKOUT_EP';
            item.convergence_count =
                (item.mcs_score !== null && item.mcs_score >= 70 ? 1 : 0) +
                (epConv ? 1 : 0) +
                (item.bs_active ? 1 : 0) +
                (item.rrg_favorable ? 1 : 0) +
                ((item.news_count || 0) > 0 ? 1 : 0);

            applyFiltersAndRender();
            if (selectedSymbol === clean) renderInspector(clean);

            if (typeof showToast === 'function') {
                const det = item.ep_details;
                if (item.ep_status === 'ACTIVE') {
                    showToast(`${clean}: Active EP verified (${det?.ep_type || 'EP'} · ${det?.ep_date || 'Live'})`, 'success');
                } else if (item.ep_status === 'BREAKOUT_EP') {
                    showToast(`${clean}: Breakout-Day EP verified (${det?.ep_date || '—'} · ${det?.vol_ratio || '—'}× Vol)`, 'success');
                } else if (item.ep_status === 'RECENT') {
                    showToast(`${clean}: Recent EP found on ${det?.ep_date || '—'}`, 'info');
                } else {
                    showToast(`${clean}: No Active or Breakout-Day EP detected in live 6M scan`, 'info');
                }
            }
        } catch (err) {
            if (typeof showToast === 'function') {
                showToast(`EP check failed for ${clean}: ${err.message}`, 'error');
            }
        } finally {
            const b = document.getElementById('myb2-btn-check-ep');
            if (b) {
                b.disabled = false;
                b.textContent = 'Check Live EP';
            }
        }
    };

    // ── Keyboard Navigation (J / K / ArrowUp / ArrowDown / Escape) ──────────
    function bindGlobalKeyboard() {
        if (window._myb2KeyBound) return;
        window._myb2KeyBound = true;
        document.addEventListener('keydown', (e) => {
            const view = document.getElementById('view-myb');
            if (!view || !view.classList.contains('active')) return;
            const tag = (document.activeElement?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

            if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
                e.preventDefault();
                window.stepMybInspector(1);
            } else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
                e.preventDefault();
                window.stepMybInspector(-1);
            } else if (e.key === 'Escape') {
                window.closeMybDrawer();
            }
        });
    }

    function bindInputListeners() {
        const search = document.getElementById('myb2-search');
        if (search && search.dataset.bound !== '1') {
            search.dataset.bound = '1';
            let t = null;
            search.addEventListener('input', () => {
                clearTimeout(t);
                t = setTimeout(applyFiltersAndRender, 120);
            });
        }

        const evalIn = document.getElementById('myb2-eval-input');
        if (evalIn && evalIn.dataset.bound !== '1') {
            evalIn.dataset.bound = '1';
            evalIn.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    window.evaluateMybSingleSymbol();
                }
            });
        }

        ['myb2-filter-window', 'myb2-filter-mktcap', 'myb2-filter-vol', 'myb2-filter-date-from', 'myb2-filter-date-to'].forEach(id => {
            const el = document.getElementById(id);
            if (el && el.dataset.bound !== '1') {
                el.dataset.bound = '1';
                el.addEventListener('change', applyFiltersAndRender);
            }
        });

        const secSel = document.getElementById('myb2-filter-sector');
        if (secSel && secSel.dataset.bound !== '1') {
            secSel.dataset.bound = '1';
            secSel.addEventListener('change', () => {
                sectorFilter = secSel.value || 'ALL';
                populateIndustryDropdown();
                applyFiltersAndRender();
            });
        }
    }

    // ── Main Workspace Entrypoint (overrides legacy app.js renderMybWorkspace)
    window.renderMybWorkspace = function () {
        if (!mybInitialized) {
            mybInitialized = true;
            bindInputListeners();
            bindGlobalKeyboard();
            setupSpotlightRail();
            refreshIcons(document.getElementById('view-myb'));
        }
        fetchMybScreenData(rawRows.length > 0);
    };
})();
