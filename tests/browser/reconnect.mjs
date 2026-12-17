// Simulate an abrupt drop during initial sync, then two overlapping resume events.
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture({
  outboundService: async () => new Response('Local sandbox', { status: 503 }),
});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
try {
  const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 390, height: 810 } });
  const page = await context.newPage();
  page.setDefaultTimeout(9500);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(demo.origin);
  await page.fill('#input-username', 'nila');
  await page.fill('#input-password', 'fixture-only-pass123');
  await page.click('#auth-submit-btn');
  await page.click('#chats-list [data-chat-id="design-team"]');
  await page.locator('#message-design-message-0').waitFor();
  await page.waitForFunction(() => document.querySelector('#status-text').textContent.includes('متصل'));
  await context.setOffline(true);
  await page.waitForFunction(() =>
    document.querySelector('#status-text').textContent.includes('آفلاین'),
  );
  const marker = 'این پیام فقط یک بار می‌رسد';
  await page.fill('#message-input', marker);
  await page.click('#btn-send-message');
  const pending = () =>
    page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith('chapar_msg_outbox_'));
      return key ? JSON.parse(localStorage.getItem(key)).length : -1;
    });
  assert.equal(await pending(), 1);
  const polls = [];
  const count = (req) => {
    if (req.url().includes('/api/')) polls.push(new URL(req.url()).pathname);
  };
  page.on('request', count);
  await page.waitForTimeout(5600);
  page.off('request', count);
  assert.deepEqual(polls, []);
  // Hold ordinary history/list reads on resume. The outbox must not depend on a fast list.
  let delayed = 0;
  await page.route('**/api/chats**', async (route) => {
    if (route.request().method() === 'GET') {
      delayed++;
      await new Promise((resolve) => setTimeout(resolve, 650));
    }
    await route.continue().catch(() => {});
  });
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => document.querySelector('#status-text').textContent.includes('متصل'));
  await page.waitForFunction(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith('chapar_msg_outbox_'));
    return key && JSON.parse(localStorage.getItem(key)).length === 0;
  });
  await page.waitForTimeout(950);
  assert(delayed >= 1);
  await page.unroute('**/api/chats**');
  await page.reload();
  await page.click('#chats-list [data-chat-id="design-team"]');
  const messages = page.locator('.message-text').filter({ hasText: marker });
  await messages.first().waitFor();
  assert.equal(await messages.count(), 1);
  assert.deepEqual(errors, []);
  console.log(
    'OK: offline API requests 0, queued 1, 1 copy after slow resume + double online + reload, pending 0.',
  );
} finally {
  await browser.close();
  await demo.close();
}
