/**
 * PostgreSQL `company_theme_profiles` Repository & Hybrid RRF Search Service (Phase P1.1)
 *
 * Replaces whole-file JSON regex scans with:
 *   - Weighted PostgreSQL `tsvector` + GIN index (`idx_ctp_fts`)
 *   - Compact `embedding BYTEA` (Float32Array) + <5ms in-memory cosine similarity
 *   - Hybrid Reciprocal Rank Fusion (RRF): 0.55 / (60 + rank_vec) + 0.45 / (60 + rank_lex)
 *   - Stale-profile detection strictly against CorporateEvent rows with eventDate <= today (IST)
 *     so future-dated filings never trigger an infinite refresh loop.
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';
import {
  LOCAL_FALLBACK_EMBED_MODEL,
  DENSE_EMBED_DIM,
  cosineSimilarity,
  deserializeFloat32Buffer,
  embedPassages,
  embedQuery,
  serializeFloat32Buffer,
} from './embeddingClient.js';
import { computeHybridRrfScores } from './themeScoringEngine.js';

export type NormalizedValueChainRole =
  | 'upstream_material'
  | 'component'
  | 'oem'
  | 'retail_service'
  | 'epc_infra'
  | 'other';

export interface CompanyThemeProfileRowInput {
  symbol: string;
  companyName: string;
  valueChainRole?: string | null;
  products?: string[] | string | null;
  rawMaterials?: string[] | null;
  endMarkets?: string[] | null;
  keyCustomers?: string[] | null;
  revenueMixNotes?: string | null;
  summary?: string | null;
  segments?: string | null;
  markets?: string | null;
  citations?: any[];
  profileVersion?: number;
  filingsSyncedAt?: Date | string | null;
}

export interface HybridSearchHit {
  symbol: string;
  companyName: string;
  rrfScore: number;
  vecScore: number;
  lexScore: number;
  vecRank: number | null;
  lexRank: number | null;
  valueChainRole: string;
  products: string[];
  rawMaterials: string[];
  endMarkets: string[];
  revenueMixNotes: string;
  citations: any[];
}

export interface HybridSearchResponse {
  query: string;
  embedModel: string;
  hybridMode: 'dense_hybrid_rrf' | 'local_hybrid_rrf' | 'lexical_only';
  totalProfiles: number;
  durationMs: number;
  hits: HybridSearchHit[];
}

export interface ProfileRepoStats {
  totalCount: number;
  staleCount: number;
  legacyVersionCount?: number;
  filingStaleCount?: number;
  vectorCount: number;
  embedModels: Record<string, number>;
  staleSymbols: string[];
}

interface VectorEntry {
  symbol: string;
  companyName: string;
  valueChainRole: string;
  products: string[];
  rawMaterials: string[];
  endMarkets: string[];
  revenueMixNotes: string;
  citations: any[];
  vec: Float32Array;
  model: string;
}

let tableReady = false;
let vectorIndex: { ts: number; primaryModel: string; entries: VectorEntry[]; bySymbol: Map<string, VectorEntry> } | null = null;
const VECTOR_INDEX_TTL_MS = 10 * 60 * 1000;

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/-EQ$/i, '');
}

export function getIstTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find(p => p.type === 'year')?.value || '2026';
  const m = parts.find(p => p.type === 'month')?.value || '01';
  const d = parts.find(p => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

export function normalizeValueChainRole(raw: any, textHint = ''): NormalizedValueChainRole {
  const r = String(raw || '').toLowerCase();
  const h = String(textHint || '').toLowerCase();
  if (r === 'upstream_material' || r === 'upstream') return 'upstream_material';
  if (r === 'component' || r === 'midstream') return 'component';
  if (r === 'oem') return 'oem';
  if (r === 'epc_infra' || /\b(epc|engineering procurement|infrastructure project|construction)\b/.test(h)) return 'epc_infra';
  if (r === 'retail_service' || r === 'service') return 'retail_service';
  return 'other';
}

export function splitProductList(raw: string[] | string | null | undefined): string[] {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map(x => String(x || '').trim()).filter(Boolean))).slice(0, 24);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return Array.from(
      new Set(
        raw
          .split(/[,;\n/|]+/)
          .map(x => x.replace(/\s+/g, ' ').trim())
          .filter(x => x.length >= 2)
      )
    ).slice(0, 24);
  }
  return [];
}

/**
 * Loads optional structured v2 CTLS/GUID catalysts per symbol for richer search_document indexing.
 */
