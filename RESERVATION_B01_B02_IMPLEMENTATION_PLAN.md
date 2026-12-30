# Reservation B-01 / B-02 — implementatsiyadan oldingi ish rejasi

**Hujjat turi:** Taklif (proposal); rev 2 da **qarorlar reyestri** bilan to‘ldirilgan (§9). Hujjat o‘zi qaror tanlamaydi — §9 dagi qarorlar suhbatda berilgan va **vakolatli tashkiliy / yuridik / DBA tasdig‘i emas**.
**Sana:** 2026-12-26
**Revizyon:** 2026-12-26 — `RESERVATION_B01_B02_INDEPENDENT_AUDIT.md` topilmalari F-01…F-06 bo‘yicha qo‘llangan tuzatishlar (§0.4, §3.6, §3.8, §3.11, §4, §5.1, §7.2)
**Revizyon 2:** 2026-12-26 — Decision Register qo‘shildi (§9): B-01, O-02…O-12 `ACCEPTED — business decision; implementation pending`; qarorlardan keyin ochiq qolgan masalalar §10; normativ hujjatlar bilan nomuvofiqlik §11; §2–§8 dagi zid matnlar yangilandi
**Revizyon 3:** 2026-12-26 — mustaqil audit qarorlari kiritildi: H-01…H-04, M-01…M-03, L-01…L-03 (`ACCEPTED — business decision; implementation pending`, §9.13); har bir O-01…O-12 qaroriga alohida `Texnik implementatsiya talabi` bandi qo‘shildi; §10 da `B-03`, `B-04`, `D-01…D-08` va governance/DBA/migration/API blockerlar alohida jadvalga ajratildi
**Revizyon 4:** 2026-12-28 — O-02, O-04 va O-06 dizayn qarorlari aniq schema, cutover, onboarding va mavjud RBAC dalillari bilan yakuniy qayd etildi; implementatsiya/migration/test hamda DBA review holatlari ochiq qoldirildi.
**Asosiy manbalar:** `RESERVATION_B01_B02_DECISION_PACKAGE.md`, `RESERVATION_TECHNICAL_CONTRACT.md`, `ORDER_CHECKOUT_SPEC.md`, `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md`, `CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md`, `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md`, `INVENTORY_RESERVATION_READINESS_AUDIT.md`
**Checkout Phase B:** **BLOCKED**
**Pre-reservation cutover (P1–P4):** **BLOCKED** — alohida texnik, DBA va rasmiy tasdiq shartlari yopilmaguncha (§5.1, §8, §10)
**B-01:** **DECIDED — B varianti** (`ParentOrder.payment_expires_at` yagona manba); **implementation pending** — normativ hujjatlar yangilanmagan va `B-01-DR-001` imzolanmagan (§9.1, §10, §11)
**B-02:** **DECIDED (O-02…O-12) / BLOCKER — implementation pending** — kod, migration va test yozilmagan (§9.2–§9.12)
**Reservation implementatsiyasi:** boshlanmagan

---

## 0. Belgilar, chegaralar va dalil asosi

### 0.1 Belgilar

| Belgilash | Ma’nosi |
|---|---|
| `[MAVJUD]` | Avvalgi normativ hujjatlarda allaqachon tasdiqlangan qoida. Bu hujjat uni qayta tasdiqlamaydi va o‘zgartirmaydi. |
| `[TAKLIF]` | Ushbu hujjat tomonidan berilgan texnik taklif. Tasdiqlanmagan. |
| `[OCHIQ]` | Javobi yo‘q masala. Qaror egasi javobi yoki dalil talab qiladi. |
| `[BLOKER]` | Implementatsiya yoki aktivatsiyani to‘xtatadigan ziddiyat / yetishmayotgan shart. |
| `[QAROR]` | Suhbatda qabul qilingan biznes qarori: `ACCEPTED — business decision; implementation pending`. Kod, migration yoki testda hali amalga oshirilmagan; vakolatli tashkiliy/yuridik/DBA imzosi bilan rasmiylashtirilmagan (§9). |

### 0.2 Qat’iy chegaralar (bajarildi)

- Source code, entity, schema, migration, trigger **o‘zgartirilmadi**.
- Biznes qarori **tanlanmadi**; B-01 variantlaridan biri tasdiqlangan deb ko‘rsatilmadi. — *Bu band rev 1 ga tegishli.* **Rev 2 (2026-12-26):** suhbatdagi qarorlar §9 da `ACCEPTED — business decision; implementation pending` sifatida qayd etildi; qarorlar kodda bajarilmadi va vakolatli imzo bilan rasmiylashtirilmadi.
- Reservation implementatsiyasi **boshlanmadi**.
- Commit, push, reset, revert **qilinmadi**.
- Docker container, DB yoki SQL amali **bajarilmadi**.

### 0.3 Dalil chegarasi

- **Test, build, lint, DB so‘rovi bajarilmadi** (hujjat dastlab tayyorlangan davrda). Bitta istisno — 2026-12-26 auditining runtime tekshiruvi: `npm run test:cart:pg` → 41/41 passed; natija §4 «Runtime holati» bandida qayd etilgan.
- “Hozirgi kod” haqidagi barcha gaplar `src/` fayllarini o‘qish bilan tekshirildi; satr raqamlari readiness audit bilan solishtirildi.
- Test nomlari faqat **mavjudligi** qayd etiladi; ularning hozirgi natijasi noma’lum.
- Bu hujjat **rejalashtirish hujjati**; implementatsiya ruxsati emas.
- **Rev 2 qo‘shimcha read-only tekshiruvi (grep, test yo‘q):** `src/` bo‘yicha `ParentOrder|parent_order` → 0 natija; `payment_expires_at` → 0 natija; `warehouse*`/`inventory*` fayllarida `is_primary` → 0 natija; `sellers/seller-profile.entity.ts` da cutover maydoni yo‘q; `inventory_movements` CHECK va entity’da `receipt` turi bor, uni yozuvchi servis metodi yo‘q. Bu tekshiruv qarorlarning migration talabini asoslash uchun; hech qanday test/DB amali bajarilmadi.

### 0.4 Iqtibos tekshiruvi (audit F-01)

2026-12-26 da auditning F-01 topilmasi bo‘yicha ilgari **meros** olingan satr iqtiboslari qayta o‘qib tasdiqlandi:

| Hujjat:satr | Tekshirilgan matn (qisqartirilgan) | Qaysi qoida |
|---|---|---|
| `ORDER_CHECKOUT_SPEC.md:322` | ``available_quantity = on_hand_quantity - active_reserved_quantity`` | E-03 |
| `ORDER_CHECKOUT_SPEC.md:324` | counter tengligi `reserved_quantity = remaining_quantity + consumed_quantity + released_quantity`; active allocationlar `remaining_quantity` yig‘indisi; `partially_settled` faqat `remaining_quantity > 0` bo‘lsa active | E-03 |
| `ORDER_CHECKOUT_SPEC.md:328` | negative adjustment/transfer-out faqat `on_hand >= active_reserved` qolsa ruxsat; barcha writer balance row lock ostida active `remaining_quantity`ni qayta hisoblaydi | E-05 |
| `ORDER_CHECKOUT_SPEC.md:359` | Reservation hold/confirm/release on-hand’ni o‘zgartirmaydi; `InventoryReservationEvent` alohida append-only jurnal | E-11 |
| `ORDER_CHECKOUT_SPEC.md:663` | lock ostida current `on_hand` va barcha active ReservationItem `remaining_quantity` qayta olinadi | E-05 |
| `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:74` | “A selected line means its entire quote-requested quantity… does not approve partial-line quantity consent” | E-04 |

**Eslatma:** `ORDER_CHECKOUT_SPEC.md:323` bo‘sh satr — `322–324` oralig‘i 322 va 324-qatorlardagi qoida matnini qamraydi. Qolgan iqtiboslar (`ORDER_CHECKOUT_SPEC.md:334, 363, 192–193, 206, 66`, `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:100, 184, 198, 441`, `CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:23`, `ORDER_CHECKOUT_SPEC.md:632–643, 651, 640, 373–375, 388–392`) auditning 2-bo‘limida alohida tasdiqlangan.

---

## 1. Qayta muhokama qilinmaydigan asos (mavjud qarorlar)

Keyingi barcha ish bandlari quyidagi `[MAVJUD]` qoidalarga bo‘ysunadi.

| ID | Qoida | Manba |
|---|---|---|
| E-01 | To‘lovdan oldin Reservation muddati 15 daqiqa; to‘liq payment success Reservation’ni confirm qiladi va saqlaydi; confirmed Reservation 15 daqiqadan keyin expiry qilinmaydi. | `ORDER_CHECKOUT_SPEC.md:334,336,342` |
| E-02 | Expiry/payment poygasi ParentOrder/payment lock + DB vaqti bilan hal qilinadi; expiry yutgan bo‘lsa late success order’ni qayta ochmaydi. | `ORDER_CHECKOUT_SPEC.md:342,364–365` |
| E-03 | Active allocation predikati: `remaining_quantity > 0` va status `payment_pending` / `confirmed` / `partially_settled`. Counter tengligi: `reserved = remaining + consumed + released`. | `ORDER_CHECKOUT_SPEC.md:322–324` |
| E-04 | Tanlangan qator o‘zining to‘liq quantity’sini reserve qiladi; warehouse bo‘ylab split ruxsat etilgan; qatorning bir qismini reserve qilish tasdiqlanmagan. | `ORDER_CHECKOUT_SPEC.md:7.2`; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:74` |
| E-05 | Stock kamaytiruvchi amal balance lock’idan keyin active sum’ni qayta o‘qishi va `new_on_hand >= active_reserved` shartini saqlashi shart. | `ORDER_CHECKOUT_SPEC.md:328,663`; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:206` |
| E-06 | Legacy lookup checkout’da taqiqlangan. Cutover seller primary Warehouse’iga bo‘ladi; primary bo‘lmasa cutover rad etiladi. Cutover’dan keyin yangi Variant warehouse-managed, legacy stock 0; stock faqat warehouse receipt/adjustment yo‘li bilan kiradi. | `ORDER_CHECKOUT_SPEC.md:388–392` |
| E-07 | Cutover tugamagan seller yangi product/variant’ni legacy qoldirishi mumkin, lekin u checkout’da sellable emas; cutover’dan keyin yangi legacy variant yaratishga service guard qo‘yiladi. | `ORDER_CHECKOUT_SPEC.md:390` |
| E-08 | Primary warehouse modeli: `warehouses.is_primary boolean NOT NULL DEFAULT false` + `UNIQUE(seller_id) WHERE is_active=true AND is_primary=true`. | `ORDER_CHECKOUT_SPEC.md:373–375` |
| E-09 | Global lock order: Idempotency → Cart → CartItems → existing order aggregates → SellerProfile → SellerOrder/OrderItem → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox. | `ORDER_CHECKOUT_SPEC.md:626–657`; `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md` §6 |
| E-10 | Enablement gate: reservation schema additiv deploy qilinishi mumkin, lekin hold/expiry/consume/release yozuvchilari barcha stock writer’lar kontraktga mos bo‘lmaguncha yoqilmaydi. | `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:220` |
| E-11 | Reservation hold/confirm/release/expiry on-hand’ni o‘zgartirmaydi; fizik o‘zgarish `InventoryMovement`, hold tarixi alohida append-only `InventoryReservationEvent`. | `ORDER_CHECKOUT_SPEC.md:359` |

---

## 2. B-01 — 15 daqiqalik deadline manbasi

### 2.1 Ziddiyat (fakt, satrlar bilan)

| Manba | Mazmuni |
|---|---|
| `ORDER_CHECKOUT_SPEC.md:334` | `payment_pending` checkout commit’da yaratiladi, `expires_at = DB time + 15 minutes`. |
| `ORDER_CHECKOUT_SPEC.md:363` | Worker `payment_pending AND expires_at <= DB clock` reservation’larni topadi. |
| `ORDER_CHECKOUT_SPEC.md:192–193, 206` | Reservation `(status,expires_at)` va `(warehouse_id,variant_id,expires_at)` partial index’lari tilga olinadi. |
| `ORDER_CHECKOUT_SPEC.md:66` | ParentOrder’da `payment_expires_at` maydoni ham mavjud. |
| `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:100` | `parent_orders.payment_expires_at` — order yaratilishda DB clock + 15 daqiqa, immutable. |
| `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:184` | Yagona authoritative deadline — `parent_orders.payment_expires_at`; Reservation qatorlari expiry nusxasini saqlamaydi; candidate ParentOrder’dan lock’siz topiladi. |
| `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:198` | Parent expiry index: `(payment_expires_at, id)` partial (payment’i hali pending/processing ParentOrder’lar uchun). |
| `CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md:23` | ParentOrder deadline yagona manba. |
| `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:441` | “ParentOrder payment deadline as the only expiry source” — proposed schema kontrakti, qolgan TBD’lar bilan. |

**`[BLOKER]` B-01 (rev 1 holati):** 15 daqiqa davomiyligi tasdiqlangan, lekin **qaysi qator authoritative ekani** tanlanmagan. `RESERVATION_TECHNICAL_CONTRACT.md` §4.2 `expires_at` qatorini shu sababli bloklangan deb belgilagan; hozircha Reservation `expires_at` maydoni yaratilmaydi.

**`[QAROR]` B-01 (2026-12-26, rev 2):** **B varianti** qabul qilindi — `ParentOrder.payment_expires_at` yagona muddat manbai; Reservation ichida mustaqil `expires_at` bo‘lmaydi. Holat: `ACCEPTED — business decision; implementation pending`. To‘liq yozuv — §9.1. Bloklovchi savol yopilgan; bloklovchi **ish** (ParentOrder jadvali/ustuni kodda hali yo‘q, normativ spec matni hali moslashtirilmagan) ochiq — §10, §11.

### 2.2 A / B / C texnik oqibatlari

| O‘lchov | **A.** Reservation `expires_at` authoritative | **B.** `ParentOrder.payment_expires_at` yagona manba | **C.** ParentOrder canonical + Reservation’da nusxa |
|---|---|---|---|
| Authoritative field | Har bir Reservation (yoki item) `expires_at` | `parent_orders.payment_expires_at` | `parent_orders.payment_expires_at`; Reservation nusxasi faqat lookup |
| Saqlanadigan maydonlar | Reservation `expires_at` NOT NULL; ParentOrder maydoni roli alohida belgilanadi | Reservation’da expiry ustuni yo‘q | Ikkalasi ham bor; tenglik mexanizmi alohida qaror |
| Candidate query (lock’siz) | `status='payment_pending' AND expires_at <= now()` | `ParentOrder`: `payment_status IN ('pending','processing') AND payment_expires_at <= clock_timestamp()` (Reservation canonical kutish statusi: `payment_pending`; `SellerOrder`: `awaiting_payment`) | Reservation index’dan nomzod olish mumkin, lekin yakuniy qaror ParentOrder’da |
| Worker transaction | Idempotency → ParentOrder/payment → … → Balance → ReservationItem; lock ostida deadline re-check | `ParentOrder → SellerOrder → Balance → Reservation` (to‘liq E-09 global order ichida); lock olinganidan keyin `clock_timestamp() >= payment_expires_at`, `ParentOrder` to‘lanmagan va Reservation `payment_pending` re-check (teng vaqt ham muddati tugagan) | Xuddi shu; nusxa canonical bilan mosligi alohida tekshiriladi |
| Payment callback poygasi | Yagona ParentOrder/payment lock’ida serializatsiya; keyin child ReservationItem’lar qayta o‘qiladi | Yagona ParentOrder lock’i; g‘olib DB vaqti bo‘yicha aniqlanadi | ParentOrder lock g‘olibni belgilaydi; nusxaning canonical bilan tengligi qo‘shimcha kafolat talab qiladi |
| Parent ↔ SellerOrder izchilligi | Bitta ParentOrder’ning bir nechta SellerOrder Reservation’i turli deadline’ga ega bo‘lishi mumkin → **“bitta parent — bitta payment window” qoidasi bilan to‘qnashadi**; qaysi child qachon bo‘shashi alohida biznes qarori bo‘ladi | Barcha child Reservation’lar parent natijasiga bo‘ysunadi; bitta payment window saqlanadi | Barcha nusxalar parent muddatiga teng bo‘lishi shart |
| Drift xavfi | Parent nusxasi bilan drift yo‘q, ammo child’lar o‘rtasida nomuvofiqlik paydo bo‘ladi | Drift yo‘q | **Nusxa erta bo‘lsa** ortiqcha candidate (recheck rad etadi — xavfsiz, lekin ortiqcha yuk); **nusxa kech bo‘lsa** haqiqiy expiry kech topiladi — hold muddatidan oshib qoladi. Reconciliation talab bo‘ladi |
| Index / schema / migration | Reservation expiry partial index; ParentOrder maydoni roli qayta ko‘riladi | Reservation schema’da expiry ustuni yo‘q; Parent partial index qo‘shiladi (kichik o‘zgarish) | Ikkala index; tenglikni kafolatlash uchun trigger yoki tranzaksiya invarianti (cross-row CHECK yetarli emas) |
| Qaysi hujjat o‘zgaradi | Spec §§8.2/8.4 allaqachon shu variantga mos → **plan/V2 qayta yoziladi** | Spec §§8.2/8.4 va index matni yangilanadi → **normativ spec o‘zgarishi** | Spec + plan + contract; qo‘shimcha mexanizm hujjati |
| Asosiy xavf | Child’lar orasida mustaqil release → parent payment bilan ziddiyat | Spec’dan chetlanishni normativ hujjat orqali rasmiylashtirish kerak | Eng yuqori murakkablik: bitta fakt uchun ikki yozuv yo‘li |

