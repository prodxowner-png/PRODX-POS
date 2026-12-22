import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { CheckoutRequest } from '../../src/adapters/types';
import { createPostgresPool } from '../db/postgres';
import { assertDisposableTestDatabaseUrl } from '../db/test-database-guard';
import type { SqlQueryExecutor, TransactionalSqlExecutor } from '../db/transaction';
import { createTransactionalPostgresExecutor } from '../db/transaction';
import { createApp } from '../http/createApp';
import { registerPaymentWebhookRoute } from '../http/payment-webhook-route';
import { createCheckoutService } from '../transactions/checkout-service';
import { assertValidPaymentTransition, isValidPaymentTransition, PaymentTransitionError } from './provider';
import { getCurrencyMinorUnitExponent, parseMajorAmountToMinorUnits } from './currency';
import { signStripeWebhookPayload } from './stripe-webhook';

const WEBHOOK_SECRET = 'whsec_test_prodx_m2_stripe_signing_secret_0123456789';

const configuredUrl = process.env.DATABASE_URL?.trim();
const url = configuredUrl
  ? assertDisposableTestDatabaseUrl(configuredUrl, 'Stripe webhook PostgreSQL integration test')
  : undefined;

const startServer = async (app: ReturnType<typeof createApp>) => {
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const instance = app.listen(0, () => resolve(instance));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
};

/**
 * Wraps a PostgreSQL pool so every transaction executes under the real
 * least-privileged `prodx_app` runtime role (NOSUPERUSER, NOBYPASSRLS).
 */
const createProdxAppExecutor = (pool: Pool): TransactionalSqlExecutor => ({
  query: async <T extends QueryResultRow>(sql: string, parameters: readonly unknown[] = []) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE prodx_app');
      const result = await client.query<T>(sql, [...parameters]);
      await client.query('COMMIT');
      return { rows: result.rows };
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
      throw error;
    } finally {
      client.release();
    }
  },
  transaction: async <T>(work: (tx: SqlQueryExecutor) => Promise<T>): Promise<T> => {
    const client: PoolClient = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE prodx_app');
      const result = await work({
        query: async <R extends QueryResultRow>(sql: string, parameters: readonly unknown[] = []) => {
          const res = await client.query<R>(sql, [...parameters]);
          return { rows: res.rows };
        },
      });
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* preserve original error */ }
      throw error;
    } finally {
      client.release();
    }
  },
});

test('payment status transition validator permits a failed Stripe attempt to succeed on retry', () => {
  assert.equal(isValidPaymentTransition('failed', 'captured'), true);
  assert.equal(isValidPaymentTransition('failed', 'pending'), false);
  assert.equal(isValidPaymentTransition('captured', 'failed'), false);
});

test('payment status transition validator enforces valid 8-state transitions', () => {
  assert.equal(isValidPaymentTransition('pending', 'authorized'), true);
  assert.equal(isValidPaymentTransition('pending', 'captured'), true);
  assert.equal(isValidPaymentTransition('pending', 'failed'), true);
  assert.equal(isValidPaymentTransition('pending', 'cancelled'), true);
  assert.equal(isValidPaymentTransition('authorized', 'captured'), true);
  assert.equal(isValidPaymentTransition('captured', 'settled'), true);
  assert.equal(isValidPaymentTransition('captured', 'voided'), true);

  assert.equal(isValidPaymentTransition('captured', 'failed'), false);
  assert.equal(isValidPaymentTransition('captured', 'pending'), false);
  assert.equal(isValidPaymentTransition('settled', 'failed'), false);
  assert.equal(isValidPaymentTransition('failed', 'captured'), true);
  assert.equal(isValidPaymentTransition('cancelled', 'captured'), false);
  assert.equal(isValidPaymentTransition('voided', 'captured'), false);

  assert.throws(() => assertValidPaymentTransition('captured', 'failed'), PaymentTransitionError);
});

test('payment amount conversion uses each currency minor-unit exponent without floating-point arithmetic', () => {
  assert.equal(getCurrencyMinorUnitExponent('JPY'), 0);
  assert.equal(getCurrencyMinorUnitExponent('THB'), 2);
  assert.equal(getCurrencyMinorUnitExponent('BHD'), 3);
  assert.equal(getCurrencyMinorUnitExponent('US'), null);
  assert.equal(parseMajorAmountToMinorUnits('1000.00', 'JPY'), 1000n);
  assert.equal(parseMajorAmountToMinorUnits('1000.01', 'JPY'), null);
  assert.equal(parseMajorAmountToMinorUnits('1250.00', 'THB'), 125000n);
  assert.equal(parseMajorAmountToMinorUnits('12.34', 'BHD'), 12340n);
  assert.equal(parseMajorAmountToMinorUnits('not-an-amount', 'THB'), null);
});

