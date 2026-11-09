// The calendar store outside the skeleton, for the unit tests: an in-memory
// node:sqlite database with this plugin's schema (migrations/*.sql), a Map
// for kv, and a throwaway klaus.db with klaus_memory's calendar_event table.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import { createCalendarStore } from '../server/store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = path.join(HERE, '..', 'migrations');

export const CAL_SCHEMA = `CREATE TABLE IF NOT EXISTS calendar_event (
  event_id TEXT PRIMARY KEY, title TEXT, starts_at TEXT NOT NULL, ends_at TEXT,
  origin TEXT, sync_state TEXT, sensitivity TEXT, sync_error TEXT, source TEXT,
  source_meta TEXT, updated_at TEXT, external_uid TEXT)`;

export function memoryDb(file = ':memory:') {
  const m = new DatabaseSync(file);
  m.exec(CAL_SCHEMA);
  const ins = m.prepare(`INSERT INTO calendar_event (event_id, title, starts_at, ends_at, source, source_meta, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'x')`);
  return { db: m, add: (id, title, s, e = null, source = 'osobní', meta = null) => ins.run(id, title, s, e, source, meta) };
}

export function rig(opts = {}) {
  const raw = new DatabaseSync(':memory:');
  const t = (name) => 'p_calendar_' + name;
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
  const mem = opts.memory || memoryDb();
  const store = createCalendarStore({ db, kv, memory: () => mem.db, ...opts.store });
  return { store, db, kv, raw, mem, close() { try { raw.close(); } catch { /* closed */ } try { mem.db.close(); } catch { /* closed */ } } };
}
