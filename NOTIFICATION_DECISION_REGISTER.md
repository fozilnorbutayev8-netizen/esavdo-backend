# Notification Decision Register

**Register status:** All decisions are `Pending`; no approval is recorded here.
**Source:** [`NOTIFICATION_TECHNICAL_CONTRACT.md`](NOTIFICATION_TECHNICAL_CONTRACT.md) and the existing PII ADR approval records.
**Purpose:** Track decisions that gate Notification implementation and activation.

**Decision count:** 26 total — 26 Pending, 0 Approved, 0 Rejected, 0 Deferred.

## 1. Status and authority rules

- Status values are `Pending`, `Approved`, `Rejected`, or `Deferred`. Every DR below is currently **Pending** because no named approval evidence has been supplied.
- A recommendation is a proposal for review, not an accepted decision. Do not set `Approved` from technical plausibility, this register, or a reviewer comment.
- An authorized technical owner may decide technical matters within their assigned competence. A single team member may hold multiple technical roles if those roles are formally assigned and the person's competence is recorded.
- Legal, Tax, Privacy/Data Protection, Finance/Accounting, provider-owner, and other professional approvals require a person qualified and authorized for that domain. A backend owner cannot self-approve such matters merely because the team has one member.
- DBA/Platform approval establishes technical feasibility only; it does not select retention, legal basis, consent, or privacy policy.
- A domain approval is recorded per role and does not replace other required approvals. Legal, Privacy/Data Protection, and Security decisions must be separate records, even when the same person is not available for all roles. Apply the same separate-record rule to Finance/Accounting, Tax, Audit, and technical roles when they are required. ADR status changes follow the existing PII ADR approval process.

## 2. PII ADR dependency status

These ADRs remain `Proposed / Pending Approval`. No option is Accepted. The PII approval matrix's `READY FOR APPROVAL` audit verdict is not an approval or implementation authorization.

| ADR | Current status | Notification dependency |
|---|---|---|
| ADR-PII-01 — Address Snapshot Encryption and Key Management | Proposed / Pending Approval | Do not infer its encryption/key choice for notification records. Any address snapshot or shared key policy remains blocked. |
| ADR-PII-02 — Quote and ParentOrder Retention | Proposed / Pending Approval | Order-linked notification copies cannot replace or shorten required accepted-evidence retention or historical `ON DELETE RESTRICT`. Any exception requires a separately approved spec/plan change. |
| ADR-PII-03 — Account Deletion, Erasure and Anonymization | Proposed / Pending Approval | Notification recipient FK/deletion and erasure behavior remains independently unresolved; do not let notification history silently block or bypass approved erasure. |
| ADR-PII-04 — Financial, Fiscal and Audit Retention | Proposed / Pending Approval | Do not assert financial/fiscal notification retention or copy PII into immutable audit old/new payloads. |
| ADR-PII-05 — Snapshot Immutability and Lawful Erasure | Proposed / Pending Approval | Notification tables do not grant a snapshot trigger bypass or authorize address-model changes. Backup/restore and erasure mechanisms remain unresolved. |

Notification-specific handling must be reviewed alongside the relevant ADRs wherever message content, identifiers, retention, or audit records overlap those subjects. This register does not expand or alter the PII ADR decisions.

## 3. Decision records

### Phase A — DB contract and migration

#### DR-A01 — Production PostgreSQL target and capabilities

- **Recommended option:** DBA/Platform records the actual production PostgreSQL version, managed-service behavior, and supported functions/extensions before finalizing DDL. Treat PostgreSQL 17 as test-runner evidence only; do not assume it is production.
- **Alternatives:** Support an explicitly approved version range; select a minimum version and use only its common feature set; use application-generated UUIDs if production extension availability is not approved.
- **Owner / approver:** Backend Architect gathers evidence; DBA/Platform is technical approver; SRE/Operations confirms deployed target. This can be an internal technical decision if those roles are assigned.
- **Component / blocking phase:** Migration SQL, UUID defaults, partial indexes, JSONB checks, `SKIP LOCKED`; blocks Phase A.
- **Status:** Pending.
- **Closure evidence:** Named DBA/Platform decision with production version/service, extension/function availability, and compatibility constraints; separate SRE/Operations confirmation that the evidence matches the intended deployment target; isolated PostgreSQL test target documented.

#### DR-A02 — Recipient reference, user FK, and deletion behavior

