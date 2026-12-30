/**
 * Price-First Correlation Clustering Service ("Let the Tape Reveal the Theme")
 *
 * 1. Picks the top 80-150 momentum leaders across EP, MYB, Bull Snort, Strong Start,
 *    and high-RS universe stocks (liquid equities >= Rs 250 Cr market cap).
 * 2. Fetches bounded DailyBar closing prices via the indexed (symbol, tradeDate) key.
 * 3. Computes 20D & 60D Pearson return correlation matrices (blended with cross-sectionally
 *    demeaned returns so broad market beta does not merge unrelated stocks into one blob).
 * 4. Runs average-linkage agglomerative clustering (max 10 stocks per cluster) and flags
 *    cross-sector "hidden theme" clusters moving tightly together.
 * 5. On-demand AI decoding (7-day disk cache, Nemotron -> Gemini pipeline) explains the
 *    shared demand driver connecting each cluster and extracts searchable value-chain keywords.
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadThemeCorpusMatrix } from './themeCorpusLoader.js';
import {
  CLUSTER_DEFAULT_HIDDEN_COHERENCE,
  CLUSTER_DEFAULT_KNN_K,
  CLUSTER_DEFAULT_LOUVAIN_GAMMA,
  CLUSTER_DEFAULT_MIN_EDGE_CORR,
  CLUSTER_EWM_LAMBDA,
  computeEwmSpearmanCorrelation,
  computeLedoitWolfCorrelation,
  computeTwoFactorResiduals,
  detectLouvainClusters,
} from './themeScoringEngine.js';
import { callStructuredJson } from './aiStructuredClient.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';
import { isThemeRadarNonEquity } from './themeRadarService.js';

export type CorrelationWindowMode = 'blend' | '20d' | '60d';

export interface ClusterStockMember {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  close: number;
  ret1m: number | null;
  ret3m: number | null;
  rvol: number;
  marketCapCr: number;
  triggers: string[];
  role?: 'leader' | 'accumulator';
  avgCorrToCluster: number;
  productsSnippet: string;
  hasProfile: boolean;
}

export interface ClusterTopPair {
  a: string;
  b: string;
  corr: number;
  corr20: number | null;
  corr60: number | null;
  crossSector: boolean;
}

export interface PriceClusterAiResult {
  clusterSignature: string;
  theme_label: string;
  shared_driver: string;
  linkage_explanation: string;
  cross_sector_insight: string;
  value_chain_keywords: string[];
  confidence: 'High' | 'Medium' | 'Low';
  model_used: string;
  provider: 'nim' | 'gemini';
  generated_at: string;
}

export interface PriceClusterGroup {
  id: string;
  signature: string;
  size: number;
  avgCorr: number;
  avgCorr20: number | null;
  avgCorr60: number | null;
  avgExcessCorr: number;
  uniqueSectors: number;
  uniqueIndustries: number;
  isCrossSector: boolean;
  isVerifiedHiddenTheme?: boolean;
  coherenceScore?: number;
  meanInterCorr?: number;
  leaderCount?: number;
  accumulatorCount?: number;
  sectors: string[];
  industries: string[];
  medianRet1m: number | null;
  medianRet3m: number | null;
  triggerCount: number;
  profiledCount: number;
  members: ClusterStockMember[];
  topPairs: ClusterTopPair[];
  aiCluster: PriceClusterAiResult | null;
}

export interface PriceClusterResult {
  kpis: {
    leaderPoolCount: number;
    analyzedWithBars: number;
    clusterCount: number;
    crossSectorClusters: number;
    verifiedHiddenThemes?: number;
    leaderCount?: number;
    accumulatorCount?: number;
    edgeCount?: number;
    shrinkageIntensity?: number;
    strongestCorr: number | null;
    tradingDatesLoaded: number;
  };
  windowMode: CorrelationWindowMode;
  threshold: number;
  poolSize: number;
  clusters: PriceClusterGroup[];
  computedAt: string;
  cacheHit: boolean;
}

interface LocalRichProfile {
  theme: string;
  products: string;
  segments: string;
  summary: string;
  concallTheme: string;
  concallDrivers: string;
  epTitle: string;
  epSummary: string;
  hasRich: boolean;
}

const RESULT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 min
const AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_CLUSTER_SIZE = 10;

const resultCache = new Map<string, { ts: number; data: PriceClusterResult }>();
const computeInFlight = new Map<string, Promise<PriceClusterResult>>();
const aiInFlight = new Map<string, Promise<PriceClusterAiResult>>();

export function invalidatePriceClusterCache(): void {
  resultCache.clear();
}
const nimCooldownUntil = new Map<string, number>();
const geminiCooldownUntil = new Map<string, number>();

let aiCacheLoaded = false;
let aiFlushTimer: NodeJS.Timeout | null = null;
const aiCacheMap = new Map<string, { ts: number; data: PriceClusterAiResult }>();

function getAiCachePath(): string {
  return path.join(process.cwd(), 'data', 'price_cluster_ai_cache.json');
}

function ensureAiCacheLoaded(): void {
  if (aiCacheLoaded) return;
  aiCacheLoaded = true;
  try {
    const file = getAiCachePath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    const now = Date.now();
    for (const [k, v] of Object.entries(raw as Record<string, { ts: number; data: PriceClusterAiResult }>)) {
      if (v && v.data && v.ts && now - v.ts < AI_CACHE_TTL_MS) {
        aiCacheMap.set(k, { ts: v.ts, data: v.data });
      }
    }
  } catch {
    // ignore corrupt cache
  }
}

function scheduleAiFlush(): void {
  if (aiFlushTimer) return;
  aiFlushTimer = setTimeout(() => {
    aiFlushTimer = null;
    try {
      const dir = path.join(process.cwd(), 'data');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const out: Record<string, { ts: number; data: PriceClusterAiResult }> = {};
      const entries = Array.from(aiCacheMap.entries()).sort((a, b) => b[1].ts - a[1].ts).slice(0, 200);
      for (const [k, v] of entries) out[k] = v;
      fs.writeFileSync(getAiCachePath(), JSON.stringify(out), 'utf8');
      schedulePgCachePersist('price_cluster_ai_cache', out);
    } catch {
      // ignore disk errors
    }
  }, 500);
}

export function reloadPriceClusterAiCacheFromDisk(): void {
  aiCacheLoaded = false;
  ensureAiCacheLoaded();
}

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '');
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

function parseDateMs(raw?: any): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  const t = Date.parse(iso ? iso[1] : s);
  return Number.isFinite(t) ? t : null;
}

function round1(n: number | null): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

function round2(n: number | null): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

function median(vals: number[]): number | null {
  if (!vals.length) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function loadRichProfiles(): Map<string, LocalRichProfile> {
  const map = new Map<string, LocalRichProfile>();
  const ensure = (sym: string): LocalRichProfile => {
    const clean = normSym(sym);
    let e = map.get(clean);
    if (!e) {
      e = {
        theme: '',
        products: '',
        segments: '',
        summary: '',
        concallTheme: '',
        concallDrivers: '',
        epTitle: '',
        epSummary: '',
        hasRich: false,
      };
      map.set(clean, e);
    }
    return e;
  };

  const dossiers = safeReadJson('data/chart_pro_dossier_cache.json');
  if (dossiers && typeof dossiers === 'object') {
    for (const [k, v] of Object.entries(dossiers as Record<string, any>)) {
      const d = v?.data;
      if (!d) continue;
      const e = ensure(k);
      e.theme = String(d.theme || d.activeTheme?.label || '').trim();
      e.products = String(d.companyProfile?.products || '').trim();
      e.segments = String(d.companyProfile?.segments || '').trim();
      e.summary = String(d.companyProfile?.summary || d.description || '').trim();
      if (e.products || e.segments || e.summary) e.hasRich = true;
    }
  }

  const concalls = safeReadJson('data/ai_concall_audit_cache.json');
  if (concalls && typeof concalls === 'object') {
    for (const [k, v] of Object.entries(concalls as Record<string, any>)) {
      const d = v?.data;
      if (!d) continue;
      const e = ensure(k);
      e.concallTheme = String(d.active_theme_label || '').trim();
      const drivers = Array.isArray(d.key_growth_triggers) ? d.key_growth_triggers.join('; ') : '';
      const latestDrivers = String(d.latest_call?.growth_drivers || '');
      e.concallDrivers = [drivers, latestDrivers].filter(Boolean).join('; ').trim();
      if (!e.products && d.company_profile?.products) e.products = String(d.company_profile.products).trim();
      if (e.concallTheme || e.concallDrivers) e.hasRich = true;
    }
  }

  const epBriefs = safeReadJson('data/ep_event_brief_cache.json');
  if (epBriefs && typeof epBriefs === 'object') {
    for (const v of Object.values(epBriefs as Record<string, any>)) {
      const d = v?.data;
      if (!d?.symbol) continue;
      const e = ensure(d.symbol);
      e.epTitle = String(d.event_title || '').trim();
      e.epSummary = String(d.event_summary || '').trim();
      if (e.epTitle || e.epSummary) e.hasRich = true;
    }
  }

  return map;
}

function loadLeaderTriggers(): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const add = (sym: any, tag: string) => {
    const clean = normSym(sym);
    if (!clean) return;
    let s = map.get(clean);
    if (!s) { s = new Set<string>(); map.set(clean, s); }
    s.add(tag);
  };

  const now = Date.now();
  const cut45 = now - 45 * 24 * 60 * 60 * 1000;
  const cut120 = now - 120 * 24 * 60 * 60 * 1000;

  // EP triggers
  const ep = safeReadJson('data/ep_performance_cache_v2_4m.json');
  if (Array.isArray(ep)) {
    for (const r of ep) {
      const ms = parseDateMs(r?.ep_date);
      if (ms !== null && ms >= cut45) add(r?.symbol, 'EP');
    }
  }

  // Bull Snort triggers
  const bs = safeReadJson('data/bull_snort_tracker.json');
  const bsList = Array.isArray(bs?.picks) ? bs.picks : (bs?.picks && typeof bs.picks === 'object' ? Object.values(bs.picks) : []);
  for (const r of bsList as any[]) {
    const ms = parseDateMs(r?.scan_date || r?.date);
    if (ms !== null && ms >= cut45) add(r?.symbol, 'BS');
  }

  // Strong Start triggers
  const ss = safeReadJson('data/strong_start_tracker.json');
  const ssList = Array.isArray(ss?.picks) ? ss.picks : (ss?.picks && typeof ss.picks === 'object' ? Object.values(ss.picks) : []);
  for (const r of ssList as any[]) {
    if (r?.symbol && (!r?.state || String(r.state).toUpperCase() !== 'CLOSED')) {
      add(r.symbol, 'SS');
    }
  }

  // MYB triggers
  const mybSeed = safeReadJson('src/utils/myb_seed.json');
  const mybExt = safeReadJson('src/utils/myb_extended_cache.json');
  const mybList: any[] = [];
  if (Array.isArray(mybSeed)) mybList.push(...mybSeed);
  if (Array.isArray(mybExt)) mybList.push(...mybExt);
  else if (mybExt && typeof mybExt === 'object') {
    for (const v of Object.values(mybExt)) {
      if (v && typeof v === 'object' && (v as any).symbol) mybList.push(v);
    }
  }
  for (const r of mybList) {
    const ms = parseDateMs(r?.breakoutDate || r?.breakout_date);
    if (ms === null || ms >= cut120) add(r?.symbol, 'MYB');
  }

  return map;
}

function pearsonCorrelation(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 12) return null;
  let sumX = 0, sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0, denX = 0, denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den < 1e-12) return null;
  const r = num / den;
  if (!Number.isFinite(r)) return null;
  return Math.max(-1, Math.min(1, r));
}

function computePairCorr(
  seriesA: Map<string, number>,
  seriesB: Map<string, number>,
  datesSlice: string[],
  minOverlap: number
): number | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < datesSlice.length; i++) {
    const d = datesSlice[i];
    const a = seriesA.get(d);
    const b = seriesB.get(d);
    if (a !== undefined && b !== undefined) {
      xs.push(a);
      ys.push(b);
    }
  }
  if (xs.length < minOverlap) return null;
  return pearsonCorrelation(xs, ys);
}

export async function getPriceCorrelationClusters(
  universe: any[],
  options?: {
    windowMode?: CorrelationWindowMode;
    poolSize?: number;
    threshold?: number;
    force?: boolean;
  }
): Promise<PriceClusterResult> {
  ensureAiCacheLoaded();
  const windowMode: CorrelationWindowMode =
    options?.windowMode === '20d' || options?.windowMode === '60d' ? options.windowMode : 'blend';
  const poolSize = Math.max(40, Math.min(500, Number(options?.poolSize || 450) || 450));
  const defaultThresh = CLUSTER_DEFAULT_MIN_EDGE_CORR;
  const rawThresh = options?.threshold !== undefined ? Number(options.threshold) : defaultThresh;
  const threshold = Math.max(0.18, Math.min(0.85, Number.isFinite(rawThresh) ? rawThresh : defaultThresh));

  const cacheKey = `p1_${windowMode}_${poolSize}_${threshold.toFixed(2)}`;
  if (!options?.force) {
    const cached = resultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < RESULT_CACHE_TTL_MS) {
      const clusters = cached.data.clusters.map(c => ({
        ...c,
        aiCluster: aiCacheMap.get(c.signature)?.data || null,
      }));
      return { ...cached.data, clusters, cacheHit: true };
    }
  }

  const inFlight = computeInFlight.get(cacheKey);
  if (inFlight && !options?.force) {
    return inFlight;
  }

  const task = (async (): Promise<PriceClusterResult> => {
    const triggersMap = loadLeaderTriggers();
    const profilesMap = loadRichProfiles();

    // 1. Load shared bounded NSE DailyBar matrix ONCE so liquidity/up-down vol filters run cleanly
    const corpus = await loadThemeCorpusMatrix({ force: false });
    const sortedDates = corpus.dates;
    const window60Start = Math.max(1, corpus.numDates - 60);
    const numTail = corpus.numDates - window60Start;

    // 2. Expanded 350-500 liquid NSE equity universe: Momentum Leaders OR Stage 1->2 Accumulators
    interface LeaderMeta {
      symbol: string;
      name: string;
      sector: string;
      industry: string;
      close: number;
      ret1m: number | null;
      ret3m: number | null;
      rvol: number;
      marketCapCr: number;
      triggers: string[];
      role: 'leader' | 'accumulator';
      score: number;
    }

    const leaderCandidates: LeaderMeta[] = [];
    const accumCandidates: LeaderMeta[] = [];
    const seen = new Set<string>();
    const rawUniBySym = new Map<string, any>();

    for (const raw of universe || []) {
      const sym = normSym(raw?.ticker || raw?.symbol);
      if (!sym || sym.includes('.') || seen.has(sym)) continue;
      if (isThemeRadarNonEquity(raw, sym)) continue;
      const close = Number(raw?.close ?? raw?.ltp ?? 0);
      const mcap = Number(raw?.mkt_cap_cr ?? raw?.market_cap_cr ?? 0);
      if (!Number.isFinite(close) || close <= 0 || mcap < 500) continue;
      const ser = corpus.bySymbol.get(sym);
      if (!ser || ser.rawBarCount < 35 || (ser.adtv20dCr ?? 0) < 5) continue;

      seen.add(sym);
      rawUniBySym.set(sym, raw);
      const ret1m = raw?.['Perf.1M'] != null ? Number(raw['Perf.1M']) : null;
      const ret3m = raw?.['Perf.3M'] != null ? Number(raw['Perf.3M']) : null;
      const rvol = Number(raw?.relative_volume_10d_calc ?? raw?.relative_volume ?? 1) || 1;
      const sma50 = Number(raw?.SMA50 ?? raw?.sma50 ?? 0);
      const sma200 = Number(raw?.SMA200 ?? raw?.sma200 ?? raw?.dma_200 ?? 0);
      const trigSet = triggersMap.get(sym);
      const triggers = trigSet ? Array.from(trigSet) : [];

      let score = 0;
      if (trigSet?.has('EP')) score += 40;
      if (trigSet?.has('MYB')) score += 35;
      if (trigSet?.has('BS')) score += 30;
      if (trigSet?.has('SS')) score += 25;
      if (ret1m !== null && Number.isFinite(ret1m)) score += Math.max(-10, Math.min(45, ret1m * 1.4));
      if (ret3m !== null && Number.isFinite(ret3m)) score += Math.max(-10, Math.min(35, ret3m * 0.6));
      if (sma50 > 0 && close > sma50) score += 10;
      if (rvol >= 1.5) score += 8;

      const isQuietAccumulator =
        sma200 > 0 &&
        close > sma200 &&
        (ser.upDownVolRatio20d ?? 0) >= 1.25 &&
        (ser.range20dPct ?? 99) <= 15;

      const metaBase = {
        symbol: sym,
        name: String(raw?.name || raw?.description || sym).trim(),
        sector: String(raw?.sector || 'General').trim() || 'General',
        industry: String(raw?.industry || raw?.sector || 'Other').trim() || 'Other',
        close: Math.round(close * 100) / 100,
        ret1m: ret1m !== null && Number.isFinite(ret1m) ? round1(ret1m) : null,
        ret3m: ret3m !== null && Number.isFinite(ret3m) ? round1(ret3m) : null,
        rvol: round1(rvol) ?? 1,
        marketCapCr: Math.round(mcap * 10) / 10,
        triggers,
        score,
      };

      if (triggers.length > 0 || (ret1m !== null && ret1m >= 6) || (ret3m !== null && ret3m >= 15)) {
        leaderCandidates.push({ ...metaBase, role: 'leader' });
      } else if (isQuietAccumulator) {
        accumCandidates.push({
          ...metaBase,
          role: 'accumulator',
          score: (ser.upDownVolRatio20d ?? 1) * 20 + (15 - (ser.range20dPct ?? 15)) * 2,
        });
      }
    }

    leaderCandidates.sort((a, b) => b.score - a.score);
    accumCandidates.sort((a, b) => b.score - a.score);
    const maxLeaders = Math.round(poolSize * 0.65);
    const pickedLeaders = leaderCandidates.slice(0, maxLeaders);
    const remainingSlots = Math.max(0, poolSize - pickedLeaders.length);
    const pickedAccum = accumCandidates.slice(0, remainingSlots);
    const pool = [...pickedLeaders, ...pickedAccum];
    const poolMetaMap = new Map(pool.map(c => [c.symbol, c]));
    const activeSyms = pool.map(c => c.symbol);
    const N = activeSyms.length;

    // 3. Build 60D daily log-returns + 2-factor series: F1 (Market EW) & F2 (SMB: Small/Mid <10k Cr minus Large >=25k Cr)
    const factor1Market = new Float64Array(numTail).fill(0);
    const factor2Smb = new Float64Array(numTail).fill(0);
    const f1Buckets: number[][] = Array.from({ length: numTail }, () => []);
    const smallBuckets: number[][] = Array.from({ length: numTail }, () => []);
    const largeBuckets: number[][] = Array.from({ length: numTail }, () => []);

    for (const [sym, ser] of corpus.bySymbol.entries()) {
      if (ser.rawBarCount < 35 || (ser.adtv20dCr ?? 0) < 3) continue;
      const rawU = rawUniBySym.get(sym);
      const mcap = Number(rawU?.mkt_cap_cr ?? rawU?.market_cap_cr ?? 0);
      for (let k = 0; k < numTail; k++) {
        const dIdx = window60Start + k;
        const c0 = ser.close[dIdx - 1];
        const c1 = ser.close[dIdx];
        if (!(c0 > 0 && c1 > 0)) continue;
        const lr = Math.log(c1 / c0);
        if (!Number.isFinite(lr) || Math.abs(lr) > 0.35) continue;
        const clipped = Math.max(-0.08, Math.min(0.08, lr));
        f1Buckets[k].push(clipped);
        if (mcap > 0 && mcap < 10_000) smallBuckets[k].push(clipped);
        else if (mcap >= 25_000) largeBuckets[k].push(clipped);
      }
    }

    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    for (let k = 0; k < numTail; k++) {
      factor1Market[k] = avg(f1Buckets[k]);
      factor2Smb[k] = avg(smallBuckets[k]) - avg(largeBuckets[k]);
    }

    const logRetSeries: Float64Array[] = activeSyms.map(sym => {
      const ser = corpus.bySymbol.get(sym)!;
      const arr = new Float64Array(numTail).fill(Number.NaN);
      for (let k = 0; k < numTail; k++) {
        const dIdx = window60Start + k;
        const c0 = ser.close[dIdx - 1];
        const c1 = ser.close[dIdx];
        if (c0 > 0 && c1 > 0 && Number.isFinite(ser.dailyRet[dIdx])) {
          arr[k] = Math.log(c1 / c0);
        }
      }
      return arr;
    });

    const residuals = computeTwoFactorResiduals(logRetSeries, factor1Market, factor2Smb, 0.08, 20);

    // 4. Shrinkage-denoised blended correlation: 60% 60D Ledoit-Wolf + 40% 20D EWM Spearman (lambda=0.94)
    const lw60 = computeLedoitWolfCorrelation(residuals, 20);
    const spear20 = computeEwmSpearmanCorrelation(residuals, { window: 20, lambda: CLUSTER_EWM_LAMBDA, minOverlap: 12 });

    const blendedMat: Float64Array[] = Array.from({ length: N }, (_, i) => {
      const row = new Float64Array(N);
      for (let j = 0; j < N; j++) {
        if (i === j) row[j] = 1;
        else if (windowMode === '60d') row[j] = lw60.matrix[i][j];
        else if (windowMode === '20d') row[j] = spear20[i][j];
        else row[j] = 0.6 * lw60.matrix[i][j] + 0.4 * spear20[i][j];
      }
      return row;
    });

    // 5. Mutual top-8 kNN graph (r >= 0.28) + Louvain modularity optimization (gamma = 1.3)
    const louvain = detectLouvainClusters(blendedMat, {
      minEdgeCorr: threshold,
      knnK: CLUSTER_DEFAULT_KNN_K,
      gamma: CLUSTER_DEFAULT_LOUVAIN_GAMMA,
      minSize: 3,
      maxSize: MAX_CLUSTER_SIZE,
    });

    const groups: PriceClusterGroup[] = [];
    for (const comm of louvain.communities) {
      const idxList = comm.members;
      let r20Sum = 0, r20Cnt = 0;
      let r60Sum = 0, r60Cnt = 0;
      const pairs: ClusterTopPair[] = [];

      for (let i = 0; i < idxList.length; i++) {
        for (let j = i + 1; j < idxList.length; j++) {
          const a = idxList[i];
          const b = idxList[j];
          const cBlend = blendedMat[a][b];
          const c20 = spear20[a][b];
          const c60 = lw60.matrix[a][b];
          r20Sum += c20; r20Cnt++;
          r60Sum += c60; r60Cnt++;

          const mA = poolMetaMap.get(activeSyms[a])!;
          const mB = poolMetaMap.get(activeSyms[b])!;
          pairs.push({
            a: mA.symbol,
            b: mB.symbol,
            corr: round2(cBlend) ?? 0,
            corr20: round2(c20),
            corr60: round2(c60),
            crossSector: mA.sector !== mB.sector,
          });
        }
      }
      pairs.sort((x, y) => y.corr - x.corr);

      const members: ClusterStockMember[] = idxList.map(idx => {
        const sym = activeSyms[idx];
        const meta = poolMetaMap.get(sym)!;
        const prof = profilesMap.get(sym);
        let mSum = 0, mCnt = 0;
        for (const other of idxList) {
          if (other === idx) continue;
          mSum += blendedMat[idx][other];
          mCnt++;
        }
        const snippet = String(prof?.products || prof?.segments || prof?.summary || prof?.concallTheme || '').replace(/\s+/g, ' ').trim().slice(0, 140);
        return {
          symbol: sym,
          name: meta.name,
          sector: meta.sector,
          industry: meta.industry,
          close: meta.close,
          ret1m: meta.ret1m,
          ret3m: meta.ret3m,
          rvol: meta.rvol,
          marketCapCr: meta.marketCapCr,
          triggers: meta.triggers,
          role: meta.role,
          avgCorrToCluster: round2(mCnt ? mSum / mCnt : 0) ?? 0,
          productsSnippet: snippet,
          hasProfile: Boolean(prof?.hasRich),
        };
      }).sort((a, b) => b.avgCorrToCluster - a.avgCorrToCluster);

      const sortedSyms = members.map(m => m.symbol).sort();
      const signature = `${windowMode}_${sortedSyms.join('-')}`.slice(0, 120);
      const sectors = Array.from(new Set(members.map(m => m.sector)));
      const industries = Array.from(new Set(members.map(m => m.industry)));
      const r1mVals = members.map(m => m.ret1m).filter((v): v is number => v !== null);
      const r3mVals = members.map(m => m.ret3m).filter((v): v is number => v !== null);
      const leaderCnt = members.filter(m => m.role === 'leader').length;
      const accumCnt = members.filter(m => m.role === 'accumulator').length;
      const isVerifiedHiddenTheme =
        industries.length >= 2 && comm.coherenceScore >= CLUSTER_DEFAULT_HIDDEN_COHERENCE;

      groups.push({
        id: `cluster-${groups.length + 1}`,
        signature,
        size: members.length,
        avgCorr: comm.meanIntraCorr,
        avgCorr20: round2(r20Cnt ? r20Sum / r20Cnt : null),
        avgCorr60: round2(r60Cnt ? r60Sum / r60Cnt : null),
        avgExcessCorr: comm.meanIntraCorr,
        uniqueSectors: sectors.length,
        uniqueIndustries: industries.length,
        isCrossSector: sectors.length >= 2,
        isVerifiedHiddenTheme,
        coherenceScore: comm.coherenceScore,
        meanInterCorr: comm.meanInterCorr,
        leaderCount: leaderCnt,
        accumulatorCount: accumCnt,
        sectors,
        industries,
        medianRet1m: round1(median(r1mVals)),
        medianRet3m: round1(median(r3mVals)),
        triggerCount: members.filter(m => m.triggers.length > 0).length,
        profiledCount: members.filter(m => m.hasProfile).length,
        members,
        topPairs: pairs.slice(0, 4),
        aiCluster: aiCacheMap.get(signature)?.data || null,
      });
    }

    groups.sort((a, b) =>
      ((b.isVerifiedHiddenTheme ? 0.12 : 0) + (b.coherenceScore ?? 0) * 0.65 + b.avgCorr * 0.35 + b.size * 0.01) -
      ((a.isVerifiedHiddenTheme ? 0.12 : 0) + (a.coherenceScore ?? 0) * 0.65 + a.avgCorr * 0.35 + a.size * 0.01)
    );
    groups.forEach((g, idx) => { g.id = `cluster-${idx + 1}`; });

    const strongestCorr = groups.length ? Math.max(...groups.map(g => g.avgCorr)) : null;
    const verifiedHiddenThemes = groups.filter(g => g.isVerifiedHiddenTheme).length;
    console.log(
      `[PriceClusters P1.2] universe=${N} (leaders=${pickedLeaders.length}, accum=${pickedAccum.length}) | edges=${louvain.edgeCount} | lwShrink=${lw60.shrinkage} | clusters=${groups.length} | verifiedHidden=${verifiedHiddenThemes}`
    );

    const result: PriceClusterResult = {
      kpis: {
        leaderPoolCount: pool.length,
        analyzedWithBars: activeSyms.length,
        clusterCount: groups.length,
        crossSectorClusters: groups.filter(g => g.isCrossSector).length,
        verifiedHiddenThemes,
        leaderCount: pickedLeaders.length,
        accumulatorCount: pickedAccum.length,
        edgeCount: louvain.edgeCount,
        shrinkageIntensity: lw60.shrinkage,
        strongestCorr,
        tradingDatesLoaded: sortedDates.length,
      },
      windowMode,
      threshold: round2(threshold) ?? threshold,
      poolSize,
      clusters: groups,
      computedAt: new Date().toISOString(),
      cacheHit: false,
    };

    resultCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
  })();

  computeInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    computeInFlight.delete(cacheKey);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      val => { if (timer) clearTimeout(timer); resolve(val); },
      err => { if (timer) clearTimeout(timer); reject(err); }
    );
  });
}

function extractJsonObject(raw: string): any {
  const cleaned = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) return JSON.parse(cleaned.slice(first, last + 1));
    throw new Error('Malformed JSON response from AI model');
  }
}

const PRICE_CLUSTER_SCHEMA = {
  name: 'price_cluster_decode',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'theme_label',
      'shared_driver',
      'linkage_explanation',
      'cross_sector_insight',
      'value_chain_keywords',
      'confidence',
    ],
    properties: {
      theme_label: { type: 'string' },
      shared_driver: { type: 'string' },
      linkage_explanation: { type: 'string' },
      cross_sector_insight: { type: 'string' },
      value_chain_keywords: { type: 'array', items: { type: 'string' } },
      confidence: { type: 'string', enum: ['High', 'Medium', 'Low'] },
    },
  },
};

async function callClusterModel(
  systemInstruction: string,
  prompt: string
): Promise<{ parsed: any; rawText: string; modelUsed: string; provider: 'nim' | 'gemini' }> {
  const res = await callStructuredJson({
    systemInstruction,
    prompt,
    jsonSchema: PRICE_CLUSTER_SCHEMA,
    maxTokens: 1800,
    temperature: 0.15,
    timeoutMs: 60_000,
    idleTimeoutMs: 30_000,
    label: 'price-cluster',
  });
  return { parsed: res.parsed, rawText: res.rawText, modelUsed: res.modelUsed, provider: res.provider };
}

export async function decodePriceClusterTheme(params: {
  signature: string;
  avgCorr: number;
  avgCorr20: number | null;
  avgCorr60: number | null;
  isCrossSector: boolean;
  members: Array<{ symbol: string; name: string; sector: string; industry: string; ret1m: number | null; triggers: string[] }>;
  forceRefresh?: boolean;
}): Promise<PriceClusterAiResult> {
  ensureAiCacheLoaded();
  const sig = String(params.signature || '').trim().slice(0, 120);
  if (!sig) {
    const err: any = new Error('Cluster signature is required');
    err.statusCode = 400;
    throw err;
  }

  if (!params.forceRefresh) {
    const cached = aiCacheMap.get(sig);
    if (cached && Date.now() - cached.ts < AI_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  if (aiInFlight.has(sig) && !params.forceRefresh) {
    return aiInFlight.get(sig)!;
  }

  const task = (async (): Promise<PriceClusterAiResult> => {
    const profiles = loadRichProfiles();
    const lines = params.members.slice(0, 10).map(m => {
      const p = profiles.get(normSym(m.symbol));
      const detail = [
        p?.products ? `Products: ${p.products.slice(0, 160)}` : '',
        p?.concallTheme ? `Concall Theme: ${p.concallTheme}` : '',
        p?.concallDrivers ? `Drivers: ${p.concallDrivers.slice(0, 140)}` : '',
        p?.epTitle ? `Latest EP: ${p.epTitle}` : '',
      ].filter(Boolean).join(' | ');
      return `- ${m.symbol} (${m.name}) | ${m.sector} > ${m.industry} | 1M: ${m.ret1m != null ? `${m.ret1m >= 0 ? '+' : ''}${m.ret1m}%` : 'N/A'}${m.triggers.length ? ` [${m.triggers.join(',')}]` : ''}${detail ? ` | ${detail}` : ''}`;
    }).join('\n');

    const sys = 'You are an institutional Indian market strategist specializing in discovering hidden cross-sector themes from price correlation clusters. Be honest if a cluster appears to be coincidental broad-beta rather than a real fundamental theme. Output valid JSON only.';
    const prompt = `These NSE momentum leaders are moving tightly together on the tape:
- Avg Pairwise Correlation: ${params.avgCorr} (20D: ${params.avgCorr20 ?? 'N/A'}, 60D: ${params.avgCorr60 ?? 'N/A'})
- Cross-Sector Cluster: ${params.isCrossSector ? 'YES — spans multiple sectors' : 'NO — same sector'}

CLUSTER MEMBERS:
${lines}

Answer: What single shared demand, macro, policy, commodity, or supply-chain theme connects these companies?
Return ONLY valid JSON:
{
  "theme_label": "Crisp 3-6 word theme name (or 'Coincidental Beta / Mixed' if no real link)",
  "shared_driver": "1 sentence naming the exact economic/demand/factor link",
  "linkage_explanation": "2 concise sentences explaining how each company or industry in the cluster participates",
  "cross_sector_insight": "1 sentence flagging any surprising indirect/cross-sector tie (or macro factor like rates/liquidity/rupee)",
  "value_chain_keywords": ["5-8 concise 1-2 word product/input/end-market search terms to find lagging 2nd-order peers"],
  "confidence": "High | Medium | Low"
}`;

    const res = await callClusterModel(sys, prompt);
    const parsed = res.parsed;
    const confRaw = String(parsed.confidence || 'Medium').toLowerCase();
    const confidence: 'High' | 'Medium' | 'Low' = confRaw.includes('high') ? 'High' : confRaw.includes('low') ? 'Low' : 'Medium';

    const out: PriceClusterAiResult = {
      clusterSignature: sig,
      theme_label: String(parsed.theme_label || 'Correlated Momentum Cluster').trim().slice(0, 90),
      shared_driver: String(parsed.shared_driver || '').trim().slice(0, 320),
      linkage_explanation: String(parsed.linkage_explanation || '').trim().slice(0, 600),
      cross_sector_insight: String(parsed.cross_sector_insight || '').trim().slice(0, 320),
      value_chain_keywords: Array.isArray(parsed.value_chain_keywords)
        ? parsed.value_chain_keywords.map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => x.length >= 2).slice(0, 8)
        : [],
      confidence,
      model_used: res.modelUsed,
      provider: res.provider,
      generated_at: new Date().toISOString(),
    };

    aiCacheMap.set(sig, { ts: Date.now(), data: out });
    scheduleAiFlush();
    return out;
  })();

  aiInFlight.set(sig, task);
  try {
    return await task;
  } finally {
    aiInFlight.delete(sig);
  }
}
