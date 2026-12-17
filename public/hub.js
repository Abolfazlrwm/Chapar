/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Optional features share the app's lifecycle; no third-party scripts or persistent content store.
export const english = window.ChaparI18n?.language === 'en';
export const tr = (fa, en) => (english ? en : fa);
export const locale = english ? 'en-GB' : 'fa-IR';
export const num = (x) => Number(x).toLocaleString(locale);
export const stamp = (when) =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(when);
export function bytes(value) {
  const i = value >= 1048576 ? 2 : value >= 1024 ? 1 : 0;
  return (
    (value / 1024 ** i).toLocaleString(locale, { maximumFractionDigits: 1 }) + ' ' + ['B', 'KB', 'MB'][i]
  );
}
export function el(tag, cls = '', text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
export const note = (text) => el('p', 'cc-note', text);
export function ico(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ui-icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
export function button(text, handler, cls = '', id = '') {
  const node = el('button', 'cc-btn ' + cls, text);
  node.type = 'button';
  if (id) node.id = id;
  node.onclick = async (event) => {
    if (node.dataset.busy) return;
    node.dataset.busy = '1';
    try {
      await handler(event, node);
    } catch (e) {
      if (node.isConnected) document.getElementById('feature-status').textContent = e.message;
    } finally {
      delete node.dataset.busy;
    }
  };
  return node;
}
export function labeled(text, handler, icon, cls = '', id = '') {
  const node = button('', handler, cls + ' cc-icon', id);
  node.title = text;
  node.setAttribute('aria-label', text);
  node.append(ico(icon));
  return node;
}
export function field(label, value = '', max = 100, kind = 'text') {
  const input = el(kind === 'textarea' ? 'textarea' : 'input', 'cc-field');
  if (kind !== 'textarea') input.type = kind;
  input.maxLength = max;
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  input.dir = 'auto';
  input.value = value;
  return input;
}
export function line(...parts) {
  const node = el('div', 'cc-line');
  node.append(...parts);
  return node;
}
export function title(primary, secondary) {
  const node = el('div', 'cc-copy');
  node.append(el('bdi', 'cc-title', primary));
  if (secondary) node.append(el('bdi', 'cc-note', secondary));
  return node;
}
export function tabs(items, current, select, id = '') {
  const row = el('div', 'cc-tabs');
  for (const [key, name] of items) {
    const btn = button(name, () => select(key), '', id ? `${id}-${key}` : '');
    btn.setAttribute('aria-pressed', String(key === current));
    row.append(btn);
  }
  return row;
}
export function createHub(context) {
  let dispose = null;
  let player = null;
  let room = null;
  let dead = false;
  function leave() {
    dispose?.();
    room = null;
    dispose = null;
  }
  function panel(name, back, roomId) {
    const gen = context.show(name, '<section id="cp-panel" class="cc" data-no-i18n></section>');
    const root = document.getElementById('cp-panel');
    const scroller = document.getElementById('feature-content');
    scroller.scrollTop = 0;
    const alive = () => !dead && root.isConnected && gen === context.generation();
    const cleanups = [];
    dispose = () => cleanups.forEach((fn) => fn());
    room = roomId;
    if (back) {
      const btn = button(tr('بازگشت', 'Back'), back, 'cc-text cc-back');
      btn.prepend(ico('back'));
      root.append(btn);
    }
    return { root, alive, onLeave: (fn) => cleanups.push(fn) };
  }
  async function open(screen, arg) {
    const generation = context.generation();
    const valid = () => !dead && context.current() && generation === context.generation();
    const features = {
      resources: () => import('./resources.js'),
      library: () => import('./library.js'),
      music: () => import('./music.js'),
      metrics: () => import('./metrics.js'),
      social: () => import('./social.js'),
      bots: () => import('./bots.js'),
      express: () => import('./express.js'),
    };
    const module = await features[screen]();
    if (!valid()) return;
    const ctx = { ...context, panel, open };
    if (screen === 'music') {
      player ??= module.createMusic(ctx);
      return player.open(arg);
    }
    return module.open(ctx, arg);
  }
  return {
    open,
    leave,
    revoke(chatId, id) {
      if (room === chatId) context.close();
      player?.revoke(chatId, id);
    },
    destroy() {
      dead = true;
      leave();
      player?.destroy();
      player = null;
    },
  };
}
