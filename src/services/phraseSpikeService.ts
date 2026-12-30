/**
 * Theme Phrase Spike Detector Service
 *
 * Counts distinct companies mentioning catalyst/theme phrases across:
 *   1. CorporateEvent filings (PostgreSQL, full 6-8 month historical baseline)
 *   2. Newsdesk articles (local SQLite data/newsdesk.db — corroborating live media breadth)
 *   3. Cached AI Concall Audits (data/ai_concall_audit_cache.json)
 *   4. Cached EP Event Briefs (data/ep_event_brief_cache.json)
 *
 * Cross-checks every phrase against live price action (avg/median 1M return & % above 50 DMA)
 * to separate real institutional themes from one-off hype. Provides on-demand 7-day cached AI
 * narrative synthesis (Nemotron -> Gemini pipeline).
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';
import { getRecentArticles } from './newsdesk/db.js';
import { callStructuredJson } from './aiStructuredClient.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';
import { computeLocalSemanticVector, cosineSimilarity } from './embeddingClient.js';
import { computeMonroeBurstZ } from './themeScoringEngine.js';

export type PhraseVerdict = 'Confirmed Theme' | 'Early Watch' | 'Hype / Fade' | 'Quiet / Cooling';
export type PhraseWindowDays = 30 | 60;

export interface PhraseEvidenceSnippet {
  symbol: string;
  date: string;
  source: 'Filing' | 'News' | 'Concall' | 'EP Brief';
  text: string;
  ret1m: number | null;
}

export interface PhraseMentionedStock {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  close: number | null;
  ret1m: number | null;
  ret3m: number | null;
  above50Dma: boolean | null;
  rvol: number | null;
  sources: Array<'Filing' | 'News' | 'Concall' | 'EP Brief'>;
  recentCount: number;
  latestDate: string;
  latestSnippet: string;
}

export interface PhraseSpikeAiBrief {
  phraseId: string;
  verdict_headline: string;
  is_real_theme: 'Real Theme' | 'Early Catalyst' | 'Narrative Hype' | 'Mixed';
  why_now: string;
  risk_to_watch: string;
  related_keywords: string[];
  model_used: string;
  provider: 'nim' | 'gemini';
  generated_at: string;
}

export interface PhraseSpikeEntry {
  id: string;
  label: string;
  category: string;
  searchQuery: string;
  verdict: PhraseVerdict;
  velocityScore: number;
  spikeRatio: number | null; // Filings-anchored recent monthly rate / baseline monthly rate
  recentFilingCos: number;
  priorFilingCos: number;
  recentMonthlyFilingRate: number;
  baselineMonthlyFilingRate: number;
  recentNewsCos: number;
  recentNewsArticles: number;
  recentAuditCos: number;
  v2CatalystCos?: number;
  v2CatalystCount?: number;
  totalRecentCos: number;
  tier?: 'curated' | 'emergent';
  zBurst?: number | null;
  crossSourceCount: number;
  avgRet1m: number | null;
  medianRet1m: number | null;
  avgRet3m: number | null;
  pctAbove50Dma: number | null;
  pctPositive1m: number | null;
  topStocks: PhraseMentionedStock[];
  recentSnippets: PhraseEvidenceSnippet[];
  aiBrief: PhraseSpikeAiBrief | null;
}

export interface PhraseSpikeResult {
  windowDays: PhraseWindowDays;
  baselineDays: number;
  kpis: {
    confirmedThemes: number;
    earlyWatchCount: number;
    hypeFadeCount: number;
    filingsScanned: number;
    newsArticlesScanned: number;
    auditsScanned: number;
    v2CatalystsScanned?: number;
    emergentThemesCount?: number;
    phrasesTracked: number;
  };
  categories: string[];
  spikes: PhraseSpikeEntry[];
  computedAt: string;
  cacheHit: boolean;
}

interface PhraseDef {
  id: string;
  label: string;
  category: string;
  searchQuery: string;
  regex: RegExp;
}

interface TextDoc {
  symbol: string;
  dateMs: number;
  dateStr: string;
  source: 'Filing' | 'News' | 'Concall' | 'EP Brief';
  weight?: number;
  isV2Catalyst?: boolean;
  text: string;
}

export const INDEX_TICKERS = new Set([
  'NIFTY', 'NIFTY50', 'NIFTY100', 'NIFTY200', 'NIFTY500', 'BANKNIFTY', 'FINNIFTY',
  'MIDCPNIFTY', 'SENSEX', 'NSEBANK', 'NSEI', 'BSESN', 'CNXSMALLCAP', 'CNXMIDCAP',
]);

const EXCHANGE_LISTING_CTX_RE = /\b(on|at|with|listed\s+on|filed\s+with|submitted\s+to|informed|to)\s+(the\s+)?(bse|nse)\b|\bbse\s*[,/&]\s*nse\b|\bnse\s*[,/&]\s*bse\b|\b(bse|nse)\s*(limited|ltd\.?|india)\s*(and|,|&)\s*(nse|bse)\b/gi;

const SCREENER_UI_CHROME_RE = /\b(transcript|ai\s+summary|summary\s+ppt|ppt|rec|audio|webcast|recording|concall|investor\s+presentation|press\s+release|financial\s+results|earnings\s+call|analyst\s+meet)\b/gi;
const SCREENER_DATE_PREFIX_RE = /\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\b/gi;

/**
 * Strips Screener.in UI chrome buttons ("Transcript", "AI Summary", "Summary PPT", "PPT", "REC")
 * and leading day+month date prefixes before emergent n-gram/acronym extraction.
 */
export function stripScreenerChrome(text: string): string {
  return String(text || '')
    .replace(SCREENER_UI_CHROME_RE, ' ')
    .replace(SCREENER_DATE_PREFIX_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true when an exchange ticker ("BSE" / "NSE") appears solely inside exchange-listing
 * boilerplate ("listed on BSE, NSE", "filed with BSE", etc.) rather than as the subject company.
 */
export function isExchangeListingContext(symbol: string, text: string): boolean {
  const sym = normSym(symbol);
  if (sym !== 'BSE' && sym !== 'NSE') return false;
  const raw = String(text || '');
  if (!raw) return false;
  if (!EXCHANGE_LISTING_CTX_RE.test(raw)) {
    EXCHANGE_LISTING_CTX_RE.lastIndex = 0;
    return false;
  }
  EXCHANGE_LISTING_CTX_RE.lastIndex = 0;
  const stripped = raw.replace(EXCHANGE_LISTING_CTX_RE, ' ');
  return !new RegExp(`\\b${sym}\\b`, 'i').test(stripped);
}

/**
 * Post-LLM deduplication for emergent spikes: merges any two entries sharing the same normalized
 * label OR having >= 0.70 Jaccard overlap on their matched symbol lists, keeping the higher zBurst.
 */
export function dedupeEmergentSpikesPostLlm<T extends {
  id: string;
  label: string;
  zBurst?: number | null;
  matchedSymbols: string[];
}>(items: T[]): T[] {
  const sorted = [...items].sort((a, b) => (b.zBurst ?? 0) - (a.zBurst ?? 0));
  const kept: T[] = [];
  const normLbl = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const symJaccard = (a: string[], b: string[]): number => {
    const sa = new Set(a);
    const sb = new Set(b);
    if (!sa.size || !sb.size) return 0;
    let inter = 0;
    for (const x of sa) if (sb.has(x)) inter++;
    return inter / (sa.size + sb.size - inter);
  };
  for (const cand of sorted) {
    const cl = normLbl(cand.label);
    const dup = kept.some(k => {
      if (cl && cl === normLbl(k.label)) return true;
      return symJaccard(k.matchedSymbols, cand.matchedSymbols) >= 0.7;
    });
    if (!dup) kept.push(cand);
  }
  return kept;
}

export function invalidatePhraseSpikeCache(clearEmergentDiskCache = false): void {
  resultCache.clear();
  if (clearEmergentDiskCache) {
    try {
      const p = getEmergentCachePath();
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch { /* non-fatal */ }
  }
}

const EMERGENT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const EMERGENT_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'across', 'their', 'limited', 'india',
  'ltd', 'pvt', 'company', 'companies', 'inc', 'corp', 'also', 'such', 'other', 'has', 'have', 'had',
  'will', 'was', 'were', 'are', 'its', 'our', 'your', 'about', 'after', 'before', 'under', 'over',
  'between', 'during', 'through', 'per', 'via', 'not', 'but', 'all', 'any', 'new', 'more', 'most',
  'high', 'low', 'top', 'year', 'years', 'quarter', 'month', 'months', 'days', 'day', 'date',
  'board', 'meeting', 'outcome', 'intimation', 'regulation', 'regulatory', 'action', 'penalty', 'tax',
  'sebi', 'nse', 'bse', 'nifty', 'sensex', 'banknifty', 'stock', 'exchange',
  'shares', 'equity', 'share', 'results', 'financial', 'unaudited', 'audited', 'standalone', 'consolidated',
  'ended', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'crore', 'lakh', 'million', 'billion', 'percent', 'rs', 'inr', 'usd',
  'window', 'trading', 'closure', 'dividend', 'record', 'allotment', 'postal', 'ballot', 'agm', 'egm',
  'general', 'annual', 'report', 'press', 'release', 'investor', 'presentation', 'transcript', 'call',
  'rec', 'ppt', 'pdf', 'summary', 'notes', 'audio', 'webcast', 'recording', 'concall',
  'earnings', 'filing', 'disclosure', 'announcement', 'update', 'updates', 'listing', 'obligations',
  'requirements', 'pursuant', 'submitted', 'submission', 'copy', 'attached', 'herewith', 'please',
  'kindly', 'inform', 'informed', 'further', 'notice', 'subject', 'approved', 'held', 'dated', 'reg',
  'fy24', 'fy25', 'fy26', 'fy27', 'fy28', 'q1', 'q2', 'q3', 'q4', 'h1', 'h2', 'yoy', 'qoq', 'eps',
  'pat', 'ebitda', 'profit', 'revenue', 'sales', 'growth', 'loss', 'net', 'total', 'order', 'orders',
  'crores', 'lakhs', 'signed', 'entered', 'subsidiary', 'wholly', 'owned', 'material', 'scheme',
]);

const EMERGENT_LABEL_SCHEMA = {
  name: 'emergent_theme_labels',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['themes'],
    properties: {
      themes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['candidate_key', 'keep', 'label', 'category', 'search_query'],
          properties: {
            candidate_key: { type: 'string' },
            keep: { type: 'boolean' },
            label: { type: 'string' },
            category: { type: 'string' },
            search_query: { type: 'string' },
          },
        },
      },
    },
  },
};

