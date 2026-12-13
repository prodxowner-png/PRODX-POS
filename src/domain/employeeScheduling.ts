export type EmployeeShiftType = 'morning' | 'evening' | 'full' | 'off';

export interface ShiftRosterEntry {
  id: string;
  staffId: string;
  staffName: string;
  role: string;
  dateStr: string; // YYYY-MM-DD
  shiftType: EmployeeShiftType;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  estLaborCostCents: number;
}

/** Replace an employee's existing entry for the same day without affecting other shifts. */
export function upsertShiftRosterEntry(
  roster: readonly ShiftRosterEntry[],
  entry: ShiftRosterEntry,
): ShiftRosterEntry[] {
  return [
    ...roster.filter((current) => current.staffId !== entry.staffId || current.dateStr !== entry.dateStr),
    entry,
  ];
}
