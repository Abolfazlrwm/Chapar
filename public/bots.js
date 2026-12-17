/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { tr, el, num, button, labeled, line, note, field, title, ico, tabs } from './hub.js';
const path = '/api/v1/bots';
const label = tr('ربات‌های چاپار', 'Chapar bots');
const ident = tr('شناسهٔ ربات', 'Bot handle');
const missing = tr(
  'شناسه باید با حرف انگلیسی کوچک شروع شود و بین ۳ تا ۳۲ حرف، عدد یا زیرخط داشته باشد.',
  'Use 3–32 lowercase letters, digits or underscores, beginning with a letter.',
);
const allowed = /^[a-z][a-z0-9_]{2,31}$/;
const commandName = /^[a-z][a-z0-9_]{0,23}$/;
const privateText = tr('شخصی', 'Private'),
  sharedText = tr('با شناسه', 'Unlisted');
function input(labelText, value = '', id = '', max = 80, ltr = false) {
  const control = field(labelText, value, max);
  if (ltr) control.dir = 'ltr';
  if (id) control.id = id;
  const label = el('label', '', labelText);
  label.append(control);
  return { control, label };
}
export async function open(ctx, chatId) {
  const home = () => open(ctx, chatId);
  const { root, alive } = ctx.panel(label, undefined, chatId);
  const pending = note(tr('در حال دریافت…', 'Loading…'));
  root.append(pending);
  const result = await ctx.api(path);
  if (!alive()) return;
  pending.remove();
  const lookup = field(tr('شناسهٔ دقیق، مثل studio_bot', 'Exact handle, e.g. studio_bot'), '', 32);
  lookup.dir = 'ltr';
  lookup.id = 'cc-look';
  const search = button(
    tr('بازکردن', 'Open'),
    async () => {
      const id = lookup.value.trim().toLowerCase();
      if (!allowed.test(id)) throw Error(missing);
      const found = await ctx.api(path + '/' + id);
      if (alive()) run(found);
    },
    '',
    'cc-lookup',
  );
  lookup.onkeydown = (e) => {
    if (e.key === 'Enter') search.click();
  };
  root.append(
    line(lookup, search),
    line(
      el('h3', '', tr('ربات‌های من', 'My bots') + ' · ' + num(result.bots.length)),
      button(tr('＋ ربات جدید', '＋ New bot'), () => edit(), 'cc-main', 'cc-add-bot'),
    ),
  );
  const list = el('div', 'cc-list');
  if (!result.bots.length)
    list.append(
      el(
        'p',
        'cc-empty',
        tr(
          'برای پاسخ‌های تکراری یک فرمان بساز یا ربات دیگری را با شناسه باز کن.',
          'Create a command for common questions, or open another bot by its handle.',
        ),
      ),
    );
  for (const item of result.bots) {
    const select = button('', () => run(item), 'cc-text cc-song');
    select.append(ico('tools'), title(item.name, 'bot:' + item.handle));
    list.append(
      line(
        select,
        note(item.visibility === 'private' ? privateText : sharedText),
        labeled(tr('ویرایش', 'Edit'), () => edit(item), 'edit', 'cc-text'),
      ),
    );
  }
  root.append(
    list,
    note(
      tr(
        'ربات‌ها به پیام‌های گفتگو دسترسی ندارند و فقط با فرمان شما کار می‌کنند.',
        'Bots cannot read your messages. They run only on your request.',
      ),
    ),
    button(tr('راهنمای API توسعه‌دهنده', 'Developer API guide'), developer, 'cc-text'),
  );
  function developer() {
    const { root } = ctx.panel(tr('ابزار توسعه‌دهنده', 'Developer tools'), home);
    root.append(
      el('h3', '', 'Chapar Bot API · v1'),
      note(
        tr(
          'برای برنامه‌های کاربر واردشده، روی همین سرور. مشخصات OpenAPI و نمونهٔ سرویس در بستهٔ سورس است.',
          'For signed-in apps on this server. The source includes an OpenAPI contract and sample worker.',
        ),
      ),
    );
    for (const row of [
      'GET /api/v1/bots',
      'POST /api/v1/bots',
      'GET /api/v1/bots/{handle}',
      'PUT /api/v1/bots/{handle}',
      'DELETE /api/v1/bots/{handle}',
      'POST /api/v1/bots/{handle}/invoke',
    ])
      root.append(el('code', '', row));
    root.append(
      note(
        tr(
          'برای فراخوانی، فقط نام فرمان و ورودی خودت را بده. افزونهٔ سرویس جداگانه باید توسط مدیر فعال شود.',
          'Invoke with an explicit command and input. External logic needs a service binding enabled by the administrator.',
        ),
      ),
      el('code', '', JSON.stringify({ command: 'hello', input: 'Nila' })),
    );
  }
  function edit(bot) {
    const { root, alive } = ctx.panel(
      bot ? tr('ویرایش ربات', 'Edit bot') : tr('ربات جدید', 'New bot'),
      home,
    );
    const name = input(tr('نام ربات', 'Bot name'), bot?.name, 'cc-bot-name', 48);
    const slug = input(ident, bot?.handle, 'cc-bot-handle', 32, true);
    slug.control.disabled = !!bot;
    slug.control.placeholder = 'studio_bot';
    const about = input(tr('توضیح کوتاه', 'Description'), bot?.description, 'cc-description', 180);
    const v = el('div', 'cc-stack');
    let visibility = bot?.visibility || 'private';
    function change(value) {
      visibility = value;
      v.replaceChildren(
        tabs(
          [
            ['private', privateText],
            ['unlisted', sharedText],
          ],
          visibility,
          change,
          'cc-visibility',
        ),
        note(
          visibility === 'private'
            ? tr('فقط شما می‌توانید اجرا کنید.', 'Only you can run this bot.')
            : tr(
                'هر عضو سرور که شناسه را دارد، می‌تواند اجرا کند.',
                'Anyone signed in here with the handle may run this bot.',
              ),
        ),
      );
    }
    change(visibility);
    root.append(
      name.label,
      slug.label,
      about.label,
      v,
      el('h3', 'cc-section', tr('فرمان‌ها', 'Commands')),
      note(
        tr(
          'ورودی: {{input}} · تاریخ و ساعت UTC: {{date}} و {{time}}',
          'Input: {{input}} · UTC: {{date}} and {{time}}',
        ),
      ),
    );
    const rows = el('div', 'cc-stack');
    const items = [];
    function add(data = {}) {
      if (items.length === 12) return;
      const row = el('div', 'cc-stack');
      const cmd = field(tr('فرمان، مثل hello', 'Command, e.g. hello'), data.name || '', 24);
      cmd.dir = 'ltr';
      cmd.classList.add('cc-command');
      const reply = field(tr('قالب پاسخ', 'Reply template'), data.reply || '', 650, 'textarea');
      reply.classList.add('cc-template');
      const service = el('input');
      service.type = 'checkbox';
      service.checked = !!data.service;
      const mark = el('label', 'cc-reader');
      mark.append(service, tr('سرویس متصل به سرور', 'Bound service'));
      mark.hidden = !result.extension;
      service.onchange = () => {
        reply.hidden = service.checked;
      };
      service.onchange();
      const item = { cmd, reply, service };
      items.push(item);
      const del = labeled(
        tr('حذف فرمان', 'Remove command'),
        () => {
          items.splice(items.indexOf(item), 1);
          row.remove();
        },
        'trash',
        'cc-text',
      );
      row.append(line(cmd, del), reply, mark);
      rows.append(row);
    }
    (bot?.commands || [{ name: 'hello', reply: tr('سلام {{input}}!', 'Hello, {{input}}!') }]).forEach(
      add,
    );
    const save = button(
      tr('ذخیرهٔ ربات', 'Save bot'),
      async () => {
        const handle = slug.control.value.trim();
        if (!allowed.test(handle)) throw Error(missing);
        const commands = items.map(({ cmd, reply, service }) => ({
          name: cmd.value.trim(),
          reply: reply.value.trim(),
          service: service.checked,
        }));
        if (
          !commands.length ||
          commands.some((c) => !commandName.test(c.name) || (!c.service && !c.reply))
        )
          throw Error(
            tr(
              'هر فرمان به نام لاتین کوچک و پاسخ نیاز دارد.',
              'Each command needs a lowercase name and a reply.',
            ),
          );
        const body = {
          handle,
          name: name.control.value.trim(),
          description: about.control.value.trim(),
          visibility,
          commands,
          revision: bot?.revision,
        };
        const saved = await ctx.api(bot ? path + '/' + handle : path, {
          method: bot ? 'PUT' : 'POST',
          body: JSON.stringify(body),
        });
        if (alive())
          run({ ...body, revision: saved.revision, author: ctx.current().username, owned: true });
      },
      'cc-main',
      'cc-save-bot',
    );
    root.append(
      rows,
      button(tr('＋ فرمان دیگر', '＋ Add command'), () => add()),
      save,
    );
    if (bot)
      root.append(
        button(
          tr('حذف ربات', 'Delete bot'),
          async () => {
            if (!confirm(tr('ربات حذف شود؟', 'Delete this bot?'))) return;
            await ctx.api(path + '/' + bot.handle, { method: 'DELETE' });
            if (alive()) home();
          },
          'cc-warn',
          'cc-delete-bot',
        ),
      );
  }
  function run(bot) {
    const { root, alive } = ctx.panel(bot.name, home, chatId);
    const top = line(title('bot:' + bot.handle, '@' + bot.author));
    if (bot.owned)
      top.append(labeled(tr('ویرایش', 'Edit'), () => edit(bot), 'edit', 'cc-text', 'cc-edit-bot'));
    root.append(top, note(bot.description));
    const options = el('div', 'cc-line cc-wrap');
    const param = field(tr('ورودی فرمان', 'Command input'), '', 500, 'textarea');
    param.id = 'cc-bot-input';
    const hint = note('');
    const output = el('div', 'cc-stack');
    let command = bot.commands[0];
    const buttons = bot.commands.map((cmd) => {
      const choose = button(
        '/' + cmd.name,
        () => {
          command = cmd;
          reset();
        },
        'cc-choice',
      );
      choose.dir = 'ltr';
      return choose;
    });
    options.append(...buttons);
    function reset() {
      buttons.forEach((btn, i) => btn.setAttribute('aria-pressed', String(command === bot.commands[i])));
      output.replaceChildren();
      hint.textContent = command.service
        ? tr(
            'این فرمان، همین ورودی را به سرویس متصل مدیر می‌فرستد.',
            'Sends this input to a service connected by the administrator.',
          )
        : tr('فقط ورودی بالا پردازش می‌شود.', 'Only this input is processed.');
    }
    reset();
    param.oninput = reset;
    const invoke = button(
      tr('اجرای فرمان', 'Run command'),
      async () => {
        const current = command,
          input = param.value;
        if (
          current.service &&
          !confirm(tr('ورودی را به سرویس متصل بفرستم؟', 'Submit input to the bound service?'))
        )
          return;
        const answer = await ctx.post(path + '/' + bot.handle + '/invoke', {
          command: current.name,
          input,
          confirmService: current.service,
        });
        if (!alive() || current !== command || input !== param.value) return;
        const text = el('bdi', 'cc-answer', answer.text);
        text.id = 'cc-reply';
        const tools = line(
          button(tr('کپی', 'Copy'), async (e, btn) => {
            await navigator.clipboard.writeText(answer.text);
            btn.textContent = tr('کپی شد', 'Copied');
          }),
        );
        if (chatId && ctx.active()?.id === chatId && ctx.allowed(chatId)) {
          tools.append(
            button(
              tr('درج پیش‌نویس', 'Insert draft'),
              () => ctx.insert(chatId, answer.text),
              'cc-text',
              'cc-to-chat',
            ),
          );
        }
        output.replaceChildren(text, tools);
      },
      'cc-main',
      'cc-invoke',
    );
    root.append(options, param, hint, invoke, output);
  }
}
