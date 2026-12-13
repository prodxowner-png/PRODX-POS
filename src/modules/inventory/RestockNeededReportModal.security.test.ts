import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./RestockNeededReportModal.tsx', import.meta.url), 'utf8');

test('bulk restock cannot partially apply inventory adjustments', () => {
  assert.doesNotMatch(source, /\badjustStock\s*\(/);
  assert.doesNotMatch(source, /createCatalogApi/);
  assert.match(source, /An atomic multi-item inventory adjustment endpoint is not configured/);
  assert.match(source, /No inventory changes were made/);
});
