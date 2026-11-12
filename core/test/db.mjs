// kacey.db: core tables, kv, transactions, the namespace guard, migrations, snapshot, legacy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  openKaceyDb, openLegacy, makeGuard, makePluginDb, migratePlugin, substituteTables, tablePrefix, snapshot, hasTable, dropNamespace,
  CORE_MIGRATIONS,
} from '../db.js';
import { workspace } from './_helpers.mjs';

test('core tables, migrations recorded, kv round trip', () => {
  const ws = workspace('db1', { plugins: [] });
  try {
    const k = openKaceyDb(ws.kaceyDb);
    for (const t of ['core_kv', 'core_plugin', 'core_migration', 'core_layout', 'core_secret']) assert.ok(hasTable(k.db, t), t);
    assert.equal(k.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'core'`).get().n, CORE_MIGRATIONS.length);
    assert.equal(k.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(k.kvGet('nope', 7), 7);
    k.kvSet('a', { x: [1, 2] });
    assert.deepEqual(k.kvGet('a'), { x: [1, 2] });
    k.kvSet('a:b', 1); k.kvSet('a:c', 2); k.kvSet('ab', 3);
    assert.deepEqual(k.kvKeys('a:').map((r) => r.key), ['a:b', 'a:c']);
    k.kvDelete('a:b');
    assert.equal(k.kvGet('a:b'), null);
    k.close();
    // reopen: idempotent
    const k2 = openKaceyDb(ws.kaceyDb);
    assert.equal(k2.kvGet('a:c'), 2);
    k2.close();
  } finally { ws.cleanup(); }
});

test('transactions nest via savepoints and roll back', () => {
  const k = openKaceyDb(':memory:');
  k.db.exec('CREATE TABLE t (v INTEGER)');
  k.transaction(() => {
    k.db.exec('INSERT INTO t VALUES (1)');
    assert.throws(() => k.transaction(() => { k.db.exec('INSERT INTO t VALUES (2)'); throw new Error('inner'); }));
    k.db.exec('INSERT INTO t VALUES (3)');
  });
  assert.deepEqual(k.db.prepare('SELECT v FROM t ORDER BY v').all().map((r) => r.v), [1, 3]);
  assert.throws(() => k.transaction(() => { k.db.exec('INSERT INTO t VALUES (4)'); throw new Error('outer'); }));
  assert.equal(k.db.prepare('SELECT COUNT(*) AS n FROM t').get().n, 2);
  assert.equal(k.depth, 0);
  k.close();
});

test('namespace guard', () => {
  const k = openKaceyDb(':memory:');
  const prefix = tablePrefix('tasks');
  assert.equal(prefix, 'p_tasks_');
  assert.equal(tablePrefix('web-search'), 'p_web_search_');
  assert.equal(tablePrefix('tasks', true), 'p_tasks__cand_');
  const guard = makeGuard(prefix, () => ['p_tasks__cand_'], 'tasks');
  const db = makePluginDb(k, { prefix, guard });
  assert.equal(db.t('task'), 'p_tasks_task');
  assert.throws(() => db.t('x; drop'), /neplatné/);
  db.exec(`CREATE TABLE ${db.t('task')} (id INTEGER PRIMARY KEY, label TEXT)`);
  db.run(`INSERT INTO ${db.t('task')} (label) VALUES (?)`, 'a');
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM ${db.t('task')}`).n, 1);
  assert.equal(db.all(`SELECT label FROM ${db.t('task')}`)[0].label, 'a');
  for (const bad of ['SELECT * FROM core_kv', 'SELECT * FROM kacey_task', 'SELECT * FROM p_notes_x', 'SELECT * FROM P_OTHER_x', 'SELECT * FROM p_tasks__cand_task']) {
    assert.throws(() => db.all(bad), (e) => e.code === 'NAMESPACE', bad);
    assert.throws(() => db.exec(bad), (e) => e.code === 'NAMESPACE', bad);
  }
  // transaction through ctx.db
  db.transaction(() => db.run(`INSERT INTO ${db.t('task')} (label) VALUES ('b')`));
  assert.equal(db.get(`SELECT COUNT(*) AS n FROM ${db.t('task')}`).n, 2);
  assert.deepEqual(dropNamespace(k, prefix), ['p_tasks_task']);
  k.close();
});

