/* =========================================================================
   tasks — the core libraries this plugin's server uses.

   due.js and tasktags.js stay core (public/js/core/, shared by the browser,
   the store and other plugins; SKELETON-API §5.2). The plugin can live at
   plugins/tasks/ or, while staged, plugins/.staging/tasks/, so the repo root
   is found by walking up to the folder that has public/js/core/due.js
   instead of a fixed '../../..'.
   ========================================================================= */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function repoRoot() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 12; i++) {
    dir = path.dirname(dir);
    if (existsSync(path.join(dir, 'public', 'js', 'core', 'due.js'))) return dir;
  }
  throw new Error('tasks: public/js/core/due.js nenalezen (kořen repozitáře?)');
}

const ROOT = repoRoot();
const lib = (name) => import(pathToFileURL(path.join(ROOT, 'public', 'js', 'core', name)).href);

export const due = await lib('due.js');
export const tasktags = await lib('tasktags.js');
