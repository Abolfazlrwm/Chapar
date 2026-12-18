-- Copyright (c) 2026 Abolfazlrwm
-- Chapar 2: Web Push subscriptions, conversation mute and notification privacy.

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX push_subscriptions_by_account ON push_subscriptions(account_id);
CREATE INDEX push_subscriptions_by_session ON push_subscriptions(session_id);

ALTER TABLE memberships ADD COLUMN muted_until INTEGER;
ALTER TABLE accounts ADD COLUMN push_previews INTEGER NOT NULL DEFAULT 1;
