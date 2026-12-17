/*! Chapar albums · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Several photos and videos at once, like Telegram: pick, preview, reorder, remove, add one
// caption, then send. Every item travels on its own (resumable, verified, retried alone) and
// waits on the server; one commit turns them all into messages together, exactly once.
(() => {
  'use strict';
  const en = window.ChaparI18n?.language === 'en';
  const t = (fa, english) => (en ? english : fa);
  const MiB = 1048576;
  const MAX_ITEMS = 10;
  const MAX_TOTAL = 100 * MiB;
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const num = (n) => Number(n).toLocaleString(en ? 'en-US' : 'fa-IR');
  const size = (bytes) =>
    bytes < MiB
      ? num(Math.max(1, Math.round(bytes / 1024))) + t(' کیلوبایت', ' KB')
      : (bytes / MiB).toLocaleString(en ? 'en-US' : 'fa-IR', { maximumFractionDigits: 1 }) + t(' مگابایت', ' MB');
  const clock = (ms) => {
    const s = Math.round(ms / 1000);
    return num(Math.floor(s / 60)) + ':' + num(s % 60).padStart(2, en ? '0' : '۰');
  };
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, className, onClick) => {
    const node = el('button', className, label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  };

  // A blurred 24-pixel preview, about one kilobyte, shown before the real photo arrives.
  function tinyPreview(source, width, height) {
    try {
      const scale = 24 / Math.max(width, height, 1);
      const canvas = el('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      let data = canvas.toDataURL('image/webp', 0.5);
      if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/jpeg', 0.5);
      return data.length <= 3500 ? data : '';
    } catch {
      return '';
    }
  }
  function videoFacts(file) {
    return new Promise((resolve) => {
      const video = el('video');
      const url = URL.createObjectURL(file);
      let done = false;
      const finish = (facts) => {
        if (done) return;
        done = true;
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
        resolve(facts);
      };
      video.muted = true;
      video.preload = 'auto';
      video.playsInline = true;
      video.addEventListener('loadeddata', () => {
        try {
          video.currentTime = Math.min(0.2, (video.duration || 1) / 2);
        } catch {
          capture();
        }
      });
      const capture = () => {
        const w = video.videoWidth || 16,
          h = video.videoHeight || 9;
        let thumb = '';
        try {
          const canvas = el('canvas');
          const scale = Math.min(1, 480 / Math.max(w, h));
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
          thumb = canvas.toDataURL('image/jpeg', 0.7);
        } catch {}
        finish({ w, h, d: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0, p: tinyPreview(video, w, h), thumb });
      };
      video.addEventListener('seeked', capture, { once: true });
      video.addEventListener('error', () => finish({ w: 0, h: 0, d: 0, p: '', thumb: '' }));
      setTimeout(() => finish({ w: video.videoWidth || 0, h: video.videoHeight || 0, d: 0, p: '', thumb: '' }), 6000);
      video.src = url;
    });
  }
  async function imageFacts(file) {
    try {
      const bitmap = await createImageBitmap(file);
      const facts = { w: bitmap.width, h: bitmap.height, d: 0, p: tinyPreview(bitmap, bitmap.width, bitmap.height) };
      bitmap.close?.();
      return facts;
    } catch {
      return { w: 0, h: 0, d: 0, p: '' };
    }
  }
  const kindOf = (file) =>
    IMAGE_TYPES.includes(file.type) ? 'image' : /^video\//.test(file.type) ? 'video' : 'file';

  window.ChaparAlbum = {
    create({ transfers, getChat, canPost, notify, shrink, edit, single, sendText, commit, accept, scope, keep, replyTo, changed }) {
      const albums = new Map();
      const listeners = new Set();
      const storageKey = () => 'chapar-albums-v1:' + (scope() || '');
      const emit = () => {
        for (const fn of listeners) fn();
        changed?.();
      };
      // Album descriptors (never the files) survive a reopen only with the keep-transfers consent.
      function save() {
        if (!scope()) return;
        try {
          const rows = [...albums.values()]
            .filter((album) => album.scope === scope())
            .map((album) => ({
              id: album.id,
              chatId: album.chatId,
              scope: album.scope,
              caption: album.caption,
              replyToId: album.replyToId || '',
              createdAt: album.createdAt,
              items: album.items.map(({ client, index, kind, mime, name, size, w, h, d, p, state }) => ({
                client, index, kind, mime, name, size, w, h, d, p, removed: state === 'removed',
              })),
            }));
          if (keep() === 'on' && rows.length) localStorage.setItem(storageKey(), JSON.stringify(rows));
          else localStorage.removeItem(storageKey());
        } catch {}
      }

      // ---------- The picking sheet ----------
      let sheet = null;
      async function compose(files) {
        const chat = getChat();
        if (!chat || !canPost()) return;
        const list = [...files].filter((file) => file && file.size);
        if (!list.length) return;
        if (sheet) {
          await sheet.add(list);
          return;
        }
        sheet = openSheet(chat);
        await sheet.add(list);
      }
      function openSheet(chat) {
        const state = { items: [], group: true, compress: true };
        const dialog = el('dialog', 'cp-album-sheet');
        dialog.dataset.noI18n = '';
        dialog.setAttribute('aria-label', t('ارسال چند عکس و ویدئو', 'Send photos and videos'));
        const head = el('div', 'cp-album-head');
        const heading = el('strong', 'cp-album-title');
        const close = button(t('بستن', 'Close'), 'quiet-button', () => dialog.close());
        head.append(heading, close);
        const destination = el('p', 'cp-album-destination');
        const destinationName = el('bdi');
        destinationName.textContent = chat.title || '';
        destination.append(t('مقصد: ', 'To: '), destinationName);
        const grid = el('div', 'cp-album-items');
        grid.setAttribute('role', 'list');
        const options = el('div', 'cp-album-options');
        const group = el('label', 'cp-album-option');
        const groupBox = el('input');
        groupBox.type = 'checkbox';
        groupBox.checked = true;
        groupBox.id = 'cp-album-group';
        group.append(groupBox, el('span', '', t('ارسال عکس‌ها و ویدئوها به‌صورت آلبوم', 'Send photos and videos as an album')));
        const compress = el('label', 'cp-album-option');
        const compressBox = el('input');
        compressBox.type = 'checkbox';
        compressBox.checked = true;
        compressBox.id = 'cp-album-compress';
        compress.append(compressBox, el('span', '', t('کوچک‌کردن عکس‌ها برای اینترنت ضعیف', 'Shrink photos for slow connections')));
        options.append(group, compress);
        const caption = el('textarea', 'cp-album-caption');
        caption.id = 'cp-album-caption';
        caption.dir = 'auto';
        caption.maxLength = 4000;
        caption.rows = 2;
        caption.placeholder = t('توضیح (اختیاری)', 'Caption (optional)');
        const note = el('p', 'cp-album-note');
        note.setAttribute('role', 'status');
        const picker = el('input');
        picker.type = 'file';
        picker.multiple = true;
        picker.accept = 'image/*,video/*';
        picker.hidden = true;
        const more = button(t('افزودن', 'Add more'), 'quiet-button', () => picker.click());
        more.id = 'cp-album-add';
        const send = button('', 'btn-primary', () => submit());
        send.id = 'cp-album-send';
        const foot = el('div', 'cp-album-foot');
        foot.append(more, send);
        const body = el('div', 'cp-album-body');
        body.append(destination, grid, options, caption, note);
        dialog.append(head, body, picker, foot);
        document.body.append(dialog);
        groupBox.addEventListener('change', () => {
          state.group = groupBox.checked;
          paint();
        });
        compressBox.addEventListener('change', () => (state.compress = compressBox.checked));
        picker.addEventListener('change', () => {
          const files = [...picker.files];
          picker.value = '';
          add(files);
        });
        dialog.addEventListener('close', () => {
          for (const item of state.items) if (item.url) URL.revokeObjectURL(item.url);
          dialog.remove();
          if (sheet?.dialog === dialog) sheet = null;
        });
        let dragging = -1;
        function move(from, to) {
          if (to < 0 || to >= state.items.length || from === to) return;
          const [item] = state.items.splice(from, 1);
          state.items.splice(to, 0, item);
          paint();
          grid.querySelectorAll('.cp-album-card')[to]?.querySelector('.cp-album-move')?.focus();
        }
        function paint() {
          const count = state.items.length;
          heading.textContent = t('ارسال ', 'Send ') + num(count) + t(' مورد', count === 1 ? ' item' : ' items');
          // No dot next to the count: in Persian digits a dot reads as zero (۰).
          send.textContent = t('ارسال', 'Send');
          send.disabled = !count;
          const total = state.items.reduce((sum, item) => sum + item.file.size, 0);
          const media = state.items.filter((item) => item.kind !== 'file').length;
          const files = count - media;
          const lines = [size(total)];
          if (state.group && media > MAX_ITEMS)
            lines.push(t('هر آلبوم حداکثر ۱۰ مورد دارد؛ بقیه در آلبوم بعدی می‌روند.', 'Albums hold up to 10 items; the rest go in another album.'));
          if (state.group && files && media)
            lines.push(t('فایل‌های غیر از عکس و ویدئو جداگانه فرستاده می‌شوند.', 'Files other than photos and videos are sent separately.'));
          note.textContent = lines.join(' · ');
          grid.replaceChildren();
          state.items.forEach((item, index) => {
            const card = el('div', 'cp-album-card');
            card.setAttribute('role', 'listitem');
            card.draggable = true;
            card.dataset.kind = item.kind;
            const visual = el('div', 'cp-album-visual');
            if (item.kind === 'image' && item.url) {
              const img = el('img');
              img.src = item.url;
              img.alt = item.file.name;
              img.decoding = 'async';
              visual.append(img);
            } else if (item.kind === 'video' && item.thumb) {
              const img = el('img');
              img.src = item.thumb;
              img.alt = item.file.name;
              visual.append(img, el('span', 'cp-album-badge', '▶ ' + (item.d ? clock(item.d) : '')));
            } else visual.append(el('span', 'cp-album-fileicon', '📎'));
            if (item.edited) visual.append(el('span', 'cp-album-edited', t('ویرایش‌شده', 'Edited')));
            const label = el('div', 'cp-album-label');
            const name = el('bdi', '', item.file.name);
            label.append(name, el('small', '', size(item.file.size)));
            const actions = el('div', 'cp-album-actions');
            // In a right-to-left list "earlier" is to the right, so the arrows follow the reading direction.
            const back = button(en ? '‹' : '›', 'cp-album-move', () => move(index, index - 1));
            back.setAttribute('aria-label', t('جابه‌جایی به قبل', 'Move earlier'));
            back.disabled = index === 0;
            const forward = button(en ? '›' : '‹', 'cp-album-move', () => move(index, index + 1));
            forward.setAttribute('aria-label', t('جابه‌جایی به بعد', 'Move later'));
            forward.disabled = index === count - 1;
            const position = el('span', 'cp-album-position', num(index + 1));
            position.setAttribute('aria-hidden', 'true');
            const remove = button('×', 'cp-album-remove', () => {
              if (item.url) URL.revokeObjectURL(item.url);
              state.items.splice(index, 1);
              if (!state.items.length) dialog.close();
              else paint();
            });
            remove.setAttribute('aria-label', t('حذف از فهرست', 'Remove from list'));
            actions.append(back, position, forward);
            if (item.kind === 'image' && edit && item.file.type !== 'image/gif') {
              const change = button('✎', 'cp-album-edit', async () => {
                // The editor always starts from the untouched original and the previous edits.
                const result = await edit(item.original || item.file, item.editState);
                if (!result?.file) return;
                item.original ||= item.file;
                item.file = result.file;
                item.editState = result.state;
                item.edited = result.file !== item.original;
                if (item.url) URL.revokeObjectURL(item.url);
                item.url = URL.createObjectURL(result.file);
                Object.assign(item, await imageFacts(result.file));
                paint();
              });
              change.setAttribute('aria-label', t('ویرایش عکس', 'Edit photo'));
              change.title = change.getAttribute('aria-label');
              visual.append(change);
            }
            remove.title = remove.getAttribute('aria-label');
            visual.append(remove);
            card.append(visual, label, actions);
            card.addEventListener('dragstart', (event) => {
              dragging = index;
              event.dataTransfer?.setData('text/plain', String(index));
              card.classList.add('dragging');
            });
            card.addEventListener('dragend', () => card.classList.remove('dragging'));
            card.addEventListener('dragover', (event) => event.preventDefault());
            card.addEventListener('drop', (event) => {
              event.preventDefault();
              if (dragging >= 0) move(dragging, index);
              dragging = -1;
            });
            grid.append(card);
          });
        }
        async function add(files) {
          for (const file of files) {
            if (state.items.length >= 30) {
              notify(t('در هر بار حداکثر ۳۰ فایل انتخاب کنید.', 'Choose up to 30 files at a time.'));
              break;
            }
            const kind = kindOf(file);
            const limit = kind === 'image' ? 16 * MiB : 32 * MiB;
            if (file.size > limit) {
              notify(t('«' + file.name + '» بیش از حد مجاز است.', '"' + file.name + '" is too large.'));
              continue;
            }
            const item = { file, kind, url: kind === 'image' ? URL.createObjectURL(file) : '', w: 0, h: 0, d: 0, p: '' };
            state.items.push(item);
            paint();
            Object.assign(item, kind === 'image' ? await imageFacts(file) : kind === 'video' ? await videoFacts(file) : {});
            if (dialog.isConnected) paint();
          }
          if (!dialog.open && dialog.isConnected) dialog.showModal();
          if (!state.items.length) dialog.close();
        }
        async function submit() {
          if (!state.items.length) return;
          if (getChat()?.id !== chat.id || !canPost()) {
            note.textContent = t('این گفتگو دیگر باز نیست.', 'This chat is no longer open.');
            return;
          }
          send.disabled = true;
          const items = state.items.slice();
          const text = caption.value.trim();
          const reply = replyTo(chat.id);
          const media = state.group ? items.filter((item) => item.kind !== 'file') : [];
          const loose = state.group ? items.filter((item) => item.kind === 'file') : items;
          dialog.close();
          for (let i = 0; i < media.length; i += MAX_ITEMS) {
            const part = media.slice(i, i + MAX_ITEMS);
            if (part.reduce((sum, item) => sum + item.file.size, 0) > MAX_TOTAL) {
              // Too large for one album: send these one by one instead.
              loose.push(...part);
              continue;
            }
            await start(chat, part, i === 0 ? text : '', i === 0 ? reply : null, state.compress);
          }
          for (const item of loose) await single(item.file, chat.id, state.compress);
          if (text && !media.length) await sendText(chat.id, text);
        }
        const api = { dialog, add };
        return api;
      }

      // ---------- Sending ----------
      async function start(chat, picked, caption, replyToId, compress) {
        const id = 'alb_' + crypto.randomUUID().replace(/-/g, '').slice(0, 22);
        const album = { id, chatId: chat.id, scope: scope(), caption, replyToId: replyToId || '', createdAt: Date.now(), items: [], state: 'sending', error: '' };
        for (const [index, item] of picked.entries()) {
          let file = item.file;
          // An edited photo already has the size chosen in the editor.
          if (item.kind === 'image' && compress && !item.edited) file = await shrink(file);
          const facts = file === item.file ? item : { ...item, ...(await imageFacts(file)) };
          album.items.push({
            client: id + '_' + index,
            index,
            kind: item.kind === 'image' ? 'image' : 'file',
            mime: file.type || 'application/octet-stream',
            name: file.name || (item.kind === 'image' ? 'photo' : 'video'),
            size: file.size,
            w: facts.w || 0,
            h: facts.h || 0,
            d: facts.d || 0,
            p: facts.p || '',
            blob: file,
            state: 'queued',
            error: '',
          });
        }
        albums.set(id, album);
        save();
        emit();
        for (const item of album.items) run(album, item);
      }
      function run(album, item) {
        const query = new URLSearchParams({
          kind: item.kind,
          mime: item.mime,
          durationMs: '0',
          clientMsgId: item.client,
          name: item.name,
          album: album.id,
          albumIndex: String(item.index),
        });
        item.state = 'uploading';
        item.error = '';
        const job = {
          chatId: album.chatId,
          clientMsgId: item.client,
          kind: item.kind,
          mime: item.mime,
          name: item.name,
          durationMs: 0,
          album: { id: album.id, index: item.index },
          createdAt: album.createdAt,
        };
        follow(album, item, transfers.upload(item.blob, job, query));
        emit();
      }
      function follow(album, item, promise) {
        item.state = 'uploading';
        promise.then(
          (result) => {
            if (item.state === 'removed') return;
            if (result?.id) item.message = result;
            item.state = 'staged';
            emit();
            settle(album);
          },
          (error) => {
            if (item.state === 'removed' || !albums.has(album.id)) return;
            if (error?.name === 'AbortError') return;
            item.state = 'failed';
            item.error = error?.message || t('ارسال نشد.', 'Not sent.');
            emit();
          },
        );
      }
      const live = (album) => album.items.filter((item) => item.state !== 'removed');
      async function settle(album, attempt = 0) {
        if (!albums.has(album.id) || album.committing) return;
        const items = live(album);
        if (!items.length) return drop(album);
        if (items.some((item) => item.state !== 'staged')) return;
        album.committing = true;
        album.state = 'committing';
        album.error = '';
        emit();
        try {
          const messages = await commit(album.chatId, album.id, {
            items: items.map(({ client, w, h, d, p }) => ({ client, w, h, d, p })),
            caption: album.caption,
            ...(album.replyToId ? { replyToId: album.replyToId } : {}),
          });
          accept(album.chatId, messages);
          drop(album);
        } catch (error) {
          album.committing = false;
          if (error?.status === 409) {
            // Some staged part expired on the server: send those items again from this device.
            await recheck(album);
            return;
          }
          if (!error?.status && attempt < 3 && navigator.onLine !== false) {
            setTimeout(() => settle(album, attempt + 1), 1500 * 2 ** attempt);
            album.state = 'committing';
            emit();
            return;
          }
          album.state = 'failed';
          album.error = error?.message || t('ثبت آلبوم انجام نشد.', 'The album was not saved.');
          emit();
        }
      }
      async function recheck(album) {
        for (const item of live(album)) {
          const status = await transfers.status?.(album.chatId, item.client).catch(() => null);
          if (status?.message?.id) {
            item.message = status.message;
            item.state = 'staged';
          } else if (status?.staged) item.state = 'staged';
          else if (item.blob) run(album, item);
          else {
            item.state = 'failed';
            item.error = t('این مورد روی این دستگاه نمانده است؛ حذفش کنید.', 'This item is no longer on this device; remove it.');
          }
        }
        emit();
        settle(album);
      }
      function drop(album) {
        albums.delete(album.id);
        save();
        emit();
      }
      function control(albumId, action, index) {
        const album = albums.get(albumId);
        if (!album) return;
        if (action === 'cancel') {
          for (const item of album.items) {
            item.state = 'removed';
            transfers.control(item.client, 'cancel');
            transfers.discard?.(album.chatId, item.client);
          }
          drop(album);
          return;
        }
        if (action === 'commit') {
          album.state = 'sending';
          settle(album);
          return;
        }
        const item = album.items.find((row) => row.index === index);
        if (!item) return;
        if (action === 'retry') {
          if (transfers.job(item.client)?.state === 'failed') {
            item.state = 'uploading';
            transfers.control(item.client, 'retry');
            const promise = transfers.wait(item.client);
            if (promise) follow(album, item, promise);
          } else if (item.blob) run(album, item);
          emit();
        } else if (action === 'remove') {
          item.state = 'removed';
          transfers.control(item.client, 'cancel');
          transfers.discard?.(album.chatId, item.client);
          save();
          emit();
          settle(album);
        }
      }
      // After a reopen: kept item uploads continue in the transfer manager; the album commits when they are done.
      async function restore() {
        if (!scope()) return;
        let rows = [];
        try {
          rows = JSON.parse(localStorage.getItem(storageKey()) || '[]');
        } catch {}
        for (const row of Array.isArray(rows) ? rows : []) {
          if (!row?.id || albums.has(row.id) || row.scope !== scope()) continue;
          const album = { ...row, items: [], state: 'sending', error: '' };
          for (const saved of row.items || []) {
            const item = { ...saved, state: saved.removed ? 'removed' : 'uploading', error: '', blob: null };
            const job = transfers.job(item.client);
            item.blob = job?.blob || null;
            album.items.push(item);
          }
          albums.set(album.id, album);
          for (const item of live(album)) {
            const running = transfers.wait(item.client);
            if (running) {
              follow(album, item, running);
              continue;
            }
            const job = transfers.job(item.client);
            if (job?.state === 'failed') {
              item.state = 'failed';
              item.error = job.error;
              continue;
            }
            if (job?.state === 'paused') continue;
            const status = await transfers.status?.(album.chatId, item.client).catch(() => null);
            if (status?.message?.id) {
              item.message = status.message;
              item.state = 'staged';
            } else if (status?.staged) item.state = 'staged';
            else {
              item.state = 'failed';
              item.error = t('این مورد روی این دستگاه نمانده است؛ حذفش کنید.', 'This item is no longer on this device; remove it.');
            }
          }
          emit();
          settle(album);
        }
      }

      // ---------- The pending album bubble ----------
      function buildPending(albumId) {
        const root = el('div', 'cp-album-pending');
        const grid = el('div', 'cp-album-pending-grid');
        const status = el('p', 'cp-album-status');
        status.setAttribute('role', 'status');
        const caption = el('p', 'cp-album-pending-caption');
        caption.dir = 'auto';
        const actions = el('div', 'cp-album-pending-actions');
        const retry = button(t('ثبت دوباره', 'Try again'), 'cp-album-commit', () => control(albumId, 'commit'));
        const cancel = button(t('لغو آلبوم', 'Cancel album'), 'cp-album-cancel', () => {
          if (confirm(t('ارسال این آلبوم لغو شود؟', 'Cancel sending this album?'))) control(albumId, 'cancel');
        });
        actions.append(retry, cancel);
        root.append(grid, caption, status, actions);
        const urls = new Map(),
          stops = [];
        const tiles = new Map();
        function tile(item) {
          const node = el('div', 'cp-album-tile');
          node.dataset.index = String(item.index);
          const picture = el('div', 'cp-album-tile-image');
          const blob = item.blob || transfers.job(item.client)?.blob;
          if (blob && item.kind === 'image') {
            const url = URL.createObjectURL(blob);
            urls.set(item.client, url);
            picture.style.backgroundImage = `url("${url}")`;
          } else if (item.p) picture.style.backgroundImage = `url("${item.p}")`;
          if (item.kind !== 'image') node.append(el('span', 'cp-album-badge', '▶'));
          const ring = el('div', 'cp-album-ring');
          ring.innerHTML = '<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/><circle class="bar" cx="18" cy="18" r="15" stroke-dasharray="94.25" stroke-dashoffset="94.25"/></svg>';
          const again = button('↻', 'cp-album-tile-retry', () => control(albumId, 'retry', item.index));
          again.setAttribute('aria-label', t('ارسال دوباره', 'Retry'));
          const remove = button('×', 'cp-album-tile-remove', () => control(albumId, 'remove', item.index));
          remove.setAttribute('aria-label', t('حذف از آلبوم', 'Remove from album'));
          node.append(picture, ring, again, remove);
          stops.push(
            transfers.watch(item.client, (view) => {
              const share = view.size ? view.done / view.size : 0;
              ring.querySelector('.bar').setAttribute('stroke-dashoffset', String(94.25 * (1 - share)));
            }),
          );
          tiles.set(item.client, node);
          return node;
        }
        function paint() {
          const album = albums.get(albumId);
          if (!album) return;
          const items = live(album);
          for (const [client, node] of tiles)
            if (!items.some((item) => item.client === client)) {
              node.remove();
              tiles.delete(client);
            }
          for (const item of items) {
            const node = tiles.get(item.client) || tile(item);
            node.dataset.state = item.state;
            node.title = item.error || item.name;
            if (!node.isConnected) grid.append(node);
          }
          grid.dataset.count = String(Math.min(items.length, 4));
          caption.textContent = album.caption || '';
          caption.hidden = !album.caption;
          const staged = items.filter((item) => item.state === 'staged').length;
          const broken = items.filter((item) => item.state === 'failed').length;
          root.dataset.state = album.state;
          status.textContent =
            album.state === 'failed'
              ? album.error
              : album.state === 'committing'
                ? t('ثبت آلبوم…', 'Saving the album…')
                : broken
                  ? t('ارسال ', 'Sending stopped for ') + num(broken) + t(' مورد متوقف شد؛ دوباره بفرستید یا حذفش کنید.', broken === 1 ? ' item; retry or remove it.' : ' items; retry or remove them.')
                  : t('ارسال ', 'Sent ') + num(staged) + t(' از ', ' of ') + num(items.length);
          retry.hidden = album.state !== 'failed';
        }
        listeners.add(paint);
        paint();
        root.cleanup = () => {
          listeners.delete(paint);
          stops.forEach((stop) => stop());
          for (const url of urls.values()) URL.revokeObjectURL(url);
        };
        return root;
      }

      return {
        compose,
        restore,
        buildPending,
        control,
        pending: (chatId) =>
          [...albums.values()]
            .filter((album) => album.scope === scope() && (!chatId || album.chatId === chatId))
            .map((album) => ({ id: album.id, chatId: album.chatId, caption: album.caption, createdAt: album.createdAt, state: album.state, count: live(album).length })),
        items: (albumId) => albums.get(albumId)?.items.map(({ client }) => client) || [],
        /** Removes this account's album descriptors (logout). */
        forget(account) {
          try {
            localStorage.removeItem('chapar-albums-v1:' + account);
          } catch {}
          for (const album of [...albums.values()]) if (album.scope === account) albums.delete(album.id);
          emit();
        },
        observe(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };
    },
  };
})();
