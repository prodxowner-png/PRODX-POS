import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { useOfflineStatus } from '../../context/OfflineContext';
import { useSettings } from '../../context/SettingsContext';
import { Terminal, Shield, Database, Cpu, Keyboard } from 'lucide-react';
import { SyncLatencyIndicator } from './SyncLatencyIndicator';

export interface StatusBarProps {
  className?: string;
}

export const StatusBar: React.FC<StatusBarProps> = ({ className = '' }) => {
  const { session, operationalScope } = useAuth();
  const { isOnline, pendingCount, openSyncActivity } = useOfflineStatus();
  const { config } = useSettings();

  if (!session) return null;

  const activeScope = session.operationalScope ?? operationalScope;

  return (
    <footer className={`h-8 w-full max-w-full overflow-hidden border-t border-border border-crisp bg-card/80 px-3 sm:px-5 flex items-center justify-between gap-2 text-[10px] text-text/60 font-mono shrink-0 select-none z-20 whitespace-nowrap [@media(max-height:460px)]:hidden ${className}`}>
      {/* Left items */}
      <div className="flex items-center gap-2.5 sm:gap-3.5 uppercase tracking-wider font-semibold min-w-0 overflow-hidden">
        <span
          className="flex items-center gap-1.5 min-w-0 truncate"
          title={
            activeScope
              ? `${activeScope.organizationName} (${activeScope.organizationSlug}) · ${activeScope.branchName} · ${activeScope.terminalName} (${activeScope.terminalCode})`
              : undefined
          }
        >
          <Terminal className="h-3 w-3 text-text/40 shrink-0" />
          <span className="text-text/60 shrink-0">
            {activeScope?.organizationSlug || session.organization.slug}
          </span>
          <span className="text-text/30 shrink-0">/</span>
          <span className="text-text font-bold truncate">
            {activeScope?.branchName || session.currentStore.code}
          </span>
        </span>

        <span className="hidden sm:inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          <Shield className="h-3 w-3 text-success shrink-0" />
          <span className="text-text/60">ROLE:</span>
          <span className="text-success-text font-bold">{session.currentUser.role}</span>
        </span>

        <span className="hidden md:inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
          <span className="text-text/60">REG:</span>
          <span className="text-text/80">
            {activeScope?.terminalCode || session.registerId}
          </span>
        </span>
      </div>

      {/* Right items */}
      <div className="flex items-center gap-2 sm:gap-3 uppercase tracking-wider font-semibold shrink-0 whitespace-nowrap">
        <span className="hidden 2xl:inline-flex items-center gap-1 text-text/60 border border-border border-crisp px-1.5 py-0.5 rounded bg-background/80 shrink-0">
          <span>
            ADAPTER: {import.meta.env.DEV ? 'CLIENT-HYBRID (DEV)' : 'PRODUCTION EDGE'}
          </span>
        </span>

        <span className="hidden xl:inline-flex items-center gap-1 text-success-text shrink-0">
          <Cpu className="h-3 w-3 shrink-0" />
          <span>DECIMAL-SAFE FINANCIAL CORE</span>
        </span>

        {/* Keyboard Focus Status Indicator */}
        <span className="hidden lg:inline-flex items-center gap-1.5 shrink-0" title="Keyboard Focus Strategy">
          <Keyboard className="h-3 w-3 text-text/40 shrink-0" />
          <span className="text-text/60">KBD:</span>
          <span className={config.hardware?.keyboardFocusCapture !== false ? 'text-success-text font-bold' : 'text-warning-text font-bold'}>
            {config.hardware?.keyboardFocusCapture !== false ? 'CAPTURE' : 'PASSTHROUGH'}
          </span>
        </span>

        {/* Real-Time Sync Latency (Round-Trip Time between local operations and cloud database) */}
        <SyncLatencyIndicator />

        {/* Sync Activity Quick Trigger Button */}
        <button
          type="button"
          onClick={openSyncActivity}
          className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-border border-crisp bg-background hover:bg-card text-text/80 hover:text-text transition-all duration-150 cursor-pointer active:scale-95 shrink-0 whitespace-nowrap"
          title="Open Sync Activity Panel (ประวัติการซิงก์ข้อมูล Local Cache ↔ Cloud DB) [Alt+S]"
        >
          <Database className="h-3 w-3 text-primary shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline text-text/60">OUTBOX:</span>
          <span className={`font-bold ${pendingCount > 0 ? 'text-warning-text animate-pulse motion-reduce:animate-none' : 'text-text/80'}`}>
            {pendingCount}
          </span>
          <span className="text-text/30" aria-hidden="true">|</span>
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isOnline ? 'bg-success' : 'bg-warning'}`} aria-hidden="true" />
          <span className={isOnline ? 'text-success-text font-bold' : 'text-warning-text font-bold'}>
            {isOnline ? 'LIVE' : 'OFFLINE'}
          </span>
        </button>
      </div>
    </footer>
  );
};
