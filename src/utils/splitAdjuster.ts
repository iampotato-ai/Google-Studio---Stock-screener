export interface OhlcvBar {
  time: string | number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type CorporateActionAdjustKind = 'SPLIT' | 'BONUS' | 'DEMERGER';

export interface SplitEventInput {
  date: string; // YYYY-MM-DD (reported date from Yahoo / CorporateEvent / registry)
  numerator: number;
  denominator: number;
  ratio?: string;
  kind?: CorporateActionAdjustKind;
  ratioUnknown?: boolean; // True when filing confirms split/bonus but ratio text is absent (e.g. "After Split and Bonus")
  fromRegistry?: boolean; // True for KNOWN_DEMERGERS entries (strict ±7 trading-day match)
  source?: 'YAHOO' | 'CORP_EVENT' | 'MARKET_EVENT' | 'KNOWN_DEMERGERS';
}

export interface AppliedSplitAdjustment {
  reportedDate: string;
  effectiveDate: string;
  barIndex: number;
  intraBar: boolean;
  factor: number;
  ratio: string;
  kind: CorporateActionAdjustKind;
  source: 'event' | 'event_refined' | 'demerger' | 'detected';
  observedRatio: number;
  volumeScaled: boolean;
}

export interface SplitAdjustOptions {
  interval?: '1d' | '1wk' | '1mo' | '1h' | '75m' | '15m' | '5m' | string;
  allowInferred?: boolean;
  maxInt32Volume?: boolean;
}

export interface SplitAdjustResult<T extends OhlcvBar> {
  candles: T[];
  adjustments: AppliedSplitAdjustment[];
}

export interface DbCorporateEventLike {
  eventDate: string;
  eventType?: string | null;
  headline?: string | null;
  summary?: string | null;
  nlpCategory?: string | null;
}

export interface DbMarketEventLike {
  eventDate: string;
  eventType?: string | null;
  title?: string | null;
  details?: string | null;
  ratio?: string | null;
}

export const DEMERGER_RE =
  /\b(demerg(?:er|ed|ing)?|spin[\s-]*off|scheme\s+of\s+arrangement|special\s+pre[\s-]*open)\b/i;

/**
 * Verified 2025–2026 NSE demergers (parent ticker -> ex-date YYYY-MM-DD list).
 * HEGAM is included as an alias because it shares HEG's pre-demerger bars in DailyBar.
 * Demergers rebase historical OHLC ÷ (prevClose / exOpen) while leaving VOLUME UNSCALED.
 */
export const KNOWN_DEMERGERS: Readonly<Record<string, readonly string[]>> = {
  VEDL: ['2026-04-30'],
  BHAGYANGR: ['2026-10-08'],
  VERANDA: ['2026-10-06'],
  HEG: ['2026-09-07'],
  HEGAM: ['2026-09-07'],
  INDIAGLYCO: ['2026-09-02'],
  TRIVENI: ['2026-07-22'],
  DCMSRIND: ['2025-12-26'],
  ALLCARGO: ['2025-11-12'],
  SKFINDIA: ['2025-10-15'],
  TMPV: ['2025-10-14'],
  SHANKARA: ['2025-09-24'],
  ABFRL: ['2025-05-22'],
  RAYMOND: ['2025-05-14'],
  CHEMBOND: ['2025-05-09'],
  QUESS: ['2025-04-15'],
  KESORAMIND: ['2025-03-03']
};

const CLEAN_SPLIT_RATIOS = [2, 3, 4, 5, 6, 8, 10, 15, 20];
const INT32_MAX = 2_147_483_647;

export function normalizeTickerForCorpActions(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^NSE:/i, '')
    .replace(/^BSE:/i, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '');
}

