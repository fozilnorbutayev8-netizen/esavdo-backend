# Notification Technical Contract

**Document status:** Proposed — technical and domain approvals pending

**Scope:** PostgreSQL-backed notification outbox, delivery state, deduplication, retry, worker behavior, and channel adapter boundaries.

**Implementation status:** Not authorized by this document. No provider, retention policy, or unresolved delivery behavior is accepted here.

## 1. Purpose and boundaries

This contract describes how to add durable notifications without changing the existing checkout, reservation, PII, or global database lock protocol. It covers:

- `notification_outbox`, `notification_messages`, `notification_deliveries`, and `notification_preferences`;
- an additional `notification_delivery_attempts` table needed for per-attempt history;
- outbox expansion and provider delivery workers;
- idempotency, retries, leases, NestJS component responsibilities, and PostgreSQL tests.

It does not define the business event catalog, lawful basis, consent semantics, data retention periods, encryption/key management, provider contracts, or production rollout authorization. Those decisions remain open in §13.

## 2. Repository facts used by this contract

- The application configures PostgreSQL through `DB_HOST`, `DB_PORT`, `DB_DATABASE`, and related settings; `synchronize` is `false`. Production PostgreSQL server version is not specified in the inspected application configuration. See [`src/app.module.ts`](src/app.module.ts) and [`src/database/production-migration.config.ts`](src/database/production-migration.config.ts).
- The locked TypeORM package is 1.1.3. Migrations are timestamp-named `.js` files after build and use `migrationsTransactionMode: 'all'`; existing migrations issue SQL through `QueryRunner`. See [`package-lock.json`](package-lock.json), [`src/database/production-migration.config.ts`](src/database/production-migration.config.ts), and [`src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts`](src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts).
- Existing services use `DataSource.transaction(async manager => ...)`. Cart and Inventory code use explicit row locks and sorted multi-row locks. A business transaction must use its supplied `EntityManager` for any outbox insert; the outbox service must not open a nested independent transaction. See [`src/modules/cart/cart.service.ts`](src/modules/cart/cart.service.ts) and [`src/modules/inventory/inventory.service.ts`](src/modules/inventory/inventory.service.ts).
- The repository has no general Notification module, notification tables, outbox worker, or queue package. The existing SMS adapter is specifically for OTP. OTP state and cooldown use Redis Lua scripts; this is not a durable notification queue. See [`src/modules/otp/otp.service.ts`](src/modules/otp/otp.service.ts), [`src/modules/otp/redis-otp.store.ts`](src/modules/otp/redis-otp.store.ts), and [`src/modules/otp/sms-provider.ts`](src/modules/otp/sms-provider.ts).
- The existing Cart PostgreSQL integration runner provisions an isolated PostgreSQL 17 test target. That is evidence for the test harness only, not for the production server version. See [`test/cart-test-data-source.ts`](test/cart-test-data-source.ts).

## 3. Proposed architecture

```mermaid
flowchart LR
  B[Business transaction] -->|same transaction| O[notification_outbox]
  O --> OW[NotificationOutboxWorker]
  OW --> M[notification_messages]
  OW --> D[notification_deliveries]
  D --> DW[NotificationDeliveryWorker]
  DW --> R[ProviderRegistry]
  R --> P[SMS / Email / Telegram / Push adapter]
  DW --> A[notification_delivery_attempts]
  Pref[notification_preferences] -. read before dispatch .-> OW
  Pref -. recheck before send .-> DW
```

The outbox worker converts a committed business event into one logical message per recipient/template and one delivery per channel. The delivery worker performs network calls outside database transactions. Database state records provider acceptance separately from confirmed handset/inbox delivery.

The preferred claim primitive is PostgreSQL `FOR UPDATE SKIP LOCKED`; no Redis or queue dependency is required for the initial worker. Worker process deployment, polling frequency, and replica count still need Platform/SRE approval.

## 4. Database contract

Use UUID primary keys, `timestamptz` for instants, `jsonb` only for versioned allowlisted context, and `varchar` plus `CHECK` constraints for state/channel values. This follows the existing migration style and keeps status changes additive. Exact FK deletion actions marked TBD below must not be inferred by an implementation.

### 4.1 `notification_outbox`

One row represents one logical business event awaiting fan-out.

