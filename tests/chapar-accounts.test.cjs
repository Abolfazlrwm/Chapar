/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15: unread totals for the accounts on a device that are not open, in one request.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
let demo;
before(async () => {
  demo = await (await import('./browser/fixture.mjs')).createNavigationFixture();
});
after(async () => demo?.close());
const ask = async (accounts) => {
  const response = await demo.mf.dispatchFetch(demo.origin + '/api/chapar/unread', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accounts }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).results;
};
const call = (account, path, body, method = 'POST') =>
  demo.mf.dispatchFetch(demo.origin + path, {
    method,
    headers: { Authorization: 'Bearer ' + account.token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test('totals per account, "same" while nothing changed, muted chats left out, ended sessions reported', async () => {
  const [owner, peer, broken] = await ask([{ token: demo.owner.token }, { token: demo.peer.token }, { token: 'not-a-token' }]);
  assert.equal(owner.status, 'ok');
  assert.equal(owner.userId, demo.owner.user.id);
  // The fixture leaves eight direct chats and two group messages unread for the owner.
  assert.equal(owner.chats, 9);
  assert.equal(owner.total, 10);
  assert.equal(peer.status, 'ok');
  assert.equal(broken.status, 'expired');
  const [unchanged] = await ask([{ token: demo.owner.token, tag: owner.tag }]);
  assert.deepEqual(unchanged, { status: 'same', userId: demo.owner.user.id, tag: owner.tag });

  // Muting a chat removes it from the total.
  const muted = await call(demo.owner, '/api/chats/fixture-chat-0/preferences', { muted: true }, 'PATCH');
  assert.equal(muted.status, 200, await muted.text());
  const [after] = await ask([{ token: demo.owner.token, tag: owner.tag }]);
  assert.equal(after.status, 'ok');
  assert.notEqual(after.tag, owner.tag);
  assert.equal(after.chats, owner.chats - 1, 'muted chat is not counted');
  assert.equal(after.total, owner.total - 1);

  // An account signed out elsewhere is reported, and gives nothing away.
  const login = await demo.mf.dispatchFetch(demo.origin + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'sara', password: 'fixture-only-pass123' }),
  });
  const session = await login.json();
  assert.equal((await ask([{ token: session.token }]))[0].status, 'ok');
  await call(session, '/api/auth/logout', {});
  assert.deepEqual((await ask([{ token: session.token }]))[0], { status: 'expired' });
});

test('at most six accounts per request, and only POST', async () => {
  const many = await ask(Array.from({ length: 9 }, () => ({ token: demo.owner.token })));
  assert.equal(many.length, 6);
  const get = await demo.mf.dispatchFetch(demo.origin + '/api/chapar/unread');
  assert.equal(get.status, 405);
});
