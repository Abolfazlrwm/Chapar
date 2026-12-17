/*! Chapar writer · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { suggestionToken, insertSuggestion } from './desk-core.js';

export function createWriter(ctx, replies, manage, tr, number) {
  const { input, menu, current, active, normalize } = ctx;
  let options = [];
  let index = -1;
  let live = null;
  const meter = document.createElement('output');
  meter.id = 'dk-length';
  meter.dir = 'ltr';
  meter.hidden = true;
  meter.setAttribute('aria-live', 'off');
  input.after(meter);
  menu.id = 'dk-suggestions';
  menu.classList.add('dk-suggest');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', menu.id);
  input.setAttribute('aria-haspopup', 'listbox');
  function hide() {
    live = null;
    index = -1;
    options = [];
    menu.hidden = true;
    menu.replaceChildren();
    input.removeAttribute('aria-activedescendant');
  }
  function move(next) {
    if (index >= 0) menu.children[index]?.setAttribute('aria-selected', 'false');
    index = (next + options.length) % options.length;
    const item = menu.children[index];
    item.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', item.id);
    if (index === 0) menu.scrollTop = 0;
    else item.scrollIntoView({ block: 'nearest' });
  }
  function insert(value, token) {
    const chat = active();
    if (!chat || chat.secure || !ctx.canPost(chat)) return;
    const next = insertSuggestion(input.value, token, value);
    input.value = next.value;
    input.focus({ preventScroll: true });
    input.setSelectionRange(next.caret, next.caret);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    hide();
  }
  function choose(position) {
    if (!live || live.value !== input.value || live.chat !== active()?.id || !options[position])
      return hide();
    const { token } = live;
    const choice = options[position];
    hide();
    if (choice.manage) manage();
    else insert(choice.value, token);
  }
  function key(event) {
    if (
      !live ||
      menu.hidden ||
      !options.length ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return false;
    if (event.key === 'Escape') hide();
    else if (event.key === 'ArrowDown') move(index + 1);
    else if (event.key === 'ArrowUp') move(index - 1);
    else if (!event.shiftKey && (event.key === 'Tab' || event.key === 'Enter')) choose(index);
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  function suggest() {
    const chat = active();
    const limit = chat?.secure ? 8000 : 10000;
    const size = input.value.trim().length;
    meter.hidden = !chat || size < limit * 0.9;
    if (!meter.hidden) {
      meter.textContent = `${number(size)} / ${number(limit)}`;
      meter.classList.toggle('dk-over', size > limit);
    }
    const token = suggestionToken(input.value, input.selectionStart, input.selectionEnd);
    if (!token || !current() || !chat || chat.secure || !ctx.canPost(chat)) return hide();
    const q = normalize(token.query);
    let rows;
    if (token.kind === 'mention') {
      if (chat.type !== 'group' || chat.isChannel) return hide();
      rows = ctx
        .members(chat.id)
        .filter(
          (person) =>
            person.id !== current().id &&
            person.username &&
            (normalize(person.username).startsWith(q) || normalize(person.displayName).includes(q)),
        )
        .slice(0, 6)
        .map((person) => ({
          title: person.displayName || person.username,
          detail: '@' + person.username,
          value: '@' + person.username,
        }));
      menu.setAttribute('aria-label', tr('اعضای گروه', 'Group members'));
    } else {
      rows = replies()
        .filter((row) => normalize(row.title).includes(q) || normalize(row.body).includes(q))
        .slice(0, 5)
        .map((row) => ({ title: row.title, detail: row.body, value: row.body }));
      if (rows.length)
        rows.push({ title: tr('مدیریت پاسخ‌ها', 'Manage quick replies'), detail: '+', manage: true });
      menu.setAttribute('aria-label', tr('پاسخ‌های آماده', 'Quick replies'));
    }
    if (!rows.length) return hide();
    live = { chat: chat.id, value: input.value, token };
    options = rows;
    index = -1;
    const buttons = rows.map((row, position) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.id = 'dk-pick-' + position;
      item.className = 'mention-row';
      item.tabIndex = -1;
      item.dataset.noI18n = '';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', 'false');
      const name = document.createElement('strong');
      const detail = document.createElement('small');
      name.dir = 'auto';
      detail.dir = token.kind === 'mention' ? 'ltr' : 'auto';
      name.textContent = row.title;
      detail.textContent = row.detail;
      item.append(name, detail);
      item.addEventListener('mousedown', (event) => event.preventDefault());
      item.addEventListener('click', () => choose(position));
      return item;
    });
    menu.replaceChildren(...buttons);
    menu.hidden = false;
    move(0);
  }
  input.addEventListener('click', suggest);
  input.addEventListener('keyup', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) suggest();
  });
  document.addEventListener('pointerdown', (event) => {
    if (live && input !== event.target && !menu.contains(event.target)) hide();
  });
  return { suggest, key, hide };
}
