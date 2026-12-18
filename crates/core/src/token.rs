// Copyright (c) 2026 Abolfazlrwm
//! Opaque session tokens. Only the SHA-256 digest is ever stored.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};

pub const TOKEN_PREFIX: &str = "chp2_";
const TOKEN_BODY_LEN: usize = 43;

pub fn make_token(random: [u8; 32]) -> String {
    format!("{TOKEN_PREFIX}{}", URL_SAFE_NO_PAD.encode(random))
}

pub fn is_token(raw: &str) -> bool {
    raw.strip_prefix(TOKEN_PREFIX).is_some_and(|body| {
        body.len() == TOKEN_BODY_LEN
            && body
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

/// Lower-case hex SHA-256 of the token, used as the database key.
pub fn hash_token(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

/// Extracts the token from an `Authorization: Bearer ...` header value.
pub fn from_authorization(header: Option<&str>) -> Option<&str> {
    let value = header?.trim();
    let (scheme, token) = value.split_once(' ')?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && is_token(token)).then_some(token)
}

/// Extracts the token from a `Sec-WebSocket-Protocol` list such as `chapar.v2, chp2_...`.
pub fn from_websocket_protocols(header: Option<&str>) -> Option<&str> {
    let mut saw_protocol = false;
    let mut token = None;
    for item in header?.split(',').map(str::trim) {
        if item == crate::protocol::LIVE_SUBPROTOCOL {
            saw_protocol = true;
        } else if is_token(item) {
            token = Some(item);
        }
    }
    if saw_protocol {
        token
    } else {
        None
    }
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push(DIGITS[(b >> 4) as usize] as char);
        out.push(DIGITS[(b & 0x0F) as usize] as char);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_shape_and_hash() {
        let token = make_token([7; 32]);
        assert!(is_token(&token));
        assert!(!is_token("chp2_short"));
        assert!(!is_token(&token.replace("chp2_", "chp1_")));
        assert_eq!(
            hash_token("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn parses_headers() {
        let token = make_token([1; 32]);
        let bearer = format!("Bearer {token}");
        assert_eq!(from_authorization(Some(&bearer)), Some(token.as_str()));
        assert_eq!(from_authorization(Some("Basic abc")), None);
        assert_eq!(from_authorization(None), None);
        let protocols = format!("chapar.v2, {token}");
        assert_eq!(
            from_websocket_protocols(Some(&protocols)),
            Some(token.as_str())
        );
        assert_eq!(from_websocket_protocols(Some(&token)), None);
    }
}
