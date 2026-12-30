# Reservation B-01 / B-02 — mustaqil tekshiruv hisoboti

**Audit obyekti:** `RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md`
**Sana:** 2026-12-26
**Turi:** Read-only qayta tekshiruv (ikkinchi ko‘z); hujjat tahrirlanmadi
**Remediation:** 2026-12-26 — audit topilmalari (F-01…F-06) reja hujjatiga qo‘llandi; §8 ga qarang
**Revizyon 2 izohi:** 2026-12-26 — biznes qarorlari (B-01, O-02…O-12) reja hujjatining §9 bo‘limida `ACCEPTED — business decision; implementation pending` sifatida qayd etildi; §9 ga qarang. **Mustaqil audit xulosasi o‘zgarmadi.**
**Revizyon 3 izohi:** 2026-12-26 — audit qarorlari (H-01…H-04, M-01…M-03, L-01…L-03) reja hujjati va ushbu hujjatning §10 bo‘limiga kiritildi (`ACCEPTED — business decision; implementation pending`). **Mustaqil audit xulosasi va texnik blockerlar o‘zgarmadi.**
**Checkout Phase B:** **BLOCKED**
**Pre-reservation cutover (P1–P4):** **BLOCKED** — alohida texnik, DBA va rasmiy tasdiq shartlari yopilmaguncha (§10)
**B-01:** **DECIDED — B varianti; implementation pending** (normativ hujjatlar matni muvofiqlashtirildi, ammo `B-01-DR-001` imzolanmagan, DBA ko‘rigi va kod/test dalili yo‘q — §9, §10)
**B-02:** **BLOCKER — implementation pending** (biznes qarorlari qabul qilingan, lekin kod/migration/test dalili yo‘q — §9, §10)

---

## 0. Maqsad, usul va chegaralar

**Maqsad:** `RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md` dagi da’volarni joriy repository manbalariga qarshi mustaqil qayta tekshirish, xatolik va bo‘shliqlarni topish.

**Usul:**
- Har bir “hozirgi kod” da’voli `src/` fayllarini qayta o‘qish bilan solishtirildi.
- Hujjat iqtibos qilgan spec/plan satrlari `Select-String` bilan tekshirildi.
- `package.json` / runner / compose / test data source qayta o‘qildi.
- **Cart PostgreSQL suite bir marta ishga tushirildi:** `npm run test:cart:pg` → **41/41 passed**, exit 0 (2026-12-26, log `%TEMP%\cart-pg-20261226-185849.log`). Bu yagona runtime dalil.

**Chegaralar:** source, entity, schema, migration, test, config va reja hujjati **o‘zgartirilmadi**; commit/push qilinmadi; Docker resurslariga tegilmadi (run yaratgan resurslar runner tomonidan tozalandi).

**Muhim izoh:** auditni reja muallifi o‘zi o‘tkazdi. Bu tashqi, mustaqil auditor emas — usul mustaqil qayta o‘qish, xulosa esa manbalarga tayanadi.

---

## 1. Umumiy xulosa

| Mezon | Baho |
|---|---|
| Asosiy faktik da’volar (8 writer, lock chain, schema bo‘shliqlari) | **Tasdiqlandi** — qayta o‘qishda nomuvofiqlik topilmadi |
| Original vazifadagi 7 talabning qamrovi | **To‘liq** — har biri hujjatda aniq bo‘limda |
| Iqtibos qilingan satr raqamlari | **Qisman tasdiqlangan** — bir qismi qayta o‘qilmagan (F-01) |
| Reservation’dan keyingi integratsiya qamrovi | **Nuqsonli** — faqat writer’lar, read-path’lar yo‘q (F-02) |
| B-01/B-02 statuslarining to‘g‘riligi | **Tasdiqlandi** — ikkisi ham ochiq |
| Xulosa: reja implementatsiyaga asos qila oladimi? | **Ha, shartli** — F-01, F-02, F-03 tuzatilmasa emas |

**Jami topilmalar:** 3 ta o‘rta (F-01, F-02, F-03), 3 ta past (F-04, F-05, F-06). Bloklovchi xatolik topilmadi, lekin reja **muzlatishga tayyor emas**.

---

## 2. Qayta tekshirilgan da’volar

