import https from 'https';
import type { PrismaClient } from '@prisma/client';
import { prisma as sharedPrisma } from '../db/prisma.js';

export interface NseDeliveryData {
  symbol: string;
  series: string;
  tradeDate: string;
  isoTradeDate: string;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  prevClose: number;
  totalTradedQty: number;
  turnoverLacs: number;
  deliveryQty: number;
  deliveryPct: number;
}

export interface NseMcpStatus {
  status: 'ready' | 'syncing' | 'error';
  isMcpConnected: boolean;
  mcpServerUrl: string;
  cmMarketUrl: string;
  tradeDate: string;
  symbolsCount: number;
  highDeliveryCount: number;
  lastSyncTime: number;
  error?: string | null;
}

const MONTH_MAP: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12'
};

function parseNseDateToIso(raw: string, fallbackDdmmyyyy?: string): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = MONTH_MAP[m[2].toUpperCase()];
    if (mm) return `${m[3]}-${mm}-${dd}`;
  }
  if (fallbackDdmmyyyy && /^\d{8}$/.test(fallbackDdmmyyyy)) {
    return `${fallbackDdmmyyyy.slice(4, 8)}-${fallbackDdmmyyyy.slice(2, 4)}-${fallbackDdmmyyyy.slice(0, 2)}`;
  }
  return '';
}

class NseMcpClient {
  private deliveryMap: Map<string, NseDeliveryData> = new Map();
  private isMcpConnected: boolean = false;
  private isSyncing: boolean = false;
  private isBackfillingBars: boolean = false;
  private backfillPromise: Promise<number> | null = null;
  private lastSyncTime: number = 0;
  private latestTradeDate: string = '';
  private latestIsoTradeDate: string = '';
  private lastError: string | null = null;
  private prisma: PrismaClient | null = null;

  public readonly MCP_BHAVCOPY_URL = 'https://mcp.nseindia.in/bhavcopy/cm/mcp';
  public readonly MCP_CMMKT_URL = 'https://mcp.nseindia.in/cmmkt/mcp';

  constructor() {
    this.prisma = sharedPrisma;
  }

  public getStatus(): NseMcpStatus {
    let highDeliv = 0;
    for (const d of this.deliveryMap.values()) {
      if (d.deliveryPct >= 50) highDeliv++;
    }

    return {
      status: this.isSyncing ? 'syncing' : (this.deliveryMap.size > 0 ? 'ready' : (this.lastError ? 'error' : 'ready')),
      isMcpConnected: this.isMcpConnected,
      mcpServerUrl: this.MCP_BHAVCOPY_URL,
      cmMarketUrl: this.MCP_CMMKT_URL,
      tradeDate: this.latestTradeDate,
      symbolsCount: this.deliveryMap.size,
      highDeliveryCount: highDeliv,
      lastSyncTime: this.lastSyncTime,
      error: this.lastError
    };
  }

  public getLatestIsoDate(): string {
    return this.latestIsoTradeDate;
  }

  public getDelivery(symbol: string): NseDeliveryData | undefined {
    if (!symbol) return undefined;
    const clean = symbol.toUpperCase().replace(/\.NS$/, '').replace(/\.BO$/, '').replace(/^NSE:/, '').replace(/^BSE:/, '').trim();
    return this.deliveryMap.get(clean);
  }

  public enrichStocks(stocks: any[]): void {
    if (!Array.isArray(stocks) || stocks.length === 0) return;

    stocks.forEach(stock => {
      if (!stock) return;
      const sym = (stock.clean_ticker || stock.ticker || stock.symbol || '').toUpperCase().replace(/\.NS$/, '').replace(/^NSE:/, '').trim();
      const deliv = this.deliveryMap.get(sym);

      if (deliv && deliv.deliveryPct > 0) {
        stock.delivery_pct = Math.round(deliv.deliveryPct * 100) / 100;
        stock.delivery_qty = deliv.deliveryQty;
        stock.delivery_date = deliv.tradeDate;
        stock.is_high_delivery = deliv.deliveryPct >= 50;
        stock.is_ultra_high_delivery = deliv.deliveryPct >= 65;
      } else {
        if (stock.delivery_pct === undefined) stock.delivery_pct = null;
        if (stock.delivery_qty === undefined) stock.delivery_qty = null;
        if (stock.is_high_delivery === undefined) stock.is_high_delivery = false;
        if (stock.is_ultra_high_delivery === undefined) stock.is_ultra_high_delivery = false;
      }
    });
  }

