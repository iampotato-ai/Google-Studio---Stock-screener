import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { RRG_SECTOR_CONSTITUENTS, normalizeRrgSectorName } from '../utils/rrgEngine';

const TV_SCAN_URL = 'https://scanner.tradingview.com/india/scan';
const CACHE_DIR = path.resolve(process.cwd(), 'cache');
const TAXONOMY_CACHE_PATH = path.join(CACHE_DIR, 'stock_taxonomy.json');
const TAXONOMY_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export const CANONICAL_RRG_SECTORS: string[] = Object.keys(RRG_SECTOR_CONSTITUENTS);

export const INVIT_REIT_SYMBOLS = new Set([
  'NHIT',
  'CUBEINVIT',
  'VERTIS',
  'RIIT',
  'NDRINVIT',
  'ANZEN',
  'ANANTAM',
  'INDIGRID',
  'PGINVIT',
  'IRBINVIT'
]);

/**
 * Exclude REITs, InvITs, ETFs, and partly-paid suffixes (.RR, .E1, etc.)
 * while preserving genuine equity listings such as GROWW, SUMMITSEC, and BEACON.
 */
export function isNonEquityTrustOrReit(symbol: string, tvIndustry: string, name: string): boolean {
  const sym = String(symbol || '').trim().toUpperCase();
  if (sym.includes('.')) return true;
  if (INVIT_REIT_SYMBOLS.has(sym)) return true;
  const indLow = String(tvIndustry || '').toLowerCase();
  const nameLow = String(name || '').toLowerCase();
  return (
    /(real estate investment trust|infrastructure investment trust|\breit\b|\binvit\b|exchange traded fund|\betf\b)/.test(indLow) ||
    /(real estate investment trust|infrastructure investment trust|\breit\b|\binvit\b|exchange traded fund|\betf\b|\binfra trust\b|\bhighways trust\b|\btrust units\b|yield plus trust)/.test(nameLow)
  );
}

/**
 * Exact TradingView India (sector | industry) taxonomy mapping to the 11 canonical RRG sectors.
 * Matches https://in.tradingview.com/markets/stocks-india/sectorandindustry-sector/
 * and https://in.tradingview.com/markets/stocks-india/sectorandindustry-industry/
 */