| Column | Type and rule |
|---|---|
| `id` | `uuid` PK |
| `producer` | `varchar(80)` NOT NULL; stable module/event producer name |
| `event_type` | `varchar(120)` NOT NULL |
| `event_key` | `varchar(200)` NOT NULL; business-event deduplication key, never a phone/email/token |
| `payload_version` | `smallint` NOT NULL CHECK `> 0` |
| `payload` | `jsonb` NOT NULL; versioned, minimal, allowlisted data only (for example aggregate reference/revision, recipient subject references, template key, and non-sensitive context) |
| `status` | `varchar(16)` NOT NULL; CHECK values in §5.1 |
| `attempt_count` | `integer` NOT NULL DEFAULT 0 CHECK `>= 0`; outbox claim/processing attempts |
| `available_at` | `timestamptz` NOT NULL DEFAULT `now()` |
| `lease_owner` | `varchar(120)` NULL |
| `lease_token` | `uuid` NULL; replaced on each claim |
| `lease_until` | `timestamptz` NULL |
| `last_error_code` | `varchar(80)` NULL; safe classified code only |
| `created_at`, `expanded_at`, `dead_lettered_at` | `timestamptz`; terminal timestamps nullable as appropriate |

Constraints and indexes:

- `PRIMARY KEY (id)` and `UNIQUE (producer, event_key)`.
- `CHECK` for allowed outbox states and nonnegative attempt count.
- Partial ready-work index on `(available_at, id)` for `pending` and `retry_wait`; a separate `(lease_until, id)` index for expired `processing` leases.
- No generic FK to a business aggregate: the outbox is written by many producers and workers must not lock business rows.
- A duplicate key with equal `event_type`, `payload_version`, and PostgreSQL `jsonb` payload is an idempotent no-op. The same key with different values is an integrity conflict: preserve the existing event, emit a safe operational alert, and fail the producer transaction. Do not overwrite or silently ignore the mismatch.

### 4.2 `notification_messages`

One row represents a logical template message for one recipient from one outbox event.

| Column | Type and rule |
|---|---|
| `id` | `uuid` PK |
| `outbox_event_id` | `uuid` NOT NULL FK to outbox, proposed `ON DELETE RESTRICT` |
| `recipient_subject_id` | `uuid` NOT NULL recipient reference; FK to `users` and account-erasure action are TBD |
| `template_key` | `varchar(120)` NOT NULL |
| `template_version` | `integer` NOT NULL CHECK `> 0`; identifies the exact template used |
| `locale` | `varchar(10)` NOT NULL |
| `safe_context` | `jsonb` NOT NULL DEFAULT `{}`; approved fields only, no OTP/token/contact address |
| `created_at` | `timestamptz` NOT NULL |

Constraints and indexes:

- `UNIQUE (outbox_event_id, recipient_subject_id, template_key)` and `UNIQUE (id, outbox_event_id, recipient_subject_id)`; the latter is the composite target for delivery ownership. Template version and locale are stored from the first successful expansion and are not alternate deduplication keys.
- Index on `outbox_event_id`; recipient/history indexes require a documented query and privacy review.
- No mutable message status is authoritative. Message state is derived from its delivery rows, avoiding a delivery-worker lock on a parent message while another worker locks message then delivery.
- Raw destination and rendered body are not stored by default. Whether a rendered-content snapshot is necessary, and if so its encryption/retention, is an approval gate.

### 4.3 `notification_deliveries`

One row represents one message/channel/logical-recipient delivery. The initial contract is one delivery per user and channel; provider-side device fan-out is not modeled per device.

| Column | Type and rule |
|---|---|
| `id` | `uuid` PK; stable provider idempotency key candidate |
| `message_id` | `uuid` NOT NULL; part of a composite FK to message, proposed `ON DELETE RESTRICT` |
| `outbox_event_id` | `uuid` NOT NULL; copied from message to enforce event/channel/recipient deduplication |
| `recipient_subject_id` | `uuid` NOT NULL; copied from message, no raw destination |
| `channel` | `varchar(16)` NOT NULL CHECK in `sms`, `email`, `telegram`, `push` |
| `provider_key` | `varchar(80)` NOT NULL; configured adapter identity |
| `status` | `varchar(24)` NOT NULL; CHECK values in §5.2 |
| `attempt_count` | `integer` NOT NULL DEFAULT 0 CHECK `>= 0`; conservative dispatch lease/attempt count |
| `available_at` | `timestamptz` NOT NULL DEFAULT `now()` |
| `lease_owner` | `varchar(120)` NULL |
| `lease_token` | `uuid` NULL; replaced on each claim |
| `lease_until` | `timestamptz` NULL |
| `provider_message_id` | `varchar(200)` NULL; opaque reference only, classification/retention TBD |
| `last_error_code` | `varchar(80)` NULL; safe code only |
| `created_at`, `updated_at`, `accepted_at`, `delivered_at` | `timestamptz`; `delivered_at` only on authoritative delivery receipt |