  /**
   * Initializes the client:
   * 1. Attempts MCP handshake with https://mcp.nseindia.in
   * 2. Authoritative sync with official SecBhavdata OHLCV + delivery records
   * 3. Persists missing recent trading sessions into PostgreSQL DailyBar table
   */
  public async sync(): Promise<void> {
    if (this.isSyncing) return;
    this.isSyncing = true;
    console.log('[NSE MCP] Starting synchronization with official NSE data feeds...');

    try {
      await this.probeMcpConnection();
      await this.fetchBhavcopyDeliveryData();

      this.lastSyncTime = Date.now();
      this.lastError = null;
      console.log(`[NSE MCP] Sync completed successfully! Ingested OHLCV & delivery data for ${this.deliveryMap.size} symbols (Date: ${this.latestTradeDate} / ${this.latestIsoTradeDate}).`);

      // Asynchronously sync any missing recent NSE Bhavcopy sessions into DailyBar
      this.syncRecentBhavcopyToDailyBar(7).catch(err => {
        console.warn('[NSE MCP] DailyBar Bhavcopy sync notice:', err?.message || err);
      });
    } catch (err: any) {
      this.lastError = err?.message || String(err);
      console.warn('[NSE MCP] Sync notice:', this.lastError);
    } finally {
      this.isSyncing = false;
    }
  }

