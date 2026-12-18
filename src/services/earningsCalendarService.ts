import fs from 'fs';
import path from 'path';

export interface DailyBarLite {
  tradeDate: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  prevClose?: number | null;
  volume: number | null;
  priceChangePct?: number | null;
  relVolume20?: number | null;
}

export interface NseCalendarEvent {
  symbol: string;
  date: string; // YYYY-MM-DD
  purpose: string;
}

export interface UpcomingEarningsItem {
  s: string;            // symbol
  n: string;            // company name
  sec: string;          // sector
  d: string;            // YYYY-MM-DD
  days: number;         // calendar days from IST today (0 = today)
  src: 'NSE' | 'TV';
  p: number;            // latest price
  d1: number | null;    // today 1D %
  mc: number;           // market cap Cr
  sy: number | null;    // Sales YoY %
  sq: number | null;    // Sales QoQ %
  py: number | null;    // PAT YoY %
  pq: number | null;    // PAT/EPS QoQ %
  n50: boolean;
  n500: boolean;
  wl: boolean;
  sw: boolean;          // open swing in trade journal
  ep: boolean;          // active EP candidate
  purpose?: string;
}

export interface PostResultReactionItem {
  s: string;            // symbol
  n: string;            // company name
  sec: string;          // sector
  rd: string;           // result date YYYY-MM-DD
  rxDate: string;       // reaction session date YYYY-MM-DD
  ds: number;           // calendar days since result
  sess: number;         // trading sessions since reaction bar
  p: number;            // current close
  mc: number;           // market cap Cr
  sy: number | null;    // Sales YoY %
  sq: number | null;    // Sales QoQ %
  py: number | null;    // PAT YoY %
  pq: number | null;    // PAT/EPS QoQ %
  d1Rx: number | null;  // Day-1 reaction %
  gap: number | null;   // Day-1 gap %
  volX: number | null;  // Day-1 volume multiple vs trailing 20D avg
  dr5: number | null;   // 5 trading day follow-through drift % (null = pending/unavailable)
  dr20: number | null;  // 20 trading day follow-through drift %
  drNow: number | null; // cumulative drift from Day-1 close to latest price
  p5: boolean;          // true if <5 trading sessions elapsed (Pending)
  p20: boolean;         // true if <20 trading sessions elapsed (Pending)
  tag: string;          // EP Blowout | Strong Beat | Positive | Muted | Fade / Miss | Sell-Off | Reported
  sc: number;           // composite reaction score
  n50: boolean;
  n500: boolean;
  wl: boolean;
  sw: boolean;
  ep: boolean;
}

export interface CompactUpcomingEntry {
  d: string;
  days: number;
  sy: number | null;
  py: number | null;
  src: 'NSE' | 'TV';
}

export interface EarningsDataset {
  todayIst: string;
  nseCalendarCount: number;
  summary: {
    openSwingsAtRisk7d: number;
    openSwingsTotal: number;
    watchlistAtRisk7d: number;
    upcoming7d: number;
    upcoming14d: number;
    upcoming45d: number;
    reported45d: number;
    strongReactions: number;
    epBlowouts: number;
    positiveDrift5dPct: number | null;
  };
  upcoming: UpcomingEarningsItem[];
  reactions: PostResultReactionItem[];
  upcomingMap: Record<string, CompactUpcomingEntry>;
}

const NSE_CAL_CACHE_PATH = path.join(process.cwd(), 'data', 'nse_event_calendar_cache.json');
const NSE_CAL_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let memNseCalCache: { fetchedAt: number; events: Record<string, NseCalendarEvent> } | null = null;
let nseCalFetchPromise: Promise<Record<string, NseCalendarEvent>> | null = null;

export function getIstTodayStr(nowDate: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(nowDate);
  } catch {
    const ist = new Date(nowDate.getTime() + 5.5 * 60 * 60 * 1000);
    return ist.toISOString().slice(0, 10);
  }
}

