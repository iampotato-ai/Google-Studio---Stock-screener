// Newsdesk Company News Ingestor — On-demand high-speed Indian market company intelligence
import { XMLParser } from 'fast-xml-parser';
import { archiveArticles, getArticlesByCompany, ArticleItem } from './db';
import { getInstrument } from './instruments';
import { getCompanyName } from './companyMap';
import { isGoogleNewsUrl, resolveGoogleNewsUrl } from './gnewsResolver';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '__cdata',
  trimValues: true,
  processEntities: false,
});

const companyFetchCache = new Map<string, { ts: number; ttl: number; items: ArticleItem[] }>();
const inFlightCompanyFetches = new Map<string, Promise<ArticleItem[]>>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const FALLBACK_TTL_MS = 2 * 60 * 1000; // 2 minutes for empty/fallback results
let gnewsCooldownUntil = 0;

// Regex patterns for generic SEO spam & foreign non-NSE listings to discard
const JUNK_TITLE_PATTERNS = [
  /\bStock Price, News, Quote & History\b/i,
  /\bStock Price Today\b/i,
  /\bShare Price Today\b/i,
  /\bShare Price Highlights\b/i,
  /\bStock Price History\b/i,
  /\bLive Chart and News\b/i,
  /\bHistorical Prices\b/i,
  /\bQuote & History\b/i,
  /\bPrice Target & Financials\b/i,
  /\bActuals & Estimates\b/i,
  /\bStock Quote & History\b/i,
  /\bStock Price and Discussion\b/i,
  /\bShare Price Target \d{4}: Rs/i,
  /^Compare\s+.+\s+with\s+/i,
  /\b(ASX|NYSE|NASDAQ|LSE|TSX|OTC|LON|EPA|ETR|HKG|SGX):[A-Z0-9.-]+/i,
  /^REG\s*-\s*/i,
  /\bRaymond\s+James\b/i,
  /\bEleco\s+PLC\b/i,
];

const SOURCE_COLORS: Record<string, string> = {
  'Moneycontrol': '#10B981',
  'Moneycontrol.com': '#10B981',
  'Livemint': '#EC4327',
  'Livemint Money': '#EC4327',
  'Livemint Markets': '#EC4327',
  'The Economic Times': '#1A73E8',
  'ET Markets': '#1A73E8',
  'NDTV Profit': '#E23838',
  'NDTV World': '#E23838',
  'Financial Express': '#0F766E',
  'Business Standard': '#8B5CF6',
  'Reuters': '#F97316',
  'Bloomberg': '#F59E0B',
  'CNBC-TV18': '#005994',
  'Zee Business': '#F43F5E',
  'scanx.trade': '#3B82F6',
  'Upstox': '#6366F1',
};

function extractText(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    if (val.__cdata) return String(val.__cdata);
    if (val['#text']) return String(val['#text']);
  }
  return String(val);
}

