/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import {
  tr,
  locale,
  num,
  bytes,
  stamp,
  el,
  ico,
  button,
  labeled,
  line,
  title,
  note,
  tabs,
  field,
} from './hub.js';
const kinds = [
  ['photo', tr('عکس‌ها', 'Photos')],
  ['video', tr('ویدئو', 'Videos')],
  ['audio', tr('صدا', 'Audio')],
  ['file', tr('فایل‌ها', 'Files')],
  ['link', tr('لینک‌ها', 'Links')],
];
function fold(text) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\s\u200c]+/g, '');
}
function extract(msg) {
  if (msg.deletedAt || msg.pending) return [];
  const { media: m } = msg;
  if (m) {
    const name = msg.text.replace(/^(📎|🖼) /, '');
    const kind =
      m.kind === 'image' || /^image\/(png|jpeg|gif|webp)$/.test(m.mime)
        ? 'photo'
        : m.kind === 'video' || /^video\//.test(m.mime) || /\.(mp4|webm|mov|mkv)$/i.test(name)
          ? 'video'
          : m.kind === 'voice' ||
              /^audio\//.test(m.mime) ||
              /\.(mp3|wav|m4a|opus|ogg|flac|aac)$/i.test(name)
            ? 'audio'
            : 'file';
    return [{ kind, name, msg }];
  }
  const links = [];
  for (const value of msg.text.match(/(?:https?:\/\/|www\.)[^\s<>"\u200c]+/gi) || []) {
    try {
      const address = value.replace(/[.؟،؛,;!\])]+$/g, '');
      const url = new URL(/^www\./i.test(address) ? 'https://' + address : address);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      if (!links.some((row) => row.url === url.href))
        links.push({ kind: 'link', name: url.hostname, url: url.href, msg });
    } catch {
      /* Non-URLs stay ordinary message text. */
    }
  }
  return links;
}
export function open(ctx, chatId) {
  const chat = ctx.chats().find((row) => row.id === chatId);
  if (!chat || chat.secure || !ctx.allowed(chatId))
    throw Error(tr('گفتگو در دسترس نیست.', 'Conversation unavailable.'));
  const known = ctx.history(chatId);
  const rows = new Map(known.map((msg) => [msg.id, msg]));
  let cursor = known.length ? (ctx.older(chatId) ? `${known[0].createdAt}:${known[0].id}` : null) : '';
  let kind = 'photo',
    query = '',
    limit = 42,
    wantsPreview = window.ChaparDevice.prefs().mode!=='manual' && !window.ChaparDevice.network().constrained &&
      window.ChaparDevice.prefs().rules[window.ChaparDevice.network().name].types.some(type=>type==='photo'||type==='gif');
  const visible = (row) => !ctx.hidden(row) && ctx.allowed(chatId);
  function items() {
    return [...rows.values()]
      .filter(visible)
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
      .flatMap(extract);
  }
  const jump = (msg) => ctx.jump(chatId, msg.id);
  const go = (msg) => labeled(tr('نمایش در گفتگو', 'Show in chat'), () => jump(msg), 'chats', 'cc-text');
  const save = (msg) => labeled(tr('دریافت فایل', 'Download'), () => ctx.save(msg), 'install');
  function gallery() {
    const { root, alive, onLeave } = ctx.panel(tr('رسانه‌ها و لینک‌ها', 'Media & links'), null, chatId);
    const player = button(tr('صف پخش', 'Play queue'), () => ctx.open('music'), 'cc-text', 'cc-queue');
    const search = field(
      tr('جستجو در نام، فرستنده و لینک', 'Find a name, sender or URL'),
      query,
      180,
      'search',
    );
    search.id = 'cc-library-query';
    const filters = tabs(
      kinds,
      kind,
      (k) => {
        kind = k;
        limit = 42;
        gallery();
      },
      'cc-cat',
    );
    const results = el('div', 'cc-stack');
    const stats = note('');
    stats.setAttribute('role', 'status');
    const foot = el('div', 'cc-stack');
    root.append(line(title(chat.title), player), filters, search, stats, results, foot);
    filters.querySelector('[aria-pressed=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    let observer,
      render = 0;
    const urls = new Set();
    function cleanup() {
      render++;
      observer?.disconnect();
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    }
    onLeave(cleanup);
    async function older(event, btn) {
      if (cursor === null) return;
      btn.disabled = true;
      btn.textContent = tr('در حال خواندن…', 'Loading…');
      try {
        const path = `/api/chats/${encodeURIComponent(chatId)}/messages?limit=80&view=shared`;
        const page = await ctx.api(path + (cursor ? '&before=' + encodeURIComponent(cursor) : ''));
        if (!alive()) return;
        const data = Array.isArray(page) ? page : page.items;
        for (const msg of data) if (msg.chatId === chatId && visible(msg)) rows.set(msg.id, msg);
        const next = Array.isArray(page)
          ? page.length === 80
            ? `${data[0].createdAt}:${data[0].id}`
            : null
          : page.next;
        cursor = next === cursor ? null : next;
        limit += 42;
        draw();
      } catch (error) {
        btn.disabled = false;
        btn.textContent = tr('تلاش دوباره', 'Retry');
        throw error;
      }
    }
    function draw() {
      cleanup();
      const epoch = render;
      results.replaceChildren();
      foot.replaceChildren();
      const list = items().filter(
        (item) =>
          item.kind === kind &&
          fold(`${item.name} ${item.msg.senderName} ${item.url || ''}`).includes(fold(query)),
      );
      stats.textContent = `${num(list.length)} ${tr('مورد', 'items')}${cursor !== null ? tr(' · در پیام‌های بارگذاری‌شده', ' · in loaded history') : ''}`;
      const grid = kind === 'photo';
      if (grid && list.length) {
        const mode = button(
          wantsPreview
            ? tr('پیش‌نمایش خودکار ✓', 'Auto previews ✓')
            : tr('پیش‌نمایش دستی', 'Manual previews'),
          () => {
            wantsPreview = !wantsPreview;
            draw();
          },
          'cc-text',
        );
        results.append(mode);
      }
      if (kind === 'audio' && list.length) {
        results.append(
          button(
            tr('پخش همه', 'Play all'),
            () => ctx.open('music', { replace: list, back: gallery }),
            'cc-main',
            'cc-play-all',
          ),
        );
      }
      const waiting = [];
      let active = 0;
      async function pump() {
        while (active < 2 && waiting.length && alive() && render === epoch) {
          const { tile, msg, name } = waiting.shift();
          if (!tile.isConnected || !visible(msg) || !window.ChaparDevice.auto(msg)) continue;
          active++;
          ctx
            .picture(msg,true)
            .then((blob) => {
              if (!alive() || epoch !== render || !tile.isConnected || !visible(msg)) return;
              const img = el('img');
              img.alt = name;
              img.decoding = 'async';
              img.src = URL.createObjectURL(blob);
              urls.add(img.src);
              tile.replaceChildren(img);
            })
            .catch(() => {})
            .finally(() => {
              active--;
              pump();
            });
        }
      }
      if (grid && wantsPreview && window.IntersectionObserver) {
        observer = new IntersectionObserver((entries) => {
          for (const hit of entries)
            if (hit.isIntersecting) {
              observer.unobserve(hit.target);
              waiting.push({ tile: hit.target, ...list[Number(hit.target.dataset.index)] });
            }
          pump();
        });
      }
      if (!list.length)
        results.append(
          el(
            'p',
            'cc-empty',
            query
              ? tr('چیزی با این عبارت پیدا نشد.', 'No matches.')
              : tr('هنوز چیزی در این بخش نیست.', 'No items here yet.'),
          ),
        );
      let month = '',
        group = null;
      for (const [index, item] of list.slice(0, limit).entries()) {
        const { msg, name } = item;
        const label = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
          msg.createdAt,
        );
        if (label !== month) {
          group = el('div', grid ? 'cc-grid' : 'cc-list');
          results.append(el('h3', '', label), group);
          month = label;
        }
        const desc =
          msg.senderName +
          ' · ' +
          stamp(msg.createdAt) +
          (msg.media ? ' · ' + bytes(msg.media.size) : '');
        const show = () => view(index, list);
        if (grid) {
          const tile = button('', show, 'cc-tile');
          tile.dataset.index = String(index);
          tile.title = name + ' · ' + desc;
          tile.setAttribute('aria-label', tile.title);
          tile.append(ico('eye'), note(bytes(msg.media.size)));
          group.append(tile);
          if (msg.media.size <= 600000 && window.ChaparDevice.auto(msg)) observer?.observe(tile);
        } else if (kind === 'link') {
          const a = el('a', 'cc-title', item.url);
          a.href = item.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.dir = 'ltr';
          const text = title('', desc);
          text.firstChild.replaceWith(a);
          const copy = labeled(
            tr('کپی لینک', 'Copy link'),
            async (_, btn) => {
              await navigator.clipboard.writeText(item.url);
              btn.replaceChildren(ico('check'));
            },
            'copy',
          );
          group.append(line(text, copy, go(msg)));
        } else {
          const action =
            kind === 'file'
              ? save(msg)
              : button(
                  '▶',
                  kind === 'audio' ? () => ctx.open('music', { play: item, back: gallery }) : show,
                  'cc-icon',
                );
          action.title = kind === 'file' ? tr('دریافت', 'Download') : tr('پخش', 'Play');
          action.setAttribute('aria-label', action.title + ' ' + name);
          const row = line(action, title(name, desc));
          if (kind === 'audio') {
            const add = button(
              '＋',
              () => ctx.open('music', { add: item, back: gallery }),
              'cc-icon cc-text',
            );
            add.title = tr('افزودن به صف', 'Add to queue');
            add.setAttribute('aria-label', add.title);
            row.append(add);
          }
          if (kind !== 'file') row.append(save(msg));
          row.append(go(msg));
          group.append(row);
        }
      }
      if (list.length > limit)
        foot.append(
          button(tr('نمایش بیشتر', 'Show more'), () => {
            limit += 42;
            draw();
          }),
        );
      else if (cursor !== null)
        foot.append(
          button(tr('بررسی ۸۰ پیام قدیمی‌تر', 'Check 80 older messages'), older, '', 'cc-library-more'),
        );
    }
    search.oninput = () => {
      query = search.value;
      limit = 42;
      draw();
    };
    draw();
    if (!known.length && cursor === '') foot.querySelector('button')?.click();
  }
  function view(index, list) {
    const { msg, name, kind } = list[index];
    if (!visible(msg)) return gallery();
    const { root, alive, onLeave } = ctx.panel(
      `${num(index + 1)} / ${num(list.length)}`,
      gallery,
      chatId,
    );
    const player = el(kind === 'video' ? 'video' : 'img', 'cc-stage');
    if (kind === 'video') {
      player.controls = true;
      player.playsInline = true;
    } else player.alt = name;
    const state = note(tr('در حال دریافت…', 'Downloading…'));
    const prev = button(tr('قبلی', 'Previous'), () => view(index - 1, list));
    const next = button(tr('بعدی', 'Next'), () => view(index + 1, list));
    prev.disabled = !index;
    next.disabled = index === list.length - 1;
    root.append(
      title(name, msg.senderName + ' · ' + stamp(msg.createdAt)),
      player,
      state,
      line(prev, save(msg), go(msg), next),
    );
    let url = '',
      detach = null;
    onLeave(() => {
      detach?.();
      player.pause?.();
      player.removeAttribute('src');
      player.load?.();
      if (url) URL.revokeObjectURL(url);
    });
    player.onerror = () => {
      if (player.dataset.stream && player.error?.code === 2) return; // renewing the address
      state.hidden = false;
      state.textContent = tr(
        'پیش‌نمایش پشتیبانی نمی‌شود؛ فایل را دریافت کنید.',
        'No preview available. Download the file instead.',
      );
    };
    // Videos start after their first bytes when the data settings allow it.
    (async () => {
      const local = kind === 'video' ? await ctx.local?.(msg) : null;
      if (!alive() || !visible(msg)) return;
      if (!local && kind === 'video' && ctx.stream?.streamable(msg)) {
        state.textContent = tr('پخش تدریجی…', 'Streaming…');
        detach = await ctx.stream.attach(player, msg);
        player.addEventListener('waiting', () => {
          state.hidden = false;
          state.textContent = tr('در حال بافر…', 'Buffering…');
        });
        player.addEventListener('playing', () => (state.hidden = true));
        player.addEventListener('loadeddata', () => (state.hidden = true), { once: true });
        return;
      }
      const blob = local || (await ctx.picture(msg));
      if (!alive() || !visible(msg)) return;
      state.hidden = true;
      url = URL.createObjectURL(blob);
      player.src = url;
    })().catch((err) => {
      if (alive()) state.textContent = err.message;
    });
  }
  const all = items();
  kind = kinds.find(([id]) => all.some((item) => item.kind === id))?.[0] || 'photo';
  gallery();
}
