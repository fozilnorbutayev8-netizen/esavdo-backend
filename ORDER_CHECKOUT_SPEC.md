# eSavdo Marketplace — Order, Checkout va Fulfillment texnik spetsifikatsiyasi

**Holat:** Tasdiqlangan biznes qoidalariga asoslangan implementatsiya spetsifikatsiyasi; tashqi provayder, huquqiy va `TBD` parametrlar bajarilishdan oldin yopiladi.
**Loyiha:** eSavdo Backend
**Arxitektura:** NestJS modular monolith, TypeScript ESM, PostgreSQL, TypeORM; Redis mavjud, ammo durable queue texnologiyasi hali tanlanmagan.
**Asosiy model:** bitta buyer checkout’i → bitta `ParentOrder` → seller bo‘yicha alohida `SellerOrder`lar → item va warehouse bo‘yicha alohida reservation/shipment allocation’lari.

## 0. Normativlik va repository bilan moslik

1. Ushbu hujjat Order/Checkout domeni uchun tasdiqlangan qarorlarning normativ manbasidir. U `PROJECT_CONTEXT.md`dagi eski, ushbu hujjatga zid Order qarorlaridan ustun turadi. Xususan, commission rate **checkout vaqtida** muzlatiladi; seller’ning dastlabki javob muddati **30 daqiqa**; split/partial payment majburiy emas.
2. Boshqa domenlar uchun amaldagi `PROJECT_CONTEXT.md` qoidalari saqlanadi. Order/Checkout bo‘yicha tasdiqlangan qarorlar va normativ havola `PROJECT_CONTEXT.md`da qisqa ko‘rsatiladi; batafsil texnik kontrakt ushbu hujjatda.
3. Repository’da joriy Cart, Products, Sellers, Roles/Auth va Inventory kodlari mavjud. `PROJECT_CONTEXT.md`ning ayrim eski satrlari Products/Inventory hali yo‘qligini aytadi; bu spetsifikatsiya mavjud fayllarni inobatga oladi. Order, payment, reservation, shipment, refund, seller ledger/payout, buyer address va delivery pricing modullari source tree’da hozircha aniqlanmagan. Production database migration holati bu hujjat tayyorlash doirasida tekshirilmagan.
4. Mavjud tegishli kod dalillari: Cart (`src/modules/cart/`), Product/Variant (`src/products/`), SellerProfile/Auth/roles (`src/modules/sellers/`, `src/modules/auth/`, `src/modules/roles/`), Warehouse/Inventory (`src/modules/inventory/`). Cart seller’ni product join’idan oladi; CartItem seller/price/warehouse snapshot’ini saqlamaydi va cart stock’ni band qilmaydi. ProductVariant `legacy` stock bilan yaratilishi mumkin. Inventory balance `(warehouse,variant)` bo‘yicha integer `on_hand_quantity`; inventory movement ledger append-only va idempotency key unique.
5. Yangi TypeORM migrations additive bo‘ladi; mavjud migration fayllari tahrir qilinmaydi. `synchronize: false` saqlanadi. NestJS/TypeScript ESM va nisbiy importlarda `.js` suffix qoidasi saqlanadi. Barcha order/reservation/payment amallari bir PostgreSQL `DataSource` va tegishli transaction ichidagi bitta `EntityManager`dan foydalanadi.

## 1. Scope va non-goals

### 1.1 Scope

- Buyer bitta checkout orqali bir yoki bir nechta seller mahsulotlarini sotib oladi.
- Bitta umumiy `ParentOrder`, har bir seller uchun bitta `SellerOrder`, har bir mahsulot/variant uchun snapshot’li `OrderItem` yaratiladi.
- Checkout’da warehouse stock atomik rezerv qilinadi; bir SellerOrder bir necha warehouse’dan jo‘natilishi mumkin.
- To‘lov, seller acceptance, fulfillment, shipment, cancellation, return/refund, dispute va seller settlement holatlari idempotent va auditable bo‘ladi.
- Narx, chegirma, delivery, komissiya, address va mahsulot ma’lumotlari order-time snapshot qilinadi.

### 1.2 Non-goals / v1 scope chegaralari

- Guest checkout yo‘q; buyer authenticated bo‘lishi kerak.
- Currency hozircha UZS. Multi-currency `TBD`, ushbu v1’da yo‘q.
- Split tender yoki bir nechta muvaffaqiyatli partial capture’ni yig‘ish majburiy emas va v1’da talab qilinmaydi. Buyer ParentOrder uchun bitta to‘liq payment qiladi; failed/expired urinishdan keyin qayta urinish mumkin. Tasodifiy partial capture order’ni paid qilmaydi va reconciliation/refund’ga yuboriladi. Kelajakda split tender qo‘shilishi alohida tasdiq va payment-allocation kengaytmasini talab qiladi.
- Provider marketplace split-settlement’ni qo‘llaydi deb kafolatlanmaydi. Ichki seller allocations provider settlement’idan alohida platforma ledger’idir.
- Hujjat provider tanlovi, soliqqa oid stavka yoki qonuniy talablarga taxmin kiritmaydi.
- Katalog qidiruvi, review, reklama, chat va boshqa marketplace modullari ushbu checkout implementatsiyasining scope’iga kirmaydi.

## 2. Arxitektura va domain boundary

Modular monolith saqlanadi. Mavjud modullarni keraksiz ko‘chirmasdan quyidagi domain boundary tavsiya qilinadi:

- **CartModule:** savat va item’lar; checkout yakunida faqat muvaffaqiyatli sotib olingan cart item’lari checkout transaction’ida olib tashlanadi.
- **ProductsModule:** Product/Variant, tasdiqlangan katalog ma’lumoti va joriy narx. Order snapshot’i uchun tarixiy source of truth emas.
- **SellersModule:** SellerProfile, approved/active status va seller identity.
- **InventoryModule (mavjud):** warehouses, on-hand balance, adjustment, transfer va append-only `InventoryMovement`. Reservation service shu modul bilan aniq contract orqali ishlaydi; uning on-hand ledger semantikasi buzilmaydi.
- **OrdersModule (yangi):** ParentOrder/SellerOrder/OrderItem, status aggregation, buyer/seller order query va order event’lari.
- **CheckoutModule (yangi):** quote, buyer consent, seller grouping, warehouse allocation orchestration, idempotency va checkout transaction.
- **InventoryReservationsModule (yangi domain boundary yoki InventoryModule ichidagi aniq subdomain):** reservation allocation, lifecycle, availability hisoblash va expiry.
- **PaymentsModule (yangi):** PaymentAttempt, PaymentAllocation, provider adapterlar, webhook inbox va reconciliation.
- **DeliveryPricingModule, ShipmentsModule, ReturnsModule, RefundsModule, DisputesModule, SellerLedgerModule, SellerPayoutsModule, FiscalModule, NotificationsModule** bosqichma-bosqich qo‘shiladi.
- Modullar boshqa modulning repository’siga tartibsiz murojaat qilmaydi. Public application/domain service yoki interface ishlatiladi. Bitta transaction’ga kiradigan DB operatsiyalariga ayni `EntityManager` uzatiladi; alohida connection ishlatilmaydi.

Checkout orchestrator DB transaction ichida provider, routing, SMS, storage yoki boshqa tashqi HTTP chaqiruvini qilmaydi. Tashqi side effect’lar transactional outbox orqali commit’dan keyin bajariladi.

## 3. Domen modeli va aloqalar

Barcha ID’lar UUID; vaqtlar UTC `timestamptz`; statuslar varchar + named CHECK constraint (yoki loyihadagi kelajakdagi bir xil uslubdagi PostgreSQL enum). Naming mavjud TypeORM naming conventions bilan moslashtiriladi.

### 3.1 ParentOrder

Buyer ko‘radigan umumiy order va to‘lov majburiyati.

Asosiy maydonlar:

- `id`, `public_order_number`, `buyer_user_id`, `currency='UZS'`.
- `order_status` — SellerOrder’lardan hosil bo‘lgan fulfillment aggregate; `payment_status` undan mustaqil.
- `items_subtotal_amount`, `discount_amount`, `delivery_amount`, `tax_amount` (faqat qonuniy model tasdiqlangach), `grand_total_amount`.
- `checkout_claim_id`, `accepted_quote_id`, `accepted_quote_hash`.
- `delivery_address_snapshot` (PII’ni minimal saqlash va access policy bilan), `payment_expires_at`, `paid_at`.
- `version`, `created_at`, `updated_at`.

ParentOrder SellerOrder’larni parent qiladi; buyer FK `users(id)`ga ulanadi. Buyer identity order yaratilgandan keyin o‘zgarmaydi. Parent va financial history hard delete qilinmaydi.

### 3.2 SellerOrder

Har bir ParentOrder va SellerProfile juftligiga ko‘pi bilan bitta seller child order.

- `id`, `parent_order_id`, `seller_profile_id`, `seller_order_number`.
- `fulfillment_status` (faqat fulfillment progress’i), `cancellation_status` (`none`, `partial`, `full`), payment’dan hisoblangan seller acceptance deadline, acceptance/overdue timestamp va preparation deadline’lari. API `seller_order_status` summary’ni quyidagi item quantity qoidalaridan hosil qiladi.
- Seller subtotal, unga tegishli discount va shipment fee aggregate’lari (snapshot/cache bo‘lsa, authoritative child/item/shipment summalari bilan reconciliation qilinadi).
- `commission_rate_snapshot` va `commission_policy_version`, ikkalasi ham checkout vaqtida olinadi. Commission stavkasi order checkout commit bo‘lgach o‘zgarmaydi.
- Acceptance/rejection/cancellation actor, reason va timestamp.
- `created_at`, `updated_at`, `version`.

`UNIQUE(parent_order_id, seller_profile_id)`. SellerOrder’da item’lar va bir nechta Shipment bo‘ladi.

### 3.3 OrderItem

- `id`, `seller_order_id`, `seller_profile_id`, `product_id`, `variant_id`, `quantity`.
- `product_name_snapshot`, `variant_name_snapshot`, `sku_snapshot`, zarur xaridorga ko‘rinadigan atribut snapshot’i.
- `unit_price_snapshot`, `gross_line_amount`, item discount va `net_line_amount`.
- Mahsulot/category return policy snapshot’i; `pricing_version` yoki quote revision.
- Purchased, cancelled, shipped, delivered va returned quantity’lar yoki shu miqdorlarni ishonchli hisoblashga yetadigan immutable allocation/event’lar.
- `created_at`.

OrderItem narx/tavsif bo‘yicha joriy Product/Variant’ga bog‘liq bo‘lmaydi; snapshot va FK ikkalasi saqlanadi. Katalog o‘zgarishi archive/soft-delete bilan; tarixiy relation bor paytda hard-delete FK `RESTRICT` bilan rad etiladi.

### 3.4 Qo‘shimcha asosiy entity’lar

- **CheckoutQuote / CheckoutQuoteItem:** buyer, cart fingerprint/version, item list, price/discount snapshot, seller grouping, warehouse allocation, delivery tariff/route snapshot, totals, consent hash, expiration, quote version. Quote order emas va stock’ni band qilmaydi.
- **CheckoutIdempotencyClaim:** buyer, non-empty key, canonical request hash, `processing/completed` state, preallocated ParentOrder ID reference, timestamps/result version. Claim va ParentOrder bir checkout transaction’da commit qilinadi; failed validation rollback’da ikkalasi ham yozilmaydi.
- **InventoryReservation / InventoryReservationItem:** ParentOrder/SellerOrder/OrderItem, seller, warehouse, product, variant, `reserved_quantity`, `remaining_quantity`, `consumed_quantity`, `released_quantity`, canonical lifecycle status (`payment_pending` kutish holatida), va timestamps. **Mustaqil `expires_at` maydoni saqlanmaydi** — yagona muddat manbai `ParentOrder.payment_expires_at` (**B-01**, *Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda; `B-01-DR-001` imzosi va DBA ko‘rigi ochiq*).
- **InventoryReservationEvent:** hold/confirm/release/expire/consume operatsiyalarining append-only auditi. `inventory_movements`dagi on-hand quantity ledger bilan aralashtirilmaydi.
- **PaymentAttempt:** ParentOrder, provider, amount/currency, provider idempotency key, provider transaction ID, state, timestamps va redacted metadata.
- **PaymentAllocation:** muvaffaqiyatli ParentOrder payment summasini SellerOrder’lar bo‘yicha ichki taqsimlash.
- **WebhookEvent/Inbox:** provider event identity, signature validation natijasi, received/processed state, safe redacted payload metadata.
- **Refund / RefundItem / RefundAttempt:** har logical Refund bitta SellerOrder’ga scoped; ParentOrder-wide refund/cancellation bir nechta child-scoped Refund’ga ajratiladi. Payment source, item quantity/amount, reason, state, provider refund ID, idempotency va retry audit’i saqlanadi.
- **Shipment / ShipmentItem:** seller scope’i, bitta seller + bitta origin warehouse + bitta delivery mode bo‘yicha jo‘natma va OrderItem miqdori allocation’i.
- **ReturnRequest / ReturnItem, Dispute / Message / Evidence / Resolution:** item scope, sabab, evidence metadata va decision audit’i.
- **SellerLedgerEntry / SellerPayout:** append-only seller money entries, available/blocked balans sabablarini va provider payout natijasini ko‘rsatadi.
- **DeliveryZone / DeliveryTariff / CommissionPolicy:** effective version’li admin configuration va audit history. Maydonlarning aniq ko‘rinishi pricing qarorlari bilan belgilanadi.
- **OutboxEvent / Notification / DeliveryAttempt:** durable async event, retry va delivery history.
- **FiscalDocument / FiscalAllocation:** ParentOrder umumiy receipt’i va SellerOrder/OrderItem seller-specific allocations.

### 3.5 Status lifecycle va aggregation

Payment, refund, fulfillment, shipment, return/dispute va payout mustaqil state machine’lardir. Ulardan birining statusi boshqasini implicit ravishda o‘zgartirmaydi. `SellerOrder` fulfillment holati va cancellation miqdori alohida o‘lchanadi: `partially_cancelled` boshqa seller child’larini yoki qolgan shu seller quantity’larini bekor qilmaydi. `cancelled_quantity` immutable item/cancellation event’laridan olinadi; dispatch qilingan miqdor keyin cancellation bilan kamaytirilmaydi.

**SellerOrder fulfillment statuslari:** `awaiting_payment`, `awaiting_seller_confirmation`, `confirmed`, `preparing`, `ready_to_ship`, `partially_shipped`, `shipped`, `partially_delivered`, `delivered`, `completed`, `cancelled`. API’dagi `seller_order_status` summary’lari shu holatlarga `partially_cancelled` va `partially_completed`ni qo‘shadi; ular `fulfillment_status` bilan aralashtirilmaydi.

