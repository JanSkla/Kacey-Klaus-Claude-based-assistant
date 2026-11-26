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

import { KLAUS_DB, LOGICAL_DAY_START_HOUR } from './config.js';
import { dueFromGroup, normalizeDue } from './public/js/core/due.js';
import { DEFAULT_TAGS, guessTag } from './public/js/core/tasktags.js';

let db = null;

/* Who made a task, and why (docs/DREAM.md §9). Written only by the night
   routine's generator; appstate.writeTasks() carries them over by task_id and
   ignores whatever a client sends for them. Listed once, because the table
   definition and the migration that adds them to an older table must agree. */
const TASK_GEN_COLUMNS = [
  "origin       TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','rule','dream'))",
  'rule_id      TEXT',
  // The occurrence this task is for; at most one task per key (index below).
  'source_key   TEXT',
  'reason       TEXT',
  'note         TEXT',
];

/* The task table, by name, so the migration below can build its replacement
   from the same definition the schema uses. */
const taskTable = (name) => `
CREATE TABLE IF NOT EXISTS ${name} (
  task_id      TEXT PRIMARY KEY,
  label        TEXT NOT NULL,
  meta         TEXT NOT NULL DEFAULT '',
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  -- When it is due, local time: 'YYYY-MM-DD' (some time that day) or
  -- 'YYYY-MM-DDTHH:MM' (at that time, and shown in the calendar). NULL is
  -- "whenever". Overdue / today / this week are worked out from this when the
  -- list is shown (public/js/core/due.js), never stored.
  due_at       TEXT,
  -- Only for a timed task: how long it takes, so the calendar can draw it.
  duration_min INTEGER CHECK (duration_min IS NULL OR duration_min BETWEEN 5 AND 1440),
  sensitivity  TEXT NOT NULL DEFAULT 'cloud_safe'
               CHECK (sensitivity IN ('cloud_safe','local_only')),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  -- What it belongs to: the id of one of the owner's tags (settings.taskTags,
  -- public/js/core/tasktags.js). NULL, or a deleted tag's id, is "Bez štítku".
  tag          TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
${TASK_GEN_COLUMNS.map((c) => '  ' + c).join(',\n')}
);`;

/* Kacey's tables. `IF NOT EXISTS` throughout: this runs on every boot and must
   be a no-op once the tables are there. Anything that ever needs to CHANGE a
   table goes in migrate() below. */
