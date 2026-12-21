# Page Override — Kitchen Display (KDS) & Customer Display (CFD)

> **Inherits:** `../MASTER.md`  
> **Scope:** `src/modules/kds/KitchenDisplayScreen.tsx`, `src/modules/customerDisplay/CustomerDisplayView.tsx`

---

## 1. Density & Glanceability
- **Default Density:** `data-density="spacious"`
- **ระยะมองเห็น (Viewing Distance):** ออกแบบเพื่อการอ่านจากระยะ 1–2 เมตร (หน้าเคาน์เตอร์ / ห้องครัว)
  - ปุ่มหลัก KDS (`เริ่มทำ`, `เสร็จแล้ว`, `เรียกคิว`): `min-block-size: 52px` (`--ds-control-primary-min-block`)
  - การ์ด Order Ticket: `padding: 24px` (`--ds-card-pad`), `gap: 20px` (`--ds-grid-gap`)

## 2. Typography Overrides
- **CFD Grand Total / PromptPay Amount:** `--ds-type-display` (`clamp(1.875rem, 1.4rem + 2vw, 3rem)`) + `.ds-tabular-nums` + `font-extrabold`
- **KDS Ticket Number & Elapsed Timer:** `--ds-type-2xl` + `font-mono` + `.ds-tabular-nums`
- **KDS Modifiers / Allergens:** ใช้ `--brand-warning-subtle` + `--brand-warning-text` หรือ `--brand-danger-subtle` + `--brand-danger-text` พร้อมไอคอนเตือนชัดเจน

## 3. Status Escalation (KDS SLA)
- **ปกติ (On-time):** `--brand-surface` + ขอบ `--brand-border` + Badge `success`
- **ใกล้เกินเวลา (Warning SLA):** ขอบซ้ายหนา `4px` สี `--brand-warning` + Badge `warning` + เวลาแบบ `tabular-nums`
- **เกินเวลา (Overdue SLA):** ขอบซ้ายหนา `4px` สี `--brand-danger` + Badge `danger` + ป้ายข้อความ `OVERDUE / เกินเวลา`
- **WCAG 2.3.1 Flash Limit:** ห้ามทำใบสั่งซื้อกระพริบถี่เกิน 3 ครั้ง/วินาที แม้เกิน SLA — ให้ใช้ขอบสีเข้ม + ไอคอน + เสียงเตือน (ถ้าเปิด) แทน

## 4. Customer Display (CFD) Privacy & Branding
- ใช้โทน **PRODX Signature / Forest Luxury** เป็นหลัก (Forest Header + Warm Cream Cart Summary + Clear QR PromptPay Container)
- พื้นที่ QR Code ต้องมี Quiet Zone สีขาวบริสุทธิ์รอบกรอบเสมอแม้ระบบจะอยู่ใน Dark Mode เพื่อให้กล้องมือถือลูกค้าสแกนติด 100%
- ห้ามแสดงข้อมูลหลังบ้าน (ต้นทุน, สต็อกคงเหลือ, RBAC, Outbox Debug) บนหน้าจอ CFD
