/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
(() => {
  'use strict';
  const unit = 1048576;
  const prefKey = 'chapar-device-v2';
  const kinds = ['photo', 'gif', 'voice', 'audio', 'video', 'file'];
  const profiles = ['wifi', 'mobile', 'unknown'];
  const option = (value, set, defaultValue) => (set.includes(value) ? value : defaultValue);
  const weakPhone = () =>
    (navigator.deviceMemory > 0 && navigator.deviceMemory <= 2) ||
    (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 2);
  function readPrefs() {
    let data = {},
      images = true;
    try {
      images = localStorage.getItem('chapar_auto_images') !== '0';
      data = JSON.parse(localStorage.getItem(prefKey) || '{}') || {};
    } catch {}
    const rules = {};
    for (const key of profiles) {
      const prev = data.rules?.[key];
      const types = Array.isArray(prev?.types) ? prev.types : images ? ['photo', 'gif'] : [];
      const fallback = { wifi: 4096, mobile: 512, unknown: 1024 }[key];
      rules[key] = {
        types: kinds.filter((k) => types.includes(k)),
        kb: option(prev?.kb, [128, 256, 512, 1024, 2048, 4096, 8192, 16384], fallback),
      };
    }
    return {
      mode: option(data.mode, ['normal', 'save', 'manual'], 'normal'),
      device: option(data.device, ['auto', 'light', 'full'], 'auto'),
      budget: option(data.budget, [0, 8, 16, 32, 64, 128], weakPhone() ? 8 : 32),
      minutes: option(data.minutes, [5, 30, 120, 0], 30),
      call: option(data.call, ['auto', 'data', 'high'], 'auto'),
      // Keep unfinished transfers on this device after the app closes: ask once, then remember.
      keep: option(data.keep, ['ask', 'on', 'off'], 'ask'),
      // Progressive playback of music and video before the whole file arrives.
      stream: option(data.stream, ['always', 'wifi', 'never'], 'always'),
      rules,
    };
  }
  let prefs = readPrefs();
  const link = () => navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  function network() {
    const hint = link();
    const name =
      hint?.type === 'cellular'
        ? 'mobile'
        : ['wifi', 'ethernet'].includes(hint?.type)
          ? 'wifi'
          : 'unknown';
    const constrained = !!hint?.saveData || /2g/.test(hint?.effectiveType || '');
    return { name, constrained, offline: navigator.onLine === false };
  }
  const category = (msg) => {
    const { kind, mime } = msg.media;
    if (kind === 'image') return mime === 'image/gif' ? 'gif' : 'photo';
    if (kind === 'voice') return 'voice';
    if (kind === 'video' || mime.startsWith('video/')) return 'video';
    return mime.startsWith('audio/') ? 'audio' : 'file';
  };
  function auto(msg) {
    const net = network();
    if (net.offline || prefs.mode === 'manual' || net.constrained || !msg?.media) return false;
    const rule = prefs.rules[net.name],
      type = category(msg);
    if (!rule.types.includes(type) || msg.media.size > rule.kb * 1024) return false;
    if (prefs.mode === 'save' && (type !== 'photo' || msg.media.size > 128 * 1024)) return false;
    if (msg.media.kind !== 'image' && (msg.media.size > prefs.budget * unit || msg.expiresAt))
      return false;
    return true;
  }
  const light = () => prefs.device === 'light' || (prefs.device === 'auto' && weakPhone());
  // Streaming starts playback after the first bytes; 'never' waits for the whole file.
  function streaming() {
    const net = network();
    if (net.offline || prefs.stream === 'never') return false;
    if (prefs.stream === 'wifi' && net.name !== 'wifi') return false;
    return true;
  }
  const save = () => prefs.mode !== 'normal' || network().constrained;
  const listeners = new Set();
  const publish = () => {
    document.documentElement.classList.toggle('cp-low-work', light());
    for (const fn of listeners) fn();
  };
  function update(patch) {
    const next = { ...prefs, ...patch };
    try {
      localStorage.setItem(prefKey, JSON.stringify(next));
      localStorage.setItem(
        'chapar_auto_images',
        profiles.some((key) => next.rules[key].types.includes('photo')) ? '1' : '0',
      );
    } catch {
      return false;
    }
    prefs = readPrefs();
    publish();
    return true;
  }
  function toggleImages(value) {
    const rules = {};
    for (const key of profiles) {
      const rule = prefs.rules[key];
      const types = rule.types.filter((k) => k !== 'photo' && k !== 'gif');
      if (value) types.push('photo', 'gif');
      rules[key] = { ...rule, types };
    }
    return update({ rules });
  }
  addEventListener('storage', (e) => {
    if (e.key === prefKey) {
      prefs = readPrefs();
      publish();
    }
  });
  link()?.addEventListener?.('change', publish);
  for (const event of ['online', 'offline']) addEventListener(event, publish);
  publish();

  // No shared HTTP cache or disk store for private attachments. Entries live in a
  // single signed-in tab. Eviction only drops reusable copies, not active playback.
  function makeCache() {
    const entries = new Map();
    let total = 0,
      hits = 0,
      saved = 0,
      expiryTimer = null;
    const key = (msg) => msg.chatId + ':' + msg.id;
    function remove(k) {
      const entry = entries.get(k);
      if (!entry) return;
      total -= entry.blob.size;
      entries.delete(k);
    }
    function maintain() {
      clearTimeout(expiryTimer);
      const cutoff = prefs.minutes * 60000;
      const current = Date.now();
      while (entries.size) {
        const [k, first] = entries.entries().next().value;
        const left = first.at + cutoff - current;
        if (total > prefs.budget * unit || entries.size > 512 || (cutoff && left <= 0)) remove(k);
        else {
          if (cutoff) expiryTimer = setTimeout(maintain, Math.max(100, left));
          break;
        }
      }
    }
    listeners.add(maintain);
    function clear(chat, id, type) {
      for (const [k, e] of entries) {
        if ((!chat || e.chatId === chat) && (!id || e.id === id) && (!type || e.kind === type))
          remove(k);
      }
      maintain();
    }
    function put(msg, blob) {
      if (
        msg.expiresAt ||
        msg.deletedAt ||
        !msg.media ||
        blob.size > prefs.budget * unit ||
        blob.size !== msg.media.size
      )
        return;
      const k = key(msg);
      remove(k);
      entries.set(k, { chatId: msg.chatId, id: msg.id, blob, kind: category(msg), at: Date.now() });
      total += blob.size;
      maintain();
    }
    function get(msg) {
      const k = key(msg);
      if (!entries.has(k)) return null;
      maintain();
      const e = entries.get(k);
      if (!e || msg.expiresAt || msg.deletedAt || !msg.media || msg.media.size !== e.blob.size)
        return null;
      entries.delete(k);
      e.at = Date.now();
      entries.set(k, e);
      hits++;
      saved += e.blob.size;
      return e.blob;
    }
    function stats() {
      maintain();
      const grouped = new Map();
      for (const entry of entries.values()) {
        const row = grouped.get(entry.chatId) || { chatId: entry.chatId, size: 0, count: 0, types: {} };
        row.size += entry.blob.size;
        row.count++;
        row.types[entry.kind] = (row.types[entry.kind] || 0) + entry.blob.size;
        grouped.set(entry.chatId, row);
      }
      return {
        total,
        hits,
        saved,
        count: entries.size,
        limit: prefs.budget * unit,
        rows: [...grouped.values()].sort((a, b) => b.size - a.size),
      };
    }
    return {
      put,
      get,
      clear,
      stats,
      has: (msg) => entries.has(key(msg)),
      reset() {
        clear();
        hits = saved = 0;
      },
    };
  }
  window.ChaparDevice = {
    prefs: () => JSON.parse(JSON.stringify(prefs)),
    profiles,
    kinds,
    network,
    category,
    update,
    auto,
    light,
    save,
    streaming,
    toggleImages,
    makeCache,
    observe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
})();
