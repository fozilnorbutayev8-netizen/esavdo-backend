# Notification Phase A Approval Package

**Package status:** Proposed for review; no decision or approval recorded.
**Covered decisions:** DR-A01–DR-A05, DR-B02, and the initial-scope proposal for DR-C06.
**Purpose:** Give each responsible approver a concrete statement to approve, reject, or return with conditions before Phase A entry.

This package consolidates recommendations from [`NOTIFICATION_TECHNICAL_CONTRACT.md`](NOTIFICATION_TECHNICAL_CONTRACT.md), [`NOTIFICATION_APPROVAL_CHECKLIST.md`](NOTIFICATION_APPROVAL_CHECKLIST.md), [`NOTIFICATION_DECISION_REGISTER.md`](NOTIFICATION_DECISION_REGISTER.md), and [`NOTIFICATION_DECISION_TRIAGE.md`](NOTIFICATION_DECISION_TRIAGE.md). It does not amend those documents or decide any Pending item. A recommendation below is not an approval. The Decision Register remains the approval record and must contain the approver, role, decision, date, evidence, and conditions.

No source, entity, migration, or schema is created by this package. It authorizes no implementation, migration execution, worker deployment, provider traffic, or production activation. Phase A is **not ready to start** until its entry evidence below is supplied and accepted by the required roles.

## 1. Approval response rule

For each decision, each named role should respond independently with one of:

- **APPROVE** — the proposed choice is accepted within that role's authority, based on the cited evidence.
- **REJECT** — the proposal is not acceptable; state the required alternative or reason.
- **APPROVE WITH CONDITIONS** — list each condition, owner, and evidence needed. The decision remains Pending until the conditions are closed and recorded.

Legal, Privacy/Data Protection, and Security must each have a separate named approver and separate decision record. A joint review meeting or combined response must not be recorded as approval for multiple roles. Apply the same per-role record rule to Finance/Accounting, Tax, Audit, DBA/Platform, and SRE/Operations when their approval is required.

An implementation owner may not substitute for Legal, Tax, Privacy/Data Protection, Finance/Accounting, provider-owner, or other professional approval. DBA/Platform approval covers technical feasibility only; it does not select a legal basis, retention period, erasure policy, or consent rule. If one person holds more than one technical role, record each role and its evidence separately.

## 2. Repository facts and approval boundary

The contract records that the application uses PostgreSQL configuration, `synchronize: false`, timestamped TypeORM migrations, and `migrationsTransactionMode: 'all'`. The existing Cart integration harness uses PostgreSQL 17, but the production PostgreSQL version is not stated. The repository has no Notification persistence tables, Notification worker, general provider adapter, or worker deployment configuration. These facts are documented in the contract's §2 and §14; the proposed schema and transaction/lock design are in §§4 and 9.

The proposed Phase A schema consists of `notification_outbox`, `notification_messages`, `notification_deliveries`, `notification_delivery_attempts`, and `notification_preferences`. User-recipient deletion behavior, notification retention, payload field classification, and several FK actions remain unresolved. All proposed schema details remain subject to DR-A01–A05 and DR-B02 review.

### Current approval status

| Item | Current status | What this package does |
|---|---|---|
| DR-A01–DR-A05 | Pending | Presents candidate decisions and approval wording; does not close them. |
| DR-B02 | Pending | Presents candidate payload and allowlist contract; does not approve stored fields. |
| DR-C06 | Pending | Proposes deferring Push from the initial scope only; does not approve future Push behavior. |
| ADR-PII-01 through ADR-PII-05 | Proposed / Pending Approval | Preserves all five statuses and leaves every option unaccepted. |

## 3. Decisions submitted for approval

### DR-A01 — Production PostgreSQL target and capabilities

**Current problem.** Application configuration identifies PostgreSQL but does not establish the production server version, managed-service limitations, or available extensions/functions. The PostgreSQL 17 Cart test image is test infrastructure only and cannot be used as production evidence. The migration depends on confirmed support for features such as `uuid`, `jsonb`, partial indexes, constraints, and the proposed `FOR UPDATE SKIP LOCKED` worker claims.

