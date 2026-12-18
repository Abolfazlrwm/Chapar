/*! Chapar accounts · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Several accounts on one device, like Telegram. Exactly one is open at a time. Switching
// reloads the app as the other account, so no message, draft, cache entry, transfer or
// notification of one account can remain in memory or on screen for another. Data kept on
// the device is stored under each account's own id. Only the open account's token is used
// for its requests; the others are only asked for their unread totals, all in one request.
(() => {
  'use strict';
  const KEY = 'chapar_accounts_v1';
  const ADDING = 'chapar_adding_account';
  const MAX = 5;
  const POLL_MS = 4 * 60_000;
  const en = (() => {
    try {
      return localStorage.getItem('chapar_language') === 'en';
    } catch {
      return false;
    }
  })();
  const t = (fa, english) => (en ? english : fa);
  const num = (n) => Number(n).toLocaleString(en ? 'en-US' : 'fa-IR');
  const listeners = new Set();
  const valid = (row) =>
    row && typeof row.id === 'string' && row.id && typeof row.token === 'string' && row.token && typeof row.username === 'string';
  function read() {
    try {
      const rows = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(rows) ? rows.filter(valid).slice(0, MAX) : [];
    } catch {
      return [];
    }
  }
  function write(rows) {
    try {
      localStorage.setItem(KEY, JSON.stringify(rows.slice(0, MAX)));
    } catch {
      return false;
    }
    mirror(rows);
    for (const fn of listeners) fn();
    return true;
  }
  const activeUser = () => {
    try {
      return JSON.parse(localStorage.getItem('chapar_msg_user') || 'null');
    } catch {
      return null;
    }
  };
  const activeToken = () => {
    try {
      return localStorage.getItem('chapar_msg_token') || '';
    } catch {
      return '';
    }
  };
  function activate(row) {
    localStorage.setItem('chapar_msg_token', row.token);
    localStorage.setItem(
      'chapar_msg_user',
      JSON.stringify({ id: row.id, username: row.username, displayName: row.displayName, createdAt: row.createdAt || 0 }),
    );
  }
  // Labels (never tokens) for the service worker, so a notification can say which account it is for.
  function mirror(rows) {
    try {
      const request = indexedDB.open('chapar-shell', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('accounts');
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('accounts', 'readwrite');
        tx.objectStore('accounts').put(
          rows.map((row) => ({ id: row.id, label: row.displayName || '@' + row.username })),
          'list',
        );
        tx.oncomplete = () => db.close();
      };
    } catch {}
  }
  /** Adds or refreshes an account; the order of the list never jumps. */
  function remember(token, user, touch = true) {
    if (!token || !user?.id) return;
    const rows = read();
    const at = rows.findIndex((row) => row.id === user.id);
    const old = at >= 0 ? rows[at] : null;
    const row = {
      id: user.id,
      username: String(user.username || old?.username || ''),
      displayName: String(user.displayName || user.username || old?.displayName || ''),
      createdAt: user.createdAt || old?.createdAt || 0,
      avatar: old?.avatar || '',
      token,
      addedAt: old?.addedAt || Date.now(),
      usedAt: touch ? Date.now() : old?.usedAt || Date.now(),
      unread: old?.unread || 0,
      tag: old?.token === token ? old?.tag || '' : '',
      needsLogin: false,
    };
    if (at >= 0) rows[at] = row;
    else if (rows.length < MAX) rows.push(row);
    else return false;
    return write(rows);
  }
  // ---- Boot, before the app reads its session: a notification may ask for another account. ----
  (function boot() {
    try {
      const params = new URLSearchParams(location.search);
      const wanted = params.get('account');
      if (wanted) {
        const row = read().find((entry) => entry.id === wanted && !entry.needsLogin);
        if (row && activeUser()?.id !== wanted) activate(row);
        params.delete('account');
        const rest = params.toString();
        history.replaceState(null, '', location.pathname + (rest ? '?' + rest : ''));
      }
      const user = activeUser(),
        token = activeToken();
      if (user?.id && token) remember(token, user, false);
    } catch {}
  })();

  function others() {
    const id = activeUser()?.id;
    return read().filter((row) => row.id !== id);
  }
  function overlay(text) {
    const veil = document.createElement('div');
    veil.className = 'cp-account-veil';
    veil.setAttribute('role', 'status');
    veil.textContent = text;
    document.body.append(veil);
  }
  /** Opens another account. Everything of the current one leaves memory with the reload. */
  function switchTo(id, { chat } = {}) {
    const row = read().find((entry) => entry.id === id);
    if (!row) return false;
    if (row.needsLogin) {
      beginAdd({ username: row.username });
      return true;
    }
    const current = activeUser();
    if (current?.id && activeToken()) remember(activeToken(), current, false);
    activate(row);
    const rows = read();
    const at = rows.findIndex((entry) => entry.id === id);
    if (at >= 0) {
      rows[at].usedAt = Date.now();
      write(rows);
    }
    overlay(t('رفتن به حساب ', 'Opening ') + (row.displayName || '@' + row.username) + '…');
    const target = '/' + (chat ? '?chat=' + encodeURIComponent(chat) : '');
    setTimeout(() => location.replace(target), 60);
    return true;
  }
  /** Shows the sign-in screen for one more account; the current one stays signed in. */
  function beginAdd({ username } = {}) {
    if (read().length >= MAX && !username) {
      alert(t('روی هر دستگاه حداکثر ۵ حساب می‌توانید داشته باشید.', 'Up to 5 accounts per device.'));
      return false;
    }
    const current = activeUser();
    if (current?.id && activeToken()) {
      remember(activeToken(), current, false);
      localStorage.setItem(ADDING, current.id);
    }
    // The current session is not revoked: it simply stops being the open one.
    localStorage.removeItem('chapar_msg_token');
    localStorage.removeItem('chapar_msg_user');
    window.Android?.clearAuthToken?.();
    location.replace('/?add-account=1' + (username ? '&username=' + encodeURIComponent(username) : ''));
    return true;
  }
  function adding() {
    try {
      const id = localStorage.getItem(ADDING);
      return id ? read().find((row) => row.id === id) || null : null;
    } catch {
      return null;
    }
  }
  function cancelAdd() {
    const previous = adding();
    localStorage.removeItem(ADDING);
    if (previous && !previous.needsLogin) {
      activate(previous);
      location.replace('/');
      return true;
    }
    return false;
  }
  /** After a successful sign-in on the login screen. */
  function signedIn(token, user) {
    try {
      localStorage.removeItem(ADDING);
    } catch {}
    remember(token, user, true);
  }
  /** Removes an account from this device's list; returns the account to open next, if any. */
  function forget(id) {
    const rows = read().filter((row) => row.id !== id);
    write(rows);
    return rows.filter((row) => !row.needsLogin).sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0))[0] || null;
  }
  function expired(id) {
    const rows = read();
    const row = rows.find((entry) => entry.id === id);
    if (!row) return;
    row.needsLogin = true;
    row.unread = 0;
    write(rows);
  }
  function profile(id, patch) {
    const rows = read();
    const row = rows.find((entry) => entry.id === id);
    if (!row) return;
    let changed = false;
    for (const key of ['displayName', 'username', 'avatar']) {
      if (typeof patch[key] === 'string' && patch[key] !== row[key]) {
        row[key] = key === 'avatar' && patch[key].length > 48_000 ? '' : patch[key];
        changed = true;
      }
    }
    if (changed) write(rows);
  }
  // Deletes everything this device kept for an account (it is being signed out from here).
  async function purge(id) {
    for (const key of [
      'chapar_msg_outbox_' + id,
      'chapar_msg_drafts_' + id,
      'chapar-desk-v1:' + id,
      'chapar-albums-v1:' + id,
      'chapar-studio-v1:' + id,
      'chapar.expression.pack.1.' + id,
      'chapar_push_off:' + id,
      'chapar_notification_prompt_closed:' + id,
    ]) {
      try {
        localStorage.removeItem(key);
      } catch {}
    }
    await window.ChaparVault?.purge(id).catch?.(() => {});
  }
  /** Signs an account that is not open out of this device: its session ends on the server too. */
  async function signOut(id) {
    const row = read().find((entry) => entry.id === id);
    if (!row || row.id === activeUser()?.id) return false;
    const headers = { Authorization: 'Bearer ' + row.token, 'Content-Type': 'application/json' };
    if (!row.needsLogin) {
      await fetch('/api/push', { method: 'DELETE', headers }).catch(() => {});
      const response = await fetch('/api/auth/logout', { method: 'POST', headers, body: '{}' }).catch(() => null);
      if (response && !response.ok && response.status !== 401)
        throw new Error(t('خروج از سرور تأیید نشد؛ اینترنت را بررسی کنید.', 'The server did not confirm the sign-out; check the connection.'));
      if (!response) throw new Error(t('خروج از سرور تأیید نشد؛ اینترنت را بررسی کنید.', 'The server did not confirm the sign-out; check the connection.'));
    }
    await purge(id);
    forget(id);
    return true;
  }

  // ---- Unread totals of the accounts that are not open ----
  let polling = null,
    lastPoll = 0,
    timer = 0;
  async function poll(force = false) {
    const list = others().filter((row) => !row.needsLogin);
    if (!list.length || navigator.onLine === false) return;
    if (!force && Date.now() - lastPoll < 30_000) return;
    if (polling) return polling;
    lastPoll = Date.now();
    polling = (async () => {
      try {
        const response = await fetch('/api/chapar/unread', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accounts: list.map((row) => ({ token: row.token, tag: row.tag || '' })) }),
        });
        if (!response.ok) return;
        const { results } = await response.json();
        const rows = read();
        list.forEach((row, index) => {
          const result = results?.[index];
          const target = rows.find((entry) => entry.id === row.id);
          if (!target || !result) return;
          if (result.status === 'expired') {
            target.needsLogin = true;
            target.unread = 0;
          } else if (result.userId === target.id) {
            target.tag = result.tag || '';
            if (result.status === 'ok') target.unread = Number(result.total) || 0;
          }
        });
        write(rows);
      } catch {
        /* The next poll tries again. */
      } finally {
        polling = null;
      }
    })();
    return polling;
  }
  function startPolling() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !window.chaparAppHidden) poll();
    }, POLL_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') poll();
    });
    setTimeout(() => poll(true), 4000);
  }

  // ---- Interface: the list at the top of the main menu, and the sign-in screen ----
  const initial = (row) => (row.displayName || row.username || '?').trim().charAt(0).toUpperCase();
  function avatar(row) {
    const node = document.createElement('span');
    node.className = 'cp-account-avatar';
    if (row.avatar && /^data:image\/(png|webp);base64,/.test(row.avatar)) {
      const img = document.createElement('img');
      img.src = row.avatar;
      img.alt = '';
      node.append(img);
    } else node.textContent = initial(row);
    let hue = 0;
    for (const char of row.id) hue = (hue * 31 + char.charCodeAt(0)) % 360;
    node.style.setProperty('--avatar-hue', String(hue));
    return node;
  }
  function renderMenu(menu, { close } = {}) {
    if (!menu) return;
    let block = menu.querySelector('#cp-accounts');
    if (!block) {
      block = document.createElement('div');
      block.id = 'cp-accounts';
      block.className = 'cp-accounts';
      block.setAttribute('role', 'group');
      block.setAttribute('aria-label', t('حساب‌ها', 'Accounts'));
      block.dataset.noI18n = '';
      menu.prepend(block);
    }
    const current = activeUser();
    block.replaceChildren();
    for (const row of read()) {
      const mine = row.id === current?.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'menu-item cp-account' + (mine ? ' current' : '');
      item.setAttribute('role', 'menuitem');
      item.dataset.account = row.id;
      const copy = document.createElement('span');
      copy.className = 'cp-account-copy';
      const name = document.createElement('bdi');
      name.className = 'cp-account-name';
      name.textContent = row.displayName || row.username;
      const handle = document.createElement('small');
      handle.textContent = row.needsLogin ? t('نیاز به ورود دوباره', 'Sign in again') : '@' + row.username;
      copy.append(name, handle);
      item.append(avatar(row), copy);
      if (mine) {
        const check = document.createElement('span');
        check.className = 'cp-account-check';
        check.textContent = '✓';
        check.setAttribute('aria-label', t('حساب باز', 'Open account'));
        item.append(check);
        item.setAttribute('aria-current', 'true');
      } else if (row.unread) {
        const badge = document.createElement('span');
        badge.className = 'cp-account-unread';
        badge.textContent = row.unread > 99 ? t('۹۹+', '99+') : num(row.unread);
        badge.setAttribute('aria-label', num(row.unread) + t(' پیام نخوانده', ' unread'));
        item.append(badge);
      }
      item.addEventListener('click', () => {
        if (mine) return;
        close?.();
        switchTo(row.id);
      });
      const wrap = document.createElement('div');
      wrap.className = 'cp-account-row';
      wrap.append(item);
      if (!mine) {
        const out = document.createElement('button');
        out.type = 'button';
        out.className = 'cp-account-out';
        out.textContent = '×';
        out.title = t('خروج این حساب از این دستگاه', 'Sign this account out of this device');
        out.setAttribute('aria-label', out.title + ' · ' + (row.displayName || row.username));
        out.addEventListener('click', async (event) => {
          event.stopPropagation();
          if (!confirm(t('«' + (row.displayName || row.username) + '» از این دستگاه خارج شود؟ پیش‌نویس‌ها و فایل‌های نگه‌داشته‌شدهٔ آن هم پاک می‌شود.', 'Sign "' + (row.displayName || row.username) + '" out of this device? Its drafts and kept files are deleted too.'))) return;
          try {
            await signOut(row.id);
            renderMenu(menu, { close });
          } catch (error) {
            alert(error.message);
          }
        });
        wrap.append(out);
      }
      block.append(wrap);
    }
    if (read().length < MAX) {
      const add = document.createElement('button');
      add.type = 'button';
      add.id = 'cp-account-add';
      add.className = 'menu-item cp-account-add';
      add.setAttribute('role', 'menuitem');
      add.innerHTML = '<span class="cp-account-plus" aria-hidden="true">+</span>';
      add.append(document.createTextNode(t('افزودن حساب', 'Add account')));
      add.addEventListener('click', () => {
        close?.();
        beginAdd();
      });
      block.append(add);
    }
  }
  // A dot on the menu button when another account has unread messages.
  function paintBadge(buttonNode) {
    if (!buttonNode) return;
    const total = others().reduce((sum, row) => sum + (row.needsLogin ? 0 : row.unread || 0), 0);
    buttonNode.classList.toggle('cp-has-accounts-unread', total > 0);
    buttonNode.dataset.accountsUnread = total ? String(total) : '';
  }
  // The sign-in screen: a way back to the account that was open, and the other saved accounts.
  function renderLogin(card) {
    if (!card) return;
    card.querySelector('#cp-login-accounts')?.remove();
    const previous = adding();
    const saved = read().filter((row) => row.id !== activeUser()?.id);
    if (!previous && !saved.length) return;
    const box = document.createElement('div');
    box.id = 'cp-login-accounts';
    box.className = 'cp-login-accounts';
    box.dataset.noI18n = '';
    const heading = document.createElement('p');
    heading.textContent = previous ? t('افزودن حساب تازه', 'Add another account') : t('حساب‌های این دستگاه', 'Accounts on this device');
    box.append(heading);
    for (const row of saved) {
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'cp-login-account';
      pick.dataset.account = row.id;
      const label = document.createElement('bdi');
      label.textContent = (row.displayName || row.username) + (row.needsLogin ? t(' · نیاز به ورود', ' · sign in') : '');
      pick.append(avatar(row), label);
      pick.addEventListener('click', () => {
        if (row.needsLogin) {
          const field = document.getElementById('input-username');
          if (field) {
            field.value = row.username;
            document.getElementById('input-password')?.focus();
          }
          return;
        }
        localStorage.removeItem(ADDING);
        activate(row);
        location.replace('/');
      });
      box.append(pick);
    }
    if (previous) {
      const back = document.createElement('button');
      back.type = 'button';
      back.id = 'cp-login-back';
      back.className = 'quiet-button cp-login-back';
      back.textContent = t('بازگشت به ', 'Back to ') + (previous.displayName || '@' + previous.username);
      back.addEventListener('click', cancelAdd);
      box.append(back);
    }
    card.prepend(box);
    const username = new URLSearchParams(location.search).get('username');
    if (username) {
      const field = document.getElementById('input-username');
      if (field && !field.value) field.value = username;
    }
  }
  // Another tab switched, signed in or signed out: this tab must not keep showing the old account.
  // A new session reloads as that account; a sign-out ends the session here at once, as the server would,
  // without touching the shared storage that the other tab may already be filling with the next account.
  addEventListener('storage', (event) => {
    if (event.key !== 'chapar_msg_token') return;
    const now = activeToken();
    if (now === (event.oldValue || '')) return;
    if (now) location.replace('/');
    else dispatchEvent(new Event('chapar-signed-out'));
  });

  window.ChaparAccounts = {
    list: read,
    others,
    has: (id) => read().some((row) => row.id === id),
    remember,
    signedIn,
    switchTo,
    beginAdd,
    cancelAdd,
    adding,
    forget,
    expired,
    profile,
    purge,
    signOut,
    poll,
    startPolling,
    renderMenu,
    renderLogin,
    paintBadge,
    observe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
})();
