import { safeGet } from './safeFetch';
import { isGoogleNewsUrl, resolveGoogleNewsUrl } from './gnewsResolver';

function extractBizTocOutboundUrl(html: string): string | null {
  const candidates: string[] = [];
  const patterns = [
    /This story appeared on\s*<a[^>]+href=["'](https?:\/\/[^"']+)["']/gi,
    /<a[^>]+class=["'][^"']*(?:story-link|source-link|external)[^"']*["'][^>]+href=["'](https?:\/\/[^"']+)["']/gi,
    /<h1[\s\S]*?<\/h1>[\s\S]{0,600}?<a[^>]+href=["'](https?:\/\/[^"']+)["']/gi,
  ];
  for (const re of patterns) {
    for (const m of html.matchAll(re)) {
      if (m[1]) candidates.push(m[1]);
    }
  }
  const blockedHosts = /(^|\.)(biztoc\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|facebook\.com|linkedin\.com|reddit\.com|instagram\.com|t\.me|google\.com)$/i;
  for (const cand of candidates) {
    try {
      const u = new URL(cand);
      if (!blockedHosts.test(u.hostname)) return u.href;
    } catch (_) {}
  }
  return null;
}

export async function loadArticle(rawUrl: string): Promise<{ html: string; finalUrl: string }> {
  const parsed = new URL(rawUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad scheme');
  let target = parsed;
  if (isGoogleNewsUrl(parsed.href)) {
    try {
      target = new URL(await resolveGoogleNewsUrl(parsed.href));
    } catch (e: any) {
      console.warn(`[Newsdesk Article] GN resolve notice: ${e.message}`);
    }
  }
  const { res, url } = await safeGet(target);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();

  if (/(^|\.)biztoc\.com$/i.test(url.hostname)) {
    const outbound = extractBizTocOutboundUrl(html);
    if (outbound) {
      try {
        const { res: outRes, url: outUrl } = await safeGet(new URL(outbound));
        if (outRes.ok) {
          const outHtml = await outRes.text();
          return { html: outHtml, finalUrl: outUrl.href };
        }
      } catch (_) {}
    }
  }

  return { html, finalUrl: url.href };
}


// 1. pull the article body out of the HTML (paragraph heuristics)
// 2. split into sentences
// 3. rank sentences with TextRank (sentence-similarity graph + PageRank)
// 4. return the top sentences in their original order, plus key figures

export interface Paragraph {
  text: string;
  heading: boolean;
}

export interface ExtractedArticle {
  title: string;
  description: string;
  image: string | null;
  paragraphs: Paragraph[];
}

export interface ArticleSummaryResult {
  status: 'ok' | 'thin' | 'blocked';
  title: string;
  image: string | null;
  summary: string[];
  figures: string[];
  paragraphs: Paragraph[];
  words: number;
  readingMinutes: number;
  host?: string;
  url?: string;
  reason?: string;
}

const STOP = new Set(
  `a an the and or but if then than so as of to in on at by for with from into over under about after before between during without within is are was were be been being am do does did done have has had having will would shall should can could may might must it its this that these those there here he she they them his her their our your we you i not no nor too very just also more most less least much many some any all each every other such own same only own up down out off again further once said says say told according per via new news mr mrs ms dr`.split(/\s+/)
);

const BOILERPLATE = /(cookie|subscribe|sign in|log in|newsletter|advertis|all rights reserved|copyright|click here|read more|follow us|download the app|terms of (use|service)|privacy policy|javascript|enable js|share this|related (stories|articles)|also read|watch:|photo:|image:|file photo|getty|sponsored|we use cookies|whatsapp|telegram channel|©)/i;

const decode = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;|&#039;/g, "'").replace(/&rsquo;|&lsquo;/g, '’')
  .replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&hellip;/g, '…');

const stripTags = (s: string) => decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function meta(html: string, key: string): string {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, 'i');
  const m = html.match(re);
  return m ? decode(m[1] ?? m[2] ?? '').trim() : '';
}

