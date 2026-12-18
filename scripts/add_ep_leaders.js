// --- EP Leaders Functionality ---
let epLeadersData = [];
let epLeadersSectors = [];
let epLeadersCurrentSort = { field: 'avgReturnPct', dir: 'desc' };
let epLeadersPagination = { limit: 30, offset: 0 };
let epLeadersSearch = '';
let epLeadersSectorFilter = 'all';
let epLeadersTimeframeFilter = 'all';

function initEPLeaders() {
    // Bind filters
    const searchInput = document.getElementById('leaders-search-input');
    const sectorSelect = document.getElementById('leaders-sector-select');
    const timeframeSelect = document.getElementById('leaders-timeframe-select');
    const prevBtn = document.getElementById('leaders-prev-page-btn');
    const nextBtn = document.getElementById('leaders-next-page-btn');

    if (searchInput && !searchInput.hasAttribute('data-bound')) {
        searchInput.addEventListener('input', (e) => {
            epLeadersSearch = e.target.value.toLowerCase().trim();
            epLeadersPagination.offset = 0;
            renderEPLeadersTable();
        });
        searchInput.setAttribute('data-bound', 'true');
    }
    
    if (sectorSelect && !sectorSelect.hasAttribute('data-bound')) {
        sectorSelect.addEventListener('change', (e) => {
            epLeadersSectorFilter = e.target.value;
            fetchEPLeadersData(); // Needs to refetch to get stats for only that sector? Actually the backend handles the sector filter for stat recalculation? Wait, backend filters by sector and timeframe. Let's just refetch.
        });
        sectorSelect.setAttribute('data-bound', 'true');
    }

    if (timeframeSelect && !timeframeSelect.hasAttribute('data-bound')) {
        timeframeSelect.addEventListener('change', (e) => {
            epLeadersTimeframeFilter = e.target.value;
            fetchEPLeadersData();
        });
        timeframeSelect.setAttribute('data-bound', 'true');
    }

    if (prevBtn && !prevBtn.hasAttribute('data-bound')) {
        prevBtn.addEventListener('click', () => {
            if (epLeadersPagination.offset > 0) {
                epLeadersPagination.offset -= epLeadersPagination.limit;
                renderEPLeadersTable();
            }
        });
        prevBtn.setAttribute('data-bound', 'true');
    }

    if (nextBtn && !nextBtn.hasAttribute('data-bound')) {
        nextBtn.addEventListener('click', () => {
            epLeadersPagination.offset += epLeadersPagination.limit;
            renderEPLeadersTable();
        });
        nextBtn.setAttribute('data-bound', 'true');
    }

    // Bind headers
    document.querySelectorAll('#leaders-table .sortable-header').forEach(th => {
        if (!th.hasAttribute('data-bound')) {
            th.addEventListener('click', () => {
                const field = th.dataset.sort;
                if (epLeadersCurrentSort.field === field) {
                    epLeadersCurrentSort.dir = epLeadersCurrentSort.dir === 'asc' ? 'desc' : 'asc';
                } else {
                    epLeadersCurrentSort.field = field;
                    epLeadersCurrentSort.dir = 'desc';
                }
                
                // Update icons
                document.querySelectorAll('#leaders-table .sort-icon').forEach(icon => {
                    icon.textContent = '⇅';
                    icon.style.opacity = '0.3';
                });
                
                const icon = th.querySelector('.sort-icon');
                if (icon) {
                    icon.textContent = epLeadersCurrentSort.dir === 'asc' ? '↑' : '↓';
                    icon.style.opacity = '1';
                }
                
                renderEPLeadersTable();
            });
            th.setAttribute('data-bound', 'true');
        }
    });

    fetchEPLeadersData();
}

function fetchEPLeadersData() {
    const tbody = document.getElementById('leaders-table-body');
    if (tbody) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align: center; padding: 3rem; color: var(--color-text-secondary);">Loading EP Leaders...</td></tr>';
    }

    fetch(`/api/v1/ep/leaders?timeframe=${epLeadersTimeframeFilter}&sector=${encodeURIComponent(epLeadersSectorFilter)}`)
        .then(res => res.json())
        .then(data => {
            if (data.error) throw new Error(data.error);
            epLeadersData = data.leaders || [];
            
            // Update sector dropdown if it's the first load or if we want to keep it updated
            // Better to only update if we haven't selected a specific sector, otherwise we lose options
            if (epLeadersSectorFilter === 'all' && data.sectors) {
                const select = document.getElementById('leaders-sector-select');
                if (select) {
                    const currentVal = select.value;
                    let html = '<option value="all">All Sectors</option>';
                    data.sectors.forEach(s => {
                        html += `<option value="${s}" ${s === currentVal ? 'selected' : ''}>${s}</option>`;
                    });
                    select.innerHTML = html;
                }
            }

            updateEPLeadersKPIs();
            epLeadersPagination.offset = 0;
            renderEPLeadersTable();
        })
        .catch(err => {
            console.error("Error fetching EP leaders:", err);
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 3rem; color: #ef4444;">Error: ${err.message}</td></tr>`;
            }
        });
}

