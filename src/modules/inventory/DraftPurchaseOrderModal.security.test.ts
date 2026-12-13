import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./DraftPurchaseOrderModal.tsx', import.meta.url), 'utf8');

test('purchase order drafts are never persisted in browser storage', () => {
  assert.doesNotMatch(source, /\b(?:localStorage|sessionStorage|indexedDB)\b/);
  assert.match(source, /Secure server-side purchase order draft persistence is not configured/);
  assert.match(source, /No data was saved/);
  assert.match(source, /Nothing was issued/);
  assert.doesNotMatch(source, /setTimeout\s*\(/);
  assert.doesNotMatch(source, /Purchase Order Issued/);
  assert.match(source, /An atomic multi-item purchase-order receiving endpoint is not configured/);
  assert.match(source, /No inventory changes were made/);
  assert.doesNotMatch(source, /adjustStock\s*\(/);
  assert.doesNotMatch(source, /createCatalogApi/);
});
