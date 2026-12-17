/*! Chapar Desk · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
// Pure local rules: no DOM, server requests or message text in a follow-up record.
export const MAX_FOLLOWS = 100;
export const MAX_REPLIES = 24;
const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,150}$/.test(value);
const timestamp = (value) => Number.isSafeInteger(value) && value >= 0 && value < 8640000000000000;
export function followsAllowed(message, chat) {
  return Boolean(
    chat &&
      !chat.secure &&
      !chat.blocked &&
      !chat.request &&
      message &&
      message.chatId === chat.id &&
      validId(message.id) &&
      validId(chat.id) &&
      !message.pending &&
      !message.deletedAt &&
      !message.expiresAt,
  );
}
export function sameTarget(a, b) {
  return a.chatId === b.chatId && a.id === b.id;
}
export function cleanDesk(raw) {
  const result = { tasks: [], replies: [] };
  if (Array.isArray(raw?.tasks)) {
    for (const record of raw.tasks) {
      if (result.tasks.length === MAX_FOLLOWS) break;
      if (
        !validId(record?.id) ||
        !validId(record.chatId) ||
        !timestamp(record.due) ||
        !timestamp(record.created) ||
        result.tasks.some((item) => sameTarget(record, item))
      )
        continue;
      const { id, chatId, due, created } = record;
      result.tasks.push({ id, chatId, due, created });
    }
  }
  if (Array.isArray(raw?.replies)) {
    for (const record of raw.replies) {
      if (result.replies.length === MAX_REPLIES) break;
      if (typeof record?.title !== 'string' || typeof record.body !== 'string') continue;
      const title = record.title.trim().slice(0, 36);
      const body = record.body.trim().slice(0, 700);
      if (title && body && !result.replies.some((row) => row.title === title)) {
        result.replies.push({ title, body });
      }
    }
  }
  return result;
}
export function upsertTask(list, source, due, now) {
  if (!timestamp(due) || !timestamp(now) || !validId(source?.id) || !validId(source?.chatId))
    return null;
  const old = list.find((task) => sameTarget(task, source));
  if (!old && list.length >= MAX_FOLLOWS) return null;
  const record = { id: source.id, chatId: source.chatId, due, created: old?.created ?? now };
  return [record, ...list.filter((task) => task !== old)];
}
export function dueFirst(tasks, chats, now) {
  const allowed = new Map(
    chats
      .filter((chat) => !chat.blocked && !chat.request && !chat.secure)
      .map((chat) => [chat.id, chat]),
  );
  const marks = tasks.map((task) => ({
    task,
    chat: allowed.get(task.chatId) || null,
    due: task.due > 0 && task.due <= now,
  }));
  return marks.sort(
    (a, b) =>
      Number(!a.chat) - Number(!b.chat) ||
      (a.task.due || Infinity) - (b.task.due || Infinity) ||
      b.task.created - a.task.created,
  );
}
export function suggestedWidth(value, viewport) {
  const max = Math.min(510, Math.max(304, viewport - 456));
  const width = Number.isFinite(value) && value > 0 ? Math.round(value) : 364;
  return { width: Math.max(304, Math.min(max, width)), min: 304, max };
}
// Preserve local wall time across DST changes. Do not use a fixed number of milliseconds for tomorrow.
export function nextMorning(value) {
  const tomorrow = new Date(value);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return tomorrow.getTime();
}
export function suggestionToken(text, start, end) {
  if (!Number.isInteger(start) || start !== end || start > text.length || start <= 0) return null;
  const head = text.slice(0, start);
  const token = head.match(/(?:^|\s)([@/])([^\s@/]{0,36})$/u);
  if (!token) return null;
  if (token[1] === '/' && !/(?:^|\n)[ \t]*\/[^/\s]*$/u.test(head)) return null;
  return {
    kind: token[1] === '/' ? 'reply' : 'mention',
    query: token[2],
    start: start - token[2].length - 1,
    end,
  };
}
export function insertSuggestion(text, token, value) {
  const suffix = text.slice(token.end);
  const gap = token.kind === 'mention' && !/^\s/u.test(suffix) ? ' ' : '';
  const head = text.slice(0, token.start) + value + gap;
  return { value: head + suffix, caret: head.length };
}