Constraints and indexes:

- Composite FK `(message_id, outbox_event_id, recipient_subject_id)` → `notification_messages(id, outbox_event_id, recipient_subject_id) ON DELETE RESTRICT` ensures deduplication references match the parent message.
- `UNIQUE (outbox_event_id, channel, recipient_subject_id)` is the event/channel/recipient deduplication boundary, even if a producer mistakenly creates more than one template message for that recipient. A conflicting second message does not create a second delivery.
- If expansion hits that deterministic conflict with a different message/provider/context, roll back the whole fan-out transaction and mark the outbox event `dead_letter` in a separate token-checked transaction; do not retry the same invalid fan-out indefinitely.
- Partial indexes on `(available_at, id)` for `queued`/`retry_wait` and `(lease_until, id)` for expired `leased` rows.
- Provider IDs may need `UNIQUE (provider_key, provider_message_id)` only if the chosen provider documents that scope. No global provider-ID uniqueness is assumed.
- If Push requires independently retryable device endpoints, add an approved endpoint table and revise the delivery uniqueness key before implementing that behavior.

### 4.4 `notification_delivery_attempts`

This additional table is required for an auditable per-attempt history; a mutable `attempt_count` and last-error column alone are insufficient.

| Column | Type and rule |
|---|---|
| `id` | `uuid` PK |
| `delivery_id` | `uuid` NOT NULL FK to delivery, proposed `ON DELETE RESTRICT` |
| `attempt_no` | `integer` NOT NULL CHECK `> 0` |
| `status` | `varchar(24)` CHECK `started`, `provider_accepted`, `transient_failure`, `permanent_failure`, `unknown`, `abandoned` |
| `started_at`, `completed_at` | `timestamptz` |
| `provider_request_id` | `varchar(200)` NULL; provider contract and retention TBD |
| `safe_error_class`, `safe_error_code` | bounded `varchar`; never raw provider response/body |
| `response_code` | bounded numeric/string code only if adapter contract supports it |

Constraints and indexes: `UNIQUE (delivery_id, attempt_no)`, FK index on `delivery_id`, and chronological index `(delivery_id, started_at)`. A lease-expired `started` attempt becomes `unknown` or `abandoned` according to whether the worker may already have called the provider; the conservative default is `unknown` when that cannot be distinguished.

### 4.5 `notification_preferences`

Current preference state only; not an immutable consent/audit ledger.

| Column | Type and rule |
|---|---|
| `user_id` | `uuid` NOT NULL FK to users; deletion action TBD |
| `event_category` | `varchar(80)` NOT NULL |
| `channel` | `varchar(16)` NOT NULL CHECK allowed channel |
| `enabled` | `boolean` NOT NULL |
| `updated_at` | `timestamptz` NOT NULL |

Use `PRIMARY KEY (user_id, event_category, channel)`. The PK supports user preference reads; add other indexes only for a measured query. Absent-row defaults, mandatory transactional notifications, and opt-out rules are product/legal decisions. If proof of consent is required, design a separate append-only preference/consent history rather than treating this mutable table as proof.

### 4.6 Relationship summary

```mermaid
erDiagram
  NOTIFICATION_OUTBOX ||--o{ NOTIFICATION_MESSAGES : expands
  NOTIFICATION_MESSAGES ||--o{ NOTIFICATION_DELIVERIES : routes
  NOTIFICATION_DELIVERIES ||--o{ NOTIFICATION_DELIVERY_ATTEMPTS : attempts
  USERS ||--o{ NOTIFICATION_PREFERENCES : configures
  USERS ||--o{ NOTIFICATION_MESSAGES : recipient_reference_at_creation
```

The `USERS` to message FK/action is intentionally unresolved until account deletion and retention decisions are approved. Do not infer `CASCADE`, `SET NULL`, or `RESTRICT` from this diagram.

`recipient_subject_id` is a pseudonymous but linkable user identifier and must be treated as personal data. If approval selects `ON DELETE SET NULL`, the column must be nullable and any redaction marker/unique-index behavior must be specified before migration. If approval selects `RESTRICT`, account erasure may be blocked while notification history exists. Neither behavior is selected here.

## 5. Normative state machines

All status strings require DB `CHECK` constraints and application transition checks. Direct arbitrary status updates are prohibited. Terminal means no automatic transition; an approved manual replay is a separately audited operation.

### 5.1 Outbox

