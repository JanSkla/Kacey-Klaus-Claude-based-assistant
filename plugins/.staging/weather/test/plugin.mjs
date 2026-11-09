// The weather plugin through the real PluginHost: migrations (schema + the
// Kacey 1 import of kacey_kv 'weather.<date>' and the KACEY_WEATHER_* env),
// the weather.v1 service, the block's routes, the event, settings, disable,
// and a reboot. Never the real network.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
// plugins/<id>/test or plugins/.staging/<id>/test: find the repo by core/.
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

// Kacey 1 env the migration imports once; the kill switch keeps the routes off the network.
process.env.KACEY_WEATHER_LAT = '49.2';
process.env.KACEY_WEATHER_LON = '16.61';
process.env.KACEY_WEATHER_PLACE = 'Brno';
process.env.KACEY_WEATHER = 'off';

/* A workspace inside the repo (so the copied plugin resolves express/zod). */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'weather', part), { recursive: true });
const ws = {
  root, pluginsDir,
  dataDir: path.join(root, 'data'),
  kaceyDb: path.join(root, 'data', 'kacey.db'),
  klausDb: path.join(root, 'klaus.db'),
};

// Kacey 1 rows.
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)');
const ins = legacy.prepare('INSERT INTO kacey_kv VALUES (?, ?, ?)');
ins.run('weather.2026-09-24', JSON.stringify({ temp_c: 11, summary_day: 'odpoledne přeháňky', summary_short: 'přeháňky', place: 'Praha', at: '2026-09-24T03:10:00.000Z' }), 'x');
ins.run('weather.2026-09-25', JSON.stringify({ temp_c: null, summary_day: 'jasno', summary_short: 'jasno', at: '2026-09-25T03:10:00.000Z' }), 'x');
ins.run('weather.junk', '{"summary_day":"x"}', 'x');
ins.run('weather.2026-09-26', 'not json', 'x');
ins.run('night.sleep', '{}', 'x');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

const D = '2026-09-24';
function hourly(date, code, temp) {
  const time = [], weather_code = [], temperature_2m = [];
  for (let h = 0; h < 24; h++) { time.push(`${date}T${String(h).padStart(2, '0')}:00`); weather_code.push(code); temperature_2m.push(temp); }
  return { time, weather_code, temperature_2m };
}

