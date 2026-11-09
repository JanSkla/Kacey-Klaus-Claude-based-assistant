// The journal plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import of kacey_journal_entry out of klaus.db), the legacy app
// section `journal` (whole-journal write, app_changed with the origin), the
// per-entry routes, Kacey's tool (app_changed with undo), describe (titles
// only), notes.v1 (local_only texts stay in), disable / enable, a reboot
// without a second import, and the client files being served.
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

/* A workspace inside the repo (so the copied plugin resolves zod and express). */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'journal', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1 rows (db.js SCHEMA of KC 1.0.23). */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_journal_entry (
  entry_id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
  unfinished INTEGER NOT NULL DEFAULT 1 CHECK (unfinished IN (0,1)),
  sensitivity TEXT NOT NULL DEFAULT 'local_only' CHECK (sensitivity IN ('cloud_safe','local_only')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
const ins = legacy.prepare('INSERT INTO kacey_journal_entry (entry_id, title, body, tags, unfinished, sensitivity, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
ins.run('j1', 'Dlouhý den', 'Dlouhý den. TAJNÝ TEXT o práci.', '["práce"]', 0, 'local_only', '2026-11-07T21:40:00.000Z', '2026-11-07T21:55:00.000Z');
ins.run('j2', 'Veřejná poznámka', 'Tohle smí ven.', 'rozbité', 0, 'cloud_safe', '2026-11-08T09:00:00.000Z', '2026-11-08T09:00:00.000Z');
ins.run('j3', 'Ráno', 'Ráno', '[]', 1, 'local_only', '2026-11-09T07:00:00.000Z', '2026-11-09T07:00:00.000Z');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const textOf = (out) => (typeof out === 'string' ? out : out.content[0].text);
const tick = async () => { await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); };

let b = await boot(ws, { http: true });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('notes.v1');

  await test('runs; migrations recorded; Kacey 1 entries imported', () => {
    const st = Object.fromEntries(skel.host.list().map((p) => [p.id, p.status]));
    assert.equal(st.journal, 'running', JSON.stringify(skel.host.get('journal')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'journal' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js']);
    const doc = skel.appSections.read();
    assert.deepEqual(doc.journal.entries.map((e) => e.id), ['j1', 'j2', 'j3'], 'oldest first');
    const e1 = doc.journal.entries[0];
    assert.deepEqual(e1, {
      id: 'j1', created: '2026-11-07T21:40:00.000Z', updated: '2026-11-07T21:55:00.000Z', title: 'Dlouhý den',
      text: 'Dlouhý den. TAJNÝ TEXT o práci.', tags: ['práce'], unfinished: false, sensitivity: 'local_only',
    });
    assert.deepEqual(doc.journal.entries[1].tags, [], 'broken tags JSON became an empty list');
    assert.equal(doc.journal.entries[1].sensitivity, 'cloud_safe');
    assert.equal(doc.journal.entries[2].unfinished, true);
  });

  await test('legacy app section: a page saves the whole journal; app_changed carries its origin', async () => {
    const doc = skel.appSections.read();
    const before = b.frames.length;
    const next = doc.journal.entries.map((e) => (e.id === 'j3' ? { ...e, text: 'Ráno bylo fajn', title: 'Ráno bylo fajn', unfinished: false } : e))
      .concat([{ id: 'j4', created: '2026-11-09T12:00:00.000Z', updated: '2026-11-09T12:00:00.000Z', title: 'Nový', text: 'Nový', tags: ['den'], unfinished: true }]);
    const out = skel.appSections.write('journal', { entries: next }, { origin: 'pA' });
    assert.equal(out.entries.length, 4);
    assert.equal(out.entries.find((e) => e.id === 'j3').unfinished, false);
    assert.equal(out.entries.find((e) => e.id === 'j2').sensitivity, 'cloud_safe');
    assert.equal(out.entries.find((e) => e.id === 'j4').sensitivity, 'local_only');
    const f = b.frames.slice(before).find((x) => x.type === 'app_changed');
    assert.deepEqual(f, { type: 'app_changed', section: 'journal', origin: 'pA' });
    await tick();
    const ev = b.frames.slice(before).find((x) => x.type === 'event' && x.name === 'journal.changed');
    assert.ok(ev, 'journal.changed reaches the browsers');
    assert.equal(ev.payload.op, 'replace');
    assert.equal(ev.payload.count, 4);
    // over HTTP, as store.js does it
    const r = await j(`${url}/api/plugins`);
    assert.ok(r.body.plugins.some((p) => p.id === 'journal'));
  });

  await test('per-entry routes under /p/journal', async () => {
    const list = await j(`${url}/p/journal/entries`);
    assert.equal(list.status, 200);
    assert.equal(list.body.entries.length, 4);
    const put = await fetch(`${url}/p/journal/entries/j4`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entry: { tags: ['den', 'sen'] }, origin: 'pB' }) });
    const pb = await put.json();
    assert.equal(put.status, 200);
    assert.deepEqual(pb.entry.tags, ['den', 'sen']);
    assert.equal(pb.entry.text, 'Nový', 'only the sent fields change');
    const one = await j(`${url}/p/journal/entries/j4`);
    assert.equal(one.body.entry.id, 'j4');
    const del = await fetch(`${url}/p/journal/entries/j4?origin=pB`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    const gone = await fetch(`${url}/p/journal/entries/j4`);
    assert.equal(gone.status, 404);
    const last = b.frames.filter((x) => x.type === 'app_changed').pop();
    assert.deepEqual(last, { type: 'app_changed', section: 'journal', origin: 'pB' });
  });

  await test("Kacey's tool: same answer as Kacey 1, app_changed with the journal before (undo)", async () => {
    const before = b.frames.length;
    const out = await skel.host.callTool('journal', 'app_journal_add', { text: 'Dnes jsem konečně dopsal tu zprávu. Úleva.', tags: ['práce'] });
    assert.ok(!out.isError, JSON.stringify(out));
    assert.equal(textOf(out), 'Zápis uložen: "Dnes jsem konečně dopsal tu zprávu" (7 slov).');
    const f = b.frames.slice(before).find((x) => x.type === 'app_changed');
    assert.equal(f.section, 'journal');
    assert.equal(f.origin, undefined, 'no origin: every page offers Vrátit zpět');
    assert.deepEqual(f.undo.entries.map((e) => e.id), ['j1', 'j2', 'j3']);
    const now = skel.appSections.read().journal.entries;
    assert.equal(now.length, 4);
    assert.equal(now[3].unfinished, false);
    assert.deepEqual(now[3].tags, ['práce']);
    // Vrátit zpět = the page writes the previous journal back
    skel.appSections.write('journal', f.undo, { origin: 'pA' });
    assert.equal(skel.appSections.read().journal.entries.length, 3);
    const empty = await skel.host.callTool('journal', 'app_journal_add', { text: '   ' });
    assert.equal(empty.isError, true);
    assert.equal(textOf(empty), 'Prázdný zápis.');
    const llm = skel.llm();
    assert.ok(llm.allowedTools.includes('mcp__journal__app_journal_add'));
    assert.equal(llm.toolAliases['mcp__kacey-app__app_journal_add'], 'mcp__journal__app_journal_add');
    assert.ok(llm.persona.some((p) => p.id === 'journal' && /Deník/.test(p.text)));
  });

  await test('describe for app_read: titles only; notes.v1 keeps local_only texts in', () => {
    const d = skel.describe().filter((x) => x.plugin === 'journal');
    assert.equal(d.length, 1);
    assert.equal(d[0].title, 'Journal');
    assert.equal(d[0].text, '- (j1) 2026-11-07T21:40 "Dlouhý den"\n- (j2) 2026-11-08T09:00 "Veřejná poznámka"\n- (j3) 2026-11-09T07:00 "Ráno bylo fajn"');
    assert.ok(!/TAJNÝ/.test(JSON.stringify(d)));
    assert.equal(svc().count(), 3);
    const metas = svc().list();
    assert.ok(metas.every((m) => !('text' in m)));
    assert.equal(metas[0].words, 6);
    assert.equal(svc().get('j1').text, null, 'local_only text is not handed out by default');
    assert.equal(svc().get('j1', { includeLocal: true }).text, 'Dlouhý den. TAJNÝ TEXT o práci.');
    assert.equal(svc().get('j2').text, 'Tohle smí ven.');
    assert.equal(svc().get('nope'), null);
    const hits = svc().search('den');
    assert.ok(hits.find((h) => h.id === 'j1').excerpt === null);
    assert.equal(svc().search('smí')[0].excerpt, 'Tohle smí ven.');
    assert.equal(svc().describe(), d[0].text);
    const added = svc().add({ text: 'Ze služby.' });
    assert.equal(added.title, 'Ze služby');
    assert.equal(svc().count(), 4);
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/journal.js', 'client/library.js', 'client/view.html', 'client/library.html', 'client/view.css', 'shared/journal.js']) {
      const r = await fetch(`${url}/plugins/journal/${f}`);
      assert.equal(r.status, 200, f);
    }
    const s = await fetch(`${url}/plugins/journal/server/store.js`);
    assert.notEqual(s.status, 200);
    const c = await j(`${url}/api/plugins/client`);
    const mine = c.body.plugins.find((p) => p.id === 'journal');
    assert.ok(mine);
    assert.deepEqual(mine.manifest.surfaces.views.map((v) => v.id), ['journal', 'library']);
  });

  await test('disabled: no service, no section, no routes; enabled again', async () => {
    await skel.host.disable('journal');
    assert.equal(skel.services.has('notes.v1'), false);
    assert.equal(skel.appSections.has('journal'), false);
    const off = await fetch(`${url}/p/journal/entries`);
    assert.equal(off.status, 404);
    await skel.host.enable('journal');
    assert.equal(skel.services.has('notes.v1'), true);
    assert.equal(skel.appSections.has('journal'), true);
    assert.equal(svc().count(), 4);
  });
} finally {
  await b.close();
}

await test('reboot keeps the data, no second import', async () => {
  b = await boot(ws, { http: false });
  try {
    const n = b.skel.db.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'journal'`).get().n;
    assert.equal(n, 2);
    const es = b.skel.appSections.read().journal.entries;
    assert.equal(es.length, 4);
    assert.equal(es.find((e) => e.id === 'j3').title, 'Ráno bylo fajn', 'the edit survived; the Kacey 1 row did not come back over it');
  } finally { await b.close(); }
});

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
console.log(`journal plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
