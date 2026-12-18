-- Copyright (c) 2026 Abolfazlrwm
-- Chapar 2: uploaded media and per-conversation access.

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('photo', 'video', 'audio', 'voice', 'file')),
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunk_size INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('uploading', 'ready')),
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  thumbnail TEXT,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE INDEX media_by_owner ON media(owner_id, status, created_at);

-- A file becomes readable by every member of a conversation it was sent to.
CREATE TABLE media_links (
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  PRIMARY KEY (media_id, conversation_id)
) WITHOUT ROWID;

CREATE INDEX media_links_by_conversation ON media_links(conversation_id);

ALTER TABLE conversations ADD COLUMN last_attachment_kind TEXT;
ALTER TABLE conversations ADD COLUMN last_attachment_count INTEGER NOT NULL DEFAULT 0;
