import zlib from 'zlib';
import type { Request, Response, NextFunction } from 'express';

export interface SwrOptions {
  /** Window (ms) where cached data is returned immediately with zero background work. */
  freshMs: number;
  /** Extended window (ms) where stale data is returned immediately while refreshing in background. */
  staleMs?: number;
  /** Bypass cache and wait for a fresh result (coalesced if already in-flight). */
  force?: boolean;
  /** Optional predicate to avoid caching error/empty payloads. */
  shouldCache?: (value: any) => boolean;
}

interface CacheEntry<T = any> {
  value: T;
  updatedAt: number;
}

export class ServerSwrCache {
  private store = new Map<string, CacheEntry>();
  private inFlight = new Map<string, Promise<any>>();
  private maxEntries: number;

  constructor(maxEntries = 400) {
    this.maxEntries = maxEntries;
  }

  private evictIfNeeded(): void {
    if (this.store.size <= this.maxEntries) return;
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [k, v] of this.store.entries()) {
      if (v.updatedAt < oldestTs) {
        oldestTs = v.updatedAt;
        oldestKey = k;
      }
    }
    if (oldestKey) this.store.delete(oldestKey);
  }

  peek<T = any>(key: string): { value: T; ageMs: number } | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    return { value: entry.value as T, ageMs: Date.now() - entry.updatedAt };
  }

  set<T = any>(key: string, value: T): void {
    this.store.set(key, { value, updatedAt: Date.now() });
    this.evictIfNeeded();
  }

  invalidate(keyOrPrefix: string): void {
    if (this.store.has(keyOrPrefix)) {
      this.store.delete(keyOrPrefix);
    }
    if (keyOrPrefix.endsWith('*')) {
      const prefix = keyOrPrefix.slice(0, -1);
      for (const k of this.store.keys()) {
        if (k.startsWith(prefix)) this.store.delete(k);
      }
    }
  }

  async getOrCompute<T>(
    key: string,
    fetcher: () => Promise<T>,
    opts: SwrOptions
  ): Promise<{ data: T; status: 'hit' | 'stale' | 'miss'; ageMs: number }> {
    const now = Date.now();
    const freshMs = Math.max(0, opts.freshMs);
    const staleMs = Math.max(freshMs, opts.staleMs ?? freshMs * 6);
    const entry = this.store.get(key);

    if (!opts.force && entry) {
      const ageMs = now - entry.updatedAt;
      if (ageMs <= freshMs) {
        return { data: entry.value as T, status: 'hit', ageMs };
      }
      if (ageMs <= staleMs) {
        // Stale-While-Revalidate: return cached value immediately, refresh once in background
        if (!this.inFlight.has(key)) {
          const bgPromise = Promise.resolve()
            .then(() => fetcher())
            .then((fresh) => {
              if (!opts.shouldCache || opts.shouldCache(fresh)) {
                this.set(key, fresh);
              }
              return fresh;
            })
            .catch((err) => {
              console.warn(`[SWR BG Refresh] ${key} notice:`, err?.message || err);
              return entry.value;
            })
            .finally(() => {
              this.inFlight.delete(key);
            });
          this.inFlight.set(key, bgPromise);
        }
        return { data: entry.value as T, status: 'stale', ageMs };
      }
    }

    // Cache miss or forced refresh — single-flight coalesce concurrent callers
    const existingFlight = this.inFlight.get(key);
    if (existingFlight) {
      try {
        const data = await existingFlight;
        return { data: data as T, status: 'miss', ageMs: 0 };
      } catch (err) {
        if (entry) {
          return { data: entry.value as T, status: 'stale', ageMs: Date.now() - entry.updatedAt };
        }
        throw err;
      }
    }

    const flight = Promise.resolve()
      .then(() => fetcher())
      .then((fresh) => {
        if (!opts.shouldCache || opts.shouldCache(fresh)) {
          this.set(key, fresh);
        }
        return fresh;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, flight);

    try {
      const data = await flight;
      return { data: data as T, status: 'miss', ageMs: 0 };
    } catch (err) {
      if (entry) {
        console.warn(`[SWR Fallback] Serving last known good for ${key}:`, (err as any)?.message || err);
        return { data: entry.value as T, status: 'stale', ageMs: Date.now() - entry.updatedAt };
      }
      throw err;
    }
  }
}

export const apiSwrCache = new ServerSwrCache(500);

