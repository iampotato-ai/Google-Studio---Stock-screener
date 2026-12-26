export interface PeerCompRow {
  ticker: string;
  name: string;
  sector: string;
  industry: string;
  isSubject: boolean;
  close: number | null;
  changePct: number | null;
  mcapCr: number | null;
  turnoverCr: number | null;
  rvol: number | null;
  perfW: number | null;
  perf1M: number | null;
  perf3M: number | null;
  perf6M: number | null;
  perf1Y: number | null;
  dist52wHighPct: number | null;
  pe: number | null;
  pb: number | null;
  ps: number | null;
  evEbitda: number | null;
  roce: number | null;
  roe: number | null;
  opm: number | null;
  ebitdaMargin: number | null;
  netMargin: number | null;
  debtToEquity: number | null;
  salesYoY: number | null;
  epsYoY: number | null;
  rsScore: number | null;
}

export interface PeerCompsResult {
  subject: PeerCompRow;
  peers: PeerCompRow[];
  medians: Partial<Record<keyof PeerCompRow, number | null>>;
  ranks: {
    perf3M: number | null;
    perf6M: number | null;
    roce: number | null;
    salesYoY: number | null;
    epsYoY: number | null;
    pe: number | null;
    total: number;
  };
  matchScope: 'industry' | 'sector' | 'custom' | 'mixed';
  sector: string;
  industry: string;
  peVsMedianPct: number | null;
  universeCount: number;
}

export interface CompareSeriesItem {
  symbol: string;
  label: string;
  isBenchmark: boolean;
  startPrice: number;
  endPrice: number;
  totalReturnPct: number;
  alphaVsBenchPct: number | null;
  maxDrawdownPct: number;
  annVolPct: number | null;
  values: Array<number | null>;
  spreadValues: Array<number | null>;
}

export interface CompareSeriesResult {
  range: string;
  benchmarkSymbol: string;
  dates: string[];
  series: CompareSeriesItem[];
  cachedAt: number;
}

const COMP_BENCH_LABELS: Record<string, string> = {
  '^NSEI': 'NIFTY 50',
  '^CRSLDX': 'NIFTY 500',
  '^NSEBANK': 'NIFTY BANK',
  'NIFTY50': 'NIFTY 50',
  'NIFTY500': 'NIFTY 500',
  'NIFTYBANK': 'NIFTY BANK',
};

const COMP_BENCH_MAP: Record<string, string> = {
  NIFTY50: '^NSEI',
  NIFTY: '^NSEI',
  NIFTY500: '^CRSLDX',
  NIFTYBANK: '^NSEBANK',
  BANKNIFTY: '^NSEBANK',
};

const COMPARE_CACHE_TTL_MS = 5 * 60 * 1000;
const compareCache = new Map<string, CompareSeriesResult>();

export function cleanEquitySymbol(raw: string): string {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return '';
  if (s.startsWith('^')) return s;
  return s
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '')
    .replace(/[^A-Z0-9&_-]/g, '');
}

function toYahooTicker(raw: string): { key: string; yahoo: string; label: string; isBenchmark: boolean } {
  const upper = String(raw || '').trim().toUpperCase();
  if (COMP_BENCH_MAP[upper]) {
    const yahoo = COMP_BENCH_MAP[upper];
    return { key: yahoo, yahoo, label: COMP_BENCH_LABELS[yahoo] || yahoo, isBenchmark: true };
  }
  if (upper.startsWith('^')) {
    return { key: upper, yahoo: upper, label: COMP_BENCH_LABELS[upper] || upper.slice(1), isBenchmark: true };
  }
  const clean = cleanEquitySymbol(upper);
  return { key: clean, yahoo: `${clean}.NS`, label: clean, isBenchmark: false };
}

