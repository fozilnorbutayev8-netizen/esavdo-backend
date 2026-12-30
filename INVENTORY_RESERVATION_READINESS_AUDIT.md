# Inventory Reservation Readiness — тўлиқ ёзувчи йўллар аудити

**Сана:** 2026-12-21
**Ҳолат:** READ-ONLY repository audit
**Checkout Phase B:** **BLOCKED**

## 1. Қисқа хулоса

`src/` бўйича қидирувда **8 та бевосита stock-ёзувчи кириш йўли** топилди. Улар `warehouse_inventories.on_hand_quantity`ни бошқарадиган учта Inventory операцияси ва `product_variants.stock` ёки янги Variant’нинг бошланғич legacy stock’ини ёзадиган бешта Product/Revision операциясидан иборат.

Reservation entity, жадвали, service ёки worker ҳозирги source tree’да йўқ. Шунинг учун ҳозирги кодда `active_reserved_quantity` ҳисобланмайди. Бу мавжуд Reservation билан такрор сотиш исботланди дегани эмас; Reservation ишга туширилса, ҳозирги stock reduction йўллари банд миқдорни ҳимоя қилмаслиги сабаб **2 та бевосита oversell хавфи** пайдо бўлади: манфий `adjustInventory()` ва `transferInventory()`дан `transfer-out`.

Энг муҳим қўшимча топилма: `ProductRevisionsService.applySnapshot()` тасдиқланган Revision’га янги Variant қўшганда `inventory_source`ни INSERT’га бермайди. Entity ва migration’даги default `legacy`; шу боис legacy cutover’дан кейин ҳам янги, warehouse balance’да бўлмаган stock пайдо бўлиши мумкин. Checkout’да legacy fallback йўқ деган тасдиқланган қарор сабаб бу йўл Reservation интеграциясининг алоҳида қатъий gate’и бўлиши керак.

Ҳисоботда ҳозирги фактик код, ҳужжатдаги талаб, таклиф ва очиқ қарорлар алоҳида белгиланган. Ҳеч қандай code, test, entity, migration ёки DB амали бажарилмади.

## 2. Далил чегараси ва терминлар

- **Факт** — repository source, migration ёки мавжуд technical spec’да кўринган ҳолат.
- **Spec талаби** — `ORDER_CHECKOUT_SPEC.md` ёки implementation plan’даги келажак контракти; ҳозирги runtime хулқи эмас.
- **Таклиф** — кейинги тасдиқ ва implementation учун техник тавсия; қабул қилинган бизнес қарори эмас.
- **Pending** — spec’да жавоби белгиланмаган ёки implementation plan’да TBD деб қолдирилган қарор.

`warehouse_inventories` — warehouse mode учун on-hand баланс. `product_variants.stock` эса legacy mode’нинг алоҳида майдони. Бу аудит уларни бир хил манба деб ҳисобламайди.

## 3. Барча тўғридан-тўғри stock write path’лар

