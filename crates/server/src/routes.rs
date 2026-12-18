// Copyright (c) 2026 Abolfazlrwm
//! Public HTTP API (`/v2/...`).

use crate::conversation::{ChangeResult, CountResult, ReadResult, SendResult};
use crate::error::{AppError, AppResult};
use crate::http::{self, json, no_content, query, query_i64, read_json};
use crate::internal::{self, conversation_call, Outcome};
use crate::media_api;
use crate::platform::{self, now_ms};
use crate::push;
use crate::store::{self, n, opt_s, s};
use crate::{admin, import, keys, social};
use chapar_core::limits::{self, SESSION_TOUCH_INTERVAL_MS, SESSION_TTL_MS};
use chapar_core::protocol::*;
use chapar_core::{ids, text, throttle, token, validate, ApiError, ErrorCode, VERSION};
use serde::de::DeserializeOwned;
use serde_json::json as js;
use worker::wasm_bindgen::JsValue;
use worker::{D1Database, Env, Headers, Method, Request, RequestInit, Response};

pub(crate) struct Ctx {
    pub env: Env,
    pub db: D1Database,
}

pub(crate) struct Auth {
    pub account: AccountView,
    pub session_id: String,
}

pub async fn handle(mut req: Request, env: Env) -> AppResult<Response> {
    let db = env.d1("DB")?;
    let ctx = Ctx { env, db };
    let method = req.method();
    let path = req.path();
    let segments: Vec<&str> = path.trim_matches('/').split('/').collect();

    if method == Method::Options {
        return http::preflight();
    }

    match (method, segments.as_slice()) {
        (Method::Get, ["v2", "health"]) => json(
            &js!({ "ok": true, "service": "chapar", "version": VERSION }),
            200,
        ),
        (Method::Post, ["v2", "accounts"]) => register(&ctx, &mut req).await,
        (Method::Post, ["v2", "sessions"]) => login(&ctx, &mut req).await,
        (Method::Get, ["v2", "live"]) => live(&ctx, &req).await,
        (Method::Get, ["v2", "media", id, "content"]) => media_api::content(&ctx, &req, id).await,
        (method, segments) => {
            let auth = authenticate(&ctx, &req).await?;
            authed(&ctx, &auth, method, segments, &mut req).await
        }
    }
}

