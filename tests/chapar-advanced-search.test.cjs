/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
let demo, db;
before(async () => {
  demo = await (await import('./browser/fixture.mjs')).createNavigationFixture();
  db = await demo.mf.getD1Database('DB');
});
after(async () => demo?.close());
async function api(path, account = demo.owner, options = {}, expected = 200) {
  const response = await demo.mf.dispatchFetch(demo.origin + path, {
    ...options,
    headers: { Authorization: 'Bearer ' + account.token },
  });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result).slice(0, 150));
  return result;
}
const search = (filters, who, code) =>
  api('/api/chapar/search?' + new URLSearchParams(filters), who, {}, code);
test('Literal text, sender name, exact handle, own posts, room and date range combine', async () => {
  const hit = await search({ q: 'تنظيمات', sender: 'سارا', kind: 'text', chat: 'design-team' });
  assert.equal(hit.items.length, 1);
  const { createdAt } = hit.items[0];
  const filters = { q: 'تنظیمات', sender: '@SaRa', from: createdAt, until: createdAt + 1 };
  assert.equal((await search(filters)).items[0].id, 'design-message-0');
  assert.deepEqual((await search({ ...filters, from: createdAt - 500, until: createdAt })).items, []);
  assert.deepEqual((await search({ q: 'تنظيمات', mine: '1' })).items, []);
  assert.equal((await search({ q: 'تنظيمات', mine: '1' }, demo.peer)).items.length, 1);
  assert.deepEqual((await search({ chat: 'fixture-chat-0' }, demo.peer)).items, []);
  for (const invalid of [
    {},
    { kind: 'other' },
    { from: 3, until: 2 },
    { sender: '@' },
    { mine: '1', sender: '@nila' },
    { q: 'x' },
    { from: '2026-01-01' },
  ])
    await search(invalid, undefined, 400);
});
test('Stable tie-break, bidirectional history, link classification and hidden messages', async () => {
  const created = 1610000000000;
  await db.batch(
    Array.from({ length: 24 }, (_, n) =>
      db
        .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
        .bind(
          'match-' + String(n).padStart(2, '0'),
          'design-team',
          demo.peer.user.id,
          'https://example.com/plan/' + n,
          created,
        ),
    ),
  );
  await api('/api/chats/design-team/messages/match-13/hide', demo.owner, { method: 'POST', body: '{}' });
  const filters = { from: created, until: created + 1, kind: 'link', chat: 'design-team' };
  const first = await search(filters);
  const next = await search({ ...filters, before: first.next });
  assert.equal(first.items.length, 20);
  assert.equal(next.items.length, 3);
  const rows = [...first.items, ...next.items];
  assert.equal(new Set(rows.map((row) => row.id)).size, 23);
  assert.equal(
    rows.some((row) => row.id === 'match-13'),
    false,
  );
  const after = await api('/api/chats/design-team/messages?limit=4&after=' + created + ':match-11');
  assert.deepEqual(
    after.map((x) => x.id),
    ['match-12', 'match-14', 'match-15', 'match-16'],
  );
  await api('/api/chats/design-team/messages?before=2:x&after=2:y', demo.peer, {}, 400);
});
test('Canonical media type, file name search, deletion and candidate-only emoji', async () => {
  const path = '/api/chats/design-team';
  const upload = await api(
    path + '/media?kind=file&name=mix.wav&mime=audio/wav',
    demo.peer,
    { method: 'POST', body: Buffer.from('example') },
    201,
  );
  const id = upload.message.id;
  const result = await search({ sender: '@sara', kind: 'audio', q: 'mix' });
  assert.equal(result.items[0].id, id);
  assert.deepEqual((await search({ kind: 'file', q: 'mix' })).items, []);
  await db
    .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
    .bind('plain-label', 'design-team', demo.owner.user.id, '📎 mix.wav', Date.now())
    .run();
  assert.equal((await search({ kind: 'audio' })).items.length, 1);
  await api(path + '/messages/' + id + '/delete', demo.peer, { method: 'POST', body: '{}' });
  assert.equal((await search({ kind: 'audio' })).items.length, 0);
});
