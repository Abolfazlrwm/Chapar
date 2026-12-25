# توسعه، ساخت و استقرار چاپار

## پیش‌نیازها

- Node.js 24 و `npm ci`
- Rust پایدار با هدف WebAssembly: `rustup target add wasm32-unknown-unknown`
- `worker-build` نسخهٔ 0.9.0: `cargo install worker-build --version 0.9.0 --locked`
- برای آزمون مرورگر: Google Chrome (مسیر دلخواه با `CHROME_PATH`)

## دستورها

| دستور | کار |
| --- | --- |
| `npm run build:server` | ساخت Worker در `crates/server/build/` |
| `npm run build:web` | ساخت رابط وب در `web/dist/` |
| `npm run typecheck:web` | بررسی نوع TypeScript |
| `npm run test:core` | آزمون‌های واحد Rust |
| `npm test` | آزمون سرتاسری سرور روی خروجی واقعی WebAssembly (Miniflare) |
| `npm run test:web` | آزمون مرورگر واقعی با دو کاربر |
| `npm run deploy` | استقرار روی Cloudflare (پایین را ببینید) |
| `npm run migrate:v1` | انتقال داده از نسخهٔ ۱ |
| `npm run vapid` | تولید کلید اعلان (VAPID) |
| `npm run turn -- <id> <token>` | فعال‌سازی TURN کلادفلر برای تماس |
| `apps/android/gradlew connectedDebugAndroidTest` | آزمون سرویس اعلان و دکمهٔ بازگشت روی گوشی یا شبیه‌ساز اندروید |
| `cargo fmt --all` | قالب‌بندی کد Rust |
| `cargo clippy -p chapar-server --target wasm32-unknown-unknown -- -D warnings` | بررسی کیفیت کد سرور |

## اجرای محلی

```
npm ci
npm run build:web
cd crates/server
copy .dev.vars.example .dev.vars
npx wrangler d1 migrations apply chapar --local
npx wrangler dev
```

سپس `http://localhost:8787` را باز کنید؛ `http://localhost:8787/v2/health` باید `{"ok":true,...}` برگرداند.

## استقرار از GitHub (پیشنهادی)

۱. در Cloudflare یک API Token با دسترسی «Workers Scripts: Edit» و «D1: Edit» بسازید.
۲. در Settings → Secrets and variables → Actions دو Secret بگذارید: `CLOUDFLARE_API_TOKEN` و
`CLOUDFLARE_ACCOUNT_ID`.
۳. در Actions کار **deploy** را با نام کاربری مدیر اجرا کنید.

اسکریپت `scripts/deploy.mjs` پایگاه D1 را پیدا می‌کند یا می‌سازد، مهاجرت‌ها را اعمال می‌کند، رابط وب و
Worker را می‌سازد و منتشر می‌کند و کلیدهای لازم (`MEDIA_SIGNING_KEY`، `VAPID_PRIVATE_KEY`) را خودکار
تولید می‌کند. اجرای دوباره بی‌خطر است و کلیدهای موجود را تغییر نمی‌دهد.

## تنظیمات سرور

| نام | نوع | کار |
| --- | --- | --- |
| `MEDIA_SIGNING_KEY` | Secret (اجباری) | امضای پیوند موقت فایل‌ها؛ دست‌کم ۳۲ نویسه |
| `VAPID_PRIVATE_KEY` | Secret | فعال‌سازی اعلان |
| `VAPID_SUBJECT` | Secret/Var | نشانی تماس برای سرویس اعلان، مثل `mailto:you@example.com` |
| `ADMIN_USERNAMES` | Secret/Var | نام کاربری مدیران، جدا با ویرگول |
| `TURN_KEY_ID`، `TURN_KEY_API_TOKEN` | Secret | TURN کلادفلر برای تماس پشت شبکه‌های محدود (با `npm run turn`) |
| `TURN_URLS`، `TURN_USERNAME`، `TURN_CREDENTIAL` | Secret | یا یک سرور TURN دیگر با اعتبار ثابت |

## انتشار نسخه

۱. شمارهٔ نسخه را در `package.json`، `Cargo.toml`، `apps/desktop/src-tauri/tauri.conf.json`،
`apps/desktop/src-tauri/Cargo.toml` و `apps/android/app/build.gradle` (`versionName` و `versionCode`) بالا ببرید.
۲. بخش تازه را در `CHANGELOG.md` بنویسید.
۳. برچسب `vX.Y.Z` را push کنید. کار **apps** نصب‌کنندهٔ ویندوز و APK امضاشدهٔ اندروید را می‌سازد و همراه
`SHA256SUMS.txt` و کد منبع در Release منتشر می‌کند.

