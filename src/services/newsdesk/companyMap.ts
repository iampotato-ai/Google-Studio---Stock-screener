// Company name ↔ symbol mapping for 200+ NSE/BSE stocks
// Used by feedProxy to enrich news with stock mentions

export interface StockMetadata {
  symbol: string;
  name: string;
  sector?: string;
  marketCap?: number | null;
  price?: number | null;
  change?: number | null;
  isin?: string;
}

const COMPANY_MAP: Record<string, string[]> = {
  // Nifty 50 Heavyweights
  'RELIANCE': ['Reliance', 'Reliance Industries', 'RIL', 'Mukesh Ambani'],
  'TCS': ['TCS', 'Tata Consultancy', 'Tata Consultancy Services'],
  'HDFCBANK': ['HDFC Bank', 'HDFCBANK'],
  'INFY': ['Infosys', 'INFY', 'Infosys Ltd', 'Infosys Limited'],
  'ICICIBANK': ['ICICI Bank', 'ICICIBANK', 'ICICI'],
  'HINDUNILVR': ['Hindustan Unilever', 'HUL', 'HINDUNILVR'],
  'ITC': ['ITC', 'ITC Ltd', 'ITC Limited'],
  'SBIN': ['SBI', 'State Bank', 'State Bank of India', 'SBIN'],
  'BHARTIARTL': ['Bharti Airtel', 'Airtel', 'BHARTIARTL'],
  'KOTAKBANK': ['Kotak Mahindra', 'Kotak Bank', 'KOTAKBANK'],
  'LT': ['Larsen & Toubro', 'L&T', 'Larsen'],
  'HCLTECH': ['HCL Tech', 'HCL Technologies', 'HCLTECH'],
  'AXISBANK': ['Axis Bank', 'AXISBANK'],
  'ASIANPAINT': ['Asian Paints', 'ASIANPAINT'],
  'MARUTI': ['Maruti Suzuki', 'Maruti', 'MARUTI'],
  'SUNPHARMA': ['Sun Pharma', 'Sun Pharmaceutical', 'SUNPHARMA'],
  'TITAN': ['Titan', 'Titan Company', 'TITAN'],
  'BAJFINANCE': ['Bajaj Finance', 'BAJFINANCE'],
  'BAJAJFINSV': ['Bajaj Finserv', 'BAJAJFINSV', 'BAJFINSV'],
  'WIPRO': ['Wipro', 'WIPRO'],
  'DMART': ['D-Mart', 'Avenue Supermarts', 'DMART', 'DMart'],
  'NESTLEIND': ['Nestle India', 'Nestle', 'NESTLEIND'],
  'ULTRACEMCO': ['UltraTech Cement', 'UltraTech', 'ULTRACEMCO'],
  'TATAMOTORS': ['Tata Motors', 'TATAMOTORS'],
  'TATASTEEL': ['Tata Steel', 'TATASTEEL'],
  'NTPC': ['NTPC', 'NTPC Ltd'],
  'POWERGRID': ['Power Grid', 'POWERGRID', 'Power Grid Corporation'],
  'ONGC': ['ONGC', 'Oil and Natural Gas'],
  'M&M': ['Mahindra & Mahindra', 'M&M', 'Mahindra'],
  'JSWSTEEL': ['JSW Steel', 'JSWSTEEL'],
  'ADANIENT': ['Adani Enterprises', 'ADANIENT', 'Adani'],
  'ADANIPORTS': ['Adani Ports', 'ADANIPORTS', 'Adani Ports and SEZ'],
  'ADANIPOWER': ['Adani Power', 'ADANIPOWER'],
  'ADANIGREEN': ['Adani Green', 'ADANIGREEN', 'Adani Green Energy'],
  'COALINDIA': ['Coal India', 'COALINDIA'],
  'BPCL': ['BPCL', 'Bharat Petroleum'],
  'IOC': ['Indian Oil', 'IOC', 'Indian Oil Corporation'],
  'GRASIM': ['Grasim', 'Grasim Industries', 'GRASIM'],
  'TECHM': ['Tech Mahindra', 'TECHM'],
  'INDUSINDBK': ['IndusInd Bank', 'INDUSINDBK'],
  'CIPLA': ['Cipla', 'CIPLA'],
  'DRREDDY': ['Dr Reddy', "Dr. Reddy's", 'DRREDDY', 'Dr Reddys'],
  'EICHERMOT': ['Eicher Motors', 'Royal Enfield', 'EICHERMOT'],
  'DIVISLAB': ["Divi's Lab", 'Divis Laboratories', 'DIVISLAB'],
  'APOLLOHOSP': ['Apollo Hospitals', 'Apollo', 'APOLLOHOSP'],
  'HEROMOTOCO': ['Hero MotoCorp', 'Hero', 'HEROMOTOCO'],
  'BAJAJ-AUTO': ['Bajaj Auto', 'BAJAJ-AUTO'],
  'BRITANNIA': ['Britannia', 'Britannia Industries', 'BRITANNIA'],
  'TATACONSUM': ['Tata Consumer', 'TATACONSUM', 'Tata Consumer Products'],
  'SBILIFE': ['SBI Life', 'SBILIFE', 'SBI Life Insurance'],
  'HDFCLIFE': ['HDFC Life', 'HDFCLIFE'],
  'VEDL': ['Vedanta', 'VEDL', 'Vedanta Ltd'],
  'HINDALCO': ['Hindalco', 'HINDALCO', 'Hindalco Industries'],
  'TRENT': ['Trent', 'TRENT', 'Trent Limited', 'Zudio'],
  'ETERNAL': ['Eternal', 'ETERNAL', 'Zomato', 'ZOMATO'],
  'PAYTM': ['Paytm', 'PAYTM', 'One97'],
  'NYKAA': ['Nykaa', 'NYKAA', 'FSN E-Commerce'],
  'POLICYBZR': ['PolicyBazaar', 'PB Fintech', 'POLICYBZR'],

  // Financials
  'PNB': ['Punjab National Bank', 'PNB'],
  'BANKBARODA': ['Bank of Baroda', 'BANKBARODA'],
  'CANBK': ['Canara Bank', 'CANBK'],
  'UNIONBANK': ['Union Bank', 'UNIONBANK'],
  'IDBI': ['IDBI Bank', 'IDBI'],
  'FEDERALBNK': ['Federal Bank', 'FEDERALBNK'],
  'IDFCFIRSTB': ['IDFC First Bank', 'IDFCFIRSTB'],
  'BANDHANBNK': ['Bandhan Bank', 'BANDHANBNK'],
  'AUBANK': ['AU Small Finance Bank', 'AU Bank', 'AUBANK'],
  'CREDITACC': ['CreditAccess Grameen', 'CreditAccess', 'CREDITACC'],

  // IT / Tech
  'LTIM': ['LTIMindtree', 'LTIM', 'LTI Mindtree'],
  'PERSISTENT': ['Persistent Systems', 'Persistent', 'PERSISTENT'],
  'COFORGE': ['Coforge', 'COFORGE'],
  'MPHASIS': ['Mphasis', 'MPHASIS'],
  'LTTS': ['L&T Technology', 'LTTS'],

  // Pharma
  'BIOCON': ['Biocon', 'BIOCON'],
  'LUPIN': ['Lupin', 'LUPIN'],
  'AUROPHARMA': ['Aurobindo Pharma', 'Aurobindo', 'AUROPHARMA'],
  'TORNTPHARM': ['Torrent Pharma', 'TORNTPHARM'],
  'NATCOPHARM': ['Natco Pharma', 'NATCOPHARM'],

  // Auto
  'TVSMOTOR': ['TVS Motor', 'TVSMOTOR'],
  'ASHOKLEY': ['Ashok Leyland', 'ASHOKLEY'],
  'MOTHERSON': ['Motherson', 'MOTHERSON', 'Samvardhana Motherson'],

  // Energy / Power
  'TATAPOWER': ['Tata Power', 'TATAPOWER'],
  'NHPC': ['NHPC', 'NHPC Ltd'],
  'IREDA': ['IREDA', 'Indian Renewable Energy'],
  'SJVN': ['SJVN', 'SJVN Ltd'],

  // Defence
  'HAL': ['HAL', 'Hindustan Aeronautics'],
  'BEL': ['BEL', 'Bharat Electronics'],
  'BDL': ['BDL', 'Bharat Dynamics'],
  'COCHINSHIP': ['Cochin Shipyard', 'COCHINSHIP'],
  'MAZDOCK': ['Mazagon Dock', 'MAZDOCK', 'MAZAGON'],

  // Infrastructure / Capital Goods
  'IRCON': ['IRCON', 'Ircon International'],
  'RVNL': ['RVNL', 'Rail Vikas Nigam'],
  'IRFC': ['IRFC', 'Indian Railway Finance'],
  'TITAGARH': ['Titagarh Rail', 'TITAGARH'],
  'RAILTEL': ['RailTel', 'RAILTEL'],

  // Consumer / FMCG
  'DABUR': ['Dabur', 'DABUR'],
  'MARICO': ['Marico', 'MARICO'],
  'GODREJCP': ['Godrej Consumer', 'GODREJCP'],
  'COLPAL': ['Colgate-Palmolive', 'Colgate', 'COLPAL'],
  'TATAELXSI': ['Tata Elxsi', 'TATAELXSI'],

  // Real Estate
  'DLF': ['DLF', 'DLF Ltd'],
  'GODREJPROP': ['Godrej Properties', 'GODREJPROP'],
  'OBEROIRLTY': ['Oberoi Realty', 'OBEROIRLTY'],
  'PRESTIGE': ['Prestige Estates', 'PRESTIGE'],

  // Metals / Mining
  'NMDC': ['NMDC', 'NMDC Ltd'],
  'NATIONALUM': ['NALCO', 'National Aluminium', 'NATIONALUM'],

  // Telecom
  'IDEA': ['Vodafone Idea', 'Vi Telecom', 'IDEA'],
  'OIL': ['Oil India', 'Oil India Limited', 'Oil India Ltd'],

  // Others
  'KALYANKJIL': ['Kalyan Jewellers', 'KALYANKJIL', 'KALYANJWLR'],
  'PCJEWELLER': ['PC Jeweller', 'PCJEWELLER'],
  'DEEPIND': ['Deep Industries', 'DEEPIND'],
  'SWANDEF': ['Swan Defence', 'SWANDEF', 'SWANDHI'],
  'PRIMEFOCUS': ['Prime Focus', 'PRIMEFOCUS'],
  'SMARTWORKS': ['Smartworks', 'SMARTWORKS'],
  'POWERICA': ['Powerica', 'POWERICA'],
  'JUBLFOOD': ['Jubilant FoodWorks', 'Jubilant', 'JUBLFOOD'],

  // Indices (for news matching)
  'NIFTY': ['Nifty', 'Nifty 50', 'Nifty50'],
  'SENSEX': ['Sensex', 'BSE Sensex', 'S&P BSE Sensex'],
  'BANKNIFTY': ['Bank Nifty', 'Nifty Bank', 'BankNifty'],
};

