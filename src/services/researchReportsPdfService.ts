/**
 * Institutional Bloomberg Terminal Dark-Theme PDF Exporters (v2) for:
 *  - Growth Catalysts Report (`CTLS`)
 *  - Management Guidance & Execution Tracker (`GUID`)
 *
 * v2 Fixes:
 *  - Reuses exact `safeText` + `sanitizePdfDataDeep` from `concallAuditPdfService.ts` (preserves `~`, strips `**markdown**`, blocks internal tokens).
 *  - Clean unbroken clickable filing labels (`View BSE Filing` / `View NSE Filing` / `View Screener Filing`) backed by full unmodified URLs.
 *  - Dynamic-width status pills (`x = PAGE_W - MARGIN_X - 10 - pillW`) so `BEAT / RAISED`, `COMMISSIONING`, and `Q2 FY27` never clip.
 *  - Exact font-matched height measurement and rank-badge anchoring (`1..N`) so badges never skip/misalign.
 *  - Transparent `X/X pages read` on every extracted source and honest `Scanned / image PDF` status for 0-text filings.
 *  - 7-status `GUID` scorecard + honest `SINGLE-QUARTER BASELINE` banner when `transcript_count < 2`.
 */

import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { ChartFundamentalDossier } from './chartProDossierService.js';
import { safeText, sanitizePdfDataDeep } from './concallAuditPdfService.js';
import type { ResearchSourceDoc } from './researchPackService.js';
import type {
  GrowthCatalystsReport,
  GuidanceTrackerReport,
  GuidanceVerdict,
} from './researchReportsService.js';

type Doc = InstanceType<typeof PDFDocument>;

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89; // A4
const MARGIN_X = 38;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 519.28
const CONTENT_TOP_INNER = 58;
const CONTENT_BOTTOM = PAGE_H - 46;

const COLORS = {
  bg: '#0B0D10',
  card: '#12161C',
  rowAlt: '#161B23',
  navyDark: '#080A0D',
  iceBg: '#151A22',
  iceHeader: '#181E26',
  border: '#262E3A',
  divider: '#1E2530',
  white: '#F8FAFC',
  primary: '#FF8C00',
  primaryBright: '#FFA726',
  ink: '#F8FAFC',
  body: '#CBD5E1',
  muted: '#94A3B8',
  subtle: '#64748B',
  green: '#00C853',
  greenBg: '#0C261A',
  emerald: '#10B981',
  emeraldBg: '#0A251D',
  amber: '#FFA726',
  amberBg: '#261A0B',
  orange: '#FB923C',
  orangeBg: '#29170C',
  red: '#FF3D57',
  redBg: '#2A1217',
  cyan: '#38BDF8',
  cyanBg: '#0E2233',
  slateBg: '#1A2029',
};

let cachedAppLogoBuffer: Buffer | null | undefined;

function getAppLogoBuffer(): Buffer | null {
  if (cachedAppLogoBuffer !== undefined) return cachedAppLogoBuffer;
  try {
    const logoPath = path.join(process.cwd(), 'static', 'img', 'icons', 'app-icon.png');
    if (fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        cachedAppLogoBuffer = buf;
        return buf;
      }
    }
  } catch {
    // fallback vector mark
  }
  cachedAppLogoBuffer = null;
  return null;
}

