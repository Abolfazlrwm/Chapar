-- Copyright (c) 2026 Abolfazlrwm
-- Chapar 2: channels, bots and stories.

ALTER TABLE conversations ADD COLUMN broadcast INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN public_handle TEXT;
ALTER TABLE conversations ADD COLUMN description TEXT;
CREATE UNIQUE INDEX conversations_by_handle ON conversations(public_handle) WHERE public_handle IS NOT NULL;

ALTER TABLE accounts ADD COLUMN bot_owner_id TEXT;
CREATE INDEX accounts_by_bot_owner ON accounts(bot_owner_id) WHERE bot_owner_id IS NOT NULL;

CREATE TABLE stories (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  caption TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX stories_by_account ON stories(account_id, expires_at);

CREATE TABLE story_views (
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  viewer_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  viewed_at INTEGER NOT NULL,
  PRIMARY KEY (story_id, viewer_id)
) WITHOUT ROWID;

-- People connected by a direct conversation (and each person to themself);
-- the audience of stories.
CREATE VIEW contacts AS
  SELECT mine.account_id AS viewer, other.account_id AS account_id
  FROM memberships mine
  JOIN conversations c ON c.id = mine.conversation_id AND c.kind = 'direct'
  JOIN memberships other ON other.conversation_id = c.id;
