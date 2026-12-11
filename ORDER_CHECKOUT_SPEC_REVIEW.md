# eSavdo Order Checkout spetsifikatsiyasi — mustaqil qayta audit

**Ko‘rik sanasi:** 2026-12-11
**Ko‘rilgan hujjatlar:** `ORDER_CHECKOUT_SPEC.md` (yangilangan), avvalgi `ORDER_CHECKOUT_SPEC_REVIEW.md`, `PROJECT_CONTEXT.md`, hamda audit doirasidagi mavjud Cart/Product/Inventory source dalillari.
**Audit turi:** faqat hujjat va source o‘qish; runtime/schema tasdig‘i emas.

> **Keyingi holat:** Quyidagi audit topilmalari pre-Phase 1 source va o‘sha paytdagi hujjat holatini qayd etadi. Keyingi Phase 1 o‘zgarishlar Cart, Product/catalog, Category/attribute, Product revision/image va Inventory/Warehouse writer’larini target lock order’ga moslashtirdi. Cart/Product inversion’i source’da uzilgan; PostgreSQL concurrency runtime tasdig‘i hali mavjud emas. Hozirgi mapping `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md` §8 va `PROJECT_CONTEXT.md` §8.10’da.

## 1. Yakuniy xulosa

Spetsifikatsiya ParentOrder + seller-scoped SellerOrder modelini, checkout consent/idempotency’ni, multi-warehouse allocation’ni, reservation counter’larini, seller/buyer scope’ni va payment/outbox lifecycle’ni ancha aniq belgilaydi. Oldingi review’dagi H-01–H-10 hamda yakuniy auditdagi H-01–H-03 dizayn bo‘shliqlari matnda aniq talabga aylantirilgan yoki `TBD` feature gate bilan xavfsiz cheklangan. Ular nomini almashtirish bilan cheklanmagan: lock order, counter equation va parallel claim protocol’ining konkret qadam/testlari mavjud.

Yakuniy hukm: **READY AFTER REQUIRED FIXES**.

- **Spetsifikatsiya nuqtai nazaridan:** checkout/reservation contract’ini implementatsiya rejasiga aylantirish mumkin.
- **Amaldagi repository/runtime nuqtai nazaridan:** Checkout va reservation hali implementatsiya qilinmagan; Cart/Product/Inventory writer’lari Phase 1’da §22 target tartibiga moslashtirilgan. Source-level inversion bartaraf etilgan, ammo PostgreSQL concurrency runtime tasdig‘i yo‘q; checkout flag’ini yoqish yoki runtime readiness tasdiqlash mumkin emas.
- **TBD’lar:** komissiya base’i, promo funding, refund/delivery fee formulalari, tax/fiscal, payment/provider, delivery/routing, payout/compliance va privacy qarorlari tegishli feature’lar yoqilishidan oldin egasi tomonidan tasdiqlanishi kerak. Spetsifikatsiya bu qiymatlarni taxmin qilmaydi.

## 2. Scope va cheklovlar

Yangilangan `ORDER_CHECKOUT_SPEC.md`, oldingi review va `PROJECT_CONTEXT.md` taqqoslandi. Lock-order dalillari uchun tegishli Cart/Product/Inventory source qismlari o‘qildi. Hech qanday source code, entity, DTO, migration yoki test o‘zgartirilmadi; test/build/lint, database, migration, deploy yoki tashqi provider chaqirilmadi. Production readiness yoki PostgreSQL runtime xulqi tasdiqlanmadi.

## 3. Oldingi topilmalar holati

