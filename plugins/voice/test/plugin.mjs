// The voice plugin through the real PluginHost: the Kacey 1 import (kacey_kv
// 'settings' ttsVolume*, 'stt.model', 'stt.last' out of klaus.db), Hlasitost
// Kacey on its frozen path (GET/PUT /api/voice/volume, the voice_volume frame,
// a bad value refused, kept across a reboot), Kacey's app_voice_volume (status,
// set, louder / quieter, the ends, the undo frame) and app_stt (status, switch,
// "already running", "still loading", a sidecar that is not there), the STT
// routes against a stand-in sidecar, /api/voices, voice.v1, the client files,
// disable / enable, and a reboot without a second import.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);

const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'voice', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

/* Kacey 1's rows (db.js SCHEMA of KC 1.0.23: kacey_kv). */
const legacy = new DatabaseSync(ws.klausDb);
legacy.exec(`CREATE TABLE kacey_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);`);
const put = legacy.prepare('INSERT INTO kacey_kv (key, value, updated_at) VALUES (?, ?, ?)');
put.run('settings', JSON.stringify({ hue: 200, ttsVolume: 70, ttsVolumeBy: 'kacey', ttsVolumeAt: '2026-10-01T20:00:00.000Z' }), '2026-10-01T00:00:00.000Z');
put.run('stt.model', JSON.stringify('large-v3'), '2026-10-01T00:00:00.000Z');
put.run('stt.last', JSON.stringify({ model: 'large-v3', seconds: 2.4, audio_seconds: 3, at: '2026-10-01T20:00:00.000Z' }), '2026-10-01T00:00:00.000Z');
legacy.close();

/* A stand-in STT sidecar. */
const side = { model: 'large-v3', loading: false, error: '', calls: [] };
const sidecar = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  side.calls.push(`${req.method} ${url.pathname}${url.search}`);
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/health') return send(200, { ok: !side.loading, model: side.model, loading: side.loading, error: side.error });
  if (url.pathname === '/model') {
    const name = url.searchParams.get('name');
    if (name !== side.model) side.loading = true;
    return send(202, { choice: name, loading: side.loading });
  }
  if (url.pathname === '/transcribe') {
    req.resume();
    req.on('end', () => send(200, { text: 'Zavolej mámě', language: 'cs', audio_seconds: 2.5, model: side.model }));
    return;
  }
  send(404, { error: 'not found' });
});
await new Promise((ok) => sidecar.listen(0, '127.0.0.1', ok));
const STT_OK = `http://127.0.0.1:${sidecar.address().port}`;

const VOICES = [{ id: 'Nova Hogarth', label: 'Nova Hogarth', preferred: true }, { id: 'Tammie Ema', label: 'Tammie Ema' }];
const config = {
  STT_URL: STT_OK,
  XTTS_URL: 'http://127.0.0.1:9',            // nothing listens: the browser voice only
  DEFAULT_VOICE: 'Nova Hogarth',
  services: { tts: { voices: () => VOICES, synthesize: async () => null } },
};

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}
const text = (out) => out.content.map((c) => c.text).join('\n');

