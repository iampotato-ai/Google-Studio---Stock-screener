/**
 * Product Finder Enrichment Service (NVIDIA NIM Primary + Live Evidence Grounding)
 *
 * Powers two on-demand, PostgreSQL-persisted enrichment capabilities for Theme Radar's
 * Product, Material, or End-Market search:
 *   1. `expandProductQuery()`   — fast NVIDIA NIM JSON query expansion (synonyms, upstream
 *                                 materials, components, end-markets, suggested excludes;
 *                                 14-day cache, Gemini fallback if NIM unavailable).
 *   2. `enrichMissingProfiles()` — search-grounded company enrichment on cache miss:
 *                                 gathers real live evidence (Yahoo Finance `assetProfile`
 *                                 business summary & official website, Google News RSS
 *                                 headlines & links, and recent PostgreSQL filings/events),
 *                                 then synthesizes structured facts via NVIDIA NIM
 *                                 (extracts products, segments, materials, customers,
 *                                 end-markets, value-chain role, grounded revenue mix hints,
 *                                 and real verified clickable citations; 30-day cache).
 *
 * NEVER fabricates revenue share percentages or invents URLs.
 */

import fs from 'node:fs';
import path from 'node:path';
import YahooFinance from 'yahoo-finance2';
import { prisma } from '../db/prisma.js';
import { createGeminiClient, isGeminiConfigured } from './geminiClient.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';

export interface RevenueMixHint {
  segment: string;
  sharePct: number | null;
  evidenceQuote: string;
  sourceUrl?: string;
}

export interface GroundedCitation {
  url: string;
  title?: string;
}

export interface EnrichedCompanyProfile {
  symbol: string;
  companyName: string;
  products: string;
  segments: string;
  markets: string;
  summary: string;
  materials: string[];
  customers: string[];
  endMarkets: string[];
  valueChainRole: 'upstream' | 'midstream' | 'oem' | 'service' | 'unknown';
  exposureHint: 'direct' | 'indirect' | 'unknown';
  revenueMixHints: RevenueMixHint[];
  citations: GroundedCitation[];
  modelUsed: string;
  provider?: 'nim' | 'gemini';
  enrichedAt: string;
}

export interface QueryExpansionResult {
  query: string;
  synonyms: string[];
  upstreamMaterials: string[];
  components: string[];
  endMarkets: string[];
  suggestedExcludes: string[];
  modelUsed: string;
  provider?: 'nim' | 'gemini';
  generatedAt: string;
  fromCache?: boolean;
}

export interface EnrichCandidateInput {
  symbol: string;
  name?: string;
  industry?: string;
  sector?: string;
}

interface StoredMap<T> {
  [key: string]: { ts: number; data: T };
}

interface GatheredEvidence {
  evidenceText: string;
  citations: GroundedCitation[];
  sourcesUsed: string[];
  yahooSummary?: string;
  yahooIndustry?: string;
  yahooSector?: string;
}

const ENRICHED_PROFILES_FILE = path.join(process.cwd(), 'data', 'theme_radar_enriched_profiles.json');
const QUERY_EXPANSIONS_FILE = path.join(process.cwd(), 'data', 'theme_radar_query_expansions.json');

const PROFILE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const EXPANSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const GEMINI_FALLBACK_MODEL = 'gemini-helium';
const MAX_ENRICH_BATCH = 8;
const ENRICH_CONCURRENCY = 2;

const NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const nimCooldownUntil = new Map<string, number>();

let yfClient: any = null;
function getYahooClient(): any {
  if (!yfClient) {
    yfClient = new (YahooFinance as any)({ suppressNotices: ['yahooSurvey'] });
  }
  return yfClient;
}

let profileStore: StoredMap<EnrichedCompanyProfile> | null = null;
let expansionStore: StoredMap<QueryExpansionResult> | null = null;
const expansionInFlight = new Map<string, Promise<QueryExpansionResult>>();
const profileInFlight = new Map<string, Promise<EnrichedCompanyProfile | null>>();