/** Pull title, description and body paragraphs out of an article page. */
export function extractArticle(html: string): ExtractedArticle {
  const title = meta(html, 'og:title') || stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const description = meta(html, 'og:description') || meta(html, 'description');
  const image = meta(html, 'og:image') || null;

  let body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|form|nav|header|footer|aside|button|select)\b[\s\S]*?<\/\1>/gi, ' ');

  // Prefer an <article> when the page has it
  const articles = [...body.matchAll(/<article\b[\s\S]*?<\/article>/gi)].map((m) => m[0]);
  if (articles.length) body = articles.sort((a, b) => b.length - a.length)[0];

  const paragraphs: Paragraph[] = [];
  const seen = new Set<string>();

  for (const m of body.matchAll(/<(p|h2|h3|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase();
    const text = stripTags(m[2]);
    if (tag === 'li' && text.length < 80) continue;
    if (tag.startsWith('h')) {
      if (text.length > 6 && text.length < 120) paragraphs.push({ text, heading: true });
      continue;
    }
    if (text.length < 50 || BOILERPLATE.test(text) || seen.has(text)) continue;

    const linkText = [...m[2].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].reduce((n, a) => n + stripTags(a[1]).length, 0);
    if (linkText > text.length * 0.6) continue;

    seen.add(text);
    paragraphs.push({ text, heading: false });
  }

  const clean = paragraphs.filter((p, i) => !p.heading || (paragraphs[i + 1] && !paragraphs[i + 1].heading));
  return { title, description, image, paragraphs: clean };
}

const ABBR = /\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Inc|Ltd|Co|Corp|vs|etc|No|Rs|Cr|Lt|Gen|Col|Sen|Rep|Gov|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|U\.S|U\.K|U\.N|E\.U|a\.m|p\.m)\.$/;

export function splitSentences(text: string): string[] {
  const raw = text.replace(/\s+/g, ' ').split(/(?<=[.!?])["”’)]*\s+(?=["“‘(]?[A-Z0-9₹$])/);
  const out: string[] = [];
  for (const piece of raw) {
    const last = out[out.length - 1];
    if (last && (ABBR.test(last) || /\b[A-Z]\.$/.test(last) || (/\d\.$/.test(last) && piece.length < 4))) {
      out[out.length - 1] = `${last} ${piece}`;
    } else {
      out.push(piece);
    }
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

const stem = (w: string) => w.replace(/(ing|ed|es|s|ly)$/, (m, _s, off) => (off > 3 ? '' : m));

function tokenize(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9₹$%.\s]/g, ' ').split(/\s+/)
    .map((w) => w.replace(/^\.+|\.+$/g, '')).filter((w) => w.length > 2 && !STOP.has(w)).map(stem);
}

function textRank(sentences: string[], tokens: string[][]): Float64Array {
  const n = sentences.length;
  const sets = tokens.map((t) => new Set(t));
  const sim = Array.from({ length: n }, () => new Float64Array(n));

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (sets[i].size < 3 || sets[j].size < 3) continue;
      let inter = 0;
      for (const t of sets[i]) if (sets[j].has(t)) inter++;
      const s = inter / (Math.log(sets[i].size + 1) + Math.log(sets[j].size + 1));
      sim[i][j] = sim[j][i] = s;
    }
  }

  const out = new Float64Array(n).fill(1 / n);
  const rowSum = sim.map((r) => r.reduce((a, b) => a + b, 0));

  for (let iter = 0; iter < 30; iter++) {
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < n; j++) if (sim[j][i] && rowSum[j]) acc += (sim[j][i] / rowSum[j]) * out[j];
      next[i] = 0.15 / n + 0.85 * acc;
    }
    out.set(next);
  }
  return out;
}

