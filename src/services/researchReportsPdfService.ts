/**
 * Institutional Bloomberg Terminal Dark-Theme PDF Exporters for:
 *  - Growth Catalysts Report (`CTLS`)
 *  - Guidance & Execution Tracker Report (`GUID`)
 *
 * Mirrors the exact visual grammar of `concallAuditPdfService.ts` (`#0B0D10` obsidian canvas,
 * `#12161C` charcoal panels, `#FF8C00` Bloomberg amber accent, `Courier-Bold` / `Helvetica`,
 * clickable exchange links, honest coverage disclosure, and running `PG X / Y` footer).
 */

import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { ChartFundamentalDossier } from './chartProDossierService.js';
import type { ResearchSourceDoc } from './researchPackService.js';
import type {
  GrowthCatalystsReport,
  GuidanceStatus,
  GuidanceTrackerReport,
} from './researchReportsService.js';

type Doc = InstanceType<typeof PDFDocument>;

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89; // A4
const MARGIN_X = 38;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 519.28
const CONTENT_TOP_INNER = 60;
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
  amber: '#FFA726',
  amberBg: '#261A0B',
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

function safeText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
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
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function safeHttpUrl(u?: string | null): string | null {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : null;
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
  return `${datePart}, ${timePart.toUpperCase()}`.toUpperCase();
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
  doc
    .roundedRect(x, y, size, size, radius)
    .lineWidth(0.75)
    .strokeColor(COLORS.primary)
    .stroke();
  const pad = size * 0.24;
  const inner = size - pad * 2;
  const bw = inner * 0.22;
  const gap = inner * 0.17;
  const base = y + size - pad;
  doc.fillColor('#FF8C00').rect(x + pad, base - inner * 0.36, bw, inner * 0.36).fill();
  doc.fillColor('#FFA726').rect(x + pad + bw + gap, base - inner * 0.62, bw, inner * 0.62).fill();
  doc.fillColor('#F8FAFC').rect(x + pad + (bw + gap) * 2, base - inner * 0.92, bw, inner * 0.92).fill();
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
    .fontSize(7.6)
    .fillColor(COLORS.white)
    .text(`${safeText(symbol)} IN`, PAGE_W - MARGIN_X - 210, 20, {
      width: 120,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });
  doc
    .font('Courier')
    .fontSize(7.3)
    .fillColor(COLORS.muted)
    .text(safeText(asOfLabel), PAGE_W - MARGIN_X - 85, 20, {
      width: 85,
      align: 'right',
      lineBreak: false,
      ellipsis: true,
    });

  doc
    .strokeColor(COLORS.border)
    .lineWidth(0.7)
    .moveTo(MARGIN_X, 41)
    .lineTo(PAGE_W - MARGIN_X, 41)
    .stroke();
  doc.restore();
}

