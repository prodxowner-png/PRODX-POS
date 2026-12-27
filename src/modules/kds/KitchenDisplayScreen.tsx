import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { createOrderReadApi } from '../../adapters/orderReadApiFactory';
import { Order } from '../../domain/order';
import { formatMoney } from '../../domain/money';
import { playScannerSound } from '../../services/soundService';
import { triggerHaptic } from '../../services/hapticService';
import {
  ChefHat,
  Clock,
  CheckCircle2,
  AlertCircle,
  Volume2,
  VolumeX,
  Filter,
  RefreshCw,
  Utensils,
  Layers,
  Sparkles,
  Check,
  Flame,
  CheckCheck,
  Search,
  Timer,
  Columns3,
  LayoutGrid,
} from 'lucide-react';

const KDS_VIEW_MODE_KEY = 'prodx_kds_desktop_view';

export type KdsItemStatus = 'pending' | 'preparing' | 'ready' | 'served';

interface OrderKdsState {
  orderId: string;
  status: KdsItemStatus;
  startedAt?: string;
  completedAt?: string;
  itemStatuses: Record<string, KdsItemStatus>;
}

export const KitchenDisplayScreen: React.FC = () => {
  const { session } = useAuth();
  const { language } = useLanguage();
  const orderReadApi = useMemo(() => (session ? createOrderReadApi(session.token) : null), [session]);

  const [orders, setOrders] = useState<readonly Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [filterTab, setFilterTab] = useState<'active' | 'preparing' | 'ready' | 'all'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [now, setNow] = useState(Date.now());
  const [desktopViewMode, setDesktopViewMode] = useState<'board' | 'grid'>(() => {
    if (typeof window === 'undefined') return 'grid';
    try {
      const saved = window.localStorage.getItem(KDS_VIEW_MODE_KEY);
      if (saved === 'board' || saved === 'grid') return saved;
      return window.matchMedia?.('(min-width: 1024px)').matches ? 'board' : 'grid';
    } catch {
      return 'grid';
    }
  });

  const handleSetDesktopViewMode = useCallback((mode: 'board' | 'grid') => {
    setDesktopViewMode(mode);
    try {
      window.localStorage.setItem(KDS_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  // Local storage for ticket prep state overrides
  const [kdsStates, setKdsStates] = useState<Record<string, OrderKdsState>>(() => {
    const saved = localStorage.getItem('prodx_kds_order_states');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {}
    }
    return {};
  });

  // Update clock every second for live ticket timers
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Save KDS states
  useEffect(() => {
    localStorage.setItem('prodx_kds_order_states', JSON.stringify(kdsStates));
  }, [kdsStates]);

  // Load orders (supports silent background polling & stale-request guard)
  const loadRequestSeqRef = useRef(0);
  const loadOrders = useCallback(async (options?: { silent?: boolean }) => {
    if (!orderReadApi || !session) return;
    const requestId = ++loadRequestSeqRef.current;
    if (!options?.silent) {
      setIsLoading(true);
    }
    try {
      const fetched = await orderReadApi.getOrders(session.currentStore.id, 100);
      if (requestId !== loadRequestSeqRef.current) return;
      setOrders(fetched);
    } catch (err) {
      if (requestId !== loadRequestSeqRef.current) return;
      console.error('[KDS] Failed to load kitchen tickets:', err);
    } finally {
      if (requestId === loadRequestSeqRef.current && !options?.silent) {
        setIsLoading(false);
      }
    }
  }, [orderReadApi, session]);

  useEffect(() => {
    void loadOrders();
    const interval = setInterval(() => void loadOrders({ silent: true }), 10000); // Silent polling every 10s
    return () => {
      loadRequestSeqRef.current += 1;
      clearInterval(interval);
    };
  }, [loadOrders]);

  // Listen for live completed orders broadcast
  useEffect(() => {
    const handleNewOrder = (e: Event) => {
      const customEvt = e as CustomEvent<Order>;
      if (customEvt.detail) {
        if (!isMuted) {
          playScannerSound('payment_success');
        }
        void loadOrders({ silent: true });
      }
    };
    window.addEventListener('prodx:order-completed', handleNewOrder);
    return () => window.removeEventListener('prodx:order-completed', handleNewOrder);
  }, [isMuted, loadOrders]);

  // Desktop KDS keyboard expedite shortcuts (1-4 filter tabs, / search, R refresh, M mute, V board/grid)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === '/') {
        e.preventDefault();
        document.getElementById('kds-ticket-search')?.focus();
      } else if (e.key === '1') {
        e.preventDefault();
        setFilterTab('active');
      } else if (e.key === '2') {
        e.preventDefault();
        setFilterTab('preparing');
      } else if (e.key === '3') {
        e.preventDefault();
        setFilterTab('ready');
      } else if (e.key === '4') {
        e.preventDefault();
        setFilterTab('all');
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        void loadOrders();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setIsMuted((prev) => !prev);
      } else if (e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handleSetDesktopViewMode(desktopViewMode === 'board' ? 'grid' : 'board');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [desktopViewMode, handleSetDesktopViewMode, loadOrders]);

  const nonVoidedOrders = useMemo(
    () => orders.filter((o) => o.status !== 'voided'),
    [orders]
  );

  // Filter orders for kitchen ticket queue (non-voided)
  const activeTickets = useMemo(() => {
    return nonVoidedOrders.filter((o) => {
      const state = kdsStates[o.id];
      const isServed = state?.status === 'served';

      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        o.orderNumber.toLowerCase().includes(q) ||
        (o.customer?.name || '').toLowerCase().includes(q) ||
        o.items.some((i) => i.product.name.toLowerCase().includes(q));

      if (!matchesSearch) return false;

      if (filterTab === 'active') return !isServed;
      if (filterTab === 'preparing') return state?.status === 'preparing';
      if (filterTab === 'ready') return state?.status === 'ready';
      return true;
    });
  }, [nonVoidedOrders, kdsStates, filterTab, searchQuery]);

  const boardLanes = useMemo(() => {
    const pending: Order[] = [];
    const preparing: Order[] = [];
    const ready: Order[] = [];
    for (const ticket of activeTickets) {
      const status = kdsStates[ticket.id]?.status || 'pending';
      if (status === 'pending') pending.push(ticket);
      else if (status === 'preparing') preparing.push(ticket);
      else if (status === 'ready') ready.push(ticket);
    }
    return { pending, preparing, ready };
  }, [activeTickets, kdsStates]);

  const avgWaitMinutes = useMemo(() => {
    const waiting = nonVoidedOrders.filter((o) => (kdsStates[o.id]?.status || 'pending') !== 'served');
    if (waiting.length === 0) return 0;
    const totalMins = waiting.reduce((sum, o) => sum + Math.max(0, (now - new Date(o.createdAt).getTime()) / 60000), 0);
    return Math.round(totalMins / waiting.length);
  }, [nonVoidedOrders, kdsStates, now]);

  const handleUpdateOrderStatus = (orderId: string, nextStatus: KdsItemStatus) => {
    triggerHaptic('medium');
    playScannerSound('click');
    setKdsStates((prev) => {
      const current = prev[orderId] || { orderId, status: 'pending', itemStatuses: {} };
      return {
        ...prev,
        [orderId]: {
          ...current,
          status: nextStatus,
          startedAt: nextStatus === 'preparing' && !current.startedAt ? new Date().toISOString() : current.startedAt,
          completedAt: nextStatus === 'ready' || nextStatus === 'served' ? new Date().toISOString() : current.completedAt,
        },
      };
    });
  };

  const handleUpdateItemStatus = (orderId: string, lineId: string, nextStatus: KdsItemStatus) => {
    triggerHaptic('tap');
    playScannerSound('click');
    setKdsStates((prev) => {
      const current = prev[orderId] || { orderId, status: 'pending', itemStatuses: {} };
      return {
        ...prev,
        [orderId]: {
          ...current,
          itemStatuses: {
            ...current.itemStatuses,
            [lineId]: nextStatus,
          },
        },
      };
    });
  };

  const formatElapsed = (createdIso: string) => {
    const elapsedMs = Math.max(0, now - new Date(createdIso).getTime());
    const totalSec = Math.floor(elapsedMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const getUrgencyColor = (createdIso: string) => {
    const elapsedMins = (now - new Date(createdIso).getTime()) / 60000;
    if (elapsedMins >= 15) return 'bg-rose-500/10 border-rose-500/40 text-rose-600 dark:text-rose-400';
    if (elapsedMins >= 8) return 'bg-amber-500/10 border-amber-500/40 text-amber-600 dark:text-amber-400';
    return 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400';
  };

  const showDesktopKanbanBoard = desktopViewMode === 'board' && filterTab === 'active';

  const renderTicketCard = (ticket: Order) => {
    const state = kdsStates[ticket.id] || {
      orderId: ticket.id,
      status: 'pending' as KdsItemStatus,
      itemStatuses: {},
    };

    const isPreparing = state.status === 'preparing';
    const isReady = state.status === 'ready';
    const urgencyClass = getUrgencyColor(ticket.createdAt);

    return (
      <div
        key={ticket.id}
        className={`rounded-2xl border bg-card flex flex-col justify-between shadow-2xs transition-all overflow-hidden ${
          isReady
            ? 'border-emerald-500/60 ring-2 ring-emerald-500/20'
            : isPreparing
            ? 'border-amber-500/60'
            : 'border-border'
        }`}
      >
        {/* Ticket Top Banner */}
        <div className={`p-3.5 border-b border-border flex flex-wrap items-center justify-between gap-2 ${urgencyClass}`}>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono tabular-nums font-black text-sm text-text">
                {ticket.orderNumber}
              </span>
              {ticket.customer && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-background border border-border text-text/80 truncate max-w-[120px]">
                  {ticket.customer.name}
                </span>
              )}
            </div>
            <div className="text-[10px] text-text/60 font-mono tabular-nums mt-0.5">
              {new Date(ticket.createdAt).toLocaleTimeString()} · {ticket.registerId}
            </div>
          </div>

          {/* Elapsed Timer Counter */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-background border border-border font-mono tabular-nums font-bold text-xs shadow-2xs shrink-0">
            <Timer className="h-3.5 w-3.5 text-amber-500 shrink-0" aria-hidden="true" />
            <span>{formatElapsed(ticket.createdAt)}</span>
          </div>
        </div>

        {/* Ticket Line Items */}
        <div className="p-3.5 space-y-2 flex-1 overflow-y-auto max-h-64 desktop-scroll-region">
          {ticket.items.map((item) => {
            const itemState = state.itemStatuses[item.lineId] || 'pending';
            const isItemDone = itemState === 'ready' || itemState === 'served';

            return (
              <button
                key={item.lineId}
                type="button"
                aria-pressed={isItemDone}
                onClick={() =>
                  handleUpdateItemStatus(
                    ticket.id,
                    item.lineId,
                    isItemDone ? 'pending' : 'ready'
                  )
                }
                className={`w-full min-h-[44px] text-left p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                  isItemDone
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-brand-text-secondary line-through'
                    : 'bg-background border-border hover:border-primary/40 text-text'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <span className="font-mono tabular-nums font-black text-primary text-sm shrink-0">
                      {item.quantity}x
                    </span>
                    <span className="truncate">{item.product.name}</span>
                  </div>
                  {((item as any).notes || item.product.description) && (
                    <div className="text-[10px] text-rose-700 dark:text-rose-400 font-bold mt-0.5 truncate">
                      * {(item as any).notes || item.product.description}
                    </div>
                  )}
                </div>

                <div
                  className={`p-1 rounded-md shrink-0 ${
                    isItemDone ? 'bg-emerald-600 text-white' : 'bg-card border border-border text-brand-text-secondary'
                  }`}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
              </button>
            );
          })}
        </div>

        {/* Ticket Bottom Actions Bar */}
        <div className="p-3 border-t border-border bg-background/60 flex items-center gap-2">
          {state.status === 'pending' && (
            <button
              type="button"
              onClick={() => handleUpdateOrderStatus(ticket.id, 'preparing')}
              className="w-full min-h-[48px] sm:min-h-[44px] py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
            >
              <Flame className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{language === 'th' ? 'เริ่มปรุงอาหาร' : 'Start Prep'}</span>
            </button>
          )}

          {state.status === 'preparing' && (
            <button
              type="button"
              onClick={() => handleUpdateOrderStatus(ticket.id, 'ready')}
              className="w-full min-h-[48px] sm:min-h-[44px] py-2.5 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{language === 'th' ? 'ปรุงเสร็จ / พร้อมเสิร์ฟ' : 'Mark Ready'}</span>
            </button>
          )}

          {state.status === 'ready' && (
            <button
              type="button"
              onClick={() => handleUpdateOrderStatus(ticket.id, 'served')}
              className="w-full min-h-[48px] sm:min-h-[44px] py-2.5 px-3 rounded-xl bg-card border border-border hover:bg-background text-text text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
            >
              <CheckCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span>{language === 'th' ? 'เสิร์ฟแล้ว (เคลียร์ตั๋ว)' : 'Mark Served (Clear)'}</span>
            </button>
          )}

          {state.status === 'served' && (
            <div className="w-full flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
                <CheckCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{language === 'th' ? 'เสิร์ฟแล้ว' : 'Served'}</span>
              </span>
              <button
                type="button"
                onClick={() => handleUpdateOrderStatus(ticket.id, 'ready')}
                className="min-h-[44px] py-2 px-3 rounded-xl bg-card border border-border hover:bg-background text-text text-xs font-bold cursor-pointer transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
              >
                {language === 'th' ? 'เปิดกลับเป็นพร้อมเสิร์ฟ' : 'Reopen to Ready'}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="desktop-scroll-region flex-1 flex flex-col min-h-0 overflow-y-auto overscroll-y-contain p-4 sm:p-6 lg:p-8 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:pb-8 space-y-5 sm:space-y-6 bg-background text-text">
      {/* KDS Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border/50">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
              <ChefHat className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{language === 'th' ? 'ระบบจอแสดงรายการในครัว (KDS Live)' : 'Kitchen Display System'}</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              <span>{language === 'th' ? 'อัปเดตเรียลไทม์' : 'Real-time Ticket Sync'}</span>
            </span>
            <span className="hidden lg:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono tabular-nums font-bold bg-card border border-border text-text/70">
              <Clock className="h-3 w-3 text-primary" aria-hidden="true" />
              <span>
                {language === 'th' ? `รอเฉลี่ย ${avgWaitMinutes} นาที` : `Avg Wait ${avgWaitMinutes}m`}
              </span>
            </span>
          </div>
          <h1 className="text-2xl font-black tracking-tight text-text mt-1">
            {language === 'th' ? 'จอแสดงออเดอร์ห้องครัว & บาร์' : 'Kitchen & Preparation Orders'}
          </h1>
          <p className="text-xs text-text/60 mt-0.5">
            {language === 'th'
              ? 'จัดการสถานะการปรุงอาหาร ติดตามเวลารอ และแจ้งเตือนเสิร์ฟหน้าร้าน (คีย์ลัด Desktop: 1–4 ตัวกรอง · V สลับบอร์ด · R รีเฟรช · M เสียง)'
              : 'Track order preparation tickets, cooking velocity, and dispatch alerts (Desktop keys: 1–4 filters · V board/grid · R refresh · M mute).'}
          </p>
        </div>

        {/* Action Toolbar */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {/* Desktop Multi-Column Board vs Grid Switcher (lg+) */}
          <div
            role="group"
            aria-label={language === 'th' ? 'รูปแบบบอร์ดจอครัว' : 'Kitchen display layout mode'}
            className="hidden lg:flex items-center gap-1 p-1 rounded-xl border border-border bg-card shadow-2xs"
          >
            <button
              type="button"
              aria-pressed={desktopViewMode === 'board'}
              onClick={() => handleSetDesktopViewMode('board')}
              title={language === 'th' ? 'มุมมองบอร์ด 3 คอลัมน์ (V)' : '3-Column Kanban Board (V)'}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                desktopViewMode === 'board'
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'text-text/70 hover:text-text hover:bg-background'
              }`}
            >
              <Columns3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{language === 'th' ? 'บอร์ด 3 ช่อง' : 'Board'}</span>
            </button>
            <button
              type="button"
              aria-pressed={desktopViewMode === 'grid'}
              onClick={() => handleSetDesktopViewMode('grid')}
              title={language === 'th' ? 'มุมมองตารางรวม (V)' : 'Unified Ticket Grid (V)'}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                desktopViewMode === 'grid'
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'text-text/70 hover:text-text hover:bg-background'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{language === 'th' ? 'กริด' : 'Grid'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIsMuted(!isMuted)}
            aria-label={isMuted ? (language === 'th' ? 'เปิดเสียงเตือนครัว' : 'Unmute kitchen alert') : (language === 'th' ? 'ปิดเสียงเตือนครัว' : 'Mute kitchen alert')}
            aria-pressed={!isMuted}
            title={language === 'th' ? 'สลับเสียงเตือน (M)' : 'Toggle Audio Alert (M)'}
            className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
              isMuted
                ? 'bg-card border-border text-brand-text-secondary hover:text-text'
                : 'bg-primary/10 border-primary/30 text-primary'
            }`}
          >
            {isMuted ? <VolumeX className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
            <span className="hidden sm:inline">
              {isMuted ? (language === 'th' ? 'ปิดเสียง' : 'Muted') : (language === 'th' ? 'เปิดเสียงเตือน' : 'Audio Alert')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void loadOrders()}
            title={language === 'th' ? 'รีเฟรชรายการ (R)' : 'Refresh Tickets (R)'}
            aria-label={language === 'th' ? 'รีเฟรชรายการออเดอร์ในครัว' : 'Refresh kitchen tickets'}
            className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl border border-border bg-card hover:bg-background text-text text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
          >
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin motion-reduce:animate-none text-primary' : 'text-text/60'}`} aria-hidden="true" />
            <span className="hidden sm:inline">{language === 'th' ? 'รีเฟรช' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Filter Tabs & Search Row */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        {/* Status Segmented Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-card rounded-xl border border-border">
          {[
            { id: 'active', label: language === 'th' ? 'ออเดอร์ในครัว' : 'Active Kitchen', count: nonVoidedOrders.filter((o) => (kdsStates[o.id]?.status || 'pending') !== 'served').length, keyHint: '1' },
            { id: 'preparing', label: language === 'th' ? 'กำลังปรุง' : 'Cooking', count: nonVoidedOrders.filter((o) => kdsStates[o.id]?.status === 'preparing').length, keyHint: '2' },
            { id: 'ready', label: language === 'th' ? 'พร้อมเสิร์ฟ' : 'Ready', count: nonVoidedOrders.filter((o) => kdsStates[o.id]?.status === 'ready').length, keyHint: '3' },
            { id: 'all', label: language === 'th' ? 'ทั้งหมด' : 'All Tickets', count: nonVoidedOrders.length, keyHint: '4' },
          ].map((tab) => {
            const isSel = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={isSel}
                onClick={() => setFilterTab(tab.id as any)}
                className={`min-h-[44px] sm:min-h-[38px] py-2 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                  isSel
                    ? 'bg-primary text-primary-foreground shadow-2xs'
                    : 'text-text/70 hover:text-text hover:bg-background'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                    isSel ? 'bg-black/20 text-primary-foreground' : 'bg-background border border-border text-text/60'
                  }`}
                >
                  {tab.count}
                </span>
                <kbd className="hidden xl:inline-flex text-[9px] font-mono opacity-60">
                  {tab.keyHint}
                </kbd>
              </button>
            );
          })}
        </div>

        {/* Ticket Search */}
        <div className="relative w-full md:w-72">
          <Search className="h-4 w-4 text-brand-text-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            id="kds-ticket-search"
            name="kdsSearch"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={language === 'th' ? 'ค้นหาเลขบิลหรือเมนูในครัว' : 'Filter kitchen ticket or item'}
            placeholder={language === 'th' ? 'ค้นหาเลขบิล หรือเมนู... (/)' : 'Filter ticket or item... (/)'}
            className="w-full min-h-[44px] h-11 pl-9 pr-3 rounded-xl border border-border bg-card text-base sm:text-xs text-text placeholder-text/40 focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
      </div>

      {/* Kitchen Order Tickets Board / Grid */}
      {isLoading && activeTickets.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-64 rounded-2xl border border-border bg-card p-4 animate-pulse motion-reduce:animate-none space-y-3">
              <div className="h-6 bg-background rounded w-1/3" />
              <div className="h-4 bg-background rounded w-2/3" />
              <div className="h-32 bg-background rounded w-full" />
            </div>
          ))}
        </div>
      ) : activeTickets.length === 0 ? (
        <div className="p-12 rounded-2xl border border-border bg-card text-center max-w-md mx-auto my-8 space-y-3">
          <div className="h-14 w-14 rounded-full bg-emerald-500/10 text-emerald-500 flex items-center justify-center mx-auto">
            <CheckCheck className="h-8 w-8" aria-hidden="true" />
          </div>
          <h3 className="text-base font-bold text-text">
            {language === 'th' ? 'ไม่มีออเดอร์ค้างในครัว' : 'All Kitchen Tickets Clear!'}
          </h3>
          <p className="text-xs text-text/60">
            {language === 'th'
              ? 'ทุกรายการได้รับการปรุงและเสิร์ฟเรียบร้อยแล้ว ออเดอร์ใหม่จะปรากฏที่นี่อัตโนมัติ'
              : 'No pending orders waiting for kitchen preparation.'}
          </p>
        </div>
      ) : showDesktopKanbanBoard ? (
        <>
          {/* Desktop 3-Lane Expedite Kanban Board (lg+) */}
          <div className="hidden lg:grid lg:grid-cols-3 gap-4 items-start flex-1 min-h-0">
            {(
              [
                {
                  id: 'pending',
                  title: language === 'th' ? 'รอรับออเดอร์ (Pending)' : 'Queued / Pending',
                  dotClass: 'bg-sky-500',
                  items: boardLanes.pending,
                },
                {
                  id: 'preparing',
                  title: language === 'th' ? 'กำลังปรุง (Cooking)' : 'Preparing / Cooking',
                  dotClass: 'bg-amber-500',
                  items: boardLanes.preparing,
                },
                {
                  id: 'ready',
                  title: language === 'th' ? 'พร้อมเสิร์ฟ (Ready)' : 'Ready to Serve',
                  dotClass: 'bg-emerald-500',
                  items: boardLanes.ready,
                },
              ] as const
            ).map((lane) => (
              <section
                key={lane.id}
                aria-label={lane.title}
                className="flex flex-col min-w-0 rounded-2xl border border-border bg-card/50 min-h-[260px] max-h-[calc(100dvh-16rem)] overflow-hidden"
              >
                <header className="px-4 py-3 border-b border-border bg-card flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${lane.dotClass}`} aria-hidden="true" />
                    <h2 className="text-xs font-black uppercase tracking-wider text-text truncate">
                      {lane.title}
                    </h2>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-background border border-border text-[11px] font-mono tabular-nums font-bold text-text">
                    {lane.items.length}
                  </span>
                </header>
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={lane.title}
                  className="p-3 space-y-3 overflow-y-auto desktop-scroll-region flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cta"
                >
                  {lane.items.length === 0 ? (
                    <div className="py-10 text-center text-xs text-text/50">
                      {language === 'th' ? 'ไม่มีรายการในช่องนี้' : 'No tickets in this lane'}
                    </div>
                  ) : (
                    lane.items.map(renderTicketCard)
                  )}
                </div>
              </section>
            ))}
          </div>

          {/* Mobile & Tablet Grid Fallback (< lg) */}
          <div className="grid lg:hidden grid-cols-1 md:grid-cols-2 gap-4 content-start">
            {activeTickets.map(renderTicketCard)}
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4 content-start">
          {activeTickets.map(renderTicketCard)}
        </div>
      )}
    </div>
  );
};