  private async probeMcpConnection(): Promise<void> {
    return new Promise<void>((resolve) => {
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'momentumscan-mcp-client', version: '1.0.0' }
        }
      });

      const options = {
        hostname: 'mcp.nseindia.in',
        path: '/bhavcopy/cm/mcp',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, text/event-stream',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 4000
      };

      const req = https.request(options, (res) => {
        if (res.statusCode && res.statusCode < 400) {
          this.isMcpConnected = true;
          console.log('[NSE MCP] Successfully connected to official MCP server at mcp.nseindia.in!');
        } else {
          this.isMcpConnected = false;
        }
        res.resume();
        resolve();
      });

      req.on('error', () => {
        this.isMcpConnected = false;
        resolve();
      });

      req.on('timeout', () => {
        req.destroy();
        this.isMcpConnected = false;
        resolve();
      });

      req.write(payload);
      req.end();
    });
  }

  private parseSecBhavdataCsv(csvContent: string, fallbackDdmmyyyy: string): { rows: NseDeliveryData[]; sampleDate: string; isoDate: string } {
    const lines = csvContent.split('\n');
    if (lines.length < 2) return { rows: [], sampleDate: '', isoDate: '' };

    const header = lines[0].split(',').map(h => h.trim().toUpperCase());
    const symIdx = header.indexOf('SYMBOL');
    const seriesIdx = header.indexOf('SERIES');
    const dateIdx = header.indexOf('DATE1');
    const prevCloseIdx = header.indexOf('PREV_CLOSE');
    const openIdx = header.indexOf('OPEN_PRICE');
    const highIdx = header.indexOf('HIGH_PRICE');
    const lowIdx = header.indexOf('LOW_PRICE');
    const closeIdx = header.indexOf('CLOSE_PRICE');
    const ttlTrdIdx = header.indexOf('TTL_TRD_QNTY');
    const turnoverIdx = header.indexOf('TURNOVER_LACS');
    const delivQtyIdx = header.indexOf('DELIV_QTY');
    const delivPctIdx = header.indexOf('DELIV_PER');

    if (symIdx === -1 || closeIdx === -1 || delivPctIdx === -1) {
      return { rows: [], sampleDate: '', isoDate: '' };
    }

    const bySym = new Map<string, NseDeliveryData>();
    let sampleDate = '';
    let isoDate = '';

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const cols = line.split(',').map(c => c.trim());
      const sym = cols[symIdx]?.toUpperCase();
      const series = cols[seriesIdx]?.toUpperCase() || 'EQ';
      if (!sym || !['EQ', 'BE', 'SM', 'ST', 'BZ'].includes(series)) continue;

      // Prefer EQ series if a symbol appears in multiple series on the same day
      const existing = bySym.get(sym);
      if (existing && existing.series === 'EQ' && series !== 'EQ') continue;

      const dateStr = cols[dateIdx] || '';
      const iso = parseNseDateToIso(dateStr, fallbackDdmmyyyy);
      if (!iso) continue;
      if (dateStr && !sampleDate) sampleDate = dateStr;
      if (!isoDate) isoDate = iso;

      const closePrice = parseFloat(cols[closeIdx]) || 0;
      const openPrice = (openIdx !== -1 ? parseFloat(cols[openIdx]) : closePrice) || closePrice;
      const highPrice = (highIdx !== -1 ? parseFloat(cols[highIdx]) : closePrice) || closePrice;
      const lowPrice = (lowIdx !== -1 ? parseFloat(cols[lowIdx]) : closePrice) || closePrice;
      const prevClose = (prevCloseIdx !== -1 ? parseFloat(cols[prevCloseIdx]) : 0) || 0;
      const totalTradedQty = (ttlTrdIdx !== -1 ? parseInt(cols[ttlTrdIdx], 10) : 0) || 0;
      const turnoverLacs = (turnoverIdx !== -1 ? parseFloat(cols[turnoverIdx]) : 0) || 0;
      const deliveryQty = (delivQtyIdx !== -1 ? parseInt(cols[delivQtyIdx], 10) : 0) || 0;
      const deliveryPct = parseFloat(cols[delivPctIdx]) || 0;

      if (closePrice <= 0) continue;

      bySym.set(sym, {
        symbol: sym,
        series,
        tradeDate: dateStr || iso,
        isoTradeDate: iso,
        openPrice,
        highPrice,
        lowPrice,
        closePrice,
        prevClose,
        totalTradedQty,
        turnoverLacs,
        deliveryQty,
        deliveryPct
      });
    }

    return { rows: Array.from(bySym.values()), sampleDate, isoDate };
  }

  private async fetchBhavcopyForDate(ddmmyyyy: string): Promise<{ rows: NseDeliveryData[]; sampleDate: string; isoDate: string } | null> {
    const url = `https://archives.nseindia.com/products/content/sec_bhavdata_full_${ddmmyyyy}.csv`;
    try {
      const text = await this.httpGetText(url);
      if (text && text.includes('DELIV_PER') && text.includes('CLOSE_PRICE')) {
        const parsed = this.parseSecBhavdataCsv(text, ddmmyyyy);
        if (parsed.rows.length > 0) return parsed;
      }
    } catch (_) {}
    return null;
  }

  /**
   * Fetches latest official SecBhavdata containing full OHLCV + delivery quantity/percentage
   */
  private async fetchBhavcopyDeliveryData(): Promise<void> {
    const now = new Date();
    const candidates: string[] = [];

    for (let offset = 0; offset <= 7; offset++) {
      const d = new Date(now.getTime() - offset * 86400000);
      const day = d.getDay();
      if (day === 0 || day === 6) continue;
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = String(d.getFullYear());
      candidates.push(`${dd}${mm}${yyyy}`);
    }

    let parsedLatest: { rows: NseDeliveryData[]; sampleDate: string; isoDate: string } | null = null;
    let successfulDateStr = '';

    for (const dateStr of candidates) {
      const res = await this.fetchBhavcopyForDate(dateStr);
      if (res && res.rows.length > 0) {
        parsedLatest = res;
        successfulDateStr = dateStr;
        break;
      }
    }

    if (!parsedLatest) {
      throw new Error('Unable to retrieve recent SecBhavdata from exchange archive');
    }

    this.deliveryMap.clear();
    for (const row of parsedLatest.rows) {
      this.deliveryMap.set(row.symbol, row);
    }

    this.latestTradeDate = parsedLatest.sampleDate || successfulDateStr;
    this.latestIsoTradeDate = parsedLatest.isoDate || parseNseDateToIso(this.latestTradeDate, successfulDateStr);
  }

  /**
   * Persists any missing recent NSE Bhavcopy trading days (full OHLCV + deliveryPct) into DailyBar.
   * Safe to invoke repeatedly: checks existing per-date counts first and skips days that already have >= 1500 bars.
   */
  public async syncRecentBhavcopyToDailyBar(lookbackCalendarDays: number = 10): Promise<number> {
    if (!this.prisma) return 0;
    if (this.backfillPromise) return this.backfillPromise;

    this.isBackfillingBars = true;
    this.backfillPromise = (async () => {
      let totalInserted = 0;
      try {
        const now = new Date();
        const weekdayTargets: Array<{ iso: string; ddmmyyyy: string }> = [];
        for (let offset = 0; offset <= lookbackCalendarDays; offset++) {
          const d = new Date(now.getTime() - offset * 86400000);
          const day = d.getDay();
          if (day === 0 || day === 6) continue;
          const dd = String(d.getDate()).padStart(2, '0');
          const mm = String(d.getMonth() + 1).padStart(2, '0');
          const yyyy = String(d.getFullYear());
          weekdayTargets.push({ iso: `${yyyy}-${mm}-${dd}`, ddmmyyyy: `${dd}${mm}${yyyy}` });
        }

        if (weekdayTargets.length === 0) return 0;

        const oldestIso = weekdayTargets[weekdayTargets.length - 1].iso;
        const existingCounts = await this.prisma!.dailyBar.groupBy({
          by: ['tradeDate'],
          where: { tradeDate: { gte: oldestIso } },
          _count: { symbol: true }
        }).catch(() => [] as Array<{ tradeDate: string; _count: { symbol: number } }>);

        const countByDate = new Map<string, number>();
        for (const row of existingCounts) {
          countByDate.set(row.tradeDate, row._count.symbol);
        }

        // Sync oldest missing weekday first so chronological history stays clean
        const missingTargets = weekdayTargets
          .filter(t => (countByDate.get(t.iso) || 0) < 1500)
          .reverse();

        for (const target of missingTargets) {
          let rows: NseDeliveryData[] = [];
          if (target.iso === this.latestIsoTradeDate && this.deliveryMap.size >= 1500) {
            rows = Array.from(this.deliveryMap.values());
          } else {
            const fetched = await this.fetchBhavcopyForDate(target.ddmmyyyy);
            if (fetched && fetched.rows.length > 0) {
              rows = fetched.rows;
            }
          }

          if (rows.length === 0) continue;

          const createPayload = rows.map(r => ({
            symbol: r.symbol,
            exchange: 'NSE',
            tradeDate: r.isoTradeDate,
            open: r.openPrice,
            high: r.highPrice,
            low: r.lowPrice,
            close: r.closePrice,
            volume: r.totalTradedQty,
            deliveryQty: r.deliveryQty > 0 ? r.deliveryQty : null,
            deliveryPct: r.deliveryPct > 0 ? r.deliveryPct : null
          }));

          const BATCH = 1000;
          let insertedForDay = 0;
          for (let i = 0; i < createPayload.length; i += BATCH) {
            const slice = createPayload.slice(i, i + BATCH);
            const res = await this.prisma!.dailyBar.createMany({
              data: slice,
              skipDuplicates: true
            }).catch(() => ({ count: 0 }));
            insertedForDay += res.count || 0;
          }

          // Update deliveryPct on pre-existing bars (e.g., IPO sync bars) for this exact tradeDate only
          if ((countByDate.get(target.iso) || 0) > 0) {
            const existingForDay = await this.prisma!.dailyBar.findMany({
              where: { tradeDate: target.iso, deliveryPct: null },
              select: { id: true, symbol: true }
            }).catch(() => [] as Array<{ id: number; symbol: string }>);

            if (existingForDay.length > 0) {
              const rowMap = new Map<string, NseDeliveryData>();
              for (const r of rows) rowMap.set(r.symbol, r);
              const updates = existingForDay
                .map(bar => {
                  const m = rowMap.get(bar.symbol.toUpperCase());
                  if (!m || m.deliveryPct <= 0) return null;
                  return this.prisma!.dailyBar.update({
                    where: { id: bar.id },
                    data: {
                      deliveryQty: m.deliveryQty > 0 ? m.deliveryQty : null,
                      deliveryPct: m.deliveryPct
                    }
                  });
                })
                .filter(Boolean) as Array<Promise<any>>;

              for (let u = 0; u < updates.length; u += 50) {
                await Promise.allSettled(updates.slice(u, u + 50));
              }
            }
          }

          totalInserted += insertedForDay;
          console.log(`[NSE MCP] Synced Bhavcopy DailyBar for ${target.iso}: +${insertedForDay} rows (source: ${rows.length} symbols).`);
        }

        return totalInserted;
      } catch (err: any) {
        console.warn('[NSE MCP] Bhavcopy DailyBar sync error:', err?.message || err);
        return totalInserted;
      } finally {
        this.isBackfillingBars = false;
        this.backfillPromise = null;
      }
    })();

    return this.backfillPromise;
  }

  private httpGetText(urlStr: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(urlStr);
      const req = https.request({
        hostname: parsed.hostname,
        path: parsed.pathname + parsed.search,
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': '*/*',
          'Referer': 'https://www.nseindia.com/'
        },
        timeout: 8000
      }, (res) => {
        if (res.statusCode && res.statusCode >= 400) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }

        let data = '';
        res.setEncoding('utf-8');
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve(data));
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout'));
      });
      req.end();
    });
  }

  public getBreadth() {
    let advances = 0;
    let declines = 0;
    let unchanged = 0;
    let totalTurnoverCr = 0;
    let highDeliveryCount = 0;
    let ultraHighDeliveryCount = 0;

    for (const d of this.deliveryMap.values()) {
      if (d.prevClose > 0 && d.closePrice > 0) {
        if (d.closePrice > d.prevClose) advances++;
        else if (d.closePrice < d.prevClose) declines++;
        else unchanged++;
      }
      totalTurnoverCr += (d.turnoverLacs || 0) / 100;
      if (d.deliveryPct >= 50) highDeliveryCount++;
      if (d.deliveryPct >= 65) ultraHighDeliveryCount++;
    }

    const total = advances + declines + unchanged;
    const adRatio = declines > 0 ? Number((advances / declines).toFixed(2)) : (advances > 0 ? advances : 1.0);

    return {
      success: true,
      tradeDate: this.latestTradeDate,
      totalSymbols: total,
      advances,
      declines,
      unchanged,
      adRatio,
      advancePct: total > 0 ? Number(((advances / total) * 100).toFixed(1)) : 0,
      declinePct: total > 0 ? Number(((declines / total) * 100).toFixed(1)) : 0,
      highDeliveryCount,
      ultraHighDeliveryCount,
      totalTurnoverCr: Number(totalTurnoverCr.toFixed(2)),
      source: 'OFFICIAL_NSE_BHAVCOPY'
    };
  }

  public getMovers(limit: number = 10) {
    const list: Array<NseDeliveryData & { changePct: number }> = [];
    for (const d of this.deliveryMap.values()) {
      if (d.prevClose > 0 && d.closePrice > 0 && d.totalTradedQty > 1000) {
        const changePct = Number((((d.closePrice - d.prevClose) / d.prevClose) * 100).toFixed(2));
        list.push({ ...d, changePct });
      }
    }

    list.sort((a, b) => b.changePct - a.changePct);
    const gainers = list.slice(0, limit);
    const losers = [...list].sort((a, b) => a.changePct - b.changePct).slice(0, limit);
    const volumeMovers = [...list].sort((a, b) => b.turnoverLacs - a.turnoverLacs).slice(0, limit);

    return {
      success: true,
      tradeDate: this.latestTradeDate,
      gainers,
      losers,
      volumeMovers,
      source: 'OFFICIAL_NSE_BHAVCOPY'
    };
  }
}

export const nseMcpClient = new NseMcpClient();
