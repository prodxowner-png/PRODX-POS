# Owner Console — Page Overrides

> **PROJECT:** PRODX-POS
> **System:** PRODX Titanium Emerald *(Modern Professional Premium Luxury POS Grade)*
> **Page Type:** Multi-Tenant Governance, RBAC, Device Trust & Audit Console
> **Rule:** Rules here **override** `design-system/prodx-pos/MASTER.md` for `owner-console` screens.

---

## Layout Overrides

- **Persistent Tenant & Store Context Header:** Always display active `organizationId` / Organization Name, selected Store Scope, and signed-in role badge (`--color-info-subtle` / `--color-info-foreground`) in the top bar to prevent cross-tenant operator mistakes.
- **Navigation Shell:** Collapsible Obsidian/Titanium sidebar (`256px` expanded / `72px` collapsed) with `aria-current="page"` and `3px solid var(--color-accent)` emerald active edge indicator.
- **Content Measure:** `1440px` max width for audit/device tables; `880px` max width for security policy forms.

## Security & Audit UI Overrides

- **Immutable Audit Timeline:** Monospace UTC + local timestamps (`--font-mono`, `tabular-nums`), actor identity, correlation/request ID, action verb badge, and event ID — strictly read-only.
- **Device & Quarantine States:**
  - `Trusted / Active` → `--color-success-subtle` + `--color-success-foreground`
  - `Quarantined / Pending Review` → `--color-warning-subtle` + `--color-warning-foreground`
  - `Revoked / Blocked` → `--color-danger-subtle` + `--color-danger-foreground`
- **Danger Zone Card:** Isolated with `1px solid var(--color-danger)` border, explicit blast-radius summary, and native `<dialog>` confirmation (`btn-destructive`).

## Authentication & Accessibility Overrides

- Preserve native `autocomplete` and clipboard paste on login/passkey/MFA inputs; associate inline validation via `aria-describedby` and focus a linked error summary on multi-field failure.
- Every RBAC permission badge pairs icon + text + color so status is never communicated by hue alone.
