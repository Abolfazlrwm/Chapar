/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const source = readFileSync('public/device.js', 'utf8');
const unit = 1048576;
function setup() {
  let now = 0;
  const local = new Map();
  const connection = { type: 'wifi', effectiveType: '4g', saveData: false };
  const context = {
    window: {},
    navigator: { onLine: true, connection, deviceMemory: 2 },
    addEventListener: () => {},
    document: { documentElement: { classList: { toggle: () => {} } } },
    localStorage: { getItem: (key) => local.get(key), setItem: (key, value) => local.set(key, value) },
    Date: { now: () => now },
    setTimeout: () => {},
    clearTimeout: () => {},
  };
  vm.runInNewContext(source, context);
  return { device: context.window.ChaparDevice, local, connection, advance: (value) => (now += value) };
}
function make(id, size, chatId = 'one', kind = 'image', mime = 'image/jpeg') {
  return { chatId, id, media: { kind, mime, size } };
}
test('Byte LRU by conversation, unique entries, expiry and clear by kind', () => {
  const { device, local, advance } = setup();
  assert.ok(device.light());
  const cache = device.makeCache();
  const x = make('x', 2 * unit),
    y = make('y', 3 * unit, 'other'),
    z = make('z', 4 * unit, 'one', 'file', 'text/plain');
  for (const msg of [x, y, x]) cache.put(msg, { size: msg.media.size });
  assert.equal(cache.stats().total, 5 * unit);
  assert.equal(cache.get(x).size, 2 * unit);
  cache.put(z, { size: z.media.size });
  assert.equal(cache.get(y), null);
  assert.equal(cache.stats().count, 2);
  assert.equal(cache.stats().saved, 2 * unit);
  assert.equal(cache.stats().rows[0].types.file, 4 * unit);
  cache.clear('one', undefined, 'file');
  assert.equal(cache.stats().total, 2 * unit);
  cache.put({ ...z, expiresAt: 45 }, { size: z.media.size });
  cache.put({ ...z, deletedAt: 45 }, { size: z.media.size });
  assert.equal(cache.stats().total, 2 * unit);
  advance(31 * 60000);
  assert.equal(cache.stats().total, 0);
  cache.put(x, { size: x.media.size });
  device.update({ budget: 0 });
  assert.equal(cache.stats().total, 0);
  cache.reset();
  assert.equal(cache.stats().hits, 0);
  assert.deepEqual([...local.keys()], ['chapar-device-v2', 'chapar_auto_images']);
});
test('Network-specific policies, typed media, saver, manual, 2G and unknown link', () => {
  const { device, connection } = setup();
  const pic = make('x', 2 * unit);
  const voice = make('v', 52000, 'one', 'voice', 'audio/ogg');
  assert.equal(device.auto(pic), true);
  connection.type = 'cellular';
  assert.equal(device.auto(pic), false);
  connection.type = undefined;
  assert.equal(device.network().name, 'unknown');
  assert.equal(device.auto(voice), false);
  const prefs = device.prefs();
  prefs.rules.unknown.types.push('voice');
  device.update(prefs);
  assert.equal(device.auto(voice), true);
  const small = make('small', 40000);
  device.update({ mode: 'save' });
  assert.equal(device.auto(voice), false);
  assert.equal(device.auto(small), true);
  assert.equal(device.auto(make('gif', 20, 'one', 'image', 'image/gif')), false);
  assert.equal(device.auto(make('medium', 131073)), false);
  connection.effectiveType = 'slow-2g';
  assert.equal(device.auto(small), false);
  connection.effectiveType = '4g';
  device.update({ mode: 'manual' });
  assert.equal(device.auto(small), false);
  connection.saveData = true;
  device.update({ mode: 'normal' });
  assert.equal(device.auto(small), false);
});
