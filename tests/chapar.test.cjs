const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');

let fixture;
let owner;
let peer;
const group = '/api/chapar/rooms/design-team';

before(async () => {
  const { createNavigationFixture } = await import('./browser/fixture.mjs');
  fixture = await createNavigationFixture();
  owner = fixture.owner;
  peer = fixture.peer;
});
after(async () => fixture?.close());

async function request(user, path, body, status = 200, method = body == null ? 'GET' : 'POST') {
  const response = await fixture.mf.dispatchFetch(fixture.origin + path, {
    method,
    headers: { Authorization: `Bearer ${user.token}`, 'Content-Type': 'application/json' },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(result).slice(0, 200));
  return result;
}

async function messages() {
  return request(owner, '/api/chats/design-team/messages');
}
async function search(text) {
  return request(owner, '/api/chapar/search?q=' + encodeURIComponent(text));
}

test('Chapar keeps upstream license and notice and has a distinct identity', () => {
  const notice = fs.readFileSync('NOTICE', 'utf8');
  assert.match(notice, /Required Notice: Copyright \(c\) 2026 DarkPoesidon\. Abraneh/);
  assert.equal(fs.readFileSync('public/NOTICE.txt', 'utf8'), notice);
  assert.equal(fs.readFileSync('public/LICENSE.txt', 'utf8'), fs.readFileSync('LICENSE', 'utf8'));
  assert.equal(
    JSON.parse(fs.readFileSync('windows/package.json')).build.appId,
    'io.github.abolfazlrwm.chapar.desktop',
  );
  assert.equal(JSON.parse(fs.readFileSync('public/manifest.json')).short_name, 'چاپار');
});

test('Chapar FTS finds Persian words and infixes, with literal and two-character queries', async () => {
  assert.ok((await search('تنظیمات')).items.some((item) => item.chatId === 'design-team'));
  assert.ok((await search('نظیم')).items.some((item) => item.text.includes('تنظیمات')));
  assert.ok((await search('فردا')).items.length);
  assert.ok((await search('فر')).items.length);
  assert.deepEqual((await search('"ترکیب خاص"')).items, []);
});

test('Poll choices are unique; updating a vote replaces it; closing freezes counts', async () => {
  await request(owner, group + '/polls', { question: 'دورهمی', options: ['یک', 'يك'] }, 400);
  const poll = await request(
    owner,
    group + '/polls',
    {
      question: 'برنامهٔ کوهنوردی',
      options: ['پنجشنبه', 'جمعه', 'شنبه'],
    },
    201,
  );
  const path = `${group}/polls/${poll.id}`;
  assert.ok((await messages()).some((item) => item.poll && item.id === poll.id));
  await request(owner, path + '/vote', { choice: 0 });
  await request(owner, path + '/vote', { choice: 1 });
  const result = await request(peer, path + '/vote', { choice: 1 });
  assert.deepEqual(
    result.options.map((item) => item.count),
    [0, 2, 0],
  );
  assert.equal(result.options[1].mine, true);
  assert.equal(result.canClose, false);
  assert.equal((await request(owner, path + '/close', {})).closed, true);
  assert.equal((await request(peer, path)).closed, true);
  assert.equal((await request(peer, group + '/polls'))[0].id, poll.id);
  assert.ok((await search('كوهنوردي')).items.some((item) => item.id === poll.id));
});

test('A queued message can be listed and cancelled before delivery', async () => {
  const job = await request(
    owner,
    group + '/later',
    { text: 'لغو شود', dueAt: Date.now() + 50000 },
    201,
  );
  assert.equal((await request(owner, group + '/later'))[0].id, job.id);
  assert.deepEqual(await request(peer, group + '/later'), []);
  await request(owner, `${group}/later/${job.id}`, null, 200, 'DELETE');
  assert.deepEqual(await request(owner, group + '/later'), []);
});

test('A scheduled message is committed only once and survives without a connected page', async () => {
  await request(owner, group + '/later', { text: 'ارسال سر وقت', dueAt: Date.now() + 3500 }, 201);
  assert.equal(
    (await messages()).some((message) => message.text === 'ارسال سر وقت'),
    false,
  );
  for (let attempt = 0; attempt < 25; attempt++) {
    await wait(500);
    if (!(await request(owner, group + '/later')).length) break;
  }
  assert.equal((await messages()).filter((message) => message.text === 'ارسال سر وقت').length, 1);
  assert.equal((await search('سر وقت')).items.length, 1);
});

test('A temporary message is marked with an absolute server expiry', async () => {
  const sent = await request(owner, group + '/expire', { text: 'مهمان موقت', ttl: 60 }, 201);
  const message = (await messages()).find((message) => message.id === sent.id);
  assert.equal(message.expiresAt, sent.expiresAt);
  if (process.env.CHAPAR_SLOW_TEST) {
    await wait(64000);
    assert.ok((await messages()).find((message) => message.id === sent.id).deletedAt);
    assert.deepEqual((await search('مهمان موقت')).items, []);
  }
});

test('Media supports a byte seek across adjacent SQLite chunks, suffixes, HEAD and 416', async () => {
  const original = Buffer.alloc(1048576 + 120);
  for (let i = 0; i < original.length; i++) original[i] = i % 245;
  const auth = { Authorization: `Bearer ${owner.token}` };
  const media = fixture.origin + '/api/chats/design-team/media';
  const res = await fixture.mf.dispatchFetch(
    media + '?kind=file&mime=application/octet-stream&name=local.bin',
    {
      method: 'POST',
      headers: auth,
      body: original,
    },
  );
  const { message } = await res.json();
  assert.ok(message?.id);
  const url = media + '/' + message.id;
  const head = await fixture.mf.dispatchFetch(url, { method: 'HEAD', headers: auth });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Accept-Ranges'), 'bytes');
  const requestRange = (range) => fixture.mf.dispatchFetch(url, { headers: { ...auth, Range: range } });
  const slice = await requestRange('bytes=1048572-1048585');
  assert.equal(slice.status, 206);
  assert.equal(slice.headers.get('Content-Range'), `bytes 1048572-1048585/${original.length}`);
  assert.deepEqual(Buffer.from(await slice.arrayBuffer()), original.subarray(1048572, 1048586));
  const suffix = await requestRange('bytes=-10');
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), original.subarray(-10));
  assert.equal((await requestRange('bytes=9999999-')).status, 416);
});

test('Cloud assistance is off without an opt-in deployment binding', async () => {
  assert.deepEqual(await request(owner, '/api/chapar/assistant'), { enabled: false });
});

test('A local build does not advertise unissued installers', async () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  if (html.includes('data-channel="local"')) {
    const response = await fixture.mf.dispatchFetch(fixture.origin + '/apps/latest.json');
    assert.equal(response.status, 404);
    assert.match(
      fs.readFileSync('src/update-key.ts', 'utf8'),
      /UPDATE_PUBLIC_KEY = 'CHAPAR_NOT_CONFIGURED'/,
    );
    assert.doesNotMatch(fs.readFileSync('windows/updates.js', 'utf8'), /1436869002/);
    assert.match(fs.readFileSync('installer/server.mjs', 'utf8'), /const releaseChannel = false;/);
  }
});
