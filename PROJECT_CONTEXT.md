# eSavdo — PROJECT CONTEXT

**Oxirgi yangilanish:** 2026-12-11

## 1. Loyiha haqida

- Loyiha: eSavdo — O‘zbekiston uchun universal e-commerce platforma.
- Backend: NestJS va TypeScript.
- Database: PostgreSQL; Cart PostgreSQL integration test muhiti PostgreSQL 17’dan foydalanadi; production major/minor versiyasi hali tekshirilmagan va tasdiqlanmagan; ORM: TypeORM.
- Cache va OTP storage: Redis.
- Container: Docker / Docker Compose.
- Arxitektura: Modular Monolith.
- Ish muhiti: Windows 11, VS Code, PowerShell/CMD.
- Backend manzili: C:\Projects\esavdo\backend.
- Server: http://localhost:3000.
- Prisma ishlatilmaydi.

## 2. Muhim ishlab chiqish qoidalari

1. Mavjud arxitektura va ishlayotgan kodni sababsiz o‘zgartirma.
2. TypeORM ishlat; database sxemasi o‘zgarishlarini migration orqali bajargin.
3. TypeScript ES modules va nisbiy importlarda .js kengaytmasi qoidasini saqla.
4. TypeORM synchronize: false holatida qolishi kerak.
5. Parollarni bcrypt orqali hashla.
6. Maxfiy ma’lumot, OTP, parol va JWT tokenlarni log yoki API javoblarida oshkor qilma.
7. Validation va authorization talablarini saqla.
8. OTP terminal logi faqat NODE_ENV=development va SMS_PROVIDER=development bo‘lganda ruxsat etiladi; production’da OTP log qilinmaydi.
9. Vazifaga mos build, lint va test tekshiruvlarini bajar; natija qayta tekshirilmagan bo‘lsa, buni aniq ayt.
10. Katta vazifalarni kichik bosqichlarga ajrat.
11. Yangi biznes modullarini boshlashdan oldin shu hujjatdagi kelishilgan talablar va ochiq masalalarni tekshir.
12. Hali rejalashtirilgan funksiyalarni mavjud yoki bajarilgan deb taqdim qilma.

## 3. Infratuzilma va database

- PostgreSQL va Redis Docker Compose orqali ishga tushirilgan.
- Compose fayli: ../infrastructure/database/docker-compose.yml.
- PostgreSQL ulanishi ConfigService orqali sozlangan.
- TypeORM autoLoadEntities: true va synchronize: false bilan ishlaydi.
- Redis OTP store TTL va atomik operatsiyalar uchun ishlatiladi.
- .env qiymatlarini hujjatga, Git’ga yoki javobga ko‘chirma; maxfiy sozlamalarni ko‘rsatma.

## 4. Hozir mavjud backend modullari

### SellersModule — ariza va o‘z profilini ko‘rish bosqichi

Asosiy fayllar:

- src/modules/sellers/sellers.module.ts
- src/modules/sellers/seller-profile.entity.ts
- src/modules/sellers/seller-profile.entity.spec.ts
- src/modules/sellers/seller-access.guard.ts
- src/modules/sellers/seller-access.guard.spec.ts
- src/modules/sellers/sellers.service.ts
- src/modules/sellers/sellers.controller.ts
- src/modules/sellers/dto/

`SellerProfile` `User` bilan eager bo‘lmagan one-to-one aloqaga ega. Autentifikatsiyadan o‘tgan foydalanuvchi (buyer bo‘lsa ham) JWT `sub` orqali `POST /sellers/profile/apply` bilan ariza yuborishi va `GET /sellers/profile/me` orqali o‘z profilini ko‘rishi mumkin. Ariza seller rolini bermaydi. Rad etilgan ariza qayta topshirilganda shu yozuv yangilanib, joriy review maydonlari tozalanadi; alohida review tarixi hozir saqlanmaydi. `SellerAccessGuard` seller roli bilan birga tasdiqlangan, faol va arxivlanmagan profilni talab qiladi; `ProductsController` seller product/variant/attribute action’larini shu guard bilan himoya qiladi. Admin tasdiqlash/rad etish, bloklash, limit boshqaruvi va approval bilan seller-role berishni atomik bog‘lash hali mavjud emas. Migration holati §5’dagi 2026-11-30 snapshot’iga tegishli.

### UsersModule

Asosiy fayllar:

- src/modules/users/user.entity.ts
- src/modules/users/users.service.ts
- src/modules/users/users.controller.ts
- src/modules/users/users.module.ts
- src/modules/users/dto/

User entity asosiy maydonlari: UUID id, yagona phone, email, fullName, select:false bilan yashirilgan passwordHash, passwordSetupTokenHash va passwordSetupExpiresAt, isActive, createdAt, updatedAt hamda Role bilan many-to-many roles aloqasi.

Yangi foydalanuvchi isActive: false holatida yaratiladi va buyer rolini oladi. Ro‘yxatdan o‘tish endpointi: POST /users/register.

### OtpModule

Asosiy fayllar:

- src/modules/otp/otp.controller.ts
- src/modules/otp/otp.service.ts
- src/modules/otp/otp.module.ts
- src/modules/otp/otp-store.ts
- src/modules/otp/redis-otp.store.ts
- src/modules/otp/sms-provider.ts
- src/modules/otp/development-sms.provider.ts
- src/modules/otp/mock-sms.provider.ts

Endpointlar: POST /otp/send va POST /otp/verify.

OTP qoidalari:

- 6 xonali kod crypto.randomInt() bilan yaratiladi.
- Redis’da OTP ochiq matnda emas, HMAC hash ko‘rinishida saqlanadi.
- TTL 5 daqiqa; qayta yuborish oralig‘i 60 soniya; noto‘g‘ri urinishlar soni ko‘pi bilan 5.
- Redis operatsiyalari atomik Lua scriptlardan foydalanadi.
- SMS_PROVIDER=development faqat NODE_ENV=development bilan ishlaydi va OTP backend terminalida ko‘rinadi.
- mock adapter haqiqiy SMS yubormaydi va OTP’ni log qilmaydi.
- Haqiqiy SMS provayderi hozircha ulanmagan. Production’da development provider va OTP logi taqiqlangan.

Development ishga tushirish uchun PowerShell:

    $env:NODE_ENV = 'development'
    $env:SMS_PROVIDER = 'development'
    npm.cmd run start:dev

### AuthModule

Asosiy fayllar:

- src/modules/auth/auth.service.ts
- src/modules/auth/auth.controller.ts
- src/modules/auth/auth.module.ts
- src/modules/auth/jwt-auth.guard.ts
- src/modules/auth/security.module.ts

Auth oqimi:

- POST /auth/set-password qisqa muddatli, bir martalik setup token orqali parol o‘rnatadi; parol bcrypt bilan hash qilinadi va akkaunt faollashadi.
- POST /auth/login telefon va parol bilan autentifikatsiya qilib JWT access token beradi.
- JWT muddati 1 kun; JWT secret muhit sozlamasidan olinadi.
- JwtAuthGuard Bearer tokenni tekshiradi.
- GET /auth/me token talab qiladi va profil hamda joriy role key’larini qaytaradi.
- OTP tasdiqlash → password setup → login → JWT oqimi E2E’da tekshirilgan.

### Roles va Permissions

Asosiy fayllar:

- src/modules/roles/role.entity.ts
- src/modules/roles/permission.entity.ts
- src/modules/roles/roles.service.ts
- src/modules/roles/roles.controller.ts
- src/modules/roles/roles.guard.ts
- src/modules/roles/permissions.guard.ts
- src/modules/roles/roles.decorator.ts

Boshlang‘ich rollar: buyer, seller, courier, service_provider, advertiser, admin.

- Rollar roles jadvalida, user-role aloqalari user_roles jadvalida saqlanadi.
- Permission’lar permissions jadvalida, role-permission aloqalari role_permissions jadvalida saqlanadi.
- users.roles.manage permission’i admin roliga biriktirilgan.
- Rol berish endpointi POST /roles/users/:userId; rolni olib tashlash DELETE /roles/users/:userId/:roleKey.
- Yangi seller rolini berish uchun SellerProfile arizasi approved bo‘lishi shart. Ariza yuborish rol bermaydi; admin tasdiqlash va shu paytda rol berish endpointi hali ishlab chiqilmagan.
- Har ikkala endpoint JWT, admin roli va users.roles.manage permission’ini talab qiladi.
- RolesGuard va PermissionsGuard so‘rov vaqtida joriy database aloqalarini tekshiradi.
- Oxirgi administrator rolini olib tashlash service’da taqiqlangan.
- Birinchi admin uchun yo‘riqnoma: docs/roles-bootstrap.md.
- Birinchi administrator tayinlangan; maxfiylik uchun uning shaxsiy identifikatorlari bu hujjatda berilmaydi. Unda admin va buyer rollari bor.

