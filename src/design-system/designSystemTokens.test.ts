import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DENSITY_PROFILES,
  LAYOUT_BREAKPOINTS,
  MODULE_DENSITY_DEFAULTS,
  MOTION_CONTRACT,
  TOUCH_TARGET_INVARIANTS,
  parseDensityPreference,
  resolveDensityForRoute,
  validateFoundationTokenContract,
} from './designSystemTokens';
import { ZIndexManager } from '../utils/ZIndexManager';
import type { NavRoute } from '../domain/routes';

const tokensCss = readFileSync(resolve(process.cwd(), 'src/design-system/tokens.css'), 'utf8');
const indexCss = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
const dtcgJsonRaw = readFileSync(resolve(process.cwd(), 'design-system/prodx-pos/tokens.json'), 'utf8');
const appShellSource = readFileSync(resolve(process.cwd(), 'src/components/layout/AppShell.tsx'), 'utf8');
const productCardSource = readFileSync(resolve(process.cwd(), 'src/modules/pos/ProductCard.tsx'), 'utf8');
const appearanceTabSource = readFileSync(
  resolve(process.cwd(), 'src/modules/settings/components/AppearanceSettingsTab.tsx'),
  'utf8',
);

test('foundation stylesheet declares all required tokens, dark overrides, and 3 density scopes', () => {
  const result = validateFoundationTokenContract(tokensCss);
  assert.deepEqual(result.missingRootTokens, []);
  assert.deepEqual(result.missingDarkOverrides, []);
  assert.deepEqual(result.missingDensityScopes, []);
});

test('foundation z-index CSS tokens stay strictly 1:1 synchronized with ZIndexManager', () => {
  const result = validateFoundationTokenContract(tokensCss);
  assert.deepEqual(result.zIndexMismatches, []);
});

test('foundation typography clamp() scale satisfies WCAG 1.4.4 zoom safety (rem+vw and max <= 2.5x min)', () => {
  const result = validateFoundationTokenContract(tokensCss);
  assert.equal(result.zoomSafeClampScale, true);
});

test('foundation motion contract respects prefers-reduced-motion without global 0.01ms hack', () => {
  const result = validateFoundationTokenContract(tokensCss);
  assert.equal(result.respectsReducedMotion, true);
  assert.equal(result.avoidsGlobalZeroMsHack, true);
  assert.ok(
    MOTION_CONTRACT.durationsMs.fast < MOTION_CONTRACT.durationsMs.moderate,
    'Exit/fast transitions must be faster than overlay entrance transitions',
  );
  assert.ok(MOTION_CONTRACT.maxFlashesPerSecond <= 3);
});

test('all 3 density profiles enforce WCAG 2.2 AA touch target floor (>= 44px) and cover every NavRoute', () => {
  for (const profile of Object.values(DENSITY_PROFILES)) {
    assert.ok(
      profile.controlMinBlockPx >= TOUCH_TARGET_INVARIANTS.wcagMinimumPx,
      `Density "${profile.id}" controlMinBlockPx (${profile.controlMinBlockPx}) must be >= 44px`,
    );
    assert.ok(
      profile.primaryControlMinBlockPx >= TOUCH_TARGET_INVARIANTS.wcagMinimumPx,
      `Density "${profile.id}" primaryControlMinBlockPx (${profile.primaryControlMinBlockPx}) must be >= 44px`,
    );
    assert.ok(
      profile.tableRowMinBlockPx >= TOUCH_TARGET_INVARIANTS.wcagMinimumPx,
      `Density "${profile.id}" tableRowMinBlockPx (${profile.tableRowMinBlockPx}) must be >= 44px`,
    );
  }

  const allRoutes: NavRoute[] = [
    'dashboard',
    'pos',
    'orders',
    'inventory',
    'customers',
    'shift',
    'audit',
    'settings',
    'kitchen',
    'kds',
    'tasks',
    'infrastructure',
    'admin',
  ];
  for (const route of allRoutes) {
    assert.ok(
      MODULE_DENSITY_DEFAULTS[route] in DENSITY_PROFILES,
      `Route "${route}" must map to a valid density mode`,
    );
  }

  assert.ok(LAYOUT_BREAKPOINTS.mobileMaxPx < LAYOUT_BREAKPOINTS.tabletMinPx);
  assert.ok(LAYOUT_BREAKPOINTS.tabletMaxPx < LAYOUT_BREAKPOINTS.desktopMinPx);
});

