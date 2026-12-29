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
import { prisma } from '../db/prisma.js';
import { createGeminiClient, FALLBACK_GEMINI_MODELS } from './geminiClient.js';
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
  const poolSize = Math.max(40, Math.min(160, Number(options?.poolSize || 120) || 120));
  const defaultThresh = windowMode === '20d' ? 0.50 : (windowMode === '60d' ? 0.44 : 0.46);
  const rawThresh = options?.threshold !== undefined ? Number(options.threshold) : defaultThresh;
  const threshold = Math.max(0.25, Math.min(0.85, Number.isFinite(rawThresh) ? rawThresh : defaultThresh));

  const cacheKey = `${windowMode}_${poolSize}_${threshold.toFixed(2)}`;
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

    // 1. Score & select top liquid momentum leaders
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
      score: number;
    }

    const candidates: LeaderMeta[] = [];
    const seen = new Set<string>();
    for (const raw of universe || []) {
      const sym = normSym(raw?.ticker || raw?.symbol);
      if (!sym || sym.includes('.') || seen.has(sym)) continue;
      if (isThemeRadarNonEquity(raw, sym)) continue;
      const close = Number(raw?.close ?? raw?.ltp ?? 0);
      const mcap = Number(raw?.mkt_cap_cr ?? raw?.market_cap_cr ?? 0);
      if (!Number.isFinite(close) || close <= 0 || mcap < 250) continue;

      seen.add(sym);
      const ret1m = raw?.['Perf.1M'] != null ? Number(raw['Perf.1M']) : null;
      const ret3m = raw?.['Perf.3M'] != null ? Number(raw['Perf.3M']) : null;
      const rvol = Number(raw?.relative_volume_10d_calc ?? raw?.relative_volume ?? 1) || 1;
      const sma50 = Number(raw?.SMA50 ?? raw?.sma50 ?? 0);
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

      candidates.push({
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
      });
    }

    candidates.sort((a, b) => b.score - a.score);
    const pool = candidates.slice(0, poolSize);
    const poolSymbols = pool.map(c => c.symbol);
    const poolMetaMap = new Map(pool.map(c => [c.symbol, c]));

    // 2. Bounded indexed DailyBar query (only selected ~120 symbols × last ~120 calendar days)
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 120);
    const cutoffStr = cutoff.toISOString().split('T')[0];

    const bars = await prisma.dailyBar.findMany({
      where: {
        symbol: { in: poolSymbols },
        tradeDate: { gte: cutoffStr },
      },
      select: {
        symbol: true,
        tradeDate: true,
        close: true,
      },
      orderBy: [{ symbol: 'asc' }, { tradeDate: 'asc' }],
    });

    // Group closes by symbol
    const closeBySym = new Map<string, Array<{ date: string; close: number }>>();
    const allDateSet = new Set<string>();
    for (const b of bars) {
      if (!b.close || b.close <= 0) continue;
      const sym = normSym(b.symbol);
      const dt = String(b.tradeDate).slice(0, 10);
      allDateSet.add(dt);
      let arr = closeBySym.get(sym);
      if (!arr) { arr = []; closeBySym.set(sym, arr); }
      arr.push({ date: dt, close: b.close });
    }

    const sortedDates = Array.from(allDateSet).sort();
    const dates60 = sortedDates.slice(-61);
    const dates20 = sortedDates.slice(-21);

    // 3. Build daily return series per symbol (raw + cross-sectionally demeaned "excess" returns)
    const rawRetBySym = new Map<string, Map<string, number>>();
    const dayBucket = new Map<string, number[]>();

    for (const [sym, arr] of closeBySym.entries()) {
      if (arr.length < 22) continue;
      const retMap = new Map<string, number>();
      for (let i = 1; i < arr.length; i++) {
        const prev = arr[i - 1].close;
        const curr = arr[i].close;
        if (prev <= 0 || curr <= 0) continue;
        const r = (curr - prev) / prev;
        if (!Number.isFinite(r) || Math.abs(r) > 0.35) continue; // guard bad split ticks
        const d = arr[i].date;
        retMap.set(d, r);
        let b = dayBucket.get(d);
        if (!b) { b = []; dayBucket.set(d, b); }
        b.push(r);
      }
      if (retMap.size >= 18) rawRetBySym.set(sym, retMap);
    }

    // Daily median return across the momentum pool (removes broad Nifty beta)
    const dayMedianMap = new Map<string, number>();
    for (const [d, vals] of dayBucket.entries()) {
      if (vals.length >= 10) {
        dayMedianMap.set(d, median(vals) ?? 0);
      } else {
        dayMedianMap.set(d, 0);
      }
    }

    const excessRetBySym = new Map<string, Map<string, number>>();
    for (const [sym, rMap] of rawRetBySym.entries()) {
      const exMap = new Map<string, number>();
      for (const [d, r] of rMap.entries()) {
        exMap.set(d, r - (dayMedianMap.get(d) ?? 0));
      }
      excessRetBySym.set(sym, exMap);
    }

    const activeSyms = Array.from(rawRetBySym.keys()).filter(s => poolMetaMap.has(s));
    const n = activeSyms.length;

    // 4. Compute pairwise correlation matrices
    const raw20Mat: Array<Array<number | null>> = Array.from({ length: n }, () => new Array(n).fill(null));
    const raw60Mat: Array<Array<number | null>> = Array.from({ length: n }, () => new Array(n).fill(null));
    const exMat: Array<Array<number | null>> = Array.from({ length: n }, () => new Array(n).fill(null));
    const simMat: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));

    for (let i = 0; i < n; i++) {
      simMat[i][i] = 1;
      const sA = activeSyms[i];
      const rA = rawRetBySym.get(sA)!;
      const eA = excessRetBySym.get(sA)!;
      for (let j = i + 1; j < n; j++) {
        const sB = activeSyms[j];
        const rB = rawRetBySym.get(sB)!;
        const eB = excessRetBySym.get(sB)!;

        const c20 = computePairCorr(rA, rB, dates20, 14);
        const c60 = computePairCorr(rA, rB, dates60, 32);
        const exDates = windowMode === '20d' ? dates20 : dates60;
        const exMin = windowMode === '20d' ? 14 : 30;
        const cex = computePairCorr(eA, eB, exDates, exMin);

        raw20Mat[i][j] = raw20Mat[j][i] = c20;
        raw60Mat[i][j] = raw60Mat[j][i] = c60;
        exMat[i][j] = exMat[j][i] = cex;

        let rawRef: number | null = null;
        if (windowMode === '20d') rawRef = c20;
        else if (windowMode === '60d') rawRef = c60;
        else {
          if (c20 !== null && c60 !== null) rawRef = 0.5 * c20 + 0.5 * c60;
          else rawRef = c20 ?? c60;
        }

        // Blend raw correlation with market-neutral excess correlation so true co-movers stand out
        const blended = rawRef === null
          ? -1
          : (cex !== null ? 0.65 * rawRef + 0.35 * cex : rawRef);

        simMat[i][j] = simMat[j][i] = blended;
      }
    }

    // 5. Average-linkage agglomerative clustering (capped at MAX_CLUSTER_SIZE)
    const clustersIdx: number[][] = activeSyms.map((_, idx) => [idx]);

    const avgSimBetween = (a: number[], b: number[]): number => {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < a.length; i++) {
        for (let j = 0; j < b.length; j++) {
          const v = simMat[a[i]][b[j]];
          if (v <= -0.99) return -1;
          sum += v;
          cnt++;
        }
      }
      return cnt ? sum / cnt : -1;
    };

    while (clustersIdx.length > 1) {
      let bestI = -1;
      let bestJ = -1;
      let bestScore = threshold - 0.0001; // must meet threshold

      for (let i = 0; i < clustersIdx.length; i++) {
        if (clustersIdx[i].length >= MAX_CLUSTER_SIZE) continue;
        for (let j = i + 1; j < clustersIdx.length; j++) {
          if (clustersIdx[i].length + clustersIdx[j].length > MAX_CLUSTER_SIZE) continue;
          const sc = avgSimBetween(clustersIdx[i], clustersIdx[j]);
          if (sc > bestScore) {
            bestScore = sc;
            bestI = i;
            bestJ = j;
          }
        }
      }

      if (bestI < 0 || bestJ < 0) break;
      clustersIdx[bestI] = clustersIdx[bestI].concat(clustersIdx[bestJ]);
      clustersIdx.splice(bestJ, 1);
    }

    // 6. Format clusters with size >= 3 (or very tight pairs >= 0.66 if fewer than 4 clusters)
    const multiClusters = clustersIdx.filter(c => c.length >= 3);
    const chosenClusters = multiClusters.length >= 3
      ? multiClusters
      : clustersIdx.filter(c => c.length >= 3 || (c.length === 2 && avgSimBetween([c[0]], [c[1]]) >= Math.max(0.58, threshold + 0.08)));

    const groups: PriceClusterGroup[] = [];
    for (const idxList of chosenClusters) {
      let rawSum = 0, rawCnt = 0;
      let r20Sum = 0, r20Cnt = 0;
      let r60Sum = 0, r60Cnt = 0;
      let exSum = 0, exCnt = 0;
      const pairs: ClusterTopPair[] = [];

      for (let i = 0; i < idxList.length; i++) {
        for (let j = i + 1; j < idxList.length; j++) {
          const a = idxList[i];
          const b = idxList[j];
          const v = simMat[a][b];
          const c20 = raw20Mat[a][b];
          const c60 = raw60Mat[a][b];
          const ce = exMat[a][b];
          const rawDisplay = windowMode === '20d' ? c20 : (windowMode === '60d' ? c60 : (c20 !== null && c60 !== null ? (c20 + c60) / 2 : (c20 ?? c60)));
          if (rawDisplay !== null) { rawSum += rawDisplay; rawCnt++; }
          if (c20 !== null) { r20Sum += c20; r20Cnt++; }
          if (c60 !== null) { r60Sum += c60; r60Cnt++; }
          if (ce !== null) { exSum += ce; exCnt++; }

          const mA = poolMetaMap.get(activeSyms[a])!;
          const mB = poolMetaMap.get(activeSyms[b])!;
          pairs.push({
            a: mA.symbol,
            b: mB.symbol,
            corr: round2(rawDisplay ?? v) ?? 0,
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
          const v = windowMode === '20d' ? raw20Mat[idx][other] : (windowMode === '60d' ? raw60Mat[idx][other] : (raw20Mat[idx][other] != null && raw60Mat[idx][other] != null ? (raw20Mat[idx][other]! + raw60Mat[idx][other]!) / 2 : (raw20Mat[idx][other] ?? raw60Mat[idx][other])));
          if (v !== null) { mSum += v; mCnt++; }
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

      groups.push({
        id: `cluster-${groups.length + 1}`,
        signature,
        size: members.length,
        avgCorr: round2(rawCnt ? rawSum / rawCnt : 0) ?? 0,
        avgCorr20: round2(r20Cnt ? r20Sum / r20Cnt : null),
        avgCorr60: round2(r60Cnt ? r60Sum / r60Cnt : null),
        avgExcessCorr: round2(exCnt ? exSum / exCnt : 0) ?? 0,
        uniqueSectors: sectors.length,
        uniqueIndustries: industries.length,
        isCrossSector: sectors.length >= 2,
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

    // Prioritize cross-sector tight clusters with strong returns & active triggers
    groups.sort((a, b) =>
      ((b.isCrossSector ? 0.08 : 0) + b.avgCorr * 0.65 + (b.size * 0.015) + (b.triggerCount * 0.01)) -
      ((a.isCrossSector ? 0.08 : 0) + a.avgCorr * 0.65 + (a.size * 0.015) + (a.triggerCount * 0.01))
    );
    groups.forEach((g, idx) => { g.id = `cluster-${idx + 1}`; });

    const strongestCorr = groups.length ? Math.max(...groups.map(g => g.avgCorr)) : null;

    const result: PriceClusterResult = {
      kpis: {
        leaderPoolCount: pool.length,
        analyzedWithBars: activeSyms.length,
        clusterCount: groups.length,
        crossSectorClusters: groups.filter(g => g.isCrossSector).length,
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

async function callClusterModel(systemInstruction: string, prompt: string): Promise<{ rawText: string; modelUsed: string; provider: 'nim' | 'gemini' }> {
  const hasNim = Boolean(process.env.NVIDIA_NIM_API_KEY && process.env.NVIDIA_NIM_API_KEY !== 'dummy');
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'dummy');
  if (!hasNim && !hasGemini) {
    const err: any = new Error('No AI provider key configured. Add NVIDIA_NIM_API_KEY or GEMINI_API_KEY in Settings > Secrets.');
    err.statusCode = 503;
    throw err;
  }

  if (hasNim) {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({
      apiKey: process.env.NVIDIA_NIM_API_KEY!.trim(),
      baseURL: 'https://integrate.api.nvidia.com/v1',
      timeout: 45_000,
      maxRetries: 0,
    });
    const preferred = (process.env.NVIDIA_NIM_CONCALL_MODEL || '').trim();
    const allModels = [
      ...(preferred ? [preferred] : []),
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    ].filter((v, i, a) => a.indexOf(v) === i);
    const now = Date.now();
    const ready = allModels.filter(m => (nimCooldownUntil.get(m) || 0) <= now);
    const models = ready.length ? ready : allModels;

    for (const model of models) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`NIM (${model}) timeout`)), 35_000);
      try {
        const stream: any = await client.chat.completions.create({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          max_tokens: 1800,
          stream: true,
          response_format: { type: 'json_object' },
          ...(/nemotron/i.test(model) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        } as any, { signal: controller.signal });
        const parts: string[] = [];
        for await (const ch of stream) {
          const d = ch?.choices?.[0]?.delta?.content;
          if (typeof d === 'string' && d) parts.push(d);
        }
        const rawText = parts.join('').trim();
        if (rawText) {
          extractJsonObject(rawText);
          return { rawText, modelUsed: model, provider: 'nim' };
        }
      } catch (err: any) {
        const status = Number(err?.status || err?.statusCode || 0);
        if (status === 404 || status === 503 || /timeout|abort/i.test(String(err?.message || ''))) {
          nimCooldownUntil.set(model, Date.now() + 180_000);
        }
        console.info(`[Price Cluster AI] NIM ${model} unavailable (${status || 'err'}), trying next.`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  if (!hasGemini) {
    const err: any = new Error('AI provider temporarily unavailable. Please retry shortly.');
    err.statusCode = 503;
    throw err;
  }

  const ai = createGeminiClient();
  const now = Date.now();
  const ordered = FALLBACK_GEMINI_MODELS.filter(m => (geminiCooldownUntil.get(m) || 0) <= now);
  const models = ordered.length ? ordered : [...FALLBACK_GEMINI_MODELS];
  let lastErr: any = null;

  for (const modelUsed of models) {
    const thinkingLevel = modelUsed === 'gemini-helium' ? 'minimal' : 'low';
    try {
      const stream: any = await withTimeout(
        (ai as any).interactions.create({
          model: modelUsed,
          input: prompt,
          system_instruction: systemInstruction,
          store: false,
          stream: true,
          generation_config: { thinking_level: thinkingLevel },
          response_format: { type: 'text', mime_type: 'application/json' },
        }),
        40_000,
        `Gemini (${modelUsed}) timed out`
      );
      const parts: string[] = [];
      for await (const ev of stream) {
        if (ev?.event_type === 'step.delta' && ev?.delta?.type === 'text' && ev.delta.text) {
          parts.push(ev.delta.text);
        }
      }
      const rawText = parts.join('').trim();
      if (rawText) {
        extractJsonObject(rawText);
        return { rawText, modelUsed, provider: 'gemini' };
      }
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status || err?.statusCode || 0);
      if (status === 429 || /quota|rate limit|free tier/i.test(String(err?.message || ''))) {
        geminiCooldownUntil.set(modelUsed, Date.now() + 300_000);
      }
    }
  }

  const err: any = new Error(lastErr?.message || 'Price Cluster AI temporarily unavailable. Please retry.');
  err.statusCode = /429|quota/i.test(String(lastErr?.message || '')) ? 429 : 503;
  throw err;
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
    const parsed = extractJsonObject(res.rawText);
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