export function summarizeText(text: string, { title = '', count = 3, minLen = 45, maxLen = 320 } = {}): string[] {
  const all = splitSentences(text);
  const candidates = all
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => s.length >= minLen && s.length <= maxLen && !BOILERPLATE.test(s) && !/^["“]?(Also|Read|Watch|See)\b/.test(s));

  if (candidates.length <= count) return candidates.map((c) => c.s);

  const sentences = candidates.map((c) => c.s);
  const tokens = sentences.map(tokenize);
  const rank = textRank(sentences, tokens);
  const titleSet = new Set(tokenize(title));

  const scored = candidates.map((c, i) => {
    let titleHits = 0;
    for (const t of tokens[i]) if (titleSet.has(t)) titleHits++;
    const titleBoost = titleSet.size ? 1 + (titleHits / titleSet.size) * 0.8 : 1;
    const lead = 1 + Math.max(0, 0.6 - (c.idx / Math.max(all.length, 1)) * 1.5);
    const hasFigure = /(\d|₹|\$|%)/.test(c.s) ? 1.08 : 1;
    return { ...c, score: rank[i] * titleBoost * lead * hasFigure };
  });

  const picked: Array<{ s: string; idx: number; score: number }> = [];
  for (const cand of scored.sort((a, b) => b.score - a.score)) {
    const ts = new Set(tokenize(cand.s));
    const dup = picked.some((p) => {
      const ps = new Set(tokenize(p.s));
      let inter = 0; for (const t of ts) if (ps.has(t)) inter++;
      return inter / (Math.min(ts.size, ps.size) || 1) > 0.7;
    });
    if (!dup) picked.push(cand);
    if (picked.length === count) break;
  }
  return picked.sort((a, b) => a.idx - b.idx).map((p) => p.s);
}

const FIGURE_RE = /(?:₹|Rs\.?\s?|INR\s?|US\$|\$|€|£)\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:trillion|billion|million|thousand|crore|lakh|bn|mn|tn|cr|k)\b)?|\b\d[\d,]*(?:\.\d+)?(?:\s?%|\s?(?:per cent|percent|basis points|bps|crore|lakh|billion|million|trillion)\b)/gi;

export function extractFigures(sentences: string[], limit = 5): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of sentences) {
    for (const m of s.matchAll(FIGURE_RE)) {
      let f = m[0].replace(/\s+/g, ' ').trim().replace(/[.,]$/, '');
      f = f.replace(/^(?:Rs\.?\s?|INR\s?)/i, '₹');
      const k = f.toLowerCase();
      if (!seen.has(k) && f.length >= 2) { seen.add(k); out.push(f); }
      if (out.length === limit) return out;
    }
  }
  return out;
}

const GENERIC_DESC = /(entire business world|one-stop finance|get the latest|breaking news,? (world|latest)|top stories|news hub|subscribe|enjoy the videos and music you love|upload original content)/i;
const JUNK_PAGE_TITLE = /^(-?\s*YouTube|Just a moment\.\.\.|Access Denied|403 Forbidden|Attention Required!|Robot or human\?|Subscribe to read)$/i;

export function summarizeBlurb(title: string, blurbs: string[]): ArticleSummaryResult {
  const cleanBlurbs = blurbs.filter((b) => b && !GENERIC_DESC.test(b));
  const text = cleanBlurbs.join(' ');
  const titleTokens = new Set(tokenize(title));
  let summary = summarizeText(text, { title, count: 2, minLen: 25 }).filter((sentence) => {
    const t = tokenize(sentence);
    let hit = 0; for (const w of t) if (titleTokens.has(w)) hit++;
    return !(t.length && hit / t.length >= 0.85);
  });
  if (summary.length === 0 && cleanBlurbs.length > 0 && cleanBlurbs[0].trim().length > 20) {
    summary = [cleanBlurbs[0].trim()];
  }
  if (summary.length === 0 && title) {
    summary = [title];
  }
  return {
    status: 'blocked',
    title,
    image: null,
    summary,
    figures: extractFigures([title, ...summary]),
    paragraphs: cleanBlurbs.filter(b => b.trim().length > 20).map(b => ({ text: b.trim(), heading: false })),
    words: text ? text.split(/\s+/).filter(Boolean).length : title.split(/\s+/).filter(Boolean).length,
    readingMinutes: 1,
  };
}