- **Recommended option:** Persist only a recipient subject reference, never the raw destination. Privacy/Data Protection separately approves personal-data classification and recipient lifecycle; Legal separately approves applicable legal/deletion requirements. DBA/Platform then validates the selected FK's technical effects.
- **Alternatives:** FK `RESTRICT`; nullable reference with `SET NULL` and approved redaction marker; no direct FK with an opaque recipient reference and controlled reconciliation. No option is selected.
- **Owner / approver:** Privacy/Data Protection separately approves personal-data classification and recipient lifecycle; Legal separately approves applicable legal and deletion requirements; Security separately reviews exposure; DBA/Platform approves FK feasibility only; Product/Operations defines missing-recipient behavior.
- **Component / blocking phase:** Message/delivery `recipient_subject_id`, FK and uniqueness constraints; blocks Phase A schema and recipient-facing Phases B–C.
- **Status:** Pending.
- **Closure evidence:** Separate Privacy/Data Protection decision on data classification/lifecycle; separate Legal decision on applicable legal/deletion behavior; separate Security exposure review; Product/Operations decision on missing recipients; DBA/Platform feasibility review of the selected FK/nullability contract; and PostgreSQL constraint/deletion test plan/results at the applicable phase gate.

#### DR-A03 — Notification retention, dedupe tombstones, deletion, and legal holds

- **Recommended option:** Legal separately approves applicable retention obligations and holds; Privacy/Data Protection separately approves data-class lifecycle and erasure handling; approve a table/field-level retention matrix, dedupe-marker lifetime, and restore/backup handling before defining cleanup or FK policy. Keep payloads minimal. No duration is proposed.
- **Alternatives:** Retain complete delivery history for an approved period; retain only reduced operational evidence after terminal status; retain a minimal event-key tombstone separately. Legal and Privacy/Data Protection must record separate decisions on permitted periods and evidence; DBA/Platform evaluates feasibility only.
- **Owner / approver:** Legal separately approves applicable retention obligations and holds; Privacy/Data Protection separately approves data-class lifecycle and erasure handling; Finance/Accounting approves financial-history needs where relevant; Security approves security/access controls; Audit-Control Owner approves audit evidence; DBA/Platform reviews FK/backup feasibility only; SRE/Operations owns cleanup, backup/restore runbook, and operational verification evidence.
- **Component / blocking phase:** All four requested tables, `notification_delivery_attempts`, cleanup jobs, replay barriers; blocks Phase A retention-sensitive schema and Phase D cleanup/replay.
- **Status:** Pending.
- **Closure evidence:** Separate Legal and Privacy/Data Protection decisions; signed retention schedule by table/field and start event; approved hold/erasure and dedupe replay window; Finance/Accounting and Security/Audit decisions where applicable; separate SRE/Operations runbook and cleanup/restore verification evidence; DBA/Platform backup/replica/restore feasibility review. No guessed duration may be entered.

#### DR-A04 — FK, composite uniqueness, indexes, and attempt-history schema

- **Recommended option:** Review the contract's parent-before-child structure, composite message ownership FK, event/channel/recipient unique key, queue partial indexes, check constraints, and `notification_delivery_attempts` as one schema contract. Defer per-device Push storage unless explicitly needed.
- **Alternatives:** One table per attempt; mutable delivery-only counters; per-device delivery rows with a new endpoint table. The alternatives change history, retry, and Push guarantees.
- **Owner / approver:** Backend Architect proposes; DBA/Platform approves database constraints, index and lock feasibility; Security separately reviews security exposure; Privacy/Data Protection separately reviews linkable recipient indexes; Product decides whether Push endpoint granularity is required (DR-C06).
- **Component / blocking phase:** `notification_outbox`, `notification_messages`, `notification_deliveries`, `notification_delivery_attempts`, `notification_preferences`; blocks Phase A. DR-C06 must be settled or Push explicitly deferred before A fixes delivery cardinality.
- **Status:** Pending.
- **Closure evidence:** Reviewed ERD/DDL contract, DBA/Platform FK/index/lock decision, separate Security and Privacy/Data Protection reviews of recipient exposure/classification, Product/Operations cardinality decision including DR-C06, index/query justification, and real PostgreSQL constraint/concurrency test plan/results at the applicable phase gate.

#### DR-A05 — Additive migration, transaction mode, and rollback guard

