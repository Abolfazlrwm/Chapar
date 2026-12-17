/*! Chapar accounts · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Several accounts on one device. The open account uses its normal session; the others only ask,
// in one request for all of them, how many unread messages they have. An unchanged list answers
// "same" from one indexed query, so polling stays cheap.
import type { Env } from './types.js';
import { HEAD_SQL, UNREAD_TOTAL_SQL, listValidator } from './chat-list.js';
import { InputError, inputJson, jsonResponse } from './http.js';
import { requestIdentity } from './sessions.js';

const MAX_ACCOUNTS = 6;

/** POST /api/chapar/unread  { accounts: [{ token, tag }] } → { results: [...] } */
export async function unreadSummary(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== '/api/chapar/unread') return null;
  if (request.method !== 'POST') throw new InputError('روش درخواست معتبر نیست.', 405);
  const body = await inputJson(request, 24_000);
  const accounts = Array.isArray(body.accounts) ? body.accounts.slice(0, MAX_ACCOUNTS) : [];
  const results = [];
  for (const entry of accounts) {
    const token = typeof entry?.token === 'string' ? entry.token.slice(0, 4096) : '';
    const tag = typeof entry?.tag === 'string' ? entry.tag.slice(0, 200) : '';
    results.push(await summary(env, token, tag));
  }
  return jsonResponse({ results });
}

async function summary(env: Env, token: string, previous: string) {
  if (!token) return { status: 'expired' };
  // The same checks as any request of that account: signature, session, password version.
  const auth = await requestIdentity(
    new Request('https://chapar.invalid/', { headers: { Authorization: 'Bearer ' + token } }),
    env,
  );
  if (!auth) return { status: 'expired' };
  const head = await env.DB.prepare(HEAD_SQL).bind(auth.userId).all<Record<string, unknown>>();
  const tag = await listValidator(head.results, auth.userId);
  if (previous && previous === tag) return { status: 'same', userId: auth.userId, tag };
  const row = await env.DB.prepare(UNREAD_TOTAL_SQL).bind(auth.userId).first<{ total: number; chats: number }>();
  return {
    status: 'ok',
    userId: auth.userId,
    tag,
    total: Number(row?.total || 0),
    chats: Number(row?.chats || 0),
  };
}
