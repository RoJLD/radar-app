-- Where the user reads or watches a follow (wi-radar-follow-link, SPEC §4): an address the page opens on the user's
-- click, never read by Radar (the owner's choice, 2026-12-07, ADR « Radar's release sources »).
ALTER TABLE follows ADD COLUMN link TEXT;
