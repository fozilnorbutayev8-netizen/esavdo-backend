# eSavdo Order Checkout spetsifikatsiyasi — mustaqil yakuniy audit

**Audit sanasi:** 2026-12-10
**Tekshirilgan hujjatlar:** `ORDER_CHECKOUT_SPEC.md`, `ORDER_CHECKOUT_SPEC_REVIEW.md`, `PROJECT_CONTEXT.md`
**Natija:** spetsifikatsiya yaxshi asosiy yo‘nalish va ko‘p muhim himoyalarni belgilaydi, ammo checkout va reservation implementatsiyasini xavfsiz boshlashdan oldin uchta yuqori darajali texnik bo‘shliqni yopish kerak.

> **Tarixiy audit snapshot’i:** H-01/H-02/H-03 va source dalillari audit vaqtida, Phase 1 source o‘zgarishlaridan oldingi holatni ifodalaydi. Phase 1’dan keyin Cart/Product inversion’i source lock order bilan uzildi, category ancestor va attribute configuration lock’lari qo‘shildi. PostgreSQL runtime tasdig‘i hozircha mavjud emas; checkout/reservation domeni hali implementatsiya qilinmagan. Joriy holat `ORDER_CHECKOUT_SPEC_REVIEW.md` va `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md`dagi status update’larda.

## 1. Executive summary

ParentOrder → SellerOrder → OrderItem modeli, server-side quote, checkout consent, pulni decimal string/BigInt bilan yuritish, idempotency, webhook inbox, outbox, seller scope va additive migration yo‘nalishlari umumiy backend arxitekturasiga mos. To‘liq payment talabi, kechikkan payment’ni orderni qayta ochmasdan reconcile/refund qilish, hamda SellerOrder va Shipment’larni ParentOrder’dan mustaqil yuritish qoidalari ham izchil.

Ammo amaldagi Cart/Product kodining lock tartibi spetsifikatsiyadagi tartib bilan to‘qnashadi. Reservation miqdorini qisman consume/release qilish uchun zarur qolgan miqdor modeli belgilanmagan. Parallel bir xil checkout idempotency key so‘rovlari uchun unique constraint tilga olingan bo‘lsa-da, atomik claim va unique-conflict’dan keyingi deterministic natija kontrakti yo‘q. Bu uch holat deadlock, stock bandining noto‘g‘ri hisoblanishi yoki takroriy order/payment attempt xavfini tug‘diradi.

**Severity hisoboti:** Critical — 0; High — 3; Medium — 4; Low — 2.
**Yakuniy hukm:** **READY AFTER REQUIRED FIXES**. High topilmalar bartaraf etilmaguncha reservation/checkout concurrency implementatsiyasini boshlamaslik kerak. Commission/refund, delivery, fiscal va compliance bo‘yicha `TBD` bandlar tegishli feature’larni yoqishdan oldin yopilishi shart; ular aniqlanmaguncha qiymat taxmin qilinmasin.

## 2. Audit scope va cheklovlar

Audit hujjatlarni va tegishli mavjud source code’ni o‘qish bilan cheklandi. Fayllar o‘zgartirilmadi, test/build/lint, Docker, database, migration yoki deploy ishlatilmadi. Production/runtime xulqi tekshirilgani da’vo qilinmaydi. Hujjatdagi satr raqamlari audit paytidagi `ORDER_CHECKOUT_SPEC.md` holatiga tegishli.

Mavjud arxitektura dalillari:

