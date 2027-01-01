# eSavdo Commission Policy

## 1. Purpose and scope

Ushbu hujjat eSavdo marketplace’da kategoriya va sotuvchi bo‘yicha komissiya kelishuvlarini, ularning hayot siklini hamda tarixiy buyurtmalarga ta’sirini qayd etadi.

Business policy: USER APPROVED  
Technical implementation: NOT APPROVED  
Database changes: NOT AUTHORIZED  
Migration changes: NOT AUTHORIZED  
Implementation status: NOT STARTED

Hujjatdagi biznes qarorlarini tasdiqlash texnik joriy etishga ruxsat bermaydi. Ushbu hujjat stavkalarni avtomatik faollashtirmaydi.

## 2. Standard category commission

- D01. Har bir kategoriyaning standart komissiya stavkasi mustaqil belgilanadi.
- Kategoriyalar bo‘yicha aniq foizlar berilmagan. Stavkalar jadvali va amal qilish sanalari PENDING (P01). Suhbatdagi 5% misol tasdiqlangan standart tarif emas.

## 3. Individual seller commission agreements

- D02. Individual stavka tegishli kategoriyaning standart stavkasidan yuqori bo‘lmaydi.
- D03. Individual stavka 0% bo‘lishiga ruxsat bor.
- D05. Odatiy individual kelishuv uchun sotuvchi roziligi talab qilinadi. Vaqtinchalik taklif istisnosi 8-bo‘limda berilgan.

## 4. Administrator permissions and approval

- D04. 0% individual stavka uchun bitta vakolatli administrator tasdig‘i yetarli.
- Boshqa stavkalar va kelishuv amallari uchun tasdiqlash vakolati hamda tasdiqlovchilar soni PENDING (P04). 0% qoidasi avtomatik ravishda boshqa stavkalarga tatbiq etilmaydi.

## 5. Seller consent and notification

- D05 bo‘yicha odatiy individual kelishuvda sotuvchi roziligi olinadi.
- D06 bo‘yicha vaqtinchalik stavka sotuvchi roziligidan oldin amal qilishi mumkin.
- Stavka oshishi yoki pasayishi, kategoriya, muddat va boshqa shartlar o‘zgarishida qaysi holat qayta rozilik talab qilishi PENDING (P02). Xabarnoma kanali va yetkazish tartibi ham shu qarorga kiradi.

## 6. Agreement duration and expiration

- Kelishuvning boshlanishi, odatiy davomiyligi, muddatsiz kelishuv mavjudligi va muddati tugagandagi natija PENDING (P03).
- Bloklanish va pauza davrlarining muddatga ta’siri 10 va 11-bo‘limlarda qayd etilgan.

## 7. Rate and category changes

- Individual stavka o‘zgarganda D02 dagi standart stavka chegarasi saqlanadi.
- Stavka yoki kategoriya o‘zgarishining kelishuvga kuchga kirish tartibi PENDING (P05). Rozilik talab qilinadigan aniq o‘zgarishlar P02 da ochiq qolgan.
- Oldingi buyurtmaning komissiya snapshoti o‘zgarmaydi (D07).

## 8. Temporary negotiation rates

- D06. Vaqtinchalik stavka sotuvchi roziligidan oldin amal qiladigan maxsus istisnodir.
- Individual vaqtinchalik stavkaga D02 chegarasi ham tatbiq etiladi.
- Bir kategoriya uchun bir nechta vaqtinchalik taklifning ustuvorligi PENDING (P10).

## 9. Agreement cancellation

- D10. Oddiy bekor qilish va jiddiy qoidabuzarlik sababli bekor qilish alohida holatlar hisoblanadi.
- Ularning kuchga kirish vaqti, oldindan xabar berish va qolgan muddatga ta’sir tartibi PENDING (P06). Jiddiy qoidabuzarlik mezonlari ham tasdiqlanishi kerak.

## 10. Seller blocking and reactivation

- D08. Sotuvchi bloklangan davr kelishuv muddatiga hisoblanmaydi.
- Blokdan chiqarish va kelishuvni qayta faollashtirish tartibi PENDING (P07).
- Bloklanish pauza bilan bir vaqtda yuz bersa, P09 bo‘yicha qaror talab etiladi.

## 11. Seller-requested agreement pause

