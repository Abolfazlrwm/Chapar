/*! Chapar Studio · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const tr = (fa, en) => (window.ChaparI18n?.language === 'en' ? en : fa);
  const skin = window.ChaparTheme;
  const { schema } = skin;
  const labels = {
    accent: ['تم', 'Theme'],
    mode: ['حالت نمایش', 'Appearance'],
    wall: ['پس‌زمینه', 'Wallpaper'],
    density: ['فاصلهٔ گفتگوها', 'Chat spacing'],
    corners: ['گوشهٔ پیام', 'Bubble corners'],
    glass: ['شفافیت پنجره‌ها', 'Translucency'],
    previews: ['پیش‌نمایش پیام', 'Preview text'],
    mono: ['خنثی', 'Neutral'],
    amber: ['کهربایی', 'Amber'],
    ocean: ['آبی', 'Blue'],
    mint: ['یشمی', 'Jade'],
    violet: ['بنفش', 'Violet'],
    rose: ['رز', 'Rose'],
    sunset: ['مرجانی', 'Coral'],
    white: ['سفید', 'White'],
    black: ['مشکی', 'Black'],
    light: ['روشن', 'Light'],
    dark: ['تیره', 'Dark'],
    system: ['دستگاه', 'System'],
    paper: ['طرح‌دار', 'Sketch'],
    dots: ['نقطه‌ای', 'Dots'],
    grid: ['دفتر', 'Grid'],
    plain: ['ساده', 'Plain'],
    compact: ['فشرده', 'Compact'],
    roomy: ['عادی', 'Regular'],
    soft: ['معمولی', 'Regular'],
    round: ['گرد', 'Round'],
    square: ['چهارگوش', 'Square'],
    on: ['روشن', 'On'],
    off: ['خاموش', 'Off'],
  };
  const label = (key) => tr(...labels[key]);
  const defaults = () => skin.sanitize(null);
  const normalize = (value) =>
    String(value || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[يى]/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[\u064B-\u065F\u0670\u200c\u200d]/g, '')
      .trim();
  const scripts = new Map();
  const modules = {
    secure: 'secure.bundle',
    security: 'security',
    admin: 'admin',
    backup: 'backup',
    bench: 'workbench',
  };
  function load(name) {
    if (!Object.hasOwn(modules, name)) throw new Error('Unknown module');
    if (!scripts.has(name)) {
      scripts.set(
        name,
        new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = `/${modules[name]}.js`;
          script.onload = () => resolve();
          script.onerror = () => {
            scripts.delete(name);
            script.remove();
            reject(
              new Error(
                tr(
                  'بارگیری ابزار انجام نشد. اتصال را بررسی کن.',
                  'Could not load this tool. Check your connection.',
                ),
              ),
            );
          };
          document.head.append(script);
        }),
      );
    }
    return scripts.get(name);
  }
  window.ChaparModules = { load };

  function element(tag, css, value) {
    const node = document.createElement(tag);
    if (css) node.className = css;
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function create(context) {
    const { current, show, close, error, generation, chats, redraw, filters, active, choose } = context;
    let prefs = defaults();
    let folders = [];
    let rooms = new Map();
    let localMode = false;
    let refreshPicker = null;
    const storageKey = () => skin.accountKey(current()?.id);
    function updateRoom() {
      const holder = $('active-chat-wrapper');
      const chat = active();
      const choice = chat && !chat.secure ? rooms.get(chat.id) : null;
      const fields = { ...skin.styleFor(prefs, choice), theme: document.documentElement.dataset.theme };
      for (const [key, value] of Object.entries(fields)) {
        if (holder.dataset[key] !== value) holder.dataset[key] = value;
      }
    }
    function apply(save = true) {
      const previewsChanged = document.documentElement.dataset.previews !== prefs.previews;
      const actual = skin.paint(prefs);
      const switcher = $('skin-toggle')?.querySelector('span');
      if (switcher) {
        switcher.textContent =
          actual === 'light' ? tr('حالت شب', 'Night mode') : tr('حالت روز', 'Day mode');
      }
      updateRoom();
      if (previewsChanged && save && current()) redraw();
      if (save && current()) {
        try {
          localStorage.setItem(
            storageKey(),
            JSON.stringify({ prefs, folders, rooms: [...rooms], localMode }),
          );
        } catch {
          error(new Error(tr('ذخیره روی این دستگاه ممکن نیست.', 'Device storage unavailable.')));
        }
      }
      refreshPicker?.();
    }
    function profileMode(value, userChanged = false) {
      if (!schema.mode.includes(value) || (localMode && !userChanged)) return;
      if (userChanged) localMode = true;
      prefs.mode = value;
      apply(userChanged);
    }
    function toggleDay() {
      profileMode(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
    }
    skin.device.addEventListener?.('change', () => {
      if (current() && prefs.mode === 'system') apply(false);
    });
    function loadAccount() {
      let saved;
      try {
        saved = JSON.parse(localStorage.getItem(storageKey()) || '{}');
      } catch {}
      prefs = skin.initialPrefs(saved, skin.loginChoice());
      localMode = saved?.localMode === true;
      rooms = skin.cleanRooms(saved?.rooms);
      folders = (Array.isArray(saved?.folders) ? saved.folders : [])
        .filter(
          (item) =>
            /^folder-[a-f\d-]{36}$/.test(item?.id) &&
            typeof item.name === 'string' &&
            item.name.length <= 28 &&
            typeof item.rule === 'string' &&
            item.rule.length <= 64 &&
            Array.isArray(item.ids),
        )
        .slice(0, 10);
      apply(false);
      renderFolders();
    }
    function reset() {
      folders = [];
      rooms.clear();
      localMode = false;
      refreshPicker = null;
      prefs = skin.login();
      apply(false);
      renderFolders();
      $('cp-find-setting').value = '';
      $('feature-content').replaceChildren();
    }
    function panel(title, back) {
      const id = show(title, '<section data-no-i18n class="cp-panel" id="cp-panel"></section>');
      const root = $('cp-panel');
      root.closest('.modal-body').scrollTop = 0;
      if (back) {
        const button = action(tr('بازگشت', 'Back'), back, 'cp-text');
        button.id = 'cp-panel-back';
        root.append(button);
      }
      return { root, alive: () => id === generation() && !!current() };
    }
    function action(title, callback, css = 'cp-action', icon) {
      const button = element('button', css);
      button.type = 'button';
      if (icon) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const use = document.createElementNS(svg.namespaceURI, 'use');
        use.setAttribute('href', '#i-' + icon);
        svg.classList.add('ui-icon');
        svg.setAttribute('aria-hidden', 'true');
        svg.append(use);
        button.append(svg);
      }
      button.append(element('span', '', title));
      button.addEventListener('click', async () => {
        const page = generation();
        try {
          await callback(button);
        } catch (cause) {
          if (page === generation()) error(cause);
        }
      });
      return button;
    }
    function renderFolders() {
      filters.querySelectorAll('[data-custom]').forEach((node) => node.remove());
      const first = filters.querySelector('[data-chat-filter="groups"]');
      for (const folder of folders) {
        const button = element('button', '', folder.name);
        button.type = 'button';
        button.dataset.chatFilter = folder.id;
        button.dataset.custom = '';
        button.dataset.noI18n = '';
        button.setAttribute('aria-pressed', 'false');
        filters.insertBefore(button, first);
      }
    }
    function match(filter, chat) {
      const folder = folders.find((item) => item.id === filter);
      if (!folder || chat.secure) return false;
      return (
        folder.ids.includes(chat.id) ||
        Boolean(folder.rule && normalize(chat.title).includes(normalize(folder.rule)))
      );
    }
    function folderEditor(existing) {
      const { root } = panel(tr('پوشه‌های من', 'My folders'), studio);
      const choices = element('div', 'cp-wrap');
      for (const folder of folders) {
        const button = action(folder.name, () => folderEditor(folder), 'cp-pill');
        button.setAttribute('aria-pressed', String(existing === folder));
        choices.append(button);
      }
      if (existing)
        choices.append(action(tr('پوشهٔ تازه', 'New folder'), () => folderEditor(), 'cp-pill'));
      root.append(choices);
      const name = element('input', 'form-input');
      name.placeholder = tr('نام پوشه، مثلاً همکاران', 'Name, e.g. Team');
      name.maxLength = 28;
      name.id = 'cp-folder-name';
      name.value = existing?.name || '';
      const rule = element('input', 'form-input');
      rule.placeholder = tr('عنوان شامل… (اختیاری)', 'Title contains… (optional)');
      rule.id = 'cp-folder-rule';
      rule.maxLength = 64;
      rule.value = existing?.rule || '';
      for (const field of [name, rule]) field.setAttribute('aria-label', field.placeholder);
      root.append(
        name,
        rule,
        element(
          'p',
          'cp-note',
          tr(
            'چت‌های انتخابی و هر چتی که شرط بالا را داشته باشد. فقط روی این دستگاه؛ به‌جز چت امن و آرشیو.',
            'Selected chats plus matches. This device only. Excludes secure and archived chats.',
          ),
        ),
      );
      const list = element('div', 'cp-checklist');
      const selected = new Set(existing?.ids || []);
      for (const chat of chats().filter((chat) => !chat.archived && !chat.secure)) {
        const label = element('label', 'cp-check');
        const box = element('input');
        box.type = 'checkbox';
        box.checked = selected.has(chat.id);
        box.onchange = () => (box.checked ? selected.add(chat.id) : selected.delete(chat.id));
        label.append(box, element('bdi', '', chat.title));
        list.append(label);
      }
      const save = action(
        tr('ذخیرهٔ پوشه', 'Save folder'),
        () => {
          if (!name.value.trim() || (!selected.size && !normalize(rule.value)))
            throw new Error(
              tr('یک نام و یک گفتگو یا شرط انتخاب کن.', 'Enter a name and select a chat or rule.'),
            );
          if (!existing && folders.length >= 10)
            throw new Error(tr('حداکثر ده پوشه می‌توانی بسازی.', 'You can create up to ten folders.'));
          const id = existing?.id || 'folder-' + crypto.randomUUID();
          const folder = { id, name: name.value.trim(), rule: rule.value.trim(), ids: [...selected] };
          if (existing) folders[folders.indexOf(existing)] = folder;
          else folders.push(folder);
          apply();
          renderFolders();
          choose(id);
          close();
        },
        'btn-primary',
      );
      save.id = 'cp-save-folder';
      root.append(list, save);
      if (existing)
        root.append(
          action(
            tr('حذف پوشه (گفتگوها می‌مانند)', 'Remove folder (keep chats)'),
            () => {
              folders = folders.filter((folder) => folder !== existing);
              apply();
              renderFolders();
              choose('all');
              folderEditor();
            },
            'quiet-button danger-text',
          ),
        );
    }
    function studio(scope = 'global') {
      const chat = active();
      const targeted = Boolean(scope === 'room' && chat && !chat.secure);
      const { root, alive } = panel(tr('تم و پس‌زمینه', 'Theme and background'));
      root.classList.add('skin-panel');
      const buttons = [];
      const presetButtons = new Map();
      const local = () => (targeted ? skin.styleFor(prefs, rooms.get(chat.id)) : prefs);
      const pick = (key, value) => {
        if (!alive()) return;
        if (targeted) {
          if (chat.id !== active()?.id || !['accent', 'wall'].includes(key)) return;
          const before = local();
          rooms.delete(chat.id);
          rooms.set(chat.id, { ...before, [key]: value });
          if (rooms.size > 200) rooms.delete(rooms.keys().next().value);
        } else if (value === 'white' || value === 'black') {
          localMode = true;
          prefs.mode = value === 'white' ? 'light' : 'dark';
          prefs.accent = 'mono';
        } else {
          if (key === 'mode') localMode = true;
          prefs[key] = value;
        }
        apply();
      };
      function group(title, css) {
        const box = element('div', css);
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', title);
        return box;
      }
      function choice(key, value, style = 'skin-chip') {
        const item = action(label(value), () => pick(key, value), style);
        item.id = `cp-${key}-${value}`;
        buttons.push({ item, key, value });
        return item;
      }
      if (chat && !chat.secure) {
        const segment = group(tr('محل تغییر', 'Apply to'), 'skin-switch skin-scope');
        for (const [id, title] of [
          ['global', tr('کل برنامه', 'Whole app')],
          ['room', tr('این گفتگو', 'This chat')],
        ]) {
          const option = action(title, () => studio(id), 'skin-chip');
          option.setAttribute('aria-pressed', String(targeted === (id === 'room')));
          option.id = 'skin-' + id;
          segment.append(option);
        }
        root.append(segment);
      }
      if (!targeted) {
        const presets = group(tr('انتخاب سریع', 'Quick picks'), 'skin-presets');
        for (const [key, title] of [
          ['black', tr('مشکی ساده', 'Plain black')],
          ['amber', tr('کهربایی چاپار', 'Chapar Amber')],
        ]) {
          const option = action(
            title,
            () => {
              if (!alive()) return;
              prefs = skin.withPreset(prefs, key);
              localMode = true;
              apply();
            },
            'skin-preset',
          );
          option.id = 'skin-preset-' + key;
          const badge = element('span', 'skin-preset-icon');
          badge.setAttribute('aria-hidden', 'true');
          // Fixed local artwork only. The dark preset uses a moon; the signature uses Chapar’s wing.
          badge.innerHTML =
            key === 'black'
              ? '<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round"><use href="#i-moon"/></svg>'
              : '<svg width="22" height="22" viewBox="14 20 100 92" fill="currentColor"><path d="M19 36 66 50 104 33 66 69 46 65ZM106 42 81 90 58 76 69 74ZM52 79 65 87 42 101Z"/></svg>';
          option.prepend(badge);
          presetButtons.set(key, option);
          presets.append(option);
        }
        root.append(presets);
        const visibility = group(label('mode'), 'skin-switch');
        for (const value of ['light', 'dark', 'system']) visibility.append(choice('mode', value));
        root.append(visibility);
      }
      const preview = element('section', 'skin-sample');
      preview.setAttribute('aria-label', tr('پیش‌نمایش', 'Preview'));
      for (const [cls, text, minute] of [
        ['in', tr('کتاب رو برات بیارم؟', 'Should I bring your book?'), '18:06'],
        [
          'out',
          tr('آره، ممنون. تا پنج دقیقه دیگه می‌رسم.', 'Yes, thanks. I’ll be there in five.'),
          '18:07',
        ],
      ]) {
        const bubble = element('div', 'skin-message skin-' + cls);
        const time = element('time', '', minute);
        time.dir = 'ltr';
        bubble.append(element('span', '', text), time);
        preview.append(bubble);
      }
      root.append(preview);
      const grid = group(label('accent'), 'skin-grid');
      const tiles = targeted ? schema.accent : ['white', 'black', ...schema.accent.slice(1)];
      for (const value of tiles) {
        const tile = choice('accent', value, 'skin-tile');
        const cover = element('span', 'skin-palette');
        cover.setAttribute('aria-hidden', 'true');
        cover.dataset.accent = ['white', 'black'].includes(value) ? 'mono' : value;
        cover.append(element('i', 'skin-line'), element('i', 'skin-line'), element('i', 'skin-picked'));
        tile.prepend(cover);
        grid.append(tile);
      }
      root.append(grid);
      const wallpaper = group(label('wall'), 'skin-wall');
      for (const value of schema.wall) wallpaper.append(choice('wall', value, 'skin-chip'));
      const wallRow = element('div', 'skin-group');
      wallRow.append(element('h4', '', label('wall')), wallpaper);
      root.append(wallRow);
      const state = element('p', 'skin-info');
      state.setAttribute('role', 'status');
      root.append(state);
      let inherit;
      refreshPicker = () => {
        if (!alive()) {
          refreshPicker = null;
          return;
        }
        const theme = document.documentElement.dataset.theme;
        const view = local();
        const preset = skin.presetOf(prefs);
        for (const [key, option] of presetButtons) {
          option.setAttribute('aria-pressed', String(preset === key));
        }
        preview.dataset.accent = view.accent;
        preview.dataset.wall = view.wall;
        preview.dataset.theme = theme;
        const hue =
          view.accent === 'mono' && !targeted ? (theme === 'dark' ? 'black' : 'white') : view.accent;
        for (const { item, key, value } of buttons) {
          if (key === 'accent') {
            const cover = item.firstElementChild;
            cover.dataset.theme = value === 'white' ? 'light' : value === 'black' ? 'dark' : theme;
          }
          const selected = key === 'accent' ? hue : view[key];
          item.setAttribute('aria-pressed', String(selected === value));
        }
        if (targeted) {
          const name = element('bdi', '', chat.title || tr('این گفتگو', 'This chat'));
          const info = rooms.has(chat.id)
            ? tr('فقط برای تو در ', 'Only you see this in ')
            : tr('هماهنگ با برنامه در ', 'Using app theme in ');
          state.replaceChildren(document.createTextNode(info), name);
          if (inherit) inherit.disabled = !rooms.has(chat.id);
        } else {
          state.textContent = tr(
            'این ظاهر فقط روی دستگاه تو ذخیره می‌شود.',
            'Appearance is saved on this device.',
          );
        }
      };
      if (targeted) {
        inherit = action(
          tr('استفاده از تم برنامه', 'Use app theme'),
          () => {
            rooms.delete(chat.id);
            apply();
          },
          'cp-action',
        );
        inherit.id = 'skin-inherit';
        root.append(inherit);
        refreshPicker();
        return;
      }
      const shortcutsBar = element('div', 'skin-links');
      const foldersButton = action(tr('پوشه‌ها', 'Folders'), () => folderEditor(), 'cp-text', 'folder');
      foldersButton.id = 'cp-folders';
      shortcutsBar.append(
        foldersButton,
        action(tr('جستجوی پیام', 'Messages'), () => open('search'), 'cp-text', 'global'),
        action(tr('میان‌برها', 'Shortcuts'), shortcuts, 'cp-text', 'key'),
      );
      root.append(shortcutsBar);
      for (const key of ['density', 'corners', 'glass', 'previews']) {
        const row = element('section', 'skin-setting');
        const set = group(label(key), 'skin-options');
        for (const value of schema[key]) set.append(choice(key, value));
        row.append(element('h4', '', label(key)), set);
        root.append(row);
      }
      root.append(
        element(
          'p',
          'skin-info',
          tr(
            'پنهان کردن پیش‌نمایش روی اعلان‌ها تأثیری ندارد.',
            'List previews do not change notification settings.',
          ),
        ),
      );
      refreshPicker();
      const transfer = element('div', 'cp-wrap skin-transfer');
      const input = element('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.hidden = true;
      input.onchange = async () => {
        try {
          const file = input.files[0];
          if (!file) return;
          if (file.size > 4096) throw new Error();
          const parsed = JSON.parse(await file.text());
          if (!alive()) return;
          const next = skin.importStyle(parsed);
          const changes = Object.keys(schema)
            .filter((key) => next[key] !== prefs[key])
            .map((key) => `${label(key)}: ${label(next[key])}`);
          if (
            changes.length &&
            confirm(tr('این تغییرات اعمال شوند؟', 'Apply these changes?') + '\n' + changes.join('\n'))
          ) {
            localMode = true;
            prefs = next;
            apply();
            studio();
          }
        } catch {
          if (alive()) error(new Error(tr('قالب تنظیمات اشتباه است.', 'Invalid style file.')));
        } finally {
          input.value = '';
        }
      };
      transfer.append(
        action(
          tr('خروجی ظاهر', 'Export style'),
          () => {
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(skin.exportStyle(prefs), null, 2)], {
                type: 'application/json',
              }),
            );
            const link = element('a');
            link.download = 'chapar-style.json';
            link.href = url;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
          },
          'cp-text',
        ),
        action(tr('ورود ظاهر', 'Import style'), () => input.click(), 'cp-text'),
        input,
        action(
          tr('بازنشانی', 'Reset'),
          () => {
            localMode = true;
            prefs = defaults();
            apply();
            studio();
          },
          'cp-text',
        ),
      );
      root.append(transfer);
      const credit = element(
        'a',
        'cp-credit',
        'Chapar · Abolfazlrwm   /   Based on Abraneh · DarkPoesidon',
      );
      credit.href = 'https://github.com/DarkPoesidon/Abraneh';
      credit.target = '_blank';
      credit.rel = 'noopener noreferrer';
      root.append(credit);
    }
    function shortcuts() {
      const { root } = panel(tr('میان‌برهای چاپار', 'Chapar shortcuts'), studio);
      for (const [key, title] of [
        ['Ctrl K', tr('جستجوی گفتگوها', 'Find a chat')],
        ['Alt J', tr('میز چاپار', 'Chapar Desk')],
        ['/', tr('پاسخ‌های آماده در کادر پیام', 'Quick replies in the composer')],
        ['Ctrl Shift F', tr('جستجوی متن پیام‌ها', 'Search messages')],
        ['Ctrl Shift M', tr('نمایش یا مخفی‌کردن متن در فهرست', 'Toggle preview text')],
        ['Ctrl /', tr('تم و پس‌زمینه', 'Theme and background')],
        ['Alt N', tr('تغییر روز و شب', 'Switch day and night')],
        ['Shift Enter', tr('خط تازه', 'New line')],
        ['Esc', tr('بازگشت', 'Go back')],
      ]) {
        const row = element('div', 'cp-between');
        const kbd = element('kbd', '', key);
        kbd.dir = 'ltr';
        row.append(element('span', '', title), kbd);
        root.append(row);
      }
    }
    async function open(tool, message) {
      if (!current()) return;
      const page = generation();
      const account = current().id;
      const conversation = active()?.id;
      try {
        await load('bench');
        if (page !== generation() || account !== current()?.id || conversation !== active()?.id) return;
        await window.ChaparWorkbench.open(
          tool,
          { ...context, panel, action, element, tr, studio, normalize },
          message,
        );
      } catch (cause) {
        if (account === current()?.id) {
          if (page === generation()) panel(tr('ابزارهای چاپار', 'Chapar tools'));
          error(cause);
        }
      }
    }
    function filterSettings() {
      const query = normalize($('cp-find-setting').value);
      for (const item of $('settings-navigation').querySelectorAll('.settings-row')) {
        item.classList.toggle('cp-miss', !normalize(item.textContent).includes(query));
      }
    }
    $('cp-find-setting').addEventListener('input', filterSettings);
    $('skin-chooser').onclick = () => studio();
    $('skin-toggle').onclick = toggleDay;
    document.addEventListener('keydown', (event) => {
      if (
        !current() ||
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.code !== 'KeyN' ||
        document.querySelector('dialog[open]')
      )
        return;
      event.preventDefault();
      toggleDay();
    });
    $('settings-studio').onclick = studio;
    $('cp-studio').onclick = studio;
    $('cp-customize').onclick = studio;
    $('cp-new-chat').onclick = () => $('btn-open-search').click();
    $('cp-global').onclick = () => open('search');
    $('cp-tools').onclick = () => open('tools');
    filters.addEventListener(
      'wheel',
      (event) => {
        if (filters.scrollWidth > filters.clientWidth && !event.deltaX && !event.ctrlKey) {
          event.preventDefault();
          filters.scrollLeft += document.dir === 'rtl' ? -event.deltaY : event.deltaY;
        }
      },
      { passive: false },
    );
    document.addEventListener('keydown', (event) => {
      if (
        !current() ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.isComposing ||
        event.repeat
      )
        return;
      if ($('feature-modal').style.display === 'flex' || document.querySelector('dialog[open]')) return;
      if (event.shiftKey && event.code === 'KeyM') {
        prefs.previews = prefs.previews === 'on' ? 'off' : 'on';
        apply();
      } else if (event.shiftKey && event.code === 'KeyF') open('search');
      else if (event.code === 'Slash') studio();
      else return;
      event.preventDefault();
    });
    return {
      loadAccount,
      reset,
      open,
      match,
      normalize,
      filterSettings,
      folderEditor,
      updateRoom,
      profileMode,
      mode: () => prefs.mode,
    };
  }
  window.ChaparStudio = { create };
})();
