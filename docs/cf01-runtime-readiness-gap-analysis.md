# CF-01 Runtime Readiness Gap Analysis

**Status:** Design/security planning only — Runtime implementation remains blocked  
**Evidence date:** 2026-12-19  
**Baseline:** `main` at `5fa64ccd23d063964a0dedef87b1888d5940a4e9`  
**Related merged design PRs:** #376 (checkout adapter contract), #387 (direct PWA device-auth design)  
**Safety:** This document changes no Runtime code, database schema, migration, RLS/grant, secret, Cloudflare resource, DNS, or deployment.

## Executive decision

CF-01 is **NOT READY FOR RUNTIME IMPLEMENTATION** and **NOT READY FOR STAGING DISPATCH**.

The current backend already has a usable authenticated sync route and a single authoritative CheckoutService. The missing work is not a second checkout implementation: it is a trusted device/session bridge, immutable Edge identity binding, offline price/tender semantics, and an authenticated queue-to-backend receipt protocol.

The legacy `prodx-pos-edge-sync` package is explicitly a direct-PostgreSQL prototype with a parallel financial schema. It must not be deployed, provisioned with database credentials, or have its migrations applied to PRODX-POS. The only acceptable financial path remains:

`PWA outbox → authenticated Edge ingress → durable transport/Queue → private authenticated backend adapter → existing CheckoutService → existing PRODX PostgreSQL transaction → committed receipt → Edge acknowledgement`.

A 202 Accepted response or Queue acknowledgement is not a financial commit.

## Verified source evidence

| Area | Mainline evidence | Verified behavior / gap |
|---|---|---|
| Existing sync route | `server/http/sync-route.ts` lines 61–117, 212–262 (blob `7a4b31136f71964888b0dee045242bbffa25014b`) | Authenticated request context and permission check exist; outbox and payload idempotency keys must match; the route calls the existing CheckoutService and returns a server-confirmed order. |
| Identity override | `server/http/sync-route.ts` lines 212–217 | Store and cashier are overwritten from the authenticated principal, but `registerId` is retained from the payload. A device/terminal mapping must derive the authorized register server-side before checkout. |
| Financial authority | `server/transactions/checkout-service.ts` lines 157–223 (blob `0afc2f86c3be2cdb7b4a515ed22e6071b121c5fe`) | Checkout runs in the existing transaction, locks active store products, recomputes price/tax/discount with integer/BigInt money, validates tender totals and cash change, and owns the financial write path. |
| Existing idempotency | `checkout-service.ts` lines 32–60, 165–172 | Existing fingerprint binds checkout fields and payments, but not the Edge terminal ID, sale ID, terminal sequence/HLC, device-key ID, or signed price-proof identity. |
| Request context | `server/http/request-context-storage.ts` (blob `source verified on main; blob SHA not material to this design finding`) | Context is held server-side using AsyncLocalStorage; it is not a place to accept caller-supplied tenant/register identity. |
| Device signature contract | `docs/cf01-device-signature-protocol-v1.md` | Design specifies P-256/SHA-256, RFC 8785, server-owned key enrollment/revocation, Access ingress identity mapping, replay controls and cross-runtime vectors. Runtime remains gated. |
| Quarantine contract | `docs/cf01-quarantine-workflow-contract.md` | Quarantine is evidence only; no financial mutation or outbox acknowledgement. Reviewer, retention, dual-control and final disposition decisions remain open. |
| Legacy Edge package | `prodx-pos-edge-sync/README.md` | Direct-PostgreSQL prototype and parallel ledger are explicitly not approved for deployment or migration to PRODX-POS. |

## B1–B8 implementation traceability

### B1 — Trusted identity bridge (High / Blocking)

**Existing:** the normal sync route authenticates a user principal and enforces `pos.sell`.

**Missing:** a server-owned mapping from the verified device key and Access integration client to tenant, terminal, store, register, cashier/session, environment and active shift. The Worker-supplied IDs must remain untrusted. `registerId` is currently copied from the outbox payload.

**Required evidence:** enrollment/rotation/revocation state machine; server-owned public-key registry; dedicated Access audience and `common_name` allowlist; cross-tenant/store/register/cashier mismatch tests; no caller-supplied role or certificate fingerprint trust.

### B2 — Signed offline price semantics (High / Blocking)

**Existing:** CheckoutService recomputes current product price and tax from PostgreSQL and checks the client grand total.

**Missing:** a server-verifiable historical price proof path for legitimate offline sales. Do not pass client-supplied prices through as authoritative and do not reuse the Worker-local HMAC signing secret.

**Required evidence:** backend-held asymmetric catalog signing key, public verification key IDs, expiry/offline-duration policy, product deactivation and price-change rules, discount authority, exact VAT/rounding vectors, and audit fields for proof version/result.

### B3 — Terminal sequence and HLC authority (High / Blocking)

**Missing:** a durable unique mapping that atomically binds tenant/store/register/terminal sequence and HLC to the financial commit. DO-local checkpoints are transport state, not permanent financial authority.

**Required evidence:** transactionally serialized sequence claim/commit; gap, duplicate, regression and concurrent-terminal tests; crash-after-commit/before-response replay; no local outbox acknowledgement until a backend committed receipt is recovered.

### B4 — Idempotency identity (High / Blocking)

**Existing:** CheckoutService binds its store-scoped key to a semantic checkout fingerprint.

