# تشغيل Lighthouse على Cloudflare

الدليل ده ليك إنت، خطوة بخطوة. كل خطوة بتتعمل مرة واحدة: انسخ الأمر، شغله، وقارن اللي ظهر باللي مكتوب تحته.
لو ظهر حاجة تانية ومش مكتوب حلها، وقف وابعت للمدير رقم الخطوة ونص الخطأ (من غير مفاتيح ولا إيميلات).

**كلمات هتقابلك:**

- **Cloudflare:** الشركة اللي هيشتغل عندها الموقع. الخطة المجانية كفاية.
- **Worker:** برنامجنا الصغير هناك. بيشيل مفتاح ClickUp وبيعرض الصفحة.
- **D1:** قاعدة البيانات، يعني المكان اللي بيتحفظ فيه السجل والإعدادات.
- **الدخول:** زرار بيفتح صفحة Google تختار منها حسابك، والخادم بيقبل إيميلك إنت بس.
- **سر (secret):** قيمة بتتكتب مرة واحدة عند Cloudflare ومحدش يقدر يقراها بعد كده.
- **الورقة الخاصة:** ملف بيجهزه لك المدير بره المشروع، فيه القيم اللي هتلصقها.

**قواعد مهمة:**

- المشروع ده مكشوف للناس. ما تكتبش أي قيمة من الورقة الخاصة في ملف جوه المشروع ولا في الشات.
- أي حاجة بين `<` و`>` بتتبدل بقيمتك، ومن غير العلامتين.
- كل الأوامر في نافذة **PowerShell** واحدة. ما تقفلهاش بين الخطوات.

## 0. قبل ما تبدأ

افتح PowerShell وادخل فولدر المشروع. المدير هيقولك مكانه، وهيكون مجهزه على النسخة الصح:

```powershell
cd "<مكان فولدر المشروع>"
```

اتأكد من نسخة Node، وهو البرنامج اللي بيشغل الأوامر:

```powershell
node --version
```

**المفروض تشوف:** `v22.13` أو رقم أكبر. لو أقل أو الأمر مش معروف، نزل نسخة LTS من `nodejs.org` وافتح PowerShell من جديد.

**لو ظهر `running scripts is disabled` مع أي أمر بعد كده:** اكتب `npx.cmd` مكان `npx`، و`npm.cmd` مكان `npm`، وكمل عادي.

## 1. حساب Cloudflare مجاني

1. افتح `https://dash.cloudflare.com/sign-up` واعمل حساب بإيميلك.
2. أكد الإيميل من الرسالة اللي هتوصلك.
3. شغل التحقق بخطوتين من إعدادات حسابك (Two-Factor Authentication).

**المفروض تشوف:** لوحة Cloudflare. مش محتاج تضيف دومين ولا وسيلة دفع. لو طلب وسيلة دفع في أي خطوة، ما تحطهاش ووقف وكلم المدير.

## 2. ربط جهازك بالحساب

ادخل فولدر الخادم. هتفضل فيه لحد الخطوة 6:

```powershell
cd server
```

```powershell
npx wrangler@4 login
```

`wrangler` هو برنامج Cloudflare للأوامر. لو سألك `Ok to proceed?` اكتب `y` واضغط Enter.
المتصفح هيفتح صفحة موافقة. وافق وارجع للنافذة.

**المفروض تشوف:** `Successfully logged in`.
**لو المتصفح ما فتحش:** انسخ الرابط اللي ظهر في النافذة وافتحه بنفسك.

## 3. نسخة خاصة من ملف الإعداد

رقم قاعدة البيانات هيتكتب في نسخة على جهازك بس، اسمها `wrangler.local.toml`. النسخة دي ما بتترفعش مع المشروع.

```powershell
Copy-Item wrangler.toml wrangler.local.toml
```

```powershell
git status --short
```

**المفروض تشوف:** الأمر التاني ما يطلعش أي سطر فيه `wrangler.local.toml`. لو طلع، وقف وكلم المدير.

## 4. قاعدة البيانات

