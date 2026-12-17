import type { SyncBatch, QueueSale } from "./contracts";
import { canonicalize, sha256Hex, assertSaleShape, isUuid } from "./canonical";
import { authenticate, authenticateTenantOperator, authenticateRecoveryOperator, verifyTerminalCertificate } from "./auth";
import { commitSale, PermanentDataError } from "./postgres";
import { recordFailedSequence, recordQuarantinedFailure, resolveFailedSequence, readTerminalFailureHistoryPage } from "./terminal-recovery";
import { resolveQuarantinedSequence } from "./quarantine-recovery";
import { verifySalePrices, signCatalogSnapshot, signCatalogPriceProofs } from "./catalog-crypto";
import { catalogSigningKey } from "./secrets";
export { IdempotencyGate } from "./idempotency-do";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const MAX_BODY_BYTES = 1_000_000;
class PayloadTooLargeError extends Error {}

async function readBoundedBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new PayloadTooLargeError("PAYLOAD_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function getDoName(tenantId: string, terminalId: string): string {
  // One shard per tenant + terminal: one RPC for the complete 10-50 sale batch.
  return `${tenantId}:${terminalId}`;
}

async function handleSync(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = await authenticate(request, env);
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    if (!/^\d+$/.test(contentLengthHeader)) return json({ error: "INVALID_CONTENT_LENGTH" }, 400);
    if (Number(contentLengthHeader) > MAX_BODY_BYTES) return json({ error: "PAYLOAD_TOO_LARGE" }, 413);
  }

  let raw: string;
  try {
    raw = await readBoundedBody(request);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return json({ error: "PAYLOAD_TOO_LARGE" }, 413);
    throw error;
  }

  let batch: SyncBatch;
  try {
    batch = JSON.parse(raw) as SyncBatch;
  } catch {
    return json({ error: "INVALID_JSON" }, 400);
  }

  if (!batch || typeof batch.batch_id !== "string" ||
      !Array.isArray(batch.sales) || batch.sales.length < 10 || batch.sales.length > 50) {
    return json({ error: "BATCH_MUST_CONTAIN_10_TO_50_SALES" }, 400);
  }

  const failureLookup = batch.sales.flatMap((sale) => {
    const sequence = sale?.terminal_seq_no;
    if (!Number.isSafeInteger(sequence) || sequence < 1) return [];
    const key = typeof sale.idempotency_key === "string" &&
      sale.idempotency_key.length >= 16 && sale.idempotency_key.length <= 200
      ? sale.idempotency_key : undefined;
    return [{ idempotency_key: key, terminal_seq_no: sequence }];
  });
  const originCheckpoint = await verifyTerminalCertificate(request,env,auth,failureLookup);
  const edgeReceivedAt = new Date().toISOString();
  const prepared = [];
  try {
    // Validate and hash the entire batch before the single DO RPC.
    for (const sale of batch.sales) {
      assertSaleShape(sale);
      if (new TextEncoder().encode(JSON.stringify(sale)).byteLength > 100_000) {
        return json({ batch_id: batch.batch_id, error: "SALE_EXCEEDS_QUEUE_MESSAGE_BUDGET",
          idempotency_key: sale.idempotency_key }, 413);
      }
      const { payload_hash: claimedHash, ...payload } = sale;
      const canonicalPayload = canonicalize({
        tenant_id: auth.tenantId,
        terminal_id: auth.terminalId,
        sale: payload
      });
      const actualHash = await sha256Hex(canonicalPayload);
      if (actualHash !== claimedHash.toLowerCase()) {
        return json({
          batch_id: batch.batch_id,
          error: "PAYLOAD_HASH_MISMATCH",
          idempotency_key: sale.idempotency_key
        }, 422);
      }
      const originFailure = originCheckpoint.terminal_failures.find((failure) =>
        failure.idempotency_key === sale.idempotency_key ||
        failure.terminal_seq_no === sale.terminal_seq_no
      );
      if (originFailure && (originFailure.idempotency_key !== sale.idempotency_key ||
          originFailure.payload_hash !== actualHash ||
          originFailure.sale_id !== sale.sale_id ||
          originFailure.terminal_seq_no !== sale.terminal_seq_no)) {
        return json({batch_id:batch.batch_id,error:"TERMINAL_SEQUENCE_ALREADY_OWNED",
          idempotency_key:sale.idempotency_key},409);
      }
      const proofTime = originFailure ? Date.parse(originFailure.edge_received_at) : undefined;
      if (!(await verifySalePrices(sale, catalogSigningKey(env), proofTime))) {
        return json({ batch_id: batch.batch_id, error: "SIGNED_CATALOG_INVALID_OR_EXPIRED",
          idempotency_key: sale.idempotency_key }, 422);
      }
      prepared.push({
        sale,
        payloadHash: actualHash,
        edgeReceivedAt: originFailure?.edge_received_at ?? edgeReceivedAt,
        receiptId: originFailure?.receipt_id ?? crypto.randomUUID()
      });
    }

    const doName = getDoName(auth.tenantId, auth.terminalId);
    const stub = env.IDEMPOTENCY.get(env.IDEMPOTENCY.idFromName(doName));
    const results = await stub.submitBatch({
      tenantId: auth.tenantId,
      terminalId: auth.terminalId,
      storeId: originCheckpoint.store_id,
      doName,
      sales: prepared
    }, originCheckpoint);

    return json({
      batch_id: batch.batch_id,
      edge_received_at: edgeReceivedAt,
      accepted_count: results.results.filter((r) => r.status === "accepted").length,
      duplicate_count: results.results.filter((r) => r.status === "duplicate").length,
      committed_count: results.results.filter((r) => r.status === "committed").length,
      voided_count: results.results.filter((r) => r.status === "voided").length,
      has_sequence_gaps: results.sequence_gaps.length > 0,
      sequence_gaps: results.sequence_gaps,
      last_contiguous_seq_no: results.last_contiguous_seq_no,
      last_hlc: results.last_hlc,
      results: results.results
    }, 202);
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    const status = message === "IDEMPOTENCY_PAYLOAD_MISMATCH" ? 422 :
      message === "IDEMPOTENCY_PREVIOUSLY_FAILED" || message.startsWith("TERMINAL_") ? 409 :
      message.startsWith("INVALID_") ? 400 : 503;
    return json({ batch_id: batch.batch_id, error: message }, status);
  }

}