/**
 * Helper to return Indian Market Hours-aware fresh/stale TTLs.
 * During NSE hours (Mon-Fri 09:00-15:45 IST), refresh faster; off-hours cache longer.
 */
export function isNseActiveWindow(): boolean {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 3600 * 1000;
  const ist = new Date(istMs);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 9 * 60 && mins <= 15 * 60 + 45;
}

/**
 * Zero-dependency async Gzip compression middleware for Express JSON/HTML/JS/CSS responses.
 * Safely skips already-compressed responses, small payloads (< 1 KB), and binary content.
 */
export function createGzipMiddleware(minBytes = 1024) {
  const COMPRESSIBLE_RE = /json|text|javascript|xml|svg|x-www-form-urlencoded/i;

  return function gzipMiddleware(req: Request, res: Response, next: NextFunction) {
    const accept = String(req.headers['accept-encoding'] || '');
    if (!accept.includes('gzip') || req.method === 'HEAD') {
      return next();
    }

    const origJson = res.json.bind(res);
    const origSend = res.send.bind(res);

    res.json = function compressedJson(body: any) {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origJson(body);
      }
      try {
        const jsonStr = JSON.stringify(body);
        const buf = Buffer.from(jsonStr, 'utf8');
        if (buf.length < minBytes) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          return origSend(buf);
        }
        zlib.gzip(buf, { level: 6 }, (err, gz) => {
          if (res.headersSent) return;
          if (err || !gz || gz.length >= buf.length) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            origSend(buf);
            return;
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Length', String(gz.length));
          res.end(gz);
        });
        return res;
      } catch {
        return origJson(body);
      }
    };

    res.send = function compressedSend(body?: any) {
      if (res.headersSent || res.getHeader('Content-Encoding') || body == null) {
        return origSend(body);
      }
      if (typeof body !== 'string' && !Buffer.isBuffer(body)) {
        return origSend(body);
      }
      const ct = String(res.getHeader('Content-Type') || '');
      // When Content-Type is not yet set, strings default to text/html in Express
      const isText = ct ? COMPRESSIBLE_RE.test(ct) : typeof body === 'string';
      if (!isText) {
        return origSend(body);
      }
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
      if (buf.length < minBytes) {
        return origSend(body);
      }
      zlib.gzip(buf, { level: 6 }, (err, gz) => {
        if (res.headersSent) return;
        if (err || !gz || gz.length >= buf.length) {
          origSend(body);
          return;
        }
        if (!res.getHeader('Content-Type') && typeof body === 'string') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        res.end(gz);
      });
      return res;
    };

    next();
  };
}

interface RouteSwrRule {
  pattern: RegExp;
  domain: string;
  freshMarketMs: number;
  freshOffMs: number;
  staleMs: number;
  userScoped?: boolean;
}

const ROUTE_SWR_RULES: RouteSwrRule[] = [
  { pattern: /^\/api(?:\/v1)?\/dashboard\/command-center$/i, domain: 'dashboard', freshMarketMs: 45_000, freshOffMs: 180_000, staleMs: 900_000 },
  { pattern: /^\/api(?:\/v1)?\/dashboard\/benchmarks-live$/i, domain: 'dashboard', freshMarketMs: 15_000, freshOffMs: 120_000, staleMs: 600_000 },
  { pattern: /^\/api(?:\/v1)?\/breadth-latest$/i, domain: 'breadth', freshMarketMs: 45_000, freshOffMs: 180_000, staleMs: 900_000 },
  { pattern: /^\/api(?:\/v1)?\/fear-greed-index$/i, domain: 'breadth', freshMarketMs: 60_000, freshOffMs: 300_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/rrg\/terminal$/i, domain: 'rrg', freshMarketMs: 120_000, freshOffMs: 600_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/rrg\/money-flow$/i, domain: 'rrg', freshMarketMs: 120_000, freshOffMs: 600_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/news\/terminal$/i, domain: 'news', freshMarketMs: 60_000, freshOffMs: 180_000, staleMs: 900_000 },
  { pattern: /^\/api(?:\/v1)?\/scores$/i, domain: 'mcs', freshMarketMs: 120_000, freshOffMs: 600_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/score\/sector_momentum$/i, domain: 'mcs', freshMarketMs: 120_000, freshOffMs: 600_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/myb\/screen$/i, domain: 'myb', freshMarketMs: 60_000, freshOffMs: 300_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/ep\/today$/i, domain: 'ep', freshMarketMs: 60_000, freshOffMs: 300_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/ep\/themes$/i, domain: 'ep', freshMarketMs: 60_000, freshOffMs: 300_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/ep\/sector-rotation$/i, domain: 'ep', freshMarketMs: 60_000, freshOffMs: 300_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/ipo$/i, domain: 'ipo', freshMarketMs: 60_000, freshOffMs: 300_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/chart\/intel\/[^/]+$/i, domain: 'charts', freshMarketMs: 60_000, freshOffMs: 300_000, staleMs: 1_800_000 },
  { pattern: /^\/api(?:\/v1)?\/watchlist(?:\/lists)?$/i, domain: 'watchlist', freshMarketMs: 30_000, freshOffMs: 60_000, staleMs: 180_000, userScoped: true },
  { pattern: /^\/api(?:\/v1)?\/journal(?:\/summary)?$/i, domain: 'journal', freshMarketMs: 30_000, freshOffMs: 60_000, staleMs: 180_000, userScoped: true },
  { pattern: /^\/api(?:\/v1)?\/alerts$/i, domain: 'alerts', freshMarketMs: 30_000, freshOffMs: 60_000, staleMs: 180_000, userScoped: true },
];