**Proposed resolution.** DBA/Platform supplies an evidence-backed production target/capability matrix before the Phase A schema is frozen. SRE/Operations confirms that the stated target matches the deployment environment. Record the exact service/version and limits; design only against features that are verified or explicitly approved as the supported target range. Do not infer production values from the test runner.

**Alternatives.**

1. Approve an explicit supported PostgreSQL version range and restrict DDL/queries to its common capabilities.
2. Approve a minimum version and use its documented capabilities.
3. Avoid an unapproved database extension by using application-generated UUIDs, if the DBA confirms that is needed.

No version, extension, or alternative is selected in this package.

**Technical and security consequences.** The decision affects DDL syntax, UUID generation, JSONB checks/equality, partial indexes, lock/claim behavior, transactional migration feasibility, connection capacity, and compatibility testing. Unsupported assumptions can cause migration failure or alter concurrency behavior. Limiting extension privileges and documenting managed-service restrictions reduces deployment surprises; the target evidence must not expose credentials or connection secrets.

**Approvers.** DBA/Platform approves the actual database target and capability matrix. SRE/Operations confirms deployed environment and operational limits. Backend Architect may prepare the compatibility matrix but cannot invent target facts.

**Evidence required.** Sanitized production service/version evidence; approved extension/function availability; managed-service restrictions; connection and transaction/isolation limits relevant to the design; and the isolated PostgreSQL test target/version to use. No production connection or SQL execution is requested by this package.

**Approval text.**

> **DBA/Platform — DR-A01:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed evidence [link/version] and confirm the production PostgreSQL target is [service/version], with the relevant capabilities and constraints recorded in [matrix]. Conditions or reason: [text].”
>
> **SRE/Operations — DR-A01:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I confirm the environment evidence in [link/version] matches the intended deployment target and the stated operational limits. Conditions or reason: [text].”

**Register status:** Pending.

### DR-A02 — Recipient reference, user FK, and deletion behavior

**Current problem.** A recipient subject ID is linkable personal data. The schema needs a stable recipient reference, but `ON DELETE RESTRICT`, nullable `SET NULL` with a redaction marker, and an opaque reference without a direct user FK have different effects on account deletion, history, uniqueness, and reconciliation. No option is selected.

**Proposed resolution.** Persist a recipient subject reference only; never store raw phone, email, Telegram destination, or Push token in the Phase A recipient columns. Privacy/Data Protection separately approves the personal-data classification and recipient lifecycle. Legal separately approves applicable legal and deletion requirements. Security separately reviews access and re-identification risk. Product/Operations defines what happens when a recipient is deleted or unavailable. DBA/Platform then confirms the selected FK, nullability, and uniqueness behavior is technically sound. Do not choose the FK action before the lifecycle decision.

**Alternatives.**

1. `ON DELETE RESTRICT`, retaining the reference and potentially preventing user deletion while notification history exists.
2. Nullable reference with `SET NULL` and an approved redaction representation, requiring rules for uniqueness and historical support.
3. Opaque recipient reference without a direct FK, requiring controlled mapping, reconciliation, and a separate mapping lifecycle.

None is accepted; the recipient reference itself remains personal data unless the authorized Privacy approver determines otherwise.

**Technical and security consequences.** A direct FK gives referential integrity but couples notification history to user deletion and can create FK lock interactions. Nulling or removing the reference may weaken deduplication/history joins unless a stable, approved alternative is defined. An opaque mapping can reduce direct linkage in notification tables but adds a sensitive mapping store and access boundary. Raw destinations in rows/logs would materially increase exposure and are outside the proposal.

**Approvers.** Privacy/Data Protection separately approves personal-data classification and recipient lifecycle. Legal separately approves applicable legal and deletion requirements. Security separately approves exposure/access controls. Product/Operations approves missing-recipient behavior. DBA/Platform reviews FK feasibility only. Finance/Accounting participates if a notification record is used as financial or fiscal evidence.

