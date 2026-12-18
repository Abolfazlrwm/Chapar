// Copyright (c) 2026 Abolfazlrwm
//! Web Push: payload encryption (RFC 8291, `aes128gcm` from RFC 8188) and
//! VAPID application-server identification (RFC 8292).
//!
//! Randomness (ephemeral key, salt) is supplied by the caller.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Nonce};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hkdf::Hkdf;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::elliptic_curve::sec1::ToEncodedPoint;
use p256::{PublicKey, SecretKey};
use sha2::Sha256;

/// Record size advertised in the content-coding header.
pub const RECORD_SIZE: u32 = 4096;
/// Largest plaintext that fits one record and the 4096-byte push limit.
pub const MAX_PLAINTEXT: usize = 3993;
/// Push services Chapar delivers to. Anything else is rejected to avoid
/// turning the server into a request proxy.
pub const ALLOWED_PUSH_HOSTS: &[&str] = &[
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    "push.services.mozilla.com",
    "web.push.apple.com",
    "notify.windows.com",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushError {
    InvalidKey,
    InvalidAuthSecret,
    TooLarge,
    Crypto,
}

impl std::fmt::Display for PushError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let text = match self {
            PushError::InvalidKey => "invalid P-256 key",
            PushError::InvalidAuthSecret => "auth secret must be 16 bytes",
            PushError::TooLarge => "payload too large for one push record",
            PushError::Crypto => "encryption failed",
        };
        f.write_str(text)
    }
}

impl std::error::Error for PushError {}

fn decode(raw: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(raw.trim_end_matches('=')).ok()
}

/// Validates a browser subscription's `p256dh` and `auth` values (base64url).
pub fn parse_subscription_keys(p256dh: &str, auth: &str) -> Result<(Vec<u8>, Vec<u8>), PushError> {
    let public = decode(p256dh).ok_or(PushError::InvalidKey)?;
    PublicKey::from_sec1_bytes(&public).map_err(|_| PushError::InvalidKey)?;
    if public.len() != 65 {
        return Err(PushError::InvalidKey);
    }
    let auth = decode(auth).ok_or(PushError::InvalidAuthSecret)?;
    if auth.len() != 16 {
        return Err(PushError::InvalidAuthSecret);
    }
    Ok((public, auth))
}

/// True for `https://` endpoints on a known push service.
pub fn allowed_endpoint(endpoint: &str) -> bool {
    let Some(rest) = endpoint.strip_prefix("https://") else {
        return false;
    };
    let host = rest
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if host.contains(['@', ':']) || endpoint.len() > 1024 {
        return false;
    }
    ALLOWED_PUSH_HOSTS
        .iter()
        .any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}")))
}

/// `https://host` of an endpoint, used as the VAPID audience.
pub fn audience(endpoint: &str) -> Option<String> {
    let rest = endpoint.strip_prefix("https://")?;
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.is_empty()).then(|| format!("https://{host}"))
}

/// Encrypts one push message.
///
/// * `ua_public` – subscription `p256dh` (65-byte uncompressed point)
/// * `auth_secret` – subscription `auth` (16 bytes)
/// * `as_private` – fresh random 32 bytes for the ephemeral server key
/// * `salt` – fresh random 16 bytes
pub fn encrypt(
    plaintext: &[u8],
    ua_public: &[u8],
    auth_secret: &[u8],
    as_private: &[u8; 32],
    salt: &[u8; 16],
) -> Result<Vec<u8>, PushError> {
    if plaintext.len() > MAX_PLAINTEXT {
        return Err(PushError::TooLarge);
    }
    if auth_secret.len() != 16 {
        return Err(PushError::InvalidAuthSecret);
    }
    let ua_key = PublicKey::from_sec1_bytes(ua_public).map_err(|_| PushError::InvalidKey)?;
    let as_secret = SecretKey::from_slice(as_private).map_err(|_| PushError::InvalidKey)?;
    let as_public = as_secret.public_key().to_encoded_point(false);
    let ua_point = ua_key.to_encoded_point(false);

    let shared = p256::ecdh::diffie_hellman(as_secret.to_nonzero_scalar(), ua_key.as_affine());

    let mut key_info = b"WebPush: info\0".to_vec();
    key_info.extend_from_slice(ua_point.as_bytes());
    key_info.extend_from_slice(as_public.as_bytes());
    let mut ikm = [0u8; 32];
    Hkdf::<Sha256>::new(Some(auth_secret), shared.raw_secret_bytes())
        .expand(&key_info, &mut ikm)
        .map_err(|_| PushError::Crypto)?;

    let content = Hkdf::<Sha256>::new(Some(salt), &ikm);
    let mut cek = [0u8; 16];
    let mut nonce = [0u8; 12];
    content
        .expand(b"Content-Encoding: aes128gcm\0", &mut cek)
        .map_err(|_| PushError::Crypto)?;
    content
        .expand(b"Content-Encoding: nonce\0", &mut nonce)
        .map_err(|_| PushError::Crypto)?;

    let mut record = plaintext.to_vec();
    record.push(0x02); // last-record padding delimiter
    let cipher = Aes128Gcm::new_from_slice(&cek).map_err(|_| PushError::Crypto)?;
    let sealed = cipher
        .encrypt(Nonce::from_slice(&nonce), record.as_slice())
        .map_err(|_| PushError::Crypto)?;

    let key_id = as_public.as_bytes();
    let mut body = Vec::with_capacity(16 + 4 + 1 + key_id.len() + sealed.len());
    body.extend_from_slice(salt);
    body.extend_from_slice(&RECORD_SIZE.to_be_bytes());
    body.push(key_id.len() as u8);
    body.extend_from_slice(key_id);
    body.extend_from_slice(&sealed);
    Ok(body)
}

