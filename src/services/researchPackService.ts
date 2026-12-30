/**
 * Shared Full-Page Multi-Quarter & Material Exchange Filings Research Pack Service (v2)
 *
 * Powers both:
 *  - Growth Catalysts Report (`CTLS`)
 *  - Longitudinal Guidance Tracker (`GUID`)
 *
 * v2 Upgrades:
 *  - Reuses `fetchMultiQuarterResearchDocuments` from `concallPdfService.ts`
 *    (100% full pages, `[Page X]` markers, BSE retry + AttachHis fallback, `nseindia.in` allowlist,
 *    >=4p / >=4000c transcript hygiene, distinct quarters >=45d apart, stale-transcript vs PPT guard,
 *    and honest `scanned-or-empty` status for 0-text image PDFs).
 *  - Drops lossy `nano-omni` map-reduce! Feeds the full corpus directly into single-context
 *    `nvidia/nemotron-3.5-super-vl-120b-a12b` (262K context, `temperature: 0.15`,
 *    `chat_template_kwargs: { enable_thinking: false }`, strict `json_schema` with explicit
 *    warning if ever falling back to `json_object`).
 *  - `schema_version: 2` gating on `data/research_pack_cache.json`.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { ChartFundamentalDossier } from './chartProDossierService.js';
import {
  fetchMultiQuarterResearchDocuments,
  type ConcallPdfCandidate,
  type MultiQuarterResearchDoc,
} from './concallPdfService.js';

export const RESEARCH_PACK_SCHEMA_VERSION = 2;

export interface ResearchSourceDoc {
  slot?: 'q0_transcript' | 'q1_transcript' | 'q2_transcript' | 'q3_transcript' | 'q0_ppt' | 'filing';
  displayType?: string;
  label: string;
  quarter: string;
  date: string;
  url: string;
  kind: 'transcript' | 'presentation' | 'filing';
  category: string;
  pageCount: number;
  pagesRead: number;
  fullTextRead?: boolean;
  textStatus: 'extracted' | 'scanned-or-empty' | 'skipped';
}

export interface ResearchPackDocBody {
  meta: ResearchSourceDoc;
  text: string;
}

export interface ResearchPack {
  schema_version: number;
  symbol: string;
  entity_basis: 'Consolidated' | 'Standalone';
  builtAt: string;
  asOfLabel: string;
  q0Quarter: string;
  transcriptCount: number;
  totalPagesRead: number;
  totalPagesAvailable: number;
  sources: ResearchSourceDoc[];
  transcripts: ResearchPackDocBody[];
  ppt: ResearchPackDocBody | null;
  filings: ResearchPackDocBody[];
  materialFilingsMeta: Array<{
    date: string;
    category: string;
    title: string;
    summary: string;
    url: string | null;
  }>;
  coverageNote: string | null;
}

export interface NimJsonSchemaSpec {
  name: string;
  schema: Record<string, any>;
}

export interface NimJsonCallOptions {
  maxTokens?: number;
  overallMs?: number;
  idleMs?: number;
  temperature?: number;
  jsonSchema?: NimJsonSchemaSpec;
  validate?: (parsed: any) => boolean;
  score?: (parsed: any) => number;
}

const PACK_TTL_MS = 6 * 60 * 60 * 1000; // 6h
const NSE_FILINGS_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CORPUS_CHARS = 700_000; // ~200K tokens inside 262K context (reserves prompt + 8K output headroom)

const packCache = new Map<string, { ts: number; data: ResearchPack }>();
const packInFlight = new Map<string, Promise<ResearchPack>>();
const materialNseCache = new Map<string, { ts: number; data: MaterialNseFiling[] }>();
const nimModelCooldownUntil = new Map<string, number>();

interface MaterialNseFiling {
  date: string;
  displayDate: string;
  category: string;
  priority: number;
  title: string;
  summary: string;
  pdfUrl: string | null;
}

const SCRAPER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const NOISE_FILING_RE =
  /\b(esop|esos|options?\s+to\s+purchase|allotment\s+of\s+securities|trading\s+window|newspaper\s+publication|loss\s+of\s+share|duplicate\s+share|corrigendum|postal\s+ballot|voting\s+results|scrutinizer|investor\s+grievance|certificate\s+under\s+reg|book\s+closure|record\s+date|agm|egm|general\s+meeting|intimation.*conference|analyst.*meet|schedule\s+of\s+analyst|credit\s+rating\s+reaffirmed|change\s+in\s+director|resignation|appointment\s+of\s+auditor|closure\s+of\s+trading|demat|remat|statement\s+of\s+deviation.*nil|audio\s+recording|video\s+recording)\b/i;

const MATERIAL_FILING_RULES: Array<{ re: RegExp; category: string; priority: number }> = [
  { re: /monitoring\s+agency|utilization\s+of\s+proceeds|statement\s+of\s+deviation/i, category: 'Monitoring Agency', priority: 10 },
  { re: /offer\s+document|\bdrhp\b|\brhp\b|prospectus/i, category: 'Offer Document', priority: 10 },
  { re: /\bqip\b|qualified\s+institutional|preferential\s+issue|warrants?|fund\s*rais/i, category: 'Capital Raise', priority: 9 },
  { re: /\bcapex\b|expansion|greenfield|capacity\s+add|new\s+plant|factory|commissioning|trial\s+production/i, category: 'Capacity & Capex', priority: 9 },
  { re: /\birdai\b|\busfda\b|\bdcgi\b|regulatory\s+approval|license|licence|registration|patent|incorporation\s+of\s+.*subsidiary|wholly\s+owned\s+subsidiary/i, category: 'Approval / New Business', priority: 9 },
  { re: /\bproduct\s+launch\b|\blaunch\b|unveil|new\s+model|joint\s+venture|\bjv\b|acquisition|strategic\s+alliance/i, category: 'Launch / M&A', priority: 8 },
  { re: /\border\b|\bcontract\b|\bmemorandum\s+of\s+understanding\b|\bmou\b|letter\s+of\s+award/i, category: 'Order / Contract', priority: 8 },
  { re: /press\s+release|media\s+release/i, category: 'Press Release', priority: 7 },
];

function getPackCacheFile(): string {
  return path.join(process.cwd(), 'data', 'research_pack_cache.json');
}

function loadPackDiskCache(): void {
  try {
    const f = getPackCacheFile();
    if (!fs.existsSync(f)) return;
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries<any>(raw)) {
      if (
        v?.ts &&
        v?.data &&
        Number(v.data.schema_version || 0) >= RESEARCH_PACK_SCHEMA_VERSION &&
        Date.now() - v.ts < PACK_TTL_MS &&
        !packCache.has(k)
      ) {
        packCache.set(k.toUpperCase(), { ts: v.ts, data: v.data });
      }
    }
  } catch {
    // non-fatal
  }
}

function persistPackDiskCache(): void {
  try {
    const f = getPackCacheFile();
    const dir = path.dirname(f);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const out: Record<string, any> = {};
    const entries = Array.from(packCache.entries()).sort((a, b) => b[1].ts - a[1].ts).slice(0, 25);
    for (const [k, v] of entries) out[k] = v;
    const tmp = `${f}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out), 'utf8');
    fs.renameSync(tmp, fileSafe(f));
  } catch {
    // non-fatal
  }
}

function fileSafe(p: string): string {
  return p;
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      val => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      err => {
        if (timer) clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function repairTruncatedJson(raw: string): string | null {
  const start = raw.indexOf('{');
  if (start < 0) return null;
  let s = raw.slice(start).replace(/^\uFEFF/, '').trim();
  if (!s) return null;
  let inStr = false;
  let esc = false;
  const stack: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\' && inStr) { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      const top = stack[stack.length - 1];
      if ((ch === '}' && top === '{') || (ch === ']' && top === '[')) stack.pop();
    }
  }
  if (!inStr && stack.length === 0) return null;
  if (esc) s = s.slice(0, -1);
  if (inStr) {
    s = s.replace(/\s*\[(?:Page\b[^\]]*)?$/i, '').trimEnd();
    s += '"';
  }
  s = s.replace(/,\s*"[^"]*"\s*:\s*$/, '');
  s = s.replace(/,\s*"[^"]*"\s*$/, '');
  s = s.replace(/:\s*$/, ': null');
  s = s.replace(/,\s*$/, '');
  while (stack.length > 0) {
    const open = stack.pop();
    s = s.replace(/,\s*$/, '');
    s += open === '{' ? '}' : ']';
  }
  return s;
}

function tryParseJsonLoose(candidate: string): any | null {
  const s = String(candidate || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    const cleaned = s.replace(/^\uFEFF/, '').replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(cleaned);
    } catch {
      return null;
    }
  }
}

export function extractJsonObjectSafe(raw: string): any {
  const text = String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*?(?=\{)/i, '')
    .trim();
  if (!text) throw new Error('Model returned an empty JSON response.');

  const direct = tryParseJsonLoose(text);
  if (direct && typeof direct === 'object') return direct;

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/gi) || [];
  for (const blk of fenced) {
    const inner = blk.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const p = tryParseJsonLoose(inner);
    if (p && typeof p === 'object') return p;
  }

  const brace = text.match(/\{[\s\S]*\}/);
  if (brace) {
    const p = tryParseJsonLoose(brace[0]);
    if (p && typeof p === 'object') return p;
  }

  const repaired = repairTruncatedJson(text);
  if (repaired) {
    const p = tryParseJsonLoose(repaired);
    if (p && typeof p === 'object') return p;
  }

  throw new Error('Model returned malformed JSON for research report.');
}

/**
 * Single-context NVIDIA NIM JSON client aligned with v2 Concall Audit:
 * - Primary model: `nvidia/nemotron-3.5-super-vl-120b-a12b` (262K context window)
 * - `temperature: 0.15`, `max_tokens: 8192`, `chat_template_kwargs: { enable_thinking: false }`
 * - Strict `response_format: { type: 'json_schema', strict: true }` with explicit warning + fallback to `json_object` on HTTP 400/422.
 */
