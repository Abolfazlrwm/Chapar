/*! Chapar media delivery · Abolfazlrwm · PolyForm Noncommercial 1.0.0; see LICENSE and NOTICE. */
export type Segment = { first: number; last: number };

/** Resolve one inclusive HTTP byte range. Refuse unsatisfiable or multi-part ranges. */
export function parseRange(header: string | null, size: number): Segment | null {
  if (!Number.isSafeInteger(size) || size < 1) return null;
  if (header === null) return { first: 0, last: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const count = Number(match[2]);
    return Number.isSafeInteger(count) && count > 0
      ? { first: Math.max(0, size - count), last: size - 1 }
      : null;
  }
  const first = Number(match[1]);
  const last = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first >= size || first > last)
    return null;
  return { first, last: Math.min(size - 1, last) };
}

export async function serveMedia(
  sql: SqlStorage,
  id: string,
  request: Request,
  chunkSize: number,
  bucket?: R2Bucket,
) {
  const meta = sql.exec('SELECT mime,size FROM message_media WHERE message_id=?', id).toArray()[0];
  if (!meta) return new Response(null, { status: 404 });
  const size = Number(meta.size);
  const range = request.method === 'HEAD' ? null : request.headers.get('Range');
  const part = parseRange(range, size);
  const headers = new Headers({ 'Accept-Ranges': 'bytes', 'Content-Type': String(meta.mime) });
  if (!part) {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { first, last } = part;
  headers.set('Content-Length', String(last - first + 1));
  if (request.method === 'HEAD') return new Response(null, { headers });
  if (range !== null) headers.set('Content-Range', `bytes ${first}-${last}/${size}`);
  const object = sql
    .exec('SELECT object_key FROM cp_objects WHERE message_id=? AND reap_at IS NULL', id)
    .toArray()[0];
  if (object) {
    if (!bucket) return new Response(null, { status: 503 });
    const stored = await bucket.get(String(object.object_key), {
      range: { offset: first, length: last - first + 1 },
    });
    if (!stored || stored.size !== size) return new Response(null, { status: 503 });
    return new Response(stored.body, { headers, status: range === null ? 200 : 206 });
  }
  const bytes = new Uint8Array(last - first + 1);
  const chunks = sql.exec(
    'SELECT seq,data FROM media_chunks WHERE message_id=? AND seq BETWEEN ? AND ? ORDER BY seq',
    id,
    Math.floor(first / chunkSize),
    Math.floor(last / chunkSize),
  );
  let offset = 0;
  for (const row of chunks) {
    const start = Number(row.seq) * chunkSize;
    const slice = new Uint8Array(row.data as ArrayBuffer).subarray(
      Math.max(0, first - start),
      last - start + 1,
    );
    bytes.set(slice, offset);
    offset += slice.length;
  }
  if (offset !== bytes.length) return new Response(null, { status: 503 });
  return new Response(bytes, { headers, status: range === null ? 200 : 206 });
}
