/**
 * Idempotent Migration: data/theme_radar_enriched_profiles.json -> PostgreSQL company_theme_profiles
 *
 * - Never deletes or modifies data/theme_radar_enriched_profiles.json (kept intact as backup).
 * - Populates weighted tsvector (via products_text + markets_materials_text + search_document) + GIN index.
 * - Enriches search_document with any available v2 CTLS/GUID catalysts.
 * - Computes BYTEA Float32 embeddings via embeddingClient (NIM dense if healthy, else local-tfidf-trigram-v1).
 * - Safe to run repeatedly (skips already-migrated rows at matching version/timestamp/model).
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma, ensurePrismaConnected } from '../src/db/prisma.js';
import {
  ensureThemeProfilesTable,
  buildSearchDocument,
  loadV2CatalystTextBySymbol,
  loadUnionRawEnrichedProfiles,
  getThemeProfileStats,
  invalidateThemeProfileVectorIndex,
} from '../src/services/themeProfileSearchService.js';
import {
  LOCAL_FALLBACK_EMBED_MODEL,
  embedPassages,
  serializeFloat32Buffer,
} from '../src/services/embeddingClient.js';

const LEGACY_FILE = path.join(process.cwd(), 'data', 'theme_radar_enriched_profiles.json');

function normSym(raw: any): string {
  return String(raw || '')
    .toUpperCase()
    .trim()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/-EQ$/i, '');
}

async function main() {
  const t0 = Date.now();
  await ensurePrismaConnected();
  await ensureThemeProfilesTable();

  const unionEntries = await loadUnionRawEnrichedProfiles();
  if (!unionEntries.length) {
    throw new Error(`No profiles found in ${LEGACY_FILE} or PersistentJsonCache`);
  }
  console.log(`[MigrateThemeProfiles] Loaded ${unionEntries.length} union profiles (JSON + PersistentJsonCache).`);
  const entries = unionEntries.map(x => [x.sym, x.entry] as [string, any]);
  const v2CatMap = loadV2CatalystTextBySymbol();

  // Check existing rows so re-running the script is an idempotent no-op for unchanged profiles
  const existingRows = await prisma.$queryRawUnsafe<Array<{
    symbol: string;
    filings_synced_at: Date | null;
    embedding_model: string | null;
    profile_version: number;
  }>>(`SELECT symbol, filings_synced_at, embedding_model, profile_version FROM company_theme_profiles`);
  const existingMap = new Map(existingRows.map(r => [r.symbol, r]));

  let migrated = 0;
  let skipped = 0;

  // Probe dense embedding once on 1 sample (falls back fast to local-tfidf-trigram-v1 when degraded)
  const sampleProbe = await embedPassages(['HVDC transformer power grid'], { allowRemote: true });
  const activeModel = sampleProbe.isDense ? sampleProbe.model : LOCAL_FALLBACK_EMBED_MODEL;

  const toWrite: Array<{
    sym: string;
    companyName: string;
    built: ReturnType<typeof buildSearchDocument>;
    citationsJson: string;
    syncedIso: string;
  }> = [];

  for (const [k, entry] of entries) {
    const d = entry?.data;
    if (!d || typeof d !== 'object') continue;
    const sym = normSym(d.symbol || k);
    if (!sym) continue;

    const tsMs = Number(entry?.ts || 0);
    const enrichedMs = d.enrichedAt ? Date.parse(String(d.enrichedAt)) : NaN;
    const syncedMs = Number.isFinite(enrichedMs) ? enrichedMs : (tsMs > 0 ? tsMs : Date.now());
    const syncedIso = new Date(syncedMs).toISOString();

    const prev = existingMap.get(sym);
    if (
      prev &&
      prev.filings_synced_at &&
      prev.filings_synced_at.getTime() >= syncedMs - 1000 &&
      prev.embedding_model === activeModel &&
      prev.profile_version >= 1
    ) {
      skipped++;
      continue;
    }

    const revHints = Array.isArray(d.revenueMixHints)
      ? d.revenueMixHints
          .map((h: any) => {
            const seg = String(h?.segment || '').trim();
            const pct = h?.sharePct != null ? `${h.sharePct}%` : '';
            const quote = String(h?.evidenceQuote || '').trim();
            return [seg, pct, quote].filter(Boolean).join(' ');
          })
          .filter(Boolean)
          .join('; ')
      : '';

    const built = buildSearchDocument(
      {
        symbol: sym,
        companyName: String(d.companyName || sym),
        valueChainRole: d.valueChainRole || null,
        products: d.products || null,
        rawMaterials: Array.isArray(d.materials) ? d.materials : [],
        endMarkets: Array.isArray(d.endMarkets) ? d.endMarkets : [],
        keyCustomers: Array.isArray(d.customers) ? d.customers : [],
        revenueMixNotes: revHints,
        segments: d.segments || null,
        markets: d.markets || null,
        summary: d.summary || null,
      },
      v2CatMap.get(sym) || ''
    );

    toWrite.push({
      sym,
      companyName: String(d.companyName || sym).trim(),
      built,
      citationsJson: JSON.stringify(Array.isArray(d.citations) ? d.citations.slice(0, 12) : []),
      syncedIso,
    });
  }

  // Batch embed & upsert in chunks of 50
  const BATCH = 50;
  for (let i = 0; i < toWrite.length; i += BATCH) {
    const slice = toWrite.slice(i, i + BATCH);
    const { vecs, model } = await embedPassages(
      slice.map(x => x.built.searchDocument),
      { allowRemote: sampleProbe.isDense }
    );

    for (let j = 0; j < slice.length; j++) {
      const item = slice[j];
      const embBuf = vecs[j] ? serializeFloat32Buffer(vecs[j]) : null;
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
           $13, $14, 1, $15::timestamptz, NOW()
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
           filings_synced_at = EXCLUDED.filings_synced_at,
           updated_at = NOW()`,
        item.sym,
        item.companyName,
        item.built.role,
        item.built.products,
        item.built.rawMaterials,
        item.built.endMarkets,
        item.built.keyCustomers,
        item.built.productsText,
        item.built.marketsMaterialsText,
        item.built.revenueMixNotes || null,
        item.built.searchDocument,
        item.citationsJson,
        embBuf,
        model,
        item.syncedIso
      );
      migrated++;
    }
  }

  invalidateThemeProfileVectorIndex();
  const stats = await getThemeProfileStats();

  console.log(
    JSON.stringify(
      {
        durationMs: Date.now() - t0,
        legacyFileCount: entries.length,
        v2CatalystSymbolsEnriched: v2CatMap.size,
        activeEmbedModel: activeModel,
        migrated,
        skipped,
        dbStats: {
          totalCount: stats.totalCount,
          vectorCount: stats.vectorCount,
          staleCount: stats.staleCount,
          embedModels: stats.embedModels,
          sampleStaleSymbols: stats.staleSymbols.slice(0, 8),
        },
      },
      null,
      2
    )
  );
}

main()
  .catch(err => {
    console.error('[migrate_theme_profiles] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
