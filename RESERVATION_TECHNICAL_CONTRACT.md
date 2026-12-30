# Reservation Technical Contract

**Document status:** Proposed design contract; implementation is not authorized.
**Date:** 2026-12-21
**Checkout Phase B:** **BLOCKED**
**Scope:** PostgreSQL-backed inventory reservation semantics, lock contract, stock-writer integration and concurrency-test acceptance. This document changes no source, entity, schema, migration, trigger or database state.

## 1. Status labels and authority

- **APPROVED** — a rule already present in the normative `ORDER_CHECKOUT_SPEC.md`; this document does not approve it again or change it.
- **PROPOSED** — technical structure offered for review; it is not an implementation decision.
- **PENDING** — a product, operational or technical parameter lacks an approved answer.
- **BLOCKER** — a contradiction or missing prerequisite that prevents schema implementation, reservation activation, or the affected integration until closed.

`ORDER_CHECKOUT_SPEC.md` is the business-rule source. `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` and its V2 audit provide proposed schema and execution detail, but cannot silently amend the spec. Where those texts disagree, the disagreement is listed as a blocker. No pending policy is inferred here.

## 2. Current repository facts

### 2.1 Existing inventory model

- `src/modules/inventory/warehouse-inventory.entity.ts` maps `warehouse_inventories`: UUID row ID; Warehouse and ProductVariant FKs with `RESTRICT`; unique `(warehouse_id,variant_id)`; integer `on_hand_quantity`; nonnegative CHECK. There is no reservation column or relation.
- `src/modules/inventory/inventory-movement.entity.ts` maps append-only `inventory_movements`, with movement type, delta, before/after values, actor, references and nullable unique `idempotency_key`. Current migration `src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts` installs UPDATE/DELETE/TRUNCATE rejection triggers. There is no `InventoryReservationEvent` table or trigger.
- `src/products/product-variant.entity.ts` still has legacy `stock` and `inventorySource` (`legacy`/`warehouse`, default `legacy`). Warehouse-mode writes are handled through `warehouse_inventories`; Product stock endpoints reject direct `stock` updates when source is `warehouse` (`src/products/products.service.ts:167–192`).
- No Reservation entity, repository, service, worker or reservation migration exists in `src/`. No current source operation subtracts active reserved quantities. This is an observed implementation gap, not evidence that existing reservations are being oversold.
- Warehouse balance and movement migration has RESTRICT FKs and nonnegative/local arithmetic constraints. Those constraints do not enforce `on_hand >= active_reserved` or balance/ledger cross-row reconciliation.

### 2.2 Current Inventory test infrastructure

`package.json` exposes `test:cart:pg`; `test/run-cart-pg-integration.mjs` creates uniquely named isolated PostgreSQL test resources and verifies generated resource ownership before cleanup. It currently runs the Cart PostgreSQL suite, which also covers Inventory adjustment, transfer, legacy cutover, balance-row locking, ledger atomicity and some lock-order interleavings (`test/cart.pg-integration-spec.ts:876–900, 1225–1442, 1515–1640`).

That suite already uses backend PIDs, `pg_stat_activity`, `pg_blocking_pids()` and PostgreSQL deadlock counters for real lock waits. It has no Reservation schema or Reservation tests. Its `postgres:17` test image is not evidence of the production PostgreSQL version. This audit did not run tests, SQL, Docker or database operations.

## 3. Existing approved Reservation rules

The following are retained from `ORDER_CHECKOUT_SPEC.md`; they are not reopened by this draft.

1. **Pre-payment hold duration:** Reservation lasts 15 minutes before payment (`ORDER_CHECKOUT_SPEC.md:334–342`; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:27,184`).
2. **Payment success:** successful full payment confirms the Reservation; it remains active after the initial 15-minute payment window until quantities are consumed or released (`ORDER_CHECKOUT_SPEC.md:336,342`).
3. **Expiry/payment race:** ParentOrder/payment state is locked and rechecked against the database deadline. If payment success wins, the hold is confirmed. If expiry wins, the order is not reopened by a late success; reconciliation/refund handling follows the existing spec (`ORDER_CHECKOUT_SPEC.md:342,416`). Provider-specific callback delivery behavior remains open.
4. **Active allocation predicate:** item `remaining_quantity > 0` and state in `payment_pending`, `confirmed`, or `partially_settled` (`ORDER_CHECKOUT_SPEC.md:198,322–324`).
5. **Quantity conservation:** for every item, `reserved = remaining + consumed + released`; `reserved > 0`, other counters are nonnegative; remaining cannot be negative (`ORDER_CHECKOUT_SPEC.md:324`).
6. **Full requested line and warehouse split:** a selected quote line represents its entire quoted quantity; the quantity may be split among eligible warehouses. Partial-line quantity consent is not approved (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:74`; `ORDER_CHECKOUT_SPEC.md:7.2`). Insufficient allocation does not silently reserve less than the accepted quantity.
7. **Partial consume mechanics:** shipment dispatch consumes a specified `q`, requires `q <= remaining`, decrements remaining and increments consumed, with on-hand decrement and sale movement in the same transaction (`ORDER_CHECKOUT_SPEC.md:338,344–355`).
8. **Partial release mechanics:** cancellation/rejection releases the affected unshipped `q` from remaining into released; expiry releases all remaining. Release does not change on-hand (`ORDER_CHECKOUT_SPEC.md:338–355`). The exact terminal aggregate projection after mixed consume/release is still pending below.
9. **Physical ledger separation:** Reservation hold/confirm/release/expiry do not create physical on-hand movements. `InventoryReservationEvent` is a separate append-only audit; physical consumption/restock uses `InventoryMovement` in the same transaction (`ORDER_CHECKOUT_SPEC.md:359`).
10. **Balance serialization:** balance row(s) are locked and reread before active remaining is calculated; negative adjustment and transfer-out must preserve `new_on_hand >= active_reserved` (`ORDER_CHECKOUT_SPEC.md:328,663`).
11. **Legacy rule:** legacy stock must be migrated to the seller’s primary Warehouse before checkout; there is no legacy checkout fallback. A line may be allocated across Warehouses (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:27`).
12. **Seller-only cancellation:** a SellerOrder cancellation releases only that seller child’s remaining reservation and starts the corresponding refund process; other SellerOrders continue (`ORDER_CHECKOUT_SPEC.md:124,431,492`).

### 3.1 Partial reservation wording

“Partial reservation” can mean either (a) reserving less than a selected OrderItem’s accepted quantity or (b) splitting the full quantity across Warehouses. The spec allows **(b)** and does not approve **(a)**. This draft does not conflate those cases. If the product later wants partial-line reservation, it requires a separately approved spec/consent change.

## 4. Proposed data model (design only)

Names and physical schema are illustrative. No SQL or migration is authorized.

### 4.1 Relationship proposal

**PROPOSED:** one `InventoryReservation` aggregate per SellerOrder, with one or more `InventoryReservationItem` allocation rows per `OrderItem × Warehouse`. This follows the implementation-plan proposal, not an approved cardinality (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:441`). Each allocation references the same seller/order scope, a ProductVariant, a Warehouse and its `(warehouse_id,variant_id)` InventoryBalance pair. A ParentOrder is reachable through the SellerOrder; whether to persist a direct ParentOrder FK as a redundant scoped reference is Pending.

