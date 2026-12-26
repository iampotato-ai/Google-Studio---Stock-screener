import fs from 'node:fs';
import path from 'node:path';
import { cleanEquitySymbol } from './peerCompsService.js';

export interface FiiDiiChildItem {
  name: string;
  shortName: string;
  valueCr: number;
}

export interface FiiDiiDayEntry {
  date: string; // YYYY-MM-DD
  label: string; // e.g. "23 Dec"
  fiiCashCr: number;
  diiCashCr: number;
  netInstCr: number;
  fiiIdxFutCr: number;
  fiiIdxOptCr: number;
  fiiStkFutCr: number;
  fiiStkOptCr: number;
  fiiCumCr: number;
  diiCumCr: number;
  netCumCr: number;
  niftyClose: number | null;
  niftyChgPct: number | null;
  vixClose: number | null;
  idxFutBreakdown: FiiDiiChildItem[];
}

export interface FiiDiiFlowPayload {
  source: 'stockedge-live' | 'disk-cache';
  updatedAt: number;
  latest: FiiDiiDayEntry | null;
  summary: {
    daysCount: number;
    fii5D: number;
    dii5D: number;
    net5D: number;
    fii10D: number;
    dii10D: number;
    net10D: number;
    idxFut5D: number;
    idxFut10D: number;
    fiiStreak: number; // positive = buy days, negative = sell days
    diiStreak: number;
    biasLabel: string;
  };
  days: FiiDiiDayEntry[];
}

export interface MostActiveRow {
  ticker: string;
  name: string;
  sector: string;
  close: number;
  changePct: number;
  gapPct: number | null;
  rvol: number | null;
  turnoverCr: number;
  dist52wHighPct: number | null;
  tag: string;
}

export interface MostActiveTapePayload {
  updatedAt: number;
  universeCount: number;
  tabs: {
    rvol: MostActiveRow[];
    gaps: MostActiveRow[];
    breakouts: MostActiveRow[];
    movers: MostActiveRow[];
  };
}

const STOCKEDGE_FII_URL = 'https://api.stockedge.com/Api/FIIDashboardApi/GetLatestFIIActivities?lang=en';
const FLOW_TTL_MS = 15 * 60 * 1000;
const CACHE_FILE = path.join(process.cwd(), 'cache', 'fii_dii_flow.json');

let memoryFlowCache: FiiDiiFlowPayload | null = null;
let inFlightFlowPromise: Promise<FiiDiiFlowPayload | null> | null = null;

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function formatShortDate(ymd: string): string {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return ymd;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  return `${day} ${months[mo] || m[2]}`;
}

function computeStreak(vals: number[]): number {
  if (!vals.length) return 0;
  const last = vals[vals.length - 1];
  if (last === 0) return 0;
  const sign = last > 0 ? 1 : -1;
  let count = 0;
  for (let i = vals.length - 1; i >= 0; i--) {
    if (sign > 0 && vals[i] > 0) count++;
    else if (sign < 0 && vals[i] < 0) count++;
    else break;
  }
  return sign * count;
}

function deriveBiasLabel(fii5D: number, dii5D: number, idxFut5D: number): string {
  const net = fii5D + dii5D;
  if (fii5D > 1500 && dii5D > 0) return 'Dual Inflow';
  if (fii5D < -1500 && dii5D > Math.abs(fii5D) * 0.7) return 'DII Absorbing FII';
  if (fii5D < -1500 && idxFut5D < -1000) return 'FII Risk-Off';
  if (fii5D > 1000 && idxFut5D > 500) return 'FII Risk-On';
  if (net > 1000) return 'Net Institutional Buy';
  if (net < -1000) return 'Net Institutional Sell';
  return 'Balanced Flow';
}

