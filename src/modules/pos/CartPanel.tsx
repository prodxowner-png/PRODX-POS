import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { useCart } from '../../context/CartContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { playScannerSound } from '../../services/soundService';
import { triggerHaptic } from '../../services/hapticService';
import { CartLineItem } from './CartLineItem';
import { CustomerSelectModal } from './CustomerSelectModal';
import { PaymentConfirmationModal } from './PaymentConfirmationModal';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { EmptyState } from '../../components/common/EmptyState';
import { formatMoney, createMoney } from '../../domain/money';
import { Order, CartLineItem as CartLineItemType } from '../../domain/order';
import {
  ShoppingCart,
  UserPlus,
  UserCheck,
  PauseCircle,
  CreditCard,
  Trash2,
  Percent,
  ChevronDown,
  Eye,
  RotateCcw,
  Sparkles,
  ShoppingBag,
  Tag,
  Zap,
} from 'lucide-react';
import { ThermalReceiptSlideOver } from '../../components/receipt/ThermalReceiptSlideOver';
import { DiscountModal } from './DiscountModal';
import { ParkCartModal } from './ParkCartModal';
import { HoldOrdersModal } from './HoldOrdersModal';
import { Modal } from '../../components/common/Modal';

export interface CartPanelProps {
  onOpenQuickPay?: () => void;
}

