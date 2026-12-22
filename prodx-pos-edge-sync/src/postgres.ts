import { Client } from "pg";
import type { QueueSale, SaleLine } from "./contracts";
import { verifySalePrices } from "./catalog-crypto";
import { catalogSigningKey } from "./secrets";
import { canonicalize, sha256Hex, assertSaleShape } from "./canonical";

export class PermanentDataError extends Error {
  constructor(message: string, readonly sequenceFailureEligible = false) {
    super(message);
    this.name = "PermanentDataError";
  }
}

interface WriteCteResult {
  claimed: number;
  inserted_sales: number;
  completed_idempotency: number;
  last_committed_seq_no: string | number | null;
  last_hlc_physical_ms: string | number | null;
  last_hlc_logical: number | null;
  last_resolved_seq_no: string | number | null;
  last_resolved_hlc_physical_ms: string | number | null;
  last_resolved_hlc_logical: number | null;
  prior_payload_hash: string | null;
  prior_status: string | null;
  prior_sale_id: string | null;
  prior_sequence_sale_id: string | null;
  prior_sequence_failure_id: string | null;
  prior_sequence_failure_resolution_id: string | null;
  prior_sequence_failure_disposition: string | null;
  prior_sequence_failure_idempotency_key: string | null;
  prior_sequence_failure_payload_hash: string | null;
  prior_sequence_failure_sale_id: string | null;
  prior_sequence_failure_receipt_id: string | null;
  prior_sequence_failure_store_id: string | null;
  prior_sequence_failure_has_sale_snapshot: boolean | null;
  prior_sequence_resolution_id: string | null;
  prior_sequence_resolution_disposition: string | null;
  prior_sequence_resolution_idempotency_key: string | null;
  prior_sequence_resolution_payload_hash: string | null;
  prior_sequence_resolution_sale_id: string | null;
  prior_sequence_resolution_tenant_id: string | null;
  prior_sequence_resolution_terminal_id: string | null;
  prior_sequence_resolution_seq_no: string | number | null;
  prior_sequence_resolution_store_id: string | null;
  terminal_store_valid: number;
  resolved_store_id: string | null;
}

const MAX_SAFE_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

function lineTaxMinor(line: SaleLine): number {
  const base = BigInt(line.quantity) * BigInt(line.unit_price_minor);
  const tax = (base * BigInt(line.tax_bps) + 5_000n) / 10_000n;
  if (tax > MAX_SAFE_MINOR) throw new PermanentDataError("TAX_AMOUNT_OVERFLOW", true);
  return Number(tax);
}

function moneyFromLines(lines: SaleLine[]): number {
  let total = 0n;
  for (const line of lines) {
    const base = BigInt(line.quantity) * BigInt(line.unit_price_minor);
    const tax = (base * BigInt(line.tax_bps) + 5_000n) / 10_000n;
    total += base + tax;
    if (total > MAX_SAFE_MINOR) throw new PermanentDataError("AMOUNT_OVERFLOW", true);
  }
  return Number(total);
}

function resolveVoidIdentity(row: WriteCteResult, message: QueueSale, source="cte"): boolean {
  if (row.prior_sequence_resolution_disposition !== "VOID") return false;
  const checks={
    has_resolution:Boolean(row.prior_sequence_resolution_id),
    idempotency_key:row.prior_sequence_resolution_idempotency_key === message.idempotency_key,
    payload_hash:row.prior_sequence_resolution_payload_hash?.trim() === message.payload_hash,
    sale_id:row.prior_sequence_resolution_sale_id === message.sale.sale_id,
    tenant_id:row.prior_sequence_resolution_tenant_id === message.tenant_id,
    terminal_id:row.prior_sequence_resolution_terminal_id === message.terminal_id,
    terminal_seq_no:Number(row.prior_sequence_resolution_seq_no) === message.sale.terminal_seq_no,
    store_id:row.prior_sequence_resolution_store_id !== null &&
      row.prior_sequence_resolution_store_id === row.resolved_store_id
  };
  const matchesAll=Object.values(checks).every(Boolean);
  if (!matchesAll) console.warn("void_resolution_identity_mismatch",{source,checks});
  if (matchesAll) return true;
  if (row.prior_sequence_resolution_idempotency_key === message.idempotency_key) {
    throw new PermanentDataError("IDEMPOTENCY_PAYLOAD_MISMATCH");
  }
  throw new PermanentDataError("TERMINAL_SEQUENCE_ALREADY_RESOLVED");
}

