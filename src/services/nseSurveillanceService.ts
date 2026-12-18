import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export type RiskTier = 'restricted' | 'caution' | 'watch' | 'clean';

export interface RiskBadgeToken {
  code: string;
  label: string;
  tone: 'crimson' | 'amber' | 'slate' | 'sky';
  priority: number;
}

export interface SymbolSurveillanceProfile {
  symbol: string;
  securityName?: string;
  series: string;
  band: string;            // '2' | '5' | '10' | '20' | 'No Band' | ''
  bandPct: number | null;  // 2 | 5 | 10 | 20 | null
  isFno: boolean;
  isT2T: boolean;
  isSme: boolean;
  gsmStage: number | null;
  ltAsmStage: number | null;
  stAsmStage: number | null;
  esmStage: number | null;
  isIrp: boolean;
  isHighEncumbrance: boolean;
  isLossMaking: boolean;
  isBzSz: boolean;
  isFnoExit: boolean;
  isListingFeeDefault: boolean;
  varMarginPct: number | null;
  elmMarginPct: number | null;
  applicableMarginPct: number | null;
  mtfEligible: boolean;
  mtfQty: number | null;
  mtfValueCr: number | null;
  mtfValueChangeCr: number | null;
  mtfValueChangePct: number | null;
  mtfQtyChange: number | null;
  riskTier: RiskTier;
  isRisky: boolean;
  tags: RiskBadgeToken[];
  flags: string[];
  summary: string;
}

export interface MarketMtfSummary {
  reportingDate: string | null;
  prevReportingDate: string | null;
  beginOutstandingCr: number | null;
  freshExposureCr: number | null;
  liquidatedCr: number | null;
  endOutstandingCr: number | null;
  netDailyFlowCr: number | null;
  activeStockCount: number;
}

export interface SurveillanceSnapshotMeta {
  updatedAt: string;
  regIndDate: string | null;
  secListFetched: boolean;
  mtfDate: string | null;
  mtfPrevDate: string | null;
  varDate: string | null;
  totalSymbols: number;
  counts: {
    restricted: number;
    caution: number;
    watch: number;
    clean: number;
    asm: number;
    esm: number;
    gsm: number;
    t2t: number;
    sme: number;
    mtf: number;
    tightBand: number;
  };
}

export interface SurveillanceSnapshot {
  meta: SurveillanceSnapshotMeta;
  marketMtf: MarketMtfSummary;
  items: Record<string, SymbolSurveillanceProfile>;
}

// Compact payload sent over the wire to /api/v1/surveillance/map to keep payload fast & tiny
export interface CompactRiskRecord {
  s: string;              // series
  b: string;              // band ('2','5','10','20','No Band','')
  bp: number | null;      // bandPct
  t: RiskTier;            // riskTier
  r: 0 | 1;               // isRisky (for Exclude Risky toggle)
  t2t?: 1;
  sme?: 1;
  fno?: 1;
  gsm?: number;
  lta?: number;           // LT-ASM stage
  sta?: number;           // ST-ASM stage
  esm?: number;           // ESM stage
  irp?: 1;
  plg?: 1;                // >50% encumbrance/pledge
  los?: 1;                // loss-making
  fx?: 1;                 // F&O exit
  mgn?: number;           // applicableMarginPct
  mtf?: [number, number, number | null, number | null, number | null]; // [valCr, qty, chgCr, chgPct, qtyChg]
  tg: Array<[string, string]>; // [[code, tone], ...]
  fl?: string[];          // detailed flags list (only when non-empty)
  sm?: string;            // summary sentence (only for non-clean or MTF)
}

const CACHE_FILE_PATH = path.join(process.cwd(), 'data', 'nse_surveillance_cache.json');
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const NSE_HOSTS = ['https://nsearchives.nseindia.com', 'https://archives.nseindia.com'];

const FETCH_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://www.nseindia.com/',
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDateParts(date: Date): { ddmmyy: string; ddmmyyyy: string; iso: string } {
  const dd = pad2(date.getDate());
  const mm = pad2(date.getMonth() + 1);
  const yyyy = String(date.getFullYear());
  const yy = yyyy.slice(-2);
  return {
    ddmmyy: `${dd}${mm}${yy}`,
    ddmmyyyy: `${dd}${mm}${yyyy}`,
    iso: `${yyyy}-${mm}-${dd}`,
  };
}

