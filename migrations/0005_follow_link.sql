-- Where the user reads or watches a follow (SPEC §4): an address the page opens on the user's
-- click, never read by Radar (the owner's choice, 2026-12-07).
ALTER TABLE follows ADD COLUMN link TEXT;
