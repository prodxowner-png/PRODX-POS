import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { assertDisposableCiDatabaseTriple } from "./test-database-guard.js";
import { resolveQuarantinedSequence } from "../src/quarantine-recovery.js";
import { canonicalize, sha256Hex } from "../src/canonical.js";
import type { QueueSale } from "../src/contracts.js";
import { recordFailedSequence, recordQuarantinedFailure, resolveFailedSequence } from "../src/terminal-recovery.js";

const {adminUrl,runtimeUrl,recoveryUrl}=assertDisposableCiDatabaseTriple(
  process.env.ADMIN_DATABASE_URL ?? process.env.DATABASE_URL,
  process.env.RUNTIME_DATABASE_URL,
  process.env.RECOVERY_DATABASE_URL,
  "quarantine-recovery-integration.ts"
);
const admin=new Client({connectionString:adminUrl});
const recovery=new Client({connectionString:recoveryUrl});
const worker=new Client({connectionString:runtimeUrl});
const tenantId=randomUUID(),terminalId=randomUUID(),storeId=randomUUID();
const actorSubject="ci-quarantine-recovery-admin";
const env={
  HYPERDRIVE_DIRECT:{connectionString:runtimeUrl},
  HYPERDRIVE_RECOVERY:{connectionString:recoveryUrl}
} as unknown as Env;

async function seedQuarantine(sequence:number, trusted=true, targetTerminal=terminalId,
  hlcPhysicalMs=1700000000000,hlcLogical=0):Promise<string>{
  const quarantineId=randomUUID(),saleId=randomUUID(),receiptId=randomUUID(),key=`ci-quarantine-${sequence}-${randomUUID()}`;
  await admin.query(
    `INSERT INTO terminal_sequence_quarantines
      (quarantine_id,tenant_id,terminal_id,idempotency_key,receipt_id,terminal_seq_no,payload_hash,
       failure_code,failure_metadata,store_id,sale_id,hlc_physical_ms,hlc_logical,edge_received_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,'CI_POISON','{"ci_fixture":true}'::jsonb,$8,$9,$10,$11,now())`,
    [quarantineId,tenantId,targetTerminal,key,receiptId,sequence,trusted?"a".repeat(64):null,
      trusted?storeId:null,trusted?saleId:null,hlcPhysicalMs,hlcLogical]
  );
  return quarantineId;
}

async function seedResolutionFixture(
  fixtureTenantId:string,fixtureTerminalId:string,fixtureStoreId:string,marker:string
):Promise<string>{
  const failureId=randomUUID(),saleId=randomUUID(),receiptId=randomUUID();
  const requestId=randomUUID();
  const edgeReceivedAt=new Date().toISOString();
  const doName=`${fixtureTenantId}:${fixtureTerminalId}`;
  const idempotencyKey=`ci-rls-${marker}-${randomUUID()}`;
  const payloadHash=(marker==="own"?"f":"e").repeat(64);
  await admin.query(
    `INSERT INTO terminal_sequence_failures
      (id,tenant_id,terminal_id,store_id,terminal_seq_no,sale_id,idempotency_key,receipt_id,
       payload_hash,hlc_physical_ms,hlc_logical,failure_code,failure_metadata,failed_at)
     VALUES($1,$2,$3,$4,1,$5,$6,$7,$8,1700000000999,0,'CI_RLS_FIXTURE',$9::jsonb,now())`,
    [failureId,fixtureTenantId,fixtureTerminalId,fixtureStoreId,saleId,idempotencyKey,receiptId,
      payloadHash,JSON.stringify({
        ci_fixture:true,tenant_scope:marker,edge_received_at:edgeReceivedAt,
        do_name:doName,store_id:fixtureStoreId
      })]
  );
  return requestId;
}