export function loadV2CatalystTextBySymbol(): Map<string, string> {
  const out = new Map<string, string>();
  const append = (symRaw: any, txt: string) => {
    const sym = normSym(symRaw);
    const clean = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!sym || !clean) return;
    const prev = out.get(sym) || '';
    out.set(sym, prev ? `${prev} | ${clean}` : clean);
  };

  try {
    const cp = path.join(process.cwd(), 'data', 'growth_catalysts_cache.json');
    if (fs.existsSync(cp)) {
      const raw = JSON.parse(fs.readFileSync(cp, 'utf8'));
      for (const [k, entry] of Object.entries<any>(raw || {})) {
        const d = entry?.data;
        if (!d || Number(d.schema_version) < 2) continue;
        const parts: string[] = [];
        for (const c of Array.isArray(d.catalysts) ? d.catalysts : []) {
          if (c?.title) parts.push(String(c.title));
          if (c?.category) parts.push(String(c.category));
          if (c?.summary) parts.push(String(c.summary).slice(0, 160));
        }
        if (parts.length) append(d.symbol || k, parts.join(' '));
      }
    }
  } catch { /* optional */ }

  try {
    const gp = path.join(process.cwd(), 'data', 'guidance_tracker_cache.json');
    if (fs.existsSync(gp)) {
      const raw = JSON.parse(fs.readFileSync(gp, 'utf8'));
      for (const [k, entry] of Object.entries<any>(raw || {})) {
        const d = entry?.data;
        if (!d || Number(d.schema_version) < 2) continue;
        const parts: string[] = [];
        for (const it of Array.isArray(d.items) ? d.items : []) {
          if (it?.commitment_title) parts.push(String(it.commitment_title));
          if (it?.latest_outcome) parts.push(String(it.latest_outcome).slice(0, 120));
        }
        if (parts.length) append(d.symbol || k, parts.join(' '));
      }
    }
  } catch { /* optional */ }

  return out;
}

let pgVectorAvailable: boolean | null = null;

/**
 * Runtime feature-detection for pgvector (available on Google AI Studio / Cloud SQL,
 * absent on local postgres:16-alpine). Checked once per process; zero errors when absent.
 */