/// Uncompressed public key (65 bytes) for a VAPID private key.
pub fn vapid_public_key(private_key: &[u8]) -> Result<Vec<u8>, PushError> {
    let secret = SecretKey::from_slice(private_key).map_err(|_| PushError::InvalidKey)?;
    Ok(secret
        .public_key()
        .to_encoded_point(false)
        .as_bytes()
        .to_vec())
}

/// Parses a base64url VAPID private key.
pub fn parse_vapid_private_key(raw: &str) -> Result<[u8; 32], PushError> {
    let bytes = decode(raw.trim()).ok_or(PushError::InvalidKey)?;
    let key: [u8; 32] = bytes.try_into().map_err(|_| PushError::InvalidKey)?;
    SecretKey::from_slice(&key).map_err(|_| PushError::InvalidKey)?;
    Ok(key)
}

/// `Authorization` header value: `vapid t=<ES256 JWT>, k=<public key>`.
pub fn vapid_authorization(
    private_key: &[u8; 32],
    audience: &str,
    subject: &str,
    expires_at_secs: i64,
) -> Result<String, PushError> {
    let signing = SigningKey::from_slice(private_key).map_err(|_| PushError::InvalidKey)?;
    let header = URL_SAFE_NO_PAD.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = serde_json::json!({ "aud": audience, "exp": expires_at_secs, "sub": subject });
    let claims = URL_SAFE_NO_PAD.encode(claims.to_string());
    let signing_input = format!("{header}.{claims}");
    let signature: Signature = signing.sign(signing_input.as_bytes());
    let jwt = format!(
        "{signing_input}.{}",
        URL_SAFE_NO_PAD.encode(signature.to_bytes())
    );
    let public = URL_SAFE_NO_PAD.encode(vapid_public_key(private_key)?);
    Ok(format!("vapid t={jwt}, k={public}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::signature::Verifier;
    use p256::ecdsa::VerifyingKey;

    fn b64(raw: &str) -> Vec<u8> {
        decode(raw).unwrap()
    }

    #[test]
    fn rfc8291_example() {
        let ua_public = b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
        let auth = b64("BTBZMqHH6r4Tts7J_aSIgg");
        let as_private: [u8; 32] = b64("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
            .try_into()
            .unwrap();
        let salt: [u8; 16] = b64("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let body = encrypt(
            b"When I grow up, I want to be a watermelon",
            &ua_public,
            &auth,
            &as_private,
            &salt,
        )
        .unwrap();
        let expected = concat!(
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml",
            "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT",
            "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        );
        assert_eq!(URL_SAFE_NO_PAD.encode(body), expected);
    }

    #[test]
    fn rejects_bad_inputs() {
        let key = [7u8; 32];
        assert_eq!(
            encrypt(b"x", &[4u8; 65], &[0; 16], &key, &[0; 16]),
            Err(PushError::InvalidKey)
        );
        let ua = vapid_public_key(&key).unwrap();
        assert_eq!(
            encrypt(b"x", &ua, &[0; 15], &key, &[0; 16]),
            Err(PushError::InvalidAuthSecret)
        );
        assert_eq!(
            encrypt(&[0; 4000], &ua, &[0; 16], &key, &[0; 16]),
            Err(PushError::TooLarge)
        );
        assert!(
            parse_subscription_keys(&URL_SAFE_NO_PAD.encode(&ua), "AAAAAAAAAAAAAAAAAAAAAA").is_ok()
        );
        assert!(parse_subscription_keys("AAAA", "AAAAAAAAAAAAAAAAAAAAAA").is_err());
    }

    #[test]
    fn vapid_jwt_verifies() {
        let private: [u8; 32] = [9u8; 32];
        let header = vapid_authorization(
            &private,
            "https://fcm.googleapis.com",
            "mailto:a@b.c",
            1_700_000_000,
        )
        .unwrap();
        let (token, key) = header
            .strip_prefix("vapid t=")
            .unwrap()
            .split_once(", k=")
            .unwrap();
        assert_eq!(b64(key), vapid_public_key(&private).unwrap());
        let (signing_input, signature) = token.rsplit_once('.').unwrap();
        let verifying = VerifyingKey::from_sec1_bytes(&b64(key)).unwrap();
        let signature = Signature::from_slice(&b64(signature)).unwrap();
        assert!(verifying
            .verify(signing_input.as_bytes(), &signature)
            .is_ok());
        let claims: serde_json::Value =
            serde_json::from_slice(&b64(signing_input.split('.').nth(1).unwrap())).unwrap();
        assert_eq!(claims["aud"], "https://fcm.googleapis.com");
        assert_eq!(claims["exp"], 1_700_000_000);
    }

    #[test]
    fn endpoints() {
        assert!(allowed_endpoint("https://fcm.googleapis.com/fcm/send/abc"));
        assert!(allowed_endpoint(
            "https://wns2-db5p.notify.windows.com/w/?token=x"
        ));
        assert!(!allowed_endpoint("http://fcm.googleapis.com/x"));
        assert!(!allowed_endpoint("https://evil.example/fcm.googleapis.com"));
        assert!(!allowed_endpoint(
            "https://fcm.googleapis.com.evil.example/x"
        ));
        assert!(!allowed_endpoint("https://user@fcm.googleapis.com/x"));
        assert_eq!(
            audience("https://fcm.googleapis.com/fcm/send/x").as_deref(),
            Some("https://fcm.googleapis.com")
        );
    }
}
