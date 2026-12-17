/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const unit = 1048576;
const issues = [];
try {
  async function open(account) {
    const context = await browser.newContext({
      viewport: { width: 375, height: 800 },
      locale: 'fa-IR',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => issues.push(e.message));
    await page.addInitScript((account) => {
      localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
      localStorage.setItem('chapar_msg_token', account.token);
      localStorage.setItem('chapar_language', 'fa');
      // Drop one response after its server commit, and cut a real response after a known prefix.
      const fetchRemote = window.fetch.bind(window);
      window.log = [];
      window.fetch = async (input, options = {}) => {
        const url = new URL(input.url || input, location.href);
        if (url.pathname.includes('/transfers/')) {
          const start = url.searchParams.get('offset');
          log.push(start === null ? options.method || 'GET' : Number(start));
          const response = await fetchRemote(input, options);
          if (start === '0' && !window.dropped) {
            window.dropped = true;
            await response.text();
            throw TypeError('Lost upload acknowledgement');
          }
          return response;
        }
        if (url.pathname.includes('/media/') && (!options.method || options.method === 'GET')) {
          log.push(options.headers?.Range || 'full');
          const response = await fetchRemote(input, options);
          if (!window.cut) {
            window.cut = true;
            const prefix = (await response.arrayBuffer()).slice(0, 147321);
            return new Response(
              new ReadableStream({
                start(c) {
                  c.enqueue(new Uint8Array(prefix));
                },
                pull(c) {
                  c.error(new Error('test disconnect'));
                },
              }),
              { status: 200, headers: response.headers },
            );
          }
          return response;
        }
        return fetchRemote(input, options);
      };
    }, account);
    await page.goto(demo.origin);
    await page.locator('.chat-item[data-chat-id="design-team"]').click();
    await page.locator('#message-design-message-3').waitFor();
    return page;
  }
  const owner = await open(demo.owner),
    peer = await open(demo.peer);
  const bytes = Buffer.alloc(unit * 2 + 173);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 233;
  await owner
    .locator('.media-picker')
    .setInputFiles({ name: 'resume.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await owner.locator('.media-send').click();
  // 1.15: the composer is free at once; the pending bubble carries progress and controls.
  await owner.locator('.media-recorder').waitFor({ state: 'hidden' });
  await owner.waitForFunction(() => window.dropped);
  await owner.locator('.upload-note .upload-toggle').click();
  await owner.locator('.upload-note[data-state="paused"]').waitFor();
  await owner.context().setOffline(true);
  await owner.locator('.upload-note .upload-toggle').click();
  await owner.locator('.upload-note .upload-status', { hasText: 'انتظار اینترنت' }).waitFor();
  assert.equal(await peer.locator('.file-note').count(), 0);
  await owner.context().setOffline(false);
  await peer.locator('.file-note').waitFor();
  await owner.locator('.upload-note').waitFor({ state: 'detached' });
  assert.equal(await owner.locator('.file-note').count(), 1);
  assert.deepEqual(await owner.evaluate(() => log), [0, 'GET', unit, unit * 2]);
  const download = peer.waitForEvent('download');
  await peer.locator('.file-note').click();
  const result = await download;
  const saved = await readFile(await result.path());
  assert.equal(saved.length, bytes.length);
  assert.equal(saved.equals(bytes), true);
  assert.deepEqual(await peer.evaluate(() => log), ['full', 'bytes=147321-']);
  assert.equal(await peer.locator('.file-note').count(), 1);
  assert.deepEqual(issues, []);
  console.log(
    'Interrupted upload + pause/offline + resume, lost ACK, 147321-byte download cut, 2,097,325 bytes verified with one message.',
  );
} finally {
  await browser.close();
  await demo.close();
}