function normalizeRawDays(rawList: any[], source: 'stockedge-live' | 'disk-cache'): FiiDiiFlowPayload | null {
  if (!Array.isArray(rawList) || !rawList.length) return null;

  const parsed: Array<Omit<FiiDiiDayEntry, 'fiiCumCr' | 'diiCumCr' | 'netCumCr'>> = [];
  const seen = new Set<string>();

  for (const row of rawList) {
    const rawDate = String(row?.Date || row?.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || seen.has(rawDate)) continue;
    seen.add(rawDate);

    const items: any[] = Array.isArray(row?.FIIDIIData) ? row.FIIDIIData : [];
    const pick = (shortName: string, nameContains: string) =>
      items.find(
        (x) =>
          String(x?.ShortName || '').toLowerCase() === shortName.toLowerCase() ||
          String(x?.Name || '').toLowerCase().includes(nameContains.toLowerCase())
      );

    const fiiCm = pick('FII CM*', 'fii cash');
    const diiCm = pick('DII CM*', 'dii cash');
    const idxFut = pick('FII Idx Fut', 'index futures');
    const idxOpt = pick('FII Idx Opt', 'index options');
    const stkFut = pick('FII Stk Fut', 'stock futures');
    const stkOpt = pick('FII Stk Opt', 'stock options');

    const fiiCashCr = round2(Number(fiiCm?.Value ?? 0) || 0);
    const diiCashCr = round2(Number(diiCm?.Value ?? 0) || 0);
    const netInstCr = round2(fiiCashCr + diiCashCr);
    const fiiIdxFutCr = round2(Number(idxFut?.Value ?? 0) || 0);
    const fiiIdxOptCr = round2(Number(idxOpt?.Value ?? 0) || 0);
    const fiiStkFutCr = round2(Number(stkFut?.Value ?? 0) || 0);
    const fiiStkOptCr = round2(Number(stkOpt?.Value ?? 0) || 0);

    const idxFutBreakdown: FiiDiiChildItem[] = Array.isArray(idxFut?.ChildData)
      ? idxFut.ChildData.filter((c: any) => Number.isFinite(Number(c?.Value)) && Math.abs(Number(c.Value)) > 0.01)
          .map((c: any) => ({
            name: String(c.Name || c.ShortName || ''),
            shortName: String(c.ShortName || c.Name || ''),
            valueCr: round2(Number(c.Value)),
          }))
      : [];

    const closeArr: any[] = Array.isArray(row?.ClosePrice) ? row.ClosePrice : [];
    const niftyObj = closeArr.find((x) => String(x?.Symbol || '').toUpperCase() === 'NIFTY');
    const vixObj = closeArr.find((x) => String(x?.Symbol || '').toUpperCase().includes('VIX'));

    parsed.push({
      date: rawDate,
      label: formatShortDate(rawDate),
      fiiCashCr,
      diiCashCr,
      netInstCr,
      fiiIdxFutCr,
      fiiIdxOptCr,
      fiiStkFutCr,
      fiiStkOptCr,
      niftyClose: niftyObj && Number.isFinite(Number(niftyObj.C)) ? round2(Number(niftyObj.C)) : null,
      niftyChgPct: niftyObj && Number.isFinite(Number(niftyObj.CZG)) ? round2(Number(niftyObj.CZG)) : null,
      vixClose: vixObj && Number.isFinite(Number(vixObj.C)) ? round2(Number(vixObj.C)) : null,
      idxFutBreakdown,
    });
  }

  if (!parsed.length) return null;

  // Sort chronologically (oldest → newest) and keep last 10 trading sessions
  parsed.sort((a, b) => a.date.localeCompare(b.date));
  const last10 = parsed.slice(-10);

  let fiiCum = 0;
  let diiCum = 0;
  let netCum = 0;
  const days: FiiDiiDayEntry[] = last10.map((d) => {
    fiiCum += d.fiiCashCr;
    diiCum += d.diiCashCr;
    netCum += d.netInstCr;
    return {
      ...d,
      fiiCumCr: round2(fiiCum),
      diiCumCr: round2(diiCum),
      netCumCr: round2(netCum),
    };
  });

  const last5 = days.slice(-5);
  const sum = (arr: FiiDiiDayEntry[], fn: (d: FiiDiiDayEntry) => number) =>
    round2(arr.reduce((acc, item) => acc + fn(item), 0));

  const fii5D = sum(last5, (d) => d.fiiCashCr);
  const dii5D = sum(last5, (d) => d.diiCashCr);
  const net5D = sum(last5, (d) => d.netInstCr);
  const fii10D = sum(days, (d) => d.fiiCashCr);
  const dii10D = sum(days, (d) => d.diiCashCr);
  const net10D = sum(days, (d) => d.netInstCr);
  const idxFut5D = sum(last5, (d) => d.fiiIdxFutCr);
  const idxFut10D = sum(days, (d) => d.fiiIdxFutCr);

  return {
    source,
    updatedAt: Date.now(),
    latest: days[days.length - 1] || null,
    summary: {
      daysCount: days.length,
      fii5D,
      dii5D,
      net5D,
      fii10D,
      dii10D,
      net10D,
      idxFut5D,
      idxFut10D,
      fiiStreak: computeStreak(days.map((d) => d.fiiCashCr)),
      diiStreak: computeStreak(days.map((d) => d.diiCashCr)),
      biasLabel: deriveBiasLabel(fii5D, dii5D, idxFut5D),
    },
    days,
  };
}

function readDiskCache(): FiiDiiFlowPayload | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (Array.isArray(raw?.rawDays)) {
      return normalizeRawDays(raw.rawDays, 'disk-cache');
    }
    return null;
  } catch {
    return null;
  }
}

function writeDiskCache(rawDays: any[]): void {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify({ savedAt: Date.now(), rawDays }, null, 0), 'utf8');
  } catch {
    // Non-fatal
  }
}

