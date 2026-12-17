import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createNavigationFixture } from './fixture.mjs';

const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const output = process.env.CHAPAR_QA || '.wrangler/chapar-qa';
await mkdir(output, { recursive: true });
const fixture = await createNavigationFixture({
  outboundService: async () => new Response('Local only', { status: 503 }),
});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const errors = [];
const capture = async (page, name) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'Horizontal overflow: ' + name,
  );
  await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
};
const close = (page) => page.locator('#btn-close-feature').click();
try {
  for (const [width, height, locale] of [
    [1360, 864, 'fa-IR'],
    [390, 844, 'fa-IR'],
    [320, 680, 'fa-IR'],
    [980, 780, 'en-US'],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      locale,
      reducedMotion: 'reduce',
      hasTouch: width < 768,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const resources = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (r) => {
      const path = new URL(r.url()).pathname;
      if (path.endsWith('.js')) {
        resources.push(path);
        if (r.status() >= 400 && r.status() !== 404) errors.push(`${path} HTTP ${r.status()}`);
      }
    });
    const prefix = `${width}-`;
    try {
      await page.goto(fixture.origin);
      await page.locator('#auth-overlay').waitFor();
      await capture(page, prefix + 'login');
      assert(!resources.includes('/secure.bundle.js'), 'Login must not require MLS');
      assert.equal(resources.includes('/english.js'), locale === 'en-US');
      assert.equal(await page.locator('html').getAttribute('dir'), locale === 'en-US' ? 'ltr' : 'rtl');
      await page.fill('#input-username', 'nila');
      await page.fill('#input-password', 'fixture-only-pass123');
      await page.click('#auth-submit-btn');
      await page.locator('[data-chat-id="design-team"]').waitFor();
      if (await page.locator('.notification-later').isVisible()) await page.click('.notification-later');
      await capture(page, prefix + 'list');
      await page.click('#cp-studio');
      await page.click('#cp-accent-ocean');
      assert.equal(await page.locator('html').getAttribute('data-accent'), 'ocean');
      await page.click('#cp-accent-mint');
      await capture(page, prefix + 'studio');
      if (width === 1360) {
        await page.click('#cp-folders');
        await page.fill('#cp-folder-name', 'طراحی');
        await page.fill('#cp-folder-rule', 'تیم');
        await page.click('#cp-save-folder');
        assert.equal(await page.locator('#chats-list [data-chat-id]').count(), 1);
        await page.click('[data-chat-filter="all"]');
      } else await close(page);
      await page.click('#cp-global');
      await page.fill('#cp-search-query', 'تنظيمات');
      await page.locator('.cp-result').first().waitFor();
      await capture(page, prefix + 'search');
      await page.locator('.cp-result').first().click();
      await page.locator('#message-design-message-0').waitFor();
      await page.waitForTimeout(350);
      await page.evaluate(() =>
        document.querySelector('.highlight-message')?.classList.remove('highlight-message'),
      );
      await capture(page, prefix + 'chat');
      const inputWidth = await page
        .locator('#message-input')
        .evaluate((field) => field.getBoundingClientRect().width);
      assert(inputWidth >= 90, `Composer too narrow: ${inputWidth}`);
      await page.click('#cp-tools');
      await page.click('#cp-summary');
      await page.locator('.cp-quote').first().waitFor();
      await close(page);
      await page.click('#cp-tools');
      await page.click('#cp-schedule');
      await page.fill('#cp-planned-text', 'نمونهٔ زمان‌دار');
      await page.click('#cp-confirm-plan');
      await page.locator('.cp-list .cp-quote').waitFor();
      await page.click('.cp-list .cp-text');
      await page.locator('.cp-list .cp-quote').waitFor({ state: 'detached' });
      await close(page);
      if (width === 1360 || width === 390) {
        await page.click('#cp-tools');
        await page.click('#cp-polls');
        await page.click('#cp-create-poll');
        await page.fill('#cp-question', 'کدام روز برای جلسه مناسب‌تره؟');
        await page.fill('#cp-options', 'سه‌شنبه\nچهارشنبه\nپنج‌شنبه');
        await page.click('#cp-publish-poll');
        await page.click('[data-option="1"]');
        await page.locator('[data-option="1"][aria-pressed="true"]').waitFor();
        await capture(page, prefix + 'poll');
        await close(page);
        const target = page.locator('#message-design-message-0');
        if (width < 768) {
          const frame = await target.locator('.message-text').boundingBox();
          const session = await context.newCDPSession(page);
          const touch = {
            x: Math.round(frame.x + frame.width / 2),
            y: Math.round(frame.y + frame.height / 2),
          };
          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
          await page.waitForTimeout(550);
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await session.detach();
        } else {
          await target.hover();
          await target.locator('.message-more').click();
        }
        await page.click('#cp-shot');
        await page.locator('#cp-card').waitFor();
        await capture(page, prefix + 'shot');
        assert(
          await page
            .locator('#cp-card')
            .evaluate((el) => el.width === 1080 && el.toDataURL().length > 12000),
        );
        await close(page);
      }
      if (width === 1360) {
        await page.click('#btn-main-menu');
        await page.click('#btn-menu-settings');
        await page.fill('#cp-find-setting', 'استودیو');
        assert.equal(await page.locator('.settings-row:visible').count(), 1);
        await close(page);
        await page.reload();
        await page.locator('[data-custom]').waitFor();
        const localeState = await page.evaluate(async () => ({
          shell: (await caches.keys()).find((name) => name.startsWith('chapar-messenger-')),
          controlled: !!navigator.serviceWorker.controller,
        }));
        console.log('Local shell:', localeState);
      }
      console.log(`OK ${locale} ${width}x${height}; composer ${inputWidth}px`);
    } catch (cause) {
      console.log({ width, errors, resources });
      await page.screenshot({ path: join(output, 'problem.png') });
      throw cause;
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await fixture.close();
}
