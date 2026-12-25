// Copyright (c) 2026 Abolfazlrwm
//! Channels, stories, call signalling and polling updates.

use crate::error::AppResult;
use crate::http::{json, no_content, query, query_i64, read_json};
use crate::internal;
use crate::platform::{new_id, now_ms};
use crate::routes::{call, init_conversation, Auth, Ctx};
use crate::store::{self, n, opt_s, s};
use chapar_core::media::MediaKind;
use chapar_core::protocol::{
    AccountView, CreateStoryRequest, SignalRequest, StoryGroup, StoryView, UpdatesPage,
};
use chapar_core::{ids, validate, ApiError};
use serde::Deserialize;
use serde_json::json as js;
use worker::{Request, Response};

const STORY_TTL_MS: i64 = 24 * 60 * 60 * 1000;
const STORIES_ACTIVE_MAX: i64 = 50;
const SIGNAL_DATA_MAX: usize = 16 * 1024;

// ---------- channels ----------

pub async fn create_channel(
    ctx: &Ctx,
    auth: &Auth,
    title: &str,
    handle: Option<String>,
    description: Option<String>,
) -> AppResult<Response> {
    if auth.account.bot {
        return Err(ApiError::forbidden("Bots cannot create channels").into());
    }
    let title = validate::group_title(title)?;
    let handle = handle
        .filter(|h| !h.trim().is_empty())
        .map(|h| validate::handle(&h))
        .transpose()?;
    let description = validate::caption(description.as_deref())?;
    let id = new_id()?;
    let now = now_ms();
    let insert = store::stmt(
        &ctx.db,
        "INSERT INTO conversations (id, kind, title, broadcast, public_handle, description, created_by, created_at, updated_at)
         VALUES (?, 'group', ?, 1, ?, ?, ?, ?, ?)",
        &[s(&id), s(&title), opt_s(handle.as_deref()), opt_s(description.as_deref()), s(&auth.account.id), n(now), n(now)],
    )?;
    let owner = store::stmt(
        &ctx.db,
        "INSERT INTO memberships (conversation_id, account_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
        &[s(&id), s(&auth.account.id), n(now)],
    )?;
    if let Err(error) = ctx.db.batch(vec![insert, owner]).await {
        if store::is_unique_violation(&error) {
            return Err(ApiError::conflict("Channel handle is already taken").into());
        }
        return Err(error.into());
    }
    init_conversation(ctx, &id, std::slice::from_ref(&auth.account.id)).await?;
    let view = store::conversation(&ctx.db, &auth.account, &id)
        .await?
        .ok_or_else(ApiError::internal)?;
    json(&view, 201)
}

#[derive(Deserialize)]
struct ChannelRow {
    id: String,
    title: Option<String>,
    public_handle: String,
    description: Option<String>,
    members: i64,
}

pub async fn search_channels(ctx: &Ctx, req: &Request) -> AppResult<Response> {
    let params = query(req)?;
    let Some(prefix) = params
        .get("q")
        .map(|q| q.trim_start_matches('#'))
        .and_then(validate::search_prefix)
    else {
        return json(&Vec::<serde_json::Value>::new(), 200);
    };
    let rows: Vec<ChannelRow> = store::all(
        &ctx.db,
        "SELECT c.id, c.title, c.public_handle, c.description,
           (SELECT COUNT(*) FROM memberships m WHERE m.conversation_id = c.id) AS members
         FROM conversations c
         WHERE c.public_handle >= ? AND c.public_handle < ? ORDER BY c.public_handle LIMIT 20",
        &[s(&prefix), s(&format!("{prefix}~"))],
    )
    .await?;
    let list: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|row| js!({ "id": row.id, "title": row.title, "handle": row.public_handle, "description": row.description, "members": row.members }))
        .collect();
    json(&list, 200)
}