const AMBIGUOUS = new Set([
  'reliance', 'titan', 'apollo', 'hero', 'eternal', 'trent', 'larsen', 'britannia',
  'union bank', 'power grid', 'indian oil', 'eicher', 'idea', 'vi', 'oil', 'yes',
  'fact', 'page', 'star', 'force', 'delta', 'route', 'rain', 'swan', 'blue', 'fine',
  'metro', 'prime', 'clean', 'campus', 'data', 'team', 'just', 'home', 'care', 'time',
  'tube', 'solar', 'power', 'bank', 'gas', 'gold', 'steel', 'sugar', 'hotel', 'energy',
  'global', 'national', 'indian', 'united', 'central', 'federal', 'general', 'capital',
  'credit', 'health', 'media', 'cloud', 'max', 'sun', 'sky', 'air', 'top', 'new', 'one',
  'west', 'east', 'first', 'quick', 'city', 'future', 'green', 'tech', 'net', 'link',
  'line', 'plus', 'pro', 'red', 'sea', 'way', 'key', 'big', 'best', 'all', 'two', 'volt',
  'silver', 'persistent', 'jubilant', 'prestige', 'oberoi', 'kalyan',
]);
const GENERIC_SINGLE_WORDS = new Set([
  'oil', 'bank', 'gas', 'power', 'solar', 'star', 'force', 'delta', 'route', 'page',
  'tube', 'time', 'rain', 'swan', 'blue', 'fine', 'volt', 'gold', 'silver', 'steel',
  'sugar', 'hotel', 'metro', 'first', 'prime', 'clean', 'campus', 'data', 'quick',
  'team', 'just', 'home', 'care', 'city', 'west', 'east', 'central', 'federal',
  'indian', 'national', 'united', 'global', 'green', 'future', 'general', 'capital',
  'credit', 'energy', 'health', 'media', 'tech', 'cloud', 'net', 'link', 'line',
  'plus', 'max', 'pro', 'one', 'two', 'red', 'sun', 'sky', 'air', 'sea', 'way',
  'key', 'top', 'new', 'all', 'big', 'best', 'idea', 'yes', 'fact', 'life', 'core',
  'care', 'smart', 'value', 'trust', 'equity', 'asset', 'finance', 'infra', 'auto',
  'pharma', 'chem', 'textile', 'cement', 'metal', 'mining', 'retail', 'foods', 'agro',
]);
const FINANCE_CONTEXT = /\b(shares?|stocks?|NSE|BSE|Nifty|Sensex|Ltd|Limited|Q[1-4]|FY\s?\d{2}|earnings|dividend|IPO|market cap|brokerage|target price|stake|results|profit|revenue|crore|Rs\.?|investors?|analysts?)\b|₹/i;
const NOT_FOLLOWED_BY: Record<string, RegExp> = {
  apollo: /^\s+(Global|Management|Tyres?|Group|Hospitality)\b/i,
  hero: /^\s+(Group|Honda|Wars)\b/i,
  eternal: /^\s+(Sunshine|Love|City)\b/i,
  oil: /^\s+(prices?|refiner|refineries|barrel|crude|field|tanker|supply|output|demand|market|imports?|exports?|sanctions?|war|crisis|shock|gas)\b/i,
  mahindra: /^\s+(Bank|Manulife|Finance|Financial|Holidays|Logistics|Lifespace|CIE|EPC|Asset|Mutual|Rural|Home|Housing|Insurance|Aerospace|Sust)\b/i,
};
const NOT_PRECEDED_BY: Record<string, RegExp> = {
  mahindra: /\b(Tech|Kotak|Club)\s+$/i,
};
const LEGACY_SYMBOL_MAP: Record<string, string> = {
  KALYANJWLR: 'KALYANKJIL',
  MAZAGON: 'MAZDOCK',
  ZOMATO: 'ETERNAL',
  BAJFINSV: 'BAJAJFINSV',
  SWANDHI: 'SWANDEF',
};