test('plugin migrations: {{t:}} substitution, js up() with legacy, order, idempotent, rollback', async () => {
  const ws = workspace('db2', { plugins: [] });
  try {
    const dir = path.join(ws.root, 'plug');
    mkdirSync(path.join(dir, 'migrations'), { recursive: true });
    writeFileSync(path.join(dir, 'migrations', '001_a.sql'), 'CREATE TABLE {{t:a}} (x INTEGER);');
    writeFileSync(path.join(dir, 'migrations', '010_c.sql'), 'INSERT INTO {{ t:a }} VALUES (10);');
    writeFileSync(path.join(dir, 'migrations', '002_b.js'), `export async function up(ctx, { legacy }) {
      const n = legacy ? legacy.prepare('SELECT COUNT(*) AS n FROM kacey_old').get().n : -1;
      ctx.db.run('INSERT INTO ' + ctx.db.t('a') + ' VALUES (?)', n);
    }`);
    writeFileSync(path.join(dir, 'migrations', 'README.txt'), 'ignored');
    assert.equal(substituteTables('x {{t:a}} {{t:b_c}}', 'p_q_'), 'x p_q_a p_q_b_c');

    const legacyDb = new DatabaseSync(ws.klausDb);
    legacyDb.exec('CREATE TABLE kacey_old (v); INSERT INTO kacey_old VALUES (1), (2), (3);');
    legacyDb.close();
    const legacy = openLegacy(ws.klausDb);
    assert.ok(legacy);
    assert.throws(() => legacy.exec('INSERT INTO kacey_old VALUES (4)'), /readonly|read-only|attempt to write/i);
    assert.equal(openLegacy(path.join(ws.root, 'missing.db')), null);

    const k = openKaceyDb(ws.kaceyDb);
    const prefix = tablePrefix('plug');
    const guard = makeGuard(prefix);
    const ctx = { db: makePluginDb(k, { prefix, guard }) };
    let snaps = 0;
    const applied = await migratePlugin({ k, key: 'plug', dir, prefix, guard, ctx, legacy, beforeFirst: () => { snaps++; snapshot(k, path.join(ws.dataDir, 'backups')); } });
    assert.deepEqual(applied, ['001_a.sql', '002_b.js', '010_c.sql']);
    assert.equal(snaps, 1);
    assert.deepEqual(k.db.prepare('SELECT x FROM p_plug_a ORDER BY rowid').all().map((r) => r.x), [3, 10]);
    assert.equal(readdirSync(path.join(ws.dataDir, 'backups')).filter((f) => f.endsWith('.db')).length, 1);
    // idempotent
    assert.deepEqual(await migratePlugin({ k, key: 'plug', dir, prefix, guard, ctx, legacy, beforeFirst: () => { snaps++; } }), []);
    assert.equal(snaps, 1);
    // a failing migration rolls back and is not recorded
    writeFileSync(path.join(dir, 'migrations', '011_bad.sql'), 'INSERT INTO {{t:a}} VALUES (11); INSERT INTO nope VALUES (1);');
    await assert.rejects(migratePlugin({ k, key: 'plug', dir, prefix, guard, ctx, legacy }), /011_bad/);
    assert.equal(k.db.prepare('SELECT COUNT(*) AS n FROM p_plug_a WHERE x = 11').get().n, 0);
    // the guard applies to migration SQL too
    writeFileSync(path.join(dir, 'migrations', '011_bad.sql'), 'DROP TABLE core_kv;');
    await assert.rejects(migratePlugin({ k, key: 'plug', dir, prefix, guard, ctx, legacy }), /mimo jmenný prostor/);
    assert.ok(hasTable(k.db, 'core_kv'));
    legacy.close();
    k.close();
    assert.ok(existsSync(ws.kaceyDb));
  } finally { ws.cleanup(); }
});
