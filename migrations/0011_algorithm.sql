-- What the user says of an item, on their click only: useful or not for them, and kept in their library.
ALTER TABLE items ADD COLUMN feedback TEXT CHECK (feedback IN ('useful', 'not'));
ALTER TABLE items ADD COLUMN saved_at TEXT;
-- Their feed's algorithm (core/algorithm.ts), as JSON; null: the page's own profiles, not turned on.
ALTER TABLE settings ADD COLUMN algorithm TEXT;