export const TV_INDUSTRY_TO_RRG_SECTOR: Record<string, string> = {
  // Commercial Services
  'advertising/marketing services': 'Industrial',
  'commercial printing/forms': 'Industrial',
  'financial publishing/services': 'Financial Services',
  'miscellaneous commercial services': 'Industrial',
  'personnel services': 'Industrial',

  // Communications
  'major telecommunications': 'Infrastructure',
  'specialty telecommunications': 'Infrastructure',
  'wireless telecommunications': 'Infrastructure',

  // Consumer Durables
  'automotive aftermarket': 'Auto',
  'electronics/appliances': 'Consumer',
  'home furnishings': 'Consumer',
  'homebuilding': 'Infrastructure',
  'motor vehicles': 'Auto',
  'other consumer specialties': 'Consumer',
  'recreational products': 'Consumer',
  'tools & hardware': 'Consumer',

  // Consumer Non-Durables
  'apparel/footwear': 'Consumer',
  'beverages: alcoholic': 'Consumer',
  'beverages: non-alcoholic': 'Consumer',
  'consumer sundries': 'Consumer',
  'food: major diversified': 'Consumer',
  'food: meat/fish/dairy': 'Consumer',
  'food: specialty/candy': 'Consumer',
  'household/personal care': 'Consumer',
  'tobacco': 'Consumer',

  // Consumer Services
  'broadcasting': 'Consumer',
  'cable/satellite tv': 'Consumer',
  'hotels/resorts/cruise lines': 'Consumer',
  'movies/entertainment': 'Consumer',
  'other consumer services': 'Consumer',
  'publishing: books/magazines': 'Consumer',
  'publishing: newspapers': 'Consumer',
  'restaurants': 'Consumer',

  // Distribution Services
  'electronics distributors': 'Consumer',
  'food distributors': 'Consumer',
  'medical distributors': 'Healthcare',
  'wholesale distributors': 'Consumer',

  // Electronic Technology
  'aerospace & defense': 'Capital Goods',
  'computer communications': 'IT',
  'computer peripherals': 'IT',
  'electronic components': 'IT',
  'electronic equipment/instruments': 'Capital Goods',
  'electronic production equipment': 'Capital Goods',
  'semiconductors': 'IT', // solar module makers overridden below -> Energy
  'telecommunications equipment': 'IT',

  // Energy Minerals
  'coal': 'Energy',
  'integrated oil': 'Energy',
  'oil & gas production': 'Energy',
  'oil refining/marketing': 'Energy',

  // Finance
  'finance/rental/leasing': 'Financial Services',
  'financial conglomerates': 'Financial Services',
  'insurance brokers/services': 'Financial Services',
  'investment banks/brokers': 'Financial Services',
  'investment managers': 'Financial Services',
  'life/health insurance': 'Financial Services',
  'major banks': 'Financial Services',
  'multi-line insurance': 'Financial Services',
  'real estate development': 'Infrastructure',
  'regional banks': 'Financial Services',
  'specialty insurance': 'Financial Services',

  // Health Services
  'hospital/nursing management': 'Healthcare',
  'medical/nursing services': 'Healthcare',

  // Health Technology
  'biotechnology': 'Healthcare',
  'medical specialties': 'Healthcare',
  'pharmaceuticals: generic': 'Healthcare',
  'pharmaceuticals: major': 'Healthcare',
  'pharmaceuticals: other': 'Healthcare',

  // Industrial Services
  'contract drilling': 'Energy',
  'engineering & construction': 'Infrastructure',
  'environmental services': 'Infrastructure',
  'oil & gas pipelines': 'Energy',
  'oilfield services/equipment': 'Energy',

  // Miscellaneous (real listed equities after InvITs/REITs are filtered out)
  'investment trusts/mutual funds': 'Financial Services',

  // Non-Energy Minerals
  'aluminum': 'Metals',
  'construction materials': 'Infrastructure',
  'forest products': 'Infrastructure',
  'other metals/minerals': 'Metals',
  'precious metals': 'Metals',
  'steel': 'Metals',

  // Process Industries
  'agricultural commodities/milling': 'Consumer',
  'chemicals: agricultural': 'Chemicals',
  'chemicals: major diversified': 'Chemicals',
  'chemicals: specialty': 'Chemicals',
  'containers/packaging': 'Industrial',
  'industrial specialties': 'Chemicals',
  'pulp & paper': 'Industrial',
  'textiles': 'Consumer',

  // Producer Manufacturing
  'auto parts: oem': 'Auto',
  'building products': 'Infrastructure',
  'electrical products': 'Capital Goods',
  'industrial conglomerates': 'Industrial',
  'industrial machinery': 'Capital Goods',
  'metal fabrication': 'Industrial',
  'miscellaneous manufacturing': 'Industrial',
  'office equipment/supplies': 'Consumer',
  'trucks/construction/farm machinery': 'Capital Goods',

  // Retail Trade
  'apparel/footwear retail': 'Consumer',
  'catalog/specialty distribution': 'Consumer',
  'department stores': 'Consumer',
  'drugstore chains': 'Healthcare',
  'electronics/appliance stores': 'Consumer',
  'food retail': 'Consumer',
  'home improvement chains': 'Consumer',
  'internet retail': 'Consumer',
  'specialty stores': 'Consumer',

  // Technology Services
  'data processing services': 'IT',
  'information technology services': 'IT',
  'internet software/services': 'IT',
  'packaged software': 'IT',

  // Transportation
  'air freight/couriers': 'Infrastructure',
  'airlines': 'Infrastructure',
  'marine shipping': 'Infrastructure',
  'other transportation': 'Infrastructure',
  'railroads': 'Infrastructure',
  'trucking': 'Infrastructure',

  // Utilities
  'alternative power generation': 'Energy',
  'electric utilities': 'Energy',
  'gas distributors': 'Energy',
  'water utilities': 'Energy'
};

export interface SymbolOverrideRule {
  sector: string;
  reason: string;
}

