// RSS Feed Proxy — Fetches, parses, caches & archives financial news articles
import { XMLParser } from 'fast-xml-parser';
import { matchCompanies } from './companyMap';
import { archiveArticles, getRecentArticles, pruneArticles, getArticleCount, ArticleItem } from './db';

export interface FeedConfig {
  id: string;
  name: string;
  url: string;
  fallbackUrl?: string;
  category: string;
  ttl: number;
  color: string;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '__cdata',
  trimValues: true,
  processEntities: false,
});

// Feed configurations with tiered refresh
export const FEEDS: FeedConfig[] = [
  // ─── TIER 1 — 60s (Breaking / Hot) ───
  { id: 'livemint-markets', name: 'Livemint Markets', url: 'https://www.livemint.com/rss/markets', fallbackUrl: 'https://news.google.com/rss/search?q=site:livemint.com/market+when:2d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Markets', ttl: 60_000, color: '#EC4327' },
  { id: 'et-markets', name: 'ET Markets', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', fallbackUrl: 'https://news.google.com/rss/search?q=site:economictimes.indiatimes.com/markets+when:2d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Markets', ttl: 60_000, color: '#1A73E8' },
  { id: 'biztoc', name: 'BizToc', url: 'https://biztoc.com/feed', category: 'Global', ttl: 60_000, color: '#FF6B35' },

  // ─── TIER 2 — 120s (Active feeds) ───
  { id: 'livemint-companies', name: 'Livemint Companies', url: 'https://www.livemint.com/rss/companies', fallbackUrl: 'https://news.google.com/rss/search?q=site:livemint.com/companies+when:2d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Corporate', ttl: 120_000, color: '#EC4327' },
  { id: 'et-stocks', name: 'ET Stocks', url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms', fallbackUrl: 'https://news.google.com/rss/search?q=site:economictimes.indiatimes.com/markets/stocks+when:2d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Stocks', ttl: 120_000, color: '#1A73E8' },
  { id: 'cnbc-business', name: 'CNBC Business', url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10001147', category: 'Business', ttl: 120_000, color: '#005994' },

  // ─── TIER 3 — 300s (Standard) ───
  { id: 'livemint-news', name: 'Livemint News', url: 'https://www.livemint.com/rss/news', fallbackUrl: 'https://news.google.com/rss/search?q=site:livemint.com+when:1d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Headlines', ttl: 300_000, color: '#EC4327' },
  { id: 'livemint-money', name: 'Livemint Money', url: 'https://www.livemint.com/rss/money', fallbackUrl: 'https://news.google.com/rss/search?q=site:livemint.com/money+when:2d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Money', ttl: 300_000, color: '#EC4327' },
  { id: 'cnbc-world', name: 'CNBC World', url: 'https://www.cnbc.com/id/100727362/device/rss/rss.html', category: 'World', ttl: 300_000, color: '#005994' },
  { id: 'cnbc-economy', name: 'CNBC Economy', url: 'https://www.cnbc.com/id/20910258/device/rss/rss.html', category: 'Economy', ttl: 300_000, color: '#005994' },
  { id: 'etcfo-top', name: 'ET CFO', url: 'https://cfo.economictimes.indiatimes.com/rss/topstories', fallbackUrl: 'https://news.google.com/rss/search?q=site:cfo.economictimes.indiatimes.com+when:7d&hl=en-IN&gl=IN&ceid=IN:en', category: 'CFO', ttl: 300_000, color: '#0F766E' },
  { id: 'etcfo-economy', name: 'ET CFO Economy', url: 'https://cfo.economictimes.indiatimes.com/rss/economy', fallbackUrl: 'https://news.google.com/rss/search?q=site:cfo.economictimes.indiatimes.com+economy+when:7d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Economy', ttl: 300_000, color: '#0F766E' },
  { id: 'etcfo-corporate', name: 'ET CFO Corporate', url: 'https://cfo.economictimes.indiatimes.com/rss/corporate-finance', fallbackUrl: 'https://news.google.com/rss/search?q=site:cfo.economictimes.indiatimes.com+finance+when:7d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Corporate', ttl: 300_000, color: '#0F766E' },

  // ─── GEOPOLITICS / DEFENSE / AI ───
  { id: 'bbc-world', name: 'BBC World', url: 'http://feeds.bbci.co.uk/news/world/rss.xml', category: 'World', ttl: 120_000, color: '#BB1919' },
  { id: 'bbc-middleeast', name: 'BBC Middle East', url: 'http://feeds.bbci.co.uk/news/world/middle_east/rss.xml', category: 'MiddleEast', ttl: 120_000, color: '#BB1919' },
  { id: 'bbc-asia', name: 'BBC Asia', url: 'http://feeds.bbci.co.uk/news/world/asia/rss.xml', category: 'World', ttl: 300_000, color: '#BB1919' },
  { id: 'gn-iran-war', name: 'GN Iran Conflict', url: 'https://news.google.com/rss/search?q=Iran+war+conflict+missile+drone+strike&hl=en-US&gl=US&ceid=US:en', category: 'Geopolitics', ttl: 120_000, color: '#E53935' },
  { id: 'gn-middleeast', name: 'GN Middle East', url: 'https://news.google.com/rss/search?q=Middle+East+crisis+conflict+Israel+Lebanon+Syria&hl=en-US&gl=US&ceid=US:en', category: 'MiddleEast', ttl: 120_000, color: '#E53935' },
  { id: 'gn-defense', name: 'GN Defense', url: 'https://news.google.com/rss/search?q=defense+military+geopolitics+NATO+sanctions&hl=en-US&gl=US&ceid=US:en', category: 'Defense', ttl: 300_000, color: '#E53935' },
  { id: 'gn-geopolitics', name: 'GN Geopolitics', url: 'https://news.google.com/rss/search?q=geopolitics+diplomacy+sanctions+ceasefire+negotiations&hl=en-US&gl=US&ceid=US:en', category: 'Geopolitics', ttl: 300_000, color: '#E53935' },
  { id: 'gn-india-defense', name: 'GN India Defense', url: 'https://news.google.com/rss/search?q=India+defense+military+DRDO+HAL+border&hl=en-IN&gl=IN&ceid=IN:en', category: 'Defense', ttl: 300_000, color: '#E53935' },
  { id: 'gn-ai', name: 'GN Artificial Intelligence', url: 'https://news.google.com/rss/search?q=Artificial+Intelligence+OpenAI+ChatGPT+AI+Nvidia&hl=en-US&gl=US&ceid=US:en', category: 'AI', ttl: 300_000, color: '#10B981' },
  { id: 'defensenews-global', name: 'Defense News', url: 'https://www.defensenews.com/arc/outboundfeeds/rss/?outputType=xml', category: 'Defense', ttl: 300_000, color: '#1B3F5E' },
  { id: 'ndtv-world', name: 'NDTV World', url: 'https://feeds.feedburner.com/ndtvnews-world-news', category: 'World', ttl: 300_000, color: '#E23838' },
  { id: 'gn-aljazeera', name: 'Al Jazeera', url: 'https://news.google.com/rss/search?q=site:aljazeera.com+Middle+East+OR+Iran+OR+Israel&hl=en-US&gl=US&ceid=US:en', category: 'MiddleEast', ttl: 300_000, color: '#FA9000' },

  // ─── INDIAN SECTOR INTELLIGENCE (BANKING, AUTO, IT, ENERGY) ───
  { id: 'gn-india-banking', name: 'India Banking & RBI', url: 'https://news.google.com/rss/search?q=(RBI+OR+%22HDFC+Bank%22+OR+%22ICICI+Bank%22+OR+SBI+OR+%22Axis+Bank%22+OR+%22Kotak+Bank%22+OR+%22Nifty+Bank%22)+when:7d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Banking', ttl: 180_000, color: '#3B82F6' },
  { id: 'gn-india-auto', name: 'India Auto & EV', url: 'https://news.google.com/rss/search?q=(%22Maruti+Suzuki%22+OR+%22Tata+Motors%22+OR+%22Mahindra%22+OR+%22Bajaj+Auto%22+OR+%22Hero+MotoCorp%22+OR+%22Eicher+Motors%22+OR+%22TVS+Motor%22)+when:7d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Auto', ttl: 180_000, color: '#10B981' },
  { id: 'gn-india-it', name: 'India IT & Tech', url: 'https://news.google.com/rss/search?q=(TCS+OR+Infosys+OR+Wipro+OR+%22HCL+Tech%22+OR+%22Tech+Mahindra%22+OR+LTIMindtree+OR+%22Nifty+IT%22)+when:7d&hl=en-IN&gl=IN&ceid=IN:en', category: 'IT', ttl: 180_000, color: '#8B5CF6' },
  { id: 'gn-india-energy', name: 'India Energy & Power', url: 'https://news.google.com/rss/search?q=(ONGC+OR+NTPC+OR+%22Power+Grid%22+OR+%22Tata+Power%22+OR+%22Coal+India%22+OR+%22Adani+Green%22+OR+%22Adani+Power%22+OR+BPCL+OR+IREDA)+when:7d&hl=en-IN&gl=IN&ceid=IN:en', category: 'Energy', ttl: 180_000, color: '#F59E0B' },

  // ─── GLOBAL FINANCE INTELLIGENCE ───
  { id: 'gn-bloomberg', name: 'Bloomberg', url: 'https://news.google.com/rss/search?q=site:bloomberg.com+when:1d&hl=en-US&gl=US&ceid=US:en', category: 'Markets', ttl: 300_000, color: '#F59E0B' },
  { id: 'gn-reuters', name: 'Reuters', url: 'https://news.google.com/rss/search?q=site:reuters.com+when:1d&hl=en-US&gl=US&ceid=US:en', category: 'Global', ttl: 300_000, color: '#F97316' },
  { id: 'gn-wsj', name: 'Wall Street Journal', url: 'https://news.google.com/rss/search?q=site:wsj.com+when:1d&hl=en-US&gl=US&ceid=US:en', category: 'Business', ttl: 300_000, color: '#06B6D4' },
  { id: 'gn-ft', name: 'Financial Times', url: 'https://news.google.com/rss/search?q=site:ft.com+when:1d&hl=en-US&gl=US&ceid=US:en', category: 'Economy', ttl: 300_000, color: '#F472B6' },
  { id: 'zerohedge', name: 'ZeroHedge', url: 'https://feeds.feedburner.com/zerohedge/feed', category: 'Markets', ttl: 300_000, color: '#D97706' },
  { id: 'seeking-alpha', name: 'Seeking Alpha', url: 'https://seekingalpha.com/market_currents.xml', category: 'Stocks', ttl: 300_000, color: '#EA580C' },
];

export const CANONICAL_FEED_NAMES: Record<string, { name: string; color: string }> = Object.fromEntries(
  FEEDS.map(f => [f.id, { name: f.name, color: f.color }])
);

const feedCache: Record<string, { items: ArticleItem[]; ts: number }> = {};

function extractText(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val.__cdata) return val.__cdata;
  if (val['#text']) return val['#text'];
  return String(val);
}

function extractImage(item: any): string | null {
  const media = item['media:content'];
  if (media && media['@_url']) return media['@_url'];
  const enc = item.enclosure;
  if (enc && enc['@_url']) return enc['@_url'];
  return null;
}

function parseDate(dateStr: any): Date {
  try {
    const d = new Date(extractText(dateStr));
    if (isNaN(d.getTime()) || d.getTime() > Date.now() + 60000) {
      return new Date();
    }
    return d;
  } catch {
    return new Date();
  }
}

const GEO_KEYWORDS = {
  MiddleEast: /\b(iran|israel|lebanon|hezbollah|hamas|gaza|west\s?bank|syria|iraq|yemen|houthi|saudi|uae|dubai|bahrain|kuwait|qatar|tehran|jerusalem|tel\s?aviv|netanyahu|khamenei|irgc|idf|middle\s?east|arab)\b/i,
  Defense: /\b(military|defense|defence|missile|drone\s?strike|warplane|airstrike|air\s?strike|nato|pentagon|army|navy|air\s?force|weapons|ammunition|troops|soldiers|combat|warfare|munitions|artillery|nuclear|ballistic|cruise\s?missile|radar|submarine|fighter\s?jet|bomber|infantry|drdo|hal|isro|rafale)\b/i,
  Geopolitics: /\b(geopoliti|sanctions|ceasefire|diplomacy|negotiations|embargo|treaty|alliance|summit|bilateral|multilateral|un\s?security|g7|g20|brics|coup|regime|invasion|occupation|territorial|sovereignty|humanitarian|refugee|asylum|border\s?conflict)\b/i,
  War: /\b(war|conflict|bombing|shelling|casualties|killed|wounded|attack|explosion|blast|siege|offensive|counteroffensive|escalation|retaliation|strike)\b/i,
  AI: /\b(artificial intelligence|openai|chatgpt|llm|generative ai|nvidia|anthropic|sam altman|machine learning|deep learning|ai startup|ai agent|gemini|claude)\b/i,
};

const GENERIC_CATEGORIES = new Set(['Global', 'General', 'Headlines', 'Corporate', 'Stocks', 'Business', 'Money']);
export const TOPIC_KEYWORDS: Array<[string, RegExp]> = [
  ['Banking', /\b(bank|banks|banking|hdfc bank|icici bank|sbi|state bank|axis bank|kotak|indusind|pnb|bank of baroda|canara bank|federal bank|idfc first|bandhan bank|au small finance|bajaj finance|nbfc|lender|lending|npa|credit growth|deposits?|casa|bank nifty)\b/i],
  ['Auto', /\b(maruti|tata motors|mahindra|m&m|bajaj auto|hero motocorp|eicher|royal enfield|tvs motor|ashok leyland|motherson|automaker|automobile|auto sales|passenger vehicles?|two-wheeler|ev sales|electric vehicle|suv|sedan|hatchback|siam)\b/i],
  ['IT', /\b(tcs|tata consultancy|infosys|wipro|hcl tech|tech mahindra|ltimindtree|persistent systems|coforge|mphasis|tata elxsi|it services|software|semiconductor|chip|chips|cloud computing|saas|cybersecurity|artificial intelligence|openai|chatgpt|genai|llm|nvidia)\b/i],
  ['Energy', /\b(ongc|ntpc|power grid|tata power|coal india|bpcl|bharat petroleum|indian oil|ioc|adani power|adani green|nhpc|ireda|sjvn|renewable energy|solar power|wind energy|green hydrogen|thermal power|electricity|power generation|refinery|natural gas|lng|oil & gas)\b/i],
  ['Commodities', /\b(crude|brent|wti|oil prices?|opec|gold|silver|copper|aluminium|zinc|iron ore|steel|wheat|sugar|coffee|commodit|bullion|mcx)\b/i],
  ['Crypto', /\b(bitcoin|btc|ethereum|ether|crypto|cryptocurrency|stablecoin|binance|coinbase|solana|dogecoin|bitget|token)\b/i],
  ['IPO', /\b(ipo|listing|anchor investors?|grey market|gmp|public offer|drhp|sebi nod)\b/i],
  ['Economy', /\b(inflation|gdp|rbi|central bank|monetary policy|repo rate|interest rates?|rate (cut|hike)|fed|federal reserve|ecb|tariffs?|unemployment|jobs report|economy|economic|fiscal|budget|cpi|wpi|recession|bond yields?|treasury|forex|rupee|inr)\b/i],
  ['Markets', /\b(stocks?|shares|nifty|sensex|s&p|nasdaq|dow|wall street|dalal street|equities|equity|rally|sell-?off|market(s)?|index|futures|f&o|fii|dii|hang seng|nikkei|ftse)\b/i],
  ['Corporate', /\b(earnings|revenue|profit|ebitda|quarterly|q[1-4]|fy\d{2}|dividend|buyback|board meeting|ceo|cfo|merger|acquisition|acquires?|stake|capex|order book|layoffs?|startup|funding|valuation)\b/i],
];

const SECTOR_COMPANY_SETS: Record<string, Set<string>> = {
  Banking: new Set(['HDFCBANK', 'ICICIBANK', 'SBIN', 'KOTAKBANK', 'AXISBANK', 'BAJFINANCE', 'BAJFINSV', 'INDUSINDBK', 'SBILIFE', 'HDFCLIFE', 'PNB', 'BANKBARODA', 'CANBK', 'UNIONBANK', 'IDBI', 'FEDERALBNK', 'IDFCFIRSTB', 'BANDHANBNK', 'AUBANK', 'CREDITACC', 'BANKNIFTY']),
  Auto: new Set(['MARUTI', 'TATAMOTORS', 'M&M', 'EICHERMOT', 'HEROMOTOCO', 'BAJAJ-AUTO', 'TVSMOTOR', 'ASHOKLEY', 'MOTHERSON']),
  IT: new Set(['TCS', 'INFY', 'HCLTECH', 'WIPRO', 'TECHM', 'LTIM', 'PERSISTENT', 'COFORGE', 'MPHASIS', 'LTTS', 'TATAELXSI']),
  Energy: new Set(['RELIANCE', 'NTPC', 'POWERGRID', 'ONGC', 'ADANIPOWER', 'ADANIGREEN', 'COALINDIA', 'BPCL', 'IOC', 'TATAPOWER', 'NHPC', 'IREDA', 'SJVN']),
};

export function classifyGeneric(title: string, companies: string[] = []): string | null {
  for (const sym of companies) {
    const u = sym.toUpperCase();
    if (SECTOR_COMPANY_SETS.Banking.has(u)) return 'Banking';
    if (SECTOR_COMPANY_SETS.Auto.has(u)) return 'Auto';
    if (SECTOR_COMPANY_SETS.IT.has(u)) return 'IT';
    if (SECTOR_COMPANY_SETS.Energy.has(u)) return 'Energy';
  }
  for (const [cat, re] of TOPIC_KEYWORDS) if (re.test(title)) return cat;
  return null;
}

function extractCategory(title: any, link: any, feedCategory: string, companies: string[] = []): string {
  const titleText = unescapeHtml(extractText(title));
  const hashMatch = titleText.match(/#(\w+)\s*$/);
  if (hashMatch) return hashMatch[1].charAt(0).toUpperCase() + hashMatch[1].slice(1);

  if (['Banking', 'Auto', 'IT', 'Energy', 'Commodities'].includes(feedCategory)) {
    return feedCategory;
  }

  for (const sym of companies) {
    const u = sym.toUpperCase();
    if (SECTOR_COMPANY_SETS.Banking.has(u)) return 'Banking';
    if (SECTOR_COMPANY_SETS.Auto.has(u)) return 'Auto';
    if (SECTOR_COMPANY_SETS.IT.has(u)) return 'IT';
    if (SECTOR_COMPANY_SETS.Energy.has(u)) return 'Energy';
  }

  for (const [cat, re] of TOPIC_KEYWORDS.slice(0, 5)) {
    if (re.test(titleText)) return cat;
  }

  if (GEO_KEYWORDS.MiddleEast.test(titleText)) return 'MiddleEast';
  if (GEO_KEYWORDS.Defense.test(titleText)) return 'Defense';
  if (GEO_KEYWORDS.Geopolitics.test(titleText)) return 'Geopolitics';
  if (GEO_KEYWORDS.AI.test(titleText)) return 'IT';

  if (['World', 'Geopolitics', 'MiddleEast', 'Defense', 'Global'].includes(feedCategory) && GEO_KEYWORDS.War.test(titleText)) {
    return 'Geopolitics';
  }

  const url = extractText(link);
  if (url.includes('/market/commodit')) return 'Commodities';
  if (url.includes('/market/ipo')) return 'IPO';
  if (url.includes('/market/stock-market')) return 'Markets';
  if (url.includes('/companies')) return 'Corporate';
  if (url.includes('/economy')) return 'Economy';

  if (!feedCategory || GENERIC_CATEGORIES.has(feedCategory)) {
    return classifyGeneric(titleText, companies) || feedCategory || 'General';
  }
  return feedCategory;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', deg: '°',
};

export function unescapeHtml(text: any): string {
  if (!text) return '';
  let out = String(text);
  for (let pass = 0; pass < 2; pass++) {
    if (!out.includes('&')) break;
    out = out
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
      .replace(/&([a-z]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
  }
  return out;
}

export function isDuplicateDescription(title: string, desc: string, publisher?: string): boolean {
  if (!desc) return true;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const nt = norm(title);
  let nd = norm(desc);
  if (publisher) {
    const np = norm(publisher);
    if (np && nd.endsWith(np)) nd = nd.slice(0, -np.length);
  }
  if (!nd || nd.length < 15) return true;
  if (nd === nt || nt.startsWith(nd) || (nd.startsWith(nt) && nd.length - nt.length < 35)) {
    return true;
  }
  return false;
}

export function cleanDescription(raw: any, title = '', publisher = ''): string {
  let out = unescapeHtml(extractText(raw));
  out = out.replace(/<[^>]*>?/g, ' ');
  out = out.replace(/^\s*\/?[a-z0-9]{1,6}>\s*/i, '');
  out = unescapeHtml(out).replace(/\s+/g, ' ').trim();
  if (title && isDuplicateDescription(title, out, publisher)) {
    return '';
  }
  return out.slice(0, 300);
}

export function cleanTitle(title: any): string {
  let cleaned = unescapeHtml(extractText(title)).trim();
  cleaned = cleaned.replace(/#\w+\s*$/, '').trim();
  cleaned = cleaned.replace(/\s+[-|]\s+[A-Z0-9][A-Za-z0-9\s&'.,/()-]{1,45}$/, '').trim();
  return cleaned;
}

function extractLink(item: any): string {
  let link = item.link;
  if (Array.isArray(link)) {
    link = link.find((l: any) => l?.['@_rel'] === 'alternate' || !l?.['@_rel']) || link[0];
  }
  if (link && typeof link === 'object' && link['@_href']) return link['@_href'];
  return extractText(link);
}

function parseItems(xml: string, feedConfig: FeedConfig): ArticleItem[] {
  try {
    const parsed = parser.parse(xml);
    const channel = parsed?.rss?.channel;
    const atomFeed = parsed?.feed;
    if (!channel && !atomFeed) return [];
    let items = channel ? channel.item : atomFeed.entry;
    if (!items) return [];
    if (!Array.isArray(items)) items = [items];

    return items.map((item: any, idx: number) => {
      const gnSource = item.source;
      const gnSourceName = gnSource ? unescapeHtml(typeof gnSource === 'string' ? gnSource : extractText(gnSource)).trim() : null;
      const title = cleanTitle(item.title);
      const rawDesc = extractText(item.description ?? item.summary ?? item.content);
      const description = cleanDescription(rawDesc, title, gnSourceName || feedConfig.name);
      const link = unescapeHtml(extractLink(item));
      const pubDate = parseDate(item.pubDate ?? item.published ?? item.updated);
      const image = unescapeHtml(extractImage(item)) || null;
      const companies = matchCompanies(title + ' ' + description);
      const category = extractCategory(title, link, feedConfig.category, companies);

      return {
        id: `${feedConfig.id}-${idx}-${pubDate.getTime()}`,
        title,
        description,
        link,
        pubDate: pubDate.toISOString(),
        image,
        category,
        companies,
        source: {
          id: feedConfig.id,
          name: gnSourceName || feedConfig.name,
          color: feedConfig.color,
        },
      };
    });
  } catch (err: any) {
    console.error(`[Newsdesk Feed] Parse error for ${feedConfig.id}:`, err.message);
    return [];
  }
}

const FETCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.5',
};

async function fetchFeedUrl(url: string, feedConfig: FeedConfig): Promise<ArticleItem[]> {
  const res = await fetch(url, {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(10_000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  return parseItems(xml, feedConfig);
}

export async function fetchFeed(feedConfig: FeedConfig): Promise<ArticleItem[]> {
  const now = Date.now();
  const cached = feedCache[feedConfig.id];
  if (cached && now - cached.ts < feedConfig.ttl) {
    return cached.items;
  }
  try {
    let items: ArticleItem[];
    try {
      items = await fetchFeedUrl(feedConfig.url, feedConfig);
    } catch (primaryErr: any) {
      if (!feedConfig.fallbackUrl) throw primaryErr;
      items = await fetchFeedUrl(feedConfig.fallbackUrl, feedConfig);
    }
    feedCache[feedConfig.id] = { items, ts: now };
    return items;
  } catch (err: any) {
    return cached?.items || [];
  }
}

const RETENTION_DAYS = 30;

function refineArticle(a: ArticleItem): ArticleItem {
  const category = GENERIC_CATEGORIES.has(a.category) ? (classifyGeneric(a.title, a.companies) || a.category) : a.category;
  return { ...a, category, description: cleanDescription(a.description, a.title, a.source?.name) };
}

let isFetchAllRunning = false;

export async function fetchAllFeeds(): Promise<ArticleItem[]> {
  if (isFetchAllRunning) {
    return getRecentArticles(RETENTION_DAYS).map(refineArticle);
  }
  isFetchAllRunning = true;
  try {
    const results = await Promise.allSettled(FEEDS.map(f => fetchFeed(f)));
    const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const freshItems: ArticleItem[] = [];

    for (const result of results) {
      if (result.status === 'fulfilled') {
        freshItems.push(...result.value.filter(
          item => item.link && new Date(item.pubDate).getTime() >= cutoff
        ));
      }
    }

    const inserted = archiveArticles(freshItems);
    if (inserted > 0) {
      console.log(`[Newsdesk] Ingested +${inserted} new articles | Total: ${getArticleCount()}`);
    }

    pruneArticles(RETENTION_DAYS);
    return getRecentArticles(RETENTION_DAYS).map(refineArticle);
  } finally {
    isFetchAllRunning = false;
  }
}

export function getFeedConfigs() {
  return FEEDS.map(f => ({ id: f.id, name: f.name, category: f.category, color: f.color }));
}

