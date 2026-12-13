import assert from 'node:assert/strict';
import test from 'node:test';
import { ShiftRosterEntry, upsertShiftRosterEntry } from './employeeScheduling';

const entry = (overrides: Partial<ShiftRosterEntry> = {}): ShiftRosterEntry => ({
  id: 'shift-1',
  staffId: 'staff-1',
  staffName: 'Test Employee',
  role: 'Cashier',
  dateStr: '2026-12-14',
  shiftType: 'morning',
  startTime: '08:00',
  endTime: '16:00',
  estLaborCostCents: 12000,
  ...overrides,
});

test('upsert replaces only the same employee and date', () => {
  const existing = [
    entry(),
    entry({ id: 'other-day', dateStr: '2026-12-15' }),
    entry({ id: 'other-staff', staffId: 'staff-2' }),
  ];
  const replacement = entry({ id: 'replacement', shiftType: 'evening', startTime: '16:00', endTime: '24:00' });

  const result = upsertShiftRosterEntry(existing, replacement);

  assert.deepEqual(result, [existing[1], existing[2], replacement]);
  assert.equal(result.filter((item) => item.staffId === 'staff-1' && item.dateStr === '2026-12-14').length, 1);
});

test('upsert does not mutate the existing roster', () => {
  const existing = [entry()];
  const result = upsertShiftRosterEntry(existing, entry({ id: 'new' }));

  assert.equal(existing[0].id, 'shift-1');
  assert.notEqual(result, existing);
});