test('density preference parser fails closed to auto and route resolver respects overrides', () => {
  assert.equal(parseDensityPreference('compact'), 'compact');
  assert.equal(parseDensityPreference('comfortable'), 'comfortable');
  assert.equal(parseDensityPreference('spacious'), 'spacious');
  assert.equal(parseDensityPreference('auto'), 'auto');
  assert.equal(parseDensityPreference(undefined), 'auto');
  assert.equal(parseDensityPreference('invalid-value'), 'auto');

  assert.equal(resolveDensityForRoute('auto', 'pos'), 'comfortable');
  assert.equal(resolveDensityForRoute('auto', 'orders'), 'compact');
  assert.equal(resolveDensityForRoute('auto', 'inventory'), 'compact');
  assert.equal(resolveDensityForRoute('auto', 'kds'), 'spacious');
  assert.equal(resolveDensityForRoute('auto'), 'comfortable');
  assert.equal(resolveDensityForRoute('compact', 'kds'), 'compact');
  assert.equal(resolveDensityForRoute('spacious', 'orders'), 'spacious');
});

test('W3C DTCG tokens.json parses cleanly and stays synchronized with canonical brand palette and ZIndexManager', () => {
  const dtcg = JSON.parse(dtcgJsonRaw);
  assert.equal(dtcg.color.primitive.green['800'].$value, '#183d32');
  assert.equal(dtcg.color.primitive.cream['100'].$value, '#f7f1e8');
  assert.equal(dtcg.color.primitive.orange['500'].$value, '#e8894a');
  assert.equal(dtcg.color.primitive.ink['900'].$value, '#20242b');
  assert.equal(dtcg.color.semantic.light.ctaText.$value, '{color.primitive.ink.900}');
  assert.equal(dtcg.color.semantic.dark.ctaText.$value, '{color.primitive.ink.900}');

  assert.equal(dtcg.zIndex.modal.$value, ZIndexManager.modal);
  assert.equal(dtcg.zIndex.toast.$value, ZIndexManager.toast);
  assert.equal(dtcg.zIndex.scannerNotification.$value, ZIndexManager.scannerNotification);
  assert.equal(dtcg.density.touchInvariants.wcagMinimum.$value, '44px');
});

test('src/index.css imports foundation tokens, registers Tailwind @theme utilities, and guards reduced motion', () => {
  assert.match(indexCss, /@import\s+"\.\/prodx-brand-tokens\.css";/);
  assert.match(indexCss, /@import\s+"\.\/design-system\/tokens\.css";/);
  assert.match(indexCss, /--color-chart-1:\s*var\(--ds-chart-1\);/);
  assert.match(indexCss, /--shadow-ds-1:\s*var\(--ds-shadow-1\);/);
  assert.match(indexCss, /--ease-ds-standard:\s*var\(--ds-ease-standard\);/);
  assert.match(indexCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('critical runtime consumers wire route-aware density, layout tokens, container queries, and dynamic preset count', () => {
  assert.match(appShellSource, /resolveDensityForRoute\(densityPreference,\s*currentRoute\)/);
  assert.match(appShellSource, /data-density=\{activeDensity\}/);
  assert.match(appShellSource, /ds-container-workspace/);
  assert.match(appShellSource, /--ds-shell-sidebar-width/);
  assert.match(appShellSource, /--ds-safe-bottom/);

  assert.match(productCardSource, /ds-container-card/);
  assert.match(productCardSource, /ds-tabular-nums/);
  assert.match(productCardSource, /--ds-card-pad/);
  assert.match(productCardSource, /--ds-touch-min/);

  assert.match(appearanceTabSource, /role="radiogroup"/);
  assert.match(appearanceTabSource, /setDensityPreference/);
  assert.match(appearanceTabSource, /\{THEME_PRESETS\.length\}\s+Presets/);
  assert.doesNotMatch(appearanceTabSource, /\b6 Presets\b/);
});