| Avvalgi topilma | Holat | Yangi spetsifikatsiyadagi yopilish dalili |
|---|---|---|
| Oldingi review H-01: lifecycle, muddat va commission qarama-qarshiligi | **Yopildi** | §0/§14/§15 checkout commission rate snapshot’ini va 30 daqiqalik dastlabki seller deadline’ni normativ qiladi; deadline overdue bo‘lsa buyer qo‘shimcha wait tanlashi, faqat uning muddati tugasa tegishli SellerOrder cancellation bo‘lishi aniq. Payment/refund order fulfillment’dan alohida. |
| Oldingi review H-02: reservation mavjud stock writer’lari bilan tutashmagan | **Reservation source integratsiyasi kelajak scope’da** | §8 counter equation’lari va §22 target lock sequence’ni belgilaydi. Phase 1 joriy adjustment/transfer/catalog writer’larini Category/Product/Balance order’iga ko‘chirdi; Reservation hali mavjud emas, shuning uchun reservation counter enforcement va stock writer integration’i Checkout/Reservation’dan oldingi gate bo‘lib qoladi. |
| Oldingi review H-03: provider/outbox/late webhook | **Yopildi** | §6, §10, §19, §22 va §24 checkout transaction’da payment intent/outbox yozilishini, provider call’ning commit’dan keyin bajarilishini, retry’larda stable provider idempotency key’ni, parallel checkout’da bitta payment-init event va provider tomondagi logical charge dedupe testini, callback/expiry ParentOrder lock’da race’ni hal qilishini hamda late success orderni qayta ochmasligini belgilaydi. |
| Oldingi review H-04: FK/UNIQUE/CHECK yetarli emas | **Yopildi** | §4.1 tarixiy `RESTRICT`/archive siyosati va seller/parent composite FK matritsasini beradi; §4.2 unique/check va cross-row lock/reconciliation talablarini nomlaydi. |
| Oldingi review H-05: warehouse/shipment allocation noaniq | **Yopildi, parametrlar gated** | §7 integer allocation, seller isolation, fee→ETA→shipment count→stable tie-break tartibi, final revalidation va `422` vs `503 ALLOCATION_LIMIT_REACHED` farqini belgilaydi. Search limits/ETA/provider aniq qiymatlari feature gate/TBD. |
| Oldingi review H-06: consent/idempotency formal emas | **Yopildi** | §6 quote hash/snapshot, explicit item consent, address revision va stale quote revalidation’ni belgilaydi; §4/§6/§22 `NOT NULL` key, buyer-scope unique claim, canonical hash, parallel conflict recovery va bitta outbox payment event talab qiladi. |
| Oldingi review H-07: money/commission/discount invariant’lari | **Safety gate bilan yopildi** | §5 pulni numeric/BigInt/string’da saqlaydi va deterministic discount remainder’ni belgilaydi. Commission/refund/tax/delivery qoidalari `TBD`; §28/§29 unresolved feature flag’larni o‘chirilgan holda qoldiradi. To‘liq payout/commission ishga tushirish hali ruxsat etilmaydi. |
| Oldingi review H-08: refund/return race va cap | **Safety gate bilan yopildi** | §11 refund cap, active refund attempt reserve, per-child refund/idempotency, inspection’dan oldin restock yo‘qligi va partial provider failure reconcile bo‘lishini belgilaydi. Refund reversal/fee/tax/formula’lar tasdiqlanmaguncha flag yopiq. |
| Oldingi review H-09: seller/buyer authorization | **Contract darajasida yopildi** | §20/§21 buyer/seller/courier/provider scope va service query scope’ni belgilaydi; admin/support/finance uchun alohida permission/action mapping hamda audit majburiy. Permission key’larning aniq ro‘yxati implementation owner tasdig‘ini kutadi. |
| Oldingi review H-10: legacy-to-warehouse cutover | **Yopildi** | §9 seller lock, primary warehouse, exact preview confirmation, to‘plam/miktor mismatch’da rollback, opening movement/source flip atomikligi va post-cutover variant siyosatini belgilaydi. |
| Yakuniy audit H-01: Cart/Product lock inversion | **Source migration bajarildi; PostgreSQL runtime testi ochiq** | §6.3 va §22.2 approved order’ni belgilaydi: Idempotency → Cart → CartItems → existing Order aggregates → SellerProfile → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox. Phase 1 Cart’ni Product’dan oldin SellerProfile/Category lock qiladigan qilib o‘zgartirdi. Eski source-level cycle uzilgan; real PostgreSQL concurrency testisiz runtime tasdig‘i yo‘q. |
| Yakuniy audit H-02: partial reservation quantity | **Yopildi** | §3.4/§4.2/§8 `reserved = remaining + consumed + released`, nonnegative counter/check, har transition delta’si va append-only `InventoryReservationEvent`ni bitta transaction’da talab qiladi; parallel partial shipment/cancel/expiry testlari ko‘rsatilgan. |
| Yakuniy audit H-03: parallel checkout idempotency | **Yopildi** | §3/§4/§6/§22 `CheckoutIdempotencyClaim`, buyer+key unique, server canonical hash, preallocated ParentOrder ID/deferred FK, conflict winner/loser recovery, same hash replay, different hash `409`, single payment outbox va testlarni belgilaydi. |

