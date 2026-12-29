// The music plugin through the real PluginHost, against a fake nowplayingd
// (HTTP + /ws) on a random loopback port: the Kacey 1 kv import (Hudba off),
// the feed -> music.status frames / music.changed, the proxied controls, the
// sprite proxy, the vinyl hold (frozen /api/screen/vinyl), music.v1 ducking,
// disable and a reboot.
import assert from 'node:assert/strict';
import http from 'node:http';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import WebSocket, { WebSocketServer } from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

/* ---- a fake nowplayingd --------------------------------------------- */
const np = { playing: true, volume_percent: 60, progress_ms: 1000, device: 'kaceybody',
  track: { title: 'Song', artist: 'Band', duration_ms: 200000 }, vinyl: { src: '/vinyl/abc.png' } };
const posts = [];
const fake = http.createServer((req, res) => {
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (req.url === '/') return send(200, '<!doctype html><html><head><title>H</title></head><body>vizuál</body></html>', 'text/html; charset=utf-8');
  if (req.url === '/api/now') return send(200, np);
  if (req.method === 'POST') {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => {
      const body = JSON.parse(b || '{}');
      posts.push([req.url, body]);
      if (req.url === '/api/volume') np.volume_percent = body.percent;
      if (req.url === '/api/player') np.playing = body.action !== 'pause';
      send(200, np);
    });
    return;
  }
  if (req.url === '/vinyl/abc.png') return send(200, 'PNGDATA', 'image/png');
  send(404, { error: 'nope' });
});
const wss = new WebSocketServer({ server: fake, path: '/ws' });
wss.on('connection', (s) => s.send(JSON.stringify(np)));
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const NP = `http://127.0.0.1:${fake.address().port}`;

/* ---- workspace -------------------------------------------------------- */
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'music', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

const legacy = new DatabaseSync(ws.klausDb);
legacy.exec('CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)');
legacy.prepare('INSERT INTO kacey_kv VALUES (?, ?, ?)').run('settings', JSON.stringify({ sources: { lights: true, music: false } }), 'x');
legacy.close();

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const wait = async (cond, ms = 4000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 25)); } };