pub async fn join_channel(ctx: &Ctx, auth: &Auth, handle: &str) -> AppResult<Response> {
    let handle = validate::handle(handle)?;
    #[derive(Deserialize)]
    struct Row {
        id: String,
        members: i64,
    }
    let channel = store::first::<Row>(
        &ctx.db,
        "SELECT c.id, (SELECT COUNT(*) FROM memberships m WHERE m.conversation_id = c.id) AS members
         FROM conversations c WHERE c.public_handle = ?",
        &[s(&handle)],
    )
    .await?
    .ok_or_else(|| ApiError::not_found("Channel"))?;
    let joined = store::run(
        &ctx.db,
        "INSERT INTO memberships (conversation_id, account_id, role, joined_at) VALUES (?, ?, 'member', ?)
         ON CONFLICT(conversation_id, account_id) DO NOTHING",
        &[s(&channel.id), s(&auth.account.id), n(now_ms())],
    )
    .await?;
    if joined > 0 {
        let _ = channel.members;
        let _: serde_json::Value = call(
            ctx,
            &channel.id,
            "add_members",
            js!({ "account_ids": [auth.account.id] }),
        )
        .await?;
    }
    let view = store::conversation(&ctx.db, &auth.account, &channel.id)
        .await?
        .ok_or_else(ApiError::internal)?;
    json(&view, if joined > 0 { 201 } else { 200 })
}

// ---------- calls ----------

/// Relays a WebRTC signalling message to one or all other members.
pub async fn signal(
    ctx: &Ctx,
    auth: &Auth,
    conversation_id: &str,
    req: &mut Request,
) -> AppResult<Response> {
    let body: SignalRequest = read_json(req).await?;
    let kind = validate::signal_kind(&body.kind)?;
    if body.data.to_string().len() > SIGNAL_DATA_MAX {
        return Err(ApiError::bad_request("Signal data is too large").into());
    }
    if body.to.as_deref().is_some_and(|to| !ids::is_id(to)) {
        return Err(ApiError::bad_request("Invalid recipient").into());
    }
    let membership = store::membership(&ctx.db, conversation_id, &auth.account.id)
        .await?
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    if membership.broadcast != 0 {
        return Err(ApiError::bad_request("Calls are not available in channels").into());
    }
    let delivered: serde_json::Value = call(
        ctx,
        conversation_id,
        "signal",
        js!({ "account_id": auth.account.id, "to": body.to, "kind": kind, "data": body.data }),
    )
    .await?;
    json(&delivered, 200)
}

fn env_text(ctx: &Ctx, name: &str) -> Option<String> {
    ctx.env
        .secret(name)
        .map(|v| v.to_string())
        .or_else(|_| ctx.env.var(name).map(|v| v.to_string()))
        .ok()
        .filter(|v| !v.trim().is_empty())
}

/// ICE servers for WebRTC. Public STUN by default; a TURN relay when configured,
/// either Cloudflare Realtime TURN (`TURN_KEY_ID` + `TURN_KEY_API_TOKEN`, short-lived
/// credentials generated per call) or a fixed server (`TURN_URLS`, ...).
pub async fn call_config(ctx: &Ctx) -> AppResult<Response> {
    let mut servers =
        vec![js!({ "urls": ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] })];
    if let (Some(key_id), Some(token)) = (
        env_text(ctx, "TURN_KEY_ID"),
        env_text(ctx, "TURN_KEY_API_TOKEN"),
    ) {
        match cloudflare_turn(&key_id, &token).await {
            Ok(relays) => servers.extend(relays),
            // Calls still work on most networks with STUN only.
            Err(error) => worker::console_error!("TURN credentials failed: {:?}", error.0),
        }
    } else if let Some(urls) = env_text(ctx, "TURN_URLS") {
        let urls: Vec<&str> = urls
            .split(',')
            .map(str::trim)
            .filter(|u| !u.is_empty())
            .collect();
        servers.push(js!({
            "urls": urls,
            "username": env_text(ctx, "TURN_USERNAME"),
            "credential": env_text(ctx, "TURN_CREDENTIAL"),
        }));
    }
    json(&js!({ "ice_servers": servers }), 200)
}