Normativ item miqdori: `ordered_quantity = cancelled_quantity + remaining_unshipped_quantity + shipped_not_delivered_quantity + delivered_pending_completion_quantity + completed_quantity`; bu mutually exclusive bucket’lar manfiy bo‘lmaydi. `returned_quantity` delivered/completed miqdorining subset’i bo‘lib, tenglamaga ikkinchi marta qo‘shilmaydi. `partially_cancelled` — `cancelled_quantity > 0` va kamida biror uncancelled quantity jo‘natilmagan, jo‘natilayotgan yoki completed bo‘lganini bildiruvchi API summary. Bu summary fulfillment progress’ni almashtirmaydi: item/shipment allocation’lari `partially_shipped`, `partially_delivered` va delivered holatini saqlaydi. Shu sababli qisman bekor qilingan, qolgan qismi jo‘natilgan order’da cancellation va shipment progress mustaqil dimension sifatida qaytariladi.

| Joriy holat | Hodisa va shart | Keyingi fulfillment natijasi | Qo‘shimcha invariant |
|---|---|---|---|
| `awaiting_payment` | Full payment tasdiqlandi | `awaiting_seller_confirmation` | Payment state alohida `paid`; payment expiry/cancel’da child `cancelled`, reservation remaining’i release qilinadi |
| `awaiting_seller_confirmation` | Seller 30 minut ichida accept qiladi | `confirmed` | Seller action va overdue worker bir SellerOrder lock/conditional update’dan bittasi bilan yutadi |
| `awaiting_seller_confirmation` | Successful payment’dan keyin 30 minutlik deadline o‘tadi | `cancelled` | Faqat shu SellerOrder cancel qilinadi; remaining reservation release qilinib refund flow boshlanadi; boshqa SellerOrder’lar davom etadi |
| `awaiting_seller_confirmation` | Seller 30 minut ichida reject qiladi | `cancelled` | Faqat shu child cancel; remaining reservation release va child refund flow; boshqa childlar davom etadi |
| `confirmed` | Seller tayyorlashni boshlaydi | `preparing` | Faqat paid child |
| `preparing` | Ready | `ready_to_ship` | Faqat jo‘natilishi mumkin bo‘lgan remaining quantity |
| `ready_to_ship` | Bir qism dispatch | `partially_shipped` | ShipmentItem yig‘indisi active, uncancelled quantity’dan oshmaydi |
| `ready_to_ship` | Barcha qolgan quantity dispatch | `shipped` | Cancelled quantity shipment’ga kiritilmaydi |
| `partially_shipped` | Qolgan jo‘natiladigan quantity dispatch | `shipped` | Oldingi shipment’lar qayta yozilmaydi |
| `shipped` | Shipment’lardan bir qismi yetkazildi | `partially_delivered` | Har Shipment mustaqil statusda |
| `shipped` yoki `partially_delivered` | Barcha jo‘natmalar yetkazildi | `delivered` | Faqat valid proof/OTP bilan |
| `delivered` | E’tirozsiz 3 kunlik settlement oynasi tugadi | `completed` | Settlement eligible; payment/refund state o‘zgarmaydi |
| `confirmed`, `preparing`, `ready_to_ship`, `partially_shipped` | Jo‘natilmagan line’ning bir qismi cancel qilindi | Fulfillment progress o‘zgarmaydi; `cancellation_status=partial`, API summary `partially_cancelled` | Faqat remaining quantity release; shipped/delivered miqdor qayta ochilmaydi |
| Har qanday pre-pickup holat | Barcha jo‘natilmagan quantity cancel qilindi va shipped-not-delivered/delivered/completed quantity yo‘q | `cancelled` | Child terminal; tegishli refund/reservation transition atomik |
| `cancellation_status=partial` | Qolgan uncancelled quantity tayyorlandi/jo‘natildi/yetkazildi | `fulfillment_status` o‘zining normal transition’ini davom ettiradi | API summary `partially_cancelled` bo‘lib qoladi yoki barcha uncancelled quantity completed bo‘lsa `partially_completed`; cancellation history saqlanadi |

`reject`, timeout va full cancellation terminal `cancelled`ga olib boradi; partial cancel esa qolgan quantity’ni bajarishga ruxsat beradi. SellerOrder API summary precedence: barcha uncancelled quantity completed va canceled quantity > 0 bo‘lsa `partially_completed`; cancellation bor va uncancelled quantity hali faol bo‘lsa `partially_cancelled`; aks holda canonical `fulfillment_status`. Parent aggregation ham quyidagi jadvaldagi priority bo‘yicha hisoblanadi. Pickup’dan keyingi qaytarish SellerOrder fulfillment’ni orqaga qaytarmaydi; Return/Refund va ledger reversal alohida yuradi. Har transition old state, actor, sabab, vaqt va compensation actions bilan audit qilinadi.

**ParentOrder.order_status** faqat SellerOrder fulfillment/item natijalaridan yagona domain service’da agregatsiya qilinadi; payment/refund/dispute statusidan olinmaydi:

| SellerOrder’lar/item natijasi | ParentOrder status |
|---|---|
| Barcha children `awaiting_payment` | `awaiting_payment` |
| Barcha children `cancelled` (expired child ham shu terminal guruhda) | `cancelled` |
| Barcha children `completed`, cancel qilingan quantity yo‘q | `completed` |
| Kamida bitta child’da completed quantity bor va Parent’da hali active yoki cancelled quantity ham bor | `partially_completed` |
| Completed quantity yo‘q, kamida bitta child’da cancellation bor va kamida bitta child’da uncancelled quantity active | `partially_cancelled` |
| Qolgan barcha paid/active kombinatsiyalar | `in_progress` |

Dispute shipment’ni qaytarmaydi va order fulfillment holatini implicit o‘zgartirmaydi; faqat tegishli seller amount payout’dan bloklanadi. Har child transition transaction’ida Parent status qayta hisoblanadi yoki version’li projection’dan olinadi; reconciliation child/item truth bilan projection mosligini tekshiradi.

**Payment status:** `pending`, `processing`, `paid`, `failed`, `expired`, `partially_refunded`, `refunded`, `reconciliation_required`. `partially_paid` v1’da success state emas; partial capture `reconciliation_required`.

**Shipment status:** §12.3 dagi statuslar; **Refund**, **Return**, **Dispute** va **Payout** statuslari o‘z entity’larida alohida CHECK allowlist bilan yuradi.

## 4. Database constraints, foreign keys va indekslar

Barcha sxema o‘zgarishlari yangi additive migrationlarda bo‘ladi; eski migrationlar tahrir qilinmaydi.

### 4.1 FK va delete policy

Normativ delete matritsasi. Historical snapshot’lar asl qiymatni saqlaydi; katalogni iste’moldan chiqarish soft-delete/archive orqali, tarixiy orderga ulangan qatorni hard-delete qilish esa FK `RESTRICT` bilan boshqariladi.

| Child relation | FK target | Delete/nullability talabi |
|---|---|---|
| CheckoutIdempotencyClaim.buyer_user_id | User | NOT NULL, `ON DELETE RESTRICT`; `(buyer_user_id,idempotency_key)` unique |
| CheckoutIdempotencyClaim.parent_order_id | ParentOrder | NOT NULL deferred FK (`DEFERRABLE INITIALLY DEFERRED`), `ON DELETE RESTRICT`; claim va ParentOrder bitta transaction’da yaratiladi |
| ParentOrder.buyer_user_id / checkout_claim_id | User / CheckoutIdempotencyClaim | NOT NULL, `ON DELETE RESTRICT`; `UNIQUE(checkout_claim_id)` va composite FK `(checkout_claim_id,buyer_user_id)` → Claim `(id,buyer_user_id)` |
| SellerOrder.parent_order_id / seller_profile_id | ParentOrder / SellerProfile | NOT NULL, ikkisi ham `RESTRICT`; `UNIQUE(parent_order_id,seller_profile_id)` |
| OrderItem.seller_order_id / seller_profile_id | SellerOrder | NOT NULL composite FK `(seller_order_id,seller_profile_id)` → `SellerOrder(id,seller_profile_id)`, `RESTRICT` |
| OrderItem.product_id / seller_profile_id; variant_id / product_id | Product / ProductVariant | NOT NULL composite FK `(product_id,seller_profile_id)` → `Product(id,seller_id)` va `(variant_id,product_id)` → `ProductVariant(id,product_id)`, `RESTRICT`; catalog archive qilinadi |
| ReservationItem.order_item_id / seller_order_id; warehouse_id / seller_profile_id; variant_id / product_id | OrderItem / Warehouse / ProductVariant | NOT NULL composite FK’lar order item, seller-owned warehouse va product-variant juftligini aynan bog‘laydi; `RESTRICT` |
| Shipment.seller_order_id / seller_profile_id; warehouse_id / seller_profile_id | SellerOrder / Warehouse | NOT NULL composite FK’lar shipment seller’i va origin warehouse seller’i bir xil bo‘lishini ta’minlaydi; `RESTRICT` |
| ShipmentItem.shipment_id / seller_order_id; order_item_id / seller_order_id | Shipment / OrderItem | NOT NULL composite FK’lar shipment va order item bir SellerOrder’dan ekanini ta’minlaydi; `RESTRICT` |
| PaymentAllocation.payment_attempt_id / parent_order_id; seller_order_id / parent_order_id | PaymentAttempt / SellerOrder | NOT NULL composite FK’lar payment va child order bir ParentOrder’dan ekanini ta’minlaydi; `RESTRICT` |
| RefundItem.refund_id / seller_order_id; order_item_id / seller_order_id | Refund / SellerOrder / OrderItem | NOT NULL composite FK’lar refund, seller child va order item scope’ini teng qiladi; `RESTRICT` |
| Return/Dispute va ledger/payout/fiscal/audit | tegishli order/seller/payment | tarixiy/financial FK’lar `RESTRICT`; parent yoki user delete cascade yo‘q |

Soft-delete/archive Product/Variant FK’ni uzmaydi. Agar qonuniy data-erasure talabi kelajakda FK’ni null qilishni talab etsa, bu alohida privacy/business qarori, snapshot sufficiency audit’i va additive migration bilan ko‘riladi; v1 default’i emas.

Seller ownership DB’da yuqoridagi composite FK’lar bilan majburiy tekshiriladi; shu juftliklar uchun parent unique target’lar additive migration’da qo‘shiladi. `seller_profile_id`, `product_id`, `seller_order_id` kabi redundant scope column’lar composite FK uchun kerak bo‘lsa ham saqlanadi. DB FK’dan tashqari service ownership check ham authentication scope’ni tekshiradi. Begona seller order/warehouse/product/variant’i relation’ga ulanmasligini PostgreSQL integration test qamrab oladi.

### 4.2 UNIQUE va CHECK

- `ParentOrder.public_order_number` UNIQUE.
- `CheckoutIdempotencyClaim.idempotency_key` NOT NULL, trim’dan keyin bo‘sh emas; `(buyer_user_id,idempotency_key)` UNIQUE; `request_hash` NOT NULL; `parent_order_id` NOT NULL va ParentOrder bilan deferred FK; ParentOrder `checkout_claim_id` UNIQUE. Claim/order/outbox atomik commit qilinadi.
- `CheckoutIdempotencyClaim(id,buyer_user_id)` composite UNIQUE; ParentOrder buyer mapping DB FK bilan tekshiriladi. Claim state allowlist `processing/completed`; claim retention ParentOrder financial history retention’i bilan bir xil, key qayta ishlatilmaydi.
- `UNIQUE(parent_order_id,seller_profile_id)` va `UNIQUE(seller_profile_id,seller_order_number)`.
- Order status, payment, refund, reservation, shipment, return, dispute, payout va ledger entry type’lari CHECK allowlist bilan cheklansin.
- Barcha quantity > 0; monetary amount ≥ 0; commission rate ≥ 0 va maksimumi `TBD`; currency v1’da `UZS`.
- Warehouse uchun `is_primary boolean NOT NULL DEFAULT false` va `UNIQUE(seller_id) WHERE is_active=true AND is_primary=true` partial index: faol primary ko‘pi bilan bitta. V1 canonical model shu; SellerProfile’da parallel primary reference yaratilmaydi. Legacy cutover oldidan faol primary borligi service’da majburiy tekshiriladi.
- `(warehouse_id,variant_id)` balance unique mavjud. Reservation allocation’larda qayta urinishga qarshi idempotency UNIQUE; active reservation qidiruvi uchun `(warehouse_id,variant_id,...)` active-set partial index (`remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')`). **Reservation’da alohida `expires_at` ustuni yoki expiry partial index’i yaratilmaydi**; expiry nomzodlari `ParentOrder(payment_expires_at, id)` partial index orqali topiladi (**B-01**).
- `PaymentAttempt(provider,provider_transaction_id)` va `WebhookEvent(provider,provider_event_id)` UNIQUE (provider identity bo‘sh bo‘lmasa). Provider refund ID ham provider scope’da UNIQUE.
- `PaymentAllocation(payment_attempt_id,seller_order_id)` UNIQUE; `Refund(parent_order_id,idempotency_key)` UNIQUE; har RefundAttempt’ning provider refund ID’si `(provider,provider_refund_id)` UNIQUE; `SellerPayout(seller_profile_id,idempotency_key)` UNIQUE va provider payout reference provider scope’da UNIQUE; `Shipment(provider,tracking_number)` UNIQUE imkon qadar.
- `ShipmentItem(shipment_id,order_item_id)` UNIQUE; `quantity > 0`. Bitta item bo‘yicha barcha ShipmentItem miqdorlari purchased minus cancelled miqdoridan oshmasligi cross-row CHECK bilan ifodalanmaydi; transaction row lock + reconciliation talab qilinadi.
- Barcha refund item miqdori/summasi qaytarilmagan purchased qty va captured, hali qaytarilmagan amount’dan oshmasin; cross-row invariant refund aggregate row lock ostida tekshiriladi.
- Har ReservationItem uchun `reserved_quantity`, `remaining_quantity`, `consumed_quantity`, `released_quantity` integer va NOT NULL; `reserved_quantity > 0`, qolgan uch miqdor `>= 0`, hamda CHECK `reserved_quantity = remaining_quantity + consumed_quantity + released_quantity`. Quantity summasi int32 chegarasidan oshmasin. Reservation lifecycle state allowlist’da `payment_pending`, `confirmed`, `partially_settled`, `released`, `expired`, `consumed`; `payment_pending` expiry majburiy, `confirmed` expiry worker tomonidan avtomatik chiqarilmaydi; `partially_settled` faqat remaining `> 0`, terminal `released/expired/consumed` esa remaining `= 0` bo‘lganda to‘g‘ri.
- `quantity_before + quantity_delta = quantity_after` va on-hand nonnegative invariant mavjud InventoryMovement’da saqlanadi. Reservation hold uchun bu jadval ishlatilmaydi.

### 4.3 Indekslar