- **Recommended option:** Add a new timestamped migration; preserve existing migrations, production TypeORM `migrationsTransactionMode: 'all'`, and `synchronize: false`. Make down migration refuse to drop retained notification data.
- **Alternatives:** Separate transaction mode or online index migration would require an explicitly reviewed migration-runner/deployment change; unguarded destructive down migration is rejected as unsafe.
- **Owner / approver:** DBA/Platform approves deployment and rollback feasibility; Backend Architect reviews additive compatibility; SRE/Operations approves runbook. Legal and Privacy/Data Protection separately own their applicable retention and privacy-policy decisions; DBA does not.
- **Component / blocking phase:** Migration files, production migration runner, release sequencing; blocks Phase A migration execution.
- **Status:** Pending.
- **Phase A entry / DR decision evidence:** Reviewed additive migration design, including proposed SQL/DDL and guarded down behavior; compatibility with `migrationsTransactionMode: 'all'` and `synchronize: false`; DBA/Platform approval; SRE/Operations rollback/recovery runbook approval; and Backend Architect compatibility review. Once this design evidence is approved and recorded, DR-A05 may be approved for Phase A entry. This is design approval only and does not authorize execution.
- **Phase A completion / acceptance evidence:** After a separately authorized implementation, isolated PostgreSQL tests must prove migration apply/no-op behavior, refusal to roll back when retained rows exist, and safe rollback in an empty test database, together with the Phase A constraint tests. These are phase-exit acceptance criteria, not prerequisites to begin the authorized Phase A work or to record the DR-A05 design decision.
- **Execution authorization:** A separately approved change authorization and run window are required before any migration is run. This record itself authorizes no migration run.

### Phase B — Outbox producer and worker

#### DR-B01 — Business event catalog, recipient, and event-key namespace

- **Recommended option:** Define a versioned event catalog with producer, trigger, event type, recipient eligibility, and a stable non-PII key scoped by producer plus event key. Include an aggregate transition/revision so distinct business events do not collapse.
- **Alternatives:** One generic event key per aggregate; key per request; random key on every retry. These can suppress distinct transitions or duplicate retried work.
- **Owner / approver:** Product/Operations owns event meaning and recipients; Backend Architect owns event-key implementation; Support reviews recovery expectations.
- **Component / blocking phase:** Producer APIs and `notification_outbox.event_key`; blocks Phase B and any event-specific delivery.
- **Status:** Pending.
- **Closure evidence:** Approved event catalog with representative repeated-transition examples, recipient mapping, event-key examples, and replay rules.

#### DR-B02 — Outbox payload schema, versioning, and PII allowlist

- **Recommended option:** Version `jsonb` payloads and store only required aggregate/recipient references, template key, and approved non-sensitive context. Treat recipient IDs as linkable personal data. Never include raw contact, OTP, token, secret, or unrestricted business snapshots.
- **Alternatives:** Resolve all fields from aggregate at dispatch time; store a field-level allowlisted snapshot; store rendered content encrypted under a separately approved policy. Any stored content needs separate Security, Privacy/Data Protection, and Legal decisions within their respective authority. No content/encryption policy is accepted.
- **Owner / approver:** Backend Architect owns schema versioning; Product owns required content; Security separately approves security controls and exposure; Privacy/Data Protection separately approves field classification and minimization; Legal separately approves applicable legal and retention treatment for stored content.
- **Component / blocking phase:** Outbox `payload`, message `safe_context`, templates; blocks Phase B and all PII-bearing channel sends.
- **Status:** Pending.
- **Closure evidence:** Versioned JSON schema; Product/Operations content decision; separate Security, Privacy/Data Protection, and Legal decisions on the field-by-field classification/allowlist and applicable retention/deletion treatment; compatibility examples; and Finance/fiscal/audit owner decisions if such records are included. No combined role response substitutes for an individual decision.

#### DR-B03 — Same-key duplicate and payload-mismatch behavior

- **Recommended option:** Same `(producer,event_key)` plus equal `event_type`, `payload_version`, and PostgreSQL `jsonb` payload is idempotent no-op. Same key with different payload/version is an integrity conflict that preserves the first event, aborts the producer transaction, and emits a PII-safe alert.
- **Alternatives:** Ignore all conflicts; overwrite existing payload; add a canonical payload hash. Ignore/overwrite can hide mismatched business events; a hash adds canonicalization/versioning work.
- **Owner / approver:** Backend Architect may decide the technical conflict behavior; DBA/Platform reviews unique-conflict semantics; Product approves whether any producer may intentionally reuse a key.
- **Component / blocking phase:** Outbox unique index, producer `INSERT ... ON CONFLICT` verification, event fan-out; blocks Phase B.
- **Status:** Pending.
- **Closure evidence:** Approved key/payload test vectors and PostgreSQL concurrent insert tests for same-payload no-op and different-payload conflict.