**Barcha variantlarda o‘zgarmaydigan qoida `[MAVJUD]`:** 15 daqiqa; payment success’dan keyin Reservation saqlanishi; payment/expiry poygasida DB vaqti va lock ostida re-check; expiry yutgandan keyin kech payment order’ni qayta ochmasligi; hold/release on-hand’ni o‘zgartirmasligi.

**Bu jadval qaror asosi sifatida saqlanadi.** Rev 1 da hujjat variant tanlamagan edi; **rev 2 da §9.1 bo‘yicha B varianti tanlandi**. Shuning uchun: A ustuni va C ustuni — **rad etilgan** variantlar (tahlil uchun saqlanadi); B ustunidagi «Spec §§8.2/8.4 va index matni yangilanadi → normativ spec o‘zgarishi» bandi **hali bajarilmagan**, §11 ga qarang.

### 2.3 Qaror egasiga savol (biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda — §9.1, §9.8, §9.9)

> **B-01 savoli:** 15 daqiqalik payment deadline uchun authoritative manba qaysi — `parent_orders.payment_expires_at` (B varianti), har bir Reservation item’dagi `expires_at` (A varianti), yoki canonical ParentOrder + alohida tasdiqlanishi kerak bo‘lgan denormalized nusxa (C varianti)?
>
> **Javob (2026-12-26):** **B varianti** — `ParentOrder.payment_expires_at` yagona manba; Reservation’da mustaqil `expires_at` yo‘q. *Status:* `Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda`.

Savol bilan birga so‘ralgan 4 bandning holati:
1. Bitta ParentOrder’ning bir nechta SellerOrder Reservation’i — **O-09: biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda** (§9.9): payment success’da tegishli SellerOrder va Reservation yozuvlari bitta tranzaksiyada tasdiqlanadi; to‘lanmagan Reservation yozuvlari bo‘shatiladi; child mustaqil expiry yo‘q.
2. Worker’ning lock’siz candidate query’si va lock ostidagi re-check sharti — **B-01 / O-08 / H-04: biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda** (§9.1, §9.8, §9.9): yagona kutish statusi `payment_pending`; nomzod ParentOrder’dan; lock tartibi `ParentOrder → SellerOrder → Balance → Reservation`; lock olinganidan keyin `clock_timestamp() >= payment_expires_at` tekshiriladi (teng vaqt ham muddati tugagan). Aniq DDL/so‘rov matni — implementation pending (§10).
3. Reservation’da expiry ustuni — **yo‘q** (B-01). C variantining drift/reconciliation mexanizmi talab qilinmaydi.
4. `parent_orders.payment_expires_at` roli — **yagona manba**. Ustun hozir kodda yo‘q (`payment_expires_at` grep 0 natija) — Checkout Phase B implementatsiyasida yaratiladi.

### 2.4 Qaror yozuvi shabloni — B-01

> Shablon tarixiy ahamiyatga ega va saqlanadi. **Suhbatdagi qaror bilan to‘ldirilgan rasmiy yozuv emas:** `Qaror egasi`, `Vakolat manbasi`, `DBA/Platform ko‘rigi` va imzo maydonlari bo‘sh. Qarorning mazmuni §9.1 da; rasmiy `B-01-DR-001` ni vakolatli shaxs to‘ldirib imzolashi ochiq masala (§10).

```text
DECISION RECORD
ID:                B-01-DR-001
Sana:              <YYYY-MM-DD>
Qaror egasi:       <ism, rol>
Vakolat manbasi:   <tashkilot hujjati / buyruq / board qarori — manbasiz yozuv haqiqiy emas>
Ishtirokchilar:    <Checkout/Product, Payment, Backend Architect, DBA/Platform>

TANLOV
Variant:                     [ ] A   [ ] B   [ ] C   (boshqa: ______)
Authoritative field:         <schema.table.column>
Reservation’da expiry maydoni:
  [ ] yo‘q   [ ] bor (faqat lookup nusxasi)   [ ] bor (authoritative)
parent_orders.payment_expires_at roli: <yagona manba | tarixiy maydon | API’dan olib tashlanadi>

TEXNIK TAFSILOT
Candidate query (lock’siz):    <aniq shart>
Candidate index:               <ustunlar + partial predicate>
Worker transaction boshi:      <birinchi lock class>
Lock ostidagi re-check sharti: <aniq shart>
Payment callback vs expiry winner: <aniq mexanizm>
Bitta ParentOrder ↔ ko‘p SellerOrder Reservation’i:
  <confirm/release qoidasi; child mustaqil expiry ruxsat etilganmi>

SCHEMA / MIGRATION
Yangi ustunlar:                <yo‘q | ro‘yxat>
Yangi index’lar:               <ro‘yxat + predicate>
O‘zgartiriladigan jadvallar:   <ro‘yxat>
Rollback / down yo‘li:         <tavsif>
DBA/Platform ko‘rigi:          [ ] bajarildi  [ ] rad etildi  sana: ____

HUJJATLAR
ORDER_CHECKOUT_SPEC.md §8.2 / §8.4 / §7.2:   <yangilanadigan satrlar>
CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:      <yangilanadigan bo‘limlar>
RESERVATION_TECHNICAL_CONTRACT.md B-01:      <yopiladi / o‘zgaradi>

QABUL QILINGAN OQIBATLAR
Drift xavfi:                    <yo‘q | bor — tavsif>
Reconciliation talabi:          <yo‘q | bor — chastota>
Child mustaqil expiry:          <ruxsat etilmaydi | ruxsat etiladi — shartlari>

OCHIQ QOLGAN BANDLAR
<ro‘yxat; har biri egasi va muddati bilan>

IMZO
Qaror egasi: ______   Backend Architect: ______   DBA/Platform: ______
```

---

## 3. B-02 — sakkizta stock writer bo‘yicha minimal reja

### 3.1 Holat va ish taqsimoti

| # | Writer | Fayl (asosiy) | Toifa | Reservation’dan oldin | Reservation’dan keyin |
|---|---|---|---|---|---|
| W-01 | `InventoryService.adjustInventory()` | `src/modules/inventory/inventory.service.ts` | Reservation invarianti | O‘zgarish talab qilinmaydi | Balance lock’dan keyin active sum; manfiy delta guard |
| W-02 | `InventoryService.transferInventory()` | `src/modules/inventory/inventory.service.ts` | Reservation invarianti | O‘zgarish talab qilinmaydi | Source active sum; transfer-in holatni o‘zgartirmaydi |
| W-03 | `migrateLegacyStock()` / `previewLegacyStock()` | `src/modules/inventory/inventory.service.ts` | Ikkalasi | Primary warehouse guard + preview scope | Source flip oldidan reservation yo‘qligi sharti |
| W-04 | `ProductsService.createProduct()` | `src/products/products.service.ts` | Cutover guard | Cutover’dan keyin legacy variant yaratmaslik | Qo‘shimcha yo‘q (balance’ga tegmaydi) |
| W-05 | `ProductsService.addVariant()` | `src/products/products.service.ts` | Cutover guard | W-04 bilan bir xil | Qo‘shimcha yo‘q |
| W-06 | `ProductsService.updateVariantStock()` | `src/products/products.service.ts` | Cutover guard | Cutover’dan keyin legacy stock mutatsiyasi fail-closed | Qo‘shimcha yo‘q |
| W-07 | `ProductsService.updateVariantOperations()` (stock qismi) | `src/products/products.service.ts` | Cutover guard | W-06 bilan bir xil + mixed payload atomikligi | Qo‘shimcha yo‘q |
| W-08 | `ProductRevisionsService.approveRevision()` / `applySnapshot()` | `src/products/product-revisions.service.ts` | Cutover guard (+ serialization) | Yangi variant `inventory_source` va `stock > 0` rad etish guard’i (H-02; normalizatsiya yo‘q) | Reserve ↔ revision approval sinxronizatsiyasi (Product lock) |

### 3.2 Umumiy texnik tamoyillar `[TAKLIF]`