| State | Entry condition | Allowed next state | Terminal? |
|---|---|---|---|
| `pending` | Inserted in the same transaction as the business change | `processing` when eligible and claimed | No |
| `processing` | Worker owns a fresh lease token | `expanded`, `retry_wait`, `dead_letter`; expired lease may be reclaimed as a new `processing` claim with a new token | No |
| `retry_wait` | Classified transient fan-out/DB error; `available_at` is in the future | `processing` when due | No |
| `expanded` | Message/delivery fan-out and outbox update committed atomically | None; corrected replay uses an explicit replay event/key | Yes |
| `dead_letter` | Permanent event/payload error or configured max attempts reached | None; operator-approved replay only | Yes |

`processing` is a lease state, not proof that processing is actively running. A crash before the expansion transaction commits leaves no partial message/delivery rows; lease expiry permits reprocessing. Fan-out uses unique constraints and token checks.

### 5.2 Delivery

| State | Entry condition | Allowed next state | Terminal? |
|---|---|---|---|
| `queued` | Created by outbox expansion and eligible for delivery | `leased`, `failed` (permanent local validation), `suppressed` | No |
| `leased` | Delivery worker has committed a lease and started an attempt | `provider_accepted`, `retry_wait`, `failed`, `unknown`, `dead_letter`; expired lease is reclaimed as a new `leased` attempt with a new token | No |
| `retry_wait` | Transient failure; `available_at` set by retry policy | `leased` when due; `failed` (permanent local validation); `suppressed` if current preference disallows sending | No |
| `provider_accepted` | Provider API confirms request acceptance | `delivered`, `failed`, or `unknown` only if an authoritative receipt contract exists; otherwise remains the final known provider state | Conditional: terminal without receipt support |
| `delivered` | Authenticated/provider-verified final delivery receipt | None | Yes |
| `failed` | Provider/receipt confirms permanent failure (for example, invalid destination) | None; corrected destination requires a new approved replay | Yes |
| `suppressed` | Preference, missing/erased recipient, or policy gate blocks dispatch | None; preference change does not silently revive an old message | Yes |
| `unknown` | Timeout, disconnect, or crash makes provider acceptance unknowable and no documented provider idempotency makes retry safe | None automatically under the proposed safety default; approved manual resolution only | Yes for automation |
| `dead_letter` | Transient retries exhausted or delivery requires operator intervention | None; explicit replay creates an audited new attempt/replay operation | Yes |

Provider acceptance means the provider accepted an API request. It does **not** mean the SMS arrived or the email reached the inbox. `delivered` is written only if a provider documents and supplies a verifiable delivery receipt. Where no receipt exists, keep `provider_accepted`; do not relabel it `delivered`.

Unknown outcome policy is not fully settled: the proposed safe default is no automatic resend for a non-idempotent provider; retain `unknown` and alert/operator-review. If a provider supports a documented idempotency key, classify the ambiguous attempt as safe `retry_wait` and retry with the same stable key rather than parking it in `unknown`. Product/Operations must decide whether avoiding duplicates or avoiding missed notices takes priority for each event category.

Decisions required before enabling an `unknown` recovery path:

1. Does the selected provider document idempotency, and what is its exact key scope and retention window?
2. For each event category, is at-least-once resend acceptable if provider idempotency is unavailable, or should the delivery remain `unknown` for manual handling?
3. Who may replay an `unknown`/dead-letter row, what approval/audit is required, and can a replay change provider, destination, template, or content?
4. What user-facing state is shown when the provider accepted a request but no delivery receipt exists?

### 5.3 Message and preference status

Message status is derived, not independently mutated: all deliveries `delivered`/`provider_accepted` → completed transport; any mixed terminal and pending deliveries → partial; all terminal failures/suppressions → failed/suppressed summary. Exact API-facing summary names are a Product contract. Preferences transition by upsert between `enabled=true` and `enabled=false`; they have no delivery lifecycle.

## 6. Idempotency and deduplication contract

| Boundary | Key and scope | Duplicate with same content | Same key with different content |
|---|---|---|---|
| Business event → outbox | `(producer, event_key)`; event key includes event type and a stable aggregate/version or transition reference, never PII | Return/use existing event; create no second event | Conflict, preserve first event, alert safely, abort producer transaction |
| Outbox → message | `(outbox_event_id, recipient_subject_id, template_key)` | Reuse existing row; no content rewrite | Compare saved template version, locale, and context; mismatch is integrity conflict, do not overwrite |
| Message → delivery | `(outbox_event_id, channel, recipient_subject_id)`; composite FK verifies ownership by the referenced message | Reuse existing delivery | Different message/provider/context under the same key is an integrity conflict; do not create a second delivery implicitly |
| Provider request | Stable `notification_deliveries.id` (or provider-specific derived key) scoped to the provider account and documented provider endpoint | Reuse same key on retry if provider explicitly supports it | A changed request under the same provider key is rejected; create an audited replay only after policy approval |

