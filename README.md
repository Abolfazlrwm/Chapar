<div dir="rtl">

# چاپار

**پیام‌رسان سریع، سبک و امن که روی حساب رایگان کلادفلرِ خودت اجرا می‌شود.**

سرور با **Rust** (WebAssembly روی Cloudflare Workers)، رابط وب با TypeScript، برنامهٔ دسکتاپ با
Tauri و برنامهٔ اندروید سبک — همه با یک کد مشترک و بدون هزینه.

## امکانات

- **گفتگو:** دونفره، گروه تا هزار عضو، کانال عمومی با `#شناسه`، «پیام‌های ذخیره‌شده»
- **پیام:** پاسخ، ویرایش، حذف برای همه، رسید خواندن (✓✓)، «در حال نوشتن…»، پیوندهای قابل کلیک
- **رسانه:** آلبوم تا ۱۰ عکس/ویدئو، فایل تا ۱۰۰ مگابایت، پیام صوتی، پیش‌نمایش فوری، نمایشگر تمام‌صفحه
- **پخش تدریجی:** ویدئو و موسیقی پیش از دانلود کامل پخش و جابه‌جا می‌شوند
- **پخش‌کنندهٔ موسیقی** با صف، تکرار، ترتیب تصادفی، سرعت و کنترل از صفحهٔ قفل
- **گالری** رسانه، فایل، موسیقی، پیام صوتی و پیوندهای هر گفتگو (مثل تلگرام)
- **تماس صوتی و تصویری** نقطه‌به‌نقطه و **اشتراک صفحه**
- **استوری** ۲۴ ساعته با فهرست بینندگان
- **ربات و API توسعه‌دهندگان** با توکن، WebSocket یا `GET /v2/updates`
- **اعلان** (Web Push رمزنگاری‌شده)، بی‌صدا کردن هر گفتگو، پنهان کردن متن در اعلان
- **چندحسابی** با جابه‌جایی سریع، مدیریت دستگاه‌ها، ۸ تم (روشن، تیره، کهربایی، اقیانوسی، جنگلی، گلبهی، بنفش، نیمه‌شب)
- **پنل مدیریت:** آمار، مصرف فضا، جستجو و مسدودسازی کاربران
- **پشتیبان‌گیری** از همهٔ گفتگوها (JSON) و **انتقال داده از نسخهٔ ۱**

## مناسب اینترنت ضعیف

- پیامی که بدون اینترنت نوشته شود در صف می‌ماند و پس از اتصال **بدون تکرار** ارسال می‌شود.
- پس از قطع و وصل فقط رویدادهای جاافتاده دریافت می‌شود؛ ویرایش‌ها و حذف‌ها هم همگام می‌شوند.
- بارگذاری فایل تکه‌تکه است و از همان جایی که قطع شد ادامه پیدا می‌کند.
- فهرست گفتگوها و پیام‌های اخیر روی دستگاه ذخیره می‌شود؛ برنامه آفلاین هم باز می‌شود.
- کل رابط وب حدود ۸۵ کیلوبایت است.

## راه‌اندازی

> استفاده و راه‌اندازی چاپار فقط با **اجازهٔ کتبی صاحب اثر** مجاز است ([مجوز](LICENSE)). مراحل زیر برای
> صاحب اثر و کسانی است که اجازه گرفته‌اند.

۱. در کلادفلر یک API Token با دسترسی Workers و D1 بساز و در تنظیمات مخزن دو Secret بگذار:
`CLOUDFLARE_API_TOKEN` و `CLOUDFLARE_ACCOUNT_ID`.
۲. در زبانهٔ Actions، کار **deploy** را اجرا کن و نام کاربری مدیر را بنویس.
۳. نشانی `…workers.dev` چاپ‌شده را باز کن و با همان نام کاربری مدیر ثبت‌نام کن.

ساخت و استقرار کاملاً روی GitHub انجام می‌شود و چیزی روی رایانه‌ات دانلود نمی‌شود. راه دستی:
[راهنمای توسعه](docs/v2/DEVELOPMENT.fa.md).

## برنامه‌ها

- **وب/PWA:** همان نشانی سرور؛ قابل نصب روی گوشی و رایانه.
- **ویندوز:** نصب‌کنندهٔ Tauri (حدود ۱۰ مگابایت).
- **اندروید:** APK سبک؛ جایگزین خودکار نسخهٔ ۱.
- هر دو در صفحهٔ Releases منتشر می‌شوند. در اولین اجرا نشانی سرورت را وارد کن.

## انتقال از نسخهٔ ۱

```
node scripts/v2/migrate-v1.mjs --db <نام پایگاه نسخهٔ ۱> --to https://<سرور-نسخه-۲> --token <توکن مدیر>
```

حساب‌ها، گفتگوها و تاریخچهٔ پیام‌ها منتقل می‌شوند. به‌دلیل امنیت، برای هر کاربر رمز تازه ساخته
و در یک فایل CSV ذخیره می‌شود تا مدیر آن را به صاحبش بدهد. اجرای دوباره بی‌خطر است.

## مستندات

- [معماری و API](docs/v2/ARCHITECTURE.fa.md)
- [توسعه، آزمون و استقرار](docs/v2/DEVELOPMENT.fa.md)
- [امنیت](SECURITY.md) · [مشارکت](CONTRIBUTING.md) · [تغییرات](CHANGELOG.md)

مجوز: **همهٔ حقوق محفوظ** — © ۲۰۲۶ Abolfazlrwm. هرگونه استفاده، کپی، تغییر یا انتشار فقط با اجازهٔ کتبی. [متن مجوز](LICENSE)

## کیفیت

آزمون واحد Rust، آزمون سرتاسری سرور روی خروجی واقعی WebAssembly (حساب، پیام، رسانه، اعلان، کانال،
ربات، استوری، تماس، مدیریت، انتقال)، و آزمون مرورگر واقعی Chrome با دو کاربر؛ همه در هر تغییر روی
GitHub Actions اجرا می‌شوند.

</div>

---

# Chapar

A fast, lightweight messenger that runs on your own free Cloudflare account. The server is written
in **Rust** (WebAssembly on Cloudflare Workers with D1 and Durable Objects), the web client in
TypeScript/Preact, the desktop app with Tauri, plus a small Android app.

Highlights: direct chats, groups and public channels; replies, edits, read receipts and typing
indicators; resumable chunked uploads with range streaming; albums and a per-chat media gallery;
music player with a queue; voice/video calls and screen sharing (WebRTC); stories; bots with a
token API; encrypted Web Push; multiple accounts; eight themes; admin dashboard; JSON export; and an
offline-first client designed for unreliable networks.

Deployment runs from GitHub Actions (**deploy**) with `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` secrets, for the owner and authorized licensees only. See [ARCHITECTURE](docs/v2/ARCHITECTURE.fa.md) and
[DEVELOPMENT](docs/v2/DEVELOPMENT.fa.md).

Copyright (c) 2026 Abolfazlrwm. **All rights reserved.** Any use, copying, modification or
distribution requires the owner's written permission — see [LICENSE](LICENSE).
