/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { tr, num, locale, el, ico, button, labeled, line, title, note, field } from './hub.js';
const tones = ['ink', 'sea', 'plum', 'honey', 'pine', 'sunset'];
const names = [
  tr('مشکی', 'Ink'),
  tr('دریا', 'Sea'),
  tr('آلو', 'Plum'),
  tr('عسلی', 'Honey'),
  tr('کاج', 'Pine'),
  tr('غروب', 'Sunset'),
];
const storiesTitle = tr('استوری‌ها', 'Stories');
const cardTitle = tr('کارت پروفایل', 'Profile card');
const clock = (when) =>
  new Date(when).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
function tonePicker(target, value, update) {
  const row = el('div', 'cc-tones');
  tones.forEach((color, index) => {
    const btn = button(
      '',
      () => {
        for (const item of row.children) item.setAttribute('aria-pressed', String(item === btn));
        target.dataset.tone = color;
        update(color);
      },
      'cc-tone',
    );
    btn.dataset.tone = color;
    btn.title = names[index];
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-pressed', String(color === value));
    btn.append(ico('check'));
    row.append(btn);
  });
  return row;
}
function profile(person, card) {
  const cover = el('div', 'cc-card');
  cover.dataset.tone = card.color || 'ink';
  const avatar = el('div', 'cc-person', person.name[0]);
  if (person.avatar && /^data:image\/(png|webp);base64,/.test(person.avatar)) {
    const img = el('img');
    img.src = person.avatar;
    img.alt = '';
    avatar.replaceChildren(img);
  }
  const handle = title(person.name, '@' + person.username);
  cover.append(line(avatar, handle));
  if (card.status) cover.append(el('bdi', 'cc-status', card.status));
  if (card.link?.startsWith('https://')) {
    const anchor = el('a', '', card.link);
    anchor.href = card.link;
    anchor.rel = 'noopener noreferrer';
    anchor.target = '_blank';
    anchor.dir = 'ltr';
    cover.append(anchor);
  }
  return cover;
}
function readers(contacts, initial = []) {
  const root = el('div', 'cc-stack');
  const picked = new Set(contacts.filter((p) => initial.includes(p.id)).map((p) => p.id));
  const count = note('');
  root.append(line(el('h3', '', tr('نمایش فقط برای', 'Only visible to')), count));
  const search = field(tr('جستجوی مخاطب', 'Find contacts'));
  if (contacts.length > 5) root.append(search);
  const list = el('div', 'cc-people');
  const status = () => {
    count.textContent = num(picked.size) + ' / ' + num(40);
  };
  function draw() {
    list.replaceChildren();
    for (const p of contacts.filter((p) =>
      (p.name + ' ' + p.username).toLowerCase().includes(search.value.trim().toLowerCase()),
    )) {
      const label = el('label', 'cc-reader');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.checked = picked.has(p.id);
      checkbox.onchange = () => {
        if (checkbox.checked && picked.size >= 40) {
          checkbox.checked = false;
          return;
        }
        if (checkbox.checked) picked.add(p.id);
        else picked.delete(p.id);
        status();
      };
      label.append(checkbox, el('bdi', 'cc-title', p.name), el('bdi', 'cc-note', '@' + p.username));
      list.append(label);
    }
  }
  search.oninput = draw;
  draw();
  status();
  root.append(list);
  if (!contacts.length)
    root.append(
      note(
        tr(
          'اول با یک نفر گفتگوی خصوصی معمولی بساز.',
          'Start an ordinary direct chat to select a viewer.',
        ),
      ),
    );
  return { root, ids: () => [...picked] };
}
async function photo(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12 * 1024 * 1024)
    throw Error(tr('عکس با حجم حداکثر ۱۲ مگابایت انتخاب کن.', 'Select a photo up to 12 MB.'));
  const source = await createImageBitmap(file);
  try {
    for (const side of [800, 640, 480, 320, 200, 128]) {
      const canvas = el('canvas');
      const ratio = Math.min(1, side / Math.max(source.width, source.height));
      canvas.width = Math.max(1, Math.round(source.width * ratio));
      canvas.height = Math.max(1, Math.round(source.height * ratio));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/webp', 0.78);
      if (data.length < 47500) return data;
    }
    throw Error(tr('تصویر کوچک‌تری انتخاب کن.', 'Select a smaller photo.'));
  } finally {
    source.close();
  }
}
export async function open(ctx, partner) {
  const user = ctx.current();
  const self = {
    name: user.displayName || user.username,
    username: user.username,
    avatar: ctx.profile().avatar,
  };
  const base = '/api/chapar/';
  const home = () => open(ctx);
  if (partner) {
    const { root, alive } = ctx.panel(cardTitle, home);
    const person = await ctx.api(base + 'cards/' + encodeURIComponent(partner));
    if (!alive()) return;
    root.append(profile(person, person), note(person.about || ''));
    return;
  }
  const { root, alive } = ctx.panel(tr('استوری و پروفایل', 'Stories & profile'));
  const pending = note(tr('در حال دریافت…', 'Loading…'));
  root.append(pending);
  const data = await ctx.api(base + 'social');
  if (!alive()) return;
  pending.remove();
  const { stories, card, people } = data;
  root.append(
    profile(self, card),
    line(
      button(tr('ویرایش کارت', 'Edit card'), edit, '', 'cc-edit-card'),
      button(tr('عکس، نام و دربارهٔ من', 'Photo, name and bio'), ctx.settings, 'cc-text'),
    ),
  );
  root.append(
    line(
      el('h3', '', storiesTitle),
      labeled(tr('تازه‌سازی', 'Refresh'), home, 'clock', 'cc-text'),
      button(tr('＋ استوری جدید', '＋ New story'), create, 'cc-main', 'cc-new-story'),
    ),
  );
  const list = el('div', 'cc-list');
  if (!stories.length)
    list.append(el('p', 'cc-empty', tr('استوری تازه‌ای نیست.', 'No active stories.')));
  for (const [i, item] of stories.entries()) {
    const own = item.owner === user.id;
    const btn = button('', () => view(i), 'cc-open-story cc-text');
    const ring = el('span', 'cc-ring', item.name[0]);
    ring.dataset.tone = item.color;
    btn.dataset.seen = String(!!item.seen);
    const meta = own
      ? num(item.views) + tr(' بازدید', ' views')
      : item.seen
        ? tr('دیده‌شده', 'Viewed')
        : tr('جدید', 'New');
    btn.append(
      ring,
      title(own ? tr('استوری من', 'My story') : item.name, clock(item.created) + ' · ' + meta),
      ico('chevron'),
    );
    list.append(btn);
  }
  root.append(
    list,
    note(
      tr(
        '۲۴ ساعت برای افراد منتخب. با بازکردن استوری، بازدید به آمار سازنده اضافه می‌شود.',
        'Visible for 24 hours to selected viewers. Opening a story adds to its view count.',
      ),
    ),
  );
  function edit() {
    const { root, alive } = ctx.panel(cardTitle, home);
    const status = field(tr('وضعیت کوتاه', 'Short status'), card.status, 120),
      link = field('https://', card.link, 200, 'url');
    status.id = 'cc-status';
    link.id = 'cc-site';
    link.dir = 'ltr';
    const read = readers(people, card.audience);
    const draft = { ...card };
    const preview = el('div');
    const render = () => {
      draft.status = status.value;
      draft.link = link.value;
      preview.replaceChildren(profile(self, draft));
    };
    status.oninput = link.oninput = render;
    render();
    root.append(
      preview,
      status,
      link,
      tonePicker(preview, card.color, (v) => {
        draft.color = v;
        render();
      }),
      read.root,
      note(
        tr(
          'انتخاب خالی یعنی وضعیت و لینک فقط برای خودت است.',
          'Leave empty to keep the status and link private.',
        ),
      ),
      button(
        tr('ذخیرهٔ کارت', 'Save card'),
        async () => {
          await ctx.api(base + 'cards', {
            method: 'PUT',
            body: JSON.stringify({ ...draft, audience: read.ids() }),
          });
          if (alive()) home();
        },
        'cc-main',
        'cc-save-card',
      ),
    );
  }
  function create() {
    const { root, alive } = ctx.panel(tr('استوری جدید', 'New story'), home);
    let color = card.color,
      picture = '';
    const poster = el('div', 'cc-story cc-draft');
    poster.dataset.tone = color;
    const caption = field(tr('چه خبر؟', 'What’s new?'), '', 450, 'textarea');
    caption.id = 'cc-caption';
    const image = el('img');
    image.hidden = true;
    image.alt = tr('پیش‌نمایش', 'Preview');
    poster.append(image, caption);
    const readersBox = readers(people);
    const picker = el('input');
    picker.type = 'file';
    picker.hidden = true;
    picker.accept = 'image/png,image/jpeg,image/webp';
    picker.id = 'cc-story-file';
    const erase = button(
      tr('برداشتن عکس', 'Remove photo'),
      () => {
        picture = '';
        image.hidden = true;
        image.removeAttribute('src');
        erase.hidden = true;
      },
      'cc-text',
    );
    erase.hidden = true;
    const choose = button(tr('افزودن عکس', 'Choose photo'), () => picker.click());
    const publish = button(
      tr('انتشار برای ۲۴ ساعت', 'Publish for 24 hours'),
      async () => {
        const audience = readersBox.ids();
        if (!audience.length)
          throw Error(tr('حداقل یک نفر را انتخاب کن.', 'Select at least one person.'));
        if (!picture && !caption.value.trim())
          throw Error(tr('متن یا عکس لازم است.', 'Add a photo or some text.'));
        await ctx.post(base + 'stories', { caption: caption.value, color, picture, audience });
        if (alive()) home();
      },
      'cc-main',
      'cc-publish',
    );
    picker.onchange = async () => {
      const file = picker.files[0];
      picker.value = '';
      if (!file) return;
      publish.disabled = choose.disabled = true;
      try {
        picture = await photo(file);
        image.src = picture;
        image.hidden = false;
        erase.hidden = false;
      } catch (error) {
        if (alive()) ctx.error(error);
      } finally {
        publish.disabled = choose.disabled = false;
      }
    };
    root.append(
      poster,
      tonePicker(poster, color, (v) => {
        color = v;
      }),
      picker,
      line(choose, erase),
      readersBox.root,
      note(
        tr(
          'فقط مخاطب‌های انتخابی · نسخهٔ سبک عکس روی سرور ذخیره می‌شود.',
          'Selected viewers only. The server stores a compressed image.',
        ),
      ),
      publish,
    );
  }
  async function view(i) {
    const item = stories[i];
    const own = item.owner === user.id;
    const { root, alive, onLeave } = ctx.panel(item.name, home);
    const address = base + 'stories/' + encodeURIComponent(item.id);
    const current = await ctx.api(address);
    if (!alive()) return;
    const timer = setTimeout(
      () => {
        if (alive()) home();
      },
      Math.max(0, current.expires - current.now),
    );
    onLeave(() => clearTimeout(timer));
    const poster = el('div', 'cc-story');
    poster.dataset.tone = current.color;
    if (current.picture) {
      const photo = el('img');
      photo.src = current.picture;
      photo.alt = '';
      poster.append(photo);
    }
    if (current.caption) poster.append(el('bdi', '', current.caption));
    const prev = button(tr('قبلی', 'Previous'), () => view(i - 1));
    prev.disabled = !i;
    const next = button(tr('بعدی', 'Next'), () => view(i + 1));
    next.disabled = i === stories.length - 1;
    root.append(poster, line(prev, note(tr('پایان در ', 'Until ') + clock(current.expires)), next));
    if (own) {
      root.append(
        line(
          note(num(item.views) + tr(' بازدید', ' views')),
          button(
            tr('حذف استوری', 'Delete story'),
            async () => {
              if (!confirm(tr('استوری حذف شود؟', 'Delete this story?'))) return;
              await ctx.api(address, { method: 'DELETE' });
              if (alive()) home();
            },
            'cc-warn',
            'cc-delete-story',
          ),
        ),
      );
    } else {
      root.append(button(cardTitle, () => open(ctx, current.owner)));
      if (!item.seen)
        ctx
          .post(address + '/seen')
          .then(() => {
            item.seen = 1;
          })
          .catch(() => {});
    }
  }
}
