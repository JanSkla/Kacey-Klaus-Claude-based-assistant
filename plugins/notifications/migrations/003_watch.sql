-- Hlídač zpráv (Kacey 1.0.24: kacey_watcher in klaus.db): "dej vědět, až mi napíše Petr na
-- Instagramu". One row per watcher; it fires once, on the first matching notification, and its
-- row stays a day after that ("zpráva 14:32"), then goes. The hit is what the notification
-- said: who, the app, the text (empty when the notification was local_only).
CREATE TABLE IF NOT EXISTS {{t:watcher}} (
  watcher_id    TEXT PRIMARY KEY,
  who           TEXT NOT NULL,
  package       TEXT,
  app_label     TEXT NOT NULL,
  origin        TEXT NOT NULL DEFAULT 'page' CHECK (origin IN ('page','kacey')),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  fired_at      TEXT,
  hit_who       TEXT,
  hit_app       TEXT,
  hit_text      TEXT,
  hit_notif_id  TEXT,
  hit_posted_at TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS {{t:watcher_live_idx}} ON {{t:watcher}} (fired_at, active);