## 4. Qayta audit topilmalari

### CRITICAL

**Ochiq Critical topilma yo‘q.** Bu hujjat ko‘rigi; production runtime yoki deployed schema xavfsizligi tasdiqlanmagan.

### HIGH

**Ochiq High hujjat topilmasi yo‘q.** Yuqoridagi avvalgi High’lar normativ qoidaga yoki tegishli feature flag’ni bloklaydigan `TBD` gate’ga aylantirilgan.

### MEDIUM

#### M-01 — Phase 1 lock order PostgreSQL runtime’da hali tasdiqlanmagan

- **Bo‘lim/dalil:** `ORDER_CHECKOUT_SPEC.md` §22.2; source `src/modules/cart/cart.service.ts`, `src/products/products.service.ts`, `src/modules/inventory/inventory.service.ts`.
- **Ta’sir:** Phase 1 source lock tartibi target’ga mos; checkout/reservation code’lari hali yo‘q. Real PostgreSQL concurrency natijasi bo‘lmaguncha deadlock/stock invariants runtime’da tasdiqlanmagan.
- **Kerakli ish:** dedicated PostgreSQL runner’da Phase 1 writer juftliklarini va keyinchalik checkout/reservation scenariylarini bajarish. Joriy muhitda runner `docker.exe` topilmagani sabab testlar boshlanmadi.
- **Turi:** implementatsiya prerequisiti, yangi biznes qarori emas.

#### M-02 — Moliyaviy va provider `TBD`’lar tegishli feature’larni to‘sadi

- **Bo‘lim/dalil:** §5, §10–§14, §17–§18, §28–§30.
- **Ta’sir:** commission base, promo funding/stacking, refund rounding/reversal, delivery fee liability, tax/fiscal va provider partial-failure qoidalarisiz payout/refund/fiscal summalarini xavfsiz hisoblab bo‘lmaydi.
- **Kerakli ish:** har bir qaror uchun business/vendor/legal owner va rounding/test vectors tasdiqlansin; shu paytgacha tegishli flag’lar o‘chiq qolsin. Bu bandlar taxmin bilan to‘ldirilmasin.
- **Turi:** biznes/vendor/legal qarori.

#### M-03 — PostgreSQL versiyasi va permission matritsasining operatsion qiymatlari TBD

- **Bo‘lim/dalil:** §20–§22, §25–§30.
- **Ta’sir:** versiya pin qilinmasa `SKIP LOCKED`, partial/composite index, deferred FK va TypeORM transaction xulqi production target’da tasdiqlanmagan bo‘ladi. Admin/support/finance/courier uchun umumiy scope bor, lekin permission key/actor/action ro‘yxati hali owner tomonidan berilishi kerak.
- **Kerakli ish:** qo‘llab-quvvatlanadigan PostgreSQL major/minor va driver/TypeORM kombinatsiyasini pin qilish; permission/action matrix’ni seed/test contract’ga aylantirish.
- **Turi:** texnik deployment/config va access-control qarorlari.

### LOW

#### L-01 — Ba’zi non-checkout endpoint DTO/response’lari use-case darajasida qolgan