### 4.1 اعملها

```powershell
npx wrangler@4 d1 create lighthouse
```

لو سألك يضيف قاعدة البيانات لملف الإعدادات بنفسه، اكتب `n`. الملف ده بيترفع مع المشروع، والرقم مكانه نسختك إنت بس (الخطوة 4.2).

**المفروض تشوف:** `Successfully created DB 'lighthouse'`، وتحته سطر زي ده:

```toml
database_id = "<رقم طويل>"
```

لو قال إن الاسم موجود، يبقى اتعملت قبل كده. هات رقمها بالأمر ده وما تعملش واحدة تانية:

```powershell
npx wrangler@4 d1 list
```

### 4.2 حط الرقم في مكانه

```powershell
notepad wrangler.local.toml
```

دور على `[[d1_databases]]`، وتحت سطر `database_name` ضيف سطر `database_id` بس. الباقي اللي ظهر في النافذة ما تنسخهوش.
لازم الجزء ده يبقى كده بالظبط:

```toml
[[d1_databases]]
binding = "DB"
database_name = "lighthouse"
database_id = "<الرقم الطويل>"
```

احفظ (Ctrl+S) واقفل. وبعدها اتأكد إن الرقم ما اتكتبش في ملف بيترفع:

```powershell
git status --short
```

**المفروض تشوف:** ولا سطر.
**لو طلع سطر فيه `wrangler.toml`:** الرقم اتكتب هناك. رجع الملف زي ما كان بالأمر `git restore wrangler.toml`، وشغل `git status --short` تاني.
**لو طلع أي سطر تاني:** وقف وكلم المدير.

### 4.3 اعمل الجداول

```powershell
npx wrangler@4 d1 migrations apply lighthouse --remote --config wrangler.local.toml
```

هيعرض `0001_start.sql` و`0002_rules.sql` و`0003_sessions.sql` و`0004_safe_sending.sql` ويسألك تكمل؟ اكتب `y`.

**المفروض تشوف:** علامة ✅ جنب الأربعة.
**لو قال `No migrations to apply`:** الجداول معمولة خلاص، كمل.
**لو قال `Couldn't find a D1 DB`:** ارجع للخطوة 4.2 وراجع الأسماء.

## 5. تجهيز الصفحة

```powershell
cd ..
```

```powershell
npm ci
```

```powershell
npm run build
```

`npm ci` بينزل اللي الصفحة محتاجاه وبياخد دقايق. `npm run build` بيجهز الصفحة في فولدر `dist`.

**المفروض تشوف:** في آخر `npm run build` كلمة `built in` ووقت، ومفيش كلمة `error`.

## 6. النشر

```powershell
cd server
```

```powershell
npx wrangler@4 deploy --config wrangler.local.toml
```

أول مرة ممكن يطلب تختار اسم لعنوانك على `workers.dev`. اختار اسم مافيهوش اسمك ولا اسم الشركة، لأن أي حد يقدر يشوفه.

**المفروض تشوف:** عنوان زي ده، وتحته `schedule: */10 * * * *`:

```text
https://lighthouse.<اسم الحساب>.workers.dev
```

اكتب العنوان ده في الورقة الخاصة. ده **عنوان الموقع** في باقي الخطوات.

- ما تستعملش `npm run deploy`: مش بيقرا نسختك الخاصة.
- أي حد معاه العنوان يقدر يفتح الصفحة، بس فاضية. البيانات بتطلع لإيميلك إنت بس، ولحد ما الأسرار الستة تتحط الخادم بيرفض أي طلب.

## 7. مفتاح الدخول من Google

ده اللي بيخلي زرار الدخول يفتح صفحة Google. كله من `https://console.cloud.google.com`، بأي حساب Google بتاعك.
أسماء القوايم ممكن تتغير شوية. لو مش لاقي اسم، وقف واسأل المدير. **لو طلب وسيلة دفع في أي خطوة، ما تحطهاش ووقف.**

### 7.1 مشروع جديد

