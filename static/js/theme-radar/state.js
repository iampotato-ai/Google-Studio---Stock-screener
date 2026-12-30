/**
 * Centralized Theme Radar State & Legacy Tab Aliasing (Phase P2.3)
 */

export const TAB_ALIASES = {
  tcs: 'tcs',
  matrix: 'tcs',
  morning: 'morning',
  subthemes: 'morning',
  lab: 'lab',
  rrg: 'lab',
  clusters: 'lab',
  hunt: 'hunt',
  spikes: 'hunt',
  finder: 'hunt',
};

export function normalizeTabId(raw) {
  const key = String(raw || 'tcs').trim().toLowerCase();
  return TAB_ALIASES[key] || 'tcs';
}

export function legacyFocusTarget(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (key === 'clusters') return 'clusters';
  if (key === 'rrg') return 'rrg';
  if (key === 'spikes') return 'spikes';
  if (key === 'finder') return 'finder';
  return null;
}

export const state = {
  initialized: false,
  loading: false,
  activeTab: 'tcs',
  // India-TCS Matrix & Stage Analysis
  tcsLoading: false,
  tcsLevel: 'theme', // 'theme' | 'industry' | 'sector'
  tcsCols: ['1m', '3m', '6m', '12m'], // subset of ['1d','1w','1m','3m','6m','12m']
  tcsRankSort: 'rank', // 'rank' | 'jump'
  tcsRankHorizon: '1m',
  tcsSearch: '',
  tcsRightMode: 'stage', // 'stage' | 'hl'
  tcsStageDisplay: 'pct', // 'pct' | 'cnt' | 'both'
  tcsStageSort: 's2Pct', // 's2Pct' | 's1PlusS2Pct' | 'health' | 'stockCount'
  tcsHlSort: 'netHighLowPct', // 'netHighLowPct' | 'new52wHighCount' | 'within5PctOfHighCount' | 'pctAbove50Dma' | 'new52wLowCount' | 'pctAbove200Dma'
  tcsHlSortDir: 'desc',
  tcsRanksByLevel: {},
  tcsStageByLevel: {},
  tcsHlByLevel: {},
  tcsMarketOverview: null,
  tcsHlOverview: null,
  tcsDrillGroup: null, // { level, slug, data }
  tcsReturnContext: null, // { view, label, symbol? }
  tcsSavedScroll: { left: 0, right: 0 },
  tcsSeq: 0,
  // Overview / Morning Radar
  overview: null,
  selectedGroupId: null,
  lifecycleFilter: 'all',
  searchFilter: '',
  cleanOnly: false,
  confOnly: false,
  sortKey: 'heatScore',
  sortDir: 'desc',
  horizon: '1m',
  capTier: 'all',
  minSize: 3,
  windowDays: 30,
  pinnedIds: [],
  drawerMode: 'all',
  drawerSearch: '',
  aiNaming: false,
  // RRG & Tape Lab
  rrgLoading: false,
  rrgData: null,
  rrgBench: 'market',
  rrgWeeks: 8,
  rrgLookback: 20,
  rrgFilter: 'all',
  rrgSearch: '',
  rrgSelectedId: null,
  clLoading: false,
  clData: null,
  clWindow: 'blend',
  clPool: 450,
  clThreshold: 0.28,
  clCrossOnly: false,
  clHiddenOnly: false,
  clSelectedId: null,
  clAiLoadingId: null,
  // Bi-directional cross-highlighting between RRG and Louvain Clusters
  highlightedIndustries: new Set(),
  highlightedSymbols: new Set(),
  // Value-Chain & Narrative Hunt
  searchResult: null,
  searchQuery: '',
  searchExclude: '',
  searchSmartFilter: true,
  searchRoleFilter: 'all',
  searchExpansion: null,
  searchExpanding: false,
  searchActiveExtraTerms: [],
  supplyChain: null,
  scLoading: false,
  customThemes: [],
  pendingSaveSource: 'search',
  finderEnriching: false,
  spLoading: false,
  spData: null,
  spDays: 30,
  spCategory: 'all',
  spVerdict: 'all',
  spTier: 'all',
  spSearch: '',
  spSortKey: 'velocityScore',
  spSortDir: 'desc',
  spSelectedId: null,
  spAiLoadingId: null,
  // Shared Overlays / Popovers
  confData: null,
  confBySymbol: {},
  confOpen: false,
  confFilter: 'all',
  alerts: [],
  alertsOpen: false,
  alertsEvalResult: null,
  warmupOpen: false,
  warmupTimer: null,
  warmupStatus: null,
  wlLists: [],
  wlPendingSymbols: [],
  briefTarget: null,
  briefData: null,
  // Monotonic sequence tokens for stale-response cancellation
  ovSeq: 0,
  rrgSeq: 0,
  clSeq: 0,
  spSeq: 0,
  srchSeq: 0,
};

const PIN_KEY = 'momentumscan_tr_pins_v1';
const PREF_KEY = 'momentumscan_tr_prefs_v2';

export function loadPinnedIds() {
  try {
    const raw = localStorage.getItem(PIN_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    state.pinnedIds = Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : [];
  } catch {
    state.pinnedIds = [];
  }
}

export function isPinnedTheme(id) {
  return state.pinnedIds.includes(id);
}

export function togglePinnedTheme(id) {
  if (!id) return false;
  const idx = state.pinnedIds.indexOf(id);
  let pinned = false;
  if (idx >= 0) {
    state.pinnedIds.splice(idx, 1);
  } else {
    state.pinnedIds.unshift(id);
    pinned = true;
  }
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(state.pinnedIds.slice(0, 60)));
  } catch { /* ignore quota */ }
  return pinned;
}

export function loadViewPrefs() {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (['1d', '1w', '1m', '3m', '6m'].includes(p.horizon)) state.horizon = p.horizon;
    if (typeof p.cleanOnly === 'boolean') state.cleanOnly = p.cleanOnly;
    if (['market', 'parent_sector'].includes(p.rrgBench)) state.rrgBench = p.rrgBench;
    if ([30, 60].includes(Number(p.spDays))) state.spDays = Number(p.spDays);
  } catch { /* ignore */ }
}

export function saveViewPrefs() {
  try {
    localStorage.setItem(
      PREF_KEY,
      JSON.stringify({
        horizon: state.horizon,
        cleanOnly: state.cleanOnly,
        rrgBench: state.rrgBench,
        spDays: state.spDays,
      })
    );
  } catch { /* ignore */ }
}