function drawFooter(doc: Doc, pageNum: number, totalPages: number): void {
  const yLine = PAGE_H - 34;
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
    modelUsed: string;
    generatedAt: string;
    metaCols: Array<{ label: string; value: string; accent?: string }>;
  },
): number {
  const bannerH = 152;
  doc.save();
  doc.rect(0, 0, PAGE_W, bannerH).fill(COLORS.navyDark);
  doc.rect(0, 0, PAGE_W, 2.5).fill(COLORS.primary);

  // subtle amber corner glow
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

  doc
    .font('Courier')
    .fontSize(6.6)
    .fillColor(COLORS.subtle)
    .text('GENERATED', PAGE_W - MARGIN_X - 165, 22, { width: 165, align: 'right', lineBreak: false });
  doc
    .font('Courier-Bold')
    .fontSize(7.6)
    .fillColor(COLORS.body)
    .text(formatGeneratedTimestamp(opts.generatedAt), PAGE_W - MARGIN_X - 185, 32, {
      width: 185,
      align: 'right',
      lineBreak: false,
    });

  // Eyebrow
  doc.rect(MARGIN_X, 60, 5, 5).fill(COLORS.primary);
  doc
    .font('Courier-Bold')
    .fontSize(7.3)
    .fillColor(COLORS.primaryBright)
    .text(safeText(opts.eyebrow).toUpperCase(), MARGIN_X + 11, 59, { lineBreak: false });

  // Title
  doc
    .font('Helvetica-Bold')
    .fontSize(22)
    .fillColor(COLORS.white)
    .text(safeText(opts.companyName), MARGIN_X, 71, {
      width: CONTENT_W,
      lineBreak: false,
      ellipsis: true,
    });

  // Subtitle
  const shortModel = safeText(opts.modelUsed).split('/').pop()?.slice(0, 42) || 'NVIDIA NIM';
  doc
    .font('Courier')
    .fontSize(7.2)
    .fillColor(COLORS.muted)
    .text(
      `${safeText(opts.symbol)} IN  |  ${safeText(opts.sectorLabel).toUpperCase()}  |  ${shortModel}`,
      MARGIN_X,
      98,
      { width: CONTENT_W, lineBreak: false, ellipsis: true },
    );

  // Horizontal rule above KPI meta strip
  doc
    .strokeColor('#2B3442')
    .lineWidth(0.7)
    .moveTo(MARGIN_X, 112)
    .lineTo(PAGE_W - MARGIN_X, 112)
    .stroke();

  const colW = CONTENT_W / opts.metaCols.length;
  opts.metaCols.forEach((col, i) => {
    const cx = MARGIN_X + i * colW;
    if (i > 0) {
      doc
        .strokeColor('#1F2733')
        .lineWidth(0.6)
        .moveTo(cx - 8, 119)
        .lineTo(cx - 8, 144)
        .stroke();
    }
    doc
      .font('Courier')
      .fontSize(6.5)
      .fillColor(COLORS.subtle)
      .text(safeText(col.label).toUpperCase(), cx, 119, { width: colW - 14, lineBreak: false });
    doc
      .font('Courier-Bold')
      .fontSize(9.5)
      .fillColor(col.accent || COLORS.white)
      .text(safeText(col.value), cx, 131, { width: colW - 14, lineBreak: false, ellipsis: true });
  });

  doc.rect(0, bannerH - 2, PAGE_W, 2).fill(COLORS.primary);
  doc.restore();
  return bannerH + 14;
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
  doc.font('Helvetica').fontSize(8.4);
  const hText = doc.heightOfString(clean, { width: innerW, lineGap: 2.3 });
  const h = Math.max(38, 22 + hText + 9);

  doc.save();
  doc.roundedRect(MARGIN_X, y, CONTENT_W, h, 3).fillAndStroke(bg, COLORS.border);
  doc.rect(MARGIN_X, y, 3.2, h).fill(accent);
  doc
    .font('Courier-Bold')
    .fontSize(7)
    .fillColor(accent)
    .text(safeText(label).toUpperCase(), MARGIN_X + padX, y + 8, { lineBreak: false });
  doc
    .font('Helvetica')
    .fontSize(8.4)
    .fillColor(COLORS.body)
    .text(clean, MARGIN_X + padX, y + 19, { width: innerW, lineGap: 2.3 });
  doc.restore();
  return y + h + 10;
}

function drawPill(
  doc: Doc,
  label: string,
  x: number,
  y: number,
  fg: string,
  bg: string,
  maxWidth = 96,
): number {
  const clean = safeText(label).toUpperCase();
  doc.font('Courier-Bold').fontSize(6.5);
  const tw = Math.min(maxWidth - 10, doc.widthOfString(clean));
  const w = Math.max(38, tw + 10);
  const h = 13.5;
  doc.save();
  doc
    .roundedRect(x, y, w, h, 2.5)
    .fillColor(bg)
    .fill();
  doc
    .roundedRect(x, y, w, h, 2.5)
    .lineWidth(0.6)
    .strokeColor(fg)
    .strokeOpacity(0.55)
    .stroke();
  doc.strokeOpacity(1);
  doc
    .font('Courier-Bold')
    .fontSize(6.3)
    .fillColor(fg)
    .text(clean, x + 5, y + 3.8, { width: w - 10, align: 'center', lineBreak: false, ellipsis: true });
  doc.restore();
  return w;
}