**Missing:** a versioned, durable binding from Edge tenant/terminal/sale ID/sequence/key/canonical hash to the resulting PRODX order ID. The existing fingerprint alone does not prove Edge identity ownership.

**Required evidence:** unique DB constraints and atomic insert/lookup; exact replay returns the same order; same key with changed hash/sale/terminal/sequence is a permanent conflict; concurrent duplicate tests and transaction rollback assertions.

### B5 — Payments and offline tender (High / Blocking)

**Existing:** CheckoutService requires payment entries and validates total paid equals server-authoritative total; cash tender/change are reconciled.

**Missing:** the Edge sale contract has no complete payment/tender evidence mapping. Offline card/QR cannot be marked settled from a client assertion.

**Required evidence:** explicit tender method, amount, currency, cash tender/change, terminal/provider reference and authorization/settlement evidence; a provider-specific settlement/reconciliation policy for non-cash offline flows. Until approved, unsupported offline tender types must fail closed.

### B6 — Inventory concurrency (High / Blocking)

**Existing:** CheckoutService locks active products in the store and performs the normal transactional stock/ledger path.

**Required evidence:** adapter-level PostgreSQL concurrency test using the existing service: two terminals competing for the final unit yield one commit, one conflict, no partial payment/cash/audit effects, and correct inventory ledger. Do not add an Edge inventory ledger or direct stock DML.

### B7 — RLS and grants (High / Blocking)

**Existing:** the backend transaction executor sets transaction-local organization/store/user context from the server-verified principal.

**Required evidence:** adapter uses the existing authenticated backend and transaction executor; no Worker PostgreSQL credential, BYPASSRLS, owner/superuser role, grant expansion, or append-only audit weakening. Cross-tenant negative tests must assert zero financial side effects.

### B8 — Request and Queue semantics (Medium / Blocking)

**Missing:** proof that the Edge request body is capped while streaming and that Queue acceptance is separated from checkout commit. At-least-once Queue delivery must be safe across consumer crash and response loss.

**Required evidence:** streaming byte-limit tests; durable receipt state machine; authenticated backend committed receipt; replay-safe Queue consumer; crash/retry tests; only committed receipt finalizes Edge state and acknowledges the PWA outbox.

## Quarantine policy decisions and remaining approvals

The normative owner-approval record is docs/cf01-quarantine-operational-policy-approval.md (approved 2026-11-11). The six policy areas below are **not all pending**; distinguish approved Staging policy from the remaining implementation details:

| Decision area | Current authoritative status | Remaining blocker |
|---|---|---|
| Dual control | **Approved:** two distinct human identities; no emergency bypass. | Implement and test separation of duties. |
| Reviewer SLA | **Approved:** assign within 1 business day; escalate after 3; Security/Operations escalation after 10 business days. SLA expiry never changes financial disposition. | Define the maximum pending-age escalation policy; do not invent a deletion TTL. |
| Manual correction | **Approved:** disabled in Staging v1; only the exact immutable original command may be revalidated through CheckoutService. | Implement fail-closed workflow and tests; future correction is a separate authorized business transaction, out of scope for v1. |
| Evidence retention | **Approved:** no automatic deletion; retain pending/overdue evidence and retain after disposition until an authoritative schedule is approved. | Security/Legal/Operations must approve the authoritative post-disposition retention schedule and maximum pending-age escalation. |
| Permissions and scope | **Policy approved:** existing PRODX human authentication, distinct reviewer/approver identities, explicit tenant/store scope; Access common_name is integration identity only. | Mainline has generic audit.read but no dedicated quarantine reviewer/approver/auditor/evidence-export permission keys or role bindings. Approve and map exact identifiers; do not repurpose audit.read or rbac.manage as a substitute; enforce and test submitter/key-administrator separation. |
| Auditor export | **Approved:** auditor is read-only over integrity-checked views; raw evidence export is Security-only, reasoned, and append-only audited. | Map the exact Security permission and verify audited export controls. |

These approvals are Staging policy/design only. They do not authorize Runtime implementation, database changes, Cloudflare provisioning, deployment, merge, or Production changes.

## Required implementation gates

Runtime implementation remains blocked until all are evidenced:

1. Remaining Security/Legal/Operations decisions (authoritative retention schedule and maximum pending-age escalation) and exact permission/role mappings are recorded in the normative contracts; the already-approved policies above must not be mislabeled as pending.
2. Independent security reviewer accepts the threat model and device-signature protocol.
3. RFC 8785, strict UTF-8/duplicate-key handling, ECDSA low-S/P1363 and payload/envelope known-answer vectors pass in browser, Worker, backend Node.js and PostgreSQL integration.
4. B1–B8 contracts and negative/positive test vectors are complete.
5. A separate implementation plan is reviewed; it must not reuse the legacy direct-PostgreSQL Edge schema.
6. Exact-head CI, architecture/security/database gates and independent review pass.
7. Isolated Staging is explicitly authorized and provisioned only after all prior gates; direct PWA → Worker → backend → CheckoutService E2E verifies committed receipt, duplicate replay, crash recovery and no duplicate financial effects.

## Explicit non-actions

This analysis does not authorize Runtime code, database migrations, RLS/grant changes, credential creation/reset, Cloudflare resources/secrets, Gate 6 dispatch, DNS, deployment, merge, or Production changes. Production mTLS remains unchanged. Do not apply `prodx-pos-edge-sync/migrations/001_pos_ledger.sql` to Preview, Staging shared DB, or Production.
