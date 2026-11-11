-- The photo gallery (server/gallery.js). The file sits in the gallery folder
-- (README: "Where the files are"); this row is what Kacey wrote about it and
-- its vector for the search (server/vectors.js). Title, caption and tags are
-- only ever written by the model — the owner does not edit them.
-- Same columns as Kacey 1's kacey_photo, so 002_legacy.js copies rows 1:1.
CREATE TABLE IF NOT EXISTS {{t:photo}} (
  photo_id     TEXT PRIMARY KEY,
  file         TEXT NOT NULL,                     -- in the gallery folder
  thumb        TEXT,                              -- a smaller copy for the grid, when the page made one
  media_type   TEXT NOT NULL,
  bytes        INTEGER NOT NULL DEFAULT 0,
  width        INTEGER,
  height       INTEGER,
  name         TEXT NOT NULL DEFAULT '',          -- the file's own name, as uploaded
  source       TEXT NOT NULL DEFAULT 'gallery' CHECK (source IN ('gallery','chat')),
  status       TEXT NOT NULL DEFAULT 'describing' CHECK (status IN ('describing','ready','failed')),
  error        TEXT,
  title        TEXT NOT NULL DEFAULT '',
  caption      TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '[]',        -- JSON array, shown
  keywords     TEXT NOT NULL DEFAULT '',          -- broader search words, not shown
  embedding    BLOB,                              -- Float32 little-endian
  embed_model  TEXT,
  taken_at     TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS {{t:photo_created_idx}} ON {{t:photo}} (created_at);
