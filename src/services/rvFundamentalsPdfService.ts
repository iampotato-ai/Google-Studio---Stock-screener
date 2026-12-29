/**
 * RV/COMP Fundamental Snapshot Landscape PDF Generator
 *
 * Renders a crisp single-page landscape bento infographic in Bloomberg Terminal
 * style: dark obsidian canvas, charcoal panels, amber (#FF8C00) accents, phosphor
 * data colors, Hero card, Valuation P/E block chart, Profit quality waffle grid,
 * and Who owns it segmented bar.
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
  bg: '#0B0D10',         // Terminal Obsidian Canvas
  card: '#12161C',       // Panel Surface
  cardAlt: '#171C24',    // Elevated / Sub-panel
  border: '#262E3A',     // Crisp Steel Hairline
  divider: '#1E2530',    // Internal Divider
  ink: '#F8FAFC',        // Primary Crisp White
  body: '#CBD5E1',       // Secondary Silver
  muted: '#94A3B8',      // Label Grey
  subtle: '#64748B',     // Footer / Meta Grey
  amber: '#FF8C00',      // Signature Bloomberg Orange
  amberBright: '#FFA726',
  amberLight: '#2B1F0F', // Amber Track
  amberChipBg: '#261A0B',
  blue: '#38BDF8',       // Terminal Data Cyan
  blueLight: '#1E2D3D',
  blueTrack: '#1A2633',
  blueChipBg: '#102233',
  teal: '#14B8A6',       // Terminal Teal
  tealLight: '#16282B',
  tealChipBg: '#0E2626',
  green: '#00C853',      // Phosphor Green
  greenTrack: '#10281A',
  greenChipBg: '#0C261A',
  red: '#FF3D57',        // Terminal Red
  pinkBg: '#2B1520',
  pink: '#F472B6',
  greyBlock: '#334155',
  greyTrack: '#1F2937',
  otherChipBg: '#1E242E',
  otherFg: '#94A3B8',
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

function drawCard(doc: Doc, x: number, y: number, w: number, h: number, accentTop = false): void {
  doc.save();
  doc.roundedRect(x, y, w, h, 3).fillAndStroke(C.card, C.border);
  if (accentTop) {
    doc.rect(x, y, w, 2).fill(C.amber);
  }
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
  doc.roundedRect(x, ty, w, th, 2).fill(trackColor);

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
    doc.roundedRect(x, ty, fw, th, 2).fill(fillColor);
    doc.circle(x + fw, ty + th / 2, 4.2).fillAndStroke(fillColor, C.card);
  }
  if (medPos !== null) {
    const mx = x + medPos * w;
    doc.rect(mx - 1.1, ty - 3.5, 2.2, th + 7).fill(C.amberBright);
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

    // Bloomberg Terminal obsidian canvas
    doc.rect(0, 0, PAGE_W, PAGE_H).fill(C.bg);

    // Full-bleed Bloomberg amber top hairline
    doc.rect(0, 0, PAGE_W, 2.5).fill(C.amber);

    // Compact Bloomberg-style terminal header bar
    const topStripY = 12;
    const logoBuf = getLogoBuffer();
    if (logoBuf) {
      doc.save();
      doc.roundedRect(PAD_X, topStripY, 20, 20, 3).clip();
      const dz = 20 * 1.28;
      doc.image(logoBuf, PAD_X - (dz - 20) / 2, topStripY - (dz - 20) / 2, { width: dz, height: dz });
      doc.restore();
    }
    doc
      .font('Courier-Bold')
      .fontSize(9.2)
      .fillColor(C.amber)
      .text('MOMENTUMSCAN', PAD_X + (logoBuf ? 26 : 0), topStripY + 5, { continued: true, characterSpacing: 0.4 })
      .font('Courier')
      .fillColor(C.subtle)
      .text('  |  ', { continued: true })
      .font('Courier-Bold')
      .fillColor(C.ink)
      .text('DES', { continued: true })
      .font('Courier')
      .fillColor(C.muted)
      .text('  FUNDAMENTAL SNAPSHOT', { lineBreak: false });

    const genStr = new Date(snap.generatedAt).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }).toUpperCase();
    doc
      .font('Courier')
      .fontSize(7.6)
      .fillColor(C.muted)
      .text(`${genStr}  |  NSE / SCREENER`, PAGE_W - PAD_X - 240, topStripY + 6, {
        width: 240,
        align: 'right',
        lineBreak: false,
      });

    // Subtle divider under top strip
    doc.save().strokeColor(C.border).lineWidth(0.7).moveTo(PAD_X, 37).lineTo(PAGE_W - PAD_X, 37).stroke().restore();

    // ========== CARD 1: TOP HERO ==========
    const heroY = 44;
    const heroH = 122;
    drawCard(doc, PAD_X, heroY, INNER_W, heroH, true);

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
    doc.roundedRect(z1X, heroY + 16, 36, 36, 3).fillAndStroke(C.amberChipBg, C.amber);
    doc
      .font('Courier-Bold')
      .fontSize(12.5)
      .fillColor(C.amberBright)
      .text(snap.symbol.slice(0, 2), z1X, heroY + 28, { width: 36, align: 'center', lineBreak: false });
    doc.restore();

    doc
      .font('Courier-Bold')
      .fontSize(11.5)
      .fillColor(C.amberBright)
      .text(`${safe(snap.symbol)} IN`, z1X + 46, heroY + 20, { width: z1W - 76, lineBreak: false });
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
    drawBadgeIcon(doc, z2X, heroY + 22, 26, C.amberChipBg, C.amber, 'wallet');
    doc.font('Courier-Bold').fontSize(7).fillColor(C.muted).text('SALES (TTM)', z2X + 35, heroY + 22, {
      lineBreak: false,
      characterSpacing: 0.4,
    });
    doc.font('Helvetica-Bold').fontSize(14).fillColor(C.ink).text(fmtMoneyCr(snap.salesTtmCr), z2X + 35, heroY + 33, {
      width: z2W - 55,
      lineBreak: false,
    });

    doc.save().strokeColor(C.divider).lineWidth(0.8).moveTo(z2X, heroY + 61).lineTo(z3X - 18, heroY + 61).stroke().restore();

    drawBadgeIcon(doc, z2X, heroY + 73, 26, C.tealChipBg, C.teal, 'coins');
    doc.font('Courier-Bold').fontSize(7).fillColor(C.muted).text('NET PROFIT (TTM)', z2X + 35, heroY + 73, {
      lineBreak: false,
      characterSpacing: 0.4,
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
      doc.roundedRect(bx, by, barW, bh, 1).fill(i === snap.staircaseBin ? C.amber : C.greyBlock);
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
        doc.save().strokeColor(C.amber).lineWidth(2).moveTo(b.x, axisY).lineTo(b.x + b.w, axisY).stroke().restore();
      }
      doc
        .font(active ? 'Courier-Bold' : 'Courier')
        .fontSize(7.5)
        .fillColor(active ? C.amberBright : C.muted)
        .text(b.name.toUpperCase(), b.x, axisY + 5, { width: b.w, lineBreak: false });
    });

    // ========== MIDDLE ROW: VALUATION & PROFIT QUALITY ==========
    const midY = heroY + heroH + GAP;
    const midH = 250;
    const colW = (INNER_W - GAP) / 2;

    // LEFT CARD: Valuation
    drawCard(doc, PAD_X, midY, colW, midH);
    const vx = PAD_X + 20;
    const vw = colW - 40;
    drawBadgeIcon(doc, vx, midY + 18, 22, C.amberChipBg, C.amber, 'scale');
    doc.font('Courier-Bold').fontSize(9.5).fillColor(C.amberBright).text('VALUATION', vx + 30, midY + 23, {
      lineBreak: false,
      characterSpacing: 0.5,
    });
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
    doc.font('Courier-Bold').fontSize(9).fillColor(C.amber).text('P/E', vx + peWidth + 8, midY + 64, { lineBreak: false });

    if (snap.peComparison !== 'na') {
      const chipTxt =
        snap.peComparison === 'above'
          ? 'ABOVE INDUSTRY'
          : snap.peComparison === 'below'
            ? 'BELOW INDUSTRY'
            : 'IN LINE';
      const chipFg = snap.peComparison === 'below' ? C.green : C.amberBright;
      const chipBg = snap.peComparison === 'below' ? C.greenChipBg : C.amberChipBg;
      doc.font('Courier-Bold').fontSize(6.6);
      const cw = doc.widthOfString(chipTxt) + 12;
      const cxChip = vx + peWidth + 32;
      doc.roundedRect(cxChip, midY + 60, cw, 15, 2).fillAndStroke(chipBg, chipFg);
      doc.fillColor(chipFg).text(chipTxt, cxChip, midY + 64.5, { width: cw, align: 'center', lineBreak: false });
    }

    // Amber year-of-earnings block chart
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
      doc.roundedRect(vx + i * (blkW + blkGap), blocksY, blkW, blockH, 1).fill(C.amber);
    }
    if (frac > 0.08 && displayFull < maxBlocks) {
      doc.roundedRect(vx + displayFull * (blkW + blkGap), blocksY, Math.max(2.5, blkW * frac), blockH, 1).fill(C.amber);
    }
    if (capped) {
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.amberBright).text('+', vx + vw - 6, blocksY + 6, { lineBreak: false });
    }

    // Slate industry P/E blocks row
    const indPeVal = Math.max(0, snap.peIndustryMedian ?? 0);
    const indFull = Math.min(maxBlocks, Math.round(indPeVal));
    for (let i = 0; i < indFull; i++) {
      doc.roundedRect(vx + i * (blkW + blkGap), blocksY + blockH + 5, blkW, 5.5, 1).fill(C.greyBlock);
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
    drawGaugeTrack(doc, vx, midY + 201, vw, 'Dividend yield', snap.dividendYield, '%', C.green, C.greenTrack);

    // RIGHT CARD: Profit quality
    const px = PAD_X + colW + GAP;
    drawCard(doc, px, midY, colW, midH);
    const pqx = px + 20;
    const pqw = colW - 40;
    drawBadgeIcon(doc, pqx, midY + 18, 22, C.tealChipBg, C.teal, 'coins');
    doc.font('Courier-Bold').fontSize(9.5).fillColor(C.amberBright).text('PROFIT QUALITY', pqx + 30, midY + 23, {
      lineBreak: false,
      characterSpacing: 0.5,
    });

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
    doc.font('Courier-Bold').fontSize(9.5).fillColor(C.amberBright).text('OWNERSHIP (HDS)', ox + 30, ownY + 21, {
      lineBreak: false,
      characterSpacing: 0.5,
    });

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
      const segColorMap: Record<ShareholdingBucket['key'], string> = {
        promoters: C.amber,
        dii: C.teal,
        fii: C.blue,
        public: C.pink,
        others: '#334155',
      };

      bucketsList.forEach((b, idx) => {
        if (b.pct <= 0.1) return;
        const segCol = segColorMap[b.key] || b.color;
        const swSeg = Math.max(8, (b.pct / totalPct) * availW);
        doc.save();
        if (idx === 0 || idx === bucketsList.length - 1) {
          doc.roundedRect(bx, barY, swSeg, barH, 2.5).fill(segCol);
        } else {
          doc.rect(bx, barY, swSeg, barH).fill(segCol);
        }
        if (swSeg >= 28 && b.key !== 'others') {
          drawBadgeIcon(doc, bx + swSeg / 2 - 9, barY + barH / 2 - 9, 18, segCol, '#0B0D10', iconMap[b.key]);
        }
        doc.restore();
        bx += swSeg + segGap;
      });

      // 5-Column Legend Row
      const legY = ownY + 99;
      const legColW = ow / bucketsList.length;
      const tintMap: Record<ShareholdingBucket['key'], { bg: string; fg: string }> = {
        promoters: { bg: C.amberChipBg, fg: C.amberBright },
        dii: { bg: C.tealChipBg, fg: C.teal },
        fii: { bg: C.blueChipBg, fg: C.blue },
        public: { bg: C.pinkBg, fg: C.pink },
        others: { bg: C.otherChipBg, fg: C.otherFg },
      };

      bucketsList.forEach((b, i) => {
        const lx = ox + i * legColW;
        drawBadgeIcon(doc, lx, legY, 16, tintMap[b.key].bg, tintMap[b.key].fg, iconMap[b.key]);
        doc
          .font('Courier-Bold')
          .fontSize(7.4)
          .fillColor(C.muted)
          .text(b.label.toUpperCase(), lx + 21, legY + 4.5, { width: legColW - 26, lineBreak: false, ellipsis: true });
        doc
          .font('Helvetica-Bold')
          .fontSize(13.5)
          .fillColor(C.ink)
          .text(`${b.pct.toFixed(2)}%`, lx, legY + 19, { width: legColW - 8, lineBreak: false });

        if (b.deltaPts !== null && Math.abs(b.deltaPts) >= 0.01) {
          const isUp = b.deltaPts > 0;
          doc
            .font('Courier-Bold')
            .fontSize(7.4)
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

    // Bloomberg Terminal Bottom Footer
    doc.save().strokeColor(C.border).lineWidth(0.6).moveTo(PAD_X, PAGE_H - 22).lineTo(PAGE_W - PAD_X, PAGE_H - 22).stroke().restore();
    doc
      .font('Courier')
      .fontSize(6.8)
      .fillColor(C.subtle)
      .text(
        `MOMENTUMSCAN TERMINAL  |  DES ${snap.symbol}  |  (c) ${new Date().getFullYear()}  |  INFORMATIONAL ONLY - VERIFY WITH OFFICIAL EXCHANGE FILINGS`,
        PAD_X,
        PAGE_H - 16,
        { width: INNER_W, align: 'center', lineBreak: false },
      );

    doc.end();
  });
}