- NestJS, TypeScript ESM, TypeORM va PostgreSQL; `src/app.module.ts:41-42` da entity auto-load yoqilgan va `synchronize: false`.
- Cart seller, narx yoki warehouse allocation snapshot’ini saqlamaydi va stock’ni rezerv qilmaydi: `src/modules/cart/cart.entity.ts:16-37`, `src/modules/cart/cart-item.entity.ts:17-49`, `src/modules/cart/cart.service.ts:63-97`.
- Product/variant yaratish transaction ichida seller row’ni `pessimistic_write` lock qiladi: `src/products/products.service.ts:55-97,348-357`.
- Inventory adjustment/transfer warehouse, product/variant va balance’larni transaction ichida lock qiladi; reservation holati mavjud emas. `migrateLegacyStock()` seller row’ni ham lock qiladi: `src/modules/inventory/inventory.service.ts:199-240,257-323,343-385`.
- Warehouse balance `(warehouse_id, variant_id)` unique va nonnegative integer; ledger append-only hamda idempotency key unique: `src/database/migrations/1796240000000-CreateWarehousesAndInventory.ts:41-90`.
- PROJECT_CONTEXT’dagi ayrim eski qatorlar Products/Inventory hali amalga oshmaganini aytadi; joriy source tree’da bu modullar bor. Order/payment/reservation/shipment/refund/payout modullari audit qilingan repository’da topilmadi. Bu hujjat ularni yangi domen sifatida loyihalaydi, joriy xulқ деб ҳисобламайди.

## 3. CRITICAL topilmalar

**Topilmadi.** Bu hujjat dizayn auditi; runtime, ishlab turgan database yoki provider konfiguratsiyasi audit qilinmadi. “Critical topilmadi” production xavfsizligi tasdiqlandi degani emas.

## 4. HIGH topilmalar

### H-01 — Checkout lock tartibi mavjud Cart/Product writer’lari bilan deadlock qilishi mumkin

- **Hujjat joyi:** `ORDER_CHECKOUT_SPEC.md` §6.3, satr 248-252; §22.2, satr 560-569.
- **Kod dalili:** `CartService.addItem()` cart row’ni lock qiladi, keyin `lockVariant()` Product’ni, so‘ng Variant/Seller/Category’ni lock qiladi (`src/modules/cart/cart.service.ts:99-108,205-233`). `updateItem()` ham cart va cart item’dan keyin Product → Variant/Seller lock qiladi (`:138-148,205-233`). Aksincha, `ProductsService.createProduct()` va `addVariant()` avval SellerProfile’ni, keyin product/variant yozuvlarini oladi (`src/products/products.service.ts:55-97,348-357`). Checkout §22.2 esa SellerProfile’ni Product/Variant’dan oldin lock qilishni belgilaydi.
- **Scenario:** bir transaction cart mutatsiyasida Product row’ni ushlab SellerProfile’ni kutadi; parallel product update/create yoki checkout SellerProfile’ni ushlab Product row’ni kutadi. PostgreSQL deadlock aniqlab tranzaksiyalardan birini bekor qilishi mumkin. §22.2 dagi cheklangan deadlock retry umumiy oqibatni kamaytiradi, ammo lock tartibi mos degan hozirgi bayonotni to‘g‘ri qilmaydi.
- **Xavf:** foydalanuvchi checkout/cart amali tasodifiy 409/5xx yoki retry’ga tushishi; yuklama ostida deadlock ko‘payishi.
- **Tavsiya:** checkout’ni joriy writer’lar bilan lock tartibini taqqoslab, bitta real tartibni tanlang. Cart mutatsiyasi va ProductsService uchun yoki lock tartibini birgalikda moslashtirish rejasini belgilang, yoki checkout’da seller/product row lock’lari o‘zaro deadlock qilmaydigan tartibni isbotlang. `§22.2` dagi “mavjud ... tartibiga mos” jumlasini source’ga moslab tuzating. Har bir writer juftligi uchun haqiqiy PostgreSQL integration test deadlock bo‘lmasligini va bounded retry/idempotent replay’ni ko‘rsatsin.
- **Turi:** texnik yechim; biznes qarori talab qilinmaydi.

### H-02 — Reservation’da qolgan miqdor modeli yo‘q; qisman consume/release hisobini isbotlab bo‘lmaydi

