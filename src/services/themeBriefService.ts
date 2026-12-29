/**
 * Theme Brief Export Service (Markdown Summary + PDFKit Research Brief)
 *
 * Generates a single clean institutional-style summary & downloadable PDF brief
 * for any selected Sub-Theme, Tape Correlation Cluster, or Phrase Spike.
 */

import PDFDocument from 'pdfkit';
import type { ConfluenceCompactBadge } from './themeConfluenceService.js';

type Doc = InstanceType<typeof PDFDocument>;

export type ThemeBriefKind = 'subtheme' | 'cluster' | 'phrase';

export interface ThemeBriefKpi {
  label: string;
  value: string;
  tone?: 'emerald' | 'blue' | 'amber' | 'rose' | 'slate';
}

export interface ThemeBriefPillar {
  label: string;
  weight: string;
  value: number;
}

export interface ThemeBriefRow {
  symbol: string;
  name: string;
  meta: string;
  ret1m: string;
  ret3m: string;
  rvol: string;
  extra: string;
  conf?: string;
}

export interface ThemeBriefSnippet {
  source: string;
  symbol: string;
  date: string;
  text: string;
}

export interface ThemeBriefData {
  type: ThemeBriefKind;
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  filenameSlug: string;
  generatedAt: string;
  kpis: ThemeBriefKpi[];
  callout?: { title: string; body: string; tone: 'emerald' | 'amber' | 'blue' };
  aiThesis?: { headline: string; summary: string; extra?: string; keywords?: string[]; model?: string };
  pillars?: ThemeBriefPillar[];
  heatSeries?: Array<{ date: string; heatScore: number; breadth50Pct: number }>;
  pairs?: string[];
  tableTitle: string;
  tableHeaders: [string, string, string, string, string, string];
  rows: ThemeBriefRow[];
  snippets?: ThemeBriefSnippet[];
  markdown: string;
}

const PAGE_W = 595.28; // A4 portrait
const PAGE_H = 841.89;
const PAD_X = 30;
const INNER_W = PAGE_W - PAD_X * 2; // 535.28

const COLORS = {
  navy: '#080A0D',       // Terminal Masthead Black
  navySoft: '#181E26',   // Elevated Table Header
  bg: '#0B0D10',         // Obsidian Canvas
  card: '#12161C',       // Charcoal Panel
  rowAlt: '#151A22',     // Subtle Zebra Row
  border: '#262E3A',     // Crisp Steel Hairline
  divider: '#1E2530',    // Internal Divider
  ink: '#F8FAFC',        // Crisp White
  body: '#CBD5E1',       // Light Silver
  muted: '#94A3B8',      // Label Grey
  amber: '#FF8C00',      // Signature Bloomberg Orange
  amberBright: '#FFA726',
  amberBg: '#261A0B',
  emerald: '#00C853',    // Phosphor Green
  emeraldBg: '#0C261A',
  blue: '#38BDF8',       // Terminal Data Cyan
  blueBg: '#0F2233',
  rose: '#FF3D57',       // Terminal Red
  roseBg: '#2A1217',
  slate: '#94A3B8',
  slateBg: '#181E26',
};

function safe(v: unknown): string {
  return String(v ?? '')
    .replace(/\u20B9/g, 'INR ')
    .replace(/\u2192/g, '->')
    .replace(/\u2194/g, '<->')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/\u0394/g, 'd')
    .replace(/\u00D7/g, 'x')
    .replace(/\u25B2/g, '^')
    .replace(/\u25BC/g, 'v')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
}

function fmtDelta(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
  const n = Math.round(Number(v));
  return `${n > 0 ? '+' : ''}${n}`;
}

function slugify(v: string): string {
  return String(v || 'theme')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'theme';
}

function confTag(bySym: Record<string, ConfluenceCompactBadge> | undefined, sym: string): string {
  const b = bySym?.[String(sym || '').toUpperCase()];
  return b && b.c >= 2 ? `${b.c}x (${b.s})` : '';
}

function tonePalette(tone: ThemeBriefKpi['tone']): { fg: string; bg: string } {
  switch (tone) {
    case 'emerald': return { fg: COLORS.emerald, bg: COLORS.emeraldBg };
    case 'blue': return { fg: COLORS.blue, bg: COLORS.blueBg };
    case 'amber': return { fg: COLORS.amber, bg: COLORS.amberBg };
    case 'rose': return { fg: COLORS.rose, bg: COLORS.roseBg };
    default: return { fg: COLORS.ink, bg: COLORS.slateBg };
  }
}

