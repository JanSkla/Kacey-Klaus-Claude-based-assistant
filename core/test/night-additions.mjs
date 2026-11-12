/* v2.0 additions (plugin night-and-morning):
   - ctx.persona.render(at): the core persona rendered for another moment
     (config.services.persona.render), null without a renderer;
   - ctx.screen passes the core's extra panel calls through (on / off / wake /
     status / readLid / setIdleMinutes) — dry-run stubs for a candidate;
   - kit.linePlayer (views/lineplayer.js) — static;
   - protocol.js: the client bus events 'net:ready' (a (re)connected socket)
     and 'app_changed' (Kacey's writes, for sections outside the app
     document) — static. */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { workspace, boot, REPO } from './_helpers.mjs';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

function plugin(ws, id, caps) {
  const dir = path.join(ws.pluginsDir, id);
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
    id, name: id, version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', enabledByDefault: true,
    capabilities: caps, provides: [`${id}.v1`],
  }));
  writeFileSync(path.join(dir, 'server', 'index.js'), `export async function start(ctx) {
    ctx.services.provide('${id}.v1', { render: (at) => ctx.persona.render(at), screen: () => ctx.screen });
  }\n`);
}

const ws = workspace('night-additions', { plugins: [] });
plugin(ws, 'pers', ['device.screen']);
const calls = [];
const services = {
  persona: { render: (at) => `PERSONA @ ${at.toISOString()}` },
  screen: {
    hold() {}, release() {}, isLocked: () => false, onLockChange: () => () => {},
    on: (r) => calls.push(['on', r]), off: (r, o) => calls.push(['off', r, o]), wake: (r) => calls.push(['wake', r]),
    status: () => ({ state: 'off' }), readLid: () => 'closed', setIdleMinutes: (fn) => calls.push(['idle', fn()]),
  },
};
const b = await boot(ws, { config: { services } });
try {
  const svc = b.skel.services.use('pers.v1');

  await test('ctx.persona.render: the core renderer at the given moment', () => {
    const at = new Date(2030, 0, 10, 7, 0);
    assert.equal(svc.render(at), `PERSONA @ ${at.toISOString()}`);
  });

  await test('ctx.screen: the extra calls reach the core screen', () => {
    const s = svc.screen();
    s.on('morning'); s.off('done', { release: true }); s.wake('key'); s.setIdleMinutes(() => 5);
    assert.deepEqual(calls, [['on', 'morning'], ['off', 'done', { release: true }], ['wake', 'key'], ['idle', 5]]);
    assert.equal(s.readLid(), 'closed');
    assert.equal(s.status().state, 'off');
  });
} finally {
  await b.close();
  ws.cleanup();
}

const ws2 = workspace('night-additions-2', { plugins: [] });
plugin(ws2, 'pers', []);
const b2 = await boot(ws2, { config: { services: {} } });
try {
  await test('without a renderer render() is null; without the capability ctx.screen refuses', () => {
    const svc = b2.skel.services.use('pers.v1');
    assert.equal(svc.render(new Date()), null);
    assert.throws(() => svc.screen().on('x'), /device\.screen/);
  });
} finally {
  await b2.close();
  ws2.cleanup();
}

await test('static: kit.linePlayer and the client bus events net:ready / app_changed', () => {
  const read = (p) => readFileSync(path.join(REPO, p), 'utf8');
  const kit = read('public/js/sdk/kit.js');
  assert.match(kit, /export var linePlayer = \{ make: makeLinePlayer, clockText: lineClockText, secondsFor: lineSecondsFor \}/);
  assert.match(kit, /\blinePlayer: linePlayer\b/);
  const lp = read('public/js/views/lineplayer.js');
  for (const n of ['makeLinePlayer', 'clockText', 'secondsFor']) assert.match(lp, new RegExp(`export function ${n}\\b`));
  const proto = read('public/js/net/protocol.js');
  assert.match(proto, /bus\.emit\('net:ready'/);
  assert.match(proto, /bus\.emit\('app_changed', msg\)/);
  assert.doesNotMatch(proto, /nightapi/);
});

console.log(`night-additions: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
