# Notification Decision Triage

**Status:** Analysis only; no decision or approval recorded.
**Inputs:** [`NOTIFICATION_DECISION_REGISTER.md`](NOTIFICATION_DECISION_REGISTER.md), [`NOTIFICATION_APPROVAL_CHECKLIST.md`](NOTIFICATION_APPROVAL_CHECKLIST.md), and their source [`NOTIFICATION_TECHNICAL_CONTRACT.md`](NOTIFICATION_TECHNICAL_CONTRACT.md).
**Scope:** Classify all 26 Pending decisions by who can resolve them and when they are needed.

## 1. Triage rules and current status

The register contains 26 decisions: **26 Pending, 0 Approved, 0 Rejected, 0 Deferred**. Triage groups below are scheduling/authority recommendations only; they do not change those statuses.

- **Internal technical decisions** can be resolved by the assigned project technical owner using repository behavior and PostgreSQL/TypeORM constraints. A professional or provider approval remains separate where the decision has such a component.
- **External approval required** means a domain role (DBA/Platform, Product, Security, Privacy, Legal, Finance, Provider, or SRE) must supply evidence before the blocking phase. “External” means outside the implementation owner's decision authority; it does not necessarily mean outside the company.
- **Implementation deferred** means the decision is not needed for an earlier phase. It may still require an external/domain approver when its phase arrives. Deferral does not make the decision approved or remove its later gate.
- PII ADRs 01–05 are all `Proposed / Pending Approval`; no option is Accepted. `READY FOR APPROVAL` in their audit matrix is not approval. Any notification use of order/quote/address/financial/audit data remains subject to the relevant ADR and specification/plan requirements. DBA/Platform cannot choose legal retention or privacy policy.

## 2. Group 1 — Internal technical decisions

These can be settled by the assigned backend architecture owner without choosing legal, product, or provider policy. They remain Pending until their owner records the technical decision and evidence.

### DR-B04 — Transaction-aware enqueue API and lock placement

- **Why this group:** The repository already uses `DataSource.transaction(async manager => ...)`; using that transaction's `EntityManager` prevents the business change and outbox event from diverging. The existing global lock protocol is preserved, with outbox write last.
- **Blocks:** Phase B.
- **Recommended option:** `NotificationOutboxService.enqueue(manager, event)`; no nested transaction, after-commit-only publish, or direct provider send.
- **Evidence/approval:** Backend Architect's transaction/lock review and PostgreSQL rollback test showing business data and outbox event commit or roll back together. If DBA review identifies new lock interactions, record that technical review separately.
- **Earliest resolution:** Now, at internal design review; implementation remains gated by Phase A and separate task authorization.

### DR-C05 — Provider registry capability interface

- **Why this group:** The abstract TypeScript boundary and error/result types can be designed without selecting a vendor. Provider owners must later verify actual capability values.
- **Blocks:** Phase C interface finalization; provider capability mapping blocks the affected Phase E adapter.
- **Recommended option:** Typed channel adapter and registry keyed by `(channel, provider_key)`, with explicit `idempotencyKeys`, `deliveryReceipts`, and normalized error classes. Do not claim a capability until its provider documents it.
- **Evidence/approval:** Backend Architect review of the interface and fake-provider contract tests. Provider-owner evidence is still required before setting capabilities or sending real traffic.
- **Earliest resolution:** Interface shape can be decided now; provider mappings no earlier than provider selection in Phase E.

### DR-D01 — Normalized internal error taxonomy

- **Why this group:** The application can define a small internal vocabulary independent of vendors; mapping HTTP/provider errors into it is provider-specific and remains deferred.
- **Blocks:** Generic taxonomy does not block A/B; provider mappings block Phase D and live use of each adapter.
- **Recommended option:** Normalize outcomes to `transient`, `permanent`, and `unknown` with bounded safe error codes; keep provider-specific classification in adapters.
- **Evidence/approval:** Backend Architect's classification contract and tests proving raw response bodies, credentials, and recipient data are not stored. Provider owners must later approve their mappings.
- **Earliest resolution:** Internal vocabulary now; concrete mappings in Phase E/provider integration.

