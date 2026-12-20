# Notification Approval Checklist

**Status:** Pending review; no approval is recorded by this checklist.  
**Source contract:** [`NOTIFICATION_TECHNICAL_CONTRACT.md`](NOTIFICATION_TECHNICAL_CONTRACT.md)  
**Scope:** Pre-implementation approvals for Notification Phases A–E.

## 1. Approval rules

- A checked box means the evidence is attached and the named approver recorded a decision within that role's authority. A discussion, review comment, or technical proposal alone does not count as approval.
- Record **approver name, role, decision, date, evidence link/version, and any conditions** in the Decision Register. Keep each item pending until that record exists.
- A single team member may hold multiple technical roles (for example Backend Architect, DBA/Platform, or SRE) only when the team has assigned that authority and the person has the relevant competence. Record each role separately.
- A person cannot self-assign Legal, Tax, Privacy/Data Protection, Finance/Accounting, provider-owner, or other professional authority. Those approvals require an appropriately qualified and authorized approver. One domain's approval never substitutes for another's.
- The five PII ADRs remain **Proposed / Pending Approval**. Their audit readiness is not approval; no option is Accepted. Notification records must not bypass or contradict them. Where notification data or retention overlaps order/quote/address/financial/audit evidence, the relevant PII ADR and approved specification/plan gates still apply.
- Completing this checklist does not authorize migration execution, source implementation, live provider traffic, checkout/reservation activation, or production deployment. Those require a separate authorized task and rollout approval.

## 2. DBA / Platform

Mapped decisions: DR-A01–DR-A05, DR-B05, DR-C06, DR-E02.

- [ ] Confirm the **production PostgreSQL server version**, supported extensions/functions, managed-service constraints, connection limits, and isolation/locking behavior. The repository configures PostgreSQL but does not state the production version. The PostgreSQL 17 image in the existing Cart test runner is test-only evidence.
- [ ] Review all proposed PK/FK/unique/check constraints, composite ownership FK, `ON DELETE` behavior, partial indexes, queue indexes, and their implicit FK/unique-index lock effects.
- [ ] Confirm how recipient references relate to `users` and how technical FK behavior supports the separately approved account-erasure policy. This role validates feasibility; it does not select retention or legal/privacy policy.
- [ ] Review the additive migration against TypeORM's current `migrationsTransactionMode: 'all'`, timestamped migration naming, `.js` production migration glob, and `synchronize: false` requirement.
- [ ] Approve the technical rollback guard and recovery procedure. It must refuse data-losing rollback while retained outbox/message/delivery/attempt/preference records exist unless an independently approved data-disposition process has run.
- [ ] Review `FOR UPDATE SKIP LOCKED` claim queries, deterministic ID ordering, lease indexes, worker connection-pool use, lock hierarchy, and safe cleanup behavior under concurrent workers.
- [ ] Before freezing Phase A delivery uniqueness, either approve per-device Push endpoint rows or explicitly defer Push and keep the one-logical-delivery-per-user/channel model (DR-C06).
- [ ] Confirm worker deployment topology, process shutdown behavior, allowed worker replicas, environment separation, and operational access. No worker process/deployment configuration currently exists in the repository.
- [ ] Record migration review evidence, supported PostgreSQL target, FK/index decision, and any required DBA change request.

## 3. Security / Privacy / Legal

Mapped decisions: DR-A02–DR-A03, DR-B02, DR-C01–DR-C04, DR-C06, DR-D04, DR-E01, DR-E03–DR-E04.

- [ ] Classify every field in outbox payloads, recipient references, message context, delivery rows, attempts, provider IDs, logs, metrics, exports, backups, and support tools. Treat linkable user IDs as personal data unless the authorized Privacy approver determines otherwise.
- [ ] Approve whether contacts are resolved at send time or an event-time destination/reference snapshot is required. No raw phone, email, Telegram destination, push token, OTP, password token, credential, or rendered body may be persisted/logged by convention.
- [ ] Approve encryption and key-management requirements for any retained notification content or destination data. Do not infer an address encryption option from ADR-PII-01; it remains Proposed/Pending and applies to its stated checkout scope.
- [ ] Approve notification-specific retention/deletion periods by table and field, including outbox payload, deduplication markers, recipient references, provider IDs, attempts, preference history, backups, replicas, exports, logs, and legal holds. No duration is set here.
- [ ] Approve account-deletion handling and FK compatibility for notification history. Ensure notification retention does not create an unreviewed erasure bypass or cause account deletion to fail unexpectedly.
- [ ] Approve opt-out categories, consent evidence, mandatory vs optional notification handling, and the preference-check/send race semantics. `notification_preferences` alone is not an immutable consent history.
- [ ] Confirm no address/phone/other PII is copied into immutable audit-event old/new payloads. Audit allowlist/reference/hash representation and audit-copy retention remain governed by the required Legal/Privacy, Security, and audit-control-owner reviews in ADR-PII-03/04/05.
- [ ] Review provider callback authentication, secret storage, least privilege, access logging, incident response, and data-subject requests.
- [ ] For any order/quote-linked notification content, confirm it neither replaces nor shortens the accepted-evidence retention minimum and historical `ON DELETE RESTRICT` requirements described in ADR-PII-02 and the governing checkout documents. Any exception requires a separately approved specification/plan change.

