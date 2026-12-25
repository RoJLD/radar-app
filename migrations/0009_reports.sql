-- The reports of a follow (core/report.ts): how it wants them, as JSON (null: none), and each one kept as it was
-- built, so an item seen or a source removed later changes nothing of it. `final` is 0 for the running period's.
ALTER TABLE follows ADD COLUMN report TEXT;
CREATE TABLE reports (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  follow_id    TEXT NOT NULL REFERENCES follows(id) ON DELETE CASCADE,
  period_start TEXT NOT NULL,
  period_end   TEXT NOT NULL,
  every        TEXT NOT NULL CHECK (every IN ('weekly', 'monthly')),
  final        INTEGER NOT NULL CHECK (final IN (0, 1)),
  content      TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  UNIQUE (follow_id, every, period_start)
);
CREATE INDEX reports_user ON reports(user_id, period_start);

-- What the source says of an item, for the reports; a source's own name and its newest entry, to tell the silent ones.
ALTER TABLE items ADD COLUMN summary TEXT NOT NULL DEFAULT '';
ALTER TABLE follow_sources ADD COLUMN name TEXT;
ALTER TABLE follow_sources ADD COLUMN last_entry_at TEXT;
-- The sources already read are read whole once more, to learn both.
UPDATE follow_sources SET cursor = NULL;
