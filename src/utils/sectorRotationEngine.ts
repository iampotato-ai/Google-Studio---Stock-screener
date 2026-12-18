import yahooFinanceModule from 'yahoo-finance2';
import { RRG_SECTOR_CONSTITUENTS, SectorSignalSummary } from './rrgEngine.js';

const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

export type RotationLookback = '1m' | '3m' | '6m' | '10m' | '12m' | 'blended';
export type RotationCashFilter = 'none' | 'sma10' | 'abs_pos';
export type RotationWeighting = 'raw' | 'vol_adj';
export type RotationRebalanceFreq = 'monthly' | 'quarterly';

export interface SectorEtfMeta {
  symbol: string;
  yfSymbol: string;
  name: string;
  isProxy: boolean;
}

export const NSE_SECTOR_ETFS: Record<string, SectorEtfMeta> = {
  'Financial Services': {
    symbol: 'BANKBEES',
    yfSymbol: 'BANKBEES.NS',
    name: 'Nippon India ETF Bank BeES',
    isProxy: false
  },
  IT: {
    symbol: 'ITBEES',
    yfSymbol: 'ITBEES.NS',
    name: 'Nippon India ETF Nifty IT',
    isProxy: false
  },
  Auto: {
    symbol: 'AUTOBEES',
    yfSymbol: 'AUTOBEES.NS',
    name: 'Nippon India ETF Nifty Auto',
    isProxy: false
  },
  Metals: {
    symbol: 'METALIETF',
    yfSymbol: 'METALIETF.NS',
    name: 'ICICI Pru Nifty Metal ETF',
    isProxy: false
  },
  Energy: {
    symbol: 'CPSEETF',
    yfSymbol: 'CPSEETF.NS',
    name: 'CPSE ETF (Energy & PSU)',
    isProxy: true
  },
  Healthcare: {
    symbol: 'PHARMABEES',
    yfSymbol: 'PHARMABEES.NS',
    name: 'Nippon India ETF Nifty Pharma',
    isProxy: false
  },
  'Capital Goods': {
    symbol: 'MAKEINDIA',
    yfSymbol: 'MAKEINDIA.NS',
    name: 'Mirae Asset India Mfg ETF',
    isProxy: true
  },
  Infrastructure: {
    symbol: 'INFRAIETF',
    yfSymbol: 'INFRAIETF.NS',
    name: 'ICICI Pru Nifty Infra ETF',
    isProxy: false
  },
  Consumer: {
    symbol: 'CONSUMBEES',
    yfSymbol: 'CONSUMBEES.NS',
    name: 'Nippon India ETF Consumption',
    isProxy: false
  },
  Chemicals: {
    symbol: 'MID150BEES',
    yfSymbol: 'MID150BEES.NS',
    name: 'Midcap 150 ETF (Spec. Chem Proxy)',
    isProxy: true
  },
  Industrial: {
    symbol: 'MAKEINDIA',
    yfSymbol: 'MAKEINDIA.NS',
    name: 'India Manufacturing ETF Proxy',
    isProxy: true
  }
};

export const CASH_ETF_META: SectorEtfMeta = {
  symbol: 'LIQUIDBEES',
  yfSymbol: 'LIQUIDBEES.NS',
  name: 'Nippon India ETF Liquid BeES',
  isProxy: false
};

interface MonthlyPoint {
  ym: string; // YYYY-MM
  date: string; // YYYY-MM-DD
  close: number;
}

interface EtfQuoteSnapshot {
  symbol: string;
  name: string;
  isProxy: boolean;
  ltp: number | null;
  changePct: number | null;
  ret1m: number | null;
}

interface MonthlyMatrixCache {
  fetchedAt: number;
  months: string[]; // YYYY-MM sorted ascending
  monthDates: string[]; // YYYY-MM-DD
  benchmarkCloses: number[]; // ^NSEI aligned
  sectorCloses: Record<string, number[]>; // Base-100 equal-weight sector composite aligned to months
}

const MONTHLY_CACHE_TTL_MS = 30 * 60 * 1000;
const ETF_CACHE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 9000;
const CASH_MONTHLY_RETURN = 0.0052; // ~6.4% annualized LIQUIDBEES / T-bill yield
const SLIPPAGE_PER_UNIT_TURNOVER = 0.001; // 10 bps per rotated weight unit

