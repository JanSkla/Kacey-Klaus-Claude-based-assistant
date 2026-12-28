// night-and-morning tests' rig: a workspace inside the repo with the plugins
// the night needs (tasks, routine, calendar — copied from plugins/), a
// klaus.db with klaus_memory's calendar_event table, and a booted skeleton.
// With `withNight` the plugin itself is copied in too (the PluginHost test);
// without it, the tests build the night's store / dream / morning on the real
// tasks.v1 / routine.v1 / calendar.v1 services and a ctx.db-shaped handle on
// kacey.db with the plugin's own schema (the Kacey 1 tests' shape).
// Files starting with '_' are not run by run-all.mjs.

import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, rmdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN = path.resolve(HERE, '..');
let repo = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') repo = path.resolve(PLUGIN, '..', '..', '..');
export const REPO = repo;

const helpers = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);
const coreDb = await import(pathToFileURL(path.join(REPO, 'core', 'db.js')).href);
export const { boot, j } = helpers;

export const CAL_COLS = `event_id TEXT PRIMARY KEY, title TEXT, starts_at TEXT, ends_at TEXT, sensitivity TEXT, source TEXT,
  source_meta TEXT, external_uid TEXT, origin TEXT, sync_state TEXT, sync_error TEXT, updated_at TEXT`;

/** A workspace; `klaus(db)` fills klaus.db before the skeleton opens it. */
export function workspace(name, { withNight = false, klaus } = {}) {
  const root = path.join(HERE, '.tmp', `${name}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  const pluginsDir = path.join(root, 'plugins');
  mkdirSync(pluginsDir, { recursive: true });
  const copy = (from, id) => {
    for (const part of readdirSync(from)) if (part !== 'test') cpSync(path.join(from, part), path.join(pluginsDir, id, part), { recursive: true });
  };
  for (const id of ['tasks', 'routine', 'calendar']) copy(path.join(REPO, 'plugins', id), id);
  if (withNight) copy(PLUGIN, 'night-and-morning');
  const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };
  const cal = new DatabaseSync(ws.klausDb);
  cal.exec(`CREATE TABLE calendar_event (${CAL_COLS})`);
  if (klaus) klaus(cal);
  ws.cal = cal;
  ws.cleanup = () => {
    try { cal.close(); } catch { /* closed */ }
    try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
    try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
  };
  return ws;
}

/** One calendar row, klaus_memory's shape. */
export function addEvent(cal, id, title, startsAt, endsAt, sensitivity = 'cloud_safe', source = 'osobní') {
  cal.prepare(`INSERT INTO calendar_event (event_id, title, starts_at, ends_at, sensitivity, source, source_meta, external_uid, origin, sync_state, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, '{}', NULL, 'google', 'synced', ?)`).run(id, title, startsAt, endsAt, sensitivity, source, new Date().toISOString());
}

/**
 * The plugin's own tables in kacey.db (its .sql migrations, prefix
 * p_night_and_morning_) and a ctx.db-shaped handle on them, plus a Map kv —
 * what the night's factories take.
 */
export function nightDb(skel) {
  const k = skel.host.kdb;
  const prefix = coreDb.tablePrefix('night-and-morning');
  const db = coreDb.makePluginDb(k, { prefix, guard: coreDb.makeGuard(prefix, () => [], 'test'), who: 'test' });
  const dir = path.join(PLUGIN, 'migrations');
  const fresh = !db.get(`SELECT 1 AS x FROM sqlite_master WHERE name = ?`, prefix + 'ruleset');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    const sql = readFileSync(path.join(dir, f), 'utf8').replace(/\{\{t:([A-Za-z0-9_]+)\}\}/g, (_m, n) => prefix + n);
    if (fresh) db.exec(sql);
  }
  const map = new Map();
  const kv = {
    get: (key, fallback = null) => (map.has(key) ? JSON.parse(map.get(key)) : fallback),
    set: (key, v) => { map.set(key, JSON.stringify(v)); },
    delete: (key) => { map.delete(key); },
    keys: (pre = '') => [...map.keys()].filter((key) => key.startsWith(pre)),
  };
  return { db, kv };
}

/** The live services of the copied plugins, as the night's store takes them. */
export function services(skel, { sources = () => ({}) } = {}) {
  const use = (name) => () => (skel.services.has(name) ? skel.services.use(name) : null);
  return { tasks: use('tasks.v1'), calendar: use('calendar.v1'), routine: use('routine.v1'), sources };
}

export function runner() {
  let passed = 0;
  return {
    async test(name, fn) {
      try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
    },
    done(label) { console.log(`${label}: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`); },
  };
}

export { existsSync };
