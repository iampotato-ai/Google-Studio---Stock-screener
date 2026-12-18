# Tasks: NSE MCP Integration

- [x] Task 1: Create `src/services/nseMcpService.ts` / `src/utils/nseMcpClient.ts`
  - Acceptance: Implements JSON-RPC 2.0 handshake (`initialize`), tool invocation (`tools/call`), automatic timeout/retry, and resilient fallback to direct NSE/Prisma caches.
  - Verify: Run standalone test script `npx tsx scripts/test_nse_mcp.ts` to confirm responses for status, breadth, and gainers.
  - Files: `src/utils/nseMcpClient.ts`, `scripts/test_nse_mcp.ts`

- [x] Task 2: Register REST Endpoints in `server.ts`
  - Acceptance: Endpoints `/api/mcp/status`, `/api/mcp/breadth`, `/api/mcp/movers`, and `/api/mcp/quote/:symbol` return structured data with caching.
  - Verify: Test endpoints via curl or script.
  - Files: `server.ts`

- [x] Task 3: Verify & Document Intraday Pro Candidate Pool Scoping
  - Acceptance: Ensure candidate pool in Intraday Pro is strictly anchored to `stocksData` (the ~207 main screener stocks), eliminating universe dilution.
  - Verify: Confirm in `static/js/app.js` that `renderIntradayWorkspace` and candidate maps pull only from `stocksData`.
  - Files: `static/js/app.js`

- [x] Task 4: Integrate NSE MCP Status Badge & Market Breadth in Frontend UI
  - Acceptance: A sleek, professional "NSE MCP" status pill in the top navigation/screener bar with real-time heartbeat and tooltip; exchange-wide breadth displayed in the breadth drawer/bar.
  - Verify: Inspect `templates/index.html` and `static/js/app.js`, verify styles in `static/css/style.css`.
  - Files: `templates/index.html`, `static/js/app.js`, `static/css/style.css`

- [x] Task 5: Compilation and Lint Verification
  - Acceptance: `npm run lint` and `compile_applet` pass with 0 errors.
  - Verify: Run `compile_applet` tool.
  - Files: All modified files
