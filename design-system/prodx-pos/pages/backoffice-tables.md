# Page Override — Back-Office, Analytics & Admin Tables

> **Inherits:** `../MASTER.md`  
> **Scope:** `dashboard`, `orders`, `inventory`, `customers`, `shift`, `audit`, `tasks`, `infrastructure`, `settings`, `admin` (`src/modules/*`)

---

## 1. Density Matrix
- **Data-Dense Tables (`orders`, `inventory`, `audit`, `admin`, `infrastructure`, `tasks`):** `data-density="compact"`
  - แถวตาราง `min-block-size: 44px` (`--ds-table-row-min-block`)
  - ปุ่ม Action / Filter / Checkbox ยังคง Touch Target `≥ 44×44px` (`--ds-control-min-block`)
- **Executive & Shift Views (`dashboard`, `shift`, `customers`, `settings`):** `data-density="comfortable"`
  - KPI Cards `padding: var(--ds-card-pad)` (`16px`), Grid Gap `12px`

## 2. Layout & Responsive Table Contract
- **Desktop (`≥ 1280px`):**
  - Dashboard KPI Row: 4 คอลัมน์ (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-4`)
  - Filter Toolbar + Primary Data Table + Optional Right Detail Drawer
- **Mobile (`≤ 767px`):**
  - ตารางข้อมูลต้องเปลี่ยนเป็น **Stacked Card List** หรือจัดคอลัมน์สำคัญ (รหัส, สถานะ, ยอดเงิน, Action) ไม่ให้เกิด Horizontal Scroll ของทั้งหน้า
- **Sticky Headers:** ใช้ `z-index: var(--ds-z-sticky)` (`20`) พร้อมพื้นหลังทึบ `--brand-surface` และเส้นขอบล่าง `--brand-border`

## 3. Charts & Data Visualization (`recharts` / `d3`)
- ใช้ลำดับสี `--ds-chart-1` ถึง `--ds-chart-6` เท่านั้น (ปรับความสว่างอัตโนมัติใน Dark Mode)
- ทุกกราฟต้องมี Legend, Accessible Tooltip, และค่าตัวเลขใน `.ds-tabular-nums`
- **ห้ามใช้ `back.out` หรือ Overshoot animation** กับตารางหรือตัวเลข KPI เพราะลดความน่าเชื่อถือของข้อมูลทางการเงิน

## 4. Audit, Refund & Destructive Controls
- การคืนเงิน (Refund), ยกเลิกบิล (Void), ปรับสต็อก (Inventory Adjustment), และ RBAC Change ต้องมี Confirmation Dialog ที่ชัดเจน (Focus Trap + Escape handling + Restore Focus) และใช้ `--brand-danger` แยกจากปุ่มปกติ
- Error State ต้องแสดงชัดเจนแยกจาก Empty State ห้ามทำให้ข้อมูลโหลดล้มเหลวดูเหมือน "ไม่มีรายการ"
