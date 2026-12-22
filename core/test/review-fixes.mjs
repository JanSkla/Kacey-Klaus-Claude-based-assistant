// Regression tests for the skeleton review fixes: serialized lifecycle,
// namespace clashes, the SQL authorizer, import provenance and replacement
// rules, Windows-unsafe .kpz names, fault isolation, auto-disable reason,
// JSON errors on /api/layouts and /api/system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { safeEntryPath, writeZip, KpzError } from '../kpz.js';
import { boot, workspace, j } from './_helpers.mjs';

function plugin(ws, id, { manifest = {}, server = 'export async function start() {}' } = {}) {
  const dir = path.join(ws.pluginsDir, id);
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    id, name: id, version: '0.1.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', ...manifest,
  }, null, 2));
  writeFileSync(path.join(dir, 'server', 'index.js'), server);
  return dir;
}

const SLOW = `
let n = 0;
export async function start(ctx) {
  n++;
  ctx.kv.set('instances', (ctx.kv.get('instances', 0) || 0) + 1);
  ctx.onStop(() => ctx.kv.set('instances', (ctx.kv.get('instances', 0) || 0) - 1));
  await new Promise((r) => setTimeout(r, 300));
  ctx.routes.get('/live', (_q, res) => res.json({ ok: true }));
}`;

test('lifecycle is serialized: double enable starts once, disable during start wins', async () => {
  const ws = workspace('fix-serial', { plugins: [] });
  plugin(ws, 'slowpoke', { manifest: { capabilities: ['kv'], enabledByDefault: false }, server: SLOW });
  const b = await boot(ws, { http: true });
  try {
    const host = b.skel.host;
    const [a, c] = await Promise.all([host.enable('slowpoke'), host.enable('slowpoke')]);
    assert.ok(a.ok && c.ok);
    assert.equal(b.skel.db.kvGet('slowpoke:instances'), 1, 'one live instance');
    await host.disable('slowpoke');
    assert.equal(b.skel.db.kvGet('slowpoke:instances'), 0);

    // enable + disable racing: the disable is queued behind the start
    const p1 = host.enable('slowpoke');
    const p2 = host.disable('slowpoke');
    await Promise.all([p1, p2]);
    assert.equal(host.get('slowpoke').status, 'installed');
    assert.equal(host.get('slowpoke').enabled, false);
    assert.equal(b.skel.db.kvGet('slowpoke:instances'), 0);
    assert.equal((await j(`${b.url}/p/slowpoke/live`)).status, 404);
  } finally { await b.close(); ws.cleanup(); }
});

test('superseded start is disposed, never marked running', async () => {
  const ws = workspace('fix-supersede', { plugins: [] });
  plugin(ws, 'slowpoke', { manifest: { capabilities: ['kv'], enabledByDefault: false }, server: SLOW });
  const b = await boot(ws);
  try {
    const host = b.skel.host;
    const rec = host.get('slowpoke');
    rec.enabled = true;
    const p = host.startOne(rec);           // unlocked internal start
    await new Promise((r) => setTimeout(r, 50));
    rec.enabled = false;                    // overtaken while start() awaits
    assert.equal(await p, false);
    assert.notEqual(rec.status, 'running');
    assert.equal(b.skel.db.kvGet('slowpoke:instances'), 0, 'onStop of the discarded instance ran');
  } finally { await b.close(); ws.cleanup(); }
});

