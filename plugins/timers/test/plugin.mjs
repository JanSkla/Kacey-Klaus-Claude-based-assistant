// The timers plugin through the real PluginHost: the Kacey 1 import of
// kacey_kv 'timers.presets' out of klaus.db, the legacy app section `timers`
// (GET /api/app shape, PUT through skeleton.appSections with app_changed +
// origin), timers.v1, the client files, disable / enable, a reboot without a
// second import.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'timers', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1's row (db.js SCHEMA of KC 1.0.23). */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);`);
legacy.prepare('INSERT INTO kacey_kv (key, value, updated_at) VALUES (?, ?, ?)').run('timers.presets',
  JSON.stringify([{ label: 'Vajíčka', secs: 420 }, { label: 'Pomodoro', secs: 1500 }, { label: '', secs: 5 }]), '2026-10-01T00:00:00.000Z');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

let b = await boot(ws, { http: true });
try {
  const { skel, url, frames } = b;
  const svc = () => skel.services.use('timers.v1');

  await test('runs; migration recorded; Kacey 1 presets imported', () => {
    assert.equal(skel.host.get('timers')?.status, 'running', JSON.stringify(skel.host.get('timers')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'timers' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_legacy.js']);
    assert.deepEqual(svc().presets(), [{ label: 'Vajíčka', secs: 420 }, { label: 'Pomodoro', secs: 1500 }]);
  });

  await test('app section timers: read and write with app_changed + origin', async () => {
    assert.equal(skel.appSections.has('timers'), true);
    assert.deepEqual(skel.appSections.read().timers, { presets: svc().presets() });
    const out = await skel.appSections.write('timers', { presets: [...svc().presets(), { label: 'Čaj', secs: 180 }] }, { origin: 'pA' });
    assert.deepEqual(out.value.presets.at(-1), { label: 'Čaj', secs: 180 });
    assert.ok(frames.some((f) => f.type === 'app_changed' && f.section === 'timers' && f.origin === 'pA'));
    assert.equal(svc().presets().length, 3);
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/timers.js', 'client/view.html', 'client/view.css', 'shared/presets.js']) {
      assert.equal((await fetch(`${url}/plugins/timers/${f}`)).status, 200, f);
    }
    assert.notEqual((await fetch(`${url}/plugins/timers/server/index.js`)).status, 200);
  });

  await test('disabled: section and service gone; enabled again: back', async () => {
    await skel.host.disable('timers');
    assert.equal(skel.appSections.has('timers'), false);
    assert.equal(skel.services.has('timers.v1'), false);
    await skel.host.enable('timers');
    assert.equal(skel.appSections.has('timers'), true);
  });
} finally {
  await b.close();
}

b = await boot(ws, { http: false });
try {
  await test('reboot: imported once — the saved list is kept', () => {
    assert.equal(b.skel.services.use('timers.v1').presets().length, 3);
  });
} finally {
  await b.close();
}

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`timers plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
