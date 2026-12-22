import { createHash } from "node:crypto";
import { Client } from "pg";
import type { TerminalCheckpoint, TerminalFailureCheckpoint } from "./contracts";
import { readTerminalCheckpoint } from "./terminal-recovery";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const safeInt = (v: unknown, min=0): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min;

function actorIdFor(tenantId: string, subject: string): string {
  const bytes=createHash("sha256").update("prodx-pos:cloudflare-access-actor:v1:"+tenantId+":"+subject).digest();
  bytes[6]=(bytes[6]!&0x0f)|0x80; bytes[8]=(bytes[8]!&0x3f)|0x80;
  const h=bytes.subarray(0,16).toString("hex");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}

export interface QuarantineVoidInput {
  tenantId:string; terminalId:string; terminalSeqNo:number; requestId:string; actorSubject:string; reason:string;
}
export interface QuarantineVoidResult {
  resolution_id:string; outcome:"VOIDED"; checkpoint:TerminalCheckpoint;
}

/** Quarantine has no trusted sale snapshot: this path is intentionally VOID-only. */
export async function resolveQuarantinedSequence(env:Env,input:QuarantineVoidInput):Promise<QuarantineVoidResult>{
  if(!UUID.test(input.tenantId)||!UUID.test(input.terminalId)||!UUID.test(input.requestId)||
     !safeInt(input.terminalSeqNo,1)||!input.actorSubject.trim()||input.actorSubject.length>255||
     !input.reason.trim()||input.reason.trim().length>1000) throw new Error("INVALID_TERMINAL_SEQUENCE_RECOVERY_REQUEST");
  const client=new Client({connectionString:env.HYPERDRIVE_RECOVERY.connectionString});
  try{
    await client.connect(); await client.query("BEGIN");
    await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[input.tenantId]);
    const prior=await client.query<{resolution_id:string;terminal_id:string;terminal_seq_no:string;actor_subject:string;reason:string}>(
      `SELECT resolution_id::text,terminal_id::text,terminal_seq_no::text,actor_subject,reason
         FROM terminal_sequence_quarantine_resolutions WHERE tenant_id=$1 AND request_id=$2`,
      [input.tenantId,input.requestId]);
    if(prior.rowCount){
      const p=prior.rows[0]!;
      if(p.terminal_id!==input.terminalId||Number(p.terminal_seq_no)!==input.terminalSeqNo||
         p.actor_subject!==input.actorSubject.trim()||p.reason!==input.reason.trim())
        throw new Error("TERMINAL_SEQUENCE_RECOVERY_REQUEST_ID_CONFLICT");
      const cp=await readTerminalCheckpoint(client,input.tenantId,input.terminalId);
      const row=await client.query(`SELECT q.*,r.resolution_id::text AS resolution_id
        FROM terminal_sequence_quarantines q
        JOIN terminal_sequence_quarantine_resolutions r ON r.quarantine_id=q.quarantine_id
        WHERE r.tenant_id=$1 AND r.request_id=$2`,[input.tenantId,input.requestId]);
      const checkpoint=appendQuarantineVoid(cp,row.rows[0]);
      await client.query("COMMIT");
      return {resolution_id:p.resolution_id,outcome:"VOIDED",checkpoint};
    }
    const q=await client.query<{
      quarantine_id:string;store_id:string|null;sale_id:string|null;receipt_id:string|null;
      terminal_seq_no:string|null;idempotency_key:string;payload_hash:string|null;failure_code:string;
      hlc_physical_ms:string|null;hlc_logical:number|null;edge_received_at:string|null;
    }>(`SELECT tenant_id::text,terminal_id::text,quarantine_id::text,store_id::text,sale_id::text,receipt_id::text,terminal_seq_no::text,
             idempotency_key,payload_hash,failure_code,hlc_physical_ms::text,hlc_logical,edge_received_at
        FROM terminal_sequence_quarantines
       WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=$3
      `,[input.tenantId,input.terminalId,input.terminalSeqNo]);
    const row=q.rows[0];
    if(!row) throw new Error("TERMINAL_SEQUENCE_FAILURE_NOT_FOUND");
    if(!row.store_id||!row.sale_id||!row.receipt_id||!row.payload_hash||!HASH.test(row.payload_hash.trim())||
       !row.edge_received_at||!Number.isFinite(Date.parse(row.edge_received_at)))
      throw new Error("TERMINAL_SEQUENCE_QUARANTINE_TRUSTED_IDENTITY_REQUIRED");
    const mapping=await client.query<{store_id:string}>(
      `SELECT DISTINCT d.store_id::text AS store_id FROM terminal_devices d
        JOIN pos_stores s ON s.tenant_id=d.tenant_id AND s.id=d.store_id AND s.active=true
       WHERE d.tenant_id=$1 AND d.terminal_id=$2`,[input.tenantId,input.terminalId]);
    if(mapping.rows.length!==1||mapping.rows[0]!.store_id!==row.store_id)
      throw new Error("TERMINAL_STORE_MAPPING_MISMATCH");
    await client.query(`INSERT INTO terminal_sync_state(tenant_id,terminal_id,store_id)
      VALUES($1,$2,$3) ON CONFLICT(tenant_id,terminal_id) DO NOTHING`,[input.tenantId,input.terminalId,row.store_id]);
    // Serialize against checkout/commit through the authoritative checkpoint row.
    // Do not lock the immutable quarantine row: the Recovery role intentionally
    // has no UPDATE privilege on that append-only evidence table.
    const state=await client.query<{store_id:string;last_resolved_seq_no:string}>(
      `SELECT store_id::text,last_resolved_seq_no::text FROM terminal_sync_state
        WHERE tenant_id=$1 AND terminal_id=$2 FOR UPDATE`,[input.tenantId,input.terminalId]);
    if(!state.rowCount||state.rows[0]!.store_id!==row.store_id) throw new Error("TERMINAL_STORE_MAPPING_MISMATCH");

    // A concurrent duplicate may have passed the first request lookup before
    // the winning transaction committed. Re-check after taking the terminal
    // checkpoint lock so same-request retries replay the durable VOID result.
    const concurrentReplay=await client.query(
      `SELECT q.*,r.resolution_id::text AS resolution_id,r.actor_subject AS resolved_actor_subject,
              r.reason AS resolved_reason
         FROM terminal_sequence_quarantine_resolutions r
         JOIN terminal_sequence_quarantines q
           ON q.tenant_id=r.tenant_id AND q.terminal_id=r.terminal_id
          AND q.quarantine_id=r.quarantine_id
        WHERE r.tenant_id=$1 AND r.request_id=$2`,
      [input.tenantId,input.requestId]
    );
    if(concurrentReplay.rowCount){
      const replay=concurrentReplay.rows[0]!;
      if(replay.terminal_id!==input.terminalId||
         Number(replay.terminal_seq_no)!==input.terminalSeqNo||
         replay.resolved_actor_subject!==input.actorSubject.trim()||
         replay.resolved_reason!==input.reason.trim())
        throw new Error("TERMINAL_SEQUENCE_RECOVERY_REQUEST_ID_CONFLICT");
      const cp=await readTerminalCheckpoint(client,input.tenantId,input.terminalId);
      const checkpoint=appendQuarantineVoid(cp,replay);
      await client.query("COMMIT");
      return {resolution_id:replay.resolution_id,outcome:"VOIDED",checkpoint};
    }

    const priorDisposition=await client.query(`SELECT resolution_id FROM terminal_sequence_quarantine_resolutions
      WHERE tenant_id=$1 AND quarantine_id=$2`,[input.tenantId,row.quarantine_id]);
    if(priorDisposition.rowCount) throw new Error("TERMINAL_SEQUENCE_QUARANTINE_ALREADY_RESOLVED");
    const existingFailure=await client.query(`SELECT 1 FROM terminal_sequence_failures
      WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=$3`,
      [input.tenantId,input.terminalId,input.terminalSeqNo]);
    if(existingFailure.rowCount) throw new Error("TERMINAL_SEQUENCE_ALREADY_OWNED");
    const sale=await client.query(`SELECT 1 FROM sales WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=$3`,
      [input.tenantId,input.terminalId,input.terminalSeqNo]);
    if(sale.rowCount) throw new Error("TERMINAL_SEQUENCE_COMMIT_CONFLICT");
    if(Number(state.rows[0]!.last_resolved_seq_no)!==input.terminalSeqNo-1)
      throw new Error("TERMINAL_SEQUENCE_RECOVERY_NOT_NEXT");
    const inserted=await client.query<{resolution_id:string}>(
      `INSERT INTO terminal_sequence_quarantine_resolutions
        (tenant_id,terminal_id,quarantine_id,terminal_seq_no,idempotency_key,request_id,disposition,actor_id,actor_subject,reason)
       VALUES($1,$2,$3,$4,$5,$6,'VOID',$7,$8,$9) RETURNING resolution_id::text`,
      [input.tenantId,input.terminalId,row.quarantine_id,input.terminalSeqNo,row.idempotency_key,input.requestId,
       actorIdFor(input.tenantId,input.actorSubject.trim()),input.actorSubject.trim(),input.reason.trim()]);
    const resolutionId=inserted.rows[0]!.resolution_id;
    await client.query(`UPDATE terminal_sync_state SET last_resolved_seq_no=$3,
      last_resolved_hlc_physical_ms=CASE
        WHEN $4::bigint IS NOT NULL
         AND (last_resolved_hlc_physical_ms,last_resolved_hlc_logical)<($4::bigint,$5::integer)
        THEN $4::bigint ELSE last_resolved_hlc_physical_ms END,
      last_resolved_hlc_logical=CASE
        WHEN $4::bigint IS NOT NULL
         AND (last_resolved_hlc_physical_ms,last_resolved_hlc_logical)<($4::bigint,$5::integer)
        THEN $5::integer ELSE last_resolved_hlc_logical END,
      updated_at=now() WHERE tenant_id=$1 AND terminal_id=$2`,
      [input.tenantId,input.terminalId,input.terminalSeqNo,row.hlc_physical_ms,row.hlc_logical]);
    await client.query(`INSERT INTO audit_logs(tenant_id,actor_type,actor_id,action,entity_type,entity_id,payload_hash,
      catalog_version,metadata,created_at)
      VALUES($1,'POS_SYNC_RECOVERY_OPERATOR',$2,'POS_TERMINAL_QUARANTINE_VOIDED',
       'TERMINAL_SEQUENCE_QUARANTINE',$3,$4,NULL,$5::jsonb,now())`,
      [input.tenantId,actorIdFor(input.tenantId,input.actorSubject.trim()),row.quarantine_id,row.payload_hash.trim(),
       JSON.stringify({terminal_id:input.terminalId,terminal_seq_no:input.terminalSeqNo,idempotency_key:row.idempotency_key,
         receipt_id:row.receipt_id,failure_code:row.failure_code,request_id:input.requestId,resolution_id:resolutionId,
         disposition:"VOID",actor_subject:input.actorSubject.trim(),reason:input.reason.trim()})]);
    const cp=await readTerminalCheckpoint(client,input.tenantId,input.terminalId,row.store_id);
    const checkpoint=appendQuarantineVoid(cp,{...row,resolution_id:resolutionId});
    await client.query("COMMIT");
    return {resolution_id:resolutionId,outcome:"VOIDED",checkpoint};
  }catch(error){await client.query("ROLLBACK").catch(()=>undefined);throw error;}
  finally{await client.end().catch(()=>undefined);}
}

function appendQuarantineVoid(cp:TerminalCheckpoint,row:any):TerminalCheckpoint{
  if(!row?.store_id||!row?.sale_id||!row?.receipt_id||!row?.payload_hash||!row?.edge_received_at)
    throw new Error("TERMINAL_SEQUENCE_QUARANTINE_TRUSTED_IDENTITY_REQUIRED");
  const item:TerminalFailureCheckpoint={
    tenant_id:row.tenant_id,terminal_id:row.terminal_id,store_id:row.store_id,
    do_name:`${row.tenant_id}:${row.terminal_id}`,terminal_seq_no:Number(row.terminal_seq_no),
    sale_id:row.sale_id,idempotency_key:row.idempotency_key,receipt_id:row.receipt_id,
    payload_hash:String(row.payload_hash).trim(),failure_code:row.failure_code,
    edge_received_at:new Date(row.edge_received_at).toISOString(),sale_snapshot:null,
    resolution_id:row.resolution_id??null,outcome:"VOIDED"
  };
  return {...cp,terminal_failures:[...cp.terminal_failures.filter(x=>x.terminal_seq_no!==item.terminal_seq_no),item]};
}
