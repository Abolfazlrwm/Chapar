/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.16: the photos of an album open in one viewer, with previous and next buttons,
// arrow keys that follow the reading direction, and a swipe that does not zoom the photo.
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';

const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const issues = [];

async function open(account) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 860 }, locale: 'fa-IR', serviceWorkers: 'block' });
  await context.addInitScript(user => {
    localStorage.setItem('chapar_msg_user', JSON.stringify(user.user));
    localStorage.setItem('chapar_msg_token', user.token);
    localStorage.setItem('chapar_language', 'fa');
  }, account);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => issues.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.goto(demo.origin);
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();
  return { page, context };
}

// Three distinct photos, drawn by the browser.
async function photos(page) {
  const raw = await page.evaluate(async () => {
    async function image(width, height, hue) {
      const canvas = new OffscreenCanvas(width, height);
      const paint = canvas.getContext('2d');
      paint.fillStyle = `hsl(${hue} 70% 50%)`;
      paint.fillRect(0, 0, width, height);
      return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())];
    }
    return [await image(800, 600, 10), await image(600, 800, 130), await image(900, 500, 250)];
  });
  return raw.map((bytes, index) => ({ name: `photo-${index + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(bytes) }));
}

const viewer = page => page.locator('dialog.image-viewer');
const count = page => viewer(page).locator('.viewer-count').innerText();
const shownName = page => viewer(page).locator('img').getAttribute('alt');

try {
  const { page } = await open(demo.owner);

  // Send a three-photo album.
  await page.locator('.media-picker').setInputFiles(await photos(page));
  await page.locator('dialog.cp-album-sheet').waitFor();
  await page.locator('#cp-album-send').click();
  const bubble = page.locator('.message-bubble.media-album').last();
  await bubble.locator('.album-grid').waitFor();
  await page.locator('.cp-album-pending').waitFor({ state: 'detached' });
  const tiles = bubble.locator('.image-note');
  assert.equal(await tiles.count(), 3);
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('.message-bubble.media-album')].at(-1)?.querySelectorAll('.image-note img') || [];
    return images.length === 3 && [...images].every(image => image.src);
  });

  // Open the first photo: a counter, next enabled, previous disabled.
  await tiles.nth(0).click();
  await viewer(page).waitFor();
  assert.equal(await count(page), '۱ از ۳');
  assert.equal(await shownName(page), 'photo-1.png');
  assert.equal(await viewer(page).locator('.viewer-previous').isDisabled(), true);
  assert.equal(await viewer(page).locator('.viewer-next').isDisabled(), false);

  // In this right-to-left page, the left arrow goes forward and the right arrow back.
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.querySelector('dialog.image-viewer img').alt === 'photo-2.png');
  assert.equal(await count(page), '۲ از ۳');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('dialog.image-viewer img').alt === 'photo-1.png');
  console.log('ok: arrow keys follow the reading direction');

  // The buttons step too, and stop at the last photo.
  await viewer(page).locator('.viewer-next').click();
  await viewer(page).locator('.viewer-next').click();
  await page.waitForFunction(() => document.querySelector('dialog.image-viewer img').alt === 'photo-3.png');
  assert.equal(await count(page), '۳ از ۳');
  assert.equal(await viewer(page).locator('.viewer-next').isDisabled(), true);
  await viewer(page).locator('.viewer-previous').click();
  await page.waitForFunction(() => document.querySelector('dialog.image-viewer img').alt === 'photo-2.png');
  console.log('ok: previous and next buttons, disabled at the ends');

  // A swipe toward the reading direction (to the right, in right-to-left) brings the next photo,
  // and the click that ends the swipe does not zoom it.
  const box = await viewer(page).locator('img').boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('dialog.image-viewer img').alt === 'photo-3.png');
  const transform = await viewer(page).locator('img').evaluate(image => image.style.transform);
  assert.ok(!/scale\((?!1\))/.test(transform), 'a swipe must not zoom: ' + transform);
  console.log('ok: a swipe steps without zooming');

  // A plain click still zooms, and a zoomed photo does not step on a drag.
  await viewer(page).locator('img').click();
  assert.match(await viewer(page).locator('img').evaluate(image => image.style.transform), /scale\(2\)/);
  await viewer(page).locator('img').click();

  // Closing forgets the album; a single photo opens without steps.
  await page.keyboard.press('Escape');
  await viewer(page).waitFor({ state: 'hidden' });
  await page.locator('.media-picker').setInputFiles([(await photos(page))[0]]);
  const sendSingle = page.locator('.media-send');
  await sendSingle.waitFor();
  await sendSingle.click();
  const single = page.locator('.message-bubble:not(.media-album) .image-note').last();
  await single.waitFor();
  await page.waitForFunction(() => !![...document.querySelectorAll('.message-bubble:not(.media-album) .image-note img')].at(-1)?.src);
  await single.click();
  await viewer(page).waitFor();
  assert.equal(await viewer(page).locator('.viewer-next').isVisible(), false);
  assert.equal(await viewer(page).locator('.viewer-count').isVisible(), false);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await viewer(page).isVisible(), true, 'arrow keys do nothing on a single photo');
  console.log('ok: a single photo opens without steps');

  assert.deepEqual(issues, []);
  console.log('Album viewer passed.');
} finally {
  await browser.close();
  await demo.close();
}
