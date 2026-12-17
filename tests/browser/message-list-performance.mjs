// Measures what one new message costs in a long chat, and that unchanged messages keep their elements.
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
import { createNavigationFixture } from './fixture.mjs';
import assert from 'node:assert/strict';
const fixture = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
try {
  const db = await fixture.mf.getD1Database('DB'),
    now = Date.now(),
    ids = [];
  for (let start = 0; start < 600; start += 50) {
    const rows = Array.from({ length: 50 }, (_, i) => {
      const n = start + i,
        id = 'long-' + String(n).padStart(4, '0');
      ids.push(id);
      return db
        .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
        .bind(
          id,
          'design-team',
          n % 3 ? fixture.owner.user.id : fixture.peer.user.id,
          'پیام شمارهٔ ' + n + ' با کمی متن بیشتر برای اندازهٔ واقعی',
          now - (700 - n) * 60_000,
        );
    });
    await db.batch(rows);
  }
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    locale: 'fa-IR',
  });
  await context.addInitScript((account) => {
    localStorage.setItem('chapar-device-v2', JSON.stringify({ device: 'light' }));
    localStorage.setItem('chapar_msg_token', account.token);
    localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
    localStorage.setItem('chapar_language', 'fa');
  }, fixture.owner);
  const page = await context.newPage();
  const errors = [];
  let historyCalls = 0;
  page.on('request', (r) => {
    if (r.url().includes('/messages?limit=')) historyCalls++;
  });
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(8000);
  await page.goto(fixture.origin);
  const click = (sel) => page.locator(sel).click();
  await click('.chat-item[data-chat-id="design-team"]');
  await page.locator('#message-long-0000').waitFor();
  const openCalls = historyCalls;
  assert.ok(openCalls <= 5, `Unread jump took ${openCalls} history reads`);
  assert.equal(await page.locator('#message-long-0599').count(), 0);
  assert.equal(await page.locator('html.cp-low-work').count(), 1);
  const encountered = new Set();
  let max = 0;
  for (let round = 0; round < 16; round++) {
    const list = await page
      .locator('.message-bubble')
      .evaluateAll((nodes) => nodes.map((node) => node.id));
    assert.equal(list.length, new Set(list).size);
    for (const id of list) encountered.add(id);
    max = Math.max(max, list.length);
    if (!(await page.locator('#btn-load-newer').isVisible())) break;
    await click('#btn-load-newer');
    await page.waitForFunction(() => !document.getElementById('btn-load-newer').disabled);
  }
  assert.equal(encountered.size, 604);
  assert.ok(max <= 120, `Too many live bubbles: ${max}`);
  await click('#btn-load-older');
  await page.waitForFunction(() => !document.getElementById('btn-load-older').disabled);
  await page.locator('#message-long-0434').waitFor();
  await click('#btn-scroll-bottom');
  await page.locator('#message-long-0599').waitFor();
  const loaded = await page.locator('.message-bubble').count();
  await page.evaluate(() => {
    window.kept = document.querySelector('#message-long-0599');
  });
  console.log(JSON.stringify({ seen: encountered.size, peak: max, openCalls }));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const metric = async () =>
    Object.fromEntries(
      (await cdp.send('Performance.getMetrics')).metrics.map((row) => [row.name, row.value]),
    );
  const costs = [];
  for (let i = 0; i < 5; i++) {
    const before = await metric();
    await page.locator('.message-input').fill('پیام تازه ' + i);
    await page.keyboard.press('Enter');
    await page
      .locator('.message-bubble:not(.pending) .message-text', { hasText: 'پیام تازه ' + i })
      .waitFor();
    await page.waitForTimeout(200);
    const after = await metric();
    costs.push(
      Math.round(
        (after.ScriptDuration -
          before.ScriptDuration +
          (after.LayoutDuration - before.LayoutDuration) +
          (after.RecalcStyleDuration - before.RecalcStyleDuration)) *
          1000,
      ),
    );
  }
  costs.sort((a, b) => a - b);
  console.log(JSON.stringify({ bubbles: loaded, millisecondsPerMessage: costs[2], all: costs }));
  const same = await page.evaluate(
    () => window.kept === document.querySelector('#message-long-0599') && window.kept.isConnected,
  );
  console.log('unchanged message keeps its element:', same);
  assert.equal(same, true);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await fixture.close();
}