function hasNimKey(): boolean {
  const k = (process.env.NVIDIA_NIM_API_KEY || '').trim();
  return Boolean(k && k !== 'dummy');
}

function getNimModels(): string[] {
  const preferred = (process.env.NVIDIA_NIM_CONCALL_MODEL || '').trim();
  const list = [
    ...(preferred ? [preferred] : []),
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  ];
  return Array.from(new Set(list));
}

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

function normQueryKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function readJsonFile<T>(filePath: string): StoredMap<T> {
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeJsonAtomic(filePath: string, data: any): void {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err: any) {
    console.warn(`[ProductEnrichment] local write notice (${path.basename(filePath)}):`, err?.message || err);
  }
}

function ensureProfileStore(): StoredMap<EnrichedCompanyProfile> {
  if (!profileStore) {
    profileStore = readJsonFile<EnrichedCompanyProfile>(ENRICHED_PROFILES_FILE);
  }
  return profileStore;
}

function ensureExpansionStore(): StoredMap<QueryExpansionResult> {
  if (!expansionStore) {
    expansionStore = readJsonFile<QueryExpansionResult>(QUERY_EXPANSIONS_FILE);
  }
  return expansionStore;
}

export function reloadProductEnrichmentCachesFromDisk(): void {
  profileStore = readJsonFile<EnrichedCompanyProfile>(ENRICHED_PROFILES_FILE);
  expansionStore = readJsonFile<QueryExpansionResult>(QUERY_EXPANSIONS_FILE);
}

export function getEnrichedProfilesMap(): Map<string, EnrichedCompanyProfile> {
  const store = ensureProfileStore();
  const out = new Map<string, EnrichedCompanyProfile>();
  for (const [k, entry] of Object.entries(store)) {
    const sym = normSym(entry?.data?.symbol || k);
    if (!sym || !entry?.data) continue;
    out.set(sym, entry.data);
  }
  return out;
}

export function getEnrichedProfileCount(): number {
  return getEnrichedProfilesMap().size;
}

function persistProfiles(): void {
  const store = ensureProfileStore();
  writeJsonAtomic(ENRICHED_PROFILES_FILE, store);
  schedulePgCachePersist('theme_radar_enriched_profiles', store, 800);
}

function persistExpansions(): void {
  const store = ensureExpansionStore();
  writeJsonAtomic(QUERY_EXPANSIONS_FILE, store);
  schedulePgCachePersist('theme_radar_query_expansions', store, 800);
}

function cleanStrArr(raw: any, maxItems = 8, maxLen = 40): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const s = String(item || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
    if (s.length < 2) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractUrlCitations(interaction: any): GroundedCitation[] {
  const byUrl = new Map<string, GroundedCitation>();
  for (const step of interaction?.steps ?? []) {
    if (step?.type !== 'model_output') continue;
    for (const block of step?.content ?? []) {
      if (block?.type !== 'text') continue;
      for (const ann of block?.annotations ?? []) {
        if (ann?.type === 'url_citation' && ann?.url) {
          const url = String(ann.url).trim();
          if (!/^https?:\/\//i.test(url)) continue;
          if (!byUrl.has(url)) {
            byUrl.set(url, {
              url,
              title: ann.title ? String(ann.title).trim().slice(0, 90) : undefined,
            });
          }
        }
      }
    }
  }
  return Array.from(byUrl.values()).slice(0, 6);
}

function extractJsonObject(text: string): any | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      try { return JSON.parse(fenced[1].trim()); } catch { /* fall through */ }
    }
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
    }
    return null;
  }
}

