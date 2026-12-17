/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { tr, el, button, labeled, line, tabs, title, note, num } from './hub.js';
const keys = [
  'happy',
  'love',
  'cool',
  'wow',
  'sleep',
  'wink',
  'laugh',
  'tea',
  'wave',
  'rain',
  'kiss',
  'magic',
];
const fa = [
  'خوشحال',
  'دوستت دارم',
  'باحال',
  'متعجب',
  'خواب',
  'چشمک',
  'خنده',
  'چای',
  'سلام',
  'گریه',
  'بوس',
  'جادو',
];
const categories = [
  ['sticker', tr('استیکر', 'Stickers')],
  ['emoji', tr('ایموجی', 'Emoji')],
  ['gif', tr('گیف', 'GIF')],
  ['mine', tr('بستهٔ من', 'My pack')],
];
const convert = (dataUrl, name) => {
  const [meta, b64] = dataUrl.split(',');
  const type = meta.slice(5, -7);
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type });
};
async function personal(file, kind) {
  if (!file || !/^image\/(gif|png|webp|jpeg)$/.test(file.type) || file.size > 8 * 1024 * 1024)
    throw Error(tr('تصویر یا گیف تا ۸ مگابایت انتخاب کن.', 'Choose an image or GIF up to 8 MB.'));
  if (file.type === 'image/gif') {
    if (file.size > 300000)
      throw Error(
        tr(
          'برای بسته، گیف کوچک‌تر از ۳۰۰ کیلوبایت انتخاب کن. گیف بزرگ را از پیوست بفرست.',
          'Use a GIF under 300 KB here. Send larger GIFs as attachments.',
        ),
      );
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve({ name: 'chapar-loop.gif', url: reader.result });
      reader.readAsDataURL(file);
    });
  }
  const img = await createImageBitmap(file);
  const size = kind === 'emoji' ? 72 : 288;
  const canvas = el('canvas');
  canvas.width = canvas.height = size;
  const scale = size / Math.max(img.width, img.height);
  const w = img.width * scale,
    h = img.height * scale;
  canvas.getContext('2d').drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  img.close();
  const url = canvas.toDataURL('image/webp', 0.87);
  return { name: 'chapar-' + kind + (url.startsWith('data:image/png;') ? '.png' : '.webp'), url };
}
export function open(ctx, id) {
  const available = () =>
    ctx.active()?.id === id && !ctx.active().secure && ctx.allowed(id) && ctx.canPost(ctx.active());
  if (!available()) return;
  const key = 'chapar.expression.pack.1.' + ctx.current().id;
  let mine = [];
  try {
    const restored = JSON.parse(localStorage.getItem(key) || '[]');
    mine = restored
      .filter(
        (x) =>
          /^data:image\/(webp|gif|png);base64,/.test(x.url) &&
          /^chapar-(emoji|sticker|loop)\.(png|webp|gif)$/.test(x.name),
      )
      .slice(0, 20);
  } catch {}
  function store(next) {
    const value = JSON.stringify(next);
    if (next.length > 20 || value.length > 850000)
      throw Error(tr('بسته پر است. یک مورد را حذف کن.', 'Pack full. Remove an item.'));
    localStorage.setItem(key, value);
    mine = next;
  }
  const preview = (item) => {
    if (!available()) return;
    const file = convert(item.url, item.name);
    ctx.close();
    return ctx.preview(file);
  };
  function pick(item, label) {
    const btn = button('', () => preview(item), 'cc-pick');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    const img = el('img');
    img.src = item.url;
    img.alt = label;
    btn.append(img);
    return btn;
  }
  async function render(kind) {
    const { root, alive } = ctx.panel(tr('استیکر و ایموجی', 'Stickers & emoji'), null, id);
    root.append(tabs(categories, kind, render, 'cc-mood'));
    const grid = el('div', 'cc-moods');
    if (kind === 'sticker' || kind === 'emoji') {
      const large = kind === 'sticker';
      root.append(
        title(
          tr('پیشیِ چاپار', 'Chapar Cat'),
          tr(
            'اول در کادر پیام قرار می‌گیرد. استیکر را تنها بفرست.',
            'Preview in the text field. Send a sticker by itself.',
          ),
        ),
      );
      if (!large) grid.classList.add('cc-tiny');
      keys.forEach((name, i) => {
        const label = tr(fa[i], name);
        const btn = button(
          '',
          () => ctx.insert(id, `:cp-${kind}-${name}:`),
          'cc-pick',
          'cc-face-' + name,
        );
        const face = el('span', 'cc-face');
        const pos = i + (large ? 12 : 0);
        face.style.backgroundPosition = `${((pos % 4) * 100) / 3}% ${Math.floor(pos / 4) * 20}%`;
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.append(face);
        grid.append(btn);
      });
    } else if (kind === 'gif') {
      const pending = note(tr('گیف‌های چاپار…', 'Chapar GIFs…'));
      root.append(pending);
      const { loops } = await import('./motion.js');
      if (!alive()) return;
      pending.textContent = tr(
        'قبل از ارسال، تصویر و مقصد را بررسی کن.',
        'Review the image and destination before sending.',
      );
      for (const [key, b64] of Object.entries(loops)) {
        grid.append(
          pick(
            { name: 'chapar-' + key + '.gif', url: 'data:image/gif;base64,' + b64 },
            tr(fa[keys.indexOf(key)], key),
          ),
        );
      }
    } else {
      root.append(
        line(el('h3', '', tr('بستهٔ شخصی', 'Your pack')), note(num(mine.length) + ' / ' + num(20))),
        note(
          tr(
            'فقط روی این دستگاه نگهداری می‌شود. با تأیید شما مثل تصویر فرستاده خواهد شد.',
            'Stored only here. Shared as an image only after your confirmation.',
          ),
        ),
      );
      const picker = el('input');
      picker.type = 'file';
      picker.hidden = true;
      picker.accept = 'image/gif,image/png,image/webp,image/jpeg';
      picker.id = 'cc-mine-file';
      let mode = 'sticker';
      const select = (value) => {
        mode = value;
        picker.click();
      };
      picker.onchange = async () => {
        const file = picker.files[0];
        picker.value = '';
        if (!file) return;
        try {
          const entry = await personal(file, mode);
          if (!alive()) return;
          store([...mine, entry]);
          render('mine');
        } catch (e) {
          if (alive()) ctx.error(e);
        }
      };
      root.append(
        picker,
        line(
          button(tr('＋ استیکر یا گیف', '＋ Sticker / GIF'), () => select('sticker'), 'cc-main'),
          button(tr('＋ ایموجی', '＋ Emoji'), () => select('emoji')),
        ),
      );
      mine.forEach((item, i) => {
        const box = el('div', 'cc-stack');
        box.append(
          pick(item, item.name),
          labeled(
            tr('حذف از بسته', 'Remove from pack'),
            () => {
              store(mine.filter((other) => other !== item));
              render('mine');
            },
            'trash',
            'cc-text',
          ),
        );
        grid.append(box);
      });
    }
    root.append(grid);
  }
  return render('sticker');
}