async function handleTerminalDiagnostics(request: Request, env: Env): Promise<Response> {
  const operator = await authenticateTenantOperator(request, env);
  const terminalId = new URL(request.url).searchParams.get("terminal_id");
  if (!terminalId || !isUuid(terminalId)) return json({ error: "INVALID_TERMINAL_ID" }, 400);
  const doName = getDoName(operator.tenantId, terminalId);
  const stub = env.IDEMPOTENCY.get(env.IDEMPOTENCY.idFromName(doName));
  return json({ tenant_id: operator.tenantId, terminal_id: terminalId,
    exported_at: new Date().toISOString(), ...(await stub.getDiagnostics(operator.tenantId, terminalId)) });
}

async function handleTerminalFailureHistory(request: Request, env: Env): Promise<Response> {
  const operator = await authenticateTenantOperator(request, env);
  const url = new URL(request.url);
  const terminalId = url.searchParams.get("terminal_id");
  const cursorRaw = url.searchParams.get("after_seq_no") ?? "0";
  const limitRaw = url.searchParams.get("limit") ?? "50";
  if (!terminalId || !isUuid(terminalId)) return json({ error: "INVALID_TERMINAL_ID" }, 400);
  if (!/^(0|[1-9][0-9]*)$/.test(cursorRaw) || !/^[1-9][0-9]*$/.test(limitRaw)) {
    return json({ error: "INVALID_TERMINAL_FAILURE_PAGE" }, 400);
  }
  const afterSeqNo = Number(cursorRaw);
  const limit = Number(limitRaw);
  if (!Number.isSafeInteger(afterSeqNo) || !Number.isSafeInteger(limit) || limit > 100) {
    return json({ error: "INVALID_TERMINAL_FAILURE_PAGE" }, 400);
  }
  const { Client } = await import("pg");
  const client = new Client({ connectionString: env.HYPERDRIVE_DIRECT.connectionString });
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)", [operator.tenantId]);
    const mapped = await client.query<{ store_id: string }>(
      `SELECT DISTINCT d.store_id::text AS store_id
         FROM terminal_devices d
         JOIN pos_stores st ON st.tenant_id=d.tenant_id AND st.id=d.store_id
        WHERE d.tenant_id=$1 AND d.terminal_id=$2`,
      [operator.tenantId,terminalId]
    );
    if (mapped.rowCount !== 1) {
      await client.query("ROLLBACK");
      return json({ error: "TERMINAL_NOT_FOUND" }, 404);
    }
    const page = await readTerminalFailureHistoryPage(client,operator.tenantId,terminalId,afterSeqNo,limit);
    await client.query("COMMIT");
    return json({
      tenant_id: operator.tenantId,
      terminal_id: terminalId,
      items: page.items,
      has_more: page.has_more,
      next_cursor: page.next_cursor
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("terminal_failure_history_unavailable", {
      terminal_id: terminalId,
      error_name: error instanceof Error ? error.name : "UNKNOWN"
    });
    return json({ error: "TERMINAL_FAILURE_HISTORY_UNAVAILABLE" }, 503);
  } finally {
    await client.end().catch(() => undefined);
  }
}

