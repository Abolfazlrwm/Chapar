// Copyright (c) 2026 Abolfazlrwm
//! Pure, platform-independent logic for Chapar 2.
//!
//! Nothing in this crate performs I/O, reads the clock or generates randomness;
//! callers pass those in so every rule here is deterministic and unit-testable.

pub mod error;
pub mod ice;
pub mod ids;
pub mod limits;
pub mod media;
pub mod password;
pub mod protocol;
pub mod push;
pub mod text;
pub mod throttle;
pub mod token;
pub mod validate;

pub use error::{ApiError, ErrorCode};

/// Version reported by `GET /v2/health`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
