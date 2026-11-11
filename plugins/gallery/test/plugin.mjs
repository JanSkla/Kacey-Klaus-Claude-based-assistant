// The gallery plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import of kacey_photo out of klaus.db), the Kacey 1 routes
// (/api/gallery…, /gallery-files/…) and the plugin's own (/p/gallery/…),
// describing through ctx.llm with the picture (turn images), Kacey's two
// tools with the turn's images and the chat frames, the `gallery` broadcast,
// gallery.v1, the persona and tool aliases, disable / enable, a reboot
// without a second import, and the client files being served.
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
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'gallery', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1's photo folder (KACEY_GALLERY_DIR) with one file, and its rows (db.js SCHEMA of KC 1.0.23). */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const png = { media_type: 'image/png', data: PNG };
const oldDir = path.join(root, 'kacey1-gallery');
mkdirSync(oldDir, { recursive: true });
writeFileSync(path.join(oldDir, 'pold1.png'), Buffer.from(PNG, 'base64'));
process.env.KACEY_GALLERY_DIR = oldDir;
delete process.env.KACEY_EMBED_URL;

const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_photo (
  photo_id TEXT PRIMARY KEY, file TEXT NOT NULL, thumb TEXT, media_type TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0,
  width INTEGER, height INTEGER, name TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'gallery' CHECK (source IN ('gallery','chat')),
  status TEXT NOT NULL DEFAULT 'describing' CHECK (status IN ('describing','ready','failed')),
  error TEXT, title TEXT NOT NULL DEFAULT '', caption TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
  keywords TEXT NOT NULL DEFAULT '', embedding BLOB, embed_model TEXT, taken_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
const ins = legacy.prepare(`INSERT INTO kacey_photo (photo_id, file, media_type, bytes, name, source, status, title, caption, tags, keywords, taken_at, created_at, updated_at)
  VALUES (?, ?, 'image/png', 70, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
ins.run('pold1', 'pold1.png', 'hory.png', 'gallery', 'ready', 'Hřeben v zimě', 'Zasněžené hory.', '["hory","sníh"]', 'zima krajina', '2026-01-10T09:00:00.000Z', '2026-01-10T10:00:00.000Z', '2026-01-10T10:00:00.000Z');
ins.run('pold2', 'pold2.png', 'pes.png', 'chat', 'failed', '', '', '[]', '', null, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z');
legacy.close();

/* The model: a stand-in for core/llm.js that answers a description. */
const llmCalls = [];
const llm = {
  supports: { images: true },
  run: async (opts) => {
    llmCalls.push(opts);
    return { text: JSON.stringify({ title: 'Pes na zahradě', caption: 'Hnědý pes v trávě.', tags: ['pes', 'zahrada'], keywords: ['zvíře', 'mazlíček'] }) };
  },
};

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const textOf = (out) => (typeof out === 'string' ? out : out.content[0].text);
async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 15)); }
}

let b = await boot(ws, { http: true, config: { services: { llm } } });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('gallery.v1');

  await test('runs; migrations recorded; Kacey 1 photos imported, files served from the Kacey 1 folder', async () => {
    const st = Object.fromEntries(skel.host.list().map((p) => [p.id, p.status]));
    assert.equal(st.gallery, 'running', JSON.stringify(skel.host.get('gallery')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'gallery' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js']);
    const p = svc().get('pold1');
    assert.equal(p.title, 'Hřeben v zimě');
    assert.deepEqual(p.tags, ['hory', 'sníh']);
    assert.equal(p.url, '/gallery-files/pold1.png');
    const f = await fetch(url + p.url);
    assert.equal(f.status, 200);
    assert.equal(Buffer.from(await f.arrayBuffer()).toString('base64'), PNG);
    assert.equal((await fetch(url + '/p/gallery/files/pold1.png')).status, 200);
    assert.equal((await fetch(url + '/gallery-files/nope.png')).status, 404);
    assert.equal((await fetch(url + '/gallery-files/..%2Fklaus.db')).status, 404);
  });

  await test('the photo left "describing"/"failed" stays as it was; the old list answers on the Kacey 1 route', async () => {
    const r = await j(url + '/api/gallery');
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 2);
    assert.deepEqual(r.body.photos.map((p) => p.id), ['pold2', 'pold1']);
    assert.equal(r.body.photos[0].status, 'failed');
    const q = await j(url + '/p/gallery/photos?q=' + encodeURIComponent('hory v zimě'));
    assert.equal(q.body.photos[0].id, 'pold1', 'the imported photo is searchable (its vector is made on the first search)');
  });

  await test('an upload is described by ctx.llm with the picture; frames and the local event go out', async () => {
    const before = b.frames.length;
    const r = await j(url + '/api/gallery', { method: 'POST', json: { image: png, name: 'pes.png', width: 1, height: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.photo.status, 'describing');
    const id = r.body.photo.id;
    await until(() => svc().get(id).status === 'ready');
    assert.equal(svc().get(id).title, 'Pes na zahradě');
    const call = llmCalls.at(-1);
    assert.deepEqual(call.images, [png]);
    assert.equal(call.maxTurns, 1);
    const events = b.frames.slice(before).filter((f) => f.type === 'gallery').map((f) => f.event);
    assert.deepEqual(events, ['added', 'ready']);
    const bad = await j(url + '/p/gallery/photos', { method: 'POST', json: { image: { media_type: 'image/png', data: Buffer.from('%PDF').toString('base64') } } });
    assert.equal(bad.status, 400);
  });

  await test('retry and delete on both route families', async () => {
    const r = await j(url + '/api/gallery/pold2/retry', { method: 'POST' });
    assert.equal(r.status, 404, 'its file is missing: says so');
    assert.match(r.body.error, /chybí/);
    assert.equal((await j(url + '/p/gallery/photos/nope/retry', { method: 'POST' })).status, 404);
    const d = await j(url + '/api/gallery/pold2', { method: 'DELETE' });
    assert.equal(d.body.deleted, true);
    assert.equal((await j(url + '/p/gallery/photos/pold2', { method: 'DELETE' })).status, 404);
    assert.equal((await j(url + '/p/gallery/photos/pold1')).body.photo.id, 'pold1');
    assert.equal(b.frames.filter((f) => f.type === 'gallery').at(-1).event, 'removed');
  });

  await test('app_gallery_save: no photo in the chat is an error that says what to do', async () => {
    const out = await skel.host.callTool('gallery', 'app_gallery_save', { title: 'Pes', caption: 'Pes v trávě.', tags: ['pes'] }, { images: [], send: () => {} });
    assert.ok(out.isError);
    assert.match(textOf(out), /pošle/);
  });

  await test('app_gallery_save stores the turn\'s picture and shows it in that chat', async () => {
    const sent = [];
    const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 7)]).toString('base64');
    const turn = { images: [png, { media_type: 'image/jpeg', data: JPEG }], send: (f) => sent.push(f) };
    const out = await skel.host.callTool('gallery', 'app_gallery_save',
      { image: 2, title: 'Druhý pes', caption: 'Pes na chalupě.', tags: ['pes', 'chalupa'], keywords: ['zvíře'] }, turn);
    assert.ok(!out.isError, textOf(out));
    assert.match(textOf(out), /Uloženo do Galerie: .*Druhý pes/);
    assert.equal(sent[0].type, 'gallery');
    assert.equal(sent[0].event, 'saved_chat');
    assert.equal(sent[0].photo.source, 'chat');
    assert.equal(sent[0].photo.media_type, 'image/jpeg');
    assert.ok((await skel.host.callTool('gallery', 'app_gallery_save', { image: 3, title: 'Pes', caption: 'Pes.', tags: ['pes'] }, turn)).isError, 'there is no third picture');
  });

  await test('app_gallery_search answers Kacey and sends the hits to the chat', async () => {
    const sent = [];
    const out = await skel.host.callTool('gallery', 'app_gallery_search', { query: 'zvíře' }, { images: [], send: (f) => sent.push(f) });
    assert.match(textOf(out), /nejpodobnější první/);
    assert.match(textOf(out), /pes/i);
    assert.equal(sent[0].event, 'hits');
    assert.equal(sent[0].query, 'zvíře');
    assert.ok(sent[0].photos.length >= 1);
    const none = await skel.host.callTool('gallery', 'app_gallery_search', { query: 'kvantový počítač' }, { send: () => {} });
    assert.match(textOf(none), /Nic podobného/);
  });

  await test('the chat side: tools, aliases from mcp__kacey-app__, the persona', () => {
    const l = skel.llm();
    assert.ok(l.allowedTools.includes('mcp__gallery__app_gallery_save'));
    assert.ok(l.allowedTools.includes('mcp__gallery__app_gallery_search'));
    assert.equal(l.toolAliases['mcp__kacey-app__app_gallery_save'], 'mcp__gallery__app_gallery_save');
    assert.ok(l.persona.some((p) => p.id === 'gallery' && /Galerie fotek/.test(p.text)));
  });

  await test('gallery.v1: get, list, count, file, describeForModel, types', async () => {
    const s = svc();
    assert.equal(s.get('nope'), null);
    assert.ok(s.count() >= 3);
    const list = await s.list({ tag: 'hory' });
    assert.deepEqual(list.photos.map((p) => p.id), ['pold1']);
    const f = s.file('pold1');
    assert.equal(f.name, 'hory.png');
    assert.equal(path.dirname(f.path), oldDir);
    assert.match(s.describeForModel(s.get('pold1')), /Hřeben v zimě/);
    assert.equal(s.types()['image/png'], 'png');
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['index.js', 'gallery.js', 'view.html', 'view.css', 'sheets.html']) {
      assert.equal((await fetch(`${url}/plugins/gallery/client/${f}`)).status, 200, f);
    }
    assert.notEqual((await fetch(`${url}/plugins/gallery/server/index.js`)).status, 200);
  });

  await test('disabled: the routes are gone (404) and the service is withdrawn; enabled again: back', async () => {
    await skel.host.disable('gallery');
    assert.equal((await fetch(url + '/api/gallery')).status, 404);
    assert.equal((await fetch(url + '/p/gallery/photos')).status, 404);
    assert.equal(skel.services.has('gallery.v1'), false);
    await skel.host.enable('gallery');
    assert.equal((await j(url + '/api/gallery')).status, 200);
    assert.equal(skel.services.has('gallery.v1'), true);
  });
} finally {
  await b.close();
}

/* A second boot: no second import, the photos are still there. */
b = await boot(ws, { http: false, config: { services: { llm } } });
try {
  await test('reboot: imported once, nothing duplicated', async () => {
    const r = await b.skel.services.use('gallery.v1').list();
    assert.equal(r.photos.filter((p) => p.id === 'pold1').length, 1);
    assert.equal(r.photos.some((p) => p.id === 'pold2'), false, 'the deleted Kacey 1 photo is not imported again');
  });
} finally {
  await b.close();
}

delete process.env.KACEY_GALLERY_DIR;
try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`gallery plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