export async function callNimJson(
  systemInstruction: string,
  userPrompt: string,
  opts?: NimJsonCallOptions,
): Promise<{ parsed: any; modelUsed: string; schemaMode: 'json_schema' | 'json_object' }> {
  const apiKey = (process.env.NVIDIA_NIM_API_KEY || '').trim();
  if (!apiKey || apiKey === 'dummy') {
    const err: any = new Error('NVIDIA_NIM_API_KEY is not configured. Add it in Settings > Secrets.');
    err.statusCode = 503;
    throw err;
  }

  const maxTokens = Math.max(1024, opts?.maxTokens ?? 8192);
  const totalBudgetMs = Math.max(30_000, opts?.overallMs ?? 150_000);
  const perModelMs = Math.min(135_000, Math.floor(totalBudgetMs * 0.85));
  const idleMs = Math.max(25_000, opts?.idleMs ?? 60_000);
  const temperature = opts?.temperature ?? 0.15;

  const { default: OpenAI } = await import('openai');
  const client = new OpenAI({
    apiKey,
    baseURL: 'https://integrate.api.nvidia.com/v1',
    timeout: totalBudgetMs + 20_000,
    maxRetries: 0,
  });

  // Always prioritize flagship 262K-context 120B model; retry once on truncation/transient failure before falling back
  const primaryModel = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
  const fallbackModel = 'nvidia/nemotron-3.5-lightning-30b-a3b';
  const ordered = [primaryModel, fallbackModel];

  const now = Date.now();
  const ready = ordered.filter(m => (nimModelCooldownUntil.get(m) || 0) <= now);
  const baseCandidates = ready.length > 0 ? ready : ordered;
  // Build attempt list: try super-vl-120b twice if needed before falling back to lightning-30b
  const candidates = baseCandidates[0] === primaryModel
    ? [primaryModel, primaryModel, fallbackModel]
    : baseCandidates;
  const deadlineAt = Date.now() + totalBudgetMs;
  const trace: string[] = [];
  let lastErr: any = null;
  let bestPartial: { parsed: any; modelUsed: string; schemaMode: 'json_schema' | 'json_object'; score: number } | null = null;

  type FmtMode = 'json_schema' | 'json_object';

  const invokeModel = async (model: string, fmtMode: FmtMode): Promise<{ text: string; finishReason: string }> => {
    const remaining = deadlineAt - Date.now();
    if (remaining < 6_000) throw new Error(`NIM budget exhausted before ${model}`);
    const thisMs = Math.min(perModelMs, remaining);
    const thisIdleMs = Math.min(idleMs, Math.max(18_000, Math.floor(thisMs * 0.72)));
    const controller = new AbortController();
    const overallTimer = setTimeout(() => controller.abort(new Error(`NIM (${model}) timeout`)), thisMs);
    let idleTimer: NodeJS.Timeout | undefined;
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(new Error(`NIM (${model}) stalled`)), thisIdleMs);
    };
    resetIdle();
    const t0 = Date.now();
    const shortM = model.split('/').pop() || model;

    const responseFormat =
      fmtMode === 'json_schema' && opts?.jsonSchema
        ? {
            type: 'json_schema',
            json_schema: {
              name: opts.jsonSchema.name,
              strict: true,
              schema: opts.jsonSchema.schema,
            },
          }
        : { type: 'json_object' };

    try {
      const stream: any = await client.chat.completions.create(
        {
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
          temperature,
          max_tokens: maxTokens,
          stream: true,
          response_format: responseFormat,
          chat_template_kwargs: { enable_thinking: false },
        } as any,
        { signal: controller.signal },
      );

      const parts: string[] = [];
      let finishReason = '';
      for await (const chunk of stream) {
        resetIdle();
        const ch = chunk?.choices?.[0];
        if (ch?.finish_reason) finishReason = String(ch.finish_reason);
        if (typeof ch?.delta?.content === 'string' && ch.delta.content) {
          parts.push(ch.delta.content);
        }
      }
      const joined = parts.join('').trim();
      console.info(`[ResearchPack] NIM ${shortM} (fmt=${fmtMode}) done in ${Date.now() - t0}ms len=${joined.length} fin=${finishReason || 'ok'}`);
      if (finishReason === 'length') {
        console.warn(`[ResearchPack] WARNING: ${shortM} output truncated (finish_reason=length, max_tokens=${maxTokens})`);
        // Treat truncated output as retryable so primary model retries cleanly instead of silently delivering clipped JSON
        throw new Error(`NIM (${shortM}) output truncated (finish_reason=length)`);
      }
      if (!joined) throw new Error(`NIM (${shortM}) returned empty content`);
      return { text: joined, finishReason };
    } finally {
      clearTimeout(overallTimer);
      if (idleTimer) clearTimeout(idleTimer);
    }
  };

  for (const model of candidates) {
    if (Date.now() >= deadlineAt - 6_000) break;
    const shortM = model.split('/').pop() || model;
    const initFmt: FmtMode = opts?.jsonSchema ? 'json_schema' : 'json_object';
    try {
      const res = await invokeModel(model, initFmt);
      const parsed = extractJsonObjectSafe(res.text);
      if (opts?.validate && !opts.validate(parsed)) {
        const sc = opts.score ? opts.score(parsed) : 0;
        if (sc > 0 && (!bestPartial || sc > bestPartial.score)) {
          bestPartial = { parsed, modelUsed: model, schemaMode: initFmt, score: sc };
        }
        throw new Error(`NIM (${shortM}) incomplete JSON payload (score=${sc})`);
      }
      return { parsed, modelUsed: model, schemaMode: initFmt };
    } catch (err: any) {
      lastErr = err;
      const status = Number(err?.status || err?.statusCode || 0);
      const msg = String(err?.message || '').toLowerCase();
      trace.push(`${shortM}:${status || msg.slice(0, 30)}`);

      if (
        initFmt === 'json_schema' &&
        (status === 400 || status === 422 || /json_schema|response_format|schema|structured/i.test(msg)) &&
        !msg.includes('timeout') &&
        !msg.includes('abort') &&
        deadlineAt - Date.now() > 15_000
      ) {
        console.warn(`[ResearchPack] WARNING: ${model} rejected strict json_schema (status=${status || 'err'}), falling back to json_object: ${String(err?.message || err).slice(0, 180)}`);
        try {
          const res2 = await invokeModel(model, 'json_object');
          const parsed2 = extractJsonObjectSafe(res2.text);
          return { parsed: parsed2, modelUsed: model, schemaMode: 'json_object' };
        } catch (err2: any) {
          lastErr = err2;
        }
      }

      if (msg.includes('timeout') || msg.includes('stalled') || status === 503 || status === 404 || status === 429) {
        // Only cool down primary model if we aren't about to retry it immediately
        if (model !== primaryModel || status === 404 || status === 429) {
          nimModelCooldownUntil.set(model, Date.now() + (status === 404 ? 60 * 60_000 : 10 * 60_000));
        }
      }
    }
  }

  if (bestPartial) {
    console.info(`[ResearchPack] Using best partial payload from ${bestPartial.modelUsed} (score=${bestPartial.score})`);
    return { parsed: bestPartial.parsed, modelUsed: bestPartial.modelUsed, schemaMode: bestPartial.schemaMode };
  }

  const out: any = new Error(`${lastErr?.message || 'NVIDIA NIM unavailable'}${trace.length ? ` [${trace.join(' | ')}]` : ''}`);
  if (/timeout|stalled|abort/i.test(String(lastErr?.message || ''))) out.statusCode = 504;
  throw out;
}

function formatNseDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${d.getFullYear()}`;
}

function parseNseIso(raw: string): string {
  const s = String(raw || '').trim();
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})/);
  if (m) {
    const months: Record<string, string> = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
    };
    const mo = months[m[2].toLowerCase()];
    if (mo) {
      const yr = m[3].length === 2 ? `20${m[3]}` : m[3];
      return `${yr}-${mo}-${m[1].padStart(2, '0')}`;
    }
  }
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? '' : dt.toISOString().slice(0, 10);
}

function formatDisplayDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const mos = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${m[3]} ${mos[Number(m[2]) - 1] || m[2]} ${m[1]}`;
}

function dateLabelToRealIso(label?: string | null): string | undefined {
  const s = String(label || '').trim();
  const m = s.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b/i);
  if (!m) return undefined;
  const idx = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].slice(0, 3).toLowerCase());
  if (idx < 0) return undefined;
  return `${m[3]}-${String(idx + 1).padStart(2, '0')}-${String(Number(m[1])).padStart(2, '0')}`;
}

function dateLabelSortMs(label?: string | null): number {
  const iso = dateLabelToRealIso(label);
  if (iso) {
    const ms = Date.parse(`${iso}T12:00:00Z`);
    if (Number.isFinite(ms)) return ms;
  }
  const myM = String(label || '').match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b/i);
  if (myM) {
    const idx = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(myM[1].slice(0, 3).toLowerCase());
    if (idx >= 0) return Date.UTC(Number(myM[2]), idx, 15, 12, 0, 0);
  }
  return 0;
}

