import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';

/**
 * Load local .env key-value pairs before resolving database credentials,
 * without overwriting environment variables injected by the host runtime.
 */
function loadLocalEnvFile(): void {
  try {
    const envPath = path.join(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Non-fatal if .env is unreadable
  }
}

loadLocalEnvFile();

const POOL_PARAMS = 'connection_limit=12&pool_timeout=60&connect_timeout=30';

/**
 * Build the authoritative DATABASE_URL from live Cloud SQL environment variables
 * (preferring live SQL_* env vars over any stale .env value) with a safe pool size
 * well below PostgreSQL's max_connections (50).
 */
export function resolveDatabaseUrl(): string {
  let baseUrl: string;

  if (process.env.SQL_HOST || process.env.SQL_USER) {
    const user = process.env.SQL_USER || 'ai_studio_app_user';
    const pass = encodeURIComponent(process.env.SQL_PASSWORD || '');
    const dbName = process.env.SQL_DB_NAME || 'cloud_sql_development_database';
    const host = process.env.SQL_HOST || '';
    if (host.startsWith('/')) {
      const hostParam = encodeURIComponent(host);
      baseUrl = `postgresql://${user}:${pass}@localhost/${dbName}?host=${hostParam}&${POOL_PARAMS}`;
    } else if (host) {
      baseUrl = `postgresql://${user}:${pass}@${host}/${dbName}?${POOL_PARAMS}`;
    } else {
      baseUrl = `postgresql://${user}:${pass}@localhost/${dbName}?${POOL_PARAMS}`;
    }
  } else if (process.env.DATABASE_URL) {
    baseUrl = process.env.DATABASE_URL;
  } else {
    baseUrl = 'file:./dev.db';
  }

  if (baseUrl.startsWith('postgresql:') || baseUrl.startsWith('postgres:')) {
    // Normalize any oversized legacy connection_limit down to 12 so multiple workers never exhaust PG max_connections
    if (baseUrl.includes('connection_limit=')) {
      baseUrl = baseUrl.replace(/connection_limit=\d+/, 'connection_limit=12');
    } else {
      baseUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}${POOL_PARAMS}`;
    }
    if (!baseUrl.includes('pool_timeout=')) {
      baseUrl += '&pool_timeout=60';
    }
    if (!baseUrl.includes('connect_timeout=')) {
      baseUrl += '&connect_timeout=30';
    }
  }

  return baseUrl;
}

export const resolvedDbUrl = resolveDatabaseUrl();

// Always expose the fresh resolved URL to Prisma internals and any child processes
process.env.DATABASE_URL = resolvedDbUrl;

// Keep .env synchronized with the live DATABASE_URL so child scripts never pick up stale credentials/pool limits
try {
  const envPath = path.join(process.cwd(), '.env');
  const desiredLine = `DATABASE_URL="${resolvedDbUrl}"`;
  if (!fs.existsSync(envPath)) {
    fs.writeFileSync(envPath, `${desiredLine}\n`, 'utf8');
  } else {
    const current = fs.readFileSync(envPath, 'utf8');
    if (/^DATABASE_URL=.*$/m.test(current)) {
      const updated = current.replace(/^DATABASE_URL=.*$/m, desiredLine);
      if (updated !== current) {
        fs.writeFileSync(envPath, updated, 'utf8');
      }
    } else {
      const sep = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
      fs.writeFileSync(envPath, `${current}${sep}${desiredLine}\n`, 'utf8');
    }
  }
} catch (_) {
  // Non-fatal if filesystem is read-only
}

// Single shared PrismaClient across server.ts and all src/utils/* modules
const globalForPrisma = globalThis as unknown as { __momentumscanPrisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.__momentumscanPrisma ??
  new PrismaClient({
    datasources: {
      db: {
        url: resolvedDbUrl,
      },
    },
  });

globalForPrisma.__momentumscanPrisma = prisma;

// Deduplicated connection warmup/recovery promise (NEVER calls $disconnect() on active requests!)
let connectInFlight: Promise<boolean> | null = null;
let isDbReady = false;

export function ensurePrismaConnected(maxAttempts = 6): Promise<boolean> {
  if (isDbReady) return Promise.resolve(true);
  if (connectInFlight) return connectInFlight;

  connectInFlight = (async () => {
    const backoffMs = [350, 700, 1200, 2000, 3000, 4000];
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        process.env.DATABASE_URL = resolvedDbUrl;
        await prisma.$connect();
        await prisma.$queryRawUnsafe('SELECT 1');
        isDbReady = true;
        return true;
      } catch (err: any) {
        if (attempt < maxAttempts) {
          const wait = backoffMs[Math.min(attempt - 1, backoffMs.length - 1)];
          await new Promise((r) => setTimeout(r, wait));
        } else {
          console.warn(
            `[Prisma] Connection warmup failed after ${maxAttempts} attempts: ${err?.name || 'Error'}: ${String(err?.message || err).slice(0, 140)}`
          );
        }
      }
    }
    return false;
  })().finally(() => {
    connectInFlight = null;
  });

  return connectInFlight;
}

export function isRetryablePrismaError(err: any): boolean {
  if (!err) return false;
  const name = String(err?.name || '');
  const code = String(err?.code || err?.errorCode || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    name === 'PrismaClientInitializationError' ||
    name === 'PrismaClientUnknownRequestError' ||
    code === 'P1001' ||
    code === 'P1002' ||
    code === 'P1008' ||
    code === 'P1011' ||
    code === 'P1017' ||
    code === 'P2024' ||
    code === 'P2028' ||
    code === 'P2034' ||
    msg.includes("can't reach database server") ||
    msg.includes('connection refused') ||
    msg.includes('connection closed') ||
    msg.includes('connection terminated') ||
    msg.includes('server closed the connection') ||
    msg.includes('server has closed the connection') ||
    msg.includes('timed out fetching a new connection') ||
    msg.includes('too many clients') ||
    msg.includes('remaining connection slots') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('epipe') ||
    msg.includes('socket hang up') ||
    msg.includes('environment variable not found') ||
    msg.includes('engine is not yet connected')
  );
}

/**
 * Retry transient Prisma/Cloud SQL errors cleanly WITHOUT calling prisma.$disconnect()
 * (which would kill in-flight queries for all other concurrent requests).
 */
export async function withPrismaRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 5,
  delayMs = 400
): Promise<T> {
  if (!isDbReady) {
    await ensurePrismaConnected(4).catch(() => {});
  }

  let lastError: any;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      if (isRetryablePrismaError(err) && attempt < maxRetries) {
        const code = String(err?.code || err?.errorCode || '');
        const waitTime = Math.round(delayMs * Math.pow(1.6, attempt - 1));
        await new Promise((r) => setTimeout(r, waitTime));
        // On pool timeout (P2024), avoid adding an extra SELECT 1 probe onto the busy pool.
        if (code !== 'P2024') {
          isDbReady = false;
          // Deduplicated reconnect only — never $disconnect() a shared singleton!
          await ensurePrismaConnected(2).catch(() => {});
        }
      } else {
        throw err;
      }
    }
  }
  throw lastError;
}