export function buildSubThemeBrief(args: {
  theme: any;
  rrgItem?: any;
  confluenceBySymbol?: Record<string, ConfluenceCompactBadge>;
}): ThemeBriefData {
  const { theme: g, rrgItem, confluenceBySymbol } = args;
  const generatedAt = new Date().toISOString();
  const hb = g.heatBreakdown || { breadth: 0, triggers: 0, rsVol: 0, narrative: 0, laggards: 0 };

  const stocksArr = Array.isArray(g.stocks) ? g.stocks : [];
  const trigCount = stocksArr.length
    ? stocksArr.filter((s: any) => Boolean(s?.triggers?.ep || s?.triggers?.myb || s?.triggers?.bs || Number(s?.triggerCount || 0) > 0)).length
    : Number(g.triggeredStockCount || g.triggerCount || 0);
  const d7 = g.heatDelta7d;
  const deltaTone: ThemeBriefKpi['tone'] = (d7 ?? 0) >= 10 ? 'emerald' : (d7 ?? 0) > 0 ? 'blue' : (d7 ?? 0) < 0 ? 'rose' : 'slate';

  const kpis: ThemeBriefKpi[] = [
    { label: 'Heat Score', value: `${g.heatScore}/100`, tone: g.heatScore >= 60 ? 'emerald' : g.heatScore >= 40 ? 'blue' : 'slate' },
    { label: 'Δ Heat 7D / 14D', value: `${fmtDelta(g.heatDelta7d)} / ${fmtDelta(g.heatDelta14d)}`, tone: deltaTone },
    { label: '>50 DMA Breadth', value: `${g.breadth50Pct}%`, tone: g.breadth50Pct >= 60 ? 'emerald' : g.breadth50Pct >= 40 ? 'amber' : 'rose' },
    { label: 'Triggers / Stocks', value: `${trigCount} / ${stocksArr.length}`, tone: trigCount >= 1 ? 'blue' : 'slate' },
  ];

  const callout = g.breadthThrust
    ? {
        title: g.breadthThrust.kind === 'thrust' ? 'Breadth Thrust Detected' : 'Breadth Surge Detected',
        body: `>50 DMA breadth flipped from ${g.breadthThrust.fromPct}% to ${g.breadthThrust.toPct}% (+${g.breadthThrust.jumpPp}pp since ${g.breadthThrust.fromDate}).`,
        tone: (g.breadthThrust.kind === 'thrust' ? 'emerald' : 'amber') as 'emerald' | 'amber',
      }
    : rrgItem?.flipStatus === 'Early Flip'
      ? {
          title: 'RRG Early Flip Active',
          body: `Quadrant: ${rrgItem.quadrant} (RS ${rrgItem.rsRatio?.toFixed(2)}, Mom ${rrgItem.rsMomentum?.toFixed(2)}). >50 DMA ${rrgItem.breadth50Prev}% -> ${rrgItem.breadth50Now}% (${rrgItem.flipSpreadVsParent >= 0 ? '+' : ''}${rrgItem.flipSpreadVsParent} pts vs ${g.parentSector}).`,
          tone: 'emerald' as const,
        }
      : g.crowdingRisk?.level === 'high' && Array.isArray(g.crowdingRisk.flags) && g.crowdingRisk.flags.length
        ? {
            title: g.crowdingRisk.trapWarning ? 'Crowding & Surveillance Risk' : 'Crowding / Exit Caution',
            body: g.crowdingRisk.flags.join(' · '),
            tone: 'amber' as const,
          }
        : undefined;

  const aiThesis = g.aiTheme
    ? {
        headline: String(g.aiTheme.theme_label || g.aiTheme.theme_name || g.name),
        summary: String(g.aiTheme.thesis || ''),
        extra: Array.isArray(g.aiTheme.catalyst_drivers) && g.aiTheme.catalyst_drivers.length
          ? `Catalysts: ${g.aiTheme.catalyst_drivers.slice(0, 3).join('; ')}`
          : (g.aiTheme.indirect_plays_hint ? `2nd-Order Angle: ${g.aiTheme.indirect_plays_hint}` : undefined),
        keywords: Array.isArray(g.aiTheme.value_chain_keywords)
          ? g.aiTheme.value_chain_keywords
          : (Array.isArray(g.aiTheme.second_order_keywords) ? g.aiTheme.second_order_keywords : []),
        model: g.aiTheme.model_used,
      }
    : undefined;

  const rows: ThemeBriefRow[] = (g.stocks || []).slice(0, 18).map((s: any) => {
    const trigs = [s.triggers?.ep ? 'EP' : '', s.triggers?.myb ? 'MYB' : '', s.triggers?.bs ? 'BS' : ''].filter(Boolean).join('/');
    return {
      symbol: String(s.symbol),
      name: String(s.name || ''),
      meta: trigs || (s.above50 ? '>50DMA' : '<50DMA'),
      ret1m: fmtPct(s.ret1m),
      ret3m: fmtPct(s.ret3m),
      rvol: `${Number(s.rvol || 0).toFixed(1)}x`,
      extra: s.above50 ? 'Above' : 'Below',
      conf: confTag(confluenceBySymbol, s.symbol),
    };
  });

  const mdLines = [
    `# Theme Brief: ${g.name}`,
    `_${g.parentSector} · ${g.lifecycle} · Generated ${generatedAt.slice(0, 16).replace('T', ' ')} UTC_`,
    '',
    `- **Heat Score:** ${g.heatScore}/100 (Δ7D ${fmtDelta(g.heatDelta7d)} · Δ14D ${fmtDelta(g.heatDelta14d)})`,
    `- **Breadth:** >20D ${g.breadth20Pct}% · >50D ${g.breadth50Pct}% · >200D ${g.breadth200Pct}%`,
    `- **Triggered Leaders:** ${trigCount} of ${stocksArr.length}`,
  ];
  if (callout) mdLines.push(`- **${callout.title}:** ${callout.body}`);
  if (aiThesis) {
    mdLines.push('', `## Thesis: ${aiThesis.headline}`, aiThesis.summary);
    if (aiThesis.keywords?.length) mdLines.push(`- **2nd-Order Keywords:** ${aiThesis.keywords.join(', ')}`);
  }
  mdLines.push('', '## Key Constituents', '| Stock | Setup | 1M | 3M | RVOL | Confluence |', '|---|---|---:|---:|---:|---|');
  rows.slice(0, 15).forEach(r => mdLines.push(`| ${r.symbol} | ${r.meta} | ${r.ret1m} | ${r.ret3m} | ${r.rvol} | ${r.conf || '-'} |`));

  return {
    type: 'subtheme',
    id: String(g.id),
    badge: String(g.lifecycle || 'Sub-Theme'),
    title: String(g.name),
    subtitle: `${g.parentSector} · >20D ${g.breadth20Pct}% · >50D ${g.breadth50Pct}% · >200D ${g.breadth200Pct}%${rrgItem ? ` · RRG ${rrgItem.quadrant}` : ''}`,
    filenameSlug: `theme-brief-${slugify(g.name)}`,
    generatedAt,
    kpis,
    callout,
    aiThesis,
    pillars: [
      { label: 'Breadth', weight: '30%', value: hb.breadth || 0 },
      { label: 'Triggers', weight: '25%', value: hb.triggers || 0 },
      { label: 'RS / Vol', weight: '20%', value: hb.rsVol || 0 },
      { label: 'Narrative', weight: '15%', value: hb.narrative || 0 },
      { label: 'Laggards', weight: '10%', value: hb.laggards || 0 },
    ],
    heatSeries: Array.isArray(g.heatHistory)
      ? g.heatHistory
          .slice(-22)
          .map((pt: any) => ({
            date: String(pt?.date || ''),
            heatScore: Number(pt?.heat ?? pt?.heatScore),
            breadth50Pct: Number(pt?.b50 ?? pt?.breadth50Pct),
          }))
          .filter((pt: any) => Number.isFinite(pt.heatScore) && Number.isFinite(pt.breadth50Pct))
      : [],
    tableTitle: `Constituents (${rows.length})`,
    tableHeaders: ['Stock', 'Setup / DMA', '1M', '3M', 'RVOL', 'Confluence'],
    rows,
    markdown: mdLines.join('\n'),
  };
}

