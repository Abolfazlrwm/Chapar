/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import type { Env } from './types.js';
import { validAvatar } from './access.js';
import { jsonResponse, InputError, inputJson } from './http.js';
import { allowRequest } from './limits.js';
const day = 86400000;
const invalid = () => new InputError('اطلاعات پروفایل یا استوری معتبر نیست.');
const unavailable = () => new InputError('این مورد در دسترس نیست.', 404);
const clean = (value: unknown, max: number) => {
  if (typeof value !== 'string' || value.trim().length > max) throw invalid();
  return value.trim();
};
function color(value: unknown) {
  if (!['ink', 'sea', 'plum', 'honey', 'pine', 'sunset'].includes(String(value))) throw invalid();
  return String(value);
}
function website(value: unknown) {
  const link = clean(value ?? '', 200);
  if (!link) return '';
  try {
    const u = new URL(link);
    if (u.protocol !== 'https:' || u.username || u.password || u.href.length > 200) throw invalid();
    return u.href;
  } catch {
    throw new InputError('یک لینک امن با پیشوند https وارد کنید.');
  }
}
// Eligible people are determined from current ordinary direct chats. No public directory.
const eligible = `SELECT DISTINCT peer.user_id AS id FROM chat_members me
  JOIN chats c ON c.id=me.chat_id AND c.type='dm'
  JOIN chat_members peer ON peer.chat_id=c.id AND peer.user_id<>me.user_id
  WHERE me.user_id=? AND NOT EXISTS(SELECT 1 FROM blocked_users b WHERE
       (b.blocker_id=me.user_id AND b.blocked_id=peer.user_id) OR (b.blocker_id=peer.user_id AND b.blocked_id=me.user_id))
    AND NOT EXISTS(SELECT 1 FROM chat_moderation m WHERE m.chat_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM service_user_state st WHERE st.user_id=peer.user_id AND st.disabled_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM chat_deletions cd WHERE cd.chat_id=c.id AND cd.user_id IN (me.user_id,peer.user_id))`;