| № | Write path ва чақирув занжири | Нима ёзилади | Transaction / lock / idempotency | Reservation ҳолати |
|---|---|---|---|---|
| 1 | `InventoryService.adjustInventory()` — [`src/modules/inventory/inventory.service.ts:205–252`](src/modules/inventory/inventory.service.ts) → `lockWarehouse()` → `lockSellerVariant()` → `lockOrCreateBalance()` → `insertMovement()` | `quantityDelta > 0` бўлса on-hand ошади; манфий бўлса камаяди; `InventoryMovement` ёзилади. | Бир `DataSource.transaction()` ва унинг `manager`и. Advisory key `adjust:${idempotencyKey}` → Warehouse → Category ancestors → Product → Variant → balance `INSERT ... ON CONFLICT DO NOTHING` ва `FOR UPDATE` → balance update → ledger insert. Баланс pair битта бўлгани учун pair sort талаб қилинмайди. | **Мос эмас (келажак gate):** манфий delta фақат `after >= 0`ни текширади; active reservation суммаси ўқилмайди. Positive delta инвариантни бузмайди, лекин reservation’лар билан бир хил balance serialization транзакциясини сақлаши керак. |
| 2 | `InventoryService.transferInventory()` — [`inventory.service.ts:264–334`](src/modules/inventory/inventory.service.ts) → sorted `lockWarehouse()` → `lockSellerVariant()` → sorted balance locks → икки `insertMovement()` | Source balance камаяди, destination balance ошади; `transfer_out` ва `transfer_in` ledger’и ёзилади. | Бир transaction ва manager. `inventory-transfer:${key}` advisory lock → Warehouse UUID’лари sort → Category → Product → Variant → balance pair’лари `ORDER BY warehouse_id FOR UPDATE` → икки update ва икки ledger insert. | **Мос эмас (келажак gate):** source учун `on_hand >= transfer quantity` текширилади, аммо `on_hand - transfer quantity >= active_reserved` текширилмайди. Transfer-in балансни оширади, лекин келажак Reservation ҳам шу destination balance’ни lock/re-read қилиши шарт. |
| 3 | `InventoryService.migrateLegacyStock()` — [`inventory.service.ts:350–495`](src/modules/inventory/inventory.service.ts) → `previewLegacyStock()` натижаси бўйича тасдиқланган batch → cutover | Legacy `product_variants.stock`дан opening balance ва `opening_balance` movement яратади; `inventory_source`ни `warehouse`га ўтказади. | Бир transaction ва manager. `legacy-opening:<variantId>` advisory key’лари sort қилинади → SellerProfile `FOR UPDATE` → Warehouse → Category ancestors → Product IDs sort → Variant IDs sort/lock → balance lock → opening ledger → balance update → Variant source flip. Movement, balance ва source flip битта transaction’да. | **Reservation йўқлигида ишлайди.** Агар келажакда legacy Variant учун reservation пайдо бўлиши мумкин бўлса, cutover бу quantity’ни янги balance’га ўтказишдан олдин active hold’ларни аниқ reconciliation қилиши шарт. Тасдиқланган “legacy checkout fallback йўқ” қоидасига кўра, hold’ни legacy манбада бошлашга йўл қўйилмаслиги керак. |
| 4 | `ProductsService.createProduct()` — [`src/products/products.service.ts:56–83`](src/products/products.service.ts) → `ProductVariant` repository `save()` | Янги default Variant’га `stock: input.stock ?? 0`, `inventorySource: 'legacy'` ёзилади. | Бир transaction; SellerProfile → Category/ancestors → Product INSERT → Variant INSERT. Янги Variant учун DB FK/unique index implicit lock олади. Idempotency key йўқ. | **Warehouse Reservation билан мос эмас:** warehouse balance ёки ledger яратилмайди. Product `DRAFT`; кейин тасдиқланиши мумкин. Cutover’дан кейинги янги маҳсулот учун primary warehouse/stock route ҳали аниқ эмас. |
| 5 | `ProductsService.addVariant()` — [`products.service.ts:87–105`](src/products/products.service.ts) → `ProductVariant` repository `save()` | Янги Variant legacy `stock` билан киритилади. | Бир transaction; SellerProfile → Category → Product → count/read → Variant INSERT. Idempotency key йўқ. Product ҳозирча `DRAFT/REJECTED` бўлиши талаб қилинади. | **Warehouse Reservation билан мос эмас:** warehouse mode balance’га тегмайди ва default `legacy` қўяди. Cutover’dan кейин бу method қайси lifecycle’да янги Variant’ни checkout’га олиб кириши аниқланиши керак. |
| 6 | `ProductsService.updateVariantStock()` — [`products.service.ts:141–145`](src/products/products.service.ts) → `updateOperationalVariant()` | Legacy Variant’нинг абсолют `stock` қийматини янгилайди. | Бир transaction; SellerProfile → Category/ancestors → Product → Variant `pessimistic_write` → UPDATE. `inventory_source='warehouse'` бўлса рад этади. Idempotency key йўқ. | Warehouse mode учун ҳимояланган: Variant balance’га ўтган бўлса stock write рад этилади. Legacy mode учун reservation ҳисобламайди ва `InventoryMovement` ёзмайди. |
| 7 | `ProductsService.updateVariantOperations()` stock майдони билан — [`products.service.ts:148–164`](src/products/products.service.ts) → `updateOperationalVariant()` | Stock бериладиган request’да legacy Variant’нинг абсолют stock қиймати ўзгариши мумкин; price/code ҳам бирга келиши мумкин. | Stock ўзгариши ҳам 6-йўлдаги transaction ва locks’дан ўтади. `applyWarehouseStock()` transaction’дан кейин фақат read query; balance’га ёзмайди. | `updateVariantStock()` билан бир хил legacy хавфи. Warehouse source’да stock майдони рад этилади. Reservation-aware эмас. |
| 8 | `ProductRevisionsService.approveRevision()` → `applySnapshot()` — [`src/products/product-revisions.service.ts:124–154, 379–407`](src/products/product-revisions.service.ts) | Мавжуд Variant учун apply SQL `stock`ни ўзгартирмайди. Янги Variant INSERT’ида snapshot `stock` майдони ёзилади, аммо INSERT column list’да `inventory_source` йўқ. | Бир transaction; seller, Category, Product, revision, кейин snapshot child writes. Revision’даги Variant array тартибида SQL бажарилади. | **Юқори хавф:** entity’да `inventorySource` default `legacy` ([`product-variant.entity.ts:30–40`](src/products/product-variant.entity.ts)); migration ҳам `DEFAULT 'legacy'` қўяди ([`1796240000000-CreateWarehousesAndInventory.ts:14–18`](src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts)). Демак Revision орқали approved/suspended Product’га янги legacy Variant ва stock кириши мумкин. Warehouse balance/ledger яратилмайди. |

**Ҳисоб:** 8 та кириш йўлидан 2 таси warehouse on-hand’ни тўғридан-тўғри камайтира олади; 1 таси legacy→warehouse opening cutover; 5 таси legacy stock яратади ёки ўзгартиради. Reservation table/service ҳозир бўлмагани учун **8/8 йўлда Reservation интеграцияси йўқ ёки баҳоланмаган**. Бу жорий система reservation билан ишлаяпти дегани эмас.