export function buildClusterBrief(args: {
  cluster: any;
  confluenceBySymbol?: Record<string, ConfluenceCompactBadge>;
}): ThemeBriefData {
  const { cluster: c, confluenceBySymbol } = args;
  const generatedAt = new Date().toISOString();
  const label = c.aiCluster?.theme_label || `Tape Cluster #${String(c.id || '').replace('cluster-', '')}`;
  const kpis: ThemeBriefKpi[] = [
    { label: 'Co-Movers', value: `${c.size}`, tone: 'blue' },
    { label: 'Avg Correlation', value: `r=${Number(c.avgCorr || 0).toFixed(2)}`, tone: 'emerald' },
    { label: 'Excess Corr', value: `r=${Number(c.avgExcessCorr || 0).toFixed(2)}`, tone: 'slate' },
    { label: 'Med 1M Return', value: fmtPct(c.medianRet1m), tone: (c.medianRet1m ?? 0) >= 0 ? 'emerald' : 'rose' },
  ];
  const pairs = (c.topPairs || []).slice(0, 8).map((p: any) =>
    `${p.a} <-> ${p.b} (${Number(p.corr).toFixed(2)}${p.crossSector ? ' X-Sec' : ''})`
  );
  const aiThesis = c.aiCluster
    ? {
        headline: String(c.aiCluster.theme_label || label),
        summary: String(c.aiCluster.shared_driver || ''),
        extra: c.aiCluster.cross_sector_insight ? String(c.aiCluster.cross_sector_insight) : undefined,
        keywords: Array.isArray(c.aiCluster.value_chain_keywords) ? c.aiCluster.value_chain_keywords : [],
        model: c.aiCluster.model_used,
      }
    : undefined;

  const rows: ThemeBriefRow[] = (c.members || []).map((m: any) => ({
    symbol: String(m.symbol),
    name: String(m.productsSnippet || m.industry || ''),
    meta: String(m.sector || ''),
    ret1m: fmtPct(m.ret1m),
    ret3m: fmtPct(m.ret3m),
    rvol: `${Number(m.rvol || 0).toFixed(1)}x`,
    extra: `r=${Number(m.avgCorrToCluster || 0).toFixed(2)}`,
    conf: confTag(confluenceBySymbol, m.symbol),
  }));

  const mdLines = [
    `# Tape Cluster Brief: ${label}`,
    `_${c.isCrossSector ? 'Cross-Sector Hidden Theme' : 'Intra-Sector Cluster'} · Generated ${generatedAt.slice(0, 16).replace('T', ' ')} UTC_`,
    '',
    `- **Members:** ${c.size} · **Avg Corr:** r=${Number(c.avgCorr || 0).toFixed(2)} (excess r=${Number(c.avgExcessCorr || 0).toFixed(2)})`,
    `- **Median Returns:** 1M ${fmtPct(c.medianRet1m)} · 3M ${fmtPct(c.medianRet3m)}`,
  ];
  if (pairs.length) mdLines.push(`- **Tightest Pairs:** ${pairs.join(', ')}`);
  if (aiThesis) {
    mdLines.push('', `## Decoded Driver: ${aiThesis.headline}`, aiThesis.summary);
    if (aiThesis.keywords?.length) mdLines.push(`- **Value-Chain Keywords:** ${aiThesis.keywords.join(', ')}`);
  }
  mdLines.push('', '## Cluster Members', '| Stock | Sector | Avg r | 1M | RVOL | Confluence |', '|---|---|---:|---:|---:|---|');
  rows.forEach(r => mdLines.push(`| ${r.symbol} | ${r.meta} | ${r.extra} | ${r.ret1m} | ${r.rvol} | ${r.conf || '-'} |`));

  return {
    type: 'cluster',
    id: String(c.id),
    badge: c.isCrossSector ? 'Cross-Sector Cluster' : 'Tape Cluster',
    title: label,
    subtitle: `${c.uniqueSectors} sectors · ${c.uniqueIndustries} industries · 20D ${c.avgCorr20 != null ? c.avgCorr20.toFixed(2) : '-'} · 60D ${c.avgCorr60 != null ? c.avgCorr60.toFixed(2) : '-'}`,
    filenameSlug: `cluster-brief-${slugify(label)}`,
    generatedAt,
    kpis,
    aiThesis,
    pairs,
    tableTitle: `Cluster Members (${rows.length})`,
    tableHeaders: ['Stock / Exposure', 'Sector', '1M', '3M', 'RVOL', 'Confluence'],
    rows,
    markdown: mdLines.join('\n'),
  };
}

