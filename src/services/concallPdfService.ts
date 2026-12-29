/**
 * Safe Concall & Filing PDF Fetcher + Signal-Ranked Text Extractor
 *
 * Security & Reliability:
 * - Restricts downloads strictly to http:/https: URLs on Indian exchange / Screener filing hosts
 *   (bseindia.com, nseindia.com, screener.in and subdomains).
 * - Resolves DNS and blocks loopback, private RFC1918, link-local, and metadata IP addresses
 *   on the initial URL and every redirect hop (manual redirects, max 4).
 * - Enforces 15s request timeout and 12 MB streaming byte cap.
 * - Verifies PDF magic bytes (%PDF-) or application/pdf header before invoking pdf-parse-new.
 * - Indexes pages with [Page N] markers and ranks high-signal pages (opening remarks + Q&A
 *   guidance/capex/order book/margin/risk commentary) to fit LLM context budgets cleanly.
 */

import dns from 'node:dns/promises';
import net from 'node:net';

export interface ConcallPdfCandidate {
  label: string;
  quarter: string;
  url: string;
  kind: 'transcript' | 'presentation' | 'filing';
}

export interface ConcallPdfSourceMeta {
  label: string;
  quarter: string;
  url: string;
  kind: 'transcript' | 'presentation' | 'filing';
  pageCount: number;
  pagesSelected: number;
  charCount: number;
}

export interface ConcallPdfCorpus {
  sources: ConcallPdfSourceMeta[];
  combinedText: string;
  totalPages: number;
  totalPagesSelected: number;
}

interface PdfPageEntry {
  pageNumber: number;
  text: string;
}

interface CachedParsedPdf {
  ts: number;
  pageCount: number;
  pages: PdfPageEntry[];
}

const ALLOWED_HOST_SUFFIXES = ['bseindia.com', 'nseindia.com', 'screener.in'];
const MAX_PDF_BYTES = 12 * 1024 * 1024; // 12 MB
const FETCH_TIMEOUT_MS = 8_000;
const PARSE_TIMEOUT_MS = 10_000;
const OVERALL_DEADLINE_MS = 16_000;
const MAX_REDIRECTS = 4;
const PDF_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h
const PDF_CACHE_MAX = 80;
const MIN_MEANINGFUL_CHARS = 180;

const parsedPdfCache = new Map<string, CachedParsedPdf>();

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      val => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      err => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const SIGNAL_TERMS = [
  'guidance', 'outlook', 'margin', 'ebitda', 'opm', 'order book', 'orderbook', 'backlog',
  'capex', 'capacity', 'utilisation', 'utilization', 'revenue', 'growth', 'profit', 'pat',
  'debt', 'working capital', 'cash flow', 'roce', 'roe', 'export', 'tariff', 'pricing',
  'volume', 'pipeline', 'headwind', 'tailwind', 'risk', 'delay', 'commissioning', 'expansion',
  'ramp-up', 'ramp up', 'crore', 'bps', 'basis point', 'dividend', 'buyback', 'acquisition',
  'fy25', 'fy26', 'fy27', 'fy28', 'fy29', 'q1', 'q2', 'q3', 'q4', 'h1', 'h2',
  'question-and-answer', 'moderator', 'analyst', 'management', 'target', 'forecast',
];

function isPrivateOrReservedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (family === 6) {
    const norm = ip.toLowerCase();
    if (norm === '::' || norm === '::1') return true;
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true; // ULA
    if (norm.startsWith('fe8') || norm.startsWith('fe9') || norm.startsWith('fea') || norm.startsWith('feb')) return true; // link-local
    const v4Mapped = norm.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Mapped) return isPrivateOrReservedIp(v4Mapped[1]);
    return false;
  }
  return true;
}

function isAllowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.local')) return false;
  return ALLOWED_HOST_SUFFIXES.some(suffix => h === suffix || h.endsWith(`.${suffix}`));
}

async function assertSafePdfUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || rawUrl.length > 2048) {
    throw new Error('Invalid PDF URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed PDF URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL scheme: ${parsed.protocol}`);
  }
  if (!isAllowedHost(parsed.hostname)) {
    throw new Error(`Host not in filing allowlist: ${parsed.hostname}`);
  }

  // If literal IP, block private ranges immediately (already rejected by allowlist, belt-and-suspenders)
  if (net.isIP(parsed.hostname)) {
    if (isPrivateOrReservedIp(parsed.hostname)) {
      throw new Error('Blocked private IP target');
    }
    return parsed;
  }

  const addrs = await dns.lookup(parsed.hostname, { all: true, verbatim: false });
  if (!addrs.length) {
    throw new Error(`DNS resolution failed for ${parsed.hostname}`);
  }
  for (const addr of addrs) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error(`Blocked private IP resolution for ${parsed.hostname}`);
    }
  }
  return parsed;
}

