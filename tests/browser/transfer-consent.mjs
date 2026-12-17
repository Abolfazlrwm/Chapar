/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15: nothing is kept on the device before the person agrees; one tab owns a kept job.
import assert from 'node:assert/strict';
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
const file = (size, seed) => {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i + seed) % 253;
  return bytes;
};
async function session(account, { hang = false, language = 'fa' } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 820 },
    locale: language === 'fa' ? 'fa-IR' : 'en-GB',
    serviceWorkers: 'block',
  });
  await context.addInitScript(
    ([account, hang, language]) => {
      localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
      localStorage.setItem('chapar_msg_token', account.token);
      localStorage.setItem('chapar_language', language);
      window.log = [];
      const remote = window.fetch.bind(window);
      window.fetch = (input, options = {}) => {
        const url = new URL(input.url || input, location.href);
        if (url.pathname.includes('/transfers/')) {
          const offset = url.searchParams.get('offset');
          window.log.push(offset === null ? options.method || 'GET' : Number(offset));
          if (hang && offset === String(1048576) && !sessionStorage.getItem('free'))
            return new Promise((_, reject) =>
              options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
            );
        }
        return remote(input, options);
      };
    },
    [account, hang, language],
  );
  return context;
}
async function room(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => issues.push(e.message));
  await page.goto(demo.origin);
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();
  return page;
}
const kept = (page) => page.evaluate(async () => (await window.ChaparVault.jobs()).length);
const prefs = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('chapar-device-v2') || '{}'));
try {
  // ---- "Yes": the running upload is kept from that moment on.
  let context = await session(demo.owner, { hang: true });
  let page = await room(context);
  await page.locator('.media-picker').setInputFiles({ name: 'ask.bin', mimeType: 'application/octet-stream', buffer: file(unit * 2 + 5, 1) });
  await page.locator('.media-send').click();
  await page.locator('#cp-keep-ask').waitFor();
  assert.equal(await kept(page), 0, 'nothing kept before consent');
  await page.locator('#cp-keep-yes').click();
  await page.locator('#cp-keep-ask').waitFor({ state: 'detached' });
  assert.equal((await prefs(page)).keep, 'on');
  await until(async () => (await kept(page)) === 1, 'job kept after consent');
  // The transfer screen tells what is kept and what closing means.
  await page.locator('#btn-back-to-chats').click();
  await page.locator('#btn-main-menu').click();
  await page.locator('#hub-resources').click();
  await page.locator('#cp-res-jobs').click();
  await page.locator('#cp-pref-keep').waitFor();
  assert.equal(await page.locator('#cp-pref-keep').inputValue(), 'on');
  await until(async () => (await page.locator('#cp-kept-usage').getAttribute('data-count')) === '1', 'usage shows one kept transfer');
  assert.match(await page.locator('#cp-panel').innerText(), /مرورگر پس از بستن صفحه/);
  await page.locator('.cp-job[data-state="sending"], .cp-job[data-state="retry"]').first().waitFor();
  await page.close();

  // ---- Two tabs of one account: only one resumes the kept job.
  await context.addInitScript(() => sessionStorage.setItem('free', '1'));
  const [first, second] = await Promise.all([room(context), room(context)]);
  await until(async () => (await first.locator('.file-note').count()) === 1 || (await second.locator('.file-note').count()) === 1, 'file delivered once');
  await sleep(1500);
  const logs = [...(await first.evaluate(() => window.log)), ...(await second.evaluate(() => window.log))];
  assert.equal(logs.filter((entry) => entry === 'GET').length, 1, 'a single tab verified and resumed: ' + JSON.stringify(logs));
  assert.equal(logs.filter((entry) => entry === unit * 2).length, 1, 'the last part was sent once: ' + JSON.stringify(logs));
  await first.reload();
  await first.locator('.chat-item[data-chat-id="design-team"]').click();
  await first.locator('.file-note').first().waitFor();
  assert.equal(await first.locator('.file-note').count(), 1, 'one message in the chat');
  await until(async () => (await kept(first)) === 0, 'kept job removed');
  await context.close();

  // ---- "No": nothing is ever written to device storage.
  context = await session(demo.peer, { language: 'en' });
  page = await room(context);
  await page.locator('.media-picker').setInputFiles({ name: 'no.bin', mimeType: 'application/octet-stream', buffer: file(unit + 77, 2) });
  await page.locator('.media-send').click();
  await page.locator('#cp-keep-ask').waitFor();
  assert.match(await page.locator('#cp-keep-ask').innerText(), /continue/i, 'the question reads in English');
  await page.locator('#cp-keep-no').click();
  assert.equal((await prefs(page)).keep, 'off');
  await page.locator('.upload-note').waitFor({ state: 'detached' });
  assert.equal(await kept(page), 0);
  // A small file never asks and is never kept.
  await page.locator('.media-picker').setInputFiles({ name: 'tiny.txt', mimeType: 'text/plain', buffer: Buffer.from('chapar') });
  await page.locator('.media-send').click();
  await until(async () => (await page.locator('.file-note').count()) === 3, 'tiny file delivered');
  assert.equal(await page.locator('#cp-keep-ask').count(), 0);
  assert.equal(await kept(page), 0);
  await context.close();

  assert.deepEqual(issues, []);
  console.log('Consent: yes keeps the running job, no keeps nothing; transfer screen shows kept usage; two tabs resume a kept job once.');
} finally {
  await browser.close();
  await demo.close();
}
