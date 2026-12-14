import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { assertPostgresReady } from './postgres-readiness.ts';

type ReadinessRow = { ok: number; schema_ready: boolean };
const readyRow: ReadinessRow = { ok: 1, schema_ready: true };
const fakePool = (query: (sql: string) => Promise<{ rows: ReadinessRow[] }>) =>
  ({ query }) as unknown as Pick<Pool, 'query'>;

test('probes the configured pool and validates the production schema contract without DATABASE_URL', async () => {
  const previous = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  let receivedSql = '';

  try {
    await assertPostgresReady(fakePool(async (sql) => {
      receivedSql = sql;
      return { rows: [readyRow] };
    }));
    assert.match(receivedSql, /SELECT\s+1 AS ok/);
    assert.match(receivedSql, /prodx_payment_webhook_events/);
    assert.match(receivedSql, /prodx_auth_renew_supabase_session/);
    assert.match(receivedSql, /pos\.discount\.approve/);
    assert.match(receivedSql, /prodx_validate_order_financial_invariants/);
    assert.match(receivedSql, /prodx_security_audit_events_no_truncate_guard/);
    assert.match(receivedSql, /relforcerowsecurity/);
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test('fails closed with a sanitized schema-contract error when required migrations or objects are missing', async () => {
  await assert.rejects(
    assertPostgresReady(fakePool(async () => ({ rows: [{ ok: 1, schema_ready: false }] }))),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'PostgreSQL readiness check failed.');
      assert.equal((error as Error & { code?: string }).code, 'SCHEMA_CONTRACT_MISMATCH');
      assert.equal((error as Error & { stage?: string }).stage, 'database_query');
      return true;
    },
  );
});

test('fails readiness on a PostgreSQL DNS error without exposing the host or connection details', async () => {
  const failure = Object.assign(new Error('getaddrinfo ENOTFOUND private-db.example'), {
    code: 'ENOTFOUND',
    syscall: 'getaddrinfo',
  });

  await assert.rejects(
    assertPostgresReady(fakePool(async () => { throw failure; })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'PostgreSQL readiness check failed.');
      assert.equal((error as Error & { code?: string }).code, 'ENOTFOUND');
      assert.equal((error as Error & { syscall?: string }).syscall, 'getaddrinfo');
      assert.equal((error as Error & { stage?: string }).stage, 'database_query');
      assert.equal(error.message.includes('private-db.example'), false);
      return true;
    },
  );
});

test('fails closed when the PostgreSQL readiness query returns no successful row', async () => {
  await assert.rejects(
    assertPostgresReady(fakePool(async () => ({ rows: [] }))),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal((error as Error & { code?: string }).code, 'READINESS_PROBE_FAILED');
      assert.equal((error as Error & { stage?: string }).stage, 'database_query');
      return true;
    },
  );
});
