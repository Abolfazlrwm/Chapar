// Copyright (c) 2026 Abolfazlrwm
//! `/v2/media` endpoints and media handling for messages.

use crate::error::AppResult;
use crate::http::{json, no_content, query, read_json};
use crate::internal::{decode, Outcome};
use crate::media_store::{ChunkStatus, ChunkStored};
use crate::platform::{new_id, now_ms};
use crate::routes::{session_for_token, Auth, Ctx};
use crate::store::{self, n, s, MediaRow};
use chapar_core::media::{self, MediaKind, CHUNK_BYTES, LINK_TTL_MS, UPLOAD_TTL_MS};
use chapar_core::protocol::{AttachmentView, CreateMediaRequest, MediaLink};
use chapar_core::{ids, token, ApiError, ErrorCode};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::json as js;
use worker::js_sys::Uint8Array;
use worker::wasm_bindgen::JsValue;
use worker::{
    console_error, Env, Headers, Method, Request, RequestInit, Response, ResponseBuilder, Stub,
};

pub const BINDING: &str = "MEDIA";
const SIGNING_KEY: &str = "MEDIA_SIGNING_KEY";

fn stub(env: &Env, media_id: &str) -> AppResult<Stub> {
    Ok(env
        .durable_object(BINDING)?
        .id_from_name(media_id)?
        .get_stub()?)
}

async fn store_call<T: DeserializeOwned>(
    env: &Env,
    media_id: &str,
    path: &str,
    method: Method,
    body: Option<JsValue>,
    headers: Headers,
) -> AppResult<T> {
    let mut init = RequestInit::new();
    init.with_method(method)
        .with_headers(headers)
        .with_body(body);
    let request = Request::new_with_init(&format!("https://media.internal{path}"), &init)?;
    let mut response = stub(env, media_id)?.fetch_with_request(request).await?;
    match decode::<T>(&mut response).await? {
        Outcome::Done(value) => Ok(value),
        Outcome::Uninitialized => Err(ApiError::internal().into()),
    }
}

fn signing_key(env: &Env) -> AppResult<Vec<u8>> {
    let value = env
        .secret(SIGNING_KEY)
        .map(|secret| secret.to_string())
        .or_else(|_| env.var(SIGNING_KEY).map(|var| var.to_string()));
    match value {
        Ok(key) if key.len() >= 32 => Ok(key.into_bytes()),
        _ => {
            console_error!("{SIGNING_KEY} is missing or shorter than 32 characters");
            Err(ApiError::internal().into())
        }
    }
}

fn media_id(raw: &str) -> AppResult<&str> {
    if ids::is_id(raw) {
        Ok(raw)
    } else {
        Err(ApiError::not_found("Media").into())
    }
}

