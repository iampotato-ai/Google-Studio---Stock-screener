// Newsdesk Catalyst & Market Intelligence Engine
// Deterministic NSE scope classification, catalyst taxonomy, directional sentiment,
// impact scoring, multi-source duplicate clustering, session market brief & buzz radar.

import { ArticleItem } from './db';
import { validateStoredCompanies } from './companyMap';

const INDEX_SYMBOLS = new Set(['NIFTY', 'SENSEX', 'BANKNIFTY']);

export type NewsScope = 'india' | 'global';
export type NewsLens = 'all' | 'watchlist' | 'ep' | 'bullsnort' | 'screener' | 'high_impact';
export type NewsSentiment = 'Bullish' | 'Bearish' | 'Neutral';
export type NewsImpactTier = 'High' | 'Medium' | 'Low';
export type NewsCatalystType =
  | 'Earnings'
  | 'Order / Capex'
  | 'M&A / Deal'
  | 'Block / Stake'
  | 'Regulatory'
  | 'Broker Call'
  | 'Dividend / Buyback'
  | 'Macro / RBI'
  | 'General';

export interface SignalUniverseContext {
  watchlistSet: Set<string>;
  epMap: Map<string, { epScore: number; status?: string; scanDate?: string }>;
  bullSnortMap: Map<string, { surge?: number; gain?: number; status?: string; scanDate?: string }>;
  screenerMap: Map<string, {
    close: number;
    change1d: number;
    perf1w: number;
    perf1m: number;
    sector: string;
    name?: string;
    inScreener: boolean;
  }>;
  rrgSectorQuadrants: Map<string, { quadrant: string; jdkRs?: number; jdkMom?: number }>;
}

export interface TickerSignalBadge {
  symbol: string;
  isWatchlist: boolean;
  isEp: boolean;
  isBullSnort: boolean;
  isScreener: boolean;
  epScore: number | null;
  close: number | null;
  change1d: number | null;
  sector: string | null;
}

export interface RelatedClusterItem {
  id: string;
  title: string;
  link: string;
  pubDate: string;
  sourceName: string;
  sourceColor: string;
}

export interface EnrichedNewsItem extends ArticleItem {
  scope: NewsScope;
  catalystType: NewsCatalystType;
  sentiment: NewsSentiment;
  impactScore: number;
  impactTier: NewsImpactTier;
  sectorTag: string;
  matchedWatchlist: boolean;
  matchedEp: boolean;
  matchedBullSnort: boolean;
  matchedScreener: boolean;
  tickerSignals: TickerSignalBadge[];
  clusterCount: number;
  relatedArticles: RelatedClusterItem[];
}

export interface TrendingTickerItem {
  symbol: string;
  sector: string;
  mentions24h: number;
  mentions7d: number;
  velocityRatio: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  dominantSentiment: NewsSentiment;
  topCatalyst: NewsCatalystType;
  latestHeadline: string;
  latestArticleId: string;
  latestPubDate: string;
  close: number | null;
  change1d: number | null;
  perf1w: number | null;
  isWatchlist: boolean;
  isEp: boolean;
  isBullSnort: boolean;
  isScreener: boolean;
}

export interface SectorBuzzItem {
  sector: string;
  mentions24h: number;
  mentions7d: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  sentimentScore: number; // -100 to +100 (net sentiment across total stories)
  rrgQuadrant: string | null;
  topTickers: string[];
}

export interface SessionBriefData {
  generatedAt: string;
  kpis: {
    totalIndia: number;
    totalGlobal: number;
    highImpactCount: number;
    uniqueSignalHits: number;
    watchlistHits: number;
    epHits: number;
    bullSnortHits: number;
    screenerHits: number;
    bullishCount: number;
    bearishCount: number;
    neutralCount: number;
    bullishPct: number;
    bearishPct: number;
    topTicker: string | null;
    topTickerMentions: number;
    topSector: string | null;
  };
  topCatalysts: Array<{
    id: string;
    title: string;
    catalystType: NewsCatalystType;
    sentiment: NewsSentiment;
    impactScore: number;
    sourceName: string;
    pubDate: string;
    companies: string[];
    clusterCount: number;
  }>;
  topCatalystItems: EnrichedNewsItem[];
  trendingTickers: TrendingTickerItem[];
  sectorBuzz: SectorBuzzItem[];
  lensCounts: Record<NewsLens, number>;
  catalystCounts: Record<string, number>;
  categoryCounts: Record<string, number>;
}

const INDIAN_SOURCE_IDS = new Set([
  'livemint-markets',
  'livemint-companies',
  'livemint-news',
  'livemint-money',
  'et-markets',
  'et-stocks',
  'etcfo-top',
  'etcfo-economy',
  'etcfo-corporate',
  'gn-india-defense',
  'gn-india-banking',
  'gn-india-auto',
  'gn-india-it',
  'gn-india-energy',
]);

