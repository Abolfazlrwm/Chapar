// Copyright (c) 2026 Abolfazlrwm
//! D1 queries: accounts, sessions, conversation index and memberships.

use crate::error::AppResult;
use chapar_core::protocol::{
    AccountView, ConversationKind, ConversationView, LastMessage, MemberView, Role, SessionView,
};
use chapar_core::throttle::Attempts;
use serde::Deserialize;
use worker::wasm_bindgen::JsValue;
use worker::{D1Database, D1PreparedStatement};

pub fn s(value: &str) -> JsValue {
    JsValue::from_str(value)
}

pub fn n(value: i64) -> JsValue {
    JsValue::from_f64(value as f64)
}

pub fn opt_s(value: Option<&str>) -> JsValue {
    value.map_or(JsValue::NULL, s)
}

pub fn stmt(db: &D1Database, query: &str, values: &[JsValue]) -> AppResult<D1PreparedStatement> {
    Ok(db.prepare(query).bind(values)?)
}

pub async fn first<T: for<'a> Deserialize<'a>>(
    db: &D1Database,
    query: &str,
    values: &[JsValue],
) -> AppResult<Option<T>> {
    Ok(stmt(db, query, values)?.first::<T>(None).await?)
}

pub async fn all<T: for<'a> Deserialize<'a>>(
    db: &D1Database,
    query: &str,
    values: &[JsValue],
) -> AppResult<Vec<T>> {
    Ok(stmt(db, query, values)?.all().await?.results::<T>()?)
}

/// Runs a statement and returns the number of changed rows.
pub async fn run(db: &D1Database, query: &str, values: &[JsValue]) -> AppResult<usize> {
    let result = stmt(db, query, values)?.run().await?;
    Ok(result.meta()?.and_then(|meta| meta.changes).unwrap_or(0))
}

pub fn is_unique_violation(error: &worker::Error) -> bool {
    error.to_string().contains("UNIQUE constraint failed")
}

// ---------- accounts ----------

#[derive(Deserialize)]
pub struct AccountRow {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub created_at: i64,
    #[serde(default)]
    pub bot: i64,
}

/// Columns for [`AccountRow`] from the `accounts` table aliased as `a`.
pub const ACCOUNT_COLUMNS: &str =
    "a.id, a.username, a.display_name, a.created_at, (a.bot_owner_id IS NOT NULL) AS bot";

impl From<AccountRow> for AccountView {
    fn from(row: AccountRow) -> Self {
        AccountView {
            id: row.id,
            username: row.username,
            display_name: row.display_name,
            created_at: row.created_at,
            bot: row.bot != 0,
        }
    }
}

#[derive(Deserialize)]
pub struct CredentialRow {
    pub id: String,
    pub password_hash: String,
}

pub async fn account(db: &D1Database, id: &str) -> AppResult<Option<AccountView>> {
    Ok(first::<AccountRow>(
        db,
        &format!(
            "SELECT {ACCOUNT_COLUMNS} FROM accounts a WHERE a.id = ? AND a.disabled_at IS NULL"
        ),
        &[s(id)],
    )
    .await?
    .map(Into::into))
}

pub async fn credentials(db: &D1Database, username: &str) -> AppResult<Option<CredentialRow>> {
    first::<CredentialRow>(
        db,
        "SELECT id, password_hash FROM accounts WHERE username = ? AND disabled_at IS NULL",
        &[s(username)],
    )
    .await
}

/// Ids from `candidates` that belong to active accounts.
pub async fn existing_accounts(db: &D1Database, candidates: &[String]) -> AppResult<Vec<String>> {
    #[derive(Deserialize)]
    struct IdRow {
        id: String,
    }
    let list = serde_json::to_string(candidates)?;
    Ok(all::<IdRow>(
        db,
        "SELECT id FROM accounts WHERE disabled_at IS NULL AND id IN (SELECT value FROM json_each(?))",
        &[s(&list)],
    )
    .await?
    .into_iter()
    .map(|row| row.id)
    .collect())
}

