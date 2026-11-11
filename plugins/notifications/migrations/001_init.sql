-- The phone's notifications, relayed by the Android app (Kacey 1:
-- kacey_notification in klaus.db, db.js). One row per thing said: a messaging
-- app's notification carries several messages, each its own row; dedupe_key
-- makes re-sends harmless. Kept keepDays (setting), then deleted.
CREATE TABLE IF NOT EXISTS {{t:item}} (
  notif_id       TEXT PRIMARY KEY,
  dedupe_key     TEXT NOT NULL UNIQUE,
  device         TEXT NOT NULL DEFAULT 'phone',
  package        TEXT NOT NULL,
  app_label      TEXT NOT NULL,
  channel        TEXT,
  category       TEXT,
  android_key    TEXT,
  kind           TEXT NOT NULL DEFAULT 'notification' CHECK (kind IN ('message','notification')),
  conversation   TEXT NOT NULL DEFAULT '',
  is_group       INTEGER NOT NULL DEFAULT 0,
  sender         TEXT,
  title          TEXT NOT NULL DEFAULT '',
  body           TEXT NOT NULL DEFAULT '',
  sub_text       TEXT,
  posted_at      TEXT NOT NULL,
  received_at    TEXT NOT NULL,
  read_at        TEXT,
  removed_at     TEXT,
  removed_reason INTEGER,
  -- local_only (login code, secret notification): stored and shown, never
  -- handed to any model (summaries, app_notifications).
  sensitivity    TEXT NOT NULL DEFAULT 'cloud_safe' CHECK (sensitivity IN ('cloud_safe','local_only')),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS {{t:item_posted_idx}} ON {{t:item}} (posted_at);
CREATE INDEX IF NOT EXISTS {{t:item_thread_idx}} ON {{t:item}} (package, kind, conversation, posted_at);
CREATE INDEX IF NOT EXISTS {{t:item_key_idx}} ON {{t:item}} (android_key) WHERE android_key IS NOT NULL;