export function buildPhraseBrief(args: {
  phrase: any;
  windowDays: number;
  confluenceBySymbol?: Record<string, ConfluenceCompactBadge>;
}): ThemeBriefData {
  const { phrase: p, windowDays, confluenceBySymbol } = args;
  const generatedAt = new Date().toISOString();
  const kpis: ThemeBriefKpi[] = [
    { label: 'Velocity Score', value: `${p.velocityScore}/100`, tone: p.velocityScore >= 60 ? 'emerald' : 'blue' },
    { label: 'Spike Ratio', value: p.spikeRatio != null ? `${Number(p.spikeRatio).toFixed(2)}x` : '-', tone: (p.spikeRatio ?? 0) >= 2 ? 'emerald' : 'amber' },
    { label: 'Mentioning Cos', value: `${p.totalRecentCos}`, tone: 'blue' },
    { label: 'Avg 1M / >50D', value: `${fmtPct(p.avgRet1m)} / ${p.pctAbove50Dma ?? '-'}%`, tone: (p.avgRet1m ?? 0) >= 0 ? 'emerald' : 'rose' },
  ];
  const aiThesis = p.aiBrief
    ? {
        headline: String(p.aiBrief.verdict_headline || p.label),
        summary: String(p.aiBrief.why_now || ''),
        extra: p.aiBrief.risk_to_watch ? `Risk to watch: ${p.aiBrief.risk_to_watch}` : undefined,
        keywords: Array.isArray(p.aiBrief.related_keywords) ? p.aiBrief.related_keywords : [],
        model: p.aiBrief.model_used,
      }
    : undefined;

  const rows: ThemeBriefRow[] = (p.topStocks || []).slice(0, 14).map((st: any) => ({
    symbol: String(st.symbol),
    name: `${st.sector || ''} · ${st.latestDate || ''}`,
    meta: (st.sources || []).map((x: string) => x === 'EP Brief' ? 'EP' : x.slice(0, 3)).join(', '),
    ret1m: fmtPct(st.ret1m),
    ret3m: fmtPct(st.ret3m),
    rvol: st.rvol != null ? `${Number(st.rvol).toFixed(1)}x` : '-',
    extra: st.above50Dma === true ? '>50D' : (st.above50Dma === false ? '<50D' : '-'),
    conf: confTag(confluenceBySymbol, st.symbol),
  }));

  const snippets: ThemeBriefSnippet[] = (p.recentSnippets || []).slice(0, 6).map((sn: any) => ({
    source: String(sn.source || ''),
    symbol: String(sn.symbol || ''),
    date: String(sn.date || ''),
    text: String(sn.text || '').slice(0, 220),
  }));

  const mdLines = [
    `# Phrase Spike Brief: ${p.label}`,
    `_${p.category} · ${p.verdict} · ${windowDays}D window · Generated ${generatedAt.slice(0, 16).replace('T', ' ')} UTC_`,
    '',
    `- **Velocity:** ${p.velocityScore}/100 · **Spike Ratio:** ${p.spikeRatio != null ? `${Number(p.spikeRatio).toFixed(2)}x` : '-'}`,
    `- **Sources:** ${p.recentFilingCos} filings · ${p.recentNewsCos} news (${p.recentNewsArticles} articles) · ${p.recentAuditCos} audits`,
    `- **Price Check:** 1M Avg ${fmtPct(p.avgRet1m)} (Med ${fmtPct(p.medianRet1m)}) · >50 DMA ${p.pctAbove50Dma ?? '-'}%`,
  ];
  if (aiThesis) {
    mdLines.push('', `## AI Check: ${aiThesis.headline}`, aiThesis.summary);
    if (aiThesis.extra) mdLines.push(`- ${aiThesis.extra}`);
  }
  mdLines.push('', '## Mentioning Companies', '| Stock | Sources | 1M | 3M | RVOL | Confluence |', '|---|---|---:|---:|---:|---|');
  rows.forEach(r => mdLines.push(`| ${r.symbol} | ${r.meta} | ${r.ret1m} | ${r.ret3m} | ${r.rvol} | ${r.conf || '-'} |`));
  if (snippets.length) {
    mdLines.push('', '## Evidence Snippets');
    snippets.forEach(sn => mdLines.push(`- **${sn.symbol}** (${sn.source}, ${sn.date}): ${sn.text}`));
  }

  return {
    type: 'phrase',
    id: String(p.id),
    badge: String(p.verdict || 'Phrase Spike'),
    title: String(p.label),
    subtitle: `${p.category} · Filings ${p.recentFilingCos} vs ${p.priorFilingCos} prior 6m (${p.baselineMonthlyFilingRate}/mo -> ${p.recentMonthlyFilingRate}/mo)`,
    filenameSlug: `phrase-brief-${slugify(p.label)}`,
    generatedAt,
    kpis,
    aiThesis,
    tableTitle: `Mentioning Companies (${p.totalRecentCos})`,
    tableHeaders: ['Stock / Sector', 'Sources', '1M', '3M', 'RVOL', 'Confluence'],
    rows,
    snippets,
    markdown: mdLines.join('\n'),
  };
}