function safeHttpUrl(u?: string | null): string | null {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

function getFriendlyLinkLabel(url: string): string {
  const low = url.toLowerCase();
  if (low.includes('bseindia.com')) return 'View BSE Filing';
  if (low.includes('nseindia.in') || low.includes('nseindia.com')) return 'View NSE Filing';
  if (low.includes('screener.in')) return 'View Screener Filing';
  return 'View Source PDF';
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
  return `${datePart}, ${timePart}`.toUpperCase();
}

function formatMarketCap(cr?: number | null): string {
  if (cr === null || cr === undefined || !Number.isFinite(Number(cr)) || Number(cr) <= 0) return 'N/A';
  return `INR ${Math.round(Number(cr)).toLocaleString('en-IN')} Cr`;
}

function paintObsidianCanvas(doc: Doc): void {
  doc.save();
  doc.rect(0, 0, PAGE_W, PAGE_H).fill(COLORS.bg);
  doc.restore();
}

function drawLogoMark(doc: Doc, x: number, y: number, size: number): void {
  const logoBuf = getAppLogoBuffer();
  const radius = size * 0.22;
  if (logoBuf) {
    doc.save();
    doc.roundedRect(x, y, size, size, radius).clip();
    const zoom = 1.28;
    const drawSize = size * zoom;
    const offset = (drawSize - size) / 2;
    doc.image(logoBuf, x - offset, y - offset, { width: drawSize, height: drawSize });
    doc.restore();
    doc.save();
    doc
      .roundedRect(x, y, size, size, radius)
      .lineWidth(0.75)
      .strokeColor(COLORS.primary)
      .strokeOpacity(0.65)
      .stroke();
    doc.restore();
    return;
  }
  doc.save();
  doc.roundedRect(x, y, size, size, radius).fill('#181E26');
  doc.roundedRect(x, y, size, size, radius).lineWidth(0.75).strokeColor(COLORS.primary).stroke();
  doc.restore();
}

function drawInnerHeader(
  doc: Doc,
  code: 'CTLS' | 'GUID',
  label: string,
  symbol: string,
  asOfLabel: string,
): void {
  doc.save();
  doc.rect(0, 0, PAGE_W, 2).fill(COLORS.primary);
  drawLogoMark(doc, MARGIN_X, 13, 20);
  doc
    .font('Courier-Bold')
    .fontSize(8.2)
    .fillColor(COLORS.primary)
    .text('MOMENTUMSCAN', MARGIN_X + 26, 20, { continued: true })
    .font('Courier')
    .fillColor(COLORS.muted)
    .text(`  |  ${code}  ${label}`, { lineBreak: false });

  doc
    .font('Courier-Bold')
    .fontSize(7.5)
    .fillColor(COLORS.white)
    .text(`${safeText(symbol)} IN`, PAGE_W - MARGIN_X - 240, 20, {
      width: 110,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });
  doc
    .font('Courier')
    .fontSize(7.1)
    .fillColor(COLORS.muted)
    .text(safeText(asOfLabel), PAGE_W - MARGIN_X - 125, 20, {
      width: 125,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });

  doc.strokeColor(COLORS.border).lineWidth(0.7).moveTo(MARGIN_X, 41).lineTo(PAGE_W - MARGIN_X, 41).stroke();
  doc.restore();
}

function drawFooter(doc: Doc, pageNum: number, totalPages: number): void {
  const yLine = PAGE_H - 34;
  doc.save();
  doc.strokeColor(COLORS.border).lineWidth(0.7).moveTo(MARGIN_X, yLine).lineTo(PAGE_W - MARGIN_X, yLine).stroke();
  const year = new Date().getFullYear();
  doc
    .font('Courier')
    .fontSize(6.4)
    .fillColor(COLORS.subtle)
    .text(
      `MOMENTUMSCAN TERMINAL  |  (c) ${year}  |  FOR RESEARCH ONLY, NOT INVESTMENT ADVICE - VERIFY WITH EXCHANGE FILINGS`,
      MARGIN_X,
      yLine + 9,
      { width: CONTENT_W - 80, lineBreak: false },
    );
  doc
    .font('Courier-Bold')
    .fontSize(7.2)
    .fillColor(COLORS.primaryBright)
    .text(`PG ${pageNum} / ${totalPages}`, PAGE_W - MARGIN_X - 74, yLine + 8.5, {
      width: 74,
      align: 'right',
      lineBreak: false,
    });
  doc.restore();
}

function drawMasthead(
  doc: Doc,
  opts: {
    code: 'CTLS' | 'GUID';
    eyebrow: string;
    companyName: string;
    symbol: string;
    sectorLabel: string;
    entityBasis: string;
    pagesTag: string;
    modelUsed: string;
    generatedAt: string;
    metaCols: Array<{ label: string; value: string; accent?: string }>;
  },
): number {
  const bannerH = 152;
  doc.save();
  doc.rect(0, 0, PAGE_W, bannerH).fill(COLORS.navyDark);
  doc.rect(0, 0, PAGE_W, 2.5).fill(COLORS.primary);

  doc.save();
  doc.opacity(0.06);
  doc.circle(PAGE_W - 30, 32, 130).fill(COLORS.primary);
  doc.restore();

  drawLogoMark(doc, MARGIN_X, 20, 26);
  doc
    .font('Courier-Bold')
    .fontSize(10.5)
    .fillColor(COLORS.primary)
    .text('MOMENTUMSCAN', MARGIN_X + 34, 28, { continued: true })
    .font('Courier')
    .fillColor(COLORS.muted)
    .text(`  |  ${opts.code}`, { lineBreak: false });

  doc.font('Courier').fontSize(6.6).fillColor(COLORS.subtle).text('GENERATED', PAGE_W - MARGIN_X - 165, 22, { width: 165, align: 'right', lineBreak: false });
  doc.font('Courier-Bold').fontSize(7.6).fillColor(COLORS.body).text(formatGeneratedTimestamp(opts.generatedAt), PAGE_W - MARGIN_X - 185, 32, { width: 185, align: 'right', lineBreak: false });

  doc.rect(MARGIN_X, 60, 5, 5).fill(COLORS.primary);
  doc.font('Courier-Bold').fontSize(7.3).fillColor(COLORS.primaryBright).text(safeText(opts.eyebrow).toUpperCase(), MARGIN_X + 11, 59, { width: CONTENT_W - 20, lineBreak: false, ellipsis: true });

  doc.font('Helvetica-Bold').fontSize(22).fillColor(COLORS.white).text(safeText(opts.companyName), MARGIN_X, 71, {
    width: CONTENT_W,
    lineBreak: false,
    ellipsis: true,
  });

  const shortModel = safeText(opts.modelUsed).split('/').pop()?.slice(0, 42) || 'NVIDIA NIM';
  const subText = `${safeText(opts.symbol)} IN  |  ${safeText(opts.entityBasis)} Basis  |  ${safeText(opts.sectorLabel).toUpperCase()}  |  ${shortModel}  |  ${opts.pagesTag}`;
  let subSize = 6.6;
  doc.font('Courier').fontSize(subSize);
  if (doc.widthOfString(subText) > CONTENT_W) subSize = 6.0;
  doc.font('Courier').fontSize(subSize);
  if (doc.widthOfString(subText) > CONTENT_W) subSize = 5.5;
  doc.font('Courier').fontSize(subSize).fillColor(COLORS.muted).text(subText, MARGIN_X, 98, {
    width: CONTENT_W,
    lineBreak: false,
    ellipsis: true,
  });

  doc.strokeColor('#2B3442').lineWidth(0.7).moveTo(MARGIN_X, 112).lineTo(PAGE_W - MARGIN_X, 112).stroke();

  const colW = CONTENT_W / opts.metaCols.length;
  opts.metaCols.forEach((col, i) => {
    const cx = MARGIN_X + i * colW;
    if (i > 0) {
      doc.strokeColor('#1F2733').lineWidth(0.6).moveTo(cx - 8, 119).lineTo(cx - 8, 144).stroke();
    }
    doc.font('Courier').fontSize(6.4).fillColor(COLORS.subtle).text(safeText(col.label).toUpperCase(), cx, 119, { width: colW - 14, lineBreak: false });
    const valStr = safeText(col.value);
    let vs = 9.0;
    doc.font('Courier-Bold').fontSize(vs);
    if (doc.widthOfString(valStr) > colW - 14) vs = 7.6;
    doc.font('Courier-Bold').fontSize(vs).fillColor(col.accent || COLORS.white).text(valStr, cx, 131, { width: colW - 14, lineBreak: false, ellipsis: true });
  });

  doc.rect(0, bannerH - 2, PAGE_W, 2).fill(COLORS.primary);
  doc.restore();
  return bannerH + 13;
}

function drawCalloutBox(
  doc: Doc,
  label: string,
  text: string,
  y: number,
  accent: string,
  bg: string,
): number {
  const clean = safeText(text);
  if (!clean) return y;
  const padX = 13;
  const innerW = CONTENT_W - padX * 2 - 4;
  doc.font('Helvetica').fontSize(8.2);
  const hText = doc.heightOfString(clean, { width: innerW, lineGap: 2.2 });
  const h = Math.max(36, 22 + hText + 9);

  doc.save();
  doc.roundedRect(MARGIN_X, y, CONTENT_W, h, 3).fillAndStroke(bg, COLORS.border);
  doc.rect(MARGIN_X, y, 3.2, h).fill(accent);
  doc.font('Courier-Bold').fontSize(6.9).fillColor(accent).text(safeText(label).toUpperCase(), MARGIN_X + padX, y + 7.5, { lineBreak: false });
  doc.font('Helvetica').fontSize(8.2).fillColor(COLORS.body).text(clean, MARGIN_X + padX, y + 19, { width: innerW, lineGap: 2.2 });
  doc.restore();
  return y + h + 9;
}

function measurePillWidth(doc: Doc, label: string, maxWidth = 112): number {
  const clean = safeText(label).toUpperCase();
  doc.font('Courier-Bold').fontSize(6.2);
  const tw = Math.min(maxWidth - 12, doc.widthOfString(clean));
  return Math.max(46, Math.ceil(tw + 12));
}

function drawPillRightAligned(
  doc: Doc,
  label: string,
  rightX: number,
  y: number,
  fg: string,
  bg: string,
  maxWidth = 112,
): number {
  const clean = safeText(label).toUpperCase();
  const w = measurePillWidth(doc, clean, maxWidth);
  const x = rightX - w;
  const h = 13.5;
  doc.save();
  doc.roundedRect(x, y, w, h, 2.5).fillColor(bg).fill();
  doc.roundedRect(x, y, w, h, 2.5).lineWidth(0.6).strokeColor(fg).strokeOpacity(0.55).stroke();
  doc.strokeOpacity(1);
  doc.font('Courier-Bold').fontSize(6.1).fillColor(fg).text(clean, x + 5, y + 3.9, {
    width: w - 10,
    align: 'center',
    lineBreak: false,
    ellipsis: true,
  });
  doc.restore();
  return w;
}

function catalystStatusPalette(status: string): { fg: string; bg: string } {
  const s = status.toUpperCase();
  if (s.includes('SCAL')) return { fg: COLORS.green, bg: COLORS.greenBg };
  if (s.includes('RAMP')) return { fg: COLORS.cyan, bg: COLORS.cyanBg };
  if (s.includes('COMMISS')) return { fg: COLORS.primaryBright, bg: COLORS.amberBg };
  return { fg: COLORS.amber, bg: COLORS.slateBg };
}

function guidanceVerdictPalette(status: GuidanceVerdict | string): { fg: string; bg: string } {
  const s = String(status).toUpperCase();
  if (s.includes('BEAT') || s.includes('RAIS')) return { fg: COLORS.emerald, bg: COLORS.emeraldBg };
  if (s.includes('DELIVER')) return { fg: COLORS.green, bg: COLORS.greenBg };
  if (s.includes('TRACK')) return { fg: COLORS.cyan, bg: COLORS.cyanBg };
  if (s.includes('PARTIAL')) return { fg: COLORS.amber, bg: COLORS.amberBg };
  if (s.includes('DELAY')) return { fg: COLORS.orange, bg: COLORS.orangeBg };
  if (s.includes('MISS')) return { fg: COLORS.red, bg: COLORS.redBg };
  return { fg: COLORS.muted, bg: COLORS.slateBg };
}

function drawSectionHeading(doc: Doc, label: string, countText: string, y: number): number {
  doc.save();
  doc.rect(MARGIN_X, y + 2, 3, 10).fill(COLORS.primary);
  doc.font('Courier-Bold').fontSize(8.1).fillColor(COLORS.ink).text(safeText(label).toUpperCase(), MARGIN_X + 9, y + 2.5, { lineBreak: false });
  if (countText) {
    doc.font('Courier').fontSize(7.0).fillColor(COLORS.muted).text(safeText(countText), PAGE_W - MARGIN_X - 180, y + 3, {
      width: 180,
      align: 'right',
      lineBreak: false,
    });
  }
  doc.strokeColor(COLORS.border).lineWidth(0.6).moveTo(MARGIN_X, y + 16).lineTo(PAGE_W - MARGIN_X, y + 16).stroke();
  doc.restore();
  return y + 22;
}

function drawSourcesPanel(
  doc: Doc,
  sources: ResearchSourceDoc[],
  yStart: number,
  onNewPage: () => number,
): number {
  if (!Array.isArray(sources) || sources.length === 0) return yStart;

  const estHeight = 28 + Math.min(sources.length, 2) * 30;
  let y = yStart;
  if (y + estHeight > CONTENT_BOTTOM) {
    y = onNewPage();
  }

  y = drawSectionHeading(doc, 'Source Documents & Filings Read', `${sources.length} indexed`, y);

  sources.forEach((src, i) => {
    const rowH = 29;
    if (y + rowH > CONTENT_BOTTOM) {
      y = onNewPage();
      y = drawSectionHeading(doc, 'Source Documents & Filings Read (Cont.)', '', y);
    }
    const bg = i % 2 === 0 ? COLORS.card : COLORS.rowAlt;
    const url = safeHttpUrl(src.url);
    const leftW = CONTENT_W - 220;
    const totalP = Number(src.pageCount || src.pagesRead || 0);
    const readP = Number(src.pagesRead || 0);
    const statusLabel =
      src.textStatus === 'extracted'
        ? `${readP}/${Math.max(readP, totalP)} pages read`
        : src.textStatus === 'scanned-or-empty'
          ? 'Scanned / image PDF (0 pages extracted)'
          : 'Header only';
    const statusColor =
      src.textStatus === 'extracted'
        ? COLORS.green
        : src.textStatus === 'scanned-or-empty'
          ? COLORS.amber
          : COLORS.subtle;

    const titleText = safeText(src.displayType || src.label || src.kind);
    const subLabel = safeText(src.label && src.label !== titleText ? src.label : '');
    const friendlyLink = url ? getFriendlyLinkLabel(url) : '';

    doc.save();
    doc.roundedRect(MARGIN_X, y, CONTENT_W, rowH - 2, 2.5).fillAndStroke(bg, COLORS.divider);

    doc
      .font('Helvetica-Bold')
      .fontSize(7.6)
      .fillColor(COLORS.ink)
      .text(titleText, MARGIN_X + 10, y + 5, {
        width: leftW,
        lineBreak: false,
        ellipsis: true,
      });

    // Clean clickable hyperlink ("View BSE Filing" / "View NSE Filing") backed by the FULL unmodified URL!
    if (url) {
      const linkText = subLabel ? `${subLabel}  -  ${friendlyLink}` : friendlyLink;
      doc
        .font('Courier-Bold')
        .fontSize(6.2)
        .fillColor(COLORS.cyan)
        .text(linkText, MARGIN_X + 10, y + 15.5, {
          width: leftW,
          lineBreak: false,
          ellipsis: true,
          link: url,
          underline: true,
        });
    } else if (subLabel) {
      doc.font('Courier').fontSize(6.1).fillColor(COLORS.subtle).text(subLabel, MARGIN_X + 10, y + 15.5, {
        width: leftW,
        lineBreak: false,
        ellipsis: true,
      });
    }

    const metaRightX = PAGE_W - MARGIN_X - 208;
    const metaTop = [safeText(src.kind).toUpperCase(), safeText(src.date || src.quarter)]
      .filter(Boolean)
      .join('  |  ');
    doc.font('Courier').fontSize(6.2).fillColor(COLORS.muted).text(metaTop, metaRightX, y + 5.5, {
      width: 198,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });
    doc.font('Courier-Bold').fontSize(6.2).fillColor(statusColor).text(statusLabel, metaRightX, y + 15.5, {
      width: 198,
      align: 'right',
      lineBreak: false,
    });

    doc.restore();
    y += rowH;
  });

  return y + 6;
}

function collectPdfStream(doc: Doc): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

// ==================== 1. GROWTH CATALYSTS PDF (CTLS) ====================

export async function generateGrowthCatalystsPdfBuffer(
  symbol: string,
  rawReport: GrowthCatalystsReport,
  rawDossier?: ChartFundamentalDossier | null,
): Promise<{ buffer: Buffer; filename: string }> {
  const report = sanitizePdfDataDeep(rawReport);
  const dossier = rawDossier ? sanitizePdfDataDeep(rawDossier) : null;
  const cleanSym = safeText(symbol || report.symbol).toUpperCase();

  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    bufferPages: true,
    info: {
      Title: `${cleanSym} Growth Catalysts Report`,
      Author: 'MomentumScan Terminal',
      Subject: `Forward Growth Catalysts as of ${safeText(report.as_of_label)}`,
    },
  });

  const bufferPromise = collectPdfStream(doc);
  paintObsidianCanvas(doc);

  const onNewPage = (): number => {
    doc.addPage({ size: 'A4', margin: 0 });
    paintObsidianCanvas(doc);
    drawInnerHeader(doc, 'CTLS', 'GROWTH CATALYSTS', cleanSym, report.as_of_label);
    return CONTENT_TOP_INNER;
  };

  const pagesTag = report.total_pages_read > 0
    ? `${report.total_pages_read}/${Math.max(report.total_pages_read, report.total_pages_available || 0)} pages read`
    : 'Filings metadata';

  let y = drawMasthead(doc, {
    code: 'CTLS',
    eyebrow: 'Forward Growth Catalysts Report',
    companyName: report.company_name || dossier?.companyName || cleanSym,
    symbol: cleanSym,
    sectorLabel: report.sector_label || dossier?.industry || dossier?.sector || 'NSE Equity',
    entityBasis: report.entity_basis || dossier?.entityBasis || 'Consolidated',
    pagesTag,
    modelUsed: report.model_used || 'nvidia/nemotron-3.5-super-vl-120b',
    generatedAt: report.generated_at,
    metaCols: [
      { label: 'Market Cap', value: formatMarketCap(dossier?.marketCapCr) },
      { label: 'As Of', value: report.as_of_label || report.q0_quarter || 'Latest' },
      { label: 'Catalysts Ranked', value: `${report.catalysts.length} Forward`, accent: COLORS.primaryBright },
      { label: 'ROCE / P/E', value: `${dossier?.rocePct != null ? `${dossier.rocePct.toFixed(1)}%` : 'N/A'} / ${dossier?.peRatio != null ? `${dossier.peRatio.toFixed(1)}x` : 'N/A'}` },
    ],
  });

  if (report.executive_summary) {
    y = drawCalloutBox(doc, 'Executive Summary', report.executive_summary, y, COLORS.primary, COLORS.iceBg);
  }
  if (report.coverage_note) {
    y = drawCalloutBox(doc, 'Source Coverage Note', report.coverage_note, y, COLORS.amber, COLORS.amberBg);
  }

  y = drawSectionHeading(doc, 'Ranked Forward Growth Catalysts', `${report.catalysts.length} Drivers`, y);

  report.catalysts.forEach((cat, idx) => {
    const innerPad = 10;
    const textX = MARGIN_X + 35;
    const textW = CONTENT_W - 46;
    const pal = catalystStatusPalette(cat.status);
    const pillW = measurePillWidth(doc, cat.status, 108);
    const titleMaxW = Math.max(120, textW - pillW - 10);

    const titleText = safeText(cat.title);
    const sumText = safeText(cat.summary);
    const impactText = safeText(cat.quantified_impact || cat.impact_metric);
    const timelineText = safeText(cat.target_timeline || cat.timeline);
    const srcText = safeText(cat.source_ref || cat.source_label);
    const url = safeHttpUrl(cat.source_url);

    // Measure with exact drawing fonts
    doc.font('Helvetica-Bold').fontSize(8.9);
    const titleH = doc.heightOfString(titleText, { width: titleMaxW, lineGap: 1.5 });
    doc.font('Helvetica').fontSize(8.0);
    const sumH = doc.heightOfString(sumText, { width: textW, lineGap: 2.1 });
    const topBlockH = Math.max(20, titleH + 4);
    const cardH = Math.max(58, 9 + topBlockH + 4 + sumH + 22);

    if (y + cardH > CONTENT_BOTTOM) {
      y = onNewPage();
      y = drawSectionHeading(doc, 'Ranked Forward Growth Catalysts (Cont.)', '', y);
    }

    const cardY = y;
    const bg = idx % 2 === 0 ? COLORS.card : COLORS.rowAlt;

    doc.save();
    doc.roundedRect(MARGIN_X, cardY, CONTENT_W, cardH, 3).fillAndStroke(bg, COLORS.border);
    doc.rect(MARGIN_X, cardY, 2.8, cardH).fill(pal.fg);

    // Rank badge (always anchored cleanly at top-left of card with explicit stroke/lineWidth reset)
    doc.save();
    doc.lineWidth(0.75).roundedRect(MARGIN_X + 9, cardY + 9, 18, 18, 3).fillAndStroke(COLORS.iceHeader, COLORS.primary);
    doc.font('Courier-Bold').fontSize(8.2).fillColor(COLORS.primaryBright).text(String(idx + 1), MARGIN_X + 9, cardY + 14.2, {
      width: 18,
      height: 12,
      align: 'center',
      lineBreak: false,
    });
    doc.restore();

    // Dynamic right-aligned status pill
    drawPillRightAligned(doc, cat.status, PAGE_W - MARGIN_X - innerPad, cardY + 9.5, pal.fg, pal.bg, 108);

    // Title (wraps cleanly if long without colliding with pill)
    doc.font('Helvetica-Bold').fontSize(8.9).fillColor(COLORS.ink).text(titleText, textX, cardY + 9.5, {
      width: titleMaxW,
      lineGap: 1.5,
    });

    // Summary prose
    doc.font('Helvetica').fontSize(8.0).fillColor(COLORS.body).text(sumText, textX, cardY + 9 + topBlockH + 4, {
      width: textW,
      lineGap: 2.1,
    });

    // Bottom metadata strip
    const footY = cardY + cardH - 16;
    doc.strokeColor(COLORS.divider).lineWidth(0.5).moveTo(textX, footY - 3).lineTo(PAGE_W - MARGIN_X - innerPad, footY - 3).stroke();

    const chips = [
      safeText(cat.category).toUpperCase(),
      impactText,
      timelineText ? `TIMELINE: ${timelineText}` : '',
    ].filter(Boolean).join('  |  ');

    const srcColW = 165;
    doc.font('Courier-Bold').fontSize(5.9).fillColor(COLORS.primaryBright).text(chips, textX, footY + 1.5, {
      width: textW - srcColW - 8,
      height: 10,
      lineBreak: false,
      ellipsis: true,
    });

    doc.font('Courier').fontSize(5.8).fillColor(url ? COLORS.cyan : COLORS.subtle).text(srcText, PAGE_W - MARGIN_X - innerPad - srcColW, footY + 1.5, {
      width: srcColW,
      height: 10,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
      ...(url ? { link: url } : {}),
    });

    doc.restore();
    y = cardY + cardH + 7;
  });

  y += 4;
  drawSourcesPanel(doc, report.sources_read, y, onNewPage);

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    drawFooter(doc, i + 1, range.count);
  }

  doc.end();
  const buffer = await bufferPromise;
  const dateSlug = new Date().toISOString().slice(0, 10);
  return { buffer, filename: `${cleanSym}_Growth_Catalysts_${dateSlug}.pdf` };
}

