/*! Copyright (c) 2026 DarkPoesidon. Abraneh: https://github.com/DarkPoesidon/Abraneh. PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
(() => {
  const KINDS = {
    voice: { label: 'پیام صوتی', types: ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'], constraints: { audio: true }, options: { audioBitsPerSecond: 32000 }, maxMs: 300_000, maxBytes: 4 * 1048576 },
    video: { label: 'پیام تصویری', types: ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'], constraints: { audio: true, video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } } }, options: { videoBitsPerSecond: 400000, audioBitsPerSecond: 32000 }, maxMs: 60_000, maxBytes: 16 * 1048576 },
  };
  const CACHED_NOTES = 40, BARS = 36, MiB = 1048576;
  const LIMITS = { image: 16 * MiB, file: 32 * MiB };
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const IMAGE_SIDE = 1600, IMAGE_QUALITY = 0.82;
  const device=window.ChaparDevice;
  // Phone photos are often several MB; at 1600px WebP they drop to a few hundred KB on slow, metered links.
  // GIFs keep their animation, and any failure or larger result sends the original unchanged.
  async function shrinkImage(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || typeof createImageBitmap !== 'function') return file;
    try {
      const bitmap = await createImageBitmap(file), scale = Math.min(1, IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
      if (scale === 1 && file.size <= MiB) { bitmap.close(); return file; }
      const canvas = create('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', IMAGE_QUALITY));
      // Browsers without WebP encoding return PNG instead, which is usually larger.
      if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) return file;
      return new File([blob], (file.name.replace(/\.[^.]*$/, '') || 'image') + '.webp', { type: 'image/webp' });
    } catch { return file; }
  }
  const fileLabel = msg => msg.text.replace(/^(📎|🖼) /, '');
  const fileSize = bytes => bytes < MiB ? Math.max(1, Math.round(bytes / 1024)).toLocaleString('fa-IR') + ' کیلوبایت' : (bytes / MiB).toLocaleString('fa-IR', { maximumFractionDigits: 1 }) + ' مگابایت';
  const clock = ms => { const seconds = Math.round(ms / 1000); return Math.floor(seconds / 60).toLocaleString('fa-IR') + ':' + (seconds % 60).toLocaleString('fa-IR', { minimumIntegerDigits: 2 }); };
  const create = (tag, className) => { const node = document.createElement(tag); if (className) node.className = className; return node; };
  function failure(error) {
    if (['NotAllowedError', 'SecurityError'].includes(error?.name)) return 'مجوز میکروفون یا دوربین رد شد؛ از مجوزهای سایت در مرورگر فعالش کنید.';
    if (['NotFoundError', 'OverconstrainedError'].includes(error?.name)) return 'میکروفون یا دوربین پیدا نشد؛ اتصال دستگاه را بررسی کنید.';
    if (error?.name === 'NotReadableError') return 'میکروفون یا دوربین در اختیار برنامهٔ دیگری است.';
    return 'ضبط پیام شروع نشد؛ دوباره تلاش کنید.';
  }
  // Real peaks need the audio itself, so bars stay flat until the first play instead of showing an invented shape.
  async function drawPeaks(blob, bars) {
    const Context = window.AudioContext || window.webkitAudioContext; if (!Context) return;
    const decoder = new Context();
    try {
      const samples = (await decoder.decodeAudioData(await blob.arrayBuffer())).getChannelData(0), step = Math.max(1, Math.floor(samples.length / BARS)), peaks = [];
      for (let bar = 0; bar < BARS; bar++) { let peak = 0; for (let i = bar * step; i < (bar + 1) * step && i < samples.length; i += 16) peak = Math.max(peak, Math.abs(samples[i])); peaks.push(peak); }
      const loudest = Math.max(...peaks) || 1;
      peaks.forEach((peak, index) => { bars.children[index].style.setProperty('--level', String(Math.max(0.12, peak / loudest))); });
    } catch {} finally { decoder.close?.().catch?.(() => {}); }
  }
  window.ChaparMedia = {
    create({ transfers, stream, playAudio, composeAlbum, albumPending, footer, sendButton, getChat, canRecord, upload, download: fetchMedia, nativeSave, notify }) {
      const inflight = new Map();
      const cache = device.makeCache();
      let cacheEpoch = 0;
      function download(message,onUpdate,automatic=false) {
        if(message.deletedAt || message.expiresAt && message.expiresAt<=Date.now()) return Promise.reject(Error('این پیام دیگر در دسترس نیست.'));
        const key=message.chatId+':'+message.id;
        const cached=cache.get(message);
        if(cached)return Promise.resolve(cached);
        if (inflight.has(key)) {
          if (!automatic) transfers.claim(key, onUpdate);
          return inflight.get(key);
        }
        const epoch=cacheEpoch;
        const job=fetchMedia(message,onUpdate,automatic).then(blob=>{
          if(epoch===cacheEpoch)cache.put(message,blob);
          return blob;
        }).finally(()=>{if(inflight.get(key)===job)inflight.delete(key);});
        inflight.set(key,job);
        return job;
      }
      // A copy already on this device: the tab cache, or a kept download that finished.
      async function local(message) {
        if (!message?.media || message.deletedAt) return null;
        const cached = cache.get(message);
        if (cached) return cached;
        const kept = await transfers.ready?.(message.chatId, message.id).catch(() => null);
        if (kept) cache.put(message, kept);
        return kept || null;
      }
      const notes = new Map(); let recording = null, pending = null;
      const bar = create('div', 'media-recorder'); bar.hidden = true;
      const preview = create('video', 'media-preview'), status = create('span', 'media-status'), send = create('button', 'btn-primary media-send'), cancel = create('button', 'quiet-button media-cancel');
      preview.muted = preview.playsInline = preview.autoplay = true; preview.hidden = true; preview.setAttribute('aria-label', 'پیش‌نمایش دوربین');
      status.setAttribute('role', 'status'); send.type = cancel.type = 'button'; cancel.textContent = 'لغو';
      const image = create('img', 'attachment-preview');
      image.hidden = true;
      image.alt = 'پیش‌نمایش تصویر';
      const details = create('div', 'attachment-details');
      details.hidden = true;
      const name = create('strong'), destination = create('small');
      const destinationLabel = create('span'), destinationName = create('bdi');
      destinationLabel.textContent = 'مقصد ارسال';
      destination.append(destinationLabel, ': ', destinationName);
      details.append(name, destination);
      // A photo can be edited before sending; the edit always starts from the original.
      const editPhoto = create('button', 'quiet-button media-edit');
      editPhoto.type = 'button';
      editPhoto.id = 'btn-edit-photo';
      editPhoto.textContent = 'ویرایش';
      editPhoto.hidden = true;
      editPhoto.addEventListener('click', async () => {
        const item = pending;
        if (!item?.attachment || !window.ChaparEditor) return;
        const result = await window.ChaparEditor.open(item.original || item.blob, item.editState);
        if (!result?.file || pending !== item) return;
        item.original ||= item.blob;
        item.blob = result.file;
        item.editState = result.state;
        item.mime = result.file.type;
        item.name = result.file.name;
        item.kind = 'image';
        name.textContent = item.name + ' · ' + fileSize(result.file.size);
        if (image.hasAttribute('src')) URL.revokeObjectURL(image.src);
        image.src = URL.createObjectURL(result.file);
        send.focus();
      });
      const pause = create('button', 'quiet-button media-pause');
      pause.type = 'button';
      pause.hidden = true;
      pause.addEventListener('click', () => pending?.control?.(pause.dataset.paused === '1' ? 'resume' : 'pause'));
      bar.append(preview, image, details, status, send, editPhoto, pause, cancel); footer.append(bar);

      const supported = typeof MediaRecorder !== 'undefined' && navigator.mediaDevices?.getUserMedia;
      if (supported) {
        footer.classList.add('can-record');
        for (const [kind, icon] of [['video', '<rect x="3" y="5" width="12" height="14" rx="3"/><path d="m15 10 6-4v12l-6-4"/>'], ['voice', '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>']]) {
          const button = create('button', 'icon-btn media-record'); button.type = 'button'; button.id = 'btn-record-' + kind; button.title = 'ضبط ' + KINDS[kind].label; button.setAttribute('aria-label', button.title);
          button.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`;
          button.addEventListener('click', () => start(kind)); footer.insertBefore(button, sendButton);
        }
      }
      const picker = create('input', 'media-picker'); picker.type = 'file'; picker.hidden = true; picker.multiple = !!composeAlbum;
      const attach = create('button', 'icon-btn media-attach'); attach.type = 'button'; attach.id = 'btn-attach-file'; attach.title = 'ارسال فایل یا تصویر'; attach.setAttribute('aria-label', attach.title);
      attach.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 11-9.2 9.2a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 0 1-2.6-2.6l8.5-8.5"/></svg>';
      let pickerChatId = null;
      attach.addEventListener('click', () => {
        if (recording || pending || !canRecord()) return;
        pickerChatId = getChat()?.id;
        picker.click();
      });
      footer.prepend(attach, picker);
      // One file opens the quick preview; several open the album sheet (preview, order, caption).
      const choose = files => { const list = [...(files || [])].filter(Boolean); if (list.length > 1 && composeAlbum) composeAlbum(list); else if (list[0]) reviewFile(list[0]); };
      picker.addEventListener('change', () => {
        const files = [...picker.files], chatId = pickerChatId;
        picker.value = ''; pickerChatId = null;
        if (!chatId || getChat()?.id === chatId) choose(files);
      });
      footer.querySelector('.message-input')?.addEventListener('paste', event => { const files = event.clipboardData?.files; if (files?.length) { event.preventDefault(); choose(files); } });
      const dropZone = footer.parentElement;
      dropZone?.addEventListener('dragover', event => { if (event.dataTransfer?.types?.includes('Files')) event.preventDefault(); });
      dropZone?.addEventListener('drop', event => { const files = event.dataTransfer?.files; if (files?.length) { event.preventDefault(); if (!recording && !pending && canRecord()) choose(files); } });
      async function reviewFile(original) {
        const chat = getChat();
        if (!original || !chat || recording || pending || !canRecord()) return;
        if (!original.size) { notify('این فایل خالی است.'); return; }
        const file = await shrinkImage(original);
        // The person may have switched chats or started recording while the image was shrinking.
        if (getChat()?.id !== chat.id || recording || pending || !canRecord()) return;
        const kind = IMAGE_TYPES.includes(file.type) && file.size <= LIMITS.image ? 'image' : 'file';
        if (file.size > LIMITS[kind]) { notify('حجم فایل بیشتر از ۳۲ مگابایت است.'); return; }
        pending = { attachment: true, blob: file, chatId: chat.id, kind, mime: file.type || 'application/octet-stream', durationMs: 0, name: file.name, clientMsgId: 'cli_' + crypto.randomUUID(), ...(file !== original && kind === 'image' ? { original } : {}) };
        editPhoto.hidden = !(kind === 'image' && file.type !== 'image/gif' && window.ChaparEditor);
        name.textContent = file.name + ' · ' + fileSize(file.size);
        destinationName.textContent = chat.title;
        if (IMAGE_TYPES.includes(file.type)) {
          image.src = URL.createObjectURL(file);
          image.hidden = false;
        }
        details.hidden = false;
        status.textContent = '';
        send.textContent = 'ارسال';
        send.disabled = false;
        show(true);
        bar.dataset.attachment = '';
        cancel.focus();
      }
      // A file from the album sheet that is not a photo or video: same checks as the preview, no bar.
      async function sendFile(original, chatId, compress = true) {
        if (!original?.size || getChat()?.id !== chatId || !canRecord()) return;
        const file = compress ? await shrinkImage(original) : original;
        const kind = IMAGE_TYPES.includes(file.type) && file.size <= LIMITS.image ? 'image' : 'file';
        if (file.size > LIMITS[kind]) { notify('حجم فایل بیشتر از ۳۲ مگابایت است.'); return; }
        const item = { attachment: true, blob: file, chatId, kind, mime: file.type || 'application/octet-stream', durationMs: 0, name: file.name, clientMsgId: 'cli_' + crypto.randomUUID() };
        try { await upload(file, item); }
        catch (error) { if (error?.name !== 'AbortError' && getChat()?.id !== chatId) notify('«' + file.name + '» ' + (error?.message || 'ارسال نشد.')); }
      }
      function show(on) {
        bar.hidden = !on;
        footer.classList.toggle('recording', on);
        if (on) return;
        delete bar.dataset.state;
        delete bar.dataset.attachment;
        if (image.hasAttribute('src')) {
          URL.revokeObjectURL(image.src);
          image.removeAttribute('src');
        }
        pause.hidden = image.hidden = details.hidden = editPhoto.hidden = true;
        send.hidden = false;
      }
      function dismissAttachment() {
        if (!pending?.attachment) return false;
        pending.control?.('cancel');
        pending = null;
        show(false);
        attach.focus();
        return true;
      }
      bar.addEventListener('keydown', event => {
        if (event.key === 'Escape' && dismissAttachment()) event.preventDefault();
      });
      function stopTracks(stream) { stream?.getTracks().forEach(track => track.stop()); preview.srcObject = null; preview.hidden = true; }

      async function start(kind) {
        if (recording || pending || !canRecord()) return;
        const settings = KINDS[kind], chat = getChat(); if (!chat) return;
        let stream;
        try { stream = await navigator.mediaDevices.getUserMedia(settings.constraints); }
        catch (error) { notify(failure(error)); return; }
        const mimeType = settings.types.find(type => MediaRecorder.isTypeSupported(type));
        let recorder;
        try { recorder = new MediaRecorder(stream, { ...settings.options, ...(mimeType ? { mimeType } : {}) }); }
        catch (error) { stopTracks(stream); notify(failure(error)); return; }
        const chunks = [], startedAt = Date.now(), state = recording = { kind, chatId: chat.id, stream, recorder, sendOnStop: false };
        recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
        recorder.onstop = () => { stopTracks(stream); if (recording === state) recording = null; if (state.sendOnStop) finish(state, chunks, Date.now() - startedAt, recorder.mimeType || mimeType); else show(false); };
        if (kind === 'video') { preview.srcObject = stream; preview.hidden = false; }
        send.textContent = 'ارسال'; send.disabled = false; show(true); bar.dataset.state = 'recording';
        const tick = () => { status.textContent = 'در حال ضبط ' + settings.label + ' · ' + clock(Date.now() - startedAt); };
        tick(); state.timer = setInterval(tick, 500);
        state.limit = setTimeout(() => stop(true), settings.maxMs);
        recorder.start(1000);
      }
      function stop(sendOnStop) {
        const state = recording; if (!state) return;
        clearInterval(state.timer); clearTimeout(state.limit); state.sendOnStop = sendOnStop;
        if (state.recorder.state !== 'inactive') state.recorder.stop();
      }
      function finish(state, chunks, durationMs, mime) {
        const settings = KINDS[state.kind];
        if (durationMs < 1000 || !chunks.length) { show(false); notify('پیام خیلی کوتاه بود و ارسال نشد.'); return; }
        const blob = new Blob(chunks, { type: mime || chunks[0].type });
        if (blob.size > settings.maxBytes) { show(false); notify('حجم پیام بیش از حد مجاز است؛ پیام کوتاه‌تری ضبط کنید.'); return; }
        // A stable id lets a retry after a lost response reuse the stored message instead of duplicating it.
        pending = { blob, chatId: state.chatId, kind: state.kind, mime: blob.type, durationMs: Math.min(durationMs, settings.maxMs), clientMsgId: 'cli_' + crypto.randomUUID() };
        sendPending();
      }
async function sendPending() {
        const item = pending; if (!item || item.running || (item.attachment && (getChat()?.id !== item.chatId || !canRecord()))) return;
        // The file joins the transfer queue at once. Its bubble in the chat shows progress,
        // pause, cancel and retry, so the composer is free for the next message.
        item.running = true;
        pending = null;
        show(false);
        if (item.attachment) attach.focus();
        try { await upload(item.blob, item); }
        catch (error) {
          if (error?.name === 'AbortError') return;
          if (getChat()?.id !== item.chatId) notify((item.name ? '«' + item.name + '» ' : '') + (error?.message || 'ارسال نشد.'));
        }
      }
      send.addEventListener('click', () => { if (recording) stop(true); else sendPending(); });
      cancel.addEventListener('click', () => { if (recording) stop(false); else if (!dismissAttachment()) { pending?.control?.('cancel'); pending = null; show(false); } });

      // One element per message: rendering rebuilds the list, and reattaching the same node keeps playback running.
      function buildNote(msg, settings) {
        const video = msg.media.kind === 'video', total = msg.media.durationMs / 1000 || 0;
        const root = create('div', video ? 'video-note' : 'voice-note'), toggle = create('button', 'media-play'), time = create('span', 'media-time');
        toggle.type = 'button'; toggle.setAttribute('aria-label', 'پخش ' + settings.label + ' · ' + clock(msg.media.durationMs)); time.textContent = clock(msg.media.durationMs);
        let bars, seek, player = null;
        if (video) root.append(toggle, time);
        else {
          bars = create('div', 'voice-bars'); for (let i = 0; i < BARS; i++) bars.append(create('span'));
          seek = create('input', 'voice-seek'); seek.type = 'range'; seek.min = 0; seek.max = 1000; seek.value = 0; seek.disabled = true; seek.setAttribute('aria-label', 'جابه‌جایی در ' + settings.label);
          const track = create('div', 'voice-track'); track.append(bars, seek);
          root.append(toggle, track, time);
        }
        const show = () => {
          const position = player?.currentTime || 0, length = Number.isFinite(player?.duration) && player.duration > 0 ? player.duration : total;
          time.textContent = clock(position ? position * 1000 : msg.media.durationMs);
          if (!seek) return;
          const fraction = length ? Math.min(1, position / length) : 0;
          seek.value = fraction * 1000; bars.style.setProperty('--progress', String(fraction));
        };
        toggle.addEventListener('click', async () => {
          if (player) { if (player.paused) player.play().catch(() => {}); else player.pause(); return; }
          toggle.disabled = true; root.dataset.state = 'loading';
          try {
            // A larger video message starts after its first bytes; a voice message loads whole (it needs its peaks).
            const kept = await local(msg);
            const streaming = !kept && video && stream?.streamable(msg);
            const blob = kept || (streaming ? null : await download(msg));
            if(root.disposed)return;
            player = create(video ? 'video' : 'audio', 'media-player');
            if (streaming) root.detach = await stream.attach(player, msg);
            else player.src = URL.createObjectURL(blob);
            if(root.disposed){root.detach?.();return;}
            player.setAttribute('aria-label', settings.label);
            if (video) { player.playsInline = true; player.addEventListener('click', () => toggle.click()); root.prepend(player); } else { root.append(player); if (blob && !device.light() && msg.media.durationMs<=90000) drawPeaks(blob, bars); seek.disabled = false; }
            for (const event of ['play', 'pause', 'ended']) player.addEventListener(event, () => { root.dataset.state = player.paused ? 'paused' : 'playing'; toggle.setAttribute('aria-label', (player.paused ? 'پخش ' : 'توقف ') + settings.label); if (event === 'ended') { player.currentTime = 0; show(); } });
            player.addEventListener('timeupdate', show);
            player.addEventListener('play', () => window.ChaparPlayer?.attach(player,msg));
            root.player = player; player.play().catch(() => { root.dataset.state = 'paused'; });
          } catch (error) { delete root.dataset.state; notify(error.message || 'پخش پیام ممکن نشد.'); }
          toggle.disabled = false;
        });
        seek?.addEventListener('input', () => { if (player && total) try { player.currentTime = (Number(seek.value) / 1000) * (Number.isFinite(player.duration) && player.duration > 0 ? player.duration : total); } catch {} });
        return root;
      }
      async function saveFile(msg, name, update) {
        if (nativeSave?.(msg, name, msg.media.mime)) { notify('دریافت فایل شروع شد.'); return; }
        const url = URL.createObjectURL(await download(msg,update)), link = create('a'); link.href = url; link.download = name; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      // Music and video files play in place: music joins the player queue, video opens a viewer.
      function buildPlayableFile(msg) {
        const name = fileLabel(msg), row = create('div', 'file-row'), play = create('button', 'file-play');
        const video = stream.isVideo(msg);
        play.type = 'button';
        play.setAttribute('aria-label', (video ? 'پخش ویدئو ' : 'پخش ') + name);
        play.title = play.getAttribute('aria-label');
        play.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
        play.addEventListener('click', () => {
          if (!video) { playAudio?.(msg); return; }
          stream.openVideo({
            msg,
            name,
            local: () => local(msg),
            download: () => download(msg),
            save: () => saveFile(msg, name).catch(error => notify(error.message)),
            onPlay: () => { window.dispatchEvent(new Event('chapar-voice-start')); },
          });
        });
        const file = buildFile(msg);
        row.append(play, file);
        row.dataset.kind = video ? 'video' : 'audio';
        return row;
      }
      function buildFile(msg) {
        const name = fileLabel(msg), root = create('button', 'file-note'); root.type = 'button'; root.setAttribute('aria-label', 'دریافت فایل ' + name);
        const icon = create('span', 'file-icon'), title = create('bdi', 'file-name'), size = create('span', 'file-size');
        icon.setAttribute('aria-hidden', 'true'); title.textContent = name; size.textContent = fileSize(msg.media.size);
        const text = create('span', 'file-text'); text.append(title, size); root.append(icon, text);
        root.addEventListener('click', async () => {
          if (root.dataset.state === 'loading') {
            transfers.control(msg.chatId+':'+msg.id, root.dataset.paused === '1' ? 'resume' : 'pause');
            return;
          }
          root.dataset.state = 'loading';
          try {
            await saveFile(msg, name, (label,paused) => {
              root.dataset.paused = paused ? '1' : '0';
              size.textContent = label + ' · ' + (paused ? 'ادامه' : 'توقف');
              root.setAttribute('aria-label',size.textContent);
            });
          } catch (error) { if (error.name !== 'AbortError') notify(error.message || 'دریافت فایل ممکن نشد.'); }
          delete root.dataset.state;
          delete root.dataset.paused;
          size.textContent = fileSize(msg.media.size);
          root.setAttribute('aria-label','دریافت فایل ' + name);
        });
        return root;
      }
      // Albums: a justified grid like Telegram. Each tile is the usual photo or video note,
      // so downloading, caching, data rules and the viewer behave exactly as for one file.
      // Rows of one to three tiles chosen so every row is close to a comfortable height,
      // like Telegram: two wide photos stack, a wide one leads two others, four make two pairs.
      function albumLayout(items) {
        const ratios = items.map(msg => { const w = msg.album?.w || 1, h = msg.album?.h || 1; return Math.max(0.5, Math.min(2.2, w / h)); });
        const count = ratios.length, width = 320, target = count === 1 ? 260 : count <= 3 ? 200 : 150;
        const best = Array(count + 1).fill(Infinity), from = Array(count + 1).fill(0);
        best[0] = 0;
        for (let end = 1; end <= count; end++) {
          for (let size = 1; size <= Math.min(3, end); size++) {
            const start = end - size, sum = ratios.slice(start, end).reduce((total, ratio) => total + ratio, 0);
            const height = width / sum;
            let cost = (height - target) ** 2;
            if (size === 1 && count > 1) cost += (ratios[start] < 1.2 ? 6000 : 1500) + (height > 260 ? (height - 260) ** 2 : 0);
            if (best[start] + cost < best[end]) { best[end] = best[start] + cost; from[end] = start; }
          }
        }
        const rows = [];
        for (let end = count; end > 0; end = from[end]) rows.unshift(Array.from({ length: end - from[end] }, (_, i) => from[end] + i));
        return { rows, ratios, width };
      }
      function buildAlbumVideo(msg) {
        const name = fileLabel(msg), root = create('button', 'album-video');
        root.type = 'button';
        root.setAttribute('aria-label', 'پخش ویدئو ' + name);
        root.innerHTML = '<span class="album-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span>';
        const meta = create('span', 'album-meta');
        meta.textContent = (msg.album?.d ? clock(msg.album.d) + ' · ' : '') + fileSize(msg.media.size);
        root.append(meta);
        root.addEventListener('click', () => {
          if (!stream) { saveFile(msg, name).catch(error => notify(error.message)); return; }
          stream.openVideo({ msg, name, local: () => local(msg), download: () => download(msg), save: () => saveFile(msg, name).catch(error => notify(error.message)), onPlay: () => window.dispatchEvent(new Event('chapar-voice-start')) });
        });
        return root;
      }
      function buildAlbumGrid(items) {
        const grid = create('div', 'album-grid');
        grid.dataset.count = String(items.length);
        const { rows, ratios, width } = albumLayout(items);
        for (const row of rows) {
          const line = create('div', 'album-row');
          // A very tall row (one portrait photo) is cut to a calm height; the photo fills it.
          const tall = width / row.reduce((total, index) => total + ratios[index], 0) > 340;
          if (tall) line.classList.add('album-row-capped');
          for (const index of row) {
            const msg = items[index], cell = create('div', 'album-cell');
            cell.style.flexGrow = String(ratios[index]);
            if (!tall) cell.style.aspectRatio = String(ratios[index]);
            if (msg.album?.p) cell.style.backgroundImage = `url("${msg.album.p}")`;
            let note = notes.get(msg.id);
            if (!note) {
              note = msg.media.kind === 'image' ? buildImage(msg) : buildAlbumVideo(msg);
              note.msg = msg;
              notes.set(msg.id, note);
              if (observer) observer.observe(note); else if (note.load) note.manual();
            }
            cell.append(note);
            line.append(cell);
          }
          grid.append(line);
        }
        // The viewer steps through the album's photos in order; videos keep their own player.
        const photos = items.map(msg => notes.get(msg.id)).filter(note => note?.msg?.media?.kind === 'image');
        for (const note of photos) note.albumNotes = photos;
        return grid;
      }
      function enhanceAlbum(bubble, unit) {
        const slot = bubble.querySelector('.message-text');
        if (!slot) return;
        const grid = buildAlbumGrid(unit.albumItems);
        // Jumping to any album member (a reply, a search hit) lands on this bubble.
        for (const member of unit.albumMembers || []) if (member.id !== unit.id) { const mark = create('span', 'album-anchor'); mark.id = 'message-' + member.id; grid.append(mark); }
        bubble.classList.add('has-media', 'media-album');
        if (unit.albumCaption) slot.before(grid); else slot.replaceWith(grid);
      }
      // A message on its way: local preview, progress ring, pause/resume, cancel and retry.
      const RING = 2 * Math.PI * 17;
      function uploadLabel(view) {
        const amount = fileSize(view.done) + ' / ' + fileSize(view.size);
        if (view.state === 'failed') return view.error || 'ارسال نشد.';
        if (view.state === 'queued') return 'در صف ارسال · ' + fileSize(view.size);
        if (view.state === 'paused') return 'متوقف · ' + amount;
        if (view.state === 'offline') return 'در انتظار اینترنت · ' + amount;
        if (view.state === 'retry') return 'تلاش دوباره · ' + amount;
        return (view.restored ? 'ادامهٔ ارسال · ' : 'در حال ارسال · ') + amount;
      }
      function buildUpload(msg) {
        const key = msg.upload, root = create('div', 'upload-note');
        root.dataset.kind = msg.media.kind;
        const visual = create('div', 'upload-visual');
        const live = transfers.job(key);
        let url = '';
        if (msg.media.kind === 'image' && live?.blob) {
          const picture = create('img');
          url = URL.createObjectURL(live.blob);
          picture.src = url;
          picture.alt = '';
          picture.decoding = 'async';
          visual.append(picture);
        } else {
          const icon = create('span', 'upload-icon');
          icon.setAttribute('aria-hidden', 'true');
          icon.textContent = msg.media.kind === 'voice' ? '🎤' : msg.media.kind === 'video' ? '🎥' : '📎';
          visual.append(icon);
        }
        const toggle = create('button', 'upload-toggle');
        toggle.type = 'button';
        toggle.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><circle class="upload-track" cx="20" cy="20" r="17"/><circle class="upload-bar" cx="20" cy="20" r="17" stroke-dasharray="${RING}" stroke-dashoffset="${RING}"/><path class="upload-glyph" d=""/></svg>`;
        visual.append(toggle);
        const text = create('div', 'upload-text');
        const name = create('bdi', 'upload-name');
        name.textContent = fileLabel(msg).replace(/^(🎤|🎥) /, '') || msg.text;
        const status = create('span', 'upload-status');
        status.setAttribute('role', 'status');
        const actions = create('div', 'upload-actions');
        const retry = create('button', 'upload-retry');
        retry.type = 'button';
        retry.textContent = 'تلاش دوباره';
        retry.hidden = true;
        const cancel = create('button', 'upload-cancel');
        cancel.type = 'button';
        cancel.textContent = 'لغو';
        actions.append(retry, cancel);
        text.append(name, status, actions);
        root.append(visual, text);
        const bar = toggle.querySelector('.upload-bar'), glyph = toggle.querySelector('.upload-glyph');
        let state = '';
        function paint(view) {
          if (!view) return;
          const share = view.size ? Math.min(1, view.done / view.size) : 0;
          bar.setAttribute('stroke-dashoffset', String(RING * (1 - share)));
          status.textContent = uploadLabel(view);
          if (state === view.state) return;
          state = view.state;
          root.dataset.state = state;
          const broken = state === 'failed', stopped = state === 'paused';
          retry.hidden = !broken;
          cancel.textContent = broken ? 'حذف' : 'لغو';
          glyph.setAttribute('d', broken ? 'M14 20a6 6 0 1 0 2-4.5M14 13v4h4' : stopped ? 'M16 13l10 7-10 7z' : 'M16 14v12M24 14v12');
          toggle.setAttribute('aria-label', broken ? 'تلاش دوباره' : stopped ? 'ادامهٔ ارسال' : 'توقف ارسال');
          toggle.title = toggle.getAttribute('aria-label');
        }
        toggle.addEventListener('click', () => {
          const view = transfers.job(key);
          if (!view) return;
          transfers.control(key, view.state === 'failed' ? 'retry' : view.state === 'paused' ? 'resume' : 'pause');
        });
        retry.addEventListener('click', () => transfers.control(key, 'retry'));
        cancel.addEventListener('click', () => {
          const view = transfers.job(key);
          if (view && view.state !== 'failed' && view.done > 0 && !confirm('ارسال این فایل لغو شود؟')) return;
          transfers.control(key, 'cancel');
        });
        const stop = transfers.watch(key, paint);
        paint(live);
        root.cleanup = () => {
          stop();
          if (url) URL.revokeObjectURL(url);
          url = '';
        };
        return root;
      }
      const lightbox = create('dialog', 'image-viewer'); lightbox.setAttribute('aria-label', 'نمایش تصویر');
      const large = create('img'), closeLarge = create('button', 'quiet-button'), saveLarge = create('button', 'quiet-button');
      closeLarge.type = saveLarge.type = 'button'; closeLarge.textContent = 'بستن'; saveLarge.textContent = 'ذخیرهٔ تصویر';
      const lightboxActions = create('div', 'button-row'); lightboxActions.append(saveLarge, closeLarge); lightbox.append(large, lightboxActions); document.body.append(lightbox);
      window.ChaparPlayer?.zoom(large,lightbox,lightboxActions);
      closeLarge.addEventListener('click', () => lightbox.close()); lightbox.addEventListener('click', event => { if (event.target === lightbox) lightbox.close(); });
      // The photos of one album open in the same viewer: previous and next, arrow keys, and a swipe.
      const chevron = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
      const previousLarge = create('button', 'viewer-step viewer-previous'), nextLarge = create('button', 'viewer-step viewer-next'), countLarge = create('span', 'viewer-count');
      previousLarge.type = nextLarge.type = 'button'; previousLarge.innerHTML = nextLarge.innerHTML = chevron;
      previousLarge.setAttribute('aria-label', 'تصویر قبلی'); nextLarge.setAttribute('aria-label', 'تصویر بعدی'); countLarge.setAttribute('aria-live', 'polite');
      previousLarge.hidden = nextLarge.hidden = countLarge.hidden = true;
      lightbox.append(previousLarge, nextLarge, countLarge);
      let browsing = null, swipeStart = null, swiped = false;
      const rightToLeft = () => getComputedStyle(lightbox).direction === 'rtl';
      const zoomed = () => /scale\((?!1\))/.test(large.style.transform || '');
      function showLarge(note) {
        const msg = note.msg, name = fileLabel(msg);
        large.src = note.url; large.alt = name;
        saveLarge.onclick = () => saveFile(msg, name).catch(error => notify(error.message));
      }
      function paintSteps() {
        const many = !!browsing && browsing.notes.length > 1;
        previousLarge.hidden = nextLarge.hidden = countLarge.hidden = !many;
        if (!many) return;
        previousLarge.disabled = browsing.index === 0;
        nextLarge.disabled = browsing.index === browsing.notes.length - 1;
        countLarge.textContent = `${(browsing.index + 1).toLocaleString('fa-IR')} از ${browsing.notes.length.toLocaleString('fa-IR')}`;
      }
      async function step(delta) {
        if (!browsing) return;
        const index = browsing.index + delta;
        if (index < 0 || index >= browsing.notes.length) return;
        browsing.index = index;
        paintSteps();
        const note = browsing.notes[index];
        if (!note.url) {
          // A photo not fetched yet (manual data mode) is fetched now, because the person asked for it.
          lightbox.dataset.state = 'loading'; large.removeAttribute('src');
          if (!note.loading) await note.load(false);
          for (let wait = 0; wait < 300 && note.loading; wait++) await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (browsing?.notes[browsing.index] !== note) return;
        delete lightbox.dataset.state;
        if (note.url) showLarge(note); else notify('دریافت تصویر ممکن نشد.');
        // The next photo is warmed up only when the data rules would fetch it anyway.
        const following = browsing.notes[browsing.index + 1];
        if (following && !following.url && !following.loading && (device.auto(following.msg) || cache.has(following.msg))) following.load(true).catch(() => {});
      }
      previousLarge.addEventListener('click', () => { void step(-1); });
      nextLarge.addEventListener('click', () => { void step(1); });
      lightbox.addEventListener('keydown', event => {
        if (!browsing || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        // In a right-to-left page the next photo is on the left.
        const forward = (event.key === 'ArrowLeft') === rightToLeft();
        void step(forward ? 1 : -1);
      });
      large.style.touchAction = 'pan-y pinch-zoom';
      // A mouse drag would otherwise start the browser's own image drag and cancel the swipe.
      large.draggable = false;
      large.addEventListener('dragstart', event => event.preventDefault());
      large.addEventListener('pointercancel', () => { swipeStart = null; });
      large.addEventListener('pointerdown', event => { swipeStart = browsing && !zoomed() ? { x: event.clientX, y: event.clientY } : null; });
      large.addEventListener('pointerup', event => {
        if (!swipeStart) return;
        const dx = event.clientX - swipeStart.x, dy = event.clientY - swipeStart.y;
        swipeStart = null;
        if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        swiped = true;
        // Swiping toward the reading direction brings the next photo.
        void step((dx > 0) === rightToLeft() ? 1 : -1);
      });
      // The click that ends a swipe must not also zoom the photo.
      lightbox.addEventListener('click', event => { if (swiped) { swiped = false; event.stopPropagation(); event.preventDefault(); } }, true);
      lightbox.addEventListener('close', () => { browsing = null; swiped = false; delete lightbox.dataset.state; paintSteps(); });
      function buildImage(msg) {
        const name = fileLabel(msg), root = create('button', 'image-note'), image = create('img'); root.type = 'button'; root.dataset.state = 'loading'; root.setAttribute('aria-label', 'نمایش تصویر ' + name); root.append(image);
        if (/^chapar-(emoji|sticker)\.(webp|png)$/.test(name)) root.classList.add('cc-custom-'+name.split('-')[1].split('.')[0]);
        let hint = null;
        image.decoding='async';
        root.manual=()=>{
          if(root.url || root.loading || root.disposed)return;
          root.dataset.state='manual';
          root.setAttribute('aria-label','دریافت تصویر '+name);
          if(!hint){
            hint=create('span','image-manual');
            hint.textContent='دریافت تصویر · '+fileSize(msg.media.size);
            root.append(hint);
          }
        };
        root.load=async automatic=>{
          if(root.url || root.loading || root.disposed)return;
          root.loading=true;
          hint?.remove();
          hint=null;
          root.dataset.state='loading';
          try {
            const blob=await download(msg,undefined,automatic);
            if(root.disposed)return;
            root.url=URL.createObjectURL(blob);
            image.alt=name;
            image.src=root.url;
            root.setAttribute('aria-label','نمایش تصویر '+name);
            delete root.dataset.state;
          } catch {
            root.loading=false;
            root.manual();
          } finally {root.loading=false;}
        };
        if(!device.auto(msg) && !cache.has(msg))root.manual();
        root.addEventListener('click',()=>{
          if(!root.url){root.load(false);return;}
          const siblings=root.albumNotes?.length ? root.albumNotes : [root];
          browsing={notes:siblings,index:Math.max(0,siblings.indexOf(root))};
          paintSteps();
          showLarge(root);
          lightbox.showModal();
        });
        return root;
      }
      // Only visible attachments may start speculative downloads. Manual playback
      // and saving never wait for the prefetch queue.
      const visible = new Set(), queue = new Set();
      let running=0;
      function pump(){
        if(document.hidden || window.chaparAppHidden || navigator.onLine===false)return;
        const maximum=device.light() || device.save() ? 1 : 2;
        while(running<maximum && queue.size){
          const root=queue.keys().next().value;
          queue.delete(root);
          const msg=root.msg;
          if(!root.isConnected || root.disposed || !visible.has(root) || root.url || root.player || msg.chatId!==getChat()?.id)continue;
          if(!device.auto(msg) && !cache.has(msg)){root.manual?.();continue;}
          if(!root.load && cache.has(msg))continue;
          running++;
          const work=root.load ? root.load(true) : download(msg,undefined,true);
          work.catch(()=>{}).finally(()=>{running--;pump();});
        }
      }
      function refresh(){
        for(const root of visible){
          if(!root.isConnected || root.disposed){visible.delete(root);continue;}
          queue.add(root);
        }
        pump();
      }
      device.observe(()=>{
        if(navigator.onLine!==false){
          for(const root of visible) if(!device.auto(root.msg))transfers.clear(root.msg.chatId,root.msg.id,true);
        }
        refresh();
      });
      document.addEventListener('visibilitychange',refresh);
      const observer=typeof IntersectionObserver==='function' ? new IntersectionObserver(entries=>{
        for(const {target:root,isIntersecting} of entries){
          if(isIntersecting && !root.disposed){visible.add(root); queue.add(root);}
          else {visible.delete(root);queue.delete(root);}
        }
        pump();
      }) : null;
      function dispose(note){
        observer?.unobserve(note);
        queue.delete(note);
        visible.delete(note);
        note.disposed=true;
        note.cleanup?.();
        if(note.player){
          window.ChaparPlayer?.remove(note.msg.id);
          note.detach?.();
          note.player.pause();
          if (note.player.src.startsWith('blob:')) URL.revokeObjectURL(note.player.src);
          note.player.removeAttribute('src');
          note.player.load();
        }
        if(note.url){
          if(large.src===note.url){ lightbox.close();large.removeAttribute('src'); }
          URL.revokeObjectURL(note.url);
          note.querySelector('img')?.removeAttribute('src');
        }
        notes.delete(note.msg.id);
      }
      function evict(force=false){
        for(const note of notes.values()){
          if(!force && notes.size<=(device.light()?8:CACHED_NOTES))return;
          if(note.isConnected || (note.player && !note.player.paused))continue;
          dispose(note);
        }
      }
      function revoke(chatId,id){
        transfers.clear(chatId,id);
        cache.clear(chatId,id);
        if(id)inflight.delete(chatId+':'+id);
        for(const root of notes.values())if(root.msg.chatId===chatId && (!id || root.msg.id===id))dispose(root);
      }
      function enhance(bubble, msg) {
        if(msg.deletedAt){ revoke(msg.chatId,msg.id);return; }
        if (msg.albumItems) { enhanceAlbum(bubble, msg); return; }
        if (msg.albumUpload && albumPending) {
          const slot = bubble.querySelector('.message-text');
          if (!slot) return;
          let note = notes.get(msg.id);
          if (!note) { note = albumPending(msg.albumUpload); note.msg = msg; notes.set(msg.id, note); }
          bubble.classList.add('has-media', 'media-upload', 'media-album');
          slot.replaceWith(note);
          return;
        }
        if (!msg.media) return;
        if (msg.upload) {
          const slot = bubble.querySelector('.message-text');
          if (!slot) return;
          let note = notes.get(msg.id);
          if (!note) {
            note = buildUpload(msg);
            note.msg = msg;
            notes.set(msg.id, note);
          }
          bubble.classList.add('has-media', 'media-upload', 'media-' + msg.media.kind);
          slot.replaceWith(note);
          return;
        }
        const slot = bubble.querySelector('.message-text'), settings = KINDS[msg.media.kind], plain = msg.media.kind === 'image' ? buildImage : msg.media.kind === 'file' ? (stream?.playable(msg) && playAudio ? buildPlayableFile : buildFile) : null; if (!slot || (!settings && !plain)) return;
        let note = notes.get(msg.id);
        if (!note) {
          note = plain ? plain(msg) : buildNote(msg, settings);
          note.msg=msg;
          notes.set(msg.id,note);
          if(observer)observer.observe(note);
          else if(note.load)note.manual();
        }
        bubble.classList.add('has-media', 'media-' + msg.media.kind); slot.replaceWith(note);
      }
      return {
        enhance,
        reviewFile,
        local,
        shrink: shrinkImage,
        sendFile,
        receive: download,
        save: msg => saveFile(msg, fileLabel(msg)),
        dismissAttachment,
        hasAttachment: () => !!pending?.attachment,
        busy: () => !!pending || !!recording || transfers.busy(),
        reset() { pending = null; if (recording) stop(false); else show(false); },
        revoke,
        evict,
        stats:cache.stats,
        clear(chatId,kind){
          cacheEpoch++;
          cache.clear(chatId,undefined,kind);
          for(const root of notes.values()){
            if((!chatId || chatId===root.msg.chatId) && (!kind || device.category(root.msg)===kind) && !root.isConnected && (!root.player || root.player.paused)) dispose(root);
          }
        },
        purge() {
          cacheEpoch++;
          inflight.clear();
          cache.reset();
          window.ChaparPlayer?.stop();
          this.reset();
          for(const note of notes.values())dispose(note);
        },
      };
    },
  };
})();
