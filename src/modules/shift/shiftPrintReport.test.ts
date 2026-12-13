import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyShiftPrintReportFields,
  SHIFT_PRINT_DOCUMENT_HTML,
  SHIFT_PRINT_REPORT_FIELD_IDS,
  type ShiftPrintReportFields,
} from './shiftPrintReport.ts';

const makeFields = (override: Partial<ShiftPrintReportFields> = {}): ShiftPrintReportFields => ({
  reportTitle: 'Shift Summary Report - shift-1',
  shiftId: 'shift-1',
  registerId: 'register-1',
  cashierName: 'Cashier One',
  openedAt: '2026-12-13 09:00',
  closedAt: 'Active Shift',
  cashCount: '1',
  cashAmount: '฿100.00',
  cashPct: '100.0%',
  cardCount: '0',
  cardAmount: '฿0.00',
  cardPct: '0.0%',
  digitalCount: '0',
  digitalAmount: '฿0.00',
  digitalPct: '0.0%',
  totalAmount: '฿100.00',
  totalCount: '1',
  ...override,
});

test('print document is static and provides a placeholder for every dynamic field', () => {
  assert.doesNotMatch(SHIFT_PRINT_DOCUMENT_HTML, /\$\{/);
  for (const id of SHIFT_PRINT_REPORT_FIELD_IDS) {
    assert.ok(SHIFT_PRINT_DOCUMENT_HTML.includes(`id="${id}"`), `missing ${id} placeholder`);
  }
});

test('untrusted report values are assigned as text, never interpreted as markup', () => {
  const malicious = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const fields = makeFields({ cashierName: malicious, shiftId: malicious, reportTitle: malicious });
  const nodes = new Map(SHIFT_PRINT_REPORT_FIELD_IDS.map((id) => [id, { textContent: '' as string | null }]));
  const document = {
    getElementById: (id: string) => nodes.get(id) ?? null,
  } as unknown as Pick<Document, 'getElementById'>;

  applyShiftPrintReportFields(document, fields);

  assert.equal(nodes.get('cashier-name')?.textContent, malicious);
  assert.equal(nodes.get('shift-id')?.textContent, malicious);
  assert.equal(nodes.get('report-title')?.textContent, malicious);
});

test('missing print placeholders fail closed', () => {
  const document = { getElementById: () => null } as unknown as Pick<Document, 'getElementById'>;
  assert.throws(() => applyShiftPrintReportFields(document, makeFields()), /Missing shift print report placeholder/);
});