## 3. Group 2 — External/domain approval required

These decisions gate Phase A and B. Internal technical analysis can prepare alternatives, but cannot replace the named approvers.

### DR-A01 — Production PostgreSQL target and capabilities

- **Why this group:** The repository configures PostgreSQL but does not state the production server version. The Cart test runner's PostgreSQL 17 image is not production evidence.
- **Blocks:** Phase A DDL/migration and all later PostgreSQL lock behavior that relies on unverified capabilities.
- **Recommended option:** Record the actual production version/service and extension/function availability before finalizing DDL; do not infer from test infrastructure.
- **Evidence/approval:** DBA/Platform evidence for target version, managed-service constraints, supported features/extensions, plus SRE confirmation of deployed environment.
- **Earliest resolution:** Now, before A's schema is finalized.

### DR-A02 — Recipient reference, user FK, and deletion behavior

- **Why this group:** Recipient identifiers are linkable personal data; `RESTRICT`, `SET NULL`, or no FK have different account-erasure and history consequences.
- **Blocks:** Phase A recipient FK/nullability and Phases B–C recipient handling.
- **Recommended option:** Store a recipient subject reference, never raw destination. Privacy/Data Protection separately approves personal-data classification and recipient lifecycle; Legal separately approves applicable legal/deletion requirements; DBA validates technical feasibility.
- **Evidence/approval:** Separate Privacy/Data Protection and Legal decisions on identity/deletion; separate Security review; Product missing-recipient behavior; DBA/Platform FK feasibility; PostgreSQL tests for the selected behavior.
- **Earliest resolution:** Now; mandatory before Phase A migration contract is frozen.

### DR-A03 — Retention, dedupe tombstones, deletion, and legal holds

- **Why this group:** Retention and erasure are legal/privacy/financial policy, not implementation defaults. Removing event keys too early can also reopen duplicate delivery.
- **Blocks:** Phase A retention-sensitive schema and Phase D cleanup/replay; production storage of these records.
- **Recommended option:** Approve a per-table/field retention matrix, legal-hold/backup/restore rules, and a dedupe-marker window before writing cleanup logic. No duration is proposed.
- **Evidence/approval:** Separate Legal and Privacy/Data Protection decisions; Finance/Accounting where applicable; separate Security and Audit-Control Owner reviews; DBA/Platform feasibility only; and SRE/Operations approval of cleanup ownership, hold-aware operations, backup/restore runbook, monitoring, and verification evidence. Evidence must name each record class, retention start event, hold and disposition, dedupe replay window, and backup/restore behavior.
- **Earliest resolution:** Now; mandatory before Phase A persists production notification history.

### DR-A04 — FK, uniqueness, indexes, and attempt-history schema

- **Why this group:** Composite ownership FKs, unique conflict behavior, partial indexes, and the extra attempt table determine PostgreSQL integrity and lock behavior.
- **Blocks:** Phase A schema; Push-specific endpoint cardinality must be resolved or explicitly excluded before the schema is frozen.
- **Recommended option:** Review the parent-before-child model, event/channel/recipient unique key, queue indexes, checks, and `notification_delivery_attempts` together. Defer per-device Push storage unless approved as an initial requirement.
- **Evidence/approval:** Backend Architect ERD/DDL proposal; DBA/Platform review of FK/index/lock feasibility; separate Security review of exposure and Privacy/Data Protection review of recipient indexes; Product's DR-C06 scope decision; isolated PostgreSQL constraint/concurrency test plan.
- **Earliest resolution:** Now, after DR-A01/A02/A03 constraints are known and DR-C06 is either resolved or Push is explicitly out of the initial schema scope.

### DR-A05 — Additive migration, transaction mode, and rollback guard

