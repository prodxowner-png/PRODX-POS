import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readText = (relativePath) =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

test('Owner Console HTML & CSS: supports safe-area viewport, 44px touch targets, and 16px mobile inputs', () => {
  const html = readText('../index.html');
  const css = readText('../src/styles.css');

  assert.match(html, /viewport-fit=cover/);
  assert.match(css, /\.theme-toggle-button\s*\{[\s\S]*?min-height:\s*44px;/);
  assert.match(css, /\.password-toggle\s*\{[\s\S]*?width:\s*44px;[\s\S]*?height:\s*44px;/);
  assert.match(css, /\.icon-button\s*\{[\s\S]*?width:\s*44px;[\s\S]*?height:\s*44px;/);
  assert.match(css, /\.auth-card input,\s*\.owner-totp-form input\s*\{[\s\S]*?font-size:\s*16px;/);
  assert.match(css, /\.owner-mfa-notice \.primary-button\s*\{[\s\S]*?width:\s*100%;/);
});

test('Owner Console App: explicit button types, accessible form fields, and strict CSP compliance', () => {
  const app = readText('../src/App.tsx');

  // Every <button> must declare an explicit type attribute
  const buttons = app.match(/<button\b[\s\S]*?>/g) ?? [];
  assert.ok(buttons.length > 0, 'Expected buttons in App.tsx');
  for (const buttonTag of buttons) {
    assert.match(buttonTag, /\btype="(button|submit)"/, `Missing explicit type on button: ${buttonTag}`);
  }

  // Inputs include accessible names and password visibility toggle exposes aria-pressed
  assert.match(app, /id="owner-email"[\s\S]*?name="email"/);
  assert.match(app, /id="owner-password"[\s\S]*?name="password"/);
  assert.match(app, /id="owner-totp"[\s\S]*?name="totpCode"/);
  assert.match(app, /aria-pressed=\{showPassword\}/);
  assert.match(app, /role="status" aria-live="polite"/);

  // Strict CSP forbids inline style attributes
  assert.doesNotMatch(app, /\bstyle=\{\{/);

  // Prevent duplicate MFA error banner in mfa-challenge state
  assert.match(app, /error && authState === 'mfa-enroll' && !qrCode/);
});

test('Owner Console Contrast, Focus Outline & Session Storage Hardening', () => {
  const css = readText('../src/styles.css');
  const supabaseLib = readText('../src/lib/supabase.ts');

  // Primary orange CTA must use dark ink (#0f172a) instead of white for WCAG AA >= 4.5:1 across gradient
  assert.doesNotMatch(css, /--on-accent:\s*#ffffff/i);
  assert.match(css, /--on-accent:\s*#0f172a/i);
  assert.doesNotMatch(css, /\.auth-card input:focus[\s\S]*?outline:\s*none/);

  // Owner session storage must be scoped to sessionStorage (not localStorage)
  assert.match(supabaseLib, /sessionStorage/);
});

test('Owner Console Desktop Workspace: sticky topbar, split workspace grid, audit search/filters, and accessible scrollbars', () => {
  const css = readText('../src/styles.css');
  const app = readText('../src/App.tsx');

  assert.match(css, /\.topbar\s*\{[\s\S]*?position:\s*sticky;/);
  assert.match(css, /\.console-workspace-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)\s*340px;/);
  assert.match(css, /@media \(max-width:\s*1023px\)/);
  assert.match(css, /html\s*\{[\s\S]*?scroll-padding-top:\s*96px;/);
  assert.match(css, /\.brand-lockup strong span\s*\{[\s\S]*?color:\s*var\(--accent-text\);/);
  assert.match(css, /scrollbar-color:\s*var\(--scrollbar-thumb\)/);
  assert.match(css, /@supports not \(scrollbar-color:\s*auto\)/);

  assert.match(app, /auditRequestSeq/);
  assert.match(app, /<ol className="audit-list" tabIndex=\{0\}/);
  assert.match(app, /id="owner-audit-search"/);
  assert.match(app, /aria-label="กรองแหล่งที่มาของบันทึก"/);
  assert.match(app, /aria-label="รีเฟรชประวัติความปลอดภัย"/);
  assert.match(app, /className="session-posture-card"/);
});
