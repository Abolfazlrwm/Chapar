const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const { readFileSync } = require('node:fs');

let demo, owner, peer, db;
const opened = [];
before(async () => {
  demo = await (
    await import('./browser/fixture.mjs')
  ).createNavigationFixture({
    outboundService: async () => new Response('Local sandbox', { status: 503 }),
  });
  ({ owner, peer } = demo);
  db = await demo.mf.getD1Database('DB');
});
after(async () => {
  for (const ws of opened) {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }
  await demo?.close();
});
async function until(predicate, label, maximum = 160) {
  for (let attempt = 0; attempt < maximum; attempt++) {
    const found = predicate();
    if (found) return found;
    await wait(25);
  }
  assert.fail('No ' + label);
}
async function api(account, path, body, method = 'POST') {
  const response = await demo.mf.dispatchFetch(demo.origin + path, {
    method,
    headers: { Authorization: 'Bearer ' + account.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.ok(response.ok, path + ': ' + JSON.stringify(result).slice(0, 150));
  return result;
}
async function list(account, previous, status = 200) {
  const res = await demo.mf.dispatchFetch(demo.origin + '/api/chats', {
    headers: {
      Authorization: 'Bearer ' + account.token,
      ...(previous ? { 'If-None-Match': previous } : {}),
    },
  });
  assert.equal(res.status, status);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('vary'), 'Authorization');
  const tag = res.headers.get('etag');
  assert.match(tag, /^W\/"chapar-[a-f0-9]{64}"$/);
  if (status === 304) {
    assert.equal(await res.text(), '');
    assert.equal(tag, previous);
    return;
  }
  assert.notEqual(tag, previous);
  const chats = await res.json();
  return { tag, chats, group: chats.find((c) => c.id === 'design-team') };
}
async function connect(account, path = '/api/ws/sync') {
  const res = await demo.mf.dispatchFetch(demo.origin + path, {
    headers: {
      Upgrade: 'websocket',
      'Sec-WebSocket-Protocol': 'chapar.v1, chapar.token.' + account.token,
    },
  });
  assert.equal(res.status, 101);
  const socket = res.webSocket;
  opened.push(socket);
  const messages = [];
  const closed = [];
  socket.addEventListener('message', (e) =>
    messages.push(['ready', 'pong'].includes(e.data) ? e.data : JSON.parse(e.data)),
  );
  socket.addEventListener('close', (e) => closed.push(e.code));
  socket.accept();
  if (path === '/api/ws/sync') await until(() => messages.includes('ready'), 'web ready handshake');
  return { socket, messages, closed };
}

test('one private list validator follows read, preference, hide, edit and profile changes', async () => {
  const first = await list(owner);
  await list(owner, first.tag, 304);
  const other = await list(peer, first.tag);
  await list(peer, other.tag, 304);
  await api(owner, '/api/chats/design-team/preferences', { muted: true, pinned: true }, 'PATCH');
  const muted = await list(owner, first.tag);
  assert.equal(muted.group.muted, true);
  assert.equal(muted.group.pinned, true);
  await list(peer, other.tag, 304);
  await api(owner, '/api/chats/design-team/messages/design-message-0/hide', {});
  const hidden = await list(owner, muted.tag);
  assert.equal(hidden.group.unreadCount, first.group.unreadCount - 1);
  assert.equal(hidden.group.firstUnreadId, 'design-message-2');
  await list(owner, hidden.tag, 304);
  await api(owner, '/api/chats/design-team/receipts', { messageId: 'design-message-2', read: true });
  const read = await list(owner, hidden.tag);
  assert.equal(read.group.unreadCount, 0);
  await api(owner, '/api/chats/design-team/receipts', { messageId: 'design-message-2', read: true });
  await list(owner, read.tag, 304);
  await api(owner, '/api/chats/design-team/messages/design-message-3/edit', { text: 'بازبینی' });
  const edited = await list(owner, read.tag);
  assert.equal(edited.group.lastMessage.text, 'بازبینی');
  assert.equal(edited.group.updatedAt, read.group.updatedAt);
  await api(
    owner,
    '/api/profile',
    { displayName: 'نیلوفر جدید', about: '', theme: 'dark', fontSize: 'normal' },
    'PATCH',
  );
  const renamed = await list(owner, edited.tag);
  assert.equal(renamed.group.lastMessage.senderName, 'نیلوفر جدید');
  await list(owner, renamed.tag, 304);
});

test('100 is a lower bound, never truncates history, and ignores self, hidden and deleted rows', async () => {
  const uid = owner.user.id;
  await db.batch([
    db.prepare("INSERT INTO chats VALUES ('backlog','group','Backlog',1,400)"),
    db.prepare("INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES ('backlog',?,1)").bind(uid),
    db
      .prepare(
        `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 160)
      INSERT INTO messages SELECT 'bulk-' || n,'backlog',CASE WHEN n=1 THEN ? ELSE ? END,'item',n FROM seq`,
      )
      .bind(uid, peer.user.id),
    db.prepare("INSERT INTO message_hidden VALUES ('bulk-2','backlog',?)").bind(uid),
    db.prepare("INSERT INTO message_details(message_id,deleted_at) VALUES ('bulk-3',30)"),
  ]);
  const first = await list(owner);
  const row = first.chats.find((c) => c.id === 'backlog');
  assert.equal(row.unreadCount, 100);
  assert.equal(row.unreadCapped, true);
  assert.equal(row.firstUnreadId, 'bulk-4');
  assert.equal(row.lastMessage.id, 'bulk-160');
  await list(owner, first.tag, 304);
  await api(owner, '/api/chats/backlog/receipts', { messageId: 'bulk-61', read: true });
  const updated = (await list(owner, first.tag)).chats.find((c) => c.id === 'backlog');
  assert.equal(updated.unreadCount, 99);
  assert.ok(!updated.unreadCapped);
  assert.equal(updated.firstUnreadId, 'bulk-62');
  assert.equal(
    (await db.prepare("SELECT count(*) AS n FROM messages WHERE chat_id='backlog'").first()).n,
    160,
  );
});

test('web tabs coexist, do not enable native push, receive muted badge hints, and ignore unrelated rooms', async () => {
  const a = await connect(owner);
  const b = await connect(owner);
  const c = await connect(peer);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM push_subscriptions').first()).n, 0);
  const native = await connect(owner, '/api/ws/inbox');
  native.socket.send('ping');
  await until(() => native.messages.includes('pong'), 'native heartbeat');
  const before = await list(owner);
  const sender = await connect(peer, '/ws?chatId=design-team');
  sender.socket.send(
    JSON.stringify({
      action: 'send_message',
      chatId: 'design-team',
      text: 'صرفا داده نمونه',
      clientMsgId: 'sync-message',
    }),
  );
  for (const { messages } of [a, b]) {
    const hint = await until(() => messages.find((m) => m.kind === 'messages'), 'muted list wake-up');
    assert.deepEqual(hint, { kind: 'messages', room: 'design-team' });
  }
  const updated = await list(owner, before.tag);
  assert.equal(updated.group.lastMessage.text, 'صرفا داده نمونه');
  assert.equal(updated.group.muted, true);
  assert.equal(updated.group.unreadCount, 1);
  a.socket.send('ping');
  await until(() => a.messages.includes('pong'), 'first web tab heartbeat');
  const unrelated = await connect(owner, '/ws?chatId=fixture-chat-1');
  unrelated.socket.send(
    JSON.stringify({
      action: 'send_message',
      chatId: 'fixture-chat-1',
      text: 'تست',
      clientMsgId: 'other-room',
    }),
  );
  await until(() => b.messages.find((m) => m.room === 'fixture-chat-1'), 'sender second tab update');
  assert(!c.messages.some((m) => m.room === 'fixture-chat-1'));
  assert.deepEqual(native.closed, []);
  assert.deepEqual(a.closed, []);
  assert.deepEqual(b.closed, []);
});

test('call wake-up and cancellation outside an open room, including a newly created DM', async () => {
  const before = await list(peer);
  const recipient = await connect(peer);
  const dm = await api(owner, '/api/chats', { targetUserId: peer.user.id });
  await until(() => recipient.messages.find((m) => m.kind === 'list'), 'new DM');
  assert.ok((await list(peer, before.tag)).chats.some((chat) => chat.id === dm.id));
  const sender = await connect(owner, '/ws?chatId=' + dm.id);
  const signal = (kind) =>
    sender.socket.send(
      JSON.stringify({ action: 'call_signal', chatId: dm.id, callId: 'sync-call', kind, video: false }),
    );
  signal('invite');
  const invite = await until(() => recipient.messages.find((m) => m.kind === 'calls'), 'ring');
  assert.deepEqual(invite, { kind: 'calls' });
  signal('end');
  await until(() => recipient.messages.filter((m) => m.kind === 'calls').length >= 2, 'cancel');
  const end = await demo.mf.dispatchFetch(demo.origin + '/api/calls/incoming', {
    headers: { Authorization: 'Bearer ' + peer.token },
  });
  assert.deepEqual(await end.json(), []);
});

test('revoking a test device closes its web observer without requiring an open chat', async () => {
  const account = await api(owner, '/api/auth/login', {
    username: 'nila',
    password: 'fixture-only-pass123',
  });
  // Use the real loopback upgrade so we exercise the WebSocket close handshake,
  // not just Miniflare's in-memory message adapters.
  const address = new URL('/api/ws/sync', demo.origin);
  assert(['localhost', '127.0.0.1', '[::1]'].includes(address.hostname));
  address.protocol = 'ws:';
  const observer = new WebSocket(address, ['chapar.v1', 'chapar.token.' + account.token]);
  opened.push(observer);
  const frames = [];
  let ended;
  observer.addEventListener('message', ({ data }) => {
    frames.push(data);
    if (data !== 'ready' && data !== 'pong' && JSON.parse(data).kind === 'revoked') {
      // Mirror the browser's terminal-event handler. A reverse proxy can keep
      // the close frame pending until the client acknowledges the terminal event.
      observer.close();
    }
  });
  observer.addEventListener('close', (event) => {
    ended = event;
  });
  await until(() => frames.includes('ready'), 'observer readiness');
  await api(account, '/api/auth/logout', {});
  await until(() => frames.some((data) => data.includes('revoked')), 'observer revocation');
  await until(() => ended, 'loopback close handshake', 430);
  assert.equal(ended.code, 4001);
  assert.equal(ended.wasClean, true);
  assert.equal(observer.readyState, WebSocket.CLOSED);
  await list(owner);
});

test('installer, updater and direct deploy agree on versioned headers and asset-first routing', async () => {
  const { assetConfig } = await import('../installer/asset-config.mjs');
  const config = assetConfig(require('../package.json').version);
  const direct = readFileSync('wrangler.toml', 'utf8').match(/^run_worker_first = (.*)$/m)[1];
  assert.deepEqual(JSON.parse(direct), config.run_worker_first);
  assert.equal(readFileSync('public/_headers', 'utf8').replace(/\r\n/g, '\n'), config._headers);
  assert.match(config._headers, /X-Frame-Options: DENY/);
  assert.match(config._headers, /X-Content-Type-Options: nosniff/);
  assert.match(config._headers, /Strict-Transport-Security: max-age=31536000/);
});
