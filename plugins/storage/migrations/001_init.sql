-- Úložiště: files moved between the owner's devices (Kacey 1: kacey_file in
-- klaus.db, db.js). The bytes sit in the plugin's files folder (or Kacey 1's
-- STORAGE_DIR) under file_id; this row is the name it came with. A deleted
-- file keeps its row and bytes for a day, so Vrátit can put it back.
CREATE TABLE IF NOT EXISTS {{t:file}} (
  file_id      TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  media_type   TEXT NOT NULL DEFAULT '',
  bytes        INTEGER NOT NULL DEFAULT 0,
  device       TEXT NOT NULL DEFAULT 'desktop' CHECK (device IN ('desktop','phone','kacey')),
  deleted_at   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS {{t:file_created_idx}} ON {{t:file}} (created_at);
