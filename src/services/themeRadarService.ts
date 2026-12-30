/**
 * Theme Radar Service
 *
 * Uncovers emerging cross-industry market themes and 2nd-order beneficiaries:
 *   1. Sub-Theme / Micro-Industry Rotation Radar (pure math, zero AI cost)
 *      - Scores granular TradingView industries / Screener sub-themes on:
 *        Breadth (30%), Trigger Density (25% EP/MYB/Bull Snort), RS & Volume (20%),
 *        Narrative Velocity (15% from Phrase Spikes), and Laggards Available (10%).
 *   2. Product & 2nd-Order Beneficiary Search
 *      - Indexes local universe metadata + cached ChartPro dossiers + cached AI Concall Audits
 *        + cached EP Event Briefs to split matches into Surging Leaders vs Unextended Candidates.
 *   3. On-Demand AI Theme Naming & Supply-Chain Mapping (7-day disk cache)
 *      - Mirrors the exact ChartPro Nemotron-first -> Gemini-fallback streaming pipeline.
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';
import { callStructuredJson, type JsonSchemaSpec } from './aiStructuredClient.js';
import { fetchAndExtractConcallPdfs, ConcallPdfCandidate } from './concallPdfService.js';
import { getChartFundamentalDossier } from './chartProDossierService.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';
import { classifyWeinsteinStage, WeinsteinStageNum, WeinsteinSubStage } from './stageAnalysisService.js';
import type { RiskTier, SymbolSurveillanceProfile } from './nseSurveillanceService.js';
import {
  getEnrichedProfilesMap,
  reloadProductEnrichmentCachesFromDisk,
  type GroundedCitation,
  type RevenueMixHint,
} from './productFinderEnrichmentService.js';
import { isMybNonEquityInstrument } from '../utils/mybEngine.js';
import {
  loadThemeCorpusMatrix,
  getTightnessMapFromCorpus,
  computeLeaderResidualCorr60d,
  type ThemeCorpusMatrix,
} from './themeCorpusLoader.js';
import {
  hybridSearchThemeProfiles,
  type HybridSearchResponse,
} from './themeProfileSearchService.js';
import {
  empiricalBayesShrink,
  computeCrossSectionalHeatScores,
  classifyLifecycleRegime,
  evaluateSympathyCandidate,
  classifyEntryWindow,
  computePivotAndAtrStop,
  HEAT_WEIGHTS,
  type EntryWindow,
  type FundamentalsSource,
} from './themeScoringEngine.js';

export interface ThemeRadarTrigger {
  ep?: { date: string; type: string; score: number };
  myb?: { date: string; years: number; pctAboveAth: number };
  bs?: { date: string; rvol: number };
}

export interface ThemeRadarStockRow {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  subTheme: string;
  close: number;
  changePct: number;
  ret1w: number | null;
  ret1m: number | null;
  ret3m: number | null;
  ret6m: number | null;
  rvol: number;
  marketCapCr: number;
  above20: boolean;
  above50: boolean;
  above200: boolean;
  dist52hPct: number | null;
  triggers: ThemeRadarTrigger;
  triggerCount: number;
  isSurging: boolean;
  isUnextended: boolean;
  hasProfile: boolean;
  productsSnippet: string;
  matchScore?: number;
  matchedTerms?: string[];
  matchSource?: string;
  bestFilingSignal?: 'order_capex' | 'product' | 'news' | 'event' | 'routine' | 'other' | null;
  filingHitCount?: number;
  tightnessScore?: number | null;
  range10Pct?: number | null;
  range20Pct?: number | null;
  contractionRatio?: number | null;
  isTightBase?: boolean;
  // Weinstein Stage Analysis
  stage: WeinsteinStageNum;
  subStage: WeinsteinSubStage;
  isFreshStage2: boolean;
  stageBreakoutScore: number;
  pctVs20: number | null;
  pctVs50: number | null;
  // Sympathy / Catch-Up Queue
  isSympathyPick?: boolean;
  sympathyScore?: number;
  sympathyReason?: string;
  // NSE ASM / GSM / T2T Surveillance Risk Overlay
  riskTier: RiskTier;
  isRisky: boolean;
  riskTags: Array<{ code: string; label: string; tone: string }>;
  riskSummary: string;
  rsRank?: number;
  // Product Finder Enrichment Fields
  exposureType?: 'direct' | 'indirect' | 'incidental';
  revenueMixLabel?: string;
  revenueMixHints?: RevenueMixHint[];
  confidenceScore?: number;
  confidenceTier?: 'High' | 'Medium' | 'Low';
  freshnessLabel?: string;
  sourceList?: string[];
  entityChips?: { materials: string[]; customers: string[]; endMarkets: string[] };
  catalystSnippets?: Array<{
    date: string;
    signalType: 'order_capex' | 'product' | 'news' | 'event' | 'routine' | 'other';
    headline: string;
    url?: string;
    source: string;
  }>;
  profileStatus?: 'rich' | 'partial' | 'missing';
  citations?: GroundedCitation[];
  valueChainRole?: 'upstream' | 'midstream' | 'oem' | 'service' | 'unknown';
}

export interface ThemeStageDist {
  s1: number;
  s2: number;
  s3: number;
  s4: number;
  fresh12: number;
  s1Pct: number;
  s2Pct: number;
  s3Pct: number;
  s4Pct: number;
}

export interface ThemeSympathyCandidate {
  symbol: string;
  name: string;
  stage: WeinsteinStageNum;
  subStage: WeinsteinSubStage;
  isFreshStage2: boolean;
  ret1m: number | null;
  ret3m: number | null;
  rvol: number;
  pctVs50: number | null;
  pctVs20?: number | null;
  dist52hPct: number | null;
  lagGap1m: number | null;
  score: number;
  readinessScore?: number;
  reason: string;
  riskTier: RiskTier;
  riskTags: Array<{ code: string; label: string; tone: string }>;
  fundamentalsSource?: FundamentalsSource;
  fundamentalsUnverified?: boolean;
  surveillanceChecked?: boolean;
  pledgeExactChecked?: boolean;
  leaderResidualCorr60d?: number | null;
  vcpTightnessScore?: number;
  adtv20dCr?: number | null;
  range10dPct?: number | null;
  atr10OverAtr50?: number | null;
  avgVol5dOver50d?: number | null;
  pivotPrice?: number | null;
  atrStopPrice?: number | null;
  riskPct?: number | null;
}

export interface ThemeRiskCounts {
  restricted: number;
  caution: number;
  watch: number;
  asm: number;
  gsm: number;
  esm: number;
  t2t: number;
  tightBand: number;
  riskyPct: number;
}

export interface ThemeCrowdingRisk {
  level: 'none' | 'elevated' | 'high';
  score: number;
  flags: string[];
  exitCaution: boolean;
  trapWarning: boolean;
}

export type ThemeLifecycle = 'Emerging' | 'Accelerating' | 'Crowded' | 'Cooling';

export interface ThemeNarrativeInput {
  score: number;
  topPhrase: string;
  topPhraseId: string;
  verdict: string;
  mentions: number;
}

export interface ThemeHeatBreakdown {
  breadth: number;
  momentumVol?: number;
  triggers: number;
  catalyst?: number;
  rsVol: number;
  narrative: number;
  laggards: number;
  weights?: { breadth: number; momentumVol: number; catalyst: number; triggers: number };
}

export interface ThemeRadarGroup {
  id: string;
  name: string;
  parentSector: string;
  stockCount: number;
  heatScore: number;
  heatBreakdown: ThemeHeatBreakdown;
  lifecycle: ThemeLifecycle;
  breadth20Pct: number;
  breadth50Pct: number;
  breadth200Pct: number;
  medianRet1w: number | null;
  medianRet1m: number | null;
  medianRet3m: number | null;
  rsPctRank: number;
  highVolPct: number;
  avgRvol: number;
  epCount: number;
  mybCount: number;
  bsCount: number;
  triggeredStockCount: number;
  unextendedCount: number;
  rawUnextendedCount?: number;
  qualifiedLaggardCount?: number;
  qualifiedLaggards?: ThemeSympathyCandidate[];
  entryWindow?: EntryWindow;
  pctWithin6PctOf20Dma?: number;
  shrunkBreadth50Pct?: number;
  deltaBreadth20_10d?: number;
  excessRet20d?: number;
  medianRupeeVolRatio?: number;
  narrativeScore: number;
  narrativeStockCount: number;
  topNarrativePhrase: string | null;
  topNarrativePhraseId: string | null;
  topNarrativeVerdict: string | null;
  profiledCount: number;
  topLeaders: string[];
  stocks: ThemeRadarStockRow[];
  aiTheme: ThemeRadarAiNameResult | null;
  heatDelta7d?: number | null;
  heatDelta14d?: number | null;
  heat7dAgo?: number | null;
  heat14dAgo?: number | null;
  b50Delta7d?: number | null;
  b50Delta14d?: number | null;
  b50Min14d?: number | null;
  b50Min14dDate?: string | null;
  heatHistory?: Array<{ date: string; heat: number; b50: number }>;
  breadthThrust?: { kind: 'thrust' | 'surge'; fromDate: string; fromPct: number; toPct: number; jumpPp: number } | null;
  // Stage Distribution, Sympathy Queue, Crowding/Exit & Surveillance Overlay
  stageDist: ThemeStageDist;
  leaderRef: { symbol: string; ret1m: number | null; ret3m: number | null; pctVs50: number | null } | null;
  sympathyCount: number;
  sympathyQueue: ThemeSympathyCandidate[];
  avgExt20Pct: number | null;
  avgExt50Pct: number | null;
  distVolCount: number;
  riskCounts: ThemeRiskCounts;
  crowdingRisk: ThemeCrowdingRisk;
  // Multi-horizon return comparison, RS momentum, Live/Total ratio & Sector Benchmark
  medianRet1d: number | null;
  medianRet6m: number | null;
  rsDelta1w: number | null;
  dominantStage: WeinsteinStageNum;
  totalIndustryCount: number;
  cleanMemberCount: number;
  parentSectorRet1d: number | null;
  parentSectorRet1w: number | null;
  parentSectorRet1m: number | null;
  parentSectorRet3m: number | null;
  parentSectorRet6m: number | null;
}

export interface ThemeUniverseBenchmark {
  label: string;
  benchmarkRet20d?: number;
  nifty500Ret20d?: number | null;
  liveCount: number;
  totalCount: number;
  ret1d: number | null;
  ret1w: number | null;
  ret1m: number | null;
  ret3m: number | null;
  ret6m: number | null;
  breadth20Pct: number;
  breadth50Pct: number;
  stage2Themes: number;
  stage4Themes: number;
  totalThemes: number;
}

export interface ThemeRadarOverviewResult {
  kpis: {
    totalThemes: number;
    hotThemes: number;
    emergingThemes: number;
    triggeredLeaders: number;
    narrativeLinkedThemes: number;
    indexedProfilesCount: number;
    universeCount: number;
    breadthThrustCount?: number;
    heatSurgeCount?: number;
    snapshotDays?: number;
    sympathyThemesCount?: number;
    sympathyPicksCount?: number;
    crowdedAlertCount?: number;
    riskyThemeCount?: number;
    surveillanceReady?: boolean;
    freshEntryThemesCount?: number;
  };
  schema_version?: number;
  universeBench?: ThemeUniverseBenchmark;
  themes: ThemeRadarGroup[];
  leaderOptions: Array<{
    symbol: string;
    name: string;
    industry: string;
    ret1m: number | null;
    triggers: string[];
  }>;
  triggeredLeaders: ThemeRadarStockRow[];
  profiledStocks: Array<{
    symbol: string;
    name: string;
    industry: string;
    sector: string;
    ret1m: number | null;
    ret3m: number | null;
    rvol: number | null;
    sources: string[];
    snippet: string;
  }>;
  triggerWindowDays: number;
  capTier: string;
  minGroupSize: number;
  computedAt: string;
}

export interface ThemeRadarSearchResult {
  query: string;
  terms: string[];
  excludeTerms?: string[];
  smartFilter?: boolean;
  filteredOutCount?: number;
  appliedAutoExcludes?: string[];
  matchedCount: number;
  indexedProfilesCount: number;
  indexedWebProfilesCount?: number;
  indexedFilingsCompanies?: number;
  indexedFilingsRecords?: number;
  indexedNewsEventsCompanies?: number;
  indexedEventsRecords?: number;
  missingProfileCount?: number;
  extraTerms?: string[];
  leaders: ThemeRadarStockRow[];
  secondOrder: ThemeRadarStockRow[];
  hybridMode?: HybridSearchResponse['hybridMode'];
  embedModel?: string;
  searchDurationMs?: number;
}

export interface CustomThemeChip {
  id: string;
  label: string;
  query: string;
  excludeTerms: string[];
  sourceType: 'search' | 'cluster';
  ts: number;
}

export interface ThemeRadarAiNameResult {
  groupId: string;
  groupName: string;
  theme_label: string;
  thesis: string;
  catalyst_drivers: string[];
  value_chain_keywords: string[];
  indirect_plays_hint: string;
  model_used: string;
  provider: 'nim' | 'gemini';
  generated_at: string;
}

export interface ThemeRadarSupplyChainResult {
  symbol: string;
  leader_role: string;
  core_products: string[];
  upstream_inputs: string[];
  component_keywords: string[];
  end_markets: string[];
  indirect_thesis: string;
  source_note: string;
  pdfBacked?: boolean;
  pdfPagesRead?: number;
  pdfSources?: Array<{ label: string; kind: string; pagesRead: number }>;
  model_used: string;
  provider: 'nim' | 'gemini';
  generated_at: string;
  matches: ThemeRadarSearchResult;
}

interface LocalProfileEntry {
  symbol: string;
  theme: string;
  products: string;
  segments: string;
  markets: string;
  summary: string;
  concallTheme: string;
  concallStory: string;
  concallDrivers: string;
  epTitle: string;
  epSummary: string;
  epFacts: string;
  materials: string[];
  customers: string[];
  endMarkets: string[];
  valueChainRole: 'upstream' | 'midstream' | 'oem' | 'service' | 'unknown';
  exposureHint: 'direct' | 'indirect' | 'unknown';
  revenueMixHints: RevenueMixHint[];
  citations: GroundedCitation[];
  enrichedAt: string;
  hasWebEnriched: boolean;
  hasRichProfile: boolean;
}

interface AiCacheStore {
  themeNames: Record<string, { ts: number; data: ThemeRadarAiNameResult }>;
  supplyChains: Record<string, { ts: number; data: Omit<ThemeRadarSupplyChainResult, 'matches'> }>;
}

const AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const OVERVIEW_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const LOCAL_INDEX_TTL_MS = 3 * 60 * 1000; // 3 minutes

const overviewCache = new Map<string, { ts: number; data: ThemeRadarOverviewResult }>();
const aiInFlight = new Map<string, Promise<any>>();
const nimCooldownUntil = new Map<string, number>();
const geminiCooldownUntil = new Map<string, number>();

let aiCacheLoaded = false;
let aiFlushTimer: NodeJS.Timeout | null = null;
const aiStore: AiCacheStore = { themeNames: {}, supplyChains: {} };

let localProfilesCache: { ts: number; map: Map<string, LocalProfileEntry> } | null = null;
let localTriggersCache: { ts: number; ep: any[]; bs: any[]; myb: any[] } | null = null;

function getAiCachePath(): string {
  return path.join(process.cwd(), 'data', 'theme_radar_ai_cache.json');
}

function ensureAiCacheLoaded(): void {
  if (aiCacheLoaded) return;
  aiCacheLoaded = true;
  try {
    const file = getAiCachePath();
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const now = Date.now();
    if (raw?.themeNames && typeof raw.themeNames === 'object') {
      for (const [k, v] of Object.entries(raw.themeNames as Record<string, any>)) {
        if (v && v.data && v.ts && now - v.ts < AI_CACHE_TTL_MS) {
          aiStore.themeNames[k] = { ts: v.ts, data: v.data };
        }
      }
    }
    if (raw?.supplyChains && typeof raw.supplyChains === 'object') {
      for (const [k, v] of Object.entries(raw.supplyChains as Record<string, any>)) {
        if (v && v.data && v.ts && now - v.ts < AI_CACHE_TTL_MS) {
          aiStore.supplyChains[k] = { ts: v.ts, data: v.data };
        }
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
      fs.writeFileSync(getAiCachePath(), JSON.stringify(aiStore), 'utf8');
      schedulePgCachePersist('theme_radar_ai_cache', aiStore);
    } catch {
      // ignore disk errors
    }
  }, 500);
}

export function reloadThemeRadarCachesFromDisk(): void {
  aiCacheLoaded = false;
  ensureAiCacheLoaded();
  customThemesLoaded = false;
  ensureCustomThemesLoaded();
  reloadProductEnrichmentCachesFromDisk();
  localProfilesCache = null;
  overviewCache.clear();
}

const CUSTOM_THEMES_MAX = 100;
let customThemesLoaded = false;
let customThemesStore: Record<string, CustomThemeChip> = {};

function getCustomThemesPath(): string {
  return path.join(process.cwd(), 'data', 'theme_radar_custom_themes.json');
}

function ensureCustomThemesLoaded(): void {
  if (customThemesLoaded) return;
  customThemesLoaded = true;
  customThemesStore = {};
  try {
    const full = getCustomThemesPath();
    if (!fs.existsSync(full)) return;
    const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw as Record<string, any>)) {
      if (v && typeof v === 'object' && v.label && v.query) {
        customThemesStore[k] = {
          id: String(v.id || k),
          label: String(v.label).trim().slice(0, 48),
          query: String(v.query).trim().slice(0, 260),
          excludeTerms: Array.isArray(v.excludeTerms)
            ? v.excludeTerms.map((x: any) => String(x || '').trim().toLowerCase()).filter(Boolean).slice(0, 20)
            : [],
          sourceType: v.sourceType === 'cluster' ? 'cluster' : 'search',
          ts: Number(v.ts) || Date.now(),
        };
      }
    }
  } catch {
    // ignore corrupt cache
  }
}

function persistCustomThemesNow(): void {
  try {
    const dir = path.join(process.cwd(), 'data');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getCustomThemesPath(), JSON.stringify(customThemesStore), 'utf8');
    schedulePgCachePersist('theme_radar_custom_themes', customThemesStore, 250);
  } catch {
    // ignore disk errors
  }
}

export function getCustomThemes(): CustomThemeChip[] {
  ensureCustomThemesLoaded();
  return Object.values(customThemesStore).sort((a, b) => b.ts - a.ts);
}

export function saveCustomTheme(input: {
  label?: string;
  query?: string;
  excludeTerms?: string[] | string;
  sourceType?: 'search' | 'cluster';
}): CustomThemeChip {
  ensureCustomThemesLoaded();
  const query = String(input.query || '').trim().slice(0, 260);
  const label = String(input.label || query.split(/[,;/|]+/)[0] || '').trim().slice(0, 48);
  if (!query || query.length < 2) {
    throw new Error('Search query is required to save a theme');
  }
  if (!label) {
    throw new Error('Theme name is required');
  }
  const rawExcl = Array.isArray(input.excludeTerms)
    ? input.excludeTerms
    : String(input.excludeTerms || '').split(/[,;/|]+/);
  const excludeTerms = Array.from(
    new Set(
      rawExcl
        .map(x => String(x || '').trim().replace(/^-+/, '').toLowerCase())
        .filter(x => x.length >= 2)
    )
  ).slice(0, 20);

  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'theme';
  const id = `ct-${slug}`;
  const chip: CustomThemeChip = {
    id,
    label,
    query,
    excludeTerms,
    sourceType: input.sourceType === 'cluster' ? 'cluster' : 'search',
    ts: Date.now(),
  };

  customThemesStore[id] = chip;
  const entries = Object.entries(customThemesStore);
  if (entries.length > CUSTOM_THEMES_MAX) {
    entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    customThemesStore = Object.fromEntries(entries.slice(0, CUSTOM_THEMES_MAX));
  }
  persistCustomThemesNow();
  return chip;
}

export function deleteCustomTheme(id: string): boolean {
  ensureCustomThemesLoaded();
  const cleanId = String(id || '').trim();
  if (!cleanId || !customThemesStore[cleanId]) return false;
  delete customThemesStore[cleanId];
  persistCustomThemesNow();
  return true;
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

function slugGroupId(name: string): string {
  return String(name || 'other')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'other';
}

function getLocalProfiles(): Map<string, LocalProfileEntry> {
  if (localProfilesCache && Date.now() - localProfilesCache.ts < LOCAL_INDEX_TTL_MS) {
    return localProfilesCache.map;
  }
  const map = new Map<string, LocalProfileEntry>();
  const ensure = (sym: string): LocalProfileEntry => {
    const clean = normSym(sym);
    let e = map.get(clean);
    if (!e) {
      e = {
        symbol: clean,
        theme: '',
        products: '',
        segments: '',
        markets: '',
        summary: '',
        concallTheme: '',
        concallStory: '',
        concallDrivers: '',
        epTitle: '',
        epSummary: '',
        epFacts: '',
        materials: [],
        customers: [],
        endMarkets: [],
        valueChainRole: 'unknown',
        exposureHint: 'unknown',
        revenueMixHints: [],
        citations: [],
        enrichedAt: '',
        hasWebEnriched: false,
        hasRichProfile: false,
      };
      map.set(clean, e);
    }
    return e;
  };

  const isGenericFallback = (txt: string): boolean => {
    const clean = String(txt || '').trim();
    if (!clean) return true;
    return /\boperates in the .+ segment under .+ on NSE\.?$/i.test(clean);
  };

  // 1. ChartPro Screener dossiers
  const dossiers = safeReadJson('data/chart_pro_dossier_cache.json');
  if (dossiers && typeof dossiers === 'object') {
    for (const [k, v] of Object.entries(dossiers as Record<string, any>)) {
      const d = v?.data;
      if (!d) continue;
      const e = ensure(k);
      e.theme = String(d.theme || d.activeTheme?.label || '').trim();
      const rawProducts = String(d.companyProfile?.products || '').trim();
      const rawSegments = String(d.companyProfile?.segments || '').trim();
      const rawMarkets = String(d.companyProfile?.markets || '').trim();
      const rawSummary = String(d.companyProfile?.summary || d.description || '').trim();
      e.products = isGenericFallback(rawProducts) ? '' : rawProducts;
      e.segments = isGenericFallback(rawSegments) ? '' : rawSegments;
      e.markets = isGenericFallback(rawMarkets) ? '' : rawMarkets;
      e.summary = isGenericFallback(rawSummary) ? '' : rawSummary;
      if (e.products || e.segments || e.summary) e.hasRichProfile = true;
    }
  }

  // 2. AI Concall Audit cache
  const concalls = safeReadJson('data/ai_concall_audit_cache.json');
  if (concalls && typeof concalls === 'object') {
    for (const [k, v] of Object.entries(concalls as Record<string, any>)) {
      const d = v?.data;
      if (!d) continue;
      const e = ensure(k);
      e.concallTheme = String(d.active_theme_label || '').trim();
      e.concallStory = String(d.active_story_summary || '').trim();
      const drivers = Array.isArray(d.key_growth_triggers) ? d.key_growth_triggers.join(' ') : '';
      const latestDrivers = String(d.latest_call?.growth_drivers || '');
      const cap = String(d.latest_call?.capacity || '');
      const ob = String(d.latest_call?.order_book || '');
      e.concallDrivers = [drivers, latestDrivers, cap, ob].filter(Boolean).join(' ').trim();
      if (d.company_profile?.products && !e.products) e.products = String(d.company_profile.products).trim();
      if (d.company_profile?.segments && !e.segments) e.segments = String(d.company_profile.segments).trim();
      if (d.company_profile?.markets && !e.markets) e.markets = String(d.company_profile.markets).trim();
      if (e.concallTheme || e.concallDrivers || e.concallStory) e.hasRichProfile = true;
    }
  }

  // 3. EP Event Brief cache
  const epBriefs = safeReadJson('data/ep_event_brief_cache.json');
  if (epBriefs && typeof epBriefs === 'object') {
    for (const v of Object.values(epBriefs as Record<string, any>)) {
      const d = v?.data;
      if (!d?.symbol) continue;
      const e = ensure(d.symbol);
      e.epTitle = String(d.event_title || '').trim();
      e.epSummary = String(d.event_summary || '').trim();
      const factParts = [
        ...(Array.isArray(d.key_facts) ? d.key_facts : []),
        ...(Array.isArray(d.key_risks) ? d.key_risks : []),
        ...(Array.isArray(d.durability_drivers) ? d.durability_drivers : []),
        ...(Array.isArray(d.evidence_quotes) ? d.evidence_quotes : []),
      ]
        .map((x: any) => String(x || '').trim())
        .filter(Boolean);
      e.epFacts = factParts.join(' ').trim();
      if (e.epTitle || e.epSummary || e.epFacts) e.hasRichProfile = true;
    }
  }

  // 4. Web-grounded enriched profiles (persisted via PostgreSQL PersistentJsonCache, 30d TTL)
  const enrichedMap = getEnrichedProfilesMap();
  for (const [sym, ep] of enrichedMap.entries()) {
    const e = ensure(sym);
    if (ep.products && (!e.products || ep.products.length > e.products.length)) e.products = ep.products;
    if (ep.segments && (!e.segments || ep.segments.length > e.segments.length)) e.segments = ep.segments;
    if (ep.markets && !e.markets) e.markets = ep.markets;
    if (ep.summary && (!e.summary || ep.summary.length > e.summary.length)) e.summary = ep.summary;
    if (Array.isArray(ep.materials) && ep.materials.length) e.materials = ep.materials;
    if (Array.isArray(ep.customers) && ep.customers.length) e.customers = ep.customers;
    if (Array.isArray(ep.endMarkets) && ep.endMarkets.length) e.endMarkets = ep.endMarkets;
    if (ep.valueChainRole && ep.valueChainRole !== 'unknown') e.valueChainRole = ep.valueChainRole;
    if (ep.exposureHint && ep.exposureHint !== 'unknown') e.exposureHint = ep.exposureHint;
    if (Array.isArray(ep.revenueMixHints) && ep.revenueMixHints.length) e.revenueMixHints = ep.revenueMixHints;
    if (Array.isArray(ep.citations) && ep.citations.length) e.citations = ep.citations;
    if (ep.enrichedAt) e.enrichedAt = ep.enrichedAt;
    e.hasWebEnriched = true;
    e.hasRichProfile = true;
  }

  localProfilesCache = { ts: Date.now(), map };
  return map;
}

function getLocalTriggers(): { ep: any[]; bs: any[]; myb: any[] } {
  if (localTriggersCache && Date.now() - localTriggersCache.ts < LOCAL_INDEX_TTL_MS) {
    return localTriggersCache;
  }
  const epRaw = safeReadJson('data/ep_performance_cache_v2_4m.json');
  const ep = Array.isArray(epRaw) ? epRaw : [];

  const bsRaw = safeReadJson('data/bull_snort_tracker.json');
  const bs = Array.isArray(bsRaw?.picks)
    ? bsRaw.picks
    : (bsRaw?.picks && typeof bsRaw.picks === 'object' ? Object.values(bsRaw.picks) : []);

  const mybSeed = safeReadJson('src/utils/myb_seed.json');
  const mybExt = safeReadJson('src/utils/myb_extended_cache.json');
  const myb: any[] = [];
  if (Array.isArray(mybSeed)) myb.push(...mybSeed);
  if (Array.isArray(mybExt)) myb.push(...mybExt);
  else if (mybExt && typeof mybExt === 'object') {
    for (const v of Object.values(mybExt)) {
      if (v && typeof v === 'object' && (v as any).symbol) myb.push(v);
    }
  }

  localTriggersCache = { ts: Date.now(), ep, bs, myb };
  return localTriggersCache;
}

function parseDateMs(raw?: any): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  const t = Date.parse(iso ? iso[1] : s);
  return Number.isFinite(t) ? t : null;
}

function numOrNull(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function median(vals: number[]): number | null {
  if (!vals.length) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round1(n: number | null): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

function buildTriggerMap(windowDays: number): Map<string, ThemeRadarTrigger> {
  const { ep, bs, myb } = getLocalTriggers();
  const cutoffMs = Date.now() - Math.max(7, windowDays) * 24 * 60 * 60 * 1000;
  const map = new Map<string, ThemeRadarTrigger>();

  const ensure = (sym: string): ThemeRadarTrigger => {
    const clean = normSym(sym);
    let t = map.get(clean);
    if (!t) { t = {}; map.set(clean, t); }
    return t;
  };

  for (const row of ep) {
    const sym = normSym(row?.symbol);
    if (!sym) continue;
    const dMs = parseDateMs(row?.ep_date);
    if (dMs === null || dMs < cutoffMs) continue;
    const entry = ensure(sym);
    if (!entry.ep || String(row.ep_date) > entry.ep.date) {
      const rawScore = Number(row.ep_score ?? 0);
      entry.ep = {
        date: String(row.ep_date).slice(0, 10),
        type: String(row.ep_type || 'EP'),
        score: rawScore > 0 && rawScore <= 1 ? Math.round(rawScore * 100) : Math.round(rawScore),
      };
    }
  }

  for (const row of bs) {
    const sym = normSym(row?.symbol);
    if (!sym) continue;
    const dt = row?.scan_date || row?.date;
    const dMs = parseDateMs(dt);
    if (dMs === null || dMs < cutoffMs) continue;
    const entry = ensure(sym);
    if (!entry.bs || String(dt) > entry.bs.date) {
      entry.bs = {
        date: String(dt).slice(0, 10),
        rvol: round1(numOrNull(row?.rvol) ?? 0) ?? 0,
      };
    }
  }

  // MYB breakouts remain actionable longer than daily EPs; allow wider window (max(windowDays, 90))
  const mybCutoffMs = Date.now() - Math.max(windowDays, 90) * 24 * 60 * 60 * 1000;
  for (const row of myb) {
    const sym = normSym(row?.symbol);
    if (!sym) continue;
    const dt = row?.breakoutDate || row?.breakout_date;
    const dMs = parseDateMs(dt);
    if (dMs !== null && dMs < mybCutoffMs) continue;
    const entry = ensure(sym);
    entry.myb = {
      date: dt ? String(dt).slice(0, 10) : '',
      years: Number(row?.yearsBelowAth || row?.years_below_ath || 0),
      pctAboveAth: round1(numOrNull(row?.pctAboveAth ?? row?.pct_above_ath) ?? 0) ?? 0,
    };
  }

  return map;
}

const THEME_RADAR_NON_EQUITY_SYMBOLS = new Set([
  'ANANTAM', 'ANZEN', 'CUBEINVIT', 'NDRINVIT', 'NHIT', 'RIIT', 'VERTIS',
  'PGINVIT', 'IRBINVIT', 'INDIGRID', 'INDUSINVIT', 'SEITINVIT', 'INTERISE',
  'SHREMINVIT', 'CAPINVIT', 'EMBASSY', 'MINDSPACE', 'BIRET', 'NXST',
]);

const THEME_RADAR_NON_EQUITY_SUBTYPE_RE = /^(etf|etn|mutual|closed-?end|reit|trust|fund|bond|index)/i;
const THEME_RADAR_NON_EQUITY_SYMBOL_RE = /(INVIT|REIT|BEES|IETF|GETF|SETF|DETF|NETF|BETF|METF|AETF|KETF|ETF)$/i;
const THEME_RADAR_NON_EQUITY_NAME_RE = /\b(etf|etn|bees|exchange\s+traded|index\s+fund|mutual\s+fund|liquid\s+fund|overnight\s+fund|gilt\s+fund|debt\s+fund|sovereign\s+gold|gold\s+fund|silver\s+fund|fund\s+of\s+funds|reit|invit|infra(?:structure)?\s+(?:investment\s+)?trust|highways?\s+trust|energy\s+yield\s+plus\s+trust|real\s+estate\s+investment\s+trust|trust\s+units)\b/i;

/**
 * Returns true if an instrument is an ETF, mutual/closed-end/liquid fund, REIT,
 * InvIT, bond, or trust unit so Theme Radar strictly shows equity stocks.
 * Intentionally does NOT reject solely on industry ("Investment Trusts/Mutual Funds")
 * because real NSE equities (e.g. GROWW, BEACON, SUMMITSEC) share that TradingView label.
 */