function getRecentCandidateDates(maxBackDays = 10): Date[] {
  // Use IST clock so NSE EOD archive dates match Indian market calendar
  const nowUtc = Date.now();
  const istNow = new Date(nowUtc + 5.5 * 60 * 60 * 1000);
  const base = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()));
  const dates: Date[] = [];
  for (let i = 0; i <= maxBackDays; i++) {
    const d = new Date(base.getTime() - i * 86400000);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue; // skip weekends
    dates.push(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }
  return dates;
}

async function fetchBufferWithFallback(relativePath: string, timeoutMs = 9000): Promise<Buffer | null> {
  for (const host of NSE_HOSTS) {
    const url = `${host}${relativePath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: FETCH_HEADERS, signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const arr = await res.arrayBuffer();
        if (arr.byteLength > 64) return Buffer.from(arr);
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Zero-dependency ZIP single-file extractor using the End-of-Central-Directory (EOCD)
 * and Central Directory entries. Handles NSE ZIPs that set bit-3 data descriptors
 * (where local file header compressedSize is 0).
 */
function extractFirstCsvFromZip(buf: Buffer): string | null {
  // Locate EOCD signature 0x06054b50 scanning backwards from end
  const minPos = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const cdEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  for (let e = 0; e < cdEntries; e++) {
    if (cdOffset + 46 > buf.length) break;
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;

    const method = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
    const fileName = buf.toString('utf8', cdOffset + 46, cdOffset + 46 + nameLen);

    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!fileName.toLowerCase().endsWith('.csv')) continue;
    if (localHeaderOffset + 30 > buf.length) continue;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) continue;

    const compressed = buf.subarray(dataStart, dataEnd);
    if (method === 0) {
      return compressed.toString('utf8');
    }
    if (method === 8) {
      return zlib.inflateRawSync(compressed).toString('utf8');
    }
  }
  return null;
}

/**
 * Lightweight RFC-4180 CSV line splitter supporting quoted commas.
 */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsvObjects(text: string): Array<Record<string, string>> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = splitCsvLine(lines[i]);
    if (vals.length === 0) continue;
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = vals[j] ?? '';
    }
    rows.push(obj);
  }
  return rows;
}

function parseNseStage(val: string | undefined): number | null {
  if (!val) return null;
  const v = val.trim();
  if (!v || v === '100' || v === 'NA' || v === '-') return null;
  const num = Number(v);
  return Number.isFinite(num) && num >= 0 && num <= 10 ? num : null;
}

function parseNseActiveFlag(val: string | undefined): boolean {
  if (!val) return false;
  const v = val.trim();
  return v !== '' && v !== '100' && v !== 'NA' && v !== '-';
}

function toRoman(stage: number): string {
  if (stage === 0) return '0';
  if (stage === 1) return 'I';
  if (stage === 2) return 'II';
  if (stage === 3) return 'III';
  if (stage === 4) return 'IV';
  return String(stage);
}

interface MtfDayData {
  dateIso: string;
  reportingDate: string | null;
  beginOutstandingCr: number | null;
  freshExposureCr: number | null;
  liquidatedCr: number | null;
  endOutstandingCr: number | null;
  symbols: Map<string, { qty: number; valueCr: number; name?: string }>;
}

function parseMtfCsv(csvText: string, dateIso: string): MtfDayData {
  const lines = csvText.split(/\r?\n/);
  let reportingDate: string | null = null;
  let beginOutstandingCr: number | null = null;
  let freshExposureCr: number | null = null;
  let liquidatedCr: number | null = null;
  let endOutstandingCr: number | null = null;
  const symbols = new Map<string, { qty: number; valueCr: number; name?: string }>();

  let tableStarted = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = splitCsvLine(line);
    if (!reportingDate && /reporting date/i.test(cols[0] || '')) {
      const m = (cols[0] || '').match(/reporting date\s+([0-9A-Za-z-]+)/i);
      if (m) reportingDate = m[1];
      continue;
    }

    if (!tableStarted) {
      const sr = cols[0];
      const part = (cols[1] || '').toLowerCase();
      const valLakhs = Number((cols[2] || '').replace(/,/g, ''));
      if (sr === '1' && Number.isFinite(valLakhs)) beginOutstandingCr = Number((valLakhs / 100).toFixed(2));
      else if (sr === '2' && Number.isFinite(valLakhs)) freshExposureCr = Number((valLakhs / 100).toFixed(2));
      else if (sr === '3' && Number.isFinite(valLakhs)) liquidatedCr = Number((valLakhs / 100).toFixed(2));
      else if (sr === '4' && Number.isFinite(valLakhs)) endOutstandingCr = Number((valLakhs / 100).toFixed(2));
      else if (part.includes('outstanding at the end') && Number.isFinite(valLakhs)) {
        endOutstandingCr = Number((valLakhs / 100).toFixed(2));
      }

      if ((cols[0] || '').toLowerCase() === 'symbol' && cols.length >= 4) {
        tableStarted = true;
      }
      continue;
    }

    const sym = (cols[0] || '').toUpperCase().trim();
    if (!sym || sym === 'TOTAL' || sym === 'SYMBOL') continue;
    const name = cols[1] || '';
    const qty = Number((cols[2] || '').replace(/,/g, ''));
    const amtLakhs = Number((cols[3] || '').replace(/,/g, ''));
    if (!Number.isFinite(qty) && !Number.isFinite(amtLakhs)) continue;
    const valueCr = Number.isFinite(amtLakhs) ? Number((amtLakhs / 100).toFixed(2)) : 0;
    const existing = symbols.get(sym);
    if (existing) {
      existing.qty += Number.isFinite(qty) ? qty : 0;
      existing.valueCr = Number((existing.valueCr + valueCr).toFixed(2));
    } else {
      symbols.set(sym, { qty: Number.isFinite(qty) ? qty : 0, valueCr, name });
    }
  }

  return {
    dateIso,
    reportingDate,
    beginOutstandingCr,
    freshExposureCr,
    liquidatedCr,
    endOutstandingCr,
    symbols,
  };
}

interface VarMarginEntry {
  varPct: number;
  elmPct: number;
  applicablePct: number;
}

function parseVarMarginDat(text: string): Map<string, VarMarginEntry> {
  const map = new Map<string, VarMarginEntry>();
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line.startsWith('20,')) continue;
    const cols = line.split(',');
    if (cols.length < 10) continue;
    const sym = (cols[1] || '').toUpperCase().trim();
    const series = (cols[2] || '').toUpperCase().trim();
    if (!sym || !['EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ'].includes(series)) continue;
    const varPct = Number(cols[4]);
    const elmPct = Number(cols[5]);
    const applicablePct = Number(cols[9]);
    if (!Number.isFinite(applicablePct)) continue;
    // Prefer EQ/BE/SM primary equity record if duplicate
    if (!map.has(sym) || series === 'EQ' || series === 'BE' || series === 'SM') {
      map.set(sym, {
        varPct: Number.isFinite(varPct) ? Number(varPct.toFixed(2)) : 0,
        elmPct: Number.isFinite(elmPct) ? Number(elmPct.toFixed(2)) : 0,
        applicablePct: Number(applicablePct.toFixed(2)),
      });
    }
  }
  return map;
}

function parseBandFromRemarks(remarks: string): number | null {
  const m = remarks.match(/GSM\s+STAGE\s*-\s*([0IVX0-9]+)/i);
  if (!m) return null;
  const tok = m[1].toUpperCase();
  if (tok === '0') return 0;
  if (tok === 'I' || tok === '1') return 1;
  if (tok === 'II' || tok === '2') return 2;
  if (tok === 'III' || tok === '3') return 3;
  if (tok === 'IV' || tok === '4') return 4;
  return null;
}

function buildProfile(
  symbol: string,
  reg: Record<string, string> | undefined,
  sec: Record<string, string> | undefined,
  mtfCur: { qty: number; valueCr: number; name?: string } | undefined,
  mtfPrev: { qty: number; valueCr: number } | undefined,
  varInfo: VarMarginEntry | undefined,
): SymbolSurveillanceProfile {
  const series = (reg?.['Series'] || sec?.['Series'] || 'EQ').toUpperCase().trim();
  const securityName = sec?.['Security Name'] || mtfCur?.name || undefined;
  const rawBand = (sec?.['Band'] || '').trim();
  const band = rawBand || '';
  const bandNum = Number(band);
  const bandPct = Number.isFinite(bandNum) && bandNum > 0 ? bandNum : null;
  const isFno = band.toLowerCase() === 'no band';

  const isT2T = series === 'BE' || series === 'BZ' || series === 'ST' || series === 'SZ';
  const isSme = series === 'SM' || series === 'ST' || series === 'SZ';

  const gsmFromReg = parseNseStage(reg?.['GSM']);
  const gsmFromSec = sec?.['Remarks'] ? parseBandFromRemarks(sec['Remarks']) : null;
  const gsmStage = gsmFromReg !== null ? gsmFromReg : gsmFromSec;
  const ltAsmStage = parseNseStage(reg?.['Long_Term_Additional_Surveillance_Measure (Long Term ASM)']);
  const stAsmStage = parseNseStage(reg?.['Short_Term_Additional_Surveillance_Measure (Short Term ASM)']);
  const esmStage = parseNseStage(reg?.['ESM']);

  const isIrp = parseNseActiveFlag(reg?.['Insolvency_Resolution_Process(IRP)']);
  const isHighEncumbrance =
    parseNseActiveFlag(reg?.['The Overall encumbered share in the scrip is more than 50 Percent.']) ||
    parseNseActiveFlag(reg?.['Pledge']) ||
    parseNseActiveFlag(reg?.['Total Pledge']);
  const isLossMaking = parseNseActiveFlag(reg?.['Loss making']);
  const isBzSz = parseNseActiveFlag(reg?.['Under BZ/SZ Series']) || series === 'BZ' || series === 'SZ';
  const isFnoExit = parseNseActiveFlag(reg?.['Derivative contracts in the scrip to be moved out of F and O']);
  const isListingFeeDefault = parseNseActiveFlag(reg?.['Company has failed to pay Annual listing fee']);

  const mtfEligible = Boolean(mtfCur && mtfCur.valueCr >= 0.05 && mtfCur.qty > 0);
  const mtfQty = mtfEligible && mtfCur ? Math.round(mtfCur.qty) : null;
  const mtfValueCr = mtfEligible && mtfCur ? Number(mtfCur.valueCr.toFixed(2)) : null;

  let mtfValueChangeCr: number | null = null;
  let mtfValueChangePct: number | null = null;
  let mtfQtyChange: number | null = null;
  if (mtfCur && mtfPrev) {
    mtfValueChangeCr = Number((mtfCur.valueCr - mtfPrev.valueCr).toFixed(2));
    mtfQtyChange = Math.round(mtfCur.qty - mtfPrev.qty);
    if (mtfPrev.valueCr > 0) {
      mtfValueChangePct = Number((((mtfCur.valueCr - mtfPrev.valueCr) / mtfPrev.valueCr) * 100).toFixed(2));
    }
  }

  // Determine composite Risk Tier
  let riskTier: RiskTier = 'clean';
  if (
    gsmStage !== null ||
    (ltAsmStage !== null && ltAsmStage >= 3) ||
    (stAsmStage !== null && stAsmStage >= 2) ||
    (esmStage !== null && esmStage >= 2) ||
    isIrp ||
    isBzSz ||
    bandPct === 2
  ) {
    riskTier = 'restricted';
  } else if (
    (ltAsmStage !== null && ltAsmStage >= 1) ||
    (stAsmStage !== null && stAsmStage >= 1) ||
    (esmStage !== null && esmStage >= 1) ||
    isT2T ||
    bandPct === 5
  ) {
    riskTier = 'caution';
  } else if (
    bandPct === 10 ||
    isSme ||
    isHighEncumbrance ||
    isLossMaking ||
    isFnoExit ||
    isListingFeeDefault
  ) {
    riskTier = 'watch';
  }

  const isRisky = riskTier === 'restricted' || riskTier === 'caution';

  // Ordered compact display tags (priority ascending)
  const tags: RiskBadgeToken[] = [];
  const flags: string[] = [];

  if (isIrp) {
    tags.push({ code: 'IRP', label: 'Insolvency Resolution Process (IBC/IRP)', tone: 'crimson', priority: 1 });
    flags.push('Insolvency Resolution Process (IRP)');
  }
  if (gsmStage !== null) {
    const rom = toRoman(gsmStage);
    tags.push({ code: `GSM-${rom}`, label: `Graded Surveillance Measure Stage ${rom}`, tone: 'crimson', priority: 2 });
    flags.push(`GSM Stage ${rom} (Graded Surveillance)`);
  }
  if (ltAsmStage !== null) {
    const rom = toRoman(ltAsmStage);
    const tone = ltAsmStage >= 3 ? 'crimson' : 'amber';
    tags.push({ code: `ASM-${rom}`, label: `Long-Term ASM Stage ${rom}`, tone, priority: 3 });
    flags.push(`Long-Term ASM Stage ${rom}`);
  }
  if (stAsmStage !== null) {
    const rom = toRoman(stAsmStage);
    const tone = stAsmStage >= 2 ? 'crimson' : 'amber';
    tags.push({ code: `ST-ASM-${rom}`, label: `Short-Term ASM Stage ${rom}`, tone, priority: 4 });
    flags.push(`Short-Term ASM Stage ${rom}`);
  }
  if (esmStage !== null) {
    const rom = toRoman(esmStage);
    const tone = esmStage >= 2 ? 'crimson' : 'amber';
    tags.push({ code: `ESM-${rom}`, label: `Enhanced Surveillance Measure Stage ${rom}`, tone, priority: 5 });
    flags.push(`ESM Stage ${rom} (Enhanced Surveillance)`);
  }
  if (isBzSz) {
    tags.push({ code: series === 'SZ' ? 'SZ' : 'BZ', label: `${series} Non-Compliance Trade-to-Trade`, tone: 'crimson', priority: 6 });
    flags.push(`${series} Series (Non-Compliance · Trade-to-Trade)`);
  } else if (isT2T) {
    tags.push({ code: 'T2T', label: `${series} Trade-to-Trade (100% Delivery)`, tone: 'amber', priority: 7 });
    flags.push(`${series} Series · Trade-to-Trade (100% delivery mandatory, no intraday)`);
  }
  if (isSme) {
    tags.push({ code: 'SME', label: `NSE Emerge SME (${series})`, tone: 'slate', priority: 8 });
    flags.push(`NSE Emerge SME Board (${series} lot-based trading)`);
  }
  if (bandPct === 2) {
    tags.push({ code: '2%', label: '2% Daily Circuit Limit', tone: 'crimson', priority: 9 });
    flags.push('2% Tight Daily Price Band');
  } else if (bandPct === 5) {
    tags.push({ code: '5%', label: '5% Daily Circuit Limit', tone: 'amber', priority: 10 });
    flags.push('5% Daily Price Band');
  } else if (bandPct === 10) {
    tags.push({ code: '10%', label: '10% Daily Circuit Limit', tone: 'slate', priority: 11 });
  }
  if (isHighEncumbrance) {
    flags.push('High Promoter Pledge / >50% Encumbered Shares');
  }
  if (isFnoExit) {
    flags.push('F&O Exclusion Scheduled');
  }
  if (isLossMaking) {
    flags.push('NSE Loss-Making Indicator');
  }
  if (isListingFeeDefault) {
    flags.push('Annual Listing Fee Non-Compliance');
  }
  if (mtfEligible) {
    tags.push({ code: 'MTF', label: 'MTF Margin Funding Active', tone: 'sky', priority: 20 });
  }

  tags.sort((a, b) => a.priority - b.priority);

  // Plain-English trading impact summary
  const summaryParts: string[] = [];
  if (isIrp) summaryParts.push('Active IBC/IRP proceedings');
  if (gsmStage !== null) summaryParts.push(`GSM Stage ${toRoman(gsmStage)} surveillance`);
  if (ltAsmStage !== null) summaryParts.push(`Long-Term ASM Stage ${toRoman(ltAsmStage)}`);
  if (stAsmStage !== null) summaryParts.push(`Short-Term ASM Stage ${toRoman(stAsmStage)}`);
  if (esmStage !== null) summaryParts.push(`ESM Stage ${toRoman(esmStage)}`);
  if (isT2T) summaryParts.push('100% delivery mandatory · No intraday');
  if (bandPct === 2 || bandPct === 5) summaryParts.push(`${bandPct}% daily circuit cap`);
  else if (isFno) summaryParts.push('No daily circuit cap (F&O eligible)');
  else if (bandPct) summaryParts.push(`${bandPct}% daily price band`);

  const summary =
    summaryParts.length > 0
      ? summaryParts.join(' · ')
      : isSme
        ? 'SME Emerge lot-traded equity'
        : 'Standard mainboard equity · Clean surveillance';

  return {
    symbol,
    securityName,
    series,
    band,
    bandPct,
    isFno,
    isT2T,
    isSme,
    gsmStage,
    ltAsmStage,
    stAsmStage,
    esmStage,
    isIrp,
    isHighEncumbrance,
    isLossMaking,
    isBzSz,
    isFnoExit,
    isListingFeeDefault,
    varMarginPct: varInfo ? varInfo.varPct : null,
    elmMarginPct: varInfo ? varInfo.elmPct : null,
    applicableMarginPct: varInfo ? varInfo.applicablePct : null,
    mtfEligible,
    mtfQty,
    mtfValueCr,
    mtfValueChangeCr,
    mtfValueChangePct,
    mtfQtyChange,
    riskTier,
    isRisky,
    tags,
    flags,
    summary,
  };
}

class NseSurveillanceService {
  private snapshot: SurveillanceSnapshot | null = null;
  private compactCache: { meta: SurveillanceSnapshotMeta; marketMtf: MarketMtfSummary; items: Record<string, CompactRiskRecord> } | null = null;
  private inFlight: Promise<SurveillanceSnapshot> | null = null;

  constructor() {
    this.loadDiskCacheSync();
  }

  private loadDiskCacheSync() {
    try {
      if (!fs.existsSync(CACHE_FILE_PATH)) return;
      const raw = fs.readFileSync(CACHE_FILE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as SurveillanceSnapshot;
      if (parsed && parsed.items && parsed.meta && Object.keys(parsed.items).length > 500) {
        this.snapshot = parsed;
        this.compactCache = null;
        console.log(
          `[NSE-Surveillance] Loaded cached snapshot (${parsed.meta.totalSymbols} symbols, REG_IND=${parsed.meta.regIndDate || 'n/a'}, MTF=${parsed.meta.mtfDate || 'n/a'})`,
        );
      }
    } catch (err: any) {
      console.warn('[NSE-Surveillance] Disk cache load skipped:', err?.message || err);
    }
  }

  private saveDiskCache(snap: SurveillanceSnapshot) {
    try {
      const dir = path.dirname(CACHE_FILE_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(CACHE_FILE_PATH, JSON.stringify(snap), 'utf8');
    } catch (err: any) {
      console.warn('[NSE-Surveillance] Disk cache write failed:', err?.message || err);
    }
  }

  private isStale(): boolean {
    if (!this.snapshot) return true;
    const age = Date.now() - new Date(this.snapshot.meta.updatedAt).getTime();
    return !Number.isFinite(age) || age > CACHE_TTL_MS;
  }

  public async getSnapshot(forceRefresh = false): Promise<SurveillanceSnapshot> {
    if (!forceRefresh && this.snapshot) {
      if (this.isStale() && !this.inFlight) {
        this.triggerBackgroundRefresh();
      }
      return this.snapshot;
    }
    if (this.inFlight) return this.inFlight;
    return this.triggerBackgroundRefresh();
  }

  private triggerBackgroundRefresh(): Promise<SurveillanceSnapshot> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.fetchAndBuildSnapshot()
      .then((snap) => {
        this.snapshot = snap;
        this.compactCache = null;
        this.saveDiskCache(snap);
        return snap;
      })
      .catch((err) => {
        console.error('[NSE-Surveillance] Live refresh error:', err?.message || err);
        if (this.snapshot) return this.snapshot;
        throw err;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  public async ensureWarmInBackground(): Promise<void> {
    if (this.snapshot && !this.isStale()) return;
    this.triggerBackgroundRefresh().catch((err) => {
      console.warn('[NSE-Surveillance] Background warm failed:', err?.message || err);
    });
  }

  public async getCompactMap(forceRefresh = false) {
    const snap = await this.getSnapshot(forceRefresh);
    if (!forceRefresh && this.compactCache) {
      return this.compactCache;
    }
    const items: Record<string, CompactRiskRecord> = {};
    for (const [sym, p] of Object.entries(snap.items)) {
      const rec: CompactRiskRecord = {
        s: p.series,
        b: p.band,
        bp: p.bandPct,
        t: p.riskTier,
        r: p.isRisky ? 1 : 0,
        tg: p.tags.map((tg) => [tg.code, tg.tone]),
      };
      if (p.isT2T) rec.t2t = 1;
      if (p.isSme) rec.sme = 1;
      if (p.isFno) rec.fno = 1;
      if (p.gsmStage !== null) rec.gsm = p.gsmStage;
      if (p.ltAsmStage !== null) rec.lta = p.ltAsmStage;
      if (p.stAsmStage !== null) rec.sta = p.stAsmStage;
      if (p.esmStage !== null) rec.esm = p.esmStage;
      if (p.isIrp) rec.irp = 1;
      if (p.isHighEncumbrance) rec.plg = 1;
      if (p.isLossMaking) rec.los = 1;
      if (p.isFnoExit) rec.fx = 1;
      if (p.applicableMarginPct !== null) rec.mgn = p.applicableMarginPct;
      if (p.mtfEligible && p.mtfValueCr !== null && p.mtfQty !== null) {
        rec.mtf = [p.mtfValueCr, p.mtfQty, p.mtfValueChangeCr, p.mtfValueChangePct, p.mtfQtyChange];
      }
      if (p.flags.length > 0) rec.fl = p.flags;
      if (p.riskTier !== 'clean' || p.mtfEligible) rec.sm = p.summary;
      items[sym] = rec;
    }

    this.compactCache = {
      meta: snap.meta,
      marketMtf: snap.marketMtf,
      items,
    };
    return this.compactCache;
  }

  public async getSymbolProfile(rawSymbol: string): Promise<{
    symbol: string;
    found: boolean;
    profile: SymbolSurveillanceProfile | null;
    meta: SurveillanceSnapshotMeta | null;
    marketMtf: MarketMtfSummary | null;
  }> {
    const cleaned = String(rawSymbol || '')
      .toUpperCase()
      .replace(/^NSE:/, '')
      .replace(/\.NS$/i, '')
      .trim();

    let snap = this.snapshot;
    if (!snap) {
      snap = await Promise.race([
        this.getSnapshot(false).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 900)),
      ]);
    } else if (this.isStale() && !this.inFlight) {
      this.ensureWarmInBackground();
    }

    const profile = snap?.items[cleaned] || null;
    return {
      symbol: cleaned,
      found: Boolean(profile),
      profile,
      meta: snap?.meta || null,
      marketMtf: snap?.marketMtf || null,
    };
  }

  private async fetchRegInd(): Promise<{ dateIso: string | null; map: Map<string, Record<string, string>> }> {
    const candidates = getRecentCandidateDates(10);
    for (const dt of candidates) {
      const { ddmmyy, iso } = formatDateParts(dt);
      const buf = await fetchBufferWithFallback(`/content/cm/REG_IND${ddmmyy}.csv`, 9000);
      if (!buf) continue;
      const rows = parseCsvObjects(buf.toString('utf8'));
      if (rows.length < 100) continue;
      const map = new Map<string, Record<string, string>>();
      for (const r of rows) {
        const sym = (r['Symbol'] || '').toUpperCase().trim();
        if (sym) map.set(sym, r);
      }
      return { dateIso: iso, map };
    }
    return { dateIso: null, map: new Map() };
  }

  private async fetchSecList(): Promise<{ fetched: boolean; map: Map<string, Record<string, string>> }> {
    const buf = await fetchBufferWithFallback('/content/equities/sec_list.csv', 9000);
    if (!buf) return { fetched: false, map: new Map() };
    const rows = parseCsvObjects(buf.toString('utf8'));
    const map = new Map<string, Record<string, string>>();
    for (const r of rows) {
      const sym = (r['Symbol'] || '').toUpperCase().trim();
      if (sym) map.set(sym, r);
    }
    return { fetched: map.size > 0, map };
  }

  private async fetchLatestTwoMtfDays(): Promise<MtfDayData[]> {
    const candidates = getRecentCandidateDates(12);
    const found: MtfDayData[] = [];
    for (const dt of candidates) {
      if (found.length >= 2) break;
      const { ddmmyy, iso } = formatDateParts(dt);
      const buf = await fetchBufferWithFallback(`/content/equities/mrg_trading_${ddmmyy}.zip`, 9000);
      if (!buf) continue;
      try {
        const csvText = extractFirstCsvFromZip(buf);
        if (!csvText) continue;
        const parsed = parseMtfCsv(csvText, iso);
        if (parsed.symbols.size > 50) {
          found.push(parsed);
        }
      } catch (err: any) {
        console.warn(`[NSE-Surveillance] Failed parsing MTF zip ${ddmmyy}:`, err?.message || err);
      }
    }
    return found;
  }

  private async fetchVarMargin(): Promise<{ dateIso: string | null; map: Map<string, VarMarginEntry> }> {
    const candidates = getRecentCandidateDates(7);
    for (const dt of candidates) {
      const { ddmmyyyy, iso } = formatDateParts(dt);
      for (const suffix of ['6', '5', '4', '1']) {
        const buf = await fetchBufferWithFallback(`/archives/nsccl/var/C_VAR1_${ddmmyyyy}_${suffix}.DAT`, 8000);
        if (!buf) continue;
        const map = parseVarMarginDat(buf.toString('utf8'));
        if (map.size > 200) {
          return { dateIso: iso, map };
        }
      }
    }
    return { dateIso: null, map: new Map() };
  }

  private async fetchAndBuildSnapshot(): Promise<SurveillanceSnapshot> {
    const t0 = Date.now();
    const [regRes, secRes, mtfDays, varRes] = await Promise.all([
      this.fetchRegInd(),
      this.fetchSecList(),
      this.fetchLatestTwoMtfDays(),
      this.fetchVarMargin(),
    ]);

    const mtfLatest = mtfDays[0] || null;
    const mtfPrev = mtfDays[1] || null;

    const allSymbols = new Set<string>();
    for (const s of regRes.map.keys()) allSymbols.add(s);
    for (const s of secRes.map.keys()) allSymbols.add(s);
    if (mtfLatest) {
      for (const s of mtfLatest.symbols.keys()) allSymbols.add(s);
    }

    const items: Record<string, SymbolSurveillanceProfile> = {};
    const counts = {
      restricted: 0,
      caution: 0,
      watch: 0,
      clean: 0,
      asm: 0,
      esm: 0,
      gsm: 0,
      t2t: 0,
      sme: 0,
      mtf: 0,
      tightBand: 0,
    };

    for (const sym of allSymbols) {
      const profile = buildProfile(
        sym,
        regRes.map.get(sym),
        secRes.map.get(sym),
        mtfLatest?.symbols.get(sym),
        mtfPrev?.symbols.get(sym),
        varRes.map.get(sym),
      );
      items[sym] = profile;
      counts[profile.riskTier]++;
      if (profile.ltAsmStage !== null || profile.stAsmStage !== null) counts.asm++;
      if (profile.esmStage !== null) counts.esm++;
      if (profile.gsmStage !== null) counts.gsm++;
      if (profile.isT2T) counts.t2t++;
      if (profile.isSme) counts.sme++;
      if (profile.mtfEligible) counts.mtf++;
      if (profile.bandPct === 2 || profile.bandPct === 5) counts.tightBand++;
    }

    const netDailyFlowCr =
      mtfLatest?.freshExposureCr !== null &&
      mtfLatest?.freshExposureCr !== undefined &&
      mtfLatest?.liquidatedCr !== null &&
      mtfLatest?.liquidatedCr !== undefined
        ? Number((mtfLatest.freshExposureCr - mtfLatest.liquidatedCr).toFixed(2))
        : null;

    const marketMtf: MarketMtfSummary = {
      reportingDate: mtfLatest?.reportingDate || mtfLatest?.dateIso || null,
      prevReportingDate: mtfPrev?.reportingDate || mtfPrev?.dateIso || null,
      beginOutstandingCr: mtfLatest?.beginOutstandingCr ?? null,
      freshExposureCr: mtfLatest?.freshExposureCr ?? null,
      liquidatedCr: mtfLatest?.liquidatedCr ?? null,
      endOutstandingCr: mtfLatest?.endOutstandingCr ?? null,
      netDailyFlowCr,
      activeStockCount: mtfLatest?.symbols.size ?? 0,
    };

    const meta: SurveillanceSnapshotMeta = {
      updatedAt: new Date().toISOString(),
      regIndDate: regRes.dateIso,
      secListFetched: secRes.fetched,
      mtfDate: mtfLatest?.dateIso || null,
      mtfPrevDate: mtfPrev?.dateIso || null,
      varDate: varRes.dateIso,
      totalSymbols: allSymbols.size,
      counts,
    };

    console.log(
      `[NSE-Surveillance] Synced ${meta.totalSymbols} symbols in ${Date.now() - t0}ms (ASM=${counts.asm}, ESM=${counts.esm}, GSM=${counts.gsm}, T2T=${counts.t2t}, MTF=${counts.mtf}, Band<=5%=${counts.tightBand})`,
    );

    return { meta, marketMtf, items };
  }
}

export const nseSurveillanceService = new NseSurveillanceService();
