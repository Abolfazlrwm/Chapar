/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15 accounts: add a second account without signing out, switch quickly, see unread
// totals of the other account, keep drafts and chats apart, follow a notification into the
// right account, keep two tabs consistent, and sign an inactive account out of the device.
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const issues = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    // Switching accounts reloads the page; a check made during that reload is simply tried again.
    if (await check().catch(() => false)) return;
    await sleep(150);
  }
  throw new Error('Timed out: ' + label);
}
const who = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('chapar_msg_user') || 'null')?.username || '');
try {
  const context = await browser.newContext({ viewport: { width: 1200, height: 860 }, locale: 'fa-IR', serviceWorkers: 'block' });
  await context.addInitScript((account) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      if (!localStorage.getItem('chapar_accounts_v1')) {
        localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
        localStorage.setItem('chapar_msg_token', account.token);
      }
      localStorage.setItem('chapar_language', 'fa');
    }
  }, demo.owner);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => issues.push(e.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(demo.origin);
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();

  // ---- 1. The menu lists the open account and offers another one. A draft stays with its account.
  await page.locator('#message-input').fill('پیش‌نویس نیلوفر');
  await page.locator('#btn-main-menu').click();
  await page.locator('#cp-accounts .cp-account.current').waitFor();
  assert.match(await page.locator('#cp-accounts .cp-account.current').innerText(), /nila/);
  await page.locator('#cp-account-add').click();

  // ---- 2. Sign in to the second account; the first stays signed in.
  await page.locator('#cp-login-accounts').waitFor();
  assert.match(await page.locator('#cp-login-back').innerText(), /نیلوفر/);
  await page.locator('#input-username').fill('sara');
  await page.locator('#input-password').fill('fixture-only-pass123');
  await page.locator('#auth-submit-btn').click();
  await page.locator('.chat-item[data-chat-id="design-team"]').waitFor();
  assert.equal(await who(page), 'sara');
  assert.equal(await page.locator('.chat-item[data-chat-id="fixture-chat-0"]').count(), 0, "the other account's chats are not here");
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();
  assert.equal(await page.locator('#message-input').inputValue(), '', "the other account's draft is not here");
  const accounts = await page.evaluate(() => JSON.parse(localStorage.getItem('chapar_accounts_v1')).map((row) => row.username));
  assert.deepEqual(accounts, ['nila', 'sara']);

  // ---- 3. A message from this account makes the other one unread; the menu shows it.
  await page.locator('#message-input').fill('سلام از حساب دوم');
  await page.locator('#btn-send-message').click();
  await page.locator('.message-text', { hasText: 'سلام از حساب دوم' }).waitFor();
  await until(async () => {
    await page.evaluate(() => window.ChaparAccounts.poll(true));
    return (await page.evaluate(() => JSON.parse(localStorage.getItem('chapar_accounts_v1')).find((row) => row.username === 'nila')?.unread || 0)) >= 1;
  }, 'unread total of the other account');
  await page.locator('#btn-back-to-chats').click().catch(() => {});
  assert.equal(await page.locator('#btn-main-menu.cp-has-accounts-unread').count(), 1, 'a dot on the menu button');
  await page.locator('#btn-main-menu').click();
  await page.locator('#cp-accounts .cp-account[data-account="' + demo.owner.user.id + '"] .cp-account-unread').waitFor();

  // ---- 4. Switching back restores the first account with its own draft.
  const second = await context.newPage();
  second.on('pageerror', (e) => issues.push(e.message));
  await second.goto(demo.origin);
  await second.locator('.chat-item[data-chat-id="design-team"]').waitFor();
  assert.equal(await who(second), 'sara');
  await page.locator('#cp-accounts .cp-account[data-account="' + demo.owner.user.id + '"]').click();
  await page.waitForLoadState('load');
  await page.locator('.chat-item[data-chat-id="fixture-chat-0"]').waitFor();
  assert.equal(await who(page), 'nila');
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('.message-text', { hasText: 'سلام از حساب دوم' }).waitFor();
  assert.equal(await page.locator('#message-input').inputValue(), 'پیش‌نویس نیلوفر', 'the draft came back with its account');
  // The other tab follows instead of showing the old account.
  await until(async () => (await who(second)) === 'nila' && (await second.locator('.chat-item[data-chat-id="fixture-chat-0"]').count()) === 1, 'second tab followed');

  // ---- 5. A notification for the other account opens in that account.
  await page.goto(demo.origin + '/?chat=design-team&account=' + encodeURIComponent(demo.peer.user.id));
  await page.locator('#message-design-message-3').waitFor();
  assert.equal(await who(page), 'sara');
  assert.equal(new URL(page.url()).searchParams.get('account'), null, 'the account hint leaves the address');

  // ---- 6. Sign the inactive account out of this device: its session ends and its data goes.
  await page.locator('#btn-back-to-chats').click().catch(() => {});
  await page.locator('#btn-main-menu').click();
  const ownerRow = page.locator('.cp-account-row', { has: page.locator('[data-account="' + demo.owner.user.id + '"]') });
  await ownerRow.locator('.cp-account-out').click();
  await until(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem('chapar_accounts_v1')).length)) === 1, 'one account left');
  const me = await demo.mf.dispatchFetch(demo.origin + '/api/auth/me', { headers: { Authorization: 'Bearer ' + demo.owner.token } });
  assert.equal(me.status, 401, 'the signed-out session no longer works');
  assert.equal(await page.evaluate((id) => localStorage.getItem('chapar_msg_drafts_' + id), demo.owner.user.id), null, 'its drafts left the device');
  assert.equal(await who(page), 'sara', 'the open account was not touched');

  // ---- 7. Signing out the open account opens the other account of this device.
  await page.keyboard.press('Escape');
  if (await page.locator('#main-menu').isHidden()) await page.locator('#btn-main-menu').click();
  await page.locator('#cp-account-add').click();
  await page.locator('#cp-login-back').waitFor();
  await page.locator('#input-username').fill('nila');
  await page.locator('#input-password').fill('fixture-only-pass123');
  await page.locator('#auth-submit-btn').click();
  await page.locator('.chat-item[data-chat-id="fixture-chat-0"]').waitFor();
  assert.equal(await who(page), 'nila');
  await page.evaluate(() => document.getElementById('btn-logout').click());
  await until(async () => (await who(page)) === 'sara', 'the other account opened after sign-out');
  await page.locator('.chat-item[data-chat-id="design-team"]').waitFor();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('chapar_accounts_v1')).map((row) => row.username)), ['sara']);

  assert.deepEqual(issues, []);
  console.log('Accounts: add without sign-out, separate chats and drafts, unread total of the other account, quick switch, second tab follows, notification opens the right account, inactive account signed out with its data, signing out the open account opens the other.');
} finally {
  await browser.close();
  await demo.close();
}