#### DR-B04 — Transaction-aware enqueue API and global lock placement

- **Recommended option:** `NotificationOutboxService.enqueue(manager, event)` receives the caller's TypeORM `EntityManager`; outbox write occurs in the same business transaction and after existing business writes/locks. No nested independent transaction or after-commit-only publish.
- **Alternatives:** Service opens its own transaction; publish in memory after commit; direct provider send. These can lose events or make business success and notification intent diverge.
- **Owner / approver:** Backend Architect/implementation owner can settle this internal technical contract; DBA/Platform reviews row-lock implications. Existing global lock protocol remains unchanged, with Outbox the last business lock class.
- **Component / blocking phase:** Producer service/repository and business transaction boundary; blocks Phase B.
- **Status:** Pending.
- **Closure evidence:** Service signature/transaction diagram review and real PostgreSQL rollback test proving business rows and outbox event commit or roll back together.

#### DR-B05 — Worker runtime topology and claim configuration

- **Recommended option:** Run workers as a separately deployable Nest application context using PostgreSQL polling and `SKIP LOCKED`; allow multiple replicas only after load/connection-pool review. HTTP replicas should not implicitly start unbounded workers.
- **Alternatives:** Start workers in every HTTP process; run a single scheduled worker; use a separate queue broker. Each has different failure and operational costs; no queue dependency currently exists.
- **Owner / approver:** Platform/SRE owns process topology, replicas, shutdown, and resources; Backend Architect owns Nest module separation; DBA approves DB load/claim behavior.
- **Component / blocking phase:** `NotificationOutboxWorker`, bootstrap/deployment, polling; blocks Phase B worker rollout.
- **Status:** Pending.
- **Closure evidence:** Deployment topology/runbook, concurrency and shutdown design, pool budget, and isolated PostgreSQL parallel-claim/lease tests.

### Phase C — Delivery worker and provider interface

#### DR-C01 — Recipient resolution time: event snapshot vs send-time lookup

- **Recommended option:** Candidate is to persist a recipient subject reference only and resolve the currently approved contact immediately before dispatch, minimizing copied address data. This changes which destination receives delayed notifications and requires business/privacy approval.
- **Alternatives:** Snapshot the contact at event time; keep a versioned contact reference; cancel if contact changes. A snapshot increases stored PII and retention burden; send-time lookup may route to a newer address.
- **Owner / approver:** Product/Operations owns delivery semantics; Privacy/Data Protection separately approves personal-data treatment; Legal separately approves applicable legal handling; Security separately reviews access; Backend Architect/DBA implement the approved reference/FK contract.
- **Component / blocking phase:** Message recipient reference, user/contact query, provider request; blocks Phase C and may change Phase A schema.
- **Status:** Pending.
- **Closure evidence:** Approved event-category policy describing lookup point, changed/deleted contact behavior, and tests for contact changes before dispatch.

#### DR-C02 — Preference defaults, mandatory categories, and opt-out race

- **Recommended option:** Recheck preference immediately before provider call and suppress a disallowed queued delivery. Explicitly define the remaining check-to-send race; a DB transaction cannot atomically include a remote provider call.
- **Alternatives:** Check only at enqueue; transactionally lock preference until claim then release before send; classify some event categories as non-optional. Each has different consent, latency, and race semantics.
- **Owner / approver:** Product owns categories/defaults; Legal separately approves applicable consent/opt-out requirements; Privacy/Data Protection separately approves personal-data and preference treatment; Security separately reviews authorization; Backend Architect implements read/check.
- **Component / blocking phase:** `NotificationPreferenceService`, outbox expansion, delivery worker; blocks optional/marketing Phase C sends and all preference-dependent activation.
- **Status:** Pending.
- **Closure evidence:** Approved category/default/mandatory matrix, race policy, consent-history requirement, and PostgreSQL concurrent opt-out vs dispatch test.

#### DR-C03 — Provider acceptance, delivery receipt, and state semantics