1. **Yagona guard.** Cutover holati bo‘yicha qaror bitta joyda (masalan kichik helper modul) ifodalansin; tegishli Product/Revision yo‘llari bir xil shartni ishlatsin. Guard’ning aniq sharti **O-02 / O-03** qarorlari bilan belgilandi (§9.2, §9.3): cutover holati seller darajasida saqlanadi; cutoverdan keyin `stock>0` rad etiladi, `stock=0` yoki maydon yo‘qligi qabul qilinadi. Lock protokoli — O-12 (§9.12). **W-08 uchun guard va approval-time qayta tekshiruvi P2’da implementatsiya/test qilindi (§3.10); P1, P3 va P4 writer yo‘llari hamda qolgan yo‘llarga tatbiq etish pending.**
2. **Lock class qo‘shilmaydi.** Barcha Product/Revision yo‘llari `SellerProfile` row lock’ini allaqachon oladi (W-04: `getWritableSeller`, W-06/W-07: `updateOperationalVariant`, W-08: `approveRevision` hint lock’i). Shuning uchun cutover guard qo‘shimcha lock talab qilmaydi va global tartibni buzmaydi.
3. **Reservation o‘qish faqat Balance lock’idan keyin.** W-01/W-02 ucun active sum so‘rovi Balance lock’idan (class 10) keyin bajariladi; Reservation qatorlari class 11 da o‘qiladi/lock qilinadi. Reservation’ni Balance’dan oldin o‘qish taqiqlanadi (`ORDER_CHECKOUT_SPEC.md:363–364, 642`).
4. **Manfiy delta qoidasi.** `new_on_hand >= active_reserved` buzilsa — tranzaksiya rad etiladi va **hech qanday movement yozilmaydi** (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:206`).
5. **Reservation moduli bu reja doirasida yaratilmaydi.** W-01/W-02/W-03 ning Reservation’dan keyingi bandlari Reservation schema’si alohida tasdiqlangandan keyingina bajariladi.

---

### 3.3 W-01 — `InventoryService.adjustInventory()`

**Hozirgi holat (fakt).** `inventory.service.ts:205–252`. Chain: advisory `adjust:<key>` → `getSeller` (faqat o‘qish) → `lockWarehouse` → `lockSellerVariant` (Category ancestors → Product → Variant) → `lockOrCreateBalance` (`INSERT ... ON CONFLICT DO NOTHING` + `SELECT ... FOR UPDATE`) → `after = on_hand + quantityDelta` → `after < 0` bo‘lsa Conflict → balance UPDATE → `insertMovement`. Legacy variant `requireWarehouseInventoryMode` bilan qaytariladi.

**`[MAVJUD]` talab.** E-05, E-10.

**Reservation’dan oldin:** `[TAKLIF]` o‘zgarish talab qilinmaydi — bu path allaqachon warehouse-mode bilan chegaralangan va Balance lock’ini oladi. Mavjud xulq cutover qoidasini buzmadi.

**Reservation’dan keyin:** `[TAKLIF]`
- Balance lock’idan keyin shu `(warehouse_id, variant_id)` uchun active `remaining_quantity` summasi o‘qiladi (E-03 predikati bilan).
- `quantityDelta < 0` bo‘lsa `after < activeReserved` → Conflict; balance va ledger o‘zgarmaydi.
- `quantityDelta > 0` — on-hand oshadi, reservation counter’lariga tegmaydi.
- Bir transaction, bir EntityManager.

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/modules/inventory/inventory.service.ts`; `src/modules/inventory/inventory.service.spec.ts`; `test/cart.pg-integration-spec.ts` (yoki alohida Reservation PG suite); Reservation modulidagi active-sum o‘qish helper’i (Reservation moduli hozir mavjud emas).

**Kerakli testlar:**
- Unit (`inventory.service.spec.ts`): active sum > `after` bo‘lsa negative adjustment rad etilishi; mavjud `does not decrement a balance or write a movement when an adjustment would make stock negative` buzilmasligi.
- PG (`test/cart.pg-integration-spec.ts`, contract §10 #2 va #13): reservation hold ↔ negative adjustment, **ikkala start order**; blocker PID balance qatorida; bir nechta active hold yig‘indisi bilan chegara (aynan yetadi va bir birlik kam).

**Qabul mezonlari:** rad etilganda yangi `inventory_movements` qatori yo‘q; yakunda `on_hand >= active_reserved`; `pg_stat_database.deadlocks` delta 0; mavjud `locks the balance row for parallel adjustments and preserves both ledger updates` testi o‘zgarmaydi.

**Ochiq:** active sum helper’ining shakli (repository metodi yoki raw SQL) — Reservation moduli dizayni bilan birga (O-11).
**`[QAROR]` O-11 (§9.11) — `ACCEPTED — business decision; implementation pending`:** active-sum hisoblash yagona `ReservationService`/`Repository`da markazlashtiriladi; predicate `remaining_quantity > 0` va status `payment_pending` / `confirmed` / `partially_settled`; writerlar Balance lock’dan keyin hisoblaydi; read pathlar lock olmaydi.

---

### 3.4 W-02 — `InventoryService.transferInventory()`

**Hozirgi holat (fakt).** `inventory.service.ts:264–334`. Chain: advisory `inventory-transfer:<key>` → `getSeller` (o‘qish) → Warehouse ID’lari sorted → har biri `lockWarehouse` → `lockSellerVariant` → idempotency tekshiruvi → `requireWarehouseInventoryMode` → ikkala balance uchun `INSERT ... ON CONFLICT DO NOTHING` → `SELECT ... ORDER BY warehouse_id FOR UPDATE` → source yetarliligi (`source.on_hand < quantity`) → ikkala balance UPDATE → `transfer_out` + `transfer_in` movement’lari. Active reservation umuman hisobga olinmaydi.

**`[MAVJUD]` talab.** E-05, E-10.

**Reservation’dan oldin:** `[TAKLIF]` o‘zgarish talab qilinmaydi.

**Reservation’dan keyin:** `[TAKLIF]`
- Ikkala balance lock’idan keyin source pair active summasi o‘qiladi.
- `source.on_hand - quantity < sourceActiveReserved` → Conflict; ikkala balance va ikkala ledger qatori o‘zgarmaydi.
- Destination: `on_hand` oshadi; mavjud hold’lar ko‘chirilmaydi; destination active summasi o‘zgarmaydi.
- Transfer-in yangi stock mavjudligini oshiradi, lekin hech qanday hold yaratmaydi.

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/modules/inventory/inventory.service.ts`; `src/modules/inventory/inventory.service.spec.ts`; `test/cart.pg-integration-spec.ts`; Reservation active-sum helper’i.

**Kerakli testlar:** contract §10 #3 (reservation ↔ transfer-out), #4 (reservation ↔ transfer-in), #14 (multi-warehouse + qarama-qarshi transfer); mavjud `keeps paired transfer entries atomic and preserves stock on parallel opposite moves`, `rejects a transfer-out after a concurrent adjustment would leave insufficient stock` testlari saqlanadi.

**Qabul mezonlari:** rad etilganda `transfer_out`/`transfer_in` qatorlari yo‘q; qabul qilinganda source `B-q`, destination `D+q`, source active sum o‘zgarmaydi; paired `transfer_id`; deadlock delta 0.

**Texnik implementatsiya/test pending:** destination (qabul qiluvchi) warehouse’ning active/inactive siyosati (hozir ikkalasi ham `is_active` bo‘lishi shart) — bu D-04 bilan bog‘liq `[IMPLEMENTATION/TEST PENDING]`.
**Rev 2:** qarorlar bu bandni qamlamadi — D-04 ochiq qoladi (§10).

---

### 3.5 W-03 — `migrateLegacyStock()` va `previewLegacyStock()`

**Hozirgi holat (fakt).**
- `previewLegacyStock(userId, warehouseId?)` (`inventory.service.ts:336–345`): seller’ning barcha `inventory_source='legacy'` variantlari; agar `warehouseId` berilsa — u seller’ga tegishli va `is_active=true` bo‘lishi tekshiriladi. **Primary tushunchasi ishlatilmaydi.**
- `migrateLegacyStock(userId, warehouseId, variants[])` (`inventory.service.ts:350–495`): sorted `legacy-opening:<variantId>` advisory → `getSeller(manager, userId, true)` (SellerProfile `FOR UPDATE`) → `lockWarehouse` (seller-owned, `is_active` shart) → legacy yoki so‘ralgan variantlarning Category ancestor’lari → seller’ning barcha Product’lari `ORDER BY p.id FOR UPDATE` → variant qatorlari `WHERE seller AND (legacy OR id = ANY) ORDER BY v.id FOR UPDATE` → preview mosligi tekshiruvi → har variant uchun: replay path yoki zero-balance + `opening_balance` movement + balance UPDATE + `inventory_source='warehouse'` flip.

**`[MAVJUD]` talab.** E-06 (primary warehouse’ga cutover; primary bo‘lmasa rad; stock boshqa warehouse’ga yashirincha yo‘naltirilmaydi) va `ORDER_CHECKOUT_SPEC.md:379,382,392` (`preview` primary warehouse bo‘yicha; lock ostida seller statusi tekshiriladi; ledger sum balance bilan tekshiriladi).

**Reservation’dan oldin:** `[TAKLIF]`
1. **Primary warehouse majburiyati.** `migrateLegacyStock` maqsad warehouse `is_primary=true` bo‘lmasa rad etsin; `previewLegacyStock` ham primary warehouse bo‘yicha cheklansin.
2. **`[QAROR]` O-04 (rev 1 da `[BLOKER]` / `[OCHIQ]` edi, §9.4):** hozirgi schema’da `warehouses.is_primary` **umuman yo‘q** (`1796240000000-CreateWarehousesAndInventory.ts` faqat `priority` ustunini yaratadi; `warehouse.entity.ts`da ham yo‘q). E-08 esa `is_primary boolean NOT NULL DEFAULT false` + `UNIQUE(seller_id) WHERE is_active=true AND is_primary=true` partial index talab qiladi. **Qabul qilingan qaror:** `warehouses.is_primary BOOLEAN NOT NULL DEFAULT false` qo‘shiladi; faol primary Warehouse uchun seller bo‘yicha partial unique index; almashtirish seller lock va tranzaksiya bilan; avtomatik primary almashtirish yo‘q. `priority` varianti rad etildi. Holat: `ACCEPTED — business decision; implementation pending` — migration fayli yozilmagan, DBA/Platform ko‘rigi olinmagan (§10, §11).
3. Seller lock va lock ostida qayta tekshirish allaqachon bor — tasdiq (`ORDER_CHECKOUT_SPEC.md:381–382`).
4. Yangi path’da ledger sum balance bilan solishtirilishi: hozir balance 0 ekani va `delta = stock` bo‘lgani yetarli; replay path’da ledger sum tekshiriladi. Bu E-06 ga mos — o‘zgartirish shart emas, test bilan qulflash tavsiya qilinadi.

**Reservation’dan keyin:** `[TAKLIF]`
- `inventory_source` flip qilishdan oldin shu variant uchun hech qanday Reservation allocation/active sum mavjud emasligi tekshiriladi; mavjud bo‘lsa — abort, flip yo‘q (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:212`).
- Legacy variant checkout-eligible bo‘lmagani uchun bu himoya xarakterida; baribir test bilan qoplanadi.
- Lock tartibi: Balance lock’idan keyin Reservation (class 11) o‘qiladi.

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/modules/inventory/inventory.service.ts`; `src/modules/inventory/warehouse.entity.ts` (agar `is_primary` entity’ga qo‘shilsa); yangi migration fayli (faqat O-04 tasdiqlansa); `src/modules/inventory/inventory.service.spec.ts`; `src/database/warehouse-inventory.migration.spec.ts`; `test/cart.pg-integration-spec.ts`.

**Kerakli testlar:**
- PG: bir seller’da primary bo‘lmagan warehouse’ga cutover **rad etilishi**; primary yo‘q bo‘lsa rad etilishi; primary bilan muvaffaqiyatli cutover (yagona `opening_balance`, `quantity_before=0`, `quantity_after=stock`, ledger sum = balance, source flip).
- Mavjud `scopes legacy stock preview, rejects stale confirmations, rolls back stale batches, and replays opening balances` va `serializes legacy migration before a concurrent product and legacy variant creation` natijalari spec bilan qayta solishtiriladi (audit 3.3-band 3).
- Reservation’dan keyin: reservation mavjud bo‘lsa source flip bo‘lmasligi.

**Qabul mezonlari:** non-primary yoki primary bo‘lmagan warehouse rad etiladi; rad etilganda birorta movement/balance/source o‘zgarishi yo‘q; takroriy confirmation idempotent; deadlock delta 0.

**Amaldagi holat (Rev 4):** O-02, O-04 va O-06 business/technical design accepted; implementatsiya, migration va testlar pending. `is_primary`/cutover migration va DBA/Platform review hali yo‘q; O-12 testi ham §10 da pending. O-02 ustuni, O-04 mavjud warehouse boshlang‘ich qiymati va O-06 warehouse maydonlari/activation talablari endi dizayn darajasida belgilangani sababli qaror TBD emas.

---

### 3.6 W-04 — `ProductsService.createProduct()`

**Hozirgi holat (fakt).** `products.service.ts:56–83`. Chain: `getWritableSeller` (SellerProfile `FOR UPDATE`) → `lockCategoryAncestors(..., true)` → mahsulot soni → Category o‘qish → Product INSERT (`DRAFT`) → Variant INSERT: `stock: input.stock ?? 0`, `inventorySource: 'legacy'`, `isDefault: true`. Balance/movement yaratilmaydi. `CreateProductDto.stock` optional.

**`[MAVJUD]` talab.** E-06, E-07.

**Reservation’dan oldin:** `[TAKLIF]`
- Cutover tugagan seller uchun yangi variant legacy bo‘lmasligi kerak: `inventory_source='warehouse'`, legacy `stock=0`.
- Balance/movement **yaratilmaydi** — stock faqat warehouse receipt/adjustment yo‘li bilan kiradi (E-06).
- Guard qo‘shimcha lock class qo‘shmaydi (SellerProfile lock allaqachon olingan).

**Kutilgan post-cutover holat (audit F-06).** Yangi variant `inventory_source='warehouse'`, `stock=0` bo‘ladi va **`warehouse_inventories` qatori yaratilmaydi**. Bu izchil: hold/checkout balans qatorini `INSERT ... ON CONFLICT DO NOTHING` bilan lazy yaratadi, lock qiladi va keyin qayta o‘qiydi (`CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:198,206`); `selectWarehouses` esa balans qatori bo‘lmagan variantni «omborda mavjud emas» deb ko‘radi (`inventory.service.ts:504–507` `warehouse_inventories` bilan inner join qiladi) — bu `stock=0` bilan mos. **W-05 va W-08 yangi variantlari uchun ham aynan shu xulq.**

**`[QAROR]` (guard shartlari — O-02, O-03; §9.2, §9.3):** O-02 business/technical design accepted; implementation/migration/test pending.
- **O-02:** Cutover holati `seller_profiles.inventory_cutover_completed BOOLEAN NOT NULL DEFAULT false` orqali saqlanadi; mavjud sellerlar `false` bilan backfill qilinadi. Faol primary Warehouse mavjudligi va sellerning barcha legacy Variant’lari to‘liq migratsiya qilingani tekshirilgandagina flag `true` bo‘ladi. Cutover flagi va legacy inventory migration bitta atomik transaction’da bajariladi; partial migration flagni yoqmaydi. Checkout legacy stock fallback qilmaydi; cutover’dan keyingi Variantlar warehouse-managed va legacy stock `0` bo‘ladi.
- **O-03:** **Cutoverdan keyin `stock>0` yuborish rad etiladi;** `stock=0` yoki maydon yo‘qligi qabul qilinadi. Balance qatori yaratilmaydi (E-06). Xato kodi va rad etish qatlami (DTO yoki servis) **belgilanmagan** (§10).

**Reservation’dan keyin:** `[TAKLIF]` qo‘shimcha integratsiya yo‘q — bu path Balance’ga tegmaydi va mahsulot `DRAFT` holatida, ya’ni checkout-eligible emas. Uning yagona majburiyati: hech qachon checkout-eligible legacy stock yaratmaslik.

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/products/products.service.ts`; `src/products/dto/create-product.dto.ts`; yangi kichik guard helper (masalan `src/modules/inventory/inventory-source-policy.ts` — `[TAKLIF]`); `src/products/products.service.spec.ts`; `test/cart.pg-integration-spec.ts`.

**Kerakli testlar:**
- Unit: cutover seller’da `inventory_source='warehouse'` va `stock=0`; cutover tugamagan seller’da mavjud xulq saqlanadi.
- PG: cutover’dan keyin `createProduct` → DB assertion `inventory_source='warehouse'`, `stock=0`, tegishli `warehouse_inventories` va `inventory_movements` qatorlari **yo‘q**; mavjud `serializes legacy migration before a concurrent product and legacy variant creation` natijasi qayta ko‘riladi.

**Qabul mezonlari:** cutover seller’da yaratilgan mahsulotning birorta varianti legacy stock bilan checkout-eligible bo‘lmaydi; mavjud `creates the product and its Standart variant in one transaction` testi buzilmaydi (yangi shart cutover holatiga bog‘liq).

**Ochiq:** O-03 xato kodi/qatlami va O-12 testi — §10. O-02 ustun nomi/tipi/backfill endi dizayn qarori sifatida belgilangani bilan, uning schema/code/test implementatsiyasi hali bajarilmagan.
---

### 3.7 W-05 — `ProductsService.addVariant()`

**Hozirgi holat (fakt).** `products.service.ts:87–105`. Chain: `getWritableSeller` (SellerProfile `FOR UPDATE`) → `getDirectlyEditableProduct` (Category ancestors → Product `pessimistic_write`) → faol variantlar soni → Variant INSERT (`inventorySource: 'legacy'`, `stock: input.stock ?? 0`). Mahsulot faqat `DRAFT` yoki `REJECTED` holatida bo‘lishi talab qilinadi. Balance/movement yo‘q. `CreateProductVariantDto.stock` optional.

**`[MAVJUD]` talab.** E-06, E-07.

**Reservation’dan oldin:** `[TAKLIF]` W-04 bilan bir xil: cutover tugagan seller uchun yangi variant `inventory_source='warehouse'`, legacy `stock=0`, balance/movement yaratilmaydi. Qo‘shimcha nuance: mahsulot `DRAFT/REJECTED` bo‘lsa ham keyinchalik tasdiqlanishi mumkin — shuning uchun guard aynan shu yerda zarur.

**Reservation’dan keyin:** `[TAKLIF]` qo‘shimcha integratsiya yo‘q.

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/products/products.service.ts`; `src/products/dto/create-product-variant.dto.ts`; guard helper (W-04 bilan umumiy); `src/products/products.service.spec.ts`; `test/cart.pg-integration-spec.ts`.

**Kerakli testlar:**
- Unit: cutover seller’da `addVariant` warehouse-managed variant, `stock=0`; cutover tugamagan seller’da mavjud xulq.
- PG: cutover holatidagi seller mahsulotiga variant qo‘shilganda DB’da `legacy` stock va rezervatsiyaga tayyor stock paydo bo‘lmasligi.

**Qabul mezonlari:** cutover seller’da qo‘shilgan variant checkout-eligible legacy stock bermaydi; mavjud seller-ownership testlari buzilmaydi.

**Ochiq (rev 2):** W-04 bilan bir xil — qarorlar §9.2, §9.3, §9.7; kod va test yozilmagan. Qo‘shimcha: W-05 uchun ham `DRAFT/REJECTED` mahsulotga qo‘shilgan variant keyinchalik approve bo‘lishi hisobga olinadi.

---

### 3.8 W-06 — `ProductsService.updateVariantStock()`

**Hozirgi holat (fakt).** `products.service.ts:141–145` → `updateOperationalVariant` (`:167–192`). Chain: `getWritableSeller` → `getOperationallyEditableProduct` (Category ancestors → Product `pessimistic_write`) → Variant `findOne ... pessimistic_write` → guard: `changes.stock !== undefined && variant.inventorySource === 'warehouse'` bo‘lsa Conflict → `variants.update(...)`. Warehouse-managed variant uchun stock o‘zgarishi allaqachon rad etiladi; legacy variant uchun absolute stock yoziladi, ledger/movement yo‘q.

**`[MAVJUD]` talab.** E-06, E-07 («legacy checkout fallback yo‘q»).

**Reservation’dan oldin:** `[TAKLIF]` cutover tugagan seller’da legacy variant stock mutatsiyasi **fail-closed** rad etilsin (guard). To‘liq cutover’dan keyin seller’da legacy variant qolmasligi kutiladi, ammo guard himoya qatlami sifatida qoladi.

**Guard’ning aniq chegarasi (audit F-03).** Cutover guard **faqat `changes.stock !== undefined` bo‘lganda** ishga tushsin — `changes.stock !== undefined && cutover seller && variant.inventorySource === 'legacy'` → Conflict. `priceUzs` yoki `sellerWarehouseCode` yolg‘iz kelgan so‘rovlar cutover seller’da ham o‘tishi shart; aks holda guard butun `updateOperationalVariant`ga qo‘yilganda cutover’dan keyin seller narx yoki warehouse code’ni ham o‘zgartira olmaydi. Hozirgi warehouse-mode guard (`products.service.ts:183`) allaqachon aynan shunday yozilgan: `changes.stock !== undefined && variant.inventorySource === 'warehouse'`. Test: cutover seller’da `priceUzs`-only va `sellerWarehouseCode`-only yangilanish 200; `stock` maydoni bilan birga kelgan so‘rov Conflict.

**Reservation’dan keyin:** `[TAKLIF]` qo‘shimcha integratsiya yo‘q — legacy stock Reservation manbasi emas (E-06). **Shartli:** agar kelajakda bu endpoint warehouse-write’ga aylantirilsa, u Balance-aware writer sifatida protokolga qo‘shilishi kerak (Idempotency → SellerProfile → Category → Product → Variant → Balance → active sum) — bu `[OCHIQ]` (O-07).

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/products/products.service.ts`; guard helper; `src/products/products.service.spec.ts`.

**Kerakli testlar:**
- Unit: cutover seller’dagi legacy variantga stock update → Conflict; mavjud `does not allow the legacy stock endpoint to mutate a warehouse-managed variant` saqlanadi.
- Unit: mavjud `updates price, stock, and warehouse code on an approved product without changing product status` yangi guard sharoitida (cutover tugamagan seller) saqlanadi.

**Qabul mezonlari:** cutover seller’da legacy absolute stock o‘zgarmaydi; warehouse-managed variant yo‘li o‘zgarmaydi; mixed payload rad etilsa hech qanday maydon o‘zgarmaydi.

**`[QAROR]` O-07 (§9.7) — `ACCEPTED — business decision; implementation pending`:** cutovergacha legacy stock endpointlari ishlashi mumkin; cutoverdan keyin stock yozish rad etiladi (guard faqat `changes.stock !== undefined` bo‘lganda); `updateVariantOperations()` stock guard xatosida butun tranzaksiya rollback qilinadi. **Ochiq:** xato kodi va legacy endpointni kelajakda warehouse-write’ga aylantirish (§10); O-02 cutover ustuni dizayni qabul qilingan, implementatsiyasi pending.

---

### 3.9 W-07 — `ProductsService.updateVariantOperations()` (stock qismi)

**Hozirgi holat (fakt).** `products.service.ts:148–164` → `updateOperationalVariant` (W-06 bilan bir xil helper). `applyWarehouseStock([updated])` transaction’dan **keyin** faqat o‘qish uchun ishlatiladi — stock writer emas.

**`[MAVJUD]` talab.** E-06, E-07.

**Reservation’dan oldin:** `[TAKLIF]` W-06 bilan bir xil guard. Qo‘shimcha: **mixed payload atomikligi** — `priceUzs` + `stock` birga kelganda stock guard rad etsa, narx ham o‘zgarmasligi kerak (hozir hammasi bitta transaction ichida, shuning uchun throw rollback qiladi — test bilan qulflash kerak).

**Reservation’dan keyin:** `[TAKLIF]` qo‘shimcha integratsiya yo‘q (shartli O-07 W-06 bilan bir xil).

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/products/products.service.ts`; `src/products/dto/update-variant-operations.dto.ts` (agar validatsiya darajasida rad etish kerak bo‘lsa); guard helper; `src/products/products.service.spec.ts`.

**Kerakli testlar:** unit — mixed payload rollback; cutover seller’da stock maydoni rad; warehouse source’da mavjud reject testi.

**Qabul mezonlari:** rad etilgan so‘rovdan keyin `price_uzs`, `stock`, balance va ledger o‘zgarmagan; `applyWarehouseStock` faqat o‘qish ekani saqlanadi.

**`[QAROR]` O-07 (§9.7) — `ACCEPTED — business decision; implementation pending`:** `updateVariantOperations()` stock guard xatosida butun tranzaksiya rollback qilinadi — `priceUzs` qisman saqlanib qolmaydi. Bu xulq test bilan qulflanadi (mavjud kod throw qiladi, ammo test yozilmagan).

---

### 3.10 W-08 — `ProductRevisionsService.approveRevision()` / `applySnapshot()`

**Hozirgi holat (W-08 P2 implementatsiyasi, 2026-12-28).** `ProductRevisionsService.approveRevision()` avval SellerProfile’ni `FOR UPDATE` lock qiladi, Category ancestor’lari va Product lock’larini oladi, keyin seller cutover holatini o‘qib revision’ni validatsiya qiladi. Cutover qiymati approval vaqtida lock ostida qayta tekshiriladi. `ProductRevisionSnapshot.variants` yangi snapshotlarda `inventorySource` saqlaydi; DB’da oldindan saqlangan JSON snapshotlar uchun maydon optional hisoblanadi.
- Yangi Variant uchun post-cutover approval `inventory_source='warehouse'`, `stock=0` bilan INSERT qiladi; warehouse balance qatori yaratilmaydi. Musbat stock bo‘lsa approval `409 Conflict` bilan rad etiladi va transaction snapshot o‘zgarishlarini qo‘llamaydi.
- `inventorySource` ko‘rsatilmagan eski snapshotda yangi Variant bo‘lsa, approval `409 Conflict` bilan rad etiladi; manba taxmin qilinmaydi. Faqat mavjud Variantlarni o‘zgartiradigan eski snapshot qabul qilinadi va live Variant stock/source qiymatlari DB’dan olinadi.
- Mavjud Variant uchun `applySnapshot` faqat nom, barcode, default/archive maydonlarini yangilaydi; stock va `inventory_source` ustunlariga tegmaydi.

**`[MAVJUD]` talab.** E-06, E-07. Bu eng yuqori xavfli yo‘l: tasdiqlangan (`approved`) yoki `suspended` mahsulotga revision orqali yangi, hech qanday warehouse balance’da bo‘lmagan stock kiritilishi mumkin.

**Reservation’dan oldin:** `[TAKLIF]`
- Cutover tugagan seller uchun yangi variant INSERT’i `inventory_source='warehouse'` va legacy `stock=0` bilan bajarilsin.
- **`[QAROR]` H-02 (Rev 3):** Cutover’dan keyin yangi Variant yaratadigan Revision’da `stock > 0` bo‘lsa, **tasdiqlash rad etiladi**; qiymatni avtomatik `0` ga normalizatsiya qilish **mumkin emas**. Cutover’dan oldin tayyorlangan (stage qilingan), ammo cutover’dan keyin tasdiqlanadigan Revision’ga **tasdiqlash paytidagi (`approveRevision`)** cutover qoidalari qo‘llanadi — yangi Variant uchun `stock > 0` bo‘lsa, Revision tuzatilmaguncha tasdiqlanmaydi. **Business decision accepted; W-08/P2 implementation/test complete (§3.10, §9.5).**
- **`[QAROR]` L-02 (Rev 3):** `SellerProfile` lock va cutover holatini qayta tekshirish **`approveRevision` vaqtida** bajariladi. Revision tayyorlash (stage) bosqichi approval lock nuqtasi emas. **Business decision accepted; W-08/P2 implementation and lock-wait test complete. Reservation ↔ Revision synchronization remains deferred to P7.**
- Mavjud variantlarni yangilash xulqi o‘zgarmaydi (stock va source tegilmaydi).
- `[QAROR]` O-05 (§9.5) — biznes qarori qabul qilingan; P2 implementatsiya/testi bajarilgan. Yangi Revision snapshotlariga `inventorySource` qo‘shiladi. Eski snapshotda yangi Variant uchun maydon yo‘q bo‘lsa approval `409 Conflict` bilan rad etiladi; faqat mavjud Variantlar bor snapshot qabul qilinadi, ularning live stock/source qiymatlari o‘zgarmaydi.

**Reservation’dan keyin:** `[TAKLIF]`
- Mavjud variant apply stock’ni o‘zgartirmaydi → hold bilan bevosita ziddiyat yo‘q; serialization nuqtasi — **Product** lock’i. Hold/checkout yo‘li ham Product’ni Balance’dan oldin lock qiladi (E-09), shuning uchun tartib buzilmaydi.
- Yangi variant qatori hali yaratilgani yo‘q — real bloklanadigan qator bo‘lmaydi; **sun’iy lock qo‘shilmaydi** (contract §10 #5 talabi).
- Test: Reservation hold ↔ revision approval, ikkala start order; blocker PID Product qatorida ko‘rsatiladi; yangi-variant holatida lock wait “N/A” deb belgilanadi.

**O‘zgartirilishi mumkin bo‘lgan fayllar:** `src/products/product-revisions.service.ts`; `src/products/product-revision.entity.ts` (snapshot interfeysi — O-05 qarori); guard helper; `src/products/product-revisions.service.spec.ts`; `test/cart.pg-integration-spec.ts` (yoki yangi Reservation PG suite).

**Kerakli testlar:**
- Unit: cutover seller’da revision orqali yangi variant → `inventory_source='warehouse'`, `stock=0`; mavjud `applies an approved snapshot transactionally and preserves variant SKU` va `preserves live price, stock, and warehouse code when staging and approving existing variant revisions` saqlanadi.
- PG: revision approval cutover’dan keyin legacy stock yarata olmasligi; `Reservation ↔ revision` sinxronizatsiyasi (contract #5).

**P2 test dalili (2026-12-28):** ProductRevision, Cart va Inventory unit testlari `67/67 PASS`; `npm.cmd run test:cart:pg` `49/49 PASS`. PG test runner `postgres:17` image va `server_version` major `17` tekshiruvini ishlatdi; aniq minor versiya qayd etilmadi. Reservation bilan Revision sinxronizatsiya testi P7/Reservation bosqichida qoladi.

**Qabul mezonlari:** cutover’dan keyin revision yangi varianti checkout-eligible legacy stock bermaydi; mavjud variant revision’i live stock’ni o‘zgartirmaydi; hech qanday sun’iy lock yoki sun’iy kutish yo‘q.

**W-08/P2 statusi:** implementatsiya va yuqoridagi unit/PostgreSQL dalillari bajarilgan. Reservation bilan Revision sinxronizatsiyasi (P7) bajarilmagan va ochiq qoladi; bu P2 bajarilganini o‘zgartirmaydi.

---

### 3.11 Post-reservation read-path'lar — `[TAKLIF]` T-15 (audit F-02)

**Nima uchun alohida band.** §3.3–§3.10 faqat **yozuvchilarni** (writer) qamraydi. E-11 bo‘yicha hold/confirm/release `on_hand`ni o‘zgartirmagani uchun, hold yoqilgach **o‘qish** yo‘llari `available` uchun hamon `on_hand`ni yetarli deb ko‘rsatadi: foydalanuvchi UI’da noto‘g‘ri “mavjud” ko‘radi va checkout’da kutilmagan Conflict oladi.

**Qoida (E-03, `ORDER_CHECKOUT_SPEC.md:322`):** `available_quantity = on_hand_quantity - SUM(active remaining_quantity)`, bu yerda active = `remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')`.

**Qat’iy chegaraviy shart:** bu read-path’lar **snapshot** o‘qiydi — **lock olmaydi va kafolat bermaydi**. Parallel hold/buyurtma bilan natija eskirishi mumkin. Yakuniy qaror faqat checkout transaction’i tomonidan (class 10 Balance lock → class 11 Reservation, E-09) qabul qilinadi. Read-path raqami faqat UI/available-hint uchun.

| # | Read-path | Joy (fakt) | Hozir nima qiladi | Reservation’dan keyin `[TAKLIF]` |
|---|---|---|---|---|
| R-01 | `InventoryService.selectWarehouses()` | `inventory.service.ts:497–518` (SQL: 504–507) | `wi.on_hand_quantity >= $2` sharti bilan ombor tanlaydi; active reservation hisobga olinmaydi | nomzod ombor uchun `on_hand - active_reserved(warehouse, variant) >= quantity`; bajarilmasa mavjud `ConflictException('Bitta faol omborda so‘ralgan miqdor to‘liq mavjud emas')` |
| R-02 | `CartService` stock proyeksiyasi (3 joy) | `cart.service.ts:75` (`getCart`), `:253` (`lockVariantAfterCartRows`), `:344` (`getCartWithManager`) | warehouse-manbada `LEAST(COALESCE(SUM(wi.on_hand_quantity),0),99)`; active ayirmasi yo‘q | sum’dan active `remaining_quantity`ni ayirish, `0` dan pastga tushmaslik, `LEAST(...,99)` saqlanadi |
| R-03 | `ProductsService.listPublicProducts()` → `inStock` | `products.service.ts:308–310` | `BOOL_OR(on_hand_sum > 0)` | `on_hand_sum - active_reserved > 0` |
| R-04 | `ProductsService.applyWarehouseStock()` | `products.service.ts:432–440` (SQL: 435–436) | `COALESCE(SUM(wi.on_hand_quantity::numeric),0)::text` → `variant.stock` ga yoziladi (`findPublicProduct` ham shu yo‘ldan) | `SUM(on_hand) - SUM(active reserved)`, `0` dan pastga tushmaslik |

**O‘zgartirilmaydigan read-path’lar:**
- Seller/admin inventar hisobotlari (`listSellerInventory`, `adminListAllInventory`, `getInventoryPage`, `listMovements`) — jismoniy qoldiq hisoboti, `on_hand` o‘rinli.
- `inventory_source='legacy'` variantlar — checkout-eligible emas (E-06); ular bo‘yicha read-path o‘zgarmaydi.

**Lock / izchillik va aggregate SQL xavfsizligi (M-01):**
- Hech bir read-path lock olmaydi va global lock tartibiga (E-09) kirmaydi.
- **`[QAROR]` M-01 (`ACCEPTED — business decision; implementation pending`):** Reservation summalarini `InventoryBalance` qatorlarini **takroriy JOIN orqali ko‘paytirib yubormaydigan** (fan-out bo‘lmaydigan) usulda hisoblash shart. `SUM(wi.on_hand_quantity)` oldidan `inventory_reservation_items` bilan to‘g‘ridan-to‘g‘ri `LEFT JOIN` **taqiqlanadi**. Oldindan agregatsiya (pre-aggregated subquery/CTE) yoki alohida correlated scalar subquery ishlatiladi.
- `COALESCE(..., 0)` qo‘llanadi; active predikat: `remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')`.
- `available_quantity = on_hand_quantity - active_reserved` manfiy bo‘lsa, bu **integrity xatosi** sifatida qayd etiladi va operatsiya rad qilinadi (hech qachon `0` qilib yashirilmaydi yoki sotuvga chiqarilmaydi).
- Index: `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` §7 dagi active-set partial index `(warehouse_id, variant_id, …)`, predicate `remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')` ishlatiladi.

**Kerakli testlar (Reservation moduli bilan):**
- PG: hold yaratilgach `selectWarehouses` shu omborni tanlamasligi; hold expire bo‘lgach yana tanlanishi.
- PG: `getCart` qatori `available: false, unavailableReason: 'insufficient_stock'` bo‘lishi (hold `on_hand`dan ko‘p qismini band qilganda).
- Unit: `listPublicProducts` `inStock: false` — `on_hand = active_reserved`.
- PG: hold ostida `applyWarehouseStock` natijasidagi `stock` kamaygan bo‘lishi.

**Bajarish tartibi:** R-01…R-04 P5 (Reservation schema) dan keyin, P6 bilan bir bosqichda (§5.1).
**`[QAROR]` O-11 (§9.11) — `ACCEPTED — business decision; implementation pending`:** active-sum hisoblash yagona `ReservationService`/`Repository`da markazlashtiriladi; predicate `remaining_quantity > 0` va status `payment_pending` / `confirmed` / `partially_settled`; writerlar Balance lock’dan keyin hisoblaydi; read-path’lar lock olmaydi (snapshot).
**Ochiq:** active ayirmasi `LEAST(...,99)` cappi bilan qanday ketma-ketlikda qo‘llanishi (tavsiya: avval ayirish, keyin cap); helper shakli/joyi — §10.

---

## 4. Global lock order bilan mosligi

### 4.1 Writer’lar bo‘yicha tekshiruv

Global class raqamlari: 1 Idempotency · 4 SellerProfile · 6 Warehouse · 7 Category · 8 Product · 9 Product child/Variant · 10 InventoryBalance · 11 Reservation · 12 Ledger/Outbox (`ORDER_CHECKOUT_SPEC.md:632–643`).

| Writer | Hozirgi lock chain (class raqamlari) | Normativ tartibga mos? | Reja o‘zgarishi lock class qo‘shadimi? | Reservation integratsiyasi joylashuvi |
|---|---|---|---|---|
| W-01 `adjustInventory` | 1 advisory → 6 Warehouse → 7 Category → 8 Product → 9 Variant → 10 Balance → 12 Ledger | **Ha.** Class 4 ataylab skip — seller statusi faqat o‘qish, spec:651 ruxsat beradi | Yo‘q | 10 Balance lock’dan keyin 11 Reservation o‘qish |
| W-02 `transferInventory` | 1 advisory → 6 Warehouse (sorted) → 7 Category → 8 Product → 9 Variant → 10 Balance (pairs sorted) → 12 Ledger | **Ha** | Yo‘q | 10 → 11 (source pair) |
| W-03 `migrateLegacyStock` | 1 advisory (sorted opening keys) → 4 SellerProfile → 6 Warehouse → 7 Category → 8 Product (sorted) → 9 Variant (sorted) → 10 Balance → 12 Ledger | **Ha** | Yo‘q (primary tekshiruvi allaqachon olingan lock ostida o‘qiladi) | 10 → 11 (flip oldidan) |
| W-04 `createProduct` | 4 SellerProfile → 7 Category → 8 Product → 9 Variant | **Ha;** 6/10 skip | Yo‘q | Balance yo‘q — Reservation’ga tegmaydi |
| W-05 `addVariant` | 4 → 7 → 8 → 9 | **Ha** | Yo‘q | — |
| W-06 `updateVariantStock` | 4 → 7 → 8 → 9 | **Ha** | Yo‘q | — |
| W-07 `updateVariantOperations` | 4 → 7 → 8 → 9; keyin tx’dan tashqari faqat o‘qish | **Ha** | Yo‘q | — |
| W-08 `approveRevision` / `applySnapshot` | 4 SellerProfile → 7 Category → 8 Product → 9 ProductRevision → (qayta) 8 Product → 9 ProductVariant | **Ha** | Yo‘q | Product lock serializatsiya qiladi |

### 4.2 Diqqat talab qiladigan nuqtalar

- **N-1.** `approveRevision` `seller_profiles`ni ikki marta lock qiladi (hint lock + `lockProduct` ichida). Bir xil qator; qayta lock class emas, tartib buzilmaydi.
- **N-2.** Revision yo‘lida `ProductRevision` (class 9) `ProductVariant` yozuvlaridan oldin lock qilinadi — class 9 ichidagi fixed order (`ProductRevision → ProductVariant`, spec:640) ga mos.
- **N-3.** W-01/W-02 dagi `INSERT warehouse_inventories` implicit FK `KEY SHARE` oladi, lekin Warehouse (6) va Variant (9) allaqachon explicitly lock qilingan — yangi class paydo bo‘lmaydi.
- **N-4.** `InventoryMovement.actor_user_id` FK kechki `KEY SHARE` User qatorini oladi. Bu reja User → Warehouse teskari yo‘lini kiritmaydi (`LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md` §10).
- **N-5.** W-04/W-05 yangi qator INSERT qiladi: eski qator lock’i yo‘q, shuning uchun class buzilishi mumkin emas.
- **N-6.** Pre-cutover guard’larning barchasi `SellerProfile` lock’i allaqachon ushlangan holatda faqat **o‘qiydi** — qo‘shimcha lock talab qilmaydi.
- **N-7.** Reservation integratsiyasi faqat **class 11** da bo‘ladi va faqat class 10 Balance lock’idan keyin. Reservation’ni Balance’dan oldin yoki `SKIP LOCKED` bilan lock qilish taqiqlanadi (`ORDER_CHECKOUT_SPEC.md:363–364, 642`).
- **N-8.** W-08 yangi variant qatori uchun hech qanday shared qator yo‘q → sinxronizatsiya Product lock’ida; **sun’iy lock qo‘shilmaydi** (contract §10 #5).

**Xulosa:** sakkiz writer’ning hozirgi source-level lock order’i normativ tartibga mos; rejasidagi barcha o‘zgarishlar global tartibni o‘zgartirmaydi va yangi lock class kiritmaydi. Bu **source-level tekshiruv**.

**Runtime holati (2026-12-26, audit F-05; PostgreSQL readiness).** `npm run test:cart:pg` (`test/cart.pg-integration-spec.ts`, real PostgreSQL) → **41 passed / 41**, 0 failed, 0 skipped, exit 0, 27.03s. Cart integration test muhiti `test/postgres/cart.compose.yml`da PostgreSQL 17 deb belgilangan va `test/cart-test-data-source.ts` server major versiyasini tekshiradi. Bu natija faqat **Lock Protocol Phase 1** (Cart ↔ Product / Variant / Category / Inventory) runtime dalilidir. Cart PostgreSQL integration infratuzilmasidan Reservation testlari uchun qayta foydalanish mumkin. **Reservation-specific concurrency testlari hali yozilmagan va bajarilmagan**; Reservation entity/testlari, expiry/payment poygasi, active-sum guard’lari va cutover primary guard’i yo‘q. E-10 va B-04 ochiq qoladi.

---

## 5. Risklar va bog‘liqliklar bo‘yicha tartib

### 5.1 Bosqichlar

| Bosqich | Ish | Bloklovchi bog‘liqlik | Xavf |
|---|---|---|---|
| **P0** | Biznes qarorlar B-01, O-02…O-12 qabul qilingan; O-02/O-04/O-06 business/technical design ham aniqlashtirildi, implementatsiya pending. **Qolgan gate:** vakolatli B-01 imzosi, DBA/Platform ko‘rigi va texnik ochiq masalalar (§10) | Rasmiy tasdiq / DBA ko‘rigi | — |
| **P1** | W-03 (pre): primary warehouse guard + preview scope + `warehouses.is_primary` migration + `inventory_cutover_completed` + yangi seller uchun avtomatik inactive primary Warehouse | O-02/O-04/O-06 design accepted; implementation, migration review, existing seller controlled primary operation va DTO/RBAC tests pending | Yuqori — stock noto‘g‘ri warehouse’ga tushishi |
| **P2** | **W-08 (pre) — COMPLETE:** yangi revision snapshotlarida `inventorySource`; approval-time cutover qayta tekshiruvi; yangi post-cutover Variant `warehouse`/`stock=0`; ambiguous old snapshot va musbat stock rad etiladi | O-02 flag mavjud; O-05 eski snapshot qoidasi loyiha egasi tanlovi bilan aniqlangan | **Yopildi va dalil bilan tekshirildi:** 67/67 unit; 49/49 PostgreSQL 17 major integration |
| **P3** | W-04, W-05 (pre): create/add guard (`stock>0` rad, `stock=0` yoki yo‘q qabul) + O-12 SellerProfile lock protokoli | O-02 flag implementatsiyasi, O-03 xato kodi/qatlami | Yuqori — DRAFT mahsulot keyin approve bo‘ladi |
| **P4** | W-06, W-07 (pre): legacy stock mutatsiyasi fail-closed (faqat `changes.stock !== undefined`) + rollback testi | O-02 flag implementatsiyasi, O-07 xato kodi | O‘rta |
| **P5** | Reservation schema + domain + `ParentOrder.payment_expires_at` + markaziy `ReservationService`/`Repository` (O-11) + `WarehouseReceipt` alohida loyihasi/migratsiyasi (O-10) | B-01 rasmiy hujjat moslashtiruvi (§11); B-03, B-04; DBA/Platform ko‘rigi | — (bu reja doirasida kod yozilmaydi) |
| **P6** | W-01, W-02 (post): active-sum guard (O-11) + R-01…R-04 read-path’lar (§3.11, lock’siz snapshot) | P5 | Yuqori — oversell, lekin P5 gacha imkonsiz |
| **P7** | W-03 (post) + W-08 (post serialization test) + O-09 payment/expiry race testlari | P5 | Past (himoya qatlami) |
| **P8** | Activation gate tekshiruvi (E-10) | P1–P7 + real-PG dalillar | — |

### 5.2 Nima uchun shu tartib

1. **P0 dagi biznes qarorlar qabul qilindi, ammo implementatsiya va rasmiy gate’lar ochiq.** Yagona guard sharti (O-02 / H-01), `stock>0` rad etilishi (O-03 / H-02), primary modeli va almashtirish tartibi (O-04 / H-03) hamda lock protokoli (O-12 / L-02) §9 da qayd etildi. **Pre-reservation cutover P1–P4 ham alohida texnik, DBA va rasmiy tasdiq shartlari yopilmaguncha BLOCKED** (§10). **Reservation / Checkout Phase B (P5–P8) ham BLOCKED.**
2. **P1 — dependency ildizi.** Cutover bo‘lmasa checkout umuman ochilmaydi (E-06). `warehouses.is_primary` migration fayli va DBA/Platform ko‘rigi hali yo‘q.
3. **P2 — eng yuqori jim xavf (W-08 implementatsiyasi bilan bartaraf etildi).** Revision orqali approved mahsulotga yangi legacy stock kiritilishining oldi olindi; P2 unit va PostgreSQL test dalillari §3.10 da. P3/P4 writer guard’lari alohida bosqich bo‘lib qoladi.
4. **P3 → P4** kamayuvchi xavf: create/add faqat DRAFT mahsulotga tegadi; legacy absolute stock update esa legacy variant checkout-eligible bo‘lmagani uchun kichikroq.
5. **W-01/W-02 oversell xavfi eng katta, lekin P5 dan oldin real xavf emas** — Reservation modeli yo‘q. Shuning uchun ular P6 ga tushadi; ularni oldinroq qilish mumkin emas. R-01…R-04 read-path’lar ham shu bosqichda: ular bir xil active-sum helper’iga tayanadi (O-11).
6. **P8 — E-10 gate:** barcha writer’lar va real PG dalillar tayyor bo‘lmaguncha hold’lar yoqilmaydi.

**Izoh (audit F-04):** jadvalda P2 «Eng yuqori», P1 «Yuqori» deb baholangan, lekin tartib P1 → P2. Bu ziddiyat emas — **P1 bog‘liqlik ildizi** (E-06, cutover bo‘lmasa checkout umuman ochilmaydi), P2 esa P1 ga bog‘liq emas va **parallel** bajariladi (§5.3). Ustuvorlik xavf emas, bog‘liqlik tartibida.

### 5.3 Parallel bajarish mumkin bo‘lgan guruhlar

- P1 va P2 bir-biridan mustaqil (turli fayllar, turli decisionlar) edi; W-08/P2 implementatsiyasi va dalillari §3.10 da qayd etilgan. P3/P4 statuslari o‘zgarmaydi.
- P3 va P4 yagona guard’ga tayanadi — bitta cohesiv o‘zgarish sifatida bajarilishi tavsiya qilinadi.
- P6 va P7 bir xil `inventory.service.ts` faylida — ketma-ket.

---

## 6. Masalalar reyestri (Rev 2 qarorlari bilan yangilangan)

Quyidagi jadvalda rev 1 da ochiq turgan B-01/O-02…O-12 bandlarning biznes qarorlari `[QAROR]` (§9) ga ko‘chirildi. **O-05/W-08 P2 implementatsiyasi va test dalili bilan bajarilgan; qolgan texnik/rasmiy ochiq bandlar §10 da alohida berilgan.** Bu boshqa bandlar texnik jihatdan bajarilgan yoki vakolatli imzo bilan yopilgan degani emas.

| ID | Masala | Ta’sir | Kimdan javob / mas’ul rol | Holat (qaror / implementatsiya) |
|---|---|---|---|---|
| **O-01 (B-01)** | 15 daqiqalik deadline authoritative manbasi: **B varianti** (`ParentOrder.payment_expires_at` yagona manba; Reservation’da mustaqil `expires_at` yo‘q) | P5 va butun Reservation schema | Qaror egasi + Checkout/Product + Payment + Backend Architect + DBA/Platform | `[QAROR]` — §9.1 (`ACCEPTED — business decision; implementation pending`); rasmiy imzo va spec yangilanishi ochiq (§10, §11) |
| **O-02** | `seller_profiles.inventory_cutover_completed BOOLEAN NOT NULL DEFAULT false`; existing sellerlar false; active primary tekshiruvi va barcha legacy Variant’larning to‘liq migratsiyasi bilan bitta atomik tx’da true; partial migration cutover qilmaydi | W-03…W-08 | Product/Checkout owner + Backend | `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/MIGRATION/TEST: OPEN / PENDING` — §9.2 |
| **O-03** | Cutover’dan keyin `stock>0` yuborish rad etiladi; `stock=0` yoki maydon yo‘qligi qabul qilinadi | W-04, W-05 | Product/Checkout owner | `[QAROR]` — §9.3 (`ACCEPTED — business decision; implementation pending`); xato kodi/qatlami ochiq (§10) |
| **O-04** | `warehouses.is_primary BOOLEAN NOT NULL DEFAULT false` + `is_active=true AND is_primary=true` partial unique index; existing warehouses false, no automatic primary; explicit controlled selection; SellerProfile lock + tx swap old false → new true; active Reservation blocks swap | W-03 | Product/Inventory owner; DBA/Platform review alohida gate | `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/MIGRATION/TEST: OPEN / PENDING` — §9.4; DBA review ochiq (§10) |
| **O-05** | Yangi Revision snapshotlariga `inventorySource` qo‘shiladi; manbasi yo‘q eski snapshotdagi yangi Variant rad etiladi, existing-only snapshot qabul qilinadi; mavjud Variant stock/source o‘zgarmaydi | W-08 | Product/Backend | **BUSINESS DECISION: ACCEPTED; P2 IMPLEMENTATION/TEST: COMPLETE** — §3.10, §9.5; Reservation sync P7 da pending |
| **O-06** | Yangi seller profile bilan bitta `is_primary=true, is_active=false` Warehouse atomik yaratiladi; existing `name`, `address`, `latitude`, `longitude` ariza DTO’siga kiritiladi; tekshiruvdan keyin mavjud `admin` + `warehouses.admin.manage` gate orqali Platform Administrator faollashtiradi | W-03 | Seller/Operations + Backend | `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/TEST: OPEN / PENDING` — §9.6; DTO/service/test pending |
| **O-07** | Cutovergacha legacy stock endpointlari ishlashi mumkin; cutoverdan keyin stock yozish rad etiladi; `updateVariantOperations()` xatoda butun tx rollback qiladi | W-06, W-07 | Product owner | `[QAROR]` — §9.7 (`ACCEPTED — business decision; implementation pending`); xato kodi va kelajakdagi deprecate rejasi ochiq (§10) |
| **O-08** | B-01 ga bog‘liq tafsilotlar `ParentOrder.payment_expires_at` yagona manba ekaniga moslashtiriladi | P0, P5 | Qaror egasi | `[QAROR]` — §9.8 (`ACCEPTED — business decision; implementation pending`); normativ spec/plan moslashtiruvi ochiq (§11) |
| **O-09** | ParentOrder payment muvaffaqiyatida tegishli SellerOrder va Reservation bitta tx’da tasdiqlanadi; expiry ParentOrder lock ostida; to‘lanmaganlar bo‘shatiladi; kechikkan payment orderni qayta ochmaydi | P5, P7 | Checkout/Product | `[QAROR]` — §9.9 (`ACCEPTED — business decision; implementation pending`); implementatsiya/test ochiq (§10) |
| **O-10** | Alohida `WarehouseReceipt` jarayoni (hujjat, qatorlar, miqdorlar, `InventoryMovement` bog‘lanishi); `adjustInventory()` inventarizatsiya farqi va qo‘lda tuzatish uchun qoladi | W-04, W-05, W-08 natijasi | Product/Inventory | `[QAROR]` — §9.10 (`ACCEPTED — business decision; implementation pending`); schema/API/kontrakt ochiq (§10) |
| **O-11** | Umumiy `ReservationService`/`Repository` active-sum hisoblashni markazlashtiradi; predicate: `remaining_quantity > 0` va status `payment_pending`/`confirmed`/`partially_settled`; writerlar Balance lock’dan keyin; read pathlar lock olmaydi | W-01, W-02, W-03 (post), R-01…R-04 | Backend Architect | `[QAROR]` — §9.11 (`ACCEPTED — business decision; implementation pending`); implementatsiya/test ochiq (§10) |
| **O-12** | Migration va Product/Variant yaratish bir xil `SellerProfile` lock protokoliga amal qiladi; lock’dan keyin cutover qayta tekshiriladi; cutoverdan keyin legacy Variant yaratilmaydi | W-03, W-04, W-05 | Backend + DBA | `[QAROR]` — §9.12 (`ACCEPTED — business decision; implementation pending`); PG test va solishtirish ochiq (§10) |

Qo‘shimcha: `RESERVATION_TECHNICAL_CONTRACT.md` §11.3 dagi D-01…D-08 biznes qarorlari **ACCEPTED**; texnik implementatsiya va testlar pending. §11.4 dagi B-03 va B-04 blocker holatida qoladi (§10).

---

## 7. Mavjud qarorlar, qabul qilingan biznes qarorlari va yangi takliflar — alohida

### 7.1 Mavjud (`[MAVJUD]`) — bu hujjat tasdiqlamaydi, faqat iqtibos qiladi

E-01…E-11 (§1 jadvali). Qisqasi: 15 daqiqa va payment-success qoidasi; expiry/payment poygasi; active predicate va counter tengligi; to‘liq qator + warehouse split; `new_on_hand >= active_reserved`; legacy fallback taqiqi va primary cutover; cutover’dan keyin yangi variant warehouse-managed; `warehouses.is_primary` modeli; global lock order; enablement gate; `InventoryMovement` va `ReservationEvent` ajratilishi.

### 7.2 Rev 2 da qabul qilingan biznes qarorlar (`[QAROR]`)

B-01, O-02…O-12 (§9 da to‘liq tafsilot bilan). O-05/W-08 P2 implementatsiya/testi bajarilgan; qolgan texnik ishlar §9 va §10 dagi alohida holatlarda ko‘rsatilgan. Biznes qarorlarining qabul qilingani vakolatli tashkiliy, yuridik yoki DBA tasdig‘i o‘rnini bosmaydi.

### 7.3 Qolgan texnik takliflar (`[TAKLIF]`) — tasdiqlanmagan implementatsiya detallari

| ID | Taklif | Holat (Rev 2) |
|---|---|---|
| T-01 | Cutover holati uchun yagona guard helper; W-04…W-08 bir xil shartni ishlatadi | `[TAKLIF]` — O-02/O-03 biznes qoidasini amalga oshiruvchi helper shakli |
| T-02 | `migrateLegacyStock` maqsad warehouse `is_primary` bo‘lmasa rad etadi; `previewLegacyStock` primary bo‘yicha cheklanadi | `[QAROR]` O-02/O-04 bilan mos; implementatsiya pending |
| T-03 | W-01: Balance lock’dan keyin active sum; manfiy delta `after < activeReserved` bo‘lsa Conflict, movement yo‘q | `[QAROR]` O-11 + E-05 bilan mos; implementatsiya pending |
| T-04 | W-02: source pair active sum; transfer-out sharti `source.on_hand - quantity >= activeReserved`; transfer-in hold’larni o‘zgartirmaydi | `[QAROR]` O-11 + E-05 bilan mos; implementatsiya pending |
| T-05 | W-03: `inventory_source` flip’dan oldin Reservation mavjud emasligi sharti | `[TAKLIF]` — himoya qatlami, implementatsiya pending |
| T-06 | W-08: cutover seller’da yangi variant `inventory_source='warehouse'`, `stock=0`; mavjud variant apply o‘zgarmaydi | **Bajarildi (W-08/P2);** unit va PostgreSQL dalili §3.10 da; Reservation sync P7’da pending |
| T-07 | W-06/W-07: cutover seller’da legacy stock fail-closed — guard **faqat `changes.stock !== undefined`** bo‘lganda; stock bo‘lmagan yangilash (narx, warehouse code) o‘tadi; mixed payload atomikligi test bilan qulflanadi | `[QAROR]` O-07 + audit F-03 bilan mos; implementatsiya pending |
| T-08 | Reservation o‘qish faqat class 10 Balance lock’idan keyin, class 11 da | `[QAROR]` O-11 + E-09 bilan mos; implementatsiya pending |
| T-09 | B-01 A/B/C texnik solishtirmasi (§2.2) — tahlil tarixi (B tanlandi, A/C rad etildi) | Tahlil sifatida saqlanadi |
| T-10 | B-01 qaror yozuvi shabloni (`B-01-DR-001`) (§2.4) | Rasmiy imzo uchun shablon sifatida saqlanadi |
| T-11 | Ish tartibi P0…P8 (§5) | `[TAKLIF]` |
| T-12 | Guard helper’i uchun nom/joy taklifi (masalan `src/modules/inventory/inventory-source-policy.ts`) | `[TAKLIF]` |
| T-13 | W-08 (post): serialization Product lock’ida; yangi variant qatori uchun sun’iy lock yo‘q | `[TAKLIF]` |
| T-14 | Har bir writer uchun real-PG acceptance: blocker PID, `pg_blocking_pids`, `deadlocks` delta 0, balance/ledger/counter reconciliation | `[TAKLIF]` |
| T-15 | Reservation’dan keyin read-path’lar (R-01…R-04): `selectWarehouses`, Cart stock proyeksiyasi, public `inStock`, `applyWarehouseStock` — `on_hand - active_reserved`, lock’siz snapshot (§3.11) | `[QAROR]` O-11 bilan mos; implementatsiya pending |

---

## 8. Yakuniy blocker statusi

| Blocker | Holat (Rev 3) | Nima uchun / nima qoldi | Yopish sharti |
|---|---|---|---|
| **B-01** | **DECIDED — B varianti; implementation pending** | Biznes qarori qabul qilindi (§9.1): `ParentOrder.payment_expires_at` yagona muddat manbai, Reservation’da mustaqil `expires_at` bo‘lmaydi. Ammo `ParentOrder` jadvali/ustuni kodda yo‘q, `ORDER_CHECKOUT_SPEC.md` §§8.2/8.4 matni hali moslashtirilmagan, `B-01-DR-001` imzolanmagan va DBA/Platform ko‘rigi olinmagan | Vakolatli imzo (`B-01-DR-001`), normativ spec/plan/contract moslashtiruvi (§11), DBA/Platform ko‘rigi, `ParentOrder.payment_expires_at` va index implementatsiyasi + PG testlar |
| **B-02** | **BLOCKER — implementation pending** | Biznes qarorlari qabul qilindi (§9.2–§9.12), lekin **texnik blocker olib tashlanmadi:** cutover guard’lari kodda yo‘q; `warehouses.is_primary` va seller cutover ustuni schema’da yo‘q; `WarehouseReceipt` jarayoni yo‘q; Reservation invarianti sakkiz writer’dan hech birida yo‘q | P1–P4 cutover tuzatishlari + P5 (`WarehouseReceipt` + Reservation schema/service) + P6–P7 (writer/read-path integratsiyasi) + real-PG dalillar (E-10 gate) |

**O‘zgarmagan va alohida qayd etilgan holatlar:**
- **Reservation / Checkout Phase B implementatsiyasi:** **BLOCKED**.
- **Pre-reservation cutover (P1–P4):** **BLOCKED** — alohida texnik, DBA va rasmiy tasdiq shartlari yopilmaguncha boshlanmaydi (§10).
- **B-03 va B-04:** blocker holatida; D-01…D-08 biznes qarorlari qabul qilingan, texnik implementatsiya va testlar §10 da pending.
- **Biznes qarorlari implementatsiya ruxsati emas:** hech qanday kod, schema, migration yoki runtime dalili yaratilmadi.

**Bu hujjat bilan nima qilindi (Rev 3):** faqat hujjat yangilandi — H-01…H-04, M-01…M-03, L-01…L-03 qarorlari va tuzatishlari kiritildi; §9.1–§9.12 ning har biriga alohida `Texnik implementatsiya talabi` bandi qo‘shildi; §9.13 (audit qarorlari bog‘lanishi) qo‘shildi; §10 alohida blockerlar reyestriga aylantirildi. Source code, entity, schema, migration, trigger, test, config o‘zgartirilmadi; test, build, lint, SQL, DB yoki Docker amali bajarilmadi; commit/push/reset/revert qilinmadi.

---

## 9. Qabul qilingan qarorlar reyestri (Decision Register)

> **Muhim ogohlantirish:** Quyidagi qarorlar suhbat doirasida qabul qilingan biznes qarorlaridir. **O-05/W-08 bundan mustasno:** uning P2 implementatsiyasi va test dalili §3.10’da qayd etilgan. Qolgan qarorlar implementatsiya ruxsati yoki vakolatli tashkiliy, yuridik yoxud DBA tasdig‘i o‘rnini bosmaydi; ularning texnik holati §10’da ko‘rsatilgan.

### 9.1 O-01 (B-01) — 15 daqiqalik payment deadline yagona manbasi

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** `ParentOrder.payment_expires_at` yagona muddat manbai. Reservation ichida mustaqil `expires_at` bo‘lmaydi. (B varianti; A va C variantlari rad etildi.) Reservation uchun canonical kutish statusi `payment_pending`; deadline’ga teng vaqt ham muddati tugagan hisoblanadi (**H-04**).
- **Texnik implementatsiya talabi:** Status mapping: `ParentOrder.payment_status IN ('pending','processing')` ↔ `SellerOrder.fulfillment_status = 'awaiting_payment'` ↔ `ReservationItem.status = 'payment_pending'`. Candidate qidiruv lock’siz `ParentOrder` jadvalidan `payment_status IN ('pending','processing') AND payment_expires_at <= clock_timestamp()` bo‘yicha bajariladi. Lock olinganidan keyin `clock_timestamp() >= payment_expires_at`, `ParentOrder` to‘lanmaganligi va Reservation `payment_pending` holati qayta tekshiriladi (**H-04**). Lock tartibi: `ParentOrder → SellerOrder → Balance → Reservation` (E-09 to‘liq global tartibi ichida). Reservation jadvalida/entity’sida `expires_at` maydoni yaratilmaydi.
- **Ta’sirlangan komponentlar:** Checkout (`ParentOrder` yaratish), Payment callback/expiry worker, Reservation moduli (kelajakda), `ORDER_CHECKOUT_SPEC.md` §§3.4/4.2/4.3/8.2/8.4, `RESERVATION_TECHNICAL_CONTRACT.md`.
- **Migration talabi:** `parent_orders.payment_expires_at` ustuni va partial candidate index `(payment_expires_at, id)` (`WHERE payment_status IN ('pending','processing')`). Reservation jadvalida `expires_at` ustuni **yaratilmaydi**. (Hozir `src/` da `ParentOrder` / `payment_expires_at` mavjud emas — 0 natija.)
- **Test talabi:** Real PG testlar: candidate query lock’siz faqat muddati o‘tgan `pending`/`processing` ParentOrder’larni topishi; `clock_timestamp() = payment_expires_at` chegara holati muddati tugagan deb baholanishi; expiry va payment callback poygasida yagona g‘olib; confirmed Reservation 15 daqiqadan keyin expire bo‘lmasligi.
- **Qabul mezonlari:** Reservation entity/migration’da `expires_at` yo‘q; barcha expiry qarorlari `ParentOrder.payment_expires_at` va PostgreSQL `clock_timestamp()` asosida ParentOrder lock ostida qabul qilinadi; deadlock delta 0.
- **Rasmiy tasdiq / ochiq gate:** `B-01-DR-001` imzolanmagan, normativ `ORDER_CHECKOUT_SPEC.md` va `RESERVATION_TECHNICAL_CONTRACT.md` yangilanmagan, DBA/Platform ko‘rigi olinmagan (§10 `B-01-GOV`, `DBA-REV`, §11).

### 9.2 O-02 — Seller darajasidagi cutover holati va legacy migration atomikligi

- **Holat:** `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/MIGRATION/TEST: OPEN / PENDING`
- **Biznes qarori:** Cutover holati seller darajasida saqlanadi. Primary Warehouse va muvaffaqiyatli migratsiyasiz cutover bo‘lmaydi. Migratsiya va cutover atomik. Cutovergacha legacy mahsulot Checkout’da sotilmaydi. Keyingi Variantlar `warehouse`, `stock=0`. (**H-01:**) Yangi seller uchun faol primary Warehouse tasdiqlangach, legacy Variant mavjud bo‘lmasa, bo‘sh migratsiya muvaffaqiyatli hisoblanadi va cutover yakunlanishi mumkin. Mavjud seller uchun barcha legacy Variantlar tekshirilib, **to‘liq migratsiya** muvaffaqiyatli tugagandagina cutover amalga oshiriladi; qisman migratsiya cutover holatini yoqmaydi; migratsiya xatosida cutover holati o‘zgarmaydi.
- **Texnik implementatsiya talabi:** Barcha jarayon `SellerProfile` row lock va **bitta atomik transaction** ichida bajariladi (**H-01**). Lock ostida faol primary Warehouse mavjudligi va seller’ning barcha legacy Variantlari tekshiriladi; 0 legacy Variant holatida bo‘sh migratsiya qabul qilinadi; qolgan hollarda bitta ham legacy Variant migratsiyasiz qolsa cutover flagi yoqilmaydi. Checkout’da legacy variant fail-closed rad etiladi.
- **Ta’sirlangan komponentlar:** `SellerProfile` entity/service, `InventoryService.migrateLegacyStock()` / `previewLegacyStock()`, `ProductsService.createProduct()` / `addVariant()`, `ProductRevisionsService.approveRevision()`, Checkout eligibility tekshiruvi, umumiy cutover guard helper.
- **Migration talabi:** additive migration `seller_profiles.inventory_cutover_completed BOOLEAN NOT NULL DEFAULT false` qo‘shadi; mavjud sellerlar `false` bo‘lib qoladi. `true` faqat faol primary Warehouse tasdiqlangach va barcha legacy Variant’lar to‘liq migratsiya qilingach, shu legacy migration transaction ichida set qilinadi. `down` completed cutover mavjud bo‘lsa holatni o‘chirmasdan rollback’ni rad etadi.
- **Test talabi:** PG testlar: (1) faol primary Warehouse yo‘q bo‘lsa cutover rad etilishi; (2) 0 legacy Variantli yangi sellerda bo‘sh migratsiya cutover’ni yoqishi; (3) mavjud sellerda qisman migratsiya cutover’ni yoqmasligi; (4) migratsiya xato bersa cutover holati rollback bo‘lishi; (5) cutovergacha legacy variant Checkout’da rad etilishi; (6) cutoverdan keyingi yangi variant `inventory_source='warehouse'`, `stock=0`, balans qatorisiz.
- **Qabul mezonlari:** Migratsiya va `inventory_cutover_completed` bitta tranzaksiyada yangilanadi; qisman cutover holati bo‘lmaydi; legacy fallback Checkout’da ishlamaydi.
- **Implementatsiya gate:** Schema/code/test hali yo‘q. DBA/Platform DDL, migration transaction va rollback xavfsizligini hali ko‘rib chiqmagan (`DBA-REV`); bu dizayn yozuvi DBA approval emas.

### 9.3 O-03 — Cutoverdan keyin `stock>0` yuborishni rad etish

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** Cutoverdan keyin `stock>0` yuborish rad etiladi. `stock=0` yoki maydon yo‘qligi qabul qilinadi.
- **Texnik implementatsiya talabi:** `SellerProfile` lock ostida cutover holati qayta o‘qiladi (**O-12**). Cutover tugagan seller uchun `stock > 0` kelsa xato qaytariladi (qiymatni `0` ga jim normalizatsiya qilish taqiqlanadi). `stock === 0` yoki `stock === undefined` holatida Variant `inventory_source='warehouse'`, `stock=0` bilan yaratiladi; `warehouse_inventories` va `inventory_movements` yozilmaydi.
- **Ta’sirlangan komponentlar:** `ProductsService.createProduct()` (`CreateProductDto`), `ProductsService.addVariant()` (`CreateProductVariantDto`), umumiy cutover guard helper.
- **Migration talabi:** Yo‘q (validatsiya / servis qoidasi).
- **Test talabi:** Unit va PG testlar: cutover seller uchun `stock > 0` → rad (yozuv/balance/movement yaratilmaydi); `stock = 0` → qabul (`warehouse`, `stock=0`); `stock` maydoni yo‘q → qabul (`warehouse`, `stock=0`); cutover tugamagan seller uchun mavjud xulq saqlanadi.
- **Qabul mezonlari:** Cutoverdan keyin `createProduct` yoki `addVariant` orqali `stock > 0` kiritib bo‘lmaydi; `warehouse_inventories` va `inventory_movements` yozilmaydi.
- **Rasmiy tasdiq / ochiq gate:** HTTP/error kodi (`400` vs `409`) va rad etish qatlami (DTO vs servis) hali belgilanmagan (§10 `TECH-API`).

### 9.4 O-04 — `warehouses.is_primary` ustuni, partial unique index va almashtirish tartibi

- **Holat:** `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/MIGRATION/TEST: OPEN / PENDING`
- **Biznes qarori:** `warehouses.is_primary BOOLEAN NOT NULL DEFAULT false`; faol primary Warehouse uchun seller bo‘yicha partial unique index. Almashtirish seller lock va tranzaksiya bilan. Avtomatik primary almashtirish yo‘q. (**H-03:**) Eski primary Warehouse’da faol Reservation mavjud bo‘lsa, primary almashtirish/deaktivatsiya bloklanadi; faol Reservation’lar terminal holatga o‘tmaguncha operatsiya bajarilmaydi.
- **Texnik implementatsiya talabi:** `SellerProfile` row lock va **bitta transaction** ichida bajariladi (**H-03**). Partial unique index deferrable bo‘lmagani uchun qat’iy statement tartibi: **1)** eski primary Warehouse’da faol Reservation yo‘qligini tekshirish (agar bor bo‘lsa rad etish), **2)** avval eski Warehouse’da `is_primary = false`, **3)** keyin yangi faol Warehouse’da `is_primary = true`. Deaktivatsiyada avtomatik boshqa omborni primary qilib qo‘yish taqiqlanadi.
- **Ta’sirlangan komponentlar:** `Warehouse` entity, warehouse yaratish/tahrirlash/faolsizlantirish/primary almashtirish servislari, `InventoryService.previewLegacyStock()` / `migrateLegacyStock()`, yangi DB migration.
- **Migration talabi:** Yangi additive migration `warehouses.is_primary BOOLEAN NOT NULL DEFAULT false` va `UNIQUE(seller_id) WHERE is_active = true AND is_primary = true` partial unique index yaratadi. Mavjud Warehouse’lar `false` qiymatda qoladi; hech biri avtomatik primary qilinmaydi. Mavjud seller uchun primary tanlash alohida tekshiruv va nazoratli operatsiya bilan bajariladi. `down` `is_primary=true` state mavjud bo‘lsa uni tozalamasdan rollback’ni rad etadi. Migration/backfill/rollback xavfi va target DB mosligi DBA/Platform review’ni kutadi.
- **Test talabi:** Migration up/down testi; PG constraint testi (bitta seller’da ikkita faol `is_primary=true` rad etilishi); parallel primary almashtirish testi (`SellerProfile` lock ostida); `old → false` keyin `new → true` ketma-ketlik testi; faol Reservation mavjud bo‘lganda almashtirish/deaktivatsiya bloklanishi; primary deaktivatsiyasida avtomatik almashtirish yo‘qligi. Reservation hali implementatsiya qilinmagani sabab faol Reservation blokini tekshiruvchi integratsion PostgreSQL testi Reservation bosqichida bajariladi; blok qoidasi o‘z kuchida qoladi.
- **Qabul mezonlari:** Faol primary Warehouse har bir seller uchun ko‘pi bilan bitta; almashtirish atomik; faol Reservation bilan primary almashtirish/deaktivatsiya bloklanadi; cutover faqat faol primary Warehouse’ga bajariladi.
- **Implementatsiya / test gate:** Migration/entity/service/test hali yozilmagan; DBA/Platform review (`DBA-REV`) ochiq. O-04 design’ni mustaqil DBA audit yoki production configuration tasdig‘i sifatida talqin qilmaslik kerak. D-04/D-08 ning tegishli texnik implementatsiya va testlari §10 da pending.

