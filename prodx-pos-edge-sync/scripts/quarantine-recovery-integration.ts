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

async function seedQuarantine(sequence:number, trusted=true):Promise<string>{
  const quarantineId=randomUUID(),saleId=randomUUID(),receiptId=randomUUID(),key=`ci-quarantine-${sequence}-${randomUUID()}`;
  await admin.query(
    `INSERT INTO terminal_sequence_quarantines
      (quarantine_id,tenant_id,terminal_id,idempotency_key,receipt_id,terminal_seq_no,payload_hash,
       failure_code,failure_metadata,store_id,sale_id,hlc_physical_ms,hlc_logical,edge_received_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,'CI_POISON','{"ci_fixture":true}'::jsonb,$8,$9,1700000000000,0,now())`,
    [quarantineId,tenantId,terminalId,key,receiptId,sequence,trusted?"a".repeat(64):null,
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
  const firstQuarantine=await seedQuarantine(1,true);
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

  const raceQuarantine=await seedQuarantine(2,true);
  const attempts=await Promise.allSettled([
    resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:2,requestId:randomUUID(),actorSubject,reason:"Concurrent VOID A"}),
    resolveQuarantinedSequence(env,{tenantId,terminalId,terminalSeqNo:2,requestId:randomUUID(),actorSubject,reason:"Concurrent VOID B"})
  ]);
  if(attempts.filter(x=>x.status==="fulfilled").length!==1)
    throw new Error("QUARANTINE_VOID_CONCURRENT_DISPOSITION_NOT_SERIALIZED");
  const count=await admin.query<{count:string}>(
    `SELECT count(*)::text AS count FROM terminal_sequence_quarantine_resolutions
      WHERE tenant_id=$1 AND terminal_id=$2 AND quarantine_id=$3`,[tenantId,terminalId,raceQuarantine]);
  if(count.rows[0]?.count!=="1") throw new Error("QUARANTINE_VOID_DUPLICATE_RESOLUTION");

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

  await worker.connect();workerConnected=true;
  const workerWrite=await worker.query<{ok:boolean}>(
    `SELECT has_table_privilege(current_user,'public.terminal_sequence_quarantine_resolutions','SELECT') AS ok`);
  if(workerWrite.rows[0]?.ok!==true) throw new Error("WORKER_QUARANTINE_RESOLUTION_READ_PRIVILEGE_MISSING");
  const workerInsert=await worker.query<{ok:boolean}>(
    `SELECT has_table_privilege(current_user,'public.terminal_sequence_quarantine_resolutions','INSERT') AS ok`);
  if(workerInsert.rows[0]?.ok!==false) throw new Error("WORKER_CAN_APPEND_QUARANTINE_RESOLUTION");

  console.log("PASS: PostgreSQL 16; audited VOID; idempotent request replay; concurrent VOID serialization; tenant RLS; append-only ledger; worker read-only grants.");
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
