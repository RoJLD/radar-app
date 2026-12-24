-- The App Focus bridge (wi-radar-focus-bridge, SPEC §5.5): the user's setting, and the unlocks a completed App Focus
-- session gave each user who had it on (from the hub's bus, hub/focus/session_fin), one per session event.
ALTER TABLE settings ADD COLUMN focus_bridge INTEGER NOT NULL DEFAULT 0 CHECK (focus_bridge IN (0, 1));

CREATE TABLE reward_unlocks (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id    TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  minutes     INTEGER NOT NULL,
  ended_at    TEXT NOT NULL,
  until       TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (user_id, event_id)
);
CREATE INDEX reward_unlocks_until ON reward_unlocks (user_id, until);