const MUTATION_INVALIDATION: Array<{ pattern: RegExp; domains: string[] }> = [
  { pattern: /^\/api(?:\/v1)?\/watchlist/i, domains: ['watchlist', 'dashboard'] },
  { pattern: /^\/api(?:\/v1)?\/journal/i, domains: ['journal'] },
  { pattern: /^\/api(?:\/v1)?\/alerts/i, domains: ['alerts'] },
  { pattern: /^\/api(?:\/v1)?\/ep\//i, domains: ['ep', 'dashboard'] },
  { pattern: /^\/api(?:\/v1)?\/myb\//i, domains: ['myb', 'dashboard'] },
  { pattern: /^\/api(?:\/v1)?\/ipo\//i, domains: ['ipo'] },
  { pattern: /^\/api(?:\/v1)?\/score/i, domains: ['mcs'] },
  { pattern: /^\/api(?:\/v1)?\/breadth/i, domains: ['breadth', 'dashboard'] },
  { pattern: /^\/api(?:\/v1)?\/rrg\//i, domains: ['rrg'] },
  { pattern: /^\/api(?:\/v1)?\/screener\/refresh/i, domains: ['dashboard', 'breadth'] },
];

function buildNormalizedQuery(req: Request): string {
  const keys = Object.keys(req.query || {})
    .filter((k) => k !== '_' && k !== 'force' && k !== 'refresh')
    .sort();
  if (keys.length === 0) return '';
  return keys.map((k) => `${k}=${String((req.query as any)[k])}`).join('&');
}

function buildScopeHash(req: Request): string {
  const auth = String(req.headers.authorization || '');
  const jScope = String(req.headers['x-journal-scope'] || '');
  const wlId = String(req.headers['x-active-watchlist-id'] || '');
  if (!auth && !jScope && !wlId) return 'anon';
  // Lightweight non-cryptographic fingerprint to partition user caches cleanly
  const raw = `${auth.slice(-24)}|${jScope}|${wlId}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Route-level Stale-While-Revalidate middleware for read-heavy GET API endpoints.
 * Automatically invalidates affected domain keys on POST/PUT/PATCH/DELETE mutations.
 */
export function createRouteSwrMiddleware(getPort: () => number) {
  const bgRevalidating = new Set<string>();

  return function routeSwrMiddleware(req: Request, res: Response, next: NextFunction) {
    // 1. Mutation auto-invalidation
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      for (const inv of MUTATION_INVALIDATION) {
        if (inv.pattern.test(req.path)) {
          res.on('finish', () => {
            if (res.statusCode >= 200 && res.statusCode < 400) {
              for (const d of inv.domains) {
                apiSwrCache.invalidate(`route:${d}:*`);
              }
            }
          });
          break;
        }
      }
      return next();
    }

    if (req.method !== 'GET') return next();

    const rule = ROUTE_SWR_RULES.find((r) => r.pattern.test(req.path));
    if (!rule) return next();

    const isForce =
      req.query.force === '1' ||
      req.query.force === 'true' ||
      req.query.refresh === '1' ||
      req.query.evaluate === '1' ||
      req.headers['x-swr-revalidate'] === '1';

    const normPath = req.path.replace(/^\/api\/v1\//i, '/api/').toLowerCase();
    const normQuery = buildNormalizedQuery(req);
    const scopePart = rule.userScoped ? `:${buildScopeHash(req)}` : '';
    const cacheKey = `route:${rule.domain}:${normPath}${scopePart}?${normQuery}`;
    const freshMs = isNseActiveWindow() ? rule.freshMarketMs : rule.freshOffMs;

    if (!isForce) {
      const hit = apiSwrCache.peek(cacheKey);
      if (hit) {
        if (hit.ageMs <= freshMs) {
          res.setHeader('X-Cache-Status', 'hit');
          return res.json(hit.value);
        }
        if (hit.ageMs <= rule.staleMs) {
          // Stale-While-Revalidate: serve cached JSON immediately & refresh once in background
          if (!bgRevalidating.has(cacheKey)) {
            bgRevalidating.add(cacheKey);
            const port = getPort();
            const headers: Record<string, string> = { 'x-swr-revalidate': '1' };
            if (req.headers.authorization) headers.authorization = String(req.headers.authorization);
            if (req.headers['x-journal-scope']) headers['x-journal-scope'] = String(req.headers['x-journal-scope']);
            if (req.headers['x-active-watchlist-id']) headers['x-active-watchlist-id'] = String(req.headers['x-active-watchlist-id']);
            fetch(`http://127.0.0.1:${port}${req.originalUrl}`, { headers })
              .catch(() => {})
              .finally(() => bgRevalidating.delete(cacheKey));
          }
          res.setHeader('X-Cache-Status', 'stale');
          return res.json(hit.value);
        }
      }
    }

    // Intercept res.json to cache successful payloads
    const prevJson = res.json.bind(res);
    res.json = function cachingJson(body: any) {
      if (
        res.statusCode >= 200 &&
        res.statusCode < 300 &&
        body &&
        typeof body === 'object' &&
        body.success !== false &&
        !body.error
      ) {
        apiSwrCache.set(cacheKey, body);
      }
      if (!res.headersSent && !res.getHeader('X-Cache-Status')) {
        res.setHeader('X-Cache-Status', isForce ? 'revalidate' : 'miss');
      }
      return prevJson(body);
    };

    next();
  };
}

