-- A photo among the user's own publications (core/creations.ts): a smaller copy is kept here, and the link may say where
-- the original is. `data` is the JPEG in base 64, since the store's values are texts and numbers (D1 as SQLite), within
-- D1's 2 MB a value. The table is laid again, since its check names the types; what was published stays as it is.
CREATE TABLE creations_new (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('app', 'code', 'artifact', 'note', 'photo')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  url        TEXT,
  theme      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT,
  deleted_at TEXT
);
INSERT INTO creations_new (id, user_id, type, title, body, url, theme, created_at, updated_at, deleted_at)
  SELECT id, user_id, type, title, body, url, theme, created_at, updated_at, deleted_at FROM creations ORDER BY rowid;
DROP TABLE creations;
ALTER TABLE creations_new RENAME TO creations;
CREATE INDEX creations_user ON creations(user_id, created_at);
CREATE TABLE creation_photos (
  creation_id TEXT PRIMARY KEY REFERENCES creations(id) ON DELETE CASCADE,
  data        TEXT NOT NULL,
  width       INTEGER NOT NULL,
  height      INTEGER NOT NULL
);
