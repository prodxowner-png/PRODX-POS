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

test('Phase 2 operational screens adopt responsive tables, chart palette tokens, KDS spacious SLA, and WCAG controls', () => {
  const ordersSource = readFileSync(resolve(process.cwd(), 'src/modules/orders/OrdersScreen.tsx'), 'utf8');
  const inventorySource = readFileSync(resolve(process.cwd(), 'src/modules/inventory/InventoryScreen.tsx'), 'utf8');
  const dashboardSource = readFileSync(resolve(process.cwd(), 'src/modules/dashboard/DashboardScreen.tsx'), 'utf8');
  const managerKpiSource = readFileSync(
    resolve(process.cwd(), 'src/modules/dashboard/components/ManagerFinancialKPIs.tsx'),
    'utf8',
  );
  const velocityChartSource = readFileSync(
    resolve(process.cwd(), 'src/modules/dashboard/components/HourlyVelocityChart.tsx'),
    'utf8',
  );
  const kdsSource = readFileSync(resolve(process.cwd(), 'src/modules/kds/KitchenDisplayScreen.tsx'), 'utf8');

  // Orders: keyboard-scrollable region, sticky header z-index, density padding, 44px expand control
  assert.match(ordersSource, /tabIndex=\{0\}[\s\S]*?role="region"/);
  assert.match(ordersSource, /z-\[var\(--ds-z-sticky\)\]/);
  assert.match(ordersSource, /--ds-table-cell-pad-block/);
  assert.match(ordersSource, /min-h-\[var\(--ds-touch-min\)\]/);

  // Inventory: keyboard-scrollable region, sticky header, scope="col", accessible select-all checkbox
  assert.match(inventorySource, /tabIndex=\{0\}[\s\S]*?role="region"/);
  assert.match(inventorySource, /z-\[var\(--ds-z-sticky\)\]/);
  assert.match(inventorySource, /scope="col"/);
  assert.match(inventorySource, /Select all products/);
  assert.match(inventorySource, /--ds-table-cell-pad-block/);

  // Dashboard: container workspace, KPI card density/tabular-nums, semantic --ds-chart-* tokens
  assert.match(dashboardSource, /ds-container-workspace/);
  assert.match(dashboardSource, /p-\[var\(--ds-panel-pad\)\]/);
  assert.match(managerKpiSource, /ds-container-card/);
  assert.match(managerKpiSource, /ds-tabular-nums/);
  assert.match(velocityChartSource, /var\(--ds-chart-1\)/);
  assert.match(velocityChartSource, /var\(--ds-chart-3\)/);
  assert.match(velocityChartSource, /var\(--ds-chart-5\)/);

  // KDS: spacious primary touch target, CTA contrast token, tablist, SLA border, no continuous timer spin
  assert.match(kdsSource, /role="tablist"/);
  assert.match(kdsSource, /border-l-4 border-l-danger/);
  assert.match(kdsSource, /min-h-\[var\(--ds-control-primary-min-block\)\]/);
  assert.match(kdsSource, /bg-cta hover:bg-cta-hover active:bg-cta-pressed text-cta-text/);
  assert.doesNotMatch(kdsSource, /<Timer[^>]*animate-spin/);
});