1. افتح قايمة المشاريع من فوق، واختار **New project**.
2. الاسم: `Lighthouse`. اضغط **Create**، وبعدها اختار المشروع ده من نفس القايمة.

### 7.2 شاشة الموافقة

1. من القايمة: **Google Auth Platform ← Overview ← Get started**.
2. **App name:** `Lighthouse`. **User support email:** إيميلك. اضغط **Next**.
3. **Audience:** اختار **External**، وبعدها **Next**. ما تختارش **Personal**: Google ما بيرجعش فيها بعد كده.
4. **Contact information:** إيميلك، وبعدها **Next**.
5. وافق على الشروط، وبعدها **Continue** و**Create**.

### 7.3 إيميلك إنت بس

1. **Google Auth Platform ← Audience**.
2. سيب الحالة **Testing**. ما تضغطش **Publish app**.
3. تحت **Test users** اضغط **Add users**، واكتب الإيميل اللي هتدخل بيه، وبعدها **Save**.

دي خطوة احتياطي عشان حسابك إنت ما يتوقفش. اللي بيمنع أي حساب تاني هو الخادم بتاعنا (`ALLOWED_EMAIL`)، مش القايمة دي: إحنا بنطلب الإيميل بس، وGoogle في الحالة دي بيعدي أي حساب.

### 7.4 المفتاح

1. **Google Auth Platform ← Clients ← Create client**.
2. **Application type:** اختار **Web application**. الاسم: `Lighthouse`.
3. سيب **Authorized JavaScript origins** فاضية.
4. تحت **Authorized redirect URIs** اضغط **Add URI**، واكتب عنوان الموقع من الخطوة 6 وبعده `/api/callback`:

```text
https://lighthouse.<اسم الحساب>.workers.dev/api/callback
```

5. اضغط **Create**. هيظهر **Client ID** و**Client secret**.

ما تقفلش النافذة دي غير بعد الخطوة 8: **Client secret** بيظهر مرة واحدة بس. لو ضاع، افتح `Lighthouse` من صفحة **Clients** واضغط **Add secret**، وبعد ما الجديد يشتغل وقف القديم (**Disable**) وامسحه.

## 8. الأسرار الستة

شغل أمر واحد في المرة، من فولدر `server`. هيقولك `Enter a secret value`: الصق القيمة واضغط Enter. هتشوف نجوم بس.

```powershell
npx wrangler@4 secret put CLICKUP_API_KEY --config wrangler.local.toml
```

```powershell
npx wrangler@4 secret put CLICKUP_CONFIG --config wrangler.local.toml
```

```powershell
npx wrangler@4 secret put GOOGLE_CLIENT_ID --config wrangler.local.toml
```

```powershell
npx wrangler@4 secret put GOOGLE_CLIENT_SECRET --config wrangler.local.toml
```

```powershell
npx wrangler@4 secret put ALLOWED_EMAIL --config wrangler.local.toml
```

```powershell
npx wrangler@4 secret put APP_ORIGIN --config wrangler.local.toml
```

| السر | القيمة |
|---|---|
| `CLICKUP_API_KEY` | مفتاح ClickUp، بيبدأ بـ `pk_` |
| `CLICKUP_CONFIG` | سطر واحد طويل، بيبدأ بـ `{` وبينتهي بـ `}` |
| `GOOGLE_CLIENT_ID` | من الخطوة 7.4، بينتهي بـ `.apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | من الخطوة 7.4 |
| `ALLOWED_EMAIL` | إيميلك اللي هتدخل بيه، نفس اللي في الخطوة 7.3 |
| `APP_ORIGIN` | عنوان الموقع من الخطوة 6، بـ `https://` ومن غير `/` في الآخر |

**المفروض تشوف بعد كل أمر:** `Success! Uploaded secret`.
**لو غلطت في قيمة:** شغل نفس الأمر تاني، القيمة الجديدة بتاخد مكان القديمة.
**لو سألك تعمل Worker جديد:** جاوب `n`. ده معناه إن النشر في الخطوة 6 ما كملش.