function catalystStatusPalette(status: string): { fg: string; bg: string } {
  const s = status.toLowerCase();
  if (s.includes('approv') || s.includes('active')) return { fg: COLORS.green, bg: COLORS.greenBg };
  if (s.includes('ramp') || s.includes('scal')) return { fg: COLORS.cyan, bg: COLORS.cyanBg };
  return { fg: COLORS.amber, bg: COLORS.amberBg };
}

function guidanceStatusPalette(status: GuidanceStatus | string): { fg: string; bg: string } {
  const s = String(status).toLowerCase();
  if (s.includes('deliver')) return { fg: COLORS.green, bg: COLORS.greenBg };
  if (s.includes('track')) return { fg: COLORS.cyan, bg: COLORS.cyanBg };
  if (s.includes('partial')) return { fg: COLORS.amber, bg: COLORS.amberBg };
  if (s.includes('miss')) return { fg: COLORS.red, bg: COLORS.redBg };
  return { fg: COLORS.muted, bg: COLORS.slateBg };
}

function drawSectionHeading(doc: Doc, label: string, countText: string, y: number): number {
  doc.save();
  doc.rect(MARGIN_X, y + 2, 3, 10).fill(COLORS.primary);
  doc
    .font('Courier-Bold')
    .fontSize(8.2)
    .fillColor(COLORS.ink)
    .text(safeText(label).toUpperCase(), MARGIN_X + 9, y + 2.5, { lineBreak: false });
  if (countText) {
    doc
      .font('Courier')
      .fontSize(7.1)
      .fillColor(COLORS.muted)
      .text(safeText(countText), PAGE_W - MARGIN_X - 150, y + 3, {
        width: 150,
        align: 'right',
        lineBreak: false,
      });
  }
  doc
    .strokeColor(COLORS.border)
    .lineWidth(0.6)
    .moveTo(MARGIN_X, y + 16)
    .lineTo(PAGE_W - MARGIN_X, y + 16)
    .stroke();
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

  const rowHBase = 29;
  const estHeight = 28 + Math.min(sources.length, 2) * rowHBase;
  let y = yStart;
  if (y + estHeight > CONTENT_BOTTOM) {
    y = onNewPage();
  }

  y = drawSectionHeading(doc, 'Source Documents & Filings Read', `${sources.length} indexed`, y);

  sources.forEach((src, i) => {
    const rowH = 26;
    if (y + rowH > CONTENT_BOTTOM) {
      y = onNewPage();
      y = drawSectionHeading(doc, 'Source Documents (Cont.)', '', y);
    }
    const bg = i % 2 === 0 ? COLORS.card : COLORS.rowAlt;
    const url = safeHttpUrl(src.url);
    const leftW = CONTENT_W - 196;
    const statusLabel =
      src.textStatus === 'extracted'
        ? `${src.pagesRead || src.pageCount || 0} pg read`
        : src.textStatus === 'scanned-or-empty'
          ? 'Scanned / image PDF'
          : 'Header only';
    const statusColor =
      src.textStatus === 'extracted'
        ? COLORS.green
        : src.textStatus === 'scanned-or-empty'
          ? COLORS.amber
          : COLORS.subtle;

    doc.save();
    doc.roundedRect(MARGIN_X, y, CONTENT_W, rowH - 2, 2.5).fillAndStroke(bg, COLORS.divider);

    // Title (clickable link)
    doc
      .font('Helvetica-Bold')
      .fontSize(7.6)
      .fillColor(url ? COLORS.primaryBright : COLORS.ink)
      .text(safeText(src.label || src.kind), MARGIN_X + 10, y + 4.5, {
        width: leftW,
        lineBreak: false,
        ellipsis: true,
        ...(url ? { link: url, underline: false } : {}),
      });

    const dateText = src.date || src.quarter || '';
    if (url) {
      doc
        .font('Courier')
        .fontSize(5.9)
        .fillColor(COLORS.subtle)
        .text(url.slice(0, 82), MARGIN_X + 10, y + 14.5, {
          width: leftW,
          lineBreak: false,
          ellipsis: true,
          link: url,
        });
    } else if (dateText) {
      doc
        .font('Courier')
        .fontSize(5.9)
        .fillColor(COLORS.subtle)
        .text(safeText(dateText), MARGIN_X + 10, y + 14.5, { width: leftW, lineBreak: false });
    }

    // Right metadata column — wide enough to avoid wrapping
    const metaRightX = PAGE_W - MARGIN_X - 186;
    const metaTop = [safeText(src.kind).toUpperCase(), safeText(dateText).slice(0, 14)]
      .filter(Boolean)
      .join('  |  ');
    doc
      .font('Courier')
      .fontSize(6.2)
      .fillColor(COLORS.muted)
      .text(metaTop, metaRightX, y + 5, { width: 176, align: 'right', lineBreak: false });
    doc
      .font('Courier-Bold')
      .fontSize(6.2)
      .fillColor(statusColor)
      .text(statusLabel, metaRightX, y + 14.5, { width: 176, align: 'right', lineBreak: false });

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
  report: GrowthCatalystsReport,
  dossier?: ChartFundamentalDossier | null,
): Promise<{ buffer: Buffer; filename: string }> {
  const cleanSym = safeText(symbol || report.symbol).toUpperCase();
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    bufferPages: true,
    info: {
      Title: `${cleanSym} Growth Catalysts Report`,
      Author: 'MomentumScan Terminal',
      Subject: `Growth Catalysts as of ${safeText(report.as_of_label)}`,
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

  let y = drawMasthead(doc, {
    code: 'CTLS',
    eyebrow: 'Growth Catalysts Report',
    companyName: report.company_name || dossier?.companyName || cleanSym,
    symbol: cleanSym,
    sectorLabel: report.sector_label || dossier?.industry || dossier?.sector || 'NSE Equity',
    modelUsed: report.model_used || 'nvidia/nemotron-3.5-super-vl-120b',
    generatedAt: report.generated_at,
    metaCols: [
      { label: 'Market Cap', value: formatMarketCap(dossier?.marketCapCr) },
      { label: 'As Of', value: report.as_of_label || 'Latest' },
      { label: 'Catalysts Ranked', value: `${report.catalysts.length} Drivers`, accent: COLORS.primaryBright },
      { label: 'ROCE / P/E', value: `${dossier?.rocePct != null ? `${dossier.rocePct.toFixed(1)}%` : 'N/A'}  /  ${dossier?.peRatio != null ? `${dossier.peRatio.toFixed(1)}x` : 'N/A'}` },
    ],
  });

  if (report.executive_summary) {
    y = drawCalloutBox(doc, 'Executive Summary', report.executive_summary, y, COLORS.primary, COLORS.iceBg);
  }
  if (report.coverage_note) {
    y = drawCalloutBox(doc, 'Source Coverage Note', report.coverage_note, y, COLORS.amber, COLORS.amberBg);
  }

  y = drawSectionHeading(
    doc,
    'Ranked Growth Catalysts',
    `${report.catalysts.length} Forward-Looking Drivers`,
    y,
  );

  report.catalysts.forEach((cat, idx) => {
    const innerPad = 11;
    const textX = MARGIN_X + 34;
    const textW = CONTENT_W - 44;

    doc.font('Helvetica').fontSize(8.2);
    const sumH = doc.heightOfString(safeText(cat.summary), { width: textW, lineGap: 2.2 });
    const metaLineH = 14;
    const cardH = Math.max(54, 24 + sumH + metaLineH + 6);

    if (y + cardH > CONTENT_BOTTOM) {
      y = onNewPage();
      y = drawSectionHeading(doc, 'Ranked Growth Catalysts (Cont.)', '', y);
    }

    const bg = idx % 2 === 0 ? COLORS.card : COLORS.rowAlt;
    const pal = catalystStatusPalette(cat.status);
    const url = safeHttpUrl(cat.source_url);

    doc.save();
    doc.roundedRect(MARGIN_X, y, CONTENT_W, cardH, 3).fillAndStroke(bg, COLORS.border);
    doc.rect(MARGIN_X, y, 2.6, cardH).fill(pal.fg);

    // Rank badge
    doc
      .roundedRect(MARGIN_X + 9, y + 9, 18, 18, 3)
      .fillColor(COLORS.iceHeader)
      .fill();
    doc
      .roundedRect(MARGIN_X + 9, y + 9, 18, 18, 3)
      .lineWidth(0.6)
      .strokeColor(COLORS.primary)
      .strokeOpacity(0.6)
      .stroke();
    doc.strokeOpacity(1);
    doc
      .font('Courier-Bold')
      .fontSize(8)
      .fillColor(COLORS.primaryBright)
      .text(String(idx + 1), MARGIN_X + 9, y + 14.5, { width: 18, align: 'center', lineBreak: false });

    // Status pill right
    const pillW = drawPill(doc, cat.status, PAGE_W - MARGIN_X - 78, y + 9, pal.fg, pal.bg, 68);

    // Title
    const titleMaxW = textW - pillW - 14;
    doc
      .font('Helvetica-Bold')
      .fontSize(9.1)
      .fillColor(COLORS.ink)
      .text(safeText(cat.title), textX, y + 9.5, {
        width: titleMaxW,
        lineBreak: false,
        ellipsis: true,
      });

    // Summary prose
    doc
      .font('Helvetica')
      .fontSize(8.2)
      .fillColor(COLORS.body)
      .text(safeText(cat.summary), textX, y + 24, { width: textW, lineGap: 2.2 });

    // Bottom metadata strip
    const footY = y + cardH - 15;
    doc
      .strokeColor(COLORS.divider)
      .lineWidth(0.5)
      .moveTo(textX, footY - 3)
      .lineTo(PAGE_W - MARGIN_X - innerPad, footY - 3)
      .stroke();

    const chips = [
      cat.category ? safeText(cat.category).toUpperCase() : '',
      cat.impact_metric ? safeText(cat.impact_metric).slice(0, 38) : '',
      cat.timeline ? `TARGET: ${safeText(cat.timeline)}` : '',
    ].filter(Boolean).join('  |  ');

    doc
      .font('Courier-Bold')
      .fontSize(5.9)
      .fillColor(COLORS.primaryBright)
      .text(chips, textX, footY + 1.2, {
        width: textW - 140,
        height: 10,
        lineBreak: false,
        ellipsis: true,
      });

    const srcLblClean = safeText(cat.source_label);
    const srcDateClean = safeText(cat.source_date);
    const srcText = srcDateClean && !srcLblClean.toLowerCase().includes(srcDateClean.toLowerCase())
      ? `${srcLblClean} · ${srcDateClean}`
      : srcLblClean;
    doc
      .font('Courier')
      .fontSize(5.9)
      .fillColor(url ? COLORS.cyan : COLORS.subtle)
      .text(srcText, PAGE_W - MARGIN_X - 144, footY + 1.2, {
        width: 133,
        height: 10,
        align: 'right',
        lineBreak: false,
        ellipsis: true,
        ...(url ? { link: url } : {}),
      });

    doc.restore();
    y += cardH + 7;
  });

  y += 4;
  drawSourcesPanel(doc, report.sources_read, y, onNewPage);

  // Stamp PG X / Y across all buffered pages
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    drawFooter(doc, i + 1, range.count);
  }

  doc.end();
  const buffer = await bufferPromise;
  const dateSlug = new Date().toISOString().slice(0, 10);
  const filename = `${cleanSym}_Growth_Catalysts_${dateSlug}.pdf`;
  return { buffer, filename };
}

// ==================== 2. GUIDANCE TRACKER PDF (GUID) ====================

export async function generateGuidanceTrackerPdfBuffer(
  symbol: string,
  report: GuidanceTrackerReport,
  dossier?: ChartFundamentalDossier | null,
): Promise<{ buffer: Buffer; filename: string }> {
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

  const sc = report.scorecard || { delivered: 0, on_track: 0, partial: 0, pending: 0, missed: 0 };

  let y = drawMasthead(doc, {
    code: 'GUID',
    eyebrow: 'Management Guidance & Execution Tracker',
    companyName: report.company_name || dossier?.companyName || cleanSym,
    symbol: cleanSym,
    sectorLabel: report.sector_label || dossier?.industry || dossier?.sector || 'NSE Equity',
    modelUsed: report.model_used || 'nvidia/nemotron-3.5-super-vl-120b',
    generatedAt: report.generated_at,
    metaCols: [
      { label: 'Market Cap', value: formatMarketCap(dossier?.marketCapCr) },
      { label: 'As Of', value: report.as_of_label || 'Latest' },
      { label: 'Commitments', value: `${report.items.length} Tracked`, accent: COLORS.primaryBright },
      { label: 'Execution Hit', value: `${sc.delivered} Deliv · ${sc.on_track} On Track`, accent: COLORS.green },
    ],
  });

  // Scorecard Strip
  const scCards: Array<{ label: string; count: number; fg: string; bg: string }> = [
    { label: 'DELIVERED', count: sc.delivered, fg: COLORS.green, bg: COLORS.greenBg },
    { label: 'ON TRACK', count: sc.on_track, fg: COLORS.cyan, bg: COLORS.cyanBg },
    { label: 'PARTIAL', count: sc.partial, fg: COLORS.amber, bg: COLORS.amberBg },
    { label: 'PENDING', count: sc.pending, fg: COLORS.muted, bg: COLORS.slateBg },
    { label: 'MISSED', count: sc.missed, fg: COLORS.red, bg: COLORS.redBg },
  ];
  const scGap = 7;
  const scW = (CONTENT_W - scGap * (scCards.length - 1)) / scCards.length;
  const scH = 42;
  scCards.forEach((card, i) => {
    const cx = MARGIN_X + i * (scW + scGap);
    doc.save();
    doc.roundedRect(cx, y, scW, scH, 3).fillAndStroke(card.bg, COLORS.border);
    doc.rect(cx, y, scW, 2.2).fill(card.fg);
    doc
      .font('Courier-Bold')
      .fontSize(15)
      .fillColor(card.fg)
      .text(String(card.count), cx, y + 8, { width: scW, align: 'center', lineBreak: false });
    doc
      .font('Courier-Bold')
      .fontSize(6.2)
      .fillColor(COLORS.body)
      .text(card.label, cx, y + 28, { width: scW, align: 'center', lineBreak: false });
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
    'Longitudinal Guidance Audit',
    `${report.items.length} Commitments Tracked`,
    y,
  );

  report.items.forEach((item, idx) => {
    const textX = MARGIN_X + 34;
    const textW = CONTENT_W - 44;

    const initialLine = item.initial_commitment ? `Initial: ${safeText(item.initial_commitment)}` : '';
    const latestLine = item.latest_update ? `Latest: ${safeText(item.latest_update)}` : '';
    const narr = safeText(item.narrative);

    doc.font('Helvetica').fontSize(7.5);
    const initH = initialLine ? doc.heightOfString(initialLine, { width: textW, lineGap: 1.4 }) + 2.5 : 0;
    // Must measure latestLine using the exact bold font used during rendering so 2-line wraps never collide
    doc.font('Helvetica-Bold').fontSize(7.5);
    const latH = latestLine ? doc.heightOfString(latestLine, { width: textW, lineGap: 1.4 }) + 3.5 : 0;
    doc.font('Helvetica').fontSize(7.8);
    const narrH = narr ? doc.heightOfString(narr, { width: textW, lineGap: 1.7 }) : 0;

    const cardH = Math.max(58, 24 + initH + latH + narrH + 16);

    if (y + cardH > CONTENT_BOTTOM) {
      y = onNewPage();
      y = drawSectionHeading(doc, 'Longitudinal Guidance Audit (Cont.)', '', y);
    }

    const bg = idx % 2 === 0 ? COLORS.card : COLORS.rowAlt;
    const pal = guidanceStatusPalette(item.status);
    const url = safeHttpUrl(item.source_url);

    doc.save();
    doc.roundedRect(MARGIN_X, y, CONTENT_W, cardH, 3).fillAndStroke(bg, COLORS.border);
    doc.rect(MARGIN_X, y, 2.8, cardH).fill(pal.fg);

    // Rank box
    doc.roundedRect(MARGIN_X + 9, y + 9, 18, 18, 3).fillColor(COLORS.iceHeader).fill();
    doc
      .roundedRect(MARGIN_X + 9, y + 9, 18, 18, 3)
      .lineWidth(0.6)
      .strokeColor(pal.fg)
      .strokeOpacity(0.55)
      .stroke();
    doc.strokeOpacity(1);
    doc
      .font('Courier-Bold')
      .fontSize(7.8)
      .fillColor(pal.fg)
      .text(String(idx + 1), MARGIN_X + 9, y + 14.5, { width: 18, align: 'center', lineBreak: false });

    // Status pill right
    const pillW = drawPill(doc, item.status, PAGE_W - MARGIN_X - 78, y + 9, pal.fg, pal.bg, 68);

    // Title
    doc
      .font('Helvetica-Bold')
      .fontSize(8.8)
      .fillColor(COLORS.ink)
      .text(safeText(item.title), textX, y + 9.5, {
        width: textW - pillW - 14,
        lineBreak: false,
        ellipsis: true,
      });

    let cy = y + 24;
    if (initialLine) {
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(COLORS.muted)
        .text(initialLine, textX, cy, { width: textW, lineGap: 1.5 });
      cy += initH;
    }
    if (latestLine) {
      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(COLORS.body)
        .text(latestLine, textX, cy, { width: textW, lineGap: 1.5 });
      cy += latH;
    }
    if (narr) {
      doc
        .font('Helvetica')
        .fontSize(7.9)
        .fillColor(COLORS.body)
        .text(narr, textX, cy, { width: textW, lineGap: 1.9 });
    }

    // Bottom bar
    const footY = y + cardH - 14;
    doc
      .strokeColor(COLORS.divider)
      .lineWidth(0.5)
      .moveTo(textX, footY - 2.5)
      .lineTo(PAGE_W - MARGIN_X - 10, footY - 2.5)
      .stroke();
    doc
      .font('Courier-Bold')
      .fontSize(6.1)
      .fillColor(COLORS.primaryBright)
      .text(
        item.target_metric ? `TARGET: ${safeText(item.target_metric)}` : '',
        textX,
        footY + 1.2,
        { width: textW - 160, height: 10, lineBreak: false, ellipsis: true },
      );

    const srcLblClean = safeText(item.source_label);
    const srcDateClean = safeText(item.source_date);
    const srcText = srcDateClean && !srcLblClean.toLowerCase().includes(srcDateClean.toLowerCase())
      ? `${srcLblClean} · ${srcDateClean}`
      : srcLblClean;
    doc
      .font('Courier')
      .fontSize(5.9)
      .fillColor(url ? COLORS.cyan : COLORS.subtle)
      .text(srcText, PAGE_W - MARGIN_X - 154, footY + 1.2, {
        width: 143,
        height: 10,
        align: 'right',
        lineBreak: false,
        ellipsis: true,
        ...(url ? { link: url } : {}),
      });

    doc.restore();
    y += cardH + 5;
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
  const filename = `${cleanSym}_Guidance_Tracker_${dateSlug}.pdf`;
  return { buffer, filename };
}
