/**
 * Theme Radar API Client & Navigation Helpers (Phase P2.3)
 */

export function toast(msg, tone = 'info') {
  if (typeof window.showToast === 'function') {
    window.showToast(msg, tone);
  }
}

export function openChartForSymbol(sym, queue) {
  const clean = String(sym || '').trim().toUpperCase().replace(/^NSE:/i, '').replace(/\.NS$/i, '');
  if (!clean) return;
  try {
    if (Array.isArray(queue) && queue.length) {
      sessionStorage.setItem('ms_chart_queue', JSON.stringify(queue.slice(0, 60)));
    }
  } catch { /* optional */ }
  const url = `/app?view=charts&symbol=${encodeURIComponent(clean)}`;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Invalid server response (${res.status})`);
  }
  if (!res.ok || json?.success === false) {
    throw new Error(json?.error || `Request failed (${res.status})`);
  }
  return json;
}

export function fetchOverview({ capTier = 'all', minSize = 3, windowDays = 30, force = false } = {}) {
  const qs = new URLSearchParams({
    cap: String(capTier),
    minSize: String(minSize),
    days: String(windowDays),
    ...(force ? { force: '1' } : {}),
  });
  return fetchJson(`/api/v1/theme-radar/overview?${qs.toString()}`);
}

export function fetchRrg({ benchmark = 'market', minSize = 3, weeks = 8, lookback = 20, force = false } = {}) {
  const qs = new URLSearchParams({
    benchmark: String(benchmark),
    minSize: String(minSize),
    weeks: String(weeks),
    lookback: String(lookback),
    ...(force ? { force: '1' } : {}),
  });
  return fetchJson(`/api/v1/theme-radar/rrg?${qs.toString()}`);
}

export function fetchClusters({ windowMode = 'blend', pool = 450, threshold = 0.28, force = false } = {}) {
  const qs = new URLSearchParams({
    window: String(windowMode),
    pool: String(pool),
    threshold: String(threshold),
    ...(force ? { force: '1' } : {}),
  });
  return fetchJson(`/api/v1/theme-radar/clusters?${qs.toString()}`);
}

export function fetchPhraseSpikes({ days = 30, force = false } = {}) {
  const qs = new URLSearchParams({
    days: String(days),
    ...(force ? { force: '1' } : {}),
  });
  return fetchJson(`/api/v1/theme-radar/phrase-spikes?${qs.toString()}`);
}

export function fetchConfluence(force = false) {
  return fetchJson(`/api/v1/theme-radar/confluence${force ? '?force=1' : ''}`);
}

export function fetchSearch({ q, negate = '', extraTerms = '', smart = true } = {}) {
  const qs = new URLSearchParams({ q: String(q || '') });
  if (negate) qs.set('negate', negate);
  if (extraTerms) qs.set('extraTerms', extraTerms);
  if (!smart) qs.set('smart', '0');
  return fetchJson(`/api/v1/theme-radar/search?${qs.toString()}`);
}

export function postExpandQuery(query, force = false) {
  return fetchJson('/api/v1/theme-radar/expand-query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, force }),
  });
}

export function postEnrichMissing({ query = '', candidates = [], force = false } = {}) {
  return fetchJson('/api/v1/theme-radar/enrich-missing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, candidates, force }),
  });
}

export function postAiThemeName(payload) {
  return fetchJson('/api/v1/theme-radar/ai-name', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function postSupplyChain(symbol, force = false) {
  return fetchJson('/api/v1/theme-radar/supply-chain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, force }),
  });
}

export function postClusterAiDecode(payload) {
  return fetchJson('/api/v1/theme-radar/clusters/ai-decode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function postPhraseAiBrief(payload) {
  return fetchJson('/api/v1/theme-radar/phrase-spikes/ai-brief', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function fetchCustomThemes() {
  return fetchJson('/api/v1/theme-radar/custom-themes');
}

export function postCustomTheme(payload) {
  return fetchJson('/api/v1/theme-radar/custom-themes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function deleteCustomTheme(id) {
  return fetchJson(`/api/v1/theme-radar/custom-themes/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchAlerts() {
  return fetchJson('/api/v1/theme-radar/alerts');
}

export function postAlert(payload) {
  return fetchJson('/api/v1/theme-radar/alerts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function postEvalAlerts() {
  return fetchJson('/api/v1/theme-radar/alerts/evaluate', { method: 'POST' });
}

export function postRearmAlert(id) {
  return fetchJson(`/api/v1/theme-radar/alerts/${encodeURIComponent(id)}/rearm`, { method: 'POST' });
}

export function deleteAlert(id) {
  return fetchJson(`/api/v1/theme-radar/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchWarmupStatus() {
  return fetchJson('/api/v1/theme-radar/warmup/status');
}

export function postWarmupStart(limit = 800, force = false) {
  return fetchJson('/api/v1/theme-radar/warmup/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ limit, force }),
  });
}

export function postWarmupStop() {
  return fetchJson('/api/v1/theme-radar/warmup/stop', { method: 'POST' });
}

export function fetchThemeBrief(type, id) {
  const qs = new URLSearchParams({ type: String(type), id: String(id) });
  return fetchJson(`/api/v1/theme-radar/brief?${qs.toString()}`);
}

export async function fetchWatchlists() {
  try {
    const data = await fetchJson('/api/v1/watchlists');
    return Array.isArray(data?.watchlists) ? data.watchlists : (Array.isArray(data) ? data : []);
  } catch {
    return [];
  }
}

export function postAddToWatchlist(watchlistId, sectionName, symbols) {
  return fetchJson(`/api/v1/watchlists/${encodeURIComponent(watchlistId)}/bulk-add`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ section: sectionName, section_name: sectionName, symbols }),
  });
}

export function postCreateWatchlist(name) {
  return fetchJson('/api/v1/watchlists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

// India-TCS API helpers (Sprint 1)
export function fetchTcsRanks(level = 'theme', force = false) {
  const qs = new URLSearchParams({ level: String(level), ...(force ? { force: '1' } : {}) });
  return fetchJson(`/api/v1/tcs/ranks?${qs.toString()}`);
}

export function fetchTcsStageAnalysis(level = 'theme', force = false) {
  const qs = new URLSearchParams({ level: String(level), ...(force ? { force: '1' } : {}) });
  return fetchJson(`/api/v1/tcs/stage-analysis?${qs.toString()}`);
}

export function fetchTcsNewHighsLows(level = 'theme', force = false) {
  const qs = new URLSearchParams({ level: String(level), ...(force ? { force: '1' } : {}) });
  return fetchJson(`/api/v1/tcs/new-highs-lows?${qs.toString()}`);
}

export function fetchTcsGroupStocks(level, slug) {
  return fetchJson(`/api/v1/tcs/group/${encodeURIComponent(level)}/${encodeURIComponent(slug)}/stocks`);
}

export function fetchTcsMap(force = false) {
  return fetchJson(`/api/v1/tcs/map${force ? '?force=1' : ''}`);
}

export function putTcsManualOverride(symbol, primarySlug, secondarySlugs = [], note = '') {
  return fetchJson(`/api/v1/tcs/stock/${encodeURIComponent(symbol)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ primarySlug, secondarySlugs, note }),
  });
}
