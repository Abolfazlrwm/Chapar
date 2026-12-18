<div dir="rtl">

# چاپار | Chapar Messenger

[![Installer checks](https://github.com/Abolfazlrwm/Chapar/actions/workflows/installer.yml/badge.svg)](https://github.com/Abolfazlrwm/Chapar/actions/workflows/installer.yml)
[![Browser](https://github.com/Abolfazlrwm/Chapar/actions/workflows/chapar-browser.yml/badge.svg)](https://github.com/Abolfazlrwm/Chapar/actions/workflows/chapar-browser.yml)
[![Android](https://github.com/Abolfazlrwm/Chapar/actions/workflows/android.yml/badge.svg)](https://github.com/Abolfazlrwm/Chapar/actions/workflows/android.yml)
[![Windows](https://github.com/Abolfazlrwm/Chapar/actions/workflows/windows.yml/badge.svg)](https://github.com/Abolfazlrwm/Chapar/actions/workflows/windows.yml)
[![Release](https://img.shields.io/github/v/release/Abolfazlrwm/Chapar?display_name=tag)](https://github.com/Abolfazlrwm/Chapar/releases/latest)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-f59e0b)](LICENSE)

**نسخهٔ ۱.۱۷.۰ · پیش‌نمایش غیرتجاری · تغییرات و نگهداری: Abolfazlrwm**

پیام‌رسان فارسی و انگلیسی روی سروری که خودت اداره می‌کنی. چاپار انشعابی مستقل از [ابرانه، اثر DarkPoesidon](https://github.com/DarkPoesidon/Abraneh) است؛ نسخهٔ رسمی ابرانه یا کلاینت تلگرام نیست.

![تصاویر واقعی گالری، پخش موسیقی، آمار و استیکر با دادهٔ ساختگی](docs/preview.png)

**دریافت:** [آخرین نسخه](https://github.com/Abolfazlrwm/Chapar/releases/latest) شامل نصب‌کنندهٔ سرور برای کلادفلر، اپ اندروید، اپ ویندوز و بستهٔ آزمایش محلی است، همراه با `SHA256SUMS`. نسخه‌های قبلی، از ۱.۸ به بعد، هم در [صفحهٔ انتشارها](https://github.com/Abolfazlrwm/Chapar/releases) هستند. برای امتحان بدون هیچ حسابی، بخش «اول بدون حساب کلادفلر امتحان کن» را ببین.

### تغییرات ۱.۱۷

- **انتقال فایل در پس‌زمینهٔ اندروید:** با روشن بودن «ادامهٔ انتقال پس از بستن برنامه»، ارسال، دریافت و ذخیرهٔ فایل به WorkManager اندروید سپرده می‌شود و حتی بعد از بستن برنامه ادامه پیدا می‌کند. با قطع اینترنت صبر می‌کند و از همان بخش ادامه می‌دهد، بدون پیام تکراری. خروج از حساب یا تغییر سرور همه را لغو و پاک می‌کند.
- **گردش‌کار گیت‌هاب با Node 24:** همهٔ اکشن‌ها ارتقا یافتند و با شناسهٔ کامیت ثابت شدند؛ هشدارها صفر شد.
- **همهٔ نسخه‌ها روی گیت‌هاب:** نسخه‌های ۱.۸ تا ۱.۱۵ با سورس و فایل‌های همان نسخه به‌صورت بایگانی منتشر شدند.

[یادداشت نسخه و محدودیت‌ها](docs/releases/1.17.0.fa.md) · [فهرست تغییرات](CHANGELOG.md)

### تغییرات ۱.۱۶

- **اشتراک صفحه در تماس تصویری** در وب و اپ ویندوز: بدون قطع تماس، با بازگشت خودکار دوربین، و قابل استفاده حتی بدون دوربین. طرف مقابل صفحه را کامل و با برچسب می‌بیند.
- **ورق زدن عکس‌های آلبوم** در نمایشگر بزرگ با دکمه، کلیدهای جهت‌نما و کشیدن انگشت، با شمارندهٔ «۲ از ۵».
- **ساخت و انتشار خودکار:** هر تغییر روی گیت‌هاب آزمون‌های سرور، رابط، ویندوز و شبیه‌ساز اندروید را اجرا می‌کند و برچسب انتشار همهٔ بسته‌ها را با امضا و فهرست SHA-256 منتشر می‌کند.
- **۱.۱۶.۱ · بازگشت دوربین در تماس تصویری:** اگر دوربین وسط تماس قطع شود (جدا شدن، گرفتن به‌دست برنامهٔ دیگر یا خاموش شدن از سیستم)، خودکار در همان تماس دوباره باز می‌شود؛ اگر نشود، پیام می‌دهد و دکمهٔ دوربین آن را برمی‌گرداند. در ویرایشگر عکس هم مکث هنگام نوشتن متن دیگر حروف بعدی را گم نمی‌کند و «واگرد» پس از تغییر سبک متن درست کار می‌کند.

![اشتراک صفحه در تماس تصویری (راست) و ورق زدن عکس‌های آلبوم (چپ)؛ تصویر واقعی از بستهٔ آزمایش محلی با دادهٔ ساختگی](docs/screens/media-116.png)

[یادداشت نسخه و محدودیت‌ها](docs/releases/1.16.1.fa.md) · [فهرست تغییرات](CHANGELOG.md)

### تغییرات ۱.۱۵

- **انتقال پایدار:** با رضایت تو، فایل در حال ارسال و بخش‌های دریافت‌شده روی همین دستگاه می‌مانند و بعد از بستن و بازکردن برنامه از همان‌جا ادامه پیدا می‌کنند؛ پیشرفت ارسال در خود حباب پیام دیده می‌شود. اپ اندروید و ویندوز تا وقتی برنامه در پس‌زمینه زنده است، ادامه می‌دهند.
- **پخش تدریجی:** آهنگ و ویدئو چند ثانیه بعد از لمس پخش می‌شوند؛ جابه‌جایی فقط همان بخش را دریافت می‌کند و پخش تدریجی در «داده و حافظه» قابل تنظیم است.
- **آلبوم:** چند عکس و ویدئو با پیش‌نمایش، جابه‌جایی، حذف و یک توضیح؛ ثبت یک‌جا و بدون تکرار، و نمایش ردیفی شبیه تلگرام.
- **ویرایشگر عکس:** برش، چرخش، قرینه، قلم، پاک‌کن، متن فارسی و انگلیسی، واگرد و خروجی کم‌حجم برای اینترنت ضعیف؛ عکس اصلی دست‌نخورده می‌ماند.
- **چند حساب:** افزودن تا پنج حساب، جابه‌جایی با یک لمس و شمارش نخواندهٔ حساب‌های دیگر؛ پیش‌نویس، کش، انتقال، اعلان و تنظیمات هر حساب جداست.
- نصب ۱.۱۴ به مهاجرت D1 تازه نیاز ندارد؛ Worker و وب را با هم ارتقا بده.

[یادداشت ارتقا و محدودیت‌ها](docs/releases/1.15.0.fa.md) · [نتایج آزمون](docs/VERIFICATION.fa.md) · [گام‌های بعدی](docs/NEXT.fa.md)

![ویرایشگر عکس، آلبوم و منوی حساب‌ها با دادهٔ ساختگی](docs/screens/media-115.png)

### تغییرات ۱.۱۴

- توقف و ادامهٔ انتقال در همان تب، کنترل کش موقت هر گفتگو و قواعد دریافت خودکار برای اتصال‌های مختلف در «داده و حافظه».
- حالت سبک و پنجرهٔ تاریخچهٔ دوطرفه، جستجو با فیلتر فرستنده، نوع، گفتگو و زمان، و تنظیم تطبیقی کیفیت ارسال تماس.
- برای انتقال تب را باز نگه دار. وب و Worker را با هم ارتقا بده. نصب ۱.۱۳ با مرحلهٔ ۰۰۱۷ به مهاجرت تازهٔ D1 نیاز ندارد.

[یادداشت نسخه](docs/releases/1.14.0.fa.md)

![حافظه، اینترنت و جستجوی سراسری در مرورگر با دادهٔ ساختگی](docs/screens/data-search-114.png)

### تغییرات ۱.۱۳

همگام‌سازی فهرست و تماس با رویداد در مرورگر، بازگشت به بررسی دوره‌ای روی شبکهٔ ناپایدار، اعتبارسنجی فهرست بدون خواندن پیام‌ها هنگام نبود تغییر، شمارش نخوانده تا «۹۹+» و تحویل مستقیم فایل‌های ثابت. برای آزمایش دو حساب، یک پنجرهٔ عادی و یک پنجرهٔ ناشناس باز کن. برای ارتقای سرور به مرحلهٔ ۰۰۱۷ پایگاه داده نیاز است.

[تغییرات و ارتقا](docs/releases/1.13.0.fa.md) · [اندازه‌گیری قبل و بعد](docs/VERIFICATION.fa.md) · [گام بعدی](docs/NEXT.fa.md)

### تغییرات ۱.۱۲

گالری عکس، ویدئو، صدا، لینک و فایل داخل گفتگو؛ پلیر صف‌دار با کنترل شناور؛ استیکر، ایموجی و گیف چاپار؛ گزارش‌های مدیریتی با CSV؛ کارت شخصی، استوری ۲۴ ساعته با مخاطب انتخابی؛ و ربات فرمانی با API نسخه‌دار. همگام‌سازی کم‌درخواست‌تر و اصلاح بازگشت از قطع شبکه. پوسته‌های سیاه و کهربایی و انتخاب‌های شخصی محفوظ‌اند.

[راهنمای هشت تغییر و محدودیت‌ها](docs/releases/1.12.0.fa.md) · [آزمایش‌ها](docs/VERIFICATION.fa.md) · [ربات‌سازی](docs/BOTS.fa.md) · [OpenAPI](docs/bots-v1.openapi.json)

برای امتحان بدون سرور واقعی: Node.js 24، سپس `npm ci` و `npm run demo` در ریشهٔ سورس. حساب و نشانی آزمایشی را ترمینال می‌دهد. برای استقرار تازه یا ارتقای چاپار، راهنمای مدیر و یادداشت نسخه را پیش از اجرا بخوان.

### تغییرات ۱.۱۱

[ظاهر مشکی و کهربایی چاپار](docs/screens/looks-111.png)

در نصب تازه، صفحهٔ ورود، وب‌اپ و گفتگوی جدید بدون طرح و با پس‌زمینهٔ مشکی شروع می‌شوند؛ انتخاب ذخیره‌شدهٔ قبلی مقدم است. در «تم و پس‌زمینه» روی «کهربایی چاپار» بزن تا ترکیب شاخص شب فعال شود. برای برگشت به ظاهر پیش‌فرض از «مشکی ساده» استفاده کن؛ نیازی به بازنشانی کل تنظیمات نیست.

[سنجش همگام‌سازی و اولویت‌های ادامه](docs/NEXT.fa.md) · [یادداشت این نسخه](docs/releases/1.11.0.fa.md)

### تغییرات ۱.۱۰

تغییر رنگ از **منوی اصلی ← تم و پس‌زمینه** یا با `Ctrl+/`. سفید و مشکی، به‌علاوهٔ کهربایی، آبی، یشمی، بنفش، رز و مرجانی. هر شش رنگ در روز و شب کار می‌کنند. برای تغییر سریع روشنایی از منوی روز/شب یا `Alt+N` استفاده کن. برای تم یک گفتگو از ابزارهای کنار کادر پیام کمک بگیر. این تنظیمات روی همین دستگاه‌اند. فعال کردن طرح کاغذی مستقل از رنگ است.

[انتخاب تم](docs/screens/themes.png) · [تم شب](docs/screens/black.png) · [کهربایی در دسکتاپ](docs/screens/amber.png) · [فقط این گفتگو](docs/screens/room.png)

## اول بدون حساب کلادفلر امتحان کن

سورس را از حالت فشرده خارج کن. [Node.js 24](https://nodejs.org/) و npm لازم‌اند. بار اول برای دریافت وابستگی‌ها اینترنت لازم است. در ویندوز [راه‌انداز پیش‌نمایش](Start-Preview.cmd) و در لینوکس یا مک [راه‌انداز شِل](Start-Preview.sh) را اجرا کن، **یا** داخل پوشهٔ اصلی پروژه این دو دستور را بزن:

</div>

```sh
npm ci
npm run demo
```

<div dir="rtl">

۱. نشانی محلی چاپ‌شده در ترمینال را در مرورگر باز کن. برای ورود از یکی از دو حساب ساختگی `nila` یا `sara` با رمز آزمایشیِ چاپ‌شده در همان ترمینال استفاده کن. برای گفتگو با هر دو، دو نمایهٔ جداگانهٔ مرورگر باز کن.

۲. وارد «تیم طراحی» شو. از دکمهٔ چهارخانه کنار کادر پیام نظرسنجی بساز یا یک پیام برای آینده زمان‌بندی کن. از منوی پیام متنی «کارت تصویری» را امتحان کن. از بالای فهرست هم به استودیو و جستجوی پیام دسترسی داری.

۳. برای پایان، در ترمینال `Ctrl+C` بزن. این محیط روی رایانهٔ خودت است، پایگاه دادهٔ موقت دارد و سرویس عمومی نمی‌سازد. از اطلاعات واقعی استفاده نکن. تنظیمات محلی مرورگر ممکن است باقی بماند.

### تازه‌های ۱.۹

- **میز چاپار:** پیگیری پیام با زمان دلخواه، کارهای سررسیدشده، نخوانده‌ها و ادامهٔ گفتگو. در دسکتاپ یا با `Alt+J` و آیکون چهارخانهٔ بالای فهرست. یادآوری‌ها فقط در برنامهٔ باز نمایش داده می‌شوند.
- **نوشتن بدون از دست دادن متن:** نگهداری پیش‌نویس هنگام پاسخ و ویرایش، تکمیل نام فارسی، پاسخ‌های آماده با `/` در ابتدای سطر و هشدار نزدیک شدن به سقف متن. پیگیری‌ها و پاسخ‌های شخصی محلی‌اند؛ خروج صریح از حساب آن‌ها را پاک می‌کند.
- **پیمایش:** نمایش یک‌جای دسته‌ها و پوشه‌ها با تعداد، پهنای قابل تنظیم، جابه‌جایی دکمهٔ گفتگوی جدید، و به‌روزرسانی فقط ردیف‌های تغییرکرده.

[نمای موبایل میز](docs/screens/desk.png) · [پاسخ‌های آماده](docs/screens/replies.png) · [پیگیری پیام](docs/screens/follow.png) · [مرور فیلترها](docs/screens/filters.png)

### قابلیت‌های دیگر

- **پیام‌رسانی:** گفتگوی دونفره، گروه، کانال، فایل و تماس دونفره؛ پیام زمان‌دار با امکان لغو، تایمر حذف و نظرسنجی با رأی قابل تغییر.
- **مرتب‌سازی:** جستجوی فارسی بین پیام‌های عادی، رفتن به نتیجه، فیلترهای فهرست، پوشه‌های مبتنی بر عنوان یا انتخاب دستی و جستجو در تنظیمات.
- **استودیوی چاپار:** پیش‌نمایش زندهٔ رنگ و پس‌زمینه، تراکم ردیف‌ها، شکل گوشه‌ها، جلوهٔ شیشه‌ای و انتقال پوسته. تنظیمات ظاهر و پوشه‌ها مختص همان دستگاه هستند.
- **رسانه:** پخش‌کنندهٔ کوچک صوت، تغییر سرعت، بزرگ‌نمایی عکس و ساخت کارت تصویری روی دستگاه با نام فرستندهٔ پنهان در حالت پیش‌فرض.
- **مرور گفتگو:** نمایش محلی جمله‌های منتخب و پیوندها. خلاصه‌سازی، ترجمه و تبدیل صدا به متن با Workers AI اختیاری است؛ مدیر باید سرویس را فعال کند و کاربر برای هر درخواست ارسال محتوا به کلادفلر را تأیید کند.

[صفحهٔ ورود](docs/screens/login.png) · [فهرست گفتگوها](docs/screens/folders.png) · [جستجو](docs/screens/search.png) · [رأی‌گیری](docs/screens/poll.png) · [کارت پیام](docs/screens/card.png)

## چه چیزی را کجا اجرا کنم؟

- **وب و وب‌اپ:** بعد از دموی محلی، برای میزبانی واقعی [راهنمای راه‌اندازی مستقل](docs/GUIDE-ADMIN.fa.md) را بخوان. سرور از Workers، Durable Objects و D1 استفاده می‌کند. R2 و Workers AI اختیاری‌اند و می‌توانند هزینه داشته باشند. نصب باید تازه باشد، نه روی پایگاه یا Worker ابرانه.
- **ویندوز:** [اپ دسکتاپ](windows/) به نشانی سرور چاپار احتیاج دارد و خودش سرور نمی‌سازد. نصب‌کننده در [صفحهٔ انتشار](https://github.com/Abolfazlrwm/Chapar/releases/latest) است. امضای ناشر ندارد، پس SmartScreen هشدار می‌دهد؛ SHA-256 فایل را با `SHA256SUMS` مقایسه کن.
- **اندروید:** APK امضاشده در [صفحهٔ انتشار](https://github.com/Abolfazlrwm/Chapar/releases/latest) است و [سورس و راهنمای ساخت](android/README.md) هم در مخزن. هر نسخه روی شبیه‌ساز اندروید آزموده می‌شود، اما هنوز روی گوشی واقعی سنجیده نشده است.
- **حریم خصوصی:** گفتگوی عادی، گروه و کانال رمزگذاری سرتاسری ندارند. چت امن متنی با MLS آزمایشی است. حذف زمان‌دار نسخه‌های ذخیره‌شده در دستگاه‌ها، اعلان‌ها و پشتیبان‌ها را تضمینی پاک نمی‌کند.

## توسعه و انتشار

</div>

```sh
npm run typecheck
npm test
npm run test:installer
npm run installer:build
```

<div dir="rtl">

بستهٔ سرور در `dist/CHAPAR-Installer` ساخته می‌شود. این دستورها برنامه را عمومی نمی‌کنند. انتشار عمومی فقط با برچسب `installer-vX.Y.Z` روی گیت‌هاب و کلیدهای محفوظ در CI انجام می‌شود؛ [راهنمای انتشار](docs/RELEASE.fa.md) را ببین.

[راهنمای کاربر](docs/GUIDE-USER.fa.md) · [راهنمای انتشار](docs/RELEASE.fa.md) · [آزمون‌ها و محدودیت‌ها](docs/VERIFICATION.fa.md) · [یادداشت نسخه](docs/releases/1.17.0.fa.md) · [فهرست تغییرات](CHANGELOG.md) · [الهام‌ها و مراجع طراحی](docs/INSPIRATION.md)

## انتساب و مجوز

نام و نشان چاپار مستقل است. برای بازتوزیع، [مجوز غیرتجاری](LICENSE)، [اطلاعیهٔ لازم](NOTICE)، [سیاست نام و نشان](TRADEMARK.md)، [مجوزهای اجزای ثالث](THIRD-PARTY-NOTICES.md) و حق مؤلف فایل‌ها را حفظ کن. برای استفادهٔ تجاری به اجازهٔ جداگانه از صاحبان حقوق نیاز داری. پیش از عرضه، آزاد بودن نام را در بازار هدف بررسی کن.

</div>

---

### English

**Chapar 1.17.0** is an independent, noncommercial self-hosted messenger preview maintained by **Abolfazlrwm**, based on [Abraneh by DarkPoesidon](https://github.com/DarkPoesidon/Abraneh). This is not an official upstream release. Use Node.js 24, run `npm ci` then `npm run demo` from the project root, and open the printed loopback URL. Use only the fictional accounts printed by the demo. For a real installation, start with a separate, fresh server. Ordinary chats are not end-to-end encrypted. Release files come with a signed `SHA256SUMS` and GitHub build provenance, and the Android APK is signed with the project's own key; the Windows installer has no Authenticode signature yet.

1.16 is the first release built and published from this repository: screen sharing in video calls (web and Windows, no renegotiation, works without a camera), browsing an album's photos in the viewer with buttons, arrow keys and swipes, and automated GitHub builds that test the server on Linux, Windows and macOS, the interface in Chrome, the Windows app against a local server and the APK on an Android emulator. Releases carry `SHA256SUMS`, an Ed25519 signature and build provenance. 1.16.1 reopens a camera that stops on its own during a video call, or tells the person and lets the camera button reopen it, and fixes two photo editor bugs (a pause while typing lost the following characters; undo after a style change seemed to do nothing). 1.17 hands approved Android transfers to WorkManager, so uploads, downloads and saves continue after the app is closed and resume after a lost connection. Earlier versions from 1.8 are on the releases page as archives. [Download the latest release](https://github.com/Abolfazlrwm/Chapar/releases/latest).

1.15 adds transfers that continue after the app is closed and reopened (kept on the device only with consent, isolated per account and server), progressive music and video playback through short-lived single-file addresses, Telegram-style photo and video albums committed atomically, a non-destructive photo editor (crop, rotate, flip, draw, Persian and English text, undo, light output for slow links) and up to five accounts per device with unread totals and strict separation of drafts, caches, transfers, settings and notifications. No D1 migration beyond 0017. Run `npm run test:115` for the seven new browser scenarios.

1.14 adds resumable in-tab transfers, a per-chat memory cache, metered network controls, a bounded two-way reader, filtered global search and adaptive outgoing call quality. Upgrade the Worker and frontend together. No D1 changes beyond 0017. Run `npm run test:114` for the five browser scenarios in addition to the regular browser suite.

1.13 adds live browser invalidation, conditional list snapshots and bounded unread badges. Upgrade the server and the 0017 migration together. Run `npm run check:rows` for the local query benchmark. Browser checks require Chrome and Playwright Core.

[User guide](docs/GUIDE-USER.en.md) · [Operator guide](docs/GUIDE-ADMIN.en.md) · [Design references](docs/INSPIRATION.md) · [License](LICENSE) · [Required notice](NOTICE)

Required Notice: Copyright (c) 2026 DarkPoesidon. Abraneh (https://github.com/DarkPoesidon/Abraneh)
