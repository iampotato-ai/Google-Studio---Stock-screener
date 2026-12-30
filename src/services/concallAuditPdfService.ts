/**
 * Institutional AI Concall Audit PDF Report Generator
 *
 * Renders a crisp, multi-page Bloomberg Terminal vector PDF styled with:
 * - Obsidian black canvas (#0B0D10) and charcoal panels (#12161C)
 * - Full-bleed dark terminal cover banner with Bloomberg amber (#FF8C00) rule
 * - Executive Summary callout panel with amber accent bar
 * - Two-column "INSIDE THIS REPORT" terminal index with exact measured page numbers
 * - Bordered dark section panels with steel hairlines, vector badges, and running chrome
 */

import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import type {
  AiConcallAuditResult,
  ChartFundamentalDossier,
  ConcallFlagRisk,
  ConcallGuidanceRow,
  ConcallKeyTakeaway,
  ConcallMetricRow,
  ConcallSpeakerQuote,
  ConcallThematicSection,
  ConcallTopicChapter,
  DossierQuarterRow,
} from './chartProDossierService.js';

type Doc = InstanceType<typeof PDFDocument>;

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89; // A4
const MARGIN_X = 40;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 515.28
const HEADER_H_INNER = 52;
const FOOTER_RESERVE = 46;
const CONTENT_TOP_INNER = 64;
const CONTENT_BOTTOM = PAGE_H - FOOTER_RESERVE;

const COLORS = {
  bg: '#0B0D10',         // Terminal Obsidian Canvas
  card: '#12161C',       // Panel Surface
  rowAlt: '#161B23',     // Alternating Table Row
  navyDark: '#080A0D',   // Cover Masthead Black
  navyMid: '#0F131A',    // Cover Gradient Mid
  navyDeep: '#06080A',   // Cover Gradient Edge
  navyRule: '#2B3442',   // Cover Hairline
  coverLabel: '#94A3B8',
  coverSpark: '#FF8C00', // Signature Bloomberg Orange
  white: '#F8FAFC',      // Crisp Terminal White
  primary: '#FF8C00',    // Bloomberg Amber Primary
  primaryBright: '#FFA726',
  iceBg: '#151A22',      // Summary Callout Surface
  iceHeader: '#181E26',  // Card Header Surface
  border: '#262E3A',     // Crisp Steel Hairline
  divider: '#1E2530',    // Internal Divider
  ink: '#F8FAFC',        // Headings / Primary Text
  body: '#CBD5E1',       // Body Silver
  muted: '#94A3B8',      // Label Grey
  subtle: '#64748B',     // Footer / Meta Grey
  green: '#00C853',      // Phosphor Green
  greenBg: '#0C261A',
  amber: '#FFA726',      // Terminal Amber
  amberBg: '#261A0B',
  red: '#FF3D57',        // Terminal Red
  redBg: '#2A1217',
  blueBg: '#0F2233',
  cyan: '#38BDF8',
};

type SectionIconKind =
  | 'check'
  | 'shield'
  | 'scale'
  | 'mic'
  | 'trend'
  | 'alert'
  | 'chart'
  | 'building'
  | 'zap'
  | 'quote'
  | 'file';

interface ReportSection {
  id: string;
  title: string;
  icon: SectionIconKind;
  accent: string;
  kind:
    | 'takeaways'
    | 'chapter'
    | 'thematicSection'
    | 'guidanceTable'
    | 'metricsTable'
    | 'bullets'
    | 'flagsRisks'
    | 'credibility'
    | 'pvd'
    | 'financials'
    | 'profile'
    | 'triggers'
    | 'quotes'
    | 'speakerQuotes'
    | 'trust'
    | 'sources';
  payload: any;
}

interface LayoutCursor {
  doc: Doc;
  page: number;
  y: number;
  dryRun: boolean;
  meta: HeaderMeta;
}

interface HeaderMeta {
  symbol: string;
  companyName: string;
  marketCapText: string;
  callLabel: string;
  callDate: string;
  deliveryVerdict: string;
  deliveryTone: 'green' | 'amber' | 'red' | 'blue';
  trustScoreText: string;
  trustTone: 'green' | 'amber' | 'red';
  callTone: string;
  callToneColor: 'green' | 'amber' | 'red' | 'blue';
  auditBadge: string;
  entityBasis: string;
  generatedOn: string;
  providerNote: string;
}

/**
 * Sanitize text for PDFKit standard Helvetica (WinAnsiEncoding)
 * so Indian Rupee signs, smart quotes, dashes, and arrows render cleanly.
 */
export function safeText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let s = String(raw);
  s = s
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/[\u2248\u223C\u02DC\u2053\uFF5E]/g, '~')
    .replace(/\bdb_snapshot\b/gi, 'Financials Snapshot')
    .replace(/\bq1_promise_ledger\b/gi, 'prior concall')
    .replace(/\bq0_transcript\b/gi, 'latest concall transcript')
    .replace(/\bq0_ppt\b/gi, 'investor presentation')
    .replace(/\bNOT_AVAILABLE\b/gi, 'unavailable')
    .replace(/\bvs\s+Q1-:/gi, 'vs Q-1:')
    .replace(/\u20B9/g, 'INR ')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2192\u27A1\u2197]/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2022\u25CF\u25AA]/g, '-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u00B1/g, '+/-')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    // Replace remaining non-WinAnsi chars cleanly (keep printable ASCII including '~' + Latin-1)
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return s;
}

export function sanitizePdfDataDeep<T>(val: T, skipKeys = new Set(['url', 'call_url', 'pdfUrl', 'source_url', 'model_used', 'provider', 'audit_mode', 'schema_mode', 'slot', 'kind', 'generated_at'])): T {
  if (typeof val === 'string') return safeText(val) as unknown as T;
  if (Array.isArray(val)) return val.map(x => sanitizePdfDataDeep(x, skipKeys)) as unknown as T;
  if (val && typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, any>)) {
      out[k] = skipKeys.has(k) ? v : sanitizePdfDataDeep(v, skipKeys);
    }
    return out as T;
  }
  return val;
}

function formatGeneratedTimestamp(iso?: string): string {
  const dt = iso ? new Date(iso) : new Date();
  const valid = Number.isFinite(dt.getTime()) ? dt : new Date();
  const datePart = valid.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  const timePart = valid.toLocaleTimeString('en-GB', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
  return `${datePart}, ${timePart.toLowerCase()}`;
}

function formatMarketCap(cr?: number | null): string {
  if (cr === null || cr === undefined || !Number.isFinite(Number(cr)) || Number(cr) <= 0) {
    return 'N/A';
  }
  const n = Math.round(Number(cr));
  return `INR ${n.toLocaleString('en-IN')} Cr`;
}

function formatCallLabel(q?: string | null, isPresentationOnly = false): string {
  const clean = safeText(q);
  if (!clean) return isPresentationOnly ? 'Latest Presentation' : 'Latest ConCall';
  if (isPresentationOnly) {
    if (/presentation/i.test(clean)) return clean;
    return `${clean} Presentation`;
  }
  if (/concall|call/i.test(clean)) return clean;
  return `${clean} ConCall`;
}

function formatNum(v: number | null | undefined, dec = 1, suffix = ''): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
  return `${Number(v).toFixed(dec)}${suffix}`;
}

function formatCr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
  const n = Number(v);
  if (Math.abs(n) >= 1000) return Math.round(n).toLocaleString('en-IN');
  return n.toFixed(1);
}

function formatSignedPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
  const n = Number(v);
  const prefix = n > 0 ? '+' : '';
  return `${prefix}${n.toFixed(1)}%`;
}

