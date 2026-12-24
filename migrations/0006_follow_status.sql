-- The watchlist (wi-radar-watchlist, SPEC §4.2): a follow « À voir » (watchlist) is not started yet; its items stay
-- out of the feed and the digest until the user starts it (active). ADR « Radar's watchlist ».
ALTER TABLE follows ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'watchlist'));
