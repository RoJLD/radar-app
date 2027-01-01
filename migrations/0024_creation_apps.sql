-- The apps whose journal may propose a publication (sources/app-creations.ts): one row per app the user allowed, none
-- at first; taking the permission back deletes it. What is proposed is never kept: it is read again in the journal.
CREATE TABLE creation_apps (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app        TEXT NOT NULL,
  allowed_at TEXT NOT NULL,
  PRIMARY KEY (user_id, app)
);
-- The proposals already answered, by their reference alone, so that none comes back.
CREATE TABLE creation_answers (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ref         TEXT NOT NULL,
  answer      TEXT NOT NULL CHECK (answer IN ('published', 'dismissed')),
  answered_at TEXT NOT NULL,
  PRIMARY KEY (user_id, ref)
);