function classifyMaterialFiling(subject: string, detail: string): { category: string; priority: number } | null {
  const text = `${subject} ${detail}`;
  if (NOISE_FILING_RE.test(text) && !/monitoring\s+agency|offer\s+document|qip|warrant|preferential|irdai|usfda|capex|expansion|launch/i.test(text)) {
    return null;
  }
  let best: { category: string; priority: number } | null = null;
  for (const rule of MATERIAL_FILING_RULES) {
    if (rule.re.test(text)) {
      if (!best || rule.priority > best.priority) {
        best = { category: rule.category, priority: rule.priority };
      }
    }
  }
  return best;
}

export async function fetchMaterialNseFilings(symbol: string, daysBack = 365): Promise<MaterialNseFiling[]> {
  const cleanSym = symbol.trim().toUpperCase().replace(/\.NS$|\.BO$|^NSE:|^BSE:/gi, '');
  const cached = materialNseCache.get(cleanSym);
  if (cached && Date.now() - cached.ts < NSE_FILINGS_TTL_MS) {
    return cached.data;
  }

  const toDate = new Date();
  const fromDate = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
  const url = `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(cleanSym)}&from_date=${formatNseDate(fromDate)}&to_date=${formatNseDate(toDate)}`;
  const results: MaterialNseFiling[] = [];

  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': SCRAPER_UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(cleanSym)}`,
      },
      signal: AbortSignal.timeout(5500),
    });
    if (resp.ok) {
      const json = await resp.json();
      if (Array.isArray(json)) {
        const seen = new Set<string>();
        for (const item of json) {
          const subject = String(item?.desc || item?.sm_desc || '').trim();
          const detail = String(item?.attchmntText || item?.attchmntDesc || subject).trim();
          const cls = classifyMaterialFiling(subject, detail);
          if (!cls) continue;
          const iso = parseNseIso(String(item?.an_dt || item?.sort_date || item?.exchdisstime || ''));
          if (!iso) continue;
          const dedupeKey = `${iso}_${cls.category}_${detail.toLowerCase().slice(0, 48)}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          const rawPdf = String(item?.attchmntFile || '').trim();
          const pdfUrl = rawPdf && /^https?:\/\//i.test(rawPdf)
            ? rawPdf
            : rawPdf
              ? `https://nsearchives.nseindia.com/corporate/${rawPdf.replace(/^\/+/, '')}`
              : null;
          results.push({
            date: iso,
            displayDate: formatDisplayDate(iso),
            category: cls.category,
            priority: cls.priority,
            title: subject.length > 90 ? `${subject.slice(0, 87)}...` : subject,
            summary: detail.length > 280 ? `${detail.slice(0, 277)}...` : detail,
            pdfUrl,
          });
        }
      }
    }
  } catch (err: any) {
    console.info(`[ResearchPack] NSE material filings notice for ${cleanSym}:`, err?.message || err);
  }

  results.sort((a, b) => b.priority - a.priority || b.date.localeCompare(a.date));
  const top = results.slice(0, 14);
  materialNseCache.set(cleanSym, { ts: Date.now(), data: top });
  return top;
}