let monthlyMatrixCache: MonthlyMatrixCache | null = null;
let monthlyMatrixInFlight: Promise<MonthlyMatrixCache> | null = null;
let etfQuotesCache: { fetchedAt: number; map: Record<string, EtfQuoteSnapshot> } | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Yahoo Finance timeout')), ms);
    promise
      .then((v) => {
        clearTimeout(timer);
        resolve(v);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function toYearMonth(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!y || !m || m < 1 || m > 12) return ym;
  return `${names[m - 1]} ${String(y).slice(2)}`;
}

async function fetchMonthlyQuotes(yfSymbol: string, yearsBack = 6.3): Promise<MonthlyPoint[]> {
  const startDate = new Date(Date.now() - Math.round(yearsBack * 365.25 * 86400000));
  try {
    const res: any = await withTimeout(
      yahooFinance.chart(yfSymbol, { period1: startDate, interval: '1mo' }, { validateResult: false }),
      FETCH_TIMEOUT_MS
    );
    const rawQuotes = (res?.quotes || []).filter((q: any) => q && Number(q.close) > 0 && q.date);
    const byYm = new Map<string, MonthlyPoint>();
    for (const q of rawQuotes) {
      const d = new Date(q.date);
      if (isNaN(d.getTime())) continue;
      const ym = toYearMonth(d);
      // Keep the latest bar within a given YYYY-MM (Yahoo occasionally emits current partial month twice)
      const prev = byYm.get(ym);
      const iso = toIsoDate(d);
      if (!prev || iso >= prev.date) {
        byYm.set(ym, {
          ym,
          date: iso,
          close: Number(q.adjclose ?? q.close)
        });
      }
    }
    return Array.from(byYm.values()).sort((a, b) => a.ym.localeCompare(b.ym));
  } catch {
    return [];
  }
}

async function getMonthlySectorMatrix(forceRefresh = false): Promise<MonthlyMatrixCache> {
  const now = Date.now();
  if (!forceRefresh && monthlyMatrixCache && now - monthlyMatrixCache.fetchedAt < MONTHLY_CACHE_TTL_MS && monthlyMatrixCache.months.length >= 24) {
    return monthlyMatrixCache;
  }
  if (!forceRefresh && monthlyMatrixInFlight) {
    return monthlyMatrixInFlight;
  }

  monthlyMatrixInFlight = (async () => {
    try {
      const anchor = await fetchMonthlyQuotes('^NSEI', 6.3);
      if (anchor.length < 18) {
        if (monthlyMatrixCache) return monthlyMatrixCache;
        throw new Error('Insufficient Nifty 50 monthly history from upstream feed');
      }

      const months = anchor.map((p) => p.ym);
      const monthDates = anchor.map((p) => p.date);
      const benchmarkCloses = anchor.map((p) => p.close);

      const allUniqueSymbols = Array.from(new Set(Object.values(RRG_SECTOR_CONSTITUENTS).flat()));
      const symMap = new Map<string, Map<string, number>>();

      const BATCH_SIZE = 14;
      for (let i = 0; i < allUniqueSymbols.length; i += BATCH_SIZE) {
        const batch = allUniqueSymbols.slice(i, i + BATCH_SIZE);
        await Promise.all(
          batch.map(async (sym) => {
            const pts = await fetchMonthlyQuotes(sym, 6.3);
            if (pts.length >= 14) {
              const ymMap = new Map<string, number>();
              for (const p of pts) ymMap.set(p.ym, p.close);
              symMap.set(sym, ymMap);
            }
          })
        );
      }

      // Build equal-weight rebalanced monthly composite index (base 100) per sector.
      // Computing month-to-month equal-weight average returns avoids survivorship/base-price distortion when a constituent IPO'd mid-period.
      const sectorCloses: Record<string, number[]> = {};
      for (const [sector, symbols] of Object.entries(RRG_SECTOR_CONSTITUENTS)) {
        const closes: number[] = new Array(months.length).fill(100);
        let level = 100;
        closes[0] = level;

        for (let t = 1; t < months.length; t++) {
          const prevYm = months[t - 1];
          const curYm = months[t];
          let sumRet = 0;
          let count = 0;
          for (const sym of symbols) {
            const m = symMap.get(sym);
            if (!m) continue;
            const c0 = m.get(prevYm);
            const c1 = m.get(curYm);
            if (c0 && c1 && c0 > 0 && c1 > 0) {
              const r = (c1 - c0) / c0;
              if (Number.isFinite(r) && r > -0.7 && r < 2.5) {
                sumRet += r;
                count++;
              }
            }
          }
          const avgRet = count > 0 ? sumRet / count : 0;
          level = level * (1 + avgRet);
          closes[t] = Number(level.toFixed(4));
        }
        sectorCloses[sector] = closes;
      }

      const fresh: MonthlyMatrixCache = {
        fetchedAt: Date.now(),
        months,
        monthDates,
        benchmarkCloses,
        sectorCloses
      };
      monthlyMatrixCache = fresh;
      return fresh;
    } finally {
      monthlyMatrixInFlight = null;
    }
  })();

  return monthlyMatrixInFlight;
}

async function getSectorEtfQuotes(forceRefresh = false): Promise<Record<string, EtfQuoteSnapshot>> {
  const now = Date.now();
  if (!forceRefresh && etfQuotesCache && now - etfQuotesCache.fetchedAt < ETF_CACHE_TTL_MS) {
    return etfQuotesCache.map;
  }

  const uniqueEtfs = new Map<string, SectorEtfMeta>();
  for (const meta of Object.values(NSE_SECTOR_ETFS)) {
    uniqueEtfs.set(meta.symbol, meta);
  }
  uniqueEtfs.set(CASH_ETF_META.symbol, CASH_ETF_META);

  const result: Record<string, EtfQuoteSnapshot> = {};
  const startDate = new Date(now - 45 * 86400000);

  await Promise.all(
    Array.from(uniqueEtfs.values()).map(async (meta) => {
      try {
        const res: any = await withTimeout(
          yahooFinance.chart(meta.yfSymbol, { period1: startDate, interval: '1d' }, { validateResult: false }),
          6000
        );
        const quotes = (res?.quotes || []).filter((q: any) => q && Number(q.close) > 0);
        if (quotes.length >= 2) {
          const last = Number(quotes[quotes.length - 1].close);
          const prev = Number(quotes[quotes.length - 2].close);
          const idx1m = Math.max(0, quotes.length - 22);
          const close1m = Number(quotes[idx1m].close);
          result[meta.symbol] = {
            symbol: meta.symbol,
            name: meta.name,
            isProxy: meta.isProxy,
            ltp: Number(last.toFixed(2)),
            changePct: prev > 0 ? Number((((last - prev) / prev) * 100).toFixed(2)) : null,
            ret1m: close1m > 0 ? Number((((last - close1m) / close1m) * 100).toFixed(2)) : null
          };
          return;
        }
      } catch {
        // graceful fallback below
      }
      result[meta.symbol] = {
        symbol: meta.symbol,
        name: meta.name,
        isProxy: meta.isProxy,
        ltp: null,
        changePct: null,
        ret1m: null
      };
    })
  );

  etfQuotesCache = { fetchedAt: Date.now(), map: result };
  return result;
}

function pctReturn(series: number[], idx: number, lag: number): number | null {
  if (idx - lag < 0 || idx >= series.length) return null;
  const c0 = series[idx - lag];
  const c1 = series[idx];
  if (!c0 || c0 <= 0 || !c1 || c1 <= 0) return null;
  return ((c1 - c0) / c0) * 100;
}

function computeSma(series: number[], idx: number, period: number): number | null {
  if (idx < period - 1 || idx >= series.length) return null;
  let sum = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    sum += series[i];
  }
  return sum / period;
}

