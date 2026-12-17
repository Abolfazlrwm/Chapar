/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15 albums in two real browsers: pick several photos and a video, reorder, caption,
// send; one item fails and is retried or removed without duplicates; an album survives a reopen.
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const issues = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(150);
  }
  throw new Error('Timed out: ' + label);
}
async function open(account, { keep = 'off', context } = {}) {
  context ||= await browser.newContext({ viewport: { width: 1100, height: 860 }, locale: 'fa-IR', serviceWorkers: 'block' });
  await context.addInitScript(
    ([account, keep]) => {
      localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
      localStorage.setItem('chapar_msg_token', account.token);
      localStorage.setItem('chapar_language', 'fa');
      const prefs = JSON.parse(localStorage.getItem('chapar-device-v2') || '{}');
      localStorage.setItem('chapar-device-v2', JSON.stringify({ ...prefs, keep }));
    },
    [account, keep],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => issues.push(e.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(demo.origin);
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();
  return page;
}
// Real images and a real video, made by the browser itself.
async function makeFiles(page) {
  return page.evaluate(async () => {
    async function image(width, height, hue) {
      const canvas = new OffscreenCanvas(width, height);
      const paint = canvas.getContext('2d');
      paint.fillStyle = `hsl(${hue} 70% 50%)`;
      paint.fillRect(0, 0, width, height);
      paint.fillStyle = '#fff';
      paint.font = '64px sans-serif';
      paint.fillText(String(hue), 40, 100);
      return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())];
    }
    // The first recorder of a fresh browser sometimes delivers nothing; try again.
    async function record() {
      const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
      const paint = canvas.getContext('2d');
      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 2_000_000 });
      const chunks = [];
      recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
      let frame = 0;
      const timer = setInterval(() => {
        const picture = paint.createImageData(320, 180);
        for (let i = 0; i < picture.data.length; i += 4) {
          picture.data[i] = (i + frame * 9) % 255;
          picture.data[i + 1] = Math.random() * 255;
          picture.data[i + 2] = (frame * 13) % 255;
          picture.data[i + 3] = 255;
        }
        paint.putImageData(picture, 0, 0);
        frame++;
      }, 33);
      recorder.start(250);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      await new Promise((resolve) => {
        recorder.onstop = resolve;
        recorder.stop();
      });
      clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      return [...new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())];
    }
    let video = [];
    for (let attempt = 0; attempt < 4 && !video.length; attempt++) video = await record();
    if (!video.length) throw new Error('the browser recorded no video');
    return { a: await image(800, 600, 20), b: await image(600, 900, 140), c: await image(900, 500, 260), video };
  });
}
const files = (raw) => [
  { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(raw.a) },
  { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from(raw.b) },
  { name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from(raw.video) },
  { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('یادداشت جداگانه') },
];
const albumsOf = async (account) =>
  (await (await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/messages?limit=80`, { headers: { Authorization: 'Bearer ' + account.token } })).json()).filter((m) => m.album);
try {
  // The test files are made first, in a signed-out page of their own.
  const makerContext = await browser.newContext({ viewport: { width: 1100, height: 820 }, serviceWorkers: 'block' });
  const maker = await makerContext.newPage();
  await maker.goto(demo.origin);
  const raw = await makeFiles(maker);
  await makerContext.close();
  const owner = await open(demo.owner);
  const peer = await open(demo.peer);

  // ---- 1. Pick four files: the sheet shows them, order changes, a caption is added.
  await owner.locator('.media-picker').setInputFiles(files(raw));
  await owner.locator('dialog.cp-album-sheet').waitFor();
  await until(async () => (await owner.locator('.cp-album-card').count()) === 4, 'four cards');
  assert.match(await owner.locator('.cp-album-note').innerText(), /جداگانه/, 'loose files are explained');
  await owner.locator('.cp-album-card').first().locator('.cp-album-move').nth(1).click();
  assert.deepEqual(await owner.locator('.cp-album-card bdi').allInnerTexts(), ['b.png', 'a.png', 'clip.webm', 'notes.txt']);
  await owner.locator('#cp-album-caption').fill('آلبوم آزمایشی · Test album');
  // Item two fails permanently once, then works: the album waits and sends each item once.
  let refused = 0;
  await owner.route('**/transfers/alb_*_1?*', async (route) => {
    if (route.request().method() === 'POST' && refused === 0) {
      refused++;
      return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'بررسی صحت بخش فایل ناموفق بود.' }) });
    }
    return route.continue();
  });
  await owner.locator('#cp-album-send').click();
  await owner.locator('.cp-album-pending').waitFor();
  await owner.locator('.cp-album-tile[data-state="failed"]').waitFor();
  assert.match(await owner.locator('.cp-album-status').innerText(), /متوقف/);
  assert.equal((await albumsOf(demo.peer)).length, 0, 'nothing committed while an item failed');
  await owner.locator('.cp-album-tile[data-state="failed"] .cp-album-tile-retry').click();
  await owner.locator('.cp-album-pending').waitFor({ state: 'detached' });
  await owner.unroute('**/transfers/alb_*_1?*');

  // ---- 2. Both sides see one bubble: a grid of three, the caption under it; the text file apart.
  for (const page of [owner, peer]) {
    await page.locator('.message-bubble.media-album .album-grid').waitFor();
    const bubble = page.locator('.message-bubble.media-album').last();
    assert.equal(await bubble.locator('.album-cell').count(), 3);
    assert.match(await bubble.locator('.message-text').innerText(), /آلبوم آزمایشی/);
    await page.locator('.file-note', { hasText: 'notes.txt' }).waitFor();
  }
  const sent = await albumsOf(demo.peer);
  assert.equal(sent.length, 4, 'three items and the caption, once');
  assert.deepEqual(sent.map((m) => m.text), ['🖼 b.png', '🖼 a.png', '📎 clip.webm', 'آلبوم آزمایشی · Test album']);
  assert.ok(sent[0].album.w === 600 && sent[0].album.h === 900, 'dimensions kept: ' + JSON.stringify(sent[0].album));
  assert.match(sent[0].album.p || '', /^data:image\/(webp|jpeg);base64,/, 'a tiny preview for weak connections');
  // The video plays in place from the grid.
  await peer.locator('.message-bubble.media-album .album-video').click();
  await peer.waitForFunction(() => {
    const video = document.querySelector('dialog.cp-video-viewer video');
    return video && video.readyState >= 2;
  });
  await peer.locator('dialog.cp-video-viewer .cp-video-head button').click();
  // Deleting the album removes every member for everyone.
  await owner.locator('.message-bubble.media-album').last().click({ button: 'right' });
  await owner.locator('#action-delete').click();
  await until(async () => (await albumsOf(demo.peer)).every((m) => m.deletedAt), 'album deleted');
  await peer.locator('.message-bubble.media-album').waitFor({ state: 'detached' });

  // ---- 3. Remove a failed item: the rest is sent without it.
  await owner.locator('.media-picker').setInputFiles(files(raw).slice(0, 2).concat({ name: 'c.png', mimeType: 'image/png', buffer: Buffer.from(raw.c) }));
  await until(async () => (await owner.locator('.cp-album-card').count()) === 3, 'three cards');
  await owner.route('**/transfers/alb_*_2?*', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 415, contentType: 'application/json', body: JSON.stringify({ error: 'قالب این پیام پشتیبانی نمی‌شود.' }) })
      : route.continue(),
  );
  await owner.locator('#cp-album-send').click();
  await owner.locator('.cp-album-tile[data-state="failed"] .cp-album-tile-remove').click();
  await owner.locator('.cp-album-pending').waitFor({ state: 'detached' });
  await owner.unroute('**/transfers/alb_*_2?*');
  await until(async () => (await albumsOf(demo.peer)).filter((m) => !m.deletedAt).length === 2, 'two items committed');
  await peer.locator('.message-bubble.media-album .album-cell').nth(1).waitFor();
  assert.equal(await peer.locator('.message-bubble.media-album').last().locator('.album-cell').count(), 2);
  await owner.context().close();

  // ---- 4. Close the app while an album item is still uploading; reopen and it completes.
  const context = await browser.newContext({ viewport: { width: 1100, height: 860 }, locale: 'fa-IR', serviceWorkers: 'block' });
  let again = await open(demo.owner, { keep: 'on', context });
  await again.route('**/transfers/alb_*_1?*', (route) => (route.request().method() === 'POST' ? new Promise(() => {}) : route.continue()));
  await again.locator('.media-picker').setInputFiles(files(raw).slice(0, 2));
  await again.locator('#cp-album-caption').fill('بعد از بازکردن');
  await again.locator('#cp-album-send').click();
  await again.locator('.cp-album-pending').waitFor();
  await until(async () => (await again.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('chapar-albums-v1:')).length)) === 1, 'album kept');
  await until(async () => (await again.evaluate(async () => (await window.ChaparVault.jobs()).length)) === 2, 'items kept');
  await again.close();
  again = await open(demo.owner, { keep: 'on', context });
  await again.locator('.message-bubble.media-album', { hasText: 'بعد از بازکردن' }).waitFor({ timeout: 30000 });
  await until(async () => (await albumsOf(demo.peer)).filter((m) => m.text === 'بعد از بازکردن').length === 1, 'album after reopen, once');
  await until(async () => (await again.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('chapar-albums-v1:')).length)) === 0, 'descriptor cleared');
  await context.close();

  assert.deepEqual(issues, []);
  console.log('Albums: sheet + reorder + caption, failed item retried once, grid on both sides, video in place, album delete, remove-failed-and-send, resume after reopen.');
} finally {
  await browser.close();
  await demo.close();
}
