-- stickies — the sticky notes over every page of the desktop (Kacey 1:
-- kacey_sticky in klaus.db). Same columns, so the import is a straight copy.
-- Place and size in px from the window's top left; x/y NULL until the note is
-- first dragged (the page puts it in the top right corner). A deleted note
-- keeps its row for a day, so Vrátit can put it back.
CREATE TABLE IF NOT EXISTS {{t:sticky}} (
  sticky_id    TEXT PRIMARY KEY,
  text         TEXT NOT NULL DEFAULT '',
  x            INTEGER,
  y            INTEGER,
  w            INTEGER NOT NULL DEFAULT 240,
  h            INTEGER NOT NULL DEFAULT 180,
  origin       TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','kacey')),
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