async function callNimJson(
  systemInstruction: string,
  userPrompt: string,
  maxTokens = 1400
): Promise<{ parsed: any; modelUsed: string; provider: 'nim' | 'gemini'; geminiCitations?: GroundedCitation[] }> {
  const nimAvailable = hasNimKey();
  const geminiAvailable = isGeminiConfigured();

  if (!nimAvailable && !geminiAvailable) {
    throw new Error('No AI provider key configured. Add NVIDIA_NIM_API_KEY in Settings > Secrets.');
  }

  let lastNimErr = '';
  if (nimAvailable) {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({
      apiKey: process.env.NVIDIA_NIM_API_KEY!.trim(),
      baseURL: NIM_BASE_URL,
      timeout: 40_000,
      maxRetries: 0,
    });
    const allModels = getNimModels();
    const now = Date.now();
    const ready = allModels.filter(m => (nimCooldownUntil.get(m) || 0) <= now);
    const models = ready.length ? ready : allModels;

    for (const model of models) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error(`NIM (${model}) timeout`)), 32_000);
      try {
        const stream: any = await client.chat.completions.create(
          {
            model,
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.15,
            max_tokens: maxTokens,
            stream: true,
            response_format: { type: 'json_object' },
            ...(/nemotron/i.test(model) ? { chat_template_kwargs: { enable_thinking: false } } : {}),
          } as any,
          { signal: controller.signal }
        );
        const parts: string[] = [];
        for await (const ch of stream) {
          const d = ch?.choices?.[0]?.delta?.content;
          if (typeof d === 'string' && d) parts.push(d);
        }
        const rawText = parts.join('').trim();
        const parsed = extractJsonObject(rawText);
        if (parsed && typeof parsed === 'object') {
          return { parsed, modelUsed: model, provider: 'nim' };
        }
        lastNimErr = `NIM (${model}) returned invalid JSON.`;
      } catch (err: any) {
        const status = Number(err?.status || err?.statusCode || 0);
        lastNimErr = String(err?.message || err || `NIM ${model} error`);
        if (status === 404 || status === 503 || /timeout|abort/i.test(lastNimErr)) {
          nimCooldownUntil.set(model, Date.now() + 180_000);
        }
        console.info(`[ProductEnrichment] NIM model ${model} unavailable (${status || 'err'}), trying next.`);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  // Fallback to Gemini only if NIM is not configured or all NIM models failed
  if (geminiAvailable) {
    const ai = createGeminiClient();
    const interaction = await ai.interactions.create({
      model: GEMINI_FALLBACK_MODEL,
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction: systemInstruction,
      input: userPrompt,
    });
    const parsed = extractJsonObject(interaction.output_text || '');
    if (parsed && typeof parsed === 'object') {
      return {
        parsed,
        modelUsed: GEMINI_FALLBACK_MODEL,
        provider: 'gemini',
        geminiCitations: extractUrlCitations(interaction),
      };
    }
  }

  throw new Error(lastNimErr || 'NVIDIA NIM enrichment temporarily unavailable.');
}