async fn authed(
    ctx: &Ctx,
    auth: &Auth,
    method: Method,
    segments: &[&str],
    req: &mut Request,
) -> AppResult<Response> {
    match (method, segments) {
        (Method::Get, ["v2", "sessions"]) => list_sessions(ctx, auth).await,
        (Method::Delete, ["v2", "sessions", "current"]) => {
            end_session(ctx, auth, &auth.session_id).await
        }
        (Method::Delete, ["v2", "sessions", id]) => end_session(ctx, auth, id).await,
        (Method::Get, ["v2", "me"]) => json(&auth.account, 200),
        (Method::Get, ["v2", "me", "settings"]) => push::get_settings(ctx, auth).await,
        (Method::Patch, ["v2", "me", "settings"]) => push::update_settings(ctx, auth, req).await,
        (Method::Get, ["v2", "push", "key"]) => push::public_key(ctx).await,
        (Method::Post, ["v2", "push", "subscriptions"]) => push::subscribe(ctx, auth, req).await,
        (Method::Delete, ["v2", "push", "subscriptions", id]) => {
            push::unsubscribe(ctx, auth, id).await
        }
        (Method::Patch, ["v2", "me"]) => update_me(ctx, auth, req).await,
        (Method::Post, ["v2", "me", "password"]) => change_password(ctx, auth, req).await,
        (Method::Get, ["v2", "accounts", "search"]) => search(ctx, req).await,
        (Method::Get, ["v2", "accounts", id]) => get_account(ctx, id).await,
        (Method::Get, ["v2", "conversations"]) => {
            json(&store::conversations(&ctx.db, &auth.account).await?, 200)
        }
        (Method::Post, ["v2", "conversations"]) => create_conversation(ctx, auth, req).await,
        (Method::Get, ["v2", "conversations", id]) => get_conversation(ctx, auth, id).await,
        (Method::Post, ["v2", "conversations", id, "members"]) => {
            add_members(ctx, auth, id, req).await
        }
        (Method::Delete, ["v2", "conversations", id, "members", "me"]) => {
            leave(ctx, auth, id).await
        }
        (Method::Get, ["v2", "conversations", id, "messages"]) => {
            list_messages(ctx, auth, id, req).await
        }
        (Method::Post, ["v2", "conversations", id, "messages"]) => {
            send_message(ctx, auth, id, req).await
        }
        (Method::Patch, ["v2", "conversations", id, "messages", seq]) => {
            edit_message(ctx, auth, id, seq, req).await
        }
        (Method::Delete, ["v2", "conversations", id, "messages", seq]) => {
            delete_message(ctx, auth, id, seq).await
        }
        (Method::Post, ["v2", "conversations", id, "read"]) => mark_read(ctx, auth, id, req).await,
        (Method::Post, ["v2", "conversations", id, "typing"]) => typing(ctx, auth, id).await,
        (Method::Post, ["v2", "conversations", id, "mute"]) => mute(ctx, auth, id, req).await,
        (Method::Post, ["v2", "conversations", id, "signal"]) => {
            social::signal(ctx, auth, conversation_id(id)?, req).await
        }
        (Method::Put, ["v2", "keys"]) => keys::register(ctx, auth, req).await,
        (Method::Get, ["v2", "keys", account_id]) => keys::list(ctx, account_id).await,
        (Method::Get, ["v2", "calls", "config"]) => social::call_config(ctx).await,
        (Method::Get, ["v2", "channels", "search"]) => social::search_channels(ctx, req).await,
        (Method::Post, ["v2", "channels", handle, "join"]) => {
            social::join_channel(ctx, auth, handle).await
        }
        (Method::Get, ["v2", "updates"]) => social::updates(ctx, auth, req).await,
        (Method::Get, ["v2", "stories"]) => social::stories(ctx, auth).await,
        (Method::Post, ["v2", "stories"]) => social::create_story(ctx, auth, req).await,
        (Method::Post, ["v2", "stories", id, "view"]) => social::view_story(ctx, auth, id).await,
        (Method::Get, ["v2", "stories", id, "views"]) => social::story_views(ctx, auth, id).await,
        (Method::Delete, ["v2", "stories", id]) => social::delete_story(ctx, auth, id).await,
        (Method::Get, ["v2", "bots"]) => admin::list_bots(ctx, auth).await,
        (Method::Post, ["v2", "bots"]) => admin::create_bot(ctx, auth, req).await,
        (Method::Post, ["v2", "bots", id, "token"]) => admin::rotate_bot_token(ctx, auth, id).await,
        (Method::Delete, ["v2", "bots", id]) => admin::delete_bot(ctx, auth, id).await,
        (Method::Get, ["v2", "admin", "me"]) => admin::whoami(ctx, auth).await,
        (Method::Get, ["v2", "admin", "stats"]) => admin::stats(ctx, auth).await,
        (Method::Post, ["v2", "admin", "import"]) => import::import(ctx, auth, req).await,
        (Method::Get, ["v2", "admin", "accounts"]) => admin::accounts(ctx, auth, req).await,
        (Method::Post, ["v2", "admin", "accounts", id, "disable"]) => {
            admin::set_disabled(ctx, auth, id, req).await
        }
        (Method::Get, ["v2", "conversations", id, "media"]) => {
            media_api::gallery(ctx, auth, conversation_id(id)?, req).await
        }
        (Method::Post, ["v2", "media"]) => media_api::create(ctx, auth, req).await,
        (Method::Get, ["v2", "media", id]) => media_api::get(ctx, auth, id).await,
        (Method::Delete, ["v2", "media", id]) => media_api::delete(ctx, auth, id).await,
        (Method::Put, ["v2", "media", id, "chunks", index]) => {
            media_api::put_chunk(ctx, auth, id, index, req).await
        }
        (Method::Post, ["v2", "media", id, "complete"]) => media_api::complete(ctx, auth, id).await,
        (Method::Get, ["v2", "media", id, "link"]) => media_api::link(ctx, auth, id).await,
        _ => Err(ApiError::not_found("Route").into()),
    }
}

// ---------- authentication ----------

async fn authenticate(ctx: &Ctx, req: &Request) -> AppResult<Auth> {
    let header = req.headers().get("authorization")?;
    let token = token::from_authorization(header.as_deref()).ok_or_else(ApiError::unauthorized)?;
    session_for_token(ctx, token).await
}

pub(crate) async fn session_for_token(ctx: &Ctx, token: &str) -> AppResult<Auth> {
    let hash = token::hash_token(token);
    let session = store::session_by_hash(&ctx.db, &hash)
        .await?
        .ok_or_else(ApiError::unauthorized)?;
    let now = now_ms();
    if session.expires_at <= now {
        store::run(
            &ctx.db,
            "DELETE FROM sessions WHERE token_hash = ?",
            &[s(&hash)],
        )
        .await?;
        return Err(ApiError::unauthorized().into());
    }
    if now - session.last_seen_at > SESSION_TOUCH_INTERVAL_MS {
        store::run(
            &ctx.db,
            "UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?",
            &[n(now), n(now + SESSION_TTL_MS), s(&hash)],
        )
        .await?;
    }
    let account = store::account(&ctx.db, &session.account_id)
        .await?
        .ok_or_else(ApiError::unauthorized)?;
    Ok(Auth {
        account,
        session_id: session.id,
    })
}