- **Why this group:** The current runner uses `migrationsTransactionMode: 'all'` and `synchronize: false`; deployment and safe rollback require DBA/Platform/SRE review.
- **Blocks:** Phase A implementation entry until the migration design and role reviews are approved. Running any migration additionally requires a separate execution/change authorization.
- **Recommended option:** New timestamped additive migration, preserve current runner settings, and make down migration refuse to drop retained data. Do not change existing production migrations.
- **Phase A entry / DR decision evidence:** Reviewed additive migration design, including proposed SQL/DDL and guarded down behavior; compatibility with `migrationsTransactionMode: 'all'` and `synchronize: false`; DBA/Platform decision; SRE/Operations runbook decision; Backend Architect compatibility review. Record DR-A05 as Approved for entry only after these design approvals are evidenced. This does not authorize migration execution.
- **Phase A exit / acceptance evidence:** After separately authorized implementation, isolated PostgreSQL tests prove apply/no-op behavior, refusal to roll back with retained rows, safe rollback on an empty test database, and constraint checks. These are phase-completion tests, not Phase A entry prerequisites.
- **Execution:** A separate change authorization is still required before any migration is run.
- **Earliest resolution:** Now after DR-A01/A03/A04 settle. Approval does not itself authorize running the migration.

### DR-B01 — Business event catalog, recipient, and event-key namespace

- **Why this group:** Event meaning, recipient eligibility, and notification timing are Product/Operations semantics; the backend cannot infer them from the current repository.
- **Blocks:** Phase B producer implementation and event-specific fan-out.
- **Recommended option:** Versioned event catalog with producer, trigger, recipient, and a stable non-PII key that distinguishes aggregate transitions.
- **Evidence/approval:** Product/Operations-approved event matrix with repeated-transition and replay examples; Backend Architect validates key implementation; Support reviews recovery behavior.
- **Earliest resolution:** Now, in parallel with Phase A decisions; must close before Phase B producer implementation.

### DR-B02 — Outbox payload schema/version and PII allowlist

- **Why this group:** Payload contents and retention determine data exposure and may affect the DB contract. Recipient IDs remain personal data unless the authorized Privacy approver says otherwise.
- **Blocks:** Phase A payload/storage contract and Phase B event producer; all PII-bearing sends.
- **Recommended option:** Versioned minimal payload of approved aggregate/recipient references, template key, and non-sensitive allowlisted context; no raw contacts, OTPs, tokens, secrets, or unrestricted snapshots.
- **Evidence/approval:** Backend JSON schema; Product content needs; separate Security, Privacy/Data Protection, and Legal decisions on field classification, minimization, and retention/deletion; compatibility examples.
- **Earliest resolution:** Now; this is an A gate if payload fields or retention affect schema, and a B gate before producer code.

### DR-B03 — Same-key duplicate and payload-mismatch behavior

- **Why this group:** The policy is technical, but the register requires DBA/Platform review of PostgreSQL unique-conflict semantics and Product confirmation that keys are not intentionally reused.
- **Blocks:** Phase B outbox producer and its unique index.
- **Recommended option:** Same `(producer,event_key)` with equal event/version/JSONB is a no-op; different content is an integrity conflict, preserves the first row, aborts the producer transaction, and raises a PII-safe alert.
- **Evidence/approval:** Backend key/payload test vectors; DBA/Platform review; real PostgreSQL concurrent tests for same-payload and mismatched-payload races; Product confirmation of event-key semantics.
- **Earliest resolution:** Now at design level; close before Phase B.

### DR-B05 — Worker runtime topology and claim configuration

- **Why this group:** Separate process vs HTTP lifecycle, replica count, shutdown, pool limits, and deployment are Platform/SRE decisions; DB claim load needs DBA review.
- **Blocks:** Phase B worker deployment and scaling.
- **Recommended option:** Separate Nest worker context using PostgreSQL polling/`SKIP LOCKED`; bounded concurrency; multiple replicas only after reviewed DB and SRE evidence.
- **Evidence/approval:** Platform/SRE deployment/runbook and shutdown plan; DBA pool/claim review; isolated PostgreSQL parallel-claim and lease tests.
- **Earliest resolution:** Now for topology; exact operating values can wait until Phase B load testing.

