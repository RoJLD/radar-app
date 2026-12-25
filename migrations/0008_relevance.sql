-- A follow's sort by relevance (core/relevance.ts): its keywords and its least score, as JSON; null keeps everything
-- its sources give. An item keeps the score it was kept with, and a podcast's episode the address of its audio.
ALTER TABLE follows ADD COLUMN relevance TEXT;
ALTER TABLE items ADD COLUMN score INTEGER;
ALTER TABLE items ADD COLUMN audio_url TEXT;
