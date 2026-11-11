/**
 * voice — the skeleton's shared pure module voicevolume.js (public/js/core/),
 * loaded by absolute path (the routine plugin's pattern).
 *
 * voicevolume.js stays a core lib: core TTS clamps the volume with it and the
 * kit re-exports it to plugin clients (this plugin's volume row). A relative
 * import would depend on how deep the plugin folder sits (plugins/<id>/,
 * plugins/.candidates/<id>/, plugins/.staging/<id>/, a test workspace), so the
 * skeleton root is found by walking up from this file.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function findRoot() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 12; i++) {
    if (existsSync(path.join(dir, 'public', 'js', 'core', 'voicevolume.js'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (process.env.KACEY_ROOT && existsSync(path.join(process.env.KACEY_ROOT, 'public', 'js', 'core', 'voicevolume.js'))) {
    return process.env.KACEY_ROOT;
  }
  throw new Error('voice: nenašla jsem public/js/core/ skeletonu (voicevolume.js)');
}

const ROOT = findRoot();
export const vv = await import(pathToFileURL(path.join(ROOT, 'public', 'js', 'core', 'voicevolume.js')).href);
