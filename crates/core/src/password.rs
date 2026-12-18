// Copyright (c) 2026 Abolfazlrwm
//! Versioned password hashes: `pbkdf2-sha256$<iterations>$<salt>$<hash>`.
//!
//! The Worker derives keys with WebCrypto (fast, native); this module owns the
//! storage format, the constant-time comparison and a pure-Rust reference
//! implementation used by tests and by non-Worker tools.

use crate::limits::{PASSWORD_HASH_BYTES, PASSWORD_ITERATIONS};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::Sha256;

pub const SCHEME: &str = "pbkdf2-sha256";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PasswordHash {
    pub iterations: u32,
    pub salt: Vec<u8>,
    pub hash: Vec<u8>,
}

impl PasswordHash {
    pub fn encode(&self) -> String {
        format!(
            "{SCHEME}${}${}${}",
            self.iterations,
            URL_SAFE_NO_PAD.encode(&self.salt),
            URL_SAFE_NO_PAD.encode(&self.hash)
        )
    }

    pub fn parse(stored: &str) -> Option<PasswordHash> {
        let mut parts = stored.split('$');
        if parts.next()? != SCHEME {
            return None;
        }
        let iterations: u32 = parts.next()?.parse().ok()?;
        let salt = URL_SAFE_NO_PAD.decode(parts.next()?).ok()?;
        let hash = URL_SAFE_NO_PAD.decode(parts.next()?).ok()?;
        if parts.next().is_some() || iterations == 0 || salt.len() < 8 || hash.is_empty() {
            return None;
        }
        Some(PasswordHash {
            iterations,
            salt,
            hash,
        })
    }

    /// Compares a freshly derived key with the stored one in constant time.
    pub fn matches(&self, derived: &[u8]) -> bool {
        constant_time_eq(&self.hash, derived)
    }

    /// True when the hash was made with weaker settings than today's defaults.
    pub fn needs_upgrade(&self) -> bool {
        self.iterations < PASSWORD_ITERATIONS || self.hash.len() < PASSWORD_HASH_BYTES
    }
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Reference PBKDF2-HMAC-SHA256 (RFC 8018).
pub fn pbkdf2_sha256(password: &[u8], salt: &[u8], iterations: u32, out_len: usize) -> Vec<u8> {
    let prf = Hmac::<Sha256>::new_from_slice(password).expect("HMAC accepts any key length");
    let mut out = Vec::with_capacity(out_len);
    let mut block_index: u32 = 1;
    while out.len() < out_len {
        let mut mac = prf.clone();
        mac.update(salt);
        mac.update(&block_index.to_be_bytes());
        let mut u = mac.finalize().into_bytes();
        let mut t = u;
        for _ in 1..iterations {
            let mut mac = prf.clone();
            mac.update(&u);
            u = mac.finalize().into_bytes();
            for (acc, byte) in t.iter_mut().zip(u.iter()) {
                *acc ^= byte;
            }
        }
        let take = (out_len - out.len()).min(t.len());
        out.extend_from_slice(&t[..take]);
        block_index += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::token::hex;

    #[test]
    fn rfc7914_pbkdf2_vector() {
        let derived = pbkdf2_sha256(b"passwd", b"salt", 1, 64);
        assert_eq!(
            hex(&derived),
            "55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc\
             49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783"
        );
    }

    #[test]
    fn rfc7914_pbkdf2_many_iterations() {
        let derived = pbkdf2_sha256(b"Password", b"NaCl", 80_000, 64);
        assert_eq!(
            hex(&derived),
            "4ddcd8f60b98be21830cee5ef22701f9641a4418d04c0414aeff08876b34ab56\
             a1d425a1225833549adb841b51c9b3176a272bdebba1d078478f62b397f33c8d"
        );
    }

    #[test]
    fn encodes_and_verifies() {
        let salt = vec![9u8; 16];
        let hash = pbkdf2_sha256(b"correct horse", &salt, 1000, 32);
        let stored = PasswordHash {
            iterations: 1000,
            salt: salt.clone(),
            hash,
        }
        .encode();
        let parsed = PasswordHash::parse(&stored).unwrap();
        assert!(parsed.needs_upgrade());
        assert!(parsed.matches(&pbkdf2_sha256(b"correct horse", &salt, 1000, 32)));
        assert!(!parsed.matches(&pbkdf2_sha256(b"wrong horse", &salt, 1000, 32)));
    }

    #[test]
    fn rejects_malformed_hashes() {
        for bad in [
            "",
            "bcrypt$1$a$b",
            "pbkdf2-sha256$0$AAAAAAAAAAA$AA",
            "pbkdf2-sha256$10$AA$AA",
        ] {
            assert!(PasswordHash::parse(bad).is_none(), "{bad}");
        }
    }
}