function toMeta(doc: MultiQuarterResearchDoc): ResearchSourceDoc {
  return {
    slot: doc.slot,
    displayType: doc.displayType,
    label: doc.label,
    quarter: doc.quarter,
    date: doc.date,
    url: doc.url,
    kind: doc.kind,
    category: doc.category,
    pageCount: doc.pageCount,
    pagesRead: doc.pagesRead,
    fullTextRead: doc.fullTextRead,
    textStatus: doc.textStatus,
  };
}

/**
 * Priority-ordered corpus assembler for single-context `nemotron-3.5-super-vl-120b-a12b` (<=700K chars):
 *  1. `q0_transcript` (100% intact first)
 *  2. `q1_transcript` (100% intact second)
 *  3. `q0_ppt` (100% intact third)
 *  4. `q2_transcript`, `q3_transcript` (for GUID)
 *  5. Extracted material exchange filings
 * Never truncates `q0_transcript` or `q0_ppt`.
 */
export function assembleResearchCorpus(
  pack: ResearchPack,
  mode: 'ctls' | 'guid',
  maxChars = MAX_CORPUS_CHARS,
): { corpusText: string; usedSources: ResearchSourceDoc[]; rawCorpusForCheck: string } {
  const maxTx = mode === 'guid' ? 4 : 2;
  const txList = pack.transcripts.slice(0, maxTx);
  const pptDoc = pack.ppt;
  const filingDocs = pack.filings.filter(f => f.meta.textStatus === 'extracted' && f.text);

  const selectedBlocks: Array<{ header: string; text: string; meta: ResearchSourceDoc; priority: number }> = [];
  if (txList[0]) selectedBlocks.push({ header: `Q0 TRANSCRIPT: ${txList[0].meta.displayType} (${txList[0].meta.date})`, text: txList[0].text, meta: txList[0].meta, priority: 1 });
  if (txList[1]) selectedBlocks.push({ header: `PRIOR TRANSCRIPT (Q-1): ${txList[1].meta.displayType} (${txList[1].meta.date})`, text: txList[1].text, meta: txList[1].meta, priority: 2 });
  if (pptDoc) selectedBlocks.push({ header: `Q0 PRESENTATION: ${pptDoc.meta.displayType} (${pptDoc.meta.date})`, text: pptDoc.text, meta: pptDoc.meta, priority: 3 });
  for (let i = 2; i < txList.length; i++) {
    selectedBlocks.push({ header: `OLDER TRANSCRIPT (Q-${i}): ${txList[i].meta.displayType} (${txList[i].meta.date})`, text: txList[i].text, meta: txList[i].meta, priority: 4 + i });
  }
  filingDocs.forEach((f, idx) => {
    selectedBlocks.push({ header: `MATERIAL FILING: ${f.meta.category} — ${f.meta.label} (${f.meta.date})`, text: f.text, meta: f.meta, priority: 10 + idx });
  });

  // Allocate budget strictly in priority order (never clip priority 1, 2, or 3!)
  let remaining = maxChars;
  const kept: Array<{ header: string; text: string; meta: ResearchSourceDoc }> = [];
  for (const b of selectedBlocks) {
    if (b.priority <= 3) {
      kept.push(b);
      remaining -= b.text.length + 120;
    } else if (remaining >= 2_500) {
      if (b.text.length <= remaining) {
        kept.push(b);
        remaining -= b.text.length + 120;
      } else {
        kept.push({ ...b, text: b.text.slice(0, remaining - 120) });
        remaining = 0;
      }
    }
  }

  const corpusText = kept.map(k => `=== ${k.header} ===\n${k.text}`).join('\n\n');
  const rawCorpusForCheck = kept.map(k => k.text).join('\n');
  // Preserve scanned filing rows in usedSources so the Source Coverage table stays honest
  const scanned = pack.sources.filter(s => s.textStatus === 'scanned-or-empty');
  const usedSources = [...kept.map(k => k.meta), ...scanned];
  return { corpusText, usedSources, rawCorpusForCheck };
}