function safeHttpUrl(u?: string | null): string | null {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

function buildHeaderMeta(
  symbol: string,
  audit: AiConcallAuditResult,
  dossier?: ChartFundamentalDossier | null,
): HeaderMeta {
  const companyName = safeText(dossier?.companyName || symbol) || symbol;
  const rawQuarter =
    audit.latest_call?.quarter ||
    dossier?.latestCallMeta?.quarter ||
    dossier?.latestConcallQuarter ||
    audit.sources_read?.[0]?.quarter ||
    '';
  const callDate =
    safeText(audit.latest_call?.call_date || dossier?.latestCallMeta?.dateLabel) ||
    formatGeneratedTimestamp(audit.generated_at).split(',')[0];
  const deliveryVerdict = safeText(
    audit.concall_delivery_verdict || audit.credibility_verdict || 'Unverifiable (Single Quarter)',
  );
  const dvLow = deliveryVerdict.toLowerCase();
  const deliveryTone: 'green' | 'amber' | 'red' | 'blue' =
    dvLow.includes('high')
      ? 'green'
      : dvLow.includes('slip')
        ? 'red'
        : dvLow.includes('unverif')
          ? 'blue'
          : 'amber';

  const trustScoreNum = dossier?.trust?.score;
  const trustScoreText =
    typeof trustScoreNum === 'number' && Number.isFinite(trustScoreNum)
      ? `${Math.round(trustScoreNum)}/100`
      : 'N/A';
  const trustTone: 'green' | 'amber' | 'red' =
    dossier?.trust?.tierTone === 'high'
      ? 'green'
      : dossier?.trust?.tierTone === 'caution'
        ? 'red'
        : 'amber';

  const callTone = safeText(audit.call_tone || audit.latest_call?.tone || 'Balanced');
  const ctLow = callTone.toLowerCase();
  const callToneColor: 'green' | 'amber' | 'red' | 'blue' =
    ctLow.includes('confident') || ctLow.includes('optim') || ctLow.includes('construct')
      ? 'green'
      : ctLow.includes('defens') || ctLow.includes('cautious')
        ? 'red'
        : 'blue';

  const entityBasis = safeText(audit.entity_basis || dossier?.entityBasis || 'Consolidated');
  const auditBadge = safeText(
    audit.audit_badge ||
      (audit.audit_mode === '2-quarter-transcript'
        ? '2-QUARTER CONCALL AUDIT'
        : audit.audit_mode === 'single-quarter-transcript'
          ? 'SINGLE-QUARTER CONCALL AUDIT'
          : audit.audit_mode === 'presentation-only'
            ? 'PRESENTATION AUDIT (NO TRANSCRIPT FILED)'
            : 'FINANCIALS & FILINGS ONLY'),
  );

  const providerLabel =
    audit.provider === 'nvidia-nim'
      ? `NVIDIA NIM${audit.model_used ? ` (${safeText(audit.model_used).split('/').pop()?.slice(0, 26)})` : ''}`
      : audit.provider === 'gemini'
        ? 'Gemini'
        : 'AI Engine';
  const pdfCount = Array.isArray(audit.sources_read) ? audit.sources_read.length : 0;
  const pageCount = Number(audit.total_pages_read || 0);
  const totalAvail = Number(audit.total_pages_available || pageCount || 0);
  const pageTag =
    pageCount > 0 ? `${pageCount}/${Math.max(pageCount, totalAvail)} pages read` : `${pdfCount} PDF`;
  const providerNote =
    pdfCount > 0
      ? `${entityBasis} Basis  |  ${providerLabel}  |  ${pageTag}`
      : `${entityBasis} Basis  |  ${providerLabel}  |  Financial & filing disclosures`;

  const isPresOnly = audit.audit_mode === 'presentation-only';
  return {
    symbol: safeText(symbol).toUpperCase(),
    companyName,
    marketCapText: formatMarketCap(dossier?.marketCapCr),
    callLabel: formatCallLabel(rawQuarter, isPresOnly),
    callDate,
    deliveryVerdict,
    deliveryTone,
    trustScoreText,
    trustTone,
    callTone,
    callToneColor,
    auditBadge,
    entityBasis,
    generatedOn: formatGeneratedTimestamp(audit.generated_at),
    providerNote,
  };
}

function buildReportSections(
  audit: AiConcallAuditResult,
  dossier?: ChartFundamentalDossier | null,
): ReportSection[] {
  const sections: ReportSection[] = [];

  // 1. Key Takeaways (rich lead + tone-coded highlights) or legacy Highlights
  if (Array.isArray(audit.key_takeaways) && audit.key_takeaways.length > 0) {
    sections.push({
      id: 'takeaways',
      title: 'Key Takeaways',
      icon: 'zap',
      accent: COLORS.primaryBright,
      kind: 'takeaways',
      payload: audit.key_takeaways,
    });
  } else if (Array.isArray(audit.transcript_highlights) && audit.transcript_highlights.length > 0) {
    sections.push({
      id: 'highlights',
      title: 'Highlights',
      icon: 'check',
      accent: COLORS.primaryBright,
      kind: 'bullets',
      payload: audit.transcript_highlights.map((x) => safeText(x)).filter(Boolean),
    });
  }

  // 2. Concall Delivery Assessment & Promise vs Delivery (strictly separated from deterministic Trust Score)
  const deliveryVerdict = safeText(audit.concall_delivery_verdict || audit.credibility_verdict || '');
  const deliveryRationale = safeText(audit.concall_delivery_rationale || audit.credibility_rationale || '');
  if (deliveryVerdict || deliveryRationale) {
    sections.push({
      id: 'credibility',
      title: 'Concall Delivery Assessment',
      icon: 'shield',
      accent: deliveryVerdict.toLowerCase().includes('high')
        ? COLORS.green
        : deliveryVerdict.toLowerCase().includes('slip')
          ? COLORS.red
          : COLORS.amber,
      kind: 'credibility',
      payload: {
        verdict: deliveryVerdict || 'Unverifiable (Single Quarter)',
        rationale: deliveryRationale,
      },
    });
  }

  if (Array.isArray(audit.promise_vs_delivery) && audit.promise_vs_delivery.length > 0) {
    sections.push({
      id: 'pvd',
      title: 'Promise vs Delivery',
      icon: 'scale',
      accent: COLORS.primaryBright,
      kind: 'pvd',
      payload: audit.promise_vs_delivery,
    });
  }

  // 3. Sector-Adapted Thematic Sections (preferred v2) or legacy Topic Chapters
  if (Array.isArray(audit.thematic_sections) && audit.thematic_sections.length > 0) {
    audit.thematic_sections.forEach((sec, idx) => {
      if (!sec || !Array.isArray(sec.bullets) || sec.bullets.length === 0) return;
      const tLow = String(sec.title || '').toLowerCase();
      const chAccent =
        tLow.includes('margin') || tLow.includes('profit') || tLow.includes('risk') || tLow.includes('q&a')
          ? COLORS.amber
          : tLow.includes('demand') || tLow.includes('capacity') || tLow.includes('growth') || tLow.includes('store') || tLow.includes('retail')
            ? COLORS.green
            : COLORS.primaryBright;
      const chIcon: SectionIconKind =
        tLow.includes('margin') || tLow.includes('profit')
          ? 'chart'
          : tLow.includes('demand')
            ? 'trend'
            : tLow.includes('capacity') || tLow.includes('store') || tLow.includes('manufactur')
              ? 'building'
              : tLow.includes('risk') || tLow.includes('q&a')
                ? 'alert'
                : 'mic';
      sections.push({
        id: `theme-${idx + 1}`,
        title: safeText(sec.title) || `Section ${idx + 1}`,
        icon: chIcon,
        accent: chAccent,
        kind: 'thematicSection',
        payload: sec,
      });
    });
  } else if (Array.isArray(audit.topic_chapters) && audit.topic_chapters.length > 0) {
    audit.topic_chapters.forEach((ch, idx) => {
      if (!ch || !Array.isArray(ch.bullets) || ch.bullets.length === 0) return;
      const tLow = String(ch.title || '').toLowerCase();
      const chAccent =
        tLow.includes('margin') || tLow.includes('profit') || tLow.includes('risk') || tLow.includes('q&a')
          ? COLORS.amber
          : tLow.includes('demand') || tLow.includes('capacity') || tLow.includes('growth')
            ? COLORS.green
            : COLORS.primaryBright;
      const chIcon: SectionIconKind =
        tLow.includes('margin') || tLow.includes('profit')
          ? 'chart'
          : tLow.includes('demand')
            ? 'trend'
            : tLow.includes('capacity')
              ? 'building'
              : tLow.includes('risk') || tLow.includes('q&a')
                ? 'alert'
                : 'mic';
      sections.push({
        id: `chapter-${idx + 1}`,
        title: safeText(ch.title) || `Chapter ${idx + 1}`,
        icon: chIcon,
        accent: chAccent,
        kind: 'chapter',
        payload: ch,
      });
    });
  }

  // 4. Structured Guidance & Commitments Table (hide vs Q-1 boilerplate outside 2-quarter mode)
  if (Array.isArray(audit.guidance_commitments) && audit.guidance_commitments.length > 0) {
    const isTwoQuarter = audit.audit_mode === '2-quarter-transcript';
    const cleanedGuidance = audit.guidance_commitments.map((g) => ({
      ...g,
      audit_vs_q1: isTwoQuarter ? g.audit_vs_q1 : undefined,
      status: !isTwoQuarter && String(g.status || '').toLowerCase() === 'reiterated' ? 'New' : g.status,
    }));
    sections.push({
      id: 'guidance-commitments',
      title: 'Guidance & Commitments',
      icon: 'check',
      accent: COLORS.primaryBright,
      kind: 'guidanceTable',
      payload: cleanedGuidance,
    });
  }

  // 5. Compact 3-Column Operating Key Metrics Table
  if (Array.isArray(audit.key_metrics) && audit.key_metrics.length > 0) {
    sections.push({
      id: 'key-metrics',
      title: 'Key Operating Metrics',
      icon: 'chart',
      accent: COLORS.cyan,
      kind: 'metricsTable',
      payload: audit.key_metrics,
    });
  }

  // Note: redundant "Latest Call Commentary" section intentionally removed; call_tone lives in the cover header bar.

  // 6. Flags, Risks & Challenges (structured v2 with severity + page_ref, or legacy string bullets)
  if (Array.isArray(audit.flags_risks) && audit.flags_risks.length > 0) {
    sections.push({
      id: 'risks',
      title: 'Flags, Risks & Challenges',
      icon: 'alert',
      accent: COLORS.red,
      kind: 'flagsRisks',
      payload: audit.flags_risks,
    });
  } else if (Array.isArray(audit.key_risks) && audit.key_risks.length > 0) {
    sections.push({
      id: 'risks',
      title: 'Flags, Risks & Challenges',
      icon: 'alert',
      accent: COLORS.red,
      kind: 'bullets',
      payload: audit.key_risks.map((x) => safeText(x)).filter(Boolean),
    });
  }

  // 7. Hard Financials Snapshot (last 4-6 quarters)
  const quarters = (Array.isArray(dossier?.quarters8) && dossier!.quarters8!.length >= 4
    ? dossier!.quarters8!
    : dossier?.quarters || []
  ).slice(0, 6);
  if (quarters.length > 0) {
    sections.push({
      id: 'financials',
      title: 'Financials Snapshot',
      icon: 'chart',
      accent: COLORS.primaryBright,
      kind: 'financials',
      payload: quarters,
    });
  }

  const prof = audit.company_profile || dossier?.companyProfile || null;
  const aboutSummary = safeText(prof?.summary || dossier?.description || '');
  const hasProfileDetails = Boolean(
    aboutSummary || prof?.segments || prof?.products || prof?.background || prof?.markets,
  );
  if (hasProfileDetails) {
    sections.push({
      id: 'profile',
      title: 'Company Profile',
      icon: 'building',
      accent: COLORS.primary,
      kind: 'profile',
      payload: {
        breadcrumb: (() => {
          const mac = safeText(dossier?.macro);
          const sec = safeText(dossier?.sector);
          const rawInd = safeText(dossier?.industry);
          const mismatch = /packaged software|internet software|software -/i.test(rawInd)
            && /logistics|transport|courier|retail|auto|motor|vehicle|pharma|hospital|bank|financ|manufactur|consumer|textile|steel|cement|power|energy|infra/i.test(`${mac} ${sec}`);
          return [mac, sec, mismatch ? '' : rawInd]
            .filter(Boolean)
            .filter((v, i, a) => a.findIndex((t) => t.toLowerCase() === v.toLowerCase()) === i)
            .join('  >  ');
        })(),
        summary: aboutSummary,
        rows: [
          { label: 'Segments', value: safeText(prof?.segments) },
          { label: 'Products', value: safeText(prof?.products) },
          { label: 'Background', value: safeText(prof?.background) },
          { label: 'Markets', value: safeText(prof?.markets) },
        ].filter((r) => r.value),
      },
    });
  }

  if (Array.isArray(dossier?.quarterlyHighlights) && dossier!.quarterlyHighlights.length > 0) {
    sections.push({
      id: 'triggers',
      title: 'Quarterly Triggers',
      icon: 'zap',
      accent: COLORS.primaryBright,
      kind: 'triggers',
      payload: dossier!.quarterlyHighlights.slice(0, 8),
    });
  }

  // 8. Standalone Speaker Quotes — skip entirely for presentation-only runs or when all quotes already sit inside thematic sections
  const isPresOnly = audit.audit_mode === 'presentation-only';
  const sectionQuoteSet = new Set([
    ...(audit.thematic_sections || [])
      .map((sec) => safeText(sec?.pull_quote?.verbatim_quote).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60))
      .filter(Boolean),
    ...(audit.topic_chapters || [])
      .map((ch) => safeText(ch?.quote?.quote).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60))
      .filter(Boolean),
  ]);
  if (!isPresOnly && Array.isArray(audit.speaker_quotes) && audit.speaker_quotes.length > 0) {
    const distinctQuotes = audit.speaker_quotes.filter((q) => {
      const k = safeText(q?.quote).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
      return k && !sectionQuoteSet.has(k);
    });
    if (distinctQuotes.length > 0) {
      sections.push({
        id: 'evidence',
        title: 'Speaker Quotes & Evidence',
        icon: 'quote',
        accent: COLORS.primary,
        kind: 'speakerQuotes',
        payload: distinctQuotes,
      });
    }
  }

  if (dossier?.trust && Array.isArray(dossier.trust.factors) && dossier.trust.factors.length > 0) {
    sections.push({
      id: 'trust',
      title: 'Management Trust Audit',
      icon: 'shield',
      accent:
        dossier.trust.tierTone === 'high'
          ? COLORS.green
          : dossier.trust.tierTone === 'caution'
            ? COLORS.red
            : COLORS.amber,
      kind: 'trust',
      payload: dossier.trust,
    });
  }

  if (Array.isArray(audit.sources_read) && audit.sources_read.length > 0) {
    sections.push({
      id: 'sources',
      title: 'Source Documents',
      icon: 'file',
      accent: COLORS.muted,
      kind: 'sources',
      payload: audit.sources_read,
    });
  }

  return sections;
}

