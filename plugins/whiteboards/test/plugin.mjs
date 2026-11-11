// The whiteboards plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import of kacey_whiteboard out of klaus.db), the Kacey 1 routes
// (/api/whiteboards…, /api/whiteboard-files, /whiteboard-files/…) and the
// plugin's own (/p/whiteboards/…), the 409 revision conflict, the `whiteboard`
// broadcast and the local event, Kacey's three tools with the open board from
// the turn context (uiContext.whiteboards) and the chat frames, the per-turn
// note (ctx.turn.context, Kacey 1 boardNote), image items through gallery.v1
// (a stand-in provider), whiteboards.v1, the persona and tool aliases,
// disable / enable, a reboot without a second import, the client files.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

/* A workspace inside the repo (so the copied plugin resolves zod and express). */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'whiteboards', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* A stand-in gallery: provides gallery.v1 get(id) like plugins/gallery. */
const fake = path.join(pluginsDir, 'galfake');
mkdirSync(path.join(fake, 'server'), { recursive: true });
writeFileSync(path.join(fake, 'manifest.json'), JSON.stringify({
  id: 'galfake', name: 'Galerie (test)', version: '1.0.0', description: 'gallery.v1 pro test whiteboardů.',
  engines: { kacey: '^2.0.0' }, author: 'Kacey', icon: 'image', enabledByDefault: true, capabilities: [], provides: ['gallery.v1'],
}));
writeFileSync(path.join(fake, 'server', 'index.js'), `export async function start(ctx) {
  ctx.services.provide('gallery.v1', { get: (id) => id === 'p1' ? { id: 'p1', url: '/gallery-files/p1.png', title: 'Hory', width: 400, height: 300 } : null });
}\n`);

/* Kacey 1's file folder (KACEY_WHITEBOARD_DIR) with one file, and its rows (db.js SCHEMA of KC 1.0.23). */
const oldDir = path.join(root, 'kacey1-whiteboard');
mkdirSync(oldDir, { recursive: true });
writeFileSync(path.join(oldDir, 'wold0001.txt'), 'ahoj');
process.env.KACEY_WHITEBOARD_DIR = oldDir;

