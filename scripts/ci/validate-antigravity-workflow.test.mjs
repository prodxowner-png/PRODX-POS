import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../../.github/workflows/antigravity-autonomous-coding.yml', import.meta.url), 'utf8');

test('trust gate runs from pull_request_target, not PR-controlled pull_request workflow', () => {
  assert.match(workflow, /^  pull_request_target:\n/m);
  assert.doesNotMatch(workflow, /^  pull_request:\n/m);
});

test('validator checkout is pinned to the trusted event SHA, never the PR head SHA', () => {
  assert.match(workflow, /^          ref: \$\{\{ github\.sha \}\}$/m);
  assert.doesNotMatch(workflow, /^          ref:.*steps\.gate\.outputs\.head_sha/m);
  assert.ok(workflow.includes('sparse-checkout: |'));
  assert.ok(workflow.includes('.github/workflows/antigravity-autonomous-coding.yml'));
  assert.ok(workflow.includes('scripts/ci'));
});

test('manual dispatch is restricted to the default main branch', () => {
  assert.match(workflow, /test "\$EVENT_REF" = "refs\/heads\/main"/);
});

test('workflow uses read-only repository permissions and does not persist checkout credentials', () => {
  assert.match(workflow, /permissions:\n  contents: read\n  pull-requests: read\n  checks: read\n  actions: read\n  statuses: read/m);
  assert.match(workflow, /persist-credentials: false/);
});
