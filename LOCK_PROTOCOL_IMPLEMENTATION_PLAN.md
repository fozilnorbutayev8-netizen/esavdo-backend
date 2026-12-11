# Lock Protocol Implementation Plan

**Repository:** `C:\Projects\esavdo\backend`
**Mode:** Pre-Phase 1 read-only source audit, followed by a Phase 1 implementation status update.
**Normative references:** `ORDER_CHECKOUT_SPEC.md` §6.3, §8, §22–§26; `ORDER_CHECKOUT_SPEC_REVIEW.md`; `PROJECT_CONTEXT.md`.

> **Status update (2026-12-11):** The audit tables and deadlock interleaving below describe the pre-Phase 1 baseline, not the current writer acquisition order. Phase 1 implementation is now present in Cart, Product/catalog, category/attribute, revision/image, and Inventory/Warehouse paths. The source-level Cart/Product inversion was removed by lock ordering. The real PostgreSQL suite has not been verified in this environment because the runner could not find `docker.exe`; do not treat the code-level ordering as runtime-tested evidence.

## 1. Executive summary

The source tree has Cart, seller/product/catalog and warehouse/inventory writers, but no Order, Checkout, Reservation, or ReservationItem entity/service was found. Thus the ParentOrder/checkout/reservation lock paths in the normative specification are future work, not current behavior.

The pre-Phase 1 Cart and Product variant mutation paths had one **confirmed source-level deadlock cycle**: Cart locked Product and later attempted SellerProfile; `ProductsService` locked SellerProfile and then Product. Phase 1 changed Cart to lock CartItems before SellerProfile, then Category and Product; Product writers use SellerProfile → Category → Product → child. This removes that inversion in source. PostgreSQL runtime confirmation remains pending. Other historical observations below are scoped to the audit baseline; use the status update and §8 for current behavior.

The specification’s earlier core order omitted Category’s implicit FK lock during Product INSERT and some Product child/trigger locks. The approved correction is Category **before Product**, with Product child/Variant locks after Product. `ORDER_CHECKOUT_SPEC.md` §6.3 and §22.2 now adopt that corrected global order. This document records the current-code audit and implementation work still required; it does not change runtime behavior.

**Readiness:** Phase 1 source migration is implemented. Checkout remains unimplemented and must remain disabled until future order/reservation writers follow the protocol and applicable real PostgreSQL concurrency tests pass.

## 2. Scope, method, and current inventory

The source search covered `src/` TypeScript outside specs and migrations for transactions, `pessimistic_write`, `FOR UPDATE`, `FOR SHARE`, advisory locks, and relevant INSERT/UPDATE/DELETE/repository writes. Relevant migrations were read for FKs, unique indexes, and triggers. No `.env`, database connection, or runtime action was used.

**42 database mutation paths** were reviewed, counting each public Product variant update API separately and including the ProductImage expiry-cleanup helper. The separate `ProductImagesService.uploadContent()` object-storage write was also considered; it does not write a database row. Read-only list/detail paths were not counted as write paths.

No shared transaction/lock helper, QueryRunner-based application transaction, `FOR NO KEY UPDATE`, `SKIP LOCKED`, or application-level lock other than the Inventory transfer advisory lock was found in the scoped code. The source does use `dataSource.transaction(...)` in individual services. Order/reservation writers are absent.

## 3. Pre-Phase 1 audited lock graph (historical baseline)

The rows in this section describe source before Phase 1 and are retained to explain the original findings. They are not the current source order.

“Implicit” below means PostgreSQL row/index/FK locking caused by INSERT, UPDATE, DELETE, FK validation, or unique-index conflict handling; it is not an explicit service lock.