pub(crate) async fn create_session(
    ctx: &Ctx,
    account: AccountView,
    device_name: Option<&str>,
    status: u16,
) -> AppResult<Response> {
    let token = platform::new_token()?;
    let session_id = platform::new_id()?;
    let now = now_ms();
    let device = validate::device_name(device_name);
    store::run(
        &ctx.db,
        "INSERT INTO sessions (token_hash, id, account_id, device_name, created_at, last_seen_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
        &[s(&token::hash_token(&token)), s(&session_id), s(&account.id), s(&device), n(now), n(now), n(now + SESSION_TTL_MS)],
    )
    .await?;
    let session = SessionView {
        id: session_id,
        device_name: device,
        created_at: now,
        last_seen_at: now,
        expires_at: now + SESSION_TTL_MS,
        current: true,
    };
    json(
        &AuthResponse {
            account,
            session,
            token,
        },
        status,
    )
}

async fn register(ctx: &Ctx, req: &mut Request) -> AppResult<Response> {
    let body: RegisterRequest = read_json(req).await?;
    let username = validate::username(&body.username)?;
    let display_name = validate::display_name(&body.display_name)?;
    validate::password(&body.password)?;

    if store::credentials(&ctx.db, &username).await?.is_some() {
        return Err(ApiError::conflict("Username is already taken").into());
    }
    let password_hash = platform::hash_password(&body.password).await?;
    let id = platform::new_id()?;
    let now = now_ms();
    let insert = store::stmt(
        &ctx.db,
        "INSERT INTO accounts (id, username, display_name, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)",
        &[
            s(&id),
            s(&username),
            s(&display_name),
            s(&password_hash),
            n(now),
            n(now),
        ],
    )?;
    if let Err(error) = insert.run().await {
        if store::is_unique_violation(&error) {
            return Err(ApiError::conflict("Username is already taken").into());
        }
        return Err(error.into());
    }
    let account = AccountView {
        id,
        username,
        display_name,
        created_at: now,
        bot: false,
    };
    create_session(ctx, account, body.device_name.as_deref(), 201).await
}

async fn login(ctx: &Ctx, req: &mut Request) -> AppResult<Response> {
    let body: LoginRequest = read_json(req).await?;
    let invalid = || AppError(ApiError::unauthorized_with("Invalid username or password"));
    let username = validate::username(&body.username).map_err(|_| invalid())?;
    let now = now_ms();

    // Usernames lock quickly; addresses get a far higher limit because many
    // users can share one public IP (carrier-grade NAT).
    let mut keys = vec![(format!("u:{username}"), limits::LOGIN_MAX_FAILURES)];
    if let Some(ip) = req.headers().get("cf-connecting-ip")? {
        keys.push((format!("ip:{ip}"), limits::LOGIN_MAX_FAILURES_PER_IP));
    }
    for (key, _) in &keys {
        if let Some(until) = throttle::locked_until(store::attempts(&ctx.db, key).await?, now) {
            let seconds = (until - now + 999) / 1000;
            return Err(ApiError::new(
                ErrorCode::RateLimited,
                format!("Too many failed attempts; try again in {seconds} seconds"),
            )
            .into());
        }
    }

    let credentials = store::credentials(&ctx.db, &username).await?;
    let valid = platform::verify_password(
        &body.password,
        credentials.as_ref().map(|c| c.password_hash.as_str()),
    )
    .await?;
    let Some(credentials) = credentials.filter(|_| valid) else {
        for (key, max_failures) in &keys {
            let record =
                throttle::after_failure(store::attempts(&ctx.db, key).await?, now, *max_failures);
            store::save_attempts(&ctx.db, key, record).await?;
        }
        return Err(invalid());
    };

    store::clear_attempts(&ctx.db, &keys[0].0).await?;
    if platform::needs_rehash(&credentials.password_hash) {
        let upgraded = platform::hash_password(&body.password).await?;
        store::run(
            &ctx.db,
            "UPDATE accounts SET password_hash = ?, updated_at = ? WHERE id = ?",
            &[s(&upgraded), n(now), s(&credentials.id)],
        )
        .await?;
    }
    let account = store::account(&ctx.db, &credentials.id)
        .await?
        .ok_or_else(invalid)?;
    create_session(ctx, account, body.device_name.as_deref(), 201).await
}

async fn list_sessions(ctx: &Ctx, auth: &Auth) -> AppResult<Response> {
    let query = format!(
        "SELECT {} FROM sessions WHERE account_id = ? ORDER BY last_seen_at DESC LIMIT 100",
        store::SESSION_COLUMNS
    );
    let sessions: Vec<SessionView> =
        store::all::<store::SessionRow>(&ctx.db, &query, &[s(&auth.account.id)])
            .await?
            .into_iter()
            .map(|row| row.view(&auth.session_id))
            .collect();
    json(&sessions, 200)
}

