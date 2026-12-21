# PRODX POS — Enterprise Design System Master (Source of Truth)

> **สถานะ:** Active Foundation (Wired & Tested on Mainline)  
> **ทิศทางหลัก:** **PRODX Signature / Forest Luxury** (`Green × Cream × Orange CTA × Gold`)  
> **สแต็กหลัก:** React 19 · TypeScript 5.8 · Vite 6 · Tailwind CSS v4 (`@theme`) · Lucide React · Motion (`motion/react`)  
> **มาตรฐาน:** WCAG 2.2 AA · W3C Design Tokens Community Group (DTCG) · Modern CSS (`rem`/`clamp`, `100dvh`, `@container`, `prefers-reduced-motion`)  
> **แหล่งอ้างอิงโค้ดหลัก (Canonical Sources):**
> - Color Tokens: `src/prodx-brand-tokens.css`
> - Foundation Tokens (Type, Space, Layout, Density, Motion, Elevation, Z-Index): `src/design-system/tokens.css`
> - Tailwind v4 Bridge: `src/index.css`
> - 10 Theme Presets & Adapter: `src/context/themePresets.ts`, `src/context/themeTokenAdapter.ts`
> - Typed Contract & Validators: `src/design-system/semanticTokenContract.ts`, `src/design-system/designSystemTokens.ts`

---

## 1. หลักการและขอบเขตระบบ (Design Philosophy & Guardrails)

**PRODX POS Design System** ออกแบบมาเพื่อเชื่อมโยงประสบการณ์การทำงาน 2 โลกเข้าด้วยกันอย่างกลมกลืน:
1. **Front-of-House High-Velocity Retail (POS / KDS / CFD):** กดง่าย แม่นยำ สแกนสายตาได้ในเสี้ยววินาที ปุ่มชำระเงินเด่นชัด ไม่สับสนกับปุ่มยกเลิก/คืนเงิน
2. **Back-Office Enterprise Operations (Dashboard / Inventory / Orders / Shift / Audit / Admin):** ความหนาแน่นข้อมูลสูง (Data-Dense) ตัวเลขทางการเงินเรียงคอลัมน์เป๊ะด้วย Tabular Numerals และรองรับการตรวจทานแบบ Audit-grade

### กฎเหล็กด้านสถาปัตยกรรม (Non-Negotiable Enterprise Invariants)
- **Presentation-Only:** Design System ควบคุมเฉพาะรูปลักษณ์และปฏิสัมพันธ์ (UI/UX) ห้ามเปลี่ยนแปลง Server Authority, การคำนวณเงินแบบ Fixed-Point/Decimal, Inventory Ledger, RBAC/Multi-Tenant Isolation, Offline Outbox หรือ Audit Trail
- **4-Tier Token Architecture:**
  - **Tier 1 (Primitive):** ค่าสี/ตัวเลขดิบ (`--brand-green-800`, `--ds-space-4`)
  - **Tier 2 (Semantic):** บทบาทเชิงความหมาย (`--brand-bg`, `--brand-cta`, `--ds-control-min-block`)
  - **Tier 3 (Layout & Density Scope):** ตัวแปรโครงสร้างและโหมดความหนาแน่น (`--ds-shell-sidebar-width`, `[data-density="compact"]`)
  - **Tier 4 (Component Utility):** คลาส Tailwind v4 / Utility (`bg-cta text-cta-text`, `.ds-tabular-nums`, `.ds-transition-tactile`)
- **ห้ามใช้ Raw Hex ในคอมโพเนนต์ใหม่:** ให้ใช้ Semantic Token เสมอเพื่อให้รองรับ Light/Dark และทั้ง 10 Theme Presets อัตโนมัติ

---

## 2. ชุดสี (Color System & 10 Theme Presets)

### 2.1 Approved Brand Palette (PRODX Signature / Forest Luxury)