async function resolveFreshVoidIdentity(
  client:Client,
  row:WriteCteResult,
  message:QueueSale
):Promise<boolean> {
  if (row.prior_sequence_resolution_id) return false;
  // The write CTE's set_config(..., true) is transaction-local and resets
  // after its autocommit statement. Re-establish tenant context in a fresh
  // READ COMMITTED transaction or FORCE RLS correctly hides the VOID row.
  await client.query("BEGIN READ ONLY");
  let freshVoid;
  try {
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[message.tenant_id]);
    freshVoid=await client.query<{
      resolution_id:string;idempotency_key:string;payload_hash:string;sale_id:string;
      tenant_id:string;terminal_id:string;terminal_seq_no:string;store_id:string;
    }>(
      `SELECT r.resolution_id::text AS resolution_id,f.idempotency_key,
              f.payload_hash,f.sale_id::text AS sale_id,f.tenant_id::text AS tenant_id,
              f.terminal_id::text AS terminal_id,f.terminal_seq_no::text AS terminal_seq_no,
              f.store_id::text AS store_id
         FROM terminal_sequence_resolutions r
         JOIN terminal_sequence_failures f ON f.id=r.failure_id
         JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id
        WHERE r.tenant_id=$1 AND r.terminal_id=$2 AND r.terminal_seq_no=$3
          AND r.disposition='VOID'
        ORDER BY o.generation DESC LIMIT 1`,
      [message.tenant_id,message.terminal_id,message.sale.terminal_seq_no]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(()=>undefined);
    throw error;
  }
  const resolution=freshVoid.rows[0];
  if (!resolution) return false;
  return resolveVoidIdentity({
    ...row,
    prior_sequence_resolution_id:resolution.resolution_id,
    prior_sequence_resolution_disposition:"VOID",
    prior_sequence_resolution_idempotency_key:resolution.idempotency_key,
    prior_sequence_resolution_payload_hash:resolution.payload_hash,
    prior_sequence_resolution_sale_id:resolution.sale_id,
    prior_sequence_resolution_tenant_id:resolution.tenant_id,
    prior_sequence_resolution_terminal_id:resolution.terminal_id,
    prior_sequence_resolution_seq_no:resolution.terminal_seq_no,
    prior_sequence_resolution_store_id:resolution.store_id
  },message,"fresh-read");
}

/**
 * One writeable-CTE statement is the complete PostgreSQL transaction for a new sale.
 * PostgreSQL executes a single statement in one implicit transaction, so the CTE
 * either commits all ledger effects or none. The idempotency row is inserted as
 * COMMITTED in that statement; there is no intermediate PROCESSING write followed
 * by a second mutation of the same row. The transaction-local RLS context is set
 * by the first MATERIALIZED CTE and cannot leak to another statement.
 *
 * A same-snapshot duplicate lookup resolves ordinary replays in this same statement.
 * If a concurrent conflicting insert committed after the statement snapshot, the
 * caller receives a retryable result; the next Queue delivery sees the committed row.
 */
