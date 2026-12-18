import fs from 'fs';
import path from 'path';

export interface NseIndexConstituentsSnapshot {
  updatedAt: string;
  source: 'nse-archives' | 'cache' | 'fallback';
  nifty50: string[];
  nifty500: string[];
  industryBySymbol: Record<string, string>;
}

const CACHE_FILE = path.join(process.cwd(), 'data', 'nse_index_constituents.json');
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (index rebalances are semi-annual)

const NSE_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/csv,text/plain,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://www.niftyindices.com/',
};

const NIFTY50_URLS = [
  'https://nsearchives.nseindia.com/content/indices/ind_nifty50list.csv',
  'https://archives.nseindia.com/content/indices/ind_nifty50list.csv',
  'https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv',
];

const NIFTY500_URLS = [
  'https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv',
  'https://archives.nseindia.com/content/indices/ind_nifty500list.csv',
  'https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv',
];

let memorySnapshot: NseIndexConstituentsSnapshot | null = null;
let inflightRefresh: Promise<NseIndexConstituentsSnapshot> | null = null;

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseNseIndexCsv(csvText: string): { symbols: string[]; industries: Record<string, string> } {
  const lines = csvText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return { symbols: [], industries: {} };

  const header = parseCsvRow(lines[0]).map(h => h.toLowerCase().trim());
  const symIdx = header.findIndex(h => h === 'symbol' || h.includes('symbol'));
  const indIdx = header.findIndex(h => h === 'industry' || h.includes('industry'));
  if (symIdx < 0) return { symbols: [], industries: {} };

  const symbols: string[] = [];
  const seen = new Set<string>();
  const industries: Record<string, string> = {};

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]);
    const rawSym = String(cols[symIdx] || '').trim().toUpperCase().replace(/[^A-Z0-9&-]/g, '');
    if (!rawSym || rawSym.startsWith('DUMMY') || seen.has(rawSym)) continue;
    seen.add(rawSym);
    symbols.push(rawSym);
    if (indIdx >= 0 && cols[indIdx]) {
      industries[rawSym] = String(cols[indIdx]).trim();
    }
  }
  return { symbols, industries };
}

async function fetchCsvWithFallback(urls: string[], timeoutMs = 8000): Promise<string | null> {
  for (const url of urls) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { headers: NSE_HEADERS, signal: ctrl.signal });
      if (resp.ok) {
        const text = await resp.text();
        if (text && text.length > 200 && /symbol/i.test(text.slice(0, 300))) {
          return text;
        }
      }
    } catch {
      // try next mirror
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function loadDiskCache(): NseIndexConstituentsSnapshot | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (parsed && Array.isArray(parsed.nifty50) && Array.isArray(parsed.nifty500) && parsed.nifty500.length >= 200) {
      return {
        updatedAt: parsed.updatedAt || new Date(0).toISOString(),
        source: 'cache',
        nifty50: parsed.nifty50,
        nifty500: parsed.nifty500,
        industryBySymbol: parsed.industryBySymbol || {},
      };
    }
  } catch {
    // ignore corrupt disk cache
  }
  return null;
}

function saveDiskCache(snap: NseIndexConstituentsSnapshot): void {
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(snap, null, 2), 'utf8');
  } catch (err: any) {
    console.warn('[NSE-Indices] Failed to write disk cache:', err?.message || err);
  }
}

function isFresh(snap: NseIndexConstituentsSnapshot | null): boolean {
  if (!snap || snap.nifty50.length < 40 || snap.nifty500.length < 400) return false;
  const age = Date.now() - Date.parse(snap.updatedAt || '');
  return Number.isFinite(age) && age >= 0 && age < CACHE_TTL_MS;
}

export async function getNseIndexConstituents(forceRefresh = false): Promise<NseIndexConstituentsSnapshot> {
  if (!forceRefresh && isFresh(memorySnapshot)) {
    return memorySnapshot!;
  }

  if (!forceRefresh && !memorySnapshot) {
    const disk = loadDiskCache();
    if (disk) {
      memorySnapshot = disk;
      if (isFresh(disk)) return disk;
    }
  }

  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const [csv50, csv500] = await Promise.all([
        fetchCsvWithFallback(NIFTY50_URLS),
        fetchCsvWithFallback(NIFTY500_URLS),
      ]);

      const p50 = csv50 ? parseNseIndexCsv(csv50) : { symbols: [], industries: {} };
      const p500 = csv500 ? parseNseIndexCsv(csv500) : { symbols: [], industries: {} };

      if (p50.symbols.length >= 40 || p500.symbols.length >= 400) {
        const prev = memorySnapshot || loadDiskCache();
        const mergedIndustries: Record<string, string> = {
          ...(prev?.industryBySymbol || {}),
          ...p500.industries,
          ...p50.industries,
        };
        const snap: NseIndexConstituentsSnapshot = {
          updatedAt: new Date().toISOString(),
          source: 'nse-archives',
          nifty50: p50.symbols.length >= 40 ? p50.symbols : (prev?.nifty50 || []),
          nifty500: p500.symbols.length >= 400 ? p500.symbols : (prev?.nifty500 || []),
          industryBySymbol: mergedIndustries,
        };
        memorySnapshot = snap;
        saveDiskCache(snap);
        console.log(`[NSE-Indices] Synced official Nifty 50 (${snap.nifty50.length}) & Nifty 500 (${snap.nifty500.length}) constituents.`);
        return snap;
      }
    } catch (err: any) {
      console.warn('[NSE-Indices] Live fetch notice:', err?.message || err);
    } finally {
      inflightRefresh = null;
    }

    if (memorySnapshot) return memorySnapshot;
    const disk = loadDiskCache();
    if (disk) {
      memorySnapshot = disk;
      return disk;
    }

    return {
      updatedAt: new Date().toISOString(),
      source: 'fallback',
      nifty50: [],
      nifty500: [],
      industryBySymbol: {},
    };
  })();

  return inflightRefresh;
}

export function warmNseIndexConstituentsInBackground(): void {
  setTimeout(() => {
    getNseIndexConstituents(false).catch(() => {});
  }, 1500);
}
