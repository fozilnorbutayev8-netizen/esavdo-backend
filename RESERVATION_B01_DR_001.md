# B-01-DR-001 — Reservation payment deadline source of truth

**1. Qaror identifikatori:** `B-01-DR-001`
**2. Qaror nomi:** Reservation payment deadline source of truth
**3. Holat:** `APPROVED` (Project Owner chat confirmation, 2026-12-28; not a certified/cryptographic e-signature)

> **Muhim eslatma:** Ushbu hujjat Project Owner chat confirmation orqali `APPROVED` maqomiga o‘tkazildi (sana: 2026-12-28). Bu sertifikatlangan yoki kriptografik elektron imzo emas; tasdiqlash usuli — `Project Owner chat confirmation`. DBA ko‘rigi mustaqil audit emas (bir shaxs barcha rollarni bajaradi). Texnik implementatsiya ruxsati alohida beriladi.

---

## 4. Muammo va qaror qabul qilish zarurati

Avvalgi hujjatlarda 15 daqiqalik to‘lov muddati (`payment deadline`) uchun ikki xil saqlash/so‘rov manbasi qayd etilgan edi:

- `ORDER_CHECKOUT_SPEC.md` ning eski tahririda Reservation’da alohida `expires_at` ustuni va `(status, expires_at)` / `(warehouse_id, variant_id, expires_at)` partial index’lari nazarda tutilgan edi.
- `CHECKOUT_PHASE_1_IMPLEMENTATION_PLAN.md` va `CHECKOUT_PHASE_1_PLAN_AUDIT_V2.md` esa `ParentOrder.payment_expires_at` ni yagona authoritative manba deb ko‘rsatgan.

Bitta ParentOrder bir nechta SellerOrder va bir nechta Reservation allocation’iga ega bo‘lishi mumkin. Agar deadline ikki joyda mustaqil saqlansa yoki child’larda alohida muddat ishlatilsa:

- «bitta ParentOrder — bitta payment window» qoidasi buzilishi mumkin;
- deadline nusxalari o‘rtasida drift (nomuvofiqlik) paydo bo‘lishi mumkin;
- expiry worker va payment callback poygasida nomuvofiq holatlar yuzaga kelishi mumkin.

Shu sababli schema muzlatishdan va Reservation / Checkout Phase B implementatsiyasidan oldin yagona authoritative deadline manbasi rasmiy qaror bilan tasdiqlanishi zarur.

---

## 5. Tasdiqlanishi kerak bo‘lgan biznes qarori

Quyidagi qoidalar rasmiy tasdiq uchun taqdim etilmoqda (**B varianti**; A va C variantlari rad etilgan):

1. **`ParentOrder.payment_expires_at` yagona authoritative payment deadline** (yaratilish vaqtida DB vaqti + 15 daqiqa, immutable).
2. **Reservation’da mustaqil `expires_at` mavjud bo‘lmaydi** (`InventoryReservation` va `InventoryReservationItem` jadvallarida alohida expiry ustuni yoki expiry partial index’i yaratilmaydi).
3. **Reservation expiry tekshiruvi `ParentOrder.payment_expires_at` asosida bajariladi** (child Reservation’lar mustaqil expiry bo‘lmaydi; bitta ParentOrder payment window’i amal qiladi).
4. **Deadline tengligida `clock_timestamp() >= payment_expires_at` expired hisoblanadi** (PostgreSQL `clock_timestamp()` lock olinganidan keyin tekshiriladi; teng vaqt ham muddati tugagan deb baholanadi).
5. **To‘lov muvaffaqiyatli yakunlanganda tegishli `SellerOrder` va `Reservation` yozuvlari bir transaction ichida tasdiqlanadi** (tasdiqlangandan keyin 15 daqiqalik deadline ushbu hold’ni bo‘shatmaydi; `on_hand` o‘zgarmaydi).
6. **Muddati o‘tgan yoki bekor qilingan `ParentOrder` kechikkan to‘lov bilan qayta ochilmaydi** (to‘lanmagan Reservation yozuvlari bo‘shatiladi; kechikkan payment qayta band qilmaydi va alohida refund/reconciliation jarayoniga yuboriladi).

> **Izoh:** Ushbu biznes qarori `ACCEPTED — business decision; implementation pending` holatida hujjatlarda qayd etilgan, lekin **rasmiy `APPROVED` maqomiga faqat §10 dagi vakolatli imzolardan keyin** o‘tadi.

---

## 6. Qarorning ta’sir doirasi

