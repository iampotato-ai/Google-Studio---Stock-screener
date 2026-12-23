/**
 * MomentumCharts Pro Fundamental Dossier & AI Concall Audit Service
 *
 * Powers the four MomentumCharts Pro intelligence upgrades:
 * 1. Floating Company Context Card (About, Theme, Sub-theme, Industry, Macro, Latest Concall Qtr)
 * 2. Floating 4-Quarter Financials Mini-Table (EPS/Sales YoY & QoQ, OPM%, P/E + Consistent/Accelerating flags)
 * 3. Deterministic Management Trust Score (0-100 across 6 auditable factors) + On-Demand Gemini AI Concall Audit
 * 4. Key Triggers, Active Theme & Live NSE/BSE Corporate Filings Feed (with PDF links & E/N/I timeline markers)
 */

import fs from 'fs';
import path from 'path';
import {
  getCompanyFundamentalsWithHtml,
  normalizeScreenerSymbol,
  type FullFundamentals,
  type QuarterlyResult,
} from '../utils/screenerFundamentals.js';
import { nseSurveillanceService } from './nseSurveillanceService.js';

export interface DossierQuarterRow {
  period: string;         // e.g. "Sep-26"
  rawPeriod: string;      // e.g. "Sep 2026"
  eps: number | null;
  epsYoYPct: number | null;
  epsQoQPct: number | null;
  salesCr: number | null;
  salesYoYPct: number | null;
  salesQoQPct: number | null;
  patCr: number | null;
  patYoYPct: number | null;
  opmPct: number | null;
  pe: number | null;
}

export interface TrendConsistencyFlags {
  consistent: { sales: boolean; pat: boolean; opm: boolean };
  accelerating: { sales: boolean; pat: boolean; opm: boolean };
}

export interface TrustAuditFactor {
  key: string;
  label: string;
  detail: string;
  points: number;
  maxPoints: number;
  status: 'positive' | 'neutral' | 'warn';
}

export interface ManagementTrustAudit {
  score: number;
  tier: 'High Credibility' | 'Moderate Credibility' | 'Watchlist Caution';
  tierTone: 'high' | 'moderate' | 'caution';
  baseScore: number;
  summary: string;
  factors: TrustAuditFactor[];
}

export interface FilingItem {
  id: string;
  date: string;            // ISO YYYY-MM-DD
  displayDate: string;     // e.g. "11 Dec"
  category: string;        // e.g. "SAST / Insider", "Earnings", "Concall", "Corporate Filing"
  markerType: 'N' | 'I' | 'E';
  title: string;
  summary: string;
  pdfUrl: string | null;
  source: string;
}

export interface QuarterlyTriggerHighlight {
  period: string;
  headline: string;
  detail: string;
  tone: 'positive' | 'neutral' | 'warn';
}

export interface ChartFundamentalDossier {
  symbol: string;
  companyName: string;
  description: string;
  macro: string;
  sector: string;
  industry: string;
  theme: string;
  subTheme: string;
  marketCapCr: number | null;
  rocePct: number | null;
  roePct: number | null;
  peRatio: number | null;
  debtToEquity: number | null;
  promoterHoldingPct: number | null;
  promoterPledgePct: number | null;
  fiiDiiPct: number | null;
  latestConcallQuarter: string | null;
  concallCount: number;
  concallLinks: Array<{ label: string; quarter: string; url: string }>;
  quarters: DossierQuarterRow[];
  quarters8?: DossierQuarterRow[];
  trends: TrendConsistencyFlags;
  trust: ManagementTrustAudit;
  circuit: {
    bandPct: number | null;
    isFnoNoBand: boolean;
    prevClose: number | null;
    upperCircuit: number | null;
    lowerCircuit: number | null;
  };
  activeTheme: {
    label: string;
    summary: string;
  };
  quarterlyHighlights: QuarterlyTriggerHighlight[];
  filings: FilingItem[];
  totalCatalystCount: number;
  pros: string[];
  cons: string[];
  updatedAt: string;
}

export interface StockContextHint {
  name?: string | null;
  sector?: string | null;
  industry?: string | null;
  close?: number | null;
  prevClose?: number | null;
  marketCapCr?: number | null;
  pe?: number | null;
  rsRating?: number | null;
  stageLabel?: string | null;
  mcsScore?: number | null;
  pctFrom52wHigh?: number | null;
  recentNews?: Array<{
    title: string;
    url?: string | null;
    publishedAt?: string | null;
    source?: string | null;
    catalyst?: string | null;
  }>;
}

interface ScreenerExtras {
  about: string;
  breadcrumbs: string[];
  concalls: Array<{ label: string; quarter: string; url: string }>;
  announcements: Array<{ date: string; title: string; url: string | null }>;
  ocfPositive: boolean | null;
}

export interface AiConcallAuditResult {
  symbol: string;
  active_theme_label: string;
  active_story_summary: string;
  credibility_verdict: string;
  credibility_rationale: string;
  promise_vs_delivery: Array<{
    area: string;
    commitment: string;
    delivery_status: 'Delivered' | 'On Track' | 'Mixed' | 'Watch';
    evidence: string;
  }>;
  key_growth_triggers: string[];
  key_risks: string[];
  generated_at: string;
}

const DOSSIER_MEM_TTL_MS = 6 * 60 * 60 * 1000; // 6h SWR memory cache
const DOSSIER_STALE_MS = 24 * 60 * 60 * 1000;
const EXTRAS_TTL_MS = 6 * 60 * 60 * 1000;
const FILINGS_TTL_MS = 30 * 60 * 1000; // 30m for live NSE filings
const FILINGS_EMPTY_TTL_MS = 3 * 60 * 1000; // 3m retry window if NSE throttled
const AI_AUDIT_TTL_MS = 12 * 60 * 60 * 1000;

const dossierCache = new Map<string, { ts: number; data: ChartFundamentalDossier }>();
const dossierInFlight = new Map<string, Promise<ChartFundamentalDossier>>();
const screenerExtrasCache = new Map<string, { ts: number; data: ScreenerExtras }>();
const nseFilingsCache = new Map<string, { ts: number; data: FilingItem[] }>();
const aiAuditCache = new Map<string, { ts: number; data: AiConcallAuditResult }>();

let diskCacheLoaded = false;
let diskFlushTimer: NodeJS.Timeout | null = null;

function getDiskCachePath(): string {
  return path.join(process.cwd(), 'data', 'chart_pro_dossier_cache.json');
}

const DOSSIER_CACHE_VERSION = 2;

