# Spec: Mansfield Relative Strength & RS Blue Dot Signals

## Objective
Implement **Mansfield Relative Strength (MRS)** and **RS Blue Dot Leadership Signals** across MomentumScan (Flask API, Node server fallback, screener UI, MCS table, and interactive charts). 

This feature allows swing traders and position traders to identify true institutional market leaders—stocks whose relative strength breaks out to new 52-week highs *before* or *simultaneously* with price, flagging high-conviction accumulation phases (Stan Weinstein Stage 2 / Mark Minervini / William O'Neil leadership setups).

---

## Assumptions Made
1. **Benchmark Index**: Default benchmark for relative strength comparison is **Nifty MidSmallcap 400** (`NIFTY_MIDSMALL400` / `NSE:NIFTY_MIDSMALL400`), with fallback to `NIFTY 500` / `NIFTY 50` or market universe average price series if benchmark tick data is missing.
2. **Lookback Windows**:
   - Mansfield RS calculation uses a **50-day Simple Moving Average (SMA)** of the relative ratio `(Stock / Benchmark)` as standard base lookback.
   - **RS Blue Dot** triggers when:
     a) **52-Week RS High**: The stock's Relative Strength line `(Stock / Benchmark)` hits a new 52-week (or 252-trading-day / available history) high.
     b) **Positive Mansfield Momentum**: Mansfield RS value `MRS > 0` and sloping upwards over the last 5 days.
3. **User Experience**:
   - Visual **🔵 RS Blue Dot** pill badge on Screener, MCS, Watchlists, and Dashboard Leaderboards.
   - **Mansfield RS column** displaying numeric value (e.g. `+5.8%`) with color-coded positive (green) / negative (red) pills.
   - Dedicated **RS Blue Dot Quick-Filter** in the Screener and MCS views.
   - **Interactive Chart Indicator**: Mansfield RS indicator line plotted with Blue Dot markers on peak RS breakouts.

---

## Tech Stack
- **Backend Services**: Python 3.8+ (Flask, Pandas, NumPy, SQLAlchemy) in `app/services/` & `app/utils/technical.py`
- **Node / Server Proxy**: Express/TypeScript in `server.ts`
- **Frontend**: Vanilla JS (`static/js/app.js`), CSS (`static/css/style.css`), Jinja templates (`templates/index.html`), Lightweight Charts / TradingView widget.
- **Testing**: `pytest` for Python unit/integration tests, `npm run lint` for TypeScript compilation.

---

## Commands
```bash
# Run backend unit tests
pytest tests/unit/test_technical_indicators.py

# Run full test suite with coverage
pytest --cov=app

# Run linter / TypeScript compilation
npm run lint

# Start local app
python run.py  # or npm run dev
```

---

## Project Structure
```
app/
  utils/
    technical.py            → Mansfield RS and RS Blue Dot mathematical logic
  services/
    screener_service.py     → Integrate MRS and Blue Dot filter/scoring attributes
    scoring_service.py      → Include RS Blue Dot bonus in MCS Momentum Pillar
  api/v1/
    screener.py             → Return MRS and RS Blue Dot fields in JSON payloads
server.ts                   → Mirror API endpoint response schemas for standalone mode
static/
  js/
    app.js                  → UI rendering for Blue Dot badges, filters, chart overlay
  css/
    style.css               → Blue Dot pill, glow effects, badge styling
docs/
  specs/
    mansfield_rs_blue_dot_spec.md → This specification document
tests/
  unit/
    test_mansfield_rs.py    → Unit tests for MRS and Blue Dot algorithms
```

---

## Mathematical Definitions & Algorithms

### 1. Mansfield Relative Strength (MRS)
$$\text{Base RS}_t = \frac{\text{Price}_{\text{stock}, t}}{\text{Price}_{\text{benchmark}, t}}$$

$$\text{SMA\_RS}_t = \frac{1}{N} \sum_{i=0}^{N-1} \text{Base RS}_{t-i} \quad (N = 50 \text{ days})$$

$$\text{Mansfield RS}_t = \left( \frac{\text{Base RS}_t}{\text{SMA\_RS}_t} - 1 \right) \times 100$$

*   `MRS > 0`: Stock is currently outperforming its 50-day relative baseline vs benchmark.
*   `MRS < 0`: Stock is underperforming its 50-day relative baseline vs benchmark.

