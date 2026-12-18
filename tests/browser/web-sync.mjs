// Exercise the actual UI, local Worker and two independent browser observers.
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const fixture = await createNavigationFixture({
  outboundService: async () => new Response('Local sandbox', { status: 503 }),
});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});
const errors = [];
const sockets = [];
async function post(account, path, body, method = 'POST') {
  const response = await fixture.mf.dispatchFetch(fixture.origin + path, {
    method,
    headers: { Authorization: 'Bearer ' + account.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert(response.ok, 'Unexpected status for ' + path + ': ' + response.status);
  return response.json();
}
async function room(id) {
  const response = await fixture.mf.dispatchFetch(fixture.origin + '/ws?chatId=' + id, {
    headers: {
      Upgrade: 'websocket',
      'Sec-WebSocket-Protocol': 'chapar.v1, chapar.token.' + fixture.peer.token,
    },
  });
  assert.equal(response.status, 101);
  response.webSocket.accept();
  sockets.push(response.webSocket);
  return response.webSocket;
}
async function tab(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  page.on('pageerror', (e) => errors.push(e.message));
  const reads = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith('/api/') && response.request().method() === 'GET') {
      reads.push({ path, status: response.status() });
    }
  });
  await page.goto(fixture.origin);
  await page.locator('#chats-list [data-chat-id="design-team"]').waitFor();
  await page.waitForFunction(() => window.stats.ready === 1);
  return { page, reads };
}
try {
  assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(fixture.origin).hostname));
  await post(fixture.owner, '/api/chats/design-team/preferences', { muted: true }, 'PATCH');
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 390, height: 810 },
  });
  await context.addInitScript((account) => {
    // Sign each tab in once: a tab reloads when another tab signs out, and must then stay signed out.
    if (!sessionStorage.getItem('chapar-test-seeded')) {
      sessionStorage.setItem('chapar-test-seeded', '1');
      localStorage.setItem('chapar_msg_token', account.token);
      localStorage.setItem('chapar_msg_user', JSON.stringify(account.user));
    }
    const PlatformSocket = window.WebSocket;
    window.stats = { ready: 0, closed: 0, unavailable: false };
    window.WebSocket = class extends PlatformSocket {
      constructor(address, protocols) {
        const sync = new URL(address).pathname === '/api/ws/sync';
        if (sync && window.stats.unavailable) throw new Error('Local transport unavailable');
        super(address, protocols);
        if (sync) {
          window.webObserver = this;
          this.addEventListener('message', ({ data }) => {
            if (data === 'ready') window.stats.ready++;
          });
          this.addEventListener('close', () => {
            window.stats.closed++;
          });
        }
      }
    };
  }, fixture.owner);
  const first = await tab(context);
  const second = await tab(context);
  const { page, reads } = first;
  const group = await room('design-team');
  function message(id) {
    group.send(
      JSON.stringify({
        action: 'send_message',
        chatId: 'design-team',
        clientMsgId: 'web-test-' + id,
        text: 'sync-' + id,
      }),
    );
  }
  const preview = (view) => view.locator('#chat-preview-design-team');
  await page.waitForTimeout(900);
  reads.length = 0;
  for (let index = 0; index < 4; index++) message(index);
  for (const item of [first, second]) {
    await preview(item.page).filter({ hasText: 'sync-3' }).waitFor({ timeout: 5500 });
  }
  const burst = reads.filter((r) => r.path === '/api/chats').length;
  assert(burst >= 1 && burst <= 2, 'Changes should converge in at most two reads');
  await page.evaluate(() => {
    window.chaparAppHidden = true;
  });
  await page.waitForTimeout(500);
  reads.length = 0;
  message(4);
  await preview(second.page).filter({ hasText: 'sync-4' }).waitFor();
  await page.waitForTimeout(5300);
  assert.deepEqual(
    reads.filter(
      (r) =>
        r.path === '/api/chats' || r.path === '/api/calls/incoming' || r.path.startsWith('/api/secure/'),
    ),
    [],
  );
  assert(!(await preview(page).innerText()).includes('sync-4'));
  await page.evaluate(() => {
    window.chaparAppHidden = false;
    window.dispatchEvent(new Event('chapar-app-visibility'));
  });
  await preview(page).filter({ hasText: 'sync-4' }).waitFor();
  const dm = await post(fixture.peer, '/api/chats', { targetUserId: fixture.owner.user.id });
  const caller = await room(dm.id);
  const signal = (kind) =>
    caller.send(
      JSON.stringify({ action: 'call_signal', chatId: dm.id, callId: 'web-call', video: false, kind }),
    );
  signal('invite');
  await page.locator('dialog.call-dialog').waitFor({ timeout: 5000 });
  signal('end');
  await page.locator('dialog.call-dialog').waitFor({ state: 'hidden', timeout: 5000 });
  await page.waitForTimeout(700);
  reads.length = 0;
  await page.evaluate(() => {
    window.stats.unavailable = true;
    window.webObserver.close();
  });
  await page.waitForFunction(() => window.stats.closed === 1);
  message(5);
  await preview(page).filter({ hasText: 'sync-5' }).waitFor({ timeout: 8000 });
  assert(
    reads.some((r) => r.path === '/api/calls/incoming'),
    'Lost socket must restore the call check',
  );
  const validated = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/chats' && r.status() === 304,
    { timeout: 7500 },
  );
  await validated;
  assert((await preview(page).innerText()).includes('sync-5'));
  await page.evaluate(() => {
    window.stats.unavailable = false;
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
  });
  await page.waitForFunction(() => window.stats.ready === 2);
  await page.waitForTimeout(800);
  await post(fixture.owner, '/api/auth/logout', {});
  for (const current of [first.page, second.page]) {
    await current.locator('#auth-overlay').waitFor();
    await current.waitForFunction(() => window.stats.closed === window.stats.ready);
    assert(await current.evaluate(() => !localStorage.getItem('chapar_msg_token')));
  }
  await page.waitForTimeout(1700);
  assert.equal(await page.evaluate(() => window.stats.ready), 2);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      tabs: 2,
      burstMessages: 4,
      burstReads: burst,
      hiddenPolls: 0,
      muted: true,
      callInviteAndCancel: true,
      offlineFallback: true,
      unchangedStatus: 304,
      closedOnLogout: 2,
    }),
  );
} finally {
  for (const socket of sockets) {
    try {
      socket.close();
    } catch {
      /* already closed */
    }
  }
  await browser.close();
  await fixture.close();
}
