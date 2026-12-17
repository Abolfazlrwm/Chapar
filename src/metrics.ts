/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import type { Env } from './types.js';
import { jsonResponse, InputError } from './http.js';
import { allowRequest } from './limits.js';

// Only called after serviceAdmin(). No request-level log or per-user export.
export async function activityReport(env: Env, user: string, url: URL) {
  const days = Number(url.searchParams.get('days') || 7);
  if (days !== 7 && days !== 30) throw new InputError('بازهٔ گزارش معتبر نیست.');
  if (!(await allowRequest(env, 'chapar-metrics', user, 30, 60000)))
    throw new InputError('کمی بعد دوباره تلاش کنید.', 429);
  const day = 86400000;
  const now = Date.now(),
    first = Math.floor(now / day) - days + 1;
  const start = first * day;
  const statements = [
    env.DB.prepare(
      `SELECT
      (SELECT COUNT(*) FROM users) AS accounts,
      (SELECT COUNT(*) FROM service_user_state WHERE disabled_at IS NOT NULL) AS disabled,
      (SELECT COUNT(*) FROM user_sessions WHERE revoked_at IS NULL AND expires_at>?
        AND NOT EXISTS(SELECT 1 FROM service_user_state st WHERE st.user_id=user_sessions.user_id AND st.disabled_at IS NOT NULL)) AS sessions,
      (SELECT COUNT(DISTINCT sender_id) FROM messages WHERE created_at BETWEEN ? AND ?) AS writers,
      (SELECT COUNT(DISTINCT sender_id) FROM messages WHERE created_at BETWEEN ? AND ?) AS last24,
      (SELECT COUNT(*) FROM chats) AS chats,
      (SELECT COUNT(*) FROM broadcast_channels) AS channels,
      (SELECT COUNT(*) FROM abuse_reports WHERE status='open') AS reports`,
    ).bind(now, start, now, now - day, now),
    env.DB.prepare(
      `SELECT CAST(created_at/86400000 AS INTEGER) AS d,COUNT(*) AS sent,
      COUNT(DISTINCT sender_id) AS active, SUM(length(CAST(text AS BLOB))) AS textBytes
      FROM messages WHERE created_at BETWEEN ? AND ? GROUP BY d`,
    ).bind(start, now),
    env.DB.prepare(
      `SELECT CAST(created_at/86400000 AS INTEGER) AS d,COUNT(*) AS joined
      FROM users WHERE created_at BETWEEN ? AND ? GROUP BY d`,
    ).bind(start, now),
  ];
  const result = await env.DB.batch<Record<string, number>>(statements);
  const series = Array.from({ length: days }, (_, i) => {
    const d = first + i;
    const msg = result[1].results.find((r) => r.d === d);
    return {
      date: new Date(d * day).toISOString().slice(0, 10),
      sent: msg?.sent || 0,
      active: msg?.active || 0,
      joined: result[2].results.find((r) => r.d === d)?.joined || 0,
      textBytes: msg?.textBytes || 0,
    };
  });
  const size = result[0].meta.size_after;
  return jsonResponse({
    generated: now,
    days,
    timezone: 'UTC',
    counts: result[0].results[0],
    series,
    resources: {
      databaseBytes: Number.isSafeInteger(size) && size > 0 ? size : null,
      reportRowsRead: result.every((r) => Number.isFinite(r.meta.rows_read))
        ? result.reduce((sum, r) => sum + r.meta.rows_read, 0)
        : null,
      mediaStore: env.CHAPAR_MEDIA ? 'DO + R2' : 'DO',
      accountBilling: null,
    },
  });
}