The outbox event key must remain reserved for the approved duplicate/replay window. Its retention/tombstone period is TBD; deleting it too soon reopens duplicate-event delivery. PostgreSQL `jsonb` structural equality plus `payload_version` is the initial payload consistency check; do not introduce a different canonical hash scheme without documenting its version and test vectors.

## 7. Lease, fencing, and worker algorithms

### 7.1 Claim algorithm

Each worker has a configured stable `worker_id`. For each claim, it generates a cryptographically random new UUID lease token per row. Claim in a short transaction:

```sql
BEGIN;
SELECT id
FROM notification_outbox
WHERE (status IN ('pending', 'retry_wait') AND available_at <= now())
   OR (status = 'processing' AND lease_until <= now())
ORDER BY available_at, id
LIMIT :batch_size;
FOR UPDATE SKIP LOCKED;
-- For each selected id, generate a fresh UUID token in the worker and issue:
UPDATE notification_outbox
SET status = 'processing', lease_owner = :worker_id,
    lease_token = :fresh_token, lease_until = :lease_until,
    attempt_count = attempt_count + 1
WHERE id = :id;
COMMIT;
```

The selected rows remain locked until commit, so each update operates on a claimed row. The worker verifies exactly one row was updated for every selected ID; otherwise it rolls back the claim. Delivery claims use the same pattern over `notification_deliveries` with `queued`/due `retry_wait` and expired `leased` rows. Multi-row claims are ordered by `(available_at, id)`. The transaction commits before rendering or provider network work.

### 7.2 Fencing and crash behavior

- Every success/failure/heartbeat update includes `WHERE id = :id AND status = 'leased' AND lease_token = :token`. Zero affected rows means the worker is stale and may not overwrite newer state. Every transition out of `processing`/`leased` clears `lease_owner`, `lease_token`, and `lease_until` in that same update.
- Lease extension also checks the current token. Provider timeout must be shorter than the lease, or the worker must renew the lease before expiry. Config validation enforces that relationship.
- Outbox worker crash before expansion commit: DB transaction rolls back; lease expiry allows reclaim. Crash after commit: event is `expanded`, so it is not re-expanded.
- Delivery worker crash before provider invocation: attempt remains `started`; on lease expiry it is conservatively `unknown` if invocation cannot be proven not to have occurred. If that provider documents idempotency, the row may instead enter `retry_wait` with the same delivery key.
- Crash/timeout after provider accepted but before result commit is externally ambiguous. Fencing stops stale DB writes but cannot undo a provider send. Provider idempotency or an approved unknown-outcome policy is required to control duplicate delivery.

## 8. Retry and provider error classification

### 8.1 Classification

- **Transient:** connection reset, DNS/service unavailability, timeout before a known response, documented rate limit, and retryable provider `5xx`.
- **Permanent:** invalid recipient/format, unsupported template/channel, or provider response explicitly documented as non-retryable. Mark `failed` or `dead_letter` according to whether it is a recipient-level permanent result or an event/config processing failure.
- **Unknown:** provider may have accepted the request but the worker received no authoritative result; also a crash after request dispatch. Do not classify this as ordinary transient unless provider idempotency makes retry safe.
- Provider authentication/configuration failures require channel-level alerting and an operator decision; do not leak credentials or raw response bodies into delivery history.

Adapters, not generic worker code, map provider-specific errors into these classes. Mapping cannot be finalized until provider contracts are selected.

### 8.2 Backoff

For attempt `n` starting at 1:

```text
client_delay = random(0, min(retry_cap_ms, retry_base_ms * 2^(n - 1)))
```

Use bounded exponent arithmetic to avoid overflow. A valid provider `Retry-After` is a minimum wait: `next_delay = max(provider_retry_after, client_delay)`. The configured exponential cap does not cause a retry earlier than the provider's minimum. Handling an extreme/invalid `Retry-After` requires a documented provider-specific policy and alert.

### 8.3 Required configuration contract

Configuration is per channel with an explicit global fallback. Values must be positive integers; attempts and batch sizes must be bounded by reviewed operational limits. No numeric defaults are claimed from the repository.