**Evidence required.** Field classification and data-flow diagram; recipient lifecycle for active, deleted, and unavailable users; approved FK action/nullability and redaction/deduplication behavior; access-control review; and isolated PostgreSQL constraint/deletion test cases. If checkout or order data is included, the relevant PII ADR gates in §4 also apply.

**Approval text.**

> **Privacy/Data Protection — DR-A02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve the personal-data classification, minimization, and recipient lifecycle described in [decision/evidence link] for the stated notification data classes. This is my Privacy decision only. Conditions or reason: [text].”
>
> **Legal — DR-A02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed applicable legal and account-deletion requirements for the recipient behavior described in [decision/evidence link]. This is my Legal decision only. Conditions or reason: [text].”
>
> **Security — DR-A02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed the recipient identifier classification, access boundary, and exposure controls in [link/version]. Conditions or reason: [text].”
>
> **Product/Operations — DR-A02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. For a deleted or unavailable recipient, the approved behavior is [explicit behavior]. Conditions or reason: [text].”
>
> **DBA/Platform — DR-A02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. Given the separately approved lifecycle [reference], I confirm the proposed FK/nullability/uniqueness behavior is technically feasible and its lock effects are reviewed. This is not approval of retention or privacy policy. Conditions or reason: [text].”

**Register status:** Pending.

### DR-A03 — Retention, deduplication markers, deletion, and legal holds

**Current problem.** No retention period or start event is established for outbox payloads, recipient references, messages, deliveries, attempts, provider IDs, preferences, or deduplication records. Deleting an event key too early may permit an old event to be replayed. Legal holds, account erasure, backups, replicas, and post-restore enforcement also affect the lifecycle.

**Proposed resolution.** Approve a table/field-level lifecycle matrix before retention-sensitive columns or cleanup behavior are frozen. For each record class, specify its purpose, retention start event, permitted disposition, deduplication/replay barrier, legal-hold handling, backup/replica/restore treatment, and responsible owner. Keep payloads minimal. Do not set durations in this package or in implementation convention.

**Alternatives.**

1. Retain complete delivery/attempt history for a domain-approved period.
2. Retain reduced operational evidence after terminal delivery state.
3. Retain a minimal deduplication tombstone separately from message content.

These options can be combined by data class only after the responsible domain approvers define what evidence must remain. None is selected.

**Technical and security consequences.** Longer retention increases the exposure window and storage/access burden; shorter retention can remove support, reconciliation, audit, or duplicate-prevention evidence. Separating tombstones may reduce stored content but creates an additional uniqueness, cleanup, and restore contract. Cleanup must respect FK ordering, active leases, holds, and approved backup/replica rules; it must not delete accepted checkout evidence or weaken a historical `RESTRICT` requirement.

**Approvers.** Legal separately approves applicable retention obligations and holds. Privacy/Data Protection separately approves data-class lifecycle and erasure handling. Finance/Accounting approves financial-history needs where relevant. Security separately approves security/access controls. The Audit-Control Owner separately approves audit evidence. SRE/Operations separately approves operational cleanup, backup/restore handling, and runbook evidence. DBA/Platform validates FK, backup, replica, and restore feasibility only; it does not choose a retention period or legal policy.

**Evidence required.** Signed lifecycle matrix by table/field, including retention start events and disposition; dedupe-marker and replay window decision; legal-hold and account-deletion handling; backup/replica/restore enforcement decision; DBA/Platform feasibility review; and a separate SRE/Operations runbook covering cleanup ownership, hold-aware pause/resume, backup/restore operational steps, monitoring, and verification evidence. SRE evidence confirms operational feasibility only and does not select retention or legal policy. No duration is supplied by this package.

**Approval text.**

