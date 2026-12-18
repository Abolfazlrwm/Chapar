// Copyright (c) 2026 Abolfazlrwm
//! Time-ordered 128-bit identifiers rendered as 26 Crockford Base32 characters.

const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
pub const ID_LEN: usize = 26;

/// Builds an identifier from a millisecond timestamp and 10 random bytes.
pub fn make_id(now_ms: u64, random: [u8; 10]) -> String {
    let mut value: u128 = u128::from(now_ms & 0xFFFF_FFFF_FFFF) << 80;
    for (index, byte) in random.iter().enumerate() {
        value |= u128::from(*byte) << (8 * (9 - index));
    }
    let mut out = [0u8; ID_LEN];
    for slot in (0..ID_LEN).rev() {
        out[slot] = ALPHABET[(value & 0x1F) as usize];
        value >>= 5;
    }
    String::from_utf8(out.to_vec()).expect("alphabet is ASCII")
}

/// Deterministic identifier for imported data: the same legacy key always
/// maps to the same id, so imports can be repeated safely.
pub fn derived_id(timestamp_ms: u64, legacy_key: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("chapar.import|{legacy_key}").as_bytes());
    let mut random = [0u8; 10];
    random.copy_from_slice(&digest[..10]);
    make_id(timestamp_ms, random)
}

/// True when `raw` has the exact shape of an identifier produced by [`make_id`].
pub fn is_id(raw: &str) -> bool {
    raw.len() == ID_LEN && raw.as_bytes()[0] <= b'7' && raw.bytes().all(|b| ALPHABET.contains(&b))
}

/// Millisecond timestamp encoded in an identifier.
pub fn timestamp_ms(id: &str) -> Option<u64> {
    if !is_id(id) {
        return None;
    }
    let mut value: u128 = 0;
    for b in id.bytes() {
        let digit = ALPHABET.iter().position(|a| *a == b)? as u128;
        value = (value << 5) | digit;
    }
    Some((value >> 80) as u64)
}

/// Stable key for the single direct conversation between two accounts.
pub fn direct_key(a: &str, b: &str) -> String {
    if a <= b {
        format!("{a}:{b}")
    } else {
        format!("{b}:{a}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_round_trip_and_sort_by_time() {
        let early = make_id(1_700_000_000_000, [0xFF; 10]);
        let late = make_id(1_700_000_000_001, [0x00; 10]);
        assert_eq!(early.len(), ID_LEN);
        assert!(is_id(&early));
        assert!(early < late);
        assert_eq!(timestamp_ms(&early), Some(1_700_000_000_000));
    }

    #[test]
    fn rejects_malformed_ids() {
        assert!(!is_id("01ARZ3NDEKTSV4RRFFQ69G5FA"));
        assert!(!is_id("01ARZ3NDEKTSV4RRFFQ69G5FAU"));
        assert!(!is_id("81ARZ3NDEKTSV4RRFFQ69G5FAV"));
        assert!(is_id("01ARZ3NDEKTSV4RRFFQ69G5FAV"));
    }

    #[test]
    fn derived_ids_are_stable() {
        let a = derived_id(1_700_000_000_000, "user:42");
        assert_eq!(a, derived_id(1_700_000_000_000, "user:42"));
        assert_ne!(a, derived_id(1_700_000_000_000, "user:43"));
        assert!(is_id(&a));
    }

    #[test]
    fn direct_key_is_symmetric() {
        assert_eq!(direct_key("B", "A"), direct_key("A", "B"));
        assert_eq!(direct_key("A", "B"), "A:B");
    }
}