/**
 * Staggered non-blocking startup warm-up for core MomentumScan endpoints so users
 * land on warm caches instead of cold upstream/DB queries.
 */
export function scheduleStartupWarmup(port: number): void {
  const warmOne = async (urlPath: string) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 18_000);
      await fetch(`http://127.0.0.1:${port}${urlPath}`, {
        headers: { 'Accept-Encoding': 'gzip', 'X-Warmup': '1' },
        signal: controller.signal
      }).catch(() => {});
      clearTimeout(timer);
    } catch {
      // Never crash server on warm-up notice
    }
  };

  // Wave 1 (T+1.2s): Fast core dashboard & EP endpoints
  setTimeout(async () => {
    await Promise.allSettled([
      warmOne('/api/dashboard/benchmarks-live'),
      warmOne('/api/breadth-latest'),
      warmOne('/api/fear-greed-index'),
      warmOne('/api/v1/ep/watchlist'),
      warmOne('/api/v1/ep/today'),
      warmOne('/api/v1/ep/themes'),
      warmOne('/api/v1/ep/sector-rotation'),
    ]);
  }, 1200);

  // Wave 2 (T+3.5s): Heavy Screener, Dashboard Command Center, MCS, MYB & EP Performance
  setTimeout(async () => {
    await Promise.allSettled([
      warmOne('/api/scan'),
      warmOne('/api/dashboard/command-center'),
      warmOne('/api/v1/scores?limit=5000'),
      warmOne('/api/v1/score/sector_momentum'),
      warmOne('/api/v1/myb/screen'),
      warmOne('/api/ep/performance/picks?scope=4m'),
    ]);
  }, 3500);

  // Wave 3 (T+6.0s): RRG, Newsdesk, Intraday Cockpit, IPO & Earnings Calendar
  setTimeout(async () => {
    await Promise.allSettled([
      warmOne('/api/v1/rrg/terminal?mode=sectors&benchmark=nifty_50&timeframe=weekly&window=4'),
      warmOne('/api/rrg/money-flow'),
      warmOne('/api/news/terminal?category=all&limit=40'),
      warmOne('/api/v1/intraday/cockpit'),
      warmOne('/api/v1/ipo?limit=500&sort_by=swing_score&order=desc'),
      warmOne('/api/v1/earnings/calendar'),
    ]);
  }, 6000);
}

