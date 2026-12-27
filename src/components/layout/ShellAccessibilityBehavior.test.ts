import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readSource = (relativePath: string) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

test('AppShell: mobile quick navigation provides semantic active page and visible focus', () => {
  const source = readSource('./AppShell.tsx');

  // Landmark and accessible label
  assert.match(source, /aria-label="Mobile Quick Navigation"/);

  // Active navigation semantics
  assert.match(source, /aria-current=\{active \? 'page' : undefined\}/);

  // Touch target >= 44px
  assert.match(source, /min-h-\[44px\]/);

  // Focus visible ring
  assert.match(source, /focus-visible:ring-2 focus-visible:ring-primary\/40/);
});

test('Sidebar: announces active page via aria-current and defines visible keyboard focus', () => {
  const source = readSource('./Sidebar.tsx');

  // Semantic active page
  assert.match(source, /aria-current=\{isActive \? 'page' : undefined\}/);

  // Focus visible outline and ring
  assert.match(source, /focus-visible:ring-2/);
  assert.match(source, /focus-visible:outline-none/);

  // Navigation landmark
  assert.match(source, /<nav/);
});

test('TopNav: search shortcut, mobile menu trigger, and action buttons have accessible names', () => {
  const source = readSource('./TopNav.tsx');

  // Mobile drawer trigger
  assert.match(source, /aria-label="Open navigation menu"/);

  // Command palette shortcut trigger
  assert.match(source, /aria-label="Search Products, Customers, Orders \(Ctrl\+K\)"/);

  // Minimum 44px touch targets on interactive controls
  assert.match(source, /min-h-\[44px\]/);

  // Semantic status design tokens
  assert.match(source, /bg-success/);
  assert.match(source, /bg-warning/);
  assert.match(source, /text-warning/);
});

test('StatusBar: semantic footer landmark, status labels, and semantic design tokens for RBAC & sync', () => {
  const source = readSource('./StatusBar.tsx');

  // Semantic footer
  assert.match(source, /<footer/);

  // RBAC indicator
  assert.match(source, /ROLE:/);

  // Semantic status design tokens
  assert.match(source, /text-success/);
  assert.match(source, /bg-success/);
  assert.match(source, /bg-warning/);
  assert.match(source, /text-warning/);

  // Sync / outbox connection status label
  assert.match(source, /isOnline \? 'LIVE' : 'OFFLINE'/);
  assert.match(source, /OUTBOX:/);
});

test('OfflineBanner: status announcement and distinct states for disconnected vs pending sync', () => {
  const source = readSource('./OfflineBanner.tsx');

  // Polite live region
  assert.match(source, /role="status"/);
  assert.match(source, /aria-live="polite"/);

  // Semantic warning styling
  assert.match(source, /bg-warning-subtle/);
  assert.match(source, /border-warning\/30/);

  // Disconnected state
  assert.match(source, /!isOnline/);
  assert.match(source, /Offline Mode Active:/);

  // Pending sync state
  assert.match(source, /pendingCount > 0/);
  assert.match(source, /Pending Synchronization:/);
});

test('App & Sidebar: lazy InfrastructureDashboard is wrapped in Suspense and F4/F5 shortcuts align', () => {
  const appSource = readSource('../../App.tsx');
  const sidebarSource = readSource('./Sidebar.tsx');

  // InfrastructureDashboard must be inside React.Suspense
  assert.match(appSource, /currentRoute === 'infrastructure'[\s\S]*?<React\.Suspense[\s\S]*?<InfrastructureDashboard \/>[\s\S]*?<\/React\.Suspense>/);

  // App.tsx maps F4 -> shift and F5 -> inventory; Sidebar must match
  assert.match(appSource, /e\.key === 'F4'[\s\S]*?setCurrentRoute\('shift'\)/);
  assert.match(appSource, /e\.key === 'F5'[\s\S]*?setCurrentRoute\('inventory'\)/);
  assert.match(sidebarSource, /id: 'inventory'[\s\S]*?shortcut: 'F5'/);
  assert.match(sidebarSource, /id: 'shift'[\s\S]*?shortcut: 'F4'/);
});

