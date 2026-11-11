// bedside-kiosk through the real PluginHost: starts, serves the frozen
// /api/monitor (unavailable without a host), provides monitor.v1, 400 on a bad
// body, 409 when the stream cannot start, 404 once disabled.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const { boot, j } = await import(pathToFileURL(path.join(REPO, 'core', 'test', '_helpers.mjs')).href);
const { rmSync } = await import('node:fs');

delete process.env.KACEY_MONITOR_HOST;
const root = path.join(HERE, '.tmp', `plugin-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
const pluginsDir = path.join(root, 'plugins');
mkdirSync(pluginsDir, { recursive: true });
for (const part of readdirSync(PLUGIN)) if (part !== 'test') cpSync(path.join(PLUGIN, part), path.join(pluginsDir, 'bedside-kiosk', part), { recursive: true });
const ws = { root, pluginsDir, dataDir: path.join(root, 'data'), kaceyDb: path.join(root, 'data', 'kacey.db'), klausDb: path.join(root, 'klaus.db') };

const b = await boot(ws, { http: true });
try {
  const list = await j(`${b.url}/api/plugins`);
  const me = (list.body.plugins || list.body).find?.((p) => p.id === 'bedside-kiosk');
  assert.equal(me?.status, 'running', JSON.stringify(me));
  assert.ok(b.skel.services.has('monitor.v1'));
  let r = await j(`${b.url}/api/monitor`);
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'off');
  assert.equal(r.body.available, false);
  r = await j(`${b.url}/api/monitor`, { method: 'POST', json: { on: 'yes' } });
  assert.equal(r.status, 400);
  r = await j(`${b.url}/api/monitor`, { method: 'POST', json: { on: true } });
  assert.equal(r.status, 409);
  assert.ok(r.body.why);
  r = await j(`${b.url}/api/monitor`, { method: 'POST', json: { on: false } });
  assert.equal(r.status, 200);
  r = await j(`${b.url}/p/bedside-kiosk/api/monitor`);
  assert.equal(r.status, 200);
  await b.skel.host.disable('bedside-kiosk');
  r = await j(`${b.url}/api/monitor`);
  assert.equal(r.status, 404);
} finally {
  await b.close();
  try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* windows */ }
}
console.log('bedside-kiosk plugin: ok');
