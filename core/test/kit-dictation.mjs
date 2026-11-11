/* v2.0 addition (plugin journal): the kit's `dictation` (the core dictation
   sink for plugin clients). The kit is a browser module, so this is a static
   check: the kit exports `dictation` with the documented methods, and the
   names it takes from core/voicehooks.js exist there (since plugin voice the
   microphone is the voice plugin's; the sink is kept in core). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const kit = readFileSync(path.join(ROOT, 'public/js/sdk/kit.js'), 'utf8');
const rec = readFileSync(path.join(ROOT, 'public/js/core/voicehooks.js'), 'utf8');

const m = kit.match(/export var dictation = \{([\s\S]*?)\r?\n\};/);
assert.ok(m, 'kit.js exports dictation');
for (const name of ['available', 'setSink', 'hasSink', 'sink', 'start', 'stop']) {
  assert.match(m[1], new RegExp(`\\b${name}:`), `dictation.${name}`);
}
const imp = kit.match(/import \{([^}]*)\} from '\.\.\/core\/voicehooks\.js'/);
assert.ok(imp, 'kit.js imports from core/voicehooks.js');
for (const name of imp[1].split(',').map((s) => s.trim()).filter(Boolean)) {
  assert.match(rec, new RegExp(`export (?:async )?(?:function|var) ${name}\\b`), `voicehooks.js exports ${name}`);
}
console.log('kit-dictation: 2 passed');