### 3.1 Бошқа inventory’га таъсир қилувчи йўллар

| Йўл | Файл/метод | Таъсири ва баҳоси |
|---|---|---|
| Warehouse create/update | [`InventoryService.createWarehouse()` / `updateSellerWarehouse()` — `inventory.service.ts:37–96`](src/modules/inventory/inventory.service.ts) | Баланс ёзмайди. Warehouse FK билан яратилади; location/name/address ўзгариши кейинги allocation/routing’га таъсир қилиши мумкин. Active reservation билан address/location ўзгаришининг қоидаси белгиланмаган. |
| Warehouse active/priority | [`InventoryService.adminUpdateWarehouse()` — `inventory.service.ts:121–132`](src/modules/inventory/inventory.service.ts) | Warehouse row’ни lock қилиб `is_active`/priority’ни ўзгартиради, balance’га тегмайди. Stock availability query’лари inactive warehouse’ни ҳисобдан чиқаради; existing reservation’ни сақлаш, release қилиш ёки warehouse’ни deactivate қилишни тўхтатиш қоидаси очиқ. |
| Product category/status/Variant archive | [`ProductsService.archiveVariant()` — `products.service.ts:106–120`; `ProductRevisionsService.applySnapshot()` — `product-revisions.service.ts:379–388`; category services — `categories.service.ts:111–190`; seller review — `seller-applications.service.ts:66–150`] | On-hand’ни ўзгартирмайди, лекин eligibility/visibility’ни ўзгартиради. Reservation’ланган товарни archive/deactivate қилишда order’ни қандай сақлаш/бекор қилиш — lifecycle contract’да бўлиши керак. Category archive `setActive()` орқали Category ancestor lock олади. |
| Seller profile status | [`SellerApplicationsService.approve()` / `reject()` — `src/modules/sellers/seller-applications.service.ts:66–150`] | Approval state транзакция ва SellerProfile lock билан ўзгаради; балансга ёзмайди. Source’да умумий `seller_status` block/unblock writer’и топилмади; бу “ҳеч қаерда йўқ” деган кафолат эмас, қидирув доирасидаги натижа. Checkout spec мавжуд order/reservation’ларни seller блокланганда ўчирмасликни талаб қилади (`ORDER_CHECKOUT_SPEC.md:611`). |
| Read-only inventory/availability | `InventoryService.previewLegacyStock()`/`selectWarehouses()` (`inventory.service.ts:336–345, 497–518`), `ProductsService` public listing/detail (`products.service.ts:228–310, 425–440`), `CartService` reads (`cart.service.ts:74–80, 252–257, 343–349`) | Balance ёзмайди. Warehouse mode’да raw on-hand йиғиндисини кўради; Reservation subtraction ҳали йўқ. Бу фақат snapshot/candidate; checkout кейин balance lock остида revalidate қилиши керак. `selectWarehouses()` ҳам reservation-aware кафолат эмас. |
| Variant hard delete | [`ProductVariant` FK/entity ва migration `1796070000000-CreateProductsAndVariants.ts:62–76`] | `BEFORE UPDATE OR DELETE` trigger hard delete’ни рад этади; Inventory FK’лар ҳам `ON DELETE RESTRICT`. Ҳозирги service’ларда Variant hard-delete path топилмади. Archive — soft lifecycle field, stock write эмас. |
| Фон writer’лар | `src/` бўйича `@Cron`, worker/scheduler ва stock update хайллари | Reservation expiry worker ёки фон орқали on-hand writer топилмади. Хозирги cutover/adjustment/transfer service entry point’лар асосий database writers. |

## 4. Баланс ва ledger архитектураси

### Фактлар

- [`WarehouseInventory`](src/modules/inventory/warehouse-inventory.entity.ts) `warehouse_inventories`ни ифодалайди. `(warehouse_id, variant_id)` unique; `on_hand_quantity` integer, default 0 ва CHECK билан манфий қийматга йўл қўймайди. FK’лар Warehouse ва Variant’га `RESTRICT`.
- [`InventoryMovement`](src/modules/inventory/inventory-movement.entity.ts) `inventory_movements`ни ифодалайди. Movement type’лар: opening, receipt, sale decrement, restore, adjustment in/out, transfer in/out, return restock. `quantity_before + quantity_delta = quantity_after`, баланслар манфий эмас; `idempotency_key` unique, лекин nullable.
- [`1796240000000-CreateWarehousesAndInventory.ts`](src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts:41–90) InventoryMovement’га UPDATE/DELETE/TRUNCATE’ни рад этувчи append-only trigger’лар қўяди. Бу trigger’лар Reservation counter’ини текширмайди ва бошқа row/table’дан lock олмайди.
- Balance↔ledger cross-row тенглигини ҳар UPDATE’da DB constraint/trigger текширмайди. Adjustment/transfer/cutover кодлари баланс ва movement’ни бир transaction’да ёзади; cutover replay path ledger sum’ни balance билан солиштиради (`inventory.service.ts:460–474`).
- `warehouse_inventories`да Reservation counter ёки active reservation FK/index йўқ. `inventory_movements`да `reservation_hold`/`reservation_release` type йўқ; spec hold/release’ни on-hand ledger’га қўшмасдан алоҳида `InventoryReservationEvent` journal’да сақлашни айтади (`ORDER_CHECKOUT_SPEC.md:359`).
- Warehouse mode ва legacy mode алоҳида: `product_variants.inventory_source` allowlist/check билан; default `legacy`. Inventory adjustment/transfer `requireWarehouseInventoryMode()` орқали legacy Variant’ни қабул қилмайди (`inventory.service.ts:554–555`).

