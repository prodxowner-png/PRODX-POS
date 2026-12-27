import React, { useState, useEffect } from 'react';
import {
  LayoutGrid,
  ShoppingCart,
  ReceiptText,
  Boxes,
  Users,
  Banknote,
  ShieldCheck,
  Settings,
  ChevronRight,
  LogOut,
  X,
  Shield,
  Lock,
  ChefHat,
  Zap,
  Globe,
  Building2,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useShift } from '../../context/ShiftContext';
import { useLanguage } from '../../context/LanguageContext';
import { formatMoney } from '../../domain/money';
import { ProdxLogo } from '../common/ProdxLogo';
import { Badge } from '../common/Badge';
import { GraphicIcon, GraphicIconColor } from '../common/GraphicIcon';
import { RbacGuard, useRbac } from '../auth/RbacGuard';
import type { NavRoute } from '../../domain/routes';
export type { NavRoute };

export interface SidebarProps {
  currentRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  onOpenAdminConsole?: () => void;
  onCloseMobile?: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

interface NavItemConfig {
  id: NavRoute;
  label: string;
  icon: any;
  color: GraphicIconColor;
  shortcut?: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentRoute,
  onNavigate,
  onOpenAdminConsole,
  onCloseMobile,
  isCollapsed = false,
  onToggleCollapse,
}) => {
  const { session, logout } = useAuth();
  const { canAccessModule, isAdmin, isGeneralUser } = useRbac();
  const { currentShift } = useShift();
  const { language, setLanguage, t } = useLanguage();
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const collapsed = Boolean(isCollapsed && !onCloseMobile);

  useEffect(() => {
    if (!showLogoutConfirm) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowLogoutConfirm(false);
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [showLogoutConfirm]);

  const navItems: NavItemConfig[] = [
    {
      id: 'pos',
      label: t.nav.pos,
      icon: ShoppingCart,
      color: 'primary',
      shortcut: 'F1',
    },
    {
      id: 'dashboard',
      label: t.nav.dashboard,
      icon: LayoutGrid,
      color: 'indigo',
      shortcut: 'F2',
    },
    {
      id: 'kds',
      label: (t.nav as any).kds || (language === 'th' ? 'จอแสดงในครัว (KDS)' : 'Kitchen Display'),
      icon: ChefHat,
      color: 'amber',
      shortcut: 'F10',
    },
    {
      id: 'orders',
      label: t.nav.orders,
      icon: ReceiptText,
      color: 'blue',
      shortcut: 'F3',
    },
    {
      id: 'inventory',
      label: t.nav.inventory,
      icon: Boxes,
      color: 'emerald',
      shortcut: 'F5',
    },
    {
      id: 'shift',
      label: t.nav.shift,
      icon: Banknote,
      color: 'amber',
      shortcut: 'F4',
    },
    {
      id: 'customers',
      label: t.nav.customers,
      icon: Users,
      color: 'purple',
      shortcut: 'F6',
    },
    {
      id: 'audit',
      label: t.nav.audit,
      icon: ShieldCheck,
      color: 'rose',
      shortcut: 'F7',
    },
    {
      id: 'infrastructure',
      label: language === 'th' ? 'ระบบ AI และอุปกรณ์ (Antigravity)' : 'Antigravity AI & PnP',
      icon: Zap,
      color: 'indigo',
    },
    {
      id: 'tasks',
      label: language === 'th' ? 'รายการงาน (Tasks)' : 'Task Manager',
      icon: LayoutGrid,
      color: 'indigo',
    },
    {
      id: 'settings',
      label: t.nav.settings,
      icon: Settings,
      color: 'cyan',
      shortcut: 'F8',
    },
  ];

  const handleNav = (route: NavRoute) => {
    onNavigate(route);
    if (onCloseMobile) onCloseMobile();
  };

  const handleConfirmLogout = () => {
    setShowLogoutConfirm(false);
    logout();
  };

  const currentRole = session?.currentUser?.role;

  return (
    <>
      <aside className="w-full min-w-0 h-full min-h-full bg-card border-r border-border text-text flex flex-col justify-between shrink-0 select-none">
        {/* ส่วนบน: โลโก้ และ รายการเมนู */}
        <div className="flex flex-col min-h-0 flex-1">
          {!onCloseMobile && (
            <div
              className={`h-16 flex items-center border-b border-border shrink-0 min-w-0 ${
                collapsed ? 'px-2 justify-center flex-col gap-0.5' : 'px-3.5 justify-between gap-2'
              }`}
            >
              {collapsed ? (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  aria-expanded={false}
                  aria-label={language === 'th' ? 'ขยายแถบเมนูด้านข้าง (Ctrl+B)' : 'Expand desktop sidebar (Ctrl+B)'}
                  title={language === 'th' ? 'ขยายแถบเมนู (Ctrl+B)' : 'Expand Sidebar (Ctrl+B)'}
                  className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center hover:bg-background/80 text-text/70 hover:text-text transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                >
                  <PanelLeftOpen className="h-5 w-5" aria-hidden="true" />
                </button>
              ) : (
                <>
                  <ProdxLogo variant="horizontal" size="sm" showTagline={true} />
                  <div className="flex items-center gap-1.5 shrink-0">
                    {currentRole && (
                      <Badge
                        variant={currentRole === 'admin' ? 'primary' : currentRole === 'manager' ? 'warning' : 'neutral'}
                        size="sm"
                        className="font-mono tabular-nums uppercase text-[9px] font-black px-2 py-0.5 tracking-wider shrink-0"
                      >
                        {currentRole === 'cashier' ? 'POS ONLY' : currentRole}
                      </Badge>
                    )}
                    {onToggleCollapse && (
                      <button
                        type="button"
                        onClick={onToggleCollapse}
                        aria-expanded={true}
                        aria-label={language === 'th' ? 'ย่อแถบเมนูด้านข้างเป็นแถบไอคอน (Ctrl+B)' : 'Collapse desktop sidebar to icon rail (Ctrl+B)'}
                        title={language === 'th' ? 'ย่อแถบเมนู (Ctrl+B)' : 'Collapse Sidebar (Ctrl+B)'}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-transparent hover:border-border hover:bg-background/80 text-text/60 hover:text-text flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                      >
                        <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* RBAC Policy Tier Banner */}
          <div className={`${collapsed ? 'px-2 pt-2 pb-1' : 'px-3 pt-2.5 pb-1'} shrink-0`}>
            {isGeneralUser ? (
              collapsed ? (
                <div
                  title={language === 'th' ? 'สิทธิ์ User ทั่วไป: เฉพาะหน้า POS' : 'General User: POS-Only Access'}
                  className="min-h-[40px] rounded-xl border border-amber-500/25 bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-amber-400"
                >
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                </div>
              ) : (
                <div className="px-2.5 py-2 rounded-xl border border-amber-500/25 bg-amber-500/10 flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-bold truncate">
                    <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {language === 'th' ? 'สิทธิ์ User ทั่วไป: เฉพาะหน้า POS' : 'General User: POS-Only Access'}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-[9px] uppercase font-black px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 shrink-0">
                    RBAC
                  </span>
                </div>
              )
            ) : isAdmin && onOpenAdminConsole ? (
              <button
                type="button"
                onClick={() => {
                  onOpenAdminConsole();
                  if (onCloseMobile) onCloseMobile();
                }}
                title={language === 'th' ? 'ตั้งค่าระดับองค์กร (Admin Console)' : 'Org Admin Console (/admin)'}
                aria-label={language === 'th' ? 'ตั้งค่าระดับองค์กร (Admin Console)' : 'Org Admin Console (/admin)'}
                className={`w-full min-h-[44px] rounded-xl border border-primary/35 dark:border-brand-border-strong bg-primary/10 dark:bg-brand-surface-selected hover:bg-primary/15 dark:hover:bg-brand-surface-raised text-primary dark:text-brand-text flex items-center text-xs font-bold transition-all cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                  collapsed ? 'justify-center px-0' : 'justify-between gap-2 px-3 py-2'
                }`}
              >
                <span className={`flex items-center ${collapsed ? 'justify-center' : 'gap-2 truncate'}`}>
                  <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!collapsed && (
                    <span className="truncate">
                      {language === 'th' ? 'ตั้งค่าระดับองค์กร (Admin Console)' : 'Org Admin Console (/admin)'}
                    </span>
                  )}
                </span>
                {!collapsed && <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
              </button>
            ) : null}
          </div>

          <nav
            aria-label={language === 'th' ? 'เมนูหลักของระบบ POS' : 'Primary POS navigation'}
            className={`${collapsed ? 'p-2' : 'p-3'} space-y-1.5 overflow-y-auto overflow-x-hidden min-h-0 flex-1 w-full max-w-full overscroll-contain`}
          >
            {navItems
              .filter((item) => (isGeneralUser ? item.id === 'pos' : true))
              .map((item) => {
                const isRestricted = !canAccessModule(item.id);
                const isActive = currentRoute === item.id;
                const IconComp = item.icon;
                const tooltipText = item.shortcut ? `${item.label} (${item.shortcut})` : item.label;

                return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={collapsed ? tooltipText : undefined}
                  title={collapsed ? tooltipText : undefined}
                  onClick={() => handleNav(item.id)}
                  className={`w-full flex items-center min-h-[44px] lg:min-h-[42px] rounded-xl text-sm transition-all duration-150 cursor-pointer active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-cta focus-visible:outline-none ${
                    collapsed ? 'justify-center px-0 py-2' : 'justify-between px-3 py-2'
                  } ${
                    isActive
                      ? 'bg-primary/10 dark:bg-brand-surface-selected border border-primary/40 dark:border-brand-border-strong text-primary dark:text-brand-text font-black shadow-xs'
                      : 'border border-transparent text-text/70 hover:text-text hover:bg-background/80 font-semibold'
                  }`}
                >
                  <div className={`flex items-center min-w-0 ${collapsed ? 'justify-center' : 'gap-3'}`}>
                    <GraphicIcon
                      icon={IconComp}
                      color={item.color}
                      variant={isActive ? 'badge' : 'flat'}
                      size="sm"
                      animateHover={false}
                    />
                    {!collapsed && (
                      <span className="font-bold text-xs truncate whitespace-nowrap text-left flex items-center gap-1.5">
                        {item.label}
                        {isRestricted && (
                          <Lock className={`w-3 h-3 ${isActive ? 'text-primary dark:text-brand-text' : 'text-amber-500/80'} shrink-0`} aria-hidden="true" />
                        )}
                      </span>
                    )}
                  </div>
                  {!onCloseMobile && !collapsed && item.shortcut && (
                    <kbd
                      className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded shrink-0 ml-2 ${
                        isActive
                          ? 'bg-primary/20 dark:bg-brand-surface text-primary dark:text-brand-text font-bold border border-primary/30 dark:border-brand-border-strong'
                          : 'bg-background border border-border text-brand-text-secondary'
                      }`}
                    >
                      {item.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* ส่วนล่าง: Active Shift Card และ Action Dock */}
        <div className={`${collapsed ? 'p-2 space-y-2' : 'p-3.5 space-y-2.5'} border-t border-border shrink-0 bg-card`}>
          {/* การ์ด Active Shift เป็น semantic button เพื่อรองรับ keyboard navigation */}
          <RbacGuard module="shift" hideMode="hidden">
            {collapsed ? (
              <button
                type="button"
                onClick={() => handleNav('shift')}
                aria-label={
                  currentShift
                    ? `${language === 'th' ? 'กะที่กำลังทำงาน' : 'Active Shift'}: ${currentShift.registerId} (${formatMoney(currentShift.expectedCashInDrawer)})`
                    : t.shift.noActiveShift
                }
                title={
                  currentShift
                    ? `${currentShift.registerId} · ${currentShift.cashierName} · ${formatMoney(currentShift.expectedCashInDrawer)}`
                    : t.shift.noActiveShift
                }
                className="w-full min-h-[44px] rounded-xl border border-border bg-background hover:border-primary/50 flex items-center justify-center relative transition-all cursor-pointer shadow-2xs active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
              >
                <Banknote className="h-4 w-4 text-text/80" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className={`absolute top-2 right-2 h-2 w-2 rounded-full ${
                    currentShift ? 'bg-emerald-500 animate-pulse motion-reduce:animate-none' : 'bg-amber-500'
                  }`}
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleNav('shift')}
                className="w-full text-left p-3 rounded-xl border border-border bg-background hover:border-primary/50 transition-all cursor-pointer shadow-2xs active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
              >
                <div className="flex items-center justify-between text-xs font-bold mb-1">
                  <span className="text-text/70">
                    {language === 'th' ? 'กะที่กำลังทำงาน' : 'Active Shift'}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      currentShift ? 'bg-emerald-500 animate-pulse motion-reduce:animate-none' : 'bg-text/30'
                    }`}
                  />
                </div>
                {currentShift ? (
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-text leading-tight truncate">
                      {currentShift.registerId} · {currentShift.cashierName}
                    </div>
                    <div className="text-[11px] font-medium text-text/60 flex items-center justify-between gap-2">
                      <span className="shrink-0">{t.shift.expectedInDrawer}:</span>
                      <span className="font-mono font-bold text-text truncate text-right tabular-nums">
                        {formatMoney(currentShift.expectedCashInDrawer)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-amber-600 dark:text-amber-500 font-bold flex items-center justify-between">
                    <span>{t.shift.noActiveShift}</span>
                    <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </div>
                )}
              </button>
            )}
          </RbacGuard>

          {/* ปุ่มสลับภาษา, ตั้งค่า และ ออกจากระบบ */}
          <div className={collapsed ? 'flex flex-col gap-1.5' : 'flex items-center gap-2'}>
            <button
              type="button"
              onClick={() => {
                const nextLang = language === 'th' ? 'en' : 'th';
                setLanguage(nextLang);
              }}
              aria-label={language === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย'}
              className={`${collapsed ? 'w-full px-0' : 'flex-1 px-3'} min-h-[44px] rounded-xl border border-border bg-background text-xs font-bold text-text hover:bg-background/80 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta`}
              title={language === 'th' ? 'Switch to English' : 'เปลี่ยนเป็นภาษาไทย'}
            >
              <Globe className="h-3.5 w-3.5 text-brand-text-accent shrink-0" aria-hidden="true" />
              {!collapsed && <span>{language === 'th' ? 'EN' : 'TH'}</span>}
            </button>
            {!collapsed && (
              <RbacGuard module="settings" hideMode="hidden">
                <button
                  type="button"
                  onClick={() => handleNav('settings')}
                  className="flex-1 min-h-[44px] px-3 rounded-xl border border-border bg-background text-xs font-bold text-text hover:bg-background/80 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                >
                  <GraphicIcon
                    icon={Settings}
                    color="cyan"
                    variant="flat"
                    size="sm"
                    animateHover={false}
                  />
                  <span className="truncate">{language === 'th' ? 'ตั้งค่า' : 'Settings'}</span>
                </button>
              </RbacGuard>
            )}
          </div>
          
          <button
            type="button"
            onClick={() => setShowLogoutConfirm(true)}
            aria-label={language === 'th' ? 'ออกจากระบบ' : 'Sign Out'}
            title={language === 'th' ? 'ออกจากระบบ' : 'Sign Out'}
            className={`w-full min-h-[44px] ${collapsed ? 'px-0' : 'px-3'} rounded-xl border border-rose-500/20 bg-rose-500/10 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500`}
          >
            <GraphicIcon
              icon={LogOut}
              color="rose"
              variant="flat"
              size="sm"
              animateHover={false}
            />
            {!collapsed && <span className="truncate">{language === 'th' ? 'ออกจากระบบ' : 'Sign Out'}</span>}
          </button>
        </div>
      </aside>

      {/* Logout Confirmation Modal */}
      {showLogoutConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sidebar-logout-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm transition-opacity animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowLogoutConfirm(false);
          }}
        >
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center shadow-xl animate-in zoom-in-95 duration-150">
            <div className="flex justify-end">
              <button
                type="button"
                aria-label={language === 'th' ? 'ปิดหน้าต่างยืนยันการออกจากระบบ' : 'Close sign out confirmation'}
                onClick={() => setShowLogoutConfirm(false)}
                className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-brand-text-secondary hover:text-text hover:bg-background transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="my-2 flex items-center justify-center">
              <GraphicIcon
                icon={LogOut}
                color="rose"
                variant="glow"
                size="lg"
              />
            </div>
            <h3 id="sidebar-logout-title" className="text-base font-bold text-text tracking-tight mt-3">
              {language === 'th' ? 'ต้องการออกจากระบบหรือไม่?' : 'Sign out of POS Terminal?'}
            </h3>
            <p className="text-xs text-text/60 mt-1.5 leading-relaxed font-normal">
              {language === 'th'
                ? `คุณกำลังออกจากระบบในนาม ${session?.currentUser.name || ''} (${session?.registerId || ''}) ระบบจะล็อกหน้าจอเพื่อความปลอดภัย`
                : `You are signed in as ${session?.currentUser.name || ''} on ${session?.registerId || ''}. Session will be safely closed.`}
            </p>
            <div className="grid grid-cols-2 gap-3 mt-6">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="h-12 min-h-[48px] px-4 rounded-xl border border-border bg-card text-text/80 hover:bg-background text-xs font-bold cursor-pointer transition-colors active:scale-95"
              >
                {language === 'th' ? 'ยกเลิก' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleConfirmLogout}
                className="h-12 min-h-[48px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer transition-colors active:scale-95"
              >
                {language === 'th' ? 'ยืนยันออกระบบ' : 'Confirm Sign Out'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