اتأكد إن الستة موجودين. الأمر ده بيعرض الأسماء بس:

```powershell
npx wrangler@4 secret list --config wrangler.local.toml
```

## 9. اتأكد إن القفل شغال

ما تكملش غير لما الأربعة ينجحوا.

**1. نافذة خاصة.** افتح نافذة خاصة في المتصفح (Ctrl+Shift+N) وافتح عنوان الموقع.
المفروض الصفحة تفتح فاضية وعليها `Sign in to Lighthouse`. لو ظهر أي اسم أو رقم من الشغل، وقف فورا وكلم المدير.

**2. من غير دخول.** بدل العنوان وشغل:

```powershell
curl.exe -s -o NUL -w "%{http_code}" "https://lighthouse.<اسم الحساب>.workers.dev/api/health"
```

المفروض تشوف `401`، يعني الخادم رفض. لو `200` وقف فورا وكلم المدير. لو `500` يبقى فيه سر ناقص أو مكتوب غلط: ارجع للخطوة 8.

**3. حساب تاني.** في النافذة الخاصة اضغط **Sign in** وادخل بحساب Google تاني.
المفروض ما يدخلش، وصفحتنا تقول `This Google account can't open Lighthouse`. لو Google نفسه قال `Access blocked` يبقى تمام برضه.

**4. حسابك.** ادخل بحسابك من عنوان الموقع. Google ممكن يقول إن التطبيق لسه تحت التجربة: ده طبيعي، اضغط **Continue**.
المفروض الصفحة تفتح وتبدأ تتملي بالبيانات. الدخول بيفضل 30 يوم على الجهاز.

| لو ظهر | السبب | الحل |
|---|---|---|
| `Lighthouse isn't set up yet` | سر ناقص أو شكله غلط | راجع جدول الخطوة 8، وأكتر حاجة بتحصل `/` في آخر `APP_ORIGIN` |
| `redirect_uri_mismatch` من Google | العنوان في الخطوة 7.4 مش مطابق | لازم يبقى `APP_ORIGIN` وبعده `/api/callback` بالظبط. التعديل ممكن ياخد من 5 دقايق لكام ساعة |
| `Access blocked` بحسابك إنت | إيميلك مش في **Test users** | الخطوة 7.3 |
| `This Google account can't open Lighthouse` بحسابك إنت | `ALLOWED_EMAIL` غلط | حطه تاني |
| `Sign-in didn't work` | الدخول أخد أكتر من 10 دقايق، أو `GOOGLE_CLIENT_SECRET` غلط | جرب تاني، ولو اتكررت حط السر تاني |

### على الموبايل

1. افتح عنوان الموقع من Safari على الآيفون، أو Chrome على الأندرويد.
2. ضيفه للشاشة الرئيسية: على الآيفون **Share ← Add to Home Screen**، وعلى الأندرويد من القايمة **Install app** أو **Add to Home screen**.
3. افتحه من الأيقونة، وادخل من جواه، حتى لو كنت داخل من المتصفح.

### لو جهاز ضاع

الأمر ده بيخرج كل الأجهزة فورا، ومن فولدر `server`. بعده ادخل تاني من أجهزتك:

```powershell
npx wrangler@4 d1 execute lighthouse --remote --config wrangler.local.toml --command "DELETE FROM sessions"
```

ده بيقفل الدخول على البيانات الجديدة. آخر بيانات اتعرضت بتفضل على الجهاز نفسه، فاقفله أو امسحه عن بعد من Apple أو Google كمان.

## 10. تجربة ClickUp

أداة صغيرة بتسأل ClickUp كام سؤال. المفتاح بتكتبه وقتها ومش بيتحفظ، واللي بيظهر أرقام ونعم/لا بس.

### 10.1 جهز الملف الخاص، بره المشروع

```powershell
New-Item -ItemType Directory -Force C:\lighthouse-private
```

```powershell
notepad C:\lighthouse-private\clickup-config.json
```

وافق إنه يعمل ملف جديد. الصق قيمة `CLICKUP_CONFIG` من الورقة الخاصة، واحفظ واقفل.