async fn end_session(ctx: &Ctx, auth: &Auth, session_id: &str) -> AppResult<Response> {
    let removed = store::run(
        &ctx.db,
        "DELETE FROM sessions WHERE id = ? AND account_id = ?",
        &[s(session_id), s(&auth.account.id)],
    )
    .await?;
    if removed == 0 {
        return Err(ApiError::not_found("Session").into());
    }
    store::run(
        &ctx.db,
        "DELETE FROM push_subscriptions WHERE session_id = ?",
        &[s(session_id)],
    )
    .await?;
    // Close live connections opened with that session. Best effort: the
    // session row is already gone, so the sockets cannot re-authenticate.
    let stub = internal::inbox_stub(&ctx.env, &auth.account.id)?;
    let request = internal::json_request(
        "https://inbox.internal/revoke",
        &js!({ "session_id": session_id }).to_string(),
    )?;
    let _ = stub.fetch_with_request(request).await;
    no_content()
}

/// `POST /v2/me/password`: changes the password and signs out every other device.
async fn change_password(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    let body: ChangePasswordRequest = read_json(req).await?;
    if auth.account.bot {
        return Err(ApiError::forbidden("Bots sign in with tokens, not passwords").into());
    }
    validate::password(&body.new_password)?;
    let now = now_ms();
    // Shares the login throttle so the current password cannot be brute-forced here.
    let key = format!("u:{}", auth.account.username);
    if let Some(until) = throttle::locked_until(store::attempts(&ctx.db, &key).await?, now) {
        let seconds = (until - now + 999) / 1000;
        return Err(ApiError::new(
            ErrorCode::RateLimited,
            format!("Too many failed attempts; try again in {seconds} seconds"),
        )
        .into());
    }
    let credentials = store::credentials(&ctx.db, &auth.account.username)
        .await?
        .ok_or_else(ApiError::unauthorized)?;
    if !platform::verify_password(&body.current_password, Some(&credentials.password_hash)).await? {
        let record = throttle::after_failure(
            store::attempts(&ctx.db, &key).await?,
            now,
            limits::LOGIN_MAX_FAILURES,
        );
        store::save_attempts(&ctx.db, &key, record).await?;
        return Err(ApiError::forbidden("Current password is incorrect").into());
    }
    store::clear_attempts(&ctx.db, &key).await?;
    let hash = platform::hash_password(&body.new_password).await?;

    #[derive(serde::Deserialize)]
    struct IdRow {
        id: String,
    }
    let me = &auth.account.id;
    let others = store::all::<IdRow>(
        &ctx.db,
        "SELECT id FROM sessions WHERE account_id = ? AND id <> ?",
        &[s(me), s(&auth.session_id)],
    )
    .await?;
    ctx.db
        .batch(vec![
            store::stmt(
                &ctx.db,
                "UPDATE accounts SET password_hash = ?, updated_at = ? WHERE id = ?",
                &[s(&hash), n(now), s(me)],
            )?,
            store::stmt(
                &ctx.db,
                "DELETE FROM push_subscriptions WHERE account_id = ? AND session_id <> ?",
                &[s(me), s(&auth.session_id)],
            )?,
            store::stmt(
                &ctx.db,
                "DELETE FROM sessions WHERE account_id = ? AND id <> ?",
                &[s(me), s(&auth.session_id)],
            )?,
        ])
        .await?;
    // Close the other devices' live connections (best effort; their sessions are gone).
    let stub = internal::inbox_stub(&ctx.env, me)?;
    for session in &others {
        let request = internal::json_request(
            "https://inbox.internal/revoke",
            &js!({ "session_id": session.id }).to_string(),
        )?;
        let _ = stub.fetch_with_request(request).await;
    }
    json(&js!({ "ended_sessions": others.len() }), 200)
}

async fn update_me(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    let body: UpdateMeRequest = read_json(req).await?;
    let mut account = auth.account.clone();
    if let Some(name) = body.display_name {
        account.display_name = validate::display_name(&name)?;
        store::run(
            &ctx.db,
            "UPDATE accounts SET display_name = ?, updated_at = ? WHERE id = ?",
            &[s(&account.display_name), n(now_ms()), s(&account.id)],
        )
        .await?;
    }
    json(&account, 200)
}

async fn search(ctx: &Ctx, req: &Request) -> AppResult<Response> {
    let params = query(req)?;
    let Some(prefix) = params.get("q").and_then(|q| validate::search_prefix(q)) else {
        return json(&Vec::<AccountView>::new(), 200);
    };
    // Usernames only use [a-z0-9_], all of which sort below '~'.
    let upper = format!("{prefix}~");
    let accounts: Vec<AccountView> = store::all::<store::AccountRow>(
        &ctx.db,
        &format!(
            "SELECT {} FROM accounts a
             WHERE a.username >= ? AND a.username < ? AND a.disabled_at IS NULL
             ORDER BY a.username LIMIT ?",
            store::ACCOUNT_COLUMNS
        ),
        &[
            s(&prefix),
            s(&upper),
            n(i64::from(limits::SEARCH_RESULTS_MAX)),
        ],
    )
    .await?
    .into_iter()
    .map(Into::into)
    .collect();
    json(&accounts, 200)
}

async fn get_account(ctx: &Ctx, id: &str) -> AppResult<Response> {
    if !ids::is_id(id) {
        return Err(ApiError::not_found("Account").into());
    }
    let account = store::account(&ctx.db, id)
        .await?
        .ok_or_else(|| ApiError::not_found("Account"))?;
    json(&account, 200)
}

