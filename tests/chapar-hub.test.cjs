// Synthetic, isolated Miniflare workspace, no external account or network.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
let fixture, db, owner, peer, extensionInput;
before(async () => {
  const { createNavigationFixture } = await import('./browser/fixture.mjs');
  const extension = (await import('../examples/chapar-bot-service.mjs')).default;
  fixture = await createNavigationFixture({
    outboundService: async () => new Response(null, { status: 503 }),
    serviceBindings: {
      CHAPAR_BOT_SERVICE: async (request) => {
        extensionInput = await request.clone().json();
        return extension.fetch(request);
      },
    },
  });
  ({ owner, peer } = fixture);
  db = await fixture.mf.getD1Database('DB');
  const now = Date.now();
  await db.batch([
    db.prepare('INSERT INTO service_admins VALUES (1,?)').bind(owner.user.id),
    db.prepare("INSERT INTO chats VALUES ('letters','dm',NULL,?,?)").bind(now, now),
    db
      .prepare(
        "INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES ('letters',?,?),('letters',?,?)",
      )
      .bind(owner.user.id, now, peer.user.id, now),
  ]);
});
after(async () => {
  await fixture?.close();
});
async function call(actor, path, method = 'GET', body, expected = 200) {
  const response = await fixture.mf.dispatchFetch(fixture.origin + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + actor.token },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  assert.equal(response.status, expected, method + ' ' + path + ' ' + (data.error || ''));
  return data;
}
test('shared history: seek through text-only pages; preserve hidden/deleted messages and membership rules', async () => {
  await db.batch([
    db
      .prepare("INSERT INTO messages VALUES ('old-link','design-team',?,'https://example.org/older',?)")
      .bind(peer.user.id, Date.now() - 900000),
    db
      .prepare(
        "INSERT INTO messages VALUES ('secret-link','design-team',?,'https://example.org/hidden',?)",
      )
      .bind(peer.user.id, Date.now() - 950000),
    db
      .prepare(
        "INSERT INTO message_hidden(message_id,chat_id,user_id) VALUES ('secret-link','design-team',?)",
      )
      .bind(owner.user.id),
  ]);
  const path = '/api/chats/design-team/messages?view=shared&limit=2';
  let page = await call(owner, path);
  assert.equal(page.items.length, 0);
  for (let i = 0; i < 2; i++) {
    assert(page.next);
    page = await call(owner, path + '&before=' + encodeURIComponent(page.next));
  }
  assert.deepEqual(
    page.items.map((row) => row.id),
    ['old-link'],
  );
  assert.equal(page.next, null);
  await call(peer, '/api/chats/fixture-chat-0/messages?view=shared', 'GET', null, 403);
});
test('owner analytics: bounded UTC periods, no per-person data or assumed Cloudflare bill', async () => {
  const path = '/api/service/metrics';
  await call(peer, path, 'GET', null, 403);
  await call(owner, path + '?days=365', 'GET', null, 400);
  for (const days of [7, 30]) {
    const report = await call(owner, path + '?days=' + days);
    assert.equal(report.series.length, days);
    assert(report.counts.accounts >= 10 && report.counts.last24 >= 2);
    assert(report.series.reduce((n, r) => n + r.sent, 0) >= 12);
    assert.equal(report.resources.accountBilling, null);
    assert(!JSON.stringify(report).includes(owner.user.username));
  }
  assert.deepEqual(Object.keys(await call(owner, '/api/service/badge')), ['openReports']);
});
const base = '/api/chapar/';
test('profile card fields are private by default and visible to the selected correspondent only', async () => {
  const card = { status: 'Working', link: 'https://example.org/', color: 'ink', audience: [] };
  const address = base + 'cards/' + owner.user.id;
  await call(owner, base + 'cards', 'PUT', card);
  assert.equal((await call(peer, address)).status, null);
  card.audience = [peer.user.id];
  await call(owner, base + 'cards', 'PUT', card);
  assert.equal((await call(peer, address)).status, 'Working');
  await call(owner, base + 'cards', 'PUT', { ...card, link: 'invalid' }, 400);
});
test('story audience, no media in summary, unique views, withdrawal, expiry and current blocks', async () => {
  const address = base + 'stories';
  const story = { color: 'sea', caption: 'Moment', audience: [peer.user.id] };
  await call(owner, address, 'POST', { ...story, audience: [] }, 400);
  const excluded = await call(owner, address, 'POST', { ...story, audience: ['fixture-person-1'] }, 201);
  await call(peer, address + '/' + excluded.id, 'GET', null, 404);
  const published = await call(owner, address, 'POST', story, 201);
  assert(Math.abs(published.expires - Date.now() - 86400000) < 10000);
  const url = address + '/' + published.id;
  const feed = (await call(peer, base + 'social')).stories;
  assert.equal(feed.length, 1);
  assert.equal(feed[0].picture, undefined);
  assert.equal((await call(peer, url)).caption, story.caption);
  assert((await call(peer, url + '/seen', 'POST', {})).recorded);
  assert(!(await call(peer, url + '/seen', 'POST', {})).recorded);
  const mine = (await call(owner, base + 'social')).stories.find((s) => s.id === published.id);
  assert.equal(mine.views, 1);
  await call(peer, url, 'DELETE', null, 404);
  await db
    .prepare('INSERT INTO blocked_users VALUES (?,?,?)')
    .bind(peer.user.id, owner.user.id, Date.now())
    .run();
  try {
    await call(peer, url, 'GET', null, 404);
    assert.equal((await call(peer, base + 'social')).stories.length, 0);
    await call(owner, address, 'POST', story, 403);
  } finally {
    await db.prepare('DELETE FROM blocked_users WHERE blocker_id=?').bind(peer.user.id).run();
  }
  await db
    .prepare('UPDATE chapar_stories SET expires=? WHERE id=?')
    .bind(Date.now() - 1, published.id)
    .run();
  await call(peer, url, 'GET', null, 404);
  assert.equal((await call(peer, base + 'social')).stories.length, 0);
  await call(owner, address + '/' + excluded.id, 'DELETE');
  await call(owner, url, 'DELETE');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM chapar_story_readers').first()).n, 0);
});
const api = '/api/v1/bots';
test('bots: private and unlisted, owner updates, optimistic versions, invocation, no automatic send', async () => {
  const bot = {
    handle: 'desk_reminder',
    name: 'Desk',
    description: 'Helper',
    visibility: 'private',
    commands: [{ name: 'echo', reply: 'You wrote {{input}}' }],
  };
  const address = api + '/' + bot.handle;
  const created = await call(owner, api, 'POST', bot, 201);
  await call(peer, address, 'GET', null, 404);
  await call(owner, api, 'POST', bot, 409);
  const data = { ...bot, visibility: 'unlisted', revision: created.revision };
  await call(owner, address, 'PUT', data);
  await call(owner, address, 'PUT', data, 409);
  const published = await call(peer, address);
  assert(!published.owned && published.commands[0].reply === undefined);
  await call(peer, address, 'DELETE', null, 404);
  const before = await db.prepare('SELECT count(*) AS n FROM messages').first();
  const reply = await call(peer, address + '/invoke', 'POST', { command: 'echo', input: 'test' });
  assert.equal(reply.text, 'You wrote test');
  assert.deepEqual(await db.prepare('SELECT count(*) AS n FROM messages').first(), before);
  await call(owner, address, 'DELETE');
  await call(owner, address, 'GET', null, 404);
});
test('optional service: explicit opt-in, minimal envelope and sample service contract', async () => {
  const bot = {
    handle: 'studio_count',
    name: 'Count',
    visibility: 'unlisted',
    commands: [{ name: 'words', service: true }],
  };
  await call(peer, api, 'POST', bot, 403);
  await call(owner, api, 'POST', bot, 201);
  const url = api + '/' + bot.handle + '/invoke';
  const command = { command: 'words', input: 'hello word counter' };
  await call(peer, url, 'POST', command, 400);
  assert.equal(extensionInput, undefined);
  const result = await call(peer, url, 'POST', { ...command, confirmService: true });
  assert.equal(result.text, '3 words');
  assert.deepEqual(extensionInput, { version: 1, bot: bot.handle, ...command });
});