export function canonicalizeSymbol(sym: string): string {
  const clean = String(sym || '').replace(/^NSE:/i, '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
  return LEGACY_SYMBOL_MAP[clean] || clean;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DYNAMIC_STOCKS = new Map<string, StockMetadata>();
const DYNAMIC_MAP: Record<string, string[]> = { ...COMPANY_MAP };

export function registerStocks(stocks: Record<string, StockMetadata>): void {
  if (!stocks || typeof stocks !== 'object') return;
  for (const [sym, stock] of Object.entries(stocks)) {
    const symbol = sym.toUpperCase();
    DYNAMIC_STOCKS.set(symbol, stock);
    if (!DYNAMIC_MAP[symbol]) {
      const fullName = (stock.name || '').trim();
      const cleanName = fullName
        .replace(/\s+(Limited|Ltd\.?|Corporation|Corp\.?)\b/gi, '')
        .trim();
      const aliases: string[] = [];
      if (fullName && fullName.length >= 4) aliases.push(fullName);
      if (
        cleanName &&
        cleanName !== fullName &&
        cleanName.length >= 5 &&
        !GENERIC_SINGLE_WORDS.has(cleanName.toLowerCase())
      ) {
        aliases.push(cleanName);
      }
      // Only include raw ticker symbol if it is not a generic English word
      if (symbol.length >= 3 && !GENERIC_SINGLE_WORDS.has(symbol.toLowerCase())) {
        aliases.push(symbol);
      }
      if (aliases.length > 0) {
        DYNAMIC_MAP[symbol] = Array.from(new Set(aliases));
      }
    }
  }
}

function matchesSymbolAliases(text: string, hasContext: boolean, symbol: string): boolean {
  const aliases = DYNAMIC_MAP[symbol];
  if (!aliases || aliases.length === 0) return false;
  for (const alias of aliases) {
    if (!alias || alias.length < 2) continue;
    const lower = alias.toLowerCase();
    const ambiguous = AMBIGUOUS.has(lower);
    const shortAlias = alias.length <= 4;
    const caseSensitive = ambiguous || shortAlias;
    const body = escapeRe(alias);
    const flags = caseSensitive ? 'g' : 'gi';
    const re = new RegExp(`(?<![\\w&])${body}(?![\\w&])`, flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (ambiguous && !hasContext) continue;
      const badAfter = NOT_FOLLOWED_BY[lower];
      if (badAfter && badAfter.test(text.slice(m.index + m[0].length))) continue;
      const badBefore = NOT_PRECEDED_BY[lower];
      if (badBefore && badBefore.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
      return true;
    }
  }
  return false;
}

/**
 * Re-validate persisted company symbols against tightened matching rules.
 * Runs in O(k) where k is the small number of stored tags on the article.
 */
export function validateStoredCompanies(text: string, storedSymbols: string[], sourceId?: string, articleId?: string): string[] {
  if (!Array.isArray(storedSymbols) || storedSymbols.length === 0) return [];
  const normalized = Array.from(new Set(storedSymbols.map(s => canonicalizeSymbol(s)).filter(Boolean)));
  if (sourceId && sourceId.startsWith('company-')) return normalized;
  if (articleId && articleId.startsWith('gn-company-')) return normalized;
  if (!text) return normalized;
  const hasContext = FINANCE_CONTEXT.test(text);
  return normalized.filter(sym => {
    if (!DYNAMIC_MAP[sym]) return true;
    return matchesSymbolAliases(text, hasContext, sym);
  });
}

/**
 * Match company mentions in text against the company map.
 * Returns array of matched symbols.
 */
export function matchCompanies(text: string): string[] {
  if (!text) return [];
  const matched = new Set<string>();
  const hasContext = FINANCE_CONTEXT.test(text);

  for (const symbol of Object.keys(DYNAMIC_MAP)) {
    if (matchesSymbolAliases(text, hasContext, symbol)) {
      matched.add(symbol);
    }
  }
  return Array.from(matched);
}

export function getCompanyName(symbol: string): string {
  const s = symbol?.toUpperCase();
  const dynamic = DYNAMIC_STOCKS.get(s);
  if (dynamic?.name) return dynamic.name;
  const aliases = COMPANY_MAP[s] || DYNAMIC_MAP[s];
  return aliases ? aliases[0] : (symbol || '');
}

export function getAllCompanies(): StockMetadata[] {
  const symbols = Array.from(new Set([...Object.keys(COMPANY_MAP), ...DYNAMIC_STOCKS.keys()]));
  return symbols.map((symbol) => {
    const dyn = DYNAMIC_STOCKS.get(symbol);
    return {
      symbol,
      name: dyn?.name || getCompanyName(symbol),
      sector: dyn?.sector || 'Other',
      price: dyn?.price ?? null,
      change: dyn?.change ?? null,
      marketCap: dyn?.marketCap ?? null,
    };
  });
}

export { COMPANY_MAP };
