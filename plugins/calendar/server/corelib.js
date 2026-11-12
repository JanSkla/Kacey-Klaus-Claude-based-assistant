/**
 * calendar — the skeleton's shared pure modules, loaded by absolute path.
 *
 * core/calendar-days.js (the 04:00 logical day, all-day detection, the range of
 * days an event covers) stays a core lib: the night run's rules and planner
 * and the voice bridge resolve an event's days the same way. The repo root
 * is found by walking up from this file (the plugin may sit in plugins/<id>/,
 * plugins/.staging/<id>/, plugins/.candidates/<id>/ or a test workspace).
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function findRoot() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 12; i++) {
    if (existsSync(path.join(dir, 'core', 'calendar-days.js')) && existsSync(path.join(dir, 'public', 'js', 'core'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (process.env.KACEY_ROOT && existsSync(path.join(process.env.KACEY_ROOT, 'core', 'calendar-days.js'))) return process.env.KACEY_ROOT;
  throw new Error('calendar: nenašla jsem core/calendar-days.js skeletonu');
}

const ROOT = findRoot();

export const days = await import(pathToFileURL(path.join(ROOT, 'core', 'calendar-days.js')).href);
