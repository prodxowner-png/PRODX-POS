import React, { createContext, useContext, useState, useCallback, useRef, useId, useMemo, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, AlertOctagon, ShieldAlert, Check, X, Loader2 } from 'lucide-react';
import { useLanguage } from './LanguageContext';
import { Button } from '../components/common/Button';
import { useFocusTrap } from '../hooks/useFocusTrap';

export interface ConfirmationOptions {
  title: string;
  message: string | ReactNode;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'primary';
  icon?: 'trash' | 'warning' | 'alert' | 'shield';
  /**
   * If provided, requires the user to type this exact text into a confirmation input
   * before the confirm button becomes enabled (e.g. typing the entity name or 'DELETE').
   */
  requireMatchText?: string;
  matchPrompt?: string;
  /**
   * Additional impact summary bullet points or affected counts
   */
  impactDetails?: {
    label: string;
    value: string | number;
    danger?: boolean;
  }[];
}

interface ConfirmationContextValue {
  confirm: (options: ConfirmationOptions) => Promise<boolean>;
  close: () => void;
  isOpen: boolean;
}

const ConfirmationDialogContext = createContext<ConfirmationContextValue | null>(null);

export const ConfirmationDialogProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { language } = useLanguage();
  const isThai = language === 'th';

  const [dialogState, setDialogState] = useState<{
    isOpen: boolean;
    options: ConfirmationOptions | null;
  }>({
    isOpen: false,
    options: null,
  });

  const [userInputMatch, setUserInputMatch] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Store promise resolver
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((options: ConfirmationOptions): Promise<boolean> => {
    setUserInputMatch('');
    setIsSubmitting(false);
    setDialogState({
      isOpen: true,
      options,
    });

    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const handleResolve = (result: boolean) => {
    if (resolverRef.current) {
      resolverRef.current(result);
      resolverRef.current = null;
    }
    setDialogState({
      isOpen: false,
      options: null,
    });
    setUserInputMatch('');
    setIsSubmitting(false);
  };

  const handleConfirm = () => {
    setIsSubmitting(true);
    handleResolve(true);
  };

  const handleCancel = () => {
    handleResolve(false);
  };

  const options = dialogState.options;
  const isDanger = !options?.variant || options.variant === 'danger';
  const isWarning = options?.variant === 'warning';

  const isMatchValid = !options?.requireMatchText || userInputMatch.trim() === options.requireMatchText.trim();

  const renderIcon = () => {
    const iconType = options?.icon || (isDanger ? 'trash' : 'warning');
    switch (iconType) {
      case 'trash':
        return <Trash2 className="h-6 w-6 text-rose-600" />;
      case 'alert':
        return <AlertOctagon className="h-6 w-6 text-rose-600" />;
      case 'shield':
        return <ShieldAlert className="h-6 w-6 text-brand-text-accent" />;
      case 'warning':
      default:
        return <AlertTriangle className="h-6 w-6 text-amber-600" />;
    }
  };

  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const matchInputId = useId();

  useFocusTrap(dialogRef, {
    isActive: Boolean(dialogState.isOpen && options),
    returnFocus: true,
    onEscape: () => {
      if (!isSubmitting) {
        handleCancel();
      }
    },
  });

  const contextValue = useMemo<ConfirmationContextValue>(
    () => ({
      confirm,
      close: handleCancel,
      isOpen: dialogState.isOpen,
    }),
    [confirm, handleCancel, dialogState.isOpen]
  );

  return (
    <ConfirmationDialogContext.Provider value={contextValue}>
      {children}

      {/* Global Confirmation Modal (Portaled at z-[120] so it renders above Modal/Drawer z-[100]) */}
      {dialogState.isOpen && options && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              handleCancel();
            }
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="bg-card text-text rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-border space-y-5"
          >
            {/* Header with Danger/Warning Graphic */}
            <div className="flex items-start gap-4">
              <div
                className={`h-12 w-12 rounded-2xl shrink-0 flex items-center justify-center ${
                  isDanger
                    ? 'bg-danger-subtle text-danger ring-4 ring-danger/15'
                    : isWarning
                    ? 'bg-warning-subtle text-warning ring-4 ring-warning/15'
                    : 'bg-primary/10 text-primary ring-4 ring-primary/15'
                }`}
              >
                {renderIcon()}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 id={titleId} className="text-base font-black text-text leading-tight">
                    {options.title}
                  </h3>
                  <button
                    type="button"
                    onClick={handleCancel}
                    disabled={isSubmitting}
                    className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center text-brand-text-secondary hover:text-text hover:bg-background rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                    aria-label="Close dialog"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {options.description && (
                  <p className="text-xs font-semibold text-brand-text-secondary mt-0.5">
                    {options.description}
                  </p>
                )}
              </div>
            </div>

            {/* Message Body */}
            <div className="text-xs text-brand-text-secondary leading-relaxed bg-background p-4 rounded-xl border border-border space-y-2">
              <div className="font-semibold text-text">{options.message}</div>

              {/* Impact Breakdown Pill Details */}
              {options.impactDetails && options.impactDetails.length > 0 && (
                <div className="pt-2 border-t border-border space-y-1.5">
                  <div className="text-[10px] font-black uppercase text-brand-text-secondary tracking-wider">
                    {isThai ? 'ข้อมูลที่จะได้รับผลกระทบ:' : 'Affected System Entities:'}
                  </div>
                  <div className="grid grid-cols-1 gap-1">
                    {options.impactDetails.map((item, idx) => (
                      <div
                        key={idx}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs font-bold ${
                          item.danger
                            ? 'bg-danger-subtle text-danger-text border border-danger/30'
                            : 'bg-card text-text border border-border'
                        }`}
                      >
                        <span className="min-w-0 truncate">{item.label}</span>
                        <span className="font-mono tabular-nums font-black shrink-0">{item.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Explicit Confirmation Input Guard (for High-Risk Destructive Actions) */}
            {options.requireMatchText && (
              <div className="space-y-1.5 pt-1">
                <label htmlFor={matchInputId} className="block text-xs font-black uppercase tracking-wider text-danger-text">
                  {options.matchPrompt ||
                    (isThai
                      ? `กรุณาพิมพ์ "${options.requireMatchText}" เพื่อยืนยันการลบถาวร:`
                      : `Please type "${options.requireMatchText}" to confirm irreversible deletion:`)}
                </label>
                <input
                  id={matchInputId}
                  type="text"
                  autoFocus
                  data-scanner-ignore="true"
                  placeholder={options.requireMatchText}
                  value={userInputMatch}
                  onChange={(e) => setUserInputMatch(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-base sm:text-xs font-mono tabular-nums font-bold bg-background border-2 border-danger/50 focus:border-danger rounded-xl text-text placeholder:text-brand-text-secondary/60"
                />
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border">
              <Button
                variant="outline"
                size="sm"
                onClick={handleCancel}
                disabled={isSubmitting}
                className="font-bold text-xs"
              >
                {options.cancelText || (isThai ? 'ยกเลิก' : 'Cancel')}
              </Button>

              <button
                type="button"
                onClick={handleConfirm}
                disabled={!isMatchValid || isSubmitting}
                className={`min-h-[44px] px-4 py-2 text-xs font-black rounded-xl transition-all shadow-xs flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                  isDanger
                    ? 'bg-danger hover:brightness-110 text-brand-on-solid'
                    : isWarning
                    ? 'bg-warning hover:brightness-110 text-brand-on-solid'
                    : 'bg-primary hover:bg-primary-dark text-primary-foreground'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>{isThai ? 'กำลังดำเนินการ...' : 'Processing...'}</span>
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{options.confirmText || (isThai ? 'ยืนยันการลบ' : 'Confirm Deletion')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </ConfirmationDialogContext.Provider>
  );
};

export const useConfirmation = (): ConfirmationContextValue => {
  const context = useContext(ConfirmationDialogContext);
  if (!context) {
    throw new Error('useConfirmation must be used within a ConfirmationDialogProvider');
  }
  return context;
};