> **Legal — DR-A03:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve applicable retention obligations, legal holds, and permitted disposition in [matrix link/version] within my authority. This is my Legal decision only. Conditions or reason: [text].”
>
> **Privacy/Data Protection — DR-A03:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve the data-class lifecycle, minimization, and erasure handling in [matrix link/version] within my authority. This is my Privacy decision only. Conditions or reason: [text].”
>
> **Finance/Accounting — DR-A03:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I confirm the record classes and retention evidence required for financial reconciliation in [matrix link/version]. Conditions or reason: [text].”
>
> **Security — DR-A03:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed security controls, access, and deduplication/replay exposure in [link/version]. This is my Security decision only. Conditions or reason: [text].”
>
> **Audit-Control Owner — DR-A03:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve the audit evidence classes and access/retention evidence in [link/version] within my authority. Conditions or reason: [text].”
>
> **DBA/Platform — DR-A03:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I confirm the approved lifecycle can be enforced with the proposed FK, backup, replica, and restore design in [review]. I do not approve or select retention/legal policy. Conditions or reason: [text].”
>
> **SRE/Operations — DR-A03:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed cleanup ownership, hold-aware pause/resume, backup/restore operational steps, monitoring, and the verification runbook in [link/version]. I confirm operational feasibility only; I do not select retention or legal policy. Conditions or reason: [text].”

**Register status:** Pending.

### DR-A04 — FK, composite ownership, uniqueness, indexes, and attempt history

**Current problem.** The proposed schema needs to ensure that messages belong to outbox events, deliveries refer to the correct message/event/recipient tuple, and attempts belong to a delivery. Unique-index and FK checks can wait on concurrent transactions and take implicit locks. Index and cardinality choices affect worker claims, deletion, and the approved lock hierarchy. The ERD/DDL and FK actions have not received approval.

**Proposed resolution.** Review the five-table ERD and constraint/index contract together before migration design is frozen. The current contract proposes:

- `notification_outbox`: primary key on `id`, unique `(producer, event_key)`, allowed-state and nonnegative-attempt checks.
- `notification_messages`: FK to outbox; unique `(outbox_event_id, recipient_subject_id, template_key)`; composite unique target `(id, outbox_event_id, recipient_subject_id)` for delivery ownership.
- `notification_deliveries`: composite ownership FK `(message_id, outbox_event_id, recipient_subject_id)` to the message; unique `(outbox_event_id, channel, recipient_subject_id)`; explicit status/attempt checks.
- `notification_delivery_attempts`: FK to delivery and unique `(delivery_id, attempt_no)`.
- `notification_preferences`: composite primary key `(user_id, event_category, channel)`.
- Queue indexes on ready work and expired leases, with partial predicates matching the reviewed state machine.

These are proposals from the contract, not approved DDL. User FK delete behavior, index details, and any table/column changes remain open.

**Alternatives.**

1. Keep a separate attempt-history table (the current proposal), preserving attempt-level evidence.
2. Keep only mutable attempt counters/last error on delivery, reducing rows but losing per-attempt history.
3. Add per-device Push endpoint rows and endpoint-specific delivery uniqueness, increasing schema and token lifecycle scope.

The alternatives change evidence, retry, integrity, lock, and privacy behavior. No alternative is approved.

**Technical and security consequences.** Composite FKs enforce ownership in PostgreSQL but add implicit key-lock checks; unique-index conflicts may block and must have deterministic error handling. Parent-before-child insertion order and consistent multi-ID ordering are required. Queue indexes improve claims but add write/storage cost and must align with predicates. Recipient indexes expose linkable identifiers and need a query justification/access review. Attempts preserve debugging/audit evidence but increase retention and PII classification scope. The global business lock order remains unchanged; worker locking follows the Notification-specific order already proposed in contract §9.

**Approvers.** Backend Architect proposes ERD/DDL. DBA/Platform approves FK, unique/check/index, transaction, and lock feasibility. Security separately reviews security exposure and access paths; Privacy/Data Protection separately reviews recipient linkage and index exposure. Product/Operations approves logical delivery cardinality and the DR-C06 Push scope. Finance/Accounting and the Audit-Control Owner each participate separately if attempts or notifications become financial/audit evidence.

**Evidence required.** Reviewed ERD and DDL proposal; documented FK actions and composite ownership invariants; query/index justification and claim predicates; implicit FK/unique-lock review; approved DR-C06 scope; and a PostgreSQL integration test plan for constraints, duplicate races, and concurrent claims. Apply/constraint test results are Phase A acceptance evidence after implementation, not evidence available at this pre-implementation review.

