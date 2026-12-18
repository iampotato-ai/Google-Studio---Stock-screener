# Tasks: Bull Snort CSV Ingestion Script

- [ ] Task 1: Create standalone TypeScript ingestor script
  - Acceptance: Script `scripts/ingest_bull_snort_csv.ts` is created and imports all necessary dependencies.
  - Verify: File exists and has correct imports.
  - Files: `/scripts/ingest_bull_snort_csv.ts`

- [ ] Task 2: Implement quote fetching and rolling mathematical calculations
  - Acceptance: Yahoo Finance quotes are processed, and ATR, relative volume, gaps, and location values are correctly calculated.
  - Verify: Clean logs output for test tickers.
  - Files: `/scripts/ingest_bull_snort_csv.ts`

- [ ] Task 3: Implement database batching and throttling queue
  - Acceptance: Fetched bars are written to the database with conflicts ignored or updated smoothly.
  - Verify: Database counts increase and linter/compiler checks compile successfully.
  - Files: `/scripts/ingest_bull_snort_csv.ts`
