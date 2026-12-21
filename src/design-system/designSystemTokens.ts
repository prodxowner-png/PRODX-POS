/**
 * PRODX POS — Canonical Design System Foundation Contract & Typed Metadata
 *
 * Keeps runtime TypeScript consumers, documentation, DTCG JSON exports,
 * and CSS foundation tokens strictly synchronized.
 * Presentation-layer contract only: never alters financial, inventory,
 * auth, RBAC, tenant-scoping, or offline-sync authority.
 */

import type { NavRoute } from '../domain/routes';
import { ZIndexManager } from '../utils/ZIndexManager';

export type DensityMode = 'compact' | 'comfortable' | 'spacious';
export type DensityPreference = 'auto' | DensityMode;

export interface DensityProfile {
  id: DensityMode;
  label: { th: string; en: string };
  scale: number;
  controlMinBlockPx: number;
  primaryControlMinBlockPx: number;
  tableRowMinBlockPx: number;
  cardPadPx: number;
  panelPadPx: number;
  gridGapPx: number;
  sectionGapPx: number;
  recommendedFor: string[];
}

export const TOUCH_TARGET_INVARIANTS = {
  wcagMinimumPx: 44,
  posPrimaryPreferredPx: 48,
  adjacentSpacingMinPx: 8,
} as const;

export const DENSITY_PROFILES: Record<DensityMode, DensityProfile> = {
  compact: {
    id: 'compact',
    label: { th: 'กะทัดรัด (Back-office / Data Table)', en: 'Compact (Data-Dense)' },
    scale: 0.85,
    controlMinBlockPx: 44,
    primaryControlMinBlockPx: 44,
    tableRowMinBlockPx: 44,
    cardPadPx: 12,
    panelPadPx: 16,
    gridGapPx: 8,
    sectionGapPx: 16,
    recommendedFor: ['orders', 'inventory', 'audit', 'admin', 'infrastructure', 'tasks'],
  },
  comfortable: {
    id: 'comfortable',
    label: { th: 'มาตรฐาน POS (Cashier / Touch)', en: 'Comfortable (POS Standard)' },
    scale: 1,
    controlMinBlockPx: 44,
    primaryControlMinBlockPx: 48,
    tableRowMinBlockPx: 48,
    cardPadPx: 16,
    panelPadPx: 20,
    gridGapPx: 12,
    sectionGapPx: 24,
    recommendedFor: ['pos', 'dashboard', 'shift', 'customers', 'settings'],
  },
  spacious: {
    id: 'spacious',
    label: { th: 'โปร่งชัด (KDS / Customer Display / Auth)', en: 'Spacious (Glanceable)' },
    scale: 1.2,
    controlMinBlockPx: 48,
    primaryControlMinBlockPx: 52,
    tableRowMinBlockPx: 56,
    cardPadPx: 24,
    panelPadPx: 28,
    gridGapPx: 20,
    sectionGapPx: 32,
    recommendedFor: ['kds', 'kitchen', 'customerDisplay', 'auth'],
  },
};

export const MODULE_DENSITY_DEFAULTS: Record<NavRoute, DensityMode> = {
  pos: 'comfortable',
  dashboard: 'comfortable',
  orders: 'compact',
  inventory: 'compact',
  customers: 'comfortable',
  shift: 'comfortable',
  audit: 'compact',
  settings: 'comfortable',
  kitchen: 'spacious',
  kds: 'spacious',
  tasks: 'compact',
  infrastructure: 'compact',
  admin: 'compact',
};

export const LAYOUT_BREAKPOINTS = {
  mobileMaxPx: 767,
  tabletMinPx: 768,
  tabletMaxPx: 1279,
  desktopMinPx: 1280,
  wideMinPx: 1536,
} as const;

export const LAYOUT_SHELL_METRICS = {
  sidebarWidthPx: 280,
  sidebarCollapsedPx: 72,
  topNavHeightPx: 64,
  breadcrumbHeightPx: 40,
  statusBarHeightPx: 32,
  bottomNavHeightPx: 64,
  posCartMinWidthPx: 344,
  posCartMaxWidthPx: 420,
} as const;

export const MOTION_CONTRACT = {
  durationsMs: {
    instant: 80,
    fast: 140,
    base: 200,
    moderate: 280,
    slow: 380,
    feedback: 1200,
  },
  easings: {
    standard: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    enter: 'cubic-bezier(0.16, 1, 0.3, 1)',
    exit: 'cubic-bezier(0.4, 0, 1, 1)',
    tactile: 'cubic-bezier(0.25, 1, 0.5, 1)',
  },
  maxFlashesPerSecond: 3,
} as const;