```mermaid
erDiagram
  ParentOrder ||--o{ SellerOrder : contains
  SellerOrder ||--o{ InventoryReservation : proposed_scope
  InventoryReservation ||--|{ InventoryReservationItem : allocates
  OrderItem ||--o{ InventoryReservationItem : allocated_as
  Warehouse ||--o{ InventoryReservationItem : fulfils_from
  ProductVariant ||--o{ InventoryReservationItem : reserves
  WarehouseInventory ||--o{ InventoryReservationItem : balance_pair
  InventoryReservationItem ||--o{ InventoryReservationEvent : history
```

The Reservation↔SellerOrder cardinality and whether Reservation itself is a required row for a SellerOrder with zero items are **PENDING**. The diagram is not a final ERD.

### 4.2 Field and constraint catalogue

| Logical entity / field | Purpose | Proposed type/constraint/index | Status and open detail |
|---|---|---|---|
| `InventoryReservation.id` | Stable aggregate identity | UUID PK | **PROPOSED**; physical name/type conventions require Phase B review. |
| `seller_order_id`, `parent_order_id`, `seller_profile_id` | Bind reservation to seller child and parent ownership | UUID references; composite FK candidates so child, seller and parent scopes agree; `RESTRICT` | **PROPOSED.** One aggregate per SellerOrder is not yet approved. Direct ParentOrder duplication and exact composite-key targets are Pending. |
| `InventoryReservation.status` | Optional aggregate lifecycle projection | No authoritative aggregate status column is established by the spec; if stored, use a constrained projection only after its derivation is approved. | **PENDING.** The status vocabulary below belongs to allocation items. Aggregate status and mixed terminal projection are not inferred. |
| `created_at` | Record creation/audit timestamp | `timestamptz NOT NULL`, DB-generated | **PROPOSED**; DB clock source is consistent with spec, exact migration default pending DBA review. |
| `expires_at` | Payment deadline candidate | **Not created on Reservation.** Single authoritative source is `ParentOrder.payment_expires_at` (Variant B). | **B-01 / O-08 (Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda).** Formal `B-01-DR-001` signature and DBA review remain open (`B-01-GOV`, `DBA-REV`). Do not add `expires_at` to Reservation/Item. |
| `confirmed_at` | Record payment confirmation time | nullable `timestamptz` candidate | **PROPOSED**; clock source and whether aggregate/item both store it are Pending. No payment expiry reset. |
| `released_at`, `consumed_at` | Lifecycle reporting candidate | nullable timestamps or event-derived projection | **PENDING semantics:** partial transitions make one timestamp ambiguous (first, last, or terminal transition). Immutable event times are the audit source; do not treat these fields as authoritative until defined. |
| `InventoryReservationItem.id` | Stable warehouse allocation identity | UUID PK | **PROPOSED**. |
| `reservation_id` | Aggregate ownership | UUID FK to Reservation, `RESTRICT`; index for aggregate lookup | **PROPOSED**. |
| `order_item_id`, seller/order scope | Bind allocation to exactly one accepted OrderItem/SellerOrder | UUID plus composite FKs/unique targets; `RESTRICT` | **PROPOSED.** Exact target keys and nullable/mandatory scope fields require DBA/Checkout review. |
| `warehouse_id`, `variant_id` | Identify the inventory being held | UUID pair; FK candidate to `warehouse_inventories(warehouse_id,variant_id)` unique pair; warehouse and variant seller ownership must agree | **PROPOSED.** Existing balance pair is unique; current schema does not contain the composite seller/order FKs needed for the full contract. |
| `reserved_quantity` | Original allocated hold | `integer NOT NULL CHECK (>0)` | **APPROVED** invariant, field storage follows proposed schema. Int32 total cap retained. |
| `remaining_quantity` | Currently held/unconsumed/unreleased amount | `integer NOT NULL CHECK (>=0)` | **APPROVED** counter. Active sum uses this value only. |
| `consumed_quantity` | Shipped/physically deducted part | `integer NOT NULL CHECK (>=0)` | **APPROVED** counter. |
| `released_quantity` | Cancelled/expired/unheld part | `integer NOT NULL CHECK (>=0)` | **APPROVED** counter. |
| Counter equation | Prevent quantity loss/duplication | row CHECK: `reserved = remaining + consumed + released` | **APPROVED** invariant. It cannot by itself validate cross-row Balance availability. |
| `InventoryReservationItem.status` | Lifecycle of each warehouse allocation | Candidate varchar/check for the spec-defined allocation values: `payment_pending`, `confirmed`, `partially_settled`, `released`, `expired`, `consumed`; active predicate also requires remaining > 0. | **APPROVED** vocabulary and active predicate at the allocation contract level; physical column, transition enforcement, and aggregate projection remain **PROPOSED/PENDING** schema details. |
| `InventoryReservationEvent` identity and operation key | Append-only evidence and replay protection | UUID PK; item FK `RESTRICT`; unique `(reservation_item_id, operation_key)` as spec states | **APPROVED** uniqueness principle. Operation key scope/format/retention **PENDING**. |
| Event type, counter delta/snapshot, actor, reason, references, timestamp, correlation ID | Audit each hold/confirm/release/expire/consume | append-only rows; indexed by item/time and order lookup as workload requires | Event content is spec-defined at concept level. Exact types, actor nullability, retention and indexes **PENDING**. |

### 4.3 Candidate indexes and database invariants

