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
  dateIso?: string;
}

export type ConcallAuditSlotKind = 'q0_transcript' | 'q1_transcript' | 'q0_ppt';

export type ConcallAuditMode =
  | '2-quarter-transcript'
  | 'single-quarter-transcript'
  | 'presentation-only'
  | 'financials-only';

export interface ConcallAuditSlotSourceMeta extends ConcallPdfSourceMeta {
  slot: ConcallAuditSlotKind;
  displayType: string;
  fullTextRead: boolean;
  dateIso?: string;
  detectedCallDate?: string;
}

export interface ConcallAuditSlotDoc {
  meta: ConcallAuditSlotSourceMeta;
  pages: PdfPageEntry[];
  text: string;
}

export interface ConcallAuditDocumentsResult {
  q0Transcript: ConcallAuditSlotDoc | null;
  q1Transcript: ConcallAuditSlotDoc | null;
  q0Ppt: ConcallAuditSlotDoc | null;
  sources: ConcallAuditSlotSourceMeta[];
  totalPagesRead: number;
  totalPagesAvailable: number;
  auditMode: ConcallAuditMode;
  auditBadge: string;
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
  isFullRead: boolean;
}

const ALLOWED_HOST_SUFFIXES = ['bseindia.com', 'nseindia.com', 'nseindia.in', 'screener.in'];
const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20 MB (supports full illustrated investor presentations)
const FETCH_TIMEOUT_MS = 18_000;
const PARSE_TIMEOUT_MS = 25_000;
const OVERALL_DEADLINE_MS = 16_000;
const MAX_REDIRECTS = 4;
const PDF_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12h
const PDF_CACHE_MAX = 80;
const MIN_MEANINGFUL_CHARS = 180;
const MIN_TRANSCRIPT_PAGES = 4;
const MIN_TRANSCRIPT_CHARS = 4_000;
const MIN_PRIOR_TRANSCRIPT_GAP_DAYS = 45;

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

function resolveBseDirectFallbackUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.endsWith('bseindia.com') && /\/AnnPdfOpen\.aspx$/i.test(u.pathname)) {
      const pname = u.searchParams.get('Pname');
      if (pname && /^[a-zA-Z0-9._-]+\.pdf$/i.test(pname)) {
        return `https://www.bseindia.com/xml-data/corpfiling/AttachHis/${pname}`;
      }
    }
  } catch {}
  return null;
}