export function isThemeRadarNonEquity(raw: any, symbolOverride?: string): boolean {
  const symbol = normSym(symbolOverride || raw?.clean_ticker || raw?.ticker || raw?.symbol);
  if (!symbol) return true;

  // Layer 1: Authoritative TradingView type & subtype when present
  const rawType = typeof raw?.type === 'string' ? raw.type.trim().toLowerCase() : '';
  if (rawType && rawType !== 'stock') return true;

  const rawSubtype = typeof raw?.subtype === 'string' ? raw.subtype.trim().toLowerCase() : '';
  if (rawSubtype && THEME_RADAR_NON_EQUITY_SUBTYPE_RE.test(rawSubtype)) return true;

  // Layer 2: Known InvIT/REIT/trust-unit tickers & unambiguous ETF/InvIT/REIT suffixes
  if (THEME_RADAR_NON_EQUITY_SYMBOLS.has(symbol)) return true;
  if (THEME_RADAR_NON_EQUITY_SYMBOL_RE.test(symbol)) return true;

  // Layer 3: Name/description patterns (catches InvITs/trusts mislabeled stock/common)
  const fullName = `${raw?.description || ''} ${raw?.name || ''}`.trim();
  if (fullName && THEME_RADAR_NON_EQUITY_NAME_RE.test(fullName)) return true;

  // Layer 4: Shared MYB symbol/name fallback (omit `industry` to keep GROWW/BEACON/SUMMITSEC)
  if (
    isMybNonEquityInstrument(symbol, {
      type: raw?.type,
      subtype: raw?.subtype,
      name: raw?.name,
      description: raw?.description,
    })
  ) {
    return true;
  }

  return false;
}

