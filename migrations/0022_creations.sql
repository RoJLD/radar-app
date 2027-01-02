-- What the user makes or thinks, written by them (core/creations.ts): their own channel, apart from the watch and its
-- reports. Private: nothing here is ever shared. One taken back leaves its id and its date, its content erased.
CREATE TABLE creations (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('app', 'code', 'artifact', 'note')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  url        TEXT,
  theme      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT,
  deleted_at TEXT
);
CREATE INDEX creations_user ON creations(user_id, created_at);
-- An address may open that channel too, for the user's own tools. The table is laid again, since its check names what
-- an address opens; every address given before stays valid.
CREATE TABLE accesses_new (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  recipe       TEXT,
  channel_id   TEXT REFERENCES channels(id) ON DELETE CASCADE,
  project_id   TEXT REFERENCES projects(id) ON DELETE CASCADE,
  creations    INTEGER NOT NULL DEFAULT 0 CHECK (creations IN (0, 1)),
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  CHECK ((recipe IS NOT NULL) + (channel_id IS NOT NULL) + (project_id IS NOT NULL) + creations = 1)
);
INSERT INTO accesses_new (id, user_id, name, recipe, channel_id, project_id, token_hash, created_at, last_used_at)
  SELECT id, user_id, name, recipe, channel_id, project_id, token_hash, created_at, last_used_at FROM accesses ORDER BY rowid;
DROP TABLE accesses;
ALTER TABLE accesses_new RENAME TO accesses;
CREATE INDEX accesses_user ON accesses(user_id);
