import { beforeEach, describe, expect, it, vi } from "vitest";

const { connectMock, queryMock, endMock, ClientMock } = vi.hoisted(() => ({
  connectMock: vi.fn(),
  queryMock: vi.fn(),
  endMock: vi.fn(),
  ClientMock: vi.fn()
}));

vi.mock("pg", () => ({ Client: ClientMock }));

import type { QueueSale } from "../src/contracts";
import { recordQuarantinedFailure } from "../src/terminal-recovery";

const TENANT = "11111111-1111-4111-8111-111111111111";
const TERMINAL = "22222222-2222-4222-8222-222222222222";
const KEY = "quarantine-idempotency-key-0001";
const RECEIPT = "44444444-4444-4444-8444-444444444444";
const HASH = "a".repeat(64);
const env = { HYPERDRIVE_DIRECT: { connectionString: "postgres://worker-test-only" } } as unknown as Env;

beforeEach(() => {
  vi.clearAllMocks();
  connectMock.mockResolvedValue(undefined);
  endMock.mockResolvedValue(undefined);
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT DISTINCT d.store_id")) {
      return { rows: [{ store_id: "33333333-3333-4333-8333-333333333333" }], rowCount: 1 };
    }
    if (sql.includes("SELECT receipt_id::text")) {
      return { rows: [{
        receipt_id: RECEIPT, terminal_seq_no: "4", payload_hash: HASH,
        store_id: "33333333-3333-4333-8333-333333333333",
        sale_id: "55555555-5555-4555-8555-555555555555"
      }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });
  ClientMock.mockImplementation(function () {
    return { connect: connectMock, query: queryMock, end: endMock };
  });
});

describe("append-only poison receipt quarantine", () => {
  it("persists tenant-scoped minimal evidence and commits before returning", async () => {
    await recordQuarantinedFailure(env, {
      tenant_id: TENANT,
      terminal_id: TERMINAL,
      idempotency_key: KEY,
      receipt_id: RECEIPT,
      payload_hash: HASH,
      sale: {
        sale_id: "55555555-5555-4555-8555-555555555555",
        terminal_seq_no: 4,
        hlc: { physical_ms: 1700000000000, logical: 0 }
      } as unknown as QueueSale["sale"],
      edge_received_at: "2026-11-30T00:00:00.000Z"
    }, "MALFORMED_ENVELOPE");

    const calls = queryMock.mock.calls as Array<[string, unknown[]?]>;
    expect(calls[0]?.[0]).toBe("BEGIN");
    expect(calls.some(([sql, args]) => sql.includes("set_config('app.current_tenant_id'") && args?.[0] === TENANT)).toBe(true);
    const insert = calls.find(([sql]) => sql.includes("INSERT INTO terminal_sequence_quarantines"));
    expect(insert?.[1]).toEqual([
      TENANT, TERMINAL, KEY, RECEIPT, 4, HASH, "MALFORMED_ENVELOPE",
      JSON.stringify({ recovery_eligible: false, failed_at: null, sale_shape_present: true }),
      "33333333-3333-4333-8333-333333333333",
      "55555555-5555-4555-8555-555555555555",
      1700000000000, 0, "2026-11-30T00:00:00.000Z"
    ]);
    expect(calls.at(-1)?.[0]).toBe("COMMIT");
    expect(endMock).toHaveBeenCalledOnce();
  });

  it("fails closed on identity conflict and rolls back", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT receipt_id::text")) {
        return { rows: [{ receipt_id: "55555555-5555-4555-8555-555555555555", terminal_seq_no: "4", payload_hash: HASH }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    await expect(recordQuarantinedFailure(env, {
      tenant_id: TENANT, terminal_id: TERMINAL, idempotency_key: KEY,
      receipt_id: RECEIPT, payload_hash: HASH,
      sale: { sale_id: "55555555-5555-4555-8555-555555555555", terminal_seq_no: 4 } as unknown as QueueSale["sale"]
    }, "MALFORMED_ENVELOPE")).rejects.toThrow("TERMINAL_SEQUENCE_QUARANTINE_IDENTITY_CONFLICT");
    expect(queryMock).toHaveBeenCalledWith("ROLLBACK");
  });

  it("does not write when tenant, terminal, or idempotency identity is untrusted", async () => {
    await expect(recordQuarantinedFailure(env, {
      tenant_id: "not-a-uuid", terminal_id: TERMINAL, idempotency_key: KEY
    }, "MALFORMED_ENVELOPE")).rejects.toThrow("UNROUTABLE_QUARANTINE_IDENTITY");
    expect(connectMock).not.toHaveBeenCalled();
  });
});
