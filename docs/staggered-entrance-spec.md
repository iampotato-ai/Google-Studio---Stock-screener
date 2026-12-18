# Spec: Dashboard Metric Cards Staggered Entrance Animation

## Objective
Implement a highly polished, staggered entrance animation for all dashboard metric cards (KPI tiles and the market pulse regime gauge) when the dashboard view becomes active. The cards will fade in and translate upward sequentially using CSS transitions, creating a premium, choreographed feel.

## Tech Stack
- Frontend: Vanilla JS & CSS transitions (integrated into existing `static/js/app.js` and `static/css/polish-overrides.css`).

## Commands
- Dev Server: Node.js development server running on port 3000.
- Build: `npm run build`

## Project Structure
- `static/css/polish-overrides.css` → Add transition/opacity/transform rules for the metric cards.
- `static/js/app.js` → Add animation triggering, reset logic, and transition delay application when the dashboard view becomes active.

## Code Style
### CSS Classes
```css
/* Staggered entrance transition */
.metric-fade-entrance {
  opacity: 0;
  transform: translateY(15px);
  transition: opacity 0.5s cubic-bezier(0.16, 1, 0.3, 1), transform 0.5s cubic-bezier(0.16, 1, 0.3, 1) !important;
}

.metric-fade-entrance.animate-show {
  opacity: 1;
  transform: translateY(0);
}
```

### JS Initialization & Triggering
```javascript
function triggerDashboardMetricsAnimation() {
  const cards = Array.from(document.querySelectorAll('#view-dashboard .market-pulse, #view-dashboard .metric-tile-card'));
  cards.forEach((card, i) => {
    card.classList.remove('animate-show');
    card.classList.add('metric-fade-entrance');
    card.style.transitionDelay = `${i * 65}ms`;
    // Force reflow
    void card.offsetHeight;
  });
  
  requestAnimationFrame(() => {
    cards.forEach(card => {
      card.classList.add('animate-show');
    });
  });
}
```

## Testing Strategy
- Manual verification via the browser to verify:
  1. Smooth fade-in and translation upward of all dashboard metric cards when the app is first loaded.
  2. Sequential staggering effect with ~65ms step delays.
  3. Re-triggering of the animation when switching from other workspaces (e.g., Watchlist, RRG, Intraday) back to the Dashboard.
- Motion preferences compatibility: The animation respects `prefers-reduced-motion` settings (handled by existing media queries in `polish-overrides.css`).

## Boundaries
- **Always do:** Apply transition delays dynamically to avoid hardcoding selectors; ensure perfect contrast; handle fallback values gracefully if elements are missing from the DOM.
- **Ask first:** Modifying core layout elements or changing general container structure.
- **Never do:** Use blocking timers or synchronous sleep loops; break existing responsive layout rules.

## Success Criteria
- [ ] All 7 dashboard metric cards (Regime Gauge + 6 KPI tiles) fade in sequentially.
- [ ] Staggered timing runs smoothly with no visible stutter or flickering.
- [ ] Switching between workspaces and back to Dashboard correctly re-animates the cards.
- [ ] Reduced motion settings are fully respected.
