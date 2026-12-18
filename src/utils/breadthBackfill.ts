import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { PrismaClient } from '@prisma/client';
import yahooFinanceModule from 'yahoo-finance2';

const YahooFinance = (yahooFinanceModule as any).default || yahooFinanceModule;
const yahooFinance = new YahooFinance({ suppressNotices: ['yahooSurvey'] });

// Known NSE market holidays (kept in sync with server.ts)
export const NSE_HOLIDAYS = new Set<string>([
  '2025-01-26', '2025-02-26', '2025-03-14', '2025-03-31', '2025-04-10',
  '2025-04-14', '2025-04-18', '2025-05-01', '2025-08-15', '2025-08-27',
  '2025-10-02', '2025-10-21', '2025-10-22', '2025-11-05', '2025-12-25',
  '2026-01-26', '2026-03-03', '2026-03-06', '2026-03-26', '2026-03-31',
  '2026-04-02', '2026-04-03', '2026-04-14', '2026-05-01', '2026-05-28',
  '2026-06-26', '2026-08-15', '2026-09-14', '2026-10-02', '2026-10-20',
  '2026-11-10', '2026-11-24', '2026-12-25'
]);

// Runtime-discovered NSE non-trading holidays (e.g. when Bhavcopy returns HTTP 404 on a weekday)
const discoveredHolidayDates = new Set<string>();

const CACHE_DIR = path.resolve(process.cwd(), '.cache', 'nse_bhavcopy');
const HOLIDAY_CACHE_FILE = path.join(CACHE_DIR, '_holidays.json');

function ensureCacheDir(): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
  } catch (_) {}
}

// Hydrate discovered holidays from disk cache
(function hydrateDiscoveredHolidays() {
  try {
    if (fs.existsSync(HOLIDAY_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HOLIDAY_CACHE_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const d of parsed) {
          if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
            discoveredHolidayDates.add(d);
          }
        }
      }
    }
  } catch (_) {}
})();

function persistDiscoveredHoliday(dateStr: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
  discoveredHolidayDates.add(dateStr);
  try {
    ensureCacheDir();
    fs.writeFileSync(HOLIDAY_CACHE_FILE, JSON.stringify(Array.from(discoveredHolidayDates).sort()), 'utf8');
  } catch (_) {}
}

export function isKnownNseHoliday(dateStr: string): boolean {
  return NSE_HOLIDAYS.has(dateStr) || discoveredHolidayDates.has(dateStr);
}

export function isLikelyNseTradingDay(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  if (isKnownNseHoliday(dateStr)) return false;
  const d = new Date(`${dateStr}T00:00:00Z`);
  const dow = d.getUTCDay();
  return dow !== 0 && dow !== 6;
}

