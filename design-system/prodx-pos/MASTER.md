# Design System Master File — PRODX Titanium Emerald

> **LOGIC:** When building a specific page, first check `design-system/prodx-pos/pages/[page-name].md`.
> If that file exists, its rules **override** this Master file.
> If not, strictly follow the rules below.

---

**Project:** PRODX-POS
**Design System Name:** PRODX Titanium Emerald *(Modern Professional Premium Luxury POS Grade)*
**Generated / Refined:** 2026-12-31
**Status:** Wired as default runtime Theme Preset (`DEFAULT_THEME_PRESET_ID = 'titanium_emerald'`) in `src/context/themePresets.ts`, `src/context/themeTokenAdapter.ts`, `src/context/ThemeContext.tsx`, `src/services/configPersistenceManager.ts`, `src/modules/settings/SettingsScreen.tsx`, `index.html`, `src/index.css`, and `owner-console/src/styles.css` (preserving `prodx_signature` and all 10 existing presets backward-compatibly)
**Category:** Flagship Retail & Hospitality Point of Sale / Enterprise Operations
**Token Files:** `tokens.json` (W3C DTCG JSON), `tokens.css` (CSS Custom Properties with Light/Dark `light-dark()` + WebView fallbacks), `preview.html` (100% Self-Contained Interactive Preview)
**Design Dials:** Variance `5/10` (Architectural Quiet Luxury) | Motion `3/10` (Tactile & Crisp) | Density `8/10` (POS Workstation & Executive Dashboard)

---

## 1. Visual Direction & Architectural Philosophy

**PRODX Titanium Emerald** combines **Quiet Luxury hardware craftsmanship** (anodized obsidian, brushed titanium, pure porcelain) with **POS-grade operational precision** (instant scan speed, `>= 48px` touch targets, `tabular-nums` monetary alignment, zero decorative clutter).

- **Style Foundation (`ui-ux-pro-max`):** `Minimalism & Swiss Style` + `Data-Dense Dashboard` + `Bento Box Grid` on `App Shell (Sidebar + Filterable Data Table + Detail Panel)`.
- **90 / 8 / 2 Color Discipline:**
  - **90% Architectural Neutrals:** Cool Titanium Alabaster (`#F4F5F6`) & Porcelain (`#FFFFFF`) in Light Mode; Obsidian Titanium Black (`#090B0D`) & Brushed Carbon (`#121519`) in Dark Mode.
  - **8% Monochrome Obsidian / Platinum Chrome (`--color-primary`):** Sidebar active pills, toolbar primary actions, executive hierarchy — eliminates generic blue SaaS styling.
  - **2% Precision Emerald (`--color-accent`):** Reserved strictly for **Charge / Tender / Settle Payment CTA** (`#046C4E` Light / `#34D399` Dark) and keyboard focus rings.
  - **Isolated Destructive (`--color-destructive`):** Deep Burgundy Crimson (`#B91C1C` Light / `#F87171` Dark) strictly separated for **Void / Refund / Delete** actions.
- **Avoid:** Vibrant/playful block colors, heavy drop shadows, neon glows, decorative animations that delay cashier input.

---

## 2. Color Palette & Verified WCAG 2.2 Contrast Matrix

All 38 foreground/background and UI boundary pairs below were mathematically calculated and verified `PASS` against WCAG 2.2 AA (`>= 4.5:1` text, `>= 3.0:1` non-text UI boundaries).

### Light Mode (Daylight Boutique Counter)

