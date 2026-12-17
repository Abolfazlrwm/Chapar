/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { tr, num, el, button, labeled, line, title, note } from './hub.js';
const paths = {
  play: 'M7 4l13 8-13 8z',
  pause: 'M7 5v14m10-14v14',
  next: 'm5 5 11 7-11 7zM19 5v14',
  previous: 'm19 5-11 7 11 7zM5 5v14',
  shuffle: 'M3 6h2c6 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2q2 0 4-3m6-7q1-2 3-2h3m-3-3 3 3-3 3',
  repeat: 'M4 10V8q0-3 3-3h12m-3-3 3 3-3 3M20 14v2q0 3-3 3H5m3-3-3 3 3 3',
  volume: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14',
  silent: 'M3 9h4l5-5v16l-5-5H3zM16 10l5 5m0-5-5 5',
  up: 'm6 14 6-6 6 6',
  down: 'm6 10 6 6 6-6',
  song: 'M9 18V6l12-3v12M9 10l12-3M9 18a3 2.5 0 1 1-6 0 3 2.5 0 0 1 6 0M21 15a3 2.5 0 1 1-6 0 3 2.5 0 0 1 6 0',
};
function glyph(key) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'cc-glyph');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[key]);
  if (key === 'play' || key === 'pause') path.setAttribute('stroke-width', key === 'pause' ? '4' : '2');
  if (key === 'play') path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}
