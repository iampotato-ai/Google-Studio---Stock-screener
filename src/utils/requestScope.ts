import crypto from 'crypto';
import type express from 'express';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const verifiedTokenCache = new Map<string, { uid: string; email?: string; exp: number }>();
const TOKEN_CACHE_MAX = 500;

export interface RequestUserScope {
  scopeKey: string;
  userIdHash: number;
  uid: string | null;
  isAuthenticated: boolean;
}

/**
 * Deterministic positive 31-bit integer hash for scoping integer `userId` columns
 * (e.g. Prisma `Alert.userId`) to a Firebase UID or browser scope token without schema migration.
 */
export function hashScopeToInt32(scopeKey: string): number {
  const digest = crypto.createHash('sha256').update(scopeKey).digest();
  // Positive non-zero 31-bit integer (1 .. 2_147_483_647)
  const raw = digest.readUInt32BE(0) & 0x7fffffff;
  return raw === 0 ? 1 : raw;
}

function sanitizeScopeToken(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s || s.length < 16 || s.length > 96) return '';
  if (!/^[a-zA-Z0-9_-]+$/.test(s)) return '';
  const lower = s.toLowerCase();
  if (lower === 'dev' || lower === 'default' || lower === 'admin') return '';
  return s;
}

/**
 * Resolves the caller's isolated scope key using (1) verified Firebase ID token if present,
 * (2) X-Journal-Scope client scope header, or (3) 'default' local workspace fallback.
 */
export async function resolveRequestUserScope(req: express.Request): Promise<RequestUserScope> {
  const authHeader = String(req.get('authorization') || '');
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && token.length > 20) {
      const cached = verifiedTokenCache.get(token);
      if (cached && cached.exp > Date.now()) {
        const scopeKey = `uid:${cached.uid}`;
        return {
          scopeKey,
          userIdHash: hashScopeToInt32(scopeKey),
          uid: cached.uid,
          isAuthenticated: true,
        };
      }
      try {
        if (getApps().length > 0) {
          const decoded = await getAuth().verifyIdToken(token);
          if (decoded && decoded.uid) {
            if (verifiedTokenCache.size >= TOKEN_CACHE_MAX) {
              const oldest = verifiedTokenCache.keys().next().value;
              if (oldest) verifiedTokenCache.delete(oldest);
            }
            const expMs = decoded.exp ? Math.min(decoded.exp * 1000, Date.now() + 10 * 60_000) : Date.now() + 5 * 60_000;
            verifiedTokenCache.set(token, { uid: decoded.uid, email: decoded.email, exp: expMs });
            const scopeKey = `uid:${decoded.uid}`;
            return {
              scopeKey,
              userIdHash: hashScopeToInt32(scopeKey),
              uid: decoded.uid,
              isAuthenticated: true,
            };
          }
        }
      } catch {
        // Fall through to client scope token if Firebase Admin verification is unavailable or token expired
      }
    }
  }

  const headerScope = sanitizeScopeToken(req.get('x-journal-scope'));
  if (headerScope) {
    const scopeKey = `sc:${headerScope}`;
    return {
      scopeKey,
      userIdHash: hashScopeToInt32(scopeKey),
      uid: null,
      isAuthenticated: false,
    };
  }

  return {
    scopeKey: 'default',
    userIdHash: 0,
    uid: null,
    isAuthenticated: false,
  };
}

/**
 * Checks whether an Origin header is an allowed MomentumScan or local preview origin.
 */
const ALLOWED_APP_HOST_RE = /^ais-(dev|pre)-[a-z0-9-]+-266445580269\.asia-southeast1\.run\.app$/;

export function isAllowedCorsOrigin(origin: string | undefined, req: express.Request): boolean {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    const reqHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(':')[0].toLowerCase();
    if (reqHost && host === reqHost) return true;
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (ALLOWED_APP_HOST_RE.test(host)) return true;
    const configuredAppUrl = process.env.APP_URL;
    if (configuredAppUrl) {
      try {
        if (new URL(configuredAppUrl).hostname.toLowerCase() === host) return true;
      } catch {
        // Ignore malformed APP_URL
      }
    }
    const extraOrigins = String(process.env.ALLOWED_CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const allowed of extraOrigins) {
      try {
        if (new URL(allowed).hostname.toLowerCase() === host) return true;
      } catch {
        if (allowed.toLowerCase() === host) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Lightweight per-action cooldown guard to prevent accidental hammering of heavy full-universe scans.
 */
const cooldownTimestamps = new Map<string, number>();

export function checkActionCooldown(
  actionKey: string,
  cooldownMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const last = cooldownTimestamps.get(actionKey) || 0;
  const elapsed = now - last;
  if (elapsed < cooldownMs) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((cooldownMs - elapsed) / 1000)),
    };
  }
  cooldownTimestamps.set(actionKey, now);
  return { allowed: true, retryAfterSec: 0 };
}

/**
 * Lightweight sliding-window per-IP rate limiter for AI and heavy compute endpoints.
 */
const ipRateBuckets = new Map<string, number[]>();
const IP_RATE_BUCKETS_MAX = 2000;

export function getClientIp(req: express.Request): string {
  const xff = String(req.get('x-forwarded-for') || '').split(',')[0].trim();
  return xff || req.ip || req.socket?.remoteAddress || 'unknown';
}

export function checkIpRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (ipRateBuckets.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (existing.length >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((existing[0] + windowMs - now) / 1000));
    ipRateBuckets.set(bucketKey, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  if (ipRateBuckets.size >= IP_RATE_BUCKETS_MAX && !ipRateBuckets.has(bucketKey)) {
    const oldest = ipRateBuckets.keys().next().value;
    if (oldest) ipRateBuckets.delete(oldest);
  }
  ipRateBuckets.set(bucketKey, existing);
  return { allowed: true, retryAfterSec: 0 };
}

