/* =========================================================================
   SHIM until night-and-morning / calendar cutover — the routine plugin
   (plugins/routine, service routine.v1) owns the default week, the routine
   on concrete dates and the cemented history now. The Kacey 1 code that is
   not a plugin yet (appstate.get().routine for dream.js, nightstore.js and
   app_read; dream.js's brief; server.js /api/calendar's month of cemented
   days) reaches it through here. server.js binds the live service right
   after the skeleton is created (bindRoutineService).

   Unbound (the legacy unit tests run without a skeleton) this answers from
   a private in-memory store with the plugin's own schema and code
   (plugins/routine/server/standalone.js), so those tests keep exercising
   the real rules. Bound but the plugin is off: an empty week, no history.
   Delete this file when night-and-morning and calendar are plugins (they
   will ctx.services.use('routine.v1') instead).
   ========================================================================= */

import { openStandalone } from './plugins/routine/server/standalone.js';
import { LOGICAL_DAY_START_HOUR } from './config.js';

let getter = null;
let local = null;

export function bindRoutineService(fn) { getter = typeof fn === 'function' ? fn : null; }

/** The routine.v1 service, or null when the plugin is off. */
export function routineService() {
  if (getter) { try { return getter() || null; } catch { return null; } }
  if (!local) local = openStandalone({ startHour: LOGICAL_DAY_START_HOUR }).store;
  const s = local;
  return {
    today: () => s.today(), read: () => s.readWeek(), write: (v, o) => s.writeWeek(v, o), hours: () => s.hours(),
    overrides: (a, b) => s.readOverrides(a, b), document: (r) => s.documentFor(r), dayView: (d) => s.dayView(d),
    days: (a, b) => s.days(a, b), snapshot: (d) => s.snapshot(d), snapshots: (a, b) => s.snapshots(a, b),
    historySince: () => s.historySince(), cementDue: () => s.cementDue(), alter: (op, o) => s.alter(op, o),
    describeDay: (v) => s.describeDay(v), describeDays: (o) => s.describeDays(o),
  };
}

/** Tests: start the unbound store over. */
export function resetLocalRoutine() { local = null; }

const EMPTY_WEEK = { grid: {}, notes: {}, info: {}, wake: 420, sleep: 1350, overrides: [] };

/** appstate.get().routine — the default week with the overrides from a week ago on. */
export const routineWeek = () => routineService()?.read() ?? { ...EMPTY_WEEK };
/** One date as everything should see it (cemented / live); null when the plugin is off. */
export const routineDayView = (date) => routineService()?.dayView(date) ?? null;
/** The month's cemented days for the calendar payload. */
export function routineHistory(from, to) {
  const s = routineService();
  if (!s) return { since: null, days: {} };
  s.cementDue();
  return { since: s.historySince(), days: s.snapshots(from, to) };
}
