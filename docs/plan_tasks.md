# Plan & Tasks: Spec-Driven Application Fixes

## Implementation Plan

1. **Database Safeguards (Volume Clamping)**:
   - Identify all places in `server.ts` where historical bars are collected from Yahoo Finance and stored via `prisma.dailyBar.createMany`.
   - Update `volumes` parsing logic to clamp values to PostgreSQL `integer` range (`[0, 2147483647]`).
   
2. **AI Synthesis Performance (Model Upgrades)**:
   - Locate occurrences of `openai/gpt-oss-120b` in `server.ts`.
   - Update them to use `meta/llama-3.3-70b-instruct` (Primary) and fallback to `meta/llama-3.1-70b-instruct` (Secondary).
   - Enhance `callNvidiaNimWithRetry` to preserve and log the original NIM error when falling back, instead of silently showing only the Gemini circuit breaker message.

3. **Validation & verification**:
   - Run linter to ensure all code changes conform to TypeScript and compilation standards.
   - Run compilation command to verify build validity.

---

## Tasks

- [ ] Task 1: Clamp Volume to Safe 32-Bit Range in `server.ts`
  - Acceptance: All volume values stored in the database are between 0 and 2,147,483,647.
  - Verify: Check compile and lint.
  - Files: `server.ts`

- [ ] Task 2: Swap slow NIM model `openai/gpt-oss-120b` for `meta/llama-3.3-70b-instruct`
  - Acceptance: Primary AI logic uses Llama 3.3 70B instead of slow GPT-OSS.
  - Verify: Check compile and lint.
  - Files: `server.ts`

- [ ] Task 3: Improve circuit breaker error visibility in `callNvidiaNimWithRetry`
  - Acceptance: Original NIM errors are appended/disclosed in any thrown exceptions during backup transitions.
  - Verify: Check compile and lint.
  - Files: `server.ts`