| Service and write path | Current acquisition order and transaction | Determinism / finding |
|---|---|---|
| `CartService.addItem()` — `src/modules/cart/cart.service.ts:99–135` | `dataSource.transaction`: create-if-missing Cart (`INSERT .. ON CONFLICT`), Cart `FOR UPDATE`, Product `FOR UPDATE`, then joined `FOR UPDATE OF variant, seller, category`, then existing CartItem `FOR UPDATE` or INSERT/UPDATE. | CartItem is reached after Product; Seller/Category/Variant are locked in one joined query, not in a documented per-table order. No multi-ID sort. This is one side of the confirmed cycle below. |
| `CartService.updateItem()` — `cart.service.ts:138–157` | Cart `FOR UPDATE` → CartItem `FOR UPDATE` → Product `FOR UPDATE` → joined Variant/Seller/Category `FOR UPDATE`; then CartItem UPDATE. | Backtracks from Product to Seller/Category. Single variant, no multi-ID sort. This is the other Cart path in the confirmed cycle. |
| `CartService.removeItem()` / `clearCart()` — `cart.service.ts:160–177` | Each uses a transaction and Cart `FOR UPDATE`, then DELETEs one/all CartItems (implicit row locks). | No Product/Seller/Warehouse lock. No reverse acquisition is visible in these methods. |
| `SellersService.applyForProfile()` — `src/modules/sellers/sellers.service.ts:27–80` | Read existing SellerProfile, then Repository `save()` for resubmission or insert. No explicit row lock; no multi-write transaction around read/decision/write. New profile’s user unique index arbitrates concurrent creation. | Resubmission can race on stale status/data; the unique index protects duplicate creation, not the read-then-update decision. |
| `SellerApplicationsService.approve()` / `reject()` — `src/modules/sellers/seller-applications.service.ts:66–135` | Each transaction begins with SellerProfile `pessimistic_write`; approve then reads Role and updates profile/inserts UserRole. | Same SellerProfile is serialized. No multi-profile ID set. Implicit User/Role FK and UserRole unique locks follow. |
| `InventoryService.createWarehouse()` — `src/modules/inventory/inventory.service.ts:36–44` | Transaction; SellerProfile is read/validated without a lock, then Warehouse INSERT takes an implicit SellerProfile FK key-share lock. | No explicit seller serialization. INSERT is single-row; FK/unique effects are implicit. |
| `updateSellerWarehouse()` — `inventory.service.ts:46–96` | Transaction; SellerProfile read without lock → Warehouse `FOR UPDATE` → Warehouse UPDATE. | Warehouse is one row. Seller state can change after the unlocked validation. |
| `adminUpdateWarehouse()` — `inventory.service.ts:121–128` | One UPDATE statement outside an explicit service transaction; PostgreSQL implicitly locks the target Warehouse row. | No SellerProfile/Product lock. It serializes with writers that lock/update that Warehouse. |
| `adjustInventory()` — `inventory.service.ts:199–252` | Transaction; SellerProfile read without lock → Warehouse `FOR UPDATE` → Product `FOR UPDATE` via `lockSellerVariant()` → Variant `FOR UPDATE` → insert-if-missing Balance then Balance `FOR UPDATE` → Balance UPDATE → InventoryMovement INSERT. | One warehouse/variant; no multi-ID sort. No reservation check exists in current source. The helper’s actual order is Warehouse → Product → Variant → Balance. |
| `transferInventory()` — `inventory.service.ts:257–337` | Transaction; SellerProfile read without lock → `pg_advisory_xact_lock(hashtextextended(key))` → source/destination Warehouse rows one at a time in sorted UUID order → Product → Variant → idempotency read → create missing balances in sorted warehouse order → Balance rows `ORDER BY warehouse_id FOR UPDATE` → paired updates and ledger inserts. | Warehouse and Balance pair order is deterministic; source/destination UPDATE statements occur in request direction after both balance rows are locked. Advisory lock is transaction-scoped and transfer-key scoped. No Reservation exists. |
| `migrateLegacyStock()` — `inventory.service.ts:343–500` | Transaction; initial seller validation read → SellerProfile `pessimistic_write` and locked-status recheck → one Warehouse `FOR UPDATE` → all seller Products `ORDER BY id FOR UPDATE` → selected/legacy Variants `ORDER BY id FOR UPDATE` → each target Balance `FOR UPDATE` in sorted variant order → movement insert/source flip. | Existing explicit ordering is deterministic for one seller/warehouse. There is no Category lock. It is the only Inventory writer that explicitly locks SellerProfile. |
| `ProductsService.createProduct()` — `src/products/products.service.ts:55–79` | Transaction; SellerProfile `pessimistic_write` → product-capacity count → Category active read without lock → Product INSERT → default Variant INSERT. FK/unique indexes add implicit locks. | Seller serializes seller product-limit writes; the Category read can become stale before Product INSERT. New rows have no existing IDs to sort. |
| `addVariant()` / `archiveVariant()` — `products.service.ts:82–120` | Transaction; SellerProfile `pessimistic_write` → Product `pessimistic_write` → count/read Variant rows → Variant INSERT or UPDATE (implicit row lock; archive’s preliminary Variant read is unlocked). | Per-product mutations serialize at Product. Variant collections/counts are not explicitly locked/sorted. |
| `updateWarehouseCode()`, `updateVariantPrice()`, `updateVariantStock()`, `updateVariantOperations()` — `products.service.ts:122–192` | Shared transaction helper: SellerProfile `pessimistic_write` → Product `pessimistic_write` → target Variant `pessimistic_write` → Variant UPDATE. `updateVariantOperations()` reads warehouse stock after the transaction commits. | One variant. This Seller → Product → Variant order is the opposing side of the Cart cycle. Warehouse-managed stock mutation is rejected. |
| `submitForReview()` — `products.service.ts:194–216` | Transaction; SellerProfile `pessimistic_write` → Product `pessimistic_write` → primary-image read and attribute validation reads → Product UPDATE. | No image row lock; Product-level lock serializes with image writers that also lock Product. |
| `ProductRevisionsService.create()` — `src/products/product-revisions.service.ts:32–80` | Transaction; SellerProfile `FOR UPDATE` → Product `FOR UPDATE` → pending-revision read → Category/Variant/attribute reads → ProductRevision INSERT. Partial unique index protects one pending revision. | Product is one row; variant snapshot list reads have no row locks/sort. Unique index is the final arbitration for duplicate pending rows. |
| `approveRevision()` / `rejectRevision()` — `product-revisions.service.ts:120–160` | Transaction; revision→Product ID discovery read → Product `FOR UPDATE` → ProductRevision `FOR UPDATE`; approve then locks same Product again, reads SellerProfile without lock, updates Product and multiple Variants/attributes. | The Product lock is acquired before SellerProfile is read; variant writes follow snapshot array order, not canonical ID order. Re-locking the already-held Product is redundant but not a separate lock acquisition. |
| `approveProduct()` / `rejectProduct()` / `suspendProduct()` — `product-revisions.service.ts:166–210` | Each transaction locks Product `FOR UPDATE`, validates/updates Product. Approval reads attribute values/config without row locks. | One Product; no SellerProfile or Category row lock. Category/attribute configuration may change concurrently with validation. |
| `ProductAttributeValuesService.save()` — `src/products/product-attribute-values.service.ts:47–72` | Transaction; owned Product `FOR UPDATE` → category-attribute/definition/option reads → attribute-value INSERT .. ON CONFLICT UPDATE. A DB trigger obtains `attribute_definitions FOR SHARE` for each value write. | Product lock is explicit; definition/option reads are not explicitly locked by service. Trigger lock is an additional implicit DB lock class. Input order determines multiple value upserts. |
| `ProductImagesService` DB paths — `src/products/product-images.service.ts:33–57,117–165,177–224,251–279,299–337` | Create intent, confirm, set-primary, update metadata/order, delete-mark, and expiry cleanup use transactions and Product `FOR UPDATE` before Image row locks/updates. Some `DELETE product_images` statements execute after transaction commit and storage calls. | Product row serializes same-product mutations. Multi-image updates/deletes rely on UPDATE order; expiry lock SELECT has no ORDER BY. Final image deletion is outside the Product-lock transaction. Object storage calls occur outside row-lock transactions. |
| `CategoriesService` — `src/products/categories/categories.service.ts:30–72,109–179` | Create/update are transactions but no explicit Category lock. Update reads category/ancestor chain, then Category save implicitly locks the updated row, then translation delete/insert. Archive/reactivate are single UPDATEs with implicit row lock. | Parent chain is not locked/revalidated under lock; concurrent reparent operations can validate against stale hierarchy. No canonical multi-category order. |
| `CategoryAttributesService.create/update/remove()` — `src/products/categories/category-attributes.service.ts:137–180` | Standalone INSERT .. ON CONFLICT, UPDATE, or DELETE against CategoryAttribute row; no explicit transaction spanning write + response read, no Category row lock. | Unique `(category_id,attribute_definition_id)` arbitrates duplicate create. Config changes can race product validation. |

