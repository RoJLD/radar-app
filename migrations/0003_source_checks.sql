-- The ingestor's bookkeeping on each follow source: the last failure and how many in a row (the backoff).
ALTER TABLE follow_sources ADD COLUMN last_error TEXT;
ALTER TABLE follow_sources ADD COLUMN error_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE follow_sources ADD COLUMN created_at TEXT;
