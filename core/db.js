/**
 * Kacey 2 — kacey.db (SKELETON-API.md §4.1, DECISIONS D4).
 *
 * Kacey's own database, separate from klaus_memory's klaus.db. It holds the
 * core tables (core_kv, core_plugin, core_migration, core_layout, core_secret, core_chat)
 * and every plugin's namespaced tables p_<id>_<name>.
 *
 * klaus.db is opened here only READ-ONLY (openLegacy) — for plugin migrations
 * that import Kacey 1 rows, the core's own import (002_legacy_core: the
 * settings and the conversation list) and for ctx.memoryDb. klaus_memory owns
 * that file; nothing in Kacey 2 writes it.
 *
 * node:sqlite is synchronous, so a transaction is a plain BEGIN … COMMIT on
 * the one shared connection; nested calls become SAVEPOINTs. An async fn
 * passed to transaction() works, but anything else writing during its awaits
 * lands in the same transaction — keep transaction bodies synchronous.
 */

import { DatabaseSync, constants as SQL } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { CORE_SETTINGS_KEY, legacyCoreSettings } from './settings.js';

const nowIso = () => new Date().toISOString();

/* Core schema, as forward-only migrations recorded under plugin 'core'. Add a
   new entry to change the schema; never edit an applied one. */
export const CORE_MIGRATIONS = [
  {
    name: '001_core',
    sql: `
CREATE TABLE IF NOT EXISTS core_kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS core_plugin (
  id           TEXT PRIMARY KEY,           -- '<id>' or '<id>@candidate'
  enabled      INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  version      TEXT,
  status       TEXT,
  error        TEXT,
  installed_at TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'bundled' CHECK (source IN ('bundled','imported','built')),
  candidate_of TEXT,
  failures     INTEGER NOT NULL DEFAULT 0,  -- consecutive start failures (3 = auto-disable)
  granted      TEXT,                        -- JSON array of capabilities the owner ticked (imported)
  updated_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS core_migration (
  plugin     TEXT NOT NULL,
  name       TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (plugin, name)
);
CREATE TABLE IF NOT EXISTS core_layout (
  role       TEXT PRIMARY KEY,
  layout     TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS core_secret (
  plugin     TEXT NOT NULL,
  name       TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plugin, name)
);`,
  },
  {
    /* Kacey 1 -> 2: what the core keeps of klaus.db's kacey_kv (read only):
       the Controller's settings that are no plugin's (core/settings.js
       legacyCoreSettings) and the conversation history list. Runs once, also
       without a klaus.db (then it only records itself). */
    name: '002_legacy_core',
    up(k, { legacy }) {
      if (!legacy || !hasTable(legacy, 'kacey_kv')) return;
      const kv = (key) => {
        const row = legacy.prepare('SELECT value FROM kacey_kv WHERE key = ?').get(key);
        if (!row) return null;
        try { return JSON.parse(row.value); } catch { return null; }
      };
      const settings = legacyCoreSettings(kv('settings'));
      if (settings && k.kvGet(CORE_SETTINGS_KEY, null) == null) k.kvSet(CORE_SETTINGS_KEY, settings);
      const chats = kv('chat.sessions');
      if (Array.isArray(chats) && chats.length && k.kvGet('chat.sessions', null) == null) k.kvSet('chat.sessions', chats);
    },
  },
  {
    /* The conversation list is records, so it gets a table (KC 2.0.19). The kv
       text stays, unread, so that the version before can still be started. */
    name: '003_chats',
    sql: `
CREATE TABLE core_chat (
  session_id TEXT PRIMARY KEY,             -- the Agent SDK's session
  title      TEXT NOT NULL DEFAULT '',     -- the first message, 80 characters
  count      INTEGER NOT NULL DEFAULT 0,   -- messages, both sides
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX core_chat_updated_idx ON core_chat (updated_at);`,
    up(k) {
      const chats = k.kvGet('chat.sessions', null);
      if (!Array.isArray(chats)) return;
      const ins = k.db.prepare('INSERT OR IGNORE INTO core_chat (session_id, title, count, started_at, updated_at) VALUES (?, ?, ?, ?, ?)');
      for (const c of chats) {
        if (!c || !c.id) continue;
        const at = String(c.updated_at || c.started_at || nowIso());
        ins.run(String(c.id), String(c.title || ''), Number(c.count) || 0, String(c.started_at || at), at);
      }
    },
  },
];

/**
 * Open kacey.db, set WAL + busy_timeout, run core migrations (`legacy`: the
 * read-only klaus.db handle for the Kacey 1 import, or null).
 * Returns the shared handle the whole skeleton uses:
 *   { db, file, kvGet, kvSet, kvDelete, kvKeys, transaction, snapshot, close }
 */