export async function buildMultiQuarterResearchPack(
  symbol: string,
  dossier: ChartFundamentalDossier,
  forceRefresh = false,
): Promise<ResearchPack> {
  loadPackDiskCache();
  const cleanSym = symbol.trim().toUpperCase().replace(/\.NS$|\.BO$|^NSE:|^BSE:/gi, '');
  if (!forceRefresh) {
    const cached = packCache.get(cleanSym);
    if (cached && cached.data.schema_version >= RESEARCH_PACK_SCHEMA_VERSION && Date.now() - cached.ts < PACK_TTL_MS) {
      return cached.data;
    }
  }

  const inFlight = packInFlight.get(cleanSym);
  if (inFlight) return inFlight;

  const task = (async (): Promise<ResearchPack> => {
    const materialFilings = await fetchMaterialNseFilings(cleanSym, 365).catch(() => [] as MaterialNseFiling[]);

    const filingPool: MaterialNseFiling[] = materialFilings.length > 0
      ? materialFilings
      : (dossier.filings || [])
          .map(f => {
            const cls = classifyMaterialFiling(`${f.category} ${f.title}`, f.summary || '');
            return cls ? {
              date: f.date,
              displayDate: f.displayDate || formatDisplayDate(f.date),
              category: cls.category,
              priority: cls.priority,
              title: f.title,
              summary: f.summary || f.title,
              pdfUrl: f.pdfUrl || null,
            } : null;
          })
          .filter((x): x is MaterialNseFiling => Boolean(x))
          .slice(0, 10);

    // Separate transcript & PPT candidates with Screener preferred on ties; presentation checked BEFORE concall!
    const txCands: Array<ConcallPdfCandidate & { priority: number; sortMs: number }> = [];
    const pptCands: Array<ConcallPdfCandidate & { priority: number; sortMs: number }> = [];

    for (const c of dossier.concallLinks || []) {
      if (!c?.url || !/^https?:\/\//i.test(c.url)) continue;
      const lbl = String(c.label || '').toLowerCase();
      const rawDate = c.dateLabel || c.label;
      const dateIso = dateLabelToRealIso(rawDate);
      const sortMs = dateLabelSortMs(rawDate);
      if (lbl.includes('ppt') || lbl.includes('presentation')) {
        pptCands.push({ label: c.label || 'Investor Presentation', quarter: c.quarter || 'Recent', url: c.url, kind: 'presentation', dateIso, priority: 2, sortMs });
      } else if (lbl.includes('transcript') || /\.pdf($|\?)/i.test(c.url)) {
        txCands.push({ label: c.label || 'Concall Transcript', quarter: c.quarter || 'Recent', url: c.url, kind: 'transcript', dateIso, priority: lbl.includes('transcript') ? 3 : 2, sortMs });
      }
    }

    for (const f of dossier.filings || []) {
      if (!f?.pdfUrl || !/^https?:\/\//i.test(f.pdfUrl)) continue;
      const t = `${f.category} ${f.title}`.toLowerCase();
      if (/\b(audio|recording|schedule|reschedule)\b/i.test(t) && !t.includes('transcript')) continue;
      const qM = f.title.match(/\b(Q[1-4]\s*FY\s*['’]?\s*\d{2,4})\b/i);
      const qHint = qM ? qM[1].toUpperCase().replace(/\s+/g, ' ') : (f.displayDate || f.date || 'Recent');
      const sortMs = f.date ? Date.parse(`${f.date}T12:00:00Z`) : 0;
      const isTx = t.includes('transcript');
      const isPpt = (t.includes('presentation') || t.includes('investor deck') || /\bppt\b/.test(t)) && !isTx;
      if (isPpt) {
        pptCands.push({ label: f.title.slice(0, 72), quarter: qHint, url: f.pdfUrl, kind: 'presentation', dateIso: f.date || undefined, priority: 1, sortMs });
      } else if (isTx || t.includes('concall') || t.includes('earnings call')) {
        txCands.push({ label: f.title.slice(0, 72), quarter: qHint, url: f.pdfUrl, kind: 'transcript', dateIso: f.date || undefined, priority: isTx ? 2 : 1, sortMs });
      }
    }

    const sortByRecency = <T extends { sortMs: number; priority: number }>(arr: T[]) =>
      arr.sort((a, b) => {
        if (Math.abs(a.sortMs - b.sortMs) > 20 * 86_400_000) return b.sortMs - a.sortMs;
        if (b.priority !== a.priority) return b.priority - a.priority;
        return b.sortMs - a.sortMs;
      });

    const filingCandidates: Array<ConcallPdfCandidate & { category?: string }> = filingPool
      .filter(f => f.pdfUrl && /^https?:\/\//i.test(f.pdfUrl) && f.priority >= 7 && !/presentation/i.test(f.category))
      .slice(0, 5)
      .map(f => ({
        label: `${f.category} (${f.displayDate})`,
        quarter: f.date.slice(0, 7),
        dateIso: f.date,
        url: f.pdfUrl!,
        kind: 'filing' as const,
        category: f.category,
      }));

    const docs = await fetchMultiQuarterResearchDocuments({
      transcriptCandidates: sortByRecency(txCands).map(({ priority: _p, sortMs: _s, ...r }) => r),
      pptCandidates: sortByRecency(pptCands).map(({ priority: _p, sortMs: _s, ...r }) => r),
      filingCandidates,
      maxTranscripts: 4,
      maxFilings: 3,
      overallDeadlineMs: 85_000,
    });

    const entityBasis: 'Consolidated' | 'Standalone' = dossier.entityBasis || 'Consolidated';
    const q0Quarter = docs.transcripts[0]?.quarter || docs.ppt?.quarter || dossier.latestCallMeta?.quarter || 'Latest';
    const asOfLabel = docs.transcripts[0]?.displayType || docs.ppt?.displayType || q0Quarter;
    const sources = docs.allSources.map(toMeta);

    const scannedDocs = sources.filter(s => s.textStatus === 'scanned-or-empty').map(s => s.label);
    const coverageNote = scannedDocs.length > 0
      ? `Text extraction unavailable (scanned/image-based PDF or blocked) for: ${scannedDocs.join(', ')}. Review linked exchange filings directly for slide/table-only disclosures.`
      : null;

    console.info(
      `[ResearchPack] ${cleanSym} v2 built: basis=${entityBasis} tx=${docs.transcripts.length} ` +
      `(${docs.transcripts.map(t => `${t.quarter}:${t.pagesRead}/${t.pageCount}p`).join(', ') || 'NONE'}) ` +
      `ppt=${docs.ppt ? `${docs.ppt.quarter}:${docs.ppt.pagesRead}/${docs.ppt.pageCount}p` : 'NONE'} ` +
      `filings=${docs.filings.filter(f => f.textStatus === 'extracted').length}/${docs.filings.length} ` +
      `totalPages=${docs.totalPagesRead}/${docs.totalPagesAvailable}`
    );

    const pack: ResearchPack = {
      schema_version: RESEARCH_PACK_SCHEMA_VERSION,
      symbol: cleanSym,
      entity_basis: entityBasis,
      builtAt: new Date().toISOString(),
      asOfLabel,
      q0Quarter,
      transcriptCount: docs.transcripts.length,
      totalPagesRead: docs.totalPagesRead,
      totalPagesAvailable: docs.totalPagesAvailable,
      sources,
      transcripts: docs.transcripts.map(t => ({ meta: toMeta(t), text: t.text })),
      ppt: docs.ppt ? { meta: toMeta(docs.ppt), text: docs.ppt.text } : null,
      filings: docs.filings.map(f => ({ meta: toMeta(f), text: f.text })),
      materialFilingsMeta: filingPool.map(f => ({
        date: f.date,
        category: f.category,
        title: f.title,
        summary: f.summary,
        url: f.pdfUrl,
      })),
      coverageNote,
    };

    packCache.set(cleanSym, { ts: Date.now(), data: pack });
    persistPackDiskCache();
    return pack;
  })();

  packInFlight.set(cleanSym, task);
  try {
    return await task;
  } finally {
    packInFlight.delete(cleanSym);
  }
}