type OriginReceiptStatus = {
  status: "pending" | "queued" | "committed" | "voided" | "failed";
  receipt_id: string | null;
  payload_hash: string | null;
  failure_code?: string;
};

async function readOriginReceiptStatus(
  env: Env,
  tenantId: string,
  terminalId: string,
  idempotencyKey: string
): Promise<OriginReceiptStatus | null> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: env.HYPERDRIVE_DIRECT.connectionString });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)", [tenantId]);
    const result = await client.query<OriginReceiptStatus>(
      `WITH receipt_rows AS (
         SELECT CASE WHEN p.status='COMMITTED' THEN 'committed' ELSE 'pending' END AS status,
                p.receipt_id::text AS receipt_id,p.payload_hash,NULL::text AS failure_code,2 AS priority
           FROM pos_idempotency p
          WHERE p.tenant_id=$1 AND p.terminal_id=$2 AND p.idempotency_key=$3
         UNION ALL
         SELECT CASE
                  WHEN s.sale_id IS NOT NULL THEN 'committed'
                  WHEN r.disposition='VOID' THEN 'voided'
                  WHEN r.disposition='RETRY' AND rf.retry_failure_id IS NULL THEN 'queued'
                  ELSE 'failed'
                END AS status,
                f.receipt_id::text AS receipt_id,f.payload_hash,
                CASE
                  WHEN s.sale_id IS NOT NULL OR r.disposition='VOID' OR
                       (r.disposition='RETRY' AND rf.retry_failure_id IS NULL) THEN NULL
                  ELSE COALESCE(rf.failure_code,f.failure_code)
                END AS failure_code,
                1 AS priority
           FROM terminal_sequence_failures f
           LEFT JOIN LATERAL (
             SELECT r.resolution_id,r.disposition
               FROM terminal_sequence_resolutions r
               JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id
              WHERE r.failure_id=f.id
              ORDER BY o.generation DESC
              LIMIT 1
           ) r ON true
           LEFT JOIN LATERAL (
             SELECT retry_failure_id,failure_code
               FROM terminal_sequence_retry_failures
              WHERE failure_id=f.id AND resolution_id=r.resolution_id
              ORDER BY failed_at DESC,retry_failure_id DESC
              LIMIT 1
           ) rf ON true
           LEFT JOIN sales s
             ON s.tenant_id=f.tenant_id AND s.terminal_id=f.terminal_id
            AND s.terminal_seq_no=f.terminal_seq_no
          WHERE f.tenant_id=$1 AND f.terminal_id=$2 AND f.idempotency_key=$3
         UNION ALL
         SELECT CASE
                  WHEN qs.sale_id IS NOT NULL THEN 'committed'
                  WHEN qr.resolution_id IS NOT NULL THEN 'voided'
                  ELSE 'failed'
                END AS status,
                q.receipt_id::text AS receipt_id,q.payload_hash,
                CASE WHEN qs.sale_id IS NOT NULL OR qr.resolution_id IS NOT NULL
                     THEN NULL ELSE q.failure_code END AS failure_code,
                3 AS priority
           FROM terminal_sequence_quarantines q
           LEFT JOIN terminal_sequence_quarantine_resolutions qr
             ON qr.tenant_id=q.tenant_id AND qr.terminal_id=q.terminal_id
            AND qr.quarantine_id=q.quarantine_id
           LEFT JOIN sales qs
             ON qs.tenant_id=q.tenant_id AND qs.terminal_id=q.terminal_id
            AND qs.terminal_seq_no=q.terminal_seq_no
          WHERE q.tenant_id=$1 AND q.terminal_id=$2 AND q.idempotency_key=$3
       )
       SELECT status,receipt_id,payload_hash,failure_code
         FROM receipt_rows
        ORDER BY priority
        LIMIT 1`,
      [tenantId,terminalId,idempotencyKey]
    );
    await client.query("COMMIT");
    const row = result.rows[0];
    return row ? {
      status: row.status,
      receipt_id: row.receipt_id,
      payload_hash: row.payload_hash?.trim() ?? null,
      ...(row.failure_code ? { failure_code: row.failure_code } : {})
    } : null;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function handleReceiptStatus(request: Request, env: Env): Promise<Response> {
  const auth = await authenticate(request, env);
  const url = new URL(request.url);
  const key = url.searchParams.get("idempotency_key");
  if (!key || key.length < 16 || key.length > 200) {
    return json({ error: "INVALID_IDEMPOTENCY_KEY" }, 400);
  }
  const doName = getDoName(auth.tenantId, auth.terminalId);
  const stub = env.IDEMPOTENCY.get(env.IDEMPOTENCY.idFromName(doName));
  const result = await stub.getStatus(auth.tenantId, auth.terminalId, key);
  if (result.status !== "not_found") {
    if (result.status === "failed") return json(result, 409);
    return json(result, result.status === "committed" || result.status === "voided" ? 200 : 202);
  }

  // PostgreSQL is the permanent receipt authority. A recreated Durable Object
  // may have no local idempotency row even though the sale/failure is durable.
  try {
    const origin = await readOriginReceiptStatus(env,auth.tenantId,auth.terminalId,key);
    if (!origin) return json(result,404);
    if (origin.status === "failed") return json(origin,409);
    return json(origin,origin.status === "committed" || origin.status === "voided" ? 200 : 202);
  } catch (error) {
    console.error("origin_receipt_status_unavailable", {
      terminal_id: auth.terminalId,
      error_name: error instanceof Error ? error.name : "UNKNOWN"
    });
    return json({error:"ORIGIN_RECEIPT_STATUS_UNAVAILABLE"},503);
  }
}