| # | Rejadagi da’vo | Tekshiruv manbasi | Natija |
|---|---|---|---|
| 1 | `adjustInventory` chain: advisory → Warehouse → Category → Product → Variant → Balance → Ledger; `after < 0` dan boshqa guard yo‘q | `src/modules/inventory/inventory.service.ts` | **Tasdiqlandi** |
| 2 | `transferInventory`: advisory → sorted Warehouse → Variant → ikkala balance sorted → `source.on_hand < quantity` | xuddi shu fayl | **Tasdiqlandi** |
| 3 | `transferInventory` idempotency tekshiruvi `requireWarehouseInventoryMode` dan oldin turadi | xuddi shu fayl | **Tasdiqlandi** |
| 4 | `migrateLegacyStock`: sorted advisory → `getSeller(lock=true)` → Warehouse → Category ancestors → barcha seller Product’lari → Variant’lar → Balance | xuddi shu fayl | **Tasdiqlandi** |
| 5 | `previewLegacyStock` primary tushunchasini ishlatmaydi, faqat `is_active` tekshiradi | xuddi shu fayl | **Tasdiqlandi** |
| 6 | `createProduct` yangi variantni `inventorySource: 'legacy'`, `stock: input.stock ?? 0` bilan yozadi | `src/products/products.service.ts` | **Tasdiqlandi** |
| 7 | `addVariant` xuddi shunday legacy yozadi | xuddi shu fayl | **Tasdiqlandi** |
| 8 | `updateOperationalVariant` guard’i faqat `inventorySource === 'warehouse'` holatda ishlaydi | xuddi shu fayl | **Tasdiqlandi** |
| 9 | `applySnapshot` yangi variant INSERT’ida `inventory_source` ustuni yo‘q | `src/products/product-revisions.service.ts` | **Tasdiqlandi** |
| 10 | Mavjud variantni yangilashda `applySnapshot` `stock`/`inventory_source`ga tegmaydi | xuddi shu fayl | **Tasdiqlandi** |
| 11 | `ProductRevisionSnapshot.variants` da `inventorySource` maydoni yo‘q | `src/products/product-revision.entity.ts` | **Tasdiqlandi** |
| 12 | `warehouses` jadvalida `is_primary` ustuni yo‘q (faqat `priority`) | migration `1796240000000-…` + `*.ts` bo‘yicha `is_primary` qidiruvi | **Tasdiqlandi** |
| 13 | `seller_profiles` da cutover/tayyorlik ustuni yo‘q | `src/modules/sellers/seller-profile.entity.ts` | **Tasdiqlandi** |
| 14 | `receipt` movement turi bor, lekin uni yozuvchi service metodi yo‘q | `*.ts` bo‘yicha `receipt` qidiruvi | **Tasdiqlandi** |
| 15 | Spec `expires_at` (A varianti) matni: 334, 363, 192–193, 206; ParentOrder maydoni: 66 | `Select-String` | **Tasdiqlandi** |
| 16 | Plan ParentOrder deadline: 100, 184, 198, 441; audit V2: 23 | `Select-String` | **Tasdiqlandi** |
| 17 | Spec §9.1 `is_primary` modeli: 373–375; §9.3 post-cutover qoidasi: 388–392 | satrlar chop etildi | **Tasdiqlandi** |
| 18 | Global lock order class’lari: 632–643; adjustment qatori: 651; child order: 640 | satrlar chop etildi | **Tasdiqlandi** |
| 19 | `approveRevision` `seller_profiles`ni ikki marta lock qiladi (bir xil qator) | `product-revisions.service.ts` | **Tasdiqlandi** |
| 20 | `applyWarehouseStock` transaction’dan keyin faqat o‘qish | `products.service.ts` | **Tasdiqlandi** |

---

## 3. Topilmalar

### F-01 (O‘rta) — Ba’zi satr iqtiboslari qayta o‘qilmagan

Rejada quyidagi iqtiboslar bor, ular decision package/auditdan **meros** olingan va bu auditda qayta chop etilmagan: `ORDER_CHECKOUT_SPEC.md:322–324, 328, 359, 663`; `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:74`.

**Nima uchun muhim:** hujjat bu satrlarni E-03, E-05, E-11 kabi **asos qoidalar** sifatida ko‘rsatadi. Satr siljishi yoki boshqa hujjat nusxasida noto‘g‘ri bo‘lishi rejaning butun asosini zaiflashtiradi.

**Tavsiya:** schema muzlatishdan oldin shu 5 ta iqtibosni bir marta qayta o‘qib tasdiqlash (5 daqiqalik ish).

### F-02 (O‘rta) — Reservation’dan keyingi qamrov faqat writer’lar bilan cheklangan

Reja §3 da 8 ta **yozuvchi** yo‘l qamralgan, lekin `selectWarehouses()` (`inventory.service.ts:497–518`), `CartService` va `ProductsService` stock proyeksiyalari kabi **o‘qish yo‘llari** Reservation hisobga olinmagan holda `on_hand` qaytaradi.

Amaldagi oqibat: hold yoqilgach, availability **read** yo‘llari `active_reserved` ayirmasdan stock ko‘rsatadi. E-05 va spec:663 faqat yozuvchilarni majburiy qiladi, lekin foydalanuvchi UI’da noto‘g‘ri available ko‘radi va checkout’da kutilmagan conflict oladi.