### 2. RS Blue Dot Signal
A stock receives an **RS Blue Dot** boolean flag (`rs_blue_dot = True`) on date $t$ if:
1.  **RS New High**: $\text{Base RS}_t \ge \max_{i=1..252} (\text{Base RS}_{t-i})$ (hitting a 52-week or historical high in relative strength).
2.  **Mansfield RS Expansion**: $\text{Mansfield RS}_t > 0$ and $\text{Mansfield RS}_t \ge \text{Mansfield RS}_{t-5}$.
3.  **Price Leadership**: Stock price is within 15% of its own 52-week high (ensuring it is in a healthy uptrend or late consolidation, not a dead cat bounce).

---

## Code Style & Snippet Example

```python
import numpy as np
import pandas as pd

def calculate_mansfield_rs(stock_prices: pd.Series, benchmark_prices: pd.Series, window: int = 50) -> pd.Series:
    """Calculates Mansfield Relative Strength zero-lag percentage ratio."""
    base_rs = stock_prices / benchmark_prices
    sma_base_rs = base_rs.rolling(window=window, min_periods=10).mean()
    mansfield_rs = ((base_rs / sma_base_rs) - 1.0) * 100.0
    return mansfield_rs.fillna(0.0)

def detect_rs_blue_dots(stock_prices: pd.Series, benchmark_prices: pd.Series, lookback_high: int = 252) -> pd.Series:
    """Detects RS Blue Dot leadership signals (RS New 52-Week High + Positive Mansfield)."""
    base_rs = stock_prices / benchmark_prices
    mrs = calculate_mansfield_rs(stock_prices, benchmark_prices)
    
    # Rolling 52-week max of base RS excluding current bar
    rolling_rs_high = base_rs.shift(1).rolling(window=lookback_high, min_periods=20).max()
    
    # 52-week price high
    rolling_price_high = stock_prices.shift(1).rolling(window=lookback_high, min_periods=20).max()
    within_15pct_high = stock_prices >= (rolling_price_high * 0.85)
    
    is_rs_new_high = base_rs >= rolling_rs_high
    is_mrs_positive = mrs > 0
    
    blue_dots = is_rs_new_high & is_mrs_positive & within_15pct_high
    return blue_dots
```

---

## UI Components & Integration

1. **Dashboard Leaderboard**:
   - **"RS Blue Dot Leaders" Card** showcasing top 5 market leaders with active RS Blue Dot signals, MRS values, and sector labels.
2. **Screener & MCS View**:
   - **Filter Chip / Button**: `[ 🔵 RS Blue Dot Only ]` filter button to instantly isolate market leaders.
   - **Columns**: 
     - `Mansfield RS` (Numeric with color scale badge)
     - `RS Blue Dot` (Badge `🔵 RS Leader`)
3. **Chart Integration**:
   - In detail drawer / chart modal, display Mansfield RS trend and Blue Dot callout markers.

---

## Testing Strategy
- **Unit Tests**: Test `calculate_mansfield_rs` and `detect_rs_blue_dots` against synthetic price series (outperforming stock vs benchmark, underperforming stock, RS new high before price new high).
- **Service Integration Tests**: Verify `/api/v1/screener` and `/api/v1/scores` endpoints return `mansfield_rs` and `rs_blue_dot` fields correctly.
- **E2E / UI Tests**: Confirm `RS Blue Dot` filter button filters table rows correctly and renders badges cleanly.

---

## Boundaries
- **Always**:
  - Keep calculations efficient using vectorized pandas / numpy operations.
  - Fallback gracefully to universe relative ranking if benchmark series has missing dates.
  - Ensure zero division protection when benchmark prices are 0 or missing.
- **Ask First**:
  - Changing default lookback window (50-day SMA vs 252-day SMA) for Mansfield RS.
  - Modifying existing database schema tables unless adding nullable columns.
- **Never**:
  - Block API response rendering if benchmark data fetch fails.
  - Display raw unformatted floating point values (e.g. `5.8192381293` instead of `+5.8%`).

---

## Success Criteria
1. **Accurate Calculation**: `mansfield_rs` (float) and `rs_blue_dot` (boolean) correctly calculated for stock dataset vs benchmark index.
2. **API Completeness**: Endpoints `/api/v1/screener`, `/api/v1/scores`, `/api/v1/score/*` return `mansfield_rs` and `rs_blue_dot` properties.
3. **UI Filters & Badges**:
   - Visual `🔵 RS Blue Dot` badge displayed next to stock symbols in Screener, MCS, Watchlist, and Leaderboards.
   - Active `[ 🔵 RS Blue Dot ]` filter button in Screener and MCS view that filters down to true market leaders.
   - Mansfield RS column rendered with green/red pill backgrounds.
4. **Passing Test Suite**: `pytest` unit tests pass with zero regressions.

---

## Open Questions
- None. Requirements and mathematical formulas for Mansfield Relative Strength & Blue Dot signals are fully concrete and standardized.
