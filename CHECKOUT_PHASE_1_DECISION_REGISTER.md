# Checkout Phase 1 — Decision Register

**Status:** Working register; no decision in this document is an approval to implement or activate Checkout.
**Scope:** Unresolved Phase 1 prerequisites identified by the implementation plan, its V2 audit, the PII ADRs and approval matrix, and the Phase A preflight inventory.
**Test status correction:** The latest user-provided execution result is `npm.cmd run test:cart:pg` **21/21 PASS**. This is evidence for the existing Phase 1 Cart/Product/Inventory integration cases only; it does not exercise or validate checkout reservation concurrency. This register did not rerun tests.

The recommendations below are technical recommendations for review, not accepted decisions. Legal, tax, provider, production-environment, and other domain facts remain unasserted. The five PII ADRs remain **Proposed / Pending Approval**.

## Decision register

### DR-01 — Supported PostgreSQL target and deployed baseline

- **Evidence:** `src/app.module.ts:27-42` configures PostgreSQL from environment settings and disables synchronization. `src/database/production-migration.config.ts:27-43` configures the migration connection, compiled migration glob, `migrationsTransactionMode: 'all'`, and `synchronize: false`. `test/postgres/cart.compose.yml:3` and `test/postgres/session-revocation.compose.yml:3` pin test containers to `postgres:17`; `PROJECT_CONTEXT.md:9` states PostgreSQL 17. The plan still calls the supported exact version TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:292,436`). No production server was inspected in Phase A.
- **Decision authority:** DBA/Platform must confirm deployed/target facts; implementation owner accepts the supported compatibility baseline. No external legal approval is implicated.
- **Recommendation:** Treat PostgreSQL 17 as the current test-image assumption only. Pin the actual supported target after DBA/Platform confirms the intended environments; verify TypeORM/pg behavior against it.
- **Unresolved-choice consequences:** Choosing a target without confirmation can invalidate deferred/composite FK assumptions, index/trigger behavior, migration SQL or tests. Different deployed versions may have different lock and DDL behavior.
- **Required approver:** DBA/Platform; implementation owner.
- **Blocks:** All Phase B migration work.
- **Closure evidence:** A recorded supported PostgreSQL major/minor and environment matrix; approved evidence of target schema/migration baseline; compatibility review of required PostgreSQL features under locked TypeORM/pg versions. Do not obtain production evidence without separate authorization.

### DR-02 — Physical table names, migration identifiers, and FK target keys

- **Evidence:** Existing migrations use timestamp-prefixed filenames/class names, UUID keys, `uuid_generate_v4()`, and a mix of single-column and composite keys (`src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts:20-78`; `src/database/migrations/1795894739297-AddRolesAndPermissions.ts:33-55`). The migration runner discovers `dist/database/migrations/*.js` (`src/database/production-migration.config.ts:41`). Exact checkout physical names, target tuples, and deferred claim/order FK behavior are listed as Phase B prerequisites (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:292-296,464`; V2 `CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:46`).
- **Decision authority:** Implementation owner / Backend Architect proposes names and exact tuple mapping; DBA/Platform reviews PostgreSQL feasibility and deployed key compatibility.
- **Recommendation:** Follow the existing timestamped ESM migration and UUID conventions; write down and review every exact composite target tuple before DDL. This is a convention recommendation, not approval of the plan’s provisional table names.
- **Unresolved-choice consequences:** Wrong or missing unique targets can make required composite FKs impossible, permit cross-buyer/seller references, or require later destructive redesign. Deferred cycle assumptions cannot be established by ORM decorators alone.
- **Required approver:** Implementation owner / Backend Architect; DBA/Platform.
- **Blocks:** Phase B tables/FKs that reference existing or mutually dependent rows; related migration tests.
- **Closure evidence:** Approved physical-name/constraint map, migration timestamp/name allocation based on the current source tree, and PostgreSQL DDL proving the exact FK tuples/deferrability on the pinned version.

### DR-03 — Checkout idempotency key, hash, retention, and operation keys

- **Evidence:** Existing inventory keys are a separate pattern: DTO permits 8–100 characters from a restricted set (`src/modules/inventory/dto/warehouse.dto.ts:66-73`); movement keys are prefixed and stored in `varchar(160)` under a unique constraint (`src/modules/inventory/inventory.service.ts:225-251,285-326`; `src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts:67-78`). No checkout claim/request hash implementation was found. Plan §2.1 sets processing/completed semantics and the winner/replay/conflict behavior, while key bounds, canonical hash/version, operation-key derivation, and retention remain TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:37-61,436-437`); V2 repeats these TBDs (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:47`).
- **Decision authority:** Implementation owner decides API/key/hash and transaction contract; DBA/Platform reviews uniqueness/concurrency feasibility. Finance/Legal/Privacy approval is required if claim retention intersects financial-history or PII retention policy.
- **Recommendation:** Preserve the plan’s stated state/retry contract and use one unique buyer-plus-key claim as the database winner election point. Define a versioned canonical request-hash contract before schema; do not reuse inventory key limits or invent an algorithm by analogy.
- **Unresolved-choice consequences:** Key collisions/reuse or inconsistent canonicalization can return a wrong order, permit duplicates, or make changed requests replay silently. Retention that is too short can permit prohibited key reuse; too long may retain data unnecessarily.
- **Required approver:** Implementation owner; DBA/Platform; Legal/Privacy and Finance/Accounting for retention dependencies.
- **Blocks:** Checkout claim/ParentOrder schema and checkout behavior; does not independently block unrelated schema work if that work has no claim dependency.
- **Closure evidence:** Approved key syntax/length/scope, canonicalization and hash version, operation-key derivation, retention/deletion rule, and PG race/rollback tests for winner commit, winner rollback, same-hash replay, different-hash conflict, and unknown provider outcome.

### DR-04 — Public and seller order numbering

- **Evidence:** Existing entities use UUID primary keys; no ParentOrder/SellerOrder number generation exists in source. The plan marks `public_order_number` and `seller_order_number` formats/generation TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:78-85,113-123,436`); V2 says provisional physical names and number formats remain TBD (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:30`).
- **Decision authority:** Implementation owner and Product/Operations define customer-facing format and lifecycle; Finance/Accounting reviews reconciliation/reporting needs. DBA/Platform reviews the chosen generation mechanism.
- **Recommendation:** Keep UUID internal primary keys independent of any customer-facing number; choose a collision-safe number strategy only after format/scope and operational requirements are approved.
- **Unresolved-choice consequences:** A global versus seller-scoped sequence, gaps, concurrency, privacy/guessability, and migration compatibility differ by choice. A late decision can affect unique keys, receipts, APIs, and support procedures.
- **Required approver:** Product/Operations; implementation owner; Finance/Accounting as needed; DBA/Platform for mechanism feasibility.
- **Blocks:** ParentOrder/SellerOrder schema fields and any API/fiscal contract requiring those numbers; not quote-only structures.
- **Closure evidence:** Approved format, scope, uniqueness rules, allocation/gap behavior, and mechanism review plus concurrent generation test.

### DR-05 — OrderItem change/event history ownership

- **Evidence:** The plan requires immutable order snapshots and asks for OrderItem event/history ownership in its Phase B gate (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:141-167,464`). Current source has append-only auth and inventory histories, but no order history owner/table was found. V2 lists the history owner as an unresolved Phase A item (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:49-51`).
- **Decision authority:** Implementation owner / Backend Architect proposes domain ownership and event boundary; Finance/Accounting and Audit-Control Owner determine required financial/audit evidence; DBA/Platform reviews storage/constraints.
- **Recommendation:** Preserve immutable order/item snapshots and use separately owned history/compensating records for later corrections, consistent with plan §4; do not update historical price/product facts. Exact event table ownership remains open.
- **Unresolved-choice consequences:** Service-only history can be bypassed or incomplete; database-level append-only history increases retention/access and operational responsibilities. Duplicated ownership risks inconsistent timelines.
- **Required approver:** Implementation owner / Backend Architect; Finance/Accounting; Audit-Control Owner; DBA/Platform for implementation feasibility.
- **Blocks:** OrderItem schema and downstream return/dispute/accounting history; does not necessarily block Quote-only schema.
- **Closure evidence:** Approved event types, owning module/table, required payload and actor fields, transaction coupling, correction model, access/retention owners, and tests that failed writes roll back with the originating change.

### DR-06 — Reservation terminal projection and absent-balance policy

- **Evidence:** The plan defines counter invariants and active reservation states but leaves mixed consumed/released terminal projection and zero-balance-row guarantee unresolved (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:169-220,441,450`). V2 records the same as a TBD (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:50`). Current `warehouse_inventories` has a unique `(warehouse_id,variant_id)` pair and nonnegative on-hand check (`src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts:41-53`).
- **Decision authority:** Implementation owner / Inventory domain owner decides projection and row-creation contract; DBA/Platform reviews absent-row serialization strategy; Finance/Operations reviews any operational terminal meaning.
- **Recommendation:** Preserve the plan’s balance-pair serialization point and counter equation; choose a deterministic guarantee for creating/locking balance rows before a hold can be written. Do not infer a mixed terminal label.
- **Unresolved-choice consequences:** Missing-row races can oversell without a serialization point; a wrong terminal projection can expire/release already consumed quantity or misstate inventory. Creating zero rows eagerly affects storage and cleanup policy.
- **Required approver:** Inventory/implementation owner; DBA/Platform; Finance/Operations if status semantics affect business reporting.
- **Blocks:** Reservation schema/read-model details and all reservation writers; reservation/checkout activation remains blocked regardless.
- **Closure evidence:** Approved terminal-state truth table for every consumed/released combination, balance-row existence contract, exact locking/upsert protocol, and PG race tests across concurrent hold, adjustment, transfer, release, and consume.

### DR-07 — PII-01 address encryption and key management

- **Evidence:** ADR-PII-01 is `Proposed / Pending Approval`, Decision None (`docs/adr/ADR-PII-01-address-snapshot-encryption-and-key-management.md:3-5`). Its options and unresolved key ownership, rotation, recovery, restore, and erasure integration appear at `:15-43`; pending constraints prohibit assuming plaintext or an encryption policy at `:45-50`. Matrix approvals remain Pending (`docs/adr/PII-ADR-APPROVAL-MATRIX.md:21,47-50`).
- **Decision authority:** External/domain approval required; implementation owner cannot decide policy alone.
- **Recommendation:** No encryption model recommendation is selected here. First obtain Security and Legal/Privacy decision on threat model, custody, access, key lifecycle, and recovery; DBA/Platform provides feasibility only.
- **Unresolved-choice consequences:** Field encryption, storage-layer encryption, and a hybrid approach differ in plaintext visibility, selective erasure, key operational burden, backup recovery, and integrity binding. Wrong choice can expose addresses or undermine later erasure.
- **Required approver:** Security; Legal; Privacy; DBA/Platform technical feasibility.
- **Blocks:** Quote/ParentOrder address snapshot schema and access path; linked quote/order implementation that requires storing the address snapshot.
- **Closure evidence:** ADR approval register entries and an approved threat model/key-custody, rotation/recovery, access-audit and backup/key-copy contract; no mechanism is inferred from this register.

### DR-08 — PII-02 quote and order retention

- **Evidence:** ADR-PII-02 remains `Proposed / Pending Approval`, with no duration or legal basis (`docs/adr/ADR-PII-02-quote-and-order-retention.md:3-5,37-48`). It requires ParentOrder-linked accepted Quote, Consent, Quote Items, Shipment snapshots/Allocations and Consent Items to remain at least as long as linked order/financial history, with historical `ON DELETE RESTRICT` (`:27-35`). Backup/FK/lifecycle choices remain open (`:39-56`).
- **Decision authority:** External/domain approval required. DBA/Platform validates FK/delete/backup feasibility only; it does not select retention policy.
- **Recommendation:** Preserve the existing minimum and `RESTRICT` contract. Legal/Privacy and Finance/Accounting should decide record classes, start events, duration and legal holds; do not treat unaccepted/unlinked Quote lifecycle as permission to shorten accepted evidence retention.
- **Unresolved-choice consequences:** Different start events and periods affect storage, privacy exposure, support, legal holds, and the ability to prove buyer consent. Cascading deletion or a shorter linked-Quote lifecycle would break historical evidence and requires a separately approved spec/plan change.
- **Required approver:** Legal; Privacy; Finance/Accounting; Product/Operations; DBA/Platform technical feasibility.
- **Blocks:** Quote/Consent/address schema and retention-linked FKs; all ParentOrder-linked accepted evidence until approved policy is resolved.
- **Closure evidence:** Approved per-record-class retention matrix with start/hold/end events, evidence preservation rules, FK/`RESTRICT` map, backup/replica/restore handling, and approval register entries.

### DR-09 — PII-03 account deletion, erasure, anonymization, actor references

- **Evidence:** ADR-PII-03 remains `Proposed / Pending Approval` (`docs/adr/ADR-PII-03-account-deletion-and-erasure.md:3-5`). Options A/C/D explicitly cannot shorten the ADR-PII-02 minimum or remove required accepted evidence (`:15-36`). Account lifecycle, copies, restore, audit payload representation and chosen mechanism remain open (`:39-59`).
- **Decision authority:** External/domain approval required; implementation owner cannot choose lawful basis or erasure mechanism.
- **Recommendation:** Keep all mechanisms unselected. Legal/Privacy should decide deletion/hold duties; Finance/Accounting and Audit-Control Owner define evidence that must remain; Security reviews identity/key controls; Support/Operations addresses active cases. Preserve the no-PII-in-immutable-audit-old/new-payload rule pending approved allowlist/reference/hash treatment.
- **Unresolved-choice consequences:** Redaction can mutate protected rows; pseudonymization can retain linkability; crypto-erasure depends on key granularity and every copy; deletion can violate FK/history requirements. Backup restoration may reintroduce erased data unless the approved policy and enforcement cover it.
- **Required approver:** Legal; Privacy; Finance/Accounting; Security; Support/Operations; Audit-Control Owner; DBA/Platform for backup/replica/restore feasibility.
- **Blocks:** Account deletion/erasure implementation and any address snapshot erasure path; schema directly coupled to actor/account deletion treatment.
- **Closure evidence:** Approved account-state and erasure matrix, holds/active-case behavior, actor-FK treatment, audit representation and retention rule, copy inventory, replica/backup/key escrow and restore enforcement plan, plus ADR register approvals.

### DR-10 — PII-04 financial, fiscal, and audit retention

- **Evidence:** ADR-PII-04 remains `Proposed / Pending Approval`; no legal basis/period is specified (`docs/adr/ADR-PII-04-financial-fiscal-and-audit-retention.md:3-5,33-44`). It leaves fiscal receipt/correction contract, audit representation and backup/restore policy open (`:35-52`). Matrix marks required domain approvals Pending (`docs/adr/PII-ADR-APPROVAL-MATRIX.md:63-67`).
- **Decision authority:** External/domain approval required; DBA/Platform provides technical FK/backup feasibility only.
- **Recommendation:** Do not define tax behavior or fiscal schema/retention by assumption. Confirm the fiscal operator’s receipt, correction, verification, and seller-specific data contract with Legal/Tax and Finance/Accounting; have Audit-Control Owner decide evidence and payload/access rules.
- **Unresolved-choice consequences:** An unsupported receipt or correction model can cause invalid fiscal records, failed reconciliation, or an unusable audit trail. Audit payloads with PII can create extra copies and conflicting erasure obligations.
- **Required approver:** Legal/Tax; Finance/Accounting; Fiscal Operator/Tax Specialist; Audit/Compliance or Audit-Control Owner; DBA/Platform technical feasibility.
- **Blocks:** Tax/fiscal fields, receipt production, fiscal corrections, and financial/audit retention behavior; checkout totals/activation where tax treatment affects payable amounts.
- **Closure evidence:** Approved record-class and retention/hold matrix; operator contract and sandbox evidence; correction/refund/reconciliation lifecycle; audit payload representation, access and copy-retention rule; technical backup/restore assessment.

### DR-11 — PII-05 snapshot immutability and erasure exception

- **Evidence:** ADR-PII-05 remains `Proposed / Pending Approval` (`docs/adr/ADR-PII-05-snapshot-immutability-and-erasure.md:3-5`). It lists protected quote/consent/shipment/order snapshot scope and distinguishes explicitly designated lifecycle fields from immutable deadlines at `:11`; trigger bypass/erasure mechanism remains open (`:41-53`). Matrix approvals remain Pending (`docs/adr/PII-ADR-APPROVAL-MATRIX.md:68-74`).
- **Decision authority:** External/domain approval required for erasure exception; implementation owner may design trigger mechanics only after policy approval. DBA/Platform validates trigger/role feasibility, not exception policy.
- **Recommendation:** Keep the current immutable snapshot model and block any bypass/anonymization trigger until ADR approvals and any required spec/plan change are approved. Do not silently replace the address snapshot model.
- **Unresolved-choice consequences:** Strict triggers may obstruct lawful erasure; a privileged bypass introduces a high-value authorization surface and could corrupt order/consent evidence. Storage/reference alternatives change the currently proposed contract.
- **Required approver:** Legal; Privacy; Security; Finance/Accounting; Audit-Control Owner; Backend Architect; DBA/Platform technical feasibility.
- **Blocks:** Snapshot immutability triggers and any erasure mechanism affecting quote/order snapshots; together with DR-07/08 it blocks address snapshot schema.
- **Closure evidence:** Approved field-by-field immutable/mutable lifecycle map, approved erasure exception or no-exception policy, trigger owner/role/bypass design, same-row lock review, direct-SQL PG tests, and any required separately approved spec/plan change.

### DR-12 — Product identity, archive, and historical FK behavior

- **Evidence:** Existing Product and ProductVariant keys are UUIDs and product revisions retain restrictive links (`src/database/migrations/1796070000000-CreateProductsAndVariants.ts:8-46`; `src/database/migrations/1796090000000-CreateProductRevisions.ts:8-22`). The plan says historical product facts must survive catalog archival and exact additive composite target keys/reference behavior need confirmation (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:442`).
- **Decision authority:** Implementation owner / Product domain owner defines stable historical identity; DBA/Platform reviews FK targets and delete behavior.
- **Recommendation:** Preserve immutable product facts in OrderItem snapshots and use restrictive historical references as the plan proposes; confirm which catalog IDs remain referenced and what “archive” permits before DDL.
- **Unresolved-choice consequences:** Cascading deletes can destroy order evidence; overly restrictive catalog links can block legitimate catalog cleanup. Incorrect composite targets may allow cross-seller product/variant references.
- **Required approver:** Product/implementation owner; DBA/Platform; Finance/Accounting for historical fact requirements.
- **Blocks:** OrderItem schema and catalog-linked constraints; not standalone Quote/Consent schema unless it references those identities.
- **Closure evidence:** Approved Product/Variant identity and archive contract, exact seller/product/variant FK tuples, and negative PostgreSQL tests for cross-seller/mismatched identities.

### DR-13 — Snapshot payloads, quote hash, promo allocation, and attribute facts

- **Evidence:** Plan defines quote/consent snapshots but leaves customer-visible attribute schema, quote payload/hash version, promo source/funding/allocation and rounding TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:76,157-158,443`). V2 retains these as explicit TBD (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:51`).
- **Decision authority:** Implementation owner proposes serialization/versioning; Product/Operations owns display/consent semantics; Finance/Accounting approves discount funding/rounding; Security/Privacy review PII content.
- **Recommendation:** Version the immutable payload/hash contract and keep all accepted quote lines, buyer choices, prices, shipment allocations, and fees bound to the consent as already specified. Do not choose stacking, eligibility, funding or rounding absent Finance/Product approval.
- **Unresolved-choice consequences:** Hash instability breaks replay/consent verification; omitted fields weaken proof of what the buyer accepted; incorrect discount allocation creates financial discrepancies; schema changes can invalidate historical interpretation.
- **Required approver:** Implementation owner; Product/Operations; Finance/Accounting; Security/Privacy where personal data appears.
- **Blocks:** Quote/Consent schema details and promo/attribute snapshot behavior; promo-dependent pricing/activation until allocation rules are approved.
- **Closure evidence:** Versioned canonical payload schema/hash test vectors; approved attribute representation; promo code identity/source/funding and rounding rules; immutable snapshot coverage and replay tests.

### DR-14 — Commission calculation and snapshot representation

- **Evidence:** Checkout must snapshot seller commission, but rate scale/range, policy version, base (item net versus delivery/tax), reversal and funding remain TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:126,444`).
- **Decision authority:** Finance/Accounting and Product/Marketplace owner decide commercial formula; implementation owner maps it to exact types/constraints.
- **Recommendation:** Keep checkout-time frozen commission rate as confirmed; use a fixed-point/integer representation after Finance approves scale and bounds. Do not calculate or persist a commission amount using an assumed base.
- **Unresolved-choice consequences:** Wrong scale/base causes rounding and payout errors; later rate changes can rewrite historical economics if not snapshotted.
- **Required approver:** Finance/Accounting; Product/Marketplace owner; implementation owner.
- **Blocks:** SellerOrder commission snapshot columns and seller-earnings calculations; other order schema may proceed only if it does not encode an assumed commission amount.
- **Closure evidence:** Signed formula/rate-scale/range/version contract, rounding/reversal examples, and DB precision plus unit/PG boundary tests.

### DR-15 — Tax/fiscal contribution to payable order total

- **Evidence:** Plan says total includes approved tax and explicitly forbids assuming zero; fiscal/legal validation of one ParentOrder receipt with seller-specific fiscal data remains open (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:95,445`). ADR-PII-04 prohibits defining tax/fiscal behavior by assumption (`docs/adr/ADR-PII-04-financial-fiscal-and-audit-retention.md:48-49`).
- **Decision authority:** Legal/Tax and Finance/Accounting; fiscal operator validates capabilities. Implementation owner encodes only approved rules.
- **Recommendation:** Do not persist/enable an order total whose tax treatment is unresolved. Keep fiscal production behavior off until the legal/operator model is approved.
- **Unresolved-choice consequences:** Incorrect totals or receipt allocation can create customer balance, accounting, and compliance errors; retroactive fixes may require correction/refund records.
- **Required approver:** Legal/Tax; Finance/Accounting; Fiscal Operator/Tax Specialist.
- **Blocks:** Tax fields, final total calculation, receipt/fiscal schema and checkout activation; tax-independent schema portions may proceed only if they avoid a false tax assumption.
- **Closure evidence:** Written tax treatment and seller allocation rules, receipt/correction contract, operator sandbox validation, and reviewed examples for totals/refunds/fiscal corrections.

### DR-16 — Delivery provider, ETA, quote TTL, and routing inputs

- **Evidence:** Shipment-level road-distance pricing from routing API and admin tariffs is confirmed, and quote/order creation must fail on routing/pricing failure. Provider, ETA aggregation, quote TTL, dimensions/weight units, fee inputs, missing-data behavior, retries and fallback remain TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:333,446`; V2 `CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:18`).
- **Decision authority:** Product/Operations selects service behavior; routing vendor owner confirms provider contract; implementation owner defines integration; Legal/Privacy/Security review transmitted address data as applicable.
- **Recommendation:** Preserve fail-closed routing/pricing and immutable per-shipment quote facts. Do not make provider, ETA formula, TTL, dimensions, retries or fallback assumptions.
- **Unresolved-choice consequences:** Provider or metric differences change buyer price/ETA; retries/fallback can alter route evidence; address transfer can change PII exposure; TTL affects quote validity and inventory/pricing drift.
- **Required approver:** Product/Operations; routing provider owner; implementation owner; Security/Privacy for address transfer.
- **Blocks:** Routing/quote calculation and delivery-fee snapshots; checkout quote acceptance until a valid unexpired priced quote exists.
- **Closure evidence:** Approved vendor contract and route inputs/units, ETA aggregation, TTL, failure/retry policy, tariff version contract, address-processing review, and provider test fixtures.

### DR-17 — Payment/refund providers, reconciliation, and late outcomes

- **Evidence:** One full ParentOrder payment is confirmed, but provider authorization/capture/refund contract, timeout/reconciliation, late success, retry/partial failure and fiscal correction remain TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:448`). PaymentAttempt/outbox are later M6 dependencies and required before checkout can run (`:308,448`).
- **Decision authority:** Payment provider owner and Finance/Accounting define settlement/reconciliation; Legal/Tax and fiscal operator approve fiscal correction implications; implementation owner designs transaction behavior.
- **Recommendation:** Keep payment/refund flows out of Phase B. Adopt no provider behavior until provider contracts and reconciliation outcomes are documented; preserve full-ParentOrder payment constraint.
- **Unresolved-choice consequences:** Unknown outcomes can cause duplicate charges/refunds or incorrect paid state; late success may race expiry; partial refunds can desynchronize order, ledger, and fiscal history.
- **Required approver:** Payment provider owner; Finance/Accounting; Legal/Tax; Fiscal Operator/Tax Specialist; implementation owner.
- **Blocks:** PaymentAttempt, provider inbox/outbox, payment/refund workflows and checkout activation; not the standalone quote contract.
- **Closure evidence:** Provider contract/sandbox cases, idempotency and webhook authentication/replay rules, timeout/reconciliation state machine, refund/correction matrix, and race/rollback tests.

### DR-18 — Migration operational window, lock/timeouts, rollback, and permissions

- **Evidence:** Runner uses one transaction for all migrations (`src/database/production-migration.config.ts:41-43`). Plan requires duplicate/size preflight, reviewed lock/statement timeouts, atomic failure, non-production rehearsal, and DBA/deployment window approval (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:310-319`). Production runbook requires separate migration role, UUID extension/admin/prerequisite checks, backups and restore rehearsal, and preserves the inventory rollback guard (`docs/production-migrations.md:21-24,59-73,90-106`).
- **Decision authority:** DBA/Platform and release/deployment owner; implementation owner supplies migration design. Business retention/legal approvals remain with their respective owners.
- **Recommendation:** Keep `synchronize:false`, `migrationsTransactionMode: 'all'`, additive DDL and existing rollback guards. Use the documented one-off migration job and agree per-migration lock/timeouts/window; do not switch transaction mode as a shortcut.
- **Unresolved-choice consequences:** Long locks or timeout can disrupt service; transaction rollback may be operationally expensive; destructive down migrations can lose order evidence; incorrect role ownership can bypass triggers.
- **Required approver:** DBA/Platform; release/deployment owner; implementation owner.
- **Blocks:** All production migration execution and any deployment relying on new schema; design/source preparation is not itself production authorization.
- **Closure evidence:** Approved DDL/change window and timeout values, permission/role map, production-shaped non-production rehearsal, backup restore proof, pre/post checks, and guarded down-path test evidence. Production checks require separate authorization.

### DR-19 — Reservation-aware writers and activation gate

- **Evidence:** V2 says Phase 1 Cart/Product lock inversion has been corrected at source level and states that PostgreSQL integration passed was not previously evidenced; it specifically requires all stock writers to become reservation-aware before reservation writes (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:34-40,59`). Current plan enumerates adjustment, transfer, legacy cutover, checkout hold, consume/release, and return-restock writer invariants (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:204-220`). The latest test result supplied for this register is 21/21 passed for `npm.cmd run test:cart:pg`; this suite result is not checkout reservation concurrency proof.
- **Decision authority:** Inventory/implementation owner approves source completion; DBA/Platform validates PostgreSQL behavior; release owner separately approves enablement.
- **Recommendation:** Treat 21/21 as closing the existing Phase 1 integration suite execution gate only. Keep reservation/checkout writes disabled until all writers are reservation-aware and dedicated reservation concurrency tests pass on the pinned PostgreSQL target.
- **Unresolved-choice consequences:** A stock decrement can reduce on-hand below active reservations; holds may oversell or releases/consumes may corrupt balances. Existing passing tests cannot cover code paths that do not exist.
- **Required approver:** Inventory/implementation owner; DBA/Platform for runtime evidence; release owner for later activation.
- **Blocks:** Reservation writers and checkout/reservation activation; does not block unrelated read-only/schema design work.
- **Closure evidence:** Source review showing every current/future stock writer checks `on_hand >= active_reserved` under the canonical balance lock, plus real PostgreSQL pairwise tests for adjustment, transfer, legacy cutover, holds, consume, release, expiry, and return restock with no oversell/lost update/deadlock.

### DR-20 — Queue, worker, outbox ownership and feature control

- **Evidence:** No commerce outbox/worker implementation was found in source; plan defines a two-transaction outbox pattern but leaves queue/lease/retry/topology and feature operations open (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:346-348,451`). Phase F says rollout is separately approved and feature flag starts off (`:425-430`).
- **Decision authority:** Implementation owner / Operations selects architecture and operational ownership; Security reviews credentials/event data; DBA/Platform reviews DB lease/lock design; release owner controls enablement.
- **Recommendation:** Preserve the plan’s short Outbox-only lease transaction, provider call outside DB transactions, and result transaction beginning at Idempotency; select infrastructure only after operational ownership and deployment constraints are known.
- **Unresolved-choice consequences:** Lock inversion can deadlock against webhook/order transitions; weak lease/retry can duplicate external operations or strand events; unclear ownership can leave expiry/refund/notification work unprocessed.
- **Required approver:** Implementation owner; Operations/release owner; DBA/Platform; Security; relevant provider owners.
- **Blocks:** Outbox/worker and scheduled expiry/payment/refund integrations; checkout activation depends on workers and feature controls.
- **Closure evidence:** Approved queue/worker owner, lease/retry/backoff and poison-event policy, provider idempotency contract, monitoring/runbook, lock-order test, and feature-flag/rollback ownership.

### DR-21 — M1-only Project Owner PII gate scope exception

- **Decision:** The Project Owner approved this limited scope exception in chat on 2026-12-30. Within M1, only the three required composite UNIQUE targets may be added: `products (id, seller_id)`, `product_variants (id, product_id)`, and `warehouses (id, seller_id)`. Preserve the existing UNIQUE on `warehouse_inventories (warehouse_id, variant_id)` and use the existing `seller_profiles.id` PRIMARY KEY. The chat approval is not a certified electronic signature.
- **Scope limit:** This decision does not approve any option in PII ADR-01 through ADR-05 and does not change their `Proposed / Pending Approval` status. It applies only to M1 composite-key-only work.
- **Mandatory gates:** DBA/Platform migration review, the production PostgreSQL target, timeout and connection budget, lock/window review, duplicate preflight, rollback plan, and PostgreSQL tests remain required. Relevant PII ADR approvals remain mandatory for PII-related M2–M4 schema work and associated functionality. Production migration and Checkout activation require separate authorization.
- **Decision authority:** Project Owner for this M1-only scope exception. DBA/Platform retains the technical migration review and approval responsibilities. PII policy remains with each ADR’s required domain approvers.
- **Blocks:** M1 migration execution until every M1 DBA/Platform gate is closed. M2–M4 PII-bearing schema and associated functionality remain gated by their relevant PII ADR approvals. No production migration or Checkout activation is authorized.
- **Closure evidence:** The 2026-12-30 Project Owner chat approval records the scope exception. DBA/Platform review and all migration/test evidence listed above remain outstanding. This chat record is not certified electronic-signature evidence.

## Phase B gate summary

The Phase B minimum gate is the implementation plan’s §10 checklist, not this register’s recommendations. At minimum, close DR-01 through DR-06 and DR-08 through DR-15 where their fields/constraints are introduced; close the PII approvals before address/quote consent schema; and approve DR-18 before any migration execution. DR-21 is limited to the M1 composite-key-only PII gate scope and does not close DR-18 or waive any other Phase B condition. DR-16 through DR-20 gate their dependent quote, payment, worker, reservation, and activation behavior. Passing the existing 21/21 Phase 1 PostgreSQL suite does not close the checkout/reservation concurrency gate.

The plan describes Phase B as additive schema work for Quote/Consent, idempotency claims, ParentOrder, and prerequisites (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:397-402`). This register does **not** authorize that work. The V2 audit’s design verdict permits Phase A only and explicitly leaves Phase B and reservation/checkout writes gated (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:12,59`).

## Contradictions and reconciliation

1. **PostgreSQL test execution status:** V2 `:28,40` and plan `:455` preserve the earlier report that PostgreSQL runtime confirmation was unavailable. The latest user-provided result for this register is `npm.cmd run test:cart:pg` **21/21 PASS**. This register uses the later result for the existing Phase 1 suite, but the earlier documents remain stale on that historical execution detail. Neither result proves checkout reservation concurrency; that feature/path is not implemented and remains a gate.
2. **PostgreSQL version:** Project context and local Compose tests say PostgreSQL 17; the plan and V2 leave the supported/deployed target TBD. These are not sufficient proof of a deployed target. Treat 17 as a test/repository assumption until DBA/Platform confirms the supported target.
3. **Phase B authority:** The V2 phrase “READY TO BEGIN PHASE A” is a design/preflight readiness statement, not a Phase B approval. The implementation plan, PII ADRs, and approval matrix keep Phase B schema and production execution gated. No file in this register overrides those gates.

## Approval record

The Project Owner’s 2026-12-30 chat approval is recorded only as the limited M1 PII gate scope exception in DR-21. It is not a certified electronic signature, does not approve any PII ADR option, and does not change the status of any ADR. All five PII ADRs remain **Proposed / Pending Approval**, and the approval matrix remains pending. DBA/Platform migration gates remain open. No Phase B implementation beyond the limited M1 scope, migration execution before those gates close, checkout/reservation activation, or production deployment is authorized by this document.
