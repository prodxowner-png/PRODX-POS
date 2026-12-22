# CF-01 Quarantine Permission Contract — Proposal

**Status:** Design proposal only; not approved for implementation  
**Target:** Isolated CF-01 Staging / `PRODX-POS-PREVIEW`  
**Production:** No change  
**Runtime / RBAC / schema / grants / RLS:** Not authorized by this document  
**Owner policy reference:** `cf01-quarantine-operational-policy-approval.md` (approved 2026-11-11)

## 1. Purpose and authority boundary

This document translates the already-approved Quarantine operating policy into a reviewable authorization contract. It does not create permissions, assign roles, change grants, or authorize Runtime implementation.

All human actions must use the existing PRODX human authentication path. Authorization must be evaluated against the authenticated principal's organization and explicitly assigned store scope on every request. A Cloudflare Access Service Token or its `common_name` identifies only the Edge integration client; it is never a human actor and never grants review, approval, audit, or evidence-export authority.

The Quarantine service may persist evidence and workflow events, but has no independent authority to create orders, payments, cash movements, settlements, inventory mutations, financial success receipts, or POS outbox acknowledgements. Any approved reconciliation must revalidate the exact immutable command and call the existing trusted `CheckoutService` only.

## 2. Candidate permission vocabulary (UNAPPROVED)

The following identifiers are naming candidates for discussion, not existing permissions and not approved keys:

| Candidate key | Intended capability | Explicitly excluded |
|---|---|---|
| `quarantine.case.read` | Read case metadata and redacted, integrity-checked evidence in assigned scope | No state changes, raw export, or cross-scope access |
| `quarantine.case.review` | Start/review an assigned case, request evidence, and record a reasoned recommendation | No approval, rejection on behalf of approver, payload edits, or financial writes |
| `quarantine.case.approve` | Approve a separate reviewer's recommendation for exact-command revalidation | No evidence edits, key administration, or direct checkout/DB writes |
| `quarantine.case.reject` | Record a reasoned final rejection by an explicitly authorized disposition actor | No deletion, idempotency release, or financial writes; financial dual control is not implied for rejection |
| `quarantine.audit.read` | Read integrity-checked case history and audit metadata | No mutation or raw evidence export |
| `quarantine.evidence.export` | Export exact raw evidence for an approved Security purpose, with reason and immutable export audit event | No approval/reconciliation authority; no cross-tenant access |

Do not substitute existing generic permissions such as `audit.read`, `rbac.manage`, `settings.manage`, `pos.discount`, or `pos.discount.approve` for these capabilities. Existing generic audit access is not equivalent to Quarantine-specific evidence access or export authorization.

## 3. Capability separation (role names are conceptual)

| Conceptual capability bundle | Allowed | Forbidden |
|---|---|---|
| Submitter/device | Submit original signed command; receive typed Quarantine receipt | Read other cases; review, approve, reject, export, or alter original evidence |
| Reviewer | Read assigned case in scope; verify integrity; request evidence; record recommendation | Approve/reject final disposition; export raw evidence; manage device keys; financial writes |
| Approver / disposition authority | Approve a reviewer's recommendation for reconciliation, or record an authorized final rejection; require reason | Approve own review; collapse reviewer/approver identities for a financial reconciliation; edit evidence; key administration for that case; financial writes |
| Auditor | Read integrity-checked evidence view and append-only history in scope | Workflow transitions, approval, rejection, raw export, financial writes |
| Security exporter | Export raw evidence only with explicit purpose/reason and append-only export event | Approve reconciliation by virtue of export capability; modify evidence; bypass tenant/store scope |
| Device/key administrator | Enroll, suspend, rotate, or revoke device keys through a separately authorized key-management workflow | Unilateral approval of a case involving a key they administered |
| Quarantine service | Deterministic state transitions and append-only workflow/evidence records | Financial ledger writes, direct Checkout DB writes, or independent commit authority |

These are capability bundles, not proposed assignments to existing `admin`, `manager`, or `cashier` roles. Exact role bindings require separate Security and owner approval. A broad administrative role must not implicitly satisfy reviewer/approver separation of duties.

## 4. Mandatory authorization predicates

Every privileged operation must fail closed unless all applicable predicates pass:

1. **Authenticated human:** principal comes from the normal PRODX human auth/session verifier; service-token identity is not accepted as a human.
2. **Tenant scope:** case organization equals the authenticated principal's authorized organization.
3. **Store scope:** case store is explicitly within the principal's assigned store scope; organization membership alone is insufficient.
4. **Assignment:** review actions require the case to be assigned to that reviewer, or an explicitly audited reassignment has completed.
5. **Separation of duties:** submitter, reviewer, approver, and relevant key administrator identities are checked against the approved incompatibility rules. Reviewer and approver must always be distinct human identities for a financial reconciliation.
6. **Immutable evidence:** verify stored content hash before viewing privileged evidence or taking a state transition. A mismatch blocks the operation and raises an integrity event.
7. **Reason and audit:** approval, rejection, reassignment, evidence request, and raw export require a reason. The append-only audit event must be committed before the privileged action is reported successful; audit failure fails closed.
8. **No privilege inheritance:** `audit.read`, `rbac.manage`, POS transaction permissions, Edge service identity, or UI role labels do not imply any Quarantine capability.
9. **No financial authority:** no Quarantine permission authorizes direct DML or a second financial path. Reconciliation approval permits only revalidation and invocation of the existing CheckoutService with the original immutable command and original idempotency identity.
10. **No automatic disposition:** SLA or maximum-age escalation changes workflow/escalation state only. It never approves, rejects, commits, releases idempotency, or deletes evidence.

