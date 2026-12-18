# Changelog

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
