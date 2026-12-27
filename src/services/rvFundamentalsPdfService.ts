/**
 * RV/COMP Fundamental Snapshot Landscape PDF Generator
 *
 * Renders a crisp single-page landscape bento infographic matching the
 * visual design: Hero card (identity + TTM sales/profit + MCap staircase),
 * Valuation card (P/E year-of-earnings block chart + P/B & Div Yield gauges),
 * Profit quality card (100-square net margin waffle grid + 2x2 gauges),
 * and Who owns it card (segmented ownership bar + 5-column breakdown).
 */

import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import type {
  BenchmarkMetric,
  RvFundamentalsSnapshot,
  ShareholdingBucket,
} from './rvFundamentalsService.js';

type Doc = InstanceType<typeof PDFDocument>;

// Landscape A4
const PAGE_W = 841.89;
const PAGE_H = 595.28;
const PAD_X = 24;
const GAP = 14;
const INNER_W = PAGE_W - PAD_X * 2; // 793.89

const C = {
  bg: '#F4F6F9',
  card: '#FFFFFF',
  border: '#E2E8F0',
  divider: '#EEF2F6',
  ink: '#0F172A',
  body: '#334155',
  muted: '#64748B',
  subtle: '#94A3B8',
  blue: '#0B66E4',
  blueLight: '#BFD9FC',
  blueTrack: '#DCE8FA',
  blueChipBg: '#EBF3FF',
  teal: '#0D858E',
  tealLight: '#D8EEF0',
  tealChipBg: '#E6F5F6',
  green: '#0F9D58',
  red: '#DC2626',
  amber: '#D97706',
  amberLight: '#F3DFCA',
  peachBg: '#FEF3E7',
  pinkBg: '#FCEBF2',
  pink: '#B82D65',
  greyBlock: '#B8C1CC',
  greyTrack: '#E2E8F0',
};

let cachedLogo: Buffer | null | undefined;
function getLogoBuffer(): Buffer | null {
  if (cachedLogo !== undefined) return cachedLogo;
  try {
    const p = path.join(process.cwd(), 'static', 'img', 'icons', 'app-icon.png');
    if (fs.existsSync(p)) {
      const b = fs.readFileSync(p);
      if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
        cachedLogo = b;
        return b;
      }
    }
  } catch {}
  cachedLogo = null;
  return null;
}

function fmtMoneyCr(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return 'N/A';
  if (Math.abs(v) >= 100000) return `INR ${(v / 100000).toFixed(2)} L Cr`;
  return `INR ${Math.round(v).toLocaleString('en-IN')} Cr`;
}