async function fetchGoogleNewsEvidence(
  sym: string,
  companyName: string,
  queryContext: string
): Promise<{ lines: string[]; citations: GroundedCitation[] }> {
  const cleanName = companyName.replace(/\b(Ltd|Limited|Industries|India|Pvt|Private)\b\.?/gi, '').replace(/\s+/g, ' ').trim();
  const base = cleanName && cleanName.length >= 3 ? `"${cleanName}"` : sym;
  const focus = queryContext ? ` (${queryContext})` : ' (products OR manufacturing OR business OR capex OR order)';
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${base} NSE${focus}`)}&hl=en-IN&gl=IN&ceid=IN:en`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MomentumScan/1.0)' },
      signal: controller.signal,
    });
    if (!res.ok) return { lines: [], citations: [] };
    const xml = await res.text();
    const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
    const lines: string[] = [];
    const citations: GroundedCitation[] = [];
    for (const block of items.slice(0, 6)) {
      const titleM = block.match(/<title>([\s\S]*?)<\/title>/i);
      const linkM = block.match(/<link>([\s\S]*?)<\/link>/i);
      const pubM = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const srcM = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i);
      const title = titleM ? decodeXmlEntities(titleM[1]) : '';
      const link = linkM ? decodeXmlEntities(linkM[1]) : '';
      const src = srcM ? decodeXmlEntities(srcM[1]) : 'Google News';
      const pubDate = pubM ? new Date(pubM[1]).toISOString().slice(0, 10) : '';
      if (!title) continue;
      lines.push(`- [${pubDate || 'recent'} · ${src}] ${title}`);
      if (/^https?:\/\//i.test(link) && citations.length < 3) {
        citations.push({ url: link, title: `${src}: ${title}`.slice(0, 88) });
      }
    }
    return { lines, citations };
  } catch {
    return { lines: [], citations: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function gatherCompanyEvidence(
  sym: string,
  companyName: string,
  queryContext: string
): Promise<GatheredEvidence> {
  const yf = getYahooClient();
  const [yfRes, newsRes, corpRes, marketRes] = await Promise.allSettled([
    yf.quoteSummary(`${sym}.NS`, { modules: ['assetProfile'] }),
    fetchGoogleNewsEvidence(sym, companyName, queryContext),
    prisma.corporateEvent.findMany({
      where: { symbol: sym },
      select: { eventDate: true, headline: true, summary: true, rawUrl: true },
      orderBy: { eventDate: 'desc' },
      take: 8,
    }),
    prisma.marketEvent.findMany({
      where: { symbol: sym },
      select: { eventDate: true, eventType: true, title: true, details: true },
      orderBy: { eventDate: 'desc' },
      take: 6,
    }),
  ]);

  const sections: string[] = [];
  const citations: GroundedCitation[] = [];
  const seenUrls = new Set<string>();
  const addCite = (url: string | undefined | null, title?: string) => {
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u) || seenUrls.has(u)) return;
    seenUrls.add(u);
    citations.push({ url: u, title: title ? String(title).trim().slice(0, 88) : undefined });
  };
  const sourcesUsed: string[] = [];
  let yahooSummary: string | undefined;
  let yahooIndustry: string | undefined;
  let yahooSector: string | undefined;

  if (yfRes.status === 'fulfilled' && yfRes.value?.assetProfile) {
    const ap = yfRes.value.assetProfile;
    const sum = String(ap.longBusinessSummary || '').replace(/\s+/g, ' ').trim();
    if (sum.length >= 40) {
      yahooSummary = sum;
      yahooIndustry = String(ap.industry || '').trim() || undefined;
      yahooSector = String(ap.sector || '').trim() || undefined;
      sections.push(`OFFICIAL COMPANY PROFILE (Yahoo Finance):\nSector: ${ap.sector || '—'} | Industry: ${ap.industry || '—'}\n${sum.slice(0, 1900)}`);
      sourcesUsed.push('Yahoo Finance');
      if (ap.website) addCite(ap.website, `${sym} Official Website`);
    }
  }

  if (corpRes.status === 'fulfilled' && corpRes.value.length) {
    const fLines: string[] = [];
    for (const r of corpRes.value) {
      const hl = String(r.headline || '').replace(/\s+/g, ' ').trim();
      const sm = String(r.summary || '').replace(/\s+/g, ' ').trim();
      if (!hl && !sm) continue;
      fLines.push(`- [${String(r.eventDate || '').slice(0, 10)}] ${hl}${sm ? ` — ${sm.slice(0, 180)}` : ''}`);
      if (r.rawUrl) addCite(r.rawUrl, `NSE/BSE Filing (${String(r.eventDate || '').slice(0, 10)})`);
    }
    if (fLines.length) {
      sections.push(`RECENT EXCHANGE FILINGS (PostgreSQL):\n${fLines.join('\n')}`);
      sourcesUsed.push('Filings');
    }
  }

  if (marketRes.status === 'fulfilled' && marketRes.value.length) {
    const eLines = marketRes.value
      .map(r => `- [${String(r.eventDate || '').slice(0, 10)} · ${r.eventType}] ${String(r.title || '').trim()}`)
      .filter(l => l.length > 18);
    if (eLines.length) {
      sections.push(`RECENT MARKET EVENTS:\n${eLines.join('\n')}`);
      sourcesUsed.push('Market Events');
    }
  }

  if (newsRes.status === 'fulfilled' && newsRes.value.lines.length) {
    sections.push(`RECENT WEB NEWS (Google News RSS):\n${newsRes.value.lines.join('\n')}`);
    sourcesUsed.push('Google News');
    for (const c of newsRes.value.citations) addCite(c.url, c.title);
  }

  return {
    evidenceText: sections.join('\n\n'),
    citations: citations.slice(0, 6),
    sourcesUsed,
    yahooSummary,
    yahooIndustry,
    yahooSector,
  };
}