## 4. Group 3 — Implementation deferred

These do not need final resolution to design/implement A or an outbox-only B, provided the scope guard below is respected. Each still requires its listed approver before the indicated later phase or live use.

### DR-C01 — Recipient event-time snapshot vs send-time lookup

- **Why deferred:** No provider dispatch occurs in A/B. An outbox-only B can carry an approved recipient subject reference and no raw destination.
- **Blocks:** Phase C; if event-time contact snapshots are later required, reopen Phase A and obtain data/retention approval before adding fields.
- **Recommended option:** Candidate is reference-only and send-time contact resolution to minimize duplicate PII; it is not selected.
- **Evidence/approval:** Product/Operations delivery semantics; separate Privacy/Data Protection and Legal decisions on data treatment; separate Security access review; tests for changed/deleted contacts.
- **Earliest resolution:** Before Phase C design is frozen.

### DR-C02 — Preference defaults, mandatory categories, and opt-out race

- **Why deferred:** A/B can store candidate messages/deliveries without sending; preference enforcement is required before dispatch, not before a schema-only or outbox-only phase.
- **Blocks:** Phase C delivery and all preference-dependent activation.
- **Recommended option:** Recheck immediately before provider call and suppress disallowed work, while explicitly documenting the non-atomic check-to-send race.
- **Evidence/approval:** Product category/default matrix; separate Legal decision on applicable consent/opt-out requirements; separate Privacy/Data Protection decision on preference/data treatment; PostgreSQL concurrent opt-out/dispatch test.
- **Earliest resolution:** Before Phase C delivery worker sends any recipient data.

### DR-C03 — Provider acceptance, delivery receipt, and status semantics

- **Why deferred:** The outbox worker has no provider call. Delivery state/receipt contract is required when Phase C introduces dispatch and Phase E introduces channel receipts.
- **Blocks:** Phase C state contract and receipt-dependent Phase E behavior.
- **Recommended option:** Keep `provider_accepted` distinct; use `delivered` only for verified provider receipts.
- **Evidence/approval:** Provider documentation/sandbox; Product user-facing status approval; Security callback verification; out-of-order/replay tests.
- **Earliest resolution:** Before Phase C interface is frozen; channel-specific receipt details before Phase E.

### DR-C04 — Unknown outcome and resend policy

- **Why deferred:** Unknown results occur only after external provider dispatch, which is outside A/B.
- **Blocks:** Phase C delivery and Phase D retry; channel activation where the provider can time out ambiguously.
- **Recommended option:** Same-key retry only with documented provider idempotency; otherwise preserve `unknown` and do not auto-resend until event-specific duplicate/missed-message policy is approved.
- **Evidence/approval:** Provider key scope/window; Product/Operations risk matrix by event; Security replay review; timeout-after-acceptance test.
- **Earliest resolution:** Before Phase C live-provider behavior is implemented; no live traffic before closure.

### DR-C06 — One delivery per user/channel vs per-device Push

- **Why deferred:** Device-level Push is not needed for an outbox-only path or non-Push channels. It affects schema only if endpoint-specific retry is in initial scope.
- **Blocks:** Push Phase E. Phase A must explicitly either use the base logical user/channel key and defer Push, or approve endpoint cardinality before fixing schema.
- **Recommended option:** Defer Push endpoint rows; record Push excluded from initial channel scope and use one logical delivery per user/channel only if Product accepts provider-side fan-out.
- **Evidence/approval:** For the initial scope deferral, Product/Operations scope decision and DBA/Platform review of logical delivery cardinality. For future Push, separate Product/provider decisions on fan-out, separate Privacy/Data Protection and Security decisions on token lifecycle, DBA/Platform endpoint schema review, and multi-device/revocation tests if an endpoint model is selected.
- **Earliest resolution:** Before Phase A freezes delivery uniqueness, a scope-level deferral is enough to proceed without Push; full endpoint detail may wait until Phase E.

