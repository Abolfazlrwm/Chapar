/*! Chapar Messenger · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// A hint never contains the message or call. Data is fetched from the normal
// authenticated endpoints. A missing module or unsupported server keeps HTTP working.
(() => {
  'use strict';
  function open({ token, start, recover, list, calls, secure, skipRoom, hidden, revoked }) {
    let socket = null;
    let ready = false;
    let stopped = false;
    let paused = false;
    let attempt = 0;
    let started = false;
    let retry = null;
    let deadline = null;
    let heartbeat = null;
    let connectedAt = 0;
    let lastPong = 0;
    const scheduled = new Map();
    const lastRun = new Map();
    const online = () => !stopped && !paused && navigator.onLine !== false;
    const healthy = () =>
      online() && ready && socket?.readyState === WebSocket.OPEN && Date.now() - lastPong < 32000;

    function initial() {
      if (started || stopped) return;
      started = true;
      start();
    }
    // Avoid a gap between the initial snapshot and subscription on a fast
    // network. A slow handshake cannot block startup on an older server.
    const starter = setTimeout(initial, 400);

    function schedule(action, delay, spacing) {
      if (scheduled.has(action)) return;
      const remaining = (lastRun.get(action) || 0) + spacing - Date.now();
      scheduled.set(
        action,
        setTimeout(
          () => {
            scheduled.delete(action);
            if (!online() || (action !== calls && hidden())) return;
            lastRun.set(action, Date.now());
            action();
          },
          Math.max(delay, remaining),
        ),
      );
    }
    function hint(raw) {
      let notice;
      try {
        notice = JSON.parse(raw);
      } catch {
        return;
      }
      if (notice?.kind === 'revoked') {
        stop();
        revoked();
        return;
      }
      if (notice?.kind === 'calls') schedule(calls, 40, 200);
      else if (!hidden()) {
        if (notice?.kind === 'secure') schedule(secure, 160, 1000);
        if (notice?.kind === 'list' || (notice?.kind === 'messages' && !skipRoom(notice.room))) {
          // A fixed trailing slot (not a resetting debounce) guarantees progress
          // in a busy channel and combines a burst into one snapshot.
          schedule(list, 240, 1500);
        }
      }
    }
    function detach() {
      clearTimeout(deadline);
      clearInterval(heartbeat);
      ready = false;
      const previous = socket;
      socket = null;
      if (!previous) return;
      previous.onopen = previous.onmessage = previous.onclose = previous.onerror = null;
      try {
        previous.close();
      } catch {
        /* already closing */
      }
    }
    function lost(code) {
      const wasReady = ready;
      if (ready && Date.now() - connectedAt > 15000) attempt = 0;
      detach();
      if (code === 4001) {
        stop();
        revoked();
        return;
      }
      if (!online()) return;
      if (wasReady && !hidden()) schedule(calls, 50, 500);
      if (!started) initial();
      const backoff = Math.min(1000 * 2 ** Math.min(attempt++, 7), 120000);
      retry = setTimeout(connect, backoff * (0.75 + Math.random() * 0.25));
    }
    function connect() {
      clearTimeout(retry);
      if (socket || !online()) return;
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
      try {
        socket = new WebSocket(`${scheme}//${location.host}/api/ws/sync`, [
          'chapar.v1',
          'chapar.token.' + token,
        ]);
      } catch {
        lost();
        return;
      }
      const current = socket;
      const expire = () => {
        if (socket === current) lost();
      };
      deadline = setTimeout(expire, 12000);
      current.onmessage = (event) => {
        if (socket !== current) return;
        if (!ready) {
          if (event.data !== 'ready') return;
          ready = true;
          connectedAt = lastPong = Date.now();
          clearTimeout(starter);
          clearTimeout(deadline);
          heartbeat = setInterval(() => {
            if (socket !== current) return;
            clearTimeout(deadline);
            deadline = setTimeout(expire, 8000);
            try {
              current.send('ping');
            } catch {
              expire();
            }
          }, 20000);
          if (!started) initial();
          else if (!hidden()) recover();
          else schedule(calls, 60, 500);
        } else if (event.data === 'pong') {
          lastPong = Date.now();
          clearTimeout(deadline);
        } else if (typeof event.data === 'string') hint(event.data);
      };
      current.onclose = (event) => {
        if (socket === current) lost(event.code);
      };
      current.onerror = () => {
        /* onclose or the handshake deadline handles retry */
      };
    }
    function pause() {
      paused = true;
      clearTimeout(retry);
      for (const timer of scheduled.values()) clearTimeout(timer);
      scheduled.clear();
      detach();
    }
    function resume() {
      if (stopped) return;
      paused = false;
      if (ready && !healthy()) detach();
      if (!socket) connect();
    }
    function stop() {
      stopped = true;
      clearTimeout(starter);
      pause();
    }
    connect();
    return { healthy, pause, resume, stop };
  }
  window.ChaparLive = { open };
})();
