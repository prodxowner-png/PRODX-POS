import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueueSale } from "../src/contracts";

const { connectMock, queryMock, endMock, ClientMock } = vi.hoisted(() => ({
  connectMock: vi.fn(),
  queryMock: vi.fn(),
  endMock: vi.fn(),
  ClientMock: vi.fn()
}));

vi.mock("pg", () => ({ Client: ClientMock }));

import { recordQuarantinedFailure } from "../src/terminal-recovery";

const TENANT = "11111111-1111-4111-8111-111111111111";
const TERMINAL = "22222222-2222-4222-8222-222222222222";
const STORE = "33333333-3333-4333-8333-333333333333";
const SALE = "44444444-4444-4444-8444-444444444444";
const RECEIPT = "55555555-5555-4555-8555-555555555555";
const KEY = "quarantine-hlc-normalization-key-0001";
const HASH = "a".repeat(64);
const EDGE_AT = "2026-12-17T00:00:00.000Z";
const ENV = { HYPERDRIVE_DIRECT: { connectionString: "postgres://worker-test-only" } } as unknown as Env;

beforeEach(() => {
  vi.clearAllMocks();
  connectMock.mockResolvedValue(undefined);
  endMock.mockResolvedValue(undefined);
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes("SELECT DISTINCT d.store_id")) {
      return { rows: [{ store_id: STORE }], rowCount: 1 };
    }
    if (sql.includes("SELECT receipt_id::text AS receipt_id")) {
      return {
        rows: [{
          receipt_id: RECEIPT,
          terminal_seq_no: "7",
          payload_hash: HASH,
          store_id: STORE,
          sale_id: SALE
        }],
        rowCount: 1
      };
    }
    return { rows: [], rowCount: 1 };
  });
  ClientMock.mockImplementation(function () {
    return { connect: connectMock, query: queryMock, end: endMock };
  });
});

describe("quarantine HLC normalization", () => {
  it.each([
    ["missing logical component", { physical_ms: 1700000000000 }, null, null],
    ["missing physical component", { logical: 4 }, null, null],
    ["logical component exceeds PostgreSQL int4", { physical_ms: 1700000000000, logical: 2147483648 }, null, null],
    ["valid HLC tuple", { physical_ms: 1700000000000, logical: 4 }, 1700000000000, 4]
  ] as const)("stores both HLC columns as a pair for %s", async (_label, hlc, expectedPhysical, expectedLogical) => {
    const message: Partial<QueueSale> = {
      tenant_id: TENANT,
      terminal_id: TERMINAL,
      idempotency_key: KEY,
      receipt_id: RECEIPT,
      payload_hash: HASH,
      edge_received_at: EDGE_AT,
      sale: {
        sale_id: SALE,
        terminal_seq_no: 7,
        hlc
      } as unknown as QueueSale["sale"]
    };

    await recordQuarantinedFailure(ENV, message, "MALFORMED_ENVELOPE");

    const insert = (queryMock.mock.calls as Array<[string, unknown[]?]>).find(([sql]) =>
      sql.includes("INSERT INTO terminal_sequence_quarantines")
    );
    expect(insert).toBeDefined();
    expect(insert?.[1]?.[10]).toBe(expectedPhysical);
    expect(insert?.[1]?.[11]).toBe(expectedLogical);
    expect(queryMock).toHaveBeenCalledWith("COMMIT");
  });
});