- **Domenlar:** Orders (`ParentOrder`, `SellerOrder`), Checkout, InventoryReservations (`InventoryReservation`, `InventoryReservationItem`, `InventoryReservationEvent`), Payments (callback/webhook va reconciliation), Background Expiry Worker.
- **Tashqarida (bu qaror yopmaydi):**
  - `B-02` (cutover guard’lari, `warehouses.is_primary`, `WarehouseReceipt`, 8 ta stock writer’da Reservation invarianti);
  - `B-03` (aggregate cardinality, zero-balance strategiyasi, composite FK/unique/index);
  - `B-04` (production PostgreSQL versiyasi va 14 real-PG race ssenariysi);
  - `D-01…D-08` (aralash terminal statuslar, operation key/hash, prepayment extension, Warehouse deaktivatsiya/ko‘chirish, event retention/privacy, expiry worker retry/lease/DLQ, payment callback ordering/reconciliation, reallocation);
  - kechikkan payment moliyaviy qaytarish (refund/reconciliation) jarayonining batafsil siyosati (`O09-REF`).

---

## 7. Tegishli hujjatlar va bo‘limlar

| Hujjat | Tegishli bo‘limlar | Hozirgi holat |
|---|---|---|
| `ORDER_CHECKOUT_SPEC.md` | §§3.1, 3.4, 4.2, 4.3, 8.2, 8.4, 10.3 | B-01 matn darajasida muvofiqlashtirilgan; rasmiy imzo kutilmoqda |
| `RESERVATION_TECHNICAL_CONTRACT.md` | §§4.2 (`expires_at`), 5 (Expiry), 11.4 (`B-01`), 12 #1 | B-01 matn darajasida muvofiqlashtirilgan; rasmiy imzo kutilmoqda |
| `RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md` | §§2.2–2.4, 8, 9.1 (`O-01/B-01`), 9.8 (`O-08`), 9.9 (`O-09`), 10 (`B-01-GOV`), 11 | Decision Register va blockerlar qayd etilgan |
| `RESERVATION_B01_B02_INDEPENDENT_AUDIT.md` | Sarlavha, §9.1 (`F-01`), §9.2, §10.1–§10.3 | Implementation/runtime verification pending |

---

## 8. Texnik implementatsiya uchun alohida talablar

*(Bu talablar hali kodda, schema’da yoki testlarda bajarilmagan.)*

- **Status mapping (H-01 / H-04):**
  - `ParentOrder.payment_status IN ('pending', 'processing')`
  - `SellerOrder.fulfillment_status = 'awaiting_payment'`
  - `ReservationItem.status = 'payment_pending'` (canonical kutish statusi)
  - Uchala jadvalning status allowlist’i bir-biridan mustaqil saqlanadi.
- **Schema / Index:**
  - `parent_orders.payment_expires_at` (`timestamptz NOT NULL`, DB clock + 15 daqiqa, immutable).
  - Partial candidate index: `(payment_expires_at, id) WHERE payment_status IN ('pending', 'processing')`.
  - Reservation jadvallarida `expires_at` ustuni va `(status, expires_at)` / `(warehouse_id, variant_id, expires_at)` partial index’lari **yaratilmaydi**.
- **Expiry worker va lock tartibi:**
  - Lock’siz candidate discovery: `ParentOrder` jadvalidan `payment_status IN ('pending', 'processing') AND payment_expires_at <= clock_timestamp()`.
  - Tranzaksiya ichidagi lock tartibi: **`ParentOrder → SellerOrder → Balance → Reservation`** (to‘liq global lock order `ORDER_CHECKOUT_SPEC.md` §22.2 ichida; Reservation’ni Balance’dan oldin yoki `SKIP LOCKED` bilan lock qilish taqiqlanadi).
  - Lock olinganidan keyin `clock_timestamp() >= payment_expires_at`, `ParentOrder` to‘lanmaganligi va Reservation `payment_pending` holati qayta tekshiriladi.
- **Atomiklik va ledger ajratilishi:**
  - Payment success’da `ParentOrder`, tegishli `SellerOrder` va `Reservation` yozuvlari hamda `InventoryReservationEvent` bitta transaction / bitta `EntityManager` ichida tasdiqlanadi.
  - Hold/confirm/release/expiry `on_hand_quantity` ni o‘zgartirmaydi (`InventoryMovement` yaratilmaydi).
  - Provider / network chaqiruvlari DB transaction tashqarisida bajariladi.
- **Active-sum xavfsizligi (M-01 / O-11):**
  - Active-sum hisoblash markaziy `ReservationService`/`Repository` da pre-aggregated subquery/CTE yoki correlated scalar subquery va `COALESCE(..., 0)` bilan bajariladi (fan-out `LEFT JOIN` taqiqlanadi).
  - Manfiy `available` integrity xatosi sifatida qayd etiladi va operatsiya rad qilinadi.

---

## 9. Ochiq masalalar (bu qaror hujjati bilan yopilmaydi)

