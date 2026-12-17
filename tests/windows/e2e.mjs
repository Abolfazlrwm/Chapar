// Drives the Windows app against a real local Worker. Run from this repository, after npm ci in windows/:
//   CHAPAR_PLAYWRIGHT_MODULE=<playwright-core> node tests/windows/e2e.mjs
import { createNavigationFixture } from '../browser/fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
const { _electron } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const fixture = await createNavigationFixture();
const profile = mkdtempSync(join(tmpdir(), 'chapar-windows-'));
const executablePath = process.env.CHAPAR_WINDOWS_EXE || createRequire(resolve('windows/package.json'))('electron');
const app = await _electron.launch({ executablePath, args: [...(process.env.CHAPAR_WINDOWS_EXE ? [] : ['windows']), '--user-data-dir=' + profile] });
const hiddenFlag = page => page.evaluate(() => window.chaparAppHidden);
try {
  const page = await app.firstWindow();
  const frames = [];
  page.on('websocket', socket => { if (socket.url().includes('/api/ws/inbox')) socket.on('framereceived', frame => frames.push(String(frame.payload))); });

  // The setup screen refuses what it must.
  await page.locator('#connect').waitFor();
  await page.locator('#server').fill('http://example.org');
  await page.locator('#connect').click();
  await page.waitForFunction(() => document.getElementById('error').textContent);
  await page.locator('#server').fill('https://127.0.0.1:1');
  await page.locator('#connect').click();
  await page.waitForFunction(() => document.getElementById('error').textContent && !document.getElementById('connect').disabled);
  await page.locator('#use-proxy').check();
  await page.locator('#proxy-host').fill('bad host');
  await page.locator('#proxy-port').fill('1080');
  await page.locator('#server').fill(fixture.origin);
  await page.locator('#connect').click();
  await page.waitForFunction(() => document.getElementById('error').textContent);
  await page.locator('#use-proxy').uncheck();
  console.log('ok: setup refuses a bad server and proxy');

  // Connect, and sign in as the web client would.
  await page.locator('#connect').click();
  await page.waitForURL(url => url.origin === fixture.origin);
  await page.evaluate(account => { localStorage.setItem('chapar_msg_token', account.token); localStorage.setItem('chapar_msg_user', JSON.stringify(account.user)); }, fixture.owner);
  await page.reload();
  await page.locator('.chat-item').first().waitFor();
  assert.equal(await page.evaluate(() => window.Android?.isDesktop), true);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined', 'the page must not reach Node');
  console.log('ok: the web client runs, without Node');

  // The title bar follows the page's theme, and the taskbar button shows unread messages.
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'dark');
  await page.evaluate(() => window.Android.setTheme(true));
  for (let i = 0; i < 20 && (await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)) !== 'light'; i++) await page.waitForTimeout(100);
  assert.equal(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource), 'light');
  await page.evaluate(() => window.Android.setTheme(false));
  await (await app.browserWindow(page)).evaluate(window => {
    globalThis.overlays = [];
    const set = window.setOverlayIcon.bind(window);
    window.setOverlayIcon = (icon, text) => { globalThis.overlays.push(text); return set(icon, text); };
  });
  await page.evaluate(() => window.Android.setUnreadCount(3));
  await page.evaluate(() => window.Android.setUnreadCount(0));
  for (let i = 0; i < 20 && (await (await app.browserWindow(page)).evaluate(() => globalThis.overlays.length)) < 2; i++) await page.waitForTimeout(100);
  const overlays = await (await app.browserWindow(page)).evaluate(() => globalThis.overlays);
  assert.match(overlays[0], /3/); assert.equal(overlays[1], '');
  console.log('ok: theme reaches the title bar, unread reaches the taskbar');

  // 1.15: a running transfer shows on the taskbar button and clears when it is done.
  await (await app.browserWindow(page)).evaluate(window => {
    globalThis.progress = [];
    const set = window.setProgressBar.bind(window);
    window.setProgressBar = (value, options) => { globalThis.progress.push(value); return set(value, options); };
  });
  await page.locator('[data-chat-id="design-team"]').click();
  await page.locator('#message-design-message-3').waitFor();
  await page.locator('.media-picker').setInputFiles({ name: 'windows-transfer.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(3 * 1048576 + 99, 7) });
  await page.locator('.media-send').click();
  await page.locator('.file-note', { hasText: 'windows-transfer.bin' }).waitFor({ timeout: 30000 });
  const taskbar = async () => (await app.browserWindow(page)).evaluate(() => globalThis.progress);
  for (let i = 0; i < 20 && (await taskbar()).at(-1) !== -1; i++) await page.waitForTimeout(250);
  const progress = await taskbar();
  assert.ok(progress.some(value => value > 0 && value <= 1), 'taskbar progress: ' + JSON.stringify(progress));
  assert.equal(progress.at(-1), -1, 'the taskbar clears after the transfer');
  await page.locator('#btn-back-to-chats').click().catch(() => {});
  console.log('ok: a transfer shows on the taskbar and clears');

  // The page stays alive in the tray and knows it is hidden.
  await page.locator('[data-chat-id="fixture-chat-0"]').click();
  await page.locator('.message-bubble').first().waitFor();
  const browserWindow = () => app.browserWindow(page);
  await (await browserWindow()).evaluate(window => window.close());
  await page.waitForFunction(() => window.chaparAppHidden === true);
  assert.equal(await (await browserWindow()).evaluate(window => window.isVisible()), false);
  console.log('ok: closing hides to the tray');

  // A message from someone else reaches the inbox socket while hidden, and Windows shows it.
  await app.evaluate(({ Notification }) => {
    globalThis.shown = [];
    globalThis.lastNotification = null;
    const show = Notification.prototype.show;
    Notification.prototype.show = function () { globalThis.shown.push(this.title); globalThis.lastNotification = this; return show.call(this); };
  });
  const socket = await page.evaluate(({ origin, token }) => new Promise((done, fail) => {
    const ws = new WebSocket(origin.replace('http', 'ws') + '/ws?chatId=design-team', ['chapar.v1', 'chapar.token.' + token]);
    ws.onopen = () => { ws.send(JSON.stringify({ action: 'send_message', chatId: 'design-team', text: 'windows inbox test', clientMsgId: 'cli_windows_test' })); setTimeout(() => { ws.close(); done(true); }, 500); };
    ws.onerror = () => fail(new Error('socket failed'));
  }), { origin: fixture.origin, token: fixture.peer.token });
  assert.equal(socket, true);
  const delivered = () => frames.some(frame => frame.includes('"chatId":"design-team"'));
  for (let i = 0; i < 40 && !delivered(); i++) await page.waitForTimeout(250);
  assert.ok(delivered(), 'inbox frames: ' + frames.join(' | '));
  for (let i = 0; i < 20 && !(await app.evaluate(() => globalThis.shown.length)); i++) await page.waitForTimeout(250);
  assert.equal(await app.evaluate(() => globalThis.shown.length), 1, 'one notification while hidden');
  console.log('ok: a message notifies while hidden');

  await page.evaluate(() => { window.notificationNavigationMarker = true; });
  await app.evaluate(() => globalThis.lastNotification.emit('click'));
  await page.waitForFunction(() => window.chaparAppHidden === false);
  await page.locator('#active-chat-title', { hasText: 'تیم طراحی' }).waitFor();
  assert.equal(await page.evaluate(() => window.notificationNavigationMarker), true, 'notification opens the chat without reloading');
  console.log('ok: clicking the notification opens its chat without reloading');

  // The app's own settings reach the proxy, and Back leaves without saving.
  const address = page.url();
  await page.locator('#btn-main-menu').click();
  assert.match(await page.locator('#btn-menu-server').innerText(), /پروکسی|proxy/i);
  await page.locator('#btn-menu-server').click();
  await page.locator('#use-proxy').waitFor();
  await page.locator('#use-proxy').check();
  await page.locator('#connect').click();
  await page.waitForFunction(() => document.getElementById('error').textContent);
  await page.locator('#back').click();
  await page.waitForURL(url => url.origin === fixture.origin);
  await page.locator('.chat-item').first().waitFor();
  assert.equal(new URL(page.url()).origin, new URL(address).origin);
  await page.locator('#btn-main-menu').click();
  await page.locator('#btn-menu-server').click();
  await page.locator('#use-proxy').waitFor();
  assert.equal(await page.locator('#use-proxy').isChecked(), false, 'Back must not save the proxy');
  await page.locator('#back').click();
  await page.locator('.chat-item').first().waitFor();
  console.log('ok: settings reach the proxy, and Back saves nothing');

  // The menu names the app's version, and the update page can check from inside the app.
  const version = createRequire(resolve('windows/package.json'))('./package.json').version;
  await page.locator('#btn-main-menu').click();
  assert.match(await page.locator('.app-version').innerText(), new RegExp('Windows ' + version.replaceAll('.', '[.]')));
  await page.keyboard.press('Escape');
  await app.evaluate(({ dialog }) => {
    globalThis.answers = [];
    dialog.showMessageBox = async ({ message }) => { globalThis.answers.push(message); return { response: 1 }; };
    dialog.showErrorBox = (title, content) => { globalThis.answers.push(title + ': ' + content); };
  });
  await page.evaluate(() => { document.getElementById('settings-updates').click(); });
  await page.locator('#desktop-update-check').click();
  for (let i = 0; i < 40 && !(await app.evaluate(() => globalThis.answers.length)); i++) await page.waitForTimeout(250);
  assert.equal(await app.evaluate(() => globalThis.answers.length), 1, 'the check must answer');
  await page.locator('#btn-close-feature').click();
  console.log('ok: version and update check inside the app');

  // 1.16: a call may share the screen, but only after the person confirms; Cancel refuses.
  await page.evaluate(() => {
    window.screenResult = null;
    const button = document.createElement('button');
    button.id = 'screen-probe';
    button.textContent = 'screen';
    button.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647';
    // getDisplayMedia needs a click, as it would from the call's share button.
    button.onclick = async () => {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        window.screenResult = stream.getVideoTracks().length === 1 ? 'granted' : 'empty';
        stream.getTracks().forEach(track => track.stop());
      } catch (error) {
        window.screenResult = error.name || 'refused';
      }
    };
    document.body.append(button);
  });
  await app.evaluate(({ dialog }) => {
    globalThis.screenAsks = [];
    globalThis.realMessageBox ||= dialog.showMessageBox;
    dialog.showMessageBox = async (_window, options) => { globalThis.screenAsks.push(options.message); return { response: 0 }; };
  });
  await page.locator('#screen-probe').click();
  await page.waitForFunction(() => window.screenResult);
  assert.equal(await page.evaluate(() => window.screenResult), 'granted');
  assert.equal((await app.evaluate(() => globalThis.screenAsks)).length, 1, 'the person confirms before the screen is shared');
  await page.evaluate(() => { window.screenResult = null; });
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async (_window, options) => ({ response: options.cancelId }); });
  await page.locator('#screen-probe').click();
  await page.waitForFunction(() => window.screenResult);
  assert.notEqual(await page.evaluate(() => window.screenResult), 'granted', 'Cancel refuses');
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = globalThis.realMessageBox; });
  await page.evaluate(() => document.getElementById('screen-probe').remove());
  console.log('ok: screen sharing asks first, and Cancel refuses');

  // Other sites never open inside the app.
  const before = page.url();
  await page.evaluate(() => { location.href = 'https://example.org/'; }).catch(() => {});
  await page.waitForTimeout(800);
  assert.equal(page.url(), before);
  // A file address must not replace the app, which has no back button; the file is offered as a download instead.
  await app.evaluate(({ session }) => {
    globalThis.downloads = [];
    globalThis.downloadProbe = (_event, item) => { globalThis.downloads.push(item.getURL()); item.cancel(); };
    session.defaultSession.on('will-download', globalThis.downloadProbe);
  });
  await page.evaluate(() => { location.href = URL.createObjectURL(new Blob(['hello'], { type: 'text/plain' })); }).catch(() => {});
  for (let i = 0; i < 20 && !(await app.evaluate(() => globalThis.downloads.length)); i++) await page.waitForTimeout(100);
  assert.equal(page.url(), before, 'the app page stays');
  assert.match((await app.evaluate(() => globalThis.downloads))[0] || '', /^blob:/, 'the file is downloaded instead');
  await app.evaluate(({ session }) => session.defaultSession.off('will-download', globalThis.downloadProbe));
  assert.ok(await page.locator('.chat-item').count() > 0, 'the app is still on screen');
  console.log('ok: other sites stay out, and a file address is saved rather than opened');

  // Permissions are for this server only.
  assert.equal(await page.evaluate(() => Notification.permission), 'granted');
  // The window keeps its place for the next start.
  await (await app.browserWindow(page)).evaluate(window => { window.show(); window.setBounds({ x: 120, y: 90, width: 900, height: 640 }); });
  await page.waitForTimeout(300);
  await (await app.browserWindow(page)).evaluate(window => window.close());
  const saved = JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8'));
  const place = window => ({ x: window.x, y: window.y, width: window.width, height: window.height });
  // Electron rounds setBounds by a pixel or two at fractional display scaling (125%, 150%).
  for (const [key, value] of Object.entries({ x: 120, y: 90, width: 900, height: 640 })) {
    assert.ok(Math.abs(saved.window[key] - value) <= 2, `window ${key}: ${saved.window[key]}, expected ${value}`);
  }
  assert.equal(saved.light, false);
  assert.equal(saved.server, fixture.origin, 'the server stays saved beside the window place');
  console.log('ok: the window place is remembered');

  // Starting again must not grow the window, which rounding at fractional scaling would do a few pixels each time.
  // The single-instance lock is free only once the first process has exited.
  const exited = process => process.exitCode !== null || process.signalCode !== null ? Promise.resolve() : new Promise(resolve => process.once('exit', resolve));
  const firstProcess = app.process();
  await app.evaluate(({ app }) => { app.isQuitting = true; app.quit(); }).catch(() => {});
  await app.close().catch(() => {});
  await exited(firstProcess);
  for (let start = 0; start < 2; start++) {
    const again = await _electron.launch({ executablePath, args: [...(process.env.CHAPAR_WINDOWS_EXE ? [] : ['windows']), '--user-data-dir=' + profile] });
    const againProcess = again.process();
    try {
      // Asked of the main process: Playwright can miss a window that opens before it attaches.
      let windows = 0;
      for (let i = 0; i < 100 && !windows; i++) {
        windows = await again.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
        if (!windows) await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(windows, 1, 'the app must open its window');
      await again.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    } finally {
      await again.evaluate(({ app }) => { app.isQuitting = true; app.quit(); }).catch(() => {});
      await again.close().catch(() => {});
      await exited(againProcess);
    }
    const after = JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8'));
    assert.deepEqual(place(after.window), place(saved.window), 'the window must keep its size across starts');
  }
  console.log('ok: the window keeps its size across starts');
  console.log('Windows app passed.');
} finally {
  await app.evaluate(({ app }) => { app.isQuitting = true; app.quit(); }).catch(() => {});
  await app.close().catch(() => {});
  await fixture.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
