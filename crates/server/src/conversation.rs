// Copyright (c) 2026 Abolfazlrwm
//! Durable Object that owns one conversation: membership cache, ordered
//! message log and the fan-out queue to members' inboxes.

use crate::error::{AppError, AppResult};
use crate::http::{json, raw_json};
use crate::internal::{self, UNINITIALIZED_STATUS};
use crate::platform::{new_id, now_ms};
use chapar_core::limits::{FANOUT_BATCH, FANOUT_INLINE};
use chapar_core::media::{extract_links, ATTACHMENTS_MAX};
use chapar_core::protocol::{
    AttachmentView, Event, GalleryItem, GalleryPage, LinkItem, MessagePage, MessageView,
};
use chapar_core::ApiError;
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use worker::{
    console_error, durable_object, DurableObject, Env, Request, Response, SqlStorage,
    SqlStorageValue, State,
};

/// Ordered schema steps; `counters.schema` records how many have been applied.
const MIGRATIONS: &[&str] = &[
    "
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS members (account_id TEXT PRIMARY KEY, last_read_seq INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  sender_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  text TEXT,
  reply_to INTEGER,
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER,
  version INTEGER NOT NULL,
  UNIQUE (sender_id, client_id)
);
CREATE INDEX IF NOT EXISTS messages_by_version ON messages(version);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
",
    "
ALTER TABLE messages ADD COLUMN attachments TEXT;
CREATE TABLE message_media (
  seq INTEGER NOT NULL,
  position INTEGER NOT NULL,
  media_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  PRIMARY KEY (seq, position)
);
CREATE INDEX message_media_by_kind ON message_media(kind, seq);
CREATE TABLE message_links (
  seq INTEGER NOT NULL,
  position INTEGER NOT NULL,
  url TEXT NOT NULL,
  PRIMARY KEY (seq, position)
);
",
    "ALTER TABLE messages ADD COLUMN encrypted TEXT;",
];

fn migrate(sql: &SqlStorage) -> worker::Result<()> {
    sql.exec(
        "CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL)",
        None,
    )?;
    let applied = sql
        .exec("SELECT value FROM counters WHERE name = 'schema'", None)?
        .to_array::<ValueRow>()?
        .first()
        .map_or(0, |row| row.value as usize);
    for (index, step) in MIGRATIONS.iter().enumerate().skip(applied) {
        sql.exec(step, None)?;
        sql.exec(
            "INSERT INTO counters (name, value) VALUES ('schema', ?)
             ON CONFLICT(name) DO UPDATE SET value = excluded.value",
            Some(vec![(index as i64 + 1).into()]),
        )?;
    }
    Ok(())
}

const MESSAGE_COLUMNS: &str =
    "seq, id, sender_id, client_id, text, reply_to, created_at, edited_at, \
     deleted_at, version, attachments, encrypted";
/// Extra rows fetched so a gallery page never splits an album.
const GALLERY_SLACK: i64 = ATTACHMENTS_MAX as i64;
const MAX_DELIVERY_ATTEMPTS: i64 = 10;
const RETRY_DELAY_MS: i64 = 5_000;

#[derive(Deserialize)]
struct MessageRow {
    seq: i64,
    id: String,
    sender_id: String,
    client_id: String,
    text: Option<String>,
    reply_to: Option<i64>,
    created_at: i64,
    edited_at: Option<i64>,
    deleted_at: Option<i64>,
    version: i64,
    attachments: Option<String>,
    #[serde(default)]
    encrypted: Option<String>,
}

fn parse_attachments(raw: Option<&str>) -> Vec<AttachmentView> {
    raw.and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_default()
}

impl MessageRow {
    fn view(self, conversation_id: &str) -> MessageView {
        MessageView {
            id: self.id,
            conversation_id: conversation_id.to_string(),
            seq: self.seq,
            version: self.version,
            sender_id: self.sender_id,
            client_id: self.client_id,
            text: self.text,
            encrypted: self.encrypted,
            attachments: parse_attachments(self.attachments.as_deref()),
            reply_to: self.reply_to,
            created_at: self.created_at,
            edited_at: self.edited_at,
            deleted_at: self.deleted_at,
        }
    }
}

