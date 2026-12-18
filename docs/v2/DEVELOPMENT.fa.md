# توسعهٔ چاپار ۲

## پیش‌نیازها

- Rust پایدار (۱٫۸۰ یا جدیدتر) با هدف `wasm32-unknown-unknown`:
  `rustup target add wasm32-unknown-unknown`
- `worker-build` نسخهٔ 0.9.0:
  `cargo install worker-build --version 0.9.0 --locked`
- Node.js 24 و وابستگی‌های npm مخزن (`npm ci`).

> روی ویندوز بدون Visual Studio می‌توان از toolchain
> `stable-x86_64-pc-windows-gnu` استفاده کرد؛ اگر نصب `worker-build` به `dlltool` نیاز
> داشت، باینری آمادهٔ آن را از انتشارهای cargo-quickinstall بگیرید.

## دستورها

| دستور | کار |
| --- | --- |
| `cargo test -p chapar-core` | آزمون‌های واحد منطق خالص |
| `npm run build:v2` | ساخت Worker (خروجی در `crates/server/build/`) |
| `npm run test:v2` | آزمون سرتاسری روی خروجی WASM در Miniflare |
| `npm run build:web` | ساخت رابط وب در `web/dist/` |
| `npm run typecheck:web` | بررسی نوع TypeScript |
| `npm run test:web` | آزمون مرورگر (Chrome؛ مسیر با `CHROME_PATH`) |
| `cargo fmt --all` | قالب‌بندی |
| `cargo clippy -p chapar-server --target wasm32-unknown-unknown` | بررسی کیفیت کد سرور |

## اجرای محلی

```
cd crates/server
copy .dev.vars.example .dev.vars
npx wrangler d1 migrations apply chapar-v2 --local
npm run build:web --prefix ../..
npx wrangler dev
```

سپس `http://localhost:8787/v2/health` باید `{"ok":true,...}` برگرداند.

## استقرار رایگان از GitHub (پیشنهادی)

در تنظیمات مخزن دو Secret بگذارید: `CLOUDFLARE_API_TOKEN` (دسترسی Workers Scripts و D1) و
`CLOUDFLARE_ACCOUNT_ID`. سپس در Actions کار **deploy** را اجرا کنید. اسکریپت
`scripts/v2/deploy.mjs` پایگاه D1 را می‌سازد یا پیدا می‌کند، مهاجرت‌ها را اعمال می‌کند، رابط وب و
Worker را می‌سازد و منتشر می‌کند و کلیدهای لازم را خودکار تولید می‌کند.

## انتشار نسخه

برچسب `v2.x.y` را push کنید؛ CI نصب‌کنندهٔ ویندوز و APK اندروید را می‌سازد و همراه
`SHA256SUMS.txt` و کد منبع به Release پیوست می‌کند.

## استقرار دستی روی Cloudflare

```
cd crates/server
npx wrangler d1 create chapar-v2            # شناسهٔ چاپ‌شده را در wrangler.toml بگذارید
npx wrangler d1 migrations apply chapar-v2 --remote
npx wrangler secret put MEDIA_SIGNING_KEY   # دست‌کم ۳۲ نویسهٔ تصادفی
node ../../scripts/v2/generate-vapid.mjs   # برای اعلان‌ها (اختیاری)
npm run build:web --prefix ../..
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler deploy
```

همهٔ اجزا (Workers، D1، Durable Objects با SQLite) در پلن رایگان Cloudflare در دسترس‌اند.

## ساختار کد

| مسیر | محتوا |
| --- | --- |
| `crates/core/src/validate.rs` | قواعد ورودی (نام کاربری، متن پیام، …) |
| `crates/core/src/ids.rs` | شناسه‌های مرتب‌شدنی بر اساس زمان |
| `crates/core/src/token.rs` | توکن نشست و هش آن |
| `crates/core/src/password.rs` | قالب هش رمز و PBKDF2 مرجع |
| `crates/core/src/throttle.rs` | محدودسازی تلاش ورود |
| `crates/core/src/media.rs` | قواعد فایل، تکه، بازهٔ بایت، پیوند امضاشده |
| `crates/core/src/push.rs` | رمزنگاری Web Push و امضای VAPID |
| `crates/core/src/protocol.rs` | قالب‌های JSON و پروتکل لحظه‌ای |
| `crates/server/src/routes.rs` | مسیرهای API |
| `crates/server/src/store.rs` | پرس‌وجوهای D1 |
| `crates/server/src/conversation.rs` | Durable Object گفتگو |
| `crates/server/src/inbox.rs` | Durable Object صندوق و WebSocket |
| `crates/server/src/media_store.rs` | Durable Object ذخیرهٔ تکه‌ای فایل |
| `crates/server/src/media_api.rs` | مسیرهای رسانه، آلبوم و گالری |
| `crates/server/src/push.rs` | اشتراک و ارسال اعلان |
| `crates/server/migrations/` | طرح پایگاه D1 |
| `tests/v2/` | آزمون‌های سرتاسری |

| `web/src/client.ts` | وضعیت برنامه، صف ارسال، رویدادهای زنده |
| `web/src/ui/` | اجزای رابط کاربری |