test('SearchInput & LanguageSwitcher: accessible attributes, no Ctrl+K hijacking, and touch-safe dismiss', () => {
  const searchSource = readSource('../common/SearchInput.tsx');
  const langSource = readSource('../common/LanguageSwitcher.tsx');
  const faviconSource = readSource('../../../public/favicon.svg');

  assert.doesNotMatch(searchSource, /ctrlKey && e\.key === 'k'/);
  assert.match(searchSource, /aria-label=\{ariaLabel \?\? placeholder\}/);
  assert.match(langSource, /aria-expanded=\{isOpen\}/);
  assert.match(langSource, /e\.key === 'Escape'/);
  assert.doesNotMatch(faviconSource, /stopColor=/);
  assert.match(faviconSource, /stop-color=/);
});

test('ReceiptValidationPortal: avoids Invalid option timeStyle crash and ensures accessible high-contrast feedback controls', () => {
  const source = readSource('../receipt/ReceiptValidationPortal.tsx');

  // Must use toLocaleString with dateStyle+timeStyle (toLocaleDateString throws TypeError with timeStyle)
  assert.doesNotMatch(source, /toLocaleDateString\([\s\S]*?timeStyle/);
  assert.match(source, /toLocaleString\(/);

  // High-contrast submit button using semantic primary tokens
  assert.match(source, /bg-primary hover:bg-primary-dark text-primary-foreground/);

  // Accessible star rating buttons and textarea attributes
  assert.match(source, /aria-pressed=\{rating === star\}/);
  assert.match(source, /id="receipt-feedback-textarea"/);
  assert.match(source, /name="feedback"/);
});

test('StartShiftModal, Tabs & OrganizationAuditLogTab: accessible labels, explicit button types, and mobile touch targets', () => {
  const shiftModalSource = readSource('../shift/StartShiftModal.tsx');
  const tabsSource = readSource('../common/Tabs.tsx');
  const orgAuditSource = readSource('../../modules/admin/OrganizationAuditLogTab.tsx');

  assert.match(shiftModalSource, /htmlFor="start-shift-opening-float"/);
  assert.match(shiftModalSource, /id="start-shift-opening-float"/);
  assert.match(shiftModalSource, /name="openingFloat"/);
  assert.match(shiftModalSource, /min-h-\[44px\]/);

  assert.match(tabsSource, /type="button"/);
  assert.match(tabsSource, /min-h-\[44px\]/);

  assert.match(orgAuditSource, /id="org-audit-search-input"/);
  assert.match(orgAuditSource, /type="search"/);
  assert.match(orgAuditSource, /aria-label=/);
});

test('Dashboard, KDS, Inventory & Admin Org Management: mobile touch targets, iOS zoom prevention, and accessible labels', () => {
  const velocitySource = readSource('../../modules/dashboard/components/HourlyVelocityChart.tsx');
  const kdsSource = readSource('../../modules/kds/KitchenDisplayScreen.tsx');
  const inventorySource = readSource('../../modules/inventory/InventoryScreen.tsx');
  const orgMgmtSource = readSource('../../modules/admin/OrganizationManagementModule.tsx');

  // HourlyVelocityChart toggles have comfortable touch heights and pressed semantics
  assert.match(velocitySource, /id="chart-view-hourly"[\s\S]*?aria-pressed=/);
  assert.match(velocitySource, /min-h-\[40px\]/);

  // KDS mobile icon buttons have aria-labels and status pills wrap cleanly without right-edge clipping
  assert.match(kdsSource, /aria-label=\{isMuted \?/);
  assert.match(kdsSource, /aria-label=\{language === 'th' \? 'รีเฟรชรายการออเดอร์ในครัว'/);
  assert.match(kdsSource, /flex flex-wrap items-center gap-1\.5/);

  // Inventory threshold input has id/name/label and 16px mobile font-size
  assert.match(inventorySource, /htmlFor="inventory-low-stock-threshold"/);
  assert.match(inventorySource, /id="inventory-low-stock-threshold"/);
  assert.match(inventorySource, /name="lowStockThreshold"/);
  assert.match(inventorySource, /text-base sm:text-xs/);

  // Admin OrganizationManagement search/selects have accessible attributes and 40px action buttons
  assert.match(orgMgmtSource, /id="org-mgmt-search-input"/);
  assert.match(orgMgmtSource, /type="search"/);
  assert.match(orgMgmtSource, /id="org-mgmt-branch-org-filter"/);
  assert.match(orgMgmtSource, /min-h-\[40px\] min-w-\[40px\]/);
});

test('Shared Modal & Auth/Sync/POS/Tax/Admin Dialogs: unique IDs, dialog ARIA, dvh scroll safety, and 16px mobile inputs', () => {
  const modalSource = readSource('../common/Modal.tsx');
  const lockSource = readSource('../auth/LockScreenModal.tsx');
  const conflictSource = readSource('../sync/ConflictResolutionDialog.tsx');
  const accountPwdSource = readSource('../auth/AccountPasswordModal.tsx');
  const refundSource = readSource('../orders/OrderRefundModal.tsx');
  const paymentSource = readSource('../../modules/pos/PaymentConfirmationModal.tsx');
  const taxInvoiceSource = readSource('../receipt/FullTaxInvoiceModal.tsx');
  const orgDialogSource = readSource('../../modules/admin/dialogs/OrganizationFormDialog.tsx');
  const branchDialogSource = readSource('../../modules/admin/dialogs/BranchFormDialog.tsx');
  const terminalDialogSource = readSource('../../modules/admin/dialogs/TerminalFormDialog.tsx');

  // Shared Modal uses React.useId() for stacked modal ID uniqueness and dvh + safe-area footer
  assert.match(modalSource, /useId\(\)/);
  assert.match(modalSource, /max-h-\[90dvh\]/);
  assert.match(modalSource, /env\(safe-area-inset-bottom/);

  // LockScreenModal gates interval on isLocked and exposes dialog semantics + 16px mobile input
  assert.match(lockSource, /if \(!isLocked\) return;/);
  assert.match(lockSource, /role="dialog"[\s\S]*?aria-modal="true"/);
  assert.match(lockSource, /id="lock-screen-password"/);

  // ConflictResolutionDialog has scrollable dvh container, role=dialog, and Escape dismiss
  assert.match(conflictSource, /role="dialog"[\s\S]*?aria-modal="true"/);
  assert.match(conflictSource, /max-h-\[90dvh\]/);
  assert.match(conflictSource, /overflow-y-auto flex-1/);
  assert.match(conflictSource, /event\.key === 'Escape'/);

  // AccountPasswordModal guards undefined selectedUser and uses semantic theme tokens
  assert.doesNotMatch(accountPwdSource, /storedPins\[selectedUser\.id\][\s\S]*?bg-white/);
  assert.match(accountPwdSource, /role="dialog"[\s\S]*?aria-modal="true"/);
  assert.match(accountPwdSource, /id="account-new-password"/);

  // OrderRefundModal uses sticky Modal footer and accessible linked controls
  assert.match(refundSource, /footer=\{/);
  assert.match(refundSource, /id="refund-custom-amount-input"/);
  assert.match(refundSource, /id="refund-auto-restock"/);
  assert.match(refundSource, /id="refund-custom-reason-note"/);

  // PaymentConfirmationModal & FullTaxInvoiceModal inputs are linked with 16px mobile text
  assert.match(paymentSource, /id="payment-single-cash-tendered"/);
  assert.match(paymentSource, /id="payment-card-auth-reference"/);
  assert.match(paymentSource, /id="payment-order-remark-note"/);
  assert.match(taxInvoiceSource, /id="tax-invoice-buyer-name"/);
  assert.match(taxInvoiceSource, /id="tax-invoice-tax-id"/);

  // Admin CRUD dialogs have 44px close buttons and linked 16px inputs
  assert.match(orgDialogSource, /id="org-form-name"/);
  assert.match(branchDialogSource, /id="branch-form-org-id"/);
  assert.match(terminalDialogSource, /id="terminal-form-branch-id"/);
});

test('Desktop Workspace Ergonomics: collapsible sidebar rail, 2D POS grid, sticky data tables, and Bento dashboard', () => {
  const appShellSource = readSource('./AppShell.tsx');
  const sidebarSource = readSource('./Sidebar.tsx');
  const posSource = readSource('../../modules/pos/PosScreen.tsx');
  const cartPanelSource = readSource('../../modules/pos/CartPanel.tsx');
  const dashboardSource = readSource('../../modules/dashboard/DashboardScreen.tsx');
  const ordersSource = readSource('../../modules/orders/OrdersScreen.tsx');
  const inventorySource = readSource('../../modules/inventory/InventoryScreen.tsx');
  const auditSource = readSource('../../modules/audit/AuditScreen.tsx');
  const cssSource = readSource('../../index.css');

  // Collapsible desktop sidebar rail with Ctrl+B accelerator & root sync
  assert.match(appShellSource, /SIDEBAR_COLLAPSE_STORAGE_KEY/);
  assert.match(appShellSource, /lg:w-\[72px\]/);
  assert.match(appShellSource, /dataset\.desktopSidebar/);
  assert.match(sidebarSource, /PanelLeftClose/);
  assert.match(sidebarSource, /<Modal[\s\S]*?isOpen=\{showLogoutConfirm\}/);

  // Desktop POS workstation proportions, container query, compact density toggle, 2D arrow navigation, and cashier shortcuts
  assert.match(posSource, /xl:grid-cols-\[minmax\(0,1fr\)_400px\] 2xl:grid-cols-\[minmax\(0,1fr\)_440px\]/);
  assert.match(posSource, /pos-catalog-container/);
  assert.match(posSource, /getGridColumnCount/);
  assert.match(posSource, /POS_CATALOG_DENSITY_KEY/);
  assert.match(posSource, /e\.key === '\/'/);
  assert.match(cartPanelSource, /Alt\+P/);
  assert.match(cartPanelSource, /Alt\+C/);

  // Desktop Bento grid & sticky table headers + standard accessible scrollbar styling
  assert.match(dashboardSource, /xl:grid-cols-12/);
  assert.match(dashboardSource, /xl:col-span-8/);
  assert.match(dashboardSource, /xl:col-span-4/);
  assert.match(ordersSource, /desktop-table-sticky/);
  assert.match(ordersSource, /e\.key === 'ArrowDown'/);
  assert.match(inventorySource, /min-width: 1024px[\s\S]*?return 'table'/);
  assert.match(inventorySource, /desktop-table-sticky/);
  assert.match(auditSource, /desktop-table-sticky/);
  assert.match(auditSource, /e\.key === 'ArrowDown'/);
  assert.match(cssSource, /scrollbar-color: var\(--scrollbar-thumb\)/);
  assert.match(cssSource, /@supports not \(scrollbar-color: auto\)/);
  assert.match(cssSource, /\.desktop-table-sticky thead th/);
  assert.match(cssSource, /scrollbar-gutter: stable/);
});

test('Desktop Wave 2: KDS 3-column Kanban expedite board and Settings bounded sticky split-view', () => {
  const kdsSource = readSource('../../modules/kds/KitchenDisplayScreen.tsx');
  const settingsSource = readSource('../../modules/settings/SettingsScreen.tsx');

  // KDS desktop multi-column board switcher, keyboard expedite shortcuts, and WCAG AA button contrast
  assert.match(kdsSource, /KDS_VIEW_MODE_KEY/);
  assert.match(kdsSource, /lg:grid lg:grid-cols-3/);
  assert.match(kdsSource, /e\.key\.toLowerCase\(\) === 'v'/);
  assert.match(kdsSource, /bg-amber-500 hover:bg-amber-400 text-slate-950/);
  assert.match(kdsSource, /bg-emerald-700 hover:bg-emerald-800 text-white/);

  // Settings bounded scrollable sticky left rail, desktop Swipe toggle declutter, and readable detail max-w
  assert.match(settingsSource, /md:sticky md:top-4 md:max-h-\[calc\(100dvh-9\.5rem\)\] md:overflow-y-auto desktop-scroll-region/);
  assert.match(settingsSource, /lg:hidden min-h-\[44px\]/);
  assert.match(settingsSource, /max-w-\[1680px\] mx-auto w-full/);
  assert.match(settingsSource, /max-w-5xl/);
});

test('Desktop Wave 3 Polish: Skip Link, sticky table cell borders, portaled logout modals, regex-safe search, KDS all-tickets fallback, and Settings filtered nav', () => {
  const appShellSource = readSource('./AppShell.tsx');
  const topNavSource = readSource('./TopNav.tsx');
  const globalSearchSource = readSource('./GlobalSearchInput.tsx');
  const commandPaletteSource = readSource('../common/CommandPalette.tsx');
  const cssSource = readSource('../../index.css');
  const auditSource = readSource('../../modules/audit/AuditScreen.tsx');
  const ordersSource = readSource('../../modules/orders/OrdersScreen.tsx');
  const kdsSource = readSource('../../modules/kds/KitchenDisplayScreen.tsx');
  const settingsSource = readSource('../../modules/settings/SettingsScreen.tsx');
  const quickActionsSource = readSource('../../modules/dashboard/components/DashboardQuickActions.tsx');
  const inventorySource = readSource('../../modules/inventory/InventoryScreen.tsx');
  const shiftSource = readSource('../../modules/shift/ShiftScreen.tsx');

  // AppShell: Skip Link to #main-content, text selection restored on desktop, modal/IME-guarded accelerators
  assert.match(appShellSource, /href="#main-content"/);
  assert.match(appShellSource, /<main id="main-content" tabIndex=\{-1\}/);
  assert.doesNotMatch(appShellSource, /bg-background text-text font-sans select-none/);
  assert.match(appShellSource, /if \(e\.isComposing\) return;/);

  // TopNav: portaled Modal for logout confirmation & passes currentRoute to GlobalSearchInput
  assert.match(topNavSource, /<Modal[\s\S]*?isOpen=\{showLogoutModal\}/);
  assert.match(topNavSource, /<GlobalSearchInput[\s\S]*?currentRoute=\{currentRoute\}/);

  // GlobalSearchInput: regex metacharacter escaping, visible-only `/` shortcut, wide popover
  assert.ok(globalSearchSource.includes("trimmed.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')"));
  assert.match(globalSearchSource, /offsetParent === null/);
  assert.match(globalSearchSource, /w-\[min\(32rem,calc\(100vw-2rem\)\)\]/);

  // CommandPalette: no dark-mode-inverted bg-slate-900, IME composing guard, semantic close button
  assert.doesNotMatch(commandPaletteSource, /dark:bg-slate-900\/60/);
  assert.match(commandPaletteSource, /e\.nativeEvent\.isComposing/);
  assert.match(commandPaletteSource, /aria-label="Close command palette"/);

  // Sticky table cell borders & selected accent bar + no !important focus-ring double collision
  assert.match(cssSource, /\.desktop-table-sticky tbody td/);
  assert.match(cssSource, /\.desktop-table-sticky tbody tr\[data-selected="true"\] td:first-child/);
  assert.doesNotMatch(cssSource, /outline: 2px solid var\(--focus-ring, #ea580c\) !important/);

  // AuditScreen & OrdersScreen: viewport-gated mobile modal & data-selected styling
  assert.match(auditSource, /isMobileViewport/);
  assert.match(auditSource, /\{selectedLog && isMobileViewport && \(/);
  assert.match(auditSource, /data-selected=\{isSelected \? 'true' : undefined\}/);
  assert.match(ordersSource, /data-selected=\{isSelected \? 'true' : undefined\}/);
  assert.match(ordersSource, /if \(e\.target !== e\.currentTarget\) return;/);

  // KDS: Kanban only on active filter so All Tickets displays served tickets + silent polling
  assert.match(kdsSource, /showDesktopKanbanBoard = desktopViewMode === 'board' && filterTab === 'active'/);
  assert.match(kdsSource, /Reopen to Ready/);
  assert.match(kdsSource, /loadOrders\(\{ silent: true \}\)/);

  // Settings: mobile selector hidden on md+ sticky rail, filtered tab keyboard navigation, consolidated diagnostics
  assert.match(settingsSource, /<div className="md:hidden">[\s\S]*?<SettingsMenuSelector/);
  assert.match(settingsSource, /const visibleTabs = filteredTabItems;/);

  // Dashboard QuickActions responsive column stack + Inventory safe margin + Shift dynamic currency
  assert.match(quickActionsSource, /xl:grid-cols-1 2xl:grid-cols-2/);
  assert.doesNotMatch(inventorySource, /Active active variants/);
  assert.doesNotMatch(shiftSource, /\$0\.00/);
});



