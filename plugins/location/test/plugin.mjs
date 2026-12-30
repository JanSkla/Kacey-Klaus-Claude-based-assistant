// The plugin in the real PluginHost, with a moved clock: a phone's day from flat to school and back,
// the plan and what really happened, reminders (tasks), events' places, map tiles, privacy, the evening question, several phones.
import assert from 'node:assert/strict';
import http from 'node:http';
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

const root = path.join(PLUGIN, 'test', '.tmp', `plugin-${process.pid}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'location', part), { recursive: true });
// Stand-ins for the plugins this one only uses when they are there, and for the map supplier.
let tasks = { t1: { id: 't1', label: 'Koupit dárek', done: false }, t2: { id: 't2', label: 'Vrátit knihu', done: false } };
const fake = (id, provides, emits, code) => {
  mkdirSync(path.join(pluginsDir, id, 'server'), { recursive: true });
  writeFileSync(path.join(pluginsDir, id, 'manifest.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { kacey: '^2.0.0' }, enabledByDefault: true, provides: [provides], events: { emits, subscribes: [] } }));
  writeFileSync(path.join(pluginsDir, id, 'server', 'index.js'), `export async function start(ctx) { ctx.services.provide('${provides}', ${code}); }`);
};
globalThis.fakes = { task: (id) => tasks[id] || null, events: [
  { event_id: 'ev_one1', title: 'Seminář', starts_at: '2027-01-14T08:00:00.000Z' }, { event_id: 'ev_two2', title: 'Tajné', sensitivity: 'local_only', starts_at: '2027-01-15T08:00:00.000Z' }] };
fake('tasks', 'tasks.v1', ['tasks.changed'], '{ get: (id) => globalThis.fakes.task(id) }');
fake('calendar', 'calendar.v1', ['calendar.changed', 'calendar.synced'], '{ range: () => globalThis.fakes.events }');
const asked = [];
const supplier = http.createServer((q, res) => { asked.push(q.url); res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])); });
await new Promise((r) => { supplier.listen(0, '127.0.0.1', r); });
let now = new Date(2027, 0, 11, 7, 0);
const b = await boot({ root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') }, { http: true, config: { now: () => new Date(now), LOCATION_TILE_URL: `http://127.0.0.1:${supplier.address().port}/{z}/{x}/{y}.png` } });

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack}`); }
}
const clock = (h, m = 0, day = 11) => { now = new Date(2027, 0, day, h, m); };
const iso = (h, m = 0, day = 11) => new Date(2027, 0, day, h, m).toISOString();
const tick = () => b.skel.bus.emit('clock.tick', { now: new Date(now) });
async function call(method, url, body) {
  const r = await fetch(b.url + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json()) };
}
const P = '/p/location';
const AT = { flat: [50, 14], school: [50.05, 14], home: [50, 15.4], out: [50.02, 14], train: [50, 15.2] };
const phone = (where, times, extra = {}) => call('POST', '/api/location', {
  device: 'phone-1', name: 'Telefon', fixes: times.map((t) => ({ lat: AT[where][0], lon: AT[where][1], accuracy: 10, at: t })), ...extra,
});
const day = async (d = 11) => (await call('GET', `${P}/transfers?from=${iso(0, 0, d)}&to=${iso(0, 0, d + 1)}`)).transfers;
const state = () => call('GET', `${P}/state`);
const ids = {};
const set = async (enabled) => { const r = await call('PUT', '/api/plugins/location/settings', { values: { enabled } }); assert.equal(r.ok, true, JSON.stringify(r)); };

await test('places: a point gets 100 m, the brush 50 m; nonsense is refused', async () => {
  const add = async (key, body) => { const r = await call('POST', `${P}/places`, body); assert.equal(r.ok, true, r.error); ids[key] = r.place.place_id; return r.place; };
  assert.equal((await add('flat', { name: 'Byt', city: 'Praha', is_world: true, shape: 'point', points: [AT.flat] })).radius_m, 100);
  await add('home', { name: 'Doma', city: 'Lázně Bohdaneč', is_world: true, shape: 'point', points: [AT.home] });
  assert.equal((await add('school', { name: 'Škola', parent_id: ids.flat, shape: 'brush', points: [[AT.school, [50.051, 14]], [[50.0505, 14.0005]]] })).radius_m, 50);
  const bad = async (body) => assert.equal((await call('POST', `${P}/places`, { name: 'X', ...body })).status, 400, JSON.stringify(body).slice(0, 80));
  await bad({ shape: 'brush', points: [] });
  await bad({ shape: 'brush', points: [AT.school, AT.flat] });          // not a list of strokes
  await bad({ shape: 'brush', points: [[AT.school], []] });
  await bad({ shape: 'brush', points: [Array(1500).fill(AT.school), Array(501).fill(AT.school)] });
  await bad({ shape: 'point', points: [[AT.school]] });
  assert.equal((await call('POST', `${P}/places`, { name: 'X', parent_id: ids.school })).status, 400);
  assert.equal((await call('POST', `${P}/transfers`, { from_id: ids.flat, to_id: ids.flat, planned_start: iso(8), planned_end: iso(9) })).status, 400);
});

await test('switched off (the default) a position is thrown away', async () => {
  const r = await phone('flat', [iso(6, 50)]);
  assert.deepEqual([r.track, r.next_at], [false, null]);
  const s = await state();
  assert.deepEqual([s.enabled, s.tag, s.last], [false, 'unknown', null]);
  await set(true);
  assert.equal((await state()).enabled, true);
});

await test('the planned trip: ten minutes ahead, due, left late, arrived late; the plan stays beside it', async () => {
  await call('POST', `${P}/world`, { place_id: ids.flat });
  const plan = (await call('POST', `${P}/transfers`, { from_id: ids.flat, to_id: ids.school, planned_start: iso(7, 30), planned_end: iso(8, 10) })).transfer;
  assert.equal((await phone('flat', [iso(6, 55)])).next_at, iso(7, 20));
  clock(7, 20);                       // no tick: the answer itself has to look at the time
  let r = await phone('flat', [iso(7, 20)]);
  assert.equal(r.next_at, iso(7, 30));
  assert.deepEqual(r.alerts.map((a) => [a.title, a.text]), [['Byt → Škola', 'Za 10 min vyraz.']]);
  clock(7, 30); tick();
  r = await phone('flat', [iso(7, 30)], { got: [r.alerts[0].id] });
  assert.deepEqual(r.alerts.map((a) => a.text), ['Měl bys vyrazit.']);
  assert.equal(r.next_at, iso(22));   // nothing more planned: the evening question
  clock(7, 45); await phone('out', [iso(7, 42), iso(7, 44)]);
  assert.equal((await state()).tag, 'on_way');
  assert.equal((await call('DELETE', `${P}/transfers/${plan.transfer_id}`)).status, 400);
  clock(8, 25); await phone('school', [iso(8, 22), iso(8, 24)]);
  const [t, ...rest] = (await day()).filter((x) => x.level === 'day');
  assert.equal(rest.length, 0);
  assert.deepEqual([t.transfer_id, t.state, t.planned_start, t.planned_end, t.departed_at, t.arrived_at, t.reached_name],
    [plan.transfer_id, 'done', iso(7, 30), iso(8, 10), iso(7, 42), iso(8, 22), 'Škola']);
});

await test('leaving school reminds of the shopping once, and the trip writes itself down', async () => {
  await call('POST', `${P}/reminders`, { place_id: ids.school, moment: 'leave', text: 'Cestou potřebuješ nakoupit' });
  clock(14, 5);
  const r = await phone('out', [iso(14, 0), iso(14, 2)]);
  assert.ok(r.alerts.some((a) => a.text === 'Cestou potřebuješ nakoupit' && a.title === 'Odcházíš: Škola'));
  clock(14, 45); await phone('flat', [iso(14, 40), iso(14, 42)], { got: r.alerts.map((a) => a.id) });
  const t = (await day()).at(-1);
  assert.deepEqual([t.origin, t.from_name, t.reached_name, t.planned_start, t.departed_at, t.arrived_at], ['auto', 'Škola', 'Byt', null, iso(14, 0), iso(14, 40)]);
  assert.equal((await call('GET', `${P}/reminders`)).reminders[0].fired_at !== null, true);
});

await test('a reminder with a task: named while it is open, silent when done, gone when deleted', async () => {
  const add = (body) => call('POST', `${P}/reminders`, { place_id: ids.school, moment: 'arrive', ...body });
  assert.equal((await add({})).status, 400);
  assert.equal((await add({ task_id: 'nope' })).status, 400);
  const one = (await add({ task_id: 't1', repeats: true })).reminder;
  assert.deepEqual([one.task, one.text, one.active], [{ id: 't1', label: 'Koupit dárek', done: false }, '', true]);
  await add({ task_id: 't2', text: 'na recepci' });
  const trip = async (d, h) => {
    clock(h, 0, d); await phone('flat', [iso(h - 1, 50, d), iso(h - 1, 55, d)], { got: (await phone('flat', [])).alerts.map((a) => a.id) });
    clock(h, 30, d); const r = await phone('school', [iso(h, 20, d), iso(h, 25, d)]);
    clock(h, 50, d); await phone('flat', [iso(h, 40, d), iso(h, 45, d)], { got: r.alerts.map((a) => a.id) });
    return r.alerts.filter((a) => a.title === 'Jsi tu: Škola').map((a) => a.text).sort();
  };
  tasks.t1.label = 'Koupit dárek mámě';
  assert.deepEqual(await trip(11, 16), ['Koupit dárek mámě', 'Vrátit knihu: na recepci']);
  tasks.t1.done = true;
  assert.deepEqual(await trip(11, 17), []);
  assert.equal((await call('GET', `${P}/reminders`)).reminders.find((x) => x.task_id === 't1').active, false);
  tasks.t1.done = false;
  await call('POST', '/api/plugins/tasks/disable', {});
  assert.deepEqual(await trip(11, 18), ['Koupit dárek']);                // the name it had when it was set
  await call('POST', '/api/plugins/tasks/enable', {});
  delete tasks.t1;
  assert.deepEqual(await trip(11, 19), []);
  assert.equal((await call('GET', `${P}/reminders`)).reminders.some((x) => x.task_id === 't1'), false);
});

await test('an event has a place of its own, kept here; a deleted event or place takes it away', async () => {
  const put = (id, place_id) => call('PUT', `${P}/event-places/${id}`, { place_id });
  assert.deepEqual((await put('ev_one1', ids.school)).place, { place_id: ids.school, name: 'Škola' });
  assert.equal((await put('ev_one1', ids.flat)).place.name, 'Byt');
  await put('ev_two2', ids.school); await put('ev_gone', ids.school);
  assert.equal((await put('nonsense', ids.school)).status, 400);
  assert.equal((await put('ev_one1', 'pl_nope')).status, 400);
  const get = async (q = '') => (await call('GET', `${P}/event-places${q}`)).places;
  assert.deepEqual(await get('?ids=ev_one1,ev_none,x'), { ev_one1: { place_id: ids.flat, name: 'Byt' } });
  assert.deepEqual(await get('?ids='), {});
  assert.equal(Object.keys(await get()).length, 3);
  b.skel.bus.emit('calendar.synced', { last: { ok: false } });
  assert.equal(Object.keys(await get()).length, 3);
  const evs = globalThis.fakes.events;
  globalThis.fakes.events = [];
  b.skel.bus.emit('calendar.synced', { last: { ok: true } });           // an empty calendar proves nothing
  assert.equal(Object.keys(await get()).length, 3);
  globalThis.fakes.events = evs;
  b.skel.bus.emit('calendar.synced', { last: { ok: true } });
  assert.deepEqual(Object.keys(await get()).sort(), ['ev_one1', 'ev_two2']);
  b.skel.bus.emit('calendar.changed', { what: 'delete', event_id: 'ev_two2' });
  assert.equal((await call('DELETE', `${P}/event-places/ev_two2`)).removed, false);
  const tmp = (await call('POST', `${P}/places`, { name: 'Dočasná' })).place.place_id;
  await put('ev_two2', tmp);
  await call('DELETE', `${P}/places/${tmp}`);
  assert.deepEqual(Object.keys(await get()), ['ev_one1']);
});

await test('one transfer by id; a deleted place takes the plans to it along, not what happened', async () => {
  const tmp = (await call('POST', `${P}/places`, { name: 'Knihovna' })).place.place_id;
  const add = async (from_id, to_id) => (await call('POST', `${P}/transfers`, { from_id, to_id, planned_start: iso(9, 0, 20), planned_end: iso(9, 30, 20) })).transfer.transfer_id;
  const there = await add(ids.flat, tmp), back = await add(tmp, ids.flat);
  assert.deepEqual([(await call('GET', `${P}/transfers/${there}`)).transfer].map((t) => [t.from_name, t.to_name, t.state]), [['Byt', 'Knihovna', 'planned']]);
  await call('DELETE', `${P}/places/${tmp}`);
  assert.equal((await call('GET', `${P}/transfers/${there}`)).status, 400);
  const t = (await call('GET', `${P}/transfers/${back}`)).transfer;
  assert.deepEqual([t.from_id, t.to_name], [null, 'Byt']);
  await call('DELETE', `${P}/transfers/${back}`);
});

await test('an open page hears of the switch, a new phone and each report, without a position', async () => {
  const since = (fn) => { const n = b.frames.length; return fn().then(() => b.frames.slice(n)); };
  const has = (frames, name) => frames.some((f) => f.type === name || (f.type === 'event' && f.name === name));
  assert.ok(has(await since(() => set(false)), 'location.changed'));
  assert.ok(has(await since(() => set(true)), 'location.changed'));
  const seen = (await since(() => phone('flat', []))).filter((f) => f.type === 'location_seen');
  assert.deepEqual(seen.map((f) => Object.keys(f).sort()), [['at', 'type']]);
  await phone('flat', [new Date(+now - 1000).toISOString()]);
});

await test('the map comes through Kacey and stays on her disk', async () => {
  const get = (p) => fetch(`${b.url}${P}/tiles/${p}`);
  const r = await get('12/2207/1387.png');
  assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control')], [200, 'image/png', 'private, max-age=604800']);
  assert.equal((await r.arrayBuffer()).byteLength, 7);
  await get('12/2207/1387.png');
  assert.deepEqual(asked, ['/12/2207/1387.png']);
  for (const bad of ['20/1/1.png', '3/8/1.png', '3/1/1.jpg', '3/x/1.png', '3/1/1']) assert.equal((await get(bad)).status, 404, bad);
  supplier.closeAllConnections();
  await new Promise((done) => { supplier.close(done); });
  const off = await get('12/2208/1387.png');
  assert.deepEqual([off.status, (await off.json()).error], [502, 'mapa teď není dostupná']);
  assert.equal((await get('12/2207/1387.png')).status, 200);
});

await test('coordinates stay inside: not in the events, the service or what Kacey reads; no history is kept', async () => {
  const seen = JSON.stringify(b.frames);
  assert.ok(seen.includes('location.changed'));
  assert.ok(!/"lat"|"points"|50\.02/.test(seen), 'a frame carries a position');
  const api = b.skel.services.use('location.v1');
  assert.ok(!/"lat"|"points"/.test(JSON.stringify([api.view(), api.places(), api.transfers(iso(0), iso(0, 0, 12))])));
  const rows = b.skel.host.kdb.db.prepare("SELECT key, value FROM core_kv WHERE key LIKE 'location:%'").all();
  assert.equal((JSON.stringify(rows).match(/lat\\?"/g) || []).length, 1);
});

await test('Kacey reads it and plans by name', async () => {
  const text = (r) => (typeof r === 'string' ? r : r.content[0].text);
  const tools = [], ctx = { tools: { define: (d) => tools.push(d) } };
  const { defineTools } = await import(pathToFileURL(path.join(PLUGIN, 'server', 'tools.js')).href);
  defineTools(ctx, b.skel.services.use('location.v1'), () => +now, { events: () => globalThis.fakes.events });
  const use = async (name, args = {}) => text(await tools.find((t) => t.name === name).handler(args));
  const all = await use('app_location');
  assert.match(all, /Teď: Byt od/);
  assert.match(all, /Byt → Škola, proběhl, plán/);
  assert.ok(!/50[.,]\d|14[.,]0/.test(all));
  const made = await use('app_transfer', { action: 'add', from: 'byt', to: 'škola', start: '2027-01-14T07:30', end: '2027-01-14T08:10' });
  const id = /\((tr_[^)]+)\)/.exec(made)[1];
  assert.match(await use('app_transfer', { action: 'update', id, end: '2027-01-14T08:20' }), /08:20|8:20/);
  assert.match(await use('app_transfer', { action: 'remove', id }), /zrušený/);
  assert.match(await use('app_transfer', { action: 'add', to: 'Obchod', start: '2027-01-14T07:30', end: '2027-01-14T08:10' }), /neznám/);
  assert.match(await use('app_location_reminder', { action: 'add', place: 'Škola', moment: 'arrive', text: 'odevzdat' }), /Připomenu při příchodu/);
  assert.match(await use('app_world_location', {}), /Nepovedlo se/);
  assert.match(await use('app_location_reminder', { action: 'add', place: 'Škola', moment: 'arrive', task_id: 't2' }), /úkol „Vrátit knihu“/);
  assert.match(await use('app_location'), /příchod Škola: úkol „Vrátit knihu“/);
  assert.match(await use('app_event_place', { action: 'set', event_id: 'ev_one1', place: 'škola' }), /„Seminář“ .*: Škola\./);
  assert.match(await use('app_event_place', { action: 'set', event_id: 'ev_made_up', place: 'škola' }), /nevidím/);
  const list = await use('app_event_place', { action: 'list' });
  assert.match(list, /ev_one1: Seminář, .*: Škola/);
  assert.match(list, /ev_two2: \(soukromá\), .*: bez lokace/);
  assert.match(await use('app_event_place', { action: 'remove', event_id: 'ev_one1' }), /zrušená/);
});

await test('"zapiš moji lokaci jako práci": made where the phone is, and the owner is there at once', async () => {
  const text = (r) => (typeof r === 'string' ? r : r.content[0].text);
  const tools = [], ctx = { tools: { define: (d) => tools.push(d) } };
  const { defineTools } = await import(pathToFileURL(path.join(PLUGIN, 'server', 'tools.js')).href);
  defineTools(ctx, b.skel.services.use('location.v1'), () => +now, { events: () => globalThis.fakes.events });
  const use = async (name, args = {}) => text(await tools.find((t) => t.name === name).handler(args));
  const places = async () => (await call('GET', `${P}/places`)).places;

  clock(20, 0); await phone('out', [iso(19, 55), iso(19, 58)]);
  assert.equal((await state()).tag, 'on_way');
  const made = await use('app_place', { action: 'here', place: 'Práce' });
  assert.match(made, /Založila jsem lokaci „Práce“ \(100 m/);
  assert.ok(!/50[.,]\d|14[.,]0/.test(made));
  const work = (await places()).find((p) => p.name === 'Práce');
  assert.deepEqual([work.is_world, work.parent_id, work.shape, work.points, work.radius_m], [false, ids.flat, 'point', [AT.out], 100]);
  const s = await state();
  assert.deepEqual([s.tag, s.place.name], ['place', 'Práce']);
  const trip = (await day()).at(-1);
  assert.deepEqual([trip.from_name, trip.reached_name, trip.departed_at, trip.arrived_at, trip.state], ['Byt', 'Práce', iso(19, 55), iso(20, 0), 'done']);
  assert.match(await use('app_location'), /Teď: Práce/);
  assert.match(await use('app_place', { action: 'here', place: 'práce' }), /Už tě vidím v lokaci Práce/);
  assert.match(await use('app_place', { action: 'add', place: 'PRÁCE' }), /Nepovedlo se: lokace „Práce“ už existuje/);
  assert.match(await use('app_place', { action: 'here', place: 'Škola' }), /má hranice jinde/);
  assert.equal((await places()).find((p) => p.name === 'Škola').shape, 'brush');

  // by name only, then renamed and deleted; a name stays unique
  assert.match(await use('app_place', { action: 'add', place: 'Posilovna' }), /založená, zatím bez hranic/);
  assert.equal((await places()).find((p) => p.name === 'Posilovna').shape, null);
  assert.match(await use('app_place', { action: 'rename', place: 'posilovna', new_name: 'Fitness' }), /Přejmenováno: Posilovna → Fitness/);
  assert.match(await use('app_place', { action: 'rename', place: 'Fitness', new_name: 'práce' }), /už existuje/);
  assert.match(await use('app_place', { action: 'remove', place: 'Fitness' }), /„Fitness“ je smazaná\./);
  assert.match(await use('app_place', { action: 'remove', place: 'Fitness' }), /neznám/);

  // an old position is not written as a place
  clock(20, 50);
  const old = await call('POST', `${P}/places/here`, { name: 'Jinde' });
  assert.deepEqual([old.status, /minut stará/.test(old.error)], [400, true]);
  assert.equal((await places()).some((p) => p.name === 'Jinde'), false);

  // a place drawn on the screen around where the phone is: there at once, and deleted again
  const gym = [50.03, 14.05];
  clock(20, 56); await call('POST', '/api/location', { device: 'phone-1', fixes: [iso(20, 52), iso(20, 54)].map((at) => ({ lat: gym[0], lon: gym[1], accuracy: 10, at })) });
  assert.equal((await state()).tag, 'on_way');
  const fit = (await call('POST', `${P}/places`, { name: 'Fitko', parent_id: ids.flat, shape: 'point', points: [gym] })).place;
  assert.equal((await state()).place.name, 'Fitko');
  assert.equal((await day()).at(-1).reached_name, 'Fitko');
  assert.equal((await call('DELETE', `${P}/places/${fit.place_id}`)).removed.name, 'Fitko');
  assert.equal((await state()).place, null);
});

await test('the evening on the train: asked once, home by midnight withdraws it', async () => {
  clock(21, 0); await phone('train', [iso(20, 0), iso(20, 59)]);
  tick(); assert.equal((await state()).proposal, null);
  clock(22, 0); tick(); tick();
  assert.equal((await state()).proposal.nearest.name, 'Doma');
  clock(23, 0); await phone('flat', [iso(22, 57), iso(22, 59)]); tick();
  assert.equal((await state()).proposal, null);
  assert.equal((await state()).world.name, 'Byt');
});

await test('the next evening nobody answers: at four it is an unknown location, and the calendar has it', async () => {
  clock(22, 1, 12); await phone('train', [iso(21, 0, 12), iso(22, 0, 12)]); tick();
  assert.equal((await state()).proposal.nearest.name, 'Doma');
  clock(4, 0, 13); b.skel.bus.emit('clock.day', { day: '2027-01-13' });
  const s = await state();
  assert.deepEqual([s.world, s.proposal], [null, null]);
  const w = (await day(13)).find((t) => t.level === 'world');
  assert.deepEqual([w.from_name, w.reached_name, w.arrived_at], ['Byt', null, iso(4, 0, 13)]);
});

await test('a temporary location is made where the phone is', async () => {
  const s = await call('POST', `${P}/world`, { temporary: { name: 'Hory', until: iso(12, 0, 20) } });
  assert.equal(s.world.name, 'Hory');
  const p = (await call('GET', `${P}/places`)).places.find((x) => x.name === 'Hory');
  assert.deepEqual([p.is_world, p.points, p.radius_m], [true, [AT.train], 100]);
  assert.equal((await call('POST', `${P}/world`, { place_id: ids.school })).status, 400);
});

await test('a second phone counts only once it is made the primary one', async () => {
  const other = () => call('POST', '/api/location', { device: 'phone-2', name: 'Druhý', fixes: [{ lat: 50, lon: 15.4, accuracy: 5, at: iso(4, 0, 13) }] });
  assert.equal((await other()).track, false);
  assert.equal((await call('POST', `${P}/devices/phone-2/primary`)).devices.filter((d) => d.is_primary).length, 1);
  assert.equal((await other()).track, true);
  assert.equal((await phone('flat', [])).track, false);
});

await test('switching it off forgets the position at once', async () => {
  await set(false);
  const s = await state();
  assert.deepEqual([s.tag, s.last, s.seen_at, s.world.name], ['unknown', null, null, 'Hory']);
});

await test('nothing failed quietly', () => {
  assert.deepEqual(b.logs.filter((l) => /undeclared|not declared|error|failed/i.test(l)), []);
});

await b.close();
try { rmSync(path.join(PLUGIN, 'test', '.tmp'), { recursive: true, force: true }); } catch { /* Windows may still hold it */ }
console.log(`location plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