### DR-D02 — Backoff algorithm and numeric maximum attempts

- **Why deferred:** The formula can be reviewed internally now, but numeric attempts/backoff values are not needed for A/B and require provider load/SRE evidence for D.
- **Blocks:** Phase D operational retry; production sends remain blocked until configured.
- **Recommended option:** Full-jitter exponential delay with bounded exponent and finite max; keep outbox expansion and provider delivery limits separate. No numeric value is inferred.
- **Evidence/approval:** SRE/Operations approved per-channel values and retry budget; provider rate/timeout guidance; deterministic tests.
- **Earliest resolution:** Formula now if desired; numeric values before Phase D completion.

### DR-D03 — Timeout, lease, renewal, and `Retry-After` values

- **Why deferred:** Exact production timings need provider/SRE data; A/B can use test-only values while preserving the timeout/lease invariant.
- **Blocks:** Phase C reliable provider dispatch and Phase D rate-limit/retry behavior.
- **Recommended option:** Provider timeout plus finalization margin less than lease, or renew lease with same fencing token; valid `Retry-After` is a minimum wait.
- **Evidence/approval:** Provider semantics; SRE values; DBA connection/lock review; stale lease and 429 tests.
- **Earliest resolution:** Before Phase C real-provider calls; finalize before D/production.

### DR-D04 — Dead-letter access, replay, and audit authority

- **Why deferred:** A/B can create dead-letter states without operator tooling or replay. Manual recovery authority is needed before D operations or production traffic.
- **Blocks:** Phase D replay tooling and production operational readiness.
- **Recommended option:** Least-privilege, audited operator replay; do not edit original payload silently; use linked replay identity.
- **Evidence/approval:** Support/Operations runbook; separate Security access-role review; Product duplicate risk; separate Legal and Privacy/Data Protection decisions on applicable history handling; PostgreSQL replay uniqueness tests.
- **Earliest resolution:** Before Phase D tooling and before any production channel is enabled.

### DR-D05 — Monitoring thresholds and SLO

- **Why deferred:** No worker or channel currently runs; metric names can be sketched, but thresholds require expected volume and operational objectives.
- **Blocks:** Phase D completion and all production activation.
- **Recommended option:** Track PII-free age, backlog, retry, lease expiry, unknown/dead-letter/suppressed counts, provider acceptance/receipt, and worker health.
- **Evidence/approval:** SRE/Operations-approved SLO/alerts and dashboards; Product impact thresholds; Security telemetry review.
- **Earliest resolution:** Instrumentation design can start in D; numeric SLO/alerts before production.

### DR-E01 — Provider selection per channel

- **Why deferred:** No live adapter is needed for A/B. Each channel has independent external API, data, cost, idempotency, and receipt contracts.
- **Blocks:** Only the selected channel's Phase E adapter/activation.
- **Recommended option:** Approve one provider and owner separately for SMS, Email, Telegram, and Push; leave any unapproved channel disabled.
- **Evidence/approval:** Provider owner docs/sandbox; separate Legal review of applicable data terms, Privacy/Data Protection review of personal-data processing, and Security review of security controls; Product channel scope; Finance commercial review where applicable.
- **Earliest resolution:** When the relevant channel is prioritized, before its Phase E adapter work.

### DR-E02 — Push endpoint and multi-device token lifecycle

- **Why deferred:** Only Push endpoint-level delivery requires this storage. The current model can explicitly exclude Push and avoid premature token schema.
- **Blocks:** Push Phase E; if endpoint rows are selected, it reopens DR-A04 and Phase A before migration.
- **Recommended option:** Defer Push and endpoint storage until Product/provider confirm whether one logical user request can fan out safely.
- **Evidence/approval:** Product/provider fan-out; separate Privacy/Data Protection decision on token classification/deletion and Security decision on token access/controls; DBA/Platform schema; endpoint revocation/concurrency tests.
- **Earliest resolution:** Before Push Phase E; if per-device rows are wanted from day one, before Phase A schema freeze.