| กลุ่ม | Token | ค่า Hex | การใช้งานหลัก |
|---|---|---:|---|
| **Forest Green** | `--brand-green-900` | `#0f2a22` | Sidebar หลัก / พื้นผิวแบรนด์ลึกสุด |
| | `--brand-green-800` | `#183d32` | Primary Navigation / ปุ่มหลัก Light Mode |
| | `--brand-green-700` | `#245a47` | Primary Hover / พื้นผิวรอง |
| | `--brand-green-600` | `#2f6f58` | Primary Pressed / Primary ใน Dark Mode |
| | `--brand-green-100` | `#dcebe3` | พื้นผิวสถานะเลือก (Selected Surface) |
| | `--brand-green-50` | `#eef5f1` | พื้นผิว Hover อ่อน |
| **Warm Cream** | `--brand-cream-50` | `#fbf8f3` | Surface / Card หลัก Light Mode |
| | `--brand-cream-100` | `#f7f1e8` | Workspace Background หลัก Light Mode |
| | `--brand-cream-200` | `#ede4d5` | Muted Surface / แถบย่อย |
| | `--brand-cream-300` | `#ddd0bc` | เส้นตกแต่ง (Decorative Divider เท่านั้น) |
| **Ink Neutral** | `--brand-ink-900` | `#20242b` | ข้อความหลัก / **ข้อความบนปุ่มส้ม CTA** |
| | `--brand-ink-700` | `#3a404a` | ข้อความรอง |
| | `--brand-ink-500` | `#5a616d` | ข้อความ Muted (ผ่าน AA 5.6:1 บน Cream 100) |
| | `--brand-ink-400` | `#7e8590` | **Strong Border** สำหรับ Input / Outlined Button (3.3:1) |
| | `--brand-ink-300` | `#a3a9b3` | Disabled Text เท่านั้น |
| | `--brand-ink-200` | `#d2d6dc` | เส้นขอบการ์ดทั่วไป |
| **Payment CTA** | `--brand-orange-500` | `#e8894a` | **ปุ่มชำระเงิน / CTA หลักเท่านั้น** |
| | `--brand-orange-hover` | `#ee9659` | CTA Hover |
| | `--brand-orange-600` | `#d97a3b` | CTA Pressed |
| | `--brand-orange-800` | `#a84c1a` | ข้อความ Accent บนพื้น Cream (5.0:1) |
| | `--brand-orange-100` | `#fce9db` | CTA Subtle Surface |
| **Gold Accent** | `--brand-gold-500` | `#d5a64a` | ไอคอน/Badge บนพื้น Forest Green หรือเส้นตกแต่งเท่านั้น |
| | `--brand-gold-800` | `#7a5a12` | ข้อความโทนทองบนพื้น Cream |
| **Night Dark** | `--brand-night-bg` | `#12171a` | พื้นหลังหลัก Dark Mode |
| | `--brand-night-surface-1` | `#1b2227` | การ์ด/แผงชั้น 1 Dark Mode |
| | `--brand-night-surface-2` | `#243038` | การ์ดยกตัว/เลือก/Muted Dark Mode |
| | `--brand-night-text` | `#f2ede4` | ข้อความหลัก Dark Mode (13.8:1) |
| | `--brand-night-text-2` | `#b5bbc4` | ข้อความรอง/Muted Dark Mode |
| | `--brand-night-border` | `#3c4a54` | เส้นขอบทั่วไป Dark Mode |
| | `--brand-night-border-strong` | `#6f7e8a` | เส้นขอบ Input/Control Dark Mode (3.9:1) |

### 2.2 Semantic Status & Chart Palette

| บทบาท | Light Fill / Text / Subtle | Dark Text / Subtle | Chart Token (Light → Dark) |
|---|---|---|---|
| **Success** | `#1a7f4f` / `#12633d` / `#ddf3e7` (6.3:1) | `#f2ede4` / `#1b2227` | `--ds-chart-5`: `#1a7f4f` → `#34d399` |
| **Warning** | `#d69a2d` / `#7a4e0a` / `#fbefd2` (6.3:1) | `#f2ede4` / `#1b2227` | `--ds-chart-4`: `#d5a64a` → `#e6be6a` |
| **Danger** | `#c62f2f` / `#9b1c1c` / `#fbe1e1` (6.6:1) | `#f2ede4` / `#1b2227` | `--ds-chart-6`: `#c62f2f` → `#f87171` |
| **Info** | `#2b6cb0` / `#1e4e85` / `#dcebf8` (7.0:1) | `#f2ede4` / `#1b2227` | `--ds-chart-3`: `#2b6cb0` → `#60a5fa` |
| **Primary / CTA** | `--brand-primary` / `--brand-cta` | `--brand-primary` / `--brand-cta` | `--ds-chart-1` (`#183d32` → `#4fd1a5`), `--ds-chart-2` (`#e8894a` → `#ee9659`) |

