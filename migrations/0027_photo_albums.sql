-- Several photos in one publication: each has its place, the first one is the cover (core/creations.ts). The table is
-- laid again, since its key was the publication alone; every photo kept before is the first of its own.
CREATE TABLE creation_photos_new (
  creation_id TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  data        TEXT NOT NULL,
  width       INTEGER NOT NULL,
  height      INTEGER NOT NULL,
  PRIMARY KEY (creation_id, position)
);
INSERT INTO creation_photos_new (creation_id, data, width, height) SELECT creation_id, data, width, height FROM creation_photos;
DROP TABLE creation_photos;
ALTER TABLE creation_photos_new RENAME TO creation_photos;