**Tavsiya:** reja §3 ga alohida “post-reservation read-path” bandini qo‘shish: `selectWarehouses`, Cart line projection, public product `inStock` — hammasi `on_hand - active_reserved` asosida, va bu lock talab qilmaydigan **snapshot** ekani aniq yozilishi kerak.

### F-03 (O‘rta) — T-07 sharti yetarlicha aniq emas

T-07 “cutover seller’da legacy stock fail-closed” deydi. Bunday guard `updateOperationalVariant` ichiga qo‘yilsa, u `priceUzs`/`sellerWarehouseCode` yangilashni ham to‘xtatib qo‘yish xavfi bor (chunki helper uchala maydon uchun umumiy).

**Tavsiya:** shart aniq yozilsin: guard faqat `changes.stock !== undefined` bo‘lganda ishga tushadi; stock bo‘lmagan yangilash o‘tadi. Aks holda cutover’dan keyin seller narxni ham o‘zgartira olmaydi.

### F-04 (Past) — Risk jadvalida ichki ziddiyatga o‘xshash joy

§5.1 jadvalida P1 “Yuqori”, P2 “**Eng yuqori**” deb baholangan, lekin tartib P1 → P2. Asos bor (P1 dependency ildizi, E-06), ammo jadval o‘quvchiga ziddiyat bo‘lib ko‘rinadi.

**Tavsiya:** P2 satriga izoh: “xavf bo‘yicha birinchi, lekin P1 ga bog‘liq emas — parallel bajarish mumkin”.

### F-05 (Past) — Rejadagi runtime bayonoti eskirgan

Reja §4 xulosasi: “runtime lock proof emas — PG runtime gate ochiq qoladi (E-10)”. 2026-12-26 dagi run (41/41 passed) bundan keyin bu bayonot **Lock Protocol Phase 1** qismi uchun eskirgan.

**Muhim:** bu faqat Phase 1 (Cart/Product/Inventory) uchun. Reservation race’lari hamon runtime-tasdiqlanmagan — E-10 gate Reservation bo‘yicha ochiq qoladi.

**Tavsiya:** reja §4 dagi gapni “Phase 1 uchun 41/41 runtime-green (2026-12-26); Reservation bo‘yicha runtime dalil yo‘q” deb aniqlashtirish.

### F-06 (Info) — Post-cutover `warehouse` variant va balance qatori

W-04/W-05 bo‘yicha yangi variant `inventory_source='warehouse'`, `stock=0`, lekin `warehouse_inventories` qatori **yaratilmaydi**. Bu izchil: hold path balans qatorini `INSERT … ON CONFLICT DO NOTHING` bilan lazy yaratadi; `selectWarehouses` esa balans qatori bo‘lmagan variantni “mavjud emas” deb ko‘radi (0 stock bilan mos).

**Tavsiya:** bu xulq rejada bir qator bilan ochiq yozilsin — aks holda implementator “nega balance qatori yo‘q?” deb qayta so‘raydi.

---

## 4. Runtime dalil (bugungi holat)

| Ko‘rsatkich | Qiymat |
|---|---|
| Buyruq | `npm run test:cart:pg` (cwd `C:\Projects\esavdo\backend`) |
| Natija | **41 passed / 41**, 0 failed, 0 skipped, exit 0 |
| Fayl | `test/cart.pg-integration-spec.ts` (1 file passed) |
| Davomiylik | 27.03s |
| Docker context | `desktop-linux` |
| Yaratilgan/o‘chirilgan | container `esavdo-cart-pg-test-<runId>`, volume `esavdo_cart_pg_test_data_<runId>`, network `esavdo-cart-integration-<runId>_default` |
| Himoyalangan resurslar | `esavdo-postgres`, `esavdo-redis`, `esavdo-seaweedfs`, `esavdo-session-revocation-pg-test` — holati o‘zgarmadi |
| Git | run oldin/keyin bir xil; yangi fayl qo‘shilmadi |

**Nimani tasdiqlaydi:** Cart↔Product/Variant/Category/Inventory lock order’i deterministic blocker PID bilan, izolyatsiyalangan PostgreSQL 17 integration test muhitida ishlaydi; deadlock yo‘q; legacy cutover preview/replay xulqi kutilganidek. Cart PostgreSQL integration infratuzilmasi Reservation testlari uchun qayta ishlatilishi mumkin. Bu production PostgreSQL versiyasi yoki konfiguratsiyasini tasdiqlamaydi.