function drawMiniTrendChart(
  doc: Doc,
  x: number,
  y: number,
  w: number,
  h: number,
  series: Array<{ date: string; heatScore: number; breadth50Pct: number }>,
): void {
  const valid = series.filter(pt => Number.isFinite(pt.heatScore) && Number.isFinite(pt.breadth50Pct));
  if (valid.length < 2) return;
  doc.save();
  doc.roundedRect(x, y, w, h, 3).fillAndStroke(COLORS.card, COLORS.border);
  doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(6.6)
    .text('HEAT & >50 DMA TREND (22D)', x + 10, y + 7);
  doc.fillColor(COLORS.amber).font('Courier-Bold').fontSize(6.2).text('— HEAT', x + w - 96, y + 7);
  doc.fillColor(COLORS.blue).font('Courier-Bold').fontSize(6.2).text('-- >50D', x + w - 50, y + 7);

  const px = x + 12;
  const py = y + 20;
  const pw = w - 24;
  const ph = h - 30;
  const toX = (i: number) => px + (i / (valid.length - 1)) * pw;
  const toY = (v: number) => py + ph - (Math.max(0, Math.min(100, Number.isFinite(v) ? v : 0)) / 100) * ph;

  // 60 threshold line
  const y60 = toY(60);
  doc.strokeColor('#334155').lineWidth(0.6).dash(3, { space: 3 }).moveTo(px, y60).lineTo(px + pw, y60).stroke().undash();

  // >50 DMA dashed line
  doc.strokeColor(COLORS.blue).lineWidth(1.2).dash(3, { space: 2 });
  valid.forEach((pt, i) => {
    const cx = toX(i);
    const cy = toY(pt.breadth50Pct);
    if (i === 0) doc.moveTo(cx, cy);
    else doc.lineTo(cx, cy);
  });
  doc.stroke().undash();

  // Heat solid line (Bloomberg amber)
  doc.strokeColor(COLORS.amber).lineWidth(1.8);
  valid.forEach((pt, i) => {
    const cx = toX(i);
    const cy = toY(pt.heatScore);
    if (i === 0) doc.moveTo(cx, cy);
    else doc.lineTo(cx, cy);
  });
  doc.stroke();
  doc.restore();
}

