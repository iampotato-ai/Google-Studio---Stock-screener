import fs from 'fs';
import path from 'path';
import { prisma } from '../db/prisma.js';
import { getIstTodayStr, diffCalendarDays } from './earningsCalendarService.js';
import {
  extractCorporateActionEventsFromDbRows,
  KNOWN_DEMERGERS,
  normalizeTickerForCorpActions,
  type DbCorporateEventLike,
  type DbMarketEventLike,
  type SplitEventInput
} from '../utils/splitAdjuster.js';

export type CorpActionKind = 'SPLIT' | 'BONUS' | 'DIVIDEND' | 'DEMERGER' | 'RIGHTS';

export interface CorporateActionItem {
  symbol: string;
  companyName: string;
  exDate: string;      // YYYY-MM-DD
  daysUntil: number;
  kind: CorpActionKind;
  subject: string;
  ratio: string | null;
  source: 'NSE' | 'DB';
}

export interface CorporateActionsCachePayload {
  fetchedAt: string;
  items: CorporateActionItem[];
  sourceStatus: 'live' | 'cached' | 'unavailable';
  reason?: string;
}

const CACHE_FILE = path.join(process.cwd(), 'data', 'corporate_actions_cache.json');
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

let memCache: { ts: number; data: CorporateActionsCachePayload } | null = null;
let inFlight: Promise<CorporateActionsCachePayload> | null = null;

function parseNseDateToIso(raw: string): string | null {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{4})$/);
  if (!m) return null;
  const months: Record<string, string> = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
  };
  const mm = months[m[2].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
}

function classifyKind(subject: string): CorpActionKind | null {
  const s = String(subject || '').toLowerCase();
  if (/sub[\s-]*div|stock\s*split|split/.test(s)) return 'SPLIT';
  if (/bonus/.test(s)) return 'BONUS';
  if (/demerg|spin[\s-]*off|scheme\s*of\s*arrangement/.test(s)) return 'DEMERGER';
  if (/rights\s*issue|rights/.test(s)) return 'RIGHTS';
  if (/dividend|div\b/.test(s)) return 'DIVIDEND';
  return null;
}

function extractRatio(subject: string, kind: CorpActionKind): string | null {
  const fvMatch = subject.match(/from\s*rs\.?\s*([\d.]+)\s*\/?\-?\s*(?:per\s*sh(?:are)?)?\s*to\s*rs\.?\s*([\d.]+)/i);
  if (fvMatch) return `FV ${fvMatch[1]}→${fvMatch[2]}`;
  const ratioMatch = subject.match(/(\d+\s*:\s*\d+)/);
  if (ratioMatch) return ratioMatch[1].replace(/\s+/g, '');
  if (kind === 'DIVIDEND') {
    const rsMatch = subject.match(/rs\.?\s*([\d.]+)\s*(?:per\s*sh|\/-)?/i);
    if (rsMatch) return `₹${rsMatch[1]}`;
  }
  return null;
}

function loadDiskCache(): CorporateActionsCachePayload | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (raw && Array.isArray(raw.items)) return raw;
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function saveDiskCache(payload: CorporateActionsCachePayload): void {
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(payload, null, 2), 'utf8');
  } catch (err: any) {
    console.warn('[corporateActionsService] Failed to save cache:', err?.message || err);
  }
}

