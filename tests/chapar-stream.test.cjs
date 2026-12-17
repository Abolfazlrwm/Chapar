/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15 progressive playback: signed, short-lived, one-file addresses with byte ranges.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const SECRET = 'stream-test-secret-'.padEnd(64, 'x');
let demo, audioId, textId;
const audio = Buffer.alloc(700000);
for (let i = 0; i < audio.length; i++) audio[i] = (i * 13) % 256;
const b64 = (buffer) => Buffer.from(buffer).toString('base64url');
async function upload(account, name, mime, body) {
  const url = new URL('/api/chats/design-team/media', demo.origin);
  url.search = new URLSearchParams({ kind: 'file', mime, name, clientMsgId: 'stream-' + name.replace(/\W/g, '') });
  const response = await demo.mf.dispatchFetch(url.href, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + account.token },
    body,
  });
  const data = await response.json();
  assert.equal(response.status, 201, JSON.stringify(data));
  return data.message.id;
}
const ticket = (account, id) =>
  demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/media/${id}/stream`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + account.token },
  });
const get = (path, headers = {}, method = 'GET') => demo.mf.dispatchFetch(demo.origin + path, { method, headers });
before(async () => {
  demo = await (await import('./browser/fixture.mjs')).createNavigationFixture({ bindings: { JWT_SECRET: SECRET } });
  audioId = await upload(demo.owner, 'song.wav', 'audio/wav', audio);
  textId = await upload(demo.owner, 'notes.txt', 'text/plain', Buffer.from('not media'));
});
after(async () => demo?.close());

test('a member gets a playback address; ranges come back exactly, inline and private', async () => {
  const response = await ticket(demo.peer, audioId);
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.match(data.url, /^\/api\/stream\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.ok(data.expires > Date.now() + 25 * 60_000 && data.expires < Date.now() + 36 * 60_000);
  assert.equal(data.url.includes(demo.peer.token), false, 'no session token in the address');
  const part = await get(data.url, { Range: 'bytes=1000-1999' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), `bytes 1000-1999/${audio.length}`);
  assert.equal(part.headers.get('Content-Type'), 'audio/wav');
  assert.equal(part.headers.get('Content-Disposition'), 'inline');
  assert.match(part.headers.get('Content-Security-Policy'), /sandbox/);
  assert.match(part.headers.get('Cache-Control'), /^private, max-age=\d+$/);
  assert.equal(part.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), audio.subarray(1000, 2000));
  const tail = await get(data.url, { Range: `bytes=${audio.length - 10}-` });
  assert.equal(tail.status, 206);
  assert.deepEqual(Buffer.from(await tail.arrayBuffer()), audio.subarray(audio.length - 10));
  const whole = await get(data.url);
  assert.equal(whole.status, 200);
  assert.equal(Number(whole.headers.get('Content-Length')), audio.length);
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), audio);
  const head = await get(data.url, {}, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(Number(head.headers.get('Content-Length')), audio.length);
  const again = await (await ticket(demo.peer, audioId)).json();
  assert.equal(again.url, data.url, 'repeated plays reuse one address and its cache');
});

test('outsiders, forged or expired addresses and non-media files are refused', async () => {
  const registered = await demo.mf.dispatchFetch(demo.origin + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'outsider', displayName: 'Outsider', password: 'fixture-only-pass123' }),
  });
  const outsider = await registered.json();
  assert.equal((await ticket(outsider, audioId)).status, 403, 'not a member of the chat');
  const { url } = await (await ticket(demo.peer, audioId)).json();
  const [payload, signature] = url.slice('/api/stream/'.length).split('.');
  const forged = JSON.parse(Buffer.from(payload, 'base64url').toString());
  forged.c = 'fixture-chat-0';
  assert.equal((await get(`/api/stream/${b64(JSON.stringify(forged))}.${signature}`)).status, 403, 'payload changed');
  assert.equal((await get(`/api/stream/${payload}.${'A'.repeat(43)}`)).status, 403, 'signature changed');
  const expired = { ...JSON.parse(Buffer.from(payload, 'base64url').toString()), e: Date.now() - 1000 };
  const body = b64(JSON.stringify(expired));
  const sign = createHmac('sha256', 'chapar-stream-v1:' + SECRET).update(body).digest('base64url');
  assert.equal((await get(`/api/stream/${body}.${sign}`)).status, 410, 'expired address');
  const text = await (await ticket(demo.peer, textId)).json();
  const refused = await get(text.url);
  assert.equal(refused.status, 415, 'only audio and video play inline');
});

test('a closed session or a deleted message stops playback at once', async () => {
  const login = await demo.mf.dispatchFetch(demo.origin + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'sara', password: 'fixture-only-pass123' }),
  });
  const session = await login.json();
  const { url } = await (await ticket(session, audioId)).json();
  assert.equal((await get(url, { Range: 'bytes=0-9' })).status, 206);
  await demo.mf.dispatchFetch(demo.origin + '/api/auth/logout', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal((await get(url, { Range: 'bytes=0-9' })).status, 401, 'revoked session');
  const live = await (await ticket(demo.peer, audioId)).json();
  const removed = await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/messages/${audioId}/delete`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + demo.owner.token, 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.ok(removed.ok, 'delete: ' + removed.status);
  assert.equal((await get(live.url, { Range: 'bytes=0-9' })).status, 404, 'deleted message');
});
