/*! Chapar Desk · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import {
  MAX_FOLLOWS,
  MAX_REPLIES,
  cleanDesk,
  sameTarget,
  followsAllowed,
  upsertTask,
  dueFirst,
  nextMorning,
  suggestedWidth,
} from './desk-core.js';
import { createWriter } from './writer.js';

const $ = (id) => document.getElementById(id);
const english = window.ChaparI18n?.language === 'en';
const lang = english ? 'en-GB' : 'fa-IR';
const tr = (fa, en) => (english ? en : fa);
const numberFormat = new Intl.NumberFormat(lang);
const number = (value) => numberFormat.format(value);
const dayFormat = new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat(lang, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const titles = {
  desk: tr('میز چاپار', 'Chapar Desk'),
  archive: tr('آرشیو', 'Archive'),
  follow: tr('پیگیری‌ها', 'Follow-ups'),
  replies: tr('پاسخ‌های آماده', 'Quick replies'),
  drafts: tr('پیش‌نویس‌ها', 'Drafts'),
  unread: tr('نخوانده‌ها', 'Unread'),
  pinned: tr('سنجاق‌ها', 'Pinned'),
  groups: tr('گروه‌ها', 'Groups'),
  channels: tr('کانال‌ها', 'Channels'),
  all: tr('همهٔ گفتگوها', 'All chats'),
  open: tr('باز کردن پیام', 'Open original'),
  edit: tr('ویرایش', 'Edit'),
  remove: tr('حذف', 'Remove'),
  more: tr('مشاهدهٔ همه', 'See all'),
  followEdit: tr('زمان پیگیری', 'Follow up'),
  shortcuts: tr('دسترسی سریع', 'Quick access'),
  newChat: tr('گفتگوی جدید', 'New chat'),
  search: tr('جستجوی پیام', 'Find a message'),
  saved: tr('پیام‌های ذخیره‌شده', 'Saved messages'),
  filters: tr('فیلترها و پوشه‌ها', 'Filters & folders'),
};
const sampleReplies = [
  {
    title: tr('رسید', 'Received'),
    body: tr(
      'ممنون، پیام رسید. بررسی می‌کنم و خبر می‌دم.',
      'Thanks, I got it. I’ll check and get back to you.',
    ),
  },
  {
    title: tr('هماهنگی', 'Meet'),
    body: tr('برای هماهنگی، چه ساعتی برات مناسبه؟', 'What time works for you?'),
  },
  {
    title: tr('در راه', 'On my way'),
    body: tr('تو راهم، به‌زودی می‌رسم.', 'On my way. I’ll be there soon.'),
  },
];
function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.classList.add('ui-icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
function button(name, label, action, iconName, style = 'dk-action') {
  const item = el('button', style);
  item.type = 'button';
  item.dataset.dk = name;
  if (iconName) item.append(icon(iconName));
  item.append(el('span', '', label));
  item.addEventListener('click', action);
  return item;
}
function little(name, label, handler, sign) {
  const item = button(name, label, handler, sign, 'icon-btn dk-icon');
  item.querySelector('span').remove();
  item.setAttribute('aria-label', label);
  item.title = label;
  return item;
}
function section(title, link) {
  const box = el('section', 'dk-block');
  const bar = el('div', 'dk-between');
  bar.append(el('h3', 'dk-heading', title));
  if (link) bar.append(link);
  box.append(bar);
  return box;
}
function localTimeInput(time) {
  const d = new Date(time);
  return new Date(time - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
// Reserve room for the active filter. Extra filters remain in the complete picker,
// instead of leaving a cut-off label at the edge of the sidebar.
function setupFilters() {
  const strip = $('chat-list-filters');
  let frame = 0;
  function fit() {
    frame = 0;
    const width = strip.clientWidth;
    if (!width) return;
    const buttons = Array.from(strip.querySelectorAll('button[data-chat-filter]'));
    for (const node of buttons) node.classList.remove('dk-extra');
    const active = buttons.find((node) => node.getAttribute('aria-pressed') === 'true');
    const order = active ? [active, ...buttons.filter((node) => node !== active)] : buttons;
    const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
    const sizes = order.map((node) => node.getBoundingClientRect().width);
    let free = width;
    order.forEach((node, i) => {
      const show = sizes[i] <= free + 0.1;
      if (show) free -= sizes[i] + gap;
      else node.classList.add('dk-extra');
    });
    strip.scrollLeft = 0;
  }
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(fit);
  };
  const resize = new ResizeObserver(queue);
  resize.observe(strip);
  const observer = new MutationObserver(queue);
  observer.observe(strip, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-pressed'],
  });
  document.fonts?.ready?.then(queue);
  queue();
}

function setupGrip() {
  const storage = 'chapar-sidebar-width-v1';
  const grip = $('dk-grip');
  const sidebar = $('sidebar');
  let preferred;
  let drag;
  try {
    preferred = Number(localStorage.getItem(storage));
  } catch {}
  function paint(value) {
    const { width, min, max } = suggestedWidth(value, innerWidth);
    sidebar.style.setProperty('--dk-width', width + 'px');
    grip.setAttribute('aria-valuemin', min);
    grip.setAttribute('aria-valuemax', max);
    grip.setAttribute('aria-valuenow', width);
    grip.setAttribute('aria-valuetext', tr(number(width) + ' پیکسل', width + ' pixels'));
    return width;
  }
  function commit(value) {
    preferred = paint(value);
    try {
      localStorage.setItem(storage, String(preferred));
    } catch {}
  }
  const direction = () => (document.dir === 'rtl' ? -1 : 1);
  grip.title = tr(
    'برای تغییر پهنا بکش یا از کلیدهای جهت استفاده کن. دوبار کلیک برای بازنشانی.',
    'Drag or use the arrow keys. Double-click to reset.',
  );
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    drag = { id: event.pointerId, x: event.clientX, width: sidebar.getBoundingClientRect().width };
    grip.setPointerCapture(event.pointerId);
    sidebar.classList.add('dk-moving');
    event.preventDefault();
  });
  grip.addEventListener('pointermove', (event) => {
    if (drag?.id === event.pointerId) paint(drag.width + direction() * (event.clientX - drag.x));
  });
  const release = (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    if (event.type === 'pointerup') commit(Number(grip.getAttribute('aria-valuenow')));
    else paint(preferred);
    sidebar.classList.remove('dk-moving');
  };
  for (const key of ['pointerup', 'pointercancel', 'lostpointercapture'])
    grip.addEventListener(key, release);
  grip.addEventListener('dblclick', () => commit(364));
  grip.addEventListener('keydown', (event) => {
    const width = Number(grip.getAttribute('aria-valuenow'));
    const step = event.shiftKey ? 32 : 12;
    const values = {
      ArrowLeft: width - direction() * step,
      ArrowRight: width + direction() * step,
      Home: 304,
      End: 510,
      Enter: 364,
    };
    if (!Object.hasOwn(values, event.key)) return;
    event.preventDefault();
    commit(values[event.key]);
  });
  window.addEventListener('resize', () => paint(preferred));
  paint(preferred);
}

export function createDesk(ctx) {
  const home = $('empty-state');
  const board = el('section', 'dk-shell');
  board.id = 'dk-desktop';
  board.dataset.noI18n = '';
  home.append(board);
  setupGrip();
  setupFilters();
  let account = '';
  let state = cleanDesk(null);
  let boardKey = '';
  let modalKey = '';
  let frame = 0;
  let timer = 0;
  const storageKey = () => 'chapar-desk-v1:' + account;
  const findTask = (message) => state.tasks.find((task) => sameTarget(task, message));
  const live = () => account && ctx.current()?.id === account;
  const labels = () => [...state.replies, ...sampleReplies];
  const writer = createWriter(ctx, labels, repliesPanel, tr, number);
  const note = el('div', 'dk-toast');
  note.hidden = true;
  note.setAttribute('role', 'status');
  document.body.append(note);
  function toast(text, undo) {
    clearTimeout(timer);
    note.hidden = false;
    note.replaceChildren(el('span', '', text));
    if (undo)
      note.append(
        button(
          'undo',
          tr('برگردان', 'Undo'),
          () => {
            clearTimeout(timer);
            note.hidden = true;
            if (live()) undo();
          },
          null,
          'dk-link',
        ),
      );
    timer = setTimeout(
      () => {
        note.hidden = true;
        note.replaceChildren();
      },
      undo ? 6500 : 3200,
    );
  }
  function restore() {
    try {
      state = cleanDesk(JSON.parse(localStorage.getItem(storageKey()) || '{}'));
    } catch {
      state = cleanDesk({});
    }
  }
  function save(change) {
    if (!live()) return false;
    const next = cleanDesk({ ...state, ...change });
    try {
      localStorage.setItem(storageKey(), JSON.stringify(next));
    } catch {
      toast(
        tr(
          'ذخیره روی این دستگاه انجام نشد. فضای مرورگر را بررسی کن.',
          'Could not save locally. Check browser storage.',
        ),
      );
      return false;
    }
    state = next;
    refresh();
    return true;
  }
  function panel(title, mode = 'sheet') {
    ctx.show(title, '<div id="cp-panel" class="cp-panel dk-panel" data-no-i18n></div>');
    const root = $('cp-panel');
    root.dataset.desk = mode;
    root.closest('.modal-body').scrollTop = 0;
    return root;
  }
  function go(action) {
    if ($('feature-modal').style.display === 'flex') ctx.close();
    return action();
  }
  function byId(id) {
    return ctx.chats().find((chat) => chat.id === id);
  }
  function openChat(id) {
    const chat = byId(id);
    if (!chat) return toast(tr('این گفتگو در دسترس نیست.', 'Chat is unavailable.'));
    go(() => ctx.select(chat));
  }
  async function jump(task, trigger) {
    if (!live()) return;
    const who = account;
    trigger.disabled = true;
    try {
      await ctx.jump(task.chatId, task.id);
    } catch (error) {
      if (account === who) toast(error.message || tr('پیام پیدا نشد.', 'Message not found.'));
    } finally {
      trigger.disabled = false;
    }
  }
  function applyFilter(id) {
    go(() => ctx.filter(id));
  }
  function openBoard() {
    if (!live()) return;
    const root = panel(titles.desk, 'hub');
    root.classList.add('dk-shell');
    modalKey = '';
    paint();
  }
  function filterPanel() {
    const box = panel(titles.filters);
    const chats = ctx.chats();
    const plain = chats.filter((item) => !item.archived);
    const counts = {
      all: plain.length,
      unread: plain.filter((row) => row.unreadCount > 0).length,
      pinned: plain.filter((row) => row.pinned).length,
      drafts: plain.filter((row) => ctx.draft(row.id).trim()).length,
      groups: plain.filter((row) => row.type === 'group' && !row.isChannel).length,
      channels: plain.filter((row) => row.isChannel).length,
      archive: chats.length - plain.length,
    };
    const symbols = {
      all: 'chats',
      unread: 'eye',
      pinned: 'pin',
      drafts: 'edit',
      groups: 'users',
      channels: 'global',
      archive: 'archive',
    };
    const list = el('div', 'dk-list');
    const add = (id, title, count) => {
      const action = button(
        'filter-' + id,
        title,
        () => applyFilter(id),
        symbols[id] || 'folder',
        'dk-row',
      );
      action.setAttribute('aria-pressed', String(ctx.getFilter() === id));
      action.append(el('small', 'dk-count', number(count)));
      list.append(action);
    };
    for (const [id, count] of Object.entries(counts)) add(id, titles[id], count);
    for (const filter of $('chat-list-filters').querySelectorAll('[data-custom]')) {
      const id = filter.dataset.chatFilter;
      add(id, filter.textContent, plain.filter((item) => ctx.matchesFolder(id, item)).length);
    }
    box.append(
      list,
      button('folders', tr('مدیریت پوشه‌ها', 'Manage folders'), ctx.folders, 'folder', 'dk-primary'),
    );
  }

  function finishTask(task) {
    if (!save({ tasks: state.tasks.filter((row) => !sameTarget(row, task)) })) return;
    refreshTasks();
    toast(tr('پیگیری انجام شد.', 'Follow-up completed.'), () => {
      if (findTask(task)) return;
      if (state.tasks.length >= MAX_FOLLOWS) {
        toast(tr('فهرست پیگیری پر است.', 'Follow-up list is full.'));
        return;
      }
      if (save({ tasks: [task, ...state.tasks] })) refreshTasks();
    });
  }
  function taskLine({ task, chat, due }) {
    const line = el('div', 'dk-task');
    const caption = !chat
      ? tr('گفتگو در دسترس نیست', 'Unavailable chat')
      : chat.archived
        ? titles.archive
        : chat.title;
    const open = el('button', 'dk-target');
    open.type = 'button';
    open.dataset.dk = 'jump';
    open.title = titles.open;
    open.disabled = !chat;
    open.append(el('bdi', '', caption));
    const when = task.due ? timeFormat.format(task.due) : tr('بدون زمان', 'Anytime');
    open.append(
      el('small', due && chat ? 'dk-due' : '', due && chat ? tr('سررسید · ', 'Due · ') + when : when),
    );
    open.addEventListener('click', () => jump(task, open));
    const done = little('done', tr('انجام شد', 'Done'), () => finishTask(task), 'check');
    line.append(done, open);
    if (chat) line.append(little('time', titles.followEdit, () => follow(task, chat, true), 'clock'));
    return line;
  }
  function refreshTasks() {
    const root = document.querySelector('[data-desk="tasks"]');
    if (!root) return;
    const rows = dueFirst(state.tasks, ctx.chats(), Date.now());
    const list = root.querySelector('.dk-list');
    list.replaceChildren(...rows.map(taskLine));
    if (!rows.length) {
      list.append(
        el(
          'p',
          'dk-empty',
          tr(
            'برای پیگیری بعدی، منوی یک پیام عادی را باز کن و «پیگیری پیام» را بزن.',
            'Open an ordinary message’s menu and pick Follow up.',
          ),
        ),
      );
    }
    root.querySelector('.dk-count').textContent = number(rows.length);
  }
  function tasksPanel() {
    const root = panel(titles.follow, 'tasks');
    const bar = el('div', 'dk-between');
    bar.append(button('back', titles.desk, openBoard, 'back', 'dk-link'), el('span', 'dk-count'));
    root.append(
      bar,
      el('div', 'dk-list'),
      el(
        'p',
        'dk-help',
        tr(
          'فقط روی این دستگاه. با زدن نام گفتگو به پیام اصلی برمی‌گردی. با خروج از حساب، فهرست پاک می‌شود.',
          'On this device only. Select a chat to view the original message. Signing out clears this list.',
        ),
      ),
    );
    refreshTasks();
  }
  function follow(message, chat, fromList = false) {
    if (!live() || !followsAllowed(message, chat)) return;
    const old = findTask(message);
    const root = panel(titles.followEdit, 'follow');
    const heading = el('div', 'dk-caption');
    heading.append(icon('follow'), el('bdi', '', chat.archived ? titles.archive : chat.title));
    const now = Date.now();
    const choices = [
      ['later', tr('۳۰ دقیقهٔ دیگر', 'In 30 minutes'), () => Date.now() + 30 * 60000],
      ['morning', tr('فردا ساعت ۹', 'Tomorrow at 09:00'), () => nextMorning(Date.now())],
      ['any', tr('بدون زمان', 'Anytime'), () => 0],
      ['custom', tr('زمان دلخواه', 'Custom time'), () => new Date(input.value).getTime()],
    ];
    const input = el('input', 'form-input');
    input.type = 'datetime-local';
    input.dir = 'ltr';
    input.id = 'dk-due';
    input.setAttribute('aria-label', titles.followEdit);
    input.min = localTimeInput(now + 60000);
    input.value = localTimeInput(old?.due && old.due > now ? old.due : now + 3600000);
    const options = el('div', 'dk-options');
    let selected;
    function switchTo(key) {
      $('feature-status').textContent = '';
      selected = choices.find((entry) => entry[0] === key);
      for (const btn of options.children)
        btn.setAttribute('aria-pressed', String(btn.dataset.dk === key));
      input.hidden = key !== 'custom';
    }
    for (const [id, label] of choices) options.append(button(id, label, () => switchTo(id)));
    switchTo(old ? (old.due ? 'custom' : 'any') : 'later');
    const description = tr(
      'فقط وقتی چاپار باز است، کنار نشان میز یادآوری می‌شود. متن پیام ذخیره نمی‌شود و برای کسی چیزی نمی‌فرستیم.',
      'A badge appears on Desk while Chapar is open. No message text is saved. Nothing is sent.',
    );
    const submit = button(
      'track',
      old ? tr('ذخیرهٔ تغییر', 'Save changes') : tr('افزودن به میز', 'Add to Desk'),
      () => {
        const due = selected[2]();
        if (selected[0] === 'custom' && (!due || due <= Date.now() || !input.checkValidity())) {
          ctx.error(new Error(tr('یک زمان در آینده انتخاب کن.', 'Choose a time in the future.')));
          input.focus();
          return;
        }
        const tasks = upsertTask(state.tasks, message, due, Date.now());
        if (!tasks) {
          ctx.error(
            new Error(
              tr('حداکثر ۱۰۰ پیگیری باز می‌توانی داشته باشی.', 'You can have up to 100 follow-ups.'),
            ),
          );
          return;
        }
        if (!save({ tasks })) return;
        if (fromList) tasksPanel();
        else ctx.close();
        toast(tr('پیگیری روی میز چاپار ذخیره شد.', 'Saved to Chapar Desk.'));
      },
      'check',
      'dk-primary',
    );
    root.append(heading, options, input, el('p', 'dk-help', description), submit);
    if (old)
      root.append(
        button(
          'finish',
          tr('پیگیری انجام شد', 'Mark complete'),
          () => {
            finishTask(old);
            if (fromList) tasksPanel();
            else ctx.close();
          },
          'check',
          'dk-link',
        ),
      );
  }

  function replyEditor(old) {
    const root = panel(titles.replies, 'compose');
    const title = el('input', 'form-input');
    title.id = 'dk-title';
    title.maxLength = 36;
    title.dir = 'auto';
    title.value = old?.title || '';
    title.placeholder = tr('مثلاً زمان تحویل', 'e.g. Delivery time');
    const body = el('textarea', 'form-input');
    body.id = 'dk-body';
    body.rows = 4;
    body.maxLength = 700;
    body.dir = 'auto';
    body.value = old?.body || '';
    const label = (value, input) => {
      const field = el('label', 'dk-field', value);
      field.append(input);
      return field;
    };
    const submit = button(
      'save-reply',
      tr('ذخیره روی این دستگاه', 'Save on this device'),
      () => {
        const entry = { title: title.value.trim(), body: body.value.trim() };
        const rest = state.replies.filter((row) => row.title !== old?.title);
        if (
          !entry.title ||
          !entry.body ||
          rest.some((row) => ctx.normalize(row.title) === ctx.normalize(entry.title))
        ) {
          ctx.error(
            new Error(
              tr('عنوان غیرتکراری و متن پاسخ را وارد کن.', 'A unique title and reply are required.'),
            ),
          );
          return;
        }
        if (rest.length >= MAX_REPLIES) {
          ctx.error(new Error(tr('ظرفیت ۲۴ پاسخ پر شده است.', 'Maximum of 24 replies.')));
          return;
        }
        if (save({ replies: [entry, ...rest] })) repliesPanel();
      },
      'check',
      'dk-primary',
    );
    root.append(
      button('back', tr('بازگشت', 'Back'), repliesPanel, 'back', 'dk-link'),
      label(tr('عنوان کوتاه', 'Short title'), title),
      label(tr('متن پاسخ', 'Reply body'), body),
      submit,
    );
    title.focus();
  }
  function repliesPanel() {
    const root = panel(titles.replies, 'replies');
    const bar = el('div', 'dk-between');
    bar.append(
      button('back', titles.desk, openBoard, 'back', 'dk-link'),
      button('create', tr('پاسخ تازه', 'New reply'), () => replyEditor(), 'edit', 'dk-action'),
    );
    const help = tr(
      'اول سطرِ پیام عادی «/» بزن، جستجو کن و با Enter یا لمس، پاسخ را وارد کن. خودکار ارسال نمی‌شود. پاسخ‌های شخصی فقط روی این دستگاه می‌مانند و با خروج پاک می‌شوند.',
      'Type / at the start of a line in an ordinary chat. Choose a reply with Enter or a tap. It is not sent automatically. Custom replies are local and cleared at sign-out.',
    );
    root.append(bar, el('p', 'dk-help', help));
    for (const [name, rows, editable] of [
      [tr('پاسخ‌های من', 'My replies'), state.replies, true],
      [tr('نمونه‌ها', 'Built-in'), sampleReplies, false],
    ]) {
      if (!rows.length) continue;
      const block = section(name);
      for (const row of rows) {
        const line = el('div', 'dk-task');
        const text = el('div', 'dk-target');
        text.append(el('bdi', '', row.title), el('small', '', row.body));
        text.lastChild.dir = 'auto';
        line.append(text);
        if (editable) {
          line.append(little('edit-template', titles.edit, () => replyEditor(row), 'edit'));
          line.append(
            little(
              'remove-template',
              titles.remove,
              () => {
                if (!save({ replies: state.replies.filter((item) => item.title !== row.title) })) return;
                repliesPanel();
                toast(tr('پاسخ حذف شد.', 'Reply deleted.'), () => {
                  if (
                    state.replies.length < MAX_REPLIES &&
                    !state.replies.some((entry) => entry.title === row.title) &&
                    save({ replies: [row, ...state.replies] }) &&
                    document.querySelector('[data-desk="replies"]')
                  )
                    repliesPanel();
                });
              },
              'trash',
            ),
          );
        }
        block.append(line);
      }
      root.append(block);
    }
  }

  // The overview is derived only from the rows the account has already loaded.
  function overview() {
    const user = ctx.current();
    const all = ctx.chats();
    const list = all.filter((chat) => !chat.archived && !chat.blocked && !chat.request);
    const draftIds = new Set(list.filter((chat) => ctx.draft(chat.id).trim()).map((chat) => chat.id));
    const unread = list.filter((chat) => chat.unreadCount > 0).length;
    const follow = dueFirst(state.tasks, all, Date.now());
    const due = follow.filter((mark) => mark.due && mark.chat).length;
    const previews = document.documentElement.dataset.previews !== 'off';
    const priority = (item) => (draftIds.has(item.id) ? 4 : item.pinned ? 3 : item.unreadCount ? 2 : 1);
    const top = [];
    const order = (a, b) => priority(b) - priority(a) || (b.updatedAt || 0) - (a.updatedAt || 0);
    for (const chat of list) {
      if (top.length === 3 && order(chat, top[2]) >= 0) continue;
      top.push(chat);
      top.sort(order);
      if (top.length > 3) top.pop();
    }
    const next = top.map((chat) => {
      const { id, title, unreadCount, pinned } = chat;
      const draft = draftIds.has(id);
      const body = draft ? ctx.draft(id) : chat.lastMessage?.text;
      const detail = !previews
        ? '•••'
        : chat.secure
          ? tr('گفتگوی امن', 'Secure chat')
          : (body || tr('شروع گفتگو', 'Start chatting')).slice(0, 110);
      return { id, title, unreadCount, unreadCapped: chat.unreadCapped, pinned, draft, detail };
    });
    const name = user.displayName || user.username || '';
    const date = dayFormat.format(new Date());
    const mark = follow.find((item) => item.chat && !item.chat.archived);
    const key = JSON.stringify([
      name,
      date,
      unread,
      draftIds.size,
      next,
      state.tasks.length,
      due,
      mark?.task,
      mark?.due,
      mark?.chat?.title,
    ]);
    return { key, name, date, unread, drafts: draftIds.size, next, due, mark };
  }
  function hero(model) {
    const box = el('header', 'dk-hero');
    const copy = el('div', 'dk-intro');
    const date = el('div', 'dk-date', model.date);
    const title = el('h2', 'dk-hello', tr('سلام، ', 'Hello, '));
    title.append(el('bdi', '', model.name));
    const start = button(
      'new',
      titles.newChat,
      () => go(() => $('btn-open-search').click()),
      'compose',
      'dk-start',
    );
    copy.append(date, title, start);
    box.append(copy);
    return box;
  }
  function drawHome(root, model) {
    const focusKey = root.contains(document.activeElement) ? document.activeElement?.dataset.dk : '';
    const stats = el('div', 'dk-stats');
    for (const [key, sign, count] of [
      ['unread', 'chats', model.unread],
      ['drafts', 'edit', model.drafts],
      ['follow', 'follow', state.tasks.length],
    ]) {
      const action = key === 'follow' ? tasksPanel : () => applyFilter(key);
      const item = button(key, titles[key], action, sign, 'dk-stat');
      item.append(el('strong', '', number(count)));
      if (key === 'follow' && model.due) item.classList.add('dk-due');
      stats.append(item);
    }
    const stacks = el('div', 'dk-stacks');
    const left = section(titles.shortcuts);
    const right = section(
      tr('ادامهٔ گفتگو', 'Continue a chat'),
      button('pick-filter', titles.filters, filterPanel, 'filters', 'dk-link'),
    );
    const links = [
      ['search', 'global', () => go(() => $('cp-global').click())],
      ['saved', 'bookmark', () => ctx.saved().catch((error) => toast(error.message))],
      ['replies', 'fast', repliesPanel],
      ['settings', 'studio', () => $('cp-studio').click()],
    ];
    for (const [key, sign, callback] of links) {
      const label = titles[key] || tr('تم و پس‌زمینه', 'Appearance');
      const row = button(key, label, callback, sign, 'dk-row');
      row.append(icon('chevron'));
      left.append(row);
    }
    if (!model.next.length)
      right.append(
        el(
          'p',
          'dk-empty',
          tr(
            'هنوز گفتگویی نداری. از بالای میز یک گفتگوی تازه شروع کن.',
            'No conversations yet. Start a new chat above.',
          ),
        ),
      );
    for (const [index, chat] of model.next.entries()) {
      const row = el('button', 'dk-continue');
      row.type = 'button';
      row.dataset.dk = 'open-' + index;
      const tile = el('span', 'dk-tile');
      tile.append(
        chat.draft || chat.pinned
          ? icon(chat.draft ? 'edit' : 'pin')
          : el('bdi', '', Array.from(chat.title || '?')[0]),
      );
      const text = el('span', 'dk-target');
      const detail = el('small');
      if (chat.draft) detail.append(el('em', '', tr('پیش‌نویس · ', 'Draft · ')));
      detail.append(el('bdi', '', chat.detail));
      text.append(el('bdi', '', chat.title), detail);
      row.append(tile, text);
      if (chat.unreadCount) row.append(el('small', 'dk-count', chat.unreadCapped ? tr('۹۹+', '99+') : number(chat.unreadCount)));
      row.addEventListener('click', () => openChat(chat.id));
      right.append(row);
    }
    stacks.append(right, left);
    const nodes = [hero(model), stats];
    if (model.mark) {
      const bar = el('section', 'dk-now');
      const caption = button('tasks', titles.follow, tasksPanel, 'follow', 'dk-link');
      bar.append(caption, taskLine(model.mark));
      nodes.push(bar);
    }
    nodes.push(stacks);
    const legend = el('div', 'dk-hint');
    const hint = el('span', '', titles.desk);
    const kbd = el('kbd', '', 'Alt J');
    kbd.dir = 'ltr';
    legend.append(kbd, hint);
    nodes.push(legend);
    root.replaceChildren(...nodes);
    if (focusKey)
      Array.from(root.querySelectorAll('[data-dk]'))
        .find((item) => item.dataset.dk === focusKey)
        ?.focus({ preventScroll: true });
  }
  function paint() {
    if (!live()) return;
    const sheet = document.querySelector('[data-desk="hub"]');
    const desktop = !ctx.active() && innerWidth > 768;
    if (!desktop && boardKey) {
      board.replaceChildren();
      boardKey = '';
    }
    if (!desktop && !sheet) {
      const due = state.tasks.length
        ? dueFirst(state.tasks, ctx.chats(), Date.now()).filter((item) => item.chat && item.due).length
        : 0;
      $('dk-dot').hidden = !due;
      $('dk-home').setAttribute(
        'aria-label',
        titles.desk + (due ? tr(' · پیگیری سررسیده: ', ' · Due: ') + number(due) : ''),
      );
      return;
    }
    const model = overview();
    $('dk-dot').hidden = !model.due;
    const label = model.due ? tr(' · پیگیری سررسیده: ', ' · Due: ') + number(model.due) : '';
    $('dk-home').setAttribute('aria-label', titles.desk + label);
    if (desktop && model.key !== boardKey) {
      drawHome(board, model);
      boardKey = model.key;
    }
    if (sheet && model.key !== modalKey) {
      drawHome(sheet, model);
      modalKey = model.key;
    }
  }
  function refresh() {
    if (!live() || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      paint();
    });
  }
  function load(id) {
    account = id;
    restore();
    boardKey = '';
    home.classList.add('dk-ready');
    for (const key of ['dk-home', 'dk-filters', 'dk-grip']) $(key).hidden = false;
    paint();
    if (ctx.active()) writer.suggest();
  }
  function reset() {
    account = '';
    state = cleanDesk({});
    clearTimeout(timer);
    note.hidden = true;
    note.replaceChildren();
    boardKey = '';
    modalKey = '';
    board.replaceChildren();
    home.classList.remove('dk-ready');
    document.querySelector('[data-desk]')?.remove();
    for (const key of ['dk-home', 'dk-filters', 'dk-grip', 'dk-dot', 'dk-length']) $(key).hidden = true;
    writer.hide();
  }
  $('dk-home').addEventListener('click', openBoard);
  $('dk-filters').addEventListener('click', filterPanel);
  document.addEventListener('keydown', (event) => {
    if (
      !live() ||
      event.isComposing ||
      event.defaultPrevented ||
      !event.altKey ||
      event.repeat ||
      event.metaKey ||
      event.shiftKey ||
      event.ctrlKey ||
      event.code !== 'KeyJ' ||
      document.querySelector('dialog[open]') ||
      ['sessions-modal', 'search-modal', 'feature-modal'].some((id) => $(id)?.style.display === 'flex')
    )
      return;
    event.preventDefault();
    openBoard();
  });
  window.addEventListener('storage', (event) => {
    if (!live() || (event.key && event.key !== storageKey())) return;
    restore();
    refresh();
    refreshTasks();
    if (document.querySelector('[data-desk="replies"]')) repliesPanel();
  });
  function tick() {
    if (!live() || document.hidden) return;
    refresh();
    if (state.tasks.length && document.querySelector('[data-desk="tasks"]')) refreshTasks();
  }
  window.addEventListener('resize', refresh);
  document.addEventListener('visibilitychange', tick);
  setInterval(tick, 30000);
  return {
    load,
    refresh,
    reset,
    follow,
    available: followsAllowed,
    tracked: findTask,
    key: writer.key,
    suggest: writer.suggest,
  };
}