### 10.2 شغل الأوامر

ارجع لفولدر المشروع:

```powershell
cd ..
```

كل أمر هيطلب المفتاح: الصقه واضغط Enter. **مش هيظهر أي حاجة وإنت بتلصق، وده مقصود.**
الأوامر التلاتة دي بتقرا بس:

```powershell
node server/scripts/probe.mjs limits --config C:\lighthouse-private\clickup-config.json
```

```powershell
node server/scripts/probe.mjs overlap --config C:\lighthouse-private\clickup-config.json
```

```powershell
node server/scripts/probe.mjs rules --config C:\lighthouse-private\clickup-config.json
```

شغل `limits` في وقت فيه اتنين على الأقل مشغلين التايمر. والأحسن يكون فيهم تايمر من غير مهمة.

الأمر ده بيقيس التغيير في ClickUp بيظهر بعد قد إيه. هو كمان بيقرا بس، وإنت اللي بتغير بإيدك:

```powershell
node server/scripts/probe.mjs fresh --config C:\lighthouse-private\clickup-config.json
```

1. جهز مهمة تجربة، والأحسن اتنين، في قايمة من القوايم المتابعة. ما تنفعش مهمة فرعية.
2. الصق رابط كل مهمة لما يطلبه. مش هيظهر، وده مقصود.
3. في كل خطوة اضغط Enter الأول، وبعدها **على طول** اعمل التغيير المكتوب بحسابك. لو عايز تعدي الخطوة اكتب `s` واضغط Enter.
4. استنى لحد 45 ثانية في كل خطوة، وما تغيرش حاجة تانية في المهمتين.
5. في الآخر رجع الحالة وCurrent Action زي ما كانوا.

انسخ للمدير كل السطور اللي ظهرت، وأهمها سطر `الخلاصة`.

التلاتة دول شغلهم والمدير متابع معاك. كل واحد بيقولك هيعمل إيه، ومش بيبدأ غير لما تكتب `yes`:

```powershell
node server/scripts/probe.mjs chat --config C:\lighthouse-private\clickup-config.json
```

بيبعت رسالة تجربة واحدة ليك إنت بس. شوف هل موبايلك جاله إشعار.

```powershell
node server/scripts/probe.mjs leave --config C:\lighthouse-private\clickup-config.json
```

بيعمل طلب إجازة واحد باسمك في يناير 2035، وبعدها يحوله لمرفوض. ما تقفلش النافذة لحد ما يخلص.

```powershell
node server/scripts/probe.mjs action --config C:\lighthouse-private\clickup-config.json
```

بيطلب رقم خدمة واحدة، وهو آخر جزء في رابطها. إنت بتغير Current Action بإيدك، وبعدها **بترجعها زي ما كانت**.

**المفروض تشوف:** سطور قصيرة فيها أرقام ونعم/لا. انسخها للمدير.

| لو ظهر | الحل |
|---|---|
| `401` | المفتاح غلط أو ناقص. انسخه تاني |
| `429` | طلبات كتير. استنى دقيقة وشغل الأمر تاني |
| `مفيش رد` في أمر بيقرا | اتأكد من النت وجرب تاني |
| `مش معروف` بعد إرسال أو إنشاء | **ما تعيدش الأمر.** بص في ClickUp الأول واعمل اللي مكتوب قدامك |

### 10.3 امسح الملف الخاص

بعد ما المدير يقول إن النتايج كفاية:

```powershell
Remove-Item C:\lighthouse-private\clickup-config.json
```

## 11. بعد 24 ساعة

الخادم بيشتغل لوحده كل 10 دقايق. ارجع لفولدر الخادم:

```powershell
cd server
```

**1. القراءات ماشية؟**

```powershell
npx wrangler@4 d1 execute lighthouse --remote --config wrangler.local.toml --command "SELECT name, (unixepoch()*1000 - last_ok)/60000 AS minutes_ago, last_error FROM jobs ORDER BY name"
```

