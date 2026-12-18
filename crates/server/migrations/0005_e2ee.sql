-- Copyright (c) 2026 Abolfazlrwm
-- Chapar 2: end-to-end encrypted secret chats.

-- Secret chats are direct conversations whose messages the server cannot read.
ALTER TABLE conversations ADD COLUMN secret INTEGER NOT NULL DEFAULT 0;

-- Public keys of every device (one key pair per account and device). Keys are kept
-- after the session ends so older messages stay verifiable; only keys whose session
-- is still valid are used for new messages.
CREATE TABLE device_keys (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  session_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, public_key)
) WITHOUT ROWID;

CREATE INDEX device_keys_by_session ON device_keys(session_id);
