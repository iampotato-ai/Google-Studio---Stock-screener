/**
 * Stock Price-Action Storyline Service (`STORY`)
 *
 * Builds a deterministic 24-month NSE monthly closing price spine from PostgreSQL `DailyBar`,
 * fuses 8Q financials (Chart Pro Dossier) + full multi-quarter `ResearchPack` + 24M `CorporateEvent`
 * milestones + cached v2 CTLS/GUID reports, synthesizes 3 thesis pillars & 6-8 chronological
 * milestones via `aiStructuredClient` (`nvidia/nemotron-3.5-super-vl-120b-a12b`), enforces
 * unique `monthKey` pins, overwrites every price/date/call-day % return directly from `DailyBar`,
 * and persists results in PostgreSQL `PersistentJsonCache` (`stock_storyline_cache`, 7-day TTL).
 */

import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../db/prisma.js';
import type { ChartFundamentalDossier, DossierQuarterRow } from './chartProDossierService.js';
import { buildMultiQuarterResearchPack, assembleResearchCorpus } from './researchPackService.js';
import {
  getCachedGrowthCatalysts,
  getCachedGuidanceTracker,
  repairCurrencyString,
} from './researchReportsService.js';
import {
  callStructuredJson,
  sanitizeStructuredString,
  sanitizeStructuredValue,
} from './aiStructuredClient.js';
import { stripScreenerChrome } from './phraseSpikeService.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';
import { getSymbolCorporateActionEvents } from './corporateActionsService.js';
import { adjustCandlesForSplits } from '../utils/splitAdjuster.js';

export const STORYLINE_SCHEMA_VERSION = 1;
const STORYLINE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_FILE = path.join(process.cwd(), 'data', 'stock_storyline_cache.json');

