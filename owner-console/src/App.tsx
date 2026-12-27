import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Building2,
  Eye,
  EyeOff,
  Fingerprint,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Sun,
  Users,
} from 'lucide-react';
import {
  enrollOwnerTotp,
  evaluateOwnerSession,
  signOutOwner,
  type OwnerAuthState,
} from './lib/authFlow.ts';
import { shouldReevaluateOnAuthEvent } from './lib/authEvents.ts';
import { fetchOwnerAuditEvents, type OwnerAuditEvent } from './lib/audit.ts';
import { supabase, supabaseConfigReady } from './lib/supabase.ts';

const OWNER_THEME_STORAGE_KEY = 'prodx.owner.theme';

function auditEventLabel(eventType: string): string {
  const labels: Record<string, string> = {
    'auth.login': 'เข้าสู่ระบบ',
    'auth.logout': 'ออกจากระบบ',
    'auth.factor_in_progress': 'เริ่มลงทะเบียน TOTP',
    'auth.factor_unenrolled': 'ยกเลิก TOTP',
    'auth.challenge_created': 'สร้าง MFA challenge',
    'auth.verification_attempted': 'ตรวจสอบ MFA',
    'auth.factor_deleted': 'ลบ MFA factor',
    'auth.factor_updated': 'ปรับปรุง MFA factor',
    'auth.mfa_code_login': 'เข้าสู่ระบบด้วย MFA',
    'auth.generate_recovery_codes': 'สร้าง Recovery codes',
    'auth.recovery_codes_deleted': 'ลบ Recovery codes',
    'owner.authorization.denied': 'ถูกปฏิเสธสิทธิ์ Owner',
    'owner.role.provisioned': 'เพิ่ม Owner role',
    'owner.role.revoked': 'เพิกถอน Owner role',
  };
  return labels[eventType] ?? 'Security event';
}

function getInitialOwnerTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem(OWNER_THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialOwnerTheme);
  const [authState, setAuthState] = useState<OwnerAuthState>(
    supabaseConfigReady ? 'loading' : 'misconfigured',
  );
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [factorId, setFactorId] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [qrCode, setQrCode] = useState('');
  const [totpSecret, setTotpSecret] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [auditEvents, setAuditEvents] = useState<OwnerAuditEvent[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditSourceFilter, setAuditSourceFilter] = useState<'all' | 'supabase_auth' | 'owner'>('all');
  const sequence = useRef(0);
  const auditRequestSeq = useRef(0);
  const authStateRef = useRef<OwnerAuthState>(authState);
  const pendingMfaUserId = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', theme === 'dark' ? '#101a17' : '#fff7ed');
    }
    try {
      window.localStorage.setItem(OWNER_THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  useEffect(() => {
    authStateRef.current = authState;
  }, [authState]);

  const resetMfaInputs = useCallback(() => {
    setFactorId('');
    setChallengeId('');
    setQrCode('');
    setTotpSecret('');
    setCode('');
  }, []);

  const evaluateSession = useCallback(
    async (next: Session | null) => {
      const current = ++sequence.current;
      setCode('');
      setChallengeId('');
      pendingMfaUserId.current = null;
      if (!next) {
        setSession(null);
        resetMfaInputs();
        setAuthState('signed-out');
        return;
      }
      if (!supabase) {
        setSession(null);
        setAuthState('misconfigured');
        return;
      }

      // Clear authorized UI while re-verifying so revoked/downgraded sessions never linger.
      setSession(null);
      setAuthState('loading');

      const result = await evaluateOwnerSession(supabase, next);
      if (current !== sequence.current) return;

      switch (result.state) {
        case 'signed-out':
          setSession(null);
          resetMfaInputs();
          setError('');
          setAuthState('signed-out');
          return;
        case 'mfa-challenge':
          pendingMfaUserId.current = next.user.id;
          setSession(null);
          setFactorId(result.factorId);
          setQrCode('');
          setTotpSecret('');
          setError('');
          setAuthState('mfa-challenge');
          return;
        case 'mfa-enroll':
          pendingMfaUserId.current = next.user.id;
          setSession(null);
          resetMfaInputs();
          setError('');
          setAuthState('mfa-enroll');
          return;
        case 'denied':
          setSession(null);
          resetMfaInputs();
          setError(result.error);
          setAuthState('denied');
          return;
        case 'signed-in':
          setSession(result.session);
          resetMfaInputs();
          setError('');
          setAuthState('signed-in');
          return;
      }
    },
    [resetMfaInputs],
  );

  useEffect(() => {
    if (!supabase) return;
    let mounted = true;
    void supabase.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (!mounted) return;
        if (sessionError) {
          setSession(null);
          setError('ไม่สามารถกู้คืนเซสชันได้');
          setAuthState('signed-out');
          return;
        }
        void evaluateSession(data.session);
      })
      .catch(() => {
        if (!mounted) return;
        setSession(null);
        setError('ไม่สามารถกู้คืนเซสชันได้');
        setAuthState('signed-out');
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      // Passive re-emits (tab refocus, token refresh) must not wipe an in-progress MFA step.
      if (
        !shouldReevaluateOnAuthEvent({
          event,
          state: authStateRef.current,
          pendingMfaUserId: pendingMfaUserId.current,
          nextUserId: next?.user.id ?? null,
        })
      ) {
        return;
      }
      window.setTimeout(() => {
        if (mounted) void evaluateSession(next);
      }, 0);
    });

    return () => {
      mounted = false;
      sequence.current += 1;
      listener.subscription.unsubscribe();
    };
  }, [evaluateSession]);

  const loadAuditEvents = useCallback(async () => {
    const requestId = ++auditRequestSeq.current;
    const accessToken = session?.access_token;
    if (authState !== 'signed-in' || !accessToken || !supabase) {
      setAuditEvents([]);
      setAuditError('');
      setAuditLoading(false);
      return;
    }

    setAuditLoading(true);
    setAuditError('');
    try {
      const events = await fetchOwnerAuditEvents(supabase, accessToken);
      if (requestId !== auditRequestSeq.current) return;
      setAuditEvents(events);
    } catch {
      if (requestId !== auditRequestSeq.current) return;
      setAuditEvents([]);
      setAuditError('ไม่สามารถโหลดประวัติความปลอดภัยได้');
    } finally {
      if (requestId === auditRequestSeq.current) {
        setAuditLoading(false);
      }
    }
  }, [authState, session?.access_token]);

  useEffect(() => {
    void loadAuditEvents();
    return () => {
      auditRequestSeq.current += 1;
    };
  }, [loadAuditEvents]);

  const filteredAuditEvents = useMemo(() => {
    const query = auditSearch.trim().toLowerCase();
    return auditEvents.filter((event) => {
      if (auditSourceFilter === 'supabase_auth' && event.source !== 'supabase_auth') return false;
      if (auditSourceFilter === 'owner' && event.source === 'supabase_auth') return false;
      if (!query) return true;
      const label = auditEventLabel(event.event_type).toLowerCase();
      const reason = (event.reason_code ?? '').toLowerCase();
      return (
        label.includes(query) ||
        event.event_type.toLowerCase().includes(query) ||
        reason.includes(query)
      );
    });
  }, [auditEvents, auditSearch, auditSourceFilter]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    setError('');
    try {
      const { data, error: loginError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (loginError || !data.session) {
        setError('เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบข้อมูล');
        return;
      }
      await evaluateSession(data.session);
    } catch {
      setError('เกิดข้อผิดพลาดระหว่างยืนยันตัวตน');
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  async function startEnrollment() {
    if (!supabase || busy) return;
    setBusy(true);
    setError('');
    try {
      const enrolled = await enrollOwnerTotp(supabase);
      setFactorId(enrolled.factorId);
      setQrCode(enrolled.qrCodeSrc);
      setTotpSecret(enrolled.secret);
    } catch {
      setError('สร้าง TOTP enrollment ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  async function verifyMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !factorId || busy) return;
    setBusy(true);
    setError('');
    try {
      let challenge = challengeId;
      if (!challenge) {
        const result = await supabase.auth.mfa.challenge({ factorId });
        if (result.error) throw result.error;
        challenge = result.data.id;
        setChallengeId(challenge);
      }
      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challenge,
        code: code.trim(),
      });
      if (verifyError) throw verifyError;
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !data.session) {
        throw sessionError ?? new Error('Missing session');
      }
      await evaluateSession(data.session);
    } catch {
      setError('รหัส Authenticator ไม่ถูกต้องหรือหมดอายุ กรุณาลองใหม่');
      setChallengeId('');
    } finally {
      setCode('');
      setBusy(false);
    }
  }

  async function logout() {
    if (!supabase || busy) return;
    sequence.current += 1;
    auditRequestSeq.current += 1;
    setBusy(true);
    setSession(null);
    setAuditEvents([]);
    setAuditError('');
    setAuditLoading(false);
    resetMfaInputs();
    setPassword('');
    try {
      const { remoteRevoked } = await signOutOwner(supabase);
      setError(
        remoteRevoked
          ? ''
          : 'ล้างเซสชันในเบราว์เซอร์แล้ว แต่ไม่สามารถยืนยันการออกจากระบบกับเซิร์ฟเวอร์ได้',
      );
    } finally {
      setSession(null);
      resetMfaInputs();
      setAuthState('signed-out');
      setBusy(false);
    }
  }

  if (authState === 'loading') {
    return (
      <main className="center-screen" role="status" aria-live="polite">
        <div className="loader" aria-hidden="true" />
        <p>กำลังตรวจสอบ Owner Session…</p>
      </main>
    );
  }
  if (authState === 'misconfigured') {
    return (
      <main className="center-screen">
        <div className="auth-utility-bar">
          <button
            type="button"
            className="theme-toggle-button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
          >
            {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
            <span>{theme === 'dark' ? 'โหมดสว่าง' : 'โหมดมืด'}</span>
          </button>
        </div>
        <section className="notice">
          <div className="card-icon">
            <ShieldCheck aria-hidden="true" />
          </div>
          <h1>Owner Auth ยังไม่พร้อม</h1>
          <p className="muted">กำหนด VITE_SUPABASE_URL และ VITE_SUPABASE_PUBLISHABLE_KEY ใน Vercel</p>
        </section>
      </main>
    );
  }

  if (authState === 'signed-out') {
    return (
      <main className="auth-shell">
        <div className="auth-utility-bar">
          <button
            type="button"
            className="theme-toggle-button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
          >
            {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
            <span>{theme === 'dark' ? 'โหมดสว่าง' : 'โหมดมืด'}</span>
          </button>
        </div>
        <section className="auth-brand">
          <div className="brand-mark">P</div>
          <p className="eyebrow">PRODX · ENTERPRISE CONTROL PLANE</p>
          <h1>
            One control plane.
            <br />
            <span>Every operation.</span>
          </h1>
          <p className="muted">ศูนย์ควบคุมเจ้าของแพลตฟอร์ม แยก Authentication จาก POS Staff</p>
          <div className="security-note">
            <Fingerprint size={18} aria-hidden="true" /> Dedicated Owner Identity · TOTP MFA
          </div>
        </section>
        <section className="auth-card">
          <div className="card-icon">
            <ShieldCheck aria-hidden="true" />
          </div>
          <p className="eyebrow">OWNER ACCESS</p>
          <h2>เข้าสู่ระบบเจ้าของแพลตฟอร์ม</h2>
          <p className="muted">ใช้บัญชีที่ได้รับสิทธิ์ Owner เท่านั้น</p>
          <form onSubmit={login}>
            <label htmlFor="owner-email">อีเมล</label>
            <input
              id="owner-email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="next"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@example.com"
            />
            <label htmlFor="owner-password">รหัสผ่าน</label>
            <div className="password-field">
              <input
                id="owner-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </div>
            {error && (
              <div className="error-banner" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
            <button className="primary-button" type="submit" disabled={busy}>
              {busy ? 'กำลังตรวจสอบ…' : 'เข้าสู่ Owner Console'} <ArrowUpRight size={17} aria-hidden="true" />
            </button>
          </form>
          <p className="footnote">
            ปิดการสมัครสมาชิกสาธารณะ · Owner accounts ต้อง provision ผ่านช่องทางที่เชื่อถือได้
          </p>
        </section>
      </main>
    );
  }

  if (authState === 'mfa-enroll' || authState === 'mfa-challenge') {
    return (
      <main className="center-screen">
        <div className="auth-utility-bar">
          <button
            type="button"
            className="theme-toggle-button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
          >
            {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
            <span>{theme === 'dark' ? 'โหมดสว่าง' : 'โหมดมืด'}</span>
          </button>
        </div>
        <section className="notice owner-mfa-notice">
          <div className="card-icon">
            <Fingerprint aria-hidden="true" />
          </div>
          <p className="eyebrow">MANDATORY OWNER MFA</p>
          <h1>{authState === 'mfa-enroll' ? 'ตั้งค่า Authenticator' : 'ยืนยันตัวตนอีกขั้น'}</h1>
          <p className="muted">
            {authState === 'mfa-enroll'
              ? 'บัญชี Owner ต้องลงทะเบียน TOTP ก่อนเข้าใช้งาน สแกน QR Code ด้วยแอป Authenticator'
              : 'กรอกรหัส 6 หลักจาก Authenticator เพื่อยืนยัน Owner Session'}
          </p>
          {authState === 'mfa-enroll' && !qrCode ? (
            <button
              type="button"
              className="primary-button"
              onClick={() => void startEnrollment()}
              disabled={busy}
            >
              {busy ? 'กำลังเตรียม…' : 'สร้าง QR Code'}
            </button>
          ) : (
            <>
              {qrCode && (
                <img
                  src={qrCode}
                  alt="TOTP enrollment QR code"
                  className="owner-totp-qr"
                />
              )}
              {totpSecret && (
                <p className="muted owner-totp-secret">
                  Manual setup key: <code>{totpSecret}</code>
                </p>
              )}
              <form onSubmit={verifyMfa} className="owner-totp-form">
                <label htmlFor="owner-totp">รหัส 6 หลักจาก Authenticator</label>
                <input
                  id="owner-totp"
                  name="totpCode"
                  className="totp-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  enterKeyHint="done"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="000000"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                />
                {error && (
                  <div className="error-banner" role="alert">
                    <AlertCircle size={16} aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}
                <button
                  className="primary-button"
                  type="submit"
                  disabled={busy || code.length !== 6}
                >
                  {busy ? 'กำลังยืนยัน…' : 'ยืนยัน MFA'}
                </button>
              </form>
            </>
          )}
          {error && authState === 'mfa-enroll' && !qrCode && (
            <div className="error-banner" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={() => void logout()}
            disabled={busy}
          >
            ออกจากระบบ
          </button>
        </section>
      </main>
    );
  }

  if (authState === 'denied') {
    return (
      <main className="center-screen">
        <div className="auth-utility-bar">
          <button
            type="button"
            className="theme-toggle-button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
          >
            {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
            <span>{theme === 'dark' ? 'โหมดสว่าง' : 'โหมดมืด'}</span>
          </button>
        </div>
        <section className="notice">
          <div className="card-icon">
            <ShieldCheck aria-hidden="true" />
          </div>
          <h1>ไม่มีสิทธิ์ Owner</h1>
          <p className="muted">{error || 'บัญชีนี้ยังไม่ได้รับ Owner role หรือไม่สามารถยืนยัน MFA ได้'}</p>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void logout()}
            disabled={busy}
          >
            ออกจากระบบ
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="console-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark small">P</div>
          <div>
            <strong>
              PRODX <span>OWNER</span>
            </strong>
            <small>PLATFORM CONTROL PLANE</small>
          </div>
        </div>
        <div className="account">
          <span>{session?.user.email}</span>
          <button
            type="button"
            className="icon-button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด'}
          >
            {theme === 'dark' ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => void logout()}
            disabled={busy}
            aria-label="ออกจากระบบ"
          >
            <LogOut size={17} aria-hidden="true" />
          </button>
        </div>
      </header>
      <section className="welcome">
        <p className="eyebrow">OWNER WORKSPACE · AAL2</p>
        <h1>ยินดีต้อนรับสู่ศูนย์ควบคุม PRODX</h1>
        <p className="muted">ยืนยัน Owner identity และ TOTP MFA สำเร็จแล้ว</p>
      </section>
      <section className="metric-grid">
        <article className="metric-card">
          <Building2 aria-hidden="true" />
          <span>Organizations</span>
          <strong>—</strong>
          <small>รอเชื่อม Owner API</small>
        </article>
        <article className="metric-card">
          <Store aria-hidden="true" />
          <span>Branches</span>
          <strong>—</strong>
          <small>รอเชื่อม Owner API</small>
        </article>
        <article className="metric-card">
          <Users aria-hidden="true" />
          <span>Staff identities</span>
          <strong>—</strong>
          <small>รอเชื่อม Owner API</small>
        </article>
        <article className="metric-card">
          <Activity aria-hidden="true" />
          <span>Platform health</span>
          <strong>Pending</strong>
          <small>ยังไม่อ่านข้อมูล Production</small>
        </article>
      </section>
      <div className="console-workspace-grid">
        <section className="audit-panel" aria-labelledby="owner-audit-title">
          <div className="audit-heading">
            <div>
              <p className="eyebrow">SECURITY · AUTHENTICATION</p>
              <h2 id="owner-audit-title">ประวัติความปลอดภัย</h2>
              <p className="muted">บันทึกจาก Supabase Auth และ Owner authorization แบบอ่านอย่างเดียว</p>
            </div>
            <div className="audit-heading-actions">
              <span className="audit-count">
                {filteredAuditEvents.length}/{auditEvents.length} events
              </span>
              <button
                type="button"
                className="icon-button"
                onClick={() => void loadAuditEvents()}
                disabled={auditLoading}
                aria-label="รีเฟรชประวัติความปลอดภัย"
                title="รีเฟรชประวัติความปลอดภัย"
              >
                <RefreshCw size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="audit-controls">
            <div className="audit-search-field">
              <Search size={15} aria-hidden="true" />
              <input
                id="owner-audit-search"
                name="auditSearch"
                type="search"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="ค้นหาเหตุการณ์หรือ reason code…"
                aria-label="ค้นหาประวัติความปลอดภัย"
              />
            </div>
            <div className="audit-filter-group" role="group" aria-label="กรองแหล่งที่มาของบันทึก">
              <button
                type="button"
                className={`filter-pill${auditSourceFilter === 'all' ? ' active' : ''}`}
                aria-pressed={auditSourceFilter === 'all'}
                onClick={() => setAuditSourceFilter('all')}
              >
                ทั้งหมด
              </button>
              <button
                type="button"
                className={`filter-pill${auditSourceFilter === 'supabase_auth' ? ' active' : ''}`}
                aria-pressed={auditSourceFilter === 'supabase_auth'}
                onClick={() => setAuditSourceFilter('supabase_auth')}
              >
                AUTH
              </button>
              <button
                type="button"
                className={`filter-pill${auditSourceFilter === 'owner' ? ' active' : ''}`}
                aria-pressed={auditSourceFilter === 'owner'}
                onClick={() => setAuditSourceFilter('owner')}
              >
                OWNER
              </button>
            </div>
          </div>

          {auditLoading ? (
            <p className="audit-message">กำลังโหลดประวัติ…</p>
          ) : auditError ? (
            <p className="audit-message error" role="status">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{auditError}</span>
            </p>
          ) : filteredAuditEvents.length === 0 ? (
            <p className="audit-message">
              {auditEvents.length === 0
                ? 'ยังไม่มีเหตุการณ์ในช่วงที่จัดเก็บไว้ หรือ Auth Audit Postgres persistence ยังไม่ได้เปิดใช้งาน'
                : 'ไม่พบเหตุการณ์ที่ตรงกับตัวกรองปัจจุบัน'}
            </p>
          ) : (
            <ol className="audit-list" tabIndex={0} aria-label="รายการประวัติความปลอดภัย">
              {filteredAuditEvents.map((event) => (
                <li key={event.event_id} className="audit-item">
                  <div className="audit-event-icon">
                    <ShieldCheck size={16} aria-hidden="true" />
                  </div>
                  <div className="audit-event-content">
                    <strong>{auditEventLabel(event.event_type)}</strong>
                    <span>{new Date(event.occurred_at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    {event.reason_code && <small>Reason: {event.reason_code}</small>}
                  </div>
                  <span className="audit-source">{event.source === 'supabase_auth' ? 'AUTH' : 'OWNER'}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="console-aside" aria-label="สถานะความปลอดภัย Owner Session">
          <section className="empty-state">
            <ShieldCheck aria-hidden="true" />
            <div>
              <h2>Owner identity verified · AAL2</h2>
              <p>
                Dashboard นี้ยังไม่เรียกข้อมูลธุรกิจจนกว่า Server-side authorization และ RLS
                จะผ่านการตรวจสอบ
              </p>
            </div>
          </section>
          <section className="session-posture-card">
            <p className="eyebrow">SESSION POSTURE</p>
            <dl className="session-posture-list">
              <div>
                <dt>Owner Account</dt>
                <dd>{session?.user.email ?? '—'}</dd>
              </div>
              <div>
                <dt>Session Storage</dt>
                <dd>Isolated sessionStorage</dd>
              </div>
              <div>
                <dt>Assurance Level</dt>
                <dd>TOTP MFA (AAL2)</dd>
              </div>
              <div>
                <dt>Session Ref</dt>
                <dd>{session?.user.id.slice(0, 12) ?? '—'}</dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>
      <footer>
        PRODX OWNER CONSOLE · AUTHENTICATION ISOLATED · {session?.user.id.slice(0, 8)}
      </footer>
    </main>
  );
}