async function downloadPdfBuffer(initialUrl: string, deadlineTs: number): Promise<{ buffer: Buffer; finalUrl: string } | null> {
  let currentUrl = initialUrl;
  let triedBseDirect = false;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const remainingMs = deadlineTs - Date.now();
    if (remainingMs <= 500) return null;

    let safeUrl: URL;
    try {
      safeUrl = await assertSafePdfUrl(currentUrl);
    } catch (e: any) {
      console.info(`[Concall PDF] URL blocked: ${currentUrl.slice(0, 90)} (${e?.message || e})`);
      return null;
    }

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.5',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    if (safeUrl.hostname.endsWith('bseindia.com')) {
      headers.Referer = 'https://www.bseindia.com/';
    } else if (safeUrl.hostname.endsWith('nseindia.com') || safeUrl.hostname.endsWith('nseindia.in')) {
      headers.Referer = 'https://www.nseindia.com/';
    } else if (safeUrl.hostname.endsWith('screener.in')) {
      headers.Referer = 'https://www.screener.in/';
    }

    let res: Response | null = null;
    let lastFetchErr = '';
    const MAX_ATTEMPTS = 3;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const leftMs = deadlineTs - Date.now();
      if (leftMs <= 800) break;
      const controller = new AbortController();
      const timeoutMs = Math.min(FETCH_TIMEOUT_MS, Math.max(1500, leftMs));
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(safeUrl.toString(), {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: controller.signal,
        });
        // Retry transient upstream 429 / 5xx errors
        if ([429, 502, 503, 504].includes(resp.status) && attempt < MAX_ATTEMPTS) {
          lastFetchErr = `HTTP ${resp.status}`;
          try { await resp.body?.cancel(); } catch {}
          await new Promise(r => setTimeout(r, 350 * attempt));
          continue;
        }
        res = resp;
        break;
      } catch (e: any) {
        lastFetchErr = String(e?.cause?.code || e?.message || e);
        if (attempt < MAX_ATTEMPTS && deadlineTs - Date.now() > 2_000) {
          await new Promise(r => setTimeout(r, 350 * attempt));
          continue;
        }
      } finally {
        clearTimeout(timer);
      }
    }

    if (!res) {
      const bseDirect = !triedBseDirect ? resolveBseDirectFallbackUrl(safeUrl.toString()) : null;
      if (bseDirect && deadlineTs - Date.now() > 2_000) {
        triedBseDirect = true;
        console.info(`[Concall PDF] Retrying BSE AnnPdfOpen via direct AttachHis URL: ${bseDirect.slice(0, 100)}`);
        currentUrl = bseDirect;
        continue;
      }
      console.info(`[Concall PDF] Download failed after retries: ${safeUrl.toString().slice(0, 100)} (${lastFetchErr})`);
      return null;
    }

    try {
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

      if (!res.ok) {
        console.info(`[Concall PDF] Non-OK status ${res.status}: ${safeUrl.toString().slice(0, 100)}`);
        try { await res.body?.cancel(); } catch {}
        return null;
      }

      const contentLen = Number(res.headers.get('content-length') || '0');
      if (Number.isFinite(contentLen) && contentLen > MAX_PDF_BYTES) {
        console.info(`[Concall PDF] Exceeds size cap (${contentLen}B): ${safeUrl.toString().slice(0, 100)}`);
        try { await res.body?.cancel(); } catch {}
        return null;
      }

      const contentType = String(res.headers.get('content-type') || '').toLowerCase();
      if (contentType && (contentType.includes('text/html') || contentType.includes('audio/') || contentType.includes('video/'))) {
        try { await res.body?.cancel(); } catch {}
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
    } catch (e: any) {
      console.info(`[Concall PDF] Stream read failed: ${safeUrl.toString().slice(0, 100)} (${e?.message || e})`);
      return null;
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

async function parsePdfPages(
  url: string,
  deadlineTs: number,
  opts?: { maxPages?: number }
): Promise<CachedParsedPdf | null> {
  const maxPages = opts?.maxPages ?? 60;
  const wantFull = !maxPages || maxPages <= 0;
  const cached = parsedPdfCache.get(url);
  if (cached && Date.now() - cached.ts < PDF_CACHE_TTL_MS && (!wantFull || cached.isFullRead)) {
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

    const parseOptions: Record<string, any> = {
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
    };
    if (!wantFull) {
      parseOptions.max = maxPages;
    }

    const data: any = await withTimeout(
      pdfParse(downloaded.buffer, parseOptions),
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

    const pageCount = Number(data?.numpages || pages.length) || pages.length;
    const entry: CachedParsedPdf = {
      ts: Date.now(),
      pageCount,
      pages,
      isFullRead: wantFull || pageCount <= maxPages,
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

function normalizeFiscalQuarter(raw?: string | null): string | null {
  const s = String(raw || '').toUpperCase().replace(/\s+/g, ' ').trim();
  const m = s.match(/\b(Q[1-4])\s*FY\s*(\d{2,4})\b/);
  if (!m) return null;
  const yr = m[2].length === 4 ? m[2].slice(2) : m[2];
  return `${m[1]} FY${yr}`;
}

function parseCandidateDateMs(cand: { dateIso?: string; quarter?: string; label?: string }): number | null {
  if (cand.dateIso) {
    const ms = Date.parse(cand.dateIso);
    if (Number.isFinite(ms)) return ms;
  }
  const combined = `${cand.label || ''} ${cand.quarter || ''}`;
  const fullM = combined.match(/\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4})\b/i);
  if (fullM) {
    const ms = Date.parse(fullM[1]);
    if (Number.isFinite(ms)) return ms;
  }
  const myM = combined.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b/i);
  if (myM) {
    const ms = Date.parse(`15 ${myM[1]} ${myM[2]}`);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function inferQuarterFromPdfText(pages: PdfPageEntry[]): string | null {
  const head = pages.slice(0, 3).map(p => p.text).join('\n');
  const m = head.match(/\b(Q[1-4])\s*FY\s*['’]?\s*(\d{2,4})\b/i);
  if (!m) return null;
  const yr = m[2].length === 4 ? m[2].slice(2) : m[2];
  return `${m[1].toUpperCase()} FY${yr}`;
}

function inferQuarterFromPdfDate(pages: PdfPageEntry[]): string | null {
  const head = pages.slice(0, 2).map(p => p.text).join('\n');
  const m = head.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},?\s+(20\d{2})\b/i);
  if (!m) return null;
  const mo = m[1].slice(0, 3).toLowerCase();
  const yr = Number(m[2]);
  if (!Number.isFinite(yr)) return null;
  if (['oct', 'nov', 'dec'].includes(mo)) return `Q2 FY${String((yr + 1) % 100).padStart(2, '0')}`;
  if (['jan', 'feb', 'mar'].includes(mo)) return `Q3 FY${String(yr % 100).padStart(2, '0')}`;
  if (['apr', 'may', 'jun'].includes(mo)) return `Q4 FY${String(yr % 100).padStart(2, '0')}`;
  return `Q1 FY${String((yr + 1) % 100).padStart(2, '0')}`;
}

const MONTH_SHORT_MAP: Record<string, string> = {
  jan: 'Jan', feb: 'Feb', mar: 'Mar', apr: 'Apr', may: 'May', jun: 'Jun',
  jul: 'Jul', aug: 'Aug', sep: 'Sep', oct: 'Oct', nov: 'Nov', dec: 'Dec',
};

function formatHumanDate(day: number, monRaw: string, year: number): string | null {
  const mon = MONTH_SHORT_MAP[monRaw.slice(0, 3).toLowerCase()];
  if (!mon || day < 1 || day > 31 || year < 2015 || year > 2035) return null;
  return `${String(day).padStart(2, '0')} ${mon} ${year}`;
}

function inferCallDateFromPdfText(pages: PdfPageEntry[]): string | null {
  const head = pages.slice(0, 2).map(p => p.text).join('\n');
  // Pattern 1: "November 12, 2026" or "Nov 12 2026"
  const m1 = head.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i);
  if (m1) {
    const out = formatHumanDate(Number(m1[2]), m1[1], Number(m1[3]));
    if (out) return out;
  }
  // Pattern 2: "12th November 2026" or "12 Nov 2026" or "12 November, 2026"
  const m2 = head.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+(20\d{2})\b/i);
  if (m2) {
    const out = formatHumanDate(Number(m2[1]), m2[2], Number(m2[3]));
    if (out) return out;
  }
  // Pattern 3: "12/11/2026" or "12-11-2026" (Indian DD/MM/YYYY)
  const m3 = head.match(/\b(0?[1-9]|[12]\d|3[01])[\/\-](0?[1-9]|1[0-2])[\/\-](20\d{2})\b/);
  if (m3) {
    const monNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mIdx = Number(m3[2]) - 1;
    if (mIdx >= 0 && mIdx < 12) return formatHumanDate(Number(m3[1]), monNames[mIdx], Number(m3[3]));
  }
  return null;
}

function formatShortDisplayType(quarter: string | null | undefined, slot: ConcallAuditSlotKind): string {
  const norm = normalizeFiscalQuarter(quarter);
  if (slot === 'q0_ppt') return norm ? `${norm} Presentation` : 'Latest Presentation';
  if (slot === 'q1_transcript') return norm ? `${norm} Transcript` : 'Prior Transcript';
  return norm ? `${norm} Transcript` : 'Latest Transcript';
}

function formatFullPagesText(pages: PdfPageEntry[]): string {
  return pages.map(p => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
}

function isSubstantiveTranscript(pages: PdfPageEntry[]): boolean {
  if (!pages.length) return false;
  const totalChars = pages.reduce((sum, p) => sum + p.text.length, 0);
  // Reject 1-3 page BSE cover letters / audio-link intimations
  return pages.length >= MIN_TRANSCRIPT_PAGES || totalChars >= MIN_TRANSCRIPT_CHARS;
}

function isPriorQuarterCandidate(
  q0Quarter: string | null,
  q0DateMs: number | null,
  candQuarter: string | null,
  candDateMs: number | null,
  candTextQuarter?: string | null,
): boolean {
  const n0 = normalizeFiscalQuarter(q0Quarter);
  const n1 = normalizeFiscalQuarter(candQuarter) || normalizeFiscalQuarter(candTextQuarter);
  if (n0 && n1) {
    if (n0 === n1) return false;
    // Ensure n1 is strictly older than n0 when both match Q# FY##
    const toRank = (q: string) => {
      const m = q.match(/^Q([1-4])\s+FY(\d{2})$/);
      return m ? Number(m[2]) * 4 + Number(m[1]) : null;
    };
    const r0 = toRank(n0);
    const r1 = toRank(n1);
    if (r0 !== null && r1 !== null) return r1 < r0;
    return true;
  }
  if (q0DateMs !== null && candDateMs !== null) {
    const gapDays = (q0DateMs - candDateMs) / 86_400_000;
    return gapDays >= MIN_PRIOR_TRANSCRIPT_GAP_DAYS;
  }
  return false;
}

function isValidCandidateUrl(rawUrl: string): boolean {
  const u = String(rawUrl || '').trim();
  if (!u || !/^https?:\/\//i.test(u)) return false;
  if (/youtube\.com|youtu\.be|vimeo\.com|\.mp3($|\?)|\.mp4($|\?)|audio/i.test(u)) return false;
  return true;
}

/**
 * Fetches 3 explicit full-PDF document slots for the refactored single-context Concall Audit:
 *   1. q0_transcript: latest earnings-call transcript (100% pages, >=4 pages or >=4000 chars)
 *   2. q1_transcript: prior-quarter earnings-call transcript (100% pages, distinct quarter or >=45d earlier)
 *   3. q0_ppt:        latest investor presentation (100% pages, no high-signal truncation)
 */
export async function fetchConcallAuditDocuments(inputs: {
  transcriptCandidates: ConcallPdfCandidate[];
  pptCandidates: ConcallPdfCandidate[];
  overallDeadlineMs?: number;
}): Promise<ConcallAuditDocumentsResult> {
  const deadlineTs = Date.now() + Math.max(15_000, inputs.overallDeadlineMs ?? 55_000);

  const dedupe = (arr: ConcallPdfCandidate[]) => {
    const seen = new Set<string>();
    return arr.filter(c => {
      const u = String(c?.url || '').trim();
      if (!isValidCandidateUrl(u) || seen.has(u)) return false;
      seen.add(u);
      return true;
    });
  };

  const transcripts = dedupe(inputs.transcriptCandidates).slice(0, 10);
  const ppts = dedupe(inputs.pptCandidates).slice(0, 8);
  const usedUrls = new Set<string>();

  const quarterRank = (q: string | null | undefined): number | null => {
    const norm = normalizeFiscalQuarter(q);
    if (!norm) return null;
    const m = norm.match(/^Q([1-4])\s+FY(\d{2})$/);
    return m ? Number(m[2]) * 4 + Number(m[1]) : null;
  };

  // Detect newest presentation quarter/date so a stale old transcript (e.g. Aug 2024 Q1 FY25)
  // is NEVER mistakenly paired with a fresh latest presentation (e.g. Nov 2026 Q2 FY27).
  const newestPptCand = ppts[0] || null;
  const newestPptQuarter = newestPptCand ? normalizeFiscalQuarter(newestPptCand.quarter) : null;
  const newestPptRank = quarterRank(newestPptQuarter);
  const newestPptDateMs = newestPptCand ? parseCandidateDateMs(newestPptCand) : null;

  const isTranscriptStaleVsLatestPpt = (txQuarter: string | null, txDateMs: number | null): boolean => {
    if (!newestPptCand) return false;
    const txRank = quarterRank(txQuarter);
    if (txRank !== null && newestPptRank !== null && txRank < newestPptRank) return true;
    if (txDateMs !== null && newestPptDateMs !== null && (newestPptDateMs - txDateMs) / 86_400_000 >= MIN_PRIOR_TRANSCRIPT_GAP_DAYS) {
      return true;
    }
    return false;
  };

  let q0Transcript: ConcallAuditSlotDoc | null = null;
  let q0DateMs: number | null = null;
  let q0NormQuarter: string | null = null;

  // Slot 1: q0_transcript (skip 1-3 page BSE cover letters / audio-link intimations AND skip stale quarters behind latest PPT)
  for (const cand of transcripts) {
    if (Date.now() >= deadlineTs - 2_000) break;
    const preQ = normalizeFiscalQuarter(cand.quarter);
    const preDateMs = parseCandidateDateMs(cand);
    if (isTranscriptStaleVsLatestPpt(preQ, preDateMs)) {
      console.info(`[Concall PDF] Transcript "${cand.label}" (${preQ || preDateMs}) is older than latest PPT (${newestPptQuarter || newestPptDateMs}) — stopping transcript search so presentation-only mode runs accurately.`);
      break;
    }
    const parsed = await parsePdfPages(cand.url, deadlineTs, { maxPages: 0 });
    if (!parsed || !isSubstantiveTranscript(parsed.pages)) {
      if (parsed) {
        const chars = parsed.pages.reduce((s, p) => s + p.text.length, 0);
        console.info(`[Concall PDF] Skipping non-transcript/short PDF (${parsed.pages.length}p, ${chars} chars) for q0_transcript: ${cand.label}`);
      }
      continue;
    }
    const text = formatFullPagesText(parsed.pages);
    const inferredQ = preQ || inferQuarterFromPdfText(parsed.pages) || inferQuarterFromPdfDate(parsed.pages);
    const detectedCallDate = inferCallDateFromPdfText(parsed.pages) || undefined;
    if (isTranscriptStaleVsLatestPpt(inferredQ, preDateMs)) {
      console.info(`[Concall PDF] Parsed transcript "${cand.label}" (${inferredQ}) is older than latest PPT (${newestPptQuarter}) — switching to presentation-only mode.`);
      break;
    }
    q0NormQuarter = inferredQ;
    q0DateMs = preDateMs;
    usedUrls.add(cand.url);
    q0Transcript = {
      meta: {
        slot: 'q0_transcript',
        displayType: formatShortDisplayType(inferredQ || cand.quarter, 'q0_transcript'),
        label: cand.label || 'Concall Transcript',
        quarter: inferredQ || cand.quarter || 'Recent',
        url: cand.url,
        kind: 'transcript',
        pageCount: parsed.pageCount,
        pagesSelected: parsed.pages.length,
        charCount: text.length,
        fullTextRead: parsed.isFullRead && parsed.pages.length > 0,
        dateIso: cand.dateIso,
        detectedCallDate,
      },
      pages: parsed.pages,
      text,
    };
    break;
  }

  // Slot 2: q1_transcript (strictly prior quarter or >=45 days earlier than q0_transcript)
  let q1Transcript: ConcallAuditSlotDoc | null = null;
  if (q0Transcript) {
    for (const cand of transcripts) {
      if (usedUrls.has(cand.url)) continue;
      if (Date.now() >= deadlineTs - 2_000) break;

      const candDateMs = parseCandidateDateMs(cand);
      const candQNorm = normalizeFiscalQuarter(cand.quarter);
      // Fast pre-skip when metadata already proves same quarter or too close in date
      if (q0NormQuarter && candQNorm && q0NormQuarter === candQNorm) continue;
      if (!q0NormQuarter && !candQNorm && q0DateMs !== null && candDateMs !== null) {
        if ((q0DateMs - candDateMs) / 86_400_000 < MIN_PRIOR_TRANSCRIPT_GAP_DAYS) continue;
      }

      const parsed = await parsePdfPages(cand.url, deadlineTs, { maxPages: 0 });
      if (!parsed || !isSubstantiveTranscript(parsed.pages)) continue;

      const textQ = inferQuarterFromPdfText(parsed.pages) || inferQuarterFromPdfDate(parsed.pages);
      if (!isPriorQuarterCandidate(q0NormQuarter, q0DateMs, cand.quarter || null, candDateMs, textQ)) {
        console.info(`[Concall PDF] Skipping same/unclear-quarter PDF for q1_transcript: ${cand.label} (q0=${q0NormQuarter || q0DateMs}, cand=${candQNorm || textQ || candDateMs})`);
        continue;
      }

      const finalQ = candQNorm || textQ || cand.quarter || 'Prior';
      const text = formatFullPagesText(parsed.pages);
      usedUrls.add(cand.url);
      q1Transcript = {
        meta: {
          slot: 'q1_transcript',
          displayType: formatShortDisplayType(finalQ, 'q1_transcript'),
          label: cand.label || 'Prior Quarter Transcript',
          quarter: finalQ,
          url: cand.url,
          kind: 'transcript',
          pageCount: parsed.pageCount,
          pagesSelected: parsed.pages.length,
          charCount: text.length,
          fullTextRead: parsed.isFullRead && parsed.pages.length > 0,
          dateIso: cand.dateIso,
        },
        pages: parsed.pages,
        text,
      };
      break;
    }
  }

  // Slot 3: q0_ppt (prefer matching q0 quarter, else latest presentation; read 100% of pages!)
  let q0Ppt: ConcallAuditSlotDoc | null = null;
  const pptOrdered = [...ppts].sort((a, b) => {
    const qa = normalizeFiscalQuarter(a.quarter);
    const qb = normalizeFiscalQuarter(b.quarter);
    const aMatch = q0NormQuarter && qa === q0NormQuarter ? 1 : 0;
    const bMatch = q0NormQuarter && qb === q0NormQuarter ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
    if (q0DateMs !== null) {
      const da = parseCandidateDateMs(a);
      const db = parseCandidateDateMs(b);
      const aClose = da !== null && Math.abs(da - q0DateMs) <= 25 * 86_400_000 ? 1 : 0;
      const bClose = db !== null && Math.abs(db - q0DateMs) <= 25 * 86_400_000 ? 1 : 0;
      if (aClose !== bClose) return bClose - aClose;
    }
    return 0;
  });

  for (const cand of pptOrdered) {
    if (usedUrls.has(cand.url)) continue;
    if (Date.now() >= deadlineTs - 1_500) break;
    const parsed = await parsePdfPages(cand.url, deadlineTs, { maxPages: 0 });
    if (!parsed || !parsed.pages.length) continue;

    const text = formatFullPagesText(parsed.pages);
    if (q0Transcript && parsed.pageCount === q0Transcript.meta.pageCount && text.length === q0Transcript.meta.charCount) {
      console.info(`[Concall PDF] Skipping duplicate PDF matching q0_transcript for q0_ppt: ${cand.label}`);
      continue;
    }
    const inferredQ = normalizeFiscalQuarter(cand.quarter) || inferQuarterFromPdfText(parsed.pages) || inferQuarterFromPdfDate(parsed.pages) || q0NormQuarter;
    const detectedCallDate = inferCallDateFromPdfText(parsed.pages) || undefined;
    usedUrls.add(cand.url);
    q0Ppt = {
      meta: {
        slot: 'q0_ppt',
        displayType: formatShortDisplayType(inferredQ || cand.quarter, 'q0_ppt'),
        label: cand.label || 'Investor Presentation',
        quarter: inferredQ || cand.quarter || 'Recent',
        url: cand.url,
        kind: 'presentation',
        pageCount: parsed.pageCount,
        pagesSelected: parsed.pages.length,
        charCount: text.length,
        fullTextRead: parsed.isFullRead && parsed.pages.length > 0,
        dateIso: cand.dateIso,
        detectedCallDate,
      },
      pages: parsed.pages,
      text,
    };
    break;
  }

  const sources: ConcallAuditSlotSourceMeta[] = [
    ...(q0Transcript ? [q0Transcript.meta] : []),
    ...(q1Transcript ? [q1Transcript.meta] : []),
    ...(q0Ppt ? [q0Ppt.meta] : []),
  ];
  const totalPagesRead = sources.reduce((sum, s) => sum + s.pagesSelected, 0);
  const totalPagesAvailable = sources.reduce((sum, s) => sum + s.pageCount, 0);

  let auditMode: ConcallAuditMode;
  let auditBadge: string;
  if (q0Transcript && q1Transcript) {
    auditMode = '2-quarter-transcript';
    auditBadge = '2-QUARTER CONCALL AUDIT';
  } else if (q0Transcript) {
    auditMode = 'single-quarter-transcript';
    auditBadge = 'SINGLE-QUARTER CONCALL AUDIT';
  } else if (q0Ppt) {
    auditMode = 'presentation-only';
    auditBadge = 'PRESENTATION AUDIT (NO TRANSCRIPT FILED)';
  } else {
    auditMode = 'financials-only';
    auditBadge = 'FINANCIALS & FILINGS ONLY';
  }

  return {
    q0Transcript,
    q1Transcript,
    q0Ppt,
    sources,
    totalPagesRead,
    totalPagesAvailable,
    auditMode,
    auditBadge,
  };
}

export interface MultiQuarterResearchDoc {
  slot: 'q0_transcript' | 'q1_transcript' | 'q2_transcript' | 'q3_transcript' | 'q0_ppt' | 'filing';
  displayType: string;
  label: string;
  quarter: string;
  date: string;
  detectedCallDate?: string;
  url: string;
  kind: 'transcript' | 'presentation' | 'filing';
  category: string;
  pageCount: number;
  pagesRead: number;
  fullTextRead: boolean;
  textStatus: 'extracted' | 'scanned-or-empty' | 'skipped';
  text: string;
}

export interface MultiQuarterResearchDocsResult {
  transcripts: MultiQuarterResearchDoc[];
  ppt: MultiQuarterResearchDoc | null;
  filings: MultiQuarterResearchDoc[];
  allSources: MultiQuarterResearchDoc[];
  totalPagesRead: number;
  totalPagesAvailable: number;
}

/**
 * Shared full-page multi-quarter loader for Growth Catalysts (`CTLS`) and Guidance Tracker (`GUID`).
 * Reuses `parsePdfPages` (100% pages, BSE retry + AttachHis fallback, nseindia.in allowlist),
 * transcript hygiene (>=4p or >=4000c, distinct quarters >=45d apart), stale-transcript vs PPT guard,
 * and honest `scanned-or-empty` status for 0-text image PDFs.
 */
export async function fetchMultiQuarterResearchDocuments(inputs: {
  transcriptCandidates: ConcallPdfCandidate[];
  pptCandidates: ConcallPdfCandidate[];
  filingCandidates: Array<ConcallPdfCandidate & { category?: string }>;
  maxTranscripts?: number;
  maxFilings?: number;
  overallDeadlineMs?: number;
}): Promise<MultiQuarterResearchDocsResult> {
  const maxTranscripts = Math.max(1, Math.min(4, inputs.maxTranscripts ?? 4));
  const maxFilings = Math.max(0, Math.min(4, inputs.maxFilings ?? 3));
  const deadlineTs = Date.now() + Math.max(20_000, inputs.overallDeadlineMs ?? 75_000);

  const dedupe = <T extends ConcallPdfCandidate>(arr: T[]): T[] => {
    const seen = new Set<string>();
    return arr.filter(c => {
      const u = String(c?.url || '').trim();
      if (!isValidCandidateUrl(u) || seen.has(u)) return false;
      seen.add(u);
      return true;
    });
  };

  const txCands = dedupe(inputs.transcriptCandidates).slice(0, 14);
  const pptCands = dedupe(inputs.pptCandidates).slice(0, 8);
  const filingCands = dedupe(inputs.filingCandidates).slice(0, maxFilings + 3);
  const usedUrls = new Set<string>();

  const quarterRank = (q: string | null | undefined): number | null => {
    const norm = normalizeFiscalQuarter(q);
    if (!norm) return null;
    const m = norm.match(/^Q([1-4])\s+FY(\d{2})$/);
    return m ? Number(m[2]) * 4 + Number(m[1]) : null;
  };

  const newestPptCand = pptCands[0] || null;
  const newestPptQuarter = newestPptCand ? normalizeFiscalQuarter(newestPptCand.quarter) : null;
  const newestPptRank = quarterRank(newestPptQuarter);
  const newestPptDateMs = newestPptCand ? parseCandidateDateMs(newestPptCand) : null;

  const isStaleVsNewestPpt = (txQuarter: string | null, txDateMs: number | null): boolean => {
    if (!newestPptCand) return false;
    const txRank = quarterRank(txQuarter);
    if (txRank !== null && newestPptRank !== null && txRank < newestPptRank) return true;
    if (txDateMs !== null && newestPptDateMs !== null && (newestPptDateMs - txDateMs) / 86_400_000 >= MIN_PRIOR_TRANSCRIPT_GAP_DAYS) {
      return true;
    }
    return false;
  };

  // 1. Fetch up to maxTranscripts distinct full transcripts (Q0, Q-1, Q-2, Q-3)
  const transcripts: MultiQuarterResearchDoc[] = [];
  let prevQuarterNorm: string | null = null;
  let prevDateMs: number | null = null;

  for (const cand of txCands) {
    if (transcripts.length >= maxTranscripts || Date.now() >= deadlineTs - 2_000) break;
    if (usedUrls.has(cand.url)) continue;

    const preQ = normalizeFiscalQuarter(cand.quarter);
    const preDateMs = parseCandidateDateMs(cand);

    // If we haven't found q0 yet, make sure we don't accept an outdated transcript behind a fresh PPT
    if (transcripts.length === 0 && isStaleVsNewestPpt(preQ, preDateMs)) {
      console.info(`[Research PDF] Latest transcript "${cand.label}" (${preQ || preDateMs}) is older than latest PPT (${newestPptQuarter || newestPptDateMs}) — stopping transcript scan.`);
      break;
    }

    // For prior slots (Q-1, Q-2, Q-3), pre-skip obvious same-quarter duplicates before downloading
    if (transcripts.length > 0) {
      if (prevQuarterNorm && preQ && preQ === prevQuarterNorm) continue;
      const rPrev = quarterRank(prevQuarterNorm);
      const rCand = quarterRank(preQ);
      if (rPrev !== null && rCand !== null && rCand >= rPrev) continue;
      if (!prevQuarterNorm && !preQ && prevDateMs !== null && preDateMs !== null) {
        if ((prevDateMs - preDateMs) / 86_400_000 < MIN_PRIOR_TRANSCRIPT_GAP_DAYS) continue;
      }
    }

    const parsed = await parsePdfPages(cand.url, deadlineTs, { maxPages: 0 });
    if (!parsed || !isSubstantiveTranscript(parsed.pages)) {
      if (parsed) {
        const chars = parsed.pages.reduce((s, p) => s + p.text.length, 0);
        console.info(`[Research PDF] Skipping short/cover-letter PDF (${parsed.pages.length}p, ${chars}c) for transcript slot: ${cand.label}`);
      }
      continue;
    }

    const textQ = inferQuarterFromPdfText(parsed.pages) || inferQuarterFromPdfDate(parsed.pages);
    const finalQ = preQ || textQ || cand.quarter || 'Recent';

    if (transcripts.length === 0 && isStaleVsNewestPpt(finalQ, preDateMs)) {
      console.info(`[Research PDF] Parsed transcript "${cand.label}" (${finalQ}) is older than latest PPT (${newestPptQuarter}) — skipping stale transcript.`);
      break;
    }

    if (transcripts.length > 0 && !isPriorQuarterCandidate(prevQuarterNorm, prevDateMs, preQ, preDateMs, textQ)) {
      continue;
    }

    const text = formatFullPagesText(parsed.pages);
    const slotNames = ['q0_transcript', 'q1_transcript', 'q2_transcript', 'q3_transcript'] as const;
    const slot = slotNames[transcripts.length] || 'q3_transcript';
    const normFinalQ = normalizeFiscalQuarter(finalQ);
    const detectedCallDate = inferCallDateFromPdfText(parsed.pages) || undefined;

    usedUrls.add(cand.url);
    transcripts.push({
      slot,
      displayType: normFinalQ ? `${normFinalQ} Transcript` : `${slot.toUpperCase()} Transcript`,
      label: cand.label || `${finalQ} Transcript`,
      quarter: normFinalQ || finalQ,
      date: detectedCallDate || cand.dateIso || cand.quarter || '',
      detectedCallDate,
      url: cand.url,
      kind: 'transcript',
      category: 'Concall Transcript',
      pageCount: parsed.pageCount,
      pagesRead: parsed.pages.length,
      fullTextRead: parsed.isFullRead && parsed.pages.length > 0,
      textStatus: 'extracted',
      text,
    });
    prevQuarterNorm = normFinalQ || finalQ;
    prevDateMs = preDateMs;
  }

  // 2. Fetch full q0_ppt (prefer matching q0 quarter if transcripts exist, else newest PPT)
  let ppt: MultiQuarterResearchDoc | null = null;
  const q0Norm = transcripts[0] ? normalizeFiscalQuarter(transcripts[0].quarter) : null;
  const q0DateMs = transcripts[0] ? parseCandidateDateMs({ dateIso: transcripts[0].date, quarter: transcripts[0].quarter, label: transcripts[0].label }) : null;
  const pptOrdered = [...pptCands].sort((a, b) => {
    const aMatch = q0Norm && normalizeFiscalQuarter(a.quarter) === q0Norm ? 1 : 0;
    const bMatch = q0Norm && normalizeFiscalQuarter(b.quarter) === q0Norm ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
    if (q0DateMs !== null) {
      const da = parseCandidateDateMs(a);
      const db = parseCandidateDateMs(b);
      const aClose = da !== null && Math.abs(da - q0DateMs) <= 25 * 86_400_000 ? 1 : 0;
      const bClose = db !== null && Math.abs(db - q0DateMs) <= 25 * 86_400_000 ? 1 : 0;
      if (aClose !== bClose) return bClose - aClose;
    }
    return 0;
  });

  for (const cand of pptOrdered) {
    if (usedUrls.has(cand.url) || Date.now() >= deadlineTs - 1_500) continue;
    const parsed = await parsePdfPages(cand.url, deadlineTs, { maxPages: 0 });
    if (!parsed || !parsed.pages.length) continue;

    const text = formatFullPagesText(parsed.pages);
    if (transcripts[0] && parsed.pageCount === transcripts[0].pageCount && text.length === transcripts[0].text.length) {
      console.info(`[Research PDF] Skipping duplicate PDF matching q0_transcript for q0_ppt: ${cand.label}`);
      continue;
    }
    const inferredQ = normalizeFiscalQuarter(cand.quarter) || inferQuarterFromPdfText(parsed.pages) || inferQuarterFromPdfDate(parsed.pages) || q0Norm;
    const detectedCallDate = inferCallDateFromPdfText(parsed.pages) || undefined;
    usedUrls.add(cand.url);
    ppt = {
      slot: 'q0_ppt',
      displayType: inferredQ ? `${inferredQ} Presentation` : 'Latest Presentation',
      label: cand.label || 'Investor Presentation',
      quarter: inferredQ || cand.quarter || 'Recent',
      date: detectedCallDate || cand.dateIso || cand.quarter || '',
      detectedCallDate,
      url: cand.url,
      kind: 'presentation',
      category: 'Investor Presentation',
      pageCount: parsed.pageCount,
      pagesRead: parsed.pages.length,
      fullTextRead: parsed.isFullRead && parsed.pages.length > 0,
      textStatus: 'extracted',
      text,
    };
    break;
  }

  // 3. Fetch up to maxFilings material non-scanned filing PDFs; record scanned/0-text honestly
  const filings: MultiQuarterResearchDoc[] = [];
  let extractedFilingsCount = 0;
  for (const cand of filingCands) {
    if (extractedFilingsCount >= maxFilings || Date.now() >= deadlineTs - 1_500) break;
    if (usedUrls.has(cand.url)) continue;
    // Skip duplicate identical filing titles matching q0_ppt
    if (ppt && cand.label.toLowerCase().includes('presentation') && cand.dateIso && ppt.date && cand.dateIso.slice(0, 7) === ppt.date.slice(0, 7)) {
      continue;
    }
    usedUrls.add(cand.url);
    const parsed = await parsePdfPages(cand.url, deadlineTs, { maxPages: 0 });
    const filingDate = cand.dateIso || cand.quarter || '';
    const cat = cand.category || 'Exchange Filing';
    if (!parsed || !parsed.pages.length) {
      filings.push({
        slot: 'filing',
        displayType: cat,
        label: cand.label || cat,
        quarter: filingDate.slice(0, 7) || '',
        date: filingDate,
        url: cand.url,
        kind: 'filing',
        category: cat,
        pageCount: 0,
        pagesRead: 0,
        fullTextRead: false,
        textStatus: 'scanned-or-empty',
        text: '',
      });
      continue;
    }
    const text = formatFullPagesText(parsed.pages);
    if (transcripts.some(t => t.pageCount === parsed.pageCount && t.text.length === text.length)) continue;
    if (ppt && ppt.pageCount === parsed.pageCount && ppt.text.length === text.length) continue;

    extractedFilingsCount++;
    const humanFilingDate = /^\d{4}-\d{2}-\d{2}$/.test(filingDate)
      ? (() => {
          const [yy, mm, dd] = filingDate.split('-');
          const mos = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          return `${dd} ${mos[Number(mm) - 1] || mm} ${yy}`;
        })()
      : filingDate;
    filings.push({
      slot: 'filing',
      displayType: cat,
      label: cand.label || cat,
      quarter: filingDate.slice(0, 7) || '',
      // Prefer real exchange filing announcement date over earlier reference dates inside the PDF body
      date: humanFilingDate || inferCallDateFromPdfText(parsed.pages) || filingDate,
      url: cand.url,
      kind: 'filing',
      category: cat,
      pageCount: parsed.pageCount,
      pagesRead: parsed.pages.length,
      fullTextRead: parsed.isFullRead && parsed.pages.length > 0,
      textStatus: 'extracted',
      text,
    });
  }

  const allSources = [...transcripts, ...(ppt ? [ppt] : []), ...filings];
  const totalPagesRead = allSources.reduce((s, d) => s + (d.textStatus === 'extracted' ? d.pagesRead : 0), 0);
  const totalPagesAvailable = allSources.reduce((s, d) => s + (d.textStatus === 'extracted' ? d.pageCount : 0), 0);

  return {
    transcripts,
    ppt,
    filings,
    allSources,
    totalPagesRead,
    totalPagesAvailable,
  };
}

