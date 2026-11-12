-- night-and-morning — the night routine's rules, runs and proposals.
-- Ported from Kacey 1 db.js (kacey_ruleset, kacey_rule, kacey_dream_run,
-- kacey_proposal), same columns. The generated tasks and their suppress list
-- are the tasks plugin's (tasks.v1 generator); kv lives in core_kv.

/* The rules (docs/DREAM.md §8): data, not code, so Kacey can make them from
   speech and the UI can edit them. A rule runs only when both it and its
   ruleset are enabled. The JSON columns are validated by one zod schema in
   server/rules.js; a row that fails is skipped, never fatal. */
CREATE TABLE {{t:ruleset}} (
  ruleset_id  TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE {{t:rule}} (
  rule_id     TEXT PRIMARY KEY,
  ruleset_id  TEXT NOT NULL REFERENCES {{t:ruleset}}(ruleset_id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  trigger     TEXT NOT NULL,                      -- JSON
  timing      TEXT NOT NULL,                      -- JSON
  task        TEXT NOT NULL,                      -- JSON
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX {{t:rule_set_idx}} ON {{t:rule}} (ruleset_id, sort_order);

/* One night run per TARGET date (docs/DREAM.md §4, §10). The primary key is
   the idempotence: a second run for the same day is a no-op, and a retry
   after a crash is safe. */
CREATE TABLE {{t:dream_run}} (
  logical_date TEXT PRIMARY KEY,
  status       TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  trigger      TEXT NOT NULL CHECK (trigger IN ('sleep','fallback','manual','catchup')),
  attempts     INTEGER NOT NULL DEFAULT 1,
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  report       TEXT NOT NULL DEFAULT '{}'        -- JSON
);

/* What the reasoning pass suggested and what the owner decided. Nothing is
   deleted: decided proposals are the learning loop's data (§13). */
CREATE TABLE {{t:proposal}} (
  proposal_id   TEXT PRIMARY KEY,
  logical_date  TEXT NOT NULL,
  label         TEXT NOT NULL,
  due_at        TEXT,
  reason        TEXT NOT NULL DEFAULT '',
  about_event   TEXT,
  about_title   TEXT NOT NULL DEFAULT '',
  about_start   TEXT,
  about_end     TEXT,
  kind          TEXT NOT NULL DEFAULT '',
  confidence    REAL NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','accepted','rejected','edited','expired')),
  decided_at    TEXT,
  final_task_id TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX {{t:proposal_status_idx}} ON {{t:proposal}} (status, logical_date);