async function fetchNseActions(todayIso: string): Promise<CorporateActionItem[]> {
  const baseHeaders: Record<string, string> = {
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: 'https://www.nseindia.com/companies-listing/corporate-filings-actions'
  };

  let apiRes = await fetch('https://www.nseindia.com/api/corporates-corporateActions?index=equities', {
    headers: baseHeaders,
    signal: AbortSignal.timeout(7000)
  });

  if (apiRes.status === 401 || apiRes.status === 403) {
    let cookieHeader = '';
    try {
      const homeRes = await fetch('https://www.nseindia.com', {
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
        signal: AbortSignal.timeout(5000)
      });
      const setCookie = homeRes.headers.get('set-cookie');
      if (setCookie) {
        cookieHeader = setCookie.split(',').map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
      }
    } catch {
      // continue
    }
    apiRes = await fetch('https://www.nseindia.com/api/corporates-corporateActions?index=equities', {
      headers: { ...baseHeaders, ...(cookieHeader ? { Cookie: cookieHeader } : {}) },
      signal: AbortSignal.timeout(7000)
    });
  }

  if (!apiRes.ok) throw new Error(`NSE corporateActions HTTP ${apiRes.status}`);
  const rows = await apiRes.json();
  if (!Array.isArray(rows)) throw new Error('Invalid NSE corporateActions payload');

  const out: CorporateActionItem[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const symbol = String(r?.symbol || '').trim().toUpperCase();
    const subject = String(r?.subject || '').trim();
    const exDate = parseNseDateToIso(r?.exDate || r?.recDate || '');
    if (!symbol || !subject || !exDate) continue;
    const daysUntil = diffCalendarDays(todayIso, exDate);
    if (daysUntil < 0 || daysUntil > 15) continue;
    const kind = classifyKind(subject);
    if (!kind) continue;
    const key = `${symbol}|${exDate}|${kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      symbol,
      companyName: String(r?.comp || symbol).trim(),
      exDate,
      daysUntil,
      kind,
      subject,
      ratio: extractRatio(subject, kind),
      source: 'NSE'
    });
  }
  return out.sort((a, b) => a.exDate.localeCompare(b.exDate) || a.symbol.localeCompare(b.symbol));
}

async function fetchDbUpcomingActions(todayIso: string): Promise<CorporateActionItem[]> {
  try {
    const rows = await prisma.marketEvent.findMany({
      where: {
        eventDate: { gte: todayIso },
        eventType: { in: ['SPLIT', 'BONUS', 'DIVIDEND', 'DEMERGER', 'RIGHTS'] }
      },
      orderBy: { eventDate: 'asc' },
      take: 100
    });
    return rows
      .map(r => {
        const daysUntil = diffCalendarDays(todayIso, r.eventDate);
        if (daysUntil < 0 || daysUntil > 15) return null;
        return {
          symbol: String(r.symbol || '').trim().toUpperCase(),
          companyName: String(r.symbol || '').trim().toUpperCase(),
          exDate: r.eventDate,
          daysUntil,
          kind: (r.eventType as CorpActionKind),
          subject: r.title || r.details || r.eventType,
          ratio: r.ratio || (r.amount != null ? `₹${r.amount}` : null),
          source: 'DB'
        } as CorporateActionItem;
      })
      .filter((x): x is CorporateActionItem => Boolean(x));
  } catch {
    return [];
  }
}

export async function getUpcomingCorporateActions(force = false): Promise<CorporateActionsCachePayload> {
  if (!force && memCache && Date.now() - memCache.ts < CACHE_TTL_MS) {
    return memCache.data;
  }
  if (!force && inFlight) {
    return inFlight;
  }

  const work = (async () => {
    const todayIso = getIstTodayStr();
    const dbItems = await fetchDbUpcomingActions(todayIso);
    try {
      const nseItems = await fetchNseActions(todayIso);
      const seen = new Set(nseItems.map(x => `${x.symbol}|${x.exDate}|${x.kind}`));
      const merged = [...nseItems];
      for (const d of dbItems) {
        const key = `${d.symbol}|${d.exDate}|${d.kind}`;
        if (!seen.has(key)) {
          merged.push(d);
          seen.add(key);
        }
      }
      merged.sort((a, b) => a.exDate.localeCompare(b.exDate) || a.symbol.localeCompare(b.symbol));
      const payload: CorporateActionsCachePayload = {
        fetchedAt: new Date().toISOString(),
        items: merged,
        sourceStatus: 'live'
      };
      memCache = { ts: Date.now(), data: payload };
      saveDiskCache(payload);
      return payload;
    } catch (err: any) {
      const reason = err?.message || 'NSE corporate actions unavailable';
      console.warn('[corporateActionsService] Fetch notice:', reason);
      const disk = loadDiskCache();
      if (disk && disk.items.length > 0) {
        // Recompute daysUntil relative to today
        const refreshed = disk.items
          .map(x => ({ ...x, daysUntil: diffCalendarDays(todayIso, x.exDate) }))
          .filter(x => x.daysUntil >= 0 && x.daysUntil <= 15);
        const payload: CorporateActionsCachePayload = {
          fetchedAt: disk.fetchedAt,
          items: refreshed,
          sourceStatus: 'cached',
          reason
        };
        memCache = { ts: Date.now() - CACHE_TTL_MS + 15 * 60 * 1000, data: payload };
        return payload;
      }
      const fallbackPayload: CorporateActionsCachePayload = {
        fetchedAt: new Date().toISOString(),
        items: dbItems,
        sourceStatus: dbItems.length > 0 ? 'cached' : 'unavailable',
        reason
      };
      return fallbackPayload;
    }
  })().finally(() => {
    inFlight = null;
  });

  inFlight = work;
  return work;
}

// ==================== DB CORPORATE ACTION EVENTS CACHE (FOR READ-TIME SPLIT/BONUS/DEMERGER ADJUSTMENT) ====================

const CORP_EVENT_CACHE_TTL_MS = 15 * 60 * 1000;
let bulkCorpActionCache: { ts: number; bySym: Map<string, SplitEventInput[]> } | null = null;
let bulkCorpActionInFlight: Promise<Map<string, SplitEventInput[]>> | null = null;

export async function getAllDbCorporateActionEventsMap(force = false): Promise<Map<string, SplitEventInput[]>> {
  if (!force && bulkCorpActionCache && Date.now() - bulkCorpActionCache.ts < CORP_EVENT_CACHE_TTL_MS) {
    return bulkCorpActionCache.bySym;
  }
  if (!force && bulkCorpActionInFlight) {
    return bulkCorpActionInFlight;
  }

  const work = (async () => {
    const [corpRows, marketRows] = await Promise.all([
      prisma.$queryRaw<Array<DbCorporateEventLike & { symbol: string }>>`
        SELECT symbol, "eventDate", "eventType", headline, summary, "nlpCategory"
        FROM "CorporateEvent"
        WHERE (
          LOWER(COALESCE("eventType", '') || ' ' || COALESCE(headline, '') || ' ' || COALESCE(summary, ''))
          ~ '(split|sub[[:space:]-]*div|bonus|demerg|spin[[:space:]-]*off|scheme[[:space:]]+of[[:space:]]+arrangement|special[[:space:]]+pre[[:space:]-]*open)'
        )
        ORDER BY "eventDate" ASC
      `.catch(() => []),
      prisma.$queryRaw<Array<DbMarketEventLike & { symbol: string }>>`
        SELECT symbol, "eventDate", "eventType", title, details, ratio
        FROM "MarketEvent"
        WHERE "eventType" IN ('SPLIT', 'BONUS', 'DEMERGER')
           OR (
             LOWER(COALESCE(title, '') || ' ' || COALESCE(details, ''))
             ~ '(split|sub[[:space:]-]*div|bonus|demerg|spin[[:space:]-]*off|scheme[[:space:]]+of[[:space:]]+arrangement)'
           )
        ORDER BY "eventDate" ASC
      `.catch(() => [])
    ]);

    const corpBySym = new Map<string, DbCorporateEventLike[]>();
    for (const r of corpRows) {
      const sym = normalizeTickerForCorpActions(r.symbol);
      if (!sym) continue;
      let list = corpBySym.get(sym);
      if (!list) { list = []; corpBySym.set(sym, list); }
      list.push(r);
    }

    const marketBySym = new Map<string, DbMarketEventLike[]>();
    for (const r of marketRows) {
      const sym = normalizeTickerForCorpActions(r.symbol);
      if (!sym) continue;
      let list = marketBySym.get(sym);
      if (!list) { list = []; marketBySym.set(sym, list); }
      list.push(r);
    }

    const allSyms = new Set<string>([
      ...Object.keys(KNOWN_DEMERGERS),
      ...corpBySym.keys(),
      ...marketBySym.keys()
    ]);

    const bySym = new Map<string, SplitEventInput[]>();
    for (const sym of allSyms) {
      const evs = extractCorporateActionEventsFromDbRows(
        sym,
        corpBySym.get(sym) || [],
        marketBySym.get(sym) || []
      );
      if (evs.length > 0) bySym.set(sym, evs);
    }

    bulkCorpActionCache = { ts: Date.now(), bySym };
    return bySym;
  })().finally(() => {
    bulkCorpActionInFlight = null;
  });

  bulkCorpActionInFlight = work;
  return work;
}

export async function getSymbolCorporateActionEvents(symbol: string): Promise<SplitEventInput[]> {
  const cleanSym = normalizeTickerForCorpActions(symbol);
  if (!cleanSym) return [];
  const all = await getAllDbCorporateActionEventsMap();
  return all.get(cleanSym) || [];
}

export function invalidateCorporateActionEventsCache(): void {
  bulkCorpActionCache = null;
}