- **Hujjat joyi:** §3.4, satr 97-99; §8.1-8.3, satr 301-327; §4.2, satr 183-184.
- **Muammo:** `InventoryReservationItem` faqat `quantity` va umumiy `status` bilan sanalgan. §8.1 “qolgan quantity”ni active sum’dan olishni talab qiladi, §8.2 esa har allocation’dan shipment quantity’ni mustaqil consume/release qilishni aytadi. Lekin qatorlarda `remaining_quantity`, alohida consumed/released quantity, yoki immutable delta event’lardan qolgan miqdorni hisoblashning aniq qoidasi yo‘q. Status allowlist ham allocation’ni butunlay `consumed`/`released` deb ko‘rsatadi.
- **Scenario:** 5 dona rezervdan 2 dona shipment’ga ketadi. Reservation’ni `consumed` deb belgilash qolgan 3 donani bo‘shatib yuboradi; `confirmed` holatida qoldirish esa yuborilgan 2 donani yana active_reserved’da sanashi mumkin. Partial cancellation, bir necha shipment va return flow’da stock available noto‘g‘ri chiqadi.
- **Xavf:** oversell, stock’ning ortiqcha bandlanishi yoki jo‘natilmagan miqdorning noto‘g‘ri bo‘shashi.
- **Tavsiya:** item miqdori uchun invariantni normativ yozing: `reserved = active_remaining + consumed + released`; `active_remaining >= 0`; har delta idempotent va reservation row lock ostida qo‘llanadi. Saqlash usulini aniq tanlang: atomik `remaining_quantity` (yoki consumed/released counters) va append-only event jurnalini bir transaction’da yangilash; alternativ event-only bo‘lsa serializatsiya va projection/reconciliation qoidalarini to‘liq belgilang. `available = on_hand - SUM(active_remaining)` ekanini test qiling.
- **Turi:** texnik data/invariant qarori.

### H-03 — Parallel bir xil checkout idempotency key uchun atomik “claim” protokoli belgilanmagan

- **Hujjat joyi:** §4.2, satr 172-174; §6.3, satr 246-259; §22.1, satr 551-558.
- **Muammo:** hujjat `(buyer_user_id, checkout_idempotency_key)` UNIQUE va “avval qidirish, keyin transaction” algoritmini belgilaydi. Bir vaqtdagi ikki request ikkalasi ham mavjud yozuv topmasligi mumkin. Unique constraint yakunda bittasini to‘xtatishi mumkin, lekin yutqazgan request’ning unique violation’dan keyin avvalgi order/result’ni qanday qayta olishi va payload hash tekshirishi aytilmagan. `checkout_idempotency_key` bo‘sh/null siyosati ham “aniq bo‘lsin” deb ochiq qoldirilgan, holbuki buyer API’da header majburiy.
- **Scenario:** tarmoq retry’i sabab bir xil buyer/key/hash bilan ikki checkout parallel keladi. Ikkalasi ham initial lookup’da “yo‘q” ko‘rib, lock va order yaratishga kirishadi. Constraint bo‘lsa ham, ikkinchi so‘rov xom DB xatosi bilan tugashi yoki alohida transaction bo‘linishiga qarab stockni keraksiz band qilishi mumkin. Null key qabul qilinsa unique idempotency himoyasi chetlab o‘tiladi.
- **Xavf:** takroriy ParentOrder/payment attempt, noaniq client javobi yoki DB exception; constraint bo‘lmasa duplicate checkout.
- **Tavsiya:** checkout transaction ichida buyer+key uchun atomik claim/insert (`NOT NULL`, unique) qiling; claim yozuvi request canonical hash va processing/result state’ni saqlasin. Unique conflict’da request yutqazgan transaction avvalgi claim/order’ni o‘qib, same hash uchun aynan shu in-flight/final natijani qaytarsin, boshqa hash uchun deterministik 409 bersin. Payment provider chaqiruvi faqat bitta claim/outbox event’dan chiqishini belgilang. Null/bo‘sh header’ni DTO/controller darajasida rad eting.
- **Turi:** texnik yechim; idempotency scope allaqachon tasdiqlangan, yangi biznes qarori kerak emas.

## 5. MEDIUM topilmalar

### M-01 — “Mavjud stock writer’lar seller row’ni birinchi lock qiladi” degan bayonot noto‘g‘ri

