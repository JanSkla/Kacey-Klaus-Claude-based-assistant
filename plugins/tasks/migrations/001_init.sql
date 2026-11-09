-- tasks — schema (Kacey 1: db.js taskTable('kacey_task') + kacey_dream_suppress).
--
-- One row per task. due_at is local time: 'YYYY-MM-DD' (some time that day)
-- or 'YYYY-MM-DDTHH:MM' (at that time, also drawn in the calendar); NULL is
-- "whenever". Overdue / today / this week are worked out from it when shown
-- (public/js/core/due.js), never stored.
--
-- origin, rule_id, source_key, reason, note and proposal are the night
-- routine's (docs/DREAM.md §9): written only through tasks.v1.generator,
-- carried over by task_id on every other write, ignored when a client sends
-- them. proposal (JSON { decided_at, about_start, about_event }) replaces
-- Kacey 1's read-time join to the proposal table: the night plugin hands it
-- over when an accepted proposal becomes a task.
CREATE TABLE {{t:task}} (
  task_id      TEXT PRIMARY KEY,
  label        TEXT NOT NULL,
  meta         TEXT NOT NULL DEFAULT '',
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  due_at       TEXT,
  duration_min INTEGER CHECK (duration_min IS NULL OR duration_min BETWEEN 5 AND 1440),
  sensitivity  TEXT NOT NULL DEFAULT 'cloud_safe' CHECK (sensitivity IN ('cloud_safe','local_only')),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  -- one of the owner's tags (kv 'tags', public/js/core/tasktags.js); NULL or a deleted one = "Bez štítku"
  tag          TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  origin       TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','rule','dream')),
  rule_id      TEXT,
  source_key   TEXT,
  reason       TEXT,
  note         TEXT,
  proposal     TEXT
);
CREATE INDEX {{t:task_due_idx}} ON {{t:task}} (due_at);
-- at most one task per occurrence key
CREATE UNIQUE INDEX {{t:task_source_idx}} ON {{t:task}} (source_key) WHERE source_key IS NOT NULL;

-- A generated task the owner deleted stays deleted: its occurrence key lands
-- here and the generator never makes it again. 'merged' is the routine half
-- of a calendar x routine pair folded into one task (the night run's call).
CREATE TABLE {{t:suppress}} (
  source_key TEXT PRIMARY KEY,
  reason     TEXT NOT NULL CHECK (reason IN ('deleted','merged')),
  created_at TEXT NOT NULL
);