const GLOBAL_ONLY_SOURCE_IDS = new Set([
  'biztoc',
  'cnbc-business',
  'cnbc-world',
  'cnbc-economy',
  'bbc-world',
  'bbc-middleeast',
  'bbc-asia',
  'gn-iran-war',
  'gn-middleeast',
  'gn-defense',
  'gn-geopolitics',
  'gn-ai',
  'defensenews-global',
  'ndtv-world',
  'gn-aljazeera',
  'gn-bloomberg',
  'gn-reuters',
  'gn-wsj',
  'gn-ft',
  'zerohedge',
  'seeking-alpha',
]);

const INDIA_ANCHOR_RE =
  /\b(nifty|sensex|nse|bse|sebi|rbi|dalal\s?street|india|indian|mumbai|bengaluru|delhi|rupee|inr|₹|rs\.?\s?\d|crore|lakh|adani|tata\s|reliance|infosys|hdfc|icici|sbi|wipro|maruti|mahindra|bajaj|kotak|axis\s?bank|l&t|larsen|bharti\s?airtel|jio|zomato|swiggy|paytm|hal|bel|drdo|isro|ntpc|ongc|bhel|irctc|ireda|fii|dii|gst|mpc|repo\s?rate|gift\s?nifty|bank\s?nifty)\b/i;

const GLOBAL_NON_INDIA_RE =
  /\b(spacex|tesla|elon\s?musk|warren\s?buffett|berkshire|nvidia|jensen\s?huang|s&p\s?500|nasdaq|dow\s?jones|wall\s?street|white\s?house|donald\s?trump|biden|fomc|federal\s?reserve|jerome\s?powell|bank\s?of\s?england|ecb|eurozone|ukraine|putin|russia|moscow|kremlin|gaza|israel|hamas|hezbollah|iran|tehran|pentagon|nato|apple\s?inc|microsoft|meta\s?platforms|alphabet|openai|anthropic|sam\s?altman|palantir|netflix|boeing|ford\s?motor|general\s?motors|walmart|costco|uk\s?judge|grand\s?theft\s?auto|gta\s?vi|norse\s?atlantic)\b/i;

const JUNK_WIRE_ARTICLE_RE =
  /\b(Share Price Highlights|Stock Price History|Share Price Today,?\s*Live Chart|Stock Price,?\s*News,?\s*Quote & History|Share Price Target \d{4}:|Raymond\s+James|Eleco\s+PLC)\b|^Compare\s+.+\s+with\s+|^REG\s*-\s*|\b(ASX|NYSE|NASDAQ|LSE|TSX|OTC|LON|EPA|ETR):[A-Z0-9.-]+/i;

export function isJunkWireArticle(article: { title?: string; description?: string; source?: { name?: string } }): boolean {
  const title = (article?.title || '').trim();
  if (!title) return true;
  if (JUNK_WIRE_ARTICLE_RE.test(title)) return true;
  const srcName = article?.source?.name || '';
  if (/Yahoo!? Finance Canada|Yahoo!? Finance UK|StockTitan|Simply Wall Street|MarketBeat|Zacks|Univest|INDmoney/i.test(srcName)) {
    return true;
  }
  return false;
}

