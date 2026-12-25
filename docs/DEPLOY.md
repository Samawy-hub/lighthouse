# تشغيل Lighthouse على Cloudflare

الدليل ده ليك إنت، خطوة بخطوة. كل خطوة بتتعمل مرة واحدة: انسخ الأمر، شغله، وقارن اللي ظهر باللي مكتوب تحته.
لو ظهر حاجة تانية ومش مكتوب حلها، وقف وابعت للمدير رقم الخطوة ونص الخطأ (من غير مفاتيح ولا إيميلات).

**كلمات هتقابلك:**

- **Cloudflare:** الشركة اللي هيشتغل عندها الموقع. الخطة المجانية كفاية.
- **Worker:** برنامجنا الصغير هناك. بيشيل مفتاح ClickUp وبيعرض الصفحة.
- **D1:** قاعدة البيانات، يعني المكان اللي بيتحفظ فيه السجل والإعدادات.
- **Access:** البواب. بيطلب إيميلك وكود قبل ما الصفحة تفتح.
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

**المفروض تشوف:** لوحة Cloudflare. مش محتاج تضيف دومين.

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

احفظ (Ctrl+S) واقفل.

### 4.3 اعمل الجداول

```powershell
npx wrangler@4 d1 migrations apply lighthouse --remote --config wrangler.local.toml
```

هيعرض `0001_start.sql` و`0002_rules.sql` ويسألك تكمل؟ اكتب `y`.

**المفروض تشوف:** علامة ✅ جنب الاتنين.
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
- دلوقتي الصفحة مفتوحة من غير بواب، بس فاضية: الخادم بيرفض أي طلب بيانات لحد ما الأسرار الستة كلها تتحط. كمل الخطوتين 7 و8 في نفس القعدة.

## 7. أول أربع أسرار

شغل أمر واحد في المرة. هيقولك `Enter a secret value`: الصق القيمة من الورقة الخاصة واضغط Enter. هتشوف نجوم بس.

```powershell
npx wrangler@4 secret put CLICKUP_API_KEY --config wrangler.local.toml
```

```powershell
npx wrangler@4 secret put CLICKUP_CONFIG --config wrangler.local.toml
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
| `ALLOWED_EMAIL` | إيميلك اللي هتدخل بيه |
| `APP_ORIGIN` | عنوان الموقع من الخطوة 6، بـ `https://` ومن غير `/` في الآخر |

**المفروض تشوف بعد كل أمر:** `Success! Uploaded secret`.
**لو غلطت في قيمة:** شغل نفس الأمر تاني، القيمة الجديدة بتاخد مكان القديمة.
**لو سألك تعمل Worker جديد:** جاوب `n`. ده معناه إن النشر في الخطوة 6 ما كملش.

## 8. البواب (Access)

كل ده من لوحة `https://dash.cloudflare.com`. أسماء القوايم ممكن تتغير شوية. لو مش لاقي اسم، وقف واسأل المدير.

### 8.1 افتح Zero Trust

`Zero Trust` هو الجزء اللي فيه البواب.

1. من القايمة اختار **Zero Trust**.
2. اختار اسم فريق (team name): حروف إنجليزي صغيرة وأرقام و`-` بس. ده كمان بيبان للناس، فما تكتبش اسمك.
3. اختار الخطة المجانية **Free**. Cloudflare بيطلب وسيلة دفع حتى مع المجانية، وبيقول إنه مش هيخصم حاجة. لو مش عايز تحطها، وقف وكلم المدير.
4. اكتب اسم الفريق في الورقة الخاصة. هتلاقيه بعدين في **Zero Trust ← Settings**.

### 8.2 شغل الدخول بكود

1. **Zero Trust ← Integrations ← Identity providers**.
2. **Add new identity provider**، وبعدها **One-time PIN**. ده كود بيوصل على الإيميل ويتستعمل مرة واحدة.

**المفروض تشوف:** `One-time PIN` في القايمة. لو موجود من الأول، كمل.

### 8.3 قاعدة: إيميلك إنت بس

1. **Zero Trust ← Access controls ← Policies ← Add a policy**.
2. **Policy name:** اكتب `Owner only`.
3. **Action:** اختار `Allow`.
4. **Session duration:** اختار شهر (`1 month`)، أو نفس مدة التطبيق لو ده الاختيار الموجود.
5. في القواعد، تحت **Include**: اختار `Emails` واكتب إيميلك بس، نفس اللي في `ALLOWED_EMAIL`.
6. **Save**.

ما تختارش `Everyone` ولا `Emails ending in`: دول بيدخلوا ناس تانية.

### 8.4 حط البواب على الموقع