- ParentOrder: buyer + `created_at DESC`; public number; order status + created; checkout claim unique; expiry candidate partial index `(payment_expires_at, id)` (`WHERE payment_status IN ('pending','processing')`). CheckoutIdempotencyClaim buyer/key unique va ParentOrder reference index.
- SellerOrder: seller + fulfillment status + `created_at DESC`; seller + response deadline (pending holatlar uchun partial); parent id.
- OrderItem: seller_order id; variant id faqat kerakli tarixiy query’lar uchun.
- Reservation: active reservation `(warehouse_id,variant_id)` partial index (`remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')`); parent/seller/order item lookup; idempotency unique. Reservation’da `(status,expires_at)` partial index yaratilmaydi (**B-01**).
- Payment: parent + created; provider transaction unique; webhook provider/event unique; pending reconciliation index.
- Shipment: seller order + status; courier + status; provider + tracking unique; pickup/delivery deadline indexes.
- Refund/Return/Dispute: parent/seller/status + created/deadline; provider refund ID unique.
- SellerLedger: seller + created desc; seller + entry type + created; idempotency unique. Payout seller + state + created.
- Outbox: `status,next_attempt_at` partial index; event idempotency unique.
- Har index real query filter/sort bilan bog‘lanadi; katta jadvalda index qurish strategiyasi deployment rejasida ko‘rsatiladi.

`InventoryReservationEvent(reservation_item_id,operation_key)` UNIQUE; `SellerPayout(seller_profile_id,idempotency_key)` va `(provider,provider_payout_id)` UNIQUE; `Refund(parent_order_id,idempotency_key)` va `(provider,provider_refund_id)` UNIQUE. `OrderItem`ning tarixiy `product_id`/`variant_id`lari hamda `seller_profile_id` immutable. Composite FK target’lari uchun `(id,seller_profile_id)`, `(id,product_id)`, `(id,parent_order_id)`, `(id,seller_order_id)`, `(id,buyer_user_id)` va `(id,seller_id)` unique constraint’lari tegishli parent table’larda oldindan qo‘shiladi. Reservation counter equation’iga CHECK qo‘yiladi; shipment/refund allocation total’i kabi cross-row qiymatlar parent/order row lock ostidagi transaction va reconciliation bilan tekshiriladi.

Cross-row invariant’lar DB CHECK bilan ifodalanmaydigan joyda transaction/lock protokoli va reconciliation query majburiy bo‘ladi.

## 5. Pul turi, summa va yaxlitlash

- V1 currency `UZS`, pul unit’i butun so‘m. Narx snapshot’i va order totals `numeric(20,0)` yoki diapazoni tasdiqlangan mos integer bilan saqlanadi. PostgreSQL numeric/bigint driver’dan string kelishi mumkin; TypeScript’da `BigInt` yoki validatsiyalangan decimal string ishlatiladi. Katta pul qiymati `number`ga jim cast qilinmaydi.
- REST JSON’da pul qiymatlari decimal string sifatida qaytariladi (`"123450"`); JSON BigInt obyektini to‘g‘ridan-to‘g‘ri serialize qilmaydi. Barcha input/output formatlari DTO’da bir xil bo‘ladi.
- Formulalar:
  - `gross_line = unit_price_snapshot × quantity`.
  - `net_line = gross_line − allocated_item_discounts`.
  - `parent_items_subtotal = SUM(net_line)`.
  - `delivery_total = SUM(shipment.delivery_fee_snapshot)`.
  - `grand_total = parent_items_subtotal + delivery_total + tax_total` (tax qoidasi tasdiqlanmaguncha tax total 0/yo‘q; tax behavior `TBD`, nol stavka deb taxmin qilinmaydi).
  - Parent totals seller totals bilan, seller totals esa item/shipment detail’lari bilan transaction va reconciliation’da teng bo‘lishi shart.
- Marketplace/seller promo discount’lari eligible OrderItem’lar orasida pro-rata taqsimlanadi. Integer qoldiq yo‘qolmasligi uchun largest-remainder usuli; fractional remainder teng bo‘lsa immutable `order_item_id` tartibi bilan qoldiq so‘m beriladi. Original discount va taqsimot snapshot qilinadi.
- Refund mahsulot summasida order-time net amount va order-time discount allocation ishlatiladi; joriy promo/priceni qayta o‘qib hisoblamaydi. Qisman unit refund rounding qoidasi item/quantity darajasida snapshot calculation version bilan belgilanadi; qaytarilgan summa total cap’dan oshmasin.
- Commission stavkasi checkout’da freeze qilinadi. `commission_rate_snapshot` exact integer basis point yoki ekvivalent fixed-scale representation’da bo‘ladi. PROJECT_CONTEXT’dagi yakuniy commission’ni butun UZS so‘mga pastga (`floor`) yaxlitlash saqlanadi; oraliq hisoblarda yaxlitlash yo‘q. **Commission base** (mahsulot net summasi, delivery fee va boshqa qismga qo‘llanishi) hamda refund reverse formula policy konfiguratsiyasi `TBD`; checkout policy version va hisoblangan component’larni snapshot qiladi.
- `Number.MAX_SAFE_INTEGER`dan katta qiymat API’da string orqali xavfsiz uzatiladi. DB numeric chegarasidan oshish yoki noto‘g‘ri format 4xx validation/conflict; wrap, truncation yoki lossy cast mumkin emas.

## 6. Checkout quote, consent va order yaratish

### 6.1 Quote

`POST /checkout/quotes` buyer cart’ini serverdan qayta o‘qib quote yaratadi. Client price, seller, stock, commission yoki delivery amount yubormaydi.

Quote quyidagilarni snapshot/hash qiladi:

- buyer ID va cart fingerprint/version;
- har item product/variant ID, seller ID, miqdor, product/variant ko‘rinadigan snapshot, amaldagi unit price, eski ko‘rilgan price bo‘lsa u, discount/promo breakdown va line total;
- har bir variantning mavjud/yo‘qligi va unavailable sabab;
- seller grouping;
- warehouse → variant → quantity allocation;
- har Shipment uchun delivery method, route/ETA/tariff version, fee;
- commission policy version/rate snapshot;
- buyer-owned address snapshot/reference va address revision, currency, totals;
- `quote_id`, canonical payload hash, created/expiry timestamp, calculation version va buyer address revision.

Quote read-only; stock hold qilmaydi. Route/delivery provider’lar quote vaqtida tashqarida chaqiriladi. Quote TTL `TBD`; TTL tugasa refresh shart. Pricing/routing servis ishlamasa order uchun taxminiy fee ishlatilmaydi.

### 6.2 Buyer consent

- Savat item’idan biri mavjud bo‘lmasa, uni jim tashlab ketish yo‘q. Quote unavailable line’larni ko‘rsatadi. Buyer “faqat mavjud tanlangan item’lar bilan davom etish”ni explicit item ID ro‘yxati bilan tasdiqlashi yoki checkout’ni bekor qilishi mumkin. Cart’ning qolgan item’lari o‘chirilmaydi.
- Narx o‘zgargan bo‘lsa eski va yangi qiymat ko‘rsatiladi; buyer aynan quote’dagi yangi qiymatga rozilik beradi.
- Rozilik quote ID/hash va item selection’ga bog‘lanadi. Request’ni client qayta hisoblamaydi.
- Quote checkout vaqtida expiry, buyer ownership, cart fingerprint, selected items, hash va pricing snapshot bilan tekshiriladi. Muhim qiymatlar final transaction ichida qayta o‘qiladi. Narx, availability, allocation yoki delivery fee farq qilsa, order yaratilmaydi; yangi quote va rozilik talab qilinadi.

### 6.3 Checkout transaction algoritmi

1. Buyer JWT/role tekshiriladi; `Idempotency-Key` trim qilinib non-empty/format/length bo‘yicha validatsiya qilinadi. Yo‘q yoki bo‘sh qiymat `400`.
2. Canonical request hash serverda quote ID/hash, explicit consent, selected cart item IDs va checkout command’ning o‘zgartiriladigan barcha field’laridan barqaror serialization bilan hosil qilinadi. Client yuborgan hash authoritative emas.
3. ParentOrder UUID oldindan generatsiya qilinadi. Bitta TypeORM transaction’da `(buyer_user_id,key)` uchun CheckoutIdempotencyClaim `INSERT ... ON CONFLICT DO NOTHING RETURNING` atomik bajariladi; claim ParentOrder ID’ga deferred FK bilan reference qiladi. Claim, ParentOrder, reservation, PaymentAttempt va payment outbox bitta transaction’da commit qilinadi; state `processing` va result ParentOrder’ga bog‘lanadi. Unique conflict’da ikkinchi insert birinchi transaction yakunini kutadi: commit bo‘lsa yutqazgan so‘rov yangi transaction/snapshot’da claim’ni o‘qib, hash boshqa bo‘lsa `409`, hash teng bo‘lsa mavjud in-progress/completed result qaytaradi; birinchi transaction rollback bo‘lsa keyingi insert claim’ni yutib oqimni bajarishi mumkin. Validation/stale-quote xatosi claim bilan birga rollback bo‘ladi; yangi quote bilan qayta urinishga durable claim to‘sqinlik qilmaydi. Claim yutmagan transaction order yoki payment outbox yaratmaydi.
4. Claim yutgan transaction quote expiry/ownership/hash’ni tekshiradi, so‘ng Cart row va CartItem row’larini ID ascending tartibida lock qiladi; cart fingerprint quote bilan tengligi tekshiriladi. Parallel cart update bo‘lsa `409` + yangi quote.
5. Yangi checkout’da ParentOrder/payment/refund aggregate hali yo‘q, shuning uchun existing-order class skip qilinadi. Boshqa order-scoped command’larda §22.2 hierarchy shu nuqtada, SellerProfile’dan oldin lock qilinadi.
6. Barcha kerakli SellerProfile rows UUID ascending lock/re-read qilinib seller approved/active/non-archived holati qayta tekshiriladi; keyin Warehouse rows ID ascending tartibida lock qilinadi.
7. Zarur Category/ancestor rows ID ascending tartibida lock/re-read qilinadi. Category Product’dan oldin olinadi, chunki Product INSERT FK validation implicit Category key-share lock olishi mumkin. Keyin Product, ProductRevision, Variant va boshqa Product child rows §22.2 fixed order’da lock qilinib holati qayta tekshiriladi.
8. InventoryBalance pair’lari `(warehouse_id,variant_id)` ascending tartibida lock/re-read qilinadi; existing Reservation/ReservationItem rows kerak bo‘lsa Balance’lardan keyin lock qilinadi.
9. Current price, discounts, promo limits, commission policy, available stock, chosen warehouse allocation, delivery quote version va buyer-owned address revision/snapshot yana tekshiriladi. Quote’dagi manzil snapshot’i o‘zgargan yoki address revision boshqa bo‘lsa rollback + yangi quote; network route call transaction ichida qilinmaydi.
10. Har bir balance uchun `available = on_hand − active_reserved` hisoblanadi; allocation quantity yetmasa butun checkout rollback bo‘ladi. Qisman checkout faqat buyer quote’da tasdiqlagan item set bo‘yicha bajariladi.
11. ParentOrder, SellerOrder, OrderItem, Reservation/ReservationItem, PaymentAttempt va Ledger/Outbox yozuvlari barcha oldingi lock class’lardan keyin yaratiladi. Checkout claim/hash unique; faqat claim yutgan transaction payment intent uchun bitta outbox event yaratadi.
12. Faqat tasdiqlangan va sotib olingan CartItem’lar shu transaction’da o‘chiriladi; ular yuqorida lock qilingan, oldingi class’ga qaytilmaydi. Boshqa/unavailable item’lar qoladi.
13. Transaction commit qilinadi. Payment provider, email, SMS, routing yoki notification chaqiruvlari shu transaction ichida bo‘lmaydi.
14. Faqat outbox worker payment provider’ga order total uchun provider idempotency key bilan intent/capture flow’ni boshlaydi; HTTP request/response faqat worker bajaradi. Provider response DB’da alohida qisqa transaction bilan qayd qilinadi. Retry ayni event va provider key’dan foydalanadi; UI `processing/pending` result’ni ko‘radi.

Har qanday exception order, item, reservation, payment attempt/outbox va cart update’larini birga rollback qiladi. DB transaction ichida boshqa connection/query manager ishlatish taqiqlanadi.

## 7. Multi-warehouse allocation algoritmi

### 7.1 Input va eligibility

Allocation seller doirasida alohida bajariladi; boshqa seller warehouse’idan stock ishlatib bo‘lmaydi. Input — tasdiqlangan SellerOrder line’lari (`variant_id`, requested quantity, warehouse inventory mode), buyer delivery address va buyer tanlagan/rozilik bergan delivery options.

Candidate warehouse:

- shu seller’ga tegishli;
- `is_active=true`, valid address/coordinates va delivery zone’da;
- variant warehouse inventory source’da;
- warehouse balance mavjud;
- `available_quantity = on_hand − active_reserved` musbat.

Legacy stock candidate emas. Missing coordinate, routing path yoki delivery quote bo‘lsa warehouse candidate yaroqsiz; taxminiy geographic/Haversine masofa bilan final narx berilmaydi.

### 7.2 Feasible plan va ranking

Har bir line `l` va warehouse `w` uchun integer allocation `x[w,l] ≥ 0`; har line’da `SUM_w x[w,l] = requested_quantity[l]`; har warehouse/variant’da `SUM_l x[w,l] ≤ available[w,variant]`. Nol allocation’lar tashlanadi. Har bir seller+warehouse+delivery method bo‘yicha bitta Shipment hosil bo‘ladi; line bir necha warehouse’ga bo‘linishi mumkin.

Har feasible plan uchun routing API real automotive route va DeliveryPricing policy bo‘yicha shipment fee va ETA hisoblaydi. Plan’lar lexicographic ranking:

1. Buyer uchun jami delivery fee eng kam.
2. Jami fee teng bo‘lsa delivery tezligi/ETA bo‘yicha eng yaxshi plan.
3. Yuqoridagilar teng bo‘lsa warehouse va Shipment soni kam.
4. Barqaror tie-break: warehouse priority, keyin warehouse UUID, keyin variant UUID tartibi.

“Tezlik”ni solishtiruvchi aniq ETA metric’i (eng kech shipment ETA yoki aggregate ETA), routing provider va optimization limits `TBD`; code implementation bu parametrlarni versionlangan konfiguratsiyadan oladi. Default yoki fallback qiymat bilan provider failure yashirilmaydi.

### 7.3 Search limit va final revalidation

- Candidate warehouse soni, maksimal shipment soni, branch/search node budget va quote timeout konfiguratsion texnik parametrlar; aniq qiymatlar `TBD`.
- Search limiti tugasa, tizim optimal/valid plan topilgan deb ko‘rsatmaydi; quote `503 ALLOCATION_LIMIT_REACHED` retryable error bilan qaytadi va hech qanday stock band qilinmaydi. `422 NO_FEASIBLE_ALLOCATION` faqat search to‘liq yakunlanib feasible plan topilmaganda qaytadi.
- Quote plan’i final checkout’da balance row locks ostida qayta tekshiriladi. Yetarli stock qolmagan bo‘lsa, boshqa plan’ni buyer roziligisiz almashtirmaydi; yangi quote talab qiladi.
- Shipment fee per shipment alohida snapshot; ParentOrder’da shipment fee’lar yig‘indisi. `OrderItem`ning shipment allocation’lari jami ordered/cancelled quantity’dan oshmaydi.

## 8. Inventory reservation lifecycle va stock invariant

