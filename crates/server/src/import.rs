// Copyright (c) 2026 Abolfazlrwm
//! `POST /v2/admin/import`: brings data from Chapar 1.x into this server.
//!
//! The migration script (scripts/v2/migrate-v1.mjs) reads the old database
//! and sends batches here. Ids are derived from the old ids, so running the
//! import again skips what already exists.

use crate::error::AppResult;
use crate::http::{json, read_json};
use crate::platform::now_ms;
use crate::routes::{call, init_conversation, Auth, Ctx};
use crate::store::{self, n, opt_s, s};
use chapar_core::password::PasswordHash;
use chapar_core::{ids, text, validate, ApiError};
use serde::{Deserialize, Serialize};
use serde_json::json as js;
use worker::{Request, Response};

const ACCOUNTS_PER_BATCH: usize = 200;
const CONVERSATIONS_PER_BATCH: usize = 20;
const MESSAGES_PER_BATCH: usize = 500;

#[derive(Deserialize)]
struct ImportAccount {
    legacy_id: String,
    username: String,
    display_name: String,
    created_at: i64,
    /// Precomputed `pbkdf2-sha256$...` hash (hashed by the script, not here,
    /// to stay within the Worker CPU budget).
    password_hash: String,
}

#[derive(Deserialize)]
struct ImportMember {
    legacy_id: String,
    role: Option<String>,
}

#[derive(Deserialize)]
struct ImportConversation {
    legacy_id: String,
    kind: String,
    title: Option<String>,
    created_at: i64,
    members: Vec<ImportMember>,
}

