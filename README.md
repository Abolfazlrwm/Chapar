<div align="center">

<img src="web/public/icon-192.png" width="96" height="96" alt="Chapar">

# چاپار · Chapar

**پیام‌رسان سریع، سبک و امن روی حساب رایگان Cloudflare**

[![CI](https://github.com/Abolfazlrwm/Chapar/actions/workflows/ci.yml/badge.svg)](https://github.com/Abolfazlrwm/Chapar/actions/workflows/ci.yml)
[![Apps](https://github.com/Abolfazlrwm/Chapar/actions/workflows/apps.yml/badge.svg)](https://github.com/Abolfazlrwm/Chapar/actions/workflows/apps.yml)
[![Release](https://img.shields.io/github/v/release/Abolfazlrwm/Chapar?label=release)](https://github.com/Abolfazlrwm/Chapar/releases/latest)
[![License: Proprietary](https://img.shields.io/badge/license-proprietary-c0392b)](LICENSE)
[![Rust](https://img.shields.io/badge/server-Rust%20%2B%20WebAssembly-dea584)](crates)

[دانلود](https://github.com/Abolfazlrwm/Chapar/releases/latest) ·
[معماری](docs/ARCHITECTURE.fa.md) ·
[راهنمای توسعه](docs/DEVELOPMENT.fa.md) ·
[API](docs/API.md) ·
[English](#english)

</div>

<div dir="rtl">

## چرا چاپار؟

- **سریع:** سرور با Rust به WebAssembly کامپایل می‌شود و روی لبهٔ شبکهٔ Cloudflare اجرا می‌شود.
- **سبک:** کل رابط وب حدود ۸۵ کیلوبایت، برنامهٔ ویندوز حدود ۱ مگابایت و برنامهٔ اندروید کمتر از ۱ مگابایت است.
- **بدون هزینه:** روی سهم رایگان Workers، D1 و Durable Objects کار می‌کند؛ بدون سرور اجاره‌ای و بدون کارت بانکی.
- **مناسب اینترنت ضعیف:** صف ارسال آفلاین، ادامهٔ بارگذاری از نقطهٔ قطع، همگام‌سازی افزایشی و اجرای آفلاین.

## امکانات

| | |
| --- | --- |
| 💬 **گفتگو** | دونفره، گروه تا هزار عضو، کانال عمومی با `#شناسه`، پیام‌های ذخیره‌شده |
| 🔒 **گفتگوی محرمانه** | رمزنگاری سرتاسری متن، عکس، فایل و صوت روی دستگاه؛ سرور فقط دادهٔ رمزشده می‌بیند؛ کد امنیتی |
| ✍️ **پیام** | پاسخ، ویرایش، حذف برای همه، رسید خواندن، «در حال نوشتن…» |
| 🖼 **رسانه** | آلبوم تا ۱۰ فایل، فایل تا ۱۰۰ مگابایت، پیام صوتی، پیش‌نمایش فوری، نمایشگر تمام‌صفحه |
| ▶️ **پخش تدریجی** | ویدئو و موسیقی پیش از دانلود کامل پخش و جابه‌جا می‌شوند |
| 🎵 **پخش‌کنندهٔ موسیقی** | صف پخش، تکرار، ترتیب تصادفی، سرعت، کنترل از صفحهٔ قفل |
| 🗂 **گالری** | رسانه، فایل، موسیقی، صوت و پیوندهای هر گفتگو |
| 📞 **تماس** | صوتی و تصویری نقطه‌به‌نقطه، اشتراک صفحه، نمایش وضعیت اتصال و تماس دوباره |
| ⭕ **استوری** | ۲۴ ساعته با فهرست بینندگان |
| 🤖 **ربات** | حساب ربات با توکن، WebSocket یا دریافت رویداد با HTTP |
| 🔔 **اعلان** | Web Push رمزنگاری‌شده، اعلان اندروید حتی وقتی برنامه بسته است، بی‌صدا کردن، پنهان کردن متن |
| 👥 **چندحسابی** | جابه‌جایی سریع بین حساب‌ها و مدیریت دستگاه‌ها |
| 🎨 **ظاهر** | ۸ تم: روشن، تیره، کهربایی، اقیانوسی، جنگلی، گلبهی، بنفش، نیمه‌شب |
| 🛡 **مدیریت** | آمار، مصرف فضا، جستجو و مسدودسازی کاربران |
| 💾 **پشتیبان** | دریافت همهٔ گفتگوها به‌صورت JSON و انتقال داده از نسخهٔ ۱ |

**تماس و انتشار محتوا:** برای گفتگو، ارسال فایل، استوری و انتشار در کانال به TURN نیازی نیست. تماس مستقیم
ممکن است روی بعضی شبکه‌ها برقرار نشود. در این حالت شبکهٔ دیگری را امتحان کنید و «تماس دوباره» را بزنید.
رلهٔ TURN اختیاری است و ارائه‌دهنده ممکن است برای آن کارت بانکی بخواهد یا هزینه بگیرد.

## دانلود

| سکو | فایل |
| --- | --- |
| ویندوز | `Chapar-<نسخه>-windows-x64-setup.exe` |
| اندروید | `Chapar-<نسخه>-android.apk` (جایگزین خودکار نسخهٔ ۱) |
| وب / PWA | همان نشانی سرور؛ قابل نصب روی گوشی و رایانه |

همه در [آخرین انتشار](https://github.com/Abolfazlrwm/Chapar/releases/latest) هستند. در اولین اجرای
برنامه‌ها نشانی سرور را وارد کنید.

## راه‌اندازی سرور

> استفاده و راه‌اندازی چاپار فقط با **اجازهٔ کتبی صاحب اثر** مجاز است ([مجوز](LICENSE)).

۱. در Cloudflare یک API Token با دسترسی Workers و D1 بسازید.
۲. در تنظیمات مخزن، Secretهای `CLOUDFLARE_API_TOKEN` و `CLOUDFLARE_ACCOUNT_ID` را بگذارید.
۳. در زبانهٔ Actions کار **deploy** را با نام کاربری مدیر اجرا کنید.
۴. نشانی `…workers.dev` را باز کنید و با همان نام کاربری مدیر ثبت‌نام کنید.

ساخت و استقرار روی GitHub انجام می‌شود و نیازی به نصب ابزار روی رایانه نیست. جزئیات و راه دستی در
[راهنمای توسعه](docs/DEVELOPMENT.fa.md) آمده است.

## انتقال از نسخهٔ ۱

```
npm run migrate:v1 -- --db <نام پایگاه نسخهٔ ۱> --to https://<سرور> --token <توکن مدیر>
```

حساب‌ها، گفتگوها و تاریخچهٔ پیام‌ها منتقل می‌شوند. برای امنیت، برای هر کاربر رمز تازه ساخته و در یک
فایل CSV ذخیره می‌شود. اجرای دوباره بی‌خطر است.

## فناوری

| بخش | فناوری |
| --- | --- |
| سرور | Rust، workers-rs، Cloudflare Workers، D1، Durable Objects (SQLite) |
| رابط وب | TypeScript، Preact، Service Worker، Web Crypto (ECDH P-256، HKDF، AES-256-GCM) |
| ویندوز | Tauri 2 (WebView2) |
| اندروید | Java، WebView با منبع امن داخلی، سرویس پیام‌رسانی پس‌زمینه (OkHttp WebSocket) |
| کیفیت | آزمون واحد Rust، آزمون سرتاسری روی WebAssembly، آزمون مرورگر Chrome، آزمون اعلان و دکمهٔ بازگشت روی شبیه‌ساز اندروید ۱۴ و ۱۶، CI در GitHub Actions |

## مستندات

[معماری](docs/ARCHITECTURE.fa.md) · [توسعه و استقرار](docs/DEVELOPMENT.fa.md) · [API](docs/API.md) ·
[امنیت](SECURITY.md) · [مشارکت](CONTRIBUTING.md) · [تغییرات](CHANGELOG.md)

## مجوز

**© ۲۰۲۶ Abolfazlrwm — همهٔ حقوق محفوظ است.** هرگونه استفاده، کپی، تغییر، انتشار یا راه‌اندازی فقط با اجازهٔ
کتبی صاحب اثر مجاز است. [متن مجوز](LICENSE)

</div>

---

## English

**Chapar** is a fast, lightweight messenger that runs on a free Cloudflare account. The server is
written in **Rust** and compiled to WebAssembly (Cloudflare Workers, D1 and Durable Objects); the
web client uses TypeScript and Preact; the Windows app uses Tauri; the Android app embeds the web
client in a secure WebView.

**Features:** direct chats, groups and public channels · replies, edits, read receipts, typing ·
resumable chunked uploads with range streaming · albums and a per-chat media gallery · music player
with a queue · voice/video calls and screen sharing (WebRTC) · stories · bots with a token API ·
encrypted Web Push · multiple accounts · eight themes · admin dashboard · JSON export · data import
from 1.x · offline-first client built for unreliable networks.

**Docs:** [Architecture](docs/ARCHITECTURE.fa.md) · [Development](docs/DEVELOPMENT.fa.md) ·
[API reference](docs/API.md) · [Security](SECURITY.md)

**License:** Copyright (c) 2026 Abolfazlrwm. **All rights reserved.** Any use, copying, modification,
hosting or distribution requires the owner's prior written permission — see [LICENSE](LICENSE).