**Nimani tasdiqlamaydi:** production PostgreSQL major/minor, `lock_timeout`, `statement_timeout`, transaction isolation yoki connection budget; Reservation-specific concurrency testlari hali yozilmagan va bajarilmagan; Reservation entity, expiry/payment poygasi, active-sum guard’lari va cutover primary guard’i ham mavjud emas.

---

## 5. Reja original talablarni qamrab oldimi

| Talab | Rejadagi joy | Holat |
|---|---|---|
| B-01 A/B/C texnik solishtirma | §2.2 | Bajarilgan |
| Bitta aniq savol + qaror yozuvi shabloni | §2.3, §2.4 | Bajarilgan |
| B-02 sakkiz writer uchun alohida minimal reja | §3.3–§3.10 | Bajarilgan |
| Cutover tuzatishlari ↔ post-reservation integratsiyasi ajratilgan | §3, §5 | Bajarilgan |
| Har bir ish uchun fayllar, testlar, qabul mezonlari | §3.3–§3.10 | Bajarilgan |
| Global lock order mosligi | §4 | Bajarilgan |
| Xavf va bog‘liqlik bo‘yicha tartib | §5 | Bajarilgan |
| Mavjud qarorlar ↔ yangi takliflar ajratilgan | §7 | Bajarilgan |
| Ochik masalalar ko‘rsatilgan | §6 | Bajarilgan |
| Test/DB bajarilgan deb da’vo qilinmagan | §0.3 | Bajarilgan (run keyin bo‘ldi) |
| Oxirida B-01/B-02 statusi | §8 | Bajarilgan |

---

## 6. Tavsiya etilgan tuzatishlar (qisqa ro‘yxat)

1. **F-01:** 5 ta satr iqtibosini qayta o‘qib tasdiqlash.
2. **F-02:** rejaga post-reservation read-path bandini qo‘shish.
3. **F-03:** T-07 shartini “faqat `stock` maydoni berilganda” deb aniqlashtirish.
4. **F-04:** P1/P2 risk izohini tuzatish.
5. **F-05:** §4 runtime bayonotini bugungi 41/41 natija bilan yangilash.
6. **F-06:** post-cutover warehouse variant + lazy balance qatori xulqini bir qator bilan yozish.

Bularning hech biri bloklovchi emas; lekin schema muzlatishdan oldin F-01 va F-02 bajarilishi tavsiya qilinadi.

---

## 7. Yakuniy status

| Blocker | Holat |
|---|---|
| **B-01** (deadline manbasi) | **PENDING / BLOCKER** — qaror egasi javobi yo‘q |
| **B-02** (legacy cutover / stock writer’lar) | **BLOCKER** — cutover guard’lari yo‘q, `is_primary` schema’da yo‘q, Reservation invarianti 8/8 writer’da yo‘q |
| B-03, B-04 | Ochiq (`RESERVATION_TECHNICAL_CONTRACT.md` §11.4; B-04 dalil tafsiloti §10.2 da) |

**Checkout Phase B — BLOCKED.** **Reservation implementatsiyasi — boshlanmagan.**

**Bu auditda nima qilindi:** faqat o‘qish va bitta runtime tekshiruv (`npm run test:cart:pg`, 41/41 passed). Source, test, config, schema va reja hujjati o‘zgartirilmadi; commit/push qilinmadi; Docker resurslari tozalandi.

---

## 8. Tuzatishlar holati (remediation — 2026-12-26)

Ushbu auditdan keyin `RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md` ga F-01…F-06 bo‘yicha quyidagi o‘zgartirishlar kiritildi. Auditning yuqoridagi topilmalari, xulosasi va blocker statuslari **o‘zgarmadi**.

| Topilma | Tavsiya | Rejadagi o‘zgarish | Holat |
|---|---|---|---|
| F-01 | 5 ta satr iqtibosini qayta o‘qish | §0.4 yangi: `ORDER_CHECKOUT_SPEC.md:322,324,328,359,663` va `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:74` qayta o‘qib tasdiqlandi | **Bajarildi** |
| F-02 | post-reservation read-path bandi | §3.11 yangi — R-01…R-04 (`selectWarehouses`, Cart 3 proyeksiyasi, `listPublicProducts.inStock`, `applyWarehouseStock`), lock’siz snapshot deb belgilangan; T-15; §5.1 P6 ga qo‘shildi | **Bajarildi** |
| F-03 | T-07 shartini aniqlashtirish | §3.8 «Guard’ning aniq chegarasi» paragrafi; T-07 yangilandi — guard faqat `changes.stock !== undefined` bo‘lganda | **Bajarildi** |
| F-04 | P1/P2 izohi | §5.1 P2 satriga izoh va jadval ostidagi «Izoh (audit F-04)» | **Bajarildi** |
| F-05 | §4 runtime bayonoti | §4 xulosa ostida «Runtime holati (2026-12-26)»: Phase 1 41/41 runtime-green; Reservation dalilsiz — E-10 ochiq | **Bajarildi** |
| F-06 | post-cutover warehouse variant xulqi | §3.6 «Kutilgan post-cutover holat» paragrafi (W-05/W-08 uchun ham amal qiladi) | **Bajarildi** |