| Role | Hex | CSS Variable | Paired Against | Contrast Ratio | WCAG Status |
|------|-----|--------------|----------------|---------------:|-------------|
| Canvas | `#F4F5F6` | `--color-background` | — | — | Titanium Alabaster |
| Card Surface | `#FFFFFF` | `--color-card` | — | — | Pure Porcelain |
| Muted Surface | `#E8EBEE` | `--color-muted` | — | — | Cool Titanium Mist |
| Foreground | `#111315` | `--color-foreground` | `#F4F5F6` / `#FFFFFF` | `17.06:1` / `18.62:1` | AAA PASS |
| Muted Foreground | `#525866` | `--color-muted-foreground` | `#F4F5F6` / `#FFFFFF` / `#E8EBEE` | `6.53:1` / `7.13:1` / `5.96:1` | AA/AAA PASS |
| Primary (Obsidian) | `#111315` | `--color-primary` | `#F8FAFC` (On Primary) | `17.80:1` | AAA PASS |
| Primary Hover | `#23272D` | `--color-primary-hover` | `#F8FAFC` (On Primary) | `14.34:1` | AAA PASS |
| Secondary (Titanium) | `#3B414D` | `--color-secondary` | `#F8FAFC` (On Secondary) | `9.79:1` | AAA PASS |
| Accent (Emerald CTA) | `#046C4E` | `--color-accent` | `#FFFFFF` (On Accent) | `6.44:1` | AA PASS |
| Accent Hover | `#03543F` | `--color-accent-hover` | `#FFFFFF` (On Accent) | `8.96:1` | AAA PASS |
| Accent as Text/Link | `#046C4E` | `--color-accent` | `#F4F5F6` / `#FFFFFF` | `5.90:1` / `6.44:1` | AA PASS |
| Destructive (Void/Refund) | `#B91C1C` | `--color-destructive` | `#FFFFFF` (On Destructive) | `6.47:1` | AA PASS |
| Structural Border | `#DCE0E5` | `--color-border` | `#FFFFFF` | Decorative hairline | Non-interactive only |
| Interactive Border | `#6B7280` | `--color-border-strong` | `#FFFFFF` | `4.83:1` | UI 1.4.11 PASS |
| Focus Ring | `#046C4E` | `--color-ring` | `#FFFFFF` | `6.44:1` | UI 1.4.11 PASS |
| Success Badge | `#03543F` on `#E3F5ED` | `--color-success-foreground` / `--color-success-subtle` | Paired | `7.91:1` | AAA PASS |
| Warning Badge | `#78350F` on `#FEF3C7` | `--color-warning-foreground` / `--color-warning-subtle` | Paired | `8.15:1` | AAA PASS |
| Danger Badge | `#991B1B` on `#FEE2E2` | `--color-danger-foreground` / `--color-danger-subtle` | Paired | `6.80:1` | AA PASS |
| Info Badge | `#1E3A5F` on `#E8EEF5` | `--color-info-foreground` / `--color-info-subtle` | Paired | `9.85:1` | AAA PASS |

### Dark Mode (Flagship Obsidian Lounge Counter)

| Role | Hex | CSS Variable | Paired Against | Contrast Ratio | WCAG Status |
|------|-----|--------------|----------------|---------------:|-------------|
| Canvas | `#090B0D` | `--color-background` | — | — | Obsidian Black |
| Card Surface | `#121519` | `--color-card` | — | — | Brushed Carbon |
| Muted Surface | `#1B2026` | `--color-muted` | — | — | Anodized Slate |
| Foreground | `#F3F5F7` | `--color-foreground` | `#090B0D` / `#121519` | `18.04:1` / `16.75:1` | AAA PASS |
| Muted Foreground | `#94A0B0` | `--color-muted-foreground` | `#090B0D` / `#121519` / `#1B2026` | `7.43:1` / `6.90:1` / `6.18:1` | AA/AAA PASS |
| Primary (Platinum) | `#F3F5F7` | `--color-primary` | `#090B0D` (On Primary) | `18.04:1` | AAA PASS |
| Primary Hover | `#DFE4EA` | `--color-primary-hover` | `#090B0D` (On Primary) | `15.42:1` | AAA PASS |
| Secondary (Titanium) | `#C5CDD8` | `--color-secondary` | `#090B0D` (On Secondary) | `12.30:1` | AAA PASS |
| Accent (Emerald CTA) | `#34D399` | `--color-accent` | `#052016` (On Accent) | `8.92:1` | AAA PASS |
| Accent Hover | `#6EE7B7` | `--color-accent-hover` | `#052016` (On Accent) | `11.25:1` | AAA PASS |
| Accent as Text/Link | `#34D399` | `--color-accent` | `#090B0D` / `#121519` | `10.25:1` / `9.52:1` | AAA PASS |
| Destructive (Void/Refund) | `#F87171` | `--color-destructive` | `#090B0D` (On Destructive) | `7.13:1` | AAA PASS |
| Interactive Border | `#6B7787` | `--color-border-strong` | `#121519` | `4.02:1` | UI 1.4.11 PASS |
| Focus Ring | `#34D399` | `--color-ring` | `#121519` | `9.52:1` | UI 1.4.11 PASS |
| Success Badge | `#6EE7B7` on `#07261C` | `--color-success-foreground` / `--color-success-subtle` | Paired | `10.57:1` | AAA PASS |
| Warning Badge | `#FDE68A` on `#332005` | `--color-warning-foreground` / `--color-warning-subtle` | Paired | `12.49:1` | AAA PASS |
| Danger Badge | `#FECACA` on `#350C0F` | `--color-danger-foreground` / `--color-danger-subtle` | Paired | `11.99:1` | AAA PASS |
| Info Badge | `#BFDBFE` on `#102136` | `--color-info-foreground` / `--color-info-subtle` | Paired | `11.43:1` | AAA PASS |

