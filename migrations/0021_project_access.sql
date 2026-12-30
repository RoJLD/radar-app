-- An address may open one project too: what the people, the themes and the words of it brought (core/actions.ts). The
-- table is laid again, since its check names what an address opens; every address given before stays valid.
CREATE TABLE accesses_new (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  recipe       TEXT,
  channel_id   TEXT REFERENCES channels(id) ON DELETE CASCADE,
  project_id   TEXT REFERENCES projects(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  CHECK ((recipe IS NOT NULL) + (channel_id IS NOT NULL) + (project_id IS NOT NULL) = 1)
);
INSERT INTO accesses_new (id, user_id, name, recipe, channel_id, token_hash, created_at, last_used_at)
  SELECT id, user_id, name, recipe, channel_id, token_hash, created_at, last_used_at FROM accesses ORDER BY rowid;
DROP TABLE accesses;
ALTER TABLE accesses_new RENAME TO accesses;
CREATE INDEX accesses_user ON accesses(user_id);