- **Recommended option:** Keep `provider_accepted` distinct from `delivered`. Set `delivered` only from authenticated, documented provider receipt; if a channel has no receipt, keep provider acceptance as the final known transport state.
- **Alternatives:** Treat successful API response as delivered; omit delivery receipt state; use a provider-specific confirmed state. Treating API acceptance as delivery overstates evidence.
- **Owner / approver:** Provider owner supplies semantics; Product approves user-visible states; Security approves callback verification; Operations defines support handling.
- **Component / blocking phase:** Delivery state machine, callback processing, reporting; blocks Phase C state contract and relevant Phase E adapters.
- **Status:** Pending.
- **Closure evidence:** Provider documentation/sandbox evidence for acceptance and receipts, signed callback contract, approved state mapping, and callback replay/out-of-order tests.

#### DR-C04 — Unknown provider outcome and resend policy

- **Recommended option:** If provider idempotency is documented, retry `retry_wait` with the same stable delivery key. Without that guarantee, store `unknown`, alert, and do not auto-resend until event-category policy explicitly accepts duplicate risk.
- **Alternatives:** At-least-once retry despite duplicates; at-most-once and never resend; operator review. No option is accepted for all event classes.
- **Owner / approver:** Product/Operations owns duplicate-vs-missed-notice tradeoff; provider owner proves idempotency scope; Security separately reviews replay controls; SRE defines alerting; Legal separately reviews applicable obligations; Privacy/Data Protection separately reviews sensitive-category handling.
- **Component / blocking phase:** Delivery worker, state transitions, provider idempotency key; blocks Phase C/D and channel activation where outcomes can be ambiguous.
- **Status:** Pending.
- **Closure evidence:** Per-provider capability and key scope/window, per-event-category resend matrix, and PostgreSQL/fake-provider timeout-after-acceptance test.

#### DR-C05 — Provider registry capability contract

- **Recommended option:** Use one typed adapter interface per channel with a registry keyed by `(channel, provider_key)` and explicit capabilities for idempotency keys and delivery receipts. Adapter owns provider-specific error mapping; generic worker consumes normalized result classes.
- **Alternatives:** Channel-specific services injected directly; a single generic adapter with untyped payloads; provider feature discovery at runtime. Avoid hidden provider assumptions.
- **Owner / approver:** Backend Architect can settle the internal interface; provider owners approve declared capabilities; Security reviews returned metadata and secret boundaries.
- **Component / blocking phase:** `NotificationProviderRegistry`, provider interface, delivery worker; blocks Phase C contract finalization and Phase E adapter implementation.
- **Status:** Pending.
- **Closure evidence:** Reviewed TypeScript interface, capability matrix per provider, and contract tests that fail closed when a required capability is absent.

#### DR-C06 — Delivery cardinality and multi-device Push endpoint model

- **Recommended option:** Base contract is one logical delivery per `(outbox_event_id, channel, recipient_subject_id)`. Defer Push activation unless product accepts provider-side account fan-out or an endpoint table is approved before Phase A schema is fixed.
- **Alternatives:** One delivery per user/channel; one delivery per registered device; one provider request per token with endpoint-specific retry. Per-device retry requires endpoint identity, revocation, storage, and extra constraints.
- **Owner / approver:** Product decides device-level delivery behavior; Privacy/Data Protection separately approves token classification/lifecycle; Security separately approves token access/security controls; DBA/Platform reviews endpoint schema/FKs/indexes; provider owner confirms API fan-out semantics.
- **Component / blocking phase:** Delivery unique key, Push endpoint store, token lifecycle; blocks Push-specific Phase E and blocks Phase A only if endpoint-level rows are required in the initial schema.
- **Status:** Pending.
- **Closure evidence:** Approved device fan-out contract, token lifecycle/access/erasure rules, endpoint schema decision, and multi-device PostgreSQL concurrency/revocation tests. Otherwise record Push as deferred and excluded from activation.

### Phase D — Retry, deduplication, and monitoring

#### DR-D01 — Provider error classification

- **Recommended option:** Normalize each adapter result to transient, permanent, or unknown plus safe error code; provider-specific mapping remains in the adapter. Treat auth/configuration outage as an operational incident, not as a recipient error.
- **Alternatives:** Generic HTTP status-only mapping; retry all exceptions; fail all exceptions. These can retry invalid addresses or dead-letter on temporary outages.
- **Owner / approver:** Provider owner approves provider-specific map; Backend Architect owns normalized internal type; SRE reviews outage/circuit handling; Security reviews error redaction.
- **Component / blocking phase:** Adapter, delivery retry state, attempt history; blocks Phase D and provider live use.
- **Status:** Pending.
- **Closure evidence:** Versioned error mapping per provider, test cases for each class, and proof that raw error bodies/secrets/recipient data are not persisted or logged.