function buildStockRow(
  raw: any,
  profiles: Map<string, LocalProfileEntry>,
  triggersMap: Map<string, ThemeRadarTrigger>,
  surveillanceMap?: Record<string, SymbolSurveillanceProfile>
): ThemeRadarStockRow | null {
  const symbol = normSym(raw?.ticker || raw?.symbol);
  if (!symbol || symbol.includes('.')) return null;
  if (isThemeRadarNonEquity(raw, symbol)) return null;
  const close = numOrNull(raw?.close ?? raw?.ltp) ?? 0;
  if (close <= 0) return null;

  const sma21 = numOrNull(raw?.SMA21 ?? raw?.sma21 ?? raw?.EMA20 ?? raw?.ema20) ?? 0;
  const sma50 = numOrNull(raw?.SMA50 ?? raw?.sma50) ?? 0;
  const sma200 = numOrNull(raw?.SMA200 ?? raw?.sma200 ?? raw?.dma_200) ?? 0;
  const ema200 = numOrNull(raw?.EMA200 ?? raw?.ema200) ?? 0;
  const high52 = numOrNull(raw?.price_52_week_high ?? raw?.high_52w) ?? 0;
  const low52 = numOrNull(raw?.price_52_week_low ?? raw?.low_52w) ?? 0;

  const changePct = round1(numOrNull(raw?.change ?? raw?.change_pct) ?? 0) ?? 0;
  const ret1w = round1(numOrNull(raw?.['Perf.W'] ?? raw?.['Perf.1W'] ?? raw?.ret_1w));
  const ret1m = round1(numOrNull(raw?.['Perf.1M'] ?? raw?.ret_1m));
  const ret3m = round1(numOrNull(raw?.['Perf.3M'] ?? raw?.ret_3m));
  const ret6m = round1(numOrNull(raw?.['Perf.6M'] ?? raw?.ret_6m));
  const ret1y = round1(numOrNull(raw?.['Perf.Y'] ?? raw?.perf_y));
  const rvol = round1(numOrNull(raw?.relative_volume_10d_calc ?? raw?.relative_volume) ?? 1) ?? 1;
  const marketCapCr = Math.round((numOrNull(raw?.mkt_cap_cr ?? raw?.market_cap_cr) ?? 0) * 10) / 10;

  const above20 = sma21 > 0 && close > sma21;
  const above50 = sma50 > 0 && close > sma50;
  const above200 = sma200 > 0 && close > sma200;
  const pctVs20 = sma21 > 0 ? round1(((close - sma21) / sma21) * 100) : null;
  const pctVs50 = sma50 > 0 ? round1(((close - sma50) / sma50) * 100) : null;
  const dist52hPct = high52 > 0 ? round1(((close - high52) / high52) * 100) : null;

  const prof = profiles.get(symbol);
  const triggers = triggersMap.get(symbol) || {};
  const triggerCount = (triggers.ep ? 1 : 0) + (triggers.myb ? 1 : 0) + (triggers.bs ? 1 : 0);

  const stageRes = classifyWeinsteinStage({
    close,
    sma50: sma50 > 0 ? sma50 : null,
    sma200: sma200 > 0 ? sma200 : null,
    ema200: ema200 > 0 ? ema200 : null,
    hi52: high52 > 0 ? high52 : null,
    lo52: low52 > 0 ? low52 : null,
    d1: changePct,
    w1: ret1w,
    m1: ret1m,
    m3: ret3m,
    m6: ret6m,
    y1: ret1y,
    rvol,
    mcs: numOrNull(raw?.mcs_score),
    isBullSnort: Boolean(triggers.bs),
    isMyb: Boolean(triggers.myb),
    isEp: Boolean(triggers.ep),
  });

  const surv = surveillanceMap?.[symbol] || null;
  const riskTier: RiskTier = surv?.riskTier || 'clean';
  const isRisky = Boolean(surv?.isRisky);
  const riskTags = surv?.tags
    ? surv.tags
        .filter(t => t.code !== 'MTF')
        .slice()
        .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
        .slice(0, 3)
        .map(t => ({ code: t.code, label: t.label, tone: t.tone }))
    : [];
  const riskSummary = surv?.summary || '';

  const isSurging = triggerCount > 0 || (ret1m !== null && ret1m >= 12) || (rvol >= 2.0 && ret1w !== null && ret1w >= 5);
  const isUnextended = (ret1m === null || (ret1m >= -10 && ret1m <= 12)) && (sma50 <= 0 || close >= sma50 * 0.94);

  const industry = String(raw?.industry || '').trim() || prof?.theme || String(raw?.sector || '').trim() || 'Other';
  const sector = String(raw?.sector || '').trim() || 'General';
  const subTheme = prof?.concallTheme || prof?.theme || industry;

  const snippetRaw = prof?.products || prof?.segments || prof?.summary || prof?.concallStory || '';
  const productsSnippet = snippetRaw.replace(/\s+/g, ' ').trim().slice(0, 140);

  return {
    symbol,
    name: String(raw?.name || raw?.description || symbol).trim(),
    sector,
    industry,
    subTheme,
    close: Math.round(close * 100) / 100,
    changePct,
    ret1w,
    ret1m,
    ret3m,
    ret6m,
    rvol,
    marketCapCr,
    above20,
    above50,
    above200,
    dist52hPct,
    triggers,
    triggerCount,
    isSurging,
    isUnextended,
    hasProfile: Boolean(prof?.hasRichProfile),
    productsSnippet,
    stage: stageRes.stage,
    subStage: stageRes.subStage,
    isFreshStage2: stageRes.isFreshBreakout,
    stageBreakoutScore: stageRes.breakoutScore,
    pctVs20,
    pctVs50,
    riskTier,
    isRisky,
    riskTags,
    riskSummary,
  };
}

function matchesCapTier(mcapCr: number, capTier: string): boolean {
  if (capTier === 'large') return mcapCr >= 20_000;
  if (capTier === 'mid') return mcapCr >= 5_000 && mcapCr < 20_000;
  if (capTier === 'small') return mcapCr > 0 && mcapCr < 5_000;
  return true;
}

export function invalidateThemeRadarOverviewCache(): void {
  overviewCache.clear();
}