export function openKaceyDb(file, { legacy = null } = {}) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');

  const k = { db, file, depth: 0 };

  k.transaction = (fn) => {
    const outer = k.depth === 0;
    const sp = `core_sp_${k.depth}`;
    db.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
    k.depth++;
    const finish = (ok) => {
      k.depth--;
      if (ok) db.exec(outer ? 'COMMIT' : `RELEASE ${sp}`);
      else {
        try { db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`); } catch { /* already rolled back */ }
      }
    };
    let r;
    try { r = fn(); } catch (e) { finish(false); throw e; }
    if (r && typeof r.then === 'function') {
      return r.then((v) => { finish(true); return v; }, (e) => { finish(false); throw e; });
    }
    finish(true);
    return r;
  };

  /* core_migration and core_kv may not exist yet on the first run; the kv
     statements below are prepared before the migrations run. */
  db.exec(`CREATE TABLE IF NOT EXISTS core_migration (plugin TEXT NOT NULL, name TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (plugin, name))`);
  db.exec(`CREATE TABLE IF NOT EXISTS core_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`);

  const sGet = db.prepare('SELECT value FROM core_kv WHERE key = ?');
  const sSet = db.prepare(`INSERT INTO core_kv (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
  const sDel = db.prepare('DELETE FROM core_kv WHERE key = ?');
  const sKeys = db.prepare('SELECT key, length(value) AS bytes FROM core_kv WHERE substr(key, 1, ?) = ? ORDER BY key');

  k.kvGet = (key, fallback = null) => {
    const row = sGet.get(String(key));
    if (!row) return fallback;
    try { return JSON.parse(row.value); } catch { return fallback; }
  };
  k.kvSet = (key, value) => {
    if (value === undefined) { sDel.run(String(key)); return; }
    sSet.run(String(key), JSON.stringify(value), nowIso());
  };
  k.kvDelete = (key) => { sDel.run(String(key)); };
  /** [{ key, bytes }] of every key starting with prefix ('' = all). */
  k.kvKeys = (prefix = '') => sKeys.all(prefix.length, prefix);

  // core migrations (SQL, or up(k, { legacy }) for the Kacey 1 import)
  const done = new Set(db.prepare(`SELECT name FROM core_migration WHERE plugin = 'core'`).all().map((r) => r.name));
  for (const m of CORE_MIGRATIONS) {
    if (done.has(m.name)) continue;
    k.transaction(() => {
      if (m.sql) db.exec(m.sql);
      if (typeof m.up === 'function') m.up(k, { legacy });
      db.prepare(`INSERT INTO core_migration (plugin, name, applied_at) VALUES ('core', ?, ?)`).run(m.name, nowIso());
    });
  }

  k.snapshot = (dir) => snapshot(k, dir);
  k.close = () => { try { db.close(); } catch { /* closed */ } };
  return k;
}

/**
 * VACUUM INTO <dir>/kacey-<ts>.db. Keeps the newest `keep` snapshots.
 * Returns the snapshot path, or null for an in-memory db.
 */
export function snapshot(k, dir, keep = 10) {
  if (!k || k.file === ':memory:' || !dir) return null;
  mkdirSync(dir, { recursive: true });
  const ts = nowIso().replace(/[:.]/g, '-');
  let file = path.join(dir, `kacey-${ts}.db`);
  for (let i = 1; existsSync(file); i++) file = path.join(dir, `kacey-${ts}-${i}.db`);
  k.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  try {
    const old = readdirSync(dir).filter((f) => /^kacey-.*\.db$/.test(f))
      .map((f) => ({ f, t: statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const o of old.slice(keep)) rmSync(path.join(dir, o.f), { force: true });
  } catch { /* pruning is best effort */ }
  return file;
}

/** Read-only handle on klaus.db, or null when it does not exist / cannot open. */
export function openLegacy(file) {
  if (!file || file === ':memory:' || !existsSync(file)) return null;
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA busy_timeout = 5000;');
    return db;
  } catch {
    return null;
  }
}

/** True when the (legacy) db has a table of that name. */
export function hasTable(db, name) {
  if (!db) return false;
  return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
}

// ---------------------------------------------------------------------------
// Plugin namespaces
// ---------------------------------------------------------------------------

/** 'tasks' -> 'p_tasks_' ; candidate -> 'p_tasks__cand_' ; 'web-search' -> 'p_web_search_'. */
export function tablePrefix(id, candidate = false) {
  const base = 'p_' + String(id).replace(/-/g, '_');
  return candidate ? `${base}__cand_` : `${base}_`;
}

const GUARD_RE = /\b(kacey_\w+|core_\w+|p_\w+)/gi;

/* One pass over the SQL, so that a quote inside a comment, or "--" inside a
   quoted name, cannot hide what follows: strings, quoted names, comments. */
const TOKEN_RE = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g;
const isComment = (s) => s.startsWith('--') || s.startsWith('/*');
const withoutComments = (sql) => String(sql).replace(TOKEN_RE, (s) => (isComment(s) ? ' ' : s));

/**
 * The table guard. Any SQL naming kacey_* / core_* or another plugin's p_*
 * throws. `forbidden()` returns prefixes that start with ours but belong to
 * someone else (a longer plugin id, our own candidate namespace).
 */
export function makeGuard(prefix, forbidden = () => [], who = prefix) {
  return (sql) => {
    /* Comments are not SQL: a migration saying where its data came from in
       Kacey 1 ("-- was kacey_kv") must not trip the guard. Strings and quoted
       names are kept, so a quoted table name is still caught. The SQLite authorizer
       (withPluginAuthorizer) remains the real enforcement. */
    for (const m of withoutComments(sql).matchAll(GUARD_RE)) {
      const n = m[1].toLowerCase();
      if (n.startsWith(prefix) && !forbidden().some((f) => n.startsWith(f))) continue;
      const err = new Error(`[${who}] SQL sahá mimo jmenný prostor pluginu: ${m[1]}`);
      err.code = 'NAMESPACE';
      throw err;
    }
  };
}

const PRAGMA_READ = new Set(['table_info', 'table_xinfo', 'index_list', 'index_info', 'index_xinfo', 'foreign_key_list']);
const STATEMENT_RE = /\b(ATTACH|DETACH|VACUUM|PRAGMA)\b/i;
const PRAGMA_CALL_RE = /^\s*PRAGMA\s+(\w+)\s*\(\s*(['"]?)(\w+)\2\s*\)\s*;?\s*$/i;

function namespaceError(who, what) {
  const err = new Error(`[${who}] SQL sahá mimo jmenný prostor pluginu: ${what}`);
  err.code = 'NAMESPACE';
  return err;
}

/**
 * Run fn (synchronous prepare/exec) under an SQLite authorizer that denies
 * ATTACH / DETACH (VACUUM INTO is an ATTACH too), any database other than
 * main/temp, and every PRAGMA except a read-only allow-list naming the
 * plugin's own tables. The lexical guard cannot see these (they name no
 * table). Node 22 (kaceybody) has no setAuthorizer: there a check of the SQL
 * text stands in, with the same allow-list.
 */
export function withPluginAuthorizer(k, prefix, who, sql, fn) {
  const db = k.db;
  if (typeof db.setAuthorizer !== 'function') {
    const own = PRAGMA_CALL_RE.exec(withoutComments(sql));
    if (own && PRAGMA_READ.has(own[1].toLowerCase()) && own[3].toLowerCase().startsWith(prefix)) return fn();
    const m = STATEMENT_RE.exec(String(sql).replace(TOKEN_RE, ' '));
    if (m) throw namespaceError(who, m[0].toUpperCase());
    return fn();
  }
  let denied = null;
  db.setAuthorizer((action, a1, a2, dbName) => {
    if (dbName && dbName !== 'main' && dbName !== 'temp') { denied = `databáze ${dbName}`; return SQL.SQLITE_DENY; }
    if (action === SQL.SQLITE_ATTACH || action === SQL.SQLITE_DETACH) { denied = 'ATTACH/DETACH/VACUUM'; return SQL.SQLITE_DENY; }
    if (action === SQL.SQLITE_PRAGMA) {
      const name = String(a1 || '').toLowerCase();
      if (PRAGMA_READ.has(name) && a2 && String(a2).toLowerCase().startsWith(prefix)) return SQL.SQLITE_OK;
      denied = `PRAGMA ${a1}`;
      return SQL.SQLITE_DENY;
    }
    return SQL.SQLITE_OK;
  });
  try {
    return fn();
  } catch (e) {
    if (denied) throw namespaceError(who, denied);
    throw e;
  } finally {
    db.setAuthorizer(null);
  }
}

/** ctx.db for one plugin (§4.1). */
export function makePluginDb(k, { prefix, guard, who = prefix }) {
  const cache = new Map();
  const auth = (sql, fn) => withPluginAuthorizer(k, prefix, who, sql, fn);
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) {
      guard(sql);
      s = auth(sql, () => k.db.prepare(sql));
      if (cache.size > 200) cache.clear();
      cache.set(sql, s);
    }
    return s;
  };
  return {
    prefix,
    t(name) {
      if (!/^[A-Za-z0-9_]+$/.test(String(name))) throw new Error(`neplatné jméno tabulky: ${name}`);
      return prefix + name;
    },
    exec(sql) { guard(sql); auth(sql, () => k.db.exec(sql)); },
    prepare(sql) { guard(sql); return auth(sql, () => k.db.prepare(sql)); },
    get(sql, ...p) { return stmt(sql).get(...p); },
    all(sql, ...p) { return stmt(sql).all(...p); },
    run(sql, ...p) { return stmt(sql).run(...p); },
    transaction(fn) { return k.transaction(fn); },
  };
}

/** Tables (not indexes) of a namespace. `exclude` drops names starting with it. */
export function namespaceTables(k, prefix, exclude = []) {
  return k.db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND substr(name, 1, ?) = ? ORDER BY name`)
    .all(prefix.length, prefix)
    .filter((r) => !exclude.some((e) => r.name.startsWith(e)));
}

/**
 * Run fn (synchronous) with foreign keys off, so tables that reference each
 * other can be copied or dropped in any order. Inside an open transaction
 * SQLite ignores the switch: the outer caller has to have made it.
 */
export function withoutForeignKeys(k, fn) {
  const on = !!k.db.prepare('PRAGMA foreign_keys').get()?.foreign_keys;
  if (!on || k.depth > 0) return fn();
  k.db.exec('PRAGMA foreign_keys = OFF');
  try { return fn(); } finally { k.db.exec('PRAGMA foreign_keys = ON'); }
}

/** DROP every table of a namespace (indexes go with them). */
export function dropNamespace(k, prefix, exclude = []) {
  const tables = namespaceTables(k, prefix, exclude);
  withoutForeignKeys(k, () => {
    for (const t of tables) k.db.exec(`DROP TABLE IF EXISTS "${t.name.replace(/"/g, '""')}"`);
  });
  return tables.map((t) => t.name);
}

// ---------------------------------------------------------------------------
// Plugin migrations
// ---------------------------------------------------------------------------

const MIG_RE = /^(\d+)_[\w.-]+\.(sql|js|mjs)$/;

/** Migration files of a plugin folder, ordered by NNN then name. */
export function listMigrations(pluginDir) {
  const dir = path.join(pluginDir, 'migrations');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => MIG_RE.test(f))
    .map((f) => { const m = MIG_RE.exec(f); return { name: f, num: Number(m[1]), kind: m[2] === 'sql' ? 'sql' : 'js', file: path.join(dir, f) }; })
    .sort((a, b) => a.num - b.num || a.name.localeCompare(b.name));
}

/** {{t:name}} -> <prefix>name */
export function substituteTables(sql, prefix) {
  return String(sql).replace(/\{\{\s*t:([A-Za-z0-9_]+)\s*\}\}/g, (_, n) => prefix + n);
}

export function appliedMigrations(k, key) {
  return new Set(k.db.prepare('SELECT name FROM core_migration WHERE plugin = ?').all(key).map((r) => r.name));
}

/**
 * Run a plugin's pending migrations, each in its own transaction.
 *   key        core_migration.plugin ('<id>' or '<id>@candidate')
 *   beforeFirst() called once before the first pending one (the snapshot)
 *   importFn(url) dynamic import (the host adds ?v=<hash>)
 * Returns the names applied. Throws (after rollback) on the first failure.
 */
export async function migratePlugin({ k, key, dir, prefix, guard, ctx, legacy, beforeFirst, importFn, version = '' }) {
  const done = appliedMigrations(k, key);
  const pending = listMigrations(dir).filter((m) => !done.has(m.name));
  if (!pending.length) return [];
  if (beforeFirst) await beforeFirst();
  const applied = [];
  const record = k.db.prepare('INSERT INTO core_migration (plugin, name, applied_at) VALUES (?, ?, ?)');
  for (const m of pending) {
    try {
      if (m.kind === 'sql') {
        const sql = substituteTables(readFileSync(m.file, 'utf8'), prefix);
        guard(sql);
        k.transaction(() => { withPluginAuthorizer(k, prefix, key, sql, () => k.db.exec(sql)); record.run(key, m.name, nowIso()); });
      } else {
        const url = pathToFileURL(m.file).href + (version ? `?v=${version}` : '');
        const mod = importFn ? await importFn(url) : await import(url);
        const up = mod.up || mod.default;
        if (typeof up !== 'function') throw new Error('migrace neexportuje up()');
        await k.transaction(async () => { await up(ctx, { legacy: legacy || null }); record.run(key, m.name, nowIso()); });
      }
      applied.push(m.name);
    } catch (e) {
      const err = new Error(`migrace ${m.name} selhala: ${e.message}`);
      err.cause = e;
      throw err;
    }
  }
  return applied;
}