const EMERGENT_GENERIC_BLOCKLIST_RE = /\b(order book growth|margin expansion|revenue growth|ebitda improvement|ebitda margin|profit growth|sales growth|capex plan|strong demand|quarterly results|financial performance|working capital|debt reduction|market share|business expansion|growth momentum|positive outlook|operating leverage|cash flow|cost optimization|healthy pipeline|balance sheet|top line|bottom line|earnings growth)\b/i;

function getEmergentCachePath(): string {
  return path.join(process.cwd(), 'data', 'phrase_spike_emergent_cache.json');
}

function tokenJaccard(a: string, b: string): number {
  const sa = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const sb = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

function extractEmergentTerms(text: string): string[] {
  const out = new Set<string>();
  const raw = stripScreenerChrome(text);
  if (!raw || raw.length < 10) return [];
  // Uppercase acronyms (BESS, HVDC, CDMO, LFP, EMS, PCB, etc.)
  const acros = raw.match(/\b[A-Z]{2,6}\b/g) || [];
  for (const ac of acros) {
    const low = ac.toLowerCase();
    if (EMERGENT_STOP_WORDS.has(low) || INDEX_TICKERS.has(ac) || /^(pdf|xml|url|ltd|pvt|inc|mrs|smt|shri|ceo|cfo|coo|cmd|esop|nod|agm|egm|ipo|qip|ncd|fpo|adr|gdr|mou|roc|mca|rbi|gst|pan|cin|din|isin|rec|ppt|nav)$/.test(low)) continue;
    out.add(ac);
  }
  const cleanTokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 3 && !/^\d+$/.test(t) && !EMERGENT_STOP_WORDS.has(t));
  for (let i = 0; i + 1 < cleanTokens.length; i++) {
    const a = cleanTokens[i];
    const b = cleanTokens[i + 1];
    if (a === b) continue;
    out.add(`${a} ${b}`);
    if (i + 2 < cleanTokens.length && cleanTokens[i + 2] !== b && cleanTokens[i + 2] !== a) {
      out.add(`${a} ${b} ${cleanTokens[i + 2]}`);
    }
  }
  return Array.from(out).slice(0, 60);
}

