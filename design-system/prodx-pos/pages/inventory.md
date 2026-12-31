# Inventory & Stock Ledger — Page Overrides

> **PROJECT:** PRODX-POS
> **System:** PRODX Titanium Emerald *(Modern Professional Premium Luxury POS Grade)*
> **Page Type:** High-Density Stock Table & Immutable Movement Ledger
> **Rule:** Rules here **override** `design-system/prodx-pos/MASTER.md` for Inventory & Stock Ledger screens.

---

## Layout Overrides

- **Density:** Elevated to `9/10` for rapid multi-SKU audit while preserving `>= 48px` row tap height.
- **Section Order:**
  1. Sticky Filter & Action Bar (Barcode/SKU search, Category, Stock Status, Store Scope, Primary Obsidian `+ Adjust Stock` action).
  2. Compact Stock Health Strip (Total Active SKUs, Low Stock Warnings, Out-of-Stock Alerts, Pending Transfers).
  3. Sticky-Header Data Table (`overflow-x: auto`, `scroll-padding-top` so keyboard focus is never hidden behind `<thead>`).
  4. Slide-over Movement Ledger Drawer (`440px`–`480px`) displaying append-only stock movements (`SALE`, `RESTOCK`, `RETURN`, `ADJUSTMENT`).

## Table & Typography Overrides

- **Numeric Columns (`On Hand`, `Reserved`, `Reorder Point`, `Unit Cost`):** Right-aligned `--font-mono` (`tabular-nums`).
- **SKU / Barcode Column:** Left-aligned `--font-mono`, one-click copyable.
- **Row Styling:** Crisp `1px solid var(--color-border)` hairlines, calm `--color-muted` hover highlight, zero heavy shadows.

## Semantic Stock Status Badges

Always pair vector SVG icon + text label + semantic subtle surface:
- **In Stock:** `--color-success-subtle` + `--color-success-foreground`
- **Low Stock:** `--color-warning-subtle` + `--color-warning-foreground`
- **Out of Stock / Locked:** `--color-danger-subtle` + `--color-danger-foreground`

## Ledger Integrity UX Rules

- Stock adjustments require a reason code and audit note; UI must clearly reflect append-only compensating ledger entries rather than destructive overwrites.
- Negative write-offs use a native `<dialog>` confirmation with `--color-destructive` confirm CTA and explicit delta preview.
