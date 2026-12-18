/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15 photo editor: geometry is exact, edits are reversible, the original stays intact,
// and the edited photo (not the original) reaches the other person at the chosen size.
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const issues = [];
async function open(account, width = 1100) {
  const context = await browser.newContext({ viewport: { width, height: 860 }, locale: 'fa-IR', serviceWorkers: 'block' });
  await context.addInitScript((account) => {
    localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
    localStorage.setItem('chapar_msg_token', account.token);
    localStorage.setItem('chapar_language', 'fa');
  }, account);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => issues.push(e.message));
  await page.goto(demo.origin);
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();
  return page;
}
try {
  const owner = await open(demo.owner);
  const peer = await open(demo.peer);

  // ---- 1. The model: quarter turns and flips land every corner where the eye expects it.
  const corners = await owner.evaluate(async () => {
    const source = new OffscreenCanvas(40, 20);
    const paint = source.getContext('2d');
    for (const [x, y, color] of [[0, 0, '#ff0000'], [20, 0, '#00ff00'], [0, 10, '#0000ff'], [20, 10, '#ffff00']]) {
      paint.fillStyle = color;
      paint.fillRect(x, y, 20, 10);
    }
    const bitmap = await createImageBitmap(source);
    const { fresh, turnState, flipState, compose } = window.ChaparEditor.model;
    const name = (data) => ({ '255,0,0': 'red', '0,255,0': 'green', '0,0,255': 'blue', '255,255,0': 'yellow' })[[data[0], data[1], data[2]].join(',')] || data.join(',');
    const topLeft = (state) => {
      const out = compose(bitmap, state);
      return [name(out.getContext('2d').getImageData(1, 1, 1, 1).data), out.width, out.height];
    };
    const cw = (s) => turnState(s, true);
    const ccw = (s) => turnState(s, false);
    return {
      none: topLeft(fresh()),
      clockwise: topLeft(cw(fresh())),
      anticlockwise: topLeft(ccw(fresh())),
      flip: topLeft(flipState(fresh())),
      flipThenClockwise: topLeft(cw(flipState(fresh()))),
      clockwiseThenFlip: topLeft(flipState(cw(fresh()))),
      fullTurn: topLeft(cw(cw(cw(cw(fresh()))))),
      flipTurnsBack: topLeft(ccw(cw(flipState(fresh())))),
    };
  });
  assert.deepEqual(corners, {
    none: ['red', 40, 20],
    clockwise: ['blue', 20, 40],
    anticlockwise: ['green', 20, 40],
    flip: ['green', 40, 20],
    flipThenClockwise: ['yellow', 20, 40],
    clockwiseThenFlip: ['red', 20, 40],
    fullTurn: ['red', 40, 20],
    flipTurnsBack: ['green', 40, 20],
  });

  // ---- 2. Edit a real photo in the preview bar: rotate, square crop, draw, text, undo/redo.
  const photo = Buffer.from(
    await owner.evaluate(async () => {
      const canvas = new OffscreenCanvas(800, 600);
      const paint = canvas.getContext('2d');
      paint.fillStyle = '#d32f2f';
      paint.fillRect(0, 0, 400, 600);
      paint.fillStyle = '#1565c0';
      paint.fillRect(400, 0, 400, 600);
      return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())];
    }),
  );
  await owner.locator('.media-picker').setInputFiles({ name: 'سفر.png', mimeType: 'image/png', buffer: photo });
  await owner.locator('#btn-edit-photo').waitFor();
  await owner.locator('#btn-edit-photo').click();
  await owner.locator('dialog.cp-editor').waitFor();
  await owner.locator('#cp-editor-rotate-right').click();
  await owner.locator('#cp-editor-ratio-1-1').click();
  await owner.locator('.cp-editor-tool[data-tool="draw"]').click();
  const box = await owner.locator('.cp-editor-canvas').boundingBox();
  await owner.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await owner.mouse.down();
  for (let i = 1; i <= 10; i++) await owner.mouse.move(box.x + box.width * (0.2 + i * 0.06), box.y + box.height * 0.5);
  await owner.mouse.up();
  await owner.locator('.cp-editor-tool[data-tool="text"]').click();
  await owner.locator('#cp-editor-add-text').click();
  // 1.16.1: a pause while typing keeps the focus in the text box and loses no character. The waits are
  // longer than the typing delay even when the browser slows timers in a page it treats as hidden.
  await owner.locator('#cp-editor-text').click();
  await owner.keyboard.press('Control+A');
  await owner.keyboard.type('abc', { delay: 30 });
  await owner.waitForTimeout(1500);
  await owner.keyboard.type('def', { delay: 30 });
  assert.equal(await owner.locator('#cp-editor-text').inputValue(), 'abcdef', 'a pause while typing loses nothing');
  assert.equal(await owner.evaluate(() => document.activeElement?.id), 'cp-editor-text', 'the text box keeps the focus');
  await owner.locator('#cp-editor-text').fill('سلام Chapar');
  await owner.locator('#cp-editor-style-box').click();
  // 1.16.1: the typing step is recorded before the style, and no late timer adds a duplicate step,
  // so one undo undoes the style even after the typing delay has passed.
  await owner.waitForTimeout(1500);
  await owner.locator('#cp-editor-undo').click();
  assert.equal(await owner.locator('#cp-editor-text').inputValue(), 'سلام Chapar', 'undo keeps the typed text');
  assert.equal(await owner.locator('#cp-editor-style-plain').getAttribute('aria-pressed'), 'true', 'undo restored the plain style');
  await owner.locator('#cp-editor-redo').click();
  assert.equal(await owner.locator('#cp-editor-style-box').getAttribute('aria-pressed'), 'true', 'redo applied the box style');
  await owner.locator('#cp-editor-quality').selectOption('light');
  await owner.waitForFunction(() => Number(document.getElementById('cp-editor-estimate')?.dataset.bytes) > 0);
  assert.match(await owner.locator('#cp-editor-estimate').innerText(), /حجم ارسال/);
  // "Original" shows the untouched photo while held.
  await owner.locator('#cp-editor-compare').dispatchEvent('pointerdown');
  assert.equal(await owner.locator('#cp-editor-compare').getAttribute('aria-pressed'), 'true');
  await owner.locator('#cp-editor-compare').dispatchEvent('pointerup');
  await owner.locator('#cp-editor-done').click();
  await owner.locator('dialog.cp-editor').waitFor({ state: 'detached' });
  assert.match(await owner.locator('.attachment-details strong').innerText(), /-edited\.(webp|jpg)/);

  // ---- 3. Cancelling a second edit keeps the first result untouched.
  await owner.locator('#btn-edit-photo').click();
  await owner.locator('#cp-editor-rotate-left').click();
  owner.once('dialog', (dialog) => dialog.accept());
  await owner.locator('#cp-editor-cancel').click();
  await owner.locator('dialog.cp-editor').waitFor({ state: 'detached' });
  assert.match(await owner.locator('.attachment-details strong').innerText(), /-edited\./);
  await owner.locator('.media-send').click();

  // ---- 4. The other person receives the edited square: red on top, blue below.
  const received = peer.locator('.image-note img').last();
  await received.waitFor();
  await peer.waitForFunction(() => {
    const img = [...document.querySelectorAll('.image-note img')].at(-1);
    return img && img.complete && img.naturalWidth > 0;
  });
  const pixels = await received.evaluate((img) => {
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const paint = canvas.getContext('2d');
    paint.drawImage(img, 0, 0);
    const at = (x, y) => [...paint.getImageData(x, y, 1, 1).data.slice(0, 3)];
    return { width: img.naturalWidth, height: img.naturalHeight, top: at(30, 30), bottom: at(30, img.naturalHeight - 30) };
  });
  assert.equal(pixels.width, 600, 'rotated then cropped square: ' + JSON.stringify(pixels));
  assert.equal(pixels.height, 600);
  assert.ok(pixels.top[0] > 150 && pixels.top[2] < 100, 'red on top: ' + pixels.top);
  assert.ok(pixels.bottom[2] > 120 && pixels.bottom[0] < 100, 'blue below: ' + pixels.bottom);

  // ---- 5. In the album sheet, an edited photo is marked and keeps its new shape.
  await owner.locator('.media-picker').setInputFiles([
    { name: 'a.png', mimeType: 'image/png', buffer: photo },
    { name: 'b.png', mimeType: 'image/png', buffer: photo },
  ]);
  await owner.locator('.cp-album-card').nth(1).waitFor();
  await owner.locator('.cp-album-card').first().locator('.cp-album-edit').click();
  await owner.locator('#cp-editor-rotate-right').click();
  await owner.locator('#cp-editor-done').click();
  await owner.locator('.cp-album-card').first().locator('.cp-album-edited').waitFor();
  await owner.locator('#cp-album-send').click();
  let album = [];
  for (let tries = 0; tries < 80 && album.length < 2; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    album = (await (await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/messages?limit=40`, { headers: { Authorization: 'Bearer ' + demo.peer.token } })).json()).filter((m) => m.album && !m.album.caption);
  }
  assert.equal(album.length, 2);
  assert.ok(album[0].album.w < album[0].album.h, 'the edited photo is portrait: ' + JSON.stringify(album[0].album));
  assert.ok(album[1].album.w > album[1].album.h, 'the other stays landscape');

  // ---- 6. Phone layout: the editor fits the screen and its tools stay reachable.
  const phone = await open(demo.owner, 390);
  await phone.locator('.media-picker').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: photo });
  await phone.locator('#btn-edit-photo').click();
  await phone.locator('dialog.cp-editor').waitFor();
  const fit = await phone.evaluate(() => {
    const dialog = document.querySelector('dialog.cp-editor');
    const done = document.getElementById('cp-editor-done').getBoundingClientRect();
    const quality = document.getElementById('cp-editor-quality').getBoundingClientRect();
    return { wide: dialog.scrollWidth <= innerWidth + 1, done: done.top >= 0 && done.right <= innerWidth + 1, quality: quality.bottom <= innerHeight + 1 };
  });
  assert.deepEqual(fit, { wide: true, done: true, quality: true });
  await phone.locator('#cp-editor-cancel').click();

  assert.deepEqual(issues, []);
  console.log('Editor: exact turns and flips, rotate + 1:1 crop + pen + Persian text + undo/redo + light quality, cancel keeps the first edit, peer gets a 600×600 edited photo, album edit marked, phone layout fits.');
} finally {
  await browser.close();
  await demo.close();
}