#### DR-D02 — Backoff algorithm and maximum attempts

- **Recommended option:** Full-jitter exponential backoff `random(0, min(cap, base × 2^(n−1)))`, bounded exponent arithmetic, and a finite configured maximum. Keep separate outbox-processing and delivery-attempt limits.
- **Alternatives:** Fixed delay; exponential without jitter; unlimited retry; provider-specific policy only. No numeric value is supported by current repository evidence.
- **Owner / approver:** SRE/Operations approves numeric settings/SLO; provider owner supplies rate/timeout guidance; Product approves event-category override; Backend Architect implements deterministic config handling.
- **Component / blocking phase:** `available_at`, attempt counters, retry scheduler, dead-letter transition; blocks Phase D.
- **Status:** Pending.
- **Closure evidence:** Approved per-channel values and bounds, retry budget rationale, deterministic jitter tests, and load/backlog evidence. Do not fill numeric values from this recommendation alone.

#### DR-D03 — Timeout/lease relationship and `Retry-After`

- **Recommended option:** Provider timeout plus DB-finalization margin must be less than lease duration, or heartbeat renewal must extend the lease using the same token. A documented valid `Retry-After` is a minimum wait and may exceed the client exponential cap.
- **Alternatives:** Fixed lease without heartbeat; ignore provider hint; cap below provider hint. These increase stale workers or retry too early.
- **Owner / approver:** SRE/Operations owns timeout/lease values; provider owner confirms `Retry-After` semantics; DBA reviews lock/connection impact; Backend Architect implements fencing.
- **Component / blocking phase:** Delivery worker config, HTTP client, rate-limit mapping; blocks Phase D and relevant Phase C/E validation.
- **Status:** Pending.
- **Closure evidence:** Approved timing values/invariants, provider 429 examples, lease renewal/stale-token tests, and behavior for invalid/extreme server hints.

#### DR-D04 — Dead-letter access, replay, and audit authority

- **Recommended option:** No automatic payload edits or blind replay. Require least-privilege operator access, audited replay intent, stable original event/delivery references, and an explicit policy for changed recipient/provider/content.
- **Alternatives:** Auto-replay all dead letters; allow unrestricted admin reset; create a new replay event with a linked original ID. The latter may be appropriate but requires a defined audit key.
- **Owner / approver:** Support/Operations owns runbook; Security separately approves roles/access; Product owns duplicate/missed-notice impact; Legal separately approves applicable history/retention requirements; Privacy/Data Protection separately approves personal-data handling where applicable.
- **Component / blocking phase:** Dead-letter tooling, status reset/replay endpoint/CLI; blocks Phase D operational readiness and production activation.
- **Status:** Pending.
- **Closure evidence:** Named role/permission matrix, replay state machine, audit record, operator runbook, and PostgreSQL test proving replay cannot duplicate completed deliveries silently.

#### DR-D05 — Monitoring, alert thresholds, and SLO

- **Recommended option:** Define PII-free metrics for oldest outbox age, queue depth, lease expiry/stale updates, retry/dead-letter/unknown/suppressed rates, provider acceptance, confirmed receipts, and worker health.
- **Alternatives:** Logs only; provider dashboard only; platform-wide observability package. Current repository does not establish a mandatory production observability integration or SLO values.
- **Owner / approver:** SRE/Operations owns instrumentation, alerting, and SLO; Product defines user-impact thresholds; Security reviews telemetry fields.
- **Component / blocking phase:** Worker health, dashboards, alarms, runbooks; blocks Phase D completion and every production activation.
- **Status:** Pending.
- **Closure evidence:** Approved SLO/alert matrix, metric definitions and dashboards/runbook, and automated checks that metrics/logs contain no recipient or message PII.

### Phase E — Channel adapters

#### DR-E01 — Provider selection and service contract per channel

- **Recommended option:** Select and approve a provider independently for each of SMS, Email, Telegram, and Push; keep a channel disabled until its contract and owner are recorded.
- **Alternatives:** One provider for all channels; defer unsupported channels; multiple providers with failover. Failover affects idempotency, state reconciliation, recipient routing, and cost.
- **Owner / approver:** Named provider owner per channel; Product approves channel availability/content; Legal separately reviews applicable data-processing terms; Privacy/Data Protection separately reviews personal-data processing; Security separately reviews security terms/controls; Finance approves commercial/cost terms where required.
- **Component / blocking phase:** Provider registry/config and adapter selection; blocks each channel's Phase E implementation/activation, not unrelated approved channels.
- **Status:** Pending.
- **Closure evidence:** Provider name, owner, API/spec version, sandbox evidence, supported countries/recipient formats, data terms, idempotency/receipt/rate-limit/error contract, and approved failover policy or explicit no-failover decision.