---

## 3. Typography (Architectural Luxury + Thai + Financial Tabular)

Verified via `ui-ux-pro-max` (`typography.csv` + `google-fonts.csv`):

- **Latin Display & UI:** `Outfit` (Weights `400, 500, 600, 700, 800`) — sculpted architectural geometry, crisp at every counter viewport.
- **Thai UI & Body:** `IBM Plex Sans Thai` (Weights `300, 400, 500, 600, 700`) — balanced stroke weights and unmistakable Thai tone marks in dense POS grids.
- **Financial / SKU / Receipt Monospace:** `IBM Plex Mono` (Weights `400, 500, 600, 700`) — ALWAYS pair with `font-variant-numeric: tabular-nums;` on prices, totals, VAT, tender amounts, and stock counts.

**Google Fonts Import:**
```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&family=IBM+Plex+Sans+Thai:wght@300;400;500;600;700&family=Outfit:wght@400;500;600;700;800&display=swap" rel="stylesheet">
```

---

## 4. Spacing, Radii, Touch Targets & Motion

- **Spacing Scale (`Density 8/10`):** `--space-xs: 2px`, `--space-sm: 4px`, `--space-md: 8px`, `--space-lg: 12px`, `--space-xl: 16px`, `--space-2xl: 24px`, `--space-3xl: 32px`.
- **Radii:** `--radius-sm: 6px`, `--radius-md: 8px` (buttons/inputs), `--radius-lg: 12px` (cards/bento tiles), `--radius-xl: 16px` (modals/drawers).
- **POS-Grade Touch Targets:** `--size-touch-min: 48px` for all primary counter taps; `--size-touch-pos-cta: 54px` for the Emerald Payment Settlement CTA.
- **Motion (`Intensity 3/10`):** `--motion-fast: 120ms`, `--motion-base: 180ms`, `--motion-slow: 260ms`, easing `cubic-bezier(0.2, 0.8, 0.2, 1)`. Zero scroll-jacking, zero `scale()` layout shifts on dense grids, full `@media (prefers-reduced-motion: reduce)` compliance.

---

## 5. Theme Architecture, Accessibility & Modern Web Standards

- Declare `<meta name="color-scheme" content="light dark">` + `:root { color-scheme: light dark; }` with `light-dark()` and explicit `@media (prefers-color-scheme: dark)` + `[data-theme]` fallbacks for older mobile WebViews.
- Provide `@media (forced-colors: active)` system color mappings (`Canvas`, `CanvasText`, `ButtonBorder`, `Highlight`).
- Use vector SVG icons only (`lucide-react` / Phosphor / Heroicons — never emojis as structural icons), with contextual ARIA (`aria-hidden="true"` when decorative beside visible text; `aria-label` on icon-only controls).
- Native `<dialog>` (`showModal()`) for confirmation modals with Escape dismissal, Tab focus containment, and focus restoration to opener.

---

## 6. PRODX-POS Production Safety Boundary

**PRODX Titanium Emerald** is strictly a presentation-layer specification. Adopting it MUST NEVER weaken or alter:
1. **Server Authority & Financial Integrity:** Client cart calculations remain optimistic previews; server pricing, fixed-point `decimal`/`NUMERIC` arithmetic, tax/rounding, and append-only financial ledgers remain authoritative.
2. **Inventory Integrity:** Server-side transactional row locking, negative-stock policy, and immutable stock movement ledgers remain unchanged.
3. **Security, Tenancy & Audit:** Authentication, RBAC, `organizationId`/`storeId` isolation, PostgreSQL RLS, idempotency keys, and transactional audit trails remain unchanged.
4. **Offline Sync:** Durable IndexedDB outbox, deterministic replay, conflict handling, and idempotent sync remain unchanged.

---

## 7. Hierarchical Page Overrides

- [pages/pos-checkout.md](./pages/pos-checkout.md) — Flagship split-pane POS Checkout workstation
- [pages/analytics-dashboard.md](./pages/analytics-dashboard.md) — Executive Bento KPI & Revenue Dashboard
- [pages/inventory.md](./pages/inventory.md) — Dense Stock Ledger & Movement Drawer
- [pages/owner-console.md](./pages/owner-console.md) — Multi-Tenant Governance, RBAC & Audit Console