export const Z_INDEX_CSS_MAPPING = {
  '--ds-z-background': ZIndexManager.background,
  '--ds-z-base': ZIndexManager.base,
  '--ds-z-sticky': ZIndexManager.sticky,
  '--ds-z-dropdown-backdrop': ZIndexManager.dropdownBackdrop,
  '--ds-z-overlay': ZIndexManager.overlay,
  '--ds-z-header': ZIndexManager.header,
  '--ds-z-dropdown': ZIndexManager.dropdown,
  '--ds-z-modal': ZIndexManager.modal,
  '--ds-z-toast': ZIndexManager.toast,
  '--ds-z-scanner-overlay': ZIndexManager.scannerOverlay,
  '--ds-z-scanner-notification': ZIndexManager.scannerNotification,
} as const;

export const REQUIRED_FOUNDATION_TOKENS = [
  // Extended color / chart / scrim
  '--ds-chart-1',
  '--ds-chart-2',
  '--ds-chart-3',
  '--ds-chart-4',
  '--ds-chart-5',
  '--ds-chart-6',
  '--ds-scrim',
  '--ds-glass-bg',
  '--ds-glass-border',
  // Typography
  '--ds-font-sans',
  '--ds-font-mono',
  '--ds-type-xs',
  '--ds-type-sm',
  '--ds-type-md',
  '--ds-type-lg',
  '--ds-type-xl',
  '--ds-type-2xl',
  '--ds-type-3xl',
  '--ds-type-display',
  '--ds-leading-none',
  '--ds-leading-tight',
  '--ds-leading-snug',
  '--ds-leading-normal',
  '--ds-leading-relaxed',
  '--ds-tracking-tighter',
  '--ds-tracking-tight',
  '--ds-tracking-normal',
  '--ds-tracking-wide',
  '--ds-tracking-wider',
  '--ds-weight-regular',
  '--ds-weight-medium',
  '--ds-weight-semibold',
  '--ds-weight-bold',
  '--ds-weight-extrabold',
  '--ds-measure-compact',
  '--ds-measure-prose',
  // Spacing
  '--ds-space-0',
  '--ds-space-1',
  '--ds-space-2',
  '--ds-space-3',
  '--ds-space-4',
  '--ds-space-5',
  '--ds-space-6',
  '--ds-space-8',
  '--ds-space-10',
  '--ds-space-12',
  '--ds-space-16',
  '--ds-space-20',
  '--ds-space-24',
  // Radius
  '--ds-radius-xs',
  '--ds-radius-sm',
  '--ds-radius-md',
  '--ds-radius-lg',
  '--ds-radius-xl',
  '--ds-radius-2xl',
  '--ds-radius-pill',
  // Elevation
  '--ds-shadow-0',
  '--ds-shadow-1',
  '--ds-shadow-2',
  '--ds-shadow-3',
  '--ds-shadow-cta',
  '--ds-shadow-focus',
  // Z-Index
  '--ds-z-background',
  '--ds-z-base',
  '--ds-z-sticky',
  '--ds-z-dropdown-backdrop',
  '--ds-z-overlay',
  '--ds-z-header',
  '--ds-z-dropdown',
  '--ds-z-modal',
  '--ds-z-toast',
  '--ds-z-scanner-overlay',
  '--ds-z-scanner-notification',
  // Layout
  '--ds-shell-sidebar-width',
  '--ds-shell-sidebar-collapsed',
  '--ds-shell-topnav-height',
  '--ds-shell-breadcrumb-height',
  '--ds-shell-statusbar-height',
  '--ds-shell-bottom-nav-height',
  '--ds-pos-cart-width',
  '--ds-container-sm',
  '--ds-container-md',
  '--ds-container-lg',
  '--ds-container-xl',
  '--ds-container-2xl',
  '--ds-safe-top',
  '--ds-safe-right',
  '--ds-safe-bottom',
  '--ds-safe-left',
  // Touch & Density
  '--ds-touch-min',
  '--ds-touch-pos',
  '--ds-touch-gap',
  '--ds-density-scale',
  '--ds-control-min-block',
  '--ds-control-primary-min-block',
  '--ds-control-pad-inline',
  '--ds-control-pad-block',
  '--ds-card-pad',
  '--ds-panel-pad',
  '--ds-grid-gap',
  '--ds-section-gap',
  '--ds-table-row-min-block',
  '--ds-table-cell-pad-inline',
  '--ds-table-cell-pad-block',
  // Motion
  '--ds-duration-instant',
  '--ds-duration-fast',
  '--ds-duration-base',
  '--ds-duration-moderate',
  '--ds-duration-slow',
  '--ds-duration-feedback',
  '--ds-ease-standard',
  '--ds-ease-enter',
  '--ds-ease-exit',
  '--ds-ease-tactile',
] as const;

export const REQUIRED_DARK_FOUNDATION_OVERRIDES = [
  '--ds-chart-1',
  '--ds-chart-2',
  '--ds-chart-3',
  '--ds-chart-4',
  '--ds-chart-5',
  '--ds-chart-6',
  '--ds-scrim',
  '--ds-glass-bg',
  '--ds-glass-border',
  '--ds-shadow-1',
  '--ds-shadow-2',
  '--ds-shadow-3',
  '--ds-shadow-cta',
  '--ds-shadow-focus',
] as const;