#[derive(Deserialize)]
struct ValueRow {
    value: i64,
}

#[derive(Deserialize)]
struct TextRow {
    value: String,
}

#[derive(Deserialize)]
struct MemberRow {
    account_id: String,
    last_read_seq: i64,
}

#[derive(Deserialize)]
struct OutboxRow {
    id: i64,
    account_id: String,
    body: String,
    attempts: i64,
}

// ---------- operation bodies ----------

#[derive(Deserialize)]
pub struct InitBody {
    pub conversation_id: String,
    pub members: Vec<String>,
}

#[derive(Deserialize)]
struct MembersBody {
    account_ids: Vec<String>,
}

#[derive(Deserialize)]
struct AccountBody {
    account_id: String,
}

#[derive(Deserialize)]
struct SendBody {
    account_id: String,
    client_id: String,
    text: Option<String>,
    reply_to: Option<i64>,
    #[serde(default)]
    attachments: Vec<AttachmentView>,
    #[serde(default)]
    encrypted: Option<String>,
}

#[derive(Deserialize)]
struct ImportedMessage {
    sender_id: String,
    client_id: String,
    text: String,
    created_at: i64,
}

#[derive(Deserialize)]
struct ImportBody {
    messages: Vec<ImportedMessage>,
}

#[derive(Serialize)]
struct ImportOutcome {
    created: usize,
    last_seq: i64,
    last_sender_id: Option<String>,
    last_text: Option<String>,
    last_at: Option<i64>,
}

#[derive(Deserialize)]
struct SignalBody {
    account_id: String,
    to: Option<String>,
    kind: String,
    data: serde_json::Value,
}

#[derive(Deserialize)]
struct GalleryBody {
    account_id: String,
    kinds: Vec<String>,
    before: Option<i64>,
    limit: u32,
}

#[derive(Deserialize)]
struct GalleryRow {
    seq: i64,
    position: i64,
    id: String,
    sender_id: String,
    created_at: i64,
    attachments: Option<String>,
}

#[derive(Deserialize)]
struct LinkRow {
    seq: i64,
    id: String,
    sender_id: String,
    created_at: i64,
    url: String,
}

#[derive(Deserialize)]
struct ListBody {
    account_id: String,
    before: Option<i64>,
    after: Option<i64>,
    changed_since: Option<i64>,
    limit: u32,
}

#[derive(Deserialize)]
struct EditBody {
    account_id: String,
    seq: i64,
    text: Option<String>,
}

#[derive(Deserialize)]
struct ReadBody {
    account_id: String,
    seq: i64,
}

#[derive(Serialize, Deserialize)]
pub struct SendResult {
    pub message: MessageView,
    pub duplicate: bool,
}

#[derive(Serialize, Deserialize)]
pub struct ChangeResult {
    pub message: MessageView,
    pub is_last: bool,
    pub changed: bool,
}

#[derive(Serialize, Deserialize)]
pub struct ReadResult {
    pub seq: i64,
}

#[derive(Serialize, Deserialize)]
pub struct CountResult {
    pub count: i64,
}

#[durable_object]
pub struct Conversation {
    state: State,
    env: Env,
    sql: SqlStorage,
}

impl DurableObject for Conversation {
    fn new(state: State, env: Env) -> Self {
        let sql = state.storage().sql();
        if let Err(error) = migrate(&sql) {
            console_error!("conversation schema failed: {error}");
        }
        Self { state, env, sql }
    }

    async fn fetch(&self, mut req: Request) -> worker::Result<Response> {
        let op = req.path().trim_start_matches('/').to_string();
        match self.dispatch(&op, &mut req).await {
            Ok(response) => Ok(response),
            Err(error) => error.into_response(),
        }
    }