export function summarizeArticle(html: string, { fallbackTitle = '', fallbackDescription = '' } = {}): ArticleSummaryResult {
  const a = extractArticle(html);
  const validExtractedTitle = a.title && !JUNK_PAGE_TITLE.test(a.title.trim()) ? a.title.trim() : '';
  const title = fallbackTitle || validExtractedTitle || 'Market Intelligence Dispatch';
  const filteredParagraphs = a.paragraphs.filter((p) => !GENERIC_DESC.test(p.text));
  const body = filteredParagraphs.filter((p) => !p.heading).map((p) => p.text).join(' ');
  const words = body.split(/\s+/).filter(Boolean).length;
  const thin = filteredParagraphs.filter((p) => !p.heading).length < 3 || words < 120;
  const pageDesc = a.description && !GENERIC_DESC.test(a.description) ? a.description : '';
  const source = thin ? [fallbackDescription, pageDesc, body].filter(Boolean).join(' ') : body;
  let summary = summarizeText(source || fallbackDescription || title, { title, count: thin ? 2 : 3, minLen: thin ? 25 : 45 });
  if (summary.length === 0) {
    const fallbackText = fallbackDescription || pageDesc || title;
    if (fallbackText) summary = [fallbackText];
  }

  const finalParagraphs = filteredParagraphs.length > 0
    ? filteredParagraphs.slice(0, 60)
    : ([fallbackDescription, pageDesc].filter(b => b && b.trim().length > 20).map(b => ({ text: b.trim(), heading: false })));

  return {
    status: thin ? 'thin' : 'ok',
    title,
    image: a.image || null,
    summary,
    figures: extractFigures(summary.length ? [title, ...summary] : [title, ...splitSentences(body).slice(0, 8)]),
    paragraphs: finalParagraphs,
    words: words || (fallbackDescription ? fallbackDescription.split(/\s+/).length : 35),
    readingMinutes: Math.max(1, Math.round((words || 120) / 220)),
  };
}

function escapeReaderHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeReaderUrl(raw: string): string {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // Reject malformed or non-http(s) URLs
  }
  return '#';
}

export function renderCleanReaderHtml(
  data: ArticleSummaryResult,
  opts: { fallbackTitle?: string; fallbackDescription?: string; fallbackSource?: string; originalUrl: string }
): string {
  const title = escapeReaderHtml(opts.fallbackTitle || data.title || 'Financial Market Dispatch');
  const host = escapeReaderHtml(data.host || opts.fallbackSource || 'Financial Publication');
  const targetUrl = escapeReaderHtml(safeReaderUrl(data.url || opts.originalUrl));
  const readMin = data.readingMinutes || 1;
  const wordCount = data.words || 0;
  const isFallback = data.status === 'blocked' || !data.paragraphs || data.paragraphs.length < 2;

  const bulletsHtml = (data.summary && data.summary.length > 0)
    ? data.summary.map(b => `<li style="margin-bottom:0.5rem;line-height:1.55;color:#e2e8f0;">${escapeReaderHtml(b)}</li>`).join('')
    : (opts.fallbackDescription ? `<li style="margin-bottom:0.5rem;line-height:1.55;color:#e2e8f0;">${escapeReaderHtml(opts.fallbackDescription)}</li>` : '');

  const figuresHtml = (data.figures && data.figures.length > 0)
    ? `<div style="margin-top:0.85rem;padding-top:0.75rem;border-top:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
         <span style="font-size:0.72rem;font-weight:700;color:#34d399;text-transform:uppercase;letter-spacing:0.05em;">Key Figures:</span>
         ${data.figures.map(f => `<span style="font-family:'IBM Plex Mono',monospace;font-size:0.75rem;padding:2px 8px;border-radius:4px;background:rgba(16,185,129,0.12);color:#34d399;border:1px solid rgba(16,185,129,0.3);">${escapeReaderHtml(f)}</span>`).join('')}
       </div>`
    : '';

  const paragraphsHtml = (data.paragraphs && data.paragraphs.length > 0)
    ? data.paragraphs.map(p => p.heading
        ? `<h2 style="font-size:1.18rem;font-weight:700;color:#f8fafc;margin:1.6rem 0 0.65rem 0;line-height:1.35;">${escapeReaderHtml(p.text)}</h2>`
        : `<p style="font-size:1.02rem;line-height:1.75;color:#cbd5e1;margin:0 0 1.15rem 0;">${escapeReaderHtml(p.text)}</p>`
      ).join('')
    : (opts.fallbackDescription
        ? `<p style="font-size:1.02rem;line-height:1.75;color:#cbd5e1;margin:0 0 1.15rem 0;">${escapeReaderHtml(opts.fallbackDescription)}</p>`
        : '');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 2rem 1.5rem 3.5rem 1.5rem;
      background: #0f131d;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .reader-shell {
      max-width: 720px;
      margin: 0 auto;
    }
    .meta-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1rem;
      padding-bottom: 0.85rem;
      border-bottom: 1px solid #1e293b;
      font-size: 0.78rem;
      color: #94a3b8;
    }
    .source-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(59, 130, 246, 0.14);
      color: #60a5fa;
      border: 1px solid rgba(59, 130, 246, 0.3);
      font-weight: 600;
      font-size: 0.74rem;
    }
    h1 {
      font-size: 1.55rem;
      font-weight: 800;
      color: #f8fafc;
      line-height: 1.32;
      margin: 0 0 1.25rem 0;
      letter-spacing: -0.015em;
    }
    .hero-img {
      width: 100%;
      max-height: 360px;
      object-fit: cover;
      border-radius: 10px;
      border: 1px solid #1e293b;
      margin-bottom: 1.35rem;
      display: block;
    }
    .insights-card {
      background: linear-gradient(145deg, rgba(30, 41, 59, 0.75), rgba(15, 23, 42, 0.9));
      border: 1px solid rgba(251, 191, 36, 0.28);
      border-radius: 10px;
      padding: 1rem 1.2rem;
      margin-bottom: 1.65rem;
    }
    .insights-title {
      font-size: 0.76rem;
      font-weight: 700;
      color: #fbbf24;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 0.6rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .fallback-banner {
      margin-top: 1.5rem;
      padding: 1.1rem 1.25rem;
      border-radius: 10px;
      background: rgba(30, 41, 59, 0.55);
      border: 1px solid #334155;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 1rem;
    }
    .btn-ext {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      border-radius: 6px;
      background: #2563eb;
      color: #ffffff;
      font-weight: 600;
      font-size: 0.82rem;
      text-decoration: none;
      transition: background 0.15s ease;
    }
    .btn-ext:hover {
      background: #1d4ed8;
    }
  </style>
