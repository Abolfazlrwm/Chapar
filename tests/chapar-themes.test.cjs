const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const source = readFileSync('public/themes.js', 'utf8');
const scope = { module: { exports: {} } };
vm.runInNewContext(source, scope);
const themes = scope.module.exports;
const plain = (data) => JSON.parse(JSON.stringify(data));

test('new accounts are plain black even when the device prefers light mode', () => {
  const base = themes.sanitize({});
  assert.equal(base.accent, 'mono');
  assert.equal(base.mode, 'dark');
  assert.equal(base.wall, 'plain');
  assert.equal(themes.resolve(base.mode, false), 'dark');
  assert.equal(themes.resolve('system', false), 'light');
  assert.equal(themes.resolve('system', true), 'dark');
  assert.equal(themes.resolve(base.mode, true), 'dark');
  assert.equal(themes.resolve('dark', false), 'dark');
  assert.equal(themes.resolve('light', true), 'light');
});
test('eight named choices yield fourteen real day/night palette sets', () => {
  const css = readFileSync('public/themes.css', 'utf8');
  const colors = themes.schema.accent;
  assert.equal(colors.length, 7);
  assert(colors.includes('amber'));
  const paints = new Set();
  for (const name of colors) {
    for (const mode of ['light', 'dark']) {
      const match = css.match(
        new RegExp(`\\[data-theme=['"]${mode}['"]\\]\\[data-accent=['"]${name}['"]\\]\\s*\\{([^}]*)\\}`),
      );
      assert.ok(match, `${name} ${mode}`);
      const tokens = Object.fromEntries(
        Array.from(match[1].matchAll(/--([a-z-]+):\s*(#[a-fA-F\d]+);/g), (m) => [m[1], m[2]]),
      );
      for (const key of [
        'bg-primary',
        'bg-secondary',
        'msg-sent',
        'msg-received',
        'meta-sent',
        'accent-color',
      ])
        assert.ok(tokens[key]);
      paints.add(tokens['msg-sent']);
    }
  }
  assert.equal(paints.size, 14);
});
test('room theme overrides are local and reversible, globals stay intact', () => {
  const base = themes.sanitize({ accent: 'violet', mode: 'dark' });
  const rooms = themes.cleanRooms([['alpha', { accent: 'amber', wall: 'paper', text: 'ignored' }]]);
  assert.deepEqual(plain(themes.styleFor(base, rooms.get('alpha'))), { accent: 'amber', wall: 'paper' });
  assert.deepEqual(plain(themes.styleFor(base, rooms.get('beta'))), { accent: 'violet', wall: 'plain' });
  rooms.delete('alpha');
  assert.deepEqual(plain(themes.styleFor(base, rooms.get('alpha'))), {
    accent: 'violet',
    wall: 'plain',
  });
});
test('older appearance exports remain readable and translate old wallpapers', () => {
  const old = {
    accent: 'ocean',
    wall: 'dusk',
    density: 'compact',
    glass: 'on',
    previews: 'off',
    corners: 'round',
  };
  const current = themes.importStyle({ format: 'chapar-style/1', style: old });
  assert.equal(current.wall, 'paper');
  assert.equal(current.accent, 'ocean');
  assert.equal(current.mode, 'system');
  old.wall = 'lagoon';
  assert.equal(themes.importStyle({ format: 'chapar-style/1', style: old }).wall, 'plain');
});
test('style round-trip contains neither private folder names nor room IDs', () => {
  const value = themes.sanitize({ mode: 'dark', accent: 'amber', wall: 'grid', corners: 'square' });
  const data = themes.exportStyle({
    ...value,
    rooms: [['private-id', {}]],
    folders: ['private-folder'],
  });
  assert.equal(data.format, 'chapar-style/2');
  assert(!JSON.stringify(data).includes('private-'));
  assert.deepEqual(plain(themes.importStyle(data)), plain(value));
});
test('unknown palette entries never become a device preference', () => {
  assert.throws(() => themes.importStyle({ format: 'chapar-style/2', style: { wall: 'alien' } }));
  assert.equal(themes.cleanRooms([false, null, {}, ['invalid', { accent: 'unavailable' }]]).size, 0);
  assert.equal(themes.sanitize({ accent: 'unknown' }).accent, 'mono');
  assert.equal(
    themes.cleanRooms(
      Array.from({ length: 250 }, (_, i) => [String(i), { accent: 'rose', wall: 'paper' }]),
    ).size,
    200,
  );
});

test('login preferences are only a fallback when the account has no style', () => {
  assert.equal(themes.initialPrefs(null, null).mode, 'dark');
  assert.equal(themes.initialPrefs(null, 'light').mode, 'light');
  assert.equal(themes.initialPrefs({ prefs: { mode: 'system' } }, 'dark').mode, 'system');
  const saved = { prefs: { mode: 'light', accent: 'rose', wall: 'dots' } };
  assert.equal(themes.initialPrefs(saved, 'dark').mode, 'light');
  assert.equal(themes.initialPrefs(saved, null).accent, 'rose');
  assert.equal(themes.initialPrefs(saved, null).wall, 'dots');
});
test('brand shortcut leaves spacing, privacy, geometry and room settings alone', () => {
  const start = themes.sanitize({
    accent: 'violet',
    mode: 'system',
    wall: 'paper',
    glass: 'on',
    density: 'compact',
    previews: 'off',
    corners: 'round',
  });
  const rooms = themes.cleanRooms([['books', { accent: 'mint', wall: 'grid' }]]);
  for (const key of ['black', 'amber']) {
    const selected = themes.withPreset(start, key);
    assert.equal(themes.presetOf(selected), key);
    assert.equal(selected.mode, 'dark');
    assert.equal(selected.wall, 'plain');
    assert.equal(selected.glass, 'off');
    assert.equal(selected.corners, 'round');
    assert.equal(selected.density, 'compact');
    assert.equal(selected.previews, 'off');
    assert.deepEqual(plain(themes.styleFor(selected, rooms.get('books'))), {
      accent: 'mint',
      wall: 'grid',
    });
  }
  assert.equal(start.wall, 'paper');
  assert.equal(themes.presetOf(start), null);
  assert.throws(() => themes.withPreset(start, 'other'));
});
test('PWA start colors and the first HTML paint agree with the black default', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
  const head = readFileSync('public/index.html', 'utf8');
  assert.equal(manifest.background_color, '#000000');
  assert.equal(manifest.theme_color, '#000000');
  assert.match(head, /<html[^>]+data-theme="dark"[^>]+data-accent="mono"[^>]+data-wall="plain"/);
  assert.match(head, /<meta name="theme-color" content="#000000">/);
});
