/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// 1.16.1: a camera that stops on its own during a video call (unplugged, taken by another app, switched off
// by the system) opens again in the same video channel. If it can't, the person is told and the camera
// button opens it again. A camera that stops during a screen share returns when sharing stops.
// A device ending a track is simulated by stop() followed by an "ended" event, as the browser would fire it.
// When the camera can't open, one more try follows 2.5 seconds later before the person is told.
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
const LOST = 'دوربین قطع شد؛ برای تلاش دوباره «روشن کردن دوربین» را بزنید.';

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

// Frames decoded from the other side's video, which grow only while a live camera or screen is sent.
const framesDecoded = page => page.evaluate(async () => {
  let frames = 0;
  for (const report of (await peers.at(-1).getStats()).values()) {
    if (report.type === 'inbound-rtp' && report.kind === 'video') frames += report.framesDecoded || 0;
  }
  return frames;
});

async function waitForFreshFrames(page, label) {
  const before = await framesDecoded(page);
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(250);
    if (await framesDecoded(page) > before + 5) return;
  }
  assert.fail(`${label}: no new video frames arrived`);
}

// The camera track the video channel sends now, if any.
const sentCamera = page => page.evaluate(() => {
  const transceiver = peers.at(-1).getTransceivers().find(item => item.receiver.track?.kind === 'video');
  const track = transceiver?.sender.track;
  return track ? { id: track.id, state: track.readyState, enabled: track.enabled, label: track.label } : null;
});

// The device ends the newest camera: the browser stops the track and fires "ended".
const dropCamera = page => page.evaluate(() => {
  const track = cameraTracks.at(-1);
  track.stop();
  track.dispatchEvent(new Event('ended'));
  return track.id;
});

async function waitForNewCamera(page, oldId, label) {
  for (let i = 0; i < 60; i++) {
    const track = await sentCamera(page);
    if (track && track.id !== oldId && track.state === 'live') return track;
    await page.waitForTimeout(250);
  }
  assert.fail(`${label}: ${JSON.stringify(await sentCamera(page))}`);
}

const button = page => page.locator('.call-camera');

