/*! Chapar player · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
(() => {
  const tr = (fa, en) => (window.ChaparI18n?.language === 'en' ? en : fa);
  let now = null;
  let speed = 1;
  function stop() {
    if (!now) return;
    const old = now;
    now = null;
    old.events.abort();
    old.player.pause();
    old.bar.remove();
  }
  function attach(player, message) {
    window.dispatchEvent(new Event('chapar-voice-start'));
    if (now?.player === player) return;
    stop();
    const bar = document.createElement('section');
    bar.className = 'cp-player';
    bar.dataset.noI18n = '';
    bar.setAttribute('aria-label', tr('پخش‌کنندهٔ شناور', 'Mini player'));
    const events = new AbortController();
    now = { player, bar, events, id: message.id };
    const button = (text, label, run) => {
      const node = document.createElement('button');
      node.type = 'button';
      node.textContent = text;
      node.title = label;
      node.setAttribute('aria-label', label);
      node.addEventListener('click', run);
      bar.append(node);
      return node;
    };
    const pause = button('Ⅱ', tr('پخش یا مکث', 'Play or pause'), () => {
      if (player.paused) player.play().catch(() => stop());
      else player.pause();
    });
    const seek = document.createElement('input');
    seek.type = 'range';
    seek.min = 0;
    seek.max = 1000;
    seek.value = 0;
    seek.dir = 'ltr';
    seek.setAttribute('aria-label', tr('موقعیت پخش', 'Seek'));
    bar.append(seek);
    const duration = () =>
      Number.isFinite(player.duration) && player.duration > 0
        ? player.duration
        : message.media.durationMs / 1000;
    seek.oninput = () => {
      if (duration()) player.currentTime = (duration() * Number(seek.value)) / 1000;
    };
    const rates = [1, 1.25, 1.5, 2, 0.75];
    const rate = button(speed + '×', tr('سرعت پخش', 'Playback speed'), () => {
      speed = rates[(rates.indexOf(speed) + 1) % rates.length];
      player.playbackRate = speed;
      rate.textContent = speed + '×';
    });
    rate.dir = 'ltr';
    button('×', tr('بستن پخش‌کننده', 'Close player'), stop);
    const update = () => {
      pause.textContent = player.paused ? '▶' : 'Ⅱ';
      if (duration()) seek.value = (1000 * player.currentTime) / duration();
    };
    for (const type of ['play', 'pause', 'timeupdate', 'durationchange'])
      player.addEventListener(type, update, { signal: events.signal });
    player.addEventListener('ended', stop, { signal: events.signal });
    player.playbackRate = speed;
    document.body.append(bar);
    update();
  }
  function zoom(image, dialog, actions) {
    let scale = 1;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet-button';
    button.textContent = '1×';
    button.title = tr('بزرگ‌نمایی تصویر', 'Zoom image');
    const update = (value, anchor = 'center') => {
      scale = Math.max(1, Math.min(4, value));
      image.style.transformOrigin = anchor;
      image.style.transform = `scale(${scale})`;
      image.style.cursor = scale > 1 ? 'zoom-out' : 'zoom-in';
      button.textContent = scale + '×';
    };
    button.onclick = () => update(scale >= 3 ? 1 : Math.floor(scale) + 1);
    image.addEventListener('click', (event) => {
      event.stopPropagation();
      update(scale === 1 ? 2 : 1, `${event.offsetX}px ${event.offsetY}px`);
    });
    image.addEventListener(
      'wheel',
      (event) => {
        if (event.ctrlKey) return;
        event.preventDefault();
        update(scale + (event.deltaY > 0 ? -0.25 : 0.25), `${event.offsetX}px ${event.offsetY}px`);
      },
      { passive: false },
    );
    dialog.addEventListener('close', () => update(1));
    actions.prepend(button);
  }
  window.ChaparPlayer = {
    attach,
    stop,
    zoom,
    remove: (id) => {
      if (now?.id === id) stop();
    },
  };
})();