async function discoverEmergentCandidates(params: {
  allDocs: TextDoc[];
  recentCutoffMs: number;
  curatedRegexes: RegExp[];
  windowDays: number;
  force?: boolean;
}): Promise<Array<{
  key: string;
  label: string;
  category: string;
  searchQuery: string;
  zBurst: number;
  cRec: number;
  cBase: number;
  regex: RegExp;
  matchedSymbols: string[];
}>> {
  const { allDocs, recentCutoffMs, curatedRegexes, force } = params;
  const recentBucketMap = new Map<string, Set<string>>();
  const baseBucketMap = new Map<string, Set<string>>();
  const allRecentBuckets = new Set<string>();
  const allBaseBuckets = new Set<string>();

  for (const doc of allDocs) {
    if (!doc.symbol) continue;
    if (doc.source === 'Filing' && BOILERPLATE_FILING_RE.test(doc.text)) continue;
    const isRecent = doc.dateMs >= recentCutoffMs;
    const bucket14d = Math.floor(doc.dateMs / (14 * 86400_000));
    const symBucket = `${doc.symbol}|${bucket14d}`;
    if (isRecent) allRecentBuckets.add(symBucket);
    else allBaseBuckets.add(symBucket);

    const terms = extractEmergentTerms(doc.text);
    const targetMap = isRecent ? recentBucketMap : baseBucketMap;
    for (const term of terms) {
      let s = targetMap.get(term);
      if (!s) { s = new Set(); targetMap.set(term, s); }
      s.add(symBucket);
    }
  }

  const nRec = Math.max(10, allRecentBuckets.size);
  const nBase = Math.max(10, allBaseBuckets.size);

  interface RawCand { key: string; cRec: number; cBase: number; zBurst: number; vec: Float32Array; }
  const rawCands: RawCand[] = [];
  for (const [term, recSet] of recentBucketMap.entries()) {
    const distinctSyms = new Set(Array.from(recSet).map(x => x.split('|')[0])).size;
    if (distinctSyms < 3) continue;
    if (curatedRegexes.some(rx => rx.test(term))) continue;
    const baseSet = baseBucketMap.get(term);
    const cRec = distinctSyms;
    const cBase = baseSet ? new Set(Array.from(baseSet).map(x => x.split('|')[0])).size : 0;
    const zBurst = computeMonroeBurstZ(cRec, nRec, cBase, nBase, 1.5);
    if (zBurst < 2.0) continue;
    rawCands.push({ key: term, cRec, cBase, zBurst, vec: computeLocalSemanticVector(term) });
  }

  rawCands.sort((a, b) => b.zBurst - a.zBurst || b.cRec - a.cRec);

  // Merge near-duplicates (Jaccard >= 0.70 or cosine >= 0.82)
  const merged: RawCand[] = [];
  for (const c of rawCands) {
    const isDup = merged.some(
      kept => tokenJaccard(kept.key, c.key) >= 0.7 || cosineSimilarity(kept.vec, c.vec) >= 0.82
    );
    if (!isDup) merged.push(c);
    if (merged.length >= 20) break;
  }
  if (!merged.length) return [];

  // Daily cached single LLM labeling call (24h TTL) to drop generic corporate/macro noise
  const sig = `v3:${merged.map(m => m.key).sort().join('|')}`;
  let labeledMap = new Map<string, { keep: boolean; label: string; category: string; search_query: string }>();
  const cachePath = getEmergentCachePath();
  let cacheHit = false;
  if (!force) {
    try {
      if (fs.existsSync(cachePath)) {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (cached && cached.sig === sig && Date.now() - Number(cached.ts || 0) < EMERGENT_CACHE_TTL_MS && Array.isArray(cached.themes)) {
          for (const t of cached.themes) labeledMap.set(String(t.candidate_key || '').toLowerCase(), t);
          cacheHit = true;
        }
      }
    } catch { /* refresh */ }
  }

  if (!cacheHit) {
    try {
      const listTxt = merged.map(m => `- "${m.key}" (recentCos=${m.cRec}, priorCos=${m.cBase}, zBurst=${m.zBurst})`).join('\n');
      const res = await callStructuredJson<{ themes: Array<{ candidate_key: string; keep: boolean; label: string; category: string; search_query: string }> }>({
        systemInstruction:
          'You are an Indian NSE equity research analyst filtering unsupervised emerging phrase spikes from corporate filings and news. Keep ONLY concrete investable product, technology, policy, or supply-chain themes (e.g. BESS, HVDC, Renewable Energy Certs, AI Data Centers, Smart Meters, GLP-1, Kavach). Set keep=false for generic financial/corporate phrases like "Order Book Growth", "Margin Expansion", "Revenue Growth", "EBITDA Improvement", "Capex Plan", "Strong Demand", or "Quarterly Results". Return strict JSON.',
        prompt: `Evaluate these top emergent phrase bursts (last ${params.windowDays}D vs prior 180D):\n${listTxt}\n\nFor each candidate_key, return keep (boolean), a crisp 2-4 word investable label, category (e.g. Power & Grid, Defense & Aero, AI & Tech, Energy Transition, Mobility, Healthcare, Capex / Infra, Consumer, Chemicals, Metals, Other), and 2-4 comma-separated search_query keywords.`,
        jsonSchema: EMERGENT_LABEL_SCHEMA,
        maxTokens: 1600,
        temperature: 0.15,
        timeoutMs: 30_000,
        idleTimeoutMs: 18_000,
        label: 'phrase-spike-emergent',
      });
      const themes = Array.isArray(res.parsed?.themes) ? res.parsed.themes : [];
      for (const t of themes) labeledMap.set(String(t.candidate_key || '').toLowerCase(), t);
      try {
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        fs.writeFileSync(cachePath, JSON.stringify({ ts: Date.now(), sig, themes }), 'utf8');
      } catch { /* non-fatal */ }
    } catch (err: any) {
      console.info('[PhraseSpike Emergent] LLM labeling skipped (using clean raw candidates):', err?.message || err);
    }
  }

  const surviving: Array<{
    id: string;
    key: string;
    label: string;
    category: string;
    searchQuery: string;
    zBurst: number;
    cRec: number;
    cBase: number;
    regex: RegExp;
    matchedSymbols: string[];
  }> = [];

  for (const m of merged) {
    const lbl = labeledMap.get(m.key.toLowerCase());
    if (lbl && !lbl.keep) continue;
    const esc = m.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = m.key.length <= 5 ? new RegExp(`\\b${esc}\\b`, 'i') : new RegExp(esc, 'i');
    const fallbackLabel = m.key
      .split(/\s+/)
      .map(w => (w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
    const finalLabel = lbl?.label || fallbackLabel;
    if (EMERGENT_GENERIC_BLOCKLIST_RE.test(m.key) || EMERGENT_GENERIC_BLOCKLIST_RE.test(finalLabel)) continue;
    const recSet = recentBucketMap.get(m.key);
    const matchedSymbols = recSet
      ? Array.from(new Set(Array.from(recSet).map(x => x.split('|')[0]).filter(Boolean)))
      : [];
    surviving.push({
      id: `emergent-${m.key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
      key: m.key,
      label: finalLabel,
      category: lbl?.category || 'Emergent',
      searchQuery: lbl?.search_query || m.key,
      zBurst: m.zBurst,
      cRec: m.cRec,
      cBase: m.cBase,
      regex,
      matchedSymbols,
    });
  }
  return dedupeEmergentSpikesPostLlm(surviving).slice(0, 12);
}

const RESULT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min
const AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const BASELINE_DAYS = 180;

const BOILERPLATE_FILING_RE = /\b(closure of trading window|trading window|scrutinizer|postal ballot|record date|newspaper publication|newspaper advertisement|share transfer|loss of share certificate|duplicate share certificate|intimation of schedule of analyst|analyst\/institutional investor meet|investor meet|annual general meeting|resignation of|change in management|esop|allotment of equity shares under esop|dematerialisation|regulation 74\(5\))\b/i;

const PHRASE_CATALOG: PhraseDef[] = [
  // Power & Grid
  { id: 'data-center', label: 'Data Center', category: 'AI & Tech', searchQuery: 'data center, hyperscale, cooling', regex: /\b(data cent(?:er|re)s?|hyperscal(?:e|er)|colocation|dc capacity)\b/i },
  { id: 'transformer', label: 'Transformers', category: 'Power & Grid', searchQuery: 'transformer, crgo, bushing', regex: /\b(transformers?|distribution transformer|power transformer|crgo)\b/i },
  { id: 'hvdc-grid', label: 'HVDC / Grid Capex', category: 'Power & Grid', searchQuery: 'hvdc, grid, substation', regex: /\b(hvdc|grid capex|grid modernization|grid expansion|smart grid|sub-?station)\b/i },
  { id: 'power-transmission', label: 'Power Transmission', category: 'Power & Grid', searchQuery: 'transmission, tower, conductor', regex: /\b(power transmission|transmission line|t&d|transmission project|transmission tower)\b/i },
  { id: 'switchgear', label: 'Switchgear', category: 'Power & Grid', searchQuery: 'switchgear, gis, circuit breaker', regex: /\b(switchgears?|circuit breaker|gas insulated switchgear)\b/i },
  { id: 'cables-wires', label: 'Cables & Wires', category: 'Power & Grid', searchQuery: 'cable, wire, conductor', regex: /\b(cables?\s*(?:&|and)\s*wires?|power cable|ehv cable|optical fibre|optical fiber|conductors?)\b/i },
  { id: 'smart-meter', label: 'Smart Meters', category: 'Power & Grid', searchQuery: 'smart meter, ami', regex: /\b(smart meters?|advanced metering|ami project|prepaid meter)\b/i },
  { id: 'turbines-genset', label: 'Turbines & Generators', category: 'Power & Grid', searchQuery: 'turbine, generator, boiler', regex: /\b(steam turbine|gas turbine|wind turbine|genset|power generator|heat recovery)\b/i },

  // AI & Tech
  { id: 'artificial-intel', label: 'Artificial Intelligence', category: 'AI & Tech', searchQuery: 'ai, cloud, analytics', regex: /\b(artificial intelligence|generative ai|gen ?ai|ai platform|ai infrastructure|ai cloud|ai chip|ai-led|gpu)\b/i },
  { id: 'semiconductor', label: 'Semiconductors / OSAT', category: 'AI & Tech', searchQuery: 'semiconductor, osat, wafer', regex: /\b(semiconductors?|semicon|osat|atmp|chip manufactur|fabless|wafer)\b/i },
  { id: 'ems-pcb', label: 'Electronics Mfg (EMS/PCB)', category: 'AI & Tech', searchQuery: 'ems, pcb, electronics', regex: /\b(electronics manufactur|\bems\b|printed circuit board|\bpcb\b|pcba|box build)\b/i },
  { id: 'cloud-cyber', label: 'Cloud & Cybersecurity', category: 'AI & Tech', searchQuery: 'cloud, cyber, saas', regex: /\b(cyber ?security|cloud infrastructure|cloud migration|saas platform|sovereign cloud)\b/i },
  { id: 'robotics-auto', label: 'Robotics & Automation', category: 'AI & Tech', searchQuery: 'automation, robotics, iot', regex: /\b(industrial automation|robotics|factory automation|smart manufacturing|industry 4\.0)\b/i },
  { id: 'cooling-hvac', label: 'Cooling / HVAC / Chillers', category: 'AI & Tech', searchQuery: 'cooling, hvac, chiller', regex: /\b(liquid cooling|cooling tower|chiller|hvac|precision cooling|thermal management)\b/i },

  // Defense & Aero
  { id: 'defence-orders', label: 'Defense & Aerospace', category: 'Defense & Aero', searchQuery: 'defense, aerospace, radar', regex: /\b(defen[cs]e|aerospace|ministry of defen[cs]e|hal order|drdo|indigeni[sz]ation)\b/i },
  { id: 'missile-radar', label: 'Missiles, Radar & EW', category: 'Defense & Aero', searchQuery: 'radar, missile, sonar', regex: /\b(missiles?|radar|electronic warfare|sonar|ammunition|artillery|armoured)\b/i },
  { id: 'drones-uav', label: 'Drones / UAVs', category: 'Defense & Aero', searchQuery: 'drone, uav, autonomous', regex: /\b(drones?|uavs?|unmanned aerial|loitering munition|counter-?drone)\b/i },
  { id: 'shipbuilding', label: 'Shipbuilding & Maritime', category: 'Defense & Aero', searchQuery: 'shipbuilding, naval, port', regex: /\b(shipbuilding|shipyard|naval vessel|warship|offshore vessel|maritime|submarine)\b/i },

  // Energy Transition
  { id: 'solar-power', label: 'Solar Modules & EPC', category: 'Energy Transition', searchQuery: 'solar, pv, inverter', regex: /\b(solar module|solar cell|solar epc|solar park|solar project|rooftop solar|wafer.*solar|solar power)\b/i },
  { id: 'bess-storage', label: 'BESS / Battery Storage', category: 'Energy Transition', searchQuery: 'bess, battery, storage', regex: /\b(\bbess\b|battery energy storage|energy storage system|lithium[- ]?ion|gigafactory|pumped hydro)\b/i },
  { id: 'green-hydrogen', label: 'Green Hydrogen & CBG', category: 'Energy Transition', searchQuery: 'hydrogen, electrolyser, biogas', regex: /\b(green hydrogen|electroly[sz]er|green ammonia|biogas|\bcbg\b|compressed bio-?gas)\b/i },
  { id: 'wind-renewable', label: 'Wind & Renewables', category: 'Energy Transition', searchQuery: 'wind, renewable, hybrid', regex: /\b(wind energy|wind power|renewable energy|round-?the-?clock|rtc power|hybrid power)\b/i },
  { id: 'ethanol-biofuel', label: 'Ethanol & Biofuels', category: 'Energy Transition', searchQuery: 'ethanol, biofuel, distillery', regex: /\b(ethanol|biofuel|bio-?diesel|grain distillery|sugar.*blending)\b/i },
  { id: 'nuclear-power', label: 'Nuclear Power', category: 'Energy Transition', searchQuery: 'nuclear, smr', regex: /\b(nuclear power|nuclear plant|npcil|small modular reactor|\bsmr\b)\b/i },
  { id: 'city-gas', label: 'City Gas & LNG', category: 'Energy Transition', searchQuery: 'gas, pipeline, lng', regex: /\b(city gas|cng station|\blng\b|gas pipeline|png connection)\b/i },

  // Chemicals & China+1
  { id: 'specialty-chem', label: 'Specialty Chemicals', category: 'Chemicals & China+1', searchQuery: 'specialty chemical, intermediate', regex: /\b(specialty chemical|speciality chemical|fine chemical|performance chemical|custom synthesis)\b/i },
  { id: 'fluorochem', label: 'Fluorochemicals / Ref. Gas', category: 'Chemicals & China+1', searchQuery: 'fluoro, refrigerant, ptfe', regex: /\b(fluorochemical|fluoropolymer|refrigerant gas|\bptfe\b|hfc|hfo)\b/i },
  { id: 'agrochem', label: 'Agrochemicals', category: 'Chemicals & China+1', searchQuery: 'agrochemical, crop protection', regex: /\b(agrochemical|crop protection|pesticide|herbicide|fungicide|insecticide)\b/i },
  { id: 'electronic-chem', label: 'Battery / Electronic Chem', category: 'Chemicals & China+1', searchQuery: 'electrolyte, dielectric, chemical', regex: /\b(electrolyte|dielectric fluid|transformer oil|electronic chemical|cathode material|anode material)\b/i },
  { id: 'china-plus-one', label: 'China+1 / Import Sub.', category: 'Chemicals & China+1', searchQuery: 'china, import substitution, export', regex: /\b(china\s*\+\s*1|china plus one|import substitution|anti-?dumping|supply chain diversification|backward integration)\b/i },

  // Infra & Rail
  { id: 'railways-kavach', label: 'Railways & Kavach', category: 'Infra & Rail', searchQuery: 'railway, kavach, locomotive', regex: /\b(railways?|kavach|locomotive|vande bharat|rolling stock|rail coach|freight corridor|signalling)\b/i },
  { id: 'metro-urban', label: 'Metro & Urban Transit', category: 'Infra & Rail', searchQuery: 'metro, transit, tunnel', regex: /\b(metro rail|metro project|tunnel boring|elevated corridor|rapid transit)\b/i },
  { id: 'highways-epc', label: 'Highways, Roads & EPC', category: 'Infra & Rail', searchQuery: 'highway, road, epc', regex: /\b(highway project|nhai|\bham project\b|expressway|road construction|epc contract|epc order)\b/i },
  { id: 'water-infra', label: 'Water & Wastewater', category: 'Infra & Rail', searchQuery: 'water, stp, pipeline', regex: /\b(water treatment|wastewater|sewage treatment|\bstp\b|desalination|jal jeevan|water supply project)\b/i },
  { id: 'real-estate', label: 'Real Estate & Pre-Sales', category: 'Infra & Rail', searchQuery: 'real estate, township, residential', regex: /\b(pre-?sales|bookings|residential project|commercial tower|gross development value|\bgdv\b|land parcel)\b/i },

  // Healthcare & CDMO
  { id: 'cdmo-crams', label: 'CDMO / CRAMS / GLP-1', category: 'Healthcare & CDMO', searchQuery: 'cdmo, crams, peptide', regex: /\b(\bcdmo\b|\bcrams\b|contract manufacturing|glp-?1|peptides?|biologics|biosimilar)\b/i },
  { id: 'usfda-api', label: 'USFDA & API Approvals', category: 'Healthcare & CDMO', searchQuery: 'usfda, api, pharma', regex: /\b(usfda|anda approval|eir received|form 483|zero observations|api facility|bulk drug)\b/i },
  { id: 'hospital-exp', label: 'Hospital Bed Expansion', category: 'Healthcare & CDMO', searchQuery: 'hospital, beds, healthcare', regex: /\b(hospital expansion|bed capacity|new hospital|beds added|occupancy|arpob|diagnostics)\b/i },

  // Auto & EV
  { id: 'ev-mobility', label: 'EV & Charging Infra', category: 'Auto & EV', searchQuery: 'ev, electric vehicle, charging', regex: /\b(electric vehicle|\bev\b battery|ev charging|ev charger|e-?mobility|electric bus|e2w|e3w)\b/i },
  { id: 'auto-exports', label: 'Auto Components / OEM', category: 'Auto & EV', searchQuery: 'auto, powertrain, forging', regex: /\b(tier-?1.*auto|auto component|powertrain|forging|die casting|adas|premium suv)\b/i },

  // Metals & Policy
  { id: 'critical-minerals', label: 'Critical Minerals & Metals', category: 'Metals & Policy', searchQuery: 'copper, aluminium, lithium', regex: /\b(critical mineral|rare earth|copper foil|copper tube|aluminium extrusion|lithium mine|zinc)\b/i },
  { id: 'pli-make-india', label: 'PLI / Make in India', category: 'Metals & Policy', searchQuery: 'pli, incentive, government', regex: /\b(pli scheme|production linked incentive|make in india|atmanirbhar|subsidy approval|fiscal incentive)\b/i },
  { id: 'tariff-trade', label: 'Tariffs & Trade Policy', category: 'Metals & Policy', searchQuery: 'tariff, export, duty', regex: /\b(tariff|customs duty|export duty|safeguard duty|trade war|us tariff)\b/i },

  // Capex & Orders
  { id: 'order-win', label: 'Order Wins & L1 Bids', category: 'Capex & Orders', searchQuery: 'order, contract, epc', regex: /\b(order win|bagged order|bags order|letter of award|\bloa\b|lowest bidder|l1 bidder|order book|contract worth|work order)\b/i },
  { id: 'capacity-exp', label: 'Capacity Expansion / Capex', category: 'Capex & Orders', searchQuery: 'expansion, greenfield, capex', regex: /\b(capacity expansion|greenfield|brownfield|commissioning of|commenced commercial production|new plant|capex plan|debottlenecking)\b/i },
  { id: 'export-order', label: 'Export Orders & Global', category: 'Capex & Orders', searchQuery: 'export, international, overseas', regex: /\b(export order|international order|overseas order|global customer|us market entry|europe.*order)\b/i },

  // Corporate Catalysts
  { id: 'jv-partnership', label: 'Joint Ventures & Tech Tie-ups', category: 'Corporate Catalysts', searchQuery: 'joint venture, licensing', regex: /\b(joint venture|\bjv\b agreement|strategic partnership|memorandum of understanding|\bmou\b|technology license|technical collaboration)\b/i },
  { id: 'acquisition', label: 'Acquisitions & M&A', category: 'Corporate Catalysts', searchQuery: 'acquisition, merger', regex: /\b(strategic acquisition|acquired|acquisition of|share purchase agreement|definitive agreement|buyout)\b/i },
  { id: 'demerger-value', label: 'Demergers & Restructuring', category: 'Corporate Catalysts', searchQuery: 'demerger, spin-off', regex: /\b(demerger|scheme of arrangement|spin-?off|value unlocking|hiving off|restructuring)\b/i },
  { id: 'fundraise-qip', label: 'QIP / Pref. Issue / Warrant', category: 'Corporate Catalysts', searchQuery: 'qip, fundraise, capex', regex: /\b(\bqip\b|qualified institutional placement|preferential issue|convertible warrants?|fund ?raise|rights issue)\b/i },
  { id: 'rating-upgrade', label: 'Credit Rating Upgrade', category: 'Corporate Catalysts', searchQuery: 'rating, outlook, upgrade', regex: /\b(rating upgraded|outlook revised to positive|credit rating upgrade|crisil.*upgrade|icra.*upgrade|care.*upgrade)\b/i },
];

const resultCache = new Map<string, { ts: number; data: PhraseSpikeResult }>();
const inFlight = new Map<string, Promise<PhraseSpikeResult>>();
const aiInFlight = new Map<string, Promise<PhraseSpikeAiBrief>>();
const nimCooldownUntil = new Map<string, number>();
const geminiCooldownUntil = new Map<string, number>();

let aiCacheLoaded = false;
let aiFlushTimer: NodeJS.Timeout | null = null;
const aiCacheMap = new Map<string, { ts: number; data: PhraseSpikeAiBrief }>();

function getAiCachePath(): string {
  return path.join(process.cwd(), 'data', 'phrase_spike_ai_cache.json');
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
    for (const [k, v] of Object.entries(raw as Record<string, { ts: number; data: PhraseSpikeAiBrief }>)) {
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
      const out: Record<string, { ts: number; data: PhraseSpikeAiBrief }> = {};
      const entries = Array.from(aiCacheMap.entries()).sort((a, b) => b[1].ts - a[1].ts).slice(0, 150);
      for (const [k, v] of entries) out[k] = v;
      fs.writeFileSync(getAiCachePath(), JSON.stringify(out), 'utf8');
      schedulePgCachePersist('phrase_spike_ai_cache', out);
    } catch {
      // ignore disk errors
    }
  }, 500);
}

export function reloadPhraseSpikeAiCacheFromDisk(): void {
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
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function parseDateMs(raw?: any): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  const t = Date.parse(iso ? iso[1] : s);
  return Number.isFinite(t) ? t : null;
}

function cleanSnippet(raw: string, maxLen = 190): string {
  const s = String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^Announcement under Regulation 30 \(LODR\)-?/i, '')
    .trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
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

interface UniverseMeta {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  close: number | null;
  ret1m: number | null;
  ret3m: number | null;
  above50Dma: boolean | null;
  rvol: number | null;
}

function buildUniverseMap(universe: any[]): Map<string, UniverseMeta> {
  const map = new Map<string, UniverseMeta>();
  for (const row of universe || []) {
    const sym = normSym(row?.ticker || row?.symbol);
    if (!sym) continue;
    const close = Number(row?.close);
    const sma50 = Number(row?.SMA50);
    const ret1m = row?.['Perf.1M'] != null ? Number(row['Perf.1M']) : null;
    const ret3m = row?.['Perf.3M'] != null ? Number(row['Perf.3M']) : null;
    const rvol = row?.relative_volume_10d_calc != null ? Number(row.relative_volume_10d_calc) : null;
    map.set(sym, {
      symbol: sym,
      name: String(row?.name || sym).trim(),
      sector: String(row?.sector || 'General').trim() || 'General',
      industry: String(row?.industry || 'Other').trim() || 'Other',
      close: Number.isFinite(close) ? round2(close) : null,
      ret1m: ret1m !== null && Number.isFinite(ret1m) ? round1(ret1m) : null,
      ret3m: ret3m !== null && Number.isFinite(ret3m) ? round1(ret3m) : null,
      above50Dma: Number.isFinite(close) && Number.isFinite(sma50) && sma50 > 0 ? close > sma50 : null,
      rvol: rvol !== null && Number.isFinite(rvol) ? round1(rvol) : null,
    });
  }
  return map;
}

function loadAuditAndBriefDocs(): TextDoc[] {
  const docs: TextDoc[] = [];

  // 1. Concall Audits (give v2 full-PDF audits 2.0x source weight)
  const audits = safeReadJson('data/ai_concall_audit_cache.json');
  if (audits && typeof audits === 'object') {
    for (const [key, entry] of Object.entries(audits as Record<string, any>)) {
      const d = entry?.data;
      if (!d) continue;
      const sym = normSym(d.symbol || key);
      if (!sym) continue;
      const dt = parseDateMs(d.generated_at) || Number(entry?.ts) || Date.now();
      const isV2 = Number(d.schema_version) >= 2;
      const drivers = Array.isArray(d.key_growth_triggers) ? d.key_growth_triggers.map((x: any) => String(x || '')).join(' | ') : '';
      const highlights = Array.isArray(d.transcript_highlights) ? d.transcript_highlights.map((x: any) => String(x?.title || x?.detail || x || '')).join(' | ') : '';
      const v2Themes = Array.isArray(d.thematic_sections)
        ? d.thematic_sections.map((s: any) => `${s?.title || ''} ${(Array.isArray(s?.bullets) ? s.bullets.map((b: any) => `${b?.headline || ''} ${b?.detail || ''}`).join(' ') : '')}`).join(' | ')
        : '';
      const text = [d.active_theme_label, d.active_story_summary, d.executive_summary, drivers, highlights, v2Themes].filter(Boolean).join(' — ');
      if (text.length < 10) continue;
      docs.push({
        symbol: sym,
        dateMs: dt,
        dateStr: new Date(dt).toISOString().slice(0, 10),
        source: 'Concall',
        weight: isV2 ? 2.0 : 1.0,
        isV2Catalyst: isV2,
        text,
      });
    }
  }

  // 2. v2 Growth Catalysts (CTLS) full-PDF extractions — 2.0x source weight
  const ctls = safeReadJson('data/growth_catalysts_cache.json');
  if (ctls && typeof ctls === 'object') {
    for (const [key, entry] of Object.entries(ctls as Record<string, any>)) {
      const d = entry?.data;
      if (!d || Number(d.schema_version) < 2) continue;
      const sym = normSym(d.symbol || key);
      if (!sym) continue;
      const dt = parseDateMs(d.generated_at) || Number(entry?.ts) || Date.now();
      for (const c of Array.isArray(d.catalysts) ? d.catalysts : []) {
        const text = [c?.title, c?.category, c?.summary, c?.quantified_impact].filter(Boolean).join(' — ');
        if (text.length < 12) continue;
        docs.push({
          symbol: sym,
          dateMs: dt,
          dateStr: new Date(dt).toISOString().slice(0, 10),
          source: 'Concall',
          weight: 2.0,
          isV2Catalyst: true,
          text,
        });
      }
    }
  }

  // 3. v2 Guidance Tracker (GUID) full-PDF extractions — 2.0x source weight
  const guid = safeReadJson('data/guidance_tracker_cache.json');
  if (guid && typeof guid === 'object') {
    for (const [key, entry] of Object.entries(guid as Record<string, any>)) {
      const d = entry?.data;
      if (!d || Number(d.schema_version) < 2) continue;
      const sym = normSym(d.symbol || key);
      if (!sym) continue;
      const dt = parseDateMs(d.generated_at) || Number(entry?.ts) || Date.now();
      for (const it of Array.isArray(d.items) ? d.items : []) {
        const text = [it?.commitment_title, it?.scope, it?.latest_outcome, it?.audit_commentary].filter(Boolean).join(' — ');
        if (text.length < 12) continue;
        docs.push({
          symbol: sym,
          dateMs: dt,
          dateStr: new Date(dt).toISOString().slice(0, 10),
          source: 'Concall',
          weight: 2.0,
          isV2Catalyst: true,
          text,
        });
      }
    }
  }

  // 4. EP Event Briefs
  const briefs = safeReadJson('data/ep_event_brief_cache.json');
  if (briefs && typeof briefs === 'object') {
    for (const [key, entry] of Object.entries(briefs as Record<string, any>)) {
      const d = entry?.data;
      if (!d) continue;
      const sym = normSym(d.symbol || key.split('_')[0]);
      if (!sym) continue;
      const dt = parseDateMs(d.featureDate || d.generated_at) || Number(entry?.ts) || Date.now();
      const facts = Array.isArray(d.key_facts) ? d.key_facts.map((x: any) => String(x || '')).join(' | ') : '';
      const drivers = Array.isArray(d.durability_drivers) ? d.durability_drivers.map((x: any) => String(x || '')).join(' | ') : '';
      const text = [d.event_title, d.event_summary, facts, drivers].filter(Boolean).join(' — ');
      if (text.length < 10) continue;
      docs.push({
        symbol: sym,
        dateMs: dt,
        dateStr: new Date(dt).toISOString().slice(0, 10),
        source: 'EP Brief',
        weight: 1.25,
        text,
      });
    }
  }

  return docs;
}

export async function getThemePhraseSpikes(
  universe: any[],
  options?: { windowDays?: number; force?: boolean }
): Promise<PhraseSpikeResult> {
  ensureAiCacheLoaded();
  const windowDays: PhraseWindowDays = options?.windowDays === 60 ? 60 : 30;
  const cacheKey = `w${windowDays}`;

  if (!options?.force) {
    const cached = resultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < RESULT_CACHE_TTL_MS) {
      return {
        ...cached.data,
        spikes: cached.data.spikes.map(s => ({
          ...s,
          aiBrief: aiCacheMap.get(s.id)?.data || s.aiBrief || null,
        })),
        cacheHit: true,
      };
    }
  }

  if (inFlight.has(cacheKey) && !options?.force) {
    return inFlight.get(cacheKey)!;
  }

  const task = (async (): Promise<PhraseSpikeResult> => {
    const nowMs = Date.now();
    const recentCutoffMs = nowMs - windowDays * 86400_000;
    const baselineCutoffMs = nowMs - (windowDays + BASELINE_DAYS) * 86400_000;
    const baselineCutoffIso = new Date(baselineCutoffMs).toISOString().slice(0, 10);

    const universeMap = buildUniverseMap(universe);

    // 1. Bounded CorporateEvent query (~8 months)
    const rawFilings = await prisma.corporateEvent.findMany({
      where: { eventDate: { gte: baselineCutoffIso } },
      select: { symbol: true, eventDate: true, headline: true, summary: true },
      orderBy: { eventDate: 'desc' },
      take: 15000,
    });

    const filings: TextDoc[] = [];
    for (const row of rawFilings) {
      const sym = normSym(row.symbol);
      if (!sym || INDEX_TICKERS.has(sym)) continue;
      const combined = `${row.headline || ''} ${row.summary || ''}`.trim();
      if (combined.length < 12) continue;
      if (isExchangeListingContext(sym, combined)) continue;
      if (BOILERPLATE_FILING_RE.test(combined) && !/\b(order|capex|expansion|acquisition|commission|joint venture|contract|approval)\b/i.test(combined)) {
        continue;
      }
      const dateMs = parseDateMs(row.eventDate);
      if (!dateMs || dateMs < baselineCutoffMs) continue;
      filings.push({
        symbol: sym,
        dateMs,
        dateStr: String(row.eventDate).slice(0, 10),
        source: 'Filing',
        text: combined,
      });
    }

    // 2. Local SQLite Newsdesk articles
    let newsDocs: TextDoc[] = [];
    try {
      const articles = getRecentArticles(windowDays, 4500);
      for (const a of articles) {
        const dateMs = parseDateMs(a.pubDate);
        if (!dateMs || dateMs < recentCutoffMs) continue;
        const text = `${a.title || ''} ${a.description || ''}`.trim();
        if (text.length < 16) continue;
        const comps = Array.isArray(a.companies) ? a.companies.map(normSym).filter(Boolean) : [];
        if (!comps.length) {
          // Track media-wide article with synthetic empty symbol placeholder
          newsDocs.push({
            symbol: '',
            dateMs,
            dateStr: new Date(dateMs).toISOString().slice(0, 10),
            source: 'News',
            text,
          });
        } else {
          for (const sym of comps.slice(0, 6)) {
            if (INDEX_TICKERS.has(sym) || isExchangeListingContext(sym, text)) continue;
            newsDocs.push({
              symbol: sym,
              dateMs,
              dateStr: new Date(dateMs).toISOString().slice(0, 10),
              source: 'News',
              text,
            });
          }
        }
      }
    } catch {
      newsDocs = [];
    }

    // 3. Cached AI Concall Audits & EP Event Briefs
    const auditDocs = loadAuditAndBriefDocs();

    // 4. Evaluate Tier-1 curated phrases + Tier-2 unsupervised emergent Monroe bursts
    const allEvalDocs = [...filings, ...newsDocs, ...auditDocs];
    const recentBucketsAll = new Set<string>();
    const baseBucketsAll = new Set<string>();
    for (const d of allEvalDocs) {
      if (!d.symbol) continue;
      const bk = `${d.symbol}|${Math.floor(d.dateMs / (14 * 86400_000))}`;
      if (d.dateMs >= recentCutoffMs) recentBucketsAll.add(bk);
      else baseBucketsAll.add(bk);
    }
    const nRecAll = Math.max(10, recentBucketsAll.size);
    const nBaseAll = Math.max(10, baseBucketsAll.size);

    const v2CatalystsScanned = auditDocs.filter(d => d.isV2Catalyst).length;
    const emergentDefs = await discoverEmergentCandidates({
      allDocs: allEvalDocs,
      recentCutoffMs,
      curatedRegexes: PHRASE_CATALOG.map(p => p.regex),
      windowDays,
      force: options?.force,
    });
    const combinedCatalog: Array<PhraseDef & { tier: 'curated' | 'emergent'; zBurst: number | null }> = [
      ...PHRASE_CATALOG.map(p => ({ ...p, tier: 'curated' as const, zBurst: null })),
      ...emergentDefs.map(e => ({
        id: `emergent-${e.key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
        label: e.label,
        category: e.category,
        searchQuery: e.searchQuery,
        regex: e.regex,
        tier: 'emergent' as const,
        zBurst: e.zBurst,
      })),
    ];

    const recentMonths = windowDays / 30;
    const baselineMonths = BASELINE_DAYS / 30;

    const spikes: PhraseSpikeEntry[] = [];
    const categoriesSet = new Set<string>();

    for (const phrase of combinedCatalog) {
      categoriesSet.add(phrase.category);

      const recentFilingCos = new Set<string>();
      const priorFilingCos = new Set<string>();
      const recentNewsCos = new Set<string>();
      const recentAuditCos = new Set<string>();
      const recentV2CatCos = new Set<string>();
      let v2CatalystCount = 0;
      let weightedDocScore = 0;
      let recentNewsArticles = 0;

      const stockAgg = new Map<string, {
        sources: Set<'Filing' | 'News' | 'Concall' | 'EP Brief'>;
        recentCount: number;
        latestMs: number;
        latestDate: string;
        latestSnippet: string;
      }>();
      const recentSnippets: PhraseEvidenceSnippet[] = [];

      const recordMatch = (doc: TextDoc, isRecent: boolean) => {
        if (!doc.symbol) return;
        let entry = stockAgg.get(doc.symbol);
        if (!entry) {
          entry = { sources: new Set(), recentCount: 0, latestMs: 0, latestDate: '', latestSnippet: '' };
          stockAgg.set(doc.symbol, entry);
        }
        if (isRecent) {
          entry.sources.add(doc.source);
          entry.recentCount += 1;
          if (doc.dateMs >= entry.latestMs) {
            entry.latestMs = doc.dateMs;
            entry.latestDate = doc.dateStr;
            entry.latestSnippet = cleanSnippet(doc.text);
          }
        }
      };

      // Filings
      for (const doc of filings) {
        if (!phrase.regex.test(doc.text)) continue;
        if (doc.dateMs >= recentCutoffMs) {
          recentFilingCos.add(doc.symbol);
          recordMatch(doc, true);
          if (recentSnippets.length < 18) {
            recentSnippets.push({
              symbol: doc.symbol,
              date: doc.dateStr,
              source: 'Filing',
              text: cleanSnippet(doc.text),
              ret1m: universeMap.get(doc.symbol)?.ret1m ?? null,
            });
          }
        } else {
          priorFilingCos.add(doc.symbol);
        }
      }

      // Newsdesk (dedup articles by text prefix so multi-company articles count once in article total)
      const seenArticleKeys = new Set<string>();
      for (const doc of newsDocs) {
        if (!phrase.regex.test(doc.text)) continue;
        const artKey = `${doc.dateStr}|${doc.text.slice(0, 60)}`;
        if (!seenArticleKeys.has(artKey)) {
          seenArticleKeys.add(artKey);
          recentNewsArticles += 1;
        }
        if (doc.symbol) {
          recentNewsCos.add(doc.symbol);
          recordMatch(doc, true);
          if (recentSnippets.length < 24) {
            recentSnippets.push({
              symbol: doc.symbol,
              date: doc.dateStr,
              source: 'News',
              text: cleanSnippet(doc.text),
              ret1m: universeMap.get(doc.symbol)?.ret1m ?? null,
            });
          }
        }
      }

      // Audits, v2 CTLS/GUID catalysts (2.0x source weight), & EP Briefs
      for (const doc of auditDocs) {
        if (!phrase.regex.test(doc.text)) continue;
        if (doc.dateMs >= recentCutoffMs) {
          recentAuditCos.add(doc.symbol);
          weightedDocScore += doc.weight ?? 1.0;
          if (doc.isV2Catalyst) {
            recentV2CatCos.add(doc.symbol);
            v2CatalystCount += 1;
          }
          recordMatch(doc, true);
          if (recentSnippets.length < 28) {
            recentSnippets.push({
              symbol: doc.symbol,
              date: doc.dateStr,
              source: doc.source,
              text: cleanSnippet(doc.text),
              ret1m: universeMap.get(doc.symbol)?.ret1m ?? null,
            });
          }
        }
      }

      const allRecentCos = new Set<string>([...recentFilingCos, ...recentNewsCos, ...recentAuditCos]);
      const totalRecentCos = allRecentCos.size;
      if (totalRecentCos === 0 && recentNewsArticles < 2) continue;

      const recentMonthlyFilingRate = recentFilingCos.size / recentMonths;
      const baselineMonthlyFilingRate = priorFilingCos.size / baselineMonths;
      // Compute Monroe log-odds zBurst for BOTH curated and emergent tiers on the same scale
      const computedZBurst = phrase.zBurst != null
        ? phrase.zBurst
        : computeMonroeBurstZ(allRecentCos.size, nRecAll, priorFilingCos.size, nBaseAll, 1.5);
      const smoothedSpikeRatio =
        recentFilingCos.size > 0
          ? round2(recentMonthlyFilingRate / ((priorFilingCos.size + 1) / baselineMonths))
          : priorFilingCos.size > 0
          ? 0
          : null;

      const crossSourceCount =
        (recentFilingCos.size > 0 ? 1 : 0) +
        (recentNewsCos.size > 0 || recentNewsArticles >= 2 ? 1 : 0) +
        (recentAuditCos.size > 0 ? 1 : 0);

      // Price cross-check across unique recent mentioning stocks present in live universe
      const ret1ms: number[] = [];
      const ret3ms: number[] = [];
      let above50Count = 0;
      let has50Count = 0;
      let pos1mCount = 0;

      const topStocks: PhraseMentionedStock[] = [];
      for (const [sym, agg] of stockAgg.entries()) {
        if (agg.recentCount === 0) continue;
        const u = universeMap.get(sym);
        if (u) {
          if (u.ret1m !== null) {
            ret1ms.push(u.ret1m);
            if (u.ret1m > 0) pos1mCount += 1;
          }
          if (u.ret3m !== null) ret3ms.push(u.ret3m);
          if (u.above50Dma !== null) {
            has50Count += 1;
            if (u.above50Dma) above50Count += 1;
          }
        }
        topStocks.push({
          symbol: sym,
          name: u?.name || sym,
          sector: u?.sector || 'General',
          industry: u?.industry || 'Other',
          close: u?.close ?? null,
          ret1m: u?.ret1m ?? null,
          ret3m: u?.ret3m ?? null,
          above50Dma: u?.above50Dma ?? null,
          rvol: u?.rvol ?? null,
          sources: Array.from(agg.sources),
          recentCount: agg.recentCount,
          latestDate: agg.latestDate,
          latestSnippet: agg.latestSnippet,
        });
      }

      // Sort stocks: cross-source + recentCount + 1M return
      topStocks.sort((a, b) => {
        if (b.sources.length !== a.sources.length) return b.sources.length - a.sources.length;
        if (b.recentCount !== a.recentCount) return b.recentCount - a.recentCount;
        return (b.ret1m ?? -999) - (a.ret1m ?? -999);
      });

      const avgRet1m = ret1ms.length ? round1(ret1ms.reduce((s, x) => s + x, 0) / ret1ms.length) : null;
      const medianRet1m = round1(median(ret1ms));
      const avgRet3m = ret3ms.length ? round1(ret3ms.reduce((s, x) => s + x, 0) / ret3ms.length) : null;
      const pctAbove50Dma = has50Count ? Math.round((above50Count / has50Count) * 100) : null;
      const pctPositive1m = ret1ms.length ? Math.round((pos1mCount / ret1ms.length) * 100) : null;

      // Velocity Score (0-100): filing acceleration (40) + weighted breadth (35) + cross-source confirmation (25)
      const spikePts =
        smoothedSpikeRatio === null
          ? Math.min(20, recentNewsArticles * 2 + (phrase.zBurst ? Math.min(18, phrase.zBurst * 5) : 0))
          : Math.min(40, Math.max(0, smoothedSpikeRatio * 14));
      const v2Bonus = Math.min(12, weightedDocScore * 1.5); // 2.0x full-PDF v2 catalyst boost
      const breadthPts = Math.min(35, totalRecentCos * 2.4 + Math.min(6, recentNewsArticles * 0.4) + v2Bonus);
      const sourcePts = crossSourceCount === 3 ? 25 : crossSourceCount === 2 ? 16 : 6;
      const velocityScore = Math.round(Math.min(100, spikePts + breadthPts + sourcePts));

      // Verdict separating real themes from one-off hype
      const isSpiking =
        (smoothedSpikeRatio !== null && smoothedSpikeRatio >= 1.25 && recentFilingCos.size >= 2) ||
        (totalRecentCos >= 5 && crossSourceCount >= 2) ||
        (velocityScore >= 52);

      let verdict: PhraseVerdict = 'Quiet / Cooling';
      if (isSpiking) {
        if ((avgRet1m !== null && avgRet1m >= 2.0 && (pctAbove50Dma === null || pctAbove50Dma >= 45)) || (medianRet1m !== null && medianRet1m >= 2.5)) {
          verdict = 'Confirmed Theme';
        } else if (avgRet1m !== null && avgRet1m < -3.0) {
          verdict = 'Hype / Fade';
        } else {
          verdict = 'Early Watch';
        }
      }

      // Deduplicate & sort snippets newest first, preferring Filing & EP Brief & Concall
      recentSnippets.sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        const w = { 'EP Brief': 4, Concall: 3, Filing: 2, News: 1 };
        return w[b.source] - w[a.source];
      });
      const dedupedSnippets: PhraseEvidenceSnippet[] = [];
      const seenSnippetKeys = new Set<string>();
      for (const sn of recentSnippets) {
        const key = `${sn.date}|${sn.source}|${sn.text.slice(0, 60)}`;
        if (seenSnippetKeys.has(key)) continue;
        seenSnippetKeys.add(key);
        dedupedSnippets.push(sn);
      }
      recentSnippets.length = 0;
      recentSnippets.push(...dedupedSnippets);

      spikes.push({
        id: phrase.id,
        label: phrase.label,
        category: phrase.category,
        searchQuery: phrase.searchQuery,
        verdict,
        velocityScore,
        spikeRatio: smoothedSpikeRatio,
        recentFilingCos: recentFilingCos.size,
        priorFilingCos: priorFilingCos.size,
        recentMonthlyFilingRate: round1(recentMonthlyFilingRate) ?? 0,
        baselineMonthlyFilingRate: round1(baselineMonthlyFilingRate) ?? 0,
        recentNewsCos: recentNewsCos.size,
        recentNewsArticles,
        recentAuditCos: recentAuditCos.size,
        v2CatalystCos: recentV2CatCos.size,
        v2CatalystCount,
        totalRecentCos,
        tier: phrase.tier,
        zBurst: computedZBurst,
        crossSourceCount,
        avgRet1m,
        medianRet1m,
        avgRet3m,
        pctAbove50Dma,
        pctPositive1m,
        topStocks: topStocks.slice(0, 18),
        recentSnippets: recentSnippets.slice(0, 12),
        aiBrief: aiCacheMap.get(phrase.id)?.data || null,
      });
    }

    // Sort: Confirmed Theme / Early Watch priority by velocityScore desc
    const verdictRank: Record<PhraseVerdict, number> = {
      'Confirmed Theme': 4,
      'Early Watch': 3,
      'Hype / Fade': 2,
      'Quiet / Cooling': 1,
    };
    spikes.sort((a, b) => {
      if (verdictRank[b.verdict] !== verdictRank[a.verdict]) return verdictRank[b.verdict] - verdictRank[a.verdict];
      return b.velocityScore - a.velocityScore;
    });

    const out: PhraseSpikeResult = {
      windowDays,
      baselineDays: BASELINE_DAYS,
      kpis: {
        confirmedThemes: spikes.filter(s => s.verdict === 'Confirmed Theme').length,
        earlyWatchCount: spikes.filter(s => s.verdict === 'Early Watch').length,
        hypeFadeCount: spikes.filter(s => s.verdict === 'Hype / Fade').length,
        filingsScanned: filings.length,
        newsArticlesScanned: newsDocs.length,
        auditsScanned: auditDocs.length,
        v2CatalystsScanned,
        emergentThemesCount: spikes.filter(s => s.tier === 'emergent').length,
        phrasesTracked: combinedCatalog.length,
      },
      categories: Array.from(categoriesSet).sort(),
      spikes,
      computedAt: new Date().toISOString(),
      cacheHit: false,
    };

    resultCache.set(cacheKey, { ts: Date.now(), data: out });
    return out;
  })();

  inFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlight.delete(cacheKey);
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

