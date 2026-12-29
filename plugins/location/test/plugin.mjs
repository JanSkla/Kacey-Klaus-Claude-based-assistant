// The plugin in the real PluginHost, with a moved clock: a phone's day from flat to school and back,
// the plan and what really happened, reminders, privacy, the evening question, several phones.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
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
let now = new Date(2027, 0, 11, 7, 0);
const b = await boot({ root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') }, { http: true, config: { now: () => new Date(now) } });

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
  assert.equal((await add('school', { name: 'Škola', parent_id: ids.flat, shape: 'brush', points: [AT.school, [50.051, 14]] })).radius_m, 50);
  assert.equal((await call('POST', `${P}/places`, { name: 'X', shape: 'brush', points: [] })).status, 400);
  assert.equal((await call('POST', `${P}/places`, { name: 'X', parent_id: ids.school })).status, 400);
  assert.equal((await call('POST', `${P}/transfers`, { from_id: ids.flat, to_id: ids.flat, planned_start: iso(8), planned_end: iso(9) })).status, 400);
});

await test('switched off (the default) a position is thrown away', async () => {
  assert.deepEqual((await phone('flat', [iso(6, 50)])).track, false);
  const s = await state();
  assert.deepEqual([s.enabled, s.tag, s.last], [false, 'unknown', null]);
  await set(true);
  assert.equal((await state()).enabled, true);
});

await test('the planned trip: ten minutes ahead, due, left late, arrived late; the plan stays beside it', async () => {
  await call('POST', `${P}/world`, { place_id: ids.flat });
  const plan = (await call('POST', `${P}/transfers`, { from_id: ids.flat, to_id: ids.school, planned_start: iso(7, 30), planned_end: iso(8, 10) })).transfer;
  await phone('flat', [iso(6, 55)]);
  clock(7, 20); tick(); tick();
  let r = await phone('flat', [iso(7, 20)]);
  assert.deepEqual(r.alerts.map((a) => [a.title, a.text]), [['Byt → Škola', 'Za 10 min vyraz.']]);
  clock(7, 30); tick();
  r = await phone('flat', [iso(7, 30)], { got: [r.alerts[0].id] });
  assert.deepEqual(r.alerts.map((a) => a.text), ['Měl bys vyrazit.']);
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
  defineTools(ctx, b.skel.services.use('location.v1'), () => +now);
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