### 3.1 Read-only and absent paths

Cart reads, product listing/detail queries, inventory listings and seller profile reads do not lock rows. `ProductImagesService.uploadContent()` writes object storage, then performs reads; it is not a database write path. No Order, Checkout, Payment, Reservation or ReservationItem service/entity exists under `src/` in this checkout. No current checkout/reservation lock behavior can therefore be runtime-confirmed.

## 4. Locking mechanisms and database-implied locks

### Explicit mechanisms found

- **34 scoped service lock sites** using SQL `FOR UPDATE` or TypeORM `pessimistic_write`/`setLock('pessimistic_write')`: Cart (5), ProductsService (5), InventoryService (10: 9 SQL clauses plus one SellerProfile TypeORM lock), ProductRevisionsService (6), ProductImagesService (5), ProductAttributeValuesService (1 dynamic Product lock), SellerApplicationsService (2). The count is lock sites in application source, not runtime lock events.
- One `pg_advisory_xact_lock(hashtextextended(...))`, scoped to a transfer idempotency key (`InventoryService.transferInventory()`).
- One trigger-side `FOR SHARE` in `1796080000000-CreateProductAttributeValues.ts`, which protects `attribute_definitions.type/number_format` while validating a ProductAttributeValue write.
- No scoped `FOR NO KEY UPDATE`, `FOR KEY SHARE`, `SKIP LOCKED`, or other advisory lock call was found in application source. PostgreSQL still takes implicit FK key-share locks and tuple/index locks for writes.