    async fn alarm(&self) -> worker::Result<Response> {
        if let Err(error) = self.flush_outbox().await {
            console_error!("outbox flush failed: {:?}", error.0);
        }
        Response::ok("ok")
    }
}

impl Conversation {
    async fn dispatch(&self, op: &str, req: &mut Request) -> AppResult<Response> {
        if op == "init" {
            let body: InitBody = req.json().await?;
            return self.init(body);
        }
        let Some(conversation_id) = self.conversation_id()? else {
            return Ok(raw_json(
                ApiError::internal().to_json(),
                UNINITIALIZED_STATUS,
            )?);
        };
        match op {
            "send" => {
                let body: SendBody = req.json().await?;
                json(&self.send(&conversation_id, body).await?, 200)
            }
            "list" => {
                let body: ListBody = req.json().await?;
                json(&self.list(&conversation_id, body)?, 200)
            }
            "edit" => {
                let body: EditBody = req.json().await?;
                json(&self.change(&conversation_id, body).await?, 200)
            }
            "read" => {
                let body: ReadBody = req.json().await?;
                json(&self.read(&conversation_id, body).await?, 200)
            }
            "gallery" => {
                let body: GalleryBody = req.json().await?;
                json(&self.gallery(&conversation_id, body)?, 200)
            }
            "links" => {
                let body: GalleryBody = req.json().await?;
                json(&self.links(body)?, 200)
            }
            "import" => {
                let body: ImportBody = req.json().await?;
                json(&self.import(&conversation_id, body)?, 200)
            }
            "signal" => {
                let body: SignalBody = req.json().await?;
                json(&self.signal(&conversation_id, body).await?, 200)
            }
            "typing" => {
                let body: AccountBody = req.json().await?;
                self.typing(&conversation_id, body).await?;
                json(&CountResult { count: 0 }, 200)
            }
            "add_members" => {
                let body: MembersBody = req.json().await?;
                json(&self.add_members(&conversation_id, body).await?, 200)
            }
            "remove_member" => {
                let body: AccountBody = req.json().await?;
                json(&self.remove_member(&conversation_id, body).await?, 200)
            }
            _ => Err(ApiError::not_found("Operation").into()),
        }
    }

    // ---------- SQL helpers ----------

    fn rows<T: serde::de::DeserializeOwned>(
        &self,
        query: &str,
        bindings: Vec<SqlStorageValue>,
    ) -> AppResult<Vec<T>> {
        Ok(self.sql.exec(query, Some(bindings))?.to_array::<T>()?)
    }

    fn first<T: serde::de::DeserializeOwned>(
        &self,
        query: &str,
        bindings: Vec<SqlStorageValue>,
    ) -> AppResult<Option<T>> {
        Ok(self.rows::<T>(query, bindings)?.into_iter().next())
    }

    fn run(&self, query: &str, bindings: Vec<SqlStorageValue>) -> AppResult<()> {
        self.sql.exec(query, Some(bindings))?;
        Ok(())
    }

    fn conversation_id(&self) -> AppResult<Option<String>> {
        Ok(self
            .first::<TextRow>(
                "SELECT value FROM meta WHERE key = 'conversation_id'",
                vec![],
            )?
            .map(|row| row.value))
    }

    fn member_ids(&self) -> AppResult<Vec<String>> {
        Ok(self
            .rows::<MemberRow>(
                "SELECT account_id, last_read_seq FROM members ORDER BY account_id",
                vec![],
            )?
            .into_iter()
            .map(|row| row.account_id)
            .collect())
    }

    fn member(&self, account_id: &str) -> AppResult<MemberRow> {
        self.first::<MemberRow>(
            "SELECT account_id, last_read_seq FROM members WHERE account_id = ?",
            vec![account_id.into()],
        )?
        .ok_or_else(|| ApiError::not_found("Conversation").into())
    }

