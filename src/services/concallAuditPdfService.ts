/**
 * Institutional AI Concall Audit PDF Report Generator
 *
 * Renders a crisp, multi-page vector PDF styled with:
 * - Full-bleed navy gradient cover header with metadata strip
 * - Executive Summary callout card with left accent bar
 * - Two-column "Inside This Report" table of contents with exact measured page numbers
 * - Bordered section cards with ice-blue headers, vector icon badges, and running headers/footers
 */

import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import type {
  AiConcallAuditResult,
  ChartFundamentalDossier,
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
  navyDark: '#0D2642',
  navyMid: '#164675',
  navyDeep: '#091E36',
  navyRule: '#3B648D',
  coverLabel: '#A9CBE8',
  coverSpark: '#C084FC',
  white: '#FFFFFF',
  primary: '#0B5BD3',
  primaryBright: '#1D6FD8',
  iceBg: '#F0F6FC',
  iceHeader: '#ECF3FB',
  border: '#DCE5F0',
  divider: '#EDF2F7',
  ink: '#0F172A',
  body: '#334155',
  muted: '#64748B',
  subtle: '#94A3B8',
  green: '#0F9D58',
  greenBg: '#ECFDF5',
  amber: '#D97706',
  amberBg: '#FFFBEB',
  red: '#DC2626',
  redBg: '#FEF2F2',
  blueBg: '#EFF6FF',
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
    | 'bullets'
    | 'credibility'
    | 'pvd'
    | 'latestCall'
    | 'financials'
    | 'profile'
    | 'triggers'
    | 'quotes'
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
  credibilityShort: string;
  generatedOn: string;
  providerNote: string;
}

/**
 * Sanitize text for PDFKit standard Helvetica (WinAnsiEncoding)
 * so Indian Rupee signs, smart quotes, dashes, and arrows render cleanly.
 */
function safeText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let s = String(raw);
  s = s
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
    // Replace remaining non-WinAnsi chars cleanly (keep printable ASCII + Latin-1)
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return s;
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

function formatCallLabel(q?: string | null): string {
  const clean = safeText(q);
  if (!clean) return 'Latest ConCall';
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
  const credibilityShort = safeText(audit.credibility_verdict || 'Audited').slice(0, 22);
  const providerLabel =
    audit.provider === 'nvidia-nim'
      ? 'NVIDIA NIM'
      : audit.provider === 'gemini'
        ? 'Gemini'
        : 'AI Engine';
  const pdfCount = Array.isArray(audit.sources_read) ? audit.sources_read.length : 0;
  const pageCount = Number(audit.total_pages_read || 0);
  const providerNote =
    pdfCount > 0
      ? `Analyzed with ${providerLabel} across ${pdfCount} filing PDF${pdfCount === 1 ? '' : 's'}${pageCount ? ` (${pageCount} pages)` : ''}`
      : `Analyzed with ${providerLabel} using financial & filing disclosures`;

  return {
    symbol: safeText(symbol).toUpperCase(),
    companyName,
    marketCapText: formatMarketCap(dossier?.marketCapCr),
    callLabel: formatCallLabel(rawQuarter),
    callDate,
    credibilityShort,
    generatedOn: formatGeneratedTimestamp(audit.generated_at),
    providerNote,
  };
}