### FK, unique index, and trigger effects

- Product INSERT references SellerProfile and Category; Variant INSERT references Product; CartItem INSERT references Cart and Variant; Warehouse INSERT references SellerProfile; WarehouseInventory INSERT references Warehouse and Variant; InventoryMovement INSERT references Warehouse, Variant, and actor User. FK checks take key-share locks on referenced rows. The target protocol should explicitly lock those parent rows earlier when the command also needs stronger locks on them.
- Unique constraints/indexes that can make a writer wait include: `UQ_carts_user_id`, `UQ_cart_items_cart_variant`, ProductVariant SKU and one-default indexes, `UQ_product_revisions_one_pending`, ProductImage checksum/object-key/one-primary indexes, SellerProfile user unique, CategoryAttribute pair unique, `UQ_warehouse_inventories_warehouse_variant`, and InventoryMovement idempotency key unique.
- `ON CONFLICT DO NOTHING/UPDATE` may wait on a concurrent unique-index transaction; it is not a replacement for the row lock order. Existing balance creation is one-row for adjustment, and sorted by warehouse for transfer.
- `TRG_inventory_movements_no_update_delete/no_truncate` rejects ledger mutation; it does not acquire another application row. `TRG_product_variants_identity_immutable` rejects hard delete/SKU change; it does not query another table. ProductRevision immutability trigger likewise validates fields without cross-row locks. ProductAttributeValue’s validation trigger is the notable cross-table `FOR SHARE` lock.
- Relevant FKs mostly use `ON DELETE RESTRICT`; Cart→CartItem uses `CASCADE`, but current cart commands delete CartItems directly and do not delete Cart. No source hard-delete path for Product/Variant was found. Cascades are therefore not a current multi-table lock cycle, but future deletion jobs must be included in the lock graph.
- InventoryMovement’s actor FK can key-share-lock User late in a stock transaction. No current source path was found that locks User and then waits for Warehouse/Balance; preserve that property or add User to an approved global order if such a writer is introduced.

## 5. Pre-Phase 1 deadlock cycle analysis

### Confirmed pre-Phase 1 cycle: Cart mutation ↔ Product variant mutation

The cycle below was confirmed from the pre-Phase 1 source interleaving. Current code removes it: Cart and Product writers both acquire SellerProfile before Category/Product; CartItem is acquired before the Cart writer requests SellerProfile. The PostgreSQL concurrency outcome remains unverified here.

The source supports this exact interleaving:

1. T1 `CartService.updateItem()` (or `addItem()`) locks its Cart and then Product row P (`lockVariant()` query at `cart.service.ts:205–216`).
2. T2 `ProductsService.updateOperationalVariant()` locks SellerProfile S (`getWritableSeller()`, `products.service.ts:348–358`).
3. T1 continues to `lockVariant()` and attempts `FOR UPDATE OF variant, seller, category`; it waits for S held by T2 (`cart.service.ts:226–233`).
4. T2 calls `getOperationallyEditableProduct()` and attempts `pessimistic_write` on P (`products.service.ts:363–370`); it waits for T1.
5. T1 waits for S while T2 waits for P: PostgreSQL detects a deadlock and aborts one transaction (normally SQLSTATE `40P01`).

This is a **confirmed code-level cycle**, not a claim that it was reproduced in a runtime test. `addItem()` has a different CartItem acquisition position but the same Product→Seller inversion. `updateVariantPrice`, `updateVariantStock`, `updateWarehouseCode`, and `updateVariantOperations` all share the ProductService side of the cycle.

### Potential cycles / races, not confirmed deadlocks

