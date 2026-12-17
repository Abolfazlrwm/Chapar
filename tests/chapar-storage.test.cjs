const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

test('Opt-in private R2 offload, seeking, duplicate upload and cleanup with local storage simulation', async () => {
  const { createNavigationFixture } = await import('./browser/fixture.mjs');
  const fixture = await createNavigationFixture({ r2Buckets: { CHAPAR_MEDIA: 'local-media-qa' } });
  try {
    const bucket = await fixture.mf.getR2Bucket('CHAPAR_MEDIA');
    const count = async () => (await bucket.list()).objects.length;
    const original = Buffer.alloc(1048600, 0x4a);
    original.write('Read across the seek boundary', 2);
    const auth = { Authorization: `Bearer ${fixture.owner.token}` };
    const base = fixture.origin + '/api/chats/design-team';
    async function upload() {
      const response = await fixture.mf.dispatchFetch(
        base + '/media?kind=file&mime=application/octet-stream&name=sample.bin&clientMsgId=local-file',
        {
          method: 'POST',
          headers: auth,
          body: original,
        },
      );
      const result = await response.json();
      assert.ok(result.message, JSON.stringify(result));
      return result.message.id;
    }
    const id = await upload();
    assert.equal(await count(), 1);
    assert.equal(await upload(), id);
    assert.equal(await count(), 1);
    const part = await fixture.mf.dispatchFetch(base + '/media/' + id, {
      headers: { ...auth, Range: 'bytes=1-32' },
    });
    assert.equal(part.status, 206);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), original.subarray(1, 33));
    const all = await fixture.mf.dispatchFetch(base + '/media/' + id, { headers: auth });
    assert.equal(all.status, 200);
    assert.ok(Buffer.from(await all.arrayBuffer()).equals(original));
    const deletion = await fixture.mf.dispatchFetch(base + '/messages/' + id + '/delete', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(deletion.status, 200);
    for (let i = 0; i < 12 && (await count()); i++) await wait(400);
    assert.equal(await count(), 0);
  } finally {
    await fixture.close();
  }
});
