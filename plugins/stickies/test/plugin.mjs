// The stickies plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import of kacey_sticky and of the draft's settings.stickies out of
// klaus.db), the Kacey 1 routes (/api/stickies…) and the plugin's own
// (/p/stickies/…), the `stickies` frames with origin, Kacey's app_sticky
// (clear only after a yes) and app_read's LÍSTEČKY (core describe through
// app-tools.js), stickies.v1, the persona and the tool alias, disable /
// enable, a reboot without a second import, the client files.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'stickies', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1's rows (db.js SCHEMA of KC 1.0.23) and a draft's settings.stickies. */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_sticky (
  sticky_id TEXT PRIMARY KEY, text TEXT NOT NULL DEFAULT '', x INTEGER, y INTEGER,
  w INTEGER NOT NULL DEFAULT 240, h INTEGER NOT NULL DEFAULT 180,
  origin TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','kacey')),
  deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);`);
const ins = legacy.prepare('INSERT INTO kacey_sticky (sticky_id, text, x, y, w, h, origin, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
ins.run('sold001', 'Zavolat do servisu', 300, 120, 260, 200, 'user', null, '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z');
ins.run('sold002', 'PIN k Wi-Fi', null, null, 240, 180, 'kacey', null, '2026-10-02T10:00:00.000Z', '2026-10-02T10:00:00.000Z');
ins.run('sold003', 'Smazaný', 0, 0, 240, 180, 'user', new Date(Date.now() - 3600e3).toISOString(), '2026-10-01T09:00:00.000Z', '2026-10-01T09:00:00.000Z');
legacy.prepare('INSERT INTO kacey_kv (key, value, updated_at) VALUES (?, ?, ?)').run('settings',
  JSON.stringify({ hue: 120, stickies: [{ id: 'sdraft', text: 'Z návrhu', x: 300.4, y: -5, w: 90, h: 5000 }, { id: 'sold001', text: 'dvakrát' }, null] }), '2026-10-01T00:00:00.000Z');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const textOf = (out) => (typeof out === 'string' ? out : out.content.map((c) => c.text).join('\n'));

let b = await boot(ws, { http: true });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('stickies.v1');
  const call = (args) => skel.host.callTool('stickies', 'app_sticky', args, { uiContext: {}, send: () => {} });

  await test('runs; migrations recorded; Kacey 1 notes (incl. the deleted one) and the draft imported', async () => {
    assert.equal(skel.host.get('stickies')?.status, 'running', JSON.stringify(skel.host.get('stickies')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'stickies' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js']);
    const all = svc().list();
    assert.deepEqual(all.map((n) => n.id).sort(), ['sdraft', 'sold001', 'sold002']);
    const s1 = svc().get('sold001');
    assert.deepEqual([s1.text, s1.x, s1.y, s1.w, s1.h], ['Zavolat do servisu', 300, 120, 260, 200], 'not overwritten by the draft copy');
    const d = svc().get('sdraft');
    assert.deepEqual([d.x, d.y, d.w, d.h], [300, 0, 180, 2000], 'the draft cleaned like Kacey 1');
    assert.equal(svc().get('sold002').origin, 'kacey');
  });

  await test('Kacey 1 routes: list, create, patch, delete with origin, restore; 404s; /p/stickies/ too', async () => {
    const before = b.frames.length;
    const l = await j(url + '/api/stickies');
    assert.equal(l.status, 200);
    assert.equal(l.body.stickies.length, 3);
    const back = await j(url + '/api/stickies/sold003/restore', { method: 'POST', json: { origin: 'pA' } });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(back.body.sticky.text, 'Smazaný');
    const c = await j(url + '/api/stickies', { method: 'POST', json: { text: 'Nový', x: 10, y: 20, origin: 'pA' } });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const id = c.body.sticky.id;
    const p = await j(url + `/api/stickies/${id}`, { method: 'PATCH', json: { text: 'Nový text', origin: 'pA' } });
    assert.equal(p.body.sticky.text, 'Nový text');
    assert.equal(p.body.sticky.x, 10);
    assert.equal((await j(url + '/api/stickies/nope', { method: 'PATCH', json: { text: 'x' } })).status, 404);
    const del = await j(url + `/p/stickies/${id}?origin=pA`, { method: 'DELETE' });
    assert.equal(del.body.sticky.id, id);
    assert.equal((await j(url + `/api/stickies/${id}`, { method: 'DELETE' })).status, 404);
    assert.equal((await j(url + `/p/stickies/${id}/restore`, { method: 'POST', json: {} })).status, 200);
    const fr = b.frames.slice(before).filter((f) => f.type === 'stickies');
    assert.deepEqual(fr.map((f) => f.event), ['created', 'created', 'changed', 'deleted', 'created']);
    assert.equal(fr[2].origin, 'pA', 'the page skips its own echo');
    assert.equal((await j(url + '/p/stickies')).body.stickies.length, 5);
  });

  await test('Smazat všechny and the batch Vrátit (DELETE /api/stickies, POST /api/stickies/restore)', async () => {
    const gone = await j(url + '/api/stickies?origin=pA', { method: 'DELETE' });
    assert.equal(gone.body.stickies.length, 5);
    assert.equal(b.frames.at(-1).event, 'cleared');
    assert.equal(b.frames.at(-1).origin, 'pA');
    const r = await j(url + '/api/stickies/restore', { method: 'POST', json: { ids: gone.body.stickies.map((n) => n.id), origin: 'pA' } });
    assert.equal(r.body.stickies.length, 5);
    assert.equal(b.frames.at(-1).event, 'restored');
    assert.equal((await j(url + '/api/stickies/restore', { method: 'POST', json: { ids: ['nope'] } })).status, 404);
  });

  await test('app_sticky: add, edit, remove; clear asks first, then with sure; restore', async () => {
    const add = await call({ action: 'add', text: '  Koupit mléko  ' });
    assert.ok(!add.isError, textOf(add));
    assert.match(textOf(add), /vpravo nahoře: „Koupit mléko“/);
    assert.equal(b.frames.at(-1).by, 'kacey');
    assert.ok((await call({ action: 'add', text: ' ' })).isError);
    assert.ok(!(await call({ action: 'edit', which: 'mléko', text: 'Koupit mléko a chleba' })).isError);
    assert.ok(svc().list().some((n) => n.text === 'Koupit mléko a chleba'));
    assert.match(textOf(await call({ action: 'remove', which: 'chleba' })), /Vrátit/);
    const asked = await call({ action: 'clear' });
    assert.match(textOf(asked), /Nic jsem nesmazala/);
    assert.match(textOf(asked), /„Smazat všech 5 lístečků\?“/);
    assert.equal(svc().list().length, 5);
    assert.match(textOf(await call({ action: 'clear', sure: true })), /Smazáno 5 lístečků/);
    assert.equal(svc().list().length, 0);
    assert.match(textOf(await call({ action: 'restore' })), /Vráceno 5 lístečků/);
    assert.equal(svc().list().length, 5);
    assert.ok((await call({ action: 'remove', which: 'nic takového' })).isError);
  });

  await test("app_read's LÍSTEČKY through the core describe aggregator (app-tools.js)", async () => {
    process.env.KLAUS_DB = path.join(root, 'legacy-rw.db');
    process.env.KACEY_STATE_PATH = path.join(root, 'no-such-file.json');
    const tools = await import(pathToFileURL(path.join(REPO, 'app-tools.js')).href);
    tools.setDescribeSource(() => skel.describe());
    const read = tools.APP_TOOLS.find((t) => t.name === 'app_read');
    const one = textOf(await read.handler({ section: 'stickies' }, {}));
    assert.match(one, /^LÍSTEČKY \(na ploše počítače, přes všechny stránky\):\n- \(/);
    assert.match(one, /PIN k Wi-Fi“ · napsala Kacey/);
    const all = textOf(await read.handler({ section: 'all' }, {}));
    assert.equal(all.split('LÍSTEČKY (na ploše').length, 2, 'once, in its place');
    assert.ok(!tools.APP_TOOL_NAMES.some((n) => n.endsWith('__app_sticky')), 'not on the kacey-app server any more');
    try { (await import(pathToFileURL(path.join(REPO, 'db.js')).href)).close(); } catch { /* not opened */ }
  });

  await test('the chat side: tool, alias from mcp__kacey-app__, the persona', () => {
    const l = skel.llm();
    assert.ok(l.allowedTools.includes('mcp__stickies__app_sticky'));
    assert.equal(l.toolAliases['mcp__kacey-app__app_sticky'], 'mcp__stickies__app_sticky');
    assert.ok(l.persona.some((p) => p.id === 'stickies' && /app_sticky/.test(p.text)));
  });

  await test('stickies.v1: add, find, update, remove, describe', () => {
    const s = svc();
    const n = s.add('Ze služby');
    assert.equal(n.origin, 'kacey');
    assert.equal(s.find('služby').id, n.id);
    assert.equal(s.update(n.id, { text: 'Upraveno' }).text, 'Upraveno');
    assert.match(s.describe(), /Upraveno/);
    assert.equal(s.remove(n.id).id, n.id);
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/stickies.js', 'client/view.css', 'shared/stickies.js']) {
      assert.equal((await fetch(`${url}/plugins/stickies/${f}`)).status, 200, f);
    }
    assert.notEqual((await fetch(`${url}/plugins/stickies/server/index.js`)).status, 200);
  });

  await test('disabled: routes 404, service and describe gone; enabled again: back', async () => {
    await skel.host.disable('stickies');
    assert.equal((await fetch(url + '/api/stickies')).status, 404);
    assert.equal(skel.services.has('stickies.v1'), false);
    assert.ok(!skel.describe().some((d) => d.plugin === 'stickies'));
    await skel.host.enable('stickies');
    assert.equal((await j(url + '/api/stickies')).status, 200);
  });
} finally {
  await b.close();
}

b = await boot(ws, { http: false });
try {
  await test('reboot: imported once — the deleted Kacey 1 note is not brought back', () => {
    const s = b.skel.services.use('stickies.v1');
    assert.equal(s.list().filter((n) => n.id === 'sold001').length, 1);
    assert.equal(s.list().length, 5);
  });
} finally {
  await b.close();
}

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`stickies plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
