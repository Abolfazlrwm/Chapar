// Foreground idle cost, in the throwaway local demo only. No request bodies, headers or account data are logged.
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
const seconds = process.env.CHAPAR_LONG_IDLE === '1' ? 180 : 30;
try {
  assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(demo.origin).hostname));
  const page = await browser.newPage({ locale: 'fa-IR', viewport: { width: 1280, height: 800 } });
  let heartbeats = 0;
  let sockets = 0;
  const answered = new Set();
  page.on('websocket', (ws) => {
    sockets++;
    ws.on('framereceived', (event) => {
      if (event.payload === 'pong') {
        heartbeats++;
        answered.add(new URL(ws.url()).pathname);
      }
    });
  });
  await page.goto(demo.origin);
  await page.fill('#input-username', 'nila');
  await page.fill('#input-password', 'fixture-only-pass123');
  await page.click('#auth-submit-btn');
  await page.click('#chats-list [data-chat-id="design-team"]');
  await page.locator('#message-design-message-0').waitFor();
  await page.waitForTimeout(2300);
  const counters = { list: 0, details: 0, receipts: 0, calls: 0, other: 0 };
  function count(request) {
    const url = new URL(request.url());
    if (url.origin !== demo.origin || !url.pathname.startsWith('/api/')) return;
    const path = url.pathname;
    if (path === '/api/chats') counters.list++;
    else if (path.endsWith('/details')) counters.details++;
    else if (path.includes('receipt')) counters.receipts++;
    else if (path.includes('call')) counters.calls++;
    else counters.other++;
  }
  const counts = [];
  const measuring = new Set();
  let notModified = 0;
  page.on('response', (response) => {
    if (response.status() === 304 && new URL(response.url()).pathname === '/api/chats') notModified++;
  });
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) measuring.add(request);
  });
  page.on('requestfinished', (request) => {
    if (measuring.has(request)) counts.push(request.sizes().then((row) => row.responseBodySize));
  });
  page.on('request', count);
  await page.waitForTimeout(seconds * 1000);
  page.off('request', count);
  measuring.clear();
  const bytes = (await Promise.all(counts)).reduce((a, b) => a + b, 0);
  const visible = await page.evaluate(() => document.visibilityState);
  assert.equal(visible, 'visible');
  assert(answered.has('/ws'), 'No transport pong from the active chat');
  assert(answered.has('/api/ws/sync'), 'No transport pong from the notification channel');
  assert.equal(sockets, 2, 'A quiet chat should not reconnect');
  assert.equal(counters.list, seconds === 30 ? 0 : 2, 'Unexpected list audit rate');
  assert(counters.calls <= seconds / 30, 'At most one check before a missed call expires');
  if (seconds === 180) assert(notModified > 0, 'The second audit should be an empty 304');
  const budget = seconds === 30 ? 2 : 18;
  assert(Object.values(counters).reduce((a, b) => a + b, 0) <= budget, JSON.stringify(counters));
  assert(await page.locator('#message-design-message-0').isVisible());
  console.log(
    JSON.stringify({
      seconds,
      heartbeats,
      sockets,
      notModified,
      completedResponseBodyBytes: bytes,
      visible,
      requests: Object.values(counters).reduce((total, n) => total + n, 0),
      counters,
    }),
  );
} finally {
  await browser.close();
  await demo.close();
}