export interface DailyBarLite {
  tradeDate: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MonthlyPricePoint {
  monthKey: string;      // YYYY-MM
  label: string;         // e.g. "Jan 2025"
  shortLabel: string;    // e.g. "Jan" or "Jan 2025"
  tradeDate: string;     // exact NSE last session in month
  close: number;
  monthHigh: number;
  monthLow: number;
  isLiveAppend?: boolean;
}

export interface PriceSwingAnchor {
  monthKey: string;
  label: string;
  close: number;
  kind: 'high' | 'low';
}

export type WeinsteinStoryStage =
  | 'Stage 1 Base'
  | 'Stage 2 Uptrend'
  | 'Stage 3 Topping'
  | 'Stage 4 Downtrend';

export interface StorylinePriceSpine {
  symbol: string;
  asOfDate: string;
  windowLabel: string;
  monthlyPoints: MonthlyPricePoint[];
  windowStartClose: number;
  latestClose: number;
  totalReturnPct: number;
  oneYearReturnPct: number | null;
  trough: { monthKey: string; tradeDate: string; label: string; close: number };
  high52w: { monthKey: string; tradeDate: string; label: string; price: number };
  swingLabels: PriceSwingAnchor[];
  stageLabel: WeinsteinStoryStage;
  inflectionMonth: string | null;
}

export interface StorylinePillar {
  title: string;
  body: string;
}

export interface StorylineMilestone {
  index: number;          // 1..8
  pinCode: string;        // "01".."08"
  monthKey: string;       // unique YYYY-MM
  displayMonth: string;   // code-overwritten from DailyBar
  closePrice: number;     // code-overwritten from DailyBar
  quarterOrEventLabel: string;
  phaseTitle: string;
  bullets: string[];
  isInflection: boolean;
  sourceRef: string;
  eventDate: string | null;
  callDayRetPct: number | null; // code-overwritten from DailyBar
}

export interface StockStorylineReport {
  schema_version: number;
  symbol: string;
  companyName: string;
  headline: string;
  subtitle: string;
  pillars: StorylinePillar[];
  milestones: StorylineMilestone[];
  spine: StorylinePriceSpine;
  generatedAt: string;
  provider: string;
  modelUsed: string;
  sourceSummary: string;
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonthLabel(monthKey: string, includeYear = true): string {
  const [y, m] = String(monthKey || '').split('-');
  const mi = Number(m) - 1;
  const abbr = MONTH_ABBR[mi] || monthKey;
  return includeYear && y ? `${abbr} ${y}` : abbr;
}

export function clampStr(raw: unknown, maxLen: number): string {
  const s = sanitizeStructuredString(repairCurrencyString(String(raw ?? '')))
    .replace(/\bRs\.?\s+(?=\d)/gi, '₹')
    .replace(/\bINR\s+(?=\d)/gi, '₹')
    .replace(/\+\/-\s*/g, '±')
    .replace(/[→➔➜]/g, 'to')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, Math.max(1, maxLen - 1));
  const sp = cut.lastIndexOf(' ');
  return `${(sp > maxLen * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}

/**
 * Clean sentence/clause-boundary clamping for subtitles so they never end mid-phrase
 * (e.g., "...₹1,760 Cr and...").
 */
export function clampSentence(raw: unknown, maxLen = 150): string {
  const s = sanitizeStructuredString(repairCurrencyString(String(raw ?? '')))
    .replace(/\bRs\.?\s+(?=\d)/gi, '₹')
    .replace(/\bINR\s+(?=\d)/gi, '₹')
    .replace(/\+\/-\s*/g, '±')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.{2,}$|…+$/g, '')
    .trim();
  if (s.length <= maxLen) return s;
  const head = s.slice(0, maxLen);
  // Prefer complete sentence boundary first, then clause breaks
  const lastPeriod = head.lastIndexOf('. ');
  if (lastPeriod >= Math.floor(maxLen * 0.45)) {
    return head.slice(0, lastPeriod + 1).trim();
  }
  for (const sep of ['; ', ' — ', ' – ', ', ', ' while ', ' amid ', ' as ']) {
    const idx = head.lastIndexOf(sep);
    if (idx >= Math.floor(maxLen * 0.45)) {
      return head.slice(0, idx).replace(/[,;:\s—–]+$/, '').trim();
    }
  }
  const sp = head.lastIndexOf(' ');
  const trimmed = (sp > maxLen * 0.45 ? head.slice(0, sp) : head).trim();
  // Drop dangling conjunctions, prepositions, or incomplete verbs
  return trimmed
    .replace(/\s+(?:and|or|with|to|from|in|of|at|as|by|for|on|amid|while|after|before|into|vs\.?|neared|reached|drove|lifted|remained|pushed|supported|helped|saw|posted|delivered|expanded|grew|rose|fell|hit|the|a|an)$/i, '')
    .replace(/[,;:\s—–]+$/, '')
    .trim();
}

/**
 * Ensures `isInflection: true` sits on a genuine positive-growth breakout milestone
 * rather than a negative-PAT trough/consolidation quarter.
 */
export function ensureBreakoutInflection<
  T extends {
    monthKey: string;
    phaseTitle: string;
    bullets: string[];
    isInflection: boolean;
    sourceRef?: string;
  }
>(milestones: T[], preferredInflectionMonth?: string | null): void {
  if (!milestones.length) return;
  const isTroughOrNegPat = (m: T): boolean => {
    const txt = `${m.phaseTitle} ${(m.bullets || []).join(' ')}`;
    return (
      /\b(trough|soft\s+patch|consolidation|bottom|pullback|drawdown)\b/i.test(m.phaseTitle) ||
      /\bPAT\b[^;\n.]{0,28}\(\s*-\d+(?:\.\d+)?%/i.test(txt) ||
      /\bPAT\s+down\b/i.test(txt)
    );
  };
  const current = milestones.find(m => m.isInflection);
  if (current && !isTroughOrNegPat(current)) return;

  for (const m of milestones) m.isInflection = false;
  let bestIdx = milestones.length - 1;
  let bestScore = -Infinity;
  milestones.forEach((m, idx) => {
    const txt = `${m.phaseTitle} ${(m.bullets || []).join(' ')}`;
    let score = 0;
    if (!isTroughOrNegPat(m)) score += 100;
    if (/\b(breakout|inflection|acceleration|surge|beat|turnaround|expansion|ramp)\b/i.test(m.phaseTitle)) score += 30;
    if (/\bPAT\b[^;\n.]{0,28}\(\s*\+\d+/i.test(txt)) score += 25;
    if (/\bRev(?:enue)?\b[^;\n.]{0,28}\(\s*\+\d+/i.test(txt)) score += 20;
    if (preferredInflectionMonth && m.monthKey >= preferredInflectionMonth) score += 15;
    if (/\b(transcript|concall|tx)\b/i.test(String(m.sourceRef || ''))) score += 10;
    score += idx * 2;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  });
  milestones[bestIdx].isInflection = true;
}

/**
 * Detects probable 10x `INR Million -> ₹ Cr` unit errors (e.g., quarterly segment revenue
 * exceeding consolidated quarterly revenue) and ambiguous `₹10K Revenue` shorthand labels.
 */
export function detectUnitScaleAnomalies(
  parsed: {
    headline?: string;
    subtitle?: string;
    pillars?: Array<{ title?: string; body?: string }>;
    milestones?: Array<{
      quarterOrEventLabel?: string;
      phaseTitle?: string;
      bullets?: string[];
    }>;
  },
  quarters: Array<{ rawPeriod?: string; period?: string; salesCr?: number | null }>
): string[] {
  const anomalies: string[] = [];
  const salesByQ = new Map<string, number>();
  let latestSalesCr = 0;
  let maxSalesCr = 0;
  for (const q of quarters || []) {
    const s = Number(q?.salesCr);
    if (!Number.isFinite(s) || s <= 0) continue;
    if (!latestSalesCr) latestSalesCr = s;
    if (s > maxSalesCr) maxSalesCr = s;
    const fq = parseIndianFiscalQuarter(String(q.rawPeriod || q.period || ''));
    if (fq && !salesByQ.has(fq.label)) salesByQ.set(fq.label, s);
  }

  const segRe =
    /\b(segment|vertical|ads|non-auto|auto|export|domestic|business|division|aerospace|defen[cs]e|semicon(?:ductor)?|ev|battery|chemical|fluoropolymer|fluorochemical|generics?|cdmo|api)\s+(?:revenue|sales|rev)\b[^₹\n]{0,24}₹\s*([\d,]+(?:\.\d+)?)\s*Cr/gi;
  const revKRe =
    /(?:₹\s*\d+(?:\.\d+)?\s*K\s*(?:Cr\s*)?(?:revenue|sales|rev|milestone|backlog|order\s*book|capex|pat|ebitda)\b|\b(?:revenue|sales|rev|backlog|capex|pat|ebitda)\b[^₹\n]{0,16}₹\s*\d+(?:\.\d+)?\s*K\b)/gi;
  const rupeeBnRe = /₹\s*([\d,]+(?:\.\d+)?)\s*(?:Bn|Billion)\b/gi;
  const backlogCrRe = /\b(?:order\s*book|backlog)\b[^₹\n]{0,28}₹\s*([\d,]+(?:\.\d+)?)\s*Cr/gi;
  const annualOrBacklogCtx = /\b(fy\s*['’]?\s*\d{2,4}|annual|full[- ]year|ytd|h[12]\s*fy|ttm|order\s*book|backlog|pipeline|capex|run[- ]?rate|cumulative|total\s+order)\b/i;

  const backlogValues: Array<{ label: string; raw: string; val: number }> = [];

  const scanText = (label: string, text: string, refConsolCr: number) => {
    if (!text) return;
    // Split on sentence boundaries (period+space, semicolon, newline) without breaking decimals like ₹164.3 / ₹586.97
    for (const clause of text.split(/(?:\.\s+|\.$|[;\n]+)/)) {
      // Strip single-quarter tokens (e.g. "Q2 FY27") before checking annual/FY context so quarterly segment errors aren't masked
      const hasAnnualCtx = annualOrBacklogCtx.test(clause.replace(/\bQ[1-4]\s*FY\s*['’]?\s*\d{2,4}\b/gi, ''));
      if (refConsolCr > 0 && !hasAnnualCtx) {
        segRe.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = segRe.exec(clause)) !== null) {
          const val = Number(m[2].replace(/,/g, ''));
          if (Number.isFinite(val) && val > refConsolCr * 1.02 && val / 10 <= refConsolCr * 1.02) {
            anomalies.push(
              `${label}: "${m[0].trim()}" exceeds quarterly consolidated revenue ₹${Math.round(refConsolCr).toLocaleString('en-IN')} Cr — likely INR Million (should be ₹${(val / 10).toFixed(1)} Cr)`
            );
          }
        }
      }
      revKRe.lastIndex = 0;
      let mk: RegExpExecArray | null;
      while ((mk = revKRe.exec(clause)) !== null) {
        anomalies.push(
          `${label}: ambiguous shorthand "${mk[0].trim()}" — express exact value in ₹ Cr (e.g. ₹1,000 Cr instead of ₹10K)`
        );
      }
      rupeeBnRe.lastIndex = 0;
      let mb: RegExpExecArray | null;
      while ((mb = rupeeBnRe.exec(clause)) !== null) {
        anomalies.push(
          `${label}: mixed unit "${mb[0].trim()}" — convert INR Billion to ₹ Cr (1 Bn = 100 Cr; never mix ₹ Bn and ₹ Cr)`
        );
      }
      backlogCrRe.lastIndex = 0;
      let mbl: RegExpExecArray | null;
      while ((mbl = backlogCrRe.exec(clause)) !== null) {
        const val = Number(mbl[1].replace(/,/g, ''));
        if (Number.isFinite(val) && val > 0) backlogValues.push({ label, raw: mbl[0].trim(), val });
      }
    }
  };

  scanText('headline', String(parsed?.headline || ''), maxSalesCr);
  scanText('subtitle', String(parsed?.subtitle || ''), maxSalesCr);
  for (const [i, p] of (parsed?.pillars || []).entries()) {
    scanText(`pillar ${i + 1}`, `${p?.title || ''}. ${p?.body || ''}`, maxSalesCr);
  }
  for (const [i, ms] of (parsed?.milestones || []).entries()) {
    const fq = parseIndianFiscalQuarter(String(ms?.quarterOrEventLabel || ''));
    const refCr = (fq && salesByQ.get(fq.label)) || latestSalesCr || maxSalesCr;
    const msLbl = `milestone ${i + 1} (${ms?.quarterOrEventLabel || ''})`;
    scanText(msLbl, `${ms?.quarterOrEventLabel || ''}. ${ms?.phaseTitle || ''}`, refCr);
    for (const b of ms?.bullets || []) {
      scanText(msLbl, String(b || ''), refCr);
    }
  }
  // Cross-card 10x backlog inconsistency guard (catches dividing INR Million by 100 instead of 10!)
  if (backlogValues.length >= 2) {
    const maxBl = Math.max(...backlogValues.map(b => b.val));
    for (const b of backlogValues) {
      if (maxBl / b.val >= 6.5 && maxBl / b.val <= 15) {
        anomalies.push(
          `${b.label}: "${b.raw}" appears ~10x smaller than backlog ₹${maxBl.toLocaleString('en-IN')} Cr — remember 10 INR Mn = 1 Cr (divide by 10, NOT 100!)`
        );
      }
    }
  }
  return anomalies;
}

/**
 * Strips generic "Exit" shorthand jargon and redundant trailing "Results" from quarter labels.
 */
export function stripExitJargon(raw: string): string {
  return String(raw || '')
    .replace(/\s*[&+/]\s*exit\b/gi, '')
    .replace(/\bexit\s+fy\s*(\d{2})\b/gi, 'FY$1 Close')
    .replace(/\bfy\s*(\d{2})\s+exit\b/gi, 'FY$1 Close')
    .replace(/\bexit\b/gi, '')
    .replace(/\b(Q[1-4]\s*FY\s*['’]?\s*\d{2,4})\s+results?\b/gi, '$1')
    .replace(/\s+results?\s*$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[—–:\-\s]+|[—–:\-\s]+$/g, '')
    .trim();
}

/**
 * Maps an Indian financial period label (e.g. "Mar 2026", "Sep-26", "Q4 FY26") to its
 * canonical fiscal quarter ("Q4 FY26") and numeric sort index (year * 4 + quarter).
 */
export function parseIndianFiscalQuarter(rawPeriod: string): { label: string; sortKey: number; periodEndMonthKey: string } | null {
  const s = String(rawPeriod || '').trim();
  const qm = s.match(/\bQ([1-4])\s*FY\s*['’]?\s*(\d{2,4})\b/i);
  if (qm) {
    const q = Number(qm[1]);
    const fy = Number(qm[2]) < 100 ? 2000 + Number(qm[2]) : Number(qm[2]);
    const endMap: Record<number, { yrOff: number; mo: string }> = {
      1: { yrOff: -1, mo: '06' },
      2: { yrOff: -1, mo: '09' },
      3: { yrOff: -1, mo: '12' },
      4: { yrOff: 0, mo: '03' },
    };
    const em = endMap[q];
    return {
      label: `Q${q} FY${String(fy).slice(-2)}`,
      sortKey: fy * 4 + q,
      periodEndMonthKey: `${fy + em.yrOff}-${em.mo}`,
    };
  }
  const mm = s.match(/\b(Mar|Jun|Sep|Dec)[a-z]*[\s'-]+(\d{2,4})\b/i);
  if (mm) {
    const moAbbr = mm[1].slice(0, 3).toLowerCase();
    const yr = Number(mm[2]) < 100 ? 2000 + Number(mm[2]) : Number(mm[2]);
    // Indian FY runs Apr-Mar: Jun Y -> Q1 FY(Y+1), Sep Y -> Q2 FY(Y+1), Dec Y -> Q3 FY(Y+1), Mar Y -> Q4 FY(Y)
    const spec: Record<string, { q: number; fy: number; mo: string }> = {
      jun: { q: 1, fy: yr + 1, mo: '06' },
      sep: { q: 2, fy: yr + 1, mo: '09' },
      dec: { q: 3, fy: yr + 1, mo: '12' },
      mar: { q: 4, fy: yr, mo: '03' },
    };
    const sp = spec[moAbbr];
    if (sp) {
      return {
        label: `Q${sp.q} FY${String(sp.fy).slice(-2)}`,
        sortKey: sp.fy * 4 + sp.q,
        periodEndMonthKey: `${yr}-${sp.mo}`,
      };
    }
  }
  return null;
}

function addMonths(monthKey: string, delta: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const total = Number(yStr) * 12 + (Number(mStr) - 1) + delta;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

/**
 * Infers the realistic announcement monthKey for an Indian quarterly result:
 * prefers matching transcript/earnings filing date, else standard SEBI +2 month lag
 * (Mar→May, Jun→Aug, Sep→Nov, Dec→Feb).
 */
export function inferAnnouncementMonthKey(
  rawPeriod: string,
  events: Array<{ date: string; headline: string }> = [],
  transcripts: Array<{ quarter?: string; date?: string }> = []
): { quarterLabel: string; periodEndMonthKey: string; announcedMonthKey: string; announcedDate: string | null } | null {
  const fq = parseIndianFiscalQuarter(rawPeriod);
  if (!fq) return null;

  // 1. Exact transcript match
  for (const tx of transcripts) {
    if (!tx?.date) continue;
    const txFq = tx.quarter ? parseIndianFiscalQuarter(tx.quarter) : null;
    if (txFq && txFq.label === fq.label && /^\d{4}-\d{2}-\d{2}/.test(tx.date)) {
      return {
        quarterLabel: fq.label,
        periodEndMonthKey: fq.periodEndMonthKey,
        announcedMonthKey: tx.date.slice(0, 7),
        announcedDate: tx.date.slice(0, 10),
      };
    }
  }

  // 2. CorporateEvent match within +0..+3 months of quarter end mentioning results/earnings/concall
  const minMk = addMonths(fq.periodEndMonthKey, 1);
  const maxMk = addMonths(fq.periodEndMonthKey, 3);
  for (const ev of events) {
    if (!ev?.date || ev.date.length < 7) continue;
    const emk = ev.date.slice(0, 7);
    if (emk >= minMk && emk <= maxMk && /\b(result|earning|transcript|concall|financial|q[1-4])\b/i.test(ev.headline)) {
      return {
        quarterLabel: fq.label,
        periodEndMonthKey: fq.periodEndMonthKey,
        announcedMonthKey: emk,
        announcedDate: ev.date.slice(0, 10),
      };
    }
  }

  // 3. Default SEBI filing lag (+2 months: Mar→May, Jun→Aug, Sep→Nov, Dec→Feb)
  return {
    quarterLabel: fq.label,
    periodEndMonthKey: fq.periodEndMonthKey,
    announcedMonthKey: addMonths(fq.periodEndMonthKey, 2),
    announcedDate: null,
  };
}

/**
 * Only returns true for real earnings/transcript/analyst-meet dates — excludes
 * month-end price anchors and routine credit-rating updates so 1D tags never mislead.
 */
export function isRealCallOrEarningsSource(sourceRef: string, label = '', phaseTitle = ''): boolean {
  const combined = `${sourceRef} ${label} ${phaseTitle}`;
  if (/\b(dailybar|monthly nse closes|price chart|rating|icra|care|crisil|fitch|moody|month-end|trough|52-week high|record high)\b/i.test(combined)) {
    return false;
  }
  return /\b(transcript|concall|earnings\s+call|analyst\s+meet|investor\s+meet|results\s+call|q[1-4]\s*fy\s*\d{2}\s*(?:tx|call|transcript|result))\b/i.test(combined);
}

/**
 * Deterministically strips future/unreported fiscal quarter tags and deduplicates
 * any repeated `Q# FY##` quarter labels across milestones (keeping the richest card).
 */
export function enforceUniqueQuarterLabels<
  T extends {
    monthKey: string;
    quarterOrEventLabel: string;
    phaseTitle: string;
    bullets: string[];
    isInflection?: boolean;
    eventDate?: string | null;
    sourceRef?: string;
  }
>(milestones: T[], latestReportedQuarter: string | null): T[] {
  const latestFq = latestReportedQuarter ? parseIndianFiscalQuarter(latestReportedQuarter) : null;

  const cleaned = milestones.map(m => {
    let lbl = stripExitJargon(m.quarterOrEventLabel) || 'Milestone';
    const title = stripExitJargon(m.phaseTitle) || 'Key Update';
    const fq = parseIndianFiscalQuarter(lbl);
    // Forbid stamping an unreported future quarter (e.g. Q3 FY27 when latest reported is Q2 FY27)
    if (fq && latestFq && fq.sortKey > latestFq.sortKey) {
      const strippedTitle = title.replace(/\bQ[1-4]\s*FY\s*['’]?\s*\d{2,4}\b/gi, '').replace(/^[—–:\-\s]+|[—–:\-\s]+$/g, '').trim();
      lbl = strippedTitle ? clampStr(strippedTitle, 16) : 'Company Update';
    }
    return {
      ...m,
      quarterOrEventLabel: lbl,
      phaseTitle: title.replace(/\bQ[1-4]\s*FY\s*['’]?\s*\d{2,4}\b/gi, (tok) => {
        const tfq = parseIndianFiscalQuarter(tok);
        return tfq && latestFq && tfq.sortKey > latestFq.sortKey ? '' : tok;
      }).replace(/\s{2,}/g, ' ').replace(/^[—–:\-\s]+|[—–:\-\s]+$/g, '').trim() || 'Key Update',
    };
  });

  // Group duplicate Q# FY## labels: keep highest-conviction row, relabel/drop duplicate
  const bestByQ = new Map<string, number>();
  const scoreRow = (m: T) =>
    (m.isInflection ? 100 : 0) +
    (/\b(transcript|concall|tx)\b/i.test(String(m.sourceRef || '')) ? 40 : 0) +
    (m.eventDate ? 20 : 0) +
    (m.bullets?.length || 0) * 3;

  cleaned.forEach((m, idx) => {
    const fq = parseIndianFiscalQuarter(m.quarterOrEventLabel);
    if (!fq) return;
    const prevIdx = bestByQ.get(fq.label);
    if (prevIdx === undefined || scoreRow(m) > scoreRow(cleaned[prevIdx])) {
      bestByQ.set(fq.label, idx);
    }
  });

  const out: T[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const m = cleaned[i];
    const fq = parseIndianFiscalQuarter(m.quarterOrEventLabel);
    if (!fq || bestByQ.get(fq.label) === i) {
      out.push(m);
    } else if (cleaned.length <= 6) {
      // If dropping would go below 6 cards, keep it with its distinct non-quarter event title
      const alt = m.phaseTitle.replace(/\bQ[1-4]\s*FY\s*['’]?\s*\d{2,4}\b/gi, '').trim();
      out.push({
        ...m,
        quarterOrEventLabel: clampStr(alt || formatMonthLabel(m.monthKey, false), 16),
      });
    }
    // Otherwise drop the duplicate quarter card cleanly
  }

  return out;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function smaTrailing(bars: DailyBarLite[], endIdx: number, period: number): number | null {
  if (endIdx + 1 < period || endIdx < 0) return null;
  let sum = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) sum += bars[i].close;
  return sum / period;
}

/**
 * Pure deterministic Weinstein Stage 1-4 classifier from daily close vs 150/200 DMA and 200 DMA slope.
 */
export function classifyStoryStage(bars: DailyBarLite[]): WeinsteinStoryStage {
  const n = bars.length;
  if (n < 60) return 'Stage 1 Base';
  const last = bars[n - 1].close;
  const dma200 = smaTrailing(bars, n - 1, Math.min(200, n));
  const dma150 = smaTrailing(bars, n - 1, Math.min(150, n));
  const refSlopeIdx = Math.max(0, n - 1 - 40);
  const dma200Prev = smaTrailing(bars, refSlopeIdx, Math.min(200, refSlopeIdx + 1));
  const slopePct = dma200 && dma200Prev && dma200Prev > 0 ? ((dma200 - dma200Prev) / dma200Prev) * 100 : 0;
  const ref = dma200 ?? dma150 ?? last;
  const distPct = ref > 0 ? ((last - ref) / ref) * 100 : 0;

  if (last > ref && distPct >= 4 && slopePct >= -0.5) return 'Stage 2 Uptrend';
  if (last < ref && distPct <= -4 && slopePct <= 0.5) return 'Stage 4 Downtrend';
  if (slopePct > 1.0 && Math.abs(distPct) < 5) return 'Stage 3 Topping';
  return 'Stage 1 Base';
}

/**
 * Pure deterministic monthly resampler + trough/52W High/swing/inflection spine builder.
 */
export function buildPriceSpineFromDailyBars(
  symbol: string,
  rawBars: DailyBarLite[],
  liveClose?: number | null,
  liveDate?: string | null
): StorylinePriceSpine {
  const sorted = [...rawBars]
    .filter(b => b && b.tradeDate && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));

  if (!sorted.length) {
    throw new Error(`No NSE DailyBar history found for ${symbol}`);
  }

  // Group into calendar months (last NSE trading day of each month)
  const byMonth = new Map<string, MonthlyPricePoint>();
  for (const b of sorted) {
    const mk = b.tradeDate.slice(0, 7);
    const prev = byMonth.get(mk);
    const high = Number.isFinite(b.high) && b.high > 0 ? b.high : b.close;
    const low = Number.isFinite(b.low) && b.low > 0 ? b.low : b.close;
    if (!prev) {
      byMonth.set(mk, {
        monthKey: mk,
        label: formatMonthLabel(mk, true),
        shortLabel: formatMonthLabel(mk, false),
        tradeDate: b.tradeDate,
        close: round2(b.close),
        monthHigh: round2(high),
        monthLow: round2(low),
      });
    } else {
      prev.tradeDate = b.tradeDate;
      prev.close = round2(b.close);
      if (high > prev.monthHigh) prev.monthHigh = round2(high);
      if (low < prev.monthLow) prev.monthLow = round2(low);
    }
  }

  // Append/update latest live close if newer than last stored bar
  const latestStored = sorted[sorted.length - 1];
  if (liveClose && Number.isFinite(liveClose) && liveClose > 0) {
    const useDate = liveDate && liveDate >= latestStored.tradeDate ? liveDate : latestStored.tradeDate;
    const mk = useDate.slice(0, 7);
    const existing = byMonth.get(mk);
    if (!existing) {
      byMonth.set(mk, {
        monthKey: mk,
        label: formatMonthLabel(mk, true),
        shortLabel: formatMonthLabel(mk, false),
        tradeDate: useDate,
        close: round2(liveClose),
        monthHigh: round2(liveClose),
        monthLow: round2(liveClose),
        isLiveAppend: true,
      });
    } else if (useDate > existing.tradeDate) {
      existing.tradeDate = useDate;
      existing.close = round2(liveClose);
      existing.monthHigh = Math.max(existing.monthHigh, round2(liveClose));
      existing.monthLow = Math.min(existing.monthLow, round2(liveClose));
      existing.isLiveAppend = true;
    }
  }

  let monthlyPoints = Array.from(byMonth.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  if (monthlyPoints.length > 24) {
    monthlyPoints = monthlyPoints.slice(-24);
  }

  // Window start / latest / returns
  const firstPt = monthlyPoints[0];
  const lastPt = monthlyPoints[monthlyPoints.length - 1];
  const totalReturnPct = firstPt.close > 0 ? round1(((lastPt.close - firstPt.close) / firstPt.close) * 100) : 0;

  let oneYearReturnPct: number | null = null;
  if (sorted.length >= 252) {
    const base1y = sorted[sorted.length - 252].close;
    if (base1y > 0) oneYearReturnPct = round1(((lastPt.close - base1y) / base1y) * 100);
  } else if (monthlyPoints.length >= 13) {
    const base12m = monthlyPoints[monthlyPoints.length - 13].close;
    if (base12m > 0) oneYearReturnPct = round1(((lastPt.close - base12m) / base12m) * 100);
  }

  // Trough (lowest monthly close inside the 24M window)
  let troughPt = monthlyPoints[0];
  for (const pt of monthlyPoints) {
    if (pt.close < troughPt.close) troughPt = pt;
  }

  // Exact 52W High from daily `high` bars (last 252 NSE trading days)
  const slice52w = sorted.slice(-252);
  let h52 = slice52w[0];
  for (const b of slice52w) {
    if ((b.high || b.close) > (h52.high || h52.close)) h52 = b;
  }
  const h52Price = round2(Math.max(h52.high || h52.close, lastPt.close));
  const h52Mk = h52.tradeDate.slice(0, 7);

  // Local swing highs/lows along monthly closes (up to 7 non-cluttered anchors)
  const rawSwings: Array<PriceSwingAnchor & { strength: number }> = [];
  for (let i = 1; i < monthlyPoints.length - 1; i++) {
    const prev = monthlyPoints[i - 1].close;
    const cur = monthlyPoints[i].close;
    const next = monthlyPoints[i + 1].close;
    const isHigh = cur >= prev && cur >= next && (cur > prev || cur > next);
    const isLow = cur <= prev && cur <= next && (cur < prev || cur < next);
    if (!isHigh && !isLow) continue;
    const strength = Math.abs(cur - (prev + next) / 2) / Math.max(1, cur);
    rawSwings.push({
      monthKey: monthlyPoints[i].monthKey,
      label: monthlyPoints[i].label,
      close: cur,
      kind: isHigh ? 'high' : 'low',
      strength,
    });
  }
  rawSwings.sort((a, b) => b.strength - a.strength);
  const pickedSwings: PriceSwingAnchor[] = [];
  for (const s of rawSwings) {
    if (s.monthKey === troughPt.monthKey) continue;
    const sIdx = monthlyPoints.findIndex(p => p.monthKey === s.monthKey);
    const tooClose = pickedSwings.some(p => {
      const pIdx = monthlyPoints.findIndex(x => x.monthKey === p.monthKey);
      return Math.abs(pIdx - sIdx) < 2;
    });
    if (!tooClose) pickedSwings.push({ monthKey: s.monthKey, label: s.label, close: s.close, kind: s.kind });
    if (pickedSwings.length >= 6) break;
  }
  pickedSwings.sort((a, b) => a.monthKey.localeCompare(b.monthKey));

  // Detect Stage 2 inflection month: first month clearing prior 6M monthly high with strong forward thrust
  let inflectionMonth: string | null = null;
  if (monthlyPoints.length >= 8) {
    let bestScore = -Infinity;
    for (let i = 6; i < monthlyPoints.length - 1; i++) {
      let priorMax = 0;
      for (let j = i - 6; j < i; j++) priorMax = Math.max(priorMax, monthlyPoints[j].close);
      const cur = monthlyPoints[i].close;
      const ahead = monthlyPoints[Math.min(monthlyPoints.length - 1, i + 3)].close;
      if (cur >= priorMax * 0.99 && ahead > cur * 1.05) {
        const score = (ahead - cur) / cur;
        if (score > bestScore) {
          bestScore = score;
          inflectionMonth = monthlyPoints[i].monthKey;
        }
      }
    }
    if (!inflectionMonth && totalReturnPct >= 15) {
      inflectionMonth = monthlyPoints[Math.floor(monthlyPoints.length * 0.65)].monthKey;
    }
  }

  return {
    symbol,
    asOfDate: lastPt.tradeDate,
    windowLabel: `${firstPt.label} – ${lastPt.label}`,
    monthlyPoints,
    windowStartClose: firstPt.close,
    latestClose: lastPt.close,
    totalReturnPct,
    oneYearReturnPct,
    trough: {
      monthKey: troughPt.monthKey,
      tradeDate: troughPt.tradeDate,
      label: troughPt.label,
      close: troughPt.close,
    },
    high52w: {
      monthKey: h52Mk,
      tradeDate: h52.tradeDate,
      label: formatMonthLabel(h52Mk, true),
      price: h52Price,
    },
    swingLabels: pickedSwings,
    stageLabel: classifyStoryStage(sorted),
    inflectionMonth,
  };
}

/**
 * Computes exact 1-day NSE % price reaction for an event/call date.
 * Rolls forward cleanly to the next trading session if the event falls on a weekend/holiday.
 */
export function computeEventDayReturnPct(
  bars: DailyBarLite[],
  eventDate: string | null | undefined
): { matchedDate: string; retPct: number } | null {
  if (!eventDate || !bars.length) return null;
  const iso = String(eventDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;

  let idx = -1;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].tradeDate >= iso) {
      idx = i;
      break;
    }
  }
  if (idx <= 0 || idx >= bars.length) return null;
  // Don't attach a stale/distant session more than 7 calendar days after eventDate
  const gapDays = (Date.parse(bars[idx].tradeDate) - Date.parse(iso)) / 86_400_000;
  if (!Number.isFinite(gapDays) || gapDays > 7) return null;
  const prevClose = bars[idx - 1].close;
  if (!(prevClose > 0)) return null;
  return {
    matchedDate: bars[idx].tradeDate,
    retPct: round1(((bars[idx].close - prevClose) / prevClose) * 100),
  };
}

/**
 * Ensures 6-8 milestones are sorted chronologically with STRICTLY UNIQUE `monthKey` values.
 * If duplicates occur, nudges the duplicate to the nearest free month within the spine (or drops it).
 */
export function enforceUniqueMilestoneMonths<T extends { monthKey: string; isInflection?: boolean }>(
  milestones: T[],
  validMonthKeys: string[]
): T[] {
  const validSet = new Set(validMonthKeys);
  const idxMap = new Map(validMonthKeys.map((k, i) => [k, i]));
  const used = new Set<string>();
  const out: T[] = [];

  const sorted = [...milestones].sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  for (const m of sorted) {
    let mk = validSet.has(m.monthKey) ? m.monthKey : validMonthKeys[validMonthKeys.length - 1];
    if (used.has(mk)) {
      const origin = idxMap.get(mk) ?? 0;
      let picked: string | null = null;
      for (let dist = 1; dist < validMonthKeys.length; dist++) {
        const right = validMonthKeys[origin + dist];
        const left = validMonthKeys[origin - dist];
        if (right && !used.has(right)) { picked = right; break; }
        if (left && !used.has(left)) { picked = left; break; }
      }
      if (!picked) continue;
      mk = picked;
    }
    used.add(mk);
    out.push({ ...m, monthKey: mk });
  }

  out.sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  return out.slice(0, 8);
}

/* ── Persistent Cache (Disk + Postgres `stock_storyline_cache`) ── */

const memCache = new Map<string, { ts: number; data: StockStorylineReport }>();
const inFlight = new Map<string, Promise<StockStorylineReport>>();
let diskLoaded = false;

function loadDiskCache(): void {
  if (diskLoaded) return;
  diskLoaded = true;
  try {
    if (!fs.existsSync(CACHE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries<any>(raw)) {
        if (v?.data && Number(v.data.schema_version) >= STORYLINE_SCHEMA_VERSION && Number(v.ts) > 0) {
          memCache.set(k.toUpperCase(), { ts: Number(v.ts), data: v.data });
        }
      }
    }
  } catch { /* ignore */ }
}

function saveCacheEntry(symbol: string, data: StockStorylineReport): void {
  loadDiskCache();
  memCache.set(symbol, { ts: Date.now(), data });
  const obj: Record<string, { ts: number; data: StockStorylineReport }> = {};
  for (const [k, v] of memCache.entries()) obj[k] = v;
  try {
    const dir = path.dirname(CACHE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(obj), 'utf8');
  } catch { /* non-fatal */ }
  schedulePgCachePersist('stock_storyline_cache', obj, 200);
}

export function getCachedStockStoryline(symbol: string): StockStorylineReport | null {
  loadDiskCache();
  const clean = symbol.trim().toUpperCase().replace(/\.NS$|\.BO$|^NSE:|^BSE:/gi, '');
  const hit = memCache.get(clean);
  if (!hit) return null;
  if (Number(hit.data?.schema_version) < STORYLINE_SCHEMA_VERSION) return null;
  if (Date.now() - hit.ts > STORYLINE_TTL_MS) return null;
  return hit.data;
}

const STORYLINE_JSON_SCHEMA = {
  name: 'stock_storyline_infographic',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['headline', 'subtitle', 'pillars', 'milestones'],
    properties: {
      headline: { type: 'string' },
      subtitle: { type: 'string' },
      pillars: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['title', 'body'],
          properties: {
            title: { type: 'string' },
            body: { type: 'string' },
          },
        },
      },
      milestones: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'monthKey',
            'eventDate',
            'quarterOrEventLabel',
            'phaseTitle',
            'bullets',
            'isInflection',
            'sourceRef',
          ],
          properties: {
            monthKey: { type: 'string' },
            eventDate: { anyOf: [{ type: 'string' }, { type: 'null' }] },
            quarterOrEventLabel: { type: 'string' },
            phaseTitle: { type: 'string' },
            bullets: { type: 'array', items: { type: 'string' } },
            isInflection: { type: 'boolean' },
            sourceRef: { type: 'string' },
          },
        },
      },
    },
  },
};

