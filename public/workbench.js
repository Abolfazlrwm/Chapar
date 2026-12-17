/*! Chapar tools · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
(() => {
  'use strict';
  // Use sentences actually written in this conversation. This does not call a model,
  // fetch history, or transmit text. Repeated sentences are only displayed once.
  function highlights(messages, normalize) {
    const stopWords = new Set(
      'برای این از است شما که بود باشد نیست هم شده های را در با ولی من یک تا اینجا شود خیلی اگر باید the and for are were this you have was that with from'.split(
        ' ',
      ),
    );
    const unique = new Map();
    const occurrence = new Map();
    for (const message of messages) {
      const parts = message.text.split(/[\n.!?؟]+/);
      for (const part of parts) {
        const candidate = part.trim().slice(0, 260);
        const key = normalize(candidate);
        if (key.length < 6 || unique.has(key)) continue;
        const words = [
          ...new Set(
            (key.match(/[\p{Letter}\p{Number}]{2,}/gu) || []).filter((word) => !stopWords.has(word)),
          ),
        ];
        if (!words.length) continue;
        for (const word of words) occurrence.set(word, (occurrence.get(word) || 0) + 1);
        unique.set(key, { text: candidate, words, index: unique.size });
      }
    }
    const scored = [...unique.values()].map((item) => ({
      ...item,
      score:
        item.words.reduce((total, word) => total + Math.log2(1 + occurrence.get(word)), 0) /
        Math.sqrt(item.words.length),
    }));
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .sort((a, b) => a.index - b.index)
      .map((item) => item.text);
  }

  function input(el, placeholder, id, maxLength = 100, tag = 'input') {
    const field = el(tag, 'form-input');
    field.id = id;
    field.placeholder = placeholder;
    field.maxLength = maxLength;
    field.setAttribute('aria-label', placeholder);
    field.dir = 'auto';
    return field;
  }
  function localTime() {
    const date = new Date(Date.now() + 10 * 60_000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }
  async function once(button, operation) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await operation();
    } finally {
      button.disabled = false;
    }
  }
  function card(canvas, message, showAuthor, light, tr) {
    const ctx = canvas.getContext('2d');
    canvas.width = 1080;
    ctx.font = '550 45px Vazir,sans-serif';
    const lines = [];
    const text = message.text.slice(0, 3600);
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(/(\s+)/)) {
        if (ctx.measureText(line + word).width <= 880) {
          line += word;
          continue;
        }
        if (line.trim()) lines.push(line.trim());
        line = '';
        for (const symbol of word) {
          if (ctx.measureText(line + symbol).width > 880) {
            lines.push(line);
            line = '';
          }
          line += symbol;
        }
      }
      lines.push(line.trim());
    }
    if (lines.length > 20 || message.text.length > text.length) {
      lines.length = Math.min(lines.length, 20);
      lines[lines.length - 1] += '…';
    }
    canvas.height = 322 + Math.max(3, lines.length) * 78;
    const height = canvas.height;
    const sample = document.createElement('span');
    sample.dataset.accent = document.getElementById('active-chat-wrapper')?.dataset.accent || 'mono';
    sample.dataset.theme = light ? 'light' : 'dark';
    sample.hidden = true;
    document.body.append(sample);
    const style = getComputedStyle(sample);
    const color = (key) => style.getPropertyValue(key).trim();
    const accent = color('--accent-text');
    ctx.fillStyle = color('--bg-secondary');
    ctx.fillRect(0, 0, 1080, height);
    ctx.fillStyle = accent;
    ctx.fillRect(98, 70, 7, 33);
    ctx.font = 'bold 33px Vazir,sans-serif';
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.fillText('Chapar', 126, 98);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color('--text-primary');
    const rule = color('--border-color');
    sample.remove();
    ctx.font = '550 45px Vazir,sans-serif';
    lines.forEach((line, index) => {
      const rtl = /[\u0600-\u06ff]/.test(line);
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillText(
        line,
        rtl ? 982 : 98,
        201 + (Math.max(3, lines.length) - lines.length) * 39 + index * 78,
        885,
      );
    });
    ctx.strokeStyle = rule;
    ctx.beginPath();
    ctx.moveTo(98, height - 150);
    ctx.lineTo(982, height - 150);
    ctx.stroke();
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.font = 'bold 34px Vazir,sans-serif';
    ctx.fillStyle = accent;
    ctx.fillText(
      showAuthor ? message.senderName : tr('برشی از گفتگو', 'Conversation excerpt'),
      982,
      height - 86,
      820,
    );
  }

  async function open(tool, context, msg) {
    const {
      element: el,
      action,
      tr,
      panel,
      close,
      active,
      canPost,
      api,
      post,
      history,
      error,
      chats,
      normalize,
      jump,
    } = context;
    const note = (text) => el('p', 'cp-note', text);
    const current = active();
    const wall = () => current && !current.secure && active()?.id === current.id;
    const base = wall() ? `/api/chapar/rooms/${encodeURIComponent(current.id)}` : '';
    const caption = () => el('bdi', 'cp-sub', current.title);
    const add = (root, id, title, callback, icon, css = 'cp-action') => {
      const button = action(title, callback, css, icon);
      button.id = id;
      root.append(button);
      return button;
    };
    const buttons = () => {
      if (!wall()) return;
      const { root } = panel(tr('ابزارهای گفتگو', 'Chat tools'));
      root.append(caption());
      add(
        root,
        'cp-library',
        tr('گالری گفتگو', 'Shared media'),
        () => context.openHub('library', current.id),
        'folder',
      );
      if (canPost(current)) {
        add(
          root,
          'cp-express',
          tr('استیکر، گیف و ایموجی', 'Stickers, GIFs & emoji'),
          () => context.openHub('express', current.id),
          'chats',
        );
        add(
          root,
          'cp-bots',
          tr('ربات‌های چاپار', 'Chapar bots'),
          () => context.openHub('bots', current.id),
          'tools',
        );
      }
      add(
        root,
        'skin-this-room',
        tr('تم این گفتگو', 'Chat theme'),
        () => context.studio('room'),
        'palette',
      );
      if (canPost(current)) {
        add(root, 'cp-schedule', tr('ارسال زمان‌دار', 'Schedule message'), () => timers(false), 'clock');
        add(
          root,
          'cp-timed',
          tr('پیام با حذف خودکار', 'Auto-deleting message'),
          () => timers(true),
          'eye',
        );
      }
      if (current.type === 'group')
        add(root, 'cp-polls', tr('نظرسنجی‌های گفتگو', 'Conversation polls'), polls, 'vote');
      add(
        root,
        'cp-summary',
        tr('مرور آخرین پیام‌ها', 'Review recent messages'),
        () => assistant(),
        'studio',
      );
      add(root, 'cp-shared-links', tr('لینک‌های گفتگو', 'Shared links'), links, 'globe');
      add(root, 'cp-search-all', tr('جستجو در همهٔ گفتگوها', 'Search all chats'), find, 'global');
      add(root, 'cp-studio-link', tr('ظاهر برنامه', 'App appearance'), context.studio, 'studio');
      root.append(
        note(
          tr(
            'این ابزارها برای گفتگوهای عادی‌اند. در چت امن، محتوا از دستگاه خارج نمی‌شود.',
            'These tools are only available for ordinary chats. They do not process secure chat content.',
          ),
        ),
      );
    };
    function find() {
      const { root, alive } = panel(tr('جستجو در همهٔ گفتگوها', 'Search all chats'));
      root.classList.add('cp-search');
      const form = el('form', 'cp-find');
      const field = input(el, tr('عبارت یا نام فایل', 'Message or file name'), 'cp-search-query');
      field.type = 'search';
      const top = el('div', 'cp-find-top');
      const filters = el('div', 'cp-find-grid');
      filters.id = 'cp-options';
      filters.hidden = true;
      const toggle = action(
        '',
        () => {
          filters.hidden = !filters.hidden;
          toggle.setAttribute('aria-expanded', String(!filters.hidden));
        },
        'cp-action cp-find-toggle',
        'studio',
      );
      toggle.setAttribute('aria-controls', filters.id);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.id = 'cp-advanced';
      top.append(field, toggle);
      const types = {
        text: tr('متن', 'Text'),
        photo: tr('عکس', 'Photos'),
        video: tr('ویدئو', 'Video'),
        audio: tr('موسیقی', 'Music'),
        voice: tr('پیام صوتی', 'Voice notes'),
        file: tr('فایل', 'Files'),
        link: tr('لینک', 'Links'),
        gif: tr('گیف', 'GIFs'),
        sticker: tr('استیکر', 'Stickers'),
        poll: tr('نظرسنجی', 'Polls'),
      };
      const select = (id, empty, values) => {
        const box = el('select', 'form-input');
        box.id = 'cp-search-' + id;
        box.add(new Option(empty, ''));
        for (const [value, label] of values) box.add(new Option(label, value));
        return box;
      };
      const kind = select('kind', tr('همهٔ انواع', 'All types'), Object.entries(types));
      const chat = select(
        'chat',
        tr('همهٔ گفتگوها', 'All chats'),
        chats()
          .filter((row) => !row.secure)
          .map((row) => [row.id, row.title]),
      );
      const sender = input(el, tr('نام یا ‎@username', 'Name or @username'), 'cp-search-sender');
      const mine = el('input');
      mine.type = 'checkbox';
      mine.id = 'cp-search-mine';
      const author = el('div', 'cp-find-author');
      const only = el('label', 'cp-only');
      only.append(mine, el('span', '', tr('فقط من', 'Me only')));
      author.append(sender, only);
      const label = (text, child) => {
        const group = el('label', 'cp-filter', text);
        group.append(child);
        return group;
      };
      const dates = ['from', 'until'].map((id) => {
        const date = el('input', 'form-input');
        date.type = 'date';
        date.id = 'cp-search-' + id;
        date.dir = 'ltr';
        return date;
      });
      const [from, until] = dates;
      const localDate = (date) =>
        [
          String(date.getFullYear()),
          String(date.getMonth() + 1).padStart(2, '0'),
          String(date.getDate()).padStart(2, '0'),
        ].join('-');
      function boundary(field, next = false) {
        if (!field.value) return null;
        const [y, m, d] = field.value.split('-').map(Number);
        return new Date(y, m - 1, d + (next ? 1 : 0)).getTime();
      }
      function period(days) {
        const now = new Date();
        from.value = localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1));
        until.value = localDate(now);
        schedule(0);
      }
      const quick = el('div', 'cp-quick-dates');
      for (const [days, text] of [
        [1, tr('امروز', 'Today')],
        [7, tr('۷ روز', '7 days')],
        [30, tr('۳۰ روز', '30 days')],
      ]) {
        const option = action(text, () => period(days), 'cp-pill');
        option.id = 'cp-days-' + days;
        quick.append(option);
      }
      const reset = action(
        tr('پاک کردن', 'Reset'),
        () => {
          form.reset();
          sender.disabled = false;
          schedule(0);
          field.focus();
        },
        'cp-text',
      );
      reset.id = 'cp-reset-search';
      quick.append(reset);
      const submit = el('button', 'btn-primary', tr('جستجو', 'Search'));
      submit.type = 'submit';
      submit.id = 'cp-search-go';
      filters.append(
        label(tr('گفتگو', 'Chat'), chat),
        label(tr('نوع محتوا', 'Content'), kind),
        author,
        label(tr('از تاریخ', 'From'), from),
        label(tr('تا پایان روز', 'Through'), until),
        quick,
        submit,
      );
      form.append(top, filters);
      const empty = tr(
        'متن یا یک فیلتر انتخاب کن. گفتگوهای امن در این جستجو نیستند.',
        'Enter text or choose a filter. Secure chats are excluded.',
      );
      const status = note(empty);
      status.setAttribute('role', 'status');
      const list = el('div', 'cp-list');
      let timer,
        controller,
        next,
        revision = 0;
      root.append(form, status, list);
      const more = add(
        root,
        'cp-load-more',
        tr('نتیجه‌های بیشتر', 'More results'),
        () => query(true),
        null,
        'quiet-button',
      );
      more.hidden = true;
      function countFilters() {
        sender.disabled = mine.checked;
        const total = [
          chat.value,
          kind.value,
          from.value,
          until.value,
          mine.checked || sender.value.trim(),
        ].filter(Boolean).length;
        toggle.querySelector('span').textContent =
          tr('فیلتر', 'Filter') + (total ? ' · ' + total.toLocaleString(tr('fa-IR', 'en-US')) : '');
        toggle.classList.toggle('cp-has-filters', !!total);
        return total;
      }
      function highlight(text, q) {
        const excerpt = el('bdi', 'cp-excerpt');
        const normalized = normalize(q);
        // Map a Persian match back to the original spelling, including half-spaces.
        const indexes = [];
        let folded = '',
          position = 0;
        if (normalized) {
          for (const char of text) {
            const segment = /\s/u.test(char) ? char : normalize(char);
            for (let i = 0; i < segment.length; i++) indexes.push(position);
            folded += segment;
            position += char.length;
          }
        }
        const at = normalized ? folded.indexOf(normalized) : -1;
        const start = at >= 0 ? indexes[at] : 0;
        const end = at >= 0 ? (indexes[at + normalized.length] ?? text.length) : 0;
        const first = Math.max(0, start - 38);
        const limit = Math.max(first + 166, end);
        if (first) excerpt.append('…');
        if (at >= 0) excerpt.append(text.slice(first, start), el('mark', '', text.slice(start, end)));
        excerpt.append(text.slice(end, limit));
        if (text.length > limit) excerpt.append('…');
        return excerpt;
      }
      async function query(append = false) {
        if (!alive()) return;
        clearTimeout(timer);
        controller?.abort();
        const pending = (controller = new AbortController());
        const serial = ++revision;
        const q = field.value.trim();
        const activeFilters = countFilters();
        if (!append) {
          list.replaceChildren();
          next = null;
        }
        more.hidden = true;
        if (!q && !activeFilters) {
          status.textContent = empty;
          return;
        }
        if (q && [...normalize(q)].length < 2) {
          status.textContent = tr('حداقل ۲ نویسه بنویس.', 'Enter at least 2 characters.');
          return;
        }
        if (from.value && until.value && from.value > until.value) {
          status.textContent = tr(
            'تاریخ پایان باید بعد از شروع یا همان روز باشد.',
            'End date must not precede start.',
          );
          return;
        }
        const params = new URLSearchParams();
        if (q) params.set('q', q);
        if (chat.value) params.set('chat', chat.value);
        if (kind.value) params.set('kind', kind.value);
        if (mine.checked) params.set('mine', '1');
        else if (sender.value.trim()) params.set('sender', sender.value.trim());
        if (from.value) params.set('from', String(boundary(from)));
        if (until.value) params.set('until', String(boundary(until, true)));
        if (append && next) params.set('before', next);
        status.textContent = tr('جستجو…', 'Searching…');
        const timeout = setTimeout(() => pending.abort(), 25000);
        try {
          const page = await api('/api/chapar/search?' + params, { signal: pending.signal });
          if (!alive() || serial !== revision) return;
          const byId = new Map(chats().map((row) => [row.id, row.title]));
          const fragment = document.createDocumentFragment();
          for (const hit of page.items) {
            const button = action('', () => jump(hit.chatId, hit.id), 'cp-action cp-result');
            button.dataset.kind = hit.kind;
            const head = el('div', 'cp-sub');
            const date = new Date(hit.createdAt);
            const time = el('time', '', date.toLocaleDateString(tr('fa-IR', 'en-GB')));
            time.dateTime = date.toISOString();
            head.append(el('bdi', '', byId.get(hit.chatId) || hit.senderName), time);
            const by = el('div', 'cp-search-by');
            by.append(el('bdi', '', hit.senderName));
            if (types[hit.kind]) by.append(el('span', '', types[hit.kind]));
            button.replaceChildren(head, highlight(hit.text, q), by);
            fragment.append(button);
          }
          list.append(fragment);
          next = page.next;
          more.hidden = !next;
          const n = list.childElementCount;
          status.textContent = n
            ? tr(
                `نمایش ${n.toLocaleString('fa-IR')} پیام`,
                `Showing ${n} ${n === 1 ? 'message' : 'messages'}`,
              )
            : next
              ? tr(
                  'این صفحه نتیجه‌ای نداشت. پیام‌های قدیمی‌تر را بررسی کن.',
                  'No match on this page. Try older messages.',
                )
              : tr('پیامی پیدا نشد.', 'No messages found.');
        } catch (error) {
          if (alive() && serial === revision) {
            status.textContent =
              error.name === 'AbortError'
                ? tr('زمان جستجو تمام شد. دوباره تلاش کن.', 'Search timed out. Try again.')
                : error.message;
            more.hidden = !(append && next);
          }
        } finally {
          clearTimeout(timeout);
        }
      }
      function schedule(delay) {
        clearTimeout(timer);
        revision++;
        controller?.abort();
        countFilters();
        list.replaceChildren();
        more.hidden = true;
        timer = setTimeout(() => query(), delay);
      }
      form.oninput = (event) => {
        if (!event.isComposing) schedule(380);
      };
      form.onsubmit = (event) => {
        event.preventDefault();
        query();
      };
      countFilters();
      field.focus();
    }
    function shot(message) {
      if (
        !wall() ||
        !message?.text ||
        message.chatId !== current.id ||
        message.deletedAt ||
        message.media
      )
        return;
      const { root, alive } = panel(tr('کارت تصویری پیام', 'Message card'));
      const canvas = el('canvas');
      canvas.id = 'cp-card';
      canvas.setAttribute('aria-label', tr('پیش‌نمایش کارت', 'Message card preview'));
      const options = el('div', 'cp-wrap');
      let author = false;
      let light = document.documentElement.dataset.theme === 'light';
      function draw() {
        card(canvas, message, author, light, tr);
      }
      const toggle = action(
        tr('نام فرستنده', 'Sender name'),
        (button) => {
          author = !author;
          button.setAttribute('aria-pressed', String(author));
          draw();
        },
        'cp-pill',
      );
      toggle.setAttribute('aria-pressed', 'false');
      options.append(
        toggle,
        action(
          tr('تیره / روشن', 'Dark / light'),
          () => {
            light = !light;
            draw();
          },
          'cp-pill',
        ),
      );
      root.append(
        canvas,
        options,
        note(
          tr(
            'فقط همین پیش‌نمایش ذخیره می‌شود. متن بلند کوتاه می‌شود. قبل از اشتراک به اطلاعات شخصی دقت کن.',
            'Only this preview is saved. Long text is shortened. Check it for personal details before sharing.',
          ),
        ),
      );
      add(
        root,
        'cp-save-shot',
        tr('ذخیرهٔ تصویر PNG', 'Save as PNG'),
        () => {
          canvas.toBlob((blob) => {
            if (!alive() || !blob) return;
            const url = URL.createObjectURL(blob);
            const link = el('a');
            link.download = 'Chapar-card.png';
            link.href = url;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
          }, 'image/png');
        },
        null,
        'btn-primary',
      );
      draw();
      document.fonts?.ready.then(() => {
        if (alive()) draw();
      });
    }
    async function timers(expiring) {
      if (!wall() || !canPost(current)) return;
      const { root, alive } = panel(
        expiring ? tr('پیام موقت', 'Temporary message') : tr('ارسال زمان‌دار', 'Schedule message'),
        buttons,
      );
      const draft = context.draft();
      const body = input(el, tr('متن پیام', 'Your message'), 'cp-planned-text', 10000, 'textarea');
      body.value = draft;
      const control = el(expiring ? 'select' : 'input', 'form-input');
      control.id = 'cp-planned-time';
      root.append(caption(), body);
      if (expiring) {
        for (const [seconds, label] of [
          [60, tr('یک دقیقه', '1 minute')],
          [600, tr('۱۰ دقیقه', '10 minutes')],
          [3600, tr('یک ساعت', '1 hour')],
          [86400, tr('یک روز', '1 day')],
          [604800, tr('یک هفته', '1 week')],
        ]) {
          control.add(new Option(label, seconds));
        }
        root.append(
          note(
            tr(
              'بعد از ارسال و گذشت این مدت، سرور حذف پیام را انجام می‌دهد. نسخه‌های کپی‌شده، اعلان‌ها و پشتیبان‌ها ممکن است بمانند.',
              'The server removes the message after this interval. Copies, notifications and backups may remain.',
            ),
          ),
        );
      } else {
        control.type = 'datetime-local';
        control.dir = 'ltr';
        control.value = localTime();
        root.append(
          note(
            tr(
              'زمان محلی دستگاه؛ تا ۳۰ روز آینده. پیام روی سرور می‌ماند و بدون باز بودن برنامه فرستاده می‌شود.',
              'Device time, up to 30 days ahead. The server stores the message and sends it even with the app closed.',
            ),
          ),
        );
      }
      control.setAttribute(
        'aria-label',
        expiring ? tr('مدت نگهداری', 'Keep for') : tr('زمان ارسال', 'Delivery time'),
      );
      root.append(control);
      const queue = el('div', 'cp-list');
      async function refresh() {
        const jobs = await api(base + '/later');
        if (!alive()) return;
        queue.replaceChildren();
        queue.append(el('strong', '', tr('صف ارسال این گفتگو', 'Scheduled in this chat')));
        if (!jobs.length) queue.append(note(tr('صف خالی است.', 'The queue is empty.')));
        for (const job of jobs) {
          const line = el('div', 'cp-vote');
          line.append(
            el('time', 'cp-clock', new Date(job.dueAt).toLocaleString(tr('fa-IR', 'en-US'))),
            el('bdi', 'cp-quote', job.text),
          );
          line.append(
            action(
              tr('لغو ارسال', 'Cancel delivery'),
              (button) =>
                once(button, async () => {
                  await api(base + '/later/' + encodeURIComponent(job.id), { method: 'DELETE' });
                  if (alive()) await refresh();
                }),
              'cp-text',
            ),
          );
          queue.append(line);
        }
      }
      add(
        root,
        'cp-confirm-plan',
        expiring ? tr('ارسال پیام موقت', 'Send temporary message') : tr('افزودن به صف', 'Schedule'),
        (button) =>
          once(button, async () => {
            if (!wall() || !body.value.trim())
              throw new Error(tr('متن پیام را بنویس.', 'Write a message first.'));
            const sent = body.value;
            const params = expiring
              ? { ttl: Number(control.value) }
              : { dueAt: new Date(control.value).getTime() };
            await post(base + (expiring ? '/expire' : '/later'), { text: sent, ...params });
            if (!alive()) return;
            if (sent === draft) context.clearDraft(current.id, draft);
            body.value = '';
            if (expiring) close();
            else await refresh();
          }),
        null,
        'btn-primary',
      );
      if (!expiring) {
        root.append(queue);
        await refresh();
      }
    }
    async function polls() {
      if (!wall() || current.type !== 'group') return;
      const { root, alive } = panel(tr('نظرسنجی‌ها', 'Polls'), buttons);
      root.append(caption());
      if (canPost(current))
        add(root, 'cp-create-poll', tr('ساخت نظرسنجی', 'Create poll'), createPoll, 'vote');
      const list = await api(base + '/polls');
      if (!alive()) return;
      if (!list.length) root.append(note(tr('هنوز نظرسنجی ندارید.', 'No polls yet.')));
      for (const item of list) {
        root.append(
          action(
            item.question + (item.closed ? tr(' · بسته', ' · Closed') : ''),
            () => poll(item.id),
            'cp-action',
            'vote',
          ),
        );
      }
    }
    function createPoll() {
      const { root, alive } = panel(tr('ساخت نظرسنجی', 'Create poll'), polls);
      const question = input(el, tr('سؤال چیست؟', 'Your question'), 'cp-question', 220);
      const options = input(
        el,
        tr('هر گزینه در یک خط', 'One option per line'),
        'cp-options',
        800,
        'textarea',
      );
      options.rows = 5;
      root.append(
        caption(),
        question,
        options,
        note(
          tr(
            '۲ تا ۸ گزینه. هر نفر یک رأی قابل تغییر دارد. اعضا فقط تعداد رأی‌ها را می‌بینند؛ شناسهٔ رأی‌دهنده روی سرور ذخیره می‌شود.',
            'Enter 2–8 choices. One changeable vote per member. Only counts are displayed, but voter IDs are stored on the server.',
          ),
        ),
      );
      add(
        root,
        'cp-publish-poll',
        tr('انتشار نظرسنجی', 'Publish poll'),
        (button) =>
          once(button, async () => {
            const data = await post(base + '/polls', {
              question: question.value,
              options: options.value
                .split('\n')
                .map((item) => item.trim())
                .filter(Boolean),
            });
            if (alive()) await poll(data.id, data);
          }),
        null,
        'btn-primary',
      );
      question.focus();
    }
    async function poll(id, initial) {
      if (!wall()) return;
      const { root, alive } = panel(tr('رأی و نتیجه', 'Vote and results'), polls);
      const path = `${base}/polls/${encodeURIComponent(id)}`;
      let busy = false;
      async function update(route, changes) {
        if (busy) return;
        busy = true;
        try {
          const data = route ? await post(path + route, changes) : await api(path);
          if (alive()) draw(data);
        } finally {
          busy = false;
        }
      }
      const body = el('div', 'cp-list');
      root.append(body);
      function draw(data) {
        const total = data.options.reduce((sum, item) => sum + item.count, 0);
        body.replaceChildren(el('h3', '', data.question));
        data.options.forEach((choice, index) => {
          const button = action('', () => update('/vote', { choice: index }), 'cp-action cp-vote');
          button.dataset.option = index;
          button.setAttribute('aria-pressed', String(choice.mine));
          button.disabled = data.closed;
          const label = el('div', 'cp-between');
          label.append(
            el('bdi', '', (choice.mine ? '✓ ' : '') + choice.text),
            el('span', 'cp-sub', choice.count.toLocaleString(tr('fa-IR', 'en-US'))),
          );
          const meter = el('meter');
          meter.min = 0;
          meter.max = total || 1;
          meter.value = choice.count;
          button.replaceChildren(label, meter);
          body.append(button);
        });
        body.append(
          note(
            tr(`${total.toLocaleString('fa-IR')} رأی`, `${total} votes`) +
              (data.closed
                ? tr(' · پایان رأی‌گیری', ' · Closed')
                : tr(' · رأی خود را می‌توانی عوض کنی.', ' · Tap to vote or change your choice.')),
          ),
        );
        if (!data.closed) {
          body.append(action(tr('تازه‌سازی نتیجه', 'Refresh results'), () => update(''), 'cp-text'));
          if (data.canClose)
            body.append(
              action(
                tr('پایان نظرسنجی', 'Close poll'),
                () => {
                  if (confirm(tr('نظرسنجی بسته شود؟', 'Close this poll?'))) return update('/close', {});
                },
                'quiet-button danger-text',
              ),
            );
        }
      }
      if (initial) draw(initial);
      else await update('');
    }
    function links() {
      const { root } = panel(tr('لینک‌های گفتگو', 'Shared links'), buttons);
      const seen = new Set();
      root.append(
        note(
          tr(
            'فقط پیام‌های بارگیری‌شده. تا روی لینک نزنی هیچ سایتی باز نمی‌شود.',
            'Loaded messages only. No preview requests are sent to external websites.',
          ),
        ),
      );
      for (const message of history().slice().reverse()) {
        for (const raw of message.text?.match(/https?:\/\/[^\s<>«»]+/gi) || []) {
          let url;
          try {
            url = new URL(raw.replace(/[،.,!؟;)]+$/u, ''));
          } catch {
            continue;
          }
          if (url.username || url.password || seen.has(url.href) || seen.size >= 60) continue;
          seen.add(url.href);
          const row = el('div', 'cp-action cp-result');
          const anchor = el('a', 'cp-link', url.href);
          anchor.dir = 'ltr';
          anchor.href = url.href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          row.append(
            el('bdi', '', url.hostname),
            anchor,
            action(tr('رفتن به پیام', 'Go to message'), () => jump(current.id, message.id), 'cp-text'),
          );
          root.append(row);
        }
      }
      if (!seen.size) root.append(note(tr('لینکی پیدا نشد.', 'No links found.')));
    }
    async function assistant(message) {
      if (!wall() || (message && message.chatId !== current.id)) return;
      const { root, alive } = panel(tr('دستیار چاپار', 'Chapar Assistant'), buttons);
      const voice = message?.media?.kind === 'voice';
      if (message?.media && !voice) {
        root.append(note(tr('یک پیام متنی یا صوتی انتخاب کن.', 'Select text or a voice note.')));
        return;
      }
      const items = message
        ? [message]
        : history()
            .filter((item) => !item.media && !item.poll && item.text?.trim() && !item.failed)
            .slice(-30);
      if (!items.length) {
        root.append(note(tr('پیامی برای مرور نیست.', 'No messages to review.')));
        return;
      }
      root.append(caption());
      if (message) root.append(el('div', 'cp-quote', message.text));
      else {
        root.append(el('strong', '', tr('جمله‌های برگزیده روی همین دستگاه', 'On-device highlights')));
        root.append(
          note(
            tr(
              `از ${items.length.toLocaleString('fa-IR')} پیام متنی آخرِ بارگیری‌شده؛ بدون ارسال به مدل.`,
              `From the last ${items.length} loaded text messages. No model used.`,
            ),
          ),
        );
        const sentences = highlights(items, normalize);
        for (const item of sentences) root.append(el('bdi', 'cp-quote', item));
        if (!sentences.length) root.append(note(tr('جملهٔ کافی پیدا نشد.', 'Not enough content.')));
      }
      const flags = await api('/api/chapar/assistant');
      if (!alive()) return;
      if (!flags.enabled) {
        root.append(
          note(
            tr(
              'ترجمه، خلاصهٔ ابری و تبدیل صوت به متن غیرفعال‌اند. مدیر سرور می‌تواند Workers AI را فعال کند.',
              'Translation, cloud summaries and transcription are off. The owner can opt into Workers AI.',
            ),
          ),
        );
        return;
      }
      const task = voice ? 'transcribe' : message ? 'translate' : 'brief';
      const section = el('div', 'cp-list');
      section.append(
        el('strong', '', tr('پردازش اختیاری با Workers AI', 'Optional Workers AI processing')),
      );
      const warn = tr(
        'متن یا صدای انتخابی برای پردازش به Cloudflare فرستاده می‌شود. خروجی می‌تواند اشتباه باشد و به‌طور خودکار در چت ارسال نمی‌شود.',
        'Selected content goes to Cloudflare for processing. Results may be inaccurate and are never posted automatically.',
      );
      section.append(note(warn));
      const result = el('div', 'cp-quote');
      result.setAttribute('role', 'status');
      result.hidden = true;
      const options = el('div', 'cp-wrap');
      for (const lang of ['fa', 'en']) {
        const label =
          task === 'transcribe'
            ? tr('پیاده‌سازی', 'Transcribe')
            : task === 'translate'
              ? tr('ترجمه به', 'Translate to')
              : tr('خلاصه به', 'Summarize in');
        const labelLang = lang === 'fa' ? tr('فارسی', 'Persian') : tr('انگلیسی', 'English');
        options.append(
          action(
            label + ' ' + labelLang,
            (button) =>
              once(button, async () => {
                if (!wall() || !confirm(warn + '\n' + tr('با این پردازش موافقی؟', 'Continue?'))) return;
                result.hidden = false;
                result.textContent = tr('در حال پردازش…', 'Processing…');
                try {
                  const response = await post('/api/chapar/assistant', {
                    task,
                    consent: true,
                    language: lang,
                    chatId: current.id,
                    ids: items.map((item) => item.id),
                  });
                  if (alive()) result.textContent = response.text;
                } catch (cause) {
                  if (alive()) result.textContent = cause.message;
                }
              }),
            'cp-pill',
          ),
        );
      }
      section.append(options, result);
      root.append(section);
    }
    if (tool === 'search') return find();
    if (!wall()) return;
    if (tool === 'poll' && msg?.poll && msg.chatId === current.id) return poll(msg.id);
    if (tool === 'shot') return shot(msg);
    if (tool === 'assistant') return assistant(msg);
    return buttons();
  }
  window.ChaparWorkbench = { open };
})();