| Setting | Invariant |
|---|---|
| `NOTIFICATION_OUTBOX_BATCH_SIZE` | `> 0`; bounded to keep claim transactions short |
| `NOTIFICATION_DELIVERY_BATCH_SIZE` | `> 0`; bounded to limit concurrent provider requests |
| `NOTIFICATION_POLL_INTERVAL_MS` | `> 0`; operational latency/load tradeoff |
| `NOTIFICATION_OUTBOX_LEASE_MS` | `> 0`; long enough for DB-only fan-out transaction and recovery |
| `NOTIFICATION_DELIVERY_LEASE_MS` | `> 0`; greater than provider timeout plus finalization margin, or lease renewal enabled |
| `NOTIFICATION_LEASE_RENEW_INTERVAL_MS` | less than delivery lease; renewal uses same fencing token |
| `NOTIFICATION_PROVIDER_TIMEOUT_MS` | `> 0`; channel-specific; bounded by lease/renewal contract |
| `NOTIFICATION_RETRY_BASE_MS` | `> 0` |
| `NOTIFICATION_RETRY_CAP_MS` | `>= retry base` |
| `NOTIFICATION_OUTBOX_MAX_ATTEMPTS` | finite and `> 0`; counts outbox claim/expansion attempts |
| `NOTIFICATION_MAX_ATTEMPTS` | finite and `> 0`; counts delivery dispatch leases/attempt rows conservatively (a crash before the network call may still count); channel/event category override requires approval |

The actual values, receipt deadline, retry horizon, and behavior after max attempts are external approval items (§13).

## 9. Database and lock contract

### 9.1 Lock order

1. Business producer transaction follows the existing global lock protocol unchanged and inserts the outbox event only after its existing business writes/locks. The outbox insert is the final global lock class.
2. Outbox expansion worker: `notification_outbox → notification_messages → notification_deliveries`. It does not lock business aggregates.
3. Delivery worker: `notification_deliveries → notification_delivery_attempts`. It never locks/updates an outbox or business aggregate after acquiring a delivery lock.
4. Preferences are read without `FOR UPDATE` during expansion/dispatch. Preference update paths touch only the preference row and never acquire outbox/delivery locks.

Message status is derived, so the delivery worker does not lock a parent message to update a summary. This avoids a reverse `delivery → message` lock while fan-out may acquire `message → delivery`.

### 9.2 FK, unique-index, trigger and stale-update risks

- FK checks acquire implicit key locks. Message insertion references outbox; delivery insertion references message; attempt insertion references delivery. The fan-out transaction follows that same parent-before-child order.
- Unique-index conflicts can wait even when application code used `ON CONFLICT`. Do not catch every conflict and report success: verify stored payload/context matches the incoming idempotent event.
- No trigger is required for queue transitions in the first design; application transition predicates plus DB `CHECK`/unique/FK constraints are easier to version. If a trigger is later proposed, its implicit row accesses must be included in lock review.
- Deleting outbox/message/delivery rows while workers operate risks FK waits and loss of idempotency/history. Retention cleanup must lock/select in the same order, skip active leases, and follow approved retention/legal-hold rules.
- Worker updates always include `lease_token`; a stale token changes zero rows. A stale provider call may still have external side effects, which DB fencing cannot reverse.

## 10. NestJS module and class responsibilities

Proposed path: `src/modules/notifications/`. Relative TypeScript imports follow the repository's ESM `.js` extension convention.

| Component | Contract |
|---|---|
| `NotificationModule` | Registers notification entities/repositories and producer services. Does not automatically start workers in every HTTP replica. |
| `NotificationOutboxService` | Accepts the caller's `EntityManager`; inserts/verifies an idempotent outbox event in the caller's business transaction. Never opens an unrelated transaction. |
| `NotificationOutboxWorker` | Claims outbox rows, checks fencing token, expands events to messages/deliveries atomically, and schedules classified retry/dead-letter. No provider calls. |
| `NotificationDeliveryWorker` | Claims delivery rows, records attempts, resolves recipient at approved point-in-time, invokes adapter outside DB transaction, and conditionally finalizes by lease token. |
| `NotificationProviderRegistry` | Resolves one configured adapter by channel/provider key; validates duplicate or missing registrations and exposes adapter capabilities such as idempotency and receipt support. |
| `NotificationTemplateService` | Resolves immutable template key/version and locale; renders only allowlisted context; excludes OTP/token and rejects missing required variables. |
| `NotificationPreferenceService` | Reads/upserts user/category/channel preference. Does not decide mandatory-message policy; callers provide an approved category. |
| `NotificationRepository` | TypeORM reads/writes with explicit `EntityManager`; uses parameterized SQL for `SKIP LOCKED` claim statements. No hidden nested transactions. |
| Provider adapters | Implement channel contract, provider-specific error mapping, timeout and safe result extraction; never log destination, body, credential, token, or raw response. |

Suggested interface:

