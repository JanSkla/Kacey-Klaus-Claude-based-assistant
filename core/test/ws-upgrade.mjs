// ctx.ws.upgrade (v2.0 addition, core cleanup): a plugin takes WebSocket
// upgrades under its /p/<id>/ or a declared legacy route prefix; the skeleton
// routes them (skeleton.handleUpgrade, called from server.js's 'upgrade'
// handler); a stopped plugin's upgrades are gone; a throwing handler gets its
// socket destroyed; an undeclared prefix is refused at registration.
// Run: node core/test/ws-upgrade.mjs

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { boot, workspace } from './_helpers.mjs';
import { inspectPlugin } from '../plugins/inspect.js';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

const ws = workspace('ws-upgrade', { plugins: [] });
function plugin(id, manifest, body) {
  const dir = path.join(ws.pluginsDir, id);
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', enabledByDefault: true, ...manifest }));
  writeFileSync(path.join(dir, 'server', 'index.js'), `export async function start(ctx) { ${body} }\n`);
}
plugin('sock', { routes: ['/legacy'] }, `
  globalThis.__took = [];
  ctx.ws.upgrade('/legacy/', (req, socket) => { globalThis.__took.push(['legacy', req.url]); socket.taken = true; });
  ctx.ws.upgrade('/p/sock/live', (req) => { globalThis.__took.push(['own', req.url]); });
  ctx.ws.upgrade('/elsewhere/', () => { globalThis.__took.push(['bad']); });
  ctx.ws.upgrade('/p/sock/boom', () => { throw new Error('kaboom'); });
`);

const fakeSocket = () => ({ destroyed: false, destroy() { this.destroyed = true; } });
const b = await boot(ws);
try {
  await test('registered prefixes; an undeclared one refused; Inspect lists them', async () => {
    assert.deepEqual(b.skel.host.get('sock').reg.upgrades.map((u) => u.prefix), ['/legacy/', '/p/sock/live', '/p/sock/boom']);
    assert.ok(b.logs.some((l) => /ws\.upgrade "\/elsewhere\/"/.test(l)));
    const ins = await inspectPlugin(b.skel.host, 'sock');
    assert.deepEqual(ins.live.routes, ['WS /legacy/', 'WS /p/sock/live', 'WS /p/sock/boom']);
  });

  await test('routed by path; unknown paths are not taken', () => {
    const s1 = fakeSocket();
    assert.equal(b.skel.handleUpgrade({ url: '/legacy/ws?x=1' }, s1, Buffer.alloc(0)), true);
    assert.equal(s1.taken, true);
    assert.equal(b.skel.handleUpgrade({ url: '/p/sock/live' }, fakeSocket(), null), true);
    assert.deepEqual(globalThis.__took, [['legacy', '/legacy/ws?x=1'], ['own', '/p/sock/live']]);
    assert.equal(b.skel.handleUpgrade({ url: '/ws' }, fakeSocket(), null), false);
    assert.equal(b.skel.handleUpgrade({ url: '/legacyX/ws' }, fakeSocket(), null), false);
    assert.equal(b.skel.handleUpgrade({ url: '/elsewhere/x' }, fakeSocket(), null), false);
  });

  await test('a throwing handler: the socket is destroyed, the server goes on', () => {
    const s = fakeSocket();
    assert.equal(b.skel.handleUpgrade({ url: '/p/sock/boom' }, s, null), true);
    assert.equal(s.destroyed, true);
    assert.ok(b.logs.some((l) => /ws upgrade \/p\/sock\/boom/.test(l) && /kaboom/.test(l)));
  });

  await test('disabled: its upgrades are released', async () => {
    const out = await b.skel.host.disable('sock');
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(b.skel.handleUpgrade({ url: '/legacy/ws' }, fakeSocket(), null), false);
    await b.skel.host.enable('sock');
    assert.equal(b.skel.handleUpgrade({ url: '/legacy/ws' }, fakeSocket(), null), true);
  });
} finally {
  await b.close();
  ws.cleanup();
}
console.log(`ws-upgrade: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