const PHRASE_SPIKE_BRIEF_SCHEMA = {
  name: 'phrase_spike_brief',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['verdict_headline', 'is_real_theme', 'why_now', 'risk_to_watch', 'related_keywords'],
    properties: {
      verdict_headline: { type: 'string' },
      is_real_theme: { type: 'string', enum: ['Real Theme', 'Early Catalyst', 'Narrative Hype', 'Mixed'] },
      why_now: { type: 'string' },
      risk_to_watch: { type: 'string' },
      related_keywords: { type: 'array', items: { type: 'string' } },
    },
  },
};

async function callSpikeModel(
  systemInstruction: string,
  prompt: string
): Promise<{ parsed: any; rawText: string; modelUsed: string; provider: 'nim' | 'gemini' }> {
  const res = await callStructuredJson({
    systemInstruction,
    prompt,
    jsonSchema: PHRASE_SPIKE_BRIEF_SCHEMA,
    maxTokens: 1400,
    temperature: 0.15,
    timeoutMs: 60_000,
    idleTimeoutMs: 30_000,
    label: 'phrase-spike',
  });
  return { parsed: res.parsed, rawText: res.rawText, modelUsed: res.modelUsed, provider: res.provider };
}

export async function generatePhraseSpikeAiBrief(params: {
  phrase: PhraseSpikeEntry;
  forceRefresh?: boolean;
}): Promise<PhraseSpikeAiBrief> {
  ensureAiCacheLoaded();
  const p = params.phrase;
  if (!params.forceRefresh) {
    const cached = aiCacheMap.get(p.id);
    if (cached && Date.now() - cached.ts < AI_CACHE_TTL_MS) return cached.data;
  }
  if (aiInFlight.has(p.id) && !params.forceRefresh) return aiInFlight.get(p.id)!;

  const task = (async (): Promise<PhraseSpikeAiBrief> => {
    const stocksText = p.topStocks.slice(0, 10).map(s =>
      `- ${s.symbol} (${s.sector}) | 1M: ${s.ret1m != null ? `${s.ret1m >= 0 ? '+' : ''}${s.ret1m}%` : 'N/A'} | Sources: ${s.sources.join(', ')}`
    ).join('\n');
    const snippetsText = p.recentSnippets.slice(0, 8).map(sn =>
      `- [${sn.source} ${sn.date}] ${sn.symbol}: ${sn.text}`
    ).join('\n');

    const sys = 'You are an institutional Indian equity theme analyst. Distinguish genuine multi-company fundamental inflection from headline noise or one-off hype. Output valid JSON only.';
    const prompt = `Analyze this surging theme phrase from NSE filings, news, concall audits, and EP briefs:
- Phrase: ${p.label} (${p.category})
- Current Verdict: ${p.verdict} | Velocity Score: ${p.velocityScore}/100
- Filing Spike Ratio: ${p.spikeRatio ?? 'N/A'}x (${p.recentFilingCos} cos recent vs ${p.priorFilingCos} cos prior 6m)
- Cross-Source Breadth: ${p.totalRecentCos} distinct cos (${p.recentNewsArticles} news articles, ${p.recentAuditCos} audited/EP)
- Price Cross-Check: Avg 1M ${p.avgRet1m ?? 'N/A'}%, Median 1M ${p.medianRet1m ?? 'N/A'}%, >50 DMA ${p.pctAbove50Dma ?? 'N/A'}%

TOP MENTIONING STOCKS:
${stocksText || 'None mapped'}

RECENT EVIDENCE SNIPPETS:
${snippetsText || 'None'}

Return ONLY valid JSON:
{
  "verdict_headline": "Sharp 1-line summary (max 14 words)",
  "is_real_theme": "Real Theme | Early Catalyst | Narrative Hype | Mixed",
  "why_now": "2 concise sentences synthesizing what actually changed in the evidence and price action",
  "risk_to_watch": "1 concise sentence on the main trap or execution risk",
  "related_keywords": ["4-6 concise 1-2 word product/supply-chain terms to search for 2nd-order beneficiaries"]
}`;

    const res = await callSpikeModel(sys, prompt);
    const parsed = res.parsed;
    const rRaw = String(parsed.is_real_theme || 'Mixed').toLowerCase();
    const is_real_theme: PhraseSpikeAiBrief['is_real_theme'] =
      rRaw.includes('real') ? 'Real Theme' :
      rRaw.includes('early') ? 'Early Catalyst' :
      rRaw.includes('hype') ? 'Narrative Hype' : 'Mixed';

    const out: PhraseSpikeAiBrief = {
      phraseId: p.id,
      verdict_headline: String(parsed.verdict_headline || p.label).trim().slice(0, 140),
      is_real_theme,
      why_now: String(parsed.why_now || '').trim().slice(0, 500),
      risk_to_watch: String(parsed.risk_to_watch || '').trim().slice(0, 280),
      related_keywords: Array.isArray(parsed.related_keywords)
        ? parsed.related_keywords.map((x: any) => String(x || '').trim().toLowerCase()).filter((x: string) => x.length >= 2).slice(0, 6)
        : [],
      model_used: res.modelUsed,
      provider: res.provider,
      generated_at: new Date().toISOString(),
    };

    aiCacheMap.set(p.id, { ts: Date.now(), data: out });
    scheduleAiFlush();
    return out;
  })();

  aiInFlight.set(p.id, task);
  try {
    return await task;
  } finally {
    aiInFlight.delete(p.id);
  }
}

