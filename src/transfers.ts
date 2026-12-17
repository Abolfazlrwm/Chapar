/*! Chapar · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
import { InputError } from './http.js';

// One request per existing media row. Staging ids never match a public message id.
export const PART_BYTES = 1024 * 1024;
// Chapar 1.15: a closed app may resume the next morning, so staged parts wait six hours
// after the last part. Each person may stage an album (up to ten files, 100 MiB).
const IDLE_MS = 6 * 60 * 60_000;
const ROOM_STAGING = 192 * PART_BYTES;
const PERSON_STAGING = 100 * PART_BYTES;
const PERSON_UPLOADS = 12;
const ROOM_UPLOADS = 32;
export function nextTransferExpiry(sql: SqlStorage) {
  const first = sql.exec('SELECT expires FROM cp_uploads ORDER BY expires LIMIT 1').toArray()[0];
  return first ? Number(first.expires) : null;
}

export function discardTransfer(sql: SqlStorage, key: string) {
  sql.exec('DELETE FROM media_chunks WHERE message_id=?', key);
  sql.exec('DELETE FROM cp_uploads WHERE staging=?', key);
}

export function expireTransfers(storage: DurableObjectStorage, now = Date.now()) {
  storage.transactionSync(() => {
    const expired = storage.sql.exec('SELECT staging FROM cp_uploads WHERE expires<=?', now).toArray();
    for (const row of expired) discardTransfer(storage.sql, String(row.staging));
  });
}

export function progress(sql: SqlStorage, user: string, client: string) {
  return sql.exec('SELECT * FROM cp_uploads WHERE owner=? AND client=?', user, client).toArray()[0];
}

// Validate everything before inserting. The caller commits each non-final part, or
// the final part + visible message + deduplication key, inside a single transaction.
export function stagePart(sql: SqlStorage, p: URLSearchParams, bytes: ArrayBuffer, roomLimit: number) {
  const owner = p.get('userId')!,
    client = p.get('clientMsgId')!;
  const total = Number(p.get('size')),
    offset = Number(p.get('offset'));
  // An album item belongs to its album; the commit checks this before any message exists.
  const album = p.get('album') || '';
  const signature = JSON.stringify(
    ['kind', 'mime', 'text', 'durationMs', 'replyToId', ...(album ? ['album'] : [])].map((k) => p.get(k)),
  );
  const row = progress(sql, owner, client);
  const expires = Date.now() + IDLE_MS;
  if (
    !Number.isSafeInteger(total) ||
    total < 1 ||
    (total <= PART_BYTES && !album) ||
    total > 32 * PART_BYTES ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset >= total ||
    offset % PART_BYTES ||
    bytes.byteLength !== Math.min(PART_BYTES, total - offset)
  ) {
    throw new InputError('بخش فایل معتبر نیست.');
  }
  if (row && (row.total !== total || row.signature !== signature)) {
    throw new InputError('مشخصات فایل تغییر کرده است.', 409);
  }
  const acknowledged = Number(row?.acknowledged || 0);
  if (offset !== acknowledged) return { offset: acknowledged, expires: Number(row?.expires || 0) };
  const staging = row ? String(row.staging) : 'stage:' + crypto.randomUUID();
  if (!row) {
    const usage = sql
      .exec(
        `SELECT count(*) AS n, COALESCE(sum(total),0) AS used, COALESCE(sum(owner=?),0) AS mine,
          COALESCE(sum(CASE WHEN owner=? THEN total ELSE 0 END),0) AS mineBytes FROM cp_uploads`,
        owner,
        owner,
      )
      .one();
    if (
      Number(usage.n) >= ROOM_UPLOADS ||
      Number(usage.mine) >= PERSON_UPLOADS ||
      Number(usage.mineBytes) + total > PERSON_STAGING ||
      Number(usage.used) + total > ROOM_STAGING
    ) {
      throw new InputError('فضای موقت پر است. یکی از انتقال‌ها را تمام یا لغو کنید.', 429);
    }
    const used = Number(sql.exec('SELECT COALESCE(SUM(size),0) AS n FROM message_media').one().n);
    if (used + total > roomLimit)
      throw new InputError('فضای فایل‌های این گفتگو پر است؛ فایل‌های قدیمی را حذف کنید.', 413);
    sql.exec(
      'INSERT INTO cp_uploads VALUES(?,?,?,?,?,?,?)',
      owner,
      client,
      staging,
      signature,
      total,
      0,
      expires,
    );
  }
  sql.exec('INSERT INTO media_chunks VALUES(?,?,?)', staging, offset / PART_BYTES, bytes);
  const next = offset + bytes.byteLength;
  sql.exec('UPDATE cp_uploads SET acknowledged=?, expires=? WHERE staging=?', next, expires, staging);
  return { offset: next, expires };
}

export function promoteParts(sql: SqlStorage, id: string, p: URLSearchParams, roomLimit: number) {
  const owner = p.get('userId')!,
    client = p.get('clientMsgId')!;
  const row = progress(sql, owner, client);
  const total = Number(p.get('size'));
  if (!row || row.acknowledged !== total) throw new InputError('بخش فایل معتبر نیست.', 409);
  const used = Number(sql.exec('SELECT COALESCE(SUM(size),0) AS n FROM message_media').one().n);
  if (used + total > roomLimit)
    throw new InputError('فضای فایل‌های این گفتگو پر است؛ فایل‌های قدیمی را حذف کنید.', 413);
  sql.exec(
    'INSERT INTO message_media VALUES(?,?,?,?,?)',
    id,
    p.get('kind'),
    p.get('mime'),
    total,
    Number(p.get('durationMs')),
  );
  sql.exec('UPDATE media_chunks SET message_id=? WHERE message_id=?', id, row.staging);
  sql.exec('DELETE FROM cp_uploads WHERE staging=?', row.staging);
}

/** The staged row and its decoded signature fields, or null. */
export function stagedItem(sql: SqlStorage, owner: string, client: string) {
  const row = progress(sql, owner, client);
  if (!row) return null;
  let fields: (string | null)[] = [];
  try {
    fields = JSON.parse(String(row.signature));
  } catch {
    return null;
  }
  const [kind, mime, text, durationMs, , album] = fields;
  return {
    staging: String(row.staging),
    total: Number(row.total),
    complete: Number(row.acknowledged) === Number(row.total),
    kind: String(kind || ''),
    mime: String(mime || ''),
    text: String(text || ''),
    durationMs: Number(durationMs) || 0,
    album: String(album || ''),
  };
}