### Reservation инвариантлари — **spec талаби, жорий schema факти эмас**

`ORDER_CHECKOUT_SPEC.md:322–328, 344–359` қуйидаги моделни талаб қилади:

```text
available_quantity = on_hand_quantity - active_reserved_quantity
new_on_hand_quantity >= active_reserved_quantity
reserved_quantity = remaining_quantity + consumed_quantity + released_quantity
```

Spec бўйича active allocation: `remaining_quantity > 0` ва lifecycle `payment_pending`, `confirmed` ёки `partially_settled`. Hold, confirm, release, expiry on-hand’ни ўзгартирмайди. Shipment dispatch/consume физик on-hand’ни камайтирганда reservation counter ва InventoryMovement ҳамда ReservationEvent атомар ёзилади.

Техник таклиф: affected `(warehouse_id, variant_id)` balance lock’и ҳар бир reserve/consume/release/stock mutation учун умумий сериализация нуқтаси бўлсин. Balance lock’дан кейин active `remaining_quantity` агрегати қайта ўқилсин; lock’дан олдинги aggregation’ни authoritative деб қабул қилмаслик. Чекланган reserve `requested <= on_hand − active_reserved`; negative adjustment/transfer-out `new_on_hand >= active_reserved` бўлса ғана қабул қилиш. Бу мавжуд кодга киритилган эмас.

## 5. Transaction ва Global Lock Protocol

### 5.1 Жорий writer тартиби