**Approval text.**

> **DBA/Platform — DR-A04:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed ERD/DDL [version], FK actions, unique/check constraints, indexes, and implicit lock effects. I confirm the proposed design is technically feasible for the approved target in DR-A01. Conditions or reason: [text].”
>
> **Security — DR-A04:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed security exposure, access paths, and controls for recipient identifiers and indexes in [review]. This is my Security decision only. Conditions or reason: [text].”
>
> **Privacy/Data Protection — DR-A04:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed personal-data classification, minimization, and retention classification for recipient identifiers and indexes in [review]. This is my Privacy decision only. Conditions or reason: [text].”
>
> **Product/Operations — DR-A04 / DR-C06:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve the initial logical delivery cardinality and the stated Push scope boundary in §3 DR-C06. This does not approve future Push fan-out or endpoint behavior. Conditions or reason: [text].”
>
> **Backend Architect — DR-A04:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I confirm the ERD/DDL proposal preserves ownership constraints, deterministic lock order, and the contract's approved lifecycle boundaries. Conditions or reason: [text].”

**Register status:** Pending.

### DR-A05 — Additive migration, transaction mode, and rollback guard

**Current problem.** The project runs TypeORM migrations in one transaction (`migrationsTransactionMode: 'all'`) and uses `synchronize: false`. A migration must fit the production runner and not change existing production migrations. A down migration must not destroy retained notification data. Migration execution and deployment are separate controlled actions.

**Proposed resolution.** Use a new timestamp-named additive migration, keep the current transaction mode and `synchronize: false`, and leave existing production migrations unchanged. Design the down migration to refuse destructive rollback while notification data remains, unless an independently approved data-disposition process has occurred. Preserve apply/rollback only in an isolated test environment. Approval of this plan is not permission to run a migration.

**Alternatives.**

1. Use non-transactional or online-index operations only if a separate DBA/Platform review authorizes and documents any required migration-runner/deployment change.
2. Use an unguarded destructive down migration; this is not recommended because it could delete retained history and is inconsistent with the rollback safety requirement.

**Technical and security consequences.** A single transaction supports atomic DDL on the target but may limit operations that require non-transactional index creation; compatibility must be verified against DR-A01. Additive changes reduce compatibility risk but still require deployment ordering. A guarded down migration protects retained data but may intentionally refuse rollback and require a recovery/forward-fix procedure. `synchronize: false` avoids runtime schema drift.

**Approvers.** DBA/Platform approves database and migration/rollback feasibility. SRE/Operations separately approves runbook, recovery, and operational change plan. Backend Architect confirms migration conventions and compatibility. Legal and Privacy/Data Protection separately own their applicable retention and privacy-policy decisions; DBA approval cannot replace them.

**Phase A entry evidence — DR-A05 decision approval.** Before Phase A implementation begins, DBA/Platform and SRE/Operations review a concrete additive migration design, including proposed SQL/DDL, guarded down behavior, compatibility with `migrationsTransactionMode: 'all'` and `synchronize: false`, and the rollback/recovery runbook. Backend Architect reviews project-convention compatibility. Once these entry artifacts receive the required role-specific approvals and are recorded, DR-A05 may be approved for Phase A entry. This approves the design only; it does not authorize migration execution.

**Phase A exit evidence — acceptance after separately authorized implementation.** Isolated PostgreSQL tests must prove migration apply/no-op behavior, refusal to roll back when retained rows exist, safe rollback in an empty test database, and required constraint checks. These tests are Phase A completion criteria, not prerequisites to begin authorized Phase A work. They have not been run or supplied here.

**Approval text.**

> **DBA/Platform — DR-A05:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed migration plan [version] and confirm additive scope, transaction-mode compatibility, and the data-preserving rollback guard are technically acceptable for the target in DR-A01. This does not authorize execution. Conditions or reason: [text].”
>
> **SRE/Operations — DR-A05:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve the rollback/recovery runbook and operational sequencing in [link/version], subject to a separate change authorization for execution. Conditions or reason: [text].”
>
> **Backend Architect — DR-A05:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I confirm the proposed migration follows project naming/configuration, preserves `synchronize: false`, and does not edit existing production migrations. Conditions or reason: [text].”