- **Cart’s joined row-lock query:** locking Variant, Seller, and Category in one joined statement does not declare a stable table-by-table order. This increases uncertainty when another writer locks those rows separately. Split the acquisition by lock class and sort IDs.
- **Category/product FK order:** the earlier draft placed Category after Product/Variant, but the approved normative order now locks Category first. Product INSERT’s FK still has an implicit Category key-share check; the explicit earlier lock accounts for it and allows active-category revalidation. No separate confirmed Category/Product deadlock was found.
- **Inventory adjustment/transfer versus checkout:** no Checkout exists. Current adjustment/transfer start with unlocked SellerProfile reads and lock Warehouse→Product→Variant→Balance. If a future checkout uses Seller→Warehouse→Category→Product, it must wait before holding any later shared resource; all stock writers need the same Seller/Warehouse order before reservation integration. No checkout deadlock can be called current or reproduced.
- **Legacy migration versus product create/add:** current legacy migration locks Seller→Warehouse→Products→Variants; ProductsService create/add locks Seller→Product (and Variant on add). Same-seller operations serialize first on Seller, so the current paths have no reverse-order cycle. Keep the Seller first rule and deterministic product/variant sort.
- **Product revision approval:** it locks Product→Revision and then updates Variant rows; it does not lock SellerProfile after the Product (the later seller lookup is read-only). If future code adds Seller locking, it must discover seller by an unlocked read and lock Seller before Product; do not add a late Seller lock after Product.
- **Category reparenting:** `updateCategory()` checks ancestry before its implicit target-row update lock. Parallel updates may create a stale cycle validation or hierarchy race; no explicit deadlock cycle is present because the service does not lock ancestor Product rows.
- **Seller resubmission:** `applyForProfile()` can save a stale SellerProfile without explicit lock. Approval/rejection paths do explicitly lock the profile, so an eventual row write waits, but the initial read/status decision is not serialized.
- **ProductImage deletion/expiry:** row deletion occurs after the Product-lock transaction and object-storage operation. No deadlock cycle was found, but the mark/delete workflow is not atomic with the Product row lock.

## 6. Approved protocol and Phase 1 source status

### Phase 1 paths now following the target

- **ProductsService:** create, direct/operational updates, review submission and Variant mutations now take SellerProfile → Category ancestor → Product → Variant as needed.
- **CartService:** add/update/remove/clear acquire Cart then CartItems first. Add/update then acquire SellerProfile → Category ancestor → Product → Variant; the old Product-before-Seller cycle is removed.
- **Categories and attributes:** category create/reparent/active changes and CategoryAttribute writes acquire affected Category ancestor rows in sorted order. Product attribute writes use SellerProfile → Category → Product and revalidate ownership/category.
- **Product revision/image paths:** discover seller/category, lock SellerProfile → Category → Product, then revision/image/attribute child rows.
- **InventoryService:** adjustment uses idempotency advisory claim → Warehouse → Category → Product → Variant → Balance → Movement. Transfer uses advisory claim → sorted Warehouses → Category → Product → Variant → sorted balances → paired movements. These operations do not lock SellerProfile because the status/ownership check is read-only; that class is skipped. Legacy cutover locks deterministic opening keys → SellerProfile → Warehouse → sorted Category/Product/Variant/Balance → opening movement/source update.
- **Checkout/Order/Reservation:** future hierarchy remains Idempotency → Cart → CartItems → existing order aggregates → SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product/children → Balance → Reservation → Ledger/Outbox. These writers do not yet exist.

### Approved global order and why Category precedes Product

The approved sequence is `Idempotency → Cart → CartItems → existing Order aggregates → SellerProfile → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox`. Product creation writes `products.category_id` before its default Variant; FK validation for Product INSERT implicitly takes a Category key-share lock. Explicit Category-before-Product locking accounts for that acquisition and lets active Category state be revalidated under lock.

**Normative order (adopted by the specification):**

1. Idempotency/event claim (including transfer advisory key; stable scope and key).
2. Cart row, then CartItem rows, each ID ascending.
3. Existing order aggregate locks, when applicable: ParentOrder → PaymentAttempt/Refund aggregates → SellerProfile IDs → SellerOrder IDs → OrderItem IDs, each ID ascending. A new checkout has no existing ParentOrder to lock.
4. SellerProfile IDs ascending for commands not already covered in step 3.
5. Warehouse IDs ascending.
6. Category IDs ascending, including the relevant parent/ancestor set if category activity/configuration is part of the decision; CategoryAttribute rows follow their Category and are sorted by `(category_id, attribute_definition_id)` when explicitly locked.
7. Product IDs ascending.
8. Product child rows in fixed order: ProductRevision → ProductVariant → ProductImage → ProductAttributeValue → other predeclared child-table order, each ID ascending and after owning Product.
9. WarehouseInventory pairs `(warehouse_id, variant_id)` ascending. Create missing balance rows in the same order, then re-read/lock.
10. InventoryReservation rows, then ReservationItem IDs ascending; counter changes and append-only event inserts occur in the same transaction.
11. Ledger, outbox, and other new write rows; external provider/storage/network calls only after commit.

