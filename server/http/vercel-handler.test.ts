import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from './createApp.ts';
import { createRetryableInitialization } from './retryable-initialization.ts';
import { createVercelApiHandler, tagStartupError } from './vercel-handler.ts';
import { createLogger } from '../observability/logger.ts';

const startHandlerServer = async (
  handler: (request: http.IncomingMessage, response: http.ServerResponse) => Promise<void>,
  onRequest?: () => void,
) => {
  const server = await new Promise<http.Server>((resolve) => {
    const instance = http.createServer((req, res) => {
      onRequest?.();
      void handler(req, res);
    });
    instance.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
};

const waitForCondition = async (condition: () => boolean, description: string) => {
  const deadline = Date.now() + 1_000;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${description}.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

test('GET and HEAD /api/v1/healthz return 200 ok even when production startup fails without invoking initialization', async () => {
  let initCalls = 0;
  const stderr: string[] = [];
  const log = createLogger({
    writeStdout: () => {},
    writeStderr: (line) => stderr.push(line),
  });

  const handler = createVercelApiHandler({
    initializeApp: async () => {
      initCalls += 1;
      throw tagStartupError(new Error('secret-oidc-failure'), 'oidc_token', 'OIDC_TOKEN_FETCH_FAILED');
    },
    logger: log,
  });

  const server = await startHandlerServer(handler);
  try {
    const getRes = await fetch(`${server.baseUrl}/api/v1/healthz?probe=1`, {
      headers: { 'x-request-id': 'healthz-req-001' },
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('x-request-id'), 'healthz-req-001');
    assert.equal(getRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await getRes.json(), { status: 'ok' });

    const headRes = await fetch(`${server.baseUrl}/api/v1/healthz`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('x-request-id')?.length, 36);
    assert.equal(await headRes.text(), '');

    assert.equal(initCalls, 0);
    assert.equal(stderr.length, 0);
  } finally {
    await server.close();
  }
});

test('readiness and protected routes fail closed with 503 and sanitized stage/code diagnostics on startup failure', async () => {
  const stderr: string[] = [];
  const log = createLogger({
    writeStdout: () => {},
    writeStderr: (line) => stderr.push(line),
  });

  const handler = createVercelApiHandler({
    initializeApp: async () => {
      throw Object.assign(
        new Error('Bearer secret-oidc-token rejected by https://broker.internal/prodx-db-broker'),
        { stage: 'broker_http', code: 'BROKER_HTTP_403' },
      );
    },
    logger: log,
  });

  const server = await startHandlerServer(handler);
  try {
    const readyRes = await fetch(`${server.baseUrl}/api/v1/readyz`, {
      headers: { 'x-request-id': 'readyz-fail-403' },
    });
    assert.equal(readyRes.status, 503);
    assert.equal(readyRes.headers.get('x-request-id'), 'readyz-fail-403');
    assert.equal(readyRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await readyRes.json(), {
      error: {
        code: 'NOT_READY',
        message: 'The service is not ready.',
        requestId: 'readyz-fail-403',
      },
    });

    const apiRes = await fetch(`${server.baseUrl}/api/v1/orders`);
    assert.equal(apiRes.status, 503);
    const apiBody = await apiRes.json() as { error: { code: string; requestId: string } };
    assert.equal(apiBody.error.code, 'NOT_READY');
    assert.equal(apiBody.error.requestId.length, 36);
    assert.equal(apiRes.headers.get('x-request-id'), apiBody.error.requestId);

    assert.equal(stderr.length, 2);
    const firstLog = JSON.parse(stderr[0]) as Record<string, unknown>;
    assert.equal(firstLog.event, 'serverless.startup_failed');
    assert.equal(firstLog.requestId, 'readyz-fail-403');
    assert.equal(firstLog.path, '/api/v1/readyz');
    assert.equal(firstLog.status, 503);
    assert.equal(firstLog.stage, 'broker_http');
    assert.equal(firstLog.code, 'BROKER_HTTP_403');
    assert.equal(stderr[0].includes('secret-oidc-token'), false);
    assert.equal(stderr[0].includes('broker.internal'), false);
  } finally {
    await server.close();
  }
});

test('concurrent cold starts share initialization, retry after failure, and cache after recovery', async () => {
  let attempts = 0;
  let releaseFirstAttempt: () => void = () => {};
  const firstAttemptGate = new Promise<void>((resolve) => {
    releaseFirstAttempt = resolve;
  });

  const initializeApp = createRetryableInitialization(async () => {
    attempts += 1;
    if (attempts === 1) {
      await firstAttemptGate;
      throw Object.assign(new Error('transient broker timeout'), {
        stage: 'broker_fetch',
        code: 'BROKER_FETCH_TIMEOUT',
      });
    }
    return {
      app: createApp({
        authenticateRequest: () => null,
        readinessCheck: async () => {},
      }),
    };
  });

  const stderr: string[] = [];
  const log = createLogger({
    writeStdout: () => {},
    writeStderr: (line) => stderr.push(line),
  });
  const handler = createVercelApiHandler({ initializeApp, logger: log });
  let receivedRequests = 0;
  const server = await startHandlerServer(handler, () => { receivedRequests += 1; });

  try {
    const req1 = fetch(`${server.baseUrl}/api/v1/readyz`);
    const req2 = fetch(`${server.baseUrl}/api/v1/readyz`);

    // Wait until both requests have reached the handler and joined one in-flight initialization.
    await waitForCondition(() => receivedRequests === 2 && attempts === 1, 'two requests to share one initialization attempt');
    assert.equal(attempts, 1);

    // Liveness still responds 200 while initialization is in flight.
    const liveDuringInit = await fetch(`${server.baseUrl}/api/v1/healthz`);
    assert.equal(liveDuringInit.status, 200);
    assert.deepEqual(await liveDuringInit.json(), { status: 'ok' });

    releaseFirstAttempt();
    const [res1, res2] = await Promise.all([req1, req2]);
    assert.equal(res1.status, 503);
    assert.equal(res2.status, 503);
    const [body1, body2] = await Promise.all([res1.json(), res2.json()]);
    assert.equal(body1.error.code, 'NOT_READY');
    assert.equal(body2.error.code, 'NOT_READY');
    assert.equal(attempts, 1);

    // Next request retries after failure and recovers cleanly.
    const recovered1 = await fetch(`${server.baseUrl}/api/v1/readyz`);
    assert.equal(recovered1.status, 200);
    assert.deepEqual(await recovered1.json(), { status: 'ready' });
    assert.equal(attempts, 2);

    // Warm request reuses the cached app without re-initializing.
    const recovered2 = await fetch(`${server.baseUrl}/api/v1/readyz`);
    assert.equal(recovered2.status, 200);
    assert.deepEqual(await recovered2.json(), { status: 'ready' });
    assert.equal(attempts, 2);

    // Protected route still enforces authentication after recovery.
    const unauth = await fetch(`${server.baseUrl}/api/v1/health`);
    assert.equal(unauth.status, 401);
    await unauth.arrayBuffer();
  } finally {
    releaseFirstAttempt();
    await server.close();
  }
});

test('tagStartupError preserves allowlisted network diagnostics and strips raw secrets', () => {
  const raw = Object.assign(new Error('oidc token eyJ.secret.value invalid'), {
    code: 'ECONNRESET',
    syscall: 'read',
    port: 443,
    hostname: 'oidc.internal',
  });
  const tagged = tagStartupError(raw, 'oidc_token', 'OIDC_TOKEN_FETCH_FAILED');
  assert.equal(tagged.stage, 'oidc_token');
  assert.equal(tagged.code, 'ECONNRESET');
  assert.equal(tagged.syscall, 'read');
  assert.equal(tagged.port, 443);
  assert.equal(tagged.message.includes('eyJ.secret.value'), false);
  assert.equal(tagged.message.includes('oidc.internal'), false);

  const plain = tagStartupError(new Error('raw error text'), 'oidc_token', 'OIDC_TOKEN_FETCH_FAILED');
  assert.equal(plain.stage, 'oidc_token');
  assert.equal(plain.code, 'OIDC_TOKEN_FETCH_FAILED');
});
