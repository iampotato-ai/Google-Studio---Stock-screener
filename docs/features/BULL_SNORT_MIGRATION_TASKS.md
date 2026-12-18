# Tasks: Bull Snort Screener Migration

- [ ] Task 1: Add Bull Snort Mathematical Calculations
  - Acceptance: `scoreBaseAccumulation`, `computeBullSnortFinalScore`, and `runBullSnortComputation` are correct and handle edge cases gracefully.
  - Verify: Checked against the Python code logic.
  - Files: `/server.ts`

- [ ] Task 2: Implement Yahoo Finance Fallback Ingestor
  - Acceptance: `fetchAndSaveHistoricalBars` fetches 2 years, calculates indicators, and saves to `prisma.dailyBar`.
  - Verify: Compilation succeeds; DB schema matches.
  - Files: `/server.ts`

- [ ] Task 3: Replace Mock APIs with Live Calculation Logic
  - Acceptance: `/api/bull_snort/screen` reads params, retrieves DB/live bars, computes signals, sorts, and returns.
  - Verify: Compiles and returns real results.
  - Files: `/server.ts`