function ensureDiskCacheLoaded(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  try {
    const p = getDiskCachePath();
    if (!fs.existsSync(p)) return;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    const now = Date.now();
    for (const [k, v] of Object.entries(raw as Record<string, { ts: number; ver?: number; data: ChartFundamentalDossier }>)) {
      if (v && v.data && v.ts && now - v.ts < DOSSIER_STALE_MS) {
        const qCount = Array.isArray(v.data.quarters) ? v.data.quarters.length : 0;
        // Auto-heal pre-v2 entries that may have cached stale/empty consolidated-only Screener pages
        if ((v.ver ?? 1) < DOSSIER_CACHE_VERSION && qCount < 4) continue;
        dossierCache.set(k.toUpperCase(), { ts: v.ts, data: v.data });
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

function scheduleDiskCacheFlush(): void {
  if (diskFlushTimer) return;
  diskFlushTimer = setTimeout(() => {
    diskFlushTimer = null;
    try {
      const dir = path.join(process.cwd(), 'data');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const entries = Array.from(dossierCache.entries())
        .sort((a, b) => b[1].ts - a[1].ts)
        .slice(0, 300);
      const out: Record<string, { ts: number; ver: number; data: ChartFundamentalDossier }> = {};
      for (const [k, v] of entries) out[k] = { ts: v.ts, ver: DOSSIER_CACHE_VERSION, data: v.data };
      fs.writeFileSync(getDiskCachePath(), JSON.stringify(out), 'utf8');
    } catch {
      // ignore disk write issues
    }
  }, 1000);
}

function reanchorCircuitHint(dossier: ChartFundamentalDossier, hint: StockContextHint = {}): ChartFundamentalDossier {
  const prevClose = Number(hint.prevClose || hint.close || dossier.circuit.prevClose || 0) || null;
  if (prevClose && dossier.circuit.bandPct && dossier.circuit.prevClose !== prevClose) {
    const band = dossier.circuit.bandPct;
    return {
      ...dossier,
      circuit: {
        ...dossier.circuit,
        prevClose,
        upperCircuit: +(prevClose * (1 + band / 100)).toFixed(2),
        lowerCircuit: +(prevClose * (1 - band / 100)).toFixed(2),
      },
    };
  }
  return dossier;
}

export function getFastCachedChartDossier(
  rawSymbol: string,
  hint: StockContextHint = {}
): { dossier: ChartFundamentalDossier; isStale: boolean } | null {
  ensureDiskCacheLoaded();
  const cleanSym = normalizeScreenerSymbol(rawSymbol);
  if (!cleanSym) return null;
  const cached = dossierCache.get(cleanSym);
  if (!cached) return null;
  const age = Date.now() - cached.ts;
  if (age >= DOSSIER_STALE_MS) return null;
  return {
    dossier: reanchorCircuitHint(cached.data, hint),
    isStale: age >= DOSSIER_MEM_TTL_MS,
  };
}

const SCRAPER_HEADERS: Record<string, string> = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://www.screener.in/',
};

function stripHtml(raw: string): string {
  return String(raw || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function formatShortPeriod(rawPeriod: string): string {
  const clean = String(rawPeriod || '').trim();
  const m = clean.match(/^([A-Za-z]{3})\s+(\d{4})$/);
  if (m) return `${m[1]}-${m[2].slice(-2)}`;
  return clean || '—';
}

function monthNameToFiscalQuarter(monthStr: string, yearNum: number): string {
  const m = monthStr.toLowerCase().slice(0, 3);
  // Indian FY runs Apr-Mar: Jun=Q1, Sep=Q2, Dec=Q3, Mar=Q4
  if (m === 'jun' || m === 'may' || m === 'apr') return `Q1 FY${String((yearNum + 1) % 100).padStart(2, '0')}`;
  if (m === 'sep' || m === 'aug' || m === 'jul') return `Q2 FY${String((yearNum + 1) % 100).padStart(2, '0')}`;
  if (m === 'dec' || m === 'nov' || m === 'oct') return `Q3 FY${String((yearNum + 1) % 100).padStart(2, '0')}`;
  return `Q4 FY${String(yearNum % 100).padStart(2, '0')}`;
}

function quarterStrFromPeriod(rawPeriod: string): string | null {
  const m = String(rawPeriod || '').trim().match(/^([A-Za-z]{3})\s+(\d{4})$/);
  if (!m) return null;
  return monthNameToFiscalQuarter(m[1], Number(m[2]));
}

function formatDisplayDate(isoDate: string): string {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = months[Number(m[2]) - 1] || m[2];
  return `${Number(m[3])} ${mo}`;
}

function parseDateToIso(raw: string): string {
  const str = String(raw || '').trim();
  if (!str) return new Date().toISOString().slice(0, 10);
  const iso = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  // NSE format: "11-Dec-2026 16:45:12" or "11-Dec-2026"
  const nseM = str.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})/);
  if (nseM) {
    const months: Record<string, string> = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
    };
    const mo = months[nseM[2].toLowerCase()];
    if (mo) {
      const yr = nseM[3].length === 2 ? `20${nseM[3]}` : nseM[3];
      return `${yr}-${mo}-${nseM[1].padStart(2, '0')}`;
    }
  }
  const dt = new Date(str);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function parseScreenerExtrasFromHtml(html: string, cleanSym: string): ScreenerExtras {
  const cached = screenerExtrasCache.get(cleanSym);
  if (cached && Date.now() - cached.ts < EXTRAS_TTL_MS && (cached.data.about || cached.data.breadcrumbs.length)) {
    return cached.data;
  }

  const empty: ScreenerExtras = {
    about: '',
    breadcrumbs: [],
    concalls: [],
    announcements: [],
    ocfPositive: null,
  };

  if (!html) {
    return cached?.data || empty;
  }

  // 1. Company About / Profile description
  let about = '';
  const aboutM = html.match(/<div[^>]*class="[^"]*about[^"]*"[^>]*>([\s\S]*?)<\/div>/i)
    || html.match(/<div[^>]*class="[^"]*company-profile[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (aboutM) {
    about = stripHtml(aboutM[1])
      .replace(/^About\s*/i, '')
      .replace(/\s*Read More\s*$/i, '')
      .replace(/\[\d+\]/g, '')
      .trim();
    if (about.length > 260) {
      about = about.slice(0, 257).replace(/\s+\S*$/, '') + '...';
    }
  }

  // 2. Peer / Sector / Industry hierarchy breadcrumbs (Macro > Sector > Industry > Basic Industry)
  const breadcrumbs: string[] = [];
  const peersSec = html.match(/<section[^>]*id="peers"[^>]*>([\s\S]*?)<\/section>/i);
  if (peersSec) {
    const subM = peersSec[1].match(/<p[^>]*class="[^"]*sub[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    if (subM) {
      const links = subM[1].match(/<a[^>]*>([\s\S]*?)<\/a>/gi) || [];
      for (const a of links) {
        const txt = stripHtml(a);
        if (txt && txt.length > 1 && !breadcrumbs.includes(txt)) {
          breadcrumbs.push(txt);
        }
      }
    }
  }

  // 3. Concall transcripts & presentations
  const concalls: Array<{ label: string; quarter: string; url: string }> = [];
  const concallSec = html.match(/<div[^>]*class="[^"]*concalls[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i)
    || html.match(/<h3[^>]*>\s*Concalls\s*<\/h3>([\s\S]{0,6000}?)<\/ul>/i);
  if (concallSec) {
    const liMatches = concallSec[1].match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || [];
    for (const li of liMatches.slice(0, 8)) {
      const text = stripHtml(li);
      const dateM = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\b/i);
      const qtr = dateM ? monthNameToFiscalQuarter(dateM[1], Number(dateM[2])) : '';
      const hrefM = li.match(/href="(https?:\/\/[^"]+|\/[^"]+)"/i);
      const rawUrl = hrefM ? hrefM[1] : '';
      const url = rawUrl.startsWith('/') ? `https://www.screener.in${rawUrl}` : rawUrl;
      if (qtr || url) {
        concalls.push({
          label: dateM ? `${dateM[1]} ${dateM[2]}` : 'Concall',
          quarter: qtr || 'Recent',
          url,
        });
      }
    }
  }

  // 4. Recent Announcements from Screener Documents section
  const announcements: Array<{ date: string; title: string; url: string | null }> = [];
  const annSec = html.match(/<div[^>]*id="company-announcements-tab"[^>]*>([\s\S]*?)<\/div>/i)
    || html.match(/<h3[^>]*>\s*Announcements\s*<\/h3>([\s\S]{0,6000}?)<\/ul>/i);
  if (annSec) {
    const liMatches = annSec[1].match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || [];
    for (const li of liMatches.slice(0, 8)) {
      const hrefM = li.match(/href="(https?:\/\/[^"]+|\/[^"]+)"/i);
      const url = hrefM ? (hrefM[1].startsWith('/') ? `https://www.screener.in${hrefM[1]}` : hrefM[1]) : null;
      const txt = stripHtml(li);
      const dM = txt.match(/\b(\d{1,2}\s+[A-Za-z]{3}(?:\s+\d{4})?)\b/);
      const title = txt.replace(/\s*-\s*\d{1,2}\s+[A-Za-z]{3}.*$/, '').trim();
      if (title.length >= 6) {
        announcements.push({
          date: dM ? parseDateToIso(dM[1]) : new Date().toISOString().slice(0, 10),
          title: title.slice(0, 160),
          url,
        });
      }
    }
  }

  // 5. Operating Cash Flow positive check
  let ocfPositive: boolean | null = null;
  const cfSec = html.match(/<section[^>]*id="cash-flow"[^>]*>([\s\S]*?)<\/section>/i);
  if (cfSec) {
    const rowM = cfSec[1].match(/<tr[^>]*>[\s\S]*?Cash from Operating Activity[\s\S]*?<\/tr>/i);
    if (rowM) {
      const tds = rowM[0].match(/<td[^>]*>([\s\S]*?)<\/td>/gi) || [];
      const vals = tds.slice(1).map(td => {
        const cleaned = stripHtml(td).replace(/,/g, '');
        const n = parseFloat(cleaned);
        return Number.isFinite(n) ? n : null;
      }).filter((v): v is number => v !== null);
      if (vals.length > 0) {
        ocfPositive = vals[vals.length - 1] > 0;
      }
    }
  }

  const parsed: ScreenerExtras = { about, breadcrumbs, concalls, announcements, ocfPositive };
  screenerExtrasCache.set(cleanSym, { ts: Date.now(), data: parsed });
  return parsed;
}

function classifyFiling(subject: string, detail: string): { category: string; markerType: 'N' | 'I' | 'E' } {
  const text = `${subject} ${detail}`.toLowerCase();
  if (
    text.includes('sast') ||
    text.includes('reg. 29') ||
    text.includes('regulation 29') ||
    text.includes('insider') ||
    text.includes('pit regulation') ||
    text.includes('acquisition of shares') ||
    text.includes('disposal of shares') ||
    text.includes('pledge')
  ) {
    return { category: 'SAST / Insider', markerType: 'I' };
  }
  if (
    text.includes('financial result') ||
    text.includes('unaudited') ||
    text.includes('audited') ||
    text.includes('outcome of board meeting') ||
    text.includes('earnings')
  ) {
    return { category: 'Earnings Filing', markerType: 'E' };
  }
  if (text.includes('concall') || text.includes('conference call') || text.includes('transcript') || text.includes('investor presentation')) {
    return { category: 'Concall / Presentation', markerType: 'N' };
  }
  if (text.includes('order') || text.includes('contract') || text.includes('capex') || text.includes('expansion') || text.includes('usfda') || text.includes('approval')) {
    return { category: 'Growth Catalyst', markerType: 'N' };
  }
  return { category: 'Exchange Filing', markerType: 'N' };
}

async function fetchLiveNseFilings(symbol: string): Promise<FilingItem[]> {
  const cleanSym = normalizeScreenerSymbol(symbol);
  const cached = nseFilingsCache.get(cleanSym);
  const maxAge = cached && cached.data.length > 0 ? FILINGS_TTL_MS : FILINGS_EMPTY_TTL_MS;
  if (cached && Date.now() - cached.ts < maxAge) {
    return cached.data;
  }

  const out: FilingItem[] = [];
  try {
    const nseUrl = `https://www.nseindia.com/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(cleanSym)}`;
    const resp = await fetch(nseUrl, {
      headers: {
        'User-Agent': SCRAPER_HEADERS['User-Agent'],
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(cleanSym)}`,
      },
      signal: AbortSignal.timeout(2200),
    });

    if (resp.ok) {
      const json = await resp.json();
      if (Array.isArray(json)) {
        for (const item of json.slice(0, 12)) {
          const subject = String(item?.desc || item?.sm_desc || 'Corporate Filing').trim();
          const detail = String(item?.attchmntText || item?.attchmntDesc || subject).trim();
          const rawDate = String(item?.an_dt || item?.sort_date || item?.exchdisstime || '');
          const isoDate = parseDateToIso(rawDate);
          const rawPdf = String(item?.attchmntFile || '').trim();
          const pdfUrl = rawPdf && rawPdf.startsWith('http')
            ? rawPdf
            : (rawPdf ? `https://nsearchives.nseindia.com/corporate/${rawPdf.replace(/^\/+/, '')}` : null);
          const cls = classifyFiling(subject, detail);
          out.push({
            id: `nse_${isoDate}_${out.length}`,
            date: isoDate,
            displayDate: formatDisplayDate(isoDate),
            category: cls.category,
            markerType: cls.markerType,
            title: subject.length > 90 ? subject.slice(0, 87) + '...' : subject,
            summary: detail.length > 180 ? detail.slice(0, 177) + '...' : detail,
            pdfUrl,
            source: 'NSE Exchange',
          });
        }
      }
    }
  } catch {
    // NSE may rate-limit or block from datacenter IPs; Screener + DB fallbacks cover gracefully
  }

  nseFilingsCache.set(cleanSym, { ts: Date.now(), data: out });
  return out;
}

function buildQuarterRows(
  quarters: QuarterlyResult[],
  cmp: number | null,
  currentPe: number | null
): { rows: DossierQuarterRow[]; rows8: DossierQuarterRow[]; trends: TrendConsistencyFlags } {
  const valid = Array.isArray(quarters) ? quarters.filter(q => q && (q.sales_cr != null || q.eps != null || q.net_profit_cr != null)) : [];
  if (!valid.length) {
    return {
      rows: [],
      rows8: [],
      trends: {
        consistent: { sales: false, pat: false, opm: false },
        accelerating: { sales: false, pat: false, opm: false },
      },
    };
  }

  // `quarters` from screenerFundamentals is ordered oldest -> newest.
  const total = valid.length;
  const rowsNewestFirst: DossierQuarterRow[] = [];

  for (let i = total - 1; i >= Math.max(0, total - 8); i--) {
    const q = valid[i];
    const prevQ = i >= 1 ? valid[i - 1] : null;
    const yoyQ = i >= 4 ? valid[i - 4] : null;

    let epsYoYPct: number | null = null;
    if (q.eps != null && yoyQ?.eps != null && Math.abs(yoyQ.eps) > 0.01) {
      epsYoYPct = +(((q.eps - yoyQ.eps) / Math.abs(yoyQ.eps)) * 100).toFixed(0);
    } else if (q.profit_growth_yoy_pct != null) {
      epsYoYPct = Math.round(q.profit_growth_yoy_pct);
    }

    let epsQoQPct: number | null = null;
    if (q.eps != null && prevQ?.eps != null && Math.abs(prevQ.eps) > 0.01) {
      epsQoQPct = +(((q.eps - prevQ.eps) / Math.abs(prevQ.eps)) * 100).toFixed(0);
    } else if (q.profit_growth_qoq_pct != null) {
      epsQoQPct = Math.round(q.profit_growth_qoq_pct);
    }

    let salesYoYPct: number | null = q.sales_growth_yoy_pct != null ? Math.round(q.sales_growth_yoy_pct) : null;
    if (salesYoYPct == null && q.sales_cr != null && yoyQ?.sales_cr != null && yoyQ.sales_cr > 0) {
      salesYoYPct = Math.round(((q.sales_cr - yoyQ.sales_cr) / yoyQ.sales_cr) * 100);
    }

    let salesQoQPct: number | null = null;
    if (q.sales_cr != null && prevQ?.sales_cr != null && prevQ.sales_cr > 0) {
      salesQoQPct = Math.round(((q.sales_cr - prevQ.sales_cr) / prevQ.sales_cr) * 100);
    }

    // Trailing 4Q EPS -> implied P/E at CMP (or use stock PE for latest quarter)
    let pe: number | null = null;
    if (i === total - 1 && currentPe != null && currentPe > 0) {
      pe = +Number(currentPe).toFixed(1);
    } else if (cmp != null && cmp > 0) {
      const ttmSlice = valid.slice(Math.max(0, i - 3), i + 1).map(x => x.eps).filter((x): x is number => x != null);
      if (ttmSlice.length === 4) {
        const ttmEps = ttmSlice.reduce((a, b) => a + b, 0);
        if (ttmEps > 0.1) pe = +(cmp / ttmEps).toFixed(1);
      } else if (q.eps != null && q.eps > 0.1) {
        pe = +(cmp / (q.eps * 4)).toFixed(1);
      }
    }

    rowsNewestFirst.push({
      period: formatShortPeriod(q.quarter),
      rawPeriod: q.quarter,
      eps: q.eps != null ? +Number(q.eps).toFixed(1) : null,
      epsYoYPct,
      epsQoQPct,
      salesCr: q.sales_cr != null ? Math.round(q.sales_cr) : null,
      salesYoYPct,
      salesQoQPct,
      patCr: q.net_profit_cr != null ? Math.round(q.net_profit_cr) : null,
      patYoYPct: q.profit_growth_yoy_pct != null ? Math.round(q.profit_growth_yoy_pct) : epsYoYPct,
      opmPct: q.opm_pct != null ? Math.round(q.opm_pct) : null,
      pe,
    });
  }

  // Compute Consistent & Accelerating flags across the 4 latest quarters
  const recent4 = rowsNewestFirst.slice(0, 4);
  const salesYoYs = recent4.map(r => r.salesYoYPct).filter((v): v is number => v !== null);
  const patYoYs = recent4.map(r => r.patYoYPct).filter((v): v is number => v !== null);
  const opms = recent4.map(r => r.opmPct).filter((v): v is number => v !== null);

  const consistentSales = salesYoYs.length >= 3 && salesYoYs.filter(v => v >= 10).length >= Math.min(3, salesYoYs.length);
  const consistentPat = patYoYs.length >= 3 && patYoYs.filter(v => v >= 10).length >= Math.min(3, patYoYs.length);
  const consistentOpm = opms.length >= 3 && Math.min(...opms) >= 12 && (Math.max(...opms) - Math.min(...opms) <= 8);

  const acceleratingSales = salesYoYs.length >= 2 && salesYoYs[0] > salesYoYs[1] && salesYoYs[0] >= 12;
  const acceleratingPat = patYoYs.length >= 2 && patYoYs[0] > patYoYs[1] && patYoYs[0] >= 15;
  const acceleratingOpm = opms.length >= 2 && opms[0] >= opms[1] + 1;

  return {
    rows: recent4,
    rows8: rowsNewestFirst,
    trends: {
      consistent: { sales: consistentSales, pat: consistentPat, opm: consistentOpm },
      accelerating: { sales: acceleratingSales, pat: acceleratingPat, opm: acceleratingOpm },
    },
  };
}

function computeDeterministicTrustScore(params: {
  promoterPct: number | null;
  pledgePct: number | null;
  isHighEncumbrance: boolean;
  fiiDiiPct: number | null;
  rocePct: number | null;
  debtToEquity: number | null;
  ocfPositive: boolean | null;
  quarters: DossierQuarterRow[];
  concallCount: number;
  filingsCount: number;
}): ManagementTrustAudit {
  const baseScore = 40;
  const factors: TrustAuditFactor[] = [];

  // 1. Promoter Pledge (max +10)
  let pledgePts = 0;
  let pledgeDetail = 'Pledge data unavailable';
  let pledgeStatus: 'positive' | 'neutral' | 'warn' = 'neutral';
  if (params.isHighEncumbrance || (params.pledgePct != null && params.pledgePct >= 10)) {
    pledgePts = 0;
    pledgeDetail = params.pledgePct != null ? `${params.pledgePct.toFixed(1)}% promoter shares pledged (High)` : 'Flagged in NSE High Encumbrance list';
    pledgeStatus = 'warn';
  } else if (params.pledgePct != null && params.pledgePct <= 0.5) {
    pledgePts = 10;
    pledgeDetail = `${params.pledgePct.toFixed(1)}% shares pledged`;
    pledgeStatus = 'positive';
  } else if (params.pledgePct != null && params.pledgePct < 10) {
    pledgePts = 5;
    pledgeDetail = `${params.pledgePct.toFixed(1)}% low pledge`;
    pledgeStatus = 'neutral';
  } else {
    pledgePts = 10;
    pledgeDetail = '0.0% shares pledged (Clean NSE surveillance)';
    pledgeStatus = 'positive';
  }
  factors.push({
    key: 'pledge',
    label: 'Zero Promoter Pledge',
    detail: pledgeDetail,
    points: pledgePts,
    maxPoints: 10,
    status: pledgeStatus,
  });

  // 2. Promoter / Institutional Alignment (max +10)
  let alignPts = 0;
  let alignDetail = 'Shareholding breakdown unavailable';
  let alignStatus: 'positive' | 'neutral' | 'warn' = 'neutral';
  if (params.promoterPct != null) {
    if (params.promoterPct >= 50) {
      alignPts = 10;
      alignDetail = `${params.promoterPct.toFixed(1)}% promoter stake`;
      alignStatus = 'positive';
    } else if (params.promoterPct >= 35) {
      alignPts = 6;
      alignDetail = `${params.promoterPct.toFixed(1)}% promoter stake`;
      alignStatus = 'positive';
    } else if ((params.fiiDiiPct ?? 0) >= 35) {
      alignPts = 6;
      alignDetail = `Professionally run · ${params.fiiDiiPct!.toFixed(1)}% FII+DII`;
      alignStatus = 'positive';
    } else {
      alignPts = 3;
      alignDetail = `${params.promoterPct.toFixed(1)}% promoter stake`;
      alignStatus = 'neutral';
    }
  } else if (params.fiiDiiPct != null && params.fiiDiiPct >= 25) {
    alignPts = 6;
    alignDetail = `${params.fiiDiiPct.toFixed(1)}% institutional ownership`;
    alignStatus = 'positive';
  }
  factors.push({
    key: 'alignment',
    label: 'Strong Promoter Alignment',
    detail: alignDetail,
    points: alignPts,
    maxPoints: 10,
    status: alignStatus,
  });

  // 3. Consistent Earnings Delivery (max +15)
  const qRows = params.quarters;
  const posSales = qRows.filter(q => q.salesYoYPct != null && q.salesYoYPct > 0).length;
  const posPat = qRows.filter(q => q.patYoYPct != null && q.patYoYPct > 0).length;
  let earnPts = 0;
  let earnDetail = 'Awaiting multi-quarter earnings history';
  let earnStatus: 'positive' | 'neutral' | 'warn' = 'neutral';
  if (qRows.length >= 2) {
    const ratio = (posSales + posPat) / (qRows.length * 2);
    if (ratio >= 0.75) {
      earnPts = 15;
      earnDetail = `Multi-quarter Sales (${posSales}/${qRows.length}) & PAT (${posPat}/${qRows.length}) YoY growth`;
      earnStatus = 'positive';
    } else if (ratio >= 0.5) {
      earnPts = 9;
      earnDetail = `Sales (${posSales}/${qRows.length}) & PAT (${posPat}/${qRows.length}) positive YoY`;
      earnStatus = 'neutral';
    } else {
      earnPts = 3;
      earnDetail = `Uneven recent YoY growth (${posPat}/${qRows.length} PAT quarters)`;
      earnStatus = 'warn';
    }
  }
  factors.push({
    key: 'earnings',
    label: 'Consistent Earnings Delivery',
    detail: earnDetail,
    points: earnPts,
    maxPoints: 15,
    status: earnStatus,
  });

  // 4. Balance Sheet Prudence (max +10)
  let bsPts = 0;
  let bsDetail = 'Balance sheet metrics pending';
  let bsStatus: 'positive' | 'neutral' | 'warn' = 'neutral';
  const de = params.debtToEquity;
  if (de != null) {
    if (de <= 0.35) {
      bsPts = params.ocfPositive === false ? 6 : 10;
      bsDetail = `D/E ${de.toFixed(2)} (Low)${params.ocfPositive === true ? ', OCF positive' : ''}`;
      bsStatus = 'positive';
    } else if (de <= 0.85) {
      bsPts = 6;
      bsDetail = `D/E ${de.toFixed(2)} (Manageable)${params.ocfPositive === true ? ', OCF positive' : ''}`;
      bsStatus = 'positive';
    } else if (de <= 1.5) {
      bsPts = 3;
      bsDetail = `D/E ${de.toFixed(2)} (Moderate leverage)`;
      bsStatus = 'neutral';
    } else {
      bsPts = 0;
      bsDetail = `D/E ${de.toFixed(2)} (Elevated debt)`;
      bsStatus = 'warn';
    }
  } else if (params.ocfPositive === true) {
    bsPts = 6;
    bsDetail = 'Operating cash flow positive';
    bsStatus = 'positive';
  }
  factors.push({
    key: 'balance_sheet',
    label: 'Balance Sheet Prudence',
    detail: bsDetail,
    points: bsPts,
    maxPoints: 10,
    status: bsStatus,
  });

  // 5. Capital Efficiency — ROCE (max +10)
  let rocePts = 0;
  let roceDetail = 'ROCE not reported';
  let roceStatus: 'positive' | 'neutral' | 'warn' = 'neutral';
  if (params.rocePct != null) {
    if (params.rocePct >= 20) {
      rocePts = 10;
      roceDetail = `ROCE ${params.rocePct.toFixed(1)}% (Superior)`;
      roceStatus = 'positive';
    } else if (params.rocePct >= 14) {
      rocePts = 6;
      roceDetail = `ROCE ${params.rocePct.toFixed(1)}% (Healthy)`;
      roceStatus = 'positive';
    } else if (params.rocePct >= 9) {
      rocePts = 3;
      roceDetail = `ROCE ${params.rocePct.toFixed(1)}%`;
      roceStatus = 'neutral';
    } else {
      rocePts = 0;
      roceDetail = `ROCE ${params.rocePct.toFixed(1)}% (Sub-par)`;
      roceStatus = 'warn';
    }
  }
  factors.push({
    key: 'roce',
    label: 'Capital Efficiency',
    detail: roceDetail,
    points: rocePts,
    maxPoints: 10,
    status: roceStatus,
  });

  // 6. Active Concall & Filing Disclosures (max +5)
  const discCount = params.concallCount + Math.min(4, params.filingsCount);
  let discPts = 0;
  let discDetail = 'No recent concalls or filings indexed';
  let discStatus: 'positive' | 'neutral' | 'warn' = 'neutral';
  if (params.concallCount >= 2 || discCount >= 5) {
    discPts = 5;
    discDetail = `${params.concallCount} concalls & ${params.filingsCount} exchange filings tracked`;
    discStatus = 'positive';
  } else if (discCount >= 2) {
    discPts = 3;
    discDetail = `${params.concallCount} concall(s) & ${params.filingsCount} filings tracked`;
    discStatus = 'neutral';
  } else {
    discPts = 1;
    discDetail = 'Limited public concall disclosures';
    discStatus = 'neutral';
  }
  factors.push({
    key: 'disclosures',
    label: 'Active Concall Disclosures',
    detail: discDetail,
    points: discPts,
    maxPoints: 5,
    status: discStatus,
  });

  const totalEarned = factors.reduce((s, f) => s + f.points, 0);
  const score = Math.max(20, Math.min(100, Math.round(baseScore + totalEarned)));
  const tier: ManagementTrustAudit['tier'] =
    score >= 74 ? 'High Credibility' : (score >= 58 ? 'Moderate Credibility' : 'Watchlist Caution');
  const tierTone: ManagementTrustAudit['tierTone'] =
    score >= 74 ? 'high' : (score >= 58 ? 'moderate' : 'caution');

  return {
    score,
    tier,
    tierTone,
    baseScore,
    summary: 'Scored deterministically across promoter pledge, alignment, earnings delivery, ROCE, balance sheet & disclosures.',
    factors,
  };
}

function buildQuarterlyHighlights(rows: DossierQuarterRow[]): QuarterlyTriggerHighlight[] {
  const highlights: QuarterlyTriggerHighlight[] = [];
  for (const r of rows.slice(0, 3)) {
    const fq = quarterStrFromPeriod(r.rawPeriod) || r.period;
    const parts: string[] = [];
    if (r.salesYoYPct != null) {
      parts.push(`Revenue ${r.salesYoYPct >= 0 ? 'grew' : 'changed'} ${r.salesYoYPct >= 0 ? '+' : ''}${r.salesYoYPct}% YoY${r.salesCr != null ? ` to ₹${r.salesCr.toLocaleString('en-IN')} Cr` : ''}`);
    } else if (r.salesCr != null) {
      parts.push(`Revenue stood at ₹${r.salesCr.toLocaleString('en-IN')} Cr`);
    }
    if (r.epsYoYPct != null) {
      parts.push(`EPS ${r.epsYoYPct >= 0 ? '+' : ''}${r.epsYoYPct}% YoY`);
    }
    if (r.opmPct != null) {
      parts.push(`OPM ${r.opmPct}%`);
    }
    if (!parts.length) continue;

    let headline = `Quarter ${r.period}`;
    if (r.salesYoYPct != null && r.opmPct != null) {
      headline = `Rev ${r.salesYoYPct >= 0 ? '+' : ''}${r.salesYoYPct}% · OPM ${r.opmPct}%`;
    } else if (r.salesYoYPct != null) {
      headline = `Rev ${r.salesYoYPct >= 0 ? '+' : ''}${r.salesYoYPct}%`;
    } else if (r.epsYoYPct != null) {
      headline = `EPS ${r.epsYoYPct >= 0 ? '+' : ''}${r.epsYoYPct}%`;
    }

    const tone: 'positive' | 'neutral' | 'warn' =
      (r.salesYoYPct != null && r.salesYoYPct >= 15) || (r.epsYoYPct != null && r.epsYoYPct >= 20)
        ? 'positive'
        : ((r.salesYoYPct != null && r.salesYoYPct < 0) || (r.epsYoYPct != null && r.epsYoYPct < -10) ? 'warn' : 'neutral');

    highlights.push({
      period: fq,
      headline,
      detail: parts.join('; ') + '.',
      tone,
    });
  }
  return highlights;
}

function mergeFilingsSources(
  nseFilings: FilingItem[],
  announcements: Array<{ date: string; title: string; url: string | null }>,
  recentNews: StockContextHint['recentNews']
): FilingItem[] {
  const filings: FilingItem[] = [...nseFilings];
  const seenTitles = new Set(filings.map(f => f.title.toLowerCase().slice(0, 42)));

  for (const ann of announcements) {
    const k = ann.title.toLowerCase().slice(0, 42);
    if (seenTitles.has(k)) continue;
    seenTitles.add(k);
    const cls = classifyFiling(ann.title, '');
    filings.push({
      id: `scr_${ann.date}_${filings.length}`,
      date: ann.date,
      displayDate: formatDisplayDate(ann.date),
      category: cls.category,
      markerType: cls.markerType,
      title: ann.title.length > 90 ? ann.title.slice(0, 87) + '...' : ann.title,
      summary: ann.title,
      pdfUrl: ann.url,
      source: 'BSE/NSE Filing',
    });
  }

  for (const news of (recentNews || []).slice(0, 6)) {
    const t = String(news.title || '').trim();
    if (!t) continue;
    const k = t.toLowerCase().slice(0, 42);
    if (seenTitles.has(k)) continue;
    seenTitles.add(k);
    const iso = parseDateToIso(news.publishedAt || '');
    const cls = classifyFiling(t, news.catalyst || '');
    filings.push({
      id: `news_${iso}_${filings.length}`,
      date: iso,
      displayDate: formatDisplayDate(iso),
      category: news.catalyst || cls.category,
      markerType: cls.markerType,
      title: t.length > 90 ? t.slice(0, 87) + '...' : t,
      summary: t,
      pdfUrl: news.url || null,
      source: news.source || 'NSE Wire',
    });
  }

  filings.sort((a, b) => b.date.localeCompare(a.date));
  return filings.slice(0, 14);
}

export async function getChartFundamentalDossier(
  rawSymbol: string,
  hint: StockContextHint = {},
  forceRefresh: boolean = false
): Promise<ChartFundamentalDossier> {
  ensureDiskCacheLoaded();
  const cleanSym = normalizeScreenerSymbol(rawSymbol);
  if (!cleanSym) {
    throw new Error('Symbol is required');
  }

  const cached = dossierCache.get(cleanSym);
  if (!forceRefresh && cached) {
    const age = Date.now() - cached.ts;
    if (age < DOSSIER_MEM_TTL_MS) {
      return reanchorCircuitHint(cached.data, hint);
    }
    if (age < DOSSIER_STALE_MS) {
      // Stale-while-revalidate: serve immediately and refresh quietly in background
      if (!dossierInFlight.has(cleanSym)) {
        getChartFundamentalDossier(cleanSym, hint, true).catch(() => {});
      }
      return reanchorCircuitHint(cached.data, hint);
    }
  }

  if (!forceRefresh && dossierInFlight.has(cleanSym)) {
    return dossierInFlight.get(cleanSym)!;
  }

  const task = (async (): Promise<ChartFundamentalDossier> => {
    const nseFilingsPromise = fetchLiveNseFilings(cleanSym).catch(() => [] as FilingItem[]);
    const [fundBundle, nseFilingsOrTimeout, survProfile] = await Promise.all([
      getCompanyFundamentalsWithHtml(cleanSym, forceRefresh).catch((): { data: FullFundamentals; html: string | null } => ({
        data: {
          symbol: cleanSym,
          company_name: hint.name || cleanSym,
          ratios: {},
          quarters: [],
          shareholding: [],
          balance_sheet: {},
          pros_cons: { pros: [], cons: [] },
          derived_metrics: {},
        },
        html: null,
      })),
      Promise.race<FilingItem[] | null>([
        nseFilingsPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 850)),
      ]),
      nseSurveillanceService.getSymbolProfile(cleanSym).catch(() => null),
    ]);

    const fundamentals = fundBundle.data;
    const extras = parseScreenerExtrasFromHtml(fundBundle.html || '', cleanSym);
    const nseFilings = nseFilingsOrTimeout ?? [];

    const cmp = Number(hint.close || fundamentals.ratios?.current_price || 0) || null;
    const prevClose = Number(hint.prevClose || hint.close || fundamentals.ratios?.current_price || 0) || null;
    const peRatio = fundamentals.ratios?.pe ?? fundamentals.ratios?.stock_pe ?? (hint.pe ?? null);
    const marketCapCr = fundamentals.ratios?.market_cap_cr ?? (hint.marketCapCr ?? null);
    const rocePct = fundamentals.ratios?.roce_pct ?? null;
    const roePct = fundamentals.ratios?.roe_pct ?? null;
    const debtToEquity = fundamentals.derived_metrics?.debt_to_equity ?? fundamentals.balance_sheet?.debt_to_equity ?? fundamentals.ratios?.debt_to_equity ?? null;

    const latestSh = fundamentals.shareholding?.length
      ? fundamentals.shareholding[fundamentals.shareholding.length - 1]
      : null;
    const promoterHoldingPct = latestSh?.promoters_pct ?? null;
    const promoterPledgePct = latestSh?.pledged_pct ?? null;
    const fiiDiiPct = latestSh?.institutional_total_pct ?? fundamentals.derived_metrics?.fii_dii_total_pct ?? null;

    const { rows: quarters, rows8: quarters8, trends } = buildQuarterRows(fundamentals.quarters || [], cmp, peRatio);

    // Hierarchy: Screener breadcrumbs [Macro, Sector, Industry, Basic Industry] + MomentumScan fallback
    const bc = extras.breadcrumbs;
    const macro = bc[0] || hint.sector || 'NSE Equities';
    const sector = bc[1] || hint.sector || macro;
    const industry = bc[2] || hint.industry || sector;
    const theme = bc[3] || bc[2] || industry;
    const subTheme = bc.length >= 4 ? `${bc[2]} · ${bc[3]}` : (hint.industry || industry);

    const trimmedFilings = mergeFilingsSources(nseFilings, extras.announcements, hint.recentNews);

    // Latest Concall quarter (from concalls section, else latest reported quarter)
    const latestConcallQuarter =
      extras.concalls[0]?.quarter
      || (quarters[0] ? quarterStrFromPeriod(quarters[0].rawPeriod) : null)
      || null;

    // Official NSE Circuit Band from nseSurveillanceService
    const bandPct = survProfile?.profile?.bandPct ?? null;
    const isHighEncumbrance = Boolean(survProfile?.profile?.isHighEncumbrance);
    const isFnoNoBand = bandPct === null;
    const upperCircuit = prevClose && bandPct ? +(prevClose * (1 + bandPct / 100)).toFixed(2) : null;
    const lowerCircuit = prevClose && bandPct ? +(prevClose * (1 - bandPct / 100)).toFixed(2) : null;

    const trust = computeDeterministicTrustScore({
      promoterPct: promoterHoldingPct,
      pledgePct: promoterPledgePct,
      isHighEncumbrance,
      fiiDiiPct,
      rocePct,
      debtToEquity,
      ocfPositive: extras.ocfPositive,
      quarters,
      concallCount: extras.concalls.length,
      filingsCount: trimmedFilings.length,
    });

    const quarterlyHighlights = buildQuarterlyHighlights(quarters);

    const companyName = (fundamentals.company_name && fundamentals.company_name !== cleanSym)
      ? fundamentals.company_name
      : (hint.name || cleanSym);

    const description = extras.about
      || `${companyName} operates in the ${industry} segment under ${sector} on NSE.`;

    const activeThemeSummary = extras.about
      ? extras.about
      : (quarterlyHighlights[0]?.detail || `${companyName} is tracked under ${theme}. Run AI Concall Audit for a deep promise-vs-delivery synthesis.`);

    const dossier: ChartFundamentalDossier = {
      symbol: cleanSym,
      companyName,
      description,
      macro,
      sector,
      industry,
      theme,
      subTheme,
      marketCapCr,
      rocePct,
      roePct,
      peRatio,
      debtToEquity,
      promoterHoldingPct,
      promoterPledgePct,
      fiiDiiPct,
      latestConcallQuarter,
      concallCount: extras.concalls.length,
      concallLinks: extras.concalls.slice(0, 6),
      quarters,
      quarters8,
      trends,
      trust,
      circuit: {
        bandPct,
        isFnoNoBand,
        prevClose,
        upperCircuit,
        lowerCircuit,
      },
      activeTheme: {
        label: theme || industry || sector,
        summary: activeThemeSummary,
      },
      quarterlyHighlights,
      filings: trimmedFilings,
      totalCatalystCount: quarterlyHighlights.length + trimmedFilings.length,
      pros: (fundamentals.pros_cons?.pros || []).slice(0, 5),
      cons: (fundamentals.pros_cons?.cons || []).slice(0, 5),
      updatedAt: new Date().toISOString(),
    };

    dossierCache.set(cleanSym, { ts: Date.now(), data: dossier });
    scheduleDiskCacheFlush();

    // If NSE filings timed out during fast card load, enrich cache silently when it settles
    if (nseFilingsOrTimeout === null) {
      nseFilingsPromise.then((lateFilings) => {
        if (!lateFilings.length) return;
        const cur = dossierCache.get(cleanSym);
        if (!cur) return;
        const merged = mergeFilingsSources(lateFilings, extras.announcements, hint.recentNews);
        cur.data = {
          ...cur.data,
          filings: merged,
          totalCatalystCount: cur.data.quarterlyHighlights.length + merged.length,
        };
        scheduleDiskCacheFlush();
      }).catch(() => {});
    }

    return dossier;
  })();

  dossierInFlight.set(cleanSym, task);
  try {
    return await task;
  } finally {
    dossierInFlight.delete(cleanSym);
  }
}