### 2.3 กฎเหล็กด้านสีและ Contrast (WCAG 2.2 AA — ทดสอบอัตโนมัติใน `contrastEvidence.test.ts`)
1. **ห้ามใช้ตัวหนังสือสีขาวบนปุ่มสีส้ม CTA เด็ดขาด** — ต้องใช้ `--brand-cta-text` (`#20242b`, คอนทราสต์ **6.0:1** บน `#e8894a` และ **5.0:1** บน `#d97a3b`)
2. **ห้ามใช้สีส้ม `#e8894a` หรือทอง `#d5a64a` เป็นข้อความขนาดเล็กบนพื้นครีม** — ให้ใช้ `--brand-text-accent` (`#a84c1a`, 5.0:1) หรือ `--brand-text-gold` (`#7a5a12`)
3. **แยก Destructive (`--brand-danger`) ออกจาก Payment CTA (`--brand-cta`) อย่างเด็ดขาด** — ปุ่ม Refund / Void / Delete ต้องใช้ Danger Role เสมอ
4. **ห้ามสื่อสถานะด้วยสีอย่างเดียว** — สถานะ Online/Offline, Paid/Pending, Low Stock/Out of Stock ต้องมีข้อความและ/หรือไอคอน Lucide ประกอบเสมอ
5. **Input และ Outlined Control ต้องใช้ `--brand-border-strong`** เพื่อให้ผ่านเกณฑ์ Non-Text Contrast ≥ 3.0:1 (WCAG 1.4.11)
6. **Focus Ring:** Light (`#0f2a22` สำหรับ Forest/Signature, `#ea580c` สำหรับธีมอื่น) / Dark (`#ff782e`), ความหนา `2px solid` + `outline-offset: 2px`

### 2.4 ระบบ 10 Deterministic Theme Presets (`src/context/themePresets.ts`)
ทุก Preset คงค่า Semantic CTA และ Status ไว้เหมือนกันทั้งหมด และผ่านการตรวจ WCAG ≥ 4.5:1 ทั้ง Light และ Dark Mode:

| # | Preset ID | ชื่อธีม | Mode เริ่มต้น | Primary | Background | Surface | Button/Card Radius |
|---:|---|---|---|---:|---:|---:|---|
| 1 | `prodx_signature` | PRODX Signature *(Canonical)* | Light | `#183d32` | `#f7f1e8` | `#fbf8f3` | `12px` / `16px` |
| 2 | `forest_luxury` | Forest Luxury | Light | `#0f2a22` | `#f7f1e8` | `#fbf8f3` | `14px` / `18px` |
| 3 | `enterprise_obsidian` | Enterprise Obsidian | Dark | `#2563EB` | `#090D16` | `#0F172A` | `12px` / `16px` |
| 4 | `nordic_slate` | Nordic Clean Slate | Light | `#2563EB` | `#F8FAFC` | `#FFFFFF` | `12px` / `16px` |
| 5 | `royal_emerald` | Royal Emerald Velvet | Light | `#047857` | `#F4FBF7` | `#FFFFFF` | `14px` / `18px` |
| 6 | `cyberpunk_neon` | Cyberpunk Neon Dusk | Dark | `#06B6D4` | `#0B0F19` | `#111827` | `10px` / `14px` |
| 7 | `sunset_terracotta` | Sunset Terracotta & Amber | Light | `#C2410C` | `#FFFBF7` | `#FFFFFF` | `16px` / `20px` |
| 8 | `midnight_indigo` | Midnight Velvet Indigo | Dark | `#4F46E5` | `#0A0A14` | `#13132B` | `12px` / `16px` |
| 9 | `rose_luxury` | Rose Luxury | Light | `#be185d` | `#fff1f2` | `#ffffff` | `14px` / `18px` |
| 10 | `classic_light` | Classic Light | Light | `#27272a` | `#f4f4f5` | `#ffffff` | `10px` / `14px` |

---

## 3. ระบบฟอนต์และลำดับตัวอักษร (Typography System)

### 3.1 Font Stacks (รองรับไทย–อังกฤษสมบูรณ์)
- **Primary UI & Thai/Latin (`--ds-font-sans`):** `'K2D', 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Thai", "Leelawadee UI", sans-serif`
  - เหตุผล: `K2D` มีโครงสร้างเรขาคณิตสะอาด ทันสมัย สระ-วรรณยุกต์ภาษาไทยอ่านคมชัดไม่ซ้อนทับแม้ขนาด 12–14px