- **Hujjat joyi:** §22.2, satr 564-565.
- **Kod dalili:** `adjustInventory()` `getSeller()`dan keyin warehouse lock, keyin Product/Variant va balance lock qiladi; `getSeller()` seller row lock olmaydi (`src/modules/inventory/inventory.service.ts:199-227,517-535`). `transferInventory()` ham seller’ni oddiy o‘qib, warehouse’larni, keyin Product/Variant va balance’larni lock qiladi (`:257-301`). Seller row lock faqat `migrateLegacyStock()` va ProductsService create/add kabi ayrim yo‘llarda bor (`:361-374`; `src/products/products.service.ts:55-97,348-357`).
- **Scenario/ta’sir:** checkout lock tartibini “mavjud inventory writer’lariga mos” deb implement qilgan jamoa noto‘g‘ri taxminga tayanadi; keyinchalik adjustment/transfer’ga reservation tekshiruvi qo‘shilganda boshqa lock order va race paydo bo‘lishi mumkin.
- **Tavsiya:** §22.2 ni “target protocol” va “joriy implementation” deb ajrating. Reservation qo‘shilganda adjustment, transfer, shipment consume, expiry, cutover va checkout’ning balance serialization point’i hamda SellerProfile zarur bo‘lgan use-case’lari uchun lock tartibi alohida migration/implementation bosqichi sifatida ko‘rsatilsin. Balance row lock ostida active reservation qayta hisoblanishi shart.
- **Turi:** texnik aniqlik.

### M-02 — `partially_cancelled` state’dan qolgan fulfillment’ga o‘tish diagrammada yo‘q

- **Hujjat joyi:** §3.5, satr 115-140.
- **Muammo:** prose partial cancellation qolgan quantity bajarilishiga ruxsat beradi (`:140`), lekin Mermaid diagrammada `partially_cancelled` state’dan `preparing`, `ready_to_ship`, `partially_shipped`, `shipped` yoki `completed` holatlariga transition yo‘q. Parent aggregation jadvali esa bu child state’ni active sifatida tasniflashni aniq aytmaydi.
- **Scenario/ta’sir:** item’larning bir qismi bekor qilingan SellerOrder keyin qolgan item’larni jo‘natganda, ruxsatli status ketma-ketligi va parent statusini hisoblash turlicha implementatsiya qilinadi.
- **Tavsiya:** item/event asosidagi normativ transition table tuzing. Partial cancel statusi mustaqil terminal emasligini, qolgan miqdor uchun keyingi fulfillment state’lari va parent aggregation’ni belgilang; partial cancel + partial shipment birga bo‘ladigan holatni ham test qiling.
- **Turi:** texnik/lifecycle qarori; bekor qilingan miqdorni qanday tutish biznes qaroriga bog‘liq bo‘lsa, o‘sha qismini tasdiqlang.

### M-03 — FK/delete va cross-seller yaxlitligi to‘liq normativ emas

- **Hujjat joyi:** §4.1, satr 163-168; §4.2, satr 172-184.
- **Muammo:** Product/Variant tarixiy FK’i `RESTRICT` yoki snapshot bilan nullable bo‘lishi mumkin deb ikkita alternativ qoldirilgan (`:165,93`). Seller ownership uchun composite FK “afzal”, aks holda service check deyiladi (`:167`), ammo order/reservation/shipment relation’larida qaysi invariant DB constraint bilan majburiy bo‘lishi yakunlanmagan. UNIQUE/CHECK ro‘yxatida `SellerPayout` request idempotency unique ham aniq ko‘rsatilmagan (idempotency umumiy aytiladi §22.1, payout relation esa §4.2/§4.3 da to‘liq belgilanmagan).
- **Scenario/ta’sir:** noto‘g‘ri migration tanlansa mahsulot arxiv/delete’i tarixiy orderni o‘chirishi yoki seller/order item mismatch DB’dan o‘tishi mumkin. Parallel payout retry idempotency’ni database darajasida yutqazishi mumkin.
- **Tavsiya:** implementatsiyadan oldin FK matritsasi tuzing: har relation uchun nullability, `ON DELETE`, composite scope, unique/check nomi. OrderItem’da product/variant snapshot’lari mustaqil saqlanishi sabab historical FK uchun bittagina tanlovni belgilang. Payout client request key va provider reference uchun scope’li UNIQUE’ni yozing; service-only invariant bo‘lsa, aynan qaysi transaction lock va integration test uni isbotlashini ko‘rsating.
- **Turi:** texnik, tarixni saqlash siyosatida mahsulotni o‘chirish qoidasi biznes/operatsion tasdiq talab qilishi mumkin.