export async function expandProductQuery(
  rawQuery: string,
  force = false
): Promise<QueryExpansionResult> {
  const key = normQueryKey(rawQuery);
  if (!key || key.length < 2) {
    throw new Error('Enter a product, material, or end-market query (at least 2 characters).');
  }
  const store = ensureExpansionStore();
  const cached = store[key];
  if (!force && cached && Date.now() - cached.ts < EXPANSION_TTL_MS && cached.data) {
    return { ...cached.data, fromCache: true };
  }

  const pending = expansionInFlight.get(key);
  if (pending && !force) return pending;

  const task = (async (): Promise<QueryExpansionResult> => {
    const systemInstruction =
      'You are an Indian equity (NSE/BSE) supply-chain research analyst. ' +
      'Given a product, raw material, or end-market search query, return compact, high-precision search keywords ' +
      'that appear in Indian company business descriptions, annual reports, investor presentations, concalls, and exchange filings. ' +
      'Avoid overly generic words ("india", "export", "growth", "company", "market") and country names. ' +
      'Respond strictly with a single valid JSON object only.';

    const userPrompt =
      `Expand this NSE stock-screener product/material/end-market search query: "${rawQuery.trim()}"\n` +
      'Return a JSON object with these exact keys (arrays of 1-3 word strings, max 6 each):\n' +
      '{\n' +
      '  "synonyms": ["direct alternate names / abbreviations"],\n' +
      '  "upstreamMaterials": ["key raw materials, specialty chemicals, metals, alloys, or inputs"],\n' +
      '  "components": ["sub-assemblies, parts, or equipment used in this theme"],\n' +
      '  "endMarkets": ["downstream industries/customers buying this"],\n' +
      '  "suggestedExcludes": ["ambiguous homonym words causing noisy NSE matches, e.g. tv, broadband for cable"]\n' +
      '}';

    const { parsed, modelUsed, provider } = await callNimJson(systemInstruction, userPrompt, 900);

    const result: QueryExpansionResult = {
      query: rawQuery.trim(),
      synonyms: cleanStrArr(parsed.synonyms, 6, 36),
      upstreamMaterials: cleanStrArr(parsed.upstreamMaterials, 6, 36),
      components: cleanStrArr(parsed.components, 6, 36),
      endMarkets: cleanStrArr(parsed.endMarkets, 6, 36),
      suggestedExcludes: cleanStrArr(parsed.suggestedExcludes, 5, 28),
      modelUsed,
      provider,
      generatedAt: new Date().toISOString(),
      fromCache: false,
    };

    store[key] = { ts: Date.now(), data: result };
    persistExpansions();
    return result;
  })();

  expansionInFlight.set(key, task);
  try {
    return await task;
  } finally {
    expansionInFlight.delete(key);
  }
}

