# إدارة المخازن · أوركيم وجولدن ويف (نسخة مستقلة)

نفس البرنامج اللي شغال على Claude، بس على سيرفر خاص بيك، بتسجيل دخول وصلاحيات للموظفين.

## المكوّنات

| الملف | الوظيفة |
|---|---|
| `public/index.html` | صفحة البرنامج نفسها (نفس نسخة Claude بالظبط) |
| `public/shim.js` | بيوصّل الصفحة بالسيرفر بدل Claude: البيانات، الصور، التنزيل، قراية صور الجرد |
| `server.js` | السيرفر: تسجيل الدخول، البيانات، التحديث اللحظي، الصور، المستخدمين، النسخ الاحتياطي |
| `lib/rules.js` | الصلاحيات |
| `public/login.html` · `public/admin.html` | شاشة الدخول، وشاشة المستخدمين والنسخ الاحتياطي |
| `scripts/import.js` | استيراد ملف بيانات من سطر الأوامر (اختياري) |

## الأدوار

| الدور | يقدر يعمل إيه |
|---|---|
| **مدير** | كل حاجة في الشركتين، وإضافة المستخدمين، والنسخ الاحتياطي |
| **أمين مخزن** | مخازن أوركيم بس: يشوف الأرصدة وكروت الأصناف، يرفع الجرد ويراجعه ويضيف أصناف جديدة. **مبيعتمدش الجرد** ومبيعدّلش رصيد ولا تكلفة. مبيشوفش جولدن ويف خالص |
| **متابع** | يشوف كل حاجة، ومبيعدّلش أي حاجة |

الصلاحيات دي السيرفر هو اللي بيطبّقها، مش الشاشة بس.

## التشغيل على Droplet فيه CloudPanel (الطريقة المستخدمة)

السيرفر كله على الـ Droplet: البرنامج وقاعدة البيانات PostgreSQL. CloudPanel بيدير الدومين وشهادة HTTPS.

1. **الدومين:** خلّي سجل **A** للدومين (أو subdomain زي `stock.example.com`) يشاور على IP الـ Droplet.
2. **CloudPanel ← Add Site ← Create a Node.js Site:**
   - Domain Name: الدومين
   - Node.js Version: **22**
   - App Port: **3000**
   - Site User و Password: اختارهم واحفظهم.
3. **ارفع الكود:** من CloudPanel ← الموقع ← **File Manager**، ادخل `htdocs/<الدومين>` وارفع `inventory-server-code.zip`.
4. **DigitalOcean ← Droplet ← Access ← Launch Droplet Console** (بيفتح كـ root)، والصق الأمر ده بعد ما تغيّر `SITEUSER` و`DOMAIN`:
   ```bash
   apt-get install -y unzip && cd /home/SITEUSER/htdocs/DOMAIN && unzip -o inventory-server-code.zip && bash scripts/setup-cloudpanel.sh SITEUSER DOMAIN 3000
   ```
   هيسألك عن اسم دخول المدير، وكلمة السر (مش هتظهر وانت بتكتب)، ومفتاح Anthropic (اختياري، Enter للتخطي).
   السكريبت بيركّب PostgreSQL، ويعمل قاعدة البيانات بكلمة سر عشوائية، ويشغّل البرنامج كخدمة بتشتغل لوحدها بعد أي إعادة تشغيل.
5. **CloudPanel ← الموقع ← SSL/TLS ← New Let's Encrypt Certificate.**
6. افتح `https://الدومين`، ادخل، واستورد ملف البيانات من شاشة الإعدادات، وضيف الموظفين.

**تحديث البرنامج بعدين:** ارفع النسخة الجديدة من الـ zip وفكها مكان القديمة، وبعدين من الـ Console:
```bash
cd /home/SITEUSER/htdocs/DOMAIN && unzip -o inventory-server-code.zip && bash scripts/update-cloudpanel.sh SITEUSER DOMAIN
```

**لو حصلت مشكلة:** `journalctl -u inventory -n 50 --no-pager` بيوريك آخر رسائل البرنامج.

**نسخ احتياطي:** فعّل **Backups** للـ Droplet من لوحة DigitalOcean (نسخة أسبوعية للسيرفر كله)، ونزّل نسخة بيانات من شاشة الإعدادات من وقت للتاني.

## بديل: DigitalOcean App Platform

1. **قاعدة البيانات:** من لوحة DigitalOcean: Databases ← Create ← PostgreSQL، المنطقة Frankfurt (FRA1)، اسمها `inventory-db`. الباقة الأساسية فيها نسخ احتياطي يومي.
2. **التطبيق:** Apps ← Create App ← GitHub ← اختار المستودع ده، الفرع `main`.
   - Build command: `npm ci --omit=dev`
   - Run command: `npm start`
   - HTTP port: `8080`
   - Health check: `/healthz`
3. **اربط قاعدة البيانات بالتطبيق:** من إعدادات التطبيق ← Add Resource ← Database ← `inventory-db`.
4. **المتغيرات (Environment Variables)** في إعدادات التطبيق:
   - `DATABASE_URL` = `${inventory-db.DATABASE_URL}`
   - `DATABASE_CA_CERT` = `${inventory-db.CA_CERT}`
   - `ADMIN_USERNAME` = اسم دخولك، مثلاً `admin`
   - `ADMIN_PASSWORD` = كلمة سر قوية (علّم عليها **Encrypt**). بتتستخدم مرة واحدة بس لعمل أول حساب مدير.
   - `ANTHROPIC_API_KEY` (اختياري، **Encrypt**): لقراية صور الجرد المكتوبة بخط الإيد. من غيره، رفع Excel والقالب شغالين عادي.
5. **Deploy.** بعد ما يخلص هيديك رابط زي `https://inventory-xxxxx.ondigitalocean.app`.
6. ادخل بالاسم وكلمة السر، وبعدين من أيقونة الحساب فوق ← **المستخدمين والنسخ الاحتياطي**:
   - **استيراد:** اختار ملف `inventory-data-....json` (بيانات النسخة القديمة)، واختار «امسح كل البيانات الحالية وحط الملف».
   - **مستخدم جديد:** لعصام (أمين مخزن) وأي حد تاني.
7. **دومين خاص (اختياري):** من إعدادات التطبيق ← Domains. شهادة HTTPS بتتعمل لوحدها.

كل ما تحدّث الكود في GitHub، DigitalOcean بيعيد النشر لوحده.

## على الموبايل

افتح الرابط في Safari ← زرار المشاركة ← **Add to Home Screen**. هيشتغل زي التطبيق، والدخول بيفضل محفوظ 30 يوم.

## التشغيل على جهازك (للتجربة)

```bash
cp .env.example .env    # واكتب فيه بيانات قاعدة بيانات PostgreSQL محلية
npm install
set -a; . ./.env; set +a; npm start
```

## ملاحظات

- **قراية صور الجرد** بتتحاسب على مفتاح Anthropic بتاعك حسب الاستخدام (موديل `claude-opus-5-5`). لو Claude رفض يقرا الصور، السيرفر بيجرّب الموديل البديل الافتراضي لوحده.
- **النسخ الاحتياطي:** قاعدة البيانات المُدارة بتاخد نسخة يومي. وتقدر كمان تنزّل نسخة كاملة (بيانات + صور) من شاشة الإعدادات.
- **صفحة البرنامج** (`public/index.html`) هي نفس صفحة نسخة Claude. أي تعديل في الشاشات بيتعمل فيها، والسيرفر مش محتاج يتغيّر.
