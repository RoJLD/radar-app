-- The people and themes a project follows (each new item of theirs touches it), and the ideas an AI proposes for it
-- once a week, which the user takes or refuses (core/ideas.ts). An idea keeps its article's title and address: it
-- outlives the item. `ideas` is off until the user asks; `about` says what the project is, for the AI.
ALTER TABLE projects ADD COLUMN about TEXT NOT NULL DEFAULT '';
ALTER TABLE projects ADD COLUMN ideas INTEGER NOT NULL DEFAULT 0;
-- When the AI is asked next; null: at the next turn.
ALTER TABLE projects ADD COLUMN ideas_due TEXT;
CREATE TABLE project_follows (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  follow_id  TEXT NOT NULL REFERENCES follows(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, follow_id)
);
CREATE INDEX project_follows_follow ON project_follows(follow_id);
CREATE TABLE ideas (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_id     TEXT REFERENCES items(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  test        TEXT NOT NULL DEFAULT '',
  article     TEXT NOT NULL,
  url         TEXT,
  created_at  TEXT NOT NULL,
  answer      TEXT CHECK (answer IN ('taken', 'refused')),
  answered_at TEXT
);
CREATE INDEX ideas_user ON ideas(user_id, answer);