**Register status:** Pending.

### DR-B02 — Outbox payload schema, versioning, and PII allowlist

**Current problem.** The proposed outbox uses versioned `jsonb` and message `safe_context`, but no field-level allowlist, event payload schema, or retention classification is approved. Recipient IDs are linkable personal data. Broad payloads, raw destinations, rendered content, or checkout/fiscal snapshots could copy sensitive data into a durable history with unresolved retention and deletion behavior.

**Proposed resolution.** Define a versioned, minimal payload schema containing only the approved event/aggregate reference or revision, recipient subject reference, template key/version where needed, and individually classified non-sensitive context. Maintain an explicit field allowlist for both outbox `payload` and message `safe_context`. Exclude raw phone/email/destination, Push tokens, OTPs, password/reset tokens, secrets, unrestricted business snapshots, rendered bodies, and address or financial/fiscal data unless the relevant separate policy and spec/plan gates approve them. Store no field merely because it is available in the producer transaction.

**Alternatives.**

1. Resolve most content from aggregates at dispatch time: smaller stored payload but couples delivery to later record state/availability and raises DR-C01 timing questions.
2. Store a field-level allowlisted snapshot: deterministic rendering inputs but increases retained data and requires per-field classification.
3. Store encrypted rendered content: can preserve exact content but increases PII, encryption/key-management, deletion, and retention obligations; it depends on separate Security, Privacy/Data Protection, and Legal decisions within their respective authority and does not inherit ADR-PII-01 approval automatically.

No storage/content/encryption option is accepted.

**Technical and security consequences.** Schema versioning supports controlled compatibility and replay but requires validation for every producer version. Minimal references reduce persisted data but can make later rendering depend on mutable source records. Snapshotted context improves reproducibility but broadens the exposure and retention footprint. Treat subject IDs as personal data; logs and metrics must not include payloads or recipient identifiers. Any order-linked copies must not replace, shorten, or delete accepted checkout evidence protected by ADR-PII-02.

**Approvers.** Backend Architect owns JSON schema/version compatibility. Product/Operations identifies required event content and template variables. Security separately approves security controls and exposure; Privacy/Data Protection separately approves classification, minimization, and deletion implications; Legal separately approves applicable legal and retention treatment. Finance/Accounting, the relevant fiscal operator, and the Audit-Control Owner each approve their respective domain if financial, fiscal, or audit content is proposed. DBA/Platform reviews storage/index impacts but cannot approve content policy.

**Evidence required.** Versioned JSON schema; field-by-field inventory naming source, purpose, classification, and retention/disposition; representative payload examples for each initially supported event (with synthetic values); template variable requirements; compatibility/mismatch examples; log/metric redaction review; and approved treatment for any PII-bearing field. No sample real recipient data or credentials should be attached.

**Approval text.**

> **Product/Operations — DR-B02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I confirm the required event content and template variables are represented in [schema/examples], and no unlisted business field is required for the initial event set. Conditions or reason: [text].”
>
> **Security — DR-B02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed the field inventory and security controls, access, and exposure for the stated scope. This is my Security decision only. Conditions or reason: [text].”
>
> **Privacy/Data Protection — DR-B02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve the listed personal-data classifications, minimization, and deletion treatment for the stated scope. No unlisted field is approved by this Privacy decision. Conditions or reason: [text].”
>
> **Legal — DR-B02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I reviewed applicable legal and retention treatment for the listed fields and scope. This is my Legal decision only. Conditions or reason: [text].”
>
> **Backend Architect — DR-B02:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve schema/version contract [version] as a technical interface, conditional on the named domain approvals for every stored field. Conditions or reason: [text].”

**Register status:** Pending.

### DR-C06 — Initial Push scope proposal only