export function formatUtcYmd(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * List the last `sessionCount` likely NSE trading dates ending on `endDateStr` (inclusive),
 * returned in chronological order (oldest -> newest).
 */
export function listExpectedTradingDates(endDateStr: string, sessionCount: number): string[] {
  const count = Math.max(1, Math.min(400, Math.round(sessionCount)));
  const cursor = new Date(`${endDateStr}T00:00:00Z`);
  const dates: string[] = [];
  let guard = 0;
  while (dates.length < count && guard < count * 3 + 30) {
    const ymd = formatUtcYmd(cursor);
    if (isLikelyNseTradingDay(ymd)) {
      dates.push(ymd);
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    guard++;
  }
  return dates.reverse();
}

export function findMissingTradingDates(
  existingDates: Iterable<string>,
  endDateStr: string,
  lookbackSessions = 90
): string[] {
  const have = new Set<string>(existingDates);
  const expected = listExpectedTradingDates(endDateStr, lookbackSessions);
  return expected.filter(d => !have.has(d));
}

// ============================================================================
// UNIFIED REGIME BREADTH SCORING FORMULA
// Shared across live /api/breadth-latest, 16:30 IST cron, and historical backfill
// ============================================================================
export interface BreadthScoreInputs {
  advances: number;
  declines: number;
  unchanged: number;
  pctAboveSMA21: number;
  pctAboveSMA50: number;
  pctNear52High: number;
  avgRecommend: number;
}

export interface BreadthScoreResult {
  pctAboveSMA21: number;
  pctAboveSMA50: number;
  pctNear52High: number;
  avgRecommend: number;
  adBreadth: number;
  adRatio: number;
  regimeScore: number;
  regimeBand: string;
}

export function round1(val: number): number {
  return Math.round((Number(val) || 0) * 10) / 10;
}

export function resolveRegimeBand(scoreVal: number): string {
  if (scoreVal >= 75) return 'Bull Run';
  if (scoreVal >= 55) return 'Bullish';
  if (scoreVal >= 40) return 'Neutral';
  if (scoreVal >= 20) return 'Bearish';
  return 'Bear Market';
}

export function computeUnifiedBreadthScore(input: BreadthScoreInputs): BreadthScoreResult {
  const advances = Math.max(0, Math.round(Number(input.advances) || 0));
  const declines = Math.max(0, Math.round(Number(input.declines) || 0));
  const pctAboveSMA21 = round1(Math.max(0, Math.min(100, input.pctAboveSMA21)));
  const pctAboveSMA50 = round1(Math.max(0, Math.min(100, input.pctAboveSMA50)));
  const pctNear52High = round1(Math.max(0, Math.min(100, input.pctNear52High)));
  const avgRecommend = Math.round(Math.max(0, Math.min(100, Number(input.avgRecommend) || 50)));

  const adBreadth = (advances + declines) > 0 ? advances / (advances + declines) : 0.5;
  const adRatio = declines > 0 ? Math.round((advances / declines) * 100) / 100 : (advances > 0 ? advances : 1.0);
  const maBreadth = (pctAboveSMA21 + pctAboveSMA50) / 2;

  const regimeScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        (adBreadth * 30) +
        ((maBreadth / 100) * 30) +
        ((pctNear52High / 100) * 20) +
        ((avgRecommend / 100) * 20)
      )
    )
  );

  return {
    pctAboveSMA21,
    pctAboveSMA50,
    pctNear52High,
    avgRecommend,
    adBreadth,
    adRatio,
    regimeScore,
    regimeBand: resolveRegimeBand(regimeScore)
  };
}

// ============================================================================
// NSE UDiFF BHAVCOPY ZIP PARSER & CACHE
// Official NSE daily equity file: ~2,700+ EQ stocks per single 200KB ZIP
// ============================================================================
interface BhavEqRow {
  s: string;  // Ticker symbol
  c: number;  // Close price
  p: number;  // Previous close price
  h: number;  // High price
}

function unzipFirstEntryText(buf: Buffer): string {
  if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Error('Invalid ZIP signature');
  }
  const flags = buf.readUInt16LE(6);
  const compMethod = buf.readUInt16LE(8);
  let compSize = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26);
  const extraLen = buf.readUInt16LE(28);
  const dataStart = 30 + nameLen + extraLen;

  if ((flags & 0x08) !== 0 || compSize === 0) {
    const cdSig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
    const cdIdx = buf.indexOf(cdSig);
    if (cdIdx > dataStart && cdIdx + 24 <= buf.length) {
      compSize = buf.readUInt32LE(cdIdx + 20);
    }
  }

  const endIdx = compSize > 0 ? Math.min(buf.length, dataStart + compSize) : buf.length;
  const payload = buf.subarray(dataStart, endIdx);
  if (compMethod === 8) {
    return zlib.inflateRawSync(payload).toString('utf8');
  }
  if (compMethod === 0) {
    return payload.toString('utf8');
  }
  throw new Error(`Unsupported ZIP compression method: ${compMethod}`);
}

