import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Pool } from 'pg';
import { assertPostgresReady } from './postgres-readiness.ts';

type ReadinessRow = { ok: number; schema_ready: boolean };
const readyRow: ReadinessRow = { ok: 1, schema_ready: true };
const fakePool = (query: (sql: string) => Promise<{ rows: ReadinessRow[] }>) =>
  ({ query }) as unknown as Pick<Pool, 'query'>;

test('PostgreSQL readiness workflow uses the committed npm lockfile and PostgreSQL 17', () => {
  const workflow = readFileSync('.github/workflows/postgres-schema-readiness.yml', 'utf8');
  assert.match(workflow, /image: postgres:17/);
  assert.match(workflow, /npm ci --no-audit --no-fund/);
  assert.doesNotMatch(workflow, /bun (?:install|run)/);
  assert.match(workflow, /npm run db:migrate/);
  assert.match(workflow, /node --import tsx --test/);
  assert.doesNotMatch(workflow, /--experimental-strip-types/);
  assert.match(workflow, /0045_m9_secure_first_tenant_bootstrap/);
  assert.match(workflow, /0066_payment_webhook_event_identity_integrity/);
});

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
    assert.match(receivedSql, /prodx_payment_webhook_integrity_events/);
    assert.match(receivedSql, /prodx_payment_webhook_record_event_v2/);
    assert.match(receivedSql, /prodx_webhook_integrity_writer/);
    assert.match(receivedSql, /prodx_payment_webhook_integrity_events_no_truncate_guard/);
    assert.match(receivedSql, /prodx_payment_webhook_events_no_delete_guard/);
    assert.match(receivedSql, /prodx_payment_webhook_events_update_guard/);
    assert.match(receivedSql, /prodx_webhook_integrity_writer_select/);
    assert.match(receivedSql, /prodx_webhook_integrity_writer_insert/);
    assert.match(receivedSql, /prodx_payment_webhook_integrity_events_tenant_guard/);
    assert.match(receivedSql, /app\.organization_id/);
    assert.match(receivedSql, /app\.store_id/);
    assert.match(receivedSql, /prodx_payment_webhook_integrity_events_writer_insert/);
    assert.match(receivedSql, /has_function_privilege\(api_roles\.role_name/);
    assert.match(receivedSql, /has_schema_privilege\(api_roles\.role_name/);
    assert.match(receivedSql, /has_table_privilege\(api_roles\.role_name/);
    assert.match(receivedSql, /has_any_column_privilege\('prodx_app'/);
    assert.match(receivedSql, /has_any_column_privilege\(api_roles\.role_name/);
    assert.match(receivedSql, /LEFT JOIN pg_roles api_role/);
    assert.match(receivedSql, /CASE WHEN EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'prodx_webhook_integrity_writer'\) THEN/);
    assert.match(receivedSql, /CASE WHEN api_role\.oid IS NULL THEN false/);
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
