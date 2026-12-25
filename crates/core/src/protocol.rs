// Copyright (c) 2026 Abolfazlrwm
//! JSON shapes exchanged with clients and between Durable Objects.

use serde::{Deserialize, Serialize};

pub const LIVE_SUBPROTOCOL: &str = "chapar.v2";

// ---------- public views ----------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct AccountView {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub created_at: i64,
    /// Automated account managed by another user.
    #[serde(default)]
    pub bot: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SessionView {
    pub id: String,
    pub device_name: String,
    pub created_at: i64,
    pub last_seen_at: i64,
    pub expires_at: i64,
    #[serde(default)]
    pub current: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct AuthResponse {
    pub account: AccountView,
    pub session: SessionView,
    pub token: String,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConversationKind {
    Direct,
    Group,
    /// Broadcast group: only owners and admins post.
    Channel,
}

impl ConversationKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ConversationKind::Direct => "direct",
            ConversationKind::Group => "group",
            ConversationKind::Channel => "channel",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "direct" => Some(ConversationKind::Direct),
            "group" => Some(ConversationKind::Group),
            "channel" => Some(ConversationKind::Channel),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Owner,
    Admin,
    Member,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Owner => "owner",
            Role::Admin => "admin",
            Role::Member => "member",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "owner" => Some(Role::Owner),
            "admin" => Some(Role::Admin),
            "member" => Some(Role::Member),
            _ => None,
        }
    }

    pub fn can_manage_members(self) -> bool {
        matches!(self, Role::Owner | Role::Admin)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct LastMessage {
    pub seq: i64,
    pub sender_id: String,
    /// `None` when the last message was deleted; empty for attachment-only messages.
    pub preview: Option<String>,
    pub attachment_kind: Option<crate::media::MediaKind>,
    pub attachment_count: i64,
    pub at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ConversationView {
    pub id: String,
    pub kind: ConversationKind,
    /// End-to-end encrypted direct conversation ("secret chat").
    #[serde(default)]
    pub secret: bool,
    pub title: Option<String>,
    /// Public `#handle` of a channel.
    pub handle: Option<String>,
    pub description: Option<String>,
    /// For direct conversations: the other participant.
    pub peer: Option<AccountView>,
    pub role: Role,
    pub last_seq: i64,
    pub last_read_seq: i64,
    pub unread: i64,
    pub last_message: Option<LastMessage>,
    /// Notifications are silenced until this time (ms); `None` when not muted.
    pub muted_until: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct MemberView {
    pub account: AccountView,
    pub role: Role,
    pub joined_at: i64,
    pub last_read_seq: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct MessageView {
    pub id: String,
    pub conversation_id: String,
    pub seq: i64,
    pub version: i64,
    pub sender_id: String,
    pub client_id: String,
    /// Message text or caption; `None` for attachment-only and deleted messages.
    pub text: Option<String>,
    /// End-to-end encrypted envelope (secret chats only). Opaque to the server.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encrypted: Option<String>,
    /// Photos, videos, files and voice notes. More than one forms an album.
    #[serde(default)]
    pub attachments: Vec<AttachmentView>,
    pub reply_to: Option<i64>,
    pub created_at: i64,
    pub edited_at: Option<i64>,
    pub deleted_at: Option<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct MessagePage {
    pub messages: Vec<MessageView>,
    /// True when more messages exist beyond this page in the requested direction.
    pub has_more: bool,
    pub last_seq: i64,
    pub last_version: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct AttachmentView {
    pub id: String,
    pub kind: crate::media::MediaKind,
    pub name: String,
    pub mime: String,
    pub size: i64,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub thumbnail: Option<String>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MediaStatus {
    Uploading,
    Ready,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct MediaView {
    #[serde(flatten)]
    pub attachment: AttachmentView,
    pub owner_id: String,
    pub status: MediaStatus,
    pub chunk_size: i64,
    pub chunk_count: i64,
    /// Indices already stored; only reported while uploading.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub received_chunks: Option<Vec<u32>>,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct MediaLink {
    /// Path (relative to the API origin) that works without an Authorization header.
    pub url: String,
    pub expires_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct GalleryItem {
    pub seq: i64,
    pub message_id: String,
    pub sender_id: String,
    pub created_at: i64,
    pub attachment: AttachmentView,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct LinkItem {
    pub seq: i64,
    pub message_id: String,
    pub sender_id: String,
    pub created_at: i64,
    pub url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct GalleryPage<T> {
    pub items: Vec<T>,
    pub has_more: bool,
}

// ---------- request bodies ----------

#[derive(Clone, Debug, Deserialize)]
pub struct RegisterRequest {
    pub username: String,
    pub display_name: String,
    pub password: String,
    pub device_name: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
    pub device_name: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct UpdateMeRequest {
    pub display_name: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CreateConversationRequest {
    Direct {
        peer_id: String,
    },
    Group {
        title: String,
        member_ids: Vec<String>,
    },
    Channel {
        title: String,
        handle: Option<String>,
        description: Option<String>,
    },
    /// End-to-end encrypted direct conversation.
    Secret {
        peer_id: String,
    },
}

#[derive(Clone, Debug, Deserialize)]
pub struct AddMembersRequest {
    pub account_ids: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct SendMessageRequest {
    pub client_id: String,
    #[serde(default)]
    pub text: Option<String>,
    pub reply_to: Option<i64>,
    /// Ids of finished uploads owned by the sender.
    #[serde(default)]
    pub attachments: Vec<String>,
    /// End-to-end encrypted envelope; required in secret chats, where `text` must be empty.
    #[serde(default)]
    pub encrypted: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CreateMediaRequest {
    pub name: String,
    pub mime: Option<String>,
    pub size: u64,
    /// Send audio as a voice note.
    #[serde(default)]
    pub voice: bool,
    /// Send any type as a plain document.
    #[serde(default)]
    pub as_file: bool,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub duration_ms: Option<i64>,
    pub thumbnail: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct EditMessageRequest {
    pub text: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ReadRequest {
    pub seq: i64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct PushKeys {
    pub p256dh: String,
    pub auth: String,
}

/// Mirrors the browser's `PushSubscription.toJSON()`.
#[derive(Clone, Debug, Deserialize)]
pub struct PushSubscriptionRequest {
    pub endpoint: String,
    pub keys: PushKeys,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PushSubscriptionView {
    pub id: String,
    pub endpoint: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct MuteRequest {
    /// Milliseconds since the epoch, or `null` to unmute.
    pub until: Option<i64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Settings {
    /// Include message text in push notifications.
    pub push_previews: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct UpdateSettingsRequest {
    pub push_previews: Option<bool>,
}

/// Decrypted body of a push notification.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PushPayload {
    #[serde(rename = "type")]
    pub kind: String,
    pub conversation_id: String,
    pub message_id: String,
    pub seq: i64,
    pub sender_id: String,
    pub preview: Option<String>,
    pub attachment_kind: Option<crate::media::MediaKind>,
    pub attachment_count: i64,
    pub at: i64,
    /// The message is end-to-end encrypted; there is no preview. Omitted when false.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub secret: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct SignalRequest {
    /// Recipient; `None` sends to every other member.
    pub to: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub data: serde_json::Value,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CreateBotRequest {
    pub username: String,
    pub display_name: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct BotCredentials {
    pub account: AccountView,
    pub token: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CreateStoryRequest {
    pub media_id: String,
    pub caption: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct StoryView {
    pub id: String,
    pub media: AttachmentView,
    pub caption: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    pub viewed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct StoryGroup {
    pub account: AccountView,
    pub stories: Vec<StoryView>,
}

/// Public key of one of an account's devices, used for end-to-end encryption.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct DeviceKeyView {
    /// Uncompressed P-256 public key, base64url without padding.
    pub public_key: String,
    /// The device still has a valid session; new messages are encrypted only for active keys.
    pub active: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RegisterKeyRequest {
    pub public_key: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct UpdatesPage {
    pub events: Vec<serde_json::Value>,
    /// Seq to pass as `since` next time.
    pub latest: i64,
    /// Events were dropped; reload state before continuing.
    pub resync: bool,
}

// ---------- live events ----------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type")]
pub enum Event {
    #[serde(rename = "message.new")]
    MessageNew {
        conversation_id: String,
        message: Box<MessageView>,
    },
    #[serde(rename = "message.updated")]
    MessageUpdated {
        conversation_id: String,
        message: Box<MessageView>,
    },
    #[serde(rename = "read")]
    Read {
        conversation_id: String,
        account_id: String,
        seq: i64,
    },
    #[serde(rename = "conversation.updated")]
    ConversationUpdated { conversation_id: String },
    #[serde(rename = "typing")]
    Typing {
        conversation_id: String,
        account_id: String,
    },
    /// WebRTC call signalling (ring, offer, answer, ice, hangup...).
    #[serde(rename = "call.signal")]
    CallSignal {
        conversation_id: String,
        from: String,
        kind: String,
        data: serde_json::Value,
    },
}

impl Event {
    /// Ephemeral events are pushed to open sockets but never buffered for replay.
    pub fn is_ephemeral(&self) -> bool {
        matches!(self, Event::Typing { .. } | Event::CallSignal { .. })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerFrame {
    Hello {
        seq: i64,
        server_time: i64,
    },
    Event {
        #[serde(skip_serializing_if = "Option::is_none")]
        seq: Option<i64>,
        event: Event,
    },
    Resync,
}

/// Decision taken when a client resumes the live stream from `since`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Resume {
    /// Send buffered events with `seq > since`.
    Replay,
    /// The client missed more than the buffer holds; it must refetch state.
    Resync,
    /// Fresh connection without a cursor: only a hello.
    Fresh,
}

/// `oldest` is the smallest buffered seq (or `None` when the buffer is empty),
/// `latest` the last seq ever assigned.
pub fn resume_decision(since: Option<i64>, oldest: Option<i64>, latest: i64) -> Resume {
    match since {
        None => Resume::Fresh,
        Some(since) if since > latest || since < 0 => Resume::Resync,
        Some(since) if since == latest => Resume::Replay,
        Some(since) => match oldest {
            Some(oldest) if since + 1 >= oldest => Resume::Replay,
            _ => Resume::Resync,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_conversation_is_tagged_by_kind() {
        let direct: CreateConversationRequest =
            serde_json::from_str(r#"{"kind":"direct","peer_id":"X"}"#).unwrap();
        assert!(matches!(direct, CreateConversationRequest::Direct { .. }));
        let group: CreateConversationRequest =
            serde_json::from_str(r#"{"kind":"group","title":"T","member_ids":[]}"#).unwrap();
        assert!(matches!(group, CreateConversationRequest::Group { .. }));
        let secret: CreateConversationRequest =
            serde_json::from_str(r#"{"kind":"secret","peer_id":"X"}"#).unwrap();
        assert!(matches!(secret, CreateConversationRequest::Secret { .. }));
        assert!(serde_json::from_str::<CreateConversationRequest>(r#"{"kind":"x"}"#).is_err());
    }

    #[test]
    fn frames_serialize_with_type_tags() {
        let frame = ServerFrame::Event {
            seq: None,
            event: Event::Typing {
                conversation_id: "C".into(),
                account_id: "A".into(),
            },
        };
        let json = serde_json::to_value(&frame).unwrap();
        assert_eq!(json["type"], "event");
        assert_eq!(json["event"]["type"], "typing");
        assert!(json.get("seq").is_none());
        let hello = serde_json::to_value(ServerFrame::Hello {
            seq: 3,
            server_time: 9,
        })
        .unwrap();
        assert_eq!(
            hello,
            serde_json::json!({"type":"hello","seq":3,"server_time":9})
        );
        assert_eq!(
            serde_json::to_value(ServerFrame::Resync).unwrap()["type"],
            "resync"
        );
    }

    #[test]
    fn resume_decisions() {
        assert_eq!(resume_decision(None, Some(1), 5), Resume::Fresh);
        assert_eq!(resume_decision(Some(5), Some(1), 5), Resume::Replay);
        assert_eq!(resume_decision(Some(0), Some(1), 5), Resume::Replay);
        assert_eq!(resume_decision(Some(2), Some(10), 50), Resume::Resync);
        assert_eq!(resume_decision(Some(9), Some(10), 50), Resume::Replay);
        assert_eq!(resume_decision(Some(60), Some(10), 50), Resume::Resync);
        assert_eq!(resume_decision(Some(3), None, 5), Resume::Resync);
        assert_eq!(resume_decision(Some(0), None, 0), Resume::Replay);
    }
}