### 8.1 Quantity model

Har `(warehouse_id,variant_id)` uchun:

`available_quantity = on_hand_quantity - active_reserved_quantity`

Har ReservationItem quyidagi counter’larni saqlaydi: `reserved_quantity`, `remaining_quantity`, `consumed_quantity`, `released_quantity`. Har bir counter integer; `reserved_quantity > 0`, qolgan counter’lar manfiy emas va doim `reserved_quantity = remaining_quantity + consumed_quantity + released_quantity`. Counter update’lari conditional update/CHECK bilan tekshiriladi. `active_reserved_quantity` — `payment_pending`, `confirmed` yoki `partially_settled` bo‘lgan allocation’larning `remaining_quantity` yig‘indisi; `partially_settled` faqat `remaining_quantity > 0` bo‘lsa active hisoblanadi. `released`, `expired`, `consumed` terminal allocation’da `remaining_quantity=0`.

- `on_hand_quantity` fizik ombordagi, hali dispatch qilinmagan miqdor.
- Checkout reservation `on_hand_quantity`ni kamaytirmaydi; shu bilan parallel checkout’lar uchun available’ni band qiladi.
- Negative adjustment/transfer-out faqat ayirilgandan keyin `on_hand >= active_reserved` qolsa ruxsat etiladi. Barcha stock writer’lar balance row lock ostida active `remaining_quantity`ni qayta hisoblaydi.
- **Aggregate SQL xavfsizligi (M-01 / O-11):** active sum hisoblash yagona `ReservationService`/`Repository`da markazlashtiriladi; `InventoryBalance` qatorlarini takroriy `LEFT JOIN` orqali ko‘paytirib yuborish (fan-out) taqiqlanadi — oldindan agregatsiya (pre-aggregated subquery/CTE) yoki alohida correlated scalar subquery va `COALESCE(..., 0)` qo‘llanadi. `available_quantity < 0` bo‘lsa, integrity xatosi sifatida qayd etiladi va operatsiya rad qilinadi.
- Receipt/positive adjustment on-hand’ni oshiradi; yangi stock avtomatik hech qaysi orderga ajratilmaydi.
- Mavjud int32 inventory chegaralari saqlanadi; addition/aggregate hisoblari numeric/BigInt’ga xavfsiz parse qilinib, DB chegarasidan oldin tekshiriladi.

### 8.2 Reservation state transitions

`payment_pending` (checkout commit’da yaratiladi; mustaqil `expires_at` saqlanmaydi — yagona to‘lov muddati `ParentOrder.payment_expires_at = DB time + 15 minutes`, **B-01**, *Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda*) →

> **Status mapping (H-04 / H-01 aniqligi):** Reservation uchun canonical kutish statusi `payment_pending`. U `ParentOrder.payment_status IN ('pending', 'processing')` va `SellerOrder.fulfillment_status = 'awaiting_payment'` holatlariga mos keladi; uchala jadvalning status allowlist’i bir-biridan mustaqil saqlanadi.

- full payment webhook tasdiqlansa: bitta tranzaksiyada tegishli `SellerOrder` va `Reservation` yozuvlari `confirmed` holatiga o‘tadi; reservation seller workflow/fulfillment tugaguncha yoki tegishli quantity boshqa terminal yo‘lga o‘tguncha saqlanadi;
- payment `ParentOrder.payment_expires_at` muddatida to‘liq bo‘lmasa (`clock_timestamp() >= payment_expires_at`, teng vaqt ham muddati tugagan): ParentOrder/tegishli SellerOrder’lar terminal cancel/expired, to‘lanmagan reservation’lar `expired/released`; hech qanday on-hand decrement bo‘lmaydi;
- buyer/admin/seller cancellation yoki seller rejection: jo‘natilmagan `remaining_quantity` atomik `released_quantity`ga qo‘shiladi va remaining kamayadi; qisman bo‘lsa `partially_settled`, nol bo‘lsa tegishli terminal state;
- shipment pickup/dispatch: aynan shipment quantity `q` uchun `remaining -= q`, `consumed += q`; on-hand decrement + `sale_decrement` InventoryMovement + InventoryReservationEvent bitta transaction’da yoziladi. `q <= remaining_quantity` bo‘lmasa conflict;
- qaytgan tovar seller tomonidan tekshirilib sellable deb qabul qilinsa: `return_restock` movement bilan on-hand qayta oshadi. Return kelguncha reserved yoki on-hand deb qayta sanalmaydi.

Payment expiry faqat `payment_pending` statusiga tatbiq qilinadi. `confirmed` reservation 15 minutdan keyin expiry qilinmaydi. SellerOrder bir necha shipmentga bo‘linganda har allocation quantity mustaqil consume/release qilinadi. Expiry `remaining`ning hammasini `released`ga o‘tkazadi; allaqachon `consumed` yoki `released` miqdor qayta o‘zgarmaydi. Payment webhook yutgan bo‘lsa `confirmed`; expiry yutgan bo‘lsa late success orderni qayta ochmaydi va refund/reconciliation event chiqaradi.

**Reservation quantity transition jadvali:**

| Hodisa | Counter delta | Stock/ledger ta’siri |
|---|---|---|
| Checkout hold `q` | reserved `+q`, remaining `+q` | on-hand o‘zgarmaydi; hold event yoziladi |
| Payment confirm | counter o‘zgarmaydi | status `confirmed`; Reservation’dan expiry worker orqali alohida `expires_at` tekshiruvi olib tashlangan, `ParentOrder.payment_expires_at` tekshiruvi saqlanadi (tasdiqlangandan keyin 15 daqiqalik deadline ushbu hold’ni bo‘shatmaydi) |
| Partial cancel/reject `q` | remaining `-q`, released `+q` | on-hand o‘zgarmaydi; release event va refund workflow alohida |
| Expiry | barcha remaining’ni released’ga ko‘chiradi | on-hand o‘zgarmaydi; expired/release event |
| Shipment consume `q` | remaining `-q`, consumed `+q` | on-hand `-q`, sale movement va consume event atomik |
| Return accepted/sellable | reservation counter o‘zgarmaydi | tekshiruvdan keyin on-hand `+q` va return_restock movement; return event |

Har satr reservation item row lock va idempotent operation key bilan bitta transaction’da bajariladi. Partial shipment/cancel ketma-ket yoki parallel kelganda ikkinchi transition yangi remaining’ni qayta o‘qib, yetarli bo‘lmasa conflict qaytaradi.

### 8.3 InventoryMovement bilan bog‘liqlik

Mavjud `inventory_movements` append-only on-hand change audit’i bo‘lib qoladi: receipt, sale decrement, cancellation/return restore va transfer kabi fizik balans o‘zgarishlari. **Alohida `WarehouseReceipt` jarayoni (O-10 / M-02):** post-cutover stock kirimi qabul hujjati (`warehouse_receipts`), qatorlari (`warehouse_receipt_items`), miqdorlari va `InventoryMovement` (`receipt` turi) bog‘lanishi bilan bajariladi; `adjustInventory()` inventarizatsiya farqi va qo‘lda tuzatish uchun qoladi (*Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda*; status mashinasi/API/migration `TBD`). Reservation hold/confirm/release on-hand’ni o‘zgartirmaydi. `InventoryReservationEvent` alohida append-only journal bo‘lib, operation key, old/new counter snapshot yoki delta, event type, actor/reason, order/reservation/allocation reference, timestamp va correlation ID saqlaydi. Counter update va event INSERT bir transaction’da; event INSERT muvaffaqiyatsiz bo‘lsa counter update ham rollback bo‘ladi. Har fizik consumption/restock `InventoryMovement` idempotency key va old/new balance bilan shu transaction’da yoziladi.

### 8.4 Expiry worker

- Durable job/outbox yoki tanlangan queue orqali `ParentOrder` jadvalidan `payment_status IN ('pending','processing') AND payment_expires_at <= clock_timestamp()` shartiga mos nomzodlarni lock’siz topadi (**B-01**, **H-04**). Reservation’da mustaqil `expires_at` ustuni yo‘q.
- Worker candidate ID’larni lock’siz topadi; har candidate uchun **`ParentOrder → SellerOrder → Balance → Reservation`** tartibida (to‘liq §22.2 global hierarchy ichida) transaction ochadi va reservation item’ni balance lock’dan keyin lock qiladi. Parallel worker bir xil candidate’ni tanlasa ParentOrder lock serializatsiya qiladi; stale item’ni conditional update rad etadi. Reservation row’ni ParentOrder’dan oldin `SKIP LOCKED` bilan lock qilish taqiqlanadi.
- Order/payment/reservation statuslari lock olinganidan keyin qayta tekshiriladi; deadline tekshiruvi PostgreSQL **`clock_timestamp() >= payment_expires_at`** orqali bajariladi (teng vaqt ham muddati tugagan hisoblanadi). Conditional transition faqat Reservation `payment_pending` va `ParentOrder` hali to‘lanmagan bo‘lsa.
- Reservation release, Parent/SellerOrder cancel, cart behavior, partial captured amount refund request va outbox event atomik/idempotent bo‘ladi.
- Worker process crash/retry’da bir xil reservation ikkinchi marta bo‘shatilmaydi; har bir event idempotency key bilan yoziladi. Worker lease, retry, backoff, DLQ va alert sozlamalari `TBD` (**D-06**).

## 9. Legacy stock va primary warehouse cutover

### 9.1 Primary warehouse invariant

- **O-04 dizayn qarori qabul qilingan; implementatsiya/migration/test ochiq:** canonical model `warehouses.is_primary BOOLEAN NOT NULL DEFAULT false`; `SellerProfile`da parallel primary reference bo‘lmaydi. Faol primary’lar uchun `UNIQUE(seller_id) WHERE is_active=true AND is_primary=true` partial unique index ishlatiladi. Yangi additive migration’da mavjud Warehouse’lar `false` bo‘lib qoladi; ulardan birortasi avtomatik primary qilinmaydi. Mavjud seller uchun primary tanlash alohida tekshiruv va nazoratli operatsiya bilan bajariladi. Bu matn mustaqil DBA review yoki production konfiguratsiyasi tasdig‘i emas.
- Primary almashtirish `SellerProfile` lock va bitta transaction ichida bajariladi (**O-04 / H-03**): partial unique index deferrable bo‘lmagani uchun **avval eski primary’da `is_primary=false`, keyin yangi faol omborda `is_primary=true`** belgilanadi. Avtomatik primary almashtirish yo‘q. Eski primary Warehouse’da faol Reservation mavjud bo‘lsa, almashtirish yoki deaktivatsiya **bloklanadi**. Reservation hali implementatsiya qilinmagani uchun bu blok qoidasi saqlanadi, uning integratsion PostgreSQL testi Reservation bosqichida bajariladi.
- **O-06 dizayn qarori qabul qilingan; implementatsiya/test ochiq:** yangi seller profili yaratilganda bitta Warehouse atomik yaratiladi, `is_primary=true`, `is_active=false`. Uni faollashtirishdan oldin Warehouse ma’lumoti tekshiriladi. Joriy `CreateWarehouseDto` va `Warehouse` modeli talab qiladigan maydonlar `name`, `address`, `latitude`, `longitude`; `ApplySellerProfileDto`da Warehouse ma’lumotlari hozir yo‘q, shu sabab ariza DTO’si ushbu mavjud maydonlarni qabul qiladigan qilib kengaytirilishi kerak. Yangi wrapper/property nomi bu qaror bilan belgilanmaydi. Faollashtirish faqat vakolatli Platform Administrator tomonidan amalga oshiriladi; joriy warehouse admin yo‘li `admin` roli va `warehouses.admin.manage` permission’idan foydalanadi, alohida `platform_admin` role/permission mavjud emas.

### 9.2 Cutover tartibi

1. **O-02 dizayn qarori qabul qilingan; implementatsiya/migration/test ochiq:** seller cutover holati `seller_profiles.inventory_cutover_completed BOOLEAN NOT NULL DEFAULT false` ustunida saqlanadi; mavjud sellerlar `false` bilan backfill qilinadi. Seller’da faol primary Warehouse borligi va uning barcha legacy Variantlari to‘liq migratsiya qilinishi tekshiriladi. Faqat shu shartlar bajarilganda flag `true` qilinadi; flag va legacy inventory migration bitta atomik transaction ichida commit qilinadi. Qisman migration cutover’ni yakunlamaydi. Legacy preview seller va primary Warehouse bo‘yicha ko‘rsatiladi.
2. **Yangi seller (0 ta legacy Variant, H-01):** faol primary Warehouse tasdiqlangach, legacy Variant mavjud bo‘lmasa bo‘sh migratsiya muvaffaqiyatli hisoblanadi va cutover yakunlanishi mumkin.
3. **Mavjud seller (H-01):** barcha legacy Variantlar tekshirilib, **to‘liq seller-level migratsiya** muvaffaqiyatli tugagandagina cutover amalga oshiriladi; qisman migratsiya cutover holatini yoqmaydi; migratsiya xatosida cutover holati o‘zgarmaydi. Barcha jarayon `SellerProfile` lock va bitta atomik transaction ichida bajariladi.
2. Preview har variantning `variantId`, `legacyStock` va inventory source’ini ko‘rsatadi; seller aniq snapshot/hash bilan tasdiqlaydi.
3. Migration transaction seller row’ni `pessimistic_write` lock qiladi; aynan lock olingan seller statusi approved/active/non-archived ekanini tekshiradi.
4. Keyin primary warehouse, seller products, variantlar va warehouse balance’lar deterministic tartibda lock qilinadi. Lock ostidagi legacy variant to‘plami preview’dagi to‘liq tasdiqlangan to‘plam bilan mos kelishi, har bir joriy `v.stock` tasdiqlangan `legacyStock`ga teng bo‘lishi kerak. Farq, yangi variant, yo‘qolgan variant yoki takrorlangan ID bo‘lsa rollback + conflict; hech qanday opening movement yozilmaydi.
5. Har variant uchun primary warehouse’da zero balance yaratilib, opening balance movement (`before=0`, `delta=confirmed stock`, `after=confirmed stock`) va inventory source flip bitta transaction’da bajariladi. Ledger sum balance bilan tekshiriladi. Takroriy ayni confirmation idempotent replay; boshqa miqdor conflict.
6. Mavjud `migrateLegacyStock()` transaction/seller lock mexanizmi bilan moslashiladi; eski migration o‘zgartirilmaydi.

### 9.3 Cutover’dan keyingi yangi variantlar

