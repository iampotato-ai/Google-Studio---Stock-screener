/**
 * MomentumScan Landing Page Controller
 * Hydrates live NSE breadth, EP Surges, Bull Snort 200-DMA, Master Screener,
 * MCS Alpha, IPO Momentum, and RRG Sector Rotation from backend APIs,
 * renders inline 20-bar SVG sparklines & interactive Setup Inspector Strip,
 * and manages Meta Astryx 5-theme continuity across / and /dashboard.
 */

import { LANDING_DATA } from './landing-data.js';

const ASTRYX_THEMES = {
  'obsidian-pine':   { label: 'Obsidian Pine',   dot: '#3BA08C', posture: 'dark' },
  obsidian:          { label: 'Obsidian Amber',  dot: '#F59E0B', posture: 'dark' },
  'silver-noir':     { label: 'Silver Noir',     dot: '#C4C5C1', posture: 'dark' },
  'champagne-slate': { label: 'Champagne Slate', dot: '#E2D4B7', posture: 'dark' }
};

const LEGACY_THEME_MAP = {
  neutral:        'obsidian',
  emerald:        'obsidian-pine',
  matcha:         'obsidian-pine',
  light:          'obsidian-pine',
  cobalt:         'obsidian-pine',
  stone:          'obsidian-pine',
  copper:         'obsidian',
  'nordic-fjord': 'obsidian-pine',
  'amber-dusk':   'obsidian',
  indigo:         'silver-noir',
  gothic:         'silver-noir'
};

function resolveAstryxTheme(preset) {
  const mapped = LEGACY_THEME_MAP[preset] || preset;
  return ASTRYX_THEMES[mapped] ? mapped : 'obsidian-pine';
}

function readStorage(key) {
  try {
    const val = localStorage.getItem(key);
    if (val !== null && val !== undefined) return val;
  } catch (_) {}
  try {
    const escaped = String(key).replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const match = document.cookie.match(new RegExp('(?:^|; )' + escaped + '=([^;]*)'));
    if (match) return decodeURIComponent(match[1]);
  } catch (_) {}
  return null;
}

function writeStorage(key, val) {
  const str = String(val);
  try { localStorage.setItem(key, str); } catch (_) {}
}

function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanSymbol(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '')
    .trim();
}

function formatInr(val) {
  const num = Number(val);
  if (val === null || val === undefined || Number.isNaN(num) || num <= 0) return '—';
  return num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatChg(val) {
  const num = Number(val);
  if (val === null || val === undefined || Number.isNaN(num)) {
    return { text: '—', cls: '', num: 0 };
  }
  const sign = num > 0 ? '+' : '';
  return {
    text: `${sign}${num.toFixed(2)}%`,
    cls: num >= 0 ? 'positive' : 'negative',
    num
  };
}

function formatRvol(val) {
  const num = Number(val);
  if (val === null || val === undefined || Number.isNaN(num) || num <= 0) return '—';
  return `${num.toFixed(2)}x`;
}

function generateSparkSeries(row) {
  if (Array.isArray(row.series) && row.series.length >= 4) {
    return row.series.map(Number).filter((n) => !Number.isNaN(n));
  }
  const seedStr = String(row.ticker || 'NSE');
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seed = ((seed * 31) + seedStr.charCodeAt(i)) % 9973;
  }
  const chg = Number(row.chg);
  const delta = Number.isNaN(chg) ? 1.8 : chg;
  const rvol = Number(row.rvol) || 1.5;
  const pts = [];
  const count = 18;
  const slope = delta >= 0 ? Math.min(1.6, Math.max(0.35, delta / 5.5)) : Math.max(-1.6, Math.min(-0.35, delta / 5.5));
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const wave = Math.sin((seed % 11) + i * 0.72) * 0.14 + Math.cos((seed % 7) + i * 1.15) * 0.08;
    const breakoutKick = i >= count - 3 ? slope * Math.min(1.8, 0.55 + rvol * 0.12) * Math.pow((i - (count - 4)) / 3, 1.5) : 0;
    const val = 50 + (slope * 18 * t) + (wave * 10) + (breakoutKick * 12);
    pts.push(val);
  }
  return pts;
}

let sparkUidCounter = 0;