#[derive(Deserialize)]
struct ImportMessage {
    legacy_id: String,
    sender_legacy_id: String,
    text: String,
    created_at: i64,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ImportBatch {
    Accounts {
        accounts: Vec<ImportAccount>,
    },
    Conversations {
        conversations: Vec<ImportConversation>,
    },
    Messages {
        conversation_legacy_id: String,
        conversation_created_at: i64,
        messages: Vec<ImportMessage>,
    },
}

#[derive(Serialize, Default)]
struct ImportResult {
    created: usize,
    /// Usernames of accounts created by this batch.
    created_names: Vec<String>,
    skipped: usize,
    problems: Vec<String>,
}

pub fn account_id(legacy_id: &str, created_at: i64) -> String {
    ids::derived_id(created_at.max(0) as u64, &format!("account:{legacy_id}"))
}

pub fn conversation_id(legacy_id: &str, created_at: i64) -> String {
    ids::derived_id(
        created_at.max(0) as u64,
        &format!("conversation:{legacy_id}"),
    )
}

pub async fn import(ctx: &Ctx, auth: &Auth, req: &mut Request) -> AppResult<Response> {
    crate::admin::require_admin(ctx, auth)?;
    let batch: ImportBatch = read_json(req).await?;
    let result = match batch {
        ImportBatch::Accounts { accounts } => import_accounts(ctx, accounts).await?,
        ImportBatch::Conversations { conversations } => {
            import_conversations(ctx, conversations).await?
        }
        ImportBatch::Messages {
            conversation_legacy_id,
            conversation_created_at,
            messages,
        } => {
            import_messages(
                ctx,
                &conversation_legacy_id,
                conversation_created_at,
                messages,
            )
            .await?
        }
    };
    json(&result, 200)
}

async fn import_accounts(ctx: &Ctx, accounts: Vec<ImportAccount>) -> AppResult<ImportResult> {
    if accounts.len() > ACCOUNTS_PER_BATCH {
        return Err(ApiError::bad_request("Too many accounts in one batch").into());
    }
    let mut result = ImportResult::default();
    for account in accounts {
        let username = match validate::username(&account.username) {
            Ok(name) => name,
            Err(_) => {
                result
                    .problems
                    .push(format!("invalid username: {}", account.username));
                continue;
            }
        };
        if PasswordHash::parse(&account.password_hash).is_none() {
            result
                .problems
                .push(format!("invalid password hash for {username}"));
            continue;
        }
        let display_name =
            validate::display_name(&account.display_name).unwrap_or_else(|_| username.clone());
        let id = account_id(&account.legacy_id, account.created_at);
        let changed = store::run(
            &ctx.db,
            "INSERT INTO accounts (id, username, display_name, password_hash, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
            &[s(&id), s(&username), s(&display_name), s(&account.password_hash), n(account.created_at), n(now_ms())],
        )
        .await?;
        if changed > 0 {
            result.created += 1;
            result.created_names.push(username);
        } else {
            result.skipped += 1;
        }
    }
    Ok(result)
}

async fn import_conversations(
    ctx: &Ctx,
    conversations: Vec<ImportConversation>,
) -> AppResult<ImportResult> {
    if conversations.len() > CONVERSATIONS_PER_BATCH {
        return Err(ApiError::bad_request("Too many conversations in one batch").into());
    }
    let mut result = ImportResult::default();
    for conversation in conversations {
        let id = conversation_id(&conversation.legacy_id, conversation.created_at);
        // Map members to imported accounts that exist.
        let mut members: Vec<(String, String)> = Vec::new();
        for member in &conversation.members {
            let account = legacy_account(&member.legacy_id);
            if store::account(&ctx.db, &account).await?.is_some() {
                let role = member
                    .role
                    .clone()
                    .filter(|r| matches!(r.as_str(), "owner" | "admin" | "member"));
                members.push((account, role.unwrap_or_else(|| "member".to_string())));
            } else {
                result.problems.push(format!(
                    "conversation {}: unknown member {}",
                    conversation.legacy_id, member.legacy_id
                ));
            }
        }
        if members.is_empty() {
            result.skipped += 1;
            continue;
        }
        let direct = conversation.kind == "direct";
        let direct_key = direct.then(|| {
            let first = &members[0].0;
            let second = members.get(1).map_or(first, |m| &m.0);
            ids::direct_key(first, second)
        });
        let title = if direct {
            None
        } else {
            Some(
                validate::group_title(conversation.title.as_deref().unwrap_or("گروه"))
                    .unwrap_or_else(|_| "گروه".to_string()),
            )
        };
        if !direct && !members.iter().any(|(_, role)| role == "owner") {
            members[0].1 = "owner".to_string();
        }
        let created = store::run(
            &ctx.db,
            "INSERT INTO conversations (id, kind, title, direct_key, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
            &[
                s(&id),
                s(if direct { "direct" } else { "group" }),
                opt_s(title.as_deref()),
                opt_s(direct_key.as_deref()),
                s(&members[0].0),
                n(conversation.created_at),
                n(conversation.created_at),
            ],
        )
        .await?;
        for (account, role) in &members {
            store::run(
                &ctx.db,
                "INSERT INTO memberships (conversation_id, account_id, role, joined_at) VALUES (?, ?, ?, ?)
                 ON CONFLICT(conversation_id, account_id) DO NOTHING",
                &[s(&id), s(account), s(if direct { "member" } else { role }), n(conversation.created_at)],
            )
            .await?;
        }
        if created > 0 {
            let ids: Vec<String> = members.iter().map(|(account, _)| account.clone()).collect();
            init_conversation(ctx, &id, &ids).await?;
            result.created += 1;
        } else {
            result.skipped += 1;
        }
    }
    Ok(result)
}

/// Imported id of a legacy account referenced as `"<legacy id>@<created_at>"`.
fn legacy_account(reference: &str) -> String {
    let (legacy, created) = reference.rsplit_once('@').unwrap_or((reference, "0"));
    account_id(legacy, created.parse().unwrap_or(0))
}

async fn import_messages(
    ctx: &Ctx,
    conversation_legacy_id: &str,
    conversation_created_at: i64,
    messages: Vec<ImportMessage>,
) -> AppResult<ImportResult> {
    if messages.len() > MESSAGES_PER_BATCH {
        return Err(ApiError::bad_request("Too many messages in one batch").into());
    }
    let id = conversation_id(conversation_legacy_id, conversation_created_at);
    let mut prepared = Vec::with_capacity(messages.len());
    let mut result = ImportResult::default();
    for message in messages {
        let Ok(body) = validate::message_text(&message.text) else {
            result.skipped += 1;
            continue;
        };
        prepared.push(js!({
            "sender_id": legacy_account(&message.sender_legacy_id),
            "client_id": format!("v1-{}", &chapar_core::media::sha256_hex(message.legacy_id.as_bytes())[..32]),
            "text": body,
            "created_at": message.created_at,
        }));
    }
    #[derive(Deserialize)]
    struct Imported {
        created: usize,
        last_seq: i64,
        last_sender_id: Option<String>,
        last_text: Option<String>,
        last_at: Option<i64>,
    }
    let imported: Imported = call(ctx, &id, "import", js!({ "messages": prepared })).await?;
    result.created += imported.created;
    if let (Some(sender), Some(at)) = (imported.last_sender_id, imported.last_at) {
        let preview = text::preview(
            imported.last_text.as_deref().unwrap_or_default(),
            chapar_core::limits::PREVIEW_MAX_CHARS,
        );
        store::run(
            &ctx.db,
            "UPDATE conversations SET last_seq = ?, last_sender_id = ?, last_preview = ?, last_message_at = ?, updated_at = ?
             WHERE id = ? AND last_seq < ?",
            &[n(imported.last_seq), s(&sender), s(&preview), n(at), n(at), s(&id), n(imported.last_seq)],
        )
        .await?;
        // History is marked as read so the import does not flood unread counters.
        store::run(
            &ctx.db,
            "UPDATE memberships SET last_read_seq = ? WHERE conversation_id = ? AND last_read_seq < ?",
            &[n(imported.last_seq), s(&id), n(imported.last_seq)],
        )
        .await?;
    }
    Ok(result)
}
