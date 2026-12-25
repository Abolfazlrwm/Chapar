// Copyright (c) 2026 Abolfazlrwm
//! Service limits. Keep in sync with docs/ARCHITECTURE.fa.md.

pub const USERNAME_MIN: usize = 3;
pub const USERNAME_MAX: usize = 32;
pub const DISPLAY_NAME_MAX: usize = 64;
pub const PASSWORD_MIN_BYTES: usize = 8;
pub const PASSWORD_MAX_BYTES: usize = 256;
pub const MESSAGE_TEXT_MAX: usize = 4096;
pub const GROUP_TITLE_MAX: usize = 128;
pub const DEVICE_NAME_MAX: usize = 64;
pub const GROUP_INITIAL_MEMBERS_MAX: usize = 200;
pub const GROUP_MEMBERS_MAX: i64 = 1000;
pub const REQUEST_BODY_MAX_BYTES: usize = 64 * 1024;
pub const PAGE_DEFAULT: u32 = 50;
pub const PAGE_MAX: u32 = 200;
pub const SEARCH_RESULTS_MAX: u32 = 20;
pub const PREVIEW_MAX_CHARS: usize = 120;
/// Size of an end-to-end encrypted message envelope.
pub const ENCRYPTED_MAX_BYTES: usize = 48 * 1024;
/// Device keys kept per account (oldest beyond this are dropped).
pub const DEVICE_KEYS_MAX: i64 = 50;

pub const SESSION_TTL_MS: i64 = 90 * 24 * 60 * 60 * 1000;
/// A session's `last_seen_at`/`expires_at` are rewritten at most this often.
pub const SESSION_TOUCH_INTERVAL_MS: i64 = 24 * 60 * 60 * 1000;

pub const LOGIN_MAX_FAILURES: i64 = 10;
pub const LOGIN_MAX_FAILURES_PER_IP: i64 = 100;
pub const LOGIN_WINDOW_MS: i64 = 15 * 60 * 1000;
pub const LOGIN_LOCK_MS: i64 = 15 * 60 * 1000;

pub const PASSWORD_ITERATIONS: u32 = 100_000;
pub const PASSWORD_SALT_BYTES: usize = 16;
pub const PASSWORD_HASH_BYTES: usize = 32;

/// Inbox deliveries performed inline while handling a message.
pub const FANOUT_INLINE: usize = 16;
/// Inbox deliveries performed per alarm invocation for larger groups.
pub const FANOUT_BATCH: usize = 40;
pub const INBOX_EVENTS_KEPT: i64 = 1000;
pub const INBOX_EVENT_TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;