function updateEPLeadersKPIs() {
    if (!epLeadersData || epLeadersData.length === 0) {
        document.getElementById('kpi-top-leader').textContent = '--';
        document.getElementById('kpi-explosive-leader').textContent = '--';
        document.getElementById('kpi-avg-winrate').textContent = '--';
        document.getElementById('kpi-total-leaders').textContent = '0';
        return;
    }

    // Top consistent leader (highest avg return with at least 2 EPs)
    const validConsistent = epLeadersData.filter(d => d.epCount >= 2);
    const sortedByAvg = [...(validConsistent.length ? validConsistent : epLeadersData)].sort((a, b) => b.avgReturnPct - a.avgReturnPct);
    const topConsistent = sortedByAvg[0];
    
    if (topConsistent) {
        document.getElementById('kpi-top-leader').textContent = topConsistent.symbol;
        document.getElementById('kpi-top-leader-desc').textContent = `${topConsistent.avgReturnPct.toFixed(1)}% avg (${topConsistent.epCount} EPs)`;
    }

    // Explosive outperformer (highest max return)
    const sortedByMax = [...epLeadersData].sort((a, b) => b.maxReturnPct - a.maxReturnPct);
    const topExplosive = sortedByMax[0];
    
    if (topExplosive) {
        document.getElementById('kpi-explosive-leader').textContent = topExplosive.symbol;
        document.getElementById('kpi-explosive-leader-desc').textContent = `${topExplosive.maxReturnPct.toFixed(1)}% max return`;
    }

    // Avg Win Rate
    const totalWinRate = epLeadersData.reduce((sum, d) => sum + d.winRatePct, 0) / epLeadersData.length;
    document.getElementById('kpi-avg-winrate').textContent = `${totalWinRate.toFixed(1)}%`;
    
    // Total Tracked
    document.getElementById('kpi-total-leaders').textContent = epLeadersData.length;
}