## 5. Migrations holati (2026-11-30 dagi tasdiqlangan snapshot)

Foydalanuvchi tasdig‘iga ko‘ra, quyidagi migrations PostgreSQL’da muvaffaqiyatli bajarilgan:

1. CreateUsers1795789822571
2. AddPasswordSetupToken1795789822572
3. AddRolesAndPermissions1795894739297

Seller profile uchun `CreateSellerProfiles1796012769000` migration’i yaratildi, lekin hali ishga tushirilmadi. U eski seller foydalanuvchilar uchun avtomatik profil yaratmaydi.

Roles migration mavjud user qatorlarini o‘chirmaydi va mavjud foydalanuvchilarga buyer rolini biriktiradi.

## 6. Tekshiruvlar va tasdiqlangan holat (2026-11-30 snapshot)

2026-11-30 dagi tekshiruv natijalari:

| Tekshiruv | Oxirgi ma’lum natija |
|---|---|
| npm test | 49 test muvaffaqiyatli |
| npm run test:e2e | 10 test muvaffaqiyatli |
| npm run build | Muvaffaqiyatli |
| npm run lint | Xato va ogohlantirishsiz |

Seller profile migration’i uchun `up`/`down` yo‘llari mock `QueryRunner` bilan unit testda tekshirildi; migration real database’da bajarilmadi.

- Birinchi admin PostgreSQL’da tekshirilgan: faol, admin va buyer rollariga ega.
- JWT bilan GET /auth/me tekshirilgan; joriy rollar to‘g‘ri qaytgan.
- OTP tasdiqlash, parol o‘rnatish va login oqimi muvaffaqiyatli tekshirilgan.
- Tekshiruvlarda haqiqiy SMS yuborilmagan.

## 7. Amalga oshirilmagan ishlar va joriy implementatsiya holati

- SellerProfile ariza yuborish va o‘z profilini ko‘rish endpointlari hamda seller action’lari uchun `SellerAccessGuard` mavjud; admin tasdiqlashi/rad etishi, tasdiq bilan role berishni atomik bog‘lash, bloklash, limit boshqaruvi va audit hali ishlab chiqilmagan.
- Products/Categories, Cart va Inventory/Warehouse asosiy backend yo‘llari mavjud. Phase 1 global lock protocol Cart, Product/Variant, Category/attribute, Product revision/image va Inventory/Warehouse writer’lariga qo‘llangan; aniq fayllar va lock tartibi §8.10 da.
- Checkout, ParentOrder/SellerOrder, payment/refund, reservation, shipment/delivery, returns, seller wallet/payout, shop/reviews va tegishli worker’lar hali implementatsiya qilinmagan.
- To‘liq frontend va admin panel tayyor emas.
- Eskiz yoki PlayMobile haqiqiy SMS adapteri tanlanmagan va ulanmagan.
- Quyidagi biznes talablar rejalashtirilgan; ularni ishlayotgan funksiya deb hisoblama.

## 8. Business modullari — Agreed Requirements (Planned)

**Holati:** Bu bo‘lim biznes talablari va kelajakdagi funksional scope’ni belgilaydi. Products/Categories, Cart va Inventory/Warehouse’ning ayrim yo‘llari implementatsiya qilingan; bu talablarning barchasi bajarilganini anglatmaydi. Checkout/Order/Reservation talablari rejalashtirilgan.

### 8.1 Rollar va ruxsatlar

- Tizimda buyer, seller, courier, service_provider, advertiser va admin rollari bo‘ladi.
- Seller mahsulot joylash huquqi seller akkauntiga bir martalik beriladi; admin bu ruxsatni bekor qila oladi.
- Ommaviy ro‘yxatdan o‘tgan foydalanuvchi o‘ziga admin yoki boshqa yuqori huquqli rol bera olmaydi.
- Admin rollar, permissions va foydalanuvchi huquqlarini boshqaradi.
- Har bir modul va muhim amal uchun alohida permissionlar belgilanadi.
- Seller, courier, ombor xodimi, logistika operatori va admin vakolatlari ajratiladi.
- Masalan, products.create, products.update, orders.accept, orders.reject, shipments.pickup va inventory.adjust kabi amallar uchun tegishli permission tekshiriladi. Admin permissionlarni rollarga biriktiradi; bitta foydalanuvchi bir nechta rolga ega bo‘lishi mumkin.
- Admin, seller, ombor xodimi, courier va logistika operatori uchun boshlang‘ich permission matritsasi belgilanadi; admin keyinchalik permissionlarni o‘zgartira oladi. Backend har bir himoyalangan amal uchun tegishli permissionni tekshiradi.
- Seller profilini tasdiqlash, bloklash va mahsulot/variant limitlarini boshqarish uchun admin permissionlari alohida belgilanadi. Muhim admin amallari uchun audit mexanizmi keyingi alohida bosqichda ishlab chiqiladi.

### 8.2 Seller va mahsulot katalogi

- Seller profili alohida `SellersModule` ichidagi `SellerProfile` entity’sida yuritiladi; u `User` bilan one-to-one bog‘lanadi. `User` umumiy foydalanuvchi hisobi bo‘lib qoladi: login, telefon, parol va umumiy profil ma’lumotlari unda saqlanadi.
- Seller profilida majburiy do‘kon nomi, ixtiyoriy tavsif va aloqa ma’lumotlari saqlanadi. Yuridik rekvizitlar keyingi bosqichga qoldiriladi.
- Autentifikatsiyadan o‘tgan foydalanuvchi seller roliga ega bo‘lmasa ham profil uchun ariza yuborishi mumkin; ariza yuborish seller rolini bermaydi. Admin seller rolini arizani tasdiqlaganda beradi. Approval holatlari pending, approved va rejected; rad etilgan foydalanuvchi qayta ariza bera oladi.
- Seller funksiyalariga kirish uchun seller roli bilan birga tasdiqlangan va faol SellerProfile talab qilinadi. Profil bo‘lmasa yoki tasdiqlanmagan bo‘lsa seller funksiyalaridan foydalanib bo‘lmaydi.
- Rad etilgan ariza qayta topshirilganda shu SellerProfile yozuvi qayta ishlatiladi va `reviewedAt`, `reviewedByUserId` hamda `rejectionReason` tozalanadi. Review tarixini alohida saqlash audit bosqichigacha ko‘zda tutilmagan.
- Eski seller foydalanuvchilari uchun migration avtomatik SellerProfile yaratmaydi.
- Seller bloklanishi `User.isActive` qiymatiga ta’sir qilmaydi; foydalanuvchi buyer sifatida ishlashda davom eta oladi.
- SellerProfile hard delete qilinmaydi; zarur holatda deaktivatsiya yoki arxivlash qo‘llanadi.
- Har bir seller o‘z mahsulotlarini alohida yaratadi va boshqaradi.
- Bir xil mahsulot turli sellerlarda alohida mahsulot yozuvi bo‘lib saqlanadi.
- Keyinchalik umumiy mahsulot katalogiga ulash imkoniyati arxitekturada hisobga olinadi.

### 8.3 Mahsulotni ko‘rib chiqish, tasdiqlash va holatlar

- Mahsulotning moderatsiya holati va sotuv holati alohida yuritiladi.
- Har bir yangi mahsulot admin tasdig‘idan o‘tadi. Faqat tasdiqlangan mahsulot va sotuvga ruxsat berilgan holat xaridorlarga ko‘rinadi va sotiladi.
- Admin mahsulotni rad etsa rejected holatini belgilab, sabab yozishi shart; seller sababni ko‘ra oladi.
- Admin tasdiqlangan mahsulotni keyinchalik sotuvdan olib tashlay oladi.
- Seller mahsulotni vaqtincha inactive holatiga o‘tkazishi va qayta faollashtirishi mumkin.
- Admin mahsulotni suspended holatiga o‘tkaza oladi. Suspend cheklovini faqat admin olib tashlaydi; seller uni o‘zi yecha olmaydi.
- Seller mahsulotni butunlay o‘chirish o‘rniga arxivlaydi. Arxivlangan mahsulot xaridorga ko‘rinmaydi, sotilmaydi va tarixiy ma’lumotlari saqlanadi.
- Seller arxivlangan mahsulotni tiklashi mumkin, agar admin bloklovi yoki boshqa cheklov bo‘lmasa.
- Arxivlangan variant sotilmaydi, tarixi saqlanadi va cheklov bo‘lmasa tiklanishi mumkin. Variantni butunlay o‘chirish o‘rniga arxivlash kerak.

### 8.4 Mahsulotni qayta tekshirish

