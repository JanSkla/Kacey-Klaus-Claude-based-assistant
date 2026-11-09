-- routine — the default week, its divergences on dates, and the cemented history.
-- Ported from Kacey 1 db.js (the routine block / override / day tables), same columns.

/* One row per painted quarter-hour. The browser works in a flat
   '<day>-<slot>' map because that is what makes dragging cheap; the database
   works in rows because that is what makes a week queryable. room / who / kind
   (a class from a timetable) sit on the block's first slot, like the note. */
CREATE TABLE {{t:block}} (
  day        INTEGER NOT NULL CHECK (day  BETWEEN 0 AND 6),
  slot       INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 95),
  category   TEXT NOT NULL,
  note       TEXT,
  room       TEXT,
  who        TEXT,
  kind       TEXT,
  PRIMARY KEY (day, slot)
);

/* The routine diverging on one date (server/days.js, public/js/core/
   routine-day.js). A move is a cancel and an add with one group_id, a sick
   range one whole-day cancel per date. Rows for a date stay after it is
   cemented, as the record of what was changed. */
CREATE TABLE {{t:override}} (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('cancel','add')),
  slot_from  INTEGER NOT NULL CHECK (slot_from BETWEEN 0 AND 95),
  slot_to    INTEGER NOT NULL CHECK (slot_to BETWEEN 1 AND 96),
  category   TEXT,
  note       TEXT,
  room       TEXT,
  who        TEXT,
  reason     TEXT,
  group_id   INTEGER,
  group_kind TEXT CHECK (group_kind IS NULL OR group_kind IN ('move','range')),
  overlap    TEXT CHECK (overlap IS NULL OR overlap IN ('pending','keep')),
  origin     TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','kacey')),
  created_at TEXT NOT NULL,
  CHECK (slot_to > slot_from)
);
CREATE INDEX {{t:override_date_idx}} ON {{t:override}} (date);

/* A finished day, cemented once when its logical day ends (04:00). Kacey can
   amend it from the conversation; prev_blocks is the copy before her last amend. */
CREATE TABLE {{t:day}} (
  date        TEXT PRIMARY KEY,
  blocks      TEXT NOT NULL,
  altered     INTEGER NOT NULL DEFAULT 0 CHECK (altered IN (0,1)),
  cemented_at TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('rollover','catchup')),
  amended_at  TEXT,
  prev_blocks TEXT
);
