-- location — schema. Times are ISO in UTC. No table keeps where the phone was:
-- the last position is one value in core_kv (location:state), overwritten.
CREATE TABLE {{t:place}} (
  place_id   TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  -- a world location is where the owner sleeps; it is also a place of the day
  is_world   INTEGER NOT NULL DEFAULT 0 CHECK (is_world IN (0,1)),
  city       TEXT,
  parent_id  TEXT REFERENCES {{t:place}} (place_id) ON DELETE SET NULL,
  -- NULL = no borders yet (a temporary location planned before going there)
  shape      TEXT CHECK (shape IN ('point','brush')),
  -- JSON: a point [[lat, lon]], a brush its strokes [[[lat, lon], …], …]
  points     TEXT,
  radius_m   INTEGER,
  until      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE {{t:transfer}} (
  transfer_id   TEXT PRIMARY KEY,
  level         TEXT NOT NULL DEFAULT 'day' CHECK (level IN ('day','world')),
  from_id       TEXT REFERENCES {{t:place}} (place_id) ON DELETE SET NULL,
  to_id         TEXT REFERENCES {{t:place}} (place_id) ON DELETE SET NULL,
  -- where it really ended; differs from to_id after a change of plan
  reached_id    TEXT REFERENCES {{t:place}} (place_id) ON DELETE SET NULL,
  planned_start TEXT,
  planned_end   TEXT,
  departed_at   TEXT,
  arrived_at    TEXT,
  state         TEXT NOT NULL CHECK (state IN ('planned','under_way','done','missed')),
  origin        TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','kacey','auto')),
  note          TEXT NOT NULL DEFAULT '',
  lead_at       TEXT,
  due_at        TEXT,
  world_at      TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX {{t:transfer_time_idx}} ON {{t:transfer}} (planned_start, departed_at);
CREATE TABLE {{t:reminder}} (
  reminder_id TEXT PRIMARY KEY,
  place_id    TEXT NOT NULL REFERENCES {{t:place}} (place_id) ON DELETE CASCADE,
  moment      TEXT NOT NULL CHECK (moment IN ('leave','arrive')),
  text        TEXT NOT NULL,
  -- a task of tasks.v1 and what it was called then (for when that plugin is off)
  task_id     TEXT,
  task_label  TEXT,
  repeats     INTEGER NOT NULL DEFAULT 0 CHECK (repeats IN (0,1)),
  fired_at    TEXT,
  created_at  TEXT NOT NULL
);
-- Where a calendar event happens. Kept here only: the calendar is synced out.
CREATE TABLE {{t:event_place}} (
  event_id   TEXT PRIMARY KEY,
  place_id   TEXT NOT NULL REFERENCES {{t:place}} (place_id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL
);
-- The map's tiles kept in ctx.files (tiles/z/x/y.png); expires_at and used_at in ms.
CREATE TABLE {{t:tile}} (
  tile       TEXT PRIMARY KEY,
  bytes      INTEGER NOT NULL,
  etag       TEXT,
  modified   TEXT,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER NOT NULL
);
CREATE TABLE {{t:device}} (
  device_id  TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  seen_at    TEXT NOT NULL
);
