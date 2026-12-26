/**
 * MomentumScan — Unified Hover Intelligence & Institutional Glossary Engine
 * Single high-precision floating tooltip system across all 12 workspaces, metrics,
 * table headers, badges, chart overlays, and toolbar buttons.
 * Modes: 'rich' (meaning + formula + signal) | 'compact' (crisp 1-line) | 'off' (silent)
 */
(function (global) {
  'use strict';

  if (global.HoverIntelligence && global.HoverIntelligence._initialized) return;

  var STORAGE_KEY = 'ms_hover_tips_mode';
  var VALID_MODES = ['rich', 'compact', 'off'];
  var COLD_DELAY_MS = 160;
  var WARM_DELAY_MS = 50;
  var WARM_WINDOW_MS = 450;

  // ── 1. INSTITUTIONAL NSE GLOSSARY REGISTRY (140+ Curated Entries) ──
  var GLOSSARY = {
    // ── App Shell & Navigation Workspaces ──
    nav_dashboard: {
      title: 'Market Dashboard & Breadth',
      category: 'Workspace · Market Pulse',
      meaning: 'Macro NSE health command center tracking advance/decline internals, moving-average participation, 52W highs/lows, and sector leadership.',
      signal: 'Check regime here first before sizing new swing positions.',
      tone: 'neutral'
    },
    nav_rrg: {
      title: 'Relative Rotation Graph (RRG)',
      category: 'Workspace · Market Pulse',
      meaning: 'Tracks clockwise capital rotation of NSE sectors and stocks across Leading, Weakening, Lagging, and Improving quadrants plus Cap-Tier Money Flow.',
      formula: 'X: JdK RS-Ratio (100 baseline) · Y: JdK RS-Momentum (100 baseline)',
      signal: 'Focus on Improving → Leading northeast crossings for early leadership.',
      tone: 'bullish'
    },
    nav_newsdesk: {
      title: 'NSE Catalyst Newsdesk',
      category: 'Workspace · Market Pulse',
      meaning: 'Live aggregator across 30+ Indian financial feeds with entity matching, earnings alerts, and catalyst sentiment scoring.',
      signal: 'Cross-reference high-impact dispatches with EP and volume surges.',
      tone: 'neutral'
    },
    nav_screener: {
      title: 'Master Momentum Screener',
      category: 'Workspace · Alpha Setups',
      meaning: 'Full NSE momentum scanner with Relative Strength, ADR%, VCP tightness, moving-average structure, and multi-timeframe performance filters.',
      signal: 'Isolate high-RS leaders consolidating tightly near 10/21/50 EMAs.',
      tone: 'bullish'
    },
    nav_bull_snort: {
      title: 'Bull Snort Engine',
      category: 'Workspace · Alpha Setups',
      meaning: 'Detects institutional accumulation surges occurring right around the 200-DMA where heavy delivery volume signals Stage 1 → Stage 2 transitions.',
      formula: 'Price near 200-DMA + Volume Surge ≥ 2.0× + Elevated Delivery %',
      signal: 'Early-stage turnaround setups with tight downside invalidation.',
      tone: 'bullish'
    },
    nav_mcs: {
      title: 'MCS™ Momentum Composite Score',
      category: 'Workspace · Alpha Setups',
      meaning: 'Proprietary multi-factor momentum ranking combining 1M/3M/6M/12M risk-adjusted returns, trend smoothness, and relative strength.',
      formula: 'Weighted composite normalized 0–100 across NSE universe',
      signal: 'Top-decile MCS™ names (≥ 80) historically lead sustained uptrends.',
      tone: 'bullish'
    },
    nav_myb: {
      title: 'Multiyear Breakout (MYB) Engine',
      category: 'Workspace · Alpha Setups',
      meaning: 'Scans NSE equities breaking out of 2-year to all-time overhead supply bases on institutional volume expansion.',
      formula: 'Close near/above 2Y–5Y high + RVOL expansion + Stage 2 MA stack',
      signal: 'Zero overhead resistance allows multi-month trend expansion.',
      tone: 'bullish'
    },
    nav_ep: {
      title: 'Episodic Pivot (EP) Screener',
      category: 'Workspace · Alpha Setups',
      meaning: 'Identifies earnings and fundamental shock gaps backed by massive institutional repricing volume (Qullamaggie / Pradeep Bonde methodology).',
      formula: 'Neglect + Catalyst Surprise + Gap/Repricing + High RVOL',
      signal: 'Highest-convexity catalyst entries; manage risk off Opening Range Low.',
      tone: 'bullish'
    },
    nav_ipo: {
      title: 'IPO Momentum Scanner',
      category: 'Workspace · Alpha Setups',
      meaning: 'Tracks NSE stocks listed in the last 18 months for IPO bases, ATH breakouts, 21-EMA support, and upcoming institutional lock-in expiry cliffs.',
      signal: 'Prioritize HOT-phase IPOs breaking clean bases with no imminent lock-in cliff.',
      tone: 'caution'
    },
    nav_intraday: {
      title: 'Intraday Pro Terminal',
      category: 'Workspace · Execution',
      meaning: 'Live NSE session cockpit tracking Opening Range Breakouts (ORB), VWAP distance, Gap & Go movers, and real-time RVOL run-rate.',
      signal: 'Target Gap & Go leaders holding above VWAP with RVOL ≥ 1.5×.',
      tone: 'bullish'
    },
    nav_charts: {
      title: 'MomentumCharts Pro',
      category: 'Workspace · Execution',
      meaning: 'Institutional charting suite with Enhanced Volume signatures, Mansfield RS-NH markers, Earnings/Split rail, ATR extension HUD, Bar Replay, and 1R sizing.',
      signal: 'Press / for indicators, F for fullscreen, and Alt+L for Long Risk Box.',
      tone: 'neutral'
    },
    nav_watchlist: {
      title: 'Watchlist & Trade Journal',
      category: 'Workspace · Execution',
      meaning: 'Organizes curated NSE focus lists alongside an R-Multiple trade journal tracking expectancy, win rate, portfolio heat, and equity curve.',
      signal: 'Review closed-trade R-expectancy weekly to refine setup selection.',
      tone: 'neutral'
    },

    // ── Topbar & Shell Controls ──
    shell_chart_mode: {
      title: 'Adaptive Chart Routing',
      category: 'Shell · Mode',
      meaning: 'Automatically switches between In-App Live charting during NSE cash hours and TradingView External routing when the market is closed.',
      formula: 'NSE Cash Session: Mon–Fri 09:15–15:30 IST',
      signal: 'You can always open MomentumCharts Pro directly from the left rail.',
      tone: 'neutral'
    },
    shell_session_health: {
      title: 'Market Session & Feed Health',
      category: 'Shell · Telemetry',
      meaning: 'Displays live NSE market state (Live / Pre-Open / Closed), last data sync timestamp, and Exchange MCP connectivity.',
      signal: 'Click to inspect exact feed sync times and EOD status.',
      tone: 'neutral'
    },
    shell_notifications: {
      title: 'Live Notifications Stack',
      category: 'Shell · Alerts',
      meaning: 'Central stack for triggered price alerts, scan completion notices, and session updates.',
      signal: 'Click to expand, inspect, or clear active notifications.',
      tone: 'neutral'
    },
    shell_cmd_palette: {
      title: 'Universal Command Palette',
      category: 'Shell · Navigation',
      meaning: 'Instantly search any NSE ticker to open its chart/inspector, or jump directly to any workspace without touching the mouse.',
      shortcut: '⌘K',
      tone: 'neutral'
    },
    shell_theme: {
      title: 'Surface Theme Presets',
      category: 'Shell · Appearance',
      meaning: 'Switch between 5 calibrated 60-30-10 dark terminal palettes engineered for long screen sessions.',
      signal: 'Hover cards, charts, and indicators adapt automatically.',
      tone: 'neutral'
    },
    shell_inspector: {
      title: 'Non-Blocking Stock Inspector',
      category: 'Shell · Deep Dive',
      meaning: 'Opens a slide-over dossier showing technical structure, quarterly fundamentals, RS profile, and quick watchlist actions without leaving your view.',
      shortcut: 'I',
      tone: 'neutral'
    },
    shell_rail_collapse: {
      title: 'Toggle Navigation Rail',
      category: 'Shell · Layout',
      meaning: 'Collapses the left workspace rail into a slim icon bar to maximize horizontal room for charts and wide data tables.',
      shortcut: '[',
      tone: 'neutral'
    },
    shell_tips_toggle: {
      title: 'Hover Intelligence Mode',
      category: 'Shell · Preferences',
      meaning: 'Cycles app-wide hover guidance between Rich Cards (meaning + formula + signal), Compact 1-line tips, and Off.',
      formula: 'Rich → Compact → Off (saved locally)',
      signal: 'Click anytime to dial down guidance once metrics feel second nature.',
      tone: 'neutral'
    },

    // ── Dashboard & Market Breadth ──
    breadth_adv_dec: {
      title: 'Advance / Decline Breadth',
      category: 'Market Breadth',
      meaning: 'Compares the number of NSE stocks closing green versus red today across the tracked liquid universe.',
      formula: 'A/D Ratio = Advancing Stocks ÷ Declining Stocks',
      signal: 'A/D ≥ 2.0 confirms broad institutional buying; < 0.5 warns of distribution.',
      tone: 'bullish'
    },
    breadth_ma_21_50: {
      title: 'Stocks Above 21D / 50D MA',
      category: 'Market Breadth',
      meaning: 'Percentage of NSE stocks trading above their 21-day (short-term swing) and 50-day (intermediate trend) moving averages.',
      formula: '(Close > EMA21 or SMA50) ÷ Total Universe × 100',
      signal: '20%–40% rising = fresh thrust; > 80% = overbought caution; < 20% = washout.',
      tone: 'neutral'
    },
    breadth_ma_200: {
      title: 'Stocks Above 200D MA',
      category: 'Market Breadth',
      meaning: 'Measures long-term secular bull market participation across NSE equities.',
      formula: '(Close > SMA200) ÷ Total Universe × 100',
      signal: 'Above 55% supports aggressive swing sizing; below 35% signals bear regime.',
      tone: 'neutral'
    },
    breadth_52w_hl: {
      title: '52-Week Highs vs Lows',
      category: 'Market Breadth',
      meaning: 'Counts stocks making fresh 52-week highs against new 52-week lows, plus how many sit within 5% of their annual peak.',
      formula: 'Net New Highs = 52W Highs − 52W Lows',
      signal: 'Expanding net highs confirm healthy breakout follow-through.',
      tone: 'bullish'
    },
    breadth_5d_regime: {
      title: '5-Day Regime & Scan Hit Rate',
      category: 'Market Breadth',
      meaning: 'Tracks the 5-session momentum regime trajectory alongside the percentage of stocks passing active momentum filters.',
      signal: 'Rising hit rate indicates constructive setups are multiplying.',
      tone: 'neutral'
    },
    fear_greed: {
      title: 'Market Sentiment & Regime Index',
      category: 'Market Breadth',
      meaning: 'Composite gauge blending breadth participation, volatility, momentum thrusts, and new-high expansion into a 0–100 posture.',
      signal: 'Extreme Fear often precedes violent snapbacks; Extreme Greed warrants tighter stops.',
      tone: 'caution'
    },

    // ── RRG Rotation & Money Flow Matrix ──
    rrg_regime: {
      title: 'Market Rotation Regime',
      category: 'RRG · Macro Posture',
      meaning: 'Measures the balance of NSE sectors/stocks positioned in Leading + Improving quadrants versus Lagging + Weakening.',
      formula: 'Bullish Breadth = (Leading + Improving) ÷ Total Tracked',
      signal: 'Bullish rotation regimes yield stronger breakout follow-through.',
      tone: 'bullish'
    },
    rrg_sweetspots: {
      title: 'Sweet-Spot Breakouts (0°–90°)',
      category: 'RRG · Rotation Vector',
      meaning: 'Sectors or stocks travelling strictly northeast (rising RS-Ratio AND rising RS-Momentum) from Improving into Leading.',
      formula: 'Vector Heading ∈ [0°, 90°] with positive ΔRS-Ratio & ΔRS-Mom',
      signal: 'Prime institutional rotation zone before moves become crowded.',
      tone: 'bullish'
    },
    rrg_fastest: {
      title: 'Fastest Accelerating Leader',
      category: 'RRG · Vector Velocity',
      meaning: 'The sector or stock exhibiting the highest rotational vector speed across the latest RRG bar.',
      formula: 'Velocity = √(ΔRS-Ratio² + ΔRS-Momentum²)',
      signal: 'Flags where institutional capital is rotating most aggressively right now.',
      tone: 'bullish'
    },
    rrg_crossings: {
      title: 'Fresh Quadrant Crossings',
      category: 'RRG · Transitions',
      meaning: 'Entities that crossed either the 100 RS-Ratio or 100 RS-Momentum axis on the most recent bar.',
      signal: 'Click to inspect exact Improving → Leading upgrades in the deck below.',
      tone: 'bullish'
    },
    rrg_convergence: {
      title: 'Alpha Convergence Count',
      category: 'RRG · Multi-Engine',
      meaning: 'Stocks sitting inside bullish RRG quadrants that simultaneously trigger EP or Bull Snort setups.',
      formula: '(Leading ∪ Improving) ∩ (EP ∪ Bull Snort)',
      signal: 'Highest-conviction setups where sector tailwind aligns with stock catalyst.',
      tone: 'bullish'
    },
    rrg_benchmark: {
      title: 'RRG Relative Benchmark',
      category: 'RRG · Control',
      meaning: 'Reference index used to compute Relative Strength Ratio and Momentum (Nifty 50, Nifty 500, Midcap, or Parent Sector).',
      formula: 'RS Line = (Asset Close ÷ Benchmark Close) × 100',
      signal: 'Use Parent Sector in Stocks mode to spot the #1 leader inside a hot sector.',
      tone: 'neutral'
    },
    rrg_jdk_ratio: {
      title: 'JdK RS-Ratio',
      category: 'RRG · Horizontal Axis',
      meaning: 'Smoothed, normalized measure of long-term relative trend strength versus the selected benchmark, centered at 100.',
      formula: '100 + ((RS_10EMA − RS_Mean) ÷ RS_StdDev) × 10',
      signal: 'Above 100 = outperforming benchmark; below 100 = underperforming.',
      tone: 'neutral'
    },
    rrg_jdk_mom: {
      title: 'JdK RS-Momentum',
      category: 'RRG · Vertical Axis',
      meaning: 'Rate-of-change of the JdK RS-Ratio, acting as a leading indicator of upcoming turns in relative performance.',
      formula: '100 + ((Ratio_ROC − Mean) ÷ StdDev) × 10',
      signal: 'Crossing above 100 signals relative strength is accelerating upward.',
      tone: 'bullish'
    },
    rrg_quad_leading: {
      title: 'Leading Quadrant',
      category: 'RRG · Quadrant',
      meaning: 'Strong relative uptrend paired with positive relative momentum (RS-Ratio > 100, RS-Momentum > 100).',
      signal: 'Core leadership zone — hold winners and buy tight pullbacks.',
      tone: 'bullish'
    },
    rrg_quad_weakening: {
      title: 'Weakening Quadrant',
      category: 'RRG · Quadrant',
      meaning: 'Still outperforming the benchmark overall, but relative momentum has rolled over (RS-Ratio > 100, RS-Momentum < 100).',
      signal: 'Watch for base digestion or tighten trailing stops on extended names.',
      tone: 'caution'
    },
    rrg_quad_lagging: {
      title: 'Lagging Quadrant',
      category: 'RRG · Quadrant',
      meaning: 'Underperforming the benchmark with negative relative momentum (RS-Ratio < 100, RS-Momentum < 100).',
      signal: 'Avoid fresh longs until momentum hooks upward into Improving.',
      tone: 'warning'
    },
    rrg_quad_improving: {
      title: 'Improving Quadrant',
      category: 'RRG · Quadrant',
      meaning: 'Still below 100 on long-term RS-Ratio, but relative momentum has turned positive (RS-Ratio < 100, RS-Momentum > 100).',
      signal: 'Early rotation watchlist — prime candidates for next cycle leadership.',
      tone: 'bullish'
    },
    mf_points: {
      title: 'Money Flow Composite Score (0–24)',
      category: 'Money Flow Matrix',
      meaning: '24-point leadership tally summing relative rank points across 6 capital-flow, return, breadth, and share metrics.',
      formula: '6 Signals × (0–4 Rank Points per Cap Tier / Sector)',
      signal: 'Highest score flags where institutional rupee turnover is concentrating.',
      tone: 'bullish'
    },
    mf_net_20d: {
      title: 'Net Money Flow (20 Days)',
      category: 'Money Flow Matrix',
      meaning: '20-session balance of rupee turnover occurring on up-closes versus down-closes across constituent stocks.',
      formula: '(Σ Up-Day Turnover − Σ Down-Day Turnover) ÷ Total 20D Turnover',
      signal: 'Sustained positive 20D flow confirms institutional accumulation.',
      tone: 'bullish'
    },
    mf_net_5d: {
      title: 'Net Money Flow (5 Days)',
      category: 'Money Flow Matrix',
      meaning: 'Short-term 1-week pulse of net up-day vs down-day rupee turnover to catch early rotational shifts before 20D turns.',
      formula: '(Σ 5D Up Turnover − Σ 5D Down Turnover) ÷ Total 5D Turnover',
      signal: 'Strong 5D spike in a non-leading tier warns of an emerging rotation.',
      tone: 'bullish'
    },
    mf_ret_1m: {
      title: '1-Month Equal-Weighted Return',
      category: 'Money Flow Matrix',
      meaning: 'Median/mean 21-session price return across all liquid constituents in this cap tier or NSE sector.',
      signal: 'Confirms whether positive money flow is translating into price progress.',
      tone: 'neutral'
    },
    mf_ret_1w: {
      title: '1-Week Return',
      category: 'Money Flow Matrix',
      meaning: '5-session price momentum across constituents to separate active thrusts from stale monthly gains.',
      signal: 'Positive 1W + positive 5D Net Flow = immediate tactical tailwind.',
      tone: 'bullish'
    },
    mf_above_20dma: {
      title: 'Above 20-Day Average Breadth',
      category: 'Money Flow Matrix',
      meaning: 'Percentage of stocks in this cap tier or sector currently trading above their 20-day moving average.',
      formula: '(Constituents with Close > 20-DMA) ÷ Active Constituents × 100',
      signal: 'Above 60% shows broad participation rather than a 1–2 mega-cap distortion.',
      tone: 'bullish'
    },
    mf_share_delta: {
      title: 'Turnover Share Shift',
      category: 'Money Flow Matrix',
      meaning: 'Change in this group’s share of total NSE daily rupee volume over the past 5–20 sessions.',
      signal: 'Rising share of total market rupee volume signals active institutional sponsorship.',
      tone: 'bullish'
    },

    // ── MomentumCharts Pro (Including Newly Added Institutional Upgrades) ──
    mc_rs_nh: {
      title: 'RS New High Before Price (RS-NH)',
      category: 'Chart · Institutional Leader',
      meaning: 'The stock’s Relative Strength line hit a fresh 52-week high while price is still consolidating at least 2% below its 52W peak.',
      formula: 'RS Ratio = 252-Bar High AND Close ≤ 98% of 52W Price High',
      signal: 'Classic O’Neil / Minervini institutional accumulation cue during pullbacks.',
      tone: 'bullish'
    },
    mc_earnings_warn: {
      title: 'Upcoming Earnings Countdown',
      category: 'Chart · Event Risk',
      meaning: 'Alerts you when quarterly results are scheduled soon—escalating to urgent warning within 3 days to prevent accidental overnight gap risk.',
      formula: 'Days to Next Earnings ≤ 3d (Urgent) · ≤ 14d (Watch)',
      signal: 'Avoid sizing fresh swing entries right into unhedged earnings announcements.',
      tone: 'warning'
    },
    mc_strong_start: {
      title: 'Strong Start Score (0–3)',
      category: 'Chart · Opening Drive',
      meaning: 'Evaluates opening-session strength across gap/drive momentum, relative volume run-rate, and close-near-high posture.',
      formula: '3 Institutional Intraday Criteria (0–3 Score)',
      signal: '3/3 indicates strong day-one institutional demand off the open.',
      tone: 'bullish'
    },
    mc_rs_rating: {
      title: 'Relative Strength (RS) Rating',
      category: 'Chart · Leadership',
      meaning: 'Percentile rank (1–99) measuring this stock’s weighted 12-month price performance against all tracked NSE stocks.',
      formula: '0.4×3M + 0.2×6M + 0.2×9M + 0.2×12M Percentile Rank',
      signal: 'True market leaders typically carry RS ≥ 80 before breaking out.',
      tone: 'bullish'
    },
    mc_vol_hve: {
      title: 'Highest Volume Ever (HVE)',
      category: 'Volume Signature',
      meaning: 'This session recorded the single highest trading volume in the stock’s entire loaded chart history.',
      formula: 'Session Volume = All-Time Max Loaded Volume (Purple Bar)',
      signal: 'Major institutional footprint—frequently marks Episodic Pivots or secular regime shifts.',
      tone: 'bullish'
    },
    mc_vol_hv1: {
      title: 'Highest Volume in 1 Year (HV1)',
      category: 'Volume Signature',
      meaning: 'Highest trading volume recorded over the past 252 trading sessions (1 full year).',
      formula: 'Session Volume = Max(Prior 252 Sessions) (Indigo Bar)',
      signal: 'Confirms decisive institutional demand on breakouts or earnings gaps.',
      tone: 'bullish'
    },
    mc_vol_pp: {
      title: 'Pocket Pivot (PP)',
      category: 'Volume Signature',
      meaning: 'Early institutional buying signature occurring inside a base before the classic breakout pivot.',
      formula: 'Up-Day Close AND Vol > max(Down-Day Vol in prior 10 sessions)',
      signal: 'Actionable early entry signal when bouncing cleanly off 10/21/50 EMA.',
      tone: 'bullish'
    },
    mc_vol_vdu: {
      title: 'Volume Dry-Up (VDU)',
      category: 'Volume Signature',
      meaning: 'Supply exhaustion bar showing the lowest volume in 10+ sessions during a tight, low-volatility pullback.',
      formula: 'Lowest 10D Vol + Vol < 60% of 50D MA + Tight Bar Range (Amber)',
      signal: 'Indicates sellers have vanished; watch closely for an upward pivot trigger.',
      tone: 'caution'
    },
    mc_vol_proj: {
      title: 'Intraday Projected Volume',
      category: 'Volume Signature · Live',
      meaning: 'Estimates full-day EOD volume during live NSE hours using a U-shaped intraday participation curve (heavy open/close, quieter midday).',
      formula: 'Projected Vol = Live Vol ÷ U-Curve Elapsed NSE Session Fraction',
      signal: 'Translucent ghost bar lets you spot 2×+ institutional volume days by 10:00 AM.',
      tone: 'bullish'
    },
    mc_vol_rvol50: {
      title: 'Volume vs 50-Day MA',
      category: 'Volume Signature',
      meaning: 'Ratio of current bar volume to its 50-day Simple Moving Average (plotted directly over the bottom volume overlay).',
      formula: 'Vol Multiple = Bar Volume ÷ 50-Day Volume SMA',
      signal: 'Breakouts above 1.5×–2.0× 50D MA carry far higher institutional follow-through.',
      tone: 'neutral'
    },
    mc_ext_hud: {
      title: 'ATR & EMA Extension Meter',
      category: 'Chart · Risk Telemetry',
      meaning: 'Measures how stretched current price is from the 21-EMA and 50-EMA in multiples of daily ATR(14), preventing late chasing.',
      formula: '21E Ext = (Close − EMA21) ÷ Daily ATR(14)',
      signal: '≤ 2.0× ATR = Actionable · 2–4× = Extended · > 4× = Overextended (avoid chasing).',
      tone: 'caution'
    },
    mc_indicators: {
      title: 'Indicators & Institutional Overlays',
      category: 'Chart · Control',
      meaning: 'Toggle EMAs, Enhanced Volume (50D MA + PP/VDU/HVE/Ghost Bar), Mansfield RS-NH, Earnings/Split Rail, ATR Extension HUD, VPVR, and oscillators.',
      shortcut: '/',
      tone: 'neutral'
    },
    mc_templates: {
      title: 'Chart Indicator Templates',
      category: 'Chart · Control',
      meaning: 'Switch instantly between curated setups (Momentum Pro, Qullamaggie Swing, VCP/Minervini, Clean Price Action) or save your own preset.',
      tone: 'neutral'
    },
    mc_avwap: {
      title: 'Anchored VWAP (AVWAP)',
      category: 'Chart · Overlay',
      meaning: 'Volume-Weighted Average Price anchored from any key swing low, earnings gap, or IPO date to track average institutional cost basis.',
      shortcut: 'Alt+A',
      signal: 'Institutional buyers frequently defend anchored VWAP from major earnings gaps.',
      tone: 'bullish'
    },
    mc_replay: {
      title: 'Bar Replay Simulator',
      category: 'Chart · Practice',
      meaning: 'Cuts the chart at any historical bar and steps forward candle-by-candle without future look-ahead (hiding upcoming earnings & future data).',
      signal: 'Practice breakout timing and stop placement with zero hindsight bias.',
      tone: 'neutral'
    },
    mc_layout: {
      title: 'Multi-Chart Split Layouts',
      category: 'Chart · Layout',
      meaning: 'View 2, 3, or 4 synchronized timeframes (e.g., Daily + Weekly + 15m) side-by-side with linked crosshair and symbol switching.',
      tone: 'neutral'
    },
    mc_compare: {
      title: 'Compare Symbol Overlay',
      category: 'Chart · Overlay',
      meaning: 'Overlays NIFTY 50, any NSE Sector Index, or peer stock normalized in % return to inspect visual relative performance.',
      tone: 'neutral'
    },
    mc_fullscreen: {
      title: 'Fullscreen Terminal Mode',
      category: 'Chart · Layout',
      meaning: 'Expands MomentumCharts Pro to fill 100% of the viewport while keeping the top toolbar, drawing rail, and HUD accessible.',
      shortcut: 'F',
      signal: 'Press F or Esc anytime to exit fullscreen.',
      tone: 'neutral'
    },
    mc_snapshot: {
      title: 'Capture Chart Snapshot',
      category: 'Chart · Export',
      meaning: 'Exports a clean PNG image of your active chart including overlays, drawings, and legend for your trade journal.',
      shortcut: 'Ctrl+Alt+S',
      tone: 'neutral'
    },

    // ── Master Screener, EP, Bull Snort, MCS, MYB, IPO, Intraday & Journal Columns ──
    col_symbol: {
      title: 'NSE Ticker & Company',
      category: 'Column · Identity',
      meaning: 'NSE equity symbol with sector context. Click any row to open the Stock Inspector or launch MomentumCharts Pro.',
      tone: 'neutral'
    },
    col_ltp: {
      title: 'Last Traded Price (LTP)',
      category: 'Column · Price',
      meaning: 'Most recent traded price in ₹ (live during NSE hours, official EOD closing price after 15:30 IST).',
      tone: 'neutral'
    },
    col_chg: {
      title: 'Session Change %',
      category: 'Column · Price',
      meaning: 'Percentage move from the previous session’s official closing price.',
      formula: '((LTP − Prev Close) ÷ Prev Close) × 100',
      tone: 'neutral'
    },
    col_rs: {
      title: 'Relative Strength (RS)',
      category: 'Metric · Leadership',
      meaning: '1–99 percentile ranking of weighted 3M–12M performance versus the full NSE universe.',
      formula: '0.4×3M + 0.2×6M + 0.2×9M + 0.2×12M Rank',
      signal: 'RS ≥ 80 isolates top-quintile institutional market leaders.',
      tone: 'bullish'
    },
    col_adr: {
      title: 'Average Daily Range (ADR%)',
      category: 'Metric · Volatility',
      meaning: '20-day average daily percentage swing from intraday low to intraday high—measuring how fast a stock moves.',
      formula: 'SMA20((High − Low) ÷ Low × 100)',
      signal: 'Swing momentum leaders typically carry ADR% between 3.5% and 8.0%.',
      tone: 'neutral'
    },
    col_atr: {
      title: 'Average True Range (ATR 14)',
      category: 'Metric · Volatility',
      meaning: '14-period Wilder volatility measure capturing both intraday range and overnight gaps.',
      formula: 'Wilder EMA14 of max(H−L, |H−PrevC|, |L−PrevC|)',
      signal: 'Used for volatility-adjusted stops and EMA extension multiples.',
      tone: 'neutral'
    },
    col_rvol: {
      title: 'Relative Volume (RVOL)',
      category: 'Metric · Volume',
      meaning: 'Current session volume divided by the stock’s normal average daily volume (20D/50D baseline).',
      formula: 'RVOL = Session Volume ÷ Average Volume',
      signal: 'RVOL ≥ 1.5× confirms institutional participation; ≥ 2.5× marks major demand.',
      tone: 'bullish'
    },
    col_gap: {
      title: 'Opening Gap %',
      category: 'Metric · Price Action',
      meaning: 'Percentage jump or drop between the previous day’s close and today’s opening print.',
      formula: '((Open − Prev Close) ÷ Prev Close) × 100',
      signal: 'Gaps ≥ +4% on heavy volume often initiate Episodic Pivots.',
      tone: 'bullish'
    },
    col_vwap: {
      title: 'Distance from VWAP',
      category: 'Intraday · Reference',
      meaning: 'Percentage separation between current LTP and intraday Volume-Weighted Average Price.',
      formula: '((LTP − VWAP) ÷ VWAP) × 100',
      signal: 'Holding cleanly above VWAP signals buyers control intraday order flow.',
      tone: 'bullish'
    },
    col_day_range: {
      title: 'Intraday Range Position (DCR)',
      category: 'Metric · Closing Strength',
      meaning: 'Shows where price sits between today’s low (0%) and today’s high (100%).',
      formula: '((Close − Low) ÷ (High − Low)) × 100',
      signal: 'Closing in the top 25% (≥ 75%) confirms institutions bought into the bell.',
      tone: 'bullish'
    },
    col_close_loc: {
      title: 'Close Location Value (CLV)',
      category: 'EP · Price Quality',
      meaning: 'Measures whether an Episodic Pivot or breakout held its gains into the closing auction rather than fading.',
      formula: '(Close − Low) ÷ (High − Low) × 100%',
      signal: 'CLV ≥ 65% confirms institutional absorption of overhead supply.',
      tone: 'bullish'
    },
    col_ep_score: {
      title: 'Episodic Pivot (EP) Score',
      category: 'EP · Institutional Rating',
      meaning: 'V5 institutional composite score grading Neglect, Catalyst Surprise, Repricing Power, and Trend Context on a 0–100 scale.',
      formula: 'Weighted: Neglect + Catalyst + Repricing + Liquidity/Context',
      signal: 'Scores ≥ 75 represent Tier-1 institutional Episodic Pivot candidates.',
      tone: 'bullish'
    },
    col_magna: {
      title: 'MAGNA Checklist Score',
      category: 'EP · Quality Filter',
      meaning: '5-pillar Episodic Pivot filter: Massive volume, Acceleration in earnings/sales, Gap/Green repricing, Neglect prior base, and Above key MAs.',
      formula: '0 to 5 Pillars Passed (M · A · G · N · A)',
      signal: '4/5 or 5/5 marks textbook institutional repricing setups.',
      tone: 'bullish'
    },
    col_ep_neglect: {
      title: 'Neglect Score',
      category: 'EP · Pillar',
      meaning: 'Measures how quiet, under-owned, and unextended the stock was over the 3–6 months preceding the catalyst.',
      signal: 'High neglect means fewer trapped sellers and fresher institutional accumulation.',
      tone: 'bullish'
    },
    col_ep_catalyst: {
      title: 'Catalyst Score',
      category: 'EP · Pillar',
      meaning: 'Grades fundamental shock strength—quarterly EPS/revenue surprise, order wins, margin inflection, or regulatory catalysts.',
      signal: 'True fundamental surprises sustain multi-quarter institutional buying.',
      tone: 'bullish'
    },
    col_ep_repricing: {
      title: 'Repricing Score',
      category: 'EP · Pillar',
      meaning: 'Quantifies the market’s immediate price + volume revaluation on Day 1 (gap magnitude, RVOL multiple, and close location).',
      signal: 'Strong repricing confirms institutions are chasing shares immediately.',
      tone: 'bullish'
    },
    col_ep_context: {
      title: 'Trend & Breakout Context',
      category: 'EP · Structure',
      meaning: 'Checks 50/200-DMA alignment, multi-month base breakout status, and minimum institutional liquidity.',
      signal: 'Constructive context filters out dead-cat bounces inside deep downtrends.',
      tone: 'neutral'
    },
    col_ep_type: {
      title: 'EP Catalyst Classification',
      category: 'EP · Type',
      meaning: 'Categorizes the Episodic Pivot driver (Earnings EP, Story/Order EP, Sector/Theme EP, or Technical Volume EP).',
      tone: 'neutral'
    },
    col_mkt_cap: {
      title: 'Market Capitalization (₹ Cr)',
      category: 'Fundamental · Size',
      meaning: 'Total equity market value in ₹ Crores (Large Cap > ₹50k Cr, Mid Cap ₹15k–50k Cr, Small/Micro < ₹15k Cr).',
      tone: 'neutral'
    },
    col_turnover: {
      title: 'Average Daily Turnover (₹ Cr)',
      category: 'Liquidity · Execution',
      meaning: 'Average daily traded rupee value (Price × Volume) to gauge slippage and institutional capacity.',
      signal: 'Prefer ≥ ₹10 Cr/day for clean swing entries and reliable stops.',
      tone: 'neutral'
    },
    col_orb: {
      title: 'Opening Range Breakout (ORB) Trigger',
      category: 'Execution · Entry',
      meaning: 'High of the opening 5m/15m candle—used as a disciplined breakout entry level on Episodic Pivots and Gap & Go days.',
      formula: 'Entry Trigger > Opening Range High · Stop = Day Low',
      signal: 'Prevents buying premature open-bell spikes that immediately fade.',
      tone: 'bullish'
    },
    col_stop_orig: {
      title: 'Original Stop-Loss Price',
      category: 'Risk Management',
      meaning: 'Initial hard invalidation level (typically Day-1 low or base pivot low) defining 1R trade risk.',
      formula: '1R Risk per Share = Entry Price − Original Stop',
      tone: 'warning'
    },
    col_stop_trail: {
      title: 'Trailing Stop Price',
      category: 'Risk Management',
      meaning: 'Dynamic profit-protection stop anchored to the 10-EMA or 21-EMA as the trend advances.',
      signal: 'Move stop to breakeven once +2R is achieved; trail winners cleanly.',
      tone: 'caution'
    },
    col_r_achieved: {
      title: 'R-Multiple Achieved',
      category: 'Risk · Performance',
      meaning: 'Profit or loss expressed as multiples of your initial 1R risk amount.',
      formula: 'R = (Current or Exit Price − Entry) ÷ (Entry − Stop)',
      signal: 'Consistent ≥ +3R winners outweigh small −1R stops.',
      tone: 'bullish'
    },
    col_cross_engine: {
      title: 'Cross-Engine Signal Convergence',
      category: 'Multi-Engine · Alpha',
      meaning: 'Counts how many independent MomentumScan engines (EP, Bull Snort, MCS™, MYB, RRG, Intraday) simultaneously flag this ticker.',
      signal: '2+ converged engines indicate rare multi-factor institutional alignment.',
      tone: 'bullish'
    },
    col_ims: {
      title: 'Intraday Momentum Score (IMS)',
      category: 'Intraday · Composite',
      meaning: 'Real-time 0–100 score combining gap quality, VWAP hold, RVOL run-rate, day-range location, and cross-engine triggers.',
      signal: 'IMS ≥ 75 highlights the cleanest live intraday leaders.',
      tone: 'bullish'
    },

    // ── Bull Snort / MCS / MYB / IPO / Newsdesk / Journal KPIs ──
    bs_200dma_gap: {
      title: '200-DMA Proximity Gap',
      category: 'Bull Snort · Structure',
      meaning: 'Percentage distance between current price and the 200-day simple moving average.',
      formula: '((Close − SMA200) ÷ SMA200) × 100',
      signal: 'Tight 200-DMA proximity (−3% to +8%) with a 2×+ volume surge marks classic Bull Snort entries.',
      tone: 'bullish'
    },
    bs_vol_deliv: {
      title: 'Volume Surge & NSE Delivery %',
      category: 'Bull Snort · Accumulation',
      meaning: 'Combines daily volume expansion multiple with NSE deliverable quantity percentage to separate real accumulation from intraday churn.',
      signal: 'High RVOL + Delivery ≥ 45% signals genuine institutional accumulation.',
      tone: 'bullish'
    },
    bs_accum_score: {
      title: 'Bull Snort Accumulation Score',
      category: 'Bull Snort · Rating',
      meaning: 'Composite 0–100 score weighting 200-DMA tightness, volume multiple, delivery %, and 50-day trend recovery.',
      signal: 'Scores ≥ 75 represent prime Stage 1 → Stage 2 institutional turns.',
      tone: 'bullish'
    },
    ipo_hot_phase: {
      title: 'HOT Phase IPOs',
      category: 'IPO Momentum',
      meaning: 'Recently listed stocks trading above listing close and 21-EMA with accelerating momentum and strong volume.',
      signal: 'Highest velocity IPO leaders; track tight pivot entries.',
      tone: 'bullish'
    },
    ipo_stable_phase: {
      title: 'STABLE Phase IPOs',
      category: 'IPO Momentum',
      meaning: 'Post-listing stocks digesting initial volatility in orderly horizontal bases above key support.',
      signal: 'Prime IPO Base breakout candidates once supply dries up.',
      tone: 'neutral'
    },
    ipo_lockin: {
      title: '14-Day Lock-In Expiry Cliffs',
      category: 'IPO · Supply Risk',
      meaning: 'Counts IPOs with anchor or pre-IPO shareholder lock-in periods expiring within the next 14 calendar days.',
      signal: 'Lock-in unlocks can trigger temporary supply overhang—size cautiously.',
      tone: 'warning'
    },
    ipo_near_pivot: {
      title: 'Near Pivot (≤ 2.5%)',
      category: 'IPO · Actionable',
      meaning: 'IPOs sitting within 2.5% of their IPO Base or All-Time High breakout pivot.',
      signal: 'Ready for immediate breakout alerts.',
      tone: 'bullish'
    },
    nd_catalysts: {
      title: 'High-Impact Catalysts',
      category: 'Newsdesk · Intelligence',
      meaning: 'Corporate filings, earnings beats, major order wins, and block deals flagged as material price movers.',
      signal: 'Prioritize high-impact dispatches paired with volume expansion.',
      tone: 'bullish'
    },
    nd_sentiment: {
      title: 'Newsdesk Sentiment Balance',
      category: 'Newsdesk · Pulse',
      meaning: 'Ratio of bullish versus bearish headline polarity across live NSE financial dispatches.',
      tone: 'neutral'
    },
    journal_winrate: {
      title: 'Trade Win Rate %',
      category: 'Journal · Edge',
      meaning: 'Percentage of closed trades finished in net profit.',
      formula: '(Winning Trades ÷ Total Closed Trades) × 100',
      signal: 'Even a 35%–45% win rate is highly profitable with Avg Win ≥ 2.5R.',
      tone: 'neutral'
    },
    journal_avg_r: {
      title: 'Average R-Multiple',
      category: 'Journal · Edge',
      meaning: 'Mean return per trade measured in units of initial risk (1R).',
      formula: 'Σ R-Multiples ÷ Closed Trade Count',
      signal: 'Positive Avg R (> +0.30R) proves a statistically profitable edge.',
      tone: 'bullish'
    },
    journal_exp: {
      title: 'System Expectancy (R)',
      category: 'Journal · Edge',
      meaning: 'Expected average R gained or lost for every 1R risked across your strategy over time.',
      formula: '(Win% × Avg Win R) − (Loss% × Avg Loss R)',
      signal: 'Focus on maximizing expectancy—not win rate alone.',
      tone: 'bullish'
    },
    journal_heat: {
      title: 'Position Qty & Portfolio Heat',
      category: 'Journal · Risk',
      meaning: 'Share quantity and total % of account equity at risk if this position hits its hard stop-loss.',
      formula: 'Heat % = ((Entry − Stop) × Qty) ÷ Total Capital × 100',
      signal: 'Keep individual trade risk ≤ 0.5%–1.0% and total open heat ≤ 4%–6%.',
      tone: 'caution'
    },
    journal_ladder: {
      title: 'SL → Target R-Ladder',
      category: 'Journal · Execution',
      meaning: 'Visual progress bar showing where live price sits between your hard Stop-Loss (−1R) and planned Target (+2R/+3R).',
      tone: 'neutral'
    },
    ma_flirting: {
      title: 'MA Flirting / Surfing Signal',
      category: 'Screener · Technical',
      meaning: 'Price is tightly hugging its rising 10-EMA, 21-EMA, or 50-DMA—a low-risk entry zone during strong uptrends.',
      signal: 'Offers tight stop placement right below the moving average low.',
      tone: 'bullish'
    },
    vol_dryup_dot: {
      title: 'Volume Dry-Up Indicator',
      category: 'Screener · Supply',
      meaning: 'Recent session volume contracted sharply below average while price remained tight, signaling selling exhaustion.',
      signal: 'Watch for a high-volume expansion bar to trigger entry.',
      tone: 'caution'
    },
    lowest_vol_tag: {
      title: 'Lowest Volume Record (M / Q / Y)',
      category: 'Screener · Supply',
      meaning: 'Marks the lowest trading volume in the past Month (M), Quarter (Q), or Year (Y)—extreme supply contraction inside a base.',
      signal: 'Classic VCP final contraction footprint ahead of breakout pivots.',
      tone: 'caution'
    },
    ep_winrate: {
      title: 'EP Win Rate (≥ 10% Follow-Through)',
      category: 'EP Performance',
      meaning: 'Percentage of tracked Episodic Pivots that advanced at least +10% after the catalyst session.',
      signal: 'Measures whether the current market regime is rewarding earnings breakouts.',
      tone: 'bullish'
    },
    ep_nifty_alpha: {
      title: 'Average Alpha vs Nifty 50',
      category: 'Performance · Benchmark',
      meaning: 'Average excess return generated by tracked setups over and above Nifty 50 during the same holding window.',
      formula: 'Alpha = Setup Return % − Nifty 50 Return %',
      signal: 'Positive alpha validates stock-selection edge over passive indexing.',
      tone: 'bullish'
    },

    // ── Chart Drawing Tools ──
    draw_cursor: { title: 'Crosshair Cursor', category: 'Chart · Tool', meaning: 'Inspect exact OHLCV values, indicator readouts, and ATR extension on any bar.', shortcut: 'Esc', tone: 'neutral' },
    draw_trendLine: { title: 'Trendline', category: 'Chart · Drawing', meaning: 'Plot diagonal support, resistance, or base breakout trendlines between any two anchor points.', shortcut: 'Alt+T', tone: 'neutral' },
    draw_horizontalRay: { title: 'Horizontal Ray', category: 'Chart · Drawing', meaning: 'Mark exact breakout pivot highs, IPO highs, or hard stop-loss levels extending rightward.', shortcut: 'Alt+H', tone: 'neutral' },
    draw_verticalLine: { title: 'Vertical Line', category: 'Chart · Drawing', meaning: 'Mark key catalyst dates, earnings sessions, or market-regime turning points across panes.', shortcut: 'Alt+V', tone: 'neutral' },
    draw_parallelChannel: { title: 'Parallel Channel', category: 'Chart · Drawing', meaning: 'Draw ascending or descending trend channels to frame swing swing-high/low rails.', shortcut: 'Alt+C', tone: 'neutral' },
    draw_fibRetracement: { title: 'Fibonacci Retracement', category: 'Chart · Drawing', meaning: 'Measure standard pullback levels (38.2%, 50%, 61.8%) across prior impulse legs.', shortcut: 'Alt+F', tone: 'neutral' },
    draw_longPosition: { title: 'Long Risk / Reward Box', category: 'Chart · Risk Tool', meaning: 'Plot entry, stop-loss, and target zones directly on the chart with live R-multiple calculation.', shortcut: 'Alt+L', tone: 'bullish' },
    draw_shortPosition: { title: 'Short Risk / Reward Box', category: 'Chart · Risk Tool', meaning: 'Plan short entry, upside stop, and downside target with instant R-ratio readout.', shortcut: 'Alt+S', tone: 'warning' },
    draw_rectangle: { title: 'Base / Supply Zone Box', category: 'Chart · Drawing', meaning: 'Highlight multi-week consolidation bases, demand shelves, or overhead supply pockets.', shortcut: 'Alt+R', tone: 'neutral' },
    draw_text: { title: 'Chart Annotation Note', category: 'Chart · Drawing', meaning: 'Pin custom thesis notes or catalyst reminders directly onto the price canvas.', shortcut: 'Alt+N', tone: 'neutral' },
    draw_measure: { title: 'Price & Bar Ruler', category: 'Chart · Tool', meaning: 'Measure exact % move, rupee delta, and session count between any two bars.', shortcut: 'Alt+M', tone: 'neutral' }
  };

  // ── 2. SEMANTIC ID / DATA-ATTR / TEXT MAPS ──
  var ID_MAP = {
    'astryx-chart-mode-pill': 'shell_chart_mode',
    'astryx-session-pill-btn': 'shell_session_health',
    'astryx-notif-btn': 'shell_notifications',
    'astryx-cmd-open-btn': 'shell_cmd_palette',
    'astryx-theme-switcher-btn': 'shell_theme',
    'astryx-inspector-toggle-btn': 'shell_inspector',
    'astryx-rail-collapse-btn': 'shell_rail_collapse',
    'astryx-tips-toggle-btn': 'shell_tips_toggle',
    'mc-rs-nh-badge': 'mc_rs_nh',
    'mc-earnings-warn': 'mc_earnings_warn',
    'mc-strong-start-pill': 'mc_strong_start',
    'mc-rs-badge': 'mc_rs_rating',
    'mc-btn-indicators': 'mc_indicators',
    'mc-btn-templates': 'mc_templates',
    'mc-btn-avwap-menu': 'mc_avwap',
    'mc-btn-replay': 'mc_replay',
    'mc-btn-layout': 'mc_layout',
    'mc-btn-compare': 'mc_compare',
    'mc-btn-fullscreen': 'mc_fullscreen',
    'mc-btn-snapshot': 'mc_snapshot',
    'rrg-benchmark-select': 'rrg_benchmark',
    'rrg-kpi-card-crossings': 'rrg_crossings'
  };

  var VIEW_MAP = {
    'dashboard': 'nav_dashboard',
    'rrg': 'nav_rrg',
    'newsdesk': 'nav_newsdesk',
    'screener': 'nav_screener',
    'bull-snort': 'nav_bull_snort',
    'momentum-score': 'nav_mcs',
    'myb': 'nav_myb',
    'ep': 'nav_ep',
    'ipo': 'nav_ipo',
    'intraday': 'nav_intraday',
    'charts': 'nav_charts',
    'watchlist': 'nav_watchlist'
  };

  var SORT_MAP = {
    'symbol': 'col_symbol',
    'ticker': 'col_symbol',
    'close': 'col_ltp',
    'ltp': 'col_ltp',
    'price': 'col_ltp',
    'change': 'col_chg',
    'change_pct': 'col_chg',
    'price_change_pct': 'col_chg',
    'rs': 'col_rs',
    'rs_rating': 'col_rs',
    'adr': 'col_adr',
    'adr_pct': 'col_adr',
    'atr': 'col_atr',
    'atr_pct': 'col_atr',
    'rvol': 'col_rvol',
    'rel_volume': 'col_rvol',
    'vol_ratio': 'bs_vol_deliv',
    'gap': 'col_gap',
    'gap_pct': 'col_gap',
    'vwap': 'col_vwap',
    'range': 'col_day_range',
    'close_loc': 'col_close_loc',
    'ep_score': 'col_ep_score',
    'avgEpScore': 'col_ep_score',
    'magna_score': 'col_magna',
    'neglect_score': 'col_ep_neglect',
    'catalyst_score': 'col_ep_catalyst',
    'repricing_score': 'col_ep_repricing',
    'context_status': 'col_ep_context',
    'ep_type': 'col_ep_type',
    'market_cap': 'col_mkt_cap',
    'market_cap_cr': 'col_mkt_cap',
    'avg_turnover_cr': 'col_turnover',
    'orb_trigger': 'col_orb',
    'original_stop_price': 'col_stop_orig',
    'trailing_stop_price': 'col_stop_trail',
    'r_achieved': 'col_r_achieved',
    'signals': 'col_cross_engine',
    'convergence_count': 'col_cross_engine',
    'score': 'col_ims',
    'current_gap_pct': 'bs_200dma_gap',
    'final_score': 'bs_accum_score',
    'winRatePct': 'ep_winrate',
    'risk': 'journal_heat'
  };

  var LABEL_TEXT_MAP = {
    'advance / decline': 'breadth_adv_dec',
    'adv / dec': 'breadth_adv_dec',
    'above 21d / 50d ma': 'breadth_ma_21_50',
    'above 200d ma': 'breadth_ma_200',
    '52w highs / lows': 'breadth_52w_hl',
    '5d regime & scan': 'breadth_5d_regime',
    'market rotation regime': 'rrg_regime',
    'sweet-spot breakouts': 'rrg_sweetspots',
    'fastest accelerating': 'rrg_fastest',
    'fresh crossings': 'rrg_crossings',
    'alpha convergence': 'rrg_convergence',
    'points': 'mf_points',
    'net money, 20 days': 'mf_net_20d',
    'net money, 5 days': 'mf_net_5d',
    '1-month return': 'mf_ret_1m',
    '1-week return': 'mf_ret_1w',
    'above 20-day average': 'mf_above_20dma',
    'share of market money': 'mf_share_delta',
    'turnover share': 'mf_share_delta',
    'jdk rs-ratio': 'rrg_jdk_ratio',
    'rs-ratio': 'rrg_jdk_ratio',
    'jdk rs-momentum': 'rrg_jdk_mom',
    'rs-momentum': 'rrg_jdk_mom',
    'leading': 'rrg_quad_leading',
    'weakening': 'rrg_quad_weakening',
    'lagging': 'rrg_quad_lagging',
    'improving': 'rrg_quad_improving',
    'ep score': 'col_ep_score',
    'magna': 'col_magna',
    'neglect': 'col_ep_neglect',
    'catalyst': 'col_ep_catalyst',
    'repricing': 'col_ep_repricing',
    'context': 'col_ep_context',
    'rvol': 'col_rvol',
    'close loc': 'col_close_loc',
    'orb trigger': 'col_orb',
    'orig stop': 'col_stop_orig',
    'trail stop': 'col_stop_trail',
    'r-achieved': 'col_r_achieved',
    '200-dma gap': 'bs_200dma_gap',
    '200-dma tight': 'bs_200dma_gap',
    'vol surge & deliv': 'bs_vol_deliv',
    'delivery surges': 'bs_vol_deliv',
    'accum score': 'bs_accum_score',
    'hot phase': 'ipo_hot_phase',
    'stable phase': 'ipo_stable_phase',
    '14d lock-in cliffs': 'ipo_lockin',
    'near pivot ≤2.5%': 'ipo_near_pivot',
    'high-impact catalysts': 'nd_catalysts',
    'sentiment balance': 'nd_sentiment',
    'win rate (≥10%)': 'ep_winrate',
    'win rate': 'journal_winrate',
    'win%': 'journal_winrate',
    'avg r': 'journal_avg_r',
    'exp': 'journal_exp',
    'expectancy': 'journal_exp',
    'qty / heat': 'journal_heat',
    'sl → target ladder': 'journal_ladder',
    'avg nifty alpha': 'ep_nifty_alpha',
    'avg alpha vs nifty': 'ep_nifty_alpha',
    'above vwap': 'col_vwap',
    'vwap dist': 'col_vwap',
    'high rvol ≥1.5x': 'col_rvol',
    'converged 2+': 'col_cross_engine',
    'hod / orb breaks': 'col_orb',
    'gap & go': 'col_gap',
    'ims / trg': 'col_ims',
    'cross-engine': 'col_cross_engine',
    'rs rating': 'col_rs',
    'adr%': 'col_adr',
    'adr': 'col_adr',
    'atr%': 'col_atr',
    'atr': 'col_atr'
  };

  // Explainable cue selectors (subtle dotted underline strictly on headers, KPI labels & metric tags)
  var CUE_SELECTOR = [
    'th[data-sort]',
    'th[data-bs2-sort]',
    'th[data-bs2-pfsort]',
    'th.sortable',
    'th.sortable-header',
    '.dc-metric-title',
    '.rrg-kpi-label',
    '.nd-kpi-label',
    '.ipo-kpi-label',
    '.eppf-kpi-label',
    '.idp-kpi-label',
    '.bs2-kpi-label',
    '.mcs-kpi-label',
    '.myb-kpi-label',
    '.mf-row-label',
    '.mc-vol-sig-tag',
    '.mc-ext-hud',
    '[data-tip-key]'
  ].join(',');

  // Interactive hoverable candidate selector
  var CANDIDATE_SELECTOR = [
    '[data-tax-symbol]',
    '[data-tip-key]',
    '[data-tip-title]',
    '[data-tip]',
    '[data-tooltip]',
    '[data-hi-title]',
    '[title]',
    '.help-tooltip-icon',
    '.ma-flirting-dot',
    '.vol-dryup-dot',
    '.lowest-vol-tag',
    '.mc-vol-sig-tag',
    '.mc-ext-hud',
    '.rrg-quad-badge',
    'th[data-sort]',
    'th[data-bs2-sort]',
    'th[data-bs2-pfsort]',
    'th.sortable',
    'th.sortable-header',
    '.dc-metric-title',
    '.rrg-kpi-label',
    '.nd-kpi-label',
    '.ipo-kpi-label',
    '.eppf-kpi-label',
    '.idp-kpi-label',
    '.bs2-kpi-label',
    '.mcs-kpi-label',
    '.myb-kpi-label',
    '.mf-row-label',
    '.workspace-tab',
    '[data-draw-tool]'
  ].join(',');

  // ── 3. STORAGE & STATE ──
  var state = {
    mode: 'rich',
    cardEl: null,
    activeTarget: null,
    showTimer: 0,
    lastClosedAt: 0,
    annotateTimer: 0,
    initialized: false
  };

  function readSavedMode() {
    try {
      var val = (global.safeStorage ? global.safeStorage.getItem(STORAGE_KEY) : localStorage.getItem(STORAGE_KEY)) || 'rich';
      return VALID_MODES.indexOf(val) !== -1 ? val : 'rich';
    } catch (_) {
      return 'rich';
    }
  }

  function writeSavedMode(mode) {
    try {
      if (global.safeStorage) global.safeStorage.setItem(STORAGE_KEY, mode);
      else localStorage.setItem(STORAGE_KEY, mode);
    } catch (_) {}
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function extractCleanElementText(el, includeCounts) {
    if (!el) return '';
    var parts = [];
    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        var t = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
        if (t) parts.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = node.tagName;
      if (tag === 'SVG' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'KBD') return;
      if (node.getAttribute('aria-hidden') === 'true') return;
      var cls = node.classList;
      if (cls) {
        if (cls.contains('odo')) {
          if (includeCounts) {
            var aria = node.getAttribute('aria-label');
            if (aria) parts.push(aria.trim());
          }
          return;
        }
        if (cls.contains('probe') || cls.contains('col') || cls.contains('dg') || cls.contains('sr-only')) return;
        if (!includeCounts && (
          cls.contains('dc-seg-count') ||
          cls.contains('dc-rail-count') ||
          cls.contains('dc-rail-tab-count') ||
          cls.contains('alert-log-count-badge') ||
          cls.contains('dc-bench-price-row') ||
          cls.contains('dc-bench-meta') ||
          cls.contains('badge') ||
          cls.contains('badge-count') ||
          cls.contains('count-badge') ||
          cls.contains('nav-badge') ||
          cls.contains('nav-count') ||
          cls.contains('tab-count') ||
          cls.contains('pill-count') ||
          cls.contains('wl-count') ||
          cls.contains('mc-wl-count')
        )) {
          return;
        }
      }
      var children = node.childNodes;
      for (var i = 0; i < children.length; i++) {
        walk(children[i]);
      }
    }
    walk(el);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function normalizeLabelText(el) {
    if (!el) return '';
    // Read visible label text while ignoring odometer drum digits, counters, sort arrows, and '?' badges
    var raw = extractCleanElementText(el, false)
      .replace(/[⇅↕▲▼•?]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return raw;
  }

  // ── 4. FOUR-TIER CONTENT RESOLUTION PIPELINE ──
  function parsePlainFallback(text, el) {
    var clean = String(text || '').trim();
    if (!clean) return null;

    // Extract trailing keyboard shortcut like "(Cmd+K)" or "(Shortcut: I)" or "(F)"
    var shortcut = '';
    var shortcutMatch = clean.match(/\((?:Shortcut:\s*)?([A-Za-z0-9⌘+\-\/\[\]]{1,12})\)\s*$/);
    if (shortcutMatch && shortcutMatch[1]) {
      var candidate = shortcutMatch[1];
      if (/^(?:⌘|Ctrl|Alt|Shift|Esc|Tab|\[|\]|\/|[A-Z0-9])$/i.test(candidate) || /\+/.test(candidate)) {
        shortcut = candidate;
        clean = clean.slice(0, shortcutMatch.index).trim();
      }
    }

    // Multi-line structured native titles (like EP Score / MAGNA legacy blocks)
    if (clean.indexOf('\n') !== -1) {
      var lines = clean.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      var heading = lines[0].replace(/^[-•*]\s*/, '');
      var bodyLines = lines.slice(1, 5);
      return {
        title: heading.length > 64 ? heading.slice(0, 62) + '…' : heading,
        meaning: bodyLines.join(' · '),
        shortcut: shortcut,
        tone: 'neutral'
      };
    }

    // "Title — Description" or "Title: Description"
    var sepMatch = clean.match(/^([^—:\n]{3,48})\s*(?:—|:)\s+(.+)$/);
    if (sepMatch) {
      return {
        title: sepMatch[1].trim(),
        meaning: sepMatch[2].trim(),
        shortcut: shortcut,
        tone: 'neutral'
      };
    }

    // Short button label vs longer sentence
    var fallbackTitle = '';
    if (el && (el.tagName === 'BUTTON' || el.tagName === 'A')) {
      var btnClean = extractCleanElementText(el, false);
      var btnNorm = btnClean.replace(/[⇅↕▲▼•?]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      if (btnNorm && btnNorm.length >= 2 && btnNorm.length <= 32 && clean.toLowerCase() !== btnNorm) {
        fallbackTitle = btnClean;
      }
    }

    if (fallbackTitle) {
      return {
        title: fallbackTitle,
        meaning: clean,
        shortcut: shortcut,
        tone: 'neutral'
      };
    }

    return {
      title: clean.length <= 44 ? clean : '',
      meaning: clean.length <= 44 ? '' : clean,
      shortcut: shortcut,
      tone: 'neutral'
    };
  }

  function resolveEntry(el) {
    if (!el || el.nodeType !== 1) return null;

    var rawNative = el.getAttribute('data-hi-title') || el.getAttribute('title') || el.getAttribute('data-tooltip') || el.getAttribute('data-tip') || el.getAttribute('data-sk-title') || '';
    var entry = null;

    // Tier 0: Unified Sector & Industry Taxonomy card
    var taxSym = el.getAttribute('data-tax-symbol');
    if (taxSym && global.StockTaxonomy && typeof global.StockTaxonomy.getMeta === 'function') {
      var meta = global.StockTaxonomy.getMeta(taxSym);
      if (meta) {
        entry = {
          title: taxSym + ' · ' + meta.r,
          category: 'Taxonomy · TradingView India',
          meaning: 'TV Sector: ' + (meta.s || '—') + '  →  TV Industry: ' + (meta.i || '—'),
          formula: 'RRG: ' + meta.r + '  /  ' + (meta.s || '—') + '  /  ' + (meta.i || '—'),
          signal: meta.o && meta.n ? 'Reclassified: ' + meta.n : 'Click a segment in the detail header to inspect peers in this industry.',
          tone: meta.o ? 'caution' : 'neutral'
        };
      }
    }

    // Tier 1: Explicit glossary key
    var tipKey = el.getAttribute('data-tip-key');
    if (!entry && tipKey && GLOSSARY[tipKey]) {
      entry = Object.assign({}, GLOSSARY[tipKey]);
    }

    // Tier 2: Inline rich data attributes
    if (!entry && (el.hasAttribute('data-tip-title') || el.hasAttribute('data-tip-formula') || el.hasAttribute('data-tip-signal'))) {
      entry = {
        title: el.getAttribute('data-tip-title') || '',
        category: el.getAttribute('data-tip-category') || '',
        meaning: el.getAttribute('data-tip-meaning') || el.getAttribute('data-tip') || rawNative || '',
        formula: el.getAttribute('data-tip-formula') || '',
        signal: el.getAttribute('data-tip-signal') || '',
        shortcut: el.getAttribute('data-tip-shortcut') || '',
        tone: el.getAttribute('data-tip-tone') || 'neutral'
      };
    }

    // Tier 3: Smart semantic matcher (IDs, workspaces, volume signatures, drawing tools, data-sort, KPI labels)
    if (!entry) {
      var idKey = el.id && ID_MAP[el.id];
      if (idKey && GLOSSARY[idKey]) {
        entry = Object.assign({}, GLOSSARY[idKey]);
      }
    }
    if (!entry && el.classList) {
      if (el.classList.contains('mc-vol-sig-tag')) {
        if (el.classList.contains('sig-hve')) entry = Object.assign({}, GLOSSARY.mc_vol_hve);
        else if (el.classList.contains('sig-hv1')) entry = Object.assign({}, GLOSSARY.mc_vol_hv1);
        else if (el.classList.contains('sig-pp')) entry = Object.assign({}, GLOSSARY.mc_vol_pp);
        else if (el.classList.contains('sig-vdu')) entry = Object.assign({}, GLOSSARY.mc_vol_vdu);
        else if (el.classList.contains('sig-proj')) entry = Object.assign({}, GLOSSARY.mc_vol_proj);
        else if (el.classList.contains('sig-rvol')) entry = Object.assign({}, GLOSSARY.mc_vol_rvol50);
      } else if (el.classList.contains('mc-ext-hud')) {
        entry = Object.assign({}, GLOSSARY.mc_ext_hud);
      } else if (el.classList.contains('ma-flirting-dot')) {
        entry = Object.assign({}, GLOSSARY.ma_flirting);
      } else if (el.classList.contains('vol-dryup-dot')) {
        entry = Object.assign({}, GLOSSARY.vol_dryup_dot);
      } else if (el.classList.contains('lowest-vol-tag')) {
        entry = Object.assign({}, GLOSSARY.lowest_vol_tag);
      }
    }
    if (!entry && el.hasAttribute('data-view')) {
      var vk = VIEW_MAP[el.getAttribute('data-view')];
      if (vk && GLOSSARY[vk]) entry = Object.assign({}, GLOSSARY[vk]);
    }
    if (!entry && el.hasAttribute('data-draw-tool')) {
      var dk = 'draw_' + el.getAttribute('data-draw-tool');
      if (GLOSSARY[dk]) entry = Object.assign({}, GLOSSARY[dk]);
    }
    if (!entry) {
      var sortAttr = el.getAttribute('data-sort') || el.getAttribute('data-bs2-sort') || el.getAttribute('data-bs2-pfsort');
      if (sortAttr && SORT_MAP[sortAttr] && GLOSSARY[SORT_MAP[sortAttr]]) {
        entry = Object.assign({}, GLOSSARY[SORT_MAP[sortAttr]]);
      }
    }
    if (!entry) {
      var isLabelEl = el.tagName === 'TH' ||
        el.classList.contains('dc-metric-title') ||
        el.classList.contains('rrg-kpi-label') ||
        el.classList.contains('nd-kpi-label') ||
        el.classList.contains('ipo-kpi-label') ||
        el.classList.contains('eppf-kpi-label') ||
        el.classList.contains('idp-kpi-label') ||
        el.classList.contains('bs2-kpi-label') ||
        el.classList.contains('mcs-kpi-label') ||
        el.classList.contains('myb-kpi-label') ||
        el.classList.contains('mf-row-label') ||
        el.classList.contains('rrg-quad-badge');
      if (isLabelEl) {
        var norm = normalizeLabelText(el);
        var lk = LABEL_TEXT_MAP[norm];
        if (lk && GLOSSARY[lk]) {
          entry = Object.assign({}, GLOSSARY[lk]);
        }
      }
    }

    // Dynamic Live Context Enrichment: if a glossary entry matched AND the element carries a specific live title (e.g. RS-NH date or Earnings date)
    if (entry && rawNative && rawNative.length > 6 && rawNative.indexOf('\n') === -1) {
      var lowerRaw = rawNative.toLowerCase();
      var lowerTitle = (entry.title || '').toLowerCase();
      var isDynamicContext = (
        el.id === 'mc-rs-nh-badge' ||
        el.id === 'mc-earnings-warn' ||
        el.id === 'mc-strong-start-pill' ||
        el.classList.contains('mc-vol-sig-tag') ||
        el.classList.contains('lowest-vol-tag')
      );
      if (isDynamicContext && lowerRaw !== lowerTitle) {
        entry.liveNote = rawNative;
      }
    }

    // Tier 4: Graceful legacy fallback for any remaining [title], [data-tooltip], [data-tip]
    if (!entry && rawNative) {
      entry = parsePlainFallback(rawNative, el);
    }

    return entry;
  }

  // ── 5. PORTAL RENDERER & SMART VIEWPORT POSITIONING ──
  function ensureCardEl() {
    if (state.cardEl && state.cardEl.isConnected) return state.cardEl;
    var el = document.createElement('div');
    el.id = 'ms-hover-card';
    el.className = 'ms-hover-card';
    el.setAttribute('role', 'tooltip');
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    state.cardEl = el;
    return el;
  }

  function buildCardHtml(entry, mode) {
    var isCompact = (mode === 'compact');
    var toneLabelMap = {
      bullish: 'Bullish Bias',
      caution: 'Watch / Caution',
      warning: 'Risk Alert',
      neutral: 'Trading Note'
    };

    if (isCompact) {
      var compactText = entry.title || entry.meaning || '';
      var compactSub = (entry.title && entry.meaning && entry.meaning !== entry.title)
        ? entry.meaning.split(/(?<=[.!?])\s+/)[0]
        : '';
      return (
        '<div class="ms-hc-compact">' +
          '<div class="ms-hc-head">' +
            '<span class="ms-hc-title">' + escapeHtml(compactText) + '</span>' +
            (entry.shortcut ? '<kbd class="ms-hc-kbd">' + escapeHtml(entry.shortcut) + '</kbd>' : '') +
          '</div>' +
          (compactSub ? '<div class="ms-hc-compact-sub">' + escapeHtml(compactSub) + '</div>' : '') +
        '</div>'
      );
    }

    // Rich Card Layout
    var hasHeader = Boolean(entry.title || entry.category || entry.shortcut);
    var tone = entry.tone || 'neutral';
    var html = '';

    if (hasHeader) {
      html += '<div class="ms-hc-head">';
      html += '<div class="ms-hc-head-left">';
      if (entry.title) html += '<span class="ms-hc-title">' + escapeHtml(entry.title) + '</span>';
      if (entry.category) html += '<span class="ms-hc-cat">' + escapeHtml(entry.category) + '</span>';
      html += '</div>';
      if (entry.shortcut) html += '<kbd class="ms-hc-kbd">' + escapeHtml(entry.shortcut) + '</kbd>';
      html += '</div>';
    }

    if (entry.liveNote) {
      html += '<div class="ms-hc-live">' + escapeHtml(entry.liveNote) + '</div>';
    }

    if (entry.meaning) {
      html += '<div class="ms-hc-meaning">' + escapeHtml(entry.meaning) + '</div>';
    }

    if (entry.formula) {
      html += '<div class="ms-hc-formula"><span class="ms-hc-meta-label">Formula</span><code>' + escapeHtml(entry.formula) + '</code></div>';
    }

    if (entry.signal) {
      html += '<div class="ms-hc-signal tone-' + escapeHtml(tone) + '">' +
        '<span class="ms-hc-tone-tag">' + escapeHtml(toneLabelMap[tone] || 'Signal') + '</span>' +
        '<span class="ms-hc-signal-text">' + escapeHtml(entry.signal) + '</span>' +
      '</div>';
    }

    return html;
  }

  function suspendNativeTitle(el) {
    if (!el) return;
    if (el.hasAttribute('title')) {
      var val = el.getAttribute('title');
      if (val) el.setAttribute('data-hi-title', val);
      el.removeAttribute('title');
    }
    // Also suspend any ancestor native title inside the same clickable control
    var parentTitle = el.parentElement && el.parentElement.closest('[title]');
    if (parentTitle && parentTitle.contains(el) && parentTitle.tagName !== 'BODY') {
      var pVal = parentTitle.getAttribute('title');
      if (pVal) {
        parentTitle.setAttribute('data-hi-parent-title', pVal);
        parentTitle.removeAttribute('title');
        el._hiSuspendedParent = parentTitle;
      }
    }
  }

  function restoreNativeTitle(el) {
    if (!el) return;
    if (el.hasAttribute('data-hi-title') && !el.hasAttribute('title')) {
      el.setAttribute('title', el.getAttribute('data-hi-title'));
    }
    if (el._hiSuspendedParent) {
      var p = el._hiSuspendedParent;
      if (p.hasAttribute('data-hi-parent-title') && !p.hasAttribute('title')) {
        p.setAttribute('title', p.getAttribute('data-hi-parent-title'));
      }
      el._hiSuspendedParent = null;
    }
  }

  function positionCard(card, target) {
    var tr = target.getBoundingClientRect();
    if (tr.width === 0 && tr.height === 0) return false;

    var vw = global.innerWidth || document.documentElement.clientWidth;
    var vh = global.innerHeight || document.documentElement.clientHeight;
    var pad = 10;
    var gap = 10;

    // Measure card offscreen while keeping layout active (never inline visibility:hidden!)
    card.style.left = '0px';
    card.style.top = '0px';
    var rect = card.getBoundingClientRect();
    var cw = rect.width || 280;
    var ch = rect.height || 64;

    var pos = 'top';
    var top = tr.top - ch - gap;
    if (top < pad) {
      if (tr.bottom + gap + ch <= vh - pad) {
        pos = 'bottom';
        top = tr.bottom + gap;
      } else {
        // Choose whichever side has more space and clamp cleanly
        if ((vh - tr.bottom) >= tr.top) {
          pos = 'bottom';
          top = Math.min(vh - ch - pad, tr.bottom + gap);
        } else {
          pos = 'top';
          top = Math.max(pad, tr.top - ch - gap);
        }
      }
    }

    var anchorX = tr.left + tr.width * 0.5;
    var left = Math.max(pad, Math.min(vw - cw - pad, anchorX - cw * 0.5));
    var arrowX = Math.max(16, Math.min(cw - 16, anchorX - left));

    card.setAttribute('data-pos', pos);
    card.style.left = Math.round(left) + 'px';
    card.style.top = Math.round(top) + 'px';
    card.style.setProperty('--ms-hc-arrow-x', Math.round(arrowX) + 'px');
    return true;
  }

  function showCardFor(target) {
    if (state.mode === 'off' || !target || !target.isConnected) return;
    // Never overlap an open interactive Chart Event Popover
    if (target.closest('.mc-event-popover')) return;

    var entry = resolveEntry(target);
    if (!entry || (!entry.title && !entry.meaning)) return;

    suspendNativeTitle(target);

    var card = ensureCardEl();
    card.className = 'ms-hover-card mode-' + state.mode;
    card.innerHTML = buildCardHtml(entry, state.mode);
    card.setAttribute('aria-hidden', 'false');

    if (!positionCard(card, target)) {
      hideCard(true);
      return;
    }

    requestAnimationFrame(function () {
      if (state.activeTarget === target && card.isConnected && state.mode !== 'off') {
        card.classList.add('is-visible');
      }
    });
  }

  function hideCard(immediate) {
    clearTimeout(state.showTimer);
    state.showTimer = 0;
    if (state.activeTarget) {
      restoreNativeTitle(state.activeTarget);
      state.activeTarget = null;
    }
    if (state.cardEl) {
      if (state.cardEl.classList.contains('is-visible')) {
        state.lastClosedAt = performance.now();
      }
      state.cardEl.classList.remove('is-visible');
      state.cardEl.setAttribute('aria-hidden', 'true');
      if (immediate) {
        state.cardEl.style.left = '-9999px';
      }
    }
  }

  // ── 6. EVENT TARGET DISCOVERY & LIFECYCLE ──
  function findHoverTarget(raw) {
    if (!raw || raw.nodeType !== 1 || !raw.closest) return null;
    if (raw.closest('#ms-hover-card, .mc-event-popover')) return null;

    var candidate = raw.closest(CANDIDATE_SELECTOR);
    if (!candidate) return null;
    if (candidate.tagName === 'IFRAME' || candidate.tagName === 'BODY' || candidate.tagName === 'HTML') return null;

    // If inside a help-tooltip-icon inside a TH, resolve the TH's rich glossary if available
    if (candidate.classList.contains('help-tooltip-icon')) {
      var parentTh = candidate.closest('th[data-sort], th[data-bs2-sort]');
      if (parentTh && resolveEntry(parentTh)) {
        return parentTh;
      }
    }

    // Verify we actually have meaningful content for this candidate
    if (!resolveEntry(candidate)) return null;
    return candidate;
  }

  function scheduleShow(target, isFocus) {
    if (state.mode === 'off') return;
    if (state.activeTarget === target && state.cardEl && state.cardEl.classList.contains('is-visible')) return;

    hideCard(false);
    state.activeTarget = target;
    suspendNativeTitle(target);

    var isWarm = (performance.now() - state.lastClosedAt) <= WARM_WINDOW_MS;
    var delay = isFocus ? 80 : (isWarm ? WARM_DELAY_MS : COLD_DELAY_MS);

    state.showTimer = setTimeout(function () {
      if (state.activeTarget === target && target.isConnected) {
        showCardFor(target);
      }
    }, delay);
  }

  // ── 7. EXPLAINABLE CUE ANNOTATOR (SUBTLE DOTTED UNDERLINE) ──
  function annotateExplainableCues(root) {
    var scope = (root && root.querySelectorAll) ? root : document;
    var nodes = scope.querySelectorAll(CUE_SELECTOR);
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.classList.contains('ms-tip-cue')) continue;
      // Never underline action buttons, tabs, or icons
      if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'SELECT' || el.classList.contains('workspace-tab')) continue;
      if (resolveEntry(el)) {
        el.classList.add('ms-tip-cue');
      }
    }
  }

  function scheduleAnnotate(root) {
    clearTimeout(state.annotateTimer);
    state.annotateTimer = setTimeout(function () {
      annotateExplainableCues(root || document);
    }, 120);
  }

  // ── 8. TOPBAR MODE TOGGLE SYNC ──
  function syncToggleUI() {
    if (document.body) {
      document.body.setAttribute('data-tip-mode', state.mode);
    }
    var btn = document.getElementById('astryx-tips-toggle-btn');
    var labelEl = document.getElementById('astryx-tips-mode-label');
    if (btn) {
      btn.setAttribute('data-mode', state.mode);
      btn.setAttribute('aria-label', 'Hover Intelligence Mode: ' + state.mode);
    }
    if (labelEl) {
      labelEl.textContent = state.mode === 'rich' ? 'Tips: Rich' : (state.mode === 'compact' ? 'Tips: Compact' : 'Tips: Off');
    }
  }

  function setMode(nextMode, showFeedback) {
    if (VALID_MODES.indexOf(nextMode) === -1) nextMode = 'rich';
    state.mode = nextMode;
    writeSavedMode(nextMode);
    syncToggleUI();
    if (nextMode === 'off') {
      hideCard(true);
    } else {
      scheduleAnnotate(document);
    }
    if (showFeedback && typeof global.showToast === 'function') {
      var desc = nextMode === 'rich'
        ? 'Hover Intelligence: Rich Cards (meaning + formula + signal)'
        : (nextMode === 'compact' ? 'Hover Intelligence: Compact 1-line tips' : 'Hover Intelligence: Muted');
      try { global.showToast(desc, 'info'); } catch (_) {}
    }
  }

  function cycleMode() {
    var idx = VALID_MODES.indexOf(state.mode);
    var next = VALID_MODES[(idx + 1) % VALID_MODES.length];
    setMode(next, true);
    return next;
  }

  // ── 9. INITIALIZATION ──
  function init() {
    if (state.initialized) return;
    state.initialized = true;
    state.mode = readSavedMode();
    syncToggleUI();

    document.addEventListener('pointerover', function (e) {
      if (state.mode === 'off') return;
      var target = findHoverTarget(e.target);
      if (!target) return;
      scheduleShow(target, false);
    }, true);

    document.addEventListener('pointerout', function (e) {
      if (!state.activeTarget) return;
      var rel = e.relatedTarget;
      if (rel && state.activeTarget.contains(rel)) return;
      hideCard(false);
    }, true);

    document.addEventListener('focusin', function (e) {
      if (state.mode === 'off') return;
      if (!e.target || !e.target.matches || !e.target.matches(':focus-visible')) return;
      var target = findHoverTarget(e.target);
      if (target) scheduleShow(target, true);
    }, true);

    document.addEventListener('focusout', function () {
      hideCard(false);
    }, true);

    document.addEventListener('pointerdown', function () { hideCard(true); }, true);
    document.addEventListener('scroll', function () { hideCard(false); }, { capture: true, passive: true });
    document.addEventListener('wheel', function () { hideCard(false); }, { capture: true, passive: true });
    global.addEventListener('blur', function () { hideCard(true); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') hideCard(true);
    }, true);

    // Annotate explainable metrics & headers on load and when views change
    annotateExplainableCues(document);
    var observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes && mutations[i].addedNodes.length > 0) {
          scheduleAnnotate(document);
          return;
        }
      }
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  global.HoverIntelligence = {
    _initialized: true,
    GLOSSARY: GLOSSARY,
    getMode: function () { return state.mode; },
    setMode: setMode,
    cycleMode: cycleMode,
    hide: function () { hideCard(true); },
    refreshCues: function (root) { annotateExplainableCues(root || document); },
    registerGlossary: function (entries) {
      if (entries && typeof entries === 'object') {
        Object.assign(GLOSSARY, entries);
        scheduleAnnotate(document);
      }
    }
  };
  global.cycleHoverIntelligenceMode = cycleMode;
})(window);
