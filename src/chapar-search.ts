/*! Chapar search · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import type { Env, Message } from './types.js';
import { normalizePersian, validId } from './access.js';
import { jsonResponse, InputError } from './http.js';

type Hit = Pick<Message, 'id' | 'chatId' | 'createdAt' | 'text' | 'senderName' | 'senderId'> & {
  kind?: string;
};
const pageSize = 20;
const supported = new Set([
  'text',
  'photo',
  'gif',
  'video',
  'voice',
  'audio',
  'file',
  'link',
  'poll',
  'sticker',
]);
const invalid = () => new InputError('فیلتر جستجو معتبر نیست.');
function boundary(value: string | null) {
  if (value === null) return null;
  const n = Number(value);
  if (!/^\d{1,16}$/.test(value) || !Number.isSafeInteger(n) || n > 8640000000000000) throw invalid();
  return n;
}
function mediaType(message: Message | undefined, text: string) {
  const m = message?.media;
  if (!m) {
    if (message?.poll) return 'poll';
    if (/^:cp-sticker-[a-z]{2,8}:$/.test(text.trim())) return 'sticker';
    if (/https?:\/\/|www\./i.test(text)) return 'link';
    return 'text';
  }
  const name = text.replace(/^(📎|🖼) /, '');
  if (m.kind === 'image' && /^chapar-(sticker|emoji)\.(webp|png)$/.test(name)) return 'sticker';
  if (m.mime === 'image/gif') return 'gif';
  if (m.kind === 'image' || /^image\/(png|jpeg|webp)$/.test(m.mime)) return 'photo';
  if (m.kind === 'voice') return 'voice';
  if (m.kind === 'video' || m.mime.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(name))
    return 'video';
  if (m.mime.startsWith('audio/') || /\.(mp3|wav|m4a|opus|ogg|flac|aac)$/i.test(name)) return 'audio';
  return 'file';
}

export async function searchChats(env: Env, url: URL, userId: string): Promise<Response> {
  const p = url.searchParams;
  const term = normalizePersian(p.get('q') || '').trim();
  const length = [...term].length;
  const kind = p.get('kind') || '';
  const chat = p.get('chat') || '';
  const sender = normalizePersian(p.get('sender') || '').trim();
  const from = boundary(p.get('from')),
    until = boundary(p.get('until'));
  const mine = p.get('mine') === '1';
  if (
    (chat && !validId(chat)) ||
    (kind && !supported.has(kind)) ||
    (p.has('mine') && !mine) ||
    (mine && sender) ||
    (until !== null && from !== null && from >= until) ||
    /[\u0000-\u001f]/.test(sender) ||
    sender.length > 100 ||
    sender === '@'
  )
    throw invalid();
  const filtered = !!(kind || chat || mine || sender || from !== null || until !== null);
  if ((length < 2 && (length > 0 || !filtered)) || length > 100 || /[\u0000-\u001f]/.test(term)) {
    throw new InputError('عبارت جستجو باید بین ۲ تا ۱۰۰ نویسه باشد.');
  }
  const cursor = p.get('before');
  const [time, id, extra] = cursor?.split(':') || [];
  if (
    cursor !== null &&
    (!validId(id) ||
      !/^\d+$/.test(time) ||
      !Number.isSafeInteger(Number(time)) ||
      Number(time) < 1 ||
      extra !== undefined)
  ) {
    throw new InputError('نشانگر جستجو معتبر نیست.');
  }
  const args: (string | number)[] = [userId];
  const filters = [
    `COALESCE(d.deleted_at,0)=0`,
    `NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.message_id=m.id AND h.user_id=cm.user_id)`,
    `NOT EXISTS (SELECT 1 FROM chat_moderation c WHERE c.chat_id=m.chat_id)`,
  ];
  function where(sql: string, ...values: (string | number)[]) {
    filters.push(sql);
    args.push(...values);
  }
  // No FTS scan when only filtering. Trigrams match literal substrings, even
  // in the middle of a word. Two-character strings use the normalized copy.
  const indexed = length >= 3;
  const source = !length
    ? 'messages m'
    : `${indexed ? 'chapar_fts JOIN message_search s ON s.message_id=chapar_fts.message_id AND s.rowid=chapar_fts.rowid' : 'message_search s'}
      JOIN messages m ON m.id=s.message_id AND m.chat_id=s.chat_id`;
  if (indexed) where('chapar_fts MATCH ?', '"' + term.replaceAll('"', '""') + '"');
  if (length) where('instr(s.normalized,?)>0', term);
  if (chat) where('m.chat_id=?', chat);
  if (mine) where('m.sender_id=?', userId);
  if (sender.startsWith('@')) where('lower(u.username)=?', sender.slice(1));
  else if (sender) {
    let normalized = `lower(u.display_name)`;
    // Same Arabic / Persian forms as normalizePersian, using SQLite code points.
    for (const [source, target] of [
      [0x64a, 0x6cc],
      [0x649, 0x6cc],
      [0x643, 0x6a9],
    ]) {
      normalized = `replace(${normalized},char(${source}),char(${target}))`;
    }
    for (const code of [8204, 8205, 1611, 1612, 1613, 1614, 1615, 1616, 1617, 1618, 1648])
      normalized = `replace(${normalized},char(${code}),'')`;
    where(`(instr(${normalized},?)>0 OR instr(lower(u.username),?)>0)`, sender, sender);
  }
  if (from !== null) where('m.created_at>=?', from);
  if (until !== null) where('m.created_at<?', until);
  if (cursor) where('(m.created_at,m.id)<(?,?)', Number(time), id);
  // Cheap candidate pruning only. An emoji in ordinary text is not a media type.
  if (['photo', 'gif', 'video', 'voice', 'audio', 'file'].includes(kind))
    where(`substr(m.text,1,1) IN ('📎','🖼','🎥','🎤')`);
  if (kind === 'poll') where(`substr(m.text,1,1)='📊'`);
  if (kind === 'sticker') where(`(m.text LIKE ':cp-sticker-%' OR m.text LIKE '🖼 chapar-%')`);
  if (kind === 'link')
    where(`(m.text LIKE '%http://%' OR m.text LIKE '%https://%' OR m.text LIKE '%www.%')`);
  const query = `SELECT m.id,m.chat_id AS chatId,m.created_at AS createdAt,m.text,u.display_name AS senderName,m.sender_id AS senderId
    FROM ${source} JOIN chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id=?
    JOIN users u ON u.id=m.sender_id LEFT JOIN message_details d ON d.message_id=m.id
    WHERE ${filters.join(' AND ')} ORDER BY m.created_at DESC,m.id DESC LIMIT ?`;
  const { results } = await env.DB.prepare(query)
    .bind(...args, pageSize + 1)
    .all<Hit>();
  const page = results.slice(0, pageSize);
  const groups = new Map<string, Hit[]>();
  for (const hit of page) {
    if (!groups.has(hit.chatId)) groups.set(hit.chatId, []);
    groups.get(hit.chatId)!.push(hit);
  }
  const visible = new Set<string>();
  const rooms = [...groups.entries()];
  for (let i = 0; i < rooms.length; i += 4) {
    await Promise.all(
      rooms.slice(i, i + 4).map(async ([chatId, hits]) => {
        const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(chatId));
        const snapshot = await room.fetch('https://internal/message-snapshot', {
          method: 'POST',
          body: JSON.stringify({ chatId, ids: hits.map((hit) => hit.id) }),
        });
        if (!snapshot.ok) throw new InputError('جستجوی پیام‌ها کامل نشد. دوباره تلاش کنید.', 503);
        const canonical = await snapshot.json<Message[]>();
        const byId = new Map(canonical.map((message) => [message.id, message]));
        for (const hit of hits) {
          const message = byId.get(hit.id);
          if (message?.deletedAt || (message?.expiresAt && message.expiresAt <= Date.now())) continue;
          hit.text = message?.text ?? hit.text;
          hit.kind = mediaType(message, hit.text);
          if ((!kind || kind === hit.kind) && (!term || normalizePersian(hit.text).includes(term)))
            visible.add(hit.id);
        }
      }),
    );
  }
  const last = page.at(-1);
  return jsonResponse({
    items: page.filter((hit) => visible.has(hit.id)),
    next: results.length > pageSize && last ? `${last.createdAt}:${last.id}` : null,
  });
}