### 9.5 O-05 — Revision snapshotlariga `inventorySource` qo‘shilishi va stock rad etish qoidasi

- **Holat:** `BUSINESS DECISION: ACCEPTED; P2 IMPLEMENTATION/TEST: COMPLETE` (evidence: §3.10, 2026-12-28)
- **Biznes qarori:** Yangi Revision snapshotlariga `inventorySource` qo‘shiladi. Eski snapshotlarda yo‘q maydon taxmin qilinmaydi. Cutoverdan keyingi yangi Variant `warehouse`, `stock=0`; mavjud Variant Revision orqali tahrirlanganda stock/source o‘zgarmaydi. (**H-02:**) Cutover’dan keyin yangi Variant yaratadigan Revision’da `stock > 0` bo‘lsa, tasdiqlash rad etiladi; qiymatni avtomatik `0` ga normalizatsiya qilish mumkin emas. Cutover’dan oldin tayyorlangan, ammo cutover’dan keyin tasdiqlanadigan Revision’ga tasdiqlash paytidagi cutover qoidalari qo‘llanadi — yangi Variant uchun `stock > 0` bo‘lsa, Revision tuzatilmaguncha tasdiqlanmaydi.
- **Texnik implementatsiya natijasi:** `ProductRevisionSnapshot.variants` va yangi snapshot yozish yo‘liga `inventorySource` qo‘shildi. `approveRevision` paytida (`SellerProfile` lock ostida, **L-02**) cutover holati qayta tekshiriladi: cutover’dan keyin yangi Variant’da `stock > 0` bo‘lsa approval `409 Conflict` bilan rad etiladi va transaction snapshot o‘zgarishlarini qo‘llamaydi; nol stock’li yangi Variant `inventory_source='warehouse'`, `stock=0` bilan kiritiladi (balance qatorisiz). Maydonsiz eski snapshotdagi yangi Variant rad etiladi; existing-only snapshot qabul qilinadi. Mavjud Variant yangilanganda `stock` va `inventory_source` ustunlariga tegilmaydi.
- **Ta’sirlangan komponentlar:** `ProductRevisionSnapshot` interfeysi (`product-revision.entity.ts`), `ProductRevisionsService.approveRevision()` / `applySnapshot()` / `validateVariants()`.
- **Migration talabi:** Schema migration kutilmaydi (snapshot JSONB ichida yangi maydon); agar eski snapshotlar uchun backfill yoki migratsiya strategiyasi kerak bo‘lsa, alohida qaror talab etiladi (`TECH-MIG`).
- **Test dalili:** Unit va PG testlari bajarildi: (1) yangi snapshot `inventorySource`; (2) ambiguous eski snapshot `409`, existing-only old snapshot accepted; (3) post-cutover `stock > 0` approval rad va transaction no-op; (4) pre-cutover staged revision cutover’dan keyin approve; (5) post-cutover yangi Variant `warehouse`/`stock=0`, balance row yo‘q; (6) mavjud Variant stock/source o‘zgarmaydi. Birlashtirilgan unit suite `67/67 PASS`; `npm.cmd run test:cart:pg` `49/49 PASS` (test PostgreSQL major 17, minor qayd etilmagan).
- **Qabul mezonlari:** `applySnapshot` yangi variant INSERT’ida `inventory_source` aniq uzatiladi; `stock > 0` avtomatik `0` ga tushirilmaydi; eski snapshotlarda missing field taxmin qilinmaydi; mavjud variant live stock’i o‘zgarmaydi.
- **Qolgan gate:** Eski snapshotdagi yangi Variant uchun loyiha egasi tanlagan rad etish xulqi implementatsiya/test bilan tasdiqlandi. W-08 doirasida boshqa ochiq xulq qolmadi. P7 Reservation ↔ Revision sinxronizatsiyasi alohida ochiq; boshqa umumiy migration/DBA/API gate’lari §10 da o‘z holatida.

