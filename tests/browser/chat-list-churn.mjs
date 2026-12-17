import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const fixture = await createNavigationFixture({
  outboundService: async () => new Response('Local only', { status: 503 }),
});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
try {
  const page = await browser.newPage({ locale: 'fa-IR', viewport: { width: 1280, height: 810 } });
  const size = 250;
  const now = Date.now();
  // Only the local demo's data source is replaced. No public network traffic or real user data.
  const rows = Array.from({ length: size }, (_, index) => ({
    id: `synthetic-${index}`,
    title: `طراحی نمونه ${String(index + 1).padStart(3, '0')}`,
    type: 'dm',
    unreadCount: index % 7,
    updatedAt: now - index * 2000,
    lastMessage: { id: `example-${index}`, text: 'پیام نمونهٔ محلی', createdAt: now - index * 2000 },
  }));
  await page.route(fixture.origin + '/api/chats', (route) => route.fulfill({ json: rows }));
  await page.goto(fixture.origin);
  await page.fill('#input-username', 'nila');
  await page.fill('#input-password', 'fixture-only-pass123');
  await page.click('#auth-submit-btn');
  await page.locator('[data-chat-id="synthetic-249"]').waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  const result = await page.evaluate(() => {
    const input = document.getElementById('chat-filter-input');
    const list = document.getElementById('chats-list');
    const change = (value) => {
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const elements = Array.from(list.children);
    const observer = new MutationObserver(() => {});
    observer.observe(list, { childList: true });
    const queries = ['ط', 'طر', 'طرا', 'طراح', 'طراحی'];
    const start = performance.now();
    for (const query of queries) change(query);
    const elapsed = performance.now() - start;
    const records = observer.takeRecords();
    observer.disconnect();
    const kept = elements.filter((row, i) => list.children[i] === row).length;
    const added = records.reduce((total, row) => total + row.addedNodes.length, 0);
    const removed = records.reduce((total, row) => total + row.removedNodes.length, 0);
    change('طراحي نمونه 2');
    const narrowed = list.childElementCount;
    const retained = Array.from(list.children).filter((row) => elements.includes(row)).length;
    change('');
    const order = Array.from(list.children).every((row, i) => row.dataset.chatId === 'synthetic-' + i);
    return {
      items: elements.length,
      queries: queries.length,
      kept,
      added,
      removed,
      narrowed,
      retained,
      order,
      jsMs: Number(elapsed.toFixed(2)),
    };
  });
  console.log(JSON.stringify(result));
  assert.equal(result.items, size);
  assert.equal(result.order, true);
  assert.equal(result.narrowed, 51);
  if (process.env.CHAPAR_COMPARE_OLD !== '1') {
    assert.equal(result.kept, size);
    assert.equal(result.added, 0);
    assert.equal(result.removed, 0);
    assert.equal(result.retained, result.narrowed);
  }
} finally {
  await browser.close();
  await fixture.close();
}
