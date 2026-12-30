/**
 * Deterministic Stock Storyline SVG / 2x PNG / Landscape PDF Engine (`STORY`)
 *
 * ZERO AI image generation — every coordinate, rupee price, Catmull-Rom curve segment,
 * callout card, and leader stem is computed programmatically for 100% numeric accuracy.
 *
 * Exports:
 *  - renderStorylineSvg(report, 'light' | 'dark')  -> crisp 1600x1120 SVG string
 *  - packStorylineCallouts(...)                    -> pure adaptive 2-band AABB packer (unit-testable)
 *  - renderStorylinePngBuffer(svg)                 -> 3200x2240 PNG via @resvg/resvg-js + bundled Noto Sans
 *  - renderStorylinePdfBuffer(report, pngBuffer)   -> 1-page landscape PDFKit wrapper
 */

import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { Resvg } from '@resvg/resvg-js';
import type { StockStorylineReport, StorylineMilestone } from './stockStorylineService.js';

export type StorylineTheme = 'light' | 'dark';

export const CANVAS_W = 1600;
export const CANVAS_H = 1120;
export const PLOT_L = 82;
export const PLOT_R = 1492;
export const PLOT_T = 360;
export const PLOT_B = 1044;
export const PLOT_W = PLOT_R - PLOT_L;
export const PLOT_H = PLOT_B - PLOT_T;

interface Palette {
  bg: string;
  bgCard: string;
  cardBorder: string;
  titleText: string;
  subText: string;
  bodyText: string;
  accent: string;
  accent2: string;
  accent3: string;
  preCurve: string;
  postCurve: string;
  areaTop: string;
  areaTopOpacity: string;
  areaBot: string;
  areaBotOpacity: string;
  grid: string;
  axisText: string;
  pinBgPre: string;
  pinBgPost: string;
  pinText: string;
  calloutBg: string;
  calloutHeaderPre: string;
  calloutHeaderPost: string;
  calloutBorder: string;
  calloutInfBg: string;
  calloutInfBorder: string;
  calloutText: string;
  stemPre: string;
  stemPost: string;
  ribbonBg: string;
  ribbonText: string;
  pillShadow: string;
  troughText: string;
  footerText: string;
}

const PALETTES: Record<StorylineTheme, Palette> = {
  light: {
    bg: '#f7faf9',
    bgCard: '#ffffff',
    cardBorder: '#d8e3df',
    titleText: '#0b1926',
    subText: '#475569',
    bodyText: '#1e293b',
    accent: '#059669',
    accent2: '#0f766e',
    accent3: '#33658a',
    preCurve: '#4b647d',
    postCurve: '#10b981',
    areaTop: '#10b981',
    areaTopOpacity: '0.22',
    areaBot: '#4b647d',
    areaBotOpacity: '0.02',
    grid: '#dce5e2',
    axisText: '#64748b',
    pinBgPre: '#2e4c67',
    pinBgPost: '#059669',
    pinText: '#ffffff',
    calloutBg: '#ffffff',
    calloutHeaderPre: '#2c4863',
    calloutHeaderPost: '#0f766e',
    calloutBorder: '#cbd8d3',
    calloutInfBg: '#ecfdf5',
    calloutInfBorder: '#10b981',
    calloutText: '#1e293b',
    stemPre: '#64748b',
    stemPost: '#059669',
    ribbonBg: '#10b981',
    ribbonText: '#ffffff',
    pillShadow: 'rgba(15, 23, 42, 0.08)',
    troughText: '#0f172a',
    footerText: '#64748b',
  },
  dark: {
    bg: '#0b0f16',
    bgCard: '#111827',
    cardBorder: '#243247',
    titleText: '#f8fafc',
    subText: '#94a3b8',
    bodyText: '#cbd5e1',
    accent: '#10b981',
    accent2: '#14b8a6',
    accent3: '#38bdf8',
    preCurve: '#52708f',
    postCurve: '#10b981',
    areaTop: '#10b981',
    areaTopOpacity: '0.24',
    areaBot: '#0f172a',
    areaBotOpacity: '0.02',
    grid: '#1e293b',
    axisText: '#7e90a8',
    pinBgPre: '#38587a',
    pinBgPost: '#10b981',
    pinText: '#0b0f16',
    calloutBg: '#111827',
    calloutHeaderPre: '#1e334a',
    calloutHeaderPost: '#0f5c4d',
    calloutBorder: '#2a3a52',
    calloutInfBg: '#0b241e',
    calloutInfBorder: '#10b981',
    calloutText: '#e2e8f0',
    stemPre: '#64748b',
    stemPost: '#34d399',
    ribbonBg: '#0f766e',
    ribbonText: '#ecfdf5',
    pillShadow: 'rgba(0, 0, 0, 0.35)',
    troughText: '#f1f5f9',
    footerText: '#64748b',
  },
};

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PackedCallout {
  milestone: StorylineMilestone;
  pinX: number;
  pinY: number;
  box: Rect;
  band: 'upper' | 'lower';
  headerLines: string[];
  wrappedBullets: string[][];
}

