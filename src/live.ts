/*! Chapar Messenger · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import type { Env } from './types.js';
import { SESSION_VERSION_SQL } from './access.js';

// One hibernating switchboard for the small, self-hosted installation. A room
// posts once, not once per member or push subscription. No persistent queue:
// messages, the call inbox and the user's HTTP snapshot are authoritative.
export type Notice =
  | { kind: 'messages' | 'list'; room: string }
  | { kind: 'list' | 'calls' | 'secure' | 'sessions'; users: string[] };

const tag = 'web-sync';
const userTag = (id: string) => `watch:${id}`;
const maxConnections = 512;
const maxPerUser = 12;
const maxDirect = 100;
type Watcher = { userId: string; sessionId: string; inbox: true };

export function switchboard(env: Env) {
  return env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName('chapar:web-sync:v1'));
}

export async function notifyWeb(env: Env, notice: Notice): Promise<void> {
  try {
    await switchboard(env).fetch('https://room.internal/web-notice', {
      method: 'POST',
      body: JSON.stringify(notice),
    });
  } catch {
    // Do not turn a lost wake-up into a failed write. The foreground audit repairs it.
  }
}

export function watchWeb(ctx: DurableObjectState, userId: string, sessionId: string) {
  if (!userId || !sessionId) return new Response(null, { status: 403 });
  if (
    ctx.getWebSockets(tag).length >= maxConnections ||
    ctx.getWebSockets(userTag(userId)).length >= maxPerUser
  ) {
    return new Response(null, { status: 429 });
  }
  const [client, server] = Object.values(new WebSocketPair());
  server.serializeAttachment({ userId, sessionId, inbox: true } satisfies Watcher);
  ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  ctx.acceptWebSocket(server, [tag, userTag(userId)]);
  server.send('ready');
  return new Response(null, {
    status: 101,
    webSocket: client,
    headers: { 'Sec-WebSocket-Protocol': 'chapar.v1' },
  });
}

export async function dispatchNotice(ctx: DurableObjectState, env: Env, notice: Notice) {
  // Only internal Worker/room code can create notices. Never forward the input
  // body. Even a muted chat can update its badge without generating a push.
  const room = 'room' in notice ? notice.room : '';
  let users = 'users' in notice ? notice.users.slice(0, maxDirect) : null;
  let sockets: WebSocket[] = [];
  if (!users) {
    if (!room) return;
    sockets = ctx.getWebSockets(tag);
    if (!sockets.length) return;
    // In a busy installation narrow a small room to its members before
    // checking sessions. Large channels are bounded by *connected* clients.
    if (sockets.length > 24) {
      const rows = await env.DB.prepare('SELECT user_id FROM chat_members WHERE chat_id=? LIMIT 25')
        .bind(room)
        .all<{ user_id: string }>();
      if (rows.results.length < 25) users = rows.results.map((row) => row.user_id);
    }
  }
  if (users) sockets = [...new Set(users)].flatMap((id) => ctx.getWebSockets(userTag(id)));
  if (!sockets.length) return;
  const targets = new Map<string, WebSocket[]>();
  for (const socket of sockets) {
    const watcher = socket.deserializeAttachment() as Watcher | null;
    if (!watcher?.inbox || !watcher.sessionId) continue;
    const links = targets.get(watcher.sessionId) || [];
    links.push(socket);
    targets.set(watcher.sessionId, links);
  }
  if (!targets.size) return;
  const active = `s.revoked_at IS NULL AND s.expires_at > ?2 AND ${SESSION_VERSION_SQL}`;
  const allowed = room
    ? `AND EXISTS (
    SELECT 1 FROM chat_members m JOIN chats c ON c.id=m.chat_id
    WHERE m.chat_id=?3 AND m.user_id=s.user_id
      AND NOT EXISTS (SELECT 1 FROM chat_moderation WHERE chat_id=m.chat_id)
      AND (c.type!='dm' OR NOT EXISTS (
        SELECT 1 FROM chat_members peer JOIN blocked_users b ON
          (b.blocker_id=m.user_id AND b.blocked_id=peer.user_id) OR
          (b.blocker_id=peer.user_id AND b.blocked_id=m.user_id)
        WHERE peer.chat_id=m.chat_id AND peer.user_id!=m.user_id
      ))
  )`
    : '';
  const statement = env.DB.prepare(`SELECT s.id FROM user_sessions s
    WHERE s.id IN (SELECT value FROM json_each(?1)) AND ${active} ${allowed}`);
  const rows = await statement
    .bind(JSON.stringify([...targets.keys()]), Date.now(), ...(room ? [room] : []))
    .all<{ id: string }>();
  const valid = new Set(rows.results.map((row) => row.id));
  // No sender, text, previews, calls, credentials or secure envelopes on this
  // channel. Room IDs let an already-open room ignore its own live echo.
  const payload = JSON.stringify(
    notice.kind === 'messages' ? { kind: 'messages', room } : { kind: notice.kind },
  );
  for (const [sid, links] of targets) {
    for (const socket of links) {
      try {
        if (notice.kind === 'sessions') {
          if (!valid.has(sid)) {
            // Some proxies normalize the closing code. Send the terminal event first.
            socket.send(JSON.stringify({ kind: 'revoked' }));
            socket.close(4001, 'Session revoked');
          }
        } else if (valid.has(sid)) {
          socket.send(payload);
        }
      } catch {
        /* A concurrent close is normal. */
      }
    }
  }
}
