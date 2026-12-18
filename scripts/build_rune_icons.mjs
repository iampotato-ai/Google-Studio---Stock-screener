/**
 * Builds self-hosted /static/js/rune-icons.js directly from the installed `runeicons` npm package.
 * Converts Rune Icons' signature Duotone & Normal variants into theme-aware `currentColor` SVG glyphs
 * that adapt seamlessly across all 5 MomentumScan themes (neutral, stone, matcha, gothic, light).
 */
import fs from 'fs';
import path from 'path';
import { getIconById } from 'runeicons';

// Direct mapping from website icon keys -> authentic Rune Icons IDs in `runeicons`
const RUNE_ICON_MAP = {
  // Navigation & Arrows
  'arrow-down': 'arrows-arrow-down',
  'arrow-down-left': 'arrows-arrow-down-left',
  'arrow-down-right': 'arrows-arrow-down-right',
  'arrow-left': 'arrows-arrow-left',
  'arrow-right': 'arrows-arrow-right',
  'arrow-up': 'arrows-arrow-up',
  'arrow-up-left': 'arrows-arrow-up-left',
  'arrow-up-right': 'arrows-arrow-up-right',
  'chevron-down': 'arrows-chevron-down',
  'chevron-left': 'arrows-chevron-left',
  'chevron-right': 'arrows-chevron-right',
  'chevron-up': 'arrows-chevron-up',
  'download': 'arrows-arrow-down-to-line',
  'upload': 'arrows-arrow-up-from-line',
  'external-link': 'indicators-square-arrow-out-up-right',
  'maximize': 'arrows-move',
  'maximize-2': 'arrows-unfold-horizontal',
  'split': 'arrows-unfold-horizontal',
  'rotate-ccw': 'arrows-rotate-ccw',
  'undo-2': 'arrows-rotate-ccw',
  'redo-2': 'arrows-rotate-cw',
  'skip-back': 'arrows-step-back',
  'skip-forward': 'arrows-skip-forward',

  // Metrics & Charts
  'activity': 'metrics-activity',
  'bar-chart-2': 'metrics-chart-bar',
  'line-chart': 'metrics-chart-line',
  'pie-chart': 'metrics-chart-pie',
  'trending-up': 'metrics-trending-up',
  'sliders': 'metrics-sliders-vertical',
  'sliders-horizontal': 'metrics-sliders-horizontal',
  'area-chart': 'metrics-chart-area',

  // Layout & Workspace Chrome
  'layout-dashboard': 'layouts-grid-2x2',
  'layout-grid': 'layouts-layout-grid',
  'table-2': 'layouts-grid-3x3',
  'columns': 'layouts-columns-3',
  'columns-3': 'layouts-columns-3',
  'rows': 'layouts-panel-top',
  'layers': 'layouts-layers-2',
  'menu': 'layouts-menu',
  'sidebar': 'layouts-panel-left',
  'panel-left-close': 'layouts-panel-left-close',
  'panel-right': 'layouts-panel-right-close',
  'grip-vertical': 'layouts-grip-vertical',
  'grip-horizontal': 'layouts-grip-horizontal',

  // Indicators & Status
  'check': 'indicators-check',
  'check-circle': 'indicators-circle-check',
  'alert-circle': 'indicators-circle-alert',
  'alert-triangle': 'indicators-triangle-alert',
  'help-circle': 'indicators-circle-question-mark',
  'info': 'indicators-info',
  'plus': 'indicators-plus',
  'minus': 'indicators-minus',
  'x': 'indicators-x',
  'x-circle': 'indicators-circle-x',

  // Documents & Files
  'book-open': 'documents-book-bookmark',
  'clipboard': 'documents-clipboard',
  'list': 'documents-clipboard-list',
  'file-plus': 'documents-file-plus',
  'file-text': 'documents-file-text',
  'newspaper': 'documents-library',
  'folder': 'documents-folder',
  'save': 'documents-save',
  'inbox': 'documents-inbox',
  'archive': 'documents-archive',

  // Code, Network & Data
  'compass': 'code-compass',
  'copy': 'code-copy',
  'git-compare': 'code-git-branch',
  'network': 'other-globe',
  'database': 'code-server',
  'link': 'code-link',
  'terminal': 'code-terminal',

  // Identity, Security & Users
  'lock': 'identity-lock',
  'unlock': 'identity-lock-open',
  'shield': 'identity-shield',
  'shield-check': 'identity-shield-check',
  'shield-alert': 'identity-shield-x',
  'users': 'identity-users',
  'log-in': 'identity-log-in',
  'log-out': 'identity-log-out',

  // Actions & Tools
  'bookmark': 'tools-bookmark',
  'edit-2': 'tools-pencil',
  'filter': 'tools-funnel',
  'pin': 'tools-map-pin',
  'search': 'tools-search',
  'settings': 'tools-settings',
  'sparkles': 'tools-sparkles',
  'star': 'tools-star',
  'trash': 'tools-trash',
  'trash-2': 'tools-trash-2',
  'bell-off': 'tools-bell-off',
  'heart': 'tools-heart',
  'flag': 'tools-flag',
  'home': 'tools-house',
  'share-2': 'tools-share-2',

  // Time & Schedule
  'calendar': 'schedule-calendar',
  'calendar-clock': 'schedule-clock-alert',
  'clock': 'schedule-clock',
  'history': 'schedule-history',
  'refresh-cw': 'schedule-refresh-cw',

  // Playback, Media & Senses
  'camera': 'playback-camera',
  'pause': 'playback-pause',
  'play': 'playback-play',
  'volume-x': 'playback-volume-off',
  'eye': 'senses-eye',
  'eye-off': 'senses-eye-off',

  // Finance, Weather & Misc
  'tag': 'money-tag',
  'indian-rupee': 'money-indian-rupee',
  'wallet': 'money-wallet',
  'sunrise': 'nature-sunrise',
  'sun': 'nature-sun',
  'moon': 'nature-moon',
  'zap': 'other-zap',
  'globe': 'other-globe',
};