### 9.6 O-06 — Yangi seller uchun avtomatik inactive primary Warehouse

- **Holat:** `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/TEST: OPEN / PENDING`
- **Biznes qarori:** Yangi seller profili yaratilganda bitta Warehouse avtomatik yaratiladi: `is_primary=true`, dastlab `is_active=false`. Warehouse manzili va koordinatalari majburiy; Warehouse ma’lumoti tekshirilgandan keyingina vakolatli Platform Administrator uni faollashtiradi. (**H-01:**) Faol primary Warehouse tasdiqlangach, legacy Variant mavjud bo‘lmasa, bo‘sh migratsiya muvaffaqiyatli hisoblanadi va cutover yakunlanishi mumkin.
- **Mavjud DTO/RBAC dalili:** `src/modules/inventory/dto/warehouse.dto.ts`dagi `CreateWarehouseDto` hamda `Warehouse` entity’si maydonlarni `name`, `address`, `latitude`, `longitude` deb belgilaydi; `src/modules/sellers/dto/apply-seller-profile.dto.ts`da Warehouse ma’lumoti hozir yo‘q. Seller application DTO’siga ushbu mavjud maydonlar kiritilishi kerak, lekin yangi wrapper/property nomi bu dizaynda taxmin qilinmaydi. `src/modules/inventory/admin-inventory.controller.ts` warehouse boshqaruvini `@Roles('admin')` va `@Permissions('warehouses.admin.manage')` bilan himoyalaydi; alohida `platform_admin` role yoki permission topilmadi. Activation shu mavjud admin gate orqali bajariladi, yangi role/permission kiritilmaydi.
- **Texnik implementatsiya talabi:** SellerProfile/application yaratish transaction’ida 1 ta Warehouse (`is_primary=true`, `is_active=false`) atomik yaratiladi. `is_active=false` holatda u active-primary partial unique index bilan conflict qilmaydi va cutover/checkout’da ishlatilmaydi. Vakolatli admin Warehouse ma’lumotini tekshirgach activation qiladi; shundan keyingina bo‘sh migration/cutover yakunlanishi mumkin.
- **Ta’sirlangan komponentlar:** Seller onboarding / SellerProfile yaratish servisi, Warehouse servisi/faollashtirish oqimi, `migrateLegacyStock()` (faol primary talabi).
- **Migration talabi:** O-04 dagi `warehouses.is_primary` ustuni va partial unique index’ga bog‘liq (`TECH-MIG`).
- **Test talabi:** Unit va PG testlar: yangi seller yaratilganda 1 ta Warehouse (`is_primary=true`, `is_active=false`) atomik yaratilishi; tasdiqlanmasdan oldin faol primary sifatida cutover/checkout’da ishlatilmasligi; tasdiqlangach `is_active=true` bo‘lib, bo‘sh migratsiya bilan cutover’ni yakunlashi.
- **Qabul mezonlari:** Har bir yangi seller onboarding’da bitta `is_primary=true, is_active=false` Warehouse atomik yaratiladi; `name`, `address`, `latitude`, `longitude` ariza ma’lumotida mavjud; tekshiruv tugamasdan faollashmaydi; faqat mavjud `admin` + `warehouses.admin.manage` authorization gate activation’ni bajaradi.
- **Implementatsiya/test gate:** DTO, service, permission-protected activation va testlar hali yo‘q. Mavjud RBAC route’ni qo‘llash dizaynning bir qismi; bu production role/config yoki DBA tasdig‘i olingan degani emas.

