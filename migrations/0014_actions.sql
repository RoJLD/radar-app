-- What the user prepares from an item (core/actions.ts), and the projects of theirs it serves. An action keeps the
-- item's address: it outlives the item and the follow. Nothing here is ever sent by Radar.
CREATE TABLE projects (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  words      TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);
CREATE TABLE actions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    TEXT REFERENCES items(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('task', 'event', 'message')),
  title      TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  url        TEXT,
  day        TEXT,
  time       TEXT,
  created_at TEXT NOT NULL,
  done_at    TEXT
);
CREATE INDEX actions_user ON actions(user_id, done_at);