// Verified overrides for prominent NSE stocks placed in mismatched global TV industries
export const SYMBOL_SECTOR_OVERRIDES: Record<string, SymbolOverrideRule> = {
  // Commercial vehicles / tractors / auto gears inside TV's "Trucks/Construction/Farm Machinery"
  ASHOKLEY: { sector: 'Auto', reason: 'Commercial vehicles maker listed under TV Machinery' },
  CRAFTSMAN: { sector: 'Auto', reason: 'Automotive powertrain & components' },
  VSTTILLERS: { sector: 'Auto', reason: 'Tractors & farm vehicles' },
  INDOFARM: { sector: 'Auto', reason: 'Tractors & farm vehicles' },
  BHARATGEAR: { sector: 'Auto', reason: 'Automotive gears & transmissions' },
  // Consumer internet platforms inside TV's "Air Freight/Couriers" & "Misc Commercial Services"
  ETERNAL: { sector: 'Consumer', reason: 'Consumer internet & food delivery platform' },
  SWIGGY: { sector: 'Consumer', reason: 'Consumer internet & food delivery platform' },
  PWL: { sector: 'Consumer', reason: 'Consumer education platform' },
  // IT / ER&D / BPM inside TV's "Misc Commercial Services"
  LTTS: { sector: 'IT', reason: 'Engineering R&D & technology services' },
  IKS: { sector: 'IT', reason: 'Healthcare technology & BPM platform' },
  FSL: { sector: 'IT', reason: 'Business process & digital IT services' },
  ECLERX: { sector: 'IT', reason: 'Analytics & digital operations IT services' },
  MAPMYINDIA: { sector: 'IT', reason: 'Geospatial software & mapping SaaS' },
  SAGILITY: { sector: 'IT', reason: 'Healthcare BPM & tech operations' },
  AXISCADES: { sector: 'IT', reason: 'Engineering & ER&D technology services' },
  // Pharma / Biotech CRO/CDMO inside TV's "Misc Commercial Services"
  SAILIFE: { sector: 'Healthcare', reason: 'Pharma CRDMO listed under TV Commercial Services' },
  SYNGENE: { sector: 'Healthcare', reason: 'Biopharma research & CDMO' },
  CONCORDBIO: { sector: 'Healthcare', reason: 'Biotechnology & fermentation APIs' },
  INDGN: { sector: 'Healthcare', reason: 'Healthcare commercialization & life sciences' },
  // Ratings, AMCs & Brokers inside TV's "Internet Software" / "Misc Commercial" / "Investment Trusts"
  GROWW: { sector: 'Financial Services', reason: 'Retail brokerage & AMC equity listing' },
  CRISIL: { sector: 'Financial Services', reason: 'Credit ratings & financial analytics' },
  ABSLAMC: { sector: 'Financial Services', reason: 'Asset management company' },
  AFIL: { sector: 'Financial Services', reason: 'NBFC / retail lending' },
  CHOICEIN: { sector: 'Financial Services', reason: 'Broking & financial services' },
  SUMMITSEC: { sector: 'Financial Services', reason: 'Financial holding & investment company' },
  BEACON: { sector: 'Financial Services', reason: 'Debenture trusteeship & financial services' },
  // Engineering / rail consultancy
  RITES: { sector: 'Infrastructure', reason: 'Transport & rail engineering consultancy' },
  // Paper mill listed by TV under Office Equipment/Supplies
  WSTCSTPAPR: { sector: 'Industrial', reason: 'Paper mill listed under TV Office Supplies' }
};

export interface TaxonomyMappingResult {
  rrgSector: string | null;
  tvSector: string;
  tvIndustry: string;
  isOverride: boolean;
  overrideReason: string | null;
}

