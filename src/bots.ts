/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import type { Env } from './types.js';
import { jsonResponse, InputError, inputJson } from './http.js';
import { allowRequest } from './limits.js';
import { serviceAdmin } from './management.js';

type Command = { name: string; reply: string; service: boolean };
type Bot = {
  handle: string;
  owner: string;
  name: string;
  description: string;
  visibility: string;
  commands: string;
  revision: number;
  updated: number;
  author: string;
};
const invalid = () => new InputError('نام یا فرمان ربات معتبر نیست.');
const missing = () => new InputError('ربات یا فرمان پیدا نشد.', 404);
const conflict = () => new InputError('ربات تغییر کرده است. دوباره باز کنید.', 409);
const parseCommands = (row: Bot) => JSON.parse(row.commands) as Command[];
const text = (val: unknown, limit: number, optional = false) => {
  if (typeof val !== 'string' || val.length > limit || (!optional && !val.trim())) throw invalid();
  return val.trim();
};
function present(row: Bot, user: string) {
  const owned = row.owner === user;
  const commands = parseCommands(row).map((cmd) =>
    owned ? cmd : { name: cmd.name, service: cmd.service },
  );
  return {
    owned,
    handle: row.handle,
    author: row.author,
    name: row.name,
    description: row.description,
    visibility: row.visibility,
    commands,
    revision: row.revision,
    updated: row.updated,
  };
}
async function manifest(env: Env, user: string, body: Record<string, unknown>) {
  if (body.visibility !== 'private' && body.visibility !== 'unlisted') throw invalid();
  if (!Array.isArray(body.commands) || body.commands.length < 1 || body.commands.length > 12)
    throw invalid();
  const used = new Set<string>();
  const commands = body.commands.map((raw) => {
    if (!raw || typeof raw !== 'object') throw invalid();
    const name = text(raw.name, 24);
    if (!/^[a-z][a-z0-9_]{0,23}$/.test(name) || used.has(name)) throw invalid();
    used.add(name);
    const service = raw.service === true;
    const reply = service ? '' : text(raw.reply, 650);
    return { name, reply, service };
  });
  if (commands.some((cmd) => cmd.service)) {
    await serviceAdmin(env, user);
    if (!env.CHAPAR_BOT_SERVICE) throw new InputError('این قابلیت روی سرور فعال نیست.', 409);
  }
  return {
    name: text(body.name, 48),
    description: text(body.description ?? '', 180, true),
    visibility: body.visibility,
    commands: JSON.stringify(commands),
  };
}
async function boundService(env: Env, row: Bot, command: string, input: string) {
  await serviceAdmin(env, row.owner);
  if (!env.CHAPAR_BOT_SERVICE) throw new InputError('این قابلیت روی سرور فعال نیست.', 409);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    // Fixed service binding; no URL input, identity, chat context, credentials or forwarded headers.
    const result = await env.CHAPAR_BOT_SERVICE.fetch('https://chapar-bot.internal/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 1, bot: row.handle, command, input }),
      signal: controller.signal,
      redirect: 'manual',
    });
    if (!result.ok || !result.body) throw invalid();
    const envelope = new Request('https://chapar-bot.internal/result', {
      method: 'POST',
      body: result.body,
    });
    return text((await inputJson(envelope, 12000)).text, 2000);
  } catch {
    throw new InputError('سرویس ربات پاسخ نداد.', 502);
  } finally {
    clearTimeout(timer);
  }
}
const find = `SELECT b.*,u.username AS author FROM chapar_bots b JOIN users u ON u.id=b.owner`;
export async function botApi(req: Request, env: Env, user: string) {
  const path = new URL(req.url).pathname;
  const route = /^\/api\/v1\/bots(?:\/([a-z][a-z0-9_]{2,31})(\/invoke)?)?$/.exec(path);
  if (!route) throw missing();
  const [, handle, invoke] = route,
    db = env.DB;
  if (!(await allowRequest(env, 'bot-api', user, 90, 60000)))
    throw new InputError('کمی بعد دوباره تلاش کنید.', 429);
  if (!handle && req.method === 'GET') {
    const rows = await db
      .prepare(`${find} WHERE b.owner=? ORDER BY b.updated DESC LIMIT 8`)
      .bind(user)
      .all<Bot>();
    const extension =
      !!env.CHAPAR_BOT_SERVICE &&
      !!(await db.prepare('SELECT 1 FROM service_admins WHERE slot=1 AND user_id=?').bind(user).first());
    return jsonResponse({ version: 1, extension, bots: rows.results.map((row) => present(row, user)) });
  }
  if (!handle && req.method === 'POST') {
    const body = await inputJson(req, 35000),
      slug = text(body.handle, 32);
    if (!/^[a-z][a-z0-9_]{2,31}$/.test(slug)) throw invalid();
    const bot = await manifest(env, user, body);
    const add = await db
      .prepare(
        `INSERT OR IGNORE INTO chapar_bots(handle,owner,name,description,visibility,commands,revision,updated)
      SELECT ?,?,?,?,?,?,1,? WHERE (SELECT COUNT(*) FROM chapar_bots WHERE owner=?)<8`,
      )
      .bind(slug, user, bot.name, bot.description, bot.visibility, bot.commands, Date.now(), user)
      .run();
    if (!add.meta.changes) {
      const n = await db
        .prepare('SELECT COUNT(*) AS n FROM chapar_bots WHERE owner=?')
        .bind(user)
        .first<{ n: number }>();
      if ((n?.n || 0) >= 8) throw new InputError('برای هر حساب تا ۸ ربات مجاز است.', 409);
      throw new InputError('این شناسه قبلاً انتخاب شده است.', 409);
    }
    return jsonResponse({ handle: slug, revision: 1 }, 201);
  }
  if (!handle) throw missing();
  const row = await db
    .prepare(
      `${find} WHERE b.handle=? AND (b.owner=? OR (b.visibility='unlisted'
    AND NOT EXISTS(SELECT 1 FROM blocked_users z WHERE (z.blocker_id=b.owner AND z.blocked_id=?) OR (z.blocker_id=? AND z.blocked_id=b.owner))
    AND NOT EXISTS(SELECT 1 FROM service_user_state st WHERE st.user_id=b.owner AND st.disabled_at IS NOT NULL)))`,
    )
    .bind(handle, user, user, user)
    .first<Bot>();
  if (!row) throw missing();
  if (req.method === 'GET' && !invoke) return jsonResponse(present(row, user));
  if (req.method === 'POST' && invoke) {
    if (!(await allowRequest(env, 'bot-invoke', user, 30, 60000)))
      throw new InputError('کمی بعد دوباره تلاش کنید.', 429);
    const body = await inputJson(req, 3000);
    const cmd = parseCommands(row).find((c) => c.name === body.command);
    if (!cmd) throw missing();
    const input = text(body.input ?? '', 500, true);
    if (cmd.service && body.confirmService !== true)
      throw new InputError('اجرای افزونه نیازمند تأیید است.', 400);
    const time = new Date();
    const values: Record<string, string> = {
      input,
      date: time.toISOString().slice(0, 10),
      time: time.toISOString().slice(11, 16),
    };
    const reply = cmd.service
      ? await boundService(env, row, cmd.name, input)
      : cmd.reply.replace(/\{\{(input|date|time)\}\}/g, (_, key) => values[key]).slice(0, 2000);
    return jsonResponse({ bot: handle, command: cmd.name, text: reply, revision: row.revision });
  }
  if (invoke || user !== row.owner) throw missing();
  if (req.method === 'PUT') {
    const body = await inputJson(req, 35000);
    if (body.revision !== row.revision) throw conflict();
    const bot = await manifest(env, user, body);
    const update = await db
      .prepare(
        'UPDATE chapar_bots SET name=?,description=?,visibility=?,commands=?,updated=?,revision=revision+1 WHERE handle=? AND owner=? AND revision=?',
      )
      .bind(
        bot.name,
        bot.description,
        bot.visibility,
        bot.commands,
        Date.now(),
        handle,
        user,
        row.revision,
      )
      .run();
    if (!update.meta.changes) throw conflict();
    return jsonResponse({ handle, revision: row.revision + 1 });
  }
  if (req.method === 'DELETE') {
    const del = await db
      .prepare('DELETE FROM chapar_bots WHERE handle=? AND owner=? AND revision=?')
      .bind(handle, user, row.revision)
      .run();
    if (!del.meta.changes) throw conflict();
    return jsonResponse({ ok: true });
  }
  throw missing();
}