export function getThemeRadarOverview(
  universe: any[],
  options?: {
    capTier?: string;
    minGroupSize?: number;
    windowDays?: number;
    force?: boolean;
    narrativeMap?: Map<string, ThemeNarrativeInput>;
    surveillanceMap?: Record<string, SymbolSurveillanceProfile>;
    corpus?: ThemeCorpusMatrix;
  }
): ThemeRadarOverviewResult {
  ensureAiCacheLoaded();
  const capTier = ['large', 'mid', 'small'].includes(String(options?.capTier || '').toLowerCase())
    ? String(options?.capTier).toLowerCase()
    : 'all';
  const minGroupSize = Math.max(2, Math.min(15, Number(options?.minGroupSize || 3) || 3));
  const windowDays = Math.max(7, Math.min(120, Number(options?.windowDays || 30) || 30));
  const hasNarrative = Boolean(options?.narrativeMap && options.narrativeMap.size > 0);
  const survMap = options?.surveillanceMap;
  const hasSurv = Boolean(survMap && Object.keys(survMap).length > 100);
  const corpus = options?.corpus;
  const hasCorpus = Boolean(corpus && corpus.numDates > 0);

  const cacheKey = `${capTier}_${minGroupSize}_${windowDays}_${hasNarrative ? 'n1' : 'n0'}_${hasSurv ? 's1' : 's0'}_${hasCorpus ? 'c1' : 'c0'}`;
  if (!options?.force) {
    const cached = overviewCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < OVERVIEW_CACHE_TTL_MS) {
      // Always hydrate latest cached AI theme names dynamically
      const themes = cached.data.themes.map(t => ({
        ...t,
        aiTheme: aiStore.themeNames[t.id]?.data || null,
      }));
      return { ...cached.data, themes };
    }
  }

  const profiles = getLocalProfiles();
  const triggersMap = buildTriggerMap(windowDays);

  const stockRows: ThemeRadarStockRow[] = [];
  const rawUniverseBySym = new Map<string, any>();
  const totalIndustryCounts = new Map<string, number>();
  const sectorRetMap = new Map<string, { d1: number[]; w1: number[]; m1: number[]; m3: number[]; m6: number[] }>();
  const seenSyms = new Set<string>();
  const seenAllSyms = new Set<string>();
  for (const raw of universe || []) {
    const row = buildStockRow(raw, profiles, triggersMap, survMap);
    if (!row || seenAllSyms.has(row.symbol)) continue;
    seenAllSyms.add(row.symbol);
    rawUniverseBySym.set(row.symbol, raw);
    const grpKey = row.industry || row.sector || 'Other';
    totalIndustryCounts.set(grpKey, (totalIndustryCounts.get(grpKey) || 0) + 1);
    let sb = sectorRetMap.get(row.sector);
    if (!sb) { sb = { d1: [], w1: [], m1: [], m3: [], m6: [] }; sectorRetMap.set(row.sector, sb); }
    if (Number.isFinite(row.changePct)) sb.d1.push(row.changePct);
    if (row.ret1w !== null) sb.w1.push(row.ret1w);
    if (row.ret1m !== null) sb.m1.push(row.ret1m);
    if (row.ret3m !== null) sb.m3.push(row.ret3m);
    if (row.ret6m !== null) sb.m6.push(row.ret6m);

    if (!matchesCapTier(row.marketCapCr, capTier)) continue;
    if (seenSyms.has(row.symbol)) continue;
    seenSyms.add(row.symbol);
    stockRows.push(row);
  }

  // Individual stock RS percentile rank (0-99) across active universe
  const stockRsScored = stockRows.map(s => ({
    s,
    v: ((s.ret1m ?? 0) * 0.55) + ((s.ret3m ?? 0) * 0.45),
  })).sort((a, b) => a.v - b.v);
  stockRsScored.forEach((it, idx) => {
    it.s.rsRank = stockRsScored.length <= 1 ? 50 : Math.round((idx / (stockRsScored.length - 1)) * 99);
  });

  // Group by granular industry (ignoring empty/generic catch-alls with poor signal)
  const buckets = new Map<string, ThemeRadarStockRow[]>();
  for (const row of stockRows) {
    const grpName = row.industry || row.sector || 'Other';
    if (grpName === 'Other' || grpName === 'Miscellaneous') continue;
    let list = buckets.get(grpName);
    if (!list) { list = []; buckets.set(grpName, list); }
    list.push(row);
  }

  interface RawGroup {
    id: string;
    name: string;
    parentSector: string;
    stocks: ThemeRadarStockRow[];
    breadth20Pct: number;
    breadth50Pct: number;
    breadth200Pct: number;
    medianRet1d: number | null;
    medianRet1w: number | null;
    medianRet1m: number | null;
    medianRet3m: number | null;
    medianRet6m: number | null;
    highVolPct: number;
    avgRvol: number;
    epCount: number;
    mybCount: number;
    bsCount: number;
    triggeredStockCount: number;
    unextendedCount: number;
    profiledCount: number;
    blendedRs: number;
    blendedRsPrev1w: number;
    stageDist: ThemeStageDist;
    dominantStage: WeinsteinStageNum;
    totalIndustryCount: number;
    cleanMemberCount: number;
    avgExt20Pct: number | null;
    avgExt50Pct: number | null;
    distVolCount: number;
    riskCounts: ThemeRiskCounts;
  }

  const rawGroups: RawGroup[] = [];
  for (const [name, list] of buckets.entries()) {
    if (list.length < minGroupSize) continue;
    const count = list.length;
    const sectorFreq = new Map<string, number>();
    let a20 = 0, a50 = 0, a200 = 0, hv = 0, rvolSum = 0;
    let epCount = 0, mybCount = 0, bsCount = 0, trigStocks = 0, unext = 0, profCount = 0;
    let s1 = 0, s2 = 0, s3 = 0, s4 = 0, fresh12 = 0, distVolCount = 0;
    let rRestricted = 0, rCaution = 0, rWatch = 0, rAsm = 0, rGsm = 0, rEsm = 0, rT2t = 0, rTightBand = 0;
    const r1d: number[] = [], r1w: number[] = [], r1m: number[] = [], r3m: number[] = [], r6m: number[] = [];
    const ext20Arr: number[] = [], ext50Arr: number[] = [];

    for (const s of list) {
      sectorFreq.set(s.sector, (sectorFreq.get(s.sector) || 0) + 1);
      if (s.above20) a20++;
      if (s.above50) a50++;
      if (s.above200) a200++;
      if (s.rvol >= 1.5) hv++;
      rvolSum += s.rvol;
      if (s.triggers.ep) epCount++;
      if (s.triggers.myb) mybCount++;
      if (s.triggers.bs) bsCount++;
      if (s.triggerCount > 0) trigStocks++;
      if (s.isUnextended) unext++;
      if (s.hasProfile) profCount++;
      if (Number.isFinite(s.changePct)) r1d.push(s.changePct);
      if (s.ret1w !== null) r1w.push(s.ret1w);
      if (s.ret1m !== null) r1m.push(s.ret1m);
      if (s.ret3m !== null) r3m.push(s.ret3m);
      if (s.ret6m !== null) r6m.push(s.ret6m);
      if (s.pctVs20 !== null) ext20Arr.push(s.pctVs20);
      if (s.pctVs50 !== null) ext50Arr.push(s.pctVs50);
      if (s.stage === 1) s1++;
      else if (s.stage === 2) s2++;
      else if (s.stage === 3) s3++;
      else if (s.stage === 4) s4++;
      if (s.isFreshStage2) fresh12++;
      if (s.changePct <= -1.5 && s.rvol >= 1.4) distVolCount++;

      if (s.riskTier === 'restricted') rRestricted++;
      else if (s.riskTier === 'caution') rCaution++;
      else if (s.riskTier === 'watch') rWatch++;
      const surv = survMap?.[s.symbol];
      if (surv) {
        if (surv.ltAsmStage !== null || surv.stAsmStage !== null) rAsm++;
        if (surv.gsmStage !== null) rGsm++;
        if (surv.esmStage !== null) rEsm++;
        if (surv.isT2T) rT2t++;
        if (surv.bandPct === 2 || surv.bandPct === 5) rTightBand++;
      }
    }

    const parentSector = Array.from(sectorFreq.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || 'General';
    const med1d = median(r1d);
    const med1w = median(r1w);
    const med1m = median(r1m);
    const med3m = median(r3m);
    const med6m = median(r6m);
    const blendedRs = ((med1m ?? 0) * 0.55) + ((med3m ?? 0) * 0.45);
    const blendedRsPrev1w = (((med1m ?? 0) - (med1w ?? 0)) * 0.55) + (((med3m ?? 0) - (med1w ?? 0) * 0.5) * 0.45);
    const avgExt20Pct = ext20Arr.length ? round1(ext20Arr.reduce((a, b) => a + b, 0) / ext20Arr.length) : null;
    const avgExt50Pct = ext50Arr.length ? round1(ext50Arr.reduce((a, b) => a + b, 0) / ext50Arr.length) : null;
    const stageDist: ThemeStageDist = {
      s1, s2, s3, s4, fresh12,
      s1Pct: Math.round((s1 / count) * 100),
      s2Pct: Math.round((s2 / count) * 100),
      s3Pct: Math.round((s3 / count) * 100),
      s4Pct: Math.round((s4 / count) * 100),
    };
    const stagePairs: Array<[WeinsteinStageNum, number]> = [[2, s2], [1, s1], [3, s3], [4, s4]];
    const dominantStage: WeinsteinStageNum = stagePairs.sort((a, b) => b[1] - a[1])[0][0];
    const cleanMemberCount = count - rRestricted - rCaution;
    const riskCounts: ThemeRiskCounts = {
      restricted: rRestricted,
      caution: rCaution,
      watch: rWatch,
      asm: rAsm,
      gsm: rGsm,
      esm: rEsm,
      t2t: rT2t,
      tightBand: rTightBand,
      riskyPct: Math.round(((rRestricted + rCaution) / count) * 100),
    };

    // Sort constituents: triggered first, then 1M return descending
    list.sort((a, b) => (b.triggerCount - a.triggerCount) || ((b.ret1m ?? -999) - (a.ret1m ?? -999)));

    rawGroups.push({
      id: slugGroupId(name),
      name,
      parentSector,
      stocks: list,
      breadth20Pct: Math.round((a20 / count) * 100),
      breadth50Pct: Math.round((a50 / count) * 100),
      breadth200Pct: Math.round((a200 / count) * 100),
      medianRet1d: round1(med1d),
      medianRet1w: round1(med1w),
      medianRet1m: round1(med1m),
      medianRet3m: round1(med3m),
      medianRet6m: round1(med6m),
      highVolPct: Math.round((hv / count) * 100),
      avgRvol: round1(rvolSum / count) ?? 1,
      epCount,
      mybCount,
      bsCount,
      triggeredStockCount: trigStocks,
      unextendedCount: unext,
      profiledCount: profCount,
      blendedRs,
      blendedRsPrev1w,
      stageDist,
      dominantStage,
      totalIndustryCount: totalIndustryCounts.get(name) || count,
      cleanMemberCount,
      avgExt20Pct,
      avgExt50Pct,
      distVolCount,
      riskCounts,
    });
  }

  // Compute percentile rank of blended RS (now & ~1W ago for RS Delta 1W)
  const sortedRs = [...rawGroups].sort((a, b) => a.blendedRs - b.blendedRs);
  const rsRankMap = new Map<string, number>();
  sortedRs.forEach((g, idx) => {
    const pct = sortedRs.length <= 1 ? 50 : Math.round((idx / (sortedRs.length - 1)) * 99);
    rsRankMap.set(g.id, pct);
  });
  const sortedRsPrev = [...rawGroups].sort((a, b) => a.blendedRsPrev1w - b.blendedRsPrev1w);
  const rsPrevRankMap = new Map<string, number>();
  sortedRsPrev.forEach((g, idx) => {
    const pct = sortedRsPrev.length <= 1 ? 50 : Math.round((idx / (sortedRsPrev.length - 1)) * 99);
    rsPrevRankMap.set(g.id, pct);
  });

  const narrativeMap = options?.narrativeMap;

  // Live market-wide means for Empirical Bayes shrinkage (m = 6)
  const marketBreadth50Mean = stockRows.length
    ? stockRows.filter(s => s.above50).length / stockRows.length
    : 0.45;
  const marketTriggerMean = stockRows.length
    ? stockRows.filter(s => s.triggerCount > 0).length / stockRows.length
    : 0.08;
  const benchmarkRet20d = hasCorpus ? corpus!.marketRet20dMedian : (round1(median(stockRows.map(s => s.ret1m).filter((v): v is number => v !== null))) ?? 0);

  // Pre-compute Phase P0.2 per-group metrics for fixed-weight cross-sectional Heat Score (35/30/20/15)
  const preMetrics = rawGroups.map(g => {
    const n = g.stocks.length;
    const rawA50 = g.stocks.filter(s => s.above50).length;
    const shrunkBreadth50Pct = Math.round(empiricalBayesShrink(rawA50, n, marketBreadth50Mean) * 1000) / 10;
    const shrunkTriggerDensity = empiricalBayesShrink(g.triggeredStockCount, n, marketTriggerMean);

    // 10D delta in >20 DMA breadth from shared corpus
    let b20NowCnt = 0, b20NowDen = 0, b20PrevCnt = 0, b20PrevDen = 0;
    const ret20Arr: number[] = [];
    const rvRatioArr: number[] = [];
    let within6Of20Cnt = 0, within6Den = 0;
    let v2CatStocks = 0;

    for (const st of g.stocks) {
      if (st.pctVs20 !== null) {
        within6Den++;
        if (st.pctVs20 >= -3 && st.pctVs20 <= 6) within6Of20Cnt++;
      }
      const ser = hasCorpus ? corpus!.bySymbol.get(st.symbol) : undefined;
      if (ser) {
        if (ser.above20Now !== null) { b20NowDen++; if (ser.above20Now) b20NowCnt++; }
        if (ser.above20_10dAgo !== null) { b20PrevDen++; if (ser.above20_10dAgo) b20PrevCnt++; }
        if (ser.ret20d !== null) ret20Arr.push(ser.ret20d);
        if (ser.rupeeVolRatio5v50 !== null) rvRatioArr.push(ser.rupeeVolRatio5v50);
      } else if (st.ret1m !== null) {
        ret20Arr.push(st.ret1m);
      }
      if (hasCorpus && corpus!.v2CatalystSymbols.has(st.symbol)) v2CatStocks++;
    }
    const b20NowPct = b20NowDen > 0 ? (b20NowCnt / b20NowDen) * 100 : g.breadth20Pct;
    const b20PrevPct = b20PrevDen > 0 ? (b20PrevCnt / b20PrevDen) * 100 : b20NowPct;
    const deltaBreadth20_10d = Math.round((b20NowPct - b20PrevPct) * 10) / 10;

    const medianRet20d = median(ret20Arr) ?? (g.medianRet1m ?? 0);
    const excessRet20d = Math.round((medianRet20d - benchmarkRet20d) * 10) / 10;
    const medianRupeeVolRatio = Math.round(((median(rvRatioArr) ?? g.avgRvol) || 1) * 100) / 100;
    const pctWithin6PctOf20Dma = within6Den > 0 ? Math.round((within6Of20Cnt / within6Den) * 100) : 0;

    // Narrative & grounded catalyst velocity (0 when absent — NEVER re-weighted)
    let narrativeStockCount = 0;
    let narrativeSum = 0;
    const phraseCounts = new Map<string, { id: string; label: string; verdict: string; count: number; maxScore: number }>();
    if (narrativeMap && narrativeMap.size > 0) {
      for (const st of g.stocks) {
        const info = narrativeMap.get(st.symbol);
        if (!info) continue;
        narrativeStockCount += 1;
        narrativeSum += info.score;
        const prev = phraseCounts.get(info.topPhraseId);
        if (prev) {
          prev.count += 1;
          if (info.score > prev.maxScore) prev.maxScore = info.score;
        } else {
          phraseCounts.set(info.topPhraseId, {
            id: info.topPhraseId,
            label: info.topPhrase,
            verdict: info.verdict,
            count: 1,
            maxScore: info.score,
          });
        }
      }
    }
    const topPhraseObj = Array.from(phraseCounts.values()).sort(
      (a, b) => (b.count - a.count) || (b.maxScore - a.maxScore)
    )[0] || null;
    const avgNarrative = narrativeStockCount > 0 ? narrativeSum / narrativeStockCount : 0;
    const narrativeScore = narrativeStockCount > 0
      ? Math.round(Math.min(100, avgNarrative * 0.55 + Math.min(45, (narrativeStockCount / n) * 110 + narrativeStockCount * 7)))
      : 0;
    const v2CatBoost = v2CatStocks > 0 ? Math.min(30, (v2CatStocks / n) * 80 + v2CatStocks * 8) : 0;
    const catalystVelocity = Math.round(Math.min(100, narrativeScore + v2CatBoost));

    return {
      id: g.id,
      shrunkBreadth50Pct,
      shrunkTriggerDensity,
      deltaBreadth20_10d,
      excessRet20d,
      medianRupeeVolRatio,
      pctWithin6PctOf20Dma,
      narrativeStockCount,
      narrativeScore,
      catalystVelocity,
      topPhraseObj,
    };
  });

  const heatScoresArr = computeCrossSectionalHeatScores(
    preMetrics.map(m => ({
      id: m.id,
      shrunkBreadth50Pct: m.shrunkBreadth50Pct,
      deltaBreadth20_10d: m.deltaBreadth20_10d,
      medianExcessRet20d: m.excessRet20d,
      medianRupeeVolRatio: m.medianRupeeVolRatio,
      shrunkTriggerDensity: m.shrunkTriggerDensity,
      catalystVelocity: m.catalystVelocity,
    }))
  );
  const heatById = new Map(heatScoresArr.map(h => [h.id, h]));
  const preById = new Map(preMetrics.map(m => [m.id, m]));

  const themes: ThemeRadarGroup[] = rawGroups.map(g => {
    const rsPctRank = rsRankMap.get(g.id) ?? 50;
    const rsPrevRank = rsPrevRankMap.get(g.id) ?? rsPctRank;
    const rsDelta1w = rsPctRank - rsPrevRank;
    const pm = preById.get(g.id)!;
    const hs = heatById.get(g.id)!;
    const heatScore = hs.heatScore;
    const breadthScore = hs.breadthPillar;
    const momentumVolScore = hs.momentumVolPillar;
    const triggerRatioScore = hs.triggerPillar;
    const catalystScore = hs.catalystPillar;
    const narrativeScore = pm.narrativeScore;
    const narrativeStockCount = pm.narrativeStockCount;
    const topPhraseObj = pm.topPhraseObj;

    const lifecycle: ThemeLifecycle = classifyLifecycleRegime({
      shrunkBreadth50Pct: pm.shrunkBreadth50Pct,
      excessRet20d: pm.excessRet20d,
      deltaBreadth20_10d: pm.deltaBreadth20_10d,
      medianExtFrom50Dma: g.avgExt50Pct ?? 0,
      triggeredCount: g.triggeredStockCount,
      catalystScore,
    });

    // Top 2 momentum leaders for Gate 3 residual correlation & lag-gap anchor
    const leaderCandidates = g.stocks
      .filter(s => s.riskTier !== 'restricted' && s.ret1m !== null)
      .slice()
      .sort((a, b) => ((b.ret1m ?? -999) - (a.ret1m ?? -999)) || (b.triggerCount - a.triggerCount));
    const leaderRow = leaderCandidates[0] || g.stocks[0] || null;
    const top2LeaderSyms = leaderCandidates.slice(0, 2).map(s => s.symbol);
    const leaderRef = leaderRow
      ? { symbol: leaderRow.symbol, ret1m: leaderRow.ret1m, ret3m: leaderRow.ret3m, pctVs50: leaderRow.pctVs50 }
      : null;

    // Phase P2.1: Condition Sympathy Laggards strictly on hot/warming themes
    // (heatScore >= 65 OR Emerging/Accelerating lifecycle; Cooling themes without Thrust are suppressed)
    const themeQualifiesForSympathy =
      heatScore >= 65 || lifecycle === 'Emerging' || lifecycle === 'Accelerating';

    // Phase P0.3 + P2.1: 3-Gate Sympathy Laggard Qualification Filter + Pivot / 2.2xATR14 Stop
    const qualifiedLaggards: ThemeSympathyCandidate[] = [];
    if (themeQualifiesForSympathy) {
      for (const s of g.stocks) {
        if (top2LeaderSyms[0] === s.symbol) continue;
        const rawU = rawUniverseBySym.get(s.symbol);
        const sma200Val = numOrNull(rawU?.SMA200 ?? rawU?.sma200 ?? rawU?.dma_200);
        const high52Val = numOrNull(rawU?.price_52_week_high ?? rawU?.high_52w);
        const ttmRevYoy = numOrNull(rawU?.total_revenue_yoy_growth_ttm);
        const ttmNiYoy = numOrNull(rawU?.net_income_yoy_growth_ttm);
        const ser = hasCorpus ? corpus!.bySymbol.get(s.symbol) : undefined;
        const fund = hasCorpus ? corpus!.fundamentalsBySymbol.get(s.symbol) : undefined;
        const surv = survMap?.[s.symbol] || null;
        const leaderCorr = hasCorpus
          ? computeLeaderResidualCorr60d(corpus!, s.symbol, top2LeaderSyms)
          : null;
        const hasV2Cat = Boolean(hasCorpus && corpus!.v2CatalystSymbols.has(s.symbol));
        const hasProfileMatch = Boolean(s.hasProfile || hasV2Cat);
        const ev = evaluateSympathyCandidate({
          symbol: s.symbol,
          close: s.close,
          sma200: sma200Val,
          sma200SlopePct: null,
          high52w: high52Val,
          extFrom20DmaPct: s.pctVs20,
          atr10OverAtr50: ser?.atr10OverAtr50 ?? null,
          range10dPct: ser?.range10dPct ?? null,
          avgVol5dOver50d: ser?.avgVol5dOver50d ?? null,
          rsRank: s.rsRank ?? 50,
          adtv20dCr: ser?.adtv20dCr ?? null,
          ltAsmStage: surv?.ltAsmStage ?? null,
          stAsmStage: surv?.stAsmStage ?? null,
          esmStage: surv?.esmStage ?? null,
          gsmStage: surv?.gsmStage ?? null,
          isHighEncumbrance: Boolean(surv?.isHighEncumbrance),
          promoterPledgePct: fund?.promoterPledgePct ?? null,
          surveillanceChecked: hasSurv,
          qRevenueYoyPct: fund?.revenueYoyPct ?? null,
          qPatYoyPct: fund?.patYoyPct ?? null,
          qEpsYoyPct: fund?.epsYoyPct ?? null,
          qTurnaroundPositive: Boolean(fund?.turnaroundPositive),
          ttmRevenueYoyPct: ttmRevYoy,
          ttmNetIncomeYoyPct: ttmNiYoy,
          leaderResidualCorr60d: leaderCorr,
          hasProfileOrCatalystMatch: hasProfileMatch,
          catalystBonusPct: hasV2Cat ? 80 : 0,
        });
        if (!ev.qualified) continue;

        const { pivotPrice, atrStopPrice, riskPct } = computePivotAndAtrStop(
          ser?.pivot10dHigh ?? null,
          s.close,
          ser?.atr14 ?? null
        );

        const lagGap1m = leaderRow?.ret1m !== null && leaderRow?.ret1m !== undefined && s.ret1m !== null
          ? round1(leaderRow.ret1m - s.ret1m)
          : null;
        const reasonParts: string[] = [];
        if (ser?.range10dPct !== null && ser?.range10dPct !== undefined) reasonParts.push(`10D ${ser.range10dPct.toFixed(1)}%`);
        if (leaderCorr !== null) reasonParts.push(`ρ ${leaderCorr.toFixed(2)}`);
        if (ev.fundamentalsSource === 'quarterly') reasonParts.push('FQ YoY');
        else if (ev.fundamentalsSource === 'ttm_fallback') reasonParts.push('TTM');
        else reasonParts.push('Fund Unverif');

        s.isSympathyPick = true;
        s.sympathyScore = ev.readinessScore;
        s.sympathyReason = reasonParts.join(' · ');

        qualifiedLaggards.push({
          symbol: s.symbol,
          name: s.name,
          stage: s.stage,
          subStage: s.subStage,
          isFreshStage2: s.isFreshStage2,
          ret1m: s.ret1m,
          ret3m: s.ret3m,
          rvol: s.rvol,
          pctVs50: s.pctVs50,
          pctVs20: s.pctVs20,
          dist52hPct: s.dist52hPct,
          lagGap1m,
          score: ev.readinessScore,
          readinessScore: ev.readinessScore,
          reason: s.sympathyReason,
          riskTier: s.riskTier,
          riskTags: s.riskTags,
          fundamentalsSource: ev.fundamentalsSource,
          fundamentalsUnverified: ev.fundamentalsUnverified,
          surveillanceChecked: ev.surveillanceChecked,
          pledgeExactChecked: ev.pledgeExactChecked,
          leaderResidualCorr60d: leaderCorr,
          vcpTightnessScore: ev.vcpTightnessScore,
          adtv20dCr: ser?.adtv20dCr ?? null,
          range10dPct: ser?.range10dPct ?? null,
          atr10OverAtr50: ser?.atr10OverAtr50 ?? null,
          avgVol5dOver50d: ser?.avgVol5dOver50d ?? null,
          pivotPrice,
          atrStopPrice,
          riskPct,
        });
      }
    }

    qualifiedLaggards.sort((a, b) => (b.score - a.score) || ((a.range10dPct ?? 99) - (b.range10dPct ?? 99)));
    const sympathyQueue = qualifiedLaggards.slice(0, 8);
    const entryWindow: EntryWindow = classifyEntryWindow(qualifiedLaggards.length, pm.pctWithin6PctOf20Dma);

    // Crowding / Exit & Trap Risk Flags
    const crowdFlags: string[] = [];
    let crowdScore = 0;
    let exitCaution = false;
    let trapWarning = false;
    if (g.breadth50Pct >= 85 && g.stocks.length >= 4) {
      crowdScore += 30;
      crowdFlags.push(`Overbought (${g.breadth50Pct}% >50D)`);
      exitCaution = true;
    }
    if ((g.avgExt20Pct !== null && g.avgExt20Pct >= 9) || (g.avgExt50Pct !== null && g.avgExt50Pct >= 18)) {
      crowdScore += 28;
      crowdFlags.push(`Stretched (${g.avgExt50Pct !== null ? `+${g.avgExt50Pct}%` : `+${g.avgExt20Pct}%`} vs DMA)`);
      exitCaution = true;
    }
    const distRatio = g.distVolCount / Math.max(1, g.stocks.length);
    if (g.distVolCount >= 2 || (distRatio >= 0.25 && g.distVolCount >= 1)) {
      crowdScore += 22;
      crowdFlags.push(`Distribution (${g.distVolCount} down ≥1.5% on HV)`);
      exitCaution = true;
    }
    if ((g.stageDist.s3Pct + g.stageDist.s4Pct) >= 35 && heatScore >= 40) {
      crowdScore += 20;
      crowdFlags.push(`Stage 3/4 Churn (${g.stageDist.s3Pct + g.stageDist.s4Pct}%)`);
      exitCaution = true;
    }
    if (g.riskCounts.riskyPct >= 30 || ((g.riskCounts.restricted + g.riskCounts.caution) >= 2 && g.riskCounts.riskyPct >= 20)) {
      crowdScore += 18;
      crowdFlags.push(`Surveillance Trap (${g.riskCounts.riskyPct}% ASM/T2T)`);
      trapWarning = true;
    }
    const crowdingRisk: ThemeCrowdingRisk = {
      level: crowdScore >= 50 || (exitCaution && crowdFlags.length >= 2) ? 'high' : (crowdScore >= 24 ? 'elevated' : 'none'),
      score: Math.min(100, crowdScore),
      flags: crowdFlags,
      exitCaution,
      trapWarning,
    };

    return {
      id: g.id,
      name: g.name,
      parentSector: g.parentSector,
      stockCount: g.stocks.length,
      heatScore,
      heatBreakdown: {
        breadth: breadthScore,
        momentumVol: momentumVolScore,
        triggers: triggerRatioScore,
        catalyst: catalystScore,
        rsVol: momentumVolScore,
        narrative: catalystScore,
        laggards: 0,
        weights: {
          breadth: Math.round(HEAT_WEIGHTS.breadth * 100),
          momentumVol: Math.round(HEAT_WEIGHTS.momentumVol * 100),
          catalyst: Math.round(HEAT_WEIGHTS.catalyst * 100),
          triggers: Math.round(HEAT_WEIGHTS.triggers * 100),
        },
      },
      lifecycle,
      breadth20Pct: g.breadth20Pct,
      breadth50Pct: g.breadth50Pct,
      breadth200Pct: g.breadth200Pct,
      medianRet1w: g.medianRet1w,
      medianRet1m: g.medianRet1m,
      medianRet3m: g.medianRet3m,
      rsPctRank,
      highVolPct: g.highVolPct,
      avgRvol: g.avgRvol,
      epCount: g.epCount,
      mybCount: g.mybCount,
      bsCount: g.bsCount,
      triggeredStockCount: g.triggeredStockCount,
      unextendedCount: qualifiedLaggards.length,
      rawUnextendedCount: g.unextendedCount,
      qualifiedLaggardCount: qualifiedLaggards.length,
      qualifiedLaggards: qualifiedLaggards.slice(0, 12),
      entryWindow,
      pctWithin6PctOf20Dma: pm.pctWithin6PctOf20Dma,
      shrunkBreadth50Pct: pm.shrunkBreadth50Pct,
      deltaBreadth20_10d: pm.deltaBreadth20_10d,
      excessRet20d: pm.excessRet20d,
      medianRupeeVolRatio: pm.medianRupeeVolRatio,
      narrativeScore,
      narrativeStockCount,
      topNarrativePhrase: topPhraseObj?.label || null,
      topNarrativePhraseId: topPhraseObj?.id || null,
      topNarrativeVerdict: topPhraseObj?.verdict || null,
      profiledCount: g.profiledCount,
      topLeaders: g.stocks.slice(0, 4).map(s => s.symbol),
      stocks: g.stocks.slice(0, 40),
      aiTheme: aiStore.themeNames[g.id]?.data || null,
      stageDist: g.stageDist,
      leaderRef,
      sympathyCount: sympathyQueue.length,
      sympathyQueue,
      avgExt20Pct: g.avgExt20Pct,
      avgExt50Pct: g.avgExt50Pct,
      distVolCount: g.distVolCount,
      riskCounts: g.riskCounts,
      crowdingRisk,
      medianRet1d: g.medianRet1d,
      medianRet6m: g.medianRet6m,
      rsDelta1w,
      dominantStage: g.dominantStage,
      totalIndustryCount: g.totalIndustryCount,
      cleanMemberCount: g.cleanMemberCount,
      parentSectorRet1d: round1(median(sectorRetMap.get(g.parentSector)?.d1 || [])),
      parentSectorRet1w: round1(median(sectorRetMap.get(g.parentSector)?.w1 || [])),
      parentSectorRet1m: round1(median(sectorRetMap.get(g.parentSector)?.m1 || [])),
      parentSectorRet3m: round1(median(sectorRetMap.get(g.parentSector)?.m3 || [])),
      parentSectorRet6m: round1(median(sectorRetMap.get(g.parentSector)?.m6 || [])),
    };
  }).sort((a, b) => b.heatScore - a.heatScore || b.triggeredStockCount - a.triggeredStockCount);

  const triggeredLeadersList = stockRows
    .filter(s => s.triggerCount > 0)
    .sort((a, b) => (b.triggerCount - a.triggerCount) || ((b.ret1m ?? -999) - (a.ret1m ?? -999)));

  const leaderOptions = triggeredLeadersList.slice(0, 40).map(s => ({
    symbol: s.symbol,
    name: s.name,
    industry: s.industry,
    ret1m: s.ret1m,
    triggers: [
      ...(s.triggers.ep ? ['EP'] : []),
      ...(s.triggers.myb ? ['MYB'] : []),
      ...(s.triggers.bs ? ['BS'] : []),
    ],
  }));

  const rowBySym = new Map<string, ThemeRadarStockRow>();
  for (const r of stockRows) rowBySym.set(r.symbol, r);

  const profiledStocks = Array.from(profiles.values())
    .filter(p => p.hasRichProfile)
    .map(p => {
      const row = rowBySym.get(p.symbol);
      const sources: string[] = [];
      if (p.products || p.segments || p.summary) sources.push('Dossier');
      if (p.concallTheme || p.concallDrivers || p.concallStory) sources.push('Concall');
      if (p.epTitle || p.epSummary || p.epFacts) sources.push('EP Brief');
      const snippet = [p.concallTheme || p.theme, p.products, p.segments, p.epTitle, p.summary]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 160);
      return {
        symbol: p.symbol,
        name: row?.name || p.symbol,
        industry: row?.industry || '—',
        sector: row?.sector || '—',
        ret1m: row?.ret1m ?? null,
        ret3m: row?.ret3m ?? null,
        rvol: row?.rvol ?? null,
        sources,
        snippet,
      };
    })
    .sort((a, b) => (b.ret1m ?? -999) - (a.ret1m ?? -999));

  const indexedProfilesCount = profiledStocks.length;

  const meanNum = (arr: number[]): number | null => arr.length ? round1(arr.reduce((a, b) => a + b, 0) / arr.length) : null;
  const uD1: number[] = [], uW1: number[] = [], uM1: number[] = [], uM3: number[] = [], uM6: number[] = [];
  let uA20 = 0, uA50 = 0;
  for (const r of stockRows) {
    if (Number.isFinite(r.changePct)) uD1.push(r.changePct);
    if (r.ret1w !== null) uW1.push(r.ret1w);
    if (r.ret1m !== null) uM1.push(r.ret1m);
    if (r.ret3m !== null) uM3.push(r.ret3m);
    if (r.ret6m !== null) uM6.push(r.ret6m);
    if (r.above20) uA20++;
    if (r.above50) uA50++;
  }
  const universeBench: ThemeUniverseBenchmark = {
    label: 'NSE Universe, equal weight',
    benchmarkRet20d,
    nifty500Ret20d: hasCorpus ? corpus!.nifty500Ret20d : null,
    liveCount: stockRows.length,
    totalCount: seenAllSyms.size,
    ret1d: meanNum(uD1),
    ret1w: meanNum(uW1),
    ret1m: meanNum(uM1),
    ret3m: meanNum(uM3),
    ret6m: meanNum(uM6),
    breadth20Pct: stockRows.length ? Math.round((uA20 / stockRows.length) * 100) : 0,
    breadth50Pct: stockRows.length ? Math.round((uA50 / stockRows.length) * 100) : 0,
    stage2Themes: themes.filter(t => t.dominantStage === 2).length,
    stage4Themes: themes.filter(t => t.dominantStage === 4).length,
    totalThemes: themes.length,
  };

  const result: ThemeRadarOverviewResult = {
    schema_version: 3,
    kpis: {
      totalThemes: themes.length,
      hotThemes: themes.filter(t => t.heatScore >= 60).length,
      emergingThemes: themes.filter(t => t.lifecycle === 'Emerging').length,
      triggeredLeaders: triggeredLeadersList.length,
      narrativeLinkedThemes: themes.filter(t => t.narrativeStockCount > 0).length,
      indexedProfilesCount,
      universeCount: stockRows.length,
      sympathyThemesCount: themes.filter(t => t.sympathyCount > 0).length,
      sympathyPicksCount: themes.reduce((acc, t) => acc + t.sympathyCount, 0),
      crowdedAlertCount: themes.filter(t => t.crowdingRisk.level !== 'none').length,
      riskyThemeCount: themes.filter(t => t.crowdingRisk.trapWarning).length,
      surveillanceReady: hasSurv,
      freshEntryThemesCount: themes.filter(t => t.entryWindow === 'FRESH').length,
    },
    universeBench,
    themes,
    leaderOptions,
    triggeredLeaders: triggeredLeadersList.slice(0, 200),
    profiledStocks,
    triggerWindowDays: windowDays,
    capTier,
    minGroupSize,
    computedAt: new Date().toISOString(),
  };

  overviewCache.set(cacheKey, { ts: Date.now(), data: result });
  return result;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTermRegex(term: string): RegExp {
  const clean = term.trim().toLowerCase();
  const esc = escapeRegex(clean);
  // Strict whole-word match for short tokens (<= 4 chars, e.g. eu, api, ev, ai, it, led, pcb, bess, hvdc)
  // so "eu" never matches "pharmaceuticals" and "api" never matches "capital".
  if (clean.length <= 4) {
    return new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`, 'i');
  }
  // Handle consonant + "y" plurals (e.g. battery -> batteries, railway -> railways)
  if (/[a-z]y$/.test(clean) && !/[aeiou]y$/.test(clean)) {
    const stem = escapeRegex(clean.slice(0, -1));
    return new RegExp(`(?<![a-z0-9])${stem}(?:y|ies)(?![a-z0-9])`, 'i');
  }
  // Allow only true English inflectional endings so "solar" matches "solar"/"solars", NEVER "SOLARA".
  if (clean.endsWith('s')) {
    return new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`, 'i');
  }
  if (clean.endsWith('e')) {
    return new RegExp(`(?<![a-z0-9])${esc}(?:s|d|r)?(?![a-z0-9])`, 'i');
  }
  return new RegExp(`(?<![a-z0-9])${esc}(?:s|es|ed|ing|er)?(?![a-z0-9])`, 'i');
}

