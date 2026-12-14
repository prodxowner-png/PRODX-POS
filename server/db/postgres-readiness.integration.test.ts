import test from 'node:test';
import { assertDisposableTestDatabaseUrl } from './test-database-guard.ts';
import type { Pool } from 'pg';
import { assertPostgresReady } from './postgres-readiness.ts';

const databaseUrl = process.env.DATABASE_URL
  ? assertDisposableTestDatabaseUrl(process.env.DATABASE_URL, 'PostgreSQL schema readiness integration test')
  : undefined;

test('PostgreSQL runtime role satisfies the production schema readiness contract after migrations', {
  skip: !databaseUrl,
}, async () => {
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query('SET LOCAL ROLE prodx_app');
    await assertPostgresReady(client as unknown as Pick<Pool, 'query'>);
  } finally {
    if (transactionStarted) await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