Тасдиқланган global тартиб: **Idempotency → Cart → CartItems → existing ParentOrder/payment/refund aggregates → SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox** (`ORDER_CHECKOUT_SPEC.md:626–654`; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:327–343`). Жорий Inventory йўллари бу ерда керак бўлмаган class’ларни skip қилади.

- `adjustInventory()` ва `transferInventory()` transaction-scoped advisory idempotency claim’дан бошлайди; SellerProfile validation read-only, row lock олмайди; кейин Warehouse → Category/ancestors → Product → Variant → Balance → Movement. Category ancestors `lockCategoryAncestors()`да ID бўйича sort қилинади; `lockSellerVariant()` Product’ни кейин Variant’дан олдин lock қилади.
- Transfer source/destination Warehouse ID’лари sort қилинади; missing balance’лар ҳам шу тартибда INSERT қилинади, кейин balance query `ORDER BY warehouse_id FOR UPDATE` ишлатади. Манба/қабул қилувчи UPDATE ва икки ledger insert бир transaction’да.
- Legacy cutover’да opening advisory key’лар, Product IDs, Variant IDs ва balance lookup variant IDs детерминистик тартибда. SellerProfile explicit lock-той; source flip ҳам шу transaction’да.
- Stock legacy Product helper’лари SellerProfile → Category → Product → Variant тартибини ишлатади. Warehouse Inventory row’ларига мурожаат қилмайди.
- Revision apply Product/child даражасида ишлайди. Янги Variant insert’и Product lock остида бўлади, аммо `applySnapshot()` Variant list’ни snapshot input тартибида loop қилади (`product-revisions.service.ts:391–406`). Бир Product lock сабаб бир Product’нинг service writers’и аввал сериаллашади; шунга қарамай, глобал талаб бўйича бир нечта existing Variant ID lock/write тартибини canonical ascending қиладиган acceptance test ва implementation review зарур.

### 5.2 Implicit lock’лар

- `INSERT warehouse_inventories` FK орқали Warehouse ва Variant’да implicit key-share lock; `(warehouse_id,variant_id)` unique conflict’и concurrent `INSERT ... ON CONFLICT DO NOTHING`ни кутиши мумкин.
- Product/Variant INSERT FK ва Variant SKU/one-default unique indexes’ини текширади. `ProductVariant` delete’ини trigger рад этади; InventoryMovement insert Warehouse/Variant/User FK’лари ва `idempotency_key` unique index’ини текширади.
- `INSERT ... ON CONFLICT` ёки unique conflict row lock тартибини алмаштирмайди. Reserve учун аввал Balance pair row’лари create/lock қилиниб, кейин Reservation rows’га ўтиш керак.
- Product/Category/Seller lock class’ларига Stock writer’дан кейин қайтиб lock олиш мумкин эмас. Ledger actor User FK’си late key-share lock олади; User→Warehouse reverse path келажакда қўшилмаслиги керак.
- Ҳозир Reservation/Event table, FK, unique key, trigger ёки implicit lock йўқ; уларни migration ва index design вақтида DBA билан алоҳида кўриб чиқиш талаб қилинади.

### 5.3 Reservation билан эҳтимолий canonical transaction

Бу **тавсия**, ҳозирги код эмас:

1. Operation idempotency claim’ини олдин олиш.
2. Агар checkout/order state’и бўлса, Cart/CartItems ва ParentOrder/payment/refund агрегатларини spec тартибида lock қилиш.
3. SellerProfile → SellerOrder/OrderItem → Warehouse → Category ancestors → Product → Variant.
4. Барча Balance pair’ларни `(warehouse_id, variant_id)` ascending тартибида create/lock/re-read.
5. Balance lock’ларидан кейин active Reservation/ReservationItem’ларни ўқиш ёки lock қилиш; stale state’ни revalidate қилиш.
6. Balance, Reservation counter/event, InventoryMovement ва Outbox’га тегишли mutation’ларни бир transaction/`EntityManager`’да, глобал эцсийн class тартибида ёзиш.

Reservation transition’и ParentOrder/Payment/SellerOrder state’ни ўзгартирса, lookup/read-only discovery lock’sиз қилиниб, transaction ParentOrder’дан бошланади; Reservation row’ни Balance’дан олдин `SKIP LOCKED` билан claim қилишга spec рухсат бермайди (`ORDER_CHECKOUT_SPEC.md:363–367, 641–665`).

## 6. Race сценарийлари матрицаси

Қуйидаги “тўғри натижа”лар `ORDER_CHECKOUT_SPEC.md`даги дизайн талабларига таянади; уларнинг runtime implementation’и йўқ.

| # | Биринчи / иккинчи операция | Lock ва эҳтимолий нотўғри натижа | Кутиладиган натижа | Regression test |
|---|---|---|---|---|
| 1 | Икки параллел Reservation, бир Balance | Иккаласи lock’дан олдин бир хил on-hand ўқиса, иккаласи ҳам охирги миқдорни band қилиши мумкин. | Иккинчи transaction Balance lock’ни кутади, active remaining’ни қайта ҳисоблайди ва availability етмаса conflict олади. | Backend PID, `pg_blocking_pids()` билан waiter’ни тасдиқлаш; якунда `SUM(active remaining) <= on_hand`. |
| 2 | Reservation ↔ negative adjustment | Иккиси ҳам Balance lock’ида сериаллашиши керак; жорий adjustment active reservation’ни текширмайди. | Adjustment new on-hand active reserved’dan пастга тушса reject; reservation hold ҳам stale stock’га асосланмасин. | Ҳар икки start order; final balance, reserve sum, movement’ни текшириш. |
| 3 | Reservation ↔ transfer-out | Transfer source Balance’ни reserve билан бир қаторда lock қилиши керак; жорий transfer фақат source on-hand’ни текширади. | Transfer-out reserved stock’ни кўчирмасин; аввалги winner’га қараб transfer ёки reservation conflict бўлсин. | Source balance blocker; икки operation order; source/destination, reservation, икки ledger row. |
| 4 | Reservation ↔ transfer-in | Destination Balance ягона serialization нуқтаси; inbound transactionдан олдинги stock’ни available деб ҳисобламаслик керак. | Transfer-in commit’идан кейинги reserve янги on-hand’ни кўради; reserve аввал бўлса transfer-in balance lock’ни кутади. | Destination balance lock’ини ҳақиқатан кутиш; final sum invariant. |
| 5 | Reservation ↔ `updateVariantStock()` | Legacy stock йўли Warehouse Balance lock’ини олмайди. Warehouse source’да current code рад этади; legacy source’га Reservation бериш source split’ни бузади. | Legacy stock reservation source бўлмасин (spec’да legacy fallback йўқ); ёки барча stock write’лар бир warehouse balance model’га миграция қилиниши керак. | Cutover/Variant lock interleave; post-cutover stock endpoint reject; balance/legacy field unchanged. |
| 6 | Expiry ↔ payment success | Келажакда ParentOrder/payment state’и биринчи lock; ҳозир worker/webhook йўқ. | Spec: DB deadline ва ParentOrder lock бўйича битта ғолиб; payment ғолиб бўлса hold confirmed; expiry ғолиб бўлса late success order’ни очмайди, reconciliation/refund event. | Икки backend PID, ParentOrder blocker, DB clock; бир terminal state ва event. |
| 7 | Expiry ↔ release/cancel | ParentOrder/child → Balance → ReservationItem; no ordering ҳозир йўқ. | `remaining` бир марта release бўлади; иккинчи transition stale status ёки zero remaining’ни кўради. | Expiry ва cancel’ни ҳар икки тартибда; counter equation ва event unique. |
| 8 | Release ↔ consume | Бир Balance ва ReservationItem locks; expire/cancel release on-hand’га тегмайди, consume on-hand+counter’ни ўзгартиради. | Қайси амал lock’ни олса, қолган remaining’дан қонуний миқдор олади; `remaining >= 0`; consumed quantity учун on-hand бир марта камаяди. | Partial consume vs release; quantity totals ва `InventoryMovement`/ReservationEvent reconciliation. |
| 9 | Икки parallel release | Reservation operation key/state lock бўлмаса икки release бир quantity’ни санаши мумкин. | Бир transition қўлланади; такрорий бир хил key replay/no-op; different payload бўлса conflict — operation key contract тасдиғи керак. | Икки бир хил ва икки фарқли payload; бир event, counter equation. |
| 10 | Икки parallel consume | Битта remaining quantity’ни икки Shipment event consume қилиши мумкин. | ReservationItem ва Balance lock/re-read; ҳар consume `q <= remaining`, duplicate dispatch idempotent. | Бир хил item/quantity билан параллел consume; on-hand ва movement delta бир марта. |
| 11 | Такрорий Reservation idempotency key | Advisory/unique conflict ва recovery lock class’га қайтиши мумкин; exact key derivation pending. | Same operation/key/hash old result; different payload conflict; бір logical allocation. | Same key/same, same key/different payload, winner commit/rollback; no duplicate rows/events. |
| 12 | Reservation transaction rollback | Balance, allocation/counter, ReservationEvent ва ҳаракат ledger’и алоҳида connection’da бўлса қисман commit хавфи. | Бир manager/connection; error бўлса барча related writes rollback. Hold/release’da physical movement бўлмаслиги spec; consume’da balance+movement+counter+event атомик. | Event/ledger insert failure’ни атайлаб чиқариш; барча жадвалларни DB query билан текшириш. |
| 13 | Stock reduction ва бир нечта active Reservation | Balance locked, аммо барча active `remaining_quantity` йиғиндиси ҳисобланмаса reserved суммани парчалаб ўтиши мумкин. | Aggregate’ни Balance lock’dan кейин қайта ҳисоблаш; `new_on_hand >= sum(active remaining)` бўлмаса reject. | Бир balance’га камида икки active hold; adjustment/transfer-out boundary test. |
| 14 | Multi-warehouse allocation/transfer ва reservation | Warehouse/Balance lock’лари request order’да олинса opposite transfer ёки split allocation deadlock’и мумкин. | Барча Warehouse ID’лари, кейин Balance pair’лари canonical ascending; әр pair availability/re-read; all-or-nothing transaction. | A→B, B→A ва multi-warehouse holds бир вақтда; `deadlocks` delta 0, reconciliation exact. |

Race 6–7 учун ParentOrder semantics бир қисми spec’да белгилэгдән; 1–5, 8–14нинг Reservation билан runtime тасдиғи йўқ. Тест тўлиқ `Promise.all()` билан чекланмаслиги керак.

## 7. PostgreSQL concurrency test режаси

### 7.1 Мавжуд инфраструктура

- `package.json:26`да `test:cart:pg` Cart-номли runner’ни ишга туширади. `test/run-cart-pg-integration.mjs` ҳар run учун random project/container/volume номи ва ephemeral localhost port танлайди; Compose’да ягона `postgres:17` test service. Runner cleanup’дан олдин generated project resource set, container full ID/image/label, volume ва network identity’ларини текширади. Бу production PostgreSQL version’и PostgreSQL 17 дегани эмас.
- `test/cart.pg-integration-spec.ts`да ҳозир Inventory adjustment, transfer, opening cutover ва Product/Cart lock interleave сценарийлари бор. Масалан: lines 876–900, 1122–1196, 1225–1442, 1515–1640. Бу suite’да Reservation schema/service бўлмагани учун Reservation concurrency’ни текширмайди.
- Ҳозирги suite backend PID, `pg_stat_activity`, `pg_blocking_pids()` ва deadlock counter’дан deterministic lock-wait далили олади (`cart.pg-integration-spec.ts:228–297, 339–427, 1545–1578`). Бу Reservation tests учун reuse қилинадиган pattern; runner Inventory/Reservation-specific acceptance suite деб ҳисобланмайди.
- Жорий аудитда runner ишга туширилмади. Container, DB ёки SQL’га тегилмади. PostgreSQL production version/config ҳақида аудит бу ерда янги далил олжамади.

### 7.2 Келажакдаги test acceptance

Ҳар race test учун:

1. Алмаштириладиган target Balance/ParentOrder/ReservationItem ID ва blocker session backend PID’ини алоҳида `QueryRunner`да олиш.
2. Биринчи transactionда айнан target row’га `FOR UPDATE` hold қилиш.
3. Иккинчи service operation бошлангандан сўнг `pg_stat_activity.wait_event_type='Lock'` ва `pg_blocking_pids(waiter.pid)`да blocker PID борлигини polling орқали тасдиқлаш.
4. Waiter ишни эрта тугатмаганини текшириш; arbitrary sleep ёки `Promise.all()` ўзи deterministic proof эмас.
5. Blocker transaction’ни commit/rollback қилиш ва ҳар икки API натижасини текшириш.
6. Final balance, active reservation sum, counter equation, ledger sum ва event/idempotency row count’ни query қилиш; `pg_stat_database.deadlocks` delta `0` бўлиши.

Аввалги тестлар: **parallel Reservation**, Reservation↔negative adjustment, Reservation↔transfer-out, Reservation↔transfer-in, Variant legacy stock/cutover, expiry↔payment, expiry↔release, release↔consume, duplicate release/consume, idempotency replay/different hash, rollback/event failure, multi-active adjustment ва opposite multi-warehouse transfer. Ҳар икки start order камида stock writer race’ларида алоҳида текширилсин.

## 8. Бизнес қарорлар реестри

| Мавзу | Ҳолат ва repository evidence | Ким тасдиқлаши керак / ёпиш далили |
|---|---|---|
| Active Reservation ҳолатлари | **Spec-defined:** `payment_pending`, `confirmed`, `partially_settled` ва `remaining_quantity > 0` (`ORDER_CHECKOUT_SPEC.md:198, 322`). | Product/Checkout owner lifecycle contract’ни implementation acceptance’da тасдиқлайди; DBA predicate/index query’ни текширади. |
| 15 дақиқалик TTL ва бошланиш вақти | **Spec/plan-defined:** pre-payment reservation 15 дақиқа; implementation plan ParentOrder `payment_expires_at`ни DB time + 15 минута ягона source деб кўрсатади (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:184`). Бошқа expiry copy қўшилмаслиги керак. | Мавжуд қарор сақланади; implementation acceptance ва DB clock integration test. Бу аудит уни қайта танламайди. |
| Expiry вақтида payment success; expiry/payment race | **Spec-defined:** ParentOrder lock ва DB deadline билан битта ғолиб; late success order’ни қайта очмайди (`ORDER_CHECKOUT_SPEC.md:342, 416`). | Payment/Checkout owner; Provider owner кечиккан callback semantics’ни далиллайди; DB test result. |
| Partial consume | **Spec-defined:** dispatch quantity бўйича consume, `q <= remaining` (`ORDER_CHECKOUT_SPEC.md:338–355`). | Shipment owner ва Inventory owner’нинг transaction test’лари. |
| Partial release | **Spec-defined:** cancellation/rejection/expiry қолган миқдордан release қилади; status projection’нинг аралаш terminal ҳолатлари Implementation Plan §12 TBD. | Order/Inventory owner; конкрет transition truth table. |
| Reservation aggregate scope | **Pending:** implementation plan proposes one aggregate per SellerOrder and allocation per OrderItem × Warehouse, аммо exact mixed-terminal projection, operation key ва zero-balance row contract TBD (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:441`). | Backend owner + Product/Checkout owner; DBA composite FK/unique схемасига approval; тасдиқланган ERD/state table. |
| Payment pending / provider callback | 15 min ва late success’га умумий хулқ spec’да бор; provider-specific duplicate, ordering, retry/reconciliation contract маълум эмас. | Payment provider owner ва Checkout/Product; signed sandbox contract ёки аниқ webhook/reconciliation test vector. |
| Expiry worker retry/idempotency | Spec worker transaction ва idempotent transition талаб қилади, аммо operation-key derivation TBD. | Backend owner + SRE; approved key scope, retry/replay runbook ва duplicate-delivery test. |
| Ledger movement type | Spec hold/release/expire’ни алоҳида append-only `InventoryReservationEvent`да сақлашни, on-hand ledger’ни physical change учун қолдиришни айтади (`ORDER_CHECKOUT_SPEC.md:359`). Exact event enum/value history ҳали code’да йўқ. | Inventory/Finance (audit ownership) + DBA; event type allowlist ва reconciliation vectors. `inventory_movements`га reservation pseudo-movement қўшиш таклиф қилинмайди. |
| Reserved quantity’дан паст stock adjustment | **Spec-defined:** negative adjustment/transfer-out `new_on_hand >= active_reserved` шарт; бўлмаса reject (`ORDER_CHECKOUT_SPEC.md:328, 663`). | Product/Inventory owner acceptance; DBA’нинг balance-lock aggregation implementation review ва PG test. |
| Warehouse deactivate/location edit билан актив reservation | **Pending:** `adminUpdateWarehouse()` deactivation қилади; inactive warehouse availability listing’дан чиқади. Reservation бор бўлганда block, release, preserve ёки reallocate қилинишини source/spec аниқ ҳал қилмайди. | Seller/Operations ва Product owner; DBA/Platform lock/transaction review; аниқ transition ва acceptance scenario. |
| Cutover’дан кейин янги legacy Variant stock | **Source gap:** `createProduct`, `addVariant`, `updateVariantStock/updateVariantOperations` legacy stock билан ишлайди; revision approve INSERT ҳам `inventory_source`ни ўтказмайди. Spec legacy checkout fallback’ни тақиқлайди. | Product/Inventory owner ички контрактни белгилайди; таклиф этилади: checkout-eligible variant warehouse source бўлишини ва legacy write’дан кейин қайта cutover/onboarding талабини enforce қилиш. Бу таклиф approval эмас. DBA schema/trigger эҳтиёжини баҳолайди. |

Очиқ деб топилган қарорлар автоматик тасдиқланмайди. Айниқса, `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:441`даги TBD ва source’даги legacy Variant creation ўртасида implementation gate бор.

## 9. Техник тасдиқ ва evidence gate’лари

1. **DBA/Platform:** target PostgreSQL version’и, balance row serialization + active Reservation sum query plan, unique/partial index ва `ON CONFLICT` absent-row behavior, FK lock graph, migration transaction/rollback ва concurrency test topology.
2. **Backend/Product owner:** барча 8 stock entry path’нинг мақсадли behavior жадвали; cutover кейинги create/add/revision stock contract; absolute legacy stock update’нинг бекор қилиниши, source gate ёки бошқа расмий қарор.
3. **Checkout/Payment owner:** ParentOrder payment deadline, expiry-vs-payment winner, reservation link scope ва idempotency operation-key derivation.
4. **Seller/Operations owner:** active reservation бор warehouse’ни archive/deactivate/reconfigure хийхэд хулқ.
5. **Finance/Inventory audit owner:** ReservationEvent vs InventoryMovement чегараси ва reconciliation/ledger evidence.

Бу роллардан бир киши техник вазифаларни бирга кўтариши мумкин, лекин ҳар бир масъул доменнинг тасдиғи ёки талаб қилинган evidence алмаштирилмайди.

## 10. Тавсия этиладиган кейинги implementation босқичлари

1. **Contract gate (ҳозирча ҳужжат/тасдиқ):** §8 Pending’ларни ёпиш; 8 writer ва availability reads учун source-of-truth/state matrix тасдиқлаш. Checkout Phase B ҳали бошланмайди.
2. **DB design/review:** Reservation aggregate/item/event, composite FK/unique/check/index, key scope ва transaction boundary’ларни алоҳида DBA review’дан ўтказиш; additive migration design only.
3. **Reservation core (кейин алоҳида рухсат билан):** balance pair lock’идан кейин availability calculation, conditional counter transition, event write ва idempotency; external workflows/feature flag disabled.
4. **Stock writer convergence:** adjustment, transfer, cutover, Product/Variant create/update ва Revision insertion’ни Reservation invariant’га интеграция қилиш ёки reservation-eligible source’дан ташқарида ушлаш.
5. **Race suite:** мавжуд isolated runner’га Reservation schema/test setup қўшиш; 14 scenario, blocker PID proof, no-negative/no-oversell, exact balance/ledger/event reconciliation ва deadlock `0`.
6. **Expiry/payment integration:** фақат payment provider/domain approvals, callback semantics ва тестлари мавжуд бўлгандан кейин; implementation plan’даги 15-min deadline ва ParentOrder lock rule’ни сақлаш.

Ҳар бир босқич мустақил scope ва authorization талаб қилади. Ушбу аудит Phase B, schema migration, Reservation implementation ёки activation’га рухсат бермайди.

## 11. Якуний баҳолаш

- Бевосита stock write path: **8**.
- Reservation билан тўғридан-тўғри мослиги йўқ/баҳоланмаган: **8/8** (Reservation code мавжуд эмас).
- Warehouse on-hand’ни reservation sum’сиз камайтириши мумкин бўлган йўл: **2** (`adjustInventory()` negative delta; `transferInventory()` source/transfer-out).
- Legacy stock ёзиш/яратиш йўллари: **5** (Product create/add, икки stock update entry point, Revision approval’да янги Variant).
- Топилган энг жиддий reservation oversell хавфи: negative adjustment ёки transfer-out active remaining’дан паст on-hand қолдириши мумкин бўлади.
- Топилган энг муҳим lifecycle/source gap: Revision approval warehouse cutover’дан кейин legacy stock билан янги approved Variant кирита олади.
- Биринчи real-PG тестлар: parallel last-unit Reservation; Reservation ↔ adjustment (икки start order); Reservation ↔ transfer-out (икки order); cutover/Product Revision legacy path; duplicate operation; rollback/event failure.
- Очиқ қарорлар: §8даги Parent/SellerOrder scope, operation key, warehouse deactivation ва post-cutover legacy stock contract; provider retry/late callback деталлари.
- **Checkout Phase B: BLOCKED.** Reservation-aware writer acceptance, келтирилган DBA/Domain evidence ва ҳақиқий PostgreSQL race suite тасдиқланмаган.

## 12. Бажарилган иш ва чеклов

Фақат ушбу ҳисобот файли қўшилди. Source, test, entity, schema, migration, trigger ўзгармади. Test, build, database, SQL ёки Docker операцияси бажарилмади. Working tree’да аввалдан бор ўзгаришлар сақланди; reset/revert/stage/commit/push қилинмади.
