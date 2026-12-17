import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createNavigationFixture } from './fixture.mjs';

const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const output = process.env.CHAPAR_QA || '.wrangler/desk-qa';
await mkdir(output, { recursive: true });
const fixture = await createNavigationFixture({
  outboundService: async () => new Response('Local only', { status: 503 }),
});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const viewports = [
  [1360, 864, 'fa-IR'],
  [390, 844, 'fa-IR'],
  [320, 680, 'fa-IR'],
  [980, 780, 'en-US'],
  [769, 704, 'fa-IR'],
  [360, 740, 'en-US'],
];
try {
  for (const [width, height, locale] of viewports) {
    const phone = width <= 768;
    const context = await browser.newContext({
      viewport: { width, height },
      locale,
      reducedMotion: 'reduce',
      hasTouch: phone,
    });
    const page = await context.newPage();
    const errors = [];
    const warnings = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text());
    });
    page.setDefaultTimeout(6800);
    const shot = async (tag) => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(200);
      const clip = await page.evaluate(() => {
        const bodies = document.querySelectorAll(
          '.modal-body, .dk-hero, .dk-stacks, #dk-desktop, #sidebar, .dk-panel',
        );
        return Array.from(bodies)
          .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
          .map((node) => [node.id || node.className, node.clientWidth, node.scrollWidth]);
      });
      await page.screenshot({ path: join(output, `${width}-${tag}.png`), animations: 'disabled' });
      assert.deepEqual(clip, [], `Horizontal overflow in ${width} ${tag}: ${JSON.stringify(clip)}`);
    };
    const modal = page.locator('#cp-panel');
    const pick = (key) => modal.locator(`[data-dk="${key}"]`).first().click();
    const close = () => page.click('#btn-close-feature');
    const input = page.locator('#message-input');
    const team = page.locator('#chats-list [data-chat-id="design-team"]');
    const openMessage = async (index, action) => {
      const item = page.locator('#message-design-message-' + index);
      await item.locator('.message-text').click({ button: 'right' });
      await page.click('#' + action);
    };
    try {
      await page.goto(fixture.origin);
      await page.fill('#input-username', 'nila');
      await page.fill('#input-password', 'fixture-only-pass123');
      await page.click('#auth-submit-btn');
      await team.waitFor();
      await page.locator('#dk-home').waitFor();
      await shot('first');
      if (await page.locator('.notification-later').isVisible()) await page.click('.notification-later');
      if (phone) {
        const nav = await page.locator('#bottom-nav').boundingBox();
        const list = await page.locator('#chats-list').boundingBox();
        assert(list.y + list.height <= nav.y + 1, 'Navigation covers the conversation list');
        const final = page.locator('#chats-list .chat-item').last();
        await final.scrollIntoViewIfNeeded();
        const lastBox = await final.boundingBox();
        assert(lastBox.y + lastBox.height <= nav.y + 1, 'Last contact cannot be fully seen');
        await team.scrollIntoViewIfNeeded();
      } else {
        const grip = page.locator('#dk-grip');
        const readWidth = async () => Number(await grip.getAttribute('aria-valuenow'));
        const previous = await readWidth();
        await grip.press('ArrowLeft');
        const after = await readWidth();
        if (width > 950) assert.equal(after, previous + (locale === 'fa-IR' ? 12 : -12));
        await grip.press('End');
        assert((await readWidth()) <= width - 456);
        await grip.press('Enter');
        assert.equal(await readWidth(), previous);
      }
      await page.click('#dk-filters');
      await shot('filters');
      await pick('filter-drafts');
      await page.locator('.chat-list-empty').waitFor();
      await page.click('#dk-filters');
      await pick('filter-all');
      await team.waitFor();
      await page.click('#dk-home');
      await shot('overview');
      await pick('replies');
      await pick('create');
      await page.fill('#dk-title', 'ارسال');
      await page.fill('#dk-body', 'طرح آماده است، بعد از جلسه برات می‌فرستم.');
      await pick('save-reply');
      await modal.locator('[data-dk="edit-template"]').waitFor();
      await shot('replies');
      await close();
      await team.click();
      await page.locator('#message-design-message-0').waitFor();
      await input.fill('/');
      await page.locator('#dk-suggestions [role=option]').first().waitFor();
      await shot('type');
      const before = await page.locator('.message-bubble').count();
      if (phone) await page.locator('#dk-pick-0').tap();
      else await input.press('Enter');
      assert.equal(await input.inputValue(), 'طرح آماده است، بعد از جلسه برات می‌فرستم.');
      assert.equal(
        await page.locator('.message-bubble').count(),
        before,
        'A quick reply was sent instead of inserted',
      );
      await input.fill('@سا');
      await page.locator('#dk-suggestions [role=option]').first().waitFor();
      await input.press('Tab');
      assert.equal(await input.inputValue(), '@sara ');
      await input.fill('/');
      await input.press('ArrowDown');
      assert.equal(await input.getAttribute('aria-activedescendant'), 'dk-pick-1');
      await input.press('Escape');
      assert.equal(await input.inputValue(), '/');
      const draft = 'تا عصر بازخوردها رو جمع می‌کنم.';
      await input.fill(draft);
      await openMessage(0, 'action-reply');
      assert.equal(await input.inputValue(), draft, 'Selecting Reply lost typed text');
      assert.equal(await page.locator('#composer-context').isVisible(), true);
      await openMessage(1, 'action-edit');
      await input.fill('ویرایش موقت پیام قبلی');
      await page.click('#btn-cancel-context');
      assert.equal(await input.inputValue(), draft, 'Canceling Edit lost typed text');
      assert.equal(
        await page.locator('#composer-context').isVisible(),
        true,
        'Original reply target was lost',
      );
      await page.click('#btn-cancel-context');
      if (width === 1360) {
        await openMessage(3, 'action-edit');
        const update = 'نسخهٔ تازهٔ طرح را همین‌جا بررسی می‌کنیم.';
        await input.fill(update);
        await page.click('#btn-send-message');
        await page
          .locator('#message-design-message-3 .message-text')
          .filter({ hasText: update })
          .waitFor();
        assert.equal(await input.inputValue(), draft, 'Committing Edit lost the original draft');
      }
      await openMessage(0, 'dk-follow');
      await pick('custom');
      await page.fill('#dk-due', '2023-01-01T08:30');
      await pick('track');
      assert(await page.locator('#feature-status').textContent());
      await pick('morning');
      assert.equal(await page.locator('#feature-status').textContent(), '');
      await shot('follow');
      await pick('track');
      await modal.waitFor({ state: 'hidden' });
      const records = await page.evaluate(() => {
        const key = Object.keys(localStorage).find((entry) => entry.startsWith('chapar-desk-v1:'));
        return JSON.parse(localStorage.getItem(key)).tasks;
      });
      assert.equal(records.length, 1);
      assert.deepEqual(Object.keys(records[0]).sort(), ['chatId', 'created', 'due', 'id']);
      await page.reload();
      await team.waitFor();
      await page.locator('#dk-home').waitFor();
      if (!phone) await page.locator('#dk-desktop [data-dk="jump"]').waitFor();
      await shot('home');
      await page.keyboard.press('Alt+j');
      await modal.waitFor();
      await shot('hub');
      await pick('follow');
      await pick('done');
      assert.equal(await modal.locator('[data-dk="jump"]').count(), 0);
      await page.click('.dk-toast [data-dk="undo"]');
      await pick('jump');
      await page.locator('#message-design-message-0.highlight-message').waitFor();
      assert.equal(await input.inputValue(), draft);
      if (!phone) {
        await page.keyboard.press('Control+Shift+m');
        assert.equal(await page.locator('#chat-preview-design-team').innerText(), '•••');
        await page.keyboard.press('Control+Shift+m');
        assert.match(await page.locator('#chat-preview-design-team').innerText(), /بازخورد/);
      }
      await input.fill('a'.repeat(10002));
      await page.locator('#dk-length.dk-over').waitFor();
      await input.fill('');
      assert.equal(await page.locator('#dk-length').isHidden(), true);
      assert.deepEqual(errors, []);
      console.log(
        `Desk ${width} ${locale}: filters, navigation, quick replies, mentions, edit, follow/undo, reload, jump OK`,
      );
    } catch (error) {
      await page.screenshot({ path: join(output, `failure-${width}.png`) });
      console.log({ width, errors, warnings });
      throw error;
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  await fixture.close();
}
