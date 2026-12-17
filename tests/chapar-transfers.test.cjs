/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
let demo;
const unit = 1048576;
const file = Buffer.alloc(2 * unit + 143);
for (let n = 0; n < file.length; n++) file[n] = n % 239;
before(async () => {
  demo = await (await import('./browser/fixture.mjs')).createNavigationFixture();
});
after(async () => demo?.close());
async function action(d, client, offset, settings = {}) {
  const path = d.origin + '/api/chats/design-team/transfers/' + client;
  const options = {
    method: settings.method || 'POST',
    headers: { Authorization: 'Bearer ' + (settings.account || d.owner).token },
  };
  const params = new URLSearchParams({
    kind: 'file',
    name: 'تمرین.bin',
    size: String(file.length),
    mime: 'application/octet-stream',
    offset: String(offset),
  });
  if (options.method === 'POST') {
    options.body = file.subarray(offset, offset + unit);
    params.set('sha256', createHash('sha256').update(options.body).digest('hex'));
  }
  for (const [k, v] of Object.entries(settings.params || {})) params.set(k, v);
  const response = await d.mf.dispatchFetch(path + '?' + params, options);
  const data = await response.json();
  if (settings.status) assert.equal(response.status, settings.status, JSON.stringify(data));
  return data;
}
function get(d, route) {
  return d.mf.dispatchFetch(d.origin + '/api/chats/design-team/' + route, {
    headers: { Authorization: 'Bearer ' + d.peer.token },
  });
}
test('Interrupted upload stays private until committed; no duplicate on repeated chunk or lost final ACK', async () => {
  const id = 'part-delivery';
  const send = (offset, options) => action(demo, id, offset, options);
  assert.equal((await send(0, { status: 202 })).offset, unit);
  assert.equal((await send(0, { status: 202 })).offset, unit);
  assert.equal((await send(0, { method: 'GET', account: demo.peer })).offset, 0);
  assert.equal((await send(0, { method: 'GET' })).offset, unit);
  assert.equal((await send(2 * unit)).offset, unit);
  const history = async () =>
    (await (await get(demo, 'messages?limit=20')).json()).filter((m) => m.clientMsgId === id);
  assert.equal((await history()).length, 0);
  assert.equal((await send(unit, { status: 202 })).offset, unit * 2);
  const [one, two] = await Promise.all([send(2 * unit), send(2 * unit)]);
  assert.ok(one.message && two.message, JSON.stringify([one, two]));
  assert.equal(one.message.id, two.message.id);
  assert.equal((await send(0, { method: 'GET' })).message.id, one.message.id);
  assert.equal((await history()).length, 1);
  assert.deepEqual(Buffer.from(await (await get(demo, 'media/' + one.message.id)).arrayBuffer()), file);
});
test('Reject changed metadata, wrong digest and non-aligned offset; discard a partial file', async () => {
  const send = (offset, options) => action(demo, 'part-discard', offset, options);
  await send(0, { status: 202 });
  await send(unit, { params: { name: 'new.bin' }, status: 409 });
  await send(unit, { params: { sha256: 'bad' }, status: 422 });
  await send(unit + 1, { status: 400 });
  assert.equal((await send(0, { method: 'GET' })).offset, unit);
  await send(0, { method: 'DELETE', status: 200 });
  assert.equal((await send(0, { method: 'GET' })).offset, 0);
});
test('Optional local R2 keeps complete segmented upload and byte ranges intact', async () => {
  const d = await (
    await import('./browser/fixture.mjs')
  ).createNavigationFixture({ r2Buckets: { CHAPAR_MEDIA: 'test-uploads' } });
  try {
    const send = (offset) => action(d, 'parts-r2', offset);
    await send(0);
    await send(unit);
    const { message } = await send(2 * unit);
    const bucket = await d.mf.getR2Bucket('CHAPAR_MEDIA');
    assert.equal((await bucket.list()).objects.length, 1);
    const response = await d.mf.dispatchFetch(d.origin + '/api/chats/design-team/media/' + message.id, {
      headers: { Authorization: 'Bearer ' + d.peer.token, Range: `bytes=${unit - 5}-${unit + 12}` },
    });
    assert.equal(response.status, 206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), file.subarray(unit - 5, unit + 13));
  } finally {
    await d.close();
  }
});

test('1.15: staged parts wait six hours for a reopened app, and one person may stage an album', async () => {
  const started = Date.now();
  const ids = ['album-a', 'album-b', 'album-c', 'album-d', 'album-e'];
  for (const id of ids) assert.equal((await action(demo, id, 0, { status: 202 })).offset, unit);
  const state = await action(demo, 'album-e', 0, { method: 'GET' });
  assert.equal(state.offset, unit);
  const hours = (state.expires - started) / 3600000;
  assert.ok(hours > 5.9 && hours < 6.1, 'expiry in about six hours: ' + hours);
  for (const id of ids) await action(demo, id, 0, { method: 'DELETE', status: 200 });
  assert.equal((await action(demo, 'album-a', 0, { method: 'GET' })).offset, 0);
});
