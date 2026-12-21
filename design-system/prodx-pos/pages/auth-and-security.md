# Page Override — Authentication, Security & Owner Console

> **Inherits:** `../MASTER.md`  
> **Scope:** `src/modules/auth/*`, `src/components/auth/*` (`LockScreenModal`, `RbacGuard`), และแนวทางเชื่อมโยงกับ `owner-console/`

---

## 1. Density & Layout
- **Default Density:** `data-density="spacious"`
- **Auth Card Container:** ศูนย์กลางหน้าจอใน `min-block-size: 100dvh`, `max-inline-size: 28rem` (`448px`), `border-radius: var(--ds-radius-2xl)` (`24px`), `box-shadow: var(--ds-shadow-3)`
- **Input & Primary Action Height:** `min-block-size: 48px–52px`, มี Label ถาวรมองเห็นได้ชัดเจน (ห้ามใช้ Placeholder แทน Label)

## 2. Security & Accessibility Rules
- **Passkey / WebAuthn & PIN Controls:**
  - รองรับ Keyboard Navigation ครบทุกปุ่ม, `:focus-visible` ชัดเจน (`--focus-ring`)
  - Error Message แสดงใกล้ฟิลด์ที่มีปัญหาด้วย `role="alert"` หรือ `aria-live="assertive"` และเชื่อม `aria-describedby`
  - Lockout / Rate-Limit State แสดงข้อความและเวลาคงเหลือชัดเจนด้วย `.ds-tabular-nums` โดยไม่เปิดเผยข้อมูลความลับภายในระบบ
- **Supervisor Override Modal:**
  - ใช้ `z-index: var(--ds-z-modal)` (`100`) พร้อม `--ds-scrim`
  - แยก Action ยืนยันสิทธิ์ (`--brand-primary`) กับ Action ยกเลิก/ปฏิเสธอย่างชัดเจน

## 3. Owner Console Alignment (`owner-console/src/styles.css`)
- `owner-console` เป็นแอปแยก (standalone Vite/Vercel app ภายใต้ strict CSP ห้ามใช้ inline style) ที่ปรับให้ใช้ชุด Token เดียวกันกับ `src/prodx-brand-tokens.css` และ `src/design-system/tokens.css` ครบแล้ว:
  - ใช้ raw palette `--brand-*` + foundation tokens `--ds-*` ชุดเดียวกันทั้ง Light Mode (Cream `#f7f1e8` / `#fbf8f3` × Ink `#20242b` × Forest Green `#183d32`) และ Dark Mode (Night `#12171a` / `#1b2227` / `#243038` × `#f2ede4`)
  - บังคับกฎ **Ink Dark (`#20242b`) บน Orange CTA (`#e8894a` / `#d97a3b`)** ทั้ง `.primary-button` และ `.brand-mark` (ห้ามใช้สีขาวบนสีส้ม)
  - บังคับ `min-block-size: 100dvh`, touch targets `>= 44px` (`--ds-touch-min`), zoom-safe `clamp()` (`max / min <= 2.5`), `tabular-nums`, targeted `prefers-reduced-motion` (ไม่ใช้ `0.01ms !important`) และคง quiet zone `#ffffff` บน `.owner-totp-qr`
  - ตรวจสอบอัตโนมัติผ่าน `owner-console/tests/designSystemTokens.test.mjs` และ `src/design-system/designSystemTokens.test.ts`
