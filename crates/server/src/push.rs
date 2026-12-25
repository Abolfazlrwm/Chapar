// Copyright (c) 2026 Abolfazlrwm
//! Web Push: subscription endpoints and delivery to offline devices.

use crate::error::AppResult;
use crate::http::{json, no_content, read_json};
use crate::platform::{new_id, now_ms, random_bytes};
use crate::routes::{Auth, Ctx};
use crate::store::{self, n, s};
use chapar_core::protocol::{
    MessageView, PushPayload, PushSubscriptionRequest, PushSubscriptionView, Settings,
    UpdateSettingsRequest,
};
use chapar_core::push;
use chapar_core::{ids, text, ApiError};
use serde::Deserialize;
use worker::js_sys::Uint8Array;
use worker::{console_error, Env, Headers, Method, Request, RequestInit, Response};

const PRIVATE_KEY: &str = "VAPID_PRIVATE_KEY";
const SUBJECT: &str = "VAPID_SUBJECT";
const PREVIEW_CHARS: usize = 100;
/// Devices notified per message (newest subscriptions first).
const MAX_DEVICES: i64 = 10;
/// Push services keep undelivered notifications this long.
const TTL_SECONDS: &str = "86400";

struct Config {
    private_key: [u8; 32],
    subject: String,
}

fn read(env: &Env, name: &str) -> Option<String> {
    env.secret(name)
        .map(|value| value.to_string())
        .or_else(|_| env.var(name).map(|value| value.to_string()))
        .ok()
        .filter(|value| !value.trim().is_empty())
}

fn config(env: &Env) -> Option<Config> {
    let private_key = push::parse_vapid_private_key(&read(env, PRIVATE_KEY)?)
        .map_err(|error| console_error!("{PRIVATE_KEY} is invalid: {error}"))
        .ok()?;
    let subject = read(env, SUBJECT).unwrap_or_else(|| "mailto:admin@chapar.invalid".to_string());
    Some(Config {
        private_key,
        subject,
    })
}

fn disabled() -> ApiError {
    ApiError::not_found("Push notifications are not configured on this server; the feature")
}

// ---------- endpoints ----------

pub async fn public_key(ctx: &Ctx) -> AppResult<Response> {
    let config = config(&ctx.env).ok_or_else(disabled)?;
    let key = push::vapid_public_key(&config.private_key).map_err(|_| ApiError::internal())?;
    use base64::Engine;
    let encoded = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(key);
    json(&serde_json::json!({ "public_key": encoded }), 200)
}

pub async fn subscribe(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    config(&ctx.env).ok_or_else(disabled)?;
    let body: PushSubscriptionRequest = read_json(req).await?;
    if !push::allowed_endpoint(&body.endpoint) {
        return Err(ApiError::bad_request("Push endpoint is not a supported push service").into());
    }
    push::parse_subscription_keys(&body.keys.p256dh, &body.keys.auth)
        .map_err(|error| ApiError::bad_request(format!("Invalid subscription keys: {error}")))?;
    let id = new_id()?;
    let now = now_ms();
    // The same browser endpoint moves to whoever subscribed last.
    store::run(
        &ctx.db,
        "INSERT INTO push_subscriptions (id, account_id, session_id, endpoint, p256dh, auth, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET account_id = excluded.account_id,
           session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth",
        &[
            s(&id),
            s(&auth.account.id),
            s(&auth.session_id),
            s(&body.endpoint),
            s(&body.keys.p256dh),
            s(&body.keys.auth),
            n(now),
        ],
    )
    .await?;
    let view = store::first::<PushSubscriptionView>(
        &ctx.db,
        "SELECT id, endpoint, created_at FROM push_subscriptions WHERE endpoint = ?",
        &[s(&body.endpoint)],
    )
    .await?
    .ok_or_else(ApiError::internal)?;
    json(&view, 201)
}

pub async fn unsubscribe(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    if !ids::is_id(id) {
        return Err(ApiError::not_found("Subscription").into());
    }
    let removed = store::run(
        &ctx.db,
        "DELETE FROM push_subscriptions WHERE id = ? AND account_id = ?",
        &[s(id), s(&auth.account.id)],
    )
    .await?;
    if removed == 0 {
        return Err(ApiError::not_found("Subscription").into());
    }
    no_content()
}

#[derive(Deserialize)]
struct SettingsRow {
    push_previews: i64,
}

pub async fn get_settings(ctx: &Ctx, auth: &Auth) -> AppResult<Response> {
    let row = store::first::<SettingsRow>(
        &ctx.db,
        "SELECT push_previews FROM accounts WHERE id = ?",
        &[s(&auth.account.id)],
    )
    .await?
    .ok_or_else(ApiError::internal)?;
    json(
        &Settings {
            push_previews: row.push_previews != 0,
        },
        200,
    )
}