// ==================== VECTOR ICON PRIMITIVES ====================

let cachedAppLogoBuffer: Buffer | null | undefined;

function getAppLogoBuffer(): Buffer | null {
  if (cachedAppLogoBuffer !== undefined) return cachedAppLogoBuffer;
  try {
    const logoPath = path.join(process.cwd(), 'static', 'img', 'icons', 'app-icon.png');
    if (fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      // Verify genuine PNG signature before handing to PDFKit
      if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        cachedAppLogoBuffer = buf;
        return buf;
      }
    }
  } catch {
    // Fall back to vector mark if asset cannot be read
  }
  cachedAppLogoBuffer = null;
  return null;
}

function drawLogoMark(doc: Doc, x: number, y: number, size: number, darkBg = true): void {
  const logoBuf = getAppLogoBuffer();
  const radius = size * 0.22;

  if (logoBuf) {
    doc.save();
    doc.roundedRect(x, y, size, size, radius).clip();
    // Slight zoom crops the outer dark halo inside app-icon.png so the bull badge fills edge-to-edge
    const zoom = 1.28;
    const drawSize = size * zoom;
    const offset = (drawSize - size) / 2;
    doc.image(logoBuf, x - offset, y - offset, { width: drawSize, height: drawSize });
    doc.restore();

    doc.save();
    doc
      .roundedRect(x, y, size, size, radius)
      .lineWidth(0.75)
      .strokeColor(darkBg ? COLORS.primary : COLORS.border)
      .strokeOpacity(darkBg ? 0.65 : 0.9)
      .stroke();
    doc.restore();
    return;
  }

  doc.save();
  doc.roundedRect(x, y, size, size, radius);
  doc.fillColor('#181E26').fill();
  doc
    .roundedRect(x, y, size, size, radius)
    .lineWidth(0.75)
    .strokeColor(COLORS.primary)
    .strokeOpacity(0.75)
    .stroke();
  doc.strokeOpacity(1);

  const pad = size * 0.22;
  const inner = size - pad * 2;
  const barW = inner * 0.22;
  const gap = inner * 0.17;
  const base = y + size - pad;
  doc.fillColor('#FF8C00').rect(x + pad, base - inner * 0.36, barW, inner * 0.36).fill();
  doc.fillColor('#FFA726').rect(x + pad + barW + gap, base - inner * 0.62, barW, inner * 0.62).fill();
  doc.fillColor('#F8FAFC').rect(x + pad + (barW + gap) * 2, base - inner * 0.92, barW, inner * 0.92).fill();
  doc.restore();
}

function drawSparkle(doc: Doc, cx: number, cy: number, r: number, color: string): void {
  doc.save();
  const k = r * 0.26;
  doc
    .moveTo(cx, cy - r)
    .quadraticCurveTo(cx + k, cy - k, cx + r, cy)
    .quadraticCurveTo(cx + k, cy + k, cx, cy + r)
    .quadraticCurveTo(cx - k, cy + k, cx - r, cy)
    .quadraticCurveTo(cx - k, cy - k, cx, cy - r)
    .closePath()
    .fillColor(color)
    .fill();
  doc.restore();
}

function drawSectionBadge(doc: Doc, cx: number, cy: number, kind: SectionIconKind, color: string): void {
  doc.save();
  // Terminal dark circular icon badge
  doc.circle(cx, cy, 10.5).fillAndStroke('#0B0D10', COLORS.border);
  doc.lineWidth(1.25).strokeColor(color).lineCap('round').lineJoin('round');

  switch (kind) {
    case 'check':
      doc.moveTo(cx - 4, cy + 0.3).lineTo(cx - 1.2, cy + 3.2).lineTo(cx + 4.2, cy - 2.6).stroke();
      break;
    case 'alert':
      doc.circle(cx, cy, 5).stroke();
      doc.moveTo(cx, cy - 2.4).lineTo(cx, cy + 0.6).stroke();
      doc.circle(cx, cy + 2.6, 0.7).fillColor(color).fill();
      break;
    case 'shield':
      doc
        .moveTo(cx, cy - 5)
        .lineTo(cx + 4.2, cy - 3.2)
        .lineTo(cx + 3.6, cy + 1.4)
        .quadraticCurveTo(cx + 2, cy + 4.2, cx, cy + 5.1)
        .quadraticCurveTo(cx - 2, cy + 4.2, cx - 3.6, cy + 1.4)
        .lineTo(cx - 4.2, cy - 3.2)
        .closePath()
        .stroke();
      break;
    case 'scale':
      doc.moveTo(cx - 4.5, cy - 1.5).lineTo(cx + 4.5, cy - 1.5).stroke();
      doc.moveTo(cx, cy - 4.2).lineTo(cx, cy + 4.2).stroke();
      doc.moveTo(cx - 2.6, cy + 4.2).lineTo(cx + 2.6, cy + 4.2).stroke();
      doc.moveTo(cx - 4.2, cy - 1.5).lineTo(cx - 5.2, cy + 1.5).lineTo(cx - 2.4, cy + 1.5).closePath().stroke();
      doc.moveTo(cx + 4.2, cy - 1.5).lineTo(cx + 2.4, cy + 1.5).lineTo(cx + 5.2, cy + 1.5).closePath().stroke();
      break;
    case 'trend':
      doc.moveTo(cx - 4.5, cy + 2.8).lineTo(cx - 1.2, cy - 0.5).lineTo(cx + 1.2, cy + 1.4).lineTo(cx + 4.5, cy - 2.8).stroke();
      doc.moveTo(cx + 1.8, cy - 2.8).lineTo(cx + 4.5, cy - 2.8).lineTo(cx + 4.5, cy - 0.1).stroke();
      break;
    case 'mic':
      doc.roundedRect(cx - 2, cy - 4.6, 4, 5.8, 2).stroke();
      doc.moveTo(cx - 4.2, cy - 0.5).bezierCurveTo(cx - 4.2, cy + 3.8, cx + 4.2, cy + 3.8, cx + 4.2, cy - 0.5).stroke();
      doc.moveTo(cx, cy + 2.9).lineTo(cx, cy + 4.8).stroke();
      break;
    case 'chart':
      doc.moveTo(cx - 4.6, cy + 4).lineTo(cx + 4.6, cy + 4).stroke();
      doc.fillColor(color);
      doc.rect(cx - 3.6, cy + 0.4, 1.8, 3.2).fill();
      doc.rect(cx - 0.9, cy - 2.2, 1.8, 5.8).fill();
      doc.rect(cx + 1.8, cy - 4.2, 1.8, 7.8).fill();
      break;
    case 'building':
      doc.rect(cx - 3.8, cy - 4.2, 7.6, 8.6).stroke();
      doc.fillColor(color);
      doc.rect(cx - 2, cy - 2.5, 1.3, 1.3).fill();
      doc.rect(cx + 0.7, cy - 2.5, 1.3, 1.3).fill();
      doc.rect(cx - 2, cy - 0.2, 1.3, 1.3).fill();
      doc.rect(cx + 0.7, cy - 0.2, 1.3, 1.3).fill();
      break;
    case 'zap':
      doc.moveTo(cx + 0.8, cy - 4.8).lineTo(cx - 3.4, cy + 0.5).lineTo(cx + 0.1, cy + 0.5).lineTo(cx - 0.8, cy + 4.8).lineTo(cx + 3.4, cy - 0.5).lineTo(cx - 0.1, cy - 0.5).closePath().stroke();
      break;
    case 'quote':
      doc.font('Helvetica-Bold').fontSize(12).fillColor(color).text('"', cx - 3.2, cy - 5.2, { lineBreak: false });
      break;
    case 'file':
    default:
      doc.rect(cx - 3.5, cy - 4.6, 7, 9.2).stroke();
      doc.moveTo(cx - 1.8, cy - 1.4).lineTo(cx + 1.8, cy - 1.4).stroke();
      doc.moveTo(cx - 1.8, cy + 1.2).lineTo(cx + 1.8, cy + 1.2).stroke();
      break;
  }

  doc.restore();
}

// ==================== COVER, RUNNING HEADER & FOOTER ====================