```ts
type NotificationChannel = 'sms' | 'email' | 'telegram' | 'push';

interface NotificationProvider {
  readonly channel: NotificationChannel;
  readonly providerKey: string;
  readonly capabilities: {
    idempotencyKeys: boolean;
    deliveryReceipts: boolean;
  };
  send(input: {
    recipient: string;          // resolved in memory; never persisted/logged
    templateKey: string;
    templateVersion: number;
    locale: string;
    renderedContent: unknown;   // adapter-specific validated shape
    idempotencyKey?: string;    // supplied only when capability is documented
  }): Promise<{ providerMessageId?: string }>;
}
```

The existing `SmsProvider.sendOtp(phone, code)` remains an OTP-only contract in `src/modules/otp`. It must not become the general notification adapter, and OTP codes/password tokens must never enter outbox, message context, delivery attempts, or notification templates.

## 11. PostgreSQL integration test plan (Given / When / Then)

Tests use isolated PostgreSQL, multiple real connections, deterministic clock/jitter injection, and no production DB. Follow the isolated test target approach in `test/cart-test-data-source.ts`; do not infer the production version from its PostgreSQL 17 image.

1. **Parallel claim** — Given two eligible events and two independent worker transactions; When both claim concurrently with `SKIP LOCKED`; Then each gets a disjoint ID, no event is claimed twice, and rows are processed in `(available_at, id)` order.
2. **Stale lease** — Given worker A's lease expires and worker B reclaims with a new token; When A attempts success/failure/heartbeat updates; Then A updates zero rows and B's state remains authoritative.
3. **Outbox worker crash** — Given a claimed event; When expansion inserts a message then the transaction is forced to crash before commit; Then message/delivery inserts roll back, event is reclaimable after lease expiry, and a later successful expansion creates one set only.
4. **Business transaction rollback** — Given a business write and `enqueue` using the same `EntityManager`; When the business transaction throws; Then neither business change nor outbox event is visible to another connection.
5. **Duplicate event** — Given two transactions inserting the same `(producer,event_key)` and same event/payload; When they race; Then one outbox row exists and the other is an idempotent no-op. With different payload/version, the loser gets an integrity conflict and the winner is unchanged.
6. **Duplicate message/delivery** — Given an event already expanded; When it is replayed after worker restart/expired lease; Then message and delivery unique constraints prevent duplicates, and content mismatch is rejected rather than overwritten.
7. **Provider timeout** — Given a provider call that times out after the simulated provider records acceptance; When worker finalization runs; Then outcome is `unknown` unless provider idempotency makes same-key retry safe; no test may claim exactly-once delivery.
8. **Unknown outcome** — Given an adapter with no idempotency capability and ambiguous timeout; When classified; Then the configured proposed default stores `unknown`, raises an operational signal, and does not auto-send again pending the approved event policy.
9. **Retry/dead-letter** — Given a sequence of transient provider errors; When worker retries; Then delay equals injected full-jitter formula, attempts increment once per dispatch lease (not on each poll), and finite max attempts transitions to `dead_letter`. A permanent error transitions to `failed` without transient retry.
10. **Rate limit** — Given a documented 429 and `Retry-After`; When adapter reports it; Then next attempt is not scheduled earlier than that value, exponential delay is capped as configured (the server minimum may extend beyond the client cap), and no PII/raw response is stored.
11. **Accepted then worker crash** — Given provider acceptance and worker crash before DB finalize; When lease expires; Then a provider supporting documented idempotency enters `retry_wait` and receives the same delivery key on retry, while a non-idempotent provider enters `unknown` and follows the approved no-automatic-resend/manual policy.
12. **Preference suppression** — Given a recipient opted out for a category/channel before dispatch; When the delivery worker performs its required preference check; Then delivery becomes `suppressed` and the provider is not called. A concurrent opt-out between check and provider call is separately tested and requires an approved race semantic.
13. **Migration and constraints** — Given an empty isolated DB; When additive migration applies; Then checks/FKs/indexes/uniques exist. Given retained notification rows; When down migration runs; Then the migration refuses to drop them unless an approved purge/rollback procedure has run.

## 12. Implementation phases and acceptance criteria