async function downloadPdfBuffer(initialUrl: string, deadlineTs: number): Promise<{ buffer: Buffer; finalUrl: string } | null> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const remainingMs = deadlineTs - Date.now();
    if (remainingMs <= 500) return null;

    let safeUrl: URL;
    try {
      safeUrl = await assertSafePdfUrl(currentUrl);
    } catch {
      return null;
    }

    const controller = new AbortController();
    const timeoutMs = Math.min(FETCH_TIMEOUT_MS, Math.max(1000, remainingMs));
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.5',
      };
      if (safeUrl.hostname.endsWith('bseindia.com')) {
        headers.Referer = 'https://www.bseindia.com/';
      } else if (safeUrl.hostname.endsWith('nseindia.com')) {
        headers.Referer = 'https://www.nseindia.com/';
      } else if (safeUrl.hostname.endsWith('screener.in')) {
        headers.Referer = 'https://www.screener.in/';
      }

      const res = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        try { await res.body?.cancel(); } catch {}
        if (!loc) return null;
        try {
          currentUrl = new URL(loc, safeUrl).toString();
        } catch {
          return null;
        }
        continue;
      }

      if (!res.ok) return null;

      const contentLen = Number(res.headers.get('content-length') || '0');
      if (Number.isFinite(contentLen) && contentLen > MAX_PDF_BYTES) {
        return null;
      }

      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (contentType && (contentType.includes('text/html') || contentType.includes('audio/') || contentType.includes('video/'))) {
        return null;
      }

      if (!res.body) return null;
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_PDF_BYTES) {
            try { await reader.cancel(); } catch {}
            return null;
          }
          chunks.push(value);
        }
      }

      if (total < 100) return null;
      const buffer = Buffer.concat(chunks.map(c => Buffer.from(c)));
      const magic = buffer.subarray(0, 5).toString('ascii');
      const isPdf = magic === '%PDF-' || contentType.includes('application/pdf');
      if (!isPdf) return null;

      return { buffer, finalUrl: safeUrl.toString() };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

