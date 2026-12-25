-- The trace of sign-ins and refusals (@hub/web-kit/accounts, trace: true). Kept 90 days; the refusals, which anybody can
-- cause, the last 500 at most. An account's erasure takes its events.
CREATE TABLE IF NOT EXISTS auth_events (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  device TEXT,
  session TEXT
);
CREATE INDEX IF NOT EXISTS auth_events_user ON auth_events (user_id, id);