test('POST /api/v1/webhooks/stripe fails closed with 503 when STRIPE_WEBHOOK_SECRET is missing and rejects invalid signatures before DB tx', async () => {
  let dbTouched = false;
  const untouchedDb: TransactionalSqlExecutor = {
    query: async () => { dbTouched = true; throw new Error('DB must not be touched'); },
    transaction: async () => { dbTouched = true; throw new Error('DB tx must not be opened'); },
  };

  // 1. Fail-closed 503 when secret is absent
  const savedEnvSecret = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  try {
    const appUnconfigured = createApp({
      authenticateRequest: () => null,
      configurePublicRoutes: (configuredApp) => registerPaymentWebhookRoute(configuredApp, untouchedDb, { webhookSecret: '' }),
    });
    const unconfiguredServer = await startServer(appUnconfigured);
    try {
      const res = await fetch(`${unconfiguredServer.baseUrl}/api/v1/webhooks/stripe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'evt_unconfigured', type: 'payment_intent.succeeded', data: { object: { id: 'pi_1' } } }),
      });
      assert.equal(res.status, 503);
      const body = await res.json() as { error: { code: string } };
      assert.equal(body.error.code, 'PAYMENT_WEBHOOK_NOT_CONFIGURED');
      assert.equal(dbTouched, false);
    } finally {
      await unconfiguredServer.close();
    }
  } finally {
    if (savedEnvSecret !== undefined) process.env.STRIPE_WEBHOOK_SECRET = savedEnvSecret;
  }

  // 2. Signature verification failures (missing, malformed, tampered raw bytes, expired)
  const fixedNow = 1_763_900_000;
  const app = createApp({
    authenticateRequest: () => null,
    configurePublicRoutes: (configuredApp) => registerPaymentWebhookRoute(configuredApp, untouchedDb, {
      webhookSecret: WEBHOOK_SECRET,
      nowSeconds: () => fixedNow,
    }),
  });
  const server = await startServer(app);
  try {
    const rawPayload = JSON.stringify({
      id: 'evt_sig_test_1',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_sig_test_1' } },
    });

    // Missing header -> 400
    const missingRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: rawPayload,
    });
    assert.equal(missingRes.status, 400);
    assert.equal(((await missingRes.json()) as { error: { code: string } }).error.code, 'WEBHOOK_SIGNATURE_MISSING');

    // Malformed header -> 400
    const malformedRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'not-a-valid-header' },
      body: rawPayload,
    });
    assert.equal(malformedRes.status, 400);
    assert.equal(((await malformedRes.json()) as { error: { code: string } }).error.code, 'WEBHOOK_SIGNATURE_MALFORMED');

    // Tampered raw bytes (extra whitespace changes raw bytes even though parsed JSON is identical) -> 401
    const sigForCompact = signStripeWebhookPayload(rawPayload, WEBHOOK_SECRET, fixedNow);
    const tamperedRawBody = ` ${rawPayload} `;
    const tamperedRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': sigForCompact },
      body: tamperedRawBody,
    });
    assert.equal(tamperedRes.status, 401);
    assert.equal(((await tamperedRes.json()) as { error: { code: string } }).error.code, 'WEBHOOK_SIGNATURE_INVALID');

    // Expired timestamp (> 300s old) -> 401
    const expiredSig = signStripeWebhookPayload(rawPayload, WEBHOOK_SECRET, fixedNow - 301);
    const expiredRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': expiredSig },
      body: rawPayload,
    });
    assert.equal(expiredRes.status, 401);
    assert.equal(((await expiredRes.json()) as { error: { code: string } }).error.code, 'WEBHOOK_SIGNATURE_EXPIRED');

    assert.equal(dbTouched, false, 'invalid webhooks must never open a database transaction');
  } finally {
    await server.close();
  }
});

test('PostgreSQL Stripe webhook route verifies signatures, deduplicates concurrent replays, blocks invalid regressions, and enforces tenant RLS under prodx_app', async (t) => {
  if (!url) {
    t.skip('DATABASE_URL not configured');
    return;
  }

  const pool = createPostgresPool({ connectionString: url, max: 10 });
  const adminDb = createTransactionalPostgresExecutor(pool);
  const appDb = createProdxAppExecutor(pool);
  t.after(async () => { await pool.end(); });

  const id = {
    org: randomUUID(), store: randomUUID(),
    foreignOrg: randomUUID(), foreignStore: randomUUID(),
    user: randomUUID(), register: randomUUID(), shift: randomUUID(),
    category: randomUUID(), product: randomUUID(),
    payment1: randomUUID(), payment2: randomUUID(), payment3: randomUUID(),
  };
  const suffix = id.org.replaceAll('-', '').slice(0, 12);

  await pool.query('INSERT INTO prodx_organizations(id,code,name) VALUES($1,$2,$3),($4,$5,$6)', [
    id.org, `wh-org-${suffix}`, 'Webhook Test Org',
    id.foreignOrg, `wh-foreign-org-${suffix}`, 'Foreign Webhook Org',
  ]);
  await pool.query(
    'INSERT INTO prodx_stores(id,organization_id,code,name,business_timezone) VALUES($1,$2,$3,$4,$5),($6,$7,$8,$9,$5)',
    [id.store, id.org, `wh-store-${suffix}`, 'Webhook Test Store', 'Asia/Bangkok',
      id.foreignStore, id.foreignOrg, `wh-foreign-store-${suffix}`, 'Foreign Webhook Store'],
  );
  await pool.query('INSERT INTO prodx_users(id,organization_id,username,display_name) VALUES($1,$2,$3,$4)', [
    id.user, id.org, `wh-user-${suffix}`, 'Webhook Cashier',
  ]);
  await pool.query('INSERT INTO prodx_store_memberships(organization_id,store_id,user_id) VALUES($1,$2,$3)', [id.org, id.store, id.user]);
  await pool.query('INSERT INTO prodx_registers(id,organization_id,store_id,code,name) VALUES($1,$2,$3,$4,$5)', [
    id.register, id.org, id.store, `WH-R-${suffix}`, 'Webhook Register',
  ]);
  await pool.query(
    "INSERT INTO prodx_shifts(id,organization_id,store_id,register_id,cashier_id,opening_float_amount,currency) VALUES($1,$2,$3,$4,$5,0,'THB')",
    [id.shift, id.org, id.store, id.register, id.user],
  );
  await pool.query('INSERT INTO prodx_categories(id,organization_id,store_id,name,slug) VALUES($1,$2,$3,$4,$5)', [
    id.category, id.org, id.store, 'Webhook Category', `wh-cat-${suffix}`,
  ]);
  await pool.query(
    "INSERT INTO prodx_products(id,organization_id,store_id,category_id,sku,barcode,name,price_amount,cost_price_amount,currency,tax_rate_bps,current_stock,reorder_point,unit_of_measure) VALUES($1,$2,$3,$4,$5,$5,'Webhook Fixture Product',15.00,5.00,'THB',0,20,1,'each')",
    [id.product, id.org, id.store, id.category, `WH-${suffix}`],
  );

  const makeCheckout = (key: string, paymentId: string): CheckoutRequest => ({
    idempotencyKey: key,
    storeId: id.store,
    registerId: id.register,
    cashierId: id.user,
    items: [{
      lineId: `line-${paymentId}`,
      product: {
        id: id.product, storeId: id.store, sku: `WH-${suffix}`, barcode: `WH-${suffix}`,
        name: 'Webhook Fixture Product', categoryId: id.category,
        price: { amountInCents: 1500, currency: 'THB' },
        costPrice: { amountInCents: 500, currency: 'THB' }, taxRateBps: 0,
        currentStock: 20, reorderPoint: 1, unitOfMeasure: 'each',
      },
      quantity: 1,
      unitPrice: { amountInCents: 1500, currency: 'THB' },
      discountBps: 0,
      lineSubtotal: { amountInCents: 1500, currency: 'THB' },
      lineTax: { amountInCents: 0, currency: 'THB' },
      lineTotal: { amountInCents: 1500, currency: 'THB' },
    }],
    totals: {
      grossSubtotal: { amountInCents: 1500, currency: 'THB' },
      itemDiscounts: { amountInCents: 0, currency: 'THB' },
      orderDiscount: { amountInCents: 0, currency: 'THB' },
      netSubtotal: { amountInCents: 1500, currency: 'THB' },
      totalTax: { amountInCents: 0, currency: 'THB' },
      grandTotal: { amountInCents: 1500, currency: 'THB' },
      totalItemsCount: 1,
    },
    payments: [{
      id: paymentId, method: 'cash', amount: { amountInCents: 1500, currency: 'THB' },
      tenderedCash: { amountInCents: 1500, currency: 'THB' },
      changeGiven: { amountInCents: 0, currency: 'THB' },
      timestamp: '2026-11-23T00:00:00.000Z',
    }],
  });

  const checkoutService = createCheckoutService(adminDb);
  const order1 = await checkoutService.checkout(makeCheckout(`wh-order-1-${suffix}`, id.payment1));
  const order2 = await checkoutService.checkout(makeCheckout(`wh-order-2-${suffix}`, id.payment2));
  const order3 = await checkoutService.checkout(makeCheckout(`wh-order-3-${suffix}`, id.payment3));

  const piRef1 = `pi_test_wh_1_${suffix}`;
  const piRef2 = `pi_test_wh_2_${suffix}`;
  const piRef3 = `pi_test_wh_3_${suffix}`;
  await pool.query(
    "UPDATE prodx_payments SET method='qr_digital', tendered_cash=NULL, change_given=NULL, status='authorized', provider='stripe', provider_reference=$1, captured_at=NULL WHERE id=$2 AND store_id=$3",
    [piRef1, id.payment1, id.store],
  );
  await pool.query(
    "UPDATE prodx_payments SET method='qr_digital', tendered_cash=NULL, change_given=NULL, status='pending', provider='stripe', provider_reference=$1, captured_at=NULL WHERE id=$2 AND store_id=$3",
    [piRef2, id.payment2, id.store],
  );
  await pool.query(
    "UPDATE prodx_payments SET method='qr_digital', tendered_cash=NULL, change_given=NULL, status='pending', provider='stripe', provider_reference=$1, captured_at=NULL WHERE id=$2 AND store_id=$3",
    [piRef3, id.payment3, id.store],
  );

  const app = createApp({
    authenticateRequest: () => null,
    configurePublicRoutes: (configuredApp) => registerPaymentWebhookRoute(configuredApp, appDb, {
      webhookSecret: WEBHOOK_SECRET,
    }),
  });
  const server = await startServer(app);
  try {
    // 0a. Underpaid payment_intent.succeeded (amount_received < prodx_payments.amount) -> 409 PAYMENT_WEBHOOK_AMOUNT_MISMATCH, status unchanged
    const underpaidEventId = `evt_test_underpaid_${suffix}`;
    const underpaidBody = JSON.stringify({
      id: underpaidEventId,
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: piRef1,
          amount: 1500,
          amount_received: 100,
          currency: 'thb',
          metadata: {
            organizationId: id.org,
            storeId: id.store,
            orderId: order1.order.id,
            paymentId: id.payment1,
          },
        },
      },
    });
    const underpaidRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(underpaidBody, WEBHOOK_SECRET) },
      body: underpaidBody,
    });
    assert.equal(underpaidRes.status, 409);
    assert.equal(((await underpaidRes.json()) as { error: { code: string } }).error.code, 'PAYMENT_WEBHOOK_AMOUNT_MISMATCH');
    assert.equal((await pool.query('SELECT status FROM prodx_payments WHERE id=$1', [id.payment1])).rows[0].status, 'authorized');
    assert.equal(
      (await pool.query('SELECT status FROM prodx_payment_webhook_events WHERE provider_event_id=$1', [underpaidEventId])).rows[0].status,
      'rejected',
    );

    // 0b. Currency mismatch (usd vs THB) -> 409 PAYMENT_WEBHOOK_CURRENCY_MISMATCH, status unchanged
    const currencyMismatchEventId = `evt_test_currency_${suffix}`;
    const currencyMismatchBody = JSON.stringify({
      id: currencyMismatchEventId,
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: piRef1,
          amount_received: 1500,
          currency: 'usd',
          metadata: {
            organizationId: id.org,
            storeId: id.store,
            orderId: order1.order.id,
            paymentId: id.payment1,
          },
        },
      },
    });
    const currencyMismatchRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(currencyMismatchBody, WEBHOOK_SECRET) },
      body: currencyMismatchBody,
    });
    assert.equal(currencyMismatchRes.status, 409);
    assert.equal(((await currencyMismatchRes.json()) as { error: { code: string } }).error.code, 'PAYMENT_WEBHOOK_CURRENCY_MISMATCH');
    assert.equal((await pool.query('SELECT status FROM prodx_payments WHERE id=$1', [id.payment1])).rows[0].status, 'authorized');
    assert.equal(
      (await pool.query('SELECT status FROM prodx_payment_webhook_events WHERE provider_event_id=$1', [currencyMismatchEventId])).rows[0].status,
      'rejected',
    );

    // 0c. Missing amount_received/amount on payment_intent.succeeded -> 409 PAYMENT_WEBHOOK_AMOUNT_MISMATCH, status unchanged
    const missingAmountEventId = `evt_test_missing_amount_${suffix}`;
    const missingAmountBody = JSON.stringify({
      id: missingAmountEventId,
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: piRef1,
          currency: 'thb',
          metadata: {
            organizationId: id.org,
            storeId: id.store,
            orderId: order1.order.id,
            paymentId: id.payment1,
          },
        },
      },
    });
    const missingAmountRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(missingAmountBody, WEBHOOK_SECRET) },
      body: missingAmountBody,
    });
    assert.equal(missingAmountRes.status, 409);
    assert.equal(((await missingAmountRes.json()) as { error: { code: string } }).error.code, 'PAYMENT_WEBHOOK_AMOUNT_MISMATCH');
    assert.equal((await pool.query('SELECT status FROM prodx_payments WHERE id=$1', [id.payment1])).rows[0].status, 'authorized');

    // 1. Concurrent duplicate signed webhook delivery with exact amount_received + currency -> exactly 1 transition & 1 audit event
    const eventId1 = `evt_test_succeeded_${suffix}`;
    const rawBody1 = JSON.stringify({
      id: eventId1,
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: piRef1,
          amount_received: 1500,
          currency: 'thb',
          metadata: {
            organizationId: id.org,
            storeId: id.store,
            orderId: order1.order.id,
            paymentId: id.payment1,
          },
        },
      },
    });
    const sig1 = signStripeWebhookPayload(rawBody1, WEBHOOK_SECRET);

    const [resA, resB] = await Promise.all([
      fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': sig1 },
        body: rawBody1,
      }),
      fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'stripe-signature': sig1 },
        body: rawBody1,
      }),
    ]);

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    const bodyA = await resA.json() as { received: boolean; duplicate: boolean };
    const bodyB = await resB.json() as { received: boolean; duplicate: boolean };
    assert.equal(bodyA.received, true);
    assert.equal(bodyB.received, true);
    assert.deepEqual([bodyA.duplicate, bodyB.duplicate].sort(), [false, true], 'exactly one concurrent delivery must win and the other must report duplicate: true');

    const payment1Row = (await pool.query(
      'SELECT status, provider, provider_reference, captured_at IS NOT NULL AS has_captured_at FROM prodx_payments WHERE id=$1 AND store_id=$2',
      [id.payment1, id.store],
    )).rows[0];
    assert.deepEqual(payment1Row, { status: 'captured', provider: 'stripe', provider_reference: piRef1, has_captured_at: true });

    const attemptCount = (await pool.query(
      'SELECT count(*)::int AS count FROM prodx_payment_attempts WHERE store_id=$1 AND payment_id=$2',
      [id.store, id.payment1],
    )).rows[0].count;
    assert.equal(attemptCount, 1, 'concurrent duplicate webhook must insert exactly 1 payment attempt');

    const auditCount = (await pool.query(
      "SELECT count(*)::int AS count FROM prodx_audit_log WHERE store_id=$1 AND action='payment_webhook_transition' AND details->>'providerEventId'=$2",
      [id.store, eventId1],
    )).rows[0].count;
    assert.equal(auditCount, 1, 'concurrent duplicate webhook must insert exactly 1 audit log entry');
    // Reusing a signed provider event ID with a different payload must be a conflict.
    const changedPayloadBody = JSON.stringify({
      id: eventId1,
      type: 'payment_intent.succeeded',
      data: { object: {
        id: piRef1, amount_received: 1499, currency: 'thb',
        metadata: { organizationId: id.org, storeId: id.store, orderId: order1.order.id, paymentId: id.payment1 },
      } },
    });
    const changedPayloadSignature = signStripeWebhookPayload(changedPayloadBody, WEBHOOK_SECRET);
    const [collisionA, collisionB] = await Promise.all([
      fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': changedPayloadSignature }, body: changedPayloadBody,
      }),
      fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': changedPayloadSignature }, body: changedPayloadBody,
      }),
    ]);
    for (const collision of [collisionA, collisionB]) {
      assert.equal(collision.status, 409);
      assert.equal(((await collision.json()) as { error: { code: string } }).error.code, 'PAYMENT_WEBHOOK_EVENT_IDENTITY_CONFLICT');
    }

    const changedTypeAndReferenceBody = JSON.stringify({
      id: eventId1,
      type: 'payment_intent.payment_failed',
      data: { object: { id: piRef2, last_payment_error: { code: 'card_declined', message: 'Conflicting event identity' } } },
    });
    const changedTypeAndReferenceRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(changedTypeAndReferenceBody, WEBHOOK_SECRET) },
      body: changedTypeAndReferenceBody,
    });
    assert.equal(changedTypeAndReferenceRes.status, 409);
    assert.equal(((await changedTypeAndReferenceRes.json()) as { error: { code: string } }).error.code, 'PAYMENT_WEBHOOK_EVENT_IDENTITY_CONFLICT');

    const integrityEvidence = await pool.query(
      `SELECT organization_id, store_id, stored_event_type, incoming_event_type,
              stored_payload_sha256 <> incoming_payload_sha256 AS payload_changed,
              stored_provider_reference, incoming_provider_reference
         FROM public.prodx_payment_webhook_integrity_events
        WHERE provider = 'stripe' AND provider_event_id = $1
        ORDER BY detected_at, id`,
      [eventId1],
    );
    assert.equal(integrityEvidence.rows.length, 2, 'retries of the same conflicting payload must be idempotently recorded once');
    const integrityEventRowId = (await pool.query<{ id: string }>(
      `SELECT id FROM public.prodx_payment_webhook_integrity_events
        WHERE provider = 'stripe' AND provider_event_id = $1
        ORDER BY detected_at, id LIMIT 1`,
      [eventId1],
    )).rows[0].id;
    await assert.rejects(
      pool.query(
        'UPDATE public.prodx_payment_webhook_integrity_events SET incoming_event_type = $2 WHERE id = $1',
        [integrityEventRowId, 'tampered'],
      ),
      (err: { code?: string; message?: string }) => err.code === '42501' && /append-only/i.test(err.message ?? ''),
    );
    await assert.rejects(
      pool.query('DELETE FROM public.prodx_payment_webhook_integrity_events WHERE id = $1', [integrityEventRowId]),
      (err: { code?: string; message?: string }) => err.code === '42501' && /append-only/i.test(err.message ?? ''),
    );
    await assert.rejects(
      pool.query('TRUNCATE public.prodx_payment_webhook_integrity_events'),
      (err: { code?: string; message?: string }) => err.code === '42501' && /append-only/i.test(err.message ?? ''),
    );

    assert.ok(integrityEvidence.rows.every((row: { payload_changed: boolean; organization_id: string; store_id: string }) =>
      row.payload_changed && row.organization_id === id.org && row.store_id === id.store));
    assert.ok(integrityEvidence.rows.some((row: { stored_provider_reference: string; incoming_provider_reference: string }) =>
      row.stored_provider_reference === piRef1 && row.incoming_provider_reference === piRef2));

    assert.equal((await pool.query('SELECT status FROM public.prodx_payments WHERE id = $1', [id.payment1])).rows[0].status, 'captured');
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM public.prodx_payment_attempts WHERE payment_id = $1', [id.payment1])).rows[0].count, 1);
    assert.equal((await pool.query(
      "SELECT count(*)::int AS count FROM public.prodx_audit_log WHERE store_id=$1 AND action='payment_webhook_transition' AND details->>'providerEventId'=$2",
      [id.store, eventId1],
    )).rows[0].count, 1, 'identity collisions must not create additional financial audit effects');


    // 2. A retryable PaymentIntent may fail once and later succeed using the same provider reference.
    const retryFailureEventId = `evt_test_retry_failed_${suffix}`;
    const retryFailureBody = JSON.stringify({
      id: retryFailureEventId,
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: piRef3,
          last_payment_error: { code: 'card_declined', message: 'First attempt declined' },
          metadata: {
            organizationId: id.org,
            storeId: id.store,
            orderId: order3.order.id,
            paymentId: id.payment3,
          },
        },
      },
    });
    const retryFailureRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(retryFailureBody, WEBHOOK_SECRET) },
      body: retryFailureBody,
    });
    assert.equal(retryFailureRes.status, 200);
    assert.equal((await pool.query('SELECT status FROM prodx_payments WHERE id=$1', [id.payment3])).rows[0].status, 'failed');

    const retrySuccessEventId = `evt_test_retry_succeeded_${suffix}`;
    const retrySuccessBody = JSON.stringify({
      id: retrySuccessEventId,
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: piRef3,
          amount_received: 1500,
          currency: 'thb',
          metadata: {
            organizationId: id.org,
            storeId: id.store,
            orderId: order3.order.id,
            paymentId: id.payment3,
          },
        },
      },
    });
    const retrySuccessRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(retrySuccessBody, WEBHOOK_SECRET) },
      body: retrySuccessBody,
    });
    assert.equal(retrySuccessRes.status, 200);
    assert.equal((await pool.query('SELECT status FROM prodx_payments WHERE id=$1', [id.payment3])).rows[0].status, 'captured');
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM prodx_payment_attempts WHERE payment_id=$1', [id.payment3])).rows[0].count, 2);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM prodx_audit_log WHERE store_id=$1 AND action='payment_webhook_transition' AND details->>'providerEventId' = ANY($2::text[])", [id.store, [retryFailureEventId, retrySuccessEventId]])).rows[0].count, 2);
    assert.deepEqual(
      (await pool.query('SELECT status FROM prodx_payment_webhook_events WHERE provider_event_id = ANY($1::text[]) ORDER BY provider_event_id', [[retryFailureEventId, retrySuccessEventId]])).rows.map((row: { status: string }) => row.status),
      ['processed', 'processed'],
    );

    // 3. Invalid regression (captured -> failed) must be rejected with 409 and preserve captured state
    const regressionEventId = `evt_test_regress_${suffix}`;
    const regressionBody = JSON.stringify({
      id: regressionEventId,
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: piRef1,
          last_payment_error: { code: 'card_declined', message: 'Late failure event' },
        },
      },
    });
    const regressionRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(regressionBody, WEBHOOK_SECRET) },
      body: regressionBody,
    });
    assert.equal(regressionRes.status, 409);
    assert.equal(((await regressionRes.json()) as { error: { code: string } }).error.code, 'PAYMENT_LIFECYCLE_CONFLICT');
    const payment1AfterRegression = (await pool.query('SELECT status FROM prodx_payments WHERE id=$1', [id.payment1])).rows[0];
    assert.equal(payment1AfterRegression.status, 'captured', 'captured payment must not regress to failed');

    // 4. Cross-tenant metadata mismatch must fail closed with 409 without mutating payment2
    const crossTenantEventId = `evt_test_cross_tenant_${suffix}`;
    const crossTenantBody = JSON.stringify({
      id: crossTenantEventId,
      type: 'payment_intent.canceled',
      data: {
        object: {
          id: piRef2,
          cancellation_reason: 'abandoned',
          metadata: {
            organizationId: id.foreignOrg,
            storeId: id.foreignStore,
          },
        },
      },
    });
    const crossTenantRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(crossTenantBody, WEBHOOK_SECRET) },
      body: crossTenantBody,
    });
    assert.equal(crossTenantRes.status, 409);
    assert.equal(((await crossTenantRes.json()) as { error: { code: string } }).error.code, 'PAYMENT_WEBHOOK_TENANT_MISMATCH');
    const payment2AfterCrossTenant = (await pool.query('SELECT status FROM prodx_payments WHERE id=$1', [id.payment2])).rows[0];
    assert.equal(payment2AfterCrossTenant.status, 'pending', 'cross-tenant webhook must not mutate payment');

    // 5. Valid payment_intent.canceled transitions pending -> cancelled
    const cancelEventId = `evt_test_cancel_${suffix}`;
    const cancelBody = JSON.stringify({
      id: cancelEventId,
      type: 'payment_intent.canceled',
      data: {
        object: {
          id: piRef2,
          cancellation_reason: 'requested_by_customer',
          metadata: { organizationId: id.org, storeId: id.store, orderId: order2.order.id, paymentId: id.payment2 },
        },
      },
    });
    const cancelRes = await fetch(`${server.baseUrl}/api/v1/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': signStripeWebhookPayload(cancelBody, WEBHOOK_SECRET) },
      body: cancelBody,
    });
    assert.equal(cancelRes.status, 200);
    const payment2AfterCancel = (await pool.query('SELECT status, failure_reason FROM prodx_payments WHERE id=$1', [id.payment2])).rows[0];
    assert.deepEqual(payment2AfterCancel, { status: 'cancelled', failure_reason: 'requested_by_customer' });

    // 6. Verify FORCE RLS & cross-tenant isolation + no-DELETE + SECURITY DEFINER / trigger catalog metadata
    const rlsMeta = (await pool.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity
         FROM pg_class
        WHERE oid IN (
          'public.prodx_payment_webhook_events'::regclass,
          'public.prodx_payment_webhook_integrity_events'::regclass,
          'public.prodx_supervisor_authorizations'::regclass
        )
        ORDER BY relname`,
    )).rows;
    assert.deepEqual(rlsMeta, [
      { relname: 'prodx_payment_webhook_events', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'prodx_payment_webhook_integrity_events', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'prodx_supervisor_authorizations', relrowsecurity: true, relforcerowsecurity: true },
    ]);

    const procMeta = (await pool.query(
      `SELECT proname, prosecdef
         FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace
          AND proname IN (
            'prodx_payment_webhook_record_event',
            'prodx_payment_webhook_resolve_target',
            'prodx_payment_webhook_update_status',
            'prodx_payment_webhook_events_before_update_guard',
            'prodx_payment_webhook_integrity_events_reject_mutation'
          )
        ORDER BY proname`,
    )).rows;
    assert.deepEqual(procMeta, [
      { proname: 'prodx_payment_webhook_events_before_update_guard', prosecdef: false },
      { proname: 'prodx_payment_webhook_integrity_events_reject_mutation', prosecdef: false },
      { proname: 'prodx_payment_webhook_record_event', prosecdef: false },
      { proname: 'prodx_payment_webhook_resolve_target', prosecdef: true },
      { proname: 'prodx_payment_webhook_update_status', prosecdef: true },
    ]);

    const triggerMeta = (await pool.query(
      `SELECT tgname, tgenabled
         FROM pg_trigger
        WHERE tgrelid = 'public.prodx_payment_webhook_events'::regclass
          AND NOT tgisinternal
        ORDER BY tgname`,
    )).rows;
    assert.deepEqual(triggerMeta, [
      { tgname: 'prodx_payment_webhook_events_no_delete_guard', tgenabled: 'O' },
      { tgname: 'prodx_payment_webhook_events_update_guard', tgenabled: 'O' },
    ]);
    const integrityTriggerMeta = (await pool.query(
      `SELECT tgname, tgenabled
         FROM pg_trigger
        WHERE tgrelid = 'public.prodx_payment_webhook_integrity_events'::regclass
          AND NOT tgisinternal
        ORDER BY tgname`,
    )).rows;
    assert.deepEqual(integrityTriggerMeta, [
      { tgname: 'prodx_payment_webhook_integrity_events_immutable_guard', tgenabled: 'A' },
      { tgname: 'prodx_payment_webhook_integrity_events_no_truncate_guard', tgenabled: 'A' },
    ]);


    const foreignVisibility = await appDb.transaction(async (tx) => {
      await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.foreignOrg, id.foreignStore]);
      return (await tx.query('SELECT id FROM public.prodx_payment_webhook_events WHERE provider_event_id = $1', [eventId1])).rows;
    });
    assert.equal(foreignVisibility.length, 0, 'foreign tenant must not see webhook events belonging to another tenant');

    const deletePriv = (await pool.query(
      "SELECT has_table_privilege('prodx_app', 'public.prodx_payment_webhook_events', 'DELETE') AS can_delete",
    )).rows[0];
    assert.equal(deletePriv.can_delete, false, 'prodx_app must not have DELETE privilege on prodx_payment_webhook_events');
    const integrityPrivileges = (await pool.query(
      `SELECT
         has_table_privilege('prodx_app', 'public.prodx_payment_webhook_integrity_events', 'SELECT') AS can_select,
         has_table_privilege('prodx_app', 'public.prodx_payment_webhook_integrity_events', 'INSERT') AS can_insert,
         has_table_privilege('prodx_app', 'public.prodx_payment_webhook_integrity_events', 'UPDATE') AS can_update,
         has_table_privilege('prodx_app', 'public.prodx_payment_webhook_integrity_events', 'DELETE') AS can_delete,
         CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
           THEN has_table_privilege('anon', 'public.prodx_payment_webhook_integrity_events', 'SELECT')
           ELSE FALSE END AS anon_can_select,
         CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
           THEN has_table_privilege('authenticated', 'public.prodx_payment_webhook_integrity_events', 'SELECT')
           ELSE FALSE END AS authenticated_can_select,
         CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
           THEN has_table_privilege('service_role', 'public.prodx_payment_webhook_integrity_events', 'SELECT')
           ELSE FALSE END AS service_role_can_select,
         has_function_privilege('prodx_app', 'prodx_webhook_internal.prodx_payment_webhook_record_event_v2(text,text,text,text,text)', 'EXECUTE') AS can_record,
         CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
           THEN has_function_privilege('anon', 'prodx_webhook_internal.prodx_payment_webhook_record_event_v2(text,text,text,text,text)', 'EXECUTE')
           ELSE FALSE END AS anon_can_record,
         CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
           THEN has_function_privilege('authenticated', 'prodx_webhook_internal.prodx_payment_webhook_record_event_v2(text,text,text,text,text)', 'EXECUTE')
           ELSE FALSE END AS authenticated_can_record`,
    )).rows[0];
    assert.deepEqual(integrityPrivileges, {
      can_select: false, can_insert: false, can_update: false, can_delete: false,
      anon_can_select: false, authenticated_can_select: false, service_role_can_select: false,
      can_record: true, anon_can_record: false, authenticated_can_record: false,
    });
    const writerRoleMeta = (await pool.query(
      `SELECT r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolcanlogin, r.rolinherit, r.rolreplication, r.rolbypassrls,
              has_schema_privilege(r.rolname, 'public', 'USAGE') AS can_use_public,
              has_schema_privilege(r.rolname, 'prodx_webhook_internal', 'CREATE') AS can_create_internal,
              has_schema_privilege(r.rolname, 'prodx_webhook_internal', 'USAGE') AS can_use_internal,
              NOT EXISTS (SELECT 1 FROM pg_authid a WHERE a.rolname = r.rolname AND a.rolpassword IS NOT NULL) AS password_is_null,
              (SELECT count(*)::int FROM pg_auth_members m WHERE m.roleid = r.oid OR m.member = r.oid) AS membership_count
         FROM pg_roles r
        WHERE r.rolname = 'prodx_webhook_integrity_writer'`,
    )).rows[0];
    assert.deepEqual(writerRoleMeta, {
      rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolcanlogin: false, rolinherit: false, rolreplication: false, rolbypassrls: false, can_use_public: true, can_create_internal: false, can_use_internal: true, password_is_null: true, membership_count: 0,
    });

    const writerPrivileges = (await pool.query(
      `SELECT
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'SELECT') AS can_read_inbox,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'INSERT') AS can_insert_inbox,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'UPDATE') AS can_update_inbox,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_events', 'DELETE') AS can_delete_inbox,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'INSERT') AS can_append_integrity,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'SELECT') AS can_read_integrity,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'UPDATE') AS can_update_integrity,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'DELETE') AS can_delete_integrity,
         has_table_privilege('prodx_webhook_integrity_writer', 'public.prodx_payment_webhook_integrity_events', 'TRUNCATE') AS can_truncate_integrity`,
    )).rows[0];
    assert.deepEqual(writerPrivileges, {
      can_read_inbox: true, can_insert_inbox: true, can_update_inbox: false, can_delete_inbox: false,
      can_append_integrity: true, can_read_integrity: false, can_update_integrity: false,
      can_delete_integrity: false, can_truncate_integrity: false,
    });

    const writerPolicyMeta = (await pool.query(
      `SELECT tablename, policyname, qual, with_check
         FROM pg_policies
        WHERE schemaname = 'public'
          AND 'prodx_webhook_integrity_writer'::name = ANY(roles)
        ORDER BY tablename, policyname`,
    )).rows;
    assert.equal(writerPolicyMeta.length, 3);
    assert.ok(writerPolicyMeta.every((policy: { qual: string | null; with_check: string | null }) =>
      !/^(true|\(true\))$/i.test(policy.qual?.trim() ?? '') &&
      !/^(true|\(true\))$/i.test(policy.with_check?.trim() ?? '')));
    const v2Owner = (await pool.query(
      `SELECT r.rolname, p.prosecdef
         FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
        WHERE p.pronamespace = 'prodx_webhook_internal'::regnamespace
          AND p.proname = 'prodx_payment_webhook_record_event_v2'`,
    )).rows[0];
    assert.deepEqual(v2Owner, { rolname: 'prodx_webhook_integrity_writer', prosecdef: true });



    // 7. Adversarial tests under real prodx_app role for prodx_payment_webhook_update_status() and BEFORE UPDATE trigger
    const validSha = 'a'.repeat(64);
    const advReceivedForPi1 = (await appDb.query<{ event_row_id: string; inserted: boolean }>(
      'SELECT event_row_id, inserted FROM public.prodx_payment_webhook_record_event($1, $2, $3, $4, $5)',
      ['stripe', `evt_adv_pi1_${suffix}`, 'payment_intent.succeeded', validSha, piRef1],
    )).rows[0];
    assert.equal(advReceivedForPi1.inserted, true);

    // 6a. Missing tenant session context (app.organization_id / app.store_id unset) must be rejected (42501)
    await assert.rejects(
      appDb.query(
        `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, $4, 'missing_context')`,
        [advReceivedForPi1.event_row_id, id.org, id.store, id.payment1],
      ),
      (err: { code?: string; message?: string }) => err.code === '42501' && /outside the authenticated tenant context/i.test(err.message ?? ''),
    );

    // 6b. Cross-tenant session context passing Tenant A's IDs must be rejected (42501)
    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.foreignOrg, id.foreignStore]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, $4, 'cross_tenant_target')`,
          [advReceivedForPi1.event_row_id, id.org, id.store, id.payment1],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /outside the authenticated tenant context/i.test(err.message ?? ''),
    );

    // 6c. Cross-tenant hijack of an unattributed 'received' event whose provider_reference resolves to Tenant A's payment must be rejected (42501)
    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.foreignOrg, id.foreignStore]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, NULL, 'cross_tenant_hijack')`,
          [advReceivedForPi1.event_row_id, id.foreignOrg, id.foreignStore],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /ownership mismatch for provider_reference/i.test(err.message ?? ''),
    );

    // 6d. Unattributed 'ignored' suppression of an event whose provider_reference resolves to Tenant A's payment must be rejected (42501)
    await assert.rejects(
      appDb.query(
        `SELECT public.prodx_payment_webhook_update_status($1, 'ignored', NULL, NULL, NULL, 'suppress_tenant_event')`,
        [advReceivedForPi1.event_row_id],
      ),
      (err: { code?: string; message?: string }) => err.code === '42501' && /ownership mismatch for provider_reference/i.test(err.message ?? ''),
    );

    // 6e. Cross-tenant payment_id mismatch on an event without provider_reference must be rejected (42501)
    const advNoRefEvent = (await appDb.query<{ event_row_id: string; inserted: boolean }>(
      'SELECT event_row_id, inserted FROM public.prodx_payment_webhook_record_event($1, $2, $3, $4, NULL)',
      ['stripe', `evt_adv_noref_${suffix}`, 'payment_intent.succeeded', validSha],
    )).rows[0];
    assert.equal(advNoRefEvent.inserted, true);

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.foreignOrg, id.foreignStore]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, $4, 'cross_tenant_payment')`,
          [advNoRefEvent.event_row_id, id.foreignOrg, id.foreignStore, id.payment1],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /payment does not belong to the target tenant store/i.test(err.message ?? ''),
    );

    // 6f. Valid one-way transition ('received' -> 'rejected') under owning tenant context succeeds once
    await appDb.transaction(async (tx) => {
      await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
      await tx.query(
        `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, $4, 'legitimate_rejection')`,
        [advReceivedForPi1.event_row_id, id.org, id.store, id.payment1],
      );
    });

    const advAfterReject = (await pool.query(
      'SELECT status, organization_id, store_id, payment_id, failure_reason FROM public.prodx_payment_webhook_events WHERE id = $1',
      [advReceivedForPi1.event_row_id],
    )).rows[0];
    assert.deepEqual(advAfterReject, {
      status: 'rejected',
      organization_id: id.org,
      store_id: id.store,
      payment_id: id.payment1,
      failure_reason: 'legitimate_rejection',
    });

    // 6g. Terminal-state rewrites (rejected -> processed, processed -> rejected, processed -> ignored, processed -> received)
    //     must be rejected both via prodx_payment_webhook_update_status() AND via direct UPDATE as prodx_app
    const processedEventRowId = (await pool.query<{ id: string }>(
      'SELECT id FROM public.prodx_payment_webhook_events WHERE provider_event_id = $1',
      [eventId1],
    )).rows[0].id;

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'processed', $2, $3, $4, NULL)`,
          [advReceivedForPi1.event_row_id, id.org, id.store, id.payment1],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /terminal status rejected/i.test(err.message ?? ''),
    );

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, $4, 'rewrite_processed')`,
          [processedEventRowId, id.org, id.store, id.payment1],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /terminal status processed/i.test(err.message ?? ''),
    );

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'received', $2, $3, $4, NULL)`,
          [processedEventRowId, id.org, id.store, id.payment1],
        );
      }),
      (err: { code?: string }) => err.code === '22023',
    );

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
        await tx.query(
          `UPDATE public.prodx_payment_webhook_events SET status = 'rejected', failure_reason = 'direct_tamper' WHERE id = $1`,
          [processedEventRowId],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /terminal status processed cannot be rewritten/i.test(err.message ?? ''),
    );

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
        await tx.query(
          `UPDATE public.prodx_payment_webhook_events SET status = 'received' WHERE id = $1`,
          [processedEventRowId],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /terminal status processed cannot be rewritten/i.test(err.message ?? ''),
    );

    // 6h. Tenant and payment attribution overwrite (and envelope mutation) must be rejected (42501)
    //     even on a 'received' row that already has tenant attribution bound
    const preAttributedEvent = (await pool.query<{ id: string }>(
      `INSERT INTO public.prodx_payment_webhook_events (
         provider, provider_event_id, event_type, payload_sha256,
         organization_id, store_id, payment_id, provider_reference, status
       )
       VALUES ('stripe', $1, 'payment_intent.succeeded', $2, $3, $4, $5, $6, 'received')
       RETURNING id`,
      [`evt_adv_preattr_${suffix}`, validSha, id.org, id.store, id.payment1, piRef1],
    )).rows[0];

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.foreignOrg, id.foreignStore]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, $4, 'overwrite_tenant')`,
          [preAttributedEvent.id, id.foreignOrg, id.foreignStore, id.payment2],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /attribution cannot be overwritten/i.test(err.message ?? ''),
    );

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
        await tx.query(
          `SELECT public.prodx_payment_webhook_update_status($1, 'rejected', $2, $3, $4, 'overwrite_payment')`,
          [preAttributedEvent.id, id.org, id.store, id.payment2],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /attribution cannot be overwritten/i.test(err.message ?? ''),
    );

    await assert.rejects(
      pool.query(
        `UPDATE public.prodx_payment_webhook_events
            SET organization_id = $2, store_id = $3, status = 'rejected'
          WHERE id = $1`,
        [preAttributedEvent.id, id.foreignOrg, id.foreignStore],
      ),
      (err: { code?: string; message?: string }) => err.code === '42501' && /attribution cannot be overwritten/i.test(err.message ?? ''),
    );

    await assert.rejects(
      appDb.transaction(async (tx) => {
        await tx.query("SELECT set_config('app.organization_id', $1, true), set_config('app.store_id', $2, true)", [id.org, id.store]);
        await tx.query(
          `UPDATE public.prodx_payment_webhook_events
              SET payload_sha256 = $2, status = 'rejected'
            WHERE id = $1`,
          [preAttributedEvent.id, 'b'.repeat(64)],
        );
      }),
      (err: { code?: string; message?: string }) => err.code === '42501' && /envelope fields are immutable/i.test(err.message ?? ''),
    );
  } finally {
    await server.close();
  }
});
