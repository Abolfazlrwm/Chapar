// Copyright (c) 2026 Abolfazlrwm
//! Input validation for every user-supplied field.

use crate::error::{ApiError, ApiResult};
use crate::limits::*;
use crate::text::{char_len, is_forbidden_inline, is_forbidden_multiline, normalize_multiline};

/// Lower-cases and validates a username.
pub fn username(raw: &str) -> ApiResult<String> {
    let name = raw.trim().to_ascii_lowercase();
    let len = name.len();
    if !(USERNAME_MIN..=USERNAME_MAX).contains(&len) {
        return Err(ApiError::bad_request(format!(
            "Username must be {USERNAME_MIN}-{USERNAME_MAX} characters"
        )));
    }
    let bytes = name.as_bytes();
    if !bytes[0].is_ascii_lowercase() {
        return Err(ApiError::bad_request("Username must start with a letter"));
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
    {
        return Err(ApiError::bad_request(
            "Username may contain only a-z, 0-9 and underscore",
        ));
    }
    if name.ends_with('_') || name.contains("__") {
        return Err(ApiError::bad_request(
            "Username cannot end with or repeat underscores",
        ));
    }
    Ok(name)
}

fn single_line(raw: &str, field: &str, max: usize) -> ApiResult<String> {
    let value = raw.trim().to_string();
    let len = char_len(&value);
    if len == 0 || len > max {
        return Err(ApiError::bad_request(format!(
            "{field} must be 1-{max} characters"
        )));
    }
    if value.chars().any(is_forbidden_inline) {
        return Err(ApiError::bad_request(format!(
            "{field} contains invalid characters"
        )));
    }
    Ok(value)
}

pub fn display_name(raw: &str) -> ApiResult<String> {
    single_line(raw, "Display name", DISPLAY_NAME_MAX)
}

pub fn group_title(raw: &str) -> ApiResult<String> {
    single_line(raw, "Group title", GROUP_TITLE_MAX)
}

/// Device names are optional; an invalid one falls back to a neutral label.
pub fn device_name(raw: Option<&str>) -> String {
    raw.and_then(|value| single_line(value, "Device name", DEVICE_NAME_MAX).ok())
        .unwrap_or_else(|| "Unknown device".to_string())
}

pub fn password(raw: &str) -> ApiResult<()> {
    let len = raw.len();
    if !(PASSWORD_MIN_BYTES..=PASSWORD_MAX_BYTES).contains(&len) {
        return Err(ApiError::bad_request(format!(
            "Password must be {PASSWORD_MIN_BYTES}-{PASSWORD_MAX_BYTES} bytes"
        )));
    }
    Ok(())
}

pub fn message_text(raw: &str) -> ApiResult<String> {
    let value = normalize_multiline(raw);
    let len = char_len(&value);
    if len == 0 {
        return Err(ApiError::bad_request("Message text cannot be empty"));
    }
    if len > MESSAGE_TEXT_MAX {
        return Err(ApiError::bad_request(format!(
            "Message text must be at most {MESSAGE_TEXT_MAX} characters"
        )));
    }
    if value.chars().any(is_forbidden_multiline) {
        return Err(ApiError::bad_request(
            "Message text contains invalid characters",
        ));
    }
    Ok(value)
}

/// Public channel handle: the username rules.
pub fn handle(raw: &str) -> ApiResult<String> {
    username(raw.trim().trim_start_matches('#')).map_err(|_| {
        ApiError::bad_request(
            "Channel handle must be 3-32 characters of a-z, 0-9 and _, starting with a letter",
        )
    })
}

/// Bot usernames follow the username rules and end with `bot`.
pub fn bot_username(raw: &str) -> ApiResult<String> {
    let name = username(raw)?;
    if name.ends_with("bot") {
        Ok(name)
    } else {
        Err(ApiError::bad_request("Bot usernames must end with \"bot\""))
    }
}

pub const SIGNAL_KINDS: &[&str] = &[
    "ring", "accept", "decline", "busy", "offer", "answer", "ice", "hangup", "media",
];

pub fn signal_kind(raw: &str) -> ApiResult<String> {
    if SIGNAL_KINDS.contains(&raw) {
        Ok(raw.to_string())
    } else {
        Err(ApiError::bad_request("Unknown signal kind"))
    }
}

/// Optional caption for messages that carry attachments.
pub fn caption(raw: Option<&str>) -> ApiResult<Option<String>> {
    match raw.map(normalize_multiline) {
        None => Ok(None),
        Some(value) if value.is_empty() => Ok(None),
        Some(value) => message_text(&value).map(Some),
    }
}

/// Client-generated idempotency key: 8-64 chars of `[A-Za-z0-9_-]`.
pub fn client_id(raw: &str) -> ApiResult<String> {
    let ok = (8..=64).contains(&raw.len())
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(raw.to_string())
    } else {
        Err(ApiError::bad_request(
            "client_id must be 8-64 characters of A-Z, a-z, 0-9, - or _",
        ))
    }
}

