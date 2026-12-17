/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const sandbox = { window: {} };
vm.runInNewContext(readFileSync('public/call-quality.js', 'utf8'), sandbox);
const { adapt, ceiling, measure } = sandbox.window.ChaparQuality;
const health = { available: 1500000, loss: 0.002, rtt: 0.07 };
test('One outlier does not pause video; sustained loss does. Recovery is gradual.', () => {
  let state = { level: 3, good: 0, bad: 0 };
  const sample = (stats) => {
    state = adapt(state, stats, 3);
    return state.level;
  };
  assert.equal(sample({ loss: 0.3 }), 3);
  assert.equal(sample(health), 3);
  assert.equal(sample({ rtt: 0.6 }), 3);
  assert.equal(sample({ jitter: 0.12 }), 1);
  assert.equal(sample({ available: 50000 }), 1);
  assert.equal(sample({ loss: 0.21 }), 0);
  for (let n = 0; n < 5; n++) assert.equal(sample({}), 0);
  for (let n = 0; n < 12; n++) assert.equal(sample(health), Math.floor((n + 1) / 4));
  assert.equal(adapt(state, health, 0).level, 0);
});
test('Outgoing bitrate, round trip and delta counters prefer the active pair, ignore reset counters', () => {
  const report = (lost, received) =>
    new Map([
      ['t', { type: 'transport', selectedCandidatePairId: 'p' }],
      ['p', { type: 'candidate-pair', availableOutgoingBitrate: 562000, currentRoundTripTime: 0.32 }],
      [
        'q',
        { type: 'candidate-pair', nominated: true, state: 'succeeded', availableOutgoingBitrate: 90000 },
      ],
      [
        's',
        { type: 'inbound-rtp', id: 's', packetsLost: lost, packetsReceived: received, jitter: 0.012 },
      ],
    ]);
  const first = measure(report(9, 200), new Map());
  const next = measure(report(19, 290), first.counters);
  assert.equal(next.stats.loss, 0.1);
  assert.equal(next.stats.rtt, 0.32);
  assert.equal(next.stats.available, 562000);
  assert.equal(measure(report(0, 0), next.counters).stats.loss, null);
  assert.equal(ceiling('high', true, false), 1);
  assert.equal(ceiling('high', false, true), 2);
  assert.equal(ceiling('data', false, false), 1);
  assert.equal(ceiling('voice', false, false), 0);
});
