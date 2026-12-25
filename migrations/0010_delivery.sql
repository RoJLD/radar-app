-- The reports' delivery: whether one goes by e-mail, how many times it was tried, when it left and why it did not.
ALTER TABLE reports ADD COLUMN email INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN mail_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN mailed_at TEXT;
ALTER TABLE reports ADD COLUMN mail_error TEXT;

-- The devices that receive the notifications: the table of the hub kit's push piece (@hub/web-kit/push).
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  last_sent_at TEXT
);
CREATE INDEX push_subscriptions_user ON push_subscriptions (user);
