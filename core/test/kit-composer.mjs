/* v2.0 addition (plugin gallery): the kit's `composer` (the chat composer for
   plugin clients). The kit is a browser module, so this is a static check: the
   kit exports `composer` with attach/focus, it is on the `kit` object, and
   the name it takes from ui/attachments.js exists there. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const kit = readFileSync(path.join(ROOT, 'public/js/sdk/kit.js'), 'utf8');
const att = readFileSync(path.join(ROOT, 'public/js/ui/attachments.js'), 'utf8');

const m = kit.match(/export var composer = \{([\s\S]*?)\r?\n\};/);
assert.ok(m, 'kit.js exports composer');
for (const name of ['attach', 'focus']) assert.match(m[1], new RegExp(`\\b${name}:`), `composer.${name}`);
assert.match(kit, /composer: composer/, 'kit.composer');

const imp = kit.match(/import \{([^}]*)\} from '\.\.\/ui\/attachments\.js'/);
assert.ok(imp, 'kit.js imports from ui/attachments.js');
for (const name of imp[1].split(',').map((s) => s.trim()).filter(Boolean)) {
  assert.match(att, new RegExp(`export (?:async )?function ${name}\\b`), `attachments.js exports ${name}`);
}
console.log('kit-composer: 2 passed');
