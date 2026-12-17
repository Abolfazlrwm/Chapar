/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { tr, locale, num, bytes, el, button, line, note, tabs } from './hub.js';
const seriesTitles = [
  ['sent', tr('پیام‌ها', 'Messages')],
  ['active', tr('فرستندگان', 'Senders')],
  ['joined', tr('عضو جدید', 'Sign-ups')],
];
function csv(data) {
  const rows = [
    'date_utc,messages,distinct_senders,new_users,indexed_text_bytes',
    ...data.series.map((r) => [r.date, r.sent, r.active, r.joined, r.textBytes].join(',')),
  ];
  const link = el('a');
  const url = URL.createObjectURL(new Blob([rows.join('\r\n')], { type: 'text/csv;charset=UTF-8' }));
  link.download = `chapar-activity-${data.series.at(-1).date}-${data.days}d.csv`;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export async function open(ctx, days = 7) {
  const { root, alive } = ctx.panel(tr('آمار و مصرف منابع', 'Analytics & resources'), ctx.admin);
  const control = tabs(
    [
      [7, tr('هفت روز', '7 days')],
      [30, tr('سی روز', '30 days')],
    ],
    days,
    (d) => open(ctx, d),
    'cc-period',
  );
  const tools = line(
    control,
    button(tr('تازه‌سازی', 'Refresh'), () => open(ctx, days), 'cc-text'),
  );
  const loading = note(tr('دریافت گزارش…', 'Loading report…'));
  root.append(tools, loading);
  let data;
  try {
    data = await ctx.api('/api/service/metrics?days=' + days);
  } catch (e) {
    if (alive()) loading.textContent = e.message;
    return;
  }
  if (!alive()) return;
  loading.remove();
  tools.append(button('CSV', () => csv(data), '', 'cc-csv'));
  const { series, counts: c, resources: res } = data;
  const total = (key) => series.reduce((sum, row) => sum + row[key], 0);
  const grid = el('div', 'cc-metrics');
  for (const [label, value] of [
    [tr('کل کاربران', 'Accounts'), c.accounts],
    [tr('فرستنده در ۲۴ ساعت', 'Senders · 24h'), c.last24],
    [tr('پیام‌های بازه', 'Indexed messages'), total('sent')],
    [tr('فرستندهٔ یکتا', 'Unique senders'), c.writers],
  ]) {
    const box = el('div');
    box.append(note(label), el('strong', '', num(value)));
    grid.append(box);
  }
  const chart = el('div', 'cc-stack');
  function draw(key) {
    const scale = Math.max(1, ...series.map((r) => r[key]));
    const plot = el('div', 'cc-plot');
    plot.dir = 'ltr';
    const dates = line(note(series[0].date), note(series.at(-1).date));
    dates.dir = 'ltr';
    const selected = note('');
    selected.setAttribute('role', 'status');
    let previous;
    for (const row of series) {
      const label = `${row.date} UTC · ${num(row[key])}`;
      const bar = button('', choose, 'cc-column');
      function choose() {
        previous?.setAttribute('aria-pressed', 'false');
        bar.setAttribute('aria-pressed', 'true');
        previous = bar;
        selected.textContent = label;
      }
      bar.onfocus = bar.onmouseenter = choose;
      bar.title = label;
      bar.setAttribute('aria-label', label);
      const fill = el('span');
      fill.style.height = `${(row[key] / scale) * 100}%`;
      if (!row[key]) fill.className = 'cc-zero';
      bar.append(fill);
      plot.append(bar);
      choose();
    }
    chart.replaceChildren(tabs(seriesTitles, key, draw, 'cc-chart'), plot, dates, selected);
  }
  draw('sent');
  const resources = el('div', 'cc-list');
  const item = (name, value) => resources.append(line(note(name), el('bdi', '', value)));
  const number = (n) => (n == null ? '—' : num(n));
  item(tr('اندازهٔ D1', 'D1 size'), res.databaseBytes ? bytes(res.databaseBytes) : '—');
  item(tr('متن نمایه‌شده در بازه', 'Indexed text · period'), bytes(total('textBytes')));
  item(
    tr('ردیف‌های خوانده‌شده برای این گزارش', 'Rows read for this report'),
    number(res.reportRowsRead),
  );
  item(tr('محل ذخیرهٔ رسانه', 'Media backend'), res.mediaStore);
  item(tr('نشست‌های معتبر', 'Valid sessions'), num(c.sessions));
  item(tr('حساب‌های غیرفعال', 'Disabled accounts'), num(c.disabled));
  item(tr('گفتگوها · کانال‌ها', 'Chats · Channels'), num(c.chats) + ' · ' + num(c.channels));
  item(tr('گزارش‌های باز', 'Open reports'), num(c.reports));
  root.append(grid, chart, el('h3', 'cc-section', tr('منابع سرویس', 'Service resources')), resources);
  const requests = performance.getEntriesByType('resource').filter((row) => {
    const u = new URL(row.name);
    return u.origin === location.origin && u.pathname.startsWith('/api/');
  });
  if (requests.length) {
    const browser = el('div', 'cc-list');
    browser.append(
      line(note(tr('درخواست‌های اخیر API', 'Recent API loads')), el('bdi', '', num(requests.length))),
      line(
        note(tr('حجم بدنهٔ پاسخ‌ها', 'Encoded responses')),
        el('bdi', '', bytes(requests.reduce((sum, r) => sum + (r.encodedBodySize || 0), 0))),
      ),
      line(
        note(tr('میانگین زمان پاسخ', 'Mean duration')),
        el(
          'bdi',
          '',
          num(Math.round(requests.reduce((sum, r) => sum + r.duration, 0) / requests.length)) + ' ms',
        ),
      ),
    );
    root.append(el('h3', 'cc-section', tr('فقط این تب مرورگر', 'This tab only')), browser);
  }
  root.append(
    note(
      tr(
        'روزها بر اساس UTC و فرستندگان از روی پیام‌های نمایه‌شده محاسبه می‌شوند. دادهٔ تب فقط نمونه‌های اخیر مرورگر است. این اعداد هزینه، مصرف CPU یا ترافیک کل حساب کلادفلر نیستند.',
        'Days use UTC. Senders are counted from indexed messages. Tab data covers recent browser samples only. These are not Cloudflare billing, CPU or account-wide traffic metrics.',
      ),
    ),
    note(new Date(data.generated).toLocaleString(locale)),
  );
}
