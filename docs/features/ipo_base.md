# Spec: IPO Base Pattern Implementation

## Objective
Implement the "IPO Base" breakout pattern detection into the momentum screener, specifically tailored for the IPO tab. This detects a young company's first proper base after listing according to the criteria defined by BananaPatterns.

## Tech Stack
- **Backend:** Python (Flask), NumPy
- **Existing Entry Point:** `app/utils/technical.py` -> `classify_technical_pattern`
- **Data available:** Daily historical OHLCV.

## Core Rules & Conditions
1. **Recently listed**: Stock must have less than 50 weeks (approx. 350 days) of trading history.
2. **First real base**: A consolidation lasting at least 3 weeks (15-21 trading days). The maximum depth (drawdown from peak to trough within the base) should not exceed 35%.
3. **Holding 50-day line**: Current price > 50-day SMA (if 50 trading days exist).
4. **The pivot**: The recent peak of the base. Price should be within 20% of this pivot prior to breakout.
5. **Breakout**: A daily close above the pivot on above-average volume.

## Commands
```bash
Test: pytest tests/unit/test_technical.py
Dev: python run.py
```

## Project Structure
- `app/utils/technical.py` -> Add logic to `classify_technical_pattern`.
- `tests/unit/test_technical.py` -> Add test cases for IPO Base detection.
- `app/services/ipo_service.py` -> (No changes needed if it uses `classify_technical_pattern`).

## Testing Strategy
- Unit tests validating the 5 rules.
- Test cases checking:
  - Valid IPO Base Setup (close near pivot, no breakout yet).
  - Valid IPO Base Breakout (close > pivot, volume expanding).
  - Rejections (Drawdown > 35%, history > 350 days).

## Boundaries
- Always: Ensure the existing patterns (HTF, VCP, Cup & Handle) are not broken.
- Ask first: Changes to `fetch_historical_prices`.
- Never: Hardcode exact calendar days, use trading days approximations instead (350 days -> 250 trading days for a year).

## Success Criteria
- The screener correctly tags stocks meeting the IPO Base criteria as "IPO Base Setup" or "IPO Base Breakout".
- The logic strictly evaluates length of history, depth of base (<=35%), and relation to SMA50.

## Open Questions
- BananaPatterns states "3+ weeks" for the base duration. I will translate this to >= 15 trading days.
- Should "first proper base" restrict to literally the *first* base since listing, or just *a* proper base forming within the first 50 weeks? I will assume any base fitting the 3-week length / <35% depth / <50-week history criteria qualifies as the "IPO base" to align with screener practicalities, favoring the most recent peak.
