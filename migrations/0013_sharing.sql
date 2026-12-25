-- What leaves Radar for its readers elsewhere (core/publication.ts). A theme's channel publishes its finished reports,
-- each one private until the user shares it.
CREATE TABLE channels (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  follow_id  TEXT NOT NULL UNIQUE REFERENCES follows(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE TABLE publications (
  id         TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  report_id  TEXT NOT NULL UNIQUE REFERENCES reports(id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'link')),
  shared_at  TEXT
);
-- The addresses that read a recipe's feed or a channel, one per tool or group. Only the token's hash is kept: the
-- address is shown once. Deleting the row cuts it.
CREATE TABLE accesses (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  recipe       TEXT,
  channel_id   TEXT REFERENCES channels(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  CHECK ((recipe IS NULL) <> (channel_id IS NULL))
);
CREATE INDEX accesses_user ON accesses(user_id);
