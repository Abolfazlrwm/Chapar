// Copyright (c) 2026 Abolfazlrwm
// Wire types of the Chapar 2 API (mirrors crates/core/src/protocol.rs).

export type Id = string;

export interface Account {
  id: Id;
  username: string;
  display_name: string;
  created_at: number;
  bot?: boolean;
}

export interface Session {
  id: Id;
  device_name: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  current: boolean;
}

export interface AuthResponse {
  account: Account;
  session: Session;
  token: string;
}

export type MediaKind = "photo" | "video" | "audio" | "voice" | "file";

export interface Attachment {
  id: Id;
  kind: MediaKind;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  thumbnail: string | null;
}

export interface LastMessage {
  seq: number;
  sender_id: Id;
  preview: string | null;
  attachment_kind: MediaKind | null;
  attachment_count: number;
  at: number;
}

export interface Conversation {
  id: Id;
  kind: "direct" | "group" | "channel";
  /** End-to-end encrypted direct conversation. */
  secret?: boolean;
  title: string | null;
  handle: string | null;
  description: string | null;
  peer: Account | null;
  role: "owner" | "admin" | "member";
  last_seq: number;
  last_read_seq: number;
  unread: number;
  last_message: LastMessage | null;
  muted_until: number | null;
  created_at: number;
  updated_at: number;
}

export interface Member {
  account: Account;
  role: "owner" | "admin" | "member";
  joined_at: number;
  last_read_seq: number;
}

export interface Message {
  id: Id;
  conversation_id: Id;
  seq: number;
  version: number;
  sender_id: Id;
  client_id: string;
  text: string | null;
  /** Encrypted envelope of a secret-chat message (as stored by the server). */
  encrypted?: string;
  /** Client-side decryption result for secret messages. */
  e2ee?: "ok" | "failed";
  attachments: Attachment[];
  reply_to: number | null;
  created_at: number;
  edited_at: number | null;
  deleted_at: number | null;
}

export interface MessagePage {
  messages: Message[];
  has_more: boolean;
  last_seq: number;
  last_version: number;
}

export interface MediaView extends Attachment {
  owner_id: Id;
  status: "uploading" | "ready";
  chunk_size: number;
  chunk_count: number;
  received_chunks?: number[];
  created_at: number;
}

export interface MediaLink {
  url: string;
  expires_at: number;
}

export interface GalleryItem {
  seq: number;
  message_id: Id;
  sender_id: Id;
  created_at: number;
  attachment: Attachment;
}

export interface LinkItem {
  seq: number;
  message_id: Id;
  sender_id: Id;
  created_at: number;
  url: string;
}

export interface Page<T> {
  items: T[];
  has_more: boolean;
}

export interface Settings {
  push_previews: boolean;
}

export type LiveEvent =
  | { type: "message.new"; conversation_id: Id; message: Message }
  | { type: "message.updated"; conversation_id: Id; message: Message }
  | { type: "read"; conversation_id: Id; account_id: Id; seq: number }
  | { type: "conversation.updated"; conversation_id: Id }
  | { type: "typing"; conversation_id: Id; account_id: Id }
  | { type: "call.signal"; conversation_id: Id; from: Id; kind: SignalKind; data: unknown };

export type SignalKind = "ring" | "accept" | "decline" | "busy" | "offer" | "answer" | "ice" | "hangup" | "media";

export interface Story {
  id: Id;
  media: Attachment;
  caption: string | null;
  created_at: number;
  expires_at: number;
  viewed: boolean;
}

export interface StoryGroup {
  account: Account;
  stories: Story[];
}

export interface ChannelResult {
  id: Id;
  title: string | null;
  handle: string;
  description: string | null;
  members: number;
}

export type ServerFrame =
  | { type: "hello"; seq: number; server_time: number }
  | { type: "event"; seq?: number; event: LiveEvent }
  | { type: "resync" };

export interface PushPayload {
  type: "message";
  conversation_id: Id;
  message_id: Id;
  seq: number;
  sender_id: Id;
  preview: string | null;
  attachment_kind: MediaKind | null;
  attachment_count: number;
  at: number;
}

export interface DeviceKey {
  public_key: string;
  active: boolean;
  created_at: number;
  updated_at: number;
}
