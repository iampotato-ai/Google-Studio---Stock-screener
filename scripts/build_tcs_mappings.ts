/**
 * CLI Runner: Build India-TCS Mappings across all `company_theme_profiles` + `CorporateEvent`
 * + deterministic `industry_fallback` for remaining liquid NSE DailyBar symbols.
 *
 * Resumable by default (skips already-classified non-fallback symbols unless `--force` is passed).
 * Never overwrites `manual_override = true` rows.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/build_tcs_mappings.ts
 *   npx tsx --env-file=.env scripts/build_tcs_mappings.ts --force
 *   npx tsx --env-file=.env scripts/build_tcs_mappings.ts --local-embed
 *   npx tsx --env-file=.env scripts/build_tcs_mappings.ts --limit=60
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../src/db/prisma.js';
import {
  seedTcsThemes,
  filterHighSignalFilings,
  retrieveTopCandidateThemes,
  classifyStockBatchWithLlm,
  persistClassifiedBatch,
  applyIndustryFallbacks,
  loadMappingsForSymbol,
  type RawFilingRow,
  type TcsStockDossier,
} from '../src/services/tcsClassificationService.js';
import {
  embedPassages,
  computeLocalSemanticVector,
  LOCAL_FALLBACK_EMBED_MODEL,
} from '../src/services/embeddingClient.js';
import { INDIA_TCS_TAXONOMY } from '../src/services/tcsTaxonomy.js';

const args = process.argv.slice(2);
const FORCE = args.includes('--force');
const LOCAL_EMBED = args.includes('--local-embed');
const LIMIT_ARG = args.find(a => a.startsWith('--limit='));
const LIMIT = LIMIT_ARG ? Math.max(1, parseInt(LIMIT_ARG.split('=')[1], 10) || 0) : 0;
const BATCH_SIZE = 16;

async function main() {
  const t0 = Date.now();
  console.log(`[TCS Build] Starting (taxonomy=${INDIA_TCS_TAXONOMY.length} themes, force=${FORCE}, localEmbed=${LOCAL_EMBED}, limit=${LIMIT || 'ALL'})`);

  // 1. Seed 100 canonical themes & align embedding space
  const { count, embeddingModel, vecsBySlug } = await seedTcsThemes({
    allowRemoteEmbed: !LOCAL_EMBED,
    forceEmbed: LOCAL_EMBED,
  });
  console.log(`[TCS Build] Seeded ${count} themes (embeddingModel=${embeddingModel})`);
  const useDense = embeddingModel !== LOCAL_FALLBACK_EMBED_MODEL && !LOCAL_EMBED;

  // Load TradingView/NSE taxonomy cache for accurate industry/sector context & fallback mappings
  let taxBySym: Record<string, { r?: string; s?: string; i?: string }> = {};
  try {
    const taxPath = path.join(process.cwd(), 'cache', 'stock_taxonomy.json');
    if (fs.existsSync(taxPath)) {
      const rawTax = JSON.parse(fs.readFileSync(taxPath, 'utf8'));
      taxBySym = rawTax?.snapshot?.bySymbol || {};
    }
  } catch { /* optional */ }
  const lookupTax = (sym: string) => taxBySym[sym] || taxBySym[sym.replace(/-/g, '_')] || taxBySym[sym.replace(/_/g, '-')] || null;

  // 2. Load all company_theme_profiles + existing mappings + 24M CorporateEvent filings
  const profiles = await prisma.$queryRawUnsafe<Array<{
    symbol: string;
    company_name: string;
    value_chain_role: string | null;
    products: string[];
    raw_materials: string[];
    end_markets: string[];
    key_customers: string[];
    revenue_mix_notes: string | null;
    search_document: string;
  }>>(`
    SELECT symbol, company_name, value_chain_role, products, raw_materials, end_markets, key_customers, revenue_mix_notes, search_document
    FROM company_theme_profiles
    ORDER BY symbol ASC
  `);

  const alreadyDoneRows = FORCE
    ? []
    : await prisma.$queryRawUnsafe<Array<{ symbol: string }>>(
        `SELECT DISTINCT symbol FROM stock_theme_mappings WHERE source IN ('profile','filing_pivot','hybrid','manual')`
      );
  const doneSet = new Set(alreadyDoneRows.map(r => r.symbol.toUpperCase()));
  const manualSet = new Set(
    (await prisma.$queryRawUnsafe<Array<{ symbol: string }>>(
      `SELECT DISTINCT symbol FROM stock_theme_mappings WHERE manual_override = true`
    )).map(r => r.symbol.toUpperCase())
  );

  // Pull up to 24M CorporateEvent rows safely (string ISO guard drops future-dated `2026-12-31` rows!)
  const todayIso = new Date().toISOString().slice(0, 10);
  const cutIso = new Date(Date.now() - 735 * 86_400_000).toISOString().slice(0, 10);
  const allFilings = await prisma.$queryRawUnsafe<RawFilingRow[]>(`
    SELECT symbol, "eventDate", "eventType", "nlpCategory", headline, summary, "rawUrl"
    FROM "CorporateEvent"
    WHERE "eventDate" >= $1 AND "eventDate" <= $2
    ORDER BY symbol ASC, "eventDate" DESC
  `, cutIso, todayIso);

  const filingsBySym = new Map<string, RawFilingRow[]>();
  for (const f of allFilings) {
    const sym = String(f.symbol || '').trim().toUpperCase();
    if (!sym) continue;
    let list = filingsBySym.get(sym);
    if (!list) { list = []; filingsBySym.set(sym, list); }
    list.push(f);
  }
  console.log(`[TCS Build] Loaded ${profiles.length} profiles, ${allFilings.length} filings (${filingsBySym.size} symbols), ${doneSet.size} already mapped, ${manualSet.size} manual overrides`);

  let todo = profiles.filter(p => {
    const sym = p.symbol.toUpperCase();
    if (manualSet.has(sym)) return false;
    if (!FORCE && doneSet.has(sym)) return false;
    return true;
  });
  if (LIMIT > 0) todo = todo.slice(0, LIMIT);
  console.log(`[TCS Build] Classifying ${todo.length} stocks in batches of ${BATCH_SIZE}...`);

  // Build compact dossiers & embed in aligned space
  let totalSavedRows = 0;
  let totalProcessed = 0;

  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const chunk = todo.slice(i, i + BATCH_SIZE);
    const batchIdx = Math.floor(i / BATCH_SIZE) + 1;
    const totalBatches = Math.ceil(todo.length / BATCH_SIZE);

    const texts = chunk.map(p => {
      const filt = filterHighSignalFilings(filingsBySym.get(p.symbol.toUpperCase()) || [], { todayIso, monthsBack: 24, maxCount: 12 });
      const fTxt = filt.slice(0, 6).map(f => f.text).join(' | ');
      return `${p.company_name} | Products: ${(p.products || []).join(', ')} | Markets: ${(p.end_markets || []).join(', ')} | ${p.revenue_mix_notes || ''} | Filings: ${fTxt}`.slice(0, 1800);
    });

    // Embed batch using the exact SAME model space as the 100 themes
    let stockVecs: Float32Array[];
    if (useDense) {
      const eRes = await embedPassages(texts, { allowRemote: true, preferGemini: true, pacingMs: 105 });
      stockVecs = eRes.model === embeddingModel
        ? eRes.vecs
        : texts.map(t => computeLocalSemanticVector(t));
    } else {
      stockVecs = texts.map(t => computeLocalSemanticVector(t));
    }

    const dossiers: TcsStockDossier[] = chunk.map((p, idx) => {
      const sym = p.symbol.toUpperCase();
      const filings = filterHighSignalFilings(filingsBySym.get(sym) || [], { todayIso, monthsBack: 24, maxCount: 12 });
      const profileText = [
        p.value_chain_role ? `Role: ${p.value_chain_role}` : '',
        p.products?.length ? `Products: ${p.products.join(', ')}` : '',
        p.raw_materials?.length ? `RawMat: ${p.raw_materials.join(', ')}` : '',
        p.end_markets?.length ? `EndMarkets: ${p.end_markets.join(', ')}` : '',
        p.key_customers?.length ? `Customers: ${p.key_customers.slice(0, 6).join(', ')}` : '',
        p.revenue_mix_notes || '',
      ].filter(Boolean).join(' | ');
      const candTextLower = `${p.company_name} ${profileText} ${filings.slice(0, 8).map(f => f.text).join(' ')}`.toLowerCase();
      const vecForLookup = (useDense && stockVecs[idx]?.length === 768)
        ? stockVecs[idx]
        : computeLocalSemanticVector(texts[idx]);
      const themeLookup = (useDense && stockVecs[idx]?.length === 768)
        ? vecsBySlug
        : new Map(INDIA_TCS_TAXONOMY.map(t => [t.slug, computeLocalSemanticVector(`${t.name} ${t.category} ${t.description} ${t.keywords.join(' ')}`)]));
      const cands = retrieveTopCandidateThemes(vecForLookup, candTextLower, themeLookup, 10).map(c => c.slug);

      const tx = lookupTax(sym);
      return {
        symbol: sym,
        companyName: p.company_name || sym,
        sector: tx?.r || tx?.s || null,
        industry: tx?.i || null,
        profileText: profileText || p.search_document.slice(0, 500),
        filings,
        candidateSlugs: cands,
      };
    });

    try {
      const classified = await classifyStockBatchWithLlm(dossiers, batchIdx);
      const saved = await persistClassifiedBatch(classified);
      totalSavedRows += saved;
      totalProcessed += chunk.length;
      console.log(`[TCS Build] Batch ${batchIdx}/${totalBatches}: classified ${chunk.length} stocks (${saved} rows saved, cumulative ${totalProcessed}/${todo.length})`);
    } catch (err: any) {
      console.error(`[TCS Build] Batch ${batchIdx}/${totalBatches} failed:`, err?.message || err);
    }
  }

  // 3. Zero-dropout deterministic fallback for remaining active DailyBar symbols (~570 stocks)
  const dbSyms = await prisma.$queryRawUnsafe<Array<{ symbol: string }>>(`
    SELECT DISTINCT symbol FROM "DailyBar"
    WHERE exchange = 'NSE' AND "tradeDate" >= $1 AND close > 0
  `, new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10));
  const fallbackInserted = await applyIndustryFallbacks(
    dbSyms.map(r => {
      const sym = String(r.symbol || '').trim().toUpperCase();
      const tx = lookupTax(sym);
      return { symbol: sym, industry: tx?.i || null, sector: tx?.r || tx?.s || null };
    })
  );
  console.log(`[TCS Build] Industry fallback pass: +${fallbackInserted} unprofiled NSE symbols covered`);

  // 4. Summary + sanity samples
  const [stats] = await prisma.$queryRawUnsafe<any[]>(`
    SELECT
      COUNT(DISTINCT symbol)::int AS unique_symbols,
      COUNT(*)::int AS total_mappings,
      COUNT(*) FILTER (WHERE is_primary = true)::int AS primary_rows,
      COUNT(*) FILTER (WHERE source = 'filing_pivot')::int AS filing_pivots,
      COUNT(*) FILTER (WHERE source = 'industry_fallback')::int AS industry_fallbacks
    FROM stock_theme_mappings
  `);
  console.log(`[TCS Build] Done in ${Math.round((Date.now() - t0) / 1000)}s |`, JSON.stringify(stats));

  console.log('\n=== SANITY SAMPLES ===');
  for (const sym of ['FLUOROCHEM', 'SANSERA', 'DIVISLAB', 'KDDL', 'GVT&D']) {
    const rows = await loadMappingsForSymbol(sym);
    console.log(`\n${sym}:`);
    for (const r of rows) {
      console.log(`  [${r.isPrimary ? 'PRIMARY' : `SEC#${r.rankOrder}`}] ${r.themeName} (${r.themeSlug}) | src=${r.source} conf=${r.confidence.toFixed(2)} | ${r.evidenceSummary || ''}`);
    }
  }
  process.exit(0);
}

main().catch(err => {
  console.error('[TCS Build] Fatal:', err);
  process.exit(1);
});