/// Clamps a requested page size.
pub fn page_limit(requested: Option<u32>) -> u32 {
    requested.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX)
}

/// Prefix search term for usernames; returns `None` when too short to search.
pub fn search_prefix(raw: &str) -> Option<String> {
    let term = raw.trim().trim_start_matches('@').to_ascii_lowercase();
    let valid = !term.is_empty()
        && term.len() <= USERNAME_MAX
        && term
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    valid.then_some(term)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usernames() {
        assert_eq!(username("  Ali_Reza9 ").unwrap(), "ali_reza9");
        for bad in [
            "ab",
            "9abc",
            "a-b-c",
            "abc_",
            "a__b",
            "علی",
            &"a".repeat(33),
        ] {
            assert!(username(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn display_names() {
        assert_eq!(display_name("  ابوالفضل  ").unwrap(), "ابوالفضل");
        assert!(display_name("   ").is_err());
        assert!(display_name("a\nb").is_err());
        assert!(display_name("evil\u{202E}txt").is_err());
        assert!(display_name(&"ب".repeat(64)).is_ok());
        assert!(display_name(&"ب".repeat(65)).is_err());
    }

    #[test]
    fn passwords_are_bounded_in_bytes() {
        assert!(password("1234567").is_err());
        assert!(password("12345678").is_ok());
        assert!(password(&"x".repeat(257)).is_err());
    }

    #[test]
    fn message_texts() {
        assert_eq!(message_text(" سلام\r\nخوبی؟ ").unwrap(), "سلام\nخوبی؟");
        assert!(message_text(" \n ").is_err());
        assert!(message_text(&"a".repeat(4096)).is_ok());
        assert!(message_text(&"a".repeat(4097)).is_err());
        assert!(message_text("bell\u{0007}").is_err());
    }

    #[test]
    fn handles_and_bots() {
        assert_eq!(handle("#Chapar_News").unwrap(), "chapar_news");
        assert!(handle("#1x").is_err());
        assert_eq!(bot_username("weather_bot").unwrap(), "weather_bot");
        assert!(bot_username("weather").is_err());
        assert!(signal_kind("offer").is_ok());
        assert!(signal_kind("rm -rf").is_err());
    }

    #[test]
    fn captions() {
        assert_eq!(caption(None).unwrap(), None);
        assert_eq!(caption(Some("  \n ")).unwrap(), None);
        assert_eq!(caption(Some(" عکس ")).unwrap().as_deref(), Some("عکس"));
        assert!(caption(Some(&"a".repeat(4097))).is_err());
    }

    #[test]
    fn client_ids() {
        assert!(client_id("abcDEF12-_").is_ok());
        assert!(client_id("short").is_err());
        assert!(client_id("has space!").is_err());
    }

    #[test]
    fn pages_and_search() {
        assert_eq!(page_limit(None), 50);
        assert_eq!(page_limit(Some(0)), 1);
        assert_eq!(page_limit(Some(10_000)), 200);
        assert_eq!(search_prefix(" @Ali ").as_deref(), Some("ali"));
        assert_eq!(search_prefix(""), None);
        assert_eq!(search_prefix("a%"), None);
    }
}
