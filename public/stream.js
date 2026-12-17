/*! Chapar progressive playback · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Music and video start after their first bytes instead of after the whole file. The audio or
// video element asks for byte ranges itself, from a short-lived address that names one file
// and one session; seeking requests only the part that is needed. Files already on the device
// play from there and use no data at all.
(() => {
  'use strict';
  const en = window.ChaparI18n?.language === 'en';
  const t = (fa, english) => (en ? english : fa);
  const PLAYABLE = /^(audio|video)\/[a-z0-9.+-]+$/;
  // Smaller files load whole: one request is cheaper than several ranges.
  const MIN_STREAM = 512 * 1024;
  const clock = (seconds) => {
    if (!Number.isFinite(seconds)) return '--:--';
    const whole = Math.max(0, Math.floor(seconds));
    const text = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
    return en ? text : text.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
  };
  const playable = (msg) => {
    const mime = String(msg?.media?.mime || '').split(';')[0].toLowerCase();
    return !!msg?.media && !msg.deletedAt && PLAYABLE.test(mime) && ['file', 'video', 'voice'].includes(msg.media.kind);
  };
  const isVideo = (msg) => /^video\//.test(msg?.media?.mime || '') || msg?.media?.kind === 'video';

  window.ChaparStream = {
    playable,
    isVideo,
    create({ auth, expired = () => {}, device = window.ChaparDevice }) {
      const tickets = new Map();
      const key = (msg) => msg.chatId + ':' + msg.id;
      async function ticket(msg, fresh = false) {
        const known = tickets.get(key(msg));
        if (!fresh && known && known.expires - Date.now() > 90_000) return known.url;
        const token = auth();
        const response = await fetch(`/api/chats/${encodeURIComponent(msg.chatId)}/media/${encodeURIComponent(msg.id)}/stream`, {
          method: 'POST',
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + token },
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          if (response.status === 401 && token === auth()) expired();
          throw Error(data?.error || t('پخش ممکن نشد.', 'Playback failed.'));
        }
        if (typeof data?.url !== 'string' || !data.url.startsWith('/api/stream/'))
          throw Error(t('پاسخ سرور معتبر نیست.', 'Invalid server response.'));
        tickets.set(key(msg), { url: data.url, expires: Number(data.expires) || Date.now() + 600_000 });
        return data.url;
      }
      /** Stream now? Playable, large enough, not expiring, and allowed by the data settings. */
      function streamable(msg) {
        if (!playable(msg) || msg.media.size < MIN_STREAM || msg.expiresAt) return false;
        if (navigator.onLine === false) return false;
        return device?.streaming ? device.streaming() : true;
      }
      /**
       * Points an audio or video element at a message. An expired address is renewed once and
       * playback continues at the same second. Returns a function that detaches the element.
       */
      async function attach(element, msg) {
        const id = key(msg);
        element.preload = device?.save?.() ? 'metadata' : 'auto';
        element.dataset.stream = id;
        let renewed = 0;
        const onError = async () => {
          if (element.dataset.stream !== id || renewed >= 2) return;
          const code = element.error?.code;
          if (code !== 2 && code !== 4) return; // network or unusable response: maybe an old address
          renewed++;
          const at = element.currentTime || 0;
          const wanted = element.dataset.wanted === '1';
          try {
            element.src = await ticket(msg, true);
            if (at) element.currentTime = at;
            if (wanted) await element.play();
          } catch {
            /* The caller shows the element's error. */
          }
        };
        const remember = () => {
          element.dataset.wanted = element.paused ? '0' : '1';
        };
        element.addEventListener('error', onError);
        element.addEventListener('play', remember);
        element.addEventListener('pause', remember);
        element.src = await ticket(msg);
        return () => {
          element.removeEventListener('error', onError);
          element.removeEventListener('play', remember);
          element.removeEventListener('pause', remember);
          delete element.dataset.stream;
        };
      }
      /** Share of the file that is buffered at and after the playhead (0…1). */
      function buffered(element) {
        const duration = element.duration;
        if (!Number.isFinite(duration) || duration <= 0) return 0;
        const now = element.currentTime;
        let end = now;
        for (let i = 0; i < element.buffered.length; i++) {
          if (element.buffered.start(i) <= now + 0.5 && element.buffered.end(i) >= now) end = element.buffered.end(i);
        }
        return Math.max(0, Math.min(1, end / duration));
      }
      function forget(chatId, id) {
        for (const entry of [...tickets.keys()])
          if (entry.startsWith(chatId + ':') && (!id || entry === chatId + ':' + id)) tickets.delete(entry);
      }

      // A simple, quiet video viewer for chat bubbles: streams, shows what is buffered, and
      // falls back to downloading when the format cannot be played here.
      let viewer = null;
      function openVideo({ msg, name, local, download, save, onPlay }) {
        viewer?.close();
        const dialog = document.createElement('dialog');
        dialog.className = 'cp-video-viewer';
        dialog.setAttribute('aria-label', name || t('ویدئو', 'Video'));
        dialog.dataset.noI18n = '';
        const head = document.createElement('div');
        head.className = 'cp-video-head';
        const label = document.createElement('bdi');
        label.textContent = name || t('ویدئو', 'Video');
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'quiet-button';
        close.textContent = t('بستن', 'Close');
        head.append(label, close);
        const video = document.createElement('video');
        video.controls = true;
        video.playsInline = true;
        video.className = 'cp-video';
        const meter = document.createElement('div');
        meter.className = 'cp-buffer';
        meter.setAttribute('aria-hidden', 'true');
        const fill = document.createElement('span');
        meter.append(fill);
        const status = document.createElement('p');
        status.className = 'cp-video-status';
        status.setAttribute('role', 'status');
        const actions = document.createElement('div');
        actions.className = 'button-row';
        const keep = document.createElement('button');
        keep.type = 'button';
        keep.className = 'quiet-button';
        keep.textContent = t('ذخیرهٔ ویدئو', 'Save video');
        actions.append(keep);
        dialog.append(head, video, meter, status, actions);
        document.body.append(dialog);
        let detach = null,
          url = '',
          streaming = false;
        const paint = () => {
          fill.style.width = (streaming ? buffered(video) : 1) * 100 + '%';
        };
        const finish = () => {
          detach?.();
          video.pause();
          video.removeAttribute('src');
          video.load();
          if (url) URL.revokeObjectURL(url);
          dialog.remove();
          if (viewer?.dialog === dialog) viewer = null;
        };
        close.addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', finish);
        dialog.addEventListener('click', (event) => {
          if (event.target === dialog) dialog.close();
        });
        keep.addEventListener('click', () => save?.());
        video.addEventListener('waiting', () => {
          status.textContent = t('در حال بافر…', 'Buffering…');
        });
        for (const event of ['playing', 'canplay']) video.addEventListener(event, () => (status.textContent = ''));
        for (const event of ['progress', 'timeupdate', 'durationchange']) video.addEventListener(event, paint);
        video.addEventListener('play', () => onPlay?.(video));
        video.addEventListener('error', () => {
          if (video.dataset.stream && video.error?.code === 2) return; // renewing the address
          status.textContent = t(
            'این ویدئو در این دستگاه پخش نمی‌شود؛ آن را ذخیره کنید.',
            'This video cannot play on this device; save it instead.',
          );
        });
        viewer = { dialog, close: () => dialog.close() };
        dialog.showModal();
        status.textContent = t('در حال آماده‌سازی…', 'Preparing…');
        (async () => {
          const blob = await local?.();
          if (!dialog.isConnected) return;
          if (blob) {
            url = URL.createObjectURL(blob);
            video.src = url;
          } else if (streamable(msg)) {
            streaming = true;
            meter.hidden = false;
            detach = await attach(video, msg);
          } else {
            status.textContent = t('در حال دریافت…', 'Downloading…');
            const whole = await download();
            if (!dialog.isConnected) return;
            url = URL.createObjectURL(whole);
            video.src = url;
          }
          meter.hidden = !streaming;
          paint();
          await video.play().catch(() => {});
        })().catch((error) => {
          if (dialog.isConnected) status.textContent = error?.message || t('پخش ممکن نشد.', 'Playback failed.');
        });
        return viewer;
      }
      return {
        playable,
        isVideo,
        streamable,
        ticket,
        attach,
        buffered,
        forget,
        clock,
        openVideo,
        reset() {
          tickets.clear();
          viewer?.close();
        },
      };
    },
  };
})();
