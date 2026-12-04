import { beforeEach, describe, expect, it, vi } from "vitest";

const { connectMock, queryMock, endMock, ClientMock } = vi.hoisted(() => ({
  connectMock: vi.fn(), queryMock: vi.fn(), endMock: vi.fn(), ClientMock: vi.fn()
}));
vi.mock("pg", () => ({ Client: ClientMock }));
import { resolveQuarantinedSequence } from "../src/quarantine-recovery";

const TENANT="11111111-1111-4111-8111-111111111111";
const TERMINAL="22222222-2222-4222-8222-222222222222";
const STORE="33333333-3333-4333-8333-333333333333";
const QUARANTINE="44444444-4444-4444-8444-444444444444";
const SALE="55555555-5555-4555-8555-555555555555";
const RECEIPT="66666666-6666-4666-8666-666666666666";
const RESOLUTION="77777777-7777-4777-8777-777777777777";
const HASH="a".repeat(64);
const ENV={HYPERDRIVE_RECOVERY:{connectionString:"postgres://recovery-test-only"}} as unknown as Env;

function configure(lastResolved=8, identity=true) {
  queryMock.mockImplementation(async (sql:string) => {
    if(sql.includes("FROM terminal_sequence_quarantine_resolutions WHERE tenant_id=$1 AND request_id=$2") ||
       sql.includes("FROM terminal_sequence_quarantine_resolutions r"))
      return {rows:[],rowCount:0};
    if(sql.includes("FROM terminal_sequence_quarantines") &&
       sql.includes("WHERE tenant_id=$1 AND terminal_id=$2 AND terminal_seq_no=$3"))
      return {rows:[{
        tenant_id:TENANT,terminal_id:TERMINAL,quarantine_id:QUARANTINE,store_id:identity?STORE:null,
        sale_id:identity?SALE:null,receipt_id:identity?RECEIPT:null,terminal_seq_no:"9",
        idempotency_key:"quarantine-recovery-key-0009",payload_hash:identity?HASH:null,
        failure_code:"MALFORMED_ENVELOPE",hlc_physical_ms:"1700000000000",hlc_logical:0,
        edge_received_at:"2026-11-30T00:00:00.000Z"
      }],rowCount:1};
    if(sql.includes("SELECT DISTINCT d.store_id"))
      return {rows:[{store_id:STORE}],rowCount:1};
    if(sql.includes("FROM terminal_sequence_quarantine_resolutions") && sql.includes("quarantine_id=$2"))
      return {rows:[],rowCount:0};
    if(sql.includes("FROM terminal_sequence_failures"))
      return {rows:[],rowCount:0};
    if(sql.includes("FROM sales WHERE tenant_id=$1"))
      return {rows:[],rowCount:0};
    if(sql.includes("FROM terminal_sync_state") && sql.includes("FOR UPDATE"))
      return {rows:[{store_id:STORE,last_resolved_seq_no:String(lastResolved)}],rowCount:1};
    if(sql.includes("INSERT INTO terminal_sequence_quarantine_resolutions"))
      return {rows:[{resolution_id:RESOLUTION}],rowCount:1};
    if(sql.includes("FROM terminal_sync_state") && sql.includes("WHERE tenant_id=$1 AND terminal_id=$2"))
      return {rows:[{store_id:STORE,last_committed_seq_no:"0",last_hlc_physical_ms:"0",last_hlc_logical:0,
        last_resolved_seq_no:String(lastResolved===8?9:lastResolved),last_resolved_hlc_physical_ms:"1700000000000",
        last_resolved_hlc_logical:0}],rowCount:1};
    if(sql.includes("WITH candidate_ids AS MATERIALIZED")) return {rows:[],rowCount:0};
    return {rows:[],rowCount:1};
  });
}
beforeEach(()=>{
  vi.clearAllMocks();connectMock.mockResolvedValue(undefined);endMock.mockResolvedValue(undefined);
  configure();
  ClientMock.mockImplementation(function(){return {connect:connectMock,query:queryMock,end:endMock};});
});

describe("audited quarantine VOID disposition",()=>{
  it("appends a VOID-only resolution and returns a DO-reconcilable checkpoint",async()=>{
    const result=await resolveQuarantinedSequence(ENV,{
      tenantId:TENANT,terminalId:TERMINAL,terminalSeqNo:9,
      requestId:"88888888-8888-4888-8888-888888888888",
      actorSubject:"recovery-admin",reason:"Operator confirmed this poison receipt cannot be replayed"
    });
    expect(result.outcome).toBe("VOIDED");
    expect(result.resolution_id).toBe(RESOLUTION);
    expect(result.checkpoint.last_resolved_seq_no).toBe(9);
    expect(result.checkpoint.terminal_failures).toEqual([expect.objectContaining({
      terminal_seq_no:9,sale_id:SALE,receipt_id:RECEIPT,payload_hash:HASH,outcome:"VOIDED",resolution_id:RESOLUTION
    })]);
    const calls=queryMock.mock.calls as Array<[string,unknown[]?]>;
    expect(calls.some(([sql])=>sql.includes("INSERT INTO terminal_sequence_quarantine_resolutions")&&sql.includes("'VOID'"))).toBe(true);
    expect(calls.some(([sql])=>sql.includes("INSERT INTO audit_logs")&&sql.includes("POS_TERMINAL_QUARANTINE_VOIDED"))).toBe(true);
    expect(calls.some(([sql])=>sql.includes("UPDATE terminal_sync_state")&&sql.includes("last_resolved_seq_no"))).toBe(true);
    expect(calls.some(([sql])=>sql.includes("last_committed_seq_no="))).toBe(false);
    expect(calls.at(-1)?.[0]).toBe("COMMIT");
  });

  it("fails closed when trusted identity is incomplete",async()=>{
    configure(8,false);
    await expect(resolveQuarantinedSequence(ENV,{
      tenantId:TENANT,terminalId:TERMINAL,terminalSeqNo:9,
      requestId:"99999999-9999-4999-8999-999999999999",actorSubject:"recovery-admin",reason:"Cannot prove receipt identity"
    })).rejects.toThrow("TERMINAL_SEQUENCE_QUARANTINE_TRUSTED_IDENTITY_REQUIRED");
    expect(queryMock).toHaveBeenCalledWith("ROLLBACK");
    expect(queryMock.mock.calls.some(([sql])=>sql.includes("INSERT INTO terminal_sequence_quarantine_resolutions"))).toBe(false);
  });

  it("rejects sequence gaps without writing a resolution",async()=>{
    configure(7,true);
    await expect(resolveQuarantinedSequence(ENV,{
      tenantId:TENANT,terminalId:TERMINAL,terminalSeqNo:9,
      requestId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",actorSubject:"recovery-admin",reason:"Sequence gap"
    })).rejects.toThrow("TERMINAL_SEQUENCE_RECOVERY_NOT_NEXT");
    expect(queryMock.mock.calls.some(([sql])=>sql.includes("INSERT INTO terminal_sequence_quarantine_resolutions"))).toBe(false);
  });
});