function control(label, key, handler, id = '') {
  const node = button('', handler, 'cc-icon cc-text', id);
  node.title = label;
  node.setAttribute('aria-label', label);
  node.append(glyph(key));
  return node;
}
function clock(s) {
  if (!Number.isFinite(s)) return '--:--';
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}
function range(label, max, value, handler) {
  const node = el('input');
  node.setAttribute('aria-label', label);
  node.type = 'range';
  node.max = max;
  node.value = value;
  node.min = '0';
  node.oninput = () => handler(Number(node.value));
  return node;
}
export function createMusic(ctx) {
  const audio = new Audio();
  audio.preload = 'none';
  audio.dataset.chaparMusic = '1';
  const mini = el('aside', 'cc-mini');
  mini.dataset.noI18n = '';
  mini.hidden = true;
  const tray = button('', () => open(), 'cc-text cc-copy', 'cc-show-queue');
  const miniPlay = control(tr('پخش', 'Play'), 'play', toggle, 'cc-mini-toggle');
  const nextLabel = tr('بعدی', 'Next');
  mini.append(
    miniPlay,
    tray,
    control(nextLabel, 'next', () => step(1)),
    labeled(
      tr('توقف', 'Stop'),
      () => {
        reset();
        refresh();
      },
      'close',
      'cc-text',
    ),
  );
  document.body.append(mini);
  let queue = [],
    current = null,
    panel = null,
    order = [],
    position = -1;
  let token = 0,
    loading = false,
    rate = 1,
    repeat = 0,
    shuffle = false,
    failed = '',
    src = '',
    streaming = false,
    buffering = false,
    detach = null,
    warmed = '';
  const repeatModes = [
    tr('بدون تکرار', 'Repeat off'),
    tr('تکرار همه', 'Repeat all'),
    tr('یک قطعه', 'Repeat one'),
  ];
  const id = (t) => (t.file ? t.id : t.msg.chatId + ':' + t.msg.id);
  const source = (track) =>
    track.file ? tr('فقط روی این دستگاه', 'On this device') : track.msg.senderName;
  function arrange() {
    order = queue.slice();
    if (shuffle && order.length > 1) {
      if (current) order = order.filter((item) => item !== current);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      if (current) order.unshift(current);
    }
    position = order.indexOf(current);
  }
  const session = navigator.mediaSession;
  const handlers = {
    play: () => {
      if (audio.paused) toggle();
    },
    pause: () => audio.pause(),
    previoustrack: () => step(-1),
    nexttrack: () => step(1),
    seekbackward: (e) => seek(audio.currentTime - (e.seekOffset || 10)),
    seekforward: (e) => seek(audio.currentTime + (e.seekOffset || 10)),
    seekto: (e) => seek(e.seekTime),
    stop: () => {
      reset();
      refresh();
    },
  };
  function mediaKeys(active) {
    if (!session) return;
    for (const [key, handler] of Object.entries(handlers)) {
      try {
        session.setActionHandler(key, active ? handler : null);
      } catch {}
    }
    try {
      session.metadata =
        active && current
          ? new MediaMetadata({ title: current.name, artist: source(current), album: 'Chapar' })
          : null;
    } catch {}
  }
  function reset() {
    token++;
    current = null;
    position = -1;
    failed = '';
    loading = false;
    buffering = false;
    streaming = false;
    detach?.();
    detach = null;
    audio.pause();
    // Removing the source also closes a streaming connection, so a stopped track uses no data.
    audio.removeAttribute('src');
    audio.load();
    if (src) URL.revokeObjectURL(src);
    src = '';
    mediaKeys(false);
  }
  function seek(t) {
    if (Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(t, audio.duration));
  }
  async function play(track) {
    if (!track) return;
    reset();
    const mine = token;
    current = track;
    position = order.indexOf(track);
    loading = true;
    refresh();
    try {
      if (track.msg && (!ctx.allowed(track.msg.chatId) || ctx.hidden(track.msg)))
        throw Error(tr('این قطعه در دسترس نیست.', 'Track unavailable.'));
      // A file on this device plays from there; otherwise stream when allowed, or load it whole.
      let data = track.file || (track.msg ? await ctx.local?.(track.msg) : null);
      if (mine !== token) return;
      if (!data && track.msg && ctx.stream?.streamable(track.msg)) {
        streaming = true;
        const release = await ctx.stream.attach(audio, track.msg);
        if (mine !== token) {
          release();
          return;
        }
        detach = release;
        src = audio.src;
      } else {
        data ||= await ctx.picture(track.msg);
        if (mine !== token) return;
        src = URL.createObjectURL(data);
        audio.src = src;
      }
      audio.playbackRate = rate;
      await audio.play();
    } catch (err) {
      if (mine === token)
        failed =
          err.name === 'NotAllowedError'
            ? tr('پخش را لمس کنید.', 'Tap Play to start.')
            : tr('دریافت یا پخش ممکن نشد. دوباره تلاش کنید.', 'Cannot load or play. Tap Play to retry.');
    } finally {
      if (mine === token) {
        loading = false;
        sync();
      }
    }
  }
  function toggle() {
    if (loading) {
      reset();
      refresh();
      return;
    }
    if (!audio.paused) return audio.pause();
    if (!current || failed || !src) return play(current || order[0]);
    return audio.play().catch(() => {
      failed = tr('پخش ممکن نیست.', 'Cannot play.');
      sync();
    });
  }
  function step(dir, automatic = false) {
    if (!order.length) return;
    if (automatic && repeat === 2) {
      seek(0);
      audio.play().catch(() => {});
      return;
    }
    if (automatic && repeat === 0 && position === order.length - 1) {
      audio.pause();
      seek(0);
      sync();
      return;
    }
    const at = position === -1 ? 0 : (position + dir + order.length) % order.length;
    return play(order[at]);
  }
  function remove(track) {
    if (track === current) reset();
    queue = queue.filter((t) => t !== track);
    arrange();
    refresh();
  }
  function move(i, dir) {
    [queue[i], queue[i + dir]] = [queue[i + dir], queue[i]];
    shuffle = false;
    arrange();
    refresh();
  }
  function add(items) {
    const all = new Map(queue.map((track) => [id(track), track]));
    for (const track of items) if (!all.has(id(track)) && all.size < 200) all.set(id(track), track);
    queue = [...all.values()];
    arrange();
  }
  function sync() {
    mini.hidden = !!panel || !current;
    const waiting = buffering && !failed ? tr('در حال بافر · ', 'Buffering · ') : '';
    tray.textContent = failed || (current ? waiting + current.name : '');
    tray.title = tray.textContent;
    mini.dataset.buffering = buffering ? '1' : '0';
    for (const btn of [miniPlay, panel?.toggle]) {
      if (!btn) continue;
      const state = loading ? 'loading' : audio.paused ? 'play' : 'pause';
      if (btn.dataset.playback === state) continue;
      btn.dataset.playback = state;
      btn.title = loading ? tr('لغو', 'Cancel') : audio.paused ? tr('پخش', 'Play') : tr('مکث', 'Pause');
      btn.setAttribute('aria-label', btn.title);
      btn.replaceChildren(loading ? '…' : glyph(state));
    }
    if (!panel) return;
    panel.error.textContent = failed;
    panel.error.hidden = !failed;
    panel.progress.value =
      Number.isFinite(audio.duration) && audio.duration
        ? String(Math.round((1000 * audio.currentTime) / audio.duration))
        : '0';
    // What is already buffered shows behind the playhead, like Telegram's grey bar.
    const ahead = streaming && ctx.stream ? ctx.stream.buffered(audio) : src ? 1 : 0;
    const wrap = panel.progress.parentElement;
    wrap?.style.setProperty('--buffered', (ahead * 100).toFixed(1) + '%');
    if (wrap) wrap.dataset.streaming = streaming ? '1' : '0';
    panel.elapsed.textContent = clock(audio.currentTime);
    panel.total.textContent = clock(audio.duration);
    if (panel.status) {
      panel.status.hidden = !streaming;
      panel.status.textContent = buffering
        ? tr('در حال بافر…', 'Buffering…')
        : tr('پخش تدریجی · ', 'Streaming · ') + Math.round(ahead * 100).toLocaleString(tr('fa-IR', 'en-GB')) + tr('٪ آماده', '% ready');
    }
  }
  // The next streamed track gets its address shortly before it is needed.
  function warmNext() {
    if (!streaming || !Number.isFinite(audio.duration) || audio.duration - audio.currentTime > 20) return;
    const next = order[(position + 1) % order.length];
    if (!next?.msg || next === current || !ctx.stream?.streamable(next.msg)) return;
    const key = next.msg.chatId + ':' + next.msg.id;
    if (warmed === key) return;
    warmed = key;
    ctx.stream.ticket(next.msg).catch(() => {});
  }
  const voice = () => {
    audio.pause();
    mediaKeys(false);
    mini.hidden = true;
  };
  window.addEventListener('chapar-voice-start', voice);
  audio.onplay = () => {
    window.ChaparPlayer?.stop();
    mediaKeys(true);
    sync();
  };
  audio.onended = () => step(1, true);
  audio.onpause = audio.ondurationchange = audio.onprogress = sync;
  audio.ontimeupdate = () => {
    sync();
    warmNext();
  };
  audio.onwaiting = () => {
    buffering = true;
    sync();
  };
  audio.onplaying = audio.oncanplay = () => {
    buffering = false;
    sync();
  };
  audio.onerror = () => {
    // A stream renews an expired address by itself; only a lasting error is shown.
    setTimeout(() => {
      if (!audio.error || !current) return;
      failed = tr('این قطعه پخش نشد. دوباره تلاش کنید.', 'This track could not play. Try again.');
      buffering = false;
      sync();
    }, 1500);
  };
  function refresh() {
    if (!panel || !panel.root.isConnected) {
      sync();
      return;
    }
    const { body } = panel;
    body.replaceChildren();
    const picker = el('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.accept = 'audio/*,.flac,.m4a,.ogg,.opus,.wav,.mp3';
    picker.hidden = true;
    picker.id = 'cc-audio-files';
    picker.onchange = () => {
      add(
        Array.from(picker.files)
          .filter(
            (file) =>
              file.type.startsWith('audio/') || /\.(flac|mp3|m4a|aac|wav|opus|ogg)$/i.test(file.name),
          )
          .map((file) => ({ file, id: crypto.randomUUID(), name: file.name })),
      );
      refresh();
    };
    const pick = button(tr('از دستگاه', 'Local files'), () => picker.click(), '', 'cc-local');
    const album = button(
      tr('صدای گفتگو', 'Chat audio'),
      () => ctx.open('library', ctx.active().id),
      'cc-text',
    );
    album.hidden = !ctx.active() || ctx.active().secure;
    const toolbar = line(pick, album);
    if (queue.length)
      toolbar.append(
        button(
          tr('پاک‌کردن', 'Clear'),
          () => {
            reset();
            queue = [];
            arrange();
            refresh();
          },
          'cc-text',
          'cc-clear',
        ),
      );
    body.append(picker, toolbar);
    if (!queue.length) {
      body.append(
        el(
          'p',
          'cc-empty',
          tr(
            'صف پخش خالی است. موسیقی را از دستگاه یا گالری گفتگو انتخاب کنید. فایل محلی جایی ارسال نمی‌شود.',
            'Choose tracks from your device or a chat gallery. Local files are not uploaded.',
          ),
        ),
      );
      mini.hidden = true;
      return;
    }
    const track = current || order[0];
    const art = el('div', 'cc-art');
    art.append(glyph('song'));
    const caption = line(art, title(track.name, source(track)));
    caption.id = 'cc-now';
    const elapsed = note(''),
      total = note('');
    const progress = range(tr('موقعیت پخش', 'Playback position'), '1000', '0', (v) =>
      seek((v / 1000) * audio.duration),
    );
    progress.id = 'cc-seek';
    // The buffered share of a streamed track shows as a quiet bar behind the slider.
    const seekWrap = el('span', 'cc-seek-wrap');
    seekWrap.append(progress);
    const timeline = line(elapsed, seekWrap, total);
    timeline.dir = 'ltr';
    timeline.classList.add('cc-timeline');
    const prev = control(tr('قبلی', 'Previous'), 'previous', () => step(-1), 'cc-prev');
    const next = control(nextLabel, 'next', () => step(1), 'cc-next');
    const toggleBtn = control(tr('پخش', 'Play'), 'play', toggle, 'cc-toggle');
    toggleBtn.className = 'cc-btn cc-main cc-toggle';
    const shuffleBtn = control(
      tr('تصادفی', 'Shuffle'),
      'shuffle',
      () => {
        shuffle = !shuffle;
        arrange();
        refresh();
      },
      'cc-shuffle',
    );
    shuffleBtn.setAttribute('aria-pressed', String(shuffle));
    const repeatBtn = control(
      repeatModes[repeat],
      'repeat',
      () => {
        repeat = (repeat + 1) % 3;
        refresh();
      },
      'cc-repeat',
    );
    repeatBtn.setAttribute('aria-pressed', String(repeat !== 0));
    if (repeat === 2) repeatBtn.append('1');
    const controls = line(shuffleBtn, prev, toggleBtn, next, repeatBtn);
    controls.dir = 'ltr';
    controls.classList.add('cc-transport');
    const speed = button(
      rate + '×',
      () => {
        const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        rate = rates[(rates.indexOf(rate) + 1) % rates.length];
        audio.playbackRate = rate;
        speed.textContent = rate + '×';
      },
      '',
      'cc-speed',
    );
    speed.title = tr('سرعت پخش', 'Speed');
    const mute = control(
      tr('قطع یا وصل صدا', 'Mute / unmute'),
      audio.muted ? 'silent' : 'volume',
      () => {
        audio.muted = !audio.muted;
        refresh();
      },
      'cc-mute',
    );
    const volume = range(tr('بلندی صدا', 'Volume'), '100', audio.volume * 100, (v) => {
      audio.volume = v / 100;
      audio.muted = false;
      mute.replaceChildren(glyph('volume'));
    });
    volume.id = 'cc-volume';
    const secondary = line(mute, volume, speed);
    secondary.dir = 'ltr';
    secondary.classList.add('cc-volume');
    const error = note('');
    error.setAttribute('role', 'status');
    const status = note('');
    status.id = 'cc-stream-status';
    status.hidden = true;
    const list = el('div', 'cc-list');
    list.id = 'cc-tracks';
    queue.forEach((item, index) => {
      const pick = button('', () => (item === current ? toggle() : play(item)), 'cc-text cc-song');
      pick.append(
        el('span', 'cc-no', item === current ? '♫' : num(index + 1)),
        title(item.name, source(item)),
      );
      pick.setAttribute('aria-pressed', String(item === current));
      const up = control(tr('بالا', 'Up'), 'up', () => move(index, -1));
      up.disabled = !index;
      const down = control(tr('پایین', 'Down'), 'down', () => move(index, 1));
      down.disabled = index === queue.length - 1;
      list.append(
        line(
          pick,
          up,
          down,
          labeled(tr('حذف از صف', 'Remove from queue'), () => remove(item), 'close', 'cc-text'),
        ),
      );
    });
    body.append(
      caption,
      timeline,
      controls,
      secondary,
      status,
      error,
      line(
        el('h3', '', tr('صف پخش', 'Queue') + ' · ' + num(queue.length)),
        note(shuffle ? tr('تصادفی', 'Shuffle') : repeatModes[repeat]),
      ),
      list,
    );
    Object.assign(panel, { toggle: toggleBtn, progress, elapsed, total, error, status });
    sync();
  }
  function open(options = {}) {
    const { root, onLeave } = ctx.panel(tr('پخش موسیقی', 'Music player'), options.back);
    const body = el('div', 'cc-stack');
    root.append(body);
    panel = { root, body };
    onLeave(() => {
      panel = null;
      sync();
    });
    if (options.replace) {
      reset();
      queue = [];
      add(options.replace);
      play(order[0]);
    } else if (options.play) {
      add([options.play]);
      play(queue.find((row) => id(row) === id(options.play)));
    } else if (options.add) add([options.add]);
    refresh();
  }
  return {
    open,
    revoke(chatId, msgId) {
      const denied = (track) => track?.msg?.chatId === chatId && (!msgId || track.msg.id === msgId);
      if (current && denied(current)) reset();
      queue = queue.filter((t) => !denied(t));
      arrange();
      refresh();
    },
    destroy() {
      window.removeEventListener('chapar-voice-start', voice);
      reset();
      mini.remove();
      queue = [];
      order = [];
    },
  };
}