Shu bilan auditning «ha, shartli» xulosasidagi shartlar — F-01, F-02, F-03 tuzatilishi — bajarildi. **Blocker holati o‘zgarmadi:** B-01 `PENDING / BLOCKER`, B-02 `BLOCKER`, Checkout Phase B `BLOCKED`, Reservation implementatsiyasi boshlanmagan. Remediation faqat reja hujjatini tahrirladi; source code, entity, schema, migration, test va config tegilgani yo‘q.

---

## 9. Qabul qilingan biznes qarorlaridan keyingi holat (2026-12-26 — Rev 2 izohi)

> **Asosiy tamoyil:** `RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md` §9 ga kiritilgan B-01 va O-02…O-12 qarorlari (`ACCEPTED — business decision; implementation pending`) **audit topilmalarini avtomatik ravishda texnik jihatdan bartaraf etmaydi**. Ular suhbatdagi biznes qarorlaridir — vakolatli tashkiliy, yuridik yoki DBA tasdig‘i emas va yangi kod/runtime/test dalili yaratmagan. Yuqoridagi §1–§8 dagi mustaqil audit xulosasi to‘liq saqlanadi.

### 9.1 Topilmalar bo‘yicha qaror ↔ kod ↔ dalil farqi

| Topilma | Hujjatdagi qaror / tuzatish | Kerakli kod o‘zgarishi | Runtime / test dalili | Holat (Rev 2) |
|---|---|---|---|---|
| **F-01** (O‘rta) — qayta o‘qilmagan satr iqtiboslari | Reja §0.4 da `ORDER_CHECKOUT_SPEC.md:322,324,328,359,663` va `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md:74` qayta o‘qib tasdiqlandi. B-01/O-08 qarori bo‘yicha `ORDER_CHECKOUT_SPEC.md` va `RESERVATION_TECHNICAL_CONTRACT.md` matni muvofiqlashtirildi (reja §11) | Kod talab qilmaydi; rasmiy `B-01-DR-001` imzosi va DBA ko‘rigi hali olinmagan | Hujjatlar muvofiqlashtirilgan; rasmiy imzo va implementatsiya dalili yo‘q | **Documentation aligned; formal sign-off (`B-01-GOV`) pending** |
| **F-02** (O‘rta) — post-reservation read-path’lar | Reja §3.11 (R-01…R-04), **O-11** va **M-01** (`ACCEPTED — business decision; implementation pending`): umumiy `ReservationService`/`Repository` active-sum’ni fan-out bo‘lmaydigan SQL (pre-aggregated subquery / correlated scalar subquery) va `COALESCE(..., 0)` bilan hisoblaydi; read-path’lar lock olmaydi; manfiy `available` integrity xatosi va rad | `ReservationService`/`Repository` hali yo‘q; `selectWarehouses`, `CartService` (3 joy), `listPublicProducts`, `applyWarehouseStock` hali `on_hand` asosida ishlaydi | **Yo‘q** — Reservation moduli va read-path testlari mavjud emas | **implementation/runtime verification pending** |
| **F-03** (O‘rta) — T-07 guard chegarasi | Reja §3.8 va **O-07** (`ACCEPTED — business decision; implementation pending`): guard faqat `changes.stock !== undefined` bo‘lganda; `updateVariantOperations()` stock guard xatosida to‘liq rollback qiladi | `products.service.ts` dagi `updateOperationalVariant()` da cutover seller uchun `legacy` stock guard hali yozilmagan | **Yo‘q** — `priceUzs`-only/mixed-payload rollback testlari yozilmagan va ishga tushirilmagan | **implementation/runtime verification pending** |
| **F-04** (Past) — P1/P2 risk izohi | Reja §5.1 P2 satri va §5.2 izohida P1 (bog‘liqlik ildizi) va P2 (eng yuqori xavf, parallel) farqi aniq yozildi (**L-03**) | F-04 hujjat izohi kod talab qilmaydi; **P1/P2 implementatsiyasi esa alohida masala va hali bajarilmagan** | F-04 hujjat auditi yopilgan; P1/P2 bo‘yicha runtime dalil **yo‘q** | **F-04 hujjat auditi yopilgan**; P1/P2 implementatsiyasi va runtime tekshiruvi **kutilmoqda** (**BLOCKED**) |
| **F-05** (Past) — §4 runtime bayonoti | Reja §4 da Phase 1 (`41/41`) va Reservation (dalilsiz) holatlari ajratildi | Reservation entity/migration/service/testlari hali yozilmagan | Phase 1: `npm run test:cart:pg` 41/41 (2026-12-26). **Reservation: yangi runtime dalil yo‘q** | **implementation/runtime verification pending** (Reservation bo‘yicha) |
| **F-06** (Info) — post-cutover `warehouse` variant va balance qatori | Reja §3.6 va **O-02 / O-03 / O-05** (`ACCEPTED — business decision; implementation pending`): yangi variant `warehouse`, `stock=0`, balans qatorisiz; `stock>0` rad etiladi | `createProduct()`, `addVariant()`, `applySnapshot()` da cutover guard va `inventory_source='warehouse'` mantiqi hali yozilmagan; `seller_profiles` cutover ustuni va `warehouses.is_primary` yo‘q | **Yo‘q** — DB assertion testlari (`inventory_source='warehouse'`, `stock=0`, balance/movement yo‘q) bajarilmagan | **implementation/runtime verification pending** |