const COMMIT_SALE_CTE = `
WITH
 tenant_ctx AS MATERIALIZED (
   SELECT set_config('app.current_tenant_id', $1::uuid::text, true) AS tenant_id
 ),
 terminal_store_candidates AS MATERIALIZED (
   -- This verifies the Store binding, not live certificate status. The Worker
   -- already authenticated the request before Queue acceptance; revocation blocks
   -- new ingress but does not discard sales already accepted into the durable outbox.
   SELECT DISTINCT d.store_id FROM terminal_devices d
    JOIN pos_stores st ON st.tenant_id=d.tenant_id AND st.id=d.store_id
    WHERE d.tenant_id=$1 AND d.terminal_id=$2 AND ($17::uuid IS NULL OR d.store_id=$17)
      AND EXISTS (SELECT 1 FROM tenant_ctx)
 ),
 terminal_store_guard AS MATERIALIZED (
   -- Exactly one Store must resolve. Zero or ambiguous mappings produce no guard row.
   SELECT MIN(store_id::text)::uuid AS store_id
     FROM terminal_store_candidates
    HAVING COUNT(*)=1
 ),
 checkpoint_lock AS MATERIALIZED (
   SELECT last_committed_seq_no,last_hlc_physical_ms,last_hlc_logical,
          last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical
     FROM terminal_sync_state
    WHERE tenant_id=$1 AND terminal_id=$2
      AND EXISTS (SELECT 1 FROM tenant_ctx)
      AND EXISTS (SELECT 1 FROM terminal_store_guard)
    FOR UPDATE
 ),
 checkpoint_state AS MATERIALIZED (
   SELECT
     COALESCE((SELECT last_committed_seq_no FROM checkpoint_lock),0)::bigint AS last_committed_seq_no,
     COALESCE((SELECT last_hlc_physical_ms FROM checkpoint_lock),0)::bigint AS last_hlc_physical_ms,
     COALESCE((SELECT last_hlc_logical FROM checkpoint_lock),0)::integer AS last_hlc_logical,
     COALESCE((SELECT last_resolved_seq_no FROM checkpoint_lock),0)::bigint AS last_resolved_seq_no,
     COALESCE((SELECT last_resolved_hlc_physical_ms FROM checkpoint_lock),0)::bigint AS last_resolved_hlc_physical_ms,
     COALESCE((SELECT last_resolved_hlc_logical FROM checkpoint_lock),0)::integer AS last_resolved_hlc_logical
     FROM tenant_ctx
 ),
 prior_sequence_failure AS MATERIALIZED (
   SELECT f.id::text AS failure_id,
          f.idempotency_key,
          btrim(f.payload_hash) AS payload_hash,
          f.sale_id::text AS sale_id,
          f.receipt_id::text AS receipt_id,
          f.store_id::text AS store_id,
          (f.sale_snapshot IS NOT NULL) AS has_sale_snapshot,
          r.resolution_id::text AS resolution_id,
          r.disposition
     FROM terminal_sequence_failures f
     LEFT JOIN LATERAL (
       SELECT r.resolution_id,r.disposition
         FROM terminal_sequence_resolutions r
         JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id
        WHERE r.failure_id=f.id
          AND r.tenant_id=f.tenant_id AND r.terminal_id=f.terminal_id
          AND r.terminal_seq_no=f.terminal_seq_no
        ORDER BY o.generation DESC
        LIMIT 1
     ) r ON TRUE
    WHERE f.tenant_id=$1 AND f.terminal_id=$2 AND f.terminal_seq_no=$7
      AND EXISTS (SELECT 1 FROM tenant_ctx)
 ),
 checkpoint_guard AS MATERIALIZED (
   SELECT last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical
     FROM checkpoint_state
    WHERE last_resolved_seq_no + 1 = $7::bigint
      AND ($11::bigint,$12::integer) >
          (last_resolved_hlc_physical_ms,last_resolved_hlc_logical)
      AND (
        (NOT EXISTS (SELECT 1 FROM prior_sequence_failure) AND $18::uuid IS NULL)
        OR EXISTS (
          SELECT 1 FROM prior_sequence_failure f
           WHERE f.disposition='RETRY'
             AND f.resolution_id=$18::uuid::text
             AND f.idempotency_key=$3
             AND f.payload_hash=$5
             AND f.sale_id=$6::uuid::text
             AND f.receipt_id=$4::uuid::text
             AND f.store_id=(SELECT store_id::text FROM terminal_store_guard)
             AND f.has_sale_snapshot
        )
      )
 ),
 idempotency_claim AS (
   INSERT INTO pos_idempotency
     (tenant_id,terminal_id,idempotency_key,receipt_id,payload_hash,sale_id,status,created_at,committed_at)
   SELECT $1,$2,$3,$4,$5,$6,'COMMITTED',now(),now()
     FROM tenant_ctx
     CROSS JOIN checkpoint_guard
     CROSS JOIN terminal_store_guard
   ON CONFLICT (tenant_id,idempotency_key) DO NOTHING
   RETURNING tenant_id,terminal_id,idempotency_key
 ),
 prior_idempotency AS MATERIALIZED (
   SELECT payload_hash,status,sale_id
     FROM pos_idempotency
    WHERE tenant_id=$1 AND idempotency_key=$3
      AND NOT EXISTS (SELECT 1 FROM idempotency_claim)
 ),
 prior_sequence_sale AS MATERIALIZED (
   SELECT sale_id
     FROM sales
    WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=$7
 ),
 prior_sequence_resolution AS MATERIALIZED (
   SELECT r.resolution_id::text AS resolution_id,
          r.disposition,
          f.idempotency_key,
          f.payload_hash,
          f.sale_id::text AS sale_id,
          f.tenant_id::text AS tenant_id,
          f.terminal_id::text AS terminal_id,
          f.terminal_seq_no::text AS terminal_seq_no,
          f.store_id::text AS store_id
     FROM terminal_sequence_resolutions r
     JOIN terminal_sequence_failures f ON f.id=r.failure_id
     JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id
    WHERE r.tenant_id=$1 AND r.terminal_id=$2 AND r.terminal_seq_no=$7
      AND r.disposition='VOID'
    ORDER BY o.generation DESC
    LIMIT 1
 ),
 sales_insert AS (
   INSERT INTO sales
     (sale_id,tenant_id,terminal_id,store_id,terminal_seq_no,currency,total_minor,catalog_version,
      hlc_physical_ms,hlc_logical,client_recorded_at,edge_received_at,committed_at)
   SELECT $6,$1,$2,(SELECT store_id FROM terminal_store_guard),$7,$8,$9,$10,$11,$12,$13,$14,now()
     FROM idempotency_claim
     CROSS JOIN checkpoint_guard
   RETURNING sale_id
 ),
 input_lines AS MATERIALIZED (
   SELECT *
     FROM jsonb_to_recordset($15::jsonb) AS line(
       product_id uuid,
       quantity integer,
       unit_price_minor bigint,
       tax_bps integer,
       tax_minor bigint,
       signed_unit_price_minor bigint
     )
 ),
 sale_lines_insert AS (
   INSERT INTO sale_lines
     (tenant_id,store_id,sale_id,product_id,quantity,unit_price_minor,tax_bps,tax_minor,
      catalog_version,signed_unit_price_minor,signed_price_verified)
   SELECT $1,(SELECT store_id FROM terminal_store_guard),s.sale_id,l.product_id,l.quantity,l.unit_price_minor,l.tax_bps,l.tax_minor,
          $10,l.signed_unit_price_minor,true
     FROM sales_insert s
     CROSS JOIN input_lines l
   RETURNING 1 AS inserted
 ),
 inventory_totals AS MATERIALIZED (
   SELECT product_id,SUM(quantity)::bigint AS quantity
     FROM input_lines
    WHERE EXISTS (SELECT 1 FROM sale_lines_insert)
    GROUP BY product_id
 ),
 inventory_insert AS (
   INSERT INTO inventory_ledger
     (tenant_id,store_id,product_id,sale_id,terminal_id,reference_id,quantity_delta,reason,created_at)
   SELECT $1,(SELECT store_id FROM terminal_store_guard),i.product_id,$6,$2,$6,(-i.quantity)::integer,'POS_SALE',now()
     FROM inventory_totals i
   RETURNING 1 AS inserted
 ),
 audit_insert AS (
   INSERT INTO audit_logs
     (tenant_id,actor_type,actor_id,action,entity_type,entity_id,
      payload_hash,catalog_version,metadata,created_at)
   SELECT $1,'POS_TERMINAL',$2,'POS_SALE_COMMITTED','SALE',$6,$5,$10,
          jsonb_set($16::jsonb,'{store_id}',to_jsonb((SELECT store_id FROM terminal_store_guard))),now()
     FROM sales_insert
    WHERE EXISTS (SELECT 1 FROM inventory_insert)
   RETURNING 1 AS inserted
 ),
 checkpoint_update AS (
   INSERT INTO terminal_sync_state
     (tenant_id,terminal_id,store_id,last_committed_seq_no,last_hlc_physical_ms,last_hlc_logical,updated_at)
   SELECT $1,$2,(SELECT store_id FROM terminal_store_guard),$7,$11,$12,now()
     FROM audit_insert
   ON CONFLICT (tenant_id,terminal_id) DO UPDATE
     SET store_id=EXCLUDED.store_id,
         last_committed_seq_no=EXCLUDED.last_committed_seq_no,
         last_hlc_physical_ms=EXCLUDED.last_hlc_physical_ms,
         last_hlc_logical=EXCLUDED.last_hlc_logical,
         updated_at=now()
   RETURNING last_committed_seq_no,last_hlc_physical_ms,last_hlc_logical,
             last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical
 )
SELECT
  (SELECT COUNT(*)::integer FROM idempotency_claim) AS claimed,
  (SELECT COUNT(*)::integer FROM sales_insert) AS inserted_sales,
  CASE WHEN (SELECT COUNT(*) FROM checkpoint_update)=1
       THEN (SELECT COUNT(*)::integer FROM idempotency_claim)
       ELSE 0 END AS completed_idempotency,
  (SELECT last_committed_seq_no FROM checkpoint_state LIMIT 1) AS last_committed_seq_no,
  (SELECT last_hlc_physical_ms FROM checkpoint_state LIMIT 1) AS last_hlc_physical_ms,
  (SELECT last_hlc_logical FROM checkpoint_state LIMIT 1) AS last_hlc_logical,
  (SELECT last_resolved_seq_no FROM checkpoint_state LIMIT 1) AS last_resolved_seq_no,
  (SELECT last_resolved_hlc_physical_ms FROM checkpoint_state LIMIT 1) AS last_resolved_hlc_physical_ms,
  (SELECT last_resolved_hlc_logical FROM checkpoint_state LIMIT 1) AS last_resolved_hlc_logical,
  (SELECT payload_hash FROM prior_idempotency LIMIT 1) AS prior_payload_hash,
  (SELECT status FROM prior_idempotency LIMIT 1) AS prior_status,
  (SELECT sale_id FROM prior_idempotency LIMIT 1) AS prior_sale_id,
  (SELECT sale_id FROM prior_sequence_sale LIMIT 1) AS prior_sequence_sale_id,
  (SELECT failure_id FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_id,
  (SELECT resolution_id FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_resolution_id,
  (SELECT disposition FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_disposition,
  (SELECT idempotency_key FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_idempotency_key,
  (SELECT payload_hash FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_payload_hash,
  (SELECT sale_id FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_sale_id,
  (SELECT receipt_id FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_receipt_id,
  (SELECT store_id FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_store_id,
  (SELECT has_sale_snapshot FROM prior_sequence_failure LIMIT 1) AS prior_sequence_failure_has_sale_snapshot,
  (SELECT resolution_id FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_id,
  (SELECT disposition FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_disposition,
  (SELECT idempotency_key FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_idempotency_key,
  (SELECT payload_hash FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_payload_hash,
  (SELECT sale_id FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_sale_id,
  (SELECT tenant_id FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_tenant_id,
  (SELECT terminal_id FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_terminal_id,
  (SELECT terminal_seq_no FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_seq_no,
  (SELECT store_id FROM prior_sequence_resolution LIMIT 1) AS prior_sequence_resolution_store_id,
  (SELECT COUNT(*)::integer FROM terminal_store_guard) AS terminal_store_valid,
  (SELECT store_id::text FROM terminal_store_guard LIMIT 1) AS resolved_store_id
`;