let b = await boot(ws, { http: true });
try {
  const { skel, url } = b;

  await test('runs, migrations recorded, Kacey 1 rows and env imported', () => {
    const st = Object.fromEntries(skel.host.list().map((p) => [p.id, p.status]));
    assert.equal(st.weather, 'running', JSON.stringify(skel.host.get('weather')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'weather' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_init.sql', '002_legacy.js']);
    const rows = skel.db.db.prepare('SELECT date, temp_c, summary_day, place FROM p_weather_day ORDER BY date').all();
    assert.deepEqual(rows.map((r) => [r.date, r.temp_c, r.summary_day, r.place]),
      [['2026-09-24', 11, 'odpoledne přeháňky', 'Praha'], ['2026-09-25', null, 'jasno', null]]);
    const cfg = skel.services.use('weather.v1').config();
    assert.deepEqual({ lat: cfg.lat, lon: cfg.lon, place: cfg.place, enabled: cfg.enabled }, { lat: 49.2, lon: 16.61, place: 'Brno', enabled: false });
  });

  await test('weather.v1: kept, line, summarize, fetch with a fake network, event', async () => {
    const w = skel.services.use('weather.v1');
    assert.equal(w.weatherLine(w.weatherKept(D)), '11 °C, odpoledne přeháňky');
    assert.equal(w.weatherKept('2026-01-01'), null);
    assert.equal(w.summarize(hourly(D, 95, 20), D).summary_day, 'bouřky');
    let called = 0;
    const fake = async (u) => {
      called++;
      assert.match(u, /latitude=49\.2&longitude=16\.61/);
      return { ok: true, json: async () => ({ hourly: hourly('2026-09-27', 0, 4.4) }) };
    };
    // off: null, never the fake
    assert.equal(await w.weatherFor('2026-09-27', { fetchImpl: fake }), null);
    assert.equal(called, 0);
    delete process.env.KACEY_WEATHER;
    const before = b.frames.length;
    let got;
    try { got = await w.weatherFor('2026-09-27', { fetchImpl: fake }); } finally { process.env.KACEY_WEATHER = 'off'; }
    assert.equal(called, 1);
    assert.deepEqual([got.temp_c, got.summary_day, got.place], [4, 'jasno', 'Brno']);
    assert.equal(w.weatherKept('2026-09-27').summary_day, 'jasno');
    const ev = b.frames.slice(before).find((f) => f.type === 'event' && f.name === 'weather.changed');
    assert.ok(ev, 'weather.changed reaches the browsers');
    assert.equal(ev.payload.date, '2026-09-27');
  });

  await test('GET /p/weather/day and POST /p/weather/refresh', async () => {
    let r = await j(`${url}/p/weather/day?date=${D}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.line, '11 °C, odpoledne přeháňky');
    assert.equal(r.body.place, 'Praha');      // the kept forecast's own place
    assert.equal(r.body.enabled, false);
    r = await j(`${url}/p/weather/day?date=2026-10-01`);
    assert.deepEqual([r.body.weather, r.body.line, r.body.place], [null, '', 'Brno']);
    r = await j(`${url}/p/weather/day?date=zitra`);
    assert.equal(r.status, 400);
    r = await j(`${url}/p/weather/day`);
    assert.equal(r.status, 200);
    assert.match(r.body.date, /^\d{4}-\d{2}-\d{2}$/);
    r = await j(`${url}/p/weather/refresh`, { method: 'POST', json: { date: D } });
    assert.equal(r.status, 409);              // off: no fetch from the block either
    assert.equal(r.body.weather.summary_day, 'odpoledne přeháňky');
    r = await j(`${url}/p/weather/refresh`, { method: 'POST', json: { date: 'x' } });
    assert.equal(r.status, 400);
  });

  await test('settings via the core API and inspect', async () => {
    let r = await j(`${url}/api/plugins/weather/settings`);
    assert.equal(r.status, 200);
    r = await j(`${url}/api/plugins/weather/settings`, { method: 'PUT', json: { values: { lat: 123 } } });
    assert.notEqual(r.status, 200, 'lat is validated (max 90)');
    r = await j(`${url}/api/plugins/weather/settings`, { method: 'PUT', json: { values: { place: 'Olomouc' } } });
    assert.equal(r.status, 200);
    assert.equal(skel.services.use('weather.v1').config().place, 'Olomouc');
    const h = await j(`${url}/api/plugins/weather/inspect`);
    assert.equal(h.status, 200);
    assert.ok(JSON.stringify(h.body).includes('p_weather_day'));
  });

  await test('disabled: no service, routes 404; enabled again', async () => {
    await skel.host.disable('weather');
    assert.equal(skel.services.has('weather.v1'), false);
    const r = await j(`${url}/p/weather/day?date=${D}`);
    assert.equal(r.status, 404);
    await skel.host.enable('weather');
    assert.equal(skel.services.has('weather.v1'), true);
  });
} finally {
  await b.close();
}

// A second boot: migrations do not run again; the owner's settings stay.
await test('reboot keeps data and settings, no re-import', async () => {
  b = await boot(ws, { http: false });
  try {
    const n = b.skel.db.db.prepare(`SELECT COUNT(*) AS n FROM core_migration WHERE plugin = 'weather'`).get().n;
    assert.equal(n, 2);
    assert.equal(b.skel.services.use('weather.v1').config().place, 'Olomouc');
    assert.equal(b.skel.services.use('weather.v1').weatherKept('2026-09-27').summary_day, 'jasno');
  } finally { await b.close(); }
});

try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
console.log(`weather plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
