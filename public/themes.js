/*! Chapar appearance · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Resolve the saved look before the first paint. Only named, bundled colors are accepted.
(() => {
  'use strict';
  const schema = {
    accent: ['mono', 'amber', 'ocean', 'mint', 'violet', 'rose', 'sunset'],
    mode: ['dark', 'light', 'system'],
    wall: ['plain', 'paper', 'dots', 'grid'],
    density: ['roomy', 'compact'],
    corners: ['soft', 'round', 'square'],
    glass: ['off', 'on'],
    previews: ['on', 'off'],
  };
  // A preset changes the paint only, never privacy, layout or per-room exceptions.
  const presets = {
    black: { mode: 'dark', accent: 'mono', wall: 'plain', glass: 'off' },
    amber: { mode: 'dark', accent: 'amber', wall: 'plain', glass: 'off' },
  };
  const accents = schema.accent;
  const modes = schema.mode;
  const walls = schema.wall;
  const loginKey = 'chapar-skin-login';
  const accountKey = (id) => 'chapar-studio-v1:' + id;
  const sanitize = (source) => {
    const prefs = {};
    for (const [key, options] of Object.entries(schema)) {
      const value = source?.[key];
      prefs[key] = options.includes(value) ? value : options[0];
    }
    if (source?.wall === 'lagoon') prefs.wall = 'plain';
    if (source?.wall === 'dusk') prefs.wall = 'paper';
    return prefs;
  };
  function withPreset(current, key) {
    if (!Object.hasOwn(presets, key)) throw new Error('Unknown preset');
    return { ...sanitize(current), ...presets[key] };
  }
  function presetOf(current) {
    return (
      Object.keys(presets).find((key) =>
        Object.entries(presets[key]).every(([field, value]) => current[field] === value),
      ) || null
    );
  }
  function initialPrefs(saved, loginMode) {
    if (saved?.prefs) return sanitize(saved.prefs);
    return sanitize({ mode: loginMode });
  }
  function importStyle(payload) {
    const fields = payload?.style;
    if (!fields || !['chapar-style/1', 'chapar-style/2'].includes(payload.format))
      throw new Error('Unknown style');
    for (const [key, choices] of Object.entries(schema)) {
      if (
        payload.format === 'chapar-style/1' &&
        (key === 'mode' || (key === 'wall' && ['dusk', 'lagoon'].includes(fields[key])))
      )
        continue;
      if (!choices.includes(fields[key])) throw new Error('Unknown theme value');
    }
    // The v1 export did not carry a brightness preference; it used OS brightness.
    return sanitize(payload.format === 'chapar-style/1' ? { ...fields, mode: 'system' } : fields);
  }
  const exportStyle = (prefs) => ({ format: 'chapar-style/2', style: sanitize(prefs) });
  const styleFor = (prefs, override) => ({
    accent: accents.includes(override?.accent) ? override.accent : prefs.accent,
    wall: walls.includes(override?.wall) ? override.wall : prefs.wall,
  });
  function cleanRooms(rows) {
    const result = new Map();
    if (!Array.isArray(rows)) return result;
    for (const row of rows.slice(-200)) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || !/^[a-zA-Z0-9_-]{1,150}$/.test(row[0]))
        continue;
      const style = row[1];
      if (!accents.includes(style?.accent) || !walls.includes(style?.wall)) continue;
      result.set(row[0], { accent: style.accent, wall: style.wall });
    }
    return result;
  }
  const resolve = (mode, dark) => (mode === 'dark' || (mode === 'system' && dark) ? 'dark' : 'light');
  const api = {
    schema,
    sanitize,
    withPreset,
    presetOf,
    initialPrefs,
    importStyle,
    exportStyle,
    styleFor,
    cleanRooms,
    resolve,
    accountKey,
  };
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') module.exports = api;
    return;
  }
  const doc = document.documentElement;
  const device = window.matchMedia('(prefers-color-scheme: dark)');
  const read = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      return null;
    }
  };
  const loginChoice = () => {
    const value = read(loginKey);
    return modes.includes(value) ? value : null;
  };
  const login = () => initialPrefs(null, loginChoice());
  function paint(prefs) {
    const theme = resolve(prefs.mode, device.matches);
    const previous = doc.dataset.theme;
    for (const [key, value] of Object.entries({ ...prefs, theme })) {
      if (doc.dataset[key] !== value) doc.dataset[key] = value;
    }
    const night = theme === 'dark';
    const color = night ? '#000000' : '#ffffff';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
    document.querySelectorAll('#skin-login-toggle use,#skin-toggle use').forEach((mark) => {
      mark.setAttribute('href', night ? '#i-sun' : '#i-moon');
    });
    if (previous !== theme || window.Android) {
      try {
        window.Android?.setTheme?.(!night);
      } catch {}
    }
    return theme;
  }
  const initialUser = read('chapar_msg_user');
  const restore = () =>
    initialPrefs(initialUser?.id ? read(accountKey(initialUser.id)) : null, loginChoice());
  paint(restore());
  window.ChaparTheme = { ...api, paint, login, loginChoice, device };
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('skin-login-toggle');
    const showLogin = () => document.getElementById('auth-overlay')?.style.display !== 'none';
    if (showLogin()) paint(login());
    toggle?.addEventListener('click', () => {
      const next = doc.dataset.theme === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(loginKey, JSON.stringify(next));
      } catch {}
      paint(sanitize({ mode: next }));
    });
    device.addEventListener?.('change', () => {
      if (showLogin() && doc.dataset.mode === 'system') paint(login());
    });
  });
})();