امضای APK از Secretهای `ANDROID_KEYSTORE_B64`، `ANDROID_KEYSTORE_PASSWORD`، `ANDROID_KEY_ALIAS` و
`ANDROID_KEY_PASSWORD` خوانده می‌شود.

## ساختار کد

| مسیر | محتوا |
| --- | --- |
| `crates/core/src/validate.rs` | قواعد ورودی |
| `crates/core/src/ids.rs` | شناسه‌های مرتب‌شدنی بر اساس زمان |
| `crates/core/src/token.rs`، `password.rs`، `throttle.rs` | نشست، هش رمز و محدودسازی ورود |
| `crates/core/src/media.rs` | قواعد فایل، تکه، بازهٔ بایت و پیوند امضاشده |
| `crates/core/src/push.rs` | رمزنگاری Web Push و امضای VAPID |
| `crates/core/src/protocol.rs` | قالب‌های JSON و رویدادهای لحظه‌ای |
| `crates/server/src/routes.rs` | مسیرهای اصلی API |
| `crates/server/src/media_api.rs` | رسانه، آلبوم و گالری |
| `crates/server/src/social.rs` | کانال، استوری، تماس و دریافت رویداد |
| `crates/server/src/admin.rs` | ربات‌ها و پنل مدیریت |
| `crates/server/src/import.rs` | ورود داده از نسخهٔ ۱ |
| `crates/server/src/conversation.rs`، `inbox.rs`، `media_store.rs` | Durable Objectها |
| `crates/server/migrations/` | طرح پایگاه D1 |
| `web/src/client.ts` | وضعیت برنامه، صف ارسال، رویدادهای زنده |
| `web/src/call.ts`، `player.ts`، `upload.ts` | تماس، پخش‌کننده و بارگذاری |
| `web/src/ui/` | اجزای رابط کاربری |
| `apps/desktop/src-tauri/` | برنامهٔ ویندوز |
| `apps/android/` | برنامهٔ اندروید |
| `tests/` | آزمون‌های سرتاسری |

## تماس پشت شبکه‌های محدود (TURN)

تماس‌ها به‌طور پیش‌فرض مستقیم و با STUN هستند. برای پیام‌ها، کانال‌ها، فایل‌ها و استوری نیازی به رله نیست.
بعضی شبکه‌ها اتصال مستقیم تماس را محدود می‌کنند. **اگر کارت بانکی ندارید یا نمی‌خواهید هزینه کنید، از این بخش بگذرید.**
حتی برای سهمیهٔ رایگان رله ممکن است واردکردن روش پرداخت لازم باشد و مصرف بیشتر هزینه داشته باشد.
فقط در صورت تصمیم به فعال‌سازی رله و پس از بررسی شرایط پرداخت ارائه‌دهنده:

1. در داشبورد Cloudflare به **Realtime → TURN Server** بروید و **Create** را بزنید.
2. شناسهٔ کلید (Turn Token ID) و توکن API آن را بردارید.
3. اجرا کنید:

   ```
   npm run turn -- <Turn Token ID> <API Token>
   ```

اسکریپت ابتدا کلید را با کلادفلر آزمایش می‌کند و سپس آن را به‌صورت Secret روی Worker ذخیره می‌کند. سرور برای
هر تماس اعتبار یک‌روزه می‌سازد، پس خود کلید هرگز به برنامه‌ها نمی‌رسد. به‌روزرسانی برنامه‌ها لازم نیست.

## امضای دیجیتال نصب‌کنندهٔ ویندوز

برای حذف هشدار SmartScreen، یک گواهی امضای کد (Authenticode، ترجیحاً از نوع OV یا EV) لازم است. این گواهی
رایگان نیست. پس از تهیهٔ فایل `.pfx`:

1. محتوای آن را به base64 تبدیل کنید: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.pfx"))`
2. در تنظیمات مخزن دو Secret بسازید: `WINDOWS_CERTIFICATE` (خروجی بالا) و `WINDOWS_CERTIFICATE_PASSWORD`.

از آن پس کار `apps` برنامه و نصب‌کننده را خودکار امضا می‌کند و برچسب زمانی می‌زند. بدون این دو Secret، ساخت
مثل قبل و بدون امضا انجام می‌شود.
