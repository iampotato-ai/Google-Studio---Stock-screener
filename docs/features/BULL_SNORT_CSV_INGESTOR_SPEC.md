# Spec: Bull Snort CSV Ingestion Script

## Assumptions Made
1. The backend application uses Prisma Client to write records to a PostgreSQL database.
2. The model name for daily trade data in Prisma is `dailyBar`, with properties such as `symbol`, `exchange`, `tradeDate`, `open`, `high`, `low`, `close`, `volume`, `gapPct`, `closeLoc`, `priceChangePct`, `intradayRangePct`, `atr14`, `relVolume20`, and `relVolume50`.
3. The user wants a standalone script that runs via Node.js / `tsx` (e.g., `npx tsx scripts/ingest_bull_snort_csv.ts`) to fetch, calculate, and cache historical stock bars for all targets on demand.
4. Using an active rate-limiting loop is necessary to prevent IP blocking/throttling from Yahoo Finance when querying ~1,000 tickers.

---

## Objective
Provide a highly reliable, high-speed ingestion script `scripts/ingest_bull_snort_csv.ts` that reads the complete CSV list of NSE stock symbols, fetches 2 years of daily historical quotes from Yahoo Finance, computes the technical parameters required by the Bull Snort screener, and caches them inside the PostgreSQL database's `DailyBar` table. This allows the Bull Snort Screener to load instantly with zero live network calls during regular scans.

## Tech Stack
- **Runtime:** Node.js (v18+)
- **Runner:** `tsx` (TypeScript executor)
- **ORM:** Prisma Client
- **API Client:** `yahoo-finance2`
- **Data Source:** Raw CSV list of NSE symbols

## Commands
```bash
# Run the ingestion script
npx tsx scripts/ingest_bull_snort_csv.ts

# Optional limit or resume parameter
npx tsx scripts/ingest_bull_snort_csv.ts --limit=100
```

## Project Structure
- `scripts/ingest_bull_snort_csv.ts` — Standalone TypeScript ingestion script containing the symbols database, fetching queue, rolling indicator math, and database persistent layer.
- `prisma/schema.prisma` — Existing schema defining `DailyBar`.

## Testing Strategy
- Standalone execution of the script on a test batch of 5 symbols to verify correct quote downloading, ATR/Volume calculation, and database persistence.
- Verify `npx tsx scripts/ingest_bull_snort_csv.ts` executes correctly with zero syntax or runtime type errors.

## Boundaries
- **Always:** Use transactional database writes or `createMany` with duplicate-skipping to keep operations safe.
- **Never:** Drop or wipe existing historical data for other non-target symbols. Only update/overwrite target symbol histories to maintain high-density data.

## Success Criteria
- [ ] Script successfully runs without syntax or runtime compilation errors.
- [ ] Users can run the script using standard `npx tsx`.
- [ ] Fetched records are correctly formatted with indicators (ATR14, RelVolume, CloseLoc, etc.) and cached in the database.
- [ ] The Bull Snort Screener UI runs instantly on all loaded symbols with zero lag.