function escXml(v: unknown): string {
  return String(v ?? '')
    .replace(/[→➔➜]/g, 'to')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtInr(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

/**
 * Conservative deterministic line wrapper (calibrated for Noto Sans in both Browser & Resvg).
 */
export function wrapTextLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= maxCharsPerLine) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      cur = w.length > maxCharsPerLine ? `${w.slice(0, maxCharsPerLine - 1)}…` : w;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length + 2) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.,;:\s…]+$/, '').slice(0, maxCharsPerLine - 1)}…`;
  }
  return lines;
}

export function rectsOverlap(a: Rect, b: Rect, pad = 0): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/**
 * Computes nice rounded Y-axis ticks covering [minVal, maxVal] with generous vertical headroom
 * so upper and lower callout bands fit cleanly around any curve geometry.
 */
function niceYScale(minVal: number, maxVal: number): { yMin: number; yMax: number; ticks: number[] } {
  const span = Math.max(10, maxVal - minVal);
  const padLo = span * 0.34;
  const padHi = span * 0.32;
  const rawMin = Math.max(0, minVal - padLo);
  const rawMax = maxVal + padHi;
  const rawStep = (rawMax - rawMin) / 6;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = mult * mag;
  const yMin = Math.max(0, Math.floor(rawMin / step) * step);
  const yMax = Math.ceil(rawMax / step) * step;
  const ticks: number[] = [];
  for (let t = yMin; t <= yMax + step * 0.01; t += step) ticks.push(Math.round(t));
  return { yMin, yMax: Math.max(yMax, yMin + step), ticks };
}

/**
 * Builds smooth Catmull-Rom cubic Bezier SVG path through points.
 */
function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

/**
 * Samples points along a piecewise polyline corridor so AABB collision tests avoid the price curve.
 */
function buildCurveObstacles(pts: Array<{ x: number; y: number }>, halfThickness = 14): Rect[] {
  const obs: Rect[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const steps = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 28));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      obs.push({ x: x - halfThickness, y: y - halfThickness, w: halfThickness * 2, h: halfThickness * 2 });
    }
  }
  return obs;
}

export interface Seg2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Pure helper computing exact orthogonal 90° elbow stem segments for a packed callout.
 * Shared by packer collision checks, SVG renderer, and unit tests.
 */
export function computeStemSegments(c: { box: Rect; band: 'upper' | 'lower'; pinX: number; pinY: number }): Seg2D[] {
  const anchorX = Math.max(c.box.x + 18, Math.min(c.box.x + c.box.w - 18, c.pinX));
  const anchorY = c.band === 'upper' ? c.box.y + c.box.h : c.box.y;
  if (Math.abs(anchorX - c.pinX) < 1.5) {
    return [{ x1: c.pinX, y1: anchorY, x2: c.pinX, y2: c.pinY }];
  }
  const elbowY =
    c.band === 'upper'
      ? Math.min(c.pinY - 22, anchorY + 14)
      : Math.max(c.pinY + 22, anchorY - 14);
  return [
    { x1: anchorX, y1: anchorY, x2: anchorX, y2: elbowY },
    { x1: anchorX, y1: elbowY, x2: c.pinX, y2: elbowY },
    { x1: c.pinX, y1: elbowY, x2: c.pinX, y2: c.pinY },
  ];
}

/**
 * Exact intersection test between an axis-aligned segment and a rectangle.
 */
export function segmentIntersectsRect(seg: Seg2D, r: Rect, pad = 0): boolean {
  const minX = Math.min(seg.x1, seg.x2);
  const maxX = Math.max(seg.x1, seg.x2);
  const minY = Math.min(seg.y1, seg.y2);
  const maxY = Math.max(seg.y1, seg.y2);
  return !(
    maxX + pad < r.x ||
    minX - pad > r.x + r.w ||
    maxY + pad < r.y ||
    minY - pad > r.y + r.h
  );
}

/**
 * Adaptive Symmetric Order-Preserving 2-Band AABB Callout Packer.
 * Initializes every card centered directly on `pin.x`, resolves collisions symmetrically
 * around `pin.x`, checks stem-vs-card intersections jointly (flipping to the opposite band
 * whenever a stem would cross another card), and staggers 2 crisp rows when >4 cards share a band.
 */
export function packStorylineCallouts(params: {
  milestones: StorylineMilestone[];
  pinCoords: Array<{ x: number; y: number }>;
  curvePts: Array<{ x: number; y: number }>;
  labelObstacles: Rect[];
  bounds?: Rect;
}): PackedCallout[] {
  const bounds: Rect = params.bounds || { x: PLOT_L + 6, y: PLOT_T + 6, w: PLOT_W - 12, h: PLOT_H - 36 };
  const curveObs = buildCurveObstacles(params.curvePts, 13);
  const staticObs: Rect[] = [...curveObs, ...params.labelObstacles];

  const count = params.milestones.length;
  const cardW = count >= 8 ? 284 : count >= 7 ? 296 : 314;
  const maxChars = Math.floor((cardW - 24) / 6.1);

  type Measured = {
    milestone: StorylineMilestone;
    pin: { x: number; y: number };
    w: number;
    h: number;
    headerLines: string[];
    wrappedBullets: string[][];
    band: 'upper' | 'lower';
    x: number;
    y: number;
  };

  // Clean structured 2-row header: Line 1 = "[01] Q2 FY27 — Phase", Line 2 = "Nov 2026 • ₹4,922" (+ optional call day %)
  const measured: Measured[] = params.milestones.map((m, idx) => {
    const pin = params.pinCoords[idx] || { x: bounds.x + 80, y: bounds.y + bounds.h / 2 };
    const line1Raw = `${m.quarterOrEventLabel} — ${m.phaseTitle}`;
    const line1 = wrapTextLines(line1Raw, Math.floor((cardW - 44) / 5.75), 1)[0] || m.quarterOrEventLabel;
    const callTag =
      m.callDayRetPct !== null && Number.isFinite(m.callDayRetPct)
        ? ` • ${m.callDayRetPct > 0 ? '+' : ''}${m.callDayRetPct.toFixed(1)}% call day`
        : '';
    const line2 = `${m.displayMonth} • ${fmtInr(m.closePrice)}${callTag}`;
    const headerLines = [line1, line2];
    const wrappedBullets = (m.bullets || []).slice(0, 3).map(b => wrapTextLines(`• ${b}`, maxChars, 2));
    const headerH = 40;
    const bulletLineCount = wrappedBullets.reduce((s, lines) => s + lines.length, 0);
    const bodyH = 12 + bulletLineCount * 13.5 + Math.max(0, wrappedBullets.length - 1) * 2.5;
    return {
      milestone: m,
      pin,
      w: cardW,
      h: headerH + bodyH,
      headerLines,
      wrappedBullets,
      band: 'upper',
      x: 0,
      y: 0,
    };
  });

  // 1. Balance pins across upper & lower bands using vertical clearance AND preventing >4 pins in one band
  const ordered = [...measured].sort((a, b) => a.pin.x - b.pin.x);
  const maxPerBand = Math.max(3, Math.ceil(count / 2));
  const midY = bounds.y + bounds.h * 0.52;
  const upperList: Measured[] = [];
  const lowerList: Measured[] = [];

  for (const it of ordered) {
    const wantUpper = it.pin.y >= midY;
    if (wantUpper && upperList.length < maxPerBand) {
      it.band = 'upper';
      upperList.push(it);
    } else if (!wantUpper && lowerList.length < maxPerBand) {
      it.band = 'lower';
      lowerList.push(it);
    } else if (upperList.length < lowerList.length) {
      it.band = 'upper';
      upperList.push(it);
    } else {
      it.band = 'lower';
      lowerList.push(it);
    }
  }

  // 2. Symmetric collision resolution centered on each card's own pin.x (preserving left-to-right order!)
  const relaxRowSymmetric = (row: Measured[], gap = 12) => {
    if (!row.length) return;
    row.sort((a, b) => a.pin.x - b.pin.x);
    for (const it of row) {
      it.x = Math.max(bounds.x, Math.min(bounds.x + bounds.w - it.w, it.pin.x - it.w / 2));
    }
    for (let iter = 0; iter < 12; iter++) {
      let moved = false;
      for (let i = 0; i < row.length - 1; i++) {
        const a = row[i];
        const b = row[i + 1];
        const overlap = (a.x + a.w + gap) - b.x;
        if (overlap > 0.2) {
          const shift = overlap / 2;
          a.x = Math.max(bounds.x, a.x - shift);
          b.x = Math.min(bounds.x + bounds.w - b.w, b.x + shift);
          moved = true;
        }
      }
      if (!moved) break;
    }
    for (let i = 1; i < row.length; i++) {
      const minX = row[i - 1].x + row[i - 1].w + gap;
      if (row[i].x < minX) row[i].x = minX;
    }
    const last = row[row.length - 1];
    if (last.x + last.w > bounds.x + bounds.w) {
      last.x = bounds.x + bounds.w - last.w;
      for (let i = row.length - 2; i >= 0; i--) {
        const maxX = row[i + 1].x - gap - row[i].w;
        if (row[i].x > maxX) row[i].x = maxX;
      }
    }
    if (row[0].x < bounds.x) row[0].x = bounds.x;
  };

  const placedItems: Array<{ box: Rect; band: 'upper' | 'lower'; pinX: number; pinY: number; stems: Seg2D[] }> = [];

  const isStemClear = (candBox: Rect, candBand: 'upper' | 'lower', pinX: number, pinY: number, checkStems = true): boolean => {
    if (!checkStems) return true;
    const candStems = computeStemSegments({ box: candBox, band: candBand, pinX, pinY });
    for (const p of placedItems) {
      // Candidate card must not cover any already-placed pin's stem
      if (p.stems.some(seg => segmentIntersectsRect(seg, candBox, 2))) return false;
      // Candidate stem must not cross through or behind any already-placed card
      if (candStems.some(seg => segmentIntersectsRect(seg, p.box, 2))) return false;
    }
    return true;
  };

  const isFree = (cand: Rect, candBand: 'upper' | 'lower', pinX: number, pinY: number, gap = 7, checkStems = true): boolean => {
    if (
      cand.x < bounds.x - 0.5 ||
      cand.y < bounds.y - 0.5 ||
      cand.x + cand.w > bounds.x + bounds.w + 0.5 ||
      cand.y + cand.h > bounds.y + bounds.h + 0.5
    ) {
      return false;
    }
    if (placedItems.some(p => rectsOverlap(cand, p.box, gap))) return false;
    if (staticObs.some(o => rectsOverlap(cand, o, 4))) return false;
    if (!isStemClear(cand, candBand, pinX, pinY, checkStems)) return false;
    return true;
  };

  const fitsSingleRowCleanly = (bandItems: Measured[], gap = 12): boolean => {
    if (bandItems.length <= 1) return true;
    const totalW = bandItems.reduce((s, it) => s + it.w, 0) + (bandItems.length - 1) * gap;
    if (totalW > bounds.w) return false;
    const clones = bandItems.map(it => ({ ...it }));
    relaxRowSymmetric(clones, gap);
    return clones.every(c => Math.abs((c.x + c.w / 2) - c.pin.x) <= 165);
  };

  const buildYCands = (it: Measured, band: 'upper' | 'lower', rIdx: number): number[] => {
    const out: number[] = [];
    if (band === 'upper') {
      const startY = rIdx === 0 ? bounds.y + 4 : bounds.y + Math.min(126, it.h + 12);
      for (let y = startY; y <= it.pin.y - it.h - 20; y += 10) out.push(y);
      for (let y = bounds.y + 4; y < startY; y += 10) out.push(y);
    } else {
      const startY = rIdx === 0 ? bounds.y + bounds.h - it.h - 4 : bounds.y + bounds.h - it.h * 2 - 16;
      for (let y = startY; y >= it.pin.y + 22; y -= 10) out.push(y);
      for (let y = bounds.y + bounds.h - it.h - 4; y > startY; y -= 10) out.push(y);
    }
    return out;
  };

  const placeBand = (bandItems: Measured[], band: 'upper' | 'lower') => {
    bandItems.sort((a, b) => a.pin.x - b.pin.x);
    const rows: Measured[][] = [];
    if (fitsSingleRowCleanly(bandItems, 12)) {
      rows.push([...bandItems]);
    } else {
      const rowA: Measured[] = [];
      const rowB: Measured[] = [];
      bandItems.forEach((it, idx) => (idx % 2 === 0 ? rowA : rowB).push(it));
      rows.push(rowA);
      if (rowB.length) rows.push(rowB);
    }

    rows.forEach((row, rIdx) => {
      relaxRowSymmetric(row, 12);
      // Place inner row first (or outer row with stem awareness) — trying preferred band THEN opposite band if stem collides!
      for (const it of row) {
        const oppBand: 'upper' | 'lower' = band === 'upper' ? 'lower' : 'upper';
        const tryBands: Array<'upper' | 'lower'> = [band, oppBand];
        let placedOne = false;
        const nudges = [0, -18, 18, -42, 42, -76, 76, -120, 120, -170, 170];

        // Pass A: strict card + curve + label + STEM clearance (tries preferred band, flips to opposite band if needed)
        for (const tryB of tryBands) {
          const yCands = buildYCands(it, tryB, rIdx);
          for (const ty of yCands) {
            for (const dx of nudges) {
              const tx = Math.max(bounds.x, Math.min(bounds.x + bounds.w - it.w, it.x + dx));
              const cand: Rect = { x: tx, y: ty, w: it.w, h: it.h };
              if (isFree(cand, tryB, it.pin.x, it.pin.y, 6, true)) {
                it.x = tx;
                it.y = ty;
                it.band = tryB;
                placedItems.push({
                  box: cand,
                  band: tryB,
                  pinX: it.pin.x,
                  pinY: it.pin.y,
                  stems: computeStemSegments({ box: cand, band: tryB, pinX: it.pin.x, pinY: it.pin.y }),
                });
                placedOne = true;
                break;
              }
            }
            if (placedOne) break;
          }
          if (placedOne) break;
        }

        // Pass B: full local scan with strict stem clearance (guarantees flipping into open upper-center/lower whitespace!)
        if (!placedOne) {
          outerB: for (let dxAbs = 0; dxAbs <= bounds.w; dxAbs += 18) {
            for (const dir of dxAbs === 0 ? [0] : [-1, 1]) {
              const tx = Math.max(bounds.x, Math.min(bounds.x + bounds.w - it.w, it.pin.x - it.w / 2 + dir * dxAbs));
              for (let ty = bounds.y + 2; ty + it.h <= bounds.y + bounds.h - 2; ty += 10) {
                const cand: Rect = { x: tx, y: ty, w: it.w, h: it.h };
                const tryB: 'upper' | 'lower' = ty + it.h / 2 < it.pin.y ? 'upper' : 'lower';
                if (
                  !placedItems.some(p => rectsOverlap(cand, p.box, 5)) &&
                  !curveObs.some(o => rectsOverlap(cand, o, 2)) &&
                  isStemClear(cand, tryB, it.pin.x, it.pin.y, true)
                ) {
                  it.x = tx;
                  it.y = ty;
                  it.band = tryB;
                  placedItems.push({
                    box: cand,
                    band: tryB,
                    pinX: it.pin.x,
                    pinY: it.pin.y,
                    stems: computeStemSegments({ box: cand, band: tryB, pinX: it.pin.x, pinY: it.pin.y }),
                  });
                  placedOne = true;
                  break outerB;
                }
              }
            }
          }
        }

        // Pass C: graceful fallback without stem check (only if geometry is mathematically impossible)
        if (!placedOne) {
          outerC: for (let dxAbs = 0; dxAbs <= bounds.w; dxAbs += 20) {
            for (const dir of dxAbs === 0 ? [0] : [-1, 1]) {
              const tx = Math.max(bounds.x, Math.min(bounds.x + bounds.w - it.w, it.pin.x - it.w / 2 + dir * dxAbs));
              for (let ty = bounds.y + 2; ty + it.h <= bounds.y + bounds.h - 2; ty += 10) {
                const cand: Rect = { x: tx, y: ty, w: it.w, h: it.h };
                const tryB: 'upper' | 'lower' = ty + it.h / 2 < it.pin.y ? 'upper' : 'lower';
                if (!placedItems.some(p => rectsOverlap(cand, p.box, 4)) && !curveObs.some(o => rectsOverlap(cand, o, 2))) {
                  it.x = tx;
                  it.y = ty;
                  it.band = tryB;
                  placedItems.push({
                    box: cand,
                    band: tryB,
                    pinX: it.pin.x,
                    pinY: it.pin.y,
                    stems: computeStemSegments({ box: cand, band: tryB, pinX: it.pin.x, pinY: it.pin.y }),
                  });
                  placedOne = true;
                  break outerC;
                }
              }
            }
          }
        }

        if (!placedOne) {
          it.x = Math.max(bounds.x, Math.min(bounds.x + bounds.w - it.w, it.pin.x - it.w / 2));
          it.y = band === 'upper' ? bounds.y + 4 : bounds.y + bounds.h - it.h - 4;
          const b: Rect = { x: it.x, y: it.y, w: it.w, h: it.h };
          placedItems.push({
            box: b,
            band,
            pinX: it.pin.x,
            pinY: it.pin.y,
            stems: computeStemSegments({ box: b, band, pinX: it.pin.x, pinY: it.pin.y }),
          });
        }
      }
    });
  };

  placeBand(upperList, 'upper');
  placeBand(lowerList, 'lower');

  return measured.map(it => ({
    milestone: it.milestone,
    pinX: it.pin.x,
    pinY: it.pin.y,
    box: { x: it.x, y: it.y, w: it.w, h: it.h },
    band: it.band,
    headerLines: it.headerLines,
    wrappedBullets: it.wrappedBullets,
  }));
}

/**
 * Renders the full 1600x1120 deterministic Storyline Infographic SVG.
 */
export function renderStorylineSvg(report: StockStorylineReport, theme: StorylineTheme = 'light'): string {
  const p = PALETTES[theme] || PALETTES.light;
  const pts = report.spine.monthlyPoints;
  const nPts = pts.length;
  const allVals = pts.map(pt => pt.close).concat([report.spine.high52w.price, report.spine.trough.close]);
  const { yMin, yMax, ticks } = niceYScale(Math.min(...allVals), Math.max(...allVals));

  // Pre-wrap pillars so height shrinks dynamically to fit the longest pillar body (~30-40px tighter!)
  const pillarColors = [p.accent, p.accent2, p.accent3];
  const pillarW = (1412 - 40) / 3;
  const wrappedPillars = report.pillars.slice(0, 3).map(pil => ({
    title: pil.title,
    lines: wrapTextLines(pil.body, 66, 5),
  }));
  const maxPillarLines = Math.max(2, ...wrappedPillars.map(wp => wp.lines.length));
  const pillarH = Math.round(62 + maxPillarLines * 17.5);
  const ribbonY = 100 + pillarH + 16;
  const dynPlotT = ribbonY + 38 + 30;
  const dynPlotH = PLOT_B - dynPlotT;

  const xOf = (idx: number) =>
    nPts <= 1 ? PLOT_L + PLOT_W / 2 : PLOT_L + 36 + (idx / (nPts - 1)) * (PLOT_W - 108);
  const yOf = (price: number) => dynPlotT + 14 + ((yMax - price) / (yMax - yMin)) * (dynPlotH - 52);

  const curvePts = pts.map((pt, i) => ({ x: xOf(i), y: yOf(pt.close), pt }));
  const linePath = buildSmoothPath(curvePts);
  const areaBottomY = PLOT_B - 32;
  const areaPath =
    curvePts.length >= 2
      ? `${linePath} L ${curvePts[curvePts.length - 1].x.toFixed(1)} ${areaBottomY} L ${curvePts[0].x.toFixed(1)} ${areaBottomY} Z`
      : '';

  const infIdx = report.spine.inflectionMonth
    ? pts.findIndex(pt => pt.monthKey >= report.spine.inflectionMonth!)
    : Math.floor(nPts * 0.6);
  const infStopPct =
    nPts <= 1 ? 50 : Math.max(12, Math.min(88, Math.round((Math.max(0, infIdx) / (nPts - 1)) * 100)));

  const ptIdxMap = new Map(pts.map((pt, i) => [pt.monthKey, i]));

  // Pins for milestones
  const pinCoords = report.milestones.map(m => {
    const idx = ptIdxMap.get(m.monthKey) ?? nPts - 1;
    return { x: xOf(idx), y: yOf(pts[idx].close) };
  });

  // Trough, 52W High, and non-pin swing label obstacles (so packer never hides them!)
  const labelObstacles: Rect[] = [];
  const pinMonths = new Set(report.milestones.map(m => m.monthKey));
  const troughIdx = ptIdxMap.get(report.spine.trough.monthKey) ?? 0;
  const trX = xOf(troughIdx);
  const trY = yOf(pts[troughIdx].close);
  labelObstacles.push({ x: trX - 48, y: trY + 10, w: 96, h: 36 });

  const lastX = curvePts[curvePts.length - 1].x;
  const lastY = curvePts[curvePts.length - 1].y;
  labelObstacles.push({ x: lastX + 4, y: lastY - 34, w: 86, h: 66 });

  for (const pt of pinCoords) {
    labelObstacles.push({ x: pt.x - 18, y: pt.y - 18, w: 36, h: 36 });
  }

  const visibleSwings = report.spine.swingLabels.filter(s => !pinMonths.has(s.monthKey)).slice(0, 5);
  for (const sw of visibleSwings) {
    const idx = ptIdxMap.get(sw.monthKey);
    if (idx === undefined) continue;
    const sx = xOf(idx);
    const sy = yOf(pts[idx].close);
    labelObstacles.push({ x: sx - 36, y: sw.kind === 'high' ? sy - 26 : sy + 8, w: 72, h: 20 });
  }

  const packed = packStorylineCallouts({
    milestones: report.milestones,
    pinCoords,
    curvePts,
    labelObstacles,
    bounds: { x: PLOT_L + 6, y: dynPlotT + 6, w: PLOT_W - 12, h: dynPlotH - 36 },
  });

  const STORY_FONT = 'Noto Sans, Arial, Helvetica, sans-serif';
  // Build SVG pieces (explicit font-family & fill on every <text> for standalone SVG 1.1 viewers)
  const gridSvg = ticks
    .map(t => {
      const yy = yOf(t).toFixed(1);
      const lbl = fmtInr(t);
      return `
      <line x1="${PLOT_L}" y1="${yy}" x2="${PLOT_R}" y2="${yy}" stroke="${p.grid}" stroke-width="1"/>
      <text x="${PLOT_L - 10}" y="${(yOf(t) + 4).toFixed(1)}" text-anchor="end" font-family="${STORY_FONT}" font-size="11.5" fill="${p.axisText}">${lbl}</text>
      <text x="${PLOT_R + 14}" y="${(yOf(t) + 4).toFixed(1)}" text-anchor="start" font-family="${STORY_FONT}" font-size="11.5" fill="${p.axisText}">${lbl}</text>`;
    })
    .join('');

  // X-axis monthly labels (evenly spaced, always include first & last)
  const xStep = Math.max(1, Math.ceil(nPts / 10));
  const xLabelsSvg = pts
    .map((pt, i) => {
      const show = i === 0 || i === nPts - 1 || i % xStep === 0;
      if (!show) return '';
      const txt = i === 0 || i === nPts - 1 || pt.monthKey.endsWith('-01') ? pt.label : pt.shortLabel;
      return `<text x="${xOf(i).toFixed(1)}" y="${PLOT_B - 8}" text-anchor="middle" font-family="${STORY_FONT}" font-size="11.5" font-weight="${i === 0 || i === nPts - 1 ? 700 : 500}" fill="${p.axisText}">${escXml(txt)}</text>`;
    })
    .join('');

  // 3 Pillar cards (dynamically fitted height — zero bloated bottom whitespace!)
  const pillarsSvg = wrappedPillars
    .map((wp, i) => {
      const px = 80 + i * (pillarW + 20);
      const bodySvg = wp.lines
        .map((ln, li) => `<text x="${px + 18}" y="${156 + li * 17.5}" font-family="${STORY_FONT}" font-size="12.3" fill="${p.bodyText}">${escXml(ln)}</text>`)
        .join('');
      return `
      <rect x="${px}" y="100" width="${pillarW}" height="${pillarH}" rx="11" fill="${p.bgCard}" stroke="${p.cardBorder}" stroke-width="1.2"/>
      <rect x="${px}" y="100" width="${pillarW}" height="5" rx="3" fill="${pillarColors[i]}"/>
      <text x="${px + 18}" y="131" font-family="${STORY_FONT}" font-size="15.8" font-weight="700" fill="${p.titleText}">${escXml(wp.title)}</text>
      ${bodySvg}`;
    })
    .join('');

  // Return & Stage Pill Ribbon
  const ret1yTxt =
    report.spine.oneYearReturnPct !== null
      ? `  |  ${report.spine.oneYearReturnPct > 0 ? '+' : ''}${report.spine.oneYearReturnPct}% 1-Year Return`
      : '';
  const startLbl = pts[0]?.label || '';
  const ribbonTxt = `${report.spine.totalReturnPct > 0 ? '+' : ''}${report.spine.totalReturnPct}% from ${startLbl}${ret1yTxt}  |  ${report.spine.stageLabel}`;
  const ribbonW = Math.min(760, Math.max(400, ribbonTxt.length * 8.2 + 56));
  const ribbonX = (PLOT_L + PLOT_R - ribbonW) / 2;

  // True orthogonal 90° elbow stems generated from shared computeStemSegments helper
  const stemsSvg = packed
    .map(c => {
      const isPost = c.milestone.monthKey >= (report.spine.inflectionMonth || '9999-99') || c.milestone.isInflection;
      const stemCol = isPost ? p.stemPost : p.stemPre;
      const segs = computeStemSegments(c);
      if (segs.length === 1) {
        const s = segs[0];
        return `<line x1="${s.x1.toFixed(1)}" y1="${s.y1.toFixed(1)}" x2="${s.x2.toFixed(1)}" y2="${s.y2.toFixed(1)}" stroke="${stemCol}" stroke-width="1.4" opacity="0.82"/>`;
      }
      const d = segs
        .map((s, idx) => (idx === 0 ? `M ${s.x1.toFixed(1)} ${s.y1.toFixed(1)} L ${s.x2.toFixed(1)} ${s.y2.toFixed(1)}` : `L ${s.x2.toFixed(1)} ${s.y2.toFixed(1)}`))
        .join(' ');
      return `<path d="${d}" fill="none" stroke="${stemCol}" stroke-width="1.4" opacity="0.82"/>`;
    })
    .join('');

  const cardsSvg = packed
    .map(c => {
      const m = c.milestone;
      const isInf = m.isInflection;
      const isPost = m.monthKey >= (report.spine.inflectionMonth || '9999-99') || isInf;
      const bg = isInf ? p.calloutInfBg : p.calloutBg;
      const bd = isInf ? p.calloutInfBorder : p.calloutBorder;
      const hdrFill = isPost ? p.calloutHeaderPost : p.calloutHeaderPre;
      const hdrH = 40;
      const badgeFill = isPost ? (theme === 'dark' ? '#34d399' : '#d1fae5') : (theme === 'dark' ? '#3b5775' : '#4a6b8a');
      const badgeTxtCol = isPost ? '#064e3b' : '#ffffff';
      const subHdrCol = isPost ? (theme === 'dark' ? '#a7f3d0' : '#ccfbf1') : '#cbd5e1';
      const hdrTxtSvg = `
        <rect x="${(c.box.x + 9).toFixed(1)}" y="${(c.box.y + 6.5).toFixed(1)}" width="22" height="15" rx="4" fill="${badgeFill}"/>
        <text x="${(c.box.x + 20).toFixed(1)}" y="${(c.box.y + 17.3).toFixed(1)}" text-anchor="middle" font-family="${STORY_FONT}" font-size="9.2" font-weight="700" fill="${badgeTxtCol}">${m.pinCode}</text>
        <text x="${(c.box.x + 36).toFixed(1)}" y="${(c.box.y + 17.5).toFixed(1)}" font-family="${STORY_FONT}" font-size="10.2" font-weight="700" fill="#ffffff">${escXml(c.headerLines[0] || '')}</text>
        <text x="${(c.box.x + 10).toFixed(1)}" y="${(c.box.y + 32.5).toFixed(1)}" font-family="${STORY_FONT}" font-size="9.6" font-weight="600" fill="${subHdrCol}">${escXml(c.headerLines[1] || '')}</text>`;
      let curY = c.box.y + hdrH + 15.5;
      const bulletsSvg = c.wrappedBullets
        .map(bLines => {
          const rendered = bLines
            .map((ln, li) => {
              const out = `<text x="${c.box.x + 11}" y="${curY}" font-family="${STORY_FONT}" font-size="10.3" fill="${p.calloutText}">${escXml(ln)}</text>`;
              curY += li < bLines.length - 1 ? 13.5 : 16;
              return out;
            })
            .join('');
          return rendered;
        })
        .join('');

      return `
      <g class="story-milestone-card" data-pin="${m.pinCode}" data-month="${escXml(m.monthKey)}" data-source="${escXml(m.sourceRef)}" style="cursor:pointer;">
        <rect x="${c.box.x.toFixed(1)}" y="${c.box.y.toFixed(1)}" width="${c.box.w}" height="${c.box.h}" rx="8" fill="${bg}" stroke="${bd}" stroke-width="${isInf ? 2 : 1.1}"/>
        <path d="M ${(c.box.x + 8).toFixed(1)} ${c.box.y.toFixed(1)} H ${(c.box.x + c.box.w - 8).toFixed(1)} Q ${(c.box.x + c.box.w).toFixed(1)} ${c.box.y.toFixed(1)} ${(c.box.x + c.box.w).toFixed(1)} ${(c.box.y + 8).toFixed(1)} V ${(c.box.y + hdrH).toFixed(1)} H ${c.box.x.toFixed(1)} V ${(c.box.y + 8).toFixed(1)} Q ${c.box.x.toFixed(1)} ${c.box.y.toFixed(1)} ${(c.box.x + 8).toFixed(1)} ${c.box.y.toFixed(1)} Z" fill="${hdrFill}"/>
        ${hdrTxtSvg}
        ${bulletsSvg}
        <title>${escXml(`${m.pinCode} · ${m.displayMonth} (${fmtInr(m.closePrice)}) — Source: ${m.sourceRef}`)}</title>
      </g>`;
    })
    .join('');

  // Curve swing labels + Trough + 52W High
  const swingsSvg = visibleSwings
    .map(sw => {
      const idx = ptIdxMap.get(sw.monthKey);
      if (idx === undefined) return '';
      const sx = xOf(idx);
      const sy = yOf(pts[idx].close);
      const ly = sw.kind === 'high' ? sy - 12 : sy + 20;
      return `<text x="${sx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-family="${STORY_FONT}" font-size="11.5" font-weight="700" fill="${p.troughText}">${fmtInr(sw.close)}</text>`;
    })
    .join('');

  const troughSvg = `
    <circle cx="${trX.toFixed(1)}" cy="${trY.toFixed(1)}" r="4.5" fill="${p.preCurve}" stroke="${p.bg}" stroke-width="2"/>
    <text x="${trX.toFixed(1)}" y="${(trY + 22).toFixed(1)}" text-anchor="middle" font-family="${STORY_FONT}" font-size="11" font-weight="600" fill="${p.subText}">Trough</text>
    <text x="${trX.toFixed(1)}" y="${(trY + 37).toFixed(1)}" text-anchor="middle" font-family="${STORY_FONT}" font-size="12" font-weight="700" fill="${p.troughText}">${fmtInr(report.spine.trough.close)}</text>`;

  const high52Svg = `
    <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="5.5" fill="${p.postCurve}" stroke="${p.bg}" stroke-width="2"/>
    <text x="${(lastX + 12).toFixed(1)}" y="${(lastY - 10).toFixed(1)}" text-anchor="start" font-family="${STORY_FONT}" font-size="14.5" font-weight="700" fill="${p.titleText}">${fmtInr(report.spine.latestClose)}</text>
    <text x="${(lastX + 12).toFixed(1)}" y="${(lastY + 6).toFixed(1)}" text-anchor="start" font-family="${STORY_FONT}" font-size="10" font-weight="600" fill="${p.subText}">52W High</text>
    <text x="${(lastX + 12).toFixed(1)}" y="${(lastY + 20).toFixed(1)}" text-anchor="start" font-family="${STORY_FONT}" font-size="11" font-weight="700" fill="${p.accent}">${fmtInr(report.spine.high52w.price)}</text>`;

  // Pins rendered last so they sit crisply on top of curve and stems
  const pinsSvg = packed
    .map(c => {
      const m = c.milestone;
      const isPost = m.monthKey >= (report.spine.inflectionMonth || '9999-99') || m.isInflection;
      const fill = isPost ? p.pinBgPost : p.pinBgPre;
      return `
      <g class="story-pin-node" data-pin="${m.pinCode}" data-source="${escXml(m.sourceRef)}">
        <circle cx="${c.pinX.toFixed(1)}" cy="${c.pinY.toFixed(1)}" r="12.5" fill="${fill}" stroke="${p.bg}" stroke-width="2.5"/>
        <text x="${c.pinX.toFixed(1)}" y="${(c.pinY + 4).toFixed(1)}" text-anchor="middle" font-family="${STORY_FONT}" font-size="10.5" font-weight="700" fill="${p.pinText}">${m.pinCode}</text>
      </g>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CANVAS_W} ${CANVAS_H}" width="${CANVAS_W}" height="${CANVAS_H}" font-family="${STORY_FONT}" data-theme="${theme}">
  <defs>
    <linearGradient id="storyCurveGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${p.preCurve}"/>
      <stop offset="${Math.max(5, infStopPct - 6)}%" stop-color="${p.preCurve}"/>
      <stop offset="${Math.min(95, infStopPct + 6)}%" stop-color="${p.postCurve}"/>
      <stop offset="100%" stop-color="${p.postCurve}"/>
    </linearGradient>
    <linearGradient id="storyAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${p.areaTop}" stop-opacity="${p.areaTopOpacity}"/>
      <stop offset="100%" stop-color="${p.areaBot}" stop-opacity="${p.areaBotOpacity}"/>
    </linearGradient>
  </defs>

  <!-- Background -->
  <rect x="0" y="0" width="${CANVAS_W}" height="${CANVAS_H}" fill="${p.bg}"/>

  <!-- Header -->
  <text x="80" y="52" font-family="${STORY_FONT}" font-size="${(() => {
    const cleanHl = report.headline.replace(new RegExp(`^${report.companyName.split(/\s+/)[0]}[^:]{0,28}:\\s*`, 'i'), '');
    const tLen = `${report.companyName} (${report.symbol}): ${cleanHl}`.length;
    return tLen > 92 ? 21.5 : tLen > 80 ? 24 : tLen > 68 ? 26.5 : 29;
  })()}" font-weight="700" fill="${p.titleText}">${escXml(`${report.companyName} (${report.symbol}): `)}<tspan fill="${p.accent}">${escXml(report.headline.replace(new RegExp(`^${report.companyName.split(/\s+/)[0]}[^:]{0,28}:\\s*`, 'i'), ''))}</tspan></text>
  <text x="80" y="81" font-family="${STORY_FONT}" font-size="14.5" font-weight="400" fill="${p.subText}">${escXml(report.subtitle)}</text>

  <!-- 3 Thesis Pillar Cards -->
  ${pillarsSvg}

  <!-- Return and Stage Pill Ribbon -->
  <rect x="${ribbonX.toFixed(1)}" y="${ribbonY}" width="${ribbonW.toFixed(1)}" height="38" rx="19" fill="${p.ribbonBg}"/>
  <text x="${(ribbonX + ribbonW / 2).toFixed(1)}" y="${ribbonY + 24}" text-anchor="middle" font-family="${STORY_FONT}" font-size="14.5" font-weight="700" fill="${p.ribbonText}">${escXml(ribbonTxt)}</text>

  <!-- Chart Grid and Axes -->
  ${gridSvg}
  ${xLabelsSvg}

  <!-- Area and Smooth Gradient Price Curve -->
  ${areaPath ? `<path d="${areaPath}" fill="url(#storyAreaGrad)"/>` : ''}
  ${linePath ? `<path d="${linePath}" fill="none" stroke="url(#storyCurveGrad)" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}

  <!-- Anchor Labels -->
  ${swingsSvg}
  ${troughSvg}
  ${high52Svg}

  <!-- Leader Stems, Callout Cards and Numbered Pins -->
  ${stemsSvg}
  ${cardsSvg}
  ${pinsSvg}

  <!-- Footer -->
  <text x="80" y="1090" font-family="${STORY_FONT}" font-size="12" fill="${p.footerText}">${escXml(`Data: MomentumScan Terminal • Monthly NSE closing prices through ${report.spine.asOfDate} • ${report.sourceSummary}`)}</text>
  <text x="1520" y="1090" text-anchor="end" font-family="${STORY_FONT}" font-size="11.5" font-weight="600" fill="${p.footerText}">FOR RESEARCH ONLY • VERIFY WITH EXCHANGE FILINGS</text>
</svg>`;
}

function getBundledFontFiles(): string[] {
  const dir = path.join(process.cwd(), 'assets', 'fonts');
  const reg = path.join(dir, 'NotoSans-Regular.ttf');
  const bold = path.join(dir, 'NotoSans-Bold.ttf');
  const out: string[] = [];
  if (fs.existsSync(reg)) out.push(reg);
  if (fs.existsSync(bold)) out.push(bold);
  return out;
}

/**
 * Renders 2x PNG (3200x2240) server-side via @resvg/resvg-js using bundled Noto Sans TTFs
 * so ₹ (U+20B9) renders identically on Windows local and Linux Cloud Run containers.
 */
export function renderStorylinePngBuffer(svg: string, widthPx = 3200): Buffer {
  const fontFiles = getBundledFontFiles();
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: widthPx },
    font: {
      fontFiles,
      loadSystemFonts: fontFiles.length === 0,
      defaultFontFamily: 'Noto Sans',
    },
  });
  const rendered = resvg.render();
  return Buffer.from(rendered.asPng());
}

/**
 * Wraps the rendered 2x PNG inside a clean 1-page landscape PDFKit document.
 */
export async function renderStorylinePdfBuffer(
  report: StockStorylineReport,
  theme: StorylineTheme = 'light'
): Promise<{ buffer: Buffer; filename: string }> {
  const svg = renderStorylineSvg(report, theme);
  const png = renderStorylinePngBuffer(svg, 3200);
  const filename = `${report.symbol}_STORYLINE_${theme.toUpperCase()}_${report.spine.asOfDate}.pdf`;

  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [CANVAS_W * 0.5, CANVAS_H * 0.5], // 800 x 560 pt exact 1600:1120 landscape ratio
      margin: 0,
      info: {
        Title: `${report.companyName} (${report.symbol}) — Price-Action Storyline`,
        Author: 'MomentumScan Terminal',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.image(png, 0, 0, { width: CANVAS_W * 0.5, height: CANVAS_H * 0.5 });
    doc.end();
  });

  return { buffer, filename };
}