## 5. Operation-to-check matrix

| Operation | Required candidate capability | Additional mandatory checks | Result if denied |
|---|---|---|---|
| View redacted assigned case | `quarantine.case.read` | Human auth, tenant/store scope, assignment, evidence integrity | Deny and security-audit attempt where safely possible |
| Start review / request evidence / recommend | `quarantine.case.review` | Reviewer assignment; not submitter; not disallowed key administrator; reason; append-only event | No state transition |
| Approve reconciliation | `quarantine.case.approve` | Existing valid reviewer recommendation; distinct reviewer/approver; submitter/key-admin incompatibility checks; exact payload hash; reason; append-only event | Remain Quarantined / under review |
| Reject case | `quarantine.case.reject` | Authorized disposition actor; submitter cannot reject own case; reason; append-only event | Remain non-financial |
| Read audit history | `quarantine.audit.read` | Tenant/store scope; integrity-checked view | Deny |
| Export raw evidence | `quarantine.evidence.export` | Security-authorized human; explicit purpose and reason; exact scope; evidence hash verified; append-only export event | No export; no state change |
| Revalidate / call CheckoutService | No standalone Quarantine permission is sufficient | Approved dual-control decision plus complete B1–B8 revalidation; server-side authorization; original immutable payload and idempotency identity | No financial writes or success receipt |

## 6. Required negative authorization tests

Tests must exercise the service/API boundary, not only UI visibility. Each denial test must assert no workflow privilege was granted and no financial side effect occurred.

- Unauthenticated caller cannot read or mutate a case.
- Access Service Token / `common_name` alone cannot act as reviewer, approver, auditor, or exporter.
- Principal from another organization cannot enumerate, read, assign, transition, or export the case.
- Same organization but unassigned store cannot access the case.
- Reviewer assigned to Store A cannot act on Store B.
- Submitter cannot review, approve, or reject their own case.
- Same human identity cannot satisfy reviewer and approver requirements, including through multiple sessions or role aliases.
- Key administrator cannot unilaterally approve a case involving a key they administered.
- Reviewer permission can record a recommendation but cannot approve reconciliation or perform final rejection; the separately authorized disposition capability is required for final rejection. Approver permission cannot rewrite the recommendation or evidence.
- Auditor can read integrity-checked views but cannot transition state or export raw evidence.
- Generic `audit.read`, `rbac.manage`, `settings.manage`, `pos.discount`, and `pos.discount.approve` do not grant any Quarantine-specific capability.
- Export without Security authorization, explicit reason, verified evidence hash, or successful append-only export audit event is denied.
- Tampered evidence hash blocks view/export/transition and cannot be overwritten to restore approval eligibility.
- Audit append failure blocks approval, rejection, reassignment, and export from reporting success.
- SLA expiry and maximum-age escalation cannot approve, reject, commit, release idempotency, or delete evidence.
- Approval cannot bypass B1–B8 revalidation or invoke direct financial SQL.

For every test that attempts to reach a financial state without the full authorized path, assert zero new order, payment, cash movement, settlement, inventory balance/ledger mutation, financial success receipt, and POS outbox acknowledgement. Also assert that the original idempotency reservation and evidence remain intact.

## 7. Audit event contract

Every privileged action should append an immutable event containing at minimum:

- event ID and case ID;
- authenticated human actor ID (or explicit service identity for a non-human system event);
- organization and store scope;
- action, reason code, and reason text where required;
- previous and resulting workflow state;
- reviewer and approver IDs where applicable;
- evidence hash and canonicalization version;
- request/correlation ID and server-controlled timestamp;
- export purpose and evidence reference for raw exports, without embedding secrets.

Audit history must be append-only. A correction is a new event; no event or evidence record is updated in place to erase history. Raw evidence export must be separately auditable from ordinary redacted case viewing.

## 8. Decisions still required before implementation

Security and the owner must explicitly approve, in a separate decision record:

1. Final permission identifiers and descriptions.
2. Which existing human roles, if any, may receive each capability, with organization/store-scoped bindings and no implicit broad-admin bypass.
3. Whether reviewer assignment is explicit per case and who may perform audited reassignment.
4. The exact incompatibility rules for submitter, reviewer, approver, and key administrator identities, including whether any rejection requires a second actor under the final disposition policy.
5. Security personnel eligibility and approval process for raw evidence export.
6. Audit-event storage/append guarantees and failure behavior.
7. Automated authorization test ownership and required CI gates.

Until those decisions are recorded and independently reviewed, this proposal must not be converted into migrations, permission seed data, grants, RLS policies, runtime routes, or role assignments.

## 9. Explicit non-authorization

This proposal does not authorize implementation, database/schema migrations, RLS or grants changes, permission seeding, role assignment, secrets or credential changes, Cloudflare provisioning, DNS changes, deployment, merge, paid-plan upgrades, or Production changes. CF-01 remains HOLD until B1–B8, threat-model review, independent Security review, exact-head CI, cross-runtime tests, and isolated live Staging E2E pass.
