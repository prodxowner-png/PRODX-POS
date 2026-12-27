import React, { useState, useEffect } from 'react';
import {
  ShoppingCart,
  ReceiptText,
  Boxes,
  Banknote,
  Menu,
} from 'lucide-react';
import { TopNav } from './TopNav';
import { Sidebar, NavRoute } from './Sidebar';
import { StatusBar } from './StatusBar';
import { OfflineBanner } from './OfflineBanner';
import { BackgroundLayer } from './BackgroundLayer';
import { Drawer } from '../common/Drawer';
import { ToastContainer } from '../common/ToastContainer';
import { LockScreenModal } from '../auth/LockScreenModal';
import { GlobalBreadcrumb } from './GlobalBreadcrumb';
import { useOfflineStatus } from '../../context/OfflineContext';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';

const CommandPalette = React.lazy(() =>
  import('../common/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const HoldOrdersModal = React.lazy(() =>
  import('../../modules/pos/HoldOrdersModal').then((m) => ({ default: m.HoldOrdersModal }))
);
const SyncActivityPanel = React.lazy(() =>
  import('../sync/SyncActivityPanel').then((m) => ({ default: m.SyncActivityPanel }))
);

export interface AppShellProps {
  currentRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  onOpenAdminConsole?: () => void;
  children: React.ReactNode;
}

const SIDEBAR_COLLAPSE_STORAGE_KEY = 'prodx_desktop_sidebar_collapsed';

export const AppShell: React.FC<AppShellProps> = ({
  currentRoute,
  onNavigate,
  onOpenAdminConsole,
  children,
}) => {
  const { isSyncActivityOpen, closeSyncActivity, toggleSyncActivity } = useOfflineStatus();
  const { language } = useLanguage();
  const { isLocked } = useAuth();
  const isThai = language === 'th';
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isHoldModalOpen, setIsHoldModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const toggleDesktopSidebar = React.useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSE_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage quota / privacy mode restrictions
      }
      return next;
    });
  }, []);

  // Sync desktop sidebar collapse state to root attribute so floating desktop widgets stay aligned
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.desktopSidebar = isSidebarCollapsed ? 'collapsed' : 'expanded';
    return () => {
      delete document.documentElement.dataset.desktopSidebar;
    };
  }, [isSidebarCollapsed]);
  
  // Health Monitoring & Recovery State
  const [hasRenderError, setHasRenderError] = useState(false);
  const [loadingStartTime] = useState(Date.now());
  const [isStuck, setIsStuck] = useState(false);
  const [isFirstRenderDone, setIsFirstRenderDone] = useState(false);

  // Monitor for "stuck" loading or empty content
  useEffect(() => {
    if (!children) {
      const timer = setTimeout(() => {
        console.error(`[AppShell Health] UI Hang Detected: Route '${currentRoute}' failed to provide content for 5 seconds.`);
        setIsStuck(true);
      }, 5000);
      return () => clearTimeout(timer);
    } else {
      setIsStuck(false);
      if (!isFirstRenderDone) {
        setIsFirstRenderDone(true);
        const bootTime = Date.now() - loadingStartTime;
        console.info(`[AppShell Health] UI Ready: Route '${currentRoute}' rendered successfully in ${bootTime}ms.`);
      }
    }
  }, [children, currentRoute, isFirstRenderDone, loadingStartTime]);

  // Global accelerators: Ctrl+K / Cmd+K (Palette), Ctrl+B / Cmd+B (Desktop Sidebar Rail), Alt+S / Ctrl+Shift+S (Sync Activity)
  useEffect(() => {
    if (isLocked) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const target = e.target as HTMLElement | null;
      const isEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      const hasOpenDialog = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));

      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        if (hasOpenDialog && !isCommandPaletteOpen) return;
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      } else if (
        !hasOpenDialog &&
        !isEditable &&
        !e.altKey &&
        !e.shiftKey &&
        (e.metaKey || e.ctrlKey) &&
        (e.key === 'b' || e.key === 'B')
      ) {
        e.preventDefault();
        toggleDesktopSidebar();
      } else if (
        !hasOpenDialog &&
        ((e.altKey && (e.key === 's' || e.key === 'S')) ||
          ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 's' || e.key === 'S')))
      ) {
        e.preventDefault();
        toggleSyncActivity();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLocked, isCommandPaletteOpen, toggleDesktopSidebar, toggleSyncActivity]);

  return (
    <div className="relative flex h-[100dvh] w-full overflow-hidden bg-background text-text font-sans">
      {/* WCAG 2.2 Bypass Blocks Skip Link for Desktop Keyboard Navigation */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-card focus:text-text focus:font-bold focus:text-xs focus:border focus:border-primary focus:shadow-lg"
      >
        {isThai ? 'ข้ามไปยังเนื้อหาหลัก' : 'Skip to main content'}
      </a>

      {/* High-Tech Enterprise Persistent Background Mesh */}
      <BackgroundLayer />

      {/* Desktop Persistent Sidebar (collapsible icon rail 72px vs 236px at lg / 272px at xl+) */}
      <div
        className={`hidden lg:block h-full shrink-0 relative bg-card transition-[width] duration-200 ease-out motion-reduce:transition-none ${
          isSidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-[236px] xl:w-[272px]'
        }`}
      >
        <Sidebar
          currentRoute={currentRoute}
          onNavigate={onNavigate}
          onOpenAdminConsole={onOpenAdminConsole}
          isCollapsed={isSidebarCollapsed}
          onToggleCollapse={toggleDesktopSidebar}
        />
      </div>

      {/* Mobile Drawer Navigation */}
      <Drawer
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        title="PRODX POS Navigation"
        side="left"
        width="w-[280px]"
        noPadding={true}
      >
        <div className="h-full flex flex-col overflow-y-auto no-scrollbar w-full">
          <Sidebar
            currentRoute={currentRoute}
            onNavigate={onNavigate}
            onOpenAdminConsole={onOpenAdminConsole}
            onCloseMobile={() => setIsMobileMenuOpen(false)}
          />
        </div>
      </Drawer>

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative">
        {/* Top Navigation */}
        <TopNav
          currentRoute={currentRoute}
          onNavigate={onNavigate}
          onOpenAdminConsole={onOpenAdminConsole}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
          onOpenHoldModal={() => setIsHoldModalOpen(true)}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />

        {/* Global Navigation Breadcrumb Bar (hidden on ultra-short mobile landscape viewports) */}
        <div className="[@media(max-height:460px)]:hidden shrink-0">
          <GlobalBreadcrumb currentRoute={currentRoute} onNavigate={onNavigate} />
        </div>

        {/* Offline & Outbox Notice Banner */}
        <OfflineBanner />

        {/* Dynamic Route Content */}
        <main id="main-content" tabIndex={-1} className="flex-1 min-h-0 relative flex flex-col min-w-0 overflow-hidden w-full max-w-full focus:outline-none">
          {isStuck ? (
            <div role="status" className="flex-1 flex flex-col items-center justify-center p-6 text-center">
              <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-4">
                <div className="w-8 h-8 rounded-full border-4 border-amber-500 border-t-transparent animate-spin motion-reduce:animate-none" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-bold text-text mb-2">
                {isThai ? 'กำลังรอการโหลดข้อมูล...' : 'Waiting for view to load...'}
              </h2>
              <p className="text-sm text-text/60 max-w-md mb-6">
                {isThai ? (
                  <>
                    ระบบกำลังพยายามโหลดหน้า <span className="font-mono tabular-nums font-bold text-amber-500 uppercase">{currentRoute}</span> หากค้างนานเกินไป โปรดลองกดปุ่มรีเซ็ตด้านล่าง
                  </>
                ) : (
                  <>
                    Loading <span className="font-mono tabular-nums font-bold text-amber-500 uppercase">{currentRoute}</span> is taking longer than expected. Use an option below to recover.
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-primary text-primary-foreground font-bold text-sm shadow-md hover:bg-primary-dark transition-all cursor-pointer active:scale-95"
                >
                  {isThai ? 'โหลดหน้าเว็บใหม่ (Reload)' : 'Reload Application'}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl border border-border bg-card text-text/80 font-bold text-sm hover:bg-background transition-all cursor-pointer active:scale-95"
                >
                  {isThai ? 'กลับหน้าขาย (POS)' : 'Return to POS'}
                </button>
              </div>
            </div>
          ) : (
            children
          )}
        </main>

        {/* Mobile & Tablet Touch Quick Navigation Bar (< lg; on POS shown only on tablet-landscape so it never overrides lg:hidden or crowds mobile portrait/short landscape) */}
        <nav
          aria-label="Mobile Quick Navigation"
          className={`${
            currentRoute === 'pos' ? 'hidden tablet-landscape:flex' : 'flex lg:hidden [@media(max-height:460px)]:hidden'
          } min-h-14 pb-[env(safe-area-inset-bottom,0px)] bg-card/95 backdrop-blur-md border-t border-border px-2 items-center justify-around shrink-0 z-20`}
        >
          {(
            [
              {
                id: 'pos' as NavRoute,
                label: isThai ? 'ขาย (POS)' : 'POS',
                icon: ShoppingCart,
              },
              {
                id: 'orders' as NavRoute,
                label: isThai ? 'บิลขาย' : 'Orders',
                icon: ReceiptText,
              },
              {
                id: 'inventory' as NavRoute,
                label: isThai ? 'สต็อก' : 'Stock',
                icon: Boxes,
              },
              {
                id: 'shift' as NavRoute,
                label: isThai ? 'กะเงินสด' : 'Shift',
                icon: Banknote,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = currentRoute === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onNavigate(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex-1 min-h-[44px] py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  active
                    ? 'text-primary font-black bg-primary/10'
                    : 'text-text/60 hover:text-text font-semibold'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="text-[10px] leading-tight truncate max-w-[70px]">
                  {tab.label}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            className="flex-1 min-h-[44px] py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-text/60 hover:text-text font-semibold transition-all cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <Menu className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="text-[10px] leading-tight">
              {isThai ? 'เมนูทั้งหมด' : 'More'}
            </span>
          </button>
        </nav>

        {/* Bottom Diagnostics Bar (hidden on mobile portrait POS where PosMobileSwipeDrawer owns the bottom dock) */}
        <StatusBar className={currentRoute === 'pos' ? 'hidden tablet-landscape:flex lg:flex' : undefined} />
      </div>

      {/* Global Command Palette (Ctrl+K / ⌘K) */}
      {isCommandPaletteOpen && (
        <React.Suspense fallback={null}>
          <CommandPalette
            isOpen={isCommandPaletteOpen}
            onClose={() => setIsCommandPaletteOpen(false)}
            currentRoute={currentRoute}
            onNavigate={onNavigate}
            onOpenHoldModal={() => setIsHoldModalOpen(true)}
          />
        </React.Suspense>
      )}

      {/* Held Orders Modal */}
      {isHoldModalOpen && (
        <React.Suspense fallback={null}>
          <HoldOrdersModal
            isOpen={isHoldModalOpen}
            onClose={() => setIsHoldModalOpen(false)}
          />
        </React.Suspense>
      )}

      {/* Secure Lock Screen / Screensaver Modal */}
      <LockScreenModal />

      {/* Real-time Sync Activity Panel (Local POS Cache <-> Cloud DB) */}
      {isSyncActivityOpen && (
        <React.Suspense fallback={null}>
          <SyncActivityPanel
            isOpen={isSyncActivityOpen}
            onClose={closeSyncActivity}
          />
        </React.Suspense>
      )}

      {/* Global Toast Notifications Container */}
      <ToastContainer />
    </div>
  );
};
