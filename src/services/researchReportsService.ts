/**
 * Growth Catalysts (`CTLS`) & Guidance Tracker (`GUID`) AI Report Services
 *
 * Reuses the shared multi-quarter + material NSE filings `ResearchPack` so generating
 * both institutional reports for a stock runs fast and stays 100% internally consistent.
 * Persists reports to both local `data/*.json` and PostgreSQL `PersistentJsonCache`.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { ChartFundamentalDossier } from './chartProDossierService.js';
import { schedulePgCachePersist } from '../utils/persistentJsonCache.js';
import {
  buildMultiQuarterResearchPack,
  callNimJson,
  withTimeout,
  type ResearchSourceDoc,
} from './researchPackService.js';

export interface GrowthCatalystItem {
  rank: number;
  title: string;
  category: string;
  summary: string;
  impact_metric: string;
  timeline: string;
  status: 'Active' | 'Upcoming' | 'Ramping' | 'Approved' | 'Scaling';
  source_label: string;
  source_url: string;
  source_date: string;
}

export interface GrowthCatalystsReport {
  symbol: string;
  company_name: string;
  sector_label: string;
  as_of_label: string;
  executive_summary: string;
  catalysts: GrowthCatalystItem[];
  coverage_note: string | null;
  sources_read: ResearchSourceDoc[];
  model_used: string;
  generated_at: string;
}

export type GuidanceStatus = 'Delivered' | 'On Track' | 'Partial' | 'Pending' | 'Missed';

export interface GuidanceTrackerItem {
  rank: number;
  title: string;
  target_metric: string;
  status: GuidanceStatus;
  initial_commitment: string;
  latest_update: string;
  narrative: string;
  source_label: string;
  source_url: string;
  source_date: string;
}

export interface GuidanceTrackerReport {
  symbol: string;
  company_name: string;
  sector_label: string;
  as_of_label: string;
  executive_summary: string;
  scorecard: {
    delivered: number;
    on_track: number;
    partial: number;
    pending: number;
    missed: number;
  };
  items: GuidanceTrackerItem[];
  coverage_note: string | null;
  sources_read: ResearchSourceDoc[];
  model_used: string;
  generated_at: string;
}

const REPORT_TTL_MS = 24 * 60 * 60 * 1000; // 24h

const catalystsCache = new Map<string, { ts: number; data: GrowthCatalystsReport }>();
const guidanceCache = new Map<string, { ts: number; data: GuidanceTrackerReport }>();
const catalystsInFlight = new Map<string, Promise<GrowthCatalystsReport>>();
const guidanceInFlight = new Map<string, Promise<GuidanceTrackerReport>>();
let catalystsLoaded = false;
let guidanceLoaded = false;

function cleanSymKey(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/\.NS$|\.BO$|^NSE:|^BSE:/gi, '');
}

function getCacheFile(name: 'growth_catalysts_cache' | 'guidance_tracker_cache'): string {
  return path.join(process.cwd(), 'data', `${name}.json`);
}

function ensureLoaded(kind: 'catalysts' | 'guidance'): void {
  if (kind === 'catalysts' && catalystsLoaded) return;
  if (kind === 'guidance' && guidanceLoaded) return;
  if (kind === 'catalysts') catalystsLoaded = true;
  else guidanceLoaded = true;
  const target = kind === 'catalysts' ? catalystsCache : guidanceCache;
  const file = getCacheFile(kind === 'catalysts' ? 'growth_catalysts_cache' : 'guidance_tracker_cache');
  try {
    if (!fs.existsSync(file)) return;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries<any>(raw)) {
      if (v?.ts && v?.data) {
        target.set(cleanSymKey(k), { ts: Number(v.ts), data: v.data });
      }
    }
  } catch {
    // non-fatal
  }
}

function persistCache(kind: 'catalysts' | 'guidance'): void {
  const id = kind === 'catalysts' ? 'growth_catalysts_cache' : 'guidance_tracker_cache';
  const map: Map<string, { ts: number; data: unknown }> =
    kind === 'catalysts' ? catalystsCache : guidanceCache;
  const out: Record<string, any> = {};
  const entries = Array.from(map.entries()).sort((a, b) => b[1].ts - a[1].ts).slice(0, 150);
  for (const [k, v] of entries) out[k] = v;
  try {
    const file = getCacheFile(id);
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    // non-fatal
  }
  schedulePgCachePersist(id, out);
}

export function getCachedGrowthCatalysts(symbol: string): GrowthCatalystsReport | null {
  ensureLoaded('catalysts');
  const key = cleanSymKey(symbol);
  const hit = catalystsCache.get(key);
  return hit ? hit.data : null;
}

export function getCachedGuidanceTracker(symbol: string): GuidanceTrackerReport | null {
  ensureLoaded('guidance');
  const key = cleanSymKey(symbol);
  const hit = guidanceCache.get(key);
  return hit ? hit.data : null;
}

function safeUrl(u: unknown): string {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function normalizeCatalystStatus(raw: unknown, title = '', category = ''): GrowthCatalystItem['status'] {
  const s = String(raw || '').toLowerCase();
  const ctx = `${title} ${category}`.toLowerCase();
  if (s.includes('approv')) {
    // Reserve 'Approved' for actual regulatory/board/capex/scheme approvals — not revenue guidance updates
    const isRealApproval = /approv|irdai|usfda|sebi|rbi|pli|grant|board|license|licence|patent|clearance|qip|warrant/i.test(ctx);
    return isRealApproval ? 'Approved' : 'Active';
  }
  if (s.includes('ramp')) return 'Ramping';
  if (s.includes('scal')) return 'Scaling';
  if (s.includes('upcom') || s.includes('plan')) return 'Upcoming';
  return 'Active';
}

function normalizeGuidanceStatus(raw: unknown): GuidanceStatus {
  const s = String(raw || '').toLowerCase();
  if (s.includes('deliver') || s.includes('achiev') || s.includes('met')) return 'Delivered';
  if (s.includes('miss')) return 'Missed';
  if (s.includes('part')) return 'Partial';
  if (s.includes('pend') || s.includes('await')) return 'Pending';
  return 'On Track';
}

function enforceGuidanceStatusConsistency(
  status: GuidanceStatus,
  title: string,
  targetMetric: string,
  initialCommitment: string,
  latestUpdate: string,
  narrative: string,
): GuidanceStatus {
  if (status !== 'Delivered') return status;
  const targetSrc = `${initialCommitment} ${targetMetric}`;
  const latestSrc = `${latestUpdate} ${narrative}`;
  // Detect explicit X-of-Y progress where actual < target (e.g. "70 opened" vs "100 dark stores")
  const unitRe = /\b(\d[\d,]*)\s*(?:dark\s*stores?|stores?|cities|pin\s*codes?|units?|plants?|centers?|centres?|outlets?|hubs?|mw|gw)\b/i;
  const tM = targetSrc.match(unitRe);
  const lM = latestSrc.match(/\b(?:opened|live|added|launched|\+)?\s*(\d[\d,]*)\s*(?:dark\s*stores?|stores?|cities|pin\s*codes?|units?|plants?|centers?|centres?|outlets?|hubs?|already|opened|live)/i);
  if (tM && lM) {
    const tNum = Number(tM[1].replace(/,/g, ''));
    const lNum = Number(lM[1].replace(/,/g, ''));
    if (tNum > 0 && lNum > 0 && lNum < tNum * 0.98) {
      return 'On Track';
    }
  }
  const slashM = `${latestUpdate} ${narrative}`.match(/\b(\d[\d,]*)\s*(?:of|\/)\s*(\d[\d,]*)\b/i);
  if (slashM) {
    const a = Number(slashM[1].replace(/,/g, ''));
    const b = Number(slashM[2].replace(/,/g, ''));
    if (b > 0 && a > 0 && a < b * 0.98 && !/fy\d{2}/i.test(title)) {
      return 'On Track';
    }
  }
  return status;
}

function formatInrNumberCommas(numStr: string): string {
  const clean = numStr.replace(/,/g, '');
  if (!/^\d{4,}(\.\d+)?$/.test(clean)) return numStr;
  const [intPart, decPart] = clean.split('.');
  const formatted = Number(intPart).toLocaleString('en-IN');
  return decPart !== undefined ? `${formatted}.${decPart}` : formatted;
}

function cleanProse(raw: unknown, maxLen = 0): string {
  let s = String(raw || '')
    .replace(/\\n+/g, ' ')
    .replace(/\bRs\.?\s*([\d,]+(?:\.\d+)?)\s*(?:crores?|crs?)\b/gi, (_m, n) => `₹${formatInrNumberCommas(n)} Cr`)
    .replace(/\bINR\s*([\d,]+(?:\.\d+)?)\s*(?:crores?|crs?)\b/gi, (_m, n) => `₹${formatInrNumberCommas(n)} Cr`)
    .replace(/₹\s*([\d,]+(?:\.\d+)?)\s*(?:crores?|crs?)\b/gi, (_m, n) => `₹${formatInrNumberCommas(n)} Cr`)
    .replace(/(₹|INR\s+)(\d{4,}(?:\.\d+)?)(?=\s*(?:Cr|lakh|crore|\/|\b))/gi, (_m, p, n) => `${p}${formatInrNumberCommas(n)}`)
    // Collapse model repetition loops like "August ... August ... August ..." or "3, 3, 3, ..."
    .replace(/\b([A-Za-z0-9]+)(?:[\s.,;:-]+\1\b){2,}/gi, '$1')
    .replace(/(\.{2,}\s*){2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (maxLen > 0 && s.length > maxLen) {
    s = s.slice(0, maxLen).replace(/\s+\S*$/, '').trim();
  }
  return s;
}

function resolveCleanSectorLabel(dossier: ChartFundamentalDossier): string {
  const ind = String(dossier.industry || '').trim();
  const sec = String(dossier.sector || '').trim();
  const mac = String(dossier.macro || '').trim();
  const genericMismatch = /packaged software|internet software|software -/i.test(ind)
    && /logistics|transport|courier|retail|auto|motor|vehicle|pharma|hospital|bank|financ|manufactur|consumer|textile|steel|cement|power|energy|infra/i.test(`${sec} ${mac} ${dossier.companyProfile?.summary || ''}`);
  if (genericMismatch && sec) return sec;
  return [ind, sec, mac].filter(Boolean)[0] || 'NSE Equity';
}

function isPlaceholderItem(text: string): boolean {
  const s = String(text || '').trim();
  return !s || s === '...' || /^\.{2,}|other commitments if any/i.test(s);
}

function sourceRecencyScore(label: string, fallback = ''): number {
  const s = `${label} ${fallback}`.toLowerCase();
  const yMatch = s.match(/20(\d{2})/);
  const yr = yMatch ? 2000 + Number(yMatch[1]) : 2020;
  const months: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  let mo = 0;
  for (const [k, v] of Object.entries(months)) {
    if (s.includes(k)) { mo = v; break; }
  }
  return yr * 100 + mo;
}

function resolveValidSourceLabel(
  rawLabel: string,
  sources: ResearchSourceDoc[],
  fallbackLabel: string,
): string {
  const cleaned = cleanProse(rawLabel).replace(/^\[+|\]+$/g, '').trim();
  const lower = cleaned.toLowerCase();
  if (!cleaned || /^(source_url|source_label|source|url|n\/?a|none|unknown|null)$/i.test(lower)) {
    return fallbackLabel;
  }
  const exact = sources.find(s => s.label && s.label.toLowerCase() === lower);
  if (exact) return exact.label;
  // Fuzzy match by year+month prefix or filing title
  const prefix = lower.split(' ').slice(0, 2).join(' ');
  const fuzzy = prefix.length >= 6
    ? sources.find(s => s.label && s.label.toLowerCase().includes(prefix))
    : undefined;
  if (fuzzy) return fuzzy.label;
  // If model hallucinated an adjacent transcript month (e.g. "Oct 2026 Transcript" when only "Nov 2026 Transcript" exists), snap to the newest transcript
  if (/transcript/i.test(cleaned)) {
    const transcripts = sources
      .filter(s => s.kind === 'transcript' && s.label)
      .sort((a, b) => sourceRecencyScore(b.label, b.date) - sourceRecencyScore(a.label, a.date));
    const score = sourceRecencyScore(cleaned);
    const closest = transcripts.find(t => Math.abs(sourceRecencyScore(t.label, t.date) - score) <= 2) || transcripts[0];
    if (closest) return closest.label;
  }
  return cleaned || fallbackLabel;
}

function resolveExactSourceDate(
  sourceLabel: string,
  rawDate: string,
  sources: ResearchSourceDoc[],
): string {
  const lbl = String(sourceLabel || '').toLowerCase().trim();
  const match = sources.find(s => s.label && lbl && s.label.toLowerCase() === lbl)
    || sources.find(s => s.label && lbl && lbl.includes(s.label.toLowerCase().split(' ').slice(0, 2).join(' ')));
  if (match) {
    // Prefer exact quarter/date of THAT matched source rather than the global asOfLabel
    const d = match.quarter || match.date || '';
    if (d && !match.label.toLowerCase().includes(d.toLowerCase())) return d;
    return match.date || match.quarter || '';
  }
  const cleanRaw = cleanProse(rawDate);
  // Reject hallucinated far-future fiscal years like "Q3 FY38"
  const fyM = cleanRaw.match(/\bFY(\d{2})\b/i);
  if (fyM && (Number(fyM[1]) > 29 || Number(fyM[1]) < 20)) return '';
  if (cleanRaw && !lbl.includes(cleanRaw.toLowerCase())) return cleanRaw;
  return '';
}

export async function runGrowthCatalystsReport(
  symbol: string,
  dossier: ChartFundamentalDossier,
  forceRefresh = false,
): Promise<GrowthCatalystsReport> {
  ensureLoaded('catalysts');
  const cleanSym = cleanSymKey(symbol);
  if (!forceRefresh) {
    const cached = catalystsCache.get(cleanSym);
    if (cached && Date.now() - cached.ts < REPORT_TTL_MS) {
      return cached.data;
    }
  }
  const existing = catalystsInFlight.get(cleanSym);
  if (existing) return existing;

  const task = (async (): Promise<GrowthCatalystsReport> => {
    const pack = await buildMultiQuarterResearchPack(cleanSym, dossier, false);
    const sectorLabel = resolveCleanSectorLabel(dossier);
    const latestTranscriptLabel =
      pack.sources.find(s => s.kind === 'transcript')?.label || `${pack.asOfLabel} Transcript`;
    const validSourceLabels = pack.sources.map(s => s.label).join(', ');
    const filingsBlock = pack.materialFilingsMeta.length
      ? pack.materialFilingsMeta.map(f => `- [${f.date}] (${f.category}) ${f.title}: ${f.summary} ${f.url ? `| url=${f.url}` : ''}`).join('\n')
      : 'None available';
    const sortedCats = [...pack.catalysts]
      .filter(c => !isPlaceholderItem(c.fact))
      .sort((a, b) => sourceRecencyScore(b.sourceLabel, b.date) - sourceRecencyScore(a.sourceLabel, a.date));
    const catBlock = sortedCats.length
      ? sortedCats.map((c, i) => `${i + 1}. [${c.topic}] (${c.date || c.sourceLabel}) ${c.fact}${c.metric ? ` | Metric: ${c.metric}` : ''} | Source: ${c.sourceLabel}${c.sourceUrl ? ` (${c.sourceUrl})` : ''}`).join('\n')
      : 'No transcript catalyst facts extracted; use material filings and dossier context strictly.';

    const sys =
      'You are an institutional Indian equities research analyst writing a crisp, ranked Growth Catalysts memo. Standardize ALL currency values strictly to ₹X Cr with Indian commas (e.g. ₹1,538 Cr, never Rs. or crore). Use ONLY provided facts and exact source labels — zero fabricated numbers, dates, or URLs. Output valid JSON only.';
    const prompt = `Synthesize a publication-grade **Growth Catalysts Report** for NSE:${cleanSym} (${dossier.companyName} | ${sectorLabel}).

MULTI-QUARTER CATALYST FACTS (sorted NEWEST transcript first — ALWAYS prioritize the latest call's updated figures when older calls differ):
${catBlock}

MATERIAL EXCHANGE FILINGS (last ~9 months, noise-filtered):
${filingsBlock}

VALID SOURCE LABELS (use ONLY exact strings from this list):
${validSourceLabels || latestTranscriptLabel}

COMPANY SNAPSHOT:
- Market Cap: ₹${dossier.marketCapCr ? Math.round(dossier.marketCapCr).toLocaleString('en-IN') : 'N/A'} Cr | ROCE: ${dossier.rocePct ?? 'N/A'}% | P/E: ${dossier.peRatio ?? 'N/A'}
- Recent Quarters: ${dossier.quarters.slice(0, 4).map(q => `${q.period}: Sales ₹${q.salesCr ?? 'N/A'} Cr (${q.salesYoYPct ?? 'N/A'}% YoY), OPM ${q.opmPct ?? 'N/A'}%`).join(' | ')}

Return ONLY valid JSON:
{
  "executive_summary": "2 crisp sentences (max 45 words total) on the biggest growth engines and execution outlook as of ${pack.asOfLabel}. NEVER call market cap 'capital backing' or 'cash raise'.",
  "catalysts": [
    {
      "rank": 1,
      "title": "Short 3-6 word title (use Indian commas on 4+ digit ₹ numbers)",
      "category": "Product | Capacity | Capital | Distribution | Software | Approval | Margin | Moat",
      "summary": "1-2 concise factual sentences (max 34 words) with exact dates, ₹ Cr figures, and latest call updates.",
      "impact_metric": "Short <=28 char highlight",
      "timeline": "Forward timeframe only e.g. Q4 FY27 | H1 FY28 | FY27 | Live | Ongoing (never '<=90 days' elapsed age)",
      "status": "Active | Upcoming | Ramping | Approved (regulatory/board/capex approvals ONLY) | Scaling",
      "source_label": "Exact label from VALID SOURCE LABELS e.g. ${latestTranscriptLabel}",
      "source_url": "Exact matching URL or empty string",
      "source_date": "Exact transcript quarter e.g. Q2 FY27"
    }
  ]
}

CRITICAL RULES:
- Produce **8 to 10 distinct, non-overlapping catalysts** drawing across ALL transcripts (newest first) + material filings.
- If an older transcript gives a different guidance figure than the newest transcript (e.g. Q1 vs Q2 revenue target), explicitly note both and treat the newest transcript as authoritative — NEVER present superseded guidance as current.
- NEVER describe market cap as capital backing, funding, or cash infusion.
- Every ₹ figure MUST be ₹X Cr with Indian commas (never Rs. or crore). Use 'Active'/'Scaling'/'Ramping' (NOT 'Approved') for revenue guidance or operating momentum.`;

    const { parsed, modelUsed } = await withTimeout(
      callNimJson(sys, prompt, {
        maxTokens: 5200,
        overallMs: 88_000,
        idleMs: 28_000,
        temperature: 0.2,
        preferFast: true,
        validate: (p) => Array.isArray(p?.catalysts) && p.catalysts.length >= 6,
        score: (p) => (Array.isArray(p?.catalysts) ? p.catalysts.filter((x: any) => String(x?.summary || '').trim().length > 10).length : 0),
      }),
      94_000,
      'Growth Catalysts report timed out waiting for AI model',
    );

    const rawItems = Array.isArray(parsed?.catalysts) ? parsed.catalysts : [];
    const catalysts: GrowthCatalystItem[] = rawItems
      .slice(0, 12)
      .map((c: any, idx: number) => {
        const srcLbl = resolveValidSourceLabel(c?.source_label || '', pack.sources, latestTranscriptLabel);
        let rawTitle = cleanProse(c?.title || `Growth Catalyst ${idx + 1}`);
        const bracketHead = rawTitle.match(/^\[[^\]]+\]\s*(.*)$/);
        if (bracketHead && bracketHead[1].length > 5) rawTitle = bracketHead[1];
        if (rawTitle.length > 56) rawTitle = rawTitle.slice(0, 56).replace(/\s+\S*$/, '').trim();
        let timeline = cleanProse(c?.timeline || 'Ongoing');
        if (/^<=?\s*\d+\s*days?$/i.test(timeline)) timeline = 'Live';
        return {
          rank: 0,
          title: rawTitle,
          category: cleanProse(c?.category || 'Growth Driver'),
          summary: cleanProse(c?.summary || ''),
          impact_metric: cleanProse(c?.impact_metric || ''),
          timeline,
          status: normalizeCatalystStatus(c?.status, rawTitle, String(c?.category || '')),
          source_label: srcLbl,
          source_url: safeUrl(c?.source_url),
          source_date: resolveExactSourceDate(srcLbl, c?.source_date, pack.sources),
        };
      })
      .filter((c: GrowthCatalystItem) => !isPlaceholderItem(c.title) && c.summary.length > 10)
      .map((c: GrowthCatalystItem, idx: number) => ({ ...c, rank: idx + 1 }));

    if (catalysts.length === 0) {
      const err: any = new Error('Model returned no growth catalysts from the extracted filings. Please retry.');
      err.statusCode = 502;
      throw err;
    }

    const report: GrowthCatalystsReport = {
      symbol: cleanSym,
      company_name: dossier.companyName || cleanSym,
      sector_label: sectorLabel,
      as_of_label: pack.asOfLabel,
      executive_summary: cleanProse(parsed?.executive_summary || ''),
      catalysts,
      coverage_note: pack.coverageNote,
      sources_read: pack.sources,
      model_used: modelUsed,
      generated_at: new Date().toISOString(),
    };

    catalystsCache.set(cleanSym, { ts: Date.now(), data: report });
    persistCache('catalysts');
    return report;
  })();

  catalystsInFlight.set(cleanSym, task);
  try {
    return await task;
  } finally {
    catalystsInFlight.delete(cleanSym);
  }
}

export async function runGuidanceTrackerReport(
  symbol: string,
  dossier: ChartFundamentalDossier,
  forceRefresh = false,
): Promise<GuidanceTrackerReport> {
  ensureLoaded('guidance');
  const cleanSym = cleanSymKey(symbol);
  if (!forceRefresh) {
    const cached = guidanceCache.get(cleanSym);
    if (cached && Date.now() - cached.ts < REPORT_TTL_MS) {
      return cached.data;
    }
  }
  const existing = guidanceInFlight.get(cleanSym);
  if (existing) return existing;

  const task = (async (): Promise<GuidanceTrackerReport> => {
    const pack = await buildMultiQuarterResearchPack(cleanSym, dossier, false);
    const sectorLabel = resolveCleanSectorLabel(dossier);
    const latestTranscriptLabel =
      pack.sources.find(s => s.kind === 'transcript')?.label || `${pack.asOfLabel} Transcript`;
    const validSourceLabels = pack.sources.map(s => s.label).join(', ');
    const sortedGuide = [...pack.guidanceFacts]
      .filter(g => !isPlaceholderItem(g.commitment) && !isPlaceholderItem(g.target))
      .sort((a, b) => sourceRecencyScore(b.sourceLabel, b.initialPeriod) - sourceRecencyScore(a.sourceLabel, a.initialPeriod));
    const guideBlock = sortedGuide.length
      ? sortedGuide.map((g, i) => `${i + 1}. [${g.sourceLabel}] ${g.commitment} | Target: ${g.target} | Stated: ${g.initialPeriod || g.sourceLabel} | Latest: ${g.latestOutcome || 'Pending update'} | Hint: ${g.statusHint || 'On Track'} | url=${g.sourceUrl || ''}`).join('\n')
      : 'No guidance items extracted from PDFs; rely strictly on provided filings and quarterly numbers.';
    const filingsBlock = pack.materialFilingsMeta.length
      ? pack.materialFilingsMeta.map(f => `- [${f.date}] (${f.category}) ${f.title}: ${f.summary} ${f.url ? `| url=${f.url}` : ''}`).join('\n')
      : 'None available';

    const sys =
      'You are an institutional Indian equities forensic analyst auditing management Guidance vs Actual Delivery across multiple quarters and filings. Standardize ALL currency values strictly to ₹X Cr with Indian commas (never Rs. or crore). Always reflect the NEWEST transcript status. NEVER mark partial progress (e.g. 70 of 100) as Delivered — use On Track or Partial! Zero fabricated figures. Output valid JSON only.';
    const prompt = `Synthesize a longitudinal **Guidance & Execution Tracker Report** for NSE:${cleanSym} (${dossier.companyName} | ${sectorLabel}).

MULTI-QUARTER GUIDANCE & COMMITMENT FACTS (sorted NEWEST call first — newer calls ALWAYS override/update older targets):
${guideBlock}

MATERIAL EXCHANGE FILINGS (including Monitoring Agency / Capex / Regulatory):
${filingsBlock}

VALID SOURCE LABELS (use ONLY exact strings from this list):
${validSourceLabels || latestTranscriptLabel}

RECENT FINANCIAL DELIVERY:
${dossier.quarters.slice(0, 4).map(q => `- ${q.period}: Sales ₹${q.salesCr ?? 'N/A'} Cr (${q.salesYoYPct ?? 'N/A'}% YoY), PAT ₹${q.patCr ?? 'N/A'} Cr (${q.patYoYPct ?? 'N/A'}% YoY), OPM ${q.opmPct ?? 'N/A'}%`).join('\n')}

Return ONLY valid JSON:
{
  "executive_summary": "2 crisp sentences (max 45 words total) on overall execution track record AS OF ${pack.asOfLabel}.",
  "items": [
    {
      "rank": 1,
      "title": "Short 4-7 word commitment title",
      "target_metric": "Concise <=28 char target",
      "status": "Delivered | On Track | Partial | Pending | Missed",
      "initial_commitment": "Short <=14 word original target & quarter",
      "latest_update": "Short <=16 word latest status from NEWEST call",
      "narrative": "1 crisp sentence (max 24 words) tracing promise -> actual (reconcile if target shifted across quarters).",
      "source_label": "Exact label from VALID SOURCE LABELS e.g. ${latestTranscriptLabel}",
      "source_url": "Exact matching URL or empty string",
      "source_date": "Exact quarter e.g. Q2 FY27"
    }
  ]
}

CRITICAL RULES:
- Produce **10 to 12 distinct, deduplicated commitments** spanning ALL transcripts (INCLUDE latest ${pack.asOfLabel} updates — do NOT stop at 4 or pull solely from older calls!).
- If a prior transcript stated a different target (e.g. Q1 vs Q2 revenue growth target), explicitly reconcile both inside narrative and use the newest transcript's framing.
- Every ₹ figure MUST be ₹X Cr with Indian commas (never Rs. or crore).
- Be strict on status: **Delivered** ONLY when 100% met/exceeded (NEVER mark 70 of 100 as Delivered!), **On Track** when partial progress is on schedule, **Partial** when deferred/mixed, **Pending** when awaiting outcome, **Missed** when fell short.`;

    const { parsed, modelUsed } = await withTimeout(
      callNimJson(sys, prompt, {
        maxTokens: 5600,
        overallMs: 88_000,
        idleMs: 28_000,
        temperature: 0.2,
        preferFast: false, // super-vl-120b won benchmark on Guidance Tracker (12 items, highest recency)
        validate: (p) => Array.isArray(p?.items) && p.items.length >= 5,
        score: (p) => (Array.isArray(p?.items) ? p.items.filter((x: any) => String(x?.narrative || x?.latest_update || '').trim().length > 5).length : 0),
      }),
      94_000,
      'Guidance Tracker report timed out waiting for AI model',
    );

    const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
    const items: GuidanceTrackerItem[] = rawItems
      .slice(0, 18)
      .map((it: any, idx: number) => {
        const srcLbl = resolveValidSourceLabel(it?.source_label || '', pack.sources, latestTranscriptLabel);
        let rawTitle = cleanProse(it?.title || `Commitment ${idx + 1}`);
        const bracketHead = rawTitle.match(/^\[[^\]]+\]\s*(.*)$/);
        if (bracketHead && bracketHead[1].length > 5) rawTitle = bracketHead[1];
        if (rawTitle.length > 62) rawTitle = rawTitle.slice(0, 62).replace(/\s+\S*$/, '').trim();
        const targetMetric = cleanProse(it?.target_metric || '', 44);
        const initialCommitment = cleanProse(it?.initial_commitment || '', 130);
        const latestUpdate = cleanProse(it?.latest_update || '', 145);
        const narrative = cleanProse(it?.narrative || '', 210);
        const status = enforceGuidanceStatusConsistency(
          normalizeGuidanceStatus(it?.status),
          rawTitle,
          targetMetric,
          initialCommitment,
          latestUpdate,
          narrative,
        );
        return {
          rank: 0,
          title: rawTitle,
          target_metric: targetMetric,
          status,
          initial_commitment: initialCommitment,
          latest_update: latestUpdate,
          narrative,
          source_label: srcLbl,
          source_url: safeUrl(it?.source_url),
          source_date: resolveExactSourceDate(srcLbl, it?.source_date, pack.sources),
        };
      })
      .filter((it: GuidanceTrackerItem) => !isPlaceholderItem(it.title) && (it.narrative.length > 10 || it.latest_update.length > 5))
      .map((it: GuidanceTrackerItem, idx: number) => ({ ...it, rank: idx + 1 }));

    if (items.length === 0) {
      const err: any = new Error('Model returned no guidance items from the extracted filings. Please retry.');
      err.statusCode = 502;
      throw err;
    }

    const scorecard = {
      delivered: items.filter(i => i.status === 'Delivered').length,
      on_track: items.filter(i => i.status === 'On Track').length,
      partial: items.filter(i => i.status === 'Partial').length,
      pending: items.filter(i => i.status === 'Pending').length,
      missed: items.filter(i => i.status === 'Missed').length,
    };

    const report: GuidanceTrackerReport = {
      symbol: cleanSym,
      company_name: dossier.companyName || cleanSym,
      sector_label: sectorLabel,
      as_of_label: pack.asOfLabel,
      executive_summary: cleanProse(parsed?.executive_summary || ''),
      scorecard,
      items,
      coverage_note: pack.coverageNote,
      sources_read: pack.sources,
      model_used: modelUsed,
      generated_at: new Date().toISOString(),
    };

    guidanceCache.set(cleanSym, { ts: Date.now(), data: report });
    persistCache('guidance');
    return report;
  })();

  guidanceInFlight.set(cleanSym, task);
  try {
    return await task;
  } finally {
    guidanceInFlight.delete(cleanSym);
  }
}
