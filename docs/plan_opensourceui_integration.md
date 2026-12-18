# UI Component Integration Plan: OpenSource UI (opensourceui.in) for MomentumScan

## 1. Overview & Evaluation
**Source Library:** [OpenSource UI](https://opensourceui.in/components) (by Bidyut Kundu)
**Architecture:** 207+ modular UI components built with Tailwind CSS, TypeScript, and Lucide icons.
**MomentumScan Theme:** Dark terminal aesthetic (`#080e1a` midnight canvas, `#0d1527` elevated glass panels, cyan/blue `#3b82f6` accents, emerald `#10b981` breakouts, amber `#f59e0b` warnings, IBM Plex Mono tabular figures, Cabinet Grotesk headers, Geist body).

### Why OpenSource UI Suits MomentumScan
Unlike heavy component frameworks (MUI, AntD) that bundle hundreds of kilobytes of runtime dependencies, OpenSource UI follows a pure **copy-paste, zero-dependency Tailwind pattern** matching our vanilla JS/Flask stack. Every selected component can be seamlessly adapted to MomentumScan's CSS custom properties and dark glass aesthetic.

---

## 2. Selected Component Checklist (Best Fits for Momentum Screener)

### Group A: Screener Data & Search Controls (High Impact)
- [ ] **Search Input with Keyboard Shortcut Badge (`⌘K` / `/`)**
  - *Source:* `Inputs / Search Input`
  - *Destination:* MCS Screener & Technical Screener global symbol and sector search bar.
  - *Benefits:* Clean embedded search icon, integrated clear button (`Esc`), and subtle keyboard shortcut chip (`/` or `Ctrl+K`) for quick navigation.
- [ ] **Interactive Combobox / Select Field with Filter Chips**
  - *Source:* `Inputs / Combobox Field Input` & `Select Field Input`
  - *Destination:* Screener preset dropdowns (RS Blue Dot, Minervini VCP, 52W High) & Sector selectors.
  - *Benefits:* Elevated glass dropdown menu with hover highlights, search-within-options, and active tick indicators.
- [ ] **Compact Segmented Switch & Pill Filter Toggles**
  - *Source:* `Inputs / Switch Field Input` & `Buttons / Follow Toggle`
  - *Destination:* Screener live toggle (e.g., "Exclude Penny Stocks (< ₹50)", "Show Only RS Blue Dot", "Auto-Refresh").
  - *Benefits:* Smooth CSS slide transition, distinct on/off emerald/gray states, micro-touch targets.

### Group B: Tables & Data Presentation (Terminal Precision)
- [ ] **Elevated Glass Data Table Row & Header System**
  - *Source:* `Tables / Customers Table` (adapted to Financial Screener Table)
  - *Destination:* MCS Screener table & Technical Screener table.
  - *Benefits:* Sticky glass header with sort indicators (▲/▼), subtle hover glow rows, right-aligned monospace numeric alignment, and compact action cell (TradingView chart launcher, Watchlist bookmark).
- [ ] **Metric Value Badges with Delta Indicators**
  - *Source:* `Badges / Status Pill & Number Tags`
  - *Destination:* Mansfield RS%, 5-Day Velocity, EPS Growth%, and Composite Score tags.
  - *Benefits:* High-contrast color-coded tags (emerald green for +ve, crimson red for -ve, amber for neutral) with subtle 1px border.

### Group C: Session, Countdown & Market Clock (Session Awareness)
- [ ] **Countdown Card & Session Pill**
  - *Source:* `Calendar / Event Countdown Card` & `Widgets / Analog/Digital Clock`
  - *Destination:* Top header market session pill & Dashboard Market Breadth bar.
  - *Benefits:* Displays IST market opening countdown (`Opens in 11h 45m`) with live tick animation and EOD context.
- [ ] **Pulsing Status Dots & Live Ticker Indicators**
  - *Source:* `Widgets / Battery Face & Status Dots`
  - *Destination:* Market Open/Closed badge, WebSocket/TV Live Data connection status, and background scan scheduler pulse.

### Group D: Notifications & Floating Alerts (Real-Time Signals)
- [ ] **Floating Glass Toast / Alert Banner**
  - *Source:* `Notifications / Email Notification & Toast Card`
  - *Destination:* Price breakout alerts, Telegram signal notifications, and Cross-Navigation filter confirmation banners.
  - *Benefits:* Slide-in floating notification card in the bottom-right corner with dismiss button, symbol badge, and signal timestamp.
- [ ] **Action Dock / Floating Utility Bar**
  - *Source:* `Docks / Editor Tool Dock & Mac App Dock`
  - *Destination:* Quick-action floating dock on the screener (Quick Filter, Export CSV, Column Configurator, Back-to-Top).

### Group E: Loading States & Skeletons (Perceived Speed)
- [ ] **Shimmering Skeleton Loader Rows**
  - *Source:* `Loaders / Shimmer Skeleton`
  - *Destination:* Screener initial data fetch, Watchlist loading, and RRG quadrant rendering.
  - *Benefits:* Eliminates blank screens or plain text spinners; maintains strict layout height so content pops in without jarring layout shifts.

---

## 3. Implementation Plan & Phasing

### Phase 1: Search & Filter Controls (Screener Modernization)
1. Adapt the **Search Input with Keyboard Shortcut** into `templates/index.html` MCS & Screener views.
2. Replace standard native `<select>` dropdowns with the **OpenSource UI Elevated Combobox/Select** styling.
3. Wire the **Pill Filter Switches** for quick toggles (RS Leaders Only, High Tight Flag, Volume Surge).

### Phase 2: Screener Table & Badge Polish
1. Apply the **OpenSource UI Table Design Tokens** to the MCS table and Technical Screener table.
2. Upgrade metric badges to use high-contrast status pills with monospace delta formatting.
3. Add row hover micro-actions (quick chart preview button, one-click watchlist addition).

### Phase 3: Notification Toasts & Alerts
1. Implement the **Floating Glass Toast Notification** component for Telegram alerts, price breakout alerts, and export confirmations.
2. Connect to the existing alert trigger bus (`app.js` and `scheduler.py`).

### Phase 4: Session Awareness & Countdown Card Polish
1. Enhance the header countdown and breadth session strip with the **Event Countdown Card** visual styling.
2. Add pulsing status dots for live market ticks.

---

## 4. Design & Performance Boundaries
- **No Heavy Bundlers:** Every component will be implemented directly using Tailwind CSS utility classes and clean vanilla JS, without introducing npm React runtime bloat into the template.
- **Strict Theme Adherence:** Colors will be mapped to our CSS variable tokens (`--color-bg-primary`, `--color-surface`, `--color-accent`, etc.) ensuring 100% harmony with both Dark Terminal and Light modes.
- **Accessibility & Contrast:** All text and badges will maintain WCAG AA compliance (> 4.5:1 contrast ratio) with monospace tabular numbers for financial figures.