async function call() {
  const [caller, callee] = pages;
  await caller.evaluate(() => controller.start(true));
  await callee.locator('dialog').waitFor({ state: 'visible' });
  await callee.locator('.call-accept').click();
  for (const page of pages) await page.waitForFunction(connected, {}, { timeout: 30000 });
  try {
    await callee.waitForFunction(() => {
      const video = document.querySelector('.call-remote');
      return video && !video.hidden && video.videoWidth > 0;
    }, {}, { timeout: 20000 });
  } catch (error) {
    for (const [name, page] of [['caller', caller], ['callee', callee]]) {
      console.log(name, JSON.stringify(await page.evaluate(() => ({
        cameras: cameraTracks.map(track => track.readyState + (track.muted ? '/muted' : '')),
        sent: peers.at(-1)?.getTransceivers().map(item => `${item.receiver.track?.kind}:${item.sender.track?.readyState || 'none'}:${item.currentDirection}`),
        remote: { hidden: document.querySelector('.call-remote')?.hidden, width: document.querySelector('.call-remote')?.videoWidth },
        status: document.getElementById('status').textContent,
      }))));
    }
    throw error;
  }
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
      window.peers = [];
      window.RTCPeerConnection = class extends NativePeer {
        constructor(options) {
          super({ ...options, iceServers: [] });
          peers.push(this);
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
      // A synthetic camera (a green canvas with a moving square) that never stops on its own, so only the
      // test decides when the device ends it. Every camera opened is kept, and a switch makes it unavailable.
      window.cameraTracks = [];
      window.cameraBroken = false;
      const realGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      const openCamera = () => {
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
        return canvas.captureStream(15).getVideoTracks()[0];
      };
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (constraints.video && cameraBroken) throw new DOMException('The camera is in use by another app', 'NotReadableError');
        const stream = constraints.audio ? await realGetUserMedia({ audio: true }) : new MediaStream();
        if (constraints.video) {
          const track = openCamera();
          cameraTracks.push(track);
          stream.addTrack(track);
        }
        return stream;
      };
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

  // 1. The camera stops on its own: it opens again in the same channel and the other side keeps seeing it.
  await call();
  const firstCamera = await sentCamera(alice);
  await dropCamera(alice);
  const reopened = await waitForNewCamera(alice, firstCamera.id, 'the camera opens again by itself');
  assert.equal(await alice.evaluate(() => peers.length), 1, 'no new connection for a reopened camera');
  assert.equal(await button(alice).innerText(), 'خاموش کردن دوربین');
  assert.equal(await alice.locator('.call-self').isVisible(), true, 'the own preview returns');
  await waitForFreshFrames(bob, 'the other side sees the reopened camera');
  console.log('ok: a camera that stops on its own opens again in the same channel');

  // 2. A camera that is back within seconds returns on the second try, without bothering the person.
  await alice.evaluate(() => {
    cameraBroken = true;
    document.getElementById('status').textContent = '';
  });
  await dropCamera(alice);
  await alice.waitForTimeout(1200);
  assert.equal(await alice.locator('.call-self').isHidden(), true, 'the frozen own preview hides at once');
  await alice.evaluate(() => { cameraBroken = false; });
  const secondTry = await waitForNewCamera(alice, reopened.id, 'the second try opens the camera');
  assert.notEqual(await alice.locator('#status').innerText(), LOST, 'no message when the second try works');
  assert.equal(await alice.locator('.call-self').isVisible(), true);
  await waitForFreshFrames(bob, 'the other side sees the camera from the second try');
  console.log('ok: a camera that is back within seconds returns on the second try');

  // 3. When it can't open again, the person is told, and the camera button opens it later.
  await alice.evaluate(() => { cameraBroken = true; });
  await dropCamera(alice);
  await alice.waitForFunction(lost => document.getElementById('status').textContent === lost, LOST, { timeout: 10000 });
  assert.equal(await button(alice).innerText(), 'روشن کردن دوربین');
  assert.equal(await button(alice).getAttribute('aria-pressed'), 'true');
  assert.equal(await alice.locator('.call-self').isHidden(), true, 'no frozen own preview');
  await alice.evaluate(() => { cameraBroken = false; });
  await button(alice).click();
  await waitForNewCamera(alice, secondTry.id, 'the camera button opens the camera again');
  assert.equal(await button(alice).innerText(), 'خاموش کردن دوربین');
  await waitForFreshFrames(bob, 'the other side sees the camera opened from the button');
  console.log('ok: if it cannot open again, the person is told and the button reopens it');

  // 4. A camera the person turned off stays off: no camera access until they turn it on.
  await button(alice).click();
  assert.equal(await button(alice).innerText(), 'روشن کردن دوربین');
  const opened = await alice.evaluate(() => cameraTracks.length);
  const offCamera = await sentCamera(alice);
  assert.equal(offCamera.enabled, false);
  await dropCamera(alice);
  await alice.waitForTimeout(1500);
  assert.equal(await alice.evaluate(() => cameraTracks.length), opened, 'a camera turned off is not reopened by itself');
  assert.equal(await button(alice).innerText(), 'روشن کردن دوربین');
  await button(alice).click();
  await waitForNewCamera(alice, offCamera.id, 'turning the camera on opens it again');
  assert.equal(await button(alice).innerText(), 'خاموش کردن دوربین');
  console.log('ok: a camera turned off stays off until the person turns it on');

  // 5. The camera stops during a screen share: the screen keeps going, and the camera returns afterwards.
  await alice.locator('.call-screen').click();
  await bob.waitForFunction(remoteSharing, {}, { timeout: 10000 });
  await waitForColour(bob, true, 'the screen is shared');
  const beforeShareDrop = await alice.evaluate(() => cameraTracks.length);
  await dropCamera(alice);
  await alice.waitForFunction(count => cameraTracks.length > count && cameraTracks.at(-1).readyState === 'live', beforeShareDrop, { timeout: 10000 });
  await bob.waitForTimeout(1000);
  assert.equal(magenta(await centre(bob)), true, 'the screen keeps going while the camera reopens');
  await alice.locator('.call-screen').click();
  await bob.waitForFunction(() => !document.querySelector('.call-stage').classList.contains('remote-screen'), {}, { timeout: 10000 });
  await waitForColour(bob, false, 'the reopened camera returns after sharing');
  const afterShare = await sentCamera(alice);
  assert.equal(afterShare.state, 'live');
  await waitForFreshFrames(bob, 'the other side sees the camera after sharing');
  console.log('ok: a camera that stops during a share returns when sharing stops');

  // 6. A camera that keeps dropping waits for the person after three tries instead of looping.
  await hangUp();
  await call();
  let last = await sentCamera(alice);
  for (let attempt = 1; attempt <= 3; attempt++) {
    await dropCamera(alice);
    last = await waitForNewCamera(alice, last.id, `automatic try ${attempt}`);
  }
  const beforeFourth = await alice.evaluate(() => cameraTracks.length);
  await dropCamera(alice);
  await alice.waitForFunction(lost => document.getElementById('status').textContent === lost, LOST, { timeout: 10000 });
  await alice.waitForTimeout(1000);
  assert.equal(await alice.evaluate(() => cameraTracks.length), beforeFourth, 'no fourth automatic try');
  assert.equal(await button(alice).innerText(), 'روشن کردن دوربین');
  await button(alice).click();
  await waitForNewCamera(alice, last.id, 'the button still reopens it');
  console.log('ok: a camera that keeps dropping waits for the person after three tries');

  // 7. Hanging up releases every camera opened during the call, and the screen capture.
  await hangUp();
  for (const page of pages) {
    assert.equal(await page.evaluate(() => cameraTracks.every(track => track.readyState === 'ended')), true, 'every camera is released');
    assert.equal(await page.evaluate(() => screenTracks.every(track => track.readyState === 'ended')), true, 'the screen capture is released');
  }
  console.log('ok: hanging up releases every camera');

  assert.deepEqual(errors, []);
  console.log('Camera recovery passed between two Chrome peers.');
} finally {
  await Promise.all(contexts.map(context => context.close()));
  await browser.close();
}
