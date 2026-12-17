/*! Copyright (c) 2026 DarkPoesidon. Abraneh: https://github.com/DarkPoesidon/Abraneh. PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.13 · Abolfazlrwm. One authenticated snapshot, or an indexed validation.
import type { Env } from './types.js';
import { tokenHash } from './access.js';
import { corsResponse, jsonResponse } from './http.js';
import { APP_VERSION } from './version.js';

// Normal message appends already advance chats.updated_at. Receipts, membership,
// moderation, role and preference changes are read directly. Stamp only changes
// that aren't visible in those columns. Keep stamps in the write transaction.
export function listStamp(env: Env, entry: string, ifChanged = false) {
  const guard = ifChanged ? 'WHERE changes() > 0' : 'WHERE 1';
  return env.DB.prepare(
    `INSERT INTO chapar_list_revisions(entry,stamp)
    SELECT ?,? ${guard} ON CONFLICT(entry) DO UPDATE SET stamp=excluded.stamp`,
  ).bind(entry, crypto.randomUUID());
}

const visibleUnread = `FROM messages m
  WHERE m.chat_id=c.id AND (m.created_at,m.id) > (COALESCE(r.read_at,0),COALESCE(r.read_id,''))
  AND m.sender_id != cm.user_id
  AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=cm.user_id)
  AND NOT EXISTS (SELECT 1 FROM message_details d WHERE d.message_id=m.id AND d.deleted_at>0)
  ORDER BY m.created_at, m.id`;

// This projection is identical for the cheap and full path, including rows
// hidden locally by 'delete for me'. Never bind a response to an earlier read.
const head = `c.id, c.type, c.title, c.created_at AS createdAt, c.updated_at AS updatedAt,
  cm.joined_at AS joinedAt, COALESCE(r.read_at,0) AS readAt, COALESCE(r.read_id,'') AS readId,
  cp.archived, cp.muted, cp.pinned, gr.role, bc.visibility, bc.handle,
  rv.stamp AS roomStamp,
  (SELECT stamp FROM chapar_list_revisions WHERE entry='me:' || ?1) AS myStamp,
  (SELECT stamp FROM chapar_list_revisions WHERE entry='profiles') AS profileStamp`;
const membership = `FROM chat_members cm JOIN chats c ON c.id=cm.chat_id
  LEFT JOIN chat_receipts r ON r.chat_id=cm.chat_id AND r.user_id=cm.user_id
  LEFT JOIN chat_preferences cp ON cp.chat_id=cm.chat_id AND cp.user_id=cm.user_id
  LEFT JOIN group_roles gr ON gr.chat_id=cm.chat_id AND gr.user_id=cm.user_id
  LEFT JOIN broadcast_channels bc ON bc.chat_id=cm.chat_id
  LEFT JOIN chapar_list_revisions rv ON rv.entry='room:' || cm.chat_id`;
const order = `WHERE cm.user_id=?1 AND NOT EXISTS (SELECT 1 FROM chat_moderation mod WHERE mod.chat_id=c.id)
  ORDER BY c.updated_at DESC, c.id`;

export const HEAD_SQL = `SELECT ${head} ${membership} ${order}`;
export const LIST_SQL = `SELECT ${head},
  u.id AS partnerId, u.username AS partnerUsername, u.display_name AS partnerName,
  last.id AS lastId, last.created_at AS lastTime, sender.display_name AS senderName,
  CASE WHEN d.deleted_at>0 THEN 'پیام حذف شده' ELSE last.text END AS lastText,
  d.revision, cd.chat_id AS cleared, photo.avatar AS chatAvatar, profile.avatar AS peerAvatar,
  (SELECT count(*) FROM (SELECT 1 ${visibleUnread} LIMIT 100)) AS unreadCount,
  (SELECT m.id ${visibleUnread} LIMIT 1) AS firstUnreadId,
  CASE WHEN u.id IS NOT NULL THEN
    EXISTS (SELECT 1 FROM blocked_users b WHERE b.blocker_id=cm.user_id AND b.blocked_id=u.id) OR
    EXISTS (SELECT 1 FROM blocked_users b WHERE b.blocker_id=u.id AND b.blocked_id=cm.user_id)
  ELSE 0 END AS blocked
  ${membership}
  LEFT JOIN messages last ON last.id = (
    SELECT m.id FROM messages m WHERE m.chat_id=c.id
      AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=cm.user_id)
    ORDER BY m.created_at DESC, m.id DESC LIMIT 1
  )
  LEFT JOIN message_details d ON d.message_id=last.id
  LEFT JOIN users sender ON sender.id=last.sender_id
  LEFT JOIN chat_members pm ON pm.chat_id=CASE WHEN c.type='dm' THEN c.id END AND pm.user_id!=cm.user_id
  LEFT JOIN users u ON u.id=pm.user_id
  LEFT JOIN user_profiles profile ON profile.user_id=u.id
  LEFT JOIN chat_photos photo ON photo.chat_id=c.id
  LEFT JOIN chat_deletions cd ON cd.chat_id=c.id AND cd.user_id=cm.user_id
  ${order}`;

// Chapar 1.15: unread totals for an account that is signed in on this device but not open.
// Muted chats do not count, like the badge of the open account.
export const UNREAD_TOTAL_SQL = `SELECT count(*) AS chats, COALESCE(sum(n),0) AS total FROM (
  SELECT (SELECT count(*) FROM (SELECT 1 ${visibleUnread} LIMIT 100)) AS n
  ${membership}
  WHERE cm.user_id=?1 AND COALESCE(cp.muted,0)=0
    AND NOT EXISTS (SELECT 1 FROM chat_moderation mod WHERE mod.chat_id=c.id)
) WHERE n > 0`;

type Row = Record<string, any>;
export const listValidator = (rows: Row[], userId: string) => validator(rows, userId);
async function validator(rows: Row[], userId: string) {
  const versions = rows.map((r) => [
    r.id,
    r.type,
    r.createdAt,
    r.joinedAt,
    r.title,
    r.updatedAt,
    r.readAt,
    r.readId,
    r.archived,
    r.muted,
    r.pinned,
    r.role,
    r.visibility,
    r.handle,
    r.roomStamp,
  ]);
  const hash = await tokenHash(
    JSON.stringify([APP_VERSION, userId, rows[0]?.myStamp, rows[0]?.profileStamp, versions]),
  );
  return `W/"chapar-${hash}"`;
}

function chat(row: Row) {
  const dm = row.type === 'dm';
  return {
    id: row.id,
    type: row.type,
    title: dm ? row.partnerName || row.partnerUsername || 'گفتگو' : row.title || 'گروه',
    partnerId: row.partnerId,
    partnerUsername: row.partnerUsername,
    isChannel: !!row.visibility,
    visibility: row.visibility || undefined,
    handle: row.handle || undefined,
    avatar: dm ? row.peerAvatar || '' : row.chatAvatar || undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    archived: !!row.archived,
    muted: !!row.muted,
    pinned: !!row.pinned,
    role: row.role || 'member',
    blocked: !!row.blocked,
    unreadCount: row.unreadCount,
    ...(row.unreadCount === 100 ? { unreadCapped: true } : {}),
    firstUnreadId: row.firstUnreadId,
    readAt: row.readAt,
    readId: row.readId,
    lastMessage: row.lastText
      ? {
          id: row.lastId,
          text: row.lastText,
          senderName: row.senderName || '',
          createdAt: row.lastTime || row.updatedAt,
          revision: Number(row.revision || 0),
        }
      : null,
  };
}

export async function listChats(request: Request, env: Env, userId: string) {
  const previous = request.headers.get('If-None-Match');
  const headers = (tag: string) => ({
    ETag: tag,
    Vary: 'Authorization',
    'Access-Control-Expose-Headers': 'ETag',
  });
  if (previous) {
    const check = await env.DB.prepare(HEAD_SQL).bind(userId).all<Row>();
    const current = await validator(check.results, userId);
    if (current === previous) return corsResponse(null, 304, headers(current));
  }
  const { results } = await env.DB.prepare(LIST_SQL).bind(userId).all<Row>();
  const chats = results.filter((row) => !row.cleared || row.lastId).map(chat);
  chats.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  const response = jsonResponse(chats);
  for (const [name, value] of Object.entries(headers(await validator(results, userId)))) {
    response.headers.set(name, value);
  }
  return response;
}
