-- Chapar: a rebuildable substring index, plus a stable seek order for message pages.
CREATE INDEX IF NOT EXISTS idx_messages_cursor ON messages(chat_id, created_at DESC, id DESC);
DROP INDEX IF EXISTS idx_messages_chat_time;
CREATE VIRTUAL TABLE IF NOT EXISTS chapar_fts USING fts5(normalized, message_id UNINDEXED, tokenize='trigram');
INSERT OR REPLACE INTO chapar_fts(rowid, normalized, message_id)
  SELECT rowid, normalized, message_id FROM message_search;
