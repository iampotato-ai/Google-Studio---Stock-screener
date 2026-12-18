# Spec: NSE MCP (Model Context Protocol) Integration

## Objective
Integrate the official National Stock Exchange of India (NSE) Model Context Protocol (MCP) servers (`https://mcp.nseindia.in/cmmkt/mcp` and `https://mcp.nseindia.in/bhavcopy/cm/mcp`) into MomentumScan. This provides our screener, Intraday Pro cockpit, and market breadth engine with official, exchange-authoritative live and 5-year historical data, eliminating third-party delay and enhancing momentum, volume contraction, and market breadth accuracy.

## Background & Architecture
NSE launched the official NSE MCP Server ecosystem ("NSE Market Data, Native to Your AI") providing:
1. **CM Market Live MCP** (`https://mcp.nseindia.in/cmmkt/mcp`): Real-time/near-real-time Capital Market feeds (1-3 min refresh) including live gainers/losers, market data by index, SME stocks, and quotes.
2. **NSE Bhavcopy MCP** (`https://mcp.nseindia.in/bhavcopy/cm/mcp`): 5-year official EOD OHLCV data, total exchange market breadth (advances/declines), and volume analysis trends.

MomentumScan integrates this through an intelligent client layer with automatic failover to the internal high-speed cache and direct NSE endpoints, ensuring zero downtime even outside trading hours.

## Tech Stack
- TypeScript / Node.js (ES2022)
- Express.js (`server.ts`)
- Native Fetch / HTTP with Streamable JSON-RPC 2.0 protocol support
- Vanilla JavaScript (`static/js/app.js`) and Nunjucks/HTML (`templates/index.html`)
- CSS3 (`static/css/style.css`)

## Commands
- Lint: `npm run lint`
- Test: `npx tsx scripts/test_nse_mcp.ts`
- Dev: `npm run dev`
- Build: `npm run build`

## Project Structure
- `src/services/nseMcpService.ts` — Core NSE MCP client handling JSON-RPC 2.0 requests, session initialization, fallback logic, and response normalization.
- `server.ts` — API endpoints exposing `/api/v1/nse-mcp/*` routes and wiring MCP data into screener and breadth responses.
- `static/js/app.js` — Frontend UI integration (MCP live status pill, exchange market breadth sync, and data freshness display).
- `templates/index.html` — Header status badge and market breadth toolbar indicators.
- `scripts/test_nse_mcp.ts` — Automated verification script testing MCP tools, breadth, gainers, and fallback behaviors.
- `docs/features/nse_mcp_integration_spec.md` — This living specification.

## Code Style
```typescript
export interface NseMcpToolResponse<T = any> {
  success: boolean;
  source: 'NSE_MCP_LIVE' | 'NSE_MCP_BHAVCOPY' | 'FALLBACK_NSE';
  data?: T;
  error?: string;
  freshness?: string;
  timestamp: string;
}
```

## Testing Strategy
- Unit & integration verification of JSON-RPC handshake (`initialize` and `tools/call`).
- Response parsing and normalization for market breadth, top gainers, and stock quotes.
- Failover testing when server is unreachable or outside market hours.
- End-to-end check of Express endpoints and frontend status badge.

## Boundaries
- **Always**: Gracefully catch network errors and fallback to local/cached data; sanitize all symbol inputs (strip prefixes, uppercase); cache MCP responses appropriately to avoid rate-limiting.
- **Never**: Block server startup or crash the applet if the external MCP endpoint is slow or unreachable; never expose sensitive keys or non-standard protocol errors to the UI.

## Success Criteria
- [ ] `nseMcpService.ts` implements JSON-RPC 2.0 client for CM Market and Bhavcopy MCP servers.
- [ ] Endpoints `/api/v1/nse-mcp/status`, `/api/v1/nse-mcp/breadth`, `/api/v1/nse-mcp/movers`, `/api/v1/nse-mcp/quote/:symbol` return validated data.
- [ ] Intraday Pro candidate pool remains strictly anchored to the ~207 main screener stocks (`stocksData`), preventing uncurated universe leakage.
- [ ] Header / Screener UI features an "NSE MCP" status pill with live connection health and data freshness tooltip.
- [ ] Market Breadth reflects exchange-wide advance/decline metrics from NSE MCP.
