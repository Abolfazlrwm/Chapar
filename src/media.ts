/*! Copyright (c) 2026 DarkPoesidon. Abraneh: https://github.com/DarkPoesidon/Abraneh. PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { PART_BYTES } from './transfers.js';
import { Env } from './types.js';
import { chatAccess, isBlocked, manager, validId } from './access.js';
import { corsResponse, InputError, inputJson, jsonResponse } from './http.js';
import { allowRequest } from './limits.js';

const MiB = 1024 * 1024;
// Roughly the recorder's bitrate for the longest allowed message, with headroom for browsers that ignore it.
const KINDS: Record<string, { maxBytes: number; maxMs: number; text: string; types: string[] }> = {
  voice: {
    maxBytes: 4 * MiB,
    maxMs: 5 * 60_000,
    text: '🎤 پیام صوتی',
    types: ['audio/webm', 'audio/ogg', 'audio/mp4'],
  },
  video: {
    maxBytes: 16 * MiB,
    maxMs: 60_000,
    text: '🎥 پیام تصویری',
    types: ['video/webm', 'video/mp4'],
  },
  image: {
    maxBytes: 16 * MiB,
    maxMs: 0,
    text: '🖼 ',
    types: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  },
  // Downloads are served as attachments with nosniff, so any type is safe to accept here.
  file: { maxBytes: 32 * MiB, maxMs: 0, text: '📎 ', types: [] },
};
// Bidirectional controls could make `exe.txt` display as `txt.exe`.
const fileName = (value: string) =>
  value
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]/g, '')
    .trim()
    .slice(-120);

function matchesContainer(mime: string, bytes: Uint8Array) {
  const start = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  if (mime === 'image/png') return start(0x89, 0x50, 0x4e, 0x47);
  if (mime === 'image/jpeg') return start(0xff, 0xd8, 0xff);
  if (mime === 'image/gif') return start(0x47, 0x49, 0x46, 0x38);
  if (mime === 'image/webp')
    return start(0x52, 0x49, 0x46, 0x46) && new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP';
  if (mime.endsWith('/webm')) return start(0x1a, 0x45, 0xdf, 0xa3);
  if (mime.endsWith('/ogg')) return start(0x4f, 0x67, 0x67, 0x53);
  return new TextDecoder().decode(bytes.subarray(4, 8)) === 'ftyp';
}

async function readBody(request: Request, maximum: number) {
  if (Number(request.headers.get('Content-Length') || 0) > maximum)
    throw new InputError('حجم پیام بیش از حد مجاز است.', 413);
  const reader = request.body?.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  if (!reader) throw new InputError('محتوای پیام خالی است.');
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maximum) {
      await reader.cancel();
      throw new InputError('حجم پیام بیش از حد مجاز است.', 413);
    }
    parts.push(chunk.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

export async function handleMedia(
  request: Request,
  env: Env,
  auth: { userId: string; sid: string; displayName: string },
) {
  const url = new URL(request.url);
  const albumRoute = url.pathname.match(/^\/api\/chats\/([a-zA-Z0-9_-]+)\/albums\/(alb_[a-zA-Z0-9_-]{6,48})$/);
  if (albumRoute) return commitAlbum(request, env, auth, albumRoute[1], albumRoute[2]);
  const transfer = url.pathname.match(
    /^\/api\/chats\/([a-zA-Z0-9_-]+)\/transfers\/([a-zA-Z0-9_-]{1,100})$/,
  );
  const match =
    transfer || url.pathname.match(/^\/api\/chats\/([a-zA-Z0-9_-]+)\/media(?:\/([a-zA-Z0-9_-]+))?$/);
  if (!match) return null;
  const chatId = match[1],
    messageId = transfer ? '' : match[2];
  const access = await chatAccess(env, chatId, auth.userId);
  if (!access) throw new InputError('دسترسی به این گفتگو ممکن نیست.', 403);
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(chatId));

  if ((request.method === 'GET' || request.method === 'HEAD') && messageId) {
    const range = request.headers.get('Range');
    const stored = await room.fetch('https://room/media?id=' + encodeURIComponent(messageId), {
      method: request.method,
      headers: range === null ? {} : { Range: range },
    });
    if (!stored.ok && stored.status !== 416)
      throw new InputError('این پیام دیگر در دسترس نیست.', stored.status === 503 ? 503 : 404);
    const headers = new Headers({
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
    });
    for (const name of ['Content-Type', 'Content-Range', 'Content-Length', 'Accept-Ranges']) {
      const value = stored.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    return corsResponse(stored.body, stored.status, headers);
  }
  if (transfer && (request.method === 'GET' || request.method === 'DELETE')) {
    const target = new URL('https://room/transfer');
    target.search = new URLSearchParams({
      chatId,
      userId: auth.userId,
      clientMsgId: transfer[2],
    }).toString();
    const status = await room.fetch(target.toString(), { method: request.method });
    return jsonResponse(await status.json(), status.status);
  }
  if (request.method !== 'POST' || messageId) throw new InputError('روش درخواست معتبر نیست.', 405);

  if (await isBlocked(env, chatId, auth.userId))
    throw new InputError('این گفتگوی خصوصی مسدود است.', 403);
  if (access.isChannel && !manager(access.role))
    throw new InputError('در کانال فقط مدیران می‌توانند پست بگذارند.', 403);
  const kind = KINDS[url.searchParams.get('kind') || ''],
    mime = String(url.searchParams.get('mime') || '')
      .split(';')[0]
      .toLowerCase();
  const durationMs = Number(url.searchParams.get('durationMs')),
    clientMsgId = transfer?.[2] || url.searchParams.get('clientMsgId') || '',
    replyToId = url.searchParams.get('replyToId') || '';
  const generic = kind === KINDS.file;
  if (
    !Object.hasOwn(KINDS, url.searchParams.get('kind') || '') ||
    (generic ? !/^[a-z]+\/[a-z0-9.+-]{1,100}$/.test(mime) : !kind.types.includes(mime))
  )
    throw new InputError('قالب این پیام پشتیبانی نمی‌شود.', 415);
  const label = kind.maxMs ? '' : fileName(url.searchParams.get('name') || '');
  if (!kind.maxMs && !label) throw new InputError('نام فایل معتبر نیست.');
  if (
    !Number.isInteger(durationMs) ||
    durationMs < 0 ||
    durationMs > (kind.maxMs ? kind.maxMs + 5000 : 0)
  )
    throw new InputError('مدت این پیام بیش از حد مجاز است.');
  if (clientMsgId && !/^[a-zA-Z0-9_-]{1,100}$/.test(clientMsgId))
    throw new InputError('شناسهٔ پیام معتبر نیست.');
  if (replyToId && !validId(replyToId)) throw new InputError('پیام مورد پاسخ معتبر نیست.');
  const offset = Number(url.searchParams.get('offset'));
  const size = Number(url.searchParams.get('size'));
  // Album items (photos and videos) wait staged on the server until the album is committed.
  const album = transfer ? albumItem(url.searchParams, clientMsgId, url.searchParams.get('kind') || '', mime) : '';
  if (transfer) {
    if (
      !Number.isSafeInteger(size) ||
      size < 1 ||
      (size <= PART_BYTES && !album) ||
      size > kind.maxBytes ||
      !url.searchParams.has('offset') ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= size ||
      offset % PART_BYTES
    ) {
      throw new InputError('بخش فایل معتبر نیست.', size > kind.maxBytes ? 413 : 400);
    }
  }
  if ((!transfer || offset === 0) && !(await allowRequest(env, 'media', auth.userId, 60, 3600_000)))
    throw new InputError(
      'تعداد فایل‌ها و پیام‌های صوتی و تصویری زیاد است؛ کمی بعد دوباره تلاش کنید.',
      429,
    );
  const expected = transfer ? Math.min(PART_BYTES, size - offset) : kind.maxBytes;
  const bytes = await readBody(request, expected);
  if (transfer) {
    if (bytes.byteLength !== expected) throw new InputError('بخش فایل معتبر نیست.');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (url.searchParams.get('sha256') !== hex)
      throw new InputError('بررسی صحت بخش فایل ناموفق بود.', 422);
  }
  if (
    (!transfer || !offset) &&
    (bytes.byteLength < (generic ? 1 : 16) || (!generic && !matchesContainer(mime, bytes)))
  )
    throw new InputError('فایل این پیام معتبر نیست.');

  const target = new URL(transfer ? 'https://room/transfer' : 'https://room/media-upload');
  if (transfer) {
    target.searchParams.set('offset', String(offset));
    target.searchParams.set('size', String(size));
    if (album) target.searchParams.set('album', album);
  }
  for (const [name, value] of Object.entries({
    chatId,
    userId: auth.userId,
    displayName: auth.displayName,
    kind: url.searchParams.get('kind')!,
    mime,
    durationMs: String(durationMs),
    clientMsgId,
    replyToId,
    text: kind.text + label,
  }))
    target.searchParams.set(name, value);
  const stored = await room.fetch(target.toString(), { method: 'POST', body: bytes });
  return jsonResponse(await stored.json(), stored.status);
}

const ALBUM_ID = /^alb_[a-zA-Z0-9_-]{6,48}$/;
const PREVIEW = /^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;
/** Validates the album part of a staged upload; returns the album id, or '' for a single file. */
function albumItem(query: URLSearchParams, clientMsgId: string, kind: string, mime: string) {
  const album = query.get('album') || '';
  if (!album) return '';
  const index = Number(query.get('albumIndex'));
  if (!ALBUM_ID.test(album) || !Number.isInteger(index) || index < 0 || index > 9 || clientMsgId !== `${album}_${index}`)
    throw new InputError('آلبوم معتبر نیست.');
  if (!(kind === 'image' || (kind === 'file' && /^video\//.test(mime))))
    throw new InputError('آلبوم فقط عکس و ویدئو می‌پذیرد.', 415);
  return album;
}

/** POST /api/chats/:chat/albums/:album — every staged item, and the caption, become messages at once. */
async function commitAlbum(
  request: Request,
  env: Env,
  auth: { userId: string; sid: string; displayName: string },
  chatId: string,
  albumId: string,
) {
  if (request.method !== 'POST') throw new InputError('روش درخواست معتبر نیست.', 405);
  const access = await chatAccess(env, chatId, auth.userId);
  if (!access) throw new InputError('دسترسی به این گفتگو ممکن نیست.', 403);
  if (await isBlocked(env, chatId, auth.userId)) throw new InputError('این گفتگوی خصوصی مسدود است.', 403);
  if (access.isChannel && !manager(access.role))
    throw new InputError('در کانال فقط مدیران می‌توانند پست بگذارند.', 403);
  const body = await inputJson(request, 64_000);
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length < 1 || items.length > 10) throw new InputError('آلبوم باید یک تا ده عکس یا ویدئو داشته باشد.');
  const clean = items.map((item: any, index: number) => {
    const width = Number(item?.w) || 0,
      height = Number(item?.h) || 0,
      duration = Number(item?.d) || 0;
    const preview = typeof item?.p === 'string' && item.p.length <= 4000 && PREVIEW.test(item.p) ? item.p : '';
    const slot = typeof item?.client === 'string' && item.client.startsWith(albumId + '_') ? Number(item.client.slice(albumId.length + 1)) : NaN;
    if (
      !/^\d$/.test(String(item?.client).slice(albumId.length + 1)) ||
      !Number.isInteger(slot) ||
      (index > 0 && slot <= Number(String(items[index - 1]?.client).slice(albumId.length + 1))) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 0 ||
      height < 0 ||
      width > 20000 ||
      height > 20000 ||
      !Number.isInteger(duration) ||
      duration < 0 ||
      duration > 86_400_000
    )
      throw new InputError('آلبوم معتبر نیست.');
    return { client: item.client, w: width, h: height, d: duration, p: preview };
  });
  const caption = typeof body.caption === 'string' ? body.caption.trim() : '';
  if (caption.length > 4000) throw new InputError('توضیح آلبوم حداکثر ۴٬۰۰۰ نویسه است.');
  const replyToId = typeof body.replyToId === 'string' && body.replyToId ? body.replyToId : '';
  if (replyToId && !validId(replyToId)) throw new InputError('پیام مورد پاسخ معتبر نیست.');
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(chatId));
  const stored = await room.fetch('https://room/album-commit', {
    method: 'POST',
    body: JSON.stringify({
      chatId,
      userId: auth.userId,
      displayName: auth.displayName,
      albumId,
      items: clean,
      caption,
      replyToId,
    }),
  });
  return jsonResponse(await stored.json(), stored.status);
}