- **Financial & Technical Monospace (`--ds-font-mono`):** `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
  - **กฎบังคับ:** ตัวเลขราคา ยอดรวม ภาษี ส่วนลด จำนวนสต็อก SKU รหัสใบเสร็จ และเวลาต้องใช้ `.ds-tabular-nums` (`font-variant-numeric: tabular-nums lining-nums; font-feature-settings: "tnum" 1, "zero" 1;`) เสมอเพื่อไม่ให้ตัวเลขสั่นเมื่อสแกนสินค้าและให้จุดทศนิยมตรงคอลัมน์

### 3.2 Type Scale (WCAG 1.4.4 Zoom-Safe `rem` + `clamp()`)
ทุกขนาดใช้ `rem` (ไม่ใช้ `px` สำหรับ font-size) และทุก `clamp()` ผสม `rem + vw` โดยรักษาอัตราส่วน `max / min ≤ 2.5` เพื่อให้การซูม 200% ทำงานได้ครบถ้วน:

| Token | ค่า CSS | ขนาดเทียบเท่า | Line-Height (Unitless) | การใช้งาน |
|---|---|---|---:|---|
| `--ds-type-xs` | `0.75rem` | `12px` | `1.3` (`--ds-leading-snug`) | Badge, Timestamp, Table Metadata, Status Bar |
| `--ds-type-sm` | `0.875rem` | `14px` | `1.5` (`--ds-leading-normal`) | Label, ปุ่มรอง, ตาราง Back-office, Helper Text |
| `--ds-type-md` | `1rem` | `16px` | `1.5` (`--ds-leading-normal`) | เนื้อหาหลัก, Form Input (ป้องกัน iOS Auto-zoom) |
| `--ds-type-lg` | `1.125rem` | `18px` | `1.3` (`--ds-leading-snug`) | ชื่อการ์ด, ยอดย่อย, ชื่อ Modal |
| `--ds-type-xl` | `clamp(1.125rem, 1rem + 0.5vw, 1.375rem)` | `18–22px` | `1.3` (`--ds-leading-snug`) | Section Heading (`h3` / `h2`) |
| `--ds-type-2xl` | `clamp(1.25rem, 1.05rem + 0.85vw, 1.75rem)` | `20–28px` | `1.15` (`--ds-leading-tight`) | Page Title (`h1`), Modal Header |
| `--ds-type-3xl` | `clamp(1.5rem, 1.2rem + 1.3vw, 2.25rem)` | `24–36px` | `1.15` (`--ds-leading-tight`) | KPI Card, Cart Grand Total |
| `--ds-type-display` | `clamp(1.875rem, 1.4rem + 2vw, 3rem)` | `30–48px` | `1` (`--ds-leading-none`) | Customer Display (CFD) Grand Total, Lock Clock |

### 3.3 กฎการจัดวางข้อความ (Readability & Wrapping)
- **Text Wrapping:** ใช้ `text-wrap: balance` (`.ds-text-balance`) กับหัวข้อ `h1`–`h3` และ `<th>`, ใช้ `text-wrap: pretty` (`.ds-text-pretty`) กับข้อความย่อหน้า (ห้ามใส่บน `*`)
- **No Fixed Height on Text Controls:** ใช้ `min-block-size` แทน `height` คงที่บนปุ่ม/แท็บ/ชิป เพื่อรองรับ WCAG 1.4.12 Text Spacing โดยข้อความไม่ถูกตัด
- **Prose Measure:** จำกัดความกว้างข้อความบรรยาย/คำเตือนสำคัญไม่เกิน `65ch` (`--ds-measure-prose`)

---

## 4. Spacing, Shape, Elevation & Z-Index Tokens

### 4.1 Spacing Scale (ฐาน 4px / `0.25rem`)
`--ds-space-0` (`0`) · `0-5` (`2px`) · `1` (`4px`) · `2` (`8px`) · `3` (`12px`) · `4` (`16px`) · `5` (`20px`) · `6` (`24px`) · `8` (`32px`) · `10` (`40px`) · `12` (`48px`) · `16` (`64px`) · `20` (`80px`) · `24` (`96px`)

### 4.2 Shape / Radius Scale
- `--ds-radius-xs`: `6px` (Badge, Chip, Shortcut Tag)
- `--ds-radius-sm`: `8px` (Small Control, Table Action)
- `--ds-radius-md`: `var(--button-radius, 12px)` (Button, Input — ปรับตาม Preset)
- `--ds-radius-lg`: `var(--card-radius, 16px)` (Card, Panel — ปรับตาม Preset)
- `--ds-radius-xl`: `20px` (Modal, Drawer, Mobile Sheet)
- `--ds-radius-2xl`: `24px` (Auth Card, CFD Feature Panel)
- `--ds-radius-pill`: `9999px` (Status Pill, Filter Toggle)

### 4.3 Elevation & Border-First Hierarchy
บนพื้นผิว Cream ของ PRODX ให้เน้น **เส้นขอบคม 1px (`--brand-border` / `--brand-border-strong`)** เป็นหลัก และใช้เงาอย่างประหยัด:
- **Level 0 (`--ds-shadow-0`):** แบนราบ ใช้พื้นผิว + เส้นขอบ (แถวตาราง, แผงฝัง)
- **Level 1 (`--ds-shadow-1`):** การ์ดสินค้า, KPI Card
- **Level 2 (`--ds-shadow-2`):** Popover, Dropdown, Sticky Header, Floating Cart Bar
- **Level 3 (`--ds-shadow-3`):** Modal, Payment Confirmation, Mobile Bottom Sheet
- **CTA Glow (`--ds-shadow-cta`):** ใช้เฉพาะปุ่มชำระเงินหลัก (Payment CTA)

### 4.4 Z-Index Layer Stack (ซิงก์ 1:1 กับ `src/utils/ZIndexManager.ts`)

| Token | ค่า | การใช้งาน |
|---|---:|---|
| `--ds-z-background` | `0` | Background mesh / decorative layer |
| `--ds-z-base` | `10` | Main workspace / sidebar |
| `--ds-z-sticky` | `20` | Sticky table headers / status bar |
| `--ds-z-dropdown-backdrop` | `65` | Click-away backdrop for top menus |
| `--ds-z-overlay` | `70` | Drawer / side panel backdrop |
| `--ds-z-header` | `80` | Top navigation bar |
| `--ds-z-dropdown` | `90` | Menus, popovers, combobox lists |
| `--ds-z-modal` | `100` | Dialogs, Payment Confirmation, Lock Screen |
| `--ds-z-toast` | `110` | Global toast notifications |
| `--ds-z-scanner-overlay` | `9999` | Camera/QR scanner full-screen HUD |
| `--ds-z-scanner-notification` | `10000` | Barcode scan confirmation banner |

---

## 5. ระบบ Layout & Responsive Architecture

### 5.1 AppShell Metrics
- **Viewport Shell:** ใช้ `height: 100dvh` (Dynamic Viewport Height) ป้องกัน Address Bar บน Tablet/Mobile บังปุ่มชำระเงิน
- **Desktop Sidebar:** `--ds-shell-sidebar-width: 280px` (`17.5rem`) | Collapsed Icon Rail: `72px` (`4.5rem`)
- **TopNav:** `--ds-shell-topnav-height: 64px` (`4rem`)
- **Breadcrumb Bar:** `--ds-shell-breadcrumb-height: 40px` (`2.5rem`)
- **StatusBar:** `--ds-shell-statusbar-height: 32px` (`2rem`)
- **Mobile Bottom Quick Nav:** `--ds-shell-bottom-nav-height: 64px` + `var(--ds-safe-bottom)` (จำกัดสูงสุด ≤ 5 รายการ)
- **POS Cart Panel (Desktop):** `--ds-pos-cart-width: clamp(21.5rem, 26vw, 26.25rem)` (`344px–420px`)

### 5.2 Breakpoints & Adaptive Composition

| Tier | ความกว้างหน้าจอ | Shell | โครงสร้าง POS | โครงสร้าง Back-Office |
|---|---|---|---|---|
| **Mobile** | `≤ 767px` | Drawer + TopNav + Bottom Quick Nav (≤5) | Product Grid 2 คอลัมน์ + Floating Cart Bar เปิด Bottom Sheet | Card-List View แทนตารางกว้าง (ไม่มี Horizontal Scroll) |
| **Tablet Portrait** | `768–1023px` | Collapsible Drawer / Rail + TopNav | Product Grid 3 คอลัมน์ + Slide-over Cart Sheet | 2-Column KPI + Condensed Table |
| **Tablet Landscape** | `1024–1279px` | Persistent Sidebar (`280px`) หรือ Rail (`72px`) | Split Workspace (Grid + Cart `344px`) | Full Table + Filter Bar |
| **Desktop** | `1280–1535px` | Persistent Forest Sidebar (`280px`) + TopNav + StatusBar | Split Workspace (Grid 3–4 คอลัมน์ + Cart `380px`) | 4-Column KPI + Full Data Table |
| **Wide POS / KDS** | `≥ 1536px` | Persistent Sidebar + Wide Canvas (`--ds-container-2xl`) | Grid 4–5 คอลัมน์ + Cart `420px` | Multi-pane Analytics / KDS 4–5 Ticket Columns |

### 5.3 Container Queries (`@container`)
ใช้ `.ds-container-workspace`, `.ds-container-card`, และ `.ds-container-panel` เพื่อให้การ์ดสินค้า การ์ด KPI และแผงตะกร้าปรับโครงสร้างตามความกว้างของคอนเทนเนอร์ตัวเอง (เช่น เมื่อ Sidebar กาง/พับ หรือเปิด Sync Activity Drawer)

---

## 6. ระบบ Density (3-Tier Operational Density)

สามารถกำหนด `data-density="compact" | "comfortable" | "spacious"` ได้ทั้งระดับ `<html>` หรือเฉพาะโมดูล/คอนเทนเนอร์ โดยยังคง **Touch Target Floor ≥ 44×44px** และระยะห่างระหว่างปุ่ม `≥ 8px` ในทุกโหมด:

| Token / มิติ | `compact` (Back-office) | `comfortable` *(Default / POS)* | `spacious` (KDS / CFD / Auth) |
|---|---|---|---|
| `--ds-density-scale` | `0.85` | `1` | `1.2` |
| `--ds-control-min-block` | `44px` *(WCAG Floor)* | `44px` | `48px` |
| `--ds-control-primary-min-block` | `44px` | `48px` *(POS Preferred)* | `52px` |
| `--ds-table-row-min-block` | `44px` | `48px` | `56px` |
| `--ds-card-pad` | `12px` (`0.75rem`) | `16px` (`1rem`) | `24px` (`1.5rem`) |
| `--ds-panel-pad` | `16px` (`1rem`) | `20px` (`1.25rem`) | `28px` (`1.75rem`) |
| `--ds-grid-gap` | `8px` (`0.5rem`) | `12px` (`0.75rem`) | `20px` (`1.25rem`) |
| `--ds-section-gap` | `16px` (`1rem`) | `24px` (`1.5rem`) | `32px` (`2rem`) |

### ตารางกำหนด Density เริ่มต้นรายโมดูล (`MODULE_DENSITY_DEFAULTS`)
- **`comfortable`:** `pos`, `dashboard`, `customers`, `shift`, `settings`
- **`compact`:** `orders`, `inventory`, `audit`, `admin`, `infrastructure`, `tasks`
- **`spacious`:** `kds`, `kitchen`, `customerDisplay` (CFD), `auth` (Login / Lock / Passkeys), `owner-console`

---

## 7. ระบบ Motion & Tactile Feedback

### 7.1 Duration & Easing Scale

| Token | ค่า | การใช้งาน |
|---|---:|---|
| `--ds-duration-instant` | `80ms` | ปุ่มกดตอบสนอง (Tactile Press Scale `0.98`) |
| `--ds-duration-fast` | `140ms` | Hover, Focus Ring, Badge, **Exit Transitions** *(Exit เร็วกว่า Enter เสมอ)* |
| `--ds-duration-base` | `200ms` | Dropdown, Tab Switch, Tooltip, Panel Toggle |
| `--ds-duration-moderate` | `280ms` | Modal, Drawer, Mobile Bottom Sheet Enter |
| `--ds-duration-slow` | `380ms` | Page/View Transition, Layout Reflow |
| `--ds-duration-feedback` | `1200ms` | Barcode Scan Line Flash & Cart Total Highlight |

- **Easing Curves:**
  - `--ds-ease-standard`: `cubic-bezier(0.2, 0.8, 0.2, 1)` — การเปลี่ยนสถานะทั่วไป
  - `--ds-ease-enter`: `cubic-bezier(0.16, 1, 0.3, 1)` — การปรากฏตัว (Decelerate นุ่มนวล)
  - `--ds-ease-exit`: `cubic-bezier(0.4, 0, 1, 1)` — การซ่อนตัว (Accelerate ออกเร็ว ไม่เกะกะแคชเชียร์)
  - `--ds-ease-tactile`: `cubic-bezier(0.25, 1, 0.5, 1)` — การตอบสนองสัมผัส POS

### 7.2 กฎ Motion เพื่อประสิทธิภาพและ Accessibility
1. **Compositor-Only:** แอนิเมชันเฉพาะ `opacity` และ `transform` (`translate`, `scale`) ห้ามแอนิเมต `width`, `height`, `top`, `left`
2. **ห้ามใช้ `back.out` / Overshoot กับตารางข้อมูลหรือยอดเงิน** — ใช้เฉพาะ Micro-interaction เล็กๆ เท่านั้น
3. **ห้ามผูก State Correctness กับ `animationend`/`transitionend`:** การเพิ่มสินค้าลงตะกร้า การคำนวณยอด และการปิด Modal ต้องอัปเดต State ทันทีแบบ Cancellable
4. **WCAG 2.3.1 Flash Safety:** ห้ามกระพริบเกิน 3 ครั้งต่อวินาที
5. **Reduced Motion Contract:**
   - **ห้ามใช้ global `animation-duration: 0.01ms !important`**
   - ใช้ `@media (prefers-reduced-motion: no-preference)` สำหรับ spatial/tactile transform และใช้ targeted `@media (prefers-reduced-motion: reduce)` หยุด persistent loops ใน `src/index.css` โดยยังคง color/border/opacity feedback และสถานะสุดท้ายที่อ่านได้ไว้ครบถ้วน
6. **Native Top-Layer Transitions:** ใช้ `.ds-top-layer-transition` (`transition-behavior: allow-discrete` แยกหลัง shorthand + `@starting-style`) สำหรับ `<dialog>` และ `[popover]`

---

## 8. Page Overrides (แนวทางเฉพาะแต่ละกลุ่มหน้าจอ)

เมื่อออกแบบหรือพัฒนาหน้าจอเฉพาะ ให้อ่านไฟล์ override ที่เกี่ยวข้องเพิ่มเติม:
1. [pos-cashier.md](./pages/pos-cashier.md) — หน้าขาย POS, Product Grid, Cart Panel, Payment CTA, Barcode Scan
2. [backoffice-tables.md](./pages/backoffice-tables.md) — Dashboard, Orders, Inventory, Customers, Shift, Audit, Admin Console
3. [kds-and-cfd.md](./pages/kds-and-cfd.md) — Kitchen Display System (KDS) และ Customer-Facing Display (CFD)
4. [auth-and-security.md](./pages/auth-and-security.md) — Login, Passkeys, Lock Screen, Supervisor Override, Owner Console

---

## 9. Pre-Delivery Quality Checklist (สำหรับทุก PR ที่มีงาน UI)

- [ ] ใช้ Semantic Tokens (`--brand-*`, `--ds-*`, Tailwind `@theme`) ไม่มี Raw Hex ปนในคอมโพเนนต์
- [ ] Payment CTA ใช้ `bg-cta text-cta-text` (Ink Dark บน Orange) และแยกชัดเจนจาก Destructive (`bg-danger`)
- [ ] ข้อความและปุ่มผ่าน WCAG 2.2 AA (Text ≥ 4.5:1, Large/UI/Focus ≥ 3.0:1) ทั้ง Light และ Dark Mode
- [ ] ตัวเลขเงิน/SKU/สต็อกใช้ `.ds-tabular-nums` (`font-mono tabular-nums`) และไม่คำนวณความจริงทางการเงินฝั่ง Client
- [ ] Touch Targets ≥ 44×44px (48×48px สำหรับปุ่มหลักหน้า POS) และระยะห่าง ≥ 8px
- [ ] ไอคอนใช้ `lucide-react` SVG เท่านั้น ไม่มี Emoji แทน UI Icon และปุ่ม Icon-only มี `aria-label`
- [ ] รองรับ Keyboard Navigation + `:focus-visible` ring + `prefers-reduced-motion`
- [ ] ตรวจสอบ Responsive ที่ `320px`, `390px`, `768px`, `1024px`, `1440px` ไม่มี Horizontal Scroll
- [ ] ผ่านเกต `lint`, `theme:validate`, `client:test` (รวม `semanticTokenContract`, `contrastEvidence`, `designSystemTokens`) และ `build`