const GEO_STOPWORDS = new Set([
  'us', 'usa', 'u.s.', 'u.s.a.', 'uk', 'u.k.', 'eu', 'europe', 'european union',
  'japan', 'china', 'india', 'asia', 'apac', 'africa', 'mena', 'latam', 'gcc', 'asean',
  'middle east', 'north america', 'south america', 'global', 'domestic', 'export', 'exports',
  'international', 'world', 'overseas', 'rest of world', 'row', 'uae', 'germany', 'france',
  'italy', 'canada', 'australia', 'russia', 'vietnam', 'thailand', 'brazil', 'mexico',
]);

function buildSupplyChainSearchQuery(sc: {
  component_keywords?: string[];
  upstream_inputs?: string[];
  end_markets?: string[];
}): string {
  const cleanList = (arr?: string[]) =>
    (arr || []).map(x => String(x || '').trim().toLowerCase()).filter(t => t.length >= 2 && !GEO_STOPWORDS.has(t));
  return Array.from(new Set([
    ...cleanList(sc.component_keywords).slice(0, 6),
    ...cleanList(sc.upstream_inputs).slice(0, 4),
    ...cleanList(sc.end_markets).slice(0, 3),
  ])).slice(0, 12).join(', ');
}

type FilingSignalType = 'order_capex' | 'product' | 'news' | 'event' | 'routine' | 'other';

interface FilingHeadlineItem {
  date: string;
  headline: string;
  lower: string;
  signalType: FilingSignalType;
  ageDays: number;
  url?: string;
  source: 'Filing' | 'News' | 'Event' | 'EP Feature';
}

interface FilingCorpusEntry {
  text: string;
  headlines: FilingHeadlineItem[];
  hasNewsOrEvent?: boolean;
  filingCount?: number;
  eventCount?: number;
}

const ORDER_CAPEX_RE = /\b(?:reg(?:ulation)?\s*30|bagging|order\s*(?:win|book|received|worth|of)|contract\s*(?:win|award|received)|work\s*order|purchase\s*order|letter\s*of\s*(?:intent|award)|loi|loa|capex|expansion|commission(?:ed|ing)|commercial\s*(?:production|operation)|new\s*(?:plant|facility|unit|line)|greenfield|brownfield|capacity\s*addition|joint\s*venture|acquisition|acquire[sd]?|mou|supply\s*agreement|empanel(?:led|ment)|tender|l1\s*bidder|epc\s*(?:order|contract))\b/i;