- Existing `(warehouse_id,variant_id)` Balance unique pair is the serialization key for an existing row. If the pair is absent, the transaction must create it with `INSERT ... ON CONFLICT DO NOTHING`, then lock and reread it before creating any allocation (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:198,206`).
- Candidate active lookup index is on the allocation’s `(warehouse_id,variant_id,...)` columns with a predicate for positive remaining and active statuses. Exact physical columns and whether an expiry predicate belongs there are **blocked** by the deadline-source conflict and require DBA query-plan review.
- Candidate allocation uniqueness: `UNIQUE(reservation_id,order_item_id,warehouse_id)` to prevent duplicate lines unless approved reallocation is introduced. This is a **PROPOSED** design-plan option, not an accepted business rule (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:198`).
- Row-local quantity CHECKs protect counter arithmetic; balance availability is cross-row and must be checked under locks in the transaction plus reconciliation. No claim is made that existing constraints enforce Reservation.
- Historical Order/Seller/Warehouse/Variant/Balance FKs should be restrictive and scope-safe; exact composite FK targets and uniqueness must be approved before schema work. No cascade deletion of history is proposed.
- Soft delete is not proposed for counters or event history. Deletion/retention treatment is **PENDING** and cannot be inferred from inventory movement append-only behavior.

## 5. State machine and transition contract

Status words below describe Reservation allocation items as in `ORDER_CHECKOUT_SPEC.md:198,324–355`; they do not establish an aggregate `InventoryReservation.status` projection. “Same request replay” below means the same operation identity and payload only after an operation-key contract is approved; exact behavior for key reuse with a different payload remains Pending.

| Operation / transition | Trigger and preconditions | Balance / movement | Idempotency | Transaction, lock and retry |
|---|---|---|---|---|
| Create `none → payment_pending` | Checkout has accepted quote/consent, full selected line quantities are feasible, Seller/warehouse/product/variant eligibility is current. For each allocation, requested quantity fits `on_hand - active_remaining`. | `on_hand` unchanged; Reservation counters/event inserted. | Idempotent logical create; operation-key scope/hash Pending. A retry must not create duplicate allocations or ParentOrder. | Checkout transaction, same EntityManager. Claim first, then the full global order through sorted Balance pairs, then Reservation/Items, then events/outbox. Rollback removes order and hold together. |
| Confirm `payment_pending → confirmed` | Verified full payment success wins against expiry under ParentOrder/payment lock and DB time rule. | Counters and on-hand unchanged; append confirm event. The 15-minute payment deadline no longer releases this hold. | Provider event and state transition must be deduplicated. Exact provider event persistence/replay contract Pending. | Idempotency/event claim → ParentOrder/payment → seller child scope if needed → warehouse/catalog/product/variant → Balance → Reservation Item → event/outbox. Retry rereads terminal/current state and cannot extend/duplicate. |
| Extend | No approved extension behavior was found. Payment failure retries remain inside the same 15-minute deadline per spec. | No effect until a separate rule exists. | Key semantics Pending. | **PENDING; do not implement extension.** A payment retry does not imply Reservation TTL reset. |
| Expire `payment_pending → expired` / release remaining | Lock-free candidate discovery on `ParentOrder` (`payment_status IN ('pending','processing') AND payment_expires_at <= clock_timestamp()`). After locks, `clock_timestamp() >= payment_expires_at` (equality counts as expired) and Reservation still `payment_pending` (**H-04**). | `remaining → released`; on-hand unchanged; ReservationEvent, SellerOrder cancellation/refund/outbox as applicable. | One expiry operation per affected allocation; retries must be idempotent. Exact key derivation Pending (`D-02`). | Candidate discovery without locks; lock order **`ParentOrder → SellerOrder → Balance → Reservation`** (within §9 global order); balance before ReservationItem; rechecks with `clock_timestamp()`. Stale worker becomes no-op. Worker lease/retry/backoff/DLQ remain Pending (`D-06`). |
| Release/cancel | Buyer/admin/seller cancellation or seller timeout/reject releases only affected, not-yet-shipped remaining quantity. | `remaining -= q`, `released += q`; on-hand unchanged. Physical movement none; event and refund/outbox action atomically tied to order transition. | Duplicate identical transition does not release twice. Key scope/hash Pending. | ParentOrder/payment/refund as relevant → SellerProfile/SellerOrder/OrderItem → Warehouse/Category/Product/Variant → Balance → ReservationItem → event/outbox. Retry rechecks status and remaining. |
| Consume `confirmed/partially_settled` | Shipment dispatch consumes a known `q`; `q > 0` and `q <= remaining`. | `remaining -= q`, `consumed += q`, `on_hand -= q`; `sale_decrement` movement and ReservationEvent in same transaction. | Shipment/consume operation deduplicated. Exact key format Pending. | Order/shipment state first per global order; Balance before ReservationItem; re-read both; conditional update/CHECK. Duplicate replay cannot decrement on-hand twice. |
| SellerOrder cancellation / rejection | Seller rejects or reaches 30-minute response deadline; only its SellerOrder is cancelled under existing order spec. | Release that SellerOrder’s unconsumed `remaining`; no on-hand change; paid child amount begins refund workflow. | Seller action/deadline and release/refund operations each idempotent. | ParentOrder then applicable payment/refund, SellerProfile, SellerOrder/OrderItem, Warehouse…Balance→Reservation→event/outbox. One winner; other SellerOrders remain unchanged. |
| Refund transition | Refund started/completed does not itself restore or re-reserve physical stock. Cancellation before shipment releases remaining; post-dispatch accepted return restocks only after inspection. | Cancellation release: no movement. Accepted sellable return: on-hand plus `return_restock` after inspection, separate from old consumed allocation. | Refund and restock use distinct logical operation keys; exact scopes Pending. | Existing refund/order locks then the stock path; balance/event/movement atomic for restock. Refund provider call outside DB transaction. |

### 5.1 Mixed terminal state