function buildReportSections(
  audit: AiConcallAuditResult,
  dossier?: ChartFundamentalDossier | null,
): ReportSection[] {
  const sections: ReportSection[] = [];

  if (Array.isArray(audit.transcript_highlights) && audit.transcript_highlights.length > 0) {
    sections.push({
      id: 'highlights',
      title: 'Highlights',
      icon: 'check',
      accent: COLORS.primaryBright,
      kind: 'bullets',
      payload: audit.transcript_highlights.map((x) => safeText(x)).filter(Boolean),
    });
  }

  if (audit.credibility_verdict || audit.credibility_rationale) {
    sections.push({
      id: 'credibility',
      title: 'Credibility Assessment',
      icon: 'shield',
      accent: COLORS.green,
      kind: 'credibility',
      payload: {
        verdict: safeText(audit.credibility_verdict || 'Audited'),
        rationale: safeText(audit.credibility_rationale || ''),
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

  if (audit.latest_call && audit.latest_call.summary) {
    sections.push({
      id: 'latest-call',
      title: 'Latest Call Commentary',
      icon: 'mic',
      accent: COLORS.primary,
      kind: 'latestCall',
      payload: audit.latest_call,
    });
  }

  if (Array.isArray(audit.key_growth_triggers) && audit.key_growth_triggers.length > 0) {
    sections.push({
      id: 'catalysts',
      title: 'Growth Catalysts & Initiatives',
      icon: 'trend',
      accent: COLORS.green,
      kind: 'bullets',
      payload: audit.key_growth_triggers.map((x) => safeText(x)).filter(Boolean),
    });
  }

  if (Array.isArray(audit.key_risks) && audit.key_risks.length > 0) {
    sections.push({
      id: 'risks',
      title: 'Flags, Risks & Challenges',
      icon: 'alert',
      accent: COLORS.amber,
      kind: 'bullets',
      payload: audit.key_risks.map((x) => safeText(x)).filter(Boolean),
    });
  }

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
        breadcrumb: [dossier?.macro, dossier?.sector, dossier?.industry]
          .map((x) => safeText(x))
          .filter(Boolean)
          .filter((v, i, a) => a.findIndex((t) => t.toLowerCase() === v.toLowerCase()) === i)
          .join('  >  '),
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

  if (Array.isArray(audit.evidence_quotes) && audit.evidence_quotes.length > 0) {
    sections.push({
      id: 'evidence',
      title: 'Cited Evidence',
      icon: 'quote',
      accent: COLORS.primary,
      kind: 'quotes',
      payload: audit.evidence_quotes,
    });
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
      .lineWidth(darkBg ? 0.75 : 0.6)
      .strokeColor(darkBg ? '#FFFFFF' : '#CBD5E1')
      .strokeOpacity(darkBg ? 0.28 : 0.7)
      .stroke();
    doc.restore();
    return;
  }

  doc.save();
  doc.roundedRect(x, y, size, size, radius);
  doc.fillColor(darkBg ? '#123A66' : '#0E2844').fill();
  doc
    .roundedRect(x, y, size, size, radius)
    .lineWidth(0.75)
    .strokeColor('#FFFFFF')
    .strokeOpacity(0.28)
    .stroke();
  doc.strokeOpacity(1);

  const pad = size * 0.22;
  const inner = size - pad * 2;
  const barW = inner * 0.22;
  const gap = inner * 0.17;
  const base = y + size - pad;
  doc.fillColor('#60A5FA').rect(x + pad, base - inner * 0.36, barW, inner * 0.36).fill();
  doc.fillColor('#93C5FD').rect(x + pad + barW + gap, base - inner * 0.62, barW, inner * 0.62).fill();
  doc.fillColor('#FFFFFF').rect(x + pad + (barW + gap) * 2, base - inner * 0.92, barW, inner * 0.92).fill();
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
  // Crisp white circular badge matching reference PDF
  doc.circle(cx, cy, 10.5).fillAndStroke(COLORS.white, '#D6E2F0');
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

  // Deep navy gradient background matching reference PDF
  doc.save();
  const grad = doc.linearGradient(0, 0, PAGE_W, bannerH);
  grad.stop(0, COLORS.navyDark);
  grad.stop(0.55, COLORS.navyMid);
  grad.stop(1, COLORS.navyDeep);
  doc.rect(0, 0, PAGE_W, bannerH).fill(grad);

  // Subtle ambient diagonal sheen on right side
  doc.save();
  doc.fillColor('#3B82F6').fillOpacity(0.08);
  doc.circle(PAGE_W - 60, 26, 150).fill();
  doc.restore();
  doc.save();
  doc.fillColor('#60A5FA').fillOpacity(0.06);
  doc.moveTo(PAGE_W * 0.55, 0).lineTo(PAGE_W, 0).lineTo(PAGE_W, bannerH).lineTo(PAGE_W * 0.32, bannerH).closePath().fill();
  doc.restore();

  // Top row: Brand logo + Generated timestamp
  drawLogoMark(doc, MARGIN_X, 22, 34, true);
  doc
    .font('Helvetica-Bold')
    .fontSize(15.5)
    .fillColor(COLORS.white)
    .text('MomentumScan', MARGIN_X + 43, 32, { lineBreak: false });

  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor(COLORS.coverLabel)
    .text('Generated on', PAGE_W - MARGIN_X - 180, 26, { width: 180, align: 'right', lineBreak: false });
  doc
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .fillColor(COLORS.white)
    .text(meta.generatedOn, PAGE_W - MARGIN_X - 180, 38, { width: 180, align: 'right', lineBreak: false });

  // Kicker: Sparkle + AI CONCALL ANALYSIS
  drawSparkle(doc, MARGIN_X + 5.5, 81, 5.2, COLORS.coverSpark);
  doc
    .font('Helvetica-Bold')
    .fontSize(8.2)
    .fillColor('#BFDBFE')
    .text('AI CONCALL ANALYSIS', MARGIN_X + 16, 77.5, {
      characterSpacing: 1.1,
      lineBreak: false,
    });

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

  // Ticker subtitle pill-less clean inline line
  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor(COLORS.coverLabel)
    .text(`${meta.symbol}  -  ${meta.providerNote}`, MARGIN_X, 126, { width: CONTENT_W, lineBreak: false, ellipsis: true });

  // Subtle horizontal divider rule
  doc
    .strokeColor('#FFFFFF')
    .strokeOpacity(0.18)
    .lineWidth(0.75)
    .moveTo(MARGIN_X, 144)
    .lineTo(PAGE_W - MARGIN_X, 144)
    .stroke();
  doc.strokeOpacity(1);

  // 4-Column metadata strip separated by vertical hairlines
  const cols = [
    { label: 'MARKET CAP', value: meta.marketCapText, w: CONTENT_W * 0.24 },
    { label: 'EARNINGS CALL', value: meta.callLabel, w: CONTENT_W * 0.27 },
    { label: 'CALL DATE', value: meta.callDate, w: CONTENT_W * 0.23 },
    { label: 'CREDIBILITY', value: meta.credibilityShort, w: CONTENT_W * 0.26 },
  ];

  let cx = MARGIN_X;
  cols.forEach((col, idx) => {
    if (idx > 0) {
      doc
        .strokeColor('#FFFFFF')
        .strokeOpacity(0.2)
        .lineWidth(0.75)
        .moveTo(cx, 155)
        .lineTo(cx, 182)
        .stroke();
      doc.strokeOpacity(1);
    }
    const padL = idx === 0 ? 0 : 12;
    doc
      .font('Helvetica-Bold')
      .fontSize(6.8)
      .fillColor(COLORS.coverLabel)
      .text(col.label, cx + padL, 156, {
        width: col.w - padL - 6,
        characterSpacing: 0.7,
        lineBreak: false,
      });
    doc
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .fillColor(COLORS.white)
      .text(col.value, cx + padL, 168, {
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
  drawLogoMark(doc, MARGIN_X, 15, 22, false);
  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor(COLORS.ink)
    .text('MomentumScan', MARGIN_X + 28, 22, { continued: true })
    .font('Helvetica')
    .fillColor(COLORS.muted)
    .text('  -  AI Concall Analysis', { lineBreak: false });

  doc
    .font('Helvetica-Bold')
    .fontSize(8.2)
    .fillColor(COLORS.ink)
    .text(`${meta.companyName}  -  `, PAGE_W - MARGIN_X - 240, 22, {
      width: 170,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });
  doc
    .font('Helvetica')
    .fontSize(8.2)
    .fillColor(COLORS.muted)
    .text(meta.callLabel, PAGE_W - MARGIN_X - 70, 22, {
      width: 70,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });

  doc
    .strokeColor(COLORS.border)
    .lineWidth(0.7)
    .moveTo(MARGIN_X, 44)
    .lineTo(PAGE_W - MARGIN_X, 44)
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
    .font('Helvetica')
    .fontSize(7.2)
    .fillColor(COLORS.subtle)
    .text(
      `© ${year} MomentumScan. AI-generated research aid - verify with official exchange filings.`,
      MARGIN_X,
      yLine + 9,
      { width: CONTENT_W - 80, lineBreak: false },
    );

  doc
    .font('Helvetica-Bold')
    .fontSize(7.5)
    .fillColor(COLORS.muted)
    .text(`Page ${pageNum} of ${totalPages}`, PAGE_W - MARGIN_X - 80, yLine + 9, {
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
    doc.roundedRect(MARGIN_X, y, CONTENT_W, cardH, 6).fill(COLORS.iceBg);
    // Crisp left accent bar
    doc.roundedRect(MARGIN_X, y, 3.8, cardH, 2).fill(COLORS.primary);
    drawSparkle(doc, MARGIN_X + padX + 4.5, y + padY + 4, 4.5, COLORS.coverSpark);
    doc
      .font('Helvetica-Bold')
      .fontSize(7.8)
      .fillColor(COLORS.primary)
      .text('SUMMARY', MARGIN_X + padX + 15, y + padY + 0.5, {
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
      .font('Helvetica-Bold')
      .fontSize(7.6)
      .fillColor(COLORS.muted)
      .text('INSIDE THIS REPORT', MARGIN_X, y, { characterSpacing: 0.9, lineBreak: false });

    sections.forEach((sec, idx) => {
      const col = idx < perCol ? 0 : 1;
      const row = col === 0 ? idx : idx - perCol;
      const rx = MARGIN_X + col * (colW + colGap);
      const ry = y + headerH + row * rowH;
      const numStr = String(idx + 1).padStart(2, '0');
      const pgStr = String(pageMap[sec.id] || 1);

      doc
        .font('Helvetica-Bold')
        .fontSize(8.2)
        .fillColor(COLORS.primaryBright)
        .text(numStr, rx, ry, { width: 18, lineBreak: false });

      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(COLORS.body)
        .text(sec.title, rx + 21, ry, { width: colW - 44, lineBreak: false, ellipsis: true });

      doc
        .font('Helvetica')
        .fontSize(8.2)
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
    // Top rounded header strip
    doc.roundedRect(x, y, w, hdrH, 6).fill(COLORS.iceHeader);
    // Square off bottom corners so body flows cleanly
    doc.rect(x, y + hdrH - 7, w, 7).fill(COLORS.iceHeader);
    doc
      .strokeColor(COLORS.border)
      .lineWidth(0.65)
      .moveTo(x, y + hdrH)
      .lineTo(x + w, y + hdrH)
      .stroke();
    drawSectionBadge(doc, x + 19, y + hdrH / 2, icon, accent);
    doc
      .font('Helvetica-Bold')
      .fontSize(10.2)
      .fillColor(COLORS.ink)
      .text(cont ? `${title} (cont.)` : title, x + 36, y + 12, {
        width: w - 48,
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
  cur.doc.roundedRect(x, topY, w, h, 6).lineWidth(0.8).strokeColor(COLORS.border).stroke();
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

  // Ensure card header + at least the first row fit on current page
  if (cur.y + hdrH + firstRowH + bottomPad > CONTENT_BOTTOM) {
    startNewPage(cur);
  }
  if (onStart) onStart(cur.page);

  let cardTopY = cur.y;
  let isCont = false;
  cur.y += drawCardHeader(cur, sec.title, sec.icon, sec.accent, MARGIN_X, cardTopY, CONTENT_W, false);

  rows.forEach((row, idx) => {
    const need = row.height + (idx === rows.length - 1 ? bottomPad : 0);
    if (cur.y + need > CONTENT_BOTTOM) {
      // Close current card frame cleanly before breaking page
      strokeCardFrame(cur, MARGIN_X, cardTopY, CONTENT_W, cur.y - cardTopY + 2);
      startNewPage(cur);
      isCont = true;
      cardTopY = cur.y;
      cur.y += drawCardHeader(cur, sec.title, sec.icon, sec.accent, MARGIN_X, cardTopY, CONTENT_W, isCont);
    }

    if (!cur.dryRun) {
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

  cur.y += bottomPad;
  strokeCardFrame(cur, MARGIN_X, cardTopY, CONTENT_W, cur.y - cardTopY);
  cur.y += 14; // Gap before next card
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
    tone === 'green' ? COLORS.green : tone === 'amber' ? COLORS.amber : tone === 'red' ? COLORS.red : COLORS.primary;
  const bg =
    tone === 'green' ? COLORS.greenBg : tone === 'amber' ? COLORS.amberBg : tone === 'red' ? COLORS.redBg : COLORS.blueBg;
  doc.save();
  doc.font('Helvetica-Bold').fontSize(7.1);
  const bw = Math.max(48, doc.widthOfString(text) + 14);
  doc.roundedRect(rightX - bw, y, bw, 15, 7.5).fill(bg);
  doc.fillColor(fg).text(text, rightX - bw, y + 4.3, { width: bw, align: 'center', lineBreak: false });
  doc.restore();
}

function renderSection(cur: LayoutCursor, sec: ReportSection, onStart?: (pageNum: number) => void): void {
  const doc = cur.doc;

  if (sec.kind === 'bullets') {
    const rows = buildBulletRows(doc, sec.payload as string[], sec.accent);
    renderCardWithRows(cur, sec, rows, onStart);
    return;
  }

  if (sec.kind === 'credibility') {
    const { verdict, rationale } = sec.payload as { verdict: string; rationale: string };
    const low = verdict.toLowerCase();
    const tone: 'green' | 'amber' | 'red' =
      low.includes('high') || low.includes('strong') ? 'green' : low.includes('caut') || low.includes('low') ? 'red' : 'amber';
    const textW = CONTENT_W - 32;
    doc.font('Helvetica').fontSize(8.9);
    const th = rationale ? doc.heightOfString(rationale, { width: textW, lineGap: 2.8 }) : 0;
    const rows: CardRow[] = [
      {
        height: 28 + (th ? th + 14 : 6),
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(7.4).fillColor(COLORS.muted).text('VERDICT', x + 16, y + 12, {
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
      const status = safeText(p.delivery_status || 'On Track');
      const commitment = safeText(p.commitment);
      const evidence = safeText(p.evidence);
      const stLow = status.toLowerCase();
      const tone: 'green' | 'amber' | 'red' =
        stLow.includes('delivered') || stLow.includes('track') ? 'green' : stLow.includes('watch') ? 'red' : 'amber';
      doc.font('Helvetica').fontSize(8.3);
      const ch = commitment ? doc.heightOfString(`Commitment: ${commitment}`, { width: textW, lineGap: 2 }) : 0;
      const eh = evidence ? doc.heightOfString(`Evidence: ${evidence}`, { width: textW, lineGap: 2 }) : 0;
      const h = 28 + (ch ? ch + 3 : 0) + (eh ? eh + 4 : 0) + 6;
      return {
        height: h,
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(9.1).fillColor(COLORS.ink).text(area, x + 16, y + 9, {
            width: w - 110,
            lineBreak: false,
            ellipsis: true,
          });
          drawStatusBadge(d, status, x + w - 16, y + 7, tone);
          let cy = y + 25;
          if (commitment) {
            d.font('Helvetica-Bold')
              .fontSize(8.2)
              .fillColor(COLORS.muted)
              .text('Commitment: ', x + 16, cy, { continued: true, width: textW })
              .font('Helvetica')
              .fillColor(COLORS.body)
              .text(commitment, { width: textW, lineGap: 2 });
            cy += ch + 3;
          }
          if (evidence) {
            d.font('Helvetica-Bold')
              .fontSize(8.2)
              .fillColor(COLORS.primary)
              .text('Evidence: ', x + 16, cy, { continued: true, width: textW })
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

  if (sec.kind === 'latestCall') {
    const lc = sec.payload as NonNullable<AiConcallAuditResult['latest_call']>;
    const toneStr = safeText(lc.tone || 'Neutral');
    const toneLow = toneStr.toLowerCase();
    const toneColor: 'green' | 'amber' | 'red' | 'blue' =
      toneLow.includes('confident') || toneLow.includes('constructive')
        ? 'green'
        : toneLow.includes('cautious')
          ? 'red'
          : toneLow.includes('mixed')
            ? 'amber'
            : 'blue';
    const summaryText = safeText(lc.summary);
    const kvItems = [
      { label: 'Growth Drivers', value: safeText(lc.growth_drivers || 'Not discussed') },
      {
        label: 'Growth Guidance',
        value: safeText(
          `${lc.growth_guidance || 'Not discussed'}${lc.guidance_status ? ` (${lc.guidance_status})` : ''}`,
        ),
      },
      { label: 'Capacity', value: safeText(lc.capacity || 'Not discussed') },
      { label: 'Order Book', value: safeText(lc.order_book || 'Not discussed') },
    ];

    const rows: CardRow[] = [];
    const sumW = CONTENT_W - 32;
    doc.font('Helvetica').fontSize(8.8);
    const sumH = doc.heightOfString(summaryText, { width: sumW, lineGap: 2.5 });
    rows.push({
      height: 30 + sumH + 10,
      draw: (d, x, y, w) => {
        d.save();
        const metaStr = [safeText(lc.quarter), safeText(lc.call_date)].filter(Boolean).join('  -  ');
        d.font('Helvetica-Bold').fontSize(8.3).fillColor(COLORS.primary).text(metaStr || 'Latest Call', x + 16, y + 11, {
          width: w - 120,
          lineBreak: false,
        });
        drawStatusBadge(d, `Tone: ${toneStr}`, x + w - 16, y + 8, toneColor);
        d.font('Helvetica')
          .fontSize(8.8)
          .fillColor(COLORS.body)
          .text(summaryText, x + 16, y + 29, { width: sumW, lineGap: 2.5 });
        d.restore();
      },
    });

    const labelW = 104;
    const valW = CONTENT_W - 32 - labelW - 10;
    kvItems.forEach((kv) => {
      doc.font('Helvetica').fontSize(8.5);
      const vh = doc.heightOfString(kv.value, { width: valW, lineGap: 2.2 });
      rows.push({
        height: Math.max(24, vh + 13),
        draw: (d, x, y) => {
          d.save();
          d.font('Helvetica-Bold').fontSize(8.2).fillColor(COLORS.muted).text(kv.label, x + 16, y + 7.5, {
            width: labelW,
            lineBreak: false,
          });
          d.font('Helvetica')
            .fontSize(8.5)
            .fillColor(COLORS.ink)
            .text(kv.value, x + 16 + labelW + 10, y + 7, { width: valW, lineGap: 2.2 });
          d.restore();
        },
      });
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
          d.rect(x + 1, y, w - 2, 22).fill('#F8FAFC');
          let cx = x + tableXPad;
          colDefs.forEach((c) => {
            d.font('Helvetica-Bold').fontSize(7).fillColor(COLORS.muted).text(c.label, cx, y + 7.5, {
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
          if (idx % 2 === 1) d.rect(x + 1, y, w - 2, 22).fill('#FBFDFF');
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
            d.font(vals[ci].bold ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(8.2)
              .fillColor(vals[ci].color)
              .text(vals[ci].text, cx, y + 7, { width: c.w, align: c.align, lineBreak: false });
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
    const summaryStr = safeText(trust.summary);
    doc.font('Helvetica').fontSize(8.5);
    const sh = summaryStr ? doc.heightOfString(summaryStr, { width: textW, lineGap: 2.2 }) : 0;
    rows.push({
      height: 28 + (sh ? sh + 10 : 4),
      draw: (d, x, y, w) => {
        d.save();
        d.font('Helvetica-Bold')
          .fontSize(11)
          .fillColor(COLORS.ink)
          .text(`Trust Score: ${Math.round(trust.score)}%`, x + 16, y + 8, { lineBreak: false });
        drawStatusBadge(d, safeText(trust.tier), x + w - 16, y + 7, tone);
        if (summaryStr) {
          d.font('Helvetica').fontSize(8.5).fillColor(COLORS.body).text(summaryStr, x + 16, y + 26, {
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
      const label = safeText(s.label || s.quarter || 'Filing PDF');
      const url = safeHttpUrl(s.url);
      const meta = [
        safeText(s.kind).toUpperCase(),
        s.pageCount ? `${s.pageCount} pages` : '',
        s.pagesSelected ? `(${s.pagesSelected} read)` : '',
      ]
        .filter(Boolean)
        .join('  -  ');
      return {
        height: 30,
        draw: (d, x, y, w) => {
          d.save();
          d.font('Helvetica-Bold')
            .fontSize(8.4)
            .fillColor(url ? COLORS.primary : COLORS.ink)
            .text(label, x + 16, y + 6.5, {
              width: w - 160,
              lineBreak: false,
              ellipsis: true,
              link: url || undefined,
              underline: Boolean(url),
            });
          d.font('Helvetica').fontSize(7.5).fillColor(COLORS.muted).text(meta, x + w - 150, y + 8, {
            width: 134,
            align: 'right',
            lineBreak: false,
          });
          if (url) {
            d.font('Helvetica').fontSize(7).fillColor(COLORS.subtle).text(url, x + 16, y + 18.5, {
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
  audit: AiConcallAuditResult,
  dossier?: ChartFundamentalDossier | null,
): Promise<{ buffer: Buffer; filename: string }> {
  const meta = buildHeaderMeta(symbol, audit, dossier);
  const sections = buildReportSections(audit, dossier);
  const summaryText = safeText(
    audit.active_story_summary ||
      audit.latest_call?.summary ||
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
