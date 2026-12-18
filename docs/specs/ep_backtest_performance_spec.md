# Spec: EP Backtest Performance Optimization

## Assumptions I'M MAKING
1. The backtest currently hangs because the walk-forward simulation runs two sequential, nested database queries (prior and future bars) for every candidate breakout.
2. Across the full 2,356 stock universe, there are thousands of candidates in the `EpFeature` table, resulting in tens of thousands of sequential database queries.
3. Loading all daily bars for all unique symbols involved in the candidates in batch chunk queries and executing the walk-forward trade management 100% in-memory will complete the backtest in seconds.
4. No frontend API changes are needed; the request/response payloads remain 100% identical.

---

## 1. Objective
Optimize the Episodic-Pivot (EP) Backtest Engine to execute instantly (under 3 seconds) for any volume of candidates across the 2,356 stock universe, preventing any browser timeouts or server hangs.

---

## 2. Reframed Success Criteria
- **Zero Sequential DB Queries in Simulation Loop:** No database queries are performed within the candidate walk-forward simulation loop.
- **Batch Data Loading:** Daily bars for all candidate symbols are pre-loaded in memory using highly efficient chunked queries (e.g., 50 symbols at a time) to prevent PostgreSQL connection timeouts.
- **In-Memory Slicing:** Chronological daily bars (both historical warmup and walk-forward future bars) are reconstructed in-memory using fast array slices.
- **Pre-computed Prices Map:** The close prices map for daily equity curve plotting is constructed directly from the already-loaded in-memory daily bars cache, eliminating the need for any secondary database lookups.
- **Identical Logic:** All simulation outcomes (entry prices, stop losses, trailing stops, exit dates, holding days, and final equity) remain mathematically and logical identical to the original implementation.

---

## 3. Tech Stack
- **Backend:** Node.js / TypeScript
- **Database:** Prisma ORM / PostgreSQL

---

## 4. Commands
```bash
# Compile and build the server
npm run build

# Run linter checks
npm run lint
```

---

## 5. Project Structure
- `/server.ts` → Contains the optimized `/api/ep/backtest` route.
- `/docs/specs/ep_backtest_performance_spec.md` → This specification document.

---

## 6. Code Style (In-Memory Simulation Pattern)
Instead of executing sequential queries, we chunk and resolve all bars before entering the loop:

```typescript
const uniqueSymbols = Array.from(new Set(candidates.map(c => c.symbol)));
const symbolToBarsMap: Record<string, any[]> = {};
const CHUNK_SIZE = 50;

for (let i = 0; i < uniqueSymbols.length; i += CHUNK_SIZE) {
  const chunk = uniqueSymbols.slice(i, i + CHUNK_SIZE);
  const bars = await prisma.dailyBar.findMany({
    where: { symbol: { in: chunk } },
    orderBy: { tradeDate: 'asc' }
  });
  for (const b of bars) {
    if (!symbolToBarsMap[b.symbol]) {
      symbolToBarsMap[b.symbol] = [];
    }
    symbolToBarsMap[b.symbol].push(b);
  }
}
```

---

## 7. Testing Strategy
- **API Response Check:** Run a backtest from the frontend UI or via API post, verifying that the backtest completes successfully and returns the exact same dashboard layout (summary, equity curve, trade list) in < 3 seconds.
- **Linter Check:** Run `npm run lint` to ensure typescript type safety.
- **Compiler Check:** Run `compile_applet` to verify compilation.

---

## 8. Boundaries
- **Always do:** Load daily bars in small chunks (e.g. 50 symbols) to avoid giant database responses or PostgreSQL connection timeouts.
- **Never do:** Put ANY database queries inside the `for (const cand of candidates)` loop.
