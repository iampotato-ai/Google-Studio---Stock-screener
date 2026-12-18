import path from 'path';
import fs from 'fs';
// @ts-ignore
import { DatabaseSync } from 'node:sqlite';

export interface ArticleSource {
  id: string;
  name: string;
  color: string;
}

export interface ArticleItem {
  id: string;
  link: string;
  title: string;
  description: string;
  pubDate: string;
  image: string | null;
  category: string;
  companies: string[];
  source: ArticleSource;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'newsdesk.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

let db: DatabaseSync;
let insertStmt: any;

function removeDbFiles() {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const file = `${DB_PATH}${suffix}`;
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch (_) {}
  }
}

function initDatabase(forceReset = false): DatabaseSync {
  if (forceReset) {
    try {
      if (db && typeof (db as any).close === 'function') {
        (db as any).close();
      }
    } catch (_) {}
    removeDbFiles();
  }

  let instance = new DatabaseSync(DB_PATH);
  try {
    const check: any = instance.prepare('PRAGMA quick_check(1);').get();
    const status = check ? String(Object.values(check)[0] || '') : 'ok';
    if (status.toLowerCase() !== 'ok') {
      throw new Error('Integrity check mismatch');
    }
    instance.exec('PRAGMA journal_mode = DELETE;');
    instance.exec('PRAGMA synchronous = FULL;');
    instance.exec('PRAGMA busy_timeout = 5000;');
    instance.exec('PRAGMA cache_size = -16000;');

    instance.exec(`
      CREATE TABLE IF NOT EXISTS articles (
        link          TEXT PRIMARY KEY,
        id            TEXT NOT NULL,
        title         TEXT NOT NULL,
        description   TEXT DEFAULT '',
        pubDate       INTEGER NOT NULL,
        image         TEXT,
        category      TEXT DEFAULT 'General',
        companies     TEXT DEFAULT '[]',
        source_id     TEXT NOT NULL,
        source_name   TEXT NOT NULL,
        source_color  TEXT DEFAULT '#888',
        created_at    INTEGER DEFAULT (unixepoch() * 1000)
      );
      CREATE INDEX IF NOT EXISTS idx_articles_pubDate ON articles(pubDate DESC);
      CREATE INDEX IF NOT EXISTS idx_articles_category ON articles(category);
      CREATE INDEX IF NOT EXISTS idx_articles_source ON articles(source_id);
    `);

    insertStmt = instance.prepare(`
      INSERT OR IGNORE INTO articles (link, id, title, description, pubDate, image, category, companies, source_id, source_name, source_color)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  } catch (err: any) {
    if (!forceReset) {
      console.log('[Newsdesk DB] Rebuilding local SQLite cache cleanly from archive.');
      try {
        if (typeof (instance as any).close === 'function') (instance as any).close();
      } catch (_) {}
      return initDatabase(true);
    }
    throw err;
  }

  db = instance;
  console.log(`[Newsdesk DB] Initialized SQLite database: ${DB_PATH}`);
  return instance;
}

const closeNewsdeskDbSafely = () => {
  try {
    if (db && typeof (db as any).close === 'function') {
      (db as any).close();
    }
  } catch (_) {}
};
process.once('SIGTERM', closeNewsdeskDbSafely);
process.once('SIGINT', closeNewsdeskDbSafely);

function isCorruptError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('malformed') || msg.includes('corrupt') || msg.includes('not a database') || err?.errcode === 11;
}

function seedArchiveIfEmpty() {
  try {
    const row: any = db.prepare(`SELECT COUNT(*) as count FROM articles`).get();
    const count = row ? Number(row.count) : 0;
    if (count === 0) {
      const archivePath = path.join(DATA_DIR, 'news-archive.json');
      if (fs.existsSync(archivePath)) {
        const raw = fs.readFileSync(archivePath, 'utf8');
        const seedItems = JSON.parse(raw);
        if (Array.isArray(seedItems) && seedItems.length > 0) {
          archiveArticles(seedItems, true);
          console.log(`[Newsdesk DB] Seeded ${seedItems.length} initial articles from news-archive.json`);
        }
      }
    }
  } catch (_) {}
}

initDatabase(false);

export function archiveArticles(articles: ArticleItem[], isRetry = false): number {
  if (!articles || articles.length === 0) return 0;
  let inserted = 0;
  try {
    db.exec('BEGIN TRANSACTION;');
    for (const a of articles) {
      if (!a || !a.link) continue;
      const pubMs = new Date(a.pubDate).getTime();
      if (isNaN(pubMs)) continue;

      const result = insertStmt.run(
        a.link,
        a.id || String(Date.now()),
        a.title || '',
        a.description || '',
        pubMs,
        a.image || null,
        a.category || 'General',
        JSON.stringify(a.companies || []),
        a.source?.id || 'unknown',
        a.source?.name || 'News',
        a.source?.color || '#888'
      );
      if (result && result.changes && result.changes > 0) inserted++;
    }
    db.exec('COMMIT;');
  } catch (err: any) {
    try { db.exec('ROLLBACK;'); } catch (_) {}
    if (!isRetry && isCorruptError(err)) {
      initDatabase(true);
      seedArchiveIfEmpty();
      return archiveArticles(articles, true);
    }
    console.warn('[Newsdesk DB] Insert error:', err?.message || err);
  }
  return inserted;
}

export function getRecentArticles(days = 30, limit = 500): ArticleItem[] {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const stmt = db.prepare(`
    SELECT * FROM articles
    WHERE pubDate >= ?
    ORDER BY pubDate DESC
    LIMIT ?
  `);
  const rows = stmt.all(cutoff, limit);
  return rows.map(rowToArticle);
}

const UI_CATEGORY_CLAUSES: Record<string, string> = {
  Markets: `(category IN ('Markets', 'Stocks', 'IPO', 'Headlines'))`,
  Economy: `(category IN ('Economy', 'Money'))`,
  Corporate: `(category IN ('Corporate', 'Business', 'CFO'))`,
  Banking: `(category = 'Banking' OR companies LIKE '%"HDFCBANK"%' OR companies LIKE '%"ICICIBANK"%' OR companies LIKE '%"SBIN"%' OR companies LIKE '%"AXISBANK"%' OR companies LIKE '%"KOTAKBANK"%' OR companies LIKE '%"BAJFINANCE"%' OR companies LIKE '%"BAJFINSV"%' OR companies LIKE '%"INDUSINDBK"%' OR companies LIKE '%"PNB"%' OR companies LIKE '%"BANKBARODA"%' OR companies LIKE '%"CANBK"%' OR companies LIKE '%"FEDERALBNK"%' OR companies LIKE '%"IDFCFIRSTB"%' OR companies LIKE '%"AUBANK"%' OR companies LIKE '%"BANKNIFTY"%' OR title LIKE '%Bank%' OR title LIKE '%RBI%' OR title LIKE '%NBFC%' OR title LIKE '%lender%')`,
  Auto: `(category = 'Auto' OR companies LIKE '%"MARUTI"%' OR companies LIKE '%"TATAMOTORS"%' OR companies LIKE '%"M&M"%' OR companies LIKE '%"BAJAJ-AUTO"%' OR companies LIKE '%"HEROMOTOCO"%' OR companies LIKE '%"EICHERMOT"%' OR companies LIKE '%"TVSMOTOR"%' OR companies LIKE '%"ASHOKLEY"%' OR companies LIKE '%"MOTHERSON"%' OR title LIKE '%Maruti%' OR title LIKE '%Tata Motors%' OR title LIKE '%Mahindra%' OR title LIKE '%Bajaj Auto%' OR title LIKE '%Hero Moto%' OR title LIKE '%Royal Enfield%' OR title LIKE '%TVS Motor%' OR title LIKE '%EV %' OR title LIKE '%electric vehicle%' OR title LIKE '%automaker%' OR title LIKE '%auto sales%')`,
  IT: `(category IN ('IT', 'Tech', 'AI') OR companies LIKE '%"TCS"%' OR companies LIKE '%"INFY"%' OR companies LIKE '%"WIPRO"%' OR companies LIKE '%"HCLTECH"%' OR companies LIKE '%"TECHM"%' OR companies LIKE '%"LTIM"%' OR companies LIKE '%"PERSISTENT"%' OR companies LIKE '%"COFORGE"%' OR companies LIKE '%"MPHASIS"%' OR companies LIKE '%"TATAELXSI"%' OR title LIKE '%Infosys%' OR title LIKE '%Wipro%' OR title LIKE '%TCS%' OR title LIKE '%HCL Tech%' OR title LIKE '%Tech Mahindra%' OR title LIKE '%OpenAI%' OR title LIKE '%Nvidia%' OR title LIKE '%semiconductor%' OR title LIKE '%Artificial Intelligence%')`,
  Energy: `(category = 'Energy' OR companies LIKE '%"ONGC"%' OR companies LIKE '%"NTPC"%' OR companies LIKE '%"POWERGRID"%' OR companies LIKE '%"TATAPOWER"%' OR companies LIKE '%"COALINDIA"%' OR companies LIKE '%"BPCL"%' OR companies LIKE '%"IOC"%' OR companies LIKE '%"ADANIGREEN"%' OR companies LIKE '%"ADANIPOWER"%' OR companies LIKE '%"NHPC"%' OR companies LIKE '%"IREDA"%' OR companies LIKE '%"SJVN"%' OR title LIKE '%ONGC%' OR title LIKE '%NTPC%' OR title LIKE '%Power Grid%' OR title LIKE '%Tata Power%' OR title LIKE '%Coal India%' OR title LIKE '%Adani Power%' OR title LIKE '%Adani Green%' OR title LIKE '%solar%' OR title LIKE '%renewable energy%' OR title LIKE '%natural gas%')`,
  Commodities: `(category = 'Commodities' OR companies LIKE '%"VEDL"%' OR companies LIKE '%"HINDALCO"%' OR companies LIKE '%"TATASTEEL"%' OR companies LIKE '%"JSWSTEEL"%' OR companies LIKE '%"NMDC"%' OR companies LIKE '%"NATIONALUM"%' OR title LIKE '%crude%' OR title LIKE '%Brent%' OR title LIKE '%oil price%' OR title LIKE '%OPEC%' OR title LIKE '%gold%' OR title LIKE '%silver%' OR title LIKE '%copper%' OR title LIKE '%bullion%')`,
  Global: `(category IN ('Global', 'World', 'Geopolitics', 'MiddleEast', 'Defense'))`,
};


const SOURCE_DISPLAY_NAMES: Record<string, { name: string; color: string }> = {
  'livemint-markets': { name: 'Livemint Markets', color: '#EC4327' },
  'livemint-companies': { name: 'Livemint Companies', color: '#EC4327' },
  'livemint-news': { name: 'Livemint News', color: '#EC4327' },
  'livemint-money': { name: 'Livemint Money', color: '#EC4327' },
  'et-markets': { name: 'ET Markets', color: '#1A73E8' },
  'et-stocks': { name: 'ET Stocks', color: '#1A73E8' },
  'etcfo-top': { name: 'ET CFO', color: '#0F766E' },
  'etcfo-economy': { name: 'ET CFO Economy', color: '#0F766E' },
  'etcfo-corporate': { name: 'ET CFO Corporate', color: '#0F766E' },
  'cnbc-business': { name: 'CNBC Business', color: '#005994' },
  'cnbc-world': { name: 'CNBC World', color: '#005994' },
  'cnbc-economy': { name: 'CNBC Economy', color: '#005994' },
  'bbc-world': { name: 'BBC World', color: '#BB1919' },
  'bbc-middleeast': { name: 'BBC Middle East', color: '#BB1919' },
  'bbc-asia': { name: 'BBC Asia', color: '#BB1919' },
  'gn-iran-war': { name: 'Geopolitics & Conflict', color: '#E53935' },
  'gn-middleeast': { name: 'Middle East Desk', color: '#E53935' },
  'gn-defense': { name: 'Defense & Security', color: '#E53935' },
  'gn-geopolitics': { name: 'Global Diplomacy', color: '#E53935' },
  'gn-india-defense': { name: 'India Defense (DRDO/HAL)', color: '#E53935' },
  'gn-ai': { name: 'AI & Semiconductors', color: '#10B981' },
  'gn-india-banking': { name: 'India Banking & RBI', color: '#3B82F6' },
  'gn-india-auto': { name: 'India Auto & EV', color: '#10B981' },
  'gn-india-it': { name: 'India IT & Tech', color: '#8B5CF6' },
  'gn-india-energy': { name: 'India Energy & Power', color: '#F59E0B' },
  'defensenews-global': { name: 'Defense News', color: '#1B3F5E' },
  'ndtv-world': { name: 'NDTV World', color: '#E23838' },
  'gn-aljazeera': { name: 'Al Jazeera', color: '#FA9000' },
  'gn-bloomberg': { name: 'Bloomberg', color: '#F59E0B' },
  'gn-reuters': { name: 'Reuters', color: '#F97316' },
  'gn-wsj': { name: 'Wall Street Journal', color: '#06B6D4' },
  'gn-ft': { name: 'Financial Times', color: '#F472B6' },
  'zerohedge': { name: 'ZeroHedge', color: '#D97706' },
  'seeking-alpha': { name: 'Seeking Alpha', color: '#EA580C' },
  'biztoc': { name: 'BizToc', color: '#FF6B35' },
};

function decodeEntitiesSimple(s: string): string {
  if (!s) return '';
  return String(s)
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ');
}

function isRedundantDesc(title: string, desc: string, sourceName = ''): boolean {
  if (!desc) return true;
  const norm = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, '');
  const nt = norm(title);
  let nd = norm(desc);
  if (sourceName) {
    const ns = norm(sourceName);
    if (ns && nd.endsWith(ns)) nd = nd.slice(0, -ns.length);
  }
  if (!nd || nd.length < 15) return true;
  return nd === nt || nt.startsWith(nd) || (nd.startsWith(nt) && nd.length - nt.length < 35);
}

export function getArticlesByCategory(category: string, days = 30, limit = 200): ArticleItem[] {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const customClause = UI_CATEGORY_CLAUSES[category];
  if (customClause) {
    const stmt = db.prepare(`
      SELECT * FROM articles
      WHERE ${customClause} AND pubDate >= ?
      ORDER BY pubDate DESC
      LIMIT ?
    `);
    return stmt.all(cutoff, limit).map(rowToArticle);
  }
  const stmt = db.prepare(`
    SELECT * FROM articles
    WHERE category = ? AND pubDate >= ?
    ORDER BY pubDate DESC
    LIMIT ?
  `);
  const rows = stmt.all(category, cutoff, limit);
  return rows.map(rowToArticle);
}

export function getArticlesByCompany(symbol: string, days = 30, limit = 80): ArticleItem[] {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const symUpper = symbol.toUpperCase().trim();
  const stmt = db.prepare(`
    SELECT * FROM articles
    WHERE (companies LIKE ? OR title LIKE ?) AND pubDate >= ?
    ORDER BY pubDate DESC
    LIMIT ?
  `);
  const patternComp = `%"${symUpper}"%`;
  const patternTitle = `%${symUpper}%`;
  const rows = stmt.all(patternComp, patternTitle, cutoff, limit);
  return rows.map(rowToArticle);
}

export function getArticlesByCompanies(symbols: string[], days = 30, limit = 150): ArticleItem[] {
  if (!symbols || symbols.length === 0) return [];
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const clause = symbols.map(() => 'companies LIKE ?').join(' OR ');
  const stmt = db.prepare(`
    SELECT * FROM articles
    WHERE (${clause}) AND pubDate >= ?
    ORDER BY pubDate DESC
    LIMIT ?
  `);
  const params: Array<string | number> = symbols.map(s => `%"${s.toUpperCase()}"%`);
  params.push(cutoff);
  params.push(limit);
  const rows = stmt.all(...params);
  return rows.map(rowToArticle);
}

export function queryArticles({
  category,
  sourceId,
  company,
  companies,
  search,
  page = 1,
  limit = 40,
  days = 30
}: {
  category?: string;
  sourceId?: string;
  company?: string;
  companies?: string[];
  search?: string;
  page?: number;
  limit?: number;
  days?: number;
}): { items: ArticleItem[]; total: number; page: number; limit: number } {
  const cutoff = Date.now() - (days || 30) * 24 * 60 * 60 * 1000;
  const conditions: string[] = ['pubDate >= ?'];
  const params: any[] = [cutoff];

  if (category && category !== 'ALL' && category !== 'All') {
    const mappedClause = UI_CATEGORY_CLAUSES[category];
    if (mappedClause) {
      conditions.push(mappedClause);
    } else {
      conditions.push('category = ?');
      params.push(category);
    }
  }
  if (sourceId && sourceId !== 'ALL' && sourceId !== 'All') {
    conditions.push('source_id = ?');
    params.push(sourceId);
  }
  if (companies && companies.length > 0) {
    const validSymbols = companies.map(s => s.trim().toUpperCase()).filter(Boolean);
    if (validSymbols.length > 0) {
      const compClauses = validSymbols.map(() => '(companies LIKE ? OR title LIKE ?)').join(' OR ');
      conditions.push(`(${compClauses})`);
      validSymbols.forEach(s => {
        params.push(`%"${s}"%`);
        params.push(`%${s}%`);
      });
    }
  } else if (company) {
    const compUpper = company.toUpperCase().trim();
    conditions.push('(companies LIKE ? OR title LIKE ?)');
    params.push(`%"${compUpper}"%`);
    params.push(`%${compUpper}%`);
  }
  if (search) {
    conditions.push('(title LIKE ? OR description LIKE ?)');
    params.push(`%${search}%`);
    params.push(`%${search}%`);
  }

  const whereClause = conditions.join(' AND ');
  const countStmt = db.prepare(`SELECT COUNT(*) as count FROM articles WHERE ${whereClause}`);
  const countRow: any = countStmt.get(...params);
  const total = countRow ? Number(countRow.count) : 0;

  const offset = Math.max(0, (page - 1) * limit);
  const dataStmt = db.prepare(`SELECT * FROM articles WHERE ${whereClause} ORDER BY pubDate DESC LIMIT ? OFFSET ?`);
  const rows = dataStmt.all(...params, limit, offset);

  return {
    items: rows.map(rowToArticle),
    total,
    page,
    limit
  };
}

export function getCategoriesWithCounts(days = 30): Array<{ category: string; count: number }> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const results: Array<{ category: string; count: number }> = [];

  for (const [uiCat, clause] of Object.entries(UI_CATEGORY_CLAUSES)) {
    const row: any = db.prepare(`SELECT COUNT(*) as count FROM articles WHERE ${clause} AND pubDate >= ?`).get(cutoff);
    results.push({
      category: uiCat,
      count: row ? Number(row.count) : 0
    });
  }

  return results.sort((a, b) => b.count - a.count);
}

export function getTotalRecentCount(days = 30): number {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const row: any = db.prepare(`SELECT COUNT(*) as count FROM articles WHERE pubDate >= ?`).get(cutoff);
  return row ? Number(row.count) : 0;
}

export function getSourcesWithCounts(days = 30): Array<{ source_id: string; source_name: string; source_color: string; count: number }> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const stmt = db.prepare(`
    SELECT source_id, source_name, source_color, COUNT(*) as count FROM articles
    WHERE pubDate >= ?
    GROUP BY source_id
    ORDER BY count DESC
  `);
  return stmt.all(cutoff).map((r: any) => {
    const sid = String(r.source_id);
    const canonical = SOURCE_DISPLAY_NAMES[sid];
    let displayName = canonical ? canonical.name : decodeEntitiesSimple(String(r.source_name || sid));
    if (/^https?:\/\//i.test(displayName)) {
      try {
        displayName = new URL(displayName).hostname.replace(/^www\./i, '');
      } catch (_) {}
    }
    return {
      source_id: sid,
      source_name: displayName,
      source_color: canonical ? canonical.color : String(r.source_color || '#888'),
      count: Number(r.count)
    };
  });
}

export function pruneArticles(days = 30): number {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const stmt = db.prepare(`DELETE FROM articles WHERE pubDate < ?`);
  const result = stmt.run(cutoff);
  return result?.changes || 0;
}

export function getArticleCount(): number {
  const row: any = db.prepare(`SELECT COUNT(*) as count FROM articles`).get();
  return row ? Number(row.count) : 0;
}

function rowToArticle(row: any): ArticleItem {
  let companies: string[] = [];
  try {
    companies = JSON.parse(row.companies || '[]');
  } catch (_) {}

  const rawTitle = decodeEntitiesSimple(row.title || '');
  const cleanTitleText = rawTitle.replace(/\s+[-|]\s+[A-Z0-9][A-Za-z0-9\s&'.,/()-]{1,45}$/, '').trim();
  const srcName = decodeEntitiesSimple(row.source_name || 'News');
  const rawDesc = decodeEntitiesSimple(row.description || '');
  const cleanDesc = isRedundantDesc(cleanTitleText, rawDesc, srcName) ? '' : rawDesc;

  return {
    id: row.id,
    title: cleanTitleText,
    description: cleanDesc,
    link: row.link,
    pubDate: new Date(Number(row.pubDate)).toISOString(),
    image: row.image || null,
    category: row.category || 'General',
    companies,
    source: {
      id: row.source_id,
      name: srcName,
      color: row.source_color || '#888',
    },
  };
}

// Seed initial archive if database is empty, and normalize existing category tags
try {
  const count = getArticleCount();
  if (count === 0) {
    const archivePath = path.join(DATA_DIR, 'news-archive.json');
    if (fs.existsSync(archivePath)) {
      const raw = fs.readFileSync(archivePath, 'utf8');
      const seedItems = JSON.parse(raw);
      if (Array.isArray(seedItems) && seedItems.length > 0) {
        archiveArticles(seedItems);
        console.log(`[Newsdesk DB] Seeded ${seedItems.length} initial articles from news-archive.json`);
      }
    }
  }
  // Reclassify existing articles into Banking, Auto, IT, Energy, Commodities when matched
  db.exec('BEGIN TRANSACTION;');
  try {
    db.exec(`UPDATE articles SET category = 'IT' WHERE category IN ('Tech', 'AI');`);
    db.exec(`UPDATE articles SET category = 'Banking' WHERE category IN ('Corporate', 'Markets', 'Stocks', 'Business', 'Money', 'General', 'Global') AND ${UI_CATEGORY_CLAUSES.Banking};`);
    db.exec(`UPDATE articles SET category = 'Auto' WHERE category IN ('Corporate', 'Markets', 'Stocks', 'Business', 'General', 'Global') AND ${UI_CATEGORY_CLAUSES.Auto};`);
    db.exec(`UPDATE articles SET category = 'IT' WHERE category IN ('Corporate', 'Markets', 'Stocks', 'Business', 'General', 'Global') AND ${UI_CATEGORY_CLAUSES.IT};`);
    db.exec(`UPDATE articles SET category = 'Energy' WHERE category IN ('Corporate', 'Markets', 'Stocks', 'Business', 'General', 'Global') AND ${UI_CATEGORY_CLAUSES.Energy};`);
    db.exec('COMMIT;');
  } catch (_) {
    try { db.exec('ROLLBACK;'); } catch (__) {}
  }
} catch (e: any) {
  console.warn('[Newsdesk DB] Seed notice:', e?.message || e);
}

export default db;