- Checkout hech qachon `ProductVariant.stock` legacy qiymatiga fallback qilmaydi.
- Seller cutover’dan keyin yaratilgan variant warehouse-managed bo‘ladi (`inventory_source='warehouse'`, legacy stock 0). Stock faqat `WarehouseReceipt` (yoki inventarizatsiya farqi/qo‘lda tuzatish uchun `adjustInventory()`) flow orqali kiritiladi (**O-10 / M-02**).
- **Cutover’dan keyin `stock > 0` rad etish (O-03, H-02):** `createProduct`/`addVariant` va yangi Variant yaratadigan Revision’larda `stock > 0` yuborish rad etiladi; qiymatni avtomatik `0` ga normalizatsiya qilish taqiqlanadi (`stock=0` yoki maydon yo‘qligi qabul qilinadi). Cutover’dan oldin tayyorlangan (stage qilingan), ammo cutover’dan keyin tasdiqlanadigan Revision’ga tasdiqlash paytidagi cutover qoidalari qo‘llanadi — tuzatilmaguncha tasdiqlanmaydi. Error kodi (`400` vs `409`) `TBD`.
- **`approveRevision` lock va recheck (L-02, O-12):** `SellerProfile` lock va cutover holatini qayta tekshirish `approveRevision` bosqichida bajariladi (stage bosqichi emas). Cutover hali tugamagan seller uchun yangi product/variant legacy bo‘lishi mumkin, lekin checkout’da sellable emas. Cutover’dan keyin yangi legacy variant yaratishga service guard qo‘yiladi.
- **Legacy stock endpointlar (O-07):** cutovergacha ishlashi mumkin; cutoverdan keyin `changes.stock !== undefined` rad etiladi (`updateVariantOperations()` stock guard xatosida butun transaction rollback qilinadi; stock bo‘lmagan yangilanishlar o‘tadi).
- Legacy product/variant list’i nol bo‘lmaguncha seller checkout’ga qo‘shilmaydi yoki tegishli legacy item’lar explicit unavailable bo‘ladi; global checkout qisman davom etishi faqat buyer explicit consent qilganda.
- Primary warehouse bo‘lmasa legacy migration rad etiladi; stock boshqa warehouse’ga yashirincha yo‘naltirilmaydi.

## 10. Payment modeli va lifecycle

### 10.1 Umumiy to‘lov talabi

- Buyer bitta ParentOrder total’ini bir marta to‘liq to‘laydi. PaymentAttempt provider’ga xos bo‘ladi; provider muvaffaqiyatsiz bo‘lsa 15 daqiqalik umumiy payment deadline ichida buyer qayta urinadi.
- Split tender/partial capture v1’da majburiy emas. Order faqat ParentOrder `grand_total_amount` to‘liq va aynan to‘langan provider-confirmed bo‘lsa `paid`. Underpayment order’ni paid qilmaydi; reconciliation/refund policy bo‘yicha ishlanadi. Overpayment hech qachon seller fulfillment’ni o‘z-o‘zidan oshirmaydi; excess refund/reconciliation’ga o‘tadi.
- Bir parent uchun bir vaqtning o‘zida bittadan ortiq active provider attempt ochilmasin. Muvaffaqiyatsiz yoki definitively expired attempt’dan keyin boshqa provider bilan retry mumkin. Unknown/timeout javobida provider transaction reconciliation bo‘lmaguncha yangi charge yaratish bloklanishi mumkin.
- Provider marketplace split settlement’ni qo‘llashi shart emas. `PaymentAllocation` ichki ledger allocation’dir, provider settlement guarantee emas.

### 10.2 Payment states

PaymentAttempt: `created`, `pending`, `processing`, `succeeded`, `failed`, `cancelled`, `unknown_reconciliation`.

ParentOrder `payment_status`: `pending`, `processing`, `paid`, `failed`, `expired`, `partially_refunded`, `refunded`, `reconciliation_required`.

Allowed transitions provider adapter mapping table bilan cheklanadi; client callback yoki redirect’ning o‘zi payment success hisoblanmaydi.

### 10.3 Webhook va race policy

- Har webhook provider-specific signature verification, timestamp/replay policy, merchant/order reference, amount/currency va provider transaction identity tekshiruvlaridan o‘tadi.
- Raw request body signature talab qilinsa verificationdan oldin saqlanadi; secret, raw PII va token log qilinmaydi.
- Inbox’da provider+event ID unique; duplicate event avvalgi natijani qaytaradi. Har event ParentOrder/payment rows lock ostida qayta ishlanadi.
- Expiry va success bir vaqtda kelsa ParentOrder row lock va DB time bo‘yicha yagona terminal qaror chiqariladi. Deadline’dan oldin provider success tasdiqlansa `paid`; expired/cancelled bo‘lgach kelgan success orderni qayta ochmaydi, reservation’ni qayta band qilmaydi va avtomatik idempotent refund/reconciliation outbox event yaratadi.
- Provider timeout/unknown success’ni failed deb taxmin qilinmaydi. Provider status query/reconciliation worker final natijani topadi.
- Checkout claim `processing` holatida order/payment result’ni idempotent qaytaradi; outbox payment-init event’ining natijasi aniq persist bo‘lgach, ParentOrder/claim result bir transaction’da yangilanadi. Unknown provider holatida claim/order qayta yaratilmaydi; reconciliation ayni ParentOrder’ni yangilaydi.

### 10.4 Payment allocation

- PaymentAllocation har SellerOrder uchun ichki payment amount snapshot qiladi; alohida shipment fee included/excluded siyosati payment total bilan bir xil equation’da ko‘rsatiladi.
- Allocation summalari ParentOrder paid total’iga teng bo‘lishi shart. Cross-row total DB CHECK bilan kafolatlanmaydi: ParentOrder lock ostidagi transaction va nightly/on-demand reconciliation tekshiradi.
- To‘lov SellerOrder’lar bo‘yicha ichki ajratiladi; sellerga payout bu bosqichda avtomatik jo‘natilmaydi.

## 11. Refund, cancellation va Return

- Refund provider tasdig‘igacha `pending/processing`; provider tasdig‘idan keyin `succeeded`. States: `pending`, `processing`, `succeeded`, `failed`, `retry_scheduled`, `cancelled`.
- Har refund logical request, RefundItem allocation va har provider attempt alohida saqlanadi. Idempotency takroriy charge qaytarishni to‘xtatadi.
- Har logical Refund bitta SellerOrder uchun yaratiladi; ParentOrder-wide cancellation yoki late-payment refund’i kerak bo‘lsa child SellerOrder’lar bo‘yicha alohida Refund’lar va provider attempts yaratiladi. Ularning yig‘indisi bitta captured ParentOrder amount cap’idan oshmaydi.
- Bir SellerOrder reject/timeout bo‘lsa faqat shu child order bekor qilinadi; aynan shu child total’i bo‘yicha refund, reservation release va buyer notification boshlanadi. Boshqa seller children davom etadi.
- Mijoz/seller cancellation before courier pickup: jo‘natilmagan allocation reservation’i bo‘shatiladi; to‘langan item/fee bo‘yicha refund qoidasi qo‘llanadi. Seller aybi yoki courier delivery failure bo‘lsa item va outbound delivery fee to‘liq qaytarilishi talab qilinadi.
- Partial cancel’da cancelled quantity, original item discount allocation va fee refund amount snapshot hisoblanadi. Courier pickup’dan keyingi return/cancel return workflow’dan o‘tadi; fizik mahsulot kelib tekshirilmaguncha stock restock qilinmaydi.
- Return item/order policy buyer’ga checkout vaqtida snapshot qilinadi. Return window delivered timestamp’dan boshlanadi. Category policy qiymatlari va qonuniy istisnolar admin tomonidan boshqariladi, amaldagi qonunchilik bilan tekshiriladi.
- Seller return’ni ko‘rib chiqadi; admin dispute/exception’da qaror qiladi. Seller qabul qilib, inspection natijasini yozgandan keyin refund provider jarayoni boshlanadi. Yaroqli tovar `return_restock` bilan qaytariladi; shikastlangan/yaroqsiz mahsulot qoldiqka qo‘shilmaydi.
- Refund sum `captured_amount - succeeded_refund_amount - active_reserved_refund_amount`dan oshmaydi; `active_reserved_refund_amount` — `pending`, `processing`, `retry_scheduled` RefundAttempt’lar uchun providerga yuborilgan yoki yuborilishi mumkin bo‘lgan summalar yig‘indisi, har logical refund faqat bir marta sanaladi. `failed/cancelled` reserve’dan chiqariladi, `succeeded` succeeded sum’da qoladi. Har item’da refunded qty purchased minus prior canceled/refunded qty’dan oshmaydi. Refund request’lar Parent/SellerOrder lock ostida ketma-ketlashtiriladi.
- Agar keyinchalik split tender tasdiqlansa, source allocation va rounding tartibi alohida extension bo‘ladi. V1 single-full-payment’da refund dastlabki muvaffaqiyatli payment source’iga yuboriladi.
- Bir multi-seller ParentOrder’da ayrim child refund provider attempt’i muvaffaqiyatli, boshqasi unknown yoki failed bo‘lsa, har logical child refund mustaqil idempotent state’da qoladi; barcha child refund natijalari reconcile bo‘lmaguncha aggregate refund yakunlangan deb belgilanmaydi. Provider partial-failure va batching limitlari tasdiqlanmaguncha avtomatik multi-seller refund flag’i o‘chiq.
- Refund delivery fee va return transport xarajati sababi bilan ajratiladi. Mijozning ixtiyoriy return’ida outbound delivery refund qilinmaydi; seller aybi yoki courier yetkazib bera olmaganida to‘liq qaytariladi. Pickup’dan keyingi return transport xarajatini aybdor tomon qoplaydi; ayb noaniq/aralash bo‘lsa admin evidence-based qaror beradi. Aniq pro-rata aralash ayb formulasi `TBD`.
- Manual external refund tasdiqlashda admin permission, provider transaction/document proof, izoh va immutable audit majburiy; oddiy admin status flip yetarli emas.

## 12. Shipment, delivery va fulfillment

### 12.1 Shipment allocation

- Har Shipment bitta SellerOrder, bitta seller-owned origin warehouse va bitta delivery mode’ga tegishli.
- Bitta SellerOrder bir nechta Shipment’dan iborat bo‘lishi mumkin; har warehouse shipment alohida tracking/status/fee oladi.
- ShipmentItem `(order_item_id, quantity)` ajratadi. Har shipment/OrderItem relation seller order bilan bir xil bo‘lishi, sum shipment quantities ordered minus canceled quantities’dan oshmasligi shart.
- Shipment yaratilishi/finalizatsiyasi route, delivery method, courier, fee, ETA, distance, tariff version va address snapshot’larini saqlaydi.

### 12.2 Delivery pricing

- Delivery fee Shipment darajasida; buyer ParentOrder’da shipment fees summasini ko‘radi.
- Admin konfiguratsiyasi: zone, base fee, kilometer fee, min/max, weight/volume surcharge, free-delivery rule. Tariflar version/effective date’li; order eski tariff revision’iga bog‘lanadi.
- Routing distance real automotive routing API’dan. Routing/pricing outage’da approximate price bilan order yaratish mumkin emas; quote unavailable/failure qaytaradi.
- Buyer marketplace courier partner, seller delivery method yoki tizim tavsiyasini tanlaydi (mavjud variantlar seller/zone bo‘yicha). Standard/express buyer choice ushbu tasdiqlangan qarorlarda belgilanmagan, `TBD`.
- `Product`/`ProductVariant`da weight/dimensions maydonlari hozir topilmadi. Tarifning weight/volume qismi uchun authoritative data source, birliklar, paketlash/rounding qoidalari va unknown weight xatti-harakati `TBD`; ma’lumot bo‘lmasa fee’ni taxmin qilish taqiqlanadi.
- Routing provider, service area, ETA metric, caching/quote TTL, request limits va failover `TBD`.

### 12.3 Shipment status va OTP

Tavsiya etilgan statuslar: `pending`, `assigned`, `accepted`, `picked_up`, `in_transit`, `delivered`, `failed`, `returned`, `cancelled`. Har bir shipment mustaqil yuradi.

- Courier task accept/reject qilishi mumkin; reject bo‘lsa qayta tayinlash va deadline worker ishlaydi. Kuryer pickup window 2 soat (admin konfiguratsiyasi mavjud bo‘lsa snapshot qilinadi).
- Handover QR/OTP shipment bo‘yicha; delivery OTP 6 digit, 5 min TTL, 5 noto‘g‘ri urinishdan keyin vaqtinchalik block. OTP hash ko‘rinishida; plain OTP log qilinmaydi. Block davomiyligi/rate-limit scope `TBD`.
- Delivered faqat shipment-specific valid OTP yoki ruxsatli, evidence’li admin alternative proof bilan belgilanadi. OTP tasdiqlanmasa avtomatik delivered/payout yo‘q.
- SellerOrder delivery aggregate shipment status’laridan hisoblanadi; ParentOrder aggregate §3.5’da.
- Courier tracking/live location va in-app contact tashqi mobil ilova/API mavjudligiga bog‘liq (`TBD`).

## 13. Promotion va discount

- `Promotion`, `PromotionCode`, seller/marketplace scope, eligible product/category, validity window, global/per-buyer usage limit va redemption entity’lari alohida domain bo‘ladi.
- Promo cap parallel checkout’larda lock/atomic counter yoki usage reservation bilan buzilmasin. Checkout transaction promo redemption/hold’ni idempotent yozadi; to‘lov expiry’da ishlatilmagan usage release qilinadi.
- Seller discount, admin campaign va promo code birga qo‘llanish tartibi `PROJECT_CONTEXT.md` bilan mos: avval seller/product discount, keyin promo.
- Promo qoidasi, eligible basis, code, amount/rate, usage scope, discount allocation va final line value Order/OrderItem snapshot’da saqlanadi.
- Promo expiry/cap yoki narx o‘zgarishi quote’dan keyin aniqlansa quote refresh va buyer consent talab qilinadi.
- Promo stacking, minimum spend, max discount va seller/platform funding split `TBD` agar amaldagi campaign policy’da berilmagan bo‘lsa.

## 14. Commission va seller settlement policy

- Sellerga tegishli rate checkout final transaction vaqtida lock/re-read qilinadi va SellerOrder’da snapshot qilinadi. Checkout’dan keyingi rate update eski orderga ta’sir qilmaydi.
- Rate configuration effective-dated/versioned va admin audit’li. Commission rate’ni kim o‘zgartirishi va permission’i role matrix’da beriladi.
- Yakuniy commission item/return natijalaridan kelib chiqadi; return qilingan mahsulot commission’i ledger reversal bilan bekor qilinadi. Final summa butun UZS so‘mga floor; oraliq decimal hisobda rounding yo‘q.
- Commission base — item net amount, delivery fee va soliq/discount’ning qaysi komponentlari kiritilishi — `TBD`; code rate snapshot bo‘lmagan/no policy bo‘lgan seller’ni jim 0% bilan o‘tkazmaydi. Admin belgilagan policy’ni snapshot qiladi.
- Product commission va delivery commission alohida komponent sifatida saqlash tavsiya qilinadi, lekin delivery uchun alohida rate/baza biznes tasdig‘i `TBD`.
- Commission calculation, partial-refund reversal va payout settlement feature’lari base, reversal formula va test vectors tasdiqlanmaguncha o‘chiq turadi; checkout-time rate snapshot qarori saqlanadi.
- SellerLedger append-only; historical entry update/delete qilinmaydi. Xato reversal entry bilan tuzatiladi. Available, blocked, pending va paid totals ledger’dan hisoblanadi yoki transactionally maintained balance bilan doimiy reconciliation qilinadi.

