import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, PanInfo, useReducedMotion, useDragControls } from 'motion/react';
import {
  Layers,
  ShoppingCart,
  CreditCard,
  Banknote,
  ChevronUp,
  ChevronDown,
  Zap,
  Barcode,
  Sparkles,
  CheckCircle2,
  PlusCircle,
  MinusCircle,
  LockOpen,
} from 'lucide-react';
import { useCart } from '../../context/CartContext';
import { useShift } from '../../context/ShiftContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { createMoney, formatMoney } from '../../domain/money';
import { Category } from '../../domain/catalog';
import { CartPanel } from './CartPanel';
import { playScannerSound } from '../../services/soundService';
import { triggerHaptic } from '../../services/hapticService';

export type PosQuickActionTab = 'products' | 'cart' | 'payment' | 'shift';

export interface PosMobileSwipeDrawerProps {
  activeView: 'catalog' | 'cart';
  onChangeView: (view: 'catalog' | 'cart') => void;
  categories: Category[];
  selectedCategory: string;
  onSelectCategory: (categoryId: string) => void;
  onOpenQuickPay: () => void;
  onOpenFullPayment: () => void;
  onOpenScanner: () => void;
  onOpenAiAssistant: () => void;
}

export const PosMobileSwipeDrawer: React.FC<PosMobileSwipeDrawerProps> = ({
  activeView,
  onChangeView,
  categories,
  selectedCategory,
  onSelectCategory,
  onOpenQuickPay,
  onOpenFullPayment,
  onOpenScanner,
  onOpenAiAssistant,
}) => {
  const { totals, items } = useCart();
  const { currentShift, openShift, recordCashMovement, isLoading: isShiftLoading } = useShift();
  const { language, t } = useLanguage();
  const { addToast } = useToast();
  const isThai = language === 'th';
  const prefersReducedMotion = useReducedMotion();
  const dragControls = useDragControls();

  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<PosQuickActionTab>('products');
  const [cashAmountInput, setCashAmountInput] = useState<string>('2000');
  const [cashReasonInput, setCashReasonInput] = useState<string>('');
  const [isSubmittingShift, setIsSubmittingShift] = useState<boolean>(false);

  // Auto-collapse drawer when a sale completes so cashiers return cleanly to the product grid
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOrderCompleted = () => {
      setIsExpanded(false);
    };
    window.addEventListener('prodx:order-completed', handleOrderCompleted);
    return () => window.removeEventListener('prodx:order-completed', handleOrderCompleted);
  }, []);

  // Prevent background scroll bleed and allow Escape dismissal while the sheet is expanded
  useEffect(() => {
    if (!isExpanded || typeof document === 'undefined') return;

    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overscrollBehavior = prevHtmlOverscroll;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExpanded]);

  const tabOrder: PosQuickActionTab[] = ['products', 'cart', 'payment', 'shift'];

  // Handle vertical swipe on the persistent dock / sheet header
  const handleVerticalDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    const swipeThreshold = 35;
    const velocityThreshold = 240;

    if (info.offset.y < -swipeThreshold || info.velocity.y < -velocityThreshold) {
      triggerHaptic('light');
      setIsExpanded(true);
    } else if (info.offset.y > swipeThreshold || info.velocity.y > velocityThreshold) {
      triggerHaptic('light');
      setIsExpanded(false);
    }
  };

  // Handle horizontal swipe inside the expanded drawer to cycle between POS actions
  const handleHorizontalDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    const horizontalThreshold = 55;
    if (Math.abs(info.offset.x) < horizontalThreshold) return;

    const currentIndex = tabOrder.indexOf(activeTab);
    if (info.offset.x < -horizontalThreshold && currentIndex < tabOrder.length - 1) {
      triggerHaptic('light');
      const nextTab = tabOrder[currentIndex + 1];
      setActiveTab(nextTab);
    } else if (info.offset.x > horizontalThreshold && currentIndex > 0) {
      triggerHaptic('light');
      const prevTab = tabOrder[currentIndex - 1];
      setActiveTab(prevTab);
    }
  };

  const handleSelectAction = (tab: PosQuickActionTab) => {
    playScannerSound('click');
    triggerHaptic('light');

    if (tab === 'products') {
      setActiveTab('products');
      onChangeView('catalog');
      if (isExpanded && activeTab === 'products') {
        setIsExpanded(false);
      }
      return;
    }

    if (tab === 'cart') {
      setActiveTab('cart');
      setIsExpanded(true);
      return;
    }

    if (tab === 'payment') {
      setActiveTab('payment');
      if (totals.totalItemsCount > 0 && !isExpanded) {
        onOpenQuickPay();
      } else {
        setIsExpanded(true);
      }
      return;
    }

    if (tab === 'shift') {
      setActiveTab('shift');
      setIsExpanded((prev) => (activeTab === 'shift' ? !prev : true));
    }
  };

  const handleQuickOpenShift = async (amountBaht: number) => {
    if (isSubmittingShift) return;
    setIsSubmittingShift(true);
    try {
      const currency = totals.grandTotal.currency;
      await openShift(createMoney(Math.round(amountBaht * 100), currency));
      playScannerSound('success');
    } catch {
      // Error toast is already handled by ShiftContext
    } finally {
      setIsSubmittingShift(false);
    }
  };

  const handleQuickCashMovement = async (type: 'paid_in' | 'paid_out') => {
    const parsed = Number(cashAmountInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      addToast({
        title: isThai ? 'จำนวนเงินไม่ถูกต้อง' : 'Invalid Amount',
        message: isThai ? 'กรุณาระบุจำนวนเงินที่มากกว่า 0' : 'Please enter a valid positive amount.',
        type: 'warning',
      });
      return;
    }
    setIsSubmittingShift(true);
    try {
      const currency = totals.grandTotal.currency;
      await recordCashMovement(
        type,
        createMoney(Math.round(parsed * 100), currency),
        cashReasonInput.trim() ||
          (type === 'paid_in'
            ? isThai
              ? 'เติมเงินทอนเข้าลิ้นชัก'
              : 'POS Drawer Float Top-up'
            : isThai
            ? 'นำเงินสดออกค่าใช้จ่ายหน้าร้าน'
            : 'POS Petty Cash Payout'),
      );
      setCashReasonInput('');
      playScannerSound('success');
      addToast({
        title:
          type === 'paid_in'
            ? isThai
              ? 'บันทึกนำเงินเข้าสำเร็จ'
              : 'Cash Pay-In Recorded'
            : isThai
            ? 'บันทึกนำเงินออกสำเร็จ'
            : 'Cash Pay-Out Recorded',
        message: formatMoney(createMoney(Math.round(parsed * 100), currency)),
        type: 'success',
      });
    } catch {
      // Handled by ShiftContext
    } finally {
      setIsSubmittingShift(false);
    }
  };

  const drawerContent = (
    <>
      {/* Backdrop when swipeable drawer is expanded */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
            onClick={() => setIsExpanded(false)}
            className="tablet-landscape:hidden lg:hidden [@media(max-height:460px)]:hidden fixed inset-0 bg-black/50 backdrop-blur-xs z-[44] touch-none overscroll-none"
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      {/* Persistent & Swipeable Bottom POS Navigation Drawer (Mobile / Portrait) */}
      <motion.div
        data-testid="pos-mobile-swipe-drawer"
        aria-label="POS Quick Action Drawer"
        drag="y"
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={0.12}
        onDragEnd={handleVerticalDragEnd}
        className={`tablet-landscape:hidden lg:hidden [@media(max-height:460px)]:hidden fixed bottom-0 left-0 right-0 ${
          isExpanded ? 'z-[45]' : 'z-30'
        } flex flex-col bg-brand-surface/98 backdrop-blur-xl border-t border-brand-border shadow-[0_-10px_30px_rgba(0,0,0,0.18)] rounded-t-2xl select-none overscroll-contain`}
      >
        {/* Swipe Handle & Live Order / Shift Summary Strip */}
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={isExpanded ? 'pos-mobile-drawer-panel' : undefined}
          aria-label={
            isThai
              ? 'ปัดขึ้นหรือแตะเพื่อเปิด/ปิดถาดควบคุม POS ด่วน'
              : 'Swipe up or tap to toggle POS quick action drawer'
          }
          onPointerDown={(e) => dragControls.start(e)}
          onClick={() => {
            triggerHaptic('light');
            setIsExpanded((prev) => !prev);
          }}
          className="w-full min-h-[48px] px-4 pt-2 pb-2 flex flex-col items-center justify-center cursor-grab active:cursor-grabbing border-b border-brand-border/70 touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cta"
        >
          {/* Tactile Pill Handle */}
          <div aria-hidden="true" className="w-12 h-1.5 rounded-full bg-brand-border-strong/75 mb-2" />

          <div className="w-full flex items-center justify-between gap-2 text-xs min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider shrink-0 whitespace-nowrap border ${
                  currentShift
                    ? 'bg-success-subtle text-success-text border-success/30'
                    : 'bg-warning-subtle text-warning-text border-warning/30'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    currentShift ? 'bg-success' : 'bg-warning animate-pulse motion-reduce:animate-none'
                  }`}
                />
                {currentShift
                  ? isThai
                    ? 'เปิดกะแล้ว'
                    : 'Shift Open'
                  : isThai
                  ? 'ยังไม่เปิดกะ'
                  : 'Shift Closed'}
              </span>

              {totals.totalItemsCount > 0 ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-primary/10 border border-primary/25 text-primary text-[11px] font-mono tabular-nums font-bold shrink-0 whitespace-nowrap">
                  {totals.totalItemsCount} {t.pos.itemCount}
                </span>
              ) : (
                <span className="text-xs font-medium text-brand-text-muted truncate">
                  {isThai ? 'ปัดขึ้นเพื่อดูตัวเลือกด่วน' : 'Swipe up for quick actions'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {totals.totalItemsCount > 0 && (
                <span className="font-mono tabular-nums text-base font-black text-primary whitespace-nowrap">
                  {formatMoney(totals.grandTotal)}
                </span>
              )}
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-brand-surface-muted text-xs font-bold text-brand-text-secondary whitespace-nowrap">
                {isExpanded ? (
                  <>
                    <span>{isThai ? 'ย่อลง' : 'Collapse'}</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <span>{isThai ? 'ขยาย' : 'Expand'}</span>
                    <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </>
                )}
              </span>
            </div>
          </div>
        </button>

        {/* Expanded Swipeable Content Area */}
        <AnimatePresence initial={false}>
          {isExpanded && (
            <motion.div
              key="expanded-pos-drawer-body"
              id="pos-mobile-drawer-panel"
              role="tabpanel"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: activeTab === 'cart' ? '76dvh' : '60dvh', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', bounce: 0.12, duration: 0.28 }
              }
              drag={activeTab === 'cart' ? false : 'x'}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.15}
              onDragEnd={handleHorizontalDragEnd}
              className={`${
                activeTab === 'cart' ? 'max-h-[calc(100dvh-9.5rem)]' : 'max-h-[calc(100dvh-10rem)]'
              } overflow-hidden flex flex-col border-b border-brand-border touch-pan-y`}
            >
              {/* Panel 1: Products & Categories Quick Filter */}
              {activeTab === 'products' && (
                <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-black uppercase tracking-wider text-brand-text">
                      {isThai ? 'หมวดหมู่สินค้า & เครื่องมือสแกนด่วน' : 'Product Categories & Quick Tools'}
                    </h4>
                    <span className="text-[10px] font-mono text-brand-text-muted shrink-0">
                      {isThai ? 'ปัดซ้าย/ขวาเพื่อสลับแท็บ' : 'Swipe L/R to switch'}
                    </span>
                  </div>

                  {/* Quick Hardware / AI Tools (44px+ touch targets) */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsExpanded(false);
                        onOpenScanner();
                      }}
                      className="min-h-[48px] px-3 rounded-xl border border-brand-border bg-brand-bg hover:border-primary text-xs font-bold text-brand-text flex items-center justify-center gap-2 transition-all active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                    >
                      <Barcode className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {isThai ? 'สแกนบาร์โค้ด' : 'Barcode Scanner'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsExpanded(false);
                        onOpenAiAssistant();
                      }}
                      className="min-h-[48px] px-3 rounded-xl bg-primary hover:bg-primary-dark text-primary-foreground text-xs font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer whitespace-nowrap shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                    >
                      <Sparkles className="h-4 w-4 text-cta shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {isThai ? 'ผู้ช่วย AI แนะนำ' : 'AI Upsell Assist'}
                      </span>
                    </button>
                  </div>

                  {/* Category Grid with 44px+ minimum height */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {categories.map((cat) => {
                      const isSelected = selectedCategory === cat.id;
                      const label = cat.id === 'cat-all' ? t.pos.allCategories : cat.name;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            playScannerSound('click');
                            onSelectCategory(cat.id);
                            onChangeView('catalog');
                            setIsExpanded(false);
                          }}
                          className={`min-h-[46px] px-3 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                            isSelected
                              ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                              : 'border-brand-border bg-brand-bg text-brand-text-secondary hover:text-brand-text hover:border-primary/50'
                          }`}
                        >
                          {cat.color && (
                            <span
                              aria-hidden="true"
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: cat.color }}
                            />
                          )}
                          <span className="truncate">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Panel 2: Interactive Cart inside Swipeable Drawer */}
              {activeTab === 'cart' && (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <CartPanel
                    onOpenQuickPay={() => {
                      setIsExpanded(false);
                      onOpenQuickPay();
                    }}
                  />
                </div>
              )}

              {/* Panel 3: Quick Payment & Checkout Actions */}
              {activeTab === 'payment' && (
                <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4">
                  <div className="rounded-xl border border-brand-border bg-brand-bg p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs text-brand-text-secondary">
                      <span>{isThai ? 'จำนวนสินค้าในตะกร้า' : 'Items in Cart'}</span>
                      <span className="font-mono font-bold tabular-nums text-brand-text">
                        {totals.totalItemsCount} {t.pos.itemCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-brand-text-secondary">
                      <span>{isThai ? 'ยอดรวมก่อนภาษี (Subtotal)' : 'Subtotal'}</span>
                      <span className="font-mono font-semibold tabular-nums text-brand-text">
                        {formatMoney(totals.netSubtotal)}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-brand-border flex items-center justify-between">
                      <span className="text-xs font-black uppercase tracking-wider text-brand-text">
                        {isThai ? 'ยอดสุทธิที่ต้องชำระ' : 'Grand Total'}
                      </span>
                      <span className="text-xl font-black font-mono tabular-nums text-primary">
                        {formatMoney(totals.grandTotal)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5">
                    <button
                      type="button"
                      disabled={items.length === 0}
                      onClick={() => {
                        setIsExpanded(false);
                        onOpenQuickPay();
                      }}
                      className="min-h-[48px] px-4 rounded-xl bg-cta hover:bg-cta-hover active:bg-cta-pressed text-cta-text font-black text-xs flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.98] motion-reduce:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta focus-visible:ring-offset-2"
                    >
                      <Zap className="h-4 w-4 fill-current shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {isThai
                          ? 'ชำระเงินด่วน 1-Tap (เงินสด / QR / บัตร)'
                          : '1-Tap Quick-Pay (Cash / QR / Card)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={items.length === 0}
                      onClick={() => {
                        setIsExpanded(false);
                        onOpenFullPayment();
                      }}
                      className="min-h-[48px] px-4 rounded-xl bg-primary hover:bg-primary-dark text-primary-foreground font-black text-xs flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.98] motion-reduce:active:scale-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta focus-visible:ring-offset-2"
                    >
                      <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {isThai
                          ? 'หน้าจอชำระเงินเต็มรูปแบบ / แยกจ่าย'
                          : 'Full Checkout & Split Payment'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Panel 4: Live Shift & Cash Drawer Console */}
              {activeTab === 'shift' && (
                <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3.5">
                  {!currentShift ? (
                    <div className="rounded-xl border border-warning/30 bg-warning-subtle text-warning-text p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-warning-text">
                          {isThai
                            ? 'ยังไม่ได้เปิดกะแคชเชียร์ (Shift Closed)'
                            : 'Cashier Shift Currently Closed'}
                        </span>
                        <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded border border-warning/30 bg-warning-subtle text-warning-text shrink-0 whitespace-nowrap">
                          {isThai ? 'ต้องเปิดกะ' : 'Action Required'}
                        </span>
                      </div>
                      <p className="text-xs text-brand-text leading-relaxed">
                        {isThai
                          ? 'เลือกจำนวนเงินทอนเริ่มต้นในลิ้นชักเพื่อเปิดกะขายสินค้าได้ทันที'
                          : 'Select an opening cash float preset below to open your register shift immediately.'}
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        {[1000, 2000, 5000].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={isShiftLoading || isSubmittingShift}
                            onClick={() => void handleQuickOpenShift(preset)}
                            className="min-h-[46px] px-2 rounded-xl bg-brand-surface border border-brand-border hover:border-primary text-xs font-black font-mono tabular-nums text-brand-text hover:text-primary flex items-center justify-center transition-all active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                          >
                            {formatMoney(createMoney(preset * 100, totals.grandTotal.currency))}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={isShiftLoading || isSubmittingShift}
                        onClick={() => void handleQuickOpenShift(2000)}
                        className="w-full min-h-[48px] px-4 rounded-xl bg-primary text-primary-foreground text-xs font-black tabular-nums flex items-center justify-center gap-2 transition-all active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                      >
                        <LockOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {isThai
                            ? `เปิดกะด้วยเงินทอนมาตรฐาน (${formatMoney(createMoney(200000, totals.grandTotal.currency))})`
                            : `Open Shift with Standard Float (${formatMoney(createMoney(200000, totals.grandTotal.currency))})`}
                        </span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="rounded-xl border border-success/30 bg-success-subtle p-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <CheckCircle2 className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="text-xs font-black text-brand-text truncate">
                              {isThai ? 'กะแคชเชียร์กำลังทำงาน' : 'Active Register Shift'}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-brand-text-secondary truncate">
                              {isThai ? 'เงินทอนตั้งต้น:' : 'Opening Float:'}{' '}
                              {formatMoney(currentShift.openingFloat)}
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-bold px-2 py-0.5 rounded border border-success/30 bg-brand-surface text-success-text">
                          {isThai ? 'เปิดอยู่' : 'ACTIVE'}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label
                            htmlFor="mobile-shift-cash-amount"
                            className="block text-[11px] font-bold text-brand-text-secondary cursor-pointer"
                          >
                            {isThai ? 'จำนวนเงิน (บาท)' : 'Cash Amount'}
                          </label>
                          <input
                            id="mobile-shift-cash-amount"
                            type="number"
                            inputMode="decimal"
                            min="1"
                            value={cashAmountInput}
                            onChange={(e) => setCashAmountInput(e.target.value)}
                            placeholder={isThai ? 'จำนวนเงิน (บาท)' : 'Amount'}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-brand-border bg-brand-bg text-base sm:text-sm font-mono font-bold tabular-nums text-brand-text outline-none focus:border-primary focus:ring-2 focus:ring-cta/30"
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="mobile-shift-cash-reason"
                            className="block text-[11px] font-bold text-brand-text-secondary cursor-pointer"
                          >
                            {isThai ? 'หมายเหตุรายการเงินสด' : 'Reason / Note'}
                          </label>
                          <input
                            id="mobile-shift-cash-reason"
                            type="text"
                            value={cashReasonInput}
                            onChange={(e) => setCashReasonInput(e.target.value)}
                            placeholder={isThai ? 'หมายเหตุ (เช่น เติมเงินทอน)' : 'Reason / Note'}
                            className="w-full min-h-[44px] px-3 rounded-xl border border-brand-border bg-brand-bg text-base sm:text-sm text-brand-text outline-none focus:border-primary focus:ring-2 focus:ring-cta/30"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isSubmittingShift}
                          onClick={() => void handleQuickCashMovement('paid_in')}
                          className="min-h-[48px] px-3 rounded-xl bg-success hover:opacity-95 text-brand-on-solid text-xs font-black flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                        >
                          <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {isThai ? 'นำเงินเข้า (Pay In)' : 'Cash Pay-In'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isSubmittingShift}
                          onClick={() => void handleQuickCashMovement('paid_out')}
                          className="min-h-[48px] px-3 rounded-xl bg-danger hover:opacity-95 text-brand-on-solid text-xs font-black flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] motion-reduce:active:scale-100 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                        >
                          <MinusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {isThai ? 'นำเงินออก (Pay Out)' : 'Cash Pay-Out'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Contextual live announcement for screen readers on cart count changes */}
        <span role="status" aria-atomic="true" className="sr-only">
          {isThai
            ? `สินค้าในตะกร้า ${totals.totalItemsCount} รายการ ยอดรวม ${formatMoney(totals.grandTotal)}`
            : `${totals.totalItemsCount} items in cart, total ${formatMoney(totals.grandTotal)}`}
        </span>

        {/* Persistent 4-Action Touch Bar — Strictly >= 48px height & >= 44px width per button */}
        <div
          role="tablist"
          aria-label="POS Mobile Quick Actions"
          onKeyDown={(e) => {
            const idx = tabOrder.indexOf(activeTab);
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              handleSelectAction(tabOrder[(idx + 1) % tabOrder.length]);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              handleSelectAction(tabOrder[(idx - 1 + tabOrder.length) % tabOrder.length]);
            } else if (e.key === 'Home') {
              e.preventDefault();
              handleSelectAction(tabOrder[0]);
            } else if (e.key === 'End') {
              e.preventDefault();
              handleSelectAction(tabOrder[tabOrder.length - 1]);
            }
          }}
          className="px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] pl-[max(0.5rem,env(safe-area-inset-left,0px))] pr-[max(0.5rem,env(safe-area-inset-right,0px))] grid grid-cols-4 gap-2 bg-brand-surface"
        >
          {/* 1. Products Action Button */}
          <button
            type="button"
            role="tab"
            aria-controls={isExpanded ? 'pos-mobile-drawer-panel' : undefined}
            aria-selected={
              (!isExpanded && activeView === 'catalog') ||
              (isExpanded && activeTab === 'products')
            }
            onClick={() => handleSelectAction('products')}
            className={`min-h-[48px] min-w-[44px] px-2 py-1.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
              (!isExpanded && activeView === 'catalog') ||
              (isExpanded && activeTab === 'products')
                ? 'bg-primary text-primary-foreground font-black shadow-xs'
                : 'bg-brand-bg text-brand-text-secondary hover:text-brand-text border border-brand-border/70 font-bold'
            }`}
          >
            <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] leading-none truncate max-w-full">
              {isThai ? 'สินค้า' : 'Products'}
            </span>
          </button>

          {/* 2. Cart Action Button */}
          <button
            type="button"
            role="tab"
            aria-controls={isExpanded ? 'pos-mobile-drawer-panel' : undefined}
            aria-selected={isExpanded && activeTab === 'cart'}
            onClick={() => handleSelectAction('cart')}
            className={`relative min-h-[48px] min-w-[44px] px-2 py-1.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
              isExpanded && activeTab === 'cart'
                ? 'bg-primary text-primary-foreground font-black shadow-xs'
                : 'bg-brand-bg text-brand-text-secondary hover:text-brand-text border border-brand-border/70 font-bold'
            }`}
          >
            <div className="relative flex items-center justify-center">
              <ShoppingCart className="h-4 w-4 shrink-0" aria-hidden="true" />
              {totals.totalItemsCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-1.5 -right-3 bg-danger text-brand-on-solid text-[10px] font-mono font-black tabular-nums h-4 min-w-[16px] px-1 rounded-full flex items-center justify-center shadow-2xs"
                >
                  {totals.totalItemsCount}
                </span>
              )}
            </div>
            <span className="text-[11px] leading-none truncate max-w-full">
              {isThai ? 'ตะกร้า' : 'Cart'}
            </span>
          </button>

          {/* 3. Payment Action Button */}
          <button
            type="button"
            role="tab"
            aria-controls={isExpanded ? 'pos-mobile-drawer-panel' : undefined}
            aria-selected={isExpanded && activeTab === 'payment'}
            onClick={() => handleSelectAction('payment')}
            className={`min-h-[48px] min-w-[44px] px-2 py-1.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
              totals.totalItemsCount > 0
                ? 'bg-cta hover:bg-cta-hover active:bg-cta-pressed text-cta-text font-black shadow-sm'
                : isExpanded && activeTab === 'payment'
                ? 'bg-primary text-primary-foreground font-black shadow-xs'
                : 'bg-brand-bg text-brand-text-secondary hover:text-brand-text border border-brand-border/70 font-bold'
            }`}
          >
            <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] leading-none truncate max-w-full">
              {isThai ? 'ชำระเงิน' : 'Payment'}
            </span>
          </button>

          {/* 4. Shift Action Button */}
          <button
            type="button"
            role="tab"
            aria-controls={isExpanded ? 'pos-mobile-drawer-panel' : undefined}
            aria-selected={isExpanded && activeTab === 'shift'}
            onClick={() => handleSelectAction('shift')}
            className={`min-h-[48px] min-w-[44px] px-2 py-1.5 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer active:scale-[0.97] motion-reduce:active:scale-100 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
              isExpanded && activeTab === 'shift'
                ? 'bg-primary text-primary-foreground font-black shadow-xs'
                : 'bg-brand-bg text-brand-text-secondary hover:text-brand-text border border-brand-border/70 font-bold'
            }`}
          >
            <Banknote className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="text-[11px] leading-none truncate max-w-full">
              {isThai ? 'กะเงินสด' : 'Shift'}
            </span>
          </button>
        </div>
      </motion.div>
    </>
  );

  return typeof document === 'undefined' ? drawerContent : createPortal(drawerContent, document.body);
};