export async function getInstitutionalFlowData(force = false): Promise<FiiDiiFlowPayload | null> {
  if (!force && memoryFlowCache && Date.now() - memoryFlowCache.updatedAt < FLOW_TTL_MS) {
    return memoryFlowCache;
  }
  if (inFlightFlowPromise) return inFlightFlowPromise;

  inFlightFlowPromise = (async () => {
    try {
      const res = await fetch(STOCKEDGE_FII_URL, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json) && json.length > 0) {
          const payload = normalizeRawDays(json, 'stockedge-live');
          if (payload) {
            memoryFlowCache = payload;
            writeDiskCache(json.slice(0, 15));
            return payload;
          }
        }
      }
    } catch {
      // Fall back to cache below
    }

    if (memoryFlowCache) return memoryFlowCache;
    const disk = readDiskCache();
    if (disk) {
      memoryFlowCache = disk;
      return disk;
    }
    return null;
  })().finally(() => {
    inFlightFlowPromise = null;
  });

  return inFlightFlowPromise;
}

export function buildMostActiveTape(universe: any[]): MostActiveTapePayload {
  const valid = (Array.isArray(universe) ? universe : []).filter((s) => {
    const close = Number(s?.close ?? s?.ltp ?? 0);
    const vol = Number(s?.volume ?? 0);
    const ticker = cleanEquitySymbol(s?.clean_ticker || s?.ticker || '');
    if (!ticker || !Number.isFinite(close) || close < 20) return false;
    const turnoverCr = (close * vol) / 1e7;
    // Require meaningful liquidity (at least ₹3 Cr traded or ≥100k shares)
    return turnoverCr >= 3 || vol >= 100_000;
  });

  const rows: MostActiveRow[] = valid.map((s) => {
    const ticker = cleanEquitySymbol(s.clean_ticker || s.ticker || '');
    const name = String(s.description || s.company_name || s.name || ticker).trim();
    const sector = String(s.sector || 'NSE').trim() || 'NSE';
    const close = round2(Number(s.close ?? s.ltp ?? 0));
    const vol = Number(s.volume ?? 0) || 0;
    const turnoverCr = round2((close * vol) / 1e7);
    const chgRaw = Number(s.change ?? s.change_pct ?? 0);
    const changePct = Number.isFinite(chgRaw) ? round2(chgRaw) : 0;
    const gapRaw = Number(s.gap);
    const gapPct = Number.isFinite(gapRaw) ? round2(gapRaw) : null;
    const rvolRaw = Number(s.relative_volume_10d_calc ?? s.relative_volume);
    const rvol = Number.isFinite(rvolRaw) && rvolRaw > 0 && rvolRaw < 100 ? round2(rvolRaw) : null;
    const hi52 = Number(s.price_52_week_high ?? 0);
    const dist52wHighPct = hi52 > 0 ? round2(((close - hi52) / hi52) * 100) : null;

    return {
      ticker,
      name,
      sector,
      close,
      changePct,
      gapPct,
      rvol,
      turnoverCr,
      dist52wHighPct,
      tag: '',
    };
  });

  const rvol = rows
    .filter((r) => r.rvol !== null && r.rvol >= 1.5 && r.turnoverCr >= 5)
    .sort((a, b) => (b.rvol || 0) - (a.rvol || 0))
    .slice(0, 8)
    .map((r) => ({ ...r, tag: `${r.rvol!.toFixed(1)}x` }));

  const gaps = rows
    .filter((r) => r.gapPct !== null && Math.abs(r.gapPct) >= 2.0 && r.turnoverCr >= 5)
    .sort((a, b) => Math.abs(b.gapPct || 0) - Math.abs(a.gapPct || 0))
    .slice(0, 8)
    .map((r) => ({ ...r, tag: `${r.gapPct! >= 0 ? '+' : ''}${r.gapPct!.toFixed(1)}%` }));

  const breakouts = rows
    .filter(
      (r) =>
        r.dist52wHighPct !== null &&
        r.dist52wHighPct >= -2.0 &&
        r.changePct > 0 &&
        (r.rvol || 0) >= 1.2 &&
        r.turnoverCr >= 5
    )
    .sort((a, b) => (b.rvol || 0) - (a.rvol || 0))
    .slice(0, 8)
    .map((r) => ({ ...r, tag: r.rvol ? `${r.rvol.toFixed(1)}x` : '52W' }));

  const movers = rows
    .filter((r) => Math.abs(r.changePct) >= 5.0 && r.turnoverCr >= 5)
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, 8)
    .map((r) => ({ ...r, tag: `${r.changePct >= 0 ? '+' : ''}${r.changePct.toFixed(1)}%` }));

  return {
    updatedAt: Date.now(),
    universeCount: valid.length,
    tabs: {
      rvol,
      gaps,
      breakouts,
      movers,
    },
  };
}
