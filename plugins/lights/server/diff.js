/**
 * lights — lightsd statuses -> sleep events (copied from Kacey 1 lightsd.js).
 *
 * lightsd reports a STATE, not events. diffLightsd() turns two consecutive
 * statuses into the events the sleep machine understands — pure, and tested
 * in test/lightsd-diff.mjs. The rules behind it are in docs/DREAM.md §5.
 * Exposed to other plugins as lights.v1.diff(prev, next, ctx): the night
 * plugin owns Kacey's sleep state, so it runs the diff itself.
 */

/** Wake within this many minutes of wake_at = the sunrise, not "awake early". */
const SUNRISE_MARGIN_MIN = 2;

/**
 * Events between two statuses of lightsd.
 *
 *   prev   the previous status ON THIS CONNECTION, or null for the first one
 *   next   the status just received
 *   ctx    { now: Date, sleep: Kacey's sleep state }
 *
 * The first status after a (re)connect is a baseline: a sleep that vanished
 * across a gap is NOT an interaction, because lightsd keeps sleep in memory
 * and a restart of lightsd drops it — that must not wake Kacey's night.
 */
export function diffLightsd(prev, next, ctx) {
  const now = ctx.now.getTime();
  const nextSleep = next && next.sleep ? next.sleep : null;
  const startOf = (s) => new Date(now - Math.max(0, Number(s.held_for) || 0) * 1000).toISOString();

  if (!prev) {
    /* The button was pressed while we were not looking. Take it — unless the
       owner has interacted with Kacey since that press, which already
       cancelled that wind-down once. */
    const k = ctx.sleep || {};
    if (nextSleep && k.state === 'awake') {
      const since = startOf(nextSleep);
      if (Date.parse(since) > (Date.parse(k.since) || 0)) return [{ type: 'sleep_start', since }];
    }
    return [];
  }

  const prevSleep = prev.sleep || null;

  if (!prevSleep && nextSleep) return [{ type: 'sleep_start', since: startOf(nextSleep) }];

  if (prevSleep && !nextSleep) {
    /* lightsd does not say why sleep ended; DELETE /api/sleep and reaching
       wake_at look the same. How close wake_at was tells them apart. */
    const left = Number(prevSleep.minutes_until_wake);
    return [{ type: Number.isFinite(left) && left > SUNRISE_MARGIN_MIN ? 'awake_early' : 'sunrise' }];
  }

  // Pressed again while already asleep: lightsd starts a fresh SleepState.
  if (prevSleep && nextSleep && Number(nextSleep.held_for) + 1 < Number(prevSleep.held_for)) {
    return [{ type: 'sleep_start', since: startOf(nextSleep) }];
  }

  return [];
}