export async function runAiConcallAudit(
  symbol: string,
  dossier: ChartFundamentalDossier,
  forceRefresh: boolean = false
): Promise<AiConcallAuditResult> {
  const cleanSym = normalizeScreenerSymbol(symbol);
  if (!forceRefresh) {
    const cached = aiAuditCache.get(cleanSym);
    if (cached && Date.now() - cached.ts < AI_AUDIT_TTL_MS) {
      return cached.data;
    }
  }

  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'dummy') {
    const err: any = new Error('Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI Concall Audit.');
    err.statusCode = 503;
    throw err;
  }

  const quartersText = dossier.quarters.length
    ? dossier.quarters.map(q =>
        `${q.period}: Sales=₹${q.salesCr ?? 'N/A'}Cr (YoY ${q.salesYoYPct ?? 'N/A'}%, QoQ ${q.salesQoQPct ?? 'N/A'}%), EPS=₹${q.eps ?? 'N/A'} (YoY ${q.epsYoYPct ?? 'N/A'}%), OPM=${q.opmPct ?? 'N/A'}%, P/E=${q.pe ?? 'N/A'}`
      ).join('\n')
    : 'No quarterly numbers available';

  const trustFactorsText = dossier.trust.factors
    .map(f => `- ${f.label}: ${f.detail} (+${f.points}/${f.maxPoints})`)
    .join('\n');

  const filingsText = dossier.filings.slice(0, 8)
    .map(f => `- [${f.date}] (${f.category}) ${f.title}: ${f.summary}`)
    .join('\n');

  const prompt = `You are an institutional Indian equities research analyst auditing management execution credibility, earnings consistency, and growth triggers for NSE:${cleanSym} (${dossier.companyName}).

Use ONLY the factual data provided below—do not invent revenue numbers, orders, or capex figures not present in the input.

COMPANY CONTEXT:
- Name: ${dossier.companyName} (NSE:${cleanSym})
- Hierarchy: ${dossier.macro} > ${dossier.sector} > ${dossier.industry} > ${dossier.theme}
- Profile: ${dossier.description}
- Market Cap: ₹${dossier.marketCapCr ?? 'N/A'} Cr | ROCE: ${dossier.rocePct ?? 'N/A'}% | ROE: ${dossier.roePct ?? 'N/A'}% | P/E: ${dossier.peRatio ?? 'N/A'} | D/E: ${dossier.debtToEquity ?? 'N/A'}
- Promoter Holding: ${dossier.promoterHoldingPct ?? 'N/A'}% | Pledge: ${dossier.promoterPledgePct ?? 'N/A'}% | FII+DII: ${dossier.fiiDiiPct ?? 'N/A'}%
- Latest Concall Quarter Indexed: ${dossier.latestConcallQuarter ?? 'None'} (${dossier.concallCount} concalls tracked)

DETERMINISTIC TRUST SCORE (${dossier.trust.score}/100 - ${dossier.trust.tier}):
${trustFactorsText}

LAST 4 QUARTERS FINANCIAL DELIVERY:
${quartersText}

SCREENER PROS: ${dossier.pros.join(' | ') || 'None'}
SCREENER CONS: ${dossier.cons.join(' | ') || 'None'}

RECENT EXCHANGE FILINGS & CATALYSTS:
${filingsText || 'No recent filings available'}

Produce a concise, institutional-grade Management Credibility & Active Story Audit matching the JSON schema. For promise_vs_delivery, evaluate 3 concrete execution pillars (e.g., Revenue Growth Trajectory, Margin Discipline, Capital Allocation / Governance) strictly evidenced by the numbers and filings above.`;

  const { GoogleGenAI, Type } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction: 'You are a disciplined NSE institutional equity analyst. Synthesize management execution quality, active growth theme, and filing catalysts concisely with zero fluff and zero fabricated figures.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          active_theme_label: {
            type: Type.STRING,
            description: 'Short 2-4 word active market theme, e.g. GLP-1 / CDMO, Specialty Pharma, Power T&D Capex',
          },
          active_story_summary: {
            type: Type.STRING,
            description: '2-3 sharp sentences explaining the current fundamental story, revenue/margin trajectory, and institutional thesis.',
          },
          credibility_verdict: {
            type: Type.STRING,
            description: 'One of: High Delivery, Solid Execution, Mixed Execution, Show-Me Story, Early Track Record',
          },
          credibility_rationale: {
            type: Type.STRING,
            description: '1-2 sentences explaining why management earned this credibility verdict based on delivery, governance, and ROCE.',
          },
          promise_vs_delivery: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                area: { type: Type.STRING, description: 'Execution pillar name' },
                commitment: { type: Type.STRING, description: 'Expected/stated operational benchmark' },
                delivery_status: { type: Type.STRING, description: 'Delivered, On Track, Mixed, or Watch' },
                evidence: { type: Type.STRING, description: 'Concrete figure or filing evidence from supplied data' },
              },
              required: ['area', 'commitment', 'delivery_status', 'evidence'],
            },
          },
          key_growth_triggers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 concise growth catalyst bullets grounded in supplied financials and filings',
          },
          key_risks: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-3 concise execution, valuation, or governance risks',
          },
        },
        required: [
          'active_theme_label',
          'active_story_summary',
          'credibility_verdict',
          'credibility_rationale',
          'promise_vs_delivery',
          'key_growth_triggers',
          'key_risks',
        ],
      },
    },
  });

  const rawText = (response?.text || '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty audit response.');
  }
  const parsed = JSON.parse(rawText);
  const normalizeStatus = (s: string): 'Delivered' | 'On Track' | 'Mixed' | 'Watch' => {
    const low = String(s || '').toLowerCase();
    if (low.includes('deliver')) return 'Delivered';
    if (low.includes('track')) return 'On Track';
    if (low.includes('mix')) return 'Mixed';
    return 'Watch';
  };

  const result: AiConcallAuditResult = {
    symbol: cleanSym,
    active_theme_label: String(parsed.active_theme_label || dossier.activeTheme.label),
    active_story_summary: String(parsed.active_story_summary || dossier.activeTheme.summary),
    credibility_verdict: String(parsed.credibility_verdict || dossier.trust.tier),
    credibility_rationale: String(parsed.credibility_rationale || ''),
    promise_vs_delivery: Array.isArray(parsed.promise_vs_delivery)
      ? parsed.promise_vs_delivery.slice(0, 4).map((p: any) => ({
          area: String(p?.area || 'Execution'),
          commitment: String(p?.commitment || ''),
          delivery_status: normalizeStatus(p?.delivery_status),
          evidence: String(p?.evidence || ''),
        }))
      : [],
    key_growth_triggers: Array.isArray(parsed.key_growth_triggers)
      ? parsed.key_growth_triggers.slice(0, 4).map((x: any) => String(x))
      : [],
    key_risks: Array.isArray(parsed.key_risks)
      ? parsed.key_risks.slice(0, 3).map((x: any) => String(x))
      : [],
    generated_at: new Date().toISOString(),
  };

  aiAuditCache.set(cleanSym, { ts: Date.now(), data: result });
  return result;
}