- D09. Pauza davri kelishuv muddatiga hisoblanmaydi.
- D11. Sotuvchi kelishuvni pauza qilish uchun so‘rov berishi mumkin. Pauza uchun 90 kunlik limit mavjud.
- Uzaytirish alohida ko‘rib chiqiladi. Uzaytirish so‘rovi va tasdiqlash bosqichlari, takroriy pauzalar hamda 90 kunlik limitni hisoblash tartibi PENDING (P08).
- Administrator 7 kun ichida pauza so‘roviga javob bermasa, so‘rov holati PENDING (P13). Avtomatik tasdiq yoki rad etish belgilanmagan.

## 12. Multiple agreements and category overlap

- D12. Bir kategoriya uchun bir vaqtda faqat bitta faol individual stavka bo‘ladi.
- Bir nechta vaqtinchalik taklif bo‘lgandagi ustuvorlik P10 da ochiq. Mahsulot kategoriyasini buyurtma vaqtida aniqlash PENDING (P12).

## 13. Order commission snapshot and historical immutability

- D07. Buyurtma yaratilgan vaqtdagi komissiya snapshoti keyingi stavka, kategoriya yoki kelishuv o‘zgarishlari bilan qayta yozilmaydi.
- D13. Mavjud ORDER_CHECKOUT_SPEC.md, 14-bo‘limda yakuniy komissiya butun so‘mga pastga yaxlitlanadi, oraliq hisoblarda yaxlitlash qo‘llanmaydi.
- D14. ORDER_CHECKOUT_SPEC.md, 14-bo‘limga ko‘ra, tarixiy ledger yozuvlari o‘zgartirilmaydi yoki o‘chirilmaydi. Qaytarim komissiyasi reversal yozuvi orqali aks ettiriladi.
- Buyurtma yaratilishi va tasdiqlanishi orasidagi aniq snapshot nuqtasi PENDING (P11). Bu ochiq savol snapshotning tarixiy o‘zgarmasligini bekor qilmaydi.

## 14. Audit and traceability

- Stavka konfiguratsiyasi versiya va amal qilish davri bilan yuritilishi, administrator o‘zgarishlari audit qilinishi mavjud Order/Checkout spetsifikatsiyasida qayd etilgan.
- Buyurtma snapshoti va unga tegishli tarix saqlanadi. Auditning aniq texnik shakli ushbu biznes hujjatida tasdiqlanmaydi.

## 15. Pending technical decisions

Quyidagi besh texnik masala ochiq qoldirilgan. Ularga ushbu hujjat bilan yechim belgilanmaydi.

1. P09 — PENDING. Bloklanish va pauza bir vaqtda yuz bersa, muddat hisoblash tartibi.
2. P10 — PENDING. Bir kategoriya uchun bir nechta vaqtinchalik taklif bo‘lsa, ustuvorlik.
3. P11 — PENDING. Buyurtma yaratilishi va tasdiqlanishi orasidagi snapshot vaqtining aniq chegarasi.
4. P12 — PENDING. Buyurtma paytida mahsulot kategoriyasini aniqlash qoidasi.
5. P13 — PENDING. Administrator 7 kun ichida pauza so‘roviga javob bermasa, uning holati.

Boshqa ochiq biznes tafsilotlari

- P01 — PENDING. Kategoriya stavkalari va amal qilish sanalari.
- P02 — PENDING. Qaysi o‘zgarishlar qayta rozilik talab qilishi va xabarnoma tartibi.
- P03 — PENDING. Kelishuv davomiyligi va muddati tugash qoidasi.
- P04 — PENDING. 0% dan boshqa holatlar uchun tasdiqlash vakolatlari.
- P05 — PENDING. Stavka va kategoriya o‘zgarishlarining kuchga kirish tartibi.
- P06 — PENDING. Oddiy va jiddiy qoidabuzarlik sababli bekor qilishning aniq oqibatlari.
- P07 — PENDING. Blokdan chiqarish va qayta faollashtirish tartibi.
- P08 — PENDING. Pauzani uzaytirish bosqichlari va 90 kunlik limitni qo‘llash tafsilotlari.

## 16. Approval record and change history

- Biznes qarori manbasi foydalanuvchining ushbu topshirig‘ida keltirilgan tasdiqlangan qoidalardir.
- Business policy: USER APPROVED
- Technical implementation: NOT APPROVED
- Database changes: NOT AUTHORIZED
- Migration changes: NOT AUTHORIZED
- Implementation status: NOT STARTED

### Change history

- Boshlang‘ich hujjat. Tasdiqlangan biznes qarorlari va ochiq masalalar ajratildi. Tasdiqlanmagan stavka yoki texnik yechim kiritilmadi.
