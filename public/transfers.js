/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Uploads and downloads with pause, resume and retry. With the person's consent an
// unfinished transfer is kept on this device (ChaparVault) and continues after the
// app is closed and opened again. A web page cannot transfer while it is closed:
// "continue after reopening" is all a browser can promise. The Android and Windows
// apps keep transferring while hidden. Android can also hand kept jobs to WorkManager.
(() => {
  'use strict';
  const unit = 1048576;
  const DAY = 86400000;
  const KEEP_UPLOAD = 7 * DAY;
  const KEEP_DOWNLOAD = 7 * DAY;
  const KEEP_READY = 3 * DAY;
  const en = window.ChaparI18n?.language === 'en';
  const t = (fa, english) => (en ? english : fa);
  const interrupted = () => new DOMException(t('انتقال لغو شد.', 'Transfer cancelled.'), 'AbortError');
  const failed = () =>
    Error(t('انتقال کامل نشد. دوباره تلاش کنید.', 'Transfer incomplete. Please retry.'));
  const invalid = () =>
    Object.assign(Error(t('پاسخ سرور با فایل مطابقت ندارد.', 'File metadata mismatch.')), {
      permanent: true,
    });
  const digest = async (blob) => {
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  };
  const percent = (job) =>
    Math.floor((100 * job.done) / Math.max(1, job.size)).toLocaleString(en ? 'en-US' : 'fa-IR') +
    (en ? '%' : '٪');
  const STATES = {
    paused: () => t('متوقف', 'Paused'),
    offline: () => t('در انتظار اینترنت', 'Waiting for connection'),
    retry: () => t('تلاش دوباره', 'Retrying'),
    sending: () => t('ارسال', 'Sending'),
    receiving: () => t('دریافت', 'Receiving'),
    queued: () => t('در صف', 'Queued'),
    failed: () => t('ناموفق', 'Failed'),
    ready: () => t('آماده', 'Ready'),
    restoring: () => t('ادامه پس از بازگشایی', 'Resuming after reopen'),
  };
  function describe(job) {
    return (STATES[job.state] || STATES.queued)() + ' · ' + percent(job);
  }
  const ACTIVE = new Set(['sending', 'receiving', 'retry', 'offline', 'queued', 'restoring']);

  window.ChaparTransfers = {
    create({
      auth,
      permitted,
      expired,
      scope = () => '',
      keep = () => 'off',
      ask = () => {},
      delivered = () => {},
      slots = () => 2,
      vault = window.ChaparVault,
    }) {
      const jobs = new Map(),
        subscribers = new Set(),
        watchers = new Map(),
        waiting = [];
      let running = 0,
        asked = false,
        restored = '',
        nativeTimer = 0;
      const persistent = () => keep() === 'on' && !!vault?.available();
      const vaultId = (account, direction, key) => account + '|' + direction + '|' + key;

      function info(job) {
        return {
          key: job.key,
          name: job.name,
          chatId: job.chatId,
          clientMsgId: job.clientMsgId,
          messageId: job.messageId,
          kind: job.kind,
          mime: job.mime,
          state: job.state,
          status: describe(job),
          size: job.size,
          done: job.done,
          source: !!job.source,
          paused: !!job.paused,
          error: job.error || '',
          restored: !!job.restored,
          persisted: !!job.persisted,
          automatic: !!job.automatic,
          createdAt: job.createdAt,
          durationMs: job.durationMs || 0,
          album: job.album || null,
          blob: job.source ? job.blob : null,
        };
      }
      // Background state for the native shells: Android shows it in its ongoing
      // notification, Windows on the taskbar button.
      let nativeCount = 0,
        nativeAt = 0;
      function nativeState() {
        if (!window.Android?.setTransferState) return;
        const send = () => {
          nativeTimer = 0;
          const live = [...jobs.values()].filter((j) => !j.native && !j.automatic && !j.cancelled && ACTIVE.has(j.state));
          const size = live.reduce((sum, j) => sum + j.size, 0);
          const done = live.reduce((sum, j) => sum + j.done, 0);
          nativeCount = live.length;
          nativeAt = Date.now();
          try {
            window.Android.setTransferState(live.length, size ? Math.round((100 * done) / size) : 0);
          } catch {}
        };
        const count = [...jobs.values()].filter((j) => !j.native && !j.automatic && !j.cancelled && ACTIVE.has(j.state)).length;
        // A start or an end is reported at once; progress at most once a second.
        if (count !== nativeCount) {
          clearTimeout(nativeTimer);
          send();
        } else if (!nativeTimer && count) {
          nativeTimer = setTimeout(send, Math.max(0, 1000 - (Date.now() - nativeAt)));
        }
      }
      const report = (job, force = false) => {
        if (!force && performance.now() - (job.reported || 0) < 120 && job.done !== job.size) return;
        job.reported = performance.now();
        if (!job.cancelled) job.onUpdate?.(describe(job), job.paused);
        const view = info(job);
        for (const fn of watchers.get(job.key) || []) fn(view);
        for (const fn of subscribers) fn();
        nativeState();
      };
      function record(job) {
        const now = Date.now();
        const life = job.source ? KEEP_UPLOAD : job.state === 'ready' ? KEEP_READY : KEEP_DOWNLOAD;
        return {
          id: job.id,
          scope: job.scope,
          server: location.origin,
          direction: job.source ? 'up' : 'down',
          key: job.key,
          chatId: job.chatId,
          clientMsgId: job.clientMsgId || '',
          messageId: job.messageId || '',
          name: job.name,
          kind: job.kind || '',
          mime: job.mime || '',
          size: job.size,
          done: job.source ? job.done : job.saved || 0,
          durationMs: job.durationMs || 0,
          query: job.query ? job.query.toString() : '',
          msg: job.msg || null,
          album: job.album || null,
          paused: !!job.paused,
          failed: job.state === 'failed' ? job.error || '' : '',
          ready: job.state === 'ready',
          createdAt: job.createdAt,
          updatedAt: now,
          expiresAt: (job.source ? job.createdAt : now) + life,
        };
      }
      // Writes metadata (and an upload's source) once consent exists.
      async function persist(job) {
        if (job.persisted || job.persisting || job.cancelled || !persistent() || !job.scope) return;
        if (!job.source && (job.automatic || job.size < unit)) return;
        job.persisting = true;
        try {
          if (!(await vault.fits(job.size))) {
            job.note = t(
              'فضای این دستگاه برای نگه‌داشتن انتقال کافی نیست؛ با بستن برنامه از ابتدا شروع می‌شود.',
              'Not enough device space to keep this transfer; closing the app restarts it.',
            );
            return;
          }
          if (job.source) await vault.saveSource(record(job), job.blob);
          else {
            await vault.saveJob(record(job));
            // Pieces received before consent are written in order.
            for (const blob of job.parts) queuePiece(job, blob, blob.size);
          }
          if (job.cancelled) {
            await vault.remove(job.id).catch(() => {});
            return;
          }
          job.persisted = true;
          if (canHandOff(job)) {
            job.controller?.abort();
            job.wake?.();
          }
        } catch {
          job.persisted = false;
        } finally {
          job.persisting = false;
        }
      }
      function save(job) {
        if (!job.persisted || job.cancelled) return;
        job.writes = (job.writes || Promise.resolve()).then(() => vault.saveJob(record(job)).catch(() => {}));
      }
      function queuePiece(job, blob, bytes) {
        const index = job.pieceIndex++;
        job.savedTarget = (job.savedTarget || 0) + bytes;
        const target = job.savedTarget;
        job.writes = (job.writes || Promise.resolve()).then(async () => {
          if (job.cancelled) return;
          const row = record(job);
          row.done = target;
          await vault.addPiece(row, index, blob);
          job.saved = target;
        });
        job.writes = job.writes.catch(() => {
          job.persisted = false;
        });
      }
      function forget(job) {
        if (job.native || job.restored) command(job, 'remove');
        if (job.persisted || job.restored) vault?.remove(job.id).catch(() => {});
        job.persisted = false;
      }
      function consent(job) {
        if (job.size < unit || job.automatic || keep() !== 'ask' || asked) return;
        asked = true;
        try {
          ask(info(job));
        } catch {}
      }
      function drop(job) {
        if (jobs.get(job.key) === job) jobs.delete(job.key);
        for (const fn of subscribers) fn();
        nativeState();
      }
      function control(job, action) {
        if (!job || job.cancelled) return;
        if (action === 'cancel') {
          job.cancelled = true;
          job.controller?.abort();
          if (job.source && job.size > unit && auth() === job.account && navigator.onLine !== false) {
            fetch(job.url, {
              method: 'DELETE',
              headers: { Authorization: 'Bearer ' + job.account },
              signal: globalThis.AbortSignal?.timeout?.(12000),
            }).catch(() => {});
          }
          forget(job);
          if (!job.live) drop(job);
          leave(job);
        } else if (action === 'retry') {
          if (job.state !== 'failed' || job.live) return;
          job.retryNative = true;
          job.error = '';
          job.paused = false;
          start(job);
          return;
        } else {
          job.paused = action === 'pause';
          if (job.paused) {
            job.state = 'paused';
            if (job.native) command(job, 'pause');
            job.controller?.abort();
          } else if (job.state === 'paused') {
            if (!job.live) start(job);
            else if (job.native) command(job, 'start');
          }
          save(job);
        }
        job.wake?.();
        report(job, true);
      }
      function guard(job) {
        if (job.suspended) throw Object.assign(interrupted(), { suspended: true });
        if (!job.account || job.account !== auth() || job.cancelled || !permitted(job.chatId, job.messageId))
          throw interrupted();
      }
      function sleep(job, ms) {
        return new Promise((resolve) => {
          const timer = ms ? setTimeout(done, ms) : null;
          function done() {
            clearTimeout(timer);
            job.wake = null;
            resolve();
          }
          job.wake = done;
        });
      }
      for (const event of ['online', 'offline'])
        addEventListener(event, () => {
          for (const job of jobs.values()) {
            if (event === 'offline') job.controller?.abort();
            job.wake?.();
          }
        });
      // Timeout measures silence between reads, not the wall-clock time of a large download.
      async function request(job, url, options, read) {
        guard(job);
        if (job.paused || navigator.onLine === false) throw interrupted();
        const controller = (job.controller = new AbortController());
        let timer;
        const reset = () => {
          clearTimeout(timer);
          timer = setTimeout(() => controller.abort(), 120000);
        };
        reset();
        try {
          const response = await fetch(url, {
            ...options,
            cache: 'no-store',
            signal: controller.signal,
            headers: { ...options.headers, Authorization: 'Bearer ' + job.account },
          });
          if (!response.ok) {
            const body = await response.json().catch(() => null);
            if (response.status === 401 && auth() === job.account) expired();
            const error = body?.error ? Error(body.error) : failed();
            error.permanent = response.status < 500 && response.status !== 408 && response.status !== 429;
            error.status = response.status;
            // The server's own words explain a failure better than a generic message.
            error.server = !!body?.error;
            throw error;
          }
          guard(job);
          return await read(response, reset);
        } finally {
          clearTimeout(timer);
          job.controller = null;
        }
      }
      // A few uploads at once: the server refuses more parallel staging per person.
      function admit(job) {
        if (running < Math.max(1, slots())) {
          running++;
          job.slot = true;
          return Promise.resolve();
        }
        job.state = 'queued';
        report(job, true);
        return new Promise((resolve, reject) => waiting.push({ job, resolve, reject }));
      }
      function leave(job) {
        const index = waiting.findIndex((entry) => entry.job === job);
        if (index >= 0) {
          const [entry] = waiting.splice(index, 1);
          entry.reject(interrupted());
        }
        if (!job.slot) return;
        job.slot = false;
        running--;
        while (waiting.length && running < Math.max(1, slots())) {
          const entry = waiting.shift();
          if (entry.job.cancelled) {
            entry.reject(interrupted());
            continue;
          }
          running++;
          entry.job.slot = true;
          entry.resolve();
        }
      }
      // Only one tab of this browser works on a kept job.
      function exclusive(job, work) {
        if (!job.persisted && !job.restored && !persistent()) return work();
        if (!navigator.locks?.request) return work();
        return navigator.locks.request('chapar-transfer:' + job.id, { ifAvailable: true }, (lock) => {
          if (!lock) {
            const error = Error(t('این انتقال در زبانهٔ دیگری در جریان است.', 'This transfer is running in another tab.'));
            error.elsewhere = true;
            throw error;
          }
          return work();
        });
      }
      // Reattach by account, origin, chat and message. Never give the worker an arbitrary URL.
      const block = 192 * 1024;
      const canHandOff = (job) => window.Android?.transferV1 && persistent() && job.persisted &&
        !job.automatic && !job.webOnly && !job.cancelled && !job.suspended;
      function command(job, action, data = {}) {
        try {
          const request = {
            action, user: job.scope, origin: location.origin, chat: job.chatId,
            key: job.clientMsgId || job.messageId, up: !!job.source, ...data,
          };
          return JSON.parse(window.Android.transferV1(job.account, JSON.stringify(request)));
        } catch {
          return null;
        }
      }
      async function handOff(job) {
        guard(job);
        let status = command(job, 'open', {
          size: job.size, mime: job.mime, query: job.query?.toString() || '',
          album: !!job.album, probe: !!job.restored || !!job.sentBefore,
        });
        if (!status) {
          job.webOnly = true;
          return null;
        }
        job.native = true;
        nativeState();
        if (status.state === 'copy') {
          const source = job.source ? job.blob : new Blob(job.parts);
          for (let offset = status.copied; offset < source.size; offset += block) {
            const bytes = new Uint8Array(await source.slice(offset, offset + block).arrayBuffer());
            guard(job);
            if (job.paused) return null;
            let binary = '';
            for (let i = 0; i < bytes.length; i += 8192)
              binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            if (!command(job, 'write', { offset, bytes: btoa(binary) })) {
              command(job, 'remove');
              job.native = false;
              job.webOnly = true;
              return null;
            }
          }
        }
        if (['paused', 'copy'].includes(status.state) || (status.state === 'failed' && job.retryNative))
          status = command(job, 'start');
        job.retryNative = false;
        while (true) {
          guard(job);
          if (!status) throw failed(); // handoff already happened; never race a second sender
          if (status.state === 'failed') {
            if (status.status === 401) expired();
            throw failed();
          }
          if (status.state === 'complete') break;
          if (job.paused) return null;
          if (status.state === 'paused') throw failed();
          job.state = navigator.onLine === false ? 'offline' : status.state === 'retry' ? 'retry' :
            job.source ? 'sending' : 'receiving';
          job.done = status.done;
          report(job, true);
          await sleep(job, document.hidden ? 3000 : 450);
          guard(job);
          status = command(job, 'status');
        }
        job.done = job.size;
        if (job.source) {
          const message = status.result;
          if (!message || message.chatId !== job.chatId || message.clientMsgId !== job.clientMsgId ||
              !(message.id || (job.album && message.staged))) throw invalid();
          return message;
        }
        // Copy only the missing suffix. Commit a reopened download to the vault before releasing it.
        let offset = job.parts.reduce((sum, blob) => sum + blob.size, 0);
        while (offset < job.size) {
          guard(job);
          const piece = command(job, 'read', { offset });
          if (!piece?.bytes) throw failed();
          const bytes = Uint8Array.from(atob(piece.bytes), (c) => c.charCodeAt(0));
          if (bytes.length > job.size - offset) throw invalid();
          const blob = new Blob([bytes]);
          job.parts.push(blob);
          if (job.orphan) queuePiece(job, blob, bytes.length);
          offset += bytes.length;
          if (offset % (block * 4) === 0) await sleep(job, 1);
        }
        await job.writes;
        guard(job);
        if (job.orphan && job.persisted) command(job, 'remove');
        return new Blob(job.parts, { type: job.mime });
      }
      async function loop(job, step) {
        let errors = 0;
        while (true) {
          guard(job);
          if (!job.paused && canHandOff(job)) {
            const result = await handOff(job);
            if (result) return result;
            guard(job);
          }
          if (job.paused || navigator.onLine === false) {
            job.state = job.paused ? 'paused' : 'offline';
            report(job, true);
            await sleep(job);
            continue;
          }
          job.state = job.source ? 'sending' : 'receiving';
          report(job, true);
          const before = job.done;
          try {
            const result = await step();
            guard(job);
            if (result) return result;
            if (job.done > before) errors = 0;
          } catch (error) {
            guard(job);
            if (job.paused || navigator.onLine === false || canHandOff(job)) continue;
            if (job.done > before) errors = 0;
            if (error.permanent || ++errors > 4) throw error.permanent || error.server ? error : failed();
            job.state = 'retry';
            report(job, true);
            await sleep(job, 450 * 2 ** (errors - 1) + Math.random() * 180);
          }
        }
      }
      // Runs a job until it finishes, fails for good, or is cancelled.
      async function execute(job) {
        job.live = true;
        try {
          if (job.source) await admit(job);
          guard(job);
          const result = await exclusive(job, async () => {
            if (window.Android?.transferV1) await job.saving;
            return loop(job, job.step);
          });
          return result;
        } finally {
          job.live = false;
          if (job.source) leave(job);
        }
      }
      function start(job) {
        jobs.set(job.key, job);
        job.promise = execute(job).then(
          (result) => finish(job, result),
          (error) => fail(job, error),
        );
        report(job, true);
        return job.promise;
      }
      function finish(job, result) {
        if (job.source) {
          // Deliver before dropping the job, so the bubble turns into the message without a gap.
          if (result?.id) delivered(result);
          forget(job);
          drop(job);
          return result;
        }
        if (job.orphan && job.persisted) {
          // Nobody is waiting in this session: keep the finished file for the person to open.
          job.state = 'ready';
          job.done = job.size;
          save(job);
          report(job, true);
          return result;
        }
        forget(job);
        drop(job);
        return result;
      }
      function fail(job, error) {
        if (error?.elsewhere || error?.suspended || job.suspended) {
          drop(job);
          throw error;
        }
        if (job.cancelled || error?.name === 'AbortError') {
          forget(job);
          drop(job);
          throw error?.name === 'AbortError' ? error : interrupted();
        }
        if (job.source) {
          // Keep the failed upload with its retry control; nothing was posted twice.
          job.state = 'failed';
          job.error = error?.message || failed().message;
          save(job);
          report(job, true);
          throw error;
        }
        forget(job);
        drop(job);
        throw error;
      }
      const asJson = async (response) => {
        const data = await response.json();
        if (!data || typeof data !== 'object') throw invalid();
        return data;
      };
      function uploadStep(job, blob, item, query) {
        // Album items are staged even when small; the album commit makes them messages.
        const multipart = blob.size > unit || !!item.album;
        // The first attempt sends data immediately. Query the server only after an ambiguous write.
        let verify = !!item.sentBefore && multipart,
          rewinds = 0;
        return async () => {
          let response;
          if (verify) {
            response = await request(job, job.url, {}, asJson);
            verify = false;
          } else {
            const part = multipart ? blob.slice(job.done, job.done + unit) : blob;
            if (multipart) {
              query.set('size', String(blob.size));
              query.set('offset', String(job.done));
              query.set('sha256', await digest(part));
            }
            verify = multipart;
            job.sentBefore = item.sentBefore = true;
            response = await request(
              job,
              multipart ? `${job.url}?${query}` : job.url,
              { method: 'POST', headers: { 'Content-Type': item.mime }, body: part },
              asJson,
            );
            verify = false;
          }
          if (
            response.message?.id &&
            response.message.chatId === job.chatId &&
            response.message.clientMsgId === item.clientMsgId
          ) {
            job.done = job.size;
            report(job, true);
            return response.message;
          }
          if (response.staged && response.offset === job.size) {
            // An album item waits on the server until the whole album is committed.
            job.done = job.size;
            report(job, true);
            return { staged: true, clientMsgId: item.clientMsgId, chatId: job.chatId };
          }
          const next = response.offset;
          if (
            !multipart ||
            !Number.isSafeInteger(next) ||
            next < 0 ||
            next >= job.size ||
            next % unit ||
            (next <= job.done && ++rewinds > 6)
          )
            throw invalid();
          job.done = next;
          save(job);
        };
      }
      function upload(blob, item, query) {
        const base = `/api/chats/${item.chatId}`;
        const multipart = blob.size > unit || !!item.album;
        const url = multipart ? `${base}/transfers/${item.clientMsgId}` : `${base}/media?${query}`;
        if (jobs.has(item.clientMsgId)) return jobs.get(item.clientMsgId).promise;
        const account = scope();
        const job = {
          id: vaultId(account, 'up', item.clientMsgId),
          scope: account,
          url,
          account: auth(),
          chatId: item.chatId,
          clientMsgId: item.clientMsgId,
          source: true,
          key: item.clientMsgId,
          name: item.name || item.kind,
          kind: item.kind,
          mime: item.mime,
          durationMs: item.durationMs || 0,
          album: item.album || null,
          blob,
          query,
          done: 0,
          size: blob.size,
          state: 'queued',
          createdAt: item.createdAt || Date.now(),
          restored: !!item.restored,
          persisted: !!item.restored,
          onUpdate: item.progress,
        };
        job.step = uploadStep(job, blob, item, query);
        item.control = (action) => control(job, action);
        if (!item.restored) {
          consent(job);
          job.saving = persist(job);
        }
        return start(job);
      }
      async function download(msg, onUpdate, automatic = false) {
        const size = Number(msg.media.size),
          key = msg.chatId + ':' + msg.id;
        if (!Number.isSafeInteger(size) || size < 1 || size > 32 * unit) throw invalid();
        const existing = jobs.get(key);
        if (existing && !existing.source) {
          if (existing.state === 'ready') return take(existing);
          existing.orphan = false;
          if (!existing.live) {
            // A reopened download that waited paused: the tap resumes it.
            existing.paused = false;
            start(existing);
          }
          if (!automatic) {
            existing.automatic = false;
            if (onUpdate) existing.onUpdate = onUpdate;
            report(existing, true);
          }
          const blob = await existing.promise;
          return existing.state === 'ready' ? take(existing) : blob;
        }
        const account = scope();
        const job = downloadJob(
          {
            id: vaultId(account, 'down', key),
            scope: account,
            key,
            msg: {
              id: msg.id,
              chatId: msg.chatId,
              text: msg.text || '',
              media: { kind: msg.media.kind, mime: msg.media.mime, size, durationMs: msg.media.durationMs || 0 },
            },
          },
          automatic,
        );
        job.onUpdate = onUpdate;
        if (!automatic) {
          consent(job);
          job.saving = persist(job);
        }
        return start(job);
      }
      function downloadJob(base, automatic) {
        const msg = base.msg;
        const size = Number(msg.media.size);
        const job = {
          ...base,
          account: auth(),
          chatId: msg.chatId,
          messageId: msg.id,
          name: (msg.text || '').replace(/^(📎|🖼) /, '') || msg.media.kind,
          kind: msg.media.kind,
          mime: msg.media.mime,
          done: base.done || 0,
          saved: base.done || 0,
          savedTarget: base.done || 0,
          pieceIndex: base.pieceIndex || 0,
          parts: base.parts || [],
          size,
          state: 'queued',
          automatic,
          createdAt: base.createdAt || Date.now(),
        };
        const url = `/api/chats/${msg.chatId}/media/${msg.id}`;
        job.url = url;
        // A healthy link uses one GET. Completed bytes stay in this tab (and on the device
        // when kept); a retry resumes exactly at the interrupted byte.
        job.step = () => {
          const headers = job.done ? { Range: `bytes=${job.done}-` } : {};
          return request(job, url, { headers }, async (response, touch) => {
            if (job.done) {
              const expected = `bytes ${job.done}-${size - 1}/${size}`;
              if (response.status !== 206 || response.headers.get('Content-Range') !== expected) throw invalid();
            } else if (response.status !== 200) throw invalid();
            const declared = response.headers.get('Content-Length');
            if (declared !== null && Number(declared) !== size - job.done) throw invalid();
            const reader = response.body.getReader();
            let pieces = [],
              pending = 0;
            const flush = () => {
              if (!pending) return;
              const blob = new Blob(pieces);
              const bytes = pending;
              pieces = [];
              pending = 0;
              job.parts.push(blob);
              if (job.persisted) queuePiece(job, blob, bytes);
            };
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                guard(job);
                if (job.done + value.byteLength > size) throw invalid();
                pieces.push(value);
                pending += value.byteLength;
                job.done += value.byteLength;
                if (pending >= unit) flush();
                touch();
                report(job);
              }
            } catch (error) {
              await reader.cancel().catch(() => {});
              if (error.permanent || job.done !== size) throw error;
            } finally {
              flush();
            }
            if (job.done !== size) throw failed();
            return new Blob(job.parts, { type: msg.media.mime });
          });
        };
        return job;
      }
      async function take(job) {
        let parts = job.parts;
        if (!parts?.length || parts.reduce((sum, blob) => sum + blob.size, 0) !== job.size) {
          parts = await vault.pieces(job.id);
        }
        const blob = new Blob(parts, { type: job.mime });
        if (blob.size !== job.size) {
          forget(job);
          drop(job);
          throw failed();
        }
        forget(job);
        drop(job);
        return blob;
      }
      // Reopens this account's kept jobs once per session.
      async function restore() {
        const account = scope();
        if (!account || restored === account || !vault?.available()) return [];
        restored = account;
        let rows = [];
        try {
          await vault.sweep();
          rows = await vault.jobs(account);
        } catch {
          return [];
        }
        const resumed = [];
        for (const row of rows) {
          if (row.server && row.server !== location.origin) continue;
          if (jobs.has(row.key)) continue;
          if (!permitted(row.chatId, row.messageId || undefined)) {
            if (window.Android?.transferV1)
              command({ ...row, account: auth(), source: row.direction === 'up' }, 'remove');
            vault.remove(row.id).catch(() => {});
            continue;
          }
          try {
            if (row.direction === 'up') {
              const blob = await vault.source(row.id);
              if (!blob || blob.size !== row.size) {
                await vault.remove(row.id);
                continue;
              }
              const query = new URLSearchParams(row.query || '');
              const item = {
                chatId: row.chatId,
                clientMsgId: row.clientMsgId,
                kind: row.kind,
                mime: row.mime,
                name: row.name,
                durationMs: row.durationMs,
                album: row.album,
                createdAt: row.createdAt,
                sentBefore: true,
                restored: true,
              };
              if (row.failed) {
                const job = restingUpload(row, blob, item, query);
                job.state = 'failed';
                job.error = row.failed;
                jobs.set(job.key, job);
                report(job, true);
              } else if (row.paused) {
                const job = restingUpload(row, blob, item, query);
                job.state = 'paused';
                job.paused = true;
                jobs.set(job.key, job);
                report(job, true);
              } else {
                upload(blob, item, query).catch(() => {});
              }
              resumed.push(row);
            } else {
              const parts = row.ready ? [] : await vault.pieces(row.id);
              const done = row.ready ? row.size : parts.reduce((sum, blob) => sum + blob.size, 0);
              if (done > row.size || !row.msg) {
                await vault.remove(row.id);
                continue;
              }
              const job = downloadJob(
                {
                  id: row.id,
                  scope: account,
                  key: row.key,
                  msg: row.msg,
                  done,
                  parts,
                  pieceIndex: parts.length,
                  createdAt: row.createdAt,
                },
                false,
              );
              job.restored = job.persisted = job.orphan = true;
              if (row.ready) {
                job.state = 'ready';
                jobs.set(job.key, job);
                job.promise = Promise.resolve(null);
                report(job, true);
              } else if (row.paused) {
                job.paused = true;
                job.state = 'paused';
                jobs.set(job.key, job);
                report(job, true);
              } else {
                start(job).catch(() => {});
              }
              resumed.push(row);
            }
          } catch {
            /* One damaged record does not stop the others. */
          }
        }
        return resumed;
      }
      function restingUpload(row, blob, item, query) {
        const base = `/api/chats/${row.chatId}`;
        const multipart = blob.size > unit || !!row.album;
        const job = {
          id: row.id,
          scope: row.scope,
          url: multipart ? `${base}/transfers/${row.clientMsgId}` : `${base}/media?${query}`,
          account: auth(),
          chatId: row.chatId,
          clientMsgId: row.clientMsgId,
          source: true,
          key: row.clientMsgId,
          name: row.name,
          kind: row.kind,
          mime: row.mime,
          durationMs: row.durationMs || 0,
          album: row.album || null,
          blob,
          query,
          done: Number(row.done) || 0,
          size: row.size,
          createdAt: row.createdAt,
          restored: true,
          persisted: true,
        };
        job.step = uploadStep(job, blob, item, query);
        return job;
      }
      return {
        upload,
        download,
        exportFile(msg, name, mime) {
          if (!window.Android?.transferV1 || keep() !== 'on' || !permitted(msg.chatId, msg.id)) return false;
          return !!command({ scope: scope(), account: auth(), chatId: msg.chatId, messageId: msg.id },
            'open', { export: true, name, mime: mime || 'application/octet-stream', size: msg.media.size });
        },
        restore,
        /** Kept jobs written so far, for the storage screen. */
        stored: () => (vault?.available() && scope() ? vault.usage(scope()) : Promise.resolve({ count: 0, bytes: 0 })),
        /** Consent was given: keep every running job from now on. */
        persistAll() {
          for (const job of jobs.values()) persist(job);
        },
        /** Removes this account's kept data (logout, account removal, or the person's choice). */
        async forget(account = scope()) {
          if (!vault?.available() || !account) return 0;
          if (account === scope() && window.Android?.transferV1)
            command({ scope: account, account: auth() }, 'purge');
          for (const job of [...jobs.values()]) {
            if (job.scope !== account) continue;
            job.persisted = false;
            if (job.native) control(job, 'cancel');
          }
          return vault.purge(account);
        },
        // An explicit tap takes ownership of an existing in-view prefetch. It must
        // keep its controls and must not be cancelled by a later change of policy.
        claim(key, onUpdate) {
          const job = jobs.get(key);
          if (!job || job.source || job.cancelled) return;
          job.automatic = false;
          job.orphan = false;
          if (onUpdate) job.onUpdate = onUpdate;
          report(job, true);
        },
        busy: () => [...jobs.values()].some((job) => !job.automatic && !job.cancelled && ACTIVE.has(job.state)),
        control: (key, action) => control(jobs.get(key), action),
        observe(fn) {
          subscribers.add(fn);
          return () => subscribers.delete(fn);
        },
        /** Live updates for one job, for its bubble or row. */
        watch(key, fn) {
          if (!watchers.has(key)) watchers.set(key, new Set());
          watchers.get(key).add(fn);
          const job = jobs.get(key);
          if (job) fn(info(job));
          return () => {
            watchers.get(key)?.delete(fn);
            if (!watchers.get(key)?.size) watchers.delete(key);
          };
        },
        job: (key) => (jobs.has(key) ? info(jobs.get(key)) : null),
        /** The running job's outcome (message, staged marker or error), or null when none runs. */
        wait: (key) => jobs.get(key)?.promise || null,
        /** The server's view of a staged upload: { message } | { staged } | { offset }. */
        async status(chatId, key) {
          const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/transfers/${encodeURIComponent(key)}`, {
            cache: 'no-store',
            headers: { Authorization: 'Bearer ' + auth() },
          });
          if (!response.ok) throw Object.assign(failed(), { status: response.status });
          return response.json();
        },
        /** Deletes staged parts on the server (an album that will not be sent). */
        discard(chatId, key) {
          return fetch(`/api/chats/${encodeURIComponent(chatId)}/transfers/${encodeURIComponent(key)}`, {
            method: 'DELETE',
            headers: { Authorization: 'Bearer ' + auth() },
          }).catch(() => {});
        },
        list: () => [...jobs.values()].filter((j) => !j.automatic || j.state === 'ready').map(info),
        /** Unfinished uploads of one chat, shown as pending bubbles. */
        pending: (chatId) =>
          [...jobs.values()].filter((j) => j.source && !j.cancelled && (!chatId || j.chatId === chatId)).map(info),
        /** A finished, kept download (or null) for opening without the network. */
        async ready(chatId, id) {
          const job = jobs.get(chatId + ':' + id);
          if (!job || job.state !== 'ready') return null;
          return take(job);
        },
        clear(chatId, id, onlyAuto = false) {
          for (const j of [...jobs.values()])
            if ((!chatId || j.chatId === chatId) && (!id || j.messageId === id) && (!onlyAuto || j.automatic))
              control(j, 'cancel');
        },
        /** Stops this tab's work without deleting kept jobs (account switch, reload). */
        suspend() {
          for (const j of jobs.values()) {
            j.suspended = true;
            j.wake?.();
            j.controller?.abort();
          }
        },
      };
    },
  };
})();