- Muhim tahrirlar alohida `ProductRevision` entity/jadvalida saqlanadi. Revision eski va yangi ma’lumotlarni ishonchli tiklash va audit qilish imkonini beradi; snapshot yoki diff shakli keyin batafsil loyihalanadi.
- Tasdiqlangan mahsulotning nomi, tavsifi, rasmlari, kategoriyasi yoki xaridorga ko‘rinadigan muhim atributlari o‘zgartirilsa, yangi o‘zgarishlar admin moderatsiyasiga yuboriladi.
- Tekshiruv paytida xaridorlarga oxirgi tasdiqlangan ma’lumotlar ko‘rinishda qoladi. Yangi ma’lumotlar faqat admin tasdiqlagach kuchga kiradi.
- Admin yangi ma’lumotni rad etsa, eski tasdiqlangan ma’lumot saqlanadi va rad etish sababi sellerga ko‘rsatiladi.
- Admin tasdiqlasa, revision’dagi yangi ma’lumotlar asosiy mahsulot ma’lumotlariga qo‘llanadi. Tasdiqlamaguncha xaridorlarga avvalgi tasdiqlangan ma’lumotlar ko‘rsatiladi.
- Narx, zaxira va sellerning ichki kodi o‘zgarishi qayta moderatsiya talab qilmaydi. Sellerning ichki kodi eSavdo SKU’sidan alohida qiymat.

### 8.5 Kategoriyalar va atributlar

- Kategoriyalarni faqat admin boshqaradi; ular parent-child shaklida ichma-ich bo‘ladi.
- Har bir mahsulot bitta asosiy kategoriyaga tegishli.
- Admin har bir kategoriya uchun atributlar va ularning ruxsat etilgan qiymatlarini boshqaradi.
- Yuqori kategoriyadagi atributlar quyi kategoriyalarga meros bo‘ladi.
- Admin bola kategoriyada meros atributlarini override qilishi yoki yashirishi, yangi atribut qo‘shishi mumkin. Ota kategoriya o‘zgarganda, bola kategoriyada override qilinmagan atributlar yangilanadi. Bola kategoriya override’i ota kategoriya yoki boshqa bolalarga ta’sir qilmaydi.
- Atribut turlari matn, son, tanlov ro‘yxati va ha/yo‘q bo‘ladi.
- Atribut majburiy yoki ixtiyoriy, xaridorga ko‘rinadigan yoki yashirin qilib belgilanadi.
- Admin atributni oddiy texnik xususiyat yoki variant atributi sifatida belgilaydi. Masalan, rang va xotira hajmi variant atributi, ekran o‘lchami oddiy texnik xususiyat bo‘lishi mumkin.
- Seller faqat o‘z kategoriyasiga ruxsat etilgan atribut va qiymatlardan foydalanadi; mustaqil atribut yoki qiymat yarata olmaydi. Majburiy atributlar mahsulot moderatsiyaga yuborilganda tekshiriladi.

#### 8.5.1 Kategoriya va atribut tarjimalari — Planned texnik dizayn

- Kategoriya va atributlarning ko‘p tilli ko‘rinadigan maydonlari alohida `CategoryTranslation` va `AttributeTranslation` jadvallarida saqlanadi.
- API locale’ni faqat `Accept-Language` HTTP headeridan oladi; query parametri yoki foydalanuvchi sozlamasi locale tanlash manbasi bo‘lmaydi. Qo‘llab-quvvatlanadigan canonical locale kodlari: `uz-Latn`, `uz-Cyrl`, `ru`, `en`. Headerdagi til taglari case-insensitive solishtirilib, tanlangan locale canonical yozilishida qaytariladi; qo‘llab-quvvatlanmaydigan aliaslar boshqa locale’ga avtomatik xaritalanmaydi.
- Har bir kategoriya uchun ushbu to‘rt locale’ning har birida bittadan `CategoryTranslation` yozuvi, har bir atribut uchun bittadan `AttributeTranslation` yozuvi bo‘lishi shart.
- Tavsiya etilgan ustunlar: `CategoryTranslation` uchun UUID `id`, `category_id`, `locale`, `name`, ixtiyoriy `description`, `created_at`, `updated_at`; `AttributeTranslation` uchun UUID `id`, atribut ta’rifi FK’i, `locale`, `label`, ixtiyoriy `description`/`help_text`, tarjima talab qiladigan tanlov qiymatlari bo‘lsa ularning locale label’lari va timestamps.
- Har bir tarjima jadvalida locale faqat ruxsat etilgan to‘rt qiymatdan bo‘lishi uchun constraint, hamda egasi va locale juftligi uchun unique constraint qo‘yiladi: `(category_id, locale)` va `(attribute_id, locale)`. Locale kodi standart yozilishida, jumladan `uz-Latn` va `uz-Cyrl` registri saqlangan holda yoziladi.
- Har bir yangi kategoriya yoki atribut yaratilganda to‘rtta tarjima bitta database tranzaksiyasida saqlanadi. To‘liq to‘plam borligi application service darajasida tekshiriladi; faqat row-level CHECK bilan to‘rtta yozuv mavjudligini kafolatlab bo‘lmaydi.
- `Accept-Language` headeri yo‘q yoki bo‘sh bo‘lsa, tanlangan locale `uz-Latn` bo‘ladi. API kategoriya va atribut ma’lumotlarini tanlangan locale tarjimasi bilan qaytaradi. Shu tarjima yoki matnli maydon yetishmasa, fallback faqat `uz-Latn` ga o‘tadi; `uz-Cyrl`, `ru` va `en` o‘zaro fallback qilmaydi.
- Header RFC 9110 sintaksisidagi vergul bilan ajratilgan til diapazonlari sifatida parse qilinadi. `q` berilmasa qiymati `1`; ruxsat etilgan `q` qiymati `0`–`1`, ko‘pi bilan uch kasr xonali. `q=0` locale’ni qabul qilinmaydigan qiladi. Locale tanlashda q qiymati kattaroq bo‘lgan mos variant ustun; teng bo‘lsa headerdagi birinchi diapazon tanlanadi.
- Locale matching aniq qo‘llab-quvvatlanadigan kodlar bo‘yicha bajariladi: masalan, `uz` yoki `ru-RU` avtomatik ravishda `uz-Latn`, `uz-Cyrl` yoki `ru` ga aylantirilmaydi. `*` faqat headerda aniq ko‘rsatilmagan qo‘llab-quvvatlanadigan locale’larni qamraydi; wildcard bir nechta locale’ga mos kelsa, server tartibi `uz-Latn`, `uz-Cyrl`, `ru`, `en` qo‘llanadi. Aniq locale diapazoni wildcard’dan ustun; `q=0` bilan aniq chiqarilgan locale wildcard orqali qayta tanlanmaydi.
- Takrorlangan locale diapazonlari canonical kod bo‘yicha birlashtiriladi: eng yuqori `q` saqlanadi, `q` teng bo‘lsa birinchi uchragani saqlanadi. Noto‘g‘ri formatlangan diapazon yoki `q` qiymati `400 Bad Request` bilan rad etiladi; sintaktik jihatdan to‘g‘ri, lekin qo‘llab-quvvatlanmaydigan diapazonlar e’tiborsiz qoldiriladi. Headerda ijobiy `q` bilan mos locale qolmasa, API `406 Not Acceptable` qaytaradi.
- Ushbu muzokara qoidalari HTTP semantikasi va Basic Filtering uchun RFC 9110 hamda RFC 4647 qoidalariga tayanadi.
- Atributning barqaror kaliti, turi, majburiyligi, xaridorga ko‘rinishi va texnik/variant vazifasi tilga bog‘liq emas; faqat ko‘rinadigan nom, izoh/yordam matni va tanlov qiymatlarining label’lari tarjima qilinadi. Tanlovning saqlanadigan qiymati tilga bog‘liq bo‘lmagan barqaror kod bo‘ladi.
- Attribute tarjima jadvalidagi FK yakuniy atribut ta’rifi yozuviga ulanadi. Atribut ta’rifi va kategoriya override’larining aniq entity chegarasi implementatsiyadan oldingi Products texnik rejasida belgilanishi kerak.

### 8.6 Mahsulot ma’lumotlari, rasmlar, variantlar va identifikatorlar