export function epochToIstDateStr(val: any): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return val.trim();
  }
  let num = typeof val === 'number' ? val : parseFloat(String(val));
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num > 1e11) num = Math.floor(num / 1000);
  if (num < 946684800 || num > 4102444800) return null; // 2000..2100 sanity
  return getIstTodayStr(new Date(num * 1000));
}

export function diffCalendarDays(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.round((b - a) / 86400000);
}

function roundNum(val: any, digits: number = 2): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

function parseNseDate(raw: string): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // Format like "14-May-2026" or "14 May 2026"
  const m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{4})$/);
  if (m) {
    const months: Record<string, string> = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
    };
    const mm = months[m[2].toLowerCase()];
    if (mm) {
      return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
    }
  }
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) {
    return getIstTodayStr(new Date(ts));
  }
  return null;
}

function readDiskNseCalendar(): { fetchedAt: number; events: Record<string, NseCalendarEvent> } | null {
  try {
    if (!fs.existsSync(NSE_CAL_CACHE_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(NSE_CAL_CACHE_PATH, 'utf8'));
    if (raw && typeof raw.fetchedAt === 'number' && raw.events && typeof raw.events === 'object') {
      return raw;
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

function writeDiskNseCalendar(data: { fetchedAt: number; events: Record<string, NseCalendarEvent> }): void {
  try {
    const dir = path.dirname(NSE_CAL_CACHE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(NSE_CAL_CACHE_PATH, JSON.stringify(data), 'utf8');
  } catch {
    // non-fatal
  }
}

/**
 * Fetches official NSE corporate event calendar (Board Meetings for Financial Results).
 * Non-blocking SWR: returns memory/disk cache immediately in 0ms and refreshes NSE in background
 * so cold /api/v1/earnings/calendar requests never stall waiting on nseindia.com timeouts.
 */
export async function getNseOfficialEarningsCalendar(force: boolean = false): Promise<Record<string, NseCalendarEvent>> {
  const now = Date.now();
  if (!memNseCalCache) {
    const disk = readDiskNseCalendar();
    if (disk) {
      memNseCalCache = disk;
    }
  }

  const isFresh = Boolean(memNseCalCache && (now - memNseCalCache.fetchedAt) < NSE_CAL_TTL_MS);
  if (!force && isFresh) {
    return memNseCalCache!.events;
  }

  const startBgFetch = () => {
    if (nseCalFetchPromise) return nseCalFetchPromise;
    nseCalFetchPromise = (async () => {
    try {
      const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
      const ctrl1 = new AbortController();
      const t1 = setTimeout(() => ctrl1.abort(), 2500);
      let cookieHeader = '';
      try {
        const homeRes = await fetch('https://www.nseindia.com', {
          headers: { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml' },
          signal: ctrl1.signal
        });
        const setCookie = homeRes.headers.get('set-cookie');
        if (setCookie) {
          cookieHeader = setCookie.split(',').map(c => c.split(';')[0].trim()).filter(Boolean).join('; ');
        }
      } catch {
        // continue without cookie
      } finally {
        clearTimeout(t1);
      }

      const ctrl2 = new AbortController();
      const t2 = setTimeout(() => ctrl2.abort(), 4500);
      try {
        const apiRes = await fetch('https://www.nseindia.com/api/event-calendar', {
          headers: {
            'User-Agent': ua,
            Accept: 'application/json, text/plain, */*',
            Referer: 'https://www.nseindia.com/companies-listing/corporate-filings-event-calendar',
            ...(cookieHeader ? { Cookie: cookieHeader } : {})
          },
          signal: ctrl2.signal
        });
        if (!apiRes.ok) throw new Error(`NSE event-calendar HTTP ${apiRes.status}`);
        const rows = await apiRes.json();
        if (!Array.isArray(rows)) throw new Error('Invalid NSE event-calendar shape');

        const events: Record<string, NseCalendarEvent> = {};
        const today = getIstTodayStr();
        const resultRe = /financial\s*result|quarterly\s*result|audited|unaudited|earnings/i;

        for (const row of rows) {
          const sym = String(row?.symbol || '').trim().toUpperCase();
          const purpose = String(row?.purpose || row?.bm_desc || '').trim();
          if (!sym || !resultRe.test(purpose)) continue;
          const dt = parseNseDate(row?.date || row?.bm_date || '');
          if (!dt) continue;
          const days = diffCalendarDays(today, dt);
          if (days < -2 || days > 90) continue;
          const existing = events[sym];
          if (!existing || dt < existing.date) {
            events[sym] = { symbol: sym, date: dt, purpose: purpose.slice(0, 120) };
          }
        }

        const cached = { fetchedAt: Date.now(), events };
        memNseCalCache = cached;
        writeDiskNseCalendar(cached);
        return events;
      } finally {
        clearTimeout(t2);
      }
    } catch {
      const disk = readDiskNseCalendar();
      if (disk) {
        memNseCalCache = { fetchedAt: Date.now() - (NSE_CAL_TTL_MS - 30 * 60 * 1000), events: disk.events };
        return disk.events;
      }
      memNseCalCache = { fetchedAt: Date.now() - (NSE_CAL_TTL_MS - 30 * 60 * 1000), events: {} };
      return {};
    } finally {
      nseCalFetchPromise = null;
    }
    })();
    return nseCalFetchPromise;
  };

  // Non-blocking SWR: fire refresh in background and return immediately so cold requests never stall 8s
  if (!force) {
    startBgFetch().catch(() => {});
    return memNseCalCache ? memNseCalCache.events : {};
  }

  // On explicit force refresh, race against a 2.5s budget so Refresh stays snappy
  return Promise.race([
    startBgFetch(),
    new Promise<Record<string, NseCalendarEvent>>(resolve =>
      setTimeout(() => resolve(memNseCalCache ? memNseCalCache.events : {}), 2500)
    )
  ]);
}

function computeBarReactionMetrics(
  resultDate: string,
  bars: DailyBarLite[] | undefined,
  liveClose: number,
  liveChangePct: number | null,
  liveRvol: number | null,
  daysSince: number
): {
  rxDate: string;
  sessionsSince: number;
  day1Pct: number | null;
  day1GapPct: number | null;
  day1VolMult: number | null;
  drift5d: number | null;
  drift20d: number | null;
  driftNow: number | null;
  pending5d: boolean;
  pending20d: boolean;
} {
  if (!bars || bars.length === 0) {
    // Only use live tape for Day-1 reaction if result was today/yesterday
    const canUseLive = daysSince >= 0 && daysSince <= 2 && liveChangePct !== null;
    return {
      rxDate: resultDate,
      sessionsSince: Math.max(0, daysSince),
      day1Pct: canUseLive ? roundNum(liveChangePct, 2) : null,
      day1GapPct: null,
      day1VolMult: canUseLive ? roundNum(liveRvol, 2) : null,
      drift5d: null,
      drift20d: null,
      driftNow: null,
      pending5d: daysSince < 7,
      pending20d: daysSince < 28
    };
  }

  // Locate first bar on or after resultDate
  let idx = bars.findIndex(b => b.tradeDate >= resultDate);
  if (idx === -1) {
    // Result date is newer than latest DB bar (e.g., today intraday before EOD ingest)
    const lastBar = bars[bars.length - 1];
    const gapDays = diffCalendarDays(lastBar.tradeDate, resultDate);
    if (gapDays >= 0 && gapDays <= 4 && liveChangePct !== null) {
      return {
        rxDate: resultDate,
        sessionsSince: 0,
        day1Pct: roundNum(liveChangePct, 2),
        day1GapPct: null,
        day1VolMult: roundNum(liveRvol, 2),
        drift5d: null,
        drift20d: null,
        driftNow: 0,
        pending5d: true,
        pending20d: true
      };
    }
    return {
      rxDate: resultDate,
      sessionsSince: 0,
      day1Pct: null,
      day1GapPct: null,
      day1VolMult: null,
      drift5d: null,
      drift20d: null,
      driftNow: null,
      pending5d: daysSince < 7,
      pending20d: daysSince < 28
    };
  }

  // Helper to compute pct & rvol for a candidate reaction index
  const calcAt = (i: number) => {
    const bar = bars[i];
    const prev = i > 0 ? bars[i - 1] : null;
    const baseClose = (prev && prev.close && prev.close > 0)
      ? prev.close
      : (bar.prevClose && bar.prevClose > 0 ? bar.prevClose : (bar.open && bar.open > 0 ? bar.open : 0));
    const close = bar.close && bar.close > 0 ? bar.close : 0;
    const pct = baseClose > 0 && close > 0
      ? ((close - baseClose) / baseClose) * 100
      : (bar.priceChangePct !== null && bar.priceChangePct !== undefined ? Number(bar.priceChangePct) : null);
    const gap = baseClose > 0 && bar.open && bar.open > 0
      ? ((bar.open - baseClose) / baseClose) * 100
      : null;

    let volMult: number | null = null;
    const curVol = Number(bar.volume || 0);
    if (curVol > 0 && i >= 5) {
      const start = Math.max(0, i - 20);
      let sumVol = 0;
      let cnt = 0;
      for (let k = start; k < i; k++) {
        const v = Number(bars[k].volume || 0);
        if (v > 0) {
          sumVol += v;
          cnt++;
        }
      }
      if (cnt >= 5 && sumVol > 0) {
        volMult = curVol / (sumVol / cnt);
      }
    }
    if (volMult === null && bar.relVolume20 && bar.relVolume20 > 0) {
      volMult = Number(bar.relVolume20);
    }
    return { pct, gap, volMult, close };
  };

  // Detect after-market-close results: if next trading day shows a materially larger reaction
  let rxIdx = idx;
  const c0 = calcAt(idx);
  if (idx + 1 < bars.length && diffCalendarDays(resultDate, bars[idx + 1].tradeDate) <= 4) {
    const c1 = calcAt(idx + 1);
    const abs0 = Math.abs(c0.pct ?? 0);
    const abs1 = Math.abs(c1.pct ?? 0);
    if (abs1 > abs0 * 1.4 && (abs1 >= 2.5 || (c1.volMult ?? 0) >= 1.5)) {
      rxIdx = idx + 1;
    }
  }

  const rx = rxIdx === idx ? c0 : calcAt(rxIdx);
  const rxBar = bars[rxIdx];
  const rxClose = rx.close;
  const sessionsSince = Math.max(0, (bars.length - 1) - rxIdx);

  let drift5d: number | null = null;
  const pending5d = sessionsSince < 5;
  if (!pending5d && rxClose > 0) {
    const b5 = bars[rxIdx + 5];
    if (b5 && b5.close && b5.close > 0) {
      drift5d = ((b5.close - rxClose) / rxClose) * 100;
    }
  }

  let drift20d: number | null = null;
  const pending20d = sessionsSince < 20;
  if (!pending20d && rxClose > 0) {
    const b20 = bars[rxIdx + 20];
    if (b20 && b20.close && b20.close > 0) {
      drift20d = ((b20.close - rxClose) / rxClose) * 100;
    }
  }

  const latestPrice = liveClose > 0 ? liveClose : (bars[bars.length - 1]?.close || 0);
  const driftNow = rxClose > 0 && latestPrice > 0
    ? ((latestPrice - rxClose) / rxClose) * 100
    : null;

  return {
    rxDate: rxBar.tradeDate,
    sessionsSince,
    day1Pct: roundNum(rx.pct, 2),
    day1GapPct: roundNum(rx.gap, 2),
    day1VolMult: roundNum(rx.volMult, 2),
    drift5d: roundNum(drift5d, 2),
    drift20d: roundNum(drift20d, 2),
    driftNow: roundNum(driftNow, 2),
    pending5d,
    pending20d
  };
}

function classifyReactionTag(day1Pct: number | null, volMult: number | null): string {
  if (day1Pct === null) return 'Reported';
  if (day1Pct >= 5 && (volMult ?? 0) >= 2.0) return 'EP Blowout';
  if (day1Pct >= 4) return 'Strong Beat';
  if (day1Pct >= 1.5) return 'Positive';
  if (day1Pct <= -5) return 'Sell-Off';
  if (day1Pct <= -1.5) return 'Fade / Miss';
  return 'Muted';
}

function computeReactionScore(
  day1Pct: number | null,
  volMult: number | null,
  drift5d: number | null,
  salesYoy: number | null,
  patYoy: number | null
): number {
  let score = 0;
  if (day1Pct !== null) score += Math.max(-15, Math.min(25, day1Pct * 2.2));
  if (volMult !== null) score += Math.min(20, Math.max(0, (volMult - 1) * 5.5));
  if (drift5d !== null) score += Math.max(-10, Math.min(15, drift5d * 1.1));
  if (salesYoy !== null) score += Math.max(-6, Math.min(12, salesYoy * 0.25));
  if (patYoy !== null) score += Math.max(-6, Math.min(15, patYoy * 0.2));
  return Math.round(score * 10) / 10;
}

export interface BuildEarningsInput {
  universeStocks: any[];
  nifty50Set: Set<string>;
  nifty500Set: Set<string>;
  hasOfficial50: boolean;
  hasOfficial500: boolean;
  watchlistSet: Set<string>;
  openSwingSet: Set<string>;
  epSet: Set<string>;
  nseEvents: Record<string, NseCalendarEvent>;
  dailyBarsBySym: Map<string, DailyBarLite[]>;
  industryBySymbol: Record<string, string>;
  normalizeSector: (rawSector: any, rawIndustry: any) => string;
  isNonEquity: (sym: string, name: string) => boolean;
}

export function buildEarningsDataset(input: BuildEarningsInput): EarningsDataset {
  const {
    universeStocks,
    nifty50Set,
    nifty500Set,
    hasOfficial50,
    hasOfficial500,
    watchlistSet,
    openSwingSet,
    epSet,
    nseEvents,
    dailyBarsBySym,
    industryBySymbol,
    normalizeSector,
    isNonEquity
  } = input;

  const todayIst = getIstTodayStr();
  const deduped = new Map<string, any>();

  for (const raw of (universeStocks || [])) {
    const sym = String(raw?.clean_ticker || raw?.ticker || raw?.symbol || '')
      .replace(/^NSE:/i, '')
      .replace(/^BSE:/i, '')
      .replace(/\.NS$/i, '')
      .trim()
      .toUpperCase();
    if (!sym) continue;
    if (isNonEquity(sym, raw?.description || raw?.name || '')) continue;

    const close = Number(raw?.close ?? raw?.ltp ?? raw?.price ?? 0);
    if (!Number.isFinite(close) || close <= 0) continue;

    const mcapBasic = Number(raw?.market_cap_basic || 0);
    const mcapCr = Number.isFinite(Number(raw?.mkt_cap_cr)) && Number(raw?.mkt_cap_cr) > 0
      ? Number(raw.mkt_cap_cr)
      : (mcapBasic > 0 ? mcapBasic / 1e7 : 0);

    const existing = deduped.get(sym);
    if (existing && (existing._mcapCr || 0) >= mcapCr) continue;
    deduped.set(sym, { ...raw, _sym: sym, _close: close, _mcapCr: mcapCr });
  }

  // Fallback Nifty 50 / Nifty 500 membership by mcap rank if official list unavailable
  const allByMcap = Array.from(deduped.values()).sort((a, b) => (b._mcapCr || 0) - (a._mcapCr || 0));
  const fallback50 = new Set<string>();
  const fallback500 = new Set<string>();
  if (!hasOfficial50) {
    for (let i = 0; i < Math.min(50, allByMcap.length); i++) fallback50.add(allByMcap[i]._sym);
  }
  if (!hasOfficial500) {
    for (let i = 0; i < Math.min(500, allByMcap.length); i++) fallback500.add(allByMcap[i]._sym);
  }

  const upcoming: UpcomingEarningsItem[] = [];
  const reactions: PostResultReactionItem[] = [];
  const upcomingMap: Record<string, CompactUpcomingEntry> = {};

  for (const raw of allByMcap) {
    const sym: string = raw._sym;
    const close: number = raw._close;
    const mcapCr: number = Math.round((raw._mcapCr || 0) * 10) / 10;
    const name = String(raw?.description || raw?.name || sym).trim().slice(0, 64);
    const nseInd = industryBySymbol?.[sym] || '';
    const sector = normalizeSector(raw?.sector, nseInd || raw?.industry);

    const isN50 = hasOfficial50 ? nifty50Set.has(sym) : fallback50.has(sym);
    const isN500 = isN50 || (hasOfficial500 ? nifty500Set.has(sym) : fallback500.has(sym));
    const isWl = watchlistSet.has(sym);
    const isSw = openSwingSet.has(sym);
    const isEp = epSet.has(sym);

    const salesYoy = roundNum(raw?.total_revenue_yoy_growth_ttm, 1);
    const salesQoq = roundNum(raw?.total_revenue_qoq_growth_fq, 1);
    const patYoy = roundNum(
      raw?.net_income_yoy_growth_ttm ?? raw?.earnings_per_share_diluted_yoy_growth_ttm,
      1
    );
    const patQoq = roundNum(raw?.earnings_per_share_diluted_qoq_growth_fq, 1);
    const d1 = roundNum(raw?.change ?? raw?.change_pct ?? raw?.perf_d, 2);
    const rvol = roundNum(raw?.relative_volume ?? raw?.relative_volume_10d_calc ?? raw?.relative_volume_20d, 2);

    const tvRelease = epochToIstDateStr(raw?.earnings_release_date);
    const tvNext = epochToIstDateStr(raw?.earnings_release_next_date);
    const nseEvt = nseEvents[sym];

    // 1. Determine nearest upcoming earnings date (0..45 days)
    let upDate: string | null = null;
    let upSrc: 'NSE' | 'TV' = 'TV';
    let purpose: string | undefined;

    if (nseEvt) {
      const nseDays = diffCalendarDays(todayIst, nseEvt.date);
      if (nseDays >= 0 && nseDays <= 45) {
        upDate = nseEvt.date;
        upSrc = 'NSE';
        purpose = nseEvt.purpose;
      }
    }

    const tvFutureCandidates: string[] = [];
    for (const dt of [tvRelease, tvNext]) {
      if (!dt) continue;
      const d = diffCalendarDays(todayIst, dt);
      if (d >= 0 && d <= 45) tvFutureCandidates.push(dt);
    }
    tvFutureCandidates.sort();

    if (!upDate && tvFutureCandidates.length > 0) {
      upDate = tvFutureCandidates[0];
      upSrc = 'TV';
    }

    if (upDate) {
      const daysUntil = diffCalendarDays(todayIst, upDate);
      upcoming.push({
        s: sym,
        n: name,
        sec: sector,
        d: upDate,
        days: daysUntil,
        src: upSrc,
        p: roundNum(close, 2) || 0,
        d1,
        mc: mcapCr,
        sy: salesYoy,
        sq: salesQoq,
        py: patYoy,
        pq: patQoq,
        n50: isN50,
        n500: isN500,
        wl: isWl,
        sw: isSw,
        ep: isEp,
        ...(purpose ? { purpose } : {})
      });

      if (daysUntil >= 0 && daysUntil <= 21) {
        upcomingMap[sym] = {
          d: upDate,
          days: daysUntil,
          sy: salesYoy,
          py: patYoy,
          src: upSrc
        };
      }
    }

    // 2. Determine most recent reported earnings date (within last 65 calendar days)
    const pastCandidates: string[] = [];
    for (const dt of [tvRelease, tvNext]) {
      if (!dt) continue;
      const daysAgo = diffCalendarDays(dt, todayIst);
      if (daysAgo >= 0 && daysAgo <= 65) {
        pastCandidates.push(dt);
      }
    }
    if (pastCandidates.length > 0) {
      pastCandidates.sort((a, b) => b.localeCompare(a)); // most recent first
      const resultDate = pastCandidates[0];
      const daysSince = diffCalendarDays(resultDate, todayIst);

      // Avoid listing a purely future scheduled date that happens to equal today unless trading has reacted
      const bars = dailyBarsBySym.get(sym);
      const metrics = computeBarReactionMetrics(resultDate, bars, close, d1, rvol, daysSince);
      const tag = classifyReactionTag(metrics.day1Pct, metrics.day1VolMult);
      const reactionScore = computeReactionScore(
        metrics.day1Pct,
        metrics.day1VolMult,
        metrics.drift5d,
        salesYoy,
        patYoy
      );

      reactions.push({
        s: sym,
        n: name,
        sec: sector,
        rd: resultDate,
        rxDate: metrics.rxDate,
        ds: daysSince,
        sess: metrics.sessionsSince,
        p: roundNum(close, 2) || 0,
        mc: mcapCr,
        sy: salesYoy,
        sq: salesQoq,
        py: patYoy,
        pq: patQoq,
        d1Rx: metrics.day1Pct,
        gap: metrics.day1GapPct,
        volX: metrics.day1VolMult,
        dr5: metrics.drift5d,
        dr20: metrics.drift20d,
        drNow: metrics.driftNow,
        p5: metrics.pending5d,
        p20: metrics.pending20d,
        tag,
        sc: reactionScore,
        n50: isN50,
        n500: isN500,
        wl: isWl,
        sw: isSw,
        ep: isEp
      });
    }
  }

  // Sort Upcoming: nearest date first, then Open Swings -> Watchlist -> Mcap
  upcoming.sort((a, b) =>
    a.days - b.days ||
    (b.sw ? 1 : 0) - (a.sw ? 1 : 0) ||
    (b.wl ? 1 : 0) - (a.wl ? 1 : 0) ||
    b.mc - a.mc
  );

  // Sort Reactions: most recent result first, then highest reaction score
  reactions.sort((a, b) =>
    b.rd.localeCompare(a.rd) ||
    b.sc - a.sc ||
    b.mc - a.mc
  );

  // Summary metrics
  const openSwingsAtRisk7d = upcoming.filter(u => u.sw && u.days <= 7).length;
  const watchlistAtRisk7d = upcoming.filter(u => u.wl && u.days <= 7).length;
  const upcoming7d = upcoming.filter(u => u.days <= 7).length;
  const upcoming14d = upcoming.filter(u => u.days <= 14).length;
  const reported45d = reactions.filter(r => r.ds <= 45).length;
  const strongReactions = reactions.filter(r => (r.d1Rx ?? -99) >= 5 && (r.volX ?? 0) >= 2.0).length;
  const epBlowouts = reactions.filter(r => r.tag === 'EP Blowout').length;

  const withDrift5 = reactions.filter(r => r.dr5 !== null && (r.d1Rx ?? 0) >= 3);
  const positiveDrift5dPct = withDrift5.length >= 3
    ? Math.round((withDrift5.filter(r => (r.dr5 ?? 0) > 0).length / withDrift5.length) * 100)
    : null;

  return {
    todayIst,
    nseCalendarCount: Object.keys(nseEvents).length,
    summary: {
      openSwingsAtRisk7d,
      openSwingsTotal: openSwingSet.size,
      watchlistAtRisk7d,
      upcoming7d,
      upcoming14d,
      upcoming45d: upcoming.length,
      reported45d,
      strongReactions,
      epBlowouts,
      positiveDrift5dPct
    },
    upcoming,
    reactions,
    upcomingMap
  };
}