### 9.7 O-07 — Legacy stock endpointlarini cutoverdan keyin bloklash va rollback

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** Cutovergacha legacy stock endpointlari ishlashi mumkin; cutoverdan keyin stock yozish rad etiladi. `updateVariantOperations()` stock guard xatosida butun tranzaksiya rollback qiladi.
- **Texnik implementatsiya talabi:** `updateOperationalVariant()` ichida (`SellerProfile` lock ostida) guard **faqat `changes.stock !== undefined`** bo‘lganda ishga tushadi (`changes.stock !== undefined && cutover seller && variant.inventorySource === 'legacy'`). `priceUzs`-only yoki `sellerWarehouseCode`-only yangilanishlar cutoverdan keyin ham o‘tadi (audit F-03). Mixed payload (`priceUzs` + `stock`) xatoda bir xil tranzaksiya ichida `throw` orqali to‘liq rollback qilinadi.
- **Ta’sirlangan komponentlar:** `ProductsService.updateVariantStock()`, `ProductsService.updateVariantOperations()`, `updateOperationalVariant()`, umumiy cutover guard helper.
- **Migration talabi:** Yo‘q (servis darajasidagi guard va tranzaksiya xulqi).
- **Test talabi:** Unit va PG testlar: cutovergacha legacy stock endpoint ishlashi; cutoverdan keyin `changes.stock !== undefined` rad etilishi; `priceUzs`-only va `sellerWarehouseCode`-only yangilanishlar cutoverdan keyin ham o‘tishi (audit F-03); `updateVariantOperations()` mixed payload (`priceUzs` + `stock`) guard xatosida narx ham o‘zgarmasligi (to‘liq rollback).
- **Qabul mezonlari:** Rad etilgan so‘rovdan keyin `price_uzs`, `stock`, balance va ledger o‘zgarmagan; stock bo‘lmagan operational yangilanishlar ishlaydi.
- **Rasmiy tasdiq / ochiq gate:** Xato kodi (`TECH-API`) va kelajakda legacy endpointlarni deprecate qilish / warehouse-write’ga aylantirish rejasi ochiq (§10).