- Mahsulot yozuvida nomi, tavsifi, selleri, asosiy kategoriyasi, holati va zaxira bilan bog‘liq ma’lumotlar saqlanadi.
- Narx har bir variant darajasida alohida saqlanadi.
- manufacturedDate va expiryDate ayrim mahsulotlar uchun ixtiyoriy. Seller va admin ularni ko‘radi, xaridor API javobida ko‘rmaydi. Muddati o‘tgan mahsulot sotilmaydi.
- Har bir mahsulot uchun bitta asosiy rasm bo‘ladi; variant rasmlari qo‘shimcha rasmlar hisoblanadi. Mahsulot va variant rasmlarining jami soni 10 tadan oshmaydi.
- Texnik xususiyatlar ixtiyoriy, xaridorga ko‘rsatilishi mumkin.
- Har bir mahsulot kamida bitta variantga ega. Mahsulot yaratilganda avtomatik `Standart` variant yaratiladi; mahsulot va boshlang‘ich variant bitta database tranzaksiyasida yaratiladi. Seller keyin haqiqiy variantlarni qo‘shishi mumkin. Haqiqiy variantlar yaratilgach, standart variantni arxivlash mumkin; uni hard delete qilish shart emas.
- Variantlar rang, o‘lcham, xotira va boshqa atributlarga ega bo‘lishi mumkin.
- Seller faqat mavjud real variant kombinatsiyalarini yaratadi; barcha mumkin bo‘lgan kombinatsiyalarni avtomatik yaratish shart emas.
- Har bir variantga eSavdo avtomatik yagona va o‘zgarmas SKU beradi.
- Seller o‘z ichki ombor kodi yoki nomini belgilashi va o‘zgartirishi mumkin. Bu eSavdo SKU’sidan alohida qiymat bo‘lib, faqat shu seller va admin uchun ko‘rinadi.
- Seller har bir variantga ishlab chiqaruvchi shtrix-kodini kiritishi mumkin; EAN-13 kabi standartlar qo‘llab-quvvatlanadi.
- eSavdo SKU variantning noyob katalog identifikatoridir.
- Ichki barcode omborda skanerlash uchun eSavdo SKU’dan alohida identifikatordir. Rasmiy ishlab chiqaruvchi barcode ham alohida saqlanadi.
- Ishlab chiqaruvchining rasmiy barcode’i bo‘lmasa, eSavdo variant uchun ichki barcode yaratadi. Ichki barcode noyob va o‘zgarmas bo‘ladi, ombor xodimlari variantni shu kod bilan topa oladi, va u EAN-13 yoki boshqa rasmiy standart sifatida ko‘rsatilmaydi.

### 8.7 Seller limitlari va seller hisobini cheklash

- Sellerning biznes holati, tasdiqlanishi, mahsulot/variant limitlari va sellerga tegishli sozlamalari `SellerProfile` yoki unga bog‘langan jadvallarda yuritiladi; umumiy login va profil `User` entity’sida qoladi.
- Admin seller uchun mahsulotlar soni va variantlar soniga alohida limit belgilaydi. Har bir limit alohida unlimited bo‘lishi mumkin.
- Mahsulotlar va variantlar limitlari alohida son hamda alohida unlimited boolean bilan saqlanadi. Unlimited true bo‘lsa, mos sonli limit hisobga olinmaydi.
- Limit kamaytirilganda mavjud mahsulotlar/variantlar o‘chirilmaydi.
- Limitdan oshgan seller yangi mahsulot yoki variant yarata olmaydi, ammo mavjudlarini tahrirlashi mumkin.
- Mahsulot arxivlanganda mahsulot limitida, variant arxivlanganda variant limitida joy bo‘shaydi; limitlar alohida hisoblanadi.
- Arxivlangan mahsulot tiklanganda mahsulot limiti qayta tekshiriladi.
- Admin seller hisobini vaqtincha bloklay oladi. Bloklangan seller yangi mahsulot joylashtira olmaydi va yangi checkout qila olmaydi.
- Seller bloklanganda uning mahsulotlari xaridorlarga ko‘rinmaydi va sotilmaydi; ombor qoldiqlari, buyurtmalar va tarixiy ma’lumotlar saqlanadi.
- Seller bloklanganda bajarilayotgan buyurtmalari admin ko‘rib chiqishiga yuboriladi; buyurtmalar va tarixiy ma’lumotlar saqlanadi.
- Seller qayta faollashtirilganda faqat bloklanishdan oldin sotuvda bo‘lgan, admin tomonidan suspended qilinmagan va boshqa cheklovga tushmagan mahsulotlari qayta ko‘rinadi.

### 8.8 Ombor, inventar va zaxira

- Arxitektura chegaralari: mavjud `ProductsModule` mahsulot, variant, kategoriya va atributlarni; mavjud `InventoryModule` warehouse CRUD, inventory balance, adjustment, transfer va legacy cutover yo‘llarini boshqaradi. Alohida `WarehousesModule`, ombor xodimlarini biriktirish va Order/Reservation bilan stock integratsiyasi hali yo‘q. Products va Inventory yo‘llaridagi Phase 1 lock tartibi §8.10 da qayd etilgan.
- Seller bir nechta omborga ega bo‘lishi mumkin. Ombor nomi va manzili saqlanadi; mas’ul ombor xodimlari tayinlanishi mumkin.
- Ombor xodimi faqat o‘ziga biriktirilgan omborni boshqaradi.
- Haqiqiy zaxiraning yagona manbasi variant va ombor kesimidagi qoldiqdir. Mahsulotning umumiy zaxirasi shu qoldiqlar yig‘indisidan olinadi.
- Buyurtmaga mos omborni seller qo‘lda tanlashi yoki tizim avtomatik tanlashi mumkin. Avtomatik tanlovda buyurtmadagi barcha variantlarga yetarli zaxirasi bor omborlar ichidan yetkazish manziliga eng yaqini tanlanadi; masofa va zaxira tekshiriladi. Bitta ombor butun buyurtmani bajara olmasa, amaldagi ko‘p shipment qoidalari qo‘llanadi; zaxirani omborlar bo‘yicha bo‘lish va shipmentlarga biriktirish usuli Open Questions’da qoladi.
- Omborlar orasida mahsulot ko‘chirilishi mumkin. Seller tasdig‘i talab qilinadi; ko‘chirish tarixi, manba va qabul qiluvchi ombor, miqdor hamda holat saqlanadi.
- Kirim-chiqim tarixi, inventarizatsiya, kam zaxira ogohlantirishi va yaroqlilik muddatini nazorat qilish ko‘zda tutiladi.
- Buyurtma miqdori kamida 1 dona va mavjud zaxiradan oshmaydi. Hozircha majburiy minimal yoki maksimal buyurtma sozlamasi yo‘q.
- Zaxirasi tugagan variant 3 kungacha Sotuvda yo‘q holatida ko‘rinishi mumkin, keyin xaridor ko‘rinishidan yo‘qoladi.
- Bu muddat global admin sozlamasi bilan belgilanadi; sellerga alohida override berish ham mumkin.
- Zaxira qaytishi bilan variant faqat mahsulot moderatsiyadan o‘tgan, seller faol, mahsulot faol va admin cheklovi yoki bloklovi yo‘q bo‘lsa avtomatik sotuvga qaytadi. Zaxira qaytishi moderatsiya, seller bloklovi yoki admin cheklovini chetlab o‘tmaydi. Zaxira 0 bo‘lsa buyurtma qilib bo‘lmaydi.
- 3 kunlik sotuvda yo‘q muddat oxirgi ombordagi zaxira nolga tushgan vaqtdan boshlanadi. Shu muddatda variant katalogda Sotuvda yo‘q bo‘lib ko‘rinadi; muddat tugagach avtomatik yashiriladi. Admin muddatni global sozlaydi va seller uchun alohida qiymat berishi mumkin.
- Savatdagi miqdor zaxiradan oshmaydi. Zaxira kamayib savat miqdoridan kam bo‘lsa, amaldagi zaxira ko‘rsatiladi va ortiqcha miqdor buyurtmasi bloklanadi.

### 8.9 Narx, chegirma va promo

- Narxlar hozircha faqat UZS (so‘m)da bo‘ladi. Har bir variantning narxi alohida.
- Narx o‘zgarishlari tarixi eski va yangi narx, vaqt hamda o‘zgartirgan foydalanuvchini qayd etadi; sabab ixtiyoriy.
- Narx tarixi seller va admin uchun ko‘rinadi, xaridor uchun emas.
- Seller o‘z mahsulotiga adminning oldindan ruxsatisiz foizli chegirma belgilashi mumkin; xaridorga asl va chegirmali narx ko‘rsatiladi. Admin seller chegirmalarini kuzatishi, cheklashi yoki bekor qilishi mumkin. Admin cheklovi yangi va faol chegirmalarga darhol ta’sir qiladi; cheklovga zid faol chegirmalar ishlamaydi, seller cheklovni o‘zi bekor qila olmaydi. Cheklov va uni qo‘llagan admin audit jurnalida qayd etiladi.
- Admin umumiy aksiyalarni boshqaradi.
- Promo-kod foiz yoki qat’iy summa chegirmasi beradi; amal qilish boshlanishi/tugashi va tegishli mahsulot/kategoriyalar belgilanadi. Admin umumiy foydalanish limitini va har bir mijoz uchun limitni belgilay oladi. Limit tugasa promo-kod ishlamaydi; parallel so‘rovlarda limit oshib ketmasligi ta’minlanadi.
- Seller chegirmasi va promo-kod birga ishlashi mumkin: avval mahsulot chegirmasi, keyin promo-kod qo‘llanadi.
- Buyurtma yaratilgan paytdagi narx snapshot sifatida saqlanadi. Refundda chegirmalar tegishli mahsulot summalariga mutanosib hisoblanadi.
- Komissiya stavkasi checkout vaqtida snapshot qilinadi. Commission base va refund reversal formulasi tasdiqlanmaguncha `TBD`; tegishli hisob-kitob/payout funksiyalari o‘chiq turadi. Yakuniy floor va oraliq yaxlitlash qoidalari [`ORDER_CHECKOUT_SPEC.md`](ORDER_CHECKOUT_SPEC.md) bilan belgilanadi.

