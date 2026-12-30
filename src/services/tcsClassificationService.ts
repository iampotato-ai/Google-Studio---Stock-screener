/**
 * India-TCS Classification Service (Sprint 1)
 *
 * Manages:
 *  - Idempotent PostgreSQL tables: `tcs_themes` & `stock_theme_mappings`
 *    (runtime feature-detection for `pgvector` so both local postgres:16-alpine
 *    and Cloud SQL/AI Studio work seamlessly on one branch).
 *  - High-signal 24M filing pre-filter (strips compliance/LODR/Screener chrome,
 *    guards against future-dated TEXT `eventDate`, diversifies across months).
 *  - 2-stage hybrid classifier: aligned embeddings -> top-10 candidate themes ->
 *    batched structured LLM verification (`aiStructuredClient.ts`, 15-18 stocks/call)
 *    strictly constrained to valid `tcs_themes` slugs.
 *  - Zero-dropout `industry_fallback` coverage for unprofiled DailyBar symbols.
 *  - Manual override protection (`manual_override = true` rows are never overwritten).
 */

import { prisma } from '../db/prisma.js';
import {
  INDIA_TCS_TAXONOMY,
  TCS_THEME_BY_SLUG,
  VALID_TCS_SLUGS,
  mapIndustryToDefaultTcsSlug,
  type TcsThemeSeed,
} from './tcsTaxonomy.js';
import {
  embedPassages,
  cosineSimilarity,
  serializeFloat32Buffer,
  deserializeFloat32Buffer,
  LOCAL_FALLBACK_EMBED_MODEL,
  computeLocalSemanticVector,
} from './embeddingClient.js';
import { callStructuredJson } from './aiStructuredClient.js';
import { stripScreenerChrome } from './phraseSpikeService.js';

export type TcsMappingSource = 'profile' | 'filing_pivot' | 'hybrid' | 'manual' | 'industry_fallback';

export interface RawFilingRow {
  symbol: string;
  eventDate: string;
  eventType?: string | null;
  nlpCategory?: string | null;
  headline?: string | null;
  summary?: string | null;
  rawUrl?: string | null;
}

export interface FilteredTcsFiling {
  date: string;
  category: string;
  text: string;
  rawUrl: string | null;
}

export interface StockThemeMappingRow {
  symbol: string;
  themeSlug: string;
  themeName: string;
  category: string;
  isPrimary: boolean;
  rankOrder: number;
  confidence: number;
  source: TcsMappingSource;
  filingCount: number;
  evidenceSummary: string | null;
  evidenceUrl: string | null;
  manualOverride: boolean;
  updatedAt: string;
}

let tablesReady = false;
let pgVectorAvailable: boolean | null = null;

export async function detectTcsPgVector(): Promise<boolean> {
  if (pgVectorAvailable !== null) return pgVectorAvailable;
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ ok: number }>>(
      `SELECT 1 AS ok FROM pg_available_extensions WHERE name = 'vector' LIMIT 1`
    );
    pgVectorAvailable = rows.length > 0;
  } catch {
    pgVectorAvailable = false;
  }
  return pgVectorAvailable;
}