function computeAnnualizedVol(series: number[], idx: number, window = 12): number | null {
  const start = Math.max(1, idx - window + 1);
  if (idx - start < 4) return null;
  const rets: number[] = [];
  for (let i = start; i <= idx; i++) {
    const c0 = series[i - 1];
    const c1 = series[i];
    if (c0 > 0 && c1 > 0) rets.push((c1 - c0) / c0);
  }
  if (rets.length < 4) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(12) * 100; // in %
}

interface SectorScoreAtBar {
  sector: string;
  ret1m: number | null;
  ret3m: number | null;
  ret6m: number | null;
  ret10m: number | null;
  ret12m: number | null;
  blendedScore: number | null;
  volAnn: number | null;
  volAdjScore: number | null;
  activeScore: number;
  sma10: number | null;
  aboveSma10: boolean;
  distSma10Pct: number | null;
  passesCashFilter: boolean;
}

function scoreSectorsAtIndex(
  sectorCloses: Record<string, number[]>,
  idx: number,
  lookback: RotationLookback,
  weighting: RotationWeighting,
  cashFilter: RotationCashFilter
): SectorScoreAtBar[] {
  const rows: SectorScoreAtBar[] = [];

  for (const [sector, series] of Object.entries(sectorCloses)) {
    const ret1m = pctReturn(series, idx, 1);
    const ret3m = pctReturn(series, idx, 3);
    const ret6m = pctReturn(series, idx, 6);
    const ret10m = pctReturn(series, idx, 10);
    const ret12m = pctReturn(series, idx, 12);

    const blendParts = [ret1m, ret3m, ret6m, ret12m].filter((v): v is number => v !== null);
    const blendedScore = blendParts.length > 0 ? blendParts.reduce((a, b) => a + b, 0) / blendParts.length : null;
    const volAnn = computeAnnualizedVol(series, idx, 12);

    let rawScore: number | null = null;
    if (lookback === '1m') rawScore = ret1m;
    else if (lookback === '3m') rawScore = ret3m;
    else if (lookback === '6m') rawScore = ret6m;
    else if (lookback === '10m') rawScore = ret10m;
    else if (lookback === '12m') rawScore = ret12m;
    else rawScore = blendedScore;

    const safeRaw = rawScore ?? -999;
    const volAdjScore =
      rawScore !== null && volAnn !== null && volAnn > 2
        ? (rawScore / volAnn) * 15 // scaled to familiar percentage-like units
        : rawScore;

    const activeScore = weighting === 'vol_adj' ? (volAdjScore ?? safeRaw) : safeRaw;

    const curClose = series[idx];
    const sma10 = computeSma(series, idx, 10);
    const aboveSma10 = sma10 !== null ? curClose >= sma10 : true;
    const distSma10Pct = sma10 !== null && sma10 > 0 ? ((curClose - sma10) / sma10) * 100 : null;

    let passesCashFilter = true;
    if (cashFilter === 'sma10') {
      passesCashFilter = aboveSma10;
    } else if (cashFilter === 'abs_pos') {
      // Antonacci absolute momentum: trailing score > cash hurdle (~0.5% * lookback months or > 0)
      passesCashFilter = (rawScore ?? -1) > 0;
    }

    rows.push({
      sector,
      ret1m: ret1m !== null ? Number(ret1m.toFixed(2)) : null,
      ret3m: ret3m !== null ? Number(ret3m.toFixed(2)) : null,
      ret6m: ret6m !== null ? Number(ret6m.toFixed(2)) : null,
      ret10m: ret10m !== null ? Number(ret10m.toFixed(2)) : null,
      ret12m: ret12m !== null ? Number(ret12m.toFixed(2)) : null,
      blendedScore: blendedScore !== null ? Number(blendedScore.toFixed(2)) : null,
      volAnn: volAnn !== null ? Number(volAnn.toFixed(1)) : null,
      volAdjScore: volAdjScore !== null ? Number(volAdjScore.toFixed(2)) : null,
      activeScore: Number(activeScore.toFixed(2)),
      sma10: sma10 !== null ? Number(sma10.toFixed(2)) : null,
      aboveSma10,
      distSma10Pct: distSma10Pct !== null ? Number(distSma10Pct.toFixed(2)) : null,
      passesCashFilter
    });
  }

  rows.sort((a, b) => b.activeScore - a.activeScore);
  return rows;
}

