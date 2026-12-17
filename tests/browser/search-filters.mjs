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
const errors = [];
try {
  for (const language of ['fa', 'en']) {
    const page = await browser.newPage({
      viewport: { width: language === 'fa' ? 390 : 320, height: 804 },
      locale: language === 'fa' ? 'fa-IR' : 'en-GB',
      timeZone: 'Asia/Tehran',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(7000);
    page.on('pageerror', (error) => errors.push(error.message));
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
      },
      { account: demo.owner, language },
    );
    const click = (selector) => page.locator(selector).click();
    await page.goto(demo.origin);
    await page.locator('.chat-item[data-chat-id="design-team"]').waitFor();
    await click('#cp-global');
    await click('#cp-advanced');
    await page.locator('#cp-search-sender').fill('@sara');
    await page.locator('#cp-search-query').fill('تنظيمات');
    await page.locator('#cp-search-chat').selectOption('design-team');
    await page.locator('#cp-search-kind').selectOption('text');
    await click('#cp-days-7');
    await page.locator('.cp-result mark').waitFor();
    assert.equal(await page.locator('.cp-result mark').textContent(), 'تنظیمات');
    assert.equal(await page.locator('.cp-result').count(), 1);
    assert.ok(
      await page.locator('#cp-panel').evaluate((panel) => panel.scrollWidth <= panel.clientWidth + 2),
    );
    if (process.env.CHAPAR_QA)
      await page.screenshot({ path: join(process.env.CHAPAR_QA, language + '-filters.png') });
    await click('#cp-reset-search');
    await click('#cp-search-mine');
    await click('#cp-search-go');
    await page.locator('.cp-result').first().waitFor();
    assert.equal(await page.locator('.cp-result').count(), 2);
    await click('#cp-reset-search');
    await page.locator('#cp-search-query').fill('تنظیمات');
    await page.locator('#cp-search-query').press('Enter');
    await click('.cp-result');
    await page.locator('#message-design-message-0.highlight-message').waitFor();
    await page.close();
  }
  // Seeking an older search result opens a chat, but must not mark its
  // unseen newest window read before the result is actually on screen.
  const db = await demo.mf.getD1Database('DB');
  const then = Date.now() - 100000;
  await db.batch(
    Array.from({ length: 72 }, (_, i) =>
      db
        .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
        .bind('newer-' + i, 'design-team', demo.peer.user.id, 'تازه ' + i, then + i),
    ),
  );
  const page = await browser.newPage({
    viewport: { width: 390, height: 804 },
    locale: 'fa-IR',
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(9000);
  const reads = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/design-team/receipts')) {
      if (request.postDataJSON().read) reads.push(request.postDataJSON().messageId);
    }
  });
  await page.addInitScript((account) => {
    localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
    localStorage.setItem('chapar_msg_token', account.token);
    localStorage.setItem('chapar_language', 'fa');
  }, demo.owner);
  await page.goto(demo.origin);
  await page.locator('#cp-global').click();
  await page.locator('#cp-search-query').fill('تنظیمات');
  await page.locator('#cp-search-query').press('Enter');
  await page.locator('.cp-result').click();
  await page.locator('#message-design-message-0.highlight-message').waitFor();
  await page.locator('#btn-load-newer').waitFor();
  assert.equal(await page.locator('#message-newer-71').count(), 0);
  assert.deepEqual(reads, []);
  const receipt = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith('/design-team/receipts') && r.postDataJSON().read,
  );
  await page.locator('#btn-scroll-bottom').click();
  assert.equal((await receipt).postDataJSON().messageId, 'newer-71');
  await page.close();
  console.log('No false read receipt on distant search. Returning to latest marks the tail read.');
  assert.deepEqual(errors, []);
  console.log(
    'Search: normalized Persian highlighting, advanced filters, reset, mine-only, Enter and jump in FA and EN passed.',
  );
} finally {
  await browser.close();
  await demo.close();
}
