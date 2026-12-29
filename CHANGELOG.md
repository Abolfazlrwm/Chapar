# Changelog

## Unreleased

- مجوز چاپار به [MIT](LICENSE) تغییر کرد.

**License:** Chapar is now released under the MIT License.

## 2.2.2 — دکمهٔ بازگشت در Android 16

- در Android 16، دکمه یا حرکت بازگشت داخل یک گفتگو کل برنامه را می‌بست. حالا به فهرست گفتگوها برمی‌گردد.
- بازگشت در Android 15 و قدیمی‌تر مثل قبل کار می‌کند. نسخهٔ ویندوز و سرور تغییری در رفتار ندارند.

**Android:** on Android 16, back inside a chat returns to the chat list instead of closing the app. Android 15 and older, the Windows app and the server behave as before.

## 2.2.1 — وضعیت روشن‌تر تماس صوتی و تصویری

- اگر تماس بعد از پاسخ تا ۲۵ ثانیه وصل نشود، چاپار به‌جای انتظار نامحدود، پیام «تماس روی این شبکه برقرار نشد» و راهنمای کوتاه نشان می‌دهد.
- قطع موقت شبکه تا ۱۲ ثانیه فرصت بازیابی دارد. پس از برگشت ارتباط، زمان تماس از ابتدا شمارش نمی‌شود.
- خطاهای دوربین، میکروفون و برقراری تماس از رد تماس یا بی‌پاسخ ماندن آن جدا هستند. تماس دوباره فقط با انتخاب تماس‌گیرنده انجام می‌شود.
- این تغییر نیازی به فعال‌سازی TURN ندارد. تماس مستقیم همچنان ممکن است روی برخی شبکه‌ها برقرار نشود. پیام‌رسانی و انتشار محتوا به TURN وابسته نیستند.

**Web, Android and Windows:** clearer call errors, a bounded setup time, short disconnection recovery and manual redial. No new service is required.

## 2.2.0 — Calls everywhere and account security

- **Calls behind strict networks**: built-in support for Cloudflare Realtime TURN (free up to
  1,000 GB a month). The server issues one-day relay credentials per call; enable it with
  `npm run turn -- <key id> <token>`, no app update needed.
- **Change password** in Settings (`POST /v2/me/password`); every other device is signed out.
- **Windows code signing ready**: the installer is signed automatically once a certificate is
  added as the `WINDOWS_CERTIFICATE` secret.
- More reliable Windows builds (cached bundler tools, retries).
- Android background notifications are verified on an Android 14 emulator in CI before every release.

## 2.1.0 — Secret chats and Android background notifications

- **Secret chats**: end-to-end encrypted direct conversations. Text, photos, videos, files and voice
  notes are encrypted on the device (ECDH P-256, HKDF-SHA-256, AES-256-GCM via Web Crypto); the
  server stores only ciphertext. Multi-device, a 60-digit safety code, no edits, nothing written to
  disk in readable form. New `PUT /v2/keys`, `GET /v2/keys/{account_id}` and `kind: "secret"`.
- **Android**: a native background service keeps a light live connection and shows message
  notifications while the app is closed (grouped lines, mute and preview settings respected,
  cancelled when read elsewhere, opens the right account and chat). Starts after reboot and updates;
  can be turned off in Settings. No Google Play Services needed.
- Developer API reference (`docs/API.md`), app version in Settings, repository automation.

## 2.0.0 — Chapar 2

A complete rewrite. Every component is new: the Rust server, the TypeScript web client, the
Tauri desktop app and the Android app.

- Rust/WebAssembly server on Cloudflare Workers, D1 and Durable Objects (free plan).
- Accounts, sessions with device management, login throttling, PBKDF2 password hashes.
- Direct chats, groups, public channels, saved messages.
- Idempotent sending, resumable live stream, incremental sync of edits and deletions.
- Resumable chunked media uploads, range streaming, signed links, albums, shared-media gallery.
- Encrypted Web Push (RFC 8291/8292), per-chat mute, preview privacy.
- Voice/video calls and screen sharing over WebRTC.
- Stories, bots with a token and polling API, admin dashboard, JSON export.
- Offline-first web client: queued sending, cached chats, service worker shell, 8 themes.
- Multiple accounts per device.
- Windows installer (Tauri) and Android app built in CI; the Android app updates 1.x installs.
- Migration tool for data from 1.x.