export async function commitSale(env: Env, message: QueueSale): Promise<"committed" | "duplicate" | "voided"> {
  const client = new Client({ connectionString: env.HYPERDRIVE_DIRECT.connectionString });

  try {
    await client.connect();
    try {
      assertSaleShape(message.sale);
    } catch {
      throw new PermanentDataError("SALE_SCHEMA_INVALID_AT_ORIGIN");
    }
    if (message.idempotency_key !== message.sale.idempotency_key) {
      throw new PermanentDataError("IDEMPOTENCY_KEY_ENVELOPE_MISMATCH");
    }

    // Verify the immutable envelope hash before classifying any later origin-side
    // validation failure as an operator-resolvable terminal sequence failure.
    const { payload_hash: claimedHash, ...hashableSale } = message.sale;
    const computedPayloadHash = await sha256Hex(canonicalize({
      tenant_id: message.tenant_id,
      terminal_id: message.terminal_id,
      sale: hashableSale
    }));
    if (computedPayloadHash !== message.payload_hash || claimedHash !== message.payload_hash) {
      throw new PermanentDataError("PAYLOAD_HASH_MISMATCH_AT_ORIGIN");
    }
    // A signed-price rejection is resolvable only as an exact-payload VOID; it
    // must never be repaired by substituting a different payload or price.
    if (!(await verifySalePrices(message.sale, catalogSigningKey(env), Date.parse(message.edge_received_at)))) {
      throw new PermanentDataError("SIGNED_CATALOG_INVALID_OR_EXPIRED", true);
    }

    const totalMinor = moneyFromLines(message.sale.lines);
    const lineRecords = message.sale.lines.map((line) => ({
      product_id: line.product_id,
      quantity: line.quantity,
      unit_price_minor: line.unit_price_minor,
      tax_bps: line.tax_bps,
      tax_minor: lineTaxMinor(line),
      signed_unit_price_minor: line.unit_price_minor
    }));
    const auditMetadata = {
      receipt_id: message.receipt_id,
      store_id: message.store_id,
      terminal_seq_no: message.sale.terminal_seq_no,
      hlc: message.sale.hlc,
      catalog_version: message.sale.catalog_version,
      signed_price_verified: true,
      signed_unit_prices: message.sale.lines.map((line) => ({
        product_id: line.product_id,
        signed_unit_price_minor: line.unit_price_minor,
        tax_bps: line.tax_bps
      })),
      signed_price_proofs: message.sale.signed_price_proofs.map((proof) => ({
        product_id: proof.product_id,
        catalog_version: proof.catalog_version,
        issued_at: proof.issued_at,
        expires_at: proof.expires_at,
        signature: proof.signature
      })),
      edge_received_at: message.edge_received_at
    };

    // A single parameterized PostgreSQL statement performs the entire sale
    // transaction (including duplicate resolution), RLS context, idempotency,
    // ledger writes, inventory trigger, immutable audit, and checkpoint advance.
    // Error classification policy (explicit sequenceFailureEligible):
    // - Recovery-eligible terminal failures (true): INSUFFICIENT_STOCK (23514 / PZ001),
    //   PRODUCT_NOT_FOUND_IN_TENANT (23503 sale_lines_tenant_id_product_id_fkey / PZ002),
    //   and RETRY-generation mismatches, which must be reconciled against the latest
    //   origin resolution so stale at-least-once deliveries are ACKed, never quarantined.
    // - Non-eligible integrity/configuration conflicts (false):
    //   TERMINAL_STORE_MAPPING_MISMATCH, STORE_INVENTORY_POLICY_MISSING.
    // - All other DB errors remain transient and propagate for retry.
    let result: { rows: unknown[] };
    try {
      result = await client.query(COMMIT_SALE_CTE, [
        message.tenant_id,
        message.terminal_id,
        message.idempotency_key,
        message.receipt_id,
        message.payload_hash,
        message.sale.sale_id,
        message.sale.terminal_seq_no,
        message.sale.currency,
        totalMinor,
        message.sale.catalog_version,
        message.sale.hlc.physical_ms,
        message.sale.hlc.logical,
        message.sale.client_recorded_at,
        message.edge_received_at,
        JSON.stringify(lineRecords),
        JSON.stringify(auditMetadata),
        message.store_id ?? null,
        message.recovery_resolution_id ?? null
      ]);
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error) {
        const databaseError = error as { code?: string; message?: string; constraint?: string };
        const code = databaseError.code;
        const dbMessage = String(databaseError.message ?? "");
        if (code === "PZ001" || (code === "23514" && dbMessage.includes("INSUFFICIENT_STOCK"))) {
          throw new PermanentDataError("INSUFFICIENT_STOCK", true);
        }
        if (code === "23514" && dbMessage.includes("TERMINAL_STORE_MAPPING_MISMATCH")) {
          throw new PermanentDataError("TERMINAL_STORE_MAPPING_MISMATCH", false);
        }
        if (code === "23514" && dbMessage.includes("STORE_INVENTORY_POLICY_MISSING")) {
          throw new PermanentDataError("STORE_INVENTORY_POLICY_MISSING", false);
        }
        if (code === "PZ002" || (code === "23503" &&
            databaseError.constraint === "sale_lines_tenant_id_product_id_fkey")) {
          throw new PermanentDataError("PRODUCT_NOT_FOUND_IN_TENANT", true);
        }
      }
      throw error;
    }

    const row = result.rows[0] as WriteCteResult | undefined;
    if (!row) throw new Error("POSTGRES_CTE_RETURNED_NO_STATUS");
    if (Number(row.claimed) === 0) {
      const existing = row.prior_payload_hash ? {
        payload_hash: row.prior_payload_hash,
        status: row.prior_status,
        sale_id: row.prior_sale_id
      } : undefined;
      if (existing) {
        if (existing.payload_hash !== message.payload_hash || existing.sale_id !== message.sale.sale_id) {
          throw new PermanentDataError("IDEMPOTENCY_PAYLOAD_MISMATCH");
        }
        if (existing.status === "COMMITTED") return "duplicate";
        throw new Error("IDEMPOTENCY_INCOMPLETE_RETRY");
      }
      if (Number(row.terminal_store_valid) !== 1 || !row.resolved_store_id) {
        throw new PermanentDataError("TERMINAL_STORE_MAPPING_MISMATCH");
      }
      if (resolveVoidIdentity(row, message)) return "voided";
      // Re-read immutable VOID identity after the CTE statement if its original
      // snapshot predates a concurrent operator resolution.
      if (await resolveFreshVoidIdentity(client,row,message)) return "voided";
      if (row.prior_sequence_failure_id) {
        const authorizedRetry = row.prior_sequence_failure_disposition === "RETRY" &&
          row.prior_sequence_failure_resolution_id === message.recovery_resolution_id &&
          row.prior_sequence_failure_idempotency_key === message.idempotency_key &&
          row.prior_sequence_failure_payload_hash?.trim() === message.payload_hash &&
          row.prior_sequence_failure_sale_id === message.sale.sale_id &&
          row.prior_sequence_failure_receipt_id === message.receipt_id &&
          row.prior_sequence_failure_store_id === row.resolved_store_id &&
          row.prior_sequence_failure_has_sale_snapshot === true;
        if (!authorizedRetry) {
          // The latest origin resolution may have superseded this Queue delivery. Route
          // it through recordFailedSequence(), which compares immutable failure
          // identity and generation and ACKs stale deliveries without quarantine.
          throw new PermanentDataError("TERMINAL_SEQUENCE_RETRY_AUTHORIZATION_REQUIRED", true);
        }
      } else if (message.recovery_resolution_id) {
        throw new PermanentDataError("TERMINAL_SEQUENCE_RECOVERY_AUTHORIZATION_MISMATCH", false);
      }
      const lastSequence = Number(row.last_resolved_seq_no ?? 0);
      if (message.sale.terminal_seq_no > lastSequence + 1) {
        throw new Error("TERMINAL_SEQUENCE_GAP:" + (lastSequence + 1) + "-" + (message.sale.terminal_seq_no - 1));
      }
      if (message.sale.terminal_seq_no <= lastSequence && row.prior_sequence_sale_id) {
        throw new PermanentDataError("TERMINAL_SEQUENCE_ALREADY_COMMITTED");
      }
      if (message.sale.terminal_seq_no <= lastSequence) {
        console.warn("commit_sale_resolved_sequence_without_matching_void",{
          branch:"zero-claim",sequence:message.sale.terminal_seq_no,lastSequence,
          hasResolution:Boolean(row.prior_sequence_resolution_id),hasSale:Boolean(row.prior_sequence_sale_id)
        });
        throw new PermanentDataError("TERMINAL_SEQUENCE_ALREADY_RESOLVED");
      }
      const lastPhysical = Number(row.last_resolved_hlc_physical_ms ?? 0);
      const lastLogical = Number(row.last_resolved_hlc_logical ?? 0);
      if (message.sale.hlc.physical_ms < lastPhysical ||
          (message.sale.hlc.physical_ms === lastPhysical && message.sale.hlc.logical <= lastLogical)) {
        throw new PermanentDataError("ORIGIN_HLC_REGRESSION", true);
      }
      // A concurrent INSERT ... ON CONFLICT may have committed after this
      // statement snapshot. Retry once to resolve it from a fresh snapshot.
      throw new Error("IDEMPOTENCY_CONFLICT_RETRY");
    }

    if (Number(row.terminal_store_valid) !== 1 || !row.resolved_store_id) {
      throw new PermanentDataError("TERMINAL_STORE_MAPPING_MISMATCH");
    }

    if (Number(row.inserted_sales) !== 1 || Number(row.completed_idempotency) !== 1) {
      if (resolveVoidIdentity(row, message)) return "voided";
      if (await resolveFreshVoidIdentity(client,row,message)) return "voided";
      const lastSequence = Number(row.last_resolved_seq_no ?? 0);
      if (message.sale.terminal_seq_no > lastSequence + 1) {
        throw new Error("TERMINAL_SEQUENCE_GAP:" + (lastSequence + 1) + "-" + (message.sale.terminal_seq_no - 1));
      }
      if (message.sale.terminal_seq_no <= lastSequence) {
        console.warn("commit_sale_resolved_sequence_without_matching_void",{
          branch:"claimed-no-sale",sequence:message.sale.terminal_seq_no,lastSequence,
          hasResolution:Boolean(row.prior_sequence_resolution_id),hasSale:Boolean(row.prior_sequence_sale_id)
        });
        throw new PermanentDataError("TERMINAL_SEQUENCE_ALREADY_RESOLVED");
      }
      const lastPhysical = Number(row.last_resolved_hlc_physical_ms ?? 0);
      const lastLogical = Number(row.last_resolved_hlc_logical ?? 0);
      if (message.sale.hlc.physical_ms < lastPhysical ||
          (message.sale.hlc.physical_ms === lastPhysical && message.sale.hlc.logical <= lastLogical)) {
        throw new PermanentDataError("ORIGIN_HLC_REGRESSION", true);
      }
      throw new Error("POSTGRES_CTE_WRITE_CHAIN_INCOMPLETE");
    }

    return "committed";
  } finally {
    await client.end().catch(() => undefined);
  }
}
