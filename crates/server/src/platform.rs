// Copyright (c) 2026 Abolfazlrwm
//! Clock, randomness and WebCrypto access.

use crate::error::AppResult;
use chapar_core::password::PasswordHash;
use chapar_core::{ids, limits, token};
use worker::js_sys::{self, Uint8Array};
use worker::wasm_bindgen::{JsCast, JsValue};
use worker::wasm_bindgen_futures::JsFuture;
use worker::Date;

pub fn now_ms() -> i64 {
    Date::now().as_millis() as i64
}

fn crypto() -> AppResult<web_sys::Crypto> {
    let value = js_sys::Reflect::get(&js_sys::global(), &JsValue::from_str("crypto"))?;
    Ok(value.unchecked_into())
}

pub fn random_bytes<const N: usize>() -> AppResult<[u8; N]> {
    let mut buffer = [0u8; N];
    crypto()?.get_random_values_with_u8_array(&mut buffer)?;
    Ok(buffer)
}

pub fn new_id() -> AppResult<String> {
    Ok(ids::make_id(now_ms() as u64, random_bytes::<10>()?))
}

pub fn new_token() -> AppResult<String> {
    Ok(token::make_token(random_bytes::<32>()?))
}

/// PBKDF2-HMAC-SHA256 through WebCrypto (runs natively in the Workers runtime).
pub async fn pbkdf2(
    password: &str,
    salt: &[u8],
    iterations: u32,
    bytes: usize,
) -> AppResult<Vec<u8>> {
    let subtle = crypto()?.subtle();
    let key_data = Uint8Array::from(password.as_bytes());
    let usages = js_sys::Array::of1(&JsValue::from_str("deriveBits"));
    let key =
        JsFuture::from(subtle.import_key_with_str("raw", &key_data, "PBKDF2", false, &usages)?)
            .await?
            .unchecked_into::<web_sys::CryptoKey>();

    let params = js_sys::Object::new();
    js_sys::Reflect::set(&params, &"name".into(), &"PBKDF2".into())?;
    js_sys::Reflect::set(&params, &"hash".into(), &"SHA-256".into())?;
    js_sys::Reflect::set(
        &params,
        &"iterations".into(),
        &JsValue::from_f64(iterations as f64),
    )?;
    js_sys::Reflect::set(&params, &"salt".into(), &Uint8Array::from(salt))?;

    let bits =
        JsFuture::from(subtle.derive_bits_with_object(&params, &key, (bytes * 8) as u32)?).await?;
    Ok(Uint8Array::new(&bits).to_vec())
}

pub async fn hash_password(password: &str) -> AppResult<String> {
    let salt = random_bytes::<{ limits::PASSWORD_SALT_BYTES }>()?.to_vec();
    let hash = pbkdf2(
        password,
        &salt,
        limits::PASSWORD_ITERATIONS,
        limits::PASSWORD_HASH_BYTES,
    )
    .await?;
    Ok(PasswordHash {
        iterations: limits::PASSWORD_ITERATIONS,
        salt,
        hash,
    }
    .encode())
}

/// Verifies a password. Unknown accounts are checked against a fixed dummy hash
/// so that response time does not reveal whether a username exists.
pub async fn verify_password(password: &str, stored: Option<&str>) -> AppResult<bool> {
    let parsed = stored.and_then(PasswordHash::parse);
    let (iterations, salt, expected) = match &parsed {
        Some(hash) => (hash.iterations, hash.salt.clone(), Some(hash)),
        None => (
            limits::PASSWORD_ITERATIONS,
            vec![0u8; limits::PASSWORD_SALT_BYTES],
            None,
        ),
    };
    let length = expected.map_or(limits::PASSWORD_HASH_BYTES, |hash| hash.hash.len());
    let derived = pbkdf2(password, &salt, iterations, length).await?;
    Ok(expected.is_some_and(|hash| hash.matches(&derived)))
}

pub fn needs_rehash(stored: &str) -> bool {
    PasswordHash::parse(stored).map_or(true, |hash| hash.needs_upgrade())
}
