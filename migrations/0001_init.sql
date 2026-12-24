-- Radar's store, schema v1 (ADR « Radar's architecture »: one set of migrations for SQLite on Node and D1 on
-- Cloudflare Workers). Every row belongs to a user; deleting a user deletes all of theirs (erasure).

CREATE TABLE users (
  id           TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE follows (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  category       TEXT NOT NULL CHECK (category IN ('oeuvre', 'personne', 'lieu', 'theme')),
  kind           TEXT,
  progress_done  INTEGER,
  progress_total INTEGER,
  progress_unit  TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX follows_user ON follows(user_id, created_at);

-- Where a follow is watched: one row per source (AniList id, a channel's feed, a venue's page, an RSS URL).
CREATE TABLE follow_sources (
  id              TEXT PRIMARY KEY,
  follow_id       TEXT NOT NULL REFERENCES follows(id) ON DELETE CASCADE,
  source          TEXT NOT NULL,
  ref             TEXT NOT NULL,
  settings        TEXT NOT NULL DEFAULT '{}',
  cursor          TEXT,
  last_checked_at TEXT,
  next_due_at     TEXT,
  UNIQUE (follow_id, source, ref)
);
CREATE INDEX follow_sources_due ON follow_sources(next_due_at);

-- What is new. The unique key is the deduplication: one external entry per follow and source, ever.
CREATE TABLE items (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  follow_id    TEXT NOT NULL REFERENCES follows(id) ON DELETE CASCADE,
  source       TEXT NOT NULL,
  external_id  TEXT NOT NULL,
  content_hash TEXT,
  title        TEXT NOT NULL,
  detail       TEXT NOT NULL DEFAULT '',
  url          TEXT,
  published_at TEXT,
  priority     TEXT NOT NULL CHECK (priority IN ('now', 'week', 'later')),
  seen         INTEGER NOT NULL DEFAULT 0 CHECK (seen IN (0, 1)),
  created_at   TEXT NOT NULL,
  UNIQUE (follow_id, source, external_id)
);
CREATE INDEX items_user_feed ON items(user_id, seen, priority, created_at);

CREATE TABLE digests (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_start TEXT NOT NULL,
  period_end   TEXT NOT NULL,
  counts       TEXT NOT NULL,
  item_ids     TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  UNIQUE (user_id, period_start)
);

CREATE TABLE settings (
  user_id          TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  filter           TEXT NOT NULL DEFAULT 'all' CHECK (filter IN ('all', 'oeuvre', 'personne', 'lieu', 'theme')),
  reward           INTEGER NOT NULL DEFAULT 0 CHECK (reward IN (0, 1)),
  digest_frequency TEXT NOT NULL DEFAULT 'weekly'
);