export interface NarrativeSignalInfo {
  score: number;
  topPhrase: string;
  topPhraseId: string;
  verdict: PhraseVerdict;
  mentions: number;
}

/**
 * Returns a symbol-level narrative velocity map derived from active Phrase Spikes.
 * Reuses the cached getThemePhraseSpikes result so Sub-Theme Radar overview stays fast.
 */
export async function getNarrativeSignalsBySymbol(
  universe: any[],
  windowDays: PhraseWindowDays = 30,
  force = false
): Promise<Map<string, NarrativeSignalInfo>> {
  const result = await getThemePhraseSpikes(universe, { windowDays, force });
  const map = new Map<string, NarrativeSignalInfo>();

  const weightForVerdict = (v: PhraseVerdict): number => {
    if (v === 'Confirmed Theme') return 1.0;
    if (v === 'Early Watch') return 0.85;
    if (v === 'Hype / Fade') return 0.35;
    return 0.25;
  };

  for (const sp of result.spikes) {
    if (sp.velocityScore < 30 && sp.verdict === 'Quiet / Cooling') continue;
    const weighted = Math.round(sp.velocityScore * weightForVerdict(sp.verdict));
    if (weighted <= 0) continue;

    for (const st of sp.topStocks || []) {
      const sym = normSym(st.symbol);
      if (!sym) continue;
      const existing = map.get(sym);
      if (!existing) {
        map.set(sym, {
          score: Math.min(100, weighted),
          topPhrase: sp.label,
          topPhraseId: sp.id,
          verdict: sp.verdict,
          mentions: 1,
        });
      } else {
        existing.mentions += 1;
        // Blend strongest phrase with a modest multi-phrase confirmation bonus
        if (weighted > existing.score) {
          existing.topPhrase = sp.label;
          existing.topPhraseId = sp.id;
          existing.verdict = sp.verdict;
          existing.score = Math.min(100, weighted + 8);
        } else {
          existing.score = Math.min(100, existing.score + 6);
        }
      }
    }
  }

  return map;
}