function numOrNull(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function normalizeText(v: any): string {
  return String(v || '').trim();
}

function mapStockToRow(s: any, isSubject: boolean, rsScore: number | null): PeerCompRow {
  const ticker = cleanEquitySymbol(s.clean_ticker || s.ticker || s.symbol || '');
  const close = numOrNull(s.close ?? s.ltp);
  const hi52 = numOrNull(s.price_52_week_high);
  const dist52wHighPct = close !== null && hi52 !== null && hi52 > 0
    ? Math.round(((close - hi52) / hi52) * 10000) / 100
    : null;
  const mcapCr = numOrNull(s.mkt_cap_cr ?? (s.market_cap_basic ? Number(s.market_cap_basic) / 1e7 : null));
  const turnoverCr = numOrNull(
    s.turnover_m ?? (close !== null && s.average_volume ? (close * Number(s.average_volume)) / 1e7 : null)
  );
  const existingRs = numOrNull(s.rs_rating ?? s.rsRating ?? s.mansfield_rs_pct);

  return {
    ticker,
    name: normalizeText(s.description || s.company_name || s.name || ticker) || ticker,
    sector: normalizeText(s.sector) || 'Other',
    industry: normalizeText(s.industry) || normalizeText(s.sector) || 'Other',
    isSubject,
    close,
    changePct: numOrNull(s.change ?? s.change_pct),
    mcapCr,
    turnoverCr,
    rvol: numOrNull(s.relative_volume ?? s.relative_volume_10d_calc),
    perfW: numOrNull(s.perf_w ?? s['Perf.W']),
    perf1M: numOrNull(s.perf_m ?? s['Perf.1M']),
    perf3M: numOrNull(s.perf_3m ?? s['Perf.3M']),
    perf6M: numOrNull(s.perf_6m ?? s['Perf.6M']),
    perf1Y: numOrNull(s.perf_y ?? s['Perf.Y']),
    dist52wHighPct,
    pe: numOrNull(s.pe_ratio ?? s.price_earnings_ttm),
    pb: numOrNull(s.pb_ratio ?? s.price_book_fq),
    ps: numOrNull(s.ps_ratio ?? s.price_sales_ratio),
    evEbitda: numOrNull(s.ev_ebitda ?? s.enterprise_value_ebitda_ttm),
    roce: numOrNull(s.roce ?? s.return_on_capital_employed_fq ?? s.return_on_capital_employed_fy),
    roe: numOrNull(s.roe ?? s.return_on_equity_fq ?? s.return_on_equity_fy),
    opm: numOrNull(s.operating_margin ?? s.operating_margin_ttm ?? s.operating_margin_fy),
    ebitdaMargin: numOrNull(s.ebitda_margin ?? s.ebitda_margin_ttm),
    netMargin: numOrNull(s.net_margin ?? s.net_margin_ttm ?? s.net_margin_fy),
    debtToEquity: numOrNull(s.debt_to_equity ?? s.debt_to_equity_fq ?? s.debt_to_equity_fy),
    salesYoY: numOrNull(s.revenue_growth_yoy ?? s.total_revenue_yoy_growth_ttm ?? s.revenue_growth),
    epsYoY: numOrNull(s.eps_growth_yoy ?? s.earnings_per_share_diluted_yoy_growth_ttm ?? s.profit_growth),
    rsScore: existingRs !== null && existingRs >= 0 && existingRs <= 99 ? existingRs : rsScore,
  };
}

function computeMedian(values: Array<number | null>): number | null {
  const clean = values.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  const val = clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
  return Math.round(val * 100) / 100;
}

function computeRank(rows: PeerCompRow[], key: keyof PeerCompRow, ascending = false): number | null {
  const valid = rows
    .filter(r => typeof r[key] === 'number' && Number.isFinite(r[key] as number))
    .filter(r => (key === 'pe' ? (r[key] as number) > 0 : true));
  if (valid.length === 0) return null;
  valid.sort((a, b) => {
    const av = a[key] as number;
    const bv = b[key] as number;
    return ascending ? av - bv : bv - av;
  });
  const idx = valid.findIndex(r => r.isSubject);
  return idx >= 0 ? idx + 1 : null;
}

function buildRsPercentileMap(universe: any[]): Map<string, number> {
  const scored: Array<{ ticker: string; score: number }> = [];
  for (const s of universe) {
    const t = cleanEquitySymbol(s.clean_ticker || s.ticker || '');
    if (!t) continue;
    const p1 = Number(s.perf_m ?? s['Perf.1M'] ?? 0);
    const p3 = Number(s.perf_3m ?? s['Perf.3M'] ?? 0);
    const p6 = Number(s.perf_6m ?? s['Perf.6M'] ?? 0);
    const py = Number(s.perf_y ?? s['Perf.Y'] ?? 0);
    const blend = p1 * 0.2 + p3 * 0.4 + p6 * 0.25 + py * 0.15;
    if (!Number.isFinite(blend)) continue;
    scored.push({ ticker: t, score: blend });
  }
  scored.sort((a, b) => a.score - b.score);
  const map = new Map<string, number>();
  const denom = Math.max(1, scored.length - 1);
  for (let i = 0; i < scored.length; i++) {
    map.set(scored[i].ticker, Math.max(1, Math.min(99, Math.round((i / denom) * 98) + 1)));
  }
  return map;
}

export function buildPeerComps(
  rawSubjectTicker: string,
  universe: any[],
  options: { customPeers?: string[]; limit?: number } = {}
): PeerCompsResult | null {
  const subjectClean = cleanEquitySymbol(rawSubjectTicker);
  if (!subjectClean || !Array.isArray(universe) || universe.length === 0) return null;

  const byTicker = new Map<string, any>();
  for (const s of universe) {
    const t = cleanEquitySymbol(s.clean_ticker || s.ticker || '');
    if (t && !byTicker.has(t)) byTicker.set(t, s);
  }

  const subjectRaw = byTicker.get(subjectClean);
  if (!subjectRaw) return null;

  const rsMap = buildRsPercentileMap(universe);
  const subject = mapStockToRow(subjectRaw, true, rsMap.get(subjectClean) ?? null);
  const subjectMcap = Math.max(1, subject.mcapCr || 100);
  const limit = Math.max(3, Math.min(12, options.limit || 7));

  const customList = Array.isArray(options.customPeers)
    ? Array.from(new Set(options.customPeers.map(cleanEquitySymbol).filter(t => t && t !== subjectClean)))
    : [];

  let peerRaws: any[] = [];
  let matchScope: PeerCompsResult['matchScope'] = 'industry';

  if (customList.length > 0) {
    matchScope = 'custom';
    for (const sym of customList.slice(0, limit)) {
      const hit = byTicker.get(sym);
      if (hit) peerRaws.push(hit);
    }
  } else {
    const subjInd = subject.industry.toLowerCase();
    const subjSec = subject.sector.toLowerCase();
    const hasDistinctInd = subjInd && subjInd !== 'other' && subjInd !== 'n/a';
    const hasDistinctSec = subjSec && subjSec !== 'other' && subjSec !== 'n/a';

    const scoreCandidate = (cand: any): number => {
      const mcap = Math.max(1, Number(cand.mkt_cap_cr ?? (cand.market_cap_basic ? Number(cand.market_cap_basic) / 1e7 : 0)) || 1);
      const logDiff = Math.abs(Math.log10(mcap / subjectMcap));
      const close = Number(cand.close ?? 0);
      const avgVol = Number(cand.average_volume ?? 0);
      const turnCr = Number(cand.turnover_m ?? (close * avgVol) / 1e7) || 0;
      // Favor similar market cap and liquid institutional comps
      const sizePenalty = logDiff * 2.2;
      const liqBonus = turnCr >= 25 ? -0.9 : turnCr >= 5 ? -0.45 : turnCr < 1 ? 1.4 : 0;
      return sizePenalty + liqBonus;
    };

    const sameInd: any[] = [];
    const sameSecOnly: any[] = [];

    for (const s of universe) {
      const t = cleanEquitySymbol(s.clean_ticker || s.ticker || '');
      if (!t || t === subjectClean) continue;
      const ind = normalizeText(s.industry).toLowerCase();
      const sec = normalizeText(s.sector).toLowerCase();
      if (hasDistinctInd && ind === subjInd) sameInd.push(s);
      else if (hasDistinctSec && sec === subjSec) sameSecOnly.push(s);
    }

    sameInd.sort((a, b) => scoreCandidate(a) - scoreCandidate(b));
    sameSecOnly.sort((a, b) => scoreCandidate(a) - scoreCandidate(b));

    if (sameInd.length >= 4) {
      peerRaws = sameInd.slice(0, limit);
      matchScope = 'industry';
    } else if (sameInd.length > 0) {
      peerRaws = [...sameInd, ...sameSecOnly].slice(0, limit);
      matchScope = sameSecOnly.length > 0 ? 'mixed' : 'industry';
    } else {
      peerRaws = sameSecOnly.slice(0, limit);
      matchScope = 'sector';
    }
  }

  const peers = peerRaws.map(p => {
    const t = cleanEquitySymbol(p.clean_ticker || p.ticker || '');
    return mapStockToRow(p, false, rsMap.get(t) ?? null);
  });

  const allRows = [subject, ...peers];
  const medianKeys: Array<keyof PeerCompRow> = [
    'mcapCr', 'perfW', 'perf1M', 'perf3M', 'perf6M', 'perf1Y', 'dist52wHighPct',
    'pe', 'pb', 'ps', 'evEbitda', 'roce', 'roe', 'opm', 'ebitdaMargin',
    'netMargin', 'debtToEquity', 'salesYoY', 'epsYoY', 'rsScore'
  ];

  const medians: PeerCompsResult['medians'] = {};
  for (const k of medianKeys) {
    // Exclude negative/extreme outlier P/Es from median valuation
    if (k === 'pe') {
      medians[k] = computeMedian(peers.map(r => (r.pe !== null && r.pe > 0 && r.pe < 300 ? r.pe : null)));
    } else {
      medians[k] = computeMedian(peers.map(r => r[k] as number | null));
    }
  }

  const peMed = medians.pe ?? null;
  const peVsMedianPct = subject.pe !== null && subject.pe > 0 && peMed !== null && peMed > 0
    ? Math.round(((subject.pe - peMed) / peMed) * 1000) / 10
    : null;

  return {
    subject,
    peers,
    medians,
    ranks: {
      perf3M: computeRank(allRows, 'perf3M', false),
      perf6M: computeRank(allRows, 'perf6M', false),
      roce: computeRank(allRows, 'roce', false),
      salesYoY: computeRank(allRows, 'salesYoY', false),
      epsYoY: computeRank(allRows, 'epsYoY', false),
      pe: computeRank(allRows, 'pe', true),
      total: allRows.length,
    },
    matchScope,
    sector: subject.sector,
    industry: subject.industry,
    peVsMedianPct,
    universeCount: universe.length,
  };
}

function getRangePeriod1(range: string): { period1: Date; normalizedRange: string } {
  const now = new Date();
  const key = String(range || '6mo').toLowerCase();
  const d = new Date(now);
  switch (key) {
    case '1m':
    case '1mo':
      d.setMonth(d.getMonth() - 1);
      d.setDate(d.getDate() - 4);
      return { period1: d, normalizedRange: '1mo' };
    case '3m':
    case '3mo':
      d.setMonth(d.getMonth() - 3);
      d.setDate(d.getDate() - 5);
      return { period1: d, normalizedRange: '3mo' };
    case 'ytd':
      return { period1: new Date(now.getFullYear(), 0, 1), normalizedRange: 'ytd' };
    case '1y':
      d.setFullYear(d.getFullYear() - 1);
      d.setDate(d.getDate() - 7);
      return { period1: d, normalizedRange: '1y' };
    case '6m':
    case '6mo':
    default:
      d.setMonth(d.getMonth() - 6);
      d.setDate(d.getDate() - 7);
      return { period1: d, normalizedRange: '6mo' };
  }
}

export async function fetchComparisonSeries(
  rawSymbols: string[],
  range: string,
  yahooFinance: any,
  benchmarkOverride = '^NSEI'
): Promise<CompareSeriesResult> {
  const { period1, normalizedRange } = getRangePeriod1(range);
  const benchObj = toYahooTicker(benchmarkOverride || '^NSEI');

  const seen = new Set<string>();
  const targets: Array<{ key: string; yahoo: string; label: string; isBenchmark: boolean }> = [];
  for (const raw of rawSymbols) {
    const t = toYahooTicker(raw);
    if (!t.key || seen.has(t.key)) continue;
    seen.add(t.key);
    targets.push(t);
    if (targets.length >= 6) break;
  }

  const cacheKey = `${normalizedRange}|${targets.map(t => t.key).join(',')}`;
  const cached = compareCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < COMPARE_CACHE_TTL_MS) {
    return cached;
  }

  const period2 = new Date();
  const fetched = await Promise.all(
    targets.map(async (t) => {
      try {
        const res = await yahooFinance.chart(t.yahoo, {
          period1,
          period2,
          interval: '1d',
        });
        const quotes: any[] = Array.isArray(res?.quotes) ? res.quotes : [];
        const map = new Map<string, number>();
        for (const q of quotes) {
          if (!q || !q.date || !(Number(q.close) > 0)) continue;
          const dt = q.date instanceof Date ? q.date : new Date(q.date);
          if (isNaN(dt.getTime())) continue;
          const ymd = dt.toISOString().slice(0, 10);
          map.set(ymd, Number(q.close));
        }
        return { ...t, map };
      } catch (_) {
        // Retry BSE suffix if NSE equity returned nothing
        if (!t.isBenchmark && t.yahoo.endsWith('.NS')) {
          try {
            const resBo = await yahooFinance.chart(`${t.key}.BO`, {
              period1,
              period2,
              interval: '1d',
            });
            const quotes: any[] = Array.isArray(resBo?.quotes) ? resBo.quotes : [];
            const map = new Map<string, number>();
            for (const q of quotes) {
              if (!q || !q.date || !(Number(q.close) > 0)) continue;
              const dt = q.date instanceof Date ? q.date : new Date(q.date);
              if (isNaN(dt.getTime())) continue;
              map.set(dt.toISOString().slice(0, 10), Number(q.close));
            }
            return { ...t, map };
          } catch (_) {
            return { ...t, map: new Map<string, number>() };
          }
        }
        return { ...t, map: new Map<string, number>() };
      }
    })
  );

  const validFetched = fetched.filter(f => f.map.size >= 2);
  if (validFetched.length === 0) {
    return {
      range: normalizedRange,
      benchmarkSymbol: benchObj.key,
      dates: [],
      series: [],
      cachedAt: Date.now(),
    };
  }

  // Use union of dates present in benchmark (or first valid equity) sorted chronologically
  const anchor = validFetched.find(f => f.key === benchObj.key) || validFetched[0];
  const dates = Array.from(anchor.map.keys()).sort();

  const rawPriceLines = validFetched.map(f => {
    let last: number | null = null;
    const prices = dates.map(d => {
      const hit = f.map.get(d);
      if (hit !== undefined && hit > 0) last = hit;
      return last;
    });
    return { ...f, prices };
  });

  // Start from the first date where the anchor (and ideally subject) has data
  const subjectLine = rawPriceLines[0];
  const firstValidIdx = subjectLine.prices.findIndex(p => p !== null && p > 0);
  const slicedDates = firstValidIdx > 0 ? dates.slice(firstValidIdx) : dates;

  const pctLines = rawPriceLines.map(line => {
    const pSlice = firstValidIdx > 0 ? line.prices.slice(firstValidIdx) : line.prices;
    const baseIdx = pSlice.findIndex(p => p !== null && p > 0);
    const basePrice = baseIdx >= 0 ? (pSlice[baseIdx] as number) : 0;
    const values = pSlice.map(p => (p !== null && basePrice > 0 ? Math.round(((p - basePrice) / basePrice) * 10000) / 100 : null));
    let endPrice = basePrice;
    for (let i = pSlice.length - 1; i >= 0; i--) {
      if (pSlice[i] !== null && (pSlice[i] as number) > 0) {
        endPrice = pSlice[i] as number;
        break;
      }
    }
    const totalReturnPct = basePrice > 0 ? Math.round(((endPrice - basePrice) / basePrice) * 10000) / 100 : 0;

    // Max drawdown over the selected window
    let peak = -Infinity;
    let maxDd = 0;
    const dailyRets: number[] = [];
    let prevP: number | null = null;
    for (const p of pSlice) {
      if (p === null || p <= 0) continue;
      if (p > peak) peak = p;
      if (peak > 0) {
        const dd = ((p - peak) / peak) * 100;
        if (dd < maxDd) maxDd = dd;
      }
      if (prevP !== null && prevP > 0) {
        dailyRets.push(Math.log(p / prevP));
      }
      prevP = p;
    }

    let annVolPct: number | null = null;
    if (dailyRets.length >= 10) {
      const mean = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
      const variance = dailyRets.reduce((a, b) => a + (b - mean) ** 2, 0) / (dailyRets.length - 1);
      annVolPct = Math.round(Math.sqrt(variance) * Math.sqrt(252) * 1000) / 10;
    }

    return {
      symbol: line.key,
      label: line.label,
      isBenchmark: line.isBenchmark,
      startPrice: Math.round(basePrice * 100) / 100,
      endPrice: Math.round(endPrice * 100) / 100,
      totalReturnPct,
      maxDrawdownPct: Math.round(maxDd * 100) / 100,
      annVolPct,
      values,
    };
  });

  const benchLine = pctLines.find(l => l.isBenchmark && l.symbol === benchObj.key) || pctLines.find(l => l.isBenchmark) || null;
  const series: CompareSeriesItem[] = pctLines.map(l => ({
    ...l,
    alphaVsBenchPct: benchLine && l.symbol !== benchLine.symbol
      ? Math.round((l.totalReturnPct - benchLine.totalReturnPct) * 100) / 100
      : null,
    spreadValues: benchLine
      ? l.values.map((v, i) => {
          const bv = benchLine.values[i];
          return v !== null && bv !== null ? Math.round((v - bv) * 100) / 100 : null;
        })
      : l.values.map(() => null),
  }));

  const result: CompareSeriesResult = {
    range: normalizedRange,
    benchmarkSymbol: benchLine ? benchLine.symbol : benchObj.key,
    dates: slicedDates,
    series,
    cachedAt: Date.now(),
  };

  if (compareCache.size >= 60) {
    const oldest = compareCache.keys().next().value;
    if (oldest) compareCache.delete(oldest);
  }
  compareCache.set(cacheKey, result);
  return result;
}
