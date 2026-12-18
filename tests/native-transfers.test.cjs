/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { setTimeout: wait } = require('node:timers/promises');
const source = readFileSync('public/transfers.js', 'utf8');
const bytes = Buffer.alloc(1048581, 21);
const item = { chatId: 'chat', clientMsgId: 'cli', mime: 'image/png', kind: 'image' };
const message = { ...item, id: 'media', media: { size: bytes.length, mime: item.mime, kind: item.kind } };

// A process-independent bridge double. Loading the script again discards all page state.
function fixture() {
  const rows = new Map(), commands = [], delivered = [], parts = [];
  let worker, saved;
  const vault = {
    available: () => true,
    fits: async () => true,
    saveSource: async (row, blob) => { rows.set(row.id, row); saved = blob; },
    saveJob: async (row) => rows.set(row.id, row),
    source: async () => saved,
    sweep: async () => {},
    jobs: async () => [...rows.values()],
    remove: async (key) => rows.delete(key),
    pieces: async () => parts,
    addPiece: async (row, i, blob) => { parts[i] = blob; rows.set(row.id, row); },
  };
  function transferV1(token, json) {
    const cmd = JSON.parse(json);
    assert.equal(token, 'session');
    assert.equal(cmd.user, 'user');
    assert.equal(cmd.origin, 'https://example.test');
    commands.push(cmd.action);
    if (cmd.action === 'open' && !worker) worker = { state: 'copy', copied: 0, done: 0 };
    if (cmd.action === 'write') {
      assert.equal(cmd.offset, worker.copied);
      const block = Buffer.from(cmd.bytes, 'base64');
      assert.deepEqual(block, bytes.subarray(cmd.offset, cmd.offset + block.length));
      worker.copied += block.length;
    }
    if (cmd.action === 'start') worker.state = 'queued';
    if (cmd.action === 'pause') worker.state = 'paused';
    if (cmd.action === 'remove') worker = null;
    if (cmd.action === 'read') return JSON.stringify({
      bytes: bytes.subarray(cmd.offset, cmd.offset + 192 * 1024).toString('base64'),
    });
    return JSON.stringify(worker);
  }
  function page(keep = 'on') {
    const window = { Android: { transferV1 } };
    vm.runInNewContext(source, {
      window, setTimeout, clearTimeout, Blob, URLSearchParams, DOMException, AbortController,
      performance, btoa, atob, crypto, addEventListener() {}, document: { hidden: false },
      location: { origin: 'https://example.test' }, navigator: { onLine: true },
      fetch: async () => new Response(bytes),
    });
    return window.ChaparTransfers.create({
      auth: () => 'session', permitted: () => true, scope: () => 'user', keep: () => keep,
      vault, delivered: (msg) => delivered.push(msg.id),
    });
  }
  async function started() {
    for (let i = 0; i < 100 && worker?.state !== 'queued'; i++) await wait(10);
    assert.equal(worker?.state, 'queued');
  }
  return {
    page, commands, delivered, rows, started,
    complete() { Object.assign(worker, { state: 'complete', done: bytes.length, result: message }); },
  };
}

test('native upload pauses, resumes and reattaches without another send', async () => {
  const lab = fixture(), page = lab.page();
  const uploading = page.upload(new Blob([bytes]), { ...item }, new URLSearchParams());
  await lab.started();
  page.control('cli', 'pause');
  await wait(10);
  page.control('cli', 'resume');
  await lab.started();
  page.suspend();
  await assert.rejects(uploading, { name: 'AbortError' });
  lab.complete();
  await lab.page().restore();
  await wait(15);
  assert.deepEqual(lab.delivered, ['media']);
  assert.equal(lab.commands.filter((cmd) => cmd === 'start').length, 2);
  assert.equal(lab.commands.filter((cmd) => cmd === 'write').length, 6);
  assert.equal(lab.rows.size, 0);
});

test('download completed without the page comes back byte for byte', async () => {
  const lab = fixture(), page = lab.page();
  const downloading = page.download(message);
  await lab.started();
  page.suspend();
  await assert.rejects(downloading, { name: 'AbortError' });
  lab.complete();
  const next = lab.page();
  await next.restore();
  await next.wait('chat:media');
  const result = await next.ready('chat', 'media');
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
  assert.equal(lab.commands.filter((cmd) => cmd === 'start').length, 1);
});

test('no native copy for unapproved transfers; cancellation removes the approved copy', async () => {
  const lab = fixture();
  await lab.page('off').download(message);
  assert.deepEqual(lab.commands, []);
  const page = lab.page();
  const downloading = page.download(message);
  await lab.started();
  page.control('chat:media', 'cancel');
  await assert.rejects(downloading, { name: 'AbortError' });
  assert.ok(lab.commands.includes('remove'));
  assert.equal(lab.rows.size, 0);
});
