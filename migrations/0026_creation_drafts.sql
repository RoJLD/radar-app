-- A publication not finished yet (core/creations.ts): its user's alone, told to no tool and in no feed until it is
-- published. Publishing it dates it that day; deleting it leaves nothing, since nobody read it.
ALTER TABLE creations ADD COLUMN draft INTEGER NOT NULL DEFAULT 0 CHECK (draft IN (0, 1));