    fn last_seq(&self) -> AppResult<i64> {
        Ok(self
            .first::<ValueRow>(
                "SELECT COALESCE(MAX(seq), 0) AS value FROM messages",
                vec![],
            )?
            .map_or(0, |row| row.value))
    }

    fn last_version(&self) -> AppResult<i64> {
        Ok(self
            .first::<ValueRow>("SELECT value FROM counters WHERE name = 'version'", vec![])?
            .map_or(0, |row| row.value))
    }

    fn next_version(&self) -> AppResult<i64> {
        self.first::<ValueRow>(
            "INSERT INTO counters (name, value) VALUES ('version', 1)
             ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value",
            vec![],
        )?
        .map(|row| row.value)
        .ok_or_else(|| ApiError::internal().into())
    }

    fn message(&self, seq: i64) -> AppResult<Option<MessageRow>> {
        self.first::<MessageRow>(
            &format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE seq = ?"),
            vec![seq.into()],
        )
    }

    // ---------- operations ----------

    fn init(&self, body: InitBody) -> AppResult<Response> {
        self.run(
            "INSERT INTO meta (key, value) VALUES ('conversation_id', ?) ON CONFLICT(key) DO NOTHING",
            vec![body.conversation_id.as_str().into()],
        )?;
        for account_id in &body.members {
            self.run(
                "INSERT INTO members (account_id) VALUES (?) ON CONFLICT(account_id) DO NOTHING",
                vec![account_id.as_str().into()],
            )?;
        }
        json(
            &CountResult {
                count: body.members.len() as i64,
            },
            200,
        )
    }

    async fn send(&self, conversation_id: &str, body: SendBody) -> AppResult<SendResult> {
        self.member(&body.account_id)?;
        if let Some(existing) = self.first::<MessageRow>(
            &format!(
                "SELECT {MESSAGE_COLUMNS} FROM messages WHERE sender_id = ? AND client_id = ?"
            ),
            vec![
                body.account_id.as_str().into(),
                body.client_id.as_str().into(),
            ],
        )? {
            return Ok(SendResult {
                message: existing.view(conversation_id),
                duplicate: true,
            });
        }
        if let Some(reply_to) = body.reply_to {
            if self.message(reply_to)?.is_none() {
                return Err(ApiError::bad_request("reply_to refers to an unknown message").into());
            }
        }

        let seq = self.last_seq()? + 1;
        let version = self.next_version()?;
        let id = new_id()?;
        let now = now_ms();
        let attachments_json = if body.attachments.is_empty() {
            None
        } else {
            Some(serde_json::to_string(&body.attachments)?)
        };
        self.run(
            "INSERT INTO messages (seq, id, sender_id, client_id, text, reply_to, created_at, version, attachments, encrypted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            vec![
                seq.into(),
                id.as_str().into(),
                body.account_id.as_str().into(),
                body.client_id.as_str().into(),
                body.text.as_deref().into(),
                body.reply_to.into(),
                now.into(),
                version.into(),
                attachments_json.into(),
                body.encrypted.as_deref().into(),
            ],
        )?;
        for (position, attachment) in body.attachments.iter().enumerate() {
            self.run(
                "INSERT INTO message_media (seq, position, media_id, kind) VALUES (?, ?, ?, ?)",
                vec![
                    seq.into(),
                    (position as i64).into(),
                    attachment.id.as_str().into(),
                    attachment.kind.as_str().into(),
                ],
            )?;
        }
        self.index_links(seq, body.text.as_deref())?;
        self.run(
            "UPDATE members SET last_read_seq = ? WHERE account_id = ? AND last_read_seq < ?",
            vec![seq.into(), body.account_id.as_str().into(), seq.into()],
        )?;