function fmtPrice(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return 'N/A';
  return `INR ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function safe(v: unknown): string {
  return String(v ?? '')
    .replace(/\u20B9/g, 'INR ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00D7/g, 'x')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .trim();
}

function drawCard(doc: Doc, x: number, y: number, w: number, h: number): void {
  doc.save();
  doc.roundedRect(x, y, w, h, 10).fillAndStroke(C.card, C.border);
  doc.restore();
}

function drawBadgeIcon(
  doc: Doc,
  x: number,
  y: number,
  size: number,
  bg: string,
  fg: string,
  kind: 'wallet' | 'coins' | 'scale' | 'pie' | 'briefcase' | 'bank' | 'globe' | 'users' | 'dots',
): void {
  doc.save();
  doc.roundedRect(x, y, size, size, Math.min(7, size * 0.28)).fill(bg);
  const cx = x + size / 2;
  const cy = y + size / 2;
  doc.strokeColor(fg).fillColor(fg).lineWidth(1.25).lineCap('round').lineJoin('round');

  switch (kind) {
    case 'wallet':
      doc.roundedRect(cx - 5.5, cy - 4, 11, 8, 1.5).stroke();
      doc.rect(cx + 1.5, cy - 1.2, 4, 2.4).stroke();
      break;
    case 'coins':
      doc.circle(cx - 2, cy - 1.5, 3.2).stroke();
      doc.circle(cx + 2.2, cy + 2, 3.2).stroke();
      break;
    case 'scale':
      doc.moveTo(cx - 5, cy - 1.8).lineTo(cx + 5, cy - 1.8).stroke();
      doc.moveTo(cx, cy - 4.5).lineTo(cx, cy + 4.5).stroke();
      doc.moveTo(cx - 3, cy + 4.5).lineTo(cx + 3, cy + 4.5).stroke();
      doc.moveTo(cx - 4.5, cy - 1.8).lineTo(cx - 5.8, cy + 1.4).lineTo(cx - 2.6, cy + 1.4).closePath().stroke();
      doc.moveTo(cx + 4.5, cy - 1.8).lineTo(cx + 2.6, cy + 1.4).lineTo(cx + 5.8, cy + 1.4).closePath().stroke();
      break;
    case 'pie':
      doc.circle(cx, cy, 4.8).stroke();
      doc.moveTo(cx, cy - 4.8).lineTo(cx, cy).lineTo(cx + 4.4, cy + 1.4).stroke();
      break;
    case 'briefcase':
      doc.roundedRect(cx - 4.8, cy - 2.4, 9.6, 6.8, 1.2).stroke();
      doc.moveTo(cx - 2, cy - 2.4).lineTo(cx - 2, cy - 4.4).lineTo(cx + 2, cy - 4.4).lineTo(cx + 2, cy - 2.4).stroke();
      break;
    case 'bank':
      doc.moveTo(cx - 5, cy - 1.4).lineTo(cx, cy - 4.8).lineTo(cx + 5, cy - 1.4).closePath().stroke();
      doc.moveTo(cx - 3.5, cy - 1.2).lineTo(cx - 3.5, cy + 3.6).stroke();
      doc.moveTo(cx, cy - 1.2).lineTo(cx, cy + 3.6).stroke();
      doc.moveTo(cx + 3.5, cy - 1.2).lineTo(cx + 3.5, cy + 3.6).stroke();
      doc.moveTo(cx - 4.8, cy + 4.2).lineTo(cx + 4.8, cy + 4.2).stroke();
      break;
    case 'globe':
      doc.circle(cx, cy, 4.8).stroke();
      doc.moveTo(cx - 4.8, cy).lineTo(cx + 4.8, cy).stroke();
      doc.ellipse(cx, cy, 2.2, 4.8).stroke();
      break;
    case 'users':
      doc.circle(cx - 1.6, cy - 1.8, 2).stroke();
      doc.circle(cx + 2.5, cy - 1.4, 1.6).stroke();
      doc.moveTo(cx - 4.8, cy + 4).quadraticCurveTo(cx - 1.6, cy + 0.6, cx + 1.6, cy + 4).stroke();
      break;
    case 'dots':
      doc.circle(cx - 3, cy, 1).fill();
      doc.circle(cx, cy, 1).fill();
      doc.circle(cx + 3, cy, 1).fill();
      break;
  }
  doc.restore();
}

function drawGaugeTrack(
  doc: Doc,
  x: number,
  y: number,
  w: number,
  label: string,
  metric: BenchmarkMetric,
  suffix: string,
  fillColor: string,
  trackColor: string,
): void {
  const valStr = metric.value !== null ? `${metric.value.toFixed(2)}${suffix}` : 'N/A';

  doc.save();
  doc.font('Helvetica').fontSize(9).fillColor(C.body).text(label, x, y, { width: w - 65, lineBreak: false });
  doc
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .fillColor(C.ink)
    .text(valStr, x + w - 65, y - 1, { width: 65, align: 'right', lineBreak: false });

  const ty = y + 16;
  const th = 7;
  doc.roundedRect(x, ty, w, th, th / 2).fill(trackColor);

  const vals = [metric.value ?? 0, metric.industryMedian ?? 0].filter((v) => v > 0);
  const maxRef = vals.length > 0 ? Math.max(...vals) * 1.38 : 10;

  const pctPos = (v: number | null) => {
    if (v === null || !Number.isFinite(v)) return null;
    return Math.max(0.03, Math.min(0.97, v / maxRef));
  };

  const valPos = pctPos(metric.value);
  const medPos = pctPos(metric.industryMedian);

  if (valPos !== null) {
    const fw = Math.max(6, valPos * w);
    doc.roundedRect(x, ty, fw, th, th / 2).fill(fillColor);
    doc.circle(x + fw, ty + th / 2, 4.4).fillAndStroke(fillColor, C.card);
  }
  if (medPos !== null) {
    const mx = x + medPos * w;
    doc.rect(mx - 1.1, ty - 3.5, 2.2, th + 7).fill(C.ink);
  }

  doc
    .font('Helvetica')
    .fontSize(7.6)
    .fillColor(C.muted)
    .text(safe(metric.label), x, ty + 13, { width: w, lineBreak: false, ellipsis: true });
  doc.restore();
}

export async function generateRvFundamentalsPdfBuffer(
  snap: RvFundamentalsSnapshot,
): Promise<{ buffer: Buffer; filename: string }> {
  return await new Promise<{ buffer: Buffer; filename: string }>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 0,
      info: {
        Title: `${snap.companyName} (${snap.symbol}) - Fundamental Snapshot`,
        Author: 'MomentumScan',
        Subject: `RV/COMP Fundamental Snapshot for ${snap.symbol}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => {
      const safeSym = snap.symbol.replace(/[^A-Z0-9_-]/gi, '').slice(0, 24) || 'STOCK';
      resolve({ buffer: Buffer.concat(chunks), filename: `${safeSym}_Fundamentals_Snapshot.pdf` });
    });

    // Clean light canvas matching the attached mockup
    doc.rect(0, 0, PAGE_W, PAGE_H).fill(C.bg);

    // Compact MomentumScan Brand Strip
    const topStripY = 14;
    const logoBuf = getLogoBuffer();
    if (logoBuf) {
      doc.save();
      doc.roundedRect(PAD_X, topStripY, 20, 20, 4.5).clip();
      const dz = 20 * 1.28;
      doc.image(logoBuf, PAD_X - (dz - 20) / 2, topStripY - (dz - 20) / 2, { width: dz, height: dz });
      doc.restore();
    }
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor(C.ink)
      .text('MomentumScan', PAD_X + (logoBuf ? 26 : 0), topStripY + 5, { continued: true })
      .font('Helvetica')
      .fillColor(C.muted)
      .text('   -   Fundamental Snapshot', { lineBreak: false });

    const genStr = new Date(snap.generatedAt).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    });
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.muted)
      .text(`Generated ${genStr}  -  NSE & Screener.in`, PAGE_W - PAD_X - 240, topStripY + 6, {
        width: 240,
        align: 'right',
        lineBreak: false,
      });

    // ========== CARD 1: TOP HERO ==========
    const heroY = 44;
    const heroH = 122;
    drawCard(doc, PAD_X, heroY, INNER_W, heroH);

    const z1W = INNER_W * 0.35;
    const z2W = INNER_W * 0.25;
    const z3X = PAD_X + z1W + z2W;
    const z3W = INNER_W - z1W - z2W;

    // Zone Dividers
    doc.save().strokeColor(C.divider).lineWidth(1);
    doc.moveTo(PAD_X + z1W, heroY + 18).lineTo(PAD_X + z1W, heroY + heroH - 18).stroke();
    doc.moveTo(z3X, heroY + 18).lineTo(z3X, heroY + heroH - 18).stroke();
    doc.restore();

    // Zone 1: Identity & Price
    const z1X = PAD_X + 20;
    doc.save();
    doc.circle(z1X + 18, heroY + 34, 18).fill('#0F172A');
    doc
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor('#F5C451')
      .text(snap.symbol.slice(0, 2), z1X, heroY + 28, { width: 36, align: 'center', lineBreak: false });
    doc.restore();

    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor(C.ink)
      .text(safe(snap.symbol), z1X + 46, heroY + 20, { width: z1W - 76, lineBreak: false });
    doc
      .font('Helvetica')
      .fontSize(8.8)
      .fillColor(C.muted)
      .text(safe(snap.companyName), z1X + 46, heroY + 34, { width: z1W - 76, lineBreak: false, ellipsis: true });

    doc
      .font('Helvetica-Bold')
      .fontSize(24)
      .fillColor(C.ink)
      .text(fmtPrice(snap.close), z1X, heroY + 60, { continued: true, lineBreak: false });

    if (snap.changePct !== null) {
      const chgColor = snap.changePct >= 0 ? C.green : C.red;
      const arrow = snap.changePct >= 0 ? ' +' : ' ';
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(chgColor)
        .text(`${arrow}${snap.changePct.toFixed(2)}%`, { baseline: 'bottom', lineBreak: false });
    }

    doc
      .font('Helvetica')
      .fontSize(8.2)
      .fillColor(C.muted)
      .text(`${safe(snap.sector)}  >  ${safe(snap.industry)}`, z1X, heroY + 95, {
        width: z1W - 32,
        lineBreak: false,
        ellipsis: true,
      });

    // Zone 2: TTM Sales & Profit
    const z2X = PAD_X + z1W + 18;
    drawBadgeIcon(doc, z2X, heroY + 22, 26, C.peachBg, C.amber, 'wallet');
    doc.font('Helvetica').fontSize(8).fillColor(C.muted).text('Sales, last 12 months', z2X + 35, heroY + 21, {
      lineBreak: false,
    });
    doc.font('Helvetica-Bold').fontSize(14).fillColor(C.ink).text(fmtMoneyCr(snap.salesTtmCr), z2X + 35, heroY + 33, {
      width: z2W - 55,
      lineBreak: false,
    });

    doc.save().strokeColor(C.divider).lineWidth(0.8).moveTo(z2X, heroY + 61).lineTo(z3X - 18, heroY + 61).stroke().restore();

    drawBadgeIcon(doc, z2X, heroY + 73, 26, C.tealChipBg, C.teal, 'coins');
    doc.font('Helvetica').fontSize(8).fillColor(C.muted).text('Profit, last 12 months', z2X + 35, heroY + 72, {
      lineBreak: false,
    });
    doc.font('Helvetica-Bold').fontSize(14).fillColor(C.ink).text(fmtMoneyCr(snap.profitTtmCr), z2X + 35, heroY + 84, {
      width: z2W - 55,
      lineBreak: false,
    });

    // Zone 3: Market Cap Percentile Staircase
    const sx = z3X + 20;
    const sw = z3W - 40;
    doc.font('Helvetica-Bold').fontSize(14.5).fillColor(C.ink).text(fmtMoneyCr(snap.mcapCr), sx, heroY + 20, {
      width: sw * 0.55,
      lineBreak: false,
    });
    const rankLabel =
      snap.mcapRank === 1
        ? `Largest of ${snap.universeCount} on NSE`
        : snap.mcapRank !== null
          ? `Rank #${snap.mcapRank} of ${snap.universeCount} on NSE`
          : `${snap.capBucket} cap on NSE`;
    doc.font('Helvetica-Bold').fontSize(8.2).fillColor(C.body).text(rankLabel, sx + sw * 0.45, heroY + 24, {
      width: sw * 0.55,
      align: 'right',
      lineBreak: false,
    });

    const barAreaY = heroY + 46;
    const barAreaH = 44;
    const bins = snap.staircaseHeights.length || 30;
    const barGap = 2.6;
    const barW = (sw - barGap * (bins - 1)) / bins;
    snap.staircaseHeights.forEach((hNorm, i) => {
      const bh = Math.max(4, hNorm * barAreaH);
      const bx = sx + i * (barW + barGap);
      const by = barAreaY + (barAreaH - bh);
      doc.roundedRect(bx, by, barW, bh, 1.5).fill(i === snap.staircaseBin ? C.blue : C.blueLight);
    });

    // Axis line + Small / Mid / Large labels
    const axisY = barAreaY + barAreaH + 5;
    doc.save().strokeColor(C.border).lineWidth(0.8).moveTo(sx, axisY).lineTo(sx + sw, axisY).stroke().restore();
    const buckets: Array<{ name: 'Small' | 'Mid' | 'Large'; x: number; w: number }> = [
      { name: 'Small', x: sx, w: sw * 0.36 },
      { name: 'Mid', x: sx + sw * 0.36, w: sw * 0.28 },
      { name: 'Large', x: sx + sw * 0.64, w: sw * 0.36 },
    ];
    buckets.forEach((b) => {
      const active = snap.capBucket === b.name;
      if (active) {
        doc.save().strokeColor(C.blue).lineWidth(2).moveTo(b.x, axisY).lineTo(b.x + b.w, axisY).stroke().restore();
      }
      doc
        .font(active ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8)
        .fillColor(active ? C.blue : C.muted)
        .text(b.name, b.x, axisY + 5, { width: b.w, lineBreak: false });
    });

    // ========== MIDDLE ROW: VALUATION & PROFIT QUALITY ==========
    const midY = heroY + heroH + GAP;
    const midH = 250;
    const colW = (INNER_W - GAP) / 2;

    // LEFT CARD: Valuation
    drawCard(doc, PAD_X, midY, colW, midH);
    const vx = PAD_X + 20;
    const vw = colW - 40;
    drawBadgeIcon(doc, vx, midY + 18, 22, C.blueChipBg, C.blue, 'scale');
    doc.font('Helvetica-Bold').fontSize(11).fillColor(C.ink).text('Valuation', vx + 30, midY + 23, { lineBreak: false });
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.muted)
      .text(`Against ${snap.industryPeerCount} in its ${snap.peerScope}`, vx + vw - 160, midY + 25, {
        width: 160,
        align: 'right',
        lineBreak: false,
      });

    // Big P/E Hero
    const peStr = snap.pe !== null ? `${snap.pe.toFixed(2)}x` : 'N/A';
    doc.font('Helvetica-Bold').fontSize(26).fillColor(C.ink).text(peStr, vx, midY + 52, { lineBreak: false });
    const peWidth = doc.widthOfString(peStr);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.body).text('P/E', vx + peWidth + 8, midY + 64, { lineBreak: false });

    if (snap.peComparison !== 'na') {
      const chipTxt =
        snap.peComparison === 'above'
          ? 'Above its industry'
          : snap.peComparison === 'below'
            ? 'Below its industry'
            : 'In line with industry';
      const chipFg = snap.peComparison === 'below' ? C.green : C.blue;
      const chipBg = snap.peComparison === 'below' ? '#ECFDF5' : C.blueChipBg;
      doc.font('Helvetica-Bold').fontSize(7.5);
      const cw = doc.widthOfString(chipTxt) + 14;
      const cxChip = vx + peWidth + 32;
      doc.roundedRect(cxChip, midY + 60, cw, 16, 8).fill(chipBg);
      doc.fillColor(chipFg).text(chipTxt, cxChip, midY + 64.5, { width: cw, align: 'center', lineBreak: false });
    }

    // Blue year-of-earnings block chart
    const blocksY = midY + 88;
    const blockH = 22;
    const peVal = Math.max(0, snap.pe ?? 0);
    const maxBlocks = 30;
    const capped = peVal > maxBlocks;
    const displayFull = capped ? maxBlocks : Math.floor(peVal);
    const frac = capped ? 0 : peVal - displayFull;
    const blkGap = 2.6;
    const blkW = (vw - blkGap * (maxBlocks - 1)) / maxBlocks;

    for (let i = 0; i < displayFull; i++) {
      doc.roundedRect(vx + i * (blkW + blkGap), blocksY, blkW, blockH, 2.5).fill(C.blue);
    }
    if (frac > 0.08 && displayFull < maxBlocks) {
      doc.roundedRect(vx + displayFull * (blkW + blkGap), blocksY, Math.max(2.5, blkW * frac), blockH, 1.5).fill(C.blue);
    }
    if (capped) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.blue).text('+', vx + vw - 6, blocksY + 6, { lineBreak: false });
    }

    // Grey industry P/E blocks row
    const indPeVal = Math.max(0, snap.peIndustryMedian ?? 0);
    const indFull = Math.min(maxBlocks, Math.round(indPeVal));
    for (let i = 0; i < indFull; i++) {
      doc.roundedRect(vx + i * (blkW + blkGap), blocksY + blockH + 5, blkW, 5.5, 2).fill(C.greyBlock);
    }
    const blkCapY = blocksY + blockH + 15;
    doc
      .font('Helvetica')
      .fontSize(7.6)
      .fillColor(C.muted)
      .text(
        snap.peIndustryMedian !== null ? `Industry ${snap.peIndustryMedian.toFixed(2)}x` : 'Industry N/A',
        vx,
        blkCapY,
        { lineBreak: false },
      );
    if (snap.epsTtm !== null && snap.epsTtm > 0) {
      doc
        .font('Helvetica')
        .fontSize(7.4)
        .fillColor(C.muted)
        .text(`One block is a year of its INR ${snap.epsTtm.toFixed(2)} profit a share`, vx + 95, blkCapY, {
          width: vw - 95,
          align: 'right',
          lineBreak: false,
        });
    }

    // P/B & Dividend yield bullet tracks
    drawGaugeTrack(doc, vx, midY + 150, vw, 'P/B', snap.pb, 'x', C.blue, C.blueTrack);
    doc.save().strokeColor(C.divider).lineWidth(0.75).moveTo(vx, midY + 190).lineTo(vx + vw, midY + 190).stroke().restore();
    drawGaugeTrack(doc, vx, midY + 201, vw, 'Dividend yield', snap.dividendYield, '%', C.green, '#E2F2EA');

    // RIGHT CARD: Profit quality
    const px = PAD_X + colW + GAP;
    drawCard(doc, px, midY, colW, midH);
    const pqx = px + 20;
    const pqw = colW - 40;
    drawBadgeIcon(doc, pqx, midY + 18, 22, C.tealChipBg, C.teal, 'coins');
    doc.font('Helvetica-Bold').fontSize(11).fillColor(C.ink).text('Profit quality', pqx + 30, midY + 23, { lineBreak: false });

    const nmVal = snap.netMarginPct !== null ? Math.max(0, snap.netMarginPct) : 0;
    const nmText = snap.netMarginPct !== null ? `INR ${snap.netMarginPct.toFixed(2)}` : 'N/A';
    doc.font('Helvetica-Bold').fontSize(26).fillColor(C.ink).text(nmText, pqx, midY + 52, { lineBreak: false });
    const nmW = doc.widthOfString(nmText);
    doc
      .font('Helvetica')
      .fontSize(8.8)
      .fillColor(C.body)
      .text('kept of every INR 100 of sales', pqx + nmW + 8, midY + 64, { lineBreak: false });

    // 25 x 4 Waffle Grid (100 rounded squares representing 100% of sales)
    const wCols = 25;
    const wRows = 4;
    const sqGap = 2.4;
    const sqW = (pqw - sqGap * (wCols - 1)) / wCols;
    const sqH = 7.6;
    const waffleY = midY + 88;
    const filledFloat = Math.min(100, Math.max(0, nmVal));
    const filledFull = Math.floor(filledFloat);

    for (let r = 0; r < wRows; r++) {
      for (let c = 0; c < wCols; c++) {
        const idx = r * wCols + c;
        const sxSq = pqx + c * (sqW + sqGap);
        const sySq = waffleY + r * (sqH + sqGap);
        doc.roundedRect(sxSq, sySq, sqW, sqH, 1.5).fill(idx < filledFull ? C.teal : C.tealLight);
        if (idx === filledFull && filledFloat - filledFull > 0.08) {
          doc.roundedRect(sxSq, sySq, Math.max(2, sqW * (filledFloat - filledFull)), sqH, 1.2).fill(C.teal);
        }
      }
    }

    // 2 x 2 Mini Gauges
    const gGap = 22;
    const gw = (pqw - gGap) / 2;
    drawGaugeTrack(doc, pqx, midY + 142, gw, 'Operating margin', snap.operatingMargin, '%', C.teal, C.tealLight);
    drawGaugeTrack(doc, pqx + gw + gGap, midY + 142, gw, 'ROE', snap.roe, '%', C.teal, C.tealLight);
    doc.save().strokeColor(C.divider).lineWidth(0.75).moveTo(pqx, midY + 186).lineTo(pqx + pqw, midY + 186).stroke().restore();
    drawGaugeTrack(doc, pqx, midY + 196, gw, 'ROCE', snap.roce, '%', C.teal, C.tealLight);
    drawGaugeTrack(doc, pqx + gw + gGap, midY + 196, gw, 'Debt to equity', snap.debtToEquity, 'x', C.amber, C.amberLight);

    // ========== CARD 4: WHO OWNS IT ==========
    const ownY = midY + midH + GAP;
    const ownH = 148;
    drawCard(doc, PAD_X, ownY, INNER_W, ownH);

    const ox = PAD_X + 20;
    const ow = INNER_W - 40;
    drawBadgeIcon(doc, ox, ownY + 16, 22, C.pinkBg, C.pink, 'pie');
    doc.font('Helvetica-Bold').fontSize(11).fillColor(C.ink).text('Who owns it', ox + 30, ownY + 21, { lineBreak: false });

    const qNote =
      snap.shareholdingQuarter && snap.shareholdingPrevQuarter
        ? `Change from ${safe(snap.shareholdingPrevQuarter)} to ${safe(snap.shareholdingQuarter)}`
        : 'Change since the quarter before';
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.muted)
      .text(qNote, ox + ow - 220, ownY + 23, { width: 220, align: 'right', lineBreak: false });

    const bucketsList: ShareholdingBucket[] = snap.shareholding;
    if (bucketsList.length > 0) {
      const barY = ownY + 50;
      const barH = 38;
      const segGap = 3;
      const totalPct = bucketsList.reduce((acc, b) => acc + Math.max(0, b.pct), 0) || 100;
      const availW = ow - segGap * (bucketsList.filter((b) => b.pct > 0.1).length - 1);

      let bx = ox;
      const iconMap: Record<ShareholdingBucket['key'], 'briefcase' | 'bank' | 'globe' | 'users' | 'dots'> = {
        promoters: 'briefcase',
        dii: 'bank',
        fii: 'globe',
        public: 'users',
        others: 'dots',
      };

      bucketsList.forEach((b, idx) => {
        if (b.pct <= 0.1) return;
        const swSeg = Math.max(8, (b.pct / totalPct) * availW);
        doc.save();
        if (idx === 0 || idx === bucketsList.length - 1) {
          doc.roundedRect(bx, barY, swSeg, barH, 5).fill(b.color);
        } else {
          doc.rect(bx, barY, swSeg, barH).fill(b.color);
        }
        if (swSeg >= 28 && b.key !== 'others') {
          drawBadgeIcon(doc, bx + swSeg / 2 - 9, barY + barH / 2 - 9, 18, b.color, '#FFFFFF', iconMap[b.key]);
        }
        doc.restore();
        bx += swSeg + segGap;
      });

      // 5-Column Legend Row
      const legY = ownY + 99;
      const legColW = ow / bucketsList.length;
      const tintMap: Record<ShareholdingBucket['key'], { bg: string; fg: string }> = {
        promoters: { bg: C.blueChipBg, fg: '#1D6CF2' },
        dii: { bg: C.tealChipBg, fg: '#0D858E' },
        fii: { bg: C.peachBg, fg: '#D9680C' },
        public: { bg: C.pinkBg, fg: '#B82D65' },
        others: { bg: '#F1F5F9', fg: '#64748B' },
      };

      bucketsList.forEach((b, i) => {
        const lx = ox + i * legColW;
        drawBadgeIcon(doc, lx, legY, 16, tintMap[b.key].bg, tintMap[b.key].fg, iconMap[b.key]);
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(C.muted)
          .text(b.label, lx + 21, legY + 4, { width: legColW - 26, lineBreak: false, ellipsis: true });
        doc
          .font('Helvetica-Bold')
          .fontSize(13.5)
          .fillColor(C.ink)
          .text(`${b.pct.toFixed(2)}%`, lx, legY + 19, { width: legColW - 8, lineBreak: false });

        if (b.deltaPts !== null && Math.abs(b.deltaPts) >= 0.01) {
          const isUp = b.deltaPts > 0;
          doc
            .font('Helvetica-Bold')
            .fontSize(7.6)
            .fillColor(isUp ? C.green : C.red)
            .text(`${isUp ? '+' : ''}${b.deltaPts.toFixed(2)} pts`, lx, legY + 35, { lineBreak: false });
        }
      });
    } else {
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(C.muted)
        .text('Shareholding pattern data is currently unavailable for this symbol.', ox, ownY + 76, {
          width: ow,
          align: 'center',
        });
    }

    // Minimal Bottom Footer
    doc
      .font('Helvetica')
      .fontSize(7.2)
      .fillColor(C.subtle)
      .text(
        `© ${new Date().getFullYear()} MomentumScan  -  RV/COMP Fundamental Snapshot for ${snap.symbol}. Informational only; verify with official exchange filings.`,
        PAD_X,
        PAGE_H - 16,
        { width: INNER_W, align: 'center', lineBreak: false },
      );

    doc.end();
  });
}