// ==================== 2. GUIDANCE TRACKER PDF (GUID) ====================

export async function generateGuidanceTrackerPdfBuffer(
  symbol: string,
  rawReport: GuidanceTrackerReport,
  rawDossier?: ChartFundamentalDossier | null,
): Promise<{ buffer: Buffer; filename: string }> {
  const report = sanitizePdfDataDeep(rawReport);
  const dossier = rawDossier ? sanitizePdfDataDeep(rawDossier) : null;
  const cleanSym = safeText(symbol || report.symbol).toUpperCase();

  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    bufferPages: true,
    info: {
      Title: `${cleanSym} Guidance & Execution Tracker`,
      Author: 'MomentumScan Terminal',
      Subject: `Guidance vs Delivery as of ${safeText(report.as_of_label)}`,
    },
  });

  const bufferPromise = collectPdfStream(doc);
  paintObsidianCanvas(doc);

  const onNewPage = (): number => {
    doc.addPage({ size: 'A4', margin: 0 });
    paintObsidianCanvas(doc);
    drawInnerHeader(doc, 'GUID', 'GUIDANCE TRACKER', cleanSym, report.as_of_label);
    return CONTENT_TOP_INNER;
  };

  const sc = report.scorecard || {
    delivered: 0,
    beat_raised: 0,
    on_track: 0,
    partial: 0,
    delayed: 0,
    missed: 0,
    pending: 0,
  };
  const isSingleQ = Number(report.transcript_count || 0) < 2;
  const pagesTag = report.total_pages_read > 0
    ? `${report.total_pages_read}/${Math.max(report.total_pages_read, report.total_pages_available || 0)} pages read`
    : 'Filings metadata';

  let y = drawMasthead(doc, {
    code: 'GUID',
    eyebrow: isSingleQ
      ? 'Management Guidance Baseline (No Prior Calls to Audit)'
      : 'Longitudinal Management Guidance & Execution Tracker',
    companyName: report.company_name || dossier?.companyName || cleanSym,
    symbol: cleanSym,
    sectorLabel: report.sector_label || dossier?.industry || dossier?.sector || 'NSE Equity',
    entityBasis: report.entity_basis || dossier?.entityBasis || 'Consolidated',
    pagesTag,
    modelUsed: report.model_used || 'nvidia/nemotron-3.5-super-vl-120b',
    generatedAt: report.generated_at,
    metaCols: [
      { label: 'Market Cap', value: formatMarketCap(dossier?.marketCapCr) },
      { label: 'As Of', value: report.as_of_label || report.q0_quarter || 'Latest' },
      { label: 'Commitments', value: `${report.items.length} Tracked`, accent: COLORS.primaryBright },
      {
        label: isSingleQ ? 'Audit Mode' : 'Hit Summary',
        value: isSingleQ ? 'Forward Baseline' : `${sc.delivered + sc.beat_raised} Hit · ${sc.on_track} OnTrk`,
        accent: isSingleQ ? COLORS.cyan : COLORS.green,
      },
    ],
  });

  // Honest Single-Quarter Baseline Banner
  if (isSingleQ) {
    y = drawCalloutBox(
      doc,
      'Single-Quarter Baseline',
      report.mode_banner || '1 Transcript Indexed — Forward Baseline Established (no prior calls to audit).',
      y,
      COLORS.cyan,
      COLORS.cyanBg,
    );
  }

  // 7-Status Scorecard Strip (generous inner width so "ON TRACK" and "BEAT/RAISED" never clip)
  const scCards: Array<{ label: string; count: number; fg: string; bg: string }> = [
    { label: 'DELIVERED', count: sc.delivered, fg: COLORS.green, bg: COLORS.greenBg },
    { label: 'BEAT/RAISED', count: sc.beat_raised, fg: COLORS.emerald, bg: COLORS.emeraldBg },
    { label: 'ON TRACK', count: sc.on_track, fg: COLORS.cyan, bg: COLORS.cyanBg },
    { label: 'PARTIAL', count: sc.partial, fg: COLORS.amber, bg: COLORS.amberBg },
    { label: 'DELAYED', count: sc.delayed, fg: COLORS.orange, bg: COLORS.orangeBg },
    { label: 'MISSED', count: sc.missed, fg: COLORS.red, bg: COLORS.redBg },
    { label: 'PENDING', count: sc.pending, fg: COLORS.muted, bg: COLORS.slateBg },
  ];
  const scGap = 4.5;
  const scW = (CONTENT_W - scGap * (scCards.length - 1)) / scCards.length;
  const scH = 40;
  scCards.forEach((card, i) => {
    const cx = MARGIN_X + i * (scW + scGap);
    doc.save();
    doc.roundedRect(cx, y, scW, scH, 3).fillAndStroke(card.bg, COLORS.border);
    doc.rect(cx, y, scW, 2.2).fill(card.fg);
    doc.font('Courier-Bold').fontSize(13.5).fillColor(card.fg).text(String(card.count), cx, y + 7.5, { width: scW, align: 'center', lineBreak: false });
    doc.font('Courier-Bold').fontSize(5.4).fillColor(COLORS.body).text(card.label, cx + 2, y + 26.5, { width: scW - 4, align: 'center', lineBreak: false });
    doc.restore();
  });
  y += scH + 10;

  if (report.executive_summary) {
    y = drawCalloutBox(doc, 'Execution Summary', report.executive_summary, y, COLORS.primary, COLORS.iceBg);
  }
  if (report.coverage_note) {
    y = drawCalloutBox(doc, 'Source Coverage Note', report.coverage_note, y, COLORS.amber, COLORS.amberBg);
  }

  y = drawSectionHeading(
    doc,
    isSingleQ ? 'Forward Guidance Baseline' : 'Longitudinal Guidance Audit',
    `${report.items.length} Commitments Tracked`,
    y,
  );

  report.items.forEach((item, idx) => {
    const innerPad = 10;
    const textX = MARGIN_X + 35;
    const textW = CONTENT_W - 46;
    const verdict = item.verdict || item.status;
    const pal = guidanceVerdictPalette(verdict);
    const pillW = measurePillWidth(doc, verdict, 108);
    const titleMaxW = Math.max(120, textW - pillW - 10);

    const titleText = safeText(item.commitment_title || item.title);
    const scopeText = safeText(item.scope || item.target_metric || report.entity_basis);
    const initialLine = item.initial_commitment ? `Initial: ${safeText(item.initial_commitment)}` : '';
    const latestLine = item.latest_outcome || item.latest_update ? `Latest: ${safeText(item.latest_outcome || item.latest_update)}` : '';
    const commText = safeText(item.audit_commentary || item.narrative);
    const srcPairRaw = [safeText(item.initial_source), safeText(item.latest_source)]
      .filter((v, i, a) => v && a.indexOf(v) === i)
      .join(' -> ');
    const srcPair = srcPairRaw.length > 68 ? `${srcPairRaw.slice(0, 65).replace(/[\s,;:-]+$/, '')}...` : srcPairRaw;
    const url = safeHttpUrl(item.source_url);

    // Measure with exact drawing fonts
    doc.font('Helvetica-Bold').fontSize(8.8);
    const titleH = doc.heightOfString(titleText, { width: titleMaxW, lineGap: 1.5 });
    const topBlockH = Math.max(19, titleH + 3);
    doc.font('Helvetica').fontSize(7.5);
    const initH = initialLine ? doc.heightOfString(initialLine, { width: textW, lineGap: 1.4 }) + 2.5 : 0;
    doc.font('Helvetica-Bold').fontSize(7.5);
    const latH = latestLine ? doc.heightOfString(latestLine, { width: textW, lineGap: 1.4 }) + 3 : 0;
    doc.font('Helvetica').fontSize(7.8);
    const commH = commText ? doc.heightOfString(commText, { width: textW, lineGap: 1.8 }) : 0;

    const cardH = Math.max(62, 9 + topBlockH + 4 + initH + latH + commH + 22);

    if (y + cardH > CONTENT_BOTTOM) {
      y = onNewPage();
      y = drawSectionHeading(doc, isSingleQ ? 'Forward Guidance Baseline (Cont.)' : 'Longitudinal Guidance Audit (Cont.)', '', y);
    }

    const cardY = y;
    const bg = idx % 2 === 0 ? COLORS.card : COLORS.rowAlt;

    doc.save();
    doc.roundedRect(MARGIN_X, cardY, CONTENT_W, cardH, 3).fillAndStroke(bg, COLORS.border);
    doc.rect(MARGIN_X, cardY, 2.8, cardH).fill(pal.fg);

    // Rank badge anchored cleanly at cardY + 9 (explicit save/restore + lineWidth reset)
    doc.save();
    doc.lineWidth(0.75).roundedRect(MARGIN_X + 9, cardY + 9, 18, 18, 3).fillAndStroke(COLORS.iceHeader, pal.fg);
    doc.font('Courier-Bold').fontSize(8.0).fillColor(pal.fg).text(String(idx + 1), MARGIN_X + 9, cardY + 14.2, {
      width: 18,
      height: 12,
      align: 'center',
      lineBreak: false,
    });
    doc.restore();

    // Dynamic right-aligned status pill
    drawPillRightAligned(doc, verdict, PAGE_W - MARGIN_X - innerPad, cardY + 9.5, pal.fg, pal.bg, 108);

    // Title
    doc.font('Helvetica-Bold').fontSize(8.8).fillColor(COLORS.ink).text(titleText, textX, cardY + 9.5, {
      width: titleMaxW,
      lineGap: 1.5,
    });

    let cy = cardY + 9 + topBlockH + 4;
    if (initialLine) {
      doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.muted).text(initialLine, textX, cy, { width: textW, lineGap: 1.4 });
      cy += initH;
    }
    if (latestLine) {
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(COLORS.body).text(latestLine, textX, cy, { width: textW, lineGap: 1.4 });
      cy += latH;
    }
    if (commText) {
      doc.font('Helvetica').fontSize(7.8).fillColor(COLORS.body).text(commText, textX, cy, { width: textW, lineGap: 1.8 });
    }

    // Bottom bar: generous single-line footer for SCOPE left + concise source citations right (zero bleed)
    const footY = cardY + cardH - 16;
    doc.strokeColor(COLORS.divider).lineWidth(0.5).moveTo(textX, footY - 3).lineTo(PAGE_W - MARGIN_X - innerPad, footY - 3).stroke();

    const srcColW = 248;
    doc.font('Courier-Bold').fontSize(5.9).fillColor(COLORS.primaryBright).text(`SCOPE: ${scopeText}`, textX, footY + 1.5, {
      width: textW - srcColW - 8,
      height: 10,
      lineBreak: false,
      ellipsis: true,
    });
    doc.font('Courier').fontSize(5.7).fillColor(url ? COLORS.cyan : COLORS.subtle).text(srcPair || safeText(item.source_label), PAGE_W - MARGIN_X - innerPad - srcColW, footY + 1.5, {
      width: srcColW,
      height: 10,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
      ...(url ? { link: url } : {}),
    });

    doc.restore();
    y = cardY + cardH + 6;
  });

  y += 4;
  drawSourcesPanel(doc, report.sources_read, y, onNewPage);

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    drawFooter(doc, i + 1, range.count);
  }

  doc.end();
  const buffer = await bufferPromise;
  const dateSlug = new Date().toISOString().slice(0, 10);
  return { buffer, filename: `${cleanSym}_Guidance_Tracker_${dateSlug}.pdf` };
}