## 15. Seller javobi, tayyorlash va cancellation request

- Successful full payment tasdiqlangan vaqtdan boshlab har SellerOrder uchun 30 daqiqalik seller acceptance deadline hisoblanadi.
- Seller 30 daqiqada accept qilmasa, deadline worker faqat shu SellerOrder’ni cancel qiladi, uning qolgan reservation’ini release qiladi va tegishli child amount bo‘yicha refund jarayonini boshlaydi. Boshqa SellerOrder’lar va ParentOrder’ning boshqa allocations’lari davom etadi. Seller reject qilsa ham shu seller-only cancellation/refund qoidasi ishlaydi; reject sababi majburiy va buyer’ga ko‘rinadi. Seller action va deadline worker bir xil lock/conditional transition orqali race’ni hal qiladi.
- Accept faqat Parent payment paid bo‘lgach mumkin. Accept transaction `SellerOrder` lock qiladi, deadline bilan parallel timeout’dan bittasi yutadi; loser idempotent conflict/previous result oladi.
- Seller preparation default 24 soat (PROJECT_CONTEXT), admin sozlamasi bo‘lsa effective deadline snapshot qilinadi; seller extension sabab va yangi deadline bilan audit qilinadi.
- Seller tayyorlay olmasa cancellation reason bilan child’ni bekor qilishi mumkin; refund/stock state §11 bo‘yicha.
- Buyer qty change/cancel request’lari item scope, old/new qty, price/discount delta va reservation delta bilan immutable request history sifatida yuradi. Qty increase qo‘shimcha reservation talab qiladi.
- Buyer qty increase/decrease yoki cancellation seller acceptance’dan oldin/so‘ng qanday payment delta yaratishi, pay-in difference va deadline bilan aloqasi **TBD**. Shu qaror tasdiqlanmaguncha post-checkout qty mutation v1’da yoqilmaydi; xavfsiz scope: buyurtma item qty immutable, cancellation alohida flow orqali.
- Buyer seller order accepted’dan keyin ham qisman/to‘liq cancellation so‘rashi mumkin; refund, fee va courier pickup nuqtasiga qarab qoidalar §11.

## 16. Return va dispute

- Return window category/product override bilan checkout’da snapshot qilinadi; boshlanishi tegishli Shipment delivered timestamp’i.
- Return request OrderItem/quantity, reason, comment/evidence, requested time va policy version saqlaydi. Bir item’da active return request quantity’lari purchased−cancelled−already returned’dan oshmasin.
- Ordinary eligible return requests policy shartlari tekshirilgach avtomatik tasdiqlanadi; seller/dispute yo‘li va admin review talab qiladigan istisnolar alohida yuradi. Category-specific return window va amaldagi muddat order’da snapshot qilinadi. Qonuniy eligibility/exclusions `TBD` va legal validation talab qiladi.
- Return fizik topshirish va seller inspection alohida; seller receive/inspection statuslari, condition va evidence saqlanadi. Return qabul qilingach refund boshlanadi; inventory restock faqat sellable deb belgilansa.
- Buyer dispute’ni avval seller bilan ko‘rib chiqadi; hal bo‘lmasa eSavdo Support admin review’ga eskalatsiya qiladi. Dispute seller/buyer evidence/messages/resolution saqlaydi; dispute ochiq bo‘lsa aynan tegishli seller amount payout’dan blocked bo‘ladi. Dispute resolver permission va decision actor audit qilinadi.
- Legal return eligibility, category exclusions, timelines va admin authority amaldagi O‘zbekiston iste’molchi huquqi bilan tekshiriladi; qonuniy tasdiq bor deb ko‘rsatilmaydi.

## 17. Seller balance va payout

- Seller balance kamida `pending`, `blocked`, `available`, `paid_out`ni alohida ko‘rsatadi; ledger asosiy moliyaviy manba.
- Mijoz shipment yetkazilganini OTP yoki tasdiqlangan alternativ proof bilan tasdiqlaydi. Agar 3 kun ichida e’tiroz/dispute bo‘lmasa, system settlement hold tugagan deb belgilaydi va eligible amount available bo‘ladi. Bu auto-release buyer OTP/real delivery tasdig‘isiz Shipment’ni `delivered` qilmaydi.
- Ochiq return/dispute yoki pending refund bo‘lgan miqdor payout’dan bloklanadi.
- Seller faqat available summadan payout request qiladi; request create’da seller balance/ledger lock va summa recheck, amount temporarily blocked. Payout failed bo‘lsa aynan blocked amount idempotent reversal bilan available’ga qaytadi.
- Seller o‘zi payout request’ni bekor qila olmaydi. Admin/finance’ning manual intervention’i permission + evidence + audit talab qiladi.
- Payout status: `requested`, `processing`, `succeeded`, `failed`, `cancelled` (cancel faqat ruxsatli internal/provider holatlarda). Provider txn unique va reconciliation bor.
- Bank KYC, payout limit, approval threshold, provider fee va settlement cutoff `TBD`/compliance tasdig‘i.

## 18. Fiskal hujjatlar

- Talab: bitta ParentOrder uchun umumiy fiskal receipt va ichida seller-specific fiskal allocations.
- `FiscalDocument` provider id, receipt number, QR/verification data, status, issued timestamps va sanitized response saqlaydi. `FiscalAllocation` SellerOrder/OrderItem summa/soliq allocation’ini ko‘rsatadi.
- Fiscal issuance, retry va idempotency outbox’dan; partial refund/cancellation uchun fiscal correction/refund document chain saqlanadi.
- Bitta umumiy chekda seller-specific data modeli O‘zbekiston qonunchiligi va tanlangan fiscal operator bilan **majburiy external/legal validation**. Bu tasdiqlanmaguncha fiscal prod rollout flag o‘chiq; soliq stavkalari/model taxmin qilinmaydi.
- Late payment after expired/cancelled order’da original payment refund va fiscal issue/correction tartibi operator tasdig‘iga bog‘liq (`TBD`).

## 19. Notification, outbox va background workers

- Outbox checkout/order/payment/refund/ship/payout transaction’lari bilan ayni DB transaction’da yoziladi; consumer async ishlaydi. Notification/payment provider call DB commit’dan keyin.
- Outbox fields: event ID/type, aggregate ID/version, idempotency key, safe payload, created/available time, attempts, locked/lease data, next retry, processed/dead-letter state va redacted error category.
- Worker’lar duplicate delivery, restart va parallel consumer’ga chidamli; DB claim’da `SKIP LOCKED` yoki tanlangan durable queue protocol.
- Outbox lease/claim qisqa transaction’da olinib commit qilinadi; consumer aggregate transaction’ini outbox row lock’ini ushlab turib boshlamaydi. Process side effect’ni bajargach alohida transaction’da outbox natijasini yozadi; aggregate handler order locks’ni §22 tartibida oladi. Shu bilan outbox row lock va ParentOrder lock o‘rtasida teskari kutish yaratilmaydi.
- Required workers: 15-min unpaid reservation expiry, seller 30-min response deadline, 24h preparation/return deadlines, payment/refund reconciliation, delivery+3-day settlement eligibility, dispute/return deadlines, notification retry, payout reconciliation, promo reservation release.
- Har worker command conditional state transition va idempotency key bilan ishlaydi; worker retry terminal state’ni qayta o‘zgartirmaydi.
- Notification channels: SMS, Telegram, Email, Push; center service, message templates, delivery attempts/history, per-event idempotency, retry. SMS primary/backup provider `TBD`; providerlar aniqlanmaguncha adapter/mock strategy documented.
- Durable queue technology (`BullMQ`/boshqa) `TBD`; Redis mavjudligi durable job semantics borligini anglatmaydi. Transactional outbox baribir DB truth source.

## 19.1 Localization (i18n)

- Buyer/seller/admin-facing API messages, notification templates, validation errors va system-generated content Uzbek, Russian va English’ni qo‘llaydi.
- Locale code va message keys extensible bo‘ladi; text hardcode qilinmaydi. User preference bo‘lmasa locale fallback tartibi (default language) `TBD` sifatida deployment/product config’da belgilanadi.
- Order, money, date/time va legal/fiscal snapshots locale-formatlangan string’i authoritative data sifatida ishlatilmaydi; canonical values saqlanadi, ko‘rsatishda locale format qilinadi.

## 20. API endpoints va DTO konsepsiyasi

Route’lar yakuniy controller naming bilan moslashtiriladi; quyidagilar required use-case contract’lari.

### Buyer (JWT + buyer role)

- `POST /checkout/quotes` — cart-based quote; body address, promo va explicit item selection inputs; narx/stock client’dan olinmaydi.
- `GET /checkout/quotes/:quoteId` — buyer-owned quote.
- `POST /checkout` — non-empty `Idempotency-Key` header + quote ID/hash + explicit consent; qayta yuborish oldingi result’ni qaytaradi.
- `GET /orders` va `GET /orders/:parentOrderId` — buyer scope `buyer_user_id`.
- `POST /orders/:id/cancel-requests`, `POST /seller-orders/:id/cancel-requests` — valid lifecycle precondition/idempotency.
- `POST /seller-orders/:id/response-wait` — buyer chooses an additional seller response window only after initial deadline is overdue; allowed length comes from admin configuration.
- `POST /seller-orders/:id/returns` — return request va items/evidence metadata.
- `GET /payments/:id` yoki ParentOrder payment status route — buyer ownership scope; provider secret/payload qaytarmaydi.
- Delivery address CRUD (`/buyer/addresses`) — address ownership va PII access control.

### Seller (JWT + SellerAccessGuard + own seller profile scope)

- `GET /seller/orders`, `GET /seller/orders/:id`.
- `POST /seller/orders/:id/accept`, `POST /seller/orders/:id/reject` (reject reason required).
- `POST /seller/orders/:id/preparation`, `POST /seller/orders/:id/cancel`.
- `GET /seller/shipments`, `GET /seller/shipments/:id`.
- cancellation/quantity change request response va return inspection endpoints.
- Har service query/action’da `seller_profile_id=current seller` scope; UUID’ni bilish ruxsat bermaydi.

### Courier/logistics

- Task list/accept/reject, shipment pickup/OTP, transit/delivered/failed evidence endpoints. Courier assignment ownership va shipment state server-side tekshiriladi.

### Admin/support/finance

- Order search; seller blocked’ganda ongoing order review; dispute resolution; manual refund evidence; tariff/commission/promo management; payout review/reconciliation. Har action alohida permission bilan himoyalanadi va audit event yozadi.

### Provider callbacks

- `POST /webhooks/payments/:provider`, refund/fiscal/courier callbacks. User JWT talab qilinmaydi; provider signature, timestamp/replay, provider event dedupe va merchant/payment amount checks mandatory.

DTO’lar `class-validator`/mavjud ValidationPipe conventions bilan UUID, positive integer, decimal-string money, payload max length, list size, enum va unknown fields’ni tekshiradi. Sort/filter fields allowlist; SQL parametric.

**Checkout request/response normativi:**

| API | Request DTO | Response |
|---|---|---|
| `POST /checkout/quotes` | `addressId`, optional promo identifier, optional selected `cartItemIds`; client price/stock/fee/commission yubormaydi | `quoteId`, `quoteHash`, `expiresAt`, `currency`, item snapshot’lari (`quantity`, decimal-string `unitPrice`, discounts, line total, seller), unavailable reason’lar, shipment/warehouse allocation’lar, subtotal va total’lar; barcha pul maydonlari decimal string |
| `GET /checkout/quotes/:quoteId` | path UUID; buyer scope | Quote creation’dagi ayni schema; ownership mos kelmasa `404` |
| `POST /checkout` | Header `Idempotency-Key`; body `quoteId`, `quoteHash`, aniq `consentedCartItemIds` UUID list | `202` + `parentOrderId`, `publicOrderNumber`, `orderStatus`, `paymentStatus`, `paymentExpiresAt`, seller order public ID/status’lari va replay-safe `checkoutState`; provider secret/payload yo‘q |

**Umumiy error kontrakti:** `400` DTO/format/bo‘sh idempotency key; `401` token yo‘q/yaroqsiz; `403` role/permission taqiqlangan; `404` buyer scope ichida mavjud bo‘lmagan resource; `409` idempotency hash conflict, quote stale/expired, stock/allocation/state race; `422 NO_FEASIBLE_ALLOCATION` valid request uchun to‘liq bajarilgan search’da feasible plan yo‘q; `429` rate limit; `503 ALLOCATION_LIMIT_REACHED` search budget tugab optimal/valid plan tasdiqlanmagan. Response’da stable `code`, xavfsiz `message`, `correlationId`, zarur bo‘lsa `quoteRefreshRequired`; SQL/provider payload va PII qaytmaydi. Hash conflict response oldingi order ma’lumotini oshkor qilmaydi.

**Authorization matrix:**

| Actor | Ruxsat doirasi | Majburiy scope |
|---|---|---|
| Buyer | O‘z quote, ParentOrder, payment, return/cancel request va address’i | Har query authenticated `buyer_user_id` bilan |
| Seller | O‘z SellerOrder, Shipment va seller operation’lari | Current SellerProfile aniqlanadi; query/mutation `seller_profile_id` bilan |
| Courier | Faqat o‘ziga tayinlangan Shipment/evidence | Assignment + shipment state tekshiriladi |
| Admin/Support/Finance | Faqat alohida ruxsatli action/resource | Permission action/resource bo‘yicha; money action evidence + audit bilan |
| Payment/Delivery/Fiscal provider | Tegishli callback endpoint | Signature, replay timestamp, provider/event uniqueness va merchant/order/amount/currency checks |

Admin permission key va seed’lari owner tasdiqlagan matritsaga bog‘lanadi; admin’ga barcha ruxsat implicit berilmaydi. DTO’da unknown fields reject, payload/list limit, UUID, positive integer, decimal-string, enum, pagination va sort/filter allowlist majburiy.

## 21. Authorization va data isolation

- Buyer: ParentOrder lookup `WHERE buyer_user_id = authenticated user`. Child order, shipment, payment, refund, return va dispute’ga kirish ParentOrder ownership orqali tekshiriladi.
- Seller: current `SellerProfile.id` auth user’dan aniqlanadi; SellerOrder va Shipment query’lari `seller_profile_id` bilan scope qilinadi. Mutatsiya query’si ham ID + seller id’ni birga tekshiradi.
- SellerAccessGuard role + approved + active + non-archived profile’ni tekshiradi, lekin ownership scope o‘rnini bosmaydi. Service ownership tekshiruvi majburiy.
- Admin/support/finance/courier roles alohida permission matrix va migration seed bilan. Admin barcha seller order’ini ko‘ra olishi ham permission bilan belgilanadi.
- Seller bloklansa yangi checkout/sales’ga yo‘l qo‘yilmaydi. Mavjud child order va reservation’lar yo‘q qilinmaydi; admin review rule qo‘llanadi.
- IDOR, cross-seller item attach, parent ID enumeration va webhook impersonation testlari majburiy.
- Address/phone, payment instrument va evidence PII’lari minizatsiya qilinadi; logs’da token, OTP, PAN/secret yoki to‘liq provider payload bo‘lmaydi.