### 9.2 Yangilangan holat xulosasi (audit vs Rev 2 qarorlar)

| Band | Audit paytidagi holat (§7) | Rev 2 qarorlardan keyingi holat | Texnik dalil holati |
|---|---|---|---|
| **B-01** | `PENDING / BLOCKER` | `ACCEPTED — business decision; implementation pending` (B varianti: `ParentOrder.payment_expires_at` yagona manba; Reservation’da mustaqil `expires_at` yo‘q) | **Implementation/runtime verification pending** — `ParentOrder` jadvali/ustuni yo‘q, `ORDER_CHECKOUT_SPEC.md` §§8.2/8.4 yangilanmagan, rasmiy `B-01-DR-001` imzosi va DBA ko‘rigi yo‘q |
| **B-02** | `BLOCKER` | **BLOCKER — implementation pending** (O-02…O-12 biznes qarorlari qabul qilingan) | **Implementation/runtime verification pending** — 8/8 stock writer’da Reservation invarianti yo‘q, cutover guard’lari yo‘q, `warehouses.is_primary` va `WarehouseReceipt` yo‘q |
| **O-09, O-10, O-11, O-12** | Audit paytida biznes qarorlari qayd etilmagan | `ACCEPTED — business decision; implementation pending` (reja §9.9–§9.12) | **Implementation/runtime verification pending** — yangi audit/runtime dalili yo‘q |
| **B-03, B-04, D-01…D-08** | B-03/B-04: ochiq; D-01…D-08: BUSINESS DECISION: ACCEPTED | D-01…D-08: OPEN / PENDING IMPLEMENTATION AND TESTING | B-04 dalil holati §10.2 da; Reservation-specific implementatsiya/test dalillari yo‘q |

### 9.3 Qat’iy xulosa

- **Mustaqil audit xulosasi o‘zgarmadi:** reja hujjati (Rev 2 Decision Register bilan birga) implementatsiyaga asos bo‘la oladi, lekin **hali birorta texnik blocker kod/migration/test/runtime dalil bilan yopilmagan**.
- **Checkout Phase B — BLOCKED.**
- **Reservation implementatsiyasi — boshlanmagan.**
- **E-10 enablement gate — ochiq.**
- **Rev 2 izohida nima qilindi:** faqat ushbu Markdown hujjat yangilandi. Source code, entity, schema, migration, test va config o‘zgartirilmadi; test, build, lint, SQL, DB yoki Docker amali bajarilmadi; commit/push qilinmadi.

---

## 10. Audit qarorlari (H-01…H-04, M-01…M-03, L-01…L-03) va ochiq blockerlar (Rev 5 — 2026-12-28; W-08 implementatsiya dalili)

> **Tamoyil:** Biznes qarorlari avvalgi holatida qoladi; texnik status har bir band uchun mavjud dalilga qarab ko‘rsatiladi. W-08/P2 uchun implementatsiya va test dalili bor. Bu **implementatsiya ruxsati**, **vakolatli tashkiliy, yuridik yoki DBA tasdig‘i**, yoki boshqa texnik bandlar uchun `PASS` emas.
> §§2–9 dagi topilmalar avvalgi audit vaqtidagi holatni saqlaydi; W-08 bo‘yicha eng yangi implementatsiya/status dalili §10.3 da berilgan va shu bandlar uchun ularni yangilaydi. Qolgan topilma va blocker statuslari o‘zgarmaydi.

### 10.1 Audit topilmalariga berilgan qarorlar bog‘lanishi