Every class may be skipped if unused, but a transaction may not acquire an earlier class after a later one. All multi-row IDs are deduplicated and sorted globally, not sorted separately within seller loops. `ORDER BY ... FOR UPDATE` must be used only for one lock class at a time; do not depend on planner order in joined `FOR UPDATE OF ...` queries.

**Implementation status:** Phase 1 source writer migration is present. The integration matrix is maintained below and in `test/cart.pg-integration-spec.ts`; this environment could not run it because Docker CLI was unavailable. Checkout/reservation test cases in §7 remain future acceptance criteria.

## 7. PostgreSQL concurrency test matrix

All scenarios require real PostgreSQL with at least two independent connections/transactions. Use barriers to arrange the first lock, then poll `pg_stat_activity`/`pg_blocking_pids(pid)` to prove the expected blocker relationship. Bound waits with `lock_timeout`/test timeout and print blocker PID, blocked PID, wait event, and query on timeout. Assert no SQLSTATE `40P01`, no unhandled promise, and always release/rollback both transactions. Do not use mocks to claim row-lock behavior.

| Scenario and initial state | Concurrent transactions / expected lock sequence | Expected result and assertions |
|---|---|---|
| **1. Cart update vs Product update.** Approved seller S; approved Product P; legacy Variant V; buyer Cart C has V. | T1 follows Cart→CartItem→SellerProfile→Category→Product→Variant. T2 follows SellerProfile→Category (if needed)→Product→Variant. If T2 gets S first, T1 waits at S while holding only C/CartItem; T1 has not locked P. | Both complete serially; neither gets `40P01`; quantity and price reflect one valid serial order. Confirm blocker PID is expected. This test should reproduce current inversion before fix and pass after migration. |
| **2. Cart update vs Variant update.** Same fixture; V has safe legacy stock and no active checkout reservation. | T1 Cart update uses Cart→CartItem→SellerProfile→Category→Product→Variant. T2 variant price/stock writer uses SellerProfile→Category if needed→Product→Variant. | Shared SellerProfile serializes before either transaction takes Product; no deadlock. Cart availability is revalidated afterward and invalid quantity fails atomically. |
| **3. Product creation vs Cart checkout.** S has an existing sellable product already in C; product capacity allows one more. | T1 checkout: claim→Cart→CartItems→(no existing order aggregate)→SellerProfile→Warehouse→Category→Product/children→Balance→Reservation. T2 createProduct: SellerProfile→Category→new Product→Variant. | No deadlock; SellerProfile is the common serialization point before Category/Product. Checkout sees only selected cart items. Checkout implementation remains future work. |
| **4. Inventory adjustment vs checkout.** S/W/V balance `on_hand=10`, no reservations; checkout requests 7 and adjustment requests `-4`. | T1 checkout: claim→Cart→CartItems→SellerProfile→Warehouse→Category→Product→Variant→Balance→Reservation. T2 adjustment: adjustment idempotency claim→Warehouse→Category→Product→Variant→Balance→Reservation. | If checkout locks first, adjustment waits then rejects `-4` because `on_hand - active_reserved` would be negative. If adjustment locks first, checkout sees on-hand 6 and fails. Assert one valid serial outcome and reconciliation. |
| **5. Inventory transfer vs checkout.** Source W1 stock 8, destination W2 stock 0; checkout and transfer compete for 6 units from W1. | T1 transfer: transfer idempotency claim→sorted W1/W2→Category→Product→Variant→sorted balances→Reservation. T2 checkout uses claim→Cart→CartItems→SellerProfile→W1→Category→Product→Variant→Balance→Reservation. | Shared Warehouse/Category/Product/Balance rows serialize in the same order; availability is re-read under Balance+Reservation locks. Check paired transfer entries and no oversell. |
| **6. Two concurrent adjustments for one balance.** W/V starts at 10; run two `-6` adjustments for a seller-owned warehouse. | Each uses adjustment idempotency claim→Warehouse→Category→Product→Variant→Balance→Ledger. The first holder proceeds; the second waits at the common Warehouse/Category/Product/Balance row sequence. | One `-6` succeeds and one conflicts; final on-hand is 4 and failed transaction leaves no movement. |
| **7. Two checkouts compete for one stock pool.** Two buyers/carts, same S/W/P/V, on-hand 5, each requests 4. | Each has distinct idempotency claim/cart, then shared S→W→Category→P→V→Balance→Reservation. | Exactly one checkout reserves 4; the other returns stale-stock conflict/quote refresh. `SUM(active remaining) ≤ on_hand`, no duplicate ParentOrder/payment-init event, and both transactions leave valid rows. Checkout/reservation code is future work. |
| **8. Multi-seller checkouts with overlapping lock sets.** Two carts contain sellers A/B in opposite input order; each seller has products under shared Category C and separate owned Warehouses. | T1 input order A,B; T2 B,A. Both canonicalize Seller IDs, Warehouse IDs, Category IDs, Product IDs, Variant IDs, Balance pairs before locking. | Both complete or one receives a domain stock conflict, never a deadlock. Assert observed lock order is canonical and each SellerOrder/warehouse allocation remains seller-scoped. Same Product/Warehouse cannot be shared across sellers under current FK ownership; use common Category plus overlapping lock classes and reversed request order to test the real overlap. |
| **9. Reservation expiry vs payment success.** One `payment_pending` ParentOrder with an unexpired/just-expiring ReservationItem and a provider success event. | Payment handler and expiry worker both claim event/idempotency then lock ParentOrder before Payment/Reservation/stock rows. Expiry discovers candidate without locking Reservation first. | Exactly one conditional transition wins. Before deadline success confirms; after expiry success cannot reopen and emits one idempotent refund/reconciliation event. The loser reads final state and creates no duplicate event. No Reservation-first `SKIP LOCKED`. |
| **10. Partial shipment vs reservation release.** Reservation 5; concurrently dispatch 2 and cancel/release 4 for the same SellerOrder/item. | Both lock ParentOrder→SellerOrder→OrderItem→Warehouse→Product→Variant→Balance→Reservation/ReservationItem. | First transition changes remaining; second re-reads under lock and either releases only valid remaining quantity per approved API semantics or conflicts atomically. Assert `reserved=remaining+consumed+released`, all counters nonnegative, on-hand decrement only for dispatched quantity, one event per operation key, and movement ledger matches balance. |