        let message = self
            .message(seq)?
            .ok_or_else(ApiError::internal)?
            .view(conversation_id);
        let event = Event::MessageNew {
            conversation_id: conversation_id.to_string(),
            message: Box::new(message.clone()),
        };
        self.fan_out(&event, self.member_ids()?).await?;
        Ok(SendResult {
            message,
            duplicate: false,
        })
    }

    fn list(&self, conversation_id: &str, body: ListBody) -> AppResult<MessagePage> {
        self.member(&body.account_id)?;
        let fetch = i64::from(body.limit) + 1;
        let mut rows: Vec<MessageRow> = if let Some(version) = body.changed_since {
            self.rows(
                &format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE version > ? ORDER BY version ASC LIMIT ?"),
                vec![version.into(), fetch.into()],
            )?
        } else if let Some(after) = body.after {
            self.rows(
                &format!(
                    "SELECT {MESSAGE_COLUMNS} FROM messages WHERE seq > ? ORDER BY seq ASC LIMIT ?"
                ),
                vec![after.into(), fetch.into()],
            )?
        } else {
            let before = body.before.unwrap_or(i64::from(i32::MAX));
            let mut newest_first: Vec<MessageRow> = self.rows(
                &format!("SELECT {MESSAGE_COLUMNS} FROM messages WHERE seq < ? ORDER BY seq DESC LIMIT ?"),
                vec![before.into(), fetch.into()],
            )?;
            let has_more = newest_first.len() as i64 > i64::from(body.limit);
            newest_first.truncate(body.limit as usize);
            newest_first.reverse();
            return Ok(MessagePage {
                messages: newest_first
                    .into_iter()
                    .map(|row| row.view(conversation_id))
                    .collect(),
                has_more,
                last_seq: self.last_seq()?,
                last_version: self.last_version()?,
            });
        };
        let has_more = rows.len() as i64 > i64::from(body.limit);
        rows.truncate(body.limit as usize);
        Ok(MessagePage {
            messages: rows
                .into_iter()
                .map(|row| row.view(conversation_id))
                .collect(),
            has_more,
            last_seq: self.last_seq()?,
            last_version: self.last_version()?,
        })
    }

    /// Edits (`text` = Some) or deletes (`text` = None) one of the caller's messages.
    async fn change(&self, conversation_id: &str, body: EditBody) -> AppResult<ChangeResult> {
        self.member(&body.account_id)?;
        let row = self
            .message(body.seq)?
            .ok_or_else(|| AppError::from(ApiError::not_found("Message")))?;
        if row.sender_id != body.account_id {
            return Err(ApiError::forbidden("Only the sender can change this message").into());
        }
        let is_last = row.seq == self.last_seq()?;
        let unchanged = row.deleted_at.is_some() || (body.text.is_some() && body.text == row.text);
        if unchanged {
            if body.text.is_some() && row.deleted_at.is_some() {
                return Err(ApiError::conflict("Deleted messages cannot be edited").into());
            }
            return Ok(ChangeResult {
                message: row.view(conversation_id),
                is_last,
                changed: false,
            });
        }

        let version = self.next_version()?;
        let now = now_ms();
        match &body.text {
            Some(text) => {
                self.run(
                    "UPDATE messages SET text = ?, edited_at = ?, version = ? WHERE seq = ?",
                    vec![
                        text.as_str().into(),
                        now.into(),
                        version.into(),
                        body.seq.into(),
                    ],
                )?;
                self.index_links(body.seq, Some(text))?;
            }
            None => {
                self.run(
                    "UPDATE messages SET text = NULL, attachments = NULL, encrypted = NULL, deleted_at = ?, version = ?
                     WHERE seq = ?",
                    vec![now.into(), version.into(), body.seq.into()],
                )?;
                self.run(
                    "DELETE FROM message_media WHERE seq = ?",
                    vec![body.seq.into()],
                )?;
                self.index_links(body.seq, None)?;
            }
        }
        let message = self
            .message(body.seq)?
            .ok_or_else(ApiError::internal)?
            .view(conversation_id);
        let event = Event::MessageUpdated {
            conversation_id: conversation_id.to_string(),
            message: Box::new(message.clone()),
        };
        self.fan_out(&event, self.member_ids()?).await?;
        Ok(ChangeResult {
            message,
            is_last,
            changed: true,
        })
    }

    /// Replaces the link index of one message.
    fn index_links(&self, seq: i64, text: Option<&str>) -> AppResult<()> {
        self.run("DELETE FROM message_links WHERE seq = ?", vec![seq.into()])?;
        for (position, url) in extract_links(text.unwrap_or_default()).iter().enumerate() {
            self.run(
                "INSERT INTO message_links (seq, position, url) VALUES (?, ?, ?)",
                vec![seq.into(), (position as i64).into(), url.as_str().into()],
            )?;
        }
        Ok(())
    }

    /// Shared media, newest first. Pages end on message boundaries so albums stay whole.
    fn gallery(
        &self,
        conversation_id: &str,
        body: GalleryBody,
    ) -> AppResult<GalleryPage<GalleryItem>> {
        self.member(&body.account_id)?;
        let kinds = serde_json::to_string(&body.kinds)?;
        let before = body.before.unwrap_or(i64::from(i32::MAX));
        let limit = i64::from(body.limit);
        let rows: Vec<GalleryRow> = self.rows(
            "SELECT mm.seq, mm.position, m.id, m.sender_id, m.created_at, m.attachments
             FROM message_media mm JOIN messages m ON m.seq = mm.seq
             WHERE mm.kind IN (SELECT value FROM json_each(?)) AND mm.seq < ? AND m.deleted_at IS NULL
             ORDER BY mm.seq DESC, mm.position ASC LIMIT ?",
            vec![kinds.as_str().into(), before.into(), (limit + GALLERY_SLACK + 1).into()],
        )?;
        let mut items = Vec::new();
        let mut has_more = false;
        let mut last_seq = None;
        for row in rows {
            if items.len() as i64 >= limit && last_seq != Some(row.seq) {
                has_more = true;
                break;
            }
            last_seq = Some(row.seq);
            let attachments = parse_attachments(row.attachments.as_deref());
            if let Some(attachment) = attachments.into_iter().nth(row.position as usize) {
                items.push(GalleryItem {
                    seq: row.seq,
                    message_id: row.id,
                    sender_id: row.sender_id,
                    created_at: row.created_at,
                    attachment,
                });
            }
        }
        let _ = conversation_id;
        Ok(GalleryPage { items, has_more })
    }

    fn links(&self, body: GalleryBody) -> AppResult<GalleryPage<LinkItem>> {
        self.member(&body.account_id)?;
        let before = body.before.unwrap_or(i64::from(i32::MAX));
        let limit = i64::from(body.limit);
        let mut rows: Vec<LinkRow> = self.rows(
            "SELECT l.seq, m.id, m.sender_id, m.created_at, l.url
             FROM message_links l JOIN messages m ON m.seq = l.seq
             WHERE l.seq < ? AND m.deleted_at IS NULL
             ORDER BY l.seq DESC, l.position ASC LIMIT ?",
            vec![before.into(), (limit + 1).into()],
        )?;
        let has_more = rows.len() as i64 > limit;
        rows.truncate(limit as usize);
        let items = rows
            .into_iter()
            .map(|row| LinkItem {
                seq: row.seq,
                message_id: row.id,
                sender_id: row.sender_id,
                created_at: row.created_at,
                url: row.url,
            })
            .collect();
        Ok(GalleryPage { items, has_more })
    }

    async fn read(&self, conversation_id: &str, body: ReadBody) -> AppResult<ReadResult> {
        let member = self.member(&body.account_id)?;
        let target = body.seq.min(self.last_seq()?);
        if target <= member.last_read_seq {
            return Ok(ReadResult {
                seq: member.last_read_seq,
            });
        }
        self.run(
            "UPDATE members SET last_read_seq = ? WHERE account_id = ?",
            vec![target.into(), body.account_id.as_str().into()],
        )?;
        let members = self.member_ids()?;
        // Read receipts go to everyone in small conversations; in large groups
        // only the reader's own devices are told, to keep fan-out bounded.
        let recipients = if members.len() <= FANOUT_INLINE {
            members
        } else {
            vec![body.account_id.clone()]
        };
        let event = Event::Read {
            conversation_id: conversation_id.to_string(),
            account_id: body.account_id,
            seq: target,
        };
        self.fan_out(&event, recipients).await?;
        Ok(ReadResult { seq: target })
    }

    async fn typing(&self, conversation_id: &str, body: AccountBody) -> AppResult<()> {
        self.member(&body.account_id)?;
        let members = self.member_ids()?;
        if members.len() > FANOUT_INLINE {
            return Ok(());
        }
        let others: Vec<String> = members
            .into_iter()
            .filter(|id| *id != body.account_id)
            .collect();
        let event = Event::Typing {
            conversation_id: conversation_id.to_string(),
            account_id: body.account_id,
        };
        let payload = internal::event_json(&event)?;
        // Typing is best-effort: failures are not queued for retry.
        join_all(
            others
                .iter()
                .map(|id| internal::deliver(&self.env, id, &payload)),
        )
        .await;
        Ok(())
    }

    /// Appends history from Chapar 1.x without notifying anyone. Messages
    /// already imported (same sender and client id) are skipped.
    fn import(&self, conversation_id: &str, body: ImportBody) -> AppResult<ImportOutcome> {
        let _ = conversation_id;
        let mut created = 0;
        let mut messages = body.messages;
        messages.sort_by_key(|message| message.created_at);
        for message in messages {
            let exists = self
                .first::<ValueRow>(
                    "SELECT seq AS value FROM messages WHERE sender_id = ? AND client_id = ?",
                    vec![
                        message.sender_id.as_str().into(),
                        message.client_id.as_str().into(),
                    ],
                )?
                .is_some();
            if exists {
                continue;
            }
            let seq = self.last_seq()? + 1;
            let version = self.next_version()?;
            let id = new_id()?;
            self.run(
                "INSERT INTO messages (seq, id, sender_id, client_id, text, created_at, version)
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
                vec![
                    seq.into(),
                    id.as_str().into(),
                    message.sender_id.as_str().into(),
                    message.client_id.as_str().into(),
                    message.text.as_str().into(),
                    message.created_at.into(),
                    version.into(),
                ],
            )?;
            self.index_links(seq, Some(&message.text))?;
            created += 1;
        }
        let last_seq = self.last_seq()?;
        self.run(
            "UPDATE members SET last_read_seq = ? WHERE last_read_seq < ?",
            vec![last_seq.into(), last_seq.into()],
        )?;
        let last = self.message(last_seq)?;
        Ok(ImportOutcome {
            created,
            last_seq,
            last_sender_id: last.as_ref().map(|m| m.sender_id.clone()),
            last_text: last.as_ref().and_then(|m| m.text.clone()),
            last_at: last.as_ref().map(|m| m.created_at),
        })
    }

    /// Ephemeral WebRTC signalling between members.
    async fn signal(&self, conversation_id: &str, body: SignalBody) -> AppResult<CountResult> {
        self.member(&body.account_id)?;
        let recipients: Vec<String> = match &body.to {
            Some(to) => {
                self.member(to)?;
                vec![to.clone()]
            }
            None => self
                .member_ids()?
                .into_iter()
                .filter(|id| *id != body.account_id)
                .collect(),
        };
        if recipients.len() > FANOUT_INLINE {
            return Err(ApiError::bad_request("Calls are limited to small conversations").into());
        }
        let event = Event::CallSignal {
            conversation_id: conversation_id.to_string(),
            from: body.account_id,
            kind: body.kind,
            data: body.data,
        };
        let payload = internal::event_json(&event)?;
        let results = join_all(
            recipients
                .iter()
                .map(|id| internal::deliver(&self.env, id, &payload)),
        )
        .await;
        let delivered = results.iter().filter(|result| result.is_ok()).count();
        Ok(CountResult {
            count: delivered as i64,
        })
    }

    async fn add_members(
        &self,
        conversation_id: &str,
        body: MembersBody,
    ) -> AppResult<CountResult> {
        let mut added = 0;
        for account_id in &body.account_ids {
            let cursor = self.sql.exec(
                "INSERT INTO members (account_id) VALUES (?) ON CONFLICT(account_id) DO NOTHING",
                Some(vec![account_id.as_str().into()]),
            )?;
            added += cursor.rows_written() as i64;
        }
        let event = Event::ConversationUpdated {
            conversation_id: conversation_id.to_string(),
        };
        self.fan_out(&event, self.member_ids()?).await?;
        Ok(CountResult { count: added })
    }

    async fn remove_member(
        &self,
        conversation_id: &str,
        body: AccountBody,
    ) -> AppResult<CountResult> {
        self.run(
            "DELETE FROM members WHERE account_id = ?",
            vec![body.account_id.as_str().into()],
        )?;
        let mut recipients = self.member_ids()?;
        recipients.push(body.account_id);
        let event = Event::ConversationUpdated {
            conversation_id: conversation_id.to_string(),
        };
        self.fan_out(&event, recipients).await?;
        Ok(CountResult { count: 1 })
    }

    // ---------- fan-out ----------

    /// Delivers `event` to every recipient's inbox: the first few inline, the
    /// rest (and any inline failures) through the alarm-driven outbox.
    async fn fan_out(&self, event: &Event, recipients: Vec<String>) -> AppResult<()> {
        let payload = internal::event_json(event)?;
        let split = recipients.len().min(FANOUT_INLINE);
        let (inline, later) = recipients.split_at(split);

        let results = join_all(
            inline
                .iter()
                .map(|id| internal::deliver(&self.env, id, &payload)),
        )
        .await;
        let mut queued: Vec<&String> = later.iter().collect();
        for (id, result) in inline.iter().zip(results) {
            if result.is_err() {
                queued.push(id);
            }
        }
        if queued.is_empty() {
            return Ok(());
        }
        for id in &queued {
            self.run(
                "INSERT INTO outbox (account_id, body) VALUES (?, ?)",
                vec![id.as_str().into(), payload.as_str().into()],
            )?;
        }
        self.state.storage().set_alarm(0_i64).await?;
        Ok(())
    }

    async fn flush_outbox(&self) -> AppResult<()> {
        let batch: Vec<OutboxRow> = self.rows(
            "SELECT id, account_id, body, attempts FROM outbox ORDER BY id LIMIT ?",
            vec![(FANOUT_BATCH as i64).into()],
        )?;
        if batch.is_empty() {
            return Ok(());
        }
        let results = join_all(
            batch
                .iter()
                .map(|row| internal::deliver(&self.env, &row.account_id, &row.body)),
        )
        .await;
        let mut failures = 0;
        for (row, result) in batch.iter().zip(results) {
            if result.is_ok() || row.attempts + 1 >= MAX_DELIVERY_ATTEMPTS {
                // Clients that miss an event entirely recover through `resync`.
                self.run("DELETE FROM outbox WHERE id = ?", vec![row.id.into()])?;
            } else {
                failures += 1;
                self.run(
                    "UPDATE outbox SET attempts = attempts + 1 WHERE id = ?",
                    vec![row.id.into()],
                )?;
            }
        }
        let remaining = self
            .first::<ValueRow>("SELECT COUNT(*) AS value FROM outbox", vec![])?
            .map_or(0, |row| row.value);
        if remaining > 0 {
            let delay = if failures as usize == batch.len() {
                RETRY_DELAY_MS
            } else {
                0
            };
            self.state.storage().set_alarm(delay).await?;
        }
        Ok(())
    }
}
