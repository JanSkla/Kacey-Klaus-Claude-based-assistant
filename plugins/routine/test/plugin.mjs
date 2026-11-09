// The routine plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import out of klaus.db — an old-shaped kacey_routine_block without
// room/who/kind, overrides with their ids, a cemented day, kv routine.hours /
// history_since / cemented_through), cementing at start (routine.cemented),
// the routine.v1 service, the legacy app section `routine` with the
// app_changed broadcast, the frozen routes /api/routine/days and
// /api/routine/alter (+ /p/routine/...), Kacey's tools (app_changed with the
// undo), describe for app_read, disable / enable, a reboot without a second
// import, and the client files being served.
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
const { addDays, logicalToday, dowOf } = await import(pathToFileURL(path.join(REPO, 'public', 'js', 'core', 'due.js')).href);

/* A workspace inside the repo (so the copied plugin resolves zod and finds public/js/core). */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'routine', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Dates around the real today (the skeleton's clock is the real one). */
const T = logicalToday(new Date(), 4);
const SINCE = addDays(T, -3);
const TOMORROW = addDays(T, 1);
const dowT1 = dowOf(TOMORROW);

/* Kacey 1 rows: a block table from before rooms and teachers, overrides, one cemented day, kv. */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_routine_block (
  day INTEGER NOT NULL, slot INTEGER NOT NULL, category TEXT NOT NULL, note TEXT, PRIMARY KEY (day, slot))`);
const blk = legacy.prepare('INSERT INTO kacey_routine_block VALUES (?, ?, ?, ?)');
for (let d = 0; d < 7; d++) for (let s = 72; s < 76; s++) blk.run(d, s, 'gym', s === 72 ? 'Běh' : null);   // 18:00–19:00 every day
blk.run(9, 1, 'gym', null);                                                                                // junk: no such day
legacy.exec(`CREATE TABLE kacey_routine_override (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, kind TEXT NOT NULL, slot_from INTEGER NOT NULL, slot_to INTEGER NOT NULL,
  category TEXT, note TEXT, room TEXT, who TEXT, reason TEXT, group_id INTEGER, group_kind TEXT, overlap TEXT,
  origin TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL)`);
legacy.prepare(`INSERT INTO kacey_routine_override (id, date, kind, slot_from, slot_to, category, reason, origin, created_at)
  VALUES (7, ?, 'cancel', 72, 76, 'gym', 'nemoc', 'kacey', 'x')`).run(TOMORROW);
legacy.exec(`CREATE TABLE kacey_routine_day (date TEXT PRIMARY KEY, blocks TEXT NOT NULL, altered INTEGER NOT NULL DEFAULT 0,
  cemented_at TEXT NOT NULL, source TEXT NOT NULL, amended_at TEXT, prev_blocks TEXT)`);
legacy.prepare(`INSERT INTO kacey_routine_day VALUES (?, ?, 0, 'x', 'rollover', NULL, NULL)`)
  .run(SINCE, JSON.stringify([{ cat: 'gym', s: 1080, e: 1140, slot: 72, note: 'Běh', src: 'template', state: 'template' }]));
legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)');
const kv = legacy.prepare('INSERT INTO kacey_kv VALUES (?, ?, ?)');
kv.run('routine.hours', JSON.stringify({ wake: 390, sleep: 1380 }), 'x');
kv.run('routine.history_since', JSON.stringify(SINCE), 'x');
kv.run('routine.cemented_through', JSON.stringify(SINCE), 'x');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

let b = await boot(ws, { http: true });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('routine.v1');

  await test('runs; migrations recorded; Kacey 1 routine imported', () => {
    const st = Object.fromEntries(skel.host.list().map((p) => [p.id, p.status]));
    assert.equal(st.routine, 'running', JSON.stringify(skel.host.get('routine')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'routine' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js']);
    const w = svc().read();
    assert.equal(Object.keys(w.grid).length, 28, 'the junk row is skipped');
    assert.equal(w.notes['0-72'], 'Běh');
    assert.deepEqual([w.wake, w.sleep], [390, 1380]);
    assert.deepEqual(w.overrides.map((o) => [o.id, o.date, o.reason, o.origin]), [[7, TOMORROW, 'nemoc', 'kacey']]);
    assert.equal(svc().historySince(), SINCE);
    assert.equal(svc().snapshot(SINCE).source, 'rollover');
  });

  await test('cementing at start: the days since the last one, routine.cemented', () => {
    assert.ok(svc().snapshot(addDays(T, -1)), 'yesterday cemented');
    assert.ok(svc().snapshot(addDays(T, -2)));
    assert.equal(svc().snapshot(T), null, 'today is live');
    assert.deepEqual(svc().cementDue(), [], 'idempotent');
    const ev = b.frames.find((x) => x.type === 'event' && x.name === 'routine.cemented');
    assert.ok(ev, 'routine.cemented reached the browsers');
    assert.deepEqual(ev.payload.dates, [addDays(T, -2), addDays(T, -1)]);
  });

  await test('the date view: tomorrow has the imported cancel; the job is scheduled', () => {
    const v = svc().dayView(TOMORROW);
    assert.equal(v.kind, 'live');
    assert.equal(v.blocks.find((x) => x.cat === 'gym').state, 'cancelled');
    assert.equal(svc().document({ from: addDays(T, -1), to: T }).days[addDays(T, -1)].date, addDays(T, -1));
    assert.ok(dowT1 >= 0);
  });

  await test('legacy app section: read, write, app_changed with origin; overrides read-only', () => {
    const doc = skel.appSections.read();
    assert.equal(doc.routine.wake, 390);
    const before = b.frames.length;
    const out = skel.appSections.write('routine', { ...doc.routine, grid: { ...doc.routine.grid, '0-40': 'work' }, overrides: [], wake: 420 }, { origin: 'pA' });
    assert.equal(out.value.grid['0-40'], 'work');
    assert.equal(out.value.wake, 420);
    assert.equal(out.value.overrides.length, 1, 'a page cannot drop the overrides');
    const f = b.frames.slice(before).find((x) => x.type === 'app_changed');
    assert.deepEqual(f, { type: 'app_changed', section: 'routine', origin: 'pA' });
    const ev = b.frames.slice(before).find((x) => x.type === 'event' && x.name === 'routine.changed');
    assert.deepEqual(ev.payload, { what: 'week', origin: 'pA' });
  });

  await test('frozen routes: /api/routine/days and /api/routine/alter (and /p/routine/…)', async () => {
    const d = await j(`${url}/api/routine/days?from=${addDays(T, -1)}&to=${TOMORROW}`);
    assert.equal(d.status, 200);
    assert.equal(d.body.today, T);
    assert.equal(d.body.since, SINCE);
    assert.deepEqual(Object.keys(d.body.days), [addDays(T, -1), T, TOMORROW]);
    assert.equal(d.body.days[addDays(T, -1)].kind, 'cemented');
    assert.equal((await j(`${url}/api/routine/days?from=x`)).status, 400);
    const p = await j(`${url}/p/routine/days?from=${T}`);
    assert.equal(p.status, 200);
    assert.deepEqual(Object.keys(p.body.days), [T]);

    const before = b.frames.length;
    const a = await j(`${url}/api/routine/alter`, { method: 'POST', json: { op: 'add', date: TOMORROW, from: '10:00', to: '11:00', category: 'free', note: 'Doktor' } });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.ok(a.body.ok && a.body.id);
    assert.match(a.body.summary, /přidáno/);
    assert.deepEqual(b.frames.slice(before).find((x) => x.type === 'app_changed'), { type: 'app_changed', section: 'routine_days', quiet: true });
    const past = await j(`${url}/api/routine/alter`, { method: 'POST', json: { op: 'cancel', date: addDays(T, -1), from: '18:00', to: '19:00' } });
    assert.equal(past.status, 409, 'a cemented day: only Kacey');
    assert.match(past.body.error, /Kacey/);
    const bad = await j(`${url}/p/routine/alter`, { method: 'POST', json: { op: 'nope' } });
    assert.equal(bad.status, 400);
  });

  await test("Kacey's tools through the host: app_changed with the undo; describe for app_read", async () => {
    let before = b.frames.length;
    const out = await skel.host.callTool('routine', 'app_routine_paint', { blocks: [{ days: ['po'], from: '08:00', to: '10:00', category: 'study', note: 'Statistika', room: 'T1:B1-12', kind: 'pr' }] });
    assert.ok(!out.isError, JSON.stringify(out));
    assert.match(out.content[0].text, /Natřeno 8 patnáctiminutových bloků \(2 h\)/);
    assert.match(out.content[0].text, /po: 08:00-10:00 study "Statistika" \(přednáška, T1:B1-12\)/);
    let f = b.frames.slice(before).find((x) => x.type === 'app_changed');
    assert.equal(f.section, 'routine');
    assert.ok(f.undo && f.undo.grid && !f.undo.grid['0-32'], 'the week before, for Vrátit zpět');

    const night = await skel.host.callTool('routine', 'app_routine_paint', { blocks: [{ days: ['po'], from: '02:00', to: '03:00', category: 'work' }] });
    assert.ok(night.isError);
    assert.match(night.content[0].text, /Nenatřeno nic/);

    const hours = await skel.host.callTool('routine', 'app_routine_hours', { wake: '06:00', sleep: '08:00' });
    assert.ok(hours.isError, 'less than 4 hours');
    const er = await skel.host.callTool('routine', 'app_routine_erase', { days: ['po'], from: '08:00', to: '09:00' });
    assert.match(er.content[0].text, /Smazáno 4 bloků/);

    before = b.frames.length;
    const alt = await skel.host.callTool('routine', 'app_routine_alter', { op: 'cancel', date: addDays(T, -1), from: '18:00', to: '19:00', reason: 'zapomněl jsem' });
    assert.ok(!alt.isError, JSON.stringify(alt));
    assert.match(alt.content[0].text, /už zapsaný den\) opraven/);
    f = b.frames.slice(before).find((x) => x.type === 'app_changed');
    assert.deepEqual(f, { type: 'app_changed', section: 'routine_days' });
    const fail = await skel.host.callTool('routine', 'app_routine_alter', { op: 'cancel', date: 'zítra' });
    assert.ok(fail.isError);
    assert.match(fail.content[0].text, /Nic se nezměnilo/);

    const d = skel.describe().filter((x) => x.plugin === 'routine');
    assert.equal(d.length, 1);
    assert.equal(d[0].raw, true);
    assert.match(d[0].text, /^ROUTINE \(vstávání 07:00, spánek 23:00\):\npo: /);
    assert.match(d[0].text, /ROUTINE DAYS \(konkrétní dny; posledních 7 jen upravené, dalších 14 všechny\):\n/);
    assert.match(d[0].text, /\* dnes /);
    const llm = skel.llm();
    assert.ok(llm.allowedTools.includes('mcp__routine__app_routine_alter'));
    assert.equal(llm.toolAliases['mcp__kacey-app__app_routine_paint'], 'mcp__routine__app_routine_paint');
    assert.ok(llm.persona.some((p) => p.id === 'routine' && /Rutina na konkrétní den/.test(p.text)));
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/planner.js', 'client/planner.html', 'client/view.css']) {
      const r = await fetch(`${url}/plugins/routine/${f}`);
      assert.equal(r.status, 200, f);
    }
    const s = await fetch(`${url}/plugins/routine/server/days.js`);
    assert.notEqual(s.status, 200);
    const c = await j(`${url}/api/plugins/client`);
    assert.ok(c.body.plugins.some((p) => p.id === 'routine'));
  });

  await test('disabled: no service, no section, routes fall through; enabled again', async () => {
    await skel.host.disable('routine');
    assert.equal(skel.services.has('routine.v1'), false);
    assert.equal(skel.appSections.has('routine'), false);
    const r = await fetch(`${url}/api/routine/days?from=${T}`);
    assert.equal(r.status, 404, 'nothing else serves it in the test app');
    await skel.host.enable('routine');
    assert.equal(skel.services.has('routine.v1'), true);
    assert.equal(skel.appSections.has('routine'), true);
  });
} finally {
  await b.close();
}

await test('reboot keeps the data, no second import', async () => {
  b = await boot(ws, { http: false });
  try {
    const n = b.skel.db.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'routine'`).get().n;
    assert.equal(n, 2);
    const w = b.skel.services.use('routine.v1').read();
    assert.equal(w.grid['0-40'], 'work', 'the page\'s write stayed');
    assert.equal(w.grid['0-32'], undefined, 'the erase stayed');
    assert.equal(w.overrides.filter((o) => o.id === 7).length, 1, 'the import did not run twice');
  } finally { await b.close(); }
});

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
console.log(`routine plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
