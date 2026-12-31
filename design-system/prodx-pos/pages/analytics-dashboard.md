# Analytics Dashboard — Page Overrides

> **PROJECT:** PRODX-POS
> **System:** PRODX Titanium Emerald *(Modern Professional Premium Luxury POS Grade)*
> **Page Type:** Executive Bento Operations & Revenue Dashboard
> **Rule:** Rules here **override** `design-system/prodx-pos/MASTER.md` for Analytics & Reporting views.

---

## Layout Overrides

- **Container Width:** Fluid App Shell content area up to `1600px` max width with `--space-xl` (`16px`) outer gutters.
- **Bento Grid Structure:**
  - Row 1 (Executive KPI Strip): 4-column Bento grid (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-4`, gap `--space-xl`) for Net Revenue, Settled Tickets, Average Basket, and Sync/Counter Health.
  - Row 2 (Primary Charts): 12-column grid — `8 cols` Hourly/Daily Revenue Curve + `4 cols` Tender Mix (Cash / PromptPay QR / Card).
  - Row 3 (Operational Ledger): 12-column grid — `6 cols` Top-Performing SKUs + `6 cols` Branch Shift Settlement Status.
- **Toolbar:** Store scope selector, date range selector, and Export action (`btn-secondary`) — zero marketing banners.

## Typography & Data Density Overrides

- **KPI Headlines:** `--font-mono` (`IBM Plex Mono`), `tabular-nums`, `1.75rem`, weight `700`.
- **Micro Eyebrow Labels:** `Outfit`, `0.72rem`, uppercase, `letter-spacing: 0.08em`, color `--color-muted-foreground`.
- **Trend Badges:** Directional SVG arrow + signed delta (`+12.4%`) + semantic badge (`--color-success-*` / `--color-danger-*`).

## Data Visualization Overrides

- **Chart Series (`recharts` / `d3`):** `--color-chart-1` (`#046C4E` Precision Emerald), `--color-chart-2` (`#3B414D` Brushed Titanium), `--color-chart-3` (`#0284C7` Steel Blue), `--color-chart-4` (`#B45309` Burnished Amber), `--color-chart-5` (`#94A0B0` Satin Titanium).
- **Accessibility Fallback:** Every chart card exposes a visible KPI summary plus a keyboard-accessible data table with exact server-calculated totals.
- **Loading Skeletons:** Flat `--color-muted` surfaces sized to exact final geometry (`0` CLS), respecting `prefers-reduced-motion`.