export async function ensureTcsTables(): Promise<void> {
  if (tablesReady) return;
  const hasVec = await detectTcsPgVector();
  if (hasVec) {
    await prisma.$executeRawUnsafe(`CREATE EXTENSION IF NOT EXISTS vector`).catch(() => {});
  }
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS tcs_themes (
      slug TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      keywords TEXT[] NOT NULL DEFAULT '{}',
      embedding BYTEA,
      embedding_model TEXT,
      is_active BOOLEAN NOT NULL DEFAULT true,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  if (hasVec) {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE tcs_themes ADD COLUMN IF NOT EXISTS embedding_vec vector(768)`
    ).catch(() => {});
  }
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS stock_theme_mappings (
      symbol TEXT NOT NULL,
      theme_slug TEXT NOT NULL REFERENCES tcs_themes(slug) ON DELETE CASCADE,
      is_primary BOOLEAN NOT NULL DEFAULT false,
      rank_order SMALLINT NOT NULL DEFAULT 1,
      confidence REAL NOT NULL DEFAULT 0.7,
      source VARCHAR(24) NOT NULL DEFAULT 'profile',
      filing_count INT NOT NULL DEFAULT 0,
      evidence_summary TEXT,
      evidence_url TEXT,
      manual_override BOOLEAN NOT NULL DEFAULT false,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (symbol, theme_slug)
    )
  `);
  await prisma.$executeRawUnsafe(`ALTER TABLE stock_theme_mappings ADD COLUMN IF NOT EXISTS evidence_url TEXT`).catch(() => {});
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_stm_theme_slug ON stock_theme_mappings (theme_slug)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_stm_primary ON stock_theme_mappings (is_primary) WHERE is_primary = true`);
  tablesReady = true;
}

const NOISE_FILING_PATTERN =
  /\b(trading\s+window|postal\s+ballot|board\s+meeting\s+(?:intimation|notice|outcome)|scrutinizer|sast|reg(?:ulation)?\s*30|reg(?:ulation)?\s*74|reg(?:ulation)?\s*39|loss\s+of\s+share|duplicate\s+share|newspaper|record\s+date|book\s+closure|dividend|esop|agm\s+notice|egm\s+notice|voting\s+results|shareholder\s+meeting|intimation\s+of\s+schedule|audio\s+recording|crisil|icra|care\s+rating|fitch|india\s+ratings|change\s+in\s+director|resignation\s+of\s+company\s+secretary|appointment\s+of\s+auditor|certificate\s+under|compliance\s+certificate|reconciliation\s+of\s+share)\b/i;

const HIGH_SIGNAL_PATTERN =
  /\b(order\s+win|award|contract|capex|expansion|commission|greenfield|brownfield|capacity|plant|facility|jv|joint\s+venture|mou|acqui|merger|amalgam|approv|usfda|launch|new\s+product|patent|licen[cs]e|subsidiar|qip|preferential|demerger|bess|hvdc|kavach|solar|defense|defence|aerospace|semicon|data\s+center|battery|electrolyzer|hydrogen|smart\s+meter|cdmo|peptide|hospital|hotel|boutique|store)\b/i;

function scoreFilingRow(row: RawFilingRow, cleanedText: string): number {
  let score = 0;
  const cat = String(row.nlpCategory || '').toLowerCase();
  if (cat === 'order win') score += 50;
  else if (cat === 'expansion') score += 45;
  else if (cat === 'acquisition') score += 42;
  else if (cat === 'regulatory') score += 30;
  else if (cat === 'earnings') score += 16;
  if (HIGH_SIGNAL_PATTERN.test(cleanedText)) score += 35;
  if (/\.(pdf)($|\?)/i.test(String(row.rawUrl || ''))) score += 5;
  return score;
}

/**
 * Pure exported filing filter:
 *  - Drops future-dated rows (string ISO guard for TEXT `eventDate`)
 *  - Strips compliance/LODR/credit-rating/Screener UI chrome noise
 *  - Picks up to `maxCount` (default 12) diverse high-signal filings across the trailing 24M
 *    so recent 30-day bursts never drown out earlier capex/order-win pivots.
 */
export function filterHighSignalFilings(
  rows: RawFilingRow[],
  options?: { todayIso?: string; monthsBack?: number; maxCount?: number }
): FilteredTcsFiling[] {
  const todayIso = options?.todayIso || new Date().toISOString().slice(0, 10);
  const monthsBack = options?.monthsBack ?? 24;
  const maxCount = options?.maxCount ?? 12;
  const cutoffMs = Date.parse(`${todayIso}T00:00:00Z`) - monthsBack * 30.5 * 86_400_000;
  const cutoffIso = new Date(cutoffMs).toISOString().slice(0, 10);

  const candidates: Array<FilteredTcsFiling & { score: number; monthKey: string }> = [];
  const seenKeys = new Set<string>();

  for (const r of rows || []) {
    const dt = String(r?.eventDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) continue;
    if (dt > todayIso || dt < cutoffIso) continue;

    const rawCombined = `${r.headline || ''} ${r.summary || ''}`.trim();
    const cleaned = stripScreenerChrome(rawCombined).replace(/\s+/g, ' ').trim();
    if (cleaned.length < 14) continue;
    if (NOISE_FILING_PATTERN.test(cleaned) && !HIGH_SIGNAL_PATTERN.test(cleaned)) continue;

    const score = scoreFilingRow(r, cleaned);
    if (score < 20) continue; // skip pure generic "Announcement" boilerplate

    const dedupeKey = `${dt.slice(0, 7)}:${cleaned.toLowerCase().slice(0, 48)}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    candidates.push({
      date: dt,
      category: String(r.nlpCategory || r.eventType || 'Filing').trim(),
      text: cleaned.slice(0, 220),
      rawUrl: r.rawUrl && /^https?:\/\//i.test(String(r.rawUrl)) ? String(r.rawUrl) : null,
      score,
      monthKey: dt.slice(0, 7),
    });
  }

  candidates.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));

  // Diversity pass: take at most 2 filings per calendar month first, then fill remaining slots by score
  const picked: FilteredTcsFiling[] = [];
  const monthCounts = new Map<string, number>();
  const deferred: typeof candidates = [];

  for (const c of candidates) {
    if (picked.length >= maxCount) break;
    const mc = monthCounts.get(c.monthKey) || 0;
    if (mc < 2) {
      picked.push({ date: c.date, category: c.category, text: c.text, rawUrl: c.rawUrl });
      monthCounts.set(c.monthKey, mc + 1);
    } else {
      deferred.push(c);
    }
  }
  for (const c of deferred) {
    if (picked.length >= maxCount) break;
    picked.push({ date: c.date, category: c.category, text: c.text, rawUrl: c.rawUrl });
  }
  return picked.sort((a, b) => b.date.localeCompare(a.date));
}

