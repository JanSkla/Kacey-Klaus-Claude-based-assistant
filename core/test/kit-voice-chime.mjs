/* v2.0 addition (plugin timers): kit.voice.chime — the short two-note chime
   (voice/chime.js playWakeChime, silent while muted). Static check: the voice
   object of core/plugins.js carries it and the imported name exists. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const plugins = readFileSync(path.join(ROOT, 'public/js/core/plugins.js'), 'utf8');
const chime = readFileSync(path.join(ROOT, 'public/js/voice/chime.js'), 'utf8');

const m = plugins.match(/export var voice = \{([\s\S]*?)\r?\n\};/);
assert.ok(m, 'plugins.js exports voice');
assert.match(m[1], /\bchime: playWakeChime\b/, 'voice.chime');
assert.match(plugins, /import \{[^}]*\bplayWakeChime\b[^}]*\} from '\.\.\/voice\/chime\.js'/);
assert.match(chime, /export function playWakeChime\b/);
console.log('kit-voice-chime: 1 passed');
