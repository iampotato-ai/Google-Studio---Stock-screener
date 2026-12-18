# Implementation Plan: EP Real-time Price and Indicator Updates

## Tasks Breakdown

### 1. Optimize `fetchCurrentPrice` with TradingView Cache
- **Files**: `/server.ts`
- **Action**: Modify `fetchCurrentPrice(symbol: string)` to first call `getUniverseCached()` and see if a matching stock is available. If found, return its `close` price. This speeds up watchlist loading and ensures it instantly updates on refresh.

### 2. Enrich `/api/ep/today` with Real-time Metrics
- **Files**: `/server.ts`
- **Action**:
  - Update `/api/ep/today` to construct a complete map of live stock objects from `getUniverseCached()`.
  - In `listings` mapping, lookup each listing in the live map.
  - Dynamically calculate and inject:
    - `close`: live close price (replaces hardcoded `0`)
    - `gap_pct` / `gap`: live gap %
    - `price_change_pct`: live change %
    - `rel_volume` / `volume_surge`: live relative volume
    - `close_loc`: live close LOC calculated as `(close - low) / (high - low)` using live high, low, close.
  - Retain the static EP-specific scoring fields from the `epFeature` DB record (e.g. `ep_score`, `neglect_score`, `catalyst_score`, `repricing_score`, `confidence`, `ep_type`).

### 3. Append Today's Live Candle to Detail Modal Charts
- **Files**: `/server.ts`
- **Action**:
  - In `/api/ep/:symbol/detail`, check `getUniverseCached()` for the specified symbol.
  - Retrieve today's date using `getLatestTradingDateIST()`.
  - If a live stock object is found, append or update today's candle inside `detail.history` so that the frontend's Lightweight Charts renders real-time session tracking accurately.

### 4. Verification Checkpoints
- **Linter validation**: Run `npm run lint` or `lint_applet` to ensure there are no syntax or type checking errors.
- **Compilation verification**: Run `npm run build` or `compile_applet` to verify a successful production-ready build.