## 4. Product / Operations

Mapped decisions: DR-B01–DR-B02, DR-C01–DR-C04, DR-C06, DR-D04–DR-D05, DR-E01–DR-E02, DR-E05.

- [ ] Approve the event catalog: producer, event type, business trigger, event key scope/version, intended recipient(s), and duplicate/replay semantics.
- [ ] Approve recipient eligibility and delivery timing for each event. Define what happens when the source record or recipient is removed before dispatch.
- [ ] Approve supported channels per event, locale/template ownership, required template variables, and user-visible status wording.
- [ ] Define preference categories, defaults when a preference row is absent, opt-out behavior, and which messages are transactional/mandatory versus optional. Obtain Legal/Privacy approval where consent or statutory treatment is involved.
- [ ] Decide whether the user-facing result distinguishes queued, provider-accepted, delivered, failed, suppressed, unknown, and dead-letter states. Never describe provider acceptance as confirmed delivery.
- [ ] Define operator workflow for suppressed, unknown, and dead-letter notifications, including whether and how an event may be replayed.
- [ ] Define the support and incident process for duplicate, delayed, missing, or incorrectly addressed messages.

## 5. Provider owner

Mapped decisions: DR-C03–DR-C05, DR-C06, DR-E01–DR-E04.

- [ ] Name the approved provider and owner separately for each channel: SMS, Email, Telegram, and Push. A channel without an approved provider remains disabled.
- [ ] Supply documented API semantics: accepted vs delivered, error/status mapping, idempotency-key support and exact scope/window, request timeout, rate limits, `Retry-After`, maximum payload/size, and retryable vs permanent errors.
- [ ] Confirm receipt/webhook support, delivery-state meanings, callback ordering/duplication, signature/authentication requirements, retry behavior for callbacks, and provider message ID scope.
- [ ] Supply sandbox/test credentials and non-production endpoints through approved secret management. No credentials or recipient samples are to be placed in this checklist or source-controlled configuration.
- [ ] Confirm provider data-processing, residency, retention/deletion, and subprocessor terms with Legal/Privacy/Security before any real recipient data is sent.
- [ ] For Push, confirm token/endpoint lifecycle, multiple-device behavior, token revocation, per-endpoint failures, and the required endpoint schema before enabling the channel.

## 6. SRE / Operations

Mapped decisions: DR-B05, DR-D01–DR-D05, DR-E03.

- [ ] Approve per-channel provider timeouts, lease durations, lease-renewal interval, poll interval, batch sizes, retry base/cap, `Retry-After` handling, and finite maximum attempts. Values must satisfy timeout/lease invariants and be supported by load/provider evidence.
- [ ] Define service-level objectives for outbox age, time to provider acceptance, receipt latency where available, queue backlog, and acceptable dead-letter/unknown rates. No SLO is presumed from the repository.
- [ ] Define alerts and dashboards for oldest pending event, retry backlog, expired leases, stale-token updates, provider errors/rate limits, unknown results, dead-letter volume, suppressed deliveries, and worker health—without PII or secrets.
- [ ] Approve dead-letter access, replay permissions, audit trail, runbook, incident escalation, and recovery after provider outage or key/config rotation.
- [ ] Define graceful shutdown: stop new claims, allow or expire in-flight leases safely, avoid a provider call from an untracked process, and keep stale workers fenced.
- [ ] Confirm the worker is independently deployable/observable and has bounded database/provider concurrency. Production deployment remains a separate approval.

## 7. Phase gates

Every phase requires the evidence listed below before implementation begins. Passing a phase's tests does not authorize the next phase or production activation.

### Phase A — DB contract and migration

