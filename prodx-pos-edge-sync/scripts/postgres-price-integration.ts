import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { assertDisposableCiDatabaseTriple } from "./test-database-guard.js";
import { canonicalize, sha256Hex } from "../src/canonical.js";
import { signCatalogPriceProofs } from "../src/catalog-crypto.js";
import { commitSale, PermanentDataError } from "../src/postgres.js";
import { readTerminalCheckpoint, recordFailedSequence, resolveFailedSequence } from "../src/terminal-recovery.js";
import { verifyTerminalCertificate } from "../src/auth.js";
import type { OfflineSale, QueueSale } from "../src/contracts.js";

const { adminUrl, runtimeUrl, recoveryUrl } = assertDisposableCiDatabaseTriple(
  process.env.ADMIN_DATABASE_URL ?? process.env.DATABASE_URL,
  process.env.RUNTIME_DATABASE_URL,
  process.env.RECOVERY_DATABASE_URL,
  "postgres-price-integration.ts",
);
const signingKey=process.env.CATALOG_SIGNING_KEY;
if(!signingKey||signingKey.length<32){
  throw new Error("Set ADMIN_DATABASE_URL (or DATABASE_URL), RUNTIME_DATABASE_URL (Worker role), RECOVERY_DATABASE_URL (separate Recovery role), and CATALOG_SIGNING_KEY");
}

const tenantId=randomUUID();
const terminalId=randomUUID();
const storeId=randomUUID();
const productId=randomUUID();
const saleId=randomUUID();
const certificateFingerprint=randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,"").slice(0,32);
const idempotencyKey=`pg-offline-price-${randomUUID()}`;
const admin=new Client({connectionString:adminUrl});
const runtimeEnv={
  HYPERDRIVE_DIRECT:{connectionString:runtimeUrl},
  HYPERDRIVE_RECOVERY:{connectionString:recoveryUrl},
  CATALOG_SIGNING_KEY:signingKey
} as unknown as Env;

