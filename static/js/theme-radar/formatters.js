/**
 * Theme Radar Shared Formatters, Badges, Sparklines & 4-Pillar Markup (Phase P2.3)
 */

export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtPct(v, showPlus = true) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  return `${showPlus && n > 0 ? '+' : ''}${n.toFixed(1)}%`;
}

export function fmtPrice(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 })}`;
}

export function fmtDelta(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  const n = Math.round(Number(v));
  return `${n > 0 ? '+' : ''}${n}`;
}

export function fmtHeatDelta(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  const n = Math.round(Number(v));
  return `${n > 0 ? '+' : ''}${n}`;
}

export function pctClass(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return 'tr-muted';
  const n = Number(v);
  if (n > 0) return 'tr-pos';
  if (n < 0) return 'tr-neg';
  return 'tr-muted';
}

export function deltaCls(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return 'tr-muted';
  const n = Number(v);
  if (n >= 10) return 'tr-pos';
  if (n > 0) return 'tr-pos';
  if (n <= -10) return 'tr-neg';
  if (n < 0) return 'tr-neg';
  return 'tr-muted';
}

export function heatColor(score) {
  const s = Number(score) || 0;
  if (s >= 72) return '#10b981';
  if (s >= 55) return '#3b82f6';
  if (s >= 38) return '#f59e0b';
  return '#64748b';
}

export function lifeBadgeClass(life) {
  const l = String(life || '').toLowerCase();
  if (l === 'emerging') return 'is-emerging';
  if (l === 'accelerating') return 'is-accelerating';
  if (l === 'crowded') return 'is-crowded';
  return 'is-cooling';
}

export function quadClass(q) {
  const s = String(q || '').toLowerCase();
  if (s === 'leading') return 'is-lead';
  if (s === 'improving') return 'is-imp';
  if (s === 'weakening') return 'is-weak';
  return 'is-lag';
}

export function verdictClass(v) {
  if (v === 'Confirmed Theme') return 'is-confirmed';
  if (v === 'Early Watch') return 'is-watch';
  if (v === 'Hype / Fade') return 'is-hype';
  return 'is-quiet';
}

export function entryWindowBadgeHtml(entryWindow, qualCount, pctWithin6) {
  if (!entryWindow) return '';
  const cls = String(entryWindow).toLowerCase();
  const tip = `Entry Window: ${entryWindow} · ${qualCount ?? 0} 3-gate setup(s) · ${pctWithin6 ?? 0}% within 6% of 20D`;
  return `<span class="tr-entry-badge is-${esc(cls)}" title="${esc(tip)}">${esc(entryWindow)}</span>`;
}

export function flipBadgeHtml(status) {
  if (!status || status === 'Steady') return '';
  const cls = status === 'Early Flip' ? 'is-early' : status === 'Broad Surge' ? 'is-surge' : 'is-break';
  return `<span class="tr-flip-badge ${cls}">${esc(status)}</span>`;
}

export function renderStagePill(subStage, isFresh) {
  if (!subStage) return '';
  const s = String(subStage);
  const cls = s === '1->2' || isFresh ? 'is-s2' : s.startsWith('2') ? 'is-s2' : s.startsWith('1') ? 'is-s1' : s.startsWith('3') ? 'is-s3' : 'is-s4';
  return `<span class="tr-stage-pill ${cls}">${esc(s === '1->2' ? '1→2' : s)}</span>`;
}

export function renderTriggerTags(triggers) {
  if (!triggers) return '';
  const chips = [];
  if (triggers.ep) chips.push('<span class="tr-trig-tag is-ep">EP</span>');
  if (triggers.myb) chips.push('<span class="tr-trig-tag is-myb">MYB</span>');
  if (triggers.bs) chips.push('<span class="tr-trig-tag is-bs">BS</span>');
  return chips.join('');
}

export function renderRiskTags(riskTags, riskTier, summary) {
  if (!Array.isArray(riskTags) || !riskTags.length) return '';
  return riskTags
    .slice(0, 2)
    .map(t => `<span class="tr-risk-pill tone-${esc(t.tone || 'slate')}" title="${esc(summary || riskTier || '')}">${esc(t.code || t.label)}</span>`)
    .join('');
}

export function renderConfBadge(sym, confBySymbol) {
  const b = confBySymbol && sym ? confBySymbol[sym] : null;
  if (!b || b.c < 2) return '';
  return `<span class="tr-conf-badge ${b.c >= 3 ? 'is-hi' : ''}" title="${esc(b.tip || '')}">${b.c}×</span>`;
}

export function renderHumanSignalChips(t, { rrgItem = null, clusterHit = false } = {}) {
  const chips = [];
  if (rrgItem?.flipStatus === 'Early Flip') {
    chips.push('<span class="tr-sig-chip is-flip" title="RRG Confirmed Early Flip">Flip</span>');
  }
  if (t.breadthThrust) {
    chips.push(`<span class="tr-sig-chip is-thrust" title=">50 DMA Breadth Thrust ${t.breadthThrust.fromPct}%→${t.breadthThrust.toPct}%">Thrust</span>`);
  }
  if (clusterHit) {
    chips.push('<span class="tr-sig-chip is-cluster" title="Constituent in a Verified Hidden Tape Cluster">Cluster</span>');
  }
  if (t.topNarrativePhrase) {
    chips.push(`<span class="tr-sig-chip is-spike" title="${esc(t.topNarrativePhrase)} (${t.narrativeStockCount || 0} stocks)">Spike</span>`);
  }
  if (t.epCount > 0 || t.mybCount > 0 || t.bsCount > 0) {
    const parts = [
      t.epCount ? `${t.epCount} EP` : '',
      t.bsCount ? `${t.bsCount} BS` : '',
      t.mybCount ? `${t.mybCount} MYB` : '',
    ].filter(Boolean).join(' · ');
    chips.push(`<span class="tr-sig-chip is-ctls" title="${esc(parts)}">CTLS</span>`);
  }
  if (t.crowdingRisk && t.crowdingRisk.level !== 'none') {
    chips.push(`<span class="tr-sig-chip is-risk" title="${esc((t.crowdingRisk.flags || []).join(' · '))}">${t.crowdingRisk.level === 'high' ? 'Exit' : 'Crowd'}</span>`);
  }
  return chips.length ? `<div class="tr-sig-chips-row">${chips.join('')}</div>` : '<span class="tr-muted">—</span>';
}

export function buildHeatSparklineSvg(history, delta7d, w = 46, h = 14) {
  if (!Array.isArray(history) || history.length < 2) return '';
  const vals = history.slice(-20).map(pt => Number(pt.heat) || 0);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = Math.max(1, max - min);
  const pts = vals
    .map((v, i) => {
      const x = ((i / (vals.length - 1)) * (w - 2) + 1).toFixed(1);
      const y = (h - 2 - ((v - min) / span) * (h - 4)).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');
  const stroke = delta7d != null && delta7d < 0 ? '#f87171' : delta7d != null && delta7d > 0 ? '#34d399' : '#94a3b8';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="tr-spark-svg" aria-hidden="true"><polyline fill="none" stroke="${stroke}" stroke-width="1.4" points="${pts}"/></svg>`;
}