export function getIsoDateFromBarTime(time: string | number): string | null {
  if (typeof time === 'string') {
    const m = time.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
  }
  if (typeof time === 'number' && Number.isFinite(time)) {
    const istMs = time * 1000 + 5.5 * 60 * 60 * 1000;
    const d = new Date(istMs);
    if (Number.isNaN(d.getTime())) return null;
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return null;
}

function isoToDayNumber(iso: string): number {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return NaN;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}

function roundPrice(val: number): number {
  if (!Number.isFinite(val)) return val;
  if (Math.abs(val) > 0 && Math.abs(val) < 1) {
    return parseFloat(val.toFixed(4));
  }
  return parseFloat(val.toFixed(2));
}

function nearestCleanRatio(observed: number, tolerancePct: number): number | null {
  let best: number | null = null;
  let bestErr = Infinity;
  for (const r of CLEAN_SPLIT_RATIOS) {
    const err = Math.abs(observed / r - 1);
    if (err <= tolerancePct && err < bestErr) {
      bestErr = err;
      best = r;
    }
  }
  return best;
}

function median(vals: number[]): number | null {
  const clean = vals.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (!clean.length) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

function postCliffStaysLow(
  bars: OhlcvBar[],
  startIdx: number,
  postAnchor: number,
  preClose: number,
  isDemerger = false
): boolean {
  const sample: number[] = [];
  for (let k = startIdx; k < Math.min(bars.length, startIdx + 6); k++) {
    if (bars[k].close > 0) sample.push(bars[k].close);
  }
  const med = median(sample);
  if (med === null || postAnchor <= 0) return false;
  // Pre-cliff stability check: reject single-day corrupted pre-cliff spikes (e.g. CYBERTECH 215 -> 20505 -> 204.59)
  const preSample: number[] = [];
  for (let k = Math.max(0, startIdx - 6); k < startIdx - 1; k++) {
    if (bars[k].close > 0) preSample.push(bars[k].close);
  }
  if (preSample.length >= 2) {
    const preMed = median(preSample);
    if (preMed !== null && preMed > 0) {
      const preRatio = preClose / preMed;
      if (preRatio > 1.45 || preRatio < 0.65) return false;
    }
  }
  // Must remain near post-action level rather than bouncing back (filters single-day bad ticks)
  const nearPost = Math.abs(med / postAnchor - 1) <= 0.35;
  const downThreshold = isDemerger ? 0.85 : 0.72;
  const farFromPre = preClose > postAnchor ? med < preClose * downThreshold : med > preClose * 1.38;
  return nearPost && farFromPre;
}

export function parseSplitRatio(numerator: number, denominator: number): number | null {
  const num = Number(numerator);
  const den = Number(denominator);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return null;
  const factor = num / den;
  if (factor >= 0.95 && factor <= 1.05) return null;
  return factor;
}

export interface SplitEventBadgeInput {
  date: string; // YYYY-MM-DD
  ratio: string;
  numerator: number;
  denominator: number;
  kind: 'SPLIT' | 'BONUS';
  source?: 'YAHOO' | 'CORP_EVENT' | 'MARKET_EVENT';
}

export interface ClusteredSplitEventBadge {
  date: string;
  ratio: string;
  numerator: number;
  denominator: number;
  kind: 'SPLIT' | 'BONUS';
}

/**
 * Collapses multiple split/bonus event rows within ±`windowDays` calendar days
 * (e.g. BOSCHLTD 12-15 news + 12-18 bonus approval + 12-23 Yahoo 5:1 ex-date)
 * into a single badge anchored to the observed cliff / official Yahoo ex-date.
 */
export function clusterSplitAndBonusEvents(
  items: SplitEventBadgeInput[],
  observedAdjustments: Array<Pick<AppliedSplitAdjustment, 'effectiveDate' | 'factor' | 'ratio' | 'kind'>> = [],
  windowDays = 10
): ClusteredSplitEventBadge[] {
  const valid = (items || [])
    .filter(it => it && /^\d{4}-\d{2}-\d{2}$/.test(String(it.date).slice(0, 10)))
    .map(it => ({ ...it, date: String(it.date).slice(0, 10) }))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (valid.length === 0) return [];

  const clusters: SplitEventBadgeInput[][] = [];
  for (const item of valid) {
    const curDay = isoToDayNumber(item.date);
    const lastCluster = clusters[clusters.length - 1];
    if (lastCluster) {
      const lastDay = isoToDayNumber(lastCluster[lastCluster.length - 1].date);
      if (Math.abs(curDay - lastDay) <= windowDays) {
        lastCluster.push(item);
        continue;
      }
    }
    clusters.push([item]);
  }

  return clusters.map(cluster => {
    const minDay = isoToDayNumber(cluster[0].date);
    const maxDay = isoToDayNumber(cluster[cluster.length - 1].date);
    const hasSplit = cluster.some(x => x.kind === 'SPLIT');
    const hasBonus = cluster.some(x => x.kind === 'BONUS');
    const yahooItems = cluster.filter(x => x.source === 'YAHOO');

    // Match an observed split/bonus adjustment within ±windowDays of the cluster
    const obsMatch = observedAdjustments.find(adj => {
      if (adj.kind === 'DEMERGER') return false;
      const aDay = isoToDayNumber(adj.effectiveDate);
      return Number.isFinite(aDay) && aDay >= minDay - windowDays && aDay <= maxDay + windowDays;
    });

    const anchorDate = obsMatch
      ? obsMatch.effectiveDate
      : (yahooItems.length > 0 ? yahooItems[yahooItems.length - 1].date : cluster[cluster.length - 1].date);

    let numerator = 1;
    let denominator = 1;
    let ratioBase = '';

    if (obsMatch && obsMatch.factor > 0) {
      const cleanInt = nearestCleanRatio(obsMatch.factor, 0.06);
      if (cleanInt) {
        numerator = cleanInt;
        denominator = 1;
        ratioBase = `${cleanInt}:1`;
      } else {
        numerator = parseFloat(obsMatch.factor.toFixed(3));
        denominator = 1;
        ratioBase = obsMatch.ratio || `${numerator}:1`;
      }
    } else {
      const known = cluster.filter(x => x.numerator > 0 && x.denominator > 0 && Math.abs(x.numerator / x.denominator - 1) > 0.05);
      const splitLeg = known.find(x => x.kind === 'SPLIT' && x.source === 'YAHOO') || known.find(x => x.kind === 'SPLIT');
      const bonusLeg = known.find(x => x.kind === 'BONUS');
      if (splitLeg && bonusLeg) {
        const sFactor = splitLeg.numerator / splitLeg.denominator;
        const bFactor = bonusLeg.numerator / bonusLeg.denominator;
        const prod = sFactor * bFactor;
        const largest = Math.max(sFactor, bFactor);
        // If neither leg already encodes the combined multiple (e.g. 5:1 split + 4:1 bonus = 20:1)
        if (Math.abs(sFactor - bFactor) > 0.05 && prod <= 50 && largest < prod * 0.95) {
          const roundedProd = Math.round(prod);
          if (Math.abs(prod - roundedProd) < 0.05) {
            numerator = roundedProd;
            denominator = 1;
            ratioBase = `${roundedProd}:1`;
          } else {
            numerator = parseFloat(prod.toFixed(2));
            denominator = 1;
            ratioBase = `${numerator}:1`;
          }
        } else {
          const pick = sFactor >= bFactor ? splitLeg : bonusLeg;
          numerator = pick.numerator;
          denominator = pick.denominator;
          ratioBase = pick.ratio || `${pick.numerator}:${pick.denominator}`;
        }
      } else if (known.length > 0) {
        const pick = yahooItems.find(x => x.numerator > 0 && x.denominator > 0 && Math.abs(x.numerator / x.denominator - 1) > 0.05)
          || known.sort((a, b) => (b.numerator / b.denominator) - (a.numerator / a.denominator))[0];
        numerator = pick.numerator;
        denominator = pick.denominator;
        ratioBase = pick.ratio || `${pick.numerator}:${pick.denominator}`;
      } else {
        ratioBase = hasBonus && !hasSplit ? 'Bonus' : 'Split';
      }
    }

    const labelRatio = hasSplit && hasBonus
      ? `${ratioBase} Split + Bonus`
      : ratioBase;

    return {
      date: anchorDate,
      ratio: labelRatio,
      numerator,
      denominator,
      kind: hasSplit ? 'SPLIT' : 'BONUS'
    };
  });
}

/**
 * Parses confirmed split, bonus, and demerger events from Postgres CorporateEvent / MarketEvent
 * rows plus the verified KNOWN_DEMERGERS registry.
 *
 * Indian market bonus convention:
 * - "2:1 bonus" means 2 bonus shares per 1 held -> 3 total shares (price factor = 3:1).
 * - "1:1 bonus" -> 2:1 factor; "1:2 bonus" -> 3:2 factor.
 */
export function extractCorporateActionEventsFromDbRows(
  symbol: string,
  corpRows: DbCorporateEventLike[] = [],
  marketRows: DbMarketEventLike[] = []
): SplitEventInput[] {
  const cleanSym = normalizeTickerForCorpActions(symbol);
  const events: SplitEventInput[] = [];
  const seen = new Set<string>();

  const pushUnique = (ev: SplitEventInput) => {
    const dt = String(ev.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return;
    const kind = ev.kind || 'SPLIT';
    const key = `${kind}|${dt}|${ev.ratioUnknown ? 'UNK' : `${ev.numerator}:${ev.denominator}`}`;
    if (seen.has(key)) return;
    seen.add(key);
    events.push({ ...ev, date: dt, kind });
  };

  // 1. Verified KNOWN_DEMERGERS registry (strict ±7 trading-day match)
  const regDates = KNOWN_DEMERGERS[cleanSym] || [];
  for (const dt of regDates) {
    pushUnique({
      date: dt,
      numerator: 1,
      denominator: 1,
      ratio: 'Demerger',
      kind: 'DEMERGER',
      fromRegistry: true,
      source: 'KNOWN_DEMERGERS'
    });
  }

  const parseActionText = (
    dateRaw: string,
    text: string,
    ratioHint: string | null | undefined,
    source: 'CORP_EVENT' | 'MARKET_EVENT',
    explicitType?: string | null
  ) => {
    const dt = String(dateRaw || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return;
    const typeLower = String(explicitType || '').toLowerCase();
    const combined = `${typeLower} ${text || ''} ${ratioHint || ''}`;

    // Skip speculative/future routine boilerplate if it's purely unrelated
    if (!/\b(split|sub[\s-]*div|bonus)\b/i.test(combined) && !DEMERGER_RE.test(combined)) {
      return;
    }

    if (DEMERGER_RE.test(combined) || typeLower === 'demerger') {
      pushUnique({
        date: dt,
        numerator: 1,
        denominator: 1,
        ratio: 'Demerger',
        kind: 'DEMERGER',
        fromRegistry: false,
        source
      });
      return;
    }

    const hasSplit = /\b(split|sub[\s-]*div)\b/i.test(combined) || typeLower === 'split';
    const hasBonus = /\bbonus\b/i.test(combined) || typeLower === 'bonus';

    // Face value split pattern: "from Rs 10 to Rs 2"
    const fvMatch = combined.match(/from\s*rs\.?\s*([\d.]+)\s*\/?\-?\s*(?:per\s*sh(?:are)?)?\s*to\s*rs\.?\s*([\d.]+)/i);
    if (hasSplit && !hasBonus && fvMatch) {
      const oldFv = Number(fvMatch[1]);
      const newFv = Number(fvMatch[2]);
      if (oldFv > 0 && newFv > 0 && Math.abs(oldFv / newFv - 1) > 0.05) {
        pushUnique({
          date: dt,
          numerator: oldFv,
          denominator: newFv,
          ratio: `${oldFv}:${newFv}`,
          kind: 'SPLIT',
          source
        });
        return;
      }
    }

    // "One share becomes 20 after split and bonus" -> combined factor 20:1
    const becomesMatch = combined.match(/\bbecomes?\s+(\d+)\b/i);
    if ((hasSplit || hasBonus) && becomesMatch) {
      const mult = Number(becomesMatch[1]);
      if (mult >= 2 && mult <= 50) {
        pushUnique({
          date: dt,
          numerator: mult,
          denominator: 1,
          ratio: `${mult}:1`,
          kind: hasBonus && !hasSplit ? 'BONUS' : 'SPLIT',
          source
        });
        return;
      }
    }

    const ratioSource = `${ratioHint || ''} ${text || ''}`;
    const ratioMatch = ratioSource.match(/(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)/);
    if (ratioMatch) {
      const a = Number(ratioMatch[1]);
      const b = Number(ratioMatch[2]);
      if (a > 0 && b > 0) {
        if (hasBonus && !hasSplit) {
          // Indian bonus issue: A:B bonus = A new shares per B held -> (A + B) / B total factor
          const num = a + b;
          const den = b;
          pushUnique({
            date: dt,
            numerator: num,
            denominator: den,
            ratio: `${num}:${den}`,
            kind: 'BONUS',
            source
          });
          return;
        }
        pushUnique({
          date: dt,
          numerator: a,
          denominator: b,
          ratio: `${a}:${b}`,
          kind: hasSplit ? 'SPLIT' : 'BONUS',
          source
        });
        return;
      }
    }

    // Confirmed split/bonus filing without an explicit numeric ratio (e.g. BOSCHLTD "in-principle approval for bonus shares")
    pushUnique({
      date: dt,
      numerator: 1,
      denominator: 1,
      ratio: hasBonus && !hasSplit ? 'Bonus' : 'Split',
      kind: hasBonus && !hasSplit ? 'BONUS' : 'SPLIT',
      ratioUnknown: true,
      source
    });
  };

  for (const ev of corpRows) {
    parseActionText(
      ev.eventDate,
      `${ev.nlpCategory || ''} ${ev.headline || ''} ${ev.summary || ''}`,
      null,
      'CORP_EVENT',
      ev.eventType
    );
  }
  for (const ev of marketRows) {
    parseActionText(
      ev.eventDate,
      `${ev.title || ''} ${ev.details || ''}`,
      ev.ratio,
      'MARKET_EVENT',
      ev.eventType
    );
  }

  return events;
}

/**
 * Backward-adjusts OHLCV bars for confirmed splits, bonuses, and demergers so historical
 * prices align cleanly with current post-action quotes (strictly `date < exDate`, chained
 * newest-to-oldest, rounded once per bar to avoid drift).
 *
 * Crash-safety contract:
 * - Arbitrary unflagged >35% drops / crashes are NEVER rebased when `allowInferred` is false.
 * - Single-day bad ticks (e.g. CYBERTECH 2025-01-10) fail `postCliffStaysLow` and are untouched.
 * - Splits & bonuses scale historical `OHLC ÷ factor` AND `Volume × factor`.
 * - Demergers scale historical `OHLC ÷ (prevClose / exOpen)` with `Volume UNSCALED`.
 */
export function adjustCandlesForSplits<T extends OhlcvBar>(
  inputCandles: T[],
  splitEvents: SplitEventInput[] = [],
  options: SplitAdjustOptions = {}
): SplitAdjustResult<T> {
  if (!Array.isArray(inputCandles) || inputCandles.length < 2) {
    return { candles: inputCandles, adjustments: [] };
  }

  const interval = String(options.interval || '1d').toLowerCase();
  const isWeeklyOrMonthly = interval === '1wk' || interval === '1mo';
  const allowInferred = Boolean(options.allowInferred);
  const maxInt32Volume = Boolean(options.maxInt32Volume);

  const barDates = inputCandles.map(b => getIsoDateFromBarTime(b.time));
  const barDayNums = barDates.map(d => (d ? isoToDayNumber(d) : NaN));

  // Deduplicate distinct trading dates for accurate ±N trading-day window checks on intraday/daily/weekly bars
  const uniqueDates: string[] = [];
  const dateToTradingIdx = new Map<string, number>();
  for (const d of barDates) {
    if (d && !dateToTradingIdx.has(d)) {
      dateToTradingIdx.set(d, uniqueDates.length);
      uniqueDates.push(d);
    }
  }

  const tradingDaysApart = (barDate: string, eventDate: string): number => {
    const dayDiff = Math.abs(isoToDayNumber(barDate) - isoToDayNumber(eventDate));
    if (!Number.isFinite(dayDiff)) return Infinity;
    const evIdx = dateToTradingIdx.get(eventDate);
    const bIdx = dateToTradingIdx.get(barDate);
    if (evIdx !== undefined && bIdx !== undefined && !isWeeklyOrMonthly) {
      return Math.abs(bIdx - evIdx);
    }
    // Conservative trading-day estimate (~5 trading days per 7 calendar days)
    return dayDiff * (5 / 7);
  };

  const chosenByIndex = new Map<number, AppliedSplitAdjustment>();

  type NormalizedEvent = {
    date: string;
    dayNum: number;
    factor: number | null;
    ratio: string;
    kind: CorporateActionAdjustKind;
    ratioUnknown: boolean;
    fromRegistry: boolean;
  };

  const normalizedEvents: NormalizedEvent[] = (splitEvents || [])
    .map((ev): NormalizedEvent | null => {
      const dateStr = typeof ev.date === 'string' ? ev.date.slice(0, 10) : '';
      const dayNum = isoToDayNumber(dateStr);
      if (!dateStr || Number.isNaN(dayNum)) return null;
      const kind: CorporateActionAdjustKind = ev.kind || 'SPLIT';
      if (kind === 'DEMERGER') {
        return {
          date: dateStr,
          dayNum,
          factor: null,
          ratio: ev.ratio || 'Demerger',
          kind: 'DEMERGER',
          ratioUnknown: true,
          fromRegistry: Boolean(ev.fromRegistry)
        };
      }
      const factor = ev.ratioUnknown ? null : parseSplitRatio(ev.numerator, ev.denominator);
      if (!ev.ratioUnknown && !factor) return null;
      return {
        date: dateStr,
        dayNum,
        factor,
        ratio: ev.ratio || (factor ? `${ev.numerator}:${ev.denominator}` : 'Split'),
        kind,
        ratioUnknown: Boolean(ev.ratioUnknown),
        fromRegistry: false
      };
    })
    .filter((x): x is NormalizedEvent => x !== null)
    .sort((a, b) => a.dayNum - b.dayNum);

  const evaluateBarAt = (i: number, targetFactor: number, tolPct: number) => {
    const prev = inputCandles[i - 1];
    const cur = inputCandles[i];
    if (!prev || !cur || prev.close <= 0 || cur.open <= 0 || cur.close <= 0) return null;

    // Inter-bar cliff: previous bar closed pre-split, current bar opened post-split
    const openRatio = prev.close / cur.open;
    const openErr = Math.abs(openRatio / targetFactor - 1);
    if (openErr <= tolPct && postCliffStaysLow(inputCandles, i, cur.open, prev.close, false)) {
      return { intraBar: false, observedRatio: openRatio, err: openErr };
    }

    // Weekly/monthly intra-bar split: bar opened pre-split and closed post-split
    if (isWeeklyOrMonthly) {
      const intraRatio = cur.open / cur.close;
      const intraErr = Math.abs(intraRatio / targetFactor - 1);
      if (intraErr <= tolPct && postCliffStaysLow(inputCandles, i, cur.close, cur.open, false)) {
        return { intraBar: true, observedRatio: intraRatio, err: intraErr };
      }
      const closeRatio = prev.close / cur.close;
      const closeErr = Math.abs(closeRatio / targetFactor - 1);
      if (closeErr <= tolPct && postCliffStaysLow(inputCandles, i, cur.close, prev.close, false)) {
        return { intraBar: cur.open > cur.close * 1.35, observedRatio: closeRatio, err: closeErr };
      }
    }
    return null;
  };

  // Pass 1: Match confirmed split/bonus/demerger events against actual discontinuities
  // Track already-matched demerger event dates so duplicate filings don't double-adjust
  const matchedDemergerDates: number[] = [];

  for (const ev of normalizedEvents) {
    if (ev.kind === 'DEMERGER') {
      if (matchedDemergerDates.some(dn => Math.abs(dn - ev.dayNum) <= 20)) continue;

      const maxTradingWindow = ev.fromRegistry ? 7 : 15;
      let bestIdx = -1;
      let bestDist = Infinity;
      let bestFactor = 0;
      let bestIntraBar = false;

      for (let i = 1; i < inputCandles.length; i++) {
        const dt = barDates[i];
        const prevDt = barDates[i - 1];
        if (!dt || !prevDt || dt === prevDt) continue; // Only cross-day boundaries for intraday bars
        if (chosenByIndex.has(i)) continue;
        const tDist = tradingDaysApart(dt, ev.date);
        if (tDist > maxTradingWindow) continue;

        const prev = inputCandles[i - 1];
        const cur = inputCandles[i];
        if (!prev || !cur || prev.close <= 0 || cur.open <= 0 || cur.close <= 0) continue;
        if ((prev.volume || 0) <= 0 || (cur.volume || 0) <= 0) continue;

        const openRatio = prev.close / cur.open;
        if (openRatio >= 1.25 && postCliffStaysLow(inputCandles, i, cur.open, prev.close, true)) {
          if (tDist < bestDist) {
            bestIdx = i;
            bestDist = tDist;
            bestFactor = openRatio;
            bestIntraBar = false;
          }
          continue;
        }
        if (isWeeklyOrMonthly) {
          const intraRatio = cur.open / cur.close;
          if (intraRatio >= 1.25 && postCliffStaysLow(inputCandles, i, cur.close, cur.open, true)) {
            if (tDist < bestDist) {
              bestIdx = i;
              bestDist = tDist;
              bestFactor = intraRatio;
              bestIntraBar = true;
            }
          }
        }
      }

      if (bestIdx !== -1 && barDates[bestIdx] && bestFactor > 1.05) {
        matchedDemergerDates.push(ev.dayNum);
        const obs = parseFloat(bestFactor.toFixed(3));
        chosenByIndex.set(bestIdx, {
          reportedDate: ev.date,
          effectiveDate: barDates[bestIdx]!,
          barIndex: bestIdx,
          intraBar: bestIntraBar,
          factor: bestFactor,
          ratio: `${obs.toFixed(3)}×`,
          kind: 'DEMERGER',
          source: 'demerger',
          observedRatio: obs,
          volumeScaled: false
        });
      }
      continue;
    }

    // Confirmed SPLIT / BONUS with explicit ratio
    let bestIdx = -1;
    let bestErr = Infinity;
    let bestIntraBar = false;
    let bestObserved = 0;

    if (ev.factor !== null) {
      for (let i = 1; i < inputCandles.length; i++) {
        const dn = barDayNums[i];
        const dt = barDates[i];
        const prevDt = barDates[i - 1];
        if (!dt || !prevDt || dt === prevDt) continue;
        if (Number.isNaN(dn) || Math.abs(dn - ev.dayNum) > 25) continue;
        if (chosenByIndex.has(i)) continue;
        const match = evaluateBarAt(i, ev.factor, 0.22);
        if (match && match.err < bestErr) {
          bestIdx = i;
          bestErr = match.err;
          bestIntraBar = match.intraBar;
          bestObserved = match.observedRatio;
        }
      }
    }

    if (bestIdx !== -1 && ev.factor !== null && barDates[bestIdx]) {
      chosenByIndex.set(bestIdx, {
        reportedDate: ev.date,
        effectiveDate: barDates[bestIdx]!,
        barIndex: bestIdx,
        intraBar: bestIntraBar,
        factor: ev.factor,
        ratio: ev.ratio,
        kind: ev.kind,
        source: 'event',
        observedRatio: parseFloat(bestObserved.toFixed(3)),
        volumeScaled: true
      });
    } else {
      // Handle combined split+bonus (e.g. BOSCHLTD 5:1 Yahoo vs 20:1 actual) or ratioUnknown confirmed filing
      let refinedIdx = -1;
      let refinedRatio = 0;
      let refinedObserved = 0;
      let refinedIntra = false;
      let refinedDist = Infinity;
      const maxCalDist = ev.ratioUnknown ? 25 : 75;

      for (let i = 1; i < inputCandles.length; i++) {
        const dn = barDayNums[i];
        const dt = barDates[i];
        const prevDt = barDates[i - 1];
        if (!dt || !prevDt || dt === prevDt) continue;
        if (Number.isNaN(dn)) continue;
        const dist = Math.abs(dn - ev.dayNum);
        if (dist > maxCalDist || chosenByIndex.has(i)) continue;

        const prev = inputCandles[i - 1];
        const cur = inputCandles[i];
        if (!prev || !cur || prev.close <= 0 || cur.open <= 0 || cur.close <= 0) continue;

        const openRatio = prev.close / cur.open;
        const cleanOpen = nearestCleanRatio(openRatio, 0.06);
        if (cleanOpen && postCliffStaysLow(inputCandles, i, cur.open, prev.close, false) && dist < refinedDist) {
          refinedIdx = i;
          refinedRatio = cleanOpen;
          refinedObserved = openRatio;
          refinedIntra = false;
          refinedDist = dist;
          continue;
        }
        if (isWeeklyOrMonthly) {
          const intraRatio = cur.open / cur.close;
          const cleanIntra = nearestCleanRatio(intraRatio, 0.06);
          if (cleanIntra && postCliffStaysLow(inputCandles, i, cur.close, cur.open, false) && dist < refinedDist) {
            refinedIdx = i;
            refinedRatio = cleanIntra;
            refinedObserved = intraRatio;
            refinedIntra = true;
            refinedDist = dist;
          }
        }
      }

      if (refinedIdx !== -1 && barDates[refinedIdx]) {
        chosenByIndex.set(refinedIdx, {
          reportedDate: ev.date,
          effectiveDate: barDates[refinedIdx]!,
          barIndex: refinedIdx,
          intraBar: refinedIntra,
          factor: refinedRatio,
          ratio: `${refinedRatio}:1`,
          kind: ev.kind,
          source: 'event_refined',
          observedRatio: parseFloat(refinedObserved.toFixed(3)),
          volumeScaled: true
        });
      }
    }
  }

  // Pass 2: Opt-in inferred clean-split fallback (strictly disabled by default!)
  if (allowInferred) {
    for (let i = 1; i < inputCandles.length; i++) {
      if (chosenByIndex.has(i)) continue;
      const prev = inputCandles[i - 1];
      const cur = inputCandles[i];
      const dt = barDates[i];
      const prevDt = barDates[i - 1];
      if (!dt || !prevDt || dt === prevDt || !prev || !cur || prev.close <= 0 || cur.open <= 0 || cur.close <= 0) continue;
      if ((prev.volume || 0) <= 0 || (cur.volume || 0) <= 0) continue;

      const openRatio = prev.close / cur.open;
      const cleanOpen = nearestCleanRatio(openRatio, 0.06);
      if (cleanOpen && postCliffStaysLow(inputCandles, i, cur.open, prev.close, false)) {
        chosenByIndex.set(i, {
          reportedDate: dt,
          effectiveDate: dt,
          barIndex: i,
          intraBar: false,
          factor: cleanOpen,
          ratio: `${cleanOpen}:1`,
          kind: 'SPLIT',
          source: 'detected',
          observedRatio: parseFloat(openRatio.toFixed(3)),
          volumeScaled: true
        });
        continue;
      }

      if (isWeeklyOrMonthly) {
        const intraRatio = cur.open / cur.close;
        const cleanIntra = nearestCleanRatio(intraRatio, 0.06);
        if (cleanIntra && postCliffStaysLow(inputCandles, i, cur.close, cur.open, false)) {
          chosenByIndex.set(i, {
            reportedDate: dt,
            effectiveDate: dt,
            barIndex: i,
            intraBar: true,
            factor: cleanIntra,
            ratio: `${cleanIntra}:1`,
            kind: 'SPLIT',
            source: 'detected',
            observedRatio: parseFloat(intraRatio.toFixed(3)),
            volumeScaled: true
          });
        }
      }
    }
  }

  // Chain adjustments strictly newest-to-oldest onto bars with `date < effectiveDate`
  const adjustments = Array.from(chosenByIndex.values()).sort((a, b) => b.barIndex - a.barIndex);
  if (adjustments.length === 0) {
    return { candles: inputCandles.slice(), adjustments: [] };
  }

  const priceFactor = new Float64Array(inputCandles.length).fill(1);
  const volFactor = new Float64Array(inputCandles.length).fill(1);

  for (const adj of adjustments) {
    const effDate = adj.effectiveDate;
    const f = adj.factor;
    const scaleVol = adj.volumeScaled && adj.kind !== 'DEMERGER';
    for (let j = 0; j < adj.barIndex; j++) {
      // Strict `date < exDate` check ensures no earlier bar on the ex-date session is adjusted
      const bDt = barDates[j];
      if (bDt && bDt >= effDate) continue;
      priceFactor[j] *= f;
      if (scaleVol) volFactor[j] *= f;
    }
  }

  const adjusted = inputCandles.map((b, j) => {
    const pf = priceFactor[j];
    const vf = volFactor[j];
    if (Math.abs(pf - 1) <= 1e-9 && Math.abs(vf - 1) <= 1e-9) {
      return { ...b };
    }
    const nextVol = Math.round((b.volume || 0) * vf);
    return {
      ...b,
      open: roundPrice(b.open / pf),
      high: roundPrice(b.high / pf),
      low: roundPrice(b.low / pf),
      close: roundPrice(b.close / pf),
      volume: maxInt32Volume ? Math.min(INT32_MAX, nextVol) : nextVol
    };
  }) as T[];

  // Adjust open/high for weekly/monthly intra-bar actions
  for (const adj of adjustments) {
    if (!adj.intraBar) continue;
    const cur = adjusted[adj.barIndex];
    const f = adj.factor;
    const newOpen = roundPrice(cur.open / f);
    const newHighRaw = cur.high >= cur.open * 0.9 ? roundPrice(cur.high / f) : cur.high;
    cur.open = newOpen;
    cur.high = Math.max(newHighRaw, newOpen, cur.close);
    cur.low = Math.min(cur.low, newOpen, cur.close);
  }

  // Return chronologically sorted list for callers/UI display
  return {
    candles: adjusted,
    adjustments: adjustments.sort((a, b) => a.barIndex - b.barIndex)
  };
}
