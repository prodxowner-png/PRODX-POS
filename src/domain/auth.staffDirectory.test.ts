import assert from 'node:assert/strict';
import test from 'node:test';
import { getStoredStaffDirectory, saveStoredStaffDirectory } from './auth';

test('staff directory is volatile and never reads or writes browser storage', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Proxy({}, {
    get() { throw new Error('staff directory must not access localStorage'); },
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });

  try {
    const initial = getStoredStaffDirectory();
    assert.ok(initial.length > 0);
    const updated = initial.slice(1);
    saveStoredStaffDirectory(updated);
    assert.deepEqual(getStoredStaffDirectory(), updated);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('staff directory reads return defensive copies', () => {
  const first = getStoredStaffDirectory();
  const originalName = first[0].name;
  first[0] = { ...first[0], name: 'mutated outside store' };
  assert.equal(getStoredStaffDirectory()[0].name, originalName);
});
