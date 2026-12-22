import React, { useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { ShieldAlert, GitMerge, X } from 'lucide-react';
import { Button } from '../common/Button';
import { Badge } from '../common/Badge';

export interface ConflictData {
  id: string;
  type: string;
  idempotencyKey: string;
  createdAt: string;
  localPayload: any;
  cloudPayload: any;
  errorMessage?: string;
}

export interface ConflictResolutionDialogProps {
  isOpen: boolean;
  conflict: ConflictData | null;
  onResolve: (resolution: 'keep_local' | 'keep_cloud' | 'merge') => void;
  onClose: () => void;
}

export const ConflictResolutionDialog: React.FC<ConflictResolutionDialogProps> = ({
  isOpen,
  conflict,
  onResolve,
  onClose,
}) => {
  const { language } = useLanguage();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !conflict) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="conflict-dialog-title"
        className="bg-card text-text w-full max-w-2xl max-h-[90vh] max-h-[90dvh] rounded-2xl sm:rounded-3xl shadow-2xl border border-rose-500/30 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-rose-500/10 border-b border-rose-500/20 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/20 flex items-center justify-center text-rose-500 shrink-0">
              <ShieldAlert className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="conflict-dialog-title" className="text-base sm:text-lg font-bold text-rose-700 dark:text-rose-400">
                {language === 'th' ? 'ตรวจพบความขัดแย้งของข้อมูล (Data Conflict Detected)' : 'Data Synchronization Conflict Detected'}
              </h2>
              <p className="text-xs text-text-muted">
                {language === 'th'
                  ? 'ข้อมูลในเครื่อง (Local) และข้อมูลบนคลาวด์ (Cloud) มีการแก้ไขเปลี่ยนแปลงขัดแย้งกัน กรุณาเลือกเวอร์ชันที่ต้องการเก็บรักษา'
                  : 'Local and cloud versions conflict. Please choose which version to retain.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={language === 'th' ? 'ปิดหน้าต่างจัดการความขัดแย้ง' : 'Close conflict dialog'}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-card-hover rounded-xl text-text-muted hover:text-text transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Conflict Details Body */}
        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
          <div className="bg-background p-4 rounded-2xl border border-border space-y-2 text-xs">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <span className="font-bold text-text uppercase">
                {conflict.type.replace(/_/g, ' ')}
              </span>
              <Badge variant="danger" size="sm">
                Conflict Requires Attention
              </Badge>
            </div>
            <div className="text-text-muted font-mono break-all">
              Idempotency Key: {conflict.idempotencyKey} • Created: {new Date(conflict.createdAt).toLocaleString('th-TH')}
            </div>
            {conflict.errorMessage && (
              <div className="text-rose-600 dark:text-rose-400 font-medium pt-1">
                Error: {conflict.errorMessage}
              </div>
            )}
          </div>

          {/* Side-by-Side Comparison */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Local Version */}
            <div className="bg-card p-4 rounded-2xl border border-border flex flex-col justify-between space-y-3">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold uppercase text-primary">
                    {language === 'th' ? 'เวอร์ชันในเครื่อง (Local)' : 'Local Version'}
                  </span>
                  <Badge variant="primary" size="sm">Client</Badge>
                </div>
                <pre className="bg-background p-3 rounded-xl text-xs font-mono overflow-x-auto max-h-48 text-text/90 border border-border">
                  {JSON.stringify(conflict.localPayload, null, 2)}
                </pre>
              </div>
              <Button
                variant="primary"
                onClick={() => onResolve('keep_local')}
                className="w-full min-h-[44px] text-xs"
              >
                {language === 'th' ? 'เก็บเวอร์ชันเครื่อง (Keep Local)' : 'Keep Local Version'}
              </Button>
            </div>

            {/* Cloud Version */}
            <div className="bg-card p-4 rounded-2xl border border-border flex flex-col justify-between space-y-3">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold uppercase text-amber-600 dark:text-amber-400">
                    {language === 'th' ? 'เวอร์ชันบนคลาวด์ (Cloud)' : 'Cloud Version'}
                  </span>
                  <Badge variant="warning" size="sm">Server</Badge>
                </div>
                <pre className="bg-background p-3 rounded-xl text-xs font-mono overflow-x-auto max-h-48 text-text/90 border border-border">
                  {JSON.stringify(conflict.cloudPayload, null, 2)}
                </pre>
              </div>
              <Button
                variant="outline"
                onClick={() => onResolve('keep_cloud')}
                className="w-full min-h-[44px] text-xs"
              >
                {language === 'th' ? 'เก็บเวอร์ชันคลาวด์ (Keep Cloud)' : 'Keep Cloud Version'}
              </Button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:pb-4 bg-card-hover/20 border-t border-border flex flex-wrap items-center justify-between gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onResolve('merge')}
            className="min-h-[44px]"
          >
            <GitMerge className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            {language === 'th' ? 'ผสานข้อมูลทั้งสอง (Auto-Merge)' : 'Merge Both Versions'}
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="min-h-[44px]"
          >
            {language === 'th' ? 'ไว้ภายหลัง' : 'Resolve Later'}
          </Button>
        </div>
      </div>
    </div>
  );
};