**Current problem.** The base delivery contract has one logical delivery per `(outbox_event_id, channel, recipient_subject_id)`. Push may require multiple device endpoints, token lifecycle and per-device retries, none of which is defined. Device-level rows would change Phase A schema and require separate privacy/security and product decisions.

**Proposed scope decision.** Exclude Push sending, provider integration, device-token storage, endpoint registration, and endpoint-specific retries from the initial Notification scope. For Phase A, review only the existing proposed logical user/channel delivery cardinality; do not add a per-device endpoint table. This is a sequencing/scope proposal only. It does not reject or permanently remove Push, select provider-side fan-out, approve token handling, or claim Push is ready. Revisit Push as its own future decision. If a future requirement needs per-device tracking, reopen DR-A04 and the schema/migration review before implementation. Keep any channel configuration and `CHECK` decision explicit in the eventual reviewed ERD; the scope proposal alone does not determine that detail.

**Alternatives.**

1. Include endpoint-level delivery rows now, requiring approved token collection, lifecycle, access/deletion, endpoint uniqueness, retries, and new schema before Phase A is frozen.
2. Keep one logical user/channel delivery and later use provider-managed fan-out, but only if Product accepts that behavior and a selected provider documents it.
3. Defer all Push behavior as proposed above and decide its delivery model when the channel is prioritized.

Only alternative 3 is submitted as the initial-scope proposal; alternatives 1 and 2 remain open for future review.

**Technical and security consequences.** Deferral avoids collecting push tokens and avoids introducing device-level uniqueness/locking before its lifecycle is approved. It also means the first schema cannot independently represent per-device success/failure. Future Push may require a reviewed additive schema change or a revision before the initial migration; no provider fan-out guarantee is assumed. No Push send or endpoint data is authorized.

**Approvers.** Product/Operations approves initial channel scope. DBA/Platform confirms the Phase A logical-delivery schema is technically consistent and that device-level storage is excluded. Privacy/Data Protection and Security must separately review any future token processing; this scope statement approves neither. Provider-owner approval is needed later for any chosen Push provider/fan-out semantics.

**Evidence required.** Product/Operations scope record naming Push as excluded from the initial implementation and activation; DBA/Platform review of the selected initial cardinality in the ERD; and a tracked future gate requiring separate Product, provider-owner, Privacy/Data Protection, Security, and DBA/Platform decisions before device-token or Push-delivery work.

**Approval text.**

> **Product/Operations — DR-C06 initial scope:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I approve excluding Push sending and endpoint/token storage from the initial Notification scope. This is not a permanent rejection and does not choose future fan-out semantics. Conditions or reason: [text].”
>
> **DBA/Platform — DR-C06 initial schema:** “APPROVE / REJECT / APPROVE WITH CONDITIONS. I confirm the proposed initial logical user/channel delivery cardinality can be reviewed without device-level endpoint rows, and I record any required ERD/schema conditions. This does not approve future Push behavior. Conditions or reason: [text].”

**Register status:** Pending.

## 4. PII ADR alignment

The five PII ADRs remain **Proposed / Pending Approval**. No option is Accepted, and this approval package does not change their scope or status.

| ADR | Phase A boundary |
|---|---|
| [ADR-PII-01](docs/adr/ADR-PII-01-address-snapshot-encryption-and-key-management.md) | Does not select an encryption or key policy for notification data. Do not store address snapshots or infer a shared key model. Any address/destination content needs its own approved classification and encryption treatment. |
| [ADR-PII-02](docs/adr/ADR-PII-02-quote-and-order-retention.md) | Notification copies cannot replace, shorten, or authorize deletion of linked accepted Quote, Consent, Quote Items, Shipment snapshots/Allocations, or Consent Items. Historical `ON DELETE RESTRICT` and the approved-evidence minimum remain. Any exception needs a separately approved spec/plan change. |
| [ADR-PII-03](docs/adr/ADR-PII-03-account-deletion-and-erasure.md) | Recipient FK/delete and erasure behavior must align with the later approved lifecycle. No redaction, crypto-erasure, hard deletion, backup, or restore mechanism is chosen here. |
| [ADR-PII-04](docs/adr/ADR-PII-04-financial-fiscal-and-audit-retention.md) | No financial/fiscal retention duration or legal basis is inferred. Keep financial/fiscal payloads out unless their approvals are obtained; do not put PII in immutable audit old/new payloads. |
| [ADR-PII-05](docs/adr/ADR-PII-05-snapshot-immutability-and-erasure.md) | This package creates no snapshot trigger or bypass and does not change checkout address storage. Erasure exceptions and backup/replica/restore enforcement remain unresolved. |