1. **Workers & Pages**، وافتح `lighthouse`.
2. افتح **Access**، واضغط **Protect this Worker behind Access**.
3. اختار **All traffic**.
4. تحت **Authentication policy** اختار القاعدة `Owner only`، وشيل أي قاعدة تانية.
5. لو فيه مدة جلسة (session duration) اختار شهر.
6. **Apply Access**.

### 8.5 راجع التطبيق وهات رقمه

1. **Zero Trust ← Access controls ← Applications**. هتلاقي تطبيق جديد للموقع. اختار **Edit**.
2. **الاسم:** `Lighthouse`.
3. **القواعد (policies):** `Owner only` بس.
4. **طرق الدخول (identity providers):** `One-time PIN` بس.
5. **Session Duration:** شهر.
6. من **Additional settings** انسخ **Application Audience (AUD) Tag** للورقة الخاصة. ده رقم التطبيق.
7. احفظ.

### 8.6 شكل صفحة الدخول

1. **Zero Trust ← Reusable components ← Custom pages**.
2. جنب **Access login page** اختار **Manage**.
3. حط الاسم، ورابط الشعار، ولون الخلفية، والكلام اللي فوق وتحت، من الورقة الخاصة.
4. بص على المعاينة، وبعدها **Save**.

### 8.7 آخر سرين

```powershell
npx wrangler@4 secret put ACCESS_TEAM --config wrangler.local.toml
```

```powershell
npx wrangler@4 secret put ACCESS_AUD --config wrangler.local.toml
```

| السر | القيمة |
|---|---|
| `ACCESS_TEAM` | اسم الفريق بس، من غير `.cloudflareaccess.com` |
| `ACCESS_AUD` | رقم التطبيق من الخطوة 8.5 |

اتأكد إن الستة موجودين. الأمر ده بيعرض الأسماء بس:

```powershell
npx wrangler@4 secret list --config wrangler.local.toml
```

**المفروض تشوف ستة أسماء:** `CLICKUP_API_KEY` و`CLICKUP_CONFIG` و`ALLOWED_EMAIL` و`APP_ORIGIN` و`ACCESS_TEAM` و`ACCESS_AUD`.

## 9. اتأكد إن القفل شغال

ما تكملش غير لما الأربعة ينجحوا.

**1. نافذة خاصة.** افتح نافذة خاصة في المتصفح (Ctrl+Shift+N) وافتح عنوان الموقع.
المفروض صفحة الدخول تطلب إيميل. لو الصفحة فتحت على طول، البواب مش شغال: ارجع للخطوة 8.4.

**2. من غير دخول.** بدل العنوان وشغل:

```powershell
curl.exe -s -o NUL -w "%{http_code}" "https://lighthouse.<اسم الحساب>.workers.dev/api/health"
```

المفروض تشوف `302`، يعني اتحولت لصفحة الدخول. لو `200` وقف فورا وكلم المدير. لو `403` أو `500` يبقى الخادم رفض بس البواب مش قدامه: ارجع للخطوة 8.4.

**3. إيميل تاني.** في نافذة خاصة جديدة اكتب إيميل تاني تقدر تفتحه.
الصفحة هتقول إن الكود اتبعت في كل الأحوال، وده طبيعي. المهم إن **مفيش كود يوصل** للإيميل التاني. لو وصل، راجع الخطوة 8.3.

**4. إيميلك.** ادخل بإيميلك والكود، وبعدها افتح:

```text
https://lighthouse.<اسم الحساب>.workers.dev/api/health
```

المفروض تشوف:

```json
{"ok":true}
```

| لو ظهر | السبب | الحل |
|---|---|---|
| `not_set_up` | سر من بتوع الدخول ناقص، أو اسم الفريق مكتوب غلط | راجع الخطوتين 7 و8.7 |
| `refused` | `ACCESS_AUD` أو `ACCESS_TEAM` أو `ALLOWED_EMAIL` غلط | حط التلاتة تاني من الورقة |
| الكود ما وصلش | ممكن في الرسايل المزعجة | دور على رسالة من `noreply@notify.cloudflare.com` |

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

شغل `limits` في وقت فيه اتنين على الأقل مشغلين التايمر.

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

لو المدير قال إن `wrangler.toml` اتغير، اعمل الخطوتين 3 و4.2 تاني الأول. رقم القاعدة بتجيبه بـ `npx wrangler@4 d1 list`.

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
- الرجوع بيغير البرنامج بس. البيانات المحفوظة بتفضل زي ما هي.
- لو الصفحة لسه بالشكل الجديد، اقفل كل نوافذ الموقع وافتحه تاني.