function cleanPageText(raw: string): string {
  return String(raw || '')
    .replace(/\u0000/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function scorePageSignal(text: string): number {
  const low = text.toLowerCase();
  if (low.length < 80) return -5;
  // Penalize pure safe-harbor / legal boilerplate pages
  if (/safe harbor|forward-looking statement|cautionary note|registered office/i.test(low) && !/ebitda|margin|order book|capex|revenue/i.test(low)) {
    return -2;
  }
  let score = 0;
  for (const term of SIGNAL_TERMS) {
    if (low.includes(term)) score += 1;
  }
  // Reward quantitative density (numbers, %, ₹, Cr)
  const numMatches = (text.match(/\b\d+(?:\.\d+)?%|\b\d+(?:,\d+)*(?:\.\d+)?\s*(?:cr|crore|crores|bps|mn|bn)\b|₹\s*\d+/gi) || []).length;
  score += Math.min(8, Math.floor(numMatches / 2));
  return score;
}

async function parsePdfPages(url: string, deadlineTs: number): Promise<CachedParsedPdf | null> {
  const cached = parsedPdfCache.get(url);
  if (cached && Date.now() - cached.ts < PDF_CACHE_TTL_MS) {
    return cached;
  }

  const downloaded = await downloadPdfBuffer(url, deadlineTs);
  if (!downloaded) return null;

  const parseBudgetMs = Math.min(PARSE_TIMEOUT_MS, deadlineTs - Date.now());
  if (parseBudgetMs <= 500) return null;

  try {
    const mod: any = await import('pdf-parse-new');
    const pdfParse = mod.default || mod;
    const pages: PdfPageEntry[] = [];
    let pageCounter = 0;

    const data: any = await withTimeout(
      pdfParse(downloaded.buffer, {
        max: 60, // cap parsing at 60 pages per PDF for predictable latency
        verbosityLevel: 0, // errors only; suppress standardFontDataUrl warnings during text extraction
        pagerender: (pageData: any) => {
          pageCounter++;
          const currentPageNo = pageCounter;
          return pageData.getTextContent({ normalizeWhitespace: true }).then((textContent: any) => {
            let lastY: number | null = null;
            let text = '';
            for (const item of textContent.items || []) {
              const str = String(item?.str || '');
              const y = item?.transform?.[5];
              if (lastY === null || y === lastY) {
                text += (text && !text.endsWith(' ') && !str.startsWith(' ') ? ' ' : '') + str;
              } else {
                text += '\n' + str;
              }
              if (typeof y === 'number') lastY = y;
            }
            const cleaned = cleanPageText(text);
            if (cleaned.length > 0) {
              pages.push({ pageNumber: currentPageNo, text: cleaned });
            }
            return cleaned;
          });
        },
      }),
      parseBudgetMs,
      'PDF parse timed out'
    );

    // Fallback if pagerender yielded empty array but full text exists
    if (pages.length === 0 && typeof data?.text === 'string' && data.text.trim().length >= MIN_MEANINGFUL_CHARS) {
      const cleaned = cleanPageText(data.text);
      const chunks = cleaned.split(/\f+/);
      chunks.forEach((c, idx) => {
        const trimmed = c.trim();
        if (trimmed) pages.push({ pageNumber: idx + 1, text: trimmed });
      });
    }

    const totalChars = pages.reduce((sum, p) => sum + p.text.length, 0);
    if (totalChars < MIN_MEANINGFUL_CHARS) {
      return null;
    }

    const entry: CachedParsedPdf = {
      ts: Date.now(),
      pageCount: Number(data?.numpages || pages.length) || pages.length,
      pages,
    };

    if (parsedPdfCache.size >= PDF_CACHE_MAX) {
      const oldestKey = parsedPdfCache.keys().next().value;
      if (oldestKey) parsedPdfCache.delete(oldestKey);
    }
    parsedPdfCache.set(url, entry);
    return entry;
  } catch {
    return null;
  }
}

function selectHighSignalPages(
  pages: PdfPageEntry[],
  maxChars: number
): { selected: PdfPageEntry[]; charCount: number } {
  if (!pages.length || maxChars <= 0) return { selected: [], charCount: 0 };

  const totalAll = pages.reduce((s, p) => s + p.text.length + 14, 0);
  if (totalAll <= maxChars) {
    return { selected: pages, charCount: totalAll };
  }

  const chosen = new Set<number>();
  let used = 0;

  // 1. Always preserve opening remarks / first 2 substantial pages (up to ~35% of budget)
  const openingBudget = Math.floor(maxChars * 0.35);
  let openingUsed = 0;
  for (let i = 0; i < Math.min(3, pages.length); i++) {
    const p = pages[i];
    if (p.text.length < 120) continue;
    const cost = p.text.length + 14;
    if (openingUsed + cost <= openingBudget || chosen.size === 0) {
      chosen.add(i);
      const take = Math.min(cost, maxChars - used);
      used += take;
      openingUsed += take;
    }
  }

  // 2. Score remaining pages and pick highest-signal pages within budget
  const ranked = pages
    .map((p, idx) => ({ idx, score: scorePageSignal(p.text), len: p.text.length + 14 }))
    .filter(x => !chosen.has(x.idx) && x.score >= 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  for (const item of ranked) {
    if (used >= maxChars - 200) break;
    if (used + item.len <= maxChars) {
      chosen.add(item.idx);
      used += item.len;
    }
  }

  // 3. Sort chosen pages chronologically & clamp last page if slightly over budget
  const sortedIdx = Array.from(chosen).sort((a, b) => a - b);
  const selected: PdfPageEntry[] = [];
  let finalUsed = 0;
  for (const idx of sortedIdx) {
    const p = pages[idx];
    const remaining = maxChars - finalUsed;
    if (remaining <= 150) break;
    const text = p.text.length + 14 > remaining ? p.text.slice(0, remaining - 40) + ' …' : p.text;
    selected.push({ pageNumber: p.pageNumber, text });
    finalUsed += text.length + 14;
  }

  return { selected, charCount: finalUsed };
}

export async function fetchAndExtractConcallPdfs(
  candidates: ConcallPdfCandidate[],
  options?: { maxSources?: number; maxTotalChars?: number; overallDeadlineMs?: number }
): Promise<ConcallPdfCorpus> {
  const maxSources = Math.max(1, Math.min(3, options?.maxSources ?? 2));
  const maxTotalChars = Math.max(4000, options?.maxTotalChars ?? 36_000);
  const deadlineTs = Date.now() + Math.max(3000, options?.overallDeadlineMs ?? OVERALL_DEADLINE_MS);

  // Deduplicate URLs preserving priority order (transcripts first, then presentations, then filings)
  const seen = new Set<string>();
  const ordered = candidates
    .filter(c => {
      const u = String(c?.url || '').trim();
      if (!u || seen.has(u)) return false;
      if (!/^https?:\/\//i.test(u)) return false;
      if (/youtube\.com|youtu\.be|vimeo\.com|\.mp3($|\?)|\.mp4($|\?)|audio/i.test(u)) return false;
      seen.add(u);
      return true;
    })
    .slice(0, 6); // attempt up to 6 candidates to successfully extract up to maxSources PDFs

  const sources: ConcallPdfSourceMeta[] = [];
  const sections: string[] = [];
  let totalPages = 0;
  let totalPagesSelected = 0;
  let remainingChars = maxTotalChars;

  for (const cand of ordered) {
    if (sources.length >= maxSources || remainingChars < 2500 || Date.now() >= deadlineTs - 500) break;
    const parsed = await parsePdfPages(cand.url, deadlineTs);
    if (!parsed || !parsed.pages.length) continue;

    // Allocate larger share to transcripts (primary source), remaining to second document
    const share = sources.length === 0 && maxSources > 1
      ? Math.floor(maxTotalChars * (cand.kind === 'transcript' ? 0.68 : 0.55))
      : remainingChars;
    const budget = Math.min(remainingChars, Math.max(4000, share));

    const { selected, charCount } = selectHighSignalPages(parsed.pages, budget);
    if (!selected.length) continue;

    const kindTitle = cand.kind === 'transcript'
      ? 'Concall Transcript'
      : cand.kind === 'presentation'
        ? 'Investor Presentation'
        : 'Exchange Filing PDF';

    sources.push({
      label: cand.label || kindTitle,
      quarter: cand.quarter || 'Recent',
      url: cand.url,
      kind: cand.kind,
      pageCount: parsed.pageCount,
      pagesSelected: selected.length,
      charCount,
    });

    totalPages += parsed.pageCount;
    totalPagesSelected += selected.length;
    remainingChars -= charCount;

    const body = selected.map(p => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
    sections.push(`=== DOCUMENT ${sources.length}: ${kindTitle} (${cand.quarter || 'Recent'} · ${cand.label}) ===\n${body}`);
  }

  return {
    sources,
    combinedText: sections.join('\n\n'),
    totalPages,
    totalPagesSelected,
  };
}

export interface FullTranscriptChunk {
  index: number;
  pageStart: number;
  pageEnd: number;
  charCount: number;
  text: string;
}

export interface FullTranscriptResult {
  source: ConcallPdfSourceMeta | null;
  pages: PdfPageEntry[];
  chunks: FullTranscriptChunk[];
  companionSource: ConcallPdfSourceMeta | null;
  companionText: string;
  totalChars: number;
}

export function chunkTranscriptPages(
  pages: PdfPageEntry[],
  targetChunkChars = 22_000,
  maxChunks = 6
): FullTranscriptChunk[] {
  if (!pages.length) return [];
  const safeTarget = Math.max(8_000, targetChunkChars);
  const totalChars = pages.reduce((s, p) => s + p.text.length + 14, 0);

  // Compute balanced chunk target if full transcript exceeds maxChunks * targetChunkChars
  const effectiveTarget = totalChars > safeTarget * maxChunks
    ? Math.ceil(totalChars / maxChunks)
    : safeTarget;

  const chunks: FullTranscriptChunk[] = [];
  let bucket: PdfPageEntry[] = [];
  let bucketChars = 0;

  const flush = () => {
    if (!bucket.length) return;
    const text = bucket.map(p => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
    chunks.push({
      index: chunks.length + 1,
      pageStart: bucket[0].pageNumber,
      pageEnd: bucket[bucket.length - 1].pageNumber,
      charCount: text.length,
      text,
    });
    bucket = [];
    bucketChars = 0;
  };

  for (const p of pages) {
    const cost = p.text.length + 14;
    if (bucket.length > 0 && bucketChars + cost > effectiveTarget && chunks.length < maxChunks - 1) {
      flush();
    }
    bucket.push(p);
    bucketChars += cost;
  }
  flush();

  return chunks;
}

/**
 * Fetches the ENTIRE latest earnings-call transcript (every meaningful page, no signal-dropping)
 * plus optionally one concise companion presentation/filing summary for cross-verification.
 */
export async function fetchFullConcallTranscript(
  candidates: ConcallPdfCandidate[],
  options?: {
    maxTotalChars?: number;
    chunkChars?: number;
    maxChunks?: number;
    overallDeadlineMs?: number;
    includeCompanion?: boolean;
  }
): Promise<FullTranscriptResult> {
  const maxTotalChars = Math.max(20_000, options?.maxTotalChars ?? 180_000);
  const chunkChars = Math.max(10_000, options?.chunkChars ?? 22_000);
  const maxChunks = Math.max(1, Math.min(8, options?.maxChunks ?? 6));
  const includeCompanion = options?.includeCompanion ?? true;
  const deadlineTs = Date.now() + Math.max(8_000, options?.overallDeadlineMs ?? 26_000);

  const seen = new Set<string>();
  const ordered = candidates
    .filter(c => {
      const u = String(c?.url || '').trim();
      if (!u || seen.has(u)) return false;
      if (!/^https?:\/\//i.test(u)) return false;
      if (/youtube\.com|youtu\.be|vimeo\.com|\.mp3($|\?)|\.mp4($|\?)|audio/i.test(u)) return false;
      seen.add(u);
      return true;
    })
    .slice(0, 6);

  // Strictly pick the highest-priority primary transcript first so two quarters never mix labels
  const primaryOrdered = [
    ...ordered.filter(c => c.kind === 'transcript'),
    ...ordered.filter(c => c.kind === 'presentation'),
    ...ordered.filter(c => c.kind === 'filing'),
  ];

  let primarySource: ConcallPdfSourceMeta | null = null;
  let primaryPages: PdfPageEntry[] = [];
  let totalChars = 0;
  let primaryUrl = '';

  for (const cand of primaryOrdered) {
    if (Date.now() >= deadlineTs - 1_500) break;
    const parsed = await parsePdfPages(cand.url, deadlineTs);
    if (!parsed || !parsed.pages.length) continue;

    // Keep all pages chronologically up to maxTotalChars (covers full 30-50 page transcripts)
    const kept: PdfPageEntry[] = [];
    let used = 0;
    for (const p of parsed.pages) {
      const cost = p.text.length + 14;
      if (used + cost > maxTotalChars) {
        const rem = maxTotalChars - used;
        if (rem > 200) {
          kept.push({ pageNumber: p.pageNumber, text: p.text.slice(0, rem - 40) + ' …' });
          used += rem;
        }
        break;
      }
      kept.push(p);
      used += cost;
    }

    if (!kept.length) continue;
    primaryUrl = cand.url;
    primaryPages = kept;
    totalChars = used;
    primarySource = {
      label: cand.label || (cand.kind === 'transcript' ? 'Concall Transcript' : 'Investor Filing'),
      quarter: cand.quarter || 'Recent',
      url: cand.url,
      kind: cand.kind,
      pageCount: parsed.pageCount,
      pagesSelected: kept.length,
      charCount: used,
    };
    break;
  }

  let companionSource: ConcallPdfSourceMeta | null = null;
  let companionText = '';

  if (includeCompanion && primarySource && Date.now() < deadlineTs - 3_500) {
    // Only pull an investor presentation or filing (NOT a second older quarter transcript) to prevent quarter confusion
    const companionCand = ordered.find(c => c.url !== primaryUrl && c.kind !== 'transcript');
    if (companionCand) {
      const parsedComp = await parsePdfPages(companionCand.url, deadlineTs);
      if (parsedComp && parsedComp.pages.length) {
        const { selected, charCount } = selectHighSignalPages(parsedComp.pages, 16_000);
        if (selected.length) {
          companionSource = {
            label: companionCand.label || (companionCand.kind === 'presentation' ? 'Investor Presentation' : 'Exchange Filing PDF'),
            quarter: companionCand.quarter || primarySource.quarter,
            url: companionCand.url,
            kind: companionCand.kind,
            pageCount: parsedComp.pageCount,
            pagesSelected: selected.length,
            charCount,
          };
          companionText = selected.map(p => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
        }
      }
    }
  }

  const chunks = chunkTranscriptPages(primaryPages, chunkChars, maxChunks);

  return {
    source: primarySource,
    pages: primaryPages,
    chunks,
    companionSource,
    companionText,
    totalChars,
  };
}