const SCHEMA = `
${taskTable('kacey_task')}
CREATE INDEX IF NOT EXISTS kacey_task_due_idx ON kacey_task (due_at);

CREATE TABLE IF NOT EXISTS kacey_journal_entry (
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
CREATE INDEX IF NOT EXISTS kacey_journal_created_idx ON kacey_journal_entry (created_at);

/* One row per painted quarter-hour. The browser works in a flat
   '<day>-<slot>' map because that is what makes dragging cheap; the database
   works in rows because that is what makes a week queryable. */
CREATE TABLE IF NOT EXISTS kacey_routine_block (
  day        INTEGER NOT NULL CHECK (day  BETWEEN 0 AND 6),
  slot       INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 95),
  category   TEXT NOT NULL,
  note       TEXT,
  -- Where and with whom, for a class: "T2:C2-85", "Fischer J.". Like the
  -- note, only the block's first slot carries them.
  room       TEXT,
  who        TEXT,
  -- The class's type: 'pr' přednáška, 'cv' cvičení, 'lab' laboratoř (routine-cats.js KINDS).
  kind       TEXT,
  PRIMARY KEY (day, slot)
);

/* The routine diverging on one date (routine-days.js, public/js/core/
   routine-day.js): a run cancelled while sick, the gym moved to the evening.
   The default week above is untouched; a date resolves to its weekday's
   blocks minus its cancels plus its adds. A move is a cancel and an add with
   one group_id, a sick range one whole-day cancel per date. Rows for a date
   stay after it is cemented, as the record of what was changed. */
CREATE TABLE IF NOT EXISTS kacey_routine_override (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,                       -- 'YYYY-MM-DD', the clock day of the grid
  kind       TEXT NOT NULL CHECK (kind IN ('cancel','add')),
  slot_from  INTEGER NOT NULL CHECK (slot_from BETWEEN 0 AND 95),
  slot_to    INTEGER NOT NULL CHECK (slot_to BETWEEN 1 AND 96),
  category   TEXT,                                -- a cancel: NULL = every category
  note       TEXT,
  room       TEXT,
  who        TEXT,
  reason     TEXT,
  group_id   INTEGER,
  group_kind TEXT CHECK (group_kind IS NULL OR group_kind IN ('move','range')),
  -- An add on top of a default block: 'pending' until Kacey decides.
  overlap    TEXT CHECK (overlap IS NULL OR overlap IN ('pending','keep')),
  origin     TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','kacey')),
  created_at TEXT NOT NULL,
  CHECK (slot_to > slot_from)
);
CREATE INDEX IF NOT EXISTS kacey_routine_override_date_idx ON kacey_routine_override (date);

/* A finished day, cemented: what the routine actually was that date, written
   once when the logical day ends and never again by the default week. Kacey
   can amend it from the conversation ("I forgot, I was sick yesterday");
   prev_blocks is the copy before her last amend. */
CREATE TABLE IF NOT EXISTS kacey_routine_day (
  date        TEXT PRIMARY KEY,
  blocks      TEXT NOT NULL,                      -- JSON, routine-day.js's resolved blocks
  altered     INTEGER NOT NULL DEFAULT 0 CHECK (altered IN (0,1)),
  cemented_at TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('rollover','catchup')),
  amended_at  TEXT,
  prev_blocks TEXT
);

/* Everything small and shapeless: wake/sleep times, timer presets, checklists,
   the controller's switches. A table each would be five tables of one row. */
CREATE TABLE IF NOT EXISTS kacey_kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,                       -- JSON
  updated_at TEXT NOT NULL
);

/* The night routine's rules (docs/DREAM.md §8): data, not code, so Kacey can
   make them from speech and the UI can edit them. A rule runs only when both
   it and its ruleset are enabled. The JSON columns are validated by one zod
   schema in rules.js; a row that fails is skipped, never fatal. */
CREATE TABLE IF NOT EXISTS kacey_ruleset (
  ruleset_id  TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kacey_rule (
  rule_id     TEXT PRIMARY KEY,
  ruleset_id  TEXT NOT NULL REFERENCES kacey_ruleset(ruleset_id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  trigger     TEXT NOT NULL,                      -- JSON
  timing      TEXT NOT NULL,                      -- JSON
  task        TEXT NOT NULL,                      -- JSON
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kacey_rule_set_idx ON kacey_rule (ruleset_id, sort_order);

/* A generated task the owner deleted stays deleted: its occurrence key lands
   here and the generator never makes it again. 'merged' is the routine half
   of a calendar x routine pair folded into one task. */
CREATE TABLE IF NOT EXISTS kacey_dream_suppress (
  source_key TEXT PRIMARY KEY,
  reason     TEXT NOT NULL CHECK (reason IN ('deleted','merged')),
  created_at TEXT NOT NULL
);

/* One night run per TARGET date (docs/DREAM.md §4, §10). The primary key is
   the idempotence: a second run for the same day is a no-op, and a retry
   after a crash is safe. The pattern is klaus_memory's consolidation_run;
   the table is not. */
CREATE TABLE IF NOT EXISTS kacey_dream_run (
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
CREATE TABLE IF NOT EXISTS kacey_proposal (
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
CREATE INDEX IF NOT EXISTS kacey_proposal_status_idx ON kacey_proposal (status, logical_date);

/* What Kacey knows about a calendar event that klaus_memory has no column for.
   Keyed by klaus_memory's event_id, never a foreign key: the event lives in
   its table, and a row here for an event that has since gone is ignored.
   Today that is one thing — the event is not settled yet ("?" on a poster). */
CREATE TABLE IF NOT EXISTS kacey_event_flag (
  event_id   TEXT PRIMARY KEY,
  tentative  INTEGER NOT NULL DEFAULT 1 CHECK (tentative IN (0,1)),
  note       TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

/* The owner's answer to an invitation, read from Google at each calendar sync
   (calsync.js): needsAction · tentative · accepted · declined. Keyed like
   kacey_event_flag; the sync rewrites the whole table, so an answer given in
   Google replaces the old one by the next run. */
CREATE TABLE IF NOT EXISTS kacey_event_response (
  event_id   TEXT PRIMARY KEY,
  status     TEXT NOT NULL CHECK (status IN ('needsAction','tentative','accepted','declined')),
  synced_at  TEXT NOT NULL
);

/* The phone's notifications, relayed by the Android app (notifications.js).
   One row per thing said: a messaging app's notification carries several
   messages, and each is its own row. dedupe_key is what makes the phone's
   re-sends harmless. Kept NOTIFY_KEEP_DAYS, then deleted. */
CREATE TABLE IF NOT EXISTS kacey_notification (
  notif_id       TEXT PRIMARY KEY,
  dedupe_key     TEXT NOT NULL UNIQUE,
  device         TEXT NOT NULL DEFAULT 'phone',
  package        TEXT NOT NULL,                   -- com.instagram.android
  app_label      TEXT NOT NULL,                   -- Instagram
  channel        TEXT,
  category       TEXT,
  android_key    TEXT,                            -- StatusBarNotification.key
  kind           TEXT NOT NULL DEFAULT 'notification'
                 CHECK (kind IN ('message','notification')),
  -- A message's thread: the group's name, else who wrote. A plain
  -- notification's title.
  conversation   TEXT NOT NULL DEFAULT '',
  is_group       INTEGER NOT NULL DEFAULT 0 CHECK (is_group IN (0,1)),
  sender         TEXT,
  title          TEXT NOT NULL DEFAULT '',
  body           TEXT NOT NULL DEFAULT '',
  sub_text       TEXT,
  posted_at      TEXT NOT NULL,                   -- when it was said / posted
  received_at    TEXT NOT NULL,                   -- when Kacey got it
  read_at        TEXT,                            -- read in Kacey
  removed_at     TEXT,                            -- gone from the phone
  removed_reason INTEGER,                         -- NotificationListenerService.REASON_*
  -- A login code or a notification the app marked secret is local_only:
  -- shown, but never given to the model.
  sensitivity    TEXT NOT NULL DEFAULT 'cloud_safe'
                 CHECK (sensitivity IN ('cloud_safe','local_only')),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kacey_notification_posted_idx ON kacey_notification (posted_at);
CREATE INDEX IF NOT EXISTS kacey_notification_thread_idx ON kacey_notification (package, kind, conversation, posted_at);
CREATE INDEX IF NOT EXISTS kacey_notification_key_idx ON kacey_notification (android_key) WHERE android_key IS NOT NULL;

/* The photo gallery (gallery.js). The file sits in GALLERY_DIR; this row is
   what Kacey wrote about it and its vector for the search (vectors.js).
   Title, caption and tags are only ever written by the model — the owner
   does not edit them. */
CREATE TABLE IF NOT EXISTS kacey_photo (
  photo_id     TEXT PRIMARY KEY,
  file         TEXT NOT NULL,                     -- in GALLERY_DIR
  thumb        TEXT,                              -- a smaller copy for the grid, when the page made one
  media_type   TEXT NOT NULL,
  bytes        INTEGER NOT NULL DEFAULT 0,
  width        INTEGER,
  height       INTEGER,
  name         TEXT NOT NULL DEFAULT '',          -- the file's own name, as uploaded
  source       TEXT NOT NULL DEFAULT 'gallery' CHECK (source IN ('gallery','chat')),
  status       TEXT NOT NULL DEFAULT 'describing' CHECK (status IN ('describing','ready','failed')),
  error        TEXT,
  title        TEXT NOT NULL DEFAULT '',
  caption      TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '[]',        -- JSON array, shown
  keywords     TEXT NOT NULL DEFAULT '',          -- broader search words, not shown
  embedding    BLOB,                              -- Float32 little-endian
  embed_model  TEXT,
  taken_at     TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kacey_photo_created_idx ON kacey_photo (created_at);

/* Whiteboards (whiteboard.js): one row per named board, the whole document as
   JSON (public/js/core/board.js). Files dropped on a board sit in
   WHITEBOARD_DIR. A deleted board keeps its row for a week, so it can be put
   back. */
CREATE TABLE IF NOT EXISTS kacey_whiteboard (
  board_id     TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  doc          TEXT NOT NULL DEFAULT '{}',
  rev          INTEGER NOT NULL DEFAULT 1,
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kacey_whiteboard_updated_idx ON kacey_whiteboard (updated_at);

/* Lístečky (stickies.js): sticky notes over every page of the desktop. Place
   and size in px from the window's top left; x/y NULL until the note is first
   dragged (the page puts it in the top right corner). A deleted note keeps
   its row for a day, so Vrátit can put it back. */
CREATE TABLE IF NOT EXISTS kacey_sticky (
  sticky_id    TEXT PRIMARY KEY,
  text         TEXT NOT NULL DEFAULT '',
  x            INTEGER,
  y            INTEGER,
  w            INTEGER NOT NULL DEFAULT 240,
  h            INTEGER NOT NULL DEFAULT 180,
  origin       TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','kacey')),
  deleted_at   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

/* Úložiště (storage.js): files moved between the owner's devices. The bytes
   sit in STORAGE_DIR under file_id; this row is the name it came with. A
   deleted file keeps its row and bytes for a day, so Vrátit can put it back. */
CREATE TABLE IF NOT EXISTS kacey_file (
  file_id      TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  media_type   TEXT NOT NULL DEFAULT '',
  bytes        INTEGER NOT NULL DEFAULT 0,
  device       TEXT NOT NULL DEFAULT 'desktop' CHECK (device IN ('desktop','phone','kacey')),
  deleted_at   TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kacey_file_created_idx ON kacey_file (created_at);

/* Hlídač zpráv (watchers.js): "dej vědět, až mi napíše Petr na Instagramu".
   One row per watcher; it fires once, on the first matching notification,
   and its row stays a day after that ("zpráva 14:32"), then goes. The hit
   is what the notification said — who, the app, the text (empty when the
   notification was local_only). */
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

function migrate(h) {
  let taskCols = h.prepare('PRAGMA table_info(kacey_task)').all().map((c) => c.name);
  if (taskCols.includes('task_group')) {
    dropTaskGroups(h);
    taskCols = h.prepare('PRAGMA table_info(kacey_task)').all().map((c) => c.name);
  }
  if (!taskCols.includes('origin')) addTaskGenColumns(h);
  if (!taskCols.includes('tag')) addTaskTags(h);
  /* After the columns exist — on an older table the CREATE in SCHEMA runs
     before this, when there is no source_key yet to index. */
  h.exec(`CREATE UNIQUE INDEX IF NOT EXISTS kacey_task_source_idx
            ON kacey_task (source_key) WHERE source_key IS NOT NULL`);

  /* A routine block's room and teacher (a timetable imported from the
     school's system). Nullable, so existing blocks simply have neither. */
  const routineCols = h.prepare('PRAGMA table_info(kacey_routine_block)').all().map((c) => c.name);
  if (!routineCols.includes('room')) h.exec('ALTER TABLE kacey_routine_block ADD COLUMN room TEXT');
  if (!routineCols.includes('who')) h.exec('ALTER TABLE kacey_routine_block ADD COLUMN who TEXT');
  // ...and its type (přednáška / cvičení / laboratoř). Nullable like the other two.
  if (!routineCols.includes('kind')) h.exec('ALTER TABLE kacey_routine_block ADD COLUMN kind TEXT');

  /* The learning loop (docs/DREAM.md §13) needs when the event started, to
     tell "the evening before" from "an hour before". */
  const propCols = h.prepare('PRAGMA table_info(kacey_proposal)').all().map((c) => c.name);
  if (propCols.length && !propCols.includes('about_start')) h.exec('ALTER TABLE kacey_proposal ADD COLUMN about_start TEXT');
}

/* The tag column on an existing task table, and a first tag for the tasks
   already there — guessed from their text against the starting tags, the same
   guess a new task gets. What nothing fits stays NULL ("Bez štítku"). */
function addTaskTags(h) {
  h.exec('BEGIN IMMEDIATE');
  try {
    h.exec('ALTER TABLE kacey_task ADD COLUMN tag TEXT');
    const set = h.prepare('UPDATE kacey_task SET tag = ? WHERE task_id = ?');
    let n = 0;
    for (const r of h.prepare('SELECT task_id, label FROM kacey_task').all()) {
      const tag = guessTag(r.label, DEFAULT_TAGS);
      if (tag) { set.run(tag, r.task_id); n++; }
    }
    h.exec('COMMIT');
    console.log(`[db] tasks: added tag (${n} tasks tagged by their text)`);
  } catch (err) {
    try { h.exec('ROLLBACK'); } catch { /* the BEGIN never took */ }
    throw err;
  }
}

/* The night routine's columns on an existing task table. ADD COLUMN, not a
   rebuild: every one of them has a default or allows NULL, so existing rows
   simply become 'user' tasks with no source. */
function addTaskGenColumns(h) {
  h.exec('BEGIN IMMEDIATE');
  try {
    for (const col of TASK_GEN_COLUMNS) h.exec(`ALTER TABLE kacey_task ADD COLUMN ${col}`);
    h.exec('COMMIT');
    console.log('[db] tasks: added origin, rule_id, source_key, reason, note');
  } catch (err) {
    try { h.exec('ROLLBACK'); } catch { /* the BEGIN never took */ }
    throw err;
  }
}

/* Tasks used to sit in a fixed group — overdue, today, this week — written
   when the task was made and never moved again, so a "today" task was still
   "today" a week later. The group becomes the date it meant on the day this
   runs (today; yesterday for overdue; Sunday for this week), and the column
   goes. SQLite cannot drop a column with a CHECK on it, so the table is
   rebuilt: new table, copy, swap — inside one transaction. */
function dropTaskGroups(h) {
  h.exec('BEGIN IMMEDIATE');
  try {
    const rows = h.prepare('SELECT * FROM kacey_task').all();
    h.exec(taskTable('kacey_task_next'));
    const insert = h.prepare(
      `INSERT INTO kacey_task_next
         (task_id, label, meta, done, due_at, duration_min, sensitivity, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      let due = null;
      try { due = normalizeDue(r.due_at); } catch { /* unreadable: fall back to the group */ }
      insert.run(
        r.task_id, r.label, r.meta, r.done,
        due || dueFromGroup(r.task_group, new Date(), LOGICAL_DAY_START_HOUR),
        r.sensitivity, r.sort_order, r.created_at, r.updated_at,
      );
    }
    h.exec('DROP TABLE kacey_task');
    h.exec('ALTER TABLE kacey_task_next RENAME TO kacey_task');
    h.exec('CREATE INDEX IF NOT EXISTS kacey_task_due_idx ON kacey_task (due_at)');
    h.exec('COMMIT');
    console.log(`[db] tasks: fixed groups became due dates (${rows.length} rows)`);
  } catch (err) {
    try { h.exec('ROLLBACK'); } catch { /* the BEGIN never took */ }
    throw err;
  }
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
