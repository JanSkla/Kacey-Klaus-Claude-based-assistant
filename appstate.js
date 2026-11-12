/**
 * Kacey — the application document.
 *
 * Everything the interface owns but klaus_memory does not: the controller's
 * switches. Timer presets are the timers plugin's (plugins/timers; app
 * section `timers`). The journal is the journal plugin's
 * (plugins/journal, kacey.db p_journal_entry; app section `journal`).
 * Tasks, their checklists and tags are the tasks plugin's (plugins/tasks);
 * the weekly routine and its concrete days are the routine plugin's
 * (plugins/routine); the morning checklist (section `morning`), the night's
 * settings (settings.night / .injected / .briefPrompt) are the
 * night-and-morning plugin's (plugins/night-and-morning). GET /api/app takes
 * their sections from the plugins (server.js). What is left here is the
 * Controller's settings document.
 * The calendar is NOT here — that is klaus_memory's, read through /api/calendar.
 *
 * Stored in SQLite, in klaus_memory's database file, in tables prefixed
 * `kacey_` (see db.js for why that is safe). It used to be a JSON file; the
 * import below moves an existing one across on first boot and then leaves it
 * alone.
 *
 * The shape this module hands out has not changed with the storage. Callers —
 * the HTTP layer, Kacey's own tools, the browser — still see one document with
 * named sections, because that is the shape the interface thinks in. The
 * translation between that and rows lives here and nowhere else.
 *
 * Writes are immediate rather than debounced. A JSON document had to be written
 * whole, so batching was worth it; a row update is cheap enough that the
 * debounce only bought a window in which a crash lost the last edit.
 */

import { readFileSync, renameSync, existsSync } from 'node:fs';
import path from 'node:path';

import { HERE } from './config.js';
import { open, kvGet, kvSet, close } from './db.js';

/** The JSON document this replaced. Imported once, then renamed aside. */
export const LEGACY_STATE_PATH =
  process.env.KACEY_STATE_PATH || path.join(HERE, 'data', 'app-state.json');

/** Sections a client may replace. Anything else is refused. */
export const SECTIONS = ['settings'];

const DEFAULT_SETTINGS = {
  hue: 193,
  wakeMin: 405,
  /* briefPrompt and injected (the Brief view's) are the night-and-morning
     plugin's settings now; its migration took the Kacey 1 values. */
  sources: { cal_osobni: true, cal_prace: true, cal_rodina: true, mail: false, health: true, lights: true, music: true },
  memory: { people: true, work: true, health: true, journal: true, dreams: false },
  calOn: {},
  tools: {},
  /* How loud Kacey's own voice is (Kacey 1 ttsVolume) is the voice plugin's
     (plugins/voice, kv `volume`; its migration took the Kacey 1 value). */
};

/* Settings as stored. The task tags are the tasks plugin's (section taskTags):
   a Kacey 1 copy in here (settings.taskTags) was imported by its migration and
   is dropped from the stored settings at the next save. */
function normalizeSettings(value) {
  const next = { ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}) };
  delete next.taskTags;
  /* The sticky notes are the stickies plugin's (its migration took in a
     Kacey 1 draft's settings.stickies); a page still holding settings.stickies
     must not write them back. */
  delete next.stickies;
  /* Kacey's volume is the voice plugin's now (plugins/voice): a page still
     holding settings.ttsVolume* must not write it back here. */
  for (const key of VOLUME_KEYS) delete next[key];
  return next;
}

const VOLUME_KEYS = ['ttsVolume', 'ttsVolumeBy', 'ttsVolumeAt'];

/* ---- reading ------------------------------------------------------------- */


/* ---- writing ------------------------------------------------------------- */


/* ---- the document -------------------------------------------------------- */

export function get() {
  importLegacyOnce();
  const { taskTags: _tags, ttsVolume: _v, ttsVolumeBy: _vb, ttsVolumeAt: _va, ...settings } = { ...DEFAULT_SETTINGS, ...kvGet('settings', {}) };
  // tasks, checklists, routine, morning, …: the plugins' app sections (GET /api/app in server.js).
  return {
    version: 2,
    settings,
  };
}

