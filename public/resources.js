/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { tr, el, button, line, title, note, tabs, num, bytes } from './hub.js';
const device = window.ChaparDevice;
const categories = {
  photo: tr('عکس', 'Photo'),
  gif: tr('گیف', 'GIF'),
  voice: tr('پیام صوتی', 'Voice'),
  audio: tr('موسیقی', 'Music'),
  video: tr('ویدئو', 'Video'),
  file: tr('فایل', 'File'),
};
const networks = {
  wifi: tr('وای‌فای', 'Wi-Fi'),
  mobile: tr('سیم‌کارت', 'Cellular'),
  unknown: tr('نامشخص', 'Unknown'),
};
const heading = (text) => el('h3', '', text);
function field(text, key, pairs, current, fn) {
  const label = el('label', 'cc-pref', text);
  const select = el('select');
  select.id = 'cp-pref-' + key;
  for (const [value, name] of pairs) select.add(new Option(name, String(value)));
  select.value = String(current);
  select.onchange = () => fn(select.value);
  label.append(select);
  return label;
}
function meter(value, maximum, label) {
  const element = el('progress', 'cc-meter');
  element.max = maximum || 1;
  element.value = value;
  element.setAttribute('aria-label', label);
  return element;
}
function clearButton(ctx, done, chatId, type) {
  const word = chatId ? tr('پاک‌کردن', 'Clear') : tr('پاک‌کردن کل کش', 'Clear cache');
  return button(
    word,
    () => {
      if (
        !confirm(
          tr(
            'فقط نسخه‌های موقت انتخاب‌شده پاک شوند؟ پیام‌ها و دانلودهای ذخیره‌شده باقی می‌مانند.',
            'Remove the selected cached copies? Messages and saved downloads stay.',
          ),
        )
      )
        return;
      ctx.clearCache(chatId, type);
      done();
    },
    'cc-warn ' + (chatId ? 'cc-text' : ''),
    !chatId ? 'cp-purge-all' : '',
  );
}
export function open(ctx, origin) {
  const { root, alive, onLeave } = ctx.panel(tr('داده و حافظه', 'Data and storage'));
  if (origin === 'settings') document.getElementById('btn-settings-back').hidden = false;
  const pages = [
    ['cache', tr('حافظه', 'Storage')],
    ['data', tr('اینترنت', 'Data')],
    ['jobs', tr('انتقال‌ها', 'Transfers')],
  ];
  let view = origin === 'jobs' ? 'jobs' : 'cache';
  let network = device.network().name;
  const nav = tabs(
    pages,
    view,
    (key) => {
      view = key;
      redraw();
    },
    'cp-res',
  );
  const body = el('section', 'cc-stack cc-res');
  const status = note('');
  status.setAttribute('role', 'status');
  status.hidden = true;
  root.append(nav, body, status);
  const names = new Map(
    ctx
      .chats()
      .filter((row) => !row.secure)
      .map((row) => [row.id, row.title]),
  );
  const set = (patch) => {
    status.hidden = device.update(patch);
    if (!status.hidden) {
      status.textContent = tr(
        'ذخیرهٔ تنظیمات روی این دستگاه ممکن نشد.',
        'Unable to save on this device.',
      );
      redraw();
    }
  };
  function storage() {
    const stats = ctx.stats(),
      prefs = device.prefs();
    const usage = el('div', 'cc-space');
    usage.id = 'cp-cache-usage';
    usage.dataset.bytes = String(stats.total);
    const current = el('bdi', 'cc-big-value', bytes(stats.total));
    const limit = note(
      stats.limit ? tr('از ', 'of ') + bytes(stats.limit) : tr('کش خاموش است', 'Cache disabled'),
    );
    usage.append(
      line(
        heading(tr('کش رسانه‌ها', 'Media cache')),
        note(`${num(stats.count)} ${tr('مورد', stats.count === 1 ? 'item' : 'items')}`),
      ),
      line(current, limit),
      meter(stats.total, stats.limit, tr('حافظهٔ مصرف‌شده', 'Cache used')),
      note(
        `${tr('دریافت از کش', 'Reused')} · ${num(stats.hits)} ${tr('بار', stats.hits === 1 ? 'time' : 'times')} · ${bytes(stats.saved)}`,
      ),
    );
    const fields = el('div', 'cc-pair');
    fields.append(
      field(
        tr('سقف کش', 'Cache limit'),
        'budget',
        [0, 8, 16, 32, 64, 128].map((x) => [x, x ? bytes(x * 1048576) : tr('خاموش', 'Off')]),
        prefs.budget,
        (val) => set({ budget: Number(val) }),
      ),
      field(
        tr('پس از آخرین استفاده', 'After last use'),
        'minutes',
        [
          [5, tr('۵ دقیقه', '5 min')],
          [30, tr('۳۰ دقیقه', '30 min')],
          [120, tr('۲ ساعت', '2 hours')],
          [0, tr('تا بستن صفحه', 'This tab')],
        ],
        prefs.minutes,
        (val) => set({ minutes: Number(val) }),
      ),
    );
    body.append(
      usage,
      fields,
      note(
        tr(
          'فقط کش این صفحه است، نه فضای سرور یا فایل‌های ذخیره‌شده. با بستن صفحه یا خروج از حساب پاک می‌شود. رسانهٔ باز تا پایان نمایش یا پخش باقی می‌ماند.',
          'Only this tab’s cache, not server storage or saved files. Cleared on close or logout. Open media stays available until closed.',
        ),
      ),
    );
    const list = el('div', 'cc-cache-list');
    body.append(heading(tr('به تفکیک گفتگو', 'By chat')), list);
    if (!stats.rows.length) list.append(note(tr('هنوز رسانه‌ای در کش نیست.', 'Nothing cached yet.')));
    for (const row of stats.rows) {
      const wrap = el('details', 'cc-breakdown');
      wrap.dataset.chat = row.chatId;
      const summary = el('summary');
      summary.append(
        line(
          title(
            names.get(row.chatId) || tr('گفتگو', 'Chat'),
            num(row.count) + ' ' + tr('مورد', row.count === 1 ? 'item' : 'items'),
          ),
          el('bdi', 'cc-amount', bytes(row.size)),
        ),
      );
      wrap.append(summary, meter(row.size, stats.total, tr('سهم گفتگو', 'Chat share')));
      for (const [key, value] of Object.entries(row.types)) {
        wrap.append(
          line(title(categories[key], bytes(value)), clearButton(ctx, redraw, row.chatId, key)),
        );
      }
      const clear = clearButton(ctx, redraw, row.chatId);
      clear.textContent = tr('پاک‌کردن کش این گفتگو', 'Clear this chat’s cache');
      clear.classList.add('cc-clear-chat');
      wrap.append(clear);
      list.append(wrap);
    }
    if (stats.total) body.append(clearButton(ctx, redraw));
    body.append(
      field(
        tr('عملکرد دستگاه', 'Performance'),
        'device',
        [
          ['auto', tr('تشخیص خودکار', 'Automatic')],
          ['light', tr('سبک؛ مناسب گوشی ضعیف', 'Lite · slower devices')],
          ['full', tr('کامل', 'Full')],
        ],
        prefs.device,
        (v) => set({ device: v }),
      ),
      note(
        device.light()
          ? tr(
              'حالت سبک فعال است؛ جلوه‌ها و پردازش هم‌زمان کمتر می‌شود.',
              'Lite mode is on: fewer effects and parallel operations.',
            )
          : tr(
              'برای کاهش پردازش و جلوه‌های متحرک، «سبک» را انتخاب کن.',
              'Choose Lite for less processing and motion.',
            ),
      ),
    );
  }
  function data() {
    const prefs = device.prefs(),
      net = device.network();
    const mode = tabs(
      [
        ['normal', tr('عادی', 'Normal')],
        ['save', tr('کم‌مصرف', 'Saver')],
        ['manual', tr('دستی', 'Manual')],
      ],
      prefs.mode,
      (mode) => set({ mode }),
      'cp-data',
    );
    const hint =
      prefs.mode === 'manual'
        ? tr('دریافت رسانه فقط با لمس شما انجام می‌شود.', 'Tap to load each attachment.')
        : prefs.mode === 'save'
          ? tr(
              'فقط عکس‌های مجاز تا ۱۲۸ کیلوبایت خودکار دریافت می‌شوند.',
              'Only enabled photos up to 128 KB download automatically.',
            )
          : tr(
              'فقط رسانه‌های مجاز در محدودهٔ دید، بدون پخش خودکار. فایل‌ها فقط در کش قرار می‌گیرند.',
              'Enabled items load only in view. No autoplay or automatic saving to disk.',
            );
    body.append(heading(tr('دریافت خودکار', 'Auto-download')), mode, note(hint));
    const banner = el('p', 'cc-network');
    banner.textContent = net.offline
      ? tr('آفلاین · در انتظار اینترنت', 'Offline · waiting for connection')
      : tr('شبکهٔ فعلی: ', 'Current network: ') +
        networks[net.name] +
        (net.constrained
          ? tr(' · توقف خودکار به‌دلیل محدودیت شبکه', ' · auto-downloads paused by network limits')
          : '');
    body.append(banner);
    if (net.name === 'unknown')
      body.append(
        note(
          tr(
            'مرورگر نوع اتصال را اعلام نکرده؛ تنظیمات «نامشخص» اعمال می‌شود.',
            'This browser does not report the network type. Unknown rules apply.',
          ),
        ),
      );
    const rules = prefs.rules;
    const selected = rules[network];
    const patch = (change) => set({ rules: { ...rules, [network]: { ...selected, ...change } } });
    body.append(
      tabs(
        Object.entries(networks),
        network,
        (key) => {
          network = key;
          redraw();
        },
        'cp-net',
      ),
    );
    const types = el('div', 'cc-types');
    for (const type of device.kinds) {
      const box = el('label', 'cc-opt');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = selected.types.includes(type);
      input.id = 'cp-auto-' + type;
      input.onchange = () =>
        patch({
          types: input.checked ? [...selected.types, type] : selected.types.filter((k) => k !== type),
        });
      box.append(input, el('span', '', categories[type]));
      types.append(box);
    }
    body.append(
      types,
      field(
        tr('حداکثر برای هر فایل', 'Maximum per item'),
        'size',
        [128, 256, 512, 1024, 2048, 4096, 8192, 16384].map((n) => [n, bytes(n * 1024)]),
        selected.kb,
        (n) => patch({ kb: Number(n) }),
      ),
      note(
        tr(
          'در حالت دستی، مصرف محدود سیستم و اتصال 2G هیچ دریافت خودکاری انجام نمی‌شود. وقتی کش خاموش است، فقط نمایش عکس و گیف خودکار است.',
          'Manual mode, system data saver and 2G block all automatic downloads. With cache off, only images and GIFs can auto-load.',
        ),
      ),
      heading(tr('پخش موسیقی و ویدئو', 'Music and video playback')),
      field(
        tr('پخش تدریجی پیش از دریافت کامل', 'Play while downloading'),
        'stream',
        [
          ['always', tr('همیشه', 'Always')],
          ['wifi', tr('فقط با وای‌فای', 'Wi-Fi only')],
          ['never', tr('خاموش؛ اول کل فایل دریافت شود', 'Off · download the whole file first')],
        ],
        prefs.stream,
        (stream) => set({ stream }),
      ),
      note(
        tr(
          'با پخش تدریجی، آهنگ و ویدئو بعد از چند ثانیه شروع می‌شوند و جابه‌جایی در زمان پخش فقط همان بخش را دریافت می‌کند. در حالت کم‌مصرف فقط اطلاعات اولیهٔ فایل از قبل دریافت می‌شود، و با بستن پخش‌کننده دریافت هم متوقف می‌شود. فایلی که قبلاً روی دستگاه آمده، بدون اینترنت پخش می‌شود.',
          'Streaming starts music and video within seconds, and seeking downloads only that part. In Saver mode only the file header is fetched ahead, and closing the player stops the download. Files already on this device play without data.',
        ),
      ),
      field(
        tr('کیفیت تماس', 'Call quality'),
        'call',
        [
          ['auto', tr('تطبیقی', 'Adaptive')],
          ['data', tr('کم‌مصرف؛ اولویت با صدا', 'Low data · voice first')],
          ['high', tr('کیفیت بالاتر در شبکهٔ مناسب', 'Higher on good networks')],
        ],
        prefs.call,
        (call) => set({ call }),
      ),
    );
  }
  const cards = new Map();
  let jobList = null;
  // What closing the app means here, stated plainly for each platform.
  function platformNote() {
    if (window.Android?.isDesktop || window.chaparDesktop)
      return tr(
        'با بستن پنجره، چاپار در کنار ساعت ویندوز باز می‌ماند و انتقال در پس‌زمینه ادامه دارد. اگر از برنامه کاملاً خارج شوید، انتقال‌های نگه‌داشته‌شده بعد از بازکردن دوباره از همان‌جا ادامه پیدا می‌کنند.',
        'Closing the window keeps Chapar in the Windows tray and transfers continue in the background. After a full quit, kept transfers resume where they stopped when you reopen it.',
      );
    if (window.Android?.transferV1 && location.protocol === 'https:')
      return tr(
        'با روشن‌کردن این گزینه، انتقال‌های تحویل‌شده به اندروید حتی بعد از بستن صفحه ادامه دارند. قطع اینترنت، محدودیت باتری یا توقف اجباری ممکن است انتقال را به تأخیر بیندازد. انتشار نهایی آلبوم به بازکردن دوبارهٔ برنامه نیاز دارد.',
        'When enabled, transfers handed to Android can continue after closing the page. Network loss, battery limits or force-stop may delay them. Reopen the app to publish a staged album.',
      );
    if (window.Android)
      return tr(
        'تا وقتی برنامه باز است یا در پس‌زمینه کار می‌کند، انتقال ادامه دارد و پیشرفتش در اعلان دیده می‌شود. اگر برنامه کاملاً بسته شود، انتقال‌های نگه‌داشته‌شده بعد از بازکردن از همان‌جا ادامه پیدا می‌کنند.',
        'Transfers continue while the app is open or running in the background, with progress in the notification. If the app is fully closed, kept transfers resume when you reopen it.',
      );
    return tr(
      'مرورگر پس از بستن صفحه اجازهٔ انتقال نمی‌دهد. انتقال‌های نگه‌داشته‌شده بعد از بازکردن دوبارهٔ چاپار با همین حساب، از همان بخشی که مانده بود ادامه پیدا می‌کنند.',
      'Browsers stop transfers when the page closes. Kept transfers resume from the remaining part when you reopen Chapar with this account.',
    );
  }
  async function saveReady(job) {
    try {
      if (window.Android?.downloadFile && !window.chaparDesktop) {
        await ctx.save({
          id: job.messageId,
          chatId: job.chatId,
          text: '📎 ' + job.name,
          media: { kind: job.kind, mime: job.mime, size: job.size, durationMs: job.durationMs },
        });
        await ctx.transfers.ready(job.chatId, job.messageId).catch(() => null);
        return;
      }
      const blob = await ctx.transfers.ready(job.chatId, job.messageId);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = job.name || 'chapar-file';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      status.hidden = false;
      status.textContent = error?.message || tr('ذخیره ممکن نشد.', 'Could not save.');
    }
  }
  function jobs() {
    if (!alive() || view !== 'jobs') return;
    const prefs = device.prefs();
    const settings = el('div', 'cc-space cp-keep');
    settings.append(
      field(
        tr('ادامهٔ انتقال پس از بستن برنامه', 'Continue transfers after closing'),
        'keep',
        [
          ['on', tr('روشن', 'On')],
          ['ask', tr('اولین بار بپرس', 'Ask the first time')],
          ['off', tr('خاموش', 'Off')],
        ],
        prefs.keep,
        (keep) => {
          set({ keep });
          if (keep === 'on') {
            ctx.transfers.persistAll();
            navigator.storage?.persist?.().catch(() => {});
          }
        },
      ),
      note(platformNote()),
    );
    const kept = note('');
    kept.id = 'cp-kept-usage';
    const purge = button(
      tr('حذف انتقال‌های نگه‌داشته‌شده', 'Remove kept transfers'),
      async () => {
        if (
          !confirm(
            tr(
              'فایل‌ها و بخش‌های نگه‌داشته‌شده از این دستگاه حذف شوند؟ انتقال‌های تحویل‌شده به اندروید هم لغو می‌شوند.',
              'Delete kept files and parts from this device? Transfers handed to Android will also be cancelled.',
            ),
          )
        )
          return;
        await ctx.transfers.forget();
        refreshKept();
      },
      'cc-warn cc-text',
      'cp-kept-purge',
    );
    settings.append(line(kept, purge));
    function refreshKept() {
      ctx.transfers
        .stored()
        .then((usage) => {
          if (!kept.isConnected) return;
          kept.dataset.count = String(usage.count);
          kept.textContent = usage.count
            ? tr('روی این دستگاه: ', 'On this device: ') +
              num(usage.count) +
              ' ' +
              tr('انتقال', usage.count === 1 ? 'transfer' : 'transfers') +
              ' · ' +
              bytes(usage.bytes)
            : tr('هیچ انتقالی روی این دستگاه نگه داشته نشده است.', 'No transfers are kept on this device.');
          purge.hidden = !usage.count;
        })
        .catch(() => {
          kept.textContent = tr('حافظهٔ مرورگر در دسترس نیست.', 'Browser storage is unavailable.');
          purge.hidden = true;
        });
    }
    jobList = el('div', 'cc-stack cp-job-list');
    jobList.id = 'cp-job-list';
    body.append(settings, jobList);
    refreshKept();
    paintJobs();
  }
  function paintJobs() {
    if (!alive() || view !== 'jobs' || !jobList?.isConnected) return;
    const rows = ctx.transfers.list();
    const active = new Set(rows.map((j) => j.key));
    for (const [key, node] of cards) {
      if (!active.has(key)) {
        node.wrap.remove();
        cards.delete(key);
      }
    }
    if (!rows.length) {
      jobList.replaceChildren(
        el('p', 'cc-empty', tr('انتقال فعالی نداری.', 'No active transfers.')),
        note(
          tr(
            'فایل‌های بزرگ‌تر از یک مگابایت بخش‌بخش و با بررسی صحت هر بخش ارسال می‌شوند؛ قطع اینترنت فقط همان بخش را تکرار می‌کند.',
            'Files over 1 MB travel in verified parts; a dropped connection only repeats the current part.',
          ),
        ),
      );
      return;
    }
    if (!cards.size) jobList.replaceChildren();
    for (const job of rows) {
      if (!cards.has(job.key)) {
        const wrap = el('div', 'cc-space cp-job');
        wrap.dataset.key = job.key;
        const progress = meter(job.done, job.size, job.name);
        const info = note('');
        const primary = button('', () => {
          const current = ctx.transfers.job(job.key);
          if (!current) return;
          if (current.state === 'ready') saveReady(current);
          else if (current.state === 'failed') ctx.transfers.control(job.key, 'retry');
          else ctx.transfers.control(job.key, current.state === 'paused' ? 'resume' : 'pause');
        });
        primary.classList.add('cp-job-primary');
        const cancel = button(tr('لغو', 'Cancel'), () => ctx.transfers.control(job.key, 'cancel'), 'cc-warn cc-text');
        cancel.classList.add('cp-job-cancel');
        const direction = el('span', 'cp-job-dir', job.source ? '↑' : '↓');
        direction.setAttribute('aria-label', job.source ? tr('ارسال', 'Upload') : tr('دریافت', 'Download'));
        wrap.append(line(direction, title(job.name, names.get(job.chatId) || '')), progress, info, line(primary, cancel));
        jobList.append(wrap);
        cards.set(job.key, { wrap, progress, info, primary, cancel });
      }
      const { progress, info, primary, cancel, wrap } = cards.get(job.key);
      wrap.dataset.state = job.state;
      progress.value = job.done;
      const labels = [job.status, bytes(job.done) + ' / ' + bytes(job.size)];
      if (job.restored && job.state !== 'ready') labels.push(tr('ادامه پس از بازگشایی', 'resumed after reopening'));
      if (job.persisted && job.state !== 'ready') labels.push(tr('نگه‌داشته روی دستگاه', 'kept on device'));
      if (job.error) labels.push(job.error);
      info.textContent = labels.join(' · ');
      const word =
        job.state === 'ready'
          ? tr('ذخیره', 'Save')
          : job.state === 'failed'
            ? tr('تلاش دوباره', 'Retry')
            : job.state === 'paused'
              ? tr('ادامه', 'Resume')
              : tr('توقف', 'Pause');
      primary.textContent = word;
      primary.dataset.action = job.state === 'paused' ? 'resume' : job.state === 'ready' ? 'save' : job.state === 'failed' ? 'retry' : 'pause';
      cancel.textContent = job.state === 'ready' || job.state === 'failed' ? tr('حذف', 'Remove') : tr('لغو', 'Cancel');
    }
  }
  function redraw() {
    if (!alive()) return;
    const active = body.contains(document.activeElement) ? document.activeElement.id : '';
    for (const [index, button] of [...nav.children].entries())
      button.setAttribute('aria-pressed', String(pages[index][0] === view));
    body.replaceChildren();
    cards.clear();
    jobList = null;
    ({ cache: storage, data, jobs })[view]();
    if (active) document.getElementById(active)?.focus({ preventScroll: true });
  }
  onLeave(ctx.transfers.observe(paintJobs));
  onLeave(device.observe(redraw));
  redraw();
}
