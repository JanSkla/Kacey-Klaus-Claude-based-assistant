-- Kacey 1.0.24 db.js: kacey_watcher.
CREATE TABLE IF NOT EXISTS kacey_watcher (
  watcher_id   TEXT PRIMARY KEY,
  who          TEXT NOT NULL,                     -- a name or a thread, as the owner said it
  package      TEXT,                              -- NULL = any messaging app
  app_label    TEXT NOT NULL,                     -- Instagram / Kdekoli
  origin       TEXT NOT NULL DEFAULT 'page' CHECK (origin IN ('page','kacey')),
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  fired_at     TEXT,
  hit_who      TEXT,
  hit_app      TEXT,
  hit_text     TEXT,
  hit_notif_id TEXT,
  hit_posted_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kacey_watcher_live_idx ON kacey_watcher (fired_at, active);