### DR-E03 — Provider credentials and secret rotation

- **Why deferred:** No provider credentials are needed for DB/outbox-only implementation. Secret custody is required before sandbox/live adapter calls.
- **Blocks:** Sandbox and live Phase E adapter execution; production activation.
- **Recommended option:** Use the organization's approved secret manager, scoped identities, environment separation, and tested rotation/revocation; do not choose a new platform here.
- **Evidence/approval:** Security custody/access decision; Platform/SRE deployment binding; provider credential scope; rotation and redaction evidence.
- **Earliest resolution:** Before first sandbox credential is used; definitely before live sends.

### DR-E04 — Webhook, receipt, and callback verification

- **Why deferred:** Callback handling is channel/provider-specific and unnecessary for outbox-only A/B. A channel without receipts can remain at `provider_accepted`.
- **Blocks:** Receipt-dependent Phase E behavior and any claim of actual delivery confirmation.
- **Recommended option:** Implement only documented authenticated/signed callbacks with replay/idempotency protection; otherwise do not represent acceptance as delivery.
- **Evidence/approval:** Provider callback spec/test vectors; Security signature/replay review; duplicate/out-of-order callback tests; Operations failure handling.
- **Earliest resolution:** Before enabling a provider receipt path in Phase E.

### DR-E05 — Template content, locale, and stored context

- **Why deferred:** A/B can use event/template keys and synthetic fixtures; final channel content/localization is not needed to prove transactional outbox behavior.
- **Blocks:** Phase E content deployment; field allowlist portions of DR-B02 must still be approved before any real payload is stored.
- **Recommended option:** Immutable template key/version and approved locale/context allowlist; do not persist rendered bodies by default.
- **Evidence/approval:** Product/content and Localization sign-off; separate Legal review of applicable content requirements, Privacy/Data Protection review of PII fields, and Security review of controls; rendering and missing-template tests.
- **Earliest resolution:** Before each template/channel enters Phase E; no production content before approval.

## 5. Minimum decisions to start Phase A

Phase A means implementing the DB contract/migration, not merely reviewing its design. It is not ready until the following evidence exists:

1. **DR-A01:** Actual PostgreSQL production target/capability evidence from DBA/Platform and separate SRE/Operations confirmation that the target matches the intended deployment. PostgreSQL 17 test image alone is insufficient.
2. **DR-A02:** Recipient reference and field classification; separate Privacy/Data Protection and Legal decisions on lifecycle/deletion; separate Security review; Product/Operations missing-recipient decision; DBA/Platform technical review of FK/nullability behavior; and a PostgreSQL constraint/deletion test plan, with test results at the applicable acceptance gate.
3. **DR-A03:** Separate Legal and Privacy/Data Protection decisions; applicable Finance/Accounting, Security, and Audit-Control Owner decisions; SRE/Operations cleanup/hold/restore runbook approval; DBA/Platform feasibility; retention, dedupe, legal-hold, backup/replica/restore, and deletion evidence. No period may be invented by implementation.
4. **DR-A04:** DDL/ERD, indexes, constraints, attempts history, deterministic lock behavior, and delivery cardinality reviewed by Backend Architect and DBA/Platform, with separate Security and Privacy/Data Protection reviews and Product/Operations DR-C06 decision as applicable.
5. **DR-A05 entry:** Proposed additive SQL/DDL, guarded rollback design, current transaction-mode compatibility, and rollback/recovery runbook approved by DBA/Platform and SRE/Operations, with Backend Architect review. Record DR-A05 approval for entry only after that evidence is supplied. Apply/down/rollback-guard tests are Phase A exit acceptance evidence after authorized implementation, not entry requirements. Separate execution authorization is still required.
6. **DR-B02:** Payload schema/version and field allowlist, with separate Product/Operations, Security, Privacy/Data Protection, and Legal decisions, because `jsonb` storage and retention depend on the data that may enter it. Finance/fiscal/audit approvals are additionally required if those data classes enter scope.
7. **DR-C06 scope condition:** Product/Operations must explicitly approve or reject excluding Push from the initial scope; DBA/Platform must review the proposed logical user/channel cardinality. Endpoint-level Push schema is not required if the deferral is approved. Full Push implementation can remain deferred.
8. Resolve the relevant PII ADR gates before any checkout/order/address/financial/audit notification data is stored. All five PII ADRs currently remain Pending.

