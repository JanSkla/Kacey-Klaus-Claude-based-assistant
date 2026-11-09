// Weather for the morning (Kacey 1 test/weather.mjs, on the plugin): the
// summary in words, and the fetch with a fake network. Never the real one.
// The forecast module runs here on a small fake ctx (in-memory sqlite);
// test/plugin.mjs runs the whole plugin through the real PluginHost.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

// The test runners set KACEY_WEATHER=off for the whole suite; here every
// fetch is a fake, so weather stays on.
delete process.env.KACEY_WEATHER;

const { summarize, weatherLine } = await import('../shared/weather.js');
const { createForecast } = await import('../server/forecast.js');

/* The slice of ctx forecast.js uses. */
function fakeCtx({ settings = {}, dry = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE p_weather_day (date TEXT PRIMARY KEY, temp_c INTEGER, summary_day TEXT NOT NULL,
    summary_short TEXT NOT NULL, place TEXT, at TEXT NOT NULL)`);
  const emitted = [];
  const defaults = { enabled: true, place: 'Praha', lat: 50.08, lon: 14.42 };
  return {
    emitted,
    db: {
      t: (n) => `p_weather_${n}`,
      get: (sql, ...p) => db.prepare(sql).get(...p),
      all: (sql, ...p) => db.prepare(sql).all(...p),
      run: (sql, ...p) => db.prepare(sql).run(...p),
      close: () => db.close(),
    },
    settings: { get: (k) => (k in settings ? settings[k] : defaults[k]) },
    env: (n) => process.env[n],
    dryRun: () => dry,
    events: { emit: (name, payload) => { emitted.push({ name, payload }); return true; } },
    log: () => {},
  };
}

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

const D = '2026-09-24';
/** 24 hours of Open-Meteo hourly data; `codes(h)` gives the weather code at hour h. */
function hourly(codes, temp = (h) => 8 + h / 4) {
  const time = [], weather_code = [], temperature_2m = [];
  for (let h = 0; h < 24; h++) {
    time.push(`${D}T${String(h).padStart(2, '0')}:00`);
    weather_code.push(codes(h));
    temperature_2m.push(temp(h));
  }
  return { time, weather_code, temperature_2m };
}

await test('showers only in the afternoon say when', () => {
  const w = summarize(hourly((h) => (h >= 13 && h < 17 ? 80 : 2), () => 10.6), D);
  assert.deepEqual(w, { temp_c: 11, summary_day: 'odpoledne přeháňky', summary_short: 'přeháňky' });
  assert.equal(weatherLine(w), '11 °C, odpoledne přeháňky');
});

await test('rain all day, or a dry day, has no time of day', () => {
  assert.equal(summarize(hourly(() => 63), D).summary_day, 'déšť');
  assert.equal(summarize(hourly((h) => (h < 12 ? 0 : 3)), D).summary_day, 'zataženo');
});

await test('no data for the date is no weather', () => {
  assert.equal(summarize(hourly(() => 0), '2026-09-25'), null);
  assert.equal(summarize(null, D), null);
  assert.equal(weatherLine(null), '');
});

await test('fetched once, kept, and the kept one answers when the network fails', async () => {
  const ctx = fakeCtx();
  const { weatherFor, weatherKept } = createForecast(ctx);
  let url = '';
  const ok = async (u) => { url = u; return { ok: true, json: async () => ({ hourly: hourly(() => 1) }) }; };
  const w = await weatherFor(D, { fetchImpl: ok });
  assert.equal(w.summary_day, 'polojasno');
  assert.equal(w.place, 'Praha');
  assert.match(url, /latitude=50\.08&longitude=14\.42/);
  assert.match(url, /start_date=2026-09-24&end_date=2026-09-24/);
  assert.equal(weatherKept(D).summary_day, 'polojasno');
  assert.equal(ctx.emitted.length, 1);
  assert.equal(ctx.emitted[0].name, 'weather.changed');
  const down = async () => { throw new Error('fetch failed'); };
  assert.equal((await weatherFor(D, { fetchImpl: down })).summary_day, 'polojasno');
  assert.equal(await weatherFor('2026-09-30', { fetchImpl: down }), null);
  const http500 = async () => ({ ok: false, status: 500 });
  assert.equal((await weatherFor(D, { fetchImpl: http500 })).summary_day, 'polojasno');
  assert.equal(ctx.emitted.length, 1, 'a failed fetch is no change');
  ctx.db.close();
});

await test('a newer forecast replaces the kept one', async () => {
  const ctx = fakeCtx();
  const { weatherFor, weatherKept } = createForecast(ctx);
  await weatherFor(D, { fetchImpl: async () => ({ ok: true, json: async () => ({ hourly: hourly(() => 1) }) }) });
  await weatherFor(D, { fetchImpl: async () => ({ ok: true, json: async () => ({ hourly: hourly(() => 63, () => 3.2) }) }) });
  assert.deepEqual({ ...weatherKept(D), at: null }, { temp_c: 3, summary_day: 'déšť', summary_short: 'déšť', place: 'Praha', at: null });
  ctx.db.close();
});

await test('the place comes from the settings', async () => {
  const ctx = fakeCtx({ settings: { lat: 49.2, lon: 16.61, place: 'Brno' } });
  const { weatherFor } = createForecast(ctx);
  let url = '';
  const w = await weatherFor(D, { fetchImpl: async (u) => { url = u; return { ok: true, json: async () => ({ hourly: hourly(() => 0) }) }; } });
  assert.match(url, /latitude=49\.2&longitude=16\.61/);
  assert.equal(w.place, 'Brno');
  assert.equal(w.summary_day, 'jasno');
  ctx.db.close();
});

await test('KACEY_WEATHER=off never fetches', async () => {
  const ctx = fakeCtx();
  const { weatherFor } = createForecast(ctx);
  process.env.KACEY_WEATHER = 'off';
  let called = false;
  assert.equal(await weatherFor(D, { fetchImpl: async () => { called = true; } }), null);
  assert.equal(called, false);
  delete process.env.KACEY_WEATHER;
  ctx.db.close();
});

await test('the "enabled" setting off never fetches either', async () => {
  const ctx = fakeCtx({ settings: { enabled: false } });
  const { weatherFor, config } = createForecast(ctx);
  let called = false;
  assert.equal(await weatherFor(D, { fetchImpl: async () => { called = true; } }), null);
  assert.equal(called, false);
  assert.equal(config().enabled, false);
  ctx.db.close();
});

await test('a dry run (preview, candidate) answers only what is kept', async () => {
  const ctx = fakeCtx({ dry: true });
  const fc = createForecast(ctx);
  let called = false;
  const never = async () => { called = true; };
  assert.equal(await fc.weatherFor(D, { fetchImpl: never }), null);
  fc.keep(D, { temp_c: 11, summary_day: 'odpoledne přeháňky', summary_short: 'přeháňky', place: 'Praha', at: 'x' });
  assert.equal((await fc.weatherFor(D, { fetchImpl: never })).summary_day, 'odpoledne přeháňky');
  assert.equal(called, false);
  ctx.db.close();
});

await test('a bad date is no weather and no fetch', async () => {
  const ctx = fakeCtx();
  const { weatherFor, weatherKept } = createForecast(ctx);
  let called = false;
  assert.equal(await weatherFor('zítra', { fetchImpl: async () => { called = true; } }), null);
  assert.equal(weatherKept('2026-9-1'), null);
  assert.equal(called, false);
  ctx.db.close();
});

console.log(`weather: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