export function setSection(name, value) {
  if (!SECTIONS.includes(name)) throw new Error(`unknown section "${name}"`);
  importLegacyOnce();

  switch (name) {
    case 'settings': kvSet('settings', normalizeSettings(value)); break;
    default: break;
  }
  return get()[name];
}

/* ---- the one-time import ------------------------------------------------- */

let importChecked = false;

/**
 * Move an existing JSON document into the tables, once.
 *
 * Marked in the database rather than by the file's absence, so a restored
 * backup of app-state.json cannot silently overwrite newer rows. The file is
 * renamed aside afterwards rather than deleted — it is the only copy of
 * somebody's journal until they are sure this worked.
 */
function importLegacyOnce() {
  if (importChecked) return;
  importChecked = true;

  open();
  if (kvGet('migrated.from_json', false)) return;
  if (!existsSync(LEGACY_STATE_PATH)) { kvSet('migrated.from_json', true); return; }

  let doc;
  try {
    doc = JSON.parse(readFileSync(LEGACY_STATE_PATH, 'utf8'));
  } catch (err) {
    console.warn(`[kacey] could not read ${LEGACY_STATE_PATH} (${err.message}); starting empty`);
    kvSet('migrated.from_json', true);
    return;
  }

  try {
    /* doc.tasks, doc.checklists, doc.routine, doc.journal, doc.timers: their
       plugins' now — a pre-SQLite app-state.json (Kacey before 1.0) keeps
       them in the .migrated file; the plugins import from klaus.db only. */
    if (Array.isArray(doc.tasks) && doc.tasks.length) console.warn(`[kacey] ${LEGACY_STATE_PATH}: ${doc.tasks.length} tasks and the routine stay in the .migrated file (the tasks / routine plugins import from klaus.db)`);
    // doc.timers: the presets are the timers plugin's now; a pre-SQLite app-state.json keeps them in the .migrated file.
    if (doc.settings) kvSet('settings', doc.settings);
    kvSet('migrated.from_json', true);

    const aside = LEGACY_STATE_PATH + '.migrated';
    renameSync(LEGACY_STATE_PATH, aside);
    console.log(
      `[kacey] imported ${LEGACY_STATE_PATH} into SQLite ` +
      `(${(doc.tasks || []).length} tasks); ` +
      `the file is kept at ${aside}`,
    );
  } catch (err) {
    console.warn(`[kacey] import of ${LEGACY_STATE_PATH} failed: ${err.message}`);
  }
}

/* ---- tools --------------------------------------------------------------- */

/**
 * Seed the tool list from the server's allow-list, so the controller shows the
 * tools this build actually exposes. Existing choices win.
 *
 * Only the allow-list. The disallowed built-ins are policy, not preference:
 * they are refused in server.js whatever this document says, so offering a
 * switch for them would be a switch that lies.
 */
export function seedTools(allowed = []) {
  const settings = { ...DEFAULT_SETTINGS, ...kvGet('settings', {}) };
  const tools = { ...settings.tools };
  let changed = false;

  for (const name of allowed) if (!(name in tools)) { tools[name] = true; changed = true; }
  // Drop anything the server no longer offers — a dead switch is worse than a
  // missing one.
  for (const name of Object.keys(tools)) {
    if (!allowed.includes(name)) { delete tools[name]; changed = true; }
  }
  if (changed) kvSet('settings', { ...settings, tools });
  return tools;
}

/** Is a tool allowed right now? Consulted before the agent is given the list. */
export function toolAllowed(name) {
  const settings = { ...DEFAULT_SETTINGS, ...kvGet('settings', {}) };
  return settings.tools[name] !== false;
}

/** Nothing is buffered any more, but shutdown still calls this. */
export function flushNow() { close(); }