export function resolveStockTaxonomy(
  tvSector: string,
  tvIndustry: string,
  symbol = '',
  companyName = ''
): TaxonomyMappingResult {
  const cleanTvSector = String(tvSector || '').trim();
  const cleanTvIndustry = String(tvIndustry || '').trim();
  const sym = String(symbol || '').trim().toUpperCase().replace(/^NSE:/, '').replace(/\.NS$/, '');
  const nameLow = String(companyName || '').trim().toLowerCase();

  if (sym && SYMBOL_SECTOR_OVERRIDES[sym]) {
    const rule = SYMBOL_SECTOR_OVERRIDES[sym];
    return {
      rrgSector: rule.sector,
      tvSector: cleanTvSector,
      tvIndustry: cleanTvIndustry,
      isOverride: true,
      overrideReason: rule.reason
    };
  }

  const sec = cleanTvSector.toLowerCase();
  const ind = cleanTvIndustry.toLowerCase();

  // TradingView classifies Indian solar PV manufacturers under "Electronic Technology | Semiconductors"
  if (ind === 'semiconductors') {
    if (/(solar|photovoltaic|energ|waaree|premierene|webel|insolation|sungarner|urja|green bharat)/.test(`${sym.toLowerCase()} ${nameLow}`)) {
      return {
        rrgSector: 'Energy',
        tvSector: cleanTvSector,
        tvIndustry: cleanTvIndustry,
        isOverride: true,
        overrideReason: 'Solar manufacturer reclassified from TV Semiconductors'
      };
    }
    if (/(karamtara|icelco|power electronics)/.test(`${sym.toLowerCase()} ${nameLow}`)) {
      return {
        rrgSector: 'Capital Goods',
        tvSector: cleanTvSector,
        tvIndustry: cleanTvIndustry,
        isOverride: true,
        overrideReason: 'Electrical & power equipment reclassified from TV Semiconductors'
      };
    }
    return {
      rrgSector: 'IT',
      tvSector: cleanTvSector,
      tvIndustry: cleanTvIndustry,
      isOverride: false,
      overrideReason: null
    };
  }

  // 1. Exact TradingView industry lookup (authoritative)
  if (ind && TV_INDUSTRY_TO_RRG_SECTOR[ind]) {
    return {
      rrgSector: TV_INDUSTRY_TO_RRG_SECTOR[ind],
      tvSector: cleanTvSector,
      tvIndustry: cleanTvIndustry,
      isOverride: false,
      overrideReason: null
    };
  }

  // 2. Exact TradingView top-level sector fallback for newly added industry strings
  const SECTOR_FALLBACK: Record<string, string> = {
    'finance': 'Financial Services',
    'financial services': 'Financial Services',
    'technology services': 'IT',
    'electronic technology': 'IT',
    'it': 'IT',
    'energy minerals': 'Energy',
    'utilities': 'Energy',
    'energy': 'Energy',
    'health technology': 'Healthcare',
    'health services': 'Healthcare',
    'healthcare': 'Healthcare',
    'non-energy minerals': 'Metals',
    'metals': 'Metals',
    'process industries': 'Chemicals',
    'chemicals': 'Chemicals',
    'producer manufacturing': 'Capital Goods',
    'capital goods': 'Capital Goods',
    'industrial services': 'Infrastructure',
    'transportation': 'Infrastructure',
    'communications': 'Infrastructure',
    'infrastructure': 'Infrastructure',
    'consumer durables': 'Consumer',
    'consumer non-durables': 'Consumer',
    'consumer services': 'Consumer',
    'retail trade': 'Consumer',
    'distribution services': 'Consumer',
    'consumer': 'Consumer',
    'commercial services': 'Industrial',
    'industrial': 'Industrial',
    'auto': 'Auto'
  };

  if (sec && SECTOR_FALLBACK[sec]) {
    return {
      rrgSector: SECTOR_FALLBACK[sec],
      tvSector: cleanTvSector,
      tvIndustry: cleanTvIndustry,
      isOverride: false,
      overrideReason: null
    };
  }

  const norm = normalizeRrgSectorName(cleanTvSector);
  return {
    rrgSector: CANONICAL_RRG_SECTORS.includes(norm) ? norm : null,
    tvSector: cleanTvSector,
    tvIndustry: cleanTvIndustry,
    isOverride: false,
    overrideReason: null
  };
}

export function mapToCanonicalRrgSector(
  tvSector: string,
  tvIndustry: string,
  symbol = '',
  companyName = ''
): string | null {
  return resolveStockTaxonomy(tvSector, tvIndustry, symbol, companyName).rrgSector;
}

/**
 * Compact wire format for GET /api/taxonomy:
 *   r = canonical RRG sector
 *   s = TradingView sector
 *   i = TradingView industry
 *   o = 1 if reclassified via India-specific override (omitted otherwise)
 *   n = short override reason (omitted when o is not set)
 */
export interface CompactTaxonomyEntry {
  r: string;
  s: string;
  i: string;
  o?: 1;
  n?: string;
}

export interface TaxonomyIndustryBucket {
  name: string;
  tvSector: string;
  count: number;
}

export interface TaxonomySectorGroup {
  name: string;
  count: number;
  industries: TaxonomyIndustryBucket[];
}

export interface TaxonomySnapshot {
  version: string;
  generatedAt: string;
  source: 'tradingview-live' | 'cache';
  stale: boolean;
  totalSymbols: number;
  totalIndustries: number;
  sectors: TaxonomySectorGroup[];
  bySymbol: Record<string, CompactTaxonomyEntry>;
}

interface InternalTaxonomyCache {
  fetchedAt: number;
  etag: string;
  snapshot: TaxonomySnapshot;
}