function cleanTitle(title: string): { title: string; publisher?: string } {
  let cleaned = extractText(title).trim();
  let publisher: string | undefined;
  
  // Google news titles often end with " - Publisher Name" (including symbols like ! or -)
  const m = cleaned.match(/\s+-\s+([A-Za-z0-9][A-Za-z0-9\s&'.,/!()-]{1,45})$/);
  if (m) {
    publisher = m[1].trim();
    cleaned = cleaned.slice(0, m.index).trim();
  }
  return { title: cleaned, publisher };
}

function cleanDescription(raw: any): string {
  let out = extractText(raw);
  // Unescape HTML entities first so tags like &lt;a&gt; are stripped cleanly
  out = out
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
  out = out.replace(/<[^>]*>?/g, ' ');
  out = out.replace(/\s+/g, ' ').trim();
  return out.slice(0, 320);
}

function getSourceColor(sourceName: string): string {
  for (const [key, color] of Object.entries(SOURCE_COLORS)) {
    if (sourceName.toLowerCase().includes(key.toLowerCase())) return color;
  }
  return '#3B82F6';
}

/**
 * Fetch and ingest company-specific news into Newsdesk SQLite database.
 * Resolves opaque Google News URLs to canonical publisher links.
 */
export async function fetchCompanyNewsdeskArticles(
  rawSymbol: string,
  preferredName?: string
): Promise<ArticleItem[]> {
  const symbol = (rawSymbol || '').replace('.NS', '').replace('.BO', '').trim().toUpperCase();
  if (!symbol) return [];

  // Check in-memory cache
  const cached = companyFetchCache.get(symbol);
  if (cached && Date.now() - cached.ts < cached.ttl) {
    return cached.items;
  }

  // If Google News RSS is in rate-limit cooldown, serve directly from SQLite archive
  if (Date.now() < gnewsCooldownUntil) {
    const archived = getArticlesByCompany(symbol, 20);
    companyFetchCache.set(symbol, { ts: Date.now(), ttl: FALLBACK_TTL_MS, items: archived });
    return archived;
  }

  // Deduplicate concurrent requests for the same symbol
  const existingFlight = inFlightCompanyFetches.get(symbol);
  if (existingFlight) {
    return existingFlight;
  }

  const task = (async (): Promise<ArticleItem[]> => {
    // Get instrument name
    const instrument = getInstrument(symbol);
    const fullName = preferredName || instrument?.name || getCompanyName(symbol);
    
    // Clean company name for query (e.g. "Rubicon Research Limited" -> "Rubicon Research")
    const cleanName = fullName
      .replace(/\s+(Limited|Ltd\.?|Corporation|Corp\.?|India)\b/gi, '')
      .trim();

    // Search query: anchor to Indian market / NSE / stock context so foreign stocks (e.g. ASX:GLH, Raymond James) don't pollute Watchlist
    const query = cleanName && cleanName.length >= 3 && cleanName.toUpperCase() !== symbol
      ? `"${cleanName}" (NSE OR BSE OR India OR shares OR stock)`
      : `"${symbol}" (shares OR NSE OR stock OR India)`;

    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;

    try {
      const res = await fetch(rssUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'application/rss+xml, application/xml, text/xml',
        },
        signal: AbortSignal.timeout(4500),
      });

      if (!res.ok) {
        if (res.status === 503 || res.status === 429) {
          gnewsCooldownUntil = Date.now() + 60_000;
        }
        const archived = getArticlesByCompany(symbol, 20);
        companyFetchCache.set(symbol, { ts: Date.now(), ttl: FALLBACK_TTL_MS, items: archived });
        return archived;
      }

      const xml = await res.text();
      const parsed = parser.parse(xml);
      const channel = parsed?.rss?.channel;
      let items = channel ? channel.item : [];
      if (!items) items = [];
      if (!Array.isArray(items)) items = [items];

      const rawCandidates: any[] = [];

      for (let i = 0; i < Math.min(items.length, 25); i++) {
        const item = items[i];
        const { title, publisher: extractedPub } = cleanTitle(item.title);
        
        // Reject junk SEO spam titles
        if (JUNK_TITLE_PATTERNS.some(p => p.test(title))) {
          continue;
        }

        // Check publisher
        const rawSource = item.source ? (typeof item.source === 'string' ? item.source : extractText(item.source)) : null;
        const publisher = rawSource || extractedPub || 'Financial News';

        // Reject foreign quote directories and generic spam aggregators
        if (/Yahoo!? Finance Canada|Yahoo!? Finance UK|StockTitan|Simply Wall Street|MarketBeat|Zacks|Univest|INDmoney/i.test(publisher)) {
          continue;
        }

        const rawLink = extractText(item.link);
        const pubDate = new Date(item.pubDate || item.published || Date.now());
        const description = cleanDescription(item.description);

        rawCandidates.push({
          idx: i,
          title,
          description,
          rawLink,
          pubDate,
          publisher
        });

        if (rawCandidates.length >= 10) break;
      }

      // Parallel URL resolution for Google News redirect links (fast timeout 1500ms)
      const freshArticles: ArticleItem[] = await Promise.all(
        rawCandidates.map(async (c) => {
          let finalLink = c.rawLink;
          if (isGoogleNewsUrl(c.rawLink)) {
            try {
              finalLink = await Promise.race([
                resolveGoogleNewsUrl(c.rawLink),
                new Promise<string>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500))
              ]);
            } catch {
              finalLink = c.rawLink;
            }
          }

          return {
            id: `gn-company-${symbol.toLowerCase()}-${c.idx}-${c.pubDate.getTime()}`,
            title: c.title,
            description: c.description,
            link: finalLink,
            pubDate: c.pubDate.toISOString(),
            image: null,
            category: 'Corporate',
            companies: [symbol],
            source: {
              id: `gn-${c.publisher.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
              name: c.publisher,
              color: getSourceColor(c.publisher),
            },
          };
        })
      );

      // Ingest into SQLite database
      if (freshArticles.length > 0) {
        archiveArticles(freshArticles);
      }

      // Cache in-memory
      const allMatching = getArticlesByCompany(symbol, 30);
      const result = allMatching.length > 0 ? allMatching : freshArticles;
      companyFetchCache.set(symbol, { ts: Date.now(), ttl: CACHE_TTL_MS, items: result });
      return result;
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (msg.includes('timeout') || msg.includes('aborted')) {
        gnewsCooldownUntil = Date.now() + 30_000;
      }
      const archived = getArticlesByCompany(symbol, 20);
      companyFetchCache.set(symbol, { ts: Date.now(), ttl: FALLBACK_TTL_MS, items: archived });
      return archived;
    } finally {
      inFlightCompanyFetches.delete(symbol);
    }
  })();

  inFlightCompanyFetches.set(symbol, task);
  return task;
}