export interface FoundationTokenValidationResult {
  missingRootTokens: string[];
  missingDarkOverrides: string[];
  missingDensityScopes: DensityMode[];
  zIndexMismatches: Array<{ token: string; expected: number; actual: number | null }>;
  respectsReducedMotion: boolean;
  avoidsGlobalZeroMsHack: boolean;
  zoomSafeClampScale: boolean;
}

function extractRuleBlock(cssContent: string, selectorPattern: RegExp): string {
  const match = cssContent.match(selectorPattern);
  return match ? match[1] : '';
}

export function validateFoundationTokenContract(
  cssContent: string,
): FoundationTokenValidationResult {
  const rootBlock = extractRuleBlock(cssContent, /:root\s*\{([^}]+)\}/s);
  const darkBlock = extractRuleBlock(
    cssContent,
    /(?::root\.dark,\s*\.dark,\s*\[data-theme="dark"\]|:root\.dark|\.dark|\[data-theme="dark"\])\s*\{([^}]+)\}/s,
  );

  const missingRootTokens = REQUIRED_FOUNDATION_TOKENS.filter(
    (token) => !new RegExp(`${token}\\s*:`, 'm').test(rootBlock),
  );

  const missingDarkOverrides = REQUIRED_DARK_FOUNDATION_OVERRIDES.filter(
    (token) => !new RegExp(`${token}\\s*:`, 'm').test(darkBlock),
  );

  const densityModes: DensityMode[] = ['compact', 'comfortable', 'spacious'];
  const missingDensityScopes = densityModes.filter(
    (mode) => !new RegExp(`\\[data-density="${mode}"\\]\\s*\\{`).test(cssContent),
  );

  const zIndexMismatches: Array<{ token: string; expected: number; actual: number | null }> = [];
  for (const [token, expected] of Object.entries(Z_INDEX_CSS_MAPPING)) {
    const match = rootBlock.match(new RegExp(`${token}\\s*:\\s*(\\d+)\\s*;`));
    const actual = match ? Number(match[1]) : null;
    if (actual !== expected) {
      zIndexMismatches.push({ token, expected, actual });
    }
  }

  const respectsReducedMotion = /@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/.test(
    cssContent,
  );
  const avoidsGlobalZeroMsHack = !/animation-duration\s*:\s*0\.01ms/i.test(cssContent);

  // Verify every --ds-type-* clamp() uses rem + vw in middle term and max <= 2.5 * min (WCAG 1.4.4)
  const clampMatches = [...rootBlock.matchAll(/--ds-type-[a-z0-9-]+\s*:\s*clamp\(([^)]+)\)\s*;/g)];
  const zoomSafeClampScale =
    clampMatches.length > 0 &&
    clampMatches.every(([, args]) => {
      const parts = args.split(',').map((p) => p.trim());
      if (parts.length !== 3) return false;
      const minMatch = parts[0].match(/^([\d.]+)rem$/);
      const maxMatch = parts[2].match(/^([\d.]+)rem$/);
      const hasRemAndVw = /rem\s*\+\s*[\d.]+vw/.test(parts[1]);
      if (!minMatch || !maxMatch || !hasRemAndVw) return false;
      const minVal = parseFloat(minMatch[1]);
      const maxVal = parseFloat(maxMatch[1]);
      return minVal > 0 && maxVal / minVal <= 2.5;
    });

  return {
    missingRootTokens,
    missingDarkOverrides,
    missingDensityScopes,
    zIndexMismatches,
    respectsReducedMotion,
    avoidsGlobalZeroMsHack,
    zoomSafeClampScale,
  };
}

/**
 * Parses arbitrary persisted/external density preference safely (fails closed to 'auto').
 */
export function parseDensityPreference(raw: unknown): DensityPreference {
  if (raw === 'compact' || raw === 'comfortable' || raw === 'spacious' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

/**
 * Resolves the concrete operational DensityMode for a given route.
 * Explicit user overrides ('compact' | 'comfortable' | 'spacious') win;
 * 'auto' delegates to MODULE_DENSITY_DEFAULTS for the active route.
 */
export function resolveDensityForRoute(
  preference: DensityPreference,
  route?: NavRoute,
): DensityMode {
  if (preference !== 'auto') {
    return preference;
  }
  return route ? MODULE_DENSITY_DEFAULTS[route] : 'comfortable';
}

/**
 * Applies a density profile to a target element (defaults to document.documentElement).
 * Presentation-only helper; safe in non-DOM/SSR environments.
 */
export function applyDensityMode(density: DensityMode, target?: HTMLElement | null): void {
  const el = target ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return;
  el.setAttribute('data-density', density);
}