async function handleTerminalSequenceRecovery(request: Request, env: Env): Promise<Response> {
  const operator = await authenticateRecoveryOperator(request,env);
  const url = new URL(request.url);
  const terminalId = url.searchParams.get("terminal_id");
  const seqRaw = url.searchParams.get("terminal_seq_no");
  if (!terminalId || !isUuid(terminalId) || !seqRaw || !/^[1-9][0-9]*$/.test(seqRaw)) {
    return json({error:"INVALID_TERMINAL_SEQUENCE_SCOPE"},400);
  }
  const terminalSeqNo = Number(seqRaw);
  if (!Number.isSafeInteger(terminalSeqNo)) return json({error:"INVALID_TERMINAL_SEQUENCE_SCOPE"},400);
  let body:unknown;
  try { body=JSON.parse(await readBoundedBody(request)); }
  catch (error) {
    if (error instanceof PayloadTooLargeError) return json({error:"PAYLOAD_TOO_LARGE"},413);
    return json({error:"INVALID_JSON"},400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({error:"INVALID_RECOVERY_BODY"},400);
  const record=body as Record<string,unknown>;
  const allowed=new Set(["action","request_id","reason"]);
  if (Object.keys(record).some((key)=>!allowed.has(key)) ||
      (record.action !== "RETRY" && record.action !== "VOID") ||
      typeof record.request_id !== "string" || !isUuid(record.request_id) ||
      typeof record.reason !== "string" || !record.reason.trim() || record.reason.trim().length > 1000) {
    return json({error:"INVALID_RECOVERY_BODY"},400);
  }
  let resolution;
  try {
    const recoveryInput = {
      tenantId:operator.tenantId,
      terminalId,
      terminalSeqNo,
      disposition:record.action,
      requestId:record.request_id,
      actorSubject:operator.subject,
      reason:record.reason
    } as const;
    try {
      resolution=await resolveFailedSequence(env,recoveryInput);
    } catch (error) {
      if (record.action !== "VOID" ||
          !(error instanceof Error) ||
          error.message !== "TERMINAL_SEQUENCE_FAILURE_NOT_FOUND") throw error;
      resolution=await resolveQuarantinedSequence(env,{
        tenantId:operator.tenantId,terminalId,terminalSeqNo,requestId:record.request_id,
        actorSubject:operator.subject,reason:record.reason
      });
    }
  } catch (error) {
    const rawCode = error instanceof Error ? error.message : "";
    const isAllowlisted = /^(TERMINAL_SEQUENCE_[A-Z0-9_]+|INVALID_[A-Z0-9_]+|TERMINAL_STORE_MAPPING_MISMATCH)$/.test(rawCode);
    if (isAllowlisted) {
      const status = rawCode === "TERMINAL_SEQUENCE_FAILURE_NOT_FOUND" ? 404 :
        rawCode.startsWith("INVALID_") ? 400 : 409;
      return json({ error: rawCode }, status);
    }
    console.error("terminal_sequence_recovery_unavailable", {
      terminal_id: terminalId,
      terminal_seq_no: terminalSeqNo,
      error_name: error instanceof Error ? error.name : "UNKNOWN"
    });
    return json({ error: "TERMINAL_SEQUENCE_RECOVERY_UNAVAILABLE" }, 503);
  }
  const doName=getDoName(operator.tenantId,terminalId);
  const stub=env.IDEMPOTENCY.get(env.IDEMPOTENCY.idFromName(doName));
  try {
    await stub.applyOriginCheckpoint(resolution.checkpoint);
  } catch (error) {
    console.error("origin_resolution_do_reconciliation_pending",error);
    return json({
      error:"ORIGIN_RESOLUTION_COMMITTED_DO_RECONCILIATION_PENDING",
      origin_committed:true,
      resolution_id:resolution.resolution_id,
      outcome:resolution.outcome
    },503);
  }
  return json({
    resolution_id:resolution.resolution_id,
    outcome:resolution.outcome,
    tenant_id:operator.tenantId,
    terminal_id:terminalId,
    terminal_seq_no:terminalSeqNo,
    last_committed_seq_no:resolution.checkpoint.last_committed_seq_no,
    last_resolved_seq_no:resolution.checkpoint.last_resolved_seq_no
  },200);
}

async function handleCatalog(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = await authenticate(request, env);
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  if (cursor && !isUuid(cursor)) return json({ error: "INVALID_CATALOG_CURSOR" }, 400);
  const requestedLimit = Number(url.searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 500) : 100;
  const { Client } = await import("pg");
  const direct = new Client({ connectionString: env.HYPERDRIVE_DIRECT.connectionString });
  try {
    await direct.connect();
    await direct.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await direct.query("SELECT set_config('app.current_tenant_id', $1, true)", [auth.tenantId]);
    // Read the authoritative version through uncached Hyperdrive first. A cached
    // product page is usable only when its embedded version matches this snapshot.
    const versionResult = await direct.query(
      `SELECT catalog_version FROM tenant_catalog_versions WHERE tenant_id=$1`, [auth.tenantId]
    );
    const catalogVersion = Number(versionResult.rows[0]?.catalog_version ?? 1);
    if (!Number.isSafeInteger(catalogVersion) || catalogVersion < 1) throw new Error("INVALID_CATALOG_VERSION");

    const cacheUrl = new URL(request.url);
    cacheUrl.pathname = `/__prodx_cache/catalog/${auth.tenantId}/${catalogVersion}`;
    cacheUrl.search = `?cursor=${encodeURIComponent(cursor ?? "")}&limit=${limit}`;
    const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
    const cache = await caches.open("prodx-pos-catalog");
    const cachedResponse = await cache.match(cacheKey).catch(() => undefined);
    if (cachedResponse) {
      const cachedData = await cachedResponse.clone().json().catch(() => null) as { catalog_version?: number } | null;
      if (cachedData?.catalog_version === catalogVersion) {
        await direct.query("COMMIT");
        const cachedHeaders = new Headers(cachedResponse.headers);
        cachedHeaders.set("cache-control", "private, no-store");
        return new Response(cachedResponse.body, {
          status: cachedResponse.status, statusText: cachedResponse.statusText,
          headers: cachedHeaders
        });
      }
    }

    type CatalogRow = { id:string; sku:string; name:string; unit_price_minor:string; tax_bps:number; version:string };
    let rows: CatalogRow[] | undefined;
    const cachedClient = new Client({ connectionString: env.HYPERDRIVE_CACHED.connectionString });
    try {
      await cachedClient.connect();
      await cachedClient.query("BEGIN");
      await cachedClient.query("SELECT set_config('app.current_tenant_id', $1, true)", [auth.tenantId]);
      // The version and page are returned by one statement so the cached page is
      // self-identifying. If Hyperdrive serves a stale page, fall back to DIRECT.
      const page = await cachedClient.query(
        `WITH v AS (
           SELECT catalog_version FROM tenant_catalog_versions WHERE tenant_id=$1
         ), p AS (
           SELECT id,sku,name,unit_price_minor,tax_bps,version
             FROM products WHERE tenant_id=$1 AND active=true
               AND ($2::uuid IS NULL OR id > $2::uuid)
            ORDER BY id LIMIT $3
         )
         SELECT v.catalog_version,p.id,p.sku,p.name,p.unit_price_minor,p.tax_bps,p.version
           FROM v LEFT JOIN p ON true ORDER BY p.id`,
        [auth.tenantId,cursor,limit]
      );
      const pageVersion = Number(page.rows[0]?.catalog_version);
      if (pageVersion === catalogVersion) rows = page.rows.filter((row) => row.id !== null) as CatalogRow[];
      await cachedClient.query("COMMIT");
    } catch {
      await cachedClient.query("ROLLBACK").catch(() => undefined);
    } finally {
      await cachedClient.end().catch(() => undefined);
    }

    if (!rows) {
      const directPage = await direct.query(
        `SELECT id,sku,name,unit_price_minor,tax_bps,version
           FROM products WHERE tenant_id=$1 AND active=true
             AND ($2::uuid IS NULL OR id > $2::uuid)
          ORDER BY id LIMIT $3`, [auth.tenantId,cursor,limit]
      );
      rows = directPage.rows as CatalogRow[];
    }
    if (!versionResult.rows[0] && rows.length > 0) throw new Error("TENANT_CATALOG_VERSION_MISSING");
    await direct.query("COMMIT");
    const items = rows.map((row) => ({
      product_id: row.id, sku: row.sku, name: row.name, product_version: Number(row.version),
      unit_price_minor: Number(row.unit_price_minor), tax_bps: row.tax_bps
    }));
    const signingKey = catalogSigningKey(env);
    const signed_catalog = await signCatalogSnapshot(catalogVersion, items, signingKey, 86400);
    const signed_price_proofs = await signCatalogPriceProofs(catalogVersion, items, signingKey, 86400);
    const response = json({
      items: rows, catalog_version: catalogVersion, signed_catalog, signed_price_proofs,
      next_cursor: rows.length === limit ? rows[rows.length - 1].id : null
    });
    const cacheable = response.clone();
    cacheable.headers.set("cache-control", "public, max-age=15");
    ctx.waitUntil(cache.put(cacheKey, cacheable).catch(() => undefined));
    response.headers.set("cache-control", "private, no-store");
    return response;
  } catch (error) {
    await direct.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { await direct.end().catch(() => undefined); }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method === "POST" && url.pathname === "/api/v1/pos/sync-batch") {
        return await handleSync(request, env, ctx);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/catalog") {
        return await handleCatalog(request, env, ctx);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/pos/receipt-status") {
        return await handleReceiptStatus(request, env);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/ops/terminal-sync-diagnostics") {
        return await handleTerminalDiagnostics(request, env);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/ops/terminal-sequence-failures") {
        return await handleTerminalFailureHistory(request, env);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/ops/terminal-sequence-recovery") {
        return await handleTerminalSequenceRecovery(request,env);
      }
      return json({ error: "NOT_FOUND" }, 404);
    } catch (error) {
      if (error instanceof Response) return error;
      console.error("request_failed", error);
      return json({ error: "INTERNAL_ERROR" }, 500);
    }
  },

  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    if (batch.queue === env.POS_INGEST_DLQ_QUEUE) {
      for (const message of batch.messages) {
        const failed = message.body as QueueSale & { failure_code?: string; recovery_eligible?: boolean };
        try {
          if (!failed || typeof failed !== "object" ||
              typeof failed.tenant_id !== "string" || typeof failed.terminal_id !== "string" ||
              typeof failed.idempotency_key !== "string") {
            console.error("dlq_malformed_envelope_unroutable");
            message.retry({ delaySeconds: 60 });
            continue;
          }
          const doName = getDoName(failed.tenant_id, failed.terminal_id);
          const stub = env.IDEMPOTENCY.get(env.IDEMPOTENCY.idFromName(doName));
          if (failed.recovery_eligible === false) {
            // Persist tenant-scoped immutable evidence before finalizing the DO receipt.
            // Quarantine is evidence only: it never authorizes RETRY or advances sequence state.
            await recordQuarantinedFailure(env, failed, failed.failure_code ?? "QUEUE_RETRY_EXHAUSTED");
            await stub.markFailed(
              failed.tenant_id,
              failed.terminal_id,
              failed.idempotency_key,
              failed.failure_code ?? "QUEUE_RETRY_EXHAUSTED",
              failed.recovery_resolution_id
            );
            message.ack();
            continue;
          }
          // Raw QueueSale routed to DLQ automatically by Cloudflare (recovery_eligible === undefined)
          // and recovery-eligible DLQ messages MUST record durable failure in PostgreSQL first.
          try {
            const recorded = await recordFailedSequence(env, failed, failed.failure_code ?? "QUEUE_RETRY_EXHAUSTED");
            if (recorded === "committed") {
              await stub.markCommitted(failed.tenant_id, failed.terminal_id, failed.idempotency_key);
            } else if (recorded === "voided") {
              await stub.markVoided(failed.tenant_id, failed.terminal_id, failed.idempotency_key);
            } else if (recorded !== "retry") {
              await stub.markFailed(
                failed.tenant_id,
                failed.terminal_id,
                failed.idempotency_key,
                failed.failure_code ?? "QUEUE_RETRY_EXHAUSTED",
                failed.recovery_resolution_id
              );
            }
            // An origin-authorized RETRY has already reconciled the DO and re-enqueued
            // the original receipt. A delayed duplicate DLQ delivery must not re-mark
            // that receipt failed and cancel the authorized retry.
            message.ack();
          } catch (recordError) {
            const recordReason = recordError instanceof Error ? recordError.message : "";
            if (recordReason === "TERMINAL_SEQUENCE_FAILURE_NOT_NEXT") {
              // Sequence behind an unresolved earlier failure: NEVER markFailed.
              // Only ACK if durable DO outbox retention (QUEUED + next_retry_at + alarm) is proven.
              const retained = await stub.verifyDurableOutboxRetention(
                failed.tenant_id,
                failed.terminal_id,
                failed.idempotency_key
              );
              if (retained) {
                message.ack();
              } else {
                console.error("dlq_not_next_without_durable_do_retention", {
                  receipt_id: failed.receipt_id
                });
                message.retry({ delaySeconds: 60 });
              }
              continue;
            }
            throw recordError;
          }
        } catch (error) {
          console.error("dlq_receipt_finalization_failed", error);
          message.retry({ delaySeconds: 60 });
        }
      }
      return;
    }
    for (const message of batch.messages) {
      const saleMessage = message.body as QueueSale;
      try {
        const outcome = await commitSale(env, saleMessage);
        const id = env.IDEMPOTENCY.idFromName(saleMessage.do_name);
        const stub = env.IDEMPOTENCY.get(id);
        if (outcome === "voided") await stub.markVoided(saleMessage.tenant_id, saleMessage.terminal_id, saleMessage.idempotency_key);
        else await stub.markCommitted(saleMessage.tenant_id, saleMessage.terminal_id, saleMessage.idempotency_key);
        message.ack();
      } catch (error) {
        const reason = error instanceof Error ? error.message : "UNKNOWN";
        const isSequenceGap = reason.startsWith("TERMINAL_SEQUENCE_GAP");
        if (isSequenceGap) {
          // Never convert an unresolved sequence gap into a permanent failure on
          // attempts threshold. Only ACK once durable DO outbox retention is proven.
          if (Number(message.attempts ?? 0) >= 90) {
            try {
              const doName = getDoName(saleMessage.tenant_id, saleMessage.terminal_id);
              const stub = env.IDEMPOTENCY.get(env.IDEMPOTENCY.idFromName(doName));
              const retained = await stub.verifyDurableOutboxRetention(
                saleMessage.tenant_id,
                saleMessage.terminal_id,
                saleMessage.idempotency_key
              );
              if (retained) {
                message.ack();
                continue;
              }
            } catch (verifyError) {
              console.error("sequence_gap_outbox_retention_verification_failed", {
                receipt_id: saleMessage.receipt_id,
                error_name: verifyError instanceof Error ? verifyError.name : "UNKNOWN"
              });
            }
          }
          console.error("sale_commit_retry", { receipt_id: saleMessage.receipt_id, error: reason });
          message.retry({ delaySeconds: 60 });
          continue;
        }
        const mustDeadLetter = error instanceof PermanentDataError || Number(message.attempts ?? 0) >= 90;
        if (mustDeadLetter) {
          const recoveryEligible = error instanceof PermanentDataError
            ? error.sequenceFailureEligible
            : Number(message.attempts ?? 0) >= 90;
          // Finalize the DO receipt only after the DLQ accepted the failure.
          // DLQ consumers deduplicate by tenant_id + idempotency_key.
          try {
            const doName = getDoName(saleMessage.tenant_id, saleMessage.terminal_id);
            const stub = env.IDEMPOTENCY.get(env.IDEMPOTENCY.idFromName(doName));
            let recorded: "recorded" | "committed" | "voided" | "retry" | "retry_failed" | undefined;
            if (recoveryEligible) {
              recorded = await recordFailedSequence(env, saleMessage, reason);
              if (recorded === "committed") {
                await stub.markCommitted(saleMessage.tenant_id, saleMessage.terminal_id, saleMessage.idempotency_key);
                message.ack();
                continue;
              }
              if (recorded === "voided") {
                await stub.markVoided(saleMessage.tenant_id, saleMessage.terminal_id, saleMessage.idempotency_key);
                message.ack();
                continue;
              }
              if (recorded === "retry") {
                // The origin has a newer RETRY generation than this Queue delivery.
                // It is stale, not poison: ACK it without DLQ/quarantine and leave
                // the currently authorized generation in the durable DO outbox.
                message.ack();
                continue;
              }
            }
            await env.POS_INGEST_DLQ.send({
              ...saleMessage,
              failure_code: reason,
              recovery_eligible: recoveryEligible,
              failed_at: new Date().toISOString()
            });
            if (recoveryEligible && recorded !== "retry") {
              await stub.markFailed(saleMessage.tenant_id, saleMessage.terminal_id, saleMessage.idempotency_key,
                reason, saleMessage.recovery_resolution_id);
            }
            // Non-eligible poison receipts are finalized only by the DLQ consumer
            // after its append-only PostgreSQL quarantine insert commits.
            message.ack();
          } catch (dlqError) {
            console.error("dead_letter_enqueue_or_finalize_failed", dlqError);
            message.retry({ delaySeconds: 60 });
          }
        } else {
          console.error("sale_commit_retry", { receipt_id: saleMessage.receipt_id, error: reason });
          // Missing earlier terminal sequence numbers are recoverable when the
          // POS replays its missing outbox entries; retry with a longer delay.
          message.retry({ delaySeconds: 15 });
        }
      }
    }
  }
} satisfies ExportedHandler<Env>;