## 22. Idempotency, concurrency va lock ordering

### 22.1 Idempotency scope

- Checkout: `CheckoutIdempotencyClaim(buyer_user_id,key)` UNIQUE + canonical request hash. Same key/hash oldingi ParentOrder result’ni `202` bilan qaytaradi; different hash `409`. Claim `processing`dan `completed`ga outbox worker payment-init natijasini persist qilganda o‘tadi; unknown provider javobi reconciliation’gacha `processing`da qoladi. Payment retry yangi ParentOrder emas, ayni order uchun yangi PaymentAttempt.
- Reservation: checkout/order/item/warehouse allocation operation key `NOT NULL UNIQUE`; event operation key ham replay’da bir marta qo‘llanishini kafolatlaydi.
- Payment create: ParentOrder + attempt sequence/provider key; network timeout’da provider reconciliation bo‘lmaguncha duplicate charge yo‘q.
- Webhook: `(provider,provider_event_id)` unique; provider transaction unique.
- Seller commands: SellerOrder + action + client key; repeated accept/reject/cancel same result.
- Refund, shipment scan/OTP, return restock, ledger, payout: operation-specific stable idempotency key; refund key parent scope’da, payout key seller scope’da UNIQUE; event row immutable.

### 22.2 Normativ lock order

**Joriy implementatsiya holati (Phase 1):** mavjud Cart, Product/Variant, Category/attribute, Product revision/image, Inventory/Warehouse writer’lari quyidagi target order’ga moslashtirilgan. Cart `Cart → CartItems → SellerProfile → Category/ancestors → Product → Variant`; Product writer’lari `SellerProfile → Category/ancestors → Product → child`; Inventory writer’lari `Idempotency → Warehouse(s) → Category/ancestors → Product → Variant → InventoryBalance → Ledger`. `migrateLegacyStock()` deterministic opening idempotency key’larini avval oladi, so‘ng SellerProfile → Warehouse → sorted Category/Product/Variant/Balance yo‘lidan boradi. Shuning uchun pre-Phase 1’da tasdiqlangan Cart Product→SellerProfile va Product seller→Product inversion’i source lock order’da uzilgan. Checkout/Order/Reservation writer’lari hali implementatsiya qilinmagan. PostgreSQL integration runtime tasdig‘i test runner ishlaydigan muhitda bajarilmaguncha lock-protocol runtime gate ochiq qoladi.

Har bir lock oluvchi transaction bitta global tartibdan foydalanadi. Keraksiz class’lar skip qilinadi; keyingi class’dan oldingisiga qaytilmaydi. Discovery read’lar lock emas; ownership/status/quantity lock olingach qayta tekshiriladi. UUID IDs canonical lowercase lexicographic ascending bo‘yicha taqqoslanadi; DB va application comparator bir xil bo‘lishi shart.

1. **Idempotency claim**: checkout/client key, provider event, operation key yoki transfer advisory claim; claim atomik yutiladi.
2. **Cart → CartItems**: Cart rows, keyin CartItem rows; har biri deduplicated ID ascending.
3. **Existing Order aggregates**: ParentOrder → PaymentAttempt/Refund aggregates (parent-scoped rows); har class ID ascending. Yangi checkout’da mavjud aggregate yo‘q va bu class skip qilinadi.
4. **SellerProfile**: barcha kerakli Profile IDs ascending, existing order yoki alohida seller command bo‘lishidan qat’i nazar bitta global lock class. Seller endpoint scope ID’ni discovery read bilan topishi mumkin, lekin ParentOrder’dan oldin SellerOrder lock qilmaydi.
5. Existing order child aggregates: SellerOrder → OrderItem IDs, har class ascending. Shu sabab seller-scoped order amali ParentOrder/payment/refund’dan keyin SellerProfile’ni, keyin tegishli child rows’ni lock qiladi.
6. **Warehouse**: IDs ascending, transfer source/destination request direction’dan qat’i nazar.
7. **Category**: Category va zarur ancestor IDs ascending. CategoryAttribute kabi configuration child row’lari Category’dan keyin, `(category_id, attribute_definition_id, id)` ascending.
8. **Product**: Product IDs ascending.
9. **Product child/Variant**: fixed class order: ProductRevision IDs → ProductVariant IDs → ProductImage IDs → ProductAttributeValue IDs → boshqa child tables’ning oldindan e’lon qilingan order’i; har bir child o‘z Product’idan keyin va class ichida ID ascending. Attribute-value writes sort by `(product_id, attribute_definition_id)`; their validation trigger’s `attribute_definitions FOR SHARE` and option FK key-share locks belong to this child operation’s implicit lock set, and definition/option IDs must not be requested in a different order by competing writers.
10. **InventoryBalance**: `(warehouse_id, variant_id)` pair’lari lexicographic ascending. Missing balances shu tartibda `INSERT ... ON CONFLICT DO NOTHING`, so‘ng `SELECT ... FOR UPDATE` va re-read.
11. **Reservation**: InventoryReservation aggregate, keyin ReservationItem IDs ascending. Discovery read lock’siz; mutation oldidan row lock va re-read shart.
12. **Ledger/Outbox**: SellerLedger/balance va yangi transactional ledger, outbox, audit/event rows oldindan belgilangan fixed table order’da, ID/idempotency key ascending. Tashqi provider/network/storage call faqat commit’dan keyin.

**Implicit database lock contract.** `INSERT`/`UPDATE`/`DELETE` target tuple/index’larda implicit lock oladi. FK validation referenced key’da `KEY SHARE` oladi; konkret yo‘nalishlar: Product→SellerProfile/Category, Variant→Product, CartItem→Cart/Variant, Warehouse→SellerProfile, Balance→Warehouse/Variant, InventoryMovement→Warehouse/Variant/User. Bu locks hidden acquisition order sifatida inventory qilinadi. InventoryMovement actor `User` FK’si stock transaction’ning kechki qismida key-share olishi mumkin; hozir User row lock’lab keyin stock kutadigan teskari path aniqlanmagan, bunday path kelajakda qo‘shilmasin yoki User lock scope’ni Warehouse’dan oldin global order’ga kiritsin. Transaction FK check orqali oldingi class’ga kech qaytmasligi kerak; kerak bo‘lsa parent rows oldindan global tartibda explicit lock/revalidate qilinadi. Unique/partial unique index conflict va `ON CONFLICT` concurrent transaction’ni kutishi mumkin; `UQ_carts_user_id`, `UQ_cart_items_cart_variant`, variant SKU/default, revision pending, image uniqueness, category-attribute pair, balance pair va movement idempotency kabi constraints row-lock order o‘rnini bosmaydi. Idempotency claim birinchi class’da atomik bajariladi; boshqa unique conflict recovery lock olgach oldingi class’ga qaytmasin. InventoryMovement append-only, ProductVariant identity va ProductRevision triggers mutation’ni rad etadi, cross-table lock olmasligi audit qilinadi; ProductAttributeValue validation trigger `attribute_definitions FOR SHARE` oladi va shu child write lock set’ining qismidir. Har trigger’ning qo‘shimcha table/row locks inventory qilinib fixed order’ga kiritilsin; trigger oldingi class’ni yashirin lock qilmasin. `ON DELETE CASCADE` child tuple’larini implicit lock qiladi; Cart→CartItem hozirgi cascade parent Cart o‘chirilganda faollashadi, shuning uchun Cart delete future’da CartItems’ni canonical order’da oldindan lock qilishi yoki cascade’ni ishlatmasligi shart. `RESTRICT` FK check’lari ham FK lock graph’ida qayd etilsin.

| Command | Global sequence’da ishlatiladigan class’lar |
|---|---|
| Cart add/update/remove/clear | Idempotency → Cart → CartItems → (existing aggregates if any) → SellerProfile → Warehouse if needed → Category → Product → Product children/Variants → Balance → Reservation → Ledger/Outbox; unused classes skip. |
| Checkout | Idempotency → Cart → CartItems → existing aggregates (normally none) → SellerProfile → Warehouse → Category → Product → Product children/Variants → Balance → Reservation → Ledger/Outbox; faqat oldindan lock qilingan CartItems o‘chiriladi. |
| Inventory adjustment/transfer | Idempotency → existing aggregates if any → SellerProfile if explicitly locked → sorted Warehouse(s) → Category if needed → Product → Product children/Variants → sorted Balance(s) → Reservation → Ledger/Outbox. Read-only seller validation does not hold the SellerProfile row lock. |
| Product create/add/update/archive/revision | Idempotency if applicable → SellerProfile → Warehouse if needed → Category/ancestors → Product → ProductRevision → Variant → other Product child tables in fixed order → Ledger/Outbox. |
| Legacy cutover | Idempotency if applicable → SellerProfile → Warehouse → Category if needed → sorted Products → Product children/Variants → sorted Balances → Reservation if enabled → opening Ledger/Outbox and source flip. |
| Payment/expiry/seller action/cancellation/refund/shipment consume | Idempotency/event claim → ParentOrder → Payment/Refund aggregate → SellerProfile → SellerOrder → OrderItem → Warehouse → Category if needed → Product → Product children/Variants → Balance → Reservation → Ledger/Outbox. |
| Return restock/payout | Idempotency → existing order/payment/refund aggregates → SellerProfile/SellerOrder/OrderItem per hierarchy → Warehouse → Category if needed → Product/children/Variant → Balance → Reservation if needed → Ledger/Outbox. |

All IDs across the complete transaction are deduplicated and sorted per class; do not finish one seller’s graph before locking the next seller. Acquire one lock class at a time; never rely on planner order from joined `FOR UPDATE OF ...`. Deadlock/serialization retries are bounded and reuse the same idempotency key; only the DB transaction retries. Provider calls never run inside a retry.

**Existing writer status:** Phase 1 yuqoridagi Cart, Product/child, Category/attribute va Inventory/Warehouse writer’larini target order’ga ko‘chirdi. Category ancestor set’i canonical order’da lock qilinib hierarchy qayta tekshiriladi; Category attribute mutation’lari shu Category lock’ini oladi, Product attribute save/validation’ini parallel configuration update’dan himoya qiladi. Cart’da joined multi-table lock olib tashlangan; Product/Variant hydration alohida row lock’lardan keyin bajariladi. Inventory transfer warehouse va balance ID’larini tartiblaydi; adjustment/transfer’ning seller status check’i read-only bo‘lgani uchun SellerProfile lock class skip qilinadi. Legacy cutover SellerProfile, Warehouse, sorted Category/Product/Variant/Balance tartibini saqlaydi. Checkout, ParentOrder/payment/refund, Reservation, expiry/shipment worker’lari kelajakdagi implementation scope bo‘lib qoladi. PostgreSQL concurrency testlari real PG muhitida o‘tmaguncha source lock order’ni runtime tasdiqlangan deb hisoblamang.
### 22.3 Stock race xavfsizligi

- `WarehouseInventory` row — ayni warehouse+variant uchun serialization point. Missing row avval `INSERT ... ON CONFLICT DO NOTHING`, so‘ng `SELECT ... FOR UPDATE`.
- Lock ostida current `on_hand` va barcha active ReservationItem `remaining_quantity` qayta olinadi; faqat `available`ga yetadigan reserve/consume/outgoing adjustment ruxsat. Counter/event update balance lock va reservation lock tartibini buzmaydi.
- Parallel opposite transfer va checkout/transfer bir xil pair lock ordering’da ishlaydi. Har commit’dan keyin on-hand ledger sum va balance reconcile qilinadi.
- Reservation expiry/payment webhook, buyer cancellation, seller reject/timeout, shipment consume va return restock bir-biriga qarshi state transition’larni yuqoridagi ParentOrder-to-balance-to-reservation tartibida serializatsiya qiladi. `remaining_quantity` decrementi va `InventoryReservationEvent` unique operation key bilan bir transaction’da.

## 23. Transaction boundaries

**DB transaction ichida:** quote final revalidation, cart item lock, seller/product/variant/inventory lock, promo usage hold, Parent/SellerOrder/Item snapshots, reservations, payment attempt/outbox, cart purchased item removal. Checkout all-or-nothing.

**Transaction tashqarisida:** routing provider quote; payment provider create/status query/refund; courier; fiscal; notification; object storage; email/SMS. Natija callback/outbox correlation orqali alohida qisqa transaction’da yoziladi.

Har transaction qisqa bo‘lishi kerak. Network call yoki user interaction davomida row lock ushlab turilmaydi. Order create va reserve bitta `EntityManager`/connection bilan atomik; seller service yoki inventory service alohida connection bilan transactionni chetlab o‘tmaydi.

## 24. Webhook security

- Provider adapter signature verification’ni provider contract’iga mos bajaradi; HMAC/asymmetric verification key konfiguratsiyadan olinadi va rotate qilinadi.
- Raw body talab qilinsa framework raw bytes saqlaydi. Timestamp skew/replay window, nonce/event ID, merchant account, amount, currency, order reference va provider transaction checks majburiy.
- Valid signature event’ni avtomatik paid qilmaydi: order state, expected outstanding amount va provider transaction state tekshiriladi.
- Duplicate event idempotent; invalid signature 401/403 va security metric; success response faqat persistent inbox/outbox commit’dan keyin.
- Provider secrets, signatures, PAN va raw PII log qilinmaydi. Webhook rate/size limit, request timeout va alert sozlanadi.
- Provider late/unknown result reconciliation worker bilan aniqlanadi; expired/cancelled order reopen qilinmaydi.

## 25. Migration va legacy rollout

