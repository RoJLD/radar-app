-- What Radar proposes to follow, each with its reasons (core/suggest.ts): a work close to one followed, or a podcast
-- for a theme. A dismissed one stays, so it never comes back. Off until the user asks: the search leaves the PC.
CREATE TABLE suggestions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('work', 'feed')),
  source     TEXT NOT NULL,
  ref        TEXT NOT NULL,
  title      TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  url        TEXT,
  reasons    TEXT NOT NULL,
  state      TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'added', 'dismissed')),
  created_at TEXT NOT NULL,
  UNIQUE (user_id, source, ref)
);
ALTER TABLE settings ADD COLUMN discover INTEGER NOT NULL DEFAULT 0 CHECK (discover IN (0, 1));
-- When the follow was last used to look for something close to it.
ALTER TABLE follows ADD COLUMN looked_at TEXT;