try{
  await admin.connect();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(
    `INSERT INTO pos_stores(id,tenant_id,name,is_default) VALUES($1,$2,'Integration Store',true)`,[storeId,tenantId]
  );
  await admin.query(
    `INSERT INTO products(id,tenant_id,sku,name,unit_price_minor,tax_bps,version,active)
     VALUES($1,$2,$3,'Offline price fixture',10000,700,1,true)`,
    [productId,tenantId,`OFFLINE-${productId.slice(0,8)}`]
  );
  await admin.query(
    `INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
     VALUES($1,$2,$3,$4,true)`,[tenantId,terminalId,storeId,certificateFingerprint]
  );
  await admin.query(
    "SELECT set_config('app.inventory_actor_id',$1,true), set_config('app.inventory_payload_hash',$2,true)",
    [terminalId,randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,"").slice(0,32)]
  );
  const openingReferenceId=randomUUID();
  await admin.query(
    `INSERT INTO inventory_ledger(tenant_id,store_id,product_id,reference_id,quantity_delta,reason)
     VALUES($1,$2,$3,$4,2,'OPENING_BALANCE')`,[tenantId,storeId,productId,openingReferenceId]
  );
  // Opening stock was seeded through the immutable store-scoped ledger path above.
  const versionResult=await admin.query(
    `SELECT catalog_version FROM tenant_catalog_versions WHERE tenant_id=$1`,[tenantId]
  );
  const catalogVersion=Number(versionResult.rows[0].catalog_version);
  // Change the current back-office price after capturing the signed snapshot version.
  await admin.query(`UPDATE products SET unit_price_minor=20000,version=version+1 WHERE tenant_id=$1 AND id=$2`,[tenantId,productId]);
  await admin.query("COMMIT");

  const certRequest=Object.assign(new Request("https://prodx.integration.test/api/v1/pos/sync-batch"),{
    cf:{tlsClientAuth:{certVerified:"SUCCESS",certRevoked:false,certFingerprintSHA256:certificateFingerprint}}
  }) as Request;
  await verifyTerminalCertificate(certRequest,runtimeEnv,{tenantId,terminalId,subject:"integration-test"});
  const badCertRequest=Object.assign(new Request("https://prodx.integration.test/api/v1/pos/sync-batch"),{
    cf:{tlsClientAuth:{certVerified:"SUCCESS",certRevoked:false,certFingerprintSHA256:"f".repeat(64)}}
  }) as Request;
  let badCertificateRejected=false;
  try{await verifyTerminalCertificate(badCertRequest,runtimeEnv,{tenantId,terminalId,subject:"integration-test"});}
  catch(error){badCertificateRejected=error instanceof Response&&error.status===403;}
  if(!badCertificateRejected) throw new Error("UNENROLLED_MTLS_CERTIFICATE_WAS_ACCEPTED");
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`UPDATE terminal_devices SET active=false,revoked_at=now() WHERE tenant_id=$1 AND terminal_id=$2 AND cert_fingerprint_sha256=$3`,[tenantId,terminalId,certificateFingerprint]);
  await admin.query("COMMIT");
  let revokedCertificateRejected=false;
  try{await verifyTerminalCertificate(certRequest,runtimeEnv,{tenantId,terminalId,subject:"integration-test"});}
  catch(error){revokedCertificateRejected=error instanceof Response&&error.status===403;}
  if(!revokedCertificateRejected) throw new Error("REVOKED_MTLS_CERTIFICATE_WAS_ACCEPTED");
  // A previously accepted Queue sale may commit after revocation while its Store binding is unchanged.
  const proofs=await signCatalogPriceProofs(catalogVersion,[
    {product_id:productId,unit_price_minor:10000,tax_bps:700}
  ],signingKey,86400);

  const sale:OfflineSale={
    idempotency_key:idempotencyKey,payload_hash:"0".repeat(64),sale_id:saleId,
    terminal_seq_no:1,hlc:{physical_ms:Date.now(),logical:0},catalog_version:catalogVersion,
    signed_price_proofs:proofs,client_recorded_at:new Date().toISOString(),currency:"THB",
    lines:[{product_id:productId,quantity:2,unit_price_minor:10000,tax_bps:700}]
  };
  const {payload_hash:_ignored,...hashable}=sale;
  sale.payload_hash=await sha256Hex(canonicalize({tenant_id:tenantId,terminal_id:terminalId,sale:hashable}));
  const message:QueueSale={
    tenant_id:tenantId,terminal_id:terminalId,store_id:storeId,idempotency_key:idempotencyKey,
    payload_hash:sale.payload_hash,do_name:`${tenantId}:${terminalId}`,sale,
    edge_received_at:new Date().toISOString(),receipt_id:randomUUID()
  };

  const first=await commitSale(runtimeEnv,message);
  const duplicate=await commitSale(runtimeEnv,message);
  if(first!=="committed"||duplicate!=="duplicate") throw new Error("POSTGRES_IDEMPOTENCY_ASSERTION_FAILED");

  const persisted=await admin.query(
    `SELECT s.total_minor,s.catalog_version,sl.unit_price_minor,sl.signed_unit_price_minor,
            sl.catalog_version AS line_catalog_version,p.unit_price_minor AS current_price
       FROM sales s JOIN sale_lines sl ON sl.tenant_id=s.tenant_id AND sl.sale_id=s.sale_id
       JOIN products p ON p.tenant_id=sl.tenant_id AND p.id=sl.product_id
      WHERE s.tenant_id=$1 AND s.sale_id=$2`,[tenantId,saleId]
  );
  const row=persisted.rows[0];
  if(!row||Number(row.total_minor)!==21400||Number(row.unit_price_minor)!==10000||
     Number(row.signed_unit_price_minor)!==10000||Number(row.catalog_version)!==catalogVersion||
     Number(row.line_catalog_version)!==catalogVersion||Number(row.current_price)!==20000){
    throw new Error("SIGNED_OFFLINE_PRICE_PERSISTENCE_ASSERTION_FAILED");
  }
  const audit=await admin.query(
    `SELECT metadata FROM audit_logs WHERE tenant_id=$1 AND entity_id=$2`,[tenantId,saleId]
  );
  const signedAudit=audit.rows[0]?.metadata?.signed_unit_prices?.[0];
  const stock=await admin.query(
    `SELECT b.quantity AS balance,l.quantity_delta,l.row_count
       FROM inventory_balances b
       JOIN (SELECT tenant_id,store_id,product_id,SUM(quantity_delta) AS quantity_delta,COUNT(*) AS row_count
             FROM inventory_ledger WHERE tenant_id=$1 AND store_id=$2 AND sale_id=$3 AND reason='POS_SALE'
             GROUP BY tenant_id,store_id,product_id) l
         ON l.tenant_id=b.tenant_id AND l.store_id=b.store_id AND l.product_id=b.product_id
      WHERE b.tenant_id=$1 AND b.store_id=$2 AND b.product_id=$4`,[tenantId,storeId,saleId,productId]
  );
  if(Number(signedAudit?.signed_unit_price_minor)!==10000||
     Number(stock.rows[0]?.balance)!==0||Number(stock.rows[0]?.quantity_delta)!==-2||Number(stock.rows[0]?.row_count)!==1){
    throw new Error("AUDIT_OR_INVENTORY_INTEGRITY_ASSERTION_FAILED");
  }

  // Exercise origin-authoritative permanent-failure recovery through the NOBYPASSRLS runtime role.
  async function makeRecoveryMessage(sequence:number):Promise<QueueSale> {
    const recoverySale:OfflineSale={
      idempotency_key:`recovery-${sequence}-${randomUUID()}`,payload_hash:"0".repeat(64),
      sale_id:randomUUID(),terminal_seq_no:sequence,
      hlc:{physical_ms:sale.hlc.physical_ms+sequence,logical:0},catalog_version:catalogVersion,
      signed_price_proofs:proofs,client_recorded_at:new Date().toISOString(),currency:"THB",
      lines:[{product_id:productId,quantity:1,unit_price_minor:10000,tax_bps:700}]
    };
    const {payload_hash:_ignored,...hashableRecoverySale}=recoverySale;
    recoverySale.payload_hash=await sha256Hex(canonicalize({
      tenant_id:tenantId,terminal_id:terminalId,sale:hashableRecoverySale
    }));
    return {
      tenant_id:tenantId,terminal_id:terminalId,store_id:storeId,idempotency_key:recoverySale.idempotency_key,
      payload_hash:recoverySale.payload_hash,do_name:`${tenantId}:${terminalId}`,
      sale:recoverySale,edge_received_at:new Date().toISOString(),receipt_id:randomUUID()
    };
  }
  async function expectRecoverableStockFailure(message:QueueSale):Promise<void> {
    let failure:unknown;
    try { await commitSale(runtimeEnv,message); }
    catch (error) { failure=error; }
    if (!(failure instanceof PermanentDataError) || !failure.sequenceFailureEligible ||
        failure.message!=="INSUFFICIENT_STOCK") {
      throw new Error("RECOVERY_FIXTURE_DID_NOT_FAIL_WITH_ELIGIBLE_INSUFFICIENT_STOCK");
    }
    const recorded=await recordFailedSequence(runtimeEnv,message,failure.message);
    if(recorded!=="recorded") throw new Error("FAILED_SEQUENCE_WAS_NOT_DURABLY_RECORDED");
    // The same envelope is delivered again by the DLQ consumer after the main
    // Queue consumer has already persisted the failure. This must be idempotent.
    const duplicateFailure=await recordFailedSequence(runtimeEnv,message,failure.message);
    if(duplicateFailure!=="recorded") throw new Error("DUPLICATE_DLQ_FAILURE_RECORD_WAS_NOT_IDEMPOTENT");
    const durableSnapshot=await admin.query<{sale_snapshot:OfflineSale|null}>(
      `SELECT sale_snapshot FROM terminal_sequence_failures
        WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=$3`,
      [message.tenant_id,message.terminal_id,message.sale.terminal_seq_no]
    );
    if(!durableSnapshot.rows[0]?.sale_snapshot ||
       canonicalize(durableSnapshot.rows[0].sale_snapshot)!==canonicalize(message.sale)) {
      throw new Error("FAILED_SEQUENCE_ORIGIN_SALE_SNAPSHOT_MISMATCH");
    }
  }

  console.log("[integration] sequence 2 RETRY and retry-generation checks");
  const retryMessage=await makeRecoveryMessage(2);
  await expectRecoverableStockFailure(retryMessage);

  // A durable failure blocks a sale until an exact, current RETRY authorization
  // is attached to the original immutable Queue envelope.
  let unauthorisedRetryRejected=false;
  try { await commitSale(runtimeEnv,retryMessage); }
  catch(error) {
    unauthorisedRetryRejected=error instanceof PermanentDataError &&
      error.message==="TERMINAL_SEQUENCE_RETRY_AUTHORIZATION_REQUIRED";
  }
  if(!unauthorisedRetryRejected) throw new Error("FAILED_SEQUENCE_COMMITTED_WITHOUT_RETRY_AUTHORIZATION");

  // The separate Recovery login must retain FORCE RLS and must not see another tenant's failure.
  const recoveryRlsProbe=new Client({connectionString:recoveryUrl});
  try {
    await recoveryRlsProbe.connect();
    const identity=await recoveryRlsProbe.query<{role:string}>("SELECT current_user AS role");
    if(identity.rows[0]?.role!=="prodx_pos_recovery") {
      throw new Error("RECOVERY_CONNECTION_DID_NOT_USE_DEDICATED_ROLE");
    }
    await recoveryRlsProbe.query("BEGIN");
    await recoveryRlsProbe.query("SELECT set_config('app.current_tenant_id',$1,true)",[randomUUID()]);
    const hiddenFailure=await recoveryRlsProbe.query(
      "SELECT COUNT(*)::int AS count FROM terminal_sequence_failures WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=2",
      [tenantId,terminalId]
    );
    if(Number(hiddenFailure.rows[0]?.count)!==0) {
      throw new Error("RECOVERY_ROLE_CROSSED_TENANT_RLS_BOUNDARY");
    }
    await recoveryRlsProbe.query("ROLLBACK");
  } catch (error) {
    await recoveryRlsProbe.query("ROLLBACK").catch(()=>undefined);
    throw error;
  } finally {
    await recoveryRlsProbe.end().catch(()=>undefined);
  }

  const retryInput={tenantId,terminalId,terminalSeqNo:2,disposition:"RETRY" as const,
    requestId:randomUUID(),actorSubject:"integration-recovery-admin",reason:"Retry after replenishing the test stock"};
  const retryResolution=await resolveFailedSequence(runtimeEnv,retryInput);
  if(retryResolution.outcome!=="RETRY"||retryResolution.checkpoint.last_committed_seq_no!==1||
     retryResolution.checkpoint.last_resolved_seq_no!==1) {
    throw new Error("FAILED_SEQUENCE_RETRY_CHECKPOINT_ASSERTION_FAILED");
  }
  // A delayed duplicate DLQ delivery after an operator RETRY must not mark the
  // already re-enqueued DO receipt failed again.
  const delayedDlqReplay=await recordFailedSequence(runtimeEnv,retryMessage,"INSUFFICIENT_STOCK");
  if(delayedDlqReplay!=="retry") throw new Error("AUTHORIZED_RETRY_WAS_NOT_PRESERVED_DURING_DLQ_REPLAY");
  if(!retryResolution.resolution_id) throw new Error("RETRY_RESOLUTION_ID_MISSING");
  retryMessage.recovery_resolution_id=retryResolution.resolution_id;
  const failedRetryAttempt=await recordFailedSequence(runtimeEnv,retryMessage,"INSUFFICIENT_STOCK");
  const duplicateFailedRetryAttempt=await recordFailedSequence(runtimeEnv,retryMessage,"INSUFFICIENT_STOCK");
  if(failedRetryAttempt!=="retry_failed"||duplicateFailedRetryAttempt!=="retry_failed") {
    throw new Error("AUTHORIZED_RETRY_FAILURE_WAS_NOT_DURABLY_AUDITED_IDEMPOTENTLY");
  }
  const retryAuditSnapshot=await admin.query(
    `SELECT
       (SELECT COUNT(*)::int FROM terminal_sequence_resolutions
         WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=2
           AND resolution_id=$3) AS resolutions,
       (SELECT COUNT(*)::int FROM terminal_sequence_retry_failures
         WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=2
           AND resolution_id=$3) AS retry_failures,
       (SELECT COUNT(*)::int FROM audit_logs
         WHERE tenant_id=$1 AND action='POS_TERMINAL_SEQUENCE_RETRY_FAILED'
           AND metadata->>'resolution_id'=$3::text) AS retry_failure_audits`,
    [tenantId,terminalId,retryResolution.resolution_id]
  );
  const failedRetryCheckpoint=await resolveFailedSequence(runtimeEnv,retryInput);
  if(failedRetryCheckpoint.outcome!=="FAILED"||
     failedRetryCheckpoint.resolution_id!==retryResolution.resolution_id||
     failedRetryCheckpoint.checkpoint.terminal_failures.find((failure)=>failure.terminal_seq_no===2)?.outcome!=="FAILED") {
    throw new Error("IDEMPOTENT_RETRY_REQUEST_DID_NOT_REPORT_CURRENT_FAILED_OUTCOME");
  }
  const failedRetryReplay=await resolveFailedSequence(runtimeEnv,retryInput);
  const retryAuditAfterReplay=await admin.query(
    `SELECT
       (SELECT COUNT(*)::int FROM terminal_sequence_resolutions
         WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=2
           AND resolution_id=$3) AS resolutions,
       (SELECT COUNT(*)::int FROM terminal_sequence_retry_failures
         WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=2
           AND resolution_id=$3) AS retry_failures,
       (SELECT COUNT(*)::int FROM audit_logs
         WHERE tenant_id=$1 AND action='POS_TERMINAL_SEQUENCE_RETRY_FAILED'
           AND metadata->>'resolution_id'=$3::text) AS retry_failure_audits`,
    [tenantId,terminalId,retryResolution.resolution_id]
  );
  if(failedRetryReplay.outcome!=="FAILED"||
     failedRetryReplay.resolution_id!==retryResolution.resolution_id||
     JSON.stringify(retryAuditAfterReplay.rows[0])!==JSON.stringify(retryAuditSnapshot.rows[0])||
     Number(retryAuditAfterReplay.rows[0].resolutions)!==1||
     Number(retryAuditAfterReplay.rows[0].retry_failures)!==1||
     Number(retryAuditAfterReplay.rows[0].retry_failure_audits)!==1) {
    throw new Error("FAILED_REQUEST_REPLAY_CREATED_DUPLICATE_RESOLUTION_OR_AUDIT");
  }
  const retryAgainInput={...retryInput,requestId:randomUUID(),reason:"Retry again after confirming the replenishment operation"};
  const retryAgainResolution=await resolveFailedSequence(runtimeEnv,retryAgainInput);
  if(retryAgainResolution.outcome!=="RETRY"||
     retryAgainResolution.checkpoint.terminal_failures.find((failure)=>failure.terminal_seq_no===2)?.outcome!=="RETRY") {
    throw new Error("SECOND_RETRY_AUTHORIZATION_DID_NOT_SUPERSEDE_FAILED_ATTEMPT");
  }
  if(!retryAgainResolution.resolution_id) throw new Error("SECOND_RETRY_RESOLUTION_ID_MISSING");
  // The prior RETRY generation is stale even though its payload identity is exact.
  let staleRetryCommitRejected=false;
  try { await commitSale(runtimeEnv,retryMessage); }
  catch(error) {
    staleRetryCommitRejected=error instanceof PermanentDataError &&
      error.message==="TERMINAL_SEQUENCE_RETRY_AUTHORIZATION_REQUIRED";
  }
  if(!staleRetryCommitRejected) throw new Error("STALE_RETRY_GENERATION_COMMITTED_SALE");
  const staleRetryDelivery=await recordFailedSequence(runtimeEnv,retryMessage,"INSUFFICIENT_STOCK");
  if(staleRetryDelivery!=="retry") throw new Error("STALE_RETRY_GENERATION_WAS_NOT_FENCED");
  retryMessage.recovery_resolution_id=retryAgainResolution.resolution_id;
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(
    "SELECT set_config('app.inventory_actor_id',$1,true), set_config('app.inventory_payload_hash',$2,true)",
    [terminalId,randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,"").slice(0,32)]
  );
  await admin.query(
    `INSERT INTO inventory_ledger(tenant_id,store_id,product_id,reference_id,quantity_delta,reason)
     VALUES($1,$2,$3,$4,1,'OPENING_BALANCE')`,[tenantId,storeId,productId,randomUUID()]
  );
  await admin.query("COMMIT");
  const retryCommit=await commitSale(runtimeEnv,retryMessage);
  if(retryCommit!=="committed") throw new Error("ORIGIN_AUTHORIZED_RETRY_DID_NOT_COMMIT");
  const retryReplay=await resolveFailedSequence(runtimeEnv,retryInput);
  if(retryReplay.outcome!=="COMMITTED"||retryReplay.resolution_id!==retryResolution.resolution_id||
     retryReplay.checkpoint.last_committed_seq_no!==2||retryReplay.checkpoint.last_resolved_seq_no!==2) {
    throw new Error("IDEMPOTENT_RETRY_REQUEST_DID_NOT_REPORT_CURRENT_COMMITTED_OUTCOME");
  }

  console.log("[integration] sequence 3 VOID and identity checks");
  const voidMessage=await makeRecoveryMessage(3);
  await expectRecoverableStockFailure(voidMessage);
  const voidResolution=await resolveFailedSequence(runtimeEnv,{
    tenantId,terminalId,terminalSeqNo:3,disposition:"VOID",requestId:randomUUID(),
    actorSubject:"integration-recovery-admin",reason:"Void the permanently rejected test sale"
  });
  if(voidResolution.outcome!=="VOIDED"||voidResolution.checkpoint.last_committed_seq_no!==2||
     voidResolution.checkpoint.last_resolved_seq_no!==3||
     voidResolution.checkpoint.terminal_failures.find((failure)=>failure.terminal_seq_no===3)?.outcome!=="VOIDED") {
    throw new Error("ORIGIN_AUTHORIZED_VOID_CHECKPOINT_ASSERTION_FAILED");
  }
  if(await commitSale(runtimeEnv,voidMessage)!=="voided"||
     await recordFailedSequence(runtimeEnv,voidMessage,"INSUFFICIENT_STOCK")!=="voided") {
    throw new Error("VOIDED_SEQUENCE_REPLAY_WAS_NOT_IDEMPOTENT");
  }

  // CRITICAL #2: VOID identity validation must reject forged/mismatched/cross-scope replays.
  // 1) Different sale on VOIDed sequence 3 -> TERMINAL_SEQUENCE_ALREADY_RESOLVED
  const differentSaleOnVoidedSeq=await makeRecoveryMessage(3);
  let differentSaleRejected=false;
  try { await commitSale(runtimeEnv,differentSaleOnVoidedSeq); }
  catch (error) {
    differentSaleRejected=error instanceof PermanentDataError &&
      error.message==="TERMINAL_SEQUENCE_ALREADY_RESOLVED";
  }
  if(!differentSaleRejected) throw new Error("DIFFERENT_SALE_ON_VOIDED_SEQUENCE_WAS_ACCEPTED");

  // 2) Same idempotency key with different payload on VOIDed sequence 3 -> IDEMPOTENCY_PAYLOAD_MISMATCH
  const tamperedVoidSale:OfflineSale={
    ...voidMessage.sale,
    sale_id:randomUUID(),
    payload_hash:"0".repeat(64)
  };
  const {payload_hash:_tIgn,...tamperedHashable}=tamperedVoidSale;
  tamperedVoidSale.payload_hash=await sha256Hex(canonicalize({
    tenant_id:tenantId,terminal_id:terminalId,sale:tamperedHashable
  }));
  const tamperedVoidMessage:QueueSale={
    ...voidMessage,
    payload_hash:tamperedVoidSale.payload_hash,
    sale:tamperedVoidSale
  };
  let sameKeyDiffPayloadRejected=false;
  try { await commitSale(runtimeEnv,tamperedVoidMessage); }
  catch (error) {
    sameKeyDiffPayloadRejected=error instanceof PermanentDataError &&
      error.message==="IDEMPOTENCY_PAYLOAD_MISMATCH";
  }
  if(!sameKeyDiffPayloadRejected) throw new Error("VOIDED_SAME_KEY_DIFFERENT_PAYLOAD_WAS_ACCEPTED");

  // 3) Cross-store VOID replay must be rejected (never return "voided")
  let crossStoreVoidRejected=false;
  try { await commitSale(runtimeEnv,{...voidMessage,store_id:randomUUID()}); }
  catch (error) {
    crossStoreVoidRejected=error instanceof PermanentDataError &&
      (error.message==="TERMINAL_STORE_MAPPING_MISMATCH" || error.message==="TERMINAL_SEQUENCE_ALREADY_RESOLVED");
  }
  if(!crossStoreVoidRejected) throw new Error("CROSS_STORE_VOID_REPLAY_WAS_ACCEPTED");

  // 4) Cross-terminal and cross-tenant VOID replays must be rejected
  for (const crossScopeMsg of [
    {...voidMessage,terminal_id:randomUUID()},
    {...voidMessage,tenant_id:randomUUID()}
  ]) {
    let crossScopeRejected=false;
    try { await commitSale(runtimeEnv,crossScopeMsg); }
    catch { crossScopeRejected=true; }
    if(!crossScopeRejected) throw new Error("CROSS_SCOPE_VOID_REPLAY_WAS_ACCEPTED");
  }

  // Negative scope checks must not reveal another tenant's failure or permit
  // a recovery request against a terminal with no matching durable failure.
  for (const [wrongTenant,wrongTerminal] of [
    [randomUUID(),terminalId],
    [tenantId,randomUUID()]
  ] as const) {
    let notFound=false;
    try {
      await resolveFailedSequence(runtimeEnv,{
        tenantId:wrongTenant,terminalId:wrongTerminal,terminalSeqNo:3,
        disposition:"VOID",requestId:randomUUID(),
        actorSubject:"integration-recovery-admin",reason:"Negative scope test"
      });
    } catch (error) {
      notFound=error instanceof Error&&error.message==="TERMINAL_SEQUENCE_FAILURE_NOT_FOUND";
    }
    if(!notFound) throw new Error("RECOVERY_SCOPE_MISMATCH_WAS_NOT_REJECTED");
  }
  let emptyReasonRejected=false;
  try {
    await resolveFailedSequence(runtimeEnv,{
      tenantId,terminalId,terminalSeqNo:3,disposition:"VOID",requestId:randomUUID(),
      actorSubject:"integration-recovery-admin",reason:"   "
    });
  } catch (error) {
    emptyReasonRejected=error instanceof Error&&error.message==="INVALID_TERMINAL_SEQUENCE_RECOVERY_REQUEST";
  }
  if(!emptyReasonRejected) throw new Error("EMPTY_RECOVERY_REASON_WAS_ACCEPTED");

  // Reusing a request ID with changed intent must fail closed, even after the
  // original RETRY has committed its sale.
  let requestConflictRejected=false;
  try {
    await resolveFailedSequence(runtimeEnv,{
      ...retryInput,reason:"Changed reason under an already-used request ID"
    });
  } catch (error) {
    requestConflictRejected=error instanceof Error&&
      error.message==="TERMINAL_SEQUENCE_RECOVERY_REQUEST_ID_CONFLICT";
  }
  if(!requestConflictRejected) throw new Error("RECOVERY_REQUEST_ID_CONFLICT_WAS_NOT_REJECTED");

  // Two concurrent identical VOID requests must serialize on the origin
  // checkpoint and converge on one immutable resolution/audit identity.
  console.log("[integration] sequence 4 concurrent VOID requests");
  const concurrentVoidMessage=await makeRecoveryMessage(4);
  await expectRecoverableStockFailure(concurrentVoidMessage);
  const concurrentVoidInput={
    tenantId,terminalId,terminalSeqNo:4,disposition:"VOID" as const,
    requestId:randomUUID(),actorSubject:"integration-recovery-admin",
    reason:"Concurrent idempotent operator VOID"
  };
  const [voidA,voidB]=await Promise.all([
    resolveFailedSequence(runtimeEnv,concurrentVoidInput),
    resolveFailedSequence(runtimeEnv,concurrentVoidInput)
  ]);
  if(voidA.outcome!=="VOIDED"||voidB.outcome!=="VOIDED"||
     !voidA.resolution_id||voidA.resolution_id!==voidB.resolution_id||
     voidA.checkpoint.last_resolved_seq_no!==4||voidB.checkpoint.last_resolved_seq_no!==4) {
    throw new Error("CONCURRENT_RECOVERY_REQUEST_IDEMPOTENCY_FAILED");
  }
  const voidCount=await admin.query(
    `SELECT COUNT(*)::integer AS count FROM terminal_sequence_resolutions
      WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=4 AND disposition='VOID'`,
    [tenantId,terminalId]
  );
  if(Number(voidCount.rows[0]?.count)!==1) throw new Error("CONCURRENT_VOID_CREATED_DUPLICATE_RESOLUTIONS");

  // HIGH #5: Commit Sale 5 after Sale 1, Sale 2, VOID 3, VOID 4 -> last_committed_seq_no=5, last_resolved_seq_no=5.
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(
    "SELECT set_config('app.inventory_actor_id',$1,true), set_config('app.inventory_payload_hash',$2,true)",
    [terminalId,randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,"").slice(0,32)]
  );
  await admin.query(
    `INSERT INTO inventory_ledger(tenant_id,store_id,product_id,reference_id,quantity_delta,reason)
     VALUES($1,$2,$3,$4,1,'OPENING_BALANCE')`,[tenantId,storeId,productId,randomUUID()]
  );
  await admin.query("COMMIT");
  console.log("[integration] sequence 5 sale after VOID checkpoint");
  const postVoidSale5=await makeRecoveryMessage(5);
  const postVoidCommit=await commitSale(runtimeEnv,postVoidSale5);
  if(postVoidCommit!=="committed") throw new Error("SALE_AFTER_VOID_DID_NOT_COMMIT");
  const checkpointAfterSale5=await admin.query(
    `SELECT last_committed_seq_no,last_resolved_seq_no,last_hlc_physical_ms,last_resolved_hlc_physical_ms
       FROM terminal_sync_state WHERE tenant_id=$1 AND terminal_id=$2`,
    [tenantId,terminalId]
  );
  const cp5=checkpointAfterSale5.rows[0];
  if(Number(cp5?.last_committed_seq_no)!==5||Number(cp5?.last_resolved_seq_no)!==5||
     Number(cp5?.last_resolved_hlc_physical_ms)<Number(cp5?.last_hlc_physical_ms)) {
    throw new Error("POST_VOID_SALE5_CHECKPOINT_ASSERTION_FAILED");
  }

  // REV-002: a sale commit racing an operator VOID must converge on exactly
  // one terminal outcome. The winner is serialized by terminal_sync_state FOR UPDATE.
  async function adjustTestInventory(delta:number):Promise<void> {
    if (!Number.isSafeInteger(delta) || delta===0) throw new Error("INVALID_TEST_INVENTORY_DELTA");
    await admin.query("BEGIN");
    await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    await admin.query(
      "SELECT set_config('app.inventory_actor_id',$1,true), set_config('app.inventory_payload_hash',$2,true)",
      [terminalId,randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,"").slice(0,32)]
    );
    await admin.query(
      `INSERT INTO inventory_ledger(tenant_id,store_id,product_id,reference_id,quantity_delta,reason)
       VALUES($1,$2,$3,$4,$5,'STOCK_ADJUSTMENT')`,
      [tenantId,storeId,productId,randomUUID(),delta]
    );
    await admin.query("COMMIT");
  }

  console.log("[integration] REV-002 commit versus VOID race, sequence 6");
  const commitVoidMessage=await makeRecoveryMessage(6);
  await expectRecoverableStockFailure(commitVoidMessage);
  await adjustTestInventory(1);
  const commitVoidInput={
    tenantId,terminalId,terminalSeqNo:6,disposition:"VOID" as const,
    requestId:randomUUID(),actorSubject:"integration-recovery-admin",
    reason:"Race exact sale commit against operator VOID"
  };
  const [commitVoidSettled,voidRaceSettled]=await Promise.allSettled([
    commitSale(runtimeEnv,commitVoidMessage),
    resolveFailedSequence(runtimeEnv,commitVoidInput)
  ]);
  if (voidRaceSettled.status==="rejected") {
    throw new Error(`COMMIT_VS_VOID_RESOLUTION_FAILED:${voidRaceSettled.reason instanceof Error?voidRaceSettled.reason.message:"unknown"}`);
  }
  const voidRaceResult=voidRaceSettled.value;
  let commitVoidResult:"committed"|"duplicate"|"voided";
  if (commitVoidSettled.status==="fulfilled") {
    commitVoidResult=commitVoidSettled.value;
  } else if (
    commitVoidSettled.reason instanceof PermanentDataError &&
    commitVoidSettled.reason.message==="TERMINAL_SEQUENCE_RETRY_AUTHORIZATION_REQUIRED" &&
    voidRaceResult.outcome==="VOIDED"
  ) {
    // If the commit obtains terminal_sync_state FOR UPDATE before the VOID,
    // it must fail closed because the sequence already has an unresolved failure.
    // Once the competing VOID commits, that rejected sale is the same final VOIDED
    // outcome as the opposite lock order; do not treat the expected denial as a
    // race failure or weaken the assertion to accept arbitrary commit errors.
    commitVoidResult="voided";
  } else {
    throw new Error(`COMMIT_VS_VOID_COMMIT_FAILED:${commitVoidSettled.reason instanceof Error?commitVoidSettled.reason.message:"unknown"}`);
  }
  if ((commitVoidResult!=="committed" && commitVoidResult!=="voided") ||
      (voidRaceResult.outcome!=="COMMITTED" && voidRaceResult.outcome!=="VOIDED") ||
      (commitVoidResult==="committed" && voidRaceResult.outcome!=="COMMITTED") ||
      (commitVoidResult==="voided" && voidRaceResult.outcome!=="VOIDED")) {
    throw new Error("COMMIT_VS_VOID_RACE_DID_NOT_CONVERGE");
  }
  const commitVoidAudit=await admin.query(
    `SELECT
       (SELECT COUNT(*)::int FROM sales WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=6) AS sales,
       (SELECT COUNT(*)::int FROM terminal_sequence_resolutions
         WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=6 AND disposition='VOID') AS voids,
       (SELECT last_committed_seq_no FROM terminal_sync_state WHERE tenant_id=$1 AND terminal_id=$2) AS committed,
       (SELECT last_resolved_seq_no FROM terminal_sync_state WHERE tenant_id=$1 AND terminal_id=$2) AS resolved`,
    [tenantId,terminalId]
  );
  const commitVoidState=commitVoidAudit.rows[0];
  if (Number(commitVoidState?.sales)!==(commitVoidResult==="committed"?1:0) ||
      Number(commitVoidState?.voids)!==(commitVoidResult==="voided"?1:0) ||
      Number(commitVoidState?.committed)!==(commitVoidResult==="committed"?6:5) ||
      Number(commitVoidState?.resolved)!==6) {
    throw new Error("COMMIT_VS_VOID_CREATED_OVERLAPPING_OR_INCOMPLETE_OUTCOMES");
  }

  // Leave the shared fixture product at zero stock so sequence 7 first fails,
  // then race an exact commit with the operator RETRY authorization.
  const balanceBeforeRetryRace=await admin.query(
    `SELECT quantity FROM inventory_balances WHERE tenant_id=$1 AND store_id=$2 AND product_id=$3`,
    [tenantId,storeId,productId]
  );
  const quantityBeforeRetryRace=Number(balanceBeforeRetryRace.rows[0]?.quantity ?? 0);
  if (quantityBeforeRetryRace>0) await adjustTestInventory(-quantityBeforeRetryRace);
  console.log("[integration] REV-002 commit versus RETRY race, sequence 7");
  const commitRetryMessage=await makeRecoveryMessage(7);
  await expectRecoverableStockFailure(commitRetryMessage);
  await adjustTestInventory(1);
  const commitRetryInput={
    tenantId,terminalId,terminalSeqNo:7,disposition:"RETRY" as const,
    requestId:randomUUID(),actorSubject:"integration-recovery-admin",
    reason:"Race exact sale commit against operator RETRY"
  };
  const [commitRetrySettled,retryRaceSettled]=await Promise.allSettled([
    commitSale(runtimeEnv,commitRetryMessage),
    resolveFailedSequence(runtimeEnv,commitRetryInput)
  ]);
  if (commitRetrySettled.status!=="rejected" ||
      !(commitRetrySettled.reason instanceof PermanentDataError) ||
      commitRetrySettled.reason.message!=="TERMINAL_SEQUENCE_RETRY_AUTHORIZATION_REQUIRED") {
    throw new Error("COMMIT_VS_RETRY_RACE_ALLOWED_UNAUTHORIZED_SALE");
  }
  if (retryRaceSettled.status!=="fulfilled" || retryRaceSettled.value.outcome!=="RETRY" ||
      !retryRaceSettled.value.resolution_id) {
    throw new Error(`COMMIT_VS_RETRY_RESOLUTION_FAILED:${retryRaceSettled.status==="rejected"&&retryRaceSettled.reason instanceof Error?retryRaceSettled.reason.message:"missing RETRY resolution"}`);
  }
  const retryRaceResult=retryRaceSettled.value;
  commitRetryMessage.recovery_resolution_id=retryRaceResult.resolution_id!;
  const authorizedRetryResult=await commitSale(runtimeEnv,commitRetryMessage);
  if(authorizedRetryResult!=="committed"&&authorizedRetryResult!=="duplicate")
    throw new Error("AUTHORIZED_RETRY_DID_NOT_COMMIT");
  const retryRaceReplay=await resolveFailedSequence(runtimeEnv,commitRetryInput);
  const retryRaceState=await admin.query(
    `SELECT COUNT(*)::int AS sales,
            (SELECT last_committed_seq_no FROM terminal_sync_state WHERE tenant_id=$1 AND terminal_id=$2) AS committed,
            (SELECT last_resolved_seq_no FROM terminal_sync_state WHERE tenant_id=$1 AND terminal_id=$2) AS resolved
       FROM sales WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=7`,
    [tenantId,terminalId]
  );
  if (retryRaceReplay.outcome!=="COMMITTED" || Number(retryRaceState.rows[0]?.sales)!==1 ||
      Number(retryRaceState.rows[0]?.committed)!==7 || Number(retryRaceState.rows[0]?.resolved)!==7) {
    throw new Error("COMMIT_VS_RETRY_RACE_DID_NOT_CONVERGE_TO_ONE_COMMITTED_SALE");
  }

  // Legacy failure rows without an immutable sale snapshot may be VOIDed, but
  // must never be authorized for RETRY because the exact payload cannot be restored.
  const snapshotlessMessage=await makeRecoveryMessage(8);
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  const snapshotlessFailure=await admin.query<{id:string}>(
    `INSERT INTO terminal_sequence_failures
      (tenant_id,terminal_id,store_id,terminal_seq_no,sale_id,idempotency_key,receipt_id,
       payload_hash,hlc_physical_ms,hlc_logical,failure_code,failure_metadata,failed_at)
     VALUES($1,$2,$3,8,$4,$5,$6,$7,$8,$9,'LEGACY_SNAPSHOTLESS_CI',
       $10::jsonb,now()) RETURNING id::text AS id`,
    [tenantId,terminalId,storeId,snapshotlessMessage.sale.sale_id,snapshotlessMessage.idempotency_key,
     snapshotlessMessage.receipt_id,snapshotlessMessage.payload_hash,snapshotlessMessage.sale.hlc.physical_ms,
     snapshotlessMessage.sale.hlc.logical,JSON.stringify({
       edge_received_at:snapshotlessMessage.edge_received_at,do_name:snapshotlessMessage.do_name,
       store_id:storeId,terminal_id:terminalId,sale_id:snapshotlessMessage.sale.sale_id,
       idempotency_key:snapshotlessMessage.idempotency_key,receipt_id:snapshotlessMessage.receipt_id,
       failure_code:"LEGACY_SNAPSHOTLESS_CI"
     })]
  );
  await admin.query("COMMIT");
  const snapshotlessRetryInput={tenantId,terminalId,terminalSeqNo:8,disposition:"RETRY" as const,
    requestId:randomUUID(),actorSubject:"integration-recovery-admin",reason:"Snapshotless retry must fail closed"};
  let snapshotlessRetryRejected=false;
  try{await resolveFailedSequence(runtimeEnv,snapshotlessRetryInput);}
  catch(error){snapshotlessRetryRejected=error instanceof Error&&error.message==="TERMINAL_SEQUENCE_RETRY_SNAPSHOT_MISSING";}
  const snapshotlessRetryCount=await admin.query(
    `SELECT COUNT(*)::int AS resolutions FROM terminal_sequence_resolutions
      WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=8`,[tenantId,terminalId]
  );
  if(!snapshotlessRetryRejected||Number(snapshotlessRetryCount.rows[0]?.resolutions)!==0)
    throw new Error("SNAPSHOTLESS_FAILURE_WAS_AUTHORIZED_FOR_RETRY");

  // Simulate a legacy RETRY resolution that predates the snapshot guard. The
  // Worker commit boundary must reject it even when the Queue envelope carries
  // the exact old resolution ID and immutable sale identity.
  const legacyRetryResolutionId=randomUUID();
  const legacyRetryRequestId=randomUUID();
  const legacyRetryActorId=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(
    `INSERT INTO terminal_sequence_resolutions
      (resolution_id,tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,payload_hash,
       disposition,request_id,actor_id,actor_subject,reason)
     VALUES($1,$2,$3,8,$4,$5,$6,'RETRY',$7,$8,'ci-legacy-snapshotless','Legacy RETRY fixture')`,
    [legacyRetryResolutionId,tenantId,terminalId,snapshotlessFailure.rows[0]!.id,
     snapshotlessMessage.idempotency_key,snapshotlessMessage.payload_hash,legacyRetryRequestId,legacyRetryActorId]
  );
  await admin.query(
    `INSERT INTO audit_logs
      (tenant_id,actor_type,actor_id,action,entity_type,entity_id,payload_hash,catalog_version,metadata,created_at)
     VALUES($1,'POS_SYNC_RECOVERY_OPERATOR',$2,'POS_TERMINAL_SEQUENCE_RETRY_AUTHORIZED',
       'TERMINAL_SEQUENCE_FAILURE',$3,$4,NULL,$5::jsonb,now())`,
    [tenantId,legacyRetryActorId,snapshotlessFailure.rows[0]!.id,snapshotlessMessage.payload_hash,
     JSON.stringify({terminal_id:terminalId,store_id:storeId,terminal_seq_no:8,
       sale_id:snapshotlessMessage.sale.sale_id,idempotency_key:snapshotlessMessage.idempotency_key,
       receipt_id:snapshotlessMessage.receipt_id,failure_code:'LEGACY_SNAPSHOTLESS_CI',
       disposition:'RETRY',request_id:legacyRetryRequestId,resolution_id:legacyRetryResolutionId,
       actor_subject:'ci-legacy-snapshotless',reason:'Legacy RETRY fixture'})]
  );
  await admin.query("COMMIT");
  snapshotlessMessage.recovery_resolution_id=legacyRetryResolutionId;
  const readSnapshotlessCommitEffects=()=>admin.query(
    `SELECT
       (SELECT count(*)::int FROM sales WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=8) AS sales,
       (SELECT count(*)::int FROM pos_idempotency WHERE tenant_id=$1 AND terminal_id=$2 AND idempotency_key=$3) AS idempotency,
       (SELECT count(*)::int FROM sale_lines WHERE tenant_id=$1 AND sale_id=$4) AS sale_lines,
       (SELECT count(*)::int FROM inventory_ledger WHERE tenant_id=$1 AND reference_id=$4) AS inventory,
       (SELECT count(*)::int FROM audit_logs
         WHERE tenant_id=$1 AND entity_id=$4 AND action='POS_SALE_COMMITTED') AS sale_committed_audit,
       st.store_id::text AS checkpoint_store_id,
       st.last_committed_seq_no::text AS checkpoint_last_committed_seq_no,
       st.last_resolved_seq_no::text AS checkpoint_last_resolved_seq_no,
       st.last_hlc_physical_ms::text AS checkpoint_last_hlc_physical_ms,
       st.last_hlc_logical::text AS checkpoint_last_hlc_logical,
       st.last_resolved_hlc_physical_ms::text AS checkpoint_last_resolved_hlc_physical_ms,
       st.last_resolved_hlc_logical::text AS checkpoint_last_resolved_hlc_logical,
       st.updated_at::text AS checkpoint_updated_at
      FROM terminal_sync_state st
     WHERE st.tenant_id=$1 AND st.terminal_id=$2`,
    [tenantId,terminalId,snapshotlessMessage.idempotency_key,snapshotlessMessage.sale.sale_id]
  );
  const snapshotlessEffectsBefore=await readSnapshotlessCommitEffects();
  if(snapshotlessEffectsBefore.rows.length!==1)
    throw new Error("SNAPSHOTLESS_BASELINE_CHECKPOINT_MISSING");
  let snapshotlessLegacyCommitRejected=false;
  try{await commitSale(runtimeEnv,snapshotlessMessage);}
  catch(error){snapshotlessLegacyCommitRejected=error instanceof PermanentDataError&&
    error.message==="TERMINAL_SEQUENCE_RETRY_AUTHORIZATION_REQUIRED";}
  const snapshotlessEffectsAfter=await readSnapshotlessCommitEffects();
  const beforeBlockedEffects=snapshotlessEffectsBefore.rows[0];
  const afterBlockedEffects=snapshotlessEffectsAfter.rows[0];
  const checkpointUnchanged=!!afterBlockedEffects&&
    JSON.stringify(beforeBlockedEffects)===JSON.stringify(afterBlockedEffects);
  if(!snapshotlessLegacyCommitRejected||!afterBlockedEffects||
     Number(afterBlockedEffects.sales)!==0||Number(afterBlockedEffects.idempotency)!==0||
     Number(afterBlockedEffects.sale_lines)!==0||Number(afterBlockedEffects.inventory)!==0||
     Number(afterBlockedEffects.sale_committed_audit)!==0||!checkpointUnchanged)
    throw new Error("SNAPSHOTLESS_LEGACY_RETRY_COMMITTED_FINANCIAL_AUDIT_OR_CHECKPOINT_EFFECTS");

  const snapshotlessVoid=await resolveFailedSequence(runtimeEnv,{
    ...snapshotlessRetryInput,disposition:"VOID",requestId:randomUUID(),
    reason:"VOID legacy failure that has no restorable payload"
  });
  if(snapshotlessVoid.outcome!=="VOIDED"||snapshotlessVoid.checkpoint.last_resolved_seq_no!==8)
    throw new Error("SNAPSHOTLESS_FAILURE_COULD_NOT_BE_SAFELY_VOIDED");

  // Equal HLC tuples are not strictly monotonic. The DO, CTE and checkpoint
  // trigger must all reject an equal tuple for the next terminal sequence.
  const equalHlcMessage=await makeRecoveryMessage(9);
  equalHlcMessage.sale.hlc={...snapshotlessMessage.sale.hlc};
  const {payload_hash:_equalOldHash,...equalHashableSale}=equalHlcMessage.sale;
  const equalHlcHash=await sha256Hex(canonicalize({
    tenant_id:tenantId,terminal_id:terminalId,sale:equalHashableSale
  }));
  equalHlcMessage.sale.payload_hash=equalHlcHash;
  equalHlcMessage.payload_hash=equalHlcHash;
  let equalHlcRejected=false;
  try{await commitSale(runtimeEnv,equalHlcMessage);}
  catch(error){equalHlcRejected=error instanceof PermanentDataError&&error.message==="ORIGIN_HLC_REGRESSION";}
  const equalHlcSaleCount=await admin.query(
    `SELECT COUNT(*)::int AS count FROM sales
      WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=9`,[tenantId,terminalId]
  );
  if(!equalHlcRejected||Number(equalHlcSaleCount.rows[0]?.count)!==0)
    throw new Error("NON_INCREASING_HLC_TUPLE_WAS_ACCEPTED");

  // A transaction may start earlier but insert its resolution later. The
  // immutable generation mapping must reflect insertion order, not now()'s
  // transaction-start timestamp.
  const generationMessage=await makeRecoveryMessage(9);
  await expectRecoverableStockFailure(generationMessage);
  const generationFailure=await admin.query<{id:string}>(
    `SELECT id::text AS id FROM terminal_sequence_failures
      WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=9`,[tenantId,terminalId]
  );
  const generationFailureId=generationFailure.rows[0]?.id;
  if(!generationFailureId) throw new Error("RESOLUTION_GENERATION_FIXTURE_FAILURE_MISSING");
  const writerA=new Client({connectionString:recoveryUrl});
  const writerB=new Client({connectionString:recoveryUrl});
  const resolutionA=randomUUID(),resolutionB=randomUUID();
  const requestA=randomUUID(),requestB=randomUUID();
  const actorA=randomUUID(),actorB=randomUUID();
  const reasonA="Later insertion from older transaction";
  const reasonB="Earlier insertion from newer transaction";
  let writerATransaction=false,writerBTransaction=false;
  try{
    await writerA.connect();
    await writerA.query("BEGIN");writerATransaction=true;
    await writerA.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    await writerA.query("SELECT pg_sleep(0.15)");

    await writerB.connect();
    await writerB.query("BEGIN");writerBTransaction=true;
    await writerB.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    await writerB.query(
      `INSERT INTO terminal_sequence_resolutions
        (resolution_id,tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,payload_hash,
         disposition,request_id,actor_id,actor_subject,reason,created_at)
       VALUES($1,$2,$3,9,$4,$5,$6,'RETRY',$7,$8,'ci-generation-b',$9,now())`,
      [resolutionB,tenantId,terminalId,generationFailureId,generationMessage.idempotency_key,
       generationMessage.payload_hash,requestB,actorB,reasonB]
    );
    await writerB.query(
      `INSERT INTO audit_logs
        (tenant_id,actor_type,actor_id,action,entity_type,entity_id,payload_hash,catalog_version,metadata,created_at)
       VALUES($1,'POS_SYNC_RECOVERY_OPERATOR',$2,'POS_TERMINAL_SEQUENCE_RETRY_AUTHORIZED',
         'TERMINAL_SEQUENCE_FAILURE',$3,$4,NULL,$5::jsonb,now())`,
      [tenantId,actorB,generationFailureId,generationMessage.payload_hash,JSON.stringify({
        terminal_id:terminalId,store_id:storeId,terminal_seq_no:9,sale_id:generationMessage.sale.sale_id,
        idempotency_key:generationMessage.idempotency_key,receipt_id:generationMessage.receipt_id,
        failure_code:"INSUFFICIENT_STOCK",disposition:"RETRY",request_id:requestB,
        resolution_id:resolutionB,actor_subject:"ci-generation-b",reason:reasonB
      })]
    );
    await writerB.query("COMMIT");writerBTransaction=false;

    await writerA.query(
      `INSERT INTO terminal_sequence_resolutions
        (resolution_id,tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,payload_hash,
         disposition,request_id,actor_id,actor_subject,reason,created_at)
       VALUES($1,$2,$3,9,$4,$5,$6,'RETRY',$7,$8,'ci-generation-a',$9,now())`,
      [resolutionA,tenantId,terminalId,generationFailureId,generationMessage.idempotency_key,
       generationMessage.payload_hash,requestA,actorA,reasonA]
    );
    await writerA.query(
      `INSERT INTO audit_logs
        (tenant_id,actor_type,actor_id,action,entity_type,entity_id,payload_hash,catalog_version,metadata,created_at)
       VALUES($1,'POS_SYNC_RECOVERY_OPERATOR',$2,'POS_TERMINAL_SEQUENCE_RETRY_AUTHORIZED',
         'TERMINAL_SEQUENCE_FAILURE',$3,$4,NULL,$5::jsonb,now())`,
      [tenantId,actorA,generationFailureId,generationMessage.payload_hash,JSON.stringify({
        terminal_id:terminalId,store_id:storeId,terminal_seq_no:9,sale_id:generationMessage.sale.sale_id,
        idempotency_key:generationMessage.idempotency_key,receipt_id:generationMessage.receipt_id,
        failure_code:"INSUFFICIENT_STOCK",disposition:"RETRY",request_id:requestA,
        resolution_id:resolutionA,actor_subject:"ci-generation-a",reason:reasonA
      })]
    );
    await writerA.query("COMMIT");writerATransaction=false;
  }finally{
    if(writerBTransaction) await writerB.query("ROLLBACK").catch(()=>undefined);
    if(writerATransaction) await writerA.query("ROLLBACK").catch(()=>undefined);
    await writerB.end().catch(()=>undefined);
    await writerA.end().catch(()=>undefined);
  }
  const generationRows=await admin.query<{resolution_id:string;created_at:string;generation:string}>(
    `SELECT r.resolution_id::text AS resolution_id,r.created_at::text AS created_at,o.generation::text AS generation
       FROM terminal_sequence_resolutions r
       JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id
      WHERE r.tenant_id=$1 AND r.terminal_id=$2 AND r.terminal_seq_no=9
      ORDER BY o.generation DESC LIMIT 2`,[tenantId,terminalId]
  );
  if(generationRows.rows[0]?.resolution_id!==resolutionA||
     !(new Date(generationRows.rows[0]!.created_at).getTime()<
       new Date(generationRows.rows[1]!.created_at).getTime())||
     Number(generationRows.rows[0]?.generation)<=Number(generationRows.rows[1]?.generation))
    throw new Error("TERMINAL_RESOLUTION_GENERATION_DID_NOT_FOLLOW_INSERT_ORDER");
  const generationReader=new Client({connectionString:runtimeUrl});
  await generationReader.connect();
  try{
    await generationReader.query("BEGIN");
    await generationReader.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    const generationCheckpoint=await readTerminalCheckpoint(generationReader,tenantId,terminalId,storeId,[{terminal_seq_no:9}]);
    const latestGenerationFailure=generationCheckpoint.terminal_failures.find(failure=>failure.terminal_seq_no===9);
    if(latestGenerationFailure?.outcome!=="RETRY"||latestGenerationFailure.resolution_id!==resolutionA)
      throw new Error("CHECKPOINT_DID_NOT_USE_INSERTION_GENERATION_FOR_LATEST_RETRY");
    await generationReader.query("COMMIT");
  }catch(error){
    await generationReader.query("ROLLBACK").catch(()=>undefined);
    throw error;
  }finally{
    await generationReader.end().catch(()=>undefined);
  }

  // Reconciliation must inspect the latest disposition, not accept any historic
  // VOID. A later RETRY on a snapshotless failure is an integrity anomaly.
  const staleVoidMessage=await makeRecoveryMessage(10);
  await admin.query("BEGIN");
  try{
    await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    const staleVoidFailure=await admin.query<{id:string}>(
      `INSERT INTO terminal_sequence_failures
        (tenant_id,terminal_id,store_id,terminal_seq_no,sale_id,idempotency_key,receipt_id,
         payload_hash,hlc_physical_ms,hlc_logical,failure_code,failure_metadata,failed_at)
       VALUES($1,$2,$3,10,$4,$5,$6,$7,$8,$9,'LEGACY_SNAPSHOTLESS_ORDER_CI',
         $10::jsonb,now()) RETURNING id::text AS id`,
      [tenantId,terminalId,storeId,staleVoidMessage.sale.sale_id,staleVoidMessage.idempotency_key,
       staleVoidMessage.receipt_id,staleVoidMessage.payload_hash,staleVoidMessage.sale.hlc.physical_ms,
       staleVoidMessage.sale.hlc.logical,JSON.stringify({
         edge_received_at:staleVoidMessage.edge_received_at,do_name:staleVoidMessage.do_name,
         store_id:storeId,terminal_id:terminalId,sale_id:staleVoidMessage.sale.sale_id,
         idempotency_key:staleVoidMessage.idempotency_key,receipt_id:staleVoidMessage.receipt_id,
         failure_code:"LEGACY_SNAPSHOTLESS_ORDER_CI"
       })]
    );
    const staleVoidFailureId=staleVoidFailure.rows[0]?.id;
    if(!staleVoidFailureId) throw new Error("SNAPSHOTLESS_LATEST_DISPOSITION_FIXTURE_MISSING");
    for(const disposition of ["VOID","RETRY"] as const){
      await admin.query(
        `INSERT INTO terminal_sequence_resolutions
          (tenant_id,terminal_id,terminal_seq_no,failure_id,idempotency_key,payload_hash,
           disposition,request_id,actor_id,actor_subject,reason,created_at)
         VALUES($1,$2,10,$3,$4,$5,$6,$7,$8,$9,$10,now())`,
        [tenantId,terminalId,staleVoidFailureId,staleVoidMessage.idempotency_key,
         staleVoidMessage.payload_hash,disposition,randomUUID(),randomUUID(),
         `ci-snapshotless-${disposition.toLowerCase()}`,
         `fixture for latest disposition check: ${disposition}`]
      );
    }
    const staleVoidCheck=await admin.query<{count:number}>(
      `SELECT COUNT(*)::int AS count
         FROM terminal_sequence_failures f
        WHERE f.tenant_id=$1 AND f.terminal_id=$2 AND f.terminal_seq_no=10
          AND f.sale_snapshot IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM sales s
             WHERE s.tenant_id=f.tenant_id AND s.terminal_id=f.terminal_id
               AND s.terminal_seq_no=f.terminal_seq_no AND s.sale_id=f.sale_id
          )
          AND COALESCE((
            SELECT r.disposition
              FROM terminal_sequence_resolutions r
              JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id
             WHERE r.failure_id=f.id
             ORDER BY o.generation DESC LIMIT 1
          ),'') <> 'VOID'`,
      [tenantId,terminalId]
    );
    if(Number(staleVoidCheck.rows[0]?.count)!==1)
      throw new Error("RECONCILIATION_ACCEPTED_HISTORIC_VOID_WITH_LATER_SNAPSHOTLESS_RETRY");
  }finally{
    await admin.query("ROLLBACK").catch(()=>undefined);
  }

  const recoveryAudit=await admin.query(
    `SELECT action FROM audit_logs WHERE tenant_id=$1
      AND action IN ('POS_TERMINAL_SEQUENCE_FAILED','POS_TERMINAL_SEQUENCE_RETRY_AUTHORIZED',
                    'POS_TERMINAL_SEQUENCE_RETRY_FAILED','POS_TERMINAL_SEQUENCE_VOIDED')`,
    [tenantId]
  );
  const recoveryActions=recoveryAudit.rows.map((row)=>row.action);
  for(const action of ["POS_TERMINAL_SEQUENCE_FAILED","POS_TERMINAL_SEQUENCE_RETRY_AUTHORIZED","POS_TERMINAL_SEQUENCE_RETRY_FAILED","POS_TERMINAL_SEQUENCE_VOIDED"]) {
    if(!recoveryActions.includes(action)) throw new Error(`TERMINAL_RECOVERY_AUDIT_MISSING:${action}`);
  }

  // Two independent inventory adjustments race to consume the final unit.
  // The same ledger trigger protects POS sales and all other stock-out movements.
  const raceProductId=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(
    `INSERT INTO products(id,tenant_id,sku,name,unit_price_minor,tax_bps,version,active)
     VALUES($1,$2,$3,'Concurrent stock fixture',10000,700,1,true)`,
    [raceProductId,tenantId,`RACE-${raceProductId.slice(0,8)}`]
  );
  await admin.query(
    "SELECT set_config('app.inventory_actor_id',$1,true), set_config('app.inventory_payload_hash',$2,true)",
    [terminalId,randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,"").slice(0,32)]
  );
  await admin.query(
    `INSERT INTO inventory_ledger(tenant_id,store_id,product_id,reference_id,quantity_delta,reason)
     VALUES($1,$2,$3,$4,1,'OPENING_BALANCE')`,
    [tenantId,storeId,raceProductId,randomUUID()]
  );
  await admin.query("COMMIT");

  async function attemptFinalUnit(referenceId:string):Promise<"committed"|"rejected"> {
    const client=new Client({connectionString:adminUrl});
    await client.connect();
    try {
      await client.query("SET SESSION AUTHORIZATION prodx_inventory_admin");
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
      await client.query(
        "SELECT set_config('app.inventory_actor_id',$1,true), set_config('app.inventory_payload_hash',$2,true)",
        [terminalId,randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,"").slice(0,32)]
      );
      await client.query(
        `INSERT INTO inventory_ledger(tenant_id,store_id,product_id,reference_id,quantity_delta,reason)
         VALUES($1,$2,$3,$4,-1,'STOCK_ADJUSTMENT')`,
        [tenantId,storeId,raceProductId,referenceId]
      );
      await client.query("COMMIT");
      return "committed";
    } catch (error) {
      await client.query("ROLLBACK").catch(()=>undefined);
      const dbErr=error as {code?:string;message?:string};
      if (dbErr?.code==="PZ001" || (dbErr?.code==="23514" && String(dbErr.message??"").includes("INSUFFICIENT_STOCK"))) {
        return "rejected";
      }
      throw error;
    } finally {
      await client.end().catch(()=>undefined);
    }
  }
  const raceResults=await Promise.all([
    attemptFinalUnit(randomUUID()),
    attemptFinalUnit(randomUUID())
  ]);
  const raceBalance=await admin.query(
    `SELECT b.quantity,
            (SELECT COUNT(*) FROM inventory_ledger l WHERE l.tenant_id=$1 AND l.store_id=$2 AND l.product_id=$3 AND l.reason='STOCK_ADJUSTMENT') AS adjustment_count
       FROM inventory_balances b WHERE b.tenant_id=$1 AND b.store_id=$2 AND b.product_id=$3`,
    [tenantId,storeId,raceProductId]
  );
  if(raceResults.filter((value)=>value==="committed").length!==1||
     raceResults.filter((value)=>value==="rejected").length!==1||
     Number(raceBalance.rows[0]?.quantity)!==0||
     Number(raceBalance.rows[0]?.adjustment_count)!==1){
    throw new Error("CONCURRENT_INVENTORY_OVERSALE_GUARD_FAILED");
  }

  const rlsClient=new Client({connectionString:runtimeUrl});
  await rlsClient.connect();
  try{
    await rlsClient.query("BEGIN");
    await rlsClient.query("SELECT set_config('app.current_tenant_id',$1,true)",[randomUUID()]);
    const hidden=await rlsClient.query(`SELECT id FROM products WHERE id=$1`,[productId]);
    if(hidden.rowCount!==0) throw new Error("RLS_CROSS_TENANT_READ_LEAK");
    await rlsClient.query("ROLLBACK");
    const role=await rlsClient.query(`SELECT rolbypassrls,rolsuper FROM pg_roles WHERE rolname=current_user`);
    if(role.rows[0]?.rolbypassrls!==false||role.rows[0]?.rolsuper!==false) throw new Error("RUNTIME_ROLE_BYPASSES_RLS");
  }finally{await rlsClient.end();}

  console.log(JSON.stringify({
    result:"PASS",tenant_id:tenantId,terminal_id:terminalId,sale_id:saleId,
    committed_price_minor:10000,current_database_price_minor:20000,
    total_minor:21400,duplicate_result:duplicate,inventory_balance_after_ledger_trigger:0,
    concurrent_last_unit_results:raceResults,concurrent_inventory_balance:0,
    audit_catalog_version:catalogVersion,rls_cross_tenant_read:"blocked",mtls_certificate_mapping:"pass"
  },null,2));
}catch(error){
  console.error(error instanceof Error?error.message:"POSTGRES_INTEGRATION_FAILED");
  process.exitCode=1;
}finally{
  await admin.end().catch(()=>undefined);
}