1. `synchronize:false`; faqat additive TypeORM migrations. Mavjud migrations o‘zgartirilmaydi.
2. Order tables, constraints, indexes, outbox, reservation va event tables staged migrations’da; dastlab feature flag o‘chiq.
3. Warehouse `is_primary` flagi/partial unique index va service validation additive migration bilan. Mavjud Warehouse’lar `is_primary=false` bo‘lib qoladi; ulardan hech biri avtomatik primary qilinmaydi. Mavjud seller uchun primary alohida tekshiruv va nazoratli operatsiya bilan tanlanadi. Yangi seller profili bilan bitta `is_primary=true`, `is_active=false` Warehouse avtomatik yaratiladi (**O-06**); `name`, `address`, `latitude`, `longitude` ariza ma’lumotida bo‘ladi va Warehouse tekshirilgach mavjud `admin` + `warehouses.admin.manage` gate orqali Platform Administrator faollashtiradi. Cutover flagi `true` yoki primary qiymati ishlatilgan Warehouse mavjud bo‘lsa, migration `down` state’ni tozalamasdan rollback’ni rad etadi.
4. Legacy cutover §9 bo‘yicha transaction, seller row lock, primary warehouse, preview confirmation, exact legacy stock compare, opening ledger movement va source flip.
5. Cutover’dan oldin barcha checkout’lar warehouse-only gate’dan o‘tadi. Legacy variant checkout’da unavailable; legacy count hech qachon inventory availability’ga qo‘shilmaydi.
6. Cutover’dan keyingi yangi variant warehouse mode’da tug‘iladi va stock receipt warehouse endpoint orqali. Eski `ProductsService` legacy behavior’ini o‘zgartirish implementation change bo‘ladi va alohida tests/migration kerak; ushbu hujjatning o‘zi kodga ta’sir qilmaydi.
7. Migration rollback data yaratilganidan keyin destructive bo‘lishi mumkin. Cutover flagi `true` yoki `is_primary=true` bo‘lgan Warehouse mavjud bo‘lsa, rollback bu qiymatlarni tozalamasligi yoki yo‘qotmasligi, migration `down` esa rollback’ni rad etishi kerak. Production’da schema rollback qilish o‘rniga additive forward-fix; backup/restore rehearsal va DBA review talab qilinadi. Bu dizayn production DBA tasdig‘i olinganini anglatmaydi.
8. UUID generator extension, migration DB role grants, index locking strategy va storage/backup shartlari production runbook’da tekshiriladi. Live DB holati bu design hujjatda tasdiqlanmagan.
9. Qo‘llab-quvvatlanadigan PostgreSQL major/minor versiyasi repository/deployment owner tomonidan **TBD** sifatida belgilanadi; versiya taxmin qilinmaydi. TypeORM/driver qo‘llovi, `FOR UPDATE SKIP LOCKED`, partial index, composite FK, CHECK va transactional DDL target versiyadagi CI PostgreSQL’da tekshiriladi.
10. Har migration `up` uchun schema/data precondition va postcondition test qilinadi. `down` yangi obyektlarni faqat feature flag o‘chiq va bog‘liq data/side effect yo‘qligi isbotlanganda qaytaradi; order/payment/reservation/ledger history bo‘lsa destructive rollback yo‘q, restore yoki forward-fix runbook ishlatiladi. `down` yashirincha truncate/delete qilmaydi.
11. Katta index’lar uchun transactional migration bilan `CREATE INDEX CONCURRENTLY` mosligi hujjatlashtiriladi; concurrent index transaction ichida ishlamaydi. Migration runner transaction mode, lock/statement timeout, batch/backfill va recovery tartibi deployment plan’da belgilanadi. `synchronize:false` va startup migration yo‘qligi saqlanadi.

## 26. Test strategiyasi

### Unit

- Quote canonical hash, TTL, consent va price/availability change.
- Seller grouping, unavailable item selection, exact UZS math, promotion allocation/remainder va commission snapshot at checkout.
- ParentOrder aggregation truth table; SellerOrder state transitions, 30-min deadline race, seller-only cancellation, reservation release and child refund initiation.
- Reservation available arithmetic, transition rules, expiry, release, consume, return restock.
- Warehouse allocation feasibility, lexicographic objective, stable tie-break, limit exceeded va provider failure.
- Refund caps, commission reversal, payout available/blocked, status race loser behavior.
- Buyer/seller/admin/courier ownership and permission checks; webhook signature/event dedupe adapters.

### Real PostgreSQL integration

- Multi-seller checkout atomik: N SellerOrder, one ParentOrder, snapshots/reserves, selected cart rows removal; forced failure hammasini rollback qiladi.
- Parallel last-stock checkouts oversell qilmaydi; seller/warehouse/product/variant/balance lock ordering deadlock qilmaydi.
- Same buyer/key parallel request’da faqat bitta claim/order/payment-init outbox event yaratiladi. Outbox delivery retry qilishi mumkin, lekin bir logical payment attempt uchun stable provider idempotency key ishlatiladi; provider test double bir nechta transport retry’ni bitta logical charge sifatida dedupe qilishi tekshiriladi. Ikkala client ayni processing/completed natijani oladi. Same key + boshqa canonical hash `409`; bo‘sh key `400`; unique-conflict recovery deterministik.
- Parallel partial shipment/cancel/expiry counter equation’ni saqlaydi: reserved = remaining + consumed + released; counter va append-only event ayni transaction’da, operation key dedupe’langan, remaining manfiy bo‘lmaydi.
- Cart add/update vs Product create/addVariant; checkout vs Cart; checkout vs adjustment/transfer; checkout vs expiry/payment; transfer vs transfer; shipment consume vs adjustment/transfer; legacy cutover vs product create/addVariant juftliklari real PostgreSQL’da parallel tekshiriladi. Blocker PID’lar haqiqiy row-lock kutishini ko‘rsatadi.
- Concurrent reservation vs negative adjustment, transfer, expiry, payment webhook va seller cancellation invariant’ni saqlaydi.
- Same checkout key/hash replay; different hash conflict; request timeout/restart duplicate order/payment yaratmaydi.
- Price, stock, seller/product/variant status, cart yoki routing quote checkout oralig‘ida o‘zgarsa consent’siz order yo‘q.
- Multi-warehouse line split sums, fee ranking, same seller/warehouse shipment grouping va ShipmentItem/order item cap.
- Payment expired-vs-success race, late success auto-refund, duplicate/out-of-order/invalid signature/wrong amount/currency, over/underpayment reconciliation.
- Seller timeout faqat o‘z child’ini bekor qiladi; other seller children davom etadi.
- Partial cancellation/refund/return, failed refund retry, restock only after inspection, no excess refund/returned quantity.
- Buyer A/Seller A boshqa buyer/seller resource’larini o‘qiy/yoza olmaydi.
- Delivered OTP success + three-day worker; unverified delivery payout’ni unlock qilmaydi; dispute blocks seller amount.
- Duplicate payout requests/callback, failed payout release and ledger balances reconcile.
- Outbox crash/retry/duplicate/SKIP LOCKED workers va notification idempotency.

### E2E / contract

Buyer cart → quote/consent → checkout → payment provider sandbox → seller response → multi-warehouse shipment → OTP delivery → settlement eligibility → payout; partial child cancellation/refund, return/dispute va fiscal adapter contract. Provider sandbox bo‘lmasa mock contract tests real provider behavior tasdig‘i deb ko‘rsatilmaydi.

## 27. Observability, audit va reconciliation

- Structured logs correlation ID, ParentOrder/SellerOrder/PaymentAttempt ID’lari bilan; PII, address, token, secret, OTP va payment instrument redacted.
- Immutable audit event: actor/service, action, aggregate/entity ID, old/new state, reason, occurred time, correlation/idempotency key, result. Audit row’lari user/admin tomonidan update/delete qilinmaydi.
- Metrics: quote failures, allocation limit, reservation age/expiry, available-stock conflicts, payment unknown/late, webhook signature/duplicate, refund retries, seller timeout, shipment delay, outbox lag/dead letter, ledger mismatch.
- Reconciliation: Parent vs Seller totals, payment capture vs allocations, refund cap vs attempts, warehouse on-hand vs movement ledger, reservation sum ≤ on-hand, shipment qty vs OrderItem, seller ledger vs available/blocked/payout, fiscal total vs receipt.
- Alertlar provider outage, stuck payment/refund, expired reservation leak, outbox backlog, inventory/financial mismatch va fiscal failure uchun. Runbook’da manual recovery harakati audit/idempotency talab qiladi.

## 28. Feature flags va rollout

- Feature flags: quote/checkout, reservation, payment provider, seller fulfillment, delivery allocation, return/refund, payout, fiscal alohida yoqiladi.
- Bosqichlar: schema deploy → service deploy flags off → test seller/internal buyer → limited cohort → monitoring → gradual enable. Cutover tugamagan seller uchun checkout flag yoki seller eligibility gate yopiq.
- Rollback application versiyasiga mumkin; data schema destructive rollback emas, forward-fix. Outbox/provider side effects rollback emas; compensating action va reconciliation kerak.
- Release’dan oldin backup restore rehearsal, additive migration precheck, DB role/SSL, UUID extension, index build lock risk, worker duplication tests va dashboard alerts tekshiriladi. Production deploy/migration ushbu hujjat bilan avtomatik ruxsat etilmaydi.

## 29. Implementation phases va dependency graph

```mermaid
flowchart TD
  A[0. Business and vendor gates] --> B[1. Contracts, money, state and auth]
  B --> C[2. Additive order schema and audit/outbox]
  C --> D[3. Reservation core and stock writer integration]
  D --> E[4. Quote, allocation and checkout]
  E --> F[5. Payment adapters, webhook and reconciliation]
  F --> G[6. Seller acceptance and shipment]
  G --> H[7. Cancellation, return, refund and dispute]
  H --> I[8. Seller ledger and payout]
  F --> J[9. Fiscal integration]
  G --> K[10. Notifications and reporting]
  H --> I
```

1. **Business/vendor gates:** commission, promo funding, refund/delivery fee/tax/fiscal, payment provider, routing, data/privacy, payout/compliance va permission matrix’ni tegishli owner tasdiqlaydi; unresolved feature flag o‘chiq qoladi.
2. **Contracts/foundation:** Phase 1 global lock graph source writer’lariga qo‘llangan; real PostgreSQL verification hali gate. Keyingi foundation scope: state transition/aggregation, quote/consent, atomic idempotency claim, money API, outbox/retry, audit/privacy. Exit: Phase 1 concurrency tests pass, DTO/error/authorization table tasdiqlangan, parallel key va checkout lock tests tayyor.
3. **Order schema/domain:** additive ParentOrder/SellerOrder/OrderItem/status/event migrations va buyer/seller scoped read APIs. Exit: FK/delete matrix, `up/down` va schema constraints PostgreSQL’da tekshirilgan; recovery/forward-fix runbook bor.
4. **Reservation/primary warehouse:** primary warehouse lifecycle, legacy cutover, 4-counter ReservationItem + append-only event, available quantity, adjustment/transfer/catalog/stock-read integration va expiry worker. Exit: CHECK invariant, partial consume/release, reservation-vs-stock-writer concurrency tests o‘tgan.
5. **Quote/allocation/checkout:** pricing/allocation, consent, transaction, cart clearing, snapshots/reservations, payment attempt/outbox. Exit: same-key single claim, different-hash conflict, atomic rollback, no-oversell, response/error contract testlari o‘tgan.
6. **Payment:** one-full-payment v1, provider adapter, verified webhooks, late-payment/unknown reconciliation. Exit: provider idempotency/outbox replay va success-vs-expiry race tests; provider contract/credentials alohida tasdiqlangan.
7. **Seller fulfillment/shipment:** 30-min accept/reject, preparation, courier, warehouse shipment allocation/OTP. Exit: partial cancel + partial shipment state matrix va assignment authorization testlari o‘tgan.
8. **Cancellation/return/refund/dispute:** partial item transitions, refund source, delivery fee, inspection/restock, blocked funds. Exit: formula tasdiqlangan, cap/idempotency va no-restock-before-inspection testlari o‘tgan.
9. **Ledger/payout:** checkout commission snapshot, approved base/rate policy, immutable ledger/payout. Exit: parallel payout uniqueness, available/blocked balance va provider replay/reconciliation testlari o‘tgan.
10. **Fiscal/notifications/reporting:** faqat provider/legal gate’dan keyin; outbox consumers, delivery history, reconciliation/monitoring. Exit: fiscal correction sequence, PII va audit runbook tasdiqlangan.

Har phase exit evidence’da target PostgreSQL versiyasi, migration `up` va ruxsatli `down` natijasi, constraint testlar, real PostgreSQL concurrency assertions, `git diff --check`, hamda skip/fail testlar ochiq ko‘rsatiladi. Test bajarilmasa phase ready hisoblanmaydi. Release feature flag off holatidan boshlanadi. Production migration/deploy alohida approval va runbook talab qiladi.

## 30. Open Questions / TBD

Quyidagilar tasdiqlangan talab emas va implementatsiya oldidan qiymat/egasi belgilanadi:

1. **Routing/ETA:** provider, automotive ETA metric’i (max shipment ETA vs boshqa aggregate), route cache, quote TTL, request limits, provider timeout/retry/fallback.
2. **Allocation limits:** candidate warehouse cap, maksimal shipment count, optimization node/time budget va search limitga yetgandagi user experience.
3. **Delivery data:** Product/Variant weight/dimensions source, unit, packaging, volumetric weight divisor, missing data rejection; zones va seller/courier fee agreement.
4. **Payment:** providerlar, contract, auth/capture/refund limits, settlement, timeout query API va provider idempotency semantics. V1’da split/partial capture yig‘ilmaydi; kelajakdagi split tender faqat alohida qaror va schema extension bilan.
5. **Commission:** base amount, discounts/tax/shipping inclusion, rate maximum, delivery rate alohida bo‘lishi, policy edit permissions. Snapshot moment checkout — tasdiqlangan.
6. **Promo:** stacking/exclusion, min spend, cap, seller/platform funding, eligibility and rounding remainder confirmation.
7. **Refund:** provider limits/retry/backoff, refund amount rounding, mixed-fault delivery cost allocation, legal return exceptions.
8. **Seller/courier operations:** seller prep deadline override, courier partner/provider, service zones, OTP temporary block duration and rate limits. Seller acceptance deadline is 30 minutes after successful payment; expiry cancels only that SellerOrder, releases its reservation and starts its refund.
9. **Payout/compliance:** bank KYC, payout limits/approval, provider fees, settlement interval; 3-day verified delivery release rule — tasdiqlangan.
10. **Fiscal/legal:** single ParentOrder receipt with seller allocations legal/provider viability, tax fields/rates, late payment after expiry fiscal sequence, correction documents.
11. **Queue/worker:** durable queue provider and deployment topology; DB outbox is mandatory regardless of queue.
12. **Address/privacy:** address verification, PII encryption/retention/access policy, buyer address versioning.
13. **Primary warehouse transition:** existing Warehouse’lardan primary avtomatik tanlanmaydi; mavjud seller uchun primary alohida tekshiruv va nazoratli operatsiya bilan belgilanadi. Faol seller’da ko‘pi bilan bitta active primary bo‘lishi tasdiqlangan. Amaliy workflow, kim bajarishi va cutover schedule hali belgilanmagan; bu O-04 schema/design qarorini qayta ochmaydi.
14. **Post-checkout quantity edits:** if enabled, additional payment/refund behavior and reservation expiry relationship; v1 default is disabled until decided.
15. **Product expiration and category return policy:** exact per-category values/overrides and legal exceptions.

`TBD` values do not authorize approximate price, stock, legal or settlement behavior. A dependency that cannot be resolved safely blocks the affected feature flag, not the integrity checks.

## 31. Yakuniy tamoyillar

1. One checkout creates one ParentOrder and one SellerOrder per seller.
2. Order and money snapshots never depend on mutable current catalog values.
3. Checkout consent binds exact cart items, prices, discounts, allocation, delivery and total.
4. Reservation is transactional, idempotent and always included in available-stock calculations by every stock writer.
5. Payment/provider success is verified server-side; late events never reopen cancelled/expired order.
6. Seller/buyer ownership is enforced in every service query, not only guards.
7. Provider/network calls are outside DB transactions and delivered through outbox/reconciliation.
8. Financial and inventory histories are append-only; corrections use compensating entries.
9. New schema changes are additive; `synchronize:false`; no old migration is edited.
10. Unknown legal/vendor/config values remain `TBD`; no production migration/deploy is implied by this specification.
