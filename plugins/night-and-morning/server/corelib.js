/**
 * night-and-morning — the skeleton's shared pure modules, loaded by absolute
 * path (the same pattern as plugins/routine and plugins/calendar).
 *
 * due.js (the 04:00 logical day, due strings), routine-day.js and
 * routine-cats.js (what a date's routine holds), checklist.js (the morning
 * checklist's shape) and core/calendar-days.js (which logical days an event
 * covers) stay core libraries: the calendar, the routine and this plugin
 * must resolve a date the same way, so they are imported, not copied. The
 * repo root is found by walking up from this file (the plugin may sit in
 * plugins/<id>/, plugins/.staging/<id>/, plugins/.candidates/<id>/ or a test
 * workspace inside the repo).
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function findRoot() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 12; i++) {
    if (existsSync(path.join(dir, 'core', 'calendar-days.js')) && existsSync(path.join(dir, 'public', 'js', 'core', 'routine-day.js'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (process.env.KACEY_ROOT && existsSync(path.join(process.env.KACEY_ROOT, 'core', 'calendar-days.js'))) return process.env.KACEY_ROOT;
  throw new Error('night-and-morning: nenašla jsem kořen skeletonu (core/calendar-days.js, public/js/core/)');
}

const ROOT = findRoot();
const core = (name) => import(pathToFileURL(path.join(ROOT, 'public', 'js', 'core', name)).href);

export const due = await core('due.js');
export const cats = await core('routine-cats.js');
export const routineDay = await core('routine-day.js');
export const checklist = await core('checklist.js');
export const calendarDays = await import(pathToFileURL(path.join(ROOT, 'core', 'calendar-days.js')).href);