let adminConnected=false,recoveryConnected=false,workerConnected=false;
try{
  await admin.connect();adminConnected=true;
  const version=await admin.query<{server_version_num:string}>("SHOW server_version_num");
  if(Number(version.rows[0]?.server_version_num)<160000||Number(version.rows[0]?.server_version_num)>=170000)
    throw new Error("QUARANTINE_RECOVERY_REQUIRES_POSTGRESQL_16");
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`INSERT INTO pos_stores(id,tenant_id,name,is_default,active)
    VALUES($1,$2,'Quarantine VOID CI fixture',true,true)`,[storeId,tenantId]);
  const fingerprint=randomUUID().replace(/-/g,"").padEnd(64,"0");
  await admin.query(`INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
    VALUES($1,$2,$3,$4,true)`,[tenantId,terminalId,storeId,fingerprint]);
  await admin.query(`INSERT INTO terminal_sync_state
    (tenant_id,terminal_id,store_id,last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical)
    VALUES($1,$2,$3,0,0,0)`,[tenantId,terminalId,storeId]);
  await seedQuarantine(1,true);
  await admin.query("COMMIT");

  // A lower physical HLC with a higher logical component must not be
  // merged component-wise into the existing checkpoint tuple.
  const olderHlcTerminalId=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
    VALUES($1,$2,$3,$4,true)`,[tenantId,olderHlcTerminalId,storeId,randomUUID().replace(/-/g,"").padEnd(64,"0")]);
  await admin.query(`INSERT INTO terminal_sync_state
    (tenant_id,terminal_id,store_id,last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical)
    VALUES($1,$2,$3,0,0,0)`,[tenantId,olderHlcTerminalId,storeId]);
  await admin.query("COMMIT");
  await seedQuarantine(1,true,olderHlcTerminalId,1700000000100,5);
  const firstHlcVoid=await resolveQuarantinedSequence(env,{tenantId,terminalId:olderHlcTerminalId,
    terminalSeqNo:1,requestId:randomUUID(),actorSubject,reason:"Seed a valid prior HLC checkpoint"});
  if(firstHlcVoid.checkpoint.last_resolved_seq_no!==1||
     firstHlcVoid.checkpoint.last_resolved_hlc_physical_ms!==1700000000100||
     firstHlcVoid.checkpoint.last_resolved_hlc_logical!==5)
    throw new Error("QUARANTINE_VOID_PRIOR_HLC_FIXTURE_FAILED");
  await seedQuarantine(2,true,olderHlcTerminalId,1700000000000,10);
  const olderHlcVoid=await resolveQuarantinedSequence(env,{tenantId,terminalId:olderHlcTerminalId,
    terminalSeqNo:2,requestId:randomUUID(),actorSubject,reason:"Preserve lexicographic HLC checkpoint"});
  const olderHlcState=await admin.query<{physical:string;logical:number}>(
    `SELECT last_resolved_hlc_physical_ms::text AS physical,last_resolved_hlc_logical AS logical
       FROM terminal_sync_state WHERE tenant_id=$1 AND terminal_id=$2`,[tenantId,olderHlcTerminalId]);
  if(olderHlcVoid.checkpoint.last_resolved_hlc_physical_ms!==1700000000100||
     olderHlcVoid.checkpoint.last_resolved_hlc_logical!==5||
     olderHlcState.rows[0]?.physical!=="1700000000100"||olderHlcState.rows[0]?.logical!==5)
    throw new Error("QUARANTINE_VOID_CORRUPTED_LEXICOGRAPHIC_HLC_CHECKPOINT");

  const firstRequest=randomUUID();
  const first=await resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:1,requestId:firstRequest,
    actorSubject,reason:"CI verifies audited quarantine VOID"});
  if(first.outcome!=="VOIDED"||first.checkpoint.last_resolved_seq_no!==1||
     first.checkpoint.terminal_failures[0]?.resolution_id!==first.resolution_id)
    throw new Error("QUARANTINE_VOID_CHECKPOINT_ASSERTION_FAILED");
  const replay=await resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:1,requestId:firstRequest,
    actorSubject,reason:"CI verifies audited quarantine VOID"});
  if(replay.resolution_id!==first.resolution_id||replay.outcome!=="VOIDED")
    throw new Error("QUARANTINE_VOID_REQUEST_REPLAY_FAILED");

  const sameRequestQuarantine=await seedQuarantine(2,true);
  const sameRequestId=randomUUID();
  const sameRequestAttempts=await Promise.all([
    resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:2,requestId:sameRequestId,
      actorSubject,reason:"Concurrent duplicate VOID request"}),
    resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:2,requestId:sameRequestId,
      actorSubject,reason:"Concurrent duplicate VOID request"})
  ]);
  if(sameRequestAttempts[0].resolution_id!==sameRequestAttempts[1].resolution_id||
     sameRequestAttempts.some(x=>x.outcome!=="VOIDED"))
    throw new Error("QUARANTINE_VOID_CONCURRENT_REQUEST_REPLAY_FAILED");
  const sameRequestCount=await admin.query<{count:string}>(
    `SELECT count(*)::text AS count FROM terminal_sequence_quarantine_resolutions
      WHERE tenant_id=$1 AND terminal_id=$2 AND quarantine_id=$3`,
    [tenantId,terminalId,sameRequestQuarantine]);
  if(sameRequestCount.rows[0]?.count!=="1")
    throw new Error("QUARANTINE_VOID_CONCURRENT_REQUEST_DUPLICATED");

  const raceQuarantine=await seedQuarantine(3,true);
  const attempts=await Promise.allSettled([
    resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:3,requestId:randomUUID(),actorSubject,reason:"Concurrent VOID A"}),
    resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:3,requestId:randomUUID(),actorSubject,reason:"Concurrent VOID B"})
  ]);
  if(attempts.filter(x=>x.status==="fulfilled").length!==1)
    throw new Error("QUARANTINE_VOID_CONCURRENT_DISPOSITION_NOT_SERIALIZED");
  const count=await admin.query<{count:string}>(
    `SELECT count(*)::text AS count FROM terminal_sequence_quarantine_resolutions
      WHERE tenant_id=$1 AND terminal_id=$2 AND quarantine_id=$3`,[tenantId,terminalId,raceQuarantine]);
  if(count.rows[0]?.count!=="1") throw new Error("QUARANTINE_VOID_DUPLICATE_RESOLUTION");

  // Commit-vs-VOID race: both transactions lock the same authoritative terminal checkpoint.
  const raceTerminalId=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
    VALUES($1,$2,$3,$4,true)`,[tenantId,raceTerminalId,storeId,randomUUID().replace(/-/g,"").padEnd(64,"0")]);
  await admin.query(`INSERT INTO terminal_sync_state
    (tenant_id,terminal_id,store_id,last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical)
    VALUES($1,$2,$3,0,0,0)`,[tenantId,raceTerminalId,storeId]);
  await admin.query("COMMIT");
  await seedQuarantine(1,true,raceTerminalId);
  const commitAttempt=async()=>{
    const conn=new Client({connectionString:runtimeUrl});await conn.connect();
    try{
      await conn.query("BEGIN");
      await conn.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
      await conn.query("SELECT 1 FROM terminal_sync_state WHERE tenant_id=$1 AND terminal_id=$2 FOR UPDATE",[tenantId,raceTerminalId]);
      await conn.query(`INSERT INTO sales
        (sale_id,tenant_id,terminal_id,terminal_seq_no,currency,total_minor,catalog_version,
         hlc_physical_ms,hlc_logical,client_recorded_at,edge_received_at,store_id)
        VALUES($1,$2,$3,1,'THB',100,1,1700000000001,0,now(),now(),$4)`,
        [randomUUID(),tenantId,raceTerminalId,storeId]);
      await conn.query(`UPDATE terminal_sync_state SET last_committed_seq_no=1,
        last_hlc_physical_ms=1700000000001,last_hlc_logical=0,updated_at=now()
        WHERE tenant_id=$1 AND terminal_id=$2`,[tenantId,raceTerminalId]);
      await conn.query("COMMIT");return "COMMITTED";
    }catch(error){await conn.query("ROLLBACK").catch(()=>undefined);throw error;}
    finally{await conn.end().catch(()=>undefined);}
  };
  const race=await Promise.allSettled([
    resolveQuarantinedSequence(env,{tenantId,terminalId:raceTerminalId,terminalSeqNo:1,requestId:randomUUID(),
      actorSubject,reason:"Concurrent commit versus quarantine VOID"}),
    commitAttempt()
  ]);
  if(race.filter(x=>x.status==="fulfilled").length!==1)
    throw new Error("QUARANTINE_VOID_COMMIT_RACE_NOT_SERIALIZED");
  const raceOutcomes=await admin.query<{has_sale:boolean;has_void:boolean}>(
    `SELECT EXISTS(SELECT 1 FROM sales WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=1) AS has_sale,
            EXISTS(SELECT 1 FROM terminal_sequence_quarantine_resolutions r
              JOIN terminal_sequence_quarantines q ON q.quarantine_id=r.quarantine_id
             WHERE q.tenant_id=$1 AND q.terminal_id=$2 AND q.terminal_seq_no=1) AS has_void`,
    [tenantId,raceTerminalId]);
  if(raceOutcomes.rows[0]?.has_sale===raceOutcomes.rows[0]?.has_void)
    throw new Error("QUARANTINE_VOID_COMMIT_RACE_DUAL_OR_MISSING_OUTCOME");

  // Quarantine insertion must serialize with a concurrent sale INSERT even when
  // this is the terminal's first sequence and no checkpoint row exists yet.
  // Both database triggers use the same transaction advisory lock.
  const ownershipRaceTerminalId=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
    VALUES($1,$2,$3,$4,true)`,[tenantId,ownershipRaceTerminalId,storeId,randomUUID().replace(/-/g,"").padEnd(64,"0")]);
  await admin.query("COMMIT");
  const ownershipRaceSaleId=randomUUID();
  const ownershipRaceProductId=randomUUID();
  const ownershipRaceKey=`ci-quarantine-race-${randomUUID()}`;
  const ownershipRaceReceiptId=randomUUID();
  const ownershipRaceHash="b".repeat(64);
  const openingStockReferenceId=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true), set_config('app.inventory_actor_id',$2,true), set_config('app.inventory_payload_hash',$3,true)",
    [tenantId,randomUUID(),"c".repeat(64)]);
  await admin.query(`INSERT INTO products(id,tenant_id,sku,name,unit_price_minor,tax_bps,version,active)
    VALUES($1,$2,$3,'Quarantine race fixture',100,0,1,true)`,
    [ownershipRaceProductId,tenantId,`ci-quarantine-race-${randomUUID()}`]);
  await admin.query(`INSERT INTO inventory_ledger
    (tenant_id,store_id,product_id,reference_id,quantity_delta,reason,created_at)
    VALUES($1,$2,$3,$4,1,'OPENING_BALANCE',now())`,
    [tenantId,storeId,ownershipRaceProductId,openingStockReferenceId]);
  await admin.query("COMMIT");
  const quarantineAttempt=recordQuarantinedFailure(env,{
    tenant_id:tenantId,terminal_id:ownershipRaceTerminalId,idempotency_key:ownershipRaceKey,
    receipt_id:ownershipRaceReceiptId,payload_hash:ownershipRaceHash,edge_received_at:new Date().toISOString(),
    sale:{sale_id:ownershipRaceSaleId,terminal_seq_no:1,hlc:{physical_ms:1700000000002,logical:0}}
  } as Parameters<typeof recordQuarantinedFailure>[1],"CI_QUARANTINE_SALE_OWNERSHIP_RACE");
  const saleAttempt=(async()=>{
    const conn=new Client({connectionString:runtimeUrl});await conn.connect();
    try{
      await conn.query("BEGIN");
      await conn.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
      await conn.query(`INSERT INTO sales
        (sale_id,tenant_id,terminal_id,terminal_seq_no,currency,total_minor,catalog_version,
         hlc_physical_ms,hlc_logical,client_recorded_at,edge_received_at,store_id)
        VALUES($1,$2,$3,1,'THB',100,1,1700000000002,0,now(),now(),$4)`,
        [ownershipRaceSaleId,tenantId,ownershipRaceTerminalId,storeId]);
      await conn.query(`INSERT INTO sale_lines
        (tenant_id,store_id,sale_id,product_id,quantity,unit_price_minor,tax_bps,tax_minor,
         catalog_version,signed_unit_price_minor,signed_price_verified)
        VALUES($1,$2,$3,$4,1,100,0,0,1,100,true)`,
        [tenantId,storeId,ownershipRaceSaleId,ownershipRaceProductId]);
      await conn.query(`INSERT INTO inventory_ledger
        (tenant_id,store_id,product_id,sale_id,terminal_id,reference_id,quantity_delta,reason,created_at)
        VALUES($1,$2,$3,$4,$5,$4,-1,'POS_SALE',now())`,
        [tenantId,storeId,ownershipRaceProductId,ownershipRaceSaleId,ownershipRaceTerminalId]);
      await conn.query(`INSERT INTO audit_logs
        (tenant_id,actor_type,actor_id,action,entity_type,entity_id,payload_hash,catalog_version,metadata,created_at)
        VALUES($1,'POS_TERMINAL',$2,'POS_SALE_COMMITTED','SALE',$3,$4,1,$5::jsonb,now())`,
        [tenantId,ownershipRaceTerminalId,ownershipRaceSaleId,ownershipRaceHash,JSON.stringify({store_id:storeId})]);
      await conn.query(`INSERT INTO pos_idempotency
        (tenant_id,terminal_id,idempotency_key,receipt_id,payload_hash,sale_id,status,created_at,committed_at)
        VALUES($1,$2,$3,$4,$5,$6,'COMMITTED',now(),now())`,
        [tenantId,ownershipRaceTerminalId,ownershipRaceKey,ownershipRaceReceiptId,ownershipRaceHash,ownershipRaceSaleId]);
      await conn.query(`INSERT INTO terminal_sync_state
        (tenant_id,terminal_id,store_id,last_committed_seq_no,last_hlc_physical_ms,last_hlc_logical,updated_at)
        VALUES($1,$2,$3,1,1700000000002,0,now())
        ON CONFLICT (tenant_id,terminal_id) DO UPDATE SET
          last_committed_seq_no=EXCLUDED.last_committed_seq_no,
          last_hlc_physical_ms=EXCLUDED.last_hlc_physical_ms,
          last_hlc_logical=EXCLUDED.last_hlc_logical,
          updated_at=now()`,[tenantId,ownershipRaceTerminalId,storeId]);
      await conn.query("COMMIT");return "COMMITTED";
    }catch(error){await conn.query("ROLLBACK").catch(()=>undefined);throw error;}
    finally{await conn.end().catch(()=>undefined);}
  })();
  const ownershipRace=await Promise.allSettled([quarantineAttempt,saleAttempt]);
  if(ownershipRace.filter(x=>x.status==="fulfilled").length!==1)
    throw new Error("QUARANTINE_SALE_INSERT_RACE_NOT_SERIALIZED");
  const ownershipOutcome=await admin.query<{has_sale:boolean;has_quarantine:boolean}>(
    `SELECT EXISTS(SELECT 1 FROM sales WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=1) AS has_sale,
            EXISTS(SELECT 1 FROM terminal_sequence_quarantines WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=1) AS has_quarantine`,
    [tenantId,ownershipRaceTerminalId]);
  if(ownershipOutcome.rows[0]?.has_sale===ownershipOutcome.rows[0]?.has_quarantine)
    throw new Error("QUARANTINE_SALE_INSERT_RACE_DUAL_OR_MISSING_OWNER");

  // Reconciliation must derive last_resolved from all durable outcomes, including
  // the quarantine-only VOID ledger (not only sales + legacy recovery resolutions).
  const checkpointReconciliation=await admin.query(
    `WITH resolved_distinct AS (
       SELECT tenant_id,terminal_id,terminal_seq_no FROM sales
       UNION
       SELECT tenant_id,terminal_id,terminal_seq_no FROM terminal_sequence_resolutions
        WHERE disposition='VOID'
       UNION
       SELECT tenant_id,terminal_id,terminal_seq_no FROM terminal_sequence_quarantine_resolutions
        WHERE disposition='VOID'
     ), ranked AS (
       SELECT tenant_id,terminal_id,terminal_seq_no,
         ROW_NUMBER() OVER(PARTITION BY tenant_id,terminal_id ORDER BY terminal_seq_no) AS ordinal
       FROM resolved_distinct
     ), contiguous AS (
       SELECT tenant_id,terminal_id,
         COALESCE(MAX(terminal_seq_no) FILTER(WHERE terminal_seq_no=ordinal),0) AS last_resolved
       FROM ranked GROUP BY tenant_id,terminal_id
     ), committed AS (
       SELECT tenant_id,terminal_id,COALESCE(MAX(terminal_seq_no),0) AS last_committed
       FROM sales GROUP BY tenant_id,terminal_id
     )
     SELECT st.terminal_id,st.last_committed_seq_no,COALESCE(c.last_committed,0) AS expected_committed,
       st.last_resolved_seq_no,COALESCE(r.last_resolved,0) AS expected_resolved
     FROM terminal_sync_state st
     LEFT JOIN committed c USING(tenant_id,terminal_id)
     LEFT JOIN contiguous r USING(tenant_id,terminal_id)
     WHERE st.tenant_id=$1 AND (
       st.last_committed_seq_no<>COALESCE(c.last_committed,0) OR
       st.last_resolved_seq_no<>COALESCE(r.last_resolved,0) OR
       st.last_resolved_seq_no<st.last_committed_seq_no
     )`,
    [tenantId]
  );
  if(checkpointReconciliation.rowCount)
    throw new Error("QUARANTINE_VOID_CHECKPOINT_RECONCILIATION_FAILED:"+JSON.stringify(checkpointReconciliation.rows));
  const missingQuarantineAudit=await admin.query(
    `SELECT r.resolution_id FROM terminal_sequence_quarantine_resolutions r
      WHERE r.tenant_id=$1 AND NOT EXISTS(
        SELECT 1 FROM audit_logs a
         WHERE a.tenant_id=r.tenant_id
           AND a.action='POS_TERMINAL_QUARANTINE_VOIDED'
           AND a.entity_type='TERMINAL_SEQUENCE_QUARANTINE'
           AND a.entity_id=r.quarantine_id
           AND a.metadata->>'resolution_id'=r.resolution_id::text
      )`,
    [tenantId]
  );
  if(missingQuarantineAudit.rowCount)
    throw new Error("QUARANTINE_VOID_AUDIT_RECONCILIATION_FAILED");

  // Seed real rows for two tenants so Recovery RLS checks cannot pass merely
  // because a random foreign tenant has no data. Create each resolution through
  // the production Recovery use case so VOID audit/checkpoint invariants remain valid.
  const ownResolutionTerminalId=randomUUID();
  const otherTenantId=randomUUID(),otherTerminalId=randomUUID(),otherStoreId=randomUUID();
  const foreignResolutionTerminalId=randomUUID();
  const foreignQuarantineId=randomUUID(),foreignSaleId=randomUUID(),foreignReceiptId=randomUUID();
  const foreignQuarantineKey=`ci-quarantine-foreign-${randomUUID()}`;
  let ownResolutionId:string,foreignResolutionId:string;
  let ownResolutionRequestId:string,foreignResolutionRequestId:string;
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(
    `INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
     VALUES($1,$2,$3,$4,true)`,
    [tenantId,ownResolutionTerminalId,storeId,randomUUID().replace(/-/g,"").padEnd(64,"0")]
  );
  await admin.query(
    `INSERT INTO terminal_sync_state
      (tenant_id,terminal_id,store_id,last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical)
     VALUES($1,$2,$3,0,0,0)`,
    [tenantId,ownResolutionTerminalId,storeId]
  );
  ownResolutionRequestId=await seedResolutionFixture(tenantId,ownResolutionTerminalId,storeId,"own");

  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[otherTenantId]);
  await admin.query(
    `INSERT INTO pos_stores(id,tenant_id,name,is_default,active)
     VALUES($1,$2,'Foreign tenant Recovery RLS fixture',true,true)`,
    [otherStoreId,otherTenantId]
  );
  await admin.query(
    `INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
     VALUES($1,$2,$3,$4,true),($1,$5,$3,$6,true)`,
    [otherTenantId,otherTerminalId,otherStoreId,
      randomUUID().replace(/-/g,"").padEnd(64,"0"),foreignResolutionTerminalId,
      randomUUID().replace(/-/g,"").padEnd(64,"0")]
  );
  await admin.query(
    `INSERT INTO terminal_sync_state
      (tenant_id,terminal_id,store_id,last_resolved_seq_no,last_resolved_hlc_physical_ms,last_resolved_hlc_logical)
     VALUES($1,$2,$3,0,0,0),($1,$4,$3,0,0,0)`,
    [otherTenantId,otherTerminalId,otherStoreId,foreignResolutionTerminalId]
  );
  await admin.query(
    `INSERT INTO terminal_sequence_quarantines
      (quarantine_id,tenant_id,terminal_id,idempotency_key,receipt_id,terminal_seq_no,payload_hash,
       failure_code,failure_metadata,store_id,sale_id,hlc_physical_ms,hlc_logical,edge_received_at)
     VALUES($1,$2,$3,$4,$5,99,$6,'CI_RLS_FOREIGN_FIXTURE','{"ci_fixture":true}'::jsonb,
       $7,$8,1700000000999,0,now())`,
    [foreignQuarantineId,otherTenantId,otherTerminalId,foreignQuarantineKey,foreignReceiptId,
      "d".repeat(64),otherStoreId,foreignSaleId]
  );
  foreignResolutionRequestId=await seedResolutionFixture(
    otherTenantId,foreignResolutionTerminalId,otherStoreId,"foreign"
  );
  await admin.query("COMMIT");

  const ownResolutionResult=await resolveFailedSequence(env,{
    tenantId,terminalId:ownResolutionTerminalId,terminalSeqNo:1,
    requestId:ownResolutionRequestId,disposition:"VOID",actorSubject,
    reason:"Recovery RLS own-tenant visibility fixture"
  });
  const foreignResolutionResult=await resolveFailedSequence(env,{
    tenantId:otherTenantId,terminalId:foreignResolutionTerminalId,terminalSeqNo:1,
    requestId:foreignResolutionRequestId,disposition:"VOID",actorSubject,
    reason:"Recovery RLS foreign-tenant visibility fixture"
  });
  if(ownResolutionResult.outcome!=="VOIDED"||!ownResolutionResult.resolution_id||
     foreignResolutionResult.outcome!=="VOIDED"||!foreignResolutionResult.resolution_id)
    throw new Error("RECOVERY_RLS_VOID_FIXTURE_NOT_CREATED");
  ownResolutionId=ownResolutionResult.resolution_id;
  foreignResolutionId=foreignResolutionResult.resolution_id;
  const adminFixtureVisibility=await admin.query(
    `SELECT
       (SELECT count(*)::int FROM terminal_sequence_quarantines WHERE quarantine_id=$1) AS foreign_quarantine,
       (SELECT count(*)::int FROM terminal_sequence_resolutions WHERE resolution_id=$2) AS own_resolution,
       (SELECT count(*)::int FROM terminal_sequence_resolutions WHERE resolution_id=$3) AS foreign_resolution,
       (SELECT count(*)::int FROM terminal_sequence_resolution_order WHERE resolution_id=$2) AS own_order,
       (SELECT count(*)::int FROM terminal_sequence_resolution_order WHERE resolution_id=$3) AS foreign_order`,
    [foreignQuarantineId,ownResolutionId,foreignResolutionId]
  );
  const visible=adminFixtureVisibility.rows[0];
  if(Number(visible?.foreign_quarantine)!==1||Number(visible?.own_resolution)!==1||
     Number(visible?.foreign_resolution)!==1||Number(visible?.own_order)!==1||
     Number(visible?.foreign_order)!==1)
    throw new Error("RECOVERY_RLS_CROSS_TENANT_FIXTURE_NOT_PERSISTED");

  await recovery.connect();recoveryConnected=true;
  await recovery.query("BEGIN");
  await recovery.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  const ownQuarantine=await recovery.query(
    "SELECT 1 FROM terminal_sequence_quarantines WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=1",
    [tenantId,terminalId]
  );
  if(ownQuarantine.rowCount!==1) throw new Error("RECOVERY_RLS_OWN_QUARANTINE_ROW_HIDDEN");
  const foreignQuarantine=await recovery.query(
    "SELECT 1 FROM terminal_sequence_quarantines WHERE quarantine_id=$1",[foreignQuarantineId]
  );
  if(foreignQuarantine.rowCount!==0) throw new Error("RECOVERY_RLS_CROSS_TENANT_QUARANTINE_LEAK");
  const ownResolution=await recovery.query(
    "SELECT 1 FROM terminal_sequence_resolutions WHERE resolution_id=$1",[ownResolutionId]
  );
  if(ownResolution.rowCount!==1) throw new Error("RECOVERY_RLS_OWN_RESOLUTION_ROW_HIDDEN");
  const foreignResolution=await recovery.query(
    "SELECT 1 FROM terminal_sequence_resolutions WHERE resolution_id=$1",[foreignResolutionId]
  );
  if(foreignResolution.rowCount!==0) throw new Error("RECOVERY_RLS_CROSS_TENANT_RESOLUTION_LEAK");
  const ownResolutionOrder=await recovery.query(
    "SELECT 1 FROM terminal_sequence_resolution_order WHERE resolution_id=$1",[ownResolutionId]
  );
  if(ownResolutionOrder.rowCount!==1) throw new Error("RECOVERY_RLS_OWN_RESOLUTION_ORDER_ROW_HIDDEN");
  const foreignResolutionOrder=await recovery.query(
    "SELECT 1 FROM terminal_sequence_resolution_order WHERE resolution_id=$1",[foreignResolutionId]
  );
  if(foreignResolutionOrder.rowCount!==0) throw new Error("RECOVERY_RLS_CROSS_TENANT_RESOLUTION_ORDER_LEAK");
  let mutationDenied=false;
  try{await recovery.query("UPDATE terminal_sequence_quarantine_resolutions SET reason='tampered' WHERE tenant_id=$1",[tenantId]);}
  catch{mutationDenied=true;}
  if(!mutationDenied) throw new Error("QUARANTINE_RESOLUTION_LEDGER_MUTATION_WAS_ALLOWED");
  await recovery.query("ROLLBACK");

  // Even the Recovery role cannot write RETRY to the quarantine-only ledger.
  await recovery.query("BEGIN");
  await recovery.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await recovery.query("SAVEPOINT retry_must_fail");
  let retryDenied=false;
  try{
    await recovery.query(`INSERT INTO terminal_sequence_quarantine_resolutions
      (tenant_id,terminal_id,quarantine_id,terminal_seq_no,idempotency_key,request_id,disposition,actor_id,actor_subject,reason)
      SELECT tenant_id,terminal_id,quarantine_id,terminal_seq_no,idempotency_key,$2,'RETRY',$3,'ci-actor','Forbidden retry'
        FROM terminal_sequence_quarantines WHERE tenant_id=$1 AND terminal_id=$4 AND terminal_seq_no=1
       LIMIT 1`,[tenantId,randomUUID(),randomUUID(),terminalId]);
  }catch{retryDenied=true;}
  await recovery.query("ROLLBACK TO SAVEPOINT retry_must_fail");
  await recovery.query("SAVEPOINT quarantine_insert_must_fail");
  let quarantineInsertDenied=false;
  try{
    await recovery.query(`INSERT INTO terminal_sequence_quarantines
      (tenant_id,terminal_id,idempotency_key,failure_code,failure_metadata)
      VALUES($1,$2,$3,'RECOVERY_FORBIDDEN','{}'::jsonb)`,
      [tenantId,terminalId,`recovery-forbidden-${randomUUID()}`]);
  }catch{quarantineInsertDenied=true;await recovery.query("ROLLBACK TO SAVEPOINT quarantine_insert_must_fail");}
  await recovery.query("ROLLBACK");
  if(!retryDenied) throw new Error("QUARANTINE_RETRY_WAS_NOT_REJECTED_BY_DATABASE");
  if(!quarantineInsertDenied) throw new Error("RECOVERY_ROLE_CAN_INSERT_QUARANTINE_EVIDENCE");

  await worker.connect();workerConnected=true;
  const workerWrite=await worker.query<{ok:boolean}>(
    `SELECT has_table_privilege(current_user,'public.terminal_sequence_quarantine_resolutions','SELECT') AS ok`);
  if(workerWrite.rows[0]?.ok!==true) throw new Error("WORKER_QUARANTINE_RESOLUTION_READ_PRIVILEGE_MISSING");
  const workerInsert=await worker.query<{ok:boolean}>(
    `SELECT has_table_privilege(current_user,'public.terminal_sequence_quarantine_resolutions','INSERT') AS ok`);
  if(workerInsert.rows[0]?.ok!==false) throw new Error("WORKER_CAN_APPEND_QUARANTINE_RESOLUTION");
  let workerInsertDenied=false;
  try{
    await worker.query(`INSERT INTO terminal_sequence_quarantine_resolutions
      (tenant_id,terminal_id,quarantine_id,terminal_seq_no,idempotency_key,request_id,actor_id,actor_subject,reason)
      VALUES($1,$2,$3,1,'worker-forbidden-idempotency-key',$4,$5,'worker','forbidden')`,
      [tenantId,terminalId,randomUUID(),randomUUID(),randomUUID()]);
  }catch{workerInsertDenied=true;}
  if(!workerInsertDenied) throw new Error("WORKER_DIRECT_QUARANTINE_RESOLUTION_INSERT_ALLOWED");

  // A delayed Queue delivery from RETRY generation A must not create poison
  // quarantine after a later operator request has authorized generation B.
  const staleRetryTerminalId=randomUUID();
  const staleRetrySaleId=randomUUID();
  const staleRetryReceiptId=randomUUID();
  const staleRetryProductId=randomUUID();
  const staleRetryKey=`ci-stale-retry-${randomUUID()}`;
  const staleRetryEdgeAt=new Date().toISOString();
  const staleRetrySaleWithoutHash={
    idempotency_key:staleRetryKey,sale_id:staleRetrySaleId,terminal_seq_no:1,
    hlc:{physical_ms:1700000005000,logical:0},catalog_version:1,
    signed_price_proofs:[{
      algorithm:"HMAC-SHA256" as const,catalog_version:1,issued_at:staleRetryEdgeAt,
      expires_at:new Date(Date.parse(staleRetryEdgeAt)+86400_000).toISOString(),
      product_id:staleRetryProductId,unit_price_minor:100,tax_bps:0,signature:"a".repeat(64)
    }],
    client_recorded_at:staleRetryEdgeAt,currency:"THB",
    lines:[{product_id:staleRetryProductId,quantity:1,unit_price_minor:100,tax_bps:0}]
  };
  const staleRetryHash=await sha256Hex(canonicalize({
    tenant_id:tenantId,terminal_id:staleRetryTerminalId,sale:staleRetrySaleWithoutHash
  }));
  const staleRetrySale={...staleRetrySaleWithoutHash,payload_hash:staleRetryHash};
  const staleRetryDoName=`${tenantId}:${staleRetryTerminalId}`;
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`INSERT INTO terminal_devices
    (tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
    VALUES($1,$2,$3,$4,true)`,
    [tenantId,staleRetryTerminalId,storeId,randomUUID().replace(/-/g,"").padEnd(64,"0")]);
  await admin.query(`INSERT INTO terminal_sync_state(tenant_id,terminal_id,store_id)
    VALUES($1,$2,$3)`,[tenantId,staleRetryTerminalId,storeId]);
  await admin.query(`INSERT INTO terminal_sequence_failures
    (tenant_id,terminal_id,store_id,terminal_seq_no,sale_id,idempotency_key,receipt_id,
     payload_hash,hlc_physical_ms,hlc_logical,failure_code,sale_snapshot,failure_metadata,failed_at)
    VALUES($1,$2,$3,1,$4,$5,$6,$7,$8,0,'CI_ORIGINAL_RETRY_FAILURE',$9::jsonb,$10::jsonb,now())`,
    [tenantId,staleRetryTerminalId,storeId,staleRetrySaleId,staleRetryKey,staleRetryReceiptId,
      staleRetryHash,staleRetrySale.hlc.physical_ms,JSON.stringify(staleRetrySale),JSON.stringify({
        edge_received_at:staleRetryEdgeAt,do_name:staleRetryDoName,store_id:storeId
      })]);
  await admin.query("COMMIT");

  const retryGenerationA=await resolveFailedSequence(env,{
    tenantId,terminalId:staleRetryTerminalId,terminalSeqNo:1,requestId:randomUUID(),
    disposition:"RETRY",actorSubject,reason:"Authorize original retry generation A"
  });
  const retryGenerationB=await resolveFailedSequence(env,{
    tenantId,terminalId:staleRetryTerminalId,terminalSeqNo:1,requestId:randomUUID(),
    disposition:"RETRY",actorSubject,reason:"Supersede with retry generation B"
  });
  if(retryGenerationA.outcome!=="RETRY"||!retryGenerationA.resolution_id||
     retryGenerationB.outcome!=="RETRY"||!retryGenerationB.resolution_id||
     retryGenerationA.resolution_id===retryGenerationB.resolution_id)
    throw new Error("STALE_RETRY_GENERATION_FIXTURE_NOT_CREATED");
  const staleRetryMessage:QueueSale={
    tenant_id:tenantId,terminal_id:staleRetryTerminalId,store_id:storeId,
    idempotency_key:staleRetryKey,payload_hash:staleRetryHash,do_name:staleRetryDoName,
    edge_received_at:staleRetryEdgeAt,receipt_id:staleRetryReceiptId,
    sale:staleRetrySale,recovery_resolution_id:retryGenerationA.resolution_id
  };
  const staleRetryOutcome=await recordFailedSequence(env,staleRetryMessage,"LATE_OLD_RETRY_GENERATION_DELIVERY");
  if(staleRetryOutcome!=="retry")
    throw new Error("STALE_RETRY_GENERATION_WAS_NOT_ACK_SAFE");
  const staleRetryEvidence=await admin.query<{quarantines:number;retry_failures:number;latestResolutionId:string}>(
    `SELECT
       (SELECT count(*)::int FROM terminal_sequence_quarantines
         WHERE tenant_id=$1 AND terminal_id=$2 AND idempotency_key=$3) AS quarantines,
       (SELECT count(*)::int FROM terminal_sequence_retry_failures rf
         JOIN terminal_sequence_failures f ON f.id=rf.failure_id
        WHERE f.tenant_id=$1 AND f.terminal_id=$2 AND f.idempotency_key=$3) AS retry_failures,
       (SELECT r.resolution_id::text FROM terminal_sequence_resolutions r
         JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id
        WHERE r.tenant_id=$1 AND r.terminal_id=$2 AND r.terminal_seq_no=1
        ORDER BY o.generation DESC LIMIT 1) AS "latestResolutionId"`,
    [tenantId,staleRetryTerminalId,staleRetryKey]);
  if(Number(staleRetryEvidence.rows[0]?.quarantines)!==0||
     Number(staleRetryEvidence.rows[0]?.retry_failures)!==0||
     staleRetryEvidence.rows[0]?.latestResolutionId!==retryGenerationB.resolution_id)
    throw new Error("STALE_RETRY_GENERATION_CREATED_POISON_OR_RETRY_FAILURE_EVIDENCE");

  console.log("PASS: PostgreSQL 16; audited VOID; idempotent replay; concurrent VOID; commit-vs-VOID race; quarantine-vs-sale insert race; tenant RLS; append-only ledger; RETRY prohibition; Worker least privilege; stale RETRY generation safely ACKed without quarantine.");
}catch(error){
  console.error("quarantine_recovery_integration_failed",{
    error_name:error instanceof Error?error.name:"UNKNOWN",
    error_message:error instanceof Error?error.message:String(error)
  });
  throw error;
}finally{
  if(workerConnected) await worker.end().catch(()=>undefined);
  if(recoveryConnected) await recovery.end().catch(()=>undefined);
  if(adminConnected) await admin.end().catch(()=>undefined);
}