const CATALYST_RULES: Array<[NewsCatalystType, RegExp, number]> = [
  [
    'Earnings',
    /\b(q[1-4]\s?(fy\d{2,4})?|quarterly\s?(results?|earnings?|profit)|net\s?profit|pat\s?(jumps?|rises?|falls?|drops?|grows?|beats?|misses?|surges?|slips?|up|down)|ebitda|revenue\s?(jumps?|rises?|grows?|falls?|beats?|misses?|up|down)|earnings\s?(beat|miss|call|season|growth)|margin\s?(expan|contract|squeeze)|yoy|qoq|standalone\s?profit|consolidated\s?profit|topline|bottomline)\b/i,
    62,
  ],
  [
    'Order / Capex',
    /\b(order\s?(win|book|inflow|worth)|bags?\s?(order|contract|project|deal|rs|₹)|wins?\s?(order|contract|bid|tender)|letter\s?of\s?(award|intent)|loa\b|l1\s?bidder|capex|capacity\s?(expansion|addition)|expand(s|ing|ed)?\s+(its\s+)?capacity|commissions?\s?(plant|facility|unit)|greenfield|brownfield|new\s?(plant|facility|factory|unit)|signs?\s?mou|epc\s?contract|supply\s?agreement)\b/i,
    64,
  ],
  [
    'M&A / Deal',
    /\b(acquires?|acquisition|merger|demerger|spin-?off|divest|buyout|joint\s?venture|\bjv\b|takeover|qip\b|qualified\s?institutional|fundraise|fund\s?raising|rights\s?issue|preferential\s?(allotment|issue)|ipo\b|drhp|listing\s?(gain|debut|date)|anchor\s?investor|strategic\s?stake|open\s?offer)\b/i,
    65,
  ],
  [
    'Block / Stake',
    /\b(block\s?deal|bulk\s?deal|promoter\s?(buys?|sells?|stake|pledge|offloads?)|offloads?\s?\d|sells?\s?\d+(\.\d+)?%\s?stake|buys?\s?\d+(\.\d+)?%\s?stake|picks?\s?up\s?stake|hikes?\s?stake|trims?\s?stake|fii\s?(buying|selling|inflow|outflow)|dii\s?(buying|selling)|mutual\s?funds?\s?(buy|sell|add|trim))\b/i,
    58,
  ],
  [
    'Regulatory',
    /\b(sebi\b|usfda|fda\s?(approval|nod|clearance|observation|inspection|warning)|form\s?483|\boai\b|\bvai\b|\bnai\b|rbi\s?(ban|penalty|fine|nod|approval|directive|curb|action)|nclt|cci\s?(nod|approval|clearance|probe)|supreme\s?court|high\s?court|tax\s?(demand|notice)|gst\s?(notice|demand)|ed\s?(raid|probe)|penalty|regulatory\s?(nod|approval|hurdle)|licence|license\s?approval)\b/i,
    62,
  ],
  [
    'Broker Call',
    /\b(target\s?price|price\s?target|rated\s+(strong\s+)?(buy|sell|hold|outperform|underperform)|['"‘’]?(buy|sell|hold)['"‘’]?\s+(call|rating|tag)|upgrades?\s?to|downgrades?\s?to|initiates?\s?coverage|maintains?\s?(buy|sell|hold|outperform|underperform|overweight|underweight|neutral|add|reduce)|brokerage|marketsmojo|hsbc|jefferies|morgan\s?stanley|goldman\s?sachs|clsa|nomura|jp\s?morgan|citigroup|bofa|macquarie|bernstein|motilal\s?oswal|mofsl|kotak\s?institutional|icici\s?securities|nuvama|emkay|jm\s?financial|hdfc\s?securities|upside\s?of\s?\d+%)\b/i,
    54,
  ],
  [
    'Dividend / Buyback',
    /\b(dividend|buyback|share\s?repurchase|bonus\s?(share|issue)|stock\s?split|record\s?date|ex-?dividend|interim\s?dividend|final\s?dividend|special\s?dividend)\b/i,
    50,
  ],
  [
    'Macro / RBI',
    /\b(rbi\b|repo\s?rate|monetary\s?policy|mpc\b|inflation|\bcpi\b|\bwpi\b|gdp\s?(growth|data|print)|fiscal\s?deficit|gst\s?collection|\bpmi\b|\biip\b|crude\s?oil|brent|opec|rupee|forex\s?reserve|bond\s?yield|tariff|trade\s?deficit|current\s?account|fed\s?(rate|cut|hike)|fomc|recession|rate\s?(cut|hike))\b/i,
    56,
  ],
];

const BULLISH_RE =
  /\b(surge[sd]?|soar[sd]?|jump[sd]?|rall(y|ies|ied)|gain[sd]?|climb[sd]?|rises?\s+\d|rise\s+up\s+to|shining\s+up|beats?\s?(estimates?|expectations?|street)|strong\s?(growth|demand|results?|quarter|order|buy)|rated\s+(strong\s+)?buy|['"‘’]?buy['"‘’]?\s+(call|rating)|favoured|profit\s?(up|rises?|jumps?|surges?|grows?|doubles?|triples?)|revenue\s?(up|rises?|jumps?|grows?)|bags?\s?(order|contract|deal)|wins?\s?(order|contract|bid)|order\s?win|expand(s|ing|ed)?\s+(its\s+)?capacity|capacity\s?(expansion|addition)|upgrade[sd]?|raises?\s?target|hikes?\s?target|outperform|overweight|bullish|breakout|record\s?(high|profit|revenue|order)|all-?time\s?high|approval|usfda\s?(nod|approval|clearance)|gets?\s?(nod|clearance|approval)|buyback|bonus\s?issue|dividend|expansion|robust|momentum|rebound[sd]?|recovers?|inflow[sd]?|positive|boost[sd]?|optimis|upside)\b/i;

const BEARISH_RE =
  /\b(plunge[sd]?|tumble[sd]?|crash(es|ed)?|slump[sd]?|sink[sd]?|tank[sd]?|falls?\s?\d|drops?\s?\d|slides?|sheds?|declines?|misses?\s?(estimates?|expectations?)|weak\s?(results?|demand|quarter|guidance|margin)|rated\s+(strong\s+)?sell|['"‘’]?sell['"‘’]?\s+(call|rating)|profit\s?(down|falls?|drops?|slips?|dips?|plunges?|halves?)|net\s?loss|widens?\s?loss|downgrade[sd]?|cuts?\s?(target|rating|forecast|guidance)|slashes?\s?(target|forecast)|underperform|underweight|bearish|sell-?off|selloff|warning\s?letter|form\s?483|\boai\b|penalty|fined?|probe|raid|fraud|default|insolvency|layoffs?|fires?|resigns?\s?abruptly|outflow[sd]?|headwind|crisis|pressure|concern[sd]?|risk[sd]?|sanctions?|war|conflict|strike[sd]?|escalation|downside|drag[sd]?|hits?\s?52-?week\s?low)\b/i;

const FINANCIAL_NUMBER_RE = /(?:₹|rs\.?\s?|\$|€)\s?\d|\d+(\.\d+)?\s?(%|cr\b|crore|lakh|bn\b|billion|mn\b|million|bps\b|x\b)/i;

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after', 'amid',
  'says', 'said', 'will', 'may', 'can', 'could', 'would', 'should', 'are', 'was', 'were',
  'has', 'have', 'had', 'its', 'their', 'his', 'her', 'our', 'your', 'not', 'but', 'about',
  'more', 'most', 'some', 'than', 'then', 'when', 'what', 'which', 'who', 'why', 'how',
  'out', 'new', 'top', 'here', 'know', 'check', 'details', 'report', 'reports', 'news',
  'live', 'updates', 'today', 'stock', 'stocks', 'share', 'shares', 'market', 'markets',
  'india', 'indian', 'company', 'companies', 'ltd', 'limited', 'price', 'prices',
]);

const CATEGORY_TO_SECTOR: Record<string, string> = {
  Banking: 'Financial Services',
  Auto: 'Auto',
  IT: 'IT',
  Energy: 'Energy',
  Commodities: 'Metals',
  Economy: 'Macro',
  Markets: 'Broad Market',
  Corporate: 'Corporate',
  Global: 'Global Macro',
  Defense: 'Capital Goods',
};

export function classifyScope(article: ArticleItem): NewsScope {
  const text = `${article.title || ''} ${article.description || ''}`;
  const sid = article.source?.id || '';
  const hasCompanies = Array.isArray(article.companies) && article.companies.length > 0;

  if (hasCompanies) return 'india';
  if (sid.startsWith('company-')) return 'india';

  const hasIndiaAnchor = INDIA_ANCHOR_RE.test(text);
  const hasGlobalNonIndia = GLOBAL_NON_INDIA_RE.test(text);

  if (INDIAN_SOURCE_IDS.has(sid)) {
    // Filter out syndicated global-only stories (e.g., SpaceX/Tesla on Livemint) when no India anchor exists
    if (hasGlobalNonIndia && !hasIndiaAnchor) return 'global';
    return 'india';
  }

  if (GLOBAL_ONLY_SOURCE_IDS.has(sid)) {
    return hasIndiaAnchor ? 'india' : 'global';
  }

  return hasIndiaAnchor ? 'india' : 'global';
}

export function classifyCatalyst(title: string, description: string): { type: NewsCatalystType; baseImpact: number } {
  const titleText = title || '';
  const combined = `${titleText} ${description || ''}`;

  // Prioritize headline matches first for higher precision
  for (const [type, re, baseImpact] of CATALYST_RULES) {
    if (re.test(titleText)) return { type, baseImpact };
  }
  for (const [type, re, baseImpact] of CATALYST_RULES) {
    if (re.test(combined)) return { type, baseImpact: Math.max(38, baseImpact - 6) };
  }
  return { type: 'General', baseImpact: 32 };
}

export function classifySentiment(title: string, description: string): NewsSentiment {
  const t = title || '';
  const d = description || '';

  const countMatches = (str: string, re: RegExp): number => {
    const g = new RegExp(re.source, 'gi');
    return (str.match(g) || []).length;
  };

  // Weight title matches 2x over description matches
  const bullScore = countMatches(t, BULLISH_RE) * 2 + countMatches(d, BULLISH_RE);
  const bearScore = countMatches(t, BEARISH_RE) * 2 + countMatches(d, BEARISH_RE);

  if (bullScore > bearScore && bullScore >= 2) return 'Bullish';
  if (bearScore > bullScore && bearScore >= 2) return 'Bearish';
  if (bullScore > 0 && bearScore === 0) return 'Bullish';
  if (bearScore > 0 && bullScore === 0) return 'Bearish';
  return 'Neutral';
}

function tokenizeForCluster(text: string): Set<string> {
  const clean = (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOPWORDS.has(w));
  return new Set(clean);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): { score: number; overlap: number } {
  if (a.size === 0 || b.size === 0) return { score: 0, overlap: 0 };
  let overlap = 0;
  for (const tok of a) {
    if (b.has(tok)) overlap++;
  }
  const union = a.size + b.size - overlap;
  return { score: union > 0 ? overlap / union : 0, overlap };
}

function resolveSectorTag(article: ArticleItem, tickerSignals: TickerSignalBadge[]): string {
  for (const ts of tickerSignals) {
    if (ts.sector) return ts.sector;
  }
  if (article.category && CATEGORY_TO_SECTOR[article.category]) {
    return CATEGORY_TO_SECTOR[article.category];
  }
  return article.category || 'General';
}

export function enrichArticle(article: ArticleItem, ctx: SignalUniverseContext, nowMs: number): EnrichedNewsItem {
  const combinedText = `${article.title || ''} ${article.description || ''}`;
  const companies = validateStoredCompanies(combinedText, article.companies || [], article.source?.id, article.id);
  const cleanedArticle: ArticleItem = { ...article, companies };

  const scope = classifyScope(cleanedArticle);
  const { type: catalystType, baseImpact } = classifyCatalyst(article.title, article.description);
  const sentiment = classifySentiment(article.title, article.description);

  let matchedWatchlist = false;
  let matchedEp = false;
  let matchedBullSnort = false;
  let matchedScreener = false;

  const tickerSignals: TickerSignalBadge[] = companies.slice(0, 6).map(sym => {
    const isWatchlist = ctx.watchlistSet.has(sym);
    const ep = ctx.epMap.get(sym);
    const bs = ctx.bullSnortMap.get(sym);
    const sc = ctx.screenerMap.get(sym);

    if (isWatchlist) matchedWatchlist = true;
    if (ep) matchedEp = true;
    if (bs) matchedBullSnort = true;
    if (sc?.inScreener) matchedScreener = true;

    return {
      symbol: sym,
      isWatchlist,
      isEp: Boolean(ep),
      isBullSnort: Boolean(bs),
      isScreener: Boolean(sc?.inScreener),
      epScore: ep ? ep.epScore : null,
      close: sc ? sc.close : null,
      change1d: sc ? sc.change1d : null,
      sector: sc ? sc.sector : null,
    };
  });

  // Sort ticker badges so Watchlist / EP / Bull Snort leaders appear first
  tickerSignals.sort((a, b) => {
    const sa = (a.isWatchlist ? 4 : 0) + (a.isEp ? 3 : 0) + (a.isBullSnort ? 2 : 0) + (a.isScreener ? 1 : 0);
    const sb = (b.isWatchlist ? 4 : 0) + (b.isEp ? 3 : 0) + (b.isBullSnort ? 2 : 0) + (b.isScreener ? 1 : 0);
    return sb - sa;
  });

  // Compute Impact Score (15 - 99)
  let impact = baseImpact;
  if (FINANCIAL_NUMBER_RE.test(article.title || '')) impact += 10;
  if (sentiment !== 'Neutral') impact += 6;
  if (companies.length > 0) impact += 8;
  if (matchedWatchlist || matchedEp || matchedBullSnort) impact += 11;
  else if (matchedScreener) impact += 5;

  const pubMs = new Date(article.pubDate).getTime();
  if (!isNaN(pubMs)) {
    const ageHours = (nowMs - pubMs) / 3_600_000;
    if (ageHours <= 6) impact += 6;
    else if (ageHours <= 24) impact += 3;
  }

  impact = Math.max(15, Math.min(99, Math.round(impact)));
  const impactTier: NewsImpactTier = impact >= 72 ? 'High' : impact >= 48 ? 'Medium' : 'Low';
  const sectorTag = resolveSectorTag(article, tickerSignals);

  return {
    ...article,
    companies,
    scope,
    catalystType,
    sentiment,
    impactScore: impact,
    impactTier,
    sectorTag,
    matchedWatchlist,
    matchedEp,
    matchedBullSnort,
    matchedScreener,
    tickerSignals,
    clusterCount: 1,
    relatedArticles: [],
  };
}

export function clusterEnrichedArticles(items: EnrichedNewsItem[]): EnrichedNewsItem[] {
  if (!items || items.length <= 1) return items;

  const WINDOW_MS = 48 * 3_600_000; // 48 hours
  const clusters: Array<{
    lead: EnrichedNewsItem;
    tokens: Set<string>;
    leadMs: number;
    companiesSet: Set<string>;
    members: EnrichedNewsItem[];
  }> = [];

  for (const item of items) {
    const tokens = tokenizeForCluster(item.title);
    const itemMs = new Date(item.pubDate).getTime() || 0;
    const itemCompanies = new Set(item.companies || []);

    let matchedCluster: (typeof clusters)[number] | null = null;

    // Only compare against recent clusters (items are already sorted DESC by pubDate)
    for (let i = clusters.length - 1; i >= 0; i--) {
      const c = clusters[i];
      if (Math.abs(c.leadMs - itemMs) > WINDOW_MS) {
        // Because items are sorted DESC, older clusters outside window can stop scanning after a small buffer
        if (c.leadMs - itemMs > WINDOW_MS * 1.5) break;
        continue;
      }

      const { score, overlap } = jaccardSimilarity(tokens, c.tokens);
      let sharedTicker = false;
      if (itemCompanies.size > 0 && c.companiesSet.size > 0) {
        for (const sym of itemCompanies) {
          if (c.companiesSet.has(sym)) {
            sharedTicker = true;
            break;
          }
        }
      }

      if (score >= 0.44 || (sharedTicker && score >= 0.26 && overlap >= 3) || (overlap >= 5 && score >= 0.34)) {
        matchedCluster = c;
        break;
      }
    }

    if (matchedCluster) {
      matchedCluster.members.push(item);
      for (const sym of itemCompanies) matchedCluster.companiesSet.add(sym);
    } else {
      clusters.push({
        lead: item,
        tokens,
        leadMs: itemMs,
        companiesSet: itemCompanies,
        members: [item],
      });
    }
  }

  return clusters.map(c => {
    if (c.members.length === 1) return c.lead;

    // Pick best canonical lead: prefer higher impact, Indian source, non-empty description, most recent
    const sortedMembers = [...c.members].sort((a, b) => {
      const sa =
        (a.scope === 'india' ? 15 : 0) +
        (a.description ? 8 : 0) +
        a.impactScore * 0.4;
      const sb =
        (b.scope === 'india' ? 15 : 0) +
        (b.description ? 8 : 0) +
        b.impactScore * 0.4;
      if (Math.abs(sb - sa) > 3) return sb - sa;
      return new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime();
    });

    const lead = { ...sortedMembers[0] };
    const seenLinks = new Set<string>([lead.link]);
    const related: RelatedClusterItem[] = [];

    // Merge companies & strategy match flags across cluster members
    const mergedCompanies = new Set<string>(lead.companies);
    for (const m of sortedMembers.slice(1)) {
      if (seenLinks.has(m.link)) continue;
      seenLinks.add(m.link);
      related.push({
        id: m.id,
        title: m.title,
        link: m.link,
        pubDate: m.pubDate,
        sourceName: m.source?.name || 'Source',
        sourceColor: m.source?.color || '#64748b',
      });
      for (const sym of m.companies) mergedCompanies.add(sym);
      if (m.matchedWatchlist) lead.matchedWatchlist = true;
      if (m.matchedEp) lead.matchedEp = true;
      if (m.matchedBullSnort) lead.matchedBullSnort = true;
      if (m.matchedScreener) lead.matchedScreener = true;
    }

    lead.companies = Array.from(mergedCompanies);
    lead.relatedArticles = related;
    lead.clusterCount = 1 + related.length;

    // Multi-source confirmation boosts impact score
    const clusterBonus = Math.min(14, related.length * 5);
    lead.impactScore = Math.min(99, lead.impactScore + clusterBonus);
    lead.impactTier = lead.impactScore >= 72 ? 'High' : lead.impactScore >= 48 ? 'Medium' : 'Low';
    return lead;
  });
}

export function buildSessionBrief(
  allEnriched: EnrichedNewsItem[],
  scopedClustered: EnrichedNewsItem[],
  ctx: SignalUniverseContext,
  nowMs: number
): SessionBriefData {
  const cutoff24h = nowMs - 24 * 3_600_000;
  const cutoff7d = nowMs - 7 * 24 * 3_600_000;

  let totalIndia = 0;
  let totalGlobal = 0;
  for (const a of allEnriched) {
    if (a.scope === 'india') totalIndia++;
    else totalGlobal++;
  }

  let highImpactCount = 0;
  let uniqueSignalHits = 0;
  let watchlistHits = 0;
  let epHits = 0;
  let bullSnortHits = 0;
  let screenerHits = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let neutralCount = 0;

  const catalystCounts: Record<string, number> = {};
  const categoryCounts: Record<string, number> = {};

  for (const item of scopedClustered) {
    if (item.impactTier === 'High') highImpactCount++;
    if (item.matchedWatchlist) watchlistHits++;
    if (item.matchedEp) epHits++;
    if (item.matchedBullSnort) bullSnortHits++;
    if (item.matchedScreener) screenerHits++;
    if (item.matchedWatchlist || item.matchedEp || item.matchedBullSnort) uniqueSignalHits++;

    if (item.sentiment === 'Bullish') bullishCount++;
    else if (item.sentiment === 'Bearish') bearishCount++;
    else neutralCount++;

    catalystCounts[item.catalystType] = (catalystCounts[item.catalystType] || 0) + 1;
    categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
  }

  const totalScoped = scopedClustered.length || 1;
  const directionalTotal = bullishCount + bearishCount;
  const bullishPct = directionalTotal > 0 ? Math.round((bullishCount / directionalTotal) * 100) : 50;
  const bearishPct = directionalTotal > 0 ? 100 - bullishPct : 50;

  // Top 3 highest-impact catalysts (preferring recent 72h stories, deduplicated by primary ticker/event)
  const cutoff72h = nowMs - 72 * 3_600_000;
  const recentPool = scopedClustered.filter(a => (new Date(a.pubDate).getTime() || 0) >= cutoff72h);
  const topPool = recentPool.length >= 3 ? recentPool : scopedClustered;
  const sortedTopCandidates = [...topPool].sort((a, b) => {
    if (b.impactScore !== a.impactScore) return b.impactScore - a.impactScore;
    return new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime();
  });

  const topCatalystItems: EnrichedNewsItem[] = [];
  const usedEventKeys = new Set<string>();
  const usedTitleTokenSets: Array<Set<string>> = [];
  for (const cand of sortedTopCandidates) {
    const primarySym = cand.companies.find(c => !INDEX_SYMBOLS.has(c)) || '';
    const eventKey = primarySym ? `${primarySym}:${cand.catalystType}` : '';
    const candTokens = tokenizeForCluster(cand.title);
    const isNearDupTitle = usedTitleTokenSets.some(prev => {
      const { score, overlap } = jaccardSimilarity(candTokens, prev);
      return score >= 0.25 || overlap >= 3;
    });
    if ((eventKey && usedEventKeys.has(eventKey)) || isNearDupTitle) continue;
    if (eventKey) usedEventKeys.add(eventKey);
    usedTitleTokenSets.push(candTokens);
    topCatalystItems.push(cand);
    if (topCatalystItems.length >= 3) break;
  }
  // Fallback if aggressive dedupe left fewer than 3
  if (topCatalystItems.length < 3) {
    for (const cand of sortedTopCandidates) {
      if (topCatalystItems.some(x => x.id === cand.id)) continue;
      topCatalystItems.push(cand);
      if (topCatalystItems.length >= 3) break;
    }
  }

  const topCatalysts = topCatalystItems.map(a => ({
    id: a.id,
    title: a.title,
    catalystType: a.catalystType,
    sentiment: a.sentiment,
    impactScore: a.impactScore,
    sourceName: a.source?.name || 'News',
    pubDate: a.pubDate,
    companies: a.companies.slice(0, 3),
    clusterCount: a.clusterCount,
  }));

  // Trending NSE Tickers (across Indian-scoped articles)
  const tickerAcc = new Map<
    string,
    {
      mentions24h: number;
      mentions7d: number;
      mentionsTotal: number;
      bullish: number;
      bearish: number;
      neutral: number;
      catalysts: Map<NewsCatalystType, number>;
      latestHeadline: string;
      latestArticleId: string;
      latestPubDate: string;
      latestMs: number;
    }
  >();

  // Sector Buzz accumulator
  const sectorAcc = new Map<
    string,
    {
      mentions24h: number;
      mentions7d: number;
      mentionsTotal: number;
      bullish: number;
      bearish: number;
      neutral: number;
      tickers: Map<string, number>;
    }
  >();

  const NON_SECTOR_BUCKETS = new Set([
    'General', 'Global Macro', 'Global', 'Headlines', 'Money', 'World',
    'CFO', 'MiddleEast', 'Geopolitics', 'ExclusiveContent', 'Business', 'Stocks',
  ]);

  // Use raw (non-clustered) recent India items for buzz velocity so multi-source breaking stories score higher buzz
  const indiaArticles = allEnriched.filter(a => a.scope === 'india');
  for (const a of indiaArticles) {
    const ms = new Date(a.pubDate).getTime() || 0;
    const is24h = ms >= cutoff24h;
    const is7d = ms >= cutoff7d;

    // Sector Buzz (real NSE market sectors only — exclude generic RSS bucket names)
    const sec = a.sectorTag || 'General';
    if (sec && !NON_SECTOR_BUCKETS.has(sec)) {
      let sEntry = sectorAcc.get(sec);
      if (!sEntry) {
        sEntry = { mentions24h: 0, mentions7d: 0, mentionsTotal: 0, bullish: 0, bearish: 0, neutral: 0, tickers: new Map() };
        sectorAcc.set(sec, sEntry);
      }
      sEntry.mentionsTotal++;
      if (is24h) sEntry.mentions24h++;
      if (is7d) sEntry.mentions7d++;
      if (a.sentiment === 'Bullish') sEntry.bullish++;
      else if (a.sentiment === 'Bearish') sEntry.bearish++;
      else sEntry.neutral++;
      for (const sym of a.companies) {
        sEntry.tickers.set(sym, (sEntry.tickers.get(sym) || 0) + 1);
      }
    }

    // Ticker Buzz (tradable NSE stocks only — exclude benchmark indices like NIFTY/SENSEX)
    for (const sym of a.companies) {
      if (INDEX_SYMBOLS.has(sym)) continue;
      let entry = tickerAcc.get(sym);
      if (!entry) {
        entry = {
          mentions24h: 0,
          mentions7d: 0,
          mentionsTotal: 0,
          bullish: 0,
          bearish: 0,
          neutral: 0,
          catalysts: new Map(),
          latestHeadline: a.title,
          latestArticleId: a.id,
          latestPubDate: a.pubDate,
          latestMs: ms,
        };
        tickerAcc.set(sym, entry);
      }
      entry.mentionsTotal++;
      if (is24h) entry.mentions24h++;
      if (is7d) entry.mentions7d++;
      if (a.sentiment === 'Bullish') entry.bullish++;
      else if (a.sentiment === 'Bearish') entry.bearish++;
      else entry.neutral++;
      entry.catalysts.set(a.catalystType, (entry.catalysts.get(a.catalystType) || 0) + 1);
      if (ms > entry.latestMs) {
        entry.latestMs = ms;
        entry.latestHeadline = a.title;
        entry.latestArticleId = a.id;
        entry.latestPubDate = a.pubDate;
      }
    }
  }

  const trendingTickers: TrendingTickerItem[] = Array.from(tickerAcc.entries())
    .map(([symbol, t]) => {
      const avgDaily7d = Math.max(0.35, t.mentions7d / 7);
      const velocityRatio = Number(((t.mentions24h > 0 ? t.mentions24h : t.mentions7d * 0.25) / avgDaily7d).toFixed(1));
      const dominantSentiment: NewsSentiment =
        t.bullish > t.bearish ? 'Bullish' : t.bearish > t.bullish ? 'Bearish' : 'Neutral';

      let topCatalyst: NewsCatalystType = 'General';
      let maxCat = 0;
      for (const [cat, cnt] of t.catalysts.entries()) {
        if (cat !== 'General' && cnt > maxCat) {
          maxCat = cnt;
          topCatalyst = cat;
        }
      }

      const sc = ctx.screenerMap.get(symbol);
      return {
        symbol,
        sector: sc?.sector || 'NSE Equity',
        mentions24h: t.mentions24h,
        mentions7d: t.mentions7d || t.mentionsTotal,
        velocityRatio,
        bullishCount: t.bullish,
        bearishCount: t.bearish,
        neutralCount: t.neutral,
        dominantSentiment,
        topCatalyst,
        latestHeadline: t.latestHeadline,
        latestArticleId: t.latestArticleId,
        latestPubDate: t.latestPubDate,
        close: sc ? sc.close : null,
        change1d: sc ? sc.change1d : null,
        perf1w: sc ? sc.perf1w : null,
        isWatchlist: ctx.watchlistSet.has(symbol),
        isEp: ctx.epMap.has(symbol),
        isBullSnort: ctx.bullSnortMap.has(symbol),
        isScreener: Boolean(sc?.inScreener),
      };
    })
    .sort((a, b) => {
      const scoreA = a.mentions24h * 4 + a.mentions7d * 1.2 + (a.isWatchlist || a.isEp || a.isBullSnort ? 2 : 0);
      const scoreB = b.mentions24h * 4 + b.mentions7d * 1.2 + (b.isWatchlist || b.isEp || b.isBullSnort ? 2 : 0);
      return scoreB - scoreA;
    })
    .slice(0, 14);

  const sectorBuzz: SectorBuzzItem[] = Array.from(sectorAcc.entries())
    .map(([sector, s]) => {
      const totalStories = Math.max(1, s.mentionsTotal);
      const sentimentScore = Math.round(((s.bullish - s.bearish) / totalStories) * 100);
      const rrg = ctx.rrgSectorQuadrants.get(sector.toLowerCase());
      const topTickers = Array.from(s.tickers.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([sym]) => sym);
      return {
        sector,
        mentions24h: s.mentions24h,
        mentions7d: s.mentions7d || s.mentionsTotal,
        bullishCount: s.bullish,
        bearishCount: s.bearish,
        neutralCount: s.neutral,
        sentimentScore,
        rrgQuadrant: rrg ? rrg.quadrant : null,
        topTickers,
      };
    })
    .sort((a, b) => (b.mentions24h * 3 + b.mentions7d) - (a.mentions24h * 3 + a.mentions7d))
    .slice(0, 14);

  const topTickerObj = trendingTickers[0] || null;
  const topSectorObj = sectorBuzz.find(s => s.sector !== 'Broad Market' && s.sector !== 'Corporate') || sectorBuzz[0] || null;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    kpis: {
      totalIndia,
      totalGlobal,
      highImpactCount,
      uniqueSignalHits,
      watchlistHits,
      epHits,
      bullSnortHits,
      screenerHits,
      bullishCount,
      bearishCount,
      neutralCount,
      bullishPct,
      bearishPct,
      topTicker: topTickerObj ? topTickerObj.symbol : null,
      topTickerMentions: topTickerObj ? (topTickerObj.mentions24h || topTickerObj.mentions7d) : 0,
      topSector: topSectorObj ? topSectorObj.sector : null,
    },
    topCatalysts,
    topCatalystItems,
    trendingTickers,
    sectorBuzz,
    lensCounts: {
      all: scopedClustered.length,
      watchlist: watchlistHits,
      ep: epHits,
      bullsnort: bullSnortHits,
      screener: screenerHits,
      high_impact: highImpactCount,
    },
    catalystCounts,
    categoryCounts,
  };
}
