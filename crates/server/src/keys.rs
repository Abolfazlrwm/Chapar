// Copyright (c) 2026 Abolfazlrwm
//! Device public keys for end-to-end encrypted secret chats.
//!
//! Every device keeps its private key to itself and publishes the public half
//! here. Clients encrypt each secret message for all active keys of both
//! participants; the server only stores and relays ciphertext.

use crate::error::AppResult;
use crate::http::{json, read_json};
use crate::platform::now_ms;
use crate::routes::{Auth, Ctx};
use crate::store::{self, n, s};
use chapar_core::limits::DEVICE_KEYS_MAX;
use chapar_core::protocol::{DeviceKeyView, RegisterKeyRequest};
use chapar_core::{ids, validate, ApiError};
use serde::Deserialize;
use worker::{Request, Response};

#[derive(Deserialize)]
struct KeyRow {
    public_key: String,
    active: i64,
    created_at: i64,
    updated_at: i64,
}

impl From<KeyRow> for DeviceKeyView {
    fn from(row: KeyRow) -> Self {
        DeviceKeyView {
            public_key: row.public_key,
            active: row.active != 0,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }
}

/// `PUT /v2/keys`: publishes this device's public key for the current session.
pub async fn register(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    let body: RegisterKeyRequest = read_json(req).await?;
    let public_key = validate::device_public_key(&body.public_key)?;
    let me = &auth.account.id;
    let now = now_ms();
    ctx.db
        .batch(vec![
            store::stmt(
                &ctx.db,
                "INSERT INTO device_keys (account_id, public_key, session_id, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(account_id, public_key) DO UPDATE SET
                   session_id = excluded.session_id, updated_at = excluded.updated_at",
                &[s(me), s(&public_key), s(&auth.session_id), n(now), n(now)],
            )?,
            // Keep the newest keys only.
            store::stmt(
                &ctx.db,
                "DELETE FROM device_keys WHERE account_id = ?1 AND public_key NOT IN (
                   SELECT public_key FROM device_keys WHERE account_id = ?1
                   ORDER BY updated_at DESC LIMIT ?2)",
                &[s(me), n(DEVICE_KEYS_MAX)],
            )?,
        ])
        .await?;
    let key = keys(ctx, me)
        .await?
        .into_iter()
        .find(|key| key.public_key == public_key)
        .ok_or_else(ApiError::internal)?;
    json(&key, 200)
}

/// `GET /v2/keys/{account_id}`: public keys of another account's devices, newest first.
pub async fn list(ctx: &Ctx, account_id: &str) -> AppResult<Response> {
    if !ids::is_id(account_id) || store::account(&ctx.db, account_id).await?.is_none() {
        return Err(ApiError::not_found("Account").into());
    }
    json(&keys(ctx, account_id).await?, 200)
}

async fn keys(ctx: &Ctx, account_id: &str) -> AppResult<Vec<DeviceKeyView>> {
    Ok(store::all::<KeyRow>(
        &ctx.db,
        "SELECT k.public_key, k.created_at, k.updated_at,
           EXISTS (SELECT 1 FROM sessions x WHERE x.id = k.session_id AND x.expires_at > ?2) AS active
         FROM device_keys k WHERE k.account_id = ?1
         ORDER BY k.updated_at DESC LIMIT ?3",
        &[s(account_id), n(now_ms()), n(DEVICE_KEYS_MAX)],
    )
    .await?
    .into_iter()
    .map(Into::into)
    .collect())
}