### 8.10 Savat va checkout

**Normativ Order/Checkout texnik qarorlari:** batafsil entity, lifecycle, idempotency, inventory reservation va API kontrakti [`ORDER_CHECKOUT_SPEC.md`](ORDER_CHECKOUT_SPEC.md) da yuritiladi. Bu planned section’dagi eski Order/Checkout bandlari bilan farq bo‘lsa, tasdiqlangan yangi qarorlar quyidagicha: commission rate checkout vaqtida snapshot qilinadi; ParentOrder uchun bitta to‘liq payment majburiyati bor (split/partial capture yig‘ish v1 scope’ida yo‘q); seller’ning dastlabki javob muddati 30 minut. Bu qoidalar qayta ochilmaydi. Spec’dagi `TBD`lar tasdiqlangan qaror emas.

**Normativ global lock order:** Idempotency → Cart → CartItems → existing ParentOrder/payment/refund aggregates → SellerProfile → SellerOrder/OrderItem child aggregates if applicable → Warehouse → Category → Product → Product child/Variant → InventoryBalance → Reservation → Ledger/Outbox. Har class ichida ID’lar dedupe qilinib ascending tartibda lock qilinadi; ishlatilmaydigan class skip qilinadi, orqaga qaytilmaydi. Category Product’dan oldin olinadi, chunki Product FK validation implicit Category key-share lock olishi mumkin. FK, unique-index, trigger va cascade lock effects’lari ham lock graph’ga kiradi.

**Phase 1 source holati:** Cart writer’lari Cart → CartItem → SellerProfile → Category ancestor → Product → Variant tartibida; Product/Catalog writer’lari SellerProfile → Category ancestor → Product → child tartibida; Inventory balance writer’lari idempotency claim → Warehouse (multi-row sort bilan) → Category ancestor → Product → Variant → InventoryBalance → Movement tartibida ishlaydi. `migrateLegacyStock()` deterministic opening idempotency key’larini birinchi oladi, keyin SellerProfile → Warehouse → sorted Category/Product/Variant/Balance yo‘lidan boradi. Category ancestor helper reparent race’ni qayta tekshiradi; category attribute yozuvlari va Product attribute validation bir Category lock class’da serializatsiya qilinadi.

Phase 1 fayllari: `src/modules/cart/cart.service.ts`, `src/modules/inventory/inventory.service.ts`, `src/products/products.service.ts`, `src/products/product-revisions.service.ts`, `src/products/product-images.service.ts`, `src/products/product-attribute-values.service.ts`, `src/products/categories/categories.service.ts`, `src/products/categories/category-attributes.service.ts`, `src/products/categories/category-locking.ts`; PostgreSQL test coverage/setup `test/cart.pg-integration-spec.ts` va `test/cart-test-data-source.ts` da. To‘liq normativ algoritm [`ORDER_CHECKOUT_SPEC.md`](ORDER_CHECKOUT_SPEC.md) §6.3/§22.2’da. Checkout/Reservation/order writer’lari hali yo‘q; PostgreSQL integration runtime tasdig‘i Docker mavjud muhitda bajarilishi kerak.

**Lock protocol auditi va implementatsiya rejasi:** [`LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md`](LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md) pre-Phase 1 source auditini va keyingi implementation holati addendum’ini ajratadi. Cart/Product deadlock cycle pre-Phase 1 source’da tasdiqlangan, Phase 1’da lock order bilan uzilgan; real PostgreSQL tasdig‘i alohida test gate bo‘lib qoladi.

- Savat narx yoki zaxirani band qilmaydi.
- Checkout vaqtida narx va zaxira qayta tekshiriladi.
- Savatda narx o‘zgarsa, yangi narx va Mahsulot narxi o‘zgardi xabari ko‘rsatiladi; mijoz davom etsa buyurtma yangi narxda tuziladi.
- Seller mahsulotni inactive qilsa, u savatda qolishi mumkin, ammo checkout bloklanadi.
- Savat bir nechta qurilma o‘rtasida sinxronlanadi.
- Bir mijoz bir savatda bir nechta seller mahsulotini qo‘sha oladi.

### 8.11 Buyurtmalar va bir nechta seller

- Checkout’da har bir seller uchun alohida child order yaratiladi; mijoz umumiy parent/common order ko‘radi.
- Har bir seller faqat o‘z child orderini boshqaradi. Parent Order holati child orderlardan avtomatik agregatsiya qilinadi. Buyurtma qisman bajarilsa, bu alohida Qisman bajarildi holatida aks ettiriladi.
- Mijoz har bir seller buyurtmasining holatini alohida ko‘radi.
- Yetkazib berish haqi seller buyurtmasi/shipment bo‘yicha alohida hisoblanadi; mijoz umumiy summa va tafsilotni ko‘radi.
- Bir seller va bitta ombordagi tayyor mahsulotlar bitta shipment bo‘lishi mumkin.
- Bir sellerning turli omborlardagi mahsulotlari alohida shipment bo‘ladi; ularni omborlararo ko‘chirish bilan birlashtirilmaydi.
- Turli sellerlarning buyurtmalari va shipmentlari alohida bo‘ladi.
- Bitta kuryer bir yo‘nalishda bir nechta shipmentni olib ketishi mumkin. Har shipment alohida kuzatiladi; bir shipment muvaffaqiyatsizligi muvaffaqiyatli yetkazilgan boshqalar holatini bekor qilmaydi.
- Buyurtma yaratilganda tanlangan ombordagi zaxira 15 daqiqaga vaqtincha band qilinadi. Mijoz shu buyurtma yaratilgach to‘lov qiladi.
- To‘lov muvaffaqiyatli bo‘lsa, vaqtinchalik bandlov buyurtmaga biriktiriladi. To‘lov 15 daqiqada bo‘lmasa, buyurtma bekor qilinadi va zaxira bo‘shatiladi. To‘lov provayderi nosozligi muddatni uzaytirmaydi.
- Bekor qilingan buyurtmadan keyin provider’dan muvaffaqiyatli to‘lov webhook’i kelsa, buyurtma bekor holatida qoladi, zaxira qayta band qilinmaydi va pul mijozga avtomatik qaytariladi. Tranzaksiya/refund tarixi saqlanadi; takroriy webhook ikki marta refund qilmaydi.
- Seller to‘lovdan keyin o‘z child orderini qabul qiladi yoki rad etadi. Rad etsa faqat shu sellerning child orderi bekor qilinadi; tegishli qism uchun refund bitta dastlabki muvaffaqiyatli ParentOrder payment source’iga yuboriladi va zaxira bo‘shatiladi; boshqa seller orderlari davom etadi. Rad etish sababi majburiy va mijozga ko‘rinadi.
- To‘lov muvaffaqiyatsiz bo‘lsa, 15 daqiqalik muddat ichida qayta urinish mumkin.
- Mijoz ParentOrder uchun bitta to‘liq payment obligation’ni qoplaydi; split tender yoki bir nechta partial capture’ni yig‘ish v1’da yo‘q. Bir vaqtda bittadan ortiq active provider attempt bo‘lmaydi; failed/definitively expired attempt’dan keyin retry mumkin, unknown/timeout esa provider reconciliation tugamaguncha yangi charge’ni bloklaydi.
- Provider tasdiqlagan summa ParentOrder grand total’iga aynan teng bo‘lganda order paid bo‘ladi. Tasodifiy partial capture order’ni paid qilmaydi; reconciliation/refund’ga o‘tadi. Payment attempt va provider transaction alohida qayd qilinadi; ichki allocation seller’lar bo‘yicha bajariladi.
- 15 daqiqa tugaganda payment_pending order bekor qilinadi, zaxira bo‘shatiladi; kechikkan success orderni qayta ochmaydi va idempotent refund/reconciliation’ga o‘tadi.
- To‘lov, refund va tranzaksiya tarixi saqlanadi; takroriy to‘lov/refund idempotency bilan cheklanadi.
- To‘lov to‘liq muvaffaqiyatli bo‘lgach, O‘zbekiston qonunchiligi va fiskal provayder talablari asosida mahsulot, chegirma, yetkazib berish, soliq va refund ma’lumotlarini qamrab oluvchi bitta umumiy fiskal chek chiqariladi. Chek raqami, fiskal belgilar, holati va provayder javobi saqlanadi. Qisman refundda tegishli fiskal qaytarish yoki tuzatish hujjati rasmiylashtiriladi; integratsiya xatosida qayta urinish va admin ogohlantirishi bo‘ladi. Soliq stavkalari yoki qonuniy talablar taxmin bilan kiritilmaydi.

