-- How long a video lasts, in minutes, when its source says (YouTube's and PeerTube's APIs): « Vidéos à voir » offers the
-- ones that fit the time one has. Null: not said.
ALTER TABLE items ADD COLUMN minutes INTEGER;
