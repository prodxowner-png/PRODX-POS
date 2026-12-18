import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  authenticateMock,
  getStatusMock,
  clientConnectMock,
  clientQueryMock,
  clientEndMock,
  ClientMock
} = vi.hoisted(() => ({
  authenticateMock: vi.fn(),
  getStatusMock: vi.fn(),
  clientConnectMock: vi.fn(),
  clientQueryMock: vi.fn(),
  clientEndMock: vi.fn(),
  ClientMock: vi.fn()
}));

vi.mock("pg", () => ({ Client: ClientMock }));
vi.mock("../src/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/auth")>();
  return { ...actual, authenticate: authenticateMock };
});

import worker from "../src/index";

const TENANT = "11111111-1111-4111-8111-111111111111";
const TERMINAL = "22222222-2222-4222-8222-222222222222";
const KEY = "cold-restore-receipt-key-0001";
const RECEIPT = "33333333-3333-4333-8333-333333333333";
const HASH = "a".repeat(64);

function makeEnv(): Env {
  return {
    HYPERDRIVE_DIRECT: { connectionString: "postgres://worker-test-only" },
    IDEMPOTENCY: {
      idFromName: vi.fn((name: string) => name),
      get: vi.fn(() => ({ getStatus: getStatusMock }))
    }
  } as unknown as Env;
}

function makeRequest(key = KEY) {
  return new Request(
    "https://edge.example/api/v1/pos/receipt-status?idempotency_key=" + encodeURIComponent(key)
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authenticateMock.mockResolvedValue({ tenantId: TENANT, terminalId: TERMINAL, subject: "terminal-subject" });
  getStatusMock.mockResolvedValue({ status: "not_found" });
  clientConnectMock.mockResolvedValue(undefined);
  clientEndMock.mockResolvedValue(undefined);
  clientQueryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
  ClientMock.mockImplementation(function () {
    return { connect: clientConnectMock, query: clientQueryMock, end: clientEndMock };
  });
});

describe("GET /api/v1/pos/receipt-status cold restore", () => {
  it("returns a durable committed receipt when the recreated DO has no local row", async () => {
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("WITH receipt_rows AS")) {
        return {
          rows: [{ status: "committed", receipt_id: RECEIPT, payload_hash: HASH, failure_code: null }],
          rowCount: 1
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const response = await worker.fetch(makeRequest(), makeEnv(), {} as ExecutionContext);
    const body = await response.json() as { status: string; receipt_id: string; payload_hash: string };

    expect(response.status).toBe(200);
    expect(body).toEqual({ status: "committed", receipt_id: RECEIPT, payload_hash: HASH });
    expect(getStatusMock).toHaveBeenCalledWith(TENANT, TERMINAL, KEY);
    const calls = clientQueryMock.mock.calls as Array<[string, unknown[]?]>;
    const contextIndex = calls.findIndex(([sql]) => sql.includes("set_config('app.current_tenant_id'"));
    const originIndex = calls.findIndex(([sql]) => sql.includes("WITH receipt_rows AS"));
    expect(contextIndex).toBeGreaterThan(-1);
    expect(originIndex).toBeGreaterThan(contextIndex);
    expect(calls[originIndex]?.[1]).toEqual([TENANT, TERMINAL, KEY]);
    expect(calls[originIndex]?.[0]).toContain("JOIN terminal_sequence_resolution_order o ON o.resolution_id=r.resolution_id");
    expect(calls[originIndex]?.[0]).toContain("ORDER BY o.generation DESC");
    expect(calls[originIndex]?.[0]).not.toContain("ORDER BY created_at DESC,resolution_id DESC");
    expect(calls[0]?.[0]).toBe("BEGIN READ ONLY");
  });

  it.each([
    ["voided", 200],
    ["queued", 202],
    ["pending", 202],
    ["failed", 409]
  ] as const)("maps durable origin state %s to HTTP %i", async (status, expectedHttp) => {
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("WITH receipt_rows AS")) {
        return {
          rows: [{
            status, receipt_id: RECEIPT, payload_hash: HASH,
            failure_code: status === "failed" ? "INSUFFICIENT_STOCK" : null
          }],
          rowCount: 1
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const response = await worker.fetch(makeRequest(), makeEnv(), {} as ExecutionContext);
    expect(response.status).toBe(expectedHttp);
    const body = await response.json() as { status: string };
    expect(body.status).toBe(status);
  });

  it("returns a durable failed state for quarantined poison receipts", async () => {
    clientQueryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("WITH receipt_rows AS")) {
        return { rows: [{ status: "failed", receipt_id: null, payload_hash: null, failure_code: "MALFORMED_ENVELOPE" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const response = await worker.fetch(makeRequest(), makeEnv(), {} as ExecutionContext);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      status: "failed", receipt_id: null, payload_hash: null, failure_code: "MALFORMED_ENVELOPE"
    });
  });

  it("keeps 404 when neither DO nor PostgreSQL has the idempotency key", async () => {
    const response = await worker.fetch(makeRequest(), makeEnv(), {} as ExecutionContext);
    expect(response.status).toBe(404);
    expect(ClientMock).toHaveBeenCalledOnce();
  });

  it("fails closed when the origin receipt lookup is unavailable", async () => {
    clientQueryMock.mockRejectedValue(new Error("database unavailable"));
    const response = await worker.fetch(makeRequest(), makeEnv(), {} as ExecutionContext);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "ORIGIN_RECEIPT_STATUS_UNAVAILABLE" });
  });

  it("rejects invalid idempotency keys without opening PostgreSQL", async () => {
    const response = await worker.fetch(makeRequest("short"), makeEnv(), {} as ExecutionContext);
    expect(response.status).toBe(400);
    expect(ClientMock).not.toHaveBeenCalled();
  });
});