| Audit ID | Qabul qilingan qaror / tuzatish | Rejadagi joyi | Texnik / runtime dalil holati |
|---|---|---|---|
| **H-01** | Yangi seller (0 legacy Variant): faol primary Warehouse tasdiqlangach bo‘sh migratsiya muvaffaqiyatli → cutover mumkin; mavjud seller: barcha legacy Variantlar to‘liq migratsiya qilingandagina cutover; qisman migratsiya cutover’ni yoqmaydi; xatoda cutover o‘zgarmaydi; `SellerProfile` lock + bitta atomik tx. O-02 flagi `seller_profiles.inventory_cutover_completed BOOLEAN NOT NULL DEFAULT false`; mavjud sellerlar false. | §9.2 (`O-02`), §9.6 (`O-06`) | `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/MIGRATION/TEST: OPEN / PENDING` (kod/migration/test yo‘q) |
| **H-02** | Cutover’dan keyin yangi Variant yaratadigan Revision’da `stock > 0` → tasdiqlash rad etiladi (avtomatik `0` ga normalizatsiya yo‘q); cutover’dan oldin tayyorlangan, keyin tasdiqlanadigan Revision’ga tasdiqlash paytidagi cutover qoidalari qo‘llanadi | §3.10, §9.5 (`O-05`) | **Business decision accepted; W-08/P2 implementation/test complete:** 67/67 combined unit tests; 49/49 isolated PostgreSQL integration tests (major 17; minor not recorded). |
| **H-03** | Primary almashtirish: `warehouses.is_primary BOOLEAN NOT NULL DEFAULT false`, active-primary partial unique index; existing Warehouse’lar false, primary avtomatik tanlanmaydi; alohida tekshiruv/nazoratli tanlash; `SellerProfile` lock + bitta tx; eski false → yangi true; faol Reservation bo‘lsa almashtirish/deaktivatsiya bloklanadi. Ushbu block uchun PG testi Reservation bosqichida. | §9.4 (`O-04`), `D-04` | `BUSINESS/TECHNICAL DESIGN: ACCEPTED; IMPLEMENTATION/MIGRATION/TEST: OPEN / PENDING`; mustaqil DBA/Platform review yo‘q |
| **H-04** | Reservation canonical kutish statusi `payment_pending` (`ParentOrder`: `pending`/`processing`, `SellerOrder`: `awaiting_payment`); lock tartibi `ParentOrder → SellerOrder → Balance → Reservation`; lock’dan keyin PostgreSQL `clock_timestamp()` orqali tekshiruv (`=` ham muddati tugagan); D-01 biznes qarori qabul qilingan, implementatsiya/test pending | §2.2, §2.3, §9.1 (`B-01`), §9.8 (`O-08`), §9.9 (`O-09`) | `ACCEPTED — business decision; implementation pending` (`ParentOrder`/spec/test yo‘q) |
| **M-01** | Fan-out bo‘lmaydigan SQL (oldindan agregatsiya yoki correlated scalar subquery) + `COALESCE(..., 0)`; manfiy `available` integrity xatosi va operatsiya rad | §3.11, §9.11 (`O-11`) | `ACCEPTED — business decision; implementation pending` (Reservation moduli/test yo‘q) |
| **M-02** | `B-03`, `B-04`, `D-01…D-08` va governance/DBA/migration/API blockerlar alohida jadvalga ajratildi (mas’ul, yopish mezoni, dalil, status; noaniqlari `TBD — requires owner confirmation`) | §10 | Hujjatga kiritildi; **blockerlar ochiq** |
| **M-03** | `O-01…O-12` qarorlarining har biriga alohida `Texnik implementatsiya talabi` bandi kiritildi (biznes qarori, texnik talab, test mezoni va rasmiy tasdiq ajratilgan) | §9.1–§9.12 | Hujjatga kiritildi; **O-05/W-08 P2 implementation/test complete** (§10.3); boshqa bandlarning implementatsiyasi §10 da alohida statuslangan |
| **L-01** | «Yopildi» o‘rniga `Biznes qarori darajasida hal qilindi; implementatsiya kutilmoqda` | §2.3, §9 | Hujjat tuzatishi bajarildi |
| **L-02** | `SellerProfile` lock va cutover holatini qayta tekshirish `approveRevision` vaqtida; stage/tayyorlash bosqichi approval lock nuqtasi emas | §3.10, §9.5 (`O-05`), §9.12 (`O-12`) | **W-08/P2 implementation/test complete:** isolated PG test confirmed approval waits on SellerProfile and re-reads cutover; Reservation synchronization remains deferred to P7. |
| **L-03** | F-04 hujjat auditi yopilgan; P1 va P3/P4 implementatsiyasi/runtime tekshiruvi alohida kutilmoqda; W-08/P2 yakunlangan | §9.1 (F-04) | Hujjat tuzatishi bajarildi; **W-08/P2 complete**; P1/P3/P4 statuslari alohida va o‘zgartirilmagan. |

