/**
 * Kacey — the database.
 *
 * Kacey's own records live in klaus_memory's SQLite file, next to the calendar,
 * so there is one database to back up and one storage approach across the whole
 * assistant. They do NOT live in klaus_memory's tables: every table here is
 * prefixed `kacey_`, and klaus_memory's fifty-odd tables are never touched.
 *
 * That boundary is the whole reason this is safe. klaus_memory owns its schema
 * and migrates it on its own schedule; Kacey owns hers. Neither can break the
 * other by adding a column. The only shared thing is the file.
 *
 * Two processes write it — this one and klaus_memory's Python — which SQLite
 * handles because the file is in WAL mode: many readers, one writer at a time.
 * `busy_timeout` is what makes that invisible rather than an error: a write
 * that lands while the other process holds the lock waits instead of throwing
 * SQLITE_BUSY. Without it, a calendar sync and a ticked checkbox in the same
 * millisecond would lose the checkbox.
 *
 * The conventions follow calendar_event deliberately: TEXT primary keys, ISO-8601
 * timestamps as TEXT, an `updated_at` on everything, and a `sensitivity` column
 * saying whether a row may leave the machine.
 */

import { DatabaseSync } from 'node:sqlite';

import { KLAUS_DB } from './config.js';

let db = null;


/* Kacey's tables. `IF NOT EXISTS` throughout: this runs on every boot and must
   be a no-op once the tables are there. Anything that ever needs to CHANGE a
   table goes in migrate() below. */
/* The tasks (kacey_task, kacey_dream_suppress) are the tasks plugin's now
   (plugins/tasks, kacey.db p_tasks_*): its migration copied them out of this
   file, read-only. Existing rows stay here untouched; nothing creates or
   writes those tables any more. */
const SCHEMA = `

/* The journal (kacey_journal_entry) is the journal plugin's (plugins/journal,
   kacey.db p_journal_entry): its migration copied the rows out of this file,
   read-only. Existing rows stay here untouched; nothing creates or writes
   that table any more. */

/* The routine's tables (kacey_routine_block / _override / _day) are the
   routine plugin's now (plugins/routine, kacey.db p_routine_*); rows already
   here are imported read-only by its migration and left in place. */

/* Everything small and shapeless: wake/sleep times, checklists,
   the controller's switches. A table each would be five tables of one row. */
CREATE TABLE IF NOT EXISTS kacey_kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,                       -- JSON
  updated_at TEXT NOT NULL
);

/* The night routine's tables (kacey_ruleset, kacey_rule, kacey_dream_run,
   kacey_proposal) are the night-and-morning plugin's now: p_night_and_morning_*
   in kacey.db (plugins/night-and-morning/migrations), imported from here once.
   Existing rows stay here untouched; nothing creates or writes them any more. */

/* kacey_event_flag / kacey_event_response (unsure events, invitation answers)
   are the calendar plugin's now: p_calendar_* in kacey.db, imported from here once. */

/* kacey_notification (the phone's notifications) is the notifications plugin's now:
   p_notifications_item in kacey.db, imported from here once. */

/* kacey_photo (the photo gallery) is the gallery plugin's now: p_gallery_photo in
   kacey.db (plugins/gallery/migrations); its rows are imported from here once. */

/* kacey_whiteboard (whiteboards) is the whiteboards plugin's now: p_whiteboards_board in
   kacey.db (plugins/whiteboards/migrations); its rows are imported from here once. */

/* kacey_sticky (stickies) is the stickies plugin's now: p_stickies_sticky in
   kacey.db (plugins/stickies/migrations); its rows are imported from here once. */

/* kacey_file (Úložiště) is the storage plugin's now: p_storage_file in kacey.db
   (plugins/storage/migrations); its rows are imported from here once. */
`;

export function now() { return new Date().toISOString(); }

/** Open the database, apply Kacey's schema, and hand back the handle. */
export function open() {
  if (db) return db;

  db = new DatabaseSync(KLAUS_DB);

  /* Wait rather than fail when klaus_memory holds the write lock. Five seconds
     is far longer than any write either side makes, and the alternative is an
     exception on a user's keystroke. */
  db.exec('PRAGMA busy_timeout = 5000');
  /* WAL is klaus_memory's choice and we inherit it; setting it here means a
     fresh database (a test, a new install) behaves the same way. */
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');

  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/* ---- migrations -----------------------------------------------------------
   Each one looks at the table itself to decide whether it is needed, rather
   than at a version number: PRAGMA user_version belongs to the whole file, and
   the file is klaus_memory's. */

function migrate(_h) {
  /* The night routine's about_start column (kacey_proposal) moved with its
     table to the night-and-morning plugin. Nothing to migrate here now. */
}


export function close() {
  if (!db) return;
  try { db.close(); } catch { /* already gone */ }
  db = null;
}

/* ---- small helpers ------------------------------------------------------- */

export function kvGet(key, fallback) {
  const row = open().prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

export function kvSet(key, value) {
  open().prepare(
    `INSERT INTO kacey_kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), now());
}

/** Run `fn` inside a transaction, so a half-written section cannot be read. */
export function transact(fn) {
  const handle = open();
  handle.exec('BEGIN IMMEDIATE');
  try {
    const out = fn(handle);
    handle.exec('COMMIT');
    return out;
  } catch (err) {
    try { handle.exec('ROLLBACK'); } catch { /* the BEGIN never took */ }
    throw err;
  }
}
