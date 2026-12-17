// Reproduce the list rows-read measurements locally. No cloud resources required.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { build } from 'esbuild';

const compiled = await build({
  entryPoints: ['src/chat-list.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const module = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64')
);
const { HEAD_SQL, LIST_SQL } = module;
const schema = (await readFile('schema.sql', 'utf8'))
  .replace(/^--.*$/gm, '')
  .split(';')
  .map((s) => s.trim())
  .filter(Boolean);

async function scenario(label, chatCount, messagesPerChat, unreadPerChat, bigUnreadChat = 0) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      compatibilityDate: '2026-01-01',
      d1Databases: { DB: 'rows-' + label },
    }),
  );
  try {
    const db = await mf.getD1Database('DB');
    for (const sql of schema) await db.prepare(sql).run();
    const now = Date.now();
    await db.batch([
      db.prepare("INSERT INTO users VALUES ('me','me','x','x','Me',?)").bind(now),
      db.prepare("INSERT INTO users VALUES ('peer','peer','x','x','Peer',?)").bind(now),
    ]);
    for (let c = 0; c < chatCount; c++) {
      const chat = 'chat-' + c;
      const total = messagesPerChat + (c === 0 ? bigUnreadChat : 0);
      const unread = unreadPerChat + (c === 0 ? bigUnreadChat : 0);
      const statements = [
        db
          .prepare("INSERT INTO chats VALUES (?,'group',?,?,?)")
          .bind(chat, 'Group ' + c, now - 9e7, now - c * 1000),
        db
          .prepare('INSERT INTO chat_members(chat_id,user_id,joined_at) VALUES (?,?,?),(?,?,?)')
          .bind(chat, 'me', now - 9e7, chat, 'peer', now - 9e7),
      ];
      statements.push(
        db
          .prepare(
            "WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n < ?) INSERT INTO messages SELECT ? || '-m' || n, ?, 'peer', 'message ' || n, ? - (? - n) * 1000 FROM seq",
          )
          .bind(total - 1, chat, chat, now, total),
      );
      const readIndex = total - unread - 1;
      if (readIndex >= 0) {
        statements.push(
          db
            .prepare("INSERT INTO chat_receipts(chat_id,user_id,read_at,read_id) VALUES (?, 'me', ?, ?)")
            .bind(chat, now - (total - readIndex) * 1000, chat + '-m' + readIndex),
        );
      }
      for (let i = 0; i < statements.length; i += 400) await db.batch(statements.slice(i, i + 400));
    }
    const snapshot = await db.prepare(LIST_SQL).bind('me').all();
    const validator = await db.prepare(HEAD_SQL).bind('me').all();
    assert.equal(snapshot.results.length, chatCount);
    assert.equal(validator.results.length, chatCount);
    const first = snapshot.results[0];
    assert.equal(first.unreadCount, Math.min(100, unreadPerChat + bigUnreadChat));
    assert.equal(
      first.firstUnreadId,
      first.unreadCount ? 'chat-0-m' + (messagesPerChat - unreadPerChat) : null,
    );
    assert(validator.meta.rows_read < snapshot.meta.rows_read);
    assert(validator.meta.rows_read < 300, 'unchanged list exceeded its cost budget');
    if (bigUnreadChat) assert(snapshot.meta.rows_read < 850, 'the unread count scanned the backlog');
    console.log(
      JSON.stringify({
        label,
        chats: snapshot.results.length,
        fullRows: snapshot.meta.rows_read,
        unchangedRows: validator.meta.rows_read,
        unreadFirst: first.unreadCount,
      }),
    );
  } finally {
    await mf.dispose();
  }
}

await scenario('all-read-30x50', 30, 50, 0);
await scenario('30-chats-each-20-unread', 30, 50, 20);
await scenario('one-group-2000-unread', 30, 50, 0, 2000);
await scenario('one-group-10000-unread', 30, 50, 0, 10000);