function drawCoverBanner(doc: Doc, meta: HeaderMeta): number {
  const bannerH = 196;

  // Obsidian terminal masthead with Bloomberg amber accent rules
  doc.save();
  const grad = doc.linearGradient(0, 0, PAGE_W, bannerH);
  grad.stop(0, COLORS.navyDark);
  grad.stop(0.6, COLORS.navyMid);
  grad.stop(1, COLORS.navyDeep);
  doc.rect(0, 0, PAGE_W, bannerH).fill(grad);
  doc.rect(0, 0, PAGE_W, 3).fill(COLORS.primary);
  doc.rect(0, bannerH - 2, PAGE_W, 2).fill(COLORS.primary);

  // Subtle ambient amber corner glow
  doc.save();
  doc.fillColor('#FF8C00').fillOpacity(0.05);
  doc.circle(PAGE_W - 60, 26, 150).fill();
  doc.restore();

  // Top row: Brand logo + Generated timestamp
  drawLogoMark(doc, MARGIN_X, 22, 32, true);
  doc
    .font('Courier-Bold')
    .fontSize(13.5)
    .fillColor(COLORS.primary)
    .text('MOMENTUMSCAN', MARGIN_X + 41, 31, { continued: true, characterSpacing: 0.6 })
    .font('Courier')
    .fontSize(10.5)
    .fillColor(COLORS.subtle)
    .text('  |  CNCL', { lineBreak: false });

  doc
    .font('Courier')
    .fontSize(7)
    .fillColor(COLORS.muted)
    .text('GENERATED', PAGE_W - MARGIN_X - 180, 26, { width: 180, align: 'right', lineBreak: false });
  doc
    .font('Courier-Bold')
    .fontSize(8.2)
    .fillColor(COLORS.white)
    .text(meta.generatedOn.toUpperCase(), PAGE_W - MARGIN_X - 180, 38, { width: 180, align: 'right', lineBreak: false });

  // Kicker: Amber square + dynamic honest audit badge + right-aligned call_tone pill
  doc.rect(MARGIN_X, 78, 7, 7).fill(COLORS.primary);
  doc
    .font('Courier-Bold')
    .fontSize(7.6)
    .fillColor(COLORS.primaryBright)
    .text(meta.auditBadge, MARGIN_X + 14, 77.5, {
      width: CONTENT_W - 155,
      characterSpacing: 0.9,
      lineBreak: false,
      ellipsis: true,
    });
  drawStatusBadge(doc, `TONE: ${meta.callTone.toUpperCase()}`, PAGE_W - MARGIN_X, 73.5, meta.callToneColor);

  // Main Company Title (auto-shrink if long)
  const titleText = meta.companyName;
  let titleSize = 24;
  doc.font('Helvetica-Bold').fontSize(titleSize);
  if (doc.widthOfString(titleText) > CONTENT_W - 10) titleSize = 20;
  doc.font('Helvetica-Bold').fontSize(titleSize);
  if (doc.widthOfString(titleText) > CONTENT_W - 10) titleSize = 17;
  doc
    .font('Helvetica-Bold')
    .fontSize(titleSize)
    .fillColor(COLORS.white)
    .text(titleText, MARGIN_X, 96, { width: CONTENT_W, lineBreak: false, ellipsis: true });

  // Ticker subtitle clean inline terminal line (auto-shrink so full page count never clips)
  const subLine = `${meta.symbol} IN  |  ${meta.callLabel} (${meta.callDate})  |  ${meta.providerNote}`;
  let subSize = 7.4;
  doc.font('Courier').fontSize(subSize);
  if (doc.widthOfString(subLine) > CONTENT_W) subSize = 6.7;
  doc.font('Courier').fontSize(subSize);
  if (doc.widthOfString(subLine) > CONTENT_W) subSize = 6.1;
  doc
    .font('Courier')
    .fontSize(subSize)
    .fillColor(COLORS.coverLabel)
    .text(subLine, MARGIN_X, 126, { width: CONTENT_W, lineBreak: false, ellipsis: true });

  // Subtle horizontal divider rule
  doc
    .strokeColor(COLORS.navyRule)
    .lineWidth(0.75)
    .moveTo(MARGIN_X, 144)
    .lineTo(PAGE_W - MARGIN_X, 144)
    .stroke();

  // 4-Column metadata strip with TWO distinct credibility badges: CONCALL DELIVERY & TRUST SCORE
  const toneHex = (t: 'green' | 'amber' | 'red' | 'blue') =>
    t === 'green' ? COLORS.green : t === 'red' ? COLORS.red : t === 'blue' ? COLORS.cyan : COLORS.primaryBright;
  const cols = [
    { label: 'MARKET CAP', value: meta.marketCapText, color: COLORS.white, w: CONTENT_W * 0.22 },
    { label: 'CALL / BASIS', value: `${meta.callLabel} (${meta.entityBasis.slice(0, 6)})`, color: COLORS.white, w: CONTENT_W * 0.25 },
    { label: 'CONCALL DELIVERY', value: meta.deliveryVerdict, color: toneHex(meta.deliveryTone), w: CONTENT_W * 0.31 },
    { label: 'TRUST SCORE', value: meta.trustScoreText, color: toneHex(meta.trustTone), w: CONTENT_W * 0.22 },
  ];

  let cx = MARGIN_X;
  cols.forEach((col, idx) => {
    if (idx > 0) {
      doc
        .strokeColor(COLORS.navyRule)
        .lineWidth(0.75)
        .moveTo(cx, 155)
        .lineTo(cx, 182)
        .stroke();
    }
    const padL = idx === 0 ? 0 : 12;
    doc
      .font('Courier-Bold')
      .fontSize(6.4)
      .fillColor(COLORS.muted)
      .text(col.label, cx + padL, 156, {
        width: col.w - padL - 6,
        characterSpacing: 0.5,
        lineBreak: false,
      });
    let valSize = 9.4;
    doc.font('Courier-Bold').fontSize(valSize);
    if (doc.widthOfString(col.value) > col.w - padL - 8) valSize = 8.1;
    doc.font('Courier-Bold').fontSize(valSize);
    if (doc.widthOfString(col.value) > col.w - padL - 8) valSize = 7.2;
    doc
      .font('Courier-Bold')
      .fontSize(valSize)
      .fillColor(col.color)
      .text(col.value, cx + padL, 169, {
        width: col.w - padL - 6,
        lineBreak: false,
        ellipsis: true,
      });
    cx += col.w;
  });

  doc.restore();
  return bannerH;
}

function drawInnerPageHeader(doc: Doc, meta: HeaderMeta): void {
  doc.save();
  doc.rect(0, 0, PAGE_W, 2).fill(COLORS.primary);
  drawLogoMark(doc, MARGIN_X, 14, 21, true);
  doc
    .font('Courier-Bold')
    .fontSize(8.5)
    .fillColor(COLORS.primary)
    .text('MOMENTUMSCAN', MARGIN_X + 27, 21, { continued: true })
    .font('Courier')
    .fillColor(COLORS.muted)
    .text('  |  CNCL  AI CONCALL AUDIT', { lineBreak: false });

  doc
    .font('Courier-Bold')
    .fontSize(7.8)
    .fillColor(COLORS.white)
    .text(`${meta.symbol} IN`, PAGE_W - MARGIN_X - 240, 21, {
      width: 155,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });
  doc
    .font('Courier')
    .fontSize(7.6)
    .fillColor(COLORS.muted)
    .text(meta.callLabel, PAGE_W - MARGIN_X - 80, 21, {
      width: 80,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });

  doc
    .strokeColor(COLORS.border)
    .lineWidth(0.7)
    .moveTo(MARGIN_X, 43)
    .lineTo(PAGE_W - MARGIN_X, 43)
    .stroke();
  doc.restore();
}

function drawPageFooter(doc: Doc, pageNum: number, totalPages: number): void {
  const yLine = PAGE_H - 36;
  doc.save();
  doc
    .strokeColor(COLORS.border)
    .lineWidth(0.7)
    .moveTo(MARGIN_X, yLine)
    .lineTo(PAGE_W - MARGIN_X, yLine)
    .stroke();

  const year = new Date().getFullYear();
  doc
    .font('Courier')
    .fontSize(6.6)
    .fillColor(COLORS.subtle)
    .text(
      `MOMENTUMSCAN TERMINAL  |  (c) ${year}  |  AI-GENERATED RESEARCH AID - VERIFY WITH EXCHANGE FILINGS`,
      MARGIN_X,
      yLine + 10,
      { width: CONTENT_W - 85, lineBreak: false },
    );

  doc
    .font('Courier-Bold')
    .fontSize(7.2)
    .fillColor(COLORS.primaryBright)
    .text(`PG ${pageNum} / ${totalPages}`, PAGE_W - MARGIN_X - 80, yLine + 9.5, {
      width: 80,
      align: 'right',
      lineBreak: false,
    });
  doc.restore();
}

// ==================== SUMMARY & TABLE OF CONTENTS ====================

function drawSummaryCard(doc: Doc, summaryText: string, y: number, dryRun: boolean): number {
  const padX = 18;
  const padY = 14;
  const textW = CONTENT_W - padX * 2 - 4;
  doc.font('Helvetica').fontSize(9.5);
  const textH = doc.heightOfString(summaryText, { width: textW, lineGap: 3.2 });
  const cardH = padY + 18 + textH + padY;

  if (!dryRun) {
    doc.save();
    doc.roundedRect(MARGIN_X, y, CONTENT_W, cardH, 2.5).fillAndStroke(COLORS.iceBg, COLORS.border);
    // Crisp Bloomberg amber left accent bar
    doc.rect(MARGIN_X, y, 3, cardH).fill(COLORS.primary);
    doc
      .font('Courier-Bold')
      .fontSize(7.4)
      .fillColor(COLORS.primaryBright)
      .text('EXECUTIVE SUMMARY', MARGIN_X + padX, y + padY + 0.5, {
        characterSpacing: 0.9,
        lineBreak: false,
      });
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(COLORS.ink)
      .text(summaryText, MARGIN_X + padX, y + padY + 18, {
        width: textW,
        lineGap: 3.2,
      });
    doc.restore();
  }

  return y + cardH;
}

function drawTableOfContents(
  doc: Doc,
  sections: ReportSection[],
  pageMap: Record<string, number>,
  y: number,
  dryRun: boolean,
): number {
  const headerH = 20;
  const rowH = 19;
  const colGap = 24;
  const colW = (CONTENT_W - colGap) / 2;
  const perCol = Math.ceil(sections.length / 2);
  const totalH = headerH + perCol * rowH + 6;

  if (!dryRun) {
    doc.save();
    doc
      .font('Courier-Bold')
      .fontSize(7.4)
      .fillColor(COLORS.primaryBright)
      .text('INSIDE THIS REPORT', MARGIN_X, y, { characterSpacing: 0.9, lineBreak: false });

    sections.forEach((sec, idx) => {
      const col = idx < perCol ? 0 : 1;
      const row = col === 0 ? idx : idx - perCol;
      const rx = MARGIN_X + col * (colW + colGap);
      const ry = y + headerH + row * rowH;
      const numStr = String(idx + 1).padStart(2, '0');
      const pgStr = String(pageMap[sec.id] || 1);

      doc
        .font('Courier-Bold')
        .fontSize(8)
        .fillColor(COLORS.primary)
        .text(numStr, rx, ry, { width: 18, lineBreak: false });

      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(COLORS.body)
        .text(sec.title, rx + 21, ry, { width: colW - 44, lineBreak: false, ellipsis: true });

      doc
        .font('Courier-Bold')
        .fontSize(7.8)
        .fillColor(COLORS.muted)
        .text(pgStr, rx + colW - 22, ry, { width: 22, align: 'right', lineBreak: false });

      // Subtle hairline under row
      doc
        .strokeColor(COLORS.divider)
        .lineWidth(0.6)
        .moveTo(rx, ry + rowH - 5)
        .lineTo(rx + colW, ry + rowH - 5)
        .stroke();
    });
    doc.restore();
  }

  return y + totalH;
}

// ==================== PAGINATION & SECTION CARD HELPERS ====================

function startNewPage(cur: LayoutCursor): void {
  cur.page += 1;
  cur.y = CONTENT_TOP_INNER;
  if (!cur.dryRun) {
    cur.doc.addPage({ size: 'A4', margin: 0 });
    cur.doc.rect(0, 0, PAGE_W, PAGE_H).fill(COLORS.bg);
    drawInnerPageHeader(cur.doc, cur.meta);
  }
}