المفروض كل سطر بيبدأ بـ `actions:` يكون `minutes_ago` فيه أقل من 120، و`last_error` فاضي (`null`).

**2. العدد صح؟**

```powershell
npx wrangler@4 d1 execute lighthouse --remote --config wrangler.local.toml --command "SELECT list_key, status, count, day FROM counts ORDER BY list_key, status"
```

قارن الأرقام بالعدد في ClickUp لنفس القايمة ونفس الحالة. العد بيحصل بين 1 و5 الفجر، ففرق بسيط من شغل النهارده طبيعي.

**3. الوقت كفاية؟** في لوحة Cloudflare: **Workers & Pages ← lighthouse ← Observability**، واختار آخر 24 ساعة.
دور على `exceededCpu`. المفروض ما تلاقيهاش. وشوف أعلى رقم في CPU time: لازم يكون أقل من 10 ms.

ابعت للمدير النتيجة بالكلام: ماشي ولا لأ، وأعلى رقم. ما تنشرش الجداول نفسها.
**لو فيه `last_error`، أو وقت أكبر من 120، أو `exceededCpu`:** ما تغيرش حاجة، وابعت للمدير اسم المشكلة.

## 12. تغيير مفتاح ClickUp

اعمل كده لو المفتاح اتعرف، أو لو الموقع قال إن ClickUp رفضه.

1. في ClickUp: صورتك فوق، **Settings**، وبعدها **Apps**.
2. تحت **API Token** اضغط **Regenerate** وانسخ المفتاح الجديد. اعتبر القديم وقف، ومعاه أي حاجة تانية كانت شغالة بيه.
3. من فولدر `server`:

```powershell
npx wrangler@4 secret put CLICKUP_API_KEY --config wrangler.local.toml
```

**المفروض تشوف:** `Success! Uploaded secret CLICKUP_API_KEY`. مش محتاج تنشر تاني.
بعد ساعة أو اتنين شغل أول أمر في الخطوة 11: المفروض `last_error` يبقى فاضي.

## 13. نشر نسخة جديدة

لما المدير يقول إن فيه نسخة جديدة وفولدر المشروع جاهز، من فولدر المشروع:

```powershell
npm ci
```

```powershell
npm run build
```

```powershell
cd server
```

```powershell
npx wrangler@4 deploy --config wrangler.local.toml
```

لو المدير قال إن فيه جداول جديدة، شغل أمر الخطوة 4.3 قبل النشر.
لو قال إن `wrangler.toml` اتغير، اعمل الخطوتين 3 و4.2 تاني الأول. رقم القاعدة بتجيبه بـ `npx wrangler@4 d1 list`.

## 14. الرجوع للنسخة اللي قبلها

لو نسخة جديدة فيها مشكلة، من فولدر `server`:

```powershell
npx wrangler@4 versions list --config wrangler.local.toml
```

هتشوف آخر النسخ بتواريخها، والأحدث غالبا في الآخر. كل تغيير سر بيعمل نسخة كمان، فاختار بالتاريخ: آخر نسخة كانت شغالة قبل النشر الجديد. انسخ `Version ID` بتاعها:

```powershell
npx wrangler@4 rollback <رقم النسخة> --config wrangler.local.toml
```

هيطلب رسالة (اضغط Enter)، وبعدها يسألك تتأكد: اكتب `y`.

**المفروض تشوف:** `has been deployed to 100% of traffic`.

- **لو قال إن أسرار اتغيرت من وقت النسخة دي** (`secrets have changed`): جاوب `n` وكلم المدير، عشان ما يرجعش مفتاح قديم.
- **النسخ اللي قبل التحديث المباشر** (قبل ما `LiveHub` يتضاف في `wrangler.toml`): Cloudflare بيرفض الرجوع ليها. لو محتاج ترجع لواحدة منهم، وقف وكلم المدير.
- الرجوع بيغير البرنامج بس. البيانات المحفوظة بتفضل زي ما هي.
- لو الصفحة لسه بالشكل الجديد، اقفل كل نوافذ الموقع وافتحه تاني.