function buildSparklineSvg(row, width = 76, height = 22) {
  const series = generateSparkSeries(row);
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = Math.max(0.001, max - min);
  const padY = 2.5;
  const usableH = height - padY * 2;
  const coords = series.map((val, idx) => {
    const x = (idx / (series.length - 1)) * width;
    const y = padY + (1 - (val - min) / span) * usableH;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  const linePts = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const areaPts = `0,${height} ${linePts} ${width},${height}`;
  const isPositive = (Number(row.chg) || 0) >= 0;
  const stroke = isPositive ? 'var(--accent-green, #10B981)' : 'var(--accent-red, #EF4444)';
  const gradId = `spg_${++sparkUidCounter}`;
  const last = coords[coords.length - 1];

  return `
    <svg class="inline-spark-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0"/>
        </linearGradient>
      </defs>
      <polygon points="${areaPts}" fill="url(#${gradId})" />
      <polyline fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${linePts}" />
      <circle cx="${last[0]}" cy="${last[1]}" r="2" fill="${stroke}" />
    </svg>
  `;
}

async function fetchJsonSafe(url, timeoutMs = 6000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || text.trim().startsWith('<')) return null;
    return JSON.parse(text);
  } catch (_) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    try { window.lucide.createIcons(); } catch (_) {}
  }

  /* -------------------------------------------------------------------------
     1. ASTYRX 5-THEME SWITCHER (SYNCED WITH HERO CHROME, FOOTER & /dashboard)
     ------------------------------------------------------------------------- */
  const themeBtn = document.getElementById('landing-theme-btn');
  const themePopover = document.getElementById('landing-theme-popover');
  const themeWrap = document.getElementById('landing-theme-wrap');

  function applyLandingTheme(preset) {
    const key = resolveAstryxTheme(preset);
    const meta = ASTRYX_THEMES[key];
    document.documentElement.setAttribute('data-astryx-theme', key);
    document.documentElement.setAttribute('data-theme', meta.posture);
    document.body.setAttribute('data-astryx-theme', key);
    document.body.setAttribute('data-theme', meta.posture);

    writeStorage('astryx-theme', key);
    writeStorage('app-theme', meta.posture);

    const dotEl = document.getElementById('landing-active-theme-dot');
    const labelEl = document.getElementById('landing-active-theme-label');
    if (dotEl) dotEl.style.background = meta.dot;
    if (labelEl) labelEl.textContent = meta.label;

    document.querySelectorAll('[data-theme-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-theme-preset') === key);
    });
  }

  const initialPreset = document.documentElement.getAttribute('data-astryx-theme') || readStorage('astryx-theme') || 'obsidian-pine';
  applyLandingTheme(initialPreset);

  if (themeBtn && themePopover) {
    themeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = themePopover.classList.contains('hidden');
      themePopover.classList.toggle('hidden', !willOpen);
      themeBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    themePopover.querySelectorAll('[data-theme-preset]').forEach((opt) => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        applyLandingTheme(opt.getAttribute('data-theme-preset'));
        themePopover.classList.add('hidden');
        themeBtn.setAttribute('aria-expanded', 'false');
      });
    });

    document.addEventListener('click', (e) => {
      if (themeWrap && !themeWrap.contains(e.target)) {
        themePopover.classList.add('hidden');
        themeBtn.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        themePopover.classList.add('hidden');
        themeBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  document.querySelectorAll('.footer-theme-btn[data-theme-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyLandingTheme(btn.getAttribute('data-theme-preset'));
    });
  });

  /* -------------------------------------------------------------------------
     2. NORMALIZERS FOR LIVE BACKEND WORKSPACE PAYLOADS
     ------------------------------------------------------------------------- */
  const cache = {
    ep: null,
    'bull-snort': null,
    screener: null,
    mcs: null,
    ipo: null
  };

  function normalizeEp(payload) {
    const raw = Array.isArray(payload?.listings) ? payload.listings
      : (Array.isArray(payload?.data) ? payload.data
      : (Array.isArray(payload?.stocks) ? payload.stocks : []));
    return raw.map((item) => {
      const scoreVal = Number(item.ep_score ?? 0);
      const normScore = scoreVal <= 1 && scoreVal > 0 ? Math.round(scoreVal * 100) : Math.round(scoreVal);
      return {
        ticker: cleanSymbol(item.symbol || item.ticker),
        sub: item.ep_type ? `${item.ep_type}${item.confidence ? ` · ${item.confidence}` : ''}` : 'Episodic Pivot',
        ltp: item.close ?? item.price,
        chg: item.price_change_pct ?? item.change,
        rvol: item.rel_volume ?? item.volume_surge,
        scoreDisplay: normScore > 0 ? `${normScore}` : '—',
        context: item.magna_score !== undefined ? `MAGNA ${item.magna_score}/5${item.latest_result_quarter ? ` · ${item.latest_result_quarter}` : ''}` : (item.ep_type || 'EP Catalyst'),
        series: Array.isArray(item.sparkline) ? item.sparkline : null,
        view: 'ep'
      };
    }).filter((r) => r.ticker);
  }

  function normalizeBullSnort(payload) {
    const raw = Array.isArray(payload?.data) ? payload.data
      : (Array.isArray(payload?.stocks) ? payload.stocks : []);
    return raw.map((item) => {
      const hasReturn = item.return_pct !== undefined && item.return_pct !== null;
      const scoreVal = item.final_score !== undefined && item.final_score !== null
        ? Number(item.final_score).toFixed(1)
        : (item.surge_ratio !== undefined && item.surge_ratio !== null
          ? `${Number(item.surge_ratio).toFixed(1)}x Surge`
          : '200-DMA');
      return {
        ticker: cleanSymbol(item.symbol || item.ticker),
        sub: item.ma_structure_desc || item.sector || '200-DMA Momentum',
        ltp: item.close ?? item.price ?? item.current_price ?? item.entry_price,
        chg: item.pct_change ?? item.change ?? (hasReturn ? item.return_pct : null),
        rvol: item.volume_surge ?? item.rel_volume ?? item.rvol ?? item.surge_ratio,
        scoreDisplay: scoreVal,
        context: item.weekly_stage
          ? `Stage ${item.weekly_stage} · 200-DMA Surge`
          : (item.scan_date ? `Triggered ${item.scan_date}${item.base_months ? ` · ${item.base_months}m Base` : ''}` : '200-DMA Volume Surge'),
        series: Array.isArray(item.sparkline) ? item.sparkline : null,
        view: 'bull-snort'
      };
    }).filter((r) => r.ticker);
  }

  function normalizeScreener(payload) {
    const raw = Array.isArray(payload?.data) ? payload.data
      : (Array.isArray(payload?.stocks) ? payload.stocks : []);
    return raw.map((item) => ({
      ticker: cleanSymbol(item.clean_ticker || item.ticker || item.symbol || item.name),
      sub: item.sector || item.industry || item.description || 'NSE Equity',
      ltp: item.close ?? item.price,
      chg: item.change_pct ?? item.change,
      rvol: item.relative_volume ?? item.relative_volume_10d_calc,
      scoreDisplay: item.swingscore !== undefined && item.swingscore !== null
        ? `Swing ${item.swingscore}/10`
        : (item.rs_rank !== undefined && item.rs_rank !== null ? `RS ${item.rs_rank}` : (item.RSI !== undefined ? `RSI ${Number(item.RSI).toFixed(0)}` : '—')),
      context: item.setupLabel || item.setup_label || item.mtfLabel || 'Stage 2 Leader',
      series: Array.isArray(item.sparkline) ? item.sparkline : null,
      view: 'screener'
    })).filter((r) => r.ticker);
  }

  function normalizeMcs(payload) {
    const raw = Array.isArray(payload?.stocks) ? payload.stocks
      : (Array.isArray(payload?.data?.items) ? payload.data.items
      : (Array.isArray(payload?.scores) ? payload.scores
      : (Array.isArray(payload?.data) ? payload.data
      : (Array.isArray(payload) ? payload : []))));
    return raw
      .filter((item) => item && (item.total_score !== null || item.close !== null || item.mcs_score !== undefined))
      .map((item) => ({
        ticker: cleanSymbol(item.symbol || item.ticker),
        sub: item.sector || item.industry || item.regime_label || 'MCS Ranking',
        ltp: item.close ?? item.price,
        chg: item.change_pct ?? item.change,
        rvol: item.rel_volume ?? item.rvol,
        scoreDisplay: item.total_score !== undefined && item.total_score !== null
          ? String(Math.round(Number(item.total_score)))
          : (item.mcs_score !== undefined ? Number(item.mcs_score).toFixed(1) : (item.score !== undefined ? Number(item.score).toFixed(1) : '—')),
        context: item.swing_score !== undefined && item.swing_score !== null
          ? `Swing ${Math.round(Number(item.swing_score))}${item.delta_5d !== undefined && item.delta_5d !== null ? ` · Δ5d ${item.delta_5d >= 0 ? '+' : ''}${item.delta_5d}` : ''}`
          : (item.tier || item.grade || 'Composite Momentum'),
        series: Array.isArray(item.sparkline) ? item.sparkline : null,
        view: 'momentum-score'
      }))
      .filter((r) => r.ticker);
  }

  function normalizeIpo(payload) {
    const raw = Array.isArray(payload?.listings) ? payload.listings
      : (Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload?.ipos) ? payload.ipos : []));
    return raw.map((item) => ({
      ticker: cleanSymbol(item.symbol || item.ticker),
      sub: item.company_name || item.sector || 'Recent NSE Listing',
      ltp: item.current_price ?? item.close ?? item.ltp,
      chg: item.change_pct ?? item.change ?? item.current_vs_issue_pct,
      rvol: item.rvol_ratio ?? item.rel_volume ?? item.volume_surge,
      scoreDisplay: item.swing_score !== undefined && item.swing_score !== null
        ? `Swing ${Number(item.swing_score).toFixed(0)}`
        : (item.momentum_score !== undefined ? Number(item.momentum_score).toFixed(0) : '—'),
      context: item.momentum_phase
        ? `${item.momentum_phase}${item.pattern_name ? ` · ${item.pattern_name}` : ''}`
        : (item.listing_date ? `Listed ${item.listing_date}` : 'Recent IPO Momentum'),
      series: Array.isArray(item.sparkline) ? item.sparkline : null,
      view: 'ipo'
    })).filter((r) => r.ticker);
  }

  function fallbackRowsFor(mode) {
    const src = mode === 'bull-snort'
      ? LANDING_DATA.scans['breakout-ready']
      : (mode === 'screener' ? LANDING_DATA.scans['elite-swing'] : LANDING_DATA.heroStocks);
    return (src || []).map((s) => ({
      ticker: s.ticker,
      sub: s.sector || s.name || 'NSE Equity',
      ltp: s.ltp,
      chg: s.change,
      rvol: s.volSurge ? parseFloat(s.volSurge) : 2.1,
      scoreDisplay: s.tag || s.setup || 'Setup',
      context: s.pat || s.tag || 'Cached Snapshot',
      view: mode === 'bull-snort' ? 'bull-snort' : (mode === 'screener' ? 'screener' : 'ep')
    }));
  }

  /* -------------------------------------------------------------------------
     3. HERO TERMINAL PREVIEW + INTERACTIVE SPARKLINE INSPECTOR STRIP
     ------------------------------------------------------------------------- */
  let activeHeroFeed = 'ep';
  let selectedHeroIndex = 0;
  let currentHeroRows = [];

  const heroBody = document.getElementById('terminal-stocks-body');
  const heroMeta = document.getElementById('hero-feed-meta');
  const heroOpenLink = document.getElementById('hero-open-workspace-link');

  function updateHeroInspector(row) {
    if (!row) return;
    const tEl = document.getElementById('hero-insp-ticker');
    const cEl = document.getElementById('hero-insp-context');
    const sEl = document.getElementById('hero-insp-spark');
    const rEl = document.getElementById('hero-insp-rvol');
    const scEl = document.getElementById('hero-insp-score');
    const linkEl = document.getElementById('hero-insp-link');

    if (tEl) tEl.textContent = row.ticker;
    if (cEl) cEl.textContent = `${row.context || row.sub || 'NSE Momentum Setup'}`;
    if (sEl) sEl.innerHTML = buildSparklineSvg(row, 110, 24);
    if (rEl) rEl.textContent = formatRvol(row.rvol);
    if (scEl) scEl.textContent = row.scoreDisplay || '—';
    if (linkEl) {
      linkEl.href = `/dashboard?view=${encodeURIComponent(row.view || activeHeroFeed)}`;
      const lbl = linkEl.querySelector('span');
      if (lbl) lbl.textContent = `Inspect ${row.ticker}`;
    }
  }

  function renderHeroTable(feedKey) {
    if (!heroBody) return;
    const rows = (cache[feedKey] && cache[feedKey].length > 0) ? cache[feedKey].slice(0, 5) : fallbackRowsFor(feedKey).slice(0, 5);
    currentHeroRows = rows;
    if (selectedHeroIndex >= rows.length) selectedHeroIndex = 0;
    const isLive = Boolean(cache[feedKey] && cache[feedKey].length > 0);

    if (heroMeta) {
      if (feedKey === 'ep') {
        heroMeta.textContent = isLive ? `${cache.ep.length} EP surges · Live` : 'EP Screener';
      } else if (feedKey === 'bull-snort') {
        heroMeta.textContent = isLive ? `${cache['bull-snort'].length} 200-DMA surges · Live` : 'Bull Snort';
      } else {
        heroMeta.textContent = isLive ? `${cache.screener.length} Stage-2 leaders · Live` : 'Master Screener';
      }
    }

    if (heroOpenLink) {
      const targetView = feedKey === 'ep' ? 'ep' : (feedKey === 'bull-snort' ? 'bull-snort' : 'screener');
      heroOpenLink.href = `/dashboard?view=${targetView}`;
      const span = heroOpenLink.querySelector('span');
      if (span) {
        span.textContent = feedKey === 'ep'
          ? 'Inspect All in EP Screener'
          : (feedKey === 'bull-snort' ? 'Inspect All in Bull Snort' : 'Inspect All in Screener');
      }
    }

    heroBody.innerHTML = rows.map((r, idx) => {
      const c = formatChg(r.chg);
      const selectedCls = idx === selectedHeroIndex ? 'hero-row-selected' : '';
      return `
        <tr class="${selectedCls}" data-hero-row-idx="${idx}" tabindex="0">
          <td class="mono">
            <span class="terminal-stock-ticker">${esc(r.ticker)}</span>
            <span class="terminal-stock-sub">${esc(r.sub)}</span>
          </td>
          <td class="mono text-right">${formatInr(r.ltp)}</td>
          <td class="mono text-right"><span class="change-text ${c.cls}">${c.text}</span></td>
          <td class="spark-cell">${buildSparklineSvg(r, 76, 22)}</td>
          <td class="mono text-right">${formatRvol(r.rvol)}</td>
          <td class="mono text-right"><span class="score-val-strong">${esc(r.scoreDisplay)}</span></td>
        </tr>
      `;
    }).join('');

    updateHeroInspector(rows[selectedHeroIndex]);

    heroBody.querySelectorAll('tr[data-hero-row-idx]').forEach((tr) => {
      const selectRow = () => {
        const idx = Number(tr.getAttribute('data-hero-row-idx'));
        if (Number.isNaN(idx) || !currentHeroRows[idx]) return;
        selectedHeroIndex = idx;
        heroBody.querySelectorAll('tr[data-hero-row-idx]').forEach((rowEl) => {
          rowEl.classList.toggle('hero-row-selected', Number(rowEl.getAttribute('data-hero-row-idx')) === idx);
        });
        updateHeroInspector(currentHeroRows[idx]);
      };

      tr.addEventListener('mouseenter', selectRow);
      tr.addEventListener('focus', selectRow);
      tr.addEventListener('click', selectRow);
      tr.addEventListener('dblclick', () => {
        const idx = Number(tr.getAttribute('data-hero-row-idx'));
        const row = currentHeroRows[idx];
        if (row) window.location.href = `/dashboard?view=${encodeURIComponent(row.view || activeHeroFeed)}`;
      });
    });
  }

  document.querySelectorAll('.preview-seg-btn[data-hero-feed]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      activeHeroFeed = btn.getAttribute('data-hero-feed');
      selectedHeroIndex = 0;
      document.querySelectorAll('.preview-seg-btn[data-hero-feed]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });

      if (activeHeroFeed === 'screener' && !cache.screener) {
        renderHeroTable('screener');
        const json = await fetchJsonSafe('/api/scan?limit=8', 7000);
        if (json) {
          cache.screener = normalizeScreener(json);
          if (activeHeroFeed === 'screener') renderHeroTable('screener');
        }
        return;
      }

      renderHeroTable(activeHeroFeed);
    });
  });

  /* -------------------------------------------------------------------------
     4. SETUP GALLERY TABS (BAND 02 — LAZY BACKEND HYDRATION + SPARKLINES)
     ------------------------------------------------------------------------- */
  const GALLERY_META = {
    ep: { title: 'Episodic Pivot (EP) Surges', endpoint: '/api/ep/today?limit=8', view: 'ep', normalize: normalizeEp },
    'bull-snort': { title: 'Bull Snort 200-DMA Surge', endpoint: '/api/bull_snort/screen', fallbackEndpoint: '/api/bull_snort/performance/picks?limit=8', view: 'bull-snort', normalize: normalizeBullSnort },
    screener: { title: 'Master Momentum Screener', endpoint: '/api/scan?limit=8', view: 'screener', normalize: normalizeScreener },
    mcs: { title: 'MCS Alpha Rankings', endpoint: '/api/v1/scores?limit=8', view: 'momentum-score', normalize: normalizeMcs },
    ipo: { title: 'IPO Momentum Scanner', endpoint: '/api/ipo?limit=8', view: 'ipo', normalize: normalizeIpo }
  };

  let activeGalleryKey = 'ep';

  function renderGalleryRows(key, rows, isLoading = false) {
    const tbody = document.getElementById('pane-table-body');
    const titleEl = document.getElementById('gallery-pane-title');
    const metaEl = document.getElementById('gallery-pane-meta');
    const linkEl = document.getElementById('gallery-workspace-link');
    const cfg = GALLERY_META[key];
    if (!tbody || !cfg) return;

    if (titleEl) titleEl.textContent = cfg.title;
    if (linkEl) linkEl.href = `/dashboard?view=${cfg.view}`;

    if (isLoading) {
      if (metaEl) metaEl.textContent = `SOURCE: ${cfg.endpoint.split('?')[0]} · FETCHING LIVE DATA...`;
      tbody.innerHTML = Array.from({ length: 4 }).map(() => `
        <tr class="skeleton-row">
          <td><div class="skeleton-bar skeleton-ticker"></div></td>
          <td><div class="skeleton-bar skeleton-price"></div></td>
          <td><div class="skeleton-bar skeleton-change"></div></td>
          <td><div class="skeleton-bar skeleton-spark"></div></td>
          <td><div class="skeleton-bar skeleton-price"></div></td>
          <td><div class="skeleton-bar skeleton-price"></div></td>
          <td><div class="skeleton-bar skeleton-condition"></div></td>
        </tr>
      `).join('');
      return;
    }

    const displayRows = (rows && rows.length > 0) ? rows.slice(0, 7) : [];
    if (metaEl) {
      metaEl.textContent = displayRows.length > 0
        ? `SOURCE: ${cfg.endpoint.split('?')[0]} · ${rows.length} MATCHING SETUPS`
        : `SOURCE: ${cfg.endpoint.split('?')[0]} · NO ACTIVE CANDIDATES IN CURRENT SESSION`;
    }

    if (displayRows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="padding: 28px 16px; text-align: center; color: var(--text-institutional-secondary);">
            No setups cached for ${esc(cfg.title)} right now.
            <a href="/dashboard?view=${encodeURIComponent(cfg.view)}" class="preview-panel-link" style="margin-left: 8px;">Run Live Scan in Terminal &rarr;</a>
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = displayRows.map((r) => {
      const c = formatChg(r.chg);
      return `
        <tr onclick="window.location.href='/dashboard?view=${encodeURIComponent(cfg.view)}'">
          <td class="mono">
            <span class="terminal-stock-ticker">${esc(r.ticker)}</span>
            <span class="terminal-stock-sub">${esc(r.sub)}</span>
          </td>
          <td class="mono text-right">${formatInr(r.ltp)}</td>
          <td class="mono text-right"><span class="change-text ${c.cls}">${c.text}</span></td>
          <td class="spark-cell">${buildSparklineSvg(r, 72, 20)}</td>
          <td class="mono text-right">${formatRvol(r.rvol)}</td>
          <td class="mono text-right"><span class="score-val-strong">${esc(r.scoreDisplay)}</span></td>
          <td style="color: var(--text-institutional-secondary); font-size: 0.78rem;">${esc(r.context)}</td>
        </tr>
      `;
    }).join('');
  }

  async function activateGalleryTab(key) {
    activeGalleryKey = key;
    document.querySelectorAll('.gallery-tab-btn[data-scan]').forEach((b) => {
      const isMatch = b.getAttribute('data-scan') === key;
      b.classList.toggle('active', isMatch);
      b.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });

    if (cache[key]) {
      renderGalleryRows(key, cache[key], false);
      return;
    }

    renderGalleryRows(key, [], true);
    const cfg = GALLERY_META[key];
    let json = await fetchJsonSafe(cfg.endpoint, key === 'bull-snort' ? 3500 : 8000);
    if (!json && cfg.fallbackEndpoint) {
      json = await fetchJsonSafe(cfg.fallbackEndpoint, 5000);
    }
    const parsed = json ? cfg.normalize(json) : [];
    cache[key] = parsed;
    if (activeGalleryKey === key) {
      renderGalleryRows(key, parsed, false);
    }
  }

  document.querySelectorAll('.gallery-tab-btn[data-scan]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activateGalleryTab(btn.getAttribute('data-scan'));
    });
  });

  /* -------------------------------------------------------------------------
     5. HYDRATE BREADTH, PLAYBOOK & RRG SECTORS
     ------------------------------------------------------------------------- */
  function hydrateBreadthAndPlaybook(payload) {
    const d = payload?.data || payload || {};
    const adv = Number(d.advances ?? 0);
    const dec = Number(d.declines ?? 0);
    const unc = Number(d.unchanged ?? 0);
    const total = adv + dec + unc;

    const universeEl = document.getElementById('hero-universe-count');
    const metricStocksEl = document.getElementById('metric-stocks');
    const metricSma50El = document.getElementById('metric-sma50');
    const sessionEl = document.getElementById('hero-session-state');
    const idxStrip = document.getElementById('hero-index-strip');

    if (total > 0) {
      if (universeEl) universeEl.textContent = total.toLocaleString('en-IN');
      if (metricStocksEl) metricStocksEl.textContent = total.toLocaleString('en-IN');
    }

    const sma50 = Number(d.pctAboveSMA50);
    const sma21 = Number(d.pctAboveSMA21);
    const near52 = Number(d.pctNear52High);
    if (!Number.isNaN(sma50) && metricSma50El) metricSma50El.textContent = `${sma50.toFixed(1)}%`;

    if (sessionEl) {
      sessionEl.textContent = d.is_realtime ? 'Live NSE Session' : (d.date ? `EOD Close (${d.date})` : 'NSE EOD Snapshot');
    }

    if (idxStrip) {
      if (d.nifty && d.nifty.price) {
        const nc = formatChg(d.nifty.change_pct);
        idxStrip.innerHTML = `NIFTY 50 &nbsp;&#8377;${Number(d.nifty.price).toLocaleString('en-IN', { maximumFractionDigits: 1 })} &nbsp;<span class="change-text ${nc.cls}">${nc.text}</span>`;
      } else if (d.date) {
        idxStrip.textContent = `SESSION ${d.date} · ${d.is_realtime ? 'LIVE' : 'EOD CLOSE'}`;
      }
    }

    // Regime Dial
    const score = Number(d.regimeScore);
    const scoreNum = Number.isNaN(score) ? 0 : Math.max(0, Math.min(100, score));
    const band = d.regimeBand || (scoreNum >= 75 ? 'Bull Run' : scoreNum >= 55 ? 'Bullish' : scoreNum >= 40 ? 'Neutral' : 'Defensive');

    const dialCircle = document.getElementById('regime-value-circle');
    const scoreValEl = document.getElementById('landing-regime-score');
    const bandEl = document.getElementById('landing-regime-band');
    if (scoreValEl && !Number.isNaN(score)) scoreValEl.textContent = String(scoreNum);
    if (bandEl) bandEl.textContent = band;
    if (dialCircle && !Number.isNaN(score)) {
      const circumference = 201;
      dialCircle.style.strokeDashoffset = String(circumference - ((scoreNum / 100) * circumference));
      dialCircle.style.stroke = scoreNum >= 55 ? 'var(--accent-green, #10B981)' : (scoreNum >= 40 ? 'var(--accent-amber, #F59E0B)' : 'var(--accent-red, #EF4444)');
    }

    // A/D Bar
    const advLabel = document.getElementById('landing-adv-label');
    const decLabel = document.getElementById('landing-dec-label');
    const adRatioEl = document.getElementById('landing-ad-ratio');
    const segAdv = document.getElementById('breadth-seg-adv');
    const segUnc = document.getElementById('breadth-seg-unc');
    const segDec = document.getElementById('breadth-seg-dec');
    if (total > 0) {
      if (advLabel) advLabel.textContent = `${adv.toLocaleString('en-IN')} Adv`;
      if (decLabel) decLabel.textContent = `${dec.toLocaleString('en-IN')} Dec`;
      if (segAdv) segAdv.style.width = `${(adv / total) * 100}%`;
      if (segUnc) segUnc.style.width = `${(unc / total) * 100}%`;
      if (segDec) segDec.style.width = `${(dec / total) * 100}%`;
      const ratioVal = d.adRatio !== undefined ? Number(d.adRatio) : (dec > 0 ? adv / dec : adv);
      if (adRatioEl) adRatioEl.textContent = `A/D ${ratioVal.toFixed(2)}x`;
    }

    // Participation Bars
    if (!Number.isNaN(sma21)) {
      const el = document.getElementById('landing-pct-sma21');
      const bar = document.getElementById('landing-bar-sma21');
      if (el) el.textContent = `${sma21.toFixed(1)}%`;
      if (bar) bar.style.width = `${Math.min(100, sma21)}%`;
    }
    if (!Number.isNaN(sma50)) {
      const el = document.getElementById('landing-pct-sma50');
      const bar = document.getElementById('landing-bar-sma50');
      if (el) el.textContent = `${sma50.toFixed(1)}%`;
      if (bar) bar.style.width = `${Math.min(100, sma50)}%`;
    }
    if (!Number.isNaN(near52)) {
      const el = document.getElementById('landing-pct-52h');
      const bar = document.getElementById('landing-bar-52h');
      if (el) el.textContent = `${near52.toFixed(1)}%`;
      if (bar) bar.style.width = `${Math.min(100, near52)}%`;
    }

    // Daily Trader Playbook Directive
    const pbHeadline = document.getElementById('landing-playbook-headline');
    const pbPosture = document.getElementById('landing-playbook-posture');
    const pbExposure = document.getElementById('landing-playbook-exposure');
    const pbSetup = document.getElementById('landing-playbook-setup');
    const pbRisk = document.getElementById('landing-playbook-risk');
    const pbSession = document.getElementById('landing-playbook-session');

    let posture = 'SELECTIVE PARTICIPATION';
    let headline = 'Favor High-RS Leaders & Tight Base Breakouts';
    let exposure = '50% – 75% Equity';
    let setupFocus = 'EP Catalysts & 21-DMA Pullbacks';
    let riskProto = '0.75R Sizing · Tight Pivot Stops';

    if (scoreNum >= 70) {
      posture = 'OFFENSE MODE';
      headline = 'Broad Participation Supports Full Momentum Deployment';
      exposure = '80% – 100% Equity';
      setupFocus = 'EP Surges & Bull Snort 200-DMA';
      riskProto = '1.0R Sizing · Trail Below 10/21 EMA';
    } else if (scoreNum < 40) {
      posture = 'DEFENSIVE MODE';
      headline = 'Preserve Capital — Focus Strictly on A+ Episodic Catalysts';
      exposure = '0% – 25% Equity';
      setupFocus = 'Fresh Earnings Inflections Only';
      riskProto = '0.25R–0.5R Sizing · Quick Partial Scales';
    }

    if (pbPosture) pbPosture.textContent = posture;
    if (pbHeadline) pbHeadline.textContent = headline;
    if (pbExposure) pbExposure.textContent = exposure;
    if (pbSetup) pbSetup.textContent = setupFocus;
    if (pbRisk) pbRisk.textContent = riskProto;
    if (pbSession) pbSession.textContent = d.date ? `${d.date} · ${d.is_realtime ? 'LIVE' : 'EOD'}` : 'Current Session';
  }

  function hydrateSectors(payload) {
    const listEl = document.getElementById('landing-sector-list');
    if (!listEl) return;
    const raw = Array.isArray(payload?.rotation) ? payload.rotation
      : (Array.isArray(payload?.data) ? payload.data : []);
    const items = raw.slice(0, 6);

    if (items.length === 0) {
      listEl.innerHTML = `<div style="color: var(--text-institutional-muted); font-size: 0.82rem;">Sector rotation scores available inside the RRG Rotation workspace.</div>`;
      return;
    }

    listEl.innerHTML = items.map((s) => {
      const q = String(s.quadrant || 'Neutral').toLowerCase();
      const qCls = q.includes('lead') ? 'leading' : q.includes('improv') ? 'improving' : q.includes('weak') ? 'weakening' : 'lagging';
      const fillColor = qCls === 'leading' ? 'var(--accent-green, #10B981)' : qCls === 'improving' ? 'var(--accent-primary)' : qCls === 'weakening' ? 'var(--accent-amber, #F59E0B)' : 'var(--accent-red, #EF4444)';
      const score = Math.max(8, Math.min(100, Math.round(Number(s.score) || 50)));
      return `
        <div class="sector-row-item">
          <div class="sector-row-left">
            <span class="sector-name-lbl">${esc(s.sector)}</span>
          </div>
          <div class="sector-score-bar-bg">
            <div class="sector-score-bar-fill" style="width: ${score}%; background-color: ${fillColor};"></div>
          </div>
          <span class="sector-quadrant-text ${qCls}">${esc(s.quadrant || 'Neutral')}</span>
        </div>
      `;
    }).join('');
  }

  /* -------------------------------------------------------------------------
     6. INITIAL PARALLEL NON-BLOCKING LIVE BOOTSTRAP
     ------------------------------------------------------------------------- */
  function bootstrapLiveLanding() {
    fetchJsonSafe('/api/breadth-latest', 6000).then((breadthData) => {
      if (breadthData) hydrateBreadthAndPlaybook(breadthData);
    });

    fetchJsonSafe('/api/ep/today?limit=8', 6000).then((epData) => {
      if (epData) {
        cache.ep = normalizeEp(epData);
        const metricEpEl = document.getElementById('metric-ep');
        const totalEp = epData?.total ?? epData?.count ?? cache.ep.length;
        if (metricEpEl) metricEpEl.textContent = String(totalEp);
      }
      if (activeHeroFeed === 'ep') renderHeroTable('ep');
      if (activeGalleryKey === 'ep') {
        renderGalleryRows('ep', cache.ep || fallbackRowsFor('ep'), false);
      }
    });

    fetchJsonSafe('/api/bull_snort/screen', 3500)
      .then((bsData) => bsData || fetchJsonSafe('/api/bull_snort/performance/picks?limit=8', 4000))
      .then((bsData) => {
        if (bsData) {
          cache['bull-snort'] = normalizeBullSnort(bsData);
          const metricBsEl = document.getElementById('metric-bull-snort');
          if (metricBsEl) {
            metricBsEl.textContent = String(bsData?.count ?? cache['bull-snort'].length);
          }
        }
        if (activeHeroFeed === 'bull-snort') renderHeroTable('bull-snort');
        if (activeGalleryKey === 'bull-snort') {
          renderGalleryRows('bull-snort', cache['bull-snort'] || fallbackRowsFor('bull-snort'), false);
        }
      });

    fetchJsonSafe('/api/ep/sector-rotation', 6000).then((sectorData) => {
      if (sectorData) hydrateSectors(sectorData);
    });
  }

  bootstrapLiveLanding();
});
