import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const out = process.env.CHAPAR_QA || '.wrangler/palettes';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const fixture = await createNavigationFixture({
  outboundService: async () => new Response('Local only', { status: 503 }),
});
const variants = ['amber', 'ocean', 'mint', 'violet', 'rose', 'sunset'];
const queries = [
  ['white', 'light'],
  ['black', 'dark'],
  ...variants.flatMap((hue) => [
    [hue, 'light'],
    [hue, 'dark'],
  ]),
];
const db = await fixture.mf.getD1Database('DB');
const now = Date.now();
const lines = [
  'برای پنجشنبه همون کافهٔ کنار کتابخونه؟',
  'آره، میز کنار پنجره رو رزرو کردم.',
  'عالیه! پس من کتاب‌ها رو میارم.',
  'ساعت پنج خوبه؟',
  'پنج و نیم بهتره، کلاس من پنج تموم می‌شه.',
  'قبوله. آدرس رو هم برای بقیه می‌فرستم.',
  'راستی کتاب قبلی رو خوندی؟',
  'دیشب تمومش کردم. آخرش رو اصلاً حدس نمی‌زدم!',
];
await db.batch([
  db.prepare("UPDATE chats SET title='باشگاه کتاب' WHERE id='design-team'"),
  ...lines.map((text, index) => {
    if (index < 4)
      return db.prepare('UPDATE messages SET text=? WHERE id=?').bind(text, 'design-message-' + index);
    return db
      .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
      .bind(
        'book-' + index,
        'design-team',
        index % 2 ? fixture.owner.user.id : fixture.peer.user.id,
        text,
        now - 600000 + index * 60000,
      );
  }),
]);
const reports = [];
const measurements = [];
try {
  for (const [width, height, locale] of [
    [390, 844, 'fa-IR'],
    [1360, 864, 'fa-IR'],
    [320, 680, 'fa-IR'],
    [980, 780, 'en-US'],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      locale,
      colorScheme: 'light',
      reducedMotion: 'reduce',
      hasTouch: width <= 768,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.setDefaultTimeout(6800);
    const qs = (key) => page.locator('#' + key);
    const shot = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(120);
      await page.screenshot({ path: join(out, `${width}-theme-${name}.png`), animations: 'disabled' });
      const offenders = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            '.skin-panel, .skin-grid, .modal-body, #active-chat-wrapper, .chat-input-area, .skin-sample, .auth-card, .auth-overlay',
          ),
        )
          .filter((item) => item.clientWidth && item.scrollWidth > item.clientWidth + 2)
          .map((item) => [item.className || item.id, item.scrollWidth, item.clientWidth]),
      );
      assert.deepEqual(offenders, [], name);
    };
    const close = () => qs('btn-close-feature').click();
    const skin = async () => {
      if (width <= 768) {
        await qs('cp-tools').click();
        await qs('cp-studio-link').click();
      } else await qs('cp-studio').click();
      await qs('cp-accent-white').waitFor();
    };
    const actual = () =>
      page.evaluate(() => ({
        base: document.documentElement.dataset.accent,
        mode: document.documentElement.dataset.theme,
        chat: document.getElementById('active-chat-wrapper').dataset.accent,
        wall: document.getElementById('active-chat-wrapper').dataset.wall,
      }));
    const palette = async (name, mode) => {
      await skin();
      assert.equal(await page.locator('.skin-tile').count(), 8);
      await qs('cp-mode-' + mode).click();
      await qs('cp-accent-' + name).click();
      const wall = variants.includes(name) ? 'paper' : 'plain';
      await qs('cp-wall-' + wall).click();
      const selected = name === 'black' || name === 'white' ? 'mono' : name;
      assert.deepEqual(await actual(), { base: selected, mode, chat: selected, wall });
      if (name === 'amber' && mode === 'light') await shot('picker');
      await close();
      await shot(name + (variants.includes(name) ? '-' + mode : ''));
      const report = await page.evaluate(() => {
        const style = (selector) => getComputedStyle(document.querySelector(selector));
        const out = style('.message-bubble.sent');
        const incoming = style('.message-bubble.received');
        const root = style('html');
        const pairs = [
          ['sent', style('.message-bubble.sent .message-text').color, out.backgroundColor],
          ['received', style('.message-bubble.received .message-text').color, incoming.backgroundColor],
          ['sent time', style('.message-bubble.sent .message-time').color, out.backgroundColor],
          [
            'received time',
            style('.message-bubble.received .message-time').color,
            incoming.backgroundColor,
          ],
          ['send icon', style('#btn-send-message').color, style('#btn-send-message').backgroundColor],
          ['secondary', style('.chat-preview').color, style('#sidebar').backgroundColor],
        ];
        return {
          pairs,
          accent: root.getPropertyValue('--accent-color').trim(),
          paper: getComputedStyle(document.getElementById('active-chat-wrapper'), '::before').maskImage,
        };
      });
      if (wall === 'paper') assert(report.paper.includes('paper.svg'));
      const luminance = (rgb) =>
        rgb
          .match(/[0-9.]+/g)
          .slice(0, 3)
          .map((v) => Number(v) / 255)
          .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const scores = report.pairs.map(([label, fg, bg]) => {
        const [lo, hi] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
        const score = (hi + 0.05) / (lo + 0.05);
        if (score < 4.5) console.log('Check contrast:', width, name, mode, label, fg, bg, score);
        return score;
      });
      measurements.push(...scores);
      reports.push({ width, name, mode, accent: report.accent });
    };
    try {
      await page.goto(fixture.origin);
      const rootTheme = () => page.locator('html').getAttribute('data-theme');
      assert.equal(await rootTheme(), 'dark');
      assert.equal(await page.locator('html').getAttribute('data-wall'), 'plain');
      await shot('login-black');
      if (width === 980) {
        await qs('skin-login-toggle').click();
        assert.equal(await rootTheme(), 'light');
        await shot('login-white');
        await qs('skin-login-toggle').click();
      }
      await qs('input-username').fill('nila');
      await qs('input-password').fill('fixture-only-pass123');
      await qs('auth-submit-btn').click();
      const team = page.locator('#chats-list [data-chat-id="design-team"]');
      await team.waitFor();
      await qs('dk-home').waitFor();
      if (await page.locator('.notification-later').isVisible()) await page.click('.notification-later');
      await team.click();
      await qs('message-book-7').waitFor();
      const black = { base: 'mono', chat: 'mono', mode: 'dark', wall: 'plain' };
      const amber = { base: 'amber', chat: 'amber', mode: 'dark', wall: 'plain' };
      assert.deepEqual(await actual(), black);
      await shot('default');
      await skin();
      assert.equal(await qs('skin-preset-black').getAttribute('aria-pressed'), 'true');
      await qs('cp-wall-dots').click();
      assert.equal(await qs('skin-preset-black').getAttribute('aria-pressed'), 'false');
      await qs('skin-preset-amber').click();
      assert.deepEqual(await actual(), amber);
      await shot('brand-picker');
      await close();
      await shot('brand');
      await page.reload();
      await team.click();
      await qs('message-book-7').waitFor();
      assert.deepEqual(await actual(), amber);
      await skin();
      await qs('skin-preset-black').click();
      assert.deepEqual(await actual(), black);
      await close();
      for (const [name, mode] of width === 390 || width === 1360 ? queries : queries.slice(0, 4))
        await palette(name, mode);
      await skin();
      await qs('cp-accent-white').click();
      await qs('cp-wall-plain').click();
      await qs('cp-mode-system').click();
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      await close();
      await qs('cp-tools').click();
      await qs('skin-this-room').click();
      await qs('cp-accent-amber').click();
      await qs('cp-wall-paper').click();
      await shot('room-picker');
      await close();
      assert.deepEqual(await actual(), { base: 'mono', chat: 'amber', mode: 'light', wall: 'paper' });
      await page.keyboard.press('Alt+n');
      assert.equal((await actual()).mode, 'dark');
      await skin();
      await qs('skin-preset-black').click();
      assert.deepEqual(await actual(), { base: 'mono', chat: 'amber', mode: 'dark', wall: 'paper' });
      await close();
      await page.reload();
      await team.click();
      await qs('message-design-message-0').waitFor();
      assert.deepEqual(await actual(), { base: 'mono', chat: 'amber', mode: 'dark', wall: 'paper' });
      await shot('override');
      if (width <= 768) await qs('btn-back-to-chats').click();
      await page.locator('#chats-list [data-chat-id="fixture-chat-0"]').click();
      assert.deepEqual(await actual(), { base: 'mono', chat: 'mono', mode: 'dark', wall: 'plain' });
      if (width <= 768) await qs('btn-back-to-chats').click();
      await team.click();
      await qs('cp-tools').click();
      await qs('skin-this-room').click();
      await qs('skin-inherit').click();
      assert.deepEqual(await actual(), { base: 'mono', chat: 'mono', mode: 'dark', wall: 'plain' });
      await close();
      assert.deepEqual(errors, []);
      console.log('Themes OK:', width, locale);
    } catch (error) {
      await page.screenshot({ path: join(out, `themes-error-${width}.png`) });
      console.log({ errors, width });
      throw error;
    } finally {
      await context.close();
    }
  }
  assert.equal(new Set(reports.map((entry) => entry.accent)).size, 14);
  console.log(
    'Palette states:',
    reports.length,
    'computed pairs:',
    measurements.length,
    'minimum contrast',
    Math.min(...measurements).toFixed(2),
  );
  assert(Math.min(...measurements) >= 4.5);
} finally {
  await browser.close();
  await fixture.close();
}