/// Asks Cloudflare Realtime TURN for credentials valid for one day.
async fn cloudflare_turn(key_id: &str, token: &str) -> AppResult<Vec<serde_json::Value>> {
    use worker::{Fetch, Headers, Method, RequestInit};
    const TTL_SECONDS: u32 = 24 * 60 * 60;
    let headers = Headers::new();
    headers.set("authorization", &format!("Bearer {token}"))?;
    headers.set("content-type", "application/json")?;
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_body(Some(js!({ "ttl": TTL_SECONDS }).to_string().into()));
    let url = format!(
        "https://rtc.live.cloudflare.com/v1/turn/keys/{}/credentials/generate-ice-servers",
        key_id.trim()
    );
    let mut response = Fetch::Request(Request::new_with_init(&url, &init)?)
        .send()
        .await?;
    if !(200..300).contains(&response.status_code()) {
        return Err(ApiError::new(
            chapar_core::ErrorCode::Internal,
            format!("TURN service answered {}", response.status_code()),
        )
        .into());
    }
    let body: serde_json::Value = response.json().await?;
    // STUN entries are already in the default list.
    Ok(chapar_core::ice::normalize(&body)
        .into_iter()
        .filter(|server| server["username"].is_string())
        .collect())
}

// ---------- polling updates (bots and clients without WebSockets) ----------

pub async fn updates(ctx: &Ctx, auth: &Auth, req: &Request) -> AppResult<Response> {
    let params = query(req)?;
    let since = query_i64(&params, "since")?.unwrap_or(0);
    let limit = validate::page_limit(params.get("limit").and_then(|l| l.parse().ok()));
    let stub = internal::inbox_stub(&ctx.env, &auth.account.id)?;
    let mut response = stub
        .fetch_with_str(&format!(
            "https://inbox.internal/events?since={since}&limit={limit}"
        ))
        .await?;
    let page: UpdatesPage = response.json().await?;
    json(&page, 200)
}

// ---------- stories ----------

#[derive(Deserialize)]
struct StoryRow {
    id: String,
    account_id: String,
    caption: Option<String>,
    created_at: i64,
    expires_at: i64,
    viewed: i64,
    username: String,
    display_name: String,
    account_created_at: i64,
    media_json: String,
}

pub async fn create_story(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    let body: CreateStoryRequest = read_json(req).await?;
    let caption = validate::caption(body.caption.as_deref())?;
    let media = store::media(&ctx.db, &body.media_id)
        .await?
        .filter(|row| row.owner_id == auth.account.id && row.ready())
        .ok_or_else(|| ApiError::bad_request("media_id must be a finished upload of yours"))?;
    if !matches!(media.kind(), MediaKind::Photo | MediaKind::Video) {
        return Err(ApiError::bad_request("Stories must be a photo or a video").into());
    }
    let now = now_ms();
    #[derive(Deserialize)]
    struct Count {
        value: i64,
    }
    let active = store::first::<Count>(
        &ctx.db,
        "SELECT COUNT(*) AS value FROM stories WHERE account_id = ? AND expires_at > ?",
        &[s(&auth.account.id), n(now)],
    )
    .await?
    .map_or(0, |c| c.value);
    if active >= STORIES_ACTIVE_MAX {
        return Err(ApiError::conflict("Too many active stories").into());
    }
    let id = new_id()?;
    store::run(
        &ctx.db,
        "INSERT INTO stories (id, account_id, media_id, caption, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
        &[s(&id), s(&auth.account.id), s(&media.id), opt_s(caption.as_deref()), n(now), n(now + STORY_TTL_MS)],
    )
    .await?;
    json(
        &StoryView {
            id,
            media: media.attachment(),
            caption,
            created_at: now,
            expires_at: now + STORY_TTL_MS,
            viewed: false,
        },
        201,
    )
}

