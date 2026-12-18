/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture({
  outboundService: async () => new Response('local', { status: 503 }),
});
const browser = await chromium.launch({
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const issues = [];
async function open(account, width) {
  const page = await browser.newPage({
    viewport: { width, height: 845 },
    locale: 'fa-IR',
    permissions: ['microphone', 'camera'],
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => issues.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.addInitScript((account) => {
    localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
    localStorage.setItem('chapar_msg_token', account.token);
    localStorage.setItem('chapar_language', 'fa');
    localStorage.setItem(
      'chapar-studio-v1:' + account.user.id,
      JSON.stringify({ localMode: true, prefs: { mode: 'dark', accent: 'amber' } }),
    );
    // A synthetic camera (a green canvas with a moving square) instead of the browser's fake device, which
    // can stop on its own when two windows share it; the test is about RTP quality, not the device.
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
    const NativePeer = RTCPeerConnection;
    window.RTCPeerConnection = class extends NativePeer {
      constructor(options) {
        super({ ...options, iceServers: [] });
        window.activePeer = this;
      }
      async getStats() {
        if (!window.mockLink) return super.getStats();
        const poor = window.mockLink === 'poor';
        return new Map([
          [
            'test',
            {
              type: 'candidate-pair',
              nominated: true,
              state: 'succeeded',
              currentRoundTripTime: poor ? 1.12 : 0.09,
              availableOutgoingBitrate: poor ? 61000 : 1600000,
            },
          ],
        ]);
      }
    };
    // Only the local sampling clock is accelerated. Native RTP and signalling run in real time.
    const nativeInterval = setInterval;
    window.setInterval = (fn, ms, ...args) => nativeInterval(fn, ms === 3500 ? 350 : ms, ...args);
    window.receivedBytes = async (kind) => {
      const report = await NativePeer.prototype.getStats.call(window.activePeer);
      let total = 0;
      for (const r of report.values())
        if (r.type === 'inbound-rtp' && r.kind === kind) total += r.bytesReceived;
      return total;
    };
  }, account);
  await page.goto(demo.origin);
  await page.locator('.chat-item').first().waitFor();
  return page;
}
try {
  const res = await demo.mf.dispatchFetch(demo.origin + '/api/chats', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + demo.owner.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUserId: demo.peer.user.id }),
  });
  const { id } = await res.json();
  const a = await open(demo.owner, 390),
    b = await open(demo.peer, 1024);
  await a.locator(`.chat-item[data-chat-id="${id}"]`).click();
  await a.waitForFunction(() => document.querySelector('#status-text').textContent === 'متصل به سرور');
  await a.getByRole('button', { name: 'تماس تصویری', exact: true }).click();
  await b.locator('.call-accept').click();
  const tier = (value) => a.locator(`.cq-panel[data-tier="${value}"][data-applied="true"]`).waitFor();
  const videoState = () =>
    a.evaluate(() => {
      const sender = activePeer.getSenders().find((s) => s.track?.kind === 'video');
      const { active, maxBitrate } = sender.getParameters().encodings[0];
      return { active, maxBitrate, enabled: sender.track.enabled };
    });
  await tier(2);
  await b.waitForFunction(
    async () => (await receivedBytes('video')) > 0 && (await receivedBytes('audio')) > 0,
  );
  await a.locator('#cq-mode').selectOption('data');
  await tier(1);
  assert.equal((await videoState()).maxBitrate, 150000);
  await a.locator('#cq-mode').selectOption('voice');
  await tier(0);
  assert.equal((await videoState()).active, false);
  await a.locator('#cq-mode').selectOption('auto');
  await tier(2);
  assert.equal((await videoState()).active, true);
  await a.evaluate(() => (window.mockLink = 'poor'));
  await tier(0);
  assert.equal((await videoState()).active, false);
  const before = await b.evaluate(() => receivedBytes('audio'));
  await b.waitForFunction(async (n) => (await receivedBytes('audio')) > n, before);
  await a.locator('.call-microphone').click();
  await a.locator('.call-camera').click();
  await a.evaluate(() => (window.mockLink = 'good'));
  await tier(1);
  await tier(2);
  assert.equal((await videoState()).enabled, false);
  assert.equal(
    await a.evaluate(() => activePeer.getSenders().find((s) => s.track?.kind === 'audio').track.enabled),
    false,
  );
  await a.locator('.call-microphone').click();
  await a.locator('.call-camera').click();
  const resumed = await b.evaluate(() => receivedBytes('video'));
  await b.waitForFunction(async (n) => (await receivedBytes('video')) > n, resumed);
  await a.evaluate(() => (window.mockLink = null));
  await a.waitForTimeout(750);
  if (process.env.CHAPAR_QA) await a.screenshot({ path: join(process.env.CHAPAR_QA, 'fa-call.png') });
  assert.ok(
    await a.locator('.call-dialog').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  );
  await a.getByRole('button', { name: 'پایان تماس', exact: true }).click();
  await b.locator('.call-dialog').waitFor({ state: 'hidden' });
  assert.equal(await a.locator('.cq-panel').isVisible(), false);
  assert.deepEqual(issues, []);
  console.log(
    'Direct two-peer local WebRTC: data ceiling, manual audio-only, simulated impairment with real audio bytes, gradual recovery, mute preservation and video restart passed.',
  );
} finally {
  await browser.close();
  await demo.close();
}
