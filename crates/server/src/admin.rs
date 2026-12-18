// Copyright (c) 2026 Abolfazlrwm
//! Bot accounts and the administration API.

use crate::error::AppResult;
use crate::http::{json, no_content, query, read_json};
use crate::internal;
use crate::platform::{new_id, new_token, now_ms};
use crate::routes::{Auth, Ctx};
use crate::store::{self, n, s, AccountRow};
use chapar_core::limits::SESSION_TTL_MS;
use chapar_core::protocol::{AccountView, BotCredentials, CreateBotRequest};
use chapar_core::{ids, token, validate, ApiError};
use serde::Deserialize;
use serde_json::json as js;
use worker::{Request, Response};

const BOTS_PER_OWNER: i64 = 20;

// ---------- bots ----------

async fn issue_token(ctx: &Ctx, account_id: &str) -> AppResult<String> {
    let token = new_token()?;
    let now = now_ms();
    store::run(
        &ctx.db,
        "INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, 'Bot API', ?, ?, ?)",
        &[s(&token::hash_token(&token)), s(&new_id()?), s(account_id), n(now), n(now), n(now + SESSION_TTL_MS)],
    )
    .await?;
    Ok(token)
}

async fn owned_bot(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<AccountView> {
    if !ids::is_id(id) {
        return Err(ApiError::not_found("Bot").into());
    }
    store::first::<AccountRow>(
        &ctx.db,
        &format!(
            "SELECT {} FROM accounts a WHERE a.id = ? AND a.bot_owner_id = ? AND a.disabled_at IS NULL",
            store::ACCOUNT_COLUMNS
        ),
        &[s(id), s(&auth.account.id)],
    )
    .await?
    .map(Into::into)
    .ok_or_else(|| ApiError::not_found("Bot").into())
}

pub async fn create_bot(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    if auth.account.bot {
        return Err(ApiError::forbidden("Bots cannot create bots").into());
    }
    let body: CreateBotRequest = read_json(req).await?;
    let username = validate::bot_username(&body.username)?;
    let display_name = validate::display_name(&body.display_name)?;
    #[derive(Deserialize)]
    struct Count {
        value: i64,
    }
    let owned = store::first::<Count>(
        &ctx.db,
        "SELECT COUNT(*) AS value FROM accounts WHERE bot_owner_id = ? AND disabled_at IS NULL",
        &[s(&auth.account.id)],
    )
    .await?
    .map_or(0, |c| c.value);
    if owned >= BOTS_PER_OWNER {
        return Err(
            ApiError::conflict(format!("At most {BOTS_PER_OWNER} bots per account")).into(),
        );
    }
    let id = new_id()?;
    let now = now_ms();
    // "!" can never match a password hash, so bots cannot sign in with a password.
    let insert = store::stmt(
        &ctx.db,
        "INSERT INTO accounts (id, username, display_name, password_hash, created_at, updated_at, bot_owner_id)
         VALUES (?, ?, ?, '!', ?, ?, ?)",
        &[s(&id), s(&username), s(&display_name), n(now), n(now), s(&auth.account.id)],
    )?;
    if let Err(error) = insert.run().await {
        if store::is_unique_violation(&error) {
            return Err(ApiError::conflict("Username is already taken").into());
        }
        return Err(error.into());
    }
    let token = issue_token(ctx, &id).await?;
    let account = AccountView {
        id,
        username,
        display_name,
        created_at: now,
        bot: true,
    };
    json(&BotCredentials { account, token }, 201)
}

pub async fn list_bots(ctx: &Ctx, auth: &Auth) -> AppResult<Response> {
    let bots: Vec<AccountView> = store::all::<AccountRow>(
        &ctx.db,
        &format!(
            "SELECT {} FROM accounts a WHERE a.bot_owner_id = ? AND a.disabled_at IS NULL ORDER BY a.created_at",
            store::ACCOUNT_COLUMNS
        ),
        &[s(&auth.account.id)],
    )
    .await?
    .into_iter()
    .map(Into::into)
    .collect();
    json(&bots, 200)
}

async fn revoke_all(ctx: &Ctx, account_id: &str) -> AppResult<()> {
    store::run(
        &ctx.db,
        "DELETE FROM sessions WHERE account_id = ?",
        &[s(account_id)],
    )
    .await?;
    let stub = internal::inbox_stub(&ctx.env, account_id)?;
    let request = internal::json_request(
        "https://inbox.internal/revoke",
        &js!({ "session_id": "*" }).to_string(),
    )?;
    let _ = stub.fetch_with_request(request).await;
    Ok(())
}

/// Revokes every token of the bot and issues a new one.
pub async fn rotate_bot_token(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let bot = owned_bot(ctx, auth, id).await?;
    revoke_all(ctx, &bot.id).await?;
    let token = issue_token(ctx, &bot.id).await?;
    json(
        &BotCredentials {
            account: bot,
            token,
        },
        200,
    )
}

pub async fn delete_bot(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let bot = owned_bot(ctx, auth, id).await?;
    revoke_all(ctx, &bot.id).await?;
    store::run(
        &ctx.db,
        "UPDATE accounts SET disabled_at = ?, updated_at = ? WHERE id = ?",
        &[n(now_ms()), n(now_ms()), s(&bot.id)],
    )
    .await?;
    no_content()
}

// ---------- administration ----------

/// Administrators are listed by username in the `ADMIN_USERNAMES` variable.
fn is_admin(ctx: &Ctx, auth: &Auth) -> bool {
    let list = ctx
        .env
        .var("ADMIN_USERNAMES")
        .map(|v| v.to_string())
        .or_else(|_| ctx.env.secret("ADMIN_USERNAMES").map(|v| v.to_string()))
        .unwrap_or_default();
    !auth.account.bot
        && list
            .split(',')
            .map(|name| name.trim().to_ascii_lowercase())
            .any(|name| !name.is_empty() && name == auth.account.username)
}

pub(crate) fn require_admin(ctx: &Ctx, auth: &Auth) -> AppResult<()> {
    if is_admin(ctx, auth) {
        Ok(())
    } else {
        Err(ApiError::forbidden("Administrator access is required").into())
    }
}

pub async fn whoami(ctx: &Ctx, auth: &Auth) -> AppResult<Response> {
    json(&js!({ "admin": is_admin(ctx, auth) }), 200)
}

pub async fn stats(ctx: &Ctx, auth: &Auth) -> AppResult<Response> {
    require_admin(ctx, auth)?;
    let now = now_ms();
    let day = now - 24 * 60 * 60 * 1000;
    #[derive(Deserialize)]
    struct Stats {
        accounts: i64,
        bots: i64,
        disabled: i64,
        new_accounts_24h: i64,
        active_sessions_24h: i64,
        sessions: i64,
        conversations: i64,
        groups: i64,
        channels: i64,
        messages: i64,
        media_files: i64,
        media_bytes: i64,
        uploads_in_progress: i64,
        push_devices: i64,
        active_stories: i64,
    }
    let stats = store::first::<Stats>(
        &ctx.db,
        "SELECT
           (SELECT COUNT(*) FROM accounts WHERE bot_owner_id IS NULL) AS accounts,
           (SELECT COUNT(*) FROM accounts WHERE bot_owner_id IS NOT NULL) AS bots,
           (SELECT COUNT(*) FROM accounts WHERE disabled_at IS NOT NULL) AS disabled,
           (SELECT COUNT(*) FROM accounts WHERE created_at > ?1) AS new_accounts_24h,
           (SELECT COUNT(DISTINCT account_id) FROM sessions WHERE last_seen_at > ?1) AS active_sessions_24h,
           (SELECT COUNT(*) FROM sessions) AS sessions,
           (SELECT COUNT(*) FROM conversations) AS conversations,
           (SELECT COUNT(*) FROM conversations WHERE kind = 'group' AND broadcast = 0) AS groups,
           (SELECT COUNT(*) FROM conversations WHERE broadcast = 1) AS channels,
           (SELECT COALESCE(SUM(last_seq), 0) FROM conversations) AS messages,
           (SELECT COUNT(*) FROM media WHERE status = 'ready') AS media_files,
           (SELECT COALESCE(SUM(size), 0) FROM media WHERE status = 'ready') AS media_bytes,
           (SELECT COUNT(*) FROM media WHERE status = 'uploading') AS uploads_in_progress,
           (SELECT COUNT(*) FROM push_subscriptions) AS push_devices,
           (SELECT COUNT(*) FROM stories WHERE expires_at > ?2) AS active_stories",
        &[n(day), n(now)],
    )
    .await?
    .ok_or_else(ApiError::internal)?;
    json(
        &js!({
            "accounts": stats.accounts,
            "bots": stats.bots,
            "disabled": stats.disabled,
            "new_accounts_24h": stats.new_accounts_24h,
            "active_accounts_24h": stats.active_sessions_24h,
            "sessions": stats.sessions,
            "conversations": stats.conversations,
            "groups": stats.groups,
            "channels": stats.channels,
            "messages": stats.messages,
            "media_files": stats.media_files,
            "media_bytes": stats.media_bytes,
            "uploads_in_progress": stats.uploads_in_progress,
            "push_devices": stats.push_devices,
            "active_stories": stats.active_stories,
            "storage_limit_bytes": 5_i64 * 1024 * 1024 * 1024,
        }),
        200,
    )
}

pub async fn accounts(ctx: &Ctx, auth: &Auth, req: &Request) -> AppResult<Response> {
    require_admin(ctx, auth)?;
    let params = query(req)?;
    let term = params
        .get("q")
        .and_then(|q| validate::search_prefix(q))
        .unwrap_or_default();
    #[derive(Deserialize)]
    struct Row {
        id: String,
        username: String,
        display_name: String,
        created_at: i64,
        bot: i64,
        disabled_at: Option<i64>,
        sessions: i64,
        last_seen_at: Option<i64>,
        media_bytes: i64,
    }
    let rows: Vec<Row> = store::all(
        &ctx.db,
        "SELECT a.id, a.username, a.display_name, a.created_at, (a.bot_owner_id IS NOT NULL) AS bot, a.disabled_at,
           (SELECT COUNT(*) FROM sessions x WHERE x.account_id = a.id) AS sessions,
           (SELECT MAX(last_seen_at) FROM sessions x WHERE x.account_id = a.id) AS last_seen_at,
           (SELECT COALESCE(SUM(size), 0) FROM media m WHERE m.owner_id = a.id) AS media_bytes
         FROM accounts a WHERE a.username >= ? AND a.username < ?
         ORDER BY a.created_at DESC LIMIT 100",
        &[s(&term), s(&format!("{term}~"))],
    )
    .await?;
    let list: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|r| {
            js!({
                "account": AccountView { id: r.id, username: r.username, display_name: r.display_name, created_at: r.created_at, bot: r.bot != 0 },
                "disabled_at": r.disabled_at,
                "sessions": r.sessions,
                "last_seen_at": r.last_seen_at,
                "media_bytes": r.media_bytes,
            })
        })
        .collect();
    json(&list, 200)
}

#[derive(Deserialize)]
struct DisableBody {
    disabled: bool,
}

pub async fn set_disabled(
    ctx: &Ctx,
    auth: &Auth,
    id: &str,
    req: &mut Request,
) -> AppResult<Response> {
    require_admin(ctx, auth)?;
    if !ids::is_id(id) {
        return Err(ApiError::not_found("Account").into());
    }
    if id == auth.account.id {
        return Err(ApiError::bad_request("You cannot disable your own account").into());
    }
    let body: DisableBody = read_json(req).await?;
    let now = now_ms();
    let changed = store::run(
        &ctx.db,
        "UPDATE accounts SET disabled_at = ?, updated_at = ? WHERE id = ?",
        &[
            if body.disabled {
                n(now)
            } else {
                worker::wasm_bindgen::JsValue::NULL
            },
            n(now),
            s(id),
        ],
    )
    .await?;
    if changed == 0 {
        return Err(ApiError::not_found("Account").into());
    }
    if body.disabled {
        revoke_all(ctx, id).await?;
        store::run(
            &ctx.db,
            "DELETE FROM push_subscriptions WHERE account_id = ?",
            &[s(id)],
        )
        .await?;
    }
    json(&js!({ "id": id, "disabled": body.disabled }), 200)
}
