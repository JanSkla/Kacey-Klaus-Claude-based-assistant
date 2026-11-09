/* v2.0 addition (plugin journal): the kit's `dictation` (the core dictation
   sink for plugin clients). The kit is a browser module, so this is a static
   check: the kit exports `dictation` with the documented methods, and the
   names it takes from voice/recognition.js exist there. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const kit = readFileSync(path.join(ROOT, 'public/js/sdk/kit.js'), 'utf8');
const rec = readFileSync(path.join(ROOT, 'public/js/voice/recognition.js'), 'utf8');

const m = kit.match(/export var dictation = \{([\s\S]*?)\r?\n\};/);
assert.ok(m, 'kit.js exports dictation');
for (const name of ['available', 'setSink', 'hasSink', 'start', 'stop']) {
  assert.match(m[1], new RegExp(`\\b${name}:`), `dictation.${name}`);
}
const imp = kit.match(/import \{([^}]*)\} from '\.\.\/voice\/recognition\.js'/);
assert.ok(imp, 'kit.js imports from voice/recognition.js');
for (const name of imp[1].split(',').map((s) => s.trim()).filter(Boolean)) {
  assert.match(rec, new RegExp(`export (?:async )?function ${name}\\b`), `recognition.js exports ${name}`);
}
console.log('kit-dictation: 2 passed');
