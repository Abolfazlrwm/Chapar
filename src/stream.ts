/*! Chapar progressive playback · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Audio and video elements fetch their own byte ranges and cannot send an Authorization
// header. A person who may read a chat gets a short-lived address for one file instead:
// it names one chat, one message and one session, carries no token, and expires on its own.
import type { Env } from './types.js';
import { chatAccess } from './access.js';
import { errorResponse, InputError, jsonResponse } from './http.js';
import { allowRequest } from './limits.js';

const LIFETIME_MS = 30 * 60_000;
const STEP_MS = 5 * 60_000;
const PLAYABLE = /^(audio|video)\/[a-z0-9.+-]{1,60}$/;
const encoder = new TextEncoder();

const base64url = (bytes: Uint8Array) => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64url = (text: string) => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
};
const signingKey = (env: Env) =>
  crypto.subtle.importKey(
    'raw',
    encoder.encode('chapar-stream-v1:' + env.JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );

type Ticket = { c: string; m: string; u: string; s: string; e: number };

/** POST /api/chats/:chat/media/:message/stream → { url, expires }. */
export async function handleStreamTicket(
  request: Request,
  env: Env,
  auth: { userId: string; sid: string },
): Promise<Response | null> {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/chats\/([a-zA-Z0-9_-]{1,100})\/media\/([a-zA-Z0-9_-]{1,100})\/stream$/);
  if (!match) return null;
  if (request.method !== 'POST') throw new InputError('روش درخواست معتبر نیست.', 405);
  const [, chatId, messageId] = match;
  if (!(await chatAccess(env, chatId, auth.userId))) throw new InputError('دسترسی به این گفتگو ممکن نیست.', 403);
  if (!(await allowRequest(env, 'stream', auth.userId, 600, 3600_000)))
    throw new InputError('درخواست پخش زیاد است؛ کمی بعد دوباره تلاش کنید.', 429);
  // Rounded expiry: repeated plays within a few minutes reuse one address and its HTTP cache.
  const expires = Math.ceil((Date.now() + LIFETIME_MS) / STEP_MS) * STEP_MS;
  const ticket: Ticket = { c: chatId, m: messageId, u: auth.userId, s: auth.sid, e: expires };
  const body = base64url(encoder.encode(JSON.stringify(ticket)));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env), encoder.encode(body)));
  return jsonResponse({ url: `/api/stream/${body}.${base64url(signature)}`, expires });
}

async function readTicket(env: Env, body: string, signature: string): Promise<Ticket | null> {
  let valid = false;
  try {
    valid = await crypto.subtle.verify('HMAC', await signingKey(env), fromBase64url(signature), encoder.encode(body));
  } catch {
    return null;
  }
  if (!valid) return null;
  try {
    const ticket = JSON.parse(new TextDecoder().decode(fromBase64url(body))) as Ticket;
    if (!ticket || typeof ticket.c !== 'string' || typeof ticket.m !== 'string' || !Number.isSafeInteger(ticket.e))
      return null;
    return ticket;
  } catch {
    return null;
  }
}

/** GET|HEAD /api/stream/:ticket — byte ranges of one audio or video file. */
export async function streamMedia(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/stream\/([A-Za-z0-9_-]{16,800})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return errorResponse('روش درخواست معتبر نیست.', 405);
  const ticket = await readTicket(env, match[1], match[2]);
  if (!ticket) return errorResponse('نشانی پخش معتبر نیست.', 403);
  const left = ticket.e - Date.now();
  if (left <= 0) return errorResponse('نشانی پخش منقضی شده است.', 410);
  // A revoked session stops new ranges at once, not only when the address expires.
  const session = await env.DB.prepare(
    'SELECT 1 FROM user_sessions WHERE id=? AND user_id=? AND revoked_at IS NULL AND expires_at>?',
  )
    .bind(ticket.s, ticket.u, Date.now())
    .first();
  if (!session) return errorResponse('نشست پایان یافته است.', 401);
  const range = request.headers.get('Range');
  const room = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(ticket.c));
  const stored = await room.fetch('https://room/media?id=' + encodeURIComponent(ticket.m), {
    method: request.method,
    headers: range === null ? {} : { Range: range },
  });
  if (!stored.ok && stored.status !== 416) {
    await stored.body?.cancel();
    return errorResponse('این پیام دیگر در دسترس نیست.', stored.status === 503 ? 503 : 404);
  }
  const type = (stored.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (stored.status !== 416 && !PLAYABLE.test(type)) {
    await stored.body?.cancel();
    return errorResponse('این فایل قابل پخش نیست.', 415);
  }
  const headers = new Headers({
    'Cache-Control': `private, max-age=${Math.max(0, Math.floor(left / 1000))}`,
    'Content-Disposition': 'inline',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
  for (const name of ['Content-Type', 'Content-Range', 'Content-Length', 'Accept-Ranges']) {
    const value = stored.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return new Response(stored.body, { status: stored.status, headers });
}