### 8.12 Sellerning buyurtmaga javobi va tayyorlash

- Seller buyurtmani qabul qilishi yoki rad etishi mumkin. Rad etsa, sabab majburiy; sabab mijozga ko‘rinadi va tarixda saqlanadi.
- Qabul qilingandan keyin seller buyurtmani bekor qilishi mumkin, bunda sabab majburiy.
- Seller qabul qilgandan keyin mijoz buyurtmani yoki bir qismini seller tasdig‘isiz bekor qila oladi. Sellerga darhol xabar beriladi; admin tasdig‘i kerak emas, lekin tarixni ko‘ra oladi.
- Seller mijozning bekor qilish so‘rovini rad etsa, sabab ixtiyoriy. Qo‘llaniladigan so‘rovli holatda seller javob berishidan oldin mijoz so‘rovni qaytarib olishi mumkin.
- Seller javob bermasa, admin javob muddatini sozlaydi; muddat o‘tganda javob kechikayotgani qayd qilinadi, admin ogohlantiriladi va mijozga eslatma yuboriladi.
- Mijoz seller javob muddati tugagach qo‘shimcha kutishni tanlashi mumkin. Kutish muddati va sozlamalarini admin boshqaradi; bu post-payment muddat dastlabki 15 daqiqalik to‘lov muddatidan alohida.
- Seller javob berish muddati va mijoz tanlagan qo‘shimcha kutish muddati tugasa, tegishli buyurtma avtomatik bekor qilinadi, muvaffaqiyatli to‘lovlar dastlabki manbalariga qaytariladi va zaxira bo‘shatiladi.
- Mijoz kutishni tanlamasa, buyurtmani bekor qilishi mumkin. Admin mijoz o‘rniga avtomatik tasdiqlash yoki kutish tanlovini bermaydi.
- Seller tayyorlash uchun standart 24 soatga ega; admin standartni o‘zgartirishi mumkin.
- Seller tayyorlash muddatini mustaqil uzaytirishi mumkin; sabab va yangi muddat tarixda saqlanib, admin ko‘radi. Bunda mijozga alohida bildirishnoma yuborilmaydi.
- Seller tayyorlay olmasa buyurtmani bekor qila oladi; harakat tarixi saqlanadi.
- Seller mahsulotni Tayyor deb belgilagach, kuryer tayinlanadi.

### 8.13 Buyurtma miqdorini o‘zgartirish

- Seller buyurtmani qabul qilishidan oldin mijoz miqdorni mustaqil o‘zgartira oladi.
- Seller qabul qilgandan keyin miqdor o‘zgarishi seller tasdig‘ini talab qiladi.
- Seller javob bermasa eski miqdor qoladi; avtomatik tasdiq yo‘q.
- Mijoz seller javob berishidan oldin o‘zgartirish so‘rovini qaytarishi mumkin.
- Seller rad etsa, sabab kiritish ixtiyoriy.
- Miqdorni oshirishda qo‘shimcha zaxira vaqtincha band qilinadi; tasdiqlansa buyurtmaga biriktiriladi, rad etilsa yoki so‘rov qaytarilsa darhol bo‘shatiladi.
- Zaxira yetarli bo‘lmasa miqdorni oshirishga ruxsat berilmaydi.

### 8.14 Bekor qilish, zaxira va refund

- Mijoz seller qabul qilganidan keyin ham to‘liq yoki qisman bekor qila oladi.
- Bekor qilingan miqdor ombor zaxirasiga qaytariladi; to‘langan bo‘lsa tegishli summa refund qilinadi.
- Qisman bekor qilishda bekor qilingan mahsulot summasi va unga tegishli chegirma qayta hisoblanadi. Yetkazish haqi alohida qoidalar asosida hisoblanadi.
- Kuryer mahsulotni olib ketmagan bo‘lsa mijoz bekor qilganda yetkazib berish haqi qaytariladi. Kuryer olib ketgandan keyin mijoz o‘z xohishi bilan bekor qilsa yoki qaytarsa, yetkazib berish haqi qaytarilmaydi.
- Seller bekor qilsa mijozga mahsulot puli va yetkazib berish haqi to‘liq qaytariladi.
- Yetkazib berish haqi (mijozga jo‘natish haqi) seller aybi bilan qaytarilganda to‘liq qaytariladi; kuryer aybi sabab mahsulot yetkazilmasa ham to‘liq qaytariladi. Kuryer mahsulotni olib ketgandan keyingi qaytarish transporti xarajatini aybdor tomon to‘laydi: mijoz o‘z xohishiga ko‘ra qaytarsa mijoz, seller aybi bo‘lsa seller, kuryer aybi bo‘lsa mas’ul logistika tomoni. Nizo yoki ayb noaniq bo‘lsa admin dalillar asosida qaror qiladi; sabab va xarajat saqlanadi.
- Kuryer olib ketgandan keyingi bekor qilishda mahsulot sellerga qaytariladi.
- Seller mijoz bekor qilgani haqida darhol xabardor qilinadi; bekor qilish tarixi saqlanadi.
- Refund dastlabki to‘lov manbalariga mutanosib taqsimlanib qaytariladi. Jarayonni platforma boshqaradi; seller mijozga to‘g‘ridan-to‘g‘ri pul qaytarmaydi.
- Refund holatlari: Kutilmoqda, Jarayonda, Qaytarildi, Xatolik. Tizim refundni avtomatik bajarishga urinadi; xato bo‘lsa admin ogohlantiriladi va qayta ishga tushirishi mumkin.
- Tashqi tizimda refund bajarilganda admin uni qo‘lda qaytarildi deb belgilashi mumkin; tranzaksiya raqami yoki tasdiqlovchi hujjat va izoh majburiy.
- Har bir refund urinishi, natijasi va provayder javobi saqlanadi. Takroriy refundni idempotency bilan oldi olinadi.

### 8.15 Yetkazib berish va kuryer

- Tizim mos kuryerlarni aniqlaydi; admin yoki logistika operatori kuryerni tanlaydi.
- Kuryer topshiriqni qabul qilishi yoki rad etishi mumkin; rad etilsa boshqa kuryerga taklif qilinadi.
- Kuryer qabul qilgach, mahsulotni sellerdan 2 soat ichida olib ketadi; admin muddatni sozlashi mumkin.
- Har bir shipment alohida yetkazib berish holatiga ega. QR orqali olib ketish tasdig‘i har bir shipment uchun alohida; tasdiqlanganda tegishli shipment Yetkazilmoqda bo‘ladi va mijoz hamda seller xabardor qilinadi.
- Kuryer topilmasa qidiruv davom etadi va logistika operatoriga xabar beriladi. Kechikish bo‘lsa mijozga taxminiy kechikish ko‘rsatiladi.
- Kuryer ilova ichidan mijozga qo‘ng‘iroq qila oladi; mijoz kuryer joylashuvini xaritada ko‘ra oladi.
- Kuryer jadval, xizmat hududi va topshiriqlarini boshqaradi; yetkazib berish haqini topshiriqni qabul qilishdan oldin ko‘radi.
- Yetkazish standard/express turini mijoz tanlamaydi.
- Admin belgilagan yetkazish tarifi asosiy qoida. Seller faqat admin belgilagan hududlar va tariflar doirasida yetkazish shartlarini tanlaydi.
- Yetkazib berish narxi masofa, vazn va shahar/hududga bog‘liq. Admin hudud, zona va tariflarni hamda ayrim hududlar uchun bepul yetkazishni boshqaradi.
- Buyurtmadan oldin taxminiy yetkazish vaqti ko‘rsatiladi; shipmentlar turli vaqtda yetkazilishi mumkin.
- Yetkazib berishni tasdiqlash kodi SMS, ilova ichidagi bildirishnoma, ulangan bo‘lsa Telegram yoki integratsiya mavjud bo‘lsa WhatsApp orqali olinishi mumkin.
- OTP orqali topshirish tasdig‘i har bir shipment uchun alohida olinadi. Kod to‘g‘ri tekshirilganda tegishli shipment Yetkazib berildi bo‘ladi; boshqa shipment holati unga ta’sir qilmaydi.
- Shipment OTP’i 6 xonali bo‘ladi va 5 daqiqa amal qiladi. 5 marta noto‘g‘ri urinishdan keyin shipmentni tasdiqlash vaqtinchalik bloklanadi. Kodlar hash ko‘rinishida saqlanadi va loglarda oshkor qilinmaydi. Bloklash va rate limit mexanizmlari xavfsiz bo‘lishi kerak.
- Seller child orderining umumiy yetkazish holati uning shipmentlari holatlaridan shakllanadi. Mijoz shipmentlarni alohida kuzatadi.
- Mijoz kod ololmasa yoki telefoni bo‘lmasa, kuryer muammoni qayd qiladi. Admin/logistika operatori sabab va tarix bilan muqobil topshirishni tasdiqlashi mumkin.
- Mijoz OTP bilan tasdiqlamasa holat Tasdiqlanmadi bo‘lib muddatsiz qoladi; avtomatik Yetkazib berildi bo‘lmaydi va sellerga pul chiqarilmaydi. Admin nizoni tekshirishi mumkin, ammo mijoz o‘rniga avtomatik tasdiqlamaydi.

