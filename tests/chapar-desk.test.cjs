const { test } = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../public/desk-core.js');
const base = { id: 'hello', chatId: 'team', due: 112, created: 52 };
const chat = { id: 'team' };

test('follow-up stores IDs and dates, not the original, a media URL or user details', () => {
  const mark = { ...base, text: 'do not retain', senderName: 'sample', media: { url: 'local' } };
  assert.deepEqual(rules.upsertTask([], mark, 112, 52), [base]);
  assert.deepEqual(rules.cleanDesk({ tasks: [mark, mark] }).tasks, [base]);
});
test('follow-ups exclude unavailable, pending, temporary and secure messages', () => {
  assert.equal(rules.followsAllowed(base, chat), true);
  for (const change of [
    { pending: true },
    { deletedAt: 1 },
    { expiresAt: 2049 },
    { chatId: 'elsewhere' },
    { id: '' },
  ]) {
    assert.equal(rules.followsAllowed({ ...base, ...change }, chat), false);
  }
  for (const flag of ['secure', 'blocked', 'request'])
    assert.equal(rules.followsAllowed(base, { ...chat, [flag]: true }), false);
});
test('rescheduling retains creation time and does not duplicate rows at capacity', () => {
  const list = Array.from({ length: rules.MAX_FOLLOWS }, (_, i) => ({ ...base, id: 'm-' + i }));
  const rescheduled = rules.upsertTask(list, list[7], 860, 647);
  assert.equal(rescheduled.length, 100);
  assert.deepEqual(rescheduled[0], { ...base, id: 'm-7', due: 860 });
  assert.equal(rules.upsertTask(list, base, 400, 12), null);
  assert.equal(rules.upsertTask([], base, NaN, 12), null);
});
test('tasks are ordered by due date with unavailable and untimed tasks last', () => {
  const tasks = [
    base,
    { ...base, id: 'none', due: 0 },
    { ...base, id: 'old', due: 89, chatId: 'missing' },
    { ...base, id: 'new', due: 101 },
  ];
  const list = rules.dueFirst(tasks, [chat], 105);
  assert.deepEqual(
    list.map((item) => item.task.id),
    ['new', 'hello', 'none', 'old'],
  );
  assert.equal(list[0].due, true);
  assert.equal(list[1].due, false);
  assert.equal(list.at(-1).chat, null);
  assert.equal(rules.dueFirst([base], [{ ...chat, secure: true }], 120)[0].chat, null);
});
test('tomorrow morning follows local dates over year and month boundaries', () => {
  const d = new Date(rules.nextMorning(new Date(2026, 11, 31, 23, 59)));
  assert.equal(d.getTime(), new Date(2027, 0, 1, 9).getTime());
});
test('bad local records and blank or duplicate canned replies cannot pollute the workspace', () => {
  const rows = [
    { title: ' x ', body: ' first ' },
    { title: 'x', body: 'second' },
    { title: ' ', body: 'a' },
    null,
  ];
  assert.deepEqual(
    rules.cleanDesk({ tasks: [false, null, {}, { ...base, due: 'not a date' }], replies: rows }),
    { tasks: [], replies: [{ title: 'x', body: 'first' }] },
  );
  assert.deepEqual(rules.cleanDesk(undefined), { tasks: [], replies: [] });
});
test('Persian mentions and slash replies preserve surrounding prose and caret position', () => {
  const text = 'سلام @سا الان';
  const match = rules.suggestionToken(text, 8, 8);
  assert.equal(match.query, 'سا');
  assert.deepEqual(rules.insertSuggestion(text, match, '@sara'), {
    value: 'سلام @sara الان',
    caret: 10,
  });
  const answer = 'متن\n/رسید';
  const option = rules.suggestionToken(answer, answer.length, answer.length);
  assert.equal(option.kind, 'reply');
  assert.equal(rules.insertSuggestion(answer, option, 'ممنون').value, 'متن\nممنون');
});
test('the default composer leaves URLs, email, selections and mid-line slash text alone', () => {
  for (const text of [
    'https://example.org',
    'hello@example',
    'بعد / ساعت',
    'نام/رسید',
    'two @foo.bar x',
  ]) {
    assert.equal(rules.suggestionToken(text, text.length, text.length), null);
  }
  assert.equal(rules.suggestionToken('/abc', 2, 3), null);
});
test('a resized sidebar leaves at least 456 pixels for the desktop reader', () => {
  for (const viewport of [769, 810, 980, 1360, 2000]) {
    for (const target of [undefined, NaN, 150, 364, 900]) {
      const { width } = rules.suggestedWidth(target, viewport);
      assert(width >= 304 && width <= 510 && viewport - width >= 456);
    }
  }
});
