-- Radar opened to its owner's other devices (@hub/web-kit/opening): who can reach it, the keys that let a device in, and
-- the sessions of those devices. No row in `opening`: this computer alone, with no sign-in, as before.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE IF NOT EXISTS opening (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  level TEXT NOT NULL CHECK (level IN ('me', 'private', 'internet')),
  origin TEXT,
  changed_at TEXT NOT NULL,
  CHECK (level = 'me' OR origin IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS door_keys (
  key_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS door_keys_user ON door_keys (user_id);