### 8.16 Qaytarish

- Qaytarish qoidalari va muddatlari admin sozlamalari bilan boshqariladi, lekin amaldagi O‘zbekiston qonunchiligiga zid bo‘lmasligi kerak. Qonuniy istisnolar va talablar haqida taxmin kiritilmaydi; aniqlashtirilishi kerak bo‘lganlari Open Questions’da qoladi.
- Admin kategoriya bo‘yicha qaytarish huquqini belgilaydi va mahsulotga alohida override qo‘ya oladi.
- Admin har bir kategoriya uchun qaytarish muddatini belgilaydi. Zarur bo‘lsa, mahsulot uchun maxsus muddat beradi; u kategoriya muddatidan ustun.
- Muddat mahsulot mijozga haqiqatda yetkazilgan kundan boshlanadi.
- Mijoz sababni ro‘yxatdan tanlaydi, izoh va rasm qo‘sha oladi.
- Seller birinchi ko‘rib chiqadi. Qabul qilsa jarayon boshlanadi; rad etsa mijoz adminga shikoyat qilishi mumkin va yakuniy qarorni admin beradi.
- Seller javobining standarti 24 soat; admin o‘zgartira oladi. Javob bo‘lmasa avtomatik tasdiq yo‘q, admin ogohlantiriladi va ishni ko‘rib chiqadi.
- Majburiy kuryer shart emas; mijoz sellerga olib borishi yoki kelishilgan boshqa usuldan foydalanishi mumkin.
- Mijoz va seller topshirishni alohida tasdiqlaydi. Mijoz topshirdim desa-yu seller tasdiqlamasa, nizo qayd etiladi; tomonlar rasm/izoh qo‘shadi va admin hal qiladi.
- Seller qabul qilgach 24 soatda tekshiradi; admin muddatni o‘zgartirishi mumkin. Kechiksa eslatma, Tekshiruv kechikdi holati va admin aralashuvi bo‘ladi.
- Seller tekshiruvdan so‘ng yaroqli mahsulotni omborga qaytaradi.
- Qisman qaytarishda yetkazib berish haqi avtomatik qaytarilmaydi. Seller aybi bilan qaytarilsa yetkazish haqi to‘liq qaytariladi; kuryer aybi bilan yetkazilmagan bo‘lsa ham to‘liq qaytariladi. Mijoz o‘z xohishi bilan qaytarsa yetkazish haqi qaytarilmaydi; nizo bo‘lsa admin dalillar asosida qaror qiladi.
- Refund seller mahsulotni qabul qilib, tekshiruv natijasini qayd qilgandan keyin boshlanadi.
- Mahsulot shikastlangan bo‘lsa seller rasm va tushuntirish beradi; admin to‘liq, qisman yoki rad etilgan refundni hal qiladi.

### 8.17 Seller balansi, komissiya va payout

Komissiya stavkasi checkout final transaction vaqtida snapshot qilinadi; seller qabul qilishi eski order stavkasini o‘zgartirmaydi. To‘liq formula va boshqa tasdiqlangan Order/Checkout qoidalari [`ORDER_CHECKOUT_SPEC.md`](ORDER_CHECKOUT_SPEC.md) da.

- Seller balansi mijoz tasdig‘ini kutayotgan buyurtmalarni, ishlatish mumkin bo‘lgan balansni, tasdiqlangan siyosat bo‘yicha komissiya komponentlarini, refundlar va yechib olishlarni alohida ko‘rsatadi. Commission base va delivery fee qoidalari tasdiqlanmaguncha tegishli komponentlar o‘chiq turadi.
- Sellerga pul mijoz olganini tasdiqlagandan keyin chiqariladi. Mijoz tasdiqlamasa avtomatik payout qilinmaydi; admin nizoni ko‘rib chiqishi mumkin.
- Komissiya stavkasi checkout paytida muzlatiladi. Yakuniy komissiya refund natijasini hisobga oladi; commission base, delivery fee’ga commission va refund reverse formulasi tasdiqlanmaguncha `TBD`.
- Admin seller bo‘yicha alohida, jumladan vaqtinchalik maxsus komissiya stavkasini belgilashi mumkin.
- Seller bank kartasi yoki hisob raqamiga pul yechishi mumkin; oldin shaxsi va bank ma’lumotlari tekshiriladi.
- Seller pul yechish so‘rovini o‘zi bekor qila olmaydi; payout va yechish tarixi saqlanadi.

### 8.18 Shop va seller kabineti

Seller kabinetida quyidagilarni boshqarish rejalashtirilgan:

- Do‘kon nomi, logo va tavsifi.
- Do‘konni vaqtincha yopish/ochish; yopiq paytda mahsulotlarni yashirish.
- Ommaviy narx o‘zgartirish va Excel orqali zaxira yuklash.
- Buyurtmalarni filtrlash va savdo statistikasi.
- Mijoz savollari va shikoyatlari.

### 8.19 Xaridor imkoniyatlari

- Bir nechta yetkazib berish manzilini saqlash va Uy/Ish kabi nomlash.
- Buyurtmani xaritada kuzatish.
- Sevimlilar, mahsulot taqqoslash, sellerga savol, buyurtma tarixi va qayta buyurtma.
- Nom, narx, kategoriya va seller bo‘yicha qidirish; narx, reyting, yangilik va mashhurlik bo‘yicha saralash.
- Zaxira qaytganda xabar olish uchun obuna.
- Seller bilan buyurtmaga oid chat.
- Mahsulot to‘plamlari/bundles sotilishi mumkin.

### 8.20 Bildirishnomalar

- Ilova ichidagi bildirishnomalar va Telegram bildirishnomalari qo‘llab-quvvatlanadi.
- Umumiy bildirishnoma SMS yuborilmaydi. Yetkazib berishni tasdiqlash OTP’i uchun SMS alohida kanal bo‘lishi mumkin.
- WhatsApp faqat tegishli integratsiya mavjud bo‘lsa ishlatiladi.
- Seller yangi buyurtma, mijoz savoli va shikoyati haqida xabardor qilinadi; admin muhim hodisalar haqida xabardor qilinadi.
- Foydalanuvchi bildirishnoma sozlamalarini boshqaradi.

### 8.21 Promo, reklama va ishonch

- Promo-kod qoidalari 8.9-bo‘limda belgilangan.
- Pullik reklama va advertiser kabineti rejalashtiriladi.
- Faqat mahsulotni sotib olib qabul qilgan mijoz sharh yozishi mumkin.
- Sharhga rasm/video qo‘shish mumkin; seller javob bera oladi.
- Admin soxta yoki haqoratli sharhni yashira oladi.
- Mijoz mahsulot yoki seller haqida shikoyat yuboradi; admin ko‘rib chiqadi.
- Bir mijoz bir mahsulot uchun bitta faol sharhga ega bo‘ladi va keyinchalik tahrirlay oladi.

### 8.22 Foydalanuvchi va sessiya xavfsizligi

- Telefon raqamini almashtirish OTP bilan tasdiqlanadi.
- Har bir qurilma uchun alohida sessiya yuritiladi va bir nechta qurilmadan bir vaqtda foydalanish mumkin. Bitta qurilmadan chiqish boshqa sessiyalarga ta’sir qilmaydi; barcha qurilmalardan chiqish barcha sessiyalarni bekor qiladi. Bekor qilingan sessiya tokenlari qayta ishlatilmaydi. Sessiya yaratilishi va bekor qilinishi audit jurnalida qayd etiladi.
- Admin foydalanuvchini vaqtincha bloklay oladi; sabab va muddat ko‘rsatiladi.
- Shubhali login urinishlari haqida ogohlantirish bo‘ladi.
- Adminning muhim amallari audit jurnaliga yoziladi. Bunga mahsulotni suspend qilish, seller bloklash, permission yoki chegirma cheklovini o‘zgartirish, refund va boshqa muhim boshqaruv amallari kiradi.
- Auditda amalni bajargan foydalanuvchi, sana-vaqt, o‘zgartirilgan obyekt, eski va yangi qiymatlar, sabab hamda natija (muvaffaqiyat/xatolik) saqlanadi.
- Audit yozuvlari muddatsiz saqlanadi. Oddiy foydalanuvchi, seller va admin yozuvlarni o‘zgartira yoki o‘chira olmaydi. Hajm oshganda arxivlash mumkin, ammo yozuvlar yo‘qolmasligi kerak.