Until these are met, only read-only design/review and evidence collection are safe; this triage does not authorize migration or code.

## 6. Minimum decisions to start Phase B

Phase B starts only after Phase A's approved schema is implemented and validated under separate authorization. The minimum B decisions are:

- **DR-B01:** Product-approved event catalog, recipients, trigger and stable non-PII event-key examples.
- **DR-B02:** Approved versioned payload schema/allowlist and retention handling.
- **DR-B03:** Same-key/same-payload no-op and same-key/different-payload conflict behavior, with PostgreSQL evidence.
- **DR-B04:** Caller `EntityManager` transaction contract and outbox-last lock placement.
- **DR-B05:** DBA/Platform/SRE worker topology, claim/lease model and resource budget.

DR-C01–C04 may remain Pending for an outbox-only B if there are no provider calls and no raw destination/content is stored; Phase B must not silently choose these policies. Preference evaluation and recipient contact resolution belong before Phase C dispatch.

## 7. Earliest resolution schedule

| Timing | Decisions |
|---|---|
| **Now, before A schema freeze** | DR-A01–A05, DR-B02; decide DR-C06 scope (endpoint schema now or Push explicitly excluded); parallelize DR-B01 event catalog. |
| **Before B implementation** | DR-B01–B05; A schema approval and separately authorized non-production Phase A implementation/test. Internal DR-B03/B04 can be prepared now but remain Pending until recorded. |
| **Before C dispatch** | DR-C01–C05, preference race/defaults within DR-C02, and DR-D03 timing invariant; external/provider approvals remain necessary. |
| **Before D operational retry/replay** | DR-D01–D05, including provider mapping, numeric retry values, replay authority, metrics/SLO. Generic error taxonomy/backoff formula can be prepared internally earlier. |
| **Before each E channel** | DR-E01/E03/E04/E05 for that provider/channel; DR-E02 only for Push. Unselected channels remain disabled. |

## 8. Fastest safe route

1. Run the external approvals for A01/A02/A03 in parallel; do not wait for provider selection to settle unrelated database facts.
2. In parallel, let the Backend Architect prepare the A04/A05 DDL and migration proposal without applying it, and resolve DR-B02 payload classification through separate Security, Privacy/Data Protection, and Legal reviews.
3. Explicitly defer Push endpoint storage for the initial scope unless Product/provider demonstrates it is required. This avoids making all non-Push work depend on a device-token schema; DR-C06 remains Pending until formally resolved.
4. Resolve internal DR-B03/B04 and the abstract DR-C05 interface design while approvals are collected; do not change their register status without the named owner recording evidence.
5. Only after all Phase A gates are closed and a separate authorized implementation task is issued, implement/test the additive DB contract in an isolated PostgreSQL environment. Then begin B as outbox-only: no provider calls, contact resolution, preference-policy guesses, or production activation.
6. Schedule C/D/E approvals just before their respective work. Keep any channel with unresolved provider, unknown-outcome, security, or operational decisions disabled.

This sequence minimizes idle time while keeping all professional approvals and production/migration controls intact.

## 9. Approval-status safeguard

This triage does not update the 26 decision statuses or any ADR. Unless a named approver records the required evidence in the register, each DR remains `Pending`. No migration, source/schema change, provider send, or production activation is authorized by this document.

