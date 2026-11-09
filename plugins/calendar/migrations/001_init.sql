/* What Kacey knows about a calendar event that klaus_memory has no column for
   (Kacey 1: kacey_event_flag). Keyed by klaus_memory's event_id, never a
   foreign key: the event lives in klaus.db, and a row here for an event that
   has since gone is ignored. Today that is one thing — the event is not
   settled yet ("?" on a poster). Confirming deletes the row. */
CREATE TABLE IF NOT EXISTS {{t:event_flag}} (
  event_id   TEXT PRIMARY KEY,
  tentative  INTEGER NOT NULL DEFAULT 1 CHECK (tentative IN (0,1)),
  note       TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

/* The owner's answer to an invitation, read from Google at each calendar sync
   (Kacey 1: kacey_event_response): needsAction · tentative · accepted ·
   declined. The sync rewrites the whole table, so an answer given in Google
   replaces the old one by the next run. */
CREATE TABLE IF NOT EXISTS {{t:event_response}} (
  event_id   TEXT PRIMARY KEY,
  status     TEXT NOT NULL CHECK (status IN ('needsAction','tentative','accepted','declined')),
  synced_at  TEXT NOT NULL
);
