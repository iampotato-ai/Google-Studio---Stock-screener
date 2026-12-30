/**
 * Theme Radar Legacy Entry Retired (Phase P2.3)
 *
 * Theme Radar now loads as native ES modules from:
 *   /static/js/theme-radar/index.js
 *
 * Removed from DASHBOARD_JS_BUNDLES['workspaces-bundle.js'] in server.ts.
 * This file is kept only as a harmless non-recursive compatibility placeholder
 * in case any external bookmark or test script requests /static/js/theme-radar.js.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  if (typeof window.initThemeRadarWorkspace !== 'function') {
    window.initThemeRadarWorkspace = function () {
      if (typeof window.__themeRadarReady === 'function') {
        window.__themeRadarReady();
      } else {
        window.__themeRadarPendingInit = true;
      }
    };
  }
})();
