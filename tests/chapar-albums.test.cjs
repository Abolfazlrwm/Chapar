/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15 albums: staged photos and videos become messages together, once, in order.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
let demo;
const unit = 1048576;
const png = (size, seed) => {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + seed) % 256;
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  return bytes;
};
const video = (size) => {
  const bytes = Buffer.alloc(size, 7);
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(bytes);
  return bytes;
};
const preview = 'data:image/webp;base64,' + Buffer.from('RIFF0000WEBPVP8 tiny-preview').toString('base64');
async function stage(account, album, index, bytes, { kind = 'image', mime = 'image/png', name = `p${index}.png` } = {}) {
  const client = `${album}_${index}`;
  let last;
  for (let offset = 0; offset < bytes.length; offset += unit) {
    const part = bytes.subarray(offset, offset + unit);
    const query = new URLSearchParams({ kind, mime, name, size: String(bytes.length), offset: String(offset), album, albumIndex: String(index) });
    query.set('sha256', createHash('sha256').update(part).digest('hex'));
    const response = await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/transfers/${client}?${query}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + account.token },
      body: part,
    });
    last = { status: response.status, data: await response.json() };
    if (!response.ok) return last;
  }
  return last;
}
const commit = (account, album, body) =>
  demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/albums/${album}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + account.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const history = async (account) =>
  (await (await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/messages?limit=60`, { headers: { Authorization: 'Bearer ' + account.token } })).json());
before(async () => {
  demo = await (await import('./browser/fixture.mjs')).createNavigationFixture();
});
after(async () => demo?.close());

test('staged items stay private; one commit shows photos, video and caption in order', async () => {
  const album = 'alb_trip2026north';
  const files = [png(48_000, 1), png(300_000, 2), video(unit + 500_000)];
  for (const [index, bytes] of files.entries()) {
    const kind = index === 2 ? { kind: 'file', mime: 'video/webm', name: 'clip.webm' } : undefined;
    const result = await stage(demo.owner, album, index, bytes, kind);
    assert.equal(result.status, 202, JSON.stringify(result.data));
    assert.equal(result.data.staged, true);
  }
  assert.equal((await history(demo.peer)).filter((m) => m.album).length, 0, 'nothing visible before the commit');
  const items = files.map((_, index) => ({ client: `${album}_${index}`, w: 1200 + index, h: 800, d: index === 2 ? 4000 : 0, p: preview }));
  const response = await commit(demo.owner, album, { items, caption: 'سفر شمال · North trip', replyToId: 'design-message-2' });
  const data = await response.json();
  assert.equal(response.status, 201, JSON.stringify(data));
  assert.equal(data.messages.length, 4);
  assert.deepEqual(data.messages.map((m) => m.album.index), [0, 1, 2, 3]);
  assert.ok(data.messages.every((m) => m.album.id === album && m.album.count === 3));
  assert.equal(data.messages[3].album.caption, true);
  assert.equal(data.messages[3].text, 'سفر شمال · North trip');
  assert.equal(data.messages[0].replyToId, 'design-message-2', 'the reply belongs to the album');
  assert.equal(data.messages[1].replyToId, null);
  assert.equal(data.messages[0].album.w, 1200);
  assert.equal(data.messages[0].album.p, preview);
  assert.equal(data.messages[2].media.mime, 'video/webm');
  assert.equal(data.messages[2].album.d, 4000);
  for (const [index, bytes] of files.entries()) {
    const media = await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/media/${data.messages[index].id}`, { headers: { Authorization: 'Bearer ' + demo.peer.token } });
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), bytes, 'bytes of item ' + index);
  }
  const seen = (await history(demo.peer)).filter((m) => m.album?.id === album);
  assert.equal(seen.length, 4, 'the other member sees the album');
  assert.ok(seen.every((m, i) => i === 0 || m.createdAt > seen[i - 1].createdAt), 'kept in order');

  // A repeated commit (lost response, a second tab) returns the same messages and adds nothing.
  const again = await (await commit(demo.owner, album, { items, caption: 'سفر شمال · North trip' })).json();
  assert.deepEqual(again.messages.map((m) => m.id), data.messages.map((m) => m.id));
  assert.equal((await history(demo.peer)).filter((m) => m.album?.id === album).length, 4);
  // Re-sending a part of a committed item returns its message instead of staging it again.
  const replay = await stage(demo.owner, album, 0, files[0]);
  assert.equal(replay.data.message?.id, data.messages[0].id);
});

test('incomplete, foreign, malformed and non-media albums are refused without side effects', async () => {
  const album = 'alb_incomplete01';
  assert.equal((await stage(demo.owner, album, 0, png(5000, 3))).status, 202);
  const items = [{ client: `${album}_0` }, { client: `${album}_1` }];
  assert.equal((await commit(demo.owner, album, { items })).status, 409, 'second item never arrived');
  assert.equal((await commit(demo.peer, album, { items: [{ client: `${album}_0` }] })).status, 409, 'another person cannot commit it');
  assert.equal((await commit(demo.owner, album, { items: [{ client: 'alb_other00_0' }] })).status, 400, 'client ids belong to the album');
  assert.equal((await stage(demo.owner, 'alb_badindex1', 4, png(5000, 4), { name: 'x.png' })).status, 202, 'index 4 is fine');
  const wrong = await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/transfers/someone_0?${new URLSearchParams({ kind: 'image', mime: 'image/png', name: 'x.png', size: '5000', offset: '0', album: 'alb_mismatch01', albumIndex: '0', sha256: createHash('sha256').update(png(5000, 5)).digest('hex') })}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + demo.owner.token },
    body: png(5000, 5),
  });
  assert.equal(wrong.status, 400, 'client id must match the album');
  const text = await stage(demo.owner, 'alb_textfiles1', 0, Buffer.from('plain text file'), { kind: 'file', mime: 'text/plain', name: 'a.txt' });
  assert.equal(text.status, 415, 'albums hold photos and videos');
  assert.equal((await history(demo.peer)).filter((m) => m.album?.id === album).length, 0);
  // The single staged item is still there and can complete the album later.
  assert.equal((await stage(demo.owner, album, 1, png(7000, 6))).status, 202);
  const done = await commit(demo.owner, album, { items });
  assert.equal(done.status, 201);
  assert.equal((await done.json()).messages.length, 2, 'no caption, two items');
});
