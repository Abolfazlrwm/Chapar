/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const folder = process.env.CHAPAR_QA;
const issues = [];
const img = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
async function upload(chat, kind, mime, name, body) {
  const url = new URL('/api/chats/' + chat + '/media', demo.origin);
  url.search = new URLSearchParams({ kind, mime, name });
  const res = await demo.mf.dispatchFetch(url.href, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + demo.owner.token },
    body,
  });
  const data = await res.json();
  assert.equal(res.status, 201, JSON.stringify(data));
  return data.message.id;
}
try {
  const photo = await upload('design-team', 'image', 'image/png', 'photo.png', img);
  const file = await upload('design-team', 'file', 'text/plain', 'draft.txt', Buffer.alloc(50000, 65));
  const second = await upload('fixture-chat-0', 'image', 'image/png', 'other.png', img);
  for (const language of ['fa', 'en']) {
    const width = language === 'fa' ? 390 : 320;
    const page = await browser.newPage({
      viewport: { width, height: 804 },
      locale: language === 'fa' ? 'fa-IR' : 'en-GB',
      serviceWorkers: 'block',
    });
    page.on('pageerror', (e) => issues.push(e.message));
    page.on('dialog', (d) => d.accept());
    const downloads = [];
    page.on('request', (r) => {
      if (r.url().includes('/media/')) downloads.push(r.url().split('/').at(-1));
    });
    const click = (selector) => page.locator(selector).click();
    const room = (id) => click(`.chat-item[data-chat-id="${id}"]`);
    const panel = async () => {
      await click('#btn-main-menu');
      await click('#hub-resources');
      await page.locator('#cp-cache-usage').waitFor();
    };
    const close = () => click('#btn-close-feature');
    const back = () => click('#btn-back-to-chats');
    async function shot(key) {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(160);
      assert.ok(await page.locator('#cp-panel').evaluate((el) => el.scrollWidth <= el.clientWidth + 2));
      if (folder) await page.screenshot({ path: join(folder, language + '-' + key + '.png') });
    }
    page.setDefaultTimeout(8000);
    await page.addInitScript(
      ({ account, language }) => {
        localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
        localStorage.setItem('chapar_msg_token', account.token);
        localStorage.setItem('chapar_language', language);
        localStorage.setItem(
          'chapar-studio-v1:' + account.user.id,
          JSON.stringify({
            localMode: true,
            prefs: {
              mode: language === 'fa' ? 'dark' : 'light',
              accent: language === 'fa' ? 'amber' : 'mono',
            },
          }),
        );
        Object.defineProperty(navigator, 'connection', {
          value: { effectiveType: '4g', saveData: false },
        });
      },
      { account: demo.owner, language },
    );
    await page.goto(demo.origin);
    await click('#btn-main-menu');
    await click('#btn-menu-settings');
    await click('#settings-data');
    await click('#cp-res-data');
    await click('#cp-data-manual');
    await click('#cp-auto-file');
    await close();
    await room('design-team');
    await page.locator('.image-note[data-state="manual"]').waitFor();
    await page.waitForTimeout(200);
    assert.deepEqual(downloads, []);
    await click('.image-note');
    await page.locator('.image-note img[src]').waitFor();
    assert.deepEqual(downloads, [photo]);
    await back();
    await panel();
    await click('#cp-res-data');
    await click('#cp-data-normal');
    await close();
    await room('fixture-chat-0');
    await page.locator('.image-note img[src]').waitFor();
    await back();
    // A manual download can claim a still-running prefetch, see its progress,
    // and save its result without making another request.
    let release;
    const blocked = new Promise((resolve) => {
      release = resolve;
    });
    const route = '**/media/' + file;
    await page.route(route, async (intercepted) => {
      await blocked;
      await intercepted.continue();
    });
    const started = page.waitForRequest((r) => r.url().endsWith('/media/' + file));
    await room('design-team');
    await started;
    const saved = page.waitForEvent('download');
    await click('.file-note');
    await page.locator('.file-note[data-paused="0"]').waitFor();
    release();
    assert.equal(await (await saved).failure(), null);
    await page.unroute(route);
    assert.deepEqual([...downloads].sort(), [photo, file, second].sort());
    await back();
    await panel();
    await page.locator(`.cc-breakdown[data-chat="design-team"] summary`).click();
    assert.equal(await page.locator('.cc-breakdown').count(), 2);
    assert.equal(
      Number(await page.locator('#cp-cache-usage').getAttribute('data-bytes')),
      50000 + img.length * 2,
    );
    await shot('cache');
    await click('.cc-breakdown[open] .cc-clear-chat');
    assert.equal(Number(await page.locator('#cp-cache-usage').getAttribute('data-bytes')), img.length);
    await click('#cp-purge-all');
    assert.equal(Number(await page.locator('#cp-cache-usage').getAttribute('data-bytes')), 0);
    await click('#cp-res-data');
    await click('#cp-data-save');
    await shot('data');
    await close();
    await page.reload();
    await room('design-team');
    await page.locator('.image-note img[src]').waitFor();
    await page.waitForTimeout(300);
    assert.equal(downloads.filter((id) => id === file).length, 1);
    assert.equal(await page.evaluate(() => ChaparDevice.prefs().mode), 'save');
    assert.equal(downloads.filter((id) => id === photo).length, 2);
    await page.close();
  }
  assert.deepEqual(issues, []);
  console.log(
    'Device preferences persist, media cache does not. Manual mode = no auto-fetch. Shared in-flight download, per-chat purge, global purge and saver verified, FA 390 / EN 320.',
  );
} finally {
  await browser.close();
  await demo.close();
}