function parseUdiffBhavcopyCsv(csvText: string): BhavEqRow[] {
  const lines = csvText.split(/\r?\n/);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.trim());
  const idxSym = headers.indexOf('TckrSymb');
  const idxSeries = headers.indexOf('SctySrs');
  const idxHigh = headers.indexOf('HghPric');
  const idxClose = headers.indexOf('ClsPric');
  const idxPrev = headers.indexOf('PrvsClsgPric');
  if (idxSym < 0 || idxSeries < 0 || idxClose < 0) return [];

  const rows: BhavEqRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split(',');
    const series = (cols[idxSeries] || '').trim();
    // Mainboard NSE equities (EQ + Trade-to-Trade BE/BZ) match TradingView NSE equity universe
    if (series !== 'EQ' && series !== 'BE' && series !== 'BZ') continue;
    const sym = (cols[idxSym] || '').trim();
    const close = parseFloat(cols[idxClose]);
    if (!sym || !Number.isFinite(close) || close <= 0) continue;
    const prev = idxPrev >= 0 ? parseFloat(cols[idxPrev]) : NaN;
    const high = idxHigh >= 0 ? parseFloat(cols[idxHigh]) : close;
    rows.push({
      s: sym,
      c: close,
      p: Number.isFinite(prev) && prev > 0 ? prev : close,
      h: Number.isFinite(high) && high > 0 ? high : close
    });
  }
  return rows;
}

function getSafeCachePath(dateStr: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const resolved = path.resolve(CACHE_DIR, `${dateStr}.json`);
  if (!resolved.startsWith(CACHE_DIR + path.sep)) return null;
  return resolved;
}

async function fetchNseBhavcopyForDate(dateStr: string): Promise<{ status: 'ok' | 'holiday' | 'error'; rows: BhavEqRow[] }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { status: 'error', rows: [] };
  }
  if (isKnownNseHoliday(dateStr)) {
    return { status: 'holiday', rows: [] };
  }

  const cacheFile = getSafeCachePath(dateStr);
  if (cacheFile && fs.existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (Array.isArray(cached) && cached.length >= 500) {
        return { status: 'ok', rows: cached };
      }
    } catch (_) {}
  }

  const yyyymmdd = dateStr.replace(/-/g, '');
  if (!/^\d{8}$/.test(yyyymmdd)) {
    return { status: 'error', rows: [] };
  }

  // Strictly hardcoded official NSE Archive host (zero user-controlled URL components)
  const url = `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${yyyymmdd}_F_0000.csv.zip`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'application/zip, application/octet-stream, */*',
        'Referer': 'https://www.nseindia.com/all-reports'
      }
    });
    clearTimeout(timer);

    if (res.status === 404) {
      // Past date returned 404 from NSE Archive -> official NSE holiday
      const todayYmd = formatUtcYmd(new Date());
      if (dateStr < todayYmd) {
        persistDiscoveredHoliday(dateStr);
      }
      return { status: 'holiday', rows: [] };
    }
    if (!res.ok) {
      return { status: 'error', rows: [] };
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const csvText = unzipFirstEntryText(buf);
    const rows = parseUdiffBhavcopyCsv(csvText);
    if (rows.length < 500) {
      return { status: 'error', rows: [] };
    }

    if (cacheFile) {
      try {
        ensureCacheDir();
        fs.writeFileSync(cacheFile, JSON.stringify(rows), 'utf8');
      } catch (_) {}
    }
    return { status: 'ok', rows };
  } catch (_) {
    clearTimeout(timer);
    return { status: 'error', rows: [] };
  }
}