function estimateTradingDaysToMonthEnd(now = new Date()): {
  nextRebalanceDate: string;
  tradingDaysLeft: number;
  currentMonthLabel: string;
} {
  // Compute remaining Mon–Fri sessions in current calendar month (IST)
  const istMs = now.getTime() + 5.5 * 3600000;
  const ist = new Date(istMs);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const todayDay = ist.getUTCDate();

  const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  let tradingDaysLeft = 0;
  let lastTradingDay = lastDayOfMonth;

  for (let d = lastDayOfMonth; d >= 1; d--) {
    const dow = new Date(Date.UTC(year, month, d)).getUTCDay();
    if (dow !== 0 && dow !== 6) {
      lastTradingDay = d;
      break;
    }
  }

  for (let d = todayDay + 1; d <= lastDayOfMonth; d++) {
    const dow = new Date(Date.UTC(year, month, d)).getUTCDay();
    if (dow !== 0 && dow !== 6) tradingDaysLeft++;
  }

  const nextReb = new Date(Date.UTC(year, month, lastTradingDay));
  const ym = `${year}-${String(month + 1).padStart(2, '0')}`;
  return {
    nextRebalanceDate: toIsoDate(nextReb),
    tradingDaysLeft,
    currentMonthLabel: formatMonthLabel(ym)
  };
}