export function buildMiniRrgSvg(rrgItem) {
  if (!rrgItem) return '';
  const w = 96;
  const h = 62;
  const cx = w / 2;
  const cy = h / 2;
  const mapX = r => Math.max(6, Math.min(w - 6, cx + (Number(r) - 100) * 6));
  const mapY = m => Math.max(6, Math.min(h - 6, cy - Number(m) * 5.5));
  const x = mapX(rrgItem.rsRatio).toFixed(1);
  const y = mapY(rrgItem.rsMomentum).toFixed(1);
  const col =
    rrgItem.quadrant === 'Leading' ? '#10b981' :
    rrgItem.quadrant === 'Improving' ? '#38bdf8' :
    rrgItem.quadrant === 'Weakening' ? '#f59e0b' : '#f87171';
  const tailPts = (rrgItem.tail || []).slice(-5).map(pt => `${mapX(pt.rsRatio).toFixed(1)},${mapY(pt.rsMomentum).toFixed(1)}`).join(' ');
  return `
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="tr-mini-rrg" aria-label="RRG position: ${esc(rrgItem.quadrant)}">
      <rect x="0" y="0" width="${cx}" height="${cy}" fill="rgba(56,189,248,0.06)"/>
      <rect x="${cx}" y="0" width="${cx}" height="${cy}" fill="rgba(16,185,129,0.08)"/>
      <rect x="0" y="${cy}" width="${cx}" height="${cy}" fill="rgba(248,113,113,0.06)"/>
      <rect x="${cx}" y="${cy}" width="${cx}" height="${cy}" fill="rgba(245,158,11,0.06)"/>
      <line x1="${cx}" y1="0" x2="${cx}" y2="${h}" stroke="rgba(148,163,184,0.3)" stroke-width="1"/>
      <line x1="0" y1="${cy}" x2="${w}" y2="${cy}" stroke="rgba(148,163,184,0.3)" stroke-width="1"/>
      ${tailPts ? `<polyline fill="none" stroke="${col}" stroke-width="1.3" opacity="0.7" points="${tailPts}"/>` : ''}
      <circle cx="${x}" cy="${y}" r="3.6" fill="${col}"/>
    </svg>
  `;
}

/**
 * Recalibrated P2.1 4-Pillar Heat Breakdown: 45% Breadth / 30% Mom-Vol / 15% Catalysts / 10% Triggers.
 */
export function buildFourPillarBarsHtml(hb) {
  const b = hb || {};
  const pillars = [
    { lbl: 'Breadth', wt: '45%', val: b.breadth ?? 0 },
    { lbl: 'Mom / Vol', wt: '30%', val: b.momentumVol ?? b.rsVol ?? 0 },
    { lbl: 'Catalysts', wt: '15%', val: b.catalyst ?? b.narrative ?? 0 },
    { lbl: 'Triggers', wt: '10%', val: b.triggers ?? 0 },
  ];
  return `
    <div class="tr-hb-grid">
      ${pillars.map(p => `
        <div class="tr-hb-item">
          <div class="tr-hb-top"><span>${p.lbl} <em>${p.wt}</em></span><strong>${p.val}</strong></div>
          <div class="tr-hb-bar"><div style="width:${Math.max(0, Math.min(100, Number(p.val) || 0))}%; background:${heatColor(p.val)}"></div></div>
        </div>
      `).join('')}
    </div>
  `;
}

export function getThemeHorizonRet(t, h) {
  if (!t) return null;
  if (h === '1d') return t.medianRet1d;
  if (h === '1w') return t.medianRet1w;
  if (h === '3m') return t.medianRet3m;
  if (h === '6m') return t.medianRet6m;
  return t.medianRet1m;
}