const holds = [];
const screen = { hold: (r, ms) => holds.push(['hold', r, ms]), release: (r) => holds.push(['release', r]), isLocked: () => false, onLockChange: () => () => {} };
const config = { NOWPLAYING_URL: NP, services: { screen } };
let b = await boot(ws, { http: true, config });
try {
  const { skel, url } = b;
  const svc = () => skel.services.use('music.v1');

  await test('runs; Kacey 1 "Hudba" off imported; no feed while off', async () => {
    assert.equal(skel.host.get('music')?.status, 'running', JSON.stringify(skel.host.get('music')?.error));
    const r = await j(`${url}/api/plugins/music/settings`);
    assert.equal(r.body.values.showPlayer, false);
    assert.equal(r.body.values.duckPercent, 20);
    const s = await j(`${url}/p/music/status`);
    assert.equal(s.body.show, false);
    assert.equal(s.body.status, null);
  });

  await test('switched on: the feed reaches pages as music.status, music.changed on the bus', async () => {
    const changed = [];
    const off = skel.bus.on('music.changed', (p) => changed.push(p));
    const r = await j(`${url}/api/plugins/music/settings`, { method: 'PUT', json: { values: { showPlayer: true } } });
    assert.equal(r.status, 200);
    await wait(() => b.frames.some((f) => f.type === 'music.status' && f.status && f.status.track));
    await wait(() => changed.length > 0);
    assert.deepEqual(changed.at(-1), { playing: true, title: 'Song', artist: 'Band', device: 'kaceybody' });
    assert.equal(svc().nowPlaying().track.title, 'Song');
    off?.();
  });

  await test('controls are validated and forwarded to nowplayingd', async () => {
    assert.equal((await j(`${url}/p/music/player`, { method: 'POST', json: { action: 'explode' } })).status, 400);
    assert.equal((await j(`${url}/p/music/volume`, { method: 'POST', json: { percent: 101 } })).status, 400);
    assert.equal((await j(`${url}/p/music/seek`, { method: 'POST', json: { position_ms: -1 } })).status, 400);
    let r = await j(`${url}/p/music/player`, { method: 'POST', json: { action: 'pause' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.playing, false);
    r = await j(`${url}/p/music/seek`, { method: 'POST', json: { position_ms: 5000 } });
    assert.equal(r.status, 200);
    assert.deepEqual(posts.at(-1), ['/api/seek', { position_ms: 5000 }]);
    await svc().control('play');
    assert.deepEqual(posts.at(-1), ['/api/player', { action: 'play' }]);
  });

  await test('the sprite sheet comes through /p/music/np', async () => {
    const r = await fetch(`${url}/p/music/np/vinyl/abc.png`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.equal(await r.text(), 'PNGDATA');
  });

  await test('the visual at /hudba/: its page, calls, socket and sprite, all on Kacey\'s origin', async () => {
    let r = await fetch(`${url}/hudba`, { redirect: 'manual' });
    assert.equal(r.headers.get('location'), '/hudba/');
    r = await fetch(`${url}/hudba/`);
    const html = await r.text();
    assert.match(html, /<base href="\/hudba\/">/);
    assert.match(html, /"\/api\/voice"/);
    assert.match(html, /vizuál/);
    assert.equal((await j(`${url}/hudba/api/now`)).body.track.title, 'Song');
    r = await j(`${url}/hudba/api/seek`, { method: 'POST', json: { position_ms: 7 } });
    assert.deepEqual(posts.at(-1), ['/api/seek', { position_ms: 7 }]);
    assert.equal(await fetch(`${url}/vinyl/abc.png`).then((x) => x.text()), 'PNGDATA');
    const front = http.createServer();   // server.js routes upgrades to the skeleton; boot() does not
    front.on('upgrade', (req, socket, head) => { if (!skel.handleUpgrade(req, socket, head)) socket.destroy(); });
    await new Promise((ok) => front.listen(0, '127.0.0.1', ok));
    const first = await new Promise((ok, no) => {
      const s = new WebSocket(`ws://127.0.0.1:${front.address().port}/hudba/ws`);
      s.on('message', (m) => { s.terminate(); ok(JSON.parse(m)); });
      s.on('error', no);
    }).finally(() => front.close());
    assert.equal(first.track.title, 'Song');
  });

  await test('vinyl hold: frozen /api/screen/vinyl (with CORS) and /p/music/vinyl', async () => {
    assert.equal((await j(`${url}/api/screen/vinyl`, { method: 'POST', json: { on: 'yes' } })).status, 400);
    let r = await j(`${url}/api/screen/vinyl`, { method: 'POST', json: { on: true }, headers: { origin: 'http://127.0.0.1:8081' } });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), 'http://127.0.0.1:8081');
    r = await j(`${url}/p/music/vinyl`, { method: 'POST', json: { on: false } });
    assert.equal(r.status, 204);
    assert.deepEqual(holds, [['hold', 'vinyl', 90000], ['release', 'vinyl']]);
  });

  await test('music.v1 duck/unduck and the core event voice.speaking', async () => {
    np.playing = true; np.volume_percent = 60;
    const ducked = [];
    const off = skel.bus.on('music.ducked', (p) => ducked.push(p.ducked));
    await svc().duck('test');
    assert.equal(svc().isDucked(), true);
    assert.equal(np.volume_percent, 20);
    skel.bus.emit('voice.speaking', { on: true }, { local: true });
    await svc().unduck('test');
    assert.equal(svc().isDucked(), true, 'still speaking');
    assert.deepEqual(ducked, [true]);
    off?.();
  });

  await test('disabled: no service, music back, frozen route falls through; enabled again', async () => {
    await skel.host.disable('music');
    assert.equal(skel.services.has('music.v1'), false);
    await wait(() => np.volume_percent === 60);   // stop restored the music
    assert.equal((await j(`${url}/api/screen/vinyl`, { method: 'POST', json: { on: true } })).status, 404);
    await skel.host.enable('music');
    assert.equal(skel.services.has('music.v1'), true);
  });
} finally {
  await b.close();
}

await test('reboot: no re-import, the owner\'s switch stays', async () => {
  b = await boot(ws, { http: true, config });
  try {
    const r = await j(`${b.url}/api/plugins/music/settings`);
    assert.equal(r.body.values.showPlayer, true);
  } finally { await b.close(); }
});

for (const c of wss.clients) c.terminate();
wss.close();
fake.close();
try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* not empty */ }
console.log(`music plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
process.exit(process.exitCode || 0);