// ---------- conversations ----------

/// Calls a conversation object, initialising it from D1 if it has no state yet.
pub(crate) async fn call<T: DeserializeOwned>(
    ctx: &Ctx,
    conversation_id: &str,
    op: &str,
    body: serde_json::Value,
) -> AppResult<T> {
    if let Outcome::Done(value) = conversation_call(&ctx.env, conversation_id, op, &body).await? {
        return Ok(value);
    }
    let members = store::member_ids(&ctx.db, conversation_id).await?;
    if members.is_empty() {
        return Err(ApiError::not_found("Conversation").into());
    }
    init_conversation(ctx, conversation_id, &members).await?;
    match conversation_call(&ctx.env, conversation_id, op, &body).await? {
        Outcome::Done(value) => Ok(value),
        Outcome::Uninitialized => Err(ApiError::internal().into()),
    }
}

pub(crate) async fn init_conversation(
    ctx: &Ctx,
    conversation_id: &str,
    members: &[String],
) -> AppResult<()> {
    let body = js!({ "conversation_id": conversation_id, "members": members });
    match conversation_call::<CountResult>(&ctx.env, conversation_id, "init", &body).await? {
        Outcome::Done(_) => Ok(()),
        Outcome::Uninitialized => Err(ApiError::internal().into()),
    }
}

pub(crate) fn conversation_id(raw: &str) -> AppResult<&str> {
    if ids::is_id(raw) {
        Ok(raw)
    } else {
        Err(ApiError::not_found("Conversation").into())
    }
}

async fn create_conversation(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    let body: CreateConversationRequest = read_json(req).await?;
    match body {
        CreateConversationRequest::Direct { peer_id } => {
            create_direct(ctx, auth, &peer_id, false).await
        }
        CreateConversationRequest::Secret { peer_id } => {
            create_direct(ctx, auth, &peer_id, true).await
        }
        CreateConversationRequest::Channel {
            title,
            handle,
            description,
        } => social::create_channel(ctx, auth, &title, handle, description).await,
        CreateConversationRequest::Group { title, member_ids } => {
            create_group(ctx, auth, &title, member_ids).await
        }
    }
}

/// Opens (or returns) the direct conversation with `peer_id`. A secret chat is a
/// separate, end-to-end encrypted direct conversation between the same two people.
async fn create_direct(ctx: &Ctx, auth: &Auth, peer_id: &str, secret: bool) -> AppResult<Response> {
    let me = &auth.account.id;
    let peer = if ids::is_id(peer_id) {
        store::account(&ctx.db, peer_id).await?
    } else {
        None
    };
    let Some(peer) = peer else {
        return Err(ApiError::not_found("Account").into());
    };
    if secret && (peer.id == *me || peer.bot || auth.account.bot) {
        return Err(ApiError::bad_request(
            "Secret chats are only available between two different people",
        )
        .into());
    }
    let pair = ids::direct_key(me, peer_id);
    let key = if secret {
        format!("secret:{pair}")
    } else {
        pair
    };
    let now = now_ms();
    let new_id = platform::new_id()?;

    let mut statements = vec![store::stmt(
        &ctx.db,
        "INSERT INTO conversations (id, kind, direct_key, secret, created_by, created_at, updated_at)
         VALUES (?, 'direct', ?, ?, ?, ?, ?) ON CONFLICT(direct_key) DO NOTHING",
        &[s(&new_id), s(&key), n(i64::from(secret)), s(me), n(now), n(now)],
    )?];
    let mut participants = vec![me.clone()];
    if peer_id != me {
        participants.push(peer_id.to_string());
    }
    for participant in &participants {
        statements.push(store::stmt(
            &ctx.db,
            "INSERT INTO memberships (conversation_id, account_id, role, joined_at)
             SELECT id, ?, 'member', ? FROM conversations WHERE direct_key = ?
             ON CONFLICT(conversation_id, account_id) DO NOTHING",
            &[s(participant), n(now), s(&key)],
        )?);
    }
    ctx.db.batch(statements).await?;

    #[derive(serde::Deserialize)]
    struct IdRow {
        id: String,
    }
    let id = store::first::<IdRow>(
        &ctx.db,
        "SELECT id FROM conversations WHERE direct_key = ?",
        &[s(&key)],
    )
    .await?
    .ok_or_else(ApiError::internal)?
    .id;
    let created = id == new_id;
    if created {
        init_conversation(ctx, &id, &participants).await?;
    }
    let view = store::conversation(&ctx.db, &auth.account, &id)
        .await?
        .ok_or_else(ApiError::internal)?;
    json(&view, if created { 201 } else { 200 })
}

