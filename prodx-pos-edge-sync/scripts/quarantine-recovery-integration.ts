import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { assertDisposableCiDatabaseTriple } from "./test-database-guard.js";
import { resolveQuarantinedSequence } from "../src/quarantine-recovery.js";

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
const env={HYPERDRIVE_RECOVERY:{connectionString:recoveryUrl}} as unknown as Env;

async function seedQuarantine(sequence:number, trusted=true, targetTerminal=terminalId):Promise<string>{
  const quarantineId=randomUUID(),saleId=randomUUID(),receiptId=randomUUID(),key=`ci-quarantine-${sequence}-${randomUUID()}`;
  await admin.query(
    `INSERT INTO terminal_sequence_quarantines
      (quarantine_id,tenant_id,terminal_id,idempotency_key,receipt_id,terminal_seq_no,payload_hash,
       failure_code,failure_metadata,store_id,sale_id,hlc_physical_ms,hlc_logical,edge_received_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,'CI_POISON','{"ci_fixture":true}'::jsonb,$8,$9,1700000000000,0,now())`,
    [quarantineId,tenantId,targetTerminal,key,receiptId,sequence,trusted?"a".repeat(64):null,
      trusted?storeId:null,trusted?saleId:null]
  );
  return quarantineId;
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

  // Quarantine and sale INSERTs must serialize at the database boundary.
  // Hold the quarantine transaction open while a separate Worker connection attempts
  // the same sequence; the sale INSERT must wait on the shared advisory transaction lock.
  const insertRaceTerminal=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
    VALUES($1,$2,$3,$4,true)`,
    [tenantId,insertRaceTerminal,storeId,randomUUID().replace(/-/g,"").padEnd(64,"0")]);
  await admin.query(`INSERT INTO terminal_sync_state(tenant_id,terminal_id,store_id)
    VALUES($1,$2,$3)`,[tenantId,insertRaceTerminal,storeId]);
  await admin.query("COMMIT");

  const quarantineWriter=new Client({connectionString:runtimeUrl});
  const saleWriter=new Client({
    connectionString:runtimeUrl,
    application_name:"prodx_quarantine_sale_insert_race"
  });
  let quarantineWriterConnected=false,saleWriterConnected=false;
  let quarantineWriterInTransaction=false,saleWriterInTransaction=false;
  try{
    await quarantineWriter.connect();quarantineWriterConnected=true;
    await saleWriter.connect();saleWriterConnected=true;
    await quarantineWriter.query("BEGIN");quarantineWriterInTransaction=true;
    await quarantineWriter.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    await quarantineWriter.query(`INSERT INTO terminal_sequence_quarantines
      (tenant_id,terminal_id,idempotency_key,receipt_id,terminal_seq_no,payload_hash,
       failure_code,failure_metadata,store_id,sale_id,hlc_physical_ms,hlc_logical,edge_received_at)
      VALUES($1,$2,$3,$4,1,$5,'CI_POISON','{"race_fixture":true}'::jsonb,$6,$7,1700000000000,0,now())`,
      [tenantId,insertRaceTerminal,`ci-insert-race-${randomUUID()}`,randomUUID(),"a".repeat(64),storeId,randomUUID()]);

    await saleWriter.query("BEGIN");saleWriterInTransaction=true;
    await saleWriter.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    const competingSaleInsert=saleWriter.query(`INSERT INTO sales
      (sale_id,tenant_id,terminal_id,terminal_seq_no,currency,total_minor,catalog_version,
       hlc_physical_ms,hlc_logical,client_recorded_at,edge_received_at,store_id)
      VALUES($1,$2,$3,1,'THB',100,1,1700000000001,0,now(),now(),$4)`,
      [randomUUID(),tenantId,insertRaceTerminal,storeId]);

    let contenderBlockedOnAdvisoryLock=false;
    for(let attempt=0;attempt<500;attempt++){
      const waiting=await admin.query(
        `SELECT 1 FROM pg_stat_activity
          WHERE application_name='prodx_quarantine_sale_insert_race'
            AND wait_event_type='Lock' AND wait_event='advisory'
            AND state='active' LIMIT 1`
      );
      if(waiting.rowCount){contenderBlockedOnAdvisoryLock=true;break;}
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    if(!contenderBlockedOnAdvisoryLock){
      await Promise.all([
        quarantineWriter.query("ROLLBACK").catch(()=>undefined),
        saleWriter.query("ROLLBACK").catch(()=>undefined)
      ]);
      quarantineWriterInTransaction=false;saleWriterInTransaction=false;
      await competingSaleInsert.catch(()=>undefined);
      throw new Error("QUARANTINE_SALE_INSERT_DID_NOT_SHARE_ADVISORY_LOCK");
    }

    await quarantineWriter.query("COMMIT");quarantineWriterInTransaction=false;
    let saleRejectedByQuarantine=false;
    try{await competingSaleInsert;}
    catch(error){
      const e=error as {code?:string;message?:string};
      saleRejectedByQuarantine=e.code==="23514"&&String(e.message).includes("POS_SALE_SEQUENCE_QUARANTINED");
    }
    if(!saleRejectedByQuarantine) throw new Error("SALE_INSERT_COMMITTED_OVER_QUARANTINE_SEQUENCE");
    await saleWriter.query("ROLLBACK");saleWriterInTransaction=false;
  }finally{
    if(quarantineWriterInTransaction) await quarantineWriter.query("ROLLBACK").catch(()=>undefined);
    if(saleWriterInTransaction) await saleWriter.query("ROLLBACK").catch(()=>undefined);
    if(quarantineWriterConnected) await quarantineWriter.end().catch(()=>undefined);
    if(saleWriterConnected) await saleWriter.end().catch(()=>undefined);
  }

  const insertRaceOutcome=await admin.query<{quarantines:string;sales:string}>(
    `SELECT
       (SELECT count(*)::text FROM terminal_sequence_quarantines
         WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=1) AS quarantines,
       (SELECT count(*)::text FROM sales
         WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=1) AS sales`,
    [tenantId,insertRaceTerminal]
  );
  if(insertRaceOutcome.rows[0]?.quarantines!=="1"||insertRaceOutcome.rows[0]?.sales!=="0")
    throw new Error("QUARANTINE_SALE_INSERT_RACE_LEFT_DUAL_OR_MISSING_OWNERSHIP");

  // Reverse direction: a sale INSERT already holding the same lock must reject a
  // quarantine INSERT in that transaction. Roll back the fixture so no sale is
  // retained without its financial/inventory/audit ledgers.
  const saleFirstTerminal=randomUUID();
  await admin.query("BEGIN");
  await admin.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  await admin.query(`INSERT INTO terminal_devices(tenant_id,terminal_id,store_id,cert_fingerprint_sha256,active)
    VALUES($1,$2,$3,$4,true)`,
    [tenantId,saleFirstTerminal,storeId,randomUUID().replace(/-/g,"").padEnd(64,"0")]);
  await admin.query(`INSERT INTO terminal_sync_state(tenant_id,terminal_id,store_id)
    VALUES($1,$2,$3)`,[tenantId,saleFirstTerminal,storeId]);
  await admin.query("COMMIT");
  const reverseWriter=new Client({connectionString:runtimeUrl});
  await reverseWriter.connect();
  let reverseTransaction=false,reverseQuarantineRejected=false;
  try{
    await reverseWriter.query("BEGIN");reverseTransaction=true;
    await reverseWriter.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
    await reverseWriter.query(`INSERT INTO sales
      (sale_id,tenant_id,terminal_id,terminal_seq_no,currency,total_minor,catalog_version,
       hlc_physical_ms,hlc_logical,client_recorded_at,edge_received_at,store_id)
      VALUES($1,$2,$3,1,'THB',100,1,1700000000001,0,now(),now(),$4)`,
      [randomUUID(),tenantId,saleFirstTerminal,storeId]);
    await reverseWriter.query("SAVEPOINT quarantine_after_sale");
    try{
      await reverseWriter.query(`INSERT INTO terminal_sequence_quarantines
        (tenant_id,terminal_id,idempotency_key,receipt_id,terminal_seq_no,payload_hash,
         failure_code,failure_metadata,store_id,sale_id,hlc_physical_ms,hlc_logical,edge_received_at)
        VALUES($1,$2,$3,$4,1,$5,'CI_POISON','{"reverse_fixture":true}'::jsonb,$6,$7,1700000000000,0,now())`,
        [tenantId,saleFirstTerminal,`ci-sale-first-${randomUUID()}`,randomUUID(),"b".repeat(64),storeId,randomUUID()]);
    }catch(error){
      const e=error as {code?:string;message?:string};
      reverseQuarantineRejected=e.code==="23514"&&String(e.message).includes("POS_QUARANTINE_SEQUENCE_ALREADY_COMMITTED");
      await reverseWriter.query("ROLLBACK TO SAVEPOINT quarantine_after_sale");
    }
    await reverseWriter.query("ROLLBACK");reverseTransaction=false;
  }finally{
    if(reverseTransaction) await reverseWriter.query("ROLLBACK").catch(()=>undefined);
    await reverseWriter.end().catch(()=>undefined);
  }
  if(!reverseQuarantineRejected) throw new Error("QUARANTINE_INSERT_COMMITTED_OVER_SALE_SEQUENCE");

  await recovery.connect();recoveryConnected=true;
  await recovery.query("BEGIN");
  await recovery.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantId]);
  const otherTenant=await recovery.query(
    "SELECT 1 FROM terminal_sequence_quarantines WHERE tenant_id=$1 AND terminal_id=$2",[randomUUID(),terminalId]);
  if(otherTenant.rowCount!==0) throw new Error("QUARANTINE_RLS_TENANT_ISOLATION_FAILED");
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

  console.log("PASS: PostgreSQL 16; audited VOID; idempotent replay; concurrent VOID; commit-vs-VOID race; tenant RLS; append-only ledger; RETRY prohibition; Worker least privilege.");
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