function drawCardHeader(
  cur: LayoutCursor,
  title: string,
  icon: SectionIconKind,
  accent: string,
  x: number,
  y: number,
  w: number,
  cont = false,
): number {
  const hdrH = 34;
  if (!cur.dryRun) {
    const doc = cur.doc;
    doc.save();
    // Sharp terminal card header bar
    doc.rect(x, y, w, hdrH).fill(COLORS.iceHeader);
    doc.rect(x, y, w, 1.8).fill(COLORS.primary);
    doc
      .strokeColor(COLORS.border)
      .lineWidth(0.65)
      .moveTo(x, y + hdrH)
      .lineTo(x + w, y + hdrH)
      .stroke();
    drawSectionBadge(doc, x + 19, y + hdrH / 2 + 0.5, icon, accent);
    doc
      .font('Courier-Bold')
      .fontSize(9.4)
      .fillColor(COLORS.white)
      .text((cont ? `${title} (cont.)` : title).toUpperCase(), x + 36, y + 12.5, {
        width: w - 48,
        characterSpacing: 0.4,
        lineBreak: false,
        ellipsis: true,
      });
    doc.restore();
  }
  return hdrH;
}

function strokeCardFrame(cur: LayoutCursor, x: number, topY: number, w: number, h: number): void {
  if (cur.dryRun || h <= 0) return;
  cur.doc.save();
  cur.doc.rect(x, topY, w, h).lineWidth(0.75).strokeColor(COLORS.border).stroke();
  cur.doc.restore();
}

interface CardRow {
  height: number;
  draw: (doc: Doc, x: number, y: number, w: number) => void;
}

/**
 * Render a bordered section card composed of rows with automatic page splitting
 * (prevents orphaned card headers and draws crisp frames on each page segment).
 */
function renderCardWithRows(
  cur: LayoutCursor,
  sec: ReportSection,
  rows: CardRow[],
  onStart?: (pageNum: number) => void,
): void {
  const hdrH = 34;
  const bottomPad = 6;
  const firstRowH = rows[0]?.height || 26;
  const totalCardH = hdrH + rows.reduce((s, r) => s + r.height, 0) + bottomPad;
  const minKeepH = rows.length <= 4 && totalCardH <= 260 ? totalCardH : hdrH + firstRowH + (rows[1]?.height || 0) + bottomPad;

  // Keep compact cards (<=4 rows) together and avoid 1-row orphan splits at page boundaries
  if (cur.y > CONTENT_TOP_INNER + 4 && cur.y + minKeepH > CONTENT_BOTTOM) {
    startNewPage(cur);
  } else if (cur.y + hdrH + firstRowH + bottomPad > CONTENT_BOTTOM) {
    startNewPage(cur);
  }
  if (onStart) onStart(cur.page);

  let cardTopY = cur.y;
  let isCont = false;
  cur.y += drawCardHeader(cur, sec.title, sec.icon, sec.accent, MARGIN_X, cardTopY, CONTENT_W, false);

  rows.forEach((row, idx) => {
    const need = row.height + (idx === rows.length - 1 ? bottomPad : 0);
    if (cur.y + need > CONTENT_BOTTOM) {
      // Fill tail gap + close current card frame cleanly before breaking page
      if (!cur.dryRun) cur.doc.rect(MARGIN_X, cur.y, CONTENT_W, 2).fill(COLORS.card);
      strokeCardFrame(cur, MARGIN_X, cardTopY, CONTENT_W, cur.y - cardTopY + 2);
      startNewPage(cur);
      isCont = true;
      cardTopY = cur.y;
      cur.y += drawCardHeader(cur, sec.title, sec.icon, sec.accent, MARGIN_X, cardTopY, CONTENT_W, isCont);
    }

    if (!cur.dryRun) {
      cur.doc.rect(MARGIN_X, cur.y, CONTENT_W, row.height).fill(COLORS.card);
      row.draw(cur.doc, MARGIN_X, cur.y, CONTENT_W);
      if (idx < rows.length - 1) {
        cur.doc
          .save()
          .strokeColor(COLORS.divider)
          .lineWidth(0.6)
          .moveTo(MARGIN_X + 14, cur.y + row.height)
          .lineTo(MARGIN_X + CONTENT_W - 14, cur.y + row.height)
          .stroke()
          .restore();
      }
    }
    cur.y += row.height;
  });

  if (!cur.dryRun) cur.doc.rect(MARGIN_X, cur.y, CONTENT_W, bottomPad).fill(COLORS.card);
  cur.y += bottomPad;
  strokeCardFrame(cur, MARGIN_X, cardTopY, CONTENT_W, cur.y - cardTopY);
  cur.y += 9; // Gap before next card
}

function buildBulletRows(doc: Doc, items: string[], dotColor: string): CardRow[] {
  const padX = 16;
  const textX = padX + 14;
  const textW = CONTENT_W - textX - padX;
  return items.map((text) => {
    doc.font('Helvetica').fontSize(8.8);
    const th = doc.heightOfString(text, { width: textW, lineGap: 2.5 });
    const h = Math.max(28, th + 16);
    return {
      height: h,
      draw: (d, x, y) => {
        d.save();
        d.circle(x + padX + 3, y + 12.5, 2.3).fill(dotColor);
        d.font('Helvetica')
          .fontSize(8.8)
          .fillColor(COLORS.body)
          .text(text, x + textX, y + 8.2, { width: textW, lineGap: 2.5 });
        d.restore();
      },
    };
  });
}

function drawStatusBadge(
  doc: Doc,
  text: string,
  rightX: number,
  y: number,
  tone: 'green' | 'amber' | 'red' | 'blue',
): void {
  const fg =
    tone === 'green' ? COLORS.green : tone === 'amber' ? COLORS.amber : tone === 'red' ? COLORS.red : COLORS.cyan;
  const bg =
    tone === 'green' ? COLORS.greenBg : tone === 'amber' ? COLORS.amberBg : tone === 'red' ? COLORS.redBg : COLORS.blueBg;
  doc.save();
  doc.font('Courier-Bold').fontSize(6.6);
  const bw = Math.max(48, doc.widthOfString(text) + 12);
  doc.roundedRect(rightX - bw, y, bw, 14, 2).fillAndStroke(bg, fg);
  doc.fillColor(fg).text(text, rightX - bw, y + 4.3, { width: bw, align: 'center', lineBreak: false });
  doc.restore();
}

