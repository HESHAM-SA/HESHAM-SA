<div dir="rtl">

# الإعداد (لصاحب الحساب)

هذا المستودع هو صفحة البروفايل في GitHub، ومعه Action يحدّث كل يوم سجل الشغل: الرسمة (النوافذ المضيئة) في أعلى الـ README. قائمة المشاريع انشالت من الـ README؛ ترجع إذا أضفت فيه السطرين `<!-- activity:start -->` و`<!-- activity:end -->`. المستودعات الخاصة ما تنذكر بأسمائها أبداً؛ تنعرف بالـ id الرقمي بس.

## 1. أنشئ المستودع وارفع الملفات

1. في GitHub: **New repository**، الاسم `HESHAM-SA` بالضبط، **Public**، بدون README ولا `.gitignore` (الملفات جاهزة هنا).
2. من هذا المجلد على جهازك:

</div>

```bash
git add -A
git commit -m "Profile README and work log"
git remote add origin https://github.com/HESHAM-SA/HESHAM-SA.git
git push -u origin main
```

<div dir="rtl">

## 2. أنشئ fine-grained PAT

**Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**

- **Token name:** مثلاً `work-log`.
- **Resource owner:** حسابك أنت (`HESHAM-SA`).
- **Expiration:** لين سنة كحد أقصى. حط تذكير في التقويم قبل انتهائه بأسبوع عشان تجدّده؛ إذا انتهى يكمّل الـ Action بالبيانات القديمة ويطبع سطر خطأ فيه الـ id بس.
- **Repository access:** **Only select repositories**، واختر المستودعات الخمسة الخاصة اللي أرقامها في `config/projects.json` بس، ولا شي غيرها.
- **Permissions → Repository permissions:**
  - **Contents:** Read-only
  - **Metadata:** Read-only (ينضاف تلقائياً)
  - ولا أي صلاحية ثانية.

انسخ التوكن مرة وحدة ولا تحفظه في أي ملف.

## 3. أضفه كـ secret

في المستودع `HESHAM-SA/HESHAM-SA`: **Settings → Secrets and variables → Actions → New repository secret**

- **Name:** `ACTIVITY_TOKEN`
- **Secret:** التوكن اللي نسخته.

الـ workflow يستخدم كمان `github.token` (توكن الـ workflow نفسه) عشان يقرأ التقويم العام مثل ما يشوفه أي زائر؛ هذا ما يحتاج إعداد.

## 4. شغّله أول مرة يدوياً

**Actions → Work log → Run workflow**. بعد ما يخلص، تأكد إن فيه commit من `github-actions[bot]` باسم «Update work log»، وإن السجل (log) ما فيه إلا الأسماء العامة. بعدها يشتغل كل يوم الساعة 02:23 UTC.

إذا فشل الـ push بخطأ 403: **Settings → Actions → General → Workflow permissions** وتأكد إنه ما فيه قيد يمنع الكتابة.
إذا وقّفه GitHub بعد 60 يوم بدون نشاط في المستودع، فعّله من جديد من تبويب **Actions**.

## 5. إضافة مشروع أو إخفاؤه

كل شي في `config/projects.json`:

</div>

```json
{ "id": 123456789, "name_ar": "اسم عام", "name_en": "Public name", "level": "pulse" }
```

<div dir="rtl">

- **`id`**: الرقم الثابت للمستودع. تطلعه على جهازك (مو في الـ Action):

</div>

```bash
gh api repos/HESHAM-SA/REPO-NAME --jq .id
```

<div dir="rtl">

- **`level`**:
  - `pulse`: الاسم العام وعدد الـ commits بس.
  - `pulse+desc`: ومعه `desc_ar` و`desc_en` و`stack` من الملف نفسه.
  - `case`: مثل `pulse+desc`، وبيصير له case study في الموقع لاحقاً.
  - أي قيمة ثانية، أو مشروع مو موجود في الملف: مخفي تماماً.
- **إضافة مشروع:** أضف سطره هنا، **وأضف المستودع للتوكن** (Edit للتوكن → Repository access).
- **إخفاء مشروع:** احذف سطره (أو غيّر `level` لأي قيمة ثانية مثل `hidden`)، واشيله من التوكن كمان.
- الوصف والـ stack ينكتبون هنا بيدك؛ السكربت ما ياخذ أي وصف أو لغة من GitHub.
- إذا طلع في السجل `project <id> could not be read`: التوكن انتهى أو المستودع انحذف أو مو مضاف للتوكن. البيانات السابقة تبقى، وما يفشل الـ Action إلا إذا ما قدر يقرأ ولا شي.

## 6. وش ينشر ووش ما ينشر

**ينشر (في `data/activity.json` والصور والـ README):**
- عدد المساهمات لكل يوم في آخر 12 شهر (العام والخاص مجموعين، أرقام بس).
- لكل مشروع ظاهر: الاسم العام من الملف، وعدد الـ commits لكل أسبوع في آخر 12 أسبوع، وتاريخ آخر شغل، والوصف والـ stack إذا المستوى يسمح.
- الأرقام الـ id في `config/projects.json` عامة، بس ما تكشف شي: أي أحد ما عنده صلاحية يطلب المستودع بالـ id يجيه 404.

**ما ينشر أبداً:** أسماء المستودعات الخاصة، وأوصافها في GitHub، ورسائل الـ commits، وأسماء الملفات والفروع، والروابط. السكربت ما يحتفظ من ردود GitHub إلا بتواريخ الـ commits، ورسائل الخطأ فيها الـ id ورقم HTTP بس.

**عن «Private contributions»:** إذا فعّلت الخيار في إعدادات البروفايل، التقويم العام يصير يحسب الشغل الخاص بنفسه، والسكربت يلاحظ هذا (`restrictedContributionsCount > 0`) ويوقف الإضافة عشان ما ينحسب مرتين. الحقل `private_counts_source` في `data/activity.json` يقول أي طريقة اشتغلت.

## 7. تشغيله على جهازك

</div>

```bash
export ACTIVITY_TOKEN=...   # PAT
export GITHUB_TOKEN=...     # any token that can read the public calendar
node scripts/activity.mjs --dry-run                       # summary only, writes nothing
node scripts/activity.mjs                                 # fetch and write
node scripts/activity.mjs --offline data/activity.json    # rebuild SVGs and READMEs, no network
node --test                                               # self-test
```