export const CartPanel: React.FC<CartPanelProps> = ({ onOpenQuickPay }) => {
  const {
    items,
    totals,
    customer,
    orderDiscountBps,
    updateQuantity,
    setItemDiscount,
    setAllItemsDiscount,
    removeItem,
    clearCart,
    setCustomer,
    setOrderDiscount,
    holdCurrentCart,
    heldCarts,
    secondaryTotals,
    activeSecondaryCurrency,
    lastScannedLineId,
    lastScannedAt,
  } = useCart();
  const { t, language } = useLanguage();
  const { addToast } = useToast();
  const prefersReducedMotion = useReducedMotion();

  const [isTotalPulsing, setIsTotalPulsing] = useState(false);
  const prevTotalCentsRef = React.useRef(totals.grandTotal.amountInCents);
  const prevItemsCountRef = React.useRef(totals.totalItemsCount);
  const totalPulseTimeoutRef = React.useRef<any>(null);

  // Trigger pulse & highlight animation when cart grand total or items are registered/updated
  React.useEffect(() => {
    const isGrandTotalChanged = prevTotalCentsRef.current !== totals.grandTotal.amountInCents;
    const isItemsCountChanged = prevItemsCountRef.current !== totals.totalItemsCount;

    prevTotalCentsRef.current = totals.grandTotal.amountInCents;
    prevItemsCountRef.current = totals.totalItemsCount;

    if ((isGrandTotalChanged || isItemsCountChanged) && totals.totalItemsCount > 0) {
      setIsTotalPulsing(true);
      if (totalPulseTimeoutRef.current) clearTimeout(totalPulseTimeoutRef.current);
      totalPulseTimeoutRef.current = setTimeout(() => {
        setIsTotalPulsing(false);
      }, 1200);
    }
  }, [totals.grandTotal.amountInCents, totals.totalItemsCount, lastScannedAt]);

  React.useEffect(() => {
    return () => {
      if (totalPulseTimeoutRef.current) clearTimeout(totalPulseTimeoutRef.current);
    };
  }, []);

  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [isCheckoutModalOpen, setIsCheckoutModalOpen] = useState(false);
  const [isReceiptPreviewOpen, setIsReceiptPreviewOpen] = useState(false);
  const [isParkModalOpen, setIsParkModalOpen] = useState(false);
  const [isHoldModalOpen, setIsHoldModalOpen] = useState(false);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = useState(false);
  
  const [discountModalConfig, setDiscountModalConfig] = useState<{
    isOpen: boolean;
    targetType: 'cart' | 'item';
    targetId?: string;
    targetName: string;
    currentBps: number;
    basePriceCents: number;
    item?: CartLineItemType;
  } | null>(null);

  const hasItems = items.length > 0;

  // Desktop keyboard accelerator: Alt+H to park active cart
  React.useEffect(() => {
    if (!hasItems) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || !e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key.toLowerCase() !== 'h') return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      playScannerSound('click');
      setIsParkModalOpen(true);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasItems]);

  // Track items with price changes or item discounts applied
  const modifiedItems = useMemo(() => {
    return items.filter(
      (item) =>
        item.discountBps > 0 ||
        item.unitPrice.amountInCents !== item.product.price.amountInCents
    );
  }, [items]);

  const modifiedCount = modifiedItems.length;

  const totalItemSavingsCents = useMemo(() => {
    return items.reduce((acc, item) => {
      // 1. Discount savings
      const baseRaw = item.unitPrice.amountInCents * item.quantity;
      const discountAmount = Math.round((baseRaw * item.discountBps) / 10000);
      // 2. Price reduction savings
      const priceDiff = item.product.price.amountInCents - item.unitPrice.amountInCents;
      const priceSavings = priceDiff > 0 ? priceDiff * item.quantity : 0;
      return acc + discountAmount + priceSavings;
    }, 0);
  }, [items]);

  return (
    <div className="h-full w-full flex flex-col bg-brand-surface select-none overflow-hidden [@media(max-height:460px)]:h-auto [@media(max-height:460px)]:overflow-visible">
      {/* ========================================================================= */}
      {/* 1. TOP SECTION: Customer Attachment, Ticket Meta & Actions                */}
      {/* ========================================================================= */}
      <div className="min-h-[56px] shrink-0 border-b border-brand-border bg-brand-surface px-3 sm:px-4 py-2 flex flex-col justify-center items-center overflow-hidden">
        <div className="w-full flex items-center justify-between gap-2">
          {/* Customer Attachment / Member Loyalty Button */}
          <button
            type="button"
            onClick={() => {
              playScannerSound('click');
              setIsCustomerModalOpen(true);
            }}
            className={`min-h-[44px] flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border-crisp border text-xs font-bold transition-all cursor-pointer truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary active:scale-[0.98] motion-reduce:active:scale-100 ${
              customer
                ? 'border-primary/40 bg-primary/5 text-brand-text'
                : 'border-brand-border hover:border-primary/50 text-brand-text-secondary bg-brand-bg/50 hover:bg-brand-bg'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 truncate">
              {customer ? (
                <>
                  <div className="p-1 rounded-md bg-primary/10 text-primary shrink-0">
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                  <span className="truncate font-bold text-brand-text text-xs">{customer.name}</span>
                </>
              ) : (
                <>
                  <div className="p-1 rounded-md bg-brand-surface text-brand-text-secondary shrink-0">
                    <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                  <span className="truncate text-xs font-semibold">
                    {language === 'th' ? 'เลือกลูกค้า / สะสมคะแนน' : 'Add Customer / Loyalty'}
                  </span>
                </>
              )}
            </div>

            {customer ? (
              <Badge variant="primary" size="xs" className="shrink-0 font-mono tabular-nums font-bold">
                {customer.loyaltyPoints} {language === 'th' ? 'แต้ม' : 'pts'}
              </Badge>
            ) : (
              <span className="text-[10px] text-brand-text-secondary shrink-0 font-mono">
                {language === 'th' ? 'แตะเลือก' : 'Select'}
              </span>
            )}
          </button>

          {/* Quick Ticket Badge & Clear Cart Shortcut */}
          <div className="flex items-center gap-1.5 shrink-0">
            {heldCarts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  playScannerSound('click');
                  setIsHoldModalOpen(true);
                }}
                title={language === 'th' ? `บิลที่พักไว้ (${heldCarts.length})` : `Parked Orders (${heldCarts.length})`}
                aria-label={language === 'th' ? `เปิดบิลที่พักไว้ (${heldCarts.length} รายการ)` : `Open parked orders (${heldCarts.length})`}
                className="min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded-lg border border-warning/30 bg-warning-subtle text-warning-text hover:opacity-90 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta active:scale-[0.97] motion-reduce:active:scale-100"
              >
                <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="font-mono text-[11px] tabular-nums">{heldCarts.length}</span>
              </button>
            )}

            <div className="px-2 py-1 rounded-lg border border-brand-border/80 bg-brand-bg/60 text-brand-text-secondary text-[11px] font-mono tabular-nums font-bold flex items-center gap-1">
              <ShoppingBag className="h-3 w-3 text-primary" aria-hidden="true" />
              <span>{totals.totalItemsCount}</span>
            </div>

            {/* Visual Indicator Pill for Modified/Discounted Items in Header */}
            {modifiedCount > 0 && (
              <div
                className="px-2 py-1 rounded-lg border border-primary/40 bg-primary/10 text-primary text-[11px] font-mono tabular-nums font-bold flex items-center gap-1 shadow-2xs"
                title={
                  language === 'th'
                    ? `${modifiedCount} รายการมีส่วนลดหรือปรับราคาพิเศษ`
                    : `${modifiedCount} items with price changes or discounts`
                }
              >
                <Tag className="h-3 w-3 text-primary" aria-hidden="true" />
                <span>{modifiedCount}</span>
              </div>
            )}

            {hasItems && (
              <button
                type="button"
                onClick={() => {
                  playScannerSound('click');
                  setIsClearConfirmOpen(true);
                }}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-brand-border/60 hover:border-rose-200 dark:hover:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/20 text-brand-text-secondary hover:text-rose-600 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 active:scale-[0.97] motion-reduce:active:scale-100"
                title={t.pos.clearCart}
                aria-label={t.pos.clearCart}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. BODY SECTION: Scrollable Line Items List                               */}
      {/* ========================================================================= */}
      <div className="desktop-scroll-region flex-1 min-h-[72px] sm:min-h-[100px] overflow-y-auto overscroll-contain [@media(max-height:460px)]:overflow-visible [@media(max-height:460px)]:min-h-0 p-2 sm:p-3 bg-brand-bg/50 custom-scrollbar flex flex-col justify-start">
        {!hasItems ? (
          <div className="flex-1 flex flex-col justify-center items-center text-center p-4 my-auto">
            <EmptyState
              icon={<ShoppingCart className="h-6 w-6 text-brand-text-muted" aria-hidden="true" />}
              title={t.pos.emptyCart}
              description={t.pos.emptyCartDesc}
              className="border-none bg-transparent py-2"
            />
            {heldCarts.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2 min-h-[44px] text-xs font-bold border-brand-border border-crisp theme-btn-radius active:scale-[0.97] motion-reduce:active:scale-100"
                onClick={() => setIsHoldModalOpen(true)}
                leftIcon={<PauseCircle className="h-3.5 w-3.5 text-warning" aria-hidden="true" />}
              >
                {language === 'th' ? `เรียกคืนบิลที่พักไว้ (${heldCarts.length})` : `Retrieve Parked Orders (${heldCarts.length})`}
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-2 w-full">
            {/* Visual Indicator Banner for Items with Price Changes or Discounts */}
            {modifiedCount > 0 && (
              <div className="px-3 py-2 rounded-xl bg-primary/10 border border-primary/30 flex items-center justify-between gap-2 text-xs text-primary shadow-2xs animate-in fade-in duration-200">
                <div className="flex items-center gap-2 font-bold min-w-0 truncate">
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                  </span>
                  <Tag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {language === 'th'
                      ? `${modifiedCount} รายการมีราคาพิเศษ / ส่วนลด`
                      : `${modifiedCount} item${modifiedCount > 1 ? 's' : ''} with price changes or discounts`}
                  </span>
                </div>
                {totalItemSavingsCents > 0 && (
                  <span className="shrink-0 font-mono font-bold tabular-nums text-[11px] px-2 py-0.5 rounded-full bg-primary text-primary-foreground shadow-2xs">
                    {language === 'th' ? 'ประหยัด ' : 'Saved '}
                    {formatMoney(createMoney(totalItemSavingsCents, items[0]?.unitPrice.currency || 'THB'))}
                  </span>
                )}
              </div>
            )}

            <AnimatePresence initial={false}>
              {items.map((item) => (
                <motion.div
                  key={item.lineId}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                >
                  <CartLineItem
                    item={item}
                    isRecentlyScanned={lastScannedLineId === item.lineId}
                    onUpdateQuantity={updateQuantity}
                    onRequestDiscount={() => {
                      setDiscountModalConfig({
                        isOpen: true,
                        targetType: 'item',
                        targetId: item.lineId,
                        targetName: item.product.name,
                        currentBps: item.discountBps,
                        basePriceCents: item.unitPrice.amountInCents * item.quantity,
                        item: item,
                      });
                    }}
                    onRemove={removeItem}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 3. BOTTOM SECTION: Ticket Discounts, Financial Summary & Checkout CTAs    */}
      {/* ========================================================================= */}
      <div className="shrink-0 [@media(max-height:460px)]:max-h-none border-t border-brand-border bg-brand-surface p-2.5 sm:p-3 flex flex-col justify-between shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
        {/* Upper Part: Discounts & Financial Breakdown */}
        <div className="space-y-1 sm:space-y-1.5">
          {/* Order Level Discount Selector Row */}
          <div className="flex items-center justify-between gap-2 text-xs pb-0.5 sm:pb-1 border-b border-brand-border/60">
            <div className="flex items-center gap-1.5 font-semibold text-brand-text-secondary">
              <Percent className="h-3.5 w-3.5 text-primary/70 shrink-0" aria-hidden="true" />
              <span>{language === 'th' ? 'ส่วนลดท้ายบิล:' : 'Ticket Discount:'}</span>
            </div>
            <button
              type="button"
              disabled={!hasItems}
              onClick={() => {
                if (!hasItems) return;
                setDiscountModalConfig({
                  isOpen: true,
                  targetType: 'cart',
                  targetName: language === 'th' ? 'ส่วนลดท้ายบิล' : 'Ticket Discount',
                  currentBps: orderDiscountBps,
                  basePriceCents: totals.grossSubtotal.amountInCents - totals.itemDiscounts.amountInCents,
                });
              }}
              className={`min-h-[44px] sm:min-h-[36px] min-w-[44px] px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta ${
                orderDiscountBps > 0
                  ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                  : hasItems
                  ? 'text-primary hover:bg-primary/10'
                  : 'text-brand-text-muted cursor-not-allowed'
              }`}
            >
              <span>
                {orderDiscountBps > 0 ? (
                  <>
                    <span className="font-mono tabular-nums">{orderDiscountBps / 100}%</span>{' '}
                    {language === 'th' ? 'ใช้แล้ว' : 'Applied'}
                  </>
                ) : (
                  language === 'th' ? '+ ใส่ส่วนลด' : '+ Add Discount'
                )}
              </span>
            </button>
          </div>

          {/* Breakdown Rows */}
          <div className="space-y-1 text-xs">
            <div className="flex justify-between gap-2 text-brand-text-secondary font-medium">
              <span className="tabular-nums">{t.pos.subtotal} ({totals.totalItemsCount} {t.pos.itemCount})</span>
              <span className="font-mono tabular-nums text-brand-text font-bold shrink-0">{formatMoney(totals.grossSubtotal)}</span>
            </div>

            {totals.itemDiscounts.amountInCents > 0 && (
              <div className="flex justify-between gap-2 text-primary font-bold">
                <span className="flex items-center gap-1 min-w-0">
                  <Tag className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{language === 'th' ? 'ส่วนลดรายการ' : 'Line Discounts'}</span>
                </span>
                <span className="font-mono tabular-nums shrink-0">-{formatMoney(totals.itemDiscounts)}</span>
              </div>
            )}

            {totalItemSavingsCents > totals.itemDiscounts.amountInCents && (
              <div className="flex justify-between gap-2 text-primary font-bold">
                <span className="flex items-center gap-1 min-w-0">
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{language === 'th' ? 'ปรับลดราคาพิเศษ' : 'Price Adjustments'}</span>
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  -{formatMoney(createMoney(totalItemSavingsCents - totals.itemDiscounts.amountInCents, totals.grossSubtotal.currency))}
                </span>
              </div>
            )}

            {totals.orderDiscount.amountInCents > 0 && (
              <div className="flex justify-between gap-2 text-rose-600 dark:text-rose-400 font-medium">
                <span className="tabular-nums">{language === 'th' ? 'ส่วนลดท้ายบิล' : 'Ticket Discount'} ({orderDiscountBps / 100}%)</span>
                <span className="font-mono tabular-nums font-bold shrink-0">-{formatMoney(totals.orderDiscount)}</span>
              </div>
            )}

            <div className="flex justify-between gap-2 text-brand-text-secondary text-[11px]">
              <span>{t.pos.vatIncluded}</span>
              <span className="font-mono tabular-nums font-medium shrink-0">{formatMoney(totals.totalTax)}</span>
            </div>

            {/* Prominent Grand Total Block with pulse & highlight animation */}
            <div
              className={`p-2 sm:p-2.5 rounded-xl border transition-all duration-300 ease-out flex items-baseline justify-between gap-2 mt-1 ${
                isTotalPulsing
                  ? `${prefersReducedMotion ? '' : 'animate-total-pulse '}bg-success-subtle border-success/50 ring-2 ring-success/25 shadow-xs`
                  : 'border-brand-border/80 bg-brand-bg/50'
              }`}
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs sm:text-sm font-black text-brand-text uppercase tracking-wide">
                    {t.pos.total}
                  </span>
                  <AnimatePresence>
                    {isTotalPulsing && (
                      <motion.span
                        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7, x: -6 }}
                        animate={{ opacity: 1, scale: 1, x: 0 }}
                        exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.8 }}
                        transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
                        className={`inline-flex items-center gap-1 text-[10px] font-black text-success-text bg-success-subtle border border-success/30 px-1.5 py-0.5 rounded-full shadow-2xs ${
                          prefersReducedMotion ? '' : 'animate-bounce-short'
                        }`}
                      >
                        <Zap className="h-2.5 w-2.5 text-warning fill-current shrink-0" aria-hidden="true" />
                        <span>{language === 'th' ? 'ยอดรวมอัปเดต' : 'Total Updated'}</span>
                      </motion.span>
                    )}
                  </AnimatePresence>
                </div>
                {secondaryTotals && (
                  <div className="text-[11px] text-brand-text-secondary font-mono tabular-nums font-medium">
                    ≈ {formatMoney(secondaryTotals.grandTotal)} ({activeSecondaryCurrency})
                  </div>
                )}
              </div>
              <div className="text-right shrink-0">
                <motion.span
                  key={totals.grandTotal.amountInCents}
                  initial={prefersReducedMotion ? false : { scale: 0.95 }}
                  animate={{ scale: isTotalPulsing && !prefersReducedMotion ? [1, 1.14, 1] : 1 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.35, ease: 'easeOut' }}
                  className={`inline-block text-xl sm:text-2xl font-black font-mono tabular-nums tracking-tight transition-colors ${
                    isTotalPulsing
                      ? `text-success-text${prefersReducedMotion ? '' : ' animate-total-text'}`
                      : 'text-primary'
                  }`}
                >
                  {formatMoney(totals.grandTotal)}
                </motion.span>
              </div>
            </div>
          </div>
        </div>

        {/* Lower Part: Action Buttons & Primary Checkout CTAs */}
        <div className="pt-1.5 sm:pt-2">
          {/* Secondary Quick Toolbar (destructive Clear Cart isolated from Checkout CTAs below) */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={!hasItems}
              onClick={() => {
                if (!hasItems) return;
                playScannerSound('click');
                setIsClearConfirmOpen(true);
              }}
              title={language === 'th' ? 'เริ่มขายใหม่ / ล้างตะกร้า' : 'New Sale (Clear)'}
              className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all theme-btn-radius active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                hasItems
                  ? 'border-rose-200 dark:border-rose-950/60 bg-rose-50/50 dark:bg-rose-950/20 text-rose-600 dark:text-rose-400 hover:bg-rose-100/50 cursor-pointer'
                  : 'border-brand-border/40 text-brand-text-muted bg-brand-surface cursor-not-allowed opacity-50'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{language === 'th' ? 'ล้างบิล' : 'Clear'}</span>
            </button>

            <button
              type="button"
              disabled={!hasItems}
              onClick={() => {
                if (!hasItems) return;
                playScannerSound('click');
                setIsParkModalOpen(true);
              }}
              title={t.pos.holdCart}
              className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all theme-btn-radius active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                hasItems
                  ? 'border-brand-border bg-brand-bg text-brand-text hover:border-primary/50 cursor-pointer'
                  : 'border-brand-border/40 text-brand-text-muted bg-brand-surface cursor-not-allowed opacity-50'
              }`}
            >
              <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{language === 'th' ? 'พักบิล' : 'Park'}</span>
            </button>

            <button
              type="button"
              disabled={!hasItems}
              onClick={() => {
                if (!hasItems) return;
                playScannerSound('click');
                setIsReceiptPreviewOpen(true);
              }}
              title={language === 'th' ? 'ดูตัวอย่างใบเสร็จ' : 'Receipt Preview'}
              className={`min-h-[44px] min-w-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all theme-btn-radius active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                hasItems
                  ? 'border-brand-border bg-brand-bg text-brand-text hover:border-primary/50 cursor-pointer'
                  : 'border-brand-border/40 text-brand-text-muted bg-brand-surface cursor-not-allowed opacity-50'
              }`}
            >
              <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{language === 'th' ? 'ใบเสร็จ' : 'Receipt'}</span>
            </button>
          </div>

          {/* Dual Checkout Action Row: Quick-Pay & Standard Checkout */}
          <div className="pt-2 mt-1.5 sm:pt-2.5 sm:mt-2 border-t border-brand-border/70 flex items-center gap-2">
            {/* Quick-Pay CTA for Instant 1-Tap Checkout */}
            <button
              type="button"
              id="cart-quickpay-trigger-btn"
              disabled={!hasItems}
              onClick={() => {
                if (!hasItems) return;
                triggerHaptic('medium');
                playScannerSound('click');
                if (onOpenQuickPay) {
                  onOpenQuickPay();
                } else {
                  window.dispatchEvent(new CustomEvent('prodx:open-quickpay'));
                }
              }}
              title={`${language === 'th' ? 'ชำระด่วนสำหรับผู้จัดการ (แตะครั้งเดียว)' : 'Manager Quick-Pay (1-Tap Checkout)'} [Alt+P]`}
              className={`min-h-[48px] min-w-[44px] px-3.5 py-2 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 transition-all theme-btn-radius active:scale-[0.97] motion-reduce:active:scale-100 shrink-0 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta focus-visible:ring-offset-2 ${
                hasItems
                  ? 'bg-amber-500 hover:bg-amber-400 text-black border-amber-400/80 shadow-xs cursor-pointer ring-2 ring-amber-400/30'
                  : 'bg-brand-border/60 text-brand-text-muted border-brand-border/40 cursor-not-allowed'
              }`}
            >
              <Zap className="h-4 w-4 fill-current text-black shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">
                {language === 'th' ? 'จ่ายด่วน' : 'Quick-Pay'}
              </span>
              <kbd className="hidden xl:inline-flex text-[9px] font-mono font-bold px-1 py-0.5 rounded bg-black/15 text-black/80">
                Alt+P
              </kbd>
            </button>

            {/* Primary Full Checkout Button CTA */}
            <button
              type="button"
              id="cart-full-checkout-btn"
              disabled={!hasItems}
              title={`${t.pos.checkoutBtn} [Alt+C]`}
              onClick={() => {
                if (!hasItems) return;
                triggerHaptic('heavy');
                playScannerSound('click');
                setIsCheckoutModalOpen(true);
              }}
              className={`flex-1 min-w-0 min-h-[48px] px-4 py-2 flex items-center justify-between gap-2 rounded-xl font-bold text-sm tracking-wide shadow-sm transition-all theme-btn-radius active:scale-[0.97] motion-reduce:active:scale-100 ${
                hasItems
                  ? 'bg-cta hover:bg-cta-hover active:bg-cta-pressed text-cta-text cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta focus-visible:ring-offset-2'
                  : 'bg-brand-border/60 text-brand-text-muted cursor-not-allowed'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <CreditCard className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t.pos.checkoutBtn}</span>
                <kbd className="hidden 2xl:inline-flex text-[9px] font-mono font-bold px-1 py-0.5 rounded bg-black/15 text-cta-text/80 shrink-0">
                  Alt+C
                </kbd>
              </div>
              <span className="font-mono tabular-nums font-black text-base sm:text-lg shrink-0">
                {formatMoney(totals.grandTotal)}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Modals & Dialogs */}
      <CustomerSelectModal
        isOpen={isCustomerModalOpen}
        onClose={() => setIsCustomerModalOpen(false)}
        selectedCustomer={customer}
        onSelectCustomer={setCustomer}
      />

      <PaymentConfirmationModal
        isOpen={isCheckoutModalOpen}
        onClose={() => setIsCheckoutModalOpen(false)}
        onOrderCompleted={(ord: Order) => {
          console.info('[CartPanel] Order finished:', ord.orderNumber);
        }}
      />

      <ThermalReceiptSlideOver
        isOpen={isReceiptPreviewOpen}
        onClose={() => setIsReceiptPreviewOpen(false)}
      />

      <DiscountModal
        isOpen={discountModalConfig?.isOpen || false}
        onClose={() => setDiscountModalConfig(null)}
        targetType={discountModalConfig?.targetType || 'cart'}
        targetName={discountModalConfig?.targetName || ''}
        currentDiscountBps={discountModalConfig?.currentBps || 0}
        basePriceCents={discountModalConfig?.basePriceCents || 0}
        currency={totals.grossSubtotal.currency}
        item={discountModalConfig?.item}
        cartItemCount={items.length}
        onApply={(bps, applyToAll) => {
          if (discountModalConfig?.targetType === 'item') {
            if (applyToAll) {
              setAllItemsDiscount(bps);
              if (bps > 0) {
                addToast({
                  type: 'success',
                  title: language === 'th' ? 'ใช้ส่วนลดกับทุกรายการแล้ว' : 'Discount Applied to All Items',
                  message:
                    language === 'th'
                      ? `ปรับส่วนลด ${bps / 100}% ให้กับสินค้าทั้ง ${items.length} รายการในตะกร้า`
                      : `Applied ${bps / 100}% discount across all ${items.length} items in cart`,
                });
              } else {
                addToast({
                  type: 'info',
                  title: language === 'th' ? 'ล้างส่วนลดทุกรายการแล้ว' : 'Discount Cleared',
                  message:
                    language === 'th'
                      ? `ล้างส่วนลดสินค้าทั้ง ${items.length} รายการในตะกร้าแล้ว`
                      : `Cleared discounts on all ${items.length} items in cart`,
                });
              }
            } else if (discountModalConfig.targetId) {
              setItemDiscount(discountModalConfig.targetId, bps);
            }
          } else if (discountModalConfig?.targetType === 'cart') {
            setOrderDiscount(bps);
          }
        }}
      />

      <ParkCartModal
        isOpen={isParkModalOpen}
        onClose={() => setIsParkModalOpen(false)}
        onConfirm={holdCurrentCart}
        defaultLabel={customer ? customer.name : ''}
      />

      <HoldOrdersModal
        isOpen={isHoldModalOpen}
        onClose={() => setIsHoldModalOpen(false)}
      />

      <Modal
        isOpen={isClearConfirmOpen}
        onClose={() => setIsClearConfirmOpen(false)}
        title={language === 'th' ? 'ยืนยันการเริ่มขายใหม่ / ล้างตะกร้า' : 'Confirm New Sale / Clear Cart'}
        description={
          language === 'th'
            ? `คุณมีรายการสินค้าอยู่ ${items.length} รายการในตะกร้า คุณแน่ใจหรือไม่ว่าต้องการเริ่มการขายใหม่และล้างตะกร้าใบนี้? ข้อมูลรายการปัจจุบันจะสูญหาย`
            : `You currently have ${items.length} items in your cart. Are you sure you want to clear this cart and start a new sale? Current progress will be lost.`
        }
        maxWidth="md"
        footer={
          <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full">
            <Button
              variant="danger"
              className="w-full sm:flex-1 rounded-lg order-1 sm:order-2 theme-btn-radius active-scale"
              onClick={() => {
                playScannerSound('warning');
                clearCart();
                setIsClearConfirmOpen(false);
              }}
              leftIcon={<RotateCcw className="h-4 w-4" />}
            >
              {language === 'th' ? 'ใช่, เริ่มขายใหม่ (ล้างตะกร้า)' : 'Yes, Clear & Start New'}
            </Button>
            <Button
              variant="outline"
              className="w-full sm:w-auto rounded-lg border-crisp border-border order-2 sm:order-1 theme-btn-radius active-scale"
              onClick={() => setIsClearConfirmOpen(false)}
            >
              {language === 'th' ? 'ยกเลิก' : 'Cancel'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-text/70 leading-relaxed">
            {language === 'th'
              ? 'การดำเนินการนี้จะทำการรีเซ็ตตะกร้าเป็นค่าว่าง และล้างสมาชิกลูกค้าที่ผูกไว้ เพื่อให้คุณสามารถเริ่มให้บริการบิลใหม่ได้ทันที'
              : 'This action will completely empty the cart and detach any customer loyalty accounts, allowing you to scan fresh items immediately.'}
          </p>
        </div>
      </Modal>
    </div>
  );
};