- **Start conditions:** PostgreSQL production target/version and extension support are known; schema/FK/delete/retention/payload decisions are approved by their domains; DBA/Platform has reviewed migration and rollback design.
- **Required approvals:** DBA/Platform; Security/Privacy/Legal for recipient and content data; Finance/Accounting where records may be financial/fiscal; Product/Operations for preference/history lifecycle. Relevant checkout PII ADRs remain pending and must be resolved before overlapping fields or retention rules are used.
- **Acceptance:** Additive timestamped migration, `synchronize: false`, documented FK/index/check constraints, no destructive down path, guard against rollback with rows, isolated PostgreSQL migration apply/rollback tests.
- **PostgreSQL tests:** Apply twice/no-op; all unique/FK/check constraints; concurrent duplicate inserts; rollback guard with retained rows; safe migration rollback in an empty isolated database.
- **Production activation:** No. Migration execution and production rollout require a separate change authorization and deployment plan.

### Phase B — Outbox producer and worker

- **Start conditions:** Phase A accepted; event catalog/key namespace/payload versions approved; producer transactions can pass their existing `EntityManager`.
- **Required approvals:** Backend Architect; Product/Operations; DBA/Platform and SRE for worker runtime/claims; Security/Privacy for payload allowlist.
- **Acceptance:** Outbox insert is in the business transaction and last in the existing global lock sequence; same key/same payload is idempotent; same key/different payload conflicts; lease token fences stale worker; expansion is atomic and retryable.
- **PostgreSQL tests:** Business rollback removes event; parallel `SKIP LOCKED` claim; duplicate event race; worker crash before/after expansion commit; expired lease and stale token; duplicate fan-out constraint.
- **Production activation:** No provider calls; production worker requires separate deployment authorization even if the outbox schema exists.

### Phase C — Delivery worker and provider interface

- **Start conditions:** Phase B accepted; recipient resolution, preference semantics, status contract, provider acceptance vs receipt, and unknown-outcome policy approved.
- **Required approvals:** Backend Architect; Product/Operations; Security/Privacy/Legal for recipient handling/opt-out; provider owner for interface capabilities; SRE for lease/timeout behavior.
- **Acceptance:** Provider call occurs outside DB transaction; each dispatch has an attempt record; token-guarded finalization; no destination/body/secret in DB logs; `provider_accepted` is distinct from `delivered`.
- **PostgreSQL tests:** Stale lease; crash before provider call; provider accepted then worker crash; timeout/unknown; preference suppression and concurrent opt-out race; provider accepted vs receipt updates.
- **Production activation:** Only fake/sandbox provider until Phase E and separate live-send approval.

### Phase D — Retry, deduplication, monitoring

- **Start conditions:** Phase C accepted; provider error taxonomy and idempotency/receipt contracts documented; SRE parameters and replay process approved.
- **Required approvals:** Provider owner; SRE/Operations; Security for replay authorization; Product for event-category duplicate/missed-message tradeoffs; Legal/Privacy for dedupe/history retention.
- **Acceptance:** Transient/permanent/unknown classification; bounded exponential full-jitter retry; server `Retry-After` is not violated; finite max attempts; dead-letter and replay are audited; alerts/metrics contain no PII.
- **PostgreSQL tests:** Deterministic backoff; transient retry then dead-letter; permanent no-retry; 429/`Retry-After`; same provider idempotency key on eligible retries; dedupe marker retention/replay; stale worker finalization.
- **Production activation:** No. SLOs, alerts, access, and on-call/runbook must be accepted separately before any live sends.

### Phase E — SMS / Email / Telegram / Push adapters

- **Start conditions:** Phase D accepted; each channel's provider, contract, credentials, content policy, data terms, error mapping, and sandbox evidence approved. Push also needs endpoint lifecycle/schema decision.
- **Required approvals:** Provider owner per channel; Security/Privacy/Legal; SRE/Operations; Product/content owner; DBA/Platform for any endpoint schema.
- **Acceptance:** Adapter contract tests and provider sandbox tests; documented idempotency and receipts; safe error handling; webhook signature/replay tests where applicable; no raw PII/secret logging.
- **PostgreSQL tests:** Per-channel dedupe, timeout/unknown, retry/rate limit, receipt callback idempotency/out-of-order cases, preference suppression, and push endpoint concurrency if Push is approved.
- **Production activation:** Each channel requires its own explicit live-send authorization, reviewed credentials, rollout limits, monitoring, support path, and rollback/disable procedure. No checklist item alone grants this authorization.

## 8. Approval record template

Use one row per role decision in `NOTIFICATION_DECISION_REGISTER.md`:

| DR ID | Approver name | Role/authority | Decision | Date | Evidence/version | Conditions or rationale |
|---|---|---|---|---|---|---|
| TBD | TBD | TBD | Pending | TBD | TBD | TBD |

