/*! Chapar attachment storage · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
/**
 * Private, optional R2 tier. The SQLite copy stays authoritative until R2 confirms
 * its write; a failed request must never strand a message without bytes.
 * The server does not expose bucket names, keys or presigned URLs to the browser.
 */
export async function offload(
  storage: DurableObjectStorage,
  bucket: R2Bucket | undefined,
  message: string,
  bytes: Uint8Array,
) {
  if (!bucket || bytes.byteLength < 1024 * 1024) return;
  const key = 'chapar/v1/' + crypto.randomUUID();
  const { sql } = storage;
  // If the worker stops during a transfer, a later alarm can reap the orphan.
  sql.exec('INSERT INTO cp_objects VALUES (?,?,?)', message, key, Date.now() + 20 * 60_000);
  try {
    const saved = await bucket.put(key, bytes, {
      httpMetadata: { contentType: 'application/octet-stream' },
    });
    if (!saved || saved.size !== bytes.byteLength) return;
    storage.transactionSync(() => {
      if (!sql.exec('SELECT 1 FROM message_media WHERE message_id=?', message).toArray().length) return;
      const rows = sql
        .exec(
          'UPDATE cp_objects SET reap_at=NULL WHERE message_id=? AND object_key=? RETURNING message_id',
          message,
          key,
        )
        .toArray();
      if (rows.length) sql.exec('DELETE FROM media_chunks WHERE message_id=?', message);
    });
  } catch {
    // An unavailable bucket is not an upload failure. Preserve the private room copy.
    console.warn('Chapar storage: keeping local attachment copy.');
  }
}

export function nextStorageTask(sql: SqlStorage): number | null {
  const value = sql
    .exec('SELECT min(reap_at) AS due FROM cp_objects WHERE reap_at IS NOT NULL')
    .one().due;
  return value == null ? null : Number(value);
}

export async function collectObjects(sql: SqlStorage, bucket: R2Bucket | undefined) {
  if (!bucket) return;
  const now = Date.now();
  const garbage = sql
    .exec('SELECT object_key FROM cp_objects WHERE reap_at<=? ORDER BY reap_at LIMIT 100', now)
    .toArray();
  if (!garbage.length) return;
  const keys = garbage.map((row) => String(row.object_key));
  try {
    await bucket.delete(keys);
    sql.exec(
      'DELETE FROM cp_objects WHERE reap_at<=? AND object_key IN (SELECT value FROM json_each(?))',
      now,
      JSON.stringify(keys),
    );
  } catch {
    sql.exec('UPDATE cp_objects SET reap_at=? WHERE reap_at<=?', now + 15 * 60_000, now);
  }
}
