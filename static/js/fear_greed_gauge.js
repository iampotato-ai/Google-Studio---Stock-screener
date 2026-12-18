/**
 * India Fear & Greed Index Breadth Tile Controller
 */
(function() {
  'use strict';

  function getStyleSuffix(score) {
    if (score < 25) return 'extreme-fear';
    if (score < 45) return 'fear';
    if (score <= 55) return 'neutral';
    if (score <= 75) return 'greed';
    return 'extreme-greed';
  }

  async function fetchFearGreedData(forceRefresh = false) {
    try {
      const url = `/api/v1/fear-greed-index${forceRefresh ? '?refresh=true' : ''}`;
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return await response.json();
    } catch (err) {
      console.warn('[FearGreed] Failed to fetch India Fear & Greed index:', err);
      return {
        success: false,
        score: 50,
        label: 'Neutral',
        sub_indicators: {
          momentum: 50.0,
          strength: 50.0,
          breadth: 50.0,
          volatility: 50.0,
          ad_momentum: 50.0
        }
      };
    }
  }

  function updateTileUI(data) {
    window.indiaFearGreedData = data;
    const score = Math.max(0, Math.min(100, Math.round(data.score ?? 50)));
    const label = data.label || 'Neutral';
    const sub = data.sub_indicators || {};
    const suffix = getStyleSuffix(score);

    // 1. Badge Pill
    const badgeEl = document.getElementById('fg-badge');
    if (badgeEl) {
      badgeEl.textContent = label.toUpperCase();
      badgeEl.className = `fg-badge-pill badge-${suffix}`;
    }

    // 2. Score Big Value (keep .odo class intact while updating semantic tone class)
    const scoreValEl = document.getElementById('fg-score-val');
    if (scoreValEl) {
      scoreValEl.classList.remove(
        'fg-val-extreme-fear',
        'fg-val-fear',
        'fg-val-neutral',
        'fg-val-greed',
        'fg-val-extreme-greed'
      );
      scoreValEl.classList.add(`fg-val-${suffix}`);
      if (window.CommandOdometer) {
        window.CommandOdometer.set(scoreValEl, score, {
          digits: 3,
          decimals: 0,
          group: false,
          introFromZero: true
        });
      } else {
        scoreValEl.textContent = score;
      }
    }

    // 3. Progress Bar Fill
    const fillEl = document.getElementById('fg-score-fill');
    if (fillEl) {
      fillEl.style.width = `${score}%`;
      fillEl.className = `mini-progress-fill fg-fill-${suffix}`;
    }

    // 4. Sub Caption
    const captionEl = document.getElementById('fg-sub-caption');
    if (captionEl) {
      if (data.is_eod && data.session_date) {
        captionEl.textContent = `${label} sentiment • EOD (${data.session_date})`;
      } else {
        captionEl.textContent = `${label} sentiment`;
      }
    }

    // 5. Popover Sub-Indicators
    const setSubVal = (id, raw) => {
      const el = document.getElementById(id);
      if (!el) return;
      const val = Number(raw ?? 50);
      if (window.CommandOdometer) {
        window.CommandOdometer.set(el, val, { digits: 3, decimals: 1, group: false, instant: true });
      } else {
        el.textContent = val.toFixed(1);
      }
    };
    setSubVal('fg-pop-momentum', sub.momentum);
    setSubVal('fg-pop-strength', sub.strength);
    setSubVal('fg-pop-breadth', sub.breadth);
    setSubVal('fg-pop-volatility', sub.volatility);
    setSubVal('fg-pop-ad', sub.ad_momentum);
  }

  async function initFearGreedTile() {
    const data = await fetchFearGreedData();
    updateTileUI(data);

    // Refresh every 15 minutes automatically
    setInterval(async () => {
      const freshData = await fetchFearGreedData();
      updateTileUI(freshData);
    }, 15 * 60 * 1000);
  }

  window.refreshFearGreedTile = async function() {
    const data = await fetchFearGreedData(true);
    updateTileUI(data);
  };

  function bindPopoverTouchToggle() {
    const card = document.getElementById('fg-tile-card');
    if (!card || card.dataset.touchBound) return;
    card.dataset.touchBound = '1';

    card.addEventListener('click', (e) => {
      e.stopPropagation();
      card.classList.toggle('popover-open');
    });

    document.addEventListener('click', (e) => {
      if (!card.contains(e.target)) {
        card.classList.remove('popover-open');
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindPopoverTouchToggle();
    initFearGreedTile();
  });
})();
