/**
 * routine — the skeleton's shared pure modules (public/js/core/), loaded by
 * absolute path.
 *
 * due.js, routine-day.js and routine-cats.js stay core libs (the calendar,
 * the night run's rules and this plugin all resolve a date the same way), so
 * they are imported, not copied. A relative import would depend on how deep
 * the plugin folder sits (plugins/<id>/, plugins/.candidates/<id>/,
 * plugins/.staging/<id>/, a test workspace), so the skeleton root is found by
 * walking up from this file to the first folder that has public/js/core/.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function findRoot() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 12; i++) {
    if (existsSync(path.join(dir, 'public', 'js', 'core', 'routine-day.js'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (process.env.KACEY_ROOT && existsSync(path.join(process.env.KACEY_ROOT, 'public', 'js', 'core', 'routine-day.js'))) {
    return process.env.KACEY_ROOT;
  }
  throw new Error('routine: nenašla jsem public/js/core/ skeletonu (routine-day.js)');
}

const ROOT = findRoot();
const core = (name) => import(pathToFileURL(path.join(ROOT, 'public', 'js', 'core', name)).href);

export const due = await core('due.js');
export const cats = await core('routine-cats.js');
export const day = await core('routine-day.js');
