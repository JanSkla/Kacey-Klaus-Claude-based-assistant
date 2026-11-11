// The lights plugin through the real PluginHost, against a fake lightsd on a
// random loopback port: the Kacey 1 kv import, the listener (poll mode — the
// fake has no /ws), lights.status / lights.changed, the frozen routes
// /api/lights/state and /lights/ (frame proxy), the sunrise shift, dry-run,
// settings, disable and a reboot.
import assert from 'node:assert/strict';
import http from 'node:http';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

/* ---- a fake lightsd --------------------------------------------------- */
const shifts = [];
let lampOn = true;
const status = () => ({
  wake_at: '06:30', morning_peak_at: '07:00', sleep: { active: false },
  lights: [{ id: 'l1', name: 'Lampa', output: { on: lampOn, color: { brightness: 96.4, mode: 'white', css: '#fff4e0' } } }],
});
const fake = http.createServer((req, res) => {
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (req.url === '/api/status') return send(200, status());
  if (req.url === '/api/lights') return send(200, { lights: [{ id: 'l1' }, { id: 'l2' }] });
  const m = /^\/api\/lights\/([^/]+)\/schedule\/shift$/.exec(req.url);
  if (m && req.method === 'POST') {
    let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { shifts.push([m[1], JSON.parse(b)]); send(m[1] === 'l1' ? 200 : 404, { ok: m[1] === 'l1' }); });
    return;
  }
  if (req.url === '/') return send(200, '<!doctype html><title>lightsd</title>', 'text/html');
  send(404, { error: 'nope' });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const LIGHTSD = `http://127.0.0.1:${fake.address().port}`;

/* ---- workspace ---------------------------------------------------------- */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'lights', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

const legacy = new DatabaseSync(ws.klausDb);
legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)');
const ins = legacy.prepare('INSERT INTO kacey_kv VALUES (?, ?, ?)');
ins.run('lightsd.last', JSON.stringify({ wake_at: '06:15', morning_peak_at: '06:45', at: '2026-10-01T04:00:00.000Z' }), 'x');
ins.run('settings', JSON.stringify({ sources: { lights: false, music: true } }), 'x');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const wait = async (cond, ms = 4000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 25)); } };

const config = { LIGHTSD_URL: LIGHTSD };
let b = await boot(ws, { http: true, config });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('lights.v1');

  await test('runs; Kacey 1 kv imported (lightsd.last, the switch off)', async () => {
    assert.equal(skel.host.get('lights')?.status, 'running', JSON.stringify(skel.host.get('lights')?.error));
    const r = await j(`${url}/api/plugins/lights/settings`);
    assert.equal(r.body.values.show, false);
  });

  await test('listener: lights.status (local) and lights.changed (broadcast), lastSeen updated', async () => {
    const got = [];
    const off = skel.bus.on('lights.status', (p) => got.push(p));
    await wait(() => svc().last() !== null);
    await wait(() => b.frames.some((f) => f.type === 'event' && f.name === 'lights.changed' && f.payload.mode === 'poll'));
    assert.equal(b.frames.some((f) => f.type === 'event' && f.name === 'lights.status'), false, 'lights.status stays server side');
    assert.equal(svc().status().mode, 'poll');
    assert.deepEqual([svc().lastSeen().wake_at, svc().lastSeen().morning_peak_at], ['06:30', '07:00']);
    off?.();
    const ev = svc().diff({ sleep: { active: false } }, { sleep: { active: true, since: '2026-10-01T22:00:00Z' } }, { now: new Date(), sleep: { state: 'awake' } });
    assert.ok(Array.isArray(ev));
  });

  await test('GET /api/lights/state (frozen URL) and /p/lights/state', async () => {
    for (const u of [`${url}/api/lights/state`, `${url}/p/lights/state`]) {
      const r = await j(u);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, { ok: true, known: true, on: true, name: 'Lampa', brightness: 96, mode: 'white', css: '#fff4e0' });
    }
  });

  await test('/lights redirects, /lights/ proxies lightsd', async () => {
    let r = await fetch(`${url}/lights`, { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/lights/');
    r = await fetch(`${url}/lights/`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /lightsd/);
  });

  await test('sunrise: validates, shifts on lamps with a morning routine', async () => {
    let r = await j(`${url}/api/lights/sunrise`, { method: 'POST', json: { minutes: 999 } });
    assert.equal(r.status, 400);
    r = await j(`${url}/api/lights/sunrise`, { method: 'POST', json: { minutes: -15 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.moved, r.body.wake_at], [1, '06:30']);
    assert.deepEqual(shifts.at(-1), ['l2', { group: 'morning', minutes: -15 }]);
    await assert.rejects(() => svc().shiftSunrise(0), (e) => e.status === 400);
  });

  await test('settings change reaches pages as lights.settings; describe', async () => {
    const before = b.frames.length;
    const r = await j(`${url}/api/plugins/lights/settings`, { method: 'PUT', json: { values: { show: true } } });
    assert.equal(r.status, 200);
    const ev = b.frames.slice(before).find((f) => f.type === 'event' && f.name === 'lights.settings');
    assert.ok(ev);
    assert.equal(ev.payload.show, true);
    assert.match(JSON.stringify(skel.describe()), /Lampa 96 %/);
  });

  await test('disabled: no service, frozen routes 404; enabled again', async () => {
    await skel.host.disable('lights');
    assert.equal(skel.services.has('lights.v1'), false);
    assert.equal((await j(`${url}/api/lights/state`)).status, 404);
    await skel.host.enable('lights');
    assert.equal(skel.services.has('lights.v1'), true);
  });
} finally {
  await b.close();
}

await test('reboot: no re-import, the owner\'s switch stays', async () => {
  b = await boot(ws, { http: true, config });
  try {
    const r = await j(`${b.url}/api/plugins/lights/settings`);
    assert.equal(r.body.values.show, true);
  } finally { await b.close(); }
});

fake.close();
try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
console.log(`lights plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
process.exit(process.exitCode || 0);