let b = await boot(ws, { http: true, config });
try {
  const { skel, url, frames } = b;
  const tools = () => skel.host.get('voice').reg.tools;
  const call = (name, args) => tools().get(name).handler(args, {});
  const svc = () => skel.services.use('voice.v1');
  const vol = async () => (await (await fetch(`${url}/api/voice/volume`)).json());

  await test('runs; migration recorded; Kacey 1 volume and STT choice imported', async () => {
    assert.equal(skel.host.get('voice')?.status, 'running', JSON.stringify(skel.host.get('voice')?.error));
    const migs = skel.db.db.prepare(`SELECT name FROM core_migration WHERE plugin = 'voice' ORDER BY name`).all().map((r) => r.name);
    assert.deepEqual(migs, ['001_legacy.js']);
    assert.deepEqual(await vol(), { percent: 70, by: 'kacey', at: '2026-10-01T20:00:00.000Z' });
    assert.equal(svc().sttChoice(), 'large-v3');
    const h = await svc().sttHealth();
    assert.equal(h.last.seconds, 2.4);
  });

  await test('tools are the plugin\'s own: app_stt, app_voice_volume', () => {
    assert.deepEqual([...tools().keys()].sort(), ['app_stt', 'app_voice_volume']);
  });

  /* ---- Hlasitost Kacey ---------------------------------------------------- */

  await test('the owner sets it (frozen PUT /api/voice/volume): stored with who and when, every page hears', async () => {
    frames.length = 0;
    const r = await fetch(`${url}/api/voice/volume`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ percent: 62 }) });
    const out = await r.json();
    assert.equal(r.status, 200);
    assert.equal(out.ok, true);
    assert.equal(out.percent, 60);
    assert.equal(out.by, 'owner');
    assert.match(out.at, /^\d{4}-\d{2}-\d{2}T/);
    const f = frames.find((x) => x.type === 'voice_volume');
    assert.ok(f, 'voice_volume frame');
    assert.equal(f.percent, 60);
    assert.equal(f.by, 'owner');
  });

  await test('a bad value is refused and changes nothing', async () => {
    for (const bad of [150, -5, 'hlasitě', null]) {
      const r = await fetch(`${url}/api/voice/volume`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ percent: bad }) });
      assert.equal(r.status, 400, String(bad));
      assert.match((await r.json()).error, /0–100/);
    }
    assert.equal((await vol()).percent, 60);
  });

  await test('app_voice_volume status says how loud, and broadcasts nothing', async () => {
    frames.length = 0;
    assert.match(text(await call('app_voice_volume', { action: 'status' })), /60 %/);
    assert.equal(frames.length, 0);
  });

  await test('"mluv tišeji": 15 % down, marked as hers, the pages get the old value to undo', async () => {
    frames.length = 0;
    const out = await call('app_voice_volume', { action: 'quieter' });
    assert.ok(!out.isError);
    assert.match(text(out), /60 % → 45 %/);
    assert.equal(svc().volume().percent, 45);
    assert.equal(svc().volume().by, 'kacey');
    const f = frames.filter((x) => x.type === 'voice_volume');
    assert.equal(f.length, 1);
    assert.equal(f[0].by, 'kacey');
    assert.equal(f[0].was, 60);
    assert.equal(f[0].percent, 45);
    assert.match(text(await call('app_voice_volume', { action: 'status' })), /nastavila ty/);
  });

  await test('"hlasitost na 40" sets it; louder by a given amount; set without a number asks', async () => {
    await call('app_voice_volume', { action: 'set', percent: 40 });
    assert.equal(svc().volume().percent, 40);
    await call('app_voice_volume', { action: 'louder', by: 25 });
    assert.equal(svc().volume().percent, 65);
    const out = await call('app_voice_volume', { action: 'set' });
    assert.ok(out.isError);
    assert.match(text(out), /Na kolik procent/);
  });

  await test('the ends: no louder than 100, no quieter than 0 — nothing written', async () => {
    await call('app_voice_volume', { action: 'set', percent: 100 });
    frames.length = 0;
    assert.match(text(await call('app_voice_volume', { action: 'louder' })), /naplno/);
    await call('app_voice_volume', { action: 'set', percent: 0 });
    assert.match(text(await call('app_voice_volume', { action: 'set', percent: 0 })), /nic jsem neměnila/);
    assert.match(text(await call('app_voice_volume', { action: 'quieter' })), /potichu/);
    assert.equal(frames.filter((x) => x.type === 'voice_volume').length, 1);   // only the set to 0
  });

  await test('at 0 she is told the owner will not hear her', async () => {
    await call('app_voice_volume', { action: 'set', percent: 50 });
    assert.match(text(await call('app_voice_volume', { action: 'set', percent: 0 })), /neuslyší/);
    await call('app_voice_volume', { action: 'set', percent: 55 });
  });

  /* ---- Přepis řeči ------------------------------------------------------------- */

  await test('GET /api/stt/health and POST /api/stt answer through the plugin', async () => {
    const h = await (await fetch(`${url}/api/stt/health`)).json();
    assert.equal(h.ok, true);
    assert.equal(h.model, 'large-v3');
    assert.equal(h.choice, 'large-v3');
    const r = await fetch(`${url}/api/stt?lang=cs-CZ`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: Buffer.alloc(3200, 1) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).text, 'Zavolej mámě');
    assert.ok(side.calls.includes('POST /transcribe?lang=cs-CZ'));
    const partial = await fetch(`${url}/api/stt?partial=1`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: Buffer.alloc(10) });
    assert.equal(partial.status, 409, 'a partial only with Parakeet');
  });

  await test('app_stt status reads the state in Czech; switch switches as Kacey and every page hears', async () => {
    frames.length = 0;
    let out = await call('app_stt', { action: 'status' });
    assert.ok(!out.isError);
    assert.match(text(out), /large v3/);
    out = await call('app_stt', { action: 'switch', model: 'large-v3' });
    assert.match(text(out), /už běží/);
    out = await call('app_stt', { action: 'switch', model: 'turbo' });
    assert.ok(!out.isError, text(out));
    assert.match(text(out), /Přepínám přepis řeči na Whisper turbo/);
    assert.equal(svc().sttChoice(), 'turbo');
    const f = frames.find((x) => x.type === 'stt');
    assert.ok(f, 'stt frame');
    assert.deepEqual([f.choice, f.by], ['turbo', 'kacey']);
    out = await call('app_stt', { action: 'switch', model: 'turbo' });
    assert.match(text(out), /právě načítá/, 'asked again while it loads');
    out = await call('app_stt', { action: 'switch' });
    assert.ok(out.isError);
    assert.match(text(out), /"small"/);
    assert.match(text(out), /"parakeet"/);
  });

  await test('POST /api/stt/model: the page switches (by user, origin kept); unknown is 400', async () => {
    side.loading = false; side.model = 'turbo';
    frames.length = 0;
    const r = await fetch(`${url}/api/stt/model`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'parakeet', origin: 'pA' }) });
    assert.equal(r.status, 202);
    assert.deepEqual(await r.json(), { choice: 'parakeet', loading: true });
    const f = frames.find((x) => x.type === 'stt');
    assert.deepEqual([f.choice, f.by, f.origin], ['parakeet', 'user', 'pA']);
    const bad = await fetch(`${url}/api/stt/model`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'medium' }) });
    assert.equal(bad.status, 400);
  });

  await test('GET /api/voices: the XTTS speakers, the default, XTTS down', async () => {
    const v = await (await fetch(`${url}/api/voices`)).json();
    assert.deepEqual(v.voices, VOICES);
    assert.equal(v.defaultVoice, 'Nova Hogarth');
    assert.equal(v.xtts, false);
  });

  await test('client files are served; server code is not', async () => {
    for (const f of ['index.js', 'shell.js', 'markup.js', 'volume.js', 'recognition.js', 'server-stt.js', 'barge.js', 'commands.js',
      'wake.js', 'wake-panel.js', 'wake-monitor.js', 'voice-picker.js', 'stt-picker.js', 'ttsvolume.js',
      'view.html', 'view.css', 'wake-voice.js', 'wake-worklet.js', 'closing.js']) {
      assert.equal((await fetch(`${url}/plugins/voice/client/${f}`)).status, 200, f);
    }
    assert.notEqual((await fetch(`${url}/plugins/voice/server/index.js`)).status, 200);
  });

  await test('disabled: routes, service and tools gone; enabled again: back', async () => {
    await skel.host.disable('voice');
    assert.equal(skel.services.has('voice.v1'), false);
    assert.equal((await fetch(`${url}/api/voice/volume`)).status, 404);
    assert.equal((await fetch(`${url}/api/stt/health`)).status, 404);
    await skel.host.enable('voice');
    assert.equal(skel.services.has('voice.v1'), true);
    assert.equal((await vol()).percent, 55);
  });
} finally {
  await b.close();
}

b = await boot(ws, { http: false, config });
try {
  await test('reboot: imported once — the volume and the model set since are kept', () => {
    const s = b.skel.services.use('voice.v1');
    assert.equal(s.volume().percent, 55);
    assert.equal(s.volume().by, 'kacey');
    assert.equal(s.sttChoice(), 'parakeet');
  });
} finally {
  await b.close();
}

sidecar.close();
try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows locks */ }
try { rmdirSync(path.dirname(root)); } catch { /* another run */ }
console.log(`voice plugin: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