### 8.23 Avtomatik jarayonlar va tashqi integratsiyalar

- To‘lov muddati va zaxirani bo‘shatish, mahsulotni uch kundan keyin yashirish, seller javob/qo‘shimcha kutish muddatlari, tekshiruv muddatlari, eslatmalar, promo limitini parallel tekshirish va boshqa avtomatik jarayonlar uchun queue, scheduler, retry va transactional outbox kabi mexanizmlar rejalashtiriladi.
- Takroriy vazifalar, webhooklar va qayta urinishlar buyurtma, to‘lov, refund yoki promo limitini takroran qo‘llamasligi uchun amallar idempotent va ishonchli qayta ishlanadigan bo‘lishi shart.
- Tashqi xizmatlar alohida adapter/modullar orqali ulanadi; asosiy biznes modullari muayyan provayderga qattiq bog‘lanmaydi. Telegram bildirishnomalari/xabarlari, media storage (rasm/video), xarita/geolokatsiya (manzil, masofa, kuryer kuzatuvi), fiskal provayder va Click, Payme kabi to‘lov provayderlari rejalashtiriladi.
- Provayderni almashtirish mumkin bo‘lishi, maxfiy kalitlar kodga yozilmay xavfsiz konfiguratsiyada saqlanishi kerak. Aniq provayderlar va queue/scheduler texnologiyalari tegishli implementatsiyadan oldingi texnik bosqichda tanlanadi.
- Tashqi xizmatlar ishlamay qolishi va xatolarni qayta ishlash tartibi hujjatlashtiriladi.

### 8.24 Kengaytirish talabi

Kelajakda qo‘shimcha talablar qo‘shilishi mumkin. Yangi dizayn mavjud arxitektura va ishlayotgan funksiyalarni buzmasligi kerak.

## 9. Open Questions / Aniqlashtirilmagan masalalar

Quyidagi masalalar hozircha yakuniy qaror qilinmagan. Ularni o‘zicha belgilab, kelishilgan talabga aylantirma.

1. **Bir omborda to‘liq zaxira bo‘lmaganda ko‘p shipmentga taqsimlash:** eng yaqin ombor qoidasi bor, lekin kerakli variantlar zaxirasini bir nechta ombor orasida qanday taqsimlash aniq belgilanmagan.
2. **Ichki barcode formati:** identifikator noyob va o‘zgarmas bo‘ladi hamda rasmiy EAN-13 deb ko‘rsatilmaydi; ammo uning aniq formati tanlanmagan.
3. **Tashqi xizmatlarning aniq provayderlari va kontraktlari:** Click/Payme bilan bir qatorda fiskal provayder, SMS, Telegram, WhatsApp, media storage va xarita xizmatlarining tanlovi, API shartlari hamda uzilish siyosati aniqlanmagan.
4. **Parent Order holatlarining barcha aralash kombinatsiyalari:** avtomatik agregatsiya va qisman bajarilish holati belgilangan, lekin ayrim holatlar (masalan, bir child refundda, boshqasi bekor yoki hali yetkazilmagan) orasidagi ustuvorlik va yakuniy statuslar jadvali aniq emas.
5. **Mijoz yetkazishni tasdiqlamaganidagi admin ko‘rigi:** sellerga pul chiqarilmasligi va avtomatik tasdiq bo‘lmasligi belgilangan, ammo adminning nizoni ko‘rib chiqish vakolati va holatni yopish tartibi aniqlanmagan.
6. **Seller bloklangandagi mavjud buyurtmalar:** buyurtmalar saqlanadi va zarur bo‘lsa admin ko‘rigiga yuboriladi; admin ko‘rigidagi aniq amallar va seller qayta faollashguncha bajarish tartibi belgilanmagan.
7. **Rol-permission matritsasining aniq taqsimoti:** rollar va permission tekshiruvi talabi belgilangan, lekin har bir amal permissionini qaysi rollarga berish ro‘yxati ko‘rsatilmagan.
8. **Qaytarishning huquqiy shartlari va istisnolari** amaldagi iste’molchi huquqlari bo‘yicha tekshirilib tasdiqlanishi kerak; qonuniy istisnolar taxmin qilinmaydi.
9. **Yetkazish haqi va ayb bo‘yicha nizoda ishlatiladigan dalillar mezoni**, shuningdek aralash ayb holatidagi hisoblash tartibi belgilanmagan.
10. **Refundni to‘lov manbalariga mutanosib taqsimlashda** yaxlitlash, provayder cheklovlari va muvaffaqiyatsiz qismni qayta ishlash tartibi belgilanmagan. Komissiyaning yakuniy floor yaxlitlashi esa kelishilgan.
11. **Shipment OTP bloklash va rate limit parametrlari:** vaqtinchalik bloklash davomiyligi va rate limitning qo‘llanish chegaralari belgilanmagan.
12. **Kechikkan to‘lov va fiskal hujjat:** bekor qilingan order uchun kechikib to‘langan va darhol refund qilingan pul holatida fiskal chek/tuzatish hujjatlari ketma-ketligi aniqlanmagan.
13. **Soliq va fiskal provayder talablarining aniq qo‘llanishi:** qonunchilik va provayder qoidalari bo‘yicha tegishli maydonlar/hisoblash aniqlanishi kerak; soliq stavkalari taxmin qilinmaydi.
14. **Token/session revocation mexanizmining texnik tanlovi** hali belgilanmagan.
15. **Queue/scheduler mexanizmining aniq texnologiyasi** implementatsiyadan oldin tanlanadi; retry va transactional outbox mexanizmlari talab qilingan.
16. **Rejalashtirilgan modullar uchun yakuniy API kontraktlari, database sxemasi va migration dizayni** hali loyihalanmagan.
17. **Seller javob bermaganda qo‘shimcha kutish:** qamrov tasdiqlangan — successful payment’dan 30 minut keyin faqat javob bermagan seller’ning SellerOrder’i bekor qilinadi, reservation’i release qilinadi va shu child bo‘yicha refund boshlanadi; boshqa SellerOrder’lar davom etadi. Buyer overdue bo‘lgach qo‘shimcha kutishni tanlashi mumkin; uning ruxsat etilgan davomiyligi admin config’dan olinadi.
18. **Mijozning tanlovi bo‘lmasa:** qo‘shimcha kutish faqat buyer uni explicit tanlaganda boshlanadi. Tanlov bo‘lmasa, dastlabki 30 minutlik deadline’dagi seller-only cancellation/refund qoidasi ishlaydi. Boshqa cancellation request’lari uchun ochiq siyosat masalalari alohida qoladi.

## 10. Keyingi bosqich

Keyingi Order yo‘nalishidagi ish — Checkout/ParentOrder/SellerOrder/Reservation dizaynini mavjud Products, Cart va Inventory writer’lari bilan integratsiya qilish, ochiq business/vendor/legal masalalarni yopish va har bir phase’ni migration hamda real PostgreSQL testlari bilan tasdiqlash. Phase 1 mavjud source yo‘llarini o‘zgartirdi; Checkout/Reservation tayyor yoki ishga tushgan deb hisoblanmaydi.

## 11. Yangi chat uchun ko‘rsatma

- Avval ushbu PROJECT_CONTEXT.md va backend/AGENTS.md ni o‘rgan.
- Checkout/Order/Reservation keyingi rejalashtirilgan yo‘nalish; Products/Categories, Cart va Inventory/Warehouse kodlari mavjud. Phase 1 holati §8.10 va `LOCK_PROTOCOL_IMPLEMENTATION_PLAN.md`da.
- Foydalanuvchiga o‘zbek tilida, sodda va aniq tushuntir.
- .js import kengaytmalarini va TypeORM arxitekturasini saqla; Prisma ishlatma.
- Database sxemasini synchronize: true orqali o‘zgartirma; migration ishlat.
- Maxfiy ma’lumot, parol, OTP yoki JWT tokenni hujjatga, API javobiga yoki logga yozma.
- OTP logi faqat NODE_ENV=development va SMS_PROVIDER=development shartlarida mumkin; production’da mumkin emas.
- Yechilmagan qarama-qarshiliklarda qaror o‘ylab topma; Open Questions bo‘limida saqla va tegishli ishni boshlashdan oldin aniqlashtir.

## 12. Hujjatni yangilash qoidasi

Har bir muhim bosqichdan so‘ng:

- bajarilgan ish va o‘zgartirilgan fayllarni qayd et;
- oxirgi ma’lum test natijalarini yoz, qayta bajarilmagan bo‘lsa aniq bildir;
- keyingi vazifani belgilab qo‘y;
- rejalashtirilgan talablarni bajarilgan ish sifatida ko‘rsatma.

Ushbu hujjat eSavdo loyihasining doimiy texnik kontekstidir.
