-- 1.0.8: the finished mornings and the night's timeline are records, so they
-- get tables (they were JSON texts in core_kv; SKELETON-API.md §4.0).

-- One finished morning (server/morningplan.js historyEntry), the last 120.
CREATE TABLE {{t:morning_day}} (
  logical_date  TEXT PRIMARY KEY,
  total         INTEGER NOT NULL DEFAULT 0,      -- items on the checklist that day
  brief_secs    REAL,
  brief_trigger TEXT,
  delivered     INTEGER CHECK (delivered IN (0,1)),   -- the brief was heard; NULL = not known
  why           TEXT,
  end_reason    TEXT,
  started_at    TEXT,
  completed_at  TEXT,
  minutes       INTEGER
);
-- Its checklist. label NULL = an old day that kept only the keys.
CREATE TABLE {{t:morning_item}} (
  logical_date TEXT NOT NULL REFERENCES {{t:morning_day}} (logical_date) ON DELETE CASCADE,
  item_key     TEXT NOT NULL,
  label        TEXT,
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (logical_date, item_key)
);
-- When the owner went to sleep before `logical_date` (server/night.js logNight), the last 21.
CREATE TABLE {{t:night_log}} (
  logical_date TEXT PRIMARY KEY,
  winding_at   TEXT,
  asleep_at    TEXT,
  cancelled_at TEXT,
  cancelled_by TEXT,
  sunrise_at   TEXT
);
