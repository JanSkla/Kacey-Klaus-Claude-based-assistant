// skeleton.describe() (v2.0 addition, plugin tasks): an item with `raw: true`
// keeps the flag, so app_read prints its text as is (the text carries its
// own heads, e.g. the tasks plugin's ŠTÍTKY + TASKS); without it, no flag.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { boot, workspace } from './_helpers.mjs';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { process.exitCode = 1; console.error(`FAIL ${name}\n  ${err.stack || err.message}`); }
}

const ws = workspace('describe-raw', { plugins: [] });
function plugin(id, body) {
  const dir = path.join(ws.pluginsDir, id);
  mkdirSync(path.join(dir, 'server'), { recursive: true });
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, name: id, version: '1.0.0', engines: { kacey: '^2.0.0' }, author: 'Kacey', enabledByDefault: true }));
  writeFileSync(path.join(dir, 'server', 'index.js'), `export async function start(ctx) { ${body} }\n`);
}
plugin('rawone', `ctx.describe(() => ({ title: 'X', text: 'HEAD:\\nbody', raw: true }));`);
plugin('plainone', `ctx.describe(() => [{ title: 'Y', text: 'y' }]);`);

const b = await boot(ws);
try {
  await test('raw passes through; plain items have no raw key', () => {
    const d = Object.fromEntries(b.skel.describe().map((x) => [x.plugin, x]));
    assert.deepEqual(d.rawone, { plugin: 'rawone', title: 'X', text: 'HEAD:\nbody', raw: true });
    assert.deepEqual(d.plainone, { plugin: 'plainone', title: 'Y', text: 'y' });
  });
} finally {
  await b.close();
  ws.cleanup();
}
console.log(`describe-raw: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
