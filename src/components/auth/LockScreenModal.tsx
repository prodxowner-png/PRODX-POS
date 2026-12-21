import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Eye, EyeOff, Fingerprint, Lock, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { ProdxLogo } from '../common/ProdxLogo';
import { getZIndexClass } from '../../utils/ZIndexManager';

export const LockScreenModal: React.FC = () => {
  const { session, unlockSystem, unlockWithBiometrics, logout, isLocked } = useAuth();
  const { language } = useLanguage();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  if (!isLocked || !session || typeof document === 'undefined') return null;

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) {
      setErrorMsg(language === 'th' ? 'กรุณากรอกรหัสผ่าน' : 'Enter your password.');
      return;
    }
    setIsUnlocking(true);
    setErrorMsg('');
    try {
      if (await unlockSystem(password)) {
        setPassword('');
        return;
      }
      setPassword('');
      setErrorMsg(
        language === 'th'
          ? 'ยืนยันตัวตนไม่สำเร็จ กรุณาตรวจสอบรหัสผ่าน'
          : 'Reauthentication failed. Check your password.',
      );
    } catch {
      setPassword('');
      setErrorMsg(
        language === 'th'
          ? 'ไม่สามารถยืนยันตัวตนกับเซิร์ฟเวอร์ได้'
          : 'Unable to verify your account with the server.',
      );
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleBiometricUnlock = async () => {
    if (isUnlocking) return;
    setIsUnlocking(true);
    setErrorMsg('');
    try {
      const ok = await unlockWithBiometrics();
      if (!ok) {
        setErrorMsg(
          language === 'th'
            ? 'ยืนยันตัวตนชีวมิติไม่สำเร็จ กรุณาลองอีกครั้งหรือใช้รหัสผ่าน'
            : 'Biometric verification failed. Please retry or use your password.',
        );
      }
    } finally {
      setIsUnlocking(false);
    }
  };

  return createPortal(
    <div
      data-density="spacious"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-screen-title"
      className={`fixed inset-0 ${getZIndexClass('modal')} flex select-none items-center justify-center bg-[var(--ds-scrim)] p-4 backdrop-blur-sm`}
    >
      <div className="relative z-10 flex w-full max-w-md flex-col items-center rounded-[var(--ds-radius-2xl)] border border-border bg-card p-6 text-center shadow-[var(--ds-shadow-3)] sm:p-7">
        <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>

        <div className="mb-2"><ProdxLogo variant="horizontal" size="sm" showTagline={false} /></div>
        <h2 id="lock-screen-title" className="mt-1 text-base font-semibold tracking-tight text-text">
          {language === 'th' ? 'หน้าจอถูกล็อกชั่วคราว' : 'Terminal locked'}
        </h2>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-brand-text-secondary">
          {language === 'th'
            ? 'กรอกรหัสผ่านของบัญชีปัจจุบันหรือสแกนชีวมิติเพื่อยืนยันตัวตนอีกครั้ง'
            : 'Enter the current account password or use biometrics to reauthenticate.'}
        </p>

        <div className="my-4 flex w-full items-center gap-3 rounded-xl border border-border bg-background/80 p-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-sm font-bold text-primary">
            {session.currentUser.name.charAt(0)}
          </div>
          <div className="min-w-0 flex-1 text-left">
            <div className="truncate text-xs font-semibold text-text sm:text-sm">{session.currentUser.name}</div>
            <div className="mt-0.5 text-xs text-brand-text-secondary">{session.currentStore.name} · {session.registerId}</div>
          </div>
          <div className="shrink-0 text-right font-mono ds-tabular-nums text-xs font-semibold text-brand-text-secondary">
            {currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>

        <form onSubmit={handleUnlock} className="w-full">
          <label className="block text-left">
            <span className="mb-2 block text-xs font-semibold text-text">
              {language === 'th' ? 'รหัสผ่าน' : 'Password'}
            </span>
            <span className="relative block">
              <input
                value={password}
                onChange={(event) => { setPassword(event.target.value); setErrorMsg(''); }}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                maxLength={256}
                autoFocus
                className="min-h-[var(--ds-control-min-block)] w-full rounded-xl border border-border bg-background px-3 py-2.5 pr-14 text-sm text-text outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-cta/30"
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 flex min-h-[var(--ds-touch-min)] min-w-[var(--ds-touch-min)] -translate-y-1/2 items-center justify-center rounded-lg text-brand-text-secondary hover:bg-background hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta cursor-pointer"
              >
                {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
            </span>
          </label>

          {errorMsg && (
            <div className="mt-2 flex items-center justify-center gap-1.5 rounded-lg border border-danger/30 bg-danger-subtle px-3 py-2 text-xs font-semibold text-danger-text" role="alert">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isUnlocking || !password}
            className="mt-4 flex min-h-[var(--ds-control-primary-min-block)] w-full items-center justify-center gap-2 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-primary-text transition-colors hover:bg-brand-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
          >
            <span>{isUnlocking ? (language === 'th' ? 'กำลังตรวจสอบ…' : 'Verifying…') : (language === 'th' ? 'ปลดล็อกหน้าจอ' : 'Unlock terminal')}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={isUnlocking}
            onClick={() => void handleBiometricUnlock()}
            className="mt-2 flex min-h-[var(--ds-touch-min)] w-full items-center justify-center gap-2 rounded-xl border border-primary/35 bg-primary/10 px-4 text-xs font-bold text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
          >
            <Fingerprint className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {language === 'th'
                ? 'ปลดล็อกด้วยลายนิ้วมือ / ใบหน้า (WebAuthn)'
                : 'Unlock with Biometrics (WebAuthn)'}
            </span>
          </button>
        </form>

        <button
          type="button"
          onClick={() => void logout()}
          className="mt-2 flex min-h-[var(--ds-touch-min)] w-full items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-brand-text-secondary transition-colors hover:bg-background/80 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cta cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
          <span>{language === 'th' ? 'ออกจากระบบแทน' : 'Sign out instead'}</span>
        </button>
      </div>
    </div>,
    document.body,
  );
};
