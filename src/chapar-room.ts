/*! Chapar conversations · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import type { Env, JwtPayload, Message } from './types.js';
import { chatAccess, isBlocked, manager, normalizePersian, validId } from './access.js';
import { inputJson, InputError, jsonResponse } from './http.js';

type Actor = { chatId: string; userId: string; displayName: string };
type Sender = Actor & { canManage: boolean; canPublish: boolean; group: boolean };
type ToolRequest = Sender & {
  operation: 'polls' | 'later' | 'expire';
  method: string;
  id: string;
  action: string;
  body: Record<string, unknown>;
};
type RoomOperations = {
  store: (actor: Actor, text: string, onCommit: (id: string) => void) => string;
  allow: (userId: string) => boolean;
  wake: () => Promise<void>;
  announce: (id: string, chatId: string) => Promise<Message>;
  expire: (id: string, chatId: string) => Promise<Message>;
};

const day = 86_400_000;
const error = (message: string, status = 400) => Response.json({ error: message }, { status });

// Server-side access is checked again at delivery. No login credentials are stored with a job.
async function publishingRights(env: Env, chatId: string, userId: string) {
  const member = await chatAccess(env, chatId, userId);
  if (!member || (member.type === 'dm' && (await isBlocked(env, chatId, userId)))) return null;
  const canManage = manager(member.role);
  return { group: member.type === 'group', canManage, canPublish: !member.isChannel || canManage };
}

export async function roomTools(request: Request, env: Env, auth: JwtPayload) {
  const path = new URL(request.url).pathname;
  const match =
    /^\/api\/chapar\/rooms\/([\w-]+)\/(polls|later|expire)(?:\/([\w-]+)(?:\/(vote|close))?)?$/.exec(
      path,
    );
  if (!match) return null;
  const [, chatId, operation, id = '', action = ''] = match;
  if (!validId(chatId) || (id && !validId(id))) throw new InputError('شناسهٔ گفتگو معتبر نیست.');
  const rights = await publishingRights(env, chatId, auth.userId);
  if (!rights) throw new InputError('دسترسی به این گفتگو ممکن نیست.', 403);
  const method = request.method;
  if (operation === 'polls' && !rights.group)
    throw new InputError('نظرسنجی فقط در گروه یا کانال فعال است.');
  if (method === 'POST' && !rights.canPublish && action !== 'vote') {
    throw new InputError('در کانال فقط مدیران می‌توانند پست بگذارند.', 403);
  }
  const body = method === 'POST' ? await inputJson(request, 48_000) : {};
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(chatId));
  const response = await room.fetch('https://internal/chapar-tools', {
    method: 'POST',
    body: JSON.stringify({
      ...rights,
      chatId,
      operation,
      id,
      action,
      method,
      body,
      userId: auth.userId,
      displayName: auth.displayName,
    }),
  });
  return jsonResponse(await response.json(), response.status);
}

function pollResult(sql: SqlStorage, id: string, actor: Sender) {
  const poll = sql.exec('SELECT * FROM cp_polls WHERE message_id=?', id).toArray()[0];
  if (!poll) return null;
  const options = JSON.parse(String(poll.options)) as string[];
  const votes = sql
    .exec(
      `SELECT choice, count(*) AS count, max(user_id=?) AS mine
    FROM cp_votes WHERE message_id=? GROUP BY choice`,
      actor.userId,
      id,
    )
    .toArray();
  return {
    id,
    question: poll.question,
    closed: !!poll.closed,
    canClose: actor.canManage || actor.userId === poll.author_id,
    options: options.map((text, index) => {
      const row = votes.find((v) => v.choice === index);
      return { text, count: Number(row?.count || 0), mine: !!row?.mine };
    }),
  };
}

export async function handleTool(
  ctx: DurableObjectState,
  env: Env,
  req: ToolRequest,
  ops: RoomOperations,
) {
  const { userId, chatId, body, operation, method, id, action } = req;
  const sql = ctx.storage.sql;
  const now = Date.now();
  if (operation === 'later' && method === 'GET' && !id) {
    return Response.json(
      sql
        .exec(
          `SELECT id,text,due_at AS dueAt FROM cp_later
      WHERE user_id=? AND chat_id=? ORDER BY due_at,id LIMIT 20`,
          userId,
          chatId,
        )
        .toArray(),
    );
  }
  if (operation === 'later' && method === 'DELETE' && id && !action) {
    const removed = sql
      .exec(
        'DELETE FROM cp_later WHERE id=? AND chat_id=? AND user_id=? RETURNING id',
        id,
        chatId,
        userId,
      )
      .toArray();
    if (!removed.length) return error('برنامهٔ ارسال پیدا نشد.', 404);
    await ops.wake();
    return Response.json({ ok: true });
  }
  if (operation === 'polls' && id && (action || method === 'GET')) {
    const hidden = await env.DB.prepare('SELECT 1 FROM message_hidden WHERE message_id=? AND user_id=?')
      .bind(id, userId)
      .first();
    if (hidden) return error('نظرسنجی پیدا نشد.', 404);
    const poll = pollResult(sql, id, req);
    if (!poll) return error('نظرسنجی پیدا نشد.', 404);
    if (method === 'GET' && !action) return Response.json(poll);
    if (method !== 'POST' || !action) return error('روش درخواست معتبر نیست.', 405);
    if (poll.closed) return error('این نظرسنجی بسته شده است.', 409);
    if (action === 'vote') {
      const choice = body.choice;
      if (
        typeof choice !== 'number' ||
        !Number.isInteger(choice) ||
        choice < 0 ||
        choice >= poll.options.length
      ) {
        return error('گزینهٔ رأی معتبر نیست.');
      }
      sql.exec(
        `INSERT INTO cp_votes VALUES (?,?,?)
        ON CONFLICT(message_id,user_id) DO UPDATE SET choice=excluded.choice`,
        id,
        userId,
        choice,
      );
    } else {
      if (!poll.canClose) return error('فقط سازنده یا مدیر می‌تواند نظرسنجی را ببندد.', 403);
      sql.exec('UPDATE cp_polls SET closed=1 WHERE message_id=?', id);
    }
    return Response.json(pollResult(sql, id, req));
  }
  if (operation === 'polls' && !id && method === 'GET') {
    const hidden = await env.DB.prepare(
      'SELECT message_id FROM message_hidden WHERE chat_id=? AND user_id=?',
    )
      .bind(chatId, userId)
      .all<{ message_id: string }>();
    const excluded = JSON.stringify(hidden.results.map((row) => row.message_id));
    return Response.json(
      sql
        .exec(
          `SELECT message_id AS id,question,closed FROM cp_polls
      WHERE message_id NOT IN (SELECT value FROM json_each(?)) ORDER BY rowid DESC LIMIT 30`,
          excluded,
        )
        .toArray(),
    );
  }
  if (method !== 'POST' || id || action) return error('روش درخواست معتبر نیست.', 405);
  if (!ops.allow(userId))
    return error('تعداد پیام‌ها زیاد است؛ یک دقیقه صبر کنید و دوباره تلاش کنید.', 429);
  if (operation === 'polls') {
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    const options = Array.isArray(body.options)
      ? body.options.map((value) => (typeof value === 'string' ? value.trim() : ''))
      : [];
    if (
      !question ||
      question.length > 220 ||
      options.length < 2 ||
      options.length > 8 ||
      options.some((value) => !value || value.length > 90) ||
      new Set(options.map(normalizePersian)).size !== options.length
    ) {
      return error('یک پرسش و ۲ تا ۸ گزینهٔ متفاوت بنویسید.');
    }
    const messageId = ops.store(req, '📊 ' + question, (key) => {
      sql.exec(
        'INSERT INTO cp_polls VALUES (?,?,?,?,0)',
        key,
        userId,
        question,
        JSON.stringify(options),
      );
    });
    await ops.wake();
    await ops.announce(messageId, chatId);
    return Response.json(pollResult(sql, messageId, req), { status: 201 });
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > 10000) return error('متن پیام بین ۱ تا ۱۰٬۰۰۰ کاراکتر است.');
  if (operation === 'later') {
    const due = body.dueAt;
    if (
      typeof due !== 'number' ||
      !Number.isSafeInteger(due) ||
      due < now + 2000 ||
      due > now + 30 * day
    ) {
      return error('زمانی در ۳۰ روز آینده انتخاب کنید.');
    }
    const count = sql.exec('SELECT count(*) AS n FROM cp_later WHERE user_id=?', userId).one();
    if (Number(count.n) >= 20) return error('در هر گفتگو حداکثر ۲۰ پیام در صف نگه دارید.', 429);
    const key = crypto.randomUUID();
    sql.exec('INSERT INTO cp_later VALUES (?,?,?,?,?)', key, chatId, userId, text, due);
    await ops.wake();
    return Response.json({ id: key, dueAt: due }, { status: 201 });
  }
  const ttl = body.ttl;
  if (typeof ttl !== 'number' || ![60, 600, 3600, 86400, 604800].includes(ttl))
    return error('مدت پیام موقت معتبر نیست.');
  const expires = now + 1000 * ttl;
  const key = ops.store(req, text, (messageId) => {
    sql.exec('INSERT INTO cp_expiry VALUES (?,?,?)', messageId, chatId, expires);
  });
  await ops.wake();
  await ops.announce(key, chatId);
  return Response.json({ id: key, expiresAt: expires }, { status: 201 });
}

export function nextTimer(sql: SqlStorage): number | null {
  const due = sql
    .exec(
      `SELECT min(due) AS due FROM (
    SELECT min(due_at) AS due FROM cp_later UNION ALL SELECT min(expires_at) FROM cp_expiry
  )`,
    )
    .one().due;
  return due == null ? null : Number(due);
}

// Work is deliberately bounded per alarm so a burst doesn't starve the room's two other queues.
export async function processTimers(ctx: DurableObjectState, env: Env, ops: RoomOperations) {
  const sql = ctx.storage.sql;
  const now = Date.now();
  const expired = sql
    .exec('SELECT * FROM cp_expiry WHERE expires_at<=? ORDER BY expires_at LIMIT 6', now)
    .toArray();
  for (const row of expired) {
    await ops.expire(String(row.message_id), String(row.chat_id));
  }
  const due = sql.exec('SELECT * FROM cp_later WHERE due_at<=? ORDER BY due_at LIMIT 4', now).toArray();
  for (const row of due) {
    const userId = String(row.user_id),
      chatId = String(row.chat_id);
    const rights = await publishingRights(env, chatId, userId);
    const user = await env.DB.prepare(
      `SELECT display_name FROM users WHERE id=? AND NOT EXISTS (
      SELECT 1 FROM service_user_state WHERE user_id=? AND disabled_at IS NOT NULL
    )`,
    )
      .bind(userId, userId)
      .first<{ display_name: string }>();
    if (!user || !rights?.canPublish || now - Number(row.due_at) > day) {
      sql.exec('DELETE FROM cp_later WHERE id=?', row.id);
      continue;
    }
    // Cancellation can win during the permission reads. No await between this check and the commit.
    if (!sql.exec('SELECT 1 FROM cp_later WHERE id=?', row.id).toArray().length) continue;
    const id = ops.store({ userId, chatId, displayName: user.display_name }, String(row.text), () => {
      sql.exec('DELETE FROM cp_later WHERE id=?', row.id);
    });
    await ops.announce(id, chatId);
  }
}