export async function renderThemeBriefPdf(brief: ThemeBriefData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      info: {
        Title: safe(`MomentumScan Theme Brief - ${brief.title}`),
        Author: 'MomentumScan Theme Radar',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Bloomberg Terminal obsidian canvas
    doc.rect(0, 0, PAGE_W, PAGE_H).fill(COLORS.bg);

    // Terminal masthead banner
    const hdrH = 84;
    doc.rect(0, 0, PAGE_W, hdrH).fill(COLORS.navy);
    doc.rect(0, 0, PAGE_W, 2.5).fill(COLORS.amber);
    doc.rect(0, hdrH - 2, PAGE_W, 2).fill(COLORS.amber);

    doc.fillColor(COLORS.amber).font('Courier-Bold').fontSize(7.4)
      .text('MOMENTUMSCAN  |  THMR  |  THEME RADAR BRIEF', PAD_X, 15, { characterSpacing: 0.6, lineBreak: false });
    const tsLabel = safe(brief.generatedAt.slice(0, 16).replace('T', ' ') + ' UTC');
    doc.fillColor(COLORS.muted).font('Courier').fontSize(7.2)
      .text(tsLabel, PAD_X, 15, { width: INNER_W, align: 'right', lineBreak: false });

    // Sharp terminal badge
    const badgeTxt = safe(brief.badge).toUpperCase();
    doc.font('Courier-Bold').fontSize(6.6);
    const bw = Math.min(150, doc.widthOfString(badgeTxt) + 14);
    doc.roundedRect(PAD_X, 32, bw, 13.5, 2).fill(COLORS.amber);
    doc.fillColor('#0B0D10').text(badgeTxt, PAD_X + 7, 35.8, { width: bw - 14, lineBreak: false });

    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(17)
      .text(safe(brief.title), PAD_X, 50, { width: INNER_W, ellipsis: true, lineBreak: false });
    doc.fillColor(COLORS.body).font('Courier').fontSize(7.6)
      .text(safe(brief.subtitle), PAD_X, 69, { width: INNER_W, ellipsis: true, lineBreak: false });

    let y = hdrH + 14;

    // 4-card KPI strip
    const kGap = 8;
    const kw = (INNER_W - kGap * 3) / 4;
    const kh = 46;
    brief.kpis.slice(0, 4).forEach((k, idx) => {
      const kx = PAD_X + idx * (kw + kGap);
      const pal = tonePalette(k.tone);
      doc.roundedRect(kx, y, kw, kh, 2.5).fillAndStroke(COLORS.card, COLORS.border);
      doc.rect(kx, y, kw, 2).fill(pal.fg);
      doc.fillColor(COLORS.muted).font('Courier-Bold').fontSize(6.3)
        .text(safe(k.label).toUpperCase(), kx + 9, y + 9, { width: kw - 18, lineBreak: false });
      doc.fillColor(pal.fg).font('Courier-Bold').fontSize(12.5)
        .text(safe(k.value), kx + 9, y + 23, { width: kw - 18, lineBreak: false, ellipsis: true });
    });
    y += kh + 10;

    // Optional Callout (Breadth Thrust / Early Flip)
    if (brief.callout) {
      const pal = tonePalette(brief.callout.tone);
      doc.roundedRect(PAD_X, y, INNER_W, 32, 2.5).fillAndStroke(pal.bg, pal.fg);
      doc.fillColor(pal.fg).font('Courier-Bold').fontSize(7.6)
        .text(safe(brief.callout.title).toUpperCase(), PAD_X + 10, y + 7, { width: INNER_W - 20 });
      doc.fillColor(COLORS.ink).font('Helvetica').fontSize(7.6)
        .text(safe(brief.callout.body), PAD_X + 10, y + 18, { width: INNER_W - 20, ellipsis: true, lineBreak: false });
      y += 40;
    }

    // Sub-theme trend chart + 5-pillar bars side by side
    if (brief.pillars?.length) {
      const hasSeries = (brief.heatSeries?.length || 0) >= 2;
      const chartW = hasSeries ? 285 : 0;
      const pX = hasSeries ? PAD_X + chartW + 10 : PAD_X;
      const pW = hasSeries ? INNER_W - chartW - 10 : INNER_W;
      const boxH = 74;

      if (hasSeries) {
        drawMiniTrendChart(doc, PAD_X, y, chartW, boxH, brief.heatSeries!);
      }

      doc.roundedRect(pX, y, pW, boxH, 3).fillAndStroke(COLORS.card, COLORS.border);
      doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(6.6)
        .text('HEAT SCORE BREAKDOWN (5 PILLARS)', pX + 10, y + 7);
      brief.pillars.forEach((p, idx) => {
        const py = y + 20 + idx * 10;
        doc.fillColor(COLORS.body).font('Helvetica').fontSize(6.8)
          .text(`${safe(p.label)} (${safe(p.weight)})`, pX + 10, py, { width: 78, lineBreak: false });
        const bx = pX + 92;
        const bwBar = Math.max(40, pW - 126);
        doc.roundedRect(bx, py + 1.5, bwBar, 4.5, 1).fill('#1F2937');
        const fillCol = p.value >= 65 ? COLORS.emerald : p.value >= 40 ? COLORS.amber : COLORS.blue;
        doc.roundedRect(bx, py + 1.5, Math.max(2, (Math.min(100, p.value) / 100) * bwBar), 4.5, 1).fill(fillCol);
        doc.fillColor(COLORS.ink).font('Courier-Bold').fontSize(6.8)
          .text(String(Math.round(p.value)), pX + pW - 28, py, { width: 18, align: 'right' });
      });
      y += boxH + 10;
    }

    // Optional AI thesis / decoded theme card
    if (brief.aiThesis && brief.aiThesis.summary) {
      const thesisText = safe(brief.aiThesis.summary);
      doc.font('Helvetica').fontSize(7.8);
      const textH = doc.heightOfString(thesisText, { width: INNER_W - 20 });
      const extraH = brief.aiThesis.extra ? 12 : 0;
      const kwH = brief.aiThesis.keywords?.length ? 12 : 0;
      const cardH = Math.min(120, 32 + textH + extraH + kwH);
      doc.roundedRect(PAD_X, y, INNER_W, cardH, 2.5).fillAndStroke(COLORS.card, COLORS.border);
      doc.rect(PAD_X, y, 2.5, cardH).fill(COLORS.amber);
      doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(7)
        .text(`THESIS  |  ${safe(brief.aiThesis.headline).toUpperCase()}`, PAD_X + 12, y + 8, { width: INNER_W - 24, ellipsis: true, lineBreak: false });
      let cy = y + 21;
      doc.fillColor(COLORS.body).font('Helvetica').fontSize(7.8)
        .text(thesisText, PAD_X + 12, cy, { width: INNER_W - 24, height: Math.max(20, cardH - 36), ellipsis: true });
      cy += Math.min(textH + 4, cardH - 44);
      if (brief.aiThesis.extra && cy < y + cardH - 20) {
        doc.fillColor(COLORS.muted).font('Helvetica').fontSize(7)
          .text(safe(brief.aiThesis.extra), PAD_X + 12, cy, { width: INNER_W - 24, ellipsis: true, lineBreak: false });
        cy += 11;
      }
      if (brief.aiThesis.keywords?.length && cy < y + cardH - 10) {
        doc.fillColor(COLORS.emerald).font('Courier-Bold').fontSize(6.5)
          .text(`2ND-ORDER: ${safe(brief.aiThesis.keywords.join(' | '))}`, PAD_X + 12, cy, { width: INNER_W - 24, ellipsis: true, lineBreak: false });
      }
      y += cardH + 10;
    }

    // Optional tightest correlation pairs bar
    if (brief.pairs?.length) {
      doc.roundedRect(PAD_X, y, INNER_W, 24, 2.5).fillAndStroke(COLORS.slateBg, COLORS.border);
      doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(6.4).text('TIGHTEST PAIRS:', PAD_X + 8, y + 8.5, { lineBreak: false });
      doc.fillColor(COLORS.ink).font('Courier').fontSize(6.8)
        .text(safe(brief.pairs.slice(0, 5).join('  |  ')), PAD_X + 84, y + 8.5, { width: INNER_W - 92, ellipsis: true, lineBreak: false });
      y += 32;
    }

    // Constituents / Members table
    doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(8.2).text(safe(brief.tableTitle).toUpperCase(), PAD_X, y, {
      characterSpacing: 0.4,
    });
    y += 13;

    const colW = [190, 96, 54, 54, 50, INNER_W - (190 + 96 + 54 + 54 + 50)]; // 91.28 for confluence
    const colAlign: Array<'left' | 'right'> = ['left', 'left', 'right', 'right', 'right', 'right'];

    const drawTblHeader = (topY: number) => {
      doc.rect(PAD_X, topY, INNER_W, 18).fillAndStroke(COLORS.navySoft, COLORS.border);
      doc.rect(PAD_X, topY, INNER_W, 1.5).fill(COLORS.amber);
      let cx = PAD_X;
      brief.tableHeaders.forEach((h, i) => {
        doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(6.4)
          .text(safe(h).toUpperCase(), cx + 6, topY + 6, { width: colW[i] - 12, align: colAlign[i], lineBreak: false });
        cx += colW[i];
      });
    };

    drawTblHeader(y);
    y += 18;

    const rowH = 21;
    const maxRowsY = PAGE_H - 46;
    brief.rows.forEach((r, idx) => {
      if (y + rowH > maxRowsY) {
        doc.addPage({ size: 'A4', margin: 0 });
        doc.rect(0, 0, PAGE_W, PAGE_H).fill(COLORS.bg);
        doc.rect(0, 0, PAGE_W, 2).fill(COLORS.amber);
        y = 30;
        drawTblHeader(y);
        y += 18;
      }
      doc.rect(PAD_X, y, INNER_W, rowH).fill(idx % 2 === 1 ? COLORS.rowAlt : COLORS.card);
      doc.moveTo(PAD_X, y + rowH).lineTo(PAD_X + INNER_W, y + rowH).strokeColor(COLORS.divider).lineWidth(0.5).stroke();

      let cx = PAD_X;
      // Col 0: symbol + sub name
      doc.fillColor(COLORS.ink).font('Courier-Bold').fontSize(7.6)
        .text(safe(r.symbol), cx + 6, y + 3.5, { width: colW[0] - 12, lineBreak: false });
      doc.fillColor(COLORS.muted).font('Helvetica').fontSize(6.2)
        .text(safe(r.name), cx + 6, y + 12.2, { width: colW[0] - 12, ellipsis: true, lineBreak: false });
      cx += colW[0];

      const vals = [r.meta, r.ret1m, r.ret3m, r.rvol, r.conf || '-'];
      vals.forEach((val, vi) => {
        const i = vi + 1;
        let col = COLORS.body;
        if (i === 2 || i === 3) {
          if (val.startsWith('+')) col = COLORS.emerald;
          else if (val.startsWith('-')) col = COLORS.rose;
        } else if (i === 5 && val !== '-') {
          col = COLORS.amberBright;
        }
        doc.fillColor(col).font(i >= 2 ? 'Courier-Bold' : 'Helvetica').fontSize(7.1)
          .text(safe(val), cx + 6, y + 7, { width: colW[i] - 12, align: colAlign[i], ellipsis: true, lineBreak: false });
        cx += colW[i];
      });
      y += rowH;
    });

    // Optional Evidence Snippets (Phrase Spikes)
    if (brief.snippets?.length && y < PAGE_H - 95) {
      y += 12;
      doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(8).text('RECENT EVIDENCE FEED', PAD_X, y, {
        characterSpacing: 0.4,
      });
      y += 13;
      for (const sn of brief.snippets) {
        if (y + 30 > PAGE_H - 40) break;
        doc.roundedRect(PAD_X, y, INNER_W, 27, 2.5).fillAndStroke(COLORS.card, COLORS.border);
        doc.fillColor(COLORS.amberBright).font('Courier-Bold').fontSize(6.5)
          .text(`${safe(sn.source)} | ${safe(sn.symbol)} | ${safe(sn.date)}`, PAD_X + 8, y + 4.5, { lineBreak: false });
        doc.fillColor(COLORS.body).font('Helvetica').fontSize(6.7)
          .text(safe(sn.text), PAD_X + 8, y + 13.5, { width: INNER_W - 16, ellipsis: true, lineBreak: false });
        y += 31;
      }
    }

    // Terminal Footer
    doc.save().strokeColor(COLORS.border).lineWidth(0.6).moveTo(PAD_X, PAGE_H - 28).lineTo(PAGE_W - PAD_X, PAGE_H - 28).stroke().restore();
    doc.fillColor(COLORS.muted).font('Courier').fontSize(6.6)
      .text('MOMENTUMSCAN TERMINAL  |  THMR  |  RESEARCH SUMMARY FOR INTERNAL ANALYSIS ONLY - NOT INVESTMENT ADVICE', PAD_X, PAGE_H - 21, { width: INNER_W, align: 'center' });

    doc.end();
  });
}
