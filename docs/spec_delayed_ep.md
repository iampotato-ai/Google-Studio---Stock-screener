# Spec: Delayed Episodic Pivot (EP)

## Objective
To document the architecture, criteria, and implementation plan for the **Delayed EP** screener type. A Delayed EP captures stocks that experience a powerful catalyst-driven repricing but do not exhibit the traditional massive opening gap (e.g., Gap > 4%). Instead, these stocks expand strongly intraday or over the following days as the market digests the catalyst, forming a base/pullback before a secondary momentum wave.

## EP Classification Criteria

To classify a stock as a **Delayed EP**, it must meet the following structural rules during the nightly screener scan:

### 1. Gap Constraint
- **Condition:** The opening gap must be relatively small.
- **Rule:** `gap_pct < 4.0` (and `gap_pct >= 0` to distinguish from Short EPs).
- **Reasoning:** Traditional EPs gap up massively (4% to 20%+). A delayed EP does not alert the broader market at the open, allowing institutions to accumulate throughout the day.

### 2. Intraday Expansion
- **Condition:** The stock surged intraday despite the small gap.
- **Rule:** `chg > 5.0%` (Day Change > 5%).
- **Rule (Close Location):** `close_loc >= 0.75` (Must close in the upper 25% of its daily range).
- **Reasoning:** Shows sustained intraday buying pressure rather than a morning spike that fades.

### 3. Catalyst Verification (Recent)
- **Condition:** The stock must have a verified catalyst (news, earnings, broker upgrade) from today or the previous 1–2 days.
- **Rule:** A `catalyst_score` representing a positive fundamental event (e.g., `catalyst_score > 60`) from recent corporate events.
- **Reasoning:** The move must be fundamentally driven, not just a technical bounce.

### 4. Volume & Momentum (Confirmation)
- **Condition:** Above average volume confirming the move.
- **Rule:** `relative_volume >= 2.0` (or 3.0 depending on strictness).

## Implementation in Code (`server.ts`)

Currently, EP types are assigned dynamically during the batch inference step in `server.ts`. To implement this, the logic would be updated as follows:

```typescript
// Proposed implementation in server.ts
let ep_type = "Growth EP"; // Default

const hasRecentCatalyst = (catalyst > 60); // Assuming catalyst score threshold for verified catalyst

if (gap_pct < 0 && chg < 0) {
    ep_type = "Short EP";
} else if (gap_pct >= 0 && gap_pct < 4.0 && chg > 5.0 && close_loc >= 0.75 && hasRecentCatalyst) {
    // 1. Gap < 4%
    // 2. Intraday Expansion > 5% and closed near highs
    // 3. Verified Catalyst
    ep_type = "Delayed EP";
} else if (s.relative_volume > 10) {
    ep_type = "Volume EP";
} else if (chg > 10) {
    ep_type = "Story EP";
}
```

## Post-Pivot Trading Strategy (What to Look For)

Once a stock is flagged as a Delayed EP, the trading strategy shifts from immediate breakout buying to secondary entry setups:

1. **Track Strong Earnings Moves:** Keep these Delayed EPs in an active watchlist. Monitor their resilience when the broader market dips. Stocks that ignore market weakness post-earnings are prime candidates.
2. **Look for a Base or Pullback:** Do not chase the first intraday expansion. Wait for 3-5 days of tight consolidation (High Tight Flag) or a logical pullback to an intraday support level or moving average (e.g., 10 EMA / 21 EMA).
3. **Watch Volume & Momentum:** The trigger for entry is a "second wave" of buying. Look for a volume dry-up during the pullback, followed by a volume spike as it crosses the high of the consolidation range. This secondary wave is often safer as the initial volatility has settled.
