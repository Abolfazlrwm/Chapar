# Chapar HTTP API (v2)

Reference for client and bot developers. Every endpoint lives under the `/v2/` prefix of the server
origin (for example `https://chapar.example.workers.dev/v2/health`). `v2` is the protocol version and is
independent of the application version.

> Chapar is proprietary software. Using this API against a server you do not operate requires the
> permission of that server's operator. See [LICENSE](../LICENSE).

## Contents

- [Conventions](#conventions)
- [Authentication](#authentication)
- [Errors](#errors)
- [Limits](#limits)
- [Objects](#objects)
- [Endpoints](#endpoints)
  - [Health](#health) · [Accounts and sessions](#accounts-and-sessions) · [Conversations](#conversations) ·
    [Messages](#messages) · [Media](#media) · [Channels](#channels) · [Calls](#calls) ·
    [Secret chats](#secret-chats-end-to-end-encryption) · [Stories](#stories) · [Bots](#bots) ·
    [Push notifications](#push-notifications) · [Administration](#administration)
- [Real-time events](#real-time-events)
  - [WebSocket](#websocket) · [Long polling for bots](#long-polling-for-bots) · [Event types](#event-types)
- [Bot quick start](#bot-quick-start)

## Conventions

- Request and response bodies are JSON (`content-type: application/json`) except media chunks and media
  content, which are raw bytes.
- Request bodies are limited to 64 KiB.
- Identifiers are opaque strings. Timestamps are integers in **milliseconds since the Unix epoch**.
- Messages in a conversation are numbered with a strictly increasing `seq`. Every change to a message
  (edit, delete) increases its `version`.
- `204 No Content` responses have no body.
- CORS is open (`access-control-allow-origin: *`) because authentication never uses cookies.
- API responses carry `cache-control: no-store` unless stated otherwise.

## Authentication

Registering or logging in returns a session **token** (`chp2_` followed by 43 URL-safe characters).
Send it with every authenticated request:

```http
Authorization: Bearer chp2_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

- Sessions last 90 days and are extended automatically while in use (at most once per day).
- The server stores only the SHA-256 digest of a token; a lost token cannot be recovered, only revoked.
- Bots authenticate exactly the same way with their bot token.
- Failed logins are throttled per username and per IP address; a locked login returns `429 rate_limited`.

Endpoints that do **not** require a token: `GET /v2/health`, `POST /v2/accounts`, `POST /v2/sessions`,
`GET /v2/media/{id}/content` with a signed link, and `GET /v2/live` (the token travels in the WebSocket
subprotocol list instead, see [WebSocket](#websocket)).

## Errors

Every error uses the same envelope:

```json
{ "error": { "code": "not_found", "message": "Conversation was not found" } }
```

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `bad_request` | Invalid JSON, parameters or field values |
| 401 | `unauthorized` | Missing, invalid or expired token; wrong username or password |
| 403 | `forbidden` | Authenticated but not allowed (not a member, not an admin, ...) |
| 404 | `not_found` | Unknown route or resource, or a resource you cannot see |
| 409 | `conflict` | Username or handle already taken, upload state conflict |
| 413 | `payload_too_large` | Body, chunk or file larger than allowed, or storage quota exceeded |
| 429 | `rate_limited` | Too many attempts; the message says when to retry |
| 500 | `internal` | Server failure; safe to retry idempotent requests |

## Limits

| Item | Limit |
|---|---|
| Username | 3–32 characters: `a-z`, `0-9`, `_`; starts with a letter; case-insensitive |
| Display name | 64 characters |
| Password | 8–256 bytes |
| Message text | 4096 characters |
| Attachments per message | 10 |
| Group title | 128 characters |
| Group size | 200 initial members, 1000 total |
| File size | 100 MiB |
| Upload chunk | 512 KiB |
| Storage per account | 2 GiB |
| Unfinished upload lifetime | 48 hours |
| Page size | default 50, maximum 200 (`limit`) |
| Search results | 20 |
| Active stories per account | 50, each visible for 24 hours |
| Bots per owner | 20 |
| Call signal payload | 16 KiB |

## Objects

### Account

```json
{ "id": "…", "username": "sara", "display_name": "Sara", "created_at": 1765000000000, "bot": false }
```

### Session

```json
{ "id": "…", "device_name": "Chrome on Windows", "created_at": 0, "last_seen_at": 0, "expires_at": 0, "current": true }
```

### Conversation

```jsonc
{
  "id": "…",
  "kind": "direct | group | channel",
  "secret": false,              // true for end-to-end encrypted secret chats
  "title": "Team",              // null for direct conversations
  "handle": "news",             // public channel handle, otherwise null
  "description": null,
  "peer": { /* Account */ },    // direct conversations only
  "role": "owner | admin | member",
  "last_seq": 42,
  "last_read_seq": 40,
  "unread": 2,
  "last_message": {
    "seq": 42, "sender_id": "…", "preview": "Hello", "attachment_kind": null,
    "attachment_count": 0, "at": 0
  },
  "muted_until": null,
  "created_at": 0,
  "updated_at": 0
}
```

### Message

```jsonc
{
  "id": "…",
  "conversation_id": "…",
  "seq": 42,
  "version": 1,
  "sender_id": "…",
  "client_id": "c-7f3a…",
  "text": "Hello",              // null for attachment-only, deleted and secret messages
  "encrypted": "{…}",           // secret chats only: opaque end-to-end encrypted envelope
  "attachments": [ /* Attachment */ ],
  "reply_to": null,             // seq of the replied message
  "created_at": 0,
  "edited_at": null,
  "deleted_at": null
}
```

### Attachment

```json
{
  "id": "…", "kind": "photo | video | audio | voice | file", "name": "a.jpg", "mime": "image/jpeg",
  "size": 123456, "width": 1280, "height": 720, "duration_ms": null,
  "thumbnail": "data:image/webp;base64,…"
}
```

### Media (upload)

An [Attachment](#attachment) plus:

```json
{ "owner_id": "…", "status": "uploading | ready", "chunk_size": 524288, "chunk_count": 3,
  "received_chunks": [0, 1], "created_at": 0 }
```

`received_chunks` is present only while `status` is `uploading`.

## Endpoints

### Health

| Method and path | Description |
|---|---|
| `GET /v2/health` | `{"ok": true, "service": "chapar", "version": "2.0.0"}` |

### Accounts and sessions

| Method and path | Body | Response |
|---|---|---|
| `POST /v2/accounts` | `{username, display_name, password, device_name?}` | `201` `{account, session, token}` |
| `POST /v2/sessions` | `{username, password, device_name?}` | `200` `{account, session, token}` |
| `GET /v2/sessions` | — | `[Session]` |
| `DELETE /v2/sessions/current` | — | `204`, logs out this token |
| `DELETE /v2/sessions/{id}` | — | `204`, ends another session of yours |
| `GET /v2/me` | — | `Account` |
| `PATCH /v2/me` | `{display_name?}` | `Account` |
| `POST /v2/me/password` | `{current_password, new_password}` | `{ended_sessions}`; every other session is signed out (`403` if the current password is wrong) |
| `GET /v2/me/settings` | — | `{push_previews}` |
| `PATCH /v2/me/settings` | `{push_previews?}` | `{push_previews}` |
| `GET /v2/accounts/search?q=` | — | `[Account]`, username prefix search |
| `GET /v2/accounts/{id}` | — | `Account` |

### Conversations

| Method and path | Body | Response |
|---|---|---|
| `GET /v2/conversations` | — | `[Conversation]` with unread counts |
| `POST /v2/conversations` | see below | `201` new, or `200` existing direct conversation |
| `GET /v2/conversations/{id}` | — | `{conversation, members: [{account, role, joined_at, last_read_seq}]}` |
| `POST /v2/conversations/{id}/members` | `{account_ids: [..]}` | owner/admin of a group |
| `DELETE /v2/conversations/{id}/members/me` | — | leave a group or channel |
| `POST /v2/conversations/{id}/read` | `{seq}` | marks everything up to `seq` as read |
| `POST /v2/conversations/{id}/typing` | — | `204`, broadcasts a `typing` event |
| `POST /v2/conversations/{id}/mute` | `{until: ms or null}` | `Conversation` |
| `GET /v2/conversations/{id}/media?kind=&before=&limit=` | — | gallery page (see below) |

Creating a conversation (the body is tagged by `kind`):

```json
{ "kind": "direct",  "peer_id": "…" }
{ "kind": "group",   "title": "Team", "member_ids": ["…", "…"] }
{ "kind": "channel", "title": "News", "handle": "news", "description": "Daily news" }
{ "kind": "secret",  "peer_id": "…" }
```

Gallery: `kind` is one of `media` (photos and videos, default), `files`, `audio`, `voice`, `links`. The
response is `{items, has_more}`; items are `{seq, message_id, sender_id, created_at, attachment}`, or
`{seq, message_id, sender_id, created_at, url}` for `links`. Pass the smallest `seq` as `before` to load
older items.

### Messages

| Method and path | Body | Response |
|---|---|---|
| `GET /v2/conversations/{id}/messages` | query below | `{messages, has_more, last_seq, last_version}` |
| `POST /v2/conversations/{id}/messages` | `{client_id, text?, reply_to?, attachments?: [media_id], encrypted?}` | `201` new, `200` duplicate |
| `PATCH /v2/conversations/{id}/messages/{seq}` | `{text}` | edited `Message` (own messages only) |
| `DELETE /v2/conversations/{id}/messages/{seq}` | — | deleted `Message` (own messages, for everyone) |

Query parameters for reading messages (all optional):

- `before=seq` — older messages, newest first page by default;
- `after=seq` — newer messages;
- `changed_since=version` — every message created, edited or deleted after that version (for syncing a
  local cache);
- `limit` — page size.

**Idempotent sending:** `client_id` is chosen by the client (unique per conversation). Retrying a send with
the same `client_id` returns the original message with `200` instead of creating a duplicate, so it is
always safe to retry after a timeout.

A message needs `text`, at least one attachment, or both. Several photos or videos form an album.

### Media

Uploads are resumable and sent in chunks, so they survive bad connections and app restarts.

| Method and path | Body | Response |
|---|---|---|
| `POST /v2/media` | `{name, size, mime?, voice?, as_file?, width?, height?, duration_ms?, thumbnail?}` | `201` `Media` |
| `GET /v2/media/{id}` | — | `Media` with `received_chunks` |
| `PUT /v2/media/{id}/chunks/{index}` | raw bytes (≤ `chunk_size`) | chunk stored |
| `POST /v2/media/{id}/complete` | — | `Media` with `status: "ready"` |
| `DELETE /v2/media/{id}` | — | `204`, only for media not yet sent |
| `GET /v2/media/{id}/link` | — | `{url, expires_at}` signed link (about 12 hours) |
| `GET /v2/media/{id}/content` | — | file bytes, supports `Range` and `If-None-Match` |

Flow:

1. `POST /v2/media` with the file size; the response gives `chunk_size` and `chunk_count`.
2. `PUT` each chunk `0 … chunk_count-1`. Optionally send `x-chunk-sha256: <hex>` so the server rejects
   corrupted chunks. Chunks can be sent in any order and retried.
3. After an interruption, `GET /v2/media/{id}` and send only the indices missing from `received_chunks`.
4. `POST /v2/media/{id}/complete`, then reference the id in `attachments` when sending a message.

`voice: true` stores audio as a voice note; `as_file: true` sends any type as a document. `thumbnail` is a
small data URL shown before the file loads.

Downloading: `GET /v2/media/{id}/content` works with the `Authorization` header, or without it through the
signed URL from `/link` (useful for `<img>`, `<video>` and download managers). `Range` requests return
`206` for streaming playback and resumable downloads.

### Channels

| Method and path | Body | Response |
|---|---|---|
| `POST /v2/conversations` with `kind: "channel"` | `{title, handle?, description?}` | `201` `Conversation` |
| `GET /v2/channels/search?q=` | — | `[{id, title, handle, description, members}]` |
| `POST /v2/channels/{handle}/join` | — | `201` joined, `200` already a member |

Only owners and admins can post in a channel.

### Calls

Chapar carries WebRTC signalling; media flows peer to peer.

| Method and path | Body | Response |
|---|---|---|
| `GET /v2/calls/config` | — | `{ice_servers: [{urls, username?, credential?}]}`; includes TURN relays with one-day credentials when the server has TURN enabled |
| `POST /v2/conversations/{id}/signal` | `{to?: account_id, kind, data}` | `{count}`: inboxes reached, not proof the recipient is online |

`kind` is a short string such as `ring`, `offer`, `answer`, `ice` or `hangup`; `data` is any JSON value up
to 16 KiB. Without `to` the signal goes to every other member. Recipients receive a `call.signal` event.
As of 2.2.1 the caller adds an optional `data.call_id` to `ring`. Echo it in subsequent signals for
that attempt, including `busy` and `hangup`; ignore mismatched IDs. Untagged legacy signals still
work. A `hangup` with `data.reason: "connection_failed"` indicates a failed connection, not a user
ending the call. Never display arbitrary remote reason text.

### Secret chats (end-to-end encryption)

A secret chat is a separate direct conversation (`kind: "direct"`, `secret: true`) whose content the
server cannot read. Clients send `encrypted` instead of `text`; plain text is rejected with `400`,
messages cannot be edited, and deleting works as usual.

| Method and path | Body | Response |
|---|---|---|
| `PUT /v2/keys` | `{public_key}` | this device's key: `{public_key, active, created_at, updated_at}` |
| `GET /v2/keys/{account_id}` | — | `[DeviceKey]`, newest first |
| `POST /v2/conversations` | `{kind: "secret", peer_id}` | `201` new, `200` existing |

`public_key` is an uncompressed P-256 point (65 bytes) in base64url. A key is `active` while the
session that published it is valid; encrypt new messages only for active keys, but keep inactive ones
to verify older messages. Secret chats are not available with yourself or with bots.

Envelope used by the official clients (`encrypted` is at most 48 KiB of printable ASCII):

```jsonc
{
  "v": 1,
  "f": "<sender key fingerprint>",   // base64url of the first 16 bytes of SHA-256(public key)
  "s": "<salt>",                     // 16 random bytes for HKDF
  "i": "<iv>",                       // 12 random bytes
  "c": "<ciphertext>",               // AES-256-GCM of the JSON payload {t: text, a: [attachments]}
  "k": { "<recipient fingerprint>": "<iv ‖ wrapped content key>" }
}
```

- Content: AES-256-GCM with a random key; associated data
  `chapar-e2ee-v1|{conversation_id}|{sender_id}|{client_id}`.
- Key wrapping per recipient device: ECDH(sender, recipient) → HKDF-SHA-256 (salt `s`, info
  `chapar-e2ee-v1|wrap|{conversation_id}|{sender fp}|{recipient fp}`) → AES-256-GCM.
- Attachments are uploaded as opaque files (`encrypted.bin`, `as_file: true`) encrypted per 512 KiB
  server chunk (each plaintext chunk is 524,272 bytes plus a 16-byte tag; IV = 8 random bytes ‖
  chunk index). Their real name, type, size, dimensions, thumbnail and key travel inside the payload.

### Stories

| Method and path | Body | Response |
|---|---|---|
| `GET /v2/stories` | — | `[{account, stories: [{id, media, caption, created_at, expires_at, viewed}]}]` |
| `POST /v2/stories` | `{media_id, caption?}` | `201` story |
| `POST /v2/stories/{id}/view` | — | `204` |
| `GET /v2/stories/{id}/views` | — | viewers of your own story |
| `DELETE /v2/stories/{id}` | — | `204` |

Stories are visible for 24 hours to people you share a conversation with. Upload the photo or video with the [media](#media) flow
first.

### Bots

| Method and path | Body | Response |
|---|---|---|
| `GET /v2/bots` | — | your bots |
| `POST /v2/bots` | `{username, display_name}` | `201` `{account, token}` |
| `POST /v2/bots/{id}/token` | — | `{account, token}`; the previous token stops working |
| `DELETE /v2/bots/{id}` | — | `204` |

Bot usernames must end with `bot`. A bot is a normal account with `bot: true`: it uses the same endpoints
as any client and receives events through the [WebSocket](#websocket) or
[`/v2/updates`](#long-polling-for-bots). The token is shown only once.

### Push notifications

| Method and path | Body | Response |
|---|---|---|
| `GET /v2/push/key` | — | `{public_key}` (VAPID, base64url) |
| `POST /v2/push/subscriptions` | `PushSubscription.toJSON()`: `{endpoint, keys: {p256dh, auth}}` | `201` `{id, endpoint, created_at}` |
| `DELETE /v2/push/subscriptions/{id}` | — | `204` |

Web Push payloads are encrypted (RFC 8291) and contain
`{type: "message", conversation_id, message_id, seq, sender_id, preview, attachment_kind, attachment_count, at}`,
plus `secret: true` for secret-chat messages (which never have a preview). `preview` is `null` when the
user disabled `push_previews`. Muted conversations do not notify.

### Administration

Available to the usernames listed in the server's `ADMIN_USERNAMES` setting.

| Method and path | Body | Response |
|---|---|---|
| `GET /v2/admin/me` | — | `{admin: true/false}` (any signed-in user) |
| `GET /v2/admin/stats` | — | user, message, media and storage statistics |
| `GET /v2/admin/accounts?q=` | — | `[{account, disabled_at, sessions, last_seen_at, media_bytes}]` |
| `POST /v2/admin/accounts/{id}/disable` | `{disabled: true/false}` | `{id, disabled}`; disabling ends all sessions |
| `POST /v2/admin/import` | batch from `scripts/migrate-v1.mjs` | imports data from Chapar 1.x |

## Real-time events

Each account has an event stream. Every durable event gets an increasing per-account `seq`; clients keep
the last `seq` they processed and resume from it.

### WebSocket

```
GET /v2/live?since=<last seq>
Upgrade: websocket
Sec-WebSocket-Protocol: chapar.v2, chp2_<token>
```

Browsers cannot set headers on WebSockets, so the token is passed as a second subprotocol next to
`chapar.v2` (an `Authorization` header is also accepted by non-browser clients). The server answers with
frames:

```json
{ "type": "hello", "seq": 128, "server_time": 1765000000000 }
{ "type": "event", "seq": 129, "event": { "type": "message.new", … } }
{ "type": "event", "event": { "type": "typing", … } }
{ "type": "resync" }
```

- On connect with `since`, missed events after `since` are replayed before live events.
- `resync` means more events were missed than the server keeps (1000 events or 7 days): reload
  conversations (`GET /v2/conversations`) and messages (`changed_since`), then reconnect without `since`.
- Ephemeral events (`typing`, `call.signal`) have no `seq` and are never replayed.
- Reconnect with exponential backoff and jitter; the official clients also reconnect when the network
  comes back.

### Long polling for bots

```
GET /v2/updates?since=<last seq>&limit=<n>
```

Returns `{events: [...], latest, resync}`. Process `events`, then call again with `since=latest`. If
`resync` is `true`, reload state as described above. Ephemeral events are not included.

### Event types

| `type` | Fields | When |
|---|---|---|
| `message.new` | `conversation_id`, `message` | a message was sent |
| `message.updated` | `conversation_id`, `message` | a message was edited or deleted |
| `read` | `conversation_id`, `account_id`, `seq` | a member read up to `seq` |
| `conversation.updated` | `conversation_id` | membership, title or settings changed; refetch it |
| `typing` | `conversation_id`, `account_id` | ephemeral |
| `call.signal` | `conversation_id`, `from`, `kind`, `data` | ephemeral |

## Bot quick start

1. In the app, open **Settings → Bots**, create a bot (its username must end with `bot`) and copy the token.
2. Receive messages and answer them:

```js
const API = "https://your-server.example";
const headers = { authorization: `Bearer ${process.env.CHAPAR_BOT_TOKEN}`, "content-type": "application/json" };
let since = 0;

for (;;) {
  const response = await fetch(`${API}/v2/updates?since=${since}`, { headers });
  const page = await response.json();
  for (const event of page.events) {
    if (event.type !== "message.new" || !event.message.text) continue;
    await fetch(`${API}/v2/conversations/${event.conversation_id}/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify({ client_id: `echo-${event.message.id}`, text: `You said: ${event.message.text}` }),
    });
  }
  since = page.latest;
  if (page.events.length === 0) await new Promise((resolve) => setTimeout(resolve, 3000));
}
```

Ignore `message.new` events whose `message.sender_id` is the bot itself (`GET /v2/me`) to avoid answering
your own messages. Using `client_id` derived from the incoming message id makes replies safe to retry.