pub async fn update_settings(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    let body: UpdateSettingsRequest = read_json(req).await?;
    if let Some(previews) = body.push_previews {
        store::run(
            &ctx.db,
            "UPDATE accounts SET push_previews = ?, updated_at = ? WHERE id = ?",
            &[n(i64::from(previews)), n(now_ms()), s(&auth.account.id)],
        )
        .await?;
    }
    get_settings(ctx, auth).await
}

// ---------- delivery ----------

#[derive(Deserialize)]
struct Target {
    id: String,
    endpoint: String,
    p256dh: String,
    auth: String,
    push_previews: i64,
}

/// Notifies an offline account about a new message. Errors are logged, never returned.
pub async fn notify(env: Env, account_id: String, conversation_id: String, message: MessageView) {
    if let Err(error) = try_notify(&env, &account_id, &conversation_id, &message).await {
        console_error!("push for {account_id} failed: {:?}", error.0);
    }
}

async fn try_notify(
    env: &Env,
    account_id: &str,
    conversation_id: &str,
    message: &MessageView,
) -> AppResult<()> {
    let Some(config) = config(env) else {
        return Ok(());
    };
    let db = env.d1("DB")?;
    let now = now_ms();
    let targets: Vec<Target> = store::all(
        &db,
        "SELECT p.id, p.endpoint, p.p256dh, p.auth, a.push_previews
         FROM push_subscriptions p
         JOIN accounts a ON a.id = p.account_id
         JOIN memberships m ON m.account_id = p.account_id AND m.conversation_id = ?
         WHERE p.account_id = ? AND (m.muted_until IS NULL OR m.muted_until <= ?)
         ORDER BY p.created_at DESC LIMIT ?",
        &[s(conversation_id), s(account_id), n(now), n(MAX_DEVICES)],
    )
    .await?;
    for target in targets {
        let payload = PushPayload {
            kind: "message".to_string(),
            conversation_id: conversation_id.to_string(),
            message_id: message.id.clone(),
            seq: message.seq,
            sender_id: message.sender_id.clone(),
            preview: (target.push_previews != 0)
                .then(|| {
                    message
                        .text
                        .as_deref()
                        .map(|t| text::preview(t, PREVIEW_CHARS))
                })
                .flatten(),
            attachment_kind: message.attachments.first().map(|a| a.kind),
            attachment_count: message.attachments.len() as i64,
            at: message.created_at,
            secret: message.encrypted.is_some(),
        };
        match send(&config, &target, &payload, conversation_id).await {
            Ok(404) | Ok(410) => {
                // The browser dropped this subscription.
                store::run(
                    &db,
                    "DELETE FROM push_subscriptions WHERE id = ?",
                    &[s(&target.id)],
                )
                .await?;
            }
            Ok(status) if status >= 400 => {
                console_error!("push service answered {status} for {}", target.id)
            }
            Ok(_) => {}
            Err(error) => console_error!("push to {} failed: {:?}", target.id, error.0),
        }
    }
    Ok(())
}

async fn send(
    config: &Config,
    target: &Target,
    payload: &PushPayload,
    topic: &str,
) -> AppResult<u16> {
    let (ua_public, auth_secret) = push::parse_subscription_keys(&target.p256dh, &target.auth)
        .map_err(|_| ApiError::bad_request("stored subscription keys are invalid"))?;
    let body = push::encrypt(
        &serde_json::to_vec(payload)?,
        &ua_public,
        &auth_secret,
        &random_bytes::<32>()?,
        &random_bytes::<16>()?,
    )
    .map_err(|_| ApiError::internal())?;
    let audience = push::audience(&target.endpoint).ok_or_else(ApiError::internal)?;
    let expires = now_ms() / 1000 + 12 * 60 * 60;
    let authorization =
        push::vapid_authorization(&config.private_key, &audience, &config.subject, expires)
            .map_err(|_| ApiError::internal())?;

    let headers = Headers::new();
    headers.set("authorization", &authorization)?;
    headers.set("content-encoding", "aes128gcm")?;
    headers.set("content-type", "application/octet-stream")?;
    headers.set("ttl", TTL_SECONDS)?;
    headers.set("urgency", "high")?;
    // A newer notification for the same conversation replaces an undelivered one.
    headers.set("topic", topic)?;
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_body(Some(Uint8Array::from(body.as_slice()).into()));
    let request = Request::new_with_init(&target.endpoint, &init)?;
    let response = worker::Fetch::Request(request).send().await?;
    Ok(response.status_code())
}