/// Active stories of the caller and their contacts, grouped by author.
pub async fn stories(ctx: &Ctx, auth: &Auth) -> AppResult<Response> {
    let me = &auth.account.id;
    let rows: Vec<StoryRow> = store::all(
        &ctx.db,
        "SELECT st.id, st.account_id, st.caption, st.created_at, st.expires_at,
           EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = st.id AND v.viewer_id = ?1) AS viewed,
           a.username, a.display_name, a.created_at AS account_created_at,
           json_object('id', m.id, 'kind', m.kind, 'name', m.name, 'mime', m.mime, 'size', m.size,
             'width', m.width, 'height', m.height, 'duration_ms', m.duration_ms, 'thumbnail', m.thumbnail) AS media_json
         FROM stories st
         JOIN accounts a ON a.id = st.account_id AND a.disabled_at IS NULL
         JOIN media m ON m.id = st.media_id
         WHERE st.expires_at > ?2 AND st.account_id IN (SELECT account_id FROM contacts WHERE viewer = ?1)
         ORDER BY CASE WHEN st.account_id = ?1 THEN 0 ELSE 1 END, st.account_id, st.created_at
         LIMIT 500",
        &[s(me), n(now_ms())],
    )
    .await?;
    let mut groups: Vec<StoryGroup> = Vec::new();
    for row in rows {
        let story = StoryView {
            id: row.id,
            media: serde_json::from_str(&row.media_json)?,
            caption: row.caption,
            created_at: row.created_at,
            expires_at: row.expires_at,
            viewed: row.viewed != 0,
        };
        match groups.last_mut() {
            Some(group) if group.account.id == row.account_id => group.stories.push(story),
            _ => groups.push(StoryGroup {
                account: AccountView {
                    id: row.account_id,
                    username: row.username,
                    display_name: row.display_name,
                    created_at: row.account_created_at,
                    bot: false,
                },
                stories: vec![story],
            }),
        }
    }
    // Authors with unseen stories first (after the caller).
    groups.sort_by_key(|g| (g.account.id != *me, g.stories.iter().all(|s| s.viewed)));
    json(&groups, 200)
}

async fn visible_story(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<(String, String)> {
    if !ids::is_id(id) {
        return Err(ApiError::not_found("Story").into());
    }
    #[derive(Deserialize)]
    struct Row {
        id: String,
        account_id: String,
    }
    let row = store::first::<Row>(
        &ctx.db,
        "SELECT st.id, st.account_id FROM stories st
         WHERE st.id = ?1 AND st.expires_at > ?3
           AND st.account_id IN (SELECT account_id FROM contacts WHERE viewer = ?2)",
        &[s(id), s(&auth.account.id), n(now_ms())],
    )
    .await?
    .ok_or_else(|| ApiError::not_found("Story"))?;
    Ok((row.id, row.account_id))
}

pub async fn view_story(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let (story, owner) = visible_story(ctx, auth, id).await?;
    if owner != auth.account.id {
        store::run(
            &ctx.db,
            "INSERT INTO story_views (story_id, viewer_id, viewed_at) VALUES (?, ?, ?)
             ON CONFLICT(story_id, viewer_id) DO NOTHING",
            &[s(&story), s(&auth.account.id), n(now_ms())],
        )
        .await?;
    }
    no_content()
}

pub async fn story_views(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let (story, owner) = visible_story(ctx, auth, id).await?;
    if owner != auth.account.id {
        return Err(ApiError::forbidden("Only the author can see viewers").into());
    }
    #[derive(Deserialize)]
    struct Row {
        id: String,
        username: String,
        display_name: String,
        created_at: i64,
        bot: i64,
        viewed_at: i64,
    }
    let rows: Vec<Row> = store::all(
        &ctx.db,
        &format!(
            "SELECT {}, v.viewed_at FROM story_views v JOIN accounts a ON a.id = v.viewer_id
             WHERE v.story_id = ? ORDER BY v.viewed_at DESC LIMIT 500",
            store::ACCOUNT_COLUMNS
        ),
        &[s(&story)],
    )
    .await?;
    let list: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|r| {
            js!({
                "account": AccountView { id: r.id, username: r.username, display_name: r.display_name, created_at: r.created_at, bot: r.bot != 0 },
                "viewed_at": r.viewed_at,
            })
        })
        .collect();
    json(&list, 200)
}

pub async fn delete_story(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    if !ids::is_id(id) {
        return Err(ApiError::not_found("Story").into());
    }
    let removed = store::run(
        &ctx.db,
        "DELETE FROM stories WHERE id = ? AND account_id = ?",
        &[s(id), s(&auth.account.id)],
    )
    .await?;
    if removed == 0 {
        return Err(ApiError::not_found("Story").into());
    }
    no_content()
}