function formatQuarterTable(
  rows: DossierQuarterRow[],
  events: Array<{ date: string; headline: string }>,
  transcripts: Array<{ quarter?: string; date?: string }>,
  asOfMonthKey: string
): { text: string; latestReportedQuarter: string | null } {
  if (!rows.length) return { text: 'No quarterly table available.', latestReportedQuarter: null };
  let latestFq: { label: string; sortKey: number } | null = null;
  const lines: string[] = [];
  for (const r of rows.slice(0, 8)) {
    const ann = inferAnnouncementMonthKey(r.rawPeriod || r.period, events, transcripts);
    if (ann && ann.announcedMonthKey > asOfMonthKey) continue; // skip unreleased future quarter
    const fq = parseIndianFiscalQuarter(r.rawPeriod || r.period);
    if (fq && (!latestFq || fq.sortKey > latestFq.sortKey)) {
      latestFq = { label: fq.label, sortKey: fq.sortKey };
    }
    const sales = r.salesCr != null ? `₹${Math.round(r.salesCr)} Cr` : 'n/a';
    const sYoy = r.salesYoYPct != null ? ` (YoY ${r.salesYoYPct > 0 ? '+' : ''}${r.salesYoYPct.toFixed(1)}%)` : '';
    const opm = r.opmPct != null ? `${r.opmPct.toFixed(1)}%` : 'n/a';
    const pat = r.patCr != null ? `₹${Math.round(r.patCr)} Cr` : 'n/a';
    const pYoy = r.patYoYPct != null ? ` (YoY ${r.patYoYPct > 0 ? '+' : ''}${r.patYoYPct.toFixed(1)}%)` : '';
    const label = ann
      ? `${ann.quarterLabel} (period ended ${r.rawPeriod || r.period}; announced ${ann.announcedDate || `~${ann.announcedMonthKey}`} → use monthKey ${ann.announcedMonthKey})`
      : (r.rawPeriod || r.period);
    lines.push(`- ${label}: Rev ${sales}${sYoy} | OPM ${opm} | PAT ${pat}${pYoy}`);
  }
  return {
    text: lines.length ? lines.join('\n') : 'No quarterly table available.',
    latestReportedQuarter: latestFq?.label || null,
  };
}

