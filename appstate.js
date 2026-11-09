/**
 * Kacey — the application document.
 *
 * Everything the interface owns but klaus_memory does not: journal
 * entries, timer presets, and the controller's switches.
 * Tasks, their checklists and tags are the tasks plugin's (plugins/tasks);
 * the weekly routine and its concrete days are the routine plugin's
 * (plugins/routine). get() still lists both, through tasks-shim.js and
 * routine-shim.js, for the Kacey 1 code that reads the document (SHIM until
 * night-and-morning cutover).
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

import { HERE, MORNING_ITEMS } from './config.js';
import { normalizeChecklist } from './public/js/core/checklist.js';
import { open, transact, kvGet, kvSet, now, close } from './db.js';
import { DEFAULT_VOLUME, clampVolume, validVolume } from './public/js/core/voicevolume.js';
import { importFromSettings as importStickies } from './stickies.js';
import { tasksService } from './tasks-shim.js';   // SHIM until night-and-morning cutover
import { routineService, routineWeek } from './routine-shim.js';   // SHIM until night-and-morning cutover

/** The JSON document this replaced. Imported once, then renamed aside. */
export const LEGACY_STATE_PATH =
  process.env.KACEY_STATE_PATH || path.join(HERE, 'data', 'app-state.json');

/** Sections a client may replace. Anything else is refused. */
export const SECTIONS = ['journal', 'timers', 'settings', 'morning'];

const DEFAULT_SETTINGS = {
  hue: 193,
  wakeMin: 405,
  briefPrompt: 'Shrň mi den. Mluv, drž se pod třemi minutami, začni tím, co se pohnulo nebo je po termínu.',
  injected: { cal: true, tasks: true, weather: true, mail: false },
  sources: { cal_osobni: true, cal_prace: true, cal_rodina: true, mail: false, health: true, lights: true, music: true },
  memory: { people: true, work: true, health: true, journal: true, dreams: false },
  calOn: {},
  tools: {},
  // How loud Kacey's own voice is, 0–100 (Controller → Hlas; app_voice_volume).
  ttsVolume: DEFAULT_VOLUME,
};

/* Settings as stored. The task tags are the tasks plugin's (section taskTags):
   a Kacey 1 copy in here (settings.taskTags) was imported by its migration and
   is dropped from the stored settings at the next save. */
function normalizeSettings(value) {
  const next = { ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}) };
  delete next.taskTags;
  /* The sticky notes have their own table (stickies.js). Notes the draft kept
     here move across first; a page still holding settings.stickies must not
     write them back. */
  importStickies();
  delete next.stickies;
  /* Kacey's volume has its own door (setVoiceVolume): a settings save keeps
     the stored one, so a page that loaded before she was turned down cannot
     turn her back up by toggling something else. */
  const kept = kvGet('settings', {}) || {};
  for (const key of VOLUME_KEYS) {
    if (key in kept) next[key] = kept[key];
    else delete next[key];
  }
  return next;
}

const VOLUME_KEYS = ['ttsVolume', 'ttsVolumeBy', 'ttsVolumeAt'];

/** How loud Kacey's voice is: { percent, by, at } (public/js/core/voicevolume.js). */
export function voiceVolume() {
  const s = { ...DEFAULT_SETTINGS, ...kvGet('settings', {}) };
  return { percent: clampVolume(s.ttsVolume), by: s.ttsVolumeBy || null, at: s.ttsVolumeAt || null };
}

/**
 * Set Kacey's volume — the Controller's slider (by 'owner') or her own
 * app_voice_volume (by 'kacey'). A number 0–100, put on the 5 % grid;
 * anything else throws. Returns voiceVolume() as stored.
 */
export function setVoiceVolume(percent, { by = 'owner' } = {}) {
  importLegacyOnce();
  if (!validVolume(percent)) throw new Error('Hlasitost musí být číslo 0–100.');
  kvSet('settings', {
    ...kvGet('settings', {}),
    ttsVolume: clampVolume(percent),
    ttsVolumeBy: by === 'kacey' ? 'kacey' : 'owner',
    ttsVolumeAt: new Date().toISOString(),
  });
  return voiceVolume();
}