function themeEmbeddingText(t: TcsThemeSeed): string {
  return `${t.name} | ${t.category} | ${t.description} | Keywords: ${t.keywords.join(', ')}`;
}

/**
 * Seeds all 100 canonical India-TCS themes idempotently and embeds them with the chosen model.
 */
export async function seedTcsThemes(opts?: {
  allowRemoteEmbed?: boolean;
  forceEmbed?: boolean;
}): Promise<{ count: number; embeddingModel: string; vecsBySlug: Map<string, Float32Array> }> {
  await ensureTcsTables();
  const hasVec = await detectTcsPgVector();
  const allowRemote = opts?.allowRemoteEmbed !== false;

  // Upsert metadata first
  for (const t of INDIA_TCS_TAXONOMY) {
    await prisma.$executeRawUnsafe(
      `INSERT INTO tcs_themes (slug, name, category, description, keywords, is_active, updated_at)
       VALUES ($1, $2, $3, $4, $5::text[], true, NOW())
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         description = EXCLUDED.description,
         keywords = EXCLUDED.keywords,
         is_active = true,
         updated_at = NOW()`,
      t.slug,
      t.name,
      t.category,
      t.description,
      t.keywords
    );
  }

  // Deactivate any removed legacy slugs cleanly
  const validArr = Array.from(VALID_TCS_SLUGS);
  await prisma.$executeRawUnsafe(
    `UPDATE tcs_themes SET is_active = false WHERE NOT (slug = ANY($1::text[]))`,
    validArr
  ).catch(() => {});

  // Load existing embeddings to avoid re-embedding when model already matches
  const existing = await prisma.$queryRawUnsafe<
    Array<{ slug: string; embedding: Buffer | null; embedding_model: string | null }>
  >(`SELECT slug, embedding, embedding_model FROM tcs_themes WHERE is_active = true`);
  const existingMap = new Map(existing.map(r => [r.slug, r]));
  const modelsPresent = new Set(existing.map(r => r.embedding_model).filter(Boolean));
  const needsEmbed =
    Boolean(opts?.forceEmbed) ||
    existing.length < INDIA_TCS_TAXONOMY.length ||
    existing.some(r => !r.embedding) ||
    modelsPresent.size > 1 ||
    (allowRemote && modelsPresent.has(LOCAL_FALLBACK_EMBED_MODEL) && Boolean((process.env.GEMINI_API_KEY || '').trim()));

  const vecsBySlug = new Map<string, Float32Array>();
  let usedModel = existing.find(r => r.embedding_model)?.embedding_model || LOCAL_FALLBACK_EMBED_MODEL;

  if (!needsEmbed) {
    for (const r of existing) {
      const vec = deserializeFloat32Buffer(r.embedding);
      if (vec) vecsBySlug.set(r.slug, vec);
    }
    return { count: INDIA_TCS_TAXONOMY.length, embeddingModel: usedModel, vecsBySlug };
  }

  // Embed in chunks of 25 (embedPassages uses <=32 batch cap for Gemini/NIM)
  const allTexts = INDIA_TCS_TAXONOMY.map(themeEmbeddingText);
  const allVecs: Float32Array[] = [];
  let chosenModel = '';
  let abortedRemote = false;

  for (let i = 0; i < allTexts.length; i += 25) {
    const chunk = allTexts.slice(i, i + 25);
    const res = await embedPassages(chunk, {
      allowRemote: allowRemote && !abortedRemote,
      preferGemini: true,
      pacingMs: 110,
    });
    if (!chosenModel) {
      chosenModel = res.model;
    } else if (res.model !== chosenModel) {
      // Never mix dimensions/models across the 100 themes — cleanly fall back to uniform local space
      abortedRemote = true;
      chosenModel = LOCAL_FALLBACK_EMBED_MODEL;
      allVecs.length = 0;
      for (const txt of allTexts) allVecs.push(computeLocalSemanticVector(txt));
      break;
    }
    allVecs.push(...res.vecs);
  }

  usedModel = chosenModel || LOCAL_FALLBACK_EMBED_MODEL;
  for (let i = 0; i < INDIA_TCS_TAXONOMY.length; i++) {
    const slug = INDIA_TCS_TAXONOMY[i].slug;
    const vec = allVecs[i] || computeLocalSemanticVector(allTexts[i]);
    vecsBySlug.set(slug, vec);
    const buf = serializeFloat32Buffer(vec);
    await prisma.$executeRawUnsafe(
      `UPDATE tcs_themes SET embedding = $2, embedding_model = $3, updated_at = NOW() WHERE slug = $1`,
      slug,
      buf,
      usedModel
    );
    if (hasVec && vec.length === 768) {
      const lit = `[${Array.from(vec).join(',')}]`;
      await prisma.$executeRawUnsafe(
        `UPDATE tcs_themes SET embedding_vec = $2::vector WHERE slug = $1`,
        slug,
        lit
      ).catch(() => {});
    }
  }

  void existingMap;
  return { count: INDIA_TCS_TAXONOMY.length, embeddingModel: usedModel, vecsBySlug };
}

