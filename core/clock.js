/**
 * Kacey 2 — the logical day (SKELETON-API.md §4.11).
 *
 * A day starts at LOGICAL_DAY_START_HOUR (04:00): at 01:30 it is still
 * yesterday. The rule itself lives in public/js/core/due.js (logicalToday),
 * shared with the browser — imported here, never re-implemented.
 *
 * check(at) is called by the scheduler on every tick and emits 'clock.day'
 * { day, previous } on the bus when the logical day rolls over.
 */

import { LOGICAL_DAY_START_HOUR } from '../config.js';
import { logicalToday } from '../public/js/core/due.js';

export { LOGICAL_DAY_START_HOUR };

export function createClock({ bus = null, startHour = LOGICAL_DAY_START_HOUR, now = () => new Date() } = {}) {
  let current = null;
  const clock = {
    startHour,
    now: () => now(),
    /** 'YYYY-MM-DD' of the logical day containing date (default: now). */
    logicalDay: (date) => logicalToday(date ? new Date(date) : now(), startHour),
    /** on('day', fn) -> off ; fn({ day, previous }) */
    on(event, fn) {
      if (event !== 'day') throw new Error(`clock.on: neznámá událost ${event}`);
      if (!bus) throw new Error('clock.on: no bus');
      return bus.on('clock.day', fn);
    },
    /** Emits clock.day when the logical day changed since the last check. */
    check(at = now()) {
      const day = logicalToday(at, startHour);
      if (current && day !== current && bus) {
        const previous = current;
        current = day;
        bus.emit('clock.day', { day, previous });
        return true;
      }
      current = day;
      return false;
    },
    get current() { return current; },
  };
  return clock;
}