export async function computeSectorRotation(options: {
  lookback?: RotationLookback;
  topN?: number;
  cashFilter?: RotationCashFilter;
  weighting?: RotationWeighting;
  years?: number;
  rebalanceFreq?: RotationRebalanceFreq;
  forceRefresh?: boolean;
  sectorSignals?: Record<string, SectorSignalSummary>;
}) {
  const lookback: RotationLookback = options.lookback || 'blended';
  const topN = Math.max(1, Math.min(4, Math.round(Number(options.topN) || 3)));
  const cashFilter: RotationCashFilter = options.cashFilter || 'sma10';
  const weighting: RotationWeighting = options.weighting || 'raw';
  const years = [1, 3, 5].includes(Number(options.years)) ? Number(options.years) : 5;
  const rebalanceFreq: RotationRebalanceFreq = options.rebalanceFreq === 'quarterly' ? 'quarterly' : 'monthly';
  const forceRefresh = Boolean(options.forceRefresh);
  const sectorSignals = options.sectorSignals || {};

  const [matrix, etfMap] = await Promise.all([
    getMonthlySectorMatrix(forceRefresh),
    getSectorEtfQuotes(forceRefresh)
  ]);

  const totalBars = matrix.months.length;
  const latestIdx = totalBars - 1;
  const prevIdx = Math.max(0, latestIdx - 1);

  const currentScores = scoreSectorsAtIndex(matrix.sectorCloses, latestIdx, lookback, weighting, cashFilter);
  const prevScores = scoreSectorsAtIndex(matrix.sectorCloses, prevIdx, lookback, weighting, cashFilter);

  const prevRankMap = new Map<string, number>();
  prevScores.forEach((row, idx) => prevRankMap.set(row.sector, idx + 1));

  // Build prior month-end held weights (for Rebalance Diff)
  const prevWeights = new Map<string, number>();
  const slotWeight = Number((100 / topN).toFixed(1));
  prevScores.slice(0, topN).forEach((row) => {
    if (row.passesCashFilter) {
      prevWeights.set(row.sector, slotWeight);
    }
  });

  // Build current live rankings + allocation
  let cashSlots = 0;
  const activeSectors: string[] = [];
  const nextWeights = new Map<string, number>();

  const rankings = currentScores.map((row, i) => {
    const rank = i + 1;
    const prevRank = prevRankMap.get(row.sector) ?? rank;
    const rankDelta = prevRank - rank; // positive = moved up

    let signal: 'HOLD' | 'CASH_SHIELD' | 'ON_DECK' | 'ROTATE_OUT' = 'ROTATE_OUT';
    let allocationPct = 0;
    if (rank <= topN) {
      if (row.passesCashFilter) {
        signal = 'HOLD';
        allocationPct = slotWeight;
        activeSectors.push(row.sector);
        nextWeights.set(row.sector, slotWeight);
      } else {
        signal = 'CASH_SHIELD';
        cashSlots++;
      }
    } else if (rank <= topN + 2) {
      signal = 'ON_DECK';
    }

    const etfMeta = NSE_SECTOR_ETFS[row.sector] || {
      symbol: 'NIFTYBEES',
      yfSymbol: 'NIFTYBEES.NS',
      name: 'Nifty 50 ETF Proxy',
      isProxy: true
    };
    const etfQuote = etfMap[etfMeta.symbol] || {
      symbol: etfMeta.symbol,
      name: etfMeta.name,
      isProxy: etfMeta.isProxy,
      ltp: null,
      changePct: null,
      ret1m: null
    };

    const sigSummary = sectorSignals[row.sector];
    const constituentTickers = (RRG_SECTOR_CONSTITUENTS[row.sector] || []).map((s) => s.replace(/\.NS$/i, ''));
    const topStocks =
      sigSummary && Array.isArray(sigSummary.topStocks) && sigSummary.topStocks.length > 0
        ? sigSummary.topStocks.slice(0, 6)
        : constituentTickers.slice(0, 5).map((ticker) => ({
            ticker,
            sector: row.sector,
            close: null,
            perf_w: null,
            perf_m: null,
            badges: [] as ('EP' | 'BS' | 'SCR')[],
            epScore: null,
            bsScore: null
          }));

    return {
      ...row,
      rank,
      prevMonthRank: prevRank,
      rankDelta,
      signal,
      allocationPct,
      etf: etfQuote,
      epCount: sigSummary?.epCount || 0,
      bullSnortCount: sigSummary?.bullSnortCount || 0,
      screenerCount: sigSummary?.screenerCount || 0,
      breadthAdv: sigSummary?.breadthAdv || 0,
      breadthDec: sigSummary?.breadthDec || 0,
      topStocks,
      constituents: constituentTickers
    };
  });

  const equityPct = Number(((activeSectors.length / topN) * 100).toFixed(1));
  const cashPct = Number((100 - equityPct).toFixed(1));
  const regimeVerdict =
    cashSlots === 0
      ? 'Risk-On · Full Equity Deployment'
      : activeSectors.length === 0
      ? 'Defensive · 100% Cash Shield (LIQUIDBEES)'
      : `Selective · ${equityPct.toFixed(0)}% Equity / ${cashPct.toFixed(0)}% Cash Shield`;

  // Compute Month-End Rebalance Diff (Previous Month-End vs Today's Live Ranking)
  const diffSectors = Array.from(new Set([...prevWeights.keys(), ...nextWeights.keys()]));
  const diff = diffSectors
    .map((sector) => {
      const pw = prevWeights.get(sector) || 0;
      const nw = nextWeights.get(sector) || 0;
      const rankObj = rankings.find((r) => r.sector === sector);
      const etfSym = rankObj?.etf?.symbol || NSE_SECTOR_ETFS[sector]?.symbol || 'NIFTYBEES';

      let action: 'KEEP' | 'BUY' | 'EXIT' | 'TO_CASH' = 'KEEP';
      let reason = `Rank #${rankObj?.rank ?? '--'} · Momentum intact`;
      if (pw > 0 && nw > 0) {
        action = 'KEEP';
        reason = `Remains Rank #${rankObj?.rank ?? '--'} (${rankObj?.activeScore >= 0 ? '+' : ''}${rankObj?.activeScore}%)`;
      } else if (pw === 0 && nw > 0) {
        action = 'BUY';
        reason = `Entered Top ${topN} at Rank #${rankObj?.rank ?? '--'} (${rankObj?.rankDelta && rankObj.rankDelta > 0 ? `+${rankObj.rankDelta} spots` : 'New leader'})`;
      } else if (pw > 0 && nw === 0) {
        if (rankObj?.signal === 'CASH_SHIELD') {
          action = 'TO_CASH';
          reason = `Rank #${rankObj.rank} breached ${cashFilter === 'sma10' ? '10M SMA' : 'positive trend'} → Park in LIQUIDBEES`;
        } else {
          action = 'EXIT';
          reason = `Dropped to Rank #${rankObj?.rank ?? '--'} (outside Top ${topN})`;
        }
      }

      return {
        sector,
        action,
        prevWeight: pw,
        nextWeight: nw,
        rank: rankObj?.rank ?? null,
        activeScore: rankObj?.activeScore ?? null,
        etfSymbol: etfSym,
        etfLtp: rankObj?.etf?.ltp ?? null,
        reason
      };
    })
    .sort((a, b) => {
      const order: Record<string, number> = { BUY: 0, KEEP: 1, TO_CASH: 2, EXIT: 3 };
      return (order[a.action] ?? 9) - (order[b.action] ?? 9);
    });

  // Add explicit LIQUIDBEES row in diff if cash weight changed or active
  const prevCashPct = Number((100 - Array.from(prevWeights.values()).reduce((a, b) => a + b, 0)).toFixed(1));
  if (cashPct > 0 || prevCashPct > 0) {
    diff.push({
      sector: 'Cash Shield (LIQUIDBEES)',
      action: cashPct > prevCashPct ? 'BUY' : cashPct < prevCashPct ? 'EXIT' : 'KEEP',
      prevWeight: Math.max(0, prevCashPct),
      nextWeight: Math.max(0, cashPct),
      rank: null,
      activeScore: Number((CASH_MONTHLY_RETURN * 12 * 100).toFixed(1)),
      etfSymbol: CASH_ETF_META.symbol,
      etfLtp: etfMap[CASH_ETF_META.symbol]?.ltp ?? 1000,
      reason:
        cashPct > 0
          ? `${cashSlots} of ${topN} slot(s) protected by ${cashFilter === 'sma10' ? '10M SMA' : 'Abs Momentum'} gate`
          : 'All slots back in Risk-On sectors'
    });
  }

  // --- True Walk-Forward Monthly Backtest (strictly out-of-sample) ---
  const minWarmup = 12; // Need 12 months for 12M / Blended / 10M SMA
  const desiredMonths = years * 12;
  const startIdx = Math.max(minWarmup, totalBars - 1 - desiredMonths);

  let stratEq = 100;
  let benchEq = 100;
  let stratPeak = 100;
  let benchPeak = 100;
  let maxStratDd = 0;
  let maxBenchDd = 0;

  const stratMonthlyRets: number[] = [];
  const benchMonthlyRets: number[] = [];
  let winMonths = 0;
  let beatBenchMonths = 0;
  let cashMonths = 0;
  let totalTurnover = 0;
  let prevHeldWeights: Record<string, number> = {};

  const equityCurve: Array<{
    ym: string;
    date: string;
    label: string;
    strategyEq: number;
    benchmarkEq: number;
    strategyDd: number;
    benchmarkDd: number;
    cashWeightPct: number;
    holdings: string[];
  }> = [];

  const monthlyLog: Array<{
    ym: string;
    label: string;
    holdings: string[];
    cashPct: number;
    monthRet: number;
    benchRet: number;
    alpha: number;
    turnoverPct: number;
  }> = [];

  if (startIdx < latestIdx) {
    // Anchor point at startIdx (base 100)
    equityCurve.push({
      ym: matrix.months[startIdx],
      date: matrix.monthDates[startIdx],
      label: formatMonthLabel(matrix.months[startIdx]),
      strategyEq: 100,
      benchmarkEq: 100,
      strategyDd: 0,
      benchmarkDd: 0,
      cashWeightPct: 0,
      holdings: []
    });

    for (let t = startIdx; t < latestIdx; t++) {
      const shouldRebalance =
        t === startIdx ||
        rebalanceFreq === 'monthly' ||
        (rebalanceFreq === 'quarterly' && (t - startIdx) % 3 === 0);

      let targetWeights: Record<string, number> = { ...prevHeldWeights };

      if (shouldRebalance) {
        const scoresAtT = scoreSectorsAtIndex(matrix.sectorCloses, t, lookback, weighting, cashFilter);
        targetWeights = {};
        let cSlots = 0;
        for (const s of scoresAtT.slice(0, topN)) {
          if (s.passesCashFilter) {
            targetWeights[s.sector] = 1 / topN;
          } else {
            cSlots++;
          }
        }
        if (cSlots > 0) {
          targetWeights['__CASH__'] = cSlots / topN;
        }
      }

      // Compute one-way portfolio turnover (0..1)
      const allKeys = new Set([...Object.keys(prevHeldWeights), ...Object.keys(targetWeights)]);
      let l1Diff = 0;
      for (const k of allKeys) {
        l1Diff += Math.abs((targetWeights[k] || 0) - (prevHeldWeights[k] || 0));
      }
      const oneWayTurnover = t === startIdx ? 0 : l1Diff / 2;
      totalTurnover += oneWayTurnover;
      prevHeldWeights = targetWeights;

      // Realized return over (t -> t+1)
      let portRet = 0;
      const heldNames: string[] = [];
      for (const [sec, w] of Object.entries(targetWeights)) {
        if (sec === '__CASH__') {
          portRet += w * CASH_MONTHLY_RETURN;
        } else {
          heldNames.push(sec);
          const ser = matrix.sectorCloses[sec];
          const c0 = ser?.[t] || 100;
          const c1 = ser?.[t + 1] || c0;
          const r = c0 > 0 ? (c1 - c0) / c0 : 0;
          portRet += w * r;
        }
      }

      // Deduct realistic execution friction on rotated portion
      portRet -= oneWayTurnover * SLIPPAGE_PER_UNIT_TURNOVER * 2;

      const b0 = matrix.benchmarkCloses[t];
      const b1 = matrix.benchmarkCloses[t + 1];
      const bRet = b0 > 0 ? (b1 - b0) / b0 : 0;

      stratEq *= 1 + portRet;
      benchEq *= 1 + bRet;

      if (stratEq > stratPeak) stratPeak = stratEq;
      if (benchEq > benchPeak) benchPeak = benchEq;

      const sDd = ((stratEq - stratPeak) / stratPeak) * 100;
      const bDd = ((benchEq - benchPeak) / benchPeak) * 100;
      if (sDd < maxStratDd) maxStratDd = sDd;
      if (bDd < maxBenchDd) maxBenchDd = bDd;

      stratMonthlyRets.push(portRet);
      benchMonthlyRets.push(bRet);
      if (portRet > 0) winMonths++;
      if (portRet > bRet) beatBenchMonths++;
      const cWeightPct = Math.round((targetWeights['__CASH__'] || 0) * 100);
      if (cWeightPct > 0) cashMonths++;

      const nextYm = matrix.months[t + 1];
      const nextLabel = formatMonthLabel(nextYm);

      equityCurve.push({
        ym: nextYm,
        date: matrix.monthDates[t + 1],
        label: nextLabel,
        strategyEq: Number(stratEq.toFixed(2)),
        benchmarkEq: Number(benchEq.toFixed(2)),
        strategyDd: Number(sDd.toFixed(2)),
        benchmarkDd: Number(bDd.toFixed(2)),
        cashWeightPct: cWeightPct,
        holdings: heldNames
      });

      monthlyLog.push({
        ym: nextYm,
        label: nextLabel,
        holdings: heldNames,
        cashPct: cWeightPct,
        monthRet: Number((portRet * 100).toFixed(2)),
        benchRet: Number((bRet * 100).toFixed(2)),
        alpha: Number(((portRet - bRet) * 100).toFixed(2)),
        turnoverPct: Number((oneWayTurnover * 100).toFixed(0))
      });
    }
  }

  const nMonths = stratMonthlyRets.length;
  const yrsActual = Math.max(0.25, nMonths / 12);
  const strategyCagr = nMonths > 0 ? (Math.pow(stratEq / 100, 1 / yrsActual) - 1) * 100 : 0;
  const benchmarkCagr = nMonths > 0 ? (Math.pow(benchEq / 100, 1 / yrsActual) - 1) * 100 : 0;

  const calcSharpe = (rets: number[]) => {
    if (rets.length < 3) return 0;
    const rfMonthly = CASH_MONTHLY_RETURN;
    const excess = rets.map((r) => r - rfMonthly);
    const mean = excess.reduce((a, b) => a + b, 0) / excess.length;
    const variance = excess.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, excess.length - 1);
    const sd = Math.sqrt(variance);
    return sd > 1e-6 ? (mean / sd) * Math.sqrt(12) : 0;
  };

  const rebCal = estimateTradingDaysToMonthEnd();

  return {
    config: {
      lookback,
      topN,
      cashFilter,
      weighting,
      years,
      rebalanceFreq
    },
    asOfDate: matrix.monthDates[latestIdx],
    currentMonthYm: matrix.months[latestIdx],
    cashEtf: etfMap[CASH_ETF_META.symbol] || {
      symbol: CASH_ETF_META.symbol,
      name: CASH_ETF_META.name,
      isProxy: false,
      ltp: 1000,
      changePct: 0,
      ret1m: 0.52
    },
    allocation: {
      equityPct,
      cashPct,
      activeSectors,
      cashSlots,
      regimeVerdict
    },
    rankings,
    rebalance: {
      asOfDate: matrix.monthDates[latestIdx],
      currentMonthLabel: rebCal.currentMonthLabel,
      nextRebalanceDate: rebCal.nextRebalanceDate,
      tradingDaysLeft: rebCal.tradingDaysLeft,
      prevMonthLabel: formatMonthLabel(matrix.months[prevIdx]),
      prevMonthTopSectors: Array.from(prevWeights.keys()),
      diff
    },
    backtest: {
      equityCurve,
      monthlyLog: monthlyLog.reverse(), // newest month first for table readability
      metrics: {
        strategyCagr: Number(strategyCagr.toFixed(1)),
        benchmarkCagr: Number(benchmarkCagr.toFixed(1)),
        excessCagr: Number((strategyCagr - benchmarkCagr).toFixed(1)),
        strategyMaxDd: Number(maxStratDd.toFixed(1)),
        benchmarkMaxDd: Number(maxBenchDd.toFixed(1)),
        strategySharpe: Number(calcSharpe(stratMonthlyRets).toFixed(2)),
        benchmarkSharpe: Number(calcSharpe(benchMonthlyRets).toFixed(2)),
        winMonthsPct: nMonths > 0 ? Number(((winMonths / nMonths) * 100).toFixed(0)) : 0,
        beatBenchmarkMonthsPct: nMonths > 0 ? Number(((beatBenchMonths / nMonths) * 100).toFixed(0)) : 0,
        avgMonthlyTurnoverPct: nMonths > 0 ? Number(((totalTurnover / nMonths) * 100).toFixed(0)) : 0,
        cashMonthsPct: nMonths > 0 ? Number(((cashMonths / nMonths) * 100).toFixed(0)) : 0,
        totalMonths: nMonths,
        finalValue1LStrategy: Math.round(stratEq * 1000),
        finalValue1LBenchmark: Math.round(benchEq * 1000)
      }
    }
  };
}