### 9.8 O-08 — B-01 ga bog‘liq tafsilotlarni moslashtirish

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** B-01 ga bog‘liq tafsilotlar `ParentOrder` muddatining yagona manba ekaniga moslashtiriladi (**H-04** bilan birga: yagona kutish statusi `payment_pending`, `clock_timestamp()` va `>=` tenglik qoidasi).
- **Texnik implementatsiya talabi:** Candidate query, worker recheck, partial index va contract hujjatlari faqat `ParentOrder.payment_expires_at` va `status = 'payment_pending'` ga tayanadi; A/C variantlari implementatsiyadan chiqariladi; lock tartibi `ParentOrder → SellerOrder → Balance → Reservation` (E-09 global order ichida).
- **Ta’sirlangan komponentlar:** `ORDER_CHECKOUT_SPEC.md` §§8.2/8.4 va index bo‘limlari, `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md`, `RESERVATION_TECHNICAL_CONTRACT.md`, worker candidate query va lock-recheck dizayni.
- **Migration talabi:** B-01 bilan bir xil (Reservation’da `expires_at` yo‘q; `parent_orders.payment_expires_at` + partial index).
- **Test talabi:** B-01 bilan bir xil; hujjatlararo ziddiyat qolmaganini tekshirish (spec vs plan vs contract).
- **Qabul mezonlari:** Barcha hujjat va kod dizaynlari yagona `ParentOrder.payment_expires_at` manbasiga tayanadi; A/C variantlari implementatsiyadan chiqarilgan.
- **Rasmiy tasdiq / ochiq gate:** Normativ spec hujjatlarini alohida tahrirlash va tasdiqlash (§10 `B-01-GOV`, §11).

### 9.9 O-09 — Payment muvaffaqiyati, expiry lock va kechikkan payment

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** ParentOrder payment muvaffaqiyatida tegishli SellerOrder va Reservation yozuvlari bitta tranzaksiyada tasdiqlanadi. Expiry ParentOrder lock ostida tekshiriladi. To‘lanmagan Reservation yozuvlari bo‘shatiladi. Kechikkan payment orderni qayta ochmaydi. (**H-04:**) Yagona kutish statusi `payment_pending`; deadline’ga teng vaqt ham muddati tugagan hisoblanadi; D-01 biznes qarori qabul qilingan, uning implementatsiyasi va testlari pending.
- **Texnik implementatsiya talabi:** Qat’iy lock tartibi: **`ParentOrder → SellerOrder → Balance → Reservation`** (to‘liq E-09 global order ichida; Reservation Balance’dan oldin lock qilinmaydi). Lock olinganidan keyin deadline PostgreSQL **`clock_timestamp()`** orqali tekshiriladi: `clock_timestamp() >= payment_expires_at` bo‘lsa va status `payment_pending` bo‘lsa expiry yutadi. Confirm/release va tegishli `InventoryReservationEvent` yozuvlari bitta tranzaksiyada (bitta EntityManager) bajariladi; `on_hand` o‘zgarmaydi (E-11). Kechikkan payment orderni qayta ochmaydi.
- **Ta’sirlangan komponentlar:** Payment callback/webhook handler, Expiry worker, `ParentOrder` / `SellerOrder` / `Reservation` servislari, `InventoryReservationEvent` append-only jurnal.
- **Migration talabi:** `ParentOrder`, `SellerOrder`, `Reservation` / `ReservationItem` va `InventoryReservationEvent` jadvallari (Checkout Phase B / Reservation schema doirasida; `DBA-REV`).
- **Test talabi:** Real PG race testlar: payment success vs expiry worker (ikkala start order); blocker PID ParentOrder qatorida; `clock_timestamp() = payment_expires_at` boundary testi; bitta ParentOrder ostidagi ko‘p SellerOrder va Reservation yozuvlari atomik confirm/release bo‘lishi; expiry yutgan holda kechikkan payment orderni qayta ochmasligi va Reservation qayta band qilinmasligi.
- **Qabul mezonlari:** Bitta ParentOrder’ning confirm/release qarori atomik; `ParentOrder → SellerOrder → Balance → Reservation` tartibi buzilmaydi; on-hand hold/confirm/release’da o‘zgarmaydi (E-11); deadlock delta 0.
- **Texnik implementatsiya / test gate:** D-01, D-06 va D-07 biznes qarorlari qabul qilingan; ularning texnik implementatsiyasi va testlari, shuningdek kechikkan payment refund/reconciliation jarayoni bo‘yicha talab etilgan ishlar §10 da pending.

### 9.10 O-10 — Alohida `WarehouseReceipt` jarayoni

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** Alohida `WarehouseReceipt` jarayoni bo‘ladi; qabul hujjati, qatorlari, miqdorlari va `InventoryMovement` bilan bog‘lanishi qayd etiladi. `adjustInventory()` inventarizatsiya farqi va qo‘lda tuzatish uchun qoladi.
- **Texnik implementatsiya talabi:** `WarehouseReceipt` post qilinganda bitta tranzaksiyada (global lock tartibini saqlagan holda: `Idempotency → Warehouse → Category → Product → Variant → Balance → Ledger`) balans oshiriladi va `receipt` turidagi `InventoryMovement` hujjat/qator reference bilan yoziladi. Idempotent post mexanizmi qayta yozishni bloklaydi. `adjustInventory()` faqat inventarizatsiya farqi va qo‘lda tuzatish uchun qoladi va active reservation invariantiga (O-11) bo‘ysunadi.
- **Tasdiqlangan texnik mapping (2026-12-28, Project Owner):** `WarehouseReceipt` header + lines; `operation_key` NOT NULL UNIQUE; line `quantity` > 0; `InventoryMovement` FK `ON DELETE RESTRICT`; movement rows immutable. Biznes qarori `ACCEPTED`; texnik implementatsiya/migration/test/DBA review ochiq.
- **Ta’sirlangan komponentlar:** Yangi `WarehouseReceipt` moduli (entity, DTO, service, controller), `InventoryBalance` / `InventoryMovement` (`receipt` turi), `InventoryService.adjustInventory()` (o‘z rolida qoladi).
- **Migration talabi:** Yangi reversible migration: qabul hujjati jadvali (`warehouse_receipts`), qatorlar jadvali (`warehouse_receipt_items`), miqdorlar va `inventory_movements` bilan bog‘lanish (FK / reference). Hozir `inventory_movements` CHECK’da `receipt` turi bor, lekin uni yozuvchi servis yo‘q.
- **Test talabi:** PG testlar: `WarehouseReceipt` post qilinganda balance oshishi va `receipt` turidagi `InventoryMovement` atomik yozilishi; idempotency / qayta post qilinmasligi; `adjustInventory()` inventarizatsiya farqi va qo‘lda tuzatish uchun ishlashi hamda active reservation invariantini buzmasligi.
- **Qabul mezonlari:** Post-cutover stock kirimi hujjatlangan `WarehouseReceipt` orqali bajariladi va `InventoryMovement`ga bog‘lanadi; `adjustInventory()` normal qabul jarayoni o‘rnini bosmaydi.
- **Rasmiy tasdiq / ochiq gate:** `WarehouseReceipt` status mashinasi (draft/posted/cancelled), rollar, API endpointlar, idempotency kaliti (`TECH-MIG`, `TBD — requires owner confirmation`) va DBA/Platform schema ko‘rigi (`DBA-REV`) ochiq (§10).

### 9.11 O-11 — Markazlashgan active-sum hisoblash va aggregate SQL xavfsizligi

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** Umumiy `ReservationService`/`Repository` active-sum hisoblashni markazlashtiradi. Predicate: `remaining_quantity > 0` va status `payment_pending`, `confirmed`, `partially_settled`. Writerlar Balance lock’dan keyin hisoblaydi; read pathlar lock olmaydi. (**M-01:**) Reservation summalari `InventoryBalance` qatorlarini takroriy JOIN orqali ko‘paytirib yubormaydigan usulda hisoblanadi; available qoldiq manfiy bo‘lsa integrity xatosi sifatida qayd etiladi va operatsiya rad qilinadi.
- **Texnik implementatsiya talabi:** Yagona `ReservationService`/`Repository` metodi active-sum’ni **oldindan agregatsiya (pre-aggregated subquery/CTE) yoki alohida correlated scalar subquery** bilan va **`COALESCE(..., 0)`** qo‘llagan holda hisoblaydi (**M-01**). `InventoryBalance` qatorlarini takroriy `LEFT JOIN` orqali ko‘paytirish taqiqlanadi. `available_quantity = on_hand_quantity - active_reserved < 0` bo‘lsa, integrity xatosi qayd etilib operatsiya rad qilinadi. Writerlar active-sum’ni faqat class 10 Balance lock’idan keyin chaqiradi; read-path’lar (R-01…R-04) lock olmaydi (snapshot).
- **Ta’sirlangan komponentlar:** Yangi `ReservationService` / `ReservationRepository`, W-01 `adjustInventory()`, W-02 `transferInventory()`, W-03 `migrateLegacyStock()`, read-path’lar R-01…R-04 (`selectWarehouses`, `CartService`, `listPublicProducts`, `applyWarehouseStock`).
- **Migration talabi:** Reservation jadvallari va active-set partial index (`remaining_quantity > 0 AND status IN ('payment_pending','confirmed','partially_settled')`).
- **Test talabi:** Unit va PG testlar: barcha writer va read-path’lar bitta predikatni ishlatishi; bir balance qatoriga bir nechta active reservation bo‘lganda `on_hand` takroran qo‘shilmasligi (fan-out yo‘qligi); 0 active reservationda `COALESCE` `0` qaytarishi; `available < 0` integrity xatosida operatsiya rad etilishi; `partially_settled` faqat `remaining_quantity > 0` bo‘lsa sanalishi; writerlar Balance lock’dan keyin hisoblashi; read-path’lar lock olmasligi (`pg_locks` / blocking yo‘q).
- **Qabul mezonlari:** Active-sum predikati bir necha joyda ko‘chirilmaydi — yagona servis/repository orqali chaqiriladi; fan-out bug yo‘q; manfiy `available` yashirilmaydi; writer invariantlari va read-path proyeksiyalari bir xil ta’rifga tayanadi.
- **Rasmiy tasdiq / ochiq gate:** `LEAST(..., 99)` cappi bilan ayirma tartibi (`CartService`), aniq SQL/TypeORM API signaturasi va DBA query-plan ko‘rigi (`DBA-REV`, `B-03`) ochiq (§10).

### 9.12 O-12 — Umumiy `SellerProfile` lock protokoli