const ROUTINE_BOILERPLATE_RE = /\b(?:financial\s*results?|outcome\s*of\s*board\s*meeting|esop|esos|stock\s*option|allotment\s*of\s*(?:equity|shares)|trading\s*window|newspaper\s*publication|postal\s*ballot|agm|egm|annual\s*general\s*meeting|book\s*closure|record\s*date|interim\s*dividend|final\s*dividend|change\s*in\s*director|resignation|re-?appointment|auditor|compliance\s*certificate|shareholding\s*pattern|intimation\s*of\s*schedule|investor\s*meet|analyst[s']?\s*meet|credit\s*rating|closure\s*of\s*trading|notice\s*of\s*board\s*meeting)\b/i;

const PRODUCT_LAUNCH_RE = /\b(?:launch(?:ed|es|ing)?|new\s*product|patent|approval|usfda|dcgi|ce\s*mark|certification|export\s*order|commercialis|product\s*line|breakthrough)\b/i;

function classifyFilingSignal(headline: string, combined: string): FilingSignalType {
  // Check order/capex first on headline, then on combined text (so a Reg 30 order win always scores high)
  if (ORDER_CAPEX_RE.test(headline)) return 'order_capex';
  // If headline explicitly screams routine results/ESOP/board meeting boilerplate, mark routine
  if (ROUTINE_BOILERPLATE_RE.test(headline)) return 'routine';
  if (ORDER_CAPEX_RE.test(combined)) return 'order_capex';
  if (PRODUCT_LAUNCH_RE.test(combined)) return 'product';
  if (ROUTINE_BOILERPLATE_RE.test(combined)) return 'routine';
  return 'other';
}

const FILING_CORPUS_TTL_MS = 10 * 60 * 1000;
let filingCorpusCache: { ts: number; map: Map<string, FilingCorpusEntry> } | null = null;
let filingCorpusInFlight: Promise<Map<string, FilingCorpusEntry>> | null = null;

export async function getRecentFilingCorpus(force = false): Promise<Map<string, FilingCorpusEntry>> {
  if (!force && filingCorpusCache && Date.now() - filingCorpusCache.ts < FILING_CORPUS_TTL_MS) {
    return filingCorpusCache.map;
  }
  if (filingCorpusInFlight && !force) return filingCorpusInFlight;

  const task = (async () => {
    const map = new Map<string, FilingCorpusEntry>();
    try {
      const nowMs = Date.now();
      const cut = new Date(nowMs - 365 * 86400_000).toISOString().slice(0, 10);
      const newsCut = new Date(nowMs - 180 * 86400_000);
      const cleanBoilerplate = (s: string) =>
        s
          .replace(/\bAI\s+Summary\b/gi, ' ')
          .replace(/\bTranscript\s+AI\b/gi, ' ')
          .replace(/\bPPT\s+REC\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const ensureEntry = (sym: string): FilingCorpusEntry => {
        let entry = map.get(sym);
        if (!entry) {
          entry = { text: '', headlines: [], hasNewsOrEvent: false, filingCount: 0, eventCount: 0 };
          map.set(sym, entry);
        }
        return entry;
      };
      const safeAge = (dStr: string): number => {
        const parsedMs = Date.parse(dStr);
        return Number.isFinite(parsedMs) ? Math.max(0, Math.round((nowMs - parsedMs) / 86400_000)) : 90;
      };

      const [corpRows, newsRows, marketRows, epRows] = await Promise.allSettled([
        prisma.corporateEvent.findMany({
          where: { eventDate: { gte: cut } },
          select: { symbol: true, eventDate: true, headline: true, summary: true, rawUrl: true },
          orderBy: { eventDate: 'desc' },
          take: 15000,
        }),
        prisma.newsArticle.findMany({
          where: { publishedAt: { gte: newsCut } },
          select: {
            symbol: true,
            title: true,
            summary: true,
            whyItMatters: true,
            url: true,
            publishedAt: true,
            enrichedNews: { select: { summary: true, eventType: true } },
          },
          orderBy: { publishedAt: 'desc' },
          take: 5000,
        }),
        prisma.marketEvent.findMany({
          where: { eventDate: { gte: cut } },
          select: { symbol: true, eventDate: true, eventType: true, title: true, details: true, whyItMatters: true },
          orderBy: { eventDate: 'desc' },
          take: 10000,
        }),
        prisma.epFeature.findMany({
          where: { featureDate: { gte: newsCut.toISOString().slice(0, 10) } },
          select: { symbol: true, featureDate: true, epType: true, catalystReasons: true },
          orderBy: { featureDate: 'desc' },
          take: 5000,
        }),
      ]);

      // 1. CorporateEvent exchange filings
      if (corpRows.status === 'fulfilled') {
        for (const row of corpRows.value) {
          const sym = normSym(row.symbol);
          if (!sym) continue;
          const hl = String(row.headline || '').replace(/\s+/g, ' ').trim();
          const sm = String(row.summary || '').replace(/\s+/g, ' ').trim();
          const combined = cleanBoilerplate(`${hl} ${sm}`);
          if (!combined) continue;
          const entry = ensureEntry(sym);
          entry.filingCount = (entry.filingCount || 0) + 1;
          if (entry.text.length < 4800) {
            entry.text += (entry.text ? ' | ' : '') + combined.slice(0, 420);
          }
          if (hl && entry.headlines.length < 40) {
            const dStr = String(row.eventDate || '').slice(0, 10);
            const rawUrl = String(row.rawUrl || '').trim();
            entry.headlines.push({
              date: dStr,
              headline: hl.slice(0, 145),
              lower: combined.toLowerCase(),
              signalType: classifyFilingSignal(hl, combined),
              ageDays: safeAge(dStr),
              url: /^https?:\/\//i.test(rawUrl) ? rawUrl : undefined,
              source: 'Filing',
            });
          }
        }
      }

      // 2. NewsArticle + EnrichedNews
      if (newsRows.status === 'fulfilled') {
        for (const row of newsRows.value) {
          const sym = normSym(row.symbol);
          if (!sym) continue;
          const title = String(row.title || '').replace(/\s+/g, ' ').trim();
          const sm = String(row.enrichedNews?.summary || row.summary || row.whyItMatters || '').replace(/\s+/g, ' ').trim();
          const combined = cleanBoilerplate(`${title} ${sm} ${row.enrichedNews?.eventType || ''}`);
          if (!combined) continue;
          const entry = ensureEntry(sym);
          entry.hasNewsOrEvent = true;
          entry.eventCount = (entry.eventCount || 0) + 1;
          if (entry.text.length < 5600) {
            entry.text += (entry.text ? ' | ' : '') + combined.slice(0, 360);
          }
          if (title && entry.headlines.length < 50) {
            const dStr = row.publishedAt instanceof Date ? row.publishedAt.toISOString().slice(0, 10) : String(row.publishedAt || '').slice(0, 10);
            const url = String(row.url || '').trim();
            const classified = classifyFilingSignal(title, combined);
            entry.headlines.push({
              date: dStr,
              headline: title.slice(0, 145),
              lower: combined.toLowerCase(),
              signalType: classified === 'order_capex' || classified === 'product' ? classified : 'news',
              ageDays: safeAge(dStr),
              url: /^https?:\/\//i.test(url) ? url : undefined,
              source: 'News',
            });
          }
        }
      }

      // 3. MarketEvent (structured catalysts)
      if (marketRows.status === 'fulfilled') {
        for (const row of marketRows.value) {
          const sym = normSym(row.symbol);
          if (!sym) continue;
          const title = String(row.title || '').replace(/\s+/g, ' ').trim();
          const sm = String(row.details || row.whyItMatters || '').replace(/\s+/g, ' ').trim();
          const combined = cleanBoilerplate(`${row.eventType || ''} ${title} ${sm}`);
          if (!combined) continue;
          const entry = ensureEntry(sym);
          entry.hasNewsOrEvent = true;
          entry.eventCount = (entry.eventCount || 0) + 1;
          if (entry.text.length < 6200) {
            entry.text += (entry.text ? ' | ' : '') + combined.slice(0, 320);
          }
          if (title && entry.headlines.length < 56) {
            const dStr = String(row.eventDate || '').slice(0, 10);
            const classified = classifyFilingSignal(title, combined);
            entry.headlines.push({
              date: dStr,
              headline: title.slice(0, 145),
              lower: combined.toLowerCase(),
              signalType: classified === 'order_capex' || classified === 'product' ? classified : (classified === 'routine' ? 'routine' : 'event'),
              ageDays: safeAge(dStr),
              source: 'Event',
            });
          }
        }
      }

      // 4. EpFeature catalyst reasons
      if (epRows.status === 'fulfilled') {
        for (const row of epRows.value) {
          const sym = normSym(row.symbol);
          if (!sym) continue;
          const reason = String(row.catalystReasons || '').replace(/\s+/g, ' ').trim();
          if (!reason || reason.length < 8) continue;
          const entry = ensureEntry(sym);
          entry.hasNewsOrEvent = true;
          entry.eventCount = (entry.eventCount || 0) + 1;
          if (entry.text.length < 6600) {
            entry.text += (entry.text ? ' | ' : '') + `${row.epType || ''} ${reason}`.slice(0, 320);
          }
          if (entry.headlines.length < 60) {
            const dStr = String(row.featureDate || '').slice(0, 10);
            entry.headlines.push({
              date: dStr,
              headline: `${row.epType ? `${row.epType}: ` : ''}${reason}`.slice(0, 145),
              lower: `${row.epType || ''} ${reason}`.toLowerCase(),
              signalType: classifyFilingSignal(reason, reason) === 'order_capex' ? 'order_capex' : 'event',
              ageDays: safeAge(dStr),
              source: 'EP Feature',
            });
          }
        }
      }
    } catch (e: any) {
      console.info('[Theme Radar Filings Index] skipped:', e?.message || e);
    }
    filingCorpusCache = { ts: Date.now(), map };
    return map;
  })();

  filingCorpusInFlight = task;
  try {
    return await task;
  } finally {
    filingCorpusInFlight = null;
  }
}

const SPELLING_VARIANTS: Array<[string, string]> = [
  ['data center', 'data centre'],
  ['defense', 'defence'],
  ['aluminum', 'aluminium'],
  ['fiber', 'fibre'],
  ['tire', 'tyre'],
];

const CONCEPT_SYNONYMS: Record<string, string[]> = {
  'artificial intelligence': ['ai', 'genai', 'gen ai', 'generative ai', 'machine learning', 'agentic ai', 'llm', 'gpu', 'ai platform', 'ai infrastructure', 'ai cloud'],
  'ai': ['artificial intelligence', 'genai', 'gen ai', 'generative ai', 'machine learning', 'agentic ai', 'llm'],
  'electric vehicle': ['ev', 'evs', 'e-mobility', 'ev charging'],
  'ev': ['electric vehicle', 'electric vehicles', 'e-mobility'],
  'semicon': ['semiconductor', 'osat', 'atmp', 'wafer'],
};

function buildTermRegexes(term: string): RegExp[] {
  const clean = term.trim().toLowerCase();
  const variants = new Set<string>([clean]);
  for (const [a, b] of SPELLING_VARIANTS) {
    if (clean === a) variants.add(b);
    else if (clean === b) variants.add(a);
    else if (clean.includes(a)) variants.add(clean.replace(a, b));
    else if (clean.includes(b)) variants.add(clean.replace(b, a));
  }
  const syns = CONCEPT_SYNONYMS[clean];
  if (syns) {
    for (const s of syns) variants.add(s);
  }
  return Array.from(variants).map(buildTermRegex);
}

function testAny(res: RegExp[], text: string): boolean {
  if (!text) return false;
  for (const re of res) {
    if (re.test(text)) return true;
  }
  return false;
}

interface ContextDisambiguationRule {
  id: string;
  label: string;
  triggerTerms: RegExp;
  allowExplicitTerms: RegExp;
  excludeIndustries: RegExp;
  affinityIndustries: RegExp;
}

const CONTEXT_DISAMBIGUATION_RULES: ContextDisambiguationRule[] = [
  {
    id: 'power-td',
    label: 'Cable/Satellite TV & Media',
    triggerTerms: /\b(?:hvdc|cable|cables|switchgear|substation|transformer|transmission|grid|power|insulator|conductor)\b/i,
    allowExplicitTerms: /\b(?:tv|television|broadband|satellite|media|ott|dth|entertainment|broadcast)\b/i,
    excludeIndustries: /cable\/satellite\s*tv|broadcasting|movies\/entertainment|publishing|advertising/i,
    affinityIndustries: /electrical\s*products|electric\s*utilities|electronic\s*components|industrial\s*machinery|engineering\s*&\s*construction|wire|metal\s*fabrication|other\s*metals|aluminum|copper/i,
  },
  {
    id: 'solar-bess',
    label: 'Pharma/Biotech',
    triggerTerms: /\b(?:solar|bess|photovoltaic|pv|inverter|wind|renewable)\b/i,
    allowExplicitTerms: /\b(?:pharma|biotech|api|cdmo|drug|medicine)\b/i,
    excludeIndustries: /pharmaceuticals|biotechnology|hospital/i,
    affinityIndustries: /electric\s*utilities|electrical\s*products|electronic\s*components|industrial\s*machinery|engineering\s*&\s*construction|chemicals:\s*specialty|chemicals:\s*major|glass|semiconductor/i,
  },
  {
    id: 'battery-ev',
    label: 'Media/Hospitality/Real Estate',
    triggerTerms: /\b(?:battery|batteries|lithium|ev|e-mobility|cell|electrolyte|cathode|anode)\b/i,
    allowExplicitTerms: /\b(?:hotel|resort|movie|media|broadcast|real\s*estate|reit)\b/i,
    excludeIndustries: /cable\/satellite\s*tv|broadcasting|movies\/entertainment|hotels|restaurants|real\s*estate/i,
    affinityIndustries: /auto|electrical\s*products|electronic\s*components|chemicals:\s*specialty|chemicals:\s*major|industrial\s*machinery|metals|mining/i,
  },
  {
    id: 'defense',
    label: 'Media/Entertainment',
    triggerTerms: /\b(?:defense|defence|aerospace|missile|radar|munition|drone|uav|avionics)\b/i,
    allowExplicitTerms: /\b(?:media|tv|movie|entertainment)\b/i,
    excludeIndustries: /cable\/satellite\s*tv|broadcasting|movies\/entertainment/i,
    affinityIndustries: /aerospace|defense|defence|electrical\s*products|electronic\s*components|industrial\s*machinery|engineering\s*&\s*construction|metal|shipbuilding/i,
  },
  {
    id: 'datacenter-ai',
    label: 'Apparel/Food/Media',
    triggerTerms: /\b(?:data\s*center|data\s*centre|gpu|server|hyperscale|liquid\s*cool(?:ing|ant)|rack)\b/i,
    allowExplicitTerms: /\b(?:apparel|textile|food|beverage|hotel)\b/i,
    excludeIndustries: /apparel|textiles|food|beverages|cable\/satellite\s*tv|movies\/entertainment/i,
    affinityIndustries: /information\s*technology|computer|software|semiconductor|electronic|electrical|telecommunications|engineering|real\s*estate|internet/i,
  },
];

function countMatches(res: RegExp[], text: string): number {
  if (!text) return 0;
  let total = 0;
  for (const re of res) {
    const gFlags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
    const gre = new RegExp(re.source, gFlags);
    const matches = text.match(gre);
    if (matches) total += matches.length;
  }
  return total;
}

const LEXICAL_STOP_WORDS = new Set([
  'and', 'or', 'of', 'in', 'to', 'for', 'the', 'a', 'an', 'on', 'with', 'by', 'at', 'from', 'vs',
]);

function parseQueryAndNegatives(rawQuery: string, explicitExcludes?: string[]): {
  positiveTerms: string[];
  negativeTerms: string[];
  exactPhrases: string[];
} {
  const parts = String(rawQuery || '')
    .split(/[,;/|]+|\s+OR\s+/i)
    .map(p => p.trim())
    .filter(Boolean);

  const posSet = new Set<string>();
  const negSet = new Set<string>();
  const exactPhrases = new Set<string>();

  for (const rawPart of parts) {
    // Support inline "-tv" / "-broadband" tokens mixed inside a phrase or standalone
    const negMatches = rawPart.match(/(?:^|\s)-([a-z0-9][a-z0-9\-/]{1,28})/gi);
    let cleaned = rawPart;
    if (negMatches) {
      for (const m of negMatches) {
        const token = m.trim().replace(/^-+/, '').toLowerCase();
        if (token.length >= 2) negSet.add(token);
      }
      cleaned = rawPart.replace(/(?:^|\s)-[a-z0-9][a-z0-9\-/]{1,28}/gi, ' ').replace(/\s+/g, ' ').trim();
    }
    const low = cleaned.toLowerCase();
    if (low.length < 2) continue;

    // Split multi-word queries ("HVDC transformer") into individual tokens so lexical fallback
    // scores full-token AND matches highest and partial OR matches below instead of returning 0.
    const words = low.split(/\s+/).filter(w => w.length >= 2 && !LEXICAL_STOP_WORDS.has(w));
    if (words.length >= 2) {
      exactPhrases.add(low);
      for (const w of words) posSet.add(w);
    } else {
      posSet.add(low);
    }
  }

  for (const rawNeg of explicitExcludes || []) {
    const low = String(rawNeg || '').trim().replace(/^-+/, '').toLowerCase();
    if (low.length >= 2) negSet.add(low);
  }

  return {
    positiveTerms: Array.from(posSet).slice(0, 14),
    negativeTerms: Array.from(negSet).slice(0, 16),
    exactPhrases: Array.from(exactPhrases).slice(0, 4),
  };
}

export interface SearchProductOptions {
  excludeTerms?: string[];
  smartFilter?: boolean;
  extraTerms?: string[];
}

export function searchThemeRadarProducts(
  universe: any[],
  rawQuery: string,
  excludeSymbols?: string[],
  filingCorpus?: Map<string, FilingCorpusEntry>,
  options?: SearchProductOptions
): ThemeRadarSearchResult {
  const query = String(rawQuery || '').trim();
  const smartFilter = options?.smartFilter !== false;
  const { positiveTerms: baseTerms, negativeTerms, exactPhrases } = parseQueryAndNegatives(query, options?.excludeTerms);
  const exactPhraseRes = exactPhrases.map(p => new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'i'));
  const extraClean = Array.from(
    new Set(
      (options?.extraTerms || [])
        .map(t => String(t || '').trim().toLowerCase())
        .filter(t => t.length >= 2 && !baseTerms.includes(t))
    )
  ).slice(0, 14);
  const terms = Array.from(new Set([...baseTerms, ...extraClean])).slice(0, 20);

  const termMatchers = terms.map(term => ({ term, res: buildTermRegexes(term) }));
  const negMatchers = negativeTerms.map(term => ({ term, res: buildTermRegexes(term) }));

  const queryJoined = terms.join(' ');
  const activeRules = smartFilter
    ? CONTEXT_DISAMBIGUATION_RULES.filter(r => r.triggerTerms.test(queryJoined) && !r.allowExplicitTerms.test(queryJoined))
    : [];
  const appliedAutoExcludes = activeRules.map(r => r.label);

  const profiles = getLocalProfiles();
  const indexedProfilesCount = Array.from(profiles.values()).filter(p => p.hasRichProfile).length;
  const indexedWebProfilesCount = Array.from(profiles.values()).filter(p => p.hasWebEnriched).length;
  const filingsMap = filingCorpus || filingCorpusCache?.map || undefined;
  const indexedFilingsCompanies = filingsMap?.size || 0;
  let indexedNewsEventsCompanies = 0;
  let indexedFilingsRecords = 0;
  let indexedEventsRecords = 0;
  if (filingsMap) {
    for (const v of filingsMap.values()) {
      if (v.hasNewsOrEvent) indexedNewsEventsCompanies++;
      indexedFilingsRecords += v.filingCount || 0;
      indexedEventsRecords += v.eventCount || 0;
    }
  }
  if (!terms.length) {
    return {
      query,
      terms: [],
      extraTerms: extraClean,
      excludeTerms: negativeTerms,
      smartFilter,
      filteredOutCount: 0,
      appliedAutoExcludes: [],
      matchedCount: 0,
      indexedProfilesCount,
      indexedWebProfilesCount,
      indexedFilingsCompanies,
      indexedFilingsRecords,
      indexedNewsEventsCompanies,
      indexedEventsRecords,
      missingProfileCount: 0,
      leaders: [],
      secondOrder: [],
    };
  }

  const excludes = new Set((excludeSymbols || []).map(normSym));
  const triggersMap = buildTriggerMap(45);
  const matched: ThemeRadarStockRow[] = [];
  const seen = new Set<string>();
  let filteredOutCount = 0;

  for (const raw of universe || []) {
    const row = buildStockRow(raw, profiles, triggersMap);
    if (!row || seen.has(row.symbol) || excludes.has(row.symbol)) continue;
    seen.add(row.symbol);

    const prof = profiles.get(row.symbol);
    const filingEntry = filingsMap?.get(row.symbol);
    const entityText = [
      ...(prof?.materials || []),
      ...(prof?.customers || []),
      ...(prof?.endMarkets || []),
    ].join(' ');
    const prodSegFields = `${prof?.products || ''} ${prof?.segments || ''} ${entityText}`;
    const indNameFields = `${row.name} ${row.industry} ${prof?.theme || ''} ${prof?.concallTheme || ''}`;
    const highFields = `${indNameFields} ${prodSegFields}`;
    const concallDriverText = prof?.concallDrivers || '';
    const epTitleText = prof?.epTitle || '';
    const marketsText = prof?.markets || '';
    const midFields = `${row.sector} ${marketsText} ${concallDriverText} ${epTitleText}`;
    const summaryText = prof?.summary || '';
    const bodyFields = `${summaryText} ${prof?.concallStory || ''} ${prof?.epSummary || ''} ${prof?.epFacts || ''}`;
    const filingText = filingEntry?.text || '';

    // Check negative keywords first (against industry, name, products, segments, theme)
    if (negMatchers.length) {
      const negTarget = `${row.symbol} ${row.name} ${row.industry} ${row.sector} ${prodSegFields} ${prof?.theme || ''}`;
      if (negMatchers.some(nm => testAny(nm.res, negTarget))) {
        filteredOutCount++;
        continue;
      }
    }

    // Check context disambiguation rules (exclude irrelevant industries e.g. Cable/Satellite TV for Power T&D)
    const indPlusSector = `${row.industry} ${row.sector}`;
    const hasIndustryAffinity = activeRules.some(r => r.affinityIndustries.test(indPlusSector));
    const isExcludedIndustry = activeRules.some(r => r.excludeIndustries.test(row.industry));

    let score = 0;
    const hitTerms: string[] = [];
    const hitSources = new Set<string>();
    let hasStrongProfileHit = false;
    let hasIndustryOrNameHit = false;
    let suppressedByContext = false;
    let suppressedByNegFiling = false;
    let filingHitCount = 0;
    let bestFilingSignal: FilingSignalType | null = null;
    let bestFilingHeadline = '';
    let bestFilingRank = -1;
    let freshestAgeDays = 999;
    let profileMentionTotal = 0;
    const matchedSnippets: Array<{ rank: number; ageDays: number; date: string; signalType: FilingSignalType; headline: string; url?: string; source: string }> = [];

    for (const { term, res } of termMatchers) {
      let termHit = false;

      if (prodSegFields && testAny(res, prodSegFields)) {
        const cnt = Math.min(4, countMatches(res, prodSegFields));
        score += 14 + Math.max(0, cnt - 1) * 3;
        profileMentionTotal += cnt;
        termHit = true;
        hasStrongProfileHit = true;
        hitSources.add('Product/Segment');
      }

      if (testAny(res, indNameFields)) {
        // Don't reward Cable/Satellite TV industry name on Power T&D queries
        if (isExcludedIndustry) {
          suppressedByContext = true;
        } else {
          score += 11;
          termHit = true;
          hasIndustryOrNameHit = true;
          hitSources.add('Industry/Name');
        }
      }

      if (testAny(res, midFields)) {
        score += 7;
        termHit = true;
        if (concallDriverText && testAny(res, concallDriverText)) {
          hasStrongProfileHit = true;
          profileMentionTotal += Math.min(3, countMatches(res, concallDriverText));
          hitSources.add('Concall');
        } else if (epTitleText && testAny(res, epTitleText)) {
          hasStrongProfileHit = true;
          hitSources.add('EP Brief');
        } else if (marketsText && testAny(res, marketsText)) {
          hasStrongProfileHit = true;
          hitSources.add('Markets');
        } else if (row.sector && testAny(res, row.sector)) {
          hitSources.add('Sector');
        }
      }

      if (bodyFields && testAny(res, bodyFields)) {
        const cnt = Math.min(4, countMatches(res, bodyFields));
        score += 4 + Math.max(0, cnt - 1) * 2;
        profileMentionTotal += cnt;
        termHit = true;
        hasStrongProfileHit = true;
        if (summaryText && testAny(res, summaryText)) hitSources.add('Dossier');
      }

      // Filing signal-aware scoring (order/capex/commissioning > product > other > routine boilerplate)
      if (filingEntry?.headlines?.length) {
        for (const hl of filingEntry.headlines) {
          if (!testAny(res, hl.lower)) continue;
          // Exclude individual filing headlines that match a negative keyword (e.g. "cable -optical")
          if (negMatchers.length && negMatchers.some(nm => testAny(nm.res, hl.lower))) {
            suppressedByNegFiling = true;
            continue;
          }
          filingHitCount++;
          termHit = true;
          const recencyBoost = hl.ageDays <= 30 ? 4 : (hl.ageDays <= 90 ? 2 : 0);
          let hlWeight = 4;
          let rank = 20;
          if (hl.signalType === 'order_capex') {
            hlWeight = 10 + recencyBoost;
            rank = 100 + recencyBoost;
          } else if (hl.signalType === 'product') {
            hlWeight = 8 + recencyBoost;
            rank = 70 + recencyBoost;
          } else if (hl.signalType === 'routine') {
            hlWeight = 1.5;
            rank = 5;
          } else {
            hlWeight = 4 + Math.round(recencyBoost / 2);
            rank = 30 + recencyBoost;
          }

          if (filingHitCount === 1) {
            score += hlWeight;
          } else if (filingHitCount <= 6) {
            // Repeated mentions bonus (stronger for real order/capex/product filings)
            score += hl.signalType === 'routine' ? 0.5 : (hl.signalType === 'order_capex' ? 4 : 2.5);
          }

          if (rank > bestFilingRank) {
            bestFilingRank = rank;
            bestFilingHeadline = hl.headline;
            bestFilingSignal = hl.signalType;
          }
          if (hl.ageDays < freshestAgeDays) freshestAgeDays = hl.ageDays;
          if (hl.signalType !== 'routine' && !matchedSnippets.some(s => s.headline === hl.headline)) {
            matchedSnippets.push({
              rank,
              ageDays: hl.ageDays,
              date: hl.date,
              signalType: hl.signalType,
              headline: hl.headline,
              url: hl.url,
              source: hl.source,
            });
          }
        }
        if (bestFilingSignal === 'order_capex') hitSources.add('Order/Capex');
        else if (bestFilingSignal === 'product') hitSources.add('Product Filing');
        else if (bestFilingSignal === 'routine') hitSources.add('Routine Filing');
        else if (bestFilingSignal === 'news') hitSources.add('News');
        else if (bestFilingSignal === 'event') hitSources.add('Event');
        else if (filingHitCount > 0) hitSources.add('Filing');
      } else if (filingText && testAny(res, filingText)) {
        if (negMatchers.length && negMatchers.some(nm => testAny(nm.res, filingText))) {
          suppressedByNegFiling = true;
        } else {
          score += 4;
          filingHitCount++;
          termHit = true;
          hitSources.add('Filing');
        }
      }

      if (termHit) hitTerms.push(term);
    }

    if (score <= 0) {
      if (suppressedByContext || suppressedByNegFiling) filteredOutCount++;
      continue;
    }

    // Smart noise filtering
    if (smartFilter) {
      // 1) Exclude mismatched industries unless they actually have a strong product/segment profile hit
      if (isExcludedIndustry && !hasStrongProfileHit) {
        filteredOutCount++;
        continue;
      }
      // 2) Exclude stocks whose ONLY match is a single routine boilerplate filing (Financial Results, ESOP, Board Meeting)
      //    with zero industry/profile affinity (e.g. WSTCSTPAPR results headline mentioning optical cable)
      const isOnlyRoutineFiling =
        !hasStrongProfileHit &&
        !hasIndustryOrNameHit &&
        filingHitCount === 1 &&
        bestFilingSignal === 'routine';
      if (isOnlyRoutineFiling && !hasIndustryAffinity) {
        filteredOutCount++;
        continue;
      }
    }

    // Industry/context affinity bonus (boosts genuine sector & pick-and-shovel suppliers)
    if (hasIndustryAffinity && (hasStrongProfileHit || hasIndustryOrNameHit || filingHitCount > 0)) {
      score += 6;
    }
    // Bonus for matching multiple distinct terms; boost full-token AND matches and exact phrases highest
    score += (hitTerms.length - 1) * 5;
    if (baseTerms.length >= 2) {
      const allBaseHit = baseTerms.every(bt => hitTerms.includes(bt));
      if (allBaseHit) score += 12;
      if (exactPhraseRes.length) {
        const fullHay = `${row.name} ${row.industry} ${prodSegFields} ${bodyFields} ${filingText}`;
        if (exactPhraseRes.some(re => re.test(fullHay))) score += 8;
      }
    }
    // Small cap on repeated profile mentions so deep profiles rank ahead of incidental hits
    if (profileMentionTotal >= 3) score += 2;

    // Compute grounded enrichment fields (zero fabricated percentages!)
    if (prof?.hasWebEnriched) hitSources.add('Web');
    const sourceList = Array.from(hitSources).slice(0, 4);
    const hasCoreProdHit = hitSources.has('Product/Segment');
    const hasIndNameHit = hitSources.has('Industry/Name');
    const hasProdMatch = hasCoreProdHit || hasIndNameHit;
    const hasCatalystMatch = bestFilingSignal === 'order_capex' || bestFilingSignal === 'product';
    const hasDirectMatch =
      hasCoreProdHit ||
      hasIndNameHit ||
      (hasCatalystMatch && filingHitCount >= 2);
    const exposureType: 'direct' | 'indirect' | 'incidental' =
      hasDirectMatch
        ? 'direct'
        : hasCatalystMatch || hitSources.has('Markets') || hitSources.has('Concall') || hitSources.has('EP Brief')
          ? 'indirect'
          : 'incidental';

    const bestMix = (prof?.revenueMixHints || []).find(h => h.sharePct != null) || (prof?.revenueMixHints || [])[0] || null;
    const revenueMixLabel = bestMix
      ? (bestMix.sharePct != null ? `${bestMix.segment} ~${bestMix.sharePct}%` : `${bestMix.segment} (unquantified)`)
      : 'Unquantified';

    // Deterministic confidence score (0–100) from source authority, specificity, recency & multi-source confirmation
    let confPts = 28;
    if (prof?.hasRichProfile) confPts += 18;
    if (prof?.hasWebEnriched && (prof.citations?.length || 0) > 0) confPts += 12;
    if (hasProdMatch) confPts += 14;
    if (hasCatalystMatch) confPts += 10;
    if (hasIndustryAffinity) confPts += 8;
    if (sourceList.length >= 2) confPts += Math.min(12, (sourceList.length - 1) * 5);
    if (freshestAgeDays <= 30) confPts += 8;
    else if (freshestAgeDays <= 90) confPts += 4;
    if (bestFilingSignal === 'routine' && !prof?.hasRichProfile && !hasProdMatch) confPts -= 18;
    const confidenceScore = Math.max(15, Math.min(98, Math.round(confPts)));
    const confidenceTier: 'High' | 'Medium' | 'Low' =
      confidenceScore >= 72 ? 'High' : confidenceScore >= 48 ? 'Medium' : 'Low';

    // Freshness label from newest matched filing/news OR enriched profile timestamp
    if (prof?.enrichedAt) {
      const eMs = Date.parse(prof.enrichedAt);
      if (Number.isFinite(eMs)) {
        const eAge = Math.max(0, Math.round((Date.now() - eMs) / 86400_000));
        if (eAge < freshestAgeDays) freshestAgeDays = eAge;
      }
    }
    const freshnessLabel =
      freshestAgeDays < 999
        ? (freshestAgeDays === 0 ? 'Today' : freshestAgeDays <= 60 ? `${freshestAgeDays}d ago` : `${Math.round(freshestAgeDays / 30)}mo ago`)
        : (prof?.hasRichProfile ? 'Cached' : 'Industry only');

    const catalystSnippets = matchedSnippets
      .sort((a, b) => b.rank - a.rank || a.ageDays - b.ageDays)
      .slice(0, 2)
      .map(({ date, signalType, headline, url, source }) => ({ date, signalType, headline, url, source }));

    const profileStatus: 'rich' | 'partial' | 'missing' =
      prof?.hasWebEnriched || (prof?.products && prof?.summary)
        ? 'rich'
        : prof?.hasRichProfile || prof?.products || prof?.segments
          ? 'partial'
          : 'missing';

    row.matchScore = Math.round(score * 10) / 10;
    row.matchedTerms = hitTerms;
    row.matchSource = sourceList.slice(0, 2).join(', ') || 'Universe';
    row.sourceList = sourceList;
    row.bestFilingSignal = bestFilingSignal;
    row.filingHitCount = filingHitCount;
    row.exposureType = exposureType;
    row.revenueMixLabel = revenueMixLabel;
    row.revenueMixHints = prof?.revenueMixHints || [];
    row.confidenceScore = confidenceScore;
    row.confidenceTier = confidenceTier;
    row.freshnessLabel = freshnessLabel;
    row.entityChips = {
      materials: (prof?.materials || []).slice(0, 4),
      customers: (prof?.customers || []).slice(0, 3),
      endMarkets: (prof?.endMarkets || []).slice(0, 4),
    };
    row.catalystSnippets = catalystSnippets;
    row.profileStatus = profileStatus;
    row.citations = prof?.citations || [];
    row.valueChainRole = prof?.valueChainRole || 'unknown';
    // Prefer the highest-signal matching filing headline (e.g. Order Win / Capex) when no rich profile snippet exists
    if (!row.productsSnippet && bestFilingHeadline) {
      row.productsSnippet = bestFilingHeadline;
    } else if (bestFilingSignal === 'order_capex' && bestFilingHeadline && !prof?.hasRichProfile) {
      row.productsSnippet = bestFilingHeadline;
    }
    matched.push(row);
  }

  const leaders = matched
    .filter(s => s.isSurging)
    .sort((a, b) => (b.matchScore! - a.matchScore!) || (b.triggerCount - a.triggerCount) || ((b.ret1m ?? -999) - (a.ret1m ?? -999)))
    .slice(0, 25);

  const secondOrder = matched
    .filter(s => !s.isSurging)
    .sort((a, b) => (b.matchScore! - a.matchScore!) || (b.rvol - a.rvol) || ((a.ret1m ?? 0) - (b.ret1m ?? 0)))
    .slice(0, 35);

  const missingProfileCount = [...leaders, ...secondOrder].filter(s => s.profileStatus !== 'rich').length;

  return {
    query,
    terms,
    extraTerms: extraClean,
    excludeTerms: negativeTerms,
    smartFilter,
    filteredOutCount,
    appliedAutoExcludes,
    matchedCount: matched.length,
    indexedProfilesCount,
    indexedWebProfilesCount,
    indexedFilingsCompanies,
    indexedFilingsRecords,
    indexedNewsEventsCompanies,
    indexedEventsRecords,
    missingProfileCount,
    leaders,
    secondOrder,
  };
}

export async function searchThemeRadarProductsHybrid(
  universe: any[],
  query: string,
  excludeSymbols: string[] = [],
  filingCorpus?: Map<string, any>,
  options?: { excludeTerms?: string[]; smartFilter?: boolean; extraTerms?: string[] }
): Promise<ThemeRadarSearchResult> {
  const base = searchThemeRadarProducts(universe, query, excludeSymbols, filingCorpus, options);
  const q = String(query || '').trim();
  if (!q) return base;

  try {
    const hybrid = await hybridSearchThemeProfiles(q, {
      limit: 80,
      extraTerms: options?.extraTerms,
      excludeTerms: options?.excludeTerms,
    });
    if (!hybrid.hits.length) {
      return {
        ...base,
        hybridMode: hybrid.hybridMode,
        embedModel: hybrid.embedModel,
        searchDurationMs: hybrid.durationMs,
      };
    }

    const profiles = getLocalProfiles();
    const triggersMap = buildTriggerMap(30);
    const excludeSet = new Set(excludeSymbols.map(normSym));

    const rowBySym = new Map<string, ThemeRadarStockRow>();
    for (const r of [...base.leaders, ...base.secondOrder]) rowBySym.set(normSym(r.symbol), r);

    const uniBySym = new Map<string, any>();
    for (const raw of universe || []) {
      const sym = normSym(raw?.ticker || raw?.symbol);
      if (sym && !uniBySym.has(sym)) uniBySym.set(sym, raw);
    }

    for (const h of hybrid.hits) {
      if (excludeSet.has(h.symbol)) continue;
      let row = rowBySym.get(h.symbol);
      if (!row) {
        const rawU = uniBySym.get(h.symbol);
        if (!rawU) continue;
        const built = buildStockRow(rawU, profiles, triggersMap);
        if (!built) continue;
        row = built;
        row.matchSource = 'Hybrid RRF';
        row.sourceList = ['Hybrid RRF'];
        row.productsSnippet = h.products.join(', ').slice(0, 140) || row.productsSnippet;
        row.entityChips = {
          materials: h.rawMaterials.slice(0, 4),
          customers: [],
          endMarkets: h.endMarkets.slice(0, 4),
        };
        row.citations = h.citations || [];
        row.profileStatus = h.products.length ? 'rich' : 'partial';
        rowBySym.set(h.symbol, row);
      }
      const rrfBoost = Math.round(h.rrfScore * 1600 * 10) / 10;
      row.matchScore = Math.round(((row.matchScore || 0) * 0.45 + rrfBoost) * 10) / 10;
      (row as any).rrfScore = h.rrfScore;
      (row as any).vecScore = h.vecScore;
      (row as any).lexScore = h.lexScore;
      (row as any).vecRank = h.vecRank;
      (row as any).lexRank = h.lexRank;
      if (h.products.length && (!row.productsSnippet || row.productsSnippet.length < 16)) {
        row.productsSnippet = h.products.join(', ').slice(0, 140);
      }
    }

    const allRows = Array.from(rowBySym.values()).sort(
      (a, b) =>
        ((b.matchScore || 0) - (a.matchScore || 0)) ||
        (((b as any).rrfScore || 0) - ((a as any).rrfScore || 0)) ||
        (b.triggerCount - a.triggerCount)
    );

    const leaders = allRows.filter(s => s.isSurging).slice(0, 25);
    const secondOrder = allRows.filter(s => !s.isSurging).slice(0, 35);
    const missingProfileCount = [...leaders, ...secondOrder].filter(s => s.profileStatus !== 'rich').length;

    return {
      ...base,
      matchedCount: allRows.length,
      missingProfileCount,
      leaders,
      secondOrder,
      hybridMode: hybrid.hybridMode,
      embedModel: hybrid.embedModel,
      searchDurationMs: hybrid.durationMs,
    };
  } catch (err: any) {
    console.info('[Theme Radar Hybrid Search] Fallback to lexical:', err?.message || err);
    return base;
  }
}

/**
 * Computes real 10D/20D price range compression ("base tightness") from bounded indexed DailyBar rows.
 * Used to surface coiled, unextended 2nd-order sympathy setups ready for breakout.
 */
export async function enrichFinderWithTightness(
  result: ThemeRadarSearchResult
): Promise<ThemeRadarSearchResult> {
  const allRows = [...(result.leaders || []), ...(result.secondOrder || [])];
  const syms = Array.from(new Set(allRows.map(r => normSym(r.symbol)).filter(Boolean))).slice(0, 70);
  if (!syms.length) return result;

  try {
    const corpus = await loadThemeCorpusMatrix({ force: false });
    const statsMap = getTightnessMapFromCorpus(corpus, syms);

    const apply = (row: ThemeRadarStockRow): ThemeRadarStockRow => {
      const st = statsMap.get(normSym(row.symbol));
      if (!st) return row;
      return { ...row, ...st };
    };

    return {
      ...result,
      leaders: (result.leaders || []).map(apply),
      secondOrder: (result.secondOrder || []).map(apply),
    };
  } catch (err: any) {
    console.info('[Theme Radar Tightness] Skipped:', err?.message || err);
    return result;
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

const THEME_NAME_SCHEMA: JsonSchemaSpec = {
  name: 'theme_radar_name',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['theme_label', 'thesis', 'catalyst_drivers', 'value_chain_keywords', 'indirect_plays_hint'],
    properties: {
      theme_label: { type: 'string' },
      thesis: { type: 'string' },
      catalyst_drivers: { type: 'array', items: { type: 'string' } },
      value_chain_keywords: { type: 'array', items: { type: 'string' } },
      indirect_plays_hint: { type: 'string' },
    },
  },
};

const SUPPLY_CHAIN_SCHEMA: JsonSchemaSpec = {
  name: 'theme_radar_supply_chain',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['leader_role', 'core_products', 'upstream_inputs', 'component_keywords', 'end_markets', 'indirect_thesis'],
    properties: {
      leader_role: { type: 'string' },
      core_products: { type: 'array', items: { type: 'string' } },
      upstream_inputs: { type: 'array', items: { type: 'string' } },
      component_keywords: { type: 'array', items: { type: 'string' } },
      end_markets: { type: 'array', items: { type: 'string' } },
      indirect_thesis: { type: 'string' },
    },
  },
};

async function callThemeRadarModel(
  systemInstruction: string,
  prompt: string,
  jsonSchema?: JsonSchemaSpec,
  label = 'theme-radar'
): Promise<{ parsed: any; rawText: string; modelUsed: string; provider: 'nim' | 'gemini' }> {
  const res = await callStructuredJson({
    systemInstruction,
    prompt,
    jsonSchema,
    maxTokens: 1800,
    temperature: 0.15,
    timeoutMs: 60_000,
    idleTimeoutMs: 30_000,
    label,
  });
  return { parsed: res.parsed, rawText: res.rawText, modelUsed: res.modelUsed, provider: res.provider };
}

export async function runAiThemeName(params: {
  groupId: string;
  groupName: string;
  parentSector: string;
  metricsSummary: string;
  constituents: Array<{ symbol: string; name: string; ret1m: number | null; triggers: string[]; snippet: string }>;
  forceRefresh?: boolean;
}): Promise<ThemeRadarAiNameResult> {
  ensureAiCacheLoaded();
  const key = params.groupId || slugGroupId(params.groupName);
  if (!params.forceRefresh) {
    const cached = aiStore.themeNames[key];
    if (cached && Date.now() - cached.ts < AI_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const flightKey = `name:${key}`;
  if (aiInFlight.has(flightKey) && !params.forceRefresh) {
    return aiInFlight.get(flightKey)!;
  }

  const task = (async (): Promise<ThemeRadarAiNameResult> => {
    const stocksList = params.constituents.slice(0, 12).map(s =>
      `- ${s.symbol} (${s.name}): 1M=${s.ret1m != null ? `${s.ret1m >= 0 ? '+' : ''}${s.ret1m}%` : 'N/A'}${s.triggers.length ? ` [${s.triggers.join(',')}]` : ''}${s.snippet ? ` — ${s.snippet}` : ''}`
    ).join('\n');

    const sys = 'You are an institutional Indian equities strategist identifying emerging cross-industry themes and value-chain beneficiaries. Be crisp, factual, and zero fluff. Output valid JSON only.';
    const prompt = `Identify the underlying market theme driving this Indian NSE sub-industry group right now and suggest concrete product/value-chain keywords to find indirect (2nd-order) beneficiaries.

GROUP: ${params.groupName} (Parent Sector: ${params.parentSector})
METRICS: ${params.metricsSummary}
TOP CONSTITUENTS:
${stocksList}

Return ONLY valid JSON:
{
  "theme_label": "Crisp 3-6 word market theme name (e.g. Grid Capex & Transformer Upcycle)",
  "thesis": "2 sharp sentences explaining what demand/policy/cycle driver is connecting these stocks and whether participation looks early or stretched",
  "catalyst_drivers": ["3 concise demand/catalyst bullets"],
  "value_chain_keywords": ["6-8 concrete product, input, or end-market search keywords (1-2 words each, e.g. transformer, switchgear, hvdc, copper, cable, coolant)"],
  "indirect_plays_hint": "1 sentence explaining which 2nd-order industries/products typically benefit next"
}`;

    const res = await callThemeRadarModel(sys, prompt, THEME_NAME_SCHEMA, 'theme-name');
    const parsed = res.parsed;

    const out: ThemeRadarAiNameResult = {
      groupId: key,
      groupName: params.groupName,
      theme_label: String(parsed.theme_label || params.groupName).trim().slice(0, 90),
      thesis: String(parsed.thesis || '').trim().slice(0, 600),
      catalyst_drivers: Array.isArray(parsed.catalyst_drivers)
        ? parsed.catalyst_drivers.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 4)
        : [],
      value_chain_keywords: Array.isArray(parsed.value_chain_keywords)
        ? parsed.value_chain_keywords.map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => x.length >= 2).slice(0, 8)
        : [],
      indirect_plays_hint: String(parsed.indirect_plays_hint || '').trim().slice(0, 320),
      model_used: res.modelUsed,
      provider: res.provider,
      generated_at: new Date().toISOString(),
    };

    aiStore.themeNames[key] = { ts: Date.now(), data: out };
    scheduleAiFlush();
    return out;
  })();

  aiInFlight.set(flightKey, task);
  try {
    return await task;
  } finally {
    aiInFlight.delete(flightKey);
  }
}

export async function runAiSupplyChainMap(params: {
  symbol: string;
  universe: any[];
  forceRefresh?: boolean;
}): Promise<ThemeRadarSupplyChainResult> {
  ensureAiCacheLoaded();
  const sym = normSym(params.symbol);
  if (!sym) {
    const err: any = new Error('Valid stock symbol is required');
    err.statusCode = 400;
    throw err;
  }

  if (!params.forceRefresh) {
    const cached = aiStore.supplyChains[sym];
    if (cached && Date.now() - cached.ts < AI_CACHE_TTL_MS) {
      const kw = buildSupplyChainSearchQuery(cached.data);
      const filingCorpus = await getRecentFilingCorpus();
      const rawMatches = searchThemeRadarProducts(params.universe, kw, [sym], filingCorpus);
      return {
        ...cached.data,
        matches: await enrichFinderWithTightness(rawMatches),
      };
    }
  }

  const flightKey = `sc:${sym}`;
  if (aiInFlight.has(flightKey) && !params.forceRefresh) {
    return aiInFlight.get(flightKey)!;
  }

  const task = (async (): Promise<ThemeRadarSupplyChainResult> => {
    const profiles = getLocalProfiles();
    let prof = profiles.get(sym);
    const stockRow = (params.universe || []).find((u: any) => normSym(u?.ticker || u?.symbol) === sym);

    let hasDossier = Boolean(prof?.hasRichProfile);
    let liveDossierFetched = false;
    let pdfCorpusText = '';
    let pdfPagesRead = 0;
    let pdfSources: Array<{ label: string; kind: string; pagesRead: number }> = [];

    // Live dossier + filing/concall PDF lookup when the ticker has no cached rich profile (or force refresh)
    if (!hasDossier || params.forceRefresh) {
      let liveDossier: any = null;
      try {
        liveDossier = await withTimeout(getChartFundamentalDossier(sym), 12_000, 'Dossier fetch timed out');
        if (liveDossier) {
          liveDossierFetched = true;
          localProfilesCache = null; // allow future searches to pick up newly cached profile
          prof = getLocalProfiles().get(sym) || prof;
          hasDossier = Boolean(
            liveDossier?.companyProfile?.products ||
            liveDossier?.companyProfile?.segments ||
            liveDossier?.description ||
            prof?.hasRichProfile
          );
        }
      } catch (e: any) {
        console.info(`[Theme Radar Live Dossier] ${sym} skipped:`, e?.message || e);
      }

      // Build PDF candidates from live dossier concallLinks + recent filings + PostgreSQL CorporateEvent rawUrls
      const candidates: ConcallPdfCandidate[] = [];
      const pushCand = (url: string, label: string, kind: ConcallPdfCandidate['kind'], quarter = '') => {
        const u = String(url || '').trim();
        if (!u || !/^https?:\/\//i.test(u)) return;
        if (candidates.some(c => c.url === u)) return;
        candidates.push({ url: u, label: String(label || kind).slice(0, 90), kind, quarter });
      };

      if (Array.isArray(liveDossier?.concallLinks)) {
        for (const lk of liveDossier.concallLinks.slice(0, 4)) {
          if (lk?.transcriptUrl) pushCand(lk.transcriptUrl, `${lk.period || 'Latest'} Transcript`, 'transcript', lk.period || '');
          if (lk?.pptUrl) pushCand(lk.pptUrl, `${lk.period || 'Latest'} Presentation`, 'presentation', lk.period || '');
          if (lk?.url && !lk?.transcriptUrl && !lk?.pptUrl) pushCand(lk.url, lk.label || `${lk.period || 'Latest'} Call`, 'transcript', lk.period || '');
        }
      }
      if (Array.isArray(liveDossier?.filings)) {
        for (const f of liveDossier.filings.slice(0, 4)) {
          if (f?.url && /\.pdf/i.test(f.url)) pushCand(f.url, f.headline || f.title || 'Exchange Filing', 'filing', f.date || '');
        }
      }
      if (candidates.length < 2) {
        try {
          const evs = await prisma.corporateEvent.findMany({
            where: { symbol: sym, rawUrl: { not: null } },
            select: { eventDate: true, headline: true, rawUrl: true },
            orderBy: { eventDate: 'desc' },
            take: 5,
          });
          for (const ev of evs) {
            if (ev.rawUrl && /\.pdf/i.test(ev.rawUrl)) {
              pushCand(ev.rawUrl, ev.headline || 'Corporate Filing', 'filing', ev.eventDate || '');
            }
          }
        } catch {
          // ignore DB error
        }
      }

      if (candidates.length > 0) {
        try {
          const corpus = await fetchAndExtractConcallPdfs(candidates, {
            maxSources: 1,
            maxTotalChars: 14_000,
            overallDeadlineMs: 14_000,
          });
          if (corpus?.combinedText && corpus.combinedText.length > 200) {
            pdfCorpusText = corpus.combinedText.slice(0, 10_000);
            pdfPagesRead = corpus.totalPagesSelected || 0;
            pdfSources = (corpus.sources || []).map(s => ({
              label: s.label,
              kind: s.kind,
              pagesRead: s.pagesSelected || s.pageCount || 0,
            }));
          }
        } catch (pdfErr: any) {
          console.info(`[Theme Radar Live PDF] ${sym} skipped:`, pdfErr?.message || pdfErr);
        }
      }
    }

    const pdfBacked = pdfCorpusText.length > 200;
    const contextLines = [
      `Symbol: NSE:${sym}`,
      `Name: ${stockRow?.name || sym}`,
      `Sector / Industry: ${stockRow?.sector || 'Unknown'} / ${stockRow?.industry || 'Unknown'}`,
      prof?.theme ? `Sub-Theme: ${prof.theme}` : '',
      prof?.products ? `Products: ${prof.products}` : '',
      prof?.segments ? `Segments: ${prof.segments}` : '',
      prof?.markets ? `Markets: ${prof.markets}` : '',
      prof?.concallTheme ? `Active Concall Theme: ${prof.concallTheme}` : '',
      prof?.concallDrivers ? `Growth Drivers / Capex: ${prof.concallDrivers.slice(0, 600)}` : '',
      prof?.epTitle ? `Latest EP Event: ${prof.epTitle} — ${prof.epSummary.slice(0, 350)}` : '',
      prof?.summary ? `Overview: ${prof.summary.slice(0, 500)}` : '',
      pdfBacked ? `\nEXTRACTED FILING / CONCALL PDF EXCERPT:\n${pdfCorpusText.slice(0, 8500)}` : '',
    ].filter(Boolean).join('\n');

    const sys = 'You are an institutional Indian supply-chain analyst. Given a surging NSE stock and any attached filing/concall PDF excerpt, identify its upstream inputs, critical components, specialty chemicals/materials, and adjacent end-markets so investors can locate indirect 2nd-order Indian listed beneficiaries. Output valid JSON only.';
    const prompt = `Map the value chain & 2nd-order indirect beneficiaries for NSE:${sym}.

COMPANY DATA:
${contextLines}

Return ONLY valid JSON:
{
  "leader_role": "Short 4-8 word role in value chain (e.g. Power Transformer & Switchgear OEM)",
  "core_products": ["3-5 core products or services"],
  "upstream_inputs": ["4-6 concise 1-2 word raw materials, specialty chemicals, or inputs needed (e.g. copper, transformer oil, crgo, resin, silica, titanium)"],
  "component_keywords": ["4-6 concise 1-2 word searchable terms for Indian-listed supplier components/sub-systems (e.g. cable, bushing, insulator, switchgear, radar, avionics, pcb)"],
  "end_markets": ["3-5 industry/application end-markets driving demand (e.g. data center, grid, railway, solar, defense, cold chain, aquaculture) — do NOT list countries or regions like USA, EU, Japan, or India"],
  "indirect_thesis": "2 crisp sentences explaining where second-order earnings leverage flows next in India when this company surges"
}`;

    const res = await callThemeRadarModel(sys, prompt, SUPPLY_CHAIN_SCHEMA, 'supply-chain');
    const parsed = res.parsed;

    const sourceNote = pdfBacked
      ? `Grounded in live ${pdfSources[0]?.label || 'filing/concall PDF'} (${pdfPagesRead} pages read)${liveDossierFetched ? ' + live dossier' : ''} for ${sym}.`
      : hasDossier
      ? `Grounded in ${liveDossierFetched ? 'live' : 'cached'} company profile / concall / EP brief for ${sym}.`
      : `No PDF or dossier available yet for ${sym}; mapped from NSE sector/industry metadata.`;

    const baseData: Omit<ThemeRadarSupplyChainResult, 'matches'> = {
      symbol: sym,
      leader_role: String(parsed.leader_role || stockRow?.industry || sym).trim().slice(0, 100),
      core_products: Array.isArray(parsed.core_products) ? parsed.core_products.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 5) : [],
      upstream_inputs: Array.isArray(parsed.upstream_inputs) ? parsed.upstream_inputs.map((x: any) => String(x || '').trim().toLowerCase()).filter(Boolean).slice(0, 6) : [],
      component_keywords: Array.isArray(parsed.component_keywords) ? parsed.component_keywords.map((x: any) => String(x || '').trim().toLowerCase()).filter(Boolean).slice(0, 6) : [],
      end_markets: Array.isArray(parsed.end_markets) ? parsed.end_markets.map((x: any) => String(x || '').trim().toLowerCase()).filter(Boolean).slice(0, 5) : [],
      indirect_thesis: String(parsed.indirect_thesis || '').trim().slice(0, 500),
      source_note: sourceNote,
      pdfBacked,
      pdfPagesRead,
      pdfSources,
      model_used: res.modelUsed,
      provider: res.provider,
      generated_at: new Date().toISOString(),
    };

    aiStore.supplyChains[sym] = { ts: Date.now(), data: baseData };
    scheduleAiFlush();

    const combinedQuery = buildSupplyChainSearchQuery(baseData);
    const filingCorpus = await getRecentFilingCorpus();
    const rawMatches = searchThemeRadarProducts(params.universe, combinedQuery, [sym], filingCorpus);
    const matches = await enrichFinderWithTightness(rawMatches);
    return { ...baseData, matches };
  })();

  aiInFlight.set(flightKey, task);
  try {
    return await task;
  } finally {
    aiInFlight.delete(flightKey);
  }
}