The notification-specific recipient and payload approvals in DR-A02, DR-A03, and DR-B02 are still required even if the PII ADRs later approve separate checkout data handling. Conversely, notification approval cannot substitute for any PII ADR, legal, privacy, security, finance, tax, fiscal-operator, or audit-owner approval.

## 5. Evidence still missing before Phase A entry

The source register and checklist record all covered decisions as Pending and Phase A as not ready. The following evidence has not been supplied in the reviewed documents:

1. **DR-A01:** Actual production PostgreSQL service/version and capability/constraint matrix, with DBA/Platform approval and SRE environment confirmation. The PostgreSQL 17 test image is not a substitute.
2. **DR-A02:** Separate Privacy/Data Protection and Legal decisions for recipient classification/lifecycle and applicable legal/deletion requirements; separate Security review; Product response to a missing/deleted recipient; and DBA feasibility review of the resulting FK/nullability behavior.
3. **DR-A03:** Separate Legal and Privacy/Data Protection decisions; approved table/field retention schedule and start events; deduplication marker/replay disposition; legal-hold and account-erasure handling; backup/replica/restore treatment; separate Finance/Accounting and Security/Audit decisions where applicable; DBA/Platform feasibility evidence; and a separate SRE/Operations cleanup/hold/restore runbook with monitoring and verification evidence. No retention duration may be guessed.
4. **DR-A04:** Reviewed ERD/DDL contract, FK actions, composite ownership rules, uniqueness/check constraints, index/query justification, lock implications, and test plan. The proposed schema in the contract is not an approved schema.
5. **DR-A05 entry:** DBA/Platform and SRE/Operations review of proposed additive SQL/DDL, guarded-down behavior, current transaction-mode compatibility, and operational recovery plan; Backend Architect compatibility review. Migration apply/down tests are **Phase A exit acceptance evidence**, after separately authorized implementation, not entry prerequisites.
6. **DR-B02:** Versioned payload schema and synthetic event examples; field-by-field purpose/classification/retention disposition; Product content requirements; separate Security, Privacy/Data Protection, and Legal decisions for the allowlist; and logging/metrics redaction review.
7. **DR-C06:** Product/Operations response to the initial Push deferral proposal and DBA/Platform confirmation of logical delivery cardinality for the reviewed schema.
8. **Approver records:** Named people with authority, role-specific decisions, dates, evidence references, and conditions in the Decision Register. A package review or verbal discussion alone is not closure.

Until the required entry evidence and role approvals are recorded, Phase A remains blocked. Once the entry gate is met, implementation still requires a separate authorized task. Phase A completion requires its isolated PostgreSQL migration/constraint tests and guarded rollback evidence; successful Phase A does not authorize Phase B, provider traffic, or production activation.

## 6. Suggested approval order

1. Obtain DR-A01 target/capability evidence and DR-A02/A03 professional lifecycle decisions in parallel.
2. Confirm DR-B02 field allowlist and relevant PII boundaries with Product, Security, Privacy, and Legal; keep order/address/financial/fiscal content out while its gates remain unresolved.
3. Record Product's DR-C06 initial Push deferral and DBA/Platform's logical-cardinality review.
4. Freeze the DR-A04 ERD/constraint/index proposal only after A01–A03, B02, and the C06 scope condition are understood.
5. Review the DR-A05 additive migration and rollback design against the approved target and schema. Record approvals separately from any later change authorization.

This order allows independent evidence collection in parallel but preserves all professional approval boundaries. It does not grant permission to write code, create or execute migrations, create schema objects, deploy workers, or send notifications.