#### DR-E02 — Push multi-device endpoints and token lifecycle

- **Recommended option:** Do not enable Push until one of two scopes is approved: one logical user delivery with provider-managed fan-out, or per-device endpoint rows with revocation and per-endpoint retry. The contract currently does not include an endpoint table.
- **Alternatives:** Single token per user; multiple endpoints in JSON; normalized endpoint table. JSON arrays make per-token revocation, dedupe, and concurrency harder to enforce.
- **Owner / approver:** Product and provider owner define fan-out; Privacy/Data Protection separately approves token classification/erasure; Security separately approves access/security controls; DBA/Platform approves schema and indexes.
- **Component / blocking phase:** Push adapter, token registry, delivery key and `notification_deliveries`; blocks Push Phase E. If endpoint rows are selected, reopen DR-A04 and Phase A before migration.
- **Status:** Pending.
- **Closure evidence:** Approved device model, token enrollment/revocation/update rules, retention/erasure policy, unique key/FK design, provider sandbox tests, and real PostgreSQL multi-device tests.

#### DR-E03 — Provider credentials, identity, and secret rotation

- **Recommended option:** Store credentials in the organization's approved secret manager, inject them through runtime configuration, scope least privilege by channel/environment, and redact all secret-bearing errors. The repository does not identify a notification secret-management contract.
- **Alternatives:** Environment-only secrets; shared credentials; provider-managed workload identity where available. Select only after platform/provider review.
- **Owner / approver:** Security approves custody, permissions, rotation, and incident procedure; Platform/SRE implements deployment binding; provider owner confirms credential scopes.
- **Component / blocking phase:** Adapter configuration, worker runtime, sandbox/live separation; blocks every live Phase E channel.
- **Status:** Pending.
- **Closure evidence:** Approved secret path, runtime identity/permissions, rotation/revocation test, sandbox/live separation, and log-scrubbing evidence.

#### DR-E04 — Webhook, receipt, and callback verification

- **Recommended option:** Implement callbacks only for providers with documented signed/authenticated receipts. Verify signature/timestamp/replay controls before state change; make callbacks idempotent and reject illegal state regression.
- **Alternatives:** Poll provider status API; no delivery receipt; trust unauthenticated callbacks. Do not treat provider acceptance as delivery.
- **Owner / approver:** Provider owner supplies callback contract; Security approves signature/replay controls; Backend Architect implements state transition; Operations handles callback failures.
- **Component / blocking phase:** Webhook endpoint, provider message ID, delivery state; blocks receipt-dependent Phase E behavior. Channels without callback support remain at `provider_accepted`.
- **Status:** Pending.
- **Closure evidence:** Versioned callback specification, signature test vectors, duplicate/out-of-order/replay tests, provider sandbox evidence, and approved receipt retention/access rules.

#### DR-E05 — Template content, locale, and stored context

- **Recommended option:** Version templates immutably, render from allowlisted context, and store the exact template version/locale with the message. Keep contact/body out of persistent payload unless a separately approved content snapshot policy requires it.
- **Alternatives:** Render from current template at every retry; persist the full rendered message; provider-managed templates. Each changes retry fidelity and PII exposure.
- **Owner / approver:** Product/content owner and Localization approve wording and locale behavior; Legal separately approves applicable legal content requirements; Privacy/Data Protection separately approves personal-data content/context; Security separately approves content/access controls; Backend Architect owns template versioning.
- **Component / blocking phase:** `NotificationTemplateService`, `template_key/version`, safe context, channel payload; blocks Phase E content deployment.
- **Status:** Pending.
- **Closure evidence:** Approved catalog/versioning rules, translations/content sign-off, field allowlist, missing-template behavior, rendering tests, and retention classification.

## 4. Phase readiness summary

