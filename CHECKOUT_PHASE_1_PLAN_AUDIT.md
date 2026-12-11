> **SUPERSEDED:** This V1 audit is retained for historical traceability only. Its verdict is superseded by `CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md` (2026-12-11), which is the current design audit.
> V1 findings and verdict below must not be used as the current implementation gate; see V2 for the current Phase A/B and runtime gates.

# Checkout Phase 1 Database Foundation Plan — Independent Technical Audit

**Audit date:** 2026-12-11
**Audited artifact:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md`
**Compared against:** `ORDER_CHECKOUT_SPEC.md`, `ORDER_CHECKOUT_SPEC_REVIEW.md`, `ORDER_CHECKOUT_SPEC_FINAL_AUDIT.md`, `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md`, `PROJECT_CONTEXT.md`, current Phase 1 TypeORM/PostgreSQL source and integration-test definitions.
**Scope:** documentation/source inspection only. No files other than this audit were changed; no database, SQL, migrations, tests, build, deploy, commit, or push was run.

## Executive assessment

The plan follows the main ParentOrder → seller-scoped SellerOrder → immutable OrderItem model, retains the approved global lock sequence, uses additive migrations, and correctly treats the previously confirmed Cart/Product inversion as removed in source while PostgreSQL runtime evidence remains outstanding. The plan also distinguishes reservation from on-hand inventory and calls for real PostgreSQL tests.

**Verdict: NOT READY TO START IMPLEMENTATION.** The plan is a useful architecture draft, but several database contracts are underspecified or contradictory at the point where entity/migration work would begin. Most importantly, durable buyer consent/quote evidence and shipment-level price facts are not represented in the foundation; the SellerOrder deadline nullability conflicts with its lifecycle; the reservation schema’s ownership FKs and expiry/index model are not yet sufficiently precise; and the idempotency/outbox lifecycle needs a lock-safe failure/retry contract. Phase 1 runtime lock validation is also still an explicit gate. Resolve the High findings below or record an approved scope boundary before Phase B/checkout enablement.

## Findings

### High

#### H-01 — Checkout consent and price/delivery quote evidence are not durably modeled

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §2.2 (`accepted_quote_id`, `accepted_quote_hash`), §5 M2, §6 steps 2/8; compared with `ORDER_CHECKOUT_SPEC.md` §§6.1–6.3, 7, 12.2, 13.
- **Problem:** The plan permits `accepted_quote_id` to remain nullable and leaves the Quote schema to a later decision, while making only `accepted_quote_hash` required. The ParentOrder does not retain the exact consent payload, selected CartItem IDs, accepted changed prices, unavailable-item choices, per-shipment allocation, routing distance, tariff version, or shipment fee breakdown. A hash without the immutable payload/source row cannot independently prove what the buyer accepted. ParentOrder’s aggregate `delivery_amount` cannot reconstruct the required shipment-level route/tariff snapshots.
- **Real risk:** A persisted order may be impossible to audit or refund/reconcile against the buyer’s exact consent and shipment delivery prices; the schema cannot prove the required explicit consent or explain the amount charged. Checkout could accidentally be enabled with only an aggregate total.
- **Recommendation:** Before any checkout writer/flag is enabled, add a durable CheckoutQuote/QuoteItem or equivalent immutable consent snapshot and shipment-price allocation records, link the accepted quote non-nullably for checkout-created orders, persist selected/unavailable item IDs and accepted price revisions, and retain the per-shipment routing distance/tariff/fee facts. Keep provider, TTL, and payload details as explicit TBDs, but do not leave the persistence contract absent. Add PostgreSQL tests that mutate cart/price/tariff after quote and verify consent evidence is unchanged and required.

#### H-02 — Reservation availability is not protected until every stock writer is integrated

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §2.5, §4, §6, §8 Phase D/E, §9 Known risks; compared with `ORDER_CHECKOUT_SPEC.md` §§8.1–8.4, 22.3, 25, 29 and `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md` §§8–11.
- **Problem:** The plan correctly says active reservation quantity must be subtracted from `on_hand_quantity`, but Phase D creates the reservation schema/read model while Phase E later integrates all existing stock writers. Current Phase 1 `InventoryService.adjustInventory()`, `transferInventory()`, and legacy cutover have no reservation tables/counters to consult. The plan says not to enable reservation writers until all stock writers consume active reservation quantity, but does not make “all stock writers integrated and verified” an explicit prerequisite before the first checkout/reservation hold can be committed.
- **Real risk:** If reservation creation is enabled before negative adjustment, transfer-out, return-restock, cutover and other stock mutations account for active `remaining_quantity`, an inventory writer can reduce on-hand below reserved quantity or oversell. Locking balance then reservation does not itself enforce the arithmetic if an existing writer ignores reservations.
- **Recommendation:** Treat Phase D as schema-only and prohibit all reservation/checkout writes. Move feature enablement behind a separate hard gate after every current/future stock writer has been updated to lock balance first, read active remaining reservations under that lock, enforce `on_hand >= active_reserved`, and pass the real PostgreSQL writer-pair matrix. Make this an explicit acceptance criterion and rollout gate, not only a risk paragraph.

#### H-03 — Snapshot immutability is asserted but not enforced at the database boundary

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.4, 4, 7 “Snapshot immutability”; compared with `ORDER_CHECKOUT_SPEC.md` §§3.3, 4.1, 31.
- **Problem:** OrderItem price/name/discount/return-policy snapshots are called immutable, but the plan proposes service prevention and says a trigger is optional. `ON DELETE RESTRICT` protects referenced catalog identity from deletion; it does not stop an UPDATE to historical snapshot columns. The PostgreSQL test acceptance says updates are rejected “or absent by policy,” which does not identify an enforceable policy.
- **Real risk:** An administrative or future code path can silently rewrite the amount/product facts used for disputes, refunds, fiscal reconciliation, or order history. A test that only avoids updating snapshots does not prove immutability.
- **Recommendation:** Decide and implement a concrete invariant before order rows are writable: immutable-field columns must be excluded from all update DTOs/repositories and protected by a narrowly scoped DB trigger or database privileges/append-only command policy. Define which lifecycle fields remain mutable separately. Test direct SQL UPDATE rejection for each protected snapshot class and verify trigger locks do not violate the global order.

### Medium

#### M-01 — Seller acceptance deadline cannot be NOT NULL when SellerOrder is created before payment

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §2.3 `seller_response_deadline_at`; compared with `ORDER_CHECKOUT_SPEC.md` §§3.5, 15 and §6 checkout algorithm.
- **Problem:** SellerOrder is created in `awaiting_payment`, but the deadline starts only after successful full payment. The column description says “NOT NULL after successful payment” without defining its pre-payment nullability or a status-dependent CHECK.
- **Real risk:** A straightforward `NOT NULL` migration cannot insert a valid awaiting-payment SellerOrder, or code may incorrectly start the 30-minute clock at checkout creation.
- **Recommendation:** Specify nullable before payment; set it from the persisted successful-payment timestamp plus 30 minutes; add a status/paid-state-aware constraint if the chosen payment state model permits it. Test that the deadline is absent before payment, set exactly once on verified success, and cannot be extended by duplicate/out-of-order webhooks. Do not add a default duration for unresolved seller-preparation settings.

#### M-02 — Reservation scope FKs are described, but the exact tuples do not prove all ownership relationships

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.5, 3, 4; compared with `ORDER_CHECKOUT_SPEC.md` §4.1 composite-FK matrix.
- **Problem:** Reservation aggregate says its composite FKs bind ParentOrder, SellerOrder, and seller; allocation says its FKs bind Reservation, SellerOrder, OrderItem, Warehouse, Product, Variant, and balance. It does not enumerate the exact referencing/target column tuples and required parent unique keys. Separate FKs can each be valid while a ReservationItem’s `parent_order_id`, `seller_order_id`, `seller_profile_id`, `order_item_id`, `variant_id`, or warehouse refers to different valid aggregates.
- **Real risk:** A cross-seller or cross-parent reservation can satisfy individual FKs yet reserve stock for the wrong order item, defeating seller isolation and allowing incorrect release/consume operations.
- **Recommendation:** Write an explicit FK matrix before M4. At minimum ensure the Reservation’s `(seller_order_id,parent_order_id,seller_profile_id)` maps to the exact SellerOrder; each ReservationItem’s `(reservation_id,seller_order_id)` maps to its Reservation; `(order_item_id,seller_order_id,product_id,variant_id)` maps to that exact OrderItem; `(warehouse_id,seller_profile_id)` maps to a seller-owned Warehouse; `(variant_id,product_id)` maps to the exact variant; and `(warehouse_id,variant_id)` maps to the balance when balance existence is guaranteed. Add only the exact unique target keys required by PostgreSQL and test every crossed-ID combination is rejected.

#### M-03 — Duplicate reservation expiry columns have no consistency invariant

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §2.5 (`inventory_reservations.expires_at` and `inventory_reservation_items.expires_at`); compared with `ORDER_CHECKOUT_SPEC.md` §§8.1–8.4.
- **Problem:** Both aggregate and each allocation row store `expires_at`, but no rule defines which is authoritative or how equal values are enforced. Ordinary row CHECK constraints cannot guarantee equality across aggregate/item rows.
- **Real risk:** An expiry worker can expire the parent while a child allocation has a later deadline, or miss a child whose aggregate deadline differs; different partial allocation rows may be released inconsistently.
- **Recommendation:** Choose one authoritative expiry location. Prefer one aggregate expiry for a single checkout deadline and derive candidate rows through the parent; otherwise document a per-item deadline and remove/derive the aggregate field. If both are required, update them in one locked transaction and add reconciliation plus a mismatch alert. Keep the approved 15-minute pre-payment window and remove expiry on successful payment confirmation.

#### M-04 — Idempotency failure and completion semantics remain incomplete for a durable claim

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.1–2.2, §6, §7 idempotency tests, §9 TBD #2/#13; compared with `ORDER_CHECKOUT_SPEC.md` §§6.3, 10.3, 22.1, 23.
- **Problem:** The claim only allows `processing/completed`; validation failure is rolled back, while payment-init result is said to move the claim to `completed`. The plan acknowledges uncertainty about what `completed` means but has no durable failure/terminal/reconciliation mapping for a committed order whose outbox dispatch or provider initiation fails. `PaymentAttempt` and outbox are deferred, although claim replay semantics depend on them. The unique-conflict winner/loser path is described, but the worker transition’s atomic boundary is not.
- **Real risk:** A repeated same-key request can remain `processing` indefinitely, create a second payment attempt incorrectly, or be reported as failed even though an order/payment operation may have succeeded. A network timeout may otherwise be retried as a new logical order/charge.
- **Recommendation:** Preserve the approved same-key behavior and do not invent a new business state. Before implementation, decide whether claim completion means durable order result or payment-init result; specify rollbackable validation failures versus committed/retryable provider outcomes; identify the durable PaymentAttempt/outbox/inbox record that owns retry and reconciliation. Test same-hash replay for processing/completed, different-hash conflict, winner rollback, worker crash, provider timeout/unknown result, and reconciliation without duplicate ParentOrder/payment intent.

#### M-05 — Outbox polling/claim can violate the global lock order if combined with order updates

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.1, 6 steps 7–8 and “Implicit lock and deadlock review”; compared with `ORDER_CHECKOUT_SPEC.md` §§19, 22.2–23 and global lock protocol.
- **Problem:** The plan says a future outbox worker persists payment-init result and completes the Idempotency claim, but does not specify how the worker obtains an outbox event. A common `SELECT ... FOR UPDATE SKIP LOCKED` on Outbox followed by ParentOrder/claim updates would acquire the last lock class before earlier Idempotency/ParentOrder classes, violating the approved order.
- **Real risk:** Checkout/webhook/expiry transactions can wait in reverse order against the worker and deadlock even though the HTTP call itself is outside a transaction.
- **Recommendation:** Separate dispatch claiming from domain mutation: claim/lease the outbox row in a short transaction and commit before provider I/O; record provider result in a new transaction that starts at the appropriate idempotency/event claim and then ParentOrder/payment aggregates, and writes Outbox/ledger last. Or document and prove another lock-safe protocol. Add a real PostgreSQL test with outbox worker vs webhook/expiry and assert no `40P01`.

#### M-06 — The money column semantics and row-local arithmetic checks need a single explicit contract

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.2–2.4, §4; compared with `ORDER_CHECKOUT_SPEC.md` §§3, 5, 13–14.
- **Problem:** ParentOrder’s `items_subtotal_amount` is defined as SUM(net item lines), while `discount_amount` is separately stored; SellerOrder subtotal semantics are not defined. OrderItem stores marketplace, seller, and total discount values, but only says sources reconcile; no CHECK equation explicitly defines `gross_line_amount = unit_price_snapshot * quantity`, `discount_amount = marketplace + seller allocations`, and `net_line_amount = gross - discount`. `grand_total_amount` arithmetic is deferred until tax semantics are resolved.
- **Real risk:** Different services/reporting code may treat subtotal as gross in one place and net in another, double-subtract discount, or persist totals that do not reconcile. Numeric precision can be safe while business arithmetic remains inconsistent.
- **Recommendation:** Use the spec’s formula verbatim in the schema contract and define subtotal fields as gross or net unambiguously. Add row-local named CHECKs where possible for the line equations and nonnegative ranges; keep cross-row totals as locked transaction invariants/reconciliation. Keep tax nullable/blocked until legal behavior is approved; never assume zero tax. Add exact decimal-string/large-amount boundary tests.

#### M-07 — Reservation availability index/query shape and active-state filtering are not concrete

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §2.5; compared with `ORDER_CHECKOUT_SPEC.md` §§4.2–4.3, 8.1, 8.4.
- **Problem:** The plan proposes `(warehouse_id,variant_id)` and “partial active `(warehouse_id,variant_id)`/expiry indexes,” but does not give the active status predicate or the expiry-worker query/index contract. Parent aggregate and allocation-item states are both present, so a query can accidentally sum stale or double-counted rows.
- **Real risk:** Availability checks may omit `confirmed`/`partially_settled` remaining amounts, include terminal rows, or degrade into broad scans/lock timeouts at scale.
- **Recommendation:** Define one authoritative active predicate from the spec (`payment_pending`, `confirmed`, and `partially_settled` with remaining > 0), identify whether it applies to item status or parent status, and give the exact partial index/query. Test query result and plan shape on representative rows; add expiry `(expires_at,id)`/status index on the authoritative expiry table. Indexes support lookup but do not replace balance-row serialization.

#### M-08 — PostgreSQL test plan is broad but omits several explicit race assertions and source/runtime evidence gates

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §7 and Phase B–E acceptance; compared with `ORDER_CHECKOUT_SPEC.md` §26, `ORDER_CHECKOUT_SPEC_REVIEW.md` M-01, and current `test/cart.pg-integration-spec.ts`.
- **Problem:** The plan covers apply/no-op/down, uniqueness, same-key races, reservation expiry, partial settlement, rollback, and lock ordering. However, it does not state a deterministic payment-success-vs-expiry race test, a seller timeout/reject-vs-response child-only release/refund assertion, event insertion failure rollback at the exact counter boundary, or that the existing Phase 1 PostgreSQL matrix must pass before new reservation concurrency is accepted. The current Phase 1 file defines real PostgreSQL tests for Cart/Product/Variant, Product creation, inventory adjustment/transfer, same-balance updates, and category/attribute locking; plan/review documents report runtime confirmation unavailable because `docker.exe` was missing.
- **Real risk:** Checkout foundation could pass schema tests yet still have untested state races or proceed while its Phase 1 lock prerequisite has no PostgreSQL evidence.
- **Recommendation:** Add the omitted race cases and make Phase 1 test execution on a pinned PostgreSQL version a hard prerequisite before reservation/checkout runtime enablement. Keep an explicit “not run/blocked” result when the runner is unavailable. Add DB-level assertions for no negative stock, no lost update, exact parent/child/status/counter totals, and no duplicate outbox/provider logical operation.

#### M-09 — Additive helper unique-key migration lacks a deploy-time concurrency/size gate

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §5 M1, Migration preconditions and rollback; compared with `src/database/production-migration.config.ts` (`migrationsTransactionMode: 'all'`).
- **Problem:** M1 may add composite unique constraints to existing SellerProfile/Product/ProductVariant/Warehouse/Balance tables after duplicate scans. The runner currently executes all migrations in one transaction; the plan says index impact needs DBA review but has no explicit preflight for concurrent writers during the scan/build or lock timeout/recovery procedure.
- **Real risk:** A duplicate introduced after scan makes the migration fail; a large transactional unique-index build can hold locks for an operationally unsafe period. The migration itself remains additive, but production availability can be affected.
- **Recommendation:** Before M1, validate duplicates and table size, define a maintenance/lock-timeout and recovery window, and test on representative production-shaped data in a non-production PostgreSQL environment. If concurrent index build is required, design a separately reviewed non-transactional migration mode rather than changing the current all-transaction runner implicitly.

### Low

#### L-01 — Several physical names and API-facing statuses remain candidates rather than repository-approved contracts

- **Location:** `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §§2.2–2.3, §5, §9 #3–4.
- **Problem:** Public/seller number types/formats, exact entity/module paths, and transition-history table placement are not finalized.
- **Real risk:** Low immediate data-integrity risk while implementation is blocked, but later entity/migration naming churn can complicate migration ordering and API compatibility.
- **Recommendation:** Keep these as TBDs as the plan currently does; settle the names/status-history owner before Phase B and update all specs together. Do not resolve them by local convention alone.