**O-02 / O-04 / O-06 statusi:** uchala business/technical design qarori accepted; source, migration, unit/PG test va runtime dalili pending. O-04 uchun design matni DBA mustaqil auditi yoki production PostgreSQL/config tasdig‘i hisoblanmaydi. O-06 talab qiladigan Warehouse inputlari mavjud `name`, `address`, `latitude`, `longitude` maydonlaridir; seller application DTO kengaytirilishi va existing `admin` + `warehouses.admin.manage` permission gate bilan activation implementatsiyasi hali yo‘q.

### 10.2 Ochiq blockerlar (qabul qilingan qarorlar bilan aralashtirilmaydi)

To‘liq jadval (`ID`, tavsif, mas’ul tomon, yopish mezoni, talab qilinadigan dalil, status) — [RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md §10](file:///c:/Projects/esavdo/backend/RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md):

- **OPEN / BLOCKER:** `B-03` (scope/cardinality, zero-balance, FK/index); `B-04` — test muhiti PostgreSQL 17, production major/minor tasdiqlanmagan, production `lock_timeout`/`statement_timeout`/isolation/connection budget aniqlanmagan, Cart PG infratuzilmasi qayta ishlatilishi mumkin, Reservation-specific concurrency testlari yozilmagan va bajarilmagan. B-04 faqat target/config dalillari hamda Reservation implementation va barcha 14 real-PG test dalili olingach yopilishi mumkin. Shuningdek `B-01-GOV` (normativ spec yangilanishi va `B-01-DR-001` rasmiy imzosi), `DBA-REV` (DBA/Platform ko‘rigi), `TECH-MIG` (qabul qilingan O-02/O-04 DDL’lari uchun implementation/rollback dalili; O-05 eski snapshot xulqi W-08’da hal qilingan, O-10 migration qarorlari ochiq).
- **BUSINESS DECISION: ACCEPTED; TECHNICAL IMPLEMENTATION/TEST: OPEN / PENDING IMPLEMENTATION AND TESTING:** `D-01`…`D-08`; Reservation-specific implementatsiya va test dalillari hali yo‘q. §9 dagi qabul qilingan O-02…O-12 qarorlari qayta ochilmagan; O-02/O-04/O-06 design accepted bo‘lsa-da implementatsiya/test alohida pending. Shuningdek `TECH-API` (error-code va deprecate siyosati), `O06-ACT` (qabul qilingan field/RBAC dizaynini implementatsiya va test qilish), `O11-CAP` (`LEAST(..., 99)` ayirma tartibi), `O12-TEST` (mavjud PG test solishtiruvi), `O09-REF` (kechikkan payment refund/reconciliation).
- **OPEN / BLOCKED:** `IMPL-EV` qolgan P1, P3–P4 va P5–P8 implementatsiyasi/dalillari uchun ochiq; W-08/P2 dalili §10.3 da qayd etilgan.

### 10.3 Yakuniy holat (Rev 5 — W-08/P2 statusi)

- **Reservation / Checkout Phase B:** **BLOCKED**.
- **W-08/P2:** **IMPLEMENTATION AND TEST EVIDENCE COMPLETE**. `inventorySource` snapshotda saqlanadi; post-cutover yangi Variant `warehouse`, `stock=0` bilan va balance qatorisiz yaratiladi; musbat stock rad etilib transaction snapshot o‘zgarishini qo‘llamaydi; source’siz yangi Variantli eski snapshot `409` oladi; existing-only eski snapshot qabul qilinadi va live Variant stock/source saqlanadi.
- **W-08/P2 dalili:** birlashtirilgan unit testlar `67/67 PASS`; `npm.cmd run test:cart:pg` `49/49 PASS`. Test PostgreSQL major `17` ekani runner tomonidan tekshirildi; aniq minor versiya qayd etilmagan.
- **Reservation ↔ Revision synchronization:** **NOT IMPLEMENTED / DEFERRED TO P7**. Reservation integratsiyasi yoki aktivatsiyasi bo‘yicha test bajarilmadi.
- **P1, P3 va P4:** ushbu yangilanishda ularning statuslari o‘zgartirilmadi.
- **B-03 / B-04:** **OPEN / BLOCKER**, oldingi mezonlari o‘zgarishsiz.
- **B-01 normativ hujjatlari:** matn darajasida muvofiqlashtirildi (Plan §11); **`B-01-DR-001`:** imzolanmagan (`B-01-GOV`).
- **W-08 kodi/schema/migration:** W-08 uchun yangi schema yoki migration yaratilmagan; P2 runtime dalili yuqorida. Boshqa ochiq bandlar `PASS` deb belgilanmadi.
