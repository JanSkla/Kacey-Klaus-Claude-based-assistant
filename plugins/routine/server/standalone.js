/* =========================================================================
   routine — a store outside the skeleton: an in-memory node:sqlite database
   with this plugin's schema (migrations/*.sql) and a Map for kv.

   For the plugin's own unit tests, and for the Kacey 1 shim (root
   routine-shim.js, "SHIM until night-and-morning cutover") when nothing
   bound the live routine.v1 service — the legacy night-run tests run
   without a skeleton. Never used by a running server.
   ========================================================================= */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import { createRoutineStore } from './days.js';

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export function openStandalone({ changed, now, startHour = 4 } = {}) {
  const raw = new DatabaseSync(':memory:');
  const t = (name) => 'p_routine_' + name;
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    raw.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8').replace(/\{\{t:([A-Za-z0-9_]+)\}\}/g, (_m, n) => t(n)));
  }
  let depth = 0;
  const db = {
    t,
    exec: (sql) => raw.exec(sql),
    prepare: (sql) => raw.prepare(sql),
    get: (sql, ...p) => raw.prepare(sql).get(...p),
    all: (sql, ...p) => raw.prepare(sql).all(...p),
    run: (sql, ...p) => raw.prepare(sql).run(...p),
    transaction(fn) {
      const sp = `sp${depth}`;
      raw.exec(depth ? `SAVEPOINT ${sp}` : 'BEGIN IMMEDIATE');
      depth++;
      try {
        const r = fn();
        depth--;
        raw.exec(depth ? `RELEASE ${sp}` : 'COMMIT');
        return r;
      } catch (e) {
        depth--;
        try { raw.exec(depth ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK'); } catch { /* gone */ }
        throw e;
      }
    },
  };
  const map = new Map();
  const kv = {
    get: (k, fallback = null) => (map.has(k) ? JSON.parse(map.get(k)) : fallback),
    set: (k, v) => { map.set(k, JSON.stringify(v)); },
    delete: (k) => { map.delete(k); },
    keys: (pre = '') => [...map.keys()].filter((k) => k.startsWith(pre)),
  };
  const store = createRoutineStore({ db, kv, startHour, ...(changed ? { changed } : {}), ...(now ? { now } : {}) });
  return { store, db, kv, raw, close: () => { try { raw.close(); } catch { /* closed */ } } };
}