export interface TcsStockDossier {
  symbol: string;
  companyName: string;
  sector: string | null;
  industry: string | null;
  profileText: string;
  filings: FilteredTcsFiling[];
  candidateSlugs: string[];
}

/**
 * Retrieves top-K candidate themes via aligned embedding cosine similarity + keyword overlap.
 */
export function retrieveTopCandidateThemes(
  stockVec: Float32Array,
  stockTextLower: string,
  themeVecs: Map<string, Float32Array>,
  topK = 10
): Array<{ slug: string; score: number }> {
  const scored: Array<{ slug: string; score: number }> = [];
  for (const t of INDIA_TCS_TAXONOMY) {
    const tv = themeVecs.get(t.slug);
    const cos = tv && tv.length === stockVec.length ? cosineSimilarity(stockVec, tv) : 0;
    let kwHits = 0;
    for (const kw of t.keywords) {
      const kwL = kw.toLowerCase();
      if (kwL.length <= 3) {
        if (new RegExp(`\\b${kwL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(stockTextLower)) kwHits++;
      } else if (stockTextLower.includes(kwL)) {
        kwHits++;
      }
    }
    const kwBoost = Math.min(0.45, kwHits * 0.09);
    scored.push({ slug: t.slug, score: cos + kwBoost });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

const TCS_BATCH_SCHEMA = {
  name: 'tcs_batch_classification',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['classifications'],
    properties: {
      classifications: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['symbol', 'primary_slug', 'secondary'],
          properties: {
            symbol: { type: 'string' },
            primary_slug: { type: 'string' },
            secondary: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['slug', 'source', 'confidence', 'evidence_summary', 'evidence_filing_idx'],
                properties: {
                  slug: { type: 'string' },
                  source: { type: 'string' },
                  confidence: { type: 'number' },
                  evidence_summary: { type: 'string' },
                  evidence_filing_idx: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
                },
              },
            },
          },
        },
      },
    },
  },
};

export interface ClassifiedStockResult {
  symbol: string;
  mappings: Array<{
    themeSlug: string;
    isPrimary: boolean;
    rankOrder: number;
    confidence: number;
    source: TcsMappingSource;
    filingCount: number;
    evidenceSummary: string | null;
    evidenceUrl: string | null;
  }>;
}

/**
 * Classifies a batch of 15-18 stocks in one strict JSON LLM call, strictly constrained to valid TCS slugs.
 */
export async function classifyStockBatchWithLlm(
  batch: TcsStockDossier[],
  batchIdx: number
): Promise<ClassifiedStockResult[]> {
  const allowedUniverse = new Set<string>();
  const blocks = batch.map(s => {
    const cands = s.candidateSlugs.filter(sl => VALID_TCS_SLUGS.has(sl));
    cands.forEach(c => allowedUniverse.add(c));
    const filingLines = s.filings.slice(0, 8).map(
      (f, idx) => `  [${idx}] (${f.date}, ${f.category}) ${f.text}`
    );
    return [
      `SYMBOL: ${s.symbol} | Name: ${s.companyName} | Industry: ${s.industry || 'n/a'} | Sector: ${s.sector || 'n/a'}`,
      `CANDIDATE_SLUGS: ${cands.map(sl => `${sl} (${TCS_THEME_BY_SLUG.get(sl)?.name})`).join(', ')}`,
      `PROFILE: ${s.profileText.slice(0, 520)}`,
      filingLines.length ? `FILINGS:\n${filingLines.join('\n')}` : 'FILINGS: none high-signal',
    ].join('\n');
  });

  const systemInstruction = `You are a senior Indian NSE equity classification analyst mapping stocks to our canonical India-TCS theme taxonomy.
Rules:
1. Choose ONLY slugs from each stock's listed CANDIDATE_SLUGS (NEVER invent slugs).
2. Assign EXACTLY 1 primary_slug representing the company's CORE revenue/business engine.
3. Assign 0 to 3 secondary themes ONLY when genuinely backed by secondary divisions or concrete filings (order wins, capex, JVs, new products, approvals). Do NOT pad with weak guesses.
4. For each secondary theme, set source to "profile" (existing division), "filing_pivot" (driven by a new order/capex/expansion filing), or "hybrid" (both). Keep evidence_summary <= 105 chars citing the concrete product/capex/order. Set evidence_filing_idx to the matching [idx] integer (0-based) if backed by a filing, else null.
5. Return an entry for EVERY symbol in the input batch.`;

  const prompt = `Classify these ${batch.length} NSE stocks:\n\n${blocks.join('\n\n---\n\n')}`;

  const res = await callStructuredJson<{
    classifications?: Array<{
      symbol?: string;
      primary_slug?: string;
      secondary?: Array<{
        slug?: string;
        source?: string;
        confidence?: number;
        evidence_summary?: string;
        evidence_filing_idx?: number | null;
      }>;
    }>;
  }>({
    systemInstruction,
    prompt,
    jsonSchema: TCS_BATCH_SCHEMA,
    maxTokens: 6144,
    temperature: 0.1,
    timeoutMs: 110_000,
    idleTimeoutMs: 45_000,
    label: `tcs-batch-${batchIdx}`,
  });

  const bySym = new Map<string, any>();
  for (const item of res.parsed?.classifications || []) {
    const sym = String(item?.symbol || '').trim().toUpperCase();
    if (sym) bySym.set(sym, item);
  }

  return batch.map(s => {
    const hit = bySym.get(s.symbol);
    const fallbackSlug = s.candidateSlugs[0] && VALID_TCS_SLUGS.has(s.candidateSlugs[0])
      ? s.candidateSlugs[0]
      : mapIndustryToDefaultTcsSlug(s.industry, s.sector);
    const primSlug = hit?.primary_slug && VALID_TCS_SLUGS.has(hit.primary_slug)
      ? String(hit.primary_slug)
      : fallbackSlug;

    const used = new Set<string>([primSlug]);
    const mappings: ClassifiedStockResult['mappings'] = [
      {
        themeSlug: primSlug,
        isPrimary: true,
        rankOrder: 1,
        confidence: 0.9,
        source: s.filings.length > 0 ? 'hybrid' : 'profile',
        filingCount: s.filings.length,
        evidenceSummary: s.filings[0]?.text ? s.filings[0].text.slice(0, 108) : `Core business profile (${s.industry || TCS_THEME_BY_SLUG.get(primSlug)?.name || ''})`.slice(0, 108),
        evidenceUrl: s.filings[0]?.rawUrl || null,
      },
    ];

    for (const sec of Array.isArray(hit?.secondary) ? hit.secondary : []) {
      if (mappings.length >= 4) break;
      const sl = String(sec?.slug || '').trim();
      if (!sl || !VALID_TCS_SLUGS.has(sl) || used.has(sl)) continue;
      used.add(sl);
      const rawSrc = String(sec?.source || 'profile').toLowerCase();
      const source: TcsMappingSource =
        rawSrc === 'filing_pivot' || rawSrc === 'hybrid' ? rawSrc : 'profile';
      const fi = Number.isInteger(sec?.evidence_filing_idx) ? Number(sec.evidence_filing_idx) : -1;
      const filingObj = fi >= 0 && fi < s.filings.length ? s.filings[fi] : (source === 'filing_pivot' ? s.filings[0] : null);
      const conf = Number.isFinite(Number(sec?.confidence)) ? Math.max(0.45, Math.min(0.99, Number(sec.confidence))) : 0.72;
      mappings.push({
        themeSlug: sl,
        isPrimary: false,
        rankOrder: mappings.length + 1,
        confidence: conf,
        source,
        filingCount: filingObj ? Math.max(1, s.filings.filter(f => f.rawUrl === filingObj.rawUrl).length) : 0,
        evidenceSummary: sec?.evidence_summary ? String(sec.evidence_summary).slice(0, 110) : null,
        evidenceUrl: filingObj?.rawUrl || null,
      });
    }

    return { symbol: s.symbol, mappings };
  });
}

/**
 * Persists classified mappings for a batch while NEVER overwriting `manual_override = true` rows.
 */
export async function persistClassifiedBatch(results: ClassifiedStockResult[]): Promise<number> {
  if (!results.length) return 0;
  await ensureTcsTables();
  const syms = results.map(r => r.symbol);

  const manualRows = await prisma.$queryRawUnsafe<Array<{ symbol: string }>>(
    `SELECT DISTINCT symbol FROM stock_theme_mappings WHERE symbol = ANY($1::text[]) AND manual_override = true`,
    syms
  );
  const manualSet = new Set(manualRows.map(r => r.symbol));

  let savedRows = 0;
  for (const res of results) {
    if (manualSet.has(res.symbol)) continue;
    await prisma.$executeRawUnsafe(
      `DELETE FROM stock_theme_mappings WHERE symbol = $1 AND manual_override = false`,
      res.symbol
    );
    for (const m of res.mappings) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO stock_theme_mappings
           (symbol, theme_slug, is_primary, rank_order, confidence, source, filing_count, evidence_summary, evidence_url, manual_override, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, NOW())
         ON CONFLICT (symbol, theme_slug) DO UPDATE SET
           is_primary = EXCLUDED.is_primary,
           rank_order = EXCLUDED.rank_order,
           confidence = EXCLUDED.confidence,
           source = EXCLUDED.source,
           filing_count = EXCLUDED.filing_count,
           evidence_summary = EXCLUDED.evidence_summary,
           evidence_url = EXCLUDED.evidence_url,
           updated_at = NOW()
         WHERE stock_theme_mappings.manual_override = false`,
        res.symbol,
        m.themeSlug,
        m.isPrimary,
        m.rankOrder,
        m.confidence,
        m.source,
        m.filingCount,
        m.evidenceSummary,
        m.evidenceUrl
      );
      savedRows++;
    }
  }
  return savedRows;
}

/**
 * Deterministic fallback mapping for any unprofiled DailyBar NSE symbol (`source = 'industry_fallback'`).
 * Never overwrites profile/hybrid/filing_pivot/manual rows.
 */
export async function applyIndustryFallbacks(
  entries: Array<{ symbol: string; industry?: string | null; sector?: string | null }>
): Promise<number> {
  await ensureTcsTables();
  const existing = await prisma.$queryRawUnsafe<Array<{ symbol: string }>>(
    `SELECT DISTINCT symbol FROM stock_theme_mappings`
  );
  const existingSet = new Set(existing.map(r => r.symbol.toUpperCase()));

  let inserted = 0;
  for (const e of entries) {
    const sym = String(e.symbol || '').trim().toUpperCase();
    if (!sym || existingSet.has(sym)) continue;
    const slug = mapIndustryToDefaultTcsSlug(e.industry, e.sector);
    if (!VALID_TCS_SLUGS.has(slug)) continue;
    await prisma.$executeRawUnsafe(
      `INSERT INTO stock_theme_mappings
         (symbol, theme_slug, is_primary, rank_order, confidence, source, filing_count, evidence_summary, evidence_url, manual_override, updated_at)
       VALUES ($1, $2, true, 1, 0.55, 'industry_fallback', 0, $3, NULL, false, NOW())
       ON CONFLICT (symbol, theme_slug) DO NOTHING`,
      sym,
      slug,
      `Mapped from NSE industry: ${e.industry || e.sector || 'General'}`.slice(0, 108)
    );
    existingSet.add(sym);
    inserted++;
  }
  return inserted;
}

/**
 * User manual override API (`PUT /api/v1/tcs/stock/:symbol`):
 * sets `manual_override = true` and `source = 'manual'` so future classifier runs never overwrite it.
 */
export async function upsertManualStockThemes(
  symbol: string,
  primarySlug: string,
  secondarySlugs: string[] = [],
  note?: string
): Promise<StockThemeMappingRow[]> {
  await ensureTcsTables();
  const cleanSym = String(symbol || '').trim().toUpperCase().replace(/^NSE:/i, '').replace(/\.NS$/i, '');
  if (!cleanSym) throw new Error('Symbol is required');
  if (!VALID_TCS_SLUGS.has(primarySlug)) throw new Error(`Invalid primary theme slug: ${primarySlug}`);

  const cleanSec = Array.from(new Set(secondarySlugs.map(s => String(s || '').trim())))
    .filter(s => s && s !== primarySlug && VALID_TCS_SLUGS.has(s))
    .slice(0, 3);

  await prisma.$executeRawUnsafe(`DELETE FROM stock_theme_mappings WHERE symbol = $1`, cleanSym);
  const all = [
    { slug: primarySlug, isPrimary: true, rankOrder: 1 },
    ...cleanSec.map((slug, i) => ({ slug, isPrimary: false, rankOrder: i + 2 })),
  ];
  for (const item of all) {
    await prisma.$executeRawUnsafe(
      `INSERT INTO stock_theme_mappings
         (symbol, theme_slug, is_primary, rank_order, confidence, source, filing_count, evidence_summary, evidence_url, manual_override, updated_at)
       VALUES ($1, $2, $3, $4, 1.0, 'manual', 0, $5, NULL, true, NOW())`,
      cleanSym,
      item.slug,
      item.isPrimary,
      item.rankOrder,
      note ? String(note).slice(0, 110) : 'Manual TCS override'
    );
  }
  return loadMappingsForSymbol(cleanSym);
}

export async function loadMappingsForSymbol(symbol: string): Promise<StockThemeMappingRow[]> {
  await ensureTcsTables();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT m.symbol, m.theme_slug, t.name AS theme_name, t.category,
            m.is_primary, m.rank_order, m.confidence, m.source,
            m.filing_count, m.evidence_summary, m.evidence_url, m.manual_override, m.updated_at
     FROM stock_theme_mappings m
     JOIN tcs_themes t ON t.slug = m.theme_slug
     WHERE m.symbol = $1
     ORDER BY m.is_primary DESC, m.rank_order ASC`,
    symbol.toUpperCase()
  );
  return rows.map(r => ({
    symbol: r.symbol,
    themeSlug: r.theme_slug,
    themeName: r.theme_name,
    category: r.category,
    isPrimary: Boolean(r.is_primary),
    rankOrder: Number(r.rank_order),
    confidence: Number(r.confidence),
    source: r.source as TcsMappingSource,
    filingCount: Number(r.filing_count || 0),
    evidenceSummary: r.evidence_summary || null,
    evidenceUrl: r.evidence_url || null,
    manualOverride: Boolean(r.manual_override),
    updatedAt: String(r.updated_at || ''),
  }));
}

export async function loadAllTcsMappings(): Promise<Map<string, StockThemeMappingRow[]>> {
  await ensureTcsTables();
  const rows = await prisma.$queryRawUnsafe<any[]>(
    `SELECT m.symbol, m.theme_slug, t.name AS theme_name, t.category,
            m.is_primary, m.rank_order, m.confidence, m.source,
            m.filing_count, m.evidence_summary, m.evidence_url, m.manual_override, m.updated_at
     FROM stock_theme_mappings m
     JOIN tcs_themes t ON t.slug = m.theme_slug
     WHERE t.is_active = true
     ORDER BY m.symbol ASC, m.is_primary DESC, m.rank_order ASC`
  );
  const bySym = new Map<string, StockThemeMappingRow[]>();
  for (const r of rows) {
    const sym = String(r.symbol).toUpperCase();
    let list = bySym.get(sym);
    if (!list) { list = []; bySym.set(sym, list); }
    list.push({
      symbol: sym,
      themeSlug: r.theme_slug,
      themeName: r.theme_name,
      category: r.category,
      isPrimary: Boolean(r.is_primary),
      rankOrder: Number(r.rank_order),
      confidence: Number(r.confidence),
      source: r.source as TcsMappingSource,
      filingCount: Number(r.filing_count || 0),
      evidenceSummary: r.evidence_summary || null,
      evidenceUrl: r.evidence_url || null,
      manualOverride: Boolean(r.manual_override),
      updatedAt: String(r.updated_at || ''),
    });
  }
  return bySym;
}

export async function getActiveTcsThemes(): Promise<Array<{ slug: string; name: string; category: string; description: string }>> {
  await ensureTcsTables();
  return prisma.$queryRawUnsafe<Array<{ slug: string; name: string; category: string; description: string }>>(
    `SELECT slug, name, category, description FROM tcs_themes WHERE is_active = true ORDER BY category ASC, name ASC`
  );
}