### M-04 — Pulning ba’zi qoidalari to‘g‘ri gate qilingan, ammo moliyaviy feature’lar hali implementatsiyaga tayyor emas

- **Hujjat joyi:** §5, satr 203-215; §11, satr 395-405; §14, satr 444-450; §30, satr 690-697.
- **Ijobiy dalil:** DB numeric va REST decimal-string kontrakti, largest-remainder discount taqsimoti, order-time snapshot va refund cap qoidalari yozilgan. Noaniq qiymatni taxmin qilmaslik ham aytilgan.
- **Ochiq qismlar:** commission base (discount, tax va delivery qamrovi), refund reverse formula, delivery fee’ni item/refund’ga taqsimlash, mixed-fault cost va tax/fiscal modeli `TBD`. Bular seller payable, refund summasi va fiscal receipt’ga bevosita ta’sir qiladi.
- **Tavsiya:** bu bandlarni feature-specific release gate qiling. Commission/payout yoki refund/fiscal flag’i tegishli formula, rounding test vectors va provider/legal tasdig‘i bo‘lmaguncha yoqilmasin. Test misollarida parent → seller → item → shipment → commission/refund summalari tenglashishini ko‘rsating.
- **Turi:** biznes, vendor yoki huquqiy qaror talab qilinadi; audit o‘zboshimchalik bilan qiymat belgilamaydi.

## 6. LOW topilmalar

### L-01 — API’lar use-case darajasida, DTO/response kontrakti esa hali sketch

- **Hujjat joyi:** §20, satr 501-537.
- **Muammo:** endpoint ro‘yxati va umumiy validation talabi bor, lekin ko‘p route’lar “required use-case contract” darajasida; har bir response shape, pagination, error code va field-level validation to‘liq berilmagan.
- **Tavsiya:** foundation bosqichida OpenAPI/DTO jadvali va buyer/seller/admin/courier permission matrix bilan yakunlang.
- **Turi:** texnik aniqlik.

### L-02 — Platform conventions’ni implementation acceptance checklist’ga aylantirish керек

- **Hujjat joyi:** §0.4, satr 14; §26, satr 606-636; §29, satr 670-681.
- **Muammo:** ESM `.js` import, `synchronize:false`, additive migration va real PostgreSQL integration test talablari bor, lekin har phase uchun checklist’ga aniq artifact (migration `up/down`, schema diff, PostgreSQL version, deterministic concurrency assertions) bog‘lanmagan.
- **Tavsiya:** phase exit criteria’ga bu talablarni qo‘shing; Docker/PG bo‘lmagan test natijasi runtime tasdig‘i sifatida belgilanmasin.
- **Turi:** maintainability/operatsion aniqlik.

## 7. Domain va database modeli auditi

- **Parent/Seller/Item ajratilishi:** multi-seller checkout uchun to‘g‘ri. `UNIQUE(parent_order_id,seller_profile_id)` va ParentOrder’dan SellerOrder’ga grouping kerakli cardinality’ni bildiradi.
- **Tarixiy snapshot:** item narxi, nomi, SKU, discount allocation va policy versiyasi saqlanishi to‘g‘ri; product FK/delete alternativasi esa M-03 bo‘yicha yopilishi kerak.
- **Cross-row invariant:** shipment quantity, refund cap, seller ownership va totals uchun CHECK yetmasligi tan olingan. Ular qaysi aggregate row lock ostida tekshirilishini har bir mutation contract’ida aniq yozish kerak.
- **Reservation indekslari:** active reservation uchun status/expiry va warehouse/variant lookup ko‘rsatilgan. `active_reserved` SUM’i yuqori yuklamada qimmatlashishi mumkin; indeksning o‘zi aggregate’ni tez qilmaydi. Balance row’dagi serialized update yoki maintained counter/projection ishlatilsa, uning consistency/rebuild qoidasi ham yozilishi kerak.
- **DB falsafasi:** `synchronize:false` va additive migration talabi mos. Mavjud migration’dagi integer on-hand chegarasi saqlanishi, numeric aggregation va BigInt/string parse esa order money’da ajratilishi kerak.