function defaultHeadlineForReturn(totalPct: number, oneYearPct: number | null): string {
  const ref = oneYearPct ?? totalPct;
  const abs = Math.abs(Math.round(ref));
  if (ref >= 25) return `Why the Stock Rallied +${abs}%`;
  if (ref <= -20) return `Why the Stock Corrected -${abs}%`;
  return `2-Year Base & Inflection Setup`;
}

export async function runStockStorylineReport(
  symbol: string,
  dossier: ChartFundamentalDossier,
  options?: { force?: boolean; liveClose?: number | null; liveDate?: string | null }
): Promise<StockStorylineReport> {
  const cleanSym = symbol.trim().toUpperCase().replace(/\.NS$|\.BO$|^NSE:|^BSE:/gi, '');
  const force = Boolean(options?.force);

  if (!force) {
    const cached = getCachedStockStoryline(cleanSym);
    if (cached) return cached;
  }

  const existing = inFlight.get(cleanSym);
  if (existing && !force) return existing;

  const task = (async (): Promise<StockStorylineReport> => {
    // 1. Single bounded raw SQL query on DailyBar (~26 months for accurate 200 DMA + 24M curve)
    const cutIso = new Date(Date.now() - 820 * 86_400_000).toISOString().slice(0, 10);
    const rawRows = await prisma.$queryRawUnsafe<Array<{
      tradeDate: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }>>(
      `SELECT "tradeDate",
              COALESCE("open", "close")::float8 AS open,
              COALESCE("high", "close")::float8 AS high,
              COALESCE("low", "close")::float8 AS low,
              "close"::float8 AS close,
              COALESCE("volume", 0)::float8 AS volume
       FROM "DailyBar"
       WHERE "symbol" = $1 AND "exchange" = 'NSE' AND "tradeDate" >= $2
       ORDER BY "tradeDate" ASC`,
      cleanSym,
      cutIso
    );

    let bars: DailyBarLite[] = rawRows.map(r => ({
      tradeDate: String(r.tradeDate).slice(0, 10),
      open: Number(r.open) || Number(r.close) || 0,
      high: Number(r.high) || Number(r.close) || 0,
      low: Number(r.low) || Number(r.close) || 0,
      close: Number(r.close) || 0,
      volume: Number(r.volume) || 0,
    })).filter(b => b.close > 0);

    // Apply confirmed read-time split/bonus/demerger adjustments so 24M returns & 52W High stay continuous
    const actionEvents = await getSymbolCorporateActionEvents(cleanSym).catch(() => []);
    if (actionEvents.length > 0 && bars.length >= 2) {
      const adjRes = adjustCandlesForSplits(
        bars.map(b => ({ time: b.tradeDate, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })),
        actionEvents,
        { interval: '1d', allowInferred: false }
      );
      if (adjRes.adjustments.length > 0) {
        bars = adjRes.candles.map(c => ({
          tradeDate: String(c.time),
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
        }));
      }
    }

    const spine = buildPriceSpineFromDailyBars(cleanSym, bars, options?.liveClose, options?.liveDate);
    const validMonths = spine.monthlyPoints.map(p => p.monthKey);

    // 2. Evidence fusion: 24M CorporateEvent + 8Q Dossier + multi-quarter ResearchPack + v2 CTLS/GUID
    const corpCut = spine.monthlyPoints[0].monthKey + '-01';
    const rawEvents = await prisma.corporateEvent.findMany({
      where: { symbol: cleanSym, eventDate: { gte: corpCut } },
      select: { eventDate: true, eventType: true, headline: true, summary: true },
      orderBy: { eventDate: 'asc' },
      take: 40,
    }).catch(() => []);

    const highSignalEvents = rawEvents
      .map(e => ({
        date: String(e.eventDate).slice(0, 10),
        headline: stripScreenerChrome(`${e.headline || ''} ${e.summary || ''}`).slice(0, 180),
      }))
      .filter(e =>
        e.headline.length >= 10 &&
        !/\b(trading window|postal ballot|scrutinizer|dividend|esop|record date|newspaper|loss of share)\b/i.test(e.headline)
      )
      .slice(0, 22);

    const qRows = (dossier.quarters8?.length ? dossier.quarters8 : dossier.quarters) || [];
    const pack = await buildMultiQuarterResearchPack(cleanSym, dossier, false).catch(() => null);
    const txMetaForDates = (pack?.transcripts || []).map(t => ({ quarter: t.meta.quarter, date: t.meta.date }));
    const asOfMonthKey = spine.asOfDate.slice(0, 7);
    const { text: qText, latestReportedQuarter } = formatQuarterTable(qRows, highSignalEvents, txMetaForDates, asOfMonthKey);

    const cachedCtls = getCachedGrowthCatalysts(cleanSym);
    const cachedGuid = getCachedGuidanceTracker(cleanSym);
    const ctlsText = cachedCtls?.catalysts?.length
      ? cachedCtls.catalysts.slice(0, 6).map(c => `- ${c.title}: ${c.summary} (${c.quantified_impact || ''})`).join('\n')
      : 'None cached.';
    const guidText = cachedGuid?.items?.length
      ? cachedGuid.items.slice(0, 6).map(g => `- ${g.commitment_title} [${g.verdict}]: ${g.initial_commitment} -> ${g.latest_outcome}`).join('\n')
      : 'None cached.';

    const corpusBlock = pack
      ? assembleResearchCorpus(pack, 'guid', 140_000).corpusText
      : 'No transcripts available — rely strictly on 8Q financials and corporate events.';

    const priceLine = spine.monthlyPoints
      .map(p => `${p.monthKey} (${p.label}): INR ${p.close}`)
      .join(' | ');
    const eventsBlock = highSignalEvents.length
      ? highSignalEvents.map(e => `- ${e.date}: ${e.headline}`).join('\n')
      : 'No high-signal corporate filings found in window.';

    const latestQuarterHint = latestReportedQuarter || qRows[0]?.rawPeriod || qRows[0]?.period || 'latest reported quarter';
    const suggestedHeadline = defaultHeadlineForReturn(spine.totalReturnPct, spine.oneYearReturnPct);
    const systemPrompt = `You are a senior Indian NSE institutional equity analyst authoring a concise, quantitative 24-month Price-Action Storyline infographic for ${dossier.companyName} (${cleanSym}).
Rules:
1. STRICT CURRENCY & UNIT CONVERSION (INR Million / Billion → ₹ Cr):
   - Always output INR values in **₹ Cr** (never convert crores into USD/$ or write "$50 Cr"; only use USD if the transcript explicitly says USD/dollars).
   - Many Indian companies report concall/PPT numbers in **INR Millions** or **INR Billions**, while 8-QUARTER FINANCIALS uses **₹ Cr**:
     * Divide ALL **INR Million** figures by **10** (10 Million = 1 Cr, NEVER divide by 100! Examples: INR 1,643 Mn = **₹164.3 Cr**, INR 1,454 Mn = **₹145.4 Cr**, INR 10,000 Mn = **₹1,000 Cr**, INR 44,400 Mn = **₹4,440 Cr**, INR 58,697 Mn = **₹5,869.7 Cr**).
     * Multiply ALL **INR Billion** figures by **100** (1 Billion = 100 Cr! Example: INR 58.7 Bn = **₹5,870 Cr**). NEVER write "₹... Bn" — output ONLY **₹ Cr** everywhere!
     * Sanity check: a single quarterly segment/vertical revenue (ADS, Auto, Non-Auto, etc.) can NEVER exceed that quarter's consolidated revenue in 8-QUARTER FINANCIALS!
     * NEVER write ambiguous shorthand like "₹10K Revenue" — always write "₹1,000 Cr".
2. ANNOUNCEMENT-MONTH ALIGNMENT & STRICT POINT-IN-TIME ISOLATION (ZERO LOOKAHEAD):
   - ALWAYS place quarterly earnings cards on the ANNOUNCEMENT monthKey shown in 8-QUARTER FINANCIALS (e.g. Mar→May, Jun→Aug, Sep→Nov, Dec→Feb) — NEVER pin May 2026 results onto a March 2026 trough month!
   - Each milestone card may ONLY state facts, order backlogs, troughs, or events known **ON OR BEFORE that card's monthKey**. NEVER copy a later quarter's order backlog (e.g. an Aug 2026 backlog onto a Feb 2026 card) or mention a future month's price trough (e.g. an Apr 2025 trough inside a Feb 2025 card).
3. NO DUPLICATE OR FUTURE QUARTERS: The latest reported quarter is "${latestQuarterHint}". NEVER emit two milestones for the same fiscal quarter (e.g. never two "Q4 FY26" cards). NEVER stamp an unreported future quarter (e.g. "Q3 FY27") onto a non-earnings event — use concrete event labels like "Jolva Plant Visit" or "Cyclical Trough".
4. BAN "Exit" JARGON & FILLER: NEVER use the word "Exit" in titles/labels (no "FY26 Exit", "Plant Visit & Exit"). Prioritize substantive earnings beats, capex commissioning, plant launches, product/regulatory approvals, and margin inflections over routine credit-rating reaffirmations (at most 1 rating update).
5. EXACTLY 3 top thesis pillar cards (title <= 38 chars, body <= 215 chars each) packed with hard numbers (revenue mix %, margins, capex, capacity, balance sheet).
6. EXACTLY 6 to 8 chronological milestones spanning the 24-month window. EVERY milestone MUST have a UNIQUE monthKey (YYYY-MM) from the valid monthly list below (max 1 milestone per calendar month; spread them evenly across 2025 and 2026!).
7. Keep every card compact AND catalyst-rich: quarterOrEventLabel <= 14 chars (use "Q2 FY27", NEVER "Q2 FY27 Results" and never repeat the month name inside it), phaseTitle <= 24 chars, MUST include 2 to 3 bullets <= 92 chars each (NEVER 1 bullet!):
   - Bullet 1: Combine the quarter's hard financials onto ONE compact line (e.g., "Rev ₹1,760 Cr (+45% YoY); PAT ₹240 Cr (+42%); OPM 27%").
   - Bullet 2 & Bullet 3: MUST explain concrete operational/catalyst drivers from transcripts, PPTs, or filings (product mix, R-32/R-134A/LiPF6 ramp, capacity commissioning, capex/approvals, WC days, ROCE, or pricing headwinds). Keep each bullet concise (<= 2 wrapped lines) and NEVER waste a separate bullet on standalone "OPM 27%" or "PAT ₹X Cr".
8. Set isInflection=true on EXACTLY ONE milestone representing the primary positive earnings/price BREAKOUT acceleration (positive YoY rev/PAT + rising price, e.g. Q1/Q2 FY27), NEVER on an earlier negative-PAT trough quarter (like -48% PAT).
9. Do NOT invent stock prices or call-day % returns — code overwrites closePrice and callDayRetPct directly from NSE DailyBar. Provide exact eventDate (YYYY-MM-DD) ONLY for real earnings/transcript/analyst-meet dates (set null for price anchors and rating updates).
10. Tailor headline dynamically to actual price action (e.g. "${suggestedHeadline}", concise <= 48 chars). Subtitle MUST be ONE complete sentence of 90–140 chars with NO trailing fragments or ellipsis.`;

    const prompt = `COMPANY: ${dossier.companyName} (${cleanSym}) | Sector: ${dossier.sector} / ${dossier.industry} | Basis: ${dossier.entityBasis || 'Consolidated'}
PRICE WINDOW: ${spine.windowLabel} | Start: INR ${spine.windowStartClose} | Latest: INR ${spine.latestClose} (${spine.totalReturnPct > 0 ? '+' : ''}${spine.totalReturnPct}%) | 1Y: ${spine.oneYearReturnPct != null ? `${spine.oneYearReturnPct > 0 ? '+' : ''}${spine.oneYearReturnPct}%` : 'n/a'} | Stage: ${spine.stageLabel} | Trough: INR ${spine.trough.close} (${spine.trough.label}) | 52W High: INR ${spine.high52w.price}
VALID monthKey LIST (pick 6-8 UNIQUE keys): ${validMonths.join(', ')}

MONTHLY NSE CLOSES (for timeline context only — code will overwrite prices):
${priceLine}

8-QUARTER FINANCIALS:
${qText}

24-MONTH HIGH-SIGNAL CORPORATE EVENTS:
${eventsBlock}

VERIFIED v2 GROWTH CATALYSTS:
${ctlsText}

VERIFIED v2 GUIDANCE TRACKER:
${guidText}

MULTI-QUARTER TRANSCRIPTS / PPT / FILINGS EXCERPTS:
${corpusBlock.slice(0, 120_000)}`;

    type RawMilestone = {
      monthKey: string;
      eventDate: string | null;
      quarterOrEventLabel: string;
      phaseTitle: string;
      bullets: string[];
      isInflection: boolean;
      sourceRef: string;
    };
    type RawStorylineResp = {
      headline?: string;
      subtitle?: string;
      pillars?: StorylinePillar[];
      milestones?: RawMilestone[];
    };

    let res = await callStructuredJson<RawStorylineResp>({
      systemInstruction: systemPrompt,
      prompt,
      jsonSchema: STORYLINE_JSON_SCHEMA,
      maxTokens: 4096,
      temperature: 0.15,
      timeoutMs: 110_000,
      idleTimeoutMs: 45_000,
      label: `stock-storyline-${cleanSym}`,
    });

    // Retry once if any card is thin (<2 bullets) OR trips the 10x INR Million->Cr / ₹10K unit detector
    const firstMs = Array.isArray(res.parsed?.milestones) ? res.parsed!.milestones! : [];
    const hasThinCard = firstMs.some(m => !Array.isArray(m?.bullets) || m.bullets.filter(Boolean).length < 2);
    const firstUnitAnomalies = detectUnitScaleAnomalies(res.parsed || {}, qRows);
    if ((hasThinCard || firstUnitAnomalies.length > 0) && firstMs.length > 0) {
      const retryReasons: string[] = [];
      if (hasThinCard) {
        retryReasons.push(
          'Every milestone MUST contain 2 to 3 bullets (never 1 bullet). Bullet 1 = compact Rev/PAT/OPM summary; Bullet 2 & 3 = concrete operational catalysts from transcripts/PPT/filings. Omit "Results" from quarterOrEventLabel (use "Q2 FY27", not "Q2 FY27 Results").'
        );
      }
      if (firstUnitAnomalies.length > 0) {
        retryReasons.push(
          `CRITICAL UNIT ERROR DETECTED — convert INR Million by dividing by 10 (e.g. 1,643 Mn = ₹164.3 Cr, 10,000 Mn = ₹1,000 Cr), multiply INR Billion by 100, and replace ambiguous "₹10K" with exact "₹ Cr". Fix these items:\n- ${firstUnitAnomalies.slice(0, 8).join('\n- ')}`
        );
      }
      retryReasons.push(
        'STRICT POINT-IN-TIME ISOLATION: each milestone card may ONLY cite facts, backlogs, troughs, or events known ON OR BEFORE that card monthKey.'
      );
      const retryRes = await callStructuredJson<RawStorylineResp>({
        systemInstruction: systemPrompt,
        prompt: `${prompt}\n\nIMPORTANT CORRECTION RETRY:\n${retryReasons.join('\n')}`,
        jsonSchema: STORYLINE_JSON_SCHEMA,
        maxTokens: 4096,
        temperature: 0.12,
        timeoutMs: 110_000,
        idleTimeoutMs: 45_000,
        label: `stock-storyline-${cleanSym}-retry`,
      }).catch(() => null);
      if (retryRes?.parsed?.milestones?.length) {
        const retryUnitAnomalies = detectUnitScaleAnomalies(retryRes.parsed, qRows);
        const retryThin = retryRes.parsed.milestones.filter(m => !Array.isArray(m?.bullets) || m.bullets.filter(Boolean).length < 2).length;
        const firstThin = firstMs.filter(m => !Array.isArray(m?.bullets) || m.bullets.filter(Boolean).length < 2).length;
        if (retryUnitAnomalies.length < firstUnitAnomalies.length || (retryUnitAnomalies.length === firstUnitAnomalies.length && retryThin <= firstThin)) {
          res = retryRes;
        }
        if (retryUnitAnomalies.length > 0) {
          console.warn(`[Storyline] Unit check warning for ${cleanSym} (${retryUnitAnomalies.length}):`, retryUnitAnomalies.slice(0, 4).join(' | '));
        }
      } else if (firstUnitAnomalies.length > 0) {
        console.warn(`[Storyline] Unit check warning for ${cleanSym} (${firstUnitAnomalies.length}):`, firstUnitAnomalies.slice(0, 4).join(' | '));
      }
    }

    const sanitized = sanitizeStructuredValue((res.parsed || {}) as RawStorylineResp) as RawStorylineResp;
    const rawPillars = Array.isArray(sanitized.pillars) ? sanitized.pillars : [];
    const pillars: StorylinePillar[] = rawPillars.slice(0, 3).map(p => ({
      title: clampStr(p?.title || 'Key Thesis Driver', 38),
      body: clampStr(p?.body || '', 250),
    }));
    while (pillars.length < 3) {
      pillars.push({
        title: ['Operating Momentum', 'Balance Sheet & Capital', 'Sector & Execution'][pillars.length],
        body: clampStr(`${dossier.companyName} (${cleanSym}) posted ${spine.totalReturnPct >= 0 ? '+' : ''}${spine.totalReturnPct}% over ${spine.windowLabel} in ${spine.stageLabel}.`, 250),
      });
    }

    const ptByMonth = new Map(spine.monthlyPoints.map(p => [p.monthKey, p]));
    const normalizedMilestones: RawMilestone[] = (Array.isArray(sanitized.milestones) ? sanitized.milestones : []).map(m => ({
      monthKey: String(m?.monthKey || '').slice(0, 7),
      eventDate: m?.eventDate && /^\d{4}-\d{2}-\d{2}$/.test(String(m.eventDate).slice(0, 10))
        ? String(m.eventDate).slice(0, 10)
        : null,
      quarterOrEventLabel: clampStr(stripExitJargon(String(m?.quarterOrEventLabel || 'Milestone')) || 'Milestone', 14),
      phaseTitle: clampStr(stripExitJargon(String(m?.phaseTitle || 'Key Update')) || 'Key Update', 24),
      bullets: (Array.isArray(m?.bullets) ? m.bullets : [])
        .map(b => clampStr(b, 92))
        .filter(Boolean)
        .slice(0, 3),
      isInflection: Boolean(m?.isInflection),
      sourceRef: clampStr(m?.sourceRef || 'Exchange Filing / Financials', 42),
    }));
    const qDeduped = enforceUniqueQuarterLabels(normalizedMilestones, latestReportedQuarter);
    const deduped: RawMilestone[] = enforceUniqueMilestoneMonths(qDeduped, validMonths);

    // Guarantee `isInflection` sits on a genuine positive-growth breakout milestone, not a negative-PAT trough
    ensureBreakoutInflection(deduped, spine.inflectionMonth);
    const infMs = deduped.find(m => m.isInflection);
    if (infMs) spine.inflectionMonth = infMs.monthKey;

    // Code-overwrite displayMonth, closePrice, and exact callDayRetPct (STRICTLY for real call/earnings/analyst-meet dates!)
    const milestones: StorylineMilestone[] = deduped.map((m, idx) => {
      const pt = ptByMonth.get(m.monthKey) || spine.monthlyPoints[spine.monthlyPoints.length - 1];
      const realCallOrEarnings = isRealCallOrEarningsSource(m.sourceRef, m.quarterOrEventLabel, m.phaseTitle);
      const rx = realCallOrEarnings && m.eventDate ? computeEventDayReturnPct(bars, m.eventDate) : null;
      const bullets = m.bullets.length ? [...m.bullets] : [`Closed ${pt.label} at ₹${pt.close.toLocaleString('en-IN')}.`];
      // Deterministic safety net: if a doc-backed card still has only 1 bullet, attach a grounded nearby filing or thesis catalyst
      if (bullets.length < 2 && (pack?.sources?.length || highSignalEvents.length || cachedCtls?.catalysts?.length)) {
        const nearbyEv = highSignalEvents.find(e => Math.abs(Number(e.date.slice(0, 4)) * 12 + Number(e.date.slice(5, 7)) - (Number(pt.monthKey.slice(0, 4)) * 12 + Number(pt.monthKey.slice(5, 7)))) <= 1);
        if (nearbyEv) {
          bullets.push(clampStr(`Filing (${nearbyEv.date.slice(5, 10)}): ${nearbyEv.headline}`, 92));
        } else if (cachedCtls?.catalysts?.[0]?.title) {
          const cat = cachedCtls.catalysts[0];
          bullets.push(clampStr(`Catalyst: ${cat.title}${cat.quantified_impact ? ` (${cat.quantified_impact})` : ''}`, 92));
        } else {
          bullets.push(clampStr(`Key driver: ${pillars[idx % pillars.length].title} (${pt.label} close ₹${Math.round(pt.close).toLocaleString('en-IN')})`, 92));
        }
      }
      return {
        index: idx + 1,
        pinCode: String(idx + 1).padStart(2, '0'),
        monthKey: pt.monthKey,
        displayMonth: pt.label,
        closePrice: pt.close,
        quarterOrEventLabel: m.quarterOrEventLabel,
        phaseTitle: m.phaseTitle,
        bullets: bullets.slice(0, 3),
        isInflection: m.isInflection,
        sourceRef: m.sourceRef,
        eventDate: realCallOrEarnings ? m.eventDate : null,
        callDayRetPct: rx ? rx.retPct : null,
      };
    });

    const sourceParts = [
      pack?.sources?.length ? `${pack.sources.length} docs` : '',
      qRows.length ? `${qRows.length}Q financials` : '',
      highSignalEvents.length ? `${highSignalEvents.length} filings` : '',
    ].filter(Boolean);

    const report: StockStorylineReport = {
      schema_version: STORYLINE_SCHEMA_VERSION,
      symbol: cleanSym,
      companyName: dossier.companyName || cleanSym,
      headline: clampStr(stripExitJargon(String(sanitized.headline || suggestedHeadline)), 68),
      subtitle: clampSentence(
        sanitized.subtitle || `Fundamental drivers overlaid on monthly NSE closing prices (${spine.windowLabel})`,
        150
      ),
      pillars,
      milestones,
      spine,
      generatedAt: new Date().toISOString(),
      provider: res.provider,
      modelUsed: res.modelUsed,
      sourceSummary: sourceParts.join(' · ') || 'NSE DailyBar',
    };

    saveCacheEntry(cleanSym, report);
    return report;
  })();

  inFlight.set(cleanSym, task);
  try {
    return await task;
  } finally {
    inFlight.delete(cleanSym);
  }
}
