// The calendar plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import out of klaus.db — kacey_event_flag, kacey_event_response,
// kv calendar.sync and settings.calOn, junk skipped), the calendar.v1
// service (month, day, range, nextUp, tentative, invitations), the frozen
// routes under /api/calendar (+ /p/calendar/...), the routine plugin's
// cemented days in the month (enhances routine.v1), the app section calOn,
// Kacey's tools, a failed sync answered 502 with the calendar_sync frames,
// persona + tool aliases, the client files, disable / enable, a reboot
// without a second import.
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
const { CAL_SCHEMA } = await import('./_rig.mjs');

/* A workspace inside the repo (so the copied plugins resolve zod and find the core libs). */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'calendar', part), { recursive: true });
const ROUTINE = path.join(REPO, 'plugins', 'routine');
for (const part of readdirSync(ROUTINE)) if (part !== 'test') cpSync(path.join(ROUTINE, part), path.join(pluginsDir, 'routine', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inHours = (h) => new Date(Date.now() + h * 3600000);
const MONTH = localDate(new Date()).slice(0, 7);
const LONG_START = new Date(Date.now() + 26 * 3600000);

/* klaus.db: klaus_memory's calendar + Kacey 1's own rows (the old db.js schema). */
const k = new DatabaseSync(ws.klausDb);
k.exec(CAL_SCHEMA);
const ev = k.prepare(`INSERT INTO calendar_event (event_id, title, starts_at, ends_at, source, source_meta, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'x')`);
ev.run('ev_soon', 'Zubař', inHours(2).toISOString(), inHours(3).toISOString(), 'osobní', null);
ev.run('ev_poster', 'Koncert', inHours(5).toISOString(), inHours(7).toISOString(), 'osobní', null);
ev.run('ev_invite', 'PU4 Testing', inHours(20).toISOString(), inHours(20.5).toISOString(), 'práce', null);
ev.run('ev_meta', 'Retro', inHours(30).toISOString(), inHours(31).toISOString(), 'práce', JSON.stringify({ attendees: [{ self: true, responseStatus: 'tentative' }] }));
ev.run('ev_trip', 'Dovolená', LONG_START.toISOString(), new Date(LONG_START.getTime() + 3 * 86400000).toISOString(), 'rodina', null);
k.exec(`CREATE TABLE kacey_event_flag (
  event_id TEXT PRIMARY KEY, tentative INTEGER NOT NULL DEFAULT 1 CHECK (tentative IN (0,1)),
  note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
CREATE TABLE kacey_event_response (
  event_id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('needsAction','tentative','accepted','declined')),
  synced_at TEXT NOT NULL);
CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);`);
k.prepare(`INSERT INTO kacey_event_flag VALUES ('ev_poster', 1, 'podle počasí', 'x')`).run();
k.prepare(`INSERT INTO kacey_event_flag VALUES ('bad id', 1, '', 'x')`).run();
k.prepare(`INSERT INTO kacey_event_response VALUES ('ev_invite', 'needsAction', 'x')`).run();
k.prepare(`INSERT INTO kacey_event_response VALUES ('ev_soon', 'accepted', 'x')`).run();
const SYNC = { at: '2026-11-08T02:12:00.000Z', started_at: '2026-11-08T02:11:51.000Z', by: 'night', ok: true, events: 9, invites: 1, error: null, error_cs: null };
k.prepare(`INSERT INTO kacey_kv VALUES ('calendar.sync', ?, 'x')`).run(JSON.stringify(SYNC));
k.prepare(`INSERT INTO kacey_kv VALUES ('settings', ?, 'x')`).run(JSON.stringify({ hue: 193, calOn: { 'práce': false, junk: 'x' }, sources: { cal_prace: false } }));
k.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

/* No python here: the sync and the writes fail fast and say so. */
const CONFIG = { PYTHON_BIN: path.join(root, 'no-such-python'), KLAUS_CALENDARS: path.join(root, 'none.json') };

let b = await boot(ws, { http: true, config: CONFIG });
try {
  const { skel, url, frames } = b;
  const svc = () => skel.services.use('calendar.v1');

  await test('runs; migrations recorded; Kacey 1 rows imported', () => {
    const st = Object.fromEntries(skel.host.list().map((p) => [p.id, p.status]));
    assert.equal(st.calendar, 'running', JSON.stringify(skel.host.get('calendar')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'calendar' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js']);
    assert.deepEqual(svc().tentative().map((e) => [e.event_id, e.note]), [['ev_poster', 'podle počasí']], 'the junk id is skipped');
    assert.deepEqual(svc().openInvites().map((e) => [e.event_id, e.status]), [['ev_invite', 'needsAction']]);
    assert.deepEqual(svc().syncState(), { last: SYNC, running: null });
    assert.deepEqual(skel.appSections.read().calOn, { 'práce': false });
  });

  await test('GET /api/calendar: the month, spans, flags, answers, sync, routine', async () => {
    const r = await j(`${url}/api/calendar?month=${MONTH}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const m = r.body;
    assert.equal(m.month, MONTH);
    assert.equal(m.total, 5);
    assert.ok(m.days.length >= 28);
    const all = m.days.flatMap((d) => d.events);
    const poster = all.find((e) => e.event_id === 'ev_poster');
    if (poster) { assert.equal(poster.tentative, true); assert.equal(poster.tentative_note, 'podle počasí'); }
    const invite = all.find((e) => e.event_id === 'ev_invite');
    if (invite) assert.equal(invite.response, 'needsAction');
    const meta = all.find((e) => e.event_id === 'ev_meta');
    if (meta) { assert.equal(meta.response, 'tentative', 'from source_meta'); assert.equal(typeof meta.source_meta, 'object'); }
    const trip = all.filter((e) => e.event_id === 'ev_trip');
    if (trip.length) assert.ok(trip[0].span.count >= 3, 'a three-day trip spans its days');
    assert.deepEqual(m.sync, { last: SYNC, running: null });
    assert.ok(m.routine && 'since' in m.routine && typeof m.routine.days === 'object', 'routine.v1 is there');
    assert.ok(m.routine.since, 'the routine plugin started its history');
    const bad = await j(`${url}/api/calendar?month=nonsense`);
    assert.equal(bad.body.month, m.today.slice(0, 7), 'a bad month means the current one');
    const p = await j(`${url}/p/calendar/month?month=${MONTH}`);
    assert.equal(p.status, 200);
    assert.equal(p.body.total, 5);
  });

  await test('service: day, range, nextUp', () => {
    const s = svc();
    const today = s.today();
    assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
    const span = s.day(localDate(new Date(LONG_START.getTime() + 86400000)));
    const trip = span.find((e) => e.event_id === 'ev_trip');
    assert.ok(trip, 'a multi-day event is on its middle day');
    assert.equal(trip.span.first, false);
    const rng = s.range(new Date(), inHours(48));
    assert.deepEqual(rng.map((e) => e.event_id).slice(0, 3), ['ev_soon', 'ev_poster', 'ev_invite']);
    assert.equal(rng.find((e) => e.event_id === 'ev_poster').tentative, true);
    const next = s.nextUp();
    assert.equal(next.event_id, 'ev_soon');
    assert.equal(next.title, 'Zubař');
  });

  await test('sources counts', async () => {
    const r = await j(`${url}/api/calendar/sources`);
    assert.equal(r.status, 200);
    const by = Object.fromEntries(r.body.sources.map((x) => [x.source, x.count]));
    assert.deepEqual(by, { 'osobní': 2, 'práce': 2, 'rodina': 1 });
  });

  await test('tentative route: mark, settle, unknown, malformed', async () => {
    const on = await j(`${url}/api/calendar/ev_soon/tentative`, { method: 'POST', json: { tentative: true, note: 'možná' } });
    assert.equal(on.status, 200);
    assert.deepEqual(on.body, { ok: true, tentative: true });
    assert.equal(svc().tentative().length, 2);
    const off = await j(`${url}/api/calendar/ev_soon/tentative`, { method: 'POST', json: { tentative: false } });
    assert.equal(off.body.tentative, false);
    const unknown = await j(`${url}/api/calendar/ev_nothere/tentative`, { method: 'POST', json: {} });
    assert.equal(unknown.status, 400);
    assert.match(unknown.body.error, /v kalendáři není/);
    const bad = await j(`${url}/api/calendar/xx/tentative`, { method: 'POST', json: {} });
    assert.equal(bad.status, 400);
    assert.ok(frames.some((f) => f.type === 'event' && f.name === 'calendar.changed' && f.payload.event_id === 'ev_soon'));
  });

  await test('update / delete validate first, then go through klaus_memory (no python here: 400)', async () => {
    const none = await j(`${url}/api/calendar/ev_soon/update`, { method: 'POST', json: {} });
    assert.equal(none.status, 400);
    assert.equal(none.body.error, 'nic ke změně');
    const bad = await j(`${url}/api/calendar/nope/delete`, { method: 'POST', json: {} });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'neplatné event_id');
    const upd = await j(`${url}/api/calendar/ev_soon/update`, { method: 'POST', json: { title: 'Zubař 2' } });
    assert.equal(upd.status, 400);
    assert.match(upd.body.error, /python/);
    const del = await j(`${url}/api/calendar/ev_poster/delete`, { method: 'POST', json: {} });
    assert.equal(del.status, 400);
    assert.equal(svc().tentative().length, 1, 'a failed delete keeps the flag');
  });

  await test('sync: a failure answers 502, keeps the answers, frames start and end', async () => {
    frames.length = 0;
    const r = await j(`${url}/api/calendar/sync`, { method: 'POST' });
    assert.equal(r.status, 502);
    assert.equal(r.body.ok, false);
    assert.equal(r.body.last.error_cs, 'chybí klaus_memory nebo python');
    assert.equal(r.body.last.last_ok_at, SYNC.at);
    const mine = frames.filter((f) => f.type === 'calendar_sync');
    assert.equal(mine.length, 2);
    assert.equal(mine[0].running.by, 'user');
    assert.equal(mine[1].running, null);
    assert.ok(frames.some((f) => f.type === 'event' && f.name === 'calendar.synced'));
    const g = await j(`${url}/api/calendar/sync`);
    assert.equal(g.body.last.ok, false);
    assert.equal(svc().openInvites().length, 1, 'the "?" stay');
  });

  await test('app section calOn: PUT through the skeleton', async () => {
    const out = skel.appSections.write('calOn', { 'práce': true, rodina: false, x: 3 }, { origin: 'p1' });
    assert.deepEqual(out.value, { 'práce': true, rodina: false });
    assert.deepEqual(skel.appSections.read().calOn, { 'práce': true, rodina: false });
  });

  await test('Kacey\'s tools, persona, aliases', async () => {
    const tools = skel.host.get('calendar').reg.tools;
    const call = (name, args) => tools.get(name).handler(args, {});
    const list = await call('app_calendar_tentative', { action: 'list' });
    assert.match(list.content[0].text, /Nejisté události:\n- \(ev_poster\) Koncert/);
    const mark = await call('app_calendar_tentative', { action: 'mark', event_id: 'ev_invite', note: 'zeptat se' });
    assert.match(mark.content[0].text, /Označeno jako nejisté: - \(ev_invite\) PU4 Testing .* · práce · zeptat se/);
    const miss = await call('app_calendar_tentative', { action: 'confirm' });
    assert.equal(miss.isError, true);
    const status = await call('app_calendar_sync', { action: 'status' });
    assert.match(status.content[0].text, /se nepovedla: chybí klaus_memory nebo python/);
    const inv = await call('app_calendar_sync', { action: 'invites' });
    assert.match(inv.content[0].text, /Pozvánky čekající na odpověď \(1\):\n- \(ev_invite\) PU4 Testing/);
    const llm = skel.llm();
    assert.ok(llm.allowedTools.includes('mcp__calendar__app_calendar_sync'));
    assert.equal(llm.toolAliases['mcp__kacey-app__app_calendar_tentative'], 'mcp__calendar__app_calendar_tentative');
    assert.ok(llm.persona.some((p) => p.id === 'calendar' && /Nejisté události/.test(p.text)));
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['client/index.js', 'client/calendar.js', 'client/view.html', 'client/view.css']) {
      const r = await fetch(`${url}/plugins/calendar/${f}`);
      assert.equal(r.status, 200, f);
    }
    const s = await fetch(`${url}/plugins/calendar/server/store.js`);
    assert.notEqual(s.status, 200);
    const c = await j(`${url}/api/plugins/client`);
    assert.ok(c.body.plugins.some((p) => p.id === 'calendar'));
  });

  await test('disabled: no service, no section, routes fall through; enabled again', async () => {
    assert.equal((await skel.host.disable('calendar')).status, 400, 'part of the base');
    skel.host.get('calendar').manifest.core = false;
    await skel.host.disable('calendar');
    assert.equal(skel.services.has('calendar.v1'), false);
    assert.equal(skel.appSections.has('calOn'), false);
    const r = await fetch(`${url}/api/calendar?month=${MONTH}`);
    assert.equal(r.status, 404, 'nothing else serves it in the test app');
    await skel.host.enable('calendar');
    assert.equal(skel.services.has('calendar.v1'), true);
  });
} finally {
  await b.close();
}

await test('reboot keeps the data, no second import', async () => {
  b = await boot(ws, { http: false, config: CONFIG });
  try {
    const n = b.skel.db.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'calendar'`).get().n;
    assert.equal(n, 2);
    const s = b.skel.services.use('calendar.v1');
    assert.deepEqual(s.tentative().map((e) => e.event_id).sort(), ['ev_invite', 'ev_poster']);
    assert.equal(s.syncState().last.ok, false, 'the failed sync stayed, the import did not overwrite it');
    assert.deepEqual(b.skel.appSections.read().calOn, { 'práce': true, rodina: false });
  } finally { await b.close(); }
});

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
console.log(`calendar plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