## 8. Concurrency va transaction auditi

- **Checkout atomikligi:** cart, order, reservation, payment attempt/outbox va cart clearing bitta transaction’da yozilishi, provider/network chaqiruvlari commit’dan keyin bo‘lishi to‘g‘ri.
- **Quote-to-checkout:** final re-read va consent mismatch’da rollback talabi bor. Quote address snapshot/reference, routing version, TTL `TBD`; address versioning/privacy ham ochiq. Expired quote’ni transaction ichida refresh/provider call qilmasdan, stale deb rad etib yangi quote talab qilishni normativ qiling.
- **Stock:** row-level balance lock yaxshi serialization point. Biroq har bir stock writer reservation qoldig‘ini lock ostida tekshirishi va reservation miqdor delta’sini idempotent yangilashi kerak. Mavjud `adjustInventory()`/`transferInventory()`da reservation mavjud emas; bu kelajakdagi o‘zgarish, hozirgi xulq emas.
- **Webhook/expiry:** ParentOrder lock, DB time, unique inbox, conditional transitions va late success refund/reconciliation qoidalari kuchli. Parent → Payment → SellerOrder → Reservation → balance global tartibni checkout/stock writer bilan deadlock qilmasligini H-01/M-01 bilan birga isbotlash kerak.
- **Transaction isolation:** PostgreSQL default READ COMMITTED + explicit locks/re-read strategy maqbul bo‘lishi mumkin; unique claim, aggregate sums va phantom/new reservation holatlari uchun konkret lock/constraint yetarli ekani test bilan ko‘rsatilishi shart.

## 9. Money calculation va audit

Pul uchun `numeric(20,0)`/decimal string/BigInt, nonnegative check, discount largest-remainder va order-time refund basis yaxshi belgilangan. JavaScript `Number`ga lossy cast taqiqlanishi aniq. Qolgan zarur ishlar: commission base va refund reversal formulalarini tasdiqlash, partial quantity refund rounding test vectors, delivery fee qaytarish/taqsimlash qoidalari, payout ledger entry double-entry yoki debit/credit invariant’i va daily reconciliation threshold/runbook’ini belgilash. Bular yopilmaguncha moliyaviy feature’lar flag ostida qolishi kerak.

## 10. Security va authorization auditi

- Buyer query’lari `buyer_user_id`, Seller query/mutation’lari authenticated `seller_profile_id` bilan scope qilinishi va guard’ning o‘zi ownership o‘rnini bosmasligi to‘g‘ri.
- Admin/support/finance/courier uchun permission matrix, seed va audit talabi bor, lekin matritsaning o‘zi ochiq. Bu permission’lar release’dan oldin aniq role/action/resource mapping bo‘lishi kerak.
- Webhook signature, raw-body verification, timestamp/replay, amount/currency/reference tekshiruvlari va event dedupe ko‘rsatilgan. Provider secret rotation, key version, IP allowlist (agar provider kafolatlasa), payload retention/encryption va operational alertlar open vendor/security configuration sifatida belgilanadi; IP allowlist signature o‘rnini bosmasin.
- Buyer address PII minimization/access policy bor, lekin encryption-at-rest, retention, export/delete huquqlari va operator access audit’i `TBD` (§30.12). Buni production data ishlatilishidan oldin privacy gate’ga aylantiring.
- UUID taxmin qilishga qarshi emas, barcha query’larda ownership scope qo‘llanishi kerakligi aniq.

## 11. TBD va tasdiqlanmagan taxminlar

Quyidagilar auditda fakt sifatida yechilmagan va spetsifikatsiyaning o‘zida ochiq qolgan:

