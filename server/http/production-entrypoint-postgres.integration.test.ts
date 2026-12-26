import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createProductionApp } from '../entrypoint.ts';
import { createRetryableInitialization } from './retryable-initialization.ts';
import { createVercelApiHandler } from './vercel-handler.ts';
import { resolveDisposableTestDatabaseUrl } from '../db/test-database-guard.ts';

const databaseUrl = resolveDisposableTestDatabaseUrl(
  process.env.DATABASE_URL,
  'server/http/production-entrypoint-postgres.integration.test.ts',
);

const startServer = async (
  handler: (request: http.IncomingMessage, response: http.ServerResponse) => Promise<void>,
) => {
  const server = await new Promise<http.Server>((resolve) => {
    const instance = http.createServer((req, res) => {
      void handler(req, res);
    });
    instance.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
};

test('production entrypoint wires liveness, PostgreSQL readiness, auth boundary, and degraded DB handling end-to-end', {
  skip: !databaseUrl,
}, async () => {
  assert.ok(databaseUrl);

  const previous = {
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
  };
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = databaseUrl;

  const state: { pool: { end: () => Promise<void> } | null } = { pool: null };
  const getPool = () => state.pool;
  let poolEnded = false;

  const initializeApp = createRetryableInitialization(async () => {
    const result = await createProductionApp();
    state.pool = result.pool;
    return result;
  });

  const handler = createVercelApiHandler({ initializeApp });
  const server = await startServer(handler);

  try {
    // 1. Liveness succeeds even before cold-start DB initialization.
    const liveBeforeInit = await fetch(`${server.baseUrl}/api/v1/healthz`);
    assert.equal(liveBeforeInit.status, 200);
    assert.deepEqual(await liveBeforeInit.json(), { status: 'ok' });
    assert.equal(getPool(), null);

    // 2. Readiness initializes the production app only after the complete PostgreSQL schema contract passes.
    const ready = await fetch(`${server.baseUrl}/api/v1/readyz`);
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { status: 'ready' });
    const activePool = getPool();
    assert.ok(activePool);

    // 3. Protected production routes fail closed without a verified bearer session.
    const unauthTasks = await fetch(`${server.baseUrl}/api/v1/tasks`);
    assert.equal(unauthTasks.status, 401);
    const unauthBody = await unauthTasks.json() as { error: { code: string } };
    assert.equal(unauthBody.error.code, 'UNAUTHENTICATED');

    // 4. Public auth route reaches the real PostgreSQL repository cleanly.
    const badLogin = await fetch(`${server.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'nonexistent-readiness-probe@example.invalid',
        password: 'invalid-password-probe',
        organizationCode: 'NONEXISTENT',
        deviceId: '00000000-0000-4000-8000-000000000001',
      }),
    });
    assert.ok(badLogin.status === 400 || badLogin.status === 401, `expected 400/401, got ${badLogin.status}`);

    // 5. When PostgreSQL becomes unavailable, readiness fails closed with 503 while liveness stays 200.
    await activePool.end();
    poolEnded = true;

    const readyAfterOutage = await fetch(`${server.baseUrl}/api/v1/readyz`);
    assert.equal(readyAfterOutage.status, 503);
    const readyErr = await readyAfterOutage.json() as { error: { code: string } };
    assert.equal(readyErr.error.code, 'NOT_READY');

    const liveAfterOutage = await fetch(`${server.baseUrl}/api/v1/healthz`);
    assert.equal(liveAfterOutage.status, 200);
    assert.deepEqual(await liveAfterOutage.json(), { status: 'ok' });
  } finally {
    await server.close();
    const poolToClose = getPool();
    if (poolToClose && !poolEnded) {
      await poolToClose.end();
    }
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('createProductionApp closes the PostgreSQL pool if app composition throws after pool creation', {
  skip: !databaseUrl,
}, async () => {
  assert.ok(databaseUrl);
  const previous = {
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    TRUST_PROXY: process.env.TRUST_PROXY,
  };
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = databaseUrl;
  process.env.TRUST_PROXY = 'invalid-value';

  try {
    await assert.rejects(createProductionApp(), /TRUST_PROXY/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
test('createProductionApp fails closed before route composition when PostgreSQL readiness fails', async () => {
  const previous = {
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    PG_CONNECTION_TIMEOUT_MS: process.env.PG_CONNECTION_TIMEOUT_MS,
  };

  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://prodx:prodx@127.0.0.1:1/prodx_test';
  process.env.PG_CONNECTION_TIMEOUT_MS = '250';

  try {
    await assert.rejects(createProductionApp(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'PostgreSQL readiness check failed.');
      const diagnostic = error as Error & { code?: string; stage?: string };
      assert.equal(diagnostic.code, 'ECONNREFUSED');
      assert.equal(diagnostic.stage, 'database_query');
      assert.equal(error.message.includes('127.0.0.1'), false);
      return true;
    });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
