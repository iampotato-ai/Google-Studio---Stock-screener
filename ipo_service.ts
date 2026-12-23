import fs from 'fs';
import path from 'path';

const NSE_PAST_ISSUES_CACHE_TTL_MS = 15 * 60 * 1000;
let nsePastIssuesCache: { data: any[]; fetchedAt: number } | null = null;
let nsePastIssuesInFlight: Promise<any[]> | null = null;
let ipoIngestionInFlight: Promise<number> | null = null;

// Known NSE IPO bidding symbols whose post-listing trading ticker differs on NSE/BSE
const NSE_IPO_SYMBOL_ALIASES: Record<string, string> = {
  SAATVIK: 'SAATVIKGL',
  ARISINFRA: 'ARIS',
  LEAP: 'LEAPIND',
  AMIRCHAND: 'AEROPLANE'
};

// Avoid repeatedly probing not-yet-listed IPOs (e.g. closed yesterday) within 6 hours
const unlistedProbeCache = new Map<string, number>();
const UNLISTED_PROBE_TTL_MS = 6 * 60 * 60 * 1000;

function parseUpperIssuePrice(item: any): number | null {
  if (typeof item?.issuePrice === 'number' && Number.isFinite(item.issuePrice) && item.issuePrice > 0) {
    return item.issuePrice;
  }
  const rawPx = String(item?.issuePrice ?? '').trim();
  if (rawPx && rawPx !== '-') {
    const cleaned = rawPx.replace(/,/g, '').replace(/₹/g, '').trim();
    const parsed = parseFloat(cleaned);
    if (!isNaN(parsed) && Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  const rangeStr = String(item?.priceRange ?? '').trim();
  if (rangeStr && rangeStr !== '-') {
    const nums = (rangeStr.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || [])
      .map(n => parseFloat(n))
      .filter(n => !isNaN(n) && Number.isFinite(n) && n > 0);
    if (nums.length > 0) {
      return Math.max(...nums);
    }
  }
  return null;
}

function normalizeCompanyWords(name: string): string[] {
  const stopWords = new Set(['LIMITED', 'LTD', 'INDIA', 'PRIVATE', 'PVT', 'INC', 'CORP', 'THE', 'AND', 'OF', 'FOR', 'PROFIT', 'SOCIAL', 'ENTERPRISE', 'FPSE']);
  return String(name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !stopWords.has(w));
}

async function resolveListedIpoTicker(
  yahooFinance: any,
  rawCleanSymbol: string,
  companyName: string,
  minPeriodStr: string,
  excludeTickers: string[] = []
): Promise<{ ticker: string; exchange: 'NSE' | 'BSE'; quotes: any[]; firstTradeDate: string } | null> {
  if (!yahooFinance || typeof yahooFinance.chart !== 'function') return null;

  const baseSym = String(rawCleanSymbol || '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
  if (!baseSym) return null;

  const cacheKey = `${baseSym}|${minPeriodStr}`;
  const negativeTs = unlistedProbeCache.get(cacheKey);
  if (negativeTs && Date.now() - negativeTs < UNLISTED_PROBE_TTL_MS) {
    return null;
  }

  const excluded = new Set(excludeTickers.map(t => t.toUpperCase()));
  const candidates: Array<{ ticker: string; exchange: 'NSE' | 'BSE' }> = [];
  const seenCand = new Set<string>();
  const addCandidate = (sym: string, exch: 'NSE' | 'BSE') => {
    const clean = String(sym || '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
    if (!clean) return;
    const t = `${clean}.${exch === 'BSE' ? 'BO' : 'NS'}`;
    if (excluded.has(t) || seenCand.has(t)) return;
    seenCand.add(t);
    candidates.push({ ticker: t, exchange: exch });
  };

  const aliasSym = NSE_IPO_SYMBOL_ALIASES[baseSym];
  if (aliasSym) {
    addCandidate(aliasSym, 'NSE');
    addCandidate(aliasSym, 'BSE');
  }
  addCandidate(baseSym, 'NSE');
  addCandidate(baseSym, 'BSE');

  const tryChart = async (cand: { ticker: string; exchange: 'NSE' | 'BSE' }) => {
    try {
      const res: any = await yahooFinance.chart(cand.ticker, { period1: minPeriodStr, interval: '1d' }, { validateResult: false });
      const valid = (res?.quotes || []).filter((h: any) => h && h.close !== null && h.close !== undefined && Number(h.close) > 0);
      if (valid.length > 0) {
        const firstDateObj = valid[0].date instanceof Date ? valid[0].date : new Date(valid[0].date);
        const firstTradeDate = !isNaN(firstDateObj.getTime()) ? firstDateObj.toISOString().split('T')[0] : minPeriodStr;
        return { ticker: cand.ticker, exchange: cand.exchange, quotes: valid, firstTradeDate };
      }
    } catch (_) {
      // Ignore miss and try next candidate
    }
    return null;
  };

  for (const cand of candidates) {
    const hit = await tryChart(cand);
    if (hit) return hit;
  }

  // Dynamic fallback: search TradingView NSE/BSE symbol directory by company name
  const queryWords = normalizeCompanyWords(companyName);
  const searchQueries: string[] = [];
  if (queryWords.length >= 2) searchQueries.push(queryWords.slice(0, 3).join(' '));
  else if (queryWords.length === 1) searchQueries.push(queryWords[0]);
  if (baseSym.length >= 3) searchQueries.push(baseSym);

  const tvCandidates: Array<{ ticker: string; exchange: 'NSE' | 'BSE' }> = [];
  for (const qText of searchQueries) {
    try {
      const sr = await fetch(
        `https://symbol-search.tradingview.com/symbol_search/v3/?text=${encodeURIComponent(qText)}&exchange=NSE,BSE&lang=en&domain=production`,
        {
          headers: { 'Origin': 'https://www.tradingview.com', 'Referer': 'https://www.tradingview.com/' },
          signal: AbortSignal.timeout(4500)
        }
      );
      if (!sr.ok) continue;
      const json: any = await sr.json();
      const rows = Array.isArray(json?.symbols) ? json.symbols : [];
      // Filter to NSE/BSE stock matches whose description aligns with the company words
      const matched = rows.filter((s: any) => {
        const ex = String(s?.exchange || '').toUpperCase();
        if (ex !== 'NSE' && ex !== 'BSE') return false;
        const tp = String(s?.type || '').toLowerCase();
        if (tp && tp !== 'stock' && tp !== 'dr') return false;
        if (queryWords.length === 0) return true;
        const descUpper = String(s?.description || '').toUpperCase();
        const hitWords = queryWords.filter(w => descUpper.includes(w));
        return hitWords.length >= Math.min(2, queryWords.length);
      });
      // Prioritize NSE matches first, then BSE
      matched.sort((a: any, b: any) => {
        const aScore = String(a.exchange).toUpperCase() === 'NSE' ? 0 : 1;
        const bScore = String(b.exchange).toUpperCase() === 'NSE' ? 0 : 1;
        return aScore - bScore;
      });
      for (const m of matched.slice(0, 4)) {
        const mSym = String(m.symbol || '').replace(/[^A-Z0-9_-]/gi, '').toUpperCase();
        const mEx = String(m.exchange || '').toUpperCase() === 'BSE' ? 'BSE' : 'NSE';
        if (!mSym) continue;
        const t = `${mSym}.${mEx === 'BSE' ? 'BO' : 'NS'}`;
        if (!excluded.has(t) && !seenCand.has(t)) {
          seenCand.add(t);
          tvCandidates.push({ ticker: t, exchange: mEx });
        }
      }
      if (tvCandidates.length > 0) break;
    } catch (_) {
      // Non-blocking search error
    }
  }

  for (const cand of tvCandidates) {
    const hit = await tryChart(cand);
    if (hit) return hit;
  }

  unlistedProbeCache.set(cacheKey, Date.now());
  return null;
}

async function withIpoDbRetry<T>(prisma: any, fn: () => Promise<T>, maxRetries = 4, initialDelay = 400): Promise<T> {
  let lastErr: any;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      if (attempt < maxRetries) {
        try {
          if (typeof prisma?.$connect === 'function') {
            await prisma.$connect().catch(() => {});
          }
        } catch (_) {}
        await new Promise(r => setTimeout(r, initialDelay * attempt));
      }
    }
  }
  throw lastErr;
}

function readLocalIpoCache(): any[] {
  const backupPath = path.resolve(process.cwd(), 'nse_ipos.json');
  if (fs.existsSync(backupPath)) {
    try {
      const backupData = fs.readFileSync(backupPath, 'utf8');
      const parsed = JSON.parse(backupData);
      const arr = parsed.data || parsed;
      if (Array.isArray(arr) && arr.length > 0) {
        return arr;
      }
    } catch (_) {
      // Fall through to seed file
    }
  }

  const seedPath = path.resolve(process.cwd(), 'ipo_seed_filtered.json');
  if (fs.existsSync(seedPath)) {
    try {
      const seedData = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
      if (Array.isArray(seedData) && seedData.length > 0) {
        return seedData;
      }
    } catch (_) {
      // Ignore malformed seed
    }
  }

  return [];
}

async function fetchNsePastIssuesRaw(): Promise<any[]> {
  if (nsePastIssuesCache && Date.now() - nsePastIssuesCache.fetchedAt < NSE_PAST_ISSUES_CACHE_TTL_MS) {
    return nsePastIssuesCache.data;
  }
  if (nsePastIssuesInFlight) {
    return nsePastIssuesInFlight;
  }

  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  const apiUrl = 'https://www.nseindia.com/api/public-past-issues';
  const referer = 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo';

  const extractArray = (parsed: any): any[] => {
    const arr = parsed?.data || parsed;
    return Array.isArray(arr) ? arr : [];
  };

  const fetchLive = async (): Promise<any[]> => {
    // Attempt 1: Fast direct API request
    try {
      const res = await fetch(apiUrl, {
        headers: {
          'User-Agent': ua,
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': referer,
          'Sec-Fetch-Dest': 'empty',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Site': 'same-origin'
        },
        signal: AbortSignal.timeout(8000)
      });
      if (res.ok) {
        const arr = extractArray(await res.json());
        if (arr.length > 0) return arr;
      }
    } catch (_) {
      // Direct request timed out or was challenged by Akamai; proceed to cookie-warmed session fetch
    }

    // Attempt 2: Warm NSE session cookies first, then query API
    let cookieHeader = '';
    try {
      const homeRes = await fetch('https://www.nseindia.com/', {
        headers: {
          'User-Agent': ua,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9'
        },
        signal: AbortSignal.timeout(8000)
      });
      const setCookies = (homeRes.headers as any).getSetCookie ? (homeRes.headers as any).getSetCookie() : [];
      cookieHeader = Array.isArray(setCookies) && setCookies.length > 0
        ? setCookies.map((c: string) => c.split(';')[0]).join('; ')
        : (homeRes.headers.get('set-cookie') || '').split(',').map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
    } catch (_) {
      // Proceed even if homepage cookie warm-up timed out
    }

    const retryRes = await fetch(apiUrl, {
      headers: {
        'User-Agent': ua,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': referer,
        ...(cookieHeader ? { 'Cookie': cookieHeader } : {})
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!retryRes.ok) {
      throw new Error(`NSE public-past-issues returned status code ${retryRes.status}`);
    }
    return extractArray(await retryRes.json());
  };

  const fetchChittorgarhMainboardIpos = async (): Promise<any[]> => {
    const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
    const istYear = istNow.getUTCFullYear();
    const istMonth = istNow.getUTCMonth() + 1;
    const todayIso = istNow.toISOString().slice(0, 10);
    const fyStart = istMonth >= 4 ? istYear : istYear - 1;
    const fy = `${fyStart}-${String(fyStart + 1).slice(-2)}`;
    const url = `https://webnodejs.chittorgarh.com/cloud/report/data-read/82/1/${istMonth}/${istYear}/${fy}/0/mainboard/0?search=&v=18-29`;

    const monthAbbrs = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const formatDdMmmYyyy = (raw: unknown): string => {
      const ymd = String(raw ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
      const [yyyy, mm, dd] = ymd.split('-');
      const mIdx = parseInt(mm, 10) - 1;
      if (mIdx < 0 || mIdx > 11) return '';
      return `${dd}-${monthAbbrs[mIdx]}-${yyyy}`;
    };

    const res = await fetch(url, {
      headers: {
        'User-Agent': ua,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.chittorgarh.com/'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) {
      throw new Error(`Chittorgarh mainboard API returned status code ${res.status}`);
    }

    const parsed: any = await res.json();
    const rows = Array.isArray(parsed?.reportTableData) ? parsed.reportTableData : [];
    const mapped: any[] = [];

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const sym = String(row['~nse_symbol'] ?? '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
      if (!sym) continue;

      const listYmd = String(row['~ListingDate'] ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(listYmd) || listYmd > todayIso) continue;

      const rawCompanyHtml = String(row['Company'] ?? '');
      const anchorMatch = rawCompanyHtml.match(/<a[^>]*>([^<]+)<\/a>/i);
      const rawName = (anchorMatch ? anchorMatch[1] : rawCompanyHtml.replace(/<[^>]*>/g, ' '))
        .replace(/&amp;/gi, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\s+IPO$/i, '')
        .trim();
      const companyName = rawName
        ? (/\b(limited|ltd\.?)$/i.test(rawName) ? rawName : `${rawName} Limited`)
        : sym;

      const priceRaw = String(row['Issue Price (Rs.)'] ?? '').trim();
      const numMatches = priceRaw.match(/\d+(?:\.\d+)?/g);
      const upperPrice = numMatches && numMatches.length > 0 ? numMatches[numMatches.length - 1] : '';

      mapped.push({
        symbol: sym,
        companyName,
        company: companyName,
        securityType: 'Equity',
        issueType: 'Bookbuilding',
        ipoStartDate: formatDdMmmYyyy(row['~Issue_Open_Date']),
        ipoEndDate: formatDdMmmYyyy(row['~IssueCloseDate']),
        listingDate: formatDdMmmYyyy(listYmd),
        issuePrice: upperPrice,
        priceRange: priceRaw || upperPrice,
        series: 'EQ',
        exchange: 'NSE',
        bseCode: row['~bse_script_code'] ? String(row['~bse_script_code']).trim() : ''
      });
    }

    return mapped;
  };

  nsePastIssuesInFlight = (async () => {
    try {
      const liveArr = await fetchLive();
      if (liveArr.length > 0) {
        nsePastIssuesCache = { data: liveArr, fetchedAt: Date.now() };
        try {
          const backupPath = path.resolve(process.cwd(), 'nse_ipos.json');
          fs.writeFileSync(backupPath, JSON.stringify({ data: liveArr }, null, 2), 'utf8');
        } catch (_) {
          // Best-effort disk cache update
        }
        return liveArr;
      }
    } catch (_) {
      // Handled smoothly via secondary live feed and local cache fallback below
    }

    const cached = readLocalIpoCache();

    // Secondary live source (bypasses Akamai 403 blocks on nseindia.com from cloud IPs)
    try {
      const chittorgarhArr = await fetchChittorgarhMainboardIpos();
      if (chittorgarhArr.length > 0) {
        const seen = new Set<string>();
        const merged: any[] = [];
        for (const item of [...chittorgarhArr, ...cached]) {
          if (!item || typeof item !== 'object') continue;
          const key = String(item.symbol ?? item.ticker ?? '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
          if (!key) continue;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(item);
        }
        console.log(`[IPO] Live NSE feed unavailable; synced ${chittorgarhArr.length} listed mainboard IPOs via Chittorgarh fallback (merged total: ${merged.length}).`);
        nsePastIssuesCache = { data: merged, fetchedAt: Date.now() };
        try {
          const backupPath = path.resolve(process.cwd(), 'nse_ipos.json');
          fs.writeFileSync(backupPath, JSON.stringify({ data: merged }, null, 2), 'utf8');
        } catch (_) {
          // Best-effort disk cache update
        }
        return merged;
      }
    } catch (fallbackErr: any) {
      console.warn(`[IPO] Chittorgarh fallback failed: ${fallbackErr?.message || fallbackErr}`);
    }

    if (cached.length > 0) {
      console.log(`[IPO] Using local NSE IPO cache (${cached.length} issues) while live feeds are unavailable.`);
      nsePastIssuesCache = { data: cached, fetchedAt: Date.now() - Math.floor(NSE_PAST_ISSUES_CACHE_TTL_MS * 0.75) };
      return cached;
    }

    console.log('[IPO] Live NSE past issues unavailable and no local cache found.');
    return [];
  })().finally(() => {
    nsePastIssuesInFlight = null;
  });

  return nsePastIssuesInFlight;
}

export async function ingestLiveIposFromNse(prisma: any, yahooFinance?: any): Promise<number> {
  if (ipoIngestionInFlight) {
    return ipoIngestionInFlight;
  }

  ipoIngestionInFlight = (async (): Promise<number> => {
    try {
      console.log('[IPO] Fetching live past issues from NSE...');
      const rawItems = await fetchNsePastIssuesRaw();
      console.log(`[IPO] Fetched ${rawItems.length} raw past issues from NSE.`);
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return 0;
      }

      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 548); // 18 months ago

      const months: Record<string, string> = {
        JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
        JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
      };

      const parseNseDate = (rawStr: string): string => {
        const s = String(rawStr || '').trim();
        if (!s || s === '-' || !s.includes('-')) return '';
        const parts = s.split('-');
        if (parts.length !== 3) return '';
        if (parts[0].length === 4) return s;
        const [day, mon, year] = parts;
        const monNum = months[mon.toUpperCase()] || mon.padStart(2, '0');
        if (parseInt(monNum, 10) >= 1 && parseInt(monNum, 10) <= 12) {
          return `${year}-${monNum}-${day.padStart(2, '0')}`;
        }
        return '';
      };

      // Pre-load existing listings once so we avoid hundreds of sequential findUnique roundtrips
      const existingRows: Array<{ ticker: string; issuePrice: number | null; listingDate: string; companyName?: string | null }> =
        await withIpoDbRetry(prisma, () =>
          prisma.ipoListing.findMany({
            select: { ticker: true, issuePrice: true, listingDate: true, companyName: true }
          })
        );
      const existingMap = new Map(existingRows.map(r => [r.ticker, r]));
      const existingByCleanSym = new Map<string, { ticker: string; issuePrice: number | null; listingDate: string }>();
      const existingByCompanyDate = new Map<string, { ticker: string; issuePrice: number | null; listingDate: string }>();
      for (const r of existingRows) {
        const clean = r.ticker.replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
        if (clean) existingByCleanSym.set(clean, r);
        const coKey = `${String(r.companyName || '').toUpperCase().replace(/[^A-Z0-9]/g, '')}|${r.listingDate}`;
        if (r.companyName && r.listingDate) existingByCompanyDate.set(coKey, r);
      }
      const seenTickers = new Set<string>();

      let ingestedCount = 0;

      for (const item of rawItems) {
        if (!item || typeof item !== 'object') continue;

        // Skip SME listings and non-equity issues (live NSE returns securityType="Equity", legacy backup uses "EQ")
        const rawSymbol = String(item.symbol ?? item.ticker ?? '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
        if (!rawSymbol) continue;

        const series = String(item.series ?? 'EQ').toUpperCase().trim();
        const exchangeRaw = String(item.exchange ?? 'NSE').toUpperCase().trim();
        const securityType = String(item.securityType ?? '').toUpperCase().trim();
        const companyName = String(item.companyName ?? item.company ?? rawSymbol).trim() || rawSymbol;

        if (
          series.includes('SME') ||
          exchangeRaw.includes('SME') ||
          securityType.includes('SME') ||
          companyName.toUpperCase().includes('SME')
        ) {
          continue;
        }

        const allowedSecurityTypes = new Set(['', 'EQ', 'EQUITY']);
        if (!allowedSecurityTypes.has(securityType)) {
          continue;
        }

        const canonicalSym = NSE_IPO_SYMBOL_ALIASES[rawSymbol] || rawSymbol;
        const endFormatted = parseNseDate(String(item.ipoEndDate ?? ''));
        let formattedDate = parseNseDate(String(item.listingDate ?? item.ListingDate ?? ''));
        let resolvedExchange: 'NSE' | 'BSE' = 'NSE';
        let resolvedTicker = `${canonicalSym}.NS`;

        // Reuse an already-resolved ticker (e.g. .BO or dynamically resolved NSE symbol) if present
        const matchedExistingBySym = existingByCleanSym.get(canonicalSym);
        if (matchedExistingBySym) {
          resolvedTicker = matchedExistingBySym.ticker;
          resolvedExchange = matchedExistingBySym.ticker.endsWith('.BO') ? 'BSE' : 'NSE';
        }

        if (formattedDate) {
          const lDate = new Date(formattedDate);
          if (isNaN(lDate.getTime())) continue;
          if (lDate < cutoff) continue;

          // Skip subsequent tranche / partly-paid / conversion listings whose IPO closed > 90 days before listingDate (e.g. OLAPP)
          if (endFormatted) {
            const endDate = new Date(endFormatted);
            if (!isNaN(endDate.getTime())) {
              const diffDays = (lDate.getTime() - endDate.getTime()) / (1000 * 3600 * 24);
              if (diffDays > 90) continue;
            }
          }

          const coKey = `${companyName.toUpperCase().replace(/[^A-Z0-9]/g, '')}|${formattedDate}`;
          const matchedCo = existingByCompanyDate.get(coKey);
          if (matchedCo) {
            resolvedTicker = matchedCo.ticker;
            resolvedExchange = matchedCo.ticker.endsWith('.BO') ? 'BSE' : 'NSE';
          }
        } else {
          // NSE returns listingDate="-" for BSE-only mainboard IPOs (e.g. NSE, NSDL) and occasional NSE listings (e.g. MOMSBELIEF).
          // Probe Yahoo Finance / TradingView when ipoEndDate closed >= 2 days ago within our 18-month window.
          if (!endFormatted || !yahooFinance) continue;
          const endDate = new Date(endFormatted);
          if (isNaN(endDate.getTime()) || endDate < cutoff) continue;
          const daysSinceClose = (Date.now() - endDate.getTime()) / (1000 * 3600 * 24);
          if (daysSinceClose < 2) continue;

          if (matchedExistingBySym && matchedExistingBySym.listingDate) {
            formattedDate = matchedExistingBySym.listingDate;
          } else {
            const resolved = await resolveListedIpoTicker(yahooFinance, canonicalSym, companyName, endFormatted);
            if (!resolved) continue;
            const firstDate = new Date(resolved.firstTradeDate);
            if (isNaN(firstDate.getTime()) || firstDate < cutoff) continue;
            // Ensure first bar isn't an unrelated pre-IPO placeholder > 90d after close
            if ((firstDate.getTime() - endDate.getTime()) / (1000 * 3600 * 24) > 90) continue;
            formattedDate = resolved.firstTradeDate;
            resolvedTicker = resolved.ticker;
            resolvedExchange = resolved.exchange;
          }
        }

        if (seenTickers.has(resolvedTicker)) continue;
        seenTickers.add(resolvedTicker);

        const issuePrice = parseUpperIssuePrice(item);
        const inferredSector = inferSectorFromCompanyName(companyName, item.sector);
        const existing = existingMap.get(resolvedTicker);

        try {
          if (!existing) {
            await withIpoDbRetry(prisma, () =>
              prisma.ipoListing.upsert({
                where: { ticker: resolvedTicker },
                create: {
                  ticker: resolvedTicker,
                  companyName,
                  listingDate: formattedDate,
                  issuePrice,
                  exchange: resolvedExchange,
                  sector: inferredSector
                },
                update: {
                  ...(issuePrice !== null ? { issuePrice } : {}),
                  ...(formattedDate ? { listingDate: formattedDate } : {}),
                  exchange: resolvedExchange
                }
              })
            );
            const rec = { ticker: resolvedTicker, issuePrice, listingDate: formattedDate, companyName };
            existingMap.set(resolvedTicker, rec);
            existingByCleanSym.set(canonicalSym, rec);
            ingestedCount++;
            console.log(`[IPO] Ingested new IPO: ${resolvedTicker} (${companyName}) on ${resolvedExchange} listed on ${formattedDate}`);
          } else if ((existing.issuePrice === null && issuePrice !== null) || existing.listingDate !== formattedDate) {
            await withIpoDbRetry(prisma, () =>
              prisma.ipoListing.update({
                where: { ticker: resolvedTicker },
                data: {
                  ...(existing.issuePrice === null && issuePrice !== null ? { issuePrice } : {}),
                  ...(formattedDate && existing.listingDate !== formattedDate ? { listingDate: formattedDate } : {})
                }
              })
            );
            existingMap.set(resolvedTicker, {
              ticker: resolvedTicker,
              issuePrice: existing.issuePrice ?? issuePrice,
              listingDate: formattedDate || existing.listingDate,
              companyName
            });
          }
        } catch (rowErr: any) {
          console.warn(`[IPO] Deferred upsert for ${resolvedTicker}:`, rowErr?.message || rowErr);
        }
      }

      console.log(`[IPO] Ingestion complete. Ingested ${ingestedCount} new listings.`);
      return ingestedCount;
    } catch (err: any) {
      console.warn('[IPO] Live NSE past issues ingestion deferred:', err?.message || err);
      return 0;
    }
  })().finally(() => {
    ipoIngestionInFlight = null;
  });

  return ipoIngestionInFlight;
}

export function normalizeIpoSector(existingSector?: string | null, companyName?: string): string {
  const raw = String(existingSector || '').trim();
  if (raw && raw.toLowerCase() !== 'general' && raw !== '-') {
    const low = raw.toLowerCase();
    if (/^(it|information technology|technology|technology services|software|electronic technology|it services)$/.test(low)) return 'IT';
    if (/^(power & energy|energy|power|utilities|energy minerals|oil & gas|renewable energy)$/.test(low)) return 'Energy';
    if (/^(auto|automobile|automobiles|auto & ancillaries|automotive)$/.test(low)) return 'Auto';
    if (/^(realty & infra|infrastructure|realty|real estate|construction|infra)$/.test(low)) return 'Infrastructure';
    if (/^(consumer goods|consumer|consumer durables|consumer non-durables|consumer services|retail trade|fmcg|consumer staples|consumer discretionary)$/.test(low)) return 'Consumer';
    if (/^(industrial|industrials|industrial services|process industries|producer manufacturing|manufacturing)$/.test(low)) return 'Industrials';
    if (/^(financial services|finance|financials|banking|banks|bfsi)$/.test(low)) return 'Financial Services';
    if (/^(healthcare|health technology|health services|pharma|pharmaceuticals)$/.test(low)) return 'Healthcare';
    if (/^(capital goods|engineering)$/.test(low)) return 'Capital Goods';
    if (/^(chemicals|specialty chemicals)$/.test(low)) return 'Chemicals';
    if (/^(metals|metals & mining|non-energy minerals|steel)$/.test(low)) return 'Metals';
    if (/^(logistics & services|transportation|logistics|commercial services|distribution services)$/.test(low)) return 'Logistics & Services';
    if (/^(communications|telecom|telecommunications|media|telecom & media)$/.test(low)) return 'Telecom & Media';
    return raw;
  }
  return inferSectorFromCompanyName(companyName || '', null);
}

export function computeRobustAvgVol(vols: number[]): number {
  const clean = vols.filter(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (clean.length === 0) return 0;
  if (clean.length < 5) {
    return clean.reduce((a, b) => a + b, 0) / clean.length;
  }
  const sorted = [...clean].sort((a, b) => a - b);
  const trim = Math.max(1, Math.floor(sorted.length * 0.15));
  const core = sorted.slice(trim, Math.max(trim + 1, sorted.length - trim));
  return core.reduce((a, b) => a + b, 0) / core.length;
}

export function inferSectorFromCompanyName(companyName: string, existingSector?: string | null): string {
  if (existingSector && existingSector !== 'General' && existingSector !== '-') {
    return normalizeIpoSector(existingSector, companyName);
  }
  const name = (companyName || '').toUpperCase();
  if (/BANK|FINANC|FINTECH|CAPITAL|CREDIT|INSUR|MUTUAL|HOUSING|WEALTH|BROK|INVEST|LEASING/.test(name)) return 'Financial Services';
  if (/PHARMA|HEALTH|MEDI|HOSPITAL|LIFE|BIO|NUTRI|DIAGNOST|CLINIC|CURE|DRUG/.test(name)) return 'Healthcare';
  if (/TECH|SOFT|INFO|DIGITAL|SYSTEM|DATA|CYBER|CLOUD|AI |COMPUT|NET|E-COM/.test(name)) return 'IT';
  if (/SOLAR|GREEN|RENEW|POWER|ENERGY|WIND|HYDRO|ELECTR|GAS|OIL|PETRO/.test(name)) return 'Energy';
  if (/AUTO|MOBILITY|MOTOR|TYRE|VEHICLE|EV |FORGE|GEAR|AXLE/.test(name)) return 'Auto';
  if (/INFRA|CONSTRUCT|EPC|BUILD|REALTY|ESTATE|RUNWAL|HOUS|CEMENT|ROAD|BRIDGE|WATERWAYS/.test(name)) return 'Infrastructure';
  if (/CABLE|WIRE|ENGIN|HEAVY|MACHIN|INDUS|TOOL|METAL|STEEL|ALUMIN|COPPER|ALLOY|CAST|VALVE|PUMP/.test(name)) return 'Capital Goods';
  if (/CHEM|AGRO|FERTIL|PESTICID|POLY|PLAST|RUBBER|RESIN|DYE|SPEC/.test(name)) return 'Chemicals';
  if (/JEWEL|GOLD|RETAIL|CONSUM|FOOD|BEVERAG|HOTEL|HOSPITALITY|TOURISM|LEISURE|SPINTEX|TEXTIL|APPAREL|GARMENT|PACKAG|PAPER|WOOD|FURNIT/.test(name)) return 'Consumer';
  if (/LOGIST|CARGO|TRANS|SHIP|PORT|AVIAT|SUPPLY|WAREHOUS/.test(name)) return 'Logistics & Services';
  return 'Industrials';
}

export async function checkAndSeedIPOs(prisma: any) {
  const withDbRetry = async <T>(fn: () => Promise<T>, maxRetries = 5, initialDelay = 1000): Promise<T> => {
    let lastErr: any;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        lastErr = err;
        if (attempt < maxRetries) {
          console.warn(`[IPO] Database connection pending during seeding (attempt ${attempt}/${maxRetries}). Retrying in ${initialDelay * attempt}ms...`);
          try {
            if (typeof prisma?.$connect === 'function') {
              await prisma.$connect().catch(() => {});
            }
          } catch (_) {}
          await new Promise(r => setTimeout(r, initialDelay * attempt));
        }
      }
    }
    throw lastErr;
  };

  try {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - 548); // Strict 18-month mainboard window
    const cutoffStr = cutoffDate.toISOString().split('T')[0];

    // Prune any legacy (>18M) or SME entries from both tables
    await withDbRetry(() => prisma.ipoMetricsCache.deleteMany({
      where: {
        OR: [
          { listingDate: { lt: cutoffStr } },
          { exchange: { contains: 'SME' } },
          { companyName: { contains: 'SME' } }
        ]
      }
    })).catch(() => {});

    await withDbRetry(() => prisma.ipoListing.deleteMany({
      where: {
        OR: [
          { listingDate: { lt: cutoffStr } },
          { exchange: { contains: 'SME' } },
          { companyName: { contains: 'SME' } }
        ]
      }
    })).catch(() => {});

    const seedPath = path.resolve(process.cwd(), 'ipo_seed_filtered.json');
    if (fs.existsSync(seedPath)) {
      const rawSeedData = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
      const seedData = rawSeedData
        .filter((s: any) => s.listingDate && s.listingDate >= cutoffStr && !String(s.exchange || '').toUpperCase().includes('SME') && !String(s.companyName || '').toUpperCase().includes('SME'))
        .map((s: any) => ({
          ...s,
          sector: inferSectorFromCompanyName(s.companyName, s.sector)
        }));

      const currentCount = await withDbRetry(() => prisma.ipoListing.count());

      if (currentCount < seedData.length) {
        console.log(`[IPO] Data seeding needed (Current count: ${currentCount}, Target 18M mainboard: ${seedData.length}). Seeding...`);
        for (let i = 0; i < seedData.length; i += 50) {
          const batch = seedData.slice(i, i + 50);
          await withDbRetry(() => prisma.ipoListing.createMany({
            data: batch,
            skipDuplicates: true
          }));
        }
        console.log(`[IPO] Successfully seeded ${seedData.length} clean 18M mainboard IPO listings.`);
      } else {
        console.log(`[IPO] Already has ${currentCount} clean 18M IPO listings.`);
      }
    }
  } catch (err: any) {
    console.warn('[IPO] checkAndSeedIPOs deferred - database connection could not be established:', err?.message || err);
  }
}

export async function refreshIpoMetrics(prisma: any, yahooFinance: any) {
  console.log("[IPO] Refreshing IPO metrics...");
  const withDbRetry = async <T>(fn: () => Promise<T>, maxRetries = 4, initialDelay = 300): Promise<T> => {
    let lastErr: any;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        lastErr = err;
        if (attempt < maxRetries) {
          await new Promise(r => setTimeout(r, initialDelay * attempt));
        }
      }
    }
    throw lastErr;
  };

  try {
    await ingestLiveIposFromNse(prisma, yahooFinance);
  } catch (ingestErr: any) {
    console.error("[IPO] Failed to ingest live IPOs during refresh:", ingestErr.message);
  }

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 548);
  const cutoffStr = cutoffDate.toISOString().split('T')[0];

  // Prune any listings older than 18 months before refreshing
  await withDbRetry(() => prisma.ipoMetricsCache.deleteMany({ where: { listingDate: { lt: cutoffStr } } })).catch(() => {});
  await withDbRetry(() => prisma.ipoListing.deleteMany({ where: { listingDate: { lt: cutoffStr } } })).catch(() => {});

  const listings: any[] = (await withDbRetry(() => prisma.ipoListing.findMany({
    where: { listingDate: { gte: cutoffStr } },
    orderBy: { listingDate: 'desc' }
  })).catch(() => [] as any[])) as any[];
  
  for (const listing of listings) {
    const today = new Date();
    const listDate = new Date(listing.listingDate);
    const daysSinceListing = Math.max(1, Math.floor((today.getTime() - listDate.getTime()) / (1000 * 3600 * 24)));
    if (daysSinceListing > 548) continue;

    let activeListing = listing;
    try {
      let fromStr;
      if (daysSinceListing > 365) {
          fromStr = new Date(today.getTime() - 365 * 24 * 3600 * 1000).toISOString().split('T')[0];
      } else {
          fromStr = new Date(listDate.getTime() - 10 * 24 * 3600 * 1000).toISOString().split('T')[0];
      }
      
      let chartResult: any = null;
      let chartErrLast: any = null;
      let retries = 0;
      while (retries < 2) {
        try {
          chartResult = await yahooFinance.chart(activeListing.ticker, { period1: fromStr, interval: '1d' });
          chartErrLast = null;
          break;
        } catch (chartErr: any) {
          chartErrLast = chartErr;
          retries++;
          if (retries < 2) {
            await new Promise(r => setTimeout(r, 400));
          }
        }
      }

      let history = chartResult?.quotes || [];
      let validQuotes = history.filter((h: any) => h && h.close !== null && h.close !== undefined && h.close > 0);

      // Try .BO fallback and TradingView/alias ticker resolution before giving up on a listing
      if (validQuotes.length === 0) {
        const cleanRaw = String(activeListing.ticker || '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
        const resolved = await resolveListedIpoTicker(yahooFinance, cleanRaw, activeListing.companyName || cleanRaw, fromStr, [activeListing.ticker]);
        if (resolved && resolved.quotes.length > 0) {
          const oldTicker = activeListing.ticker;
          if (resolved.ticker !== oldTicker) {
            try {
              await withDbRetry(() => prisma.ipoMetricsCache.deleteMany({ where: { ticker: oldTicker } })).catch(() => {});
              await withDbRetry(() => prisma.ipoListing.deleteMany({ where: { ticker: oldTicker } })).catch(() => {});
              await withDbRetry(() => prisma.ipoListing.upsert({
                where: { ticker: resolved.ticker },
                create: {
                  ticker: resolved.ticker,
                  companyName: activeListing.companyName,
                  listingDate: activeListing.listingDate,
                  issuePrice: activeListing.issuePrice,
                  listingClose: activeListing.listingClose,
                  exchange: resolved.exchange,
                  sector: activeListing.sector
                },
                update: {
                  exchange: resolved.exchange
                }
              }));
              console.log(`[IPO] Resolved ${oldTicker} -> ${resolved.ticker} (${resolved.exchange})`);
              activeListing = { ...activeListing, ticker: resolved.ticker, exchange: resolved.exchange };
            } catch (_) {}
          }
          validQuotes = resolved.quotes;
          chartErrLast = null;
        } else if (chartErrLast) {
          throw chartErrLast;
        }
      }

      if (validQuotes.length === 0) {
        // Seed initial cache row for brand-new listings so they appear immediately even if Yahoo Finance lags Day-0/1
        if (daysSinceListing <= 14 && activeListing.issuePrice && activeListing.issuePrice > 0) {
          const cleanSector = inferSectorFromCompanyName(activeListing.companyName, activeListing.sector);
          const initPrice = Number(activeListing.listingClose || activeListing.issuePrice);
          await withDbRetry(() => prisma.ipoMetricsCache.upsert({
            where: { ticker: activeListing.ticker },
            update: { companyName: activeListing.companyName, sector: cleanSector, daysSinceListing, cachedAt: new Date() },
            create: {
              ticker: activeListing.ticker,
              companyName: activeListing.companyName,
              listingDate: activeListing.listingDate,
              exchange: activeListing.exchange || 'NSE',
              sector: cleanSector,
              issuePrice: activeListing.issuePrice,
              listingClose: initPrice,
              listingGainPct: 0,
              currentVsIssuePct: 0,
              currentVsListingPct: 0,
              daysSinceListing,
              rvolRatio: 1.0,
              aboveListingHigh: 0,
              drawdownFromAth: 0,
              swingScore: 5,
              patternName: 'None',
              momentumPhase: 'STABLE',
              currentPrice: initPrice,
              volume: 0,
              changePct: 0,
              dayLow: initPrice,
              dayHigh: initPrice,
              isBlueBar: 0,
              isGreenBar: 0,
              isOrangeBar: 0,
              cachedAt: new Date()
            }
          }));
        }
        continue;
      }

      const closes = validQuotes.map((h: any) => h.close);
      const volumes = validQuotes.map((h: any) => h.volume).filter((v: any) => v !== undefined && v > 0);
      const isUltraFresh = daysSinceListing < 7 || validQuotes.length < 5;

      // Sync recent Yahoo Finance OHLCV candles into DailyBar (skipDuplicates preserves existing Bhavcopy deliveryPct rows)
      try {
        const cleanSym = String(activeListing.ticker || '').replace(/\.NS$/i, '').replace(/\.BO$/i, '').trim().toUpperCase();
        const exch = activeListing.exchange || 'NSE';
        if (cleanSym && validQuotes.length > 0) {
          const recentSlice = validQuotes.slice(-35);
          const barRows: any[] = [];
          for (let qi = 0; qi < recentSlice.length; qi++) {
            const q = recentSlice[qi];
            if (!q?.date || !Number.isFinite(Number(q.close)) || Number(q.close) <= 0) continue;
            const dObj = q.date instanceof Date ? q.date : new Date(q.date);
            if (isNaN(dObj.getTime())) continue;
            const tradeDate = dObj.toISOString().split('T')[0];
            const c = parseFloat(Number(q.close).toFixed(2));
            const o = Number.isFinite(Number(q.open)) && Number(q.open) > 0 ? parseFloat(Number(q.open).toFixed(2)) : c;
            const hi = Number.isFinite(Number(q.high)) && Number(q.high) > 0 ? parseFloat(Math.max(Number(q.high), c, o).toFixed(2)) : Math.max(c, o);
            const lo = Number.isFinite(Number(q.low)) && Number(q.low) > 0 ? parseFloat(Math.min(Number(q.low), c, o).toFixed(2)) : Math.min(c, o);
            const vol = Math.min(2147483647, Math.max(0, Math.round(Number(q.volume || 0))));
            const prevQ = qi > 0 ? recentSlice[qi - 1] : null;
            const prevC = prevQ && Number.isFinite(Number(prevQ.close)) && Number(prevQ.close) > 0 ? parseFloat(Number(prevQ.close).toFixed(2)) : null;
            const chgPct = prevC && prevC > 0 ? parseFloat((((c - prevC) / prevC) * 100).toFixed(2)) : null;
            const intraRangePct = lo > 0 ? parseFloat((((hi - lo) / lo) * 100).toFixed(2)) : 0;
            const closeLoc = hi > lo ? parseFloat(((c - lo) / (hi - lo)).toFixed(3)) : 0.5;
            barRows.push({
              symbol: cleanSym,
              exchange: exch,
              tradeDate,
              open: o,
              high: hi,
              low: lo,
              close: c,
              volume: vol,
              prevClose: prevC,
              priceChangePct: chgPct,
              intradayRangePct: intraRangePct,
              closeLoc
            });
          }
          if (barRows.length > 0) {
            await withDbRetry(() => prisma.dailyBar.createMany({
              data: barRows,
              skipDuplicates: true
            })).catch(() => {});
          }
        }
      } catch (_) {
        // Non-blocking DailyBar sync
      }
      
      const ath = Math.max(...closes);
      const currentPrice = closes[closes.length - 1];
      const currentVolume = volumes[volumes.length - 1] || 0;
      const prevPrice = closes.length > 1 ? closes[closes.length - 2] : currentPrice;
      
      const changePct = prevPrice > 0 ? ((currentPrice - prevPrice) / prevPrice) * 100 : 0;
      
      const firstClose = closes[0];
      const listingClose = activeListing.listingClose || firstClose;
      const listingGainPct = activeListing.issuePrice ? ((listingClose - activeListing.issuePrice) / activeListing.issuePrice) * 100 : 0;
      const effectiveIssuePrice = activeListing.issuePrice || listingClose;
      const currentVsIssuePct = effectiveIssuePrice ? ((currentPrice - effectiveIssuePrice) / effectiveIssuePrice) * 100 : 0;
      const currentVsListingPct = listingClose > 0 ? ((currentPrice - listingClose) / listingClose) * 100 : 0;
      const drawdownFromAth = ath > 0 ? ((currentPrice - ath) / ath) * 100 : 0;
      
      const aboveListingHigh = (!isUltraFresh && currentPrice >= ath * 0.98) ? 1 : 0;
      
      // Exclude day-1/day-2 listing volume outlier and use trimmed mean so single-day bulk deals don't distort RVOL
      const baselineVols = volumes.length > 5 ? volumes.slice(2, -1).slice(-20) : volumes.slice(0, -1).slice(-20);
      const avgVol20 = baselineVols.length > 0
        ? computeRobustAvgVol(baselineVols)
        : (volumes.length > 0 ? computeRobustAvgVol(volumes) : 1);
      const rvolRatio = avgVol20 > 0 ? parseFloat((currentVolume / avgVol20).toFixed(2)) : 1;
      
      let momentumPhase = 'STABLE';
      if (currentVsIssuePct < -10 || drawdownFromAth < -25) momentumPhase = 'BROKEN';
      else if ((currentVsIssuePct < 5 && daysSinceListing > 30) || (drawdownFromAth < -15 && changePct < 0)) momentumPhase = 'FADING';
      else if (!isUltraFresh && ((currentVsIssuePct >= 20 && drawdownFromAth >= -10) || (currentVsListingPct >= 15 && aboveListingHigh))) momentumPhase = 'HOT';
      
      let swingScore = 5;
      if (currentPrice > prevPrice) swingScore += 1;
      if (rvolRatio >= 1.5 && changePct >= 0.5) swingScore += 2;
      if (changePct >= 3) swingScore += 1;
      if (aboveListingHigh) swingScore += 1;
      if (drawdownFromAth < -20) swingScore -= 3;
      else if (drawdownFromAth < -12) swingScore -= 1;
      if (currentVsIssuePct < -10) swingScore -= 1;
      if (isUltraFresh) swingScore = Math.min(5, swingScore);
      swingScore = Math.max(1, Math.min(10, swingScore));
      
      // Select the last valid trading day bar with high and low
      const quotesWithHighLow = validQuotes.filter((h: any) => h.high !== null && h.high !== undefined && h.low !== null && h.low !== undefined && h.high > 0 && h.low > 0);
      const last = quotesWithHighLow.length > 0 ? quotesWithHighLow[quotesWithHighLow.length - 1] : validQuotes[validQuotes.length - 1];
      let dayLow = (last?.low !== null && last?.low !== undefined && last.low > 0) ? last.low : currentPrice;
      let dayHigh = (last?.high !== null && last?.high !== undefined && last.high > 0) ? last.high : currentPrice;

      if (dayHigh < dayLow) {
        const tmp = dayHigh;
        dayHigh = dayLow;
        dayLow = tmp;
      }

      // Deterministic technical pattern classification based on real OHLCV structure
      let patternName = 'None';
      if (isUltraFresh) {
        patternName = 'New Listing';
      } else if (momentumPhase === 'HOT' && currentVsListingPct >= 25 && drawdownFromAth >= -8) {
        patternName = 'High Tight Flag';
      } else if (aboveListingHigh && changePct > 1.5 && rvolRatio >= 1.3) {
        patternName = 'IPO Base Breakout';
      } else if (momentumPhase !== 'BROKEN' && drawdownFromAth >= -12 && drawdownFromAth <= -3 && changePct > 0) {
        patternName = 'Cup & Handle';
      } else if (momentumPhase !== 'BROKEN' && drawdownFromAth >= -8 && Math.abs(changePct) <= 2.0 && rvolRatio <= 0.85) {
        patternName = 'Tight Consolidation';
      } else if (momentumPhase === 'STABLE' && currentVsListingPct > 0 && changePct > 0.5) {
        patternName = 'Ascending Triangle';
      } else if (momentumPhase === 'STABLE' && drawdownFromAth >= -15 && changePct <= 0) {
        patternName = 'Pullback to 21 EMA';
      }
      
      // Mutually-exclusive volume alerts aligned with Bull Snort & EP Screener: Vol Surge (>=2x) > PPV (>=1.5x) > Dry Vol (<=0.55x quiet day)
      const isGreenBar = (changePct >= 0.5 && rvolRatio >= 2.0) ? 1 : 0;
      const isBlueBar = (!isGreenBar && changePct >= 0.5 && rvolRatio >= 1.5) ? 1 : 0;
      const isOrangeBar = (!isGreenBar && !isBlueBar && !isUltraFresh && baselineVols.length >= 4 && rvolRatio > 0 && rvolRatio <= 0.55 && Math.abs(changePct) <= 2.5) ? 1 : 0;
      const cleanSector = normalizeIpoSector(activeListing.sector, activeListing.companyName);
      
      await withDbRetry(() => prisma.ipoMetricsCache.upsert({
        where: { ticker: activeListing.ticker },
        update: {
          companyName: activeListing.companyName,
          exchange: activeListing.exchange,
          sector: cleanSector,
          currentPrice, volume: currentVolume, changePct, dayLow, dayHigh,
          listingClose, listingGainPct, currentVsIssuePct, currentVsListingPct,
          daysSinceListing, rvolRatio, aboveListingHigh, drawdownFromAth,
          swingScore, patternName, momentumPhase,
          isBlueBar, isGreenBar, isOrangeBar,
          cachedAt: new Date()
        },
        create: {
          ticker: activeListing.ticker,
          companyName: activeListing.companyName,
          listingDate: activeListing.listingDate,
          exchange: activeListing.exchange,
          sector: cleanSector,
          issuePrice: activeListing.issuePrice,
          listingClose, listingGainPct, currentVsIssuePct, currentVsListingPct,
          daysSinceListing, rvolRatio, aboveListingHigh, drawdownFromAth,
          swingScore, patternName, momentumPhase,
          currentPrice, volume: currentVolume, changePct, dayLow, dayHigh,
          isBlueBar, isGreenBar, isOrangeBar,
          cachedAt: new Date()
        }
      }));
      // Yield briefly so concurrent API reads never contend with SQLite writes
      await new Promise(r => setTimeout(r, 20));
      
    } catch (e: any) {
      const msg = e.message || e.toString() || '';
      console.log(`[IPO] Skipping ticker ${activeListing.ticker} (Yahoo Finance data unavailable: ${msg})`);
      const isDefinitiveNoData = (
        msg.includes('No data found') ||
        msg.includes('delisted') ||
        msg.includes('404') ||
        msg.includes('Not Found')
      );
      if (isDefinitiveNoData && daysSinceListing > 14) {
        try {
          await prisma.ipoListing.delete({ where: { ticker: activeListing.ticker } }).catch(() => {});
          await prisma.ipoMetricsCache.delete({ where: { ticker: activeListing.ticker } }).catch(() => {});
          console.log(`[IPO] Successfully removed missing ticker ${activeListing.ticker} from the database.`);
        } catch (dbErr) {
          // Ignore
        }
      } else if (daysSinceListing <= 14 && activeListing.issuePrice && activeListing.issuePrice > 0) {
        const cleanSector = inferSectorFromCompanyName(activeListing.companyName, activeListing.sector);
        const initPrice = Number(activeListing.listingClose || activeListing.issuePrice);
        await prisma.ipoMetricsCache.upsert({
          where: { ticker: activeListing.ticker },
          update: { companyName: activeListing.companyName, sector: cleanSector, daysSinceListing },
          create: {
            ticker: activeListing.ticker,
            companyName: activeListing.companyName,
            listingDate: activeListing.listingDate,
            exchange: activeListing.exchange || 'NSE',
            sector: cleanSector,
            issuePrice: activeListing.issuePrice,
            listingClose: initPrice,
            listingGainPct: 0,
            currentVsIssuePct: 0,
            currentVsListingPct: 0,
            daysSinceListing,
            rvolRatio: 1.0,
            aboveListingHigh: 0,
            drawdownFromAth: 0,
            swingScore: 5,
            patternName: 'None',
            momentumPhase: 'STABLE',
            currentPrice: initPrice,
            volume: 0,
            changePct: 0,
            dayLow: initPrice,
            dayHigh: initPrice,
            isBlueBar: 0,
            isGreenBar: 0,
            isOrangeBar: 0,
            cachedAt: new Date()
          }
        }).catch(() => {});
      }
    }
  }
  console.log("[IPO] Refresh complete.");
}

export async function forceRefreshIpoMetrics(prisma: any, yahooFinance: any) {
  console.log("[IPO] Force Refreshing IPO metrics and seeding...");
  nsePastIssuesCache = null;

  // 1. Ensure initial listings are seeded
  try {
    await checkAndSeedIPOs(prisma);
  } catch (seedErr: any) {
    console.warn("[IPO] Failed to seed during force refresh:", seedErr?.message || seedErr);
  }

  // 2. Refresh metrics (which includes live NSE/Chittorgarh past issues ingestion once)
  await refreshIpoMetrics(prisma, yahooFinance);
}