function renderEPLeadersTable() {
    const tbody = document.getElementById('leaders-table-body');
    if (!tbody) return;

    // Filter
    let filtered = epLeadersData;
    if (epLeadersSearch) {
        filtered = filtered.filter(d => d.symbol.toLowerCase().includes(epLeadersSearch));
    }

    // Sort
    filtered.sort((a, b) => {
        let valA = a[epLeadersCurrentSort.field];
        let valB = b[epLeadersCurrentSort.field];
        
        if (typeof valA === 'string') valA = valA.toLowerCase();
        if (typeof valB === 'string') valB = valB.toLowerCase();
        
        if (valA < valB) return epLeadersCurrentSort.dir === 'asc' ? -1 : 1;
        if (valA > valB) return epLeadersCurrentSort.dir === 'asc' ? 1 : -1;
        return 0;
    });

    // Pagination update
    const total = filtered.length;
    document.getElementById('leaders-prev-page-btn').disabled = epLeadersPagination.offset === 0;
    document.getElementById('leaders-next-page-btn').disabled = epLeadersPagination.offset + epLeadersPagination.limit >= total;
    
    const endIdx = Math.min(epLeadersPagination.offset + epLeadersPagination.limit, total);
    document.getElementById('leaders-pagination-info').textContent = `Showing ${total > 0 ? epLeadersPagination.offset + 1 : 0}-${endIdx} of ${total} entries`;
    document.getElementById('leaders-current-page').textContent = Math.floor(epLeadersPagination.offset / epLeadersPagination.limit) + 1;

    // Slice for page
    const pageData = filtered.slice(epLeadersPagination.offset, endIdx);

    if (pageData.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; padding: 3rem; color: var(--color-text-secondary);">No leaders found matching criteria.</td></tr>`;
        return;
    }

    let html = '';
    pageData.forEach((row, i) => {
        const avgColor = row.avgReturnPct > 0 ? '#10b981' : (row.avgReturnPct < 0 ? '#ef4444' : 'inherit');
        const maxColor = row.maxReturnPct > 0 ? '#10b981' : (row.maxReturnPct < 0 ? '#ef4444' : 'inherit');
        const winRateColor = row.winRatePct >= 60 ? '#10b981' : (row.winRatePct < 40 ? '#ef4444' : 'inherit');
        
        html += `
            <tr style="border-bottom: 1px solid var(--panel-border);">
                <td style="text-align: center;">
                    <button class="btn btn-icon btn-expand-leader" data-symbol="${row.symbol}" style="padding: 2px;">
                        <i data-lucide="chevron-down" style="width: 16px; height: 16px;"></i>
                    </button>
                </td>
                <td style="padding: var(--space-3); font-weight: 600; color: #fff;">
                    <a href="https://in.tradingview.com/chart/?symbol=NSE:${row.symbol}" target="_blank" style="color: #60a5fa; text-decoration: none;">${row.symbol}</a>
                </td>
                <td style="padding: var(--space-3); color: var(--color-text-secondary); font-size: 0.8rem;">${row.sector}</td>
                <td style="padding: var(--space-3); text-align: right; font-family: monospace;">${row.epCount}</td>
                <td style="padding: var(--space-3); text-align: right; font-family: monospace; color: ${avgColor}; font-weight: 600;">${row.avgReturnPct > 0 ? '+' : ''}${row.avgReturnPct.toFixed(2)}%</td>
                <td style="padding: var(--space-3); text-align: right; font-family: monospace; color: ${maxColor}; font-weight: 600;">${row.maxReturnPct > 0 ? '+' : ''}${row.maxReturnPct.toFixed(2)}%</td>
                <td style="padding: var(--space-3); text-align: right; font-family: monospace; color: ${winRateColor}; font-weight: 600;">${row.winRatePct.toFixed(1)}%</td>
                <td style="padding: var(--space-3); text-align: right; font-family: monospace;">${row.avgEpScore.toFixed(1)}</td>
                <td style="padding: var(--space-3); text-align: center;">
                    <button class="btn btn-secondary btn-sm" onclick="window.open('/screener?search=${row.symbol}', '_blank')">Screener</button>
                </td>
            </tr>
            <tr id="leader-events-${row.symbol}" style="display: none; background: rgba(0,0,0,0.2);">
                <td colspan="9" style="padding: 1rem 2rem;">
                    <h4 style="margin: 0 0 0.75rem 0; font-size: 0.85rem; color: var(--color-text-secondary);">Historical EP Events for ${row.symbol}</h4>
                    <table style="width: 100%; border-collapse: collapse; font-size: 0.8rem;">
                        <thead>
                            <tr style="border-bottom: 1px solid rgba(255,255,255,0.05); color: var(--color-text-muted);">
                                <th style="text-align: left; padding: 0.25rem;">Date</th>
                                <th style="text-align: right; padding: 0.25rem;">EP Score</th>
                                <th style="text-align: right; padding: 0.25rem;">Volume Ratio</th>
                                <th style="text-align: right; padding: 0.25rem;">5D Return</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${row.events.sort((a,b) => new Date(b.date) - new Date(a.date)).map(ev => {
                                const retColor = ev.returnPct > 0 ? '#10b981' : (ev.returnPct < 0 ? '#ef4444' : 'inherit');
                                return `
                                <tr>
                                    <td style="padding: 0.25rem; font-family: monospace; color: #fff;">${ev.date}</td>
                                    <td style="padding: 0.25rem; text-align: right; font-family: monospace;">${(ev.epScore || 0).toFixed(1)}</td>
                                    <td style="padding: 0.25rem; text-align: right; font-family: monospace;">${(ev.volRatio || 0).toFixed(1)}x</td>
                                    <td style="padding: 0.25rem; text-align: right; font-family: monospace; color: ${retColor}; font-weight: 600;">${ev.returnPct > 0 ? '+' : ''}${(ev.returnPct || 0).toFixed(2)}%</td>
                                </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </td>
            </tr>
        `;
    });

    tbody.innerHTML = html;
    
    // Bind expand buttons
    document.querySelectorAll('.btn-expand-leader').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const tr = e.currentTarget.closest('tr');
            const symbol = e.currentTarget.dataset.symbol;
            const eventsTr = document.getElementById(`leader-events-${symbol}`);
            const icon = e.currentTarget.querySelector('i');
            
            if (eventsTr.style.display === 'none') {
                eventsTr.style.display = 'table-row';
                tr.style.background = 'rgba(255,255,255,0.02)';
                if (icon) icon.setAttribute('data-lucide', 'chevron-up');
            } else {
                eventsTr.style.display = 'none';
                tr.style.background = 'transparent';
                if (icon) icon.setAttribute('data-lucide', 'chevron-down');
            }
            if (window.lucide) lucide.createIcons();
        });
    });
    
    if (window.lucide) lucide.createIcons();
}
