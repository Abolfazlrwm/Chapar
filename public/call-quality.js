/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
(() => {
  'use strict';
  const tr = (fa, en) => (window.ChaparI18n?.language === 'en' ? en : fa);
  // These are ceilings, not estimates of throughput. No media or network stats
  // leave this device. Never toggle a user's camera or microphone track here.
  const limits = [
    { audio: 22000, video: 0, fps: 0, short: 0 },
    { audio: 28000, video: 150000, fps: 10, short: 180 },
    { audio: 38000, video: 480000, fps: 20, short: 360 },
    { audio: 48000, video: 1200000, fps: 30, short: 720 },
  ];
  function ceiling(mode, save, light) {
    if (mode === 'voice') return 0;
    if (mode === 'data' || save) return 1;
    if (light) return 2;
    return mode === 'high' ? 3 : 2;
  }
  // Ignore isolated spikes. Recover by one step only after four healthy samples.
  function adapt(state, stats, max) {
    const { loss, rtt, jitter, available } = stats;
    const severe =
      loss >= 0.15 || rtt >= 0.95 || jitter >= 0.18 || (available != null && available < 105000);
    const poor =
      loss >= 0.055 || rtt >= 0.45 || jitter >= 0.08 || (available != null && available < 300000);
    const highRisk = available != null && available < 900000;
    const target = Math.min(max, severe ? 0 : poor ? 1 : highRisk ? 2 : 3);
    const reliable = [loss, rtt, jitter, available].some(Number.isFinite);
    const level = Math.min(state.level, max);
    if (target === level || !reliable) return { level, good: 0, bad: 0 };
    if (target < level) {
      if (state.bad >= 1) return { level: target, good: 0, bad: 0 };
      return { level, bad: state.bad + 1, good: 0 };
    }
    if (state.good >= 3) return { level: level + 1, good: 0, bad: 0 };
    return { level, bad: 0, good: state.good + 1 };
  }
  function measure(report, previous) {
    const next = new Map();
    let activePair = null,
      nominated = null,
      loss = null,
      rtt = null,
      jitter = null;
    for (const row of report.values()) {
      if (row.type === 'transport' && row.selectedCandidatePairId)
        activePair = report.get(row.selectedCandidatePairId);
      if (row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded') nominated = row;
      if (row.type === 'remote-inbound-rtp') {
        if (Number.isFinite(row.fractionLost)) loss = Math.max(loss || 0, row.fractionLost);
        if (Number.isFinite(row.roundTripTime)) rtt = Math.max(rtt || 0, row.roundTripTime);
      }
      if (row.type !== 'inbound-rtp') continue;
      if (Number.isFinite(row.jitter)) jitter = Math.max(jitter || 0, row.jitter);
      if (!Number.isFinite(row.packetsLost) || !Number.isFinite(row.packetsReceived)) continue;
      const old = previous.get(row.id);
      next.set(row.id, { lost: row.packetsLost, received: row.packetsReceived });
      if (!old) continue;
      const lost = Math.max(0, row.packetsLost - old.lost),
        received = row.packetsReceived - old.received;
      if (received >= 0 && received + lost >= 12) loss = Math.max(loss || 0, lost / (lost + received));
    }
    const pair = activePair || nominated;
    if (Number.isFinite(pair?.currentRoundTripTime)) rtt = Math.max(rtt || 0, pair.currentRoundTripTime);
    const available = Number.isFinite(pair?.availableOutgoingBitrate)
      ? pair.availableOutgoingBitrate
      : null;
    return { counters: next, stats: { loss, rtt, jitter, available } };
  }
  async function configure(sender, level, stopped) {
    if (!sender?.track || !sender.getParameters || !sender.setParameters) return false;
    const video = sender.track.kind === 'video';
    const tier = limits[level];
    const p = sender.getParameters();
    if (!p.encodings?.length || stopped()) return false;
    // Single-camera calls. Never change the number of encodings or touch mute.
    for (const entry of p.encodings) {
      if (video) {
        entry.active = level > 0;
        if (level) {
          const { width, height } = sender.track.getSettings?.() || {};
          const short = Math.min(width || 360, height || 360);
          entry.maxBitrate = tier.video;
          entry.maxFramerate = tier.fps;
          entry.scaleResolutionDownBy = Math.max(1, short / tier.short);
        }
      } else entry.maxBitrate = tier.audio;
    }
    await sender.setParameters(p);
    return true;
  }
  const names = [
    tr('اولویت صدا', 'Voice first'),
    tr('کم‌مصرف', 'Low data'),
    tr('متعادل', 'Balanced'),
    tr('کیفیت بالا', 'High quality'),
  ];
  function mount() {
    const root = document.createElement('section');
    root.className = 'cq-panel';
    root.dataset.noI18n = '';
    root.hidden = true;
    const head = document.createElement('div');
    const summary = document.createElement('strong');
    const details = document.createElement('span');
    const picker = document.createElement('select');
    picker.id = 'cq-mode';
    picker.setAttribute('aria-label', tr('کیفیت ارسال این تماس', 'Outgoing call quality'));
    for (const [key, name] of [
      ['auto', tr('تطبیقی', 'Adaptive')],
      ['data', tr('کم‌مصرف', 'Low data')],
      ['high', tr('بالاتر', 'Higher')],
      ['voice', tr('فقط ارسال صدا', 'Send audio only')],
    ]) {
      picker.add(new Option(name, key));
    }
    head.append(summary, picker);
    root.append(head, details);
    let dispose = null;
    function stop() {
      dispose?.();
      dispose = null;
      picker.onchange = null;
      root.hidden = true;
      summary.textContent = details.textContent = '';
    }
    function attach(peer) {
      stop();
      const policy = window.ChaparDevice;
      const video = peer.getSenders?.().some((s) => s.track?.kind === 'video');
      picker.options[3].disabled = !video;
      picker.value = policy?.prefs().call || 'auto';
      root.hidden = false;
      let closed = false,
        working = false,
        queued = false,
        applied = -1,
        possible = true;
      let counters = new Map(),
        stats = {};
      const max = () => ceiling(picker.value, policy?.save(), policy?.light());
      let state = { level: max(), bad: 0, good: 0 };
      function paint() {
        if (closed) return;
        root.dataset.tier = String(state.level);
        root.dataset.applied = String(possible && applied === state.level);
        summary.textContent = !possible
          ? tr('مدیریت مرورگر', 'Browser managed')
          : video && state.level === 0
            ? tr('ارسال تصویر متوقف است', 'Outgoing video paused')
            : names[state.level];
        const pieces = [];
        if (Number.isFinite(stats.rtt))
          pieces.push(tr('تأخیر ', 'RTT ') + Math.round(stats.rtt * 1000) + ' ms');
        if (Number.isFinite(stats.loss))
          pieces.push(tr('افت بسته ', 'Loss ') + (stats.loss * 100).toFixed(1) + '%');
        details.textContent = pieces.join(' · ') || tr('در حال سنجش اتصال…', 'Measuring connection…');
      }
      async function sample(reset = false) {
        if (closed) return;
        if (working) {
          queued = queued || reset;
          return;
        }
        working = true;
        try {
          if (reset) {
            applied = -1;
            const limit = max();
            state = {
              level: Math.min(limit, stats.loss >= 0.15 || stats.rtt >= 0.95 ? 0 : limit),
              bad: 0,
              good: 0,
            };
          } else if (peer.getStats && peer.connectionState === 'connected') {
            try {
              const snapshot = measure(await peer.getStats(), counters);
              if (closed) return;
              counters = snapshot.counters;
              stats = snapshot.stats;
              state = adapt(state, stats, max());
            } catch {
              /* Some WebViews expose no local stats. Keep a static ceiling. */
            }
          }
          if (
            peer.connectionState === 'connected' &&
            peer.signalingState === 'stable' &&
            state.level !== applied
          ) {
            const senders = peer.getSenders().filter((sender) => sender.track);
            const target = state.level;
            const results = await Promise.all(
              senders.map(async (sender) => {
                try {
                  return await configure(sender, target, () => closed);
                } catch {
                  return false;
                }
              }),
            );
            if (closed) return;
            possible = !!results.length && results.every(Boolean);
            applied = possible ? target : -1;
          }
        } catch {
          possible = false;
        } finally {
          working = false;
          paint();
          if (queued && !closed) {
            queued = false;
            void sample(true);
          }
        }
      }
      picker.onchange = () => sample(true);
      const watch = policy?.observe(() => sample(true));
      const timer = setInterval(() => sample(), 3500);
      dispose = () => {
        closed = true;
        clearInterval(timer);
        watch?.();
        counters.clear();
      };
      void sample(true);
    }
    return { root, stop, attach };
  }
  window.ChaparQuality = { measure, adapt, ceiling, mount };
})();