async fn create_group(
    ctx: &Ctx,
    auth: &Auth,
    title: &str,
    member_ids: Vec<String>,
) -> AppResult<Response> {
    let title = validate::group_title(title)?;
    let me = &auth.account.id;
    let mut requested: Vec<String> = member_ids.into_iter().filter(|id| id != me).collect();
    requested.sort();
    requested.dedup();
    if requested.len() > limits::GROUP_INITIAL_MEMBERS_MAX {
        return Err(ApiError::bad_request(format!(
            "A group can start with at most {} members",
            limits::GROUP_INITIAL_MEMBERS_MAX
        ))
        .into());
    }
    if requested.iter().any(|id| !ids::is_id(id)) {
        return Err(ApiError::bad_request("member_ids contains an invalid id").into());
    }
    let existing = store::existing_accounts(&ctx.db, &requested).await?;
    if existing.len() != requested.len() {
        return Err(ApiError::bad_request("member_ids contains an unknown account").into());
    }

    let id = platform::new_id()?;
    let now = now_ms();
    let list = serde_json::to_string(&existing)?;
    ctx.db
        .batch(vec![
            store::stmt(
                &ctx.db,
                "INSERT INTO conversations (id, kind, title, created_by, created_at, updated_at)
                 VALUES (?, 'group', ?, ?, ?, ?)",
                &[s(&id), s(&title), s(me), n(now), n(now)],
            )?,
            store::stmt(
                &ctx.db,
                "INSERT INTO memberships (conversation_id, account_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
                &[s(&id), s(me), n(now)],
            )?,
            store::stmt(
                &ctx.db,
                "INSERT INTO memberships (conversation_id, account_id, role, joined_at)
                 SELECT ?, value, 'member', ? FROM json_each(?)",
                &[s(&id), n(now), s(&list)],
            )?,
        ])
        .await?;

    let mut members = existing;
    members.push(me.clone());
    init_conversation(ctx, &id, &members).await?;
    let view = store::conversation(&ctx.db, &auth.account, &id)
        .await?
        .ok_or_else(ApiError::internal)?;
    json(&view, 201)
}

async fn get_conversation(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let view = store::conversation(&ctx.db, &auth.account, id)
        .await?
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    let members = store::members(&ctx.db, id).await?;
    json(&js!({ "conversation": view, "members": members }), 200)
}

async fn add_members(ctx: &Ctx, auth: &Auth, id: &str, req: &mut Request) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let body: AddMembersRequest = read_json(req).await?;
    let membership = store::membership(&ctx.db, id, &auth.account.id)
        .await?
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    if membership.kind != "group" {
        return Err(ApiError::bad_request("Members can only be added to groups").into());
    }
    if !Role::parse(&membership.role).is_some_and(Role::can_manage_members) {
        return Err(ApiError::forbidden("Only owners and admins can add members").into());
    }
    let mut requested = body.account_ids;
    requested.sort();
    requested.dedup();
    if requested.is_empty()
        || requested.len() > limits::GROUP_INITIAL_MEMBERS_MAX
        || requested.iter().any(|a| !ids::is_id(a))
    {
        return Err(ApiError::bad_request("account_ids must list 1-200 valid ids").into());
    }
    let existing = store::existing_accounts(&ctx.db, &requested).await?;
    if existing.len() != requested.len() {
        return Err(ApiError::bad_request("account_ids contains an unknown account").into());
    }
    let current = store::member_ids(&ctx.db, id).await?;
    let fresh: Vec<String> = existing
        .into_iter()
        .filter(|a| !current.contains(a))
        .collect();
    if current.len() as i64 + fresh.len() as i64 > limits::GROUP_MEMBERS_MAX {
        return Err(ApiError::conflict(format!(
            "Groups are limited to {} members",
            limits::GROUP_MEMBERS_MAX
        ))
        .into());
    }
    if !fresh.is_empty() {
        let now = now_ms();
        let list = serde_json::to_string(&fresh)?;
        ctx.db
            .batch(vec![
                store::stmt(
                    &ctx.db,
                    "INSERT INTO memberships (conversation_id, account_id, role, joined_at)
                     SELECT ?, value, 'member', ? FROM json_each(?) WHERE true
                     ON CONFLICT(conversation_id, account_id) DO NOTHING",
                    &[s(id), n(now), s(&list)],
                )?,
                store::stmt(
                    &ctx.db,
                    "UPDATE conversations SET updated_at = ? WHERE id = ?",
                    &[n(now), s(id)],
                )?,
            ])
            .await?;
        let _: CountResult = call(ctx, id, "add_members", js!({ "account_ids": fresh })).await?;
    }
    get_conversation(ctx, auth, id).await
}

async fn leave(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let membership = store::membership(&ctx.db, id, &auth.account.id)
        .await?
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    if membership.kind != "group" {
        return Err(ApiError::bad_request("Direct conversations cannot be left").into());
    }
    let me = &auth.account.id;
    let mut statements = vec![store::stmt(
        &ctx.db,
        "DELETE FROM memberships WHERE conversation_id = ? AND account_id = ?",
        &[s(id), s(me)],
    )?];
    if membership.role == "owner" {
        // Hand ownership to the longest-standing admin, otherwise the longest-standing member.
        statements.push(store::stmt(
            &ctx.db,
            "UPDATE memberships SET role = 'owner'
             WHERE conversation_id = ?1 AND account_id = (
               SELECT account_id FROM memberships WHERE conversation_id = ?1
               ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at LIMIT 1)",
            &[s(id)],
        )?);
    }
    ctx.db.batch(statements).await?;
    let _: CountResult = call(ctx, id, "remove_member", js!({ "account_id": me })).await?;
    no_content()
}

