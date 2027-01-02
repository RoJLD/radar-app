-- The kit's protections of the sign-in (@hub/web-kit 0.83.0), its own tables taken as they are. Nothing that exists changes.

-- The care of the sessions (@hub/web-kit/accounts, care): when each was last used and its person last checked by their
-- passkey, and the devices an account came from, by the hash of a cookie, so that a new one is told.
CREATE TABLE IF NOT EXISTS auth_session_care (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  seen_at TEXT NOT NULL,
  checked_at TEXT
);

CREATE TABLE IF NOT EXISTS auth_devices (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  device_hash TEXT NOT NULL,
  since TEXT NOT NULL,
  PRIMARY KEY (user_id, device_hash)
);

-- Invitations to sign up (@hub/web-kit/accounts): each for one person, once, for some days. The code's SHA-256 alone is kept.
-- for_user: the account being made with it; the row goes when that account is made.
CREATE TABLE IF NOT EXISTS invitations (
  code_hash TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  made_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  for_user TEXT
);
CREATE INDEX IF NOT EXISTS invitations_user ON invitations (for_user);

-- The sign-in rate limit's counts (@hub/web-kit/server/limit), shared by every copy of the app that runs. A row is a
-- client's window under way; the ended ones go as new ones come. said: whether its stop was told.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset INTEGER NOT NULL,
  said INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS rate_limits_reset ON rate_limits (reset);