// ---------- sessions ----------

#[derive(Deserialize)]
pub struct SessionRow {
    pub id: String,
    pub account_id: String,
    pub device_name: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub expires_at: i64,
}

impl SessionRow {
    pub fn view(self, current_id: &str) -> SessionView {
        SessionView {
            current: self.id == current_id,
            id: self.id,
            device_name: self.device_name,
            created_at: self.created_at,
            last_seen_at: self.last_seen_at,
            expires_at: self.expires_at,
        }
    }
}

pub const SESSION_COLUMNS: &str =
    "id, account_id, device_name, created_at, last_seen_at, expires_at";

pub async fn session_by_hash(db: &D1Database, token_hash: &str) -> AppResult<Option<SessionRow>> {
    first::<SessionRow>(
        db,
        "SELECT s.id, s.account_id, s.device_name, s.created_at, s.last_seen_at, s.expires_at
         FROM sessions s JOIN accounts a ON a.id = s.account_id
         WHERE s.token_hash = ? AND a.disabled_at IS NULL",
        &[s(token_hash)],
    )
    .await
}

// ---------- login throttle ----------

#[derive(Deserialize)]
struct AttemptsRow {
    failures: i64,
    window_started_at: i64,
    locked_until: Option<i64>,
}

pub async fn attempts(db: &D1Database, key: &str) -> AppResult<Option<Attempts>> {
    Ok(first::<AttemptsRow>(
        db,
        "SELECT failures, window_started_at, locked_until FROM login_attempts WHERE key = ?",
        &[s(key)],
    )
    .await?
    .map(|row| Attempts {
        failures: row.failures,
        window_started_at: row.window_started_at,
        locked_until: row.locked_until,
    }))
}

pub async fn save_attempts(db: &D1Database, key: &str, record: Attempts) -> AppResult<()> {
    run(
        db,
        "INSERT INTO login_attempts (key, failures, window_started_at, locked_until) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET failures = excluded.failures,
           window_started_at = excluded.window_started_at, locked_until = excluded.locked_until",
        &[
            s(key),
            n(record.failures),
            n(record.window_started_at),
            record.locked_until.map_or(JsValue::NULL, n),
        ],
    )
    .await?;
    Ok(())
}

pub async fn clear_attempts(db: &D1Database, key: &str) -> AppResult<()> {
    run(db, "DELETE FROM login_attempts WHERE key = ?", &[s(key)]).await?;
    Ok(())
}

// ---------- conversations ----------

#[derive(Deserialize)]
struct ConversationRow {
    id: String,
    kind: String,
    title: Option<String>,
    broadcast: i64,
    #[serde(default)]
    secret: i64,
    public_handle: Option<String>,
    description: Option<String>,
    created_at: i64,
    updated_at: i64,
    last_seq: i64,
    last_sender_id: Option<String>,
    last_preview: Option<String>,
    last_message_at: Option<i64>,
    last_attachment_kind: Option<String>,
    last_attachment_count: i64,
    role: String,
    last_read_seq: i64,
    muted_until: Option<i64>,
    peer_id: Option<String>,
    peer_username: Option<String>,
    peer_display_name: Option<String>,
    peer_created_at: Option<i64>,
    peer_bot: Option<i64>,
}

const CONVERSATION_SELECT: &str = "
SELECT c.id, c.kind, c.title, c.broadcast, c.secret, c.public_handle, c.description, c.created_at, c.updated_at, c.last_seq, c.last_sender_id,
       c.last_preview, c.last_message_at, c.last_attachment_kind, c.last_attachment_count,
       m.role, m.last_read_seq, m.muted_until,
       p.id AS peer_id, p.username AS peer_username, p.display_name AS peer_display_name,
       p.created_at AS peer_created_at, (p.bot_owner_id IS NOT NULL) AS peer_bot
FROM memberships m
JOIN conversations c ON c.id = m.conversation_id
LEFT JOIN memberships pm
  ON c.kind = 'direct' AND pm.conversation_id = c.id AND pm.account_id <> m.account_id