// ---------- messages ----------

fn parse_seq(raw: &str) -> AppResult<i64> {
    raw.parse::<i64>()
        .ok()
        .filter(|seq| *seq > 0)
        .ok_or_else(|| ApiError::not_found("Message").into())
}

async fn list_messages(ctx: &Ctx, auth: &Auth, id: &str, req: &Request) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let params = query(req)?;
    let before = query_i64(&params, "before")?;
    let after = query_i64(&params, "after")?;
    let changed_since = query_i64(&params, "changed_since")?;
    if [before, after, changed_since]
        .iter()
        .filter(|v| v.is_some())
        .count()
        > 1
    {
        return Err(ApiError::bad_request("Use only one of before, after or changed_since").into());
    }
    let limit = validate::page_limit(params.get("limit").and_then(|l| l.parse().ok()));
    let page: MessagePage = call(
        ctx,
        id,
        "list",
        js!({
            "account_id": auth.account.id,
            "before": before,
            "after": after,
            "changed_since": changed_since,
            "limit": limit,
        }),
    )
    .await?;
    json(&page, 200)
}

async fn send_message(ctx: &Ctx, auth: &Auth, id: &str, req: &mut Request) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let body: SendMessageRequest = read_json(req).await?;
    let client_id = validate::client_id(&body.client_id)?;
    let caption = validate::caption(body.text.as_deref())?;
    if body.reply_to.is_some_and(|seq| seq <= 0) {
        return Err(ApiError::bad_request("reply_to must be a positive sequence number").into());
    }
    // Membership is enforced by the conversation object; check it first so
    // non-members cannot link files to a conversation they cannot see.
    let membership = store::membership(&ctx.db, id, &auth.account.id)
        .await?
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    if membership.broadcast != 0 && membership.role == "member" {
        return Err(ApiError::forbidden("Only channel admins can post").into());
    }
    // Secret chats carry only ciphertext; the server never sees their text.
    let encrypted = match (membership.secret != 0, body.encrypted.as_deref()) {
        (true, Some(envelope)) if caption.is_none() => Some(validate::encrypted(envelope)?),
        (true, _) => {
            return Err(ApiError::bad_request(
                "Messages in a secret chat must be end-to-end encrypted",
            )
            .into())
        }
        (false, Some(_)) => {
            return Err(ApiError::bad_request("encrypted is only allowed in secret chats").into())
        }
        (false, None) => None,
    };
    if caption.is_none() && encrypted.is_none() && body.attachments.is_empty() {
        return Err(
            ApiError::bad_request("A message needs text or at least one attachment").into(),
        );
    }
    let attachments = media_api::attach(ctx, auth, id, &body.attachments).await?;
    let result: SendResult = call(
        ctx,
        id,
        "send",
        js!({
            "account_id": auth.account.id,
            "client_id": client_id,
            "text": caption,
            "reply_to": body.reply_to,
            "attachments": attachments,
            "encrypted": encrypted,
        }),
    )
    .await?;

    // Update the conversation index. Safe to repeat for retried sends.
    let message = &result.message;
    let preview = text::preview(
        message.text.as_deref().unwrap_or_default(),
        limits::PREVIEW_MAX_CHARS,
    );
    let first_kind = message.attachments.first().map(|a| a.kind.as_str());
    ctx.db
        .batch(vec![
            store::stmt(
                &ctx.db,
                "UPDATE conversations SET last_seq = ?, last_sender_id = ?, last_preview = ?,
                   last_attachment_kind = ?, last_attachment_count = ?,
                   last_message_at = ?, updated_at = ?
                 WHERE id = ? AND last_seq < ?",
                &[
                    n(message.seq),
                    s(&message.sender_id),
                    s(&preview),
                    opt_s(first_kind),
                    n(message.attachments.len() as i64),
                    n(message.created_at),
                    n(message.created_at),
                    s(id),
                    n(message.seq),
                ],
            )?,
            store::stmt(
                &ctx.db,
                "UPDATE memberships SET last_read_seq = ?
                 WHERE conversation_id = ? AND account_id = ? AND last_read_seq < ?",
                &[n(message.seq), s(id), s(&auth.account.id), n(message.seq)],
            )?,
        ])
        .await?;
    json(&result.message, if result.duplicate { 200 } else { 201 })
}

