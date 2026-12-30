/**
 * Product Profile Warmup Service
 *
 * Batched nightly & on-demand warmup job that populates **real web-grounded company profiles**
 * (products, segments, end-markets, upstream materials, customers, value-chain role, grounded
 * revenue mix hints, and clickable source citations) for active momentum & liquid NSE leaders
 * (EP, Bull Snort, Strong Start, MYB, top RS, and liquid ≥ ₹500 Cr market cap).
 *
 * Uses `enrichMissingProfiles()` (NVIDIA NIM grounded in Yahoo Finance, Google News & filings) so every warmed profile
 * is saved to `data/theme_radar_enriched_profiles.json` and PostgreSQL `PersistentJsonCache`.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  enrichMissingProfiles,
  getEnrichedProfilesMap,
  getEnrichedProfileCount,
} from './productFinderEnrichmentService.js';
import { getThemeProfileStats } from './themeProfileSearchService.js';
import { isThemeRadarNonEquity } from './themeRadarService.js';

export interface WarmupSourceBreakdown {
  ep: number;
  bs: number;
  strongStart: number;
  myb: number;
  momentum: number;
  liquid: number;
}

export interface WarmupStatus {
  running: boolean;
  cancelRequested: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  targetCount: number;
  totalCandidates: number;
  alreadyCached: number;
  processed: number;
  succeeded: number;
  skipped: number;
  failed: number;
  profiledTotal: number;
  staleCount?: number;
  legacyVersionCount?: number;
  lastSymbol: string | null;
  lastError: string | null;
  recentWarmed: string[];
  sourceBreakdown: WarmupSourceBreakdown;
}

interface CandidateItem {
  symbol: string;
  name?: string;
  sector?: string;
  industry?: string;
  close?: number;
  source: keyof WarmupSourceBreakdown;
  priority: number;
  score: number;
}

const DEFAULT_TARGET_COUNT = 800;
const MAX_TARGET_COUNT = 1000;
const STALE_PROFILE_MS = 30 * 24 * 60 * 60 * 1000; // Refresh profiles older than 30 days
const BATCH_SIZE = 4;
const BATCH_DELAY_MS = 900;
const MAX_CONSECUTIVE_FAILURES = 6;

let cancelFlag = false;
let activeJob: Promise<WarmupStatus> | null = null;

const state: WarmupStatus = {
  running: false,
  cancelRequested: false,
  startedAt: null,
  finishedAt: null,
  targetCount: DEFAULT_TARGET_COUNT,
  totalCandidates: 0,
  alreadyCached: 0,
  processed: 0,
  succeeded: 0,
  skipped: 0,
  failed: 0,
  profiledTotal: 0,
  staleCount: 0,
  legacyVersionCount: 0,
  lastSymbol: null,
  lastError: null,
  recentWarmed: [],
  sourceBreakdown: { ep: 0, bs: 0, strongStart: 0, myb: 0, momentum: 0, liquid: 0 },
};

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '')
    .replace(/[^A-Z0-9&-]/g, '');
}

function safeReadJson(relPath: string): any | null {
  try {
    const full = path.join(process.cwd(), relPath);
    if (!fs.existsSync(full)) return null;
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    return null;
  }
}

function parseDateMs(raw: any): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  const t = Date.parse(iso ? iso[1] : s);
  return Number.isFinite(t) ? t : null;
}

function getRichCachedProfileSymbols(ignoreStale = false): Set<string> {
  const set = new Set<string>();
  const now = Date.now();
  const enriched = getEnrichedProfilesMap();
  for (const [sym, p] of enriched.entries()) {
    if (!p?.products && !p?.segments && !p?.summary) continue;
    const cachedTs = parseDateMs(p.enrichedAt) || 0;
    if (!ignoreStale && cachedTs > 0 && now - cachedTs > STALE_PROFILE_MS) continue;
    set.add(normSym(sym));
  }
  return set;
}

function buildWarmupCandidates(
  universe: any[],
  targetCount: number
): { candidates: CandidateItem[]; breakdown: WarmupSourceBreakdown } {
  const now = Date.now();
  const bySymbol = new Map<string, CandidateItem>();
  const uniMap = new Map<string, any>();
  const nonEquitySyms = new Set<string>();

  for (const s of Array.isArray(universe) ? universe : []) {
    const sym = normSym(s?.clean_ticker || s?.ticker || s?.symbol);
    if (!sym) continue;
    if (isThemeRadarNonEquity(s, sym)) {
      nonEquitySyms.add(sym);
      continue;
    }
    uniMap.set(sym, s);
  }

  const upsert = (
    rawSym: any,
    source: keyof WarmupSourceBreakdown,
    priority: number,
    score: number,
    extra?: { name?: string; sector?: string; industry?: string }
  ) => {
    const sym = normSym(rawSym);
    if (!sym || sym.length < 2 || nonEquitySyms.has(sym)) return;
    const u = uniMap.get(sym);
    if (isThemeRadarNonEquity(u || { symbol: sym, name: extra?.name }, sym)) return;
    const existing = bySymbol.get(sym);
    if (existing && existing.priority <= priority && existing.score >= score) return;
    bySymbol.set(sym, {
      symbol: sym,
      name: String(extra?.name || u?.description || u?.name || sym),
      sector: String(extra?.sector || u?.sector || ''),
      industry: String(extra?.industry || u?.industry || ''),
      close: Number(u?.close) || undefined,
      source: existing && existing.priority < priority ? existing.source : source,
      priority: existing ? Math.min(existing.priority, priority) : priority,
      score: Math.max(existing?.score || 0, score),
    });
  };

  // 1. Episodic Pivot triggers (last 60 days)
  const epCutoff = now - 60 * 86400000;
  const epRaw = safeReadJson('data/ep_performance_cache_v2_4m.json');
  if (Array.isArray(epRaw)) {
    for (const row of epRaw) {
      const dMs = parseDateMs(row?.ep_date);
      if (dMs === null || dMs < epCutoff) continue;
      const sc = Number(row?.ep_score ?? 0);
      const normSc = sc > 0 && sc <= 1 ? sc * 100 : sc;
      upsert(row?.symbol, 'ep', 1, normSc + dMs / 1e12);
    }
  }

  // 2. Bull Snort triggers (last 45 days)
  const bsCutoff = now - 45 * 86400000;
  const bsRaw = safeReadJson('data/bull_snort_tracker.json');
  const bsList = Array.isArray(bsRaw?.picks)
    ? bsRaw.picks
    : (bsRaw?.picks && typeof bsRaw.picks === 'object' ? Object.values(bsRaw.picks) : []);
  for (const row of bsList as any[]) {
    const dMs = parseDateMs(row?.scan_date || row?.date);
    if (dMs === null || dMs < bsCutoff) continue;
    const rvol = Number(row?.rvol) || 1;
    upsert(row?.symbol, 'bs', 2, rvol * 10 + dMs / 1e12);
  }

  // 3. Strong Start active/recent picks (last 45 days)
  const ssCutoff = now - 45 * 86400000;
  const ssRaw = safeReadJson('data/strong_start_tracker.json');
  const ssList = Array.isArray(ssRaw?.picks)
    ? ssRaw.picks
    : (ssRaw?.picks && typeof ssRaw.picks === 'object' ? Object.values(ssRaw.picks) : []);
  for (const row of ssList as any[]) {
    const dMs = parseDateMs(row?.captureDate || row?.date);
    if (dMs === null || dMs < ssCutoff) continue;
    const rvol = Number(row?.day0Rvol || row?.latestRvol) || 1;
    upsert(row?.symbol, 'strongStart', 2, rvol * 8 + dMs / 1e12, {
      name: row?.companyName,
      sector: row?.sector,
    });
  }

  // 4. Multi-Year Breakout triggers (last 120 days)
  const mybCutoff = now - 120 * 86400000;
  const mybLists: any[] = [];
  const mybSeed = safeReadJson('src/utils/myb_seed.json');
  const mybExt = safeReadJson('src/utils/myb_extended_cache.json');
  if (Array.isArray(mybSeed)) mybLists.push(...mybSeed);
  if (Array.isArray(mybExt)) mybLists.push(...mybExt);
  else if (mybExt && typeof mybExt === 'object') {
    for (const v of Object.values(mybExt)) {
      if (v && typeof v === 'object' && (v as any).symbol) mybLists.push(v);
    }
  }
  for (const row of mybLists) {
    const dMs = parseDateMs(row?.breakoutDate || row?.breakout_date);
    if (dMs === null || dMs < mybCutoff) continue;
    const yrs = Number(row?.yearsBelowAth || row?.years || 1);
    upsert(row?.symbol, 'myb', 3, yrs * 10 + dMs / 1e12);
  }

  // 5. High-RS momentum leaders across active universe (Tier 4)
  const momentumPool = (Array.isArray(universe) ? universe : [])
    .filter((s: any) => {
      if (isThemeRadarNonEquity(s)) return false;
      const mcap = Number(s?.mkt_cap_cr || 0);
      const close = Number(s?.close || 0);
      return close >= 20 && (mcap === 0 || mcap >= 250);
    })
    .map((s: any) => {
      const rs = Number(s?.rs_rating ?? s?.rs_rank ?? 50);
      const p1m = Number(s?.perf_m ?? s?.['Perf.1M'] ?? 0);
      const p3m = Number(s?.perf_3m ?? s?.['Perf.3M'] ?? 0);
      const swing = Number(s?.swingscore ?? 0);
      return {
        s,
        rankScore: rs * 1.2 + Math.max(-20, Math.min(80, p1m)) * 0.8 + Math.max(-20, Math.min(100, p3m)) * 0.4 + swing * 4,
      };
    })
    .sort((a, b) => b.rankScore - a.rankScore)
    .slice(0, Math.max(Math.min(targetCount, 400), 250));

  for (const item of momentumPool) {
    upsert(item.s?.clean_ticker || item.s?.ticker, 'momentum', 4, item.rankScore);
  }

  // 6. Broad liquid NSE active universe (>= ₹500 Cr market cap, ranked by turnover / mcap) (Tier 5)
  const liquidPool = (Array.isArray(universe) ? universe : [])
    .filter((s: any) => {
      if (isThemeRadarNonEquity(s)) return false;
      const mcap = Number(s?.mkt_cap_cr || 0);
      const close = Number(s?.close || 0);
      return close >= 20 && mcap >= 500;
    })
    .map((s: any) => {
      const turnover = Number(s?.value_traded ?? s?.avg_turnover_cr ?? (Number(s?.volume || 0) * Number(s?.close || 0)));
      const mcap = Number(s?.mkt_cap_cr || 0);
      return {
        s,
        liqScore: (turnover > 0 ? Math.log10(turnover + 1) * 15 : 0) + Math.log10(mcap + 1) * 10,
      };
    })
    .sort((a, b) => b.liqScore - a.liqScore)
    .slice(0, Math.max(targetCount, 1000));

  for (const item of liquidPool) {
    upsert(item.s?.clean_ticker || item.s?.ticker, 'liquid', 5, item.liqScore);
  }

  const ordered = Array.from(bySymbol.values())
    .sort((a, b) => a.priority - b.priority || b.score - a.score)
    .slice(0, targetCount);

  const breakdown: WarmupSourceBreakdown = { ep: 0, bs: 0, strongStart: 0, myb: 0, momentum: 0, liquid: 0 };
  for (const c of ordered) breakdown[c.source]++;

  return { candidates: ordered, breakdown };
}

export async function refreshWarmupDbStats(): Promise<WarmupStatus> {
  try {
    const dbStats = await getThemeProfileStats();
    state.profiledTotal = dbStats.totalCount || getEnrichedProfileCount();
    state.staleCount = dbStats.staleCount;
    state.legacyVersionCount = dbStats.legacyVersionCount ?? 0;
  } catch {
    state.profiledTotal = getEnrichedProfileCount();
  }
  return getWarmupStatus();
}

export function getWarmupStatus(): WarmupStatus {
  const cachedCount = state.profiledTotal || getEnrichedProfileCount();
  return {
    ...state,
    profiledTotal: cachedCount,
    recentWarmed: [...state.recentWarmed],
    sourceBreakdown: { ...state.sourceBreakdown },
  };
}

export function stopProductProfileWarmup(): WarmupStatus {
  if (state.running) {
    cancelFlag = true;
    state.cancelRequested = true;
  }
  return getWarmupStatus();
}

export function startProductProfileWarmup(
  universe: any[],
  opts: {
    limit?: number;
    force?: boolean;
    onBatchFlushed?: () => void;
  } = {}
): { started: boolean; status: WarmupStatus } {
  if (state.running && activeJob) {
    return { started: false, status: getWarmupStatus() };
  }

  const limit = Math.max(5, Math.min(MAX_TARGET_COUNT, Math.round(Number(opts.limit) || DEFAULT_TARGET_COUNT)));
  const force = Boolean(opts.force);
  const { candidates, breakdown } = buildWarmupCandidates(universe, limit);
  const cachedSet = getRichCachedProfileSymbols(false);
  // Queue will prioritize DB stale profiles immediately inside async runner
  const queue = force ? candidates : candidates.filter(c => !cachedSet.has(c.symbol));

  cancelFlag = false;
  state.running = true;
  state.cancelRequested = false;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.targetCount = limit;
  state.totalCandidates = candidates.length;
  state.alreadyCached = cachedSet.size;
  state.processed = 0;
  state.succeeded = 0;
  state.skipped = candidates.length - queue.length;
  state.failed = 0;
  state.profiledTotal = cachedSet.size;
  state.lastSymbol = null;
  state.lastError = null;
  state.recentWarmed = [];
  state.sourceBreakdown = breakdown;

  if (queue.length === 0) {
    state.running = false;
    state.finishedAt = new Date().toISOString();
    return { started: false, status: getWarmupStatus() };
  }

  activeJob = (async () => {
    let consecutiveFailures = 0;
    let sinceLastNotify = 0;

    // Prioritize stale company_theme_profiles rows (pre-backfill or profile_version < 2) before new symbols
    let workQueue = queue;
    try {
      const dbStats = await getThemeProfileStats();
      state.profiledTotal = dbStats.totalCount || state.profiledTotal;
      state.staleCount = dbStats.staleCount;
      if (!force && dbStats.staleSymbols.length > 0) {
        const staleSet = new Set(dbStats.staleSymbols);
        const bySymCand = new Map(candidates.map(c => [c.symbol, c]));
        const stalePriority: CandidateItem[] = [];
        for (const sym of dbStats.staleSymbols) {
          const hit = bySymCand.get(sym);
          if (hit) stalePriority.push({ ...hit, priority: 0 });
        }
        const remaining = queue.filter(c => !staleSet.has(c.symbol));
        workQueue = [...stalePriority, ...remaining].slice(0, limit);
        state.totalCandidates = Math.max(state.totalCandidates, workQueue.length);
      }
    } catch { /* fallback to local queue */ }

    try {
      for (let i = 0; i < workQueue.length; i += BATCH_SIZE) {
        if (cancelFlag) break;

        const batch = workQueue.slice(i, i + BATCH_SIZE);
        state.lastSymbol = batch[0]?.symbol || state.lastSymbol;

        try {
          const batchRes = await enrichMissingProfiles(
            batch.map(item => ({
              symbol: item.symbol,
              name: item.name,
              industry: item.industry,
              sector: item.sector,
            })),
            { force }
          );

          for (const p of batchRes.enriched) {
            state.processed++;
            state.succeeded++;
            sinceLastNotify++;
            consecutiveFailures = 0;
            state.lastSymbol = p.symbol;
            state.recentWarmed.unshift(p.symbol);
            if (state.recentWarmed.length > 20) state.recentWarmed.pop();
          }
          for (const f of batchRes.failed) {
            state.processed++;
            state.failed++;
            consecutiveFailures++;
            state.lastError = f.error;
          }
          state.profiledTotal = batchRes.totalCached;
        } catch (err: any) {
          const msg = String(err?.message || err || 'Enrichment batch failed');
          state.processed += batch.length;
          state.failed += batch.length;
          consecutiveFailures += batch.length;
          state.lastError = msg;
          if (/429|quota|rate limit|not configured/i.test(msg)) {
            console.warn(`[ProfileWarmup] Stopping early: ${msg}`);
            break;
          }
        }

        if (sinceLastNotify >= 4 && opts.onBatchFlushed) {
          sinceLastNotify = 0;
          try { opts.onBatchFlushed(); } catch { /* ignore */ }
        }

        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          console.warn(`[ProfileWarmup] Stopping early after ${consecutiveFailures} consecutive failures (last: ${state.lastError}).`);
          break;
        }

        if (i + BATCH_SIZE < workQueue.length && !cancelFlag) {
          const waitMs = consecutiveFailures > 0 ? 2500 : BATCH_DELAY_MS;
          await new Promise(resolve => setTimeout(resolve, waitMs));
        }
      }
    } finally {
      state.profiledTotal = getEnrichedProfileCount();
      state.running = false;
      state.cancelRequested = false;
      state.finishedAt = new Date().toISOString();
      activeJob = null;
      if (opts.onBatchFlushed) {
        try { opts.onBatchFlushed(); } catch { /* ignore */ }
      }
      console.log(
        `[ProfileWarmup] Finished: +${state.succeeded} web-grounded profiles warmed, ${state.skipped} skipped, ${state.failed} failed (total=${state.profiledTotal}).`
      );
    }

    return getWarmupStatus();
  })();

  return { started: true, status: getWarmupStatus() };
}