LEFT JOIN accounts p ON p.id = pm.account_id
WHERE m.account_id = ?";

fn conversation_view(row: ConversationRow, me: &AccountView) -> ConversationView {
    let kind = match ConversationKind::parse(&row.kind).unwrap_or(ConversationKind::Group) {
        ConversationKind::Group if row.broadcast != 0 => ConversationKind::Channel,
        kind => kind,
    };
    let peer = match (kind, row.peer_id) {
        (ConversationKind::Direct, Some(id)) => Some(AccountView {
            id,
            username: row.peer_username.unwrap_or_default(),
            display_name: row.peer_display_name.unwrap_or_default(),
            created_at: row.peer_created_at.unwrap_or_default(),
            bot: row.peer_bot.unwrap_or_default() != 0,
        }),
        // A direct conversation with oneself works as "saved messages".
        (ConversationKind::Direct, None) => Some(me.clone()),
        _ => None,
    };
    let last_message = match (row.last_sender_id, row.last_message_at) {
        (Some(sender_id), Some(at)) if row.last_seq > 0 => Some(LastMessage {
            seq: row.last_seq,
            sender_id,
            preview: row.last_preview,
            attachment_kind: row
                .last_attachment_kind
                .as_deref()
                .and_then(chapar_core::media::MediaKind::parse),
            attachment_count: row.last_attachment_count,
            at,
        }),
        _ => None,
    };
    ConversationView {
        id: row.id,
        kind,
        secret: row.secret != 0,
        title: row.title,
        handle: row.public_handle,
        description: row.description,
        peer,
        role: Role::parse(&row.role).unwrap_or(Role::Member),
        last_seq: row.last_seq,
        last_read_seq: row.last_read_seq,
        unread: (row.last_seq - row.last_read_seq).max(0),
        last_message,
        muted_until: row.muted_until,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

pub async fn conversations(db: &D1Database, me: &AccountView) -> AppResult<Vec<ConversationView>> {
    let query = format!("{CONVERSATION_SELECT} ORDER BY c.updated_at DESC LIMIT 500");
    Ok(all::<ConversationRow>(db, &query, &[s(&me.id)])
        .await?
        .into_iter()
        .map(|row| conversation_view(row, me))
        .collect())
}

pub async fn conversation(
    db: &D1Database,
    me: &AccountView,
    id: &str,
) -> AppResult<Option<ConversationView>> {
    let query = format!("{CONVERSATION_SELECT} AND c.id = ?");
    Ok(first::<ConversationRow>(db, &query, &[s(&me.id), s(id)])
        .await?
        .map(|row| conversation_view(row, me)))
}

#[derive(Deserialize)]
pub struct MembershipRow {
    pub kind: String,
    pub role: String,
    pub broadcast: i64,
    #[serde(default)]
    pub secret: i64,
}

pub async fn membership(
    db: &D1Database,
    conversation_id: &str,
    account_id: &str,
) -> AppResult<Option<MembershipRow>> {
    first::<MembershipRow>(
        db,
        "SELECT c.kind, m.role, c.broadcast, c.secret FROM memberships m JOIN conversations c ON c.id = m.conversation_id
         WHERE m.conversation_id = ? AND m.account_id = ?",
        &[s(conversation_id), s(account_id)],
    )
    .await
}

pub async fn member_ids(db: &D1Database, conversation_id: &str) -> AppResult<Vec<String>> {
    #[derive(Deserialize)]
    struct Row {
        account_id: String,
    }
    Ok(all::<Row>(
        db,
        "SELECT account_id FROM memberships WHERE conversation_id = ?",
        &[s(conversation_id)],
    )
    .await?
    .into_iter()
    .map(|row| row.account_id)
    .collect())
}

pub async fn members(db: &D1Database, conversation_id: &str) -> AppResult<Vec<MemberView>> {
    #[derive(Deserialize)]
    struct Row {
        id: String,
        username: String,
        display_name: String,
        created_at: i64,
        bot: i64,
        role: String,
        joined_at: i64,
        last_read_seq: i64,
    }
    Ok(all::<Row>(
        db,
        "SELECT a.id, a.username, a.display_name, a.created_at, (a.bot_owner_id IS NOT NULL) AS bot,
                m.role, m.joined_at, m.last_read_seq
         FROM memberships m JOIN accounts a ON a.id = m.account_id
         WHERE m.conversation_id = ? ORDER BY m.joined_at, a.username LIMIT 1000",
        &[s(conversation_id)],
    )
    .await?
    .into_iter()
    .map(|row| MemberView {
        account: AccountView {
            id: row.id,
            username: row.username,
            display_name: row.display_name,
            created_at: row.created_at,
            bot: row.bot != 0,
        },
        role: Role::parse(&row.role).unwrap_or(Role::Member),
        joined_at: row.joined_at,
        last_read_seq: row.last_read_seq,
    })
    .collect())
}

// ---------- media ----------

#[derive(Deserialize)]
pub struct MediaRow {
    pub id: String,
    pub owner_id: String,
    pub kind: String,
    pub name: String,
    pub mime: String,
    pub size: i64,
    pub chunk_size: i64,
    pub chunk_count: i64,
    pub status: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub thumbnail: Option<String>,
    pub created_at: i64,
}

pub const MEDIA_COLUMNS: &str =
    "id, owner_id, kind, name, mime, size, chunk_size, chunk_count, status, \
     width, height, duration_ms, thumbnail, created_at";

impl MediaRow {
    pub fn kind(&self) -> chapar_core::media::MediaKind {
        chapar_core::media::MediaKind::parse(&self.kind)
            .unwrap_or(chapar_core::media::MediaKind::File)
    }

    pub fn ready(&self) -> bool {
        self.status == "ready"
    }

    pub fn attachment(&self) -> chapar_core::protocol::AttachmentView {
        chapar_core::protocol::AttachmentView {
            id: self.id.clone(),
            kind: self.kind(),
            name: self.name.clone(),
            mime: self.mime.clone(),
            size: self.size,
            width: self.width,
            height: self.height,
            duration_ms: self.duration_ms,
            thumbnail: self.thumbnail.clone(),
        }
    }

    pub fn view(&self, received_chunks: Option<Vec<u32>>) -> chapar_core::protocol::MediaView {
        chapar_core::protocol::MediaView {
            attachment: self.attachment(),
            owner_id: self.owner_id.clone(),
            status: if self.ready() {
                chapar_core::protocol::MediaStatus::Ready
            } else {
                chapar_core::protocol::MediaStatus::Uploading
            },
            chunk_size: self.chunk_size,
            chunk_count: self.chunk_count,
            received_chunks,
            created_at: self.created_at,
        }
    }
}

pub async fn media(db: &D1Database, id: &str) -> AppResult<Option<MediaRow>> {
    first::<MediaRow>(
        db,
        &format!("SELECT {MEDIA_COLUMNS} FROM media WHERE id = ?"),
        &[s(id)],
    )
    .await
}

/// True when `account_id` owns the file or shares a conversation it was sent to.
pub async fn can_read_media(db: &D1Database, media_id: &str, account_id: &str) -> AppResult<bool> {
    #[derive(Deserialize)]
    struct Row {
        #[allow(dead_code)]
        ok: i64,
    }
    Ok(first::<Row>(
        db,
        "SELECT 1 AS ok FROM media m WHERE m.id = ?1 AND (m.owner_id = ?2 OR EXISTS (
           SELECT 1 FROM media_links l JOIN memberships ms ON ms.conversation_id = l.conversation_id
           WHERE l.media_id = m.id AND ms.account_id = ?2) OR EXISTS (
           SELECT 1 FROM stories st WHERE st.media_id = m.id AND st.expires_at > ?3
             AND st.account_id IN (SELECT account_id FROM contacts WHERE viewer = ?2)))",
        &[s(media_id), s(account_id), n(crate::platform::now_ms())],
    )
    .await?
    .is_some())
}
