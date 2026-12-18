// 1.16: screen sharing in a video call, between two real Chrome peers. The "screen" is a magenta canvas,
// so the other side can tell it apart from the fake camera's test pattern.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const browser = await chromium.launch({
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const contexts = [];
const pages = [];
const errors = [];

async function servePage(route) {
  const path = new URL(route.request().url()).pathname;
  const types = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
  const extension = path.split('.').pop();
  const body = path.endsWith('.js')
    ? await readFile('public/calls.js')
    : path.endsWith('.css')
      ? await readFile('public/style.css')
      : '<!doctype html><html dir="rtl"><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><div id="mount"></div><p id="status"></p><script src="/calls.js"></script></html>';
  await route.fulfill({ contentType: types[extension] || 'text/html; charset=utf-8', body });
}

const connected = () => [...document.querySelectorAll('dialog p')].some(p => p.textContent.startsWith('تماس برقرار است.'));
const remoteSharing = () => document.querySelector('.call-stage').classList.contains('remote-screen');
const remoteNotSharing = () => !document.querySelector('.call-stage').classList.contains('remote-screen');

// The colour at the centre of the remote video, or null while none is shown.
function centre(page) {
  return page.evaluate(() => {
    const video = document.querySelector('.call-remote');
    if (!video || video.hidden || !video.videoWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0);
    const [r, g, b] = context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
    return { r, g, b };
  });
}
const magenta = pixel => !!pixel && pixel.r > 190 && pixel.g < 90 && pixel.b > 190;

async function waitForColour(page, wanted, label) {
  for (let i = 0; i < 80; i++) {
    if (magenta(await centre(page)) === wanted) return;
    await page.waitForTimeout(250);
  }
  assert.fail(`${label}: ${JSON.stringify(await centre(page))}`);
}

async function call(video) {
  const [caller, callee] = pages;
  await caller.evaluate(withVideo => controller.start(withVideo), video);
  await callee.locator('dialog').waitFor({ state: 'visible' });
  await callee.locator('.call-accept').click();
  for (const page of pages) await page.waitForFunction(connected, {}, { timeout: 30000 });
}

async function hangUp() {
  await pages[0].evaluate(() => controller.reset());
  for (const page of pages) await page.waitForFunction(() => !controller.active());
}