- **Bo‘lim/dalil:** §20 checkout quote/checkout uchun request/response va umumiy error model beradi; seller/courier/admin/refund/payout route’lari qisqaroq konseptual ro‘yxat.
- **Ta’sir:** controller/DTO implementatsiyasida API naming, pagination, request field va error payload tafovuti bo‘lishi mumkin.
- **Kerakli ish:** har endpoint uchun OpenAPI schema, pagination/error DTO va permission key’larni implementation foundation’da tasdiqlash. Bu multi-seller checkout modelining strukturaviy blocker’i emas.
- **Turi:** contract aniqligi.

## 5. Qolgan qarama-qarshiliklar va tekshirilmagan taxminlar

- Normative spec, implementation plan va project context approved global lock order’ni qayd qiladi. Phase 1 source migration bajarildi; real PostgreSQL lock testlari release gate bo‘lib qoladi.
- UZS, bitta to‘liq ParentOrder payment, checkout-time commission-rate snapshot’i va successful payment’dan keyingi 30 daqiqalik seller acceptance — tasdiqlangan qarorlar. Deadline’da faqat shu SellerOrder cancel qilinadi, reservation’i release qilinadi va refund boshlanadi.
- Commission base, delivery commission, tax, promo funding, refund/return cost, provider retry/partial failure, routing ETA/TTL, payout/KYC, fiscal legality, address PII lifecycle, PostgreSQL exact version va worker deployment topology hali **TBD**.
- `PROJECT_CONTEXT.md`dagi Orders/Payments hali ishlab chiqilmagani haqidagi gaplar mavjud source holatiga tegishli; spetsifikatsiya ularni amalda ishlayapti deb ko‘rsatmaydi.
- `ORDER_CHECKOUT_SPEC_FINAL_AUDIT.md` avvalgi holat snapshot’i bo‘lib qoladi; mazkur yangi review uning yangilangan spetsifikatsiyaga nisbatan joriy qaroridir.

## 6. Implementatsiyaga tayyorlik va talab qilinadigan keyingi qadamlar

1. Phase 1 Cart/Product/Category/Inventory writer’larini dedicated real PostgreSQL runner’da concurrency matrix bilan tasdiqlash; yangi FK/unique/trigger/cascade paths’ni har write path’da audit qilish.
2. Checkout boshlanganda `CheckoutIdempotencyClaim`, deferred FK, unique key/hash, `processing/completed` va outbox event schema’larini migration design’da birga tasdiqlash.
3. Reservation four-counter modelini InventoryReservationEvent append-only audit bilan implementatsiya qilib, adjustment/transfer/shipment/expiry/cancel/refund stock effects’ni bitta transaction contract’ga bog‘lash.
4. §4 FK/UNIQUE/CHECK/index matritsasini PostgreSQL migration `up/down` acceptance criteria bilan solishtirish; test target PostgreSQL versiyasini belgilash.
5. Commission, promo, refund/delivery/tax, provider, address privacy, payout/legal TBD’lar uchun owner va feature flag gate’larini tasdiqlash.
6. Real PostgreSQL integration testlar: same-key parallel checkout, different-hash conflict, last-stock oversell, har stock-writer jufti deadlock, partial reservation transitions, multi-seller refund failure/reconciliation.

## 7. Yakuniy verdict

**READY AFTER REQUIRED FIXES** — bu auditdagi dastlabki hukm tarixiy snapshot’dır. Phase 1 source lock migration bajarildi; quyidagilar bajarilmaguncha Checkout/Reservation production implementation/release tayyor emas:

- Phase 1 writer’larini real PostgreSQL concurrency testidan o‘tkazish va yangi Checkout/Reservation writer’larini target lock protocol’ga moslashtirish;
- reservation/idempotency/FK kontraktlarini migration va service’da aynan bajarish;
- tegishli moliyaviy/legal/vendor TBD’larni feature yoqilishidan oldin yopish.

Bu ishlar bajarilgan deb da’vo qilinmaydi. Ushbu qayta auditda source code, migrations, database, tests, build, deployment yoki production tizim o‘zgartirilmagan/ishga tushirilmagan.