## Cross-document consistency and confirmed decisions

- **Parent/child model:** Consistent: one ParentOrder per checkout and one SellerOrder per seller; SellerOrder uniqueness is scoped by `(parent_order_id,seller_profile_id)`. Item snapshots point to historical Product/Variant identity with RESTRICT semantics.
- **Payment and seller deadline:** One full ParentOrder payment and independent payment/fulfillment states are retained. Thirty minutes begins after successful payment; only the affected SellerOrder is cancelled/released/refunded. The plan’s deadline column must be nullable before that event (M-01).
- **Reservation:** Fifteen-minute pre-payment hold, successful-payment confirmation without expiry, quantity equation, remaining-only release/consume, and separate on-hand ledger agree with the normative spec. All stock writers must eventually account for active reservations; the plan correctly identifies that as future integration, but it must be a hard enablement gate (H-02).
- **Price and consent:** The spec requires explicit buyer consent for unavailable lines/changed prices and no approximate route fee. The plan describes validation but does not yet persist sufficient proof/route allocation (H-01).
- **Money and snapshots:** `numeric(20,0)`/string or BigInt handling and rate snapshot at checkout agree; arithmetic and immutability enforcement need the clarifications in H-03/M-06.
- **Schema/migrations:** `synchronize:false`, ESM `.js` imports, compiled migration glob, additive schema, and existing all-transaction migration mode match current `src/app.module.ts` and `src/database/production-migration.config.ts`. The plan does not propose changing existing production migrations or their rollback guard.
- **Lock protocol:** The normative sequence matches `ORDER_CHECKOUT_SPEC.md` §22.2, `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md` §6/§8, and `PROJECT_CONTEXT.md` §8.10: **Idempotency → Cart → CartItems → existing ParentOrder/payment/refund aggregates → SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox**. Multi-ID sorting, Category-before-Product, and the confirmed historical inversion are described correctly. Phase 1 source files use Cart/CartItem before SellerProfile/Category/Product; Product writers use SellerProfile → Category ancestors → Product → child; Inventory uses an idempotency/transfer claim → sorted Warehouses → Category → Product → Variant → Balance. Existing tests in `test/cart.pg-integration-spec.ts` define these concurrency scenarios, but review/plan state that PostgreSQL runtime confirmation is pending.
- **Worker lock-order caveat:** The global order itself is correct; future Outbox worker acquisition is unspecified and can violate it if polling lock and domain update share a transaction (M-05).