const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_whiteboard (
  board_id TEXT PRIMARY KEY, name TEXT NOT NULL, doc TEXT NOT NULL DEFAULT '{}', rev INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
const doc1 = JSON.stringify({ items: [
  { id: 'r1', kind: 'rect', x: 0, y: 0, w: 480, h: 336, color: 'blue', text: 'Práce' },
  { id: 't1', kind: 'text', x: 24, y: 48, w: 216, h: 72, color: 'grey', text: 'Report' },
  { id: 'd1', kind: 'doc', x: 600, y: 0, w: 264, h: 72, color: 'grey', text: '', file: { name: 'a.txt', type: 'text/plain', bytes: 4, url: '/whiteboard-files/wold0001.txt' } },
], links: [] });
const ins = legacy.prepare('INSERT INTO kacey_whiteboard (board_id, name, doc, rev, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
ins.run('bold001', 'Povinnosti', doc1, 4, null, '2026-10-01T10:00:00.000Z', '2026-10-02T10:00:00.000Z');
ins.run('bold002', 'Smazaný', '{}', 1, new Date(Date.now() - 864e5).toISOString(), '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const textOf = (out) => (typeof out === 'string' ? out : out.content.map((c) => c.text).join('\n'));

let b = await boot(ws, { http: true });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('whiteboards.v1');

  await test('runs; migrations recorded; Kacey 1 boards imported; files served from the Kacey 1 folder', async () => {
    const st = Object.fromEntries(skel.host.list().map((p) => [p.id, p.status]));
    assert.equal(st.whiteboards, 'running', JSON.stringify(skel.host.get('whiteboards')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'whiteboards' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js']);
    const bd = svc().get('bold001');
    assert.equal(bd.name, 'Povinnosti');
    assert.equal(bd.rev, 4);
    assert.equal(bd.doc.items.length, 3);
    assert.equal(svc().get('povinnosti').id, 'bold001', 'found by name too');
    assert.equal(svc().list().length, 1, 'the deleted one is imported but not listed');
    const f = await fetch(url + '/whiteboard-files/wold0001.txt');
    assert.equal(f.status, 200);
    assert.equal(await f.text(), 'ahoj');
    assert.equal(f.headers.get('content-security-policy'), 'sandbox');
    assert.equal((await fetch(url + '/p/whiteboards/files/wold0001.txt')).status, 200);
    assert.equal((await fetch(url + '/whiteboard-files/nope.txt')).status, 404);
    assert.equal((await fetch(url + '/whiteboard-files/..%2Fklaus.db')).status, 404);
  });

  await test('the deleted Kacey 1 board can be put back (Vrátit), on the Kacey 1 route', async () => {
    const r = await j(url + '/api/whiteboards/bold002/restore', { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.board.name, 'Smazaný');
    assert.equal((await j(url + '/api/whiteboards')).body.boards.length, 2);
    assert.equal((await j(url + '/p/whiteboards/boards/bold002', { method: 'DELETE' })).body.ok, true);
    assert.equal((await j(url + '/api/whiteboards/bold002')).status, 404);
  });

  await test('create, save with rev (409 on a stale one), rename, duplicate; frames and the local event', async () => {
    const before = b.frames.length;
    const events = [];
    const off = skel.bus?.on ? skel.bus.on('whiteboards.changed', (p) => events.push(p)) : null;
    const c = await j(url + '/api/whiteboards', { method: 'POST', json: { name: 'Víkend' } });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const id = c.body.board.id;
    const doc = { items: [{ id: 'x1', kind: 'text', x: 0, y: 0, text: 'Kolo' }], links: [] };
    const s1 = await j(url + `/api/whiteboards/${id}`, { method: 'PUT', json: { doc, rev: 1, origin: 'pageA' } });
    assert.equal(s1.status, 200, JSON.stringify(s1.body));
    assert.equal(s1.body.board.rev, 2);
    const stale = await j(url + `/p/whiteboards/boards/${id}`, { method: 'PUT', json: { doc, rev: 1 } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.conflict, true);
    assert.equal(stale.body.board.rev, 2);
    const rn = await j(url + `/api/whiteboards/${id}`, { method: 'PATCH', json: { name: 'Víkend v horách' } });
    assert.equal(rn.body.board.name, 'Víkend v horách');
    const du = await j(url + `/api/whiteboards/${id}/duplicate`, { method: 'POST', json: {} });
    assert.match(du.body.board.name, /kopie/);
    const kinds = b.frames.slice(before).filter((f) => f.type === 'whiteboard').map((f) => f.event);
    assert.deepEqual(kinds.slice(0, 2), ['created', 'changed']);
    assert.ok(kinds.includes('renamed'));
    const changed = b.frames.slice(before).find((f) => f.type === 'whiteboard' && f.event === 'changed');
    assert.equal(changed.origin, 'pageA', 'the saving page skips its own echo');
    if (typeof off === 'function') off();
  });

  await test('a dropped file is kept in the Kacey 1 folder and served', async () => {
    const r = await j(url + '/api/whiteboard-files', { method: 'POST', json: { name: 'poznámka.txt', type: 'text/plain', data: Buffer.from('text').toString('base64') } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.file.url, /^\/whiteboard-files\//);
    assert.ok(readdirSync(oldDir).length >= 2);
    assert.equal((await fetch(url + r.body.file.url)).status, 200);
  });

  await test('the turn note names the open board (Kacey 1 boardNote) — from uiContext.whiteboards', () => {
    const l = skel.llm();
    const line = l.turnContext({ uiContext: { whiteboards: { id: 'bold001', view: null, selected: ['t1'] } } });
    assert.match(line, /otevřený whiteboard „Povinnosti“ \(bold001, 3 objektů\), vybráno 1/);
    assert.equal(l.turnContext({ uiContext: {} }), '');
    assert.equal(l.turnContext({ uiContext: { whiteboards: { id: '../x' } } }), '');
  });

  await test('app_whiteboard_read: the open board, or none open says what to do', async () => {
    const turn = { uiContext: { whiteboards: { id: 'bold001', view: { x: 0, y: 0, w: 800, h: 600, z: 1 }, selected: [] } }, send: () => {} };
    const out = await skel.host.callTool('whiteboards', 'app_whiteboard_read', {}, turn);
    assert.ok(!out.isError, textOf(out));
    assert.match(textOf(out), /Report/);
    assert.match(textOf(out), /Práce/);
    const none = await skel.host.callTool('whiteboards', 'app_whiteboard_read', {}, { uiContext: {} });
    assert.ok(none.isError);
    assert.match(textOf(none), /žádný whiteboard otevřený/);
  });

  await test('app_whiteboard_edit: a card into a rectangle, an image from gallery.v1; the chat card frame', async () => {
    const sent = [];
    const turn = { uiContext: { whiteboards: { id: 'bold001' } }, send: (f) => sent.push(f) };
    const out = await skel.host.callTool('whiteboards', 'app_whiteboard_edit', { ops: [
      { op: 'add', kind: 'text', ref: 'n', text: 'Faktura', kicker: 'ÚKOL · DNES', inside: 'Práce' },
      { op: 'connect', from: 'Report', to: 'n', label: 'pak' },
      { op: 'add', kind: 'image', photo: 'p1' },
    ] }, turn);
    assert.ok(!out.isError, textOf(out));
    assert.match(textOf(out), /přidáno 3/);
    assert.equal(sent[0].type, 'whiteboard');
    assert.equal(sent[0].event, 'edited_chat');
    const bd = svc().get('bold001');
    const img = bd.doc.items.find((i) => i.kind === 'image');
    assert.equal(img.src, '/gallery-files/p1.png');
    assert.equal(img.text, 'Hory');
    assert.equal(bd.doc.links.length, 1);
    const bad = await skel.host.callTool('whiteboards', 'app_whiteboard_edit', { board: 'Povinnosti', ops: [{ op: 'add', kind: 'image', photo: 'nope' }] }, turn);
    assert.ok(bad.isError);
    assert.match(textOf(bad), /photo/);
  });

  await test('app_whiteboard_manage: list marks the open one; create opens it on that page', async () => {
    const sent = [];
    const turn = { uiContext: { whiteboards: { id: 'bold001' } }, send: (f) => sent.push(f) };
    const list = await skel.host.callTool('whiteboards', 'app_whiteboard_manage', { action: 'list' }, turn);
    assert.match(textOf(list), /Povinnosti.*OTEVŘENÝ/);
    const c = await skel.host.callTool('whiteboards', 'app_whiteboard_manage', { action: 'create', name: 'Nápady' }, turn);
    assert.match(textOf(c), /Založen a otevřen whiteboard „Nápady“/);
    assert.equal(sent[0].event, 'open');
    assert.ok(svc().get(sent[0].id));
    const del = await skel.host.callTool('whiteboards', 'app_whiteboard_manage', { action: 'delete', board: 'Nápady' }, turn);
    assert.match(textOf(del), /do týdne vrátit/);
  });

  await test('the chat side: tools, aliases from mcp__kacey-app__, the persona', () => {
    const l = skel.llm();
    for (const n of ['app_whiteboard_read', 'app_whiteboard_edit', 'app_whiteboard_manage']) {
      assert.ok(l.allowedTools.includes(`mcp__whiteboards__${n}`), n);
      assert.equal(l.toolAliases[`mcp__kacey-app__${n}`], `mcp__whiteboards__${n}`);
    }
    assert.ok(l.persona.some((p) => p.id === 'whiteboards' && /app_whiteboard_read/.test(p.text)));
  });

  await test('whiteboards.v1: list, get, create, describe, edit', () => {
    const s = svc();
    const n = s.create({ name: 'Služba' });
    assert.equal(s.get(n.id).name, 'Služba');
    const r = s.edit(n.id, [{ op: 'add', kind: 'text', text: 'Ahoj' }]);
    assert.equal(r.counts.added, 1);
    assert.match(s.describe('Služba'), /Ahoj/);
    assert.equal(s.describe('nic takového'), null);
    assert.ok(s.list().some((x) => x.id === n.id));
  });

  await test('without gallery.v1 an image item fails and says why; the rest still works', async () => {
    await skel.host.disable('galfake');
    const out = await skel.host.callTool('whiteboards', 'app_whiteboard_edit', { board: 'bold001', ops: [{ op: 'add', kind: 'image', photo: 'p1' }] }, { uiContext: {}, send: () => {} });
    assert.ok(out.isError);
    assert.equal(skel.host.get('whiteboards').status, 'running');
    await skel.host.enable('galfake');
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/whiteboard.js', 'client/boards.js', 'client/board.html', 'client/boards.html', 'client/view.css', 'shared/board.js']) {
      assert.equal((await fetch(`${url}/plugins/whiteboards/${f}`)).status, 200, f);
    }
    assert.notEqual((await fetch(`${url}/plugins/whiteboards/server/index.js`)).status, 200);
  });

  await test('disabled: the routes are gone (404) and the service is withdrawn; enabled again: back', async () => {
    await skel.host.disable('whiteboards');
    assert.equal((await fetch(url + '/api/whiteboards')).status, 404);
    assert.equal((await fetch(url + '/p/whiteboards/boards')).status, 404);
    assert.equal(skel.services.has('whiteboards.v1'), false);
    assert.equal(skel.llm().turnContext({ uiContext: { whiteboards: { id: 'bold001' } } }), '');
    await skel.host.enable('whiteboards');
    assert.equal((await j(url + '/api/whiteboards')).status, 200);
    assert.equal(skel.services.has('whiteboards.v1'), true);
  });
} finally {
  await b.close();
}

/* A second boot: no second import, the boards are still there. */
b = await boot(ws, { http: false });
try {
  await test('reboot: imported once, nothing duplicated or brought back', async () => {
    const s = b.skel.services.use('whiteboards.v1');
    assert.equal(s.list().filter((x) => x.id === 'bold001').length, 1);
    assert.equal(s.get('bold001').doc.items.length, 5, 'the edits survived, not overwritten by the import');
    assert.equal(s.get('bold002'), null, 'the board deleted after the import stays deleted');
  });
} finally {
  await b.close();
}

delete process.env.KACEY_WHITEBOARD_DIR;
try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`whiteboards plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
