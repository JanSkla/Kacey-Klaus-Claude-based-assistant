-- journal — the owner's journal entries (Kacey 1: kacey_journal_entry in klaus.db).
-- Same columns as Kacey 1, so the import is a straight copy.
CREATE TABLE IF NOT EXISTS {{t:entry}} (
  entry_id     TEXT PRIMARY KEY,
  title        TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '[]',        -- JSON array of strings
  unfinished   INTEGER NOT NULL DEFAULT 1 CHECK (unfinished IN (0,1)),
  -- The journal is the most private thing in the app, so it defaults the other
  -- way from everything else: it does not leave the machine unless said so.
  sensitivity  TEXT NOT NULL DEFAULT 'local_only'
               CHECK (sensitivity IN ('cloud_safe','local_only')),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS {{t:entry_created_idx}} ON {{t:entry}} (created_at);