let memoryCache: InternalTaxonomyCache | null = null;
let inFlight: Promise<InternalTaxonomyCache> | null = null;

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function computeEtag(payload: TaxonomySnapshot): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${payload.generatedAt}:${payload.totalSymbols}:${payload.totalIndustries}`)
    .digest('hex')
    .slice(0, 16);
  return `"tax-${hash}"`;
}

function readDiskCache(): InternalTaxonomyCache | null {
  try {
    if (!fs.existsSync(TAXONOMY_CACHE_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(TAXONOMY_CACHE_PATH, 'utf8'));
    if (!raw?.snapshot?.bySymbol || !raw?.fetchedAt) return null;
    return raw as InternalTaxonomyCache;
  } catch {
    return null;
  }
}

function writeDiskCache(data: InternalTaxonomyCache): void {
  try {
    ensureCacheDir();
    const tmp = `${TAXONOMY_CACHE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, TAXONOMY_CACHE_PATH);
  } catch (err: any) {
    console.warn('[Taxonomy] Could not persist cache:', err?.message || err);
  }
}

export function buildTaxonomySnapshotFromRows(
  rows: Array<{
    symbol: string;
    tvSector: string;
    tvIndustry: string;
    rrgSector: string;
    isOverride: boolean;
    overrideReason: string | null;
  }>,
  source: 'tradingview-live' | 'cache' = 'tradingview-live'
): InternalTaxonomyCache {
  const bySymbol: Record<string, CompactTaxonomyEntry> = {};
  const sectorMap = new Map<string, Map<string, { tvSector: string; count: number }>>();
  const uniqueIndustries = new Set<string>();

  for (const sec of CANONICAL_RRG_SECTORS) {
    sectorMap.set(sec, new Map());
  }

  for (const row of rows) {
    const entry: CompactTaxonomyEntry = {
      r: row.rrgSector,
      s: row.tvSector || row.rrgSector,
      i: row.tvIndustry || row.tvSector || row.rrgSector
    };
    if (row.isOverride) {
      entry.o = 1;
      if (row.overrideReason) entry.n = row.overrideReason;
    }
    bySymbol[row.symbol] = entry;

    if (entry.i) uniqueIndustries.add(entry.i);
    if (!sectorMap.has(row.rrgSector)) sectorMap.set(row.rrgSector, new Map());
    const indMap = sectorMap.get(row.rrgSector)!;
    const prev = indMap.get(entry.i);
    if (prev) {
      prev.count++;
    } else {
      indMap.set(entry.i, { tvSector: entry.s, count: 1 });
    }
  }

  const sectors: TaxonomySectorGroup[] = CANONICAL_RRG_SECTORS.map((name) => {
    const indMap = sectorMap.get(name) || new Map();
    const industries: TaxonomyIndustryBucket[] = Array.from(indMap.entries())
      .map(([indName, meta]) => ({
        name: indName,
        tvSector: meta.tvSector,
        count: meta.count
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const count = industries.reduce((acc, item) => acc + item.count, 0);
    return { name, count, industries };
  }).filter((s) => s.count > 0);

  const snapshot: TaxonomySnapshot = {
    version: 'tv-india-v1',
    generatedAt: new Date().toISOString(),
    source,
    stale: false,
    totalSymbols: Object.keys(bySymbol).length,
    totalIndustries: uniqueIndustries.size,
    sectors,
    bySymbol
  };

  const cache: InternalTaxonomyCache = {
    fetchedAt: Date.now(),
    etag: computeEtag(snapshot),
    snapshot
  };
  return cache;
}

export function seedTaxonomyCacheFromRows(
  rows: Array<{
    symbol: string;
    tvSector: string;
    tvIndustry: string;
    rrgSector: string;
    isOverride: boolean;
    overrideReason: string | null;
  }>
): void {
  if (!rows || rows.length === 0) return;
  const built = buildTaxonomySnapshotFromRows(rows, 'tradingview-live');
  memoryCache = built;
  writeDiskCache(built);
}

const TAXONOMY_403_COOLDOWN_MS = 5 * 60 * 1000;
let taxonomyBlockedUntil = 0;

async function fetchLiveTaxonomy(): Promise<InternalTaxonomyCache> {
  const payload = {
    filter: [
      { left: 'type', operation: 'equal', right: 'stock' },
      { left: 'exchange', operation: 'equal', right: 'NSE' },
      { left: 'subtype', operation: 'in_range', right: ['common'] }
    ],
    options: { lang: 'en' },
    sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
    range: [0, 3200],
    columns: ['name', 'description', 'sector', 'industry', 'currency']
  };

  const res = await fetch(TV_SCAN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Origin': 'https://www.tradingview.com',
      'Referer': 'https://www.tradingview.com/',
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });

  if (!res.ok) {
    if (res.status === 403) {
      taxonomyBlockedUntil = Date.now() + TAXONOMY_403_COOLDOWN_MS;
    }
    throw new Error(`TradingView taxonomy scanner HTTP ${res.status}`);
  }
  taxonomyBlockedUntil = 0;

  const json: any = await res.json();
  const rawRows: any[] = Array.isArray(json?.data) ? json.data : [];
  const mappedRows: Array<{
    symbol: string;
    tvSector: string;
    tvIndustry: string;
    rrgSector: string;
    isOverride: boolean;
    overrideReason: string | null;
  }> = [];

  for (const item of rawRows) {
    const d = Array.isArray(item?.d) ? item.d : null;
    if (!d) continue;
    const symbol = String(d[0] || '').trim().toUpperCase();
    if (!symbol) continue;
    const currency = String(d[4] || 'INR').trim().toUpperCase();
    if (currency && currency !== 'INR') continue;
    const name = String(d[1] || symbol).trim();
    const tvSector = String(d[2] || '').trim();
    const tvIndustry = String(d[3] || '').trim();
    if (isNonEquityTrustOrReit(symbol, tvIndustry, name)) continue;
    const tax = resolveStockTaxonomy(tvSector, tvIndustry, symbol, name);
    if (!tax.rrgSector) continue;
    mappedRows.push({
      symbol,
      tvSector: tax.tvSector,
      tvIndustry: tax.tvIndustry,
      rrgSector: tax.rrgSector,
      isOverride: tax.isOverride,
      overrideReason: tax.overrideReason
    });
  }

  return buildTaxonomySnapshotFromRows(mappedRows, 'tradingview-live');
}

export async function getStockTaxonomySnapshot(force = false): Promise<{
  etag: string;
  snapshot: TaxonomySnapshot;
}> {
  if (!force && memoryCache && Date.now() - memoryCache.fetchedAt < TAXONOMY_TTL_MS) {
    return { etag: memoryCache.etag, snapshot: memoryCache.snapshot };
  }

  if (!force && !memoryCache) {
    const disk = readDiskCache();
    if (disk) {
      memoryCache = disk;
      if (Date.now() - disk.fetchedAt < TAXONOMY_TTL_MS) {
        return {
          etag: disk.etag,
          snapshot: { ...disk.snapshot, source: 'cache', stale: false }
        };
      }
    }
  }

  // If TradingView CloudFront recently returned 403, serve cached snapshot quietly until cooldown expires
  if (!force && Date.now() < taxonomyBlockedUntil) {
    if (memoryCache) {
      return {
        etag: memoryCache.etag,
        snapshot: { ...memoryCache.snapshot, source: 'cache', stale: true }
      };
    }
    const disk = readDiskCache();
    if (disk) {
      memoryCache = disk;
      return {
        etag: disk.etag,
        snapshot: { ...disk.snapshot, source: 'cache', stale: true }
      };
    }
  }

  if (inFlight) {
    const result = await inFlight;
    return { etag: result.etag, snapshot: result.snapshot };
  }

  inFlight = fetchLiveTaxonomy()
    .then((fresh) => {
      memoryCache = fresh;
      writeDiskCache(fresh);
      return fresh;
    })
    .catch((err) => {
      const msg = String(err?.message || err);
      const is403 = msg.includes('403');
      if (memoryCache) {
        if (!is403) {
          console.warn('[Taxonomy] Live fetch failed, serving cached snapshot:', msg);
        }
        return {
          ...memoryCache,
          snapshot: { ...memoryCache.snapshot, source: 'cache' as const, stale: true }
        };
      }
      const disk = readDiskCache();
      if (disk) {
        memoryCache = disk;
        return {
          ...disk,
          snapshot: { ...disk.snapshot, source: 'cache' as const, stale: true }
        };
      }
      throw err;
    })
    .finally(() => {
      inFlight = null;
    });

  const result = await inFlight;
  return { etag: result.etag, snapshot: result.snapshot };
}

export function getCachedTaxonomyForSymbol(symbol: string): CompactTaxonomyEntry | null {
  if (!symbol) return null;
  if (!memoryCache) {
    const disk = readDiskCache();
    if (disk) memoryCache = disk;
  }
  const clean = String(symbol).trim().toUpperCase().replace(/^NSE:/, '').replace(/\.NS$/, '');
  return memoryCache?.snapshot.bySymbol[clean] || null;
}