| Phase | Current readiness | Blocking decisions |
|---|---|---|
| A — DB contract and migration | **Not ready** | DR-A01–DR-A05; resolve DR-C06 delivery cardinality or explicitly defer device-level Push; relevant PII/privacy/retention gates |
| B — Outbox producer and worker | **Designable; implementation gated** | DR-B01–DR-B05; Phase A schema approval |
| C — Delivery worker and provider interface | **Not ready for real recipients/providers** | DR-C01–DR-C06; Phase B; data/opt-out/unknown semantics |
| D — Retry, deduplication, monitoring | **Algorithm proposed; operational values pending** | DR-D01–DR-D05; provider contracts and SRE evidence |
| E — SMS/Email/Telegram/Push adapters | **No channel ready for live activation** | DR-E01–DR-E05, plus D approvals and per-channel sandbox/secret/operations gates |

No phase or status in this register authorizes schema migration, source changes, live provider sends, or production deployment.

## 5. Decisions that can be prepared internally vs external approvals

### Internal technical work can prepare a recommendation now

- DR-B03: structural `jsonb`/version comparison and conflict behavior.
- DR-B04: use the caller's `EntityManager`; enqueue inside the business transaction; preserve the existing lock order.
- DR-B05: compare separate Nest worker process vs in-process lifecycle and produce a deployment-neutral design.
- DR-C05: define the TypeScript adapter capability/error interface without selecting providers.
- DR-D01: define normalized internal error categories and safe error fields.
- DR-D02/DR-D03: validate the full-jitter formula and timeout/lease invariants; numeric production values still require SRE/provider approval.

These remain **Pending** until the authorized technical owner records evidence. Internal technical preparation cannot decide Legal/Tax/Privacy policy, provider guarantees, or production values without the responsible approver.

### External/domain approval is required

- **DBA/Platform:** DR-A01, DR-A04–DR-A05, DR-B05, DR-C06, DR-E02–DR-E03.
- **Privacy/Data Protection (separate decision):** DR-A02–DR-A03, DR-B02, DR-C01–DR-C04, DR-D04, DR-E02–DR-E05, plus relevant PII ADRs.
- **Legal (separate decision):** DR-A02–DR-A03, DR-B02, DR-C01–DR-C04, DR-D04, DR-E01, DR-E03–DR-E05, plus relevant PII ADRs.
- **Security (separate decision):** DR-A02–DR-A04, DR-B02, DR-C01–DR-C04, DR-D04, DR-E02–DR-E05, plus relevant PII ADRs.
- **Product/Operations/Support:** DR-B01, DR-C01–DR-C04, DR-C06, DR-D04–DR-D05, DR-E01–DR-E02, DR-E05.
- **Provider owners:** DR-C03–DR-C05, DR-D01–DR-D03, DR-E01–DR-E04.
- **SRE/Operations:** DR-B05, DR-D02–DR-D05, DR-E03.
- **Finance/Accounting/Tax:** Any notification carrying financial/fiscal/receipt obligations, retention, legal evidence, or paid-provider cost; coordinate with ADR-PII-04 where applicable.

## 6. First five approvals to obtain

1. **DR-A02 — Recipient reference/FK/deletion contract:** Privacy/Data Protection separately approves personal-data classification/lifecycle; Legal separately approves applicable legal/deletion requirements; Security separately reviews exposure; DBA/Platform confirms technical feasibility.
2. **DR-A03 — Retention, dedupe tombstone, erasure and legal-hold matrix:** Legal and Privacy/Data Protection record separate decisions; Finance/Accounting approves applicable financial needs; Security and Audit-Control Owner separately review their domains; SRE/Operations supplies a separate cleanup/restore runbook approval; DBA/Platform validates backup/FK feasibility only.
3. **DR-A01 — Actual production PostgreSQL version/capabilities:** DBA/Platform supplies verifiable environment evidence; do not use the test image as a proxy.
4. **DR-A04 — Final schema constraints and delivery cardinality:** Backend Architect proposes; DBA/Platform reviews database feasibility; Security and Privacy/Data Protection record separate recipient exposure/classification reviews; Product/Operations decides initial Push scope and delivery cardinality.
5. **DR-A05 — Migration/rollback and operational change plan:** DBA/Platform separately approves database feasibility; SRE/Operations separately approves the recovery/runbook plan; Backend Architect reviews compatibility after the schema and retention decisions are closed. Approval here still does not authorize migration execution.

## 7. Approval evidence template

| DR ID | Approver name | Role/authority | Decision | Date | Evidence/version | Conditions or rationale |
|---|---|---|---|---|---|---|
| TBD | TBD | TBD | Pending | TBD | TBD | TBD |

Record one row per approver role and per decision. Do not combine Legal, Privacy/Data Protection, and Security approvals in one row or treat one role's response as approval for another. Keep conditional decisions Pending until their conditions are evidenced and recorded.

