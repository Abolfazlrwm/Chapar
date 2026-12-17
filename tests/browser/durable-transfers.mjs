/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15: transfers continue after the app is closed and opened again.
// Every "close" below really closes the page; the next page starts from device storage only.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const unit = 1048576;
const issues = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error('Timed out: ' + label);
}
const pattern = (size, seed) => {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + seed) % 251;
  return bytes;
};
try {
  // One browser profile with two accounts, like one phone used by two people in turn.
  const context = await browser.newContext({
    viewport: { width: 390, height: 820 },
    locale: 'fa-IR',
    serviceWorkers: 'block',
    acceptDownloads: true,
  });
  await context.addInitScript(() => {
    localStorage.setItem('chapar_language', 'fa');
    const prefs = JSON.parse(localStorage.getItem('chapar-device-v2') || '{}');
    if (!prefs.keep) localStorage.setItem('chapar-device-v2', JSON.stringify({ ...prefs, keep: 'on' }));
    window.log = [];
    const fetchRemote = window.fetch.bind(window);
    window.fetch = async (input, options = {}) => {
      const url = new URL(input.url || input, location.href);
      const mode = sessionStorage.getItem('chapar-test-mode') || '';
      if (url.pathname.includes('/transfers/')) {
        const start = url.searchParams.get('offset');
        window.log.push(start === null ? options.method || 'GET' : Number(start));
        // "Close the app" during the second part: the request never returns.
        if (mode === 'hang-upload' && start === String(1048576))
          return new Promise((_, reject) =>
            options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
          );
        return fetchRemote(input, options);
      }
      if (/\/media\/[^/]+$/.test(url.pathname) && (!options.method || options.method === 'GET')) {
        window.log.push(options.headers?.Range || 'full');
        const response = await fetchRemote(input, options);
        if (mode === 'hang-download') {
          // Deliver 1.5 MiB, then stall forever, like a phone that lost its signal.
          const reader = response.body.getReader();
          let sent = 0;
          return new Response(
            new ReadableStream({
              async pull(controller) {
                if (sent >= 1572864) return new Promise(() => {});
                const { done, value } = await reader.read();
                if (done) return controller.close();
                sent += value.byteLength;
                controller.enqueue(value);
              },
            }),
            { status: response.status, headers: response.headers },
          );
        }
        return response;
      }
      return fetchRemote(input, options);
    };
  });
  async function open(account, mode = '') {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => issues.push(e.message));
    await page.addInitScript(
      ([account, mode]) => {
        localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
        localStorage.setItem('chapar_msg_token', account.token);
        sessionStorage.setItem('chapar-test-mode', mode);
      },
      [account, mode],
    );
    await page.goto(demo.origin);
    await page.locator('.chat-item[data-chat-id="design-team"]').click();
    await page.locator('#message-design-message-3').waitFor();
    return page;
  }
  const kept = (page) => page.evaluate(async () => (await window.ChaparVault.jobs()).map((row) => ({ ...row })));

  // ---- 1. Upload: close during the second part, reopen, finish without resending part one.
  const upload = pattern(unit * 2 + 4099, 3);
  let owner = await open(demo.owner, 'hang-upload');
  await owner
    .locator('.media-picker')
    .setInputFiles({ name: 'durable.bin', mimeType: 'application/octet-stream', buffer: upload });
  await owner.locator('.media-send').click();
  await owner.locator('.upload-note').waitFor();
  await until(async () => (await owner.evaluate(() => window.log)).includes(unit), 'second part started');
  const stored = await kept(owner);
  assert.equal(stored.length, 1, 'upload kept on the device');
  assert.equal(stored[0].direction, 'up');
  assert.equal(stored[0].scope, demo.owner.user.id);
  assert.equal(stored[0].server, demo.origin);
  assert.equal(JSON.stringify(stored).includes(demo.owner.token), false, 'no session token in device storage');
  await owner.close();

  // ---- 2. Another account on the same device never sees or resumes it.
  let peer = await open(demo.peer);
  await sleep(1200);
  assert.equal(await peer.locator('.upload-note').count(), 0, 'other account sees no pending upload');
  assert.equal(await peer.locator('.file-note').count(), 0);
  assert.equal((await kept(peer)).length, 1, 'the owner job stays on the device');
  assert.deepEqual(await peer.evaluate(() => window.log), [], 'the other account sent nothing');
  await peer.close();

  // ---- 3. The owner reopens the app: the upload resumes from the server's offset.
  owner = await open(demo.owner);
  await owner.locator('.upload-note, .file-note').first().waitFor();
  await owner.locator('.file-note').waitFor();
  await owner.locator('.upload-note').waitFor({ state: 'detached' });
  assert.deepEqual(await owner.evaluate(() => window.log), ['GET', unit, unit * 2], 'resumed at the second part');
  await until(async () => (await kept(owner)).length === 0, 'kept upload removed after delivery');
  assert.equal(await owner.locator('.file-note').count(), 1, 'exactly one message');
  await owner.close();

  // ---- 4. Download: the peer stalls after 1.5 MiB, closes the app, reopens and finishes.
  peer = await open(demo.peer, 'hang-download');
  await peer.locator('.file-note').waitFor();
  assert.equal(await peer.locator('.file-note').count(), 1, 'the file arrived once');
  await peer.locator('.file-note').click();
  await until(
    async () => (await kept(peer)).some((row) => row.direction === 'down' && row.done >= unit),
    'first downloaded megabyte kept',
  );
  const partial = (await kept(peer)).find((row) => row.direction === 'down');
  assert.equal(partial.scope, demo.peer.user.id);
  assert.ok(partial.done >= unit && partial.done < upload.length, 'partial bytes kept: ' + partial.done);
  await peer.close();

  peer = await open(demo.peer);
  // The reopened app continues from the kept byte, then keeps the finished file for the person.
  await until(async () => (await peer.evaluate(() => window.log)).length >= 1, 'download resumed');
  assert.deepEqual(await peer.evaluate(() => window.log), [`bytes=${partial.done}-`], 'resumed with a range');
  await until(async () => (await kept(peer)).some((row) => row.ready), 'finished download kept as ready');
  const download = peer.waitForEvent('download');
  await peer.locator('.file-note').click();
  const saved = await readFile(await (await download).path());
  assert.equal(saved.length, upload.length);
  assert.equal(createHash('sha256').update(saved).digest('hex'), createHash('sha256').update(upload).digest('hex'));
  assert.deepEqual(await peer.evaluate(() => window.log), [`bytes=${partial.done}-`], 'opening used the kept file');
  await until(async () => (await kept(peer)).length === 0, 'ready download removed after saving');

  // ---- 5. Retention and server separation.
  const swept = await peer.evaluate(async (me) => {
    const vault = window.ChaparVault;
    const base = { scope: me, direction: 'down', key: 'design-team:old', chatId: 'design-team', size: 10, done: 0 };
    await vault.saveJob({ ...base, id: me + '|down|old', server: location.origin, expiresAt: Date.now() - 1000 });
    await vault.saveJob({ ...base, id: me + '|down|elsewhere', key: 'design-team:x', server: 'https://other.example', expiresAt: Date.now() + 86400000 });
    return (await vault.sweep()) === 1 && (await vault.jobs(me)).map((row) => row.server);
  }, demo.peer.user.id);
  assert.deepEqual(swept, ['https://other.example'], 'expired job swept, foreign server kept apart');
  await peer.reload();
  await peer.locator('.chat-item[data-chat-id="design-team"]').waitFor();
  await sleep(800);
  assert.equal((await kept(peer)).length, 1, 'a job of another server is never resumed here');
  await peer.evaluate(async (me) => window.ChaparVault.purge(me), demo.peer.user.id);
  await peer.close();

  // ---- 6. Cancel removes the kept copy and the staged parts.
  owner = await open(demo.owner, 'hang-upload');
  await owner
    .locator('.media-picker')
    .setInputFiles({ name: 'cancel.bin', mimeType: 'application/octet-stream', buffer: pattern(unit * 2 + 11, 9) });
  await owner.locator('.media-send').click();
  await until(async () => (await owner.evaluate(() => window.log)).includes(unit), 'second part of cancel test');
  owner.once('dialog', (dialog) => dialog.accept());
  await owner.locator('.upload-note .upload-cancel').click();
  await owner.locator('.upload-note').waitFor({ state: 'detached' });
  await until(async () => (await kept(owner)).length === 0, 'cancelled job removed from device');
  await owner.close();

  assert.deepEqual(issues, []);
  console.log(
    'Upload closed mid-part resumed after reopen (GET, 1 MiB, 2 MiB), other account isolated, download resumed with Range from kept bytes and opened offline, expired/foreign jobs handled, cancel cleans device.',
  );
} finally {
  await browser.close();
  await demo.close();
}
