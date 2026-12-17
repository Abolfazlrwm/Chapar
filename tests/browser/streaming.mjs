/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Chapar 1.15: music and video start before the whole file arrives, on a slow link.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture();
const browser = await chromium.launch({
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const unit = 1048576;
const issues = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A real 60-second WAV tone, about 2.6 MB.
function wav(seconds = 60, rate = 22050) {
  const samples = seconds * rate;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 9000), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
// The same segmented protocol the app uses, straight to the local Worker.
async function send(account, name, mime, bytes, client) {
  let message = null;
  for (let offset = 0; offset < bytes.length; offset += unit) {
    const part = bytes.subarray(offset, offset + unit);
    const query = new URLSearchParams({ kind: 'file', name, mime, size: String(bytes.length), offset: String(offset) });
    query.set('sha256', createHash('sha256').update(part).digest('hex'));
    const response = await demo.mf.dispatchFetch(`${demo.origin}/api/chats/design-team/transfers/${client}?${query}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + account.token },
      body: part,
    });
    const data = await response.json();
    assert.ok(response.ok, JSON.stringify(data));
    message = data.message || message;
  }
  return message;
}
async function open(account, prefs = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 820 }, locale: 'fa-IR', serviceWorkers: 'block' });
  await context.addInitScript(
    ([account, prefs]) => {
      localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
      localStorage.setItem('chapar_msg_token', account.token);
      localStorage.setItem('chapar_language', 'fa');
      localStorage.setItem('chapar-device-v2', JSON.stringify({ keep: 'off', ...prefs }));
    },
    [account, prefs],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => issues.push(e.message));
  page.requests = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/api/stream/') || /\/media\/[^/]+$/.test(new URL(url).pathname))
      page.requests.push({ url, range: request.headers().range || '' });
  });
  await page.goto(demo.origin);
  await page.locator('.chat-item[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();
  return page;
}
async function slow(page, kbps = 150) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 60,
    downloadThroughput: kbps * 1024,
    uploadThroughput: kbps * 1024,
  });
}
const elapsed = (page) => page.evaluate(() => document.querySelector('.cc-timeline .cc-note')?.textContent || '');
try {
  const song = wav();
  const sent = await send(demo.owner, 'آهنگ آزمایشی.wav', 'audio/wav', song, 'stream-song');
  assert.ok(sent?.id);

  // ---- Music on a 150 KB/s link: the whole file needs ~17 s, playback starts within seconds.
  const peer = await open(demo.peer);
  await slow(peer);
  const row = peer.locator(`#message-${sent.id} .file-row`);
  await row.waitFor();
  const started = Date.now();
  await row.locator('.file-play').click();
  await peer.locator('#cc-now').waitFor();
  await peer.waitForFunction(() => /[1-9]/.test(document.querySelector('.cc-timeline .cc-note')?.textContent || ''), {}, { timeout: 12000 });
  const firstSound = Date.now() - started;
  assert.ok(firstSound < 9000, 'playback started after ' + firstSound + ' ms');
  const streamed = peer.requests.filter((r) => r.url.includes('/api/stream/'));
  assert.ok(streamed.length >= 1, 'played from the stream address');
  assert.equal(peer.requests.filter((r) => /\/media\/[^/]+$/.test(new URL(r.url).pathname)).length, 0, 'no whole-file download');
  await peer.locator('#cc-stream-status').waitFor();
  assert.match(await peer.locator('#cc-stream-status').innerText(), /پخش تدریجی|بافر/);
  const buffered = await peer.evaluate(() => getComputedStyle(document.querySelector('.cc-seek-wrap')).getPropertyValue('--buffered'));
  assert.ok(parseFloat(buffered) > 0 && parseFloat(buffered) < 100, 'part of the file is buffered: ' + buffered);

  // ---- Seeking near the end asks only for that part of the file.
  const before = peer.requests.length;
  await peer.locator('#cc-seek').evaluate((input) => {
    input.value = '930';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await peer.waitForFunction(() => {
    const [minutes, seconds] = (document.querySelector('.cc-timeline .cc-note')?.textContent || '0:0').split(':').map(Number);
    return minutes * 60 + seconds >= 40;
  }, {}, { timeout: 15000 });
  const seeks = peer.requests.slice(before).filter((r) => r.url.includes('/api/stream/'));
  const starts = seeks.map((r) => Number((/bytes=(\d+)-/.exec(r.range) || [])[1] || 0));
  assert.ok(starts.some((start) => start > song.length * 0.6), 'range request near the end: ' + JSON.stringify(seeks.map((r) => r.range)));
  const afterSeek = await elapsed(peer);
  assert.ok(afterSeek, 'playing near the end: ' + afterSeek);
  await peer.locator('#btn-close-feature').click();
  await peer.context().close();

  // ---- "Download the whole file first": no stream address at all.
  const whole = await open(demo.peer, { stream: 'never' });
  await whole.locator(`#message-${sent.id} .file-play`).click();
  await whole.locator('#cc-now').waitFor();
  await whole.waitForFunction(() => /[1-9]/.test(document.querySelector('.cc-timeline .cc-note')?.textContent || ''), {}, { timeout: 15000 });
  assert.equal(whole.requests.filter((r) => r.url.includes('/api/stream/')).length, 0, 'streaming off');
  assert.equal(whole.requests.filter((r) => /\/media\/[^/]+$/.test(new URL(r.url).pathname)).length, 1, 'one whole download');
  await whole.context().close();

  // ---- Video: a recorded WebM streams into the viewer.
  const recorder = await open(demo.owner);
  let recorded = [];
  for (let attempt = 0; attempt < 4 && recorded.length < 600_000; attempt++) recorded = await recorder.evaluate(async () => {
      // The first recorder of a fresh browser sometimes delivers nothing; the caller tries again.
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
      const paint = canvas.getContext('2d');
      const stream = canvas.captureStream(30);
      const chunks = [];
      const media = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 6_000_000 });
      media.ondataavailable = (event) => event.data.size && chunks.push(event.data);
      let frame = 0;
      const timer = setInterval(() => {
        const image = paint.createImageData(640, 360);
        for (let i = 0; i < image.data.length; i += 4) {
          image.data[i] = (i + frame * 7) % 255;
          image.data[i + 1] = Math.random() * 255;
          image.data[i + 2] = (frame * 11) % 255;
          image.data[i + 3] = 255;
        }
        paint.putImageData(image, 0, 0);
        frame++;
      }, 33);
      media.start(250);
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await new Promise((resolve) => {
        media.onstop = resolve;
        media.stop();
      });
      clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks, { type: 'video/webm' });
      return [...new Uint8Array(await blob.arrayBuffer())];
    });
  const webm = Buffer.from(recorded);
  assert.ok(webm.length > 600_000, 'recorded video size ' + webm.length);
  const clip = await send(demo.owner, 'کلیپ.webm', 'video/webm', webm, 'stream-clip');
  await recorder.context().close();
  const viewer = await open(demo.peer);
  await viewer.locator(`#message-${clip.id} .file-row[data-kind="video"] .file-play`).click();
  await viewer.locator('dialog.cp-video-viewer video.cp-video').waitFor();
  await viewer.waitForFunction(() => {
    const video = document.querySelector('dialog.cp-video-viewer video');
    return video && video.src.includes('/api/stream/') && video.readyState >= 2 && video.videoWidth > 0;
  });
  await viewer.locator('dialog.cp-video-viewer .cp-video-head button').click();
  await viewer.locator('dialog.cp-video-viewer').waitFor({ state: 'detached' });
  await viewer.context().close();

  assert.deepEqual(issues, []);
  console.log(
    `Music streamed on 150 KB/s and played after ${firstSound} ms (whole file ~17 s), seek fetched only the tail, "never" downloads once, WebM video streamed into the viewer.`,
  );
} finally {
  await browser.close();
  await demo.close();
}
