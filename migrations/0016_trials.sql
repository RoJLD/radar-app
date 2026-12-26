-- What a report proposes to try, when the user takes it (core/trials.ts): asked again on its day, then answered. It
-- keeps its article's title and address: it outlives the report.
CREATE TABLE trials (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id   TEXT REFERENCES reports(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  article     TEXT NOT NULL,
  url         TEXT,
  ask_on      TEXT NOT NULL,
  asked_at    TEXT,
  outcome     TEXT CHECK (outcome IN ('worked', 'partly', 'failed')),
  lesson      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  answered_at TEXT
);
CREATE INDEX trials_user ON trials(user_id, answered_at);