async fn owned(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<MediaRow> {
    store::media(&ctx.db, media_id(id)?)
        .await?
        .filter(|row| row.owner_id == auth.account.id)
        .ok_or_else(|| ApiError::not_found("Media").into())
}

async fn readable(ctx: &Ctx, account_id: &str, id: &str) -> AppResult<MediaRow> {
    let id = media_id(id)?;
    let row = store::media(&ctx.db, id).await?;
    match row {
        Some(row) if row.owner_id == account_id => Ok(row),
        Some(row) if row.ready() && store::can_read_media(&ctx.db, id, account_id).await? => {
            Ok(row)
        }
        _ => Err(ApiError::not_found("Media").into()),
    }
}

// ---------- upload ----------

pub async fn create(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    let body: CreateMediaRequest = read_json(req).await?;
    let name = media::file_name(&body.name)?;
    let mime = media::mime(body.mime.as_deref());
    media::validate_size(body.size)?;
    let kind = MediaKind::classify(&mime, body.voice, body.as_file);
    let width = media::validate_dimension(body.width, "width")?;
    let height = media::validate_dimension(body.height, "height")?;
    let duration_ms = media::validate_dimension(body.duration_ms, "duration_ms")?;
    let thumbnail = media::validate_thumbnail(body.thumbnail.as_deref())?;
    let me = &auth.account.id;
    let now = now_ms();

    // Forget uploads abandoned long ago, then enforce the storage quota.
    store::run(
        &ctx.db,
        "DELETE FROM media WHERE owner_id = ? AND status = 'uploading' AND created_at < ?",
        &[s(me), n(now - UPLOAD_TTL_MS)],
    )
    .await?;
    #[derive(Deserialize)]
    struct Used {
        value: i64,
    }
    let used = store::first::<Used>(
        &ctx.db,
        "SELECT COALESCE(SUM(size), 0) AS value FROM media WHERE owner_id = ?",
        &[s(me)],
    )
    .await?
    .map_or(0, |row| row.value) as u64;
    if used + body.size > media::ACCOUNT_QUOTA_BYTES {
        return Err(ApiError::new(ErrorCode::PayloadTooLarge, "Storage quota exceeded").into());
    }

    let id = new_id()?;
    let chunk_count = media::chunk_count(body.size, CHUNK_BYTES);
    store::run(
        &ctx.db,
        "INSERT INTO media (id, owner_id, kind, name, mime, size, chunk_size, chunk_count, status,
           width, height, duration_ms, thumbnail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploading', ?, ?, ?, ?, ?)",
        &[
            s(&id),
            s(me),
            s(kind.as_str()),
            s(&name),
            s(&mime),
            n(body.size as i64),
            n(CHUNK_BYTES as i64),
            n(i64::from(chunk_count)),
            width.map_or(JsValue::NULL, n),
            height.map_or(JsValue::NULL, n),
            duration_ms.map_or(JsValue::NULL, n),
            thumbnail.as_deref().map_or(JsValue::NULL, s),
            n(now),
        ],
    )
    .await?;

    let init = js!({
        "size": body.size,
        "chunk_size": CHUNK_BYTES,
        "chunk_count": chunk_count,
        "expires_at": now + UPLOAD_TTL_MS,
    });
    let headers = Headers::new();
    headers.set("content-type", "application/json")?;
    let status: ChunkStatus = store_call(
        &ctx.env,
        &id,
        "/init",
        Method::Post,
        Some(JsValue::from_str(&init.to_string())),
        headers,
    )
    .await?;

    let row = store::media(&ctx.db, &id)
        .await?
        .ok_or_else(ApiError::internal)?;
    json(&row.view(Some(status.received)), 201)
}

pub async fn get(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let row = readable(ctx, &auth.account.id, id).await?;
    let received = if row.ready() || row.owner_id != auth.account.id {
        None
    } else {
        let status: ChunkStatus = store_call(
            &ctx.env,
            &row.id,
            "/status",
            Method::Get,
            None,
            Headers::new(),
        )
        .await?;
        Some(status.received)
    };
    json(&row.view(received), 200)
}

pub async fn put_chunk(
    ctx: &Ctx,
    auth: &Auth,
    id: &str,
    index: &str,
    req: &mut Request,
) -> AppResult<Response> {
    let row = owned(ctx, auth, id).await?;
    if row.ready() {
        return Err(ApiError::conflict("Upload is already complete").into());
    }
    let index: u32 = index
        .parse()
        .map_err(|_| ApiError::bad_request("Invalid chunk index"))?;
    let bytes = req.bytes().await?;
    if bytes.len() as i64 > row.chunk_size {
        return Err(ApiError::new(
            ErrorCode::PayloadTooLarge,
            "Chunk is larger than the chunk size",
        )
        .into());
    }
    let headers = Headers::new();
    if let Some(checksum) = req.headers().get("x-chunk-sha256")? {
        headers.set("x-chunk-sha256", &checksum)?;
    }
    let body = Uint8Array::from(bytes.as_slice());
    let stored: ChunkStored = store_call(
        &ctx.env,
        &row.id,
        &format!("/chunk?index={index}"),
        Method::Put,
        Some(body.into()),
        headers,
    )
    .await?;
    json(&stored, 200)
}

pub async fn complete(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let row = owned(ctx, auth, id).await?;
    if !row.ready() {
        let _: ChunkStatus = store_call(
            &ctx.env,
            &row.id,
            "/complete",
            Method::Post,
            None,
            Headers::new(),
        )
        .await?;
        store::run(
            &ctx.db,
            "UPDATE media SET status = 'ready', completed_at = ? WHERE id = ?",
            &[n(now_ms()), s(&row.id)],
        )
        .await?;
    }
    let row = store::media(&ctx.db, &row.id)
        .await?
        .ok_or_else(ApiError::internal)?;
    json(&row.view(None), 200)
}

pub async fn delete(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let row = owned(ctx, auth, id).await?;
    #[derive(Deserialize)]
    struct Row {
        #[allow(dead_code)]
        media_id: String,
    }
    if store::first::<Row>(
        &ctx.db,
        "SELECT media_id FROM media_links WHERE media_id = ? LIMIT 1",
        &[s(&row.id)],
    )
    .await?
    .is_some()
    {
        return Err(ApiError::conflict("Media that has been sent cannot be deleted").into());
    }
    let _: ChunkStatus = store_call(
        &ctx.env,
        &row.id,
        "/purge",
        Method::Post,
        None,
        Headers::new(),
    )
    .await?;
    store::run(&ctx.db, "DELETE FROM media WHERE id = ?", &[s(&row.id)]).await?;
    no_content()
}

// ---------- download ----------

/// A link usable from `<img>`/`<video>` tags. Expiry is rounded up to the hour
/// so repeated requests yield the same URL and hit the browser cache.
pub async fn link(ctx: &Ctx, auth: &Auth, id: &str) -> AppResult<Response> {
    let row = readable(ctx, &auth.account.id, id).await?;
    if !row.ready() {
        return Err(ApiError::conflict("Upload is not complete").into());
    }
    const HOUR: i64 = 60 * 60 * 1000;
    let expires_at = (now_ms() + LINK_TTL_MS).div_euclid(HOUR) * HOUR + HOUR;
    let sig = media::sign_link(&signing_key(&ctx.env)?, &row.id, expires_at);
    json(
        &MediaLink {
            url: format!("/v2/media/{}/content?exp={expires_at}&sig={sig}", row.id),
            expires_at,
        },
        200,
    )
}

pub async fn content(ctx: &Ctx, req: &Request, id: &str) -> AppResult<Response> {
    let id = media_id(id)?;
    let params = query(req)?;
    let signed = match (
        params.get("exp").and_then(|e| e.parse::<i64>().ok()),
        params.get("sig"),
    ) {
        (Some(exp), Some(sig)) => {
            if !media::verify_link(&signing_key(&ctx.env)?, id, exp, sig, now_ms()) {
                return Err(
                    ApiError::new(ErrorCode::Forbidden, "Link is invalid or expired").into(),
                );
            }
            true
        }
        _ => false,
    };
    let row = if signed {
        store::media(&ctx.db, id)
            .await?
            .filter(MediaRow::ready)
            .ok_or_else(|| ApiError::not_found("Media"))?
    } else {
        let header = req.headers().get("authorization")?;
        let token =
            token::from_authorization(header.as_deref()).ok_or_else(ApiError::unauthorized)?;
        let auth = session_for_token(ctx, token).await?;
        let row = readable(ctx, &auth.account.id, id).await?;
        if !row.ready() {
            return Err(ApiError::conflict("Upload is not complete").into());
        }
        row
    };

    let etag = format!("\"{}\"", row.id);
    let cache = if signed {
        "private, max-age=86400, immutable"
    } else {
        "private, no-cache"
    };
    let headers = Headers::new();
    headers.set("etag", &etag)?;
    headers.set("cache-control", cache)?;
    headers.set("x-content-type-options", "nosniff")?;
    headers.set("content-security-policy", "default-src 'none'; sandbox")?;
    headers.set("access-control-allow-origin", "*")?;
    headers.set(
        "access-control-expose-headers",
        "content-range, content-length, etag",
    )?;
    if req
        .headers()
        .get("if-none-match")?
        .is_some_and(|value| value.split(',').any(|v| v.trim() == etag))
    {
        return Ok(Response::empty()?.with_status(304).with_headers(headers));
    }

    let top = row.mime.split('/').next().unwrap_or_default();
    let inline = row.kind().inline()
        && matches!(top, "image" | "video" | "audio")
        && row.mime != "image/svg+xml"
        && !params.contains_key("download");
    headers.set(
        "content-type",
        if inline {
            &row.mime
        } else {
            "application/octet-stream"
        },
    )?;
    headers.set(
        "content-disposition",
        &media::content_disposition(&row.name, inline),
    )?;

    let forward = Headers::new();
    if let Some(range) = req.headers().get("range")? {
        forward.set("range", &range)?;
    }
    let mut init = RequestInit::new();
    init.with_headers(forward);
    let request = Request::new_with_init("https://media.internal/content", &init)?;
    let response = stub(&ctx.env, &row.id)?.fetch_with_request(request).await?;
    let status = response.status_code();
    for name in ["content-range", "accept-ranges"] {
        if let Some(value) = response.headers().get(name)? {
            headers.set(name, &value)?;
        }
    }
    if !(status == 200 || status == 206 || status == 416) {
        console_error!("media content for {} failed with {status}", row.id);
        return Err(ApiError::internal().into());
    }
    let raw: web_sys::Response = response.into();
    let builder = ResponseBuilder::new()
        .with_status(status)
        .with_headers(headers);
    Ok(match raw.body() {
        Some(stream) => builder.stream(stream),
        None => builder.empty(),
    })
}

// ---------- messages ----------

/// Resolves attachment ids for a new message: each must be a finished upload
/// owned by the sender. Grants the conversation read access to them.
pub async fn attach(
    ctx: &Ctx,
    auth: &Auth,
    conversation_id: &str,
    ids_in: &[String],
) -> AppResult<Vec<AttachmentView>> {
    if ids_in.is_empty() {
        return Ok(Vec::new());
    }
    if ids_in.len() > media::ATTACHMENTS_MAX {
        return Err(ApiError::bad_request(format!(
            "A message can carry at most {} attachments",
            media::ATTACHMENTS_MAX
        ))
        .into());
    }
    let mut unique = ids_in.to_vec();
    unique.sort();
    unique.dedup();
    if unique.len() != ids_in.len() || unique.iter().any(|id| !ids::is_id(id)) {
        return Err(ApiError::bad_request("attachments must be distinct media ids").into());
    }
    let list = serde_json::to_string(ids_in)?;
    let rows: Vec<MediaRow> = store::all(
        &ctx.db,
        &format!(
            "SELECT {} FROM media WHERE owner_id = ? AND status = 'ready' AND id IN (SELECT value FROM json_each(?))",
            store::MEDIA_COLUMNS
        ),
        &[s(&auth.account.id), s(&list)],
    )
    .await?;
    if rows.len() != ids_in.len() {
        return Err(
            ApiError::bad_request("Every attachment must be a finished upload of yours").into(),
        );
    }
    store::run(
        &ctx.db,
        "INSERT INTO media_links (media_id, conversation_id)
         SELECT value, ? FROM json_each(?) WHERE true
         ON CONFLICT(media_id, conversation_id) DO NOTHING",
        &[s(conversation_id), s(&list)],
    )
    .await?;
    // Keep the order the sender chose for the album.
    Ok(ids_in
        .iter()
        .filter_map(|id| {
            rows.iter()
                .find(|row| &row.id == id)
                .map(MediaRow::attachment)
        })
        .collect())
}

/// `GET /v2/conversations/{id}/media?kind=media|files|audio|voice|links`
pub async fn gallery(
    ctx: &Ctx,
    auth: &Auth,
    conversation_id: &str,
    req: &Request,
) -> AppResult<Response> {
    let params = query(req)?;
    let before = crate::http::query_i64(&params, "before")?;
    let limit = chapar_core::validate::page_limit(params.get("limit").and_then(|l| l.parse().ok()));
    let kind = params.get("kind").map(String::as_str).unwrap_or("media");
    let (op, kinds): (&str, &[&str]) = match kind {
        "media" => ("gallery", &["photo", "video"]),
        "files" => ("gallery", &["file"]),
        "audio" => ("gallery", &["audio"]),
        "voice" => ("gallery", &["voice"]),
        "links" => ("links", &[]),
        _ => {
            return Err(
                ApiError::bad_request("kind must be media, files, audio, voice or links").into(),
            )
        }
    };
    let body =
        js!({ "account_id": auth.account.id, "kinds": kinds, "before": before, "limit": limit });
    let page: serde_json::Value = crate::routes::call(ctx, conversation_id, op, body).await?;
    json(&page, 200)
}
