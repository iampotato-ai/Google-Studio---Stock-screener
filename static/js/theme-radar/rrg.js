/**
 * Interactive SVG RRG Plotter with AABB Collision-Free Pill Labels
 * & Louvain Cluster Cross-Highlighting (Phase P2.2 + P2.3)
 */

import { state } from './state.js';
import { esc } from './formatters.js';

function quadStroke(q) {
  if (q === 'Leading') return '#10b981';
  if (q === 'Improving') return '#38bdf8';
  if (q === 'Weakening') return '#f59e0b';
  return '#f87171';
}

function rectsOverlap(a, b, pad = 2) {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  );
}

/**
 * Renders the weekly JdK RRG plot into #tr-rrg-svg-wrap.
 * Honors `state.highlightedIndustries` when a Louvain Tape Cluster is selected.
 */
export function renderRrgSvg(rows, { onSelect } = {}) {
  const wrap = document.getElementById('tr-rrg-svg-wrap');
  if (!wrap) return;

  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    wrap.innerHTML = '<div class="tr-empty-box">No sub-themes match the current RRG filter.</div>';
    return;
  }

  // Always include highlighted or selected industries in the plotted cap (max 28)
  const mustHave = new Set([
    ...(state.rrgSelectedId ? [state.rrgSelectedId] : []),
    ...list.filter(r => state.highlightedIndustries.has(r.name)).map(r => r.id),
  ]);
  const plotted = [
    ...list.filter(r => mustHave.has(r.id)),
    ...list.filter(r => !mustHave.has(r.id)),
  ].slice(0, 28);

  const W = 720;
  const H = 410;
  const PAD = { l: 42, r: 22, t: 24, b: 34 };
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;

  const allPts = [];
  for (const it of plotted) {
    for (const pt of it.tail || []) allPts.push(pt);
    allPts.push({ rsRatio: it.rsRatio, rsMomentum: it.rsMomentum });
  }
  const maxAbsX = Math.max(2.6, ...allPts.map(p => Math.abs((Number(p.rsRatio) || 100) - 100))) * 1.15;
  const maxAbsY = Math.max(2.0, ...allPts.map(p => Math.abs(Number(p.rsMomentum) || 0))) * 1.18;

  const sx = r => PAD.l + ((Number(r) - (100 - maxAbsX)) / (2 * maxAbsX)) * plotW;
  const sy = m => PAD.t + ((maxAbsY - Number(m)) / (2 * maxAbsY)) * plotH;
  const cx = sx(100);
  const cy = sy(0);

  const hasHighlight = state.highlightedIndustries.size > 0;
  const isLight = document.body?.getAttribute('data-theme') === 'light';
  const gridCol = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(148,163,184,0.18)';
  const labelMuted = isLight ? '#475569' : '#94a3b8';

  const bgQuads = `
    <rect x="${PAD.l}" y="${PAD.t}" width="${Math.max(0, cx - PAD.l)}" height="${Math.max(0, cy - PAD.t)}" fill="rgba(56,189,248,${isLight ? 0.07 : 0.05})"/>
    <rect x="${cx}" y="${PAD.t}" width="${Math.max(0, W - PAD.r - cx)}" height="${Math.max(0, cy - PAD.t)}" fill="rgba(16,185,129,${isLight ? 0.08 : 0.06})"/>
    <rect x="${PAD.l}" y="${cy}" width="${Math.max(0, cx - PAD.l)}" height="${Math.max(0, H - PAD.b - cy)}" fill="rgba(248,113,113,${isLight ? 0.06 : 0.05})"/>
    <rect x="${cx}" y="${cy}" width="${Math.max(0, W - PAD.r - cx)}" height="${Math.max(0, H - PAD.b - cy)}" fill="rgba(245,158,11,${isLight ? 0.07 : 0.05})"/>
    <line x1="${cx}" y1="${PAD.t}" x2="${cx}" y2="${H - PAD.b}" stroke="${gridCol}" stroke-dasharray="3 3"/>
    <line x1="${PAD.l}" y1="${cy}" x2="${W - PAD.r}" y2="${cy}" stroke="${gridCol}" stroke-dasharray="3 3"/>
    <text x="${PAD.l + 8}" y="${PAD.t + 14}" font-size="10" font-weight="700" fill="#38bdf8">IMPROVING</text>
    <text x="${W - PAD.r - 60}" y="${PAD.t + 14}" font-size="10" font-weight="700" fill="#10b981">LEADING</text>
    <text x="${PAD.l + 8}" y="${H - PAD.b - 8}" font-size="10" font-weight="700" fill="#f87171">LAGGING</text>
    <text x="${W - PAD.r - 70}" y="${H - PAD.b - 8}" font-size="10" font-weight="700" fill="#f59e0b">WEAKENING</text>
  `;

  const tailSvgs = [];
  const headSvgs = [];
  const placedRects = [];
  const labelSvgs = [];

  // Draw non-selected tails first, then highlighted/selected on top
  const ordered = [...plotted].sort((a, b) => {
    const as = a.id === state.rrgSelectedId ? 2 : state.highlightedIndustries.has(a.name) ? 1 : 0;
    const bs = b.id === state.rrgSelectedId ? 2 : state.highlightedIndustries.has(b.name) ? 1 : 0;
    return as - bs;
  });

  for (const it of ordered) {
    const isSel = it.id === state.rrgSelectedId;
    const isHl = state.highlightedIndustries.has(it.name);
    const dim = (hasHighlight && !isHl && !isSel) || (state.rrgSelectedId && !hasHighlight && !isSel);
    const col = quadStroke(it.quadrant);
    const op = isSel || isHl ? 1 : dim ? 0.2 : 0.72;
    const tail = it.tail || [];
    if (tail.length >= 2) {
      const pts = tail.map(p => `${sx(p.rsRatio).toFixed(1)},${sy(p.rsMomentum).toFixed(1)}`).join(' ');
      tailSvgs.push(`<polyline fill="none" stroke="${col}" stroke-width="${isSel || isHl ? 2.4 : 1.35}" stroke-linecap="round" opacity="${op}" points="${pts}"/>`);
    }
    const hx = sx(it.rsRatio);
    const hy = sy(it.rsMomentum);
    const r = isSel ? 6.2 : isHl ? 5.6 : it.flipStatus === 'Early Flip' ? 5.0 : 4.0;
    headSvgs.push(`
      <g class="tr-rrg-dot-group" data-rrg-id="${esc(it.id)}" style="cursor:pointer;" opacity="${op}">
        ${isHl ? `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${r + 4}" fill="none" stroke="#c084fc" stroke-width="1.8" opacity="0.9"/>` : ''}
        ${isSel ? `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${r + 3.5}" fill="none" stroke="${col}" stroke-width="1.5" opacity="0.85"/>` : ''}
        <circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${r}" fill="${col}" stroke="${isLight ? '#fff' : '#0f172a'}" stroke-width="1.2">
          <title>${esc(`${it.name} (${it.quadrant}) | RS ${it.rsRatio.toFixed(2)} | Mom ${it.rsMomentum.toFixed(2)} | Δ50D ${it.breadth50Delta > 0 ? '+' : ''}${it.breadth50Delta}pp`)}</title>
        </circle>
      </g>
    `);

    // Collision-free pill labels for selected, highlighted, Early Flip, or top 12 non-colliding
    const wantLabel = isSel || isHl || it.flipStatus === 'Early Flip' || !dim;
    if (wantLabel) {
      const short = it.name.length > 16 ? `${it.name.slice(0, 15)}…` : it.name;
      const lw = short.length * 5.6 + 10;
      const lh = 15;
      const offsets = [
        { dx: 8, dy: -lh / 2 },
        { dx: -lw - 8, dy: -lh / 2 },
        { dx: -lw / 2, dy: -lh - 8 },
        { dx: -lw / 2, dy: 9 },
      ];
      let chosen = null;
      for (const off of offsets) {
        const rect = { x: hx + off.dx, y: hy + off.dy, w: lw, h: lh };
        if (rect.x < PAD.l || rect.x + rect.w > W - PAD.r || rect.y < PAD.t || rect.y + rect.h > H - PAD.b) continue;
        if (!placedRects.some(p => rectsOverlap(p, rect))) {
          chosen = rect;
          break;
        }
      }
      if (chosen || isSel || isHl) {
        const rect = chosen || { x: Math.min(W - PAD.r - lw, Math.max(PAD.l, hx + 8)), y: Math.max(PAD.t, hy - 8), w: lw, h: lh };
        placedRects.push(rect);
        const bg = isSel
          ? col
          : isHl
          ? (isLight ? '#f3e8ff' : '#3b0764')
          : isLight ? (dim ? 'rgba(241,245,249,0.92)' : 'rgba(255,255,255,0.96)') : 'rgba(15,23,42,0.88)';
        const txtCol = isSel ? '#0f172a' : isHl ? (isLight ? '#6b21a8' : '#e9d5ff') : isLight ? (dim ? '#334155' : '#0f172a') : '#e2e8f0';
        const bd = isHl ? '#a855f7' : isSel ? col : gridCol;
        labelSvgs.push(`
          <g class="tr-rrg-pill-label" data-rrg-id="${esc(it.id)}" style="cursor:pointer;" opacity="${isSel || isHl ? 1 : dim ? (isLight ? 0.62 : 0.38) : 0.94}">
            <rect x="${rect.x.toFixed(1)}" y="${rect.y.toFixed(1)}" width="${rect.w.toFixed(1)}" height="${rect.h}" rx="3" fill="${bg}" stroke="${bd}" stroke-width="0.9"/>
            <text x="${(rect.x + 5).toFixed(1)}" y="${(rect.y + 10.7).toFixed(1)}" font-size="9.5" font-weight="${isSel || isHl ? 700 : 600}" fill="${txtCol}">${esc(short)}</text>
          </g>
        `);
      }
    }
  }

  wrap.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="tr-rrg-svg" role="img" aria-label="Sub-Theme RRG Rotation Map">
      ${bgQuads}
      ${tailSvgs.join('')}
      ${headSvgs.join('')}
      ${labelSvgs.join('')}
      <text x="${W / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="${labelMuted}">JdK RS-Ratio (${state.rrgBench === 'parent_sector' ? 'vs Parent Sector' : 'vs Market EqWt'})</text>
      <text x="12" y="${H / 2}" text-anchor="middle" font-size="10" fill="${labelMuted}" transform="rotate(-90 12 ${H / 2})">JdK RS-Momentum</text>
    </svg>
  `;

  wrap.querySelectorAll('[data-rrg-id]').forEach(el => {
    el.addEventListener('click', () => {
      const id = el.getAttribute('data-rrg-id');
      if (id && typeof onSelect === 'function') onSelect(id);
    });
  });

  const sub = document.getElementById('tr-rrg-chart-sub');
  if (sub) {
    sub.textContent = hasHighlight
      ? `Cross-highlighted ${state.highlightedIndustries.size} cluster industr${state.highlightedIndustries.size === 1 ? 'y' : 'ies'} · Showing ${plotted.length}/${rows.length} · Click any dot to inspect.`
      : `Showing ${plotted.length} of ${rows.length} industries (${state.rrgBench === 'parent_sector' ? 'vs Parent Sector' : 'vs Market EqWt'}) · Tail ${state.rrgWeeks}w · Click any dot or row.`;
  }
}
