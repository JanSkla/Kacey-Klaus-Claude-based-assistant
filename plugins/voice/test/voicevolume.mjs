// Hlasitost Kacey — public/js/core/voicevolume.js (the 5 % grid, the words,
// a step): the core lib this plugin and core TTS share. Storing the value
// (kv `volume`, PUT /api/voice/volume, kept across a restart, a stale
// settings save) and Kacey's app_voice_volume go through the PluginHost in
// plugin.mjs.
// Run: node plugins/voice/test/voicevolume.mjs

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
let REPO = path.resolve(PLUGIN, '..', '..');
if (path.basename(path.dirname(PLUGIN)) === '.staging') REPO = path.resolve(PLUGIN, '..', '..', '..');
const vv = await import(pathToFileURL(path.join(REPO, 'public', 'js', 'core', 'voicevolume.js')).href);

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}
  ${err.stack}`); process.exitCode = 1; }
}

/* ---- the shared module ------------------------------------------------------ */

await test('a volume lands on the 5 % grid, 0–100; junk is the default', () => {
  assert.equal(vv.clampVolume(72), 70);
  assert.equal(vv.clampVolume(73), 75);
  assert.equal(vv.clampVolume(-20), 0);
  assert.equal(vv.clampVolume(140), 100);
  assert.equal(vv.clampVolume('45'), 45);
  assert.equal(vv.clampVolume(undefined), 100);
  assert.equal(vv.clampVolume(NaN), 100);
  assert.equal(vv.clampVolume(''), 100);
  assert.equal(vv.clampVolume(null, 40), 40);
  assert.equal(vv.volumeOf({}), 100);
  assert.equal(vv.volumeOf({ ttsVolume: 0 }), 0);
});

await test('only a number 0–100 may be sent', () => {
  assert.ok(vv.validVolume(0) && vv.validVolume(100) && vv.validVolume(37.5));
  for (const bad of [-1, 101, '50', null, undefined, NaN, Infinity]) assert.equal(vv.validVolume(bad), false, String(bad));
});

await test('words: "ticho" at 0, else percent', () => {
  assert.equal(vv.volumeWords(0), 'ticho');
  assert.equal(vv.volumeWords(55), '55 %');
});

await test('a step is 15 % unless told, and stops at the ends', () => {
  assert.equal(vv.stepVolume(70, 'quieter'), 55);
  assert.equal(vv.stepVolume(70, 'louder'), 85);
  assert.equal(vv.stepVolume(70, 'louder', 50), 100);
  assert.equal(vv.stepVolume(10, 'quieter'), 0);
  assert.equal(vv.stepVolume(50, 'quieter', 22), 30);
});


console.log(`voicevolume: ${passed} passed${process.exitCode ? ', SOME FAILED' : ''}`);