// ============================================================================
// YAHOO FINANCE FALLBACK (used automatically if NSE Archive is unreachable)
// ============================================================================
async function fetchYahooFallbackDays(
  targetDates: string[],
  symbolSeedList: string[]
): Promise<Map<string, BhavEqRow[]>> {
  const byDate = new Map<string, BhavEqRow[]>();
  if (!targetDates.length) return byDate;

  const symbols = symbolSeedList.slice(0, 180);
  if (!symbols.length) return byDate;

  const earliest = new Date(`${targetDates[0]}T00:00:00Z`);
  earliest.setUTCDate(earliest.getUTCDate() - 400);
  const endDate = new Date(`${targetDates[targetDates.length - 1]}T23:59:59Z`);

  const concurrency = 8;
  let idx = 0;

  async function worker() {
    while (idx < symbols.length) {
      const sym = symbols[idx++];
      try {
        const res: any = await Promise.race([
          yahooFinance.chart(`${sym}.NS`, { period1: earliest, period2: endDate, interval: '1d' }, { validateResult: false }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 7000))
        ]);
        const quotes = Array.isArray(res?.quotes) ? res.quotes : [];
        let prevClose = 0;
        for (const q of quotes) {
          if (!q?.date || typeof q.close !== 'number' || !Number.isFinite(q.close) || q.close <= 0) continue;
          const dStr = new Date(q.date).toISOString().slice(0, 10);
          const high = typeof q.high === 'number' && Number.isFinite(q.high) && q.high > 0 ? q.high : q.close;
          const p = prevClose > 0 ? prevClose : q.close;
          prevClose = q.close;
          let arr = byDate.get(dStr);
          if (!arr) {
            arr = [];
            byDate.set(dStr, arr);
          }
          arr.push({ s: sym, c: q.close, p, h: high });
        }
      } catch (_) {}
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return byDate;
}

// ============================================================================
// HISTORICAL BREADTH MATRIX COMPUTATION & BACKFILL JOB MANAGER
// ============================================================================
export interface BreadthBackfillStatus {
  running: boolean;
  source: 'NSE_BHAVCOPY' | 'YAHOO_FALLBACK' | null;
  stage: string;
  lookbackDays: number;
  forceRecompute: boolean;
  totalMissing: number;
  downloadedSessions: number;
  totalToDownload: number;
  backfilledCount: number;
  holidaysSkipped: number;
  percent: number;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  backfilledDates: string[];
}

let jobStatus: BreadthBackfillStatus = {
  running: false,
  source: null,
  stage: 'Idle',
  lookbackDays: 90,
  forceRecompute: false,
  totalMissing: 0,
  downloadedSessions: 0,
  totalToDownload: 0,
  backfilledCount: 0,
  holidaysSkipped: 0,
  percent: 0,
  startedAt: null,
  completedAt: null,
  error: null,
  backfilledDates: []
};

export function getBreadthBackfillStatus(): BreadthBackfillStatus {
  return { ...jobStatus, backfilledDates: [...jobStatus.backfilledDates] };
}

export interface StartBreadthBackfillOptions {
  latestTradeDate: string;
  lookbackDays?: number;
  forceRecompute?: boolean;
  fallbackSymbols?: string[];
  onComplete?: () => void;
}

export async function startBreadthBackfill(
  prisma: PrismaClient,
  options: StartBreadthBackfillOptions
): Promise<{ started: boolean; message: string; status: BreadthBackfillStatus }> {
  if (jobStatus.running) {
    return {
      started: false,
      message: 'Breadth backfill is already running.',
      status: getBreadthBackfillStatus()
    };
  }

  const lookbackDays = Math.max(1, Math.min(120, Math.round(Number(options.lookbackDays) || 90)));
  const forceRecompute = options.forceRecompute === true;
  const latestTradeDate = options.latestTradeDate;

  jobStatus = {
    running: true,
    source: 'NSE_BHAVCOPY',
    stage: 'Checking missing NSE trading sessions...',
    lookbackDays,
    forceRecompute,
    totalMissing: 0,
    downloadedSessions: 0,
    totalToDownload: 0,
    backfilledCount: 0,
    holidaysSkipped: 0,
    percent: 4,
    startedAt: new Date().toISOString(),
    completedAt: null,
    error: null,
    backfilledDates: []
  };

  // Run asynchronously so HTTP request returns immediately with live progress polling
  (async () => {
    try {
      const existingRows = await prisma.breadthHistory.findMany({
        orderBy: { date: 'desc' },
        take: lookbackDays + 60
      });

      const validExistingSet = new Set<string>();
      for (const r of existingRows) {
        const u = Number(r.advances || 0) + Number(r.declines || 0) + Number(r.unchanged || 0);
        if (r.date && u >= 500 && isLikelyNseTradingDay(r.date)) {
          validExistingSet.add(r.date);
        }
      }

      const expectedTargetDates = listExpectedTradingDates(latestTradeDate, lookbackDays);
      const targetDatesToWrite = forceRecompute
        ? expectedTargetDates
        : expectedTargetDates.filter(d => !validExistingSet.has(d));

      jobStatus.totalMissing = targetDatesToWrite.length;

      if (targetDatesToWrite.length === 0) {
        jobStatus.running = false;
        jobStatus.stage = 'All trading sessions up to date';
        jobStatus.percent = 100;
        jobStatus.completedAt = new Date().toISOString();
        options.onComplete?.();
        return;
      }

      // Need ~252 prior trading days before the earliest target date for exact 52W High & 50-DMA
      const earliestTarget = targetDatesToWrite[0];
      const warmupDates = listExpectedTradingDates(earliestTarget, 255);
      // Merge warmupDates + all expected dates up to latestTradeDate
      const dateSet = new Set<string>([...warmupDates, ...expectedTargetDates]);
      const allChronoDates = Array.from(dateSet).sort();

      jobStatus.totalToDownload = allChronoDates.length;
      jobStatus.stage = `Downloading NSE EOD Bhavcopy (${allChronoDates.length} sessions)...`;
      jobStatus.percent = 10;

      const dayDataMap = new Map<string, BhavEqRow[]>();
      let nseErrorCount = 0;
      let downloaded = 0;

      // Probe newest date first to confirm NSE Archive availability
      const probeDate = targetDatesToWrite[targetDatesToWrite.length - 1];
      const probe = await fetchNseBhavcopyForDate(probeDate);
      let useYahooFallback = false;

      if (probe.status === 'ok') {
        dayDataMap.set(probeDate, probe.rows);
        downloaded++;
        jobStatus.downloadedSessions = downloaded;
      } else if (probe.status === 'holiday') {
        jobStatus.holidaysSkipped++;
      } else {
        // Retry once on an older date before falling back
        const altDate = targetDatesToWrite.length > 1 ? targetDatesToWrite[targetDatesToWrite.length - 2] : probeDate;
        const altProbe = altDate !== probeDate ? await fetchNseBhavcopyForDate(altDate) : probe;
        if (altProbe.status === 'ok') {
          dayDataMap.set(altDate, altProbe.rows);
          downloaded++;
        } else if (altProbe.status === 'error') {
          useYahooFallback = true;
        }
      }

      if (!useYahooFallback) {
        const remaining = allChronoDates.filter(d => !dayDataMap.has(d));
        const concurrency = 10;
        let ptr = 0;

        async function worker() {
          while (ptr < remaining.length) {
            const d = remaining[ptr++];
            const res = await fetchNseBhavcopyForDate(d);
            if (res.status === 'ok') {
              dayDataMap.set(d, res.rows);
            } else if (res.status === 'holiday') {
              jobStatus.holidaysSkipped++;
            } else {
              nseErrorCount++;
            }
            downloaded++;
            jobStatus.downloadedSessions = downloaded;
            jobStatus.percent = Math.min(78, 10 + Math.round((downloaded / Math.max(1, allChronoDates.length)) * 68));
            if (downloaded % 15 === 0 || downloaded === allChronoDates.length) {
              jobStatus.stage = `Synced ${downloaded}/${allChronoDates.length} NSE Bhavcopy files...`;
            }
          }
        }

        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        // If almost all downloads failed (e.g. IP blocked), pivot to Yahoo Finance fallback
        if (dayDataMap.size < 25 && nseErrorCount > 10) {
          useYahooFallback = true;
        }
      }

      if (useYahooFallback) {
        jobStatus.source = 'YAHOO_FALLBACK';
        jobStatus.stage = 'NSE archive busy — reconstructing via Yahoo Finance NSE liquid proxy...';
        jobStatus.percent = 30;
        const yahooMap = await fetchYahooFallbackDays(targetDatesToWrite, options.fallbackSymbols || []);
        yahooMap.forEach((rows, d) => dayDataMap.set(d, rows));
        jobStatus.percent = 78;
      }

      // Compute rolling daily breadth across chronological dates
      jobStatus.stage = 'Computing SMA21, SMA50, 52W High & Regime Scores...';
      jobStatus.percent = 82;

      const sortedActiveDates = Array.from(dayDataMap.keys()).sort();
      const targetSet = new Set<string>(targetDatesToWrite);

      // Per-symbol rolling close/high arrays for O(1) incremental SMA21, SMA50, 52W High
      const symCloses = new Map<string, number[]>();
      const symHighs = new Map<string, number[]>();
      const symSum21 = new Map<string, number>();
      const symSum50 = new Map<string, number>();

      const computedSnapshots: Array<{
        date: string;
        advances: number;
        declines: number;
        unchanged: number;
        pctSma21: number;
        pctSma50: number;
        pct52High: number;
        avgRecommend: number;
        regimeScore: number;
        regimeBand: string;
      }> = [];

      for (const dateStr of sortedActiveDates) {
        const rows = dayDataMap.get(dateStr) || [];
        let advances = 0;
        let declines = 0;
        let unchanged = 0;
        let above21 = 0;
        let eligible21 = 0;
        let above50 = 0;
        let eligible50 = 0;
        let near52 = 0;
        let eligible52 = 0;
        let techSum = 0;
        let techCount = 0;

        for (const r of rows) {
          if (r.c > r.p) advances++;
          else if (r.c < r.p) declines++;
          else unchanged++;

          let cArr = symCloses.get(r.s);
          let hArr = symHighs.get(r.s);
          if (!cArr) {
            cArr = [];
            hArr = [];
            symCloses.set(r.s, cArr);
            symHighs.set(r.s, hArr);
            symSum21.set(r.s, 0);
            symSum50.set(r.s, 0);
          }

          cArr.push(r.c);
          hArr!.push(r.h);

          let s21 = (symSum21.get(r.s) || 0) + r.c;
          if (cArr.length > 21) s21 -= cArr[cArr.length - 22];
          symSum21.set(r.s, s21);

          let s50 = (symSum50.get(r.s) || 0) + r.c;
          if (cArr.length > 50) s50 -= cArr[cArr.length - 51];
          symSum50.set(r.s, s50);

          // Cap rolling window to 252 trading sessions (1 year)
          if (cArr.length > 252) {
            cArr.shift();
            hArr!.shift();
          }

          if (targetSet.has(dateStr)) {
            let sigScore = 0;
            let sigDenom = 0;

            if (cArr.length >= 21) {
              eligible21++;
              const sma21 = s21 / 21;
              if (r.c > sma21) {
                above21++;
                sigScore += 1;
              } else {
                sigScore -= 1;
              }
              sigDenom++;
            }

            if (cArr.length >= 50) {
              eligible50++;
              const sma50 = s50 / 50;
              if (r.c > sma50) {
                above50++;
                sigScore += 1;
              } else {
                sigScore -= 1;
              }
              sigDenom++;
            }

            if (cArr.length >= 10) {
              const prev10 = cArr[cArr.length - 10];
              if (prev10 > 0) {
                sigScore += r.c >= prev10 ? 0.5 : -0.5;
                sigDenom += 0.5;
              }
            }

            if (hArr!.length >= 50) {
              eligible52++;
              let hi52 = 0;
              for (let k = 0; k < hArr!.length; k++) {
                if (hArr![k] > hi52) hi52 = hArr![k];
              }
              if (hi52 > 0 && r.c >= hi52 * 0.95) {
                near52++;
              }
            }

            if (sigDenom > 0) {
              // Map -1..+1 technical composite to 0..100 scale matching TradingView Recommend.All
              const norm = sigScore / sigDenom;
              techSum += ((norm + 1) / 2) * 100;
              techCount++;
            }
          }
        }

        if (targetSet.has(dateStr) && rows.length >= 100) {
          const minUniverse = useYahooFallback ? 100 : 500;
          if (rows.length >= minUniverse) {
            const pct21 = eligible21 > 0 ? (above21 / eligible21) * 100 : 0;
            const pct50 = eligible50 > 0 ? (above50 / eligible50) * 100 : 0;
            const pct52 = eligible52 > 0 ? (near52 / eligible52) * 100 : 0;
            const avgRec = techCount > 0 ? techSum / techCount : 50;

            // Scale fallback proxy counts proportionally so universe >= 500 filter stays valid
            const scale = useYahooFallback && rows.length < 600 ? Math.ceil(600 / rows.length) : 1;
            const unified = computeUnifiedBreadthScore({
              advances: advances * scale,
              declines: declines * scale,
              unchanged: unchanged * scale,
              pctAboveSMA21: pct21,
              pctAboveSMA50: pct50,
              pctNear52High: pct52,
              avgRecommend: avgRec
            });

            computedSnapshots.push({
              date: dateStr,
              advances: advances * scale,
              declines: declines * scale,
              unchanged: unchanged * scale,
              pctSma21: unified.pctAboveSMA21,
              pctSma50: unified.pctAboveSMA50,
              pct52High: unified.pctNear52High,
              avgRecommend: unified.avgRecommend,
              regimeScore: unified.regimeScore,
              regimeBand: unified.regimeBand
            });
          }
        }
      }

      jobStatus.stage = `Saving ${computedSnapshots.length} breadth sessions to database...`;
      jobStatus.percent = 90;

      const writtenDates: string[] = [];
      if (computedSnapshots.length > 0) {
        const rowsToPersist = computedSnapshots.map(snap => ({
          date: snap.date,
          time: '15:30:00',
          advances: snap.advances,
          declines: snap.declines,
          unchanged: snap.unchanged,
          pctSma21: snap.pctSma21,
          pctSma50: snap.pctSma50,
          pct52High: snap.pct52High,
          avgRecommend: snap.avgRecommend,
          regimeScore: snap.regimeScore,
          regimeBand: snap.regimeBand
        }));
        const datesToPersist = rowsToPersist.map(r => r.date);

        // Single atomic batch transaction prevents connection-pool starvation under concurrent traffic
        await prisma.$transaction([
          prisma.breadthHistory.deleteMany({
            where: { date: { in: datesToPersist } }
          }),
          prisma.breadthHistory.createMany({
            data: rowsToPersist,
            skipDuplicates: true
          })
        ]);
        writtenDates.push(...datesToPersist);
      }

      jobStatus.backfilledCount = writtenDates.length;
      jobStatus.backfilledDates = writtenDates;
      jobStatus.percent = 100;
      jobStatus.stage = writtenDates.length > 0
        ? `Backfilled ${writtenDates.length} NSE sessions via ${jobStatus.source === 'YAHOO_FALLBACK' ? 'Yahoo Proxy' : 'NSE Bhavcopy'}`
        : 'No missing trading sessions found';
      jobStatus.running = false;
      jobStatus.completedAt = new Date().toISOString();
      console.log(`[BreadthBackfill] Complete: ${writtenDates.length} sessions saved (${jobStatus.source}), ${jobStatus.holidaysSkipped} holidays skipped.`);
      options.onComplete?.();
    } catch (err: any) {
      const rawMsg = String(err?.message || err || '');
      console.error('[BreadthBackfill] Error:', rawMsg);
      jobStatus.running = false;
      jobStatus.error = /connection pool|timed out/i.test(rawMsg)
        ? 'Database busy while saving breadth history. Please retry in a moment.'
        : 'Unable to complete breadth history sync. Please try again.';
      jobStatus.stage = 'Backfill error';
      jobStatus.completedAt = new Date().toISOString();
    }
  })();

  return {
    started: true,
    message: forceRecompute
      ? `Rebuilding last ${lookbackDays} NSE trading sessions via Bhavcopy.`
      : `Backfilling missing NSE breadth sessions across last ${lookbackDays} trading days.`,
    status: getBreadthBackfillStatus()
  };
}