| Phase | Scope | Dependencies | Acceptance criteria |
|---|---|---|---|
| **A. DB contract and migration** | Additive tables, checks, FKs, indexes, rollback guard, TypeORM entities | DBA/Platform approval; recipient FK/deletion, retention, payload classification, legal/privacy approval; target PG version confirmed | Migration uses timestamp naming and transaction mode; `synchronize:false`; migration apply and guarded rollback verified on isolated PostgreSQL; no data loss path; constraint tests pass |
| **B. Outbox producer and worker** | `enqueue(EntityManager, ...)`, idempotent event keys, `SKIP LOCKED` outbox claim, fan-out transaction | Phase A; approved event catalog, payload schema/version, message/recipient key | Business rollback removes event; duplicate same event is no-op; mismatch conflicts; crash/lease replay produces one message/delivery set; no provider calls |
| **C. Delivery worker and provider interface** | Delivery claim/lease, attempt history, registry, template/preferences contracts, fake provider | Phase B; accepted recipient resolution, preference timing, state semantics, unknown policy | External call outside transaction; token fencing; accepted vs delivered distinction; integration tests for stale lease, crash, suppression |
| **D. Retry, dedupe, monitoring** | Error mapper, backoff/jitter, max attempts, dead-letter operations, logs/metrics/alerts | Phase C; provider error contracts, numeric config, SRE replay/alert runbook | Deterministic retry tests; finite dead-letter; safe structured logs; no message/recipient/token leakage; operational replay audited |
| **E. SMS / Email / Telegram / Push adapters** | Provider-specific adapters and configuration, callbacks/receipts where supported | Phase D; provider and security approvals; credentials/key management; channel-specific rate/timeout/idempotency/receipt contracts; Push endpoint design if required | Adapter contract tests plus provider sandbox tests; error classes documented; no secrets/PII in logs; production activation separately approved |

No later phase is implied or authorized by completing an earlier phase. Do not enable live sends before the relevant adapter and operational gate is approved.

## 13. Open approvals, contradictions, and risks

### Required external/domain decisions

- **Product/Business:** event catalog, templates, locales, categories, default preference behavior, mandatory vs optional messages, timing, and user-visible delivery summary.
- **Privacy/Legal/Security:** recipient reference/FK and deletion action; destination resolution time; data classification; payload/content encryption and key management; retention by table/column; account erasure/legal holds; backup/replica/restore behavior; consent history; logging rules.
- **DBA/Platform:** production PostgreSQL version/extensions; FK/index/partial-index review; migration lock/transaction impact; rollback guard; worker deployment topology, capacity, connection pool, and cleanup operations. This is technical feasibility approval, not authority to choose legal retention or consent policy.
- **Provider owners:** channel/provider selection, documented idempotency scope, API timeout/rate-limit semantics, error mappings, `Retry-After`, receipts/webhooks, callback signature verification, and message-size/content rules.
- **SRE/Operations:** exact retry/lease/timeout numbers, `max_attempts`, poll/batch sizes, alerts/SLO, dead-letter inspection and replay access/runbook.
- **Finance/Legal where applicable:** requirements for financial, fiscal, receipt, or statutory notifications and their evidence retention.

### Contradictions or unresolved technical risks

1. **Unknown outcome vs duplicates:** automatic retry can duplicate a provider-accepted message; no retry can lose a message. Resolve per event category/provider capability.
2. **Preference race:** dispatch-time preference check minimizes stale opt-in use but cannot atomically prevent an opt-out committed after the check and before network send. Product/Privacy must define semantics.
3. **Recipient point-in-time:** send-time lookup uses current contact; event-time snapshot preserves original destination but stores PII. The choice is blocked on business and privacy approval.
4. **Push device fan-out:** there is no endpoint/token registry. A single logical push delivery cannot independently track several devices without an additional table and token lifecycle policy.
5. **Delivery receipt semantics:** `provider_accepted` is not actual delivery. `delivered` requires a verified provider callback/receipt; adapters without one cannot claim delivery.
6. **Dedupe retention:** purging event keys too early allows old replay. Retain a minimal dedupe marker for an approved interval or approve another replay barrier; do not choose the interval here.
7. **Queue/deployment absent:** no existing worker process or worker deployment config was identified. PostgreSQL polling is a proposed fit, but load, shutdown, replica count, and monitoring need operational validation.
8. **Migration transaction mode:** all migrations run in one transaction; large-table online index strategy may not fit this mode. New notification tables are empty at initial creation, but rollout/rollback must still be reviewed.

## 14. Readiness

This document is a proposed technical contract for review. The repository supports the base implementation direction (PostgreSQL, TypeORM transactions, handwritten timestamped migrations, UUID keys, and isolated PostgreSQL integration tests), but does not provide notification persistence, worker runtime, general provider adapters, or provider delivery guarantees.

**Ready now:** technical/domain review of this contract and collection of the approvals listed above.

**Not ready yet:** Phase A migration or Phase B–E implementation. Recipient deletion/FK behavior, retention/PII controls, business event/preference semantics, provider capabilities, exact worker/retry settings, and worker deployment remain open. No production delivery or activation is authorized.