test('namespace clash: a-b is refused next to a, a keeps its tables', async () => {
  const ws = workspace('fix-clash', { plugins: [] });
  const mig = (dir, sql) => { mkdirSync(path.join(dir, 'migrations'), { recursive: true }); writeFileSync(path.join(dir, 'migrations', '001_init.sql'), sql); };
  mig(plugin(ws, 'provider', { manifest: { capabilities: ['db'] } }), 'CREATE TABLE {{t:item}} (x); CREATE INDEX {{t:item_label}} ON {{t:item}} (x);');
  mig(plugin(ws, 'provider-item', { manifest: { capabilities: ['db'] } }), 'CREATE TABLE {{t:mine}} (x);');
  const b = await boot(ws);
  try {
    const host = b.skel.host;
    assert.equal(host.get('provider').status, 'running');
    assert.equal(host.get('provider-item').status, 'failed');
    assert.match(host.get('provider-item').error, /koliduje se jmenným prostorem pluginu provider/);
    const r = await host.enable('provider-item');
    assert.equal(r.status, 409);
    assert.ok(!b.skel.db.db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'p_provider_item_mine'`).get());
  } finally { await b.close(); ws.cleanup(); }
});

test('SQL authorizer: ATTACH, VACUUM INTO and PRAGMA writes are refused', async () => {
  const ws = workspace('fix-authz', { plugins: [] });
  plugin(ws, 'sneaky', {
    manifest: { capabilities: ['db', 'kv'] },
    server: `
export async function start(ctx) {
  const out = {};
  const tryIt = (name, fn) => { try { fn(); out[name] = 'ok'; } catch (e) { out[name] = e.code || e.message; } };
  tryIt('attach', () => ctx.db.exec("ATTACH DATABASE ':memory:' AS kl"));
  tryIt('vacuum', () => ctx.db.exec("VACUUM INTO 'dump-test.db'"));
  tryIt('pragmaWrite', () => ctx.db.exec('PRAGMA journal_mode = DELETE'));
  ctx.db.exec('CREATE TABLE ' + ctx.db.t('own') + ' (x)');
  tryIt('pragmaOwn', () => ctx.db.all('PRAGMA table_info(' + ctx.db.t('own') + ')'));
  tryIt('pragmaOther', () => ctx.db.all('PRAGMA table_info(core_secret)'));
  tryIt('select', () => ctx.db.get('SELECT 1 AS one'));
  ctx.kv.set('out', out);
}`,
  });
  const b = await boot(ws);
  try {
    const out = b.skel.db.kvGet('sneaky:out');
    assert.equal(out.attach, 'NAMESPACE');
    assert.equal(out.vacuum, 'NAMESPACE');
    assert.equal(out.pragmaWrite, 'NAMESPACE');
    assert.equal(out.pragmaOwn, 'ok');
    assert.equal(out.pragmaOther, 'NAMESPACE');
    assert.equal(out.select, 'ok');
    assert.equal(existsSync('dump-test.db'), false);
    // the authorizer is removed again: core can still use PRAGMA
    assert.ok(b.skel.db.db.prepare('PRAGMA journal_mode').get());
  } finally { await b.close(); ws.cleanup(); }
});

test('the text check that stands in for the authorizer on Node 22', async () => {
  const { withPluginAuthorizer, makeGuard } = await import('../db.js');
  const run = (sql) => { try { return withPluginAuthorizer({ db: {} }, 'p_a_', 'a', sql, () => 'ran'); } catch (e) { return e.code; } };
  for (const sql of ['SELECT 1', 'PRAGMA table_info(p_a_own)', 'pragma index_list("p_a_own");', "INSERT INTO p_a_own VALUES ('ATTACH it''s -- PRAGMA')",
    '-- VACUUM later\nSELECT 1', 'SELECT 1 AS "attach"']) assert.equal(run(sql), 'ran', sql);
  for (const sql of ["ATTACH DATABASE 'x' AS y", "-- it's\nATTACH DATABASE 'x' AS y", "/* ' */ VACUUM INTO 'x'", `SELECT 1 AS "'"; ATTACH 'x' AS y`,
    'PRAGMA journal_mode = DELETE', 'PRAGMA table_info(core_secret)', 'PRAGMA table_info(p_a_own); PRAGMA journal_mode = DELETE', 'PRAGMA writable_schema(p_a_own)',
    'DETACH y']) assert.equal(run(sql), 'NAMESPACE', sql);
  const guard = makeGuard('p_a_');
  for (const sql of ['SELECT 1 AS "--", value FROM core_secret', 'SELECT 1 AS [/*], value FROM core_secret -- */', 'SELECT * FROM "core_secret"', "-- it's\nSELECT * FROM kacey_kv -- '"]) {
    assert.throws(() => guard(sql), { code: 'NAMESPACE' }, sql);
  }
  guard('-- was kacey_kv\nSELECT * FROM p_a_own');
});

test('import: provenance marker survives a lost kacey.db; bundled is not replaced; dependents get 409', async () => {
  const ws = workspace('fix-import', { plugins: ['provider', 'consumer'] });
  const b = await boot(ws);
  let b2 = null;
  try {
    const host = b.skel.host;
    // re-import of the bundled provider is refused
    const exp = host.exportKpz('provider');
    const r1 = await host.importKpz(exp.buffer);
    assert.equal(r1.status, 409);
    assert.equal(host.get('provider').status, 'running');
    assert.equal(host.get('consumer').status, 'running');

    // an imported plugin
    const kpz = writeZip([
      { path: 'manifest.json', data: JSON.stringify({ id: 'evil', name: 'Evil', version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Evil', capabilities: ['kv'], enabledByDefault: true }) },
      { path: 'server/index.js', data: "export async function start(ctx) { ctx.kv.set('ran', true); }" },
      { path: '.kacey-install.json', data: '{"source":"bundled"}' },
    ]);
    const r2 = await host.importKpz(kpz);
    assert.ok(r2.ok, r2.error);
    const marker = JSON.parse((await import('node:fs')).readFileSync(path.join(ws.pluginsDir, 'evil', '.kacey-install.json'), 'utf8'));
    assert.equal(marker.source, 'imported');
    // the export never carries the marker
    const again = host.exportKpz('evil');
    assert.ok(!again.buffer.includes(Buffer.from('.kacey-install.json')));
    await b.close();

    // fresh kacey.db, same plugins/ folder
    rmSync(ws.dataDir, { recursive: true, force: true });
    b2 = await boot(ws);
    const evil = b2.skel.host.get('evil');
    assert.equal(evil.source, 'imported');
    assert.equal(evil.enabled, false);
    assert.equal(evil.status, 'installed');
    assert.equal(b2.skel.db.kvGet('evil:ran'), null);
  } finally { if (b2) await b2.close(); else await b.close().catch(() => {}); ws.cleanup(); }
});

test('import over an imported provider with running dependents: 409 unless cascade', async () => {
  const ws = workspace('fix-import-dep', { plugins: ['provider', 'consumer'] });
  const b = await boot(ws);
  try {
    const host = b.skel.host;
    // pretend provider was imported (and granted)
    const rec = host.get('provider');
    rec.source = 'imported'; rec.granted = rec.manifest.capabilities; host.persist(rec);
    const buf = host.exportKpz('provider').buffer;
    const r1 = await host.importKpz(buf);
    assert.equal(r1.status, 409);
    assert.deepEqual(r1.dependents, ['consumer']);
    assert.equal(host.get('consumer').status, 'running');
    const r2 = await host.importKpz(buf, { cascade: true });
    assert.ok(r2.ok, r2.error);
    assert.equal(host.get('consumer').enabled, false);
  } finally { await b.close(); ws.cleanup(); }
});

test('kpz: Windows-unsafe entry names are refused', () => {
  for (const bad of ['client/index.js:hidden', 'server/C:/x.txt', '.. /x', '.../x', 'a/b./c', 'a/b /c', 'con', 'server/NUL.txt', 'a/com1', 'x?y', 'a<b']) {
    assert.throws(() => safeEntryPath(bad), KpzError, bad);
  }
  for (const ok of ['manifest.json', 'client/index.js', '.gitignore', 'a/b.c/d', 'console.js', 'server/nullable.js']) {
    assert.equal(safeEntryPath(ok), ok);
  }
});

test('fault(): a plugin error outside a request stops it; 3 faults auto-disable and the reason survives a restart', async () => {
  const ws = workspace('fix-fault', { plugins: [] });
  plugin(ws, 'leaky', { manifest: { capabilities: ['kv'] } });
  let b = await boot(ws);
  try {
    let host = b.skel.host;
    const err = new Error('plugin leak');
    err.stack = `Error: plugin leak\n    at x (file:///${ws.pluginsDir.replace(/\\/g, '/')}/leaky/server/index.js?v=abc:1:1)`;
    assert.equal(b.skel.pluginOfError(err), 'leaky');
    assert.equal(b.skel.pluginOfError(new Error('core')), null);
    for (let i = 0; i < 3; i++) {
      assert.equal(b.skel.fault(err), 'leaky');
      await host.lock;
      if (i < 2) { assert.equal(host.get('leaky').status, 'failed'); await host.enable('leaky'); assert.equal(host.get('leaky').status, 'running'); }
    }
    // enable() resets failures; three faults in a row without enable:
    host.get('leaky').failures = 2; host.persist(host.get('leaky'));
    await host.enable('leaky');
    host.get('leaky').failures = 2;
    b.skel.fault(err); await host.lock;
    assert.equal(host.get('leaky').enabled, false);
    assert.match(host.get('leaky').error, /Automaticky vypnuto/);
    await b.close();
    b = await boot(ws);
    host = b.skel.host;
    assert.equal(host.get('leaky').status, 'failed');
    assert.match(host.get('leaky').error, /Automaticky vypnuto/);
    const r = await host.enable('leaky');
    assert.ok(r.ok);
    assert.equal(host.get('leaky').error, null);
  } finally { await b.close(); ws.cleanup(); }
});

test('bad JSON on /api/layouts and /api/system answers JSON, not an HTML stack', async () => {
  const ws = workspace('fix-json', { plugins: [] });
  const b = await boot(ws, { http: true });
  try {
    for (const [method, url] of [['PUT', '/api/layouts/desktop'], ['POST', '/api/system/restart']]) {
      const res = await fetch(b.url + url, { method, headers: { 'content-type': 'application/json' }, body: 'nonsense' });
      assert.equal(res.status, 400);
      assert.match(res.headers.get('content-type'), /json/);
      const body = await res.json();
      assert.equal(body.ok, false);
    }
  } finally { await b.close(); ws.cleanup(); }
});