## Open TBDs — preserved, not decided by this audit

The following remain explicit implementation blockers or owner decisions:

1. PostgreSQL major/minor and TypeORM/`pg` behavior for deferred/composite FKs and transaction/isolation semantics.
2. Idempotency key format/length, hash algorithm/version, retention, key reuse policy mechanics, and exact `completed`/permanent-failure semantics.
3. ParentOrder and SellerOrder number format/generator and transition-history table ownership.
4. Canonical OrderItem quantity/counter model and whether lifecycle facts use counters, immutable allocation rows, or events.
5. Reservation aggregate granularity, status projection for a terminal mix of consumed/released quantities, operation-key scope, authoritative expiry location, and guaranteed balance-row existence.
6. Exact quote/consent snapshot schema, customer-visible attribute payload, promo code/source/funding fields, stacking, eligibility, caps, and rounding remainder.
7. Commission rate representation/range, commission base, delivery commission, refund reversal, and related rounding/test vectors.
8. Tax/fiscal fields, legal basis, provider viability, and correction sequence. No zero-tax assumption is authorized.
9. Routing provider/ETA metric/cache/TTL/limits/retry/fallback and delivery weight/dimension source/units; routing/pricing failure must block order creation.
10. Address PII encryption/access/retention and actor FK/anonymization policy.
11. Payment provider/PaymentAttempt/outbox/inbox contract, partial/unknown/late payment reconciliation, refund retries and provider idempotency semantics.
12. Category-specific return values/legal exceptions, seller-first dispute escalation to eSavdo Support, delivery/refund fee allocation, payout/KYC limits, and worker topology/feature-flag ownership.

## Required disposition before implementation

1. Resolve H-01/H-02/H-03 design gaps and M-01/M-02 ownership/status details in the plan/spec before enabling any order or reservation writes.
2. Produce the exact composite FK matrix, row-local CHECK list, unique/index list, and lock-safe outbox/worker transition contract.
3. Pin PostgreSQL and prove migrations/up/down plus all documented concurrency cases on a dedicated real PostgreSQL runner. The existing Phase 1 suite is present in source but runtime pass is not evidenced in the audited documents.
4. Keep checkout/payment/reservation flags off until those gates pass and all TBD values required by the affected path receive owner/legal/vendor approval.

**Final decision: NOT READY TO START IMPLEMENTATION.** The table model and migration direction are sound enough for continued design, but the High findings and minimum contracts above must be closed before Phase B schema work or any runtime checkout/reservation feature is enabled. This audit does not authorize resolving TBDs or starting implementation.