## 8. Phase 1 implementation mapping and future work

### Implemented source paths

| Path | Current implementation |
|---|---|
| Cart | `src/modules/cart/cart.service.ts`: Cart → sorted CartItems → SellerProfile → Category ancestors → Product → Variant. Remove/clear lock CartItems before deleting. |
| Product/catalog | `src/products/products.service.ts`: SellerProfile → Category ancestors → Product → Variant. Product creation, operational/direct edits and review submission revalidate the discovered category after locking. |
| Category/attributes | `src/products/categories/categories.service.ts`, `category-attributes.service.ts`, `category-locking.ts`: discover ancestor chain, lock deduplicated IDs ascending, re-discover to reject concurrent reparenting; attribute configuration writes use the same Category locks. |
| Product child writers | `product-attribute-values.service.ts`, `product-revisions.service.ts`, `product-images.service.ts`: seller/category/product are acquired before their attribute, revision or image rows; variant/value child IDs are sorted where written as a set. Attribute validation reads definitions/options in sorted order. |
| Inventory/Warehouse | `src/modules/inventory/inventory.service.ts`: adjustment idempotency → Warehouse → Category → Product → Variant → Balance → Movement; transfer advisory idempotency → sorted Warehouses → Category → Product → Variant → sorted balances → paired movements. Legacy cutover locks sorted deterministic opening keys, then SellerProfile → Warehouse → sorted Category/Product/Variant/Balance. Read-only seller validation does not acquire a SellerProfile row lock, so that class is skipped by adjustment/transfer. |
| PostgreSQL coverage/setup | `test/cart.pg-integration-spec.ts`, `test/cart-test-data-source.ts`: real-PG concurrency cases and ordered migration constructors are configured. Runner execution still requires Docker/PostgreSQL; no runtime pass is inferred from source or build. |

The original audit inventory above remains a pre-Phase 1 baseline. The current source-level confirmed Cart/Product inversion is removed by the new order; that conclusion is not a claim of a PostgreSQL runtime pass.

### Remaining scope

- Checkout, ParentOrder/payment/refund, SellerOrder/OrderItem, Reservation, expiry, shipment consume, and payout writers do not exist. Implement them with the normative global sequence and same transaction `EntityManager` before enabling checkout.
- Reservation counters/events must be integrated with adjustment, transfer, checkout, expiry, shipment and return-restock paths; current stock paths cannot enforce reservation availability until that domain exists.
- ProductImage storage cleanup still spans an external storage call and DB row lifecycle; recovery/retry remains a separate consistency concern.
- Admin attribute-definition/option writers and seller-profile status/limit writers must join the approved order if introduced; no lock should be added after Product/Warehouse and then return to an earlier class.
- Run the PostgreSQL matrix in §7 in an environment with the dedicated runner infrastructure. Current environment could not find `docker.exe`.

## 9. Safe implementation sequence