const DEFAULT_PRESETS = [
  { label: 'Pomodoro', secs: 1500 },
  { label: 'Krátká pauza', secs: 300 },
  { label: 'Steak, každá strana', secs: 240 },
  { label: 'Pračka', secs: 3300 },
  { label: 'Šlofík', secs: 1200 },
];

/* ---- reading ------------------------------------------------------------- */


function readJournal() {
  const entries = open().prepare(
    'SELECT * FROM kacey_journal_entry ORDER BY created_at',
  ).all().map((r) => {
    let tags = [];
    try { tags = JSON.parse(r.tags); } catch { tags = []; }
    return {
      id: r.entry_id,
      created: r.created_at,
      updated: r.updated_at,
      title: r.title,
      text: r.body,
      tags,
      unfinished: !!r.unfinished,
    };
  });
  return { entries };
}

/* ---- writing ------------------------------------------------------------- */


function writeJournal(value) {
  const stamp = now();
  const entries = (value && Array.isArray(value.entries)) ? value.entries : [];
  transact((h) => {
    h.prepare('DELETE FROM kacey_journal_entry').run();
    const insert = h.prepare(
      `INSERT INTO kacey_journal_entry
         (entry_id, title, body, tags, unfinished, sensitivity, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const e of entries) {
      insert.run(
        String(e.id || ('j' + Date.now())),
        String(e.title || ''),
        String(e.text || ''),
        JSON.stringify(Array.isArray(e.tags) ? e.tags : []),
        e.unfinished ? 1 : 0,
        e.sensitivity === 'cloud_safe' ? 'cloud_safe' : 'local_only',
        String(e.created || stamp),
        String(e.updated || stamp),
      );
    }
  });
}

/* ---- the morning checklist ----------------------------------------------- */

/** The morning checklist (public/js/core/checklist.js): kv `morning.checklist`,
    or config's MORNING_ITEMS until somebody edits it. */
export function morningChecklist() {
  return normalizeChecklist(kvGet('morning.checklist', null), { items: MORNING_ITEMS, once: [] });
}

/* ---- the document -------------------------------------------------------- */

export function get() {
  importLegacyOnce();
  const { taskTags: _tags, ...settings } = { ...DEFAULT_SETTINGS, ...kvGet('settings', {}) };
  const tasks = tasksService();   // SHIM until night-and-morning cutover
  return {
    version: 2,
    // Read-only copies for Kacey 1 readers (dream.js, app_read, /api/next);
    // GET /api/app takes the live ones from the plugin's app sections.
    tasks: tasks ? tasks.list() : [],
    checklists: tasks ? tasks.checklists() : {},
    journal: readJournal(),
    // SHIM until night-and-morning cutover: the routine plugin's week (routine.v1).
    routine: routineWeek(),
    timers: { presets: kvGet('timers.presets', DEFAULT_PRESETS) },
    settings,
    morning: morningChecklist(),
  };
}

export function setSection(name, value) {
  if (!SECTIONS.includes(name)) throw new Error(`unknown section "${name}"`);
  importLegacyOnce();

  switch (name) {
    case 'journal': writeJournal(value); break;
    case 'timers': kvSet('timers.presets', (value && value.presets) || []); break;
    case 'settings': kvSet('settings', normalizeSettings(value)); break;
    case 'morning': kvSet('morning.checklist', normalizeChecklist(value, morningChecklist())); break;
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
    // SHIM until night-and-morning cutover: tasks (and their lists) go to the tasks plugin.
    if (Array.isArray(doc.tasks)) tasksService()?.replace(doc.tasks);
    if (doc.checklists) tasksService()?.setChecklists(doc.checklists);
    if (doc.journal) writeJournal(doc.journal);
    if (doc.routine) routineService()?.write(doc.routine);   // SHIM: the routine plugin's
    if (doc.timers && Array.isArray(doc.timers.presets)) kvSet('timers.presets', doc.timers.presets);
    if (doc.settings) kvSet('settings', doc.settings);
    kvSet('migrated.from_json', true);

    const aside = LEGACY_STATE_PATH + '.migrated';
    renameSync(LEGACY_STATE_PATH, aside);
    console.log(
      `[kacey] imported ${LEGACY_STATE_PATH} into SQLite ` +
      `(${(doc.tasks || []).length} tasks, ${((doc.journal || {}).entries || []).length} journal entries); ` +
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
