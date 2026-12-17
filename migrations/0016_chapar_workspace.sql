
-- Additional indexes for bounded, on-demand reports. No counter writes per API request.
CREATE INDEX IF NOT EXISTS idx_chapar_activity ON messages(created_at,sender_id);
CREATE INDEX IF NOT EXISTS idx_chapar_signups ON users(created_at);

-- Chapar cards are durable. Stories and their audience expire together.
CREATE TABLE IF NOT EXISTS chapar_cards (
  owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL, link TEXT NOT NULL, color TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '[]', updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chapar_stories (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caption TEXT NOT NULL, picture TEXT NOT NULL, color TEXT NOT NULL,
  created INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapar_expiry ON chapar_stories(expires);
CREATE INDEX IF NOT EXISTS idx_chapar_stories_owner ON chapar_stories(owner,created DESC);
CREATE TABLE IF NOT EXISTS chapar_story_readers (
  story TEXT NOT NULL REFERENCES chapar_stories(id) ON DELETE CASCADE,
  reader TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seen INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(story,reader)
);
CREATE INDEX IF NOT EXISTS idx_chapar_readers ON chapar_story_readers(reader,story);

-- Declarative, user-owned bots. Invocation inputs and responses are not persisted.
CREATE TABLE IF NOT EXISTS chapar_bots (
  handle TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT NOT NULL, visibility TEXT NOT NULL,
  commands TEXT NOT NULL, revision INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapar_bot_owner ON chapar_bots(owner,updated DESC);
