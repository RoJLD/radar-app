-- When the user saw an item: null when it is not seen, was seen before this column, or was only recorded as already
-- there on its source's first check (`seen` says 1 for those too, and nobody read them).
ALTER TABLE items ADD COLUMN seen_at TEXT;
