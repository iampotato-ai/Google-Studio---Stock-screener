// Preloaded NSE Instruments Directory (500+ Indian Equities)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerStocks, StockMetadata } from './companyMap';

let instruments: StockMetadata[] = [];
const instrumentMap = new Map<string, StockMetadata>();

try {
  let jsonPath = path.join(process.cwd(), 'src', 'services', 'newsdesk', 'instruments.json');
  if (!fs.existsSync(jsonPath)) {
    try {
      const __dirname = path.dirname(fileURLToPath(import.meta.url));
      jsonPath = path.join(__dirname, 'instruments.json');
    } catch (_) {}
  }

  if (fs.existsSync(jsonPath)) {
    const raw = fs.readFileSync(jsonPath, 'utf-8');
    instruments = JSON.parse(raw);
    const stockObj: Record<string, StockMetadata> = {};
    for (const item of instruments) {
      const sym = item.symbol.toUpperCase();
      instrumentMap.set(sym, item);
      stockObj[sym] = item;
    }
    // Register all instruments for news mention matching
    registerStocks(stockObj);
    console.log(`[Newsdesk Instruments] Loaded ${instruments.length} NSE instruments`);
  }
} catch (err: any) {
  console.warn('[Newsdesk Instruments] Warning loading instruments.json:', err.message);
}

export function getInstruments(): StockMetadata[] {
  return instruments;
}

export function getInstrument(symbol: string): StockMetadata | null {
  if (!symbol) return null;
  return instrumentMap.get(symbol.toUpperCase()) || null;
}

export function getSectors(): string[] {
  const set = new Set<string>();
  for (const inst of instruments) {
    if (inst.sector && inst.sector !== 'Diversified') set.add(inst.sector);
  }
  return Array.from(set).sort();
}
