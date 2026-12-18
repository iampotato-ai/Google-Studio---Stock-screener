# Tasks: EP Backtest Performance Optimization

- [ ] Task 1: Refactor `/api/ep/backtest` to Preload Daily Bars in Batches
  - **Description:** Implement unique symbol aggregation and batch chunk queries to load all historical daily bars for active candidate symbols into a map `symbolToBarsMap`.
  - **Acceptance:** All daily bars are preloaded in batches before entering the simulation loop.
  - **Verify:** Linter and compiler check.
  - **Files:** `/server.ts`

- [ ] Task 2: Re-implement Walk-Forward Simulation using In-Memory Array Slicing
  - **Description:** Replace the per-candidate sequential database calls with $O(1)$ lookups in `symbolToBarsMap`. Slice the array to create `priorBars` and `futureBars`.
  - **Acceptance:** The simulation loop runs 100% in-memory with zero nested queries.
  - **Verify:** Linter and compiler check.
  - **Files:** `/server.ts`

- [ ] Task 3: Populate `pricesMap` In-Memory and Clean Up Secondary Queries
  - **Description:** Remove the secondary `barsChunk` database query for close prices and build `pricesMap` directly from the preloaded `symbolToBarsMap`.
  - **Acceptance:** No redundant DB queries are executed after the simulation loop.
  - **Verify:** Run full compiler verification.
  - **Files:** `/server.ts`
