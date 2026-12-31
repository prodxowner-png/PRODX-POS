# POS Checkout Workstation — Page Overrides

> **PROJECT:** PRODX-POS
> **System:** PRODX Titanium Emerald *(Modern Professional Premium Luxury POS Grade)*
> **Page Type:** Flagship Countertop Cashier & Settlement Workstation
> **Rule:** Rules here **override** `design-system/prodx-pos/MASTER.md` for the POS Checkout screen only.

---

## Layout Overrides

- **Canvas Width:** Full-bleed viewport (`100vw`, `100dvh`) with zero outer marketing margins.
- **Desktop / Countertop Tablet (`>= 1024px`):** Precision 2-column split workstation:
  - Left (`1fr`): Collapsible Obsidian/Titanium navigation rail (`72px` collapsed / `256px` expanded) + sticky barcode/SKU search bar + minimalist category pills + architectural product tile grid (`repeat(auto-fill, minmax(164px, 1fr))`, gap `--space-lg`).
  - Right (`390px`–`430px` sticky Ticket Rail): Customer/VIP member bar + scrollable line-item ledger + pinned subtotal/tax breakdown + `54px` Emerald Charge CTA footer.
- **Mobile (`< 768px`):** Single-column product catalog with pinned bottom settlement summary bar (`padding-bottom: env(safe-area-inset-bottom)`) opening a full-height Ticket & Tender sheet.

## Typography & Numeric Overrides

- **All Prices, Quantities, Tax, Tender & Change:** `--font-mono` (`IBM Plex Mono`) with `font-variant-numeric: tabular-nums`, right-aligned columns.
- **Grand Total Display:** `clamp(1.85rem, 2.8vw, 2.4rem)`, weight `700`, color `--color-foreground`.
- **Optimistic Preview Indicator:** Clearly label offline/pre-settlement totals as preview until finalized by server authority.

## Color & Action Separation Overrides

- **Charge / Settle Payment CTA:** Exclusively `--color-accent` (`#046C4E` Light / `#34D399` Dark) with `--color-on-accent` text (`6.44:1` / `8.92:1`) and `min-height: 54px` (`--size-touch-pos-cta`).
- **Void / Clear Ticket / Refund:** Exclusively `--color-destructive` (`#B91C1C` / `#F87171`), isolated in a secondary action row or confirmation modal away from the Emerald Charge button.
- **Offline Outbox Banner:** `--color-warning-subtle` + `--color-warning-foreground` with vector SVG warning icon (`aria-hidden="true"`), `role="status"`, and `aria-live="polite"`.

## POS-Grade Interaction & Keyboard Overrides

- **Touch Targets:** Minimum `48px × 48px` (`--size-touch-min`) on all `+`/`-` steppers, category chips, tender keys, and numpad controls.
- **Shortcuts:** `F2` (search/barcode input), `F4` (customer/VIP lookup), `F8` (open Settlement modal), `Esc` (close active dialog and return focus to opener).
- **Zero Layout Shift:** Tile press feedback transitions `border-color` and background tint (`120ms`) — never `scale()` transforms on product grids.
- **IME Safety:** Ignore `Enter` commit while `event.isComposing === true` for Thai/CJK IME reliability.