1. **Documentation/source gate:** approved Category-before-Product order is in spec §6.3/§22.2; Phase 1 writer mappings are in §8 here. Checkout/reservation flags remain off.
2. **Phase 1 implementation:** Cart, Product/Variant, Category/attribute/revision/image and Inventory/Warehouse source paths now follow the protocol as mapped in §8.
3. **Phase 1 PostgreSQL validation:** execute the real-PG scenarios for Cart/Product, Product creation, inventory adjustment/transfer, concurrent same-balance updates, and category/attribute configuration. This remains pending because the runner environment lacked `docker.exe`.
4. **Reservation schema/domain:** only after schema approval, add counters/events and integrate every stock writer atomically. Check DB constraints and rollback behavior.
5. **Checkout/Order:** implement idempotency claim and order aggregate locks, then quote/consent/allocation/reservation writes. Do not enable checkout before Phase 1 runtime tests and future checkout concurrency scenarios pass.
6. **Payment/expiry/shipment:** implement ParentOrder-first races, outbox workers and partial transition tests (future cases 7–10). Provider tests verify logical dedupe via stable provider key, not that an at-least-once worker never retries a request.
7. **Rollout gate:** review PostgreSQL plans/lock diagnostics, run the full applicable real-PG matrix under bounded timeouts, reconcile stock/ledger/reservation invariants, then separately approve feature flags. No production rollout is implied by this plan.

## 10. Risks and unresolved questions

- **Category/FK lock behavior:** Phase 1 locks relevant ancestor chains before Product and rechecks reparenting. FK/unique/trigger/cascade effects remain subject to review for any future writer/schema path.
- **Category attributes:** current Product attribute save and CategoryAttribute mutations share ancestor Category locks; definition/option reads and trigger locks are sorted. Future admin definition/option mutation APIs must join this order.
- **Seller row scope:** confirm which admin operations (approval, block/archive, product/variant limits) must serialize with checkout/inventory. No general seller-status admin writer was found beyond application approval/rejection in this source tree.
- **Implicit User lock:** InventoryMovement actor FK obtains an implicit User key-share lock after stock locks. No reverse User→stock lock path was found; preserve this or add a documented order if one is introduced.
- **Image storage:** image delete/expiry DB row deletion follows storage calls and occurs outside the Product-lock transaction. Define recovery/retry semantics separately; do not hold row locks during remote storage calls.
- **Isolation and retries:** current service transactions do not declare a common isolation/lock-timeout/retry policy. Choose bounded retry for `40P01`/`40001`, preserve idempotency, and never retry provider calls inside a DB transaction.
- **Reservations and checkout are absent:** reservation/checkout tests in the matrix are acceptance criteria for future implementation, not current behavior.
- **Runtime validation:** the source-level Cart/Product cycle was confirmed in the pre-Phase 1 audit and removed in code. No post-Phase 1 PostgreSQL lock schedule was observed because Docker CLI was unavailable; “resolved in source” is not “runtime passed.”

## 11. Exit criteria before checkout implementation

Checkout implementation may begin only after all of the following are true:

1. Normative spec contains one agreed lock order, including CartItem, existing ParentOrder/payment/refund aggregates, Category/FK locks, Product child rows, InventoryBalance and Reservation rows.
2. A reviewed lock map covers every current writer in §3 plus all new Order/Checkout/Payment/Reservation writers; no command acquires an earlier lock class after a later class.
3. Cart/Product confirmed deadlock path is removed by code order, not hidden by broad retries; the Phase 1 PostgreSQL concurrency test passes in the dedicated runner.
4. Seller status, Product/Variant, Category/ancestor, Warehouse, Balance, and reservation ownership/state are re-read under the required locks.
5. Multi-row seller/product/variant/category/warehouse/balance/reservation IDs are globally deduplicated and sorted; all transactional SQL uses the passed `EntityManager`.
6. Real PostgreSQL tests 1–10 pass with blocker PID evidence, bounded timeout diagnostics, rollback/cleanup, and no unhandled rejection. Tests assert reservation counters, on-hand, ledger continuity, paired transfer entries, idempotency/outbox uniqueness, and seller ownership.
7. Unique/FK/trigger behavior is covered for `ON CONFLICT`, Category/Product/Variant FKs, append-only InventoryMovement, ProductVariant identity, ProductRevision history, and ProductAttributeValue `FOR SHARE` validation.
8. Retry policy is bounded and idempotent; provider/storage calls occur outside locked transactions; no checkout feature flag is enabled before the matrix is green.

**Until these gates pass, the design is not runtime-ready and checkout/reservation must remain disabled.**