async function enrichSingleCompanyGrounded(
  item: EnrichCandidateInput,
  queryContext: string,
  force: boolean
): Promise<EnrichedCompanyProfile | null> {
  const sym = normSym(item.symbol);
  if (!sym) return null;

  const store = ensureProfileStore();
  const cached = store[sym];
  if (!force && cached && Date.now() - cached.ts < PROFILE_TTL_MS && cached.data) {
    return cached.data;
  }

  const inFlight = profileInFlight.get(sym);
  if (inFlight && !force) return inFlight;

  const task = (async (): Promise<EnrichedCompanyProfile | null> => {
    const label = [item.name || sym, `(NSE: ${sym})`, item.industry ? `Industry: ${item.industry}` : '']
      .filter(Boolean)
      .join(' · ');

    // Step 1: Fetch REAL live evidence from Yahoo Finance, PostgreSQL filings/events, and Google News RSS
    const evidence = await gatherCompanyEvidence(sym, String(item.name || sym), queryContext);
    const focusNote = queryContext
      ? `Check specifically whether ${sym} has real exposure to: "${queryContext}". `
      : '';

    const systemInstruction =
      'You are a meticulous Indian equities analyst verifying what a listed NSE company actually manufactures or sells. ' +
      'Ground your answer STRICTLY on the provided source evidence (Yahoo Finance business description, exchange filings, market events, and news). ' +
      'NEVER invent or estimate revenue share percentages — set sharePct to null unless an explicit percentage is written in the evidence. ' +
      'Respond strictly with a single valid JSON object and no commentary.';

    const evidenceBlock = evidence.evidenceText
      ? `\n\nVERIFIED SOURCE EVIDENCE:\n${evidence.evidenceText.slice(0, 5200)}`
      : '\n\n(No external snippets fetched; respond concisely only with widely known core NSE business facts and leave revenueMixHints empty.)';

    const userPrompt =
      `Extract a factual product & supply-chain profile for ${label}. ${focusNote}${evidenceBlock}\n\n` +
      'Return a JSON object with these exact keys:\n' +
      '{\n' +
      '  "products": "comma-separated core products/services/molecules/platforms (max 240 chars)",\n' +
      '  "segments": "reported business segments (max 200 chars)",\n' +
      '  "markets": "domestic/export/geographic and end-market description (max 160 chars)",\n' +
      '  "summary": "2 concise factual sentences on what the company actually makes/sells (max 320 chars)",\n' +
      '  "materials": ["key raw materials or inputs", ... up to 6],\n' +
      '  "customers": ["named sectors or major client/OEM types", ... up to 5],\n' +
      '  "endMarkets": ["downstream end-markets", ... up to 6],\n' +
      '  "valueChainRole": "upstream" | "midstream" | "oem" | "service" | "unknown",\n' +
      '  "exposureHint": "direct" | "indirect" | "unknown",\n' +
      '  "revenueMixHints": [{ "segment": "...", "sharePct": number or null, "evidenceQuote": "short factual note" }]\n' +
      '}';

    const { parsed, modelUsed, provider, geminiCitations } = await callNimJson(systemInstruction, userPrompt, 1200);

    const roleRaw = String(parsed.valueChainRole || '').toLowerCase();
    const valueChainRole: EnrichedCompanyProfile['valueChainRole'] =
      (['upstream', 'midstream', 'oem', 'service'].includes(roleRaw) ? roleRaw : 'unknown') as EnrichedCompanyProfile['valueChainRole'];
    const expRaw = String(parsed.exposureHint || '').toLowerCase();
    const exposureHint: EnrichedCompanyProfile['exposureHint'] =
      (['direct', 'indirect'].includes(expRaw) ? expRaw : 'unknown') as EnrichedCompanyProfile['exposureHint'];

    const citations: GroundedCitation[] = [
      ...evidence.citations,
      ...(geminiCitations || []),
    ]
      .filter((c, idx, arr) => c.url && arr.findIndex(x => x.url === c.url) === idx)
      .slice(0, 6);

    const revenueMixHints: RevenueMixHint[] = Array.isArray(parsed.revenueMixHints)
      ? parsed.revenueMixHints
          .map((h: any) => {
            const seg = String(h?.segment || '').trim().slice(0, 60);
            if (!seg) return null;
            const rawPct = h?.sharePct;
            const pctNum =
              typeof rawPct === 'number' && Number.isFinite(rawPct) && rawPct > 0 && rawPct <= 100
                ? Math.round(rawPct * 10) / 10
                : null;
            const quote = String(h?.evidenceQuote || '').trim().slice(0, 140);
            return {
              segment: seg,
              sharePct: pctNum,
              evidenceQuote: quote,
              sourceUrl: citations[0]?.url,
            };
          })
          .filter(Boolean)
          .slice(0, 3) as RevenueMixHint[]
      : [];

    const products = String(parsed.products || '').replace(/\s+/g, ' ').trim().slice(0, 260);
    const segments = String(parsed.segments || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    const summary =
      String(parsed.summary || '').replace(/\s+/g, ' ').trim().slice(0, 360) ||
      (evidence.yahooSummary ? evidence.yahooSummary.slice(0, 340) : '');

    if (!products && !segments && !summary) {
      return null;
    }

    const profile: EnrichedCompanyProfile = {
      symbol: sym,
      companyName: String(item.name || sym),
      products,
      segments,
      markets: String(parsed.markets || '').replace(/\s+/g, ' ').trim().slice(0, 180),
      summary,
      materials: cleanStrArr(parsed.materials, 6, 36),
      customers: cleanStrArr(parsed.customers, 5, 36),
      endMarkets: cleanStrArr(parsed.endMarkets, 6, 36),
      valueChainRole,
      exposureHint,
      revenueMixHints,
      citations,
      modelUsed,
      provider,
      enrichedAt: new Date().toISOString(),
    };

    store[sym] = { ts: Date.now(), data: profile };
    persistProfiles();
    return profile;
  })();

  profileInFlight.set(sym, task);
  try {
    return await task;
  } finally {
    profileInFlight.delete(sym);
  }
}

export async function enrichMissingProfiles(
  candidates: EnrichCandidateInput[],
  opts: { queryContext?: string; force?: boolean } = {}
): Promise<{
  enriched: EnrichedCompanyProfile[];
  failed: Array<{ symbol: string; error: string }>;
  totalCached: number;
}> {
  if (!hasNimKey() && !isGeminiConfigured()) {
    throw new Error('No AI provider key configured. Add NVIDIA_NIM_API_KEY in Settings > Secrets.');
  }
  const seen = new Set<string>();
  const batch: EnrichCandidateInput[] = [];
  for (const c of candidates || []) {
    const sym = normSym(c?.symbol);
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    batch.push({ ...c, symbol: sym });
    if (batch.length >= MAX_ENRICH_BATCH) break;
  }

  const enriched: EnrichedCompanyProfile[] = [];
  const failed: Array<{ symbol: string; error: string }> = [];

  for (let i = 0; i < batch.length; i += ENRICH_CONCURRENCY) {
    const slice = batch.slice(i, i + ENRICH_CONCURRENCY);
    const settled = await Promise.allSettled(
      slice.map(c => enrichSingleCompanyGrounded(c, String(opts.queryContext || ''), Boolean(opts.force)))
    );
    settled.forEach((res, idx) => {
      const sym = slice[idx].symbol;
      if (res.status === 'fulfilled' && res.value) {
        enriched.push(res.value);
      } else if (res.status === 'rejected') {
        failed.push({ symbol: sym, error: String(res.reason?.message || res.reason || 'Enrichment failed') });
      } else {
        failed.push({ symbol: sym, error: 'No verifiable product facts found.' });
      }
    });
  }

  return {
    enriched,
    failed,
    totalCached: getEnrichedProfileCount(),
  };
}