- **Holat:** `ACCEPTED — business decision; implementation pending`
- **Biznes qarori:** Migration va Product/Variant yaratish bir xil `SellerProfile` lock protokoliga amal qiladi. Lock’dan keyin cutover holati qayta tekshiriladi. Cutoverdan keyin legacy Variant yaratilmaydi. (**L-02:**) `SellerProfile` lock va cutover holatini qayta tekshirish `approveRevision` vaqtida bajariladi; Revision tayyorlash (stage) bosqichi approval lock nuqtasi emas.
- **Texnik implementatsiya talabi:** `migrateLegacyStock()`, `createProduct()`, `addVariant()` va **`approveRevision()`** bir xil `SellerProfile` row lock’ini oladi (E-09 class 4), lock olinganidan keyin `seller_profiles` cutover holatini qayta o‘qiydi. Cutover holati `true` bo‘lsa, hech bir yo‘l `legacy` Variant yarata olmaydi. Revision stage bosqichi approval lock nuqtasi deb ishlatilmaydi (**L-02**).
- **Ta’sirlangan komponentlar:** `InventoryService.migrateLegacyStock()`, `ProductsService.createProduct()`, `ProductsService.addVariant()`, `ProductRevisionsService.approveRevision()` (stage emas), umumiy cutover guard helper.
- **Migration talabi:** O-02 bilan bir xil (seller darajasidagi cutover belgisi, `TECH-MIG`).
- **Test talabi:** Real PG concurrency testlar: `migrateLegacyStock` ↔ `createProduct` / `addVariant` / `approveRevision` (ikkala start order); blocker PID `seller_profiles` qatorida; lock olingach cutover holati qayta o‘qilishi; cutover yutganda keyingi yaratish/tasdiqlash `legacy` variant yaratmasligi; deadlock delta 0.
- **Qabul mezonlari:** Parallel migration va product/variant yaratish yoki revision tasdiqlashda legacy variant cutoverdan keyin sirpanib kirmaydi; mavjud `serializes legacy migration before a concurrent product and legacy variant creation` testi yangi qoida bilan solishtirilib yangilanadi.
- **Rasmiy tasdiq / ochiq gate:** Mavjud PG test kutilmalarini yangi cutover/primary qoidalari bilan solishtirish (§10).

### 9.13 Audit qarorlari bog‘lanishi (Rev 3: H-01…H-04, M-01…M-03, L-01…L-03)

| Audit ID | Qaror / tuzatish | Holat | Bog‘langan bo‘lim |
|---|---|---|---|
| **H-01** | Yangi seller (0 legacy Variant): bo‘sh migratsiya muvaffaqiyatli; mavjud seller: to‘liq migratsiyasiz cutover yo‘q; atomik `SellerProfile` lock + transaction | `ACCEPTED — business decision; implementation pending` | §9.2 (`O-02`), §9.6 (`O-06`) |
| **H-02** | Cutover’dan keyin Revision yangi Variantida `stock > 0` → rad (normalizatsiya yo‘q); pre-cutover staged Revision’ga approval paytidagi qoidalar | **BUSINESS DECISION: ACCEPTED; W-08/P2 IMPLEMENTATION/TEST: COMPLETE** — 67/67 unit, 49/49 PostgreSQL integration | §3.10, §9.5 (`O-05`) |
| **H-03** | Primary almashtirish: `SellerProfile` lock + tx; avval `old is_primary=false`, keyin `new is_primary=true`; faol Reservation bo‘lsa bloklanadi | `ACCEPTED — business decision; implementation pending` | §9.4 (`O-04`), `D-04` |
| **H-04** | Reservation canonical kutish statusi `payment_pending` (`ParentOrder`: `pending`/`processing`, `SellerOrder`: `awaiting_payment`); lock `ParentOrder → SellerOrder → Balance → Reservation`; lock’dan keyin `clock_timestamp() >= payment_expires_at` (`=` ham expired); D-01 biznes qarori qabul qilingan, implementatsiya/test pending | `ACCEPTED — business decision; implementation pending` | §2.2, §2.3, §9.1 (`B-01`), §9.8 (`O-08`), §9.9 (`O-09`) |
| **M-01** | Fan-out bo‘lmaydigan SQL (pre-aggregated subquery / correlated scalar subquery) + `COALESCE(..., 0)`; manfiy `available` integrity xatosi va rad | `ACCEPTED — business decision; implementation pending` | §3.11, §9.11 (`O-11`) |
| **M-02** | `B-03`, `B-04`, `D-01…D-08` va boshqa ochiq masalalar alohida blockerlar sifatida jadvalga ajratildi | `ACCEPTED — business decision; implementation pending` (hujjatga kiritildi; blockerlar ochiq) | §10 |
| **M-03** | O-01…O-12 qarorlarining har biriga alohida `Texnik implementatsiya talabi` bandi kiritildi | `ACCEPTED — business decision; implementation pending` (hujjatga kiritildi) | §9.1–§9.12 |
| **L-01** | «Yopildi» o‘rniga `Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda` | Hujjat tuzatishi bajarildi | §2.3, §9 |
| **L-02** | `SellerProfile` lock va cutover recheck `approveRevision` vaqtida; stage bosqichi emas | **BUSINESS DECISION: ACCEPTED; W-08/P2 IMPLEMENTATION/TEST: COMPLETE**; Reservation sync P7’da pending | §3.10, §9.5 (`O-05`), §9.12 (`O-12`) |
| **L-03** | F-04 hujjat auditi yopilgan; P1, P3/P4 implementatsiyasi va runtime tekshiruvi alohida kutilmoqda | Audit hujjatida aniqlashtirildi; **W-08/P2 complete**, P1/P3/P4 o‘z holatida | Audit §9.1 (F-04) |

---

## 10. Ochiq masalalar va blockerlar reyestri (qabul qilingan qarorlar bilan aralashtirilmaydi)

> **Qoida:** B-03 va B-04 blockerlar yopilmagan. D-01…D-08 bo‘yicha `BUSINESS DECISION: ACCEPTED`; texnik bajarilish va test holati `OPEN / PENDING IMPLEMENTATION AND TESTING`. O-02/O-04/O-06 business/technical design accepted, lekin implementatsiya/migration/test ochiq; qolgan O-01…O-12 statuslari §9 dagi ayni mazmunida qoladi. Hech bir dizayn statusi migration execution, DBA approval yoki runtime evidence o‘rnini bosmaydi. Mas’ul tomon yoki yopish mezoni aniqlanmagan boshqa joylarda `TBD — requires owner confirmation` saqlanadi.

| ID | Tavsif | Mas’ul tomon | Yopish mezoni | Talab qilinadigan dalil | Status |
|---|---|---|---|---|---|
| **B-03** | Reservation aggregate scope/cardinality (`SellerOrder` ↔ `InventoryReservation`), zero-balance-row insertion strategiyasi, unique/FK/partial-index shartnomasi (`D-01`, `D-02`, `D-08` ga bog‘liq) | Backend Architect + DBA/Platform + Checkout/Inventory owner | Cardinality, FK/unique/index va zero-balance strategiyasi bo‘yicha yozma tasdiq | Yangilangan `RESERVATION_TECHNICAL_CONTRACT.md` + DBA query-plan / schema review yozuvi | **OPEN / BLOCKER** |
| **B-04** | Test muhiti PostgreSQL 17; production PostgreSQL major/minor tasdiqlanmagan; production `lock_timeout`, `statement_timeout`, transaction isolation va connection budget aniqlanmagan; Cart PostgreSQL integration infratuzilmasi Reservation testlari uchun qayta ishlatilishi mumkin; Reservation-specific concurrency testlari yozilmagan va bajarilmagan; E-10 gate | DBA/Platform + Backend (`TBD — requires owner confirmation`) | Production target va yuqoridagi konfiguratsiya dalillari tasdiqlanishi, Reservation implementation bajarilishi va barcha 14 PG race ssenariysi tasdiqlangan targetga mos real PostgreSQL’da o‘tishi | DBA/Platform target/config evidence + real-PG test loglari (blocker PID, `deadlocks` delta 0, reconciliation) | **OPEN / BLOCKER** |
| **D-01** | Aralash terminal statuslar (`consumed` + `released`/`expired` bo‘lganda `remaining = 0` yakuniy status va aggregate proyeksiya) | Checkout/Product owner | Har bir counter kombinatsiyasi uchun yozma truth table | Tasdiqlangan state truth table hujjati | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **D-02** | `operation_key` formati, scope, canonical payload hash/version, same-key/different-payload conflict javobi va dedup retention | Backend Architect + DBA/Platform | Key format, hash, conflict response va retention tasdig‘i | Key/uniqueness matritsasi + contract yangilanishi | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **D-03** | Pre-payment extension (15 daqiqalik muddatni uzaytirish) ruxsat etiladimi; tasdiq bo‘lmasa uzaytirish taqiqlanadi | Product / Payment owner | Aniq yozma qaror (ruxsat yoki taqiq) | Qaror egasi tasdig‘i | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **D-04** | Faol Reservation’lar bor paytda Warehouse deaktivatsiyasi, priority yoki manzil/location o‘zgarishi (O-04 / H-03 ga bog‘liq) | Seller/Operations + Product/Checkout owner | Transition qoidalari va bloklash/ko‘chirish tartibi | Tasdiqlangan operatsion qoida + test rejasi | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **D-05** | `InventoryReservationEvent` aniq sxemasi, event turlari, actor/reason majburiyligi, tarix saqlash muddati (retention) va privacy/deletion qoidasi | Inventory/Finance audit owner + Privacy/Security | Ustunlar, retention muddati va erasure munosabati tasdig‘i | Schema/audit/privacy tasdiq yozuvi | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **D-06** | Expiry worker queue, retry/backoff, lease, terminal failure/replay, DLQ va alert konfiguratsiyasi | SRE / Operations | Chegaralangan config kontrakti va runbook | Runbook + alert/retry parametrlari hujjati | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **D-07** | Payment provider callback delivery: duplicate, late, out-of-order yoki noaniq callback reconciliation | Payment Provider owner + Checkout owner | Provider kontrakti va reconciliation tartibi | Tasdiqlangan provider kontrakti / sandbox vektorlari | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **D-08** | Ombor mavjud bo‘lmay qolganda OrderItem uchun reallocation yoki ikkinchi Reservation yaratish qoidasi | Checkout / Operations | Aniq reallocation / requote / consent qoidasi | Tasdiqlangan biznes qoida hujjati | **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **B-01-GOV** | B-01 uchun `B-01-DR-001` rasmiy imzosi va normativ hujjatlar yangilanishining vakolatli tasdig‘i (`ORDER_CHECKOUT_SPEC.md`, `RESERVATION_TECHNICAL_CONTRACT.md` matni muvofiqlashtirildi — §11) | Qaror egasi + Checkout/Product + Payment + Backend Architect (`TBD — requires owner confirmation`) | Vakolatli `B-01-DR-001` imzosi va yangilangan normativ matn tasdig‘i | Imzolangan `B-01-DR-001` + tasdiq bayonnomasi | **OPEN / BLOCKER** |
| **DBA-REV** | DBA/Platform review: `warehouses.is_primary` migration va partial unique index, `parent_orders.payment_expires_at` index, `seller_profiles` cutover ustuni, `WarehouseReceipt` sxemasi, Reservation FK/index/lock grafik | DBA / Platform | Har bir DDL/index/migration va rollback rejasining yozma ko‘rigi | DBA review bayonnomasi / tasdig‘i | **OPEN / BLOCKER** |
| **TECH-MIG** | Migration implementatsiyasi va rollback dalili: qabul qilingan O-02 `inventory_cutover_completed` DDL/backfill/guard; O-04 `is_primary` DDL, existing rows false va kontrolli primary tanlash operatsiyasi; `WarehouseReceipt` status mashinasi/rollari/sxemasi (O-10). O-05 eski snapshot xulqi W-08’da hal qilindi va P2 test dalili bor; JSONB field uchun backfill migration kiritilmadi. O-02/O-04 DDL, xavfsiz execution va DBA review hali bajarilmagan. | Backend Architect + DBA/Platform; boshqa scope’lar uchun tegishli owner | DDL/backfill/rollback contract va har bir ochiq migration policy bo‘yicha dalil; mavjud warehouse’larni avtomatik primary qilmaslik | Tasdiqlangan migration dizayni, rollback precondition va DBA/Platform review yozuvi | **OPEN / BLOCKER** |
| **TECH-API** | API error-code va validatsiya qatlami tafsilotlari: O-03 create/add va O-07 legacy stock update uchun `400` vs `409` va DTO vs servis; W-08 revision approval’ning post-cutover stock xatosi `409 Conflict` ekanligi implementatsiya/test bilan tasdiqlangan. Legacy endpointlarning kelajakdagi deprecate/warehouse-write yo‘li (O-07) ham ochiq | `TBD — requires owner confirmation` (Product + Backend Architect) | O-03/O-07 error-code, qatlam va deprecate siyosati tasdig‘i | API kontrakt hujjati / DTO-servis spetsifikatsiyasi | **OPEN / PENDING** |
| **O06-ACT** | Qabul qilingan O-06 dizaynini implementatsiya/test qilish: `name`, `address`, `latitude`, `longitude` mavjud Warehouse DTO/entity kontraktidan seller arizasiga kiritiladi; tekshiruvdan keyin activation faqat mavjud `admin` + `warehouses.admin.manage` gate orqali bajariladi. Yangi wrapper/property, role yoki permission nomi bu reyestrda yaratilmaydi. | Backend + Seller/Operations | Seller arizasi Warehouse’ning majburiy mavjud maydonlarini to‘playdi; bitta inactive primary Warehouse atomik yaratiladi; vakolatli admin activation qiladi; unit/PG authorization va transaction testlari o‘tadi | DTO/API contract diff, permission-guard testlari, DB holati va transaction testlari | **DESIGN ACCEPTED; OPEN / PENDING IMPLEMENTATION AND TESTING** |
| **O11-CAP** | `CartService`da `LEAST(..., 99)` cappi active ayirmasidan oldinmi yoki keyinmi qo‘llanishi (tavsiya: avval ayirish, keyin cap) | Backend Architect + Product (`TBD — requires owner confirmation`) | Aniq formula va boundary test spetsifikatsiyasi | Yangilangan kontrakt + test rejasi | **OPEN / PENDING** |
| **O12-TEST** | Mavjud `serializes legacy migration before a concurrent product and legacy variant creation` PG testining kutilgan natijasini yangi primary + cutover qoidalari bilan solishtirish | Backend + DBA | Yangilangan kutilgan natija tasdig‘i (kod/test o‘zgartirish alohida ruxsat bilan) | Tasdiqlangan test spetsifikatsiyasi | **OPEN / PENDING** |
| **O09-REF** | Kechikkan payment (expiry yutgandan keyin kelgan to‘lov) uchun refund / reconciliation moliyaviy jarayoni | Payment / Finance owner (`TBD — requires owner confirmation`) | Refund/reconciliation tartibi tasdig‘i | Moliyaviy jarayon hujjati | **OPEN / PENDING** |
| **IMPL-EV** | Implementatsiya va runtime dalil: P1, P3–P4 va P5–P8; W-08/P2 implementatsiya va test dalili §3.10 da yakunlangan, Reservation ↔ Revision sinxronizatsiyasi P7’da pending | Backend + QA + DBA | Qolgan texnik/DBA/rasmiy gate’lar yopilgach tegishli kod, migration up/down va real-PG testlar bajarilishi | Source diff, migration up/down va real-PG test loglari | **OPEN / BLOCKED** |

---

## 11. Normativ hujjatlar bilan muvofiqlashtirish holati

Quyidagi hujjatlar B-01 va O-02…O-12 / H-01…H-04 / M-01…M-03 / L-01…L-03 biznes qarorlari bilan **hujjat darajasida muvofiqlashtirildi** (ammo **rasmiy imzo, DBA ko‘rigi va kod/migration implementatsiyasi hali ochiq**):

| Hujjat / joy | Avvalgi ziddiyat | Joriy holat (muvofiqlashtirilgandan keyin) |
|---|---|---|
| `ORDER_CHECKOUT_SPEC.md` §§3.4, 4.2, 4.3, 8.2, 8.4 | Reservation `expires_at` va expiry index’lari | **Muvofiqlashtirildi:** `ParentOrder.payment_expires_at` yagona manba; `clock_timestamp() >= payment_expires_at`; status mapping (`pending`/`processing` ↔ `awaiting_payment` ↔ `payment_pending`). *Rasmiy imzo kutilmoqda (`B-01-GOV`).* |
| `ORDER_CHECKOUT_SPEC.md` §§9.1–9.3, 25, 30 #13 | Cutover field, warehouse primary initial/backfill, O-06 seller Warehouse inputs/RBAC va rollback holati aniq emas edi | **Muvofiqlashtirildi:** O-02/O-04/O-06 design accepted; additive migration/backfill/rollback talablari va joriy DTO/RBAC dalillari qayd etildi; kod/migration/test va DBA review pending. |
| `RESERVATION_TECHNICAL_CONTRACT.md` §§7, 11.5, 13 | B-01 `expires_at` blocker, eski B-02 matni, fan-out/COALESCE yo‘q edi | **Muvofiqlashtirildi:** B-01/B-02 hamda O-02/O-04/O-06 design qarorlari yangilandi; B-03/B-04 blocker, D-01…D-08 business accepted va texnik implementatsiya/test pending. |
| `RESERVATION_B01_B02_DECISION_PACKAGE.md` | Eskirgan «hech bir qaror tasdiqlanmagan» holati | **Tarixiy hujjat deb belgilandi:** boshida eskirgan ma’lumotlar ↔ amaldagi qarorlar farqi ko‘rsatildi. |
| `src/` va DB migrationlar | `ParentOrder`, `payment_expires_at`, `warehouses.is_primary`, seller cutover ustuni, `WarehouseReceipt`, Reservation jadvallari/servislari yo‘q | **Ochiq (`implementation pending`):** kod va schema hali yozilmagan (`IMPL-EV`). |