export async function detectPgVectorAvailable(): Promise<boolean> {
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

function toPgVectorLiteral(vec: Float32Array | null | undefined): string | null {
  if (!vec || vec.length !== DENSE_EMBED_DIM) return null;
  const parts = new Array<string>(vec.length);
  for (let i = 0; i < vec.length; i++) parts[i] = Number(vec[i]).toFixed(6);
  return `[${parts.join(',')}]`;
}

export async function ensureThemeProfilesTable(): Promise<void> {
  if (tableReady) return;
  const hasPgVec = await detectPgVectorAvailable();
  if (hasPgVec) {
    try {
      await prisma.$executeRawUnsafe(`CREATE EXTENSION IF NOT EXISTS vector`);
    } catch {
      pgVectorAvailable = false;
    }
  }
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS company_theme_profiles (
      symbol TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      value_chain_role TEXT NOT NULL DEFAULT 'other',
      products TEXT[] NOT NULL DEFAULT '{}',
      raw_materials TEXT[] NOT NULL DEFAULT '{}',
      end_markets TEXT[] NOT NULL DEFAULT '{}',
      key_customers TEXT[] NOT NULL DEFAULT '{}',
      products_text TEXT NOT NULL DEFAULT '',
      markets_materials_text TEXT NOT NULL DEFAULT '',
      revenue_mix_notes TEXT,
      search_document TEXT NOT NULL,
      citations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      fts TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', COALESCE(products_text, '')), 'A') ||
        setweight(to_tsvector('english', COALESCE(markets_materials_text, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(search_document, '')), 'C')
      ) STORED,
      embedding BYTEA,
      embedding_model TEXT,
      profile_version INT NOT NULL DEFAULT 1,
      filings_synced_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS idx_ctp_fts ON company_theme_profiles USING GIN (fts)
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS idx_ctp_synced ON company_theme_profiles (filings_synced_at)
  `);
  if (pgVectorAvailable) {
    try {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE company_theme_profiles ADD COLUMN IF NOT EXISTS embedding_vec vector(${DENSE_EMBED_DIM})`
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS idx_ctp_vec ON company_theme_profiles USING hnsw (embedding_vec vector_cosine_ops)`
      );
    } catch {
      // Non-fatal fallback: keep BYTEA Float32 scan if extension privilege or index build fails
      pgVectorAvailable = false;
    }
  }
  tableReady = true;
}

export function buildSearchDocument(input: CompanyThemeProfileRowInput, v2CatText = ''): {
  products: string[];
  rawMaterials: string[];
  endMarkets: string[];
  keyCustomers: string[];
  productsText: string;
  marketsMaterialsText: string;
  revenueMixNotes: string;
  searchDocument: string;
  role: NormalizedValueChainRole;
} {
  const products = splitProductList(input.products);
  const rawMaterials = splitProductList(input.rawMaterials);
  const endMarkets = splitProductList(input.endMarkets);
  const keyCustomers = splitProductList(input.keyCustomers);
  const productsText = products.join(' ');
  const marketsMaterialsText = [...endMarkets, ...rawMaterials].join(' ');
  const revenueMixNotes = String(input.revenueMixNotes || '').trim();
  const role = normalizeValueChainRole(input.valueChainRole, `${input.segments || ''} ${input.summary || ''}`);

  const docParts = [
    input.symbol,
    input.companyName,
    productsText,
    rawMaterials.join(' '),
    endMarkets.join(' '),
    keyCustomers.join(' '),
    String(input.segments || '').trim(),
    String(input.markets || '').trim(),
    String(input.summary || '').trim(),
    revenueMixNotes,
    v2CatText,
  ].filter(Boolean);

  return {
    products,
    rawMaterials,
    endMarkets,
    keyCustomers,
    productsText,
    marketsMaterialsText,
    revenueMixNotes,
    searchDocument: docParts.join(' | ').slice(0, 8000),
    role,
  };
}

export function invalidateThemeProfileVectorIndex(): void {
  vectorIndex = null;
}

export async function upsertCompanyThemeProfile(
  input: CompanyThemeProfileRowInput,
  opts?: { allowRemoteEmbedding?: boolean; v2CatText?: string }
): Promise<void> {
  const sym = normSym(input.symbol);
  if (!sym) return;
  await ensureThemeProfilesTable();

  const built = buildSearchDocument(input, opts?.v2CatText || '');
  const { vecs, model } = await embedPassages([built.searchDocument], {
    allowRemote: opts?.allowRemoteEmbedding ?? false,
  });
  const embBuf = vecs[0] ? serializeFloat32Buffer(vecs[0]) : null;
  const citationsJson = JSON.stringify(Array.isArray(input.citations) ? input.citations.slice(0, 12) : []);
  const profileVersion = input.profileVersion ?? 2;
  const syncedDate = input.filingsSyncedAt ? new Date(input.filingsSyncedAt) : new Date();
  const syncedIso = Number.isFinite(syncedDate.getTime()) ? syncedDate.toISOString() : new Date().toISOString();

  await prisma.$executeRawUnsafe(
    `INSERT INTO company_theme_profiles (
       symbol, company_name, value_chain_role,
       products, raw_materials, end_markets, key_customers,
       products_text, markets_materials_text,
       revenue_mix_notes, search_document, citations_json,
       embedding, embedding_model, profile_version, filings_synced_at, updated_at
     ) VALUES (
       $1, $2, $3,
       $4::text[], $5::text[], $6::text[], $7::text[],
       $8, $9,
       $10, $11, $12::jsonb,
       $13, $14, $15, $16::timestamptz, NOW()
     )
     ON CONFLICT (symbol) DO UPDATE SET
       company_name = EXCLUDED.company_name,
       value_chain_role = EXCLUDED.value_chain_role,
       products = EXCLUDED.products,
       raw_materials = EXCLUDED.raw_materials,
       end_markets = EXCLUDED.end_markets,
       key_customers = EXCLUDED.key_customers,
       products_text = EXCLUDED.products_text,
       markets_materials_text = EXCLUDED.markets_materials_text,
       revenue_mix_notes = EXCLUDED.revenue_mix_notes,
       search_document = EXCLUDED.search_document,
       citations_json = EXCLUDED.citations_json,
       embedding = EXCLUDED.embedding,
       embedding_model = EXCLUDED.embedding_model,
       profile_version = EXCLUDED.profile_version,
       filings_synced_at = EXCLUDED.filings_synced_at,
       updated_at = NOW()`,
    sym,
    String(input.companyName || sym).trim(),
    built.role,
    built.products,
    built.rawMaterials,
    built.endMarkets,
    built.keyCustomers,
    built.productsText,
    built.marketsMaterialsText,
    built.revenueMixNotes || null,
    built.searchDocument,
    citationsJson,
    embBuf,
    model,
    profileVersion,
    syncedIso
  );

  const vecLit = pgVectorAvailable ? toPgVectorLiteral(vecs[0]) : null;
  if (pgVectorAvailable && vecLit) {
    await prisma.$executeRawUnsafe(
      `UPDATE company_theme_profiles SET embedding_vec = $2::vector WHERE symbol = $1`,
      sym,
      vecLit
    ).catch(() => {});
  }

  vectorIndex = null;
}

/**
 * SQL-equivalent predicates for routine compliance/LODR/rating noise vs material
 * business pivots (aligned with `NOISE_FILING_PATTERN` / `HIGH_SIGNAL_PATTERN` in
 * `tcsClassificationService.ts`). Exported for unit tests.
 */
export const PROFILE_STALE_NOISE_REGEX =
  '(trading\\s+window|postal\\s+ballot|board\\s+meeting\\s+(intimation|notice|outcome)|scrutinizer|sast|reg(ulation)?\\s*30|reg(ulation)?\\s*74|reg(ulation)?\\s*39|loss\\s+of\\s+share|duplicate\\s+share|newspaper|record\\s+date|book\\s+closure|dividend|esop|agm\\s+notice|egm\\s+notice|voting\\s+results|shareholder\\s+meeting|intimation\\s+of\\s+schedule|audio\\s+recording|transcript|crisil|icra|care\\s+rating|fitch|india\\s+ratings|change\\s+in\\s+director|resignation\\s+of\\s+company\\s+secretary|appointment\\s+of\\s+auditor|certificate\\s+under|compliance\\s+certificate|reconciliation\\s+of\\s+share|investor\\s+presentation|analyst\\s*/\\s*investor\\s+meet)';

export const PROFILE_STALE_MATERIAL_REGEX =
  '(order\\s+win|award|contract|capex|expansion|commission|greenfield|brownfield|capacity|plant|facility|\\bjv\\b|joint\\s+venture|\\bmou\\b|acqui|merger|amalgam|usfda|new\\s+product|patent|licen[cs]e|subsidiar|\\bqip\\b|preferential|demerger|bess|hvdc|kavach|solar|defen[cs]e|aerospace|semicon|data\\s+center|battery|electrolyzer|hydrogen|smart\\s+meter|cdmo|peptide)';

export function isMaterialFilingForStaleness(headline?: string | null, summary?: string | null, nlpCategory?: string | null): boolean {
  const cat = String(nlpCategory || '').toLowerCase();
  if (cat === 'order win' || cat === 'expansion' || cat === 'acquisition') return true;
  const txt = `${headline || ''} ${summary || ''}`;
  const noiseRe = new RegExp(PROFILE_STALE_NOISE_REGEX, 'i');
  const matRe = new RegExp(PROFILE_STALE_MATERIAL_REGEX, 'i');
  if (matRe.test(txt)) return true;
  if (noiseRe.test(txt)) return false;
  return true;
}

/**
 * Returns total/stale profile metrics.
 * IMPORTANT: Compares filings_synced_at ONLY against material CorporateEvent rows with
 * eventDate <= today (IST), excluding routine compliance/LODR/rating noise so the
 * topbar pill does not permanently flag the entire universe stale every day.
 */
export async function getThemeProfileStats(): Promise<ProfileRepoStats> {
  await ensureThemeProfilesTable();
  const todayIst = getIstTodayIso();

  const [totals, staleRows, modelRows] = await Promise.all([
    prisma.$queryRawUnsafe<Array<{ total: number; with_vec: number }>>(
      `SELECT COUNT(*)::int AS total, COUNT(embedding)::int AS with_vec FROM company_theme_profiles`
    ),
    prisma.$queryRawUnsafe<Array<{ symbol: string; is_filing_stale: boolean; is_legacy_ver: boolean }>>(
      `WITH latest_ev AS (
         SELECT symbol, MAX("eventDate") AS max_ev_date
         FROM "CorporateEvent"
         WHERE "eventDate" <= $1
           AND (
             LOWER(COALESCE("nlpCategory", '')) IN ('order win', 'expansion', 'acquisition')
             OR (COALESCE(headline, '') || ' ' || COALESCE(summary, '')) ~* $2
             OR NOT ((COALESCE(headline, '') || ' ' || COALESCE(summary, '')) ~* $3)
           )
         GROUP BY symbol
       )
       SELECT
         p.symbol,
         (p.filings_synced_at IS NULL OR (e.max_ev_date IS NOT NULL AND e.max_ev_date > to_char(p.filings_synced_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'))) AS is_filing_stale,
         (p.profile_version < 2) AS is_legacy_ver
       FROM company_theme_profiles p
       LEFT JOIN latest_ev e ON e.symbol = p.symbol
       WHERE p.profile_version < 2
          OR p.filings_synced_at IS NULL
          OR (e.max_ev_date IS NOT NULL AND e.max_ev_date > to_char(p.filings_synced_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'))
       ORDER BY is_filing_stale DESC, p.filings_synced_at ASC NULLS FIRST, p.symbol ASC`,
      todayIst,
      PROFILE_STALE_MATERIAL_REGEX,
      PROFILE_STALE_NOISE_REGEX
    ),
    prisma.$queryRawUnsafe<Array<{ embedding_model: string | null; cnt: number }>>(
      `SELECT COALESCE(embedding_model, 'none') AS embedding_model, COUNT(*)::int AS cnt
       FROM company_theme_profiles
       GROUP BY 1`
    ),
  ]);

  const embedModels: Record<string, number> = {};
  for (const r of modelRows) embedModels[r.embedding_model || 'none'] = Number(r.cnt || 0);
  const filingStaleCount = staleRows.filter(r => Boolean(r.is_filing_stale)).length;
  const legacyVersionCount = staleRows.filter(r => Boolean(r.is_legacy_ver)).length;

  return {
    totalCount: Number(totals?.[0]?.total || 0),
    vectorCount: Number(totals?.[0]?.with_vec || 0),
    staleCount: filingStaleCount,
    filingStaleCount,
    legacyVersionCount,
    staleSymbols: staleRows.map(r => r.symbol),
    embedModels,
  };
}

export async function getFreshProfileSymbolsFromDb(): Promise<Set<string>> {
  const stats = await getThemeProfileStats();
  const staleSet = new Set(stats.staleSymbols);
  const allRows = await prisma.$queryRawUnsafe<Array<{ symbol: string }>>(
    `SELECT symbol FROM company_theme_profiles`
  );
  const fresh = new Set<string>();
  for (const r of allRows) {
    if (!staleSet.has(r.symbol)) fresh.add(r.symbol);
  }
  return fresh;
}

let autoHydrateInFlight: Promise<number> | null = null;
let autoHydrateAttempted = false;

/**
 * Loads the union of profiles from data/theme_radar_enriched_profiles.json and
 * PostgreSQL PersistentJsonCache ('theme_radar_enriched_profiles').
 */
export async function loadUnionRawEnrichedProfiles(): Promise<Array<{ sym: string; entry: any }>> {
  const merged = new Map<string, any>();
  const pickNewer = (sym: string, entry: any) => {
    if (!sym || !entry || typeof entry !== 'object') return;
    const prev = merged.get(sym);
    if (!prev) {
      merged.set(sym, entry);
      return;
    }
    const prevTs = Number(prev?.ts || 0) || Date.parse(String(prev?.data?.enrichedAt || '')) || 0;
    const curTs = Number(entry?.ts || 0) || Date.parse(String(entry?.data?.enrichedAt || '')) || 0;
    if (curTs >= prevTs) merged.set(sym, entry);
  };

  try {
    const file = path.join(process.cwd(), 'data', 'theme_radar_enriched_profiles.json');
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const obj = raw?.profiles || raw || {};
      for (const [k, v] of Object.entries<any>(obj)) {
        const sym = normSym(v?.data?.symbol || k);
        pickNewer(sym, v);
      }
    }
  } catch { /* ignore file read error */ }

  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ payload: any }>>(
      `SELECT payload FROM "PersistentJsonCache" WHERE id = $1`,
      'theme_radar_enriched_profiles'
    );
    const obj = rows?.[0]?.payload?.profiles || rows?.[0]?.payload || {};
    for (const [k, v] of Object.entries<any>(obj)) {
      const sym = normSym(v?.data?.symbol || k);
      pickNewer(sym, v);
    }
  } catch { /* table may not exist yet */ }

  return Array.from(merged.entries()).map(([sym, entry]) => ({ sym, entry }));
}

async function autoHydrateThemeProfilesIfEmpty(): Promise<number> {
  if (autoHydrateAttempted) return 0;
  if (autoHydrateInFlight) return autoHydrateInFlight;
  autoHydrateInFlight = (async () => {
    try {
      await ensureThemeProfilesTable();
      const cntRows = await prisma.$queryRawUnsafe<Array<{ cnt: number }>>(
        `SELECT COUNT(*)::int AS cnt FROM company_theme_profiles`
      );
      if (Number(cntRows?.[0]?.cnt || 0) > 0) {
        autoHydrateAttempted = true;
        return 0;
      }
      const union = await loadUnionRawEnrichedProfiles();
      if (!union.length) {
        autoHydrateAttempted = true;
        return 0;
      }
      const v2CatMap = loadV2CatalystTextBySymbol();
      let written = 0;
      const BATCH = 40;
      for (let i = 0; i < union.length; i += BATCH) {
        const slice = union.slice(i, i + BATCH);
        for (const { sym, entry } of slice) {
          const d = entry?.data;
          if (!d || typeof d !== 'object') continue;
          await upsertCompanyThemeProfile(
            {
              symbol: sym,
              companyName: String(d.companyName || sym),
              valueChainRole: d.valueChainRole || null,
              products: d.products || null,
              rawMaterials: Array.isArray(d.materials) ? d.materials : [],
              endMarkets: Array.isArray(d.endMarkets) ? d.endMarkets : [],
              keyCustomers: Array.isArray(d.customers) ? d.customers : [],
              revenueMixNotes: Array.isArray(d.revenueMixHints)
                ? d.revenueMixHints.map((h: any) => [h?.segment, h?.sharePct != null ? `${h.sharePct}%` : '', h?.evidenceQuote].filter(Boolean).join(' ')).join('; ')
                : '',
              summary: d.summary || d.products || '',
              segments: d.segments || '',
              citations: Array.isArray(d.citations) ? d.citations : [],
              filingsSyncedAt: d.enrichedAt ? new Date(String(d.enrichedAt)) : new Date(Number(entry?.ts || Date.now())),
              profileVersion: 1,
            },
            { allowRemoteEmbedding: false, v2CatText: v2CatMap.get(sym) || '' }
          );
          written++;
        }
      }
      autoHydrateAttempted = true;
      invalidateThemeProfileVectorIndex();
      console.log(`[ThemeProfileSearch] Auto-hydrated ${written} profiles into empty company_theme_profiles table.`);
      return written;
    } catch (err: any) {
      console.info('[ThemeProfileSearch] Auto-hydrate skipped:', err?.message || err);
      return 0;
    } finally {
      autoHydrateInFlight = null;
    }
  })();
  return autoHydrateInFlight;
}

async function ensureVectorIndex(): Promise<{ primaryModel: string; entries: VectorEntry[]; bySymbol: Map<string, VectorEntry> }> {
  if (vectorIndex && vectorIndex.entries.length > 0 && Date.now() - vectorIndex.ts < VECTOR_INDEX_TTL_MS) {
    return vectorIndex;
  }
  await ensureThemeProfilesTable();
  // Non-blocking: only trigger empty-table hydration when zero rows exist (never block /search on upgrades)
  const quickCnt = await prisma.$queryRawUnsafe<Array<{ cnt: number }>>(
    `SELECT COUNT(*)::int AS cnt FROM company_theme_profiles`
  ).catch(() => [{ cnt: 1 }]);
  if (Number(quickCnt?.[0]?.cnt || 0) === 0) {
    void autoHydrateThemeProfilesIfEmpty();
  }
  const rows = await prisma.$queryRawUnsafe<Array<{
    symbol: string;
    company_name: string;
    value_chain_role: string;
    products: string[];
    raw_materials: string[];
    end_markets: string[];
    revenue_mix_notes: string | null;
    citations_json: any;
    embedding: Buffer | null;
    embedding_model: string | null;
  }>>(`
    SELECT symbol, company_name, value_chain_role, products, raw_materials, end_markets,
           revenue_mix_notes, citations_json, embedding, embedding_model
    FROM company_theme_profiles
  `);

  const entries: VectorEntry[] = [];
  const bySymbol = new Map<string, VectorEntry>();
  const modelCounts = new Map<string, number>();

  for (const r of rows) {
    const vec = deserializeFloat32Buffer(r.embedding);
    const model = r.embedding_model || LOCAL_FALLBACK_EMBED_MODEL;
    if (vec) modelCounts.set(model, (modelCounts.get(model) || 0) + 1);
    const entry: VectorEntry = {
      symbol: r.symbol,
      companyName: r.company_name,
      valueChainRole: r.value_chain_role || 'other',
      products: Array.isArray(r.products) ? r.products : [],
      rawMaterials: Array.isArray(r.raw_materials) ? r.raw_materials : [],
      endMarkets: Array.isArray(r.end_markets) ? r.end_markets : [],
      revenueMixNotes: r.revenue_mix_notes || '',
      citations: Array.isArray(r.citations_json) ? r.citations_json : [],
      vec: vec || new Float32Array(0),
      model,
    };
    entries.push(entry);
    bySymbol.set(r.symbol, entry);
  }

  let primaryModel = LOCAL_FALLBACK_EMBED_MODEL;
  let bestCnt = -1;
  for (const [m, c] of modelCounts.entries()) {
    if (c > bestCnt) { bestCnt = c; primaryModel = m; }
  }

  vectorIndex = { ts: Date.now(), primaryModel, entries, bySymbol };
  return vectorIndex;
}

function buildOrTsQuery(rawQuery: string): string {
  const tokens = String(rawQuery || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s,;/|]+/)
    .map(t => t.replace(/[^a-z0-9]/g, ''))
    .filter(t => t.length >= 2);
  const uniq = Array.from(new Set(tokens)).slice(0, 14);
  if (!uniq.length) return '';
  return uniq.map(t => `${t}:*`).join(' | ');
}

/**
 * Hybrid Reciprocal Rank Fusion (RRF) search combining:
 *   - 0.55 vector cosine similarity (Float32 scan across company_theme_profiles)
 *   - 0.45 PostgreSQL weighted tsvector ts_rank_cd (GIN index idx_ctp_fts)
 */
export async function hybridSearchThemeProfiles(
  query: string,
  opts?: { limit?: number; extraTerms?: string[]; excludeTerms?: string[] }
): Promise<HybridSearchResponse> {
  const t0 = Date.now();
  const limit = Math.max(10, Math.min(200, opts?.limit ?? 80));
  const combinedQuery = [query, ...(opts?.extraTerms || [])]
    .map(s => String(s || '').trim())
    .filter(Boolean)
    .join(' ');

  if (!combinedQuery) {
    return {
      query: '',
      embedModel: LOCAL_FALLBACK_EMBED_MODEL,
      hybridMode: 'lexical_only',
      totalProfiles: 0,
      durationMs: 0,
      hits: [],
    };
  }

  const idx = await ensureVectorIndex();
  const excludeLower = (opts?.excludeTerms || []).map(x => x.trim().toLowerCase()).filter(Boolean);

  // 1. PostgreSQL weighted tsvector lexical search (GIN idx_ctp_fts)
  const orTs = buildOrTsQuery(combinedQuery);
  const lexScoreMap = new Map<string, number>();
  let lexRanked: string[] = [];
  if (orTs) {
    try {
      const lexRows = await prisma.$queryRawUnsafe<Array<{ symbol: string; lex_score: number }>>(
        `SELECT symbol, ts_rank_cd(fts, to_tsquery('english', $1))::float8 AS lex_score
         FROM company_theme_profiles
         WHERE fts @@ to_tsquery('english', $1)
         ORDER BY lex_score DESC
         LIMIT 200`,
        orTs
      );
      lexRanked = lexRows.map(r => r.symbol);
      for (const r of lexRows) lexScoreMap.set(r.symbol, Number(r.lex_score) || 0);
    } catch (err: any) {
      console.info('[ThemeProfileSearch] tsvector fallback notice:', err?.message || err);
    }
  }

  // 2. Vector cosine similarity: pgvector HNSW when available + dense query vec, else in-memory Float32 scan
  const { vec: qVec, model: qModel } = await embedQuery(combinedQuery, {
    preferModel: idx.primaryModel,
  });
  const vecScoreMap = new Map<string, number>();
  let vecRanked: string[] = [];
  const qVecLit = pgVectorAvailable ? toPgVectorLiteral(qVec) : null;
  if (pgVectorAvailable && qVecLit) {
    try {
      const pgVecRows = await prisma.$queryRawUnsafe<Array<{ symbol: string; sim: number }>>(
        `SELECT symbol, (1 - (embedding_vec <=> $1::vector))::float8 AS sim
         FROM company_theme_profiles
         WHERE embedding_vec IS NOT NULL
         ORDER BY embedding_vec <=> $1::vector ASC
         LIMIT 200`,
        qVecLit
      );
      for (const r of pgVecRows) {
        const s = Number(r.sim) || 0;
        if (s > 0.08) {
          vecRanked.push(r.symbol);
          vecScoreMap.set(r.symbol, s);
        }
      }
    } catch {
      vecRanked = [];
    }
  }
  if (!vecRanked.length) {
    const vecCandidates: Array<{ symbol: string; score: number }> = [];
    for (const e of idx.entries) {
      if (!e.vec.length || e.vec.length !== qVec.length) continue;
      const sim = cosineSimilarity(qVec, e.vec);
      if (sim > 0.08) {
        vecCandidates.push({ symbol: e.symbol, score: sim });
        vecScoreMap.set(e.symbol, sim);
      }
    }
    vecCandidates.sort((a, b) => b.score - a.score);
    vecRanked = vecCandidates.slice(0, 200).map(x => x.symbol);
  }

  // 3. Fuse via Reciprocal Rank Fusion (0.55 vector + 0.45 lexical, k = 60)
  const fused = computeHybridRrfScores(vecRanked, lexRanked, {
    k: 60,
    vecWeight: 0.55,
    lexWeight: 0.45,
  });

  const hits: HybridSearchHit[] = [];
  for (const f of fused) {
    const entry = idx.bySymbol.get(f.id);
    if (!entry) continue;
    if (excludeLower.length > 0) {
      const hay = `${entry.companyName} ${entry.products.join(' ')} ${entry.endMarkets.join(' ')} ${entry.rawMaterials.join(' ')}`.toLowerCase();
      if (excludeLower.some(ex => hay.includes(ex))) continue;
    }
    hits.push({
      symbol: entry.symbol,
      companyName: entry.companyName,
      rrfScore: Math.round(f.score * 10000) / 10000,
      vecScore: Math.round((vecScoreMap.get(entry.symbol) || 0) * 1000) / 1000,
      lexScore: Math.round((lexScoreMap.get(entry.symbol) || 0) * 1000) / 1000,
      vecRank: f.vecRank,
      lexRank: f.lexRank,
      valueChainRole: entry.valueChainRole,
      products: entry.products,
      rawMaterials: entry.rawMaterials,
      endMarkets: entry.endMarkets,
      revenueMixNotes: entry.revenueMixNotes,
      citations: entry.citations,
    });
    if (hits.length >= limit) break;
  }

  const hybridMode: HybridSearchResponse['hybridMode'] =
    vecRanked.length === 0
      ? 'lexical_only'
      : qModel === LOCAL_FALLBACK_EMBED_MODEL
      ? 'local_hybrid_rrf'
      : 'dense_hybrid_rrf';

  return {
    query: combinedQuery,
    embedModel: qModel,
    hybridMode,
    totalProfiles: idx.entries.length,
    durationMs: Date.now() - t0,
    hits,
  };
}