1. Routing provider, ETA metrikasi, route cache, quote TTL va allocation limit/timeout.
2. Product weight/dimensions data manbai, birlik, volumetric calculation va yetishmagan data xulqi.
3. Payment provider contract’i, capture/refund limits, unknown timeout query va idempotency semantics.
4. Commission base, rate max, discount/tax/shipping inclusion va refund reversal.
5. Promo stacking/funding/cap va promo expiry rezervi.
6. Refund rounding, mixed fault delivery/return transport xarajatlari, legal exception’lar.
7. Seller/courier ops, service zone va OTP rate-limit block muddati.
8. Bank KYC, payout limit/approval/provider fee/settlement interval.
9. Fiscal receipt, soliq, expired order’dan keyingi kech payment hujjatlari.
10. Durable queue/deployment topology; DB outbox borligi Redis queue durability’ni tasdiqlamaydi.
11. Address verification, PII encryption/retention/access va versioning.
12. Existing seller’lar uchun primary warehouse mapping va cutover jadvali.
13. Post-checkout quantity mutation/payment delta; v1’da o‘chiq qolishi kerak.
14. Category return policy va qonuniy istisnolar.

Vendor, production hosting, deployed DB schema, payment split settlement, Redis durability yoki real webhook xulqi haqida mustaqil tashqi/runtime tekshiruv bo‘lmagan; ularni tasdiqlangan deb qabul qilmang.

## 12. Ustuvor tuzatish va dependency rejasi

1. **Lock/concurrency contract:** H-01 va M-01’ni yoping; Cart, Product, Inventory, checkout, reservation va expiry lock graph’ini bir joyda hujjatlashtiring. Deadlock cycle integration testlari tayyor bo‘lsin.
2. **Reservation model:** H-02 bo‘yicha per-allocation remaining/consumed/released invariant, unique operation keys, row lock va event journaling’ni tanlang; stock writer integration contract’ini belgilang.
3. **Checkout idempotency:** H-03 bo‘yicha NOT NULL key, atomik claim, hash mismatch va winner/loser replay protokolini aniqlang; parallel same-key tests qo‘shing.
4. **Schema contract:** M-03 relation/FK/delete matrix, composite seller scope, payout idempotency unique va constraint/index nomlarini yakunlang.
5. **Lifecycle:** M-02 partial cancellation + partial shipment status transitions va parent aggregation jadvalini yakunlang.
6. **Business/vendor gates:** commission/refund/tax, payment, routing, delivery data, address privacy, payout/compliance qiymatlarini tasdiqlang. Ular aniqlanmagan feature flag’lar o‘chiq qolsin.
7. **Implementation:** foundation/contracts → additive schema/outbox → reservation + all stock writer integration → quote/allocation/checkout → payment/webhooks → seller fulfillment/shipment → refund/return/dispute → commission/ledger/payout → fiscal/notifications.
8. **Validation:** har phase unit tests va haqiqiy PostgreSQL concurrency/integration tests bilan yakunlansin. Test bajarilmagan bo‘lsa runtime tasdig‘i deb yozilmasin; migration `up/down` va restore rehearsal alohida operatsion tekshiruv bo‘lsin.

## 13. Yakuniy hukm

### READY AFTER REQUIRED FIXES

ParentOrder/SellerOrder arxitekturasi va ko‘p asosiy xavfsizlik/financial tamoyillari implementatsiya uchun yaxshi poydevor. Lekin **H-01, H-02 va H-03** bo‘yicha hujjat yangilanmaguncha checkout/reservation concurrency kodini boshlash tavsiya etilmaydi. **M-02/M-03** schema va lifecycle migration’lari yozilishidan oldin yopilsin. Commission, refund, delivery, tax/fiscal, payout/compliance va PII `TBD`’lari tegishli feature flag’ni yoqishdan oldin biznes/vendor/legal egasi tomonidan tasdiqlanishi kerak.

Ushbu audit hujjat va source code asosidagi dizayn tekshiruvidir; production readiness, deploy yoki migration runtime xavfsizligi tasdiqlanmagan.