The spec allows per-quantity partial consume and release, but says `released`, `expired`, `consumed` terminal allocations have `remaining=0` and `partially_settled` is active only when `remaining>0`. It does not fully define the terminal label when some quantity is consumed and the rest is released/expired. The V2 audit and implementation plan explicitly retain that mixed-terminal projection as TBD (`CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:50`; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:441`). **PENDING**: define aggregate/item projection without changing the already approved counter mechanics.

## 6. Availability, balance and ledger invariants

### 6.1 Active sum

Under the Balance row lock (for writers; read-paths take no locks as snapshots), compute the active sum via a centralized `ReservationService`/`Repository` (**O-11**) using a **pre-aggregated subquery/CTE or correlated scalar subquery** (never a naive `LEFT JOIN` before `SUM(on_hand_quantity)` that causes row multiplication / fan-out) with **`COALESCE(..., 0)`** (**M-01**). Use an exact integer/numeric aggregate and reject malformed or out-of-range values. The final calculation is:

```text
active_reserved = COALESCE(SUM(remaining_quantity for active allocation rows), 0)
available = on_hand_quantity - active_reserved
```

`available < 0` is an integrity failure: log as an integrity error and reject the operation; never return it as sellable stock. A new hold must fit in available; stock reduction must leave `new_on_hand >= active_reserved_after_any_atomic_transition`.

### 6.2 Transaction atomicity

- Hold: Order/Parent/children + allocation counters + ReservationEvent + checkout outbox work commit together or all rollback.
- Confirm: payment/order transition + Reservation status/event commit together.
- Release/expiry: order state + counter update + event + relevant child refund/outbox record commit together; balance unchanged.
- Consume: order/shipment state + balance decrease + movement + counter update + event commit together.
- If any movement/event or later required insert fails, the same transaction must rollback all preceding writes.
- No service may use a second DataSource connection inside the transaction. No network/provider call occurs while locks are held.

### 6.3 Reconciliation

After transactions, the test/operational reconciler should verify: for each balance pair, active sum does not exceed on-hand; each item satisfies the counter equation; movement sum reconciles to warehouse on-hand per existing ledger semantics; every counter transition has exactly one operation event; transfer out/in rows pair by `transfer_id`. Reservation hold/release events are not added to the physical movement sum. Reconciliation frequency/alert thresholds are **PENDING** SRE/Inventory approval.

## 7. Eight write-path integration matrix

The eight paths below are from `INVENTORY_RESERVATION_READINESS_AUDIT.md:§3`. “Required lock” begins at the first class relevant to that operation and preserves the existing global protocol.

| Write path | Reservation compatibility condition | Lock requirement | Risk without condition | Regression test | Pending / blocker |
|---|---|---|---|---|---|
| `InventoryService.adjustInventory()` — `inventory.service.ts:205–252` | Positive delta may add physical stock. Negative delta only if `after >= active_reserved` after reading the sum under Balance lock. Movement + balance remain atomic. | Idempotency → Warehouse → Category → Product → Variant → Balance → active reservation read/transition if any → Ledger. Same manager. | Current negative path only checks `after >= 0`; would undercut active holds. | Concurrent hold vs negative adjustment in both start orders; blocker PID proof; resulting available >= 0, one valid ledger row, no hold loss. | Reservation sum integration is **BLOCKER** for activation. |
| `InventoryService.transferInventory()` — `inventory.service.ts:264–334` | Source transfer-out limited to `source_on_hand - source_active_reserved`; destination transfer-in raises on-hand without moving existing holds. Both balances and paired movements atomic. | Idempotency → sorted Warehouses → Category → Product → Variant → sorted Balance pairs → Reservation reads by pair → Ledger. | Current source check only compares on-hand; transfer can move a reserved unit. | Transfer-out vs hold; transfer-in vs hold. Assert both pair balances, active sums, movement pair and deadlock delta. | Destination inactive/receiving policy Pending; outgoing check blocker. |
| `InventoryService.migrateLegacyStock()` — `inventory.service.ts:350–495` | **O-02 design accepted; implementation pending:** `seller_profiles.inventory_cutover_completed BOOLEAN NOT NULL DEFAULT false`; existing sellers backfill `false`; set `true` only after an active primary Warehouse is verified and every legacy Variant is fully migrated, in the same atomic transaction. A partial migration never completes cutover. **O-04 design accepted; implementation pending:** `warehouses.is_primary BOOLEAN NOT NULL DEFAULT false`, partial unique `(seller_id) WHERE is_active=true AND is_primary=true`; existing Warehouse rows stay false and none is selected automatically. Existing seller primary selection is a separate verified, controlled operation. Primary swap uses `SellerProfile` lock + tx: check no active Reservation, set old `is_primary=false`, then new `is_primary=true`; active Reservation blocks swap/deactivation. Its integration PG test is deferred to the Reservation stage; the block rule remains. **O-06 design accepted; implementation pending:** create exactly one `is_primary=true, is_active=false` Warehouse atomically with a new seller profile; collect existing Warehouse fields `name`, `address`, `latitude`, `longitude`; activation only after data verification by the authorized Platform Administrator. Existing warehouse admin gate is `admin` + `warehouses.admin.manage`; no dedicated `platform_admin` role/permission exists. | Sorted opening idempotency keys → SellerProfile → Warehouse → sorted Category ancestors → sorted Product → sorted Variant → sorted Balance → Reservation check if future relevant → Ledger/source flip. | A future active Reservation plus cutover could duplicate/misattribute stock; current system has no such Reservation. | Cutover race with a real checkout/hold path after implementation; 0-variant empty migration; partial migration rejected; primary swap order & active-hold block; stale preview/replay; new seller Warehouse and authorization tests. | `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/MIGRATION/TEST: OPEN / PENDING`. DDL, migration/backfill/rollback and RBAC implementation are unbuilt; DBA/Platform review (`TECH-MIG`, `DBA-REV`) and `D-04` technical tests remain open. |
| `ProductsService.createProduct()` — `products.service.ts:56–83` | Post-cutover Variant is `warehouse`, `stock=0` (no balance row created). **`stock > 0` is rejected** (**O-03**; `stock=0` or omitted accepted). Stock enters via separate `WarehouseReceipt` (**O-10 / M-02**); `adjustInventory()` stays for discrepancies/manual adjustments. | Current SellerProfile → Category → Product → Variant insert; recheck cutover state after `SellerProfile` lock (**O-12**). | It explicitly writes `inventorySource:'legacy'`; no balance/movement. | Create after cutover with `stock > 0` (rejected), `stock=0`/omitted (`warehouse`, `stock=0`, no balance); quote/reserve fail-closed before cutover. | *Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda.* Error code (`400` vs `409`, `TECH-API`) and code/tests open. |
| `ProductsService.addVariant()` — `products.service.ts:87–105` | Same as create (**O-02**, **O-03**, **O-12**): reject `stock > 0` after cutover; `stock=0`/omitted creates `warehouse`, `stock=0` without balance row. | SellerProfile → Category → Product → Variant; recheck cutover after `SellerProfile` lock. | Writes legacy stock and no balance; future approved Product can expose untracked stock. | Add Variant after seller cutover; verify reject on `stock > 0`, `warehouse`/`stock=0` otherwise, no legacy fallback. | *Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda.* Code/tests and `TECH-API` open. |
| `ProductsService.updateVariantStock()` — `products.service.ts:141–145`, `167–192` | Allowed before cutover; rejected after cutover when `changes.stock !== undefined` (**O-07**). Warehouse source remains rejected. Non-stock updates pass. | Current SellerProfile → Category → Product → Variant. Never acquire Balance then come back to Variant. | Legacy absolute stock update is not ledgered and ignores holds; same-pair Reservation is impossible until source policy is resolved. | After cutover, update stock returns conflict/error and leaves balance/ledger unchanged; price/warehouse-code-only update passes. | *Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda.* `TECH-API` error code/deprecate plan and code/tests open. |
| `ProductsService.updateVariantOperations()` with stock — `products.service.ts:148–164`, `167–192` | Same stock condition as `updateVariantStock` (**O-07**); stock guard error rolls back the entire transaction (mixed `priceUzs + stock` cannot partially commit). `applyWarehouseStock()` is read-only. | Current SellerProfile → Category → Product → Variant. | Can modify legacy absolute stock; cannot be combined with Reservation hold for warehouse mode. | Mixed `priceUzs + stock` fails closed and rolls back `priceUzs`; stock-free updates pass. | *Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda.* `TECH-API` and code/tests open. |
| `ProductRevisionsService.approveRevision()` / `applySnapshot()` — `product-revisions.service.ts:125–155,256–457` | New Revision snapshots include `inventorySource`; a missing field in an old snapshot is never inferred (**O-05**). A new Variant with no source in a legacy snapshot is rejected with `409`; an existing-only legacy snapshot is accepted and uses the live Variant source. After cutover, a new Variant with **`stock > 0` is rejected (never normalized to `0`)** (**H-02**); pre-cutover staged revisions use approval-time cutover rules. Existing Variant apply preserves live stock/source. | `SellerProfile` lock and cutover recheck happen at **`approveRevision`** (not staging, **L-02**); SellerProfile → Category → Product → Revision/Variant fixed child order. | **Implemented:** approval re-reads cutover under the SellerProfile lock; a post-cutover new Variant is inserted as `inventory_source='warehouse'`, `stock=0`, without an inventory balance row. A nonzero-stock rejection leaves the transaction unapplied. | Unit suite: `67/67 PASS`; `npm.cmd run test:cart:pg`: `49/49 PASS`. PostgreSQL evidence is major version 17 only; minor version was not recorded. SellerProfile lock-wait test verifies post-lock cutover recheck. | **W-08/P2 implementation and test evidence complete.** Reservation ↔ Revision synchronization remains deferred to P7; Reservation activation is not covered or authorized by this evidence. |

**Lock order note:** `ProductsService` legacy paths skip Warehouse/Balance because they do not touch them; that is valid only while the target Variant is not Reservation-eligible. If a future path touches Reservation, it cannot lock Reservation first or obtain a later lock then return to Product/Variant. Existing global order remains unchanged.

## 8. Idempotency contract

### 8.1 Required operations

| Operation | Required property | Current status |
|---|---|---|
| Reservation create | One logical checkout/allocation set creates one hold. Same logical retry must replay the existing result; changed command under the same identity must not silently reuse a hold. | `UNIQUE(operation_key)` and item event key are described by spec; exact key scope, format, canonical request hash and conflict response are **PENDING**. |
| Expire | A retry or duplicate worker must not release remaining twice or cancel/refund twice. | Spec requires idempotent event and locked state recheck; key derivation and worker retry policy **PENDING**. |
| Release/cancel | Each logical quantity transition applies once; different cancellation payload cannot masquerade as replay. | Same; scope and partial-release idempotency **PENDING**. |
| Consume | A shipment operation decrements on-hand and remaining once. | Same; stable shipment/event identity mapping **PENDING**. |
| Payment callback | Duplicate provider event cannot confirm/release twice. Expiry winner prevents late success from reopening the order. | High-level spec rule **APPROVED**; provider’s event ID, signature, ordering, retry and reconciliation contract are **PENDING**. |
| Worker retry | Retry is DB-only for the state transition, rechecks current status/deadline under locks and produces no duplicate event. | Requirement **APPROVED**; attempts, backoff, lease, queue and dead-letter configuration **PENDING**. |

### 8.2 Lock acquisition

Any Reservation operation claim belongs to Idempotency, before order/inventory locks. Candidate table fields and uniqueness can follow `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:61`, but exact implementation is blocked by its own TBD and requires DBA review. Do not derive a key format in this contract. Unique-index conflict waiting is an implicit lock; duplicate recovery must not lock Inventory/Reservation first and then return to Idempotency.

## 9. Normative lock order and transaction boundaries

Use the existing order without modification:

> **Idempotency → Cart → CartItems → existing ParentOrder/payment/refund aggregates → SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox**

- Skip classes not used. For a new checkout, there is no existing ParentOrder to lock; Order rows are inserted after the earlier lock classes as specified.
- Discover IDs without locks; acquire all IDs within a class in deterministic ascending canonical UUID order. Warehouse IDs, Product IDs, Variant IDs, Balance `(warehouse_id,variant_id)` pairs and Reservation/ReservationItem IDs are all sorted within their class.
- For multi-seller/multi-warehouse work, lock each class across the entire command before advancing to the next class; do not complete one seller’s whole lock graph before another’s.
- Balance lock precedes active ReservationItem read/lock. Reservation must never be locked before ParentOrder or Balance in an order transition; no `SKIP LOCKED` on Reservation is permitted before ParentOrder/Balance per spec (`ORDER_CHECKOUT_SPEC.md:363–365`).
- Product/Variant writers that do not touch Reservation can stop at their current class. Future legacy stock resolution must prevent a legacy row from being used as a Reservation balance.
- FK validation, unique/partial index conflicts, `ON CONFLICT`, trigger and cascade effects are implicit locks. Existing `warehouse_inventories` pair unique index serializes missing-row insertion; movement unique idempotency key may wait. DBA must review the complete FK/index graph and verify no trigger acquires an earlier class.
- Balance mutation, applicable Reservation counters, immutable event rows, and physical movement rows must use one TypeORM transaction and the same EntityManager. Network/provider calls are outside transactions.

## 10. Fourteen deterministic PostgreSQL race scenarios

### Shared test protocol

Every race test uses a real isolated PostgreSQL connection and captures each session’s `pg_backend_pid()`. A named blocker transaction holds the actual target row with `FOR UPDATE`. The test starts the competing service operation and polls `pg_stat_activity` for `wait_event_type='Lock'`, then proves `pg_blocking_pids(waiter_pid)` contains the blocker PID. It asserts the operation has not settled before that wait is observed. Only then does it release the blocker.

No arbitrary sleep or bare `Promise.all()` counts as lock proof. Polling must be bounded and report backend/blocker IDs on timeout. Capture `pg_stat_database.deadlocks` before and after and require delta 0. After both operations, query Balance, all ReservationItem counters/statuses, relevant InventoryMovement and ReservationEvent rows, and check exact expected values.

Notation: `B` is starting on-hand; `R` is starting active reserved sum; `q` is this operation’s quantity. Tests choose integer fixtures that exercise the boundary (including exactly available and one over). “Ledger unchanged” means no physical movement for a hold/release; if stock moves, the exact expected physical movement is stated.

| # | Transaction A / Transaction B | Row expected to be locked and waiter | PostgreSQL proof | Expected final state and test assertion |
|---|---|---|---|---|
| 1. Parallel Reservation | A holds `qA`; B requests `qB` for same pair. | Both target same `warehouse_inventories` row; second contender waits on Balance. | Capture blocker/waiter PID and `pg_blocking_pids`; do not infer from completion order. | Balance remains `B`; active sum becomes at most `B`. If `qA+qB > B`, one succeeds and one conflicts. One event/allocation per successful key; no physical movement; deadlock delta 0. |
| 2. Reservation vs adjustment | A reserves `q`; B applies a negative delta `-d` to the same pair. Run both start orders. | Balance row is the serialization row; later operation waits there. | Explicit Balance blocker and actual blocked backend. | A committed first: adjustment succeeds only if `B-d >= R+q`, otherwise balance/ledger unchanged and 409. Adjustment first: later reservation uses reduced balance or conflicts. Final `active <= on_hand`; one movement only if adjustment committed; deadlock 0. |
| 3. Reservation vs transfer-out | A reserves source quantity; B transfers `q` from that source. Both orders. | Sorted Warehouse locks then source Balance; loser waits at the first shared row. | Observe the exact blocker PID on Warehouse or source Balance; report which one. | Transfer commits only if source remainder preserves all active reservations. If rejected, both balances and transfer ledger stay unchanged. If accepted: source `B-q`, destination `D+q`, reservation counters unchanged; paired out/in entries; deadlock 0. |
| 4. Reservation vs transfer-in | A reserves from destination; B transfers `q` into that destination. Both orders. | Destination Balance after ordered Warehouse/catalog locks. | Confirm real wait on destination Balance (or an earlier shared locked class). | Transfer-in raises destination to `B+q`, with one transfer pair. Reservation can consume only available stock visible after its lock/re-read; successful hold leaves on-hand unchanged and active sum <= `B+q`. Ledger has only transfer pair; deadlock 0. |
| 5. Reservation vs Variant stock update | A creates a warehouse-mode hold; B calls `updateVariantStock()` or `updateVariantOperations(stock)`. Also test Revision inserting a new Variant after cutover. | Existing Variant and/or Product row is shared by the real operations; if implementation locks it, the second operation waits at Product/Variant. A new Variant insert has no shared Variant row and may have no Variant-row wait. | Prove actual `pg_blocking_pids` on the shared existing Product/Variant row. Do not add an artificial lock solely to make new-row insertion look concurrent. | Existing warehouse Variant stock API conflicts and leaves Balance/ledger/Reservation unchanged. New revision Variant must not enter checkout as legacy stock; verify its source/eligibility result and absence of untracked allocation. For the new-row case, explicitly mark lock wait N/A if none is observed. Deadlock 0. |
| 6. Expiry vs payment success | A expiry worker attempts transition; B persists verified successful full payment. Run both orderings. | ParentOrder/payment aggregate is the first shared order lock; later transaction waits there. | PID proof on ParentOrder row and DB-time check after lock. | Exactly one wins. Payment winner: payment paid, Reservation confirmed and remains active; no expiry release. Expiry winner: order stays expired/cancelled, remaining released once, no reopen; late success reconciliation/refund event per spec. On-hand unchanged; physical ledger unchanged; deadlock 0. |
| 7. Expiry vs release | A expires all pending remaining; B cancellation/seller release requests `q`. | ParentOrder then Balance then ReservationItem; later operation waits on earliest common row. | PID/blocker proof; after release, stale operation must recheck status. | Total released never exceeds prior remaining; no double release. Balance unchanged; one logical release/expiry event per winning transition; no physical movement; SellerOrder/refund effect only if its transition wins; deadlock 0. |
| 8. Release vs consume | A releases unshipped `qA`; B consumes shipment `qB`. | ParentOrder/order child → Balance → ReservationItem; later transaction waits. | Observe real wait at earliest common ParentOrder or Balance/ReservationItem row. | Sum of consumed and released deltas never exceeds old remaining; physical on-hand decreases only by committed consume quantity; sale movement exists exactly once for that decrease; release event does not alter ledger; deadlock 0. |
| 9. Two parallel release requests | A and B submit identical release operation/key (then run different-payload reuse separately). | Existing ParentOrder/ReservationItem row lock and/or unique operation-event key conflict; loser waits. | Prove the real row or unique-index transaction wait with backend PIDs. | Identical replay returns same outcome and releases once. Different payload under same operation identity returns the approved conflict outcome once that rule is decided; until then this subtest is **blocked by Pending key contract**. Balance unchanged; one event; deadlock 0. |
| 10. Two parallel consume requests | A and B consume overlapping quantity from the same allocation. | Balance row and ReservationItem row; loser waits and rereads remaining. | PID proof at Balance or ReservationItem. | Combined consumed quantity <= original remaining. Physical balance decrements only by total committed consume; `sale_decrement` delta equals it; no duplicate event/movement; final counter equation holds; deadlock 0. |
| 11. Duplicate idempotency request | A claims create/transition operation identity; B submits the same key/hash (then different hash). | Idempotency claim unique key/row is the serialization point; second insert may wait on the first transaction. | Capture PIDs and `pg_blocking_pids`; verify waiter is blocked by the transaction owning the claim/index conflict. | First commit: same payload replays one result, no second allocation/event. First rollback: B can claim and execute once. Different hash must conflict without new stock change; exact status response blocked by Pending contract. Balance and ledger change at most once; deadlock 0. |
| 12. Reservation transaction rollback | A creates/updates Balance+Reservation+Event then a controlled event/ledger insert fails. B is not required. | **No genuine competing row-lock wait is required or expected.** Do not inject a fake blocker. | Verify transaction failure and rollback with committed-state queries; PID/wait fields N/A. | All writes in the failed transaction are absent or restored: Balance, allocation counters/status, ReservationEvent and any InventoryMovement. Existing unrelated rows remain. Deadlock counter unchanged. |
| 13. Stock reduction with several active reservations | A holds multiple active allocations for pair; B reduces stock below their aggregate. | B locks Balance and then reads all active remaining rows; concurrent hold must wait at Balance. | Hold Balance in A, start B, observe `pg_blocking_pids`; release and check aggregate recomputation. | If `B-d < R`, reduction rejects and no movement is inserted. If `B-d = R`, it may commit under the approved boundary; final available 0. Reservation counters unchanged; deadlock 0. |
| 14. Multi-Warehouse allocation and opposite transfer | A reserves an item split across warehouses; B transfers in the reverse direction, and a second run uses simultaneous opposite transfers. | Both transactions sort Warehouse IDs, then Product/Variant, then Balance pairs. Later transaction waits on first common sorted Warehouse/Balance, never locks in request direction. | Capture blocker PID on the real shared row and wait; compare deadlock counter. | Full selected quantity is allocated across warehouses or the all-or-nothing operation conflicts. Per-pair active sum <= on-hand; transfer pair is exact if transfer commits; no cross-seller balance; no duplicate hold; deadlock delta 0. |

Actual outcome for every row above is **NOT RUN**. These are acceptance expectations, not test results.

## 11. Pending decisions and blockers register

### 11.1 APPROVED rules carried forward (9)

| ID | Existing spec decision |
|---|---|
| A-01 | 15-minute pre-payment Reservation duration. |
| A-02 | Payment success confirms and preserves the Reservation. |
| A-03 | Payment/expiry winner and late-success behavior follow ParentOrder lock + DB deadline; no reopen. |
| A-04 | Active state predicate and four-counter equation. |
| A-05 | Full selected line quantity; warehouse split is allowed; no partial-line quantity consent. |
| A-06 | Shipment consume may apply a specified quantity `q` bounded by remaining. |
| A-07 | Cancellation/expiry release remaining quantity without changing on-hand. |
| A-08 | Physical InventoryMovement and separate append-only ReservationEvent roles. |
| A-09 | Balance lock, then active-sum re-read; reductions preserve `new_on_hand >= active_reserved`. |

### 11.2 PROPOSED technical choices (3)

| ID | Proposal | Review required |
|---|---|---|
| P-01 | One Reservation aggregate per SellerOrder, allocation rows per OrderItem × Warehouse. | Backend Architect + Checkout/Inventory owner; not final. |
| P-02 | Composite scope FKs bind each allocation to the same SellerOrder/OrderItem/seller and existing `(warehouse_id,variant_id)` Balance pair; use RESTRICT. | DBA/Platform + Checkout/Inventory owner. |
| P-03 | Active partial index candidate on allocation pair/status/remaining; zero balance row is inserted in ascending pair order before Reservation insert. | DBA query-plan and concurrency review. Exact expiry predicate is blocked by §12. |

### 11.3 PENDING decisions (8)

| ID | Decision still required | Required owner/evidence |
|---|---|---|
| D-01 | Mixed consumed + released/expired terminal status and aggregate projection when remaining reaches zero. | Checkout/Product owner; state truth table for each counter combination. |
| D-02 | Operation-key format, scope, canonical payload hash/version, same key/different payload response, and dedup retention. | Backend Architect + DBA; key examples and uniqueness matrix. |
| D-03 | Whether any pre-payment extension is permitted; absent approval, do not extend the 15-minute deadline. | Product/Payment owner; explicit decision. |
| D-04 | Warehouse deactivate, priority or address/location change while active Reservations exist. | Seller/Operations + Product/Checkout owner; transition and evidence. |
| D-05 | Exact ReservationEvent types/columns, actor/reason rules, history retention and deletion treatment. | Inventory/Finance audit owner + Privacy/Security if personal references are stored. |
| D-06 | Expiry worker queue, retry/backoff, lease, terminal failure/replay and alert settings. | SRE/Operations; runbook and bounded config contract. |
| D-07 | Provider-specific duplicate, late, out-of-order or ambiguous callback reconciliation; no provider behavior is assumed. | Payment Provider owner + Checkout owner; verified contract/sandbox vectors. |
| D-08 | Reallocation or a second Reservation for an OrderItem after a warehouse becomes unavailable; current proposed uniqueness assumes no silent reallocation. | Checkout/Operations; explicit allocation/requote/consent rule. |

Partial consume and partial release are not relabeled Pending as quantity mechanics because the spec defines their counters. D-01 covers the unresolved mixed terminal status only. Full-line partial reservation is not allowed by the current accepted quantity contract; warehouse splitting is allowed.

### 11.4 BLOCKERS (4)

| ID | Blocker | What is required to close it |
|---|---|---|
| B-01 | **Expiry source decision accepted; implementation pending:** `ParentOrder.payment_expires_at` is the single authoritative payment deadline; Reservation has no independent `expires_at` (**B-01 / O-08 / H-04**). *Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda.* | Formal `B-01-DR-001` signature, DBA/Platform review, and implementation of `ParentOrder.payment_expires_at` + partial index with PG tests. |
| B-02 | **Legacy source / cutover & stock-writer invariant (BLOCKER — implementation pending):** Business decisions `O-02…O-12`, `H-01…H-03`, `M-01`, `M-02`, `L-02` are accepted at business level. W-08/P2 implementation and its unit/PostgreSQL evidence are complete (§7); the remaining writer paths, migrations and Reservation tests are not complete. | Implement the remaining writer paths and migration work, `WarehouseReceipt`, Reservation active-sum invariant, and real-PG proof (E-10 gate). W-08/P2 completion does not close B-02. |
| B-03 | **Reservation scope/terminal/key and balance-row contract are not closed:** plan still marks mixed status, operation-key derivation and zero-balance-row guarantee TBD. | Close D-01/D-02/D-08; approve FK/unique/index/zero-balance strategy with DBA and Backend Architect. |
| B-04 | **PostgreSQL target/runtime gate is open:** spec leaves supported PostgreSQL major/minor TBD; current Cart runner’s PostgreSQL 17 image does not establish production compatibility. No Reservation race test has run because no implementation exists. | DBA/Platform records target version/config; isolated real-PG Reservation matrix passes with blocker PID proof and reconciliation before activation. |

### 11.5 Requested decision-topic disposition

The readiness audit’s requested topics are all accounted for below. “Approved” means the existing spec already settles that part; it is not a new decision in this document.

| Topic | Current disposition | Register link / boundary |
|---|---|---|
| Partial reservation | **APPROVED:** a selected OrderItem must reserve its full accepted quantity; splitting that quantity across warehouses is allowed. Less-than-line reservation is not approved. | §3.1; changing this requires a spec/consent decision. |
| Partial consume and partial release | **APPROVED mechanics:** each quantity is bounded by current remaining and updates the four counters; expiry releases all remaining. The terminal status after mixed consume plus release/expiry is **PENDING**. | D-01. |
| Expiry versus payment success | **APPROVED business winner rule:** serialized under the ParentOrder/payment lock and DB deadline; expiry winner cannot be reopened by late success. Provider event ordering/reconciliation details are **PENDING**. | A-03; D-07. |
| Operation key | **PENDING:** format, scope, hash/version, conflict response and retention. | D-02. |
| Warehouse deactivation/change with active holds | **PENDING:** define policy for deactivate, priority or location change. | D-04. |
| Reservation TTL/payment-pending period | **APPROVED duration:** 15 minutes before successful payment; confirmed holds continue. **BLOCKED storage/query source:** spec and plan conflict. Extension is not authorized. | A-01/A-02; B-01; D-03. |
| Expiry worker retry | **PENDING:** retry, lease, replay, terminal failure and alert contract. | D-06. |
| Physical ledger movement type | Existing spec assigns physical shipment consumption to `sale_decrement` and accepted sellable return to `return_restock`; Reservation hold/confirm/release do not create physical movements. No Reservation-only movement type is proposed. Any additional physical movement type needs a separate reviewed contract. | A-08; exact ReservationEvent schema/type remains D-05. |
| Legacy stock cutover / seller Warehouse lifecycle | **BUSINESS/TECHNICAL DESIGN ACCEPTED; IMPLEMENTATION/MIGRATION/TEST OPEN:** exact seller cutover flag/default/backfill and atomic full-migration rule (O-02); primary Warehouse column/index, false initial state for existing rows, controlled selection and swap order (O-04); one inactive primary Warehouse for each new seller, required existing Warehouse data fields, and authorized activation through the current admin warehouse permission path (O-06). Active Reservation blocks primary replacement; its PG test waits for the Reservation stage. No separate DBA/production approval is implied. | §7; B-02; implementation plan §9.2/§9.4/§9.6. |
| Reservation history/retention | **PENDING:** event details, actor/reason and history retention/deletion treatment. | D-05. |
| Warehouse allocation and Reservation integration | **PROPOSED:** allocation items bind OrderItem × Warehouse; whether/how reallocation or a second reservation is permitted remains **PENDING**. | P-01/P-02; D-08. |

## 12. Contradictions and unresolved source differences

1. **Deadline field/query decision (B-01):** `ParentOrder.payment_expires_at` is the single authoritative payment deadline; Reservation has no independent `expires_at` field or expiry index (*Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda*). This contract preserves the 15-minute window and race result; formal `B-01-DR-001` signature and DBA review remain open (`B-01-GOV`, `DBA-REV`).
2. **Mixed terminal projection:** spec gives counters and several item states; plan/V2 retains exact mixed consume/release terminal projection as TBD. Use the approved counters, leave status resolution Pending.
3. **Aggregate scope:** implementation plan proposes one aggregate per SellerOrder and one allocation per OrderItem × Warehouse; V2 audit explicitly lists this scope as proposed/TBD. This contract does not elevate it to Approved.
4. **Legacy stock source:** spec prohibits legacy checkout fallback and requires primary-Warehouse cutover, but current Product create/add and Revision approval can create legacy stock. This is an implementation gap, not permission to fall back.
5. **Historical retention:** Reservation event is specified as append-only, while retention duration and related privacy/account-erasure constraints are not settled. No retention duration is selected here.

## 13. Approval and test gates

Before schema/migration design can be frozen:

**O-02/O-04/O-06 designs are settled** as recorded in §7/§11.5; this does not close B-03/B-04, provide DBA approval, or establish runtime evidence.
1. Product/Checkout owner confirms the Reservation aggregate/item scope, mixed terminal state table and the no-partial-line rule’s exact API/error behavior.
2. Backend Architect approves every operation’s lock graph and transaction boundaries against the unchanged Global Lock Protocol.
3. DBA/Platform confirms target PostgreSQL and reviews FK/unique/partial-index, absent-balance pair insertion, query plans, implicit lock waits and migration/rollback plan.
4. Inventory/Product owner closes the post-cutover legacy stock path across all eight write entries.
5. Payment owner supplies callback/reconciliation evidence; SRE supplies expiry worker retry/lease/replay/alert contract; Finance/Inventory audit owner confirms event and physical ledger separation.
6. Build the deterministic PostgreSQL race matrix only after schema and service implementation is separately authorized. Expected tests are §10; definitions alone do not satisfy runtime acceptance.

No production migration, database access, Reservation activation or Checkout Phase B work is authorized by this document. The existing 15-minute business decision remains unchanged. Other TBDs remain Pending until their named owners provide evidence.

## 14. Readiness verdict

- Technical contract draft: **PROPOSED**, suitable for owner review only.
- Reservation schema/implementation: **BLOCKED** by B-01 through B-04 and the Pending decisions above.
- Checkout Phase B: **BLOCKED**. No code/schema/migration/test or production activation work has started.
