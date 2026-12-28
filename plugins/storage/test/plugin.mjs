// The storage plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import of kacey_file out of klaus.db, the bytes staying in Kacey 1's
// STORAGE_DIR), the Kacey 1 routes (/api/storage…, raw upload, download and
// náhled headers) and the plugin's own (/p/storage/…), the `storage` frames
// with origin, Kacey's app_storage (open on her own page), storage.v1, the
// persona and the tool alias, disable / enable, a reboot without a second
// import, the client files; and a plugin without STORAGE_DIR writing to its
// own data folder.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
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
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'storage', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };
const OLD = path.join(root, 'kacey1-storage');      // Kacey 1's STORAGE_DIR with its bytes
mkdirSync(OLD, { recursive: true });

/* Kacey 1's rows (db.js SCHEMA of KC 1.0.23) and their bytes. */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_file (
  file_id TEXT PRIMARY KEY, name TEXT NOT NULL, media_type TEXT NOT NULL DEFAULT '', bytes INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT 'desktop' CHECK (device IN ('desktop','phone','kacey')), deleted_at TEXT, created_at TEXT NOT NULL);`);
const ins = legacy.prepare('INSERT INTO kacey_file (file_id, name, media_type, bytes, device, deleted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
ins.run('fold001', 'Faktura říjen.pdf', 'application/pdf', 12, 'phone', null, '2026-10-01T10:00:00.000Z');
ins.run('fold002', 'Poznámky.md', 'text/markdown', 6, 'desktop', null, '2026-10-02T10:00:00.000Z');
ins.run('fold003', 'Smazaná záloha.zip', 'application/zip', 2, 'kacey', new Date(Date.now() - 3600e3).toISOString(), '2026-09-01T10:00:00.000Z');
legacy.close();
writeFileSync(path.join(OLD, 'fold001'), '%PDF-1.7 abc');
writeFileSync(path.join(OLD, 'fold002'), '# ahoj');
writeFileSync(path.join(OLD, 'fold003'), 'PK');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const textOf = (out) => (typeof out === 'string' ? out : out.content.map((c) => c.text).join('\n'));

let b = await boot(ws, { http: true, config: { STORAGE_DIR: OLD } });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('storage.v1');
  const sentHere = [];
  const call = (args, images = []) => skel.host.callTool('storage', 'app_storage', args, { images, uiContext: {}, send: (f) => sentHere.push(f) });

  await test('runs; migrations recorded; Kacey 1 rows (incl. the one deleted today) imported; bytes read from STORAGE_DIR', async () => {
    assert.equal(skel.host.get('storage')?.status, 'running', JSON.stringify(skel.host.get('storage')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'storage' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js', '003_files_home.js']);
    assert.deepEqual(svc().list().files.map((f) => f.id), ['fold002', 'fold001']);
    assert.equal(svc().get('fold001').device, 'phone');
    assert.equal(svc().pathOf('fold001'), path.join(OLD, 'fold001'));
    const back = svc().restore(['fold003']);
    assert.equal(back[0].name, 'Smazaná záloha.zip', 'Vrátit across the port');
  });

  await test('Kacey 1 routes: list, raw upload with headers, download, náhled; frames with origin; /p/storage/ too', async () => {
    const l = await j(url + '/api/storage');
    assert.equal(l.status, 200);
    assert.equal(l.body.ok, true);
    assert.equal(l.body.files.length, 3);
    assert.equal(l.body.max_file_bytes, 4 * 1024 ** 3);
    const before = b.frames.length;
    const up = await j(url + '/api/storage', {
      method: 'POST', body: 'mléko\nvejce\n',
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('Nákup.txt'), 'x-file-type': 'text/plain', 'x-device': 'phone', 'x-origin': 'pA' },
    });
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const f = up.body.file;
    assert.equal(f.name, 'Nákup.txt');
    assert.equal(f.device, 'phone');
    assert.equal(readFileSync(path.join(OLD, f.id), 'utf8'), 'mléko\nvejce\n', 'new bytes in the configured folder');
    const fr = b.frames.slice(before).filter((x) => x.type === 'storage');
    assert.deepEqual(fr.map((x) => [x.event, x.file?.id, x.origin]), [['added', f.id, 'pA']]);
    const dl = await fetch(url + `/api/storage/${f.id}/download`);
    assert.equal(dl.status, 200);
    assert.doesNotMatch(dl.headers.get('content-security-policy') || '', /sandbox/, 'a sandboxed download is blocked on a phone');
    assert.equal(dl.headers.get('content-security-policy'), "default-src 'none'");
    assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
    assert.match(dl.headers.get('content-disposition'), /attachment/);
    assert.match(dl.headers.get('content-disposition'), /filename="Nákup\.txt"/, 'a Latin-1 name as it is, with its extension');
    const cz = await fetch(url + '/api/storage/fold001/download');
    assert.equal(cz.status, 200);
    assert.match(cz.headers.get('content-disposition'), /filename\*=UTF-8''Faktura%20%C5%99%C3%ADjen\.pdf/, 'ř and í kept, .pdf kept');
    assert.equal(cz.headers.get('content-type'), 'application/octet-stream');
    assert.equal(await cz.text(), '%PDF-1.7 abc');
    assert.equal(dl.headers.get('content-type'), 'application/octet-stream', 'no browser renames it by its type');
    assert.equal(await dl.text(), 'mléko\nvejce\n');
    const vw = await fetch(url + `/api/storage/${f.id}/view`);
    assert.equal(vw.status, 200);
    assert.equal(vw.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(vw.headers.get('content-security-policy'), 'sandbox');
    const pdf = await fetch(url + '/api/storage/fold001/view');
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-security-policy'), null, 'a real PDF is drawn unsandboxed');
    assert.equal((await fetch(url + '/api/storage/fnope/download')).status, 404);
    assert.equal((await fetch(url + '/api/storage/fold003/view')).status, 404, 'a zip has no náhled');
    const del = await j(url + '/api/storage/delete', { method: 'POST', json: { ids: [f.id], origin: 'pA' } });
    assert.equal(del.status, 200);
    assert.equal((await j(url + '/api/storage/delete', { method: 'POST', json: { ids: ['fnope'] } })).status, 404);
    const res = await j(url + '/api/storage/restore', { method: 'POST', json: { ids: [f.id], origin: 'pA' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.files[0].id, f.id);
    assert.equal((await j(url + '/api/storage/restore', { method: 'POST', json: { ids: ['fnope'] } })).status, 404);
    const evs = b.frames.slice(before).filter((x) => x.type === 'storage').map((x) => [x.event, x.origin]);
    assert.deepEqual(evs, [['added', 'pA'], ['removed', 'pA'], ['restored', 'pA']]);
    const p = await j(url + '/p/storage/api/storage');
    assert.equal(p.status, 200);
    assert.equal(p.body.files.length, 4);
  });

  await test('app_storage: list, write, save_image from the turn, delete / restore, open on her own page', async () => {
    assert.match(textOf(await call({ action: 'list', query: 'faktura' })), /1 z 4 .*\n- \(fold001\) „Faktura říjen\.pdf“/);
    const w = await call({ action: 'write', name: 'Seznam', text: 'a\nb' });
    assert.ok(!w.isError, textOf(w));
    assert.equal(svc().find('seznam').name, 'Seznam.txt');
    const PNG = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
    assert.ok(!(await call({ action: 'save_image', name: 'Účtenka' }, [{ media_type: 'image/png', data: PNG }])).isError);
    assert.equal(svc().find('uctenka').name, 'Účtenka.png');
    assert.ok((await call({ action: 'save_image' })).isError, 'no photo in the chat');
    assert.match(textOf(await call({ action: 'delete', files: ['seznam'] })), /Smazáno: „Seznam\.txt“/);
    assert.match(textOf(await call({ action: 'restore', files: ['seznam'] })), /Zpátky v úložišti/);
    sentHere.length = 0;
    await call({ action: 'open', files: ['faktura'] });
    assert.deepEqual(sentHere, [{ type: 'storage', event: 'open', id: 'fold001' }]);
  });

  await test('the chat side: tool, alias from mcp__kacey-app__, the persona', () => {
    const l = skel.llm();
    assert.ok(l.allowedTools.includes('mcp__storage__app_storage'));
    assert.equal(l.toolAliases['mcp__kacey-app__app_storage'], 'mcp__storage__app_storage');
    assert.ok(l.persona.some((p) => p.id === 'storage' && /app_storage/.test(p.text)));
  });

  await test('storage.v1: write, find, totals, remove', () => {
    const s = svc();
    const f = s.write({ name: 'Ze služby.txt', data: 'x' });
    assert.equal(f.device, 'kacey');
    assert.equal(s.find('sluzby').id, f.id);
    assert.ok(s.totals().count >= 6);
    assert.equal(s.remove([f.id])[0].id, f.id);
    assert.equal(s.maxFileBytes(), 4 * 1024 ** 3);
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/view.js', 'client/util.js', 'client/view.html', 'client/sheet.html', 'client/view.css', 'shared/filekind.js']) {
      assert.equal((await fetch(`${url}/plugins/storage/${f}`)).status, 200, f);
    }
    assert.notEqual((await fetch(`${url}/plugins/storage/server/index.js`)).status, 200);
  });

  await test('disabled: routes 404, service gone; enabled again: back', async () => {
    await skel.host.disable('storage');
    assert.equal((await fetch(url + '/api/storage')).status, 404);
    assert.equal(skel.services.has('storage.v1'), false);
    await skel.host.enable('storage');
    assert.equal((await j(url + '/api/storage')).status, 200);
  });
} finally {
  await b.close();
}

b = await boot(ws, { http: false, config: { STORAGE_DIR: OLD } });
try {
  await test('reboot: imported once — a Kacey 1 row is not duplicated or brought back', () => {
    const s = b.skel.services.use('storage.v1');
    assert.equal(s.list().files.filter((f) => f.id === 'fold001').length, 1);
    assert.equal(s.list().files.length, 6);
  });
} finally {
  await b.close();
}

/* Without STORAGE_DIR (a fresh install): the plugin's own data folder. */
const ws2 = { ...ws, kaceyDb: path.join(root, 'data2', 'kacey.db'), dataDir: path.join(root, 'data2'), klausDb: path.join(root, 'none.db') };
b = await boot(ws2, { http: false });
try {
  await test('no STORAGE_DIR: bytes go to data/plugins/storage/files', () => {
    const s = b.skel.services.use('storage.v1');
    const f = s.write({ name: 'a.txt', data: 'a' });
    assert.ok(existsSync(path.join(ws2.dataDir, 'plugins', 'storage', 'files', f.id)));
  });
} finally {
  await b.close();
}

/* 1.0.8: the files come home from <app>/data/storage, copied. */
const oldData = path.join(root, 'app-data');
mkdirSync(path.join(oldData, 'storage'), { recursive: true });
cpSync(OLD, path.join(oldData, 'storage'), { recursive: true });
const ws3 = { ...ws, kaceyDb: path.join(root, 'data3', 'kacey.db'), dataDir: path.join(root, 'data3') };
b = await boot(ws3, { http: false, config: { OLD_DATA_DIR: oldData } });
try {
  await test('003_files_home: every known file copied into the plugin folder, the old folder untouched', () => {
    const s = b.skel.services.use('storage.v1');
    assert.equal(s.pathOf('fold001'), path.join(ws3.dataDir, 'plugins', 'storage', 'files', 'fold001'));
    assert.equal(readFileSync(s.pathOf('fold001'), 'utf8'), '%PDF-1.7 abc');
    assert.ok(existsSync(path.join(oldData, 'storage', 'fold001')));
    assert.ok(existsSync(path.join(ws3.dataDir, 'plugins', 'storage', 'files', 'fold003')), 'deleted today: Vrátit still works');
  });
} finally {
  await b.close();
}

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`storage plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
