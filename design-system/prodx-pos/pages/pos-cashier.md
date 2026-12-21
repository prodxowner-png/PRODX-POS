# Page Override — POS Cashier Workspace (`pos`)

> **Inherits:** `../MASTER.md`  
> **Scope:** `src/modules/pos/*` (`PosScreen`, `ProductCard`, `CartPanel`, `CartLineItem`, `PaymentConfirmationModal`, `QuickPayDrawer`, `PosMobileSwipeDrawer`, `DiscountModal`, `HoldOrdersModal`)

---

## 1. Density & Touch Targets
- **Default Density:** `data-density="comfortable"`
- **Primary Touch Targets (Product Card, +/- Qty, Pay CTA, Quick Cash):** `min-block-size: var(--ds-touch-pos)` (`48px`), ระยะห่างระหว่างปุ่มข้างเคียง `≥ 8px` (`--ds-touch-gap`)
- **Numeric Keypad / Quick Pay Buttons:** `min-block-size: 52px` บน Tablet/Touch POS

## 2. Layout Overrides
- **Desktop (`≥ 1280px`):** Split Workspace — Product Discovery Grid (`flex-1`, `@container workspace`) + Persistent Right Cart Panel (`inline-size: var(--ds-pos-cart-width)` = `344px–420px`)
- **Tablet Landscape (`1024–1279px`):** Split Workspace ที่ Cart Panel `344px` และ Sidebar พับเป็น Drawer/Rail ได้
- **Mobile (`≤ 767px`):** Product List/Grid เต็มหน้าจอ + Sticky Bottom Checkout Bar (`padding-block-end: var(--ds-safe-bottom)`) เปิด `PosMobileSwipeDrawer` สำหรับตะกร้า ห้ามย่อ 2 คอลัมน์จนอ่านไม่ออก

## 3. Color & Semantic Hierarchy Overrides
- **Payment CTA (`ชำระเงิน / Confirm Payment`):** ใช้ `bg-cta hover:bg-cta-hover active:bg-cta-pressed text-cta-text` (`#20242b` บน `#e8894a`, คอนทราสต์ 6.0:1) และ `--ds-shadow-cta` เสมอ — **ห้ามใช้สีขาวบนปุ่มส้ม**
- **Destructive Actions (`ล้างตะกร้า`, `ลบรายการ`, `Void`):** ใช้ `--brand-danger-text` / `--brand-danger-subtle` และจัดวางแยกจากปุ่มชำระเงินอย่างชัดเจน
- **Stock & Availability Badges:** ใช้ Status Subtle + Text + Lucide Icon เสมอ (`พร้อมขาย`, `ใกล้หมด`, `หมดสต็อก`) ไม่สื่อด้วยจุดสีอย่างเดียว

## 4. Typography & Financial Integrity
- **ราคาสินค้า / ยอดย่อย / VAT / ส่วนลด / เงินทอน:** ใช้ `.ds-tabular-nums` (`font-mono tabular-nums`) เสมอ
- **Grand Total:** `--ds-type-3xl` + `font-extrabold` + `.ds-tabular-nums`
- **Server Authority Guardrail:** ยอดคำนวณในตะกร้าเป็น Optimistic UI Preview เท่านั้น ผลลัพธ์สุดท้ายและใบเสร็จอ้างอิงค่าจาก Server เสมอ (ห้ามใช้ floating-point `Number` คำนวณเงิน)

## 5. Motion & Barcode Scan Feedback
- **Scan Confirmation:** ใช้ `--ds-duration-feedback` (`1200ms`) สำหรับ highlight แถวที่เพิ่งสแกน และอัปเดต State ตะกร้าทันทีโดย **ไม่รอ** `animationend`
- **Tactile Press:** `.ds-transition-tactile` (`80ms`, `scale(0.98)`) ปิดอัตโนมัติเมื่อ `prefers-reduced-motion: reduce`
- **Product Thumbnails:** กำหนด `aspect-ratio: 4 / 3` หรือ `1 / 1` เพื่อกัน Layout Shift (`CLS < 0.1`)