try {
  for (let i = 0; i < 2; i++) {
    const context = await browser.newContext({ permissions: ['microphone', 'camera'], viewport: { width: 900, height: 850 } });
    contexts.push(context);
    await context.route('https://calls.network.workers.dev/**', servePage);
    const page = await context.newPage();
    pages.push(page);
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.exposeFunction('relay', data => pages[1 - i].evaluate(signal => controller.receive(signal), {
      ...data, event: 'call_signal', from: i ? 'bob' : 'alice', expiresAt: Date.now() + 900000,
    }));
    await page.goto('https://calls.network.workers.dev');
    await page.evaluate(side => {
      const NativePeer = RTCPeerConnection;
      window.RTCPeerConnection = class extends NativePeer {
        constructor(options) {
          super({ ...options, iceServers: [] });
        }
      };
      window.screenTracks = [];
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const context = canvas.getContext('2d');
        const paint = () => {
          context.fillStyle = '#ff00ff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        };
        paint();
        setInterval(paint, 100);
        const stream = canvas.captureStream(15);
        screenTracks.push(...stream.getVideoTracks());
        return stream;
      };
      // A synthetic camera (a green canvas with a moving square) instead of the browser's fake device, which
      // can stop on its own when two windows share it; the test is about the screen, not the device.
      const deviceGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        const stream = constraints.audio ? await deviceGetUserMedia({ audio: true }) : new MediaStream();
        if (constraints.video) {
          const canvas = document.createElement('canvas');
          canvas.width = 640;
          canvas.height = 480;
          const context = canvas.getContext('2d');
          let step = 0;
          const paint = () => {
            context.fillStyle = '#0a8f3c';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.fillStyle = '#ffffff';
            context.fillRect((step += 8) % canvas.width, 40, 48, 48);
          };
          paint();
          setInterval(paint, 66);
          stream.addTrack(canvas.captureStream(15).getVideoTracks()[0]);
        }
        return stream;
      };
      window.realGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.controller = ChaparCalls.create({
        getChat: () => ({ id: 'test-dm', type: 'dm' }),
        getUser: () => ({ id: side ? 'bob' : 'alice' }),
        send: data => relay(data),
        mount: document.getElementById('mount'),
        notify: text => { document.getElementById('status').textContent = text; },
      });
    }, i);
  }
  const [alice, bob] = pages;

  // A video call starts on the camera; the caller shares, then stops.
  await call(true);
  await bob.waitForFunction(() => { const video = document.querySelector('.call-remote'); return video && !video.hidden && video.videoWidth > 0; }, {}, { timeout: 15000 });
  assert.equal(magenta(await centre(bob)), false, 'the camera comes first');
  assert.equal(await alice.locator('.call-screen').isVisible(), true, 'a video call offers screen sharing');
  await alice.locator('.call-screen').click();
  await bob.waitForFunction(remoteSharing, {}, { timeout: 10000 });
  await waitForColour(bob, true, 'the other side sees the shared screen');
  assert.equal(await bob.locator('.call-screen-label').isVisible(), true);
  assert.equal(await alice.locator('.call-screen').getAttribute('aria-pressed'), 'true');
  await alice.locator('.call-screen').click();
  await bob.waitForFunction(remoteNotSharing, {}, { timeout: 10000 });
  await waitForColour(bob, false, 'the camera returns after sharing stops');
  assert.equal(await alice.evaluate(() => screenTracks.every(track => track.readyState === 'ended')), true, 'the screen capture stops');
  console.log('ok: the caller shares a screen and returns to the camera');

  // The callee shares; the browser's own "Stop sharing" bar ends the track and the camera returns.
  await bob.locator('.call-screen').click();
  await alice.waitForFunction(remoteSharing, {}, { timeout: 10000 });
  await waitForColour(alice, true, 'the callee can share too');
  await bob.evaluate(() => screenTracks.at(-1).dispatchEvent(new Event('ended')));
  await alice.waitForFunction(remoteNotSharing, {}, { timeout: 10000 });
  await waitForColour(alice, false, 'the camera returns when the browser stops sharing');
  assert.equal(await bob.locator('.call-screen').getAttribute('aria-pressed'), 'false');
  console.log("ok: the callee shares, and the browser's stop bar returns the camera");

  // Hanging up while sharing stops the capture.
  await alice.locator('.call-screen').click();
  await bob.waitForFunction(remoteSharing, {}, { timeout: 10000 });
  await hangUp();
  assert.equal(await alice.evaluate(() => screenTracks.every(track => track.readyState === 'ended')), true, 'hanging up stops the screen capture');
  console.log('ok: hanging up while sharing stops the capture');

  // A voice call has no screen sharing.
  await call(false);
  for (const page of pages) assert.equal(await page.locator('.call-screen').isVisible(), false, 'voice calls do not offer screen sharing');
  await hangUp();
  console.log('ok: voice calls do not offer it');

  // Without a camera, each side keeps the avatar until it shares, and can still share.
  for (const [index, page] of pages.entries()) {
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (constraints.video) throw new DOMException('No camera in this test', 'NotFoundError');
        return realGetUserMedia(constraints);
      };
    });
    await call(true);
    const other = pages[1 - index];
    await other.waitForTimeout(1500);
    assert.equal(await other.locator('.call-remote').isHidden(), true, 'no camera: the other side keeps the avatar, not a black video');
    assert.equal(await page.locator('.call-screen').isVisible(), true, 'no camera: sharing is still offered');
    await page.locator('.call-screen').click();
    await other.waitForFunction(remoteSharing, {}, { timeout: 10000 });
    await waitForColour(other, true, `no camera on the ${index ? 'callee' : 'caller'}: the screen still arrives`);
    await hangUp();
    await page.evaluate(() => { navigator.mediaDevices.getUserMedia = realGetUserMedia; });
  }
  console.log('ok: a side without a camera keeps its avatar and can still share');

  assert.deepEqual(errors, []);
  console.log('Screen sharing passed between two Chrome peers.');
} finally {
  await Promise.all(contexts.map(context => context.close()));
  await browser.close();
}