async fn edit_message(
    ctx: &Ctx,
    auth: &Auth,
    id: &str,
    seq: &str,
    req: &mut Request,
) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let seq = parse_seq(seq)?;
    let body: EditMessageRequest = read_json(req).await?;
    let message_text = validate::message_text(&body.text)?;
    let secret = store::membership(&ctx.db, id, &auth.account.id)
        .await?
        .is_some_and(|membership| membership.secret != 0);
    if secret {
        return Err(ApiError::bad_request("Messages in a secret chat cannot be edited").into());
    }
    let result: ChangeResult = call(
        ctx,
        id,
        "edit",
        js!({ "account_id": auth.account.id, "seq": seq, "text": message_text }),
    )
    .await?;
    refresh_preview(ctx, id, &result).await?;
    json(&result.message, 200)
}

async fn delete_message(ctx: &Ctx, auth: &Auth, id: &str, seq: &str) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let seq = parse_seq(seq)?;
    let result: ChangeResult = call(
        ctx,
        id,
        "edit",
        js!({ "account_id": auth.account.id, "seq": seq, "text": null }),
    )
    .await?;
    refresh_preview(ctx, id, &result).await?;
    json(&result.message, 200)
}

async fn refresh_preview(ctx: &Ctx, id: &str, result: &ChangeResult) -> AppResult<()> {
    if !(result.changed && result.is_last) {
        return Ok(());
    }
    let message = &result.message;
    if message.deleted_at.is_some() {
        store::run(
            &ctx.db,
            "UPDATE conversations SET last_preview = NULL, last_attachment_kind = NULL,
               last_attachment_count = 0
             WHERE id = ? AND last_seq = ?",
            &[s(id), n(message.seq)],
        )
        .await?;
    } else {
        let preview = text::preview(
            message.text.as_deref().unwrap_or_default(),
            limits::PREVIEW_MAX_CHARS,
        );
        store::run(
            &ctx.db,
            "UPDATE conversations SET last_preview = ? WHERE id = ? AND last_seq = ?",
            &[s(&preview), s(id), n(message.seq)],
        )
        .await?;
    }
    Ok(())
}

async fn mark_read(ctx: &Ctx, auth: &Auth, id: &str, req: &mut Request) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let body: ReadRequest = read_json(req).await?;
    if body.seq < 0 {
        return Err(ApiError::bad_request("seq must be non-negative").into());
    }
    let result: ReadResult = call(
        ctx,
        id,
        "read",
        js!({ "account_id": auth.account.id, "seq": body.seq }),
    )
    .await?;
    store::run(
        &ctx.db,
        "UPDATE memberships SET last_read_seq = ?
         WHERE conversation_id = ? AND account_id = ? AND last_read_seq < ?",
        &[n(result.seq), s(id), s(&auth.account.id), n(result.seq)],
    )
    .await?;
    json(&result, 200)
}

async fn mute(ctx: &Ctx, auth: &Auth, id: &str, req: &mut Request) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let body: MuteRequest = read_json(req).await?;
    if body.until.is_some_and(|until| until <= now_ms()) {
        return Err(ApiError::bad_request("until must be in the future, or null to unmute").into());
    }
    let changed = store::run(
        &ctx.db,
        "UPDATE memberships SET muted_until = ? WHERE conversation_id = ? AND account_id = ?",
        &[
            body.until.map_or(JsValue::NULL, n),
            s(id),
            s(&auth.account.id),
        ],
    )
    .await?;
    if changed == 0 {
        return Err(ApiError::not_found("Conversation").into());
    }
    let view = store::conversation(&ctx.db, &auth.account, id)
        .await?
        .ok_or_else(ApiError::internal)?;
    json(&view, 200)
}

async fn typing(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let id = conversation_id(id)?;
    let _: CountResult = call(ctx, id, "typing", js!({ "account_id": auth.account.id })).await?;
    no_content()
}

// ---------- live ----------

async fn live(ctx: &Ctx, req: &Request) -> AppResult<Response> {
    let upgrade = req.headers().get("upgrade")?.unwrap_or_default();
    if !upgrade.eq_ignore_ascii_case("websocket") {
        return Err(ApiError::new(ErrorCode::BadRequest, "Expected a WebSocket upgrade").into());
    }
    let protocols = req.headers().get("sec-websocket-protocol")?;
    let authorization = req.headers().get("authorization")?;
    let token = token::from_websocket_protocols(protocols.as_deref())
        .or_else(|| token::from_authorization(authorization.as_deref()))
        .ok_or_else(ApiError::unauthorized)?;
    let auth = session_for_token(ctx, token).await?;

    let params = query(req)?;
    let since = query_i64(&params, "since")?;
    let url = match since {
        Some(since) => format!("https://inbox.internal/connect?since={since}"),
        None => "https://inbox.internal/connect".to_string(),
    };
    let headers = Headers::new();
    headers.set("upgrade", "websocket")?;
    headers.set("x-chapar-session", &auth.session_id)?;
    let mut init = RequestInit::new();
    init.with_headers(headers);
    let request = Request::new_with_init(&url, &init)?;
    let stub = internal::inbox_stub(&ctx.env, &auth.account.id)?;
    Ok(stub.fetch_with_request(request).await?)
}
