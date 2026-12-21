import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { Order, CartLineItem } from '../../domain/order';
import { formatMoney, createMoney } from '../../domain/money';
import { createRefundApi } from '../../adapters/refundApiFactory';
import { createProductionSupervisorAuthorizationApi } from '../../adapters/productionSupervisorAuthorizationApi';
import { authenticateSupervisorWithSupabase } from '../../lib/supabaseSupervisorAuth';
import { Modal } from '../../components/common/Modal';
import { Button } from '../../components/common/Button';
import { Badge } from '../../components/common/Badge';
import { playScannerSound } from '../../services/soundService';
import { triggerHaptic } from '../../services/hapticService';
import {
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Package,
  FileText,
  DollarSign,
  Tag
} from 'lucide-react';

export interface ReturnsAuthorizationModuleProps {
  order: Order | null;
  isOpen: boolean;
  onClose: () => void;
  onReturnCompleted?: () => void;
}

export const ReturnsAuthorizationModule: React.FC<ReturnsAuthorizationModuleProps> = ({
  order,
  isOpen,
  onClose,
  onReturnCompleted,
}) => {
  const { session } = useAuth();
  const { language } = useLanguage();
  const { addToast } = useToast();

  const [selectedItems, setSelectedItems] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState<'defective' | 'wrong_item' | 'customer_change' | 'expired'>('defective');
  const [stockDisposition, setStockDisposition] = useState<'restock_resellable' | 'scrap_writeoff'>('restock_resellable');
  const [refundMethod, setRefundMethod] = useState<'original_tender' | 'store_credit'>('original_tender');
  const [supervisorPin, setSupervisorPin] = useState('');
  const [supervisorToken, setSupervisorToken] = useState<string | null>(null);
  const [isPinValidated, setIsPinValidated] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!order || !session) return null;

  const handleQuantityToggle = (lineId: string, maxQty: number, nextQty: number) => {
    triggerHaptic('tap');
    const clamped = Math.max(0, Math.min(maxQty, nextQty));
    setSelectedItems((prev) => ({
      ...prev,
      [lineId]: clamped,
    }));
    setIsPinValidated(false);
    setSupervisorToken(null);
  };

  // Exact BigInt allocation matching server/transactions/refund-service.ts
  const totalReturnCents = order.items.reduce((acc, item) => {
    const qty = selectedItems[item.lineId] || 0;
    if (qty <= 0) return acc;
    const lineCents = BigInt(item.lineTotal.amountInCents);
    const q = BigInt(qty);
    const totalQ = BigInt(Math.max(1, item.quantity));
    const allocatedCents = Number((lineCents * q + totalQ / 2n) / totalQ);
    return acc + allocatedCents;
  }, 0);

  const totalReturnMoney = createMoney(totalReturnCents, order.totals.grandTotal.currency);

  const handleVerifySupervisorPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supervisorPin) {
      playScannerSound('error');
      addToast({
        title: language === 'th' ? 'กรุณาระบุรหัสผู้จัดการ' : 'Supervisor Account Password Required',
        message: language === 'th' ? 'กรุณากรอกรหัส PIN หรือรหัสผ่านผู้จัดการเพื่อยืนยันสิทธิ์บนเซิร์ฟเวอร์' : 'Enter a valid manager credential.',
        type: 'error',
      });
      return;
    }

    try {
      const proof = await authenticateSupervisorWithSupabase(session.currentUser.email, supervisorPin);
      const authApi = createProductionSupervisorAuthorizationApi(session.token);
      const grant = await authApi.authorize({
        action: 'refund',
        orderId: order.id,
        supervisorUserId: session.currentUser.id,
        supervisorAccessToken: proof.accessToken,
      });
      setSupervisorToken(grant.authorizationToken);
      setIsPinValidated(true);
      playScannerSound('success');
      addToast({
        title: language === 'th' ? 'การอนุมัติผู้จัดการสำเร็จ' : 'Supervisor Authorized',
        message: language === 'th' ? 'ได้รับการยืนยันสิทธิ์จากเซิร์ฟเวอร์ในการคืนเงินและปรับปรุงสต็อก' : 'Server return authorization verified.',
        type: 'success',
      });
    } catch (err: any) {
      playScannerSound('error');
      addToast({
        title: language === 'th' ? 'การยืนยันสิทธิ์ล้มเหลว' : 'Authorization Failed',
        message: err?.message || (language === 'th' ? 'รหัสผู้จัดการไม่ถูกต้องหรือไม่มีสิทธิ์อนุมัติ' : 'Invalid supervisor credential or insufficient permissions.'),
        type: 'error',
      });
    }
  };

  const handleSubmitReturn = async () => {
    if (!isPinValidated || !supervisorToken || totalReturnCents <= 0) return;

    setIsSubmitting(true);
    triggerHaptic('heavy');

    try {
      const refundApi = createRefundApi(session.token);
      const restockItemsPayload =
        stockDisposition === 'restock_resellable'
          ? order.items
              .map((item) => ({
                productId: item.product.id,
                quantity: selectedItems[item.lineId] || 0,
              }))
              .filter((entry) => entry.quantity > 0)
          : [];
      const tenderMethod =
        order.payments[0]?.method === 'card'
          ? 'card'
          : order.payments[0]?.method === 'qr_digital'
          ? 'qr_digital'
          : 'cash';

      if (refundApi.mode === 'production') {
        await refundApi.refund({
          orderId: order.id,
          refundAmount: totalReturnMoney,
          refundMethod: tenderMethod,
          reason: `Return (${returnReason} / ${stockDisposition})`,
          idempotencyKey: `return:${order.id}:${crypto.randomUUID()}`,
          supervisorAuthorizationToken: supervisorToken,
          itemsToRestock: restockItemsPayload,
        });
      } else {
        await refundApi.refundOrder(
          session.currentStore.id,
          order.id,
          totalReturnMoney,
          `Return (${returnReason} / ${stockDisposition})`,
          tenderMethod,
          stockDisposition === 'restock_resellable',
          session.currentUser.id,
          session.currentUser.name,
          restockItemsPayload
        );
      }

      playScannerSound('payment_success');
      window.dispatchEvent(new CustomEvent('prodx:inventory-updated'));
      onClose();
      onReturnCompleted?.();

      addToast({
        title: language === 'th' ? 'อนุมัติรับคืนเงินสำเร็จ' : 'Return Processed & Authorized',
        message: `${language === 'th' ? 'ใบคืนเงินสำหรับออเดอร์' : 'Refund ticket for'} ${order.orderNumber} (${formatMoney(totalReturnMoney)})`,
        type: 'success',
      });
    } catch (err: any) {
      playScannerSound('error');
      addToast({
        title: language === 'th' ? 'ทำรายการคืนเงินไม่สำเร็จ' : 'Return Failed',
        message: err?.message || (language === 'th' ? 'ไม่สามารถบันทึกการคืนเงินได้' : 'Could not commit return transaction.'),
        type: 'error',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={language === 'th' ? 'อนุมัติคืนเงิน & รับคืนสินค้า (Returns Authorization)' : 'Return & Exchange Authorization'}
      description={`${language === 'th' ? 'ตรวจสอบรายการสินค้า ประเมินสภาพสต็อก และอนุมัติการคืนเงินสำหรับบิล' : 'Item condition inspection, restock disposition & refund authorization for'} ${order.orderNumber}`}
      maxWidth="2xl"
    >
      <div className="space-y-4">
        {/* Order Header Summary */}
        <div className="p-3.5 rounded-xl bg-card border border-border flex items-center justify-between text-xs">
          <div>
            <div className="font-mono ds-tabular-nums font-black text-text text-sm">{order.orderNumber}</div>
            <div className="text-brand-text-secondary font-mono ds-tabular-nums mt-0.5">{new Date(order.createdAt).toLocaleString()} · {order.cashierName}</div>
          </div>

          <Badge variant="primary" size="md" className="font-mono ds-tabular-nums font-bold">
            {formatMoney(order.totals.grandTotal)}
          </Badge>
        </div>

        {/* Item Selection List */}
        <div className="space-y-2">
          <label className="block text-xs font-bold text-brand-text-secondary">
            {language === 'th' ? 'เลือกรายการและจำนวนสินค้าที่ต้องการคืน:' : 'Select Items & Quantities to Return:'}
          </label>

          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {order.items.map((item) => {
              const selectedQty = selectedItems[item.lineId] || 0;
              const isSelected = selectedQty > 0;

              return (
                <div
                  key={item.lineId}
                  className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 transition-all ${
                    isSelected ? 'border-rose-500/50 bg-rose-500/5' : 'border-border bg-background'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-text truncate">{item.product.name}</div>
                    <div className="text-[11px] text-brand-text-secondary font-mono ds-tabular-nums">
                      {item.product.sku} · {formatMoney(item.unitPrice)} / {item.product.unitOfMeasure}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center gap-1 border border-border rounded-xl bg-card p-1">
                      <button
                        type="button"
                        aria-label={language === 'th' ? `ลดจำนวนคืน ${item.product.name}` : `Decrease return quantity for ${item.product.name}`}
                        onClick={() => handleQuantityToggle(item.lineId, item.quantity, selectedQty - 1)}
                        className="min-w-[var(--ds-touch-min)] min-h-[var(--ds-touch-min)] rounded-lg bg-background hover:bg-border/40 font-bold flex items-center justify-center text-text cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                      >
                        -
                      </button>
                      <span className="font-mono ds-tabular-nums font-bold w-6 text-center">{selectedQty}</span>
                      <button
                        type="button"
                        aria-label={language === 'th' ? `เพิ่มจำนวนคืน ${item.product.name}` : `Increase return quantity for ${item.product.name}`}
                        onClick={() => handleQuantityToggle(item.lineId, item.quantity, selectedQty + 1)}
                        className="min-w-[var(--ds-touch-min)] min-h-[var(--ds-touch-min)] rounded-lg bg-background hover:bg-border/40 font-bold flex items-center justify-center text-text cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
                      >
                        +
                      </button>
                    </div>
                    <span className="text-[10px] text-brand-text-secondary font-mono ds-tabular-nums">/ {item.quantity}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Disposition & Refund Options */}
        {totalReturnCents > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-card border border-border">
            <div>
              <label className="block text-[11px] font-bold text-brand-text-secondary mb-1">
                {language === 'th' ? 'สาเหตุการคืนสินค้า' : 'Return Reason'}
              </label>
              <select
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value as any)}
                className="w-full min-h-[var(--ds-touch-min)] px-3 rounded-xl border border-border bg-background text-xs text-text font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
              >
                <option value="defective">{language === 'th' ? 'สินค้าชำรุด / เสียหาย' : 'Defective / Damaged'}</option>
                <option value="wrong_item">{language === 'th' ? 'หยิบสินค้าผิด' : 'Wrong Item Picked'}</option>
                <option value="customer_change">{language === 'th' ? 'ลูกค้าเปลี่ยนใจ' : 'Customer Changed Mind'}</option>
                <option value="expired">{language === 'th' ? 'สินค้าหมดอายุ' : 'Expired Product'}</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-brand-text-secondary mb-1">
                {language === 'th' ? 'การจัดการสต็อก' : 'Restock Disposition'}
              </label>
              <select
                value={stockDisposition}
                onChange={(e) => setStockDisposition(e.target.value as any)}
                className="w-full min-h-[var(--ds-touch-min)] px-3 rounded-xl border border-border bg-background text-xs text-text font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta"
              >
                <option value="restock_resellable">{language === 'th' ? 'คืนสต็อกพร้อมขาย (Restock)' : 'Restock as Resellable'}</option>
                <option value="scrap_writeoff">{language === 'th' ? 'ตัดเป็นสินค้าชำรุด (Scrap/Write-off)' : 'Scrap & Write-Off'}</option>
              </select>
            </div>
          </div>
        )}

        {/* Supervisor PIN Authorization Block */}
        {totalReturnCents > 0 && !isPinValidated && (
          <form onSubmit={handleVerifySupervisorPin} className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
              <Lock className="h-4 w-4 text-amber-500" aria-hidden="true" />
              <span>{language === 'th' ? 'การอนุมัติสิทธิ์จากผู้จัดการ (Supervisor Verification)' : 'Manager Account Password Required'}</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                value={supervisorPin}
                onChange={(e) => setSupervisorPin(e.target.value)}
                placeholder={language === 'th' ? 'รหัสผ่านบัญชีผู้จัดการ' : 'Supervisor account password'}
                className="flex-1 min-h-[var(--ds-touch-min)] px-3 rounded-xl border border-border bg-card text-xs font-mono ds-tabular-nums font-bold text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-cta"
              />
              <Button size="sm" variant="primary" type="submit" leftIcon={<ShieldCheck className="h-4 w-4" />}>
                {language === 'th' ? 'ยืนยันรหัสผ่าน' : 'Verify Password'}
              </Button>
            </div>
          </form>
        )}

        {/* Total & Final Submission */}
        {totalReturnCents > 0 && isPinValidated && (
          <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-between shadow-2xs">
            <div>
              <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 uppercase">
                {language === 'th' ? 'อนุมัติยอดเงินคืนรวม' : 'Authorized Refund Total'}
              </div>
              <div className="text-2xl font-black font-mono ds-tabular-nums text-emerald-700 dark:text-emerald-300">
                {formatMoney(totalReturnMoney)}
              </div>
            </div>

            <Button
              variant="primary"
              size="md"
              isLoading={isSubmitting}
              onClick={handleSubmitReturn}
              className="min-h-[var(--ds-control-primary-min-block)] bg-brand-primary hover:bg-brand-primary-hover text-brand-primary-text font-bold"
              leftIcon={<RotateCcw className="h-4 w-4" />}
            >
              {language === 'th' ? 'ยืนยันคืนเงิน & รับคืนสินค้า' : 'Process Refund'}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
};
