/* v2.0 additions (plugin self-build):
     ctx.system.restart (capability system.restart) -> the core restart (core/restart.js)
     ctx.registry.views()  the routable views (core + running plugins' manifest views)
     ctx.history.tags(fn)  -> skeleton.historyTags()
     kit chatLog.append, composer.text / setText; protocol.js net:ready carries `version`
   Two throwaway plugins written into a workspace. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { workspace, boot, REPO } from './_helpers.mjs';

const ws = workspace('selfbuild-add', { plugins: [] });
function plugin(id, manifest, server) {
  const dir = path.join(ws.pluginsDir, id);
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', ...manifest }));
  writeFileSync(path.join(dir, 'server', 'index.js'), server);
}
plugin('restarter', { capabilities: ['system.restart', 'plugins.manage'] }, `
export let seen = null;
export async function start(ctx) {
  globalThis.__restarter = ctx;
  ctx.history.tags(() => ({ 's1': 'vylepšení', 's2': '' }));
}`);
plugin('viewer', { surfaces: { views: [{ id: 'thing', title: 'Věc' }] } }, `
export async function start(ctx) {
  globalThis.__viewer = ctx;
  ctx.history.tags(() => ({ 's1': 'jiný', 's3': 'vylepšení' }));
}`);

delete process.env.KACEY_RESTART_CMD;
const shutdowns = [];
const b = await boot(ws, { config: { shutdown: (why) => { shutdowns.push(why); } } });
let passed = 0;
try {
  const r = globalThis.__restarter, v = globalThis.__viewer;
  assert.ok(r && v, 'both plugins started');
  // manifest warnings: the new capabilities are known
  assert.ok(!b.logs.some((l) => /neznámá schopnost/.test(l)), b.logs.join('\n'));
  passed++;

  // registry
  const views = r.registry.views();
  assert.deepEqual(views.slice(0, 3).map((x) => x.id), ['main', 'controller', 'plugins']);
  assert.deepEqual(views.find((x) => x.id === 'thing'), { id: 'thing', title: 'Věc', plugin: 'viewer' });
  passed++;

  // history tags merged, empty labels dropped
  assert.deepEqual(b.skel.historyTags(), { s1: ['vylepšení', 'jiný'], s3: ['vylepšení'] });
  passed++;

  // restart: the capability gates it; the core's shutdown runs with 'restart'
  assert.throws(() => v.system.restart('x'), /system\.restart/);
  const out = r.system.restart('test');
  assert.equal(out.how, 'exit');
  await new Promise((res) => setTimeout(res, 450));
  assert.deepEqual(shutdowns, ['restart']);
  passed++;

  // disabling drops the plugin's tags and its views from the registry
  await b.skel.host.disable('viewer');
  assert.deepEqual(b.skel.historyTags(), { s1: ['vylepšení'] });
  assert.ok(!r.registry.views().some((x) => x.id === 'thing'));
  passed++;
} finally {
  await b.close();
  ws.cleanup();
  delete globalThis.__restarter; delete globalThis.__viewer;
}

// kit + protocol (static: browser modules)
const kit = readFileSync(path.join(REPO, 'public/js/sdk/kit.js'), 'utf8');
const chat = kit.match(/export var chatLog = \{([\s\S]*?)\r?\n\};/);
assert.ok(chat && /\bappend:/.test(chat[1]), 'kit chatLog.append');
const comp = kit.match(/export var composer = \{([\s\S]*?)\r?\n\};/);
assert.ok(comp && /\btext:/.test(comp[1]) && /\bsetText:/.test(comp[1]), 'kit composer.text/setText');
const proto = readFileSync(path.join(REPO, 'public/js/net/protocol.js'), 'utf8');
assert.match(proto, /bus\.emit\('net:ready', \{ features: [^}]*version:/, 'net:ready carries version');
passed++;

console.log(`self-build-additions: ${passed} passed`);