function renderSection(cur: LayoutCursor, sec: ReportSection, onStart?: (pageNum: number) => void): void {
  const doc = cur.doc;

  if (sec.kind === 'takeaways') {
    const items = sec.payload as ConcallKeyTakeaway[];
    const textW = CONTENT_W - 42;
    const rows: CardRow[] = items.map((t) => {
      const isWatch = Boolean(t.is_watch_item);
      const rawLead = safeText(t.headline || t.title).replace(/[:\s—–-]+$/g, '');
      const lead = isWatch ? '' : rawLead;
      const ref = safeText(t.page_ref);
      let baseDetail = safeText(t.detail);
      if (isWatch && /^what to watch next quarter:\s*/i.test(baseDetail)) {
        const rest = baseDetail.replace(/^what to watch next quarter:\s*/i, '').trim();
        baseDetail = `What to watch next quarter: ${rest}`;
      } else if (isWatch && rawLead && !/^what to watch next quarter$/i.test(rawLead) && !baseDetail.toLowerCase().includes(rawLead.toLowerCase().slice(0, 18))) {
        baseDetail = `What to watch next quarter: ${rawLead} — ${baseDetail}`;
      }
      const detail = ref && !baseDetail.includes(ref) ? `${baseDetail} [${ref}]` : baseDetail;
      const dotColor = isWatch ? COLORS.amber : t.tone === 'positive' ? COLORS.green : t.tone === 'risk' ? COLORS.red : COLORS.primaryBright;
      const bodyColor = isWatch ? COLORS.primaryBright : t.tone === 'risk' ? '#FECACA' : COLORS.body;
      const fullStr = lead ? `${lead}: ${detail}` : detail;
      doc.font('Helvetica').fontSize(8.5);
      const th = doc.heightOfString(fullStr, { width: textW, lineGap: 2.3 });
      return {
        height: th + 16,
        draw: (d, x, y) => {
          d.save();
          if (isWatch) d.rect(x + 1, y, CONTENT_W - 2, th + 16).fill('#1F190F');
          d.rect(x + 16, y + 10.5, 4, 4).fill(dotColor);
          if (lead) {
            d.font('Helvetica-Bold')
              .fontSize(8.5)
              .fillColor(COLORS.ink)
              .text(`${lead}: `, x + 26, y + 8, { width: textW, lineGap: 2.3, continued: true })
              .font('Helvetica')
              .fillColor(bodyColor)
              .text(detail, { width: textW, lineGap: 2.3 });
          } else {
            d.font(isWatch ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(8.5)
              .fillColor(bodyColor)
              .text(detail, x + 26, y + 8, { width: textW, lineGap: 2.3 });
          }
          d.restore();
        },
      };
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'thematicSection') {
    const ch = sec.payload as ConcallThematicSection;
    const textW = CONTENT_W - 42;
    const rows: CardRow[] = ch.bullets.map((b) => {
      const lead = safeText(b.headline);
      const ref = safeText(b.page_ref);
      const rawDetail = safeText(b.detail);
      const detail = ref && !rawDetail.includes(ref) ? `${rawDetail} [${ref}]` : rawDetail;
      const isRisk = /risk|headwind|pressure|decline|delay|miss|drop|weak|compress/i.test(`${lead} ${rawDetail}`);
      const dotColor = isRisk ? COLORS.red : sec.accent;
      const detailColor = isRisk ? '#FCA5A5' : COLORS.body;
      const fullStr = lead ? `${lead}: ${detail}` : detail;
      doc.font('Helvetica').fontSize(8.4);
      const bh = doc.heightOfString(fullStr, { width: textW, lineGap: 2.2 });
      return {
        height: bh + 13,
        draw: (d, x, y) => {
          d.save();
          d.circle(x + 18, y + 11.5, 2.1).fill(dotColor);
          if (lead) {
            d.font('Helvetica-Bold')
              .fontSize(8.4)
              .fillColor(COLORS.ink)
              .text(`${lead}: `, x + 26, y + 6.5, { width: textW, lineGap: 2.2, continued: true })
              .font('Helvetica')
              .fillColor(detailColor)
              .text(detail, { width: textW, lineGap: 2.2 });
          } else {
            d.font('Helvetica')
              .fontSize(8.4)
              .fillColor(detailColor)
              .text(detail, x + 26, y + 6.5, { width: textW, lineGap: 2.2 });
          }
          d.restore();
        },
      };
    });
    if (ch.pull_quote && ch.pull_quote.verbatim_quote) {
      const qTxt = `"${safeText(ch.pull_quote.verbatim_quote)}"`;
      const spk = [
        safeText(ch.pull_quote.speaker || 'Management'),
        safeText(ch.pull_quote.role),
        safeText(ch.pull_quote.page_ref),
      ]
        .filter(Boolean)
        .join(' · ');
      const qw = CONTENT_W - 52;
      doc.font('Helvetica-Oblique').fontSize(8.1);
      const qh = doc.heightOfString(qTxt, { width: qw, lineGap: 2.1 });
      rows.push({
        height: qh + 26,
        draw: (d, x, y, w) => {
          d.save();
          d.rect(x + 16, y + 5, w - 32, qh + 16).fill(COLORS.iceHeader);
          d.rect(x + 16, y + 5, 2.6, qh + 16).fill(COLORS.primary);
          d.font('Courier-Bold')
            .fontSize(7.1)
            .fillColor(COLORS.primaryBright)
            .text(`${spk}: `, x + 26, y + 10, { width: qw, continued: true, lineGap: 2.1 })
            .font('Helvetica-Oblique')
            .fontSize(8.0)
            .fillColor(COLORS.ink)
            .text(qTxt, { width: qw, lineGap: 2.1 });
          d.restore();
        },
      });
    }
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'flagsRisks') {
    const items = sec.payload as ConcallFlagRisk[];
    const textW = CONTENT_W - 104;
    const rows: CardRow[] = items.map((r) => {
      const head = safeText(r.headline || 'Risk');
      const ref = safeText(r.page_ref);
      const rawDet = safeText(r.detail);
      const detail = ref && !rawDet.includes(ref) ? `${rawDet} [${ref}]` : rawDet;
      const sev = safeText(r.severity || 'Medium').toUpperCase();
      const tone: 'red' | 'amber' | 'blue' =
        sev.includes('HIGH') ? 'red' : sev.includes('LOW') ? 'blue' : 'amber';
      doc.font('Helvetica').fontSize(8.2);
      const dh = detail ? doc.heightOfString(detail, { width: CONTENT_W - 32, lineGap: 2.1 }) : 0;
      const rh = 24 + (dh ? dh + 9 : 4);
      return {
        height: rh,
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(8.6).fillColor(COLORS.ink).text(head, x + 16, y + 8, {
            width: textW,
            lineBreak: false,
            ellipsis: true,
          });
          drawStatusBadge(d, sev, x + w - 16, y + 6.5, tone);
          if (detail) {
            d.font('Helvetica').fontSize(8.2).fillColor(COLORS.body).text(detail, x + 16, y + 23, {
              width: w - 32,
              lineGap: 2.1,
            });
          }
          d.restore();
        },
      };
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'chapter') {
    const ch = sec.payload as ConcallTopicChapter;
    const textW = CONTENT_W - 42;
    const rows: CardRow[] = ch.bullets.map((b) => {
      const lead = safeText(b.lead);
      const detail = safeText(b.detail);
      const dotColor = b.tone === 'positive' ? COLORS.green : b.tone === 'risk' ? COLORS.red : sec.accent;
      const detailColor = b.tone === 'risk' ? '#FCA5A5' : b.tone === 'positive' ? '#D1FAE5' : COLORS.body;
      const fullStr = lead ? `${lead}: ${detail}` : detail;
      doc.font('Helvetica').fontSize(8.4);
      const bh = doc.heightOfString(fullStr, { width: textW, lineGap: 2.2 });
      return {
        height: bh + 13,
        draw: (d, x, y) => {
          d.save();
          d.circle(x + 18, y + 11.5, 2.1).fill(dotColor);
          if (lead) {
            d.font('Helvetica-Bold')
              .fontSize(8.4)
              .fillColor(COLORS.ink)
              .text(`${lead}: `, x + 26, y + 6.5, { width: textW, lineGap: 2.2, continued: true })
              .font('Helvetica')
              .fillColor(detailColor)
              .text(detail, { width: textW, lineGap: 2.2 });
          } else {
            d.font('Helvetica')
              .fontSize(8.4)
              .fillColor(detailColor)
              .text(detail, x + 26, y + 6.5, { width: textW, lineGap: 2.2 });
          }
          d.restore();
        },
      };
    });
    if (ch.quote && ch.quote.quote) {
      const qTxt = `"${safeText(ch.quote.quote)}"`;
      const spk = [safeText(ch.quote.speaker || 'Management'), safeText(ch.quote.role), safeText(ch.quote.page)]
        .filter(Boolean)
        .join(' · ');
      const qw = CONTENT_W - 52;
      doc.font('Helvetica-Oblique').fontSize(8.1);
      const qh = doc.heightOfString(qTxt, { width: qw, lineGap: 2.1 });
      rows.push({
        height: qh + 26,
        draw: (d, x, y, w) => {
          d.save();
          d.rect(x + 16, y + 5, w - 32, qh + 16).fill(COLORS.iceHeader);
          d.rect(x + 16, y + 5, 2.6, qh + 16).fill(COLORS.primary);
          d.font('Courier-Bold')
            .fontSize(7.1)
            .fillColor(COLORS.primaryBright)
            .text(`${spk}: `, x + 26, y + 10, { width: qw, continued: true, lineGap: 2.1 })
            .font('Helvetica-Oblique')
            .fontSize(8.0)
            .fillColor(COLORS.ink)
            .text(qTxt, { width: qw, lineGap: 2.1 });
          d.restore();
        },
      });
    }
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'guidanceTable') {
    const items = sec.payload as ConcallGuidanceRow[];
    const padX = 14;
    const c1 = 128; // Commitment
    const c2 = 222; // Specifics
    const c3 = 82;  // Timeline
    const c4 = CONTENT_W - padX * 2 - c1 - c2 - c3; // Status (~55)
    const rows: CardRow[] = [
      {
        height: 22,
        draw: (d, x, y, w) => {
          d.save();
          d.rect(x + 1, y, w - 2, 22).fill(COLORS.iceHeader);
          const hdrs = [
            { t: 'COMMITMENT', x: x + padX, w: c1, align: 'left' as const },
            { t: 'SPECIFICS', x: x + padX + c1, w: c2, align: 'left' as const },
            { t: 'TIMELINE', x: x + padX + c1 + c2, w: c3, align: 'left' as const },
            { t: 'STATUS', x: x + padX + c1 + c2 + c3, w: c4, align: 'right' as const },
          ];
          hdrs.forEach((h) => {
            d.font('Courier-Bold').fontSize(6.5).fillColor(COLORS.primaryBright).text(h.t, h.x, y + 7.5, {
              width: h.w,
              align: h.align,
              characterSpacing: 0.4,
              lineBreak: false,
            });
          });
          d.restore();
        },
      },
      ...items.map((g, idx) => {
        const comm = safeText(g.commitment);
        const specBase = safeText(g.specifics);
        const auditQ1 = safeText(g.audit_vs_q1);
        const spec = auditQ1 ? `${specBase}\nvs Q-1: ${auditQ1}` : specBase;
        const tl = safeText(g.timeline || 'FY27+');
        const st = safeText(g.status || 'New').toUpperCase();
        const stColor =
          st.includes('RAIS') || st.includes('REIT') || st.includes('TRACK')
            ? COLORS.green
            : st.includes('LOW') || st.includes('DELAY') || st.includes('WATCH')
              ? COLORS.red
              : COLORS.cyan;
        doc.font('Helvetica-Bold').fontSize(7.9);
        const h1 = doc.heightOfString(comm, { width: c1 - 8, lineGap: 1.8 });
        doc.font('Helvetica').fontSize(7.8);
        const h2 = doc.heightOfString(spec, { width: c2 - 8, lineGap: 1.8 });
        doc.font('Courier').fontSize(7.2);
        const h3 = doc.heightOfString(tl, { width: c3 - 6, lineGap: 1.8 });
        const rh = Math.max(24, Math.max(h1, h2, h3) + 15);
        return {
          height: rh,
          draw: (d: Doc, x: number, y: number, w: number) => {
            d.save();
            if (idx % 2 === 1) d.rect(x + 1, y, w - 2, rh).fill(COLORS.rowAlt);
            d.font('Helvetica-Bold').fontSize(7.9).fillColor(COLORS.ink).text(comm, x + padX, y + 6, {
              width: c1 - 8,
              lineGap: 1.8,
            });
            d.font('Helvetica').fontSize(7.8).fillColor(COLORS.body).text(specBase, x + padX + c1, y + 6, {
              width: c2 - 8,
              lineGap: 1.8,
            });
            if (auditQ1) {
              const bh = d.heightOfString(specBase, { width: c2 - 8, lineGap: 1.8 });
              d.font('Helvetica-Oblique').fontSize(7.1).fillColor(COLORS.muted).text(`vs Q-1: ${auditQ1}`, x + padX + c1, y + 6 + bh + 2, {
                width: c2 - 8,
                lineGap: 1.5,
              });
            }
            d.font('Courier').fontSize(7.2).fillColor(COLORS.cyan).text(tl, x + padX + c1 + c2, y + 6.5, {
              width: c3 - 6,
              lineGap: 1.8,
            });
            d.font('Courier-Bold').fontSize(6.5).fillColor(stColor).text(st, x + padX + c1 + c2 + c3, y + 7, {
              width: c4,
              align: 'right',
              lineBreak: false,
            });
            d.restore();
          },
        };
      }),
    ];
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'metricsTable') {
    const items = sec.payload as ConcallMetricRow[];
    const padX = 14;
    const c1 = 158; // Metric
    const c2 = 96;  // Q0 Value (nowrap for short numeric/percentage tokens)
    const c3 = CONTENT_W - padX * 2 - c1 - c2; // YoY / QoQ Context & Ref
    const rows: CardRow[] = [
      {
        height: 22,
        draw: (d, x, y, w) => {
          d.save();
          d.rect(x + 1, y, w - 2, 22).fill(COLORS.iceHeader);
          d.font('Courier-Bold').fontSize(6.4).fillColor(COLORS.cyan).text('METRIC', x + padX, y + 7.5, {
            width: c1 - 8,
            characterSpacing: 0.4,
            lineBreak: false,
          });
          d.font('Courier-Bold').fontSize(6.4).fillColor(COLORS.cyan).text('Q0 VALUE', x + padX + c1, y + 7.5, {
            width: c2 - 10,
            align: 'right',
            characterSpacing: 0.4,
            lineBreak: false,
          });
          d.font('Courier-Bold').fontSize(6.4).fillColor(COLORS.cyan).text('YOY / QOQ CONTEXT & REF', x + padX + c1 + c2 + 4, y + 7.5, {
            width: c3 - 4,
            characterSpacing: 0.4,
            lineBreak: false,
          });
          d.restore();
        },
      },
      ...items.map((m, idx) => {
        const label = safeText(m.metric);
        const val = safeText(m.q0_value || m.value);
        const ctxBase = safeText(m.context_yoy_qoq || m.context).replace(/^\[([^\]]+)\]$/, '$1').trim();
        const ref = safeText(m.page_ref);
        const ctx = ref && !ctxBase.includes(ref) ? (ctxBase ? `${ctxBase} [${ref}]` : `[${ref}]`) : ctxBase;

        // Keep short numeric/percentage values strictly on a single line (shrink slightly if tight)
        let valFontSize = 7.6;
        doc.font('Courier-Bold').fontSize(valFontSize);
        const maxValW = c2 - 10;
        if (doc.widthOfString(val) > maxValW) valFontSize = 6.9;
        doc.font('Courier-Bold').fontSize(valFontSize);
        const canNoWrap = doc.widthOfString(val) <= maxValW || val.length <= 14;

        doc.font('Helvetica-Bold').fontSize(7.8);
        const h1 = doc.heightOfString(label, { width: c1 - 10, lineGap: 1.7 });
        doc.font('Courier-Bold').fontSize(valFontSize);
        const h2 = canNoWrap ? valFontSize + 3 : doc.heightOfString(val, { width: maxValW, lineGap: 1.6 });
        doc.font('Helvetica').fontSize(7.7);
        const h3 = ctx ? doc.heightOfString(ctx, { width: c3 - 6, lineGap: 1.7 }) : 0;
        const rh = Math.max(21, Math.max(h1, h2, h3) + 10);
        return {
          height: rh,
          draw: (d: Doc, x: number, y: number, w: number) => {
            d.save();
            if (idx % 2 === 1) d.rect(x + 1, y, w - 2, rh).fill(COLORS.rowAlt);
            d.font('Helvetica-Bold').fontSize(7.8).fillColor(COLORS.ink).text(label, x + padX, y + 5.5, {
              width: c1 - 10,
              lineGap: 1.7,
            });
            d.font('Courier-Bold').fontSize(valFontSize).fillColor(COLORS.primaryBright).text(val, x + padX + c1, y + 5.5, {
              width: maxValW,
              align: 'right',
              lineBreak: !canNoWrap,
              ellipsis: canNoWrap,
            });
            d.font('Helvetica').fontSize(7.7).fillColor(COLORS.body).text(ctx || '-', x + padX + c1 + c2 + 4, y + 5.5, {
              width: c3 - 6,
              lineGap: 1.7,
            });
            d.restore();
          },
        };
      }),
    ];
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'speakerQuotes') {
    const list = sec.payload as ConcallSpeakerQuote[];
    const textW = CONTENT_W - 42;
    const rows: CardRow[] = list.map((q) => {
      const quoteStr = `"${safeText(q.quote)}"`;
      const spk = [safeText(q.speaker || 'Management'), safeText(q.role)].filter(Boolean).join(', ');
      const cite = [safeText(q.source), safeText(q.page)].filter(Boolean).join(', ');
      doc.font('Helvetica-Oblique').fontSize(8.4);
      const qh = doc.heightOfString(quoteStr, { width: textW, lineGap: 2.2 });
      return {
        height: qh + 30,
        draw: (d, x, y) => {
          d.save();
          d.rect(x + 16, y + 8, 2.6, qh + 15).fill(COLORS.primaryBright);
          d.font('Courier-Bold')
            .fontSize(7.2)
            .fillColor(COLORS.primaryBright)
            .text(`${spk}${cite ? `  [${cite}]` : ''}`, x + 26, y + 7, { width: textW, lineBreak: false, ellipsis: true });
          d.font('Helvetica-Oblique')
            .fontSize(8.3)
            .fillColor(COLORS.ink)
            .text(quoteStr, x + 26, y + 19, { width: textW, lineGap: 2.2 });
          d.restore();
        },
      };
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'bullets') {
    const rows = buildBulletRows(doc, sec.payload as string[], sec.accent);
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'credibility') {
    const { verdict, rationale } = sec.payload as { verdict: string; rationale: string };
    const low = verdict.toLowerCase();
    const tone: 'green' | 'amber' | 'red' | 'blue' =
      low.includes('high') || low.includes('strong')
        ? 'green'
        : low.includes('slip') || low.includes('caut') || low.includes('low')
          ? 'red'
          : low.includes('unverif')
            ? 'blue'
            : 'amber';
    const textW = CONTENT_W - 32;
    doc.font('Helvetica').fontSize(8.9);
    const th = rationale ? doc.heightOfString(rationale, { width: textW, lineGap: 2.8 }) : 0;
    const rows: CardRow[] = [
      {
        height: 28 + (th ? th + 14 : 6),
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(7.4).fillColor(COLORS.muted).text('CONCALL DELIVERY VERDICT', x + 16, y + 12, {
            characterSpacing: 0.7,
            lineBreak: false,
          });
          drawStatusBadge(d, verdict.toUpperCase(), x + w - 16, y + 8, tone);
          if (rationale) {
            d.font('Helvetica')
              .fontSize(8.9)
              .fillColor(COLORS.body)
              .text(rationale, x + 16, y + 30, { width: textW, lineGap: 2.8 });
          }
          d.restore();
        },
      },
    ];
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'pvd') {
    const items = sec.payload as AiConcallAuditResult['promise_vs_delivery'];
    const textW = CONTENT_W - 32;
    const rows: CardRow[] = items.map((p) => {
      const area = safeText(p.area);
      const status = safeText(p.status || p.delivery_status || 'On Track');
      const commitment = safeText(p.q1_commitment || p.commitment);
      const evBase = safeText(p.q0_evidence || p.evidence);
      const ref = safeText(p.page_ref);
      const evidence = ref && !evBase.includes(ref) ? `${evBase} [${ref}]` : evBase;
      const stLow = status.toLowerCase();
      const tone: 'green' | 'amber' | 'red' | 'blue' =
        stLow.includes('delivered') || stLow.includes('beat') || stLow.includes('raised')
          ? 'green'
          : stLow.includes('miss') || stLow.includes('dropped')
            ? 'red'
            : stLow.includes('track')
              ? 'blue'
              : 'amber';
      doc.font('Helvetica').fontSize(8.3);
      const ch = commitment ? doc.heightOfString(`Q-1 Commitment: ${commitment}`, { width: textW, lineGap: 2 }) : 0;
      const eh = evidence ? doc.heightOfString(`Q0 Evidence: ${evidence}`, { width: textW, lineGap: 2 }) : 0;
      const h = 28 + (ch ? ch + 3 : 0) + (eh ? eh + 4 : 0) + 6;
      return {
        height: h,
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(9.1).fillColor(COLORS.ink).text(area, x + 16, y + 9, {
            width: w - 130,
            lineBreak: false,
            ellipsis: true,
          });
          drawStatusBadge(d, status.toUpperCase(), x + w - 16, y + 7, tone);
          let cy = y + 25;
          if (commitment) {
            d.font('Helvetica-Bold')
              .fontSize(8.2)
              .fillColor(COLORS.muted)
              .text('Q-1 Commitment: ', x + 16, cy, { continued: true, width: textW })
              .font('Helvetica')
              .fillColor(COLORS.body)
              .text(commitment, { width: textW, lineGap: 2 });
            cy += ch + 3;
          }
          if (evidence) {
            d.font('Helvetica-Bold')
              .fontSize(8.2)
              .fillColor(COLORS.primary)
              .text('Q0 Evidence: ', x + 16, cy, { continued: true, width: textW })
              .font('Helvetica')
              .fillColor(COLORS.body)
              .text(evidence, { width: textW, lineGap: 2 });
          }
          d.restore();
        },
      };
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'financials') {
    const qRows = sec.payload as DossierQuarterRow[];
    const colDefs = [
      { label: 'PERIOD', w: 72, align: 'left' as const },
      { label: 'SALES (Cr)', w: 80, align: 'right' as const },
      { label: 'SALES YoY', w: 76, align: 'right' as const },
      { label: 'PAT (Cr)', w: 76, align: 'right' as const },
      { label: 'OPM %', w: 66, align: 'right' as const },
      { label: 'EPS', w: 62, align: 'right' as const },
      { label: 'P/E', w: 51, align: 'right' as const },
    ];
    const tableXPad = 16;

    const rows: CardRow[] = [
      {
        height: 22,
        draw: (d, x, y, w) => {
          d.save();
          d.rect(x + 1, y, w - 2, 22).fill(COLORS.iceHeader);
          let cx = x + tableXPad;
          colDefs.forEach((c) => {
            d.font('Courier-Bold').fontSize(6.6).fillColor(COLORS.primaryBright).text(c.label, cx, y + 7.5, {
              width: c.w,
              align: c.align,
              characterSpacing: 0.4,
              lineBreak: false,
            });
            cx += c.w;
          });
          d.restore();
        },
      },
      ...qRows.map((q, idx) => ({
        height: 22,
        draw: (d: Doc, x: number, y: number, w: number) => {
          d.save();
          if (idx % 2 === 1) d.rect(x + 1, y, w - 2, 22).fill(COLORS.rowAlt);
          let cx = x + tableXPad;
          const vals = [
            { text: safeText(q.period), color: COLORS.ink, bold: true },
            { text: formatCr(q.salesCr), color: COLORS.body, bold: false },
            {
              text: formatSignedPct(q.salesYoYPct),
              color:
                q.salesYoYPct == null ? COLORS.muted : q.salesYoYPct >= 0 ? COLORS.green : COLORS.red,
              bold: true,
            },
            { text: formatCr(q.patCr), color: COLORS.body, bold: false },
            { text: formatNum(q.opmPct, 1, '%'), color: COLORS.body, bold: false },
            { text: formatNum(q.eps, 1), color: COLORS.body, bold: false },
            { text: formatNum(q.pe, 1, 'x'), color: COLORS.muted, bold: false },
          ];
          colDefs.forEach((c, ci) => {
            d.font(vals[ci].bold ? 'Courier-Bold' : 'Courier')
              .fontSize(7.8)
              .fillColor(vals[ci].color)
              .text(vals[ci].text, cx, y + 7.2, { width: c.w, align: c.align, lineBreak: false });
            cx += c.w;
          });
          d.restore();
        },
      })),
    ];

    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'profile') {
    const p = sec.payload as {
      breadcrumb: string;
      summary: string;
      rows: Array<{ label: string; value: string }>;
    };
    const rows: CardRow[] = [];
    const textW = CONTENT_W - 32;
    if (p.summary || p.breadcrumb) {
      doc.font('Helvetica').fontSize(8.7);
      const sh = p.summary ? doc.heightOfString(p.summary, { width: textW, lineGap: 2.5 }) : 0;
      const bh = p.breadcrumb ? 14 : 0;
      rows.push({
        height: 16 + bh + sh,
        draw: (d, x, y) => {
          d.save();
          let cy = y + 9;
          if (p.breadcrumb) {
            d.font('Helvetica-Bold').fontSize(7.4).fillColor(COLORS.primary).text(p.breadcrumb, x + 16, cy, {
              width: textW,
              lineBreak: false,
              ellipsis: true,
            });
            cy += 14;
          }
          if (p.summary) {
            d.font('Helvetica').fontSize(8.7).fillColor(COLORS.body).text(p.summary, x + 16, cy, {
              width: textW,
              lineGap: 2.5,
            });
          }
          d.restore();
        },
      });
    }
    p.rows.forEach((r) => {
      const labelW = 82;
      const valW = CONTENT_W - 32 - labelW - 8;
      doc.font('Helvetica').fontSize(8.4);
      const vh = doc.heightOfString(r.value, { width: valW, lineGap: 2.2 });
      rows.push({
        height: Math.max(22, vh + 12),
        draw: (d, x, y) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(8.1).fillColor(COLORS.muted).text(r.label, x + 16, y + 6.5, {
            width: labelW,
            lineBreak: false,
          });
          d.font('Helvetica').fontSize(8.4).fillColor(COLORS.body).text(r.value, x + 16 + labelW + 8, y + 6, {
            width: valW,
            lineGap: 2.2,
          });
          d.restore();
        },
      });
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'triggers') {
    const list = sec.payload as ChartFundamentalDossier['quarterlyHighlights'];
    const textW = CONTENT_W - 44;
    const rows: CardRow[] = list.map((qh) => {
      const dot =
        qh.tone === 'positive' ? COLORS.green : qh.tone === 'warn' ? COLORS.amber : COLORS.primaryBright;
      const headline = safeText(qh.headline);
      const detail = safeText(qh.detail);
      const period = safeText(qh.period);
      doc.font('Helvetica').fontSize(8.2);
      const dh = detail ? doc.heightOfString(detail, { width: textW, lineGap: 2 }) : 0;
      return {
        height: 24 + (dh ? dh + 5 : 2),
        draw: (d, x, y, w) => {
          d.save();
          d.circle(x + 19, y + 12, 2.5).fill(dot);
          d.font('Helvetica-Bold').fontSize(8.7).fillColor(COLORS.ink).text(headline, x + 28, y + 8, {
            width: w - 105,
            lineBreak: false,
            ellipsis: true,
          });
          d.font('Helvetica-Bold').fontSize(7.6).fillColor(COLORS.muted).text(period, x + w - 74, y + 8.5, {
            width: 58,
            align: 'right',
            lineBreak: false,
          });
          if (detail) {
            d.font('Helvetica').fontSize(8.2).fillColor(COLORS.body).text(detail, x + 28, y + 21, {
              width: textW,
              lineGap: 2,
            });
          }
          d.restore();
        },
      };
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'quotes') {
    const list = sec.payload as NonNullable<AiConcallAuditResult['evidence_quotes']>;
    const textW = CONTENT_W - 42;
    const rows: CardRow[] = list.map((q) => {
      const quoteStr = `"${safeText(q.quote)}"`;
      const citeStr = [safeText(q.source), safeText(q.page)].filter(Boolean).join(', ');
      doc.font('Helvetica-Oblique').fontSize(8.5);
      const qh = doc.heightOfString(quoteStr, { width: textW, lineGap: 2.3 });
      return {
        height: qh + (citeStr ? 26 : 16),
        draw: (d, x, y) => {
          d.save();
          d.roundedRect(x + 16, y + 8, 2.6, qh + (citeStr ? 12 : 2), 1.3).fill(COLORS.primaryBright);
          d.font('Helvetica-Oblique')
            .fontSize(8.5)
            .fillColor(COLORS.ink)
            .text(quoteStr, x + 26, y + 8, { width: textW, lineGap: 2.3 });
          if (citeStr) {
            d.font('Helvetica-Bold')
              .fontSize(7.4)
              .fillColor(COLORS.muted)
              .text(`- ${citeStr}`, x + 26, y + 11 + qh, { width: textW, lineBreak: false, ellipsis: true });
          }
          d.restore();
        },
      };
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'trust') {
    const trust = sec.payload as ChartFundamentalDossier['trust'];
    const tone: 'green' | 'amber' | 'red' =
      trust.tierTone === 'high' ? 'green' : trust.tierTone === 'caution' ? 'red' : 'amber';
    const textW = CONTENT_W - 32;
    const rows: CardRow[] = [];
    const earnedPts = trust.factors.reduce((s, f) => s + (Number(f.points) || 0), 0);
    const maxFactorPts = trust.factors.reduce((s, f) => s + (Number(f.maxPoints) || 0), 0);
    const basePts = Number(trust.baseScore ?? Math.max(0, Math.round(trust.score) - earnedPts));
    const summaryStr = safeText(
      `Base ${basePts} + ${earnedPts}/${maxFactorPts} earned = ${Math.round(trust.score)}/100. ${trust.summary || ''}`,
    );
    doc.font('Helvetica').fontSize(8.3);
    const sh = summaryStr ? doc.heightOfString(summaryStr, { width: textW, lineGap: 2.2 }) : 0;
    rows.push({
      height: 28 + (sh ? sh + 10 : 4),
      draw: (d, x, y, w) => {
        d.save();
        d.font('Helvetica-Bold')
          .fontSize(11)
          .fillColor(COLORS.ink)
          .text(`Trust Score: ${Math.round(trust.score)}/100`, x + 16, y + 8, { lineBreak: false });
        drawStatusBadge(d, safeText(trust.tier), x + w - 16, y + 7, tone);
        if (summaryStr) {
          d.font('Helvetica').fontSize(8.3).fillColor(COLORS.body).text(summaryStr, x + 16, y + 26, {
            width: textW,
            lineGap: 2.2,
          });
        }
        d.restore();
      },
    });
    trust.factors.forEach((f) => {
      const detail = safeText(f.detail);
      doc.font('Helvetica').fontSize(7.9);
      const fh = detail ? doc.heightOfString(detail, { width: CONTENT_W - 110, lineGap: 1.8 }) : 0;
      const ptsColor = f.status === 'positive' ? COLORS.green : f.status === 'warn' ? COLORS.amber : COLORS.muted;
      rows.push({
        height: 20 + (fh ? fh + 4 : 4),
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(8.3).fillColor(COLORS.ink).text(safeText(f.label), x + 16, y + 6.5, {
            width: w - 95,
            lineBreak: false,
          });
          const ptsSign = f.points > 0 ? '+' : '';
          d.font('Helvetica-Bold')
            .fontSize(8.1)
            .fillColor(ptsColor)
            .text(`${ptsSign}${f.points} / ${f.maxPoints} pts`, x + w - 82, y + 6.5, {
              width: 66,
              align: 'right',
              lineBreak: false,
            });
          if (detail) {
            d.font('Helvetica').fontSize(7.9).fillColor(COLORS.muted).text(detail, x + 16, y + 18, {
              width: CONTENT_W - 110,
              lineGap: 1.8,
            });
          }
          d.restore();
        },
      });
    });
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'sources') {
    const list = sec.payload as NonNullable<AiConcallAuditResult['sources_read']>;
    const rows: CardRow[] = list.map((s) => {
      const displayType = safeText(
        s.displayType ||
          (s.kind === 'presentation'
            ? `${s.quarter || 'Latest'} Presentation`
            : `${s.quarter || 'Latest'} Transcript`),
      );
      const label = safeText(s.label || displayType);
      const url = safeHttpUrl(s.url);
      const total = Number(s.pageCount || s.pagesSelected || 0);
      const read = Number(s.pagesSelected || total || 0);
      const meta = [
        displayType,
        total > 0 ? `${read}/${total} pages read` : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      return {
        height: 30,
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold')
            .fontSize(8.3)
            .fillColor(url ? COLORS.primary : COLORS.ink)
            .text(label, x + 16, y + 6.5, {
              width: w - 236,
              lineBreak: false,
              ellipsis: true,
              link: url || undefined,
              underline: Boolean(url),
            });
          d.font('Courier-Bold').fontSize(7.1).fillColor(COLORS.cyan).text(meta, x + w - 216, y + 8, {
            width: 200,
            align: 'right',
            lineBreak: false,
          });
          if (url) {
            d.font('Helvetica').fontSize(6.9).fillColor(COLORS.subtle).text(url, x + 16, y + 18.5, {
              width: w - 32,
              lineBreak: false,
              ellipsis: true,
              link: url,
            });
          }
          d.restore();
        },
      };
    });
    renderCardWithRows(cur, sec, rows, onStart);
  }
}

// ==================== PUBLIC GENERATOR ====================

export async function generateConcallAuditPdfBuffer(
  symbol: string,
  rawAudit: AiConcallAuditResult,
  rawDossier?: ChartFundamentalDossier | null,
): Promise<{ buffer: Buffer; filename: string }> {
  // Recursively sanitize every string across both audit and dossier before rendering
  const audit = sanitizePdfDataDeep(rawAudit);
  const dossier = rawDossier ? sanitizePdfDataDeep(rawDossier) : null;
  const meta = buildHeaderMeta(symbol, audit, dossier);
  const sections = buildReportSections(audit, dossier);
  const summaryText = safeText(
    audit.executive_summary ||
      audit.active_story_summary ||
      audit.concall_delivery_rationale ||
      audit.credibility_rationale ||
      `${meta.companyName} concall analysis summary.`,
  );

  // PASS 1: Dry-run layout measurement to calculate exact Table of Contents page numbers
  const measureDoc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: true });
  const pageMap: Record<string, number> = {};
  const measureCur: LayoutCursor = { doc: measureDoc, page: 1, y: 0, dryRun: true, meta };

  const coverH = 196;
  measureCur.y = coverH + 18;
  measureCur.y = drawSummaryCard(measureDoc, summaryText, measureCur.y, true) + 20;
  measureCur.y = drawTableOfContents(measureDoc, sections, pageMap, measureCur.y, true) + 18;

  sections.forEach((sec) => {
    renderSection(measureCur, sec, (pg) => {
      pageMap[sec.id] = pg;
    });
  });
  measureDoc.end();

  // PASS 2: Real vector PDF rendering with accurate TOC page numbers & running headers/footers
  return await new Promise<{ buffer: Buffer; filename: string }>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      bufferPages: true,
      info: {
        Title: `${meta.companyName} - AI Concall Analysis (${meta.callLabel})`,
        Author: 'MomentumScan',
        Subject: `AI Concall Audit Report for ${meta.symbol}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => {
      const safeSym = meta.symbol.replace(/[^A-Z0-9_-]/gi, '').slice(0, 24) || 'STOCK';
      const safeCall = meta.callLabel.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'ConCall';
      resolve({
        buffer: Buffer.concat(chunks),
        filename: `${safeSym}_${safeCall}_Audit.pdf`,
      });
    });

    const renderCur: LayoutCursor = { doc, page: 1, y: 0, dryRun: false, meta };
    // Paint dark Bloomberg obsidian canvas on page 1
    doc.rect(0, 0, PAGE_W, PAGE_H).fill(COLORS.bg);
    const bannerH = drawCoverBanner(doc, meta);
    renderCur.y = bannerH + 18;
    renderCur.y = drawSummaryCard(doc, summaryText, renderCur.y, false) + 20;
    renderCur.y = drawTableOfContents(doc, sections, pageMap, renderCur.y, false) + 18;

    sections.forEach((sec) => {
      renderSection(renderCur, sec);
    });

    // Stamp crisp running footer with exact "Page X of Y" on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      drawPageFooter(doc, i - range.start + 1, range.count);
    }

    doc.end();
  });
}