// Specialized trading & UI glyphs not yet in runeicons@0.1.0,
// hand-authored on the exact Rune Icons 24x24 duotone specification
// (stroke-width="2", round caps/joins, translucent .rune-duo-fill interior).
const CUSTOM_RUNE_GLYPHS = {
  'align-justify': {
    normal: '<path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<path d="M3 6h18M3 18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3 12h18" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/>',
  },
  'anchor': {
    normal: '<circle cx="12" cy="5" r="3" stroke="currentColor" stroke-width="2"/><path d="M12 8v13M5 12H2a10 10 0 0 0 20 0h-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<circle cx="12" cy="5" r="3" fill="currentColor" class="rune-duo-fill"/><circle cx="12" cy="5" r="3" stroke="currentColor" stroke-width="2"/><path d="M12 8v13" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/><path d="M5 12H2a10 10 0 0 0 20 0h-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'award': {
    normal: '<circle cx="12" cy="8" r="6" stroke="currentColor" stroke-width="2"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<circle cx="12" cy="8" r="6" fill="currentColor" class="rune-duo-fill"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><circle cx="12" cy="8" r="6" stroke="currentColor" stroke-width="2"/>',
  },
  'bar-chart-3': {
    normal: '<path d="M3 3v18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M18 17V9M13 17V5M8 17v-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M3 3v18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><path d="M18 17V9M13 17V5M8 17v-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'bell': {
    normal: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9Z" fill="currentColor" class="rune-duo-fill"/><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'bell-plus': {
    normal: '<path d="M19.3 14.8C20.1 16.4 21 17 21 17H3s3-2 3-9a6 6 0 0 1 8-5.66M10.3 21a1.94 1.94 0 0 0 3.4 0M18 5v6M15 8h6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M6 8a6 6 0 0 1 8-5.66L19.3 14.8C20.1 16.4 21 17 21 17H3s3-2 3-9Z" fill="currentColor" class="rune-duo-fill"/><path d="M19.3 14.8C20.1 16.4 21 17 21 17H3s3-2 3-9a6 6 0 0 1 8-5.66M10.3 21a1.94 1.94 0 0 0 3.4 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><path d="M18 5v6M15 8h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'bell-ring': {
    normal: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0M4 2C2.8 3.7 2 5.7 2 8M22 8c0-2.3-.8-4.3-2-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9Z" fill="currentColor" class="rune-duo-fill"/><path d="M4 2C2.8 3.7 2 5.7 2 8M22 8c0-2.3-.8-4.3-2-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'book-plus': {
    normal: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20M12 7v6M9 10h6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v14H6.5A2.5 2.5 0 0 0 4 19.5Z" fill="currentColor" class="rune-duo-fill"/><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><path d="M12 7v6M9 10h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'bookmark-plus': {
    normal: '<path d="M19 21 12 17 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16ZM12 7v6M9 10h6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M19 21 12 17 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z" fill="currentColor" class="rune-duo-fill"/><path d="M19 21 12 17 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><path d="M12 7v6M9 10h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'briefcase': {
    normal: '<rect x="2" y="7" width="20" height="14" rx="2" stroke="currentColor" stroke-width="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<rect x="2" y="7" width="20" height="14" rx="2" fill="currentColor" class="rune-duo-fill"/><rect x="2" y="7" width="20" height="14" rx="2" stroke="currentColor" stroke-width="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/>',
  },
  'candlestick-chart': {
    normal: '<path d="M9 5v4M9 15v2M17 3v2M17 13v4M3 3v18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><rect x="7" y="9" width="4" height="6" rx="1" stroke="currentColor" stroke-width="2"/><rect x="15" y="5" width="4" height="8" rx="1" stroke="currentColor" stroke-width="2"/>',
    duotone: '<rect x="7" y="9" width="4" height="6" rx="1" fill="currentColor" class="rune-duo-fill"/><rect x="15" y="5" width="4" height="8" rx="1" fill="currentColor" class="rune-duo-fill"/><path d="M3 3v18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><path d="M9 5v4M9 15v2M17 3v2M17 13v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><rect x="7" y="9" width="4" height="6" rx="1" stroke="currentColor" stroke-width="2"/><rect x="15" y="5" width="4" height="8" rx="1" stroke="currentColor" stroke-width="2"/>',
  },
  'cpu': {
    normal: '<rect x="4" y="4" width="16" height="16" rx="2" stroke="currentColor" stroke-width="2"/><rect x="9" y="9" width="6" height="6" rx="1" stroke="currentColor" stroke-width="2"/><path d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" class="rune-duo-fill"/><path d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/><rect x="4" y="4" width="16" height="16" rx="2" stroke="currentColor" stroke-width="2"/><rect x="9" y="9" width="6" height="6" rx="1" stroke="currentColor" stroke-width="2"/>',
  },
  'crosshair': {
    normal: '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M22 12h-4M6 12H2M12 6V2M12 22v-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<circle cx="12" cy="12" r="9" fill="currentColor" class="rune-duo-fill"/><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" class="rune-duo-stroke"/><path d="M22 12h-4M6 12H2M12 6V2M12 22v-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  },
  'crown': {
    normal: '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294zM5 21h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" fill="currentColor" class="rune-duo-fill"/><path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 21h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/>',
  },
  'flame': {
    normal: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" fill="currentColor" class="rune-duo-fill"/><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'lightbulb': {
    normal: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5Z" fill="currentColor" class="rune-duo-fill"/><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 18h6M10 22h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/>',
  },
  'list-plus': {
    normal: '<path d="M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M11 12H3M16 6H3M16 18H3" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/><path d="M18 9v6M21 12h-6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'loader': {
    normal: '<path d="M12 2v4M16.2 7.8l2.9-2.9M18 12h4M16.2 16.2l2.9 2.9M12 18v4M4.9 19.1l2.9-2.9M2 12h4M4.9 4.9l2.9 2.9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<path d="M12 2v4M18 12h4M12 18v4M2 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M16.2 7.8l2.9-2.9M16.2 16.2l2.9 2.9M4.9 19.1l2.9-2.9M4.9 4.9l2.9 2.9" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/>',
  },
  'loader-2': {
    normal: '<path d="M21 12a9 9 0 1 1-6.219-8.56" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" class="rune-duo-stroke"/><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'magnet': {
    normal: '<path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15ZM5 8l4 4M12 15l4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15Z" fill="currentColor" class="rune-duo-fill"/><path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15ZM5 8l4 4M12 15l4 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'megaphone': {
    normal: '<path d="m3 11 18-5v12L3 14v-3ZM11.6 16.8a3 3 0 1 1-5.8-1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="m3 11 18-5v12L3 14v-3Z" fill="currentColor" class="rune-duo-fill"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/><path d="m3 11 18-5v12L3 14v-3Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'more-horizontal': {
    normal: '<circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/><circle cx="5" cy="12" r="1.5" fill="currentColor"/>',
    duotone: '<circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor" class="rune-duo-stroke"/><circle cx="5" cy="12" r="1.6" fill="currentColor" class="rune-duo-stroke"/>',
  },
  'percent': {
    normal: '<path d="M19 5 5 19" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="6.5" cy="6.5" r="2.5" stroke="currentColor" stroke-width="2"/><circle cx="17.5" cy="17.5" r="2.5" stroke="currentColor" stroke-width="2"/>',
    duotone: '<circle cx="6.5" cy="6.5" r="2.5" fill="currentColor" class="rune-duo-fill"/><circle cx="17.5" cy="17.5" r="2.5" fill="currentColor" class="rune-duo-fill"/><path d="M19 5 5 19" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/><circle cx="6.5" cy="6.5" r="2.5" stroke="currentColor" stroke-width="2"/><circle cx="17.5" cy="17.5" r="2.5" stroke="currentColor" stroke-width="2"/>',
  },
  'plus-square': {
    normal: '<rect x="3" y="3" width="18" height="18" rx="3" stroke="currentColor" stroke-width="2"/><path d="M8 12h8M12 8v8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<rect x="3" y="3" width="18" height="18" rx="3" fill="currentColor" class="rune-duo-fill"/><rect x="3" y="3" width="18" height="18" rx="3" stroke="currentColor" stroke-width="2" class="rune-duo-stroke"/><path d="M8 12h8M12 8v8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'radar': {
    normal: '<path d="M19.07 4.93A10 10 0 0 0 6.99 3.34M4 6h.01M2.29 9.62A10 10 0 1 0 21.31 8.35M16.24 7.76A6 6 0 1 0 8.23 16.67M12 12l7.07-7.07" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="2" stroke="currentColor" stroke-width="2"/>',
    duotone: '<circle cx="12" cy="12" r="9.5" fill="currentColor" class="rune-duo-fill"/><path d="M19.07 4.93A10 10 0 0 0 6.99 3.34M2.29 9.62A10 10 0 1 0 21.31 8.35M16.24 7.76A6 6 0 1 0 8.23 16.67" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/><path d="M12 12l7.07-7.07" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="2" stroke="currentColor" stroke-width="2"/>',
  },
  'rewind': {
    normal: '<polygon points="11 19 2 12 11 5 11 19" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><polygon points="22 19 13 12 22 5 22 19" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<polygon points="11 19 2 12 11 5 11 19" fill="currentColor" class="rune-duo-fill"/><polygon points="22 19 13 12 22 5 22 19" fill="currentColor" class="rune-duo-fill"/><polygon points="11 19 2 12 11 5 11 19" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><polygon points="22 19 13 12 22 5 22 19" stroke="currentColor" stroke-width="2" stroke-linejoin="round" class="rune-duo-stroke"/>',
  },
  'rocket': {
    normal: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09ZM12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2ZM9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z" fill="currentColor" class="rune-duo-fill"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09ZM12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  },
  'ruler': {
    normal: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0ZM14.5 12.5l2-2M11.5 9.5l2-2M8.5 6.5l2-2M17.5 15.5l2-2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z" fill="currentColor" class="rune-duo-fill"/><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.5 12.5l2-2M11.5 9.5l2-2M8.5 6.5l2-2M17.5 15.5l2-2" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="rune-duo-stroke"/>',
  },
  'square': {
    normal: '<rect x="3" y="3" width="18" height="18" rx="3" stroke="currentColor" stroke-width="2"/>',
    duotone: '<rect x="3" y="3" width="18" height="18" rx="3" fill="currentColor" class="rune-duo-fill"/><rect x="3" y="3" width="18" height="18" rx="3" stroke="currentColor" stroke-width="2"/>',
  },
  'target': {
    normal: '<circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2" stroke="currentColor" stroke-width="2"/>',
    duotone: '<circle cx="12" cy="12" r="6" fill="currentColor" class="rune-duo-fill"/><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2" class="rune-duo-stroke"/><circle cx="12" cy="12" r="6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  },
  'type': {
    normal: '<path d="M4 7V4h16v3M9 20h6M12 4v16" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    duotone: '<path d="M4 7V4h16v3M9 20h6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="rune-duo-stroke"/><path d="M12 4v16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'zoom-in': {
    normal: '<circle cx="11" cy="11" r="8" stroke="currentColor" stroke-width="2"/><path d="m21 21-4.35-4.35M11 8v6M8 11h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<circle cx="11" cy="11" r="8" fill="currentColor" class="rune-duo-fill"/><circle cx="11" cy="11" r="8" stroke="currentColor" stroke-width="2" class="rune-duo-stroke"/><path d="m21 21-4.35-4.35M11 8v6M8 11h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
  'zoom-out': {
    normal: '<circle cx="11" cy="11" r="8" stroke="currentColor" stroke-width="2"/><path d="m21 21-4.35-4.35M8 11h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    duotone: '<circle cx="11" cy="11" r="8" fill="currentColor" class="rune-duo-fill"/><circle cx="11" cy="11" r="8" stroke="currentColor" stroke-width="2" class="rune-duo-stroke"/><path d="m21 21-4.35-4.35M8 11h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  },
};

function stripBoilerplate(markup) {
  let s = (markup || '')
    .replace(/\r?\n/g, '')
    .replace(/<defs>[\s\S]*?<\/defs>/g, '')
    .replace(/<mask[^>]*>[\s\S]*?<\/mask>/g, '')
    .replace(/\s+clip-path="url\([^"]+\)"/g, '')
    .replace(/\s+mask="url\([^"]+\)"/g, '')
    .replace(/^<g fill="none">/, '')
    .replace(/<\/g>$/, '')
    .replace(/<g>\s*/g, '')
    .replace(/\s*<\/g>/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return s;
}

function adaptDuotoneMarkup(rawDuo, rawNorm, runeId) {
  const norm = stripBoilerplate(rawNorm);
  if (!rawDuo) return norm;
  const duo = stripBoilerplate(rawDuo);

  // Special fix for upstream Rune Icons glyphs where duotone has reversed fill/stroke or missing tile
  if (runeId === 'layouts-layout-grid') {
    // Use crisp 4-tile normal outline with translucent duotone fills on diagonal tiles
    const fills = norm.replace(/stroke="currentColor"[^/]*/g, 'fill="currentColor" class="rune-duo-fill"');
    return `${fills}${norm}`;
  }
  if (runeId === 'layouts-grid-2x2') {
    // In upstream, fill="#DDDDDD" is the interior and stroke="#A4A5A6" is the frame/cross.
    // Invert cleanly: translucent interior fill + crisp frame stroke.
    return duo
      .replace(/fill="#(?:DDDDDD|D9D9D9|F3F3F3)"/gi, 'fill="currentColor" class="rune-duo-fill"')
      .replace(/stroke="#A4A5A6"/gi, 'stroke="currentColor"');
  }

  const hasPrimary = /#(?:DDDDDD|D9D9D9|F3F3F3)/i.test(duo);
  const hasSecondary = /#A4A5A6/i.test(duo);
  const hasStroke = /\bstroke="/i.test(duo);

  // Case 1: Duotone only has filled shapes without any outline stroke (e.g., zap, star, bookmark, settings)
  // Composite translucent duotone fill underneath crisp normal outline!
  if (!hasStroke && norm) {
    const fillLayer = duo
      .replace(/fill="#(?:A4A5A6|DDDDDD|D9D9D9|F3F3F3)"/gi, 'fill="currentColor" class="rune-duo-fill"');
    return `${fillLayer}${norm}`;
  }

  // Case 2: Duotone has fill="#A4A5A6" + stroke="#DDDDDD" (e.g., search, shield-check)
  // Keep crisp primary stroke, make fill translucent, and ensure outline around filled container if needed
  let adapted = duo
    .replace(/stroke="#(?:DDDDDD|D9D9D9|F3F3F3)"/gi, 'stroke="currentColor"')
    .replace(/fill="#(?:DDDDDD|D9D9D9|F3F3F3)"/gi, 'fill="currentColor" class="rune-duo-fill"')
    .replace(/fill="#A4A5A6"/gi, 'fill="currentColor" class="rune-duo-fill"')
    .replace(/stroke="#A4A5A6"/gi, hasPrimary ? 'stroke="currentColor" class="rune-duo-stroke"' : 'stroke="currentColor"');

  // If the glyph had filled body without a border stroke (like search magnifying lens or shield),
  // layer the subtle normal outline stroke so it remains crisp on Light Mode too!
  if (/class="rune-duo-fill"/.test(adapted) && norm) {
    return `${adapted}${norm.replace(/stroke="currentColor"/g, 'stroke="currentColor" class="rune-duo-outline"')}`;
  }

  // Case 3: Pure two-tone strokes (e.g., trending-up, chart-bar, refresh-cw, file-text)
  if (!hasPrimary && hasSecondary) {
    return adapted.replace(/class="rune-duo-stroke"/g, '');
  }
  return adapted;
}

const compiledIcons = {};
let fromRuneCount = 0;
let customCount = 0;

for (const [key, runeId] of Object.entries(RUNE_ICON_MAP)) {
  const ic = getIconById(runeId);
  if (!ic) {
    throw new Error(`Rune icon ID not found in package: ${runeId} (for key ${key})`);
  }
  const norm = stripBoilerplate(ic.variants?.normal?.markup || '');
  const duo = adaptDuotoneMarkup(ic.variants?.duotone?.markup || '', ic.variants?.normal?.markup || '', runeId);
  compiledIcons[key] = {
    r: runeId,
    d: duo || norm,
    n: norm || duo,
  };
  fromRuneCount++;
}

for (const [key, glyph] of Object.entries(CUSTOM_RUNE_GLYPHS)) {
  compiledIcons[key] = {
    r: `custom-${key}`,
    d: glyph.duotone,
    n: glyph.normal,
  };
  customCount++;
}

// Verify every data-lucide / data-rune icon across templates/ and static/js/ is covered
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(html|js)$/.test(e.name) && !p.endsWith('rune-icons.js')) out.push(p);
  }
  return out;
}

const missing = new Set();
for (const f of [...walk('templates'), ...walk('static/js')]) {
  const txt = fs.readFileSync(f, 'utf8');
  for (const m of txt.matchAll(/data-(?:lucide|rune)=["']([a-z0-9-]+)["']/g)) {
    if (!compiledIcons[m[1]]) missing.add(m[1]);
  }
}

if (missing.size > 0) {
  console.error('MISSING ICONS:', [...missing]);
  process.exit(1);
}

const runtime = `/*!
 * MomentumScan Rune Icons Runtime (sourced from runeicons.com — Apache-2.0)
 * Generated from npm package \`runeicons\` (${fromRuneCount} native Rune Icons + ${customCount} Rune-matched trading glyphs)
 */
(function (global) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var ICONS = ${JSON.stringify(compiledIcons)};

  var DEFAULT_STYLE = 'duotone';

  function parseSvgInner(markup) {
    var wrapper = document.createElementNS(SVG_NS, 'svg');
    wrapper.innerHTML = markup;
    return wrapper;
  }

  function renderElement(el, opts) {
    if (!el || el.nodeType !== 1) return;
    var name = el.getAttribute('data-rune') || el.getAttribute('data-lucide');
    if (!name) return;

    var key = String(name).trim().toLowerCase();
    var entry = ICONS[key];
    if (!entry) {
      // Graceful fallback to circle-dot / info glyph so UI never renders blank boxes
      entry = ICONS['info'];
    }

    var stylePref =
      el.getAttribute('data-rune-style') ||
      (opts && opts.style) ||
      document.documentElement.getAttribute('data-icon-style') ||
      DEFAULT_STYLE;

    var markup = stylePref === 'normal' ? entry.n : entry.d;
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('data-rune-icon', key);
    svg.setAttribute('data-rune-id', entry.r);
    svg.setAttribute('data-rune-style', stylePref);

    // Copy original attributes (id, style, title, aria-*, data-*, class)
    var attrs = el.attributes;
    var origClass = '';
    var hasWidth = false;
    var hasHeight = false;
    for (var i = 0; i < attrs.length; i++) {
      var a = attrs[i];
      if (a.name === 'data-lucide' || a.name === 'data-rune' || a.name === 'data-rune-style') continue;
      if (a.name === 'class') {
        origClass = a.value;
        continue;
      }
      if (a.name === 'width') hasWidth = true;
      if (a.name === 'height') hasHeight = true;
      svg.setAttribute(a.name, a.value);
    }

    if (opts && opts.attrs) {
      var extraKeys = Object.keys(opts.attrs);
      for (var k = 0; k < extraKeys.length; k++) {
        var ek = extraKeys[k];
        if (ek === 'class') {
          origClass = origClass ? origClass + ' ' + opts.attrs[ek] : opts.attrs[ek];
        } else if (!svg.hasAttribute(ek)) {
          svg.setAttribute(ek, opts.attrs[ek]);
        }
      }
    }

    if (!hasWidth) svg.setAttribute('width', '24');
    if (!hasHeight) svg.setAttribute('height', '24');

    var cls = 'rune-icon rune-icon-' + key + ' lucide lucide-' + key;
    if (origClass) cls += ' ' + origClass;
    svg.setAttribute('class', cls);

    var parsed = parseSvgInner(markup);
    while (parsed.firstChild) {
      svg.appendChild(parsed.firstChild);
    }

    if (el.parentNode) {
      el.parentNode.replaceChild(svg, el);
    }
  }

  function createIcons(options) {
    var opts = options || {};
    var targets = [];

    if (Array.isArray(opts.nodes) || (opts.nodes && typeof opts.nodes.length === 'number')) {
      for (var i = 0; i < opts.nodes.length; i++) {
        var node = opts.nodes[i];
        if (!node || node.nodeType !== 1) continue;
        if (node.hasAttribute('data-rune') || node.hasAttribute('data-lucide')) {
          targets.push(node);
        }
        var nested = node.querySelectorAll('[data-rune], [data-lucide]');
        for (var j = 0; j < nested.length; j++) targets.push(nested[j]);
      }
    } else {
      var root = opts.root || document;
      if (root && typeof root.querySelectorAll === 'function') {
        if (root.nodeType === 1 && (root.hasAttribute('data-rune') || root.hasAttribute('data-lucide'))) {
          targets.push(root);
        }
        var found = root.querySelectorAll('[data-rune], [data-lucide]');
        for (var n = 0; n < found.length; n++) targets.push(found[n]);
      }
    }

    for (var t = 0; t < targets.length; t++) {
      renderElement(targets[t], opts);
    }
  }

  var api = {
    version: '1.0.0',
    source: 'runeicons.com',
    icons: ICONS,
    createIcons: createIcons,
    renderIcon: function (name, style) {
      var key = String(name || '').trim().toLowerCase();
      var entry = ICONS[key] || ICONS['info'];
      var markup = style === 'normal' ? entry.n : entry.d;
      return '<svg xmlns="' + SVG_NS + '" viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true" class="rune-icon rune-icon-' + key + '">' + markup + '</svg>';
    },
  };

  global.runeIcons = api;
  // Drop-in compatibility shim so every existing window.lucide.createIcons() call renders Rune Icons
  global.lucide = api;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        createIcons();
      });
    } else {
      createIcons();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
`;

const outPath = path.join('static', 'js', 'rune-icons.js');
fs.writeFileSync(outPath, runtime, 'utf8');
console.log(`Built ${outPath}: ${(Buffer.byteLength(runtime) / 1024).toFixed(1)} KB (${fromRuneCount} native Rune Icons + ${customCount} Rune-matched trading glyphs, 0 missing icons).`);