</head>
<body>
  <div class="reader-shell">
    <div class="meta-bar">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="source-pill">📰 ${host}</span>
        <span>•</span>
        <span>⏱️ ${readMin} min read</span>
        ${wordCount > 0 ? `<span>•</span><span>${wordCount} words</span>` : ''}
        <span style="padding:2px 7px;border-radius:4px;font-size:0.7rem;background:${isFallback ? 'rgba(245,158,11,0.14)' : 'rgba(16,185,129,0.14)'};color:${isFallback ? '#fbbf24' : '#34d399'};">
          ${isFallback ? 'Curated Dispatch View' : 'Clean Reader Extracted'}
        </span>
      </div>
      <a href="${targetUrl}" target="_blank" rel="noopener noreferrer" style="color:#60a5fa;text-decoration:none;font-weight:600;">
        Open Publisher Site &rarr;
      </a>
    </div>

    <h1>${title}</h1>

    ${data.image ? `<img class="hero-img" src="${escapeReaderHtml(data.image)}" alt="" onerror="this.style.display='none'" />` : ''}

    ${bulletsHtml ? `
      <div class="insights-card">
        <div class="insights-title">
          <span>⚡ Executive Story Takeaways (TextRank)</span>
        </div>
        <ul style="margin:0;padding-left:1.2rem;">
          ${bulletsHtml}
        </ul>
        ${figuresHtml}
      </div>
    ` : ''}

    <div class="article-body">
      ${paragraphsHtml}
    </div>

    <div class="fallback-banner">
      <div style="font-size:0.82rem;color:#94a3b8;max-width:460px;line-height:1.45;">
        ${isFallback
          ? 'This publisher restricts full-text syndication or requires a direct session. Key takeaways and dispatch summary are shown above.'
          : 'Extracted in distraction-free Clean Reader mode. View original charts or interactive media on the publisher site.'}
      </div>
      <a class="btn-ext" href="${targetUrl}" target="_blank" rel="noopener noreferrer">
        Read on ${host} &rarr;
      </a>
    </div>
  </div>
</body>
</html>`;
}