async function audience(db: D1Database, user: string, value: unknown) {
  if (
    !Array.isArray(value) ||
    value.length > 40 ||
    !value.every((item) => typeof item === 'string' && item.length <= 100)
  )
    throw invalid();
  const ids = [...new Set(value)];
  if (ids.length) {
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM (${eligible}) WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(user, JSON.stringify(ids))
      .first<{ n: number }>();
    if (row?.n !== ids.length) throw new InputError('مخاطب انتخاب‌شده در دسترس نیست.', 403);
  }
  return ids;
}
// Fetching a feed never transfers story photos or writes a read receipt.
const canSee = `s.expires>? AND (s.owner=? OR (a.reader IS NOT NULL AND s.owner IN (${eligible})))`;
function list(db: D1Database, user: string, now: number) {
  return db
    .prepare(
      `SELECT s.id,s.owner,s.color,s.created,s.expires,u.display_name AS name,
    COALESCE(a.seen,0) AS seen, CASE WHEN s.owner=? THEN (SELECT count(*) FROM chapar_story_readers r WHERE r.story=s.id AND r.seen>0) END AS views
    FROM chapar_stories s JOIN users u ON u.id=s.owner
    LEFT JOIN chapar_story_readers a ON a.story=s.id AND a.reader=?
    WHERE ${canSee} ORDER BY s.created DESC,s.id DESC LIMIT 100`,
    )
    .bind(user, user, now, user, user);
}
export async function expireStories(env: Env) {
  await env.DB.prepare(
    'DELETE FROM chapar_stories WHERE id IN (SELECT id FROM chapar_stories WHERE expires<=? LIMIT 300)',
  )
    .bind(Date.now())
    .run();
}
export async function social(req: Request, env: Env, user: string) {
  const path = new URL(req.url).pathname;
  const db = env.DB,
    method = req.method,
    now = Date.now();
  if (path === '/api/chapar/social' && method === 'GET') {
    const [card, people, stories] = await db.batch([
      db.prepare('SELECT status,link,color,audience FROM chapar_cards WHERE owner=?').bind(user),
      db
        .prepare(
          `SELECT id,username,display_name AS name FROM users WHERE id IN (${eligible}) ORDER BY display_name,id LIMIT 500`,
        )
        .bind(user),
      list(db, user, now),
    ]);
    const own = card.results[0] as { audience: string } | undefined;
    return jsonResponse({
      now,
      card: own
        ? { ...own, audience: JSON.parse(String(own.audience)) }
        : { status: '', link: '', color: 'ink', audience: [] },
      people: people.results,
      stories: stories.results,
    });
  }
  if (path === '/api/chapar/cards' && method === 'PUT') {
    if (!(await allowRequest(env, 'cards', user, 30, 3600000)))
      throw new InputError('کمی بعد دوباره تلاش کنید.', 429);
    const body = await inputJson(req, 6000);
    const ids = await audience(db, user, body.audience);
    await db
      .prepare(
        `INSERT INTO chapar_cards(owner,status,link,color,audience,updated) VALUES (?,?,?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET status=excluded.status,link=excluded.link,color=excluded.color,audience=excluded.audience,updated=excluded.updated`,
      )
      .bind(
        user,
        clean(body.status, 120),
        website(body.link),
        color(body.color),
        JSON.stringify(ids),
        now,
      )
      .run();
    return jsonResponse({ ok: true });
  }
  const friend = /^\/api\/chapar\/cards\/([\w-]+)$/.exec(path);
  if (friend && method === 'GET') {
    const peer = friend[1];
    const data = await db
      .prepare(
        `SELECT u.id,u.username,u.display_name AS name,p.avatar,p.about,c.status,c.link,c.color
      FROM users u LEFT JOIN user_profiles p ON u.id=p.user_id LEFT JOIN chapar_cards c ON c.owner=u.id
      AND EXISTS(SELECT 1 FROM json_each(c.audience) WHERE value=?)
      WHERE u.id=? AND u.id IN (${eligible})`,
      )
      .bind(user, peer, user)
      .first();
    if (!data) throw unavailable();
    return jsonResponse(data);
  }
  if (path === '/api/chapar/stories' && method === 'POST') {
    const body = await inputJson(req, 56000);
    const caption = clean(body.caption ?? '', 450),
      picture = body.picture ?? '';
    const tone = color(body.color);
    if ((!caption && !picture) || !validAvatar(picture)) throw invalid();
    const ids = await audience(db, user, body.audience);
    if (!ids.length) throw new InputError('برای استوری دست‌کم یک مخاطب انتخاب کن.');
    if (!(await allowRequest(env, 'stories', user, 10, day)))
      throw new InputError('در روز تا ۱۰ استوری می‌توانی بگذاری.', 429);
    const id = crypto.randomUUID();
    await db.batch([
      db
        .prepare(
          'INSERT INTO chapar_stories(id,owner,caption,picture,color,created,expires) VALUES (?,?,?,?,?,?,?)',
        )
        .bind(id, user, caption, picture, tone, now, now + day),
      db
        .prepare('INSERT INTO chapar_story_readers(story,reader) SELECT ?,value FROM json_each(?)')
        .bind(id, JSON.stringify(ids)),
    ]);
    return jsonResponse({ id, expires: now + day }, 201);
  }
  const story = /^\/api\/chapar\/stories\/([\w-]+)(\/seen)?$/.exec(path);
  if (story) {
    const id = story[1];
    if (method === 'DELETE' && !story[2]) {
      const deleted = await db
        .prepare('DELETE FROM chapar_stories WHERE id=? AND owner=?')
        .bind(id, user)
        .run();
      if (!deleted.meta.changes) throw unavailable();
      return jsonResponse({ ok: true });
    }
    if (method === 'GET' && !story[2]) {
      const data = await db
        .prepare(
          `SELECT s.id,s.caption,s.picture,s.color,s.owner,s.expires,s.created FROM chapar_stories s
        LEFT JOIN chapar_story_readers a ON a.story=s.id AND a.reader=? WHERE s.id=? AND ${canSee}`,
        )
        .bind(user, id, now, user, user)
        .first();
      if (!data) throw unavailable();
      return jsonResponse({ ...data, now });
    }
    if (method === 'POST' && story[2]) {
      const changed = await db
        .prepare(
          `UPDATE chapar_story_readers SET seen=? WHERE story=? AND reader=? AND seen=0
        AND EXISTS(SELECT 1 FROM chapar_stories s WHERE s.id=? AND s.expires>? AND s.owner IN (${eligible}))`,
        )
        .bind(now, id, user, id, now, user)
        .run();
      return jsonResponse({ recorded: !!changed.meta.changes });
    }
  }
  throw unavailable();
}