test('Phase 3 screens adopt accessible tables, CFD spacious white QR quiet zone, and Admin Console tokens', () => {
  const shiftSource = readFileSync(resolve(process.cwd(), 'src/modules/shift/ShiftScreen.tsx'), 'utf8');
  const customersSource = readFileSync(resolve(process.cwd(), 'src/modules/customers/CustomersScreen.tsx'), 'utf8');
  const auditSource = readFileSync(resolve(process.cwd(), 'src/modules/audit/AuditScreen.tsx'), 'utf8');
  const cfdSource = readFileSync(
    resolve(process.cwd(), 'src/modules/customerDisplay/CustomerDisplayView.tsx'),
    'utf8',
  );
  const adminLayoutSource = readFileSync(
    resolve(process.cwd(), 'src/modules/admin/AdminConsoleLayout.tsx'),
    'utf8',
  );

  // Shift, Customers, Audit: keyboard-scrollable table region, sticky thead, scope="col", density padding
  for (const [name, src] of [
    ['ShiftScreen', shiftSource],
    ['CustomersScreen', customersSource],
    ['AuditScreen', auditSource],
  ] as const) {
    assert.match(src, /tabIndex=\{0\}[\s\S]*?role="region"/, `${name} must expose keyboard-scrollable table region`);
    assert.match(src, /z-\[var\(--ds-z-sticky\)\]/, `${name} must use sticky header z-index token`);
    assert.match(src, /scope="col"/, `${name} must declare scope="col" on table headers`);
    assert.match(src, /--ds-table-cell-pad-block/, `${name} must consume density table cell padding`);
    assert.match(src, /ds-tabular-nums/, `${name} must apply tabular numerals`);
  }

  // Audit: keyboard row selection and 44px inspector close button
  assert.match(auditSource, /aria-selected=\{isSelected\}/);
  assert.match(auditSource, /min-h-\[var\(--ds-touch-min\)\]/);

  // Customer Display (CFD): spacious density, 100dvh, explicit #ffffff QR quiet zone, display total token
  assert.match(cfdSource, /data-density="spacious"/);
  assert.match(cfdSource, /min-h-\[100dvh\]/);
  assert.match(cfdSource, /bg-\[#ffffff\]/);
  assert.match(cfdSource, /text-\[var\(--ds-type-display\)\]/);
  assert.match(cfdSource, /aria-label=\{isFullscreen/);

  // Admin Console: 100dvh, route-aware admin density, sidebar & header tokens, container workspace
  assert.match(adminLayoutSource, /resolveDensityForRoute\(densityPreference,\s*'admin'\)/);
  assert.match(adminLayoutSource, /data-density=\{adminDensity\}/);
  assert.match(adminLayoutSource, /ds-container-workspace/);
  assert.match(adminLayoutSource, /--ds-shell-sidebar-width/);
  assert.match(adminLayoutSource, /--ds-z-header/);
});

test('Owner Console stylesheet aligns with canonical PRODX brand and foundation tokens', () => {
  const ownerCss = readFileSync(resolve(process.cwd(), 'owner-console/src/styles.css'), 'utf8');
  const ownerHtml = readFileSync(resolve(process.cwd(), 'owner-console/index.html'), 'utf8');

  assert.match(ownerCss, /--brand-cream-100:\s*#f7f1e8;/);
  assert.match(ownerCss, /--brand-night-bg:\s*#12171a;/);
  assert.match(ownerCss, /--brand-orange-500:\s*#e8894a;/);
  assert.match(ownerCss, /--brand-cta-text:\s*var\(--brand-ink-900\);/);
  assert.match(ownerCss, /--on-accent:\s*var\(--brand-cta-text\);/);
  assert.doesNotMatch(ownerCss, /--on-accent:\s*#fff/i);
  assert.doesNotMatch(ownerCss, /0\.01ms\s*!important/i);
  assert.doesNotMatch(ownerCss, /100vh/);
  assert.match(ownerCss, /min-block-size:\s*100dvh;/);
  assert.match(ownerCss, /\.owner-totp-qr\s*\{[^}]*background:\s*#ffffff;/s);
  assert.match(ownerHtml, /data-density="spacious"/);
});

test('Phase 5 full-system sweep covers Auth, Returns, Tasks, and eliminates legacy amber/white contrast & 100vh', () => {
  const loginSource = readFileSync(resolve(process.cwd(), 'src/modules/auth/LoginScreen.tsx'), 'utf8');
  const lockSource = readFileSync(resolve(process.cwd(), 'src/components/auth/LockScreenModal.tsx'), 'utf8');
  const supervisorSource = readFileSync(resolve(process.cwd(), 'src/components/auth/SupervisorAuthModal.tsx'), 'utf8');
  const returnsSource = readFileSync(resolve(process.cwd(), 'src/modules/returns/ReturnsAuthorizationModule.tsx'), 'utf8');
  const tasksSource = readFileSync(resolve(process.cwd(), 'src/modules/tasks/TaskManagementScreen.tsx'), 'utf8');
  const receiptPortalSource = readFileSync(resolve(process.cwd(), 'src/components/receipt/ReceiptValidationPortal.tsx'), 'utf8');

  // Auth & Security: spacious density, 100dvh, scrim/radius tokens, dialog semantics, no legacy blue unlock button
  assert.match(loginSource, /data-density="spacious"/);
  assert.match(loginSource, /min-h-\[100dvh\]/);
  assert.match(lockSource, /data-density="spacious"/);
  assert.match(lockSource, /role="dialog"/);
  assert.match(lockSource, /bg-\[var\(--ds-scrim\)\]/);
  assert.match(lockSource, /ds-tabular-nums/);
  assert.doesNotMatch(lockSource, /bg-blue-600/);
  assert.match(supervisorSource, /data-density="spacious"/);
  assert.match(supervisorSource, /role="alert"/);
  assert.match(supervisorSource, /ds-tabular-nums/);

  // Returns & Tasks: 44px+ touch targets, ds-tabular-nums, canonical text-cta-text (never undefined text-cta-foreground)
  assert.match(returnsSource, /min-w-\[var\(--ds-touch-min\)\]\s+min-h-\[var\(--ds-touch-min\)\]/);
  assert.match(returnsSource, /ds-tabular-nums/);
  assert.match(tasksSource, /ds-container-workspace/);
  assert.match(tasksSource, /min-h-\[80dvh\]/);
  assert.match(tasksSource, /text-cta-text/);
  assert.doesNotMatch(tasksSource, /text-cta-foreground/);
  assert.match(receiptPortalSource, /min-h-\[100dvh\]/);
  assert.doesNotMatch(receiptPortalSource, /min-h-screen/);

  // Sweep files no longer pair bg-amber-500/600 with text-white
  const sweptContrastFiles = [
    'src/components/common/GraphicIcon.tsx',
    'src/modules/admin/OrganizationAuditLogTab.tsx',
    'src/modules/settings/components/HardwareStatusDashboard.tsx',
    'src/modules/settings/components/UserToRoleAssignmentTable.tsx',
    'src/components/admin/HardwareTestSuite.tsx',
    'src/components/admin/InfrastructureDashboard.tsx',
    'src/components/admin/BundleSizeTrendsModule.tsx',
  ];
  for (const relPath of sweptContrastFiles) {
    const src = readFileSync(resolve(process.cwd(), relPath), 'utf8');
    assert.doesNotMatch(
      src,
      /bg-amber-(500|600)[^'"`]*text-white/,
      `${relPath} must not pair bg-amber-500/600 with text-white`,
    );
  }
});