| ID | Masala | Holat |
|---|---|---|
| **DBA-REV** | `parent_orders.payment_expires_at` ustuni, partial candidate index, FK/lock grafik, query plan va rollback/forward-fix rejasining DBA/Platform ko‘rigi | `OPEN / BLOCKER` |
| **B-03** | Reservation aggregate scope/cardinality (`SellerOrder` ↔ `InventoryReservation`), zero-balance insertion strategiyasi, composite FK/unique/index shartnomasi (`D-01`, `D-02`, `D-08` ga bog‘liq) | `OPEN / BLOCKER` |
| **B-04** | Production PostgreSQL major/minor versiyasini tasdiqlash va 14 ta deterministic real-PG concurrency/race ssenariysini o‘tkazish (blocker PID, `pg_blocking_pids`, `deadlocks` delta `0`, reconciliation) | `OPEN / BLOCKER` |
| **IMPL-EV** | Migration `up`/`down` tekshiruvi, kod implementatsiyasi (Reservation, Checkout, Payment, Expiry Worker) va real-PG runtime verification | `OPEN / BLOCKED` |
| **D-01…D-08** | Aralash terminal statuslar (`D-01`), `operation_key`/`request_hash` (`D-02`), prepayment extension (`D-03`), Warehouse deaktivatsiya/o‘zgarishi (`D-04`), `ReservationEvent` retention/privacy (`D-05`), expiry worker retry/backoff/lease/DLQ (`D-06`), payment callback ordering/reconciliation (`D-07`), reallocation (`D-08`) | `OPEN / PENDING` |
| **O09-REF** | Expiry yutgandan keyin kelgan kechikkan to‘lov uchun refund / reconciliation moliyaviy jarayoni | `OPEN / PENDING` |

---

## 10. Tasdiqlovchilar uchun imzo maydonlari

> **Rol taqsimoti bo‘yicha izoh:** Ushbu loyihada **Business Owner** (Biznes mas’ul shaxs), **Technical Owner** (Texnik mas’ul shaxs) va **DBA Owner** (DBA mas’ul shaxs) rollarining **uchalasi ham bir shaxs tomonidan bajariladi**.
>
> **DBA ko‘rigi bo‘yicha izoh:** DBA ko‘rigi tashqi yoki mustaqil audit **emas** — u yuqoridagi rollarni birlashtirgan shu shaxsning o‘zi tomonidan bajariladi.
>
> **Holat:** `APPROVED` — Project Owner chat confirmation (2026-12-28). Chat roziligi haqiqiy shaxsiy imzo yoki to‘ldirilgan tasdiqlash sanasi emas; ushbu yozuv tasdiqlash usuli va sanasini qayd etadi.

| Rol | F.I.Sh. / Lavozim | Qaror | Imzo | Tasdiqlash sanasi |
|---|---|---|---|---|
| **Business Owner (Biznes mas’ul shaxs)** | Fozil Norbutayev — Founder / Project Owner | `[ ] TASDIQLANDI` / `[ ] RAD ETILDI` | ______________ | `____-__-__` |
| **Technical Owner (Texnik mas’ul shaxs)** | Fozil Norbutayev — Founder / Project Owner | `[ ] TASDIQLANDI` / `[ ] RAD ETILDI` | ______________ | `____-__-__` |
| **DBA Owner (DBA mas’ul shaxs)** | Fozil Norbutayev — Founder / Project Owner | `[ ] TASDIQLANDI` / `[ ] RAD ETILDI` | ______________ | `____-__-__` |

- **Umumiy tasdiqlangan sana:** `____-__-__`
- **Chat approval record (2026-12-28):** Project Owner chat confirmation recorded as approval evidence. This is not a certified/cryptographic e-signature. DBA self-review is not an independent audit. B-03/B-04 remain OPEN.

---

## 11. Tasdiqlashdan keyingi bajariladigan ishlar

Quyidagi qadamlar **faqat §10 dagi barcha imzolar qo‘yilgach** va tegishli blockerlar yopilgach bajariladi:

1. Ushbu hujjat holatini `PENDING_APPROVAL` dan `APPROVED` ga yangilash va rasmiy tasdiq sanasini/manbasini qayd etish.
2. `RESERVATION_B01_B02_IMPLEMENTATION_PLAN.md` §10 (`B-01-GOV`) va `RESERVATION_B01_B02_INDEPENDENT_AUDIT.md` §10 da imzolangan `B-01-DR-001` ga havola berish (`B-01` texnik implementatsiyasi hamon `implementation pending` bo‘lib qoladi).
3. `DBA-REV` doirasida `parent_orders.payment_expires_at` va partial index DDL/query-plan ko‘rigini yakunlash.
4. `B-03`, `B-04`, `D-01…D-08` va `B-02` (P1–P4 cutover) shartlarini yopish.
5. Alohida implementatsiya ruxsati bilan additive TypeORM migration (`synchronize: false`), `ParentOrder`/`Reservation`/expiry worker kodi va unit/real-PG testlarini yozish.
6. Payment success vs expiry race va `clock_timestamp() = payment_expires_at` chegara testlarini real PostgreSQL’da o‘tkazib, dalillarni qayd etish (`E-10` enablement gate).
